import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle, ClipboardList, Clock, PackageCheck, CheckCircle2, CalendarDays, ChevronLeft, ChevronRight,
  FilePlus2, UserCheck, Truck, PackageX, Boxes, ShoppingCart, PackagePlus, History as HistoryIcon, Megaphone, ArrowUpRight, Building2, Loader2,
} from "lucide-react";
import { dashboardApi } from "../lib/api";
import { fmtNumber, fmtDateTime, statusLabel, STATUS_STYLES } from "../lib/format";
import { Card, Spinner, Badge, EmptyState } from "../ui";
import StockOverview from "./StockOverview";
import type { User } from "../types";

const TH_MONTHS = ["มกราคม", "กุมภาพันธ์", "มีนาคม", "เมษายน", "พฤษภาคม", "มิถุนายน", "กรกฎาคม", "สิงหาคม", "กันยายน", "ตุลาคม", "พฤศจิกายน", "ธันวาคม"];
const TH_MONTHS_SHORT = ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."];
/** ชื่อเดือนย่อเรียงตามปีงบ เริ่มที่ startMonth (1-12, ค่าเริ่มต้น ต.ค.) */
const fyMonths = (startMonth = 10) => Array.from({ length: 12 }, (_, i) => TH_MONTHS_SHORT[(startMonth - 1 + i) % 12]);
const TH_DOW = ["อา", "จ", "อ", "พ", "พฤ", "ศ", "ส"];
const ROLE_TH: Record<string, string> = { Admin: "ผู้ดูแลระบบ", Manager: "หัวหน้างาน", Staff: "เจ้าหน้าที่พัสดุ", User: "ผู้ใช้งาน" };

// สีของแต่ละกลุ่มสถานะ (สถานะ "เสร็จสิ้น" ใช้สีธีม)
const STATUS_GROUPS = [
  { key: "Pending Manager Approval", label: "รออนุมัติ (หัวหน้างาน)", color: "#f59e0b" },
  { key: "Pending Stock Approval", label: "รอจ่ายพัสดุ", color: "#3b82f6" },
  { key: "Partially Completed", label: "จ่ายบางส่วน", color: "#c026d3" },
  { key: "Completed", label: "เสร็จสิ้น", color: "var(--brand)" },
  { key: "Rejected", label: "ปฏิเสธ", color: "#94a3b8" },
];

const compact = (v: number) => {
  if (Math.abs(v) >= 1e6) return `${(v / 1e6).toLocaleString("th-TH", { maximumFractionDigits: 2 })} ล้าน`;
  if (Math.abs(v) >= 1e3) return `${(v / 1e3).toLocaleString("th-TH", { maximumFractionDigits: 1 })}K`;
  return v.toLocaleString("th-TH", { maximumFractionDigits: 0 });
};
const pad = (n: number) => String(n).padStart(2, "0");
const ymd = (y: number, m: number, d: number) => `${y}-${pad(m + 1)}-${pad(d)}`;
const todayKey = () => { const d = new Date(); return ymd(d.getFullYear(), d.getMonth(), d.getDate()); };

/* ── การ์ดตัวเลขหลัก (ไอคอนไล่สี + วงกลมตกแต่ง) ─────────────────── */
function Kpi({ icon, label, value, unit, hint, from, to, onClick }: {
  icon: React.ReactNode; label: string; value: string; unit?: string; hint?: React.ReactNode; from: string; to: string; onClick?: () => void;
}) {
  return (
    <button type="button" onClick={onClick} className="group relative w-full cursor-pointer overflow-hidden rounded-2xl border border-slate-200/70 bg-white p-5 text-left shadow-[0_1px_3px_rgba(15,23,42,.04)] transition hover:-translate-y-0.5 hover:shadow-md">
      <div className="pointer-events-none absolute -top-8 -right-8 h-28 w-28 rounded-full opacity-[.08]" style={{ background: from }} />
      <div className="relative flex items-center gap-4">
        <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl text-white shadow-lg" style={{ background: `linear-gradient(135deg, ${from}, ${to})`, boxShadow: `0 8px 18px -6px ${from}` }}>{icon}</div>
        <div className="min-w-0">
          <div className="truncate text-xs font-medium text-slate-500">{label}</div>
          <div className="mt-0.5 flex items-baseline gap-1.5">
            <span className="text-[28px] leading-none font-bold text-slate-800">{value}</span>
            {unit && <span className="text-sm text-slate-500">{unit}</span>}
          </div>
          {hint && <div className="mt-1.5 truncate text-xs text-slate-400">{hint}</div>}
        </div>
      </div>
    </button>
  );
}

