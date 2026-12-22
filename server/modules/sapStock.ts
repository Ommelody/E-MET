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
 */
import { Router, requireRole, type Req, type Res } from "../lib/router";
import { db } from "../supabase";
import { logAudit } from "../lib/audit";

const STOCK_KEY = "sap_stock";
const CONNECTOR_KEY = "sap_connector";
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

// เส้นทางของตัวกลาง (/codes, /sync) ประกาศเป็นสาธารณะใน app.ts และตรวจรหัสเชื่อมต่อเอง
export const sapStockRouter = Router().allow("Admin", "Manager", "Staff");

// GET /codes — รหัสพัสดุทั้งหมดใน E-MET (ตัวกลางใช้ถามยอดของรหัสที่ SAP เหลือ 0 ด้วย)
sapStockRouter.get("/codes", async (req, res) => {
  if (!(await requireConnector(req, res))) return;
  res.json({ env: req.env, codes: (await allInventory("id,code")).map((r) => r.code) });
});

// POST /sync — รับยอดคงเหลือทั้งชุดจากตัวกลาง
sapStockRouter.post("/sync", async (req, res) => {
  if (!(await requireConnector(req, res))) return;
  const b = req.body ?? {};
  const text = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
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
  const [snapshot, connector, inventory] = await Promise.all([
    readKey<Snapshot>(STOCK_KEY),
    readKey<ConnectorInfo>(CONNECTOR_KEY),
    allInventory("id,code,name,unit,quantity,category"),
  ]);
  res.json({
    snapshot,
    inventory,
    connector: connector ? { hint: connector.hint, createdAt: connector.createdAt, createdBy: connector.createdBy } : null,
  });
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
