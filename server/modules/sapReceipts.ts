/**
 * /api/sap-receipts — ใบรับสินค้า (Goods Receipt PO) จาก SAP เข้าสต๊อก E-MET
 *
 * โปรแกรมตัวกลาง (connector/sap) ส่งทุกบรรทัดของใบรับในช่วงที่กำหนดมาที่ POST /sync ทุกรอบ
 * ฐานข้อมูลเก็บ 1 แถวต่อ 1 บรรทัด (ตาราง sap_receipt_lines) จึงส่งซ้ำได้โดยไม่รับซ้ำ
 *
 * - บรรทัดใหม่ "รอยืนยัน" จนเจ้าหน้าที่กดรับ หรือรับให้เองถ้าเปิด "รับอัตโนมัติ"
 * - รับอัตโนมัติเฉพาะรายการที่รหัสและหน่วยตรงกัน ที่เหลือรอให้คนตรวจเสมอ
 * - ใบที่รับแล้วแต่ SAP ยกเลิก/คืนภายหลัง จะขึ้นมาให้คนยืนยันก่อนลดยอดเสมอ แม้เปิดรับอัตโนมัติ
 * - การบวกสต๊อกทำในฟังก์ชัน sap_receipts_post ของฐานข้อมูล (docs/supabase-sap-receipts.sql)
 */
import { Router, requireRole } from "../lib/router";
import { db } from "../supabase";
import { logAudit } from "../lib/audit";
import { allInventory, allRows, readKey, requireConnector, text, writeKey } from "../lib/sapConnector";

const SETTINGS_KEY = "sap_receipts";
const LAST_SYNC_KEY = "sap_receipts_sync";
const FACTORS_KEY = "sap_unit_factors";
/** ดึงย้อนหลังไม่เกินนี้ทุกรอบ เพื่อให้เห็นใบเก่าที่ถูกยกเลิก/คืน โดยไม่ต้องส่งข้อมูลทั้งหมดตลอดไป */
const WINDOW_DAYS = 180;
/** จำกัดต่อครั้ง เพื่อไม่ให้เกินเวลา CPU ของ Workers Free */
const MAX_LINES = 500;
const AUTO_USER = "SAP Auto";
const HISTORY_ROWS = 200;

interface ReceiptSettings {
  enabled: boolean;
  startDate: string; // YYYY-MM-DD วันที่ใบรับใน SAP ที่เริ่มนับ
  auto: boolean;
  updatedAt: string;
  updatedBy: string;
}
interface UnitFactors {
  /** รหัสพัสดุ -> 1 หน่วย SAP = กี่หน่วย E-MET (ใช้ได้เมื่อหน่วยทั้งสองฝั่งยังเป็นชื่อเดิม) */
  items: Record<string, { sapUnit: string; emetUnit: string; factor: number }>;
  /** "หน่วย SAP|หน่วย E-MET" ที่เป็นหน่วยเดียวกันแต่เขียนต่างกัน เช่น "ea|ชิ้น" */
  same: Record<string, true>;
}
interface Item { id: number; code: string; name: string; unit: string | null; quantity: number }

const norm = (s: string | null | undefined) => String(s ?? "").replace(/\s+/g, "").toLowerCase();
const isDate = (s: unknown): s is string =>
  typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(Date.parse(s)) && new Date(s).toISOString().slice(0, 10) === s;
const daysAgo = (n: number) => new Date(Date.now() + 7 * 3600_000 - n * 86400_000).toISOString().slice(0, 10); // ตามเวลาไทย

/** ข้อผิดพลาดเมื่อยังไม่ได้สร้างตาราง/ฟังก์ชันในฐานข้อมูลของโหมดนี้ */
const NOT_INSTALLED = "ฐานข้อมูลนี้ยังไม่พร้อม กรุณารันไฟล์ supabase-sap-receipts.sql ใน Supabase ก่อน";
function check(error: any) {
  if (!error) return;
  if (["PGRST202", "PGRST205", "42P01", "42883"].includes(error.code)) throw new Error(NOT_INSTALLED);
  throw new Error(error.message);
}

