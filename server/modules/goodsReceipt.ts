import { Router, requireRole } from "../lib/router";
import { db } from "../supabase";
import { generateDailyTransactionId } from "../lib/ids";
import { changeStock, recordTransaction } from "../lib/transactions";
import { logAudit } from "../lib/audit";

// เฉพาะเจ้าหน้าที่ (Admin / Manager / Staff)
export const goodsReceiptRouter = Router().allow("Admin", "Manager", "Staff");

goodsReceiptRouter.get("/template", (_req, res) => {
  res.json(["ItemCode", "QuantityReceived", "UnitPrice"]);
});

goodsReceiptRouter.post("/", async (req, res) => {
  if (!requireRole(req, res, ["Admin", "Manager", "Staff"])) return;
  // ผู้รับเข้า = ผู้ที่เข้าสู่ระบบ (ไม่ใช้ค่าที่หน้าเว็บส่งมา)
  const info = { ...(req.body ?? {}), receivedByUsername: req.user.username };
  const items = info.items || [];
  if (!items.length) return res.status(400).json({ error: "No items provided." });

  try {
    const { data: allInv } = await db.from("inventory").select("id,code,name,unit,quantity,unit_price");
    const byCode: Record<string, any> = {};
    (allInv ?? []).forEach((r: any) => (byCode[r.code.trim().toLowerCase()] = r));

    const results: any[] = [];
    let hadError = false;

    for (const item of items) {
      const code = String(item.itemCode).trim().toLowerCase();
      const inv = byCode[code];
      if (!inv) { results.push({ itemCode: item.itemCode, success: false, message: "ไม่พบรหัสวัสดุ" }); hadError = true; continue; }

      const qty = parseInt(item.quantityReceived);
      if (isNaN(qty) || qty <= 0) { results.push({ itemCode: item.itemCode, success: false, message: "จำนวนไม่ถูกต้อง" }); hadError = true; continue; }

      let unitPrice = inv.unit_price || 0;
      let updatePrice = false;
      if (item.unitPrice !== undefined && item.unitPrice !== null && !isNaN(parseFloat(item.unitPrice))) {
        unitPrice = parseFloat(item.unitPrice);
        updatePrice = unitPrice !== inv.unit_price;
      }

      const updated = await changeStock(inv.id, qty, updatePrice ? { unit_price: unitPrice } : {});
      if (!updated) { results.push({ itemCode: item.itemCode, success: false, message: "ไม่พบรหัสวัสดุ" }); hadError = true; continue; }
      const newQty = updated.quantity;

      const txnId = await generateDailyTransactionId("GRN");
      await recordTransaction({
        transactionId: txnId, timestamp: new Date(info.receiptDate || Date.now()).toISOString(),
        type: "Goods Receipt", referenceNo: info.referenceNo || "Manual GRN", itemId: inv.id,
        itemCode: inv.code, itemName: inv.name, quantityChange: qty, unit: inv.unit,
        unitPrice, valueChange: qty * unitPrice, newStockQuantity: newQty,
        receivedBy: info.receivedByUsername, notes: info.notes || "", source: info.source,
      });
      results.push({ itemCode: item.itemCode, success: true, newStock: newQty, unitPriceUsed: unitPrice, inventoryPriceUpdated: updatePrice });
    }

    if (hadError) return res.json({ success: false, message: "บางรายการล้มเหลว", details: results });
    logAudit({ actor: info.receivedByUsername, action: "GOODS_RECEIPT", entityType: "inventory", entityId: info.referenceNo || "", detail: `รับวัสดุเข้าคลัง ${results.filter((r: any) => r.success).length} รายการ (อ้างอิง ${info.referenceNo || "-"})` });
    res.json({ success: true, message: "รับวัสดุเข้าคลังสำเร็จ", details: results });
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});
