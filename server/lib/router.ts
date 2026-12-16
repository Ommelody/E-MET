/**
 * Router ขนาดเล็กที่มี API หน้าตาเหมือน Express (Router().get/post/put/delete + req/res)
 * แต่ทำงานบน Web standard Request/Response จึงรันได้บน Cloudflare Pages Functions
 *
 * รองรับเฉพาะส่วนที่โมดูลใน server/modules ใช้จริง:
 *   req.body, req.query, req.params, req.headers, req.ip
 *   res.status(), res.json(), res.send(), res.setHeader()
 */
import { Buffer } from "node:buffer";
import { runWithContext, type BackgroundContext } from "./background";
import { authenticate, runAsUser, signSession, sessionCookie, type SessionUser, type Role } from "./session";
import { runInEnv, parseEnv, ENV_HEADER, type DbEnv } from "./dbEnv";
import { prepareEnv } from "./connections";

export interface Req {
  method: string;
  path: string;
  body: any;
  query: Record<string, string>;
  params: Record<string, string>;
  headers: Headers;
  ip?: string;
  /** ผู้ใช้ที่เข้าสู่ระบบ (ยืนยันจาก cookie ฝั่งเซิร์ฟเวอร์) — มีค่าเสมอในเส้นทางที่ไม่ใช่สาธารณะ */
  user: SessionUser;
  /** true ถ้าเรียกผ่าน https (ใช้ตั้ง cookie แบบ Secure) */
  secure: boolean;
  /** โหมดฐานข้อมูลของ request นี้ (production / demo) */
  env: DbEnv;
}

/** ตรวจสิทธิ์ตามบทบาท — ไม่ผ่านจะตอบ 403 แล้วคืน false */
export function requireRole(req: Req, res: Res, roles: Role[], message?: string): boolean {
  if (req.user && roles.includes(req.user.role)) return true;
  res.status(403).json({ error: message || (roles.length === 1 && roles[0] === "Admin" ? "เฉพาะผู้ดูแลระบบ (Admin) เท่านั้น" : "คุณไม่มีสิทธิ์ใช้งานส่วนนี้") });
  return false;
}

type Body = string | Uint8Array | ArrayBuffer | null;

export class Res {
  statusCode = 200;
  headers = new Headers();
  body: Body = null;
  sent = false;

  status(code: number) {
    this.statusCode = code;
    return this;
  }
  setHeader(name: string, value: string) {
    this.headers.set(name, value);
    return this;
  }
  json(data: unknown) {
    if (!this.headers.has("Content-Type")) this.headers.set("Content-Type", "application/json; charset=utf-8");
    return this.end(JSON.stringify(data ?? null));
  }
  send(data: string | Uint8Array | ArrayBuffer | Buffer) {
    if (typeof data === "string") {
      if (!this.headers.has("Content-Type")) this.headers.set("Content-Type", "text/html; charset=utf-8");
      return this.end(data);
    }
    if (!this.headers.has("Content-Type")) this.headers.set("Content-Type", "application/octet-stream");
    return this.end(data instanceof ArrayBuffer ? data : new Uint8Array(data));
  }
  private end(body: Body) {
    this.body = body;
    this.sent = true;
    return this;
  }
  toResponse() {
    return new Response(this.body as BodyInit | null, { status: this.statusCode, headers: this.headers });
  }
}

type Handler = (req: Req, res: Res) => unknown | Promise<unknown>;
type Method = "GET" | "POST" | "PUT" | "DELETE" | "PATCH";

interface Route {
  method: Method;
  regex: RegExp;
  keys: string[];
  handler: Handler;
}

function compile(path: string) {
  const keys: string[] = [];
  const pattern = path
    .replace(/\/+$/, "")
    .split("/")
    .map((seg) => {
      if (seg.startsWith(":")) {
        keys.push(seg.slice(1));
        return "([^/]+)";
      }
      return seg.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    })
    .join("/");
  return { regex: new RegExp(`^${pattern}/?$`), keys };
}

export class MiniRouter {
  routes: Route[] = [];
  /** ถ้ากำหนด: ทุกเส้นทางใน router นี้ใช้ได้เฉพาะบทบาทเหล่านี้ */
  roles?: Role[];
  allow(...roles: Role[]) {
    this.roles = roles;
    return this;
  }
  private add(method: Method, path: string, handler: Handler) {
    const { regex, keys } = compile(path);
    this.routes.push({ method, regex, keys, handler });
    return this;
  }
  get(path: string, h: Handler) { return this.add("GET", path, h); }
  post(path: string, h: Handler) { return this.add("POST", path, h); }
  put(path: string, h: Handler) { return this.add("PUT", path, h); }
  delete(path: string, h: Handler) { return this.add("DELETE", path, h); }
  patch(path: string, h: Handler) { return this.add("PATCH", path, h); }
}

