/**
 * การตั้งค่าการเชื่อมต่อระบบ (เมนู "การเชื่อมต่อระบบ" — Admin โหมด Production เท่านั้น)
 *
 * เก็บใน app_settings key "connections" ของ "ฐานข้อมูล production" เสมอ:
 *  - demo:       เปิด/ปิดโหมด Demo, ชื่อที่แสดง, Supabase URL + service key ของฐาน Demo
 *  - cloudflare: Account ID, ชื่อโปรเจกต์ Pages, API token (ใช้ตั้ง Secrets + deploy ใหม่จากหน้าเว็บ)
 *  - external:   การเชื่อมต่อภายนอก (Webhook / LINE Messaging API / API อื่น ๆ) แยกตามโหมด production / demo
 *
 * ค่าลับ (service key, API token, token ภายนอก) ส่งกลับหน้าเว็บแบบปิดบังเสมอ (เห็นแค่ 4 ตัวท้าย)
 * ค่าการเชื่อมต่อของ Production เอง (SUPABASE_URL / SUPABASE_SERVICE_KEY) อยู่ใน Cloudflare Secrets
 * — เปลี่ยนได้จากแท็บ Cloudflare (ส่งค่าเข้า Cloudflare แล้ว deploy ใหม่) ไม่เก็บลงฐานข้อมูล
 */
import { readOptional } from "../config";
import { prodDb, setDemoTarget } from "../supabase";
import type { DbEnv } from "./dbEnv";

export const CONNECTIONS_KEY = "connections";

export type ExternalType = "webhook" | "line" | "api";
export interface ExternalConn {
  id: string;
  name: string;
  type: ExternalType;
  enabled: boolean;
  url: string;
  token: string; // ลับ
  target: string; // เช่น LINE user/group id
  note: string;
}
export interface Connections {
  productionLabel: string;
  demo: { enabled: boolean; label: string; supabaseUrl: string; serviceKey: string /* ลับ */ };
  cloudflare: { accountId: string; projectName: string; apiToken: string /* ลับ */ };
  external: Record<DbEnv, ExternalConn[]>;
}

export const DEFAULT_CONNECTIONS: Connections = {
  productionLabel: "Production (ข้อมูลจริง)",
  demo: { enabled: false, label: "Demo (ข้อมูลตัวอย่าง)", supabaseUrl: "", serviceKey: "" },
  cloudflare: { accountId: "", projectName: "e-met", apiToken: "" },
  external: { production: [], demo: [] },
};

const str = (v: unknown, max = 500) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const EXT_TYPES: ExternalType[] = ["webhook", "line", "api"];

function normExternal(list: unknown): ExternalConn[] {
  if (!Array.isArray(list)) return [];
  return list.slice(0, 30).map((x: any, i) => ({
    id: str(x?.id, 40) || `ext-${Date.now().toString(36)}-${i}`,
    name: str(x?.name, 100),
    type: EXT_TYPES.includes(x?.type) ? x.type : "webhook",
    enabled: x?.enabled !== false,
    url: str(x?.url, 1000),
    token: str(x?.token, 2000),
    target: str(x?.target, 200),
    note: str(x?.note, 500),
  }));
}

export function normalizeConnections(v: any): Connections {
  const d = DEFAULT_CONNECTIONS;
  return {
    productionLabel: str(v?.productionLabel, 60) || d.productionLabel,
    demo: {
      enabled: !!v?.demo?.enabled,
      label: str(v?.demo?.label, 60) || d.demo.label,
      supabaseUrl: str(v?.demo?.supabaseUrl).replace(/\/+$/, ""),
      serviceKey: str(v?.demo?.serviceKey, 2000),
    },
    cloudflare: {
      accountId: str(v?.cloudflare?.accountId, 64),
      projectName: str(v?.cloudflare?.projectName, 100) || d.cloudflare.projectName,
      apiToken: str(v?.cloudflare?.apiToken, 200),
    },
    external: { production: normExternal(v?.external?.production), demo: normExternal(v?.external?.demo) },
  };
}

// ── อ่าน/แคชค่าจากฐาน production ───────────────────────────────
const CACHE_MS = 30_000;
let cache: { at: number; value: Connections } | null = null;

export async function getConnections(fresh = false): Promise<Connections> {
  if (!fresh && cache && Date.now() - cache.at < CACHE_MS) return cache.value;
  const { data, error } = await prodDb().from("app_settings").select("value").eq("key", CONNECTIONS_KEY).maybeSingle();
  if (error) throw new Error(error.message);
  const value = normalizeConnections((data as any)?.value ?? {});
  cache = { at: Date.now(), value };
  return value;
}

