import { App } from "./lib/router";
import { authRouter } from "./modules/auth";
import { inventoryRouter } from "./modules/inventory";
import { requisitionsRouter } from "./modules/requisitions";
import { goodsReceiptRouter } from "./modules/goodsReceipt";
import { dashboardRouter } from "./modules/dashboard";
import { reportsRouter } from "./modules/reports";
import { adminRouter } from "./modules/admin";
import { documentsRouter } from "./modules/documents";
import { announcementsRouter } from "./modules/announcements";
import { movementRouter } from "./modules/movement";
import { purchasingRouter } from "./modules/purchasing";
import { purchaseRequestsRouter } from "./modules/purchaseRequests";
import { auditRouter } from "./modules/audit";
import { chatRouter } from "./modules/chat";
import { stockCountRouter } from "./modules/stockCount";
import { sapStockRouter } from "./modules/sapStock";
import { sapReceiptsRouter } from "./modules/sapReceipts";
import { sapItemsRouter } from "./modules/sapItems";
import { sapIssuesRouter } from "./modules/sapIssues";
import { sapPurchasesRouter } from "./modules/sapPurchases";
import { badgesRouter } from "./modules/badges";
import { stockAdjustRouter } from "./modules/stockAdjust";
import { settingsRouter } from "./modules/settings";
import { manualRouter } from "./modules/manual";
import { connectionsRouter } from "./modules/connections";
import { Router } from "./lib/router";
import { envStatus } from "./config";
import { db } from "./supabase";

// /api/health — ตรวจว่าตั้งค่า env ครบและต่อฐานข้อมูลได้ (ใช้ตรวจหลังติดตั้งระบบใหม่)
const healthRouter = Router().get("/", async (_req, res) => {
  const env = envStatus();
  let database: string;
  try {
    const { error } = await db.from("users").select("username").limit(1);
    database = error ? `error: ${error.message || error.code || "unknown"}` : "ok";
  } catch (e: any) {
    database = `error: ${e?.message || e}`;
  }
  res.json({ ok: database === "ok", env, database });
});

// ── API routes (ทุกเส้นทางอยู่ใต้ /api) ─────────────────────────
export const app = new App()
  // เส้นทางที่ใช้ได้โดยไม่ต้องเข้าสู่ระบบ — นอกนั้นต้องมี session ที่ถูกต้องทั้งหมด
  .public(
    "GET /api/health",
    "POST /api/auth/login",
    "POST /api/auth/register",
    "POST /api/auth/logout",
    "GET /api/auth/departments",
    "GET /api/auth/environments",
    // โปรแกรมตัวกลาง SAP — ไม่มี session แต่ตรวจรหัสเชื่อมต่อเองทุกครั้ง (ดู modules/sapStock.ts)
    "GET /api/sap-stock/config",
    "POST /api/sap-stock/status",
    "GET /api/sap-stock/codes",
    "POST /api/sap-stock/sync",
    "POST /api/sap-receipts/sync",
    "POST /api/sap-items/sync",
    "POST /api/sap-issues/claim",
    "POST /api/sap-issues/result",
    "POST /api/sap-issues/status",
    "POST /api/sap-purchases/claim",
    "POST /api/sap-purchases/result",
    "POST /api/sap-purchases/status",
  )
  .use("/api/health", healthRouter)
  .use("/api/auth", authRouter)
  .use("/api/inventory", inventoryRouter)
  .use("/api/requisitions", requisitionsRouter)
  .use("/api/goods-receipt", goodsReceiptRouter)
  .use("/api/dashboard", dashboardRouter)
  .use("/api/reports", reportsRouter)
  .use("/api/admin", adminRouter)
  .use("/api/documents", documentsRouter)
  .use("/api/announcements", announcementsRouter)
  .use("/api/movement", movementRouter)
  .use("/api/purchasing", purchasingRouter)
  .use("/api/purchase-requests", purchaseRequestsRouter)
  .use("/api/audit", auditRouter)
  .use("/api/stock-count", stockCountRouter)
  .use("/api/stock-adjust", stockAdjustRouter)
  .use("/api/sap-stock", sapStockRouter)
  .use("/api/sap-receipts", sapReceiptsRouter)
  .use("/api/sap-items", sapItemsRouter)
  .use("/api/sap-issues", sapIssuesRouter)
  .use("/api/sap-purchases", sapPurchasesRouter)
  .use("/api/badges", badgesRouter)
  .use("/api/settings", settingsRouter)
  .use("/api/manual", manualRouter)
  .use("/api/connections", connectionsRouter)
  .use("/api/chat", chatRouter);
