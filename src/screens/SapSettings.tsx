import { useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, Copy, Info, KeyRound, Loader2, PlugZap, Save, WifiOff, XCircle } from "lucide-react";
import { sapStockApi, type SapConnection, type SapSettings as SapSettingsValue } from "../lib/api";
import { fmtDateTime } from "../lib/format";
import { Button, Card, Field, inputClass, Spinner, useToast } from "../ui";
import { confirmDialog } from "../lib/dialog";
import type { User } from "../types";

const EMPTY: SapSettingsValue = { dbServer: "", sldServer: "", company: "", user: "", warehouse: "17OSS", sqlVersion: "auto", intervalMinutes: 30 };
const COMMAND: Record<string, string> = { test: "ทดสอบ", sync: "ดึงยอด (สั่งเอง)", auto: "ดึงยอดตามรอบ" };

/** ตัวกลางติดต่อเข้ามาทุก 1 นาที — เงียบเกินนี้ถือว่าไม่ทำงาน */
const SILENT_MS = 5 * 60_000;
/** ปุ่มทดสอบใช้ได้กับตัวกลางรุ่น 1.2 ขึ้นไป */
const canTest = (version: string) => {
  const [a = 0, b = 0] = version.split(".").map(Number);
  return a > 1 || (a === 1 && b >= 2);
};

type Tone = "ok" | "bad" | "warn" | "idle";
const TONE: Record<Tone, string> = {
  ok: "border-emerald-200 bg-emerald-50 text-emerald-800",
  bad: "border-rose-200 bg-rose-50 text-rose-800",
  warn: "border-amber-200 bg-amber-50 text-amber-800",
  idle: "border-slate-200 bg-slate-50 text-slate-600",
};

/** สรุปสถานะเดียวจากสัญญาณของตัวกลางและผลครั้งล่าสุด — แยก "ตัวกลางไม่ทำงาน" ออกจาก "ต่อ SAP ไม่ได้" */
function summarize(d: SapConnection): { tone: Tone; title: string; hint?: string; live: boolean } {
  const { connector, heartbeat, status, settings } = d;
  if (!connector) return { tone: "idle", title: "ยังไม่ได้ตั้งค่า", hint: "สร้างรหัสเชื่อมต่อด้านล่าง แล้วติดตั้งโปรแกรมบนเครื่อง Windows", live: false };
  if (!heartbeat) return { tone: "idle", title: "ยังไม่มีสัญญาณจากเครื่อง Windows", hint: "ติดตั้งโปรแกรมรุ่นล่าสุด แล้วรัน setup, test และ schedule", live: false };
  if (!canTest(heartbeat.version)) return { tone: "warn", title: "ต้องอัปเดตโปรแกรมบนเครื่อง Windows", hint: "ใช้ไฟล์รุ่นล่าสุดแทนไฟล์เดิม แล้วรัน schedule อีกครั้ง", live: false };
  if (!heartbeat.autoAt) return { tone: "warn", title: "โปรแกรมยังไม่ได้ตั้งให้ทำงานเอง", hint: "รัน schedule บนเครื่อง Windows เพื่อให้ดึงยอดและตอบปุ่มทดสอบได้", live: false };
  if (new Date(d.now).getTime() - new Date(heartbeat.autoAt).getTime() > SILENT_MS)
    return { tone: "warn", title: "ไม่พบสัญญาณจากเครื่อง Windows", hint: "ตรวจว่าเครื่องเปิดอยู่ ต่ออินเทอร์เน็ตได้ และบัญชี Windows ที่ตั้งเวลาไว้เข้าสู่ระบบอยู่", live: false };
  if (!status) return { tone: "idle", title: "ยังไม่ได้ทดสอบ", hint: "กดทดสอบการเชื่อมต่อ", live: true };
  if (settings && (Object.keys(EMPTY) as (keyof SapSettingsValue)[]).some((k) => k !== "intervalMinutes" && settings[k] !== status.config[k]))
    return { tone: "idle", title: "แก้ค่าแล้ว ยังไม่ได้ทดสอบ", hint: "ผลด้านล่างเป็นของค่าเดิม กดทดสอบการเชื่อมต่อ", live: true };
  return status.ok ? { tone: "ok", title: "พร้อมใช้", live: true } : { tone: "bad", title: "ล้มเหลว", live: true };
}

