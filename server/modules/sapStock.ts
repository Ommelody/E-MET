/**
 * /api/sap-stock — ยอดคงเหลือจาก SAP Business One (อ่านอย่างเดียว)
 *
 * SAP อยู่ในเครือข่ายภายใน และ DI API ทำงานบน Windows เท่านั้น จึงมีโปรแกรมตัวกลาง
 * (connector/sap) อ่านยอดจาก SAP แล้วส่ง "ออกมา" ที่ POST /sync ตามรอบเวลา
 *
 * - ยอดที่รับมาเก็บเป็นภาพล่าสุดชุดเดียวใน app_settings key "sap_stock" (เขียนทับทั้งชุดทุกครั้ง)
 *   แยก Demo / Production อัตโนมัติตามฐานข้อมูลของโหมดนั้น
 * - ไม่แก้ inventory.quantity และไม่บันทึกการเคลื่อนไหวใด ๆ — ใช้เทียบส่วนต่างเท่านั้น
 * - ตัวกลางยืนยันตัวตนด้วยรหัสเชื่อมต่อ (Bearer token) ที่ Admin สร้างในหน้านี้
 *   เก็บเฉพาะค่าแฮชใน key "sap_connector" ของฐานเดียวกัน → รหัสของ Demo ใช้กับ Production ไม่ได้
 *
 * ค่าการเชื่อมต่อ SAP (แท็บ "DI API SAP" ในการเชื่อมต่อระบบ) เก็บใน key "sap_settings" ตัวกลางมาอ่านที่ GET /config
 * E-MET ไม่เก็บและไม่ขอรหัสผ่าน SAP — อยู่ในเครื่อง Windows ที่รันตัวกลางเท่านั้น
 */
import { Router, requireRole, type Req, type Res } from "../lib/router";
import { db } from "../supabase";
import { logAudit } from "../lib/audit";

const STOCK_KEY = "sap_stock";
const CONNECTOR_KEY = "sap_connector";
const SETTINGS_KEY = "sap_settings";
const STATUS_KEY = "sap_status";
const HEARTBEAT_KEY = "sap_heartbeat";
const TEST_KEY = "sap_test";
/** คำขอทดสอบที่ไม่มีใครตอบเกินเวลานี้ถือว่าหมดอายุ (ไม่ให้ตัวกลางที่เพิ่งเปิดเครื่องทำคำขอเก่า) */
const TEST_TTL_MS = 10 * 60_000;
const SQL_VERSIONS = ["auto", "2019", "2017", "2016", "2014", "2012"];
/** จำกัดขนาดต่อครั้ง เพื่อไม่ให้เกินเวลา CPU ของ Workers Free */
const MAX_ITEMS = 5000;
const PAGE = 1000; // จำนวนแถวสูงสุดต่อครั้งของ Supabase Data API

/** [รหัส, ชื่อ, หน่วยนับคลัง, คงเหลือ, จองแล้ว, กำลังสั่งซื้อ] */
type SapRow = [string, string, string, number, number, number];
interface Snapshot {
  company: string;
  companyName: string;
  warehouse: string;
  readAt: string; // เวลาที่อ่านจาก SAP
  receivedAt: string; // เวลาที่ E-MET ได้รับ
  items: SapRow[];
}
interface ConnectorInfo {
  tokenHash: string;
  hint: string;
  createdAt: string;
  createdBy: string;
}

interface SapSettings {
  dbServer: string;
  sldServer: string;
  company: string;
  user: string;
  warehouse: string;
  sqlVersion: string;
  intervalMinutes: number;
}
/** ผลการทำงานครั้งล่าสุดที่ตัวกลางรายงาน */
interface ConnectorStatus {
  at: string;
  ok: boolean;
  command: string;
  message: string;
  version: string;
  sqlVersion: string;
  config: Partial<SapSettings>; // ค่าที่ตัวกลางใช้จริง (จาก E-MET หรือ config.ini)
}

