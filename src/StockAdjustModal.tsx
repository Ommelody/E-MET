import { useEffect, useRef, useState } from "react";
import { ArrowRight, Info, Loader2, Save, ScanLine, Search } from "lucide-react";
import { reasonsFor } from "../server/lib/adjustReasons";
import { inventoryApi, stockAdjustApi } from "./lib/api";
import { fmtBaht, fmtNumber } from "./lib/format";
import { notifyStockChanged, useStockAdjustRequest } from "./lib/stockEvents";
import QRScanner from "./screens/QRScanner";
import { Button, Field, inputClass, Modal, useToast } from "./ui";

type Mode = "out" | "in" | "set";
interface Item { id: string; code: string; name: string; unit: string; quantity: number; unitPrice: number; location: string; active: boolean }

const MODES: { id: Mode; label: string; field: string }[] = [
  { id: "out", label: "ลดยอด", field: "จำนวนที่ลด *" },
  { id: "in", label: "เพิ่มยอด", field: "จำนวนที่เพิ่ม *" },
  { id: "set", label: "ตั้งยอดใหม่", field: "ยอดที่ถูกต้อง *" },
];

/** ฟอร์มปรับยอดชุดเดียวของทั้งระบบ — เปิดจากเมนูใดก็ได้ด้วย openStockAdjust() */
export default function StockAdjustModal() {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [via, setVia] = useState("");
  const [item, setItem] = useState<Item | null>(null);
  const [loading, setLoading] = useState(false);
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<any[] | null>(null);
  const [scan, setScan] = useState(false);
  const [mode, setMode] = useState<Mode>("out");
  const [qty, setQty] = useState("");
  const [reason, setReason] = useState("");
  const [detail, setDetail] = useState("");
  const [refNo, setRefNo] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const loadId = useRef(0);

  const pick = async (id: string) => {
    const n = ++loadId.current;
    setLoading(true);
    try {
      const it = await inventoryApi.get(id); // ยอดล่าสุดเสมอ ไม่ใช้ยอดที่ค้างบนหน้าจอ
      if (n === loadId.current) setItem(it);
    } catch (e: any) {
      if (n === loadId.current) setError(e.message);
    } finally {
      if (n === loadId.current) setLoading(false);
    }
  };

  useStockAdjustRequest((r) => {
    loadId.current++;
    setVia(r.via); setItem(null); setLoading(false); setQuery(""); setHits(null);
    setMode("out"); setQty(""); setReason(""); setDetail(""); setRefNo(""); setError("");
    setOpen(true);
    if (r.itemId) pick(r.itemId);
  });

  useEffect(() => {
    const q = query.trim();
    if (!open || item || !q) { setHits(null); return; }
    let alive = true;
    const t = setTimeout(() => {
      inventoryApi.search(q).then((r) => { if (alive) { setHits(r); setError(""); } }).catch((e) => alive && setError(e.message));
    }, 300);
    return () => { alive = false; clearTimeout(t); };
  }, [query, open, item]);

  const n = /^\d+$/.test(qty.trim()) ? Number(qty) : null;
  const next = !item || n == null ? null : mode === "set" ? n : mode === "in" ? item.quantity + n : item.quantity - n;
  const diff = item && next != null ? next - item.quantity : 0;
  // ยังไม่กรอกจำนวน: แสดงเหตุผลตามทางเลือกเพิ่ม/ลด
  const reasons = mode === "set" && !diff ? [...new Set([...reasonsFor(-1), ...reasonsFor(1)])] : reasonsFor(diff || (mode === "in" ? 1 : -1));
  const chosen = reasons.find((r) => r.label === reason);
  const problem = n == null ? (qty.trim() ? "จำนวนต้องเป็นจำนวนเต็มตั้งแต่ 0 ขึ้นไป" : "") : next! < 0 ? `ลดได้ไม่เกินยอดคงเหลือ ${fmtNumber(item!.quantity)}` : "";
  const ready = !!item && diff !== 0 && !problem && !!chosen && (!chosen.needDetail || !!detail.trim());

  const save = async () => {
    if (!item || !ready || saving) return;
    setSaving(true); setError("");
    try {
      await stockAdjustApi.save({
        itemId: item.id, expectedQuantity: item.quantity, newQuantity: next!, reason, detail: detail.trim(), referenceNo: refNo.trim(), via,
      });
      toast.push({ type: "success", msg: `ปรับยอด ${item.name} เป็น ${fmtNumber(next)} ${item.unit} แล้ว` });
      setOpen(false);
      notifyStockChanged();
    } catch (e: any) {
      setError(e.message);
      pick(item.id); // แสดงยอดล่าสุดให้ตรวจก่อนลองใหม่
    } finally { setSaving(false); }
  };

  const onScan = async (code: string) => {
    setScan(false);
    const key = code.trim().toLowerCase();
    try {
      const hit = (await inventoryApi.search(code.trim())).find((h) => String(h.code).toLowerCase() === key);
      if (hit) pick(hit.id); else setError(`ไม่พบวัสดุรหัส ${code}`);
    } catch (e: any) { setError(e.message); }
  };

  return (
    <>
      <Modal open={open} onClose={() => !saving && setOpen(false)} title="ปรับปรุงสต๊อก" width="max-w-lg">
        {!item ? (
          <div>
            {loading ? <div className="flex items-center justify-center gap-2 py-8 text-sm text-slate-400"><Loader2 className="h-4 w-4 animate-spin" />กำลังโหลดยอดล่าสุด…</div> : (
              <>
                <div className="flex gap-2">
                  <div className="relative min-w-0 flex-1">
                    <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                    <input autoFocus className={inputClass + " pl-9"} placeholder="ค้นหารหัสหรือชื่อวัสดุที่จะปรับ" aria-label="ค้นหาวัสดุที่จะปรับ" value={query} onChange={(e) => setQuery(e.target.value)} />
                  </div>
                  <Button variant="outline" className="shrink-0" onClick={() => setScan(true)}><ScanLine className="h-4 w-4" />สแกน</Button>
                </div>
                <div className="mt-3 divide-y divide-slate-100">
                  {hits?.map((h) => (
                    <button key={h.id} onClick={() => pick(h.id)} className="flex w-full cursor-pointer items-center justify-between gap-3 border-none bg-transparent px-2 py-2.5 text-left hover:bg-brand-50">
                      <span className="min-w-0"><span className="block text-sm font-medium text-slate-700">{h.name}</span><span className="block font-mono text-[11px] text-slate-400">{h.code}{h.active ? "" : " · Inactive"}</span></span>
                      <span className="shrink-0 text-sm font-bold text-slate-700">{fmtNumber(h.quantity)} <span className="text-xs font-normal text-slate-400">{h.unit}</span></span>
                    </button>
                  ))}
                  {hits?.length === 0 && <div className="py-6 text-center text-sm text-slate-400">ไม่พบวัสดุ</div>}
                </div>
              </>
            )}
            {error && <p role="alert" className="m-0 mt-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-[13px] text-rose-700">{error}</p>}
          </div>
        ) : (
          <form onSubmit={(e) => { e.preventDefault(); save(); }} className="flex flex-col gap-4">
            <div className="flex items-start justify-between gap-3 rounded-xl bg-slate-50 p-3.5">
              <div className="min-w-0">
                <div className="text-sm font-semibold leading-snug text-slate-800">{item.name}</div>
                <div className="font-mono text-[11px] text-slate-400">{item.code}{item.location ? ` · ${item.location}` : ""}{item.active ? "" : " · Inactive"}</div>
              </div>
              <div className="shrink-0 text-right">
                <div className="text-[11px] text-slate-400">คงเหลือตอนนี้</div>
                <div className="text-lg font-bold leading-tight text-slate-800">{fmtNumber(item.quantity)} <span className="text-xs font-normal text-slate-400">{item.unit}</span></div>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-1 rounded-xl bg-slate-100 p-1" role="group" aria-label="วิธีปรับยอด">
              {MODES.map((m) => (
                <button type="button" key={m.id} aria-pressed={mode === m.id} onClick={() => setMode(m.id)}
                  className={`cursor-pointer rounded-lg border-none px-2 py-2 text-sm font-semibold transition ${mode === m.id ? "bg-white text-brand-800 shadow-sm" : "bg-transparent text-slate-500 hover:text-slate-700"}`}>{m.label}</button>
              ))}
            </div>

            <div>
              <Field label={MODES.find((m) => m.id === mode)!.field}>
                <input autoFocus inputMode="numeric" className={inputClass} value={qty} onChange={(e) => setQty(e.target.value)} placeholder={`หน่วย: ${item.unit || "-"}`} />
              </Field>
              {problem ? <p className="m-0 mt-1.5 text-xs text-rose-600">{problem}</p> : diff !== 0 && (
                <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-slate-600">
                  <span>{fmtNumber(item.quantity)}</span><ArrowRight className="h-4 w-4 text-slate-400" /><b className="text-slate-800">{fmtNumber(next)} {item.unit}</b>
                  <b className={diff > 0 ? "text-emerald-600" : "text-rose-600"}>({diff > 0 ? "+" : ""}{fmtNumber(diff)})</b>
                  <span className="text-xs text-slate-400">มูลค่า {fmtBaht(diff * (item.unitPrice || 0))} บาท</span>
                </div>
              )}
              {!problem && n != null && diff === 0 && <p className="m-0 mt-1.5 text-xs text-slate-500">ยอดไม่เปลี่ยนแปลง</p>}
            </div>

            <Field label="เหตุผล *">
              <select className={inputClass} value={chosen ? reason : ""} onChange={(e) => setReason(e.target.value)}>
                <option value="">เลือกเหตุผล</option>
                {reasons.map((r) => <option key={r.label} value={r.label}>{r.label}</option>)}
              </select>
            </Field>
            <Field label={chosen?.needDetail ? "รายละเอียด *" : "รายละเอียด (ถ้ามี)"}>
              <textarea rows={2} maxLength={300} className={inputClass + " resize-y"} value={detail} onChange={(e) => setDetail(e.target.value)} placeholder="เช่น กล่องเปียกน้ำ พบตอนตรวจชั้น A2" />
            </Field>
            <Field label="เลขที่เอกสารอ้างอิง (ถ้ามี)">
              <input maxLength={50} className={inputClass} value={refNo} onChange={(e) => setRefNo(e.target.value)} />
            </Field>

            <p className="m-0 flex items-start gap-2 text-xs text-slate-500"><Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />ยอดที่ปรับไม่ถูกส่งเข้า SAP ถ้ายอดใน SAP ต้องเปลี่ยนด้วย ให้บันทึกใน SAP เอง</p>
            {error && <p role="alert" className="m-0 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-[13px] text-rose-700">{error}</p>}
            <div className="grid grid-cols-2 gap-2 sm:flex sm:justify-end">
              <Button type="button" variant="outline" onClick={() => setOpen(false)} disabled={saving}>ยกเลิก</Button>
              <Button type="submit" disabled={!ready || saving || loading}>{saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}บันทึก</Button>
            </div>
          </form>
        )}
      </Modal>
      {scan && <QRScanner onFound={onScan} onClose={() => setScan(false)} />}
    </>
  );
}
