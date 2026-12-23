/**
 * /api/sap-items — ข้อมูลพัสดุ (Item Master) จาก SAP เฉพาะ Item Group ที่เลือก จับคู่กับคลังพัสดุด้วย Item Code
 *
 * โปรแกรมตัวกลาง (connector/sap รุ่น 1.4 ขึ้นไป) ส่งพัสดุทั้งชุดมาที่ POST /sync ทุกรอบ
 * เก็บเป็นภาพล่าสุดชุดเดียวใน app_settings key "sap_items" ยังไม่แก้คลังพัสดุจนกว่าเจ้าหน้าที่กดนำเข้า
 * ยกเว้นเปิด "นำเข้าพัสดุใหม่อัตโนมัติ" (key "sap_item_auto"): รหัสใหม่ที่ไม่ Inactive ใน SAP จะเข้าคลังพัสดุทุกรอบที่ดึง
 *
 * - รหัสที่ยังไม่มี: เพิ่มใหม่ ยอดคงเหลือเริ่มที่ 0 ราคาเริ่มจากต้นทุนเฉลี่ยของคลังใน SAP
 * - รหัสที่มีแล้ว: ปรับเฉพาะชื่อ หมวดหมู่ และหน่วยนับ ไม่แตะยอด ราคา ที่ตั้ง จุดสั่งซื้อ และสถานะ Active/Inactive
 */
import { Router, requireRole } from "../lib/router";
import { db } from "../supabase";
import { logAudit } from "../lib/audit";
import { allInventory, readKey, requireConnector, text, writeKey } from "../lib/sapConnector";

const ITEMS_KEY = "sap_items";
const GROUPS_KEY = "sap_item_groups";
const AUTO_KEY = "sap_item_auto";
const DEFAULT_GROUPS = ["วัสดุสำนักงาน", "วัสดุงานบ้านงานครัว", "วัสดุไฟฟ้าและวิทยุ", "วัสดุแบบพิมพ์"];
/** จำกัดขนาดต่อครั้ง เพื่อไม่ให้เกินเวลา CPU ของ Workers Free (ตรงกับ MAX_ITEMS ในตัวกลาง) */
const MAX_ITEMS = 5000;
const MAX_GROUPS = 500;

/** [รหัส, ชื่อ, หน่วยนับคลัง, ชื่อ Item Group, ต้นทุนเฉลี่ย, คงเหลือในคลัง, 1 = Inactive ใน SAP] */
type SapItem = [string, string, string, string, number, number, 0 | 1];
interface Snapshot {
  company: string;
  warehouse: string;
  readAt: string;
  requested: string[]; // ชื่อกลุ่มที่ขอในรอบนั้น
  groups: string[]; // ชื่อ Item Group ทั้งหมดใน SAP
  items: SapItem[];
}
interface Item { id: number; code: string; name: string; category: string | null; unit: string | null; quantity: number }

const norm = (s: string | null | undefined) => String(s ?? "").replace(/\s+/g, "").toLowerCase();

const savedGroups = async () => (await readKey<string[]>(GROUPS_KEY)) ?? DEFAULT_GROUPS;
/** กลุ่มที่ตัวกลางต้องดึง */
export const itemsForConnector = async () => ({ groups: await savedGroups() });

type Field = "name" | "category" | "unit";
type Status = "new" | "newInactive" | "changed" | "unit" | "same";
interface Row {
  code: string; // รหัสใน SAP
  status: Status;
  sap: { name: string; category: string; unit: string; price: number; onHand: number; inactive: boolean };
  emet: { id: number; code: string; name: string; category: string; unit: string; quantity: number } | null;
  changes: Field[];
}

