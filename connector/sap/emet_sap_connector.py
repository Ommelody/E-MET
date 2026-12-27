"""โปรแกรมตัวกลางระหว่าง SAP Business One (DI API) กับ THAMC e-Material

อ่านยอดคงเหลือ ข้อมูลพัสดุ และใบรับสินค้าจาก SAP ส่งเข้า E-MET
และสร้างเอกสารใน SAP จากสิ่งที่กดส่งใน E-MET  เฉพาะเครื่องที่รัน setup-posting แล้ว
  - ใบเบิก -> Goods Issue
  - ร่างใบเสนอความต้องการซื้อ -> Purchase Request
ถ้าไม่ได้รัน setup-posting โปรแกรมอ่าน SAP อย่างเดียว ไม่ว่า E-MET จะตั้งค่าไว้อย่างไร

ต้องรันบน Windows ที่ลง SAP DI API และ Python รุ่น bit เดียวกัน (64-bit)  ดูวิธีติดตั้งใน README.md

  python emet_sap_connector.py setup      เก็บรหัสผ่าน SAP และรหัสเชื่อมต่อ E-MET แบบเข้ารหัส
  python emet_sap_connector.py test       ทดสอบเชื่อมต่อ แสดงตัวอย่างยอด ไม่ส่งข้อมูล
  python emet_sap_connector.py sync       อ่านยอด ข้อมูลพัสดุ และใบรับสินค้าแล้วส่งเข้า E-MET หนึ่งครั้ง
  python emet_sap_connector.py schedule   ตั้งให้ Windows ดึงยอดเองตามรอบ
  python emet_sap_connector.py auto       ดึงยอดถ้าถึงรอบ และทดสอบถ้ามีคนกดปุ่มใน E-MET (Windows เรียกให้เอง)

  python emet_sap_connector.py setup-posting   เปิดให้เครื่องนี้สร้างเอกสารในบริษัท SAP ที่ระบุ
  python emet_sap_connector.py test-posting    ตรวจบัญชีที่ใช้ส่งและค่าที่ตั้งใน E-MET ไม่สร้างเอกสาร
  python emet_sap_connector.py stop-posting    ปิดการสร้างเอกสารจากเครื่องนี้

ค่าการเชื่อมต่อ SAP ใช้จาก E-MET (การเชื่อมต่อระบบ > DI API SAP) ถ้ายังไม่ได้บันทึกที่นั่นจะใช้จาก config.ini
"""
import configparser
import getpass
import json
import logging
import logging.handlers
import os
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

HERE = Path(__file__).resolve().parent
CONFIG_FILE = HERE / "config.ini"
POSTING_FILE = HERE / "posting.dat"  # บริษัทและบัญชีที่ใช้สร้างเอกสารใน SAP เข้ารหัสแบบเดียวกัน  ไม่มีไฟล์นี้ = อ่านอย่างเดียว
SECRETS_FILE = HERE / "secrets.dat"  # เข้ารหัสด้วย Windows DPAPI เปิดได้เฉพาะบัญชี Windows ที่รัน setup
STATE_FILE = HERE / "state.json"  # จำรุ่น SQL Server ที่ต่อสำเร็จ และเวลาที่ดึงยอดครั้งล่าสุด
REJECTED_FILE = HERE / "login_rejected.txt"  # ค่าที่ SAP ปฏิเสธการเข้าสู่ระบบ  sync จะไม่ลองค่านี้ซ้ำ
POSTING_REJECTED_FILE = HERE / "posting_rejected.txt"  # เหมือนกัน แต่ของบัญชีที่ใช้สร้างเอกสาร
LOG_FILE = HERE / "connector.log"
TASK_NAME = "EMET SAP Stock Sync"
VERSION = "1.6"
TICK_MINUTES = 1  # Windows เรียก auto ทุกกี่นาที  รอบดึงยอดจริงตั้งใน E-MET

# SAPbobsCOM.BoDataServerTypes
DB_TYPES = {2019: 15, 2017: 11, 2016: 10, 2014: 8, 2012: 7}
BO_RECORDSET = 300  # SAPbobsCOM.BoObjectTypes.BoRecordset
BO_GOODS_ISSUE = 60  # SAPbobsCOM.BoObjectTypes.oInventoryGenExit
BO_PURCHASE_REQUEST = 1470000113  # SAPbobsCOM.BoObjectTypes.oPurchaseRequest
BO_DRAFT = "112"  # GetNewObjectType เมื่อเอกสารเข้าขั้นตอนอนุมัติของ SAP แทนที่จะถูกสร้าง
REQUESTER_IS_USER = 12  # Documents.ReqType: 12 = ผู้ใช้ SAP, 171 = พนักงาน
BO_YES = 1  # SAPbobsCOM.BoYesNoEnum.tYES
COMMIT, ROLLBACK = 0, 1  # SAPbobsCOM.BoWfTransOpt
POSTING_SECONDS = 8 * 60  # หยุดรับใบใหม่เมื่อครบเวลานี้  ที่เหลือทำต่อในรอบถัดไป
CODES_PER_QUERY = 200
RECEIPTS_PER_POST = 500
MAX_ITEMS = 5000  # จำนวนพัสดุสูงสุดที่ E-MET รับต่อครั้ง
# SAP ไม่ยอมให้ผู้ใช้เข้าสู่ระบบ (-132 Error during SBO user authentication, -4008 รหัสเดียวกันในบางรุ่น)
LOGIN_REJECTED_CODES = (-132, -4008)

log = logging.getLogger("emet-sap")


class ConnectorError(Exception):
    """ข้อผิดพลาดที่อธิบายให้ผู้ใช้เข้าใจได้"""

    http_status = None  # รหัสตอบกลับของ E-MET ถ้ามี


class NotPosted(Exception):
    """SAP ไม่ได้สร้างเอกสารแน่นอน  แก้แล้วส่งใหม่ได้"""


class NotDue(Exception):
    """auto ถูกเรียกก่อนถึงรอบ"""


# ── ค่าตั้งต้น ────────────────────────────────────────────────
# ชื่อค่าใน config.ini -> ชื่อค่าใน E-MET
SAP_KEYS = {
    "db_server": "dbServer", "sld_server": "sldServer", "company": "company", "user": "user",
    "warehouse": "warehouse", "sql_version": "sqlVersion", "interval_minutes": "intervalMinutes",
}
# รหัสผ่าน SAP ถูกส่งไปที่ค่าเหล่านี้ จึงเปลี่ยนจาก E-MET อย่างเดียวไม่ได้ ต้องยืนยันด้วย setup ในเครื่องนี้
TARGET_KEYS = ("db_server", "sld_server", "user")


def load_config():
    """ค่าใน config.ini  หัวข้อ [sap] เว้นว่างได้ถ้าตั้งใน E-MET แล้ว"""
    if not CONFIG_FILE.exists():
        raise ConnectorError("ไม่พบ config.ini  ให้คัดลอก config.example.ini เป็น config.ini แล้วแก้ค่า")
    parser = configparser.ConfigParser(interpolation=None)
    parser.read(CONFIG_FILE, encoding="utf-8-sig")
    cfg = {key: parser.get("sap", key, fallback="").strip() for key in SAP_KEYS if key != "interval_minutes"}
    cfg["sql_version"] = cfg["sql_version"].lower() or "auto"
    cfg["interval_minutes"] = parser.get("emet", "interval_minutes", fallback="30").strip()
    cfg["url"] = parser.get("emet", "url", fallback="").strip().rstrip("/")
    cfg["environment"] = parser.get("emet", "environment", fallback="").strip()
    if cfg["environment"] not in ("demo", "production"):
        raise ConnectorError("environment ใน config.ini ต้องเป็น demo หรือ production")
    url = urllib.parse.urlsplit(cfg["url"])
    if url.scheme != "https" and url.hostname not in ("localhost", "127.0.0.1"):
        raise ConnectorError("url ของ E-MET ใน config.ini ต้องขึ้นต้นด้วย https://")
    return cfg


