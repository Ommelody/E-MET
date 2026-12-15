#!/usr/bin/env node
// สร้างรหัสผ่านแบบเข้ารหัส (PBKDF2-SHA256) ให้ตรงกับที่ระบบใช้ แล้วพิมพ์คำสั่ง SQL สำหรับตั้งรหัสผ่านให้ผู้ใช้
// ใช้:  node hash-password.mjs <ชื่อผู้ใช้> <รหัสผ่านใหม่>
// ตัวอย่าง: node hash-password.mjs admin MyNewP@ss2026
// แล้วนำบรรทัด UPDATE ที่ได้ไปรันใน Supabase → SQL Editor
// (ใช้กรณีลืมรหัสผ่าน Admin และไม่มี Admin คนอื่นช่วยรีเซ็ตให้)
import { webcrypto as crypto } from "node:crypto";

const [, , username, password] = process.argv;
if (!username || !password) {
  console.error("ใช้: node hash-password.mjs <ชื่อผู้ใช้> <รหัสผ่านใหม่>");
  process.exit(1);
}
const ITERATIONS = 20000;
const salt = crypto.getRandomValues(new Uint8Array(16));
const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
const bits = new Uint8Array(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: ITERATIONS }, key, 256));
const b64 = (u) => Buffer.from(u).toString("base64");
const hash = `pbkdf2_sha256$${ITERATIONS}$${b64(salt)}$${b64(bits)}`;
const esc = (s) => s.replace(/'/g, "''");
console.log(`update public.users set password = '${hash}', status = 'active', updated_at = now() where username = '${esc(username)}';`);
