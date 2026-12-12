// เวลาประเทศไทย (UTC+7) — เซิร์ฟเวอร์ (Cloudflare Workers) ทำงานเป็น UTC
// วันที่ "YYYY-MM-DD" ที่ผู้ใช้เลือก หมายถึงวันตามเวลาไทย จึงต้องแปลงเป็นช่วงเวลา UTC ให้ถูก
// (ถ้าใช้ new Date("2026-12-12") ตรง ๆ รายการช่วง 00:00–06:59 น. จะไปตกวันก่อนหน้า)

const valid = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(String(d || ""));
const hm = (t?: string) => (/^\d{2}:\d{2}$/.test(String(t || "")) ? t : null);

/** ต้นวัน (หรือเวลาที่ระบุ) ตามเวลาไทย → ISO (UTC) */
export function bkkStartISO(date: string, time?: string): string {
  if (!valid(date)) return new Date(date).toISOString();
  return new Date(`${date}T${hm(time) || "00:00"}:00.000+07:00`).toISOString();
}

/** ท้ายวัน (หรือเวลาที่ระบุ) ตามเวลาไทย → ISO (UTC) */
export function bkkEndISO(date: string, time?: string): string {
  if (!valid(date)) { const e = new Date(date); e.setUTCHours(23, 59, 59, 999); return e.toISOString(); }
  return new Date(`${date}T${hm(time) || "23:59"}:59.999+07:00`).toISOString();
}
