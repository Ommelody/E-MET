import { db } from "../supabase";

/**
 * การตั้งค่าระบบ (เมนู "ตั้งค่าระบบ") — เก็บในตาราง app_settings key = "system_settings"
 * ค่าเริ่มต้นทุกตัว = พฤติกรรมเดิมของระบบ (ถ้ายังไม่เคยบันทึก ระบบทำงานเหมือนเดิมทุกอย่าง)
 */

export const SETTINGS_KEY = "system_settings";

export type DocType = "REQ" | "GI1" | "GI2" | "PR";

export interface DocNumberConfig {
  /** ตัวอักษรนำหน้า เช่น REQ */
  prefix: string;
  /** ตัวคั่นหลัง prefix เช่น "-" (เว้นว่างได้) */
  separator: string;
  /** ปี ค.ศ. (AD) หรือ พ.ศ. (BE) */
  yearType: "AD" | "BE";
  /** จำนวนหลักของปี 2 หรือ 4 */
  yearDigits: 2 | 4;
  /** ปีปฏิทิน (calendar) หรือปีงบประมาณ (fiscal) */
  yearBasis: "calendar" | "fiscal";
  /** ส่วนวันที่ในเลขที่ และรอบการเริ่มนับใหม่: year = ปี (เริ่มใหม่ทุกปี), month = ปี+เดือน (เริ่มใหม่ทุกเดือน), none = ไม่มี (นับต่อเนื่อง) */
  period: "year" | "month" | "none";
  /** ตัวคั่นระหว่างส่วนวันที่กับเลขรัน เช่น PR-2026-00001 (เว้นว่างได้) */
  runSeparator: string;
  /** จำนวนหลักของเลขรัน */
  runDigits: number;
}

export interface SystemSettings {
  /** เดือนเริ่มปีงบประมาณ (1-12) — ราชการไทย = 10 (ตุลาคม) */
  fiscalYearStartMonth: number;
  docNumbers: Record<DocType, DocNumberConfig>;
  /** ค่าเริ่มต้นของหน้า "จุดสั่งซื้ออัตโนมัติ" */
  purchasing: { lookbackDays: number; leadTimeDays: number; safetyDays: number; reviewDays: number };
}

const baseDoc = (prefix: string): DocNumberConfig => ({
  prefix, separator: "-", yearType: "AD", yearDigits: 2, yearBasis: "calendar", period: "year", runSeparator: "", runDigits: 4,
});

export const DOC_LABELS: Record<DocType, string> = {
  REQ: "ใบเบิกวัสดุ",
  GI1: "ใบจ่ายวัสดุ",
  GI2: "ใบจ่ายวัสดุค้างจ่าย",
  PR: "ใบเสนอความต้องการซื้อ",
};

export const DEFAULT_SETTINGS: SystemSettings = {
  fiscalYearStartMonth: 10,
  docNumbers: {
    REQ: baseDoc("REQ"), GI1: baseDoc("GI1"), GI2: baseDoc("GI2"),
    PR: { ...baseDoc("PR"), yearDigits: 4, runSeparator: "-", runDigits: 5 }, // PR-2026-00001
  },
  purchasing: { lookbackDays: 90, leadTimeDays: 7, safetyDays: 7, reviewDays: 30 },
};

const clampInt = (v: any, min: number, max: number, def: number) => {
  const n = parseInt(v);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def;
};

function normalizeDoc(raw: any, def: DocNumberConfig): DocNumberConfig {
  const r = raw && typeof raw === "object" ? raw : {};
  const prefix = typeof r.prefix === "string" ? r.prefix.trim().toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 10) : def.prefix;
  const sep = (v: any, d: string) => (typeof v === "string" && ["", "-", "/", "_", "."].includes(v) ? v : d);
  return {
    prefix: prefix || def.prefix,
    separator: sep(r.separator, def.separator),
    yearType: r.yearType === "BE" ? "BE" : r.yearType === "AD" ? "AD" : def.yearType,
    yearDigits: r.yearDigits == 4 ? 4 : r.yearDigits == 2 ? 2 : def.yearDigits,
    yearBasis: r.yearBasis === "fiscal" ? "fiscal" : r.yearBasis === "calendar" ? "calendar" : def.yearBasis,
    period: ["year", "month", "none"].includes(r.period) ? r.period : def.period,
    runSeparator: sep(r.runSeparator, def.runSeparator),
    runDigits: clampInt(r.runDigits, 3, 8, def.runDigits),
  };
}

/** รวมค่าที่บันทึกไว้กับค่าเริ่มต้น + ตรวจความถูกต้อง */
export function normalizeSettings(raw: any): SystemSettings {
  const r = raw && typeof raw === "object" ? raw : {};
  const d = DEFAULT_SETTINGS;
  const dn = r.docNumbers || {};
  const p = r.purchasing || {};
  return {
    fiscalYearStartMonth: clampInt(r.fiscalYearStartMonth, 1, 12, d.fiscalYearStartMonth),
    docNumbers: {
      REQ: normalizeDoc(dn.REQ, d.docNumbers.REQ),
      GI1: normalizeDoc(dn.GI1, d.docNumbers.GI1),
      GI2: normalizeDoc(dn.GI2, d.docNumbers.GI2),
      PR: normalizeDoc(dn.PR, d.docNumbers.PR),
    },
    purchasing: {
      lookbackDays: clampInt(p.lookbackDays, 1, 730, d.purchasing.lookbackDays),
      leadTimeDays: clampInt(p.leadTimeDays, 0, 365, d.purchasing.leadTimeDays),
      safetyDays: clampInt(p.safetyDays, 0, 365, d.purchasing.safetyDays),
      reviewDays: clampInt(p.reviewDays, 1, 365, d.purchasing.reviewDays),
    },
  };
}

