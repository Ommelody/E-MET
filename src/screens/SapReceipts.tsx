import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, CheckCircle2, Info, PackageCheck, Plug, RefreshCw, RotateCcw, Settings2, Undo2 } from "lucide-react";
import { sapReceiptsApi, type SapReceiptLine, type SapReceipts as SapReceiptsData, type SapReceiptSettings } from "../lib/api";
import { fmtDate, fmtDateTime, fmtNumber, todayISO } from "../lib/format";
import { Badge, Button, Card, EmptyState, Field, inputClass, Modal, Spinner, useToast, usePaging, Pager } from "../ui";
import { confirmDialog } from "../lib/dialog";
import type { User } from "../types";

type View = "ready" | "check" | "revised" | "history";
const VIEW_LABEL: Record<View, string> = { ready: "พร้อมรับ", check: "ต้องตรวจก่อน", revised: "ยกเลิก/คืนใน SAP", history: "จัดการแล้ว" };
const viewOf = (l: SapReceiptLine): View => (l.status === "received" ? "revised" : l.problem ? "check" : "ready");
/** เกินเวลานี้ถือว่าไม่ได้ดึงตามรอบ (ปกติทุก 30 นาที) */
const STALE_MS = 2 * 3600_000;
/** แบ่งหน้าตามใบรับ เพราะหนึ่งใบมีได้หลายรายการ */
const DOCS_PER_PAGE = 10;

const signed = (n: number) => (n > 0 ? "+" : "") + fmtNumber(n);
/** จัดกลุ่มตามใบรับ โดยคงลำดับเดิม */
function byDocument(lines: SapReceiptLine[]) {
  const docs = new Map<number, SapReceiptLine[]>();
  lines.forEach((l) => docs.set(l.docEntry, [...(docs.get(l.docEntry) ?? []), l]));
  return [...docs.values()];
}

