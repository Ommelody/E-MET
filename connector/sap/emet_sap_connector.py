"""โปรแกรมตัวกลาง: อ่านยอดคงเหลือจาก SAP Business One (DI API) ส่งเข้า THAMC e-Material

อ่านอย่างเดียว ไม่สร้างหรือแก้เอกสารใด ๆ ใน SAP
ต้องรันบน Windows ที่ลง SAP DI API และ Python รุ่น bit เดียวกัน (64-bit)  ดูวิธีติดตั้งใน README.md

  python emet_sap_connector.py setup      เก็บรหัสผ่าน SAP และรหัสเชื่อมต่อ E-MET แบบเข้ารหัส
  python emet_sap_connector.py test       ทดสอบเชื่อมต่อ แสดงตัวอย่างยอด ไม่ส่งข้อมูล
  python emet_sap_connector.py sync       อ่านยอดแล้วส่งเข้า E-MET หนึ่งครั้ง
  python emet_sap_connector.py schedule   ตั้งให้ Windows รัน sync ตามรอบ
"""
import configparser
import getpass
import json
import logging
import logging.handlers
import os
import subprocess
import sys
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

HERE = Path(__file__).resolve().parent
CONFIG_FILE = HERE / "config.ini"
SECRETS_FILE = HERE / "secrets.dat"  # เข้ารหัสด้วย Windows DPAPI เปิดได้เฉพาะบัญชี Windows ที่รัน setup
STATE_FILE = HERE / "state.json"  # จำประเภท SQL Server ที่ต่อสำเร็จ
REJECTED_FILE = HERE / "login_rejected.txt"  # มีไฟล์นี้ = SAP ปฏิเสธการเข้าสู่ระบบ sync จะไม่ลองซ้ำ
LOG_FILE = HERE / "connector.log"
TASK_NAME = "EMET SAP Stock Sync"

# SAPbobsCOM.BoDataServerTypes
DB_TYPES = {2019: 15, 2017: 11, 2016: 10, 2014: 8, 2012: 7}
BO_RECORDSET = 300  # SAPbobsCOM.BoObjectTypes.BoRecordset
CODES_PER_QUERY = 200
# SAP ไม่ยอมให้ผู้ใช้เข้าสู่ระบบ (-132 Error during SBO user authentication, -4008 รหัสเดียวกันในบางรุ่น)
LOGIN_REJECTED_CODES = (-132, -4008)

log = logging.getLogger("emet-sap")


class ConnectorError(Exception):
    """ข้อผิดพลาดที่อธิบายให้ผู้ใช้เข้าใจได้"""


# ── ค่าตั้งต้น ────────────────────────────────────────────────
def load_config():
    if not CONFIG_FILE.exists():
        raise ConnectorError("ไม่พบ config.ini  ให้คัดลอก config.example.ini เป็น config.ini แล้วแก้ค่า")
    parser = configparser.ConfigParser(interpolation=None)
    parser.read(CONFIG_FILE, encoding="utf-8-sig")
    cfg = {}
    for section, key in [
        ("sap", "db_server"), ("sap", "sld_server"), ("sap", "company"), ("sap", "user"),
        ("sap", "warehouse"), ("emet", "url"), ("emet", "environment"),
    ]:
        cfg[key] = parser.get(section, key, fallback="").strip()
        if not cfg[key]:
            raise ConnectorError(f"config.ini ยังไม่ได้กรอก {key} ในหัวข้อ [{section}]")
    cfg["sql_version"] = parser.get("sap", "sql_version", fallback="auto").strip().lower()
    if cfg["sql_version"] != "auto" and cfg["sql_version"] not in map(str, DB_TYPES):
        raise ConnectorError(f"sql_version ต้องเป็น auto หรือ {', '.join(map(str, DB_TYPES))}")
    if cfg["environment"] not in ("demo", "production"):
        raise ConnectorError("environment ต้องเป็น demo หรือ production")
    url = urllib.parse.urlsplit(cfg["url"])
    if url.scheme != "https" and url.hostname not in ("localhost", "127.0.0.1"):
        raise ConnectorError("url ของ E-MET ต้องขึ้นต้นด้วย https://")
    cfg["url"] = cfg["url"].rstrip("/")
    try:
        cfg["interval"] = parser.getint("emet", "interval_minutes", fallback=30)
    except ValueError:
        raise ConnectorError("interval_minutes ต้องเป็นตัวเลข") from None
    if not 5 <= cfg["interval"] <= 1439:
        raise ConnectorError("interval_minutes ต้องอยู่ระหว่าง 5 ถึง 1439")
    return cfg


