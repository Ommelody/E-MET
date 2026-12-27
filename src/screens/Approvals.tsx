import { useEffect, useMemo, useState } from "react";
import { CheckCircle2, XCircle, PackageCheck, Inbox, ChevronDown, ChevronRight, Search, Loader2, ClipboardList, MessageCircle, PackageX, Lock } from "lucide-react";
import { requisitionApi } from "../lib/api";
import { fmtNumber, fmtDate } from "../lib/format";
import { Button, Card, inputClass, Spinner, EmptyState, PageHeader, Badge, useToast, usePaging, Pager } from "../ui";
import { confirmDialog } from "../lib/dialog";

type Level = "manager" | "stock" | "backorder";
import type { User } from "../types";


export default function Approvals({ user, onChat }: { user: User; onChat?: (reqId: string) => void }) {
  const toast = useToast();
  const canManager = ["Admin", "Manager"].includes(user.role);

  const [level, setLevel] = useState<Level>(canManager ? "manager" : "stock");
  // ค่าเริ่มต้น = ไม่จำกัดช่วงวันที่ เพื่อให้เห็นใบที่ค้างทั้งหมด (ตรงกับตัวเลขบนเมนู)
  // เดิมเริ่มที่วันที่ 1 ของเดือน ทำให้ใบที่ยื่นปลายเดือนก่อนแล้วยังไม่อนุมัติ "หายไป" จากหน้านี้
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [rows, setRows] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [searched, setSearched] = useState(false);

  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [selected, setSelected] = useState<Set<string>>(new Set());
  // draft[reqId][itemId] = { disp, bo, note }
  const [draft, setDraft] = useState<Record<string, Record<string, any>>>({});
  const [note, setNote] = useState("");
  const [processing, setProcessing] = useState(false);

  const isStock = level === "stock";
  const isManager = level === "manager";
  const isBackorder = level === "backorder";
  const isDispense = isStock || isBackorder;
  // ขั้นจ่ายค้างจ่าย: แสดง/ส่งเฉพาะรายการที่ยังค้าง และจำนวนที่ต้องจ่ายคือส่วนที่ยังขาด
  const itemsOf = (r: any) => (r.items || []).filter((it: any) => !isBackorder || it.isBackordered);
  const needOf = (it: any) => isBackorder ? Math.max(0, (it.quantity || 0) - (it.dispensedQuantity || 0)) : (it.quantity || 0);

  const load = async () => {
    setLoading(true); setSearched(true); setSelected(new Set()); setExpanded(new Set());
    try {
      const res = await requisitionApi.batchList({ level, startDate, endDate }, user);
      const list = Array.isArray(res) ? res : [];
      setRows(list);
      const d: Record<string, Record<string, any>> = {};
      list.forEach((r: any) => {
        d[r.id] = {};
        itemsOf(r).forEach((it: any) => {
          const reqQty = needOf(it), stock = it.currentInventoryQuantity ?? 0;
          d[r.id][it.itemId] = {
            // ค้างจ่าย: ถ้าของในคลังยังไม่พอ ให้คงสถานะค้างจ่ายไว้ก่อน (กันปิดรายการโดยไม่ได้จ่ายของ)
            disp: isManager ? reqQty : isBackorder && stock < reqQty ? 0 : Math.min(reqQty, stock),
            bo: isBackorder && stock < reqQty,
            note: it.notesForItem || "",
          };
        });
      });
      setDraft(d);
    } catch (e: any) { toast.push({ type: "error", msg: e.message }); setRows([]); }
    finally { setLoading(false); }
  };
  useEffect(() => { load(); /* eslint-disable-next-line */ }, [level]);

  const toggleExpand = (id: string) => setExpanded((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const toggleSelect = (id: string) => setSelected((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const pg = usePaging(rows.length, rows);
  const pageRows = pg.slice(rows);
  // ช่องติ๊กบนหัวตารางเลือกเฉพาะหน้าที่เห็นอยู่ ใบที่เลือกไว้ในหน้าอื่นยังอยู่
  const pageSelected = pageRows.length > 0 && pageRows.every((r) => selected.has(r.id));
  const togglePage = () => setSelected((s) => { const n = new Set(s); pageRows.forEach((r) => (pageSelected ? n.delete(r.id) : n.add(r.id))); return n; });
  const allSelected = selected.size === rows.length;

  const setItem = (reqId: string, itemId: string, patch: any) =>
    setDraft((d) => ({ ...d, [reqId]: { ...d[reqId], [itemId]: { ...d[reqId][itemId], ...patch } } }));

  const buildDraftItems = (r: any) =>
    itemsOf(r).map((it: any) => {
      const dr = draft[r.id]?.[it.itemId] || {};
      return {
        itemId: it.itemId, itemName: it.itemName, unit: it.unit,
        dispensedQuantity: dr.disp || 0, approvedQuantity: dr.disp || 0,
        isBackordered: !!dr.bo, itemNote: (dr.note || "").trim(),
      };
    });

  const run = async (decision: "Approved" | "Rejected") => {
    if (selected.size === 0) return toast.push({ type: "error", msg: "กรุณาเลือกใบเบิกอย่างน้อย 1 ใบ" });
    if (decision === "Rejected" && !note.trim()) return toast.push({ type: "error", msg: "กรุณาระบุเหตุผลการปฏิเสธ" });
    // validate stock (เฉพาะขั้นจ่าย และรายการที่ไม่ค้างจ่าย)
    if (decision === "Approved" && isDispense) {
      for (const r of rows.filter((x) => selected.has(x.id))) {
        for (const it of itemsOf(r)) {
          const dr = draft[r.id]?.[it.itemId] || {};
          if (!dr.bo && (dr.disp || 0) > (it.currentInventoryQuantity ?? 0))
            return toast.push({ type: "error", msg: `#${r.id} "${it.itemName}" จ่ายเกินคงเหลือ` });
        }
      }
    }
    setProcessing(true);
    try {
      const customDraftItems: Record<string, any[]> = {};
      rows.filter((x) => selected.has(x.id)).forEach((r) => (customDraftItems[r.id] = buildDraftItems(r)));
      const res = await requisitionApi.batchApprove({
        requisitionIds: [...selected], approverUsername: user.username, approvalLevel: isBackorder ? "fulfill_backorder" : level,
        approvalDecision: decision, notes: note || (decision === "Approved" ? "อนุมัติเป็นชุด" : "ปฏิเสธเป็นชุด"),
        customDraftItems,
      });
      if (res.success) { toast.push({ type: "success", msg: `ดำเนินการ ${res.processedCount} ใบสำเร็จ` }); setNote(""); load(); window.dispatchEvent(new Event("emet:badges-refresh")); }
      else { toast.push({ type: "error", msg: res.message }); load(); window.dispatchEvent(new Event("emet:badges-refresh")); }
    } catch (e: any) { toast.push({ type: "error", msg: e.message }); }
    finally { setProcessing(false); }
  };

  // ปิดใบค้างจ่ายโดยไม่จ่ายเพิ่ม (หัวหน้างาน/ผู้ดูแล) — เช่น ของเลิกผลิต หรือหน่วยงานไม่ต้องการแล้ว
  const forceComplete = async (r: any) => {
    if (!(await confirmDialog(`ปิดใบเบิก #${r.id} โดยไม่จ่ายรายการที่ค้างอยู่?\nรายการค้างจ่ายของใบนี้จะถูกยกเลิก และสถานะเป็น "เสร็จสิ้น"`, { ok: "ปิดใบเบิก", danger: true }))) return;
    try {
      const res = await requisitionApi.complete(r.id, user);
      if (res.success) { toast.push({ type: "success", msg: `ปิดใบเบิก #${r.id} แล้ว` }); load(); window.dispatchEvent(new Event("emet:badges-refresh")); }
      else toast.push({ type: "error", msg: res.message || "ปิดใบเบิกไม่สำเร็จ" });
    } catch (e: any) { toast.push({ type: "error", msg: e.message }); }
  };

  const qtyLabel = isManager ? "จำนวนอนุมัติ" : "จำนวนจ่ายจริง";
  const dispInput = (r: any, it: any, dr: any, cls = "") => {
    const stock = it.currentInventoryQuantity ?? 0;
    return (
      <input type="number" inputMode="numeric" min={0} disabled={dr.bo} className={inputClass + " text-center disabled:opacity-40 " + cls} value={dr.disp}
        onFocus={(e) => e.target.select()}
        onChange={(e) => { const raw = Math.max(0, parseInt(e.target.value) || 0); setItem(r.id, it.itemId, { disp: isDispense ? Math.min(raw, stock) : raw }); }} />
    );
  };
  const boToggle = (r: any, it: any, dr: any) => {
    const stock = it.currentInventoryQuantity ?? 0;
    return (
      <label className="flex cursor-pointer items-center justify-center gap-1.5 text-[11px] text-slate-500">
        <input type="checkbox" className="h-4 w-4" checked={dr.bo} onChange={(e) => { const c = e.target.checked; setItem(r.id, it.itemId, { bo: c, disp: c ? 0 : isManager ? needOf(it) : Math.min(needOf(it), stock) }); }} />
        {isBackorder ? "ยังค้างจ่าย" : "ค้างจ่าย"}
      </label>
    );
  };

  return (
    <div>
      <PageHeader title="อนุมัติใบเบิก (แบบชุด)" subtitle="แตะใบเบิกเพื่อดูรายการและปรับยอด · เลือกหลายใบเพื่อดำเนินการพร้อมกัน" />

      {/* Filter bar */}
      <Card className="mb-4 p-4 sm:p-5">
        <div className="grid grid-cols-2 gap-3 sm:gap-4 md:grid-cols-[1fr_auto_auto_auto] md:items-end">
          <label className="col-span-2 block md:col-span-1">
            <span className="mb-1.5 block text-xs font-semibold text-slate-600">ขอบเขตสิทธิ์การตรวจสอบ</span>
            <select className={inputClass} value={level} onChange={(e) => setLevel(e.target.value as Level)}>
              {canManager && <option value="manager">สิทธิ์อนุมัติผู้จัดการชั้นบริหาร (Manager Level)</option>}
              <option value="stock">สิทธิ์จ่ายพัสดุ (Stock Level)</option>
              <option value="backorder">จ่ายรายการค้างจ่าย (Backorder)</option>
            </select>
          </label>
          <label className="block min-w-0"><span className="mb-1.5 block text-xs font-semibold text-slate-600">จากวันที่ส่งเบิก</span><input type="date" className={inputClass} value={startDate} onChange={(e) => setStartDate(e.target.value)} /></label>
          <label className="block min-w-0"><span className="mb-1.5 block text-xs font-semibold text-slate-600">ถึงวันที่ส่งเบิก</span><input type="date" className={inputClass} value={endDate} onChange={(e) => setEndDate(e.target.value)} /></label>
          <Button className="col-span-2 md:col-span-1" onClick={load}><Search className="h-4 w-4" />ค้นหา</Button>
        </div>
        {(startDate || endDate) && <button onClick={() => { setStartDate(""); setEndDate(""); }} className="mt-2 cursor-pointer border-none bg-transparent p-0 text-xs font-semibold text-brand-700 hover:underline">ล้างช่วงวันที่ (แสดงทั้งหมด)</button>}
      </Card>

      {loading ? <Spinner label="กำลังโหลด…" /> : !searched ? (
        <Card><EmptyState icon={<ClipboardList className="h-6 w-6" />} title="เลือกเงื่อนไขแล้วกดค้นหา" /></Card>
      ) : rows.length === 0 ? (
        <Card><EmptyState icon={isBackorder ? <PackageX className="h-6 w-6" /> : <Inbox className="h-6 w-6" />} title={isBackorder ? "ไม่มีใบเบิกที่ค้างจ่าย" : "ไม่มีใบเบิกรอดำเนินการในช่วงที่เลือก"} /></Card>
      ) : (
        <Card className="overflow-hidden">
          {/* header row */}
          <div className="flex items-center gap-3 border-b border-slate-100 bg-slate-50/70 px-4 py-3 text-xs font-semibold text-slate-500 sm:gap-4 sm:px-5">
            <label className="flex cursor-pointer items-center gap-3 sm:contents">
              <input type="checkbox" checked={pageSelected} onChange={togglePage} aria-label="เลือกทุกใบในหน้านี้" className="h-5 w-5 cursor-pointer sm:h-4 sm:w-4" />
              <span className="sm:hidden">{pg.pages > 1 ? `เลือกทั้งหน้านี้ (${pageRows.length} ใบ)` : `เลือกทั้งหมด (${rows.length} ใบ)`}</span>
            </label>
            <span className="hidden w-6 sm:block"></span>
            <span className="hidden flex-1 sm:block">เลขที่ใบเบิก</span>
            <span className="hidden w-28 md:block">วันที่ยื่นขอเบิก</span>
            <span className="hidden flex-1 md:block">สายผู้เบิก (แผนกงานสังกัด)</span>
            <span className="hidden w-32 lg:block">วัตถุประสงค์โดยย่อ</span>
          </div>

          {pg.pages > 1 && pageSelected && (
            <div className="flex flex-wrap items-center justify-center gap-x-2 gap-y-1 border-b border-slate-100 bg-brand-50/60 px-4 py-2 text-xs text-slate-600">
              {allSelected ? <>เลือกครบทุกหน้าแล้ว {fmtNumber(rows.length)} ใบ</> : <>เลือกครบ {pageRows.length} ใบในหน้านี้แล้ว</>}
              <button onClick={() => setSelected(allSelected ? new Set() : new Set(rows.map((r) => r.id)))} className="cursor-pointer border-none bg-transparent p-0 font-semibold text-brand-700 hover:underline">
                {allSelected ? "ยกเลิกที่เลือก" : `เลือกทั้ง ${fmtNumber(rows.length)} ใบทุกหน้า`}
              </button>
            </div>
          )}

          <div className="divide-y divide-slate-100">
            {pageRows.map((r) => {
              const isOpen = expanded.has(r.id);
              const items = itemsOf(r);
              return (
                <div key={r.id} className={selected.has(r.id) ? "bg-brand-50/40" : ""}>
                  <div className="flex items-start gap-3 px-4 py-3.5 hover:bg-slate-50/50 sm:items-center sm:gap-4 sm:px-5 sm:py-4">
                    <input type="checkbox" checked={selected.has(r.id)} onChange={() => toggleSelect(r.id)} className="mt-0.5 h-5 w-5 shrink-0 cursor-pointer sm:mt-0 sm:h-4 sm:w-4" />
                    <button onClick={() => toggleExpand(r.id)} aria-label={isOpen ? "ซ่อนรายการ" : "แสดงรายการ"} className="hidden w-6 cursor-pointer items-center justify-center border-none bg-transparent text-slate-400 sm:flex">
                      {isOpen ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                    </button>
                    <div className="min-w-0 flex-1 cursor-pointer" onClick={() => toggleExpand(r.id)}>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-sm font-bold text-slate-700">{r.id}</span>
                        <Badge bg="#eef2ff" color="#4338ca">{items.length} รายการ{isBackorder ? "ค้าง" : ""}</Badge>
                      </div>
                      {/* มือถือ/แท็บเล็ต: รายละเอียดอยู่ใต้เลขที่ */}
                      <div className="mt-1 text-[13px] text-slate-600 md:hidden">{r.requestorName} <span className="text-slate-400">· {r.requestorDepartment}</span></div>
                      <div className="mt-0.5 text-xs text-slate-400 md:hidden">{fmtDate(r.date)}{r.purpose ? ` · ${r.purpose}` : ""}</div>
                    </div>
                    <span className="hidden w-28 text-sm text-slate-500 md:block">{fmtDate(r.date)}</span>
                    <div className="hidden min-w-0 flex-1 md:block"><div className="text-sm font-medium text-slate-700">{r.requestorName}</div><div className="text-[11px] text-slate-400">{r.requestorDepartment}</div></div>
                    <span className="hidden w-32 truncate text-sm text-slate-500 lg:block" title={r.purpose}>{r.purpose || "-"}</span>
                    {onChat && <button onClick={() => onChat(r.id)} title="สนทนาเกี่ยวกับใบเบิกนี้" aria-label="สนทนาเกี่ยวกับใบเบิกนี้" className="flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-lg border-none bg-transparent text-slate-400 hover:bg-brand-50 hover:text-brand-700 sm:h-8 sm:w-8"><MessageCircle className="h-4 w-4" /></button>}
                    <button onClick={() => toggleExpand(r.id)} aria-label={isOpen ? "ซ่อนรายการ" : "แสดงรายการ"} className="flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-lg border-none bg-slate-100 text-slate-500 sm:hidden">
                      {isOpen ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                    </button>
                  </div>

                  {isOpen && (
                    <div className="border-y border-indigo-100 bg-indigo-50/30 px-3 py-3 sm:px-5 sm:py-4">
                      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2 text-sm font-bold text-indigo-700"><PackageCheck className="h-4 w-4 shrink-0" />ตรวจสอบยอด{isManager ? "อนุมัติ" : "จัดจ่าย"}รายรายการ (#{r.id})</div>
                        {isBackorder && canManager && <Button size="sm" variant="outline" onClick={() => forceComplete(r)}><Lock className="h-3.5 w-3.5" />ปิดใบ (ไม่จ่ายเพิ่ม)</Button>}
                      </div>

                      {/* จอใหญ่: ตาราง */}
                      <div className="hidden overflow-x-auto rounded-xl border border-slate-200 bg-white lg:block">
                        <table className="w-full text-xs">
                          <thead><tr className="border-b border-slate-100 text-left font-semibold text-slate-500">
                            <th className="px-3 py-2.5">รหัสพัสดุ</th><th className="px-3 py-2.5">ชื่อพัสดุ</th>
                            <th className="px-3 py-2.5 text-center">คงเหลือในคลัง</th><th className="px-3 py-2.5 text-center">{isBackorder ? "ค้างจ่าย" : "จำนวนขอเบิก"}</th>
                            <th className="px-3 py-2.5 text-center">{qtyLabel}</th>
                            <th className="px-3 py-2.5 text-center">ค้างจ่าย</th><th className="px-3 py-2.5">หมายเหตุรายการ</th>
                          </tr></thead>
                          <tbody className="divide-y divide-slate-50">
                            {items.map((it: any) => {
                              const dr = draft[r.id]?.[it.itemId] || { disp: 0, bo: false, note: "" };
                              const stock = it.currentInventoryQuantity ?? 0;
                              return (
                                <tr key={it.itemId}>
                                  <td className="px-3 py-2.5 font-mono text-[11px] text-indigo-600">{it.itemCode}</td>
                                  <td className="px-3 py-2.5 text-slate-700">{it.itemName}</td>
                                  <td className="px-3 py-2.5 text-center font-semibold text-indigo-600">{fmtNumber(stock)} {it.unit}</td>
                                  <td className="px-3 py-2.5 text-center text-slate-600">{fmtNumber(needOf(it))} {it.unit}</td>
                                  <td className="px-3 py-2.5 text-center">{dispInput(r, it, dr, "mx-auto w-20")}</td>
                                  <td className="px-3 py-2.5 text-center">{boToggle(r, it, dr)}</td>
                                  <td className="px-3 py-2.5"><input placeholder="ระบุข้อความ…" className="w-full rounded-lg border border-slate-200 bg-slate-50 px-2 py-1.5 text-[11px]" value={dr.note} onChange={(e) => setItem(r.id, it.itemId, { note: e.target.value })} /></td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>

                      {/* มือถือ/แท็บเล็ต: การ์ดต่อรายการ */}
                      <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2 lg:hidden">
                        {items.map((it: any) => {
                          const dr = draft[r.id]?.[it.itemId] || { disp: 0, bo: false, note: "" };
                          const stock = it.currentInventoryQuantity ?? 0;
                          return (
                            <div key={it.itemId} className="min-w-0 rounded-xl border border-slate-200 bg-white p-3">
                              <div className="text-sm font-semibold text-slate-700">{it.itemName}</div>
                              <div className="font-mono text-[11px] text-indigo-600">{it.itemCode}</div>
                              <div className="mt-2 grid grid-cols-2 gap-2 rounded-lg bg-slate-50 px-3 py-2 text-xs">
                                <div><div className="text-[11px] text-slate-400">คงเหลือในคลัง</div><div className="font-semibold text-indigo-600">{fmtNumber(stock)} {it.unit}</div></div>
                                <div><div className="text-[11px] text-slate-400">{isBackorder ? "ค้างจ่าย" : "ขอเบิก"}</div><div className="font-semibold text-slate-700">{fmtNumber(needOf(it))} {it.unit}</div></div>
                              </div>
                              <div className="mt-2.5 flex items-end gap-3">
                                <label className="block min-w-0 flex-1"><span className="mb-1 block text-[11px] font-semibold text-slate-500">{qtyLabel} ({it.unit})</span>{dispInput(r, it, dr)}</label>
                                <div className="pb-2.5">{boToggle(r, it, dr)}</div>
                              </div>
                              <input placeholder="หมายเหตุรายการ…" className={inputClass + " mt-2 py-2"} value={dr.note} onChange={(e) => setItem(r.id, it.itemId, { note: e.target.value })} />
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
          <Pager pg={pg} unit="ใบ" />
        </Card>
      )}

      {/* Action bar — มือถือ: ลอยเหนือเมนูล่าง */}
      {rows.length > 0 && (
        <Card className="sticky bottom-[calc(72px+env(safe-area-inset-bottom))] z-10 mt-4 flex flex-col gap-3 p-3 shadow-lg sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:p-4 lg:bottom-4">
          <div className="flex min-w-0 flex-1 flex-col gap-2 sm:flex-row sm:items-center sm:gap-3">
            <span className="shrink-0 text-sm font-semibold text-slate-600">เลือกแล้ว {selected.size} ใบ</span>
            <input className={inputClass + " min-w-0 sm:max-w-md sm:flex-1"} placeholder={isBackorder ? "หมายเหตุการจ่ายค้างจ่าย (ใช้กับทุกใบที่เลือก)" : "หมายเหตุการอนุมัติ / เหตุผลการปฏิเสธ (ใช้กับทุกใบที่เลือก)"} value={note} onChange={(e) => setNote(e.target.value)} />
          </div>
          <div className="grid grid-cols-2 gap-2 sm:flex">
            {!isBackorder && <Button variant="danger" onClick={() => run("Rejected")} disabled={processing || selected.size === 0}><XCircle className="h-4 w-4" />ปฏิเสธ</Button>}
            <Button variant="success" className={isBackorder ? "col-span-2" : ""} onClick={() => run("Approved")} disabled={processing || selected.size === 0}>
              {processing ? <Loader2 className="h-4 w-4 animate-spin" /> : isDispense ? <PackageCheck className="h-4 w-4" /> : <CheckCircle2 className="h-4 w-4" />}
              {isBackorder ? "จ่ายค้างจ่าย" : isStock ? "ยืนยันการจ่าย" : "อนุมัติ"}
            </Button>
          </div>
        </Card>
      )}
    </div>
  );
}
