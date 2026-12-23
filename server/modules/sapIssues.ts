/**
 * /api/sap-issues — ส่งใบเบิกที่จ่ายแล้วเข้า SAP เป็น Goods Issue รายใบ
 *
 * E-MET ต่อ SAP เองไม่ได้ จึงตั้งคิวไว้ แล้วโปรแกรมตัวกลาง (connector/sap รุ่น 1.5 ขึ้นไป) มารับไปสร้างเอกสารทีละใบ
 *
 * - ข้อมูลมาจาก log การจ่าย (transaction_logs "Requisition Issue") ชุดเดียวกับไฟล์ Good Issue SAP
 *   รายการจ่ายหนึ่งอยู่ได้เอกสารเดียว (ตาราง sap_issue_txns) จึงส่งซ้ำไม่ได้ ทั้งจากปุ่มนี้และจากไฟล์
 * - ใบเบิกที่มีหลายหมวดวัสดุแยกเป็นหมวดละ 1 Goods Issue เพราะ Goods Issue Type อยู่ที่หัวเอกสาร
 * - ไม่มีอะไรถูกส่งจนกว่า Admin จะเปิดใช้ และเครื่อง Windows ตั้งบัญชีสำหรับส่ง (setup-posting) ของบริษัทเดียวกัน
 * - สถานะ failed = SAP ไม่รับและไม่มีเอกสารเกิดขึ้น แก้แล้วส่งใหม่ได้
 *   ถ้าไม่รู้ผล (เน็ตหลุด เครื่องดับ) จะค้างที่ sending ให้ตัวกลางกลับไปตรวจใน SAP เอง
 */
import { Router, requireRole } from "../lib/router";
import { db } from "../supabase";
import { logAudit } from "../lib/audit";
import { bkkStartISO } from "../lib/bkkTime";
import { allRows, factorOf, loadFactors, norm, readKey, requireConnector, saveFactor, text, validFactor, writeKey } from "../lib/sapConnector";
import { getSettings } from "../lib/settings";

const SETTINGS_KEY = "sap_issues";
const STATUS_KEY = "sap_issues_status";
const DEFAULT_WAREHOUSE = "17OSS";
/** ใบที่ตัวกลางรับไปแล้วไม่แจ้งผลเกินนี้ ให้รับใหม่ (ต้องนานกว่าเวลาที่ตัวกลางใช้ต่อใบมาก) */
const RETRY_MINUTES = 15;
const MAX_DOCS = 200;
const HISTORY_ROWS = 200;

/** ค่าที่ต้องลงในเอกสารของแต่ละหมวดวัสดุ */
interface Group { category: string; issueType: string; account: string }
interface IssueSettings {
  enabled: boolean;
  company: string; // Database Name ของบริษัทใน SAP ที่จะส่งเข้า
  startDate: string; // YYYY-MM-DD วันที่จ่ายที่เริ่มส่ง ก่อนหน้านี้ถือว่าบันทึกด้วยไฟล์แล้ว
  seriesPrefix: string;
  groups: Group[];
  updatedAt: string;
  updatedBy: string;
}
interface Txn {
  transaction_id: string; issued_at: string; requisition_id: string; item_id: number; item_code: string; item_name: string;
  category: string; unit: string; quantity: number; unit_price: number; department: string; requestor_name: string;
}
type Problem = "noItem" | "unit" | "fraction" | "group" | "dept";
interface Line {
  code: string; name: string; category: string; unit: string; quantity: number; value: number;
  sapUnit: string | null; sapQuantity: number | null; sapOnHand: number | null; problem: Problem | null;
}

const isDate = (s: unknown): s is string => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(Date.parse(s));
const bkkDate = (iso: string) => new Date(new Date(iso).getTime() + 7 * 3600_000).toISOString().slice(0, 10);
const round4 = (n: number) => Math.round(n * 1e4) / 1e4;

const missing = (error: any) => ["PGRST202", "PGRST205", "42P01", "42883"].includes(error?.code);
function check(error: any) {
  if (!error) return;
  if (missing(error)) throw new Error("ฐานข้อมูลนี้ยังไม่พร้อม กรุณารันไฟล์ supabase-sap-issues.sql ใน Supabase ก่อน");
  throw new Error(error.message);
}

