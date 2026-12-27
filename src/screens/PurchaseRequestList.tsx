import { useEffect, useState } from "react";
import { AlertTriangle, Ban, FileText, Info, Pencil, Printer, Search, Send, Settings2, Undo2 } from "lucide-react";
import { purchaseRequestApi, sapPurchasesApi, type PurchaseRequest, type PurchaseRequests, type SapPurchaseInfo } from "../lib/api";
import { docStatus, openDocumentWindow, showDocument } from "../lib/purchaseRequest";
import { fmtBaht, fmtDate, fmtDateTime, fmtNumber } from "../lib/format";
import { SapPurchaseSettingsModal, SendPurchaseModal } from "./PurchaseRequestSap";
import type { User } from "../types";
import { Badge, Button, Card, CardList, EmptyState, Field, inputClass, ListCard, Modal, Pager, Spinner, TableWrap, usePaging, useToast } from "../ui";

const iconButton = "flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border-none bg-transparent text-slate-400 hover:bg-brand-50 hover:text-brand-800";

const REFRESH_MS = 20_000;

/** ใบเสนอความต้องการซื้อที่ทำแล้ว: พิมพ์ซ้ำ แก้ไข ยกเลิก และส่งเข้า SAP */
export default function PurchaseRequestList({ user, data, onEdit, onChanged }: {
  user: User; data: PurchaseRequests | null; onEdit: (doc: PurchaseRequest) => void; onChanged: () => void;
}) {
  const toast = useToast();
  const [q, setQ] = useState("");
  const [cancelDoc, setCancelDoc] = useState<PurchaseRequest | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [sap, setSap] = useState<SapPurchaseInfo | null>(null);
  const [sendDoc, setSendDoc] = useState<PurchaseRequest | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const isAdmin = user.role === "Admin";
  const sapOn = !!sap?.settings?.enabled;
  const loadSap = () => { sapPurchasesApi.get().then(setSap).catch(() => setSap(null)); };
  useEffect(loadSap, [data]);
  // แสดงเฉพาะปัญหาที่เกิดหลังกดส่งใบที่ยังค้างอยู่ ไม่ใช่ของครั้งก่อน
  const connectorError = !!sap?.connectorStatus?.error && !!data?.rows.some((d) => (d.sap?.status === "queued" || d.sap?.status === "sending") && new Date(d.sap.requestedAt) <= new Date(sap.connectorStatus!.at));
  // ระหว่างรอผลจากเครื่อง Windows ให้หน้าจออัปเดตเอง
  const inFlight = !!data?.rows.some((d) => d.sap?.status === "queued" || d.sap?.status === "sending");
  useEffect(() => {
    if (!inFlight) return;
    const t = setInterval(onChanged, REFRESH_MS);
    return () => clearInterval(t);
  }, [inFlight]); // eslint-disable-line react-hooks/exhaustive-deps
  const needle = q.trim().toLowerCase();
  const rows = (data?.rows ?? []).filter((d) => !needle || [d.id, d.department, d.budgetRef, d.createdByName, String(d.sap?.docNum ?? ""), ...d.items.flatMap((i) => [i.code, i.name])].some((t) => t.toLowerCase().includes(needle)));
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
  const status = (d: PurchaseRequest) => { const { label, ...color } = docStatus(d); return <Badge {...color}>{label}</Badge>; };
  const withdraw = async (d: PurchaseRequest) => {
    setBusy(true);
    try { await sapPurchasesApi.withdraw(d.id, d.updatedAt); toast.push({ type: "success", msg: `${d.id} กลับเป็นร่าง PR แล้ว` }); }
    catch (e: any) { toast.push({ type: "error", msg: e.message }); }
    finally { setBusy(false); onChanged(); }
  };
  /** รายละเอียดใต้ชื่อรายการ: เหตุผลที่ยกเลิก หรือผลการส่งเข้า SAP */
  const detail = (d: PurchaseRequest) => (
    <>
      {d.cancelReason && <div className="mt-0.5 text-xs text-rose-600">เหตุผลที่ยกเลิก: {d.cancelReason}</div>}
      {d.status === "cancelled" && d.sap?.status === "posted" && <div className="mt-0.5 text-xs text-amber-700">Purchase Request {d.sap.docNum} ยังอยู่ใน SAP</div>}
      {d.status === "active" && d.sap?.status === "failed" && <div className="mt-0.5 break-words text-xs text-rose-600">{d.sap.error}</div>}
      {d.status === "active" && d.sap?.status === "posted" && <div className="mt-0.5 text-[11px] text-slate-400">ส่งโดย {d.sap.requestedBy} {fmtDateTime(d.sap.finishedAt)} · บริษัท {d.sap.company}</div>}
    </>
  );
  const actions = (d: PurchaseRequest) => {
    const active = d.status === "active", st = d.sap?.status, draft = active && (!st || st === "failed");
    return (
      <div className="flex shrink-0 items-center justify-end gap-1">
        {draft && <Button size="sm" className="mr-1 whitespace-nowrap" disabled={!sapOn || busy} title={sapOn ? "สร้าง Purchase Request ใน SAP" : "ยังไม่ได้เปิดส่งเข้า SAP"} onClick={() => setSendDoc(d)}><Send className="h-3.5 w-3.5" />{st === "failed" ? "ส่งใหม่" : "ส่งเข้า SAP"}</Button>}
        {active && st === "queued" && <Button size="sm" variant="outline" className="mr-1 whitespace-nowrap" disabled={busy} onClick={() => withdraw(d)}><Undo2 className="h-3.5 w-3.5" />ถอนการส่ง</Button>}
        <button onClick={() => print(d)} title="พิมพ์ / PDF" aria-label={`พิมพ์ ${d.id}`} className={iconButton}><Printer className="h-4 w-4" /></button>
        {draft && <button onClick={() => onEdit(d)} title="แก้ไข" aria-label={`แก้ไข ${d.id}`} className={iconButton}><Pencil className="h-4 w-4" /></button>}
        {(draft || (active && st === "posted")) && <button onClick={() => { setReason(""); setCancelDoc(d); }} title="ยกเลิกใบ" aria-label={`ยกเลิก ${d.id}`} className={`${iconButton} hover:bg-rose-50 hover:text-rose-600`}><Ban className="h-4 w-4" /></button>}
      </div>
    );
  };

  return (
    <>
      {data.ready && sap && (sapOn || isAdmin) && (
        <Card className="mb-4 flex items-center justify-between gap-3 px-4 py-3">
          <div className="flex min-w-0 items-start gap-2 text-xs text-slate-600"><Info className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
            <div className="min-w-0">{sapOn ? <>ร่าง PR ที่กดส่งจะถูกสร้างเป็น Purchase Request ในบริษัท <b className="break-words">{sap.settings!.company}</b></> : "ยังไม่ได้เปิดส่งร่าง PR เข้า SAP"}</div>
          </div>
          {isAdmin && <Button size="sm" variant="outline" className="shrink-0" onClick={() => setShowSettings(true)}><Settings2 className="h-3.5 w-3.5" />ตั้งค่า SAP</Button>}
        </Card>
      )}
      {sapOn && connectorError && sap?.connectorStatus && (
        <Card className="mb-4 flex items-start gap-2 p-4 text-xs text-rose-700"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <div className="min-w-0 whitespace-pre-line break-words"><b>เครื่อง Windows ส่งไม่ได้</b> ({fmtDateTime(sap.connectorStatus.at)}){"\n"}{sap.connectorStatus.error}</div>
        </Card>
      )}
      <Card className="mb-4 p-3 sm:p-4">
        <div className="relative"><Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" /><input className={inputClass + " pl-9"} value={q} onChange={(e) => setQ(e.target.value)} placeholder="ค้นหาเลขที่ หน่วยงาน หรือชื่อวัสดุ" aria-label="ค้นหาใบเสนอความต้องการซื้อ" /></div>
      </Card>
      <Card className="overflow-hidden">
        {!rows.length ? (
          <EmptyState icon={<FileText className="h-6 w-6" />} title={needle ? "ไม่พบใบที่ค้นหา" : "ยังไม่มีใบเสนอความต้องการซื้อ"} hint={needle ? undefined : "เลือกรายการในแท็บจุดสั่งซื้อ แล้วกดทำใบ"} />
        ) : (
          <>
            <CardList bp="xl">
              {pg.slice(rows).map((d) => (
                <ListCard key={d.id}>
                  <div className="flex items-start justify-between gap-2"><div className="min-w-0"><div className="font-mono text-sm font-bold text-slate-700">{d.id}</div><div className="text-[11px] text-slate-400">{fmtDate(d.docDate + "T00:00:00")} · {d.createdByName}</div></div>{status(d)}</div>
                  <div className="mt-2 text-[13px] leading-snug text-slate-700">{itemText(d)}</div>
                  <div className="text-xs text-slate-500">{d.department}</div>
                  {detail(d)}
                  <div className="mt-2 flex flex-wrap items-center justify-between gap-1 border-t border-slate-100 pt-2"><b className="text-sm text-slate-700">{fmtBaht(d.total)}</b>{actions(d)}</div>
                </ListCard>
              ))}
            </CardList>
            <TableWrap bp="xl">
              <table className="w-full text-sm">
                <thead><tr className="border-b border-slate-100 bg-slate-50/70 text-left text-xs font-semibold text-slate-500"><th className="px-4 py-3">เลขที่</th><th className="px-4 py-3">รายการ</th><th className="px-4 py-3">หน่วยงาน</th><th className="px-4 py-3">ผู้เสนอ</th><th className="px-4 py-3 text-right">รวมทั้งสิ้น</th><th className="px-4 py-3 text-center">สถานะ</th><th className="px-4 py-3"></th></tr></thead>
                <tbody className="divide-y divide-slate-50">
                  {pg.slice(rows).map((d) => (
                    <tr key={d.id} className="hover:bg-slate-50/50">
                      <td className="whitespace-nowrap px-4 py-3"><div className="font-mono font-semibold text-slate-700">{d.id}</div><div className="text-[11px] text-slate-400">{fmtDate(d.docDate + "T00:00:00")}</div></td>
                      <td className="px-4 py-3 text-slate-700">{itemText(d)}{detail(d)}</td>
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
        {cancelDoc?.sap?.status === "posted" && <p className="mb-4 mt-0 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-800">การยกเลิกนี้มีผลใน E-MET เท่านั้น ต้องเข้าไปยกเลิก Purchase Request {cancelDoc.sap.docNum} ใน SAP เองด้วย</p>}
        <Field label="เหตุผลที่ยกเลิก"><input className={inputClass} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
        <div className="mt-6 flex justify-end gap-2"><Button variant="outline" onClick={() => setCancelDoc(null)} disabled={busy}>ไม่ยกเลิก</Button><Button variant="danger" onClick={cancel} disabled={busy}>ยกเลิกใบนี้</Button></div>
      </Modal>
      {sendDoc && <SendPurchaseModal doc={sendDoc} onClose={() => setSendDoc(null)} onSent={() => { setSendDoc(null); onChanged(); }} />}
      {showSettings && <SapPurchaseSettingsModal settings={sap?.settings ?? null} onClose={() => setShowSettings(false)} onSaved={() => { setShowSettings(false); loadSap(); }} />}
    </>
  );
}
