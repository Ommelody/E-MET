import { useEffect, useState } from "react";
import { Play, Printer, FileSpreadsheet, FolderOpen, Loader2, ChevronLeft, ChevronRight, ArrowLeftRight, TrendingUp, Building2, Zap } from "lucide-react";
import * as XLSX from "xlsx";
import { reportsApi, authApi } from "../lib/api";
import { fmtBaht, fmtDate, fmtDateTime, fmtNumber, todayISO, firstOfMonthISO } from "../lib/format";
import { Card, Button, inputClass, PageHeader, useToast, FiscalYearSelect, CardList, ListCard, TableWrap } from "../ui";
import { fiscalRange, fiscalYearOf, matchFiscalYear, monthsBetween, thMonthLabel } from "../lib/fiscal";
import type { User } from "../types";

const REPORT_TYPES = [
  { id: "approvedIssued", name: "1. ใบจ่ายพัสดุสำเร็จ (Approved & Issued)", dated: true },
  { id: "cancelledRejected", name: "2. ใบเบิกที่ถูกปฏิเสธ/ไม่อนุมัติ", dated: true },
  { id: "potentialOverStock", name: "3. ใบอนุมัติเบิกเกินยอดสต๊อกคลัง", dated: true },
  { id: "backorderedItems", name: "4. รายการค้างจ่ายตกค้าง", dated: true },
  { id: "fulfilledBackorders", name: "5. จัดจ่ายค้างจ่ายแล้ว", dated: true },
  { id: "dailyRequisition", name: "6. สรุปใบเบิกจ่ายรายวัน (Daily Log)", dated: true },
  { id: "inventoryStock", name: "7. พัสดุในคลังทั้งหมด (Stock balance)", dated: false },
  { id: "stockMovement", name: "8. ความเคลื่อนไหวสต๊อก (Stock Movement)", dated: true },
  { id: "stockOnhand", name: "9. ยอดคงเหลือปัจจุบัน (Stock On-hand)", dated: false },
  { id: "stockCount", name: "10. ใบนับสต๊อก (Stock Count Sheet)", dated: false },
  // สรุปจากข้อมูลใบจ่ายสำเร็จ (รายงาน 1) — รวมยอดฝั่งเบราว์เซอร์
  { id: "summaryByDepartment", name: "11. สรุปการจ่ายพัสดุรายแผนก (ปีงบประมาณ)", dated: true, source: "approvedIssued", summary: true },
  { id: "summaryByItem", name: "12. สรุปการจ่ายพัสดุรายรายการ (ปีงบประมาณ)", dated: true, source: "approvedIssued", summary: true },
  { id: "summaryByMonth", name: "13. สรุปการจ่ายพัสดุรายเดือน (ปีงบประมาณ)", dated: true, source: "approvedIssued", summary: true },
  { id: "stockAdjustments", name: "14. การปรับปรุงสต๊อก พร้อมเหตุผล (Stock Adjustment)", dated: true },
] as { id: string; name: string; dated: boolean; source?: string; summary?: boolean }[];

