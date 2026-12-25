import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, ArrowLeftRight, ClipboardList, FileSpreadsheet, Search, SlidersHorizontal } from "lucide-react";
import * as XLSX from "xlsx";
import { stockAdjustApi, type StockAdjustment } from "../lib/api";
import { firstOfMonthISO, fmtBaht, fmtDateTime, fmtNumber, todayISO } from "../lib/format";
import { openStockAdjust, useStockChanged } from "../lib/stockEvents";
import { Button, Card, CardList, EmptyState, FiscalYearSelect, inputClass, ListCard, PageHeader, Spinner, TableWrap, useToast } from "../ui";

const MAX_SHOWN = 300;
const signed = (n: number) => (n > 0 ? "+" : "") + fmtNumber(n);
const tone = (n: number) => (n > 0 ? "text-emerald-600" : n < 0 ? "text-rose-600" : "text-slate-500");

/** ปรับปรุงสต๊อก: ปรับยอดรายรายการพร้อมเหตุผล และดูประวัติการปรับยอดทั้งหมด (รวมยอดที่ปรับจากการตรวจนับ) */
export default function StockAdjust({ onOpenCount, onOpenMovement }: { onOpenCount: () => void; onOpenMovement: (code: string) => void }) {
  const toast = useToast();
  const [range, setRange] = useState({ startDate: firstOfMonthISO(), endDate: todayISO() });
  const [data, setData] = useState<{ rows: StockAdjustment[]; truncated: boolean } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [reason, setReason] = useState("");
  const [query, setQuery] = useState("");
  const [tick, setTick] = useState(0);
  useStockChanged(() => setTick((t) => t + 1));

  useEffect(() => {
    let alive = true;
    setLoading(true);
    stockAdjustApi.list(range)
      .then((d) => { if (alive) { setData(d); setError(""); } })
      .catch((e) => { if (alive) setError(e.message); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [range, tick]);

  const found = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (data?.rows ?? []).filter((r) => !q || [r.itemCode, r.itemName, r.by, r.username, r.referenceNo, r.id].some((s) => s.toLowerCase().includes(q)));
  }, [data, query]);
  const byReason = useMemo(() => {
    const m = new Map<string, { count: number; value: number }>();
    found.forEach((r) => { const x = m.get(r.reason) ?? { count: 0, value: 0 }; x.count++; x.value += r.value; m.set(r.reason, x); });
    return [...m.entries()].sort((a, b) => b[1].count - a[1].count);
  }, [found]);
  const picked = byReason.some(([k]) => k === reason) ? reason : "";
  const rows = picked ? found.filter((r) => r.reason === picked) : found;
  const plus = rows.filter((r) => r.diff > 0);
  const minus = rows.filter((r) => r.diff < 0);
  const value = (list: StockAdjustment[]) => list.reduce((s, r) => s + r.value, 0);

  const exportExcel = () => {
    const ws = XLSX.utils.json_to_sheet(rows.map((r) => ({
      "เลขที่": r.id, "วันที่-เวลา": fmtDateTime(r.timestamp), "รหัส": r.itemCode, "ชื่อวัสดุ": r.itemName, "หน่วย": r.unit,
      "ยอดเดิม": r.from, "ยอดใหม่": r.to, "ส่วนต่าง": r.diff, "มูลค่า (บาท)": r.value, "เหตุผล": r.reason, "รายละเอียด": r.detail,
      "อ้างอิง": r.referenceNo, "ผู้ปรับ": r.by, "ทำจาก": r.source,
    })));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "ปรับปรุงสต๊อก");
    XLSX.writeFile(wb, `THAMC_StockAdjust_${todayISO()}.xlsx`);
    toast.push({ type: "success", msg: `ส่งออก ${fmtNumber(rows.length)} รายการแล้ว` });
  };

  const pill = (on: boolean) => `cursor-pointer rounded-full border px-3 py-1 text-xs font-semibold transition ${on ? "border-brand bg-brand text-white" : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"}`;
  const moveButton = (r: StockAdjustment) => (
    <button onClick={() => onOpenMovement(r.itemCode)} title="ดูการเคลื่อนไหวของวัสดุนี้" aria-label={`ดูการเคลื่อนไหว ${r.itemName}`}
      className="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg border-none bg-transparent text-slate-400 hover:bg-brand-50 hover:text-brand-800"><ArrowLeftRight className="h-4 w-4" /></button>
  );

  return (
    <div>
      <PageHeader title="ปรับปรุงสต๊อก" subtitle="แก้ยอดคงเหลือรายรายการพร้อมเหตุผล ทุกครั้งเก็บประวัติว่าใครแก้ จากเท่าไรเป็นเท่าไร"
        action={
          <div className="grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto">
            <Button variant="outline" onClick={onOpenCount}><ClipboardList className="h-4 w-4" />ปรับหลายรายการ</Button>
            <Button onClick={() => openStockAdjust({ via: "ปรับปรุงสต๊อก" })}><SlidersHorizontal className="h-4 w-4" />ปรับยอดวัสดุ</Button>
          </div>
        } />

      <Card className="mb-4 p-4">
        <div className="grid grid-cols-2 gap-3 md:flex md:flex-wrap md:items-end">
          <label className="col-span-2 block min-w-0 md:min-w-[220px] md:flex-1"><span className="mb-1.5 block text-xs font-semibold text-slate-600">ค้นหา</span>
            <span className="relative block"><Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input className={inputClass + " pl-9"} placeholder="รหัส ชื่อวัสดุ ผู้ปรับ หรือเลขที่" value={query} onChange={(e) => setQuery(e.target.value)} /></span>
          </label>
          <label className="block min-w-0"><span className="mb-1.5 block text-xs font-semibold text-slate-600">จากวันที่</span><input type="date" className={inputClass + " md:w-40"} value={range.startDate} onChange={(e) => setRange({ ...range, startDate: e.target.value })} /></label>
          <label className="block min-w-0"><span className="mb-1.5 block text-xs font-semibold text-slate-600">ถึงวันที่</span><input type="date" className={inputClass + " md:w-40"} value={range.endDate} onChange={(e) => setRange({ ...range, endDate: e.target.value })} /></label>
          <FiscalYearSelect className="col-span-2 md:w-52" start={range.startDate} end={range.endDate} onPick={(startDate, endDate) => setRange({ startDate, endDate })} />
        </div>
      </Card>

      {error ? <Card><EmptyState icon={<AlertTriangle className="h-6 w-6" />} title="โหลดประวัติไม่สำเร็จ" hint={error} /></Card> : !data ? <Card><Spinner label="กำลังโหลด…" /></Card> : (
        <Card className={`overflow-hidden transition-opacity ${loading ? "opacity-60" : ""}`}>
          <div className="flex flex-col gap-3 border-b border-slate-100 px-4 py-3.5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap gap-x-5 gap-y-1 text-sm text-slate-600">
                <span>ปรับ <b className="text-slate-800">{fmtNumber(rows.length)}</b> ครั้ง</span>
                <span>เพิ่ม {fmtNumber(plus.length)} ครั้ง <b className="text-emerald-600">{fmtBaht(value(plus))}</b> บาท</span>
                <span>ลด {fmtNumber(minus.length)} ครั้ง <b className="text-rose-600">{fmtBaht(value(minus))}</b> บาท</span>
              </div>
              <Button size="sm" variant="success" onClick={exportExcel} disabled={!rows.length}><FileSpreadsheet className="h-3.5 w-3.5" />Excel</Button>
            </div>
            {byReason.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                <button className={pill(!picked)} onClick={() => setReason("")}>ทุกเหตุผล ({fmtNumber(found.length)})</button>
                {byReason.map(([k, v]) => <button key={k} className={pill(picked === k)} onClick={() => setReason(picked === k ? "" : k)}>{k} ({fmtNumber(v.count)})</button>)}
              </div>
            )}
            {data.truncated && <div className="text-xs text-amber-700">แสดงเฉพาะ 1,000 รายการล่าสุดของช่วงนี้ เลือกช่วงวันที่ให้สั้นลงเพื่อดูครบ</div>}
          </div>

          {!rows.length ? <EmptyState icon={<SlidersHorizontal className="h-6 w-6" />} title="ไม่มีการปรับยอดในช่วงนี้" hint="กด “ปรับยอดวัสดุ” เพื่อเริ่ม หรือเลือกช่วงวันที่อื่น" /> : (
            <>
              <CardList bp="xl">
                {rows.slice(0, MAX_SHOWN).map((r) => (
                  <ListCard key={r.id}>
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0"><div className="text-sm font-semibold leading-snug text-slate-700">{r.itemName}</div><div className="font-mono text-[11px] text-slate-400">{r.itemCode}</div></div>
                      <div className="shrink-0 text-right"><div className={`text-base font-bold ${tone(r.diff)}`}>{signed(r.diff)}</div><div className="text-[11px] text-slate-400">{fmtNumber(r.from)} → {fmtNumber(r.to)} {r.unit}</div></div>
                    </div>
                    <div className="mt-2 rounded-lg bg-slate-50 px-3 py-2 text-[13px] text-slate-700"><b className="font-semibold">{r.reason}</b>{r.detail && <div className="break-words text-xs text-slate-500">{r.detail}</div>}</div>
                    <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px] text-slate-500">
                      <span className="min-w-0">{r.by} · {fmtDateTime(r.timestamp)}<span className="block font-mono text-slate-400">{r.id}{r.referenceNo && ` · ${r.referenceNo}`}</span></span>
                      {moveButton(r)}
                    </div>
                  </ListCard>
                ))}
              </CardList>
              <TableWrap bp="xl">
                <table className="w-full text-sm">
                  <thead><tr className="border-b border-slate-100 bg-slate-50/70 text-left text-xs font-semibold text-slate-500">
                    <th className="px-4 py-3">วันที่-เวลา</th><th className="px-3 py-3">วัสดุ</th><th className="px-3 py-3 text-right">ยอดเดิม → ใหม่</th>
                    <th className="px-3 py-3 text-right">ส่วนต่าง</th><th className="px-3 py-3 text-right">มูลค่า</th><th className="px-3 py-3">เหตุผล</th><th className="px-3 py-3">ผู้ปรับ</th><th className="px-3 py-3" />
                  </tr></thead>
                  <tbody className="divide-y divide-slate-50">
                    {rows.slice(0, MAX_SHOWN).map((r) => (
                      <tr key={r.id} className="hover:bg-slate-50/50">
                        <td className="whitespace-nowrap px-4 py-3 text-slate-500">{fmtDateTime(r.timestamp)}<div className="font-mono text-[11px] text-slate-400">{r.id}</div></td>
                        <td className="px-3 py-3"><div className="font-medium text-slate-700">{r.itemName}</div><div className="font-mono text-[11px] text-slate-400">{r.itemCode}</div></td>
                        <td className="whitespace-nowrap px-3 py-3 text-right text-slate-600">{fmtNumber(r.from)} → <b className="text-slate-800">{fmtNumber(r.to)}</b> <span className="text-slate-400">{r.unit}</span></td>
                        <td className={`whitespace-nowrap px-3 py-3 text-right font-bold ${tone(r.diff)}`}>{signed(r.diff)}</td>
                        <td className="whitespace-nowrap px-3 py-3 text-right text-slate-600">{fmtBaht(r.value)}</td>
                        <td className="max-w-[260px] px-3 py-3"><div className="font-medium text-slate-700">{r.reason}</div>{(r.detail || r.referenceNo) && <div className="break-words text-xs text-slate-500">{[r.detail, r.referenceNo && `อ้างอิง ${r.referenceNo}`].filter(Boolean).join(" · ")}</div>}</td>
                        <td className="px-3 py-3 text-slate-600">{r.by}<div className="text-[11px] text-slate-400">{r.source}</div></td>
                        <td className="px-3 py-3">{moveButton(r)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableWrap>
              {rows.length > MAX_SHOWN && <div className="border-t border-slate-100 px-4 py-2.5 text-xs text-slate-400">แสดง {MAX_SHOWN} จาก {fmtNumber(rows.length)} รายการ ดูทั้งหมดได้จากปุ่ม Excel</div>}
            </>
          )}
        </Card>
      )}
    </div>
  );
}
