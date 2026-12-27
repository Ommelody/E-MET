import { useEffect, useState } from "react";
import { Users, Pencil, Trash2, Plus, Building2, Shield, UserCheck, UserX, Check, X } from "lucide-react";
import { adminApi } from "../lib/api";
import { fmtDate } from "../lib/format";
import { Button, Card, Field, inputClass, Modal, Spinner, EmptyState, PageHeader, Badge, useToast, CardList, ListCard, TableWrap, usePaging, Pager } from "../ui";
import { confirmDialog } from "../lib/dialog";
import type { User } from "../types";

const ROLES = ["Admin", "Manager", "Staff", "User"];
const ROLE_STYLE: Record<string, { bg: string; color: string }> = {
  Admin: { bg: "#ede9fe", color: "#6d28d9" }, Manager: { bg: "#dbeafe", color: "#1d4ed8" },
  Staff: { bg: "#dcfce7", color: "#15803d" }, User: { bg: "#f1f5f9", color: "#475569" },
};
const STATUS_META: Record<string, { label: string; bg: string; color: string }> = {
  active: { label: "ใช้งาน", bg: "#dcfce7", color: "#15803d" },
  pending: { label: "รออนุมัติ", bg: "#fef3c7", color: "#b45309" },
  inactive: { label: "ปิดการใช้งาน", bg: "#f1f5f9", color: "#64748b" },
};
const STATUS_ORDER: Record<string, number> = { pending: 0, active: 1, inactive: 2 };
type StatusFilter = "all" | "pending" | "active" | "inactive";
const iconBtn = "flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border-none bg-transparent text-slate-400";

