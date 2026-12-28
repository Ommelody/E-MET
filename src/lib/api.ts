import type { RegisterPayload, User } from "../types";

export type DbEnv = "production" | "demo";
const ENV_KEY = "emet_env";
/** โหมดฐานข้อมูลที่เลือกในหน้าเข้าสู่ระบบ (หลังเข้าสู่ระบบแล้ว เซิร์ฟเวอร์ใช้โหมดจาก session เท่านั้น) */
let defaultEnv: DbEnv = "production";
const storedEnv = (): DbEnv | null => {
  try { const v = localStorage.getItem(ENV_KEY); return v === "demo" || v === "production" ? v : null; } catch { return null; }
};
export const getDbEnv = (): DbEnv => storedEnv() ?? defaultEnv;
export const setDbEnv = (env: DbEnv) => {
  try { localStorage.setItem(ENV_KEY, env); } catch { /* ignore */ }
};
/** โหมดเริ่มต้นจากผู้ดูแลระบบ — ใช้เมื่อผู้ใช้ยังไม่เคยเลือกเอง */
export const setDefaultDbEnv = (env: DbEnv) => { defaultEnv = env; };
export const clearDbEnv = () => {
  try { localStorage.removeItem(ENV_KEY); } catch { /* ignore */ }
};

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const res = await fetch(`/api${path}`, {
    headers: { "Content-Type": "application/json", "X-Emet-Env": getDbEnv() },
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  // ยังไม่ได้เข้าสู่ระบบ / session หมดอายุ / บัญชีถูกปิด → ให้แอปออกจากระบบ
  if (res.status === 401 && (data as any)?.auth === false) {
    window.dispatchEvent(new CustomEvent("emet:unauthorized", { detail: (data as any).error }));
  }
  if (!res.ok) {
    throw new Error((data && (data as any).error) || "เกิดข้อผิดพลาดในการเชื่อมต่อเซิร์ฟเวอร์");
  }
  return data as T;
}

const qs = (params: Record<string, any>) => {
  const clean: Record<string, string> = {};
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && v !== null && v !== "") clean[k] = String(v);
  });
  const s = new URLSearchParams(clean).toString();
  return s ? `?${s}` : "";
};

export const authApi = {
  environments: () => request<{ defaultEnv: DbEnv; environments: { id: DbEnv; label: string }[] }>("/auth/environments"),
  departments: () => request<string[]>("/auth/departments"),
  login: (username: string, password: string) =>
    request<User>("/auth/login", { method: "POST", body: JSON.stringify({ username, password }) }),
  register: (payload: RegisterPayload) =>
    request<{ success: boolean; pending?: boolean }>("/auth/register", { method: "POST", body: JSON.stringify(payload) }),
  me: () => request<User>("/auth/me"),
  switchEnv: (env: DbEnv, password?: string) =>
    request<User>("/auth/switch-env", { method: "POST", body: JSON.stringify({ env, password }) }),
  logout: () => request<{ success: boolean }>("/auth/logout", { method: "POST" }),
  updateProfile: (payload: Partial<User> & { password?: string }) =>
    request<{ success: boolean }>("/auth/profile", { method: "PUT", body: JSON.stringify(payload) }),
};

export const inventoryApi = {
  list: () => request<any[]>("/inventory"),
  search: (q: string) => request<any[]>(`/inventory/search${qs({ q })}`),
  get: (id: string) => request<any>(`/inventory/${id}`),
  create: (body: any) => request<any>("/inventory", { method: "POST", body: JSON.stringify(body) }),
  update: (id: string, body: any) => request<any>(`/inventory/${id}`, { method: "PUT", body: JSON.stringify(body) }),
  setActive: (id: string, active: boolean) => request<any>(`/inventory/${id}/active`, { method: "PUT", body: JSON.stringify({ active }) }),
  remove: (id: string) => request<any>(`/inventory/${id}`, { method: "DELETE" }),
  uploadImage: (id: string, base64: string, mimeType: string) =>
    request<any>(`/inventory/${id}/image`, { method: "POST", body: JSON.stringify({ base64, mimeType }) }),
  removeImage: (id: string) => request<any>(`/inventory/${id}/image`, { method: "DELETE" }),
};