/** ช่วงใบรับที่ตัวกลางต้องดึง (null = ยังไม่เปิดใช้) */
export async function receiptsForConnector(): Promise<{ since: string } | null> {
  const s = await readKey<ReceiptSettings>(SETTINGS_KEY);
  if (!s?.enabled) return null;
  const oldest = daysAgo(WINDOW_DAYS);
  return { since: s.startDate > oldest ? s.startDate : oldest };
}

// ── จับคู่กับพัสดุใน E-MET ─────────────────────────────────────
type Problem = "noItem" | "unit" | "fraction" | null;

async function loadMatcher() {
  const [inventory, saved] = await Promise.all([
    allInventory("id,code,name,unit,quantity") as Promise<Item[]>,
    readKey<UnitFactors>(FACTORS_KEY),
  ]);
  const exact = new Map(inventory.map((i) => [i.code, i]));
  const loose = new Map(inventory.map((i) => [norm(i.code), i]));
  const byId = new Map(inventory.map((i) => [i.id, i]));
  const factors: UnitFactors = { items: saved?.items ?? {}, same: saved?.same ?? {} };

  const factorFor = (line: any, item: Item): number | null => {
    const sap = norm(line.sap_unit), emet = norm(item.unit);
    if (sap === emet) return 1;
    const own = factors.items[norm(line.item_code)];
    if (own && own.sapUnit === sap && own.emetUnit === emet) return own.factor;
    return factors.same[`${sap}|${emet}`] ? 1 : null;
  };

  const findItem = (line: any): Item | undefined =>
    line.status === "received" ? byId.get(line.item_id) : exact.get(line.item_code) ?? loose.get(norm(line.item_code));

  /** จำนวนที่จะเปลี่ยนสต๊อกถ้ากดรับบรรทัดนี้ หรือเหตุผลที่ยังรับไม่ได้ */
  const plan = (line: any): { item?: Item; factor: number | null; change: number; problem: Problem } => {
    const item = findItem(line);
    if (!item) return { factor: null, change: 0, problem: "noItem" };
    const factor = line.status === "received" ? Number(line.unit_factor) : factorFor(line, item);
    if (!factor) return { item, factor: null, change: 0, problem: "unit" };
    const goal = Number(line.net_quantity) * factor;
    if (Math.abs(goal - Math.round(goal)) > 1e-4) return { item, factor, change: 0, problem: "fraction" };
    return { item, factor, change: Math.round(goal) - line.received_quantity, problem: null };
  };
  return { plan, findItem, factors };
}

const openLines = () =>
  allRows((from, to) =>
    db.from("sap_receipt_lines").select("*").eq("is_open", true)
      .order("doc_date").order("doc_entry").order("line_num").range(from, to)
      .then((r) => { check(r.error); return r; }));

interface PostLine { id: number; item_id: number; factor: number; net: number }
interface PostResult { line_id: number; result: "ok" | "changed" | "fraction" | "insufficient"; change: number }
async function post(lines: PostLine[], user: string, source: string): Promise<PostResult[]> {
  const out: PostResult[] = [];
  for (let i = 0; i < lines.length; i += MAX_LINES) {
    const { data, error } = await db.rpc("sap_receipts_post", { p_lines: lines.slice(i, i + MAX_LINES), p_user: user, p_source: source });
    check(error);
    out.push(...((data as PostResult[]) ?? []));
  }
  return out;
}

const publicLine = (r: any) => ({
  id: r.id, docNum: r.doc_num, docEntry: r.doc_entry, docDate: r.doc_date, vendorName: r.vendor_name, vendorRef: r.vendor_ref,
  itemCode: r.item_code, itemName: r.item_name, sapUnit: r.sap_unit,
  sapQuantity: Number(r.sap_quantity), returnedQuantity: Number(r.returned_quantity), canceled: r.canceled, net: Number(r.net_quantity),
  status: r.status, receivedQuantity: r.received_quantity, handledBy: r.handled_by, handledAt: r.handled_at, note: r.note,
});

export const sapReceiptsRouter = Router().allow("Admin", "Manager", "Staff");

