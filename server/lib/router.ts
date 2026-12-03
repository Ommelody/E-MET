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

export interface Req {
  method: string;
  path: string;
  body: any;
  query: Record<string, string>;
  params: Record<string, string>;
  headers: Headers;
  ip?: string;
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

        const req: Req = {
          method,
          path,
          params,
          query: Object.fromEntries(url.searchParams),
          headers: request.headers,
          ip: request.headers.get("CF-Connecting-IP") ?? undefined,
          body: await readBody(request),
        };
        const res = new Res();
        try {
          await runWithContext(ctx, () => route.handler(req, res));
        } catch (e: any) {
          console.error(`[api] ${method} ${path}:`, e);
          if (!res.sent) res.status(500).json({ error: e?.message || "Internal Server Error" });
        }
        if (!res.sent) res.status(500).json({ error: "No response" });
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