export const requisitionApi = {
  create: (requisition: any, items: any[]) =>
    request<any>("/requisitions", { method: "POST", body: JSON.stringify({ requisition, items }) }),
  list: (filters: any, user: User) =>
    request<any[]>(`/requisitions${qs({ ...filters, username: user.username, role: user.role })}`),
  pending: (user: User) => request<any[]>(`/requisitions/pending${qs({ username: user.username, role: user.role })}`),
  details: (id: string) => request<any>(`/requisitions/${id}`),
  batchList: (filters: any, user: User) =>
    request<any[]>("/requisitions/batch/list", { method: "POST", body: JSON.stringify({ filters, user }) }),
  approve: (id: string, body: any) =>
    request<any>(`/requisitions/${id}/approve`, { method: "POST", body: JSON.stringify(body) }),
  batchApprove: (body: any) =>
    request<any>("/requisitions/batch/approve", { method: "POST", body: JSON.stringify(body) }),
  batchByItem: (body: any) =>
    request<any>("/requisitions/batch/by-item", { method: "POST", body: JSON.stringify(body) }),
  complete: (id: string, user: User) =>
    request<any>(`/requisitions/${id}/complete`, { method: "POST", body: JSON.stringify({ user }) }),
  export: (filters: any, user: User) =>
    request<any[]>(`/requisitions/export${qs({ ...filters, username: user.username, role: user.role })}`),
};

export const goodsReceiptApi = {
  submit: (body: any) => request<any>("/goods-receipt", { method: "POST", body: JSON.stringify(body) }),
};

export const dashboardApi = {
  summary: (user: User, fy?: number) => request<any>(`/dashboard${qs({ username: user.username, role: user.role, fy })}`),
};

export const reportsApi = {
  run: (type: string, filters: any) => request<any[]>(`/reports/${type}${qs(filters)}`),
  quick: (days = 30) => request<any>(`/reports/quick${qs({ days })}`),
  categories: () => request<string[]>("/reports/categories"),
  goodIssueSAP: (filters: any) => request<{ rows: any[]; excluded: number; waitingTxns: string[] }>(`/reports/goodIssueSAP${qs(filters)}`),
};

export const stockCountApi = {
  apply: (body: any) => request<any>("/stock-count/apply", { method: "POST", body: JSON.stringify(body) }),
};

/** 1 ครั้งของการปรับยอด (ปรับรายรายการ หรือปรับตามผลตรวจนับ) */
export interface StockAdjustment {
  id: string; timestamp: string; itemId: string | null; itemCode: string; itemName: string; unit: string;
  from: number; to: number; diff: number; value: number; reason: string; detail: string;
  referenceNo: string; username: string; by: string; source: string;
}
export const stockAdjustApi = {
  list: (filters: { startDate: string; endDate: string }) => request<{ rows: StockAdjustment[]; truncated: boolean }>(`/stock-adjust${qs(filters)}`),
  save: (body: { itemId: string; expectedQuantity: number; newQuantity: number; reason: string; detail: string; referenceNo: string; via: string }) =>
    request<{ success: boolean; id: string; quantity: number; diff: number }>("/stock-adjust", { method: "POST", body: JSON.stringify(body) }),
};

