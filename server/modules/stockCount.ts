import { Router } from "../lib/router";
import { db } from "../supabase";
import { recordTransactions, STOCK_COUNT_TYPE } from "../lib/transactions";
import { logAudit } from "../lib/audit";

// เฉพาะเจ้าหน้าที่ (Admin / Manager / Staff)
export const stockCountRouter = Router().allow("Admin", "Manager", "Staff");

const MAX_ITEMS = 500;
const CONFIRM_ROLES = ["Admin", "Manager"];

/**
 * ยืนยันผลการตรวจนับสต๊อก — ตั้งยอดคงเหลือ = ยอดที่นับได้จริง
 * ไฟล์ถูกอ่าน/เทียบส่วนต่างที่ฝั่ง browser แล้ว ฝั่งนี้รับเฉพาะรายการที่ต้องปรับ
 *
 * body: { username, countDate, referenceNo, notes (เหตุผล บังคับกรอก), items: [{ itemId, countedQuantity, expectedQuantity, note }] }
 *  - expectedQuantity = ยอดในระบบตอนที่ผู้ใช้ดูพรีวิว ถ้ายอดในระบบเปลี่ยนไปแล้ว (มีเบิก/รับระหว่างนั้น)
 *    จะไม่ปรับรายการนั้นและแจ้งกลับให้ตรวจใหม่
 *
 * ทำงานแบบ batch (select 1 ครั้ง, upsert 1 ครั้ง, insert log 1 ครั้ง) เพื่อไม่ให้เกิน
 * จำนวน subrequest / CPU ของ Workers Free
 */
stockCountRouter.post("/apply", async (req, res) => {
  const b = req.body ?? {};
  const username = req.user.username; // ผู้ยืนยันปรับยอด = ผู้ที่เข้าสู่ระบบ
  const items: any[] = Array.isArray(b.items) ? b.items : [];
  if (!items.length) return res.status(400).json({ error: "ไม่มีรายการที่ต้องปรับยอด" });
  const notes = String(b.notes || "").trim().slice(0, 300);
  if (!notes) return res.status(400).json({ error: "กรุณาระบุเหตุผลที่ปรับยอด" });
  if (items.length > MAX_ITEMS) return res.status(400).json({ error: `ปรับได้ครั้งละไม่เกิน ${MAX_ITEMS} รายการ` });

  try {
    const { data: actor } = await db.from("users").select("username,name,role").eq("username", username).maybeSingle();
    if (!actor || !CONFIRM_ROLES.includes(actor.role)) {
      return res.status(403).json({ error: "เฉพาะ Admin หรือ Manager เท่านั้นที่ยืนยันปรับยอดได้" });
    }

    const wanted = new Map<string, { counted: number; expected: number | null; note: string }>();
    for (const it of items) {
      const id = String(it.itemId ?? "").trim();
      const counted = Number(it.countedQuantity);
      if (!id || !Number.isInteger(counted) || counted < 0) {
        return res.status(400).json({ error: `จำนวนนับไม่ถูกต้อง (รายการ ${it.itemCode || id})` });
      }
      const expected = it.expectedQuantity == null ? null : Number(it.expectedQuantity);
      wanted.set(id, { counted, expected, note: String(it.note || "").trim().slice(0, 200) });
    }

    const { data: invRows, error: invErr } = await db
      .from("inventory")
      .select("id,code,name,unit,quantity,unit_price")
      .in("id", [...wanted.keys()]);
    if (invErr) throw new Error(invErr.message);

    const now = new Date();
    const nowIso = now.toISOString();
    const updates: any[] = [];
    const changed: any[] = [];
    const skipped: any[] = [];
    for (const inv of invRows ?? []) {
      const w = wanted.get(String(inv.id))!;
      const current = inv.quantity || 0;
      if (w.expected != null && w.expected !== current) {
        skipped.push({ itemCode: inv.code, itemName: inv.name, reason: `ยอดในระบบเปลี่ยนเป็น ${current} ระหว่างตรวจสอบ` });
        continue;
      }
      const diff = w.counted - current;
      if (diff === 0) continue;
      updates.push({ id: inv.id, code: inv.code, name: inv.name, quantity: w.counted, updated_at: nowIso });
      changed.push({ inv, current, counted: w.counted, diff, note: w.note });
    }
    const found = new Set((invRows ?? []).map((r: any) => String(r.id)));
    for (const id of wanted.keys()) if (!found.has(id)) skipped.push({ itemCode: id, reason: "ไม่พบวัสดุในระบบ" });

    if (updates.length) {
      const { error: upErr } = await db.from("inventory").upsert(updates, { onConflict: "id" });
      if (upErr) throw new Error(upErr.message);

      const referenceNo = String(b.referenceNo || "").trim() || `SC-${nowIso.slice(2, 10).replace(/-/g, "")}`;
      const countDate = b.countDate ? String(b.countDate) : nowIso.slice(0, 10);
      await recordTransactions(
        "ADJ",
        changed.map((c) => ({
          timestamp: nowIso,
          type: STOCK_COUNT_TYPE,
          referenceNo,
          itemId: c.inv.id,
          itemCode: c.inv.code,
          itemName: c.inv.name,
          quantityChange: c.diff,
          unit: c.inv.unit,
          unitPrice: c.inv.unit_price,
          valueChange: c.diff * (c.inv.unit_price || 0),
          newStockQuantity: c.counted,
          receivedBy: username,
          notes: `ตรวจนับ ${countDate}: ระบบ ${c.current} → นับได้ ${c.counted} · ${[notes, c.note].filter(Boolean).join(" · ")}`,
          source: "Stock Count Upload",
        }))
      );

      const plus = changed.filter((c) => c.diff > 0).length;
      logAudit({
        actor: username,
        actorName: actor.name,
        actorRole: actor.role,
        action: "STOCK_COUNT_ADJUST",
        entityType: "inventory",
        entityId: referenceNo,
        detail: `ปรับยอดตามผลตรวจนับ ${changed.length} รายการ (เพิ่ม ${plus} / ลด ${changed.length - plus}) วันที่นับ ${countDate} เหตุผล: ${notes}`,
        ip: req.ip,
      });
    }

    res.json({
      success: true,
      adjusted: changed.map((c) => ({ itemCode: c.inv.code, itemName: c.inv.name, from: c.current, to: c.counted, diff: c.diff })),
      skipped,
    });
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});
