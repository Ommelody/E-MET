import { Router, requireRole } from "../lib/router";
import { db } from "../supabase";
import { bkkStartISO, bkkEndISO } from "../lib/bkkTime";

export const auditRouter = Router();

// ── บันทึก audit จาก client (เช่น LOGIN) ───────────────────────
auditRouter.post("/", async (req, res) => {
  const b = req.body ?? {};
  try {
    if (!b.action) return res.status(400).json({ error: "missing action" });
    // ผู้กระทำ = ผู้ใช้ใน session เสมอ (ปลอมเป็นคนอื่นไม่ได้)
    await db.from("audit_logs").insert({
      actor: req.user.username, actor_name: req.user.name, actor_role: req.user.role,
      action: String(b.action).slice(0, 64), entity_type: b.entityType || null, entity_id: b.entityId || null,
      detail: b.detail ? String(b.detail).slice(0, 1000) : null, ip_address: req.ip || null,
    });
    res.json({ success: true });
  } catch (e: any) { res.status(500).json({ error: e.message }); }
});

// ── ดูรายการ audit (เฉพาะ Admin) ──────────────────────────────
auditRouter.get("/", async (req, res) => {
  if (!requireRole(req, res, ["Admin"])) return;
  const q = req.query as any;
  try {
    let query = db.from("audit_logs").select("*", { count: "exact" }).order("timestamp", { ascending: false });
    if (q.action && q.action !== "-- All --") query = query.eq("action", q.action);
    if (q.actor) query = query.ilike("actor", `%${q.actor}%`);
    if (q.startDate) query = query.gte("timestamp", bkkStartISO(q.startDate));
    if (q.endDate) query = query.lte("timestamp", bkkEndISO(q.endDate));
    const limit = Math.min(500, parseInt(q.limit) || 200);
    const { data, error } = await query.limit(limit);
    if (error) return res.status(500).json({ error: error.message });
    res.json(data ?? []);
  } catch (e: any) { res.status(500).json({ error: e.message }); }
});
