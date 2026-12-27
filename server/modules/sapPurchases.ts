/**
 * /api/sap-purchases — ส่งร่างใบเสนอความต้องการซื้อเข้า SAP เป็น Purchase Request
 *
 * ใช้วิธีเดียวกับใบเบิก (sapIssues.ts): ตั้งคิวไว้ แล้วโปรแกรมตัวกลาง (connector/sap รุ่น 1.6 ขึ้นไป) มารับไปสร้างทีละใบผ่าน DI API
 *
 * - สถานะอยู่ในช่อง sap_* ของตาราง purchase_requests: ว่าง = ร่าง, queued, sending, posted, failed
 * - ไม่มีอะไรถูกส่งจนกว่า Admin จะเปิดใช้ และเครื่อง Windows ตั้งบัญชีสำหรับส่ง (setup-posting) ของบริษัทเดียวกัน
 * - failed = SAP ไม่รับและไม่มีเอกสารเกิดขึ้น แก้แล้วส่งใหม่ได้
 *   ถ้าไม่รู้ผล (เน็ตหลุด เครื่องดับ) จะค้างที่ sending ให้ตัวกลางกลับไปตรวจใน SAP เอง
 */
import { Router, requireRole } from "../lib/router";
import { db } from "../supabase";
import { logAudit } from "../lib/audit";
import {
  factorOf, loadFactors, loadSapItems, markerOf, norm, readKey, requireConnector, RETRY_MINUTES, round4, sapWarehouse, seriesTag, text, writeKey,
} from "../lib/sapConnector";
import { getSettings } from "../lib/settings";
import { readActive, saveOver, STALE, toClient } from "./purchaseRequests";

const SETTINGS_KEY = "sap_purchase";
const STATUS_KEY = "sap_purchase_status";
const VAT_RATE = 0.07;

interface PurchaseSettings {
  enabled: boolean;
  company: string; // Database Name ของบริษัทใน SAP ที่จะส่งเข้า
  seriesPrefix: string; // ว่าง = Series ของเดือนนั้นถ้ามีชุดเดียว ไม่งั้นใช้ค่าตั้งต้นของ SAP
  requester: string; // รหัสผู้ใช้ SAP ที่เป็นผู้ขอ  ว่าง = ผู้ใช้ที่ตัวกลางเข้าสู่ระบบ
  useDimensions: boolean; // ลง Department / Business Type จาก 5 และ 2 ตัวแรกของชื่อหน่วยงาน
  updatedAt: string;
  updatedBy: string;
}
type Problem = "noItem" | "unit" | "fraction";
interface Line {
  code: string; name: string; unit: string; quantity: number;
  sapUnit: string | null; sapQuantity: number | null; sapPrice: number | null; problem: Problem | null;
}

const missingColumn = (error: any) => ["PGRST204", "PGRST205", "42703", "42P01"].includes(error?.code);
const NOT_INSTALLED = "ฐานข้อมูลนี้ยังไม่พร้อม กรุณารันไฟล์ supabase-purchase-requests.sql รุ่นล่าสุดใน Supabase ก่อน";
function check(error: any) {
  if (error) throw new Error(missingColumn(error) ? NOT_INSTALLED : error.message);
}
const isDate = (s: unknown): s is string => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(Date.parse(s));
const bkkToday = () => new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);
const addDays = (date: string, days: number) => new Date(Date.parse(date) + days * 86400_000).toISOString().slice(0, 10);

/** งานที่รอตัวกลาง (null = ยังไม่เปิดใช้) แนบไปกับค่าที่ตัวกลางอ่านทุกนาที */
export async function purchasesForConnector(): Promise<{ company: string; waiting: number } | null> {
  const s = await readKey<PurchaseSettings>(SETTINGS_KEY);
  if (!s?.enabled) return null;
  const { data, error } = await claimable(s.company, 100, "id");
  return { company: s.company, waiting: error ? 0 : data!.length };
}
/** ใบที่รอตัวกลางมารับ เก่าสุดก่อน รวมใบที่รับไปแล้วไม่แจ้งผลกลับมา */
const claimable = (company: string, limit: number, columns = "*"): PromiseLike<{ data: any[] | null; error: any }> =>
  db.from("purchase_requests").select(columns).eq("status", "active").eq("sap_company", company)
    .or(`sap_status.eq.queued,and(sap_status.eq.sending,sap_claimed_at.lt.${new Date(Date.now() - RETRY_MINUTES * 60_000).toISOString()})`)
    .order("sap_requested_at").order("id").limit(limit);

