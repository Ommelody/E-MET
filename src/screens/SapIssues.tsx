import { useEffect, useMemo, useState, type ReactNode } from "react";
import { AlertTriangle, CheckCircle2, ChevronDown, Info, Plug, RefreshCw, RotateCcw, Send, Settings2 } from "lucide-react";
import { reportsApi, sapIssuesApi, type SapIssueDoc, type SapIssueHistory, type SapIssueLine, type SapIssues as SapIssuesData, type SapIssueSettings, type SapIssueWaiting } from "../lib/api";
import { fmtBaht, fmtDate, fmtDateTime, fmtNumber, todayISO } from "../lib/format";
import { Badge, Button, Card, EmptyState, Field, inputClass, Modal, Spinner, useToast, usePaging, Pager } from "../ui";
import type { User } from "../types";

type View = "ready" | "check" | "sending" | "failed" | "history";
const VIEW_LABEL: Record<View, string> = { ready: "พร้อมส่ง", check: "ต้องตรวจก่อน", sending: "กำลังส่ง", failed: "ส่งไม่สำเร็จ", history: "ส่งแล้ว" };
/** หมวดที่ Goods Issue Type ใน SAP ตั้งชื่อแบบ "<หมวด>ใช้ไป" */
const DEFAULT_CATEGORIES = ["วัสดุสำนักงาน", "วัสดุงานบ้านงานครัว", "วัสดุไฟฟ้าและวิทยุ", "วัสดุแบบพิมพ์"];
const REFRESH_MS = 20_000;

const linesOf = (r: SapIssueWaiting) => r.docs.flatMap((d) => d.lines);
const valueOf = (r: SapIssueWaiting) => linesOf(r).reduce((s, l) => s + l.value, 0);
const short = (l: SapIssueLine) => l.sapOnHand != null && l.sapQuantity != null && l.sapOnHand < l.sapQuantity;