/** เทียบพัสดุจาก SAP กับคลังพัสดุ  notInSap = พัสดุในกลุ่มเดียวกันที่ SAP ไม่มีรหัสนี้ */
function compare(snapshot: Snapshot, groups: string[], inventory: Item[]) {
  // หมวดหมู่ใช้ชื่อตามที่เลือกไว้ เพื่อให้ช่องว่างที่ต่างกันใน SAP ไม่แยกเป็นหมวดใหม่
  const category = new Map(groups.map((g) => [norm(g), g]));
  const exact = new Map(inventory.map((i) => [i.code, i]));
  const loose = new Map(inventory.map((i) => [norm(i.code), i]));
  const sapCodes = new Set(snapshot.items.map((r) => r[0]));
  const matched = new Set<number>();
  const rows: Row[] = [];
  for (const [code, name, unit, group, price, onHand, inactive] of snapshot.items) {
    const cat = category.get(norm(group));
    if (!cat) continue; // กลุ่มเพิ่งถูกเอาออก รอรอบดึงถัดไป
    let item = exact.get(code);
    if (!item) {
      // รหัสที่ต่างกันแค่ช่องว่างหรือตัวพิมพ์ ใช้ได้เมื่อพัสดุนั้นไม่ได้เป็นของรหัสอื่นใน SAP
      const near = loose.get(norm(code));
      if (near && !matched.has(near.id) && !sapCodes.has(near.code)) item = near;
    }
    const sap = { name, category: cat, unit, price, onHand, inactive: inactive === 1 };
    if (!item) {
      rows.push({ code, status: sap.inactive ? "newInactive" : "new", sap, emet: null, changes: [] });
      continue;
    }
    matched.add(item.id);
    const emet = { id: item.id, code: item.code, name: item.name, category: item.category || "", unit: item.unit || "", quantity: item.quantity };
    // ช่องที่ SAP ว่าง ไม่ล้างค่าใน E-MET
    const changes = (["name", "category", "unit"] as Field[]).filter((f) => sap[f] && sap[f] !== emet[f].trim());
    rows.push({ code, status: changes.includes("unit") ? "unit" : changes.length ? "changed" : "same", sap, emet, changes });
  }
  const notInSap = inventory
    .filter((i) => !matched.has(i.id) && category.has(norm(i.category)))
    .map((i) => ({ id: i.id, code: i.code, name: i.name, category: i.category || "", unit: i.unit || "", quantity: i.quantity }));
  return { rows, notInSap };
}

/** ลายเซ็นของสิ่งที่ผู้ใช้เห็นบนจอ — ใช้ตรวจว่าข้อมูลไม่เปลี่ยนไปก่อนกดนำเข้า */
const signature = (r: Row) =>
  JSON.stringify([r.sap.name, r.sap.category, r.sap.unit, r.emet ? [r.emet.id, r.emet.name, r.emet.category, r.emet.unit] : r.sap.price]);

const load = () =>
  Promise.all([readKey<Snapshot>(ITEMS_KEY), savedGroups(), allInventory("id,code,name,category,unit,quantity") as Promise<Item[]>]);

const readAuto = async () => (await readKey<{ on: boolean }>(AUTO_KEY))?.on === true;

/** เพิ่มพัสดุใหม่เข้าคลัง ยอดเริ่มที่ 0  คืนรหัสที่เพิ่มจริง (มีคนเพิ่มรหัสเดียวกันระหว่างนี้ = ข้าม ไม่เขียนทับ) */
async function addItems(rows: Row[]): Promise<string[]> {
  if (!rows.length) return [];
  const adds = rows.map(({ code, sap }) => ({
    code, name: sap.name, category: sap.category, unit: sap.unit, quantity: 0, min_quantity: 0, unit_price: sap.price, location: "",
  }));
  const { data, error } = await db.from("inventory").upsert(adds, { onConflict: "code", ignoreDuplicates: true }).select("code");
  if (error) throw new Error(error.message);
  return (data ?? []).map((d: any) => d.code);
}

export const sapItemsRouter = Router().allow("Admin", "Manager", "Staff");