/** ยอดคงเหลือจาก SAP — แถว: [รหัส, ชื่อ, หน่วย, คงเหลือ, จองแล้ว, กำลังสั่งซื้อ] */
export type SapRow = [string, string, string, number, number, number];
export interface SapStock {
  snapshot: { company: string; companyName: string; warehouse: string; readAt: string; receivedAt: string; items: SapRow[] } | null;
  inventory: { id: number; code: string; name: string; unit: string | null; quantity: number; category: string | null }[];
}
export interface SapSettings {
  dbServer: string; sldServer: string; company: string; user: string; warehouse: string;
  sqlVersion: string; intervalMinutes: number;
}
export interface SapConnection {
  settings: SapSettings | null;
  connector: { hint: string; createdAt: string; createdBy: string } | null;
  status: { at: string; ok: boolean; command: string; message: string; version: string; sqlVersion: string; config: SapSettings } | null;
  stockReadAt: string | null;
  now: string;
  heartbeat: { at: string; version: string; autoAt: string | null } | null;
  test: { id: string; at: string; by: string; doneAt: string | null; pending: boolean } | null;
}
export const sapStockApi = {
  get: () => request<SapStock>("/sap-stock"),
  connection: () => request<SapConnection>("/sap-stock/settings"),
  saveSettings: (value: SapSettings) => request<{ success: boolean; settings: SapSettings }>("/sap-stock/settings", { method: "PUT", body: JSON.stringify(value) }),
  requestTest: () => request<{ success: boolean }>("/sap-stock/test", { method: "POST" }),
  createToken: () => request<{ token: string }>("/sap-stock/token", { method: "POST" }),
  revokeToken: () => request<{ success: boolean }>("/sap-stock/token", { method: "DELETE" }),
};

export interface SapReceiptSettings { enabled: boolean; startDate: string; auto: boolean; updatedAt: string; updatedBy: string }
/** 1 บรรทัดของใบรับสินค้าใน SAP — ช่องที่เป็น optional มีเฉพาะรายการที่ยังรอจัดการ */
export interface SapReceiptLine {
  id: number; docNum: number; docEntry: number; docDate: string; vendorName: string; vendorRef: string;
  itemCode: string; itemName: string; sapUnit: string; sapQuantity: number; returnedQuantity: number; canceled: boolean; net: number;
  status: "pending" | "received" | "skipped"; receivedQuantity: number; handledBy: string | null; handledAt: string | null; note: string;
  problem?: "noItem" | "unit" | "fraction" | null; factor?: number | null; change?: number;
  emetName?: string | null; emetUnit?: string; emetQuantity?: number | null;
}
export interface SapReceipts {
  settings: SapReceiptSettings | null;
  lastSync: { at: string; company: string; warehouse: string } | null;
  lines: SapReceiptLine[];
}
export const sapReceiptsApi = {
  get: () => request<SapReceipts>("/sap-receipts"),
  history: () => request<{ lines: SapReceiptLine[] }>("/sap-receipts?view=history"),
  saveSettings: (value: Pick<SapReceiptSettings, "enabled" | "startDate" | "auto">) => request<{ success: boolean }>("/sap-receipts/settings", { method: "PUT", body: JSON.stringify(value) }),
  setUnit: (id: number, factor: number, allItems: boolean) => request<{ success: boolean }>("/sap-receipts/unit", { method: "PUT", body: JSON.stringify({ id, factor, allItems }) }),
  confirm: (lines: { id: number; net: number; change: number }[]) =>
    request<{ received: number; insufficient: number; changed: number }>("/sap-receipts/confirm", { method: "POST", body: JSON.stringify({ lines }) }),
  skip: (id: number, note: string) => request<{ success: boolean }>("/sap-receipts/skip", { method: "POST", body: JSON.stringify({ id, note }) }),
  restore: (id: number) => request<{ success: boolean }>("/sap-receipts/restore", { method: "POST", body: JSON.stringify({ id }) }),
};

