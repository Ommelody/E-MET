import { Router } from "../lib/router";
import { db } from "../supabase";
import { logAudit } from "../lib/audit";
import { getSettings, normalizeSettings, validateSettings, SETTINGS_KEY, DEFAULT_SETTINGS, DOC_LABELS } from "../lib/settings";
import { peekNextNumbers } from "../lib/ids";

export const settingsRouter = Router();

// GET — อ่านการตั้งค่าระบบ (ทุกคนอ่านได้ เพราะบางหน้าใช้ค่าเริ่มต้น เช่น จุดสั่งซื้อ)
settingsRouter.get("/", async (_req, res) => {
  res.json({ settings: await getSettings(), defaults: DEFAULT_SETTINGS, docLabels: DOC_LABELS });
});

// GET — เลขที่เอกสารถัดไป (Admin)
settingsRouter.get("/next-numbers", async (req, res) => {
  if ((req.query as any).actorRole !== "Admin") return res.status(403).json({ error: "เฉพาะผู้ดูแลระบบ (Admin) เท่านั้น" });
  try {
    res.json(await peekNextNumbers(await getSettings()));
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

// PUT — บันทึกการตั้งค่า (Admin)
settingsRouter.put("/", async (req, res) => {
  const { actorRole, actor, actorName, value } = req.body ?? {};
  if (actorRole !== "Admin") return res.status(403).json({ error: "เฉพาะผู้ดูแลระบบ (Admin) เท่านั้น" });
  if (!value || typeof value !== "object") return res.status(400).json({ error: "ไม่มีข้อมูลการตั้งค่า" });

  const next = normalizeSettings(value);
  const invalid = validateSettings(next);
  if (invalid) return res.status(400).json({ error: invalid });

  const before = await getSettings();
  const { error } = await db
    .from("app_settings")
    .upsert({ key: SETTINGS_KEY, value: next, updated_at: new Date().toISOString() }, { onConflict: "key" });
  if (error) return res.status(500).json({ error: "บันทึกไม่สำเร็จ: " + error.message });

  const changed = Object.keys(next).filter((k) => JSON.stringify((before as any)[k]) !== JSON.stringify((next as any)[k]));
  logAudit({
    actor, actorName, actorRole, action: "SETTINGS_UPDATE", entityType: "settings", entityId: SETTINGS_KEY,
    detail: changed.length ? `แก้ไข: ${changed.join(", ")}` : "บันทึก (ไม่มีการเปลี่ยนแปลง)",
  });
  res.json({ success: true, settings: next });
});