// POST /sync — รับข้อมูลพัสดุทั้งชุดจากตัวกลาง (เส้นทางสาธารณะใน app.ts ตรวจรหัสเชื่อมต่อเอง)
sapItemsRouter.post("/sync", async (req, res) => {
  if (!(await requireConnector(req, res))) return;
  const b = req.body ?? {};
  const company = text(b.company, 100);
  const warehouse = text(b.warehouse, 20);
  const readAt = new Date(b.readAt);
  const names = (v: unknown) => (Array.isArray(v) ? v.slice(0, MAX_GROUPS).map((g) => text(g, 100)).filter(Boolean) : []);
  const groups = names(b.groups);
  if (!company || !warehouse || isNaN(readAt.getTime()) || !groups.length || !Array.isArray(b.items))
    return res.status(400).json({ error: "ข้อมูลไม่ครบ (company, warehouse, readAt, groups, items)" });
  if (b.items.length > MAX_ITEMS) return res.status(400).json({ error: `ส่งได้ครั้งละไม่เกิน ${MAX_ITEMS} รายการ` });

  const items: SapItem[] = [];
  for (const r of b.items) {
    const code = Array.isArray(r) ? text(r[0], 50) : "";
    const ok = code && text(r[3], 100) && [r[4], r[5]].every((n) => typeof n === "number" && Number.isFinite(n));
    if (!ok) return res.status(400).json({ error: `ข้อมูลพัสดุไม่ถูกต้อง (ลำดับที่ ${items.length + 1})` });
    items.push([code, text(r[1], 200) || code, text(r[2], 50), text(r[3], 100), Math.max(0, Math.round(r[4] * 100) / 100), r[5], r[6] === 1 ? 1 : 0]);
  }
  const snapshot: Snapshot = { company, warehouse, readAt: readAt.toISOString(), requested: names(b.requested), groups, items };
  await writeKey(ITEMS_KEY, snapshot);

  // นำเข้าพัสดุใหม่อัตโนมัติ — ทำไม่สำเร็จก็ยังเก็บข้อมูลรอบนี้ไว้ รายการจะยังอยู่ในแท็บพัสดุใหม่ และลองอีกครั้งในรอบถัดไป
  let added: string[] = [];
  try {
    if (await readAuto()) {
      const [groups, inventory] = await Promise.all([savedGroups(), allInventory("id,code,name,category,unit,quantity") as Promise<Item[]>]);
      added = await addItems(compare(snapshot, groups, inventory).rows.filter((r) => r.status === "new"));
    }
  } catch (e) {
    console.warn("[sap-items] นำเข้าพัสดุใหม่อัตโนมัติไม่สำเร็จ:", (e as Error).message);
  }
  if (added.length) {
    logAudit({
      actor: "SAP-AUTO", actorName: "นำเข้าอัตโนมัติจาก SAP", action: "SAP_ITEM_IMPORT", entityType: "inventory",
      entityId: added.length === 1 ? added[0] : "",
      detail: `นำเข้าพัสดุใหม่จาก SAP อัตโนมัติ ${added.length} รายการ: ${added.slice(0, 20).join(", ")}${added.length > 20 ? " …" : ""}`,
    });
  }
  res.json({ success: true, count: items.length, added: added.length });
});

// GET / — ผลเทียบล่าสุด
sapItemsRouter.get("/", async (_req, res) => {
  const [[snapshot, groups, inventory], auto] = await Promise.all([load(), readAuto()]);
  if (!snapshot) return res.json({ snapshot: null, auto, groups, sapGroups: [], missingGroups: [], waitingGroups: [], rows: [], notInSap: [] });
  const inSap = new Set(snapshot.groups.map(norm));
  const requested = new Set(snapshot.requested.map(norm));
  const { rows, notInSap } = compare(snapshot, groups, inventory);
  // กลุ่มที่ยังไม่เคยดึง (เพิ่งเลือก) หรือไม่มีใน SAP ยังบอกไม่ได้ว่าพัสดุหายจาก SAP จริง
  const pulled = new Set(groups.filter((g) => inSap.has(norm(g)) && requested.has(norm(g))).map(norm));
  res.json({
    snapshot: { company: snapshot.company, warehouse: snapshot.warehouse, readAt: snapshot.readAt },
    auto, groups, sapGroups: snapshot.groups,
    missingGroups: groups.filter((g) => !inSap.has(norm(g))),
    waitingGroups: groups.filter((g) => inSap.has(norm(g)) && !requested.has(norm(g))),
    rows: rows.map((r) => ({ ...r, sig: signature(r) })),
    notInSap: notInSap.filter((i) => pulled.has(norm(i.category))),
  });
});