/** อ่านการตั้งค่า (ถ้าอ่านไม่ได้ ใช้ค่าเริ่มต้น เพื่อไม่ให้การออกเลขเอกสารล้ม) */
export async function getSettings(): Promise<SystemSettings> {
  try {
    const { data, error } = await db.from("app_settings").select("value").eq("key", SETTINGS_KEY).maybeSingle();
    if (error) return DEFAULT_SETTINGS;
    return normalizeSettings(data?.value);
  } catch {
    return DEFAULT_SETTINGS;
  }
}

// ── การคำนวณเลขที่เอกสาร ─────────────────────────────────────────

/** วันที่ตามเวลาประเทศไทย (UTC+7) */
function bangkokParts(d: Date) {
  const t = new Date(d.getTime() + 7 * 3600_000);
  return { year: t.getUTCFullYear(), month: t.getUTCMonth() + 1, day: t.getUTCDate() };
}

/** ปีงบประมาณ (ค.ศ.) ของวันที่ — เช่น เริ่ม ต.ค.: 1 ต.ค. 2026 = ปีงบ 2027 (พ.ศ. 2570) */
export function fiscalYearAD(d: Date, startMonth: number): number {
  const { year, month } = bangkokParts(d);
  return startMonth > 1 && month >= startMonth ? year + 1 : year;
}

/**
 * ส่วนหัวของเลขที่ (ทุกอย่างก่อนเลขรัน) และ key ของรอบการนับ
 * เช่น REQ-26 / periodKey "26"  →  REQ-260001
 */
export function docPeriod(cfg: DocNumberConfig, fiscalStart: number, now = new Date()) {
  const { year, month } = bangkokParts(now);
  let y = cfg.yearBasis === "fiscal" ? fiscalYearAD(now, fiscalStart) : year;
  if (cfg.yearType === "BE") y += 543;
  const yStr = cfg.yearDigits === 4 ? String(y) : String(y).slice(-2);
  const mStr = String(month).padStart(2, "0");
  const datePart = cfg.period === "none" ? "" : cfg.period === "month" ? yStr + mStr : yStr;
  return {
    head: `${cfg.prefix}${cfg.separator}${datePart}${datePart ? cfg.runSeparator : ""}`,
    /** ใช้เป็นคอลัมน์ year ของตาราง id_counters (ค่าเดิม = "26") */
    periodKey: datePart || "ALL",
  };
}

export function formatDocNumber(cfg: DocNumberConfig, fiscalStart: number, run: number, now = new Date()) {
  return docPeriod(cfg, fiscalStart, now).head + String(run).padStart(cfg.runDigits, "0");
}

/** ตรวจว่าค่าที่จะบันทึกไม่ทำให้เลขที่เอกสารชนกัน */
export function validateSettings(s: SystemSettings): string | null {
  const heads = (Object.keys(s.docNumbers) as DocType[]).map((k) => ({ k, h: s.docNumbers[k].prefix + s.docNumbers[k].separator }));
  // ใบเสนอความต้องการซื้อต้องไม่ใช้ prefix ซ้ำกับเอกสารอื่น
  if (heads.some((x) => x.k !== "PR" && s.docNumbers[x.k].prefix === s.docNumbers.PR.prefix)) {
    return `ตัวอักษรนำหน้าใบเสนอความต้องการซื้อ (${s.docNumbers.PR.prefix}) ซ้ำกับเอกสารอื่น — กรุณาใช้ตัวอักษรนำหน้าที่ต่างกัน`;
  }
  // ใบเบิกต้องไม่ใช้ prefix ซ้ำกับใบจ่าย (ใบจ่าย 2 แบบใช้ prefix ร่วมกันได้ เพราะใช้ตัวนับเดียวกัน)
  const req = heads.find((x) => x.k === "REQ")!;
  if (heads.some((x) => x.k !== "REQ" && s.docNumbers[x.k].prefix === s.docNumbers.REQ.prefix)) {
    return `ตัวอักษรนำหน้าใบเบิก (${req.h}) ซ้ำกับใบจ่าย — กรุณาใช้ตัวอักษรนำหน้าที่ต่างกัน`;
  }
  const gi1 = s.docNumbers.GI1, gi2 = s.docNumbers.GI2;
  if (gi1.prefix === gi2.prefix) {
    // ใช้ตัวนับร่วมกัน ต้องรูปแบบเดียวกันทุกอย่าง ไม่เช่นนั้นเลขอาจซ้ำ/ข้าม
    const same = JSON.stringify({ ...gi1 }) === JSON.stringify({ ...gi2 });
    if (!same) return "ใบจ่ายวัสดุและใบจ่ายค้างจ่ายใช้ตัวอักษรนำหน้าเดียวกัน ต้องตั้งรูปแบบอื่นให้เหมือนกันทั้งหมด";
  }
  return null;
}
