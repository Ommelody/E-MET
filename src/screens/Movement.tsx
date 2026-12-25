import { useEffect, useState } from "react";
import { Search, ArrowDownToLine, ArrowUpFromLine, PackageSearch, Boxes, ClipboardList, SlidersHorizontal } from "lucide-react";
import { movementApi } from "../lib/api";
import { fmtNumber, fmtDateTime } from "../lib/format";
import { openStockAdjust, useStockChanged } from "../lib/stockEvents";
import { Card, Button, inputClass, Spinner, EmptyState, PageHeader, useToast } from "../ui";

export default function Movement({ initialQuery = "" }: { initialQuery?: string }) {
  const toast = useToast();
  const [query, setQuery] = useState(initialQuery);
  const [items, setItems] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [searched, setSearched] = useState(false);

  const search = async () => {
    if (!query.trim()) return toast.push({ type: "error", msg: "กรุณากรอกชื่อหรือรหัสพัสดุ" });
    setLoading(true); setSearched(true);
    try {
      const res = await movementApi.search(query.trim());
      setItems(res.items || []);
    } catch (e: any) { toast.push({ type: "error", msg: e.message }); }
    finally { setLoading(false); }
  };

  // เปิดมาจากหน้าอื่นพร้อมรหัสวัสดุ → ค้นหาให้เลย / มีการปรับยอด → โหลดใหม่
  useEffect(() => { if (initialQuery) search(); }, []);
  useStockChanged(() => { if (searched) search(); });

  return (
    <div>
      <PageHeader title="ตรวจสอบการเคลื่อนไหวพัสดุ" subtitle="ค้นหาพัสดุเพื่อดูประวัติการรับเข้าและการจ่ายออกทั้งหมด" />

      <Card className="mb-4 p-4">
        <div className="flex gap-2 sm:gap-3">
          <div className="relative min-w-0 flex-1">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input autoFocus className={inputClass + " pl-9"} placeholder="พิมพ์ชื่อวัสดุ หรือรหัสพัสดุ แล้วกด Enter" value={query}
              onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => e.key === "Enter" && search()} />
          </div>
          <Button onClick={search} aria-label="ค้นหา"><Search className="h-4 w-4" /><span className="hidden sm:inline">ค้นหา</span></Button>
        </div>
      </Card>

      {loading ? <Spinner label="กำลังค้นหา…" /> : !searched ? (
        <Card><EmptyState icon={<PackageSearch className="h-6 w-6" />} title="ค้นหาพัสดุเพื่อเริ่มตรวจสอบ" hint="ระบบจะแสดงว่ามีการรับเข้าเมื่อใด และจ่ายไปยังหน่วยงานใดบ้าง" /></Card>
      ) : items.length === 0 ? (
        <Card><EmptyState icon={<PackageSearch className="h-6 w-6" />} title="ไม่พบพัสดุตามคำค้น" /></Card>
      ) : (
        <div className="flex flex-col gap-5">
          {items.map((it) => (
            <Card key={it.id} className="overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 bg-slate-50/60 px-4 py-4 sm:px-5">
                <div className="flex min-w-0 items-center gap-3">
                  <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-indigo-100 text-indigo-600"><Boxes className="h-6 w-6" /></div>
                  <div>
                    <div className="font-semibold text-slate-800">{it.name}</div>
                    <div className="font-mono text-[11px] text-slate-400">{it.code} · {it.location || "ไม่ระบุที่ตั้ง"}</div>
                  </div>
                </div>
                <div className="grid w-full grid-cols-3 gap-3 rounded-xl bg-white px-3 py-2 text-sm sm:flex sm:w-auto sm:gap-5 sm:bg-transparent sm:p-0">
                  <div className="text-center"><div className="flex items-center justify-center gap-1 text-emerald-600"><ArrowDownToLine className="h-4 w-4" /><span className="font-bold">{fmtNumber(it.totalIn)}</span></div><div className="text-[10px] text-slate-400">รับเข้ารวม</div></div>
                  <div className="text-center"><div className="flex items-center justify-center gap-1 text-rose-600"><ArrowUpFromLine className="h-4 w-4" /><span className="font-bold">{fmtNumber(it.totalOut)}</span></div><div className="text-[10px] text-slate-400">จ่ายออกรวม</div></div>
                  <div className="text-center"><div className="font-bold text-slate-700">{fmtNumber(it.currentStock)}</div><div className="text-[10px] text-slate-400">คงเหลือ ({it.unit})</div></div>
                  <Button size="sm" variant="outline" className="col-span-3" onClick={() => openStockAdjust({ itemId: it.id, via: "การเคลื่อนไหวพัสดุ" })}><SlidersHorizontal className="h-3.5 w-3.5" />ปรับยอด</Button>
                </div>
              </div>

              {it.movements.length === 0 ? (
                <div className="px-5 py-8 text-center text-sm text-slate-400">ยังไม่มีประวัติการเคลื่อนไหว</div>
              ) : (
                <>
                {/* มือถือ/แท็บเล็ต: ไทม์ไลน์แบบการ์ด */}
                <div className="divide-y divide-slate-100 lg:hidden">
                  {it.movements.map((m: any, i: number) => (
                    <div key={i} className="flex items-start gap-3 px-4 py-3">
                      <div className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full ${m.isAdjustment ? "bg-amber-50 text-amber-600" : m.isReceipt ? "bg-emerald-50 text-emerald-600" : "bg-rose-50 text-rose-600"}`}>
                        {m.isAdjustment ? <ClipboardList className="h-4 w-4" /> : m.isReceipt ? <ArrowDownToLine className="h-4 w-4" /> : <ArrowUpFromLine className="h-4 w-4" />}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="text-[13px] font-semibold text-slate-700">{m.typeLabel} <span className="font-mono text-xs font-normal text-slate-500">{m.referenceNo || ""}</span></div>
                            <div className="text-[11px] text-slate-400">{fmtDateTime(m.timestamp)}</div>
                          </div>
                          <div className="shrink-0 text-right">
                            <div className={`text-sm font-bold ${m.isReceipt ? "text-emerald-600" : "text-rose-600"}`}>{m.quantityChange > 0 ? "+" : ""}{fmtNumber(m.quantityChange)} {m.unit}</div>
                            <div className="text-[11px] text-slate-400">คงเหลือ {m.newStockQuantity != null ? fmtNumber(m.newStockQuantity) : "-"}</div>
                          </div>
                        </div>
                        <div className="mt-0.5 text-[11px] text-slate-500">
                          {m.isReceipt || m.isAdjustment || m.isReversal ? `${m.isAdjustment || m.isReversal ? "ปรับโดย" : "รับโดย"} ${m.receivedBy || "-"}` : `${m.toDepartment ? `→ ${m.toDepartment}` : ""}${m.toRequestor ? ` (${m.toRequestor})` : ""}`}
                        </div>
                        {m.notes && <div className="mt-0.5 text-[11px] italic text-slate-400">📝 {m.notes}</div>}
                      </div>
                    </div>
                  ))}
                </div>
                <div className="hidden overflow-x-auto lg:block">
                  <table className="w-full text-sm">
                    <thead><tr className="border-b border-slate-100 text-left text-xs font-semibold text-slate-500">
                      <th className="px-5 py-2.5">วันที่-เวลา</th><th className="px-5 py-2.5">ประเภท</th>
                      <th className="px-5 py-2.5 text-center">จำนวน</th><th className="px-5 py-2.5">อ้างอิง / ปลายทาง</th><th className="px-5 py-2.5 text-center">คงเหลือหลังทำรายการ</th>
                    </tr></thead>
                    <tbody className="divide-y divide-slate-50">
                      {it.movements.map((m: any, i: number) => (
                        <tr key={i} className="hover:bg-slate-50/50">
                          <td className="px-5 py-2.5 text-slate-500">{fmtDateTime(m.timestamp)}</td>
                          <td className="px-5 py-2.5">
                            {m.isAdjustment ? (
                              <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-1 text-[11px] font-semibold text-amber-700"><ClipboardList className="h-3 w-3" />{m.typeLabel}</span>
                            ) : m.isReceipt ? (
                              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-700"><ArrowDownToLine className="h-3 w-3" />{m.typeLabel}</span>
                            ) : (
                              <span className="inline-flex items-center gap-1 rounded-full bg-rose-50 px-2.5 py-1 text-[11px] font-semibold text-rose-700"><ArrowUpFromLine className="h-3 w-3" />{m.typeLabel}</span>
                            )}
                          </td>
                          <td className={`px-5 py-2.5 text-center font-bold ${m.isReceipt ? "text-emerald-600" : "text-rose-600"}`}>{m.quantityChange > 0 ? "+" : ""}{fmtNumber(m.quantityChange)} {m.unit}</td>
                          <td className="px-5 py-2.5">
                            <div className="font-mono text-xs text-slate-600">{m.referenceNo || "-"}</div>
                            {m.isReceipt || m.isAdjustment || m.isReversal
                              ? <div className="text-[11px] text-slate-400">{m.isAdjustment || m.isReversal ? "ปรับโดย" : "รับโดย"} {m.receivedBy || "-"}</div>
                              : <div className="text-[11px] text-slate-400">{m.toDepartment ? `→ ${m.toDepartment}` : ""}{m.toRequestor ? ` (${m.toRequestor})` : ""}</div>}
                            {m.notes && <div className="mt-0.5 text-[11px] italic text-slate-400">📝 {m.notes}</div>}
                          </td>
                          <td className="px-5 py-2.5 text-center text-slate-600">{m.newStockQuantity != null ? fmtNumber(m.newStockQuantity) : "-"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                </>
              )}
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