// ── รวมยอดรายงานสรุป จากแถวของรายงาน "ใบจ่ายพัสดุสำเร็จ" ──────────
const TOTAL = "รวมทั้งสิ้น";
const pct = (v: number, total: number) => (total > 0 ? Math.round((v / total) * 10000) / 100 : 0);
const AGG: Record<string, (rows: any[], f: any) => any[]> = {
  summaryByDepartment: (rows) => {
    const g: Record<string, { reqs: Set<string>; lines: number; value: number }> = {};
    rows.forEach((r) => {
      const k = r.department || "(ไม่ระบุแผนก)";
      g[k] ||= { reqs: new Set(), lines: 0, value: 0 };
      g[k].reqs.add(r.requisitionId); g[k].lines++; g[k].value += Number(r.totalValue) || 0;
    });
    const total = Object.values(g).reduce((s, x) => s + x.value, 0);
    const out = Object.entries(g).sort((a, b) => b[1].value - a[1].value).map(([k, x]) => ({
      "แผนก": k, "จำนวนใบเบิก": x.reqs.size, "จำนวนรายการ": x.lines, "มูลค่าจ่าย (บาท)": Math.round(x.value * 100) / 100, "สัดส่วน (%)": pct(x.value, total),
    }));
    if (out.length) out.push({ "แผนก": TOTAL, "จำนวนใบเบิก": new Set(rows.map((r) => r.requisitionId)).size, "จำนวนรายการ": rows.length, "มูลค่าจ่าย (บาท)": Math.round(total * 100) / 100, "สัดส่วน (%)": 100 });
    return out;
  },
  summaryByItem: (rows) => {
    const g: Record<string, { code: string; name: string; unit: string; qty: number; value: number; deps: Set<string>; reqs: Set<string> }> = {};
    rows.forEach((r) => {
      const k = `${r.itemCode}|${r.itemName}`;
      g[k] ||= { code: r.itemCode, name: r.itemName, unit: r.unit, qty: 0, value: 0, deps: new Set(), reqs: new Set() };
      g[k].qty += Number(r.dispensedQuantity) || 0; g[k].value += Number(r.totalValue) || 0;
      g[k].deps.add(r.department); g[k].reqs.add(r.requisitionId);
    });
    const total = Object.values(g).reduce((s, x) => s + x.value, 0);
    const out: any[] = Object.values(g).sort((a, b) => b.value - a.value).map((x) => ({
      "รหัสพัสดุ": x.code, "ชื่อพัสดุ": x.name, "หน่วย": x.unit, "จำนวนจ่ายรวม": x.qty, "มูลค่าจ่าย (บาท)": Math.round(x.value * 100) / 100,
      "สัดส่วน (%)": pct(x.value, total), "จำนวนแผนกที่เบิก": x.deps.size, "จำนวนใบเบิก": x.reqs.size,
    }));
    if (out.length) out.push({ "รหัสพัสดุ": "", "ชื่อพัสดุ": TOTAL, "หน่วย": "", "จำนวนจ่ายรวม": "", "มูลค่าจ่าย (บาท)": Math.round(total * 100) / 100, "สัดส่วน (%)": 100, "จำนวนแผนกที่เบิก": new Set(rows.map((r) => r.department)).size, "จำนวนใบเบิก": new Set(rows.map((r) => r.requisitionId)).size });
    return out;
  },
  summaryByMonth: (rows, f) => {
    const g: Record<string, { reqs: Set<string>; lines: number; value: number }> = {};
    rows.forEach((r) => {
      const k = String(r.requisitionDate || "").slice(0, 7);
      if (!k) return;
      g[k] ||= { reqs: new Set(), lines: 0, value: 0 };
      g[k].reqs.add(r.requisitionId); g[k].lines++; g[k].value += Number(r.totalValue) || 0;
    });
    // แสดงครบทุกเดือนในช่วงที่เลือก (เดือนที่ไม่มีการจ่ายเป็น 0)
    const keys = f.startDate && f.endDate ? monthsBetween(f.startDate, f.endDate) : Object.keys(g).sort();
    Object.keys(g).forEach((k) => { if (!keys.includes(k)) keys.push(k); });
    keys.sort();
    const thisMonth = todayISO().slice(0, 7);
    let cum = 0;
    const out: any[] = keys.map((k) => {
      const x = g[k] || { reqs: new Set(), lines: 0, value: 0 };
      cum += x.value;
      const future = k > thisMonth; // เดือนที่ยังมาไม่ถึง ไม่แสดงยอดสะสม
      return { "เดือน": thMonthLabel(k), "จำนวนใบเบิก": x.reqs.size, "จำนวนรายการ": x.lines, "มูลค่าจ่าย (บาท)": Math.round(x.value * 100) / 100, "มูลค่าสะสม (บาท)": future ? "" : Math.round(cum * 100) / 100 };
    });
    if (out.length) out.push({ "เดือน": TOTAL, "จำนวนใบเบิก": new Set(rows.map((r) => r.requisitionId)).size, "จำนวนรายการ": rows.length, "มูลค่าจ่าย (บาท)": Math.round(cum * 100) / 100, "มูลค่าสะสม (บาท)": "" });
    return out;
  },
};

