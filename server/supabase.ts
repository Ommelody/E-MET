import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { config } from "./config";

/**
 * Supabase admin client — ใช้ service_role key จึง "ข้าม RLS" ทั้งหมด
 * ใช้ได้เฉพาะฝั่งเซิร์ฟเวอร์ (Cloudflare Worker) เท่านั้น ห้ามนำ key นี้ไป frontend
 *
 * สร้างแบบ lazy เพราะบน Cloudflare ค่า env จะมีให้อ่านตอนมี request เข้ามาแล้วเท่านั้น
 */
let client: SupabaseClient | null = null;

function getClient(): SupabaseClient {
  if (!client) {
    client = createClient(config.supabaseUrl, config.supabaseServiceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }
  return client;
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