// POST /sync — รับใบรับจากตัวกลาง (แบ่งส่งครั้งละไม่เกิน MAX_LINES, last = ชุดสุดท้ายของรอบ)
sapReceiptsRouter.post("/sync", async (req, res) => {
  if (!(await requireConnector(req, res))) return;
  const b = req.body ?? {};
  const company = text(b.company, 100);
  const warehouse = text(b.warehouse, 20);
  if (!company || !warehouse || !Array.isArray(b.lines)) return res.status(400).json({ error: "ข้อมูลไม่ครบ (company, warehouse, lines)" });
  if (b.lines.length > MAX_LINES) return res.status(400).json({ error: `ส่งได้ครั้งละไม่เกิน ${MAX_LINES} บรรทัด` });
  const settings = await readKey<ReceiptSettings>(SETTINGS_KEY);
  if (!settings?.enabled) return res.status(409).json({ error: "ยังไม่ได้เปิดดึงใบรับสินค้าใน E-MET" });

  const lines: any[] = [];
  for (const l of b.lines) {
    const ok = [l?.docEntry, l?.lineNum, l?.docNum].every(Number.isInteger) && isDate(l.docDate) && text(l.itemCode, 50)
      && [l.quantity, l.returned].every((n) => typeof n === "number" && Number.isFinite(n) && n >= 0) && typeof l.canceled === "boolean";
    if (!ok) return res.status(400).json({ error: `ข้อมูลใบรับไม่ถูกต้อง (ลำดับที่ ${lines.length + 1})` });
    if (l.docDate < settings.startDate) continue; // วันเริ่มเพิ่งถูกเลื่อนระหว่างที่ตัวกลางกำลังอ่าน
    lines.push({
      doc_entry: l.docEntry, line_num: l.lineNum, doc_num: l.docNum, doc_date: l.docDate,
      vendor_name: text(l.vendorName, 200), vendor_ref: text(l.vendorRef, 100),
      item_code: text(l.itemCode, 50), item_name: text(l.itemName, 200), sap_unit: text(l.unit, 50),
      sap_quantity: l.quantity, returned_quantity: l.returned, canceled: l.canceled,
    });
  }
  const { error } = await db.rpc("sap_receipts_sync", { p_company: company, p_warehouse: warehouse, p_lines: lines });
  check(error);

  let received = 0;
  if (b.last === true) {
    if (settings.auto) {
      const [open, matcher] = await Promise.all([openLines(), loadMatcher()]);
      const ready: PostLine[] = [];
      for (const r of open) {
        if (r.status !== "pending" || r.doc_date < settings.startDate) continue;
        const p = matcher.plan(r);
        if (!p.problem) ready.push({ id: r.id, item_id: p.item!.id, factor: p.factor!, net: Number(r.net_quantity) });
      }
      received = (await post(ready, AUTO_USER, "SAP Goods Receipt (Auto)")).filter((r) => r.result === "ok").length;
      if (received) logAudit({ actor: AUTO_USER, actorName: "รับอัตโนมัติจาก SAP", action: "SAP_RECEIPT_POST", entityType: "inventory", detail: `รับเข้าอัตโนมัติจากใบรับ SAP ${received} รายการ` });
    }
    await writeKey(LAST_SYNC_KEY, { at: new Date().toISOString(), company, warehouse });
  }
  res.json({ success: true, count: lines.length, received });
});

// GET / — รายการที่รอเจ้าหน้าที่ + การตั้งค่า   GET /?view=history — รายการที่จัดการแล้วล่าสุด
sapReceiptsRouter.get("/", async (req, res) => {
  if (req.query.view === "history") {
    const { data, error } = await db.from("sap_receipt_lines").select("*").not("handled_at", "is", null)
      .order("handled_at", { ascending: false }).order("id").limit(HISTORY_ROWS);
    check(error);
    return res.json({ lines: (data ?? []).map(publicLine) });
  }
  const [settings, lastSync] = await Promise.all([readKey<ReceiptSettings>(SETTINGS_KEY), readKey(LAST_SYNC_KEY)]);
  // ยังไม่เคยเปิดใช้ = อาจยังไม่ได้สร้างตาราง
  if (!settings) return res.json({ settings: null, lastSync: null, lines: [] });
  const [open, matcher] = await Promise.all([openLines(), loadMatcher()]);
  res.json({
    settings, lastSync,
    lines: open.map((r) => {
      const p = matcher.plan(r);
      return {
        ...publicLine(r), problem: p.problem, factor: p.factor, change: p.change,
        emetCode: p.item?.code ?? null, emetName: p.item?.name ?? null, emetUnit: p.item?.unit ?? "", emetQuantity: p.item?.quantity ?? null,
      };
    }),
  });
});

