import { useEffect, useState } from "react";
import { Loader2, Send } from "lucide-react";
import { sapIssuesApi, sapPurchasesApi, type PurchaseRequest, type SapPurchaseLine, type SapPurchasePreview, type SapPurchaseSettings } from "../lib/api";
import { fmtDate, fmtNumber } from "../lib/format";
import { Button, Field, inputClass, Modal, Spinner, useToast } from "../ui";

/** ตรวจสิ่งที่จะลงใน SAP แล้วส่งร่าง PR 1 ใบ */
export function SendPurchaseModal({ doc, onClose, onSent }: { doc: PurchaseRequest; onClose: () => void; onSent: () => void }) {
  const toast = useToast();
  const [preview, setPreview] = useState<SapPurchasePreview | null>(null);
  const [error, setError] = useState("");
  const [requiredDate, setRequiredDate] = useState("");
  const [busy, setBusy] = useState(false);
  const load = () => sapPurchasesApi.preview(doc.id, doc.updatedAt)
    .then((p) => { setPreview(p); setRequiredDate((d) => d || p.defaultDate); })
    .catch((e) => setError(e.message));
  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const problems = preview?.lines.filter((l) => l.problem).length ?? 0;
  const send = async () => {
    setBusy(true);
    try {
      await sapPurchasesApi.send(doc.id, doc.updatedAt, preview!.sig, requiredDate);
      toast.push({ type: "success", msg: `ส่ง ${doc.id} แล้ว รอผลจาก SAP` });
      onSent();
    } catch (e: any) { toast.push({ type: "error", msg: e.message }); await load(); setBusy(false); }
  };

  return (
    <Modal open onClose={() => !busy && onClose()} title={`ส่ง ${doc.id} เข้า SAP`} width="max-w-2xl">
      {error ? <div className="text-sm text-rose-700">{error}</div> : !preview ? <Spinner label="กำลังตรวจกับข้อมูล SAP…" /> : (
        <div className="flex flex-col gap-4">
          <div className="text-sm text-slate-600">
            สร้าง <b>Purchase Request 1 ใบ</b> {fmtNumber(preview.lines.length)} รายการ ในบริษัท <b className="break-words">{preview.company}</b> วันที่เอกสาร {fmtDate(doc.docDate + "T00:00:00")}
            {preview.department && <> · Department <b>{preview.department}</b></>}
          </div>
          <div className="max-h-[45vh] divide-y divide-slate-100 overflow-y-auto rounded-xl border border-slate-200">
            {preview.lines.map((l) => <LineRow key={l.code} line={l} onSaved={load} />)}
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="วันที่ต้องการใช้ของ (Required Date)"><input type="date" className={inputClass} min={doc.docDate} value={requiredDate} onChange={(e) => setRequiredDate(e.target.value)} /></Field>
          </div>
          {problems > 0
            ? <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-800">มี {fmtNumber(problems)} รายการที่ต้องแก้ก่อน จึงยังส่งไม่ได้</div>
            : <div className="text-xs text-slate-500">ราคาที่ส่งเป็นราคาก่อน VAT ต่อหน่วยของ SAP เมื่อ SAP สร้างเอกสารแล้ว จะแก้ไขใบนี้จาก E-MET ไม่ได้</div>}
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={onClose} disabled={busy}>ยกเลิก</Button>
            <Button onClick={send} disabled={busy || problems > 0 || !requiredDate || requiredDate < doc.docDate}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}ส่งเข้า SAP</Button>
          </div>
        </div>
      )}
    </Modal>
  );
}