export default function Admin({ user }: { user: User }) {
  const toast = useToast();
  const [tab, setTab] = useState<"users" | "departments">("users");
  const [users, setUsers] = useState<any[]>([]);
  const [depts, setDepts] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<any | null>(null);
  const [form, setForm] = useState({ name: "", department: "", role: "User", status: "active", password: "" });
  const [newDept, setNewDept] = useState("");
  const [filter, setFilter] = useState<StatusFilter>("all");
  const [editDept, setEditDept] = useState<{ id: number; name: string } | null>(null);

  const load = () => {
    setLoading(true);
    Promise.all([adminApi.users(user), adminApi.departments(user)])
      .then(([u, d]) => { setUsers(u); setDepts(d); })
      .catch((e) => toast.push({ type: "error", msg: e.message }))
      .finally(() => setLoading(false));
  };
  useEffect(load, []);

  const refreshBadges = () => window.dispatchEvent(new Event("emet:badges-refresh"));
  const openEdit = (u: any) => { setEditing(u); setForm({ name: u.name, department: u.department, role: u.role, status: u.status || "active", password: "" }); };
  const saveUser = async () => {
    try {
      await adminApi.updateUser(editing.username, user, form);
      toast.push({ type: "success", msg: "บันทึกผู้ใช้สำเร็จ" });
      setEditing(null); load(); refreshBadges();
    } catch (e: any) { toast.push({ type: "error", msg: e.message }); }
  };
  const setStatus = async (u: any, status: "active" | "inactive") => {
    const msg = status === "inactive"
      ? `ปิดการใช้งานผู้ใช้ "${u.name}" (${u.username})?\nผู้ใช้นี้จะเข้าสู่ระบบไม่ได้จนกว่าจะเปิดใช้งานอีกครั้ง`
      : u.status === "pending" ? `อนุมัติให้ "${u.name}" (${u.username}) เข้าใช้งานระบบ?` : `เปิดใช้งานผู้ใช้ "${u.name}" (${u.username}) อีกครั้ง?`;
    if (!(await confirmDialog(msg, status === "inactive" ? { ok: "ปิดการใช้งาน", danger: true } : { ok: u.status === "pending" ? "อนุมัติ" : "เปิดใช้งาน" }))) return;
    try {
      await adminApi.updateUser(u.username, user, { status });
      toast.push({ type: "success", msg: status === "inactive" ? "ปิดการใช้งานแล้ว" : u.status === "pending" ? "อนุมัติผู้ใช้แล้ว" : "เปิดใช้งานแล้ว" });
      load(); refreshBadges();
    } catch (e: any) { toast.push({ type: "error", msg: e.message }); }
  };
  const saveDept = async () => {
    if (!editDept) return;
    const name = editDept.name.trim();
    if (!name) return;
    try {
      const r = await adminApi.updateDepartment(user, editDept.id, name);
      toast.push({ type: "success", msg: r.movedUsers ? `แก้ไขแผนกแล้ว (ย้ายผู้ใช้ ${r.movedUsers} คนไปชื่อใหม่)` : "แก้ไขแผนกแล้ว" });
      setEditDept(null); load();
    } catch (e: any) { toast.push({ type: "error", msg: e.message }); }
  };
  const removeUser = async (u: any) => {
    if (!(await confirmDialog(u.status === "pending" ? `ไม่อนุมัติและลบคำขอสมัครของ "${u.name}" (${u.username})?` : `ยืนยันการลบผู้ใช้ "${u.name}" (${u.username})?`, { ok: "ลบ", danger: true }))) return;
    try { await adminApi.deleteUser(u.username, user); toast.push({ type: "success", msg: "ลบผู้ใช้แล้ว" }); load(); refreshBadges(); }
    catch (e: any) { toast.push({ type: "error", msg: e.message }); }
  };
  const addDept = async () => {
    if (!newDept.trim()) return;
    try { await adminApi.addDepartment(user, newDept.trim()); setNewDept(""); toast.push({ type: "success", msg: "เพิ่มแผนกแล้ว" }); load(); }
    catch (e: any) { toast.push({ type: "error", msg: e.message }); }
  };
  const removeDept = async (d: any) => {
    if (!(await confirmDialog(`ลบแผนก "${d.name}"?`, { ok: "ลบ", danger: true }))) return;
    try { await adminApi.removeDepartment(user, d.id); toast.push({ type: "success", msg: "ลบแผนกแล้ว" }); load(); }
    catch (e: any) { toast.push({ type: "error", msg: e.message }); }
  };

  const counts = users.reduce((c: Record<string, number>, u) => { const st = u.status || "active"; c[st] = (c[st] || 0) + 1; return c; }, {});
  const shownUsers = users
    .filter((u) => filter === "all" || (u.status || "active") === filter)
    .sort((a, b) => (STATUS_ORDER[a.status || "active"] - STATUS_ORDER[b.status || "active"]) || a.username.localeCompare(b.username));
  const userPg = usePaging(shownUsers.length, filter);
  const deptPg = usePaging(depts.length);
  const deptCount = users.reduce((c: Record<string, number>, u) => { c[u.department] = (c[u.department] || 0) + 1; return c; }, {});
  const FILTERS: { id: StatusFilter; label: string }[] = [
    { id: "all", label: `ทั้งหมด (${users.length})` },
    { id: "pending", label: `รออนุมัติ (${counts.pending || 0})` },
    { id: "active", label: `ใช้งาน (${counts.active || 0})` },
    { id: "inactive", label: `ปิดการใช้งาน (${counts.inactive || 0})` },
  ];

  if (user.role !== "Admin") return <EmptyState icon={<Shield className="h-6 w-6" />} title="เฉพาะผู้ดูแลระบบ" hint="คุณไม่มีสิทธิ์เข้าถึงหน้านี้" />;

  return (
    <div>
      <PageHeader title="ผู้ดูแลระบบ" subtitle="จัดการผู้ใช้งาน อนุมัติผู้สมัครใหม่ และแผนก" />

      <div className="mb-4 grid grid-cols-2 gap-1 rounded-xl bg-slate-100 p-1 sm:inline-grid">
        <button onClick={() => setTab("users")} className={`inline-flex cursor-pointer items-center justify-center gap-2 rounded-lg border-none px-4 py-2 text-sm font-semibold transition ${tab === "users" ? "bg-white text-slate-800 shadow-sm" : "bg-transparent text-slate-500"}`}><Users className="h-4 w-4" />ผู้ใช้งาน{(counts.pending || 0) > 0 && <span className="flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-rose-500 px-1 text-[10px] font-bold text-white">{counts.pending}</span>}</button>
        <button onClick={() => setTab("departments")} className={`inline-flex cursor-pointer items-center justify-center gap-2 rounded-lg border-none px-4 py-2 text-sm font-semibold transition ${tab === "departments" ? "bg-white text-slate-800 shadow-sm" : "bg-transparent text-slate-500"}`}><Building2 className="h-4 w-4" />แผนก</button>
      </div>

      {loading ? <Spinner label="กำลังโหลด…" /> : tab === "users" ? (
        <>
        {(counts.pending || 0) > 0 && filter !== "pending" && (
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
            <span>มีผู้สมัครใหม่รออนุมัติ <b>{counts.pending}</b> คน</span>
            <Button variant="outline" onClick={() => setFilter("pending")}>ดูรายการรออนุมัติ</Button>
          </div>
        )}
        <div className="mb-3 flex flex-wrap gap-1.5">
          {FILTERS.map((f) => (
            <button key={f.id} onClick={() => setFilter(f.id)} className={`cursor-pointer rounded-full border px-3 py-1.5 text-xs font-semibold transition ${filter === f.id ? "border-transparent bg-brand text-white" : "border-slate-200 bg-white text-slate-500 hover:bg-slate-50"}`}>{f.label}</button>
          ))}
        </div>
        <Card className="overflow-hidden">
          <CardList>
            {shownUsers.length === 0 && <div className="py-8 text-center text-sm text-slate-400 md:col-span-2">ไม่มีผู้ใช้ในสถานะนี้</div>}
            {userPg.slice(shownUsers).map((u) => {
              const rs = ROLE_STYLE[u.role] || ROLE_STYLE.User;
              const st = u.status || "active";
              const sm = STATUS_META[st] || STATUS_META.active;
              const self = u.username === user.username;
              return (
                <ListCard key={u.username} className={`${st === "inactive" ? "opacity-60" : ""} ${st === "pending" ? "border-amber-200 bg-amber-50/50" : ""}`}>
                  <div className="flex items-start gap-3">
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-brand-100 text-sm font-bold text-brand-800">{(u.name || u.username).charAt(0)}</span>
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-semibold text-slate-700">{u.name}</div>
                      <div className="font-mono text-[11px] text-slate-400">{u.username}</div>
                      <div className="mt-0.5 text-xs text-slate-500">{u.department}</div>
                    </div>
                  </div>
                  <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                    <Badge bg={rs.bg} color={rs.color}>{u.role}</Badge>
                    <Badge bg={sm.bg} color={sm.color}>{sm.label}</Badge>
                    <span className="ml-auto text-[11px] text-slate-400">สร้าง {fmtDate(u.created_at)}</span>
                  </div>
                  <div className="mt-2.5 flex flex-wrap justify-end gap-1.5 border-t border-slate-100 pt-2.5">
                    {st === "pending" && <Button size="sm" variant="success" onClick={() => setStatus(u, "active")}><UserCheck className="h-4 w-4" />อนุมัติ</Button>}
                    {st === "active" && !self && <Button size="sm" variant="outline" onClick={() => setStatus(u, "inactive")}><UserX className="h-4 w-4" />ปิดใช้งาน</Button>}
                    {st === "inactive" && <Button size="sm" variant="outline" onClick={() => setStatus(u, "active")}><UserCheck className="h-4 w-4" />เปิดใช้งาน</Button>}
                    <Button size="sm" variant="outline" onClick={() => openEdit(u)}><Pencil className="h-4 w-4" />แก้ไข</Button>
                    {!self && <Button size="sm" variant="outline" className="text-rose-600" onClick={() => removeUser(u)} aria-label={st === "pending" ? "ไม่อนุมัติ (ลบคำขอ)" : "ลบ"}><Trash2 className="h-4 w-4" />{st === "pending" ? "ไม่อนุมัติ" : ""}</Button>}
                  </div>
                </ListCard>
              );
            })}
          </CardList>
          <TableWrap>
            <table className="w-full text-sm">
              <thead><tr className="border-b border-slate-100 bg-slate-50/70 text-left text-xs font-semibold text-slate-500">
                <th className="px-4 py-3">ผู้ใช้งาน</th><th className="px-4 py-3">แผนก</th><th className="px-4 py-3">สิทธิ์</th><th className="px-4 py-3">สถานะ</th><th className="px-4 py-3">สร้างเมื่อ</th><th className="px-4 py-3 text-right">จัดการ</th>
              </tr></thead>
              <tbody className="divide-y divide-slate-50">
                {shownUsers.length === 0 && <tr><td colSpan={6} className="px-4 py-8 text-center text-slate-400">ไม่มีผู้ใช้ในสถานะนี้</td></tr>}
                {userPg.slice(shownUsers).map((u) => {
                  const rs = ROLE_STYLE[u.role] || ROLE_STYLE.User;
                  const st = u.status || "active";
                  const sm = STATUS_META[st] || STATUS_META.active;
                  const self = u.username === user.username;
                  return (
                    <tr key={u.username} className={`hover:bg-slate-50/50 ${st === "inactive" ? "opacity-60" : ""} ${st === "pending" ? "bg-amber-50/40" : ""}`}>
                      <td className="px-4 py-3"><div className="font-medium text-slate-700">{u.name}</div><div className="font-mono text-[11px] text-slate-400">{u.username}</div></td>
                      <td className="px-4 py-3 text-slate-500">{u.department}</td>
                      <td className="px-4 py-3"><Badge bg={rs.bg} color={rs.color}>{u.role}</Badge></td>
                      <td className="px-4 py-3"><Badge bg={sm.bg} color={sm.color}>{sm.label}</Badge></td>
                      <td className="px-4 py-3 text-slate-500">{fmtDate(u.created_at)}</td>
                      <td className="px-4 py-3">
                        <div className="flex items-center justify-end gap-1">
                          {st === "pending" && (
                            <button onClick={() => setStatus(u, "active")} className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg border-none bg-emerald-600 px-3 text-xs font-semibold text-white hover:bg-emerald-700"><UserCheck className="h-4 w-4" />อนุมัติ</button>
                          )}
                          {st === "active" && !self && (
                            <button title="ปิดการใช้งาน" onClick={() => setStatus(u, "inactive")} className={`${iconBtn} hover:bg-amber-50 hover:text-amber-600`}><UserX className="h-4 w-4" /></button>
                          )}
                          {st === "inactive" && (
                            <button title="เปิดใช้งาน" onClick={() => setStatus(u, "active")} className={`${iconBtn} hover:bg-emerald-50 hover:text-emerald-600`}><UserCheck className="h-4 w-4" /></button>
                          )}
                          <button title="แก้ไข" onClick={() => openEdit(u)} className={`${iconBtn} hover:bg-indigo-50 hover:text-indigo-600`}><Pencil className="h-4 w-4" /></button>
                          {!self && <button title={st === "pending" ? "ไม่อนุมัติ (ลบคำขอ)" : "ลบ"} onClick={() => removeUser(u)} className={`${iconBtn} hover:bg-rose-50 hover:text-rose-600`}><Trash2 className="h-4 w-4" /></button>}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </TableWrap>
          {shownUsers.length > 0 && <Pager pg={userPg} unit="คน" />}
        </Card>
        </>
      ) : (
        <Card className="p-5">
          <div className="mb-4 flex gap-2">
            <input className={inputClass + " min-w-0 flex-1 sm:max-w-xs sm:flex-none"} placeholder="ชื่อแผนกใหม่" value={newDept} onChange={(e) => setNewDept(e.target.value)} onKeyDown={(e) => e.key === "Enter" && addDept()} />
            <Button className="shrink-0" onClick={addDept}><Plus className="h-4 w-4" />เพิ่ม<span className="hidden sm:inline">แผนก</span></Button>
          </div>
          {depts.length === 0 ? <EmptyState title="ยังไม่มีแผนก" /> : (
            <div className="flex flex-col divide-y divide-slate-50">
              {deptPg.slice(depts).map((d) => editDept?.id === d.id ? (
                <div key={d.id} className="flex items-center gap-2 py-2">
                  <input autoFocus className={inputClass + " min-w-0 flex-1 sm:max-w-md sm:flex-none"} value={editDept?.name ?? ""} onChange={(e) => setEditDept({ id: d.id, name: e.target.value })}
                    onKeyDown={(e) => { if (e.key === "Enter") saveDept(); if (e.key === "Escape") setEditDept(null); }} />
                  <button title="บันทึก" onClick={saveDept} className={`${iconBtn} hover:bg-emerald-50 hover:text-emerald-600`}><Check className="h-4 w-4" /></button>
                  <button title="ยกเลิก" onClick={() => setEditDept(null)} className={`${iconBtn} hover:bg-slate-100 hover:text-slate-600`}><X className="h-4 w-4" /></button>
                </div>
              ) : (
                <div key={d.id} className="flex items-center justify-between gap-2 py-2.5">
                  <span className="min-w-0 text-sm text-slate-700">{d.name}{deptCount[d.name] ? <span className="ml-2 text-xs text-slate-400">ผู้ใช้ {deptCount[d.name]} คน</span> : null}</span>
                  <div className="flex gap-1">
                    <button title="แก้ไขชื่อแผนก" onClick={() => setEditDept({ id: d.id, name: d.name })} className={`${iconBtn} hover:bg-indigo-50 hover:text-indigo-600`}><Pencil className="h-4 w-4" /></button>
                    <button title="ลบ" onClick={() => removeDept(d)} className={`${iconBtn} hover:bg-rose-50 hover:text-rose-600`}><Trash2 className="h-4 w-4" /></button>
                  </div>
                </div>
              ))}
            </div>
          )}
          {depts.length > 0 && <Pager pg={deptPg} unit="แผนก" className="mt-3 border-t border-slate-100 pt-3" />}
        </Card>
      )}

      <Modal open={!!editing} onClose={() => setEditing(null)} title={`แก้ไขผู้ใช้ ${editing?.username || ""}`}>
        <div className="flex flex-col gap-4">
          <Field label="ชื่อ–นามสกุล"><input className={inputClass} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
          <Field label="แผนก">
            <select className={inputClass} value={form.department} onChange={(e) => setForm({ ...form, department: e.target.value })}>
              {depts.map((d) => <option key={d.id} value={d.name}>{d.name}</option>)}
              {!depts.some((d) => d.name === form.department) && form.department && <option value={form.department}>{form.department}</option>}
            </select>
          </Field>
          <Field label="สิทธิ์การใช้งาน">
            <select className={inputClass} value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}>{ROLES.map((r) => <option key={r} value={r}>{r}</option>)}</select>
          </Field>
          <Field label="สถานะบัญชี">
            <select className={inputClass} value={form.status} disabled={editing?.username === user.username} onChange={(e) => setForm({ ...form, status: e.target.value })}>
              {Object.entries(STATUS_META).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
            </select>
          </Field>
          <Field label="รีเซ็ตรหัสผ่าน (เว้นว่างหากไม่เปลี่ยน)"><input type="password" className={inputClass} value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} placeholder="รหัสผ่านใหม่" /></Field>
        </div>
        <div className="mt-6 flex justify-end gap-2">
          <Button variant="outline" onClick={() => setEditing(null)}>ยกเลิก</Button>
          <Button onClick={saveUser}>บันทึก</Button>
        </div>
      </Modal>
    </div>
  );
}