// นิยาม header + วิธี map แต่ละ row เป็น array cell ของแต่ละรายงาน
const SPEC: Record<string, { headers: string[]; map: (r: any) => any[] }> = {
  approvedIssued: {
    headers: ["ID ใบเบิก", "วันที่เบิก", "แผนก", "ผู้ยื่นขอเบิก", "รหัสพัสดุ", "ชื่อวัสดุ", "จน.จ่ายจริง", "หน่วย", "ราคา/หน่วย", "มูลค่าจ่าย", "ผู้อนุมัติจ่าย"],
    map: (r) => [r.requisitionId, fmtDate(r.requisitionDate), r.department, r.requestorName, r.itemCode, r.itemName, r.dispensedQuantity, r.unit, fmtBaht(r.unitPrice), fmtBaht(r.totalValue), r.approvedBy],
  },
  cancelledRejected: {
    headers: ["ID ใบเบิก", "วันที่ส่งเรื่อง", "แผนก", "ผู้เบิก", "รหัสพัสดุ", "ชื่อพัสดุ", "จน.ยื่น", "หน่วย", "ผู้ไม่อนุมัติ", "ขั้นตอนปฏิเสธ"],
    map: (r) => [r.requisitionId, fmtDate(r.requisitionDate), r.department, r.requestorName, r.itemCode, r.itemName, r.requestedQuantity, r.unit, r.rejectedBy, r.status],
  },
  potentialOverStock: {
    headers: ["ID ใบเบิก", "วันที่ส่งเบิก", "แผนก", "ผู้ร้องขอ", "รหัสพัสดุ", "ชื่อพัสดุ", "จน.ต้องการ", "สต๊อกคงเหลือ", "หน่วย", "สถานะ"],
    map: (r) => [r.requisitionId, fmtDate(r.requisitionDate), r.department, r.requestorName, r.itemCode, r.itemName, r.requestedQuantity, r.currentStock, r.unit, r.status],
  },
  backorderedItems: {
    headers: ["ID ใบเบิก", "วันที่ส่งเบิก", "แผนก", "ผู้เบิก", "รหัสพัสดุ", "ชื่อพัสดุค้างจ่าย", "จน.คงค้าง", "หน่วย", "หมายเหตุ"],
    map: (r) => [r.requisitionId, fmtDate(r.requisitionDate), r.department, r.requestorName, r.itemCode, r.itemName, r.backorderedQuantity, r.unit, r.itemNote],
  },
  fulfilledBackorders: {
    headers: ["ID ใบเบิก", "วันที่จ่ายค้าง", "แผนก", "ผู้เบิก", "รหัสพัสดุ", "ชื่อพัสดุ", "จน.จ่ายค้างออก", "หน่วย", "ผู้จ่าย", "หมายเหตุ"],
    map: (r) => [r.requisitionId, fmtDateTime(r.fulfillmentDate), r.department, r.requestorName, r.itemCode, r.itemName, r.fulfilledQuantity, r.unit, r.fulfilledBy, r.itemNote],
  },
  dailyRequisition: {
    headers: ["ID ใบเบิก", "เวลาออก", "แผนก", "ผู้ยื่นเบิก", "รหัสพัสดุ", "ชื่อพัสดุ", "จน.ต้องการ", "จน.จ่ายจริง", "ค้างจ่าย?", "สถานะ"],
    map: (r) => [r.requisitionId, r.creationTime, r.department, r.requestorName, r.itemCode, r.itemName, r.requestedQuantity, r.dispensedQuantity ?? "-", r.itemIsBackordered === "Yes" ? "ติดค้างจ่าย" : "-", r.status],
  },
  inventoryStock: {
    headers: ["ID", "รหัส", "ชื่อวัสดุ", "หมวดหมู่", "ที่ตั้ง", "คงเหลือ", "หน่วย", "Min Stock", "ราคา/หน่วย", "มูลค่ารวม", "อัปเดตล่าสุด"],
    map: (r) => [r["ID"], r["รหัส"], r["ชื่อวัสดุ"], r["หมวดหมู่"], r["ที่ตั้ง"], r["คงเหลือ"], r["หน่วย"], r["Min Stock"], fmtBaht(r["ราคา/หน่วย"]), fmtBaht(r["มูลค่ารวม"]), fmtDateTime(r["อัปเดตล่าสุด"])],
  },
  stockMovement: {
    headers: ["เวลา", "ประเภท", "รหัสพัสดุ", "ชื่อพัสดุ", "เปลี่ยนแปลง", "หน่วย", "คงเหลือ", "อ้างอิง", "โดย/รับโดย", "หมายเหตุ"],
    map: (r) => [fmtDateTime(r.timestamp), r.typeLabel, r.itemCode, r.itemName, `${r.quantityChange > 0 ? "+" : ""}${r.quantityChange} ${r.unit}`, r.unit, r.newStockQuantity, r.referenceNo, r.receivedBy, r.notes],
  },
  stockAdjustments: {
    headers: ["เลขที่", "เวลา", "รหัสพัสดุ", "ชื่อพัสดุ", "ยอดเดิม", "ยอดใหม่", "ส่วนต่าง", "หน่วย", "มูลค่า", "เหตุผล", "รายละเอียด", "อ้างอิง", "ผู้ปรับ"],
    map: (r) => [r.id, fmtDateTime(r.timestamp), r.itemCode, r.itemName, fmtNumber(r.from), fmtNumber(r.to), `${r.diff > 0 ? "+" : ""}${fmtNumber(r.diff)}`, r.unit, fmtBaht(r.value), r.reason, r.detail, r.referenceNo, r.by],
  },
  stockOnhand: {
    headers: ["รหัส", "ชื่อวัสดุ", "หมวดหมู่", "ที่ตั้ง", "คงเหลือ", "หน่วย", "Min Stock", "ราคา/หน่วย", "มูลค่ารวม", "สถานะ"],
    map: (r) => [r.code, r.name, r.category, r.location, `${fmtNumber(r.quantity)}`, r.unit, fmtNumber(r.minQuantity), fmtBaht(r.unitPrice), fmtBaht(r.totalValue), r.status],
  },
  stockCount: {
    headers: ["รหัส", "ชื่อวัสดุ", "ที่ตั้ง", "หน่วย", "คงเหลือ(ระบบ)", "นับจริง", "ผลต่าง"],
    map: (r: any) => [r.code, r.name, r.location, r.unit, fmtNumber(r.quantity), "", ""],
  },
};

// รายงานสรุป: คอลัมน์ตาม key ของแถวที่ AGG สร้าง
const numCell = (v: any) => (v === "" ? "" : fmtNumber(v));
const bahtCell = (v: any) => (v === "" ? "" : fmtBaht(v));
Object.assign(SPEC, {
  summaryByDepartment: {
    headers: ["แผนก", "จำนวนใบเบิก", "จำนวนรายการ", "มูลค่าจ่าย (บาท)", "สัดส่วน (%)"],
    map: (r: any) => [r["แผนก"], numCell(r["จำนวนใบเบิก"]), numCell(r["จำนวนรายการ"]), bahtCell(r["มูลค่าจ่าย (บาท)"]), `${r["สัดส่วน (%)"]}%`],
  },
  summaryByItem: {
    headers: ["รหัสพัสดุ", "ชื่อพัสดุ", "หน่วย", "จำนวนจ่ายรวม", "มูลค่าจ่าย (บาท)", "สัดส่วน (%)", "จำนวนแผนกที่เบิก", "จำนวนใบเบิก"],
    map: (r: any) => [r["รหัสพัสดุ"], r["ชื่อพัสดุ"], r["หน่วย"], numCell(r["จำนวนจ่ายรวม"]), bahtCell(r["มูลค่าจ่าย (บาท)"]), `${r["สัดส่วน (%)"]}%`, numCell(r["จำนวนแผนกที่เบิก"]), numCell(r["จำนวนใบเบิก"])],
  },
  summaryByMonth: {
    headers: ["เดือน", "จำนวนใบเบิก", "จำนวนรายการ", "มูลค่าจ่าย (บาท)", "มูลค่าสะสม (บาท)"],
    map: (r: any) => [r["เดือน"], numCell(r["จำนวนใบเบิก"]), numCell(r["จำนวนรายการ"]), bahtCell(r["มูลค่าจ่าย (บาท)"]), bahtCell(r["มูลค่าสะสม (บาท)"])],
  },
});

