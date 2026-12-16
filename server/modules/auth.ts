import { Router } from "../lib/router";
import { db } from "../supabase.js";
import { hashPassword, verifyPassword, needsUpgrade } from "../lib/password.js";
import { logAudit } from "../lib/audit.js";
import { background } from "../lib/background.js";
import { signSession, sessionCookie, clearSessionCookie, forgetUser } from "../lib/session";
import { demoInfo, getConnections, prepareEnv, DEFAULT_CONNECTIONS } from "../lib/connections";
import { runInEnv, parseEnv } from "../lib/dbEnv";
import type { Req, Res } from "../lib/router";

/**
 * โมดูล Auth — คงพฤติกรรม/ข้อมูลผู้ใช้เดิมทั้งหมดไว้
 * รหัสผ่านตอนนี้ใช้ bcrypt (ปลอดภัย) — บัญชีเก่าที่ยังเป็นรูปแบบเดิม
 * จะถูกอัปเกรดเป็น bcrypt อัตโนมัติทันทีที่ล็อกอินสำเร็จ ไม่ต้องทำอะไรเพิ่ม
 */
export const authRouter = Router();

/** request โหมด demo แต่ยังไม่ได้เปิด/ตั้งค่าฐาน demo → ตอบ error แทนการแตะฐานข้อมูล */
async function demoUnavailable(req: Req, res: Res) {
  if (req.env !== "demo") return false;
  if ((await demoInfo()).available) return false;
  res.status(400).json({ error: "ยังไม่ได้เปิดใช้งานโหมด Demo กรุณาเลือกโหมด Production" });
  return true;
}

// ── โหมดฐานข้อมูลที่เลือกได้ในหน้าเข้าสู่ระบบ ─────────────────────
authRouter.get("/environments", async (_req, res) => {
  const demo = await demoInfo();
  let productionLabel = DEFAULT_CONNECTIONS.productionLabel;
  let defaultEnv = DEFAULT_CONNECTIONS.defaultEnv;
  try {
    const c = await getConnections();
    productionLabel = c.productionLabel;
    defaultEnv = c.defaultEnv;
  } catch {
    /* ใช้ค่าเริ่มต้น */
  }
  res.json({
    defaultEnv: demo.available ? defaultEnv : "production",
    environments: [
      { id: "production", label: productionLabel },
      ...(demo.available ? [{ id: "demo", label: demo.label }] : []),
    ],
  });
});

// ── รายชื่อแผนก (ใช้ในหน้า register) ─────────────────────────
authRouter.get("/departments", async (req, res) => {
  if (await demoUnavailable(req, res)) return;
  const { data, error } = await db
    .from("departments")
    .select("name")
    .order("name", { ascending: true });
  if (error) return res.status(500).json({ error: error.message });
  res.json((data ?? []).map((d) => d.name));
});

// ── เข้าสู่ระบบ ───────────────────────────────────────────────
authRouter.post("/login", async (req, res) => {
  const { username, password } = req.body ?? {};
  if (!username || !password) {
    return res.status(400).json({ error: "กรุณากรอกชื่อผู้ใช้และรหัสผ่าน" });
  }
  if (await demoUnavailable(req, res)) return;

  const { data: user, error } = await db
    .from("users")
    .select("username,password,name,department,role,status")
    .eq("username", username)
    .maybeSingle();

  if (error) return res.status(500).json({ error: error.message });

  if (!user || !(await verifyPassword(password, user.password))) {
    return res.status(401).json({ error: "ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง" });
  }

  // บัญชีใหม่ต้องรอ Admin อนุมัติ / บัญชีที่ถูกปิดใช้งานเข้าระบบไม่ได้
  if (user.status === "pending") {
    return res.status(403).json({ error: "บัญชีของคุณรอผู้ดูแลระบบอนุมัติ กรุณาติดต่อผู้ดูแลระบบ" });
  }
  if (user.status === "inactive") {
    return res.status(403).json({ error: "บัญชีนี้ถูกปิดการใช้งาน กรุณาติดต่อผู้ดูแลระบบ" });
  }

  // อัปเกรดรหัสผ่านรูปแบบเก่าเป็น bcrypt แบบเงียบ ๆ เบื้องหลัง
  if (needsUpgrade(user.password)) {
    const newHash = await hashPassword(password);
    background(Promise.resolve(db.from("users").update({ password: newHash }).eq("username", user.username)));
  }

  logAudit({ actor: user.username, actorName: user.name, actorRole: user.role, action: "LOGIN", detail: req.env === "demo" ? "เข้าสู่ระบบ (โหมด Demo)" : "เข้าสู่ระบบ", ip: req.ip });
  // ออก session (cookie HttpOnly) — request ต่อจากนี้เซิร์ฟเวอร์จะรู้ตัวตนจาก cookie นี้เท่านั้น
  forgetUser(user.username);
  res.setHeader("Set-Cookie", sessionCookie(await signSession(user.username, req.env), req.secure));
  return res.json({
    username: user.username,
    name: user.name,
    department: user.department,
    role: user.role,
    env: req.env,
  });
});

// (login audit)