/** ส่งใบเบิกเข้า SAP เป็น Goods Issue รายใบ หรือส่งทั้งหมดที่พร้อม */
export default function SapIssues({ user, data, error, reload }: { user: User; data: SapIssuesData | null; error: string; reload: () => Promise<void> }) {
  const toast = useToast();
  const isAdmin = user.role === "Admin";
  const [view, setView] = useState<View>("ready");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [history, setHistory] = useState<SapIssueHistory | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState<SapIssueWaiting[] | null>(null);
  const [marking, setMarking] = useState<SapIssueWaiting | null>(null);
  const [form, setForm] = useState<SapIssueSettings | null>(null);
  const [unitLine, setUnitLine] = useState<SapIssueLine | null>(null);
  const [factor, setFactor] = useState("");
  const [allItems, setAllItems] = useState(false);

  const groups = useMemo(() => {
    const waiting = data?.waiting ?? [], docs = data?.docs ?? [];
    return {
      ready: waiting.filter((r) => linesOf(r).every((l) => !l.problem)),
      check: waiting.filter((r) => linesOf(r).some((l) => l.problem)),
      sending: docs.filter((d) => d.status === "queued" || d.status === "sending"),
      failed: docs.filter((d) => d.status === "failed"),
    };
  }, [data]);

  // ระหว่างรอผลจากเครื่อง Windows ให้หน้าจออัปเดตเอง
  const inFlight = groups.sending.length > 0;
  useEffect(() => {
    if (!inFlight) return;
    const t = setInterval(reload, REFRESH_MS);
    return () => clearInterval(t);
  }, [inFlight]);
  useEffect(() => {
    if (view === "history") sapIssuesApi.history().then(setHistory).catch((e) => toast.push({ type: "error", msg: e.message }));
  }, [view, data]);

  const total = view === "history" ? (history?.docs.length ?? 0) + (history?.manual.length ?? 0) : groups[view].length;
  const pg = usePaging(total, view);

  if (error && !data) return <Card><EmptyState icon={<AlertTriangle className="h-6 w-6" />} title="โหลดข้อมูลไม่สำเร็จ" hint={error} /></Card>;
  if (!data) return <Card><Spinner label="กำลังโหลด…" /></Card>;

  const { settings, connectorStatus } = data;
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try { await fn(); await reload(); }
    catch (e: any) { toast.push({ type: "error", msg: e.message }); }
    finally { setBusy(false); }
  };

  const openSettings = async () => {
    const saved = settings?.groups ?? [];
    const names = await reportsApi.categories().catch(() => [] as string[]);
    const key = (s: string) => s.replace(/\s+/g, "");
    const all = [...saved.map((g) => g.category), ...DEFAULT_CATEGORIES, ...names].filter((c, i, a) => a.findIndex((x) => key(x) === key(c)) === i);
    setForm({
      enabled: settings?.enabled ?? false, company: settings?.company ?? "", startDate: settings?.startDate || todayISO(), seriesPrefix: settings?.seriesPrefix ?? "",
      groups: all.map((category) => saved.find((g) => key(g.category) === key(category)) ?? { category, issueType: `${category}ใช้ไป`, account: "" }),
    });
  };
  const setGroup = (i: number, change: Partial<SapIssueSettings["groups"][number]>) =>
    setForm((f) => f && { ...f, groups: f.groups.map((g, n) => (n === i ? { ...g, ...change } : g)) });

  const settingsModal = (
    <Modal open={!!form} onClose={() => setForm(null)} title="ตั้งค่าส่งใบเบิกเข้า SAP" width="max-w-2xl">
      {form && (
        <div className="flex flex-col gap-4">
          <label className="flex cursor-pointer items-center gap-2.5 text-sm font-semibold text-slate-700">
            <input type="checkbox" className="h-4 w-4" checked={form.enabled} onChange={(e) => setForm({ ...form, enabled: e.target.checked })} />เปิดส่งใบเบิกเข้า SAP
          </label>
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Database Name ของบริษัทใน SAP"><input className={inputClass} value={form.company} onChange={(e) => setForm({ ...form, company: e.target.value.trim() })} /></Field>
            <Field label="ส่งใบที่จ่ายตั้งแต่วันที่"><input type="date" className={inputClass} value={form.startDate} onChange={(e) => setForm({ ...form, startDate: e.target.value })} /></Field>
            <Field label="คำขึ้นต้น Series (เช่น GI)"><input className={inputClass} value={form.seriesPrefix} maxLength={8} onChange={(e) => setForm({ ...form, seriesPrefix: e.target.value.trim() })} /></Field>
          </div>
          <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-800">
            การส่งตัดสต๊อกจริงในบริษัทที่ระบุ ให้ใช้บริษัททดสอบจนกว่าจะตรวจครบ และเลือกวันถัดจากวันสุดท้ายที่บันทึกด้วยไฟล์ Excel ไปแล้ว ไม่งั้นจะถูกตัดซ้ำ
          </div>
          <div>
            <div className="mb-1.5 text-xs font-semibold text-slate-600">ค่าที่ลงในเอกสารของแต่ละหมวด</div>
            <div className="flex flex-col gap-3">
              {form.groups.map((g, i) => (
                <div key={g.category} className="grid gap-2 rounded-xl border border-slate-200 p-3 sm:grid-cols-[1fr_1.3fr_1fr] sm:items-end">
                  <div className="self-center text-sm font-semibold text-slate-700">{g.category}</div>
                  <Field label="Goods Issue Type"><input className={inputClass} value={g.issueType} onChange={(e) => setGroup(i, { issueType: e.target.value })} /></Field>
                  <Field label="บัญชี Inventory Offset"><input className={inputClass} inputMode="numeric" value={g.account} onChange={(e) => setGroup(i, { account: e.target.value.trim() })} /></Field>
                </div>
              ))}
            </div>
            <div className="mt-2 text-xs text-slate-400">หมวดที่เว้นบัญชีว่างจะยังส่งไม่ได้ ส่วน Department และ Business Type ใช้ 5 และ 2 ตัวแรกของชื่อหน่วยงาน เหมือนไฟล์ Excel</div>
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setForm(null)}>ยกเลิก</Button>
            <Button disabled={busy || !form.startDate || (form.enabled && !form.company)} onClick={() => run(async () => { await sapIssuesApi.saveSettings(form); setForm(null); toast.push({ type: "success", msg: "บันทึกแล้ว" }); })}>บันทึก</Button>
          </div>
        </div>
      )}
    </Modal>
  );

  if (!settings) return (
    <Card className="pb-8">
      <EmptyState icon={<Plug className="h-6 w-6" />} title="ยังไม่ได้ตั้งค่าส่งใบเบิกเข้า SAP"
        hint={isAdmin ? "กรอกบริษัทปลายทาง วันที่เริ่ม และบัญชีของแต่ละหมวด แล้วใบเบิกที่จ่ายแล้วจะแสดงที่นี่" : "กรุณาติดต่อผู้ดูแลระบบให้ตั้งค่า ระหว่างนี้ใช้ไฟล์ Excel ได้ตามเดิม"} />
      {isAdmin && <div className="-mt-8 flex justify-center"><Button onClick={openSettings}><Settings2 className="h-4 w-4" />ตั้งค่า</Button></div>}
      {settingsModal}
    </Card>
  );

  const canSend = settings.enabled && !busy;
  const chosen = groups.ready.filter((r) => picked.has(r.requisitionId));
  const toggle = (set: Set<string>, id: string, on: boolean) => { const next = new Set(set); if (on) next.add(id); else next.delete(id); return next; };
  const send = (list: SapIssueWaiting[]) => run(async () => {
    const r = await sapIssuesApi.send(list.map((x) => ({ id: x.requisitionId, sig: x.sig })));
    setConfirming(null);
    setPicked(new Set());
    if (r.requisitions) toast.push({ type: "success", msg: `ส่งแล้ว ${fmtNumber(r.requisitions)} ใบเบิก รอผลจาก SAP` });
    if (r.changed) toast.push({ type: "info", msg: `${fmtNumber(r.changed)} ใบมีการเปลี่ยนแปลงระหว่างนี้ กรุณาตรวจอีกครั้ง` });
  });

  const lineRow = (l: SapIssueLine) => (
    <div key={l.code} className="flex flex-col gap-1 px-4 py-2.5 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
      <div className="min-w-0">
        <div className="text-sm leading-snug text-slate-700">{l.name}</div>
        <div className="font-mono text-[11px] text-indigo-600">{l.code}</div>
        {l.problem === "noItem" && <div className="mt-1 text-xs text-amber-700">ไม่พบรหัสนี้ใน SAP</div>}
        {l.problem === "unit" && <div className="mt-1 text-xs text-amber-700">หน่วยไม่ตรงกัน SAP เป็น “{l.sapUnit || "ว่าง"}” E-MET เป็น “{l.unit || "ว่าง"}”</div>}
        {l.problem === "fraction" && <div className="mt-1 text-xs text-amber-700">แปลงเป็น “{l.sapUnit}” แล้วไม่ลงตัว ให้ตรวจการแปลงหน่วย</div>}
        {l.problem === "group" && <div className="mt-1 text-xs text-amber-700">ยังไม่ได้ตั้งบัญชีหรือ Goods Issue Type ของหมวด “{l.category || "ไม่ระบุ"}”</div>}
        {l.problem === "dept" && <div className="mt-1 text-xs text-amber-700">ชื่อหน่วยงานไม่ได้ขึ้นต้นด้วยรหัส Department 5 ตัว</div>}
        {short(l) && <div className="mt-1 text-xs text-amber-700">SAP เหลือ {fmtNumber(l.sapOnHand)} {l.sapUnit} อาจตัดไม่ได้</div>}
      </div>
      <div className="flex shrink-0 items-center gap-2 text-sm font-semibold text-slate-700">
        {fmtNumber(l.quantity)} {l.unit}
        {l.sapQuantity != null && l.sapQuantity !== l.quantity && <span className="text-xs font-normal text-slate-500">= {fmtNumber(l.sapQuantity)} {l.sapUnit}</span>}
        {(l.problem === "unit" || l.problem === "fraction") && <Button size="sm" disabled={busy} onClick={() => { setUnitLine(l); setFactor(""); setAllItems(false); }}>กำหนดหน่วย</Button>}
      </div>
    </div>
  );

  const requisitionCard = (r: SapIssueWaiting) => {
    const id = r.requisitionId, ready = view === "ready", expanded = !ready || open.has(id);
    const warn = linesOf(r).some(short);
    return (
      <Card key={id} className="overflow-hidden">
        <div className="flex items-start gap-3 px-4 py-3">
          {ready && <input type="checkbox" className="mt-1 h-4 w-4 shrink-0 cursor-pointer" aria-label={`เลือก ${id}`} checked={picked.has(id)} onChange={(e) => setPicked(toggle(picked, id, e.target.checked))} />}
          <div className="flex min-w-0 flex-1 flex-col gap-2.5 sm:flex-row sm:items-start sm:justify-between">
            <div className="min-w-0">
              <div className="text-sm font-bold text-slate-800">{id}</div>
              <div className="text-xs text-slate-500">{r.department} · {r.requestorName}</div>
              <div className="mt-0.5 text-xs text-slate-500">
                จ่าย {[...new Set(r.docs.map((d) => fmtDate(d.docDate)))].join(", ")} · {fmtNumber(linesOf(r).length)} รายการ · {fmtBaht(valueOf(r))} บาท
                {r.docs.length > 1 && <> · แยกเป็น <b>{r.docs.length} Goods Issue</b> ตามหมวด</>}
              </div>
              {ready && warn && <div className="mt-1 text-xs text-amber-700">บางรายการ SAP เหลือไม่พอ</div>}
            </div>
            <div className="flex shrink-0 flex-wrap items-center gap-2">
              {ready && <Button size="sm" variant="ghost" aria-expanded={expanded} onClick={() => setOpen(toggle(open, id, !expanded))}>รายการ<ChevronDown className={`h-3.5 w-3.5 transition ${expanded ? "rotate-180" : ""}`} /></Button>}
              <Button size="sm" variant="outline" disabled={busy} onClick={() => setMarking(r)}>บันทึกเองแล้ว</Button>
              {ready && <Button size="sm" disabled={!canSend} onClick={() => setConfirming([r])}><Send className="h-3.5 w-3.5" />ส่งเข้า SAP</Button>}
            </div>
          </div>
        </div>
        {expanded && r.docs.map((d) => (
          <div key={d.category} className="border-t border-slate-100">
            <div className="bg-slate-50/70 px-4 py-1.5 text-xs font-semibold text-slate-500">{d.category || "ไม่ระบุหมวด"}</div>
            <div className="divide-y divide-slate-100">{d.lines.map(lineRow)}</div>
          </div>
        ))}
      </Card>
    );
  };

  const docCard = (d: SapIssueDoc) => (
    <Card key={d.id} className="flex flex-col gap-2.5 px-4 py-3 sm:flex-row sm:items-start sm:justify-between">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2 text-sm font-bold text-slate-800">{d.ref}
          {d.status === "posted" && <Badge bg="#d1fae5" color="#047857">Goods Issue {d.sapDocNum}</Badge>}
          {d.status === "queued" && <Badge bg="#e0f2fe" color="#0369a1">รอเครื่อง Windows มารับ</Badge>}
          {d.status === "sending" && <Badge bg="#fef3c7" color="#b45309">กำลังบันทึกใน SAP</Badge>}
          {d.status === "failed" && <Badge bg="#ffe4e6" color="#be123c">SAP ไม่รับ</Badge>}
        </div>
        <div className="text-xs text-slate-500">{d.category} · {d.department} · จ่าย {fmtDate(d.docDate)} · {fmtNumber(d.lineCount)} รายการ</div>
        <div className="text-xs text-slate-500">ส่งโดย {d.requestedBy} {fmtDateTime(d.status === "posted" ? d.finishedAt : d.requestedAt)} · บริษัท {d.company}</div>
        {d.error && <div className="mt-1.5 break-words text-xs text-rose-700">{d.error}</div>}
      </div>
      {(d.status === "failed" || d.status === "queued") && (
        <div className="flex shrink-0 gap-2">
          <Button size="sm" variant="outline" disabled={busy} onClick={() => run(async () => { await sapIssuesApi.cancel(d.id); toast.push({ type: "success", msg: "ยกเลิกแล้ว รายการกลับไปรอส่ง" }); })}>ยกเลิกการส่ง</Button>
          {d.status === "failed" && <Button size="sm" disabled={!canSend} onClick={() => run(async () => { await sapIssuesApi.retry(d.id); toast.push({ type: "success", msg: "ส่งใหม่แล้ว รอผลจาก SAP" }); })}><RotateCcw className="h-3.5 w-3.5" />ส่งใหม่</Button>}
        </div>
      )}
    </Card>
  );

  const list = view === "ready" || view === "check" ? groups[view].map(requisitionCard)
    : view === "history" ? [
      ...(history?.docs ?? []).map(docCard),
      ...(history?.manual ?? []).map((m) => (
        <Card key={m.requisitionId + m.markedAt} className="flex flex-col gap-2.5 px-4 py-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-sm font-bold text-slate-800">{m.requisitionId}<Badge bg="#f1f5f9" color="#475569">บันทึกเองแล้ว</Badge></div>
            <div className="text-xs text-slate-500">{m.items.slice(0, 3).join(", ")}{m.items.length > 3 && ` และอีก ${m.items.length - 3} รายการ`}</div>
            <div className="text-xs text-slate-500">โดย {m.markedBy} {fmtDateTime(m.markedAt)}</div>
          </div>
          <Button size="sm" variant="outline" className="self-start" disabled={busy} onClick={() => run(async () => { await sapIssuesApi.unmark(m.transactionIds, m.requisitionId); toast.push({ type: "success", msg: "นำกลับมารอส่งแล้ว" }); })}><RotateCcw className="h-3.5 w-3.5" />นำกลับ</Button>
        </Card>
      )),
    ] : groups[view].map(docCard);

  const confirmDocs = confirming?.reduce((s, r) => s + r.docs.length, 0) ?? 0;
  return (
    <div>
      <Card className="mb-4 flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className={`flex min-w-0 items-start gap-2 text-xs ${settings.enabled ? "text-slate-600" : "text-amber-800"}`}>
          {settings.enabled ? <Info className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" /> : <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />}
          <div className="min-w-0">
            {settings.enabled
              ? <>ส่งเข้าบริษัท <b className="break-all">{settings.company}</b> · ใบที่จ่ายตั้งแต่ <b>{fmtDate(settings.startDate)}</b></>
              : <>ยังปิดการส่งอยู่ ดูรายการได้แต่กดส่งไม่ได้{isAdmin && " เปิดได้ที่ตั้งค่า"}</>}
          </div>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {isAdmin && <Button size="sm" variant="outline" onClick={openSettings}><Settings2 className="h-3.5 w-3.5" />ตั้งค่า</Button>}
          <Button size="sm" variant="outline" onClick={() => run(async () => {})} disabled={busy}><RefreshCw className={`h-3.5 w-3.5 ${busy ? "animate-spin" : ""}`} />โหลดใหม่</Button>
        </div>
      </Card>
      {error && <Card className="mb-4 p-4 text-sm text-rose-700">{error}</Card>}
      {settings.enabled && connectorStatus?.error && inFlight && (
        <Card className="mb-4 flex items-start gap-2 p-4 text-xs text-rose-700"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <div className="min-w-0 whitespace-pre-line break-words"><b>เครื่อง Windows ส่งไม่ได้</b> ({fmtDateTime(connectorStatus.at)}){"\n"}{connectorStatus.error}</div>
        </Card>
      )}

      <div className="mb-3 flex flex-wrap gap-1.5">
        {(Object.keys(VIEW_LABEL) as View[]).map((v) => (
          <button key={v} onClick={() => setView(v)}
            className={`cursor-pointer rounded-full border px-3 py-1 text-xs font-semibold transition ${view === v ? "border-brand bg-brand text-white" : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"}`}>
            {VIEW_LABEL[v]}{v !== "history" && ` (${fmtNumber(groups[v].length)})`}
          </button>
        ))}
      </div>

      {view === "ready" && groups.ready.length > 0 && (
        <Card className="sticky top-0 z-10 mb-3 flex flex-wrap items-center justify-between gap-3 px-4 py-3">
          <label className="flex cursor-pointer items-center gap-2.5 text-sm font-semibold text-slate-700">
            <input type="checkbox" className="h-4 w-4" checked={chosen.length === groups.ready.length} onChange={(e) => setPicked(new Set(e.target.checked ? groups.ready.map((r) => r.requisitionId) : []))} />เลือกทั้งหมด ({fmtNumber(groups.ready.length)})
          </label>
          <div className="flex flex-wrap gap-2">
            {chosen.length > 0 && chosen.length < groups.ready.length && <Button variant="outline" disabled={!canSend} onClick={() => setConfirming(chosen)}>ส่งที่เลือก ({fmtNumber(chosen.length)})</Button>}
            <Button disabled={!canSend} onClick={() => setConfirming(groups.ready)}><Send className="h-4 w-4" />ส่งทั้งหมด ({fmtNumber(groups.ready.length)})</Button>
          </div>
        </Card>
      )}

      {view === "history" && !history ? <Card><Spinner /></Card> : list.length ? (
        <div className="flex scroll-mt-32 flex-col gap-3 sm:scroll-mt-20">
          {pg.slice<ReactNode>(list)}
          <Pager pg={pg} unit={view === "ready" || view === "check" ? "ใบเบิก" : "รายการ"} note={view === "ready" && pg.pages > 1 && "“เลือกทั้งหมด” และ “ส่งทั้งหมด” รวมทุกหน้า"} className="px-1" />
        </div>
      )
        : <Card><EmptyState icon={<CheckCircle2 className="h-6 w-6" />} title={view === "history" ? "ยังไม่มีใบที่ส่งแล้ว" : "ไม่มีรายการค้าง"} /></Card>}

      {settingsModal}

      <Modal open={!!confirming} onClose={() => setConfirming(null)} title="ส่งเข้า SAP">
        {confirming && (
          <div className="flex flex-col gap-4">
            <div className="text-sm text-slate-600">
              สร้าง <b>{fmtNumber(confirmDocs)} Goods Issue</b> จากใบเบิก <b>{fmtNumber(confirming.length)} ใบ</b>{confirming.length === 1 && ` (${confirming[0].requisitionId})`} มูลค่า {fmtBaht(confirming.reduce((s, r) => s + valueOf(r), 0))} บาท
              และตัดสต๊อกในบริษัท <b className="break-all">{settings.company}</b>
            </div>
            <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-800">
              เมื่อ SAP บันทึกแล้วยกเลิกจาก E-MET ไม่ได้ ใบที่เคยบันทึกใน SAP เองให้กด “บันทึกเองแล้ว” แทนการส่ง
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setConfirming(null)}>ยกเลิก</Button>
              <Button disabled={!canSend} onClick={() => send(confirming)}><Send className="h-4 w-4" />ส่งเข้า SAP</Button>
            </div>
          </div>
        )}
      </Modal>

      <Modal open={!!marking} onClose={() => setMarking(null)} title="บันทึกใน SAP เองแล้ว">
        {marking && (
          <div className="flex flex-col gap-4">
            <div className="text-sm text-slate-600"><b>{marking.requisitionId}</b> จะออกจากรายการรอส่งและไม่ถูกส่งเข้า SAP นำกลับมาได้จากแท็บส่งแล้ว</div>
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setMarking(null)}>ยกเลิก</Button>
              <Button disabled={busy} onClick={() => run(async () => { await sapIssuesApi.mark(marking.docs.flatMap((d) => d.txns), marking.requisitionId); setMarking(null); })}>ยืนยัน</Button>
            </div>
          </div>
        )}
      </Modal>

      <Modal open={!!unitLine} onClose={() => setUnitLine(null)} title="กำหนดหน่วย">
        {unitLine && (
          <div className="flex flex-col gap-4">
            <div className="text-sm text-slate-600"><b>{unitLine.name}</b> ระบบจะจำไว้ใช้ทั้งตอนส่งใบเบิกและรับของจาก SAP</div>
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-700">
              <span className="shrink-0">1 {unitLine.sapUnit || "(ไม่ระบุ)"} ใน SAP =</span>
              <input autoFocus type="number" min={0} step="any" inputMode="decimal" className={inputClass + " text-center"} value={factor} onChange={(e) => setFactor(e.target.value)} />
              <span className="shrink-0">{unitLine.unit || "(ไม่ระบุ)"}</span>
            </div>
            {Number(factor) > 0 && <div className="text-xs text-slate-500">ใบนี้จะตัด {fmtNumber(unitLine.quantity / Number(factor))} {unitLine.sapUnit}</div>}
            {Number(factor) === 1 && (
              <label className="flex cursor-pointer items-start gap-2.5 text-xs text-slate-600">
                <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0" checked={allItems} onChange={(e) => setAllItems(e.target.checked)} />
                <span>“{unitLine.sapUnit}” กับ “{unitLine.unit}” คือหน่วยเดียวกันสำหรับพัสดุทุกรายการ</span>
              </label>
            )}
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setUnitLine(null)}>ยกเลิก</Button>
              <Button disabled={busy || !(Number(factor) > 0)} onClick={() => run(async () => {
                await sapIssuesApi.setUnit({ code: unitLine.code, sapUnit: unitLine.sapUnit ?? "", unit: unitLine.unit, factor: Number(factor), allItems: allItems && Number(factor) === 1 });
                setUnitLine(null);
              })}>บันทึก</Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