def apply_emet_settings(cfg, token, command):
    """ใช้ค่าที่บันทึกใน E-MET แทน config.ini (ถ้ามี) แล้วตรวจว่าครบและถูกต้อง"""
    try:
        reply = call_emet(cfg, token, "GET", f"/config?command={command}")
        settings = reply["settings"]
        current["test_id"] = reply.get("testId")
        # วันที่เริ่มดึงใบรับสินค้า  ไม่มี = ยังไม่ได้เปิดใช้ใน E-MET
        current["receipts_since"] = (reply.get("receipts") or {}).get("since")
        # กลุ่มพัสดุที่ให้ดึงข้อมูล  ไม่มี = E-MET รุ่นที่ยังไม่มีเมนูพัสดุจาก SAP
        current["item_groups"] = (reply.get("items") or {}).get("groups")
        # ใบเบิกที่รอสร้าง Goods Issue {company, waiting}  ไม่มี = ยังไม่ได้เปิดใช้ใน E-MET
        current["issues"] = reply.get("issues")
        # ร่างใบเสนอความต้องการซื้อที่รอสร้าง Purchase Request {company, waiting}
        current["purchases"] = reply.get("purchases")
    except ConnectorError as e:
        if e.http_status != 404:  # 404 = E-MET รุ่นที่ยังไม่มีแท็บตั้งค่า
            raise
        settings = None
    if settings:
        cfg = {**cfg, **{key: settings[name] for key, name in SAP_KEYS.items()}}
    source = "E-MET (การเชื่อมต่อระบบ > DI API SAP)" if settings else "config.ini"
    missing = [key for key in SAP_KEYS if not cfg[key]]
    if missing:
        raise ConnectorError(f"ยังไม่ได้กรอก {', '.join(missing)} ใน {source}")
    if cfg["sql_version"] != "auto" and cfg["sql_version"] not in map(str, DB_TYPES):
        raise ConnectorError(f"sql_version ต้องเป็น auto หรือ {', '.join(map(str, DB_TYPES))}")
    try:
        cfg["interval_minutes"] = int(cfg["interval_minutes"])
    except ValueError:
        raise ConnectorError("interval_minutes ต้องเป็นตัวเลข") from None
    if not 5 <= cfg["interval_minutes"] <= 1440:
        raise ConnectorError("interval_minutes ต้องอยู่ระหว่าง 5 ถึง 1440")
    return cfg


def target_of(cfg):
    return [cfg[key].strip().lower() for key in TARGET_KEYS]


def load_state():
    return json.loads(STATE_FILE.read_text(encoding="utf-8")) if STATE_FILE.exists() else {}


def update_state(**changes):
    STATE_FILE.write_text(json.dumps({**load_state(), **changes}), encoding="utf-8")


def read_encrypted(path):
    if not path.exists():
        return {}
    import win32crypt

    try:
        return json.loads(win32crypt.CryptUnprotectData(path.read_bytes(), None, None, None, 0)[1])
    except Exception as e:
        raise ConnectorError(f"เปิด {path.name} ไม่ได้  ต้องใช้บัญชี Windows เดียวกับตอนตั้งค่า หรือตั้งค่าใหม่") from e


def write_encrypted(path, value):
    import win32crypt

    data = json.dumps(value).encode("utf-8")
    path.write_bytes(win32crypt.CryptProtectData(data, TASK_NAME, None, None, None, 0))


def load_secrets():
    """คืน (รหัสผ่าน SAP, รหัสเชื่อมต่อ E-MET, เซิร์ฟเวอร์และผู้ใช้ที่ยืนยันไว้ตอน setup)

    ตัวแปรแวดล้อม SAP_PASSWORD / EMET_TOKEN ใช้แทนค่าที่เก็บจาก setup ได้
    """
    saved = read_encrypted(SECRETS_FILE)
    return (
        os.environ.get("SAP_PASSWORD") or saved.get("sap_password"),
        os.environ.get("EMET_TOKEN") or saved.get("emet_token"),
        saved.get("target"),
    )


def check_token(cfg, token):
    if not token:
        raise ConnectorError("ยังไม่มีรหัสเชื่อมต่อ E-MET  ให้รัน setup")
    # รหัสขึ้นต้นด้วย emsap_demo_ หรือ emsap_production_  กันส่งยอดผิดฐาน
    if not token.startswith(f"emsap_{cfg['environment']}_"):
        raise ConnectorError(f"รหัสเชื่อมต่อไม่ใช่ของฐาน {cfg['environment']} ที่ระบุใน config.ini")


# ── SAP ───────────────────────────────────────────────────────
def login_key(cfg):
    return " | ".join([*target_of(cfg), cfg["company"].lower()])


def ensure_not_rejected(cfg, rejected_file=REJECTED_FILE):
    if rejected_file.exists() and rejected_file.read_text(encoding="utf-8") == login_key(cfg):
        raise ConnectorError(
            f"ยังไม่ได้ลองเข้า SAP เพราะ SAP ปฏิเสธการเข้าสู่ระบบของ {cfg['user']} ที่ {cfg['company']} ครั้งก่อน (กันบัญชีถูกล็อก)\n"
            "  แก้ค่าการเชื่อมต่อ หรือรัน setup / test (บัญชีที่ใช้ส่งใบเบิก: setup-posting / test-posting) บนเครื่อง Windows ให้ผ่านก่อน"
        )


def connect_sap(cfg, password, rejected_file=REJECTED_FILE):
    """คืน (company, รุ่น SQL Server ที่ต่อได้)"""
    import win32com.client

    if not password:
        raise ConnectorError("ยังไม่มีรหัสผ่าน SAP  ให้รัน setup")
    if cfg["sql_version"] != "auto":
        versions = [int(cfg["sql_version"])]
    else:
        state = load_state()
        remembered = state.get("sql_version") if state.get("db_server") == cfg["db_server"] else None
        versions = [remembered] if remembered else list(DB_TYPES)

    errors = []
    for version in versions:
        company = win32com.client.Dispatch("SAPbobsCOM.Company")
        company.Server = cfg["db_server"]
        company.DbServerType = DB_TYPES[version]
        company.SLDServer = cfg["sld_server"]
        company.LicenseServer = cfg["sld_server"]
        company.CompanyDB = cfg["company"]
        company.UserName = cfg["user"]
        company.Password = password
        company.UseTrusted = False
        if company.Connect() == 0:
            update_state(db_server=cfg["db_server"], sql_version=version)
            rejected_file.unlink(missing_ok=True)
            return company, version
        code = company.GetLastErrorCode()
        message = f"{code} {company.GetLastErrorDescription()}"
        # ลองรุ่นอื่นต่อเท่ากับใส่รหัสผิดซ้ำ บัญชี SAP อาจถูกล็อก จึงหยุดทันที
        if code in LOGIN_REJECTED_CODES or any(w in message.lower() for w in ("password", "locked", "credential")):
            rejected_file.write_text(login_key(cfg), encoding="utf-8")
            raise ConnectorError(
                f"SAP ไม่ยอมให้ผู้ใช้ {cfg['user']} เข้าสู่ระบบบริษัท {cfg['company']} ({message})\n"
                "  หยุดลองแล้วเพื่อไม่ให้บัญชีถูกล็อก และ sync ตามรอบจะไม่ลองซ้ำจนกว่าจะแก้ค่า รัน setup ใหม่ หรือ test ผ่าน\n"
                "  ตรวจว่า: เข้า SAP Business One ด้วยผู้ใช้ รหัสผ่าน และบริษัทเดียวกันนี้ได้ และบัญชีไม่ถูกล็อก"
            )
        errors.append(f"SQL Server {version}: {message}")
    raise ConnectorError("เชื่อมต่อ SAP ไม่ได้\n  " + "\n  ".join(errors))