/** ใบรับสินค้าจาก SAP: รอเจ้าหน้าที่ยืนยันก่อนบวกสต๊อก หรือรับอัตโนมัติเมื่อเปิดสวิตช์ */
export default function SapReceipts({ user }: { user: User }) {
  const toast = useToast();
  const canSet = user.role === "Admin" || user.role === "Manager";
  const [data, setData] = useState<SapReceiptsData | null>(null);
  const [history, setHistory] = useState<SapReceiptLine[] | null>(null);
  const [error, setError] = useState("");
  const [view, setView] = useState<View>("ready");
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState<{ enabled: boolean; startDate: string } | null>(null);
  const [skipping, setSkipping] = useState<SapReceiptLine | null>(null);
  const [reason, setReason] = useState("");
  const [unitLine, setUnitLine] = useState<SapReceiptLine | null>(null);
  const [factor, setFactor] = useState("");
  const [allItems, setAllItems] = useState(false);

  const load = async () => {
    setError("");
    try {
      setData(await sapReceiptsApi.get());
      setPicked(new Set());
      setHistory(null);
    } catch (e: any) { setError(e.message); }
  };
  useEffect(() => { load(); }, []);
  useEffect(() => {
    if (view === "history" && !history) sapReceiptsApi.history().then((r) => setHistory(r.lines)).catch((e) => setError(e.message));
  }, [view, history]);

  /** ทำงานกับเซิร์ฟเวอร์ แล้วโหลดรายการและตัวเลขบนเมนูใหม่ */
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
      await load();
      window.dispatchEvent(new Event("emet:badges-refresh"));
    } catch (e: any) { toast.push({ type: "error", msg: e.message }); } finally { setBusy(false); }
  };

  const groups = useMemo(() => {
    const g: Record<Exclude<View, "history">, SapReceiptLine[]> = { ready: [], check: [], revised: [] };
    data?.lines.forEach((l) => g[viewOf(l) as keyof typeof g].push(l));
    return g;
  }, [data]);

  const lines = view === "history" ? history ?? [] : groups[view];
  const documents = byDocument(lines);
  const pg = usePaging(documents.length, view, DOCS_PER_PAGE);

  if (error && !data) return <Card><EmptyState icon={<AlertTriangle className="h-6 w-6" />} title="โหลดข้อมูลไม่สำเร็จ" hint={error} /></Card>;
  if (!data) return <Card><Spinner label="กำลังโหลด…" /></Card>;

  const { settings, lastSync } = data;
  const selectable = view === "ready" || view === "revised" ? lines.filter((l) => !l.problem) : [];
  const chosen = selectable.filter((l) => picked.has(l.id));
  const stale = !!lastSync && Date.now() - new Date(lastSync.at).getTime() > STALE_MS;

  const saveSettings = (next: Pick<SapReceiptSettings, "enabled" | "startDate" | "auto">) => run(async () => {
    await sapReceiptsApi.saveSettings(next);
    setForm(null);
    toast.push({ type: "success", msg: "บันทึกแล้ว มีผลในรอบดึงถัดไป" });
  });
  const toggleAuto = async () => {
    if (!settings) return;
    if (!settings.auto && !(await confirmDialog(
      `เปิดรับอัตโนมัติ?\n\nใบรับที่รหัสและหน่วยตรงกันจะบวกเข้าสต๊อกเองในรอบดึงถัดไป โดยไม่รอเจ้าหน้าที่ตรวจ${groups.ready.length ? `\nรวมถึง ${groups.ready.length} รายการที่รอรับอยู่ตอนนี้` : ""}\n\nรายการที่ต้องตรวจ และใบที่ยกเลิกหรือคืนใน SAP ยังต้องกดยืนยันเอง`, { ok: "เปิดใช้" }))) return;
    saveSettings({ ...settings, auto: !settings.auto });
  };
  const confirmChosen = async () => {
    const what = view === "ready" ? "รับเข้าสต๊อก" : "ปรับยอดตาม SAP";
    if (!(await confirmDialog(`${what} ${chosen.length} รายการ?`, { ok: what }))) return;
    run(async () => {
      const r = await sapReceiptsApi.confirm(chosen.map((l) => ({ id: l.id, net: l.net, change: l.change! })));
      if (r.received) toast.push({ type: "success", msg: `${what}แล้ว ${r.received} รายการ` });
      if (r.insufficient) toast.push({ type: "error", msg: `${r.insufficient} รายการลดยอดไม่ได้ เพราะของในคลังเหลือไม่พอ` });
      if (r.changed) toast.push({ type: "info", msg: `${r.changed} รายการมีการเปลี่ยนแปลงระหว่างนี้ กรุณาตรวจอีกครั้ง` });
    });
  };
  const toggle = (ls: SapReceiptLine[], on: boolean) => setPicked((cur) => {
    const next = new Set(cur);
    ls.forEach((l) => (on ? next.add(l.id) : next.delete(l.id)));
    return next;
  });
  const openUnit = (l: SapReceiptLine) => { setUnitLine(l); setFactor(l.factor ? String(l.factor) : ""); setAllItems(false); };
  const openSkip = (l: SapReceiptLine) => { setSkipping(l); setReason(""); };

  const settingsModal = (
    <Modal open={!!form} onClose={() => setForm(null)} title="ตั้งค่าดึงใบรับสินค้าจาก SAP">
      {form && (
        <div className="flex flex-col gap-4">
          <label className="flex cursor-pointer items-center gap-2.5 text-sm font-semibold text-slate-700">
            <input type="checkbox" className="h-4 w-4" checked={form.enabled} onChange={(e) => setForm({ ...form, enabled: e.target.checked })} />ดึงใบรับสินค้าจาก SAP
          </label>
          <Field label="เริ่มจากใบรับวันที่ (วันที่เอกสารใน SAP)">
            <input type="date" className={inputClass} value={form.startDate} onChange={(e) => setForm({ ...form, startDate: e.target.value })} />
          </Field>
          <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-800">
            เลือกวันถัดจากวันที่นับสต๊อกตั้งต้น ใบรับก่อนวันนี้ถือว่าอยู่ในยอดคงเหลือแล้ว ถ้าเลือกวันย้อนไปก่อนวันนับ ของจะถูกบวกซ้ำ
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setForm(null)}>ยกเลิก</Button>
            <Button disabled={busy || !form.startDate} onClick={() => saveSettings({ ...form, auto: form.enabled && !!settings?.auto })}>บันทึก</Button>
          </div>
        </div>
      )}
    </Modal>
  );
  const openSettings = () => setForm({ enabled: settings ? settings.enabled : true, startDate: settings?.startDate || todayISO() });

  if (!settings?.enabled && !data.lines.length) return (
    <Card className="pb-8">
      <EmptyState icon={<Plug className="h-6 w-6" />} title="ยังไม่ได้เปิดดึงใบรับสินค้าจาก SAP"
        hint={canSet ? "เลือกวันที่เริ่ม แล้วใบรับจาก SAP จะเข้ามารอยืนยันที่นี่" : "กรุณาติดต่อผู้ดูแลระบบหรือหัวหน้างานให้เปิดใช้"} />
      {canSet && <div className="-mt-8 flex justify-center"><Button onClick={openSettings}><Settings2 className="h-4 w-4" />ตั้งค่าและเปิดใช้</Button></div>}
      {settingsModal}
    </Card>
  );

  const lineRow = (l: SapReceiptLine) => {
    const canPick = selectable.includes(l);
    const unit = l.emetUnit || "";
    const converted = l.factor != null && l.factor !== 1;
    return (
      <div key={l.id} className="flex items-start gap-3 px-4 py-3">
        {canPick && <input type="checkbox" className="mt-1 h-4 w-4 shrink-0 cursor-pointer" aria-label={`เลือก ${l.itemName}`} checked={picked.has(l.id)} onChange={(e) => toggle([l], e.target.checked)} />}
        <div className="flex min-w-0 flex-1 flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0">
            <div className="text-sm font-semibold leading-snug text-slate-700">{l.emetName || l.itemName}</div>
            <div className="font-mono text-[11px] text-indigo-600">{l.itemCode}</div>
            <div className="mt-0.5 text-xs text-slate-500">
              SAP รับ {fmtNumber(l.sapQuantity)} {l.sapUnit}
              {l.returnedQuantity > 0 && <span className="text-rose-600"> · คืนแล้ว {fmtNumber(l.returnedQuantity)}</span>}
              {l.canceled && <span className="text-rose-600"> · ใบนี้ถูกยกเลิก</span>}
              {converted && <> · 1 {l.sapUnit} = {fmtNumber(l.factor)} {unit}</>}
            </div>
            {view === "revised" && <div className="mt-0.5 text-xs text-slate-500">รับเข้าสต๊อกไปแล้ว {fmtNumber(l.receivedQuantity)} {unit}</div>}
            {view === "history" && (
              <div className="mt-0.5 text-xs text-slate-500">
                {l.status === "skipped" ? "ไม่รับ" : "รับแล้ว"}โดย {l.handledBy} เมื่อ {fmtDateTime(l.handledAt)}{l.note && ` · ${l.note}`}
              </div>
            )}
            {l.problem === "noItem" && <div className="mt-1 text-xs text-amber-700">ไม่พบรหัสนี้ใน E-MET ให้นำเข้าที่เมนูพัสดุจาก SAP หรือเพิ่มด้วยรหัสเดียวกันที่เมนูคลังพัสดุ แล้วกดโหลดใหม่</div>}
            {l.problem === "unit" && <div className="mt-1 text-xs text-amber-700">หน่วยไม่ตรงกัน SAP เป็น “{l.sapUnit || "ว่าง"}” E-MET เป็น “{unit || "ว่าง"}”</div>}
            {l.problem === "fraction" && <div className="mt-1 text-xs text-amber-700">แปลงเป็น “{unit}” แล้วไม่เป็นจำนวนเต็ม ให้ตรวจการแปลงหน่วย</div>}
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-2 sm:justify-end">
            {canPick && (
              <div className="mr-1 sm:text-right">
                <div className={`text-sm font-bold ${l.change! >= 0 ? "text-emerald-600" : "text-rose-600"}`}>{signed(l.change!)} {unit}</div>
                <div className="text-[11px] text-slate-400">คงเหลือ {fmtNumber(l.emetQuantity)} → {fmtNumber((l.emetQuantity ?? 0) + l.change!)}</div>
              </div>
            )}
            {view === "history" && (l.status === "skipped"
              ? <Button size="sm" variant="outline" disabled={busy} onClick={() => run(async () => { await sapReceiptsApi.restore(l.id); toast.push({ type: "success", msg: "นำกลับมารอยืนยันแล้ว" }); })}><RotateCcw className="h-3.5 w-3.5" />นำกลับ</Button>
              : <span className="text-sm font-bold text-slate-700">{fmtNumber(l.receivedQuantity)}</span>)}
            {l.status === "pending" && (l.problem === "unit" || l.problem === "fraction" || converted) &&
              <Button size="sm" variant={l.problem ? "primary" : "outline"} disabled={busy} onClick={() => openUnit(l)}>{l.problem === "unit" ? "กำหนดหน่วย" : "แก้หน่วย"}</Button>}
            {view !== "history" && <Button size="sm" variant="outline" disabled={busy} onClick={() => openSkip(l)}>{view === "revised" ? "ไม่ปรับยอด" : "ไม่รับ"}</Button>}
          </div>
        </div>
      </div>
    );
  };

  return (
    <div>
      <Card className="mb-4 flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className={`flex min-w-0 items-start gap-2 text-xs ${stale || !settings?.enabled ? "text-amber-800" : "text-slate-600"}`}>
          {stale || !settings?.enabled ? <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /> : <Info className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />}
          <div className="min-w-0">
            {!settings?.enabled ? <div>หยุดดึงใบรับใหม่อยู่ รายการที่ค้างด้านล่างยังจัดการต่อได้</div> : (
              <div>ใบรับตั้งแต่ <b>{fmtDate(settings.startDate)}</b> · {lastSync
                ? <>ดึงล่าสุด <b>{fmtDateTime(lastSync.at)}</b> · คลัง <b>{lastSync.warehouse}</b> · ฐาน <b className="break-all">{lastSync.company}</b></>
                : "ยังไม่ได้รับข้อมูลจากเครื่อง Windows (ต้องใช้โปรแกรมตัวกลางรุ่น 1.3 ขึ้นไป)"}
              {stale && <b> · เกิน 2 ชั่วโมงแล้ว ตรวจสอบโปรแกรมตัวกลาง</b>}</div>
            )}
            <div className="mt-1 opacity-80">ใบที่ดึงจาก SAP แล้วไม่ต้องกรอกเองซ้ำ ถ้ากรอกไปแล้วให้กด “ไม่รับ”</div>
          </div>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {settings?.enabled && (
            <button role="switch" aria-checked={settings.auto} disabled={!canSet || busy} onClick={toggleAuto}
              title={canSet ? undefined : "เฉพาะ Admin หรือ Manager เปลี่ยนได้"}
              className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 disabled:cursor-not-allowed disabled:opacity-70">
              <span className={`relative h-5 w-9 rounded-full transition ${settings.auto ? "bg-emerald-600" : "bg-slate-300"}`}><span className={`absolute top-0.5 h-4 w-4 rounded-full bg-white transition-all ${settings.auto ? "left-[18px]" : "left-0.5"}`} /></span>
              รับอัตโนมัติ: {settings.auto ? "เปิด" : "ปิด"}
            </button>
          )}
          {canSet && <Button size="sm" variant="outline" onClick={openSettings}><Settings2 className="h-3.5 w-3.5" />ตั้งค่า</Button>}
          <Button size="sm" variant="outline" onClick={() => run(async () => {})} disabled={busy}><RefreshCw className={`h-3.5 w-3.5 ${busy ? "animate-spin" : ""}`} />โหลดใหม่</Button>
        </div>
      </Card>
      {error && <Card className="mb-4 p-4 text-sm text-rose-700">{error}</Card>}

      <div className="mb-3 flex flex-wrap gap-1.5">
        {(Object.keys(VIEW_LABEL) as View[]).map((v) => (
          <button key={v} onClick={() => { setView(v); setPicked(new Set()); }}
            className={`cursor-pointer rounded-full border px-3 py-1 text-xs font-semibold transition ${view === v ? "border-brand bg-brand text-white" : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"}`}>
            {VIEW_LABEL[v]}{v !== "history" && ` (${fmtNumber(groups[v].length)})`}
          </button>
        ))}
      </div>

      {selectable.length > 0 && (
        <Card className="sticky top-0 z-10 mb-3 flex flex-wrap items-center justify-between gap-3 px-4 py-3">
          <label className="flex cursor-pointer items-center gap-2.5 text-sm font-semibold text-slate-700">
            <input type="checkbox" className="h-4 w-4" checked={chosen.length === selectable.length} onChange={(e) => toggle(selectable, e.target.checked)} />เลือกทั้งหมด ({fmtNumber(selectable.length)})
          </label>
          <Button variant={view === "ready" ? "success" : "danger"} onClick={confirmChosen} disabled={busy || !chosen.length}>
            {view === "ready" ? <PackageCheck className="h-4 w-4" /> : <Undo2 className="h-4 w-4" />}{view === "ready" ? "รับเข้าสต๊อก" : "ปรับยอดตาม SAP"}{chosen.length > 0 && ` (${fmtNumber(chosen.length)})`}
          </Button>
        </Card>
      )}

      {view === "history" && !history ? <Card><Spinner /></Card> : !lines.length ? (
        <Card><EmptyState icon={<CheckCircle2 className="h-6 w-6" />} title={view === "history" ? "ยังไม่มีรายการที่จัดการแล้ว" : "ไม่มีรายการค้าง"} /></Card>
      ) : (
        <div className="flex scroll-mt-32 flex-col gap-3 sm:scroll-mt-20">
          {pg.slice(documents).map((doc) => {
            const d = doc[0];
            const inDoc = doc.filter((l) => selectable.includes(l));
            return (
              <Card key={d.docEntry} className="overflow-hidden">
                <div className="flex items-start gap-3 border-b border-slate-100 bg-slate-50/70 px-4 py-3">
                  {inDoc.length > 0 && <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0 cursor-pointer" aria-label={`เลือกทั้งใบ ${d.docNum}`} checked={inDoc.every((l) => picked.has(l.id))} onChange={(e) => toggle(inDoc, e.target.checked)} />}
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2 text-sm font-bold text-slate-800">ใบรับ SAP {d.docNum}{d.canceled && <Badge bg="#ffe4e6" color="#be123c">ยกเลิกแล้ว</Badge>}</div>
                    <div className="text-xs text-slate-500">{fmtDate(d.docDate)}{d.vendorName && ` · ${d.vendorName}`}{d.vendorRef && ` · ใบส่งของ ${d.vendorRef}`}</div>
                  </div>
                </div>
                <div className="divide-y divide-slate-100">{doc.map(lineRow)}</div>
              </Card>
            );
          })}
          <Pager pg={pg} unit="ใบรับ" note={selectable.length > 0 && pg.pages > 1 && "“เลือกทั้งหมด” รวมทุกหน้า"} className="px-1" />
        </div>
      )}

      {settingsModal}

      <Modal open={!!skipping} onClose={() => setSkipping(null)} title={skipping?.status === "received" ? "ปิดเรื่องโดยไม่ปรับยอด" : "ไม่รับรายการนี้"}>
        {skipping && (
          <div className="flex flex-col gap-4">
            <div className="text-sm text-slate-600"><b>{skipping.emetName || skipping.itemName}</b> จากใบรับ SAP {skipping.docNum} สต๊อกจะไม่เปลี่ยน{skipping.status === "pending" && " และนำกลับมาได้จากแท็บจัดการแล้ว"}</div>
            <Field label="เหตุผล"><input autoFocus className={inputClass} value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} placeholder={skipping.status === "received" ? "เช่น ปรับยอดจากการตรวจนับแล้ว" : "เช่น กรอกรับเข้าเองไปแล้ว"} /></Field>
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setSkipping(null)}>ยกเลิก</Button>
              <Button disabled={busy || !reason.trim()} onClick={() => run(async () => { await sapReceiptsApi.skip(skipping.id, reason); setSkipping(null); })}>ยืนยัน</Button>
            </div>
          </div>
        )}
      </Modal>

      <Modal open={!!unitLine} onClose={() => setUnitLine(null)} title="กำหนดหน่วย">
        {unitLine && (
          <div className="flex flex-col gap-4">
            <div className="text-sm text-slate-600"><b>{unitLine.emetName || unitLine.itemName}</b> ระบบจะจำไว้ใช้กับใบรับถัดไปของพัสดุนี้</div>
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-700">
              <span className="shrink-0">1 {unitLine.sapUnit || "(ไม่ระบุ)"} ใน SAP =</span>
              <input autoFocus type="number" min={0} step="any" inputMode="decimal" className={inputClass + " text-center"} value={factor} onChange={(e) => setFactor(e.target.value)} />
              <span className="shrink-0">{unitLine.emetUnit || "(ไม่ระบุ)"}</span>
            </div>
            {Number(factor) > 0 && <div className="text-xs text-slate-500">ใบนี้จะรับเข้า {fmtNumber(unitLine.net * Number(factor))} {unitLine.emetUnit}</div>}
            {Number(factor) === 1 && (
              <label className="flex cursor-pointer items-start gap-2.5 text-xs text-slate-600">
                <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0" checked={allItems} onChange={(e) => setAllItems(e.target.checked)} />
                <span>“{unitLine.sapUnit}” กับ “{unitLine.emetUnit}” คือหน่วยเดียวกันสำหรับพัสดุทุกรายการ</span>
              </label>
            )}
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setUnitLine(null)}>ยกเลิก</Button>
              <Button disabled={busy || !(Number(factor) > 0)} onClick={() => run(async () => { await sapReceiptsApi.setUnit(unitLine.id, Number(factor), allItems && Number(factor) === 1); setUnitLine(null); })}>บันทึก</Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
