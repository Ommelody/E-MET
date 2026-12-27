import { db } from "../supabase";

import { getSettings, docPeriod, formatDocNumber, type DocType, type SystemSettings } from "./settings";

const escapeLike = (s: string) => s.replace(/[\\%_]/g, "\\$&");

/**
 * เลขที่ใบเบิก — รูปแบบตาม "ตั้งค่าระบบ" (ค่าเริ่มต้น REQ-YYNNNN, เริ่มนับใหม่ทุกปี)
 * running ดูจากเลขที่ล่าสุดของรอบเดียวกันในตาราง requisitions
 */
export async function generateRequisitionId(settings?: SystemSettings): Promise<string> {
  const s = settings || (await getSettings());
  const cfg = s.docNumbers.REQ;
  const { head } = docPeriod(cfg, s.fiscalYearStartMonth);
  const last = await lastRun("requisitions", head, cfg.runDigits);
  let next = last + 1;
  // กันเลขชน (เช่น เลขรันเกินจำนวนหลักที่ตั้งไว้)
  for (let i = 0; i < 20; i++) {
    const id = head + String(next).padStart(cfg.runDigits, "0");
    const { data } = await db.from("requisitions").select("id").eq("id", id).limit(1);
    if (!data || data.length === 0) return id;
    next++;
  }
  throw new Error("ไม่สามารถออกเลขที่ใบเบิกได้ กรุณาตรวจสอบการตั้งค่าเลขที่เอกสาร");
}

/** เลขรันล่าสุดของรอบ (head) ในตารางที่ใช้เลขที่เอกสารเป็น id */
async function lastRun(table: "requisitions" | "purchase_requests", head: string, digits: number): Promise<number> {
  const { data, error } = await db
    .from(table)
    .select("id")
    .like("id", escapeLike(head) + "_".repeat(digits))
    .order("id", { ascending: false })
    .limit(1);
  if (error) throw error;
  if (!data || data.length === 0) return 0;
  return parseInt(data[0].id.slice(head.length)) || 0;
}

/**
 * เลขที่ใบจ่าย (GI1 = ใบจ่ายวัสดุ, GI2 = ใบจ่ายค้างจ่าย) — ใช้ตาราง id_counters
 * key = (prefix ที่ตั้งไว้, รอบ) ค่าเริ่มต้น ("GI1", "26") ตรงกับข้อมูลเดิม → นับต่อได้ทันที
 */
export async function generateGoodsIssueId(type: "GI1" | "GI2", settings?: SystemSettings): Promise<string> {
  const s = settings || (await getSettings());
  const cfg = s.docNumbers[type];
  const { periodKey } = docPeriod(cfg, s.fiscalYearStartMonth);
  const { data: row } = await db
    .from("id_counters")
    .select("*")
    .eq("prefix", cfg.prefix)
    .eq("year", periodKey)
    .maybeSingle();

  let next: number;
  if (!row) {
    await db.from("id_counters").insert({ prefix: cfg.prefix, year: periodKey, last_counter: 1 });
    next = 1;
  } else {
    next = (row.last_counter || 0) + 1;
    await db.from("id_counters").update({ last_counter: next }).eq("prefix", cfg.prefix).eq("year", periodKey);
  }
  return formatDocNumber(cfg, s.fiscalYearStartMonth, next);
}

/** เลขที่ใบเสนอความต้องการซื้อถัดไป (ยังไม่จองเลข ผู้บันทึกต้องลองใหม่ถ้าเลขซ้ำ) — offset ใช้ข้ามเลขที่ชนไปแล้ว */
export async function nextPurchaseRequestId(s: SystemSettings, offset = 0): Promise<string> {
  const cfg = s.docNumbers.PR;
  const { head } = docPeriod(cfg, s.fiscalYearStartMonth);
  return formatDocNumber(cfg, s.fiscalYearStartMonth, (await lastRun("purchase_requests", head, cfg.runDigits)) + 1 + offset);
}

/** เลขที่ถัดไปของเอกสารแต่ละประเภท (ดูอย่างเดียว ไม่จองเลข) — ใช้แสดงในหน้าตั้งค่าระบบ */
export async function peekNextNumbers(s: SystemSettings): Promise<Record<DocType, string>> {
  const out = {} as Record<DocType, string>;
  const req = s.docNumbers.REQ;
  const reqHead = docPeriod(req, s.fiscalYearStartMonth).head;
  out.REQ = formatDocNumber(req, s.fiscalYearStartMonth, (await lastRun("requisitions", reqHead, req.runDigits)) + 1);
  // ฐานข้อมูลที่ยังไม่ได้สร้างตารางใบเสนอความต้องการซื้อ: แสดงเลขแรกของรอบ
  out.PR = await nextPurchaseRequestId(s).catch(() => formatDocNumber(s.docNumbers.PR, s.fiscalYearStartMonth, 1));
  for (const t of ["GI1", "GI2"] as const) {
    const cfg = s.docNumbers[t];
    const { periodKey } = docPeriod(cfg, s.fiscalYearStartMonth);
    const { data: row } = await db.from("id_counters").select("last_counter").eq("prefix", cfg.prefix).eq("year", periodKey).maybeSingle();
    out[t] = formatDocNumber(cfg, s.fiscalYearStartMonth, ((row as any)?.last_counter || 0) + 1);
  }
  return out;
}

/** <PREFIX>-YYMMDDNNNN สำหรับ transaction log รายวัน */
export async function generateDailyTransactionId(prefix = "TRN"): Promise<string> {
  const now = new Date(Date.now() + 7 * 3600_000); // วันที่ตามเวลาไทย
  const yy = now.getUTCFullYear().toString().slice(-2);
  const mm = (now.getUTCMonth() + 1).toString().padStart(2, "0");
  const dd = now.getUTCDate().toString().padStart(2, "0");
  const dateStr = `${prefix}-${yy}${mm}${dd}`;
  const { data } = await db
    .from("transaction_logs")
    .select("transaction_id")
    .like("transaction_id", `${dateStr}%`);
  const next = (data ? data.length : 0) + 1;
  return dateStr + next.toString().padStart(4, "0");
}