def sql_text(value):
    return "N'" + value.replace("'", "''") + "'"


def query_stock(company, warehouse, condition):
    rs = company.GetBusinessObject(BO_RECORDSET)
    rs.DoQuery(
        "SELECT T0.ItemCode, T1.ItemName, T1.InvntryUom, T0.OnHand, T0.IsCommited, T0.OnOrder "
        "FROM OITW T0 INNER JOIN OITM T1 ON T1.ItemCode = T0.ItemCode "
        f"WHERE T0.WhsCode = {sql_text(warehouse)} AND {condition}"
    )
    rows = []
    while not rs.EoF:
        v = [rs.Fields.Item(i).Value for i in range(6)]
        rows.append([str(x or "").strip() for x in v[:3]] + [float(x or 0) for x in v[3:]])
        rs.MoveNext()
    return rows


def read_stock(company, warehouse, emet_codes):
    """พัสดุที่มียอดในคลัง + พัสดุที่ E-MET รู้จักแม้ยอดใน SAP เป็น 0"""
    rows = {r[0].upper(): r for r in query_stock(company, warehouse, "T0.OnHand <> 0")}
    missing = sorted({c.strip() for c in emet_codes if c.strip() and c.strip().upper() not in rows})
    for i in range(0, len(missing), CODES_PER_QUERY):
        codes = ", ".join(sql_text(c) for c in missing[i : i + CODES_PER_QUERY])
        for r in query_stock(company, warehouse, f"T0.ItemCode IN ({codes})"):
            rows[r[0].upper()] = r
    return sorted(rows.values())


def group_key(name):
    return "".join(name.split()).lower()


def read_items(company, warehouse, wanted):
    """คืน (พัสดุทุกรหัสใน Item Group ที่ชื่อตรงกับ wanted, ชื่อ Item Group ทั้งหมดใน SAP)

    ชื่อกลุ่มเทียบโดยไม่สนช่องว่างและตัวพิมพ์  พัสดุที่ไม่นับสต๊อกใน SAP ไม่ดึง
    ราคาเป็นต้นทุนเฉลี่ยของคลังนี้ต่อหน่วยนับคลัง  inactive ดูช่วงวันที่ของ Active / Inactive ใน SAP ด้วย
    """
    rs = company.GetBusinessObject(BO_RECORDSET)
    rs.DoQuery("SELECT ItmsGrpCod, ItmsGrpNam FROM OITB ORDER BY ItmsGrpNam")
    groups = {}
    while not rs.EoF:
        groups[int(rs.Fields.Item(0).Value)] = str(rs.Fields.Item(1).Value or "").strip()
        rs.MoveNext()
    keys = {group_key(name) for name in wanted}
    codes = [code for code, name in groups.items() if group_key(name) in keys]
    items = []
    if codes:
        rs = company.GetBusinessObject(BO_RECORDSET)
        rs.DoQuery(
            "SELECT T0.ItemCode, T0.ItemName, T0.InvntryUom, T0.ItmsGrpCod, ISNULL(T1.AvgPrice, 0), ISNULL(T1.OnHand, 0), "
            "CASE WHEN (T0.frozenFor = 'Y' AND ISNULL(T0.frozenFrom, '19000101') <= GETDATE() "
            "AND ISNULL(T0.frozenTo, '99991231') >= CAST(GETDATE() AS date)) "
            "OR (T0.validFor = 'Y' AND (ISNULL(T0.validFrom, '19000101') > GETDATE() "
            "OR ISNULL(T0.validTo, '99991231') < CAST(GETDATE() AS date))) THEN 1 ELSE 0 END "
            f"FROM OITM T0 LEFT JOIN OITW T1 ON T1.ItemCode = T0.ItemCode AND T1.WhsCode = {sql_text(warehouse)} "
            f"WHERE T0.InvntItem = 'Y' AND T0.ItmsGrpCod IN ({', '.join(map(str, codes))}) ORDER BY T0.ItemCode"
        )
        while not rs.EoF:
            v = [rs.Fields.Item(i).Value for i in range(7)]
            items.append([str(x or "").strip() for x in v[:3]]
                         + [groups[int(v[3])], float(v[4] or 0), float(v[5] or 0), int(v[6] or 0)])
            rs.MoveNext()
    return items, sorted(set(filter(None, groups.values())))


def read_receipts(company, warehouse, since):
    """ทุกบรรทัดของใบรับสินค้า (Goods Receipt PO) เข้าคลังนี้ตั้งแต่วันที่ since (YYYY-MM-DD)

    จำนวนเป็นหน่วยนับคลังของ SAP (InvQty)  หักใบคืนสินค้าที่อ้างอิงใบรับแล้วแยกไว้ในช่อง returned
    CANCELED: N = ปกติ  Y = ถูกยกเลิก  C = เอกสารที่ใช้ยกเลิก (ไม่ใช่การรับของ จึงไม่ดึง)
    """
    rs = company.GetBusinessObject(BO_RECORDSET)
    rs.DoQuery(
        "SELECT T0.DocEntry, T1.LineNum, T0.DocNum, CONVERT(varchar(10), T0.DocDate, 120), T0.CardName, T0.NumAtCard, "
        "T1.ItemCode, T2.ItemName, T2.InvntryUom, T1.InvQty, ISNULL(T3.Qty, 0), T0.CANCELED "
        "FROM OPDN T0 INNER JOIN PDN1 T1 ON T1.DocEntry = T0.DocEntry "
        "INNER JOIN OITM T2 ON T2.ItemCode = T1.ItemCode "
        "LEFT JOIN (SELECT R1.BaseEntry, R1.BaseLine, SUM(R1.InvQty) AS Qty "
        "FROM RPD1 R1 INNER JOIN ORPD R0 ON R0.DocEntry = R1.DocEntry "
        "WHERE R1.BaseType = 20 AND R0.CANCELED = 'N' GROUP BY R1.BaseEntry, R1.BaseLine) T3 "
        "ON T3.BaseEntry = T1.DocEntry AND T3.BaseLine = T1.LineNum "
        f"WHERE T1.WhsCode = {sql_text(warehouse)} AND T0.DocDate >= '{since.replace('-', '')}' "
        "AND T0.CANCELED <> 'C' AND T2.InvntItem = 'Y' AND T1.InvQty > 0 "
        "ORDER BY T0.DocEntry, T1.LineNum"
    )
    lines = []
    while not rs.EoF:
        v = [rs.Fields.Item(i).Value for i in range(12)]
        names = [str(x or "").strip() for x in v[3:9]]
        lines.append({
            "docEntry": int(v[0]), "lineNum": int(v[1]), "docNum": int(v[2]), "docDate": names[0],
            "vendorName": names[1], "vendorRef": names[2], "itemCode": names[3], "itemName": names[4], "unit": names[5],
            "quantity": float(v[9]), "returned": float(v[10] or 0), "canceled": str(v[11]).strip() == "Y",
        })
        rs.MoveNext()
    return lines


# ── สร้างเอกสารใน SAP ─────────────────────────────────────────
def fetch(company, sql, columns):
    rs = company.GetBusinessObject(BO_RECORDSET)
    rs.DoQuery(sql)
    rows = []
    while not rs.EoF:
        rows.append([rs.Fields.Item(i).Value for i in range(columns)])
        rs.MoveNext()
    return rows


