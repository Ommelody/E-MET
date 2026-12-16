/**
 * การยืนยันตัวตนผู้ใช้ฝั่งเซิร์ฟเวอร์ (session)
 *
 * - เข้าสู่ระบบสำเร็จ → เซิร์ฟเวอร์ออกโทเคนที่ลงลายมือชื่อ (HMAC-SHA256) แล้วเก็บใน cookie แบบ HttpOnly
 *   (JavaScript ในหน้าเว็บอ่านไม่ได้, ส่งไปกับทุก request ของ /api อัตโนมัติ รวมถึงลิงก์เปิดเอกสาร)
 * - ทุก request ที่ไม่ใช่เส้นทางสาธารณะ ต้องมีโทเคนที่ถูกต้อง ไม่หมดอายุ และบัญชียัง "active"
 * - ตัวตน (username / ชื่อ / แผนก / สิทธิ์) อ่านจากฐานข้อมูลตามโทเคน — ไม่เชื่อค่าที่หน้าเว็บส่งมาอีกต่อไป
 *
 * กุญแจลงลายมือชื่อ: ใช้ SESSION_SECRET ถ้าตั้งไว้ ไม่เช่นนั้นสร้างจาก SUPABASE_SERVICE_KEY
 * (จึงไม่ต้องตั้งค่าเพิ่มตอนติดตั้ง — เปลี่ยน key เมื่อไรทุกคนจะต้องเข้าสู่ระบบใหม่)
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { config, readOptional } from "../config";
import { db } from "../supabase";
import { runInEnv, type DbEnv } from "./dbEnv";
import { prepareEnv } from "./connections";

export type Role = "Admin" | "Manager" | "Staff" | "User";
export interface SessionUser {
  username: string;
  name: string;
  department: string;
  role: Role;
}

export const COOKIE_NAME = "emat_session";
/** อายุโทเคน: ไม่ได้ใช้งานเกิน 7 วันต้องเข้าสู่ระบบใหม่ (ใช้งานต่อเนื่องจะต่ออายุให้อัตโนมัติ) */
export const SESSION_TTL_SEC = 7 * 24 * 3600;
const RENEW_AFTER_SEC = 12 * 3600;

export const STAFF_ROLES: Role[] = ["Admin", "Manager", "Staff"];
export const isStaff = (u?: SessionUser | null) => !!u && STAFF_ROLES.includes(u.role);

const enc = new TextEncoder();
let keyCache: { src: string; key: CryptoKey } | null = null;

