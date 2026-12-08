import { Router } from "../lib/router";
import { db } from "../supabase";

/**
 * ระบบสนทนาภายในระบบ
 *  - แชทตัวต่อตัว (direct) ระหว่างผู้ใช้ 2 คน
 *  - ห้องสนทนาของใบเบิก (requisition): ผู้เบิก + Admin/Manager/Staff
 *  - ห้องสนทนาใหญ่ (group): ทุกคนในระบบ มีห้องเดียว
 *
 * ตารางอยู่ใน docs/supabase-chat.sql — ฝั่งหน้าเว็บใช้การดึงข้อมูลเป็นระยะ (polling)
 * เพราะ Pages Functions ไม่เหมาะกับการเปิด connection ค้างไว้
 */
export const chatRouter = Router();

const STAFF_ROLES = ["Admin", "Manager", "Staff"];
const isStaff = (role?: string) => !!role && STAFF_ROLES.includes(role);
const MAX_BODY = 4000;

const setupError = (res: any, error: any) =>
  res.status(500).json({
    error: "ระบบสนทนายังไม่พร้อม — กรุณารัน SQL ในไฟล์ docs/supabase-chat.sql (" + (error?.message || error) + ")",
    _needsSetup: true,
  });

/** ตรวจว่าผู้ใช้เข้าห้องนี้ได้หรือไม่ คืนข้อมูลห้อง หรือ null */
async function getAccessibleConversation(id: string, username: string, role: string) {
  const { data: conv, error } = await db
    .from("chat_conversations")
    .select("id,kind,direct_key,requisition_id")
    .eq("id", id)
    .maybeSingle();
  if (error) throw error;
  if (!conv) return null;
  if (conv.kind === "group") return username ? conv : null;
  if (conv.kind === "direct") {
    return (conv.direct_key as string).split("|").includes(username) ? conv : null;
  }
  if (isStaff(role)) return conv;
  const { data: rq } = await db.from("requisitions").select("requested_by").eq("id", conv.requisition_id).maybeSingle();
  return rq?.requested_by === username ? conv : null;
}

async function markRead(conversationId: string, username: string) {
  await db
    .from("chat_members")
    .upsert({ conversation_id: conversationId, username, last_read_at: new Date().toISOString() }, { onConflict: "conversation_id,username" });
}

/** เติมชื่อคู่สนทนา / ข้อมูลใบเบิก ให้รายการห้อง */
async function decorate(rows: any[], username: string) {
  const others = new Set<string>();
  const reqIds = new Set<string>();
  for (const r of rows) {
    if (r.kind === "direct") (r.direct_key as string).split("|").forEach((u) => u !== username && others.add(u));
    else if (r.requisition_id) reqIds.add(r.requisition_id);
  }
  const [usersRes, reqsRes] = await Promise.all([
    others.size ? db.from("users").select("username,name,department,role").in("username", [...others]) : Promise.resolve({ data: [] as any[] }),
    reqIds.size ? db.from("requisitions").select("id,status,purpose,requestor_name,requestor_department,requested_by").in("id", [...reqIds]) : Promise.resolve({ data: [] as any[] }),
  ]);
  const userMap = new Map((usersRes.data ?? []).map((u: any) => [u.username, u]));
  const reqMap = new Map((reqsRes.data ?? []).map((q: any) => [q.id, q]));
  return rows.map((r) => {
    const base = {
      id: r.id,
      kind: r.kind,
      lastMessageAt: r.last_message_at,
      lastMessagePreview: r.last_message_preview,
      lastSender: r.last_sender,
      unread: Number(r.unread ?? 0),
    };
    if (r.kind === "group") return { ...base, title: "ห้องสนทนาใหญ่" };
    if (r.kind === "direct") {
      const other = (r.direct_key as string).split("|").find((u) => u !== username) || username;
      const u: any = userMap.get(other);
      return { ...base, other: { username: other, name: u?.name || other, department: u?.department || "", role: u?.role || "" } };
    }
    const q: any = reqMap.get(r.requisition_id);
    return {
      ...base,
      requisition: {
        id: r.requisition_id,
        status: q?.status || "",
        purpose: q?.purpose || "",
        requestorName: q?.requestor_name || "",
        requestorDepartment: q?.requestor_department || "",
        requestedBy: q?.requested_by || "",
      },
    };
  });
}