def find_posted(company, doc):
    """คืน (DocEntry, DocNum) ถ้าเอกสารนี้เคยถูกสร้างใน SAP แล้ว

    Ref. 2 = เลขใบเบิก  ส่วนต้นของ Remarks = marker ซึ่งไม่ซ้ำกันในแต่ละเอกสารของ E-MET
    """
    rows = fetch(company, "SELECT DocEntry, DocNum, Comments FROM OIGE "
                          f"WHERE Ref2 = {sql_text(doc['requisitionId'])}", 3)
    family = doc["marker"].split(" ")[0] + " "  # E-MET หรือ E-MET-DEMO
    for entry, num, comments in rows:
        comments = str(comments or "")
        if comments.startswith(doc["marker"] + " |"):
            return int(entry), int(num)
        if not comments.startswith(family):
            raise NotPosted(f"SAP มี Goods Issue เลขที่ {int(num)} ที่ใช้ Ref. 2 = {doc['requisitionId']} อยู่แล้ว และไม่ได้มาจากเอกสารนี้ "
                            "ให้ตรวจก่อนว่าบันทึกเองไปแล้วหรือไม่")
    return None


def has_column(company, table, column):
    return bool(fetch(company, "SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS "
                               f"WHERE TABLE_NAME = {sql_text(table)} AND COLUMN_NAME = {sql_text(column)}", 1))


def find_issue_type(company, name):
    """คืน (ชื่อฟิลด์, ค่าที่เก็บ) ของ Goods Issue Type จากข้อความที่เห็นใน SAP

    เป็นฟิลด์ที่ผู้ใช้เพิ่มเองที่หัวเอกสาร จึงค้นจากรายการค่าที่เลือกได้ของทุกฟิลด์ใน OIGE
    """
    rows = fetch(company, "SELECT DISTINCT T0.AliasID, T0.Descr, T1.FldValue "
                          "FROM CUFD T0 INNER JOIN UFD1 T1 ON T1.TableID = T0.TableID AND T1.FieldID = T0.FieldID "
                          "WHERE T0.TableID IN ('OIGE', 'OIGN', 'OINV') "
                          f"AND (T1.Descr = {sql_text(name)} OR T1.FldValue = {sql_text(name)})", 3)
    found = [(f"U_{alias}", str(value), group_key(str(descr or ""))) for alias, descr, value in rows
             if has_column(company, "OIGE", f"U_{alias}")]
    found = [f for f in found if f[2] == "goodsissuetype"] or found
    if len(found) != 1:
        raise NotPosted(f"ไม่พบ Goods Issue Type ชื่อ \"{name}\" ใน SAP  ตรวจชื่อในตั้งค่าส่งใบเบิกของ E-MET" if not found else
                        f"Goods Issue Type \"{name}\" มีมากกว่าหนึ่งช่องใน SAP: {', '.join(f'{f[0]} = {f[1]}' for f in found)}")
    return found[0][:2]


def month_series(company, doc, object_code):
    """Series ที่ใช้ได้ของเดือนนั้น เช่น GI2711 (ปีงบประมาณ 27 เดือน 11)  คืน (ทุกชื่อของเดือน, ชื่อที่ตรงคำขึ้นต้น, ชื่อ -> เลข)"""
    prefix, tag = doc["seriesPrefix"].upper(), doc["seriesTag"]
    names = {str(name).strip(): int(series) for series, name in
             fetch(company, f"SELECT Series, SeriesName FROM NNM1 WHERE ObjectCode = '{object_code}' AND Locked = 'N'", 2)}
    month = sorted(n for n in names if tag in n)
    return month, [n for n in month if not prefix or n.upper().startswith(prefix + tag)], names


def find_series(company, doc):
    month, matched, names = month_series(company, doc, BO_GOODS_ISSUE)
    if len(matched) != 1:
        raise NotPosted(f"เลือก Series ของ Goods Issue ไม่ได้ ({doc['seriesPrefix'] or 'ไม่ได้ระบุคำขึ้นต้น'}, {doc['seriesTag']})  "
                        f"Series ของเดือนนี้ใน SAP: {', '.join(month) or 'ไม่มี'}  ตั้งคำขึ้นต้นในตั้งค่าส่งใบเบิกของ E-MET")
    return names[matched[0]]


def find_purchase_series(company, doc):
    """Series ของ Purchase Request  None = ใช้ค่าตั้งต้นของ SAP (ไม่ได้ระบุคำขึ้นต้น และ SAP ไม่ได้แยก Series ตามเดือน)"""
    month, matched, names = month_series(company, doc, BO_PURCHASE_REQUEST)
    if doc["seriesPrefix"] and not matched:
        matched = [n for n in names if n.upper() == doc["seriesPrefix"].upper()]  # ระบุชื่อ Series เต็ม
    if not matched and not doc["seriesPrefix"]:
        return None
    if len(matched) != 1:
        raise NotPosted(f"เลือก Series ของ Purchase Request ไม่ได้ ({doc['seriesPrefix'] or 'ไม่ได้ระบุคำขึ้นต้น'}, {doc['seriesTag']})  "
                        f"Series ใน SAP: {', '.join(month or sorted(names)) or 'ไม่มี'}  ตั้งคำขึ้นต้นในตั้งค่าส่ง PR ของ E-MET")
    return names[matched[0]]


def find_dimensions(company, codes):
    """รหัส -> มิติ (1-5) ของ Business Type และ Department ใน SAP"""
    rows = fetch(company, f"SELECT OcrCode, DimCode FROM OOCR WHERE OcrCode IN ({', '.join(map(sql_text, codes))})", 2)
    found = {str(code).strip().upper(): int(dim) for code, dim in rows}
    missing = [c for c in codes if c.upper() not in found]
    if missing:
        raise NotPosted(f"ไม่พบรหัส {', '.join(missing)} ใน Business Type / Department ของ SAP")
    dims = [found[c.upper()] for c in codes]
    if len(set(dims)) < len(dims):
        raise NotPosted(f"รหัส {' และ '.join(codes)} อยู่ในมิติเดียวกันใน SAP จึงลงพร้อมกันไม่ได้")
    return dict(zip(codes, dims))


def resolve(company, doc):
    """แปลงค่าจาก E-MET เป็นค่าที่ SAP เก็บ  ผิดตรงไหนจะแจ้งก่อนเริ่มสร้างเอกสาร"""
    size = fetch(company, "SELECT CHARACTER_MAXIMUM_LENGTH FROM INFORMATION_SCHEMA.COLUMNS "
                          "WHERE TABLE_NAME = 'OIGE' AND COLUMN_NAME = 'Ref2'", 1)
    if size and 0 < int(size[0][0] or 0) < len(doc["requisitionId"]):
        raise NotPosted(f"เลขใบเบิกยาวเกินช่อง Ref. 2 ของ SAP ({int(size[0][0])} ตัวอักษร)")
    if not fetch(company, f"SELECT AcctCode FROM OACT WHERE AcctCode = {sql_text(doc['account'])} AND Postable = 'Y'", 1):
        raise NotPosted(f"ไม่พบบัญชี {doc['account']} ใน SAP หรือเป็นบัญชีที่ลงรายการไม่ได้")
    return {
        "type": find_issue_type(company, doc["issueType"]),
        "series": find_series(company, doc),
        "dims": find_dimensions(company, [doc["businessType"], doc["department"]]),
    }


def fill_line(line, wanted, warehouse, dims):
    line.ItemCode = wanted["itemCode"]
    line.WarehouseCode = warehouse
    line.UseBaseUnits = BO_YES  # จำนวนเป็นหน่วยนับคลัง
    line.Quantity = wanted["quantity"]
    for code, dim in dims.items():
        setattr(line, "CostingCode" + (str(dim) if dim > 1 else ""), code)