// ── ออกจากระบบ (ลบ cookie) ─────────────────────────────────────
authRouter.post("/logout", async (req, res) => {
  res.setHeader("Set-Cookie", clearSessionCookie(req.secure));
  res.json({ success: true });
});

// ── Admin สลับโหมด Demo / Production โดยไม่ต้องออกจากระบบ ─────────
// ฐาน Demo / Production มีบัญชีแยกกัน: ต้องมีบัญชีชื่อเดียวกันที่ใช้งานอยู่ในฐานปลายทาง
// สลับเข้า Production ต้องยืนยันรหัสผ่านของบัญชีใน Production (เพราะรหัสบัญชี Demo มักเปิดเผยให้ทดลองใช้)
authRouter.post("/switch-env", async (req, res) => {
  if (req.user.role !== "Admin") return res.status(403).json({ error: "เฉพาะผู้ดูแลระบบ (Admin) เท่านั้น" });
  const target = parseEnv(req.body?.env);
  if (target === req.env) return res.status(400).json({ error: "อยู่ในโหมดนี้อยู่แล้ว" });
  if (target === "demo" && !(await demoInfo()).available) return res.status(400).json({ error: "ยังไม่ได้เปิดใช้งานโหมด Demo" });
  await prepareEnv(target);

  const label = target === "demo" ? "Demo" : "Production";
  const { data: u, error } = await runInEnv(target, () =>
    db.from("users").select("username,password,name,department,role,status").eq("username", req.user.username).maybeSingle(),
  );
  if (error) return res.status(500).json({ error: error.message });
  if (!u || u.status !== "active")
    return res.status(400).json({ error: `ไม่พบบัญชี "${req.user.username}" ที่ใช้งานได้ในฐาน ${label} — ออกจากระบบแล้วเข้าสู่ระบบโหมด ${label} ด้วยบัญชีของฐานนั้น` });
  if (target === "production") {
    const password = String(req.body?.password ?? "");
    if (!password) return res.status(400).json({ error: "กรุณากรอกรหัสผ่านบัญชี Production", needPassword: true });
    if (!(await verifyPassword(password, u.password))) return res.status(403).json({ error: "รหัสผ่านบัญชี Production ไม่ถูกต้อง", needPassword: true });
  }

  await runInEnv(target, () =>
    logAudit({ actor: u.username, actorName: u.name, actorRole: u.role, action: "LOGIN", detail: `สลับจากโหมด ${req.env === "demo" ? "Demo" : "Production"} มาโหมด ${label}`, ip: req.ip }),
  );
  forgetUser(u.username);
  res.setHeader("Set-Cookie", sessionCookie(await signSession(u.username, target), req.secure));
  res.json({ username: u.username, name: u.name, department: u.department, role: u.role, env: target });
});

// ── ข้อมูลผู้ใช้ปัจจุบันจาก session (หน้าเว็บใช้ตรวจตอนเปิดแอป) ─────
authRouter.get("/me", async (req, res) => {
  res.json({ ...req.user, env: req.env });
});

// ── ลงทะเบียนผู้ใช้ใหม่ ────────────────────────────────────────
authRouter.post("/register", async (req, res) => {
  const { username, password, name, department } = req.body ?? {};
  if (!username || !password || !name || !department) {
    return res.status(400).json({ error: "กรอกข้อมูลไม่ครบ" });
  }
  if (await demoUnavailable(req, res)) return;

  const { data: existing } = await db
    .from("users")
    .select("username")
    .eq("username", username)
    .maybeSingle();
  if (existing) {
    return res.status(409).json({ error: "ชื่อผู้ใช้งานนี้มีอยู่แล้ว" });
  }

  const { error } = await db.from("users").insert({
    username,
    password: await hashPassword(password),
    name,
    department,
    // สมัครเองได้เฉพาะสิทธิ์ User และต้องรอ Admin อนุมัติก่อนเข้าใช้งาน
    role: "User",
    status: "pending",
  });
  if (error) return res.status(500).json({ error: error.message });

  logAudit({ actor: username, actorName: name, actorRole: "User", action: "REGISTER", entityType: "user", entityId: username, detail: `สมัครใช้งาน (${department}) รออนุมัติ` });
  res.json({ success: true, pending: true });
});

// ── แก้ไขโปรไฟล์ตัวเอง ────────────────────────────────────────
authRouter.put("/profile", async (req, res) => {
  // แก้ได้เฉพาะบัญชีของตัวเอง (username มาจาก session ไม่ใช่จากหน้าเว็บ)
  const username = req.user.username;
  const { name, department, password } = req.body ?? {};
  if (!name || !department) return res.status(400).json({ error: "กรอกข้อมูลไม่ครบ" });

  const updateData: Record<string, unknown> = {
    name,
    department,
    updated_at: new Date().toISOString(),
  };
  if (password) updateData.password = await hashPassword(password);

  const { data, error } = await db
    .from("users")
    .update(updateData)
    .eq("username", username)
    .select("username");
  if (error) return res.status(500).json({ error: error.message });
  if (!data || data.length === 0) {
    return res.status(404).json({ error: "ไม่พบผู้ใช้งาน" });
  }
  forgetUser(username);
  res.json({ success: true });
});
