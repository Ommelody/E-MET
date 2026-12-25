import { Router } from "../lib/router";
import { db } from "../supabase";
import { ADJUST_REASONS, OPENING_REASON, reasonsFor, STOCK_COUNT_REASON } from "../lib/adjustReasons";
import { bkkEndISO, bkkStartISO } from "../lib/bkkTime";
import { logAudit } from "../lib/audit";
import { changeStock, recordTransactions, STOCK_ADJUST_TYPE, STOCK_COUNT_TYPE } from "../lib/transactions";

// เฉพาะเจ้าหน้าที่ (Admin / Manager / Staff)
export const stockAdjustRouter = Router().allow("Admin", "Manager", "Staff");

const MAX_ROWS = 1000;
const MAX_QTY = 1_000_000_000;
const text = (v: unknown, max: number) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max);

/** หมายเหตุใน log: "<เหตุผล>: <ยอดเดิม> → <ยอดใหม่> · <รายละเอียด>" (อ่านกลับด้วย parseNotes) */
const buildNotes = (reason: string, from: number, to: number, detail: string) =>
  `${reason}: ${from} → ${to}${detail ? ` · ${detail}` : ""}`;

function parseNotes(l: { type: string; notes?: string | null }) {
  const notes = l.notes || "";
  const dot = notes.indexOf(" · ");
  const detail = dot === -1 ? "" : notes.slice(dot + 3);
  if (l.type === STOCK_COUNT_TYPE) return { reason: STOCK_COUNT_REASON, detail: detail || notes };
  const colon = notes.indexOf(": ");
  return { reason: colon === -1 ? "ไม่ระบุ" : notes.slice(0, colon), detail };
}

/** บันทึกยอดตั้งต้นของวัสดุที่เพิ่มใหม่ เพื่อให้ประวัติเริ่มจากยอดที่ถูกต้อง */
export function recordOpeningStock(item: { id: number; code: string; name: string; unit: string; quantity: number; unit_price: number }, username: string) {
  return recordTransactions("ADJ", [{
    type: STOCK_ADJUST_TYPE, itemId: item.id, itemCode: item.code, itemName: item.name, unit: item.unit,
    quantityChange: item.quantity, unitPrice: item.unit_price, valueChange: item.quantity * (item.unit_price || 0),
    newStockQuantity: item.quantity, receivedBy: username,
    notes: buildNotes(OPENING_REASON, 0, item.quantity, ""), source: "คลังพัสดุ",
  }]);
}

/** ประวัติการปรับยอดทั้งหมด (ปรับรายรายการ + ตรวจนับ) ใหม่สุดก่อน */
export async function listAdjustments(f: { startDate?: string; endDate?: string; startTime?: string; endTime?: string }) {
  let q = db.from("transaction_logs").select("*").in("type", [STOCK_ADJUST_TYPE, STOCK_COUNT_TYPE])
    .order("timestamp", { ascending: false }).order("transaction_id", { ascending: false }).limit(MAX_ROWS);
  if (f.startDate) q = q.gte("timestamp", bkkStartISO(f.startDate, f.startTime));
  if (f.endDate) q = q.lte("timestamp", bkkEndISO(f.endDate, f.endTime));
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  const usernames = [...new Set((data ?? []).map((l: any) => l.received_by).filter(Boolean))];
  const { data: users } = usernames.length ? await db.from("users").select("username,name").in("username", usernames) : { data: [] };
  const names = new Map((users ?? []).map((u: any) => [u.username, u.name]));
  const rows = (data ?? []).map((l: any) => ({
    id: l.transaction_id, timestamp: l.timestamp, itemId: l.item_id == null ? null : String(l.item_id), itemCode: l.item_code || "", itemName: l.item_name || "",
    unit: l.unit || "", from: (l.new_stock_quantity ?? 0) - (l.quantity_change || 0), to: l.new_stock_quantity ?? 0, diff: l.quantity_change || 0,
    value: Number(l.value_change) || 0, ...parseNotes(l), referenceNo: l.reference_no || "",
    username: l.received_by || "", by: names.get(l.received_by) || l.received_by || "-", source: l.source === "Stock Count Upload" ? "ตรวจนับสต๊อก" : l.source || "",
  }));
  return { rows, truncated: rows.length === MAX_ROWS };
}

