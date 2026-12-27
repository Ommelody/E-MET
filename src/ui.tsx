import { createContext, useContext, useRef, useState, useCallback, type ReactNode } from "react";
import { X, Check, AlertTriangle, ChevronLeft, ChevronRight, Info, Loader2 } from "lucide-react";
import { fmtNumber } from "./lib/format";
import { fiscalRange, fiscalYearOptions, matchFiscalYear } from "./lib/fiscal";

/* ── ปุ่ม ─────────────────────────────────────────────────── */
export function Button({
  children, variant = "primary", size = "md", className = "", ...props
}: {
  children: ReactNode; variant?: "primary" | "ghost" | "danger" | "success" | "outline"; size?: "sm" | "md";
} & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  const base = "inline-flex items-center justify-center gap-2 rounded-lg font-semibold transition disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer border";
  const sizes = { sm: "px-3 py-1.5 text-xs", md: "px-4 py-2.5 text-sm" };
  const variants = {
    primary: "border-transparent bg-brand text-white hover:bg-brand-600 shadow-sm",
    success: "border-transparent bg-emerald-600 text-white hover:bg-emerald-700 shadow-sm",
    danger: "border-transparent bg-rose-600 text-white hover:bg-rose-700 shadow-sm",
    ghost: "border-transparent bg-transparent text-slate-600 hover:bg-slate-100",
    outline: "border-slate-200 bg-white text-slate-700 hover:bg-slate-50",
  };
  return (
    <button className={`${base} ${sizes[size]} ${variants[variant]} ${className}`} {...props}>
      {children}
    </button>
  );
}

/* ── การ์ด ─────────────────────────────────────────────────── */
export function Card({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <div className={`rounded-2xl border border-slate-200/70 bg-white shadow-[0_1px_3px_rgba(15,23,42,.04)] ${className}`}>{children}</div>;
}

/* ── ป้ายสถานะ ─────────────────────────────────────────────── */
export function Badge({ children, bg, color }: { children: ReactNode; bg: string; color: string }) {
  return <span className="inline-flex items-center whitespace-nowrap rounded-full px-2.5 py-1 text-[11px] font-semibold" style={{ background: bg, color }}>{children}</span>;
}

/* ── ช่องกรอก ─────────────────────────────────────────────── */
export const inputClass =
  "w-full rounded-lg border-[1.5px] border-slate-200 bg-slate-50/70 px-3 py-2.5 text-sm text-slate-800 outline-none transition focus:border-brand focus:bg-white focus:shadow-[0_0_0_3px_var(--color-brand-100)]";

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-xs font-semibold text-slate-600">{label}</span>
      {children}
    </label>
  );
}

/* ── เลือกปีงบประมาณ → เติมช่วงวันที่ให้ (1 ต.ค. – 30 ก.ย.) ───────── */
export function FiscalYearSelect({ start, end, onPick, className = "" }: {
  start: string; end: string; onPick: (start: string, end: string) => void; className?: string;
}) {
  const matched = matchFiscalYear(start, end);
  const years = fiscalYearOptions(5);
  if (matched && !years.includes(matched)) years.push(matched);
  return (
    <select className={inputClass + " " + className} value={matched ?? ""} title="เลือกปีงบประมาณ (1 ต.ค. – 30 ก.ย.)"
      onChange={(e) => { if (!e.target.value) return; const r = fiscalRange(Number(e.target.value)); onPick(r.start, r.end); }}>
      <option value="">ปีงบประมาณ: กำหนดเอง</option>
      {years.map((y) => <option key={y} value={y}>ปีงบประมาณ {y}</option>)}
    </select>
  );
}

/* ── รายการแบบการ์ด (มือถือ/แท็บเล็ต) ─────────────────────────
   จอเล็กกว่า lg (1024px) แสดงเป็นการ์ดแทนตาราง จะได้ไม่ต้องเลื่อนซ้าย-ขวา
   ใช้คู่กับ <TableWrap> ที่แสดงตารางเฉพาะจอใหญ่ */