def create_issue(company, doc):
    """สร้าง Goods Issue 1 ใบ คืน (DocEntry, DocNum)"""
    values = resolve(company, doc)
    try:
        issue = company.GetBusinessObject(BO_GOODS_ISSUE)
        issue.Series = values["series"]
        issue.DocDate = issue.TaxDate = datetime.strptime(doc["docDate"], "%Y-%m-%d")
        issue.Reference2 = doc["requisitionId"]
        issue.Comments = f"{doc['marker']} | {doc['note']}"[:254]
        issue.UserFields.Fields.Item(values["type"][0]).Value = values["type"][1]
        for i, line in enumerate(doc["lines"]):
            if i:
                issue.Lines.Add()
            fill_line(issue.Lines, line, doc["warehouse"], values["dims"])
            issue.Lines.AccountCode = doc["account"]
        company.StartTransaction()
    except Exception as e:
        raise NotPosted(f"เตรียมเอกสารไม่สำเร็จ: {e}") from e
    return add_and_check(company, issue, doc, "OIGE", "IGE1")


def find_posted_request(company, doc):
    """คืน (DocEntry, DocNum) ถ้าใบนี้เคยถูกสร้างใน SAP แล้ว  ค้นจากส่วนต้นของ Remarks = marker ซึ่งมีเลขที่ใบของ E-MET"""
    start = doc["marker"] + " |"
    rows = fetch(company, f"SELECT DocEntry, DocNum FROM OPRQ WHERE LEFT(Comments, {len(start)}) = {sql_text(start)} ORDER BY DocEntry", 2)
    return (int(rows[0][0]), int(rows[0][1])) if rows else None


def create_request(company, doc):
    """สร้าง Purchase Request 1 ใบ คืน (DocEntry, DocNum)"""
    requester = doc["requester"] or company.UserName
    if not fetch(company, f"SELECT USER_CODE FROM OUSR WHERE USER_CODE = {sql_text(requester)}", 1):
        raise NotPosted(f"ไม่พบผู้ใช้ {requester} ใน SAP  ตรวจผู้ขอในตั้งค่าส่ง PR ของ E-MET")
    series = find_purchase_series(company, doc)
    dims = find_dimensions(company, [doc["businessType"], doc["department"]]) if doc["department"] else {}
    try:
        request = company.GetBusinessObject(BO_PURCHASE_REQUEST)
        if series is not None:
            request.Series = series
        request.ReqType = REQUESTER_IS_USER
        request.Requester = requester
        request.DocDate = request.TaxDate = datetime.strptime(doc["docDate"], "%Y-%m-%d")
        required = datetime.strptime(doc["requiredDate"], "%Y-%m-%d")
        request.RequriedDate = request.DocDueDate = required  # DI API สะกดชื่อนี้ว่า RequriedDate จริง ๆ
        request.Comments = f"{doc['marker']} | {doc['note']}"[:254]
        for i, line in enumerate(doc["lines"]):
            if i:
                request.Lines.Add()
            fill_line(request.Lines, line, doc["warehouse"], dims)
            request.Lines.RequiredDate = required
            if line["price"]:
                request.Lines.UnitPrice = line["price"]
        company.StartTransaction()
    except Exception as e:
        raise NotPosted(f"เตรียมเอกสารไม่สำเร็จ: {e}") from e
    return add_and_check(company, request, doc, "OPRQ", "PRQ1")


def add_and_check(company, document, doc, table, lines_table):
    """บันทึกเอกสารในธุรกรรมที่เปิดไว้แล้ว คืน (DocEntry, DocNum)

    ตรวจจำนวนที่ SAP ลงจริงก่อนยืนยัน ถ้าไม่ตรงกับ E-MET จะย้อนกลับทั้งใบ
    NotPosted = ไม่มีเอกสารเกิดขึ้นแน่นอน  ข้อผิดพลาดอื่น = ไม่แน่ใจ ต้องค้นใน SAP ก่อนลองใหม่
    """
    try:
        if document.Add() != 0:
            raise NotPosted(f"SAP ไม่รับเอกสาร: {company.GetLastErrorCode()} {company.GetLastErrorDescription()}")
        if str(company.GetNewObjectType()).strip() == BO_DRAFT:
            raise NotPosted("บริษัทนี้ตั้งขั้นตอนอนุมัติ (Approval Procedure) ให้เอกสารของผู้ใช้ที่ใช้ส่ง SAP จึงเก็บเป็นฉบับร่างแทนการสร้างเอกสารจริง  "
                            "ยังไม่ได้บันทึกอะไร  ให้ผู้ดูแล SAP ยกเว้นผู้ใช้นี้ หรือใช้ผู้ใช้อื่นที่ไม่ต้องอนุมัติ")
        entry = int(company.GetNewObjectKey())
        wanted = {}
        for line in doc["lines"]:
            key = line["itemCode"].upper()
            wanted[key] = wanted.get(key, 0) + line["quantity"]
        actual = {str(code).strip().upper(): float(qty) for code, qty in fetch(
            company, f"SELECT ItemCode, SUM(InvQty) FROM {lines_table} "
                     f"WHERE DocEntry = {entry} AND WhsCode = {sql_text(doc['warehouse'])} GROUP BY ItemCode", 2)}
        wrong = [c for c in {*wanted, *actual} if abs(wanted.get(c, 0) - actual.get(c, 0)) > 0.0001]
        if wrong:
            raise NotPosted("จำนวนที่ SAP จะลงไม่ตรงกับ E-MET จึงไม่ได้บันทึก: " + ", ".join(
                f"{c} E-MET {wanted.get(c, 0):g} SAP {actual.get(c, 0):g}" for c in sorted(wrong)))
        num = int(fetch(company, f"SELECT DocNum FROM {table} WHERE DocEntry = {entry}", 1)[0][0])
    except NotPosted:
        if company.InTransaction:  # Add ที่ไม่ผ่าน SAP ย้อนกลับให้เองแล้ว
            company.EndTransaction(ROLLBACK)
        raise
    except Exception:
        # ยังไม่ได้ยืนยัน จึงย้อนกลับได้  ถ้าย้อนกลับไม่ได้ด้วย ให้ถือว่าไม่แน่ใจ
        company.EndTransaction(ROLLBACK)
        raise
    company.EndTransaction(COMMIT)
    return entry, num


# งานที่สร้างเอกสารใน SAP  key = ชื่อในค่าที่ E-MET ส่งมาให้ทุกนาที
JOBS = (
    {"key": "issues", "api": "/api/sap-issues", "name": "Goods Issue", "what": "ใบเบิก", "page": "Good Issue SAP > ตั้งค่า",
     "find": find_posted, "create": create_issue},
    {"key": "purchases", "api": "/api/sap-purchases", "name": "Purchase Request", "what": "ร่าง PR",
     "page": "จุดสั่งซื้ออัตโนมัติ > ใบเสนอความต้องการซื้อ > ตั้งค่า SAP", "find": find_posted_request, "create": create_request},
)


