import { useEffect, useMemo, useRef, useState } from "react";
import { ClipboardList, Download, Upload, FileSpreadsheet, CheckCircle2, AlertTriangle, X, Save, Loader2, Printer } from "lucide-react";
import * as XLSX from "xlsx";
import { inventoryApi, stockCountApi } from "../lib/api";
import { fmtBaht, fmtNumber, todayISO } from "../lib/format";
import { notifyStockChanged } from "../lib/stockEvents";
import { Button, Card, Field, inputClass, Modal, PageHeader, Spinner, useToast, CardList, ListCard, TableWrap } from "../ui";
import type { User } from "../types";

/** หัวตารางของใบนับสต๊อก — ชุดเดียวกับใบนับที่พิมพ์จากหน้ารายงาน */
const SHEET_HEADERS = ["ลำดับ", "รหัส", "ชื่อวัสดุ", "ที่ตั้ง", "หน่วย", "คงเหลือ(ระบบ)", "นับจริง", "ผลต่าง", "หมายเหตุ"];
const CONFIRM_ROLES = ["Admin", "Manager"];

type RowStatus = "diff" | "match" | "notFound" | "notCounted" | "invalid";
interface PreviewRow {
  key: string;
  code: string;
  name: string;
  unit: string;
  itemId?: string;
  sheetQty: number | null; // ยอดระบบที่พิมพ์ไว้ในใบนับ
  systemQty: number | null; // ยอดในระบบตอนนี้
  counted: number | null;
  diff: number;
  value: number;
  unitPrice: number;
  note: string;
  lines: number; // จำนวนแถวในไฟล์ที่รวมกัน (รหัสซ้ำ)
  status: RowStatus;
  problem?: string;
}

const norm = (s: any) => String(s ?? "").replace(/\s+/g, "").toLowerCase();
const isBlank = (v: any) => v == null || String(v).trim() === "" || String(v).trim() === "-";
const toNum = (v: any) => (typeof v === "number" ? v : Number(String(v).replace(/,/g, "").trim()));

/** หาแถวหัวตาราง + ตำแหน่งคอลัมน์ (รองรับทั้งหัวไทยของใบนับ และหัวอังกฤษ) */
function findColumns(rows: any[][]) {
  for (let r = 0; r < Math.min(rows.length, 20); r++) {
    const h = (rows[r] || []).map(norm);
    const find = (...keys: string[]) => h.findIndex((c) => keys.some((k) => c === k || c.startsWith(k)));
    const code = find("รหัส", "itemcode", "code", "รหัสพัสดุ", "รหัสวัสดุ");
    const counted = find("นับจริง", "นับได้", "จำนวนนับ", "counted", "countedqty", "physical");
    if (code !== -1 && counted !== -1) {
      return {
        headerRow: r, code, counted,
        system: find("คงเหลือ(ระบบ)", "คงเหลือระบบ", "คงเหลือ", "system", "onhand", "quantity"),
        name: find("ชื่อวัสดุ", "ชื่อพัสดุ", "ชื่อ", "name"),
        note: find("หมายเหตุ", "note", "remark"),
      };
    }
  }
  return null;
}