def load_secrets():
    """ลำดับ: ตัวแปรแวดล้อม SAP_PASSWORD / EMET_TOKEN แล้วจึงค่าที่เก็บจาก setup"""
    saved = {}
    if SECRETS_FILE.exists():
        import win32crypt

        try:
            saved = json.loads(win32crypt.CryptUnprotectData(SECRETS_FILE.read_bytes(), None, None, None, 0)[1])
        except Exception as e:
            raise ConnectorError("เปิด secrets.dat ไม่ได้  ต้องใช้บัญชี Windows เดียวกับตอนรัน setup หรือรัน setup ใหม่") from e
    return os.environ.get("SAP_PASSWORD") or saved.get("sap_password"), os.environ.get("EMET_TOKEN") or saved.get("emet_token")


def check_token(cfg, token):
    if not token:
        raise ConnectorError("ยังไม่มีรหัสเชื่อมต่อ E-MET  ให้รัน setup")
    # รหัสขึ้นต้นด้วย emsap_demo_ หรือ emsap_production_  กันส่งยอดผิดฐาน
    if not token.startswith(f"emsap_{cfg['environment']}_"):
        raise ConnectorError(f"รหัสเชื่อมต่อไม่ใช่ของฐาน {cfg['environment']} ที่ระบุใน config.ini")


