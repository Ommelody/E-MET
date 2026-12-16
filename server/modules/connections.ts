/**
 * /api/connections — เมนู "การเชื่อมต่อระบบ"
 * ใช้ได้เฉพาะ Admin ที่เข้าสู่ระบบในโหมด Production (Admin ของฐาน Demo เข้าไม่ได้ เพราะมีค่าลับของระบบจริง)
 */
import { Router, type Req, type Res } from "../lib/router";
import { readOptional, envStatus, config, DEFAULT_DEMO_SUPABASE_URL } from "../config";
import { DEFAULT_BUCKETS } from "../lib/storage";
import { forgetUser } from "../lib/session";
import { clientFor } from "../supabase";
import { logAudit } from "../lib/audit";
import {
  productionTarget, sameProject,
  getConnections, saveConnections, mergeConnections, maskedConnections, demoInfo, maskSecret,
  type Connections, type ExternalConn,
} from "../lib/connections";
import type { DbEnv } from "../lib/dbEnv";

export const connectionsRouter = Router().allow("Admin");

function productionOnly(req: Req, res: Res) {
  if (req.env === "production") return true;
  res.status(403).json({ error: "ตั้งค่าการเชื่อมต่อได้เฉพาะเมื่อเข้าสู่ระบบในโหมด Production" });
  return false;
}

const CF_API = "https://api.cloudflare.com/client/v4";
const TABLES = ["users", "departments", "inventory", "requisitions", "requisition_items", "transaction_logs", "app_settings", "audit_logs"];

/** สถานะที่ระบบใช้อยู่จริงตอนนี้ (อ่านจาก Cloudflare Secrets / ตัวแปรแวดล้อม) */
async function runtimeStatus() {
  const env = envStatus();
  let cloudflareUrl = "";
  try {
    cloudflareUrl = config.supabaseUrl;
  } catch {
    /* ยังไม่ได้ตั้งค่า */
  }
  const demo = await demoInfo();
  const prod = productionTarget(await getConnections());
  return {
    production: {
      supabaseUrl: prod.url,
      source: prod.source,
      serviceKey: maskSecret(prod.key),
      cloudflareUrl,
      urlSource: env.SUPABASE_URL,
      cloudflareKey: maskSecret(readOptional("SUPABASE_SERVICE_KEY") ?? ""),
      sessionSecret: !!readOptional("SESSION_SECRET"),
    },
    demo: {
      available: demo.available,
      source: demo.source,
      supabaseUrl: demo.url ?? "",
      envOverride: !!readOptional("DEMO_SUPABASE_SERVICE_KEY"),
      defaultUrl: DEFAULT_DEMO_SUPABASE_URL,
    },
  };
}

// GET — ค่าที่บันทึกไว้ (ปิดบังค่าลับ) + สถานะที่ใช้งานจริง
connectionsRouter.get("/", async (req, res) => {
  if (!productionOnly(req, res)) return;
  const c = await getConnections(true);
  res.json({ connections: maskedConnections(c), runtime: await runtimeStatus() });
});

