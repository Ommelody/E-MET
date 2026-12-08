import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Search, X, Loader2, MapPin, PackageSearch } from "lucide-react";
import { inventoryApi } from "./lib/api";

interface Hit { id: string; code: string; name: string; unit: string; quantity: number; minQuantity: number; location: string; }

const DEBOUNCE_MS = 300;
const cache = new Map<string, Hit[]>(); // จำผลค้นหาในรอบนี้ ลดการยิง API ซ้ำ

/** ช่องค้นหาวัสดุด่วนบนแถบบน: พิมพ์รหัสหรือชื่อ → แสดงคงเหลือ (on-hand) */
export default function QuickSearch({ onOpenInventory }: { onOpenInventory?: () => void }) {
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<Hit[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [open, setOpen] = useState(false); // dropdown ผลลัพธ์
  const [mobileOpen, setMobileOpen] = useState(false); // แถบค้นหาบนมือถือ
  const [active, setActive] = useState(-1);
  const inputRef = useRef<HTMLInputElement>(null);
  const mobileRef = useRef<HTMLInputElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const reqId = useRef(0);

  // ค้นหาแบบ debounce
  useEffect(() => {
    const term = q.trim();
    setActive(-1);
    if (!term) { setHits([]); setLoading(false); setError(""); return; }
    const key = term.toLowerCase();
    if (cache.has(key)) { setHits(cache.get(key)!); setLoading(false); setError(""); return; }
    setLoading(true);
    const id = ++reqId.current;
    const t = setTimeout(async () => {
      try {
        const data = (await inventoryApi.search(term)) as Hit[];
        cache.set(key, data);
        if (cache.size > 100) cache.delete(cache.keys().next().value as string);
        if (id === reqId.current) { setHits(data); setError(""); }
      } catch (e: any) {
        if (id === reqId.current) { setHits([]); setError(e?.message || "ค้นหาไม่สำเร็จ"); }
      } finally {
        if (id === reqId.current) setLoading(false);
      }
    }, DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [q]);

  // คีย์ลัด "/" หรือ Ctrl/⌘+K เพื่อโฟกัสช่องค้นหา
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      const typing = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || (e.target as HTMLElement)?.isContentEditable;
      if ((e.key === "k" && (e.ctrlKey || e.metaKey)) || (e.key === "/" && !typing)) {
        e.preventDefault();
        if (window.matchMedia("(min-width: 768px)").matches) { inputRef.current?.focus(); setOpen(true); }
        else setMobileOpen(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // คลิกนอกกล่อง → ปิด dropdown
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => { if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  useEffect(() => { if (mobileOpen) setTimeout(() => mobileRef.current?.focus(), 30); }, [mobileOpen]);

  const close = () => { setOpen(false); setMobileOpen(false); };
  const clear = () => { setQ(""); setHits([]); };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") { if (q) clear(); else { close(); (e.target as HTMLInputElement).blur(); } }
    else if (e.key === "ArrowDown") { e.preventDefault(); setOpen(true); setActive((a) => Math.min(a + 1, hits.length - 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
  };

  const Results = () => {
    const term = q.trim();
    if (!term) return <div className="px-4 py-5 text-center text-[13px] text-slate-400">พิมพ์รหัสหรือชื่อวัสดุเพื่อดูยอดคงเหลือ</div>;
    if (error) return <div className="px-4 py-5 text-center text-[13px] text-rose-600">{error}</div>;
    if (loading && hits.length === 0) return <div className="flex items-center justify-center gap-2 px-4 py-5 text-[13px] text-slate-400"><Loader2 className="h-4 w-4 animate-spin" />กำลังค้นหา…</div>;
    if (hits.length === 0) return <div className="px-4 py-5 text-center text-[13px] text-slate-400">ไม่พบวัสดุ “{term}”</div>;
    return (
      <ul className="m-0 max-h-[60vh] list-none overflow-y-auto p-1.5">
        {hits.map((h, i) => {
          const out = h.quantity <= 0;
          const low = !out && h.minQuantity > 0 && h.quantity <= h.minQuantity;
          return (
            <li key={h.id} onMouseEnter={() => setActive(i)}
              className={`flex items-center gap-3 rounded-[10px] px-3 py-2.5 ${active === i ? "bg-brand-50" : ""}`}>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="shrink-0 rounded-md bg-slate-100 px-1.5 py-0.5 font-mono text-[11.5px] font-semibold text-slate-600">{h.code}</span>
                  {h.location && <span className="flex min-w-0 items-center gap-0.5 truncate text-[11.5px] text-slate-400"><MapPin className="h-3 w-3 shrink-0" />{h.location}</span>}
                </div>
                <div className="mt-0.5 truncate text-[13.5px] font-medium text-slate-800" title={h.name}>{h.name}</div>
              </div>
              <div className="shrink-0 text-right">
                <div className={`text-[15px] font-bold tabular-nums ${out ? "text-rose-600" : low ? "text-amber-600" : "text-brand-800"}`}>{h.quantity.toLocaleString("th-TH")}</div>
                <div className="text-[11px] text-slate-400">{out ? "หมด" : low ? "ใกล้หมด" : "คงเหลือ"} · {h.unit || "-"}</div>
              </div>
            </li>
          );
        })}
      </ul>
    );
  };

  const Footer = () => onOpenInventory ? (
    <button onClick={() => { close(); onOpenInventory(); }}
      className="flex w-full cursor-pointer items-center justify-center gap-1.5 border-x-0 border-b-0 border-t border-solid border-slate-100 bg-white py-2.5 text-[12.5px] font-medium text-brand-800 hover:bg-brand-50">
      <PackageSearch className="h-4 w-4" />ไปหน้าคลังพัสดุ
    </button>
  ) : null;

  return (
    <>
      {/* จอใหญ่: ช่องค้นหาในแถบบน */}
      <div ref={boxRef} className="relative hidden w-full max-w-[360px] md:block">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
        <input ref={inputRef} value={q} onChange={(e) => { setQ(e.target.value); setOpen(true); }} onFocus={() => setOpen(true)} onKeyDown={onKeyDown}
          placeholder="ค้นหาวัสดุ (รหัส / ชื่อ)" aria-label="ค้นหาวัสดุด่วน"
          className="h-9 w-full rounded-[10px] border border-slate-200 bg-slate-50 pl-9 pr-14 text-[13px] text-slate-700 outline-none transition placeholder:text-slate-400 focus:border-brand focus:bg-white focus:shadow-[0_0_0_3px_var(--color-brand-100)]" />
        {q ? (
          <button onClick={() => { clear(); inputRef.current?.focus(); }} aria-label="ล้างคำค้น" className="absolute right-2 top-1/2 flex h-6 w-6 -translate-y-1/2 cursor-pointer items-center justify-center rounded-md border-none bg-transparent text-slate-400 hover:text-slate-600">
            {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <X className="h-4 w-4" />}
          </button>
        ) : (
          <kbd className="pointer-events-none absolute right-2.5 top-1/2 hidden -translate-y-1/2 rounded border border-slate-200 bg-white px-1.5 text-[10.5px] font-sans text-slate-400 lg:block">/</kbd>
        )}
        {open && (
          <div className="absolute left-0 right-0 top-11 z-50 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-[0_18px_40px_-12px_rgba(15,23,42,.25)]">
            <Results /><Footer />
          </div>
        )}
      </div>

      {/* มือถือ: ปุ่มไอคอน → แถบค้นหาเต็มความกว้าง */}
      <button onClick={() => setMobileOpen(true)} title="ค้นหาวัสดุ" aria-label="ค้นหาวัสดุ"
        className="flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-[10px] border-none bg-transparent text-slate-500 transition hover:bg-brand-50 hover:text-brand-800 md:hidden">
        <Search className="h-[18px] w-[18px]" />
      </button>
      {/* portal ไป body: header ใช้ backdrop-blur ซึ่งทำให้ position:fixed ถูกจำกัดในกรอบ header */}
      {mobileOpen && createPortal(
        <div className="fixed inset-0 z-50 md:hidden">
          <div className="absolute inset-0 bg-slate-900/45" onClick={close} />
          <div className="absolute inset-x-0 top-0 bg-white shadow-xl" style={{ paddingTop: "env(safe-area-inset-top, 0px)" }}>
            <div className="flex items-center gap-2 border-b border-slate-100 px-3 py-2.5">
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input ref={mobileRef} value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={onKeyDown}
                  placeholder="ค้นหาวัสดุ (รหัส / ชื่อ)" aria-label="ค้นหาวัสดุด่วน" enterKeyHint="search"
                  className="h-10 w-full rounded-[10px] border border-slate-200 bg-slate-50 pl-9 pr-9 text-base text-slate-700 outline-none focus:border-brand focus:bg-white" />
                {q && (
                  <button onClick={() => { clear(); mobileRef.current?.focus(); }} aria-label="ล้างคำค้น" className="absolute right-2 top-1/2 flex h-6 w-6 -translate-y-1/2 cursor-pointer items-center justify-center border-none bg-transparent text-slate-400">
                    {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <X className="h-4 w-4" />}
                  </button>
                )}
              </div>
              <button onClick={close} className="cursor-pointer border-none bg-transparent px-1 text-sm font-medium text-brand-800">ปิด</button>
            </div>
            <Results /><Footer />
          </div>
        </div>,
        document.body
      )}
    </>
  );
}