# ── SAP ───────────────────────────────────────────────────────
def connect_sap(cfg, password):
    """คืน (company, รุ่น SQL Server ที่ต่อได้)"""
    import win32com.client

    if not password:
        raise ConnectorError("ยังไม่มีรหัสผ่าน SAP  ให้รัน setup")
    if cfg["sql_version"] != "auto":
        versions = [int(cfg["sql_version"])]
    else:
        remembered = None
        if STATE_FILE.exists():
            state = json.loads(STATE_FILE.read_text(encoding="utf-8"))
            remembered = state["sql_version"] if state.get("db_server") == cfg["db_server"] else None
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
            STATE_FILE.write_text(json.dumps({"db_server": cfg["db_server"], "sql_version": version}), encoding="utf-8")
            REJECTED_FILE.unlink(missing_ok=True)
            return company, version
        code = company.GetLastErrorCode()
        message = f"{code} {company.GetLastErrorDescription()}"
        # ลองรุ่นอื่นต่อเท่ากับใส่รหัสผิดซ้ำ บัญชี SAP อาจถูกล็อก จึงหยุดทันที
        if code in LOGIN_REJECTED_CODES or any(w in message.lower() for w in ("password", "locked", "credential")):
            REJECTED_FILE.write_text(message, encoding="utf-8")
            raise ConnectorError(
                f"SAP ไม่ยอมให้ผู้ใช้ {cfg['user']} เข้าสู่ระบบบริษัท {cfg['company']} ({message})\n"
                "  หยุดลองแล้วเพื่อไม่ให้บัญชีถูกล็อก และ sync ตามรอบจะไม่ลองซ้ำจนกว่าจะรัน setup ใหม่หรือ test ผ่าน\n"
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


# ── E-MET ─────────────────────────────────────────────────────
def call_emet(cfg, token, method, path, body=None):
    request = urllib.request.Request(
        cfg["url"] + "/api/sap-stock" + path,
        method=method,
        data=None if body is None else json.dumps(body, ensure_ascii=False).encode("utf-8"),
        headers={
            "Authorization": f"Bearer {token}",
            "Content-Type": "application/json",
            "User-Agent": "EMET-SAP-Connector/1.0",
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
        raise ConnectorError(f"E-MET ตอบกลับ {e.code}: {message}") from e
    except urllib.error.URLError as e:
        raise ConnectorError(f"ติดต่อ E-MET ไม่ได้: {e.reason}") from e
    except (TimeoutError, json.JSONDecodeError) as e:
        raise ConnectorError(f"E-MET ไม่ตอบกลับตามที่คาดไว้: {e}") from e


# ── คำสั่ง ────────────────────────────────────────────────────
def cmd_setup():
    import win32crypt

    cfg = load_config()
    password = getpass.getpass(f"รหัสผ่าน SAP ของ {cfg['user']} (ไม่แสดงบนจอ): ")
    token = getpass.getpass("รหัสเชื่อมต่อ E-MET (วางด้วยคลิกขวา ไม่แสดงบนจอ): ").strip()
    if not password:
        raise ConnectorError("ไม่ได้กรอกรหัสผ่าน SAP")
    check_token(cfg, token)
    data = json.dumps({"sap_password": password, "emet_token": token}).encode("utf-8")
    SECRETS_FILE.write_bytes(win32crypt.CryptProtectData(data, TASK_NAME, None, None, None, 0))
    REJECTED_FILE.unlink(missing_ok=True)
    log.info("เก็บรหัสแบบเข้ารหัสไว้ที่ %s แล้ว  ต่อไปให้รัน test", SECRETS_FILE.name)


def cmd_test():
    cfg = load_config()
    password, token = load_secrets()
    company, version = connect_sap(cfg, password)
    try:
        log.info("ต่อ SAP ได้  บริษัท: %s  ฐาน: %s  SQL Server %s", company.CompanyName, company.CompanyDB, version)
        rows = query_stock(company, cfg["warehouse"], "T0.OnHand <> 0")
    finally:
        company.Disconnect()
    log.info("คลัง %s มีพัสดุที่มียอดคงเหลือ %d รายการ  ตัวอย่าง:", cfg["warehouse"], len(rows))
    for code, name, unit, on_hand, _, _ in rows[:10]:
        log.info("  %s  %s  %g %s", code, name, on_hand, unit)
    check_token(cfg, token)
    codes = call_emet(cfg, token, "GET", "/codes")["codes"]
    known = {c.strip().upper() for c in codes}
    log.info("ต่อ E-MET ฐาน %s ได้  มีพัสดุ %d รายการ  รหัสตรงกับ SAP %d รายการ",
             cfg["environment"], len(codes), sum(r[0].upper() in known for r in rows))
    log.info("ทดสอบผ่าน ยังไม่ได้ส่งยอดเข้า E-MET")


def cmd_sync():
    cfg = load_config()
    password, token = load_secrets()
    check_token(cfg, token)
    if REJECTED_FILE.exists():
        raise ConnectorError("ข้ามรอบนี้ เพราะ SAP ปฏิเสธการเข้าสู่ระบบครั้งก่อน  แก้รหัสผ่านด้วย setup หรือรัน test ให้ผ่านก่อน")
    codes = call_emet(cfg, token, "GET", "/codes")["codes"]
    company, _ = connect_sap(cfg, password)
    try:
        read_at = datetime.now(timezone.utc).isoformat()
        rows = read_stock(company, cfg["warehouse"], codes)
        source = {"company": company.CompanyDB, "companyName": company.CompanyName}
    finally:
        company.Disconnect()
    if not rows:
        raise ConnectorError(f"ไม่พบพัสดุในคลัง {cfg['warehouse']}  ตรวจรหัสคลังใน config.ini")
    result = call_emet(cfg, token, "POST", "/sync",
                       {**source, "warehouse": cfg["warehouse"], "readAt": read_at, "items": rows})
    log.info("ส่งยอดคลัง %s จาก %s เข้า E-MET ฐาน %s แล้ว %d รายการ",
             cfg["warehouse"], source["company"], cfg["environment"], result["count"])


def cmd_schedule():
    cfg = load_config()
    # pythonw.exe ไม่เปิดหน้าต่างดำทุกครั้งที่รัน
    pythonw = Path(sys.executable).with_name("pythonw.exe")
    python = pythonw if pythonw.exists() else Path(sys.executable)
    done = subprocess.run([
        "schtasks", "/Create", "/F", "/TN", TASK_NAME, "/SC", "MINUTE", "/MO", str(cfg["interval"]),
        "/TR", f'"{python}" "{Path(__file__).resolve()}" sync',
    ])
    if done.returncode:
        raise ConnectorError("ตั้งเวลาไม่สำเร็จ  ดูข้อความจาก Windows ด้านบน")
    log.info("ตั้งให้รันทุก %d นาทีแล้ว ในชื่อ \"%s\"  ผลแต่ละครั้งดูได้ใน %s", cfg["interval"], TASK_NAME, LOG_FILE.name)


def main():
    commands = {"setup": cmd_setup, "test": cmd_test, "sync": cmd_sync, "schedule": cmd_schedule}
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
    try:
        commands[sys.argv[1]]()
        return 0
    except ConnectorError as e:
        log.error("%s", e)
    except ImportError as e:
        log.error("ขาดไลบรารี pywin32 (%s)  ให้รัน: python -m pip install pywin32", e)
    except Exception:
        log.exception("เกิดข้อผิดพลาดที่ไม่คาดไว้")
    return 1


if __name__ == "__main__":
    sys.exit(main())