/** แปลงใบเสนอซื้อเป็นหน่วยและราคาของ SAP  sig = สิ่งที่ผู้ใช้เห็นบนจอ ส่งกลับมาตอนกดส่งเพื่อยืนยันว่ายังเป็นชุดเดิม */
async function build(row: any, settings: PurchaseSettings) {
  const [sap, factors, warehouse, system] = await Promise.all([loadSapItems(), loadFactors(), sapWarehouse(), getSettings()]);
  const lines: Line[] = row.items.map((i: any) => {
    const found = sap.get(norm(i.code));
    const factor = found ? factorOf(factors, i.code, found.unit, i.unit) : null;
    const sapQuantity = factor ? round4(i.quantity / factor) : null;
    // ราคาใน SAP เป็นราคาก่อน VAT ต่อหน่วยของ SAP
    const sapPrice = factor ? round4((i.unitPrice * factor) / (row.vat_mode === "included" ? 1 + VAT_RATE : 1)) : null;
    const problem: Problem | null = !found ? "noItem" : !factor ? "unit" : Math.abs(sapQuantity! * factor - i.quantity) > 1e-6 ? "fraction" : null;
    return { code: found?.code ?? i.code, name: i.name, unit: i.unit, quantity: i.quantity, sapUnit: found?.unit ?? null, sapQuantity, sapPrice, problem };
  });
  // รหัส Department 5 ตัวหน้าชื่อหน่วยงาน (มีตัวเลขอย่างน้อย 1 ตัว) เหมือนไฟล์ Good Issue SAP  ชื่อที่ไม่มีรหัสไม่ลงมิติ
  const department = settings.useDimensions ? /^(?=[A-Za-z]*\d)([A-Za-z0-9]{5})(?![A-Za-z0-9])/.exec(row.department.trim())?.[1] ?? "" : "";
  const payload = {
    warehouse, seriesPrefix: settings.seriesPrefix, seriesTag: seriesTag(row.doc_date, system.fiscalYearStartMonth), requester: settings.requester,
    department, businessType: department.slice(0, 2),
    note: [row.department, row.budget_ref && `งบ ${row.budget_ref}`, row.note.replace(/\s+/g, " ")].filter(Boolean).join(" | "),
    lines: lines.map((l) => ({ itemCode: l.code, quantity: l.sapQuantity, price: l.sapPrice })),
  };
  const defaultDate = [row.doc_date, addDays(bkkToday(), system.purchasing.leadTimeDays)].sort()[1];
  return { lines, payload, department, defaultDate, sig: JSON.stringify([settings.company, payload]) };
}

// เส้นทางของตัวกลาง (/claim, /result, /status) ประกาศเป็นสาธารณะใน app.ts และตรวจรหัสเชื่อมต่อเอง
export const sapPurchasesRouter = Router().allow("Admin", "Manager", "Staff");

sapPurchasesRouter.get("/", async (_req, res) => {
  const [settings, connectorStatus] = await Promise.all([readKey<PurchaseSettings>(SETTINGS_KEY), readKey(STATUS_KEY)]);
  res.json({ settings, connectorStatus });
});

