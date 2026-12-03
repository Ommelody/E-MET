import { AsyncLocalStorage } from "node:async_hooks";

/**
 * งานเบื้องหลัง (เช่น บันทึก audit log, อัปเกรดรหัสผ่าน) ที่ไม่ได้ await ก่อนตอบกลับ
 * บน Cloudflare ต้องส่งให้ ctx.waitUntil() ไม่อย่างนั้นอาจถูกยกเลิกหลังส่ง response แล้ว
 */
export interface BackgroundContext {
  waitUntil(promise: Promise<unknown>): void;
}

const storage = new AsyncLocalStorage<BackgroundContext | undefined>();

export function runWithContext<T>(ctx: BackgroundContext | undefined, fn: () => T): T {
  return storage.run(ctx, fn);
}

/** ให้ promise ทำงานต่อจนเสร็จแม้ส่ง response ไปแล้ว */
export function background<T>(promise: Promise<T>): Promise<T> {
  const ctx = storage.getStore();
  if (ctx) ctx.waitUntil(promise.catch(() => {}));
  return promise;
}
