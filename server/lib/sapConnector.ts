/** ส่วนที่ใช้ร่วมกันของข้อมูลจาก SAP: ค่าที่เก็บใน app_settings และการตรวจรหัสเชื่อมต่อของโปรแกรมตัวกลาง */
import type { Req, Res } from "./router";
import { db } from "../supabase";
import { logAudit } from "./audit";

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

// ── หน่วยนับ SAP ↔ E-MET (ใช้ร่วมกันทั้งใบรับสินค้าและใบเบิก) ──────────
const FACTORS_KEY = "sap_unit_factors";
export interface UnitFactors {
  /** รหัสพัสดุ -> 1 หน่วย SAP = กี่หน่วย E-MET (ใช้ได้เมื่อหน่วยทั้งสองฝั่งยังเป็นชื่อเดิม) */
  items: Record<string, { sapUnit: string; emetUnit: string; factor: number }>;
  /** "หน่วย SAP|หน่วย E-MET" ที่เป็นหน่วยเดียวกันแต่เขียนต่างกัน เช่น "ea|ชิ้น" */
  same: Record<string, true>;
}
export const norm = (s: string | null | undefined) => String(s ?? "").replace(/\s+/g, "").toLowerCase();

export async function loadFactors(): Promise<UnitFactors> {
  const saved = await readKey<UnitFactors>(FACTORS_KEY);
  return { items: saved?.items ?? {}, same: saved?.same ?? {} };
}
/** 1 หน่วย SAP = กี่หน่วย E-MET (null = ยังไม่ได้กำหนด) */
export function factorOf(factors: UnitFactors, code: string, sapUnit: string, emetUnit: string | null): number | null {
  const sap = norm(sapUnit), emet = norm(emetUnit);
  if (sap === emet) return 1;
  const own = factors.items[norm(code)];
  if (own && own.sapUnit === sap && own.emetUnit === emet) return own.factor;
  return factors.same[`${sap}|${emet}`] ? 1 : null;
}
export const validFactor = (n: unknown): n is number => typeof n === "number" && n > 0 && n <= 100000;
/** จำการแปลงหน่วย  allItems + factor 1 = สองหน่วยนี้คือหน่วยเดียวกันสำหรับพัสดุทุกรายการ */
export async function saveFactor(code: string, sapUnit: string, emetUnit: string | null, factor: number, allItems: boolean) {
  const factors = await loadFactors();
  if (allItems && factor === 1) {
    factors.same[`${norm(sapUnit)}|${norm(emetUnit)}`] = true;
    delete factors.items[norm(code)];
  } else {
    factors.items[norm(code)] = { sapUnit: norm(sapUnit), emetUnit: norm(emetUnit), factor };
  }
  await writeKey(FACTORS_KEY, factors);
  logAudit({
    action: "SAP_UNIT_FACTOR", entityType: "inventory", entityId: code,
    detail: `แปลงหน่วย SAP: 1 ${sapUnit || "(ว่าง)"} = ${factor} ${emetUnit || "(ว่าง)"}${allItems && factor === 1 ? " (ทุกพัสดุ)" : ""}`,
  });
}