const pendingTxns = (startDate: string): Promise<Txn[]> =>
  allRows((from, to) =>
    db.rpc("sap_issue_pending", { p_since: bkkStartISO(startDate) }).order("issued_at").order("transaction_id").range(from, to)
      .then((r) => { check(r.error); return r; }));

/** แถวที่ query คืนทีละหน้า โดยแปลงข้อผิดพลาดของฐานที่ยังไม่ได้สร้างตาราง */
const rowsOf = (query: () => any): Promise<any[]> =>
  allRows((from, to) => query().range(from, to).then((r: any) => { check(r.error); return r; }));

// ── แปลงรายการจ่ายเป็นเอกสาร ──────────────────────────────────
async function loadBuilder(groups: Group[]) {
  const [stock, items, factors, conn, system] = await Promise.all([
    readKey<{ items: any[][] }>("sap_stock"), readKey<{ items: any[][] }>("sap_items"), loadFactors(),
    readKey<{ warehouse?: string }>("sap_settings"), getSettings(),
  ]);
  // รหัส -> [รหัสใน SAP, หน่วย, คงเหลือ]  ยอดคลังใหม่กว่าข้อมูลพัสดุ จึงใส่ทีหลัง
  const sap = new Map<string, [string, string, number | null]>();
  items?.items?.forEach((r) => sap.set(norm(r[0]), [r[0], r[2], r[5]]));
  stock?.items?.forEach((r) => sap.set(norm(r[0]), [r[0], r[2], r[3]]));
  const byCategory = new Map(groups.map((g) => [norm(g.category), g]));
  const warehouse = conn?.warehouse || DEFAULT_WAREHOUSE;

  /** 1 เอกสาร = รายการจ่ายของใบเบิกเดียว หมวดเดียว  พัสดุเดียวกันรวมเป็นบรรทัดเดียว */
  return (txns: Txn[]) => {
    const { category, department, requisition_id } = txns[0];
    const group = byCategory.get(norm(category));
    const dept = department.trim().slice(0, 5); // เหมือนไฟล์ Good Issue SAP
    const byItem = new Map<string, Txn[]>();
    txns.forEach((t) => byItem.set(t.item_code, [...(byItem.get(t.item_code) ?? []), t]));
    const lines: Line[] = [...byItem.values()].map((ts) => {
      const t = ts[0];
      const quantity = ts.reduce((s, x) => s + x.quantity, 0);
      const found = sap.get(norm(t.item_code));
      const factor = found ? factorOf(factors, t.item_code, found[1], t.unit) : null;
      const sapQuantity = factor ? round4(quantity / factor) : null;
      const problem: Problem | null = !found ? "noItem" : !factor ? "unit"
        : Math.abs(sapQuantity! * factor - quantity) > 1e-6 ? "fraction"
        : !group?.account || !group.issueType ? "group"
        : !/^[A-Za-z0-9]{5}$/.test(dept) ? "dept" : null;
      return {
        code: found?.[0] ?? t.item_code, name: t.item_name, category, unit: t.unit, quantity, value: quantity * Number(t.unit_price),
        sapUnit: found?.[1] ?? null, sapQuantity, sapOnHand: found?.[2] ?? null, problem,
      };
    }).sort((a, b) => a.code.localeCompare(b.code));
    const docDate = bkkDate(txns.reduce((d, t) => (t.issued_at > d ? t.issued_at : d), txns[0].issued_at));
    const [y, m] = docDate.split("-").map(Number);
    // ชื่อ Series ใน SAP ลงท้ายด้วยปีงบประมาณ 2 หลัก + เดือน เช่น GI2711 = พ.ย. 2026
    const fiscalYear = system.fiscalYearStartMonth > 1 && m >= system.fiscalYearStartMonth ? y + 1 : y;
    const payload = {
      warehouse, issueType: group?.issueType ?? "", account: group?.account ?? "",
      businessType: dept.slice(0, 2), department: dept, seriesTag: `${String(fiscalYear).slice(-2)}${String(m).padStart(2, "0")}`,
      note: `${category} | ${department}`,
      lines: lines.map((l) => ({ itemCode: l.code, quantity: l.sapQuantity })),
    };
    return { requisitionId: requisition_id, category, docDate, lines, payload, txns: txns.map((t) => t.transaction_id) };
  };
}

