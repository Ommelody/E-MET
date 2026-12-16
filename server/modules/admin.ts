import { Router } from "../lib/router";
import { db } from "../supabase";
import { hashPassword } from "../lib/password";
import { logAudit } from "../lib/audit";
import { requireRole, type Req, type Res } from "../lib/router";
import { forgetUser } from "../lib/session";

export const adminRouter = Router();

const ROLES = ["Admin", "Manager", "Staff", "User"];
const STATUSES = ["active", "pending", "inactive"];
const STATUS_LABEL: Record<string, string> = { active: "ใช้งาน", pending: "รออนุมัติ", inactive: "ปิดการใช้งาน" };

// ผู้กระทำมาจาก session ที่เซิร์ฟเวอร์ยืนยันแล้ว (ไม่ใช่ค่าที่หน้าเว็บส่งมา)
function actorOf(req: Req) {
  return { actor: req.user.username, actorName: req.user.name, actorRole: req.user.role };
}

function ensureAdmin(req: Req, res: Res): boolean {
  return requireRole(req, res, ["Admin"]);
}

// ── รายชื่อผู้ใช้ทั้งหมด ────────────────────────────────────────
adminRouter.get("/users", async (req, res) => {
  if (!ensureAdmin(req, res)) return;
  const { data, error } = await db
    .from("users")
    .select("username,name,department,role,status,created_at,updated_at")
    .order("username", { ascending: true });
  if (error) return res.status(500).json({ error: error.message });
  res.json(data ?? []);
});

// ── แก้ไขผู้ใช้ (ชื่อ/แผนก/สิทธิ์/สถานะ/รีเซ็ตรหัส) ─────────────
adminRouter.put("/users/:username", async (req, res) => {
  if (!ensureAdmin(req, res)) return;
  const b = req.body ?? {};
  const target = req.params.username;
  const upd: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (b.name !== undefined) upd.name = b.name;
  if (b.department !== undefined) upd.department = b.department;
  if (b.role !== undefined) {
    if (!ROLES.includes(b.role)) return res.status(400).json({ error: "สิทธิ์ไม่ถูกต้อง" });
    upd.role = b.role;
  }
  if (b.status !== undefined) {
    if (!STATUSES.includes(b.status)) return res.status(400).json({ error: "สถานะไม่ถูกต้อง" });
    if (b.status !== "active" && target === req.user.username) {
      return res.status(400).json({ error: "ไม่สามารถปิดการใช้งานบัญชีของตนเองได้" });
    }
    upd.status = b.status;
  }
  if (b.role !== undefined && b.role !== "Admin" && target === req.user.username) {
    return res.status(400).json({ error: "ไม่สามารถลดสิทธิ์ Admin ของตนเองได้" });
  }
  if (b.password) upd.password = await hashPassword(b.password);

  const { data: before } = await db.from("users").select("status,role").eq("username", target).maybeSingle();
  const { data, error } = await db.from("users").update(upd).eq("username", target).select("username");
  if (error) return res.status(500).json({ error: error.message });
  if (!data || data.length === 0) return res.status(404).json({ error: "ไม่พบผู้ใช้งาน" });
  forgetUser(target);

  if (upd.status && before?.status !== upd.status) {
    const action = before?.status === "pending" && upd.status === "active" ? "APPROVE_USER"
      : upd.status === "inactive" ? "DEACTIVATE_USER" : "ACTIVATE_USER";
    logAudit({ ...actorOf(req), action, entityType: "user", entityId: target,
      detail: `${STATUS_LABEL[before?.status || "active"]} → ${STATUS_LABEL[upd.status as string]}` });
  }
  res.json({ success: true });
});

// ── ลบผู้ใช้ ────────────────────────────────────────────────────
adminRouter.delete("/users/:username", async (req, res) => {
  if (!ensureAdmin(req, res)) return;
  const target = req.params.username;
  if (target === req.user.username) return res.status(400).json({ error: "ไม่สามารถลบบัญชีของตนเองได้" });

  const { data: refs } = await db.from("requisitions").select("id").eq("requested_by", target).limit(1);
  if (refs && refs.length > 0) {
    return res.status(409).json({ error: "ผู้ใช้นี้มีประวัติการเบิก ไม่สามารถลบได้ (แนะนำให้เปลี่ยนสิทธิ์แทน)" });
  }
  const { error } = await db.from("users").delete().eq("username", target);
  if (error) return res.status(500).json({ error: error.message });
  forgetUser(target);
  res.json({ success: true });
});

// ============================================================
// จัดการแผนก (ใช้ในหน้าแอดมิน)
// ============================================================
adminRouter.get("/departments", async (req, res) => {
  if (!ensureAdmin(req, res)) return;
  const { data, error } = await db.from("departments").select("id,name").order("name", { ascending: true });
  if (error) return res.status(500).json({ error: error.message });
  res.json(data ?? []);
});

adminRouter.post("/departments", async (req, res) => {
  if (!ensureAdmin(req, res)) return;
  const name = (req.body?.name || "").trim();
  if (!name) return res.status(400).json({ error: "กรุณากรอกชื่อแผนก" });
  const { data: existing } = await db.from("departments").select("id").eq("name", name).maybeSingle();
  if (existing) return res.status(409).json({ error: "มีแผนกนี้อยู่แล้ว" });
  const { error } = await db.from("departments").insert({ name });
  if (error) return res.status(500).json({ error: error.message });
  res.json({ success: true });
});

// ── แก้ไขชื่อแผนก — ย้ายผู้ใช้ที่อยู่แผนกเดิมไปชื่อใหม่ด้วย
//    (ใบเบิกเก่าเก็บชื่อแผนก ณ วันที่เบิกไว้ ไม่เปลี่ยนตาม)
adminRouter.put("/departments/:id", async (req, res) => {
  if (!ensureAdmin(req, res)) return;
  const name = (req.body?.name || "").trim();
  if (!name) return res.status(400).json({ error: "กรุณากรอกชื่อแผนก" });
  const { data: cur, error: e1 } = await db.from("departments").select("id,name").eq("id", req.params.id).maybeSingle();
  if (e1) return res.status(500).json({ error: e1.message });
  if (!cur) return res.status(404).json({ error: "ไม่พบแผนก" });
  if (cur.name === name) return res.json({ success: true, movedUsers: 0 });
  const { data: dup } = await db.from("departments").select("id").eq("name", name).neq("id", cur.id).maybeSingle();
  if (dup) return res.status(409).json({ error: "มีแผนกชื่อนี้อยู่แล้ว" });

  const { error } = await db.from("departments").update({ name }).eq("id", cur.id);
  if (error) return res.status(500).json({ error: error.message });
  const { data: moved, error: e2 } = await db.from("users")
    .update({ department: name, updated_at: new Date().toISOString() })
    .eq("department", cur.name).select("username");
  if (e2) return res.status(500).json({ error: e2.message });
  forgetUser();

  logAudit({ ...actorOf(req), action: "UPDATE_DEPARTMENT", entityType: "department", entityId: String(cur.id),
    detail: `${cur.name} → ${name} (ผู้ใช้ ${moved?.length || 0} คน)` });
  res.json({ success: true, movedUsers: moved?.length || 0 });
});

adminRouter.delete("/departments/:id", async (req, res) => {
  if (!ensureAdmin(req, res)) return;
  const { error } = await db.from("departments").delete().eq("id", req.params.id);
  if (error) return res.status(500).json({ error: error.message });
  res.json({ success: true });
});
