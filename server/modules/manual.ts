import { Router, requireRole } from "../lib/router";
import { db } from "../supabase";
import { logAudit } from "../lib/audit";
import { bucketApi, deleteFile, getSignedUrl } from "../lib/storage";

/**
 * คู่มือการใช้งานระบบ (PDF) — ผู้ใช้ทุกคนเปิดดูได้จากเมนูโปรไฟล์ / Admin เปลี่ยนไฟล์ได้ที่ "ตั้งค่าระบบ"
 * - ค่าเริ่มต้น: ไฟล์ที่มากับระบบ /manual/thamc-e-material-manual.pdf (ไฟล์ static ของเว็บ)
 * - เมื่อ Admin อัปโหลดไฟล์ใหม่: เก็บในบัคเก็ต "pdfs" (ของโหมดนั้น) + บันทึกข้อมูลไฟล์ใน app_settings key "user_manual"
 *   แยก Demo / Production อัตโนมัติ เพราะทั้งฐานข้อมูลและ Storage เลือกตามโหมดของ request
 * - อัปโหลดตรงจากเบราว์เซอร์ไป Storage ด้วย signed upload URL (ไฟล์ใหญ่ไม่ผ่าน Function → ไม่กินเวลา CPU)
 */
export const MANUAL_KEY = "user_manual";
export const DEFAULT_MANUAL_URL = "/manual/thamc-e-material-manual.pdf";
export const DEFAULT_MANUAL_NAME = "คู่มือการใช้งาน-THAMC-e-Material.pdf";
const BUCKET = "pdfs";
const FOLDER = "manual/";
/** ขนาดสูงสุด = ขีดจำกัดของบัคเก็ต pdfs (10 MB) */
export const MAX_MANUAL_BYTES = 10 * 1024 * 1024;

interface ManualInfo {
  path: string;
  name: string;
  size: number;
  updatedAt: string;
  updatedBy: string;
}

async function readManual(): Promise<ManualInfo | null> {
  const { data } = await db.from("app_settings").select("value").eq("key", MANUAL_KEY).maybeSingle();
  const v = data?.value as any;
  return v && typeof v.path === "string" && v.path.startsWith(FOLDER) ? v : null;
}

const cleanName = (name: any) => {
  const n = String(name || "").replace(/[\\/:*?"<>|\u0000-\u001f]/g, "").trim().slice(0, 120);
  return n ? (n.toLowerCase().endsWith(".pdf") ? n : n + ".pdf") : "คู่มือการใช้งาน.pdf";
};

export const manualRouter = Router();

// GET — ลิงก์เปิดคู่มือ (ผู้ใช้ทุกคนที่เข้าสู่ระบบ)
manualRouter.get("/", async (_req, res) => {
  const m = await readManual();
  if (m) {
    const url = await getSignedUrl(BUCKET, m.path, 6 * 3600);
    if (url) return res.json({ url, name: m.name, size: m.size, updatedAt: m.updatedAt, updatedBy: m.updatedBy, isDefault: false });
  }
  res.json({ url: DEFAULT_MANUAL_URL, name: DEFAULT_MANUAL_NAME, isDefault: true, missing: !!m });
});

// POST /upload-url — ขอลิงก์สำหรับอัปโหลดไฟล์ใหม่ (Admin)
manualRouter.post("/upload-url", async (req, res) => {
  if (!requireRole(req, res, ["Admin"])) return;
  const size = Number(req.body?.size) || 0;
  if (size > MAX_MANUAL_BYTES) return res.status(400).json({ error: "ไฟล์ใหญ่เกิน 10 MB" });
  const path = `${FOLDER}manual-${Date.now()}.pdf`;
  const { data, error } = await bucketApi(BUCKET).createSignedUploadUrl(path);
  if (error || !data) return res.status(500).json({ error: "สร้างลิงก์อัปโหลดไม่สำเร็จ: " + (error?.message || "unknown") });
  res.json({ path, signedUrl: data.signedUrl });
});

// PUT — ใช้ไฟล์ที่อัปโหลดแล้วเป็นคู่มือ (Admin)
manualRouter.put("/", async (req, res) => {
  if (!requireRole(req, res, ["Admin"])) return;
  const path = String(req.body?.path || "");
  if (!/^manual\/manual-\d+\.pdf$/.test(path)) return res.status(400).json({ error: "ไม่พบไฟล์ที่อัปโหลด" });

  const { data: info, error } = await bucketApi(BUCKET).info(path);
  if (error || !info) return res.status(400).json({ error: "ไม่พบไฟล์ที่อัปโหลดใน Storage กรุณาอัปโหลดใหม่" });
  const size = Number((info as any).size) || Number(req.body?.size) || 0;
  if (size > MAX_MANUAL_BYTES) {
    await deleteFile(BUCKET, path);
    return res.status(400).json({ error: "ไฟล์ใหญ่เกิน 10 MB" });
  }

  const before = await readManual();
  const next: ManualInfo = {
    path, name: cleanName(req.body?.name), size,
    updatedAt: new Date().toISOString(), updatedBy: req.user.name || req.user.username,
  };
  const { error: saveErr } = await db
    .from("app_settings")
    .upsert({ key: MANUAL_KEY, value: next, updated_at: next.updatedAt }, { onConflict: "key" });
  if (saveErr) return res.status(500).json({ error: "บันทึกไม่สำเร็จ: " + saveErr.message });
  if (before && before.path !== path) await deleteFile(BUCKET, before.path);

  logAudit({ action: "MANUAL_UPDATE", entityType: "settings", entityId: MANUAL_KEY, detail: `เปลี่ยนคู่มือการใช้งานเป็น ${next.name}` });
  res.json({ success: true });
});

// DELETE — กลับไปใช้คู่มือที่มากับระบบ (Admin)
manualRouter.delete("/", async (req, res) => {
  if (!requireRole(req, res, ["Admin"])) return;
  const before = await readManual();
  const { error } = await db.from("app_settings").delete().eq("key", MANUAL_KEY);
  if (error) return res.status(500).json({ error: "บันทึกไม่สำเร็จ: " + error.message });
  if (before) await deleteFile(BUCKET, before.path);
  logAudit({ action: "MANUAL_RESET", entityType: "settings", entityId: MANUAL_KEY, detail: "กลับไปใช้คู่มือที่มากับระบบ" });
  res.json({ success: true });
});