// ── กล่องข้อความ (รายการห้อง + จำนวนยังไม่อ่าน) ─────────────
chatRouter.get("/inbox", async (req, res) => {
  const { username, role } = req.query;
  if (!username) return res.status(400).json({ error: "ไม่พบผู้ใช้งาน" });
  const { data, error } = await db.rpc("chat_inbox", { p_username: username, p_staff: isStaff(role) });
  if (error) return setupError(res, error);
  res.json(await decorate(data ?? [], username));
});

// ── จำนวนข้อความที่ยังไม่อ่านทั้งหมด (ใช้กับป้ายตัวเลขบนไอคอนแชท) ──
chatRouter.get("/unread", async (req, res) => {
  const { username, role } = req.query;
  if (!username) return res.status(400).json({ error: "ไม่พบผู้ใช้งาน" });
  const { data, error } = await db.rpc("chat_inbox", { p_username: username, p_staff: isStaff(role) });
  if (error) return res.json({ total: 0, _needsSetup: true });
  const total = (data ?? []).reduce((s: number, r: any) => s + Number(r.unread || 0), 0);
  res.json({ total });
});

// ── รายชื่อผู้ใช้สำหรับเริ่มแชทใหม่ ───────────────────────────
chatRouter.get("/users", async (_req, res) => {
  const { data, error } = await db.from("users").select("username,name,department,role").order("name", { ascending: true });
  if (error) return res.status(500).json({ error: error.message });
  res.json(data ?? []);
});

// ── ห้องสนทนาใหญ่ (ทุกคนในระบบ) ──────────────────────────────
chatRouter.post("/group", async (req, res) => {
  const { username } = req.body ?? {};
  if (!username) return res.status(400).json({ error: "ไม่พบผู้ใช้งาน" });
  let { data: conv, error } = await db.from("chat_conversations").select("id").eq("kind", "group").limit(1).maybeSingle();
  if (error) return setupError(res, error);
  if (!conv) {
    const ins = await db.from("chat_conversations").insert({ kind: "group" }).select("id").single();
    if (ins.error) {
      const again = await db.from("chat_conversations").select("id").eq("kind", "group").limit(1).maybeSingle();
      if (!again.data) return setupError(res, ins.error);
      conv = again.data;
    } else conv = ins.data;
  }
  res.json({ id: conv!.id });
});

// ── เปิด (หรือสร้าง) แชทตัวต่อตัว ─────────────────────────────
chatRouter.post("/direct", async (req, res) => {
  const { username, other } = req.body ?? {};
  if (!username || !other) return res.status(400).json({ error: "ข้อมูลไม่ครบ" });
  if (username === other) return res.status(400).json({ error: "ไม่สามารถสนทนากับตัวเองได้" });
  const { data: target } = await db.from("users").select("username").eq("username", other).maybeSingle();
  if (!target) return res.status(404).json({ error: "ไม่พบผู้ใช้ปลายทาง" });

  const key = [username, other].sort().join("|");
  let { data: conv, error } = await db.from("chat_conversations").select("id").eq("direct_key", key).maybeSingle();
  if (error) return setupError(res, error);
  if (!conv) {
    const ins = await db.from("chat_conversations").insert({ kind: "direct", direct_key: key }).select("id").single();
    if (ins.error) {
      // อาจถูกสร้างพร้อมกันจากอีกฝั่ง ลองอ่านซ้ำ
      const again = await db.from("chat_conversations").select("id").eq("direct_key", key).maybeSingle();
      if (!again.data) return res.status(500).json({ error: ins.error.message });
      conv = again.data;
    } else conv = ins.data;
  }
  res.json({ id: conv!.id });
});

