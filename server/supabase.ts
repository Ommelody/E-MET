import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { config } from "./config";
import { currentEnv } from "./lib/dbEnv";

/**
 * Supabase admin client — ใช้ service_role key จึง "ข้าม RLS" ทั้งหมด
 * ใช้ได้เฉพาะฝั่งเซิร์ฟเวอร์ (Pages Functions) เท่านั้น ห้ามนำ key นี้ไป frontend
 *
 * สร้างแบบ lazy เพราะบน Cloudflare ค่า env จะมีให้อ่านตอนมี request เข้ามาแล้วเท่านั้น
 *
 * มี 2 ฐานข้อมูล:
 *  - production: SUPABASE_URL / SUPABASE_SERVICE_KEY (Cloudflare Secrets)
 *  - demo: ตั้งค่าในเมนู "การเชื่อมต่อระบบ" หรือ DEMO_SUPABASE_URL / DEMO_SUPABASE_SERVICE_KEY
 * `db` เลือกฐานข้อมูลตามโหมดของ request ปัจจุบัน (ดู lib/dbEnv.ts) — โหมด demo จะไม่ย้อนไปใช้ production เด็ดขาด
 */
const clients = new Map<string, SupabaseClient>();

export function clientFor(url: string, key: string): SupabaseClient {
  const id = `${url}|${key}`;
  let c = clients.get(id);
  if (!c) {
    c = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
    if (clients.size > 8) clients.clear();
    clients.set(id, c);
  }
  return c;
}

/**
 * ฐานที่เก็บค่าการเชื่อมต่อ (app_settings.connections) = SUPABASE_URL / SUPABASE_SERVICE_KEY ใน Cloudflare เสมอ
 * ใช้เริ่มต้นระบบ ก่อนรู้ว่าฐานข้อมูล Production / Demo จริงอยู่ที่ไหน
 */
export function configDb(): SupabaseClient {
  return clientFor(config.supabaseUrl, config.supabaseServiceKey);
}

// ค่าการเชื่อมต่อที่ resolve แล้ว (ตั้งโดย lib/connections.ts ก่อนเริ่มแต่ละ request)
type Target = { url: string; key: string };
let demoTarget: Target | null = null;
let prodTarget: Target | null = null; // null = ใช้ฐานเดียวกับ configDb
export function setDemoTarget(t: Target | null) {
  demoTarget = t;
}
export function setProdTarget(t: Target | null) {
  prodTarget = t;
}

/** ฐานข้อมูล Production (ค่าในเมนู "การเชื่อมต่อระบบ" ถ้าตั้งไว้ ไม่เช่นนั้น = ฐานใน Cloudflare) */
export function prodDb(): SupabaseClient {
  return prodTarget ? clientFor(prodTarget.url, prodTarget.key) : configDb();
}

function getClient(): SupabaseClient {
  if (currentEnv() === "demo") {
    if (!demoTarget) throw new Error("ยังไม่ได้ตั้งค่าฐานข้อมูล Demo — ผู้ดูแลระบบตั้งค่าได้ที่เมนู \"การเชื่อมต่อระบบ\"");
    return clientFor(demoTarget.url, demoTarget.key);
  }
  return prodDb();
}

export const db = new Proxy({} as SupabaseClient, {
  get(_target, prop) {
    const c = getClient() as any;
    const value = c[prop];
    return typeof value === "function" ? value.bind(c) : value;
  },
});

/** helper: โยน error เมื่อ query ล้มเหลว เพื่อให้ route จับได้ที่เดียว */
export function unwrap<T>(res: { data: T; error: any }): T {
  if (res.error) throw new Error(res.error.message || "Supabase query failed");
  return res.data;
}
