import { Buffer } from "node:buffer";
import { Router, requireRole } from "../lib/router";
import { db } from "../supabase";
import { getPublicUrl, uploadFile, deleteFile } from "../lib/storage";
import { generateDailyTransactionId } from "../lib/ids";
import { changeStock, isActiveItem, recordTransaction } from "../lib/transactions";
import { logAudit } from "../lib/audit";
import { recordOpeningStock } from "./stockAdjust";

export const inventoryRouter = Router();

// ── รายการวัสดุทั้งหมด (พร้อม url รูป) ────────────────────────
inventoryRouter.get("/", async (_req, res) => {
  const { data, error } = await db
    .from("inventory")
    .select("*,catalog(image_path)")
    .order("name", { ascending: true });
  if (error) return res.status(500).json({ error: error.message });

  const items = (data ?? []).map((it: any) => ({
    id: it.id.toString(),
    code: it.code,
    name: it.name,
    category: it.category || "",
    unit: it.unit || "",
    quantity: it.quantity,
    minQuantity: it.min_quantity,
    maxIssueQuantity: it.max_issue_quantity,
    unitPrice: it.unit_price,
    location: it.location || "",
    active: isActiveItem(it),
    createdAt: it.created_at,
    updatedAt: it.updated_at,
    imageUrl: it.catalog?.image_path ? getPublicUrl("catalog-images", it.catalog.image_path) : null,
  }));
  res.json(items);
});