// ── เปิด (หรือสร้าง) ห้องสนทนาของใบเบิก ──────────────────────
chatRouter.post("/requisition/:id", async (req, res) => {
  const { username, role } = req.body ?? {};
  const reqId = req.params.id;
  if (!username) return res.status(400).json({ error: "ไม่พบผู้ใช้งาน" });
  const { data: rq } = await db.from("requisitions").select("id,requested_by").eq("id", reqId).maybeSingle();
  if (!rq) return res.status(404).json({ error: "ไม่พบใบเบิก" });
  if (!isStaff(role) && rq.requested_by !== username) return res.status(403).json({ error: "ไม่มีสิทธิ์เข้าห้องสนทนานี้" });

  let { data: conv, error } = await db.from("chat_conversations").select("id").eq("requisition_id", reqId).maybeSingle();
  if (error) return setupError(res, error);
  if (!conv) {
    const ins = await db.from("chat_conversations").insert({ kind: "requisition", requisition_id: reqId }).select("id").single();
    if (ins.error) {
      const again = await db.from("chat_conversations").select("id").eq("requisition_id", reqId).maybeSingle();
      if (!again.data) return res.status(500).json({ error: ins.error.message });
      conv = again.data;
    } else conv = ins.data;
  }
  res.json({ id: conv!.id });
});

// ── ข้อมูลห้อง (หัวห้องแชท) ───────────────────────────────────
chatRouter.get("/conversations/:id", async (req, res) => {
  const { username, role } = req.query;
  const conv = await getAccessibleConversation(req.params.id, username, role);
  if (!conv) return res.status(404).json({ error: "ไม่พบห้องสนทนา หรือไม่มีสิทธิ์เข้าถึง" });
  const [row] = await decorate([conv], username);
  res.json(row);
});

// ── ข้อความในห้อง (ส่ง after=<id> เพื่อดึงเฉพาะข้อความใหม่) + ทำเครื่องหมายว่าอ่านแล้ว ──
chatRouter.get("/conversations/:id/messages", async (req, res) => {
  const { username, role, after } = req.query;
  const conv = await getAccessibleConversation(req.params.id, username, role);
  if (!conv) return res.status(404).json({ error: "ไม่พบห้องสนทนา หรือไม่มีสิทธิ์เข้าถึง" });

  let q = db
    .from("chat_messages")
    .select("id,sender_username,sender_name,body,created_at")
    .eq("conversation_id", conv.id);
  if (after) q = q.gt("id", Number(after)).order("id", { ascending: true }).limit(200);
  else q = q.order("id", { ascending: false }).limit(200);
  const { data, error } = await q;
  if (error) return res.status(500).json({ error: error.message });

  const rows = after ? data ?? [] : (data ?? []).reverse();
  // อ่านแล้ว: อัปเดตเฉพาะเมื่อมีข้อความใหม่ หรือเปิดห้องครั้งแรก
  if (!after || rows.length) await markRead(conv.id, username);

  res.json(rows.map((m: any) => ({
    id: m.id, sender: m.sender_username, senderName: m.sender_name, body: m.body, createdAt: m.created_at,
  })));
});

// ── ส่งข้อความ ────────────────────────────────────────────────
chatRouter.post("/conversations/:id/messages", async (req, res) => {
  const { username, role, name } = req.body ?? {};
  const body = String(req.body?.body ?? "").trim();
  if (!body) return res.status(400).json({ error: "กรุณาพิมพ์ข้อความ" });
  if (body.length > MAX_BODY) return res.status(400).json({ error: `ข้อความยาวเกิน ${MAX_BODY} ตัวอักษร` });
  const conv = await getAccessibleConversation(req.params.id, username, role);
  if (!conv) return res.status(404).json({ error: "ไม่พบห้องสนทนา หรือไม่มีสิทธิ์เข้าถึง" });

  const { data: msg, error } = await db
    .from("chat_messages")
    .insert({ conversation_id: conv.id, sender_username: username, sender_name: name || username, body })
    .select("id,sender_username,sender_name,body,created_at")
    .single();
  if (error) return res.status(500).json({ error: error.message });

  await Promise.all([
    db.from("chat_conversations").update({
      last_message_at: msg.created_at,
      last_message_preview: body.replace(/\s+/g, " ").slice(0, 120),
      last_sender: name || username,
    }).eq("id", conv.id),
    markRead(conv.id, username),
  ]);

  res.json({ id: msg.id, sender: msg.sender_username, senderName: msg.sender_name, body: msg.body, createdAt: msg.created_at });
});
