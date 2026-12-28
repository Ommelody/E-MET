/**
 * /api/purchase-requests — ใบเสนอความต้องการซื้อ / จ้าง / เช่า
 *
 * ทำจากหน้า "จุดสั่งซื้ออัตโนมัติ" (รายการเดียวหรือหลายรายการต่อใบ)
 * เก็บเป็น 1 แถวต่อ 1 ใบ ในตาราง purchase_requests (docs/supabase-purchase-requests.sql)
 * รหัส ชื่อ หน่วย และยอดเงินทุกช่องคิดที่เซิร์ฟเวอร์ ไม่ใช้ค่าที่หน้าเว็บส่งมา
 */
import { Router } from "../lib/router";
import { db } from "../supabase";
import { logAudit } from "../lib/audit";
import { nextPurchaseRequestId } from "../lib/ids";
import { getSettings } from "../lib/settings";

// เฉพาะเจ้าหน้าที่ (Admin / Manager / Staff)
export const purchaseRequestsRouter = Router().allow("Admin", "Manager", "Staff");

const MAX_ITEMS = 100;
const MAX_ROWS = 500;
const MAX_QTY = 1_000_000_000;
const MAX_TOTAL = 999_999_999_999; // numeric(14,2)
const VAT_RATE = 0.07;
const COMMITTEE_SIZE = 3;

const NOT_INSTALLED = "ฐานข้อมูลนี้ยังไม่พร้อม กรุณารันไฟล์ supabase-purchase-requests.sql ใน Supabase ก่อน";
const missing = (error: any) => ["PGRST205", "42P01"].includes(error?.code);
const fail = (error: any): never => { throw new Error(missing(error) ? NOT_INSTALLED : error.message); };

const line = (v: unknown, max: number) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const isDate = (s: unknown): s is string =>
  typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(Date.parse(s)) && new Date(s).toISOString().slice(0, 10) === s;

export const toClient = (r: any) => ({
  id: r.id, docDate: r.doc_date, kind: r.kind, department: r.department, phone: r.phone, budgetRef: r.budget_ref, note: r.note,
  vatMode: r.vat_mode, items: r.items ?? [], committee: r.committee ?? [],
  subtotal: Number(r.subtotal), vat: Number(r.vat), total: Number(r.total),
  status: r.status, cancelReason: r.cancel_reason, createdBy: r.created_by, createdByName: r.created_by_name,
  createdAt: r.created_at, updatedAt: r.updated_at,
  // ฐานที่ยังไม่ได้รันไฟล์ SQL รุ่นใหม่ไม่มีคอลัมน์ sap_* ถือว่ายังไม่เคยส่ง
  sap: r.sap_status ? { status: r.sap_status, company: r.sap_company, error: r.sap_error, docNum: r.sap_doc_num, requestedBy: r.sap_requested_by, requestedAt: r.sap_requested_at, finishedAt: r.sap_finished_at } : null,
});

