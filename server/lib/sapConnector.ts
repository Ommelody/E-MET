/** ส่วนที่ใช้ร่วมกันของข้อมูลจาก SAP: ค่าที่เก็บใน app_settings และการตรวจรหัสเชื่อมต่อของโปรแกรมตัวกลาง */
import type { Req, Res } from "./router";
import { db } from "../supabase";

export const CONNECTOR_KEY = "sap_connector";
export const PAGE = 1000; // จำนวนแถวสูงสุดต่อครั้งของ Supabase Data API

export interface ConnectorInfo {
  tokenHash: string;
  hint: string;
  createdAt: string;
  createdBy: string;
}

export const text = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");

export async function readKey<T>(key: string): Promise<T | null> {
  const { data, error } = await db.from("app_settings").select("value").eq("key", key).maybeSingle();
  if (error) throw new Error(error.message);
  return ((data as any)?.value as T) ?? null;
}
export async function writeKey(key: string, value: unknown) {
  const { error } = await db
    .from("app_settings")
    .upsert({ key, value, updated_at: new Date().toISOString() }, { onConflict: "key" });
  if (error) throw new Error(error.message);
}

export const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
export const sha256 = async (s: string) => hex(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s))));

/** ตรวจรหัสเชื่อมต่อของโปรแกรมตัวกลาง — ไม่ผ่านจะตอบ 401 แล้วคืน false */
export async function requireConnector(req: Req, res: Res): Promise<boolean> {
  const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "").trim();
  if (token) {
    const info = await readKey<ConnectorInfo>(CONNECTOR_KEY);
    if (info?.tokenHash && info.tokenHash === (await sha256(token))) return true;
  }
  res.status(401).json({ error: "รหัสเชื่อมต่อไม่ถูกต้องหรือถูกยกเลิกแล้ว" });
  return false;
}

/** อ่านทุกแถวของ query ทีละหน้า (query ต้องเรียงลำดับแน่นอน) */
export async function allRows(page: (from: number, to: number) => PromiseLike<{ data: any[] | null; error: any }>): Promise<any[]> {
  const out: any[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await page(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    out.push(...(data ?? []));
    if (!data || data.length < PAGE) return out;
  }
}
export const allInventory = (columns: string) =>
  allRows((from, to) => db.from("inventory").select(columns).order("id").range(from, to) as any);
