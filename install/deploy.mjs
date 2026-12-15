#!/usr/bin/env node
/**
 * ตัวช่วยติดตั้ง THAMC e-Material ขึ้น Cloudflare Pages (วิธี B ในคู่มือการติดตั้ง)
 * ใช้: ดับเบิลคลิก install-windows.bat (Windows) หรือรัน ./install-mac-linux.sh (macOS/Linux)
 *      หรือ: node install/deploy.mjs   (รันจากโฟลเดอร์ app)
 *
 * ขั้นตอนที่สคริปต์ทำ:
 *   1) ติดตั้ง dependencies (npm ci)  2) build หน้าเว็บ  3) เข้าสู่ระบบ Cloudflare
 *   4) สร้างโปรเจกต์ Pages  5) ตั้งค่า SUPABASE_URL / SUPABASE_SERVICE_KEY  6) deploy
 */
import { spawnSync } from "node:child_process";
import { createInterface } from "node:readline";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const APP_DIR = join(dirname(fileURLToPath(import.meta.url)), "..");
process.chdir(APP_DIR);
const isWin = process.platform === "win32";
const rl = createInterface({ input: process.stdin, terminal: false });
const lines = rl[Symbol.asyncIterator]();

const say = (s) => console.log(`\n\x1b[1;36m▶ ${s}\x1b[0m`);
const fail = (s) => { console.error(`\n\x1b[1;31m✖ ${s}\x1b[0m`); process.exit(1); };

function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { stdio: opts.input ? ["pipe", "inherit", "inherit"] : "inherit", input: opts.input, shell: isWin });
  if (r.status !== 0 && !opts.allowFail) fail(`คำสั่ง ${cmd} ${args.join(" ")} ไม่สำเร็จ`);
  return r.status === 0;
}

async function ask(q, def = "") {
  process.stdout.write(`${q}${def ? ` [${def}]` : ""}: `);
  const { value, done } = await lines.next();
  const a = done ? "" : String(value).trim();
  if (!process.stdin.isTTY) console.log(a);
  return a || def;
}

const major = parseInt(process.versions.node.split(".")[0], 10);
if (major < 20) fail(`ต้องใช้ Node.js เวอร์ชัน 20 ขึ้นไป (เครื่องนี้เป็น ${process.versions.node}) — ดาวน์โหลดที่ https://nodejs.org`);
if (!existsSync("package.json")) fail("ไม่พบ package.json — ให้รันสคริปต์นี้จากโฟลเดอร์ app ในแพ็คติดตั้ง");

console.log("\n==============================================");
console.log("  ติดตั้ง THAMC e-Material บน Cloudflare Pages");
console.log("==============================================");
console.log("เตรียมไว้ก่อน: Supabase Project URL และ secret/service_role key (ดูคู่มือการติดตั้ง ข้อ 3.3)\n");

const project = (await ask("ชื่อโปรเจกต์บน Cloudflare (ภาษาอังกฤษตัวเล็ก ตัวเลข และ - )", "e-material"))
  .toLowerCase().replace(/[^a-z0-9-]/g, "-");
const supabaseUrl = await ask("Supabase Project URL (เช่น https://abcd1234.supabase.co)");
if (!/^https:\/\/\S+$/.test(supabaseUrl)) fail("Supabase URL ต้องขึ้นต้นด้วย https://");
const serviceKey = await ask("Supabase secret key / service_role key");
if (serviceKey.length < 20) fail("key สั้นผิดปกติ — ตรวจสอบว่าคัดลอกมาครบ");
rl.close();

// ชื่อใน wrangler.toml ต้องตรงกับชื่อโปรเจกต์บน Cloudflare
if (existsSync("wrangler.toml")) {
  const toml = readFileSync("wrangler.toml", "utf8");
  const next = toml.replace(/^name\s*=\s*".*"$/m, `name = "${project}"`);
  if (next !== toml) writeFileSync("wrangler.toml", next);
}

say("1/6 ติดตั้ง dependencies (ครั้งแรกใช้เวลา 1–3 นาที)");
run("npm", ["ci", "--no-audit", "--no-fund"]);

say("2/6 build หน้าเว็บ");
run("npm", ["run", "build"]);

say("3/6 เข้าสู่ระบบ Cloudflare (จะเปิดเบราว์เซอร์ให้กด Allow)");
{
  const r = spawnSync("npx", ["wrangler", "whoami"], { encoding: "utf8", shell: isWin });
  const out = (r.stdout || "") + (r.stderr || "");
  if (r.status !== 0 || /not authenticated/i.test(out)) run("npx", ["wrangler", "login"]);
  else console.log("เข้าสู่ระบบ Cloudflare อยู่แล้ว");
}

say(`4/6 สร้างโปรเจกต์ Pages "${project}" (ถ้ามีอยู่แล้วจะข้ามไป)`);
run("npx", ["wrangler", "pages", "project", "create", project, "--production-branch", "main"], { allowFail: true });

say("5/6 ตั้งค่าการเชื่อมต่อฐานข้อมูล (Secrets)");
run("npx", ["wrangler", "pages", "secret", "put", "SUPABASE_URL", "--project-name", project], { input: supabaseUrl.replace(/\/$/, "") + "\n" });
run("npx", ["wrangler", "pages", "secret", "put", "SUPABASE_SERVICE_KEY", "--project-name", project], { input: serviceKey + "\n" });

say("6/6 อัปโหลดระบบขึ้น Cloudflare");
run("npx", ["wrangler", "pages", "deploy", "dist", "--project-name", project, "--branch", "main", "--commit-dirty=true"]);

console.log("\n\x1b[1;32m✔ ติดตั้งเสร็จแล้ว\x1b[0m");
console.log(`เปิดระบบที่:  https://${project}.pages.dev  (ถ้าชื่อซ้ำ Cloudflare จะเติมตัวอักษรต่อท้าย ดูลิงก์จริงด้านบน)`);
console.log("ตรวจการเชื่อมต่อ:  https://<ลิงก์ระบบ>/api/health");
console.log("เข้าสู่ระบบครั้งแรก: admin / Admin@1234  แล้วเปลี่ยนรหัสผ่านทันที\n");