/* ── กราฟเส้นมูลค่าจ่ายสะสม ปีงบนี้ vs ปีงบก่อน ────────────────── */
function ValueLineChart({ cur, prev, currentIdx, months }: { cur: number[]; prev: number[]; currentIdx: number; months: string[] }) {
  const W = 520, H = 330, L = 50, R = 12, T = 14, B = 26;
  const cumCur = cur.slice(0, currentIdx + 1).reduce<number[]>((a, v) => [...a, (a[a.length - 1] || 0) + v], []);
  const cumPrev = prev.reduce<number[]>((a, v) => [...a, (a[a.length - 1] || 0) + v], []);
  const max = Math.max(1, ...cumCur, ...cumPrev) * 1.12;
  const x = (i: number) => L + (i * (W - L - R)) / 11;
  const y = (v: number) => T + (H - T - B) * (1 - v / max);
  const line = (arr: number[]) => arr.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
  const area = cumCur.length ? `${line(cumCur)} L${x(cumCur.length - 1)},${y(0)} L${x(0)},${y(0)} Z` : "";
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => max * f);
  const last = cumCur.length - 1;

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label="กราฟมูลค่าจ่ายพัสดุสะสมรายเดือน">
      <defs>
        <linearGradient id="dashArea" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="var(--brand)" stopOpacity="0.28" />
          <stop offset="100%" stopColor="var(--brand)" stopOpacity="0" />
        </linearGradient>
      </defs>
      {ticks.map((t, i) => (
        <g key={i}>
          <line x1={L} x2={W - R} y1={y(t)} y2={y(t)} stroke="#e2e8f0" strokeWidth={i ? 0.6 : 1} />
          <text x={L - 8} y={y(t) + 4} textAnchor="end" fontSize="10.5" fill="#94a3b8">{compact(t)}</text>
        </g>
      ))}
      {months.map((m, i) => (
        <text key={m} x={x(i)} y={H - 8} textAnchor="middle" fontSize="10.5" fill={i === currentIdx ? "var(--brand)" : "#94a3b8"} fontWeight={i === currentIdx ? 700 : 400}>{m}</text>
      ))}
      <path d={line(cumPrev)} fill="none" stroke="#f59e0b" strokeWidth="2" strokeDasharray="6 5" strokeLinecap="round" />
      {area && <path d={area} fill="url(#dashArea)" />}
      {cumCur.length > 0 && <path d={line(cumCur)} fill="none" stroke="var(--brand)" strokeWidth="2.6" strokeLinejoin="round" strokeLinecap="round" />}
      {cumCur.map((v, i) => <circle key={i} cx={x(i)} cy={y(v)} r={i === last ? 5.5 : 3} fill={i === last ? "#fff" : "var(--brand)"} stroke="var(--brand)" strokeWidth={i === last ? 2.6 : 0}><title>{`${months[i]}: ${v.toLocaleString("th-TH", { maximumFractionDigits: 2 })} บาท`}</title></circle>)}
    </svg>
  );
}