/** แท็บ "DI API SAP" — ค่าที่โปรแกรมตัวกลางบน Windows ใช้ต่อ SAP ผ่าน DI API (แยกตามโหมด Demo / Production) */
export default function SapSettings({ user }: { user: User }) {
  const toast = useToast();
  const [data, setData] = useState<SapConnection | null>(null);
  const [error, setError] = useState("");
  const [form, setForm] = useState<SapSettingsValue>(EMPTY);
  const [busy, setBusy] = useState(false);
  const [token, setToken] = useState("");

  const load = async () => {
    const r = await sapStockApi.connection();
    setData(r);
    return r;
  };
  useEffect(() => {
    // ยังไม่เคยบันทึก: เติมจากค่าใน config.ini ที่ตัวกลางรายงานมา
    load().then((r) => setForm(r.settings ?? (r.status?.config.dbServer ? r.status.config : EMPTY))).catch((e) => setError(e.message));
  }, []);

  // อัปเดตสถานะเองระหว่างเปิดหน้านี้ (ถี่ขึ้นขณะรอผลทดสอบ) — ไม่แตะค่าที่กำลังกรอก
  const pending = !!data?.test?.pending;
  useEffect(() => {
    const t = window.setInterval(() => { if (document.visibilityState === "visible") load().catch(() => {}); }, pending ? 5_000 : 30_000);
    return () => window.clearInterval(t);
  }, [pending]);

  /** ทำงานกับเซิร์ฟเวอร์ + แจ้งข้อผิดพลาดแบบเดียวกันทุกปุ่ม */
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    try { await fn(); } catch (e: any) { toast.push({ type: "error", msg: e.message }); } finally { setBusy(false); }
  };
  const save = () => run(async () => {
    setForm((await sapStockApi.saveSettings(form)).settings);
    await load();
    toast.push({ type: "success", msg: "บันทึกแล้ว โปรแกรมตัวกลางจะใช้ค่านี้ในรอบถัดไป" });
  });
  const requestTest = () => run(async () => { await sapStockApi.requestTest(); await load(); });
  const createToken = async () => {
    if (data?.connector && !(await confirmDialog("สร้างรหัสเชื่อมต่อใหม่?\nรหัสเดิมจะใช้ไม่ได้ทันที", { ok: "สร้างรหัสใหม่", danger: true }))) return;
    run(async () => { setToken((await sapStockApi.createToken()).token); await load(); });
  };
  const revokeToken = async () => {
    if (!(await confirmDialog("ยกเลิกรหัสเชื่อมต่อ?\nโปรแกรมตัวกลางจะส่งยอดเข้ามาไม่ได้อีก", { ok: "ยกเลิกรหัส", cancel: "ไม่ยกเลิก", danger: true }))) return;
    run(async () => { await sapStockApi.revokeToken(); setToken(""); await load(); toast.push({ type: "success", msg: "ยกเลิกรหัสเชื่อมต่อแล้ว" }); });
  };
  const copyToken = () => navigator.clipboard.writeText(token)
    .then(() => toast.push({ type: "success", msg: "คัดลอกแล้ว" }))
    .catch(() => toast.push({ type: "error", msg: "คัดลอกไม่ได้ กรุณาเลือกข้อความแล้วคัดลอกเอง" }));

  if (error) return <Card className="p-5 text-sm text-rose-700">โหลดข้อมูลไม่สำเร็จ: {error}</Card>;
  if (!data) return <Spinner label="กำลังโหลด…" />;

  const { settings, status, connector, heartbeat, test, stockReadAt } = data;
  const state = summarize(data);
  const StateIcon = { ok: CheckCircle2, bad: XCircle, warn: WifiOff, idle: Info }[state.tone];
  const unanswered = !!test && !test.doneAt && !test.pending;
  const base = settings ?? EMPTY;
  const dirty = (Object.keys(EMPTY) as (keyof SapSettingsValue)[]).some((k) => form[k] !== base[k]);
  // รหัสผ่านในเครื่อง Windows ผูกกับเซิร์ฟเวอร์และผู้ใช้ — เปลี่ยนแล้วต้องรัน setup ยืนยันที่เครื่องนั้น
  const needsSetup = !!settings && (["dbServer", "sldServer", "user"] as const).some((k) => form[k].trim().toLowerCase() !== settings[k].toLowerCase());
  const input = (k: "dbServer" | "sldServer" | "company" | "user" | "warehouse", label: string, placeholder = "") => (
    <Field label={label}><input className={inputClass} value={form[k]} placeholder={placeholder} spellCheck={false} autoComplete="off" onChange={(e) => setForm({ ...form, [k]: e.target.value })} /></Field>
  );

  return (
    <div className="flex flex-col gap-4">
      <Card className="p-5">
        <div className="mb-3 text-sm font-bold text-slate-800">สถานะการเชื่อมต่อ DI API</div>
        <div className={`flex flex-col gap-3 rounded-xl border px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between ${TONE[state.tone]}`}>
          <div className="flex min-w-0 items-start gap-3">
            <StateIcon className="mt-0.5 h-6 w-6 shrink-0" />
            <div className="min-w-0">
              <div className="text-base font-bold">{state.title}</div>
              {state.hint && <div className="mt-0.5 text-xs">{state.hint}</div>}
            </div>
          </div>
          <Button variant="outline" className="shrink-0" onClick={requestTest} disabled={busy || pending || !state.live}>
            {pending ? <><Loader2 className="h-4 w-4 animate-spin" />กำลังรอผล…</> : <><PlugZap className="h-4 w-4" />ทดสอบการเชื่อมต่อ</>}
          </Button>
        </div>
        {pending && <div className="mt-2 text-xs text-slate-500">ส่งคำขอเมื่อ {fmtDateTime(test!.at)} โปรแกรมบนเครื่อง Windows จะรับไปทดสอบภายในประมาณ 1 นาที ผลจะขึ้นที่นี่เอง</div>}
        {unanswered && <div className="mt-2 text-xs text-amber-700">คำขอทดสอบเมื่อ {fmtDateTime(test!.at)} ไม่มีการตอบกลับ</div>}
        <dl className="mb-0 mt-4 grid gap-x-4 gap-y-2 text-xs sm:grid-cols-[auto_1fr]">
          {status && <>
            <dt className="text-slate-500">ผลครั้งล่าสุด</dt>
            <dd className="m-0 min-w-0 text-slate-700">
              <b className={status.ok ? "text-emerald-700" : "text-rose-700"}>{status.ok ? "สำเร็จ" : "ไม่สำเร็จ"}</b> · {COMMAND[status.command] ?? status.command} · {fmtDateTime(status.at)}
              <div className="mt-0.5 whitespace-pre-line break-words">{status.message}</div>
            </dd>
          </>}
          <dt className="text-slate-500">สัญญาณจากเครื่อง Windows</dt>
          <dd className="m-0 text-slate-700">{heartbeat ? `${fmtDateTime(heartbeat.at)}${heartbeat.version ? ` · รุ่น ${heartbeat.version}` : ""}` : "ยังไม่มี"}</dd>
          <dt className="text-slate-500">ยอดชุดล่าสุดที่ได้รับ</dt>
          <dd className="m-0 text-slate-700">{stockReadAt ? fmtDateTime(stockReadAt) : "ยังไม่มี"}</dd>
        </dl>
      </Card>

      <Card className="p-5">
        <div className="mb-1 text-sm font-bold text-slate-800">ค่าการเชื่อมต่อ</div>
        <p className="mb-4 mt-0 text-xs text-slate-500">
          ใช้กับฐาน <b>{user.env === "demo" ? "Demo" : "Production"}</b> ของ E-MET เท่านั้น
          {!settings && (status?.config.dbServer ? " · ค่าด้านล่างมาจาก config.ini ในเครื่อง ยังไม่ได้บันทึกที่นี่" : " · ยังไม่ได้บันทึก โปรแกรมตัวกลางจึงใช้ค่าจาก config.ini ในเครื่อง")}
        </p>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {input("dbServer", "เซิร์ฟเวอร์ฐานข้อมูล SAP")}
          {input("sldServer", "SLD / License Server", "ชื่อเครื่อง:40000")}
          {input("company", "ชื่อฐานบริษัท (Database Name)")}
          {input("user", "ผู้ใช้ SAP")}
          {input("warehouse", "รหัสคลัง")}
          <Field label="รุ่น SQL Server">
            <select className={inputClass} value={form.sqlVersion} onChange={(e) => setForm({ ...form, sqlVersion: e.target.value })}>
              <option value="auto">หาให้อัตโนมัติ{status?.sqlVersion ? ` (พบ ${status.sqlVersion})` : ""}</option>
              {["2019", "2017", "2016", "2014", "2012"].map((v) => <option key={v} value={v}>{v}</option>)}
            </select>
          </Field>
          <Field label="ดึงยอดทุก (นาที)">
            <input type="number" min={5} max={1440} className={inputClass} value={form.intervalMinutes || ""} onChange={(e) => setForm({ ...form, intervalMinutes: parseInt(e.target.value) || 0 })} />
          </Field>
        </div>
        {needsSetup && (
          <div className="mt-3 flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-800">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />เปลี่ยนเซิร์ฟเวอร์หรือผู้ใช้ SAP แล้ว ต้องรัน setup บนเครื่อง Windows อีกครั้งเพื่อยืนยันและใส่รหัสผ่าน ก่อนหน้านั้นจะยังดึงยอดไม่ได้
          </div>
        )}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4">
          <div className="flex min-w-0 flex-1 items-start gap-2 text-xs text-slate-500"><Info className="mt-0.5 h-4 w-4 shrink-0" />รหัสผ่าน SAP ไม่ได้ตั้งที่นี่ เก็บแบบเข้ารหัสไว้ในเครื่อง Windows ที่รันโปรแกรมตัวกลางเท่านั้น</div>
          <Button onClick={save} disabled={busy || !dirty}><Save className="h-4 w-4" />บันทึก</Button>
        </div>
      </Card>

      <Card className="p-5">
        <div className="mb-1 text-sm font-bold text-slate-800">รหัสเชื่อมต่อของโปรแกรมตัวกลาง</div>
        <p className="mb-3 mt-0 text-xs text-slate-500">ใช้ยืนยันว่าเป็นโปรแกรมของเรา ใส่ตอนรัน setup บนเครื่อง Windows รหัสของ Demo และ Production ใช้แทนกันไม่ได้</p>
        {token && (
          <div className="mb-3 rounded-xl border border-emerald-200 bg-emerald-50 p-3">
            <div className="mb-1.5 text-xs font-semibold text-emerald-800">คัดลอกรหัสนี้ไว้ — จะแสดงครั้งนี้ครั้งเดียว</div>
            <div className="break-all rounded-lg bg-white p-2 font-mono text-xs text-slate-700">{token}</div>
            <Button size="sm" variant="outline" className="mt-2" onClick={copyToken}><Copy className="h-3.5 w-3.5" />คัดลอก</Button>
          </div>
        )}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs text-slate-600">
            {connector ? <>รหัสที่ใช้อยู่ <b className="font-mono">{connector.hint}</b> · สร้างโดย {connector.createdBy} เมื่อ {fmtDateTime(connector.createdAt)}</> : "ยังไม่มีรหัสเชื่อมต่อ"}
          </div>
          <div className="flex flex-wrap gap-2">
            {connector && <Button size="sm" variant="outline" onClick={revokeToken} disabled={busy}>ยกเลิกรหัส</Button>}
            <Button size="sm" variant={connector ? "outline" : "primary"} onClick={createToken} disabled={busy}><KeyRound className="h-3.5 w-3.5" />{connector ? "สร้างรหัสใหม่" : "สร้างรหัสเชื่อมต่อ"}</Button>
          </div>
        </div>
      </Card>
    </div>
  );
}