function groupBy<T>(rows: T[], key: (r: T) => string): T[][] {
  const m = new Map<string, T[]>();
  rows.forEach((r) => m.set(key(r), [...(m.get(key(r)) ?? []), r]));
  return [...m.values()];
}

/** ใบเบิกที่รอส่ง  sig = สิ่งที่ผู้ใช้เห็นบนจอ ส่งกลับมาตอนกดส่งเพื่อยืนยันว่ายังเป็นชุดเดิม */
async function waiting(settings: Pick<IssueSettings, "startDate" | "groups">) {
  const [txns, build] = await Promise.all([pendingTxns(settings.startDate), loadBuilder(settings.groups)]);
  return groupBy(txns, (t) => t.requisition_id).map((ts) => {
    const docs = groupBy(ts, (t) => norm(t.category)).map(build);
    return {
      requisitionId: ts[0].requisition_id, department: ts[0].department, requestorName: ts[0].requestor_name,
      docs, sig: JSON.stringify(docs.map((d) => [d.category, d.docDate, d.payload.department, d.lines.map((l) => [l.code, l.quantity, l.sapQuantity])])),
    };
  });
}

const publicDoc = (d: any) => ({
  id: d.id, requisitionId: d.requisition_id, ref: d.ref, category: d.category, company: d.company, docDate: d.doc_date, status: d.status, error: d.error,
  sapDocNum: d.sap_doc_num, lineCount: d.payload?.lines?.length ?? 0, department: d.payload?.department ?? "",
  requestedBy: d.requested_by, requestedAt: d.requested_at, finishedAt: d.finished_at,
});

/** งานที่รอตัวกลาง (null = ยังไม่เปิดใช้) แนบไปกับค่าที่ตัวกลางอ่านทุกนาที */
export async function issuesForConnector(): Promise<{ company: string; waiting: number } | null> {
  const s = await readKey<IssueSettings>(SETTINGS_KEY);
  if (!s?.enabled) return null;
  const stale = new Date(Date.now() - RETRY_MINUTES * 60_000).toISOString();
  const { count, error } = await db.from("sap_issue_docs").select("id", { count: "exact", head: true })
    .eq("company", s.company).or(`status.eq.queued,and(status.eq.sending,claimed_at.lt.${stale})`);
  return { company: s.company, waiting: error ? 0 : count ?? 0 };
}

/**
 * ใช้กับไฟล์ Good Issue SAP: handled = รายการจ่ายที่ส่งหรือบันทึกเองแล้ว ต้องไม่ออกในไฟล์อีก
 * startDate = วันที่เริ่มส่งรายใบ (null = ยังไม่เปิดใช้)
 */
export async function issueFileInfo(sinceISO?: string): Promise<{ handled: Set<string>; startDate: string | null }> {
  const settings = await readKey<IssueSettings>(SETTINGS_KEY);
  // ยังไม่เคยตั้งค่า = ยังไม่มีอะไรถูกส่ง และอาจยังไม่ได้สร้างตาราง
  if (!settings) return { handled: new Set(), startDate: null };
  const rows = await rowsOf(() => {
    const q = db.from("sap_issue_txns").select("transaction_id,transaction_logs!inner(timestamp)").order("transaction_id");
    return sinceISO ? q.gte("transaction_logs.timestamp", sinceISO) : q;
  });
  return { handled: new Set(rows.map((r) => r.transaction_id)), startDate: settings.enabled ? settings.startDate : null };
}

export const sapIssuesRouter = Router().allow("Admin", "Manager", "Staff");

