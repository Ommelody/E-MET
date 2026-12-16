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

/** ฐานข้อมูล production เสมอ ไม่ว่า request จะอยู่โหมดไหน (ใช้เก็บค่าการเชื่อมต่อ) */
export function prodDb(): SupabaseClient {
  return clientFor(config.supabaseUrl, config.supabaseServiceKey);
}

// ค่าการเชื่อมต่อฐาน demo ที่ resolve แล้ว (ตั้งโดย lib/connections.ts ก่อนเริ่ม request โหมด demo)
let demoTarget: { url: string; key: string } | null = null;
export function setDemoTarget(t: { url: string; key: string } | null) {
  demoTarget = t;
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
