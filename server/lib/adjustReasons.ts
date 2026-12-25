/**
 * เหตุผลของการปรับปรุงสต๊อก — ใช้ชุดเดียวกันทั้งหน้าเว็บและเซิร์ฟเวอร์ (ไฟล์นี้ต้องไม่ import อะไร)
 * direction: in = เฉพาะเพิ่มยอด, out = เฉพาะลดยอด, any = ได้ทั้งสองทาง
 */
export interface AdjustReason { label: string; direction: "in" | "out" | "any"; needDetail?: boolean }

export const ADJUST_REASONS: AdjustReason[] = [
  { label: "ชำรุด / เสียหาย", direction: "out" },
  { label: "สูญหาย", direction: "out" },
  { label: "หมดอายุ / เสื่อมสภาพ", direction: "out" },
  { label: "พบของเกินยอดในระบบ", direction: "in" },
  { label: "หน่วยงานส่งคืนพัสดุ", direction: "in" },
  { label: "นับจริงไม่ตรงกับระบบ", direction: "any" },
  { label: "แก้ไขรายการที่บันทึกผิด", direction: "any", needDetail: true },
  { label: "ปรับให้ตรงกับ SAP", direction: "any" },
  { label: "อื่น ๆ", direction: "any", needDetail: true },
];

/** เหตุผลที่ระบบใส่ให้เอง (เลือกในฟอร์มไม่ได้) */
export const OPENING_REASON = "ยอดตั้งต้นตอนเพิ่มวัสดุ";
export const STOCK_COUNT_REASON = "ตรวจนับสต๊อก";

/** เหตุผลที่ใช้ได้กับการเปลี่ยนยอดครั้งนี้ (diff > 0 = เพิ่ม, diff < 0 = ลด) */
export const reasonsFor = (diff: number) =>
  ADJUST_REASONS.filter((r) => r.direction === "any" || (diff > 0 ? r.direction === "in" : r.direction === "out"));