/** ครั้งล่าสุดที่ตัวกลางติดต่อเข้ามา — autoAt = เฉพาะที่ Windows เรียกให้เองตามเวลา */
interface Heartbeat {
  at: string;
  version: string;
  autoAt: string | null;
}
/** คำขอทดสอบจากปุ่มในหน้าเว็บ — ตัวกลางรับไปทำในรอบถัดไปแล้วตอบกลับทาง /status */
interface TestRequest {
  id: string;
  at: string;
  by: string;
  doneAt: string | null;
}
const isPending = (t: TestRequest | null): t is TestRequest =>
  !!t && !t.doneAt && Date.now() - new Date(t.at).getTime() < TEST_TTL_MS;

const text = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
function readSettings(v: any): SapSettings {
  return {
    dbServer: text(v?.dbServer, 100), sldServer: text(v?.sldServer, 100), company: text(v?.company, 100),
    user: text(v?.user, 50), warehouse: text(v?.warehouse, 20),
    sqlVersion: SQL_VERSIONS.includes(v?.sqlVersion) ? v.sqlVersion : "auto",
    intervalMinutes: Number(v?.intervalMinutes),
  };
}

async function readKey<T>(key: string): Promise<T | null> {
  const { data, error } = await db.from("app_settings").select("value").eq("key", key).maybeSingle();
  if (error) throw new Error(error.message);
  return ((data as any)?.value as T) ?? null;
}
async function writeKey(key: string, value: unknown) {
  const { error } = await db
    .from("app_settings")
    .upsert({ key, value, updated_at: new Date().toISOString() }, { onConflict: "key" });
  if (error) throw new Error(error.message);
}

const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
const sha256 = async (s: string) => hex(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s))));

/** ตรวจรหัสเชื่อมต่อของโปรแกรมตัวกลาง — ไม่ผ่านจะตอบ 401 แล้วคืน false */
async function requireConnector(req: Req, res: Res): Promise<boolean> {
  const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "").trim();
  if (token) {
    const info = await readKey<ConnectorInfo>(CONNECTOR_KEY);
    if (info?.tokenHash && info.tokenHash === (await sha256(token))) return true;
  }
  res.status(401).json({ error: "รหัสเชื่อมต่อไม่ถูกต้องหรือถูกยกเลิกแล้ว" });
  return false;
}

