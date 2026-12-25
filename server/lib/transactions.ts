import { db } from "../supabase";

export interface TxnInput {
  transactionId: string;
  timestamp?: string;
  type: string;
  referenceNo?: string | null;
  itemId?: number | string | null;
  itemCode?: string;
  itemName?: string;
  quantityChange: number;
  unit?: string;
  unitPrice?: number;
  valueChange?: number;
  newStockQuantity?: number;
  receivedBy?: string;
  notes?: string;
  source?: string;
}

/** บันทึกความเคลื่อนไหวสต๊อกลง transaction_logs */
export async function recordTransaction(tx: TxnInput) {
  const { error } = await db.from("transaction_logs").insert({
    transaction_id: tx.transactionId,
    timestamp: tx.timestamp || new Date().toISOString(),
    type: tx.type,
    reference_no: tx.referenceNo || null,
    item_id: tx.itemId ? parseInt(String(tx.itemId)) : null,
    item_code: tx.itemCode,
    item_name: tx.itemName,
    quantity_change: tx.quantityChange,
    unit: tx.unit,
    unit_price: Number(tx.unitPrice) || 0,
    value_change: Number(tx.valueChange) || 0,
    new_stock_quantity: tx.newStockQuantity,
    received_by: tx.receivedBy,
    notes: tx.notes || "",
    source: tx.source,
  });
  if (error) throw new Error(error.message);
}

/**
 * พัสดุยังใช้งานอยู่หรือไม่ (false = ถูกติ๊ก Inactive)
 * อ่านแถวด้วย select("*") เพื่อให้ฐานข้อมูลที่ยังไม่ได้รัน supabase-inventory-active.sql ทำงานต่อได้ (ถือว่าใช้งานทุกรายการ)
 */
export const isActiveItem = (row: any) => row?.is_active !== false;

/** ประเภท log ของการปรับยอดจากการตรวจนับสต๊อก */
export const STOCK_COUNT_TYPE = "Stock Count Adjustment";

/** ประเภท log ของการปรับยอดรายรายการพร้อมเหตุผล (หน้าปรับปรุงสต๊อก) */
export const STOCK_ADJUST_TYPE = "Stock Adjustment";

/** log นี้เป็นการปรับยอด (ปรับรายรายการ หรือปรับตามผลตรวจนับ) หรือไม่ */
export const isAdjustment = (l: { type?: string }) => l.type === STOCK_COUNT_TYPE || l.type === STOCK_ADJUST_TYPE;

/** ประเภท log ของการลดยอดเมื่อใบรับสินค้าถูกยกเลิกหรือคืนใน SAP (บันทึกโดยฟังก์ชัน sap_receipts_post ในฐานข้อมูล) */
export const RECEIPT_REVERSAL_TYPE = "Goods Receipt Reversal";

/** log นี้ทำให้สต๊อกเพิ่ม (รับเข้า หรือปรับยอดเป็นบวก) หรือไม่ */
export function isInbound(l: { type?: string; quantity_change?: number }) {
  return l.type === "Goods Receipt" || (isAdjustment(l) && (l.quantity_change || 0) > 0);
}

/** ชื่อประเภทการเคลื่อนไหวที่แสดงในทุกหน้า */
export function movementLabel(l: { type?: string; quantity_change?: number }) {
  if (l.type === STOCK_COUNT_TYPE) return "ปรับยอดตรวจนับ";
  if (l.type === STOCK_ADJUST_TYPE) return "ปรับปรุงสต๊อก";
  if (l.type === RECEIPT_REVERSAL_TYPE) return "ยกเลิก/คืนรับเข้า";
  return isInbound(l) ? "รับเข้า" : "จ่ายออก";
}

/**
 * เปลี่ยนยอดคงเหลือ 1 รายการ คืนแถวหลังเปลี่ยน (null = ไม่พบวัสดุ)
 * บันทึกเฉพาะเมื่อยอดยังเป็นค่าที่เพิ่งอ่าน ถ้ามีคนอื่นเปลี่ยนไปก่อน (เช่น ระบบรับของจาก SAP) จะอ่านใหม่แล้วคำนวณอีกครั้ง
 */
export async function changeStock(itemId: string | number, change: number, extra: Record<string, unknown> = {}) {
  for (let i = 0; i < 5; i++) {
    const { data: inv, error } = await db.from("inventory").select("quantity").eq("id", itemId).maybeSingle();
    if (error) throw new Error(error.message);
    if (!inv) return null;
    const { data, error: upErr } = await db
      .from("inventory")
      .update({ ...extra, quantity: Math.max(0, (inv.quantity || 0) + change), updated_at: new Date().toISOString() })
      .eq("id", itemId)
      .eq("quantity", inv.quantity)
      .select("id,quantity,unit_price,code,name,unit");
    if (upErr) throw new Error(upErr.message);
    if (data?.length) return data[0];
  }
  throw new Error("ยอดคงเหลือกำลังถูกแก้ไขพร้อมกัน กรุณาลองใหม่");
}

/**
 * บันทึกหลายรายการในครั้งเดียว — สร้างเลขที่ <PREFIX>-YYMMDDNNNN ต่อเนื่องกัน
 * ใช้ query เดียวหาเลขล่าสุด + insert เดียว (ประหยัด subrequest บน Workers Free)
 */
export async function recordTransactions(prefix: string, txs: Omit<TxnInput, "transactionId">[]) {
  if (!txs.length) return [];
  const now = new Date(Date.now() + 7 * 3600_000); // วันที่ตามเวลาไทย
  const ymd = now.getUTCFullYear().toString().slice(-2) + (now.getUTCMonth() + 1).toString().padStart(2, "0") + now.getUTCDate().toString().padStart(2, "0");
  const dateStr = `${prefix}-${ymd}`;
  // ถ้ามีคนบันทึกพร้อมกันจนเลขชนกัน (23505) ให้หาเลขล่าสุดใหม่แล้วลองอีกครั้ง
  for (let attempt = 1; ; attempt++) {
    const { data } = await db
      .from("transaction_logs")
      .select("transaction_id")
      .like("transaction_id", `${dateStr}%`)
      .order("transaction_id", { ascending: false })
      .limit(1);
    let n = data && data.length ? parseInt(data[0].transaction_id.slice(dateStr.length)) || 0 : 0;
    const rows = txs.map((tx) => ({
      transaction_id: dateStr + (++n).toString().padStart(4, "0"),
      timestamp: tx.timestamp || new Date().toISOString(),
      type: tx.type,
      reference_no: tx.referenceNo || null,
      item_id: tx.itemId ? parseInt(String(tx.itemId)) : null,
      item_code: tx.itemCode,
      item_name: tx.itemName,
      quantity_change: tx.quantityChange,
      unit: tx.unit,
      unit_price: Number(tx.unitPrice) || 0,
      value_change: Number(tx.valueChange) || 0,
      new_stock_quantity: tx.newStockQuantity,
      received_by: tx.receivedBy,
      notes: tx.notes || "",
      source: tx.source,
    }));
    const { error } = await db.from("transaction_logs").insert(rows);
    if (!error) return rows.map((r) => r.transaction_id);
    if (error.code !== "23505" || attempt === 8) throw new Error(error.message);
    await new Promise((r) => setTimeout(r, Math.random() * 60 * attempt));
  }
}