/** factory แบบเดียวกับ express.Router() */
export function Router() {
  return new MiniRouter();
}

/** รวม router หลายตัวตาม prefix (เหมือน app.use("/api/xxx", router)) */
export class App {
  private mounts: { prefix: string; router: MiniRouter }[] = [];
  /** เส้นทางที่เรียกได้โดยไม่ต้องเข้าสู่ระบบ เช่น "POST /api/auth/login" */
  private publicRoutes = new Set<string>();

  public(...routes: string[]) {
    routes.forEach((r) => this.publicRoutes.add(r));
    return this;
  }

  use(prefix: string, router: MiniRouter) {
    this.mounts.push({ prefix: prefix.replace(/\/+$/, ""), router });
    return this;
  }

  async handle(request: Request, ctx?: BackgroundContext): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname;
    const method = request.method.toUpperCase();

    for (const { prefix, router } of this.mounts) {
      if (path !== prefix && !path.startsWith(prefix + "/")) continue;
      const sub = path.slice(prefix.length) || "/";
      for (const route of router.routes) {
        if (route.method !== method) continue;
        const m = sub.match(route.regex);
        if (!m) continue;

        const params: Record<string, string> = {};
        route.keys.forEach((k, i) => (params[k] = decodeURIComponent(m[i + 1])));

        const ip = request.headers.get("CF-Connecting-IP") ?? undefined;
        const secure = url.protocol === "https:";
        const isPublic = this.publicRoutes.has(`${method} ${path.replace(/\/+$/, "")}`);

        // ── ยืนยันตัวตนจาก cookie (ทุกเส้นทาง ยกเว้นที่ประกาศเป็นสาธารณะ) ──
        let user: SessionUser | null = null;
        let renew = false;
        // เส้นทางสาธารณะ: โหมดจาก header ของหน้าล็อกอิน / เส้นทางอื่น: โหมดจาก session ที่ลงลายมือชื่อไว้เท่านั้น
        let env: DbEnv = parseEnv(request.headers.get(ENV_HEADER));
        if (isPublic) {
          try {
            await prepareEnv(env);
          } catch (e: any) {
            console.error(`[api] env ${method} ${path}:`, e);
          }
        } else {
          try {
            const auth = await authenticate(request.headers);
            if (!auth.ok) return Response.json({ error: auth.error, auth: false }, { status: auth.status });
            user = auth.user;
            renew = auth.renew;
            env = auth.env;
          } catch (e: any) {
            console.error(`[api] auth ${method} ${path}:`, e);
            return Response.json({ error: "ตรวจสอบการเข้าสู่ระบบไม่สำเร็จ: " + (e?.message || e) }, { status: 500 });
          }
        }

        if (user && router.roles && !router.roles.includes(user.role)) {
          return Response.json({ error: "คุณไม่มีสิทธิ์ใช้งานส่วนนี้" }, { status: 403 });
        }

        const req: Req = {
          method,
          path,
          params,
          query: Object.fromEntries(url.searchParams),
          headers: request.headers,
          ip,
          body: await readBody(request),
          user: user as SessionUser,
          secure,
          env,
        };
        const res = new Res();
        try {
          await runInEnv(env, () => runWithContext(ctx, () => runAsUser(user, ip, () => route.handler(req, res))));
        } catch (e: any) {
          console.error(`[api] ${method} ${path}:`, e);
          if (!res.sent) res.status(500).json({ error: e?.message || "Internal Server Error" });
        }
        if (!res.sent) res.status(500).json({ error: "No response" });
        // ต่ออายุ session ให้ผู้ที่ใช้งานต่อเนื่อง
        if (renew && user && !res.headers.has("Set-Cookie")) {
          res.headers.append("Set-Cookie", sessionCookie(await signSession(user.username, env), secure));
        }
        return res.toResponse();
      }
    }
    return Response.json({ error: "Not found" }, { status: 404 });
  }
}

async function readBody(request: Request) {
  if (request.method === "GET" || request.method === "HEAD") return {};
  const type = request.headers.get("Content-Type") || "";
  if (!type.includes("application/json")) return {};
  try {
    return (await request.json()) ?? {};
  } catch {
    return {};
  }
}