// GET / — ใบเบิกที่รอส่ง + เอกสารที่กำลังส่งหรือไม่สำเร็จ + การตั้งค่า
sapIssuesRouter.get("/", async (_req, res) => {
  const [settings, connectorStatus] = await Promise.all([readKey<IssueSettings>(SETTINGS_KEY), readKey(STATUS_KEY)]);
  if (!settings) return res.json({ settings: null, connectorStatus: null, waiting: [], docs: [] });
  const [list, docs] = await Promise.all([
    settings.startDate ? waiting(settings) : [],
    rowsOf(() => db.from("sap_issue_docs").select("*").neq("status", "posted").order("id")),
  ]);
  res.json({
    settings, connectorStatus,
    waiting: list.map(({ docs: ds, ...r }) => ({ ...r, docs: ds.map(({ payload: _p, ...d }) => d) })),
    docs: docs.map(publicDoc),
  });
});

// GET /history — เอกสารที่อยู่ใน SAP แล้ว และรายการที่เจ้าหน้าที่บันทึกเอง ล่าสุด
sapIssuesRouter.get("/history", async (_req, res) => {
  const [docs, marks] = await Promise.all([
    db.from("sap_issue_docs").select("*").eq("status", "posted").order("finished_at", { ascending: false }).limit(HISTORY_ROWS),
    db.from("sap_issue_txns").select("transaction_id,marked_by,marked_at,transaction_logs!inner(reference_no,item_name)")
      .is("doc_id", null).order("marked_at", { ascending: false }).order("transaction_id").limit(1000),
  ]);
  check(docs.error || marks.error);
  const manual = groupBy((marks.data ?? []) as any[], (m) => `${m.transaction_logs.reference_no}|${m.marked_at}`).map((ms) => ({
    requisitionId: ms[0].transaction_logs.reference_no, markedBy: ms[0].marked_by, markedAt: ms[0].marked_at,
    transactionIds: ms.map((m) => m.transaction_id), items: ms.map((m) => m.transaction_logs.item_name),
  }));
  res.json({ docs: (docs.data ?? []).map(publicDoc), manual: manual.slice(0, HISTORY_ROWS) });
});

// PUT /settings — เปิด/ปิด บริษัทปลายทาง วันที่เริ่ม และค่าของแต่ละหมวด
sapIssuesRouter.put("/settings", async (req, res) => {
  if (!requireRole(req, res, ["Admin"])) return;
  const b = req.body ?? {};
  const groups: Group[] = (Array.isArray(b.groups) ? b.groups : []).slice(0, 100)
    .map((g: any) => ({ category: text(g?.category, 100), issueType: text(g?.issueType, 254), account: text(g?.account, 15) }))
    .filter((g: Group) => g.category);
  const next: IssueSettings = {
    enabled: b.enabled === true, company: text(b.company, 100), startDate: b.startDate, seriesPrefix: text(b.seriesPrefix, 8), groups,
    updatedAt: new Date().toISOString(), updatedBy: req.user.name,
  };
  if (!isDate(next.startDate)) return res.status(400).json({ error: "กรุณาเลือกวันที่เริ่มส่ง" });
  if (next.enabled && !next.company) return res.status(400).json({ error: "กรุณากรอก Database Name ของบริษัทใน SAP" });
  // ยังส่งค้างอยู่กับบริษัทเดิม: เปลี่ยนแล้วจะไม่มีใครมารับ
  const { data: open, error } = await db.from("sap_issue_docs").select("id").neq("status", "posted").neq("company", next.company).limit(1);
  check(error);
  if (open?.length) return res.status(409).json({ error: "ยังมีเอกสารที่ส่งไม่เสร็จของบริษัทเดิม ให้รอผลหรือยกเลิกก่อนเปลี่ยนบริษัท" });
  await writeKey(SETTINGS_KEY, next);
  logAudit({
    action: "SAP_ISSUE_SETTINGS", entityType: "settings", entityId: SETTINGS_KEY,
    detail: `ส่งใบเบิกเข้า SAP: ${next.enabled ? "เปิด" : "ปิด"} · บริษัท ${next.company || "-"} · ตั้งแต่ ${next.startDate}`,
  });
  res.json({ success: true });
});