export interface SapIssueGroup { category: string; issueType: string; account: string }
export interface SapIssueSettings { enabled: boolean; company: string; startDate: string; seriesPrefix: string; groups: SapIssueGroup[] }
export interface SapIssueLine {
  code: string; name: string; category: string; unit: string; quantity: number; value: number;
  sapUnit: string | null; sapQuantity: number | null; sapOnHand: number | null; problem: "noItem" | "unit" | "fraction" | "group" | "dept" | null;
}
/** ใบเบิกที่รอส่ง — sig ส่งกลับตอนกดส่ง เพื่อยืนยันว่าข้อมูลยังเป็นชุดที่เห็นบนจอ */
export interface SapIssueWaiting {
  requisitionId: string; department: string; requestorName: string; sig: string;
  docs: { category: string; docDate: string; lines: SapIssueLine[]; txns: string[] }[];
}
/** 1 Goods Issue ใน SAP */
export interface SapIssueDoc {
  id: number; requisitionId: string; ref: string; category: string; company: string; docDate: string;
  status: "queued" | "sending" | "posted" | "failed"; error: string; sapDocNum: number | null; lineCount: number; department: string;
  requestedBy: string; requestedAt: string; finishedAt: string | null;
}
export interface SapIssues {
  settings: (SapIssueSettings & { updatedAt: string; updatedBy: string }) | null;
  connectorStatus: { at: string; error: string } | null;
  waiting: SapIssueWaiting[];
  docs: SapIssueDoc[];
}
export interface SapIssueHistory {
  docs: SapIssueDoc[];
  manual: { requisitionId: string; markedBy: string; markedAt: string; transactionIds: string[]; items: string[] }[];
}
const post = <T>(path: string, body: unknown) => request<T>(path, { method: "POST", body: JSON.stringify(body) });
export const sapIssuesApi = {
  get: () => request<SapIssues>("/sap-issues"),
  history: () => request<SapIssueHistory>("/sap-issues/history"),
  saveSettings: (value: SapIssueSettings) => request<{ success: boolean }>("/sap-issues/settings", { method: "PUT", body: JSON.stringify(value) }),
  setUnit: (value: { code: string; sapUnit: string; unit: string; factor: number; allItems: boolean }) => request<{ success: boolean }>("/sap-issues/unit", { method: "PUT", body: JSON.stringify(value) }),
  send: (requisitions: { id: string; sig: string }[]) => post<{ requisitions: number; docs: number; changed: number }>("/sap-issues/send", { requisitions }),
  retry: (id: number) => post<{ success: boolean }>("/sap-issues/retry", { id }),
  cancel: (id: number) => post<{ success: boolean }>("/sap-issues/cancel", { id }),
  mark: (transactionIds: string[], requisitionId = "") => post<{ marked: number }>("/sap-issues/mark", { transactionIds, requisitionId }),
  unmark: (transactionIds: string[], requisitionId: string) => post<{ success: boolean }>("/sap-issues/unmark", { transactionIds, requisitionId }),
};

/** พัสดุจาก SAP เทียบกับคลังพัสดุ — sig ส่งกลับตอนนำเข้า เพื่อยืนยันว่าข้อมูลยังเป็นชุดที่เห็นบนจอ */
export interface SapItemRow {
  code: string; status: "new" | "newInactive" | "changed" | "unit" | "same"; sig: string;
  sap: { name: string; category: string; unit: string; price: number; onHand: number; inactive: boolean };
  emet: { id: number; code: string; name: string; category: string; unit: string; quantity: number } | null;
  changes: ("name" | "category" | "unit")[];
}
export interface SapItems {
  auto: boolean; // นำเข้าพัสดุใหม่อัตโนมัติ
  snapshot: { company: string; warehouse: string; readAt: string } | null;
  groups: string[]; sapGroups: string[]; missingGroups: string[]; waitingGroups: string[];
  rows: SapItemRow[];
  notInSap: NonNullable<SapItemRow["emet"]>[];
}
export const sapItemsApi = {
  get: () => request<SapItems>("/sap-items"),
  apply: (rows: { code: string; sig: string }[]) =>
    request<{ added: number; updated: number; changed: number }>("/sap-items/apply", { method: "POST", body: JSON.stringify({ rows }) }),
  saveGroups: (groups: string[]) => request<{ success: boolean }>("/sap-items/groups", { method: "PUT", body: JSON.stringify({ groups }) }),
  saveAuto: (on: boolean) => request<{ success: boolean }>("/sap-items/auto", { method: "PUT", body: JSON.stringify({ on }) }),
};