/** bp = จอขนาดที่เริ่มแสดงตาราง (lg = 1024px, xl = 1280px สำหรับตารางที่มีหลายคอลัมน์) */
type Bp = "lg" | "xl";
const HIDE_AT: Record<Bp, string> = { lg: "lg:hidden", xl: "xl:hidden" };
const SHOW_AT: Record<Bp, string> = { lg: "lg:block", xl: "xl:block" };
export function CardList({ children, className = "", bp = "lg" }: { children: ReactNode; className?: string; bp?: Bp }) {
  return <div className={`grid grid-cols-1 gap-2.5 bg-slate-50/60 p-3 md:grid-cols-2 ${HIDE_AT[bp]} ${className}`}>{children}</div>;
}
export function ListCard({ children, className = "", onClick }: { children: ReactNode; className?: string; onClick?: () => void }) {
  return <div onClick={onClick} className={`min-w-0 rounded-xl border border-slate-200/80 bg-white p-3.5 shadow-[0_1px_2px_rgba(15,23,42,.04)] ${onClick ? "cursor-pointer active:bg-slate-50" : ""} ${className}`}>{children}</div>;
}
/** ป้ายชื่อ + ค่า ในการ์ด */
export function KV({ label, children, className = "" }: { label: string; children: ReactNode; className?: string }) {
  return (
    <div className={`min-w-0 ${className}`}>
      <div className="text-[11px] text-slate-400">{label}</div>
      <div className="break-words text-[13px] text-slate-700">{children}</div>
    </div>
  );
}
/** ตารางที่แสดงเฉพาะจอใหญ่ (lg ขึ้นไป) */
export function TableWrap({ children, className = "", bp = "lg" }: { children: ReactNode; className?: string; bp?: Bp }) {
  return <div className={`hidden overflow-x-auto ${SHOW_AT[bp]} ${className}`}>{children}</div>;
}

/* ── แบ่งหน้า ───────────────────────────────────────────────
   const pg = usePaging(rows.length, ตัวกรอง);
   pg.slice(rows).map(...)  แล้ววาง <Pager pg={pg} /> ไว้ท้ายตาราง */
const PAGE_SIZES = [10, 20, 50, 100];
const PAGE_SIZE_KEY = "emet.pageSize";
/** ค่าที่ผู้ใช้เคยเลือกในเครื่องนี้ ถ้ายังไม่เคย: มือถือ 10 (การ์ดสูงกว่าแถวตาราง) จอใหญ่กว่านั้น 20 */
const savedPageSize = () => {
  try { const n = Number(localStorage.getItem(PAGE_SIZE_KEY)); if (PAGE_SIZES.includes(n)) return n; } catch { /* ใช้ค่าเริ่มต้น */ }
  return window.innerWidth < 640 ? 10 : 20;
};

/** resetKey เปลี่ยน (เช่น เปลี่ยนตัวกรอง) = กลับไปหน้า 1 · fixedSize = ไม่ให้ผู้ใช้เลือกจำนวนต่อหน้า */
export function usePaging(total: number, resetKey?: unknown, fixedSize?: number) {
  const [userSize, setUserSize] = useState(savedPageSize);
  const [at, setAt] = useState({ key: resetKey, page: 1 });
  const size = fixedSize ?? userSize;
  const pages = Math.max(1, Math.ceil(total / size));
  // รายการลดลงระหว่างอยู่หน้าท้าย ๆ (ลบ/รับเข้าแล้ว) → ถอยมาหน้าสุดท้ายที่ยังมี
  const page = Object.is(at.key, resetKey) ? Math.min(at.page, pages) : 1;
  const start = (page - 1) * size;
  const setPage = (p: number) => setAt({ key: resetKey, page: p });
  return {
    total, page, pages, size, start, end: Math.min(start + size, total), setPage,
    slice: <T,>(rows: T[]) => rows.slice(start, start + size),
    // เปลี่ยนจำนวนต่อหน้าแล้วยังเห็นรายการแรกของหน้าเดิม
    setSize: fixedSize ? undefined : (n: number) => {
      setUserSize(n);
      setPage(Math.floor(start / n) + 1);
      try { localStorage.setItem(PAGE_SIZE_KEY, String(n)); } catch { /* ใช้ได้เฉพาะครั้งนี้ */ }
    },
  };
}

