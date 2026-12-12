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

/** ประเภท log ของการปรับยอดจากการตรวจนับสต๊อก */
export const STOCK_COUNT_TYPE = "Stock Count Adjustment";

/** log นี้ทำให้สต๊อกเพิ่ม (รับเข้า หรือปรับยอดตรวจนับเป็นบวก) หรือไม่ */
export function isInbound(l: { type?: string; quantity_change?: number }) {
  return l.type === "Goods Receipt" || (l.type === STOCK_COUNT_TYPE && (l.quantity_change || 0) > 0);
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
  const { data } = await db
    .from("transaction_logs")
    .select("transaction_id")
    .like("transaction_id", `${dateStr}%`)
    .order("transaction_id", { ascending: false })
    .limit(1);
  let n = data && data.length ? parseInt(data[0].transaction_id.slice(dateStr.length)) || 0 : 0;
  const rows = txs.map((tx) => ({
    transaction_id: dateStr + (++n).toString().padStart(4, "0"),
    timestamp: tx.timestamp || now.toISOString(),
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
  if (error) throw new Error(error.message);
  return rows.map((r) => r.transaction_id);
}