// PUT /unit — กำหนดการแปลงหน่วย (ใช้ร่วมกับใบรับสินค้าจาก SAP)
sapIssuesRouter.put("/unit", async (req, res) => {
  const { code, sapUnit, unit, factor, allItems } = req.body ?? {};
  if (!validFactor(factor) || !text(code, 50)) return res.status(400).json({ error: "จำนวนต่อหน่วยไม่ถูกต้อง" });
  await saveFactor(text(code, 50), text(sapUnit, 50), text(unit, 50), factor, allItems === true);
  res.json({ success: true });
});

// POST /send — ตั้งคิวส่ง  body: { requisitions: [{ id, sig }] } ตามที่ผู้ใช้เห็นบนจอ
sapIssuesRouter.post("/send", async (req, res) => {
  const wanted = new Map<string, string>((Array.isArray(req.body?.requisitions) ? req.body.requisitions : []).map((r: any) => [String(r?.id), r?.sig]));
  if (!wanted.size) return res.status(400).json({ error: "ยังไม่ได้เลือกใบเบิก" });
  const settings = await readKey<IssueSettings>(SETTINGS_KEY);
  if (!settings?.enabled) return res.status(409).json({ error: "ยังไม่ได้เปิดส่งใบเบิกเข้า SAP" });
  const chosen = (await waiting(settings)).filter((r) => wanted.get(r.requisitionId) === r.sig && !r.docs.some((d) => d.lines.some((l) => l.problem)));
  const docs = chosen.flatMap((r) => r.docs.map((d) => ({
    requisition_id: r.requisitionId, category: d.category, doc_date: d.docDate, txns: d.txns,
    payload: { ...d.payload, seriesPrefix: settings.seriesPrefix },
  })));
  const sent = new Set<string>();
  let queued = 0;
  for (let i = 0; i < docs.length; i += MAX_DOCS) {
    const { data, error } = await db.rpc("sap_issue_queue", { p_docs: docs.slice(i, i + MAX_DOCS), p_company: settings.company, p_user: req.user.username });
    check(error);
    for (const r of (data ?? []) as any[]) if (r.queued) { queued++; sent.add(r.requisition); }
  }
  if (sent.size) {
    const ids = [...sent];
    logAudit({
      action: "SAP_ISSUE_SEND", entityType: "requisition", entityId: ids.length === 1 ? ids[0] : "",
      detail: `ส่งเข้า SAP (${settings.company}) ${ids.length} ใบเบิก ${queued} Goods Issue: ${ids.slice(0, 20).join(", ")}${ids.length > 20 ? " …" : ""}`,
    });
  }
  res.json({ success: true, requisitions: sent.size, docs: queued, changed: wanted.size - sent.size });
});