// PUT — บันทึก
connectionsRouter.put("/", async (req, res) => {
  if (!productionOnly(req, res)) return;
  const before = await getConnections(true);
  const next = mergeConnections(before, req.body?.value ?? {});

  if (next.demo.supabaseUrl && !/^https?:\/\/[^\s/]+/.test(next.demo.supabaseUrl))
    return res.status(400).json({ error: "Supabase URL ของ Demo ต้องขึ้นต้นด้วย https://" });
  // ── ฐาน Production ──
  const p = next.production;
  if (p.supabaseUrl && !/^https?:\/\/[^\s/]+/.test(p.supabaseUrl))
    return res.status(400).json({ error: "Supabase URL ของ Production ต้องขึ้นต้นด้วย https://" });
  if (!!p.supabaseUrl !== !!p.serviceKey)
    return res.status(400).json({ error: "ฐาน Production: กรอก Supabase URL และ Service Role Key ให้ครบทั้งคู่ (หรือเว้นว่างทั้งคู่เพื่อใช้ค่าใน Cloudflare)" });
  const prodChanged = JSON.stringify(p) !== JSON.stringify(before.production);
  if (prodChanged && p.supabaseUrl) {
    // ทดสอบฐานใหม่ก่อนบันทึก: ต้องมีตาราง users และมีบัญชี Admin ที่ใช้งานได้ ไม่เช่นนั้นจะไม่มีใครเข้าระบบมาแก้ได้
    const { data, error } = await clientFor(p.supabaseUrl, p.serviceKey)
      .from("users").select("username").eq("role", "Admin").eq("status", "active").limit(1);
    if (error)
      return res.status(400).json({ error: "เชื่อมต่อฐาน Production ใหม่ไม่สำเร็จ (ยังไม่ได้บันทึก): " + (error.message || error.code) + " — รัน 01-schema.sql และ 02-initial-data.sql ในฐานใหม่ก่อน" });
    if (!data?.length)
      return res.status(400).json({ error: "ฐาน Production ใหม่ยังไม่มีบัญชี Admin ที่ใช้งานได้ (ยังไม่ได้บันทึก) — รัน 02-initial-data.sql ก่อน" });
  }
  const prodUrl = productionTarget(next).url;

  // ── ฐาน Demo ──
  const envOverride = !!readOptional("DEMO_SUPABASE_SERVICE_KEY");
  const demoUrl = next.demo.supabaseUrl || DEFAULT_DEMO_SUPABASE_URL;
  const demoKeyFromCloudflare = sameProject(demoUrl, config.supabaseUrl);
  if (next.demo.enabled && !next.demo.serviceKey && !envOverride && !demoKeyFromCloudflare)
    return res.status(400).json({ error: "เปิดโหมด Demo ต้องกรอก Service Role Key ของฐาน Demo" });
  if (next.demo.enabled && !envOverride && sameProject(demoUrl, prodUrl))
    return res.status(400).json({
      error: `ฐานข้อมูล Demo (${demoUrl}) เป็นโปรเจกต์เดียวกับ Production — ตั้งฐาน Production เป็นโปรเจกต์ใหม่ก่อน แล้วจึงเปิดโหมด Demo`,
    });
  for (const env of ["production", "demo"] as DbEnv[]) {
    const st = next.storage[env];
    if (st.mode === "custom" && (!/^https?:\/\//.test(st.supabaseUrl) || !st.serviceKey))
      return res.status(400).json({ error: `ที่เก็บไฟล์ (${env}): เลือก "Supabase โปรเจกต์อื่น" ต้องกรอก URL และ Service Role Key` });
  }
  for (const env of ["production", "demo"] as DbEnv[]) {
    const bad = next.external[env].find((x) => !x.name || (x.url && !/^https?:\/\//.test(x.url)));
    if (bad) return res.status(400).json({ error: `การเชื่อมต่อภายนอก (${env}): ต้องมีชื่อ และ URL ต้องขึ้นต้นด้วย http:// หรือ https://` });
  }

  await saveConnections(next);
  if (prodChanged) forgetUser(); // ผู้ใช้ทุกคนอ่านจากฐานใหม่ทันที
  const changed = (["productionLabel", "production", "defaultEnv", "demo", "cloudflare", "external", "storage"] as (keyof Connections)[]).filter(
    (k) => JSON.stringify(before[k]) !== JSON.stringify(next[k]),
  );
  logAudit({
    action: "CONNECTIONS_UPDATE", entityType: "settings", entityId: "connections",
    detail: changed.length ? `แก้ไขการเชื่อมต่อ: ${changed.join(", ")}` : "บันทึก (ไม่มีการเปลี่ยนแปลง)",
  });
  res.json({ success: true, connections: maskedConnections(next), runtime: await runtimeStatus() });
});

// POST /test-supabase — ทดสอบเชื่อมต่อฐานข้อมูล { env, url?, serviceKey? } (ไม่กรอก = ใช้ค่าที่ระบบใช้อยู่/บันทึกไว้)
connectionsRouter.post("/test-supabase", async (req, res) => {
  if (!productionOnly(req, res)) return;
  const env: DbEnv = req.body?.env === "demo" ? "demo" : "production";
  let url = String(req.body?.url ?? "").trim().replace(/\/+$/, "");
  let key = String(req.body?.serviceKey ?? "").trim();
  if (!url || !key) {
    if (env === "production") {
      const prod = productionTarget(await getConnections(true));
      url ||= prod.url;
      key ||= prod.key;
    } else {
      const saved = await getConnections(true);
      const d = await demoInfo();
      url ||= saved.demo.supabaseUrl || d.url || DEFAULT_DEMO_SUPABASE_URL;
      key ||= saved.demo.serviceKey || d.key || (sameProject(url, config.supabaseUrl) ? config.supabaseServiceKey : "");
    }
  }
  if (!url || !key) return res.status(400).json({ error: "ยังไม่มี URL หรือ Service Role Key ให้ทดสอบ" });
  if (!/^https?:\/\//.test(url)) return res.status(400).json({ error: "URL ต้องขึ้นต้นด้วย https://" });

  const started = Date.now();
  const client = clientFor(url, key);
  const tables = await Promise.all(
    TABLES.map(async (t) => {
      const { error, count } = await client.from(t).select("*", { count: "exact", head: true });
      return { table: t, ok: !error, count: error ? null : count ?? 0, error: error ? error.message || error.code || "error" : undefined };
    }),
  );
  const ok = tables.every((t) => t.ok);
  res.json({ ok, ms: Date.now() - started, url, tables, sameAsProduction:
      env === "demo" &&
      // เทียบกับ URL Production ที่กรอกไว้ในหน้า (ยังไม่บันทึก) ถ้ามี ไม่เช่นนั้นใช้ค่าที่ใช้อยู่
      sameProject(url, String(req.body?.productionUrl || "").trim() || productionTarget(await getConnections()).url),
  });
});

// POST /test-storage — ตรวจบัคเก็ตที่เก็บไฟล์ { env, mode, supabaseUrl?, serviceKey?, docsBucket, imagesBucket }
connectionsRouter.post("/test-storage", async (req, res) => {
  if (!productionOnly(req, res)) return;
  const env: DbEnv = req.body?.env === "demo" ? "demo" : "production";
  const saved = (await getConnections(true)).storage[env];
  const b = req.body ?? {};
  let url = "";
  let key = "";
  if ((b.mode ?? saved.mode) === "custom") {
    url = String(b.supabaseUrl || saved.supabaseUrl || "").trim().replace(/\/+$/, "");
    key = String(b.serviceKey || saved.serviceKey || "").trim();
  } else if (env === "production") {
    const prod = productionTarget(await getConnections(true));
    url = prod.url;
    key = prod.key;
  } else {
    const d = await demoInfo();
    const c = await getConnections(true);
    url = d.url || c.demo.supabaseUrl || DEFAULT_DEMO_SUPABASE_URL;
    key = d.key || c.demo.serviceKey;
  }
  if (!url || !key) return res.status(400).json({ error: "ยังไม่มี URL หรือ Service Role Key ของที่เก็บไฟล์ให้ทดสอบ" });
  const storage = clientFor(url, key).storage;
  const names = { docs: String(b.docsBucket || saved.docsBucket || DEFAULT_BUCKETS.docs), images: String(b.imagesBucket || saved.imagesBucket || DEFAULT_BUCKETS.images) };
  const buckets = await Promise.all(
    (Object.entries(names) as [string, string][]).map(async ([kind, name]) => {
      const { data, error } = await storage.getBucket(name);
      return { kind, name, ok: !error && !!data, public: data?.public ?? null, error: error ? error.message : undefined };
    }),
  );
  res.json({ ok: buckets.every((x) => x.ok), url, buckets });
});

// ── Cloudflare ───────────────────────────────────────────────
async function cf(token: string, path: string, init: RequestInit = {}) {
  const r = await fetch(CF_API + path, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", ...(init.headers ?? {}) },
  });
  const data: any = await r.json().catch(() => ({}));
  if (!r.ok || data?.success === false) {
    const msg = data?.errors?.map((e: any) => `${e.code}: ${e.message}`).join("; ") || `HTTP ${r.status}`;
    throw new Error(msg);
  }
  return data?.result;
}

async function cfTarget(body: any) {
  const saved = (await getConnections(true)).cloudflare;
  const accountId = String(body?.accountId || saved.accountId || "").trim();
  const projectName = String(body?.projectName || saved.projectName || "").trim();
  const apiToken = String(body?.apiToken || saved.apiToken || "").trim();
  if (!accountId || !projectName || !apiToken) throw new Error("กรอก Account ID, ชื่อโปรเจกต์ และ API Token ของ Cloudflare ให้ครบก่อน");
  const base = `/accounts/${encodeURIComponent(accountId)}/pages/projects/${encodeURIComponent(projectName)}`;
  return { accountId, projectName, apiToken, base };
}

// POST /test-cloudflare — ตรวจ token + โปรเจกต์ Pages
connectionsRouter.post("/test-cloudflare", async (req, res) => {
  if (!productionOnly(req, res)) return;
  try {
    const t = await cfTarget(req.body);
    const project = await cf(t.apiToken, t.base);
    const vars = Object.keys(project?.deployment_configs?.production?.env_vars ?? {});
    const latest = project?.latest_deployment ?? project?.canonical_deployment;
    res.json({
      ok: true,
      project: project?.name,
      subdomain: project?.subdomain,
      domains: project?.domains ?? [],
      productionBranch: project?.production_branch,
      productionVars: vars,
      latestDeployment: latest
        ? { id: latest.id, url: latest.url, createdOn: latest.created_on, status: latest.latest_stage?.status, stage: latest.latest_stage?.name }
        : null,
    });
  } catch (e: any) {
    res.status(400).json({ ok: false, error: "เชื่อมต่อ Cloudflare ไม่สำเร็จ: " + e.message });
  }
});

const SECRET_NAMES = ["SUPABASE_URL", "SUPABASE_SERVICE_KEY", "SESSION_SECRET", "DEMO_SUPABASE_URL", "DEMO_SUPABASE_SERVICE_KEY"] as const;

// POST /cloudflare/apply — ตั้ง Secrets ในโปรเจกต์ Pages แล้ว (ถ้าเลือก) deploy ใหม่ให้ค่ามีผล
// body: { secrets: { SUPABASE_URL?, ... }, environments: ["production","preview"], redeploy: boolean }
connectionsRouter.post("/cloudflare/apply", async (req, res) => {
  if (!productionOnly(req, res)) return;
  try {
    const t = await cfTarget(req.body);
    const input = req.body?.secrets ?? {};
    const vars: Record<string, { type: "secret_text"; value: string }> = {};
    for (const name of SECRET_NAMES) {
      const v = typeof input[name] === "string" ? input[name].trim() : "";
      if (v) vars[name] = { type: "secret_text", value: v };
    }
    if (vars.SUPABASE_URL && !/^https?:\/\//.test(vars.SUPABASE_URL.value))
      return res.status(400).json({ error: "SUPABASE_URL ต้องขึ้นต้นด้วย https://" });
    const names = Object.keys(vars);
    const envs: string[] = (Array.isArray(req.body?.environments) ? req.body.environments : ["production"]).filter((e: string) =>
      ["production", "preview"].includes(e),
    );
    if (!names.length && !req.body?.redeploy) return res.status(400).json({ error: "ไม่มีค่าที่จะส่งไป Cloudflare" });

    // ทดสอบค่า Supabase ใหม่ก่อน ป้องกันระบบล่มเพราะกรอกผิด
    if (vars.SUPABASE_URL || vars.SUPABASE_SERVICE_KEY) {
      const url = vars.SUPABASE_URL?.value || config.supabaseUrl;
      const key = vars.SUPABASE_SERVICE_KEY?.value || config.supabaseServiceKey;
      const { error } = await clientFor(url, key).from("users").select("username", { head: true, count: "exact" });
      if (error) return res.status(400).json({ error: "ทดสอบฐานข้อมูลใหม่ไม่ผ่าน (ยังไม่ได้ส่งค่าไป Cloudflare): " + (error.message || error.code) });
    }

    if (names.length && envs.length) {
      const deployment_configs: Record<string, any> = {};
      for (const e of envs) deployment_configs[e] = { env_vars: vars };
      await cf(t.apiToken, t.base, { method: "PATCH", body: JSON.stringify({ deployment_configs }) });
    }

    let deployment: any = null;
    if (req.body?.redeploy) {
      // deploy ซ้ำจาก production deployment ล่าสุด (ใช้โค้ดเดิม + ค่าใหม่)
      const list = await cf(t.apiToken, `${t.base}/deployments?env=production&per_page=1`);
      const latest = Array.isArray(list) ? list[0] : null;
      if (!latest) throw new Error("ไม่พบ production deployment เดิมให้ deploy ซ้ำ — ให้ push โค้ดเข้า branch หลักแทน");
      const r = await cf(t.apiToken, `${t.base}/deployments/${latest.id}/retry`, { method: "POST" });
      deployment = { id: r?.id, url: r?.url };
    }

    logAudit({
      action: "CLOUDFLARE_APPLY", entityType: "settings", entityId: t.projectName,
      detail: `ตั้งค่า Cloudflare (${envs.join(", ") || "-"}): ${names.join(", ") || "-"}${deployment ? " + deploy ใหม่" : ""}`,
    });
    res.json({ success: true, updated: names, environments: envs, deployment });
  } catch (e: any) {
    res.status(400).json({ error: "ตั้งค่า Cloudflare ไม่สำเร็จ: " + e.message });
  }
});

// ── การเชื่อมต่อภายนอก ──────────────────────────────────────────
async function testExternal(x: ExternalConn) {
  const started = Date.now();
  const text = `ทดสอบการเชื่อมต่อจาก THAMC e-Material (${x.name}) ${new Date().toISOString()}`;
  let r: Response;
  if (x.type === "line") {
    if (!x.token || !x.target) throw new Error("LINE ต้องมี Channel access token และ ID ผู้รับ (user/group)");
    r = await fetch(x.url || "https://api.line.me/v2/bot/message/push", {
      method: "POST",
      headers: { Authorization: `Bearer ${x.token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ to: x.target, messages: [{ type: "text", text }] }),
    });
  } else if (x.type === "webhook") {
    if (!x.url) throw new Error("ยังไม่ได้กรอก URL");
    r = await fetch(x.url, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(x.token ? { Authorization: `Bearer ${x.token}` } : {}) },
      body: JSON.stringify({ event: "test", source: "e-material", text }),
    });
  } else {
    if (!x.url) throw new Error("ยังไม่ได้กรอก URL");
    r = await fetch(x.url, { headers: x.token ? { Authorization: `Bearer ${x.token}` } : {} });
  }
  const body = (await r.text().catch(() => "")).slice(0, 300);
  return { ok: r.ok, status: r.status, ms: Date.now() - started, body };
}

// POST /test-external — { env, id } ทดสอบรายการที่บันทึกแล้ว
connectionsRouter.post("/test-external", async (req, res) => {
  if (!productionOnly(req, res)) return;
  const env: DbEnv = req.body?.env === "demo" ? "demo" : "production";
  const x = (await getConnections(true)).external[env].find((e) => e.id === req.body?.id);
  if (!x) return res.status(404).json({ error: "ไม่พบรายการ — กดบันทึกก่อนแล้วจึงทดสอบ" });
  try {
    res.json(await testExternal(x));
  } catch (e: any) {
    res.status(400).json({ ok: false, error: e.message });
  }
});
