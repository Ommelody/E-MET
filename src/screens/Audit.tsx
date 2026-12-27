import { useEffect, useState } from "react";
import { ScrollText, Search, Shield, LogIn, FilePlus2, CheckCircle2, XCircle, PackagePlus, Pencil, Trash2, Settings, UserPlus, UserCheck, UserX, Building2, SlidersHorizontal, Send, ClipboardList } from "lucide-react";
import { auditApi } from "../lib/api";
import { fmtDateTime, todayISO } from "../lib/format";
import { Card, Button, inputClass, Spinner, EmptyState, PageHeader, useToast, CardList, ListCard, TableWrap, usePaging, Pager } from "../ui";
import type { User } from "../types";

const ACTION_META: Record<string, { label: string; icon: any; color: string; bg: string }> = {
  LOGIN: { label: "เข้าสู่ระบบ", icon: LogIn, color: "#0369a1", bg: "#e0f2fe" },
  CREATE_REQUISITION: { label: "สร้างใบเบิก", icon: FilePlus2, color: "#4338ca", bg: "#eef2ff" },
  APPROVE: { label: "อนุมัติ/จ่าย", icon: CheckCircle2, color: "#15803d", bg: "#dcfce7" },
  APPROVE_BATCH: { label: "อนุมัติเป็นชุด", icon: CheckCircle2, color: "#15803d", bg: "#dcfce7" },
  REJECT: { label: "ปฏิเสธ", icon: XCircle, color: "#b91c1c", bg: "#fee2e2" },
  REJECT_BATCH: { label: "ปฏิเสธเป็นชุด", icon: XCircle, color: "#b91c1c", bg: "#fee2e2" },
  GOODS_RECEIPT: { label: "รับเข้าคลัง", icon: PackagePlus, color: "#0d9488", bg: "#ccfbf1" },
  SAP_RECEIPT_POST: { label: "รับเข้าจาก SAP", icon: PackagePlus, color: "#0d9488", bg: "#ccfbf1" },
  SAP_RECEIPT_SKIP: { label: "ไม่รับใบ SAP", icon: XCircle, color: "#b91c1c", bg: "#fee2e2" },
  SAP_RECEIPT_RESTORE: { label: "นำใบ SAP กลับมารอรับ", icon: PackagePlus, color: "#a16207", bg: "#fef9c3" },
  SAP_UNIT_FACTOR: { label: "แปลงหน่วย SAP", icon: Pencil, color: "#a16207", bg: "#fef9c3" },
  SAP_RECEIPT_SETTINGS: { label: "ตั้งค่าใบรับ SAP", icon: Settings, color: "#6d28d9", bg: "#ede9fe" },
  SAP_ITEM_IMPORT: { label: "นำเข้าพัสดุจาก SAP", icon: PackagePlus, color: "#0d9488", bg: "#ccfbf1" },
  SAP_ITEM_GROUPS: { label: "กลุ่มพัสดุ SAP", icon: Settings, color: "#6d28d9", bg: "#ede9fe" },
  SAP_ITEM_AUTO: { label: "นำเข้าพัสดุ SAP อัตโนมัติ", icon: Settings, color: "#6d28d9", bg: "#ede9fe" },
  STOCK_ADJUST: { label: "ปรับปรุงสต๊อก", icon: SlidersHorizontal, color: "#b45309", bg: "#fef3c7" },
  STOCK_COUNT_ADJUST: { label: "ปรับยอดตรวจนับ", icon: ClipboardList, color: "#b45309", bg: "#fef3c7" },
  PR_CREATE: { label: "ออกใบเสนอซื้อ", icon: FilePlus2, color: "#4338ca", bg: "#eef2ff" },
  PR_UPDATE: { label: "แก้ไขใบเสนอซื้อ", icon: Pencil, color: "#a16207", bg: "#fef9c3" },
  PR_CANCEL: { label: "ยกเลิกใบเสนอซื้อ", icon: XCircle, color: "#b91c1c", bg: "#fee2e2" },
  SAP_PR_SEND: { label: "ส่งร่าง PR เข้า SAP", icon: Send, color: "#4338ca", bg: "#eef2ff" },
  SAP_PR_WITHDRAW: { label: "ถอนร่าง PR จาก SAP", icon: XCircle, color: "#a16207", bg: "#fef9c3" },
  SAP_PR_POSTED: { label: "สร้าง PR ใน SAP แล้ว", icon: CheckCircle2, color: "#15803d", bg: "#dcfce7" },
  SAP_PR_FAILED: { label: "SAP ไม่รับร่าง PR", icon: XCircle, color: "#b91c1c", bg: "#fee2e2" },
  SAP_PR_SETTINGS: { label: "ตั้งค่าส่ง PR เข้า SAP", icon: Settings, color: "#6d28d9", bg: "#ede9fe" },
  CREATE_INVENTORY: { label: "เพิ่มวัสดุ", icon: PackagePlus, color: "#0d9488", bg: "#ccfbf1" },
  UPDATE_INVENTORY: { label: "แก้ไขวัสดุ", icon: Pencil, color: "#a16207", bg: "#fef9c3" },
  DELETE_INVENTORY: { label: "ลบวัสดุ", icon: Trash2, color: "#b91c1c", bg: "#fee2e2" },
  ITEM_INACTIVE: { label: "ตั้งวัสดุเป็น Inactive", icon: XCircle, color: "#475569", bg: "#e2e8f0" },
  ITEM_ACTIVE: { label: "วัสดุกลับมาใช้งาน", icon: CheckCircle2, color: "#15803d", bg: "#dcfce7" },
  REGISTER: { label: "สมัครใช้งาน", icon: UserPlus, color: "#a16207", bg: "#fef9c3" },
  APPROVE_USER: { label: "อนุมัติผู้ใช้", icon: UserCheck, color: "#15803d", bg: "#dcfce7" },
  ACTIVATE_USER: { label: "เปิดใช้งานผู้ใช้", icon: UserCheck, color: "#15803d", bg: "#dcfce7" },
  DEACTIVATE_USER: { label: "ปิดใช้งานผู้ใช้", icon: UserX, color: "#b91c1c", bg: "#fee2e2" },
  UPDATE_DEPARTMENT: { label: "แก้ไขแผนก", icon: Building2, color: "#a16207", bg: "#fef9c3" },
  SETTINGS_UPDATE: { label: "แก้ไขตั้งค่าระบบ", icon: Settings, color: "#6d28d9", bg: "#ede9fe" },
};

