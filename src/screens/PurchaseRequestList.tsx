import { useState } from "react";
import { Ban, FileText, Pencil, Printer, Search } from "lucide-react";
import { purchaseRequestApi, type PurchaseRequest, type PurchaseRequests } from "../lib/api";
import { openDocumentWindow, showDocument } from "../lib/purchaseRequest";
import { fmtBaht, fmtDate, fmtNumber } from "../lib/format";
import { Badge, Button, Card, CardList, EmptyState, Field, inputClass, ListCard, Modal, Pager, Spinner, TableWrap, usePaging, useToast } from "../ui";

const iconButton = "flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border-none bg-transparent text-slate-400 hover:bg-brand-50 hover:text-brand-800";

/** ใบเสนอความต้องการซื้อที่ทำแล้ว: พิมพ์ซ้ำ แก้ไข ยกเลิก */
export default function PurchaseRequestList({ data, onEdit, onChanged }: {
  data: PurchaseRequests | null; onEdit: (doc: PurchaseRequest) => void; onChanged: () => void;
}) {
  const toast = useToast();
  const [q, setQ] = useState("");
  const [cancelDoc, setCancelDoc] = useState<PurchaseRequest | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const needle = q.trim().toLowerCase();
  const rows = (data?.rows ?? []).filter((d) => !needle || [d.id, d.department, d.budgetRef, d.createdByName, ...d.items.flatMap((i) => [i.code, i.name])].some((t) => t.toLowerCase().includes(needle)));
  const pg = usePaging(rows.length, needle);

  if (!data) return <Card><Spinner label="กำลังโหลด…" /></Card>;

  const print = (d: PurchaseRequest) => {
    const w = openDocumentWindow();
    if (!w) return toast.push({ type: "error", msg: "กรุณาอนุญาตป๊อปอัป (popup) เพื่อพิมพ์เอกสาร" });
    showDocument(w, d);
  };
  const cancel = async () => {
    if (!cancelDoc) return;
    if (!reason.trim()) return toast.push({ type: "error", msg: "กรุณาระบุเหตุผลที่ยกเลิก" });
    setBusy(true);
    try {
      await purchaseRequestApi.cancel(cancelDoc.id, cancelDoc.updatedAt, reason);
      toast.push({ type: "success", msg: `ยกเลิก ${cancelDoc.id} แล้ว` });
      setCancelDoc(null); onChanged();
    } catch (e: any) { toast.push({ type: "error", msg: e.message }); }
    finally { setBusy(false); }
  };

  const itemText = (d: PurchaseRequest) => d.items[0].name + (d.items.length > 1 ? ` และอีก ${fmtNumber(d.items.length - 1)} รายการ` : "");
  const status = (d: PurchaseRequest) => d.status === "cancelled"
    ? <span title={d.cancelReason}><Badge bg="#fee2e2" color="#b91c1c">ยกเลิก</Badge></span> : <Badge bg="#dcfce7" color="#15803d">ใช้งาน</Badge>;
  const actions = (d: PurchaseRequest) => (
    <div className="flex shrink-0 justify-end gap-1">
      <button onClick={() => print(d)} title="พิมพ์ / PDF" aria-label={`พิมพ์ ${d.id}`} className={iconButton}><Printer className="h-4 w-4" /></button>
      {d.status === "active" && <button onClick={() => onEdit(d)} title="แก้ไข" aria-label={`แก้ไข ${d.id}`} className={iconButton}><Pencil className="h-4 w-4" /></button>}
      {d.status === "active" && <button onClick={() => { setReason(""); setCancelDoc(d); }} title="ยกเลิกใบ" aria-label={`ยกเลิก ${d.id}`} className={`${iconButton} hover:bg-rose-50 hover:text-rose-600`}><Ban className="h-4 w-4" /></button>}
    </div>
  );

  return (
    <>
      <Card className="mb-4 p-3 sm:p-4">
        <div className="relative"><Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" /><input className={inputClass + " pl-9"} value={q} onChange={(e) => setQ(e.target.value)} placeholder="ค้นหาเลขที่ หน่วยงาน หรือชื่อวัสดุ" aria-label="ค้นหาใบเสนอความต้องการซื้อ" /></div>
      </Card>
      <Card className="overflow-hidden">
        {!rows.length ? (
          <EmptyState icon={<FileText className="h-6 w-6" />} title={needle ? "ไม่พบใบที่ค้นหา" : "ยังไม่มีใบเสนอความต้องการซื้อ"} hint={needle ? undefined : "เลือกรายการในแท็บจุดสั่งซื้อ แล้วกดทำใบ"} />
        ) : (
          <>
            <CardList>
              {pg.slice(rows).map((d) => (
                <ListCard key={d.id}>
                  <div className="flex items-start justify-between gap-2"><div className="min-w-0"><div className="font-mono text-sm font-bold text-slate-700">{d.id}</div><div className="text-[11px] text-slate-400">{fmtDate(d.docDate + "T00:00:00")} · {d.createdByName}</div></div>{actions(d)}</div>
                  <div className="mt-2 text-[13px] leading-snug text-slate-700">{itemText(d)}</div>
                  <div className="text-xs text-slate-500">{d.department}</div>
                  <div className="mt-2 flex items-center justify-between border-t border-slate-100 pt-2">{status(d)}<b className="text-sm text-slate-700">{fmtBaht(d.total)}</b></div>
                  {d.cancelReason && <div className="mt-1 text-xs text-rose-600">เหตุผล: {d.cancelReason}</div>}
                </ListCard>
              ))}
            </CardList>
            <TableWrap>
              <table className="w-full text-sm">
                <thead><tr className="border-b border-slate-100 bg-slate-50/70 text-left text-xs font-semibold text-slate-500"><th className="px-4 py-3">เลขที่</th><th className="px-4 py-3">รายการ</th><th className="px-4 py-3">หน่วยงาน</th><th className="px-4 py-3">ผู้เสนอ</th><th className="px-4 py-3 text-right">รวมทั้งสิ้น</th><th className="px-4 py-3 text-center">สถานะ</th><th className="px-4 py-3"></th></tr></thead>
                <tbody className="divide-y divide-slate-50">
                  {pg.slice(rows).map((d) => (
                    <tr key={d.id} className="hover:bg-slate-50/50">
                      <td className="whitespace-nowrap px-4 py-3"><div className="font-mono font-semibold text-slate-700">{d.id}</div><div className="text-[11px] text-slate-400">{fmtDate(d.docDate + "T00:00:00")}</div></td>
                      <td className="px-4 py-3 text-slate-700">{itemText(d)}{d.cancelReason && <div className="text-xs text-rose-600">เหตุผลที่ยกเลิก: {d.cancelReason}</div>}</td>
                      <td className="px-4 py-3 text-slate-500">{d.department}</td>
                      <td className="px-4 py-3 text-slate-500">{d.createdByName}</td>
                      <td className="px-4 py-3 text-right font-semibold text-slate-700">{fmtBaht(d.total)}</td>
                      <td className="px-4 py-3 text-center">{status(d)}</td>
                      <td className="px-4 py-3">{actions(d)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>
            <Pager pg={pg} unit="ใบ" note={data.truncated ? `แสดงเฉพาะ ${fmtNumber(data.rows.length)} ใบล่าสุด` : undefined} />
          </>
        )}
      </Card>
      <Modal open={!!cancelDoc} onClose={() => !busy && setCancelDoc(null)} title={`ยกเลิกใบ ${cancelDoc?.id || ""}`}>
        <p className="mb-4 mt-0 text-sm text-slate-600">ใบที่ยกเลิกแล้วแก้ไขไม่ได้ และเลขที่นี้จะไม่ถูกใช้ซ้ำ</p>
        <Field label="เหตุผลที่ยกเลิก"><input className={inputClass} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
        <div className="mt-6 flex justify-end gap-2"><Button variant="outline" onClick={() => setCancelDoc(null)} disabled={busy}>ไม่ยกเลิก</Button><Button variant="danger" onClick={cancel} disabled={busy}>ยกเลิกใบนี้</Button></div>
      </Modal>
    </>
  );
}