const TIME_PRESETS = [
  { label: "☀️ ทั้งวัน", s: "00:00", e: "23:59" },
  { label: "🕛 ถึงเที่ยง", s: "00:00", e: "12:00" },
  { label: "🌙 หลังเที่ยง", s: "12:00", e: "23:59" },
];


// ── พิมพ์ / บันทึก PDF ผ่านหน้าต่างพิมพ์ของเบราว์เซอร์ (ฟอนต์ไทย Sarabun) ──
const esc = (s: any) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const PRINT_CSS = `*{box-sizing:border-box}body{font-family:'Sarabun',sans-serif;font-size:11px;color:#111;margin:0}
h1{text-align:center;font-size:16px;margin:0 0 2px}.sub{text-align:center;font-size:11px;color:#555;margin:0 0 10px}
.meta{display:flex;justify-content:space-between;gap:12px;font-size:11px;margin-bottom:6px}
table{width:100%;border-collapse:collapse}th,td{border:1px solid #444;padding:4px 5px;vertical-align:top}
th{background:#eee;font-size:10.5px}thead{display:table-header-group}tr{page-break-inside:avoid}
td.c{text-align:center}td.r{text-align:right;white-space:nowrap}tfoot td{font-weight:700;background:#f6f6f6}
.page{page-break-after:always}
.big{font-size:14px}.big h1{font-size:20px}.big .sub{font-size:13px}.big .meta{font-size:14px}.big th{font-size:13.5px;padding:6px;white-space:nowrap}.big td{padding:6px 7px}.big .sign{font-size:14px;margin-top:40px}.page:last-child{page-break-after:auto}
.sign{margin-top:28px;display:flex;justify-content:space-around;text-align:center;font-size:11px;page-break-inside:avoid}
.prt{position:fixed;top:8px;right:8px}.prt button{font-family:'Sarabun';padding:8px 14px;border:none;border-radius:6px;cursor:pointer;font-size:13px}
.b1{background:#1f6b46;color:#fff}.b2{background:#e2e8f0;margin-right:6px}@media print{.prt{display:none}}`;

function openPrintWindow(title: string, orientation: "portrait" | "landscape", bodyHtml: string): boolean {
  const w = window.open("", "_blank");
  if (!w) return false;
  w.document.write(`<!doctype html><html lang="th"><head><meta charset="utf-8"><title>${esc(title)}</title>
  <link href="https://fonts.googleapis.com/css2?family=Sarabun:wght@400;600;700&display=swap" rel="stylesheet">
  <style>@page{size:A4 ${orientation};margin:1cm 1cm 1.3cm;@bottom-right{content:"หน้า " counter(page) " / " counter(pages);font-family:Sarabun,sans-serif;font-size:10px;color:#444}}${PRINT_CSS}</style></head><body>
  <div class="prt"><button class="b2" onclick="window.close()">ปิด</button><button class="b1" onclick="window.print()">พิมพ์ / บันทึก PDF</button></div>
  ${bodyHtml}
  <script>window.onload=function(){var go=function(){setTimeout(function(){window.print();},200);};if(document.fonts&&document.fonts.ready){document.fonts.ready.then(go);}else{go();}};<\/script></body></html>`);
  w.document.close();
  return true;
}

const thDate = (iso: string) => (iso ? new Date(iso + "T00:00:00").toLocaleDateString("th-TH", { dateStyle: "medium" }) : "");