export const movementApi = {
  search: (query: string) => request<any>(`/movement${qs({ query })}`),
};

export const purchasingApi = {
  reorder: (filters: any) => request<any>(`/purchasing/reorder${qs(filters)}`),
  saveSettings: (id: string, body: any) => request<any>(`/purchasing/settings/${id}`, { method: "PUT", body: JSON.stringify(body) }),
};

export type PurchaseRequestKind = "buy" | "hire" | "rent";
/** add = บวก VAT 7% เพิ่ม, included = ราคาที่กรอกรวม VAT แล้ว, none = ไม่มี VAT */
export type PurchaseRequestVat = "add" | "included" | "none";
interface PurchaseRequestHead {
  docDate: string; kind: PurchaseRequestKind; department: string; phone: string; budgetRef: string; note: string;
  vatMode: PurchaseRequestVat; committee: string[];
}
export interface PurchaseRequestInput extends PurchaseRequestHead {
  items: { itemId: string; monthlyUsage: number; quantity: number; unitPrice: number }[];
}
/** ใบเสนอความต้องการซื้อ 1 ใบ */
export interface PurchaseRequest extends PurchaseRequestHead {
  id: string; subtotal: number; vat: number; total: number;
  items: { itemId: string; code: string; name: string; unit: string; monthlyUsage: number; quantity: number; unitPrice: number; amount: number }[];
  status: "active" | "cancelled"; cancelReason: string; createdBy: string; createdByName: string; createdAt: string; updatedAt: string;
  /** การส่งเข้า SAP  null = ร่าง ยังไม่ส่ง */
  sap: {
    status: "queued" | "sending" | "posted" | "failed"; company: string; error: string; docNum: number | null;
    requestedBy: string; requestedAt: string; finishedAt: string | null;
  } | null;
}
/** ready = false: ฐานข้อมูลยังไม่ได้สร้างตาราง */
export interface PurchaseRequests { ready: boolean; rows: PurchaseRequest[]; truncated: boolean }
export const purchaseRequestApi = {
  list: () => request<PurchaseRequests>("/purchase-requests"),
  create: (body: PurchaseRequestInput) => post<PurchaseRequest>("/purchase-requests", body),
  update: (id: string, updatedAt: string, body: PurchaseRequestInput) =>
    request<PurchaseRequest>("/purchase-requests", { method: "PUT", body: JSON.stringify({ ...body, id, updatedAt }) }),
  cancel: (id: string, updatedAt: string, reason: string) => post<PurchaseRequest>("/purchase-requests/cancel", { id, updatedAt, reason }),
};

/** ส่งร่างใบเสนอความต้องการซื้อเข้า SAP เป็น Purchase Request */
export interface SapPurchaseSettings { enabled: boolean; company: string; seriesPrefix: string; requester: string; useDimensions: boolean }
export interface SapPurchaseInfo { settings: SapPurchaseSettings | null; connectorStatus: { at: string; error: string } | null }
export interface SapPurchaseLine {
  code: string; name: string; unit: string; quantity: number;
  sapUnit: string | null; sapQuantity: number | null; sapPrice: number | null; problem: "noItem" | "unit" | "fraction" | null;
}
/** sig ส่งกลับตอนกดส่ง เพื่อยืนยันว่าข้อมูลยังเป็นชุดที่เห็นบนจอ */
export interface SapPurchasePreview { company: string; lines: SapPurchaseLine[]; department: string; defaultDate: string; sig: string }
export const sapPurchasesApi = {
  get: () => request<SapPurchaseInfo>("/sap-purchases"),
  saveSettings: (value: SapPurchaseSettings) => request<{ success: boolean }>("/sap-purchases/settings", { method: "PUT", body: JSON.stringify(value) }),
  preview: (id: string, updatedAt: string) => request<SapPurchasePreview>(`/sap-purchases/preview${qs({ id, updatedAt })}`),
  send: (id: string, updatedAt: string, sig: string, requiredDate: string) => post<PurchaseRequest>("/sap-purchases/send", { id, updatedAt, sig, requiredDate }),
  withdraw: (id: string, updatedAt: string) => post<PurchaseRequest>("/sap-purchases/withdraw", { id, updatedAt }),
};

