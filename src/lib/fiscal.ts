// ปีงบประมาณไทย (พ.ศ.) : 1 ต.ค. ปีก่อน – 30 ก.ย. ของปีงบนั้น
// เช่น ปีงบ 2570 = 2026-10-01 ถึง 2027-09-30

/** ปีงบประมาณ (พ.ศ.) ของวันที่ที่ระบุ (ตามเวลาเครื่อง) */
export function fiscalYearOf(d: Date = new Date()): number {
  const be = d.getFullYear() + 543;
  return d.getMonth() >= 9 ? be + 1 : be;
}

/** ช่วงวันที่ (YYYY-MM-DD) ของปีงบ */
export function fiscalRange(fy: number): { start: string; end: string } {
  const ce = fy - 543;
  return { start: `${ce - 1}-10-01`, end: `${ce}-09-30` };
}

/** ปีงบปัจจุบันและย้อนหลัง (ใหม่สุดก่อน) */
export function fiscalYearOptions(count = 5): number[] {
  const cur = fiscalYearOf();
  return Array.from({ length: count }, (_, i) => cur - i);
}

/** ถ้าช่วงวันที่ตรงกับปีงบใดพอดี คืนปีงบนั้น ไม่งั้นคืน null */
export function matchFiscalYear(start: string, end: string): number | null {
  if (!start || !end || !start.endsWith("-10-01") || !end.endsWith("-09-30")) return null;
  const fy = parseInt(end.slice(0, 4)) + 543;
  return fiscalRange(fy).start === start ? fy : null;
}

const TH_MONTHS = ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."];

/** "2026-10" → "ต.ค. 2569" */
export function thMonthLabel(ym: string): string {
  const [y, m] = ym.split("-").map(Number);
  return `${TH_MONTHS[m - 1]} ${y + 543}`;
}

/** รายการเดือน YYYY-MM ตั้งแต่ start ถึง end (สูงสุด 36 เดือน) */
export function monthsBetween(start: string, end: string): string[] {
  const out: string[] = [];
  let y = parseInt(start.slice(0, 4)), m = parseInt(start.slice(5, 7));
  const ey = parseInt(end.slice(0, 4)), em = parseInt(end.slice(5, 7));
  while ((y < ey || (y === ey && m <= em)) && out.length < 36) {
    out.push(`${y}-${String(m).padStart(2, "0")}`);
    if (++m > 12) { m = 1; y++; }
  }
  return out;
}
