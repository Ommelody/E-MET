/**
 * อ่านค่าตัวแปรแวดล้อม
 * - บน Cloudflare Pages: มาจาก context.env (Settings → Variables and Secrets) ผ่าน setEnv()
 * - รันในเครื่องด้วย `wrangler pages dev`: มาจากไฟล์ .dev.vars
 */
type EnvRecord = Record<string, unknown>;

// เก็บ reference ของ env ที่ Cloudflare ส่งมา (ไม่ copy เพราะบาง binding อาจไม่ enumerable)
let env: EnvRecord = {};

// URL ของโปรเจกต์ Supabase ไม่ใช่ความลับ — ใช้เป็นค่าสำรองถ้าไม่ได้ตั้งใน Cloudflare
const DEFAULTS: Record<string, string> = {
  SUPABASE_URL: "https://lsvackdwzllxsqzoxbnb.supabase.co",
};

/**
 * ฐานข้อมูล Demo เริ่มต้น = โปรเจกต์ Supabase ที่ THAMC ใช้งานมาตั้งแต่แรก ("Thamc e-material")
 * ใช้คู่กับ DEMO_SUPABASE_SERVICE_KEY หรือ service key ที่บันทึกในเมนู "การเชื่อมต่อระบบ"
 */
export const DEFAULT_DEMO_SUPABASE_URL = "https://lsvackdwzllxsqzoxbnb.supabase.co";

export function setEnv(values: EnvRecord) {
  if (values) env = values;
}

function clean(v: unknown): string | undefined {
  return typeof v === "string" && v.trim() ? v.trim() : undefined;
}

function read(name: string): string | undefined {
  return (
    clean(env[name]) ??
    clean(typeof process !== "undefined" ? process.env?.[name] : undefined) ??
    DEFAULTS[name]
  );
}

/** อ่านค่าที่ไม่บังคับ (เช่น SESSION_SECRET) — คืน undefined ถ้าไม่ได้ตั้ง */
export function readOptional(name: string): string | undefined {
  return clean(env[name]) ?? clean(typeof process !== "undefined" ? process.env?.[name] : undefined);
}

/** สำหรับ /api/health: บอกว่าตัวแปรไหนอ่านได้ (ไม่เปิดเผยค่า) */
export function envStatus() {
  return {
    SUPABASE_URL: clean(env.SUPABASE_URL) ? "set" : DEFAULTS.SUPABASE_URL ? "default" : "missing",
    SUPABASE_SERVICE_KEY: clean(env.SUPABASE_SERVICE_KEY) ? "set" : "missing",
    bindings: Object.keys(env ?? {}).filter((k) => k.startsWith("SUPABASE")),
  };
}

function required(name: string): string {
  const v = read(name);
  if (!v) {
    throw new Error(
      `[config] ขาดตัวแปรแวดล้อม ${name} — ตั้งค่าใน Cloudflare Pages (Settings → Variables and Secrets) หรือไฟล์ .dev.vars ตอนรันในเครื่อง`
    );
  }
  return v;
}

export const config = {
  get supabaseUrl() {
    return required("SUPABASE_URL");
  },
  get supabaseServiceKey() {
    return required("SUPABASE_SERVICE_KEY");
  },
};
