/**
 * Cloudflare Worker (Workers + Static Assets)
 * - /api/*  → backend router (server/app.ts)
 * - อื่น ๆ   → ไฟล์หน้าเว็บใน dist/ (เสิร์ฟโดย Cloudflare เอง, SPA fallback ตาม wrangler.toml)
 */
import { app } from "../server/app";
import { setEnv } from "../server/config";

interface Env {
  SUPABASE_URL: string;
  SUPABASE_SERVICE_KEY: string;
  ASSETS: { fetch(request: Request): Promise<Response> };
}

interface ExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (pathname === "/api" || pathname.startsWith("/api/")) {
      setEnv(env as unknown as Record<string, unknown>);
      return app.handle(request, { waitUntil: (p) => ctx.waitUntil(p) });
    }
    return env.ASSETS.fetch(request);
  },
};