# ── E-MET ─────────────────────────────────────────────────────
def call_emet(cfg, token, method, path, body=None, api="/api/sap-stock"):
    request = urllib.request.Request(
        cfg["url"] + api + path,
        method=method,
        data=None if body is None else json.dumps(body, ensure_ascii=False).encode("utf-8"),
        headers={
            "Authorization": f"Bearer {token}",
            "Content-Type": "application/json",
            "User-Agent": f"EMET-SAP-Connector/{VERSION}",
            "X-Emet-Env": cfg["environment"],
        },
    )
    try:
        with urllib.request.urlopen(request, timeout=60) as response:
            return json.load(response)
    except urllib.error.HTTPError as e:
        try:
            message = json.load(e)["error"]
        except Exception:
            message = e.reason
        error = ConnectorError(f"E-MET ตอบกลับ {e.code}: {message}")
        error.http_status = e.code
        raise error from e
    except urllib.error.URLError as e:
        raise ConnectorError(f"ติดต่อ E-MET ไม่ได้: {e.reason}") from e
    except (TimeoutError, json.JSONDecodeError) as e:
        raise ConnectorError(f"E-MET ไม่ตอบกลับตามที่คาดไว้: {e}") from e


# ── คำสั่ง ────────────────────────────────────────────────────
# ค่าของการรันครั้งนี้ ใช้รายงานผลกลับ E-MET  (cfg, token, test_id ของคำขอจากปุ่มทดสอบ)
current = {}


def prepare(command):
    """คืน (cfg, รหัสผ่าน SAP, token) ที่พร้อมใช้"""
    cfg = load_config()
    password, token, confirmed = load_secrets()
    check_token(cfg, token)
    # secrets.dat รุ่นแรกไม่ได้เก็บเซิร์ฟเวอร์ไว้ ใช้ค่าใน config.ini เครื่องนี้แทน
    confirmed = confirmed or target_of(cfg)
    current.update(cfg=cfg, token=token)
    cfg = current["cfg"] = apply_emet_settings(cfg, token, command)
    if target_of(cfg) != confirmed:
        raise ConnectorError(
            f"เซิร์ฟเวอร์หรือผู้ใช้ SAP ไม่ตรงกับที่ยืนยันไว้ในเครื่องนี้ ({cfg['db_server']}, {cfg['sld_server']}, {cfg['user']})\n"
            "  ถ้าตั้งใจเปลี่ยน ให้รัน setup ใหม่บนเครื่องนี้"
        )
    return cfg, password, token


def report(command, ok, message):
    """แจ้งผลให้เห็นในแท็บ DI API SAP  แจ้งไม่ได้ก็ไม่ถือว่างานล้มเหลว"""
    if "cfg" not in current:
        return
    cfg = current["cfg"]
    test_id = current.pop("test_id", None) if command in ("test", "auto") else None
    if test_id:
        command = "test"  # รอบอัตโนมัติที่ทำตามปุ่มทดสอบ
    try:
        call_emet(cfg, current["token"], "POST", "/status", {
            "ok": ok, "command": command, "message": message, "version": VERSION,
            "sqlVersion": str(load_state().get("sql_version", "")),
            "testId": test_id,
            "config": {name: cfg[key] for key, name in SAP_KEYS.items()},
        })
    except ConnectorError as e:
        log.info("แจ้งสถานะกลับ E-MET ไม่ได้ (%s)", e)


def cmd_setup():
    cfg = load_config()
    token = getpass.getpass("รหัสเชื่อมต่อ E-MET (วางด้วยคลิกขวา ไม่แสดงบนจอ): ").strip()
    check_token(cfg, token)
    cfg = apply_emet_settings(cfg, token, "setup")
    log.info("ฐานข้อมูล SAP: %s  SLD: %s  บริษัท: %s", cfg["db_server"], cfg["sld_server"], cfg["company"])
    log.info("รหัสผ่านจะถูกส่งไปที่เซิร์ฟเวอร์นี้ ถ้าไม่ถูกต้องให้กด Ctrl+C")
    password = getpass.getpass(f"รหัสผ่าน SAP ของ {cfg['user']} (ไม่แสดงบนจอ): ")
    if not password:
        raise ConnectorError("ไม่ได้กรอกรหัสผ่าน SAP")
    write_encrypted(SECRETS_FILE, {"sap_password": password, "emet_token": token, "target": target_of(cfg)})
    REJECTED_FILE.unlink(missing_ok=True)
    log.info("เก็บรหัสแบบเข้ารหัสไว้ที่ %s แล้ว  ต่อไปให้รัน test", SECRETS_FILE.name)


def cmd_test():
    return test_connection(*prepare("test"))


def test_connection(cfg, password, token):
    company, version = connect_sap(cfg, password)
    try:
        log.info("ต่อ SAP ได้  บริษัท: %s  ฐาน: %s  SQL Server %s", company.CompanyName, company.CompanyDB, version)
        rows = query_stock(company, cfg["warehouse"], "T0.OnHand <> 0")
        since = current.get("receipts_since")
        receipts = read_receipts(company, cfg["warehouse"], since) if since else None
        wanted = current.get("item_groups")
        items, groups = read_items(company, cfg["warehouse"], wanted) if wanted else ([], [])
    finally:
        company.Disconnect()
    log.info("คลัง %s มีพัสดุที่มียอดคงเหลือ %d รายการ  ตัวอย่าง:", cfg["warehouse"], len(rows))
    for code, name, unit, on_hand, _, _ in rows[:10]:
        log.info("  %s  %s  %g %s", code, name, on_hand, unit)
    if receipts is not None:
        log.info("ใบรับสินค้าตั้งแต่ %s มี %d บรรทัด  ล่าสุด:", since, len(receipts))
        for r in receipts[-5:]:
            log.info("  ใบ %s  %s  %s  %g %s%s", r["docNum"], r["docDate"], r["itemCode"], r["quantity"], r["unit"],
                     "  (ยกเลิก)" if r["canceled"] else "")
    for name in wanted or []:
        count = sum(group_key(r[3]) == group_key(name) for r in items)
        found = group_key(name) in map(group_key, groups)
        log.info("กลุ่มพัสดุ %s  %s", name, f"{count} รหัส" if found else "ไม่พบชื่อนี้ใน SAP")
    if wanted and len({group_key(n) for n in wanted} & set(map(group_key, groups))) < len(wanted):
        log.info("ชื่อกลุ่มทั้งหมดใน SAP: %s", ", ".join(groups))
    codes = call_emet(cfg, token, "GET", "/codes")["codes"]
    known = {c.strip().upper() for c in codes}
    log.info("ต่อ E-MET ฐาน %s ได้  มีพัสดุ %d รายการ  รหัสตรงกับ SAP %d รายการ",
             cfg["environment"], len(codes), sum(r[0].upper() in known for r in rows))
    return (f"ทดสอบผ่าน คลัง {cfg['warehouse']} ใน {cfg['company']} มีพัสดุที่มียอด {len(rows)} รายการ"
            + (f" ข้อมูลพัสดุ {len(items)} รหัส" if wanted else "")
            + (f" ใบรับสินค้าตั้งแต่ {since} {len(receipts)} บรรทัด" if since else "") + " (ยังไม่ได้ส่งเข้า E-MET)")


def cmd_sync():
    cfg, password, token = prepare("sync")
    run_posting(cfg, token)
    return sync_stock(cfg, password, token)


def cmd_auto():
    cfg, password, token = prepare("auto")
    if current.get("test_id"):
        ensure_not_rejected(cfg)  # กดปุ่มซ้ำต้องไม่ทำให้บัญชีถูกล็อก
        report("test", True, test_connection(cfg, password, token))
    run_posting(cfg, token)  # ทุกครั้งที่ Windows เรียก ไม่ต้องรอรอบดึงยอด
    # เผื่อครึ่งนาที เพราะ Windows เรียกไม่ตรงวินาที
    if time.time() - load_state().get("last_auto", 0) < cfg["interval_minutes"] * 60 - 30:
        raise NotDue
    update_state(last_auto=time.time())
    return sync_stock(cfg, password, token)


