import { useEffect, useMemo, useState } from "react";
import { ShoppingCart, AlertTriangle, Settings2, FileSpreadsheet, Info, RefreshCw, Loader2, SlidersHorizontal, FilePlus2, FileText, X } from "lucide-react";
import * as XLSX from "xlsx";
import { purchaseRequestApi, purchasingApi, reportsApi, settingsApi, type PurchaseRequest, type PurchaseRequests } from "../lib/api";
import { fmtBaht, fmtDate, fmtNumber, todayISO } from "../lib/format";
import { docStatus } from "../lib/purchaseRequest";
import { openStockAdjust, useStockChanged } from "../lib/stockEvents";
import { Card, Button, inputClass, Spinner, EmptyState, PageHeader, Badge, Modal, Field, useToast, CardList, ListCard, TableWrap, usePaging, Pager } from "../ui";
import PurchaseRequestForm, { type PurchaseRequestDraft } from "./PurchaseRequestForm";
import PurchaseRequestList from "./PurchaseRequestList";
import { confirmDialog } from "../lib/dialog";
import type { User } from "../types";

const DAYS_PER_MONTH = 30;
/** แสดง "ทำใบแล้ว" ข้างรายการที่มีใบอายุไม่เกินนี้ กันทำใบซ้ำระหว่างรอของ */
const RECENT_DOC_DAYS = 90;
/** จำนวนรายการสูงสุดต่อใบ (ตรงกับ server/modules/purchaseRequests.ts) */
const MAX_DOC_ITEMS = 100;