// PUT /settings — เปิด/ปิด วันที่เริ่ม และรับอัตโนมัติ
sapReceiptsRouter.put("/settings", async (req, res) => {
  if (!requireRole(req, res, ["Admin", "Manager"])) return;
  const b = req.body ?? {};
  if (!isDate(b.startDate)) return res.status(400).json({ error: "กรุณาเลือกวันที่เริ่มดึงใบรับ" });
  if (b.startDate < daysAgo(WINDOW_DAYS)) return res.status(400).json({ error: `เลือกวันที่เริ่มย้อนหลังได้ไม่เกิน ${WINDOW_DAYS} วัน` });
  const next: ReceiptSettings = {
    enabled: b.enabled === true, startDate: b.startDate, auto: b.enabled === true && b.auto === true,
    updatedAt: new Date().toISOString(), updatedBy: req.user.name,
  };
  // รายการก่อนวันเริ่มที่ยังไม่ได้รับ ถือว่าอยู่ในยอดตั้งต้นแล้ว (คำสั่งนี้ตรวจด้วยว่าสร้างตารางแล้ว)
  const { error } = await db.from("sap_receipt_lines").delete().eq("status", "pending").lt("doc_date", next.startDate);
  check(error);
  await writeKey(SETTINGS_KEY, next);
  logAudit({
    action: "SAP_RECEIPT_SETTINGS", entityType: "settings", entityId: SETTINGS_KEY,
    detail: `ดึงใบรับ SAP: ${next.enabled ? "เปิด" : "ปิด"} · ตั้งแต่ ${next.startDate} · รับอัตโนมัติ: ${next.auto ? "เปิด" : "ปิด"}`,
  });
  res.json({ success: true, settings: next });
});

// PUT /unit — กำหนดการแปลงหน่วยของพัสดุในบรรทัดนี้ (จำไว้ใช้กับใบต่อไป)
sapReceiptsRouter.put("/unit", async (req, res) => {
  const { id, factor, allItems } = req.body ?? {};
  if (typeof factor !== "number" || !(factor > 0 && factor <= 100000)) return res.status(400).json({ error: "จำนวนต่อหน่วยไม่ถูกต้อง" });
  const { data: line, error } = await db.from("sap_receipt_lines").select("*").eq("id", Number(id) || 0).maybeSingle();
  check(error);
  const matcher = await loadMatcher();
  const item = line && matcher.findItem(line);
  if (!item) return res.status(404).json({ error: "ไม่พบรายการหรือไม่พบพัสดุใน E-MET" });
  const { factors } = matcher;
  const sapUnit = norm(line.sap_unit), emetUnit = norm(item.unit);
  if (allItems === true && factor === 1) {
    factors.same[`${sapUnit}|${emetUnit}`] = true;
    delete factors.items[norm(line.item_code)];
  } else {
    factors.items[norm(line.item_code)] = { sapUnit, emetUnit, factor };
  }
  await writeKey(FACTORS_KEY, factors);
  logAudit({
    action: "SAP_UNIT_FACTOR", entityType: "inventory", entityId: item.code,
    detail: `แปลงหน่วย SAP: 1 ${line.sap_unit || "(ว่าง)"} = ${factor} ${item.unit || "(ว่าง)"}${allItems === true && factor === 1 ? " (ทุกพัสดุ)" : ""}`,
  });
  res.json({ success: true });
});

