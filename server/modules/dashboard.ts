import { Router } from "../lib/router";
import { db } from "../supabase";
import { getSettings } from "../lib/settings";
import { isActiveItem } from "../lib/transactions";

export const dashboardRouter = Router();

// Supabase คืนได้ครั้งละไม่เกิน 1000 แถว จึงดึงเป็นหน้า ๆ จนครบ
async function fetchAll(build: (from: number, to: number) => any): Promise<any[]> {
  const out: any[] = [];
  const size = 1000;
  for (let from = 0; ; from += size) {
    const { data, error } = await build(from, from + size - 1);
    if (error) throw new Error(error.message);
    out.push(...(data ?? []));
    if (!data || data.length < size) break;
  }
  return out;
}

// เวลาไทย (UTC+7) → "YYYY-MM-DD"
const BKK_OFFSET = 7 * 3600 * 1000;
const bkkDate = (iso: string) => new Date(new Date(iso).getTime() + BKK_OFFSET);
const dayKey = (iso: string) => bkkDate(iso).toISOString().slice(0, 10);

// ปีงบประมาณ (พ.ศ.) เริ่มเดือน startMonth (1-12, ค่าเริ่มต้น ต.ค.) → index เดือน 0 = เดือนแรกของปีงบ … 11 = เดือนสุดท้าย
// d ต้องเป็นเวลาไทยแล้ว (bkkDate)
const makeFiscalOf = (startMonth: number) => (d: Date) => {
  const m = d.getUTCMonth(); // 0-11
  const s = startMonth - 1;
  const y = d.getUTCFullYear() + 543;
  return { fy: s > 0 && m >= s ? y + 1 : y, idx: (m - s + 12) % 12 };
};

const PENDING = ["Pending Manager Approval", "Pending Stock Approval", "Partially Completed"];

const STOCK_TOP_ITEMS = 8;
interface StockCategory {
  category: string; value: number; items: number;
  inStock: number; outOfStock: number; inactive: number;
  /** มีของแต่ราคาต่อหน่วยเป็น 0 — มูลค่ารวมจึงต่ำกว่าจริง */
  noPrice: number;
  top: { id: string; code: string; name: string; unit: string; quantity: number; value: number }[];
}