/** ตรวจและคำนวณเนื้อหาเอกสาร — คืน { error } ถ้าข้อมูลไม่ครบ */
async function buildDoc(b: any): Promise<{ error: string } | { row: Record<string, any> }> {
  if (!isDate(b.docDate)) return { error: "กรุณาระบุวันที่ของเอกสาร" };
  if (!["buy", "hire", "rent"].includes(b.kind)) return { error: "กรุณาเลือกประเภท ซื้อ / จ้าง / เช่า" };
  if (!["add", "included", "none"].includes(b.vatMode)) return { error: "กรุณาเลือกวิธีคิดภาษีมูลค่าเพิ่ม" };
  const department = line(b.department, 200);
  if (!department) return { error: "กรุณาระบุหน่วยงานที่เสนอ" };
  const input: any[] = Array.isArray(b.items) ? b.items : [];
  if (!input.length) return { error: "กรุณาเลือกอย่างน้อย 1 รายการ" };
  if (input.length > MAX_ITEMS) return { error: `ใบหนึ่งใส่ได้ไม่เกิน ${MAX_ITEMS} รายการ` };
  const ids = input.map((i) => String(i?.itemId ?? ""));
  if (ids.some((id) => !/^\d{1,18}$/.test(id)) || new Set(ids).size !== ids.length) return { error: "รายการพัสดุไม่ถูกต้อง" };

  const { data, error } = await db.from("inventory").select("id,code,name,unit").in("id", ids);
  if (error) throw new Error(error.message);
  const byId = new Map((data ?? []).map((i: any) => [String(i.id), i]));

  const items: any[] = [];
  for (const i of input) {
    const inv: any = byId.get(String(i.itemId));
    if (!inv) return { error: "มีรายการที่ไม่อยู่ในคลังพัสดุแล้ว กรุณาเอาออกจากใบก่อน" };
    const { quantity, unitPrice } = i;
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > MAX_QTY) return { error: `จำนวนของ "${inv.name}" ต้องเป็นจำนวนเต็มตั้งแต่ 1 ขึ้นไป` };
    if (typeof unitPrice !== "number" || !Number.isFinite(unitPrice) || unitPrice < 0) return { error: `ราคาต่อหน่วยของ "${inv.name}" ไม่ถูกต้อง` };
    const usage = Number(i.monthlyUsage);
    const price = round2(unitPrice);
    items.push({
      itemId: String(inv.id), code: inv.code, name: inv.name, unit: inv.unit || "",
      monthlyUsage: Number.isFinite(usage) && usage > 0 ? round2(usage) : 0,
      quantity, unitPrice: price, amount: round2(quantity * price),
    });
  }

  // included = ราคาที่กรอกรวม VAT แล้ว จึงถอด VAT ออกจากยอดรวม
  const sum = round2(items.reduce((s, i) => s + i.amount, 0));
  const total = b.vatMode === "add" ? round2(sum + round2(sum * VAT_RATE)) : sum;
  const subtotal = b.vatMode === "included" ? round2(sum / (1 + VAT_RATE)) : sum;
  if (total > MAX_TOTAL) return { error: "ยอดรวมสูงเกินไป กรุณาตรวจจำนวนและราคา" };

  const committee = (Array.isArray(b.committee) ? b.committee : []).slice(0, COMMITTEE_SIZE).map((n: unknown) => line(n, 100));
  return {
    row: {
      doc_date: b.docDate, kind: b.kind, department, phone: line(b.phone, 50), budget_ref: line(b.budgetRef, 100),
      note: String(b.note ?? "").trim().slice(0, 1000), vat_mode: b.vatMode, items, committee,
      subtotal, vat: round2(total - subtotal), total,
    },
  };
}

const describe = (row: any) => `${row.items.length} รายการ รวม ${Number(row.total).toLocaleString("en-US", { minimumFractionDigits: 2 })} บาท`;

/** รายการเอกสาร ใหม่สุดก่อน (ready = false ถ้ายังไม่ได้สร้างตาราง) */
purchaseRequestsRouter.get("/", async (_req, res) => {
  const { data, error } = await db.from("purchase_requests").select("*")
    .order("created_at", { ascending: false }).order("id", { ascending: false }).limit(MAX_ROWS);
  if (missing(error)) return res.json({ ready: false, rows: [], truncated: false });
  if (error) fail(error);
  res.json({ ready: true, rows: (data ?? []).map(toClient), truncated: data!.length === MAX_ROWS });
});

purchaseRequestsRouter.post("/", async (req, res) => {
  const doc = await buildDoc(req.body ?? {});
  if ("error" in doc) return res.status(400).json(doc);
  const settings = await getSettings();
  // id เป็น primary key: ถ้ามีคนออกใบพร้อมกันแล้วเลขซ้ำ ให้ขอเลขใหม่
  for (let attempt = 0; attempt < 10; attempt++) {
    const id = await nextPurchaseRequestId(settings, attempt < 5 ? 0 : attempt - 4).catch(fail);
    const { data, error } = await db.from("purchase_requests")
      .insert({ ...doc.row, id, created_by: req.user.username, created_by_name: req.user.name }).select("*").single();
    if (error?.code === "23505") continue;
    if (error) fail(error);
    logAudit({ action: "PR_CREATE", entityType: "purchase_request", entityId: id, detail: `ออกใบเสนอความต้องการซื้อ ${describe(doc.row)}` });
    return res.json(toClient(data));
  }
  res.status(409).json({ error: "ออกเลขที่เอกสารไม่สำเร็จ กรุณาลองใหม่ หรือตรวจรูปแบบเลขที่ในตั้งค่าระบบ" });
});