export default function Reports({ user }: { user: User }) {
  const toast = useToast();
  const [type, setType] = useState("");
  const [department, setDepartment] = useState("");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState(todayISO());
  const [startTime, setStartTime] = useState("00:00");
  const [endTime, setEndTime] = useState("23:59");
  const [category, setCategory] = useState("");
  const [location, setLocation] = useState("");
  const [rows, setRows] = useState<any[]>([]);
  const [raw, setRaw] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [ran, setRan] = useState(false);
  const [page, setPage] = useState(1);
  const pageSize = REPORT_TYPES.find((r) => r.id === type)?.summary ? 50 : 12;
  const [quick, setQuick] = useState<any>(null);
  const [departments, setDepartments] = useState<string[]>([]);
  // เงื่อนไขที่ใช้ตอนกดสร้างรายงานล่าสุด (ใช้แสดงหัวกระดาษตอนพิมพ์)
  const [ranFilters, setRanFilters] = useState<any>({});

  useEffect(() => { authApi.departments().then((d) => setDepartments(d || [])).catch(() => setDepartments([])); }, []);

  useEffect(() => { reportsApi.quick(30).then(setQuick).catch(() => setQuick(null)); }, []);

  useEffect(() => {
    const first = firstOfMonthISO();
    setStartDate(first);
  }, []);

  const meta = REPORT_TYPES.find((r) => r.id === type);
  const spec = type ? SPEC[type] : null;

  const run = async () => {
    if (!type) return toast.push({ type: "error", msg: "กรุณาเลือกประเภทรายงาน" });
    setLoading(true); setRan(true); setRows([]); setRaw([]);
    try {
      const noDate = type === "inventoryStock" || type === "stockOnhand" || type === "stockCount";
      const filters: any = noDate
        ? { category, location }
        : { department, startDate, endDate, startTime, endTime };
      const endpoint = type === "stockCount" ? "stockOnhand" : meta?.source || type;
      let data = await reportsApi.run(endpoint, filters);
      if (AGG[type]) data = AGG[type](data || [], filters);
      setRanFilters(filters);
      setRaw(data || []);
      setRows((data || []).map((r) => SPEC[type].map(r)));
      setPage(1);
    } catch (e: any) { toast.push({ type: "error", msg: e.message }); }
    finally { setLoading(false); }
  };

  const printStockCount = () => {
    if (raw.length === 0) return toast.push({ type: "error", msg: "ไม่มีข้อมูล — กดสร้างรายงานก่อน" });
    const body = raw.map((r: any, i: number) => `<tr><td class=c>${i + 1}</td><td>${esc(r.code)}</td><td>${esc(r.name)}</td><td class=c>${esc(r.location)}</td><td class=c>${esc(r.unit)}</td><td class=r>${fmtNumber(r.quantity)}</td><td></td><td></td><td></td></tr>`).join("");
    const ok = openPrintWindow("ใบนับสต๊อก", "portrait", `
    <h1>ใบนับสต๊อกพัสดุ (Stock Count Sheet)</h1>
    <div class="sub">THAMC e-Material — ระบบเบิกจ่ายวัสดุและพัสดุคงคลัง</div>
    <div class="meta"><span>วันที่นับ: ${new Date().toLocaleDateString("th-TH", { dateStyle: "long" })}</span><span>รวม ${raw.length} รายการ</span></div>
    <table><thead><tr><th style="width:5%">ลำดับ</th><th style="width:13%">รหัส</th><th>ชื่อวัสดุ</th><th style="width:11%">ที่ตั้ง</th><th style="width:8%">หน่วย</th><th style="width:11%">คงเหลือ(ระบบ)</th><th style="width:11%">นับจริง</th><th style="width:10%">ผลต่าง</th><th style="width:12%">หมายเหตุ</th></tr></thead><tbody>${body.replace(/<tr>/g, '<tr style="height:24px">')}</tbody></table>
    <div class="sign"><div>ลงชื่อ ...............................<br>ผู้นับ</div><div>ลงชื่อ ...............................<br>ผู้ตรวจสอบ</div></div>`);
    if (!ok) toast.push({ type: "error", msg: "กรุณาอนุญาตป๊อปอัพ" });
  };

  // หัวกระดาษบอกเงื่อนไขของรายงาน
  const filterLine = () => {
    const f = ranFilters || {};
    const parts: string[] = [];
    if (meta?.dated) {
      const fy = matchFiscalYear(f.startDate, f.endDate);
      if (fy) parts.push(`ปีงบประมาณ ${fy}`);
      parts.push(`ช่วงวันที่ ${thDate(f.startDate) || "-"} ${f.startTime || ""} ถึง ${thDate(f.endDate) || "-"} ${f.endTime || ""}`);
      parts.push(`แผนก: ${f.department ? esc(f.department) : "ทุกแผนก"}`);
    } else {
      if (f.category) parts.push(`หมวดหมู่: ${esc(f.category)}`);
      if (f.location) parts.push(`ที่ตั้ง: ${esc(f.location)}`);
    }
    return parts.join(" · ");
  };

  // พิมพ์ / PDF รายงานทุกประเภท (ทุกแถว ไม่แบ่งหน้าจอ)
  const printReport = () => {
    if (!spec || !meta || rows.length === 0) return toast.push({ type: "error", msg: "ไม่มีข้อมูล — กดสร้างรายงานก่อน" });
    const head = `<tr><th style="width:4%">ลำดับ</th>${spec.headers.map((h) => `<th>${esc(h)}</th>`).join("")}</tr>`;
    const body = rows.map((cells, i) => `<tr><td class=c>${i + 1}</td>${cells.map((c: any) => `<td>${esc(c)}</td>`).join("")}</tr>`).join("");
    const title = meta.name.replace(/^\d+\.\s*/, "");
    const ok = openPrintWindow(title, "landscape", `
    <h1>${esc(title)}</h1>
    <div class="sub">THAMC e-Material — ระบบเบิกจ่ายวัสดุและพัสดุคงคลัง</div>
    <div class="meta"><span>${filterLine()}</span><span>พิมพ์เมื่อ ${new Date().toLocaleString("th-TH")} · รวม ${rows.length} รายการ</span></div>
    <table><thead>${head}</thead><tbody>${body}</tbody></table>`);
    if (!ok) toast.push({ type: "error", msg: "กรุณาอนุญาตป๊อปอัพ" });
  };

  // ใบจ่ายพัสดุ แยกแผนก — แผนกละหน้า พร้อมยอดรวมและช่องลงชื่อ
  const printIssueByDepartment = () => {
    if (type !== "approvedIssued" || raw.length === 0) return toast.push({ type: "error", msg: "ไม่มีข้อมูล — กดสร้างรายงานก่อน" });
    const groups: Record<string, any[]> = {};
    raw.forEach((r: any) => (groups[r.department || "(ไม่ระบุแผนก)"] ||= []).push(r));
    const names = Object.keys(groups).sort((a, b) => a.localeCompare(b, "th"));
    const f = ranFilters || {};
    const pages = names.map((dep) => {
      const list = groups[dep].slice().sort((a, b) => String(a.requisitionId).localeCompare(String(b.requisitionId)));
      const total = list.reduce((s, r) => s + (Number(r.totalValue) || 0), 0);
      const reqCount = new Set(list.map((r) => r.requisitionId)).size;
      const body = list.map((r, i) => `<tr><td class=c>${i + 1}</td><td>${esc(r.requisitionId)}</td><td>${esc(r.itemCode)}</td><td>${esc(r.itemName)}</td><td class=r>${fmtNumber(r.dispensedQuantity)}</td><td class=c>${esc(r.unit)}</td><td class=r>${fmtBaht(r.unitPrice)}</td><td class=r>${fmtBaht(r.totalValue)}</td></tr>`).join("");
      return `<div class="page big">
      <h1>ใบจ่ายพัสดุ — ${esc(dep)}</h1>
      <div class="sub">THAMC e-Material — ระบบเบิกจ่ายวัสดุและพัสดุคงคลัง</div>
      <div class="meta"><span>ช่วงวันที่ ${thDate(f.startDate) || "-"} ถึง ${thDate(f.endDate) || "-"}</span><span>${reqCount} ใบเบิก · ${list.length} รายการ</span></div>
      <table><thead><tr><th style="width:6%">ลำดับ</th><th style="width:14%">เลขที่ใบเบิก</th><th style="width:13%">รหัสพัสดุ</th><th>ชื่อพัสดุ</th><th style="width:8%">จำนวน</th><th style="width:8%">หน่วย</th><th style="width:11%">ราคา/หน่วย</th><th style="width:11%">มูลค่า</th></tr></thead>
      <tbody>${body}</tbody>
      <tfoot><tr><td colspan="7" class=r>รวมมูลค่าจ่าย</td><td class=r>${fmtBaht(total)}</td></tr></tfoot></table>
      <div class="sign"><div>ลงชื่อ ...............................<br>ผู้จ่ายพัสดุ</div><div>ลงชื่อ ...............................<br>ผู้รับพัสดุ (${esc(dep)})</div><div>ลงชื่อ ...............................<br>ผู้ตรวจสอบ</div></div>
      </div>`;
    }).join("");
    const ok = openPrintWindow("ใบจ่ายพัสดุแยกแผนก", "portrait", pages);
    if (!ok) toast.push({ type: "error", msg: "กรุณาอนุญาตป๊อปอัพ" });
  };

  const exportExcel = () => {
    if (raw.length === 0) return;
    const ws = XLSX.utils.json_to_sheet(raw);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Report");
    XLSX.writeFile(wb, `THAMC_Report_${type}_${todayISO()}.xlsx`);
    toast.push({ type: "success", msg: "ส่งออก Excel สำเร็จ" });
  };

  const exportQuick = (rowsData: any[], name: string) => {
    if (!rowsData || rowsData.length === 0) return toast.push({ type: "error", msg: "ไม่มีข้อมูล" });
    const ws = XLSX.utils.json_to_sheet(rowsData);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, name);
    XLSX.writeFile(wb, `THAMC_${name}_${todayISO()}.xlsx`);
  };

  const totalPages = Math.ceil(rows.length / pageSize);
  const paged = rows.slice((page - 1) * pageSize, page * pageSize);

  return (
    <div>
      <PageHeader title="รายงาน" subtitle="รายงานด่วนด้านบน — หรือเลือกประเภทรายงานด้านล่างเพื่อกรองเอง" />

      {/* ── รายงานด่วน ── */}
      <div className="mb-6">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-bold text-slate-700"><Zap className="h-4 w-4 text-amber-500" />รายงานด่วน (30 วันล่าสุด)</div>
          {quick && (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
              <span className="text-slate-500">ใบเบิก <b className="text-slate-700">{fmtNumber(quick.summary.totalRequisitions)}</b></span>
              <span className="text-slate-500">มูลค่าจ่ายจริง <b className="text-emerald-600">{fmtBaht(quick.summary.totalValue)}</b></span>
              <span className="text-slate-500">รับเข้า <b className="text-sky-600">{fmtNumber(quick.summary.receiptCount)}</b> / จ่ายออก <b className="text-rose-600">{fmtNumber(quick.summary.issueCount)}</b></span>
            </div>
          )}
        </div>
        {!quick ? (
          <Card className="p-6"><div className="flex items-center gap-2 text-sm text-slate-400"><Loader2 className="h-4 w-4 animate-spin" />กำลังโหลด…</div></Card>
        ) : (
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            <Card className="p-5">
              <div className="mb-3 flex items-center justify-between">
                <div className="flex items-center gap-2 text-xs font-bold text-slate-500"><ArrowLeftRight className="h-4 w-4 text-sky-500" />การเคลื่อนไหวล่าสุด</div>
                <button onClick={() => exportQuick(quick.recentMovements, "Movements")} className="cursor-pointer text-[11px] font-semibold text-emerald-600 hover:underline">Excel</button>
              </div>
              <div className="flex flex-col divide-y divide-slate-50">
                {quick.recentMovements.length === 0 ? <div className="py-4 text-center text-xs text-slate-400">ไม่มีข้อมูล</div> : quick.recentMovements.slice(0, 6).map((m: any, i: number) => (
                  <div key={i} className="flex items-center justify-between py-2">
                    <div className="min-w-0">
                      <div className="truncate text-xs font-medium text-slate-700">{m.itemName}</div>
                      <div className="text-[10px] text-slate-400">{fmtDateTime(m.timestamp)} · {m.typeLabel}</div>
                    </div>
                    <span className={`ml-2 shrink-0 text-xs font-bold ${m.isReceipt ? "text-emerald-600" : "text-rose-600"}`}>{m.quantityChange > 0 ? "+" : ""}{m.quantityChange} {m.unit}</span>
                  </div>
                ))}
              </div>
            </Card>
            <Card className="p-5">
              <div className="mb-3 flex items-center justify-between">
                <div className="flex items-center gap-2 text-xs font-bold text-slate-500"><TrendingUp className="h-4 w-4 text-indigo-500" />วัสดุเบิกบ่อย</div>
                <button onClick={() => exportQuick(quick.topItems, "TopItems")} className="cursor-pointer text-[11px] font-semibold text-emerald-600 hover:underline">Excel</button>
              </div>
              <div className="flex flex-col divide-y divide-slate-50">
                {quick.topItems.length === 0 ? <div className="py-4 text-center text-xs text-slate-400">ไม่มีข้อมูล</div> : quick.topItems.slice(0, 6).map((it: any, i: number) => (
                  <div key={i} className="flex items-center justify-between py-2">
                    <div className="flex min-w-0 items-center gap-2"><span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-indigo-100 text-[10px] font-bold text-indigo-600">{i + 1}</span><span className="truncate text-xs font-medium text-slate-700">{it.itemName}</span></div>
                    <span className="ml-2 shrink-0 text-xs font-semibold text-slate-500">{it.count} ครั้ง · {fmtNumber(it.totalDispensed)} {it.unit}</span>
                  </div>
                ))}
              </div>
            </Card>
            <Card className="p-5">
              <div className="mb-3 flex items-center justify-between">
                <div className="flex items-center gap-2 text-xs font-bold text-slate-500"><Building2 className="h-4 w-4 text-emerald-500" />หน่วยงานเบิกบ่อย</div>
                <button onClick={() => exportQuick(quick.topDepartments, "TopDepartments")} className="cursor-pointer text-[11px] font-semibold text-emerald-600 hover:underline">Excel</button>
              </div>
              <div className="flex flex-col divide-y divide-slate-50">
                {quick.topDepartments.length === 0 ? <div className="py-4 text-center text-xs text-slate-400">ไม่มีข้อมูล</div> : quick.topDepartments.slice(0, 6).map((d: any, i: number) => (
                  <div key={i} className="flex items-center justify-between py-2">
                    <div className="flex min-w-0 items-center gap-2"><span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-emerald-100 text-[10px] font-bold text-emerald-600">{i + 1}</span><span className="truncate text-xs font-medium text-slate-700">{d.department}</span></div>
                    <span className="ml-2 shrink-0 text-xs font-semibold text-slate-500">{d.count} ใบ · {fmtBaht(d.value)}</span>
                  </div>
                ))}
              </div>
            </Card>
          </div>
        )}
      </div>

      <div className="mb-3 flex items-center gap-2 text-sm font-bold text-slate-700"><FileSpreadsheet className="h-4 w-4 text-slate-500" />รายงานแบบละเอียด (เลือกประเภทและกรอง)</div>

      <Card className="mb-4 p-5">
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-4">
          <label className="block lg:col-span-2">
            <span className="mb-1.5 block text-xs font-semibold text-slate-600">ประเภทรายงาน *</span>
            <select className={inputClass} value={type} onChange={(e) => {
              const t = e.target.value;
              setType(t); setRows([]); setRan(false);
              // รายงานสรุป: ถ้ายังไม่ได้เลือกปีงบ ตั้งเป็นปีงบปัจจุบันให้
              if (REPORT_TYPES.find((r) => r.id === t)?.summary && !matchFiscalYear(startDate, endDate)) {
                const r = fiscalRange(fiscalYearOf()); setStartDate(r.start); setEndDate(r.end);
              }
            }}>
              <option value="">-- เลือกประเภทรายงาน --</option>
              {REPORT_TYPES.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            </select>
          </label>

          {meta && meta.dated && (
            <label className="block">
              <span className="mb-1.5 block text-xs font-semibold text-slate-600">กรองแผนก</span>
              <select className={inputClass} value={department} onChange={(e) => setDepartment(e.target.value)}>
                <option value="">-- ทุกแผนก --</option>
                {departments.map((d) => <option key={d} value={d}>{d}</option>)}
                {department && !departments.includes(department) && <option value={department}>{department}</option>}
              </select>
            </label>
          )}

          {meta && !meta.dated && (
            <>
              <label className="block"><span className="mb-1.5 block text-xs font-semibold text-slate-600">หมวดหมู่</span><input className={inputClass} value={category} onChange={(e) => setCategory(e.target.value)} /></label>
              <label className="block"><span className="mb-1.5 block text-xs font-semibold text-slate-600">ที่ตั้ง</span><input className={inputClass} value={location} onChange={(e) => setLocation(e.target.value)} /></label>
            </>
          )}

          {meta && meta.dated && (
            <>
              <label className="block"><span className="mb-1.5 block text-xs font-semibold text-slate-600">ปีงบประมาณ</span><FiscalYearSelect start={startDate} end={endDate} onPick={(s, e) => { setStartDate(s); setEndDate(e); }} /></label>
              <label className="block"><span className="mb-1.5 block text-xs font-semibold text-slate-600">จากวันที่</span><input type="date" className={inputClass} value={startDate} onChange={(e) => setStartDate(e.target.value)} /></label>
              <label className="block"><span className="mb-1.5 block text-xs font-semibold text-slate-600">ถึงวันที่</span><input type="date" className={inputClass} value={endDate} onChange={(e) => setEndDate(e.target.value)} /></label>
              {!meta.summary && <div className="md:col-span-2 lg:col-span-4 border-t border-slate-100 pt-3">
                <span className="mb-2 block text-[11px] font-bold uppercase text-slate-500">⏰ ช่วงเวลาในวัน</span>
                <div className="flex flex-wrap items-end gap-2">
                  {TIME_PRESETS.map((p) => (
                    <button key={p.label} type="button" onClick={() => { setStartTime(p.s); setEndTime(p.e); }}
                      className={`cursor-pointer rounded-full border px-3 py-1 text-xs font-semibold transition ${startTime === p.s && endTime === p.e ? "border-brand bg-brand text-white" : "border-slate-200 bg-white text-slate-600"}`}>{p.label}</button>
                  ))}
                  <input type="time" aria-label="ตั้งแต่เวลา" className={inputClass + " w-[calc(50%-4px)] sm:w-32"} value={startTime} onChange={(e) => setStartTime(e.target.value)} />
                  <input type="time" aria-label="ถึงเวลา" className={inputClass + " w-[calc(50%-4px)] sm:w-32"} value={endTime} onChange={(e) => setEndTime(e.target.value)} />
                </div>
              </div>}
            </>
          )}
        </div>

        <div className="mt-4 grid grid-cols-2 gap-2 border-t border-slate-100 pt-4 sm:flex sm:flex-wrap sm:justify-end">
          <Button className="col-span-2 sm:col-span-1" onClick={run} disabled={loading}><Play className="h-4 w-4" />{loading ? "กำลังประมวลผล…" : "สร้างรายงาน"}</Button>
          {type === "stockCount"
            ? <Button variant="outline" onClick={printStockCount} disabled={rows.length === 0}><Printer className="h-4 w-4" />พิมพ์ใบนับ / PDF</Button>
            : <Button variant="outline" onClick={printReport} disabled={rows.length === 0}><Printer className="h-4 w-4" />พิมพ์ / PDF</Button>}
          {type === "approvedIssued" && <Button variant="outline" onClick={printIssueByDepartment} disabled={rows.length === 0}><Printer className="h-4 w-4" />พิมพ์ใบจ่ายแยกแผนก</Button>}
          <Button variant="success" onClick={exportExcel} disabled={rows.length === 0}><FileSpreadsheet className="h-4 w-4" />Export Excel</Button>
        </div>
      </Card>

      <Card className="overflow-hidden">
        {loading ? (
          <div className="flex flex-col items-center justify-center gap-3 py-20 text-slate-400"><Loader2 className="h-7 w-7 animate-spin" />กำลังคำนวณ…</div>
        ) : !ran ? (
          <div className="flex flex-col items-center justify-center gap-3 py-20 text-slate-400"><FolderOpen className="h-8 w-8" /><span className="text-sm">เลือกเงื่อนไขแล้วกด "สร้างรายงาน"</span></div>
        ) : rows.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-3 py-20 text-slate-400"><FolderOpen className="h-8 w-8" /><span className="text-sm">ไม่พบข้อมูลตามเงื่อนไข</span></div>
        ) : (
          <>
            {/* มือถือ/แท็บเล็ต: แต่ละแถวเป็นการ์ด (หัวคอลัมน์แสดงเป็นป้ายชื่อ) */}
            <CardList bp="xl">
              {paged.map((cells, ri) => {
                const total = cells.some((c: any) => c === TOTAL);
                return (
                  <ListCard key={ri} className={total ? "border-brand-200 bg-brand-50/60" : ""}>
                    <div className="grid grid-cols-2 gap-x-3 gap-y-2 sm:grid-cols-3">
                      {cells.map((c: any, ci: number) => (c === "" || c == null) ? null : (
                        <div key={ci} className={`min-w-0 ${ci === 0 && String(c).length > 14 ? "col-span-2 sm:col-span-3" : ""}`}>
                          <div className="text-[10.5px] text-slate-400">{spec!.headers[ci]}</div>
                          <div className={`break-words text-[12.5px] ${ci === 0 || total ? "font-semibold text-slate-800" : "text-slate-700"}`}>{c}</div>
                        </div>
                      ))}
                    </div>
                  </ListCard>
                );
              })}
            </CardList>
            <TableWrap bp="xl">
              <table className="w-full text-xs">
                <thead><tr className="border-b border-slate-100 bg-slate-50/70 text-left font-semibold text-slate-500">
                  {spec!.headers.map((h, i) => <th key={i} className="px-2.5 py-3 align-bottom">{h}</th>)}
                </tr></thead>
                <tbody className="divide-y divide-slate-50">
                  {paged.map((cells, ri) => (
                    <tr key={ri} className="hover:bg-slate-50/50">
                      {cells.map((c: any, ci: number) => <td key={ci} className="max-w-[220px] break-words px-2.5 py-2.5 align-top text-slate-600">{c}</td>)}
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>
            <div className="flex items-center justify-between border-t border-slate-100 px-4 py-3 text-xs text-slate-500">
              <span>รวม {rows.length} รายการ</span>
              <div className="flex items-center gap-2">
                <span>หน้า {page}/{totalPages || 1}</span>
                <button disabled={page === 1} onClick={() => setPage(page - 1)} aria-label="หน้าก่อน" className="cursor-pointer rounded-lg border border-slate-200 bg-white p-2 disabled:opacity-40 sm:p-1.5"><ChevronLeft className="h-4 w-4" /></button>
                <button disabled={page >= totalPages} onClick={() => setPage(page + 1)} aria-label="หน้าถัดไป" className="cursor-pointer rounded-lg border border-slate-200 bg-white p-2 disabled:opacity-40 sm:p-1.5"><ChevronRight className="h-4 w-4" /></button>
              </div>
            </div>
          </>
        )}
      </Card>
    </div>
  );
}
