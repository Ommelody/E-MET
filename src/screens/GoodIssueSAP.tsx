import { useEffect, useState } from "react";
import { FileSpreadsheet, Play, Loader2, FolderOpen, PackageCheck, Send } from "lucide-react";
import * as XLSX from "xlsx";
import { reportsApi, sapIssuesApi, type SapIssues as SapIssuesData } from "../lib/api";
import { fmtBaht, fmtNumber, todayISO, firstOfMonthISO } from "../lib/format";
import { Card, Button, inputClass, Modal, PageHeader, useToast, FiscalYearSelect, CardList, ListCard, TableWrap, usePaging, Pager } from "../ui";
import SapIssues from "./SapIssues";
import type { User } from "../types";

// ลำดับคอลัมน์ตรงกับเทมเพลต SAP (A–N)
const SAP_COLS = [
  "Item No.", "Item Description", "Bar Code", "Vendor Catalog No.", "Quantity",
  "UoM Code", "UoM Name", "Info Price", "Total", "Whse",
  "Inventory Offset - Decrease Account", "Project", "Business Type", "Department",
];

export default function GoodIssueSAP({ user }: { user: User }) {
  const [tab, setTab] = useState<"send" | "file" | null>(null);
  const [issues, setIssues] = useState<SapIssuesData | null>(null);
  const [error, setError] = useState("");

  const load = async () => {
    setError("");
    try {
      const data = await sapIssuesApi.get();
      setIssues(data);
      // ยังไม่เปิดส่งรายใบ: เปิดที่ไฟล์ Excel เหมือนเดิม
      setTab((t) => t ?? (data.settings?.enabled ? "send" : "file"));
    } catch (e: any) { setError(e.message); setTab((t) => t ?? "file"); }
  };
  useEffect(() => { load(); }, []);

  return (
    <div>
      <PageHeader title="Good Issue SAP" subtitle="ส่งใบเบิกที่จ่ายแล้วเข้า SAP เป็นรายใบ หรือส่งออกเป็นไฟล์ Excel ตามรูปแบบ SAP (คลัง 17OSS)" />
      <div className="mb-4 flex w-fit gap-1 rounded-xl bg-slate-100 p-1">
        {([["send", "ส่งเข้า SAP รายใบ", Send], ["file", "ไฟล์ Excel", FileSpreadsheet]] as const).map(([id, label, Icon]) => (
          <button key={id} onClick={() => setTab(id)} className={`inline-flex cursor-pointer items-center gap-2 rounded-lg border-none px-4 py-2 text-sm font-semibold transition ${tab === id ? "bg-white text-brand shadow-sm" : "bg-transparent text-slate-500 hover:text-slate-700"}`}><Icon className="h-4 w-4" />{label}</button>
        ))}
      </div>
      {tab === "send" && <SapIssues user={user} data={issues} error={error} reload={load} />}
      {tab === "file" && <GoodIssueFile onMarked={load} />}
    </div>
  );
}