/** แถบเปลี่ยนหน้า วางเป็นลูกตัวสุดท้ายของกรอบรายการ (เปลี่ยนหน้าแล้วเลื่อนกลับไปต้นกรอบนั้น) */
export function Pager({ pg, unit = "รายการ", note, className = "border-t border-slate-100 px-4 py-3" }: {
  pg: ReturnType<typeof usePaging>; unit?: string; note?: ReactNode; className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const go = (p: number) => {
    pg.setPage(p);
    const list = ref.current?.parentElement;
    const scroller = list?.closest("#app-scroll");
    if (list && list.getBoundingClientRect().top < (scroller?.getBoundingClientRect().top ?? 0)) list.scrollIntoView({ block: "start" });
  };
  const selectClass = "cursor-pointer rounded-lg border border-slate-200 bg-white px-1.5 py-1.5 text-xs font-semibold text-slate-700 outline-none focus:border-brand";
  const arrowClass = "cursor-pointer rounded-lg border border-slate-200 bg-white p-2 text-slate-600 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40";
  return (
    <div ref={ref} className={`flex flex-wrap items-center justify-between gap-x-4 gap-y-2.5 text-xs text-slate-500 ${className}`}>
      <span>{pg.pages > 1 ? `${fmtNumber(pg.start + 1)}–${fmtNumber(pg.end)} จาก ${fmtNumber(pg.total)} ${unit}` : `รวม ${fmtNumber(pg.total)} ${unit}`}{note && <> · {note}</>}</span>
      {(pg.pages > 1 || (pg.setSize && pg.total > PAGE_SIZES[0])) && (
        <div className="flex flex-1 flex-wrap items-center justify-between gap-x-4 gap-y-2 sm:flex-none">
          {pg.setSize && (
            <label className="flex items-center gap-1.5">หน้าละ
              <select className={selectClass} value={pg.size} onChange={(e) => pg.setSize!(Number(e.target.value))}>
                {PAGE_SIZES.map((n) => <option key={n} value={n}>{n}</option>)}
              </select>
            </label>
          )}
          {pg.pages > 1 && (
            <div className="flex items-center gap-2">
              <button type="button" disabled={pg.page === 1} onClick={() => go(pg.page - 1)} aria-label="หน้าก่อน" className={arrowClass}><ChevronLeft className="h-4 w-4" /></button>
              <label className="flex items-center gap-1.5 whitespace-nowrap">หน้า
                <select className={selectClass} value={pg.page} onChange={(e) => go(Number(e.target.value))}>
                  {Array.from({ length: pg.pages }, (_, i) => <option key={i} value={i + 1}>{i + 1}</option>)}
                </select>
                / {fmtNumber(pg.pages)}
              </label>
              <button type="button" disabled={pg.page === pg.pages} onClick={() => go(pg.page + 1)} aria-label="หน้าถัดไป" className={arrowClass}><ChevronRight className="h-4 w-4" /></button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/* ── สถานะว่าง ─────────────────────────────────────────────── */
export function EmptyState({ icon, title, hint }: { icon?: ReactNode; title: string; hint?: string }) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 py-16 text-center">
      <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-slate-100 text-slate-400">{icon || <Info className="h-6 w-6" />}</div>
      <div className="text-sm font-semibold text-slate-700">{title}</div>
      {hint && <div className="max-w-xs text-xs text-slate-400">{hint}</div>}
    </div>
  );
}

export function Spinner({ label }: { label?: string }) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 py-16 text-slate-400">
      <Loader2 className="h-7 w-7 animate-spin" />
      {label && <span className="text-xs">{label}</span>}
    </div>
  );
}

/* ── Modal ─────────────────────────────────────────────────── */
export function Modal({ open, onClose, title, children, width = "max-w-lg" }: {
  open: boolean; onClose: () => void; title: string; children: ReactNode; width?: string;
}) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-slate-900/40 p-4 backdrop-blur-sm" style={{ paddingTop: "max(1rem, env(safe-area-inset-top))", paddingBottom: "max(1rem, env(safe-area-inset-bottom))" }} onClick={onClose}>
      <div className={`my-4 w-full ${width} rounded-2xl bg-white shadow-2xl sm:my-8`} onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between gap-3 border-b border-slate-100 px-4 py-3.5 sm:px-6 sm:py-4">
          <h3 className="m-0 min-w-0 text-base font-bold text-slate-800">{title}</h3>
          <button onClick={onClose} className="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg border-none bg-transparent text-slate-400 hover:bg-slate-100"><X className="h-4 w-4" /></button>
        </div>
        <div className="px-4 py-4 sm:px-6 sm:py-5">{children}</div>
      </div>
    </div>
  );
}

/* ── Toast ─────────────────────────────────────────────────── */
type Toast = { id: number; type: "success" | "error" | "info"; msg: string };
const ToastCtx = createContext<{ push: (t: Omit<Toast, "id">) => void }>({ push: () => {} });
export const useToast = () => useContext(ToastCtx);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const push = useCallback((t: Omit<Toast, "id">) => {
    const id = Date.now() + Math.random();
    setToasts((cur) => [...cur, { ...t, id }]);
    setTimeout(() => setToasts((cur) => cur.filter((x) => x.id !== id)), 3800);
  }, []);
  const icons = { success: <Check className="h-4 w-4" />, error: <AlertTriangle className="h-4 w-4" />, info: <Info className="h-4 w-4" /> };
  const colors = { success: "bg-emerald-600", error: "bg-rose-600", info: "bg-slate-800" };
  return (
    <ToastCtx.Provider value={{ push }}>
      {children}
      <div className="pointer-events-none fixed inset-x-4 z-[100] flex flex-col items-end gap-2 bottom-[calc(76px+env(safe-area-inset-bottom))] sm:inset-x-auto sm:right-6 lg:bottom-6">
        {toasts.map((t) => (
          <div key={t.id} className={`pointer-events-auto flex max-w-full items-center gap-2.5 rounded-xl ${colors[t.type]} px-4 py-3 text-sm font-medium text-white shadow-lg`} style={{ animation: "slideIn .2s ease" }}>
            {icons[t.type]}{t.msg}
          </div>
        ))}
      </div>
      <style>{`@keyframes slideIn{from{opacity:0;transform:translateX(20px)}to{opacity:1;transform:translateX(0)}}`}</style>
    </ToastCtx.Provider>
  );
}