async function signingKey(): Promise<CryptoKey> {
  const src = readOptional("SESSION_SECRET") || `emat-session-v1:${config.supabaseServiceKey}`;
  if (keyCache?.src === src) return keyCache.key;
  const raw = await crypto.subtle.digest("SHA-256", enc.encode(src));
  const key = await crypto.subtle.importKey("raw", raw, { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
  keyCache = { src, key };
  return key;
}

const b64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const fromB64url = (s: string) => {
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
};

/** e = โหมดฐานข้อมูล ("demo" เท่านั้นที่ระบุ — ไม่มีค่า = production เพื่อให้ session เดิมใช้ต่อได้) */
interface Claims { u: string; iat: number; exp: number; e?: "demo" }

export async function signSession(username: string, env: DbEnv = "production"): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const claims: Claims = { u: username, iat: now, exp: now + SESSION_TTL_SEC };
  if (env === "demo") claims.e = "demo";
  const payload = b64url(enc.encode(JSON.stringify(claims)));
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", await signingKey(), enc.encode(payload)));
  return `${payload}.${b64url(sig)}`;
}

export async function verifySession(token: string | undefined | null): Promise<Claims | null> {
  if (!token) return null;
  const [payload, sig] = token.split(".");
  if (!payload || !sig) return null;
  try {
    const ok = await crypto.subtle.verify("HMAC", await signingKey(), fromB64url(sig), enc.encode(payload));
    if (!ok) return null;
    const claims = JSON.parse(new TextDecoder().decode(fromB64url(payload))) as Claims;
    if (!claims?.u || typeof claims.exp !== "number" || claims.exp < Date.now() / 1000) return null;
    return claims;
  } catch {
    return null;
  }
}

export function readCookie(headers: Headers, name = COOKIE_NAME): string | null {
  const raw = headers.get("Cookie") || "";
  for (const part of raw.split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return null;
}

export function sessionCookie(token: string, secure: boolean) {
  return `${COOKIE_NAME}=${token}; Path=/api; HttpOnly; SameSite=Lax; Max-Age=${SESSION_TTL_SEC}${secure ? "; Secure" : ""}`;
}
export function clearSessionCookie(secure: boolean) {
  return `${COOKIE_NAME}=; Path=/api; HttpOnly; SameSite=Lax; Max-Age=0${secure ? "; Secure" : ""}`;
}

// ── โหลดข้อมูลผู้ใช้จากฐานข้อมูล (แคชสั้น ๆ ต่อ isolate เพื่อลดการเรียกซ้ำ) ──
const USER_CACHE_MS = 15_000;
const userCache = new Map<string, { at: number; user: (SessionUser & { status: string }) | null }>();

async function loadUser(username: string, env: DbEnv) {
  const ck = `${env}:${username}`;
  const hit = userCache.get(ck);
  if (hit && Date.now() - hit.at < USER_CACHE_MS) return hit.user;
  const { data, error } = await db.from("users").select("username,name,department,role,status").eq("username", username).maybeSingle();
  if (error) throw new Error(error.message);
  const user = (data as any) ?? null;
  userCache.set(ck, { at: Date.now(), user });
  if (userCache.size > 500) userCache.delete(userCache.keys().next().value as string);
  return user as (SessionUser & { status: string }) | null;
}

/** ล้างแคชเมื่อแก้ไขผู้ใช้ (เปลี่ยนสิทธิ์/ปิดบัญชี จะมีผลทันทีใน isolate นี้) */
export function forgetUser(username?: string) {
  if (username) {
    userCache.delete(`production:${username}`);
    userCache.delete(`demo:${username}`);
  } else userCache.clear();
}

export type AuthResult =
  | { ok: true; user: SessionUser; renew: boolean; env: DbEnv }
  | { ok: false; status: 401 | 403; error: string };

export async function authenticate(headers: Headers): Promise<AuthResult> {
  const claims = await verifySession(readCookie(headers));
  if (!claims) return { ok: false, status: 401, error: "กรุณาเข้าสู่ระบบอีกครั้ง" };
  const env: DbEnv = claims.e === "demo" ? "demo" : "production";
  if (!(await prepareEnv(env))) return { ok: false, status: 401, error: "โหมด Demo ถูกปิดใช้งานแล้ว กรุณาเข้าสู่ระบบใหม่" };
  const u = await runInEnv(env, () => loadUser(claims.u, env));
  if (!u) return { ok: false, status: 401, error: "ไม่พบบัญชีผู้ใช้ กรุณาเข้าสู่ระบบใหม่" };
  if (u.status !== "active") return { ok: false, status: 401, error: "บัญชีนี้ถูกปิดการใช้งาน กรุณาติดต่อผู้ดูแลระบบ" };
  const user: SessionUser = { username: u.username, name: u.name, department: u.department, role: u.role };
  return { ok: true, user, env, renew: Date.now() / 1000 - claims.iat > RENEW_AFTER_SEC };
}

// ── ผู้ใช้ของ request ปัจจุบัน (ใช้ใน logAudit โดยไม่ต้องส่งต่อเอง) ──
const current = new AsyncLocalStorage<{ user: SessionUser | null; ip?: string }>();
export function runAsUser<T>(user: SessionUser | null, ip: string | undefined, fn: () => T): T {
  return current.run({ user, ip }, fn);
}
export function currentUser(): SessionUser | null {
  return current.getStore()?.user ?? null;
}
export function currentIp(): string | undefined {
  return current.getStore()?.ip;
}