stockAdjustRouter.get("/", async (req, res) => {
  res.json(await listAdjustments(req.query));
});

/**
 * ปรับยอดวัสดุ 1 รายการ — จุดเดียวที่แก้ยอดด้วยมือได้ (ฟอร์มแก้ไขวัสดุแก้ยอดไม่ได้แล้ว)
 * body: { itemId, expectedQuantity, newQuantity, reason, detail, referenceNo, via }
 *  - expectedQuantity = ยอดที่ผู้ใช้เห็นตอนกรอก ถ้ามีการเบิกหรือรับระหว่างนั้นจะไม่ปรับและให้ตรวจใหม่
 */
stockAdjustRouter.post("/", async (req, res) => {
  const b = req.body ?? {};
  const itemId = String(b.itemId ?? "");
  const expected = b.expectedQuantity;
  const next = b.newQuantity;
  const detail = text(b.detail, 300);
  const referenceNo = text(b.referenceNo, 50);
  const via = text(b.via, 40) || "ปรับปรุงสต๊อก";
  if (!/^\d+$/.test(itemId)) return res.status(400).json({ error: "กรุณาเลือกวัสดุ" });
  if (!Number.isInteger(expected) || !Number.isInteger(next) || next < 0 || next > MAX_QTY)
    return res.status(400).json({ error: "จำนวนต้องเป็นจำนวนเต็มตั้งแต่ 0 ขึ้นไป" });
  const diff = next - expected;
  if (diff === 0) return res.status(400).json({ error: "ยอดใหม่เท่ากับยอดเดิม ไม่มีอะไรต้องปรับ" });
  const reason = ADJUST_REASONS.find((r) => r.label === b.reason);
  if (!reason) return res.status(400).json({ error: "กรุณาเลือกเหตุผลที่ปรับยอด" });
  if (!reasonsFor(diff).includes(reason))
    return res.status(400).json({ error: `เหตุผล "${reason.label}" ใช้กับการ${diff > 0 ? "เพิ่ม" : "ลด"}ยอดไม่ได้` });
  if (reason.needDetail && !detail) return res.status(400).json({ error: `เหตุผล "${reason.label}" ต้องระบุรายละเอียดด้วย` });

  const { data, error } = await db.from("inventory")
    .update({ quantity: next, updated_at: new Date().toISOString() })
    .eq("id", itemId).eq("quantity", expected)
    .select("id,code,name,unit,unit_price");
  if (error) throw new Error(error.message);
  const item = data?.[0];
  if (!item) return res.status(409).json({ error: "ยอดคงเหลือเปลี่ยนไประหว่างที่กรอก กรุณาตรวจยอดล่าสุดแล้วลองใหม่" });

  let id: string;
  try {
    [id] = await recordTransactions("ADJ", [{
      type: STOCK_ADJUST_TYPE, referenceNo, itemId: item.id, itemCode: item.code, itemName: item.name, unit: item.unit,
      quantityChange: diff, unitPrice: item.unit_price, valueChange: diff * (item.unit_price || 0), newStockQuantity: next,
      receivedBy: req.user.username, notes: buildNotes(reason.label, expected, next, detail), source: via,
    }]);
  } catch (e: any) {
    // บันทึกประวัติไม่ได้ = ต้องไม่มีการแก้ยอด
    await changeStock(item.id, -diff);
    throw new Error("บันทึกประวัติไม่สำเร็จ จึงไม่ได้ปรับยอด: " + e.message);
  }
  logAudit({
    action: "STOCK_ADJUST", entityType: "inventory", entityId: id,
    detail: `ปรับยอด ${item.code} ${item.name}: ${expected} → ${next} ${item.unit || ""} (${diff > 0 ? "+" : ""}${diff}) เหตุผล: ${reason.label}${detail ? ` · ${detail}` : ""} [${via}]`,
  });
  res.json({ success: true, id, quantity: next, diff });
});
