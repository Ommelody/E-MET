/**
 * อ่านค่าตัวแปรแวดล้อม
 * - บน Cloudflare Pages: มาจาก context.env (Settings → Variables and Secrets) ผ่าน setEnv()
 * - รันในเครื่องด้วย `wrangler pages dev`: มาจากไฟล์ .dev.vars
 */
type EnvRecord = Record<string, unknown>;

const env: EnvRecord = {};

export function setEnv(values: EnvRecord) {
  Object.assign(env, values);
}

function read(name: string): string | undefined {
  const v = env[name] ?? (typeof process !== "undefined" ? process.env?.[name] : undefined);
  return typeof v === "string" && v ? v : undefined;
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