export const auditApi = {
  log: (entry: any) => request<any>("/audit", { method: "POST", body: JSON.stringify(entry) }),
  list: (actor: User, filters: any) => request<any[]>(`/audit${qs({ ...filters, actorRole: actor.role })}`),
};

export const announcementsApi = {
  get: () => request<any>("/announcements"),
  update: (actor: User, value: any) =>
    request<any>("/announcements", { method: "PUT", body: JSON.stringify({ actorRole: actor.role, value }) }),
};

export interface ManualInfo { url: string; name: string; size?: number; updatedAt?: string; updatedBy?: string; isDefault: boolean; missing?: boolean }
export const manualApi = {
  get: () => request<ManualInfo>("/manual"),
  /** อัปโหลดไฟล์ PDF ตรงไปที่ Storage (ไม่ผ่านเซิร์ฟเวอร์) แล้วตั้งเป็นคู่มือ */
  upload: async (file: File, onProgress?: (pct: number) => void) => {
    const { path, signedUrl } = await request<{ path: string; signedUrl: string }>("/manual/upload-url", {
      method: "POST", body: JSON.stringify({ size: file.size, name: file.name }),
    });
    await new Promise<void>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open("PUT", signedUrl);
      xhr.setRequestHeader("Content-Type", "application/pdf");
      xhr.setRequestHeader("x-upsert", "true");
      xhr.upload.onprogress = (e) => { if (e.lengthComputable) onProgress?.(Math.round((e.loaded / e.total) * 100)); };
      xhr.onload = () => {
        if (xhr.status >= 200 && xhr.status < 300) return resolve();
        let msg = xhr.responseText;
        try { msg = JSON.parse(xhr.responseText).message || msg; } catch { /* ignore */ }
        reject(new Error("อัปโหลดไม่สำเร็จ: " + (msg || xhr.status)));
      };
      xhr.onerror = () => reject(new Error("อัปโหลดไม่สำเร็จ: เชื่อมต่อ Storage ไม่ได้"));
      xhr.send(file);
    });
    return request<{ success: boolean }>("/manual", { method: "PUT", body: JSON.stringify({ path, name: file.name, size: file.size }) });
  },
  reset: () => request<{ success: boolean }>("/manual", { method: "DELETE" }),
};

export const settingsApi = {
  get: () => request<{ settings: any; defaults: any; docLabels: Record<string, string> }>("/settings"),
  nextNumbers: (actor: User) => request<Record<string, string>>(`/settings/next-numbers${qs({ actorRole: actor.role })}`),
  update: (actor: User, value: any) =>
    request<{ success: boolean; settings: any }>("/settings", {
      method: "PUT",
      body: JSON.stringify({ actorRole: actor.role, actor: actor.username, actorName: actor.name, value }),
    }),
};

