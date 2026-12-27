import { useEffect, useMemo, useState } from "react";
import {
  Database, FlaskConical, Cloud, Plug, Save, Shield, CheckCircle2, XCircle, Info, Plus, Trash2, Send, KeyRound, RefreshCw, Webhook, HardDrive, Boxes,
} from "lucide-react";
import { connectionsApi, type DbEnv } from "../lib/api";
import { Button, Card, Field, inputClass, Spinner, EmptyState, PageHeader, useToast } from "../ui";
import type { User } from "../types";
import SapSettings from "./SapSettings";
import { confirmDialog } from "../lib/dialog";

interface SecretView { set: boolean; hint: string }
type ExtType = "webhook" | "line" | "api";
interface ExtForm { id: string; name: string; type: ExtType; enabled: boolean; url: string; token: string; target: string; note: string }
interface StorageForm { mode: "database" | "custom"; supabaseUrl: string; serviceKey: string; docsBucket: string; imagesBucket: string }
interface FormValue {
  productionLabel: string;
  production: { supabaseUrl: string; serviceKey: string };
  defaultEnv: DbEnv;
  storage: Record<DbEnv, StorageForm>;
  demo: { enabled: boolean; label: string; supabaseUrl: string; serviceKey: string };
  cloudflare: { accountId: string; projectName: string; apiToken: string };
  external: Record<DbEnv, ExtForm[]>;
}
type TabId = "production" | "demo" | "cloudflare" | "sap";

const EXT_LABEL: Record<ExtType, string> = { webhook: "Webhook (ส่ง JSON)", line: "LINE Messaging API", api: "API อื่น ๆ (GET)" };
const EXT_HINT: Record<ExtType, string> = {
  webhook: "ระบบส่ง POST แบบ JSON ไปที่ URL นี้ (Token จะส่งเป็น Authorization: Bearer)",
  line: "ใช้ Channel access token ของ LINE Official Account และ ID ผู้รับ (user / group) — ไม่ต้องกรอก URL",
  api: "ทดสอบด้วยการเรียก GET ไปที่ URL (Token จะส่งเป็น Authorization: Bearer)",
};

/** แปลงค่าจากเซิร์ฟเวอร์ (ค่าลับถูกปิดบัง) เป็นฟอร์ม — ช่องลับเริ่มว่าง = ใช้ค่าเดิม */
function toForm(c: any): FormValue {
  const ext = (list: any[]) => (list ?? []).map((x) => ({ ...x, token: "" }));
  return {
    productionLabel: c.productionLabel,
    production: { supabaseUrl: c.production.supabaseUrl, serviceKey: "" },
    defaultEnv: c.defaultEnv,
    storage: { production: { ...c.storage.production, serviceKey: "" }, demo: { ...c.storage.demo, serviceKey: "" } },
    demo: { ...c.demo, serviceKey: "" },
    cloudflare: { ...c.cloudflare, apiToken: "" },
    external: { production: ext(c.external.production), demo: ext(c.external.demo) },
  };
}

function randomSecret() {
  const b = new Uint8Array(32);
  crypto.getRandomValues(b);
  return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
}

function StatusPill({ ok, children }: { ok: boolean; children: React.ReactNode }) {
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold ${ok ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-500"}`}>
      {ok ? <CheckCircle2 className="h-3.5 w-3.5" /> : <XCircle className="h-3.5 w-3.5" />}{children}
    </span>
  );
}

function SecretInput({ value, onChange, saved, placeholder }: { value: string; onChange: (v: string) => void; saved?: SecretView; placeholder?: string }) {
  return (
    <div>
      <input
        type="password"
        autoComplete="new-password"
        className={inputClass + " font-mono"}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={saved?.set ? `ตั้งไว้แล้ว (${saved.hint}) — เว้นว่างเพื่อใช้ค่าเดิม` : placeholder || "ยังไม่ได้ตั้งค่า"}
      />
    </div>
  );
}

/** อธิบายสาเหตุที่พบบ่อยจากข้อความ error ของ Supabase */
function hintFor(err: string) {
  const e = err.toLowerCase();
  if (e.includes("invalid api key") || e.includes("jwt") || e.includes("unauthorized") || e.includes("no api key"))
    return "Key ไม่ถูกต้อง — ใช้ service_role (Legacy API keys) หรือ Secret key (sb_secret_…) จาก Project Settings → API Keys ของโปรเจกต์นี้ ไม่ใช่ anon / publishable";
  if (e.includes("permission denied"))
    return "ไม่มีสิทธิ์อ่านตาราง — มักเกิดจากใช้ anon / publishable key แทน service_role / secret key หรือยังรัน 01-schema.sql ไม่ครบ (ส่วน grant ท้ายไฟล์)";
  if (e.includes("schema") && (e.includes("must be one of") || e.includes("exposed") || e.includes("pgrst106")))
    return "ยังไม่ได้เปิด Data API ให้ schema public — Project Settings → Data API → เปิด Data API และใส่ public ใน Exposed schemas";
  if (e.includes("does not exist") || e.includes("could not find") || e.includes("pgrst205"))
    return "ยังไม่มีตาราง — รัน 01-schema.sql ใน SQL Editor ของโปรเจกต์นี้ (ถ้ารันแล้ว รอสักครู่ให้ Data API โหลดโครงสร้างใหม่ แล้วทดสอบอีกครั้ง)";
  return "ตรวจว่ารัน 01-schema.sql ในโปรเจกต์นี้แล้ว และใช้ service_role / secret key ของโปรเจกต์เดียวกับ URL";
}