function LineRow({ line: l, onSaved }: { line: SapPurchaseLine; onSaved: () => Promise<void> }) {
  const toast = useToast();
  const [factor, setFactor] = useState("");
  const [allItems, setAllItems] = useState(false);
  const [busy, setBusy] = useState(false);
  const needUnit = l.problem === "unit" || l.problem === "fraction";
  const saveUnit = async () => {
    setBusy(true);
    try {
      await sapIssuesApi.setUnit({ code: l.code, sapUnit: l.sapUnit ?? "", unit: l.unit, factor: Number(factor), allItems: allItems && Number(factor) === 1 });
      await onSaved();
    } catch (e: any) { toast.push({ type: "error", msg: e.message }); }
    finally { setBusy(false); }
  };
  return (
    <div className="px-4 py-2.5">
      <div className="flex flex-col gap-1 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
        <div className="min-w-0"><div className="text-sm leading-snug text-slate-700">{l.name}</div><div className="font-mono text-[11px] text-indigo-600">{l.code}</div></div>
        <div className="shrink-0 text-sm font-semibold text-slate-700 sm:text-right">
          {fmtNumber(l.quantity)} {l.unit}
          {l.sapQuantity != null && !l.problem && <div className="text-xs font-normal text-slate-500">SAP: {fmtNumber(l.sapQuantity)} {l.sapUnit} × {l.sapPrice ? l.sapPrice.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 4 }) : "ไม่ระบุราคา"}</div>}
        </div>
      </div>
      {l.problem === "noItem" && <div className="mt-1 text-xs text-amber-700">ไม่พบรหัสนี้ใน SAP ให้ตรวจที่เมนูพัสดุจาก SAP หรือแก้ใบโดยเอารายการนี้ออก</div>}
      {needUnit && (
        <div className="mt-2 rounded-lg bg-amber-50 px-3 py-2.5 text-xs text-amber-800">
          {l.problem === "unit" ? <>หน่วยไม่ตรงกัน SAP เป็น “{l.sapUnit || "ว่าง"}” E-MET เป็น “{l.unit || "ว่าง"}” ระบุครั้งเดียว ระบบจะจำไว้</> : <>แปลงเป็น “{l.sapUnit}” แล้วไม่ลงตัว ให้ตรวจการแปลงหน่วย หรือแก้จำนวนในใบ</>}
          <div className="mt-2 flex flex-wrap items-center gap-2 font-semibold text-slate-700">
            <span>1 {l.sapUnit || "(ไม่ระบุ)"} ใน SAP =</span>
            <input type="number" min={0} step="any" inputMode="decimal" aria-label={`จำนวน ${l.unit} ต่อ 1 ${l.sapUnit} ของ ${l.name}`} className={inputClass.replace("w-full ", "") + " w-24 bg-white py-1.5 text-center"} value={factor} onChange={(e) => setFactor(e.target.value)} />
            <span>{l.unit || "(ไม่ระบุ)"}</span>
            <Button size="sm" disabled={busy || !(Number(factor) > 0)} onClick={saveUnit}>บันทึกหน่วย</Button>
          </div>
          {Number(factor) === 1 && <label className="mt-2 flex cursor-pointer items-start gap-2 text-slate-600"><input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0" checked={allItems} onChange={(e) => setAllItems(e.target.checked)} />“{l.sapUnit}” กับ “{l.unit}” คือหน่วยเดียวกันสำหรับพัสดุทุกรายการ</label>}
        </div>
      )}
    </div>
  );
}

/** ตั้งค่าส่งร่าง PR เข้า SAP (Admin) */
export function SapPurchaseSettingsModal({ settings, onClose, onSaved }: { settings: SapPurchaseSettings | null; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [form, setForm] = useState<SapPurchaseSettings>({
    enabled: settings?.enabled ?? false, company: settings?.company ?? "", seriesPrefix: settings?.seriesPrefix ?? "",
    requester: settings?.requester ?? "", useDimensions: settings?.useDimensions ?? true,
  });
  const [busy, setBusy] = useState(false);
  const set = (change: Partial<SapPurchaseSettings>) => setForm((f) => ({ ...f, ...change }));
  const save = async () => {
    setBusy(true);
    try { await sapPurchasesApi.saveSettings(form); toast.push({ type: "success", msg: "บันทึกแล้ว" }); onSaved(); }
    catch (e: any) { toast.push({ type: "error", msg: e.message }); setBusy(false); }
  };
  return (
    <Modal open onClose={onClose} title="ตั้งค่าส่งร่าง PR เข้า SAP" width="max-w-xl">
      <div className="flex flex-col gap-4">
        <label className="flex cursor-pointer items-center gap-2.5 text-sm font-semibold text-slate-700"><input type="checkbox" className="h-4 w-4" checked={form.enabled} onChange={(e) => set({ enabled: e.target.checked })} />เปิดส่งร่าง PR เข้า SAP</label>
        <Field label="Database Name ของบริษัทใน SAP"><input className={inputClass} value={form.company} onChange={(e) => set({ company: e.target.value.trim() })} /></Field>
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-800">การส่งสร้าง Purchase Request จริงในบริษัทที่ระบุ ให้ใช้บริษัททดสอบจนกว่าจะตรวจครบ และเครื่อง Windows ต้องใช้ตัวเชื่อมต่อรุ่น 1.6 ขึ้นไปที่รัน setup-posting ของบริษัทเดียวกันแล้ว</div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="ผู้ขอ (รหัสผู้ใช้ SAP)"><input className={inputClass} maxLength={25} value={form.requester} onChange={(e) => set({ requester: e.target.value.trim() })} placeholder="ว่าง = ผู้ใช้ที่ใช้ส่ง" /></Field>
          <Field label="คำขึ้นต้น Series ของ PR"><input className={inputClass} maxLength={8} value={form.seriesPrefix} onChange={(e) => set({ seriesPrefix: e.target.value.trim() })} placeholder="ว่าง = ค่าตั้งต้นของ SAP" /></Field>
        </div>
        <label className="flex cursor-pointer items-start gap-2.5 text-sm text-slate-700"><input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0" checked={form.useDimensions} onChange={(e) => set({ useDimensions: e.target.checked })} />
          <span>ลง Department และ Business Type<span className="block text-xs text-slate-500">ใช้ 5 และ 2 ตัวแรกของชื่อหน่วยงาน เหมือนตอนส่งใบเบิก ชื่อที่ไม่ได้ขึ้นต้นด้วยรหัสจะไม่ลงช่องนี้</span></span></label>
        <div className="flex justify-end gap-2"><Button variant="outline" onClick={onClose} disabled={busy}>ยกเลิก</Button><Button onClick={save} disabled={busy || (form.enabled && !form.company)}>บันทึก</Button></div>
      </div>
    </Modal>
  );
}