// POST /confirm — รับเข้าสต๊อก (หรือปรับตามใบที่ยกเลิก/คืน)  body: { lines: [{ id, net, change }] } ตามที่ผู้ยืนยันเห็นบนจอ
sapReceiptsRouter.post("/confirm", async (req, res) => {
  const wanted = new Map<number, any>((Array.isArray(req.body?.lines) ? req.body.lines : []).map((l: any) => [Number(l?.id), l]));
  if (!wanted.size) return res.status(400).json({ error: "ยังไม่ได้เลือกรายการ" });
  const [open, matcher] = await Promise.all([openLines(), loadMatcher()]);
  const ready: PostLine[] = [];
  for (const r of open) {
    const seen = wanted.get(r.id);
    const p = seen && matcher.plan(r);
    if (p && !p.problem && Number(r.net_quantity) === seen.net && p.change === seen.change)
      ready.push({ id: r.id, item_id: p.item!.id, factor: p.factor!, net: seen.net });
  }
  const results = await post(ready, req.user.username, `SAP Goods Receipt (${req.user.name})`);
  const done = new Set(results.filter((r) => r.result === "ok").map((r) => r.line_id));
  if (done.size) {
    const docs = [...new Set(open.filter((r) => done.has(r.id)).map((r) => r.doc_num))];
    logAudit({
      action: "SAP_RECEIPT_POST", entityType: "inventory", entityId: docs.length === 1 ? `GRPO-${docs[0]}` : "",
      detail: `ยืนยันใบรับ SAP ${done.size} รายการ (ใบเลขที่ ${docs.slice(0, 20).join(", ")}${docs.length > 20 ? " …" : ""})`,
    });
  }
  const insufficient = results.filter((r) => r.result === "insufficient").length;
  res.json({ success: true, received: done.size, insufficient, changed: wanted.size - done.size - insufficient });
});

// POST /skip — ไม่รับบรรทัดนี้ (เช่น คีย์เองไปแล้ว)  ใบที่รับแล้วแต่ SAP เปลี่ยน = ปิดเรื่องโดยไม่ปรับยอด
sapReceiptsRouter.post("/skip", async (req, res) => {
  const note = text(req.body?.note, 200);
  if (!note) return res.status(400).json({ error: "กรุณาระบุเหตุผล" });
  const { data: r, error } = await db.from("sap_receipt_lines").select("*").eq("id", Number(req.body?.id) || 0).maybeSingle();
  check(error);
  if (!r?.is_open) return res.status(409).json({ error: "รายการนี้ถูกจัดการไปแล้ว กรุณาโหลดใหม่" });
  const by = { handled_by: req.user.username, handled_at: new Date().toISOString(), note };
  const change = r.status === "pending"
    ? { ...by, status: "skipped" }
    : { ...by, posted_net: r.net_quantity, received_quantity: Math.round(Number(r.net_quantity) * Number(r.unit_factor)) };
  const { data, error: upErr } = await db.from("sap_receipt_lines").update(change)
    .eq("id", r.id).eq("is_open", true).eq("status", r.status).eq("net_quantity", r.net_quantity).select("id");
  check(upErr);
  if (!data?.length) return res.status(409).json({ error: "รายการนี้ถูกจัดการไปแล้ว กรุณาโหลดใหม่" });
  logAudit({
    action: "SAP_RECEIPT_SKIP", entityType: "inventory", entityId: `GRPO-${r.doc_num}`,
    detail: `${r.status === "pending" ? "ไม่รับ" : "ปิดเรื่องโดยไม่ปรับยอด"} ${r.item_code} จากใบรับ SAP ${r.doc_num}: ${note}`,
  });
  res.json({ success: true });
});

// POST /restore — นำบรรทัดที่กด "ไม่รับ" กลับมารอยืนยัน
sapReceiptsRouter.post("/restore", async (req, res) => {
  const { data, error } = await db.from("sap_receipt_lines")
    .update({ status: "pending", handled_by: null, handled_at: null, note: "" })
    .eq("id", Number(req.body?.id) || 0).eq("status", "skipped").select("doc_num,item_code");
  check(error);
  if (!data?.length) return res.status(409).json({ error: "รายการนี้ถูกจัดการไปแล้ว กรุณาโหลดใหม่" });
  logAudit({ action: "SAP_RECEIPT_RESTORE", entityType: "inventory", entityId: `GRPO-${data[0].doc_num}`, detail: `นำ ${data[0].item_code} จากใบรับ SAP ${data[0].doc_num} กลับมารอยืนยัน` });
  res.json({ success: true });
});
