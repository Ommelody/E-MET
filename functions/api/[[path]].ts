/**
 * Cloudflare Pages Function — รับทุก request ที่ขึ้นต้นด้วย /api/*
 * แล้วส่งต่อให้ router ของ backend (server/app.ts)
 * หน้าเว็บ (React) ถูกเสิร์ฟจากโฟลเดอร์ dist โดย Cloudflare Pages เอง
 */
import { app } from "../../server/app";
import { setEnv } from "../../server/config";

interface Env {
  SUPABASE_URL: string;
  SUPABASE_SERVICE_KEY: string;
}

interface PagesContext {
  request: Request;
  env: Env;
  waitUntil(promise: Promise<unknown>): void;
}

export const onRequest = (context: PagesContext) => {
  setEnv(context.env as unknown as Record<string, unknown>);
  return app.handle(context.request, { waitUntil: (p) => context.waitUntil(p) });
};