export default function Purchasing({ user }: { user: User }) {
  const toast = useToast();
  const canEdit = ["Admin", "Manager", "Staff"].includes(user.role);
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [categories, setCategories] = useState<string[]>([]);
  const [showManual, setShowManual] = useState(false);
  const [editItem, setEditItem] = useState<any | null>(null);
  const [editForm, setEditForm] = useState({ leadTimeDays: "", safetyStock: "", avgDailyUsage: "" });

  const [p, setP] = useState({ lookbackDays: "90", leadTimeDays: "7", safetyDays: "7", reviewDays: "30", category: "", onlyNeeded: "1" });

  useEffect(() => { reportsApi.categories().then(setCategories).catch(() => setCategories([])); }, []);

  const pg = usePaging(data?.rows?.length ?? 0);

  const run = async (params = p) => {
    setLoading(true);
    try { setData(await purchasingApi.reorder(params)); }
    catch (e: any) { toast.push({ type: "error", msg: e.message }); }
    finally { setLoading(false); }
  };
  // ค่าเริ่มต้นมาจาก "ตั้งค่าระบบ" (ถ้าโหลดไม่ได้ ใช้ค่าเดิม)
  useEffect(() => {
    settingsApi.get()
      .then((r) => {
        const d = r.settings?.purchasing;
        if (!d) return run();
        const np = { ...p, lookbackDays: String(d.lookbackDays), leadTimeDays: String(d.leadTimeDays), safetyDays: String(d.safetyDays), reviewDays: String(d.reviewDays) };
        setP(np); run(np);
      })
      .catch(() => run());
    /* eslint-disable-next-line */
  }, []);

  useStockChanged(() => run());

  // ── ใบเสนอความต้องการซื้อ ──
  const [tab, setTab] = useState<"reorder" | "docs">("reorder");
  const [docs, setDocs] = useState<PurchaseRequests | null>(null);
  const [draft, setDraft] = useState<PurchaseRequestDraft | null>(null);
  // เก็บทั้งแถว เพื่อเลือกข้ามหมวดหมู่ได้ (คำนวณใหม่แล้วรายการที่เลือกไว้ยังอยู่)
  const [selected, setSelected] = useState<Map<string, any>>(new Map());
  const loadDocs = () => { purchaseRequestApi.list().then(setDocs).catch((e) => toast.push({ type: "error", msg: e.message })); };
  useEffect(loadDocs, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!data?.rows) return;
    setSelected((cur) => {
      if (!cur.size) return cur;
      const next = new Map(cur);
      data.rows.forEach((r: any) => { if (next.has(String(r.id))) next.set(String(r.id), r); });
      return next;
    });
  }, [data]);

  const recentDocs = useMemo(() => {
    const since = Date.now() - RECENT_DOC_DAYS * 86400_000;
    const m = new Map<string, PurchaseRequest>();
    docs?.rows.forEach((d) => { // ใหม่สุดก่อน จึงเก็บใบแรกที่เจอ
      if (d.status === "active" && new Date(d.createdAt).getTime() >= since) d.items.forEach((i) => { if (!m.has(i.itemId)) m.set(i.itemId, d); });
    });
    return m;
  }, [docs]);
  /** ใบที่ยังรอของอยู่ของวัสดุนี้  ถ้ารับของเข้าหลังทำใบแล้ว ถือว่าจบ สถานะกลับไปดูตามยอดคงเหลือ */
  const docOf = (r: any) => {
    const d = recentDocs.get(String(r.id));
    return d && !(r.lastReceivedAt && new Date(r.lastReceivedAt) > new Date(d.createdAt)) ? d : undefined;
  };
  const statusOf = (r: any) => {
    const d = docOf(r);
    if (d) { const { label, ...color } = docStatus(d); return <Badge {...color}>{label}</Badge>; }
    return r.needToOrder ? <Badge bg="#fef3c7" color="#b45309">ต้องสั่งซื้อ</Badge> : <Badge bg="#dcfce7" color="#15803d">เพียงพอ</Badge>;
  };
  const nameHints = useMemo(() => [...new Set((docs?.rows ?? []).flatMap((d) => d.committee).filter(Boolean))], [docs]);

  const toggle = (rows: any[]) => setSelected((cur) => {
    const next = new Map(cur);
    const allOn = rows.every((r) => next.has(String(r.id)));
    rows.forEach((r) => (allOn ? next.delete(String(r.id)) : next.set(String(r.id), r)));
    return next;
  });
  const needed: any[] = (data?.rows ?? []).filter((r: any) => r.needToOrder && !docOf(r));
  const orderedCount = (data?.needCount ?? 0) - needed.length;
  const allNeededOn = needed.length > 0 && needed.every((r) => selected.has(String(r.id)));

  const notReady = () => {
    if (docs?.ready !== false) return false;
    toast.push({ type: "error", msg: "ฐานข้อมูลนี้ยังไม่พร้อม ผู้ดูแลระบบต้องรันไฟล์ supabase-purchase-requests.sql ก่อน" });
    return true;
  };
  const startDoc = async (rows: any[]) => {
    if (notReady()) return;
    if (rows.length > MAX_DOC_ITEMS) return toast.push({ type: "error", msg: `ใบหนึ่งใส่ได้ไม่เกิน ${MAX_DOC_ITEMS} รายการ` });
    const repeated = rows.filter(docOf);
    if (repeated.length && !(await confirmDialog(`มี ${repeated.length} รายการที่ทำใบไปแล้ว เช่น ${repeated[0].name} (${docOf(repeated[0])!.id})\nต้องการทำใบใหม่อีกหรือไม่`, { ok: "ทำใบใหม่" }))) return;
    const mine = docs?.rows.find((d) => d.createdBy === user.username); // ใช้หน่วยงาน เบอร์ และวิธีคิด VAT จากใบล่าสุดของตัวเอง
    setDraft({
      docDate: todayISO(), kind: "buy", department: mine?.department || user.department || "", phone: mine?.phone || "", budgetRef: "",
      vatMode: mine?.vatMode || "add", committee: [],
      note: rows.every((r) => r.needToOrder) ? "เพื่อเติมสต๊อกคลังพัสดุ เนื่องจากยอดคงเหลือถึงจุดสั่งซื้อ" : "",
      items: rows.map((r) => ({
        itemId: String(r.id), code: r.code, name: r.name, unit: r.unit, monthlyUsage: Math.round(r.avgDailyUsage * DAYS_PER_MONTH),
        quantity: r.suggestedQty, unitPrice: Number(r.unitPrice) || 0,
      })),
    });
  };
  const onDocSaved = (doc: PurchaseRequest) => {
    if (!draft?.id) setSelected((cur) => { const next = new Map(cur); doc.items.forEach((i) => next.delete(i.itemId)); return next; });
    setDraft(null); loadDocs();
  };

  const openEdit = (row: any) => {
    setEditItem(row);
    setEditForm({
      leadTimeDays: row.leadTimeDays != null ? String(row.leadTimeDays) : "",
      safetyStock: row.safetyStock != null ? String(row.safetyStock) : "",
      avgDailyUsage: "",
    });
  };
  const saveEdit = async () => {
    try {
      await purchasingApi.saveSettings(editItem.id, editForm);
      toast.push({ type: "success", msg: "บันทึกค่าพารามิเตอร์แล้ว" });
      setEditItem(null); run();
    } catch (e: any) { toast.push({ type: "error", msg: e.message }); }
  };

  const exportExcel = () => {
    if (!data?.rows?.length) return toast.push({ type: "error", msg: "ไม่มีข้อมูล" });
    const rows = data.rows.map((r: any) => ({
      "รหัสพัสดุ": r.code, "ชื่อวัสดุ": r.name, "หมวดหมู่": r.category, "ที่ตั้ง": r.location,
      "คงเหลือ": r.currentStock, "หน่วย": r.unit, "อัตราใช้/วัน": r.avgDailyUsage,
      "Lead time (วัน)": r.leadTimeDays, "Safety stock": r.safetyStock, "จุดสั่งซื้อ (ROP)": r.reorderPoint,
      "ปริมาณแนะนำสั่ง": r.suggestedQty, "ราคา/หน่วย": r.unitPrice, "มูลค่าประมาณ": r.estimatedCost,
    }));
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "PurchaseSuggestion");
    XLSX.writeFile(wb, `THAMC_PurchaseSuggestion_${todayISO()}.xlsx`);
    toast.push({ type: "success", msg: "ส่งออกใบขอซื้อสำเร็จ" });
  };

  return (
    <div>
      <PageHeader title="จุดสั่งซื้ออัตโนมัติ" subtitle="คำนวณจุดสั่งซื้อจากอัตราการใช้จริง พร้อมแนะนำปริมาณสั่งและมูลค่า"
        action={<div className="grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto"><Button variant="outline" onClick={() => setShowManual(true)}><Info className="h-4 w-4" />คู่มือ & สูตร</Button><Button variant="success" onClick={exportExcel}><FileSpreadsheet className="h-4 w-4" />ออกใบขอซื้อ (Excel)</Button></div>} />

      <div className="mb-4 inline-flex max-w-full flex-wrap gap-1 rounded-xl bg-slate-100 p-1">
        {([["reorder", "จุดสั่งซื้อ", ShoppingCart], ["docs", "ใบเสนอความต้องการซื้อ", FileText]] as const).map(([id, label, Icon]) => (
          <button key={id} onClick={() => setTab(id)} className={`inline-flex cursor-pointer items-center gap-2 rounded-lg border-none px-3 py-2 text-sm font-semibold transition sm:px-4 ${tab === id ? "bg-white text-slate-800 shadow-sm" : "bg-transparent text-slate-500"}`}><Icon className="h-4 w-4" />{label}{id === "docs" && !!docs?.rows.length && <span className="text-xs font-normal text-slate-400">{fmtNumber(docs.rows.length)}</span>}</button>
        ))}
      </div>

      {docs?.ready === false && (
        <div className="mb-4 flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-800"><Info className="mt-0.5 h-4 w-4 shrink-0" /><div>ยังทำใบเสนอความต้องการซื้อไม่ได้ ผู้ดูแลระบบต้องรันไฟล์ <code>supabase-purchase-requests.sql</code> ใน Supabase ของฐานข้อมูลนี้ก่อน</div></div>
      )}

      {tab === "docs" && <PurchaseRequestList user={user} data={docs} onChanged={loadDocs} onEdit={(d) => setDraft(d)} />}

      {tab === "reorder" && <>
      {/* พารามิเตอร์ที่ผู้ใช้ปรับได้ */}
      <Card className="mb-4 p-4 sm:p-5">
        <div className="mb-3 flex items-center gap-2 text-sm font-bold text-slate-700"><Settings2 className="h-4 w-4 text-brand" />พารามิเตอร์การคำนวณ (ปรับได้)</div>
        <div className="grid grid-cols-2 gap-3 sm:gap-4 md:grid-cols-3 lg:grid-cols-6">
          <Field label="ย้อนหลังคำนวณ (วัน)"><input type="number" className={inputClass} value={p.lookbackDays} onChange={(e) => setP({ ...p, lookbackDays: e.target.value })} /></Field>
          <Field label="รอของ Lead time (วัน)"><input type="number" className={inputClass} value={p.leadTimeDays} onChange={(e) => setP({ ...p, leadTimeDays: e.target.value })} /></Field>
          <Field label="วันสำรอง Safety (วัน)"><input type="number" className={inputClass} value={p.safetyDays} onChange={(e) => setP({ ...p, safetyDays: e.target.value })} /></Field>
          <Field label="รอบสั่งซื้อ (วัน)"><input type="number" className={inputClass} value={p.reviewDays} onChange={(e) => setP({ ...p, reviewDays: e.target.value })} /></Field>
          <Field label="หมวดหมู่"><select className={inputClass} value={p.category} onChange={(e) => setP({ ...p, category: e.target.value })}><option value="">ทั้งหมด</option>{categories.map((c) => <option key={c} value={c}>{c}</option>)}</select></Field>
          <Field label="แสดงผล"><select className={inputClass} value={p.onlyNeeded} onChange={(e) => setP({ ...p, onlyNeeded: e.target.value })}><option value="1">เฉพาะที่ต้องสั่งซื้อ</option><option value="0">ทุกรายการ</option></select></Field>
        </div>
        <div className="mt-4 flex justify-end"><Button className="w-full sm:w-auto" onClick={() => { pg.setPage(1); run(); }} disabled={loading}>{loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}คำนวณใหม่</Button></div>
      </Card>

      {/* สรุป */}
      {data && (
        <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-3 sm:gap-4">
          <Card className="flex items-center gap-4 p-5"><div className="flex h-12 w-12 items-center justify-center rounded-xl bg-amber-100 text-amber-600"><AlertTriangle className="h-6 w-6" /></div><div><div className="text-xs text-slate-500">ต้องสั่งซื้อ</div><div className="text-2xl font-bold text-slate-800">{fmtNumber(needed.length)} <span className="text-sm font-normal text-slate-400">รายการ</span></div>{orderedCount > 0 && <div className="text-xs text-slate-500">อีก {fmtNumber(orderedCount)} รายการทำใบแล้ว</div>}</div></Card>
          <Card className="flex items-center gap-4 p-5"><div className="flex h-12 w-12 items-center justify-center rounded-xl bg-indigo-100 text-indigo-600"><ShoppingCart className="h-6 w-6" /></div><div><div className="text-xs text-slate-500">มูลค่าจัดซื้อโดยประมาณ</div><div className="text-2xl font-bold text-slate-800">{fmtBaht(data.totalEstimatedCost)}</div></div></Card>
          <Card className="flex items-center gap-4 p-5"><div className="flex h-12 w-12 items-center justify-center rounded-xl bg-slate-100 text-slate-600"><FileSpreadsheet className="h-6 w-6" /></div><div><div className="text-xs text-slate-500">ตรวจสอบทั้งหมด</div><div className="text-2xl font-bold text-slate-800">{fmtNumber(data.totalItems)} <span className="text-sm font-normal text-slate-400">รายการ</span></div></div></Card>
        </div>
      )}

      <Card className="overflow-hidden">
        {loading ? <Spinner label="กำลังคำนวณ…" /> : !data?.rows?.length ? (
          <EmptyState icon={<ShoppingCart className="h-6 w-6" />} title="ไม่มีรายการที่ต้องสั่งซื้อ" hint="สต๊อกทุกรายการยังสูงกว่าจุดสั่งซื้อ" />
        ) : (
          <>
          {needed.length > 0 && (
            <label className="flex cursor-pointer items-center gap-2 border-b border-slate-100 px-4 py-3 text-xs font-semibold text-slate-600 lg:hidden"><input type="checkbox" checked={allNeededOn} onChange={() => toggle(needed)} className="h-4 w-4 cursor-pointer accent-[var(--brand)]" />เลือกทุกรายการที่ต้องสั่งซื้อ ({fmtNumber(needed.length)})</label>
          )}
          <CardList>
            {pg.slice<any>(data.rows).map((r: any) => (
              <ListCard key={r.id} className={r.needToOrder ? "border-amber-200 bg-amber-50/40" : ""}>
                <div className="flex items-start justify-between gap-2">
                  <div className="flex min-w-0 items-start gap-2.5"><span className="pt-0.5"><input type="checkbox" checked={selected.has(String(r.id))} onChange={() => toggle([r])} aria-label={`เลือก ${r.name}`} className="h-4 w-4 cursor-pointer accent-[var(--brand)]" /></span><div className="min-w-0"><div className="text-sm font-semibold leading-snug text-slate-700">{r.name}</div><div className="font-mono text-[11px] text-slate-400">{r.code} · {r.location}</div>{docOf(r) && <button onClick={() => { setTab("docs"); }} className="mt-0.5 cursor-pointer border-none bg-transparent p-0 text-left text-[11px] font-semibold text-brand-700 hover:underline">ทำใบแล้ว {docOf(r)!.id} · {fmtDate(docOf(r)!.docDate + "T00:00:00")}</button>}</div></div>
                  <div className="flex shrink-0 items-center gap-1">
                    {statusOf(r)}
                    {canEdit && <button onClick={() => openStockAdjust({ itemId: String(r.id), via: "จุดสั่งซื้ออัตโนมัติ" })} aria-label={`ปรับยอด ${r.name}`} className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border-none bg-transparent text-slate-400 hover:bg-brand-50 hover:text-brand-800"><SlidersHorizontal className="h-4 w-4" /></button>}
                    {canEdit && <button onClick={() => openEdit(r)} aria-label="ตั้งค่ารายวัสดุ" className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border-none bg-transparent text-slate-400 hover:bg-indigo-50 hover:text-indigo-600"><Settings2 className="h-4 w-4" /></button>}
                  </div>
                </div>
                <div className="mt-2.5 grid grid-cols-3 gap-2 rounded-lg bg-white/70 px-1 text-xs">
                  <div><div className="text-[11px] text-slate-400">คงเหลือ</div><div className={r.needToOrder ? "font-bold text-amber-600" : "text-slate-700"}>{fmtNumber(r.currentStock)} <span className="font-normal text-slate-400">{r.unit}</span></div></div>
                  <div><div className="text-[11px] text-slate-400">ใช้/วัน</div><div className="text-slate-700">{r.avgDailyUsage}</div></div>
                  <div><div className="text-[11px] text-slate-400">จุดสั่งซื้อ</div><div className="text-slate-700">{fmtNumber(r.reorderPoint)}</div></div>
                </div>
                {r.needToOrder && (
                  <div className="mt-2 flex items-center justify-between border-t border-amber-100 pt-2 text-xs">
                    <span className="text-slate-500">แนะนำสั่ง <b className="text-sm text-indigo-600">{fmtNumber(r.suggestedQty)}</b> {r.unit}</span>
                    <span className="text-slate-500">≈ <b className="text-slate-700">{fmtBaht(r.estimatedCost)}</b></span>
                  </div>
                )}
                <Button variant="outline" size="sm" className="mt-2.5 w-full" onClick={() => startDoc([r])}><FilePlus2 className="h-3.5 w-3.5" />ทำใบเสนอความต้องการซื้อ</Button>
              </ListCard>
            ))}
          </CardList>
          <TableWrap>
            <table className="w-full text-sm">
              <thead><tr className="border-b border-slate-100 bg-slate-50/70 text-left text-xs font-semibold text-slate-500">
                <th className="w-10 py-3 pl-4"><input type="checkbox" checked={allNeededOn} disabled={!needed.length} onChange={() => toggle(needed)} title={`เลือกทุกรายการที่ต้องสั่งซื้อ (${needed.length})`} aria-label="เลือกทุกรายการที่ต้องสั่งซื้อ" className="h-4 w-4 cursor-pointer accent-[var(--brand)]" /></th>
                <th className="px-4 py-3">วัสดุ</th><th className="px-4 py-3 text-center">คงเหลือ</th><th className="px-4 py-3 text-center">ใช้/วัน</th>
                <th className="px-4 py-3 text-center">จุดสั่งซื้อ</th><th className="px-4 py-3 text-center">แนะนำสั่ง</th><th className="px-4 py-3 text-right">มูลค่าประมาณ</th>
                <th className="px-4 py-3 text-center">สถานะ</th>{canEdit && <th className="px-4 py-3"></th>}
              </tr></thead>
              <tbody className="divide-y divide-slate-50">
                {pg.slice<any>(data.rows).map((r: any) => (
                  <tr key={r.id} className={`hover:bg-slate-50/50 ${r.needToOrder ? "bg-amber-50/30" : ""}`}>
                    <td className="py-3 pl-4"><input type="checkbox" checked={selected.has(String(r.id))} onChange={() => toggle([r])} aria-label={`เลือก ${r.name}`} className="h-4 w-4 cursor-pointer accent-[var(--brand)]" /></td>
                    <td className="px-4 py-3"><div className="font-medium text-slate-700">{r.name}</div><div className="font-mono text-[11px] text-slate-400">{r.code} · {r.location}</div>{docOf(r) && <button onClick={() => { setTab("docs"); }} className="mt-0.5 cursor-pointer border-none bg-transparent p-0 text-left text-[11px] font-semibold text-brand-700 hover:underline">ทำใบแล้ว {docOf(r)!.id} · {fmtDate(docOf(r)!.docDate + "T00:00:00")}</button>}</td>
                    <td className="px-4 py-3 text-center"><span className={r.needToOrder ? "font-bold text-amber-600" : "text-slate-600"}>{fmtNumber(r.currentStock)}</span> <span className="text-slate-400">{r.unit}</span></td>
                    <td className="px-4 py-3 text-center text-slate-500">{r.avgDailyUsage}</td>
                    <td className="px-4 py-3 text-center text-slate-600">{fmtNumber(r.reorderPoint)}</td>
                    <td className="px-4 py-3 text-center font-bold text-indigo-600">{r.needToOrder ? fmtNumber(r.suggestedQty) : "-"}</td>
                    <td className="px-4 py-3 text-right text-slate-700">{r.needToOrder ? fmtBaht(r.estimatedCost) : "-"}</td>
                    <td className="px-4 py-3 text-center">{statusOf(r)}</td>
                    {canEdit && <td className="px-4 py-3"><div className="flex justify-end gap-1"><button onClick={() => startDoc([r])} title="ทำใบเสนอความต้องการซื้อรายการนี้" aria-label={`ทำใบเสนอความต้องการซื้อ ${r.name}`} className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border-none bg-transparent text-brand-700 hover:bg-brand-50"><FilePlus2 className="h-4 w-4" /></button><button onClick={() => openStockAdjust({ itemId: String(r.id), via: "จุดสั่งซื้ออัตโนมัติ" })} title="ปรับยอด" aria-label={`ปรับยอด ${r.name}`} className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border-none bg-transparent text-slate-400 hover:bg-brand-50 hover:text-brand-800"><SlidersHorizontal className="h-4 w-4" /></button><button onClick={() => openEdit(r)} className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border-none bg-transparent text-slate-400 hover:bg-indigo-50 hover:text-indigo-600" title="ตั้งค่ารายวัสดุ"><Settings2 className="h-4 w-4" /></button></div></td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
          <Pager pg={pg} />
          </>
        )}
      </Card>

      {selected.size > 0 && (
        <div className="sticky bottom-[calc(72px+env(safe-area-inset-bottom))] z-20 mt-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white px-4 py-3 shadow-lg lg:bottom-4">
          <div className="flex items-center gap-2 text-sm text-slate-600">เลือก <b className="text-slate-800">{fmtNumber(selected.size)}</b> รายการ
            <button onClick={() => setSelected(new Map())} className="inline-flex cursor-pointer items-center gap-1 border-none bg-transparent text-xs text-slate-400 hover:text-rose-600"><X className="h-3.5 w-3.5" />ล้าง</button>
          </div>
          <Button className="w-full sm:w-auto" onClick={() => startDoc([...selected.values()])}><FilePlus2 className="h-4 w-4" />ทำใบเสนอความต้องการซื้อ 1 ใบ</Button>
        </div>
      )}
      </>}

      {draft && <PurchaseRequestForm key={draft.id || "new"} draft={draft} nameHints={nameHints} onClose={() => setDraft(null)} onSaved={onDocSaved} />}

      {/* ตั้งค่ารายวัสดุ */}
      <Modal open={!!editItem} onClose={() => setEditItem(null)} title={`ตั้งค่าจุดสั่งซื้อ: ${editItem?.name || ""}`}>
        <p className="mb-4 text-xs text-slate-500">เว้นว่างเพื่อให้ระบบใช้ค่าเริ่มต้น/คำนวณจากประวัติจริงให้อัตโนมัติ</p>
        <div className="flex flex-col gap-4">
          <Field label="ระยะเวลารอของ Lead time (วัน)"><input type="number" className={inputClass} value={editForm.leadTimeDays} onChange={(e) => setEditForm({ ...editForm, leadTimeDays: e.target.value })} placeholder="ใช้ค่าเริ่มต้น" /></Field>
          <Field label="สต๊อกสำรอง Safety stock (หน่วย)"><input type="number" className={inputClass} value={editForm.safetyStock} onChange={(e) => setEditForm({ ...editForm, safetyStock: e.target.value })} placeholder="คำนวณจากวันสำรอง" /></Field>
          <Field label="กำหนดอัตราใช้/วันเอง (หน่วย)"><input type="number" step="0.01" className={inputClass} value={editForm.avgDailyUsage} onChange={(e) => setEditForm({ ...editForm, avgDailyUsage: e.target.value })} placeholder="คำนวณจากประวัติจ่ายจริง" /></Field>
        </div>
        <div className="mt-6 flex justify-end gap-2"><Button variant="outline" onClick={() => setEditItem(null)}>ยกเลิก</Button><Button onClick={saveEdit}>บันทึก</Button></div>
      </Modal>

      {/* คู่มือ & สูตร */}
      <Modal open={showManual} onClose={() => setShowManual(false)} title="คู่มือและสูตรคำนวณจุดสั่งซื้อ" width="max-w-2xl">
        <div className="space-y-4 text-sm text-slate-600">
          <div>
            <div className="mb-1 font-bold text-slate-700">แนวคิด</div>
            <p className="leading-relaxed">ระบบคำนวณ "จุดสั่งซื้อ (Reorder Point)" จากอัตราการใช้จริงย้อนหลัง เมื่อสต๊อกคงเหลือ ≤ จุดสั่งซื้อ ระบบจะแนะนำให้สั่งซื้อ พร้อมคำนวณปริมาณและมูลค่า</p>
          </div>
          <div className="rounded-xl bg-slate-50 p-4 font-mono text-xs leading-relaxed text-slate-700">
            อัตราใช้เฉลี่ย/วัน (ADU) = ยอดจ่ายจริงในช่วงที่ดู ÷ จำนวนวัน<br />
            จุดสั่งซื้อ (ROP) = (ADU × Lead time) + Safety stock<br />
            ระดับเติมเป้าหมาย = ROP + (ADU × รอบสั่งซื้อ)<br />
            ปริมาณแนะนำสั่ง = ระดับเติมเป้าหมาย − คงเหลือปัจจุบัน
          </div>
          <div>
            <div className="mb-1 font-bold text-slate-700">พารามิเตอร์ (ปรับได้)</div>
            <ul className="list-disc space-y-1 pl-5">
              <li><b>ย้อนหลังคำนวณ</b> — ช่วงเวลาที่ใช้หาอัตราการใช้เฉลี่ย (ยิ่งยาว ยิ่งนิ่ง)</li>
              <li><b>Lead time</b> — ระยะเวลาตั้งแต่สั่งจนของถึง</li>
              <li><b>วันสำรอง (Safety)</b> — เผื่อความไม่แน่นอน กันของขาด</li>
              <li><b>รอบสั่งซื้อ</b> — ความถี่ที่ทบทวนการสั่ง (เช่น 30 วัน = สั่งเดือนละครั้ง)</li>
            </ul>
          </div>
          <div>
            <div className="mb-1 font-bold text-slate-700">ขั้นตอนใช้งาน</div>
            <ol className="list-decimal space-y-1 pl-5">
              <li>ปรับพารามิเตอร์ให้เหมาะกับหน่วยงาน แล้วกด "คำนวณใหม่"</li>
              <li>ดูรายการที่ขึ้นสถานะ "ต้องสั่งซื้อ" (แถบสีเหลือง)</li>
              <li>ปรับค่ารายวัสดุเฉพาะตัวได้ที่ไอคอนตั้งค่า (เช่นของที่ Lead time ต่างจากปกติ)</li>
              <li>กดไอคอนเอกสารท้ายแถวเพื่อทำใบเสนอความต้องการซื้อเฉพาะรายการนั้น หรือติ๊กเลือกหลายรายการแล้วกด "ทำใบเสนอความต้องการซื้อ 1 ใบ"</li>
              <li>ใบที่ทำแล้วมีสถานะ "ร่าง PR" พิมพ์ซ้ำ แก้ไข หรือยกเลิกได้ที่แท็บ "ใบเสนอความต้องการซื้อ" เมื่อรับของเข้าคลังแล้ว สถานะของวัสดุจะกลับไปดูตามยอดคงเหลือ</li>
              <li>กด "ส่งเข้า SAP" ที่ร่าง PR เพื่อสร้าง Purchase Request จริงใน SAP (ผู้ดูแลระบบต้องเปิดใช้ก่อน)</li>
              <li>กด "ออกใบขอซื้อ (Excel)" หากต้องการรายการทั้งหมดเป็นไฟล์ Excel</li>
            </ol>
          </div>
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-700">
            <b>ตัวอย่าง:</b> วัสดุใช้เฉลี่ย 5 ชิ้น/วัน · Lead time 7 วัน · สำรอง 7 วัน → ROP = (5×7)+(5×7) = 70 ชิ้น เมื่อคงเหลือ ≤ 70 ควรสั่งซื้อ
          </div>
        </div>
      </Modal>
    </div>
  );
}
