export const STATUS_LABELS: Record<string, string> = {
  "Pending Manager Approval": "รออนุมัติ (หัวหน้างาน)",
  "Pending Stock Approval": "รอจ่ายพัสดุ",
  "Partially Completed": "จ่ายบางส่วน",
  Completed: "เสร็จสิ้น",
  "Rejected by Manager": "ปฏิเสธ (หัวหน้างาน)",
  "Rejected by Stock": "ปฏิเสธ (พัสดุ)",
};

export const STATUS_STYLES: Record<string, { bg: string; color: string }> = {
  "Pending Manager Approval": { bg: "#fef3c7", color: "#b45309" },
  "Pending Stock Approval": { bg: "#dbeafe", color: "#1d4ed8" },
  "Partially Completed": { bg: "#fae8ff", color: "#a21caf" },
  Completed: { bg: "#dcfce7", color: "#15803d" },
  "Rejected by Manager": { bg: "#fee2e2", color: "#b91c1c" },
  "Rejected by Stock": { bg: "#fee2e2", color: "#b91c1c" },
};

export function statusLabel(s: string) {
  return STATUS_LABELS[s] || s;
}

export function fmtBaht(n: number | string | null | undefined) {
  const v = Number(n) || 0;
  return v.toLocaleString("th-TH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export function fmtNumber(n: number | string | null | undefined) {
  return (Number(n) || 0).toLocaleString("th-TH");
}

export function fmtDate(v: any) {
  if (!v) return "-";
  const d = new Date(v);
  return isNaN(d.getTime()) ? String(v) : d.toLocaleDateString("th-TH", { year: "numeric", month: "short", day: "numeric" });
}

export function fmtDateTime(v: any) {
  if (!v) return "-";
  const d = new Date(v);
  return isNaN(d.getTime()) ? String(v) : d.toLocaleString("th-TH", { dateStyle: "short", timeStyle: "short" });
}

/** วันที่ YYYY-MM-DD ตามเวลาเครื่อง (ไม่ใช่ UTC — ก่อน 7 โมงเช้าจะได้วันที่ถูกต้อง) */
export function localISO(d: Date = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function todayISO() {
  return localISO();
}

/** วันที่ 1 ของเดือนนี้ (YYYY-MM-DD) */
export function firstOfMonthISO() {
  const d = new Date();
  return localISO(new Date(d.getFullYear(), d.getMonth(), 1));
}