def sync_stock(cfg, password, token):
    ensure_not_rejected(cfg)
    codes = call_emet(cfg, token, "GET", "/codes")["codes"]
    company, _ = connect_sap(cfg, password)
    try:
        read_at = datetime.now(timezone.utc).isoformat()
        rows = read_stock(company, cfg["warehouse"], codes)
        # อ่านส่วนใดไม่ได้ ก็ยังต้องส่งยอดคงเหลือและส่วนอื่น
        problems = []
        since, wanted = current.get("receipts_since"), current.get("item_groups")
        receipts = items = None
        if wanted:
            try:
                items, groups = read_items(company, cfg["warehouse"], wanted)
            except Exception as e:
                problems.append(f"อ่านข้อมูลพัสดุจาก SAP ไม่ได้: {e}")
        if since:
            try:
                receipts = read_receipts(company, cfg["warehouse"], since)
            except Exception as e:
                problems.append(f"อ่านใบรับสินค้าจาก SAP ไม่ได้: {e}")
        source = {"company": company.CompanyDB, "companyName": company.CompanyName}
    finally:
        company.Disconnect()
    if not rows:
        raise ConnectorError(f"ไม่พบพัสดุในคลัง {cfg['warehouse']}  ตรวจรหัสคลัง")
    result = call_emet(cfg, token, "POST", "/sync",
                       {**source, "warehouse": cfg["warehouse"], "readAt": read_at, "items": rows})
    message = f"ส่งยอดคลัง {cfg['warehouse']} จาก {source['company']} เข้า E-MET ฐาน {cfg['environment']} แล้ว {result['count']} รายการ"
    if items is not None:
        try:
            if len(items) > MAX_ITEMS:
                raise ConnectorError(f"มี {len(items)} รหัส เกิน {MAX_ITEMS} ที่ส่งได้ต่อครั้ง ให้เลือกกลุ่มพัสดุน้อยลงใน E-MET")
            call_emet(cfg, token, "POST", "/sync", {
                "company": source["company"], "warehouse": cfg["warehouse"], "readAt": read_at,
                "requested": wanted, "groups": groups, "items": items,
            }, api="/api/sap-items")
            message += f" ข้อมูลพัสดุ {len(items)} รหัส"
        except ConnectorError as e:
            problems.append(f"ส่งข้อมูลพัสดุไม่สำเร็จ: {e}")
    if receipts is not None:
        try:
            received = send_receipts(cfg, token, source["company"], receipts)
            message += f" และใบรับสินค้า {len(receipts)} บรรทัด" + (f" (รับอัตโนมัติ {received} รายการ)" if received else "")
        except ConnectorError as e:
            problems.append(f"ส่งใบรับสินค้าไม่สำเร็จ: {e}")
    if problems:
        raise ConnectorError(f"{message} แต่" + " และ".join(problems))
    return message


def send_receipts(cfg, token, company, lines):
    """ส่งทุกบรรทัดทุกครั้ง  E-MET จำบรรทัดที่เคยได้รับแล้วเอง  คืนจำนวนที่ถูกรับอัตโนมัติ"""
    # ไม่มีใบรับเลยก็ต้องส่งชุดว่าง 1 ครั้ง เพื่อให้ E-MET รู้ว่าดึงแล้ว
    for i in range(0, max(len(lines), 1), RECEIPTS_PER_POST):
        result = call_emet(cfg, token, "POST", "/sync", {
            "company": company, "warehouse": cfg["warehouse"], "lines": lines[i : i + RECEIPTS_PER_POST],
            "last": i + RECEIPTS_PER_POST >= len(lines),
        }, api="/api/sap-receipts")
    return result["received"]


def posting_config(cfg):
    """คืน (ค่าการเชื่อมต่อของบัญชีที่ใช้สร้างเอกสาร, รหัสผ่าน)"""
    saved = read_encrypted(POSTING_FILE)
    if not saved:
        raise ConnectorError("เครื่องนี้ยังไม่ได้เปิดให้สร้างเอกสารใน SAP  ให้รัน setup-posting")
    cfg = {**cfg, "company": saved["company"], "user": saved["user"]}
    if target_of(cfg) != saved["target"]:
        raise ConnectorError("เซิร์ฟเวอร์ SAP ไม่ตรงกับที่ยืนยันไว้ตอน setup-posting  ถ้าตั้งใจเปลี่ยน ให้รัน setup-posting ใหม่")
    return cfg, saved["password"]


def ensure_same_company(cfg, job):
    wanted = current.get(job["key"])
    if not wanted:
        raise ConnectorError(f"ยังไม่ได้เปิดส่ง{job['what']}ใน E-MET ({job['page']})")
    if wanted["company"] != cfg["company"]:
        raise ConnectorError(f"บริษัท SAP ไม่ตรงกัน  E-MET ตั้งไว้ {wanted['company']} เครื่องนี้ตั้งไว้ {cfg['company']}  จึงไม่ส่ง{job['what']}")


def post_documents(cfg, token, job):
    """สร้างเอกสารให้งานที่รออยู่ทีละใบ  คืน (จำนวนที่สร้างแล้ว, จำนวนที่ SAP ไม่รับ)"""
    cfg, password = posting_config(cfg)
    ensure_same_company(cfg, job)
    ensure_not_rejected(cfg, POSTING_REJECTED_FILE)
    company, _ = connect_sap(cfg, password, POSTING_REJECTED_FILE)
    posted = failed = 0
    try:
        deadline = time.monotonic() + POSTING_SECONDS
        while time.monotonic() < deadline:
            # ส่งชื่อฐานที่เข้าอยู่จริง ไม่ใช่ค่าที่ตั้งไว้
            doc = call_emet(cfg, token, "POST", "/claim", {"company": company.CompanyDB}, api=job["api"])["doc"]
            if not doc:
                break
            try:
                entry, num = job["find"](company, doc) or job["create"](company, doc)
                result = {"ok": True, "docEntry": entry, "docNum": num}
                posted += 1
                log.info("สร้าง %s %s จาก %s", job["name"], num, doc["marker"])
            except NotPosted as e:
                result = {"ok": False, "error": str(e)}
                failed += 1
                log.warning("ส่ง %s ไม่สำเร็จ: %s", doc["marker"], e)
            # ข้อผิดพลาดอื่นไม่แจ้งผล  E-MET จะให้รับใบนี้ใหม่ภายหลัง แล้วค้นใน SAP ก่อนว่าสร้างไปหรือยัง
            call_emet(cfg, token, "POST", "/result", {"id": doc["id"], **result}, api=job["api"])
    finally:
        company.Disconnect()
    return posted, failed


def run_posting(cfg, token):
    """สร้างเอกสารที่รออยู่  งานหนึ่งมีปัญหาไม่หยุดอีกงานหรือการดึงยอด แต่แจ้งให้เห็นในหน้าของงานนั้น"""
    for job in JOBS:
        if not (current.get(job["key"]) or {}).get("waiting"):
            continue
        try:
            posted, failed = post_documents(cfg, token, job)
            log.info("ส่ง%sเข้า SAP %d ใบ ไม่สำเร็จ %d ใบ", job["what"], posted, failed)
            error = ""
        except Exception as e:
            error = str(e)
            log.exception("ส่ง%sเข้า SAP ไม่ได้", job["what"])
        try:
            call_emet(cfg, token, "POST", "/status", {"error": error}, api=job["api"])
        except ConnectorError as e:
            log.info("แจ้งสถานะการส่ง%sกลับ E-MET ไม่ได้ (%s)", job["what"], e)