export const connectionsApi = {
  get: () => request<{ connections: any; runtime: any }>("/connections"),
  save: (value: any) => request<{ success: boolean; connections: any; runtime: any }>("/connections", { method: "PUT", body: JSON.stringify({ value }) }),
  testSupabase: (body: { env: DbEnv; url?: string; serviceKey?: string; productionUrl?: string }) =>
    request<{ ok: boolean; ms: number; url: string; tables: { table: string; ok: boolean; count: number | null; error?: string }[]; sameAsProduction: boolean }>(
      "/connections/test-supabase", { method: "POST", body: JSON.stringify(body) }),
  testStorage: (body: any) =>
    request<{ ok: boolean; url: string; buckets: { kind: string; name: string; ok: boolean; public: boolean | null; error?: string }[] }>(
      "/connections/test-storage", { method: "POST", body: JSON.stringify(body) }),
  testCloudflare: (body: any) => request<any>("/connections/test-cloudflare", { method: "POST", body: JSON.stringify(body) }),
  applyCloudflare: (body: any) => request<any>("/connections/cloudflare/apply", { method: "POST", body: JSON.stringify(body) }),
  testExternal: (env: DbEnv, id: string) =>
    request<{ ok: boolean; status: number; ms: number; body: string }>("/connections/test-external", { method: "POST", body: JSON.stringify({ env, id }) }),
};

export const adminApi = {
  users: (actor: User) => request<any[]>(`/admin/users${qs({ actorRole: actor.role })}`),
  updateUser: (username: string, actor: User, body: any) =>
    request<any>(`/admin/users/${username}`, { method: "PUT", body: JSON.stringify({ ...body, actorRole: actor.role, actorUsername: actor.username, actorName: actor.name }) }),
  deleteUser: (username: string, actor: User) =>
    request<any>(`/admin/users/${username}${qs({ actorRole: actor.role, actorUsername: actor.username })}`, { method: "DELETE" }),
  departments: (actor: User) => request<any[]>(`/admin/departments${qs({ actorRole: actor.role })}`),
  addDepartment: (actor: User, name: string) =>
    request<any>("/admin/departments", { method: "POST", body: JSON.stringify({ name, actorRole: actor.role }) }),
  updateDepartment: (actor: User, id: number, name: string) =>
    request<{ success: boolean; movedUsers: number }>(`/admin/departments/${id}`, { method: "PUT", body: JSON.stringify({ name, actorRole: actor.role, actorUsername: actor.username, actorName: actor.name }) }),
  removeDepartment: (actor: User, id: number) =>
    request<any>(`/admin/departments/${id}${qs({ actorRole: actor.role })}`, { method: "DELETE" }),
};

export interface MenuBadges { approvals: { manager: number; stock: number; total: number }; history: number; sapReceipts?: number; lowStock?: number; pendingUsers?: number; accountDisabled?: boolean }
export const badgesApi = {
  get: (user: User, since?: string, stock?: boolean) =>
    request<MenuBadges>(`/badges${qs({ username: user.username, role: user.role, since, stock: stock ? "1" : undefined })}`),
};

export const chatApi = {
  inbox: (user: User) => request<any[]>(`/chat/inbox${qs({ username: user.username, role: user.role })}`),
  unread: (user: User) => request<{ total: number }>(`/chat/unread${qs({ username: user.username, role: user.role })}`),
  users: () => request<any[]>("/chat/users"),
  openGroup: (user: User) =>
    request<{ id: string }>("/chat/group", { method: "POST", body: JSON.stringify({ username: user.username }) }),
  openDirect: (user: User, other: string) =>
    request<{ id: string }>("/chat/direct", { method: "POST", body: JSON.stringify({ username: user.username, other }) }),
  openRequisition: (user: User, reqId: string) =>
    request<{ id: string }>(`/chat/requisition/${encodeURIComponent(reqId)}`, { method: "POST", body: JSON.stringify({ username: user.username, role: user.role }) }),
  conversation: (user: User, id: string) => request<any>(`/chat/conversations/${id}${qs({ username: user.username, role: user.role })}`),
  messages: (user: User, id: string, after?: number) =>
    request<any[]>(`/chat/conversations/${id}/messages${qs({ username: user.username, role: user.role, after })}`),
  send: (user: User, id: string, body: string) =>
    request<any>(`/chat/conversations/${id}/messages`, { method: "POST", body: JSON.stringify({ username: user.username, role: user.role, name: user.name, body }) }),
};

export const docUrl = (path: string) => path; // ลิงก์เอกสารเป็น /api/documents/view อยู่แล้ว