export default function StockCount({ user }: { user: User }) {
  const toast = useToast();
  const canConfirm = CONFIRM_ROLES.includes(user.role);
  const [inventory, setInventory] = useState<any[] | null>(null);
  const [category, setCategory] = useState("");
  const [location, setLocation] = useState("");
  const [fileName, setFileName] = useState("");
  const [rows, setRows] = useState<PreviewRow[] | null>(null);
  const [parsing, setParsing] = useState(false);
  const [filter, setFilter] = useState<RowStatus | "all">("diff");
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [countDate, setCountDate] = useState(todayISO());
  const [refNo, setRefNo] = useState("");
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState<any>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const loadInventory = () => inventoryApi.list().then((d) => { setInventory(d); return d; });
  useEffect(() => { loadInventory().catch((e) => toast.push({ type: "error", msg: e.message })); }, []);

  const categories = useMemo(() => [...new Set((inventory || []).map((i) => i.category).filter(Boolean))].sort(), [inventory]);
  const locations = useMemo(() => [...new Set((inventory || []).map((i) => i.location).filter(Boolean))].sort(), [inventory]);
  const sheetItems = useMemo(
    () => (inventory || []).filter((i) => (!category || i.category === category) && (!location || i.location === location))
      .sort((a, b) => String(a.code).localeCompare(String(b.code))),
    [inventory, category, location]
  );

  // ── 1) ดาวน์โหลดใบนับ (Excel) ──────────────────────────────
  const downloadSheet = () => {
    if (!sheetItems.length) return toast.push({ type: "error", msg: "ไม่มีรายการตามเงื่อนไข" });
    const aoa: any[][] = [
      ["ใบนับสต๊อกพัสดุ (Stock Count Sheet)"],
      [`วันที่พิมพ์: ${new Date().toLocaleDateString("th-TH", { dateStyle: "long" })}`, "", "", "", "", "", "กรอกยอดที่นับได้ในคอลัมน์ \"นับจริง\" แล้วอัปโหลดกลับเข้าระบบ"],
      SHEET_HEADERS,
      ...sheetItems.map((it, i) => [i + 1, it.code, it.name, it.location || "", it.unit || "", Number(it.quantity) || 0, "", "", ""]),
    ];
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    // ผลต่าง = นับจริง - คงเหลือ (สูตร Excel) เมื่อกรอกยอดนับแล้ว
    sheetItems.forEach((_, i) => {
      const r = i + 4;
      ws[`H${r}`] = { t: "n", f: `IF(G${r}="","",G${r}-F${r})` };
    });
    ws["!cols"] = [{ wch: 6 }, { wch: 14 }, { wch: 42 }, { wch: 14 }, { wch: 8 }, { wch: 13 }, { wch: 11 }, { wch: 10 }, { wch: 20 }];
    ws["!merges"] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: 8 } }];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "ใบนับสต๊อก");
    XLSX.writeFile(wb, `THAMC_StockCount_${todayISO()}.xlsx`);
  };

  // ── 1b) พิมพ์ใบนับ (PDF) ──────────────────────────────────
  const printSheet = () => {
    if (!sheetItems.length) return toast.push({ type: "error", msg: "ไม่มีรายการตามเงื่อนไข" });
    const w = window.open("", "_blank");
    if (!w) return toast.push({ type: "error", msg: "กรุณาอนุญาตป๊อปอัพ" });
    const esc = (s: any) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;");
    const body = sheetItems.map((r, i) => `<tr><td class=c>${i + 1}</td><td>${esc(r.code)}</td><td>${esc(r.name)}</td><td class=c>${esc(r.location)}</td><td class=c>${esc(r.unit)}</td><td class=r>${fmtNumber(r.quantity)}</td><td></td><td></td><td></td></tr>`).join("");
    const filt = [category && `หมวด: ${esc(category)}`, location && `ที่ตั้ง: ${esc(location)}`].filter(Boolean).join(" · ");
    w.document.write(`<!doctype html><html lang="th"><head><meta charset="utf-8"><title>ใบนับสต๊อก</title>
    <link href="https://fonts.googleapis.com/css2?family=Sarabun:wght@400;600;700&display=swap" rel="stylesheet">
    <style>@page{size:A4 portrait;margin:1.2cm 1.2cm 1.4cm;@bottom-right{content:"หน้า " counter(page) " / " counter(pages);font-family:Sarabun,sans-serif;font-size:10px;color:#444}}*{box-sizing:border-box}body{font-family:'Sarabun',sans-serif;font-size:12px;color:#111;margin:0}
    h1{text-align:center;font-size:17px;margin:0 0 2px}.sub{text-align:center;font-size:12px;color:#555;margin:0 0 12px}
    .meta{display:flex;justify-content:space-between;font-size:12px;margin-bottom:8px}
    table{width:100%;border-collapse:collapse}th,td{border:1px solid #333;padding:5px 6px}th{background:#eee;font-size:11px}thead{display:table-header-group}
    td.c{text-align:center}td.r{text-align:right}tbody tr{height:26px}
    .sign{margin-top:26px;display:flex;justify-content:space-around;text-align:center;font-size:12px}
    .prt{position:fixed;top:8px;right:8px}.prt button{font-family:'Sarabun';padding:8px 14px;border:none;border-radius:6px;cursor:pointer;font-size:13px}
    .b1{background:#1f6b46;color:#fff}.b2{background:#e2e8f0;margin-right:6px}@media print{.prt{display:none}}</style></head><body>
    <div class="prt"><button class="b2" onclick="window.close()">ปิด</button><button class="b1" onclick="window.print()">พิมพ์ / PDF</button></div>
    <h1>ใบนับสต๊อกพัสดุ (Stock Count Sheet)</h1>
    <div class="sub">THAMC e-Material — ระบบเบิกจ่ายวัสดุและพัสดุคงคลัง${filt ? ` · ${filt}` : ""}</div>
    <div class="meta"><span>วันที่นับ: ${new Date().toLocaleDateString("th-TH", { dateStyle: "long" })}</span><span>รวม ${sheetItems.length} รายการ</span></div>
    <table><thead><tr>${SHEET_HEADERS.map((h) => `<th>${h}</th>`).join("")}</tr></thead><tbody>${body}</tbody></table>
    <div class="sign"><div>ลงชื่อ ...............................<br>ผู้นับ</div><div>ลงชื่อ ...............................<br>ผู้ตรวจสอบ</div></div>
    <script>window.onload=function(){setTimeout(function(){window.print();},400);};<\/script></body></html>`);
    w.document.close();
  };

  // ── 2) อ่านไฟล์ที่นับแล้ว (ทำใน browser ทั้งหมด) ───────────────
  const onFile = async (file: File) => {
    setParsing(true); setResult(null); setRows(null); setFileName(file.name);
    try {
      const inv = await loadInventory(); // ใช้ยอดล่าสุดในการเทียบ
      const wb = XLSX.read(new Uint8Array(await file.arrayBuffer()), { type: "array" });
      let table: any[][] | null = null;
      let cols: ReturnType<typeof findColumns> = null;
      for (const name of wb.SheetNames) {
        const t = XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, blankrows: false, defval: "" }) as any[][];
        const c = findColumns(t);
        if (c) { table = t; cols = c; break; }
      }
      if (!table || !cols) throw new Error('ไม่พบหัวตาราง "รหัส" และ "นับจริง" ในไฟล์ — กรุณาใช้ใบนับที่ดาวน์โหลดจากหน้านี้');

      const byCode = new Map<string, any>(inv.map((i: any) => [norm(i.code), i]));
      const merged = new Map<string, PreviewRow>();
      for (let r = cols.headerRow + 1; r < table.length; r++) {
        const line = table[r] || [];
        const rawCode = String(line[cols.code] ?? "").trim();
        if (!rawCode) continue;
        const key = norm(rawCode);
        const it = byCode.get(key);
        const cell = line[cols.counted];
        const sheetQty = cols.system !== -1 && !isBlank(line[cols.system]) ? toNum(line[cols.system]) : null;
        const note = cols.note !== -1 ? String(line[cols.note] ?? "").trim() : "";
        let counted: number | null = null;
        let problem: string | undefined;
        if (!isBlank(cell)) {
          const n = toNum(cell);
          if (!Number.isFinite(n) || n < 0 || !Number.isInteger(n)) problem = `ยอดนับ "${cell}" ไม่ถูกต้อง (ต้องเป็นจำนวนเต็ม ≥ 0)`;
          else counted = n;
        }
        const prev = merged.get(key);
        if (prev) {
          // รหัสซ้ำ (เช่น นับแยกหลายที่ตั้ง) → รวมยอด
          prev.lines += 1;
          if (counted != null) prev.counted = (prev.counted ?? 0) + counted;
          if (problem) prev.problem = problem;
          if (note) prev.note = [prev.note, note].filter(Boolean).join(" / ");
          continue;
        }
        merged.set(key, {
          key, code: it?.code ?? rawCode,
          name: it?.name ?? (cols.name !== -1 ? String(line[cols.name] ?? "") : ""),
          unit: it?.unit ?? "", itemId: it?.id,
          sheetQty: Number.isFinite(sheetQty as number) ? sheetQty : null,
          systemQty: it ? Number(it.quantity) || 0 : null,
          counted, diff: 0, value: 0, unitPrice: it ? Number(it.unitPrice) || 0 : 0,
          note, lines: 1, status: "match", problem,
        });
      }
      const out = [...merged.values()].map((p) => {
        if (!p.itemId) p.status = "notFound";
        else if (p.problem) p.status = "invalid";
        else if (p.counted == null) p.status = "notCounted";
        else {
          p.diff = p.counted - (p.systemQty ?? 0);
          p.value = p.diff * p.unitPrice;
          p.status = p.diff === 0 ? "match" : "diff";
        }
        return p;
      });
      if (!out.length) throw new Error("ไม่พบรายการในไฟล์");
      setRows(out);
      setFilter(out.some((r) => r.status === "diff") ? "diff" : "all");
    } catch (e: any) {
      toast.push({ type: "error", msg: e.message || "อ่านไฟล์ไม่สำเร็จ" });
      setFileName("");
    } finally {
      setParsing(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const counts = useMemo(() => {
    const c = { all: 0, diff: 0, match: 0, notFound: 0, notCounted: 0, invalid: 0, plus: 0, minus: 0, value: 0, moved: 0 };
    (rows || []).forEach((r) => {
      c.all++; c[r.status]++;
      if (r.status === "diff") { if (r.diff > 0) c.plus++; else c.minus++; c.value += r.value; }
      if (r.sheetQty != null && r.systemQty != null && r.sheetQty !== r.systemQty) c.moved++;
    });
    return c;
  }, [rows]);
  const shown = (rows || []).filter((r) => filter === "all" || r.status === filter);
  const diffRows = (rows || []).filter((r) => r.status === "diff");

  const exportPreview = () => {
    const data = (rows || []).map((r) => ({
      "รหัส": r.code, "ชื่อวัสดุ": r.name, "หน่วย": r.unit,
      "คงเหลือ(ในใบนับ)": r.sheetQty ?? "", "คงเหลือ(ระบบตอนนี้)": r.systemQty ?? "", "นับจริง": r.counted ?? "",
      "ผลต่าง": r.status === "diff" || r.status === "match" ? r.diff : "", "มูลค่าผลต่าง": r.status === "diff" ? r.value : "",
      "สถานะ": STATUS[r.status].label, "หมายเหตุ": [r.problem, r.note].filter(Boolean).join(" / "),
    }));
    const ws = XLSX.utils.json_to_sheet(data);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "ผลตรวจนับ");
    XLSX.writeFile(wb, `THAMC_StockCount_Result_${todayISO()}.xlsx`);
  };

  // ── 3) ยืนยันปรับยอด ──────────────────────────────────────
  const apply = async () => {
    if (!notes.trim()) return toast.push({ type: "error", msg: "กรุณาระบุเหตุผลที่ปรับยอด" });
    setSaving(true);
    try {
      const res = await stockCountApi.apply({
        username: user.username, countDate, referenceNo: refNo.trim(), notes: notes.trim(),
        items: diffRows.map((r) => ({ itemId: r.itemId, itemCode: r.code, countedQuantity: r.counted, expectedQuantity: r.systemQty, note: r.note })),
      });
      setResult(res);
      setConfirmOpen(false);
      setRows(null); setFileName("");
      loadInventory();
      notifyStockChanged();
      toast.push({ type: "success", msg: `ปรับยอดสำเร็จ ${res.adjusted.length} รายการ` });
    } catch (e: any) {
      toast.push({ type: "error", msg: e.message });
    } finally { setSaving(false); }
  };

  const reset = () => { setRows(null); setFileName(""); setResult(null); };

  return (
    <div>
      <PageHeader title="ตรวจนับสต๊อก" subtitle="ดาวน์โหลดใบนับ → นับของจริงแล้วกรอกคอลัมน์ “นับจริง” → อัปโหลดกลับเพื่อเทียบส่วนต่างและปรับยอด" />

      <div className="mb-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card className="p-5">
          <div className="mb-3 flex items-center gap-2 text-sm font-bold text-slate-700"><span className="flex h-6 w-6 items-center justify-center rounded-full bg-brand text-xs text-white">1</span>ใบนับสต๊อก</div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="หมวดหมู่">
              <select className={inputClass} value={category} onChange={(e) => setCategory(e.target.value)}>
                <option value="">ทั้งหมด</option>{categories.map((c) => <option key={c}>{c}</option>)}
              </select>
            </Field>
            <Field label="ที่ตั้ง">
              <select className={inputClass} value={location} onChange={(e) => setLocation(e.target.value)}>
                <option value="">ทั้งหมด</option>{locations.map((c) => <option key={c}>{c}</option>)}
              </select>
            </Field>
          </div>
          <div className="mt-4 grid grid-cols-2 items-center gap-2 sm:flex sm:flex-wrap">
            <Button variant="success" className="col-span-2 sm:col-span-1" onClick={downloadSheet} disabled={!inventory}><Download className="h-4 w-4" />ดาวน์โหลดใบนับ (Excel)</Button>
            <Button variant="outline" onClick={printSheet} disabled={!inventory}><Printer className="h-4 w-4" />พิมพ์ PDF</Button>
            <span className="text-xs text-slate-400">{inventory ? `${fmtNumber(sheetItems.length)} รายการ` : "กำลังโหลด…"}</span>
          </div>
        </Card>

        <Card className="p-5">
          <div className="mb-3 flex items-center gap-2 text-sm font-bold text-slate-700"><span className="flex h-6 w-6 items-center justify-center rounded-full bg-brand text-xs text-white">2</span>อัปโหลดไฟล์ที่นับแล้ว</div>
          <label
            className="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-slate-200 bg-slate-50/60 px-4 py-6 text-center transition hover:border-brand hover:bg-brand-50"
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => { e.preventDefault(); const f = e.dataTransfer.files?.[0]; if (f) onFile(f); }}
          >
            {parsing ? <Loader2 className="h-7 w-7 animate-spin text-brand" /> : <Upload className="h-7 w-7 text-slate-400" />}
            <span className="text-sm font-semibold text-slate-600">{parsing ? "กำลังอ่านไฟล์…" : fileName || "เลือกไฟล์ หรือ ลากไฟล์มาวาง"}</span>
            <span className="text-[11px] text-slate-400">.xlsx / .xls / .csv — ต้องมีคอลัมน์ “รหัส” และ “นับจริง” (ช่องว่าง = ไม่ได้นับ ไม่ปรับ)</span>
            <input ref={fileRef} type="file" accept=".xlsx,.xls,.csv" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) onFile(f); }} />
          </label>
        </Card>
      </div>

      {result && (
        <Card className="mb-4 border-emerald-200 bg-emerald-50/50 p-5">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-3">
              <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" />
              <div className="text-sm text-slate-700">
                <div className="font-bold text-emerald-700">ปรับยอดตามผลตรวจนับแล้ว {result.adjusted.length} รายการ</div>
                <div className="mt-1 text-xs text-slate-500">บันทึกในการเคลื่อนไหวพัสดุ (ประเภท “ปรับยอดตรวจนับ”) ประวัติในหน้าปรับปรุงสต๊อก และบันทึกการใช้งานแล้ว</div>
                {result.skipped?.length > 0 && (
                  <div className="mt-2 rounded-lg bg-amber-50 p-2 text-xs text-amber-700">
                    <b>ไม่ได้ปรับ {result.skipped.length} รายการ:</b>
                    {result.skipped.slice(0, 10).map((s: any, i: number) => <div key={i}>• {s.itemCode} {s.itemName || ""} — {s.reason}</div>)}
                    <div className="mt-1">อัปโหลดไฟล์เดิมอีกครั้งเพื่อเทียบกับยอดล่าสุด</div>
                  </div>
                )}
              </div>
            </div>
            <button onClick={() => setResult(null)} className="cursor-pointer rounded-lg p-1 text-slate-400 hover:bg-white"><X className="h-4 w-4" /></button>
          </div>
        </Card>
      )}

      {parsing ? <Card><Spinner label="กำลังเทียบกับยอดในระบบ…" /></Card> : rows && (
        <>
          <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">
            <Stat label="รายการในไฟล์" value={fmtNumber(counts.all)} />
            <Stat label="มีส่วนต่าง" value={fmtNumber(counts.diff)} sub={`เกิน ${counts.plus} · ขาด ${counts.minus}`} tone="amber" />
            <Stat label="ตรงกับระบบ" value={fmtNumber(counts.match)} tone="emerald" />
            <Stat label="มูลค่าส่วนต่าง" value={fmtBaht(counts.value)} tone={counts.value < 0 ? "rose" : "emerald"} />
          </div>

          {counts.moved > 0 && (
            <div className="mb-4 flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-800">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>มี {counts.moved} รายการที่ยอดในระบบเปลี่ยนไปหลังพิมพ์ใบนับ (มีการเบิก/รับระหว่างนับ) — ระบบจะเทียบ “นับจริง” กับ <b>ยอดในระบบตอนนี้</b> โปรดตรวจสอบก่อนยืนยัน</span>
            </div>
          )}

          <Card className="overflow-hidden">
            <div className="flex flex-col gap-2.5 border-b border-slate-100 px-4 py-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
              <div className="flex flex-wrap gap-1.5">
                {(["diff", "all", "match", "notCounted", "notFound", "invalid"] as const).map((k) => (counts[k] > 0 || k === "diff" || k === "all") && (
                  <button key={k} onClick={() => setFilter(k)}
                    className={`cursor-pointer rounded-full border px-3 py-1 text-xs font-semibold transition ${filter === k ? "border-brand bg-brand text-white" : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"}`}>
                    {k === "all" ? "ทั้งหมด" : STATUS[k].label} ({counts[k]})
                  </button>
                ))}
              </div>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="ghost" onClick={reset}><X className="h-3.5 w-3.5" />ล้าง</Button>
                <Button size="sm" variant="outline" onClick={exportPreview}><FileSpreadsheet className="h-3.5 w-3.5" />Export ผลเทียบ</Button>
                {canConfirm && <Button size="sm" onClick={() => setConfirmOpen(true)} disabled={counts.diff === 0}><Save className="h-3.5 w-3.5" />ยืนยันปรับยอด ({counts.diff})</Button>}
              </div>
            </div>
            {!canConfirm && counts.diff > 0 && (
              <div className="border-b border-slate-100 bg-slate-50 px-4 py-2 text-xs text-slate-500">ยืนยันปรับยอดได้เฉพาะ Admin / Manager — ส่ง “Export ผลเทียบ” ให้ผู้อนุมัติได้</div>
            )}
            <CardList bp="xl">
              {shown.length === 0 ? <div className="py-10 text-center text-sm text-slate-400 md:col-span-2">ไม่มีรายการ</div> : shown.slice(0, 500).map((r) => {
                const moved = r.sheetQty != null && r.systemQty != null && r.sheetQty !== r.systemQty;
                return (
                  <ListCard key={r.key}>
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0"><div className="text-sm font-semibold leading-snug text-slate-700">{r.name}</div><div className="font-mono text-[11px] text-slate-400">{r.code}{r.unit ? ` · ${r.unit}` : ""}</div></div>
                      <span className="inline-flex shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold" style={{ background: STATUS[r.status].bg, color: STATUS[r.status].color }}>{STATUS[r.status].label}</span>
                    </div>
                    <div className="mt-2 grid grid-cols-4 gap-1.5 rounded-lg bg-slate-50 px-2.5 py-2 text-xs">
                      <div><div className="text-[10.5px] text-slate-400">ในใบนับ</div><div className="text-slate-500">{r.sheetQty == null ? "-" : fmtNumber(r.sheetQty)}</div></div>
                      <div><div className="text-[10.5px] text-slate-400">ระบบตอนนี้</div><div className={moved ? "font-semibold text-amber-600" : "text-slate-700"}>{r.systemQty == null ? "-" : fmtNumber(r.systemQty)}</div></div>
                      <div><div className="text-[10.5px] text-slate-400">นับจริง</div><div className="font-semibold text-slate-800">{r.counted == null ? "-" : fmtNumber(r.counted)}</div></div>
                      <div className="text-right"><div className="text-[10.5px] text-slate-400">ผลต่าง</div><div className={`font-bold ${r.diff > 0 ? "text-emerald-600" : r.diff < 0 ? "text-rose-600" : "text-slate-400"}`}>{r.status === "diff" || r.status === "match" ? `${r.diff > 0 ? "+" : ""}${fmtNumber(r.diff)}` : "-"}</div></div>
                    </div>
                    {(r.status === "diff" || r.lines > 1 || r.problem || r.note) && (
                      <div className="mt-1.5 flex flex-wrap justify-between gap-x-3 text-[11px] text-slate-400">
                        <span className="min-w-0 break-words">{[r.lines > 1 ? `${r.lines} แถวในไฟล์` : "", r.problem, r.note].filter(Boolean).join(" / ")}</span>
                        {r.status === "diff" && <span className={r.value < 0 ? "text-rose-600" : "text-slate-600"}>มูลค่า {fmtBaht(r.value)}</span>}
                      </div>
                    )}
                  </ListCard>
                );
              })}
            </CardList>
            <TableWrap bp="xl">
              <table className="w-full text-xs">
                <thead><tr className="border-b border-slate-100 bg-slate-50/70 text-left font-semibold text-slate-500">
                  <th className="px-3 py-3">รหัส</th><th className="px-3 py-3">ชื่อวัสดุ</th><th className="px-3 py-3">หน่วย</th>
                  <th className="px-3 py-3 text-right">ในใบนับ</th><th className="px-3 py-3 text-right">ระบบตอนนี้</th>
                  <th className="px-3 py-3 text-right">นับจริง</th><th className="px-3 py-3 text-right">ผลต่าง</th>
                  <th className="px-3 py-3 text-right">มูลค่า</th><th className="px-3 py-3">สถานะ / หมายเหตุ</th>
                </tr></thead>
                <tbody className="divide-y divide-slate-50">
                  {shown.length === 0 ? (
                    <tr><td colSpan={9} className="py-10 text-center text-slate-400">ไม่มีรายการ</td></tr>
                  ) : shown.slice(0, 500).map((r) => {
                    const moved = r.sheetQty != null && r.systemQty != null && r.sheetQty !== r.systemQty;
                    return (
                      <tr key={r.key} className="hover:bg-slate-50/50">
                        <td className="whitespace-nowrap px-3 py-2.5 font-mono text-slate-600">{r.code}</td>
                        <td className="max-w-[260px] truncate px-3 py-2.5 text-slate-700" title={r.name}>{r.name}</td>
                        <td className="px-3 py-2.5 text-slate-500">{r.unit}</td>
                        <td className="px-3 py-2.5 text-right text-slate-400">{r.sheetQty == null ? "-" : fmtNumber(r.sheetQty)}</td>
                        <td className={`px-3 py-2.5 text-right ${moved ? "font-semibold text-amber-600" : "text-slate-600"}`} title={moved ? "ยอดเปลี่ยนหลังพิมพ์ใบนับ" : ""}>{r.systemQty == null ? "-" : fmtNumber(r.systemQty)}</td>
                        <td className="px-3 py-2.5 text-right font-semibold text-slate-800">{r.counted == null ? "-" : fmtNumber(r.counted)}{r.lines > 1 && <span className="ml-1 text-[10px] font-normal text-slate-400">({r.lines} แถว)</span>}</td>
                        <td className={`px-3 py-2.5 text-right font-bold ${r.diff > 0 ? "text-emerald-600" : r.diff < 0 ? "text-rose-600" : "text-slate-400"}`}>{r.status === "diff" || r.status === "match" ? `${r.diff > 0 ? "+" : ""}${fmtNumber(r.diff)}` : "-"}</td>
                        <td className={`whitespace-nowrap px-3 py-2.5 text-right ${r.value < 0 ? "text-rose-600" : "text-slate-600"}`}>{r.status === "diff" ? fmtBaht(r.value) : "-"}</td>
                        <td className="px-3 py-2.5">
                          <span className="inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold" style={{ background: STATUS[r.status].bg, color: STATUS[r.status].color }}>{STATUS[r.status].label}</span>
                          {(r.problem || r.note) && <div className="mt-0.5 max-w-[220px] truncate text-[11px] text-slate-400" title={[r.problem, r.note].filter(Boolean).join(" / ")}>{[r.problem, r.note].filter(Boolean).join(" / ")}</div>}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </TableWrap>
            {shown.length > 500 && <div className="border-t border-slate-100 px-4 py-2 text-xs text-slate-400">แสดง 500 จาก {shown.length} รายการ — ดูทั้งหมดได้จาก “Export ผลเทียบ”</div>}
          </Card>
        </>
      )}

      {!rows && !parsing && !result && (
        <Card className="p-8 text-center">
          <ClipboardList className="mx-auto mb-2 h-8 w-8 text-slate-300" />
          <div className="text-sm text-slate-500">อัปโหลดใบนับที่กรอกยอดแล้ว เพื่อดูส่วนต่างระหว่างยอดนับจริงกับยอดในระบบ</div>
          <div className="mt-1 text-xs text-slate-400">ระบบจะยังไม่เปลี่ยนยอดใด ๆ จนกว่าจะกด “ยืนยันปรับยอด”</div>
        </Card>
      )}

      <Modal open={confirmOpen} onClose={() => !saving && setConfirmOpen(false)} title="ยืนยันปรับยอดตามผลตรวจนับ" width="max-w-md">
        <div className="space-y-3">
          <div className="rounded-xl bg-slate-50 p-3 text-sm text-slate-700">
            ปรับยอดคงเหลือ <b>{counts.diff}</b> รายการ ให้เท่ากับยอดที่นับได้
            <div className="mt-1 text-xs text-slate-500">เกิน {counts.plus} รายการ · ขาด {counts.minus} รายการ · มูลค่าส่วนต่างสุทธิ <b className={counts.value < 0 ? "text-rose-600" : "text-emerald-600"}>{fmtBaht(counts.value)}</b></div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="วันที่ตรวจนับ"><input type="date" className={inputClass} value={countDate} onChange={(e) => setCountDate(e.target.value)} /></Field>
            <Field label="เลขที่อ้างอิง"><input className={inputClass} placeholder="เว้นว่าง = สร้างให้" value={refNo} onChange={(e) => setRefNo(e.target.value)} /></Field>
          </div>
          <Field label="เหตุผลที่ปรับยอด *"><input className={inputClass} maxLength={300} placeholder="เช่น ตรวจนับประจำเดือน" value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setConfirmOpen(false)} disabled={saving}>ยกเลิก</Button>
            <Button onClick={apply} disabled={saving || !notes.trim()}>{saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}ยืนยันปรับยอด</Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}

const STATUS: Record<RowStatus, { label: string; bg: string; color: string }> = {
  diff: { label: "มีส่วนต่าง", bg: "#fef3c7", color: "#b45309" },
  match: { label: "ตรงกับระบบ", bg: "#d1fae5", color: "#047857" },
  notCounted: { label: "ไม่ได้นับ", bg: "#f1f5f9", color: "#64748b" },
  notFound: { label: "ไม่พบรหัส", bg: "#ffe4e6", color: "#be123c" },
  invalid: { label: "ยอดไม่ถูกต้อง", bg: "#ffe4e6", color: "#be123c" },
};

function Stat({ label, value, sub, tone = "slate" }: { label: string; value: string; sub?: string; tone?: "slate" | "amber" | "emerald" | "rose" }) {
  const c = { slate: "text-slate-800", amber: "text-amber-600", emerald: "text-emerald-600", rose: "text-rose-600" }[tone];
  return (
    <Card className="p-4">
      <div className="text-xs font-semibold text-slate-500">{label}</div>
      <div className={`mt-1 text-xl font-bold ${c}`}>{value}</div>
      {sub && <div className="mt-0.5 text-[11px] text-slate-400">{sub}</div>}
    </Card>
  );
}