// PUT /settings — เปิด/ปิด บริษัทปลายทาง และค่าที่ลงในเอกสาร
sapPurchasesRouter.put("/settings", async (req, res) => {
  if (!requireRole(req, res, ["Admin"])) return;
  const b = req.body ?? {};
  const next: PurchaseSettings = {
    enabled: b.enabled === true, company: text(b.company, 100), seriesPrefix: text(b.seriesPrefix, 8), requester: text(b.requester, 25),
    useDimensions: b.useDimensions !== false, updatedAt: new Date().toISOString(), updatedBy: req.user.name,
  };
  if (next.enabled && !next.company) return res.status(400).json({ error: "กรุณากรอก Database Name ของบริษัทใน SAP" });
  // ยังส่งค้างอยู่กับบริษัทเดิม: เปลี่ยนแล้วจะไม่มีใครมารับ
  const { data: open, error } = await db.from("purchase_requests").select("id").in("sap_status", ["queued", "sending"]).neq("sap_company", next.company).limit(1);
  check(error);
  if (open?.length) return res.status(409).json({ error: "ยังมีใบที่ส่งไม่เสร็จของบริษัทเดิม ให้รอผลหรือถอนการส่งก่อนเปลี่ยนบริษัท" });
  await writeKey(SETTINGS_KEY, next);
  logAudit({ action: "SAP_PR_SETTINGS", entityType: "settings", entityId: SETTINGS_KEY, detail: `ส่งร่าง PR เข้า SAP: ${next.enabled ? "เปิด" : "ปิด"} · บริษัท ${next.company || "-"}` });
  res.json({ success: true });
});

// GET /preview?id=&updatedAt= — สิ่งที่จะลงใน SAP และรายการที่ต้องแก้ก่อนส่ง
sapPurchasesRouter.get("/preview", async (req, res) => {
  const settings = await readKey<PurchaseSettings>(SETTINGS_KEY);
  if (!settings?.enabled) return res.status(409).json({ error: "ยังไม่ได้เปิดส่งร่าง PR เข้า SAP" });
  const row = await readActive(req.query.id, req.query.updatedAt);
  if (!row) return res.status(409).json({ error: STALE });
  const { lines, department, defaultDate, sig } = await build(row, settings);
  res.json({ company: settings.company, lines, department, defaultDate, sig });
});

// POST /send — ตั้งคิวส่ง 1 ใบ (ร่าง หรือใบที่ SAP ไม่รับ)  body: { id, updatedAt, sig, requiredDate }
sapPurchasesRouter.post("/send", async (req, res) => {
  const b = req.body ?? {};
  const settings = await readKey<PurchaseSettings>(SETTINGS_KEY);
  if (!settings?.enabled) return res.status(409).json({ error: "ยังไม่ได้เปิดส่งร่าง PR เข้า SAP" });
  const row = await readActive(b.id, b.updatedAt);
  if (!row || !["failed", null, undefined].includes(row.sap_status)) return res.status(409).json({ error: STALE });
  if (!isDate(b.requiredDate) || b.requiredDate < row.doc_date) return res.status(400).json({ error: "วันที่ต้องการใช้ของต้องไม่ก่อนวันที่ของเอกสาร" });
  const { lines, payload, sig } = await build(row, settings);
  if (b.sig !== sig) return res.status(409).json({ error: "ข้อมูลพัสดุหรือหน่วยเปลี่ยนไประหว่างนี้ กรุณาเปิดหน้าต่างส่งใหม่อีกครั้ง" });
  if (lines.some((l) => l.problem)) return res.status(400).json({ error: "ยังมีรายการที่ต้องแก้ก่อนส่ง" });
  const now = new Date().toISOString();
  const { data, error } = await db.from("purchase_requests").update({
    sap_status: "queued", sap_company: settings.company, sap_payload: { ...payload, docDate: row.doc_date, requiredDate: b.requiredDate },
    sap_error: "", sap_requested_by: req.user.name, sap_requested_at: now, sap_claimed_at: null, sap_finished_at: null, updated_at: now,
  }).eq("id", row.id).eq("status", "active").eq("updated_at", row.updated_at).select("*");
  check(error);
  if (!data?.length) return res.status(409).json({ error: STALE });
  logAudit({ action: "SAP_PR_SEND", entityType: "purchase_request", entityId: row.id, detail: `ส่งร่าง PR เข้า SAP (${settings.company}) ${lines.length} รายการ` });
  res.json(toClient(data[0]));
});