export async function saveConnections(value: Connections) {
  const { error } = await prodDb()
    .from("app_settings")
    .upsert({ key: CONNECTIONS_KEY, value, updated_at: new Date().toISOString() }, { onConflict: "key" });
  if (error) throw new Error(error.message);
  cache = { at: Date.now(), value };
}

// ── ฐานข้อมูล Demo ที่ใช้งานจริง ─────────────────────────────────
// ลำดับ: ตัวแปรแวดล้อม DEMO_SUPABASE_URL / DEMO_SUPABASE_SERVICE_KEY (ถ้าตั้งใน Cloudflare) → ค่าที่บันทึกในหน้าตั้งค่า
export interface DemoInfo {
  available: boolean;
  label: string;
  source: "env" | "settings" | "none";
  url?: string;
  key?: string;
}

export async function demoInfo(): Promise<DemoInfo> {
  const envUrl = readOptional("DEMO_SUPABASE_URL");
  const envKey = readOptional("DEMO_SUPABASE_SERVICE_KEY");
  let c: Connections = DEFAULT_CONNECTIONS;
  try {
    c = await getConnections();
  } catch {
    /* ตาราง/ฐาน production มีปัญหา — ใช้ค่า env อย่างเดียว */
  }
  const label = c.demo.label;
  if (envUrl && envKey) return { available: true, label, source: "env", url: envUrl.replace(/\/+$/, ""), key: envKey };
  if (c.demo.enabled && c.demo.supabaseUrl && c.demo.serviceKey)
    return { available: true, label, source: "settings", url: c.demo.supabaseUrl, key: c.demo.serviceKey };
  return { available: false, label, source: "none" };
}

/** เรียกก่อนเริ่มทำงานของ request: เตรียม client ของฐาน demo (ไม่ throw — ถ้าใช้ไม่ได้ db จะแจ้ง error เอง) */
export async function prepareEnv(env: DbEnv): Promise<boolean> {
  if (env !== "demo") return true;
  const info = await demoInfo();
  setDemoTarget(info.available && info.url && info.key ? { url: info.url, key: info.key } : null);
  return info.available;
}

// ── ปิดบังค่าลับก่อนส่งให้หน้าเว็บ ─────────────────────────────
export interface SecretView { set: boolean; hint: string }
export const maskSecret = (v: string): SecretView => ({ set: !!v, hint: v ? "••••" + v.slice(-4) : "" });

export function maskedConnections(c: Connections) {
  return {
    ...c,
    demo: { ...c.demo, serviceKey: maskSecret(c.demo.serviceKey) },
    cloudflare: { ...c.cloudflare, apiToken: maskSecret(c.cloudflare.apiToken) },
    external: {
      production: c.external.production.map((x) => ({ ...x, token: maskSecret(x.token) })),
      demo: c.external.demo.map((x) => ({ ...x, token: maskSecret(x.token) })),
    },
  };
}

/**
 * รวมค่าที่หน้าเว็บส่งมากับค่าเดิม: ช่องลับที่เว้นว่าง = ใช้ค่าเดิม, ส่ง { clear: true } = ลบค่า
 * (หน้าเว็บไม่เคยได้รับค่าลับจริง จึงส่งกลับมาเฉพาะเมื่อผู้ใช้พิมพ์ค่าใหม่)
 */
export function mergeConnections(before: Connections, input: any): Connections {
  const secret = (incoming: any, old: string) => {
    if (incoming && typeof incoming === "object" && incoming.clear) return "";
    if (typeof incoming === "string" && incoming.trim()) return incoming.trim();
    return old;
  };
  const extMerge = (env: DbEnv) =>
    (Array.isArray(input?.external?.[env]) ? input.external[env] : before.external[env]).map((x: any) => {
      const old = before.external[env].find((o) => o.id === x?.id);
      return { ...x, token: secret(x?.token, old?.token ?? "") };
    });
  return normalizeConnections({
    productionLabel: input?.productionLabel ?? before.productionLabel,
    demo: {
      ...before.demo,
      ...(input?.demo ?? {}),
      serviceKey: secret(input?.demo?.serviceKey, before.demo.serviceKey),
    },
    cloudflare: {
      ...before.cloudflare,
      ...(input?.cloudflare ?? {}),
      apiToken: secret(input?.cloudflare?.apiToken, before.cloudflare.apiToken),
    },
    external: { production: extMerge("production"), demo: extMerge("demo") },
  });
}