/* ── โดนัทสถานะใบเบิก ───────────────────────────────────────── */
function StatusDonut({ data, onClick }: { data: { label: string; color: string; value: number }[]; onClick?: () => void }) {
  const total = data.reduce((s, d) => s + d.value, 0);
  const R = 70, C = 2 * Math.PI * R;
  let acc = 0;
  return (
    <div className="flex flex-col items-center gap-6 sm:flex-row">
      <div className="relative h-44 w-44 shrink-0">
        <svg viewBox="0 0 180 180" className="h-full w-full -rotate-90">
          <circle cx="90" cy="90" r={R} fill="none" stroke="#f1f5f9" strokeWidth="24" />
          {total > 0 && data.filter((d) => d.value > 0).map((d) => {
            const len = (d.value / total) * C;
            const el = <circle key={d.label} cx="90" cy="90" r={R} fill="none" stroke={d.color} strokeWidth="24" strokeDasharray={`${Math.max(0, len - 2)} ${C}`} strokeDashoffset={-acc}><title>{`${d.label}: ${d.value}`}</title></circle>;
            acc += len;
            return el;
          })}
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center">
          <div className="text-3xl font-bold text-slate-800">{fmtNumber(total)}</div>
          <div className="text-xs text-slate-500">ใบเบิก</div>
        </div>
      </div>
      <div className="flex w-full flex-col gap-2.5">
        {data.map((d) => (
          <button type="button" key={d.label} onClick={onClick} className="flex cursor-pointer items-center justify-between gap-3 border-none bg-transparent p-0 text-left text-sm text-slate-600 hover:text-slate-900">
            <span className="flex items-center gap-2"><span className="h-2.5 w-2.5 rounded-full" style={{ background: d.color }} />{d.label}</span>
            <span className="font-semibold text-slate-800">{fmtNumber(d.value)}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

/* ── ปฏิทินกิจกรรมใบเบิก ─────────────────────────────────────── */
function ActivityCalendar({ events }: { events: Record<string, { created: number; completed: number; pending: number }> }) {
  const now = new Date();
  const [ym, setYm] = useState({ y: now.getFullYear(), m: now.getMonth() });
  const first = new Date(ym.y, ym.m, 1).getDay();
  const days = new Date(ym.y, ym.m + 1, 0).getDate();
  const cells: (number | null)[] = [...Array(first).fill(null), ...Array.from({ length: days }, (_, i) => i + 1)];
  const today = todayKey();
  const move = (d: number) => setYm(({ y, m }) => { const t = new Date(y, m + d, 1); return { y: t.getFullYear(), m: t.getMonth() }; });

  return (
    <div>
      <div className="mb-3 flex items-center justify-between">
        <button type="button" onClick={() => move(-1)} aria-label="เดือนก่อน" className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border-none bg-transparent text-slate-500 hover:bg-slate-100"><ChevronLeft className="h-4 w-4" /></button>
        <div className="text-sm font-bold text-slate-800">{TH_MONTHS[ym.m]} {ym.y + 543}</div>
        <button type="button" onClick={() => move(1)} aria-label="เดือนถัดไป" className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border-none bg-transparent text-slate-500 hover:bg-slate-100"><ChevronRight className="h-4 w-4" /></button>
      </div>
      <div className="grid grid-cols-7 gap-y-1 text-center">
        {TH_DOW.map((d, i) => <div key={d} className={`pb-1 text-[11px] font-semibold ${i === 0 ? "text-rose-500" : "text-slate-400"}`}>{d}</div>)}
        {cells.map((d, i) => {
          if (!d) return <div key={`e${i}`} />;
          const k = ymd(ym.y, ym.m, d);
          const ev = events[k];
          const isToday = k === today;
          const tip = ev ? [ev.created && `ยื่นใบเบิก ${ev.created}`, ev.pending && `ยังรอดำเนินการ ${ev.pending}`, ev.completed && `จ่ายครบ ${ev.completed}`].filter(Boolean).join(" · ") : undefined;
          return (
            <div key={k} title={tip} className="flex flex-col items-center py-0.5">
              <div className={`flex h-8 w-8 items-center justify-center rounded-full text-[13px] ${isToday ? "bg-brand font-bold text-white shadow-md" : "text-slate-700"}`}>{d}</div>
              <div className="mt-0.5 flex h-1.5 gap-0.5">
                {ev?.created ? <span className="h-1.5 w-1.5 rounded-full bg-sky-500" /> : null}
                {ev?.pending ? <span className="h-1.5 w-1.5 rounded-full bg-amber-400" /> : null}
                {ev?.completed ? <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" /> : null}
              </div>
            </div>
          );
        })}
      </div>
      <div className="mt-3 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-slate-500">
        <span className="flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-brand" />วันนี้</span>
        <span className="flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-sky-500" />ยื่นใบเบิก</span>
        <span className="flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-amber-400" />รอดำเนินการ</span>
        <span className="flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-emerald-500" />จ่ายครบ</span>
      </div>
    </div>
  );
}

/* ── อันดับหน่วยงานที่เบิก (เรียงตามมูลค่าจ่ายจริง) ─────────────── */
type DeptRow = { department: string; value: number; requested: number; count: number };
const fmtBaht = (v: number) => v.toLocaleString("th-TH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function DepartmentRanking({ rows, total }: { rows: DeptRow[]; total: number }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <ol className="m-0 grid list-none grid-cols-1 gap-x-8 gap-y-3.5 p-0 xl:grid-flow-col xl:grid-cols-2" style={{ gridTemplateRows: `repeat(${Math.ceil(rows.length / 2)}, auto)` }}>
      {rows.map((r, i) => {
        const pct = total > 0 ? (r.value / total) * 100 : 0;
        const top = i < 3;
        return (
          <li key={r.department} className="flex items-center gap-3" title={`มูลค่าขอเบิก ${fmtBaht(r.requested)} บาท`}>
            <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-xs font-bold ${top ? "bg-brand text-white shadow-sm" : "bg-slate-100 text-slate-500"}`}>{i + 1}</span>
            <div className="min-w-0 flex-1">
              <div className="flex items-baseline justify-between gap-3">
                <span className="truncate text-sm font-medium text-slate-700">{r.department}</span>
                <span className="shrink-0 text-sm font-bold text-slate-800">{fmtBaht(r.value)} <span className="text-[11px] font-normal text-slate-400">บาท</span></span>
              </div>
              <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-slate-100">
                <div className="h-full rounded-full" style={{ width: `${Math.max(r.value > 0 ? 2 : 0, (r.value / max) * 100)}%`, background: top ? "var(--brand)" : "color-mix(in srgb, var(--brand) 55%, #fff)" }} />
              </div>
              <div className="mt-1 flex justify-between text-[11px] text-slate-400">
                <span>{fmtNumber(r.count)} ใบเบิก</span>
                <span>{pct.toFixed(1)}% ของมูลค่าจ่ายทั้งหมด</span>
              </div>
            </div>
          </li>
        );
      })}
    </ol>
  );
}

/* ── ช่องขั้นตอนการทำงาน (กดเพื่อเปิดหน้านั้น) ─────────────────── */
function StepTile({ step, title, value, unit, icon, onClick }: { step: number; title: string; value: string; unit: string; icon: React.ReactNode; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="group w-full cursor-pointer rounded-xl border border-brand-100 bg-brand-50/60 p-4 text-left transition hover:border-brand-300 hover:bg-brand-50 hover:shadow-sm">
      <div className="flex items-start justify-between">
        <span className="text-[11px] font-semibold text-brand-700">ขั้น {step}</span>
        <span className="text-brand-600 transition group-hover:scale-110">{icon}</span>
      </div>
      <div className="mt-1 truncate text-sm text-slate-600">{title}</div>
      <div className="mt-1 text-2xl font-bold text-slate-800">{value}</div>
      <div className="text-xs text-slate-400">{unit}</div>
    </button>
  );
}

export default function Dashboard({ user, onNavigate }: { user: User; onNavigate?: (tab: string) => void }) {
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [reloading, setReloading] = useState(false);
  const [selFY, setSelFY] = useState<number | undefined>(undefined);
  const go = (t: string) => onNavigate?.(t);

  useEffect(() => {
    let alive = true;
    setReloading(true);
    dashboardApi.summary(user, selFY)
      .then((d) => alive && setData(d))
      .catch(() => alive && setData((prev: any) => (selFY ? prev : null)))
      .finally(() => { if (alive) { setLoading(false); setReloading(false); } });
    return () => { alive = false; };
  }, [user, selFY]);

  const donut = useMemo(() => {
    const sb: Record<string, number> = data?.fyStatusBreakdown || data?.statusBreakdown || {};
    return STATUS_GROUPS.map((g) => ({
      label: g.label, color: g.color,
      value: g.key === "Rejected" ? (sb["Rejected by Manager"] || 0) + (sb["Rejected by Stock"] || 0) : sb[g.key] || 0,
    }));
  }, [data]);

  if (loading) return <Spinner label="กำลังโหลดแดชบอร์ด…" />;
  if (!data) return <EmptyState title="โหลดข้อมูลไม่สำเร็จ" hint="ตรวจสอบการเชื่อมต่อเซิร์ฟเวอร์และ Supabase" icon={<AlertTriangle className="h-6 w-6" />} />;

  const isStaff = ["Admin", "Manager", "Staff"].includes(user.role);
  const approvalsOr = (fallback: string) => (isStaff ? "approvals" : fallback);
  const fy: number = data.fiscalYear;
  const todayFY: number = data.todayFiscalYear ?? fy;
  const isCurrentFY = fy === todayFY;
  const fyOptions = Array.from({ length: 5 }, (_, i) => todayFY - i);
  const donutTotal = donut.reduce((s, d) => s + d.value, 0);
  const idx: number = data.currentMonthIdx ?? 0;
  const cur: number[] = (data.monthly || []).map((m: any) => m.dispensed || 0);
  const prev: number[] = (data.monthlyPrev || []).map((m: any) => m.dispensed || 0);
  const sumCur = cur.slice(0, idx + 1).reduce((s, v) => s + v, 0);
  const sumPrevSame = prev.slice(0, idx + 1).reduce((s, v) => s + v, 0);
  const diffPct = sumPrevSame > 0 ? ((sumCur - sumPrevSame) / sumPrevSame) * 100 : null;
  const todayTh = new Date().toLocaleDateString("th-TH", { day: "numeric", month: "long", year: "numeric" });

  const kpis = isStaff
    ? [
        { icon: <UserCheck className="h-6 w-6" />, label: "รออนุมัติ (หัวหน้างาน)", value: fmtNumber(data.pendingManager), unit: "ใบ", hint: `รอดำเนินการทั้งหมด ${fmtNumber(data.waitingCount)} ใบ`, from: "var(--brand)", to: "color-mix(in srgb, var(--brand) 60%, #000)", tab: "approvals" },
        { icon: <PackageCheck className="h-6 w-6" />, label: "รอจ่ายพัสดุ", value: fmtNumber(data.pendingStock), unit: "ใบ", hint: `จ่ายบางส่วน ${fmtNumber(data.partiallyCompleted)} ใบ`, from: "#fbbf24", to: "#d97706", tab: "approvals" },
        { icon: <PackageX className="h-6 w-6" />, label: "รายการค้างจ่าย (Backorder)", value: fmtNumber(data.backorderItems), unit: "รายการ", hint: `ใน ${fmtNumber(data.backorderRequisitions)} ใบเบิก`, from: "#fb923c", to: "#dc2626", tab: "approvals" },
        { icon: <ShoppingCart className="h-6 w-6" />, label: "วัสดุต่ำกว่าจุดสั่งซื้อ", value: fmtNumber(data.lowStockCount), unit: "รายการ", hint: `หมดสต๊อก ${fmtNumber(data.outOfStockCount)} · ทั้งคลัง ${fmtNumber(data.totalItems)} รายการ`, from: "#2dd4bf", to: "#0f766e", tab: "purchasing" },
      ]
    : [
        { icon: <ClipboardList className="h-6 w-6" />, label: `ใบเบิกของฉัน ปีงบ ${fy}`, value: fmtNumber(data.fyRequisitions), unit: "ใบ", hint: isCurrentFY ? `เดือนนี้ ${fmtNumber(data.monthRequisitions)} ใบ` : `ทั้งปีงบ ${fy}`, from: "var(--brand)", to: "color-mix(in srgb, var(--brand) 60%, #000)", tab: "history" },
        { icon: <Clock className="h-6 w-6" />, label: "รออนุมัติ (หัวหน้างาน)", value: fmtNumber(data.pendingManager), unit: "ใบ", hint: "รอหัวหน้างานพิจารณา", from: "#fbbf24", to: "#d97706", tab: "history" },
        { icon: <Truck className="h-6 w-6" />, label: "รอจ่ายพัสดุ", value: fmtNumber(data.pendingStock + data.partiallyCompleted), unit: "ใบ", hint: `ค้างจ่าย ${fmtNumber(data.backorderItems)} รายการ`, from: "#fb923c", to: "#dc2626", tab: "history" },
        { icon: <CheckCircle2 className="h-6 w-6" />, label: "เสร็จสิ้น", value: fmtNumber(data.completed), unit: "ใบ", hint: `ทั้งหมด ${fmtNumber(data.totalRequisitions)} ใบ`, from: "#2dd4bf", to: "#0f766e", tab: "history" },
      ];

  const steps = [
    { title: "สร้างใบเบิก", value: isCurrentFY ? data.monthRequisitions : data.fyRequisitions, unit: isCurrentFY ? "ใบ เดือนนี้" : `ใบ ปีงบ ${fy}`, icon: <FilePlus2 className="h-5 w-5" />, tab: "requisition" },
    { title: "หัวหน้างานอนุมัติ", value: data.pendingManager, unit: "ใบ รออนุมัติ", icon: <UserCheck className="h-5 w-5" />, tab: approvalsOr("history") },
    { title: "เจ้าหน้าที่จ่ายพัสดุ", value: data.pendingStock, unit: "ใบ รอจ่าย", icon: <Truck className="h-5 w-5" />, tab: approvalsOr("history") },
    { title: "ค้างจ่าย / จ่ายบางส่วน", value: data.partiallyCompleted, unit: "ใบ", icon: <PackageX className="h-5 w-5" />, tab: approvalsOr("history") },
    { title: "เสร็จสิ้น", value: data.completed, unit: "ใบ", icon: <CheckCircle2 className="h-5 w-5" />, tab: "history" },
    ...(isStaff
      ? [
          { title: "คลังพัสดุ", value: data.totalItems, unit: "รายการ", icon: <Boxes className="h-5 w-5" />, tab: "inventory" },
          { title: "จุดสั่งซื้ออัตโนมัติ", value: data.lowStockCount, unit: "รายการ ต้องสั่งซื้อ", icon: <ShoppingCart className="h-5 w-5" />, tab: "purchasing" },
          { title: "รับวัสดุเข้าคลัง", value: data.outOfStockCount, unit: "รายการ หมดสต๊อก", icon: <PackagePlus className="h-5 w-5" />, tab: "goods-receipt" },
        ]
      : [
          { title: "คลังพัสดุ", value: data.totalItems, unit: "รายการ", icon: <Boxes className="h-5 w-5" />, tab: "inventory" },
          { title: "ประวัติใบเบิก", value: data.totalRequisitions, unit: "ใบ ทั้งหมด", icon: <HistoryIcon className="h-5 w-5" />, tab: "history" },
          { title: "ประกาศข่าวสาร", value: "", unit: "ดูประกาศล่าสุด", icon: <Megaphone className="h-5 w-5" />, tab: "announcements" },
        ]),
  ];

  return (
    <div>
      <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h1 className="m-0 text-2xl font-bold tracking-tight text-slate-800">สวัสดี, {user.name}</h1>
          <p className="mt-1 text-sm text-slate-500">{ROLE_TH[user.role] || user.role} · แผนก {user.department} · {todayTh}</p>
        </div>
        <label className="flex items-center gap-2 text-sm text-slate-500">
          {reloading && <Loader2 className="h-4 w-4 animate-spin text-brand" />}
          <span className="whitespace-nowrap">ปีงบประมาณ</span>
          <select value={fy} onChange={(e) => setSelFY(Number(e.target.value))} title="เปลี่ยนปีงบประมาณของแดชบอร์ด"
            className="cursor-pointer rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-800 shadow-sm outline-none focus:border-brand-400 focus:ring-2 focus:ring-brand-100">
            {fyOptions.map((y) => <option key={y} value={y}>{y}{y === todayFY ? " (ปัจจุบัน)" : ""}</option>)}
          </select>
        </label>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {kpis.map((k) => <Kpi key={k.label} {...k} onClick={() => go(k.tab)} />)}
      </div>

      {isStaff && data.stockByCategory?.length > 0 && <StockOverview categories={data.stockByCategory} onOpenInventory={() => go("inventory")} />}

      <div className="mt-4 grid grid-cols-1 gap-4 xl:grid-cols-12">
        <Card className="p-5 xl:col-span-5">
          <div className="flex flex-wrap items-baseline gap-2">
            <h3 className="m-0 text-base font-bold text-slate-800">มูลค่าจ่ายพัสดุสะสม</h3>
            <span className="text-xs text-slate-400">ปีงบ {fy} เทียบปีงบ {fy - 1}</span>
          </div>
          <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600">
            <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-brand" />ปีงบ {fy} <b>{compact(sumCur)} บาท</b></span>
            <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-amber-400" />ปีงบ {fy - 1} ช่วงเดียวกัน <b>{compact(sumPrevSame)} บาท</b></span>
            {diffPct !== null && <span className={diffPct >= 0 ? "text-emerald-600" : "text-rose-600"}>ส่วนต่าง {diffPct >= 0 ? "+" : ""}{diffPct.toFixed(1)}%</span>}
          </div>
          <div className="mt-3"><ValueLineChart cur={cur} prev={prev} currentIdx={idx} months={fyMonths(data.fiscalStartMonth)} /></div>
        </Card>

        <Card className="p-5 xl:col-span-4">
          <div className="mb-5 flex items-baseline gap-2">
            <h3 className="m-0 text-base font-bold text-slate-800">สถานะใบเบิก</h3>
            <span className="text-xs text-slate-400">{isStaff ? "ทั้งระบบ" : "ของฉัน"} · ปีงบ {fy}</span>
          </div>
          <StatusDonut data={donut} onClick={() => go(approvalsOr("history"))} />
          {donutTotal > 0 && (
            <div className="mt-6 grid grid-cols-3 gap-3 border-t border-slate-100 pt-5 text-center">
              <div><div className="text-xl font-bold text-brand-700">{((donut[3].value / donutTotal) * 100).toFixed(1)}%</div><div className="text-[11px] text-slate-500">เสร็จสิ้น</div></div>
              <div><div className="text-xl font-bold text-amber-600">{fmtNumber(donut[0].value + donut[1].value + donut[2].value)}</div><div className="text-[11px] text-slate-500">รอดำเนินการ</div></div>
              <div><div className="text-xl font-bold text-slate-500">{fmtNumber(donut[4].value)}</div><div className="text-[11px] text-slate-500">ปฏิเสธ</div></div>
            </div>
          )}
        </Card>

        <Card className="p-5 xl:col-span-3 xl:row-span-2">
          <h3 className="m-0 mb-3 flex items-center gap-2 text-base font-bold text-slate-800"><CalendarDays className="h-[18px] w-[18px] text-brand" />ปฏิทินใบเบิก</h3>
          <ActivityCalendar events={data.calendar || {}} />

          <div className="mt-6 border-t border-slate-100 pt-5">
            <div className="mb-3 flex items-baseline gap-2">
              <h3 className="m-0 text-base font-bold text-slate-800">รอดำเนินการ</h3>
              <span className="text-xs text-slate-400">เก่าสุดก่อน · {fmtNumber(data.waitingCount)} ใบ</span>
            </div>
            {data.upcoming?.length ? (
              <div className="flex flex-col gap-2">
                {data.upcoming.map((r: any) => {
                  const d = new Date(r.createdAt);
                  const s = STATUS_STYLES[r.status] || { bg: "#f1f5f9", color: "#475569" };
                  const late = r.waitingDays >= 3;
                  return (
                    <button type="button" key={r.id} onClick={() => go(approvalsOr("history"))} className="flex w-full cursor-pointer items-center gap-3 rounded-xl border-none bg-transparent p-2 text-left hover:bg-slate-50">
                      <div className="flex h-11 w-11 shrink-0 flex-col items-center justify-center rounded-xl bg-brand-50 text-brand-700">
                        <span className="text-base leading-none font-bold">{d.getDate()}</span>
                        <span className="text-[10px]">{TH_MONTHS_SHORT[d.getMonth()]}</span>
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="truncate font-mono text-xs font-semibold text-slate-700">{r.id}</div>
                        <div className="truncate text-[11px] text-slate-400">{r.requestorName}{r.department ? ` · ${r.department}` : ""}</div>
                        <span className="mt-0.5 inline-block rounded-full px-1.5 text-[10px] font-semibold" style={{ background: s.bg, color: s.color }}>{statusLabel(r.status)}</span>
                      </div>
                      <div className={`shrink-0 text-right text-xs font-semibold ${late ? "text-rose-600" : "text-slate-500"}`}>{r.waitingDays === 0 ? "วันนี้" : `รอ ${r.waitingDays} วัน`}</div>
                    </button>
                  );
                })}
              </div>
            ) : <div className="py-6 text-center text-sm text-slate-400">ไม่มีใบเบิกค้างดำเนินการ</div>}
          </div>
        </Card>

        <Card className="p-5 xl:col-span-9">
          <div className="mb-4 flex items-baseline gap-2">
            <h3 className="m-0 text-base font-bold text-slate-800">ขั้นตอนการเบิกจ่าย</h3>
            <span className="text-xs text-slate-400">กดเพื่อเปิดหน้านั้น</span>
          </div>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            {steps.map((s, i) => (
              <StepTile key={s.title} step={i + 1} title={s.title} value={s.value === "" ? "→" : fmtNumber(s.value)} unit={s.unit} icon={s.icon} onClick={() => go(s.tab)} />
            ))}
          </div>
        </Card>
      </div>

      {isStaff && (
        <Card className="mt-4 p-5">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-baseline gap-2">
              <h3 className="m-0 flex items-center gap-2 text-base font-bold text-slate-800"><Building2 className="h-[18px] w-[18px] text-brand" />หน่วยงานที่เบิกพัสดุ</h3>
              <span className="text-xs text-slate-400">ปีงบ {fy} · เรียงตามมูลค่าจ่ายสูงสุด{data.departmentCount > 10 ? ` · 10 อันดับแรกจาก ${fmtNumber(data.departmentCount)} หน่วยงาน` : ""}</span>
            </div>
            <div className="flex items-center gap-4">
              <span className="text-xs text-slate-500">รวมทั้งปีงบ <b className="text-slate-800">{fmtBaht(data.departmentTotal || 0)}</b> บาท</span>
              <button type="button" onClick={() => go("reports")} className="flex cursor-pointer items-center gap-1 border-none bg-transparent text-xs font-semibold text-brand-700 hover:underline">ดูรายงาน <ArrowUpRight className="h-3.5 w-3.5" /></button>
            </div>
          </div>
          {data.departmentRanking?.length ? <DepartmentRanking rows={data.departmentRanking} total={data.departmentTotal || 0} /> : <div className="py-6 text-center text-sm text-slate-400">ยังไม่มีการเบิกในปีงบนี้</div>}
        </Card>
      )}

      <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Card className="p-5 lg:col-span-2">
          <div className="mb-4 flex items-center justify-between">
            <h3 className="m-0 text-base font-bold text-slate-800">ใบเบิกล่าสุด</h3>
            <button type="button" onClick={() => go("history")} className="flex cursor-pointer items-center gap-1 border-none bg-transparent text-xs font-semibold text-brand-700 hover:underline">ดูทั้งหมด <ArrowUpRight className="h-3.5 w-3.5" /></button>
          </div>
          {data.recentRequisitions?.length ? (
            <div className="flex flex-col divide-y divide-slate-100">
              {data.recentRequisitions.map((r: any) => {
                const s = STATUS_STYLES[r.status] || { bg: "#f1f5f9", color: "#475569" };
                return (
                  <div key={r.id} className="flex items-center justify-between py-2.5">
                    <div>
                      <div className="font-mono text-xs font-semibold text-slate-700">{r.id}</div>
                      <div className="text-xs text-slate-400">{r.requestorName} · {fmtDateTime(r.createdAt)}</div>
                    </div>
                    <Badge bg={s.bg} color={s.color}>{statusLabel(r.status)}</Badge>
                  </div>
                );
              })}
            </div>
          ) : <EmptyState title="ยังไม่มีใบเบิก" />}
        </Card>

        {isStaff && (
          <Card className="p-5">
            <div className="mb-4 flex items-center justify-between">
              <h3 className="m-0 text-base font-bold text-slate-800">วัสดุใกล้หมด</h3>
              <button type="button" onClick={() => go("purchasing")} className="flex cursor-pointer items-center gap-1 border-none bg-transparent text-xs font-semibold text-brand-700 hover:underline">สั่งซื้อ <ArrowUpRight className="h-3.5 w-3.5" /></button>
            </div>
            {data.lowStockItems?.length ? (
              <div className="flex flex-col divide-y divide-slate-100">
                {data.lowStockItems.map((i: any) => (
                  <div key={i.id} className="flex items-center justify-between py-2.5">
                    <div className="min-w-0">
                      <div className="truncate text-sm font-medium text-slate-700">{i.name}</div>
                      <div className="font-mono text-[11px] text-slate-400">{i.code}</div>
                    </div>
                    <div className="text-right">
                      <div className="text-sm font-bold text-amber-600">{fmtNumber(i.quantity)}</div>
                      <div className="text-[11px] text-slate-400">ขั้นต่ำ {fmtNumber(i.minQuantity)}</div>
                    </div>
                  </div>
                ))}
              </div>
            ) : <EmptyState title="สต๊อกอยู่ในระดับปกติ" />}
          </Card>
        )}
      </div>
    </div>
  );
}
