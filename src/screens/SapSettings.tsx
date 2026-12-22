import { useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, Copy, Info, KeyRound, Save } from "lucide-react";
import { sapStockApi, type SapConnection, type SapSettings as SapSettingsValue } from "../lib/api";
import { fmtDateTime } from "../lib/format";
import { Button, Card, Field, inputClass, Spinner, useToast } from "../ui";
import type { User } from "../types";

const EMPTY: SapSettingsValue = { dbServer: "", sldServer: "", company: "", user: "", warehouse: "17OSS", sqlVersion: "auto", intervalMinutes: 30 };
const COMMAND: Record<string, string> = { test: "ทดสอบ", sync: "ดึงยอด (สั่งเอง)", auto: "ดึงยอดตามรอบ" };

/** แท็บ "เชื่อมต่อ SAP" — ค่าที่โปรแกรมตัวกลางบน Windows ใช้ต่อ SAP ผ่าน DI API (แยกตามโหมด Demo / Production) */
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
  const createToken = () => {
    if (data?.connector && !window.confirm("สร้างรหัสใหม่แล้วรหัสเดิมจะใช้ไม่ได้ทันที ต้องการทำต่อหรือไม่")) return;
    run(async () => { setToken((await sapStockApi.createToken()).token); await load(); });
  };
  const revokeToken = () => {
    if (!window.confirm("ยกเลิกรหัสเชื่อมต่อแล้ว โปรแกรมตัวกลางจะส่งยอดเข้ามาไม่ได้อีก ต้องการทำต่อหรือไม่")) return;
    run(async () => { await sapStockApi.revokeToken(); setToken(""); await load(); toast.push({ type: "success", msg: "ยกเลิกรหัสเชื่อมต่อแล้ว" }); });
  };
  const copyToken = () => navigator.clipboard.writeText(token)
    .then(() => toast.push({ type: "success", msg: "คัดลอกแล้ว" }))
    .catch(() => toast.push({ type: "error", msg: "คัดลอกไม่ได้ กรุณาเลือกข้อความแล้วคัดลอกเอง" }));

  if (error) return <Card className="p-5 text-sm text-rose-700">โหลดข้อมูลไม่สำเร็จ: {error}</Card>;
  if (!data) return <Spinner label="กำลังโหลด…" />;

  const { settings, status, connector, stockReadAt } = data;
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
        <div className="mb-3 text-sm font-bold text-slate-800">สถานะล่าสุด</div>
        {status ? (
          <div className={`flex items-start gap-2 rounded-xl border px-4 py-3 text-xs ${status.ok ? "border-emerald-200 bg-emerald-50 text-emerald-800" : "border-rose-200 bg-rose-50 text-rose-800"}`}>
            {status.ok ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" /> : <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />}
            <div className="min-w-0">
              <div className="font-semibold">{status.ok ? "ทำงานสำเร็จ" : "ทำงานไม่สำเร็จ"} · {COMMAND[status.command] ?? status.command} · {fmtDateTime(status.at)}</div>
              <div className="mt-1 whitespace-pre-line break-words">{status.message}</div>
            </div>
          </div>
        ) : <div className="rounded-xl bg-slate-50 px-4 py-3 text-xs text-slate-500">ยังไม่มีรายงานจากโปรแกรมตัวกลางรุ่นใหม่</div>}
        <div className="mt-2 text-xs text-slate-500">ยอดชุดล่าสุดที่ได้รับ: {stockReadAt ? <b>{fmtDateTime(stockReadAt)}</b> : "ยังไม่มี"}</div>
      </Card>

      <Card className="p-5">
        <div className="mb-1 text-sm font-bold text-slate-800">การเชื่อมต่อ DI API</div>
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