/* ── หัวข้อหน้า ─────────────────────────────────────────────── */
export function PageHeader({ title, subtitle, action }: { title: string; subtitle?: string; action?: ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3 sm:mb-6 sm:gap-4">
      <div className="min-w-0">
        <h1 className="m-0 text-xl font-bold sm:text-2xl tracking-tight text-slate-800">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-slate-500">{subtitle}</p>}
      </div>
      {action}
    </div>
  );
}

/* ── โลโก้ระบบ (ชุดเดียวกับ favicon / ไอคอนแอป: กล่องพัสดุ + เครื่องหมายถูก) ── */
export function AppLogo({ className = "" }: { className?: string; strokeWidth?: number }) {
  return (
    <svg viewBox="96 92 336 336" className={className} aria-hidden="true">
      <g strokeLinejoin="round" strokeWidth={18}>
        <path d="M128 186 256 258v150l-128-72z" fill="#fff" fillOpacity={0.85} stroke="#fff" strokeOpacity={0.85} />
        <path d="M384 186 256 258v150l128-72z" fill="#fff" fillOpacity={0.65} stroke="#fff" strokeOpacity={0.65} />
        <path d="M256 114 384 186 256 258 128 186z" fill="#fff" stroke="#fff" />
        <path d="M174 160 210 140 338 212 302 232z" style={{ fill: "var(--brand)" }} fillOpacity={0.55} />
      </g>
      <circle cx="352" cy="352" r="78" style={{ fill: "var(--brand)" }} />
      <circle cx="352" cy="352" r="62" fill="#fff" />
      <path d="M322 354l22 22 40-42" fill="none" style={{ stroke: "var(--brand)" }} strokeWidth={22} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
