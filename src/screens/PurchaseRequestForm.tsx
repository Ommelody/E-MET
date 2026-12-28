import { useEffect, useMemo, useState } from "react";
import { Loader2, Printer, Trash2 } from "lucide-react";
import { authApi, purchaseRequestApi, type PurchaseRequest, type PurchaseRequestInput } from "../lib/api";
import { calcTotals, committeeRoles, KINDS, lineAmount, openDocumentWindow, showDocument, VAT_MODES } from "../lib/purchaseRequest";
import { fmtBaht, fmtNumber } from "../lib/format";
import { Button, Field, inputClass, Modal, useToast } from "../ui";
import { confirmDialog } from "../lib/dialog";

/** ข้อมูลตั้งต้นของฟอร์ม — มี id และ updatedAt เมื่อเป็นการแก้ไขใบเดิม */
export type PurchaseRequestDraft = Omit<PurchaseRequestInput, "items"> & {
  id?: string; updatedAt?: string;
  items: { itemId: string; code: string; name: string; unit: string; monthlyUsage: number; quantity: number; unitPrice: number }[];
};

const smallInput = inputClass + " px-2 py-1.5 text-right";

/** ฟอร์มทำใบเสนอความต้องการซื้อ — ใส่ key ใหม่ทุกครั้งที่เปิด */
export default function PurchaseRequestForm({ draft, nameHints, onClose, onSaved }: {
  draft: PurchaseRequestDraft; nameHints: string[]; onClose: () => void; onSaved: (doc: PurchaseRequest) => void;
}) {
  const toast = useToast();
  const [f, setF] = useState(() => ({ ...draft, committee: [0, 1, 2].map((i) => draft.committee[i] || "") }));
  const [rows, setRows] = useState(() => draft.items.map((i) => ({ ...i, quantity: i.quantity ? String(i.quantity) : "", unitPrice: String(i.unitPrice) })));
  const [departments, setDepartments] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  useEffect(() => { authApi.departments().then((d) => setDepartments(d || [])).catch(() => setDepartments([])); }, []);

  const set = (patch: Partial<typeof f>) => { setDirty(true); setF((cur) => ({ ...cur, ...patch })); };
  const setRow = (id: string, patch: { quantity?: string; unitPrice?: string }) => { setDirty(true); setRows((cur) => cur.map((r) => (r.itemId === id ? { ...r, ...patch } : r))); };
  const amountOf = (r: (typeof rows)[number]) => lineAmount(Number(r.quantity) || 0, Number(r.unitPrice) || 0);
  const totals = useMemo(() => calcTotals(rows.map(amountOf), f.vatMode), [rows, f.vatMode]);
  const roles = committeeRoles(totals.total);
  const noPrice = rows.filter((r) => !(Number(r.unitPrice) > 0)).length;

  const close = async () => {
    if (saving || (dirty && !(await confirmDialog("ปิดโดยไม่บันทึก?\nข้อมูลที่กรอกไว้จะหายไป", { ok: "ปิดโดยไม่บันทึก", cancel: "กรอกต่อ", danger: true })))) return;
    onClose();
  };

  const save = async (print: boolean) => {
    if (!f.department.trim()) return toast.push({ type: "error", msg: "กรุณาระบุหน่วยงานที่เสนอ" });
    if (!f.docDate) return toast.push({ type: "error", msg: "กรุณาระบุวันที่" });
    const bad = rows.find((r) => !/^\d+$/.test(r.quantity) || Number(r.quantity) < 1 || r.unitPrice.trim() === "" || !(Number(r.unitPrice) >= 0));
    if (bad) return toast.push({ type: "error", msg: `กรุณาตรวจจำนวนและราคาของ "${bad.name}"` });
    const w = print ? openDocumentWindow() : null;
    setSaving(true);
    try {
      const body: PurchaseRequestInput = {
        docDate: f.docDate, kind: f.kind, department: f.department, phone: f.phone, budgetRef: f.budgetRef, note: f.note, vatMode: f.vatMode,
        committee: f.committee.slice(0, roles.length),
        items: rows.map((r) => ({ itemId: r.itemId, monthlyUsage: r.monthlyUsage, quantity: Number(r.quantity), unitPrice: Number(r.unitPrice) })),
      };
      const doc = draft.id ? await purchaseRequestApi.update(draft.id, draft.updatedAt!, body) : await purchaseRequestApi.create(body);
      toast.push({ type: "success", msg: draft.id ? `บันทึก ${doc.id} แล้ว` : `ออกใบ ${doc.id} แล้ว` });
      if (w) await showDocument(w, doc);
      else if (print) toast.push({ type: "info", msg: "เบราว์เซอร์บล็อกหน้าต่างพิมพ์ กดพิมพ์ได้จากแท็บใบที่ทำแล้ว" });
      onSaved(doc);
    } catch (e: any) {
      w?.close();
      toast.push({ type: "error", msg: e.message });
      setSaving(false);
    }
  };

  const qtyInput = (r: (typeof rows)[number]) => <input type="number" min={1} step={1} inputMode="numeric" aria-label={`จำนวน ${r.name}`} className={smallInput} value={r.quantity} onChange={(e) => setRow(r.itemId, { quantity: e.target.value })} />;
  const priceInput = (r: (typeof rows)[number]) => <input type="number" min={0} step="0.01" inputMode="decimal" aria-label={`ราคาต่อหน่วย ${r.name}`} className={`${smallInput} ${Number(r.unitPrice) > 0 ? "" : "border-amber-400"}`} value={r.unitPrice} onChange={(e) => setRow(r.itemId, { unitPrice: e.target.value })} />;
  const removeButton = (r: (typeof rows)[number]) => rows.length > 1 && (
    <button type="button" onClick={() => { setDirty(true); setRows((cur) => cur.filter((x) => x.itemId !== r.itemId)); }} title="เอาออกจากใบ" aria-label={`เอา ${r.name} ออกจากใบ`} className="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg border-none bg-transparent text-slate-400 hover:bg-rose-50 hover:text-rose-600"><Trash2 className="h-4 w-4" /></button>
  );

  return (
    <Modal open onClose={close} width="max-w-4xl" title={draft.id ? `แก้ไขใบเสนอความต้องการซื้อ ${draft.id}` : "ทำใบเสนอความต้องการซื้อ"}>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Field label="เรื่อง ขอเสนอความต้องการ"><select className={inputClass} value={f.kind} onChange={(e) => set({ kind: e.target.value as typeof f.kind })}>{KINDS.map((k) => <option key={k.id} value={k.id}>{k.label}</option>)}</select></Field>
        <Field label="วันที่"><input type="date" className={inputClass} value={f.docDate} onChange={(e) => set({ docDate: e.target.value })} /></Field>
        <div className="col-span-2"><Field label="หน่วยงานที่เสนอ"><input className={inputClass} list="pr-departments" maxLength={200} value={f.department} onChange={(e) => set({ department: e.target.value })} /></Field></div>
        <Field label="โทร"><input className={inputClass} maxLength={50} value={f.phone} onChange={(e) => set({ phone: e.target.value })} placeholder="เบอร์หน่วยงาน" /></Field>
        <Field label="ภาษีมูลค่าเพิ่ม"><select className={inputClass} value={f.vatMode} onChange={(e) => set({ vatMode: e.target.value as typeof f.vatMode })}>{VAT_MODES.map((v) => <option key={v.id} value={v.id}>{v.label}</option>)}</select></Field>
        <div className="col-span-2"><Field label="อ้างอิงงบ (ถ้ามี)"><input className={inputClass} maxLength={100} value={f.budgetRef} onChange={(e) => set({ budgetRef: e.target.value })} placeholder="เช่น BR-2026-00001" /></Field></div>
      </div>
      <datalist id="pr-departments">{departments.map((d) => <option key={d} value={d} />)}</datalist>
      <datalist id="pr-names">{nameHints.map((n) => <option key={n} value={n} />)}</datalist>

      <div className="mb-2 mt-5 text-sm font-bold text-slate-700">รายการ ({fmtNumber(rows.length)})</div>
      <div className="flex flex-col gap-2 md:hidden">
        {rows.map((r) => (
          <div key={r.itemId} className="rounded-xl border border-slate-200 p-3">
            <div className="flex items-start justify-between gap-2"><div className="min-w-0"><div className="text-sm font-semibold leading-snug text-slate-700">{r.name}</div><div className="font-mono text-[11px] text-slate-400">{r.code} · ใช้/เดือน {r.monthlyUsage ? fmtNumber(r.monthlyUsage) : "-"}</div></div>{removeButton(r)}</div>
            <div className="mt-2 grid grid-cols-2 gap-2"><Field label={`จำนวน (${r.unit || "หน่วย"})`}>{qtyInput(r)}</Field><Field label="ราคาต่อหน่วย">{priceInput(r)}</Field></div>
            <div className="mt-2 text-right text-xs text-slate-500">รวม <b className="text-sm text-slate-700">{fmtBaht(amountOf(r))}</b></div>
          </div>
        ))}
      </div>
      <div className="hidden overflow-hidden rounded-xl border border-slate-200 md:block">
        <table className="w-full text-sm">
          <thead><tr className="bg-slate-50 text-xs font-semibold text-slate-500"><th className="px-3 py-2 text-left">รายการ</th><th className="px-3 py-2 text-center">ใช้/เดือน</th><th className="w-36 px-3 py-2 text-center">จำนวน</th><th className="w-32 px-3 py-2 text-right">ราคาต่อหน่วย</th><th className="w-32 px-3 py-2 text-right">รวม</th><th className="w-10"></th></tr></thead>
          <tbody className="divide-y divide-slate-100">
            {rows.map((r) => (
              <tr key={r.itemId}>
                <td className="px-3 py-2"><div className="text-slate-700">{r.name}</div><div className="font-mono text-[11px] text-slate-400">{r.code}</div></td>
                <td className="px-3 py-2 text-center text-slate-500">{r.monthlyUsage ? fmtNumber(r.monthlyUsage) : "-"}</td>
                <td className="px-3 py-2"><div className="flex items-center gap-2">{qtyInput(r)}<span className="shrink-0 text-xs text-slate-400">{r.unit}</span></div></td>
                <td className="px-3 py-2">{priceInput(r)}</td>
                <td className="px-3 py-2 text-right text-slate-700">{fmtBaht(amountOf(r))}</td>
                <td className="pr-2">{removeButton(r)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {noPrice > 0 && <p className="mb-0 mt-2 text-xs text-amber-700">มี {fmtNumber(noPrice)} รายการที่ยังไม่มีราคา กรุณาใส่ราคาก่อนพิมพ์</p>}

      <div className="mt-4 grid gap-4 md:grid-cols-[1fr_260px]">
        <Field label={`หมายเหตุ (ชี้แจงเหตุผลที่ต้องการ${KINDS.find((k) => k.id === f.kind)!.label})`}><textarea rows={4} maxLength={1000} className={inputClass} value={f.note} onChange={(e) => set({ note: e.target.value })} /></Field>
        <div className="self-end rounded-xl bg-slate-50 px-4 py-3 text-sm text-slate-600">
          <div className="flex justify-between py-0.5"><span>มูลค่าพัสดุ</span><span>{fmtBaht(totals.subtotal)}</span></div>
          <div className="flex justify-between py-0.5"><span>ภาษีมูลค่าเพิ่ม 7%</span><span>{f.vatMode === "none" ? "-" : fmtBaht(totals.vat)}</span></div>
          <div className="mt-1 flex justify-between border-t border-slate-200 pt-2 font-bold text-slate-800"><span>รวมทั้งสิ้น</span><span>{fmtBaht(totals.total)}</span></div>
        </div>
      </div>

      <div className="mb-1 mt-5 text-sm font-bold text-slate-700">กรรมการตรวจรับ {roles.length} คน</div>
      <p className="mb-2 mt-0 text-xs text-slate-500">วงเงินไม่เกิน 100,000 บาท เสนอ 1 คน เกิน 100,000 บาท เสนอ 3 คน เว้นว่างไว้เขียนมือได้</p>
      <div className="grid gap-3 md:grid-cols-3">
        {roles.map((role, i) => <Field key={i} label={role}><input className={inputClass} list="pr-names" maxLength={100} value={f.committee[i]} onChange={(e) => set({ committee: f.committee.map((c, n) => (n === i ? e.target.value : c)) })} placeholder="ชื่อ-นามสกุล" /></Field>)}
      </div>

      <div className="mt-6 flex flex-wrap justify-end gap-2">
        <Button variant="ghost" onClick={close} disabled={saving}>ยกเลิก</Button>
        <Button variant="outline" onClick={() => save(false)} disabled={saving}>บันทึกอย่างเดียว</Button>
        <Button onClick={() => save(true)} disabled={saving}>{saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Printer className="h-4 w-4" />}บันทึกและพิมพ์</Button>
      </div>
    </Modal>
  );
}