// POST /retry — ส่งเอกสารที่ SAP ไม่รับใหม่ โดยสร้างเนื้อหาใหม่จากค่าตั้งและหน่วยปัจจุบัน
sapIssuesRouter.post("/retry", async (req, res) => {
  const settings = await readKey<IssueSettings>(SETTINGS_KEY);
  if (!settings?.enabled) return res.status(409).json({ error: "ยังไม่ได้เปิดส่งใบเบิกเข้า SAP" });
  const id = Number(req.body?.id) || 0;
  const { data: links, error } = await db.from("sap_issue_txns").select("transaction_id").eq("doc_id", id);
  check(error);
  const ids = (links ?? []).map((l) => l.transaction_id);
  if (!ids.length) return res.status(409).json({ error: "เอกสารนี้ถูกจัดการไปแล้ว กรุณาโหลดใหม่" });
  const { data: logs, error: logErr } = await db.from("transaction_logs")
    .select("transaction_id,timestamp,reference_no,item_id,item_code,item_name,quantity_change,unit,unit_price,inventory(code,name,category,unit,unit_price)").in("transaction_id", ids);
  check(logErr);
  const { data: reqRow, error: reqErr } = await db.from("requisitions").select("requestor_department,requestor_name").eq("id", logs![0].reference_no!).maybeSingle();
  check(reqErr);
  const { data: doc, error: docErr } = await db.from("sap_issue_docs").select("category").eq("id", id).single();
  check(docErr);
  const build = await loadBuilder(settings.groups);
  const built = build((logs as any[]).map((l) => ({
    transaction_id: l.transaction_id, issued_at: l.timestamp, requisition_id: l.reference_no, item_id: l.item_id,
    item_code: l.inventory?.code ?? l.item_code, item_name: l.inventory?.name ?? l.item_name, category: l.inventory?.category ?? doc!.category,
    unit: l.inventory?.unit ?? l.unit ?? "", quantity: -l.quantity_change, unit_price: l.unit_price,
    department: reqRow?.requestor_department ?? "", requestor_name: reqRow?.requestor_name ?? "",
  })));
  const bad = built.lines.find((l) => l.problem);
  if (new Set((logs as any[]).map((l) => norm(l.inventory?.category))).size > 1)
    return res.status(400).json({ error: "หมวดของพัสดุในเอกสารนี้ถูกเปลี่ยน ให้กดยกเลิกเอกสาร แล้วส่งใหม่จากแท็บพร้อมส่ง" });
  if (bad) return res.status(400).json({ error: `${bad.name}: ข้อมูลยังไม่ครบ ให้กดยกเลิกเอกสารนี้ แล้วแก้ในแท็บต้องตรวจก่อน` });
  const { data, error: upErr } = await db.from("sap_issue_docs")
    .update({ status: "queued", error: "", category: built.category, doc_date: built.docDate, payload: { ...built.payload, seriesPrefix: settings.seriesPrefix }, requested_by: req.user.username, requested_at: new Date().toISOString() })
    .eq("id", id).eq("status", "failed").select("ref");
  check(upErr);
  if (!data?.length) return res.status(409).json({ error: "เอกสารนี้ถูกจัดการไปแล้ว กรุณาโหลดใหม่" });
  logAudit({ action: "SAP_ISSUE_SEND", entityType: "requisition", entityId: data[0].ref, detail: `ส่งเข้า SAP ใหม่: ${data[0].ref}` });
  res.json({ success: true });
});

// POST /cancel — ยกเลิกเอกสารที่ตัวกลางยังไม่รับไป หรือที่ SAP ไม่รับ  รายการจ่ายกลับไปรอส่ง
sapIssuesRouter.post("/cancel", async (req, res) => {
  const { data, error } = await db.from("sap_issue_docs").delete()
    .eq("id", Number(req.body?.id) || 0).in("status", ["queued", "failed"]).select("ref");
  check(error);
  if (!data?.length) return res.status(409).json({ error: "ยกเลิกไม่ได้ เพราะกำลังส่งหรือส่งแล้ว กรุณาโหลดใหม่" });
  logAudit({ action: "SAP_ISSUE_CANCEL", entityType: "requisition", entityId: data[0].ref, detail: `ยกเลิกการส่งเข้า SAP: ${data[0].ref}` });
  res.json({ success: true });
});

const txnIds = (body: any): string[] => (Array.isArray(body?.transactionIds) ? body.transactionIds : []).map(String).slice(0, 5000);

// POST /mark — บันทึกใน SAP เองแล้ว ไม่ต้องส่ง
sapIssuesRouter.post("/mark", async (req, res) => {
  const ids = txnIds(req.body);
  if (!ids.length) return res.status(400).json({ error: "ยังไม่ได้เลือกรายการ" });
  const { data, error } = await db.rpc("sap_issue_mark", { p_txns: ids, p_user: req.user.username });
  check(error);
  if (data) logAudit({ action: "SAP_ISSUE_MARK", entityType: "requisition", entityId: text(req.body?.requisitionId, 50), detail: `ทำเครื่องหมายว่าบันทึกใน SAP เองแล้ว ${data} รายการ` });
  res.json({ success: true, marked: data });
});

