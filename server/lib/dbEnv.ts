/**
 * โหมดฐานข้อมูลของ request ปัจจุบัน: "production" (ข้อมูลจริง) หรือ "demo" (ข้อมูลตัวอย่าง)
 *
 * - ผู้ใช้ที่เข้าสู่ระบบแล้ว: โหมดอ่านจาก session cookie ที่เซิร์ฟเวอร์ลงลายมือชื่อไว้ (เปลี่ยนเองจากหน้าเว็บไม่ได้)
 * - เส้นทางสาธารณะ (เข้าสู่ระบบ / ลงทะเบียน / รายชื่อแผนก): อ่านจาก header X-Emet-Env ที่หน้าล็อกอินส่งมา
 * - ค่าเริ่มต้นคือ production เสมอ
 */
import { AsyncLocalStorage } from "node:async_hooks";

export type DbEnv = "production" | "demo";
export const ENV_HEADER = "X-Emet-Env";

const store = new AsyncLocalStorage<DbEnv>();

export function runInEnv<T>(env: DbEnv, fn: () => T): T {
  return store.run(env, fn);
}
export function currentEnv(): DbEnv {
  return store.getStore() ?? "production";
}
export function parseEnv(v: unknown): DbEnv {
  return typeof v === "string" && v.trim().toLowerCase() === "demo" ? "demo" : "production";
}