export const STALE = "ใบนี้ถูกแก้ไข ยกเลิก หรือส่งไปแล้ว กรุณาโหลดหน้าใหม่แล้วลองอีกครั้ง";
/** ใบที่ยังใช้อยู่และเป็นชุดที่ผู้ใช้เห็น (updatedAt) — null ถ้าไม่ใช่ */
export async function readActive(id: unknown, updatedAt: unknown): Promise<any | null> {
  const { data, error } = await db.from("purchase_requests").select("*")
    .eq("id", String(id ?? "")).eq("status", "active").eq("updated_at", String(updatedAt ?? "")).maybeSingle();
  if (error && error.code !== "22007") fail(error); // 22007 = updatedAt ไม่ใช่เวลา
  return data ?? null;
}
/** บันทึกทับแถวที่อ่านมา ทุกการเปลี่ยนแปลงขยับ updated_at  คืน null ถ้ามีคนเปลี่ยนไปก่อน */
export async function saveOver(row: any, change: Record<string, any>): Promise<any | null> {
  const { data, error } = await db.from("purchase_requests").update({ ...change, updated_at: new Date().toISOString() })
    .eq("id", row.id).eq("status", "active").eq("updated_at", row.updated_at).select("*");
  if (error) fail(error);
  return data?.[0] ?? null;
}
const inFlight = (row: any) => ["queued", "sending"].includes(row.sap_status);

purchaseRequestsRouter.put("/", async (req, res) => {
  const doc = await buildDoc(req.body ?? {});
  if ("error" in doc) return res.status(400).json(doc);
  const id = String(req.body.id ?? "");
  const current = await readActive(id, req.body.updatedAt);
  if (current && (inFlight(current) || current.sap_status === "posted")) return res.status(409).json({ error: "ใบนี้ส่งเข้า SAP แล้ว จึงแก้ไขไม่ได้" });
  // แก้ใบที่ SAP ไม่รับ = กลับเป็นร่าง
  const saved = current && await saveOver(current, { ...doc.row, ...(current.sap_status ? { sap_status: null, sap_error: "", sap_payload: null } : {}) });
  if (!saved) return res.status(409).json({ error: STALE });
  logAudit({ action: "PR_UPDATE", entityType: "purchase_request", entityId: id, detail: `แก้ไขใบเสนอความต้องการซื้อ ${describe(doc.row)}` });
  res.json(toClient(saved));
});

purchaseRequestsRouter.post("/cancel", async (req, res) => {
  const b = req.body ?? {};
  const id = String(b.id ?? "");
  const reason = line(b.reason, 300);
  if (!reason) return res.status(400).json({ error: "กรุณาระบุเหตุผลที่ยกเลิก" });
  const current = await readActive(id, b.updatedAt);
  if (current && inFlight(current)) return res.status(409).json({ error: "กำลังส่งเข้า SAP ให้ถอนการส่งหรือรอผลก่อนยกเลิก" });
  const saved = current && await saveOver(current, { status: "cancelled", cancel_reason: reason });
  if (!saved) return res.status(409).json({ error: STALE });
  logAudit({ action: "PR_CANCEL", entityType: "purchase_request", entityId: id, detail: `ยกเลิกใบเสนอความต้องการซื้อ เหตุผล: ${reason}${saved.sap_status === "posted" ? ` (Purchase Request ${saved.sap_doc_num} ใน SAP ไม่ได้ถูกยกเลิก)` : ""}` });
  res.json(toClient(saved));
});