def cmd_setup_posting():
    cfg, _, _ = prepare("setup")
    log.info("เครื่องนี้จะสร้าง Goods Issue (ตัดสต๊อกจริง) และ Purchase Request ในบริษัทที่ระบุ ตามที่เปิดใช้ใน E-MET  ทดลองกับบริษัททดสอบก่อนเสมอ")
    company = input("Database Name ของบริษัทใน SAP: ").strip()
    user = input("ผู้ใช้ SAP ที่มีสิทธิ์สร้าง Goods Issue / Purchase Request: ").strip()
    cfg = {**cfg, "company": company, "user": user}
    log.info("รหัสผ่านจะถูกส่งไปที่ %s ถ้าไม่ถูกต้องให้กด Ctrl+C", cfg["db_server"])
    password = getpass.getpass(f"รหัสผ่าน SAP ของ {user} ที่ {company} (ไม่แสดงบนจอ): ")
    if not (company and user and password):
        raise ConnectorError("กรอกไม่ครบ")
    write_encrypted(POSTING_FILE, {"company": company, "user": user, "password": password, "target": target_of(cfg)})
    POSTING_REJECTED_FILE.unlink(missing_ok=True)
    log.info("เก็บไว้ที่ %s แล้ว  ต่อไปให้รัน test-posting", POSTING_FILE.name)


def cmd_stop_posting():
    POSTING_FILE.unlink(missing_ok=True)
    log.info("ปิดแล้ว  เครื่องนี้อ่าน SAP อย่างเดียว")


def cmd_test_posting():
    """ตรวจด้วยใบจริงไม่ได้โดยไม่สร้างเอกสาร จึงตรวจการเข้าสู่ระบบและแสดงค่าที่ SAP มี ให้เทียบกับที่ตั้งใน E-MET"""
    cfg, _, _ = prepare("test")
    cfg, password = posting_config(cfg)
    company, _ = connect_sap(cfg, password, POSTING_REJECTED_FILE)
    try:
        log.info("เข้า SAP ได้  บริษัท: %s  ฐาน: %s  ผู้ใช้: %s", company.CompanyName, company.CompanyDB, cfg["user"])
        series = fetch(company, "SELECT TOP 12 SeriesName, Series FROM NNM1 WHERE ObjectCode = '60' AND Locked = 'N' ORDER BY Series DESC", 2)
        log.info("Series ของ Goods Issue ล่าสุด: %s", ", ".join(str(r[0]) for r in series) or "ไม่มี")
        types = fetch(company, "SELECT DISTINCT T0.AliasID, T1.FldValue, T1.Descr FROM CUFD T0 "
                               "INNER JOIN UFD1 T1 ON T1.TableID = T0.TableID AND T1.FieldID = T0.FieldID "
                               "WHERE T0.TableID IN ('OIGE', 'OIGN', 'OINV') AND T1.Descr LIKE N'%ใช้ไป%'", 3)
        for alias, value, name in types:
            log.info("  Goods Issue Type: %s  (U_%s = %s)", name, alias, value)
        used = fetch(company, "SELECT T3.ItmsGrpNam, T1.AcctCode, COUNT(*) FROM IGE1 T1 "
                              "INNER JOIN OITM T2 ON T2.ItemCode = T1.ItemCode INNER JOIN OITB T3 ON T3.ItmsGrpCod = T2.ItmsGrpCod "
                              f"WHERE T1.WhsCode = {sql_text(cfg['warehouse'])} GROUP BY T3.ItmsGrpNam, T1.AcctCode "
                              "ORDER BY T3.ItmsGrpNam, COUNT(*) DESC", 3)
        log.info("บัญชีที่เคยใช้กับคลัง %s:", cfg["warehouse"])
        for group, account, count in used:
            log.info("  %s  %s  %d บรรทัด", group, account, int(count))
        series = fetch(company, f"SELECT TOP 12 SeriesName, Series FROM NNM1 WHERE ObjectCode = '{BO_PURCHASE_REQUEST}' AND Locked = 'N' ORDER BY Series DESC", 2)
        log.info("Series ของ Purchase Request ล่าสุด: %s", ", ".join(str(r[0]) for r in series) or "ไม่มี")
        recent = fetch(company, "SELECT TOP 5 DocNum, ReqType, Requester, ReqName FROM OPRQ ORDER BY DocEntry DESC", 4)
        for num, kind, requester, name in recent:
            log.info("  Purchase Request %s  ผู้ขอ %s %s  (ReqType %s)", num, requester, name, kind)
    finally:
        company.Disconnect()
    if not any(current.get(job["key"]) for job in JOBS):
        raise ConnectorError("เข้า SAP ได้ แต่ใน E-MET ยังไม่ได้เปิดส่งเอกสารใดเลย")
    for job in JOBS:
        try:
            ensure_same_company(cfg, job)
            log.info("%s: พร้อมส่ง  มีรออยู่ %d ใบ", job["name"], current[job["key"]]["waiting"])
        except ConnectorError as e:
            log.warning("%s: %s", job["name"], e)
    log.info("ยังไม่ได้สร้างเอกสารใด")


def cmd_schedule():
    cfg, _, _ = prepare("schedule")
    # pythonw.exe ไม่เปิดหน้าต่างดำทุกครั้งที่รัน
    pythonw = Path(sys.executable).with_name("pythonw.exe")
    python = pythonw if pythonw.exists() else Path(sys.executable)
    done = subprocess.run([
        "schtasks", "/Create", "/F", "/TN", TASK_NAME, "/SC", "MINUTE", "/MO", str(TICK_MINUTES),
        "/TR", f'"{python}" "{Path(__file__).resolve()}" auto',
    ])
    if done.returncode:
        raise ConnectorError("ตั้งเวลาไม่สำเร็จ  ดูข้อความจาก Windows ด้านบน")
    log.info("ตั้งเวลาในชื่อ \"%s\" แล้ว  ดึงยอดทุก %d นาที  เปลี่ยนรอบได้ใน E-MET โดยไม่ต้องรันคำสั่งนี้ซ้ำ",
             TASK_NAME, cfg["interval_minutes"])


def main():
    # คำสั่งที่รายงานผลกลับ E-MET
    jobs = {"test": cmd_test, "sync": cmd_sync, "auto": cmd_auto}
    commands = {"setup": cmd_setup, **jobs, "schedule": cmd_schedule, "setup-posting": cmd_setup_posting,
                "test-posting": cmd_test_posting, "stop-posting": cmd_stop_posting}
    log.setLevel(logging.INFO)
    file_handler = logging.handlers.RotatingFileHandler(LOG_FILE, maxBytes=1_000_000, backupCount=3, encoding="utf-8")
    file_handler.setFormatter(logging.Formatter("%(asctime)s %(levelname)s %(message)s"))
    log.addHandler(file_handler)
    if sys.stdout:  # ไม่มีเมื่อรันด้วย pythonw.exe
        sys.stdout.reconfigure(errors="replace")
        log.addHandler(logging.StreamHandler(sys.stdout))

    if len(sys.argv) != 2 or sys.argv[1] not in commands:
        log.error("ใช้: python %s [%s]", Path(__file__).name, " | ".join(commands))
        return 2
    command = sys.argv[1]
    try:
        message = commands[command]()
        if command in jobs:
            log.info("%s", message)
            report(command, True, message)
        return 0
    except NotDue:
        return 0
    except ConnectorError as e:
        error = str(e)
        log.error("%s", error)
    except ImportError as e:
        error = f"ขาดไลบรารี pywin32 ({e})  ให้รัน: python -m pip install pywin32"
        log.error("%s", error)
    except Exception as e:
        error = f"เกิดข้อผิดพลาดที่ไม่คาดไว้: {e}"
        log.exception("เกิดข้อผิดพลาดที่ไม่คาดไว้")
    if command in jobs:
        report(command, False, error)
    return 1


if __name__ == "__main__":
    sys.exit(main())