// POST /withdraw — ถอนใบที่ยังไม่มีใครมารับ กลับเป็นร่าง
sapPurchasesRouter.post("/withdraw", async (req, res) => {
  const row = await readActive(req.body?.id, req.body?.updatedAt);
  const saved = row?.sap_status === "queued" && (await saveOver(row, { sap_status: null, sap_payload: null }));
  if (!saved) return res.status(409).json({ error: "ถอนไม่ได้ เพราะกำลังสร้างหรือสร้างใน SAP แล้ว กรุณาโหลดใหม่" });
  logAudit({ action: "SAP_PR_WITHDRAW", entityType: "purchase_request", entityId: row.id, detail: "ถอนการส่งเข้า SAP กลับเป็นร่าง PR" });
  res.json(toClient(saved));
});

// ── เส้นทางของตัวกลาง ───────────────────────────────────────

// POST /claim — รับงานไปทำ 1 ใบ (doc = null เมื่อหมดแล้ว)  body: { company } ที่ตัวกลางเข้าสู่ระบบอยู่จริง
sapPurchasesRouter.post("/claim", async (req, res) => {
  if (!(await requireConnector(req, res))) return;
  const settings = await readKey<PurchaseSettings>(SETTINGS_KEY);
  if (!settings?.enabled) return res.json({ doc: null });
  if (text(req.body?.company, 100) !== settings.company)
    return res.status(409).json({ error: `บริษัทที่ตัวกลางเข้าอยู่ไม่ตรงกับที่ตั้งใน E-MET (${settings.company})` });
  const { data, error } = await claimable(settings.company, 5);
  check(error);
  // ถ้าใบนี้เพิ่งถูกถอนหรือถูกรับไป saveOver จะไม่สำเร็จ ให้ลองใบถัดไป
  for (const row of data ?? []) {
    const d = await saveOver(row, { sap_status: "sending", sap_claimed_at: new Date().toISOString() });
    if (d) return res.json({ doc: { ...d.sap_payload, id: d.id, marker: markerOf(req.env, d.id) } });
  }
  res.json({ doc: null });
});

// POST /result — ผลของ 1 ใบ  ok=false ใช้เฉพาะเมื่อแน่ใจว่าไม่มีเอกสารเกิดขึ้นใน SAP
sapPurchasesRouter.post("/result", async (req, res) => {
  if (!(await requireConnector(req, res))) return;
  const b = req.body ?? {};
  if (b.ok === true && !(Number.isInteger(b.docEntry) && Number.isInteger(b.docNum))) return res.status(400).json({ error: "ไม่มีเลขเอกสาร SAP" });
  const now = new Date().toISOString();
  const { data, error } = await db.from("purchase_requests").update({
    sap_finished_at: now, updated_at: now,
    ...(b.ok === true ? { sap_status: "posted", sap_error: "", sap_doc_entry: b.docEntry, sap_doc_num: b.docNum } : { sap_status: "failed", sap_error: text(b.error, 1000) || "ไม่ทราบสาเหตุ" }),
  }).eq("id", text(b.id, 100)).eq("sap_status", "sending").select("id,sap_company");
  check(error);
  if (data?.length) logAudit({
    actor: "SAP Connector", actorName: "โปรแกรมตัวกลาง SAP", action: b.ok === true ? "SAP_PR_POSTED" : "SAP_PR_FAILED", entityType: "purchase_request", entityId: data[0].id,
    detail: b.ok === true ? `สร้าง Purchase Request ${b.docNum} ใน ${data[0].sap_company}` : `SAP ไม่รับ: ${text(b.error, 300)}`,
  });
  res.json({ success: true });
});

// POST /status — ปัญหาที่ทำให้ส่งไม่ได้เลย เช่น เข้าสู่ระบบ SAP ไม่ได้ (error ว่าง = ปกติ)
sapPurchasesRouter.post("/status", async (req, res) => {
  if (!(await requireConnector(req, res))) return;
  await writeKey(STATUS_KEY, { at: new Date().toISOString(), error: text(req.body?.error, 1000) });
  res.json({ success: true });
});