// ── ค้นหาด่วน (ช่องค้นหาบนแถบบน) ─────────────────────────────
// เบา: เลือกเฉพาะคอลัมน์ที่ใช้ + จำกัด 8 แถว, ให้ฐานข้อมูลกรองเอง
inventoryRouter.get("/search", async (req, res) => {
  // ตัดอักขระที่มีความหมายพิเศษใน PostgREST filter ออก
  const q = String(req.query.q ?? "").replace(/[%,()*\\:"']/g, " ").trim().slice(0, 50);
  if (q.length < 1) return res.json([]);
  const { data, error } = await db
    .from("inventory")
    .select("*")
    .or(`code.ilike.%${q}%,name.ilike.%${q}%`)
    .order("code", { ascending: true })
    .limit(8);
  if (error) return res.status(500).json({ error: error.message });
  res.json(
    (data ?? []).map((it: any) => ({
      id: it.id.toString(),
      code: it.code,
      name: it.name,
      unit: it.unit || "",
      quantity: it.quantity ?? 0,
      minQuantity: it.min_quantity ?? 0,
      location: it.location || "",
      active: isActiveItem(it),
    }))
  );
});

// ── รายละเอียดวัสดุรายตัว (ป็อบอัพจากช่องค้นหาด่วน) ─────────────
inventoryRouter.get("/:id", async (req, res) => {
  const id = String(req.params.id);
  if (!/^\d+$/.test(id)) return res.status(400).json({ error: "รหัสไม่ถูกต้อง" });
  const { data: it, error } = await db
    .from("inventory")
    .select("*,catalog(image_path)")
    .eq("id", id)
    .maybeSingle();
  if (error) return res.status(500).json({ error: error.message });
  if (!it) return res.status(404).json({ error: "ไม่พบวัสดุ" });
  const cat: any = Array.isArray((it as any).catalog) ? (it as any).catalog[0] : (it as any).catalog;
  res.json({
    id: it.id.toString(),
    code: it.code,
    name: it.name,
    category: it.category || "",
    unit: it.unit || "",
    quantity: it.quantity ?? 0,
    minQuantity: it.min_quantity ?? 0,
    maxIssueQuantity: it.max_issue_quantity,
    unitPrice: it.unit_price ?? 0,
    location: it.location || "",
    active: isActiveItem(it),
    updatedAt: it.updated_at,
    imageUrl: cat?.image_path ? getPublicUrl("catalog-images", cat.image_path) : null,
  });
});

// ── เพิ่มวัสดุ ─────────────────────────────────────────────────
inventoryRouter.post("/", async (req, res) => {
  if (!requireRole(req, res, ["Admin", "Manager", "Staff"])) return;
  const b = req.body ?? {};
  const { data: existing } = await db.from("inventory").select("id").eq("code", b.code).maybeSingle();
  if (existing) return res.status(409).json({ error: "รหัสวัสดุนี้มีอยู่แล้ว" });

  const quantity = Math.max(0, parseInt(b.quantity) || 0);
  const { data, error } = await db
    .from("inventory")
    .insert({
      code: b.code,
      name: b.name,
      category: b.category,
      unit: b.unit,
      quantity,
      min_quantity: parseInt(b.minQuantity) || 0,
      max_issue_quantity: b.maxIssueQuantity === "" || b.maxIssueQuantity == null ? null : parseInt(b.maxIssueQuantity),
      unit_price: parseFloat(b.unitPrice) || 0,
      location: b.location || "",
    })
    .select("id,code,name,unit,quantity,unit_price")
    .single();
  if (error) return res.status(500).json({ error: error.message });
  if (quantity > 0) {
    try {
      await recordOpeningStock(data, req.user.username);
    } catch (e: any) {
      // ไม่มีประวัติ = ต้องไม่มียอด
      await db.from("inventory").delete().eq("id", data.id);
      return res.status(500).json({ error: "บันทึกประวัติยอดตั้งต้นไม่สำเร็จ จึงยังไม่ได้เพิ่มวัสดุ: " + e.message });
    }
  }
  logAudit({ action: "CREATE_INVENTORY", entityType: "inventory", entityId: data.code, detail: `เพิ่มวัสดุ: ${data.name} ยอดตั้งต้น ${quantity} ${data.unit || ""}` });
  res.json({ success: true, id: data.id.toString() });
});

// ── แก้ไขวัสดุ ─────────────────────────────────────────────────
inventoryRouter.put("/:id", async (req, res) => {
  if (!requireRole(req, res, ["Admin", "Manager", "Staff"])) return;
  const b = req.body ?? {};
  // ยอดคงเหลือแก้ที่นี่ไม่ได้ — ต้องปรับผ่าน /api/stock-adjust ซึ่งบังคับเหตุผลและเก็บประวัติ
  // (หน้าเว็บรุ่นเก่าที่ยังเปิดค้างอยู่จะส่ง quantity + originalQuantity มาด้วย)
  if (b.quantity != null && Number(b.quantity) !== Number(b.originalQuantity))
    return res.status(400).json({ error: "แก้ยอดคงเหลือจากหน้านี้ไม่ได้แล้ว กรุณาโหลดหน้าเว็บใหม่ แล้วใช้ปุ่ม \"ปรับยอด\" เพื่อระบุเหตุผล" });
  const { data, error } = await db
    .from("inventory")
    .update({
      code: b.code,
      name: b.name,
      category: b.category,
      unit: b.unit,
      min_quantity: parseInt(b.minQuantity) || 0,
      max_issue_quantity: b.maxIssueQuantity === "" || b.maxIssueQuantity == null ? null : parseInt(b.maxIssueQuantity),
      unit_price: parseFloat(b.unitPrice) || 0,
      location: b.location || "",
      updated_at: new Date().toISOString(),
    })
    .eq("id", req.params.id)
    .select("code,name");
  if (error) return res.status(500).json({ error: error.message });
  if (!data?.length) return res.status(404).json({ error: "ไม่พบวัสดุ" });
  logAudit({ action: "UPDATE_INVENTORY", entityType: "inventory", entityId: data[0].code, detail: `แก้ไขข้อมูลวัสดุ: ${data[0].name}` });
  res.json({ success: true });
});

// ── ติ๊ก Inactive / กลับมาใช้งาน ────────────────────────────────
// Inactive = เบิกใหม่ไม่ได้ และไม่นับในรายการต้องสั่งซื้อ แต่ยอดคงเหลือและประวัติยังอยู่ครบ
inventoryRouter.put("/:id/active", async (req, res) => {
  if (!requireRole(req, res, ["Admin", "Manager", "Staff"])) return;
  const active = req.body?.active;
  if (typeof active !== "boolean") return res.status(400).json({ error: "ข้อมูลไม่ถูกต้อง" });
  const { data, error } = await db
    .from("inventory")
    .update({ is_active: active, updated_at: new Date().toISOString() })
    .eq("id", req.params.id)
    .select("code,name");
  if (error) {
    const missing = error.code === "PGRST204" || error.code === "42703"; // ยังไม่มีคอลัมน์ is_active
    return res.status(missing ? 409 : 500).json({
      error: missing ? "ฐานข้อมูลนี้ยังไม่พร้อม กรุณารันไฟล์ supabase-inventory-active.sql ใน Supabase ก่อน" : error.message,
    });
  }
  if (!data?.length) return res.status(404).json({ error: "ไม่พบวัสดุ" });
  logAudit({
    action: active ? "ITEM_ACTIVE" : "ITEM_INACTIVE", entityType: "inventory", entityId: data[0].code,
    detail: `${active ? "กลับมาใช้งาน" : "ตั้งเป็น Inactive"}: ${data[0].name}`,
  });
  res.json({ success: true });
});

// ── ลบวัสดุ ────────────────────────────────────────────────────
inventoryRouter.delete("/:id", async (req, res) => {
  if (!requireRole(req, res, ["Admin", "Manager", "Staff"])) return;
  const { data, error } = await db.from("inventory").delete().eq("id", req.params.id).select("code,name,quantity,unit");
  if (error) {
    // 23503 = มีประวัติการเคลื่อนไหวหรือใบเบิกอ้างถึงอยู่
    return error.code === "23503"
      ? res.status(409).json({ error: "วัสดุนี้มีประวัติแล้ว ลบไม่ได้ ให้ติ๊ก Inactive แทน" })
      : res.status(500).json({ error: error.message });
  }
  if (data?.length) logAudit({ action: "DELETE_INVENTORY", entityType: "inventory", entityId: data[0].code, detail: `ลบวัสดุ: ${data[0].name} (ยอดตอนลบ ${data[0].quantity} ${data[0].unit || ""})` });
  res.json({ success: true });
});

// ── อัปโหลดรูปวัสดุ (base64) ───────────────────────────────────
inventoryRouter.post("/:id/image", async (req, res) => {
  if (!requireRole(req, res, ["Admin", "Manager", "Staff"])) return;
  const id = req.params.id;
  const { base64, mimeType } = req.body ?? {};
  if (!base64) return res.status(400).json({ error: "ไม่มีข้อมูลรูปภาพ" });
  try {
    const ext = (mimeType || "image/jpeg").split("/")[1] || "jpg";
    const path = `catalog/${id}.${ext}`;
    await uploadFile("catalog-images", path, Buffer.from(base64, "base64"), mimeType || "image/jpeg");

    const { data: existing } = await db.from("catalog").select("item_id").eq("item_id", id).maybeSingle();
    if (existing) {
      await db.from("catalog").update({ image_path: path, updated_at: new Date().toISOString() }).eq("item_id", id);
    } else {
      await db.from("catalog").insert({ item_id: parseInt(id), image_path: path });
    }
    res.json({ success: true, imageUrl: getPublicUrl("catalog-images", path) });
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

// ── ลบรูปวัสดุ ─────────────────────────────────────────────────
inventoryRouter.delete("/:id/image", async (req, res) => {
  if (!requireRole(req, res, ["Admin", "Manager", "Staff"])) return;
  const id = req.params.id;
  const { data: cat } = await db.from("catalog").select("item_id,image_path").eq("item_id", id).maybeSingle();
  if (cat?.image_path) await deleteFile("catalog-images", cat.image_path);
  if (cat) await db.from("catalog").update({ image_path: null, updated_at: new Date().toISOString() }).eq("item_id", id);
  res.json({ success: true });
});

// ============================================================
// ฟังก์ชันใช้ร่วม: ปรับจำนวนสต๊อก + บันทึก transaction
// (ใช้โดยโมดูล requisitions ตอนจ่ายของ)
// ============================================================
export interface InventoryDelta {
  itemId: string | number;
  quantityChange: number;
  requisitionId?: string;
  approvedByUsername?: string;
  itemName?: string;
  unit?: string;
  isBackorderFulfillment?: boolean;
  isAdditionalDispenseInBOFulFillment?: boolean;
}

export async function applyInventoryDeltas(deltas: InventoryDelta[]) {
  if (!deltas || deltas.length === 0) return;
  for (const upd of deltas) {
    if (!upd.quantityChange) continue;
    const inv = await changeStock(upd.itemId, upd.quantityChange);
    if (!inv) continue;
    const newQty = inv.quantity;

    if (upd.requisitionId && upd.quantityChange !== 0) {
      const noteSuffix = upd.isBackorderFulfillment
        ? " (Backorder Fulfillment)"
        : upd.isAdditionalDispenseInBOFulFillment
        ? " (Additional in BO Fulfillment)"
        : "";
      const txnId = await generateDailyTransactionId("TRN");
      await recordTransaction({
        transactionId: txnId,
        type: "Requisition Issue",
        referenceNo: upd.requisitionId,
        itemId: upd.itemId,
        itemCode: inv.code,
        itemName: upd.itemName || inv.name,
        quantityChange: upd.quantityChange,
        unit: upd.unit || inv.unit,
        unitPrice: inv.unit_price,
        valueChange: upd.quantityChange * inv.unit_price,
        newStockQuantity: newQty,
        receivedBy: upd.approvedByUsername,
        notes: "Issued for Requisition " + upd.requisitionId + noteSuffix,
        source: "System (Requisition)",
      });
    }
  }
}