const ACTIONS = ["-- All --", ...Object.keys(ACTION_META)];

/** เซิร์ฟเวอร์ให้มากสุดเท่านี้ต่อครั้ง (ล่าสุดก่อน) */
const MAX_ROWS = 500;

export default function Audit({ user }: { user: User }) {
  const toast = useToast();
  const [rows, setRows] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [filters, setFilters] = useState({ action: "-- All --", actor: "", startDate: "", endDate: todayISO() });

  const pg = usePaging(rows.length, rows);

  const load = () => {
    setLoading(true);
    auditApi.list(user, { ...filters, limit: MAX_ROWS }).then(setRows).catch((e) => toast.push({ type: "error", msg: e.message })).finally(() => setLoading(false));
  };
  useEffect(load, []);

  if (user.role !== "Admin") return <EmptyState icon={<Shield className="h-6 w-6" />} title="เฉพาะผู้ดูแลระบบ" hint="คุณไม่มีสิทธิ์เข้าถึงบันทึกการใช้งาน" />;

  return (
    <div>
      <PageHeader title="บันทึกการใช้งานระบบ (Audit Log)" subtitle="ตรวจสอบว่าใครทำอะไร เมื่อไหร่ เพื่อความโปร่งใสและตรวจสอบย้อนหลัง" />

      <Card className="mb-4 p-4">
        <div className="grid grid-cols-2 gap-3 md:flex md:flex-wrap md:items-end">
          <label className="block min-w-0"><span className="mb-1.5 block text-xs font-semibold text-slate-600">ประเภทการกระทำ</span>
            <select className={inputClass + " md:w-52"} value={filters.action} onChange={(e) => setFilters({ ...filters, action: e.target.value })}>
              {ACTIONS.map((a) => <option key={a} value={a}>{a === "-- All --" ? "ทั้งหมด" : (ACTION_META[a]?.label || a)}</option>)}
            </select>
          </label>
          <div className="relative min-w-0"><span className="mb-1.5 block text-xs font-semibold text-slate-600">ผู้ใช้งาน</span>
            <input className={inputClass + " md:w-44"} placeholder="username" value={filters.actor} onChange={(e) => setFilters({ ...filters, actor: e.target.value })} />
          </div>
          <label className="block min-w-0"><span className="mb-1.5 block text-xs font-semibold text-slate-600">จากวันที่</span><input type="date" className={inputClass + " md:w-40"} value={filters.startDate} onChange={(e) => setFilters({ ...filters, startDate: e.target.value })} /></label>
          <label className="block min-w-0"><span className="mb-1.5 block text-xs font-semibold text-slate-600">ถึงวันที่</span><input type="date" className={inputClass + " md:w-40"} value={filters.endDate} onChange={(e) => setFilters({ ...filters, endDate: e.target.value })} /></label>
          <Button className="col-span-2" onClick={load}><Search className="h-4 w-4" />ค้นหา</Button>
        </div>
      </Card>

      <Card className="overflow-hidden">
        {loading ? <Spinner label="กำลังโหลด…" /> : rows.length === 0 ? (
          <EmptyState icon={<ScrollText className="h-6 w-6" />} title="ไม่พบบันทึกการใช้งาน" />
        ) : (
          <>
          <CardList>
            {pg.slice(rows).map((r) => {
              const m = ACTION_META[r.action] || { label: r.action, icon: ScrollText, color: "#475569", bg: "#f1f5f9" };
              const Icon = m.icon;
              return (
                <ListCard key={r.id}>
                  <div className="flex items-start justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold" style={{ background: m.bg, color: m.color }}><Icon className="h-3 w-3" />{m.label}</span>
                    <span className="shrink-0 text-[11px] text-slate-400">{fmtDateTime(r.timestamp)}</span>
                  </div>
                  <div className="mt-2 text-[13px] font-medium text-slate-700">{r.actor_name || r.actor || "-"} <span className="font-mono text-[11px] font-normal text-slate-400">{r.actor || ""}{r.actor_role ? ` · ${r.actor_role}` : ""}</span></div>
                  <div className="mt-0.5 break-words text-xs text-slate-500">{r.detail || "-"}{r.entity_id ? <span className="ml-1 font-mono text-[11px] text-slate-400">#{r.entity_id}</span> : null}</div>
                </ListCard>
              );
            })}
          </CardList>
          <TableWrap>
            <table className="w-full text-sm">
              <thead><tr className="border-b border-slate-100 bg-slate-50/70 text-left text-xs font-semibold text-slate-500">
                <th className="px-4 py-3">เวลา</th><th className="px-4 py-3">ผู้ใช้งาน</th><th className="px-4 py-3">การกระทำ</th><th className="px-4 py-3">รายละเอียด</th>
              </tr></thead>
              <tbody className="divide-y divide-slate-50">
                {pg.slice(rows).map((r) => {
                  const m = ACTION_META[r.action] || { label: r.action, icon: ScrollText, color: "#475569", bg: "#f1f5f9" };
                  const Icon = m.icon;
                  return (
                    <tr key={r.id} className="hover:bg-slate-50/50">
                      <td className="whitespace-nowrap px-4 py-3 text-slate-500">{fmtDateTime(r.timestamp)}</td>
                      <td className="px-4 py-3"><div className="font-medium text-slate-700">{r.actor_name || r.actor || "-"}</div><div className="font-mono text-[11px] text-slate-400">{r.actor || ""}{r.actor_role ? ` · ${r.actor_role}` : ""}</div></td>
                      <td className="px-4 py-3"><span className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold" style={{ background: m.bg, color: m.color }}><Icon className="h-3 w-3" />{m.label}</span></td>
                      <td className="px-4 py-3 text-slate-600">{r.detail || "-"}{r.entity_id ? <span className="ml-1 font-mono text-[11px] text-slate-400">#{r.entity_id}</span> : null}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </TableWrap>
          <Pager pg={pg} note={rows.length >= MAX_ROWS && "เฉพาะรายการล่าสุด เลือกช่วงวันที่เพื่อดูที่เก่ากว่านี้"} />
          </>
        )}
      </Card>
    </div>
  );
}