/** อ่านตาราง inventory ทั้งหมดทีละหน้า */
async function allInventory(columns: string): Promise<any[]> {
  const out: any[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await db.from("inventory").select(columns).order("id").range(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    out.push(...(data ?? []));
    if (!data || data.length < PAGE) return out;
  }
}

// เส้นทางของตัวกลาง (/config, /codes, /sync, /status) ประกาศเป็นสาธารณะใน app.ts และตรวจรหัสเชื่อมต่อเอง
export const sapStockRouter = Router().allow("Admin", "Manager", "Staff");

// GET /config?command= — ค่าการเชื่อมต่อ SAP ที่บันทึกใน E-MET (null = ให้ใช้ config.ini ในเครื่อง) + คำขอทดสอบที่ค้างอยู่
// ทุกครั้งที่ตัวกลางเรียก ถือเป็นสัญญาณว่ายังทำงานอยู่
sapStockRouter.get("/config", async (req, res) => {
  if (!(await requireConnector(req, res))) return;
  const [settings, test, last] = await Promise.all([
    readKey<SapSettings>(SETTINGS_KEY),
    readKey<TestRequest>(TEST_KEY),
    readKey<Heartbeat>(HEARTBEAT_KEY),
  ]);
  const at = new Date().toISOString();
  const beat: Heartbeat = {
    at, version: (req.headers.get("User-Agent") || "").match(/^EMET-SAP-Connector\/([\d.]{1,10})/)?.[1] ?? "",
    autoAt: req.query.command === "auto" ? at : last?.autoAt ?? null,
  };
  await writeKey(HEARTBEAT_KEY, beat);
  res.json({ settings, testId: isPending(test) ? test.id : null });
});

// POST /status — ตัวกลางรายงานผลการทำงานครั้งล่าสุด (สำเร็จหรือไม่ เพราะอะไร)
sapStockRouter.post("/status", async (req, res) => {
  if (!(await requireConnector(req, res))) return;
  const b = req.body ?? {};
  const status: ConnectorStatus = {
    at: new Date().toISOString(), ok: b.ok === true, command: text(b.command, 20), message: text(b.message, 1000),
    version: text(b.version, 20), sqlVersion: text(b.sqlVersion, 10), config: readSettings(b.config),
  };
  await writeKey(STATUS_KEY, status);
  if (b.testId) {
    const test = await readKey<TestRequest>(TEST_KEY);
    if (test?.id === b.testId) await writeKey(TEST_KEY, { ...test, doneAt: status.at });
  }
  res.json({ success: true });
});

// GET /codes — รหัสพัสดุทั้งหมดใน E-MET (ตัวกลางใช้ถามยอดของรหัสที่ SAP เหลือ 0 ด้วย)
sapStockRouter.get("/codes", async (req, res) => {
  if (!(await requireConnector(req, res))) return;
  res.json({ env: req.env, codes: (await allInventory("id,code")).map((r) => r.code) });
});

// POST /sync — รับยอดคงเหลือทั้งชุดจากตัวกลาง
sapStockRouter.post("/sync", async (req, res) => {
  if (!(await requireConnector(req, res))) return;
  const b = req.body ?? {};
  const company = text(b.company, 100);
  const warehouse = text(b.warehouse, 20);
  const readAt = new Date(b.readAt);
  if (!company || !warehouse || isNaN(readAt.getTime())) return res.status(400).json({ error: "ข้อมูลไม่ครบ (company, warehouse, readAt)" });
  if (!Array.isArray(b.items) || !b.items.length) return res.status(400).json({ error: "ไม่มีรายการพัสดุ — ยังคงยอดชุดเดิมไว้" });
  if (b.items.length > MAX_ITEMS) return res.status(400).json({ error: `ส่งได้ครั้งละไม่เกิน ${MAX_ITEMS} รายการ` });

  const items: SapRow[] = [];
  for (const r of b.items) {
    const code = Array.isArray(r) ? text(r[0], 50) : "";
    const nums = Array.isArray(r) ? r.slice(3, 6) : [];
    if (!code || nums.length !== 3 || !nums.every((n) => typeof n === "number" && Number.isFinite(n)))
      return res.status(400).json({ error: `ข้อมูลรายการไม่ถูกต้อง (ลำดับที่ ${items.length + 1})` });
    items.push([code, text(r[1], 200), text(r[2], 50), nums[0], nums[1], nums[2]]);
  }
  const snapshot: Snapshot = {
    company, companyName: text(b.companyName, 200), warehouse,
    readAt: readAt.toISOString(), receivedAt: new Date().toISOString(), items,
  };
  await writeKey(STOCK_KEY, snapshot);
  res.json({ success: true, env: req.env, count: items.length });
});

// GET / — ยอด SAP ล่าสุด + ยอดใน E-MET (หน้าเว็บจับคู่และคำนวณส่วนต่างเอง)
sapStockRouter.get("/", async (_req, res) => {
  const [snapshot, inventory] = await Promise.all([
    readKey<Snapshot>(STOCK_KEY),
    allInventory("id,code,name,unit,quantity,category"),
  ]);
  res.json({ snapshot, inventory });
});

// GET /settings — ค่าการเชื่อมต่อ รหัสเชื่อมต่อ (เฉพาะ 4 ตัวท้าย) และสถานะล่าสุดของตัวกลาง
sapStockRouter.get("/settings", async (req, res) => {
  if (!requireRole(req, res, ["Admin"])) return;
  const [rows, stock] = await Promise.all([
    db.from("app_settings").select("key,value").in("key", [SETTINGS_KEY, CONNECTOR_KEY, STATUS_KEY, HEARTBEAT_KEY, TEST_KEY]),
    db.from("app_settings").select("readAt:value->>readAt").eq("key", STOCK_KEY).maybeSingle(),
  ]);
  if (rows.error || stock.error) throw new Error((rows.error || stock.error)!.message);
  const saved = Object.fromEntries((rows.data ?? []).map((r: any) => [r.key, r.value]));
  const connector: ConnectorInfo | undefined = saved[CONNECTOR_KEY];
  const test: TestRequest | null = saved[TEST_KEY] ?? null;
  res.json({
    now: new Date().toISOString(), // ให้หน้าเว็บคำนวณ "กี่นาทีที่แล้ว" ได้ถูก แม้นาฬิกาเครื่องผู้ใช้ไม่ตรง
    settings: saved[SETTINGS_KEY] ?? null,
    status: saved[STATUS_KEY] ?? null,
    heartbeat: saved[HEARTBEAT_KEY] ?? null,
    test: test ? { ...test, pending: isPending(test) } : null,
    connector: connector ? { hint: connector.hint, createdAt: connector.createdAt, createdBy: connector.createdBy } : null,
    stockReadAt: (stock.data as any)?.readAt ?? null,
  });
});

// POST /test — ขอให้ตัวกลางทดสอบการเชื่อมต่อ (เว็บเรียก DI API เองไม่ได้) กดซ้ำระหว่างรอ = คำขอเดิม
sapStockRouter.post("/test", async (req, res) => {
  if (!requireRole(req, res, ["Admin"])) return;
  if (!isPending(await readKey<TestRequest>(TEST_KEY))) {
    const test: TestRequest = { id: crypto.randomUUID(), at: new Date().toISOString(), by: req.user.name, doneAt: null };
    await writeKey(TEST_KEY, test);
  }
  res.json({ success: true });
});

// PUT /settings — บันทึกค่าการเชื่อมต่อ (ตัวกลางใช้ค่าใหม่ในรอบถัดไป)
sapStockRouter.put("/settings", async (req, res) => {
  if (!requireRole(req, res, ["Admin"])) return;
  const next = readSettings(req.body);
  if (!next.dbServer || !next.sldServer || !next.company || !next.user || !next.warehouse)
    return res.status(400).json({ error: "กรอกข้อมูลการเชื่อมต่อให้ครบทุกช่อง" });
  if (!Number.isInteger(next.intervalMinutes) || next.intervalMinutes < 5 || next.intervalMinutes > 1440)
    return res.status(400).json({ error: "รอบการดึงยอดต้องอยู่ระหว่าง 5 ถึง 1440 นาที" });
  const before = (await readKey<SapSettings>(SETTINGS_KEY)) ?? ({} as Partial<SapSettings>);
  await writeKey(SETTINGS_KEY, next);
  const changed = (Object.keys(next) as (keyof SapSettings)[]).filter((k) => next[k] !== before[k]);
  logAudit({
    action: "SAP_SETTINGS_UPDATE", entityType: "settings", entityId: SETTINGS_KEY,
    detail: changed.length ? `แก้ไขการเชื่อมต่อ SAP: ${changed.join(", ")}` : "บันทึก (ไม่มีการเปลี่ยนแปลง)",
  });
  res.json({ success: true, settings: next });
});

// POST /token — สร้างรหัสเชื่อมต่อใหม่ (รหัสเดิมใช้ไม่ได้ทันที) แสดงให้เห็นครั้งเดียว
sapStockRouter.post("/token", async (req, res) => {
  if (!requireRole(req, res, ["Admin"])) return;
  const token = `emsap_${req.env}_${hex(crypto.getRandomValues(new Uint8Array(32)))}`;
  const info: ConnectorInfo = {
    tokenHash: await sha256(token), hint: "••••" + token.slice(-4),
    createdAt: new Date().toISOString(), createdBy: req.user.name,
  };
  await writeKey(CONNECTOR_KEY, info);
  logAudit({ action: "SAP_TOKEN_CREATE", entityType: "settings", entityId: CONNECTOR_KEY, detail: `สร้างรหัสเชื่อมต่อ SAP ใหม่ (${info.hint})` });
  res.json({ token });
});

// DELETE /token — ยกเลิกรหัสเชื่อมต่อ (ตัวกลางจะส่งยอดเข้ามาไม่ได้อีก)
sapStockRouter.delete("/token", async (req, res) => {
  if (!requireRole(req, res, ["Admin"])) return;
  const { error } = await db.from("app_settings").delete().eq("key", CONNECTOR_KEY);
  if (error) throw new Error(error.message);
  logAudit({ action: "SAP_TOKEN_REVOKE", entityType: "settings", entityId: CONNECTOR_KEY, detail: "ยกเลิกรหัสเชื่อมต่อ SAP" });
  res.json({ success: true });
});