function TestResult({ result }: { result: any }) {
  if (!result) return null;
  if (result.error) return <p className="m-0 mt-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">{result.error}</p>;
  return (
    <div className={`mt-3 rounded-lg border px-3 py-2.5 text-xs ${result.ok ? "border-emerald-200 bg-emerald-50 text-emerald-800" : "border-amber-200 bg-amber-50 text-amber-800"}`}>
      <div className="mb-1.5 font-semibold">
        {result.ok ? "เชื่อมต่อสำเร็จ" : "เชื่อมต่อได้ แต่บางตารางมีปัญหา"} · {result.ms} ms
      </div>
      {result.sameAsProduction && <div className="mb-1.5 font-semibold text-rose-700">⚠ URL นี้เป็นโปรเจกต์เดียวกับ Production — ตั้งฐาน Production (แท็บ Production) เป็นโปรเจกต์ใหม่และบันทึกก่อน แล้วจึงเปิดโหมด Demo</div>}
      <div className="grid grid-cols-2 gap-x-4 gap-y-0.5 sm:grid-cols-4">
        {result.tables?.map((t: any) => (
          <div key={t.table} className="flex items-center gap-1" title={t.error}>
            {t.ok ? <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" /> : <XCircle className="h-3.5 w-3.5 text-rose-600" />}
            <span className="font-mono">{t.table}</span>
            {t.ok && <span className="text-slate-500">({t.count})</span>}
          </div>
        ))}
      </div>
      {result.tables?.some((t: any) => !t.ok) && (
        <div className="mt-1.5 text-slate-600">
          {[...new Set(result.tables.filter((t: any) => !t.ok).map((t: any) => t.error))].map((e: any) => (
            <div key={e} className="font-mono text-rose-700">ข้อความจาก Supabase: {e}</div>
          ))}
          <div className="mt-1">{hintFor(result.tables.find((t: any) => !t.ok)?.error || "")}</div>
        </div>
      )}
    </div>
  );
}

export default function Connections({ user, initialTab }: { user: User; initialTab?: TabId }) {
  const toast = useToast();
  const [tab, setTab] = useState<TabId>(initialTab ?? "production");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [masked, setMasked] = useState<any>(null);
  const [runtime, setRuntime] = useState<any>(null);
  const [base, setBase] = useState<FormValue | null>(null);
  const [form, setForm] = useState<FormValue | null>(null);
  const [testing, setTesting] = useState<string>("");
  const [results, setResults] = useState<Record<string, any>>({});
  // แท็บ Cloudflare: ค่าที่จะส่งเข้า Cloudflare (ไม่บันทึกในฐานข้อมูล)
  const [push, setPush] = useState({ SUPABASE_URL: "", SUPABASE_SERVICE_KEY: "", SESSION_SECRET: "", DEMO_SUPABASE_URL: "", DEMO_SUPABASE_SERVICE_KEY: "" });
  const [pushEnvs, setPushEnvs] = useState<{ production: boolean; preview: boolean }>({ production: true, preview: false });
  const [redeploy, setRedeploy] = useState(true);
  const [applying, setApplying] = useState(false);

  const blocked = user.role !== "Admin" || user.env === "demo";

  const apply = (r: { connections: any; runtime: any }) => {
    setMasked(r.connections);
    setRuntime(r.runtime);
    const f = toForm(r.connections);
    setBase(f);
    setForm(f);
  };

  useEffect(() => {
    if (blocked) return;
    connectionsApi.get().then(apply).catch((e) => toast.push({ type: "error", msg: e.message })).finally(() => setLoading(false));
    // eslint-disable-next-line
  }, []);

  const dirty = useMemo(() => JSON.stringify(form) !== JSON.stringify(base), [form, base]);

  if (user.role !== "Admin") return <EmptyState icon={<Shield className="h-6 w-6" />} title="เฉพาะผู้ดูแลระบบ" hint="คุณไม่มีสิทธิ์เข้าถึงหน้านี้" />;
  // ค่า SAP แยกตามโหมด จึงตั้งในโหมด Demo ได้ ส่วนแท็บอื่นตั้งได้จากโหมด Production เท่านั้น
  if (user.env === "demo") return (
    <div className="pb-24">
      <PageHeader title="การเชื่อมต่อระบบ" subtitle="DI API SAP ของโหมด Demo · ฐานข้อมูลและ Cloudflare ตั้งได้ในโหมด Production เท่านั้น" />
      <div className="mb-4 inline-flex rounded-xl bg-slate-100 p-1">
        <span className="inline-flex items-center gap-2 rounded-lg bg-white px-4 py-2 text-sm font-semibold text-slate-800 shadow-sm"><Boxes className="h-4 w-4" />DI API SAP</span>
      </div>
      <SapSettings user={user} />
    </div>
  );
  if (loading || !form || !masked) return <Spinner label="กำลังโหลด…" />;

  const save = async () => {
    setSaving(true);
    try {
      const value = {
        ...form,
        production: form.production.supabaseUrl
          ? { ...form.production, serviceKey: form.production.serviceKey || undefined }
          : { supabaseUrl: "", serviceKey: { clear: true } },
        demo: { ...form.demo, serviceKey: form.demo.serviceKey || undefined },
        cloudflare: { ...form.cloudflare, apiToken: form.cloudflare.apiToken || undefined },
        storage: {
          production: { ...form.storage.production, serviceKey: form.storage.production.serviceKey || undefined },
          demo: { ...form.storage.demo, serviceKey: form.storage.demo.serviceKey || undefined },
        },
      };
      apply(await connectionsApi.save(value));
      toast.push({ type: "success", msg: "บันทึกการเชื่อมต่อแล้ว" });
    } catch (e: any) {
      toast.push({ type: "error", msg: e.message });
    } finally {
      setSaving(false);
    }
  };

  const run = async (key: string, fn: () => Promise<any>) => {
    setTesting(key);
    setResults((r) => ({ ...r, [key]: null }));
    try {
      setResults((r) => ({ ...r, [key]: null }));
      const out = await fn();
      setResults((r) => ({ ...r, [key]: out }));
    } catch (e: any) {
      setResults((r) => ({ ...r, [key]: { error: e.message } }));
    } finally {
      setTesting("");
    }
  };

  const setDemo = (patch: Partial<FormValue["demo"]>) => setForm({ ...form, demo: { ...form.demo, ...patch } });
  const setCf = (patch: Partial<FormValue["cloudflare"]>) => setForm({ ...form, cloudflare: { ...form.cloudflare, ...patch } });
  const setExt = (env: DbEnv, list: ExtForm[]) => setForm({ ...form, external: { ...form.external, [env]: list } });

  const tabBtn = (id: TabId, icon: React.ReactNode, label: string) => (
    <button onClick={() => setTab(id)} className={`inline-flex cursor-pointer items-center gap-2 rounded-lg border-none px-4 py-2 text-sm font-semibold transition ${tab === id ? "bg-white text-slate-800 shadow-sm" : "bg-transparent text-slate-500"}`}>{icon}{label}</button>
  );

  // ── ที่เก็บใบงานและรูปภาพ (แยกตามโหมด) ──
  const storageCard = (env: DbEnv) => {
    const st = form.storage[env];
    const set = (patch: Partial<StorageForm>) => setForm({ ...form, storage: { ...form.storage, [env]: { ...st, ...patch } } });
    const rk = `st:${env}`;
    const r = results[rk];
    return (
      <Card className="p-5">
        <h3 className="m-0 mb-1 flex items-center gap-2 text-base font-bold text-slate-800"><HardDrive className="h-[18px] w-[18px] text-brand" />ที่เก็บใบงานและรูปภาพ</h3>
        <p className="mb-4 mt-0 text-xs text-slate-500">ใบเบิก/ใบจ่าย (PDF) และรูปภาพพัสดุของโหมด {env === "demo" ? "Demo" : "Production"} · เปลี่ยนที่เก็บแล้ว ไฟล์เดิมไม่ถูกย้ายให้อัตโนมัติ</p>
        <div className="grid gap-3 md:grid-cols-2">
          <div className="md:col-span-2">
            <Field label="ที่เก็บไฟล์">
              <select className={inputClass} value={st.mode} onChange={(e) => set({ mode: e.target.value as StorageForm["mode"] })}>
                <option value="database">Storage ของโปรเจกต์ Supabase เดียวกับฐานข้อมูลนี้ (ค่าเริ่มต้น)</option>
                <option value="custom">Supabase Storage โปรเจกต์อื่น</option>
              </select>
            </Field>
          </div>
          {st.mode === "custom" && (
            <>
              <Field label="Supabase URL ของที่เก็บไฟล์"><input className={inputClass + " font-mono"} value={st.supabaseUrl} placeholder="https://xxxx.supabase.co" onChange={(e) => set({ supabaseUrl: e.target.value })} /></Field>
              <Field label="Service Role Key ของที่เก็บไฟล์"><SecretInput value={st.serviceKey} onChange={(v) => set({ serviceKey: v })} saved={masked.storage[env].serviceKey} /></Field>
            </>
          )}
          <Field label="บัคเก็ตใบงาน (PDF) — แบบ private"><input className={inputClass + " font-mono"} value={st.docsBucket} onChange={(e) => set({ docsBucket: e.target.value })} /></Field>
          <Field label="บัคเก็ตรูปภาพพัสดุ — แบบ public"><input className={inputClass + " font-mono"} value={st.imagesBucket} onChange={(e) => set({ imagesBucket: e.target.value })} /></Field>
        </div>
        <div className="mt-4">
          <Button size="sm" variant="outline" disabled={testing === rk}
            onClick={() => run(rk, () => connectionsApi.testStorage({ env, ...st, serviceKey: st.serviceKey || undefined }))}>
            <RefreshCw className={`h-3.5 w-3.5 ${testing === rk ? "animate-spin" : ""}`} />ตรวจบัคเก็ต
          </Button>
          {r && (r.error ? (
            <p className="m-0 mt-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">{r.error}</p>
          ) : (
            <div className={`mt-3 rounded-lg border px-3 py-2.5 text-xs ${r.ok ? "border-emerald-200 bg-emerald-50 text-emerald-800" : "border-amber-200 bg-amber-50 text-amber-800"}`}>
              {r.buckets.map((b: any) => (
                <div key={b.kind} className="flex items-center gap-1.5">
                  {b.ok ? <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" /> : <XCircle className="h-3.5 w-3.5 text-rose-600" />}
                  <span className="font-mono">{b.name}</span>
                  <span className="text-slate-500">{b.ok ? (b.public ? "public" : "private") : `ไม่พบบัคเก็ต (${b.error || "error"})`}</span>
                </div>
              ))}
              {!r.ok && <div className="mt-1 text-slate-600">สร้างบัคเก็ตใน Supabase → Storage ก่อน (รูปภาพต้องเป็น public, ใบงานเป็น private)</div>}
            </div>
          ))}
        </div>
      </Card>
    );
  };

  // ── การเชื่อมต่อภายนอก (แยกตามโหมด) ──
  const externalCard = (env: DbEnv) => {
    const list = form.external[env];
    const savedIds = new Set((masked.external[env] ?? []).map((x: any) => x.id));
    const update = (i: number, patch: Partial<ExtForm>) => setExt(env, list.map((x, j) => (j === i ? { ...x, ...patch } : x)));
    return (
      <Card className="p-5">
        <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
          <h3 className="m-0 flex items-center gap-2 text-base font-bold text-slate-800"><Webhook className="h-[18px] w-[18px] text-brand" />การเชื่อมต่อภายนอก</h3>
          <Button size="sm" variant="outline" onClick={() => setExt(env, [...list, { id: `ext-${Date.now().toString(36)}`, name: "", type: "webhook", enabled: true, url: "", token: "", target: "", note: "" }])}>
            <Plus className="h-3.5 w-3.5" />เพิ่มการเชื่อมต่อ
          </Button>
        </div>
        <p className="mb-4 mt-0 text-xs text-slate-500">
          {env === "demo" ? "ใช้เมื่อเข้าสู่ระบบโหมด Demo — แนะนำให้ส่งไปกลุ่ม/ระบบทดสอบ ไม่ใช่ของจริง" : "ใช้เมื่อเข้าสู่ระบบโหมด Production"} · ค่า Token เก็บแบบปิดบัง
        </p>
        {list.length === 0 && <div className="rounded-xl border border-dashed border-slate-200 px-4 py-6 text-center text-sm text-slate-400">ยังไม่มีการเชื่อมต่อภายนอก</div>}
        <div className="flex flex-col gap-3">
          {list.map((x, i) => {
            const savedTok = (masked.external[env] ?? []).find((m: any) => m.id === x.id)?.token as SecretView | undefined;
            const rk = `ext:${env}:${x.id}`;
            return (
              <div key={x.id} className="rounded-xl border border-slate-200 p-4">
                <div className="grid gap-3 md:grid-cols-3">
                  <Field label="ชื่อ"><input className={inputClass} value={x.name} placeholder="เช่น แจ้งเตือนกลุ่มพัสดุ" onChange={(e) => update(i, { name: e.target.value })} /></Field>
                  <Field label="ประเภท">
                    <select className={inputClass} value={x.type} onChange={(e) => update(i, { type: e.target.value as ExtType })}>
                      {(Object.keys(EXT_LABEL) as ExtType[]).map((t) => <option key={t} value={t}>{EXT_LABEL[t]}</option>)}
                    </select>
                  </Field>
                  <Field label="สถานะ">
                    <select className={inputClass} value={x.enabled ? "1" : "0"} onChange={(e) => update(i, { enabled: e.target.value === "1" })}>
                      <option value="1">เปิดใช้งาน</option><option value="0">ปิด</option>
                    </select>
                  </Field>
                  {x.type !== "line" && (
                    <div className="md:col-span-3"><Field label="URL"><input className={inputClass + " font-mono"} value={x.url} placeholder="https://" onChange={(e) => update(i, { url: e.target.value })} /></Field></div>
                  )}
                  <div className={x.type === "line" ? "md:col-span-2" : "md:col-span-3"}>
                    <Field label={x.type === "line" ? "Channel access token" : "Token / API key (ถ้ามี)"}>
                      <SecretInput value={x.token} onChange={(v) => update(i, { token: v })} saved={savedTok} placeholder="ไม่บังคับ" />
                    </Field>
                  </div>
                  {x.type === "line" && (
                    <Field label="ID ผู้รับ (user / group)"><input className={inputClass + " font-mono"} value={x.target} placeholder="Cxxxxxxxx…" onChange={(e) => update(i, { target: e.target.value })} /></Field>
                  )}
                  <div className="md:col-span-3"><Field label="หมายเหตุ"><input className={inputClass} value={x.note} onChange={(e) => update(i, { note: e.target.value })} /></Field></div>
                </div>
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11.5px] text-slate-400">{EXT_HINT[x.type]}</span>
                  <div className="flex gap-2">
                    <Button size="sm" variant="outline" disabled={!savedIds.has(x.id) || dirty || testing === rk} title={dirty ? "บันทึกก่อนแล้วจึงทดสอบ" : undefined}
                      onClick={() => run(rk, () => connectionsApi.testExternal(env, x.id))}>
                      <Send className="h-3.5 w-3.5" />{testing === rk ? "กำลังทดสอบ…" : "ทดสอบส่ง"}
                    </Button>
                    <Button size="sm" variant="ghost" className="text-rose-600 hover:bg-rose-50" onClick={() => setExt(env, list.filter((_, j) => j !== i))}>
                      <Trash2 className="h-3.5 w-3.5" />ลบ
                    </Button>
                  </div>
                </div>
                {results[rk] && (
                  <p className={`m-0 mt-2 rounded-lg px-3 py-2 text-xs ${results[rk].ok ? "bg-emerald-50 text-emerald-800" : "bg-rose-50 text-rose-700"}`}>
                    {results[rk].error || `HTTP ${results[rk].status} · ${results[rk].ms} ms${results[rk].body ? " · " + results[rk].body : ""}`}
                  </p>
                )}
              </div>
            );
          })}
        </div>
      </Card>
    );
  };

  const rt = runtime;

  return (
    <div className="pb-24">
      <PageHeader title="การเชื่อมต่อระบบ" subtitle="ฐานข้อมูล Supabase (Production / Demo), Cloudflare, การเชื่อมต่อภายนอก และ SAP" />

      <div className="mb-4 inline-flex max-w-full flex-wrap gap-1 rounded-xl bg-slate-100 p-1">
        {tabBtn("production", <Database className="h-4 w-4" />, "ฐานข้อมูล Production")}
        {tabBtn("demo", <FlaskConical className="h-4 w-4" />, "ฐานข้อมูล Demo")}
        {tabBtn("cloudflare", <Cloud className="h-4 w-4" />, "Cloudflare")}
        {tabBtn("sap", <Boxes className="h-4 w-4" />, "DI API SAP")}
      </div>

      {tab === "sap" && <SapSettings user={user} />}

      {tab === "production" && (
        <div className="flex flex-col gap-4">
          <Card className="p-5">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
              <h3 className="m-0 flex items-center gap-2 text-base font-bold text-slate-800"><Database className="h-[18px] w-[18px] text-brand" />Supabase (ข้อมูลจริง)</h3>
              <StatusPill ok={!!rt.production.serviceKey.set}>{rt.production.serviceKey.set ? "เชื่อมต่อแล้ว" : "ยังไม่ได้ตั้ง key"}</StatusPill>
            </div>
            <div className="grid gap-3 md:grid-cols-2">
              <Field label="ชื่อที่แสดงในหน้าเข้าสู่ระบบ"><input className={inputClass} value={form.productionLabel} onChange={(e) => setForm({ ...form, productionLabel: e.target.value })} /></Field>
              <Field label="ที่ระบบใช้อยู่ตอนนี้"><input className={inputClass + " font-mono"} value={`${rt.production.supabaseUrl} (${rt.production.source === "settings" ? "ค่าในหน้านี้" : "ค่าใน Cloudflare"})`} readOnly /></Field>
              <Field label="Supabase URL ของฐาน Production">
                <input className={inputClass + " font-mono"} value={form.production.supabaseUrl} placeholder={`${rt.production.cloudflareUrl} (ค่าใน Cloudflare)`}
                  onChange={(e) => setForm({ ...form, production: { ...form.production, supabaseUrl: e.target.value } })} />
              </Field>
              <Field label="Service Role Key ของฐาน Production">
                <SecretInput value={form.production.serviceKey} onChange={(v) => setForm({ ...form, production: { ...form.production, serviceKey: v } })}
                  saved={masked.production.serviceKey} placeholder="eyJhbGciOi… หรือ sb_secret_…" />
              </Field>
            </div>
            <div className="mt-4 flex items-start gap-2 rounded-xl border border-sky-100 bg-sky-50 px-4 py-3 text-xs leading-relaxed text-sky-800">
              <Info className="mt-0.5 h-4 w-4 shrink-0" />
              <div>
                เว้นว่างทั้ง 2 ช่อง = ใช้ฐานใน Cloudflare (SUPABASE_URL ปัจจุบัน {rt.production.cloudflareUrl}) ซึ่งเป็นที่เก็บค่าการเชื่อมต่อของหน้านี้ด้วย ·
                ก่อนบันทึก ระบบจะทดสอบว่าฐานใหม่มีตารางและบัญชี Admin แล้ว (รัน <code>01-schema.sql</code> และ <code>02-initial-data.sql</code> ในฐานใหม่ก่อน) ·
                <b>บันทึกแล้วต้องเข้าสู่ระบบใหม่</b> ด้วยบัญชีของฐานใหม่
              </div>
            </div>
            <div className="mt-4">
              <Button size="sm" variant="outline" disabled={testing === "sb:production"}
                onClick={() => run("sb:production", () => connectionsApi.testSupabase({ env: "production", url: form.production.supabaseUrl || undefined, serviceKey: form.production.serviceKey || undefined }))}>
                <RefreshCw className={`h-3.5 w-3.5 ${testing === "sb:production" ? "animate-spin" : ""}`} />ทดสอบการเชื่อมต่อ
              </Button>
              <TestResult result={results["sb:production"]} />
            </div>
          </Card>
          {storageCard("production")}
          {externalCard("production")}
        </div>
      )}

      {tab === "demo" && (
        <div className="flex flex-col gap-4">
          <Card className="p-5">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
              <h3 className="m-0 flex items-center gap-2 text-base font-bold text-slate-800"><FlaskConical className="h-[18px] w-[18px] text-amber-600" />Supabase (ข้อมูลตัวอย่าง)</h3>
              <StatusPill ok={rt.demo.available}>{rt.demo.available ? "เปิดให้เลือกในหน้าเข้าสู่ระบบ" : "ปิดอยู่"}</StatusPill>
            </div>
            <label className="mb-4 flex cursor-pointer items-center gap-2.5 rounded-xl border border-slate-200 px-4 py-3">
              <input type="checkbox" className="h-4 w-4 accent-[var(--brand)]" checked={form.demo.enabled} onChange={(e) => setDemo({ enabled: e.target.checked })} />
              <span className="text-sm font-semibold text-slate-700">เปิดโหมด Demo</span>
              <span className="text-xs text-slate-500">— หน้าเข้าสู่ระบบจะมีตัวเลือก “ฐานข้อมูล” ให้เลือก Production / Demo</span>
            </label>
            {rt.demo.envOverride && (
              <p className="mb-4 mt-0 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                ตอนนี้ระบบใช้ค่า DEMO_SUPABASE_URL / DEMO_SUPABASE_SERVICE_KEY จาก Cloudflare ({rt.demo.supabaseUrl}) ซึ่งมีผลเหนือค่าในหน้านี้
              </p>
            )}
            <div className="grid gap-3 md:grid-cols-2">
              <Field label="ชื่อที่แสดงในหน้าเข้าสู่ระบบ"><input className={inputClass} value={form.demo.label} onChange={(e) => setDemo({ label: e.target.value })} /></Field>
              <Field label="Supabase URL ของฐาน Demo"><input className={inputClass + " font-mono"} value={form.demo.supabaseUrl} placeholder={`${rt.demo.defaultUrl} (ค่าเริ่มต้น)`} onChange={(e) => setDemo({ supabaseUrl: e.target.value })} /></Field>
              <Field label="โหมดที่เลือกไว้ก่อนในหน้าเข้าสู่ระบบ">
                <select className={inputClass} value={form.defaultEnv} onChange={(e) => setForm({ ...form, defaultEnv: e.target.value as DbEnv })}>
                  <option value="demo">Demo</option>
                  <option value="production">Production</option>
                </select>
              </Field>
              <div className="md:col-span-2">
                <Field label="Service Role Key ของฐาน Demo">
                  <SecretInput value={form.demo.serviceKey} onChange={(v) => setDemo({ serviceKey: v })} saved={masked.demo.serviceKey} placeholder="ไม่ต้องกรอก ถ้าฐาน Demo คือฐานใน Cloudflare (SUPABASE_URL)" />
                </Field>
              </div>
            </div>
            <div className="mt-4">
              <Button size="sm" variant="outline" disabled={testing === "sb:demo"}
                onClick={() => run("sb:demo", () => connectionsApi.testSupabase({ env: "demo", url: form.demo.supabaseUrl || undefined, serviceKey: form.demo.serviceKey || undefined, productionUrl: form.production.supabaseUrl || undefined }))}>
                <RefreshCw className={`h-3.5 w-3.5 ${testing === "sb:demo" ? "animate-spin" : ""}`} />ทดสอบการเชื่อมต่อ
              </Button>
              <TestResult result={results["sb:demo"]} />
            </div>
            <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-xs leading-relaxed text-slate-600">
              <div className="mb-1 font-semibold text-slate-700">เตรียมฐานข้อมูล Demo</div>
              1. สร้างโปรเจกต์ Supabase ใหม่ (แยกจาก Production) · 2. เปิด SQL Editor แล้วรัน <code>install/database/01-schema.sql</code> ·
              3. รัน <code>03-demo-data.sql</code> (ข้อมูลตัวอย่าง: หน่วยงาน ผู้ใช้ และวัสดุ) · 4. คัดลอก Project URL และ service_role key มาใส่ด้านบน กดทดสอบ แล้วบันทึก
            </div>
          </Card>
          {storageCard("demo")}
          {externalCard("demo")}
        </div>
      )}

      {tab === "cloudflare" && (
        <div className="flex flex-col gap-4">
          <Card className="p-5">
            <h3 className="m-0 mb-1 flex items-center gap-2 text-base font-bold text-slate-800"><Cloud className="h-[18px] w-[18px] text-brand" />บัญชี Cloudflare Pages</h3>
            <p className="mb-4 mt-0 text-xs text-slate-500">ใช้ตั้งค่า Secrets และสั่ง deploy ใหม่จากหน้านี้ · API Token ต้องมีสิทธิ์ <b>Account → Cloudflare Pages → Edit</b></p>
            <div className="grid gap-3 md:grid-cols-2">
              <Field label="Account ID"><input className={inputClass + " font-mono"} value={form.cloudflare.accountId} onChange={(e) => setCf({ accountId: e.target.value })} /></Field>
              <Field label="ชื่อโปรเจกต์ Pages"><input className={inputClass + " font-mono"} value={form.cloudflare.projectName} onChange={(e) => setCf({ projectName: e.target.value })} /></Field>
              <div className="md:col-span-2">
                <Field label="API Token"><SecretInput value={form.cloudflare.apiToken} onChange={(v) => setCf({ apiToken: v })} saved={masked.cloudflare.apiToken} /></Field>
              </div>
            </div>
            <div className="mt-4">
              <Button size="sm" variant="outline" disabled={testing === "cf"}
                onClick={() => run("cf", () => connectionsApi.testCloudflare({ accountId: form.cloudflare.accountId, projectName: form.cloudflare.projectName, apiToken: form.cloudflare.apiToken || undefined }))}>
                <RefreshCw className={`h-3.5 w-3.5 ${testing === "cf" ? "animate-spin" : ""}`} />ทดสอบการเชื่อมต่อ
              </Button>
              {results.cf && (results.cf.error ? (
                <p className="m-0 mt-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">{results.cf.error}</p>
              ) : (
                <div className="mt-3 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-xs leading-relaxed text-emerald-800">
                  <div className="font-semibold">เชื่อมต่อสำเร็จ · โปรเจกต์ {results.cf.project}</div>
                  <div>โดเมน: {[results.cf.subdomain, ...(results.cf.domains ?? [])].filter((v, i, a) => v && a.indexOf(v) === i).join(", ")}</div>
                  <div>Branch หลัก: {results.cf.productionBranch} · ตัวแปร Production: {results.cf.productionVars?.join(", ") || "-"}</div>
                  {results.cf.latestDeployment && <div>Deploy ล่าสุด: {new Date(results.cf.latestDeployment.createdOn).toLocaleString("th-TH")} ({results.cf.latestDeployment.stage} {results.cf.latestDeployment.status})</div>}
                </div>
              ))}
            </div>
          </Card>

          <Card className="p-5">
            <h3 className="m-0 mb-1 flex items-center gap-2 text-base font-bold text-slate-800"><KeyRound className="h-[18px] w-[18px] text-brand" />ตั้งค่า Secrets ใน Cloudflare</h3>
            <p className="mb-4 mt-0 text-xs text-slate-500">กรอกเฉพาะค่าที่ต้องการเปลี่ยน (ช่องว่าง = ไม่แก้) · ค่าที่กรอกส่งตรงเข้า Cloudflare ไม่เก็บในฐานข้อมูล · ถ้าเปลี่ยนฐาน Production ระบบจะทดสอบการเชื่อมต่อก่อนส่ง</p>
            <div className="grid gap-3 md:grid-cols-2">
              <Field label="SUPABASE_URL (Production)"><input className={inputClass + " font-mono"} value={push.SUPABASE_URL} placeholder="https://xxxx.supabase.co" onChange={(e) => setPush({ ...push, SUPABASE_URL: e.target.value })} /></Field>
              <Field label="SUPABASE_SERVICE_KEY (Production)"><SecretInput value={push.SUPABASE_SERVICE_KEY} onChange={(v) => setPush({ ...push, SUPABASE_SERVICE_KEY: v })} placeholder="ไม่เปลี่ยน" /></Field>
              <Field label="DEMO_SUPABASE_URL (ไม่บังคับ)"><input className={inputClass + " font-mono"} value={push.DEMO_SUPABASE_URL} placeholder="ใช้ค่าจากแท็บ Demo แทนได้" onChange={(e) => setPush({ ...push, DEMO_SUPABASE_URL: e.target.value })} /></Field>
              <Field label="DEMO_SUPABASE_SERVICE_KEY (ไม่บังคับ)"><SecretInput value={push.DEMO_SUPABASE_SERVICE_KEY} onChange={(v) => setPush({ ...push, DEMO_SUPABASE_SERVICE_KEY: v })} placeholder="ไม่เปลี่ยน" /></Field>
              <div className="md:col-span-2">
                <Field label="SESSION_SECRET (ไม่บังคับ — เปลี่ยนแล้วทุกคนต้องเข้าสู่ระบบใหม่)">
                  <div className="flex gap-2">
                    <SecretInput value={push.SESSION_SECRET} onChange={(v) => setPush({ ...push, SESSION_SECRET: v })} placeholder="ไม่เปลี่ยน" />
                    <Button size="sm" variant="outline" type="button" onClick={() => setPush({ ...push, SESSION_SECRET: randomSecret() })}>สุ่มค่าใหม่</Button>
                  </div>
                </Field>
              </div>
            </div>
            <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2 text-sm text-slate-700">
              <span className="text-xs font-semibold text-slate-500">ตั้งให้:</span>
              <label className="flex cursor-pointer items-center gap-1.5"><input type="checkbox" className="h-4 w-4" checked={pushEnvs.production} onChange={(e) => setPushEnvs({ ...pushEnvs, production: e.target.checked })} />Production</label>
              <label className="flex cursor-pointer items-center gap-1.5"><input type="checkbox" className="h-4 w-4" checked={pushEnvs.preview} onChange={(e) => setPushEnvs({ ...pushEnvs, preview: e.target.checked })} />Preview</label>
              <label className="flex cursor-pointer items-center gap-1.5"><input type="checkbox" className="h-4 w-4" checked={redeploy} onChange={(e) => setRedeploy(e.target.checked)} />Deploy ใหม่ทันทีให้ค่ามีผล</label>
            </div>
            <div className="mt-4">
              <Button
                disabled={applying || !masked.cloudflare.apiToken.set && !form.cloudflare.apiToken}
                onClick={async () => {
                  const names = Object.entries(push).filter(([, v]) => v.trim()).map(([k]) => k);
                  if (!names.length && !redeploy) return toast.push({ type: "error", msg: "ยังไม่ได้กรอกค่าที่จะเปลี่ยน" });
                  if (!(await confirmDialog(`ส่งค่า ${names.join(", ") || "(ไม่มี)"} ไป Cloudflare${redeploy ? " แล้ว deploy ใหม่" : ""}?`, { ok: "ส่งค่า" }))) return;
                  setApplying(true);
                  try {
                    const r = await connectionsApi.applyCloudflare({
                      accountId: form.cloudflare.accountId, projectName: form.cloudflare.projectName, apiToken: form.cloudflare.apiToken || undefined,
                      secrets: push, redeploy,
                      environments: (Object.keys(pushEnvs) as ("production" | "preview")[]).filter((k) => pushEnvs[k]),
                    });
                    toast.push({ type: "success", msg: `อัปเดต ${r.updated.join(", ") || "-"} แล้ว${r.deployment ? " · กำลัง deploy ใหม่ (ประมาณ 1–2 นาที)" : ""}` });
                    setPush({ SUPABASE_URL: "", SUPABASE_SERVICE_KEY: "", SESSION_SECRET: "", DEMO_SUPABASE_URL: "", DEMO_SUPABASE_SERVICE_KEY: "" });
                  } catch (e: any) {
                    toast.push({ type: "error", msg: e.message });
                  } finally {
                    setApplying(false);
                  }
                }}
              >
                <Cloud className="h-4 w-4" />{applying ? "กำลังส่ง…" : "ส่งค่าไป Cloudflare"}
              </Button>
              {!masked.cloudflare.apiToken.set && <span className="ml-3 text-xs text-slate-500">บันทึก Account ID และ API Token ด้านบนก่อน</span>}
            </div>
          </Card>
        </div>
      )}

      <div className="pointer-events-none fixed inset-x-0 bottom-20 z-20 flex justify-center px-4 lg:bottom-6">
        {dirty && (
          <div className="pointer-events-auto flex flex-wrap items-center gap-3 rounded-2xl border border-slate-200 bg-white px-4 py-2.5 shadow-lg">
            <span className="text-sm text-slate-600"><Plug className="mr-1 inline h-4 w-4" />มีการแก้ไขที่ยังไม่บันทึก</span>
            <Button variant="outline" size="sm" onClick={() => setForm(base)}>ยกเลิก</Button>
            <Button size="sm" onClick={save} disabled={saving}><Save className="h-3.5 w-3.5" />{saving ? "กำลังบันทึก…" : "บันทึก"}</Button>
          </div>
        )}
      </div>
    </div>
  );
}