// POST /unmark — นำรายการที่ทำเครื่องหมายไว้กลับมารอส่ง
sapIssuesRouter.post("/unmark", async (req, res) => {
  const ids = txnIds(req.body).slice(0, 200);
  const { data, error } = await db.from("sap_issue_txns").delete().is("doc_id", null).in("transaction_id", ids).select("transaction_id");
  check(error);
  if (!data?.length) return res.status(409).json({ error: "รายการนี้ถูกจัดการไปแล้ว กรุณาโหลดใหม่" });
  logAudit({ action: "SAP_ISSUE_UNMARK", entityType: "requisition", entityId: text(req.body?.requisitionId, 50), detail: `นำ ${data.length} รายการกลับมารอส่งเข้า SAP` });
  res.json({ success: true });
});

// ── เส้นทางของตัวกลาง (ประกาศเป็นสาธารณะใน app.ts ตรวจรหัสเชื่อมต่อเอง) ──────

// POST /claim — รับงานไปทำ 1 เอกสาร (doc = null เมื่อหมดแล้ว)  body: { company } ที่ตัวกลางเข้าสู่ระบบอยู่จริง
sapIssuesRouter.post("/claim", async (req, res) => {
  if (!(await requireConnector(req, res))) return;
  const settings = await readKey<IssueSettings>(SETTINGS_KEY);
  if (!settings?.enabled) return res.json({ doc: null });
  if (text(req.body?.company, 100) !== settings.company)
    return res.status(409).json({ error: `บริษัทที่ตัวกลางเข้าอยู่ไม่ตรงกับที่ตั้งใน E-MET (${settings.company})` });
  const { data, error } = await db.rpc("sap_issue_claim", { p_company: settings.company, p_retry_minutes: RETRY_MINUTES });
  check(error);
  const d = (data as any[])?.[0];
  // marker อยู่ต้นช่อง Remarks ใน SAP  Demo ใช้คำต่างกัน เพราะเลขใบเบิกซ้ำกับ Production ได้
  res.json({ doc: d ? { ...d.payload, id: d.id, requisitionId: d.requisition_id, docDate: d.doc_date, marker: `${req.env === "demo" ? "E-MET-DEMO" : "E-MET"} ${d.ref}` } : null });
});

// POST /result — ผลของ 1 เอกสาร  ok=false ใช้เฉพาะเมื่อแน่ใจว่าไม่มีเอกสารเกิดขึ้นใน SAP
sapIssuesRouter.post("/result", async (req, res) => {
  if (!(await requireConnector(req, res))) return;
  const b = req.body ?? {};
  if (b.ok === true && !(Number.isInteger(b.docEntry) && Number.isInteger(b.docNum))) return res.status(400).json({ error: "ไม่มีเลขเอกสาร SAP" });
  const { data, error } = await db.from("sap_issue_docs").update({
    finished_at: new Date().toISOString(),
    ...(b.ok === true ? { status: "posted", error: "", sap_doc_entry: b.docEntry, sap_doc_num: b.docNum } : { status: "failed", error: text(b.error, 1000) || "ไม่ทราบสาเหตุ" }),
  }).eq("id", Number(b.id) || 0).eq("status", "sending").select("ref,company");
  check(error);
  if (data?.length) logAudit({
    actor: "SAP Connector", actorName: "โปรแกรมตัวกลาง SAP", action: b.ok === true ? "SAP_ISSUE_POSTED" : "SAP_ISSUE_FAILED", entityType: "requisition", entityId: data[0].ref,
    detail: b.ok === true ? `สร้าง Goods Issue ${b.docNum} ใน ${data[0].company} จาก ${data[0].ref}` : `SAP ไม่รับ ${data[0].ref}: ${text(b.error, 300)}`,
  });
  res.json({ success: true });
});

// POST /status — ปัญหาที่ทำให้ส่งไม่ได้เลย เช่น เข้าสู่ระบบ SAP ไม่ได้ (message ว่าง = ปกติ)
sapIssuesRouter.post("/status", async (req, res) => {
  if (!(await requireConnector(req, res))) return;
  await writeKey(STATUS_KEY, { at: new Date().toISOString(), error: text(req.body?.error, 1000) });
  res.json({ success: true });
});