// ── สรุปตัวเลขหน้าแดชบอร์ด ─────────────────────────────────────
dashboardRouter.get("/", async (req, res) => {
  try {
    const { username, role } = req.user;
    const isStaff = ["Admin", "Manager", "Staff"].includes(role);
    const fiscalStartMonth = (await getSettings()).fiscalYearStartMonth;
    const fiscalOf = makeFiscalOf(fiscalStartMonth);

    const inv = await fetchAll((a, b) => db.from("inventory").select("*").order("id").range(a, b));
    const totalItems = inv.length;
    const totalValue = inv.reduce((s: number, i: any) => s + (i.quantity || 0) * (i.unit_price || 0), 0);
    // รายการ Inactive ไม่ต้องสั่งซื้อแล้ว แต่ยังนับในจำนวนและมูลค่าคลัง
    const lowStock = inv.filter((i: any) => isActiveItem(i) && (i.quantity || 0) <= (i.min_quantity || 0));
    const outOfStock = inv.filter((i: any) => isActiveItem(i) && (i.quantity || 0) <= 0).length;

    // ── มูลค่าคงคลังและจำนวนรายการ แยกประเภทวัสดุ (เฉพาะเจ้าหน้าที่) ──
    // inStock + outOfStock + inactive = items เสมอ (Inactive แยกออกมา แต่มูลค่ายังรวมอยู่ใน value)
    const byCategory = new Map<string, StockCategory>();
    if (isStaff) {
      inv.forEach((i: any) => {
        const category = String(i.category || "").trim() || "ไม่ระบุประเภท";
        let c = byCategory.get(category);
        if (!c) { c = { category, value: 0, items: 0, inStock: 0, outOfStock: 0, inactive: 0, noPrice: 0, top: [] }; byCategory.set(category, c); }
        const quantity = Number(i.quantity) || 0;
        const price = Number(i.unit_price) || 0;
        const value = quantity * price;
        c.value += value;
        c.items++;
        if (!isActiveItem(i)) c.inactive++;
        else if (quantity > 0) c.inStock++;
        else c.outOfStock++;
        if (quantity > 0 && price <= 0) c.noPrice++;
        if (value > 0) c.top.push({ id: String(i.id), code: i.code, name: i.name, unit: i.unit || "", quantity, value });
      });
      byCategory.forEach((c) => { c.top = c.top.sort((a, b) => b.value - a.value).slice(0, STOCK_TOP_ITEMS); });
    }
    const stockByCategory = [...byCategory.values()].sort((a, b) => b.value - a.value || b.items - a.items);

    const reqs = await fetchAll((a, b) => {
      let q = db.from("requisitions").select("id,status,requested_by,created_at,updated_at,requestor_name,requestor_department,purpose").order("created_at").range(a, b);
      if (!isStaff) q = q.eq("requested_by", username);
      return q;
    });

    const countByStatus: Record<string, number> = {};
    reqs.forEach((r: any) => (countByStatus[r.status] = (countByStatus[r.status] || 0) + 1));

    const pendingManager = countByStatus["Pending Manager Approval"] || 0;
    const pendingStock = countByStatus["Pending Stock Approval"] || 0;
    const partiallyCompleted = countByStatus["Partially Completed"] || 0;
    const completed = countByStatus["Completed"] || 0;

    const recent = reqs
      .slice()
      .sort((a: any, b: any) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
      .slice(0, 8)
      .map((r: any) => ({ id: r.id, status: r.status, requestorName: r.requestor_name, createdAt: r.created_at }));

    // ── รายเดือนตามปีงบประมาณ (ปีนี้ vs ปีก่อน) ──
    const now = new Date();
    const { fy: todayFY, idx: todayIdx } = fiscalOf(new Date(now.getTime() + BKK_OFFSET));
    // ปีงบที่เลือก (?fy=2569) — ไม่เกินปีงบปัจจุบัน; ปีที่ผ่านไปแล้วแสดงครบ 12 เดือน
    const fyParam = parseInt(String((req.query as any).fy || ""));
    const currentFY = Number.isFinite(fyParam) && fyParam >= todayFY - 20 && fyParam <= todayFY ? fyParam : todayFY;
    const currentMonthIdx = currentFY === todayFY ? todayIdx : 11;
    const reqFY = new Map<string, { fy: number; idx: number }>();
    reqs.forEach((r: any) => reqFY.set(r.id, fiscalOf(bkkDate(r.created_at))));
    const relevantIds = new Set(reqs.filter((r: any) => {
      const f = reqFY.get(r.id)!;
      return f.fy === currentFY || f.fy === currentFY - 1;
    }).map((r: any) => r.id));

    const items = await fetchAll((a, b) => db.from("requisition_items").select("id,requisition_id,quantity,dispensed_quantity,unit_price,is_backordered").order("id").range(a, b));
    const myIds = new Set(reqs.map((r: any) => r.id));

    // สถานะใบเบิกเฉพาะปีงบที่เลือก (โดนัท)
    const fyStatus: Record<string, number> = {};
    reqs.forEach((r: any) => { if (reqFY.get(r.id)!.fy === currentFY) fyStatus[r.status] = (fyStatus[r.status] || 0) + 1; });

    const mk = () => Array.from({ length: 12 }, () => ({ count: 0, requested: 0, dispensed: 0 }));
    const monthly = mk();
    const monthlyPrev = mk();
    reqs.forEach((r: any) => {
      const f = reqFY.get(r.id)!;
      if (f.fy === currentFY) monthly[f.idx].count++;
      else if (f.fy === currentFY - 1) monthlyPrev[f.idx].count++;
    });

    let backorderItems = 0;
    const backorderReqs = new Set<string>();
    items.forEach((it: any) => {
      if (!myIds.has(it.requisition_id)) return;
      if (it.is_backordered) { backorderItems++; backorderReqs.add(it.requisition_id); }
      if (!relevantIds.has(it.requisition_id)) return;
      const f = reqFY.get(it.requisition_id)!;
      const bucket = f.fy === currentFY ? monthly : monthlyPrev;
      const price = Number(it.unit_price) || 0;
      bucket[f.idx].requested += (Number(it.quantity) || 0) * price;
      bucket[f.idx].dispensed += (Number(it.dispensed_quantity) || 0) * price;
    });

    // ── อันดับหน่วยงานที่เบิก ตามมูลค่าจ่ายจริง ปีงบนี้ (เฉพาะเจ้าหน้าที่ — reqs ครอบคลุมทั้งระบบ) ──
    let departmentRanking: { department: string; value: number; requested: number; count: number }[] = [];
    let departmentTotal = 0;
    let departmentCount = 0;
    if (isStaff) {
      const reqDept = new Map<string, string>();
      const byDept = new Map<string, { department: string; value: number; requested: number; count: number }>();
      const get = (d: string) => {
        let e = byDept.get(d);
        if (!e) { e = { department: d, value: 0, requested: 0, count: 0 }; byDept.set(d, e); }
        return e;
      };
      reqs.forEach((r: any) => {
        if (reqFY.get(r.id)!.fy !== currentFY) return;
        if (String(r.status || "").startsWith("Rejected")) return;
        const d = String(r.requestor_department || "").trim() || "ไม่ระบุหน่วยงาน";
        reqDept.set(r.id, d);
        get(d).count++;
      });
      items.forEach((it: any) => {
        const d = reqDept.get(it.requisition_id);
        if (!d) return;
        const price = Number(it.unit_price) || 0;
        const e = get(d);
        e.value += (Number(it.dispensed_quantity) || 0) * price;
        e.requested += (Number(it.quantity) || 0) * price;
      });
      const all = [...byDept.values()].sort((a, b) => b.value - a.value || b.requested - a.requested);
      departmentTotal = all.reduce((s, e) => s + e.value, 0);
      departmentCount = all.length;
      departmentRanking = all.slice(0, 10);
    }

    // ── ปฏิทิน: เหตุการณ์รายวันย้อนหลัง ~6 เดือน ──
    const since = now.getTime() - 200 * 86400000;
    const calendar: Record<string, { created: number; completed: number; pending: number }> = {};
    const bump = (k: string, f: "created" | "completed" | "pending") => {
      calendar[k] = calendar[k] || { created: 0, completed: 0, pending: 0 };
      calendar[k][f]++;
    };
    reqs.forEach((r: any) => {
      if (new Date(r.created_at).getTime() >= since) {
        bump(dayKey(r.created_at), "created");
        if (PENDING.includes(r.status)) bump(dayKey(r.created_at), "pending");
      }
      if (r.status === "Completed" && r.updated_at && new Date(r.updated_at).getTime() >= since) bump(dayKey(r.updated_at), "completed");
    });

    // ── รายการรอดำเนินการ (เก่าสุดก่อน) ──
    const waiting = reqs
      .filter((r: any) => PENDING.includes(r.status))
      .sort((a: any, b: any) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime());
    const upcoming = waiting.slice(0, 8).map((r: any) => ({
      id: r.id, status: r.status, requestorName: r.requestor_name, department: r.requestor_department,
      purpose: r.purpose, createdAt: r.created_at,
      waitingDays: Math.max(0, Math.floor((now.getTime() - new Date(r.created_at).getTime()) / 86400000)),
      backordered: backorderReqs.has(r.id),
    }));

    res.json({
      totalItems,
      totalValue,
      stockByCategory,
      lowStockCount: lowStock.length,
      outOfStockCount: outOfStock,
      lowStockItems: lowStock.slice(0, 10).map((i: any) => ({ id: i.id.toString(), name: i.name, code: i.code, quantity: i.quantity, minQuantity: i.min_quantity })),
      totalRequisitions: reqs.length,
      pendingManager,
      pendingStock,
      partiallyCompleted,
      completed,
      statusBreakdown: countByStatus,
      recentRequisitions: recent,
      fiscalYear: currentFY,
      todayFiscalYear: todayFY,
      fyStatusBreakdown: fyStatus,
      fiscalStartMonth,
      departmentRanking,
      departmentTotal,
      departmentCount,
      currentMonthIdx,
      monthly,
      monthlyPrev,
      fyRequisitions: monthly.reduce((s, m) => s + m.count, 0),
      fyDispensedValue: monthly.reduce((s, m) => s + m.dispensed, 0),
      monthRequisitions: monthly[currentMonthIdx].count,
      backorderItems,
      backorderRequisitions: backorderReqs.size,
      waitingCount: waiting.length,
      calendar,
      upcoming,
    });
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});