// POST /apply — นำเข้ารายการที่เลือก  body: { rows: [{ code, sig }] } ตามที่เห็นบนจอ
sapItemsRouter.post("/apply", async (req, res) => {
  const wanted = new Map<string, unknown>((Array.isArray(req.body?.rows) ? req.body.rows : []).map((r: any) => [String(r?.code), r?.sig]));
  if (!wanted.size) return res.status(400).json({ error: "ยังไม่ได้เลือกรายการ" });
  const [snapshot, groups, inventory] = await load();
  if (!snapshot) return res.status(409).json({ error: "ยังไม่ได้รับข้อมูลพัสดุจาก SAP" });
  const ready = compare(snapshot, groups, inventory).rows.filter((r) => r.status !== "same" && wanted.get(r.code) === signature(r));

  const now = new Date().toISOString();
  const updates = ready.filter((r) => r.emet).map(({ emet, sap, changes }) => {
    const next = { name: emet!.name, category: emet!.category, unit: emet!.unit };
    changes.forEach((f) => { next[f] = sap[f]; });
    return { id: emet!.id, code: emet!.code, ...next, updated_at: now };
  });

  const added = (await addItems(ready.filter((r) => !r.emet))).length;
  if (updates.length) {
    // upsert ด้วย id เพื่อแก้หลายแถวในคำขอเดียว  คอลัมน์ที่ไม่ได้ส่ง (ยอด ราคา ฯลฯ) คงค่าเดิม
    const { error } = await db.from("inventory").upsert(updates, { onConflict: "id" });
    if (error) throw new Error(error.message);
  }
  if (added || updates.length) {
    const units = ready.filter((r) => r.emet && r.changes.includes("unit"))
      .map((r) => `${r.emet!.code} ${r.emet!.unit || "(ว่าง)"} → ${r.sap.unit}`);
    logAudit({
      action: "SAP_ITEM_IMPORT", entityType: "inventory", entityId: ready.length === 1 ? ready[0].code : "",
      detail: `นำเข้าข้อมูลพัสดุจาก SAP: เพิ่ม ${added} รายการ ปรับ ${updates.length} รายการ`
        + (units.length ? ` · เปลี่ยนหน่วย ${units.slice(0, 20).join(", ")}${units.length > 20 ? " …" : ""}` : ""),
    });
  }
  res.json({ success: true, added, updated: updates.length, changed: wanted.size - added - updates.length });
});

// PUT /groups — เลือก Item Group ที่ดึง (มีผลในรอบดึงถัดไป)
sapItemsRouter.put("/groups", async (req, res) => {
  if (!requireRole(req, res, ["Admin", "Manager"])) return;
  const seen = new Map<string, string>();
  for (const g of Array.isArray(req.body?.groups) ? req.body.groups : []) {
    const name = text(g, 100);
    if (name) seen.set(norm(name), name);
  }
  const groups = [...seen.values()];
  if (!groups.length || groups.length > MAX_GROUPS) return res.status(400).json({ error: "เลือกกลุ่มพัสดุอย่างน้อย 1 กลุ่ม" });
  await writeKey(GROUPS_KEY, groups);
  logAudit({ action: "SAP_ITEM_GROUPS", entityType: "settings", entityId: GROUPS_KEY, detail: `กลุ่มพัสดุที่ดึงจาก SAP: ${groups.join(", ")}`.slice(0, 1000) });
  res.json({ success: true, groups });
});

// PUT /auto — เปิด/ปิดนำเข้าพัสดุใหม่อัตโนมัติ (มีผลในรอบดึงถัดไป)
sapItemsRouter.put("/auto", async (req, res) => {
  if (!requireRole(req, res, ["Admin", "Manager"])) return;
  const on = req.body?.on === true;
  await writeKey(AUTO_KEY, { on, updatedAt: new Date().toISOString(), updatedBy: req.user.name });
  logAudit({ action: "SAP_ITEM_AUTO", entityType: "settings", entityId: AUTO_KEY, detail: `นำเข้าพัสดุใหม่จาก SAP อัตโนมัติ: ${on ? "เปิด" : "ปิด"}` });
  res.json({ success: true, on });
});
