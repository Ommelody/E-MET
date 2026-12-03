/**
 * รหัสผ่าน — ใช้ PBKDF2-SHA256 ผ่าน WebCrypto (crypto.subtle) ซึ่งทำงานแบบ native บน Cloudflare
 * ใช้ CPU เพียงไม่กี่ ms ต่อครั้ง จึงอยู่ในลิมิต 10 ms ของแผน Workers Free ได้
 *
 * รูปแบบที่เก็บใน DB:  pbkdf2_sha256$<iterations>$<salt base64>$<hash base64>
 *
 * รองรับรูปแบบเก่าระหว่างช่วงเปลี่ยนผ่าน (ล็อกอินสำเร็จแล้วจะอัปเกรดเป็น PBKDF2 ให้อัตโนมัติ):
 * - "hashed_" + plaintext  (ระบบเก่ามาก)
 * - bcrypt ("$2a$"/"$2b$")  — ตรวจได้ แต่ใช้ CPU ~80–300 ms จึงอาจเกินลิมิตแผนฟรี
 *   ถ้าผู้ใช้กลุ่มนี้ล็อกอินไม่ได้ ให้ Admin รีเซ็ตรหัสผ่านให้ (จะถูกเก็บเป็น PBKDF2 ทันที)
 */

const PREFIX = "pbkdf2_sha256";
// ~3 ms CPU บน Cloudflare — ปรับเพิ่มได้ภายหลัง (ค่าถูกเก็บในแต่ละ hash ของเดิมยังตรวจได้; Cloudflare รับสูงสุด 100000)
const ITERATIONS = 20000;
const SALT_BYTES = 16;
const KEY_BITS = 256;
const LEGACY_PREFIX = "hashed_";

const enc = new TextEncoder();

function toB64(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}

function fromB64(b64: string): Uint8Array {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

async function derive(plain: string, salt: Uint8Array, iterations: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey("raw", enc.encode(plain), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations }, key, KEY_BITS);
  return new Uint8Array(bits);
}

function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

export async function hashPassword(plain: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(SALT_BYTES));
  const hash = await derive(plain, salt, ITERATIONS);
  return `${PREFIX}$${ITERATIONS}$${toB64(salt)}$${toB64(hash)}`;
}

function isPbkdf2(stored: string): boolean {
  return stored.startsWith(PREFIX + "$");
}

function isBcryptHash(stored: string): boolean {
  return /^\$2[aby]\$/.test(stored);
}

/** true ถ้ารหัสผ่านที่กรอกตรงกับที่เก็บไว้ (รองรับ PBKDF2, bcrypt และ legacy) */
export async function verifyPassword(plain: string, stored: string): Promise<boolean> {
  if (!stored) return false;
  if (isPbkdf2(stored)) {
    const [, iter, saltB64, hashB64] = stored.split("$");
    const iterations = parseInt(iter, 10);
    if (!iterations || !saltB64 || !hashB64) return false;
    const actual = await derive(plain, fromB64(saltB64), iterations);
    return timingSafeEqual(actual, fromB64(hashB64));
  }
  if (isBcryptHash(stored)) {
    // โหลดเฉพาะเมื่อเจอ hash bcrypt เก่า (ใช้ตรวจอย่างเดียว ไม่ใช้สร้าง hash ใหม่แล้ว)
    const { default: bcrypt } = await import("bcryptjs");
    return bcrypt.compare(plain, stored);
  }
  return stored === LEGACY_PREFIX + plain;
}

/** true ถ้ารหัสผ่านที่เก็บอยู่ยังไม่ใช่ PBKDF2 ควรอัปเกรด */
export function needsUpgrade(stored: string): boolean {
  return !!stored && !isPbkdf2(stored);
}
