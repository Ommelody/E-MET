import { Router } from "../lib/router";
import { db } from "../supabase";
import { isActiveItem } from "../lib/transactions";

/**
 * ตัวเลขแจ้งเตือนบนเมนู (sidebar / เมนูมือถือ)
 * ใช้ count แบบ head (ไม่ดึงแถว) เพื่อให้เบาพอสำหรับ Workers Free (10ms CPU)
 *
 * query: username, role
 *        since  = ISO เวลาที่ผู้ใช้เปิดหน้า "ประวัติใบเบิก" ล่าสุด (นับใบเบิกของตัวเองที่มีความคืบหน้าหลังจากนั้น)
 *        stock  = "1" ให้นับวัสดุต่ำกว่าขั้นต่ำด้วย (ดึงไม่ถี่ เพราะต้องอ่านทั้งตาราง)
 */
export const badgesRouter = Router();

const STAFF_ROLES = ["Admin", "Manager", "Staff"];

async function countReq(build: (q: any) => any): Promise<number> {
  const { count, error } = await build(db.from("requisitions").select("id", { count: "exact", head: true }));
  if (error) throw new Error(error.message);
  return count || 0;
}

badgesRouter.get("/", async (req, res) => {
  try {
    const { since = "", stock = "" } = req.query as any;
    const { username, role } = req.user;
    const canManager = role === "Admin" || role === "Manager";
    const isStaff = STAFF_ROLES.includes(role);
    const sinceOk = since && !isNaN(Date.parse(since));

    const [manager, stockPending, myUpdates, lowStock, pendingUsers, sapReceipts, me] = await Promise.all([
      canManager ? countReq((q) => q.eq("status", "Pending Manager Approval")) : 0,
      isStaff ? countReq((q) => q.eq("status", "Pending Stock Approval")) : 0,
      // ใบเบิกของฉันที่สถานะเปลี่ยน (อนุมัติ / จ่าย / ปฏิเสธ) หลังเปิดดูประวัติครั้งล่าสุด
      sinceOk
        ? countReq((q) => q.eq("requested_by", username).neq("status", "Pending Manager Approval").gt("updated_at", new Date(since).toISOString()))
        : 0,
      isStaff && stock === "1" ? countLowStock() : null,
      // ผู้สมัครใหม่ที่รอ Admin อนุมัติ
      role === "Admin" ? countUsers((q) => q.eq("status", "pending")) : 0,
      isStaff ? countSapReceipts() : 0,
      // สถานะบัญชีของผู้ใช้เอง — ถูกปิดการใช้งานแล้วให้หน้าเว็บออกจากระบบ
      db.from("users").select("status").eq("username", username).maybeSingle(),
    ]);
    const myStatus = me?.data?.status;
    if (!me?.error && (!me?.data || myStatus === "inactive" || myStatus === "pending")) {
      return res.json({ approvals: { manager: 0, stock: 0, total: 0 }, history: 0, pendingUsers: 0, accountDisabled: true });
    }

    res.json({
      approvals: { manager, stock: stockPending, total: manager + stockPending },
      history: myUpdates,
      pendingUsers,
      sapReceipts,
      ...(lowStock == null ? {} : { lowStock }),
    });
  } catch (e: any) { res.status(500).json({ error: e.message }); }
});

async function countUsers(build: (q: any) => any): Promise<number> {
  const { count, error } = await build(db.from("users").select("username", { count: "exact", head: true }));
  if (error) throw new Error(error.message);
  return count || 0;
}

// ใบรับจาก SAP ที่รอเจ้าหน้าที่ — ฐานที่ยังไม่ได้สร้างตารางนี้ถือว่าไม่มี (ต้องไม่ทำให้ตัวเลขเมนูอื่นหาย)
async function countSapReceipts(): Promise<number> {
  const { count, error } = await db.from("sap_receipt_lines").select("id", { count: "exact", head: true }).eq("is_open", true);
  return error ? 0 : count || 0;
}

// วัสดุที่คงเหลือ <= จุดสั่งซื้อขั้นต่ำ (นิยามเดียวกับแดชบอร์ด) — PostgREST เทียบ 2 คอลัมน์ไม่ได้ จึงดึงมานับเอง (ไม่นับรายการ Inactive)
async function countLowStock(): Promise<number> {
  let n = 0;
  const size = 1000;
  for (let from = 0; ; from += size) {
    const { data, error } = await db.from("inventory").select("*").order("id").range(from, from + size - 1);
    if (error) throw new Error(error.message);
    (data ?? []).forEach((i: any) => { if (isActiveItem(i) && (i.quantity || 0) <= (i.min_quantity || 0)) n++; });
    if (!data || data.length < size) break;
  }
  return n;
}