function GoodIssueFile({ onMarked }: { onMarked: () => void }) {
  const toast = useToast();
  const [categories, setCategories] = useState<string[]>([]);
  const [category, setCategory] = useState("-- ทั้งหมด --");
  const [startDate, setStartDate] = useState(firstOfMonthISO());
  const [endDate, setEndDate] = useState(todayISO());
  const [rows, setRows] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [ran, setRan] = useState(false);
  const [excluded, setExcluded] = useState(0);
  const [waitingTxns, setWaitingTxns] = useState<string[]>([]);
  const [asking, setAsking] = useState(false);
  const [marking, setMarking] = useState(false);

  useEffect(() => { reportsApi.categories().then(setCategories).catch(() => setCategories([])); }, []);

  const pg = usePaging(rows.length, rows);

  const run = async () => {
    setLoading(true); setRan(true);
    try {
      const res = await reportsApi.goodIssueSAP({ category, startDate, endDate });
      setRows(res.rows || []);
      setExcluded(res.excluded || 0);
      setWaitingTxns(res.waitingTxns || []);
    } catch (e: any) { toast.push({ type: "error", msg: e.message }); }
    finally { setLoading(false); }
  };

  const exportExcel = () => {
    if (rows.length === 0) return toast.push({ type: "error", msg: "ไม่มีข้อมูลให้ส่งออก" });
    // สร้าง rows เรียงคอลัมน์ตรงเทมเพลต (ตัด field ภายในที่ขึ้นต้นด้วย _ ออก)
    const clean = rows.map((r) => {
      const o: any = {};
      SAP_COLS.forEach((c) => (o[c] = r[c] ?? ""));
      return o;
    });
    const ws = XLSX.utils.json_to_sheet(clean, { header: SAP_COLS });
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Sheet1");
    XLSX.writeFile(wb, `GoodIssue_SAP_${todayISO()}.xlsx`);
    toast.push({ type: "success", msg: "ส่งออกไฟล์ SAP สำเร็จ" });
    if (waitingTxns.length) setAsking(true);
  };
  const markRecorded = async () => {
    setMarking(true);
    try {
      const r = await sapIssuesApi.mark(waitingTxns);
      toast.push({ type: "success", msg: `เอาออกจากรายการรอส่งแล้ว ${fmtNumber(r.marked)} รายการ` });
      setAsking(false);
      setRows([]); setWaitingTxns([]); setRan(false);
      onMarked();
    } catch (e: any) { toast.push({ type: "error", msg: e.message }); } finally { setMarking(false); }
  };

  const totalQty = rows.reduce((s, r) => s + (r["Quantity"] || 0), 0);
  const totalValue = rows.reduce((s, r) => s + (r["Total"] || 0), 0);

  return (
    <div>
      <Card className="mb-4 p-5">
        <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-[1fr_auto_auto_auto_auto] lg:items-end">
          <label className="col-span-2 block lg:col-span-1">
            <span className="mb-1.5 block text-xs font-semibold text-slate-600">หมวดวัสดุ</span>
            <select className={inputClass} value={category} onChange={(e) => setCategory(e.target.value)}>
              <option>-- ทั้งหมด --</option>
              {categories.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </label>
          <label className="col-span-2 block lg:col-span-1"><span className="mb-1.5 block text-xs font-semibold text-slate-600">ปีงบประมาณ</span><FiscalYearSelect start={startDate} end={endDate} onPick={(s, e) => { setStartDate(s); setEndDate(e); }} /></label>
          <label className="block min-w-0"><span className="mb-1.5 block text-xs font-semibold text-slate-600">จากวันที่จ่าย</span><input type="date" className={inputClass} value={startDate} onChange={(e) => setStartDate(e.target.value)} /></label>
          <label className="block min-w-0"><span className="mb-1.5 block text-xs font-semibold text-slate-600">ถึงวันที่จ่าย</span><input type="date" className={inputClass} value={endDate} onChange={(e) => setEndDate(e.target.value)} /></label>
          <Button className="col-span-2 lg:col-span-1" onClick={run} disabled={loading}><Play className="h-4 w-4" />{loading ? "กำลังประมวลผล…" : "สร้างรายงาน"}</Button>
        </div>
        {ran && !loading && excluded > 0 && <div className="mt-4 text-xs text-slate-500">ไม่รวม {fmtNumber(excluded)} รายการจ่ายในช่วงนี้ที่ส่งเข้า SAP รายใบ หรือทำเครื่องหมายว่าบันทึกเองแล้ว</div>}
        <div className="mt-4 flex flex-col gap-3 border-t border-slate-100 pt-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap gap-x-5 gap-y-1 text-xs">
            <span className="text-slate-500">จำนวนรายการ <b className="text-slate-700">{fmtNumber(rows.length)}</b></span>
            <span className="text-slate-500">จำนวนจ่ายรวม <b className="text-indigo-600">{fmtNumber(totalQty)}</b></span>
            <span className="text-slate-500">มูลค่ารวม <b className="text-emerald-600">{fmtBaht(totalValue)}</b></span>
          </div>
          <Button variant="success" onClick={exportExcel} disabled={rows.length === 0}><FileSpreadsheet className="h-4 w-4" />Export SAP (.xlsx)</Button>
        </div>
      </Card>

      <Card className="overflow-hidden">
        {loading ? (
          <div className="flex flex-col items-center justify-center gap-3 py-20 text-slate-400"><Loader2 className="h-7 w-7 animate-spin" />กำลังคำนวณ…</div>
        ) : !ran ? (
          <div className="flex flex-col items-center justify-center gap-3 py-20 text-slate-400"><PackageCheck className="h-8 w-8" /><span className="text-sm">เลือกหมวดและช่วงวันที่ แล้วกด "สร้างรายงาน"</span></div>
        ) : rows.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-3 py-20 text-slate-400"><FolderOpen className="h-8 w-8" /><span className="text-sm">ไม่พบรายการจ่ายออกตามเงื่อนไข</span></div>
        ) : (
          <>
          <CardList bp="xl">
            {pg.slice(rows).map((r, i) => (
              <ListCard key={i}>
                <div className="text-sm font-semibold leading-snug text-slate-700">{r["Item Description"]}</div>
                <div className="font-mono text-[11px] text-indigo-600">{r["Item No."]}</div>
                <div className="mt-2 grid grid-cols-3 gap-2 rounded-lg bg-slate-50 px-3 py-2 text-xs">
                  <div><div className="text-[11px] text-slate-400">Quantity</div><div className="font-semibold text-slate-700">{fmtNumber(r["Quantity"])} {r["UoM Code"]}</div></div>
                  <div><div className="text-[11px] text-slate-400">Info Price</div><div className="text-slate-700">{fmtBaht(r["Info Price"])}</div></div>
                  <div className="text-right"><div className="text-[11px] text-slate-400">Total</div><div className="font-semibold text-slate-700">{fmtBaht(r["Total"])}</div></div>
                </div>
                <div className="mt-1.5 font-mono text-[11px] text-slate-400">Whse {r["Whse"]} · Business Type {r["Business Type"]} · Dept {r["Department"]}</div>
              </ListCard>
            ))}
          </CardList>
          <TableWrap bp="xl">
            <table className="w-full text-xs">
              <thead><tr className="border-b border-slate-100 bg-slate-50/70 text-left font-semibold text-slate-500">
                <th className="px-3 py-3">Item No.</th><th className="px-3 py-3">Item Description</th>
                <th className="px-3 py-3 text-center">Quantity</th><th className="px-3 py-3">UoM</th>
                <th className="px-3 py-3 text-right">Info Price</th><th className="px-3 py-3 text-right">Total</th>
                <th className="px-3 py-3 text-center">Whse</th><th className="px-3 py-3 text-center">Business Type</th><th className="px-3 py-3 text-center">Department</th>
              </tr></thead>
              <tbody className="divide-y divide-slate-50">
                {pg.slice(rows).map((r, i) => (
                  <tr key={i} className="hover:bg-slate-50/50">
                    <td className="px-3 py-2.5 font-mono text-indigo-600">{r["Item No."]}</td>
                    <td className="px-3 py-2.5 text-slate-700">{r["Item Description"]}</td>
                    <td className="px-3 py-2.5 text-center font-semibold text-slate-700">{fmtNumber(r["Quantity"])}</td>
                    <td className="px-3 py-2.5 text-slate-500">{r["UoM Code"]}</td>
                    <td className="px-3 py-2.5 text-right text-slate-600">{fmtBaht(r["Info Price"])}</td>
                    <td className="px-3 py-2.5 text-right font-medium text-slate-700">{fmtBaht(r["Total"])}</td>
                    <td className="px-3 py-2.5 text-center text-slate-500">{r["Whse"]}</td>
                    <td className="px-3 py-2.5 text-center font-mono text-slate-600">{r["Business Type"]}</td>
                    <td className="px-3 py-2.5 text-center font-mono text-slate-600">{r["Department"]}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
          <Pager pg={pg} note="ไฟล์ที่ส่งออกมีครบทุกรายการ และครบทุกคอลัมน์ตามเทมเพลต SAP (A–N)" />
          </>
        )}
      </Card>

      <Modal open={asking} onClose={() => setAsking(false)} title="จะบันทึกไฟล์นี้ใน SAP เองใช่ไหม">
        <div className="flex flex-col gap-4">
          <div className="text-sm text-slate-600">ในไฟล์มี <b>{fmtNumber(waitingTxns.length)}</b> รายการจ่ายที่ยังรอส่งเข้า SAP รายใบอยู่ ถ้าบันทึกไฟล์นี้ใน SAP แล้วยังกดส่งรายใบอีก สต๊อกใน SAP จะถูกตัดสองครั้ง</div>
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button variant="outline" onClick={() => setAsking(false)}>ไม่ใช่ ใช้ดูอย่างเดียว</Button>
            <Button disabled={marking} onClick={markRecorded}>ใช่ เอาออกจากรายการรอส่ง</Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
