import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Search, X, Loader2, MapPin, PackageSearch, ImageOff, Tag, Ruler, AlertTriangle, Hand, Coins, Clock, SlidersHorizontal } from "lucide-react";
import { inventoryApi } from "./lib/api";
import { openStockAdjust, useStockChanged } from "./lib/stockEvents";
import { Modal } from "./ui";
import { fmtBaht, fmtDateTime } from "./lib/format";

interface Hit { id: string; code: string; name: string; unit: string; quantity: number; minQuantity: number; location: string; active: boolean; }

const DEBOUNCE_MS = 300;
const cache = new Map<string, Hit[]>(); // จำผลค้นหาในรอบนี้ ลดการยิง API ซ้ำ

/** ช่องค้นหาวัสดุด่วนบนแถบบน: พิมพ์รหัสหรือชื่อ → แสดงคงเหลือ (on-hand) */
export default function QuickSearch({ onOpenInventory, canAdjust }: { onOpenInventory?: () => void; canAdjust?: boolean }) {
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<Hit[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [open, setOpen] = useState(false); // dropdown ผลลัพธ์
  const [mobileOpen, setMobileOpen] = useState(false); // แถบค้นหาบนมือถือ
  const [active, setActive] = useState(-1);
  const [detail, setDetail] = useState<Hit | null>(null); // ป็อบอัพรายละเอียด
  const inputRef = useRef<HTMLInputElement>(null);
  const mobileRef = useRef<HTMLInputElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const reqId = useRef(0);
  // ยอดเปลี่ยนแล้ว ผลค้นหาที่จำไว้ใช้ไม่ได้
  useStockChanged(() => { cache.clear(); setQ(""); setHits([]); });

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
  const openDetail = (h: Hit) => { setOpen(false); setMobileOpen(false); setDetail(h); };
  const clear = () => { setQ(""); setHits([]); };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") { if (q) clear(); else { close(); (e.target as HTMLInputElement).blur(); } }
    else if (e.key === "ArrowDown") { e.preventDefault(); setOpen(true); setActive((a) => Math.min(a + 1, hits.length - 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
    else if (e.key === "Enter") { const h = hits[active >= 0 ? active : 0]; if (h) openDetail(h); }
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
          const low = h.active && !out && h.minQuantity > 0 && h.quantity <= h.minQuantity;
          return (
            <li key={h.id} onMouseEnter={() => setActive(i)} onClick={() => openDetail(h)} role="button" tabIndex={-1} title="ดูรายละเอียด"
              className={`flex cursor-pointer items-center gap-3 rounded-[10px] px-3 py-2.5 ${active === i ? "bg-brand-50" : ""}`}>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="shrink-0 rounded-md bg-slate-100 px-1.5 py-0.5 font-mono text-[11.5px] font-semibold text-slate-600">{h.code}</span>
                  {h.location && <span className="flex min-w-0 items-center gap-0.5 truncate text-[11.5px] text-slate-400"><MapPin className="h-3 w-3 shrink-0" />{h.location}</span>}
                </div>
                <div className="mt-0.5 truncate text-[13.5px] font-medium text-slate-800" title={h.name}>{h.name}</div>
              </div>
              <div className="shrink-0 text-right">
                <div className={`text-[15px] font-bold tabular-nums ${out ? "text-rose-600" : low ? "text-amber-600" : "text-brand-800"}`}>{h.quantity.toLocaleString("th-TH")}</div>
                <div className="text-[11px] text-slate-400">{!h.active ? "Inactive" : out ? "หมด" : low ? "ใกล้หมด" : "คงเหลือ"} · {h.unit || "-"}</div>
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

      {detail && createPortal(
        <ItemDetail hit={detail} onClose={() => setDetail(null)}
          onAdjust={canAdjust ? () => { openStockAdjust({ itemId: detail.id, via: "ค้นหาด่วน" }); setDetail(null); } : undefined} onOpenInventory={onOpenInventory ? () => { setDetail(null); onOpenInventory(); } : undefined} />,
        document.body
      )}
    </>
  );
}

interface Detail extends Hit { category: string; maxIssueQuantity: number | null; unitPrice: number; updatedAt: string | null; imageUrl: string | null; }

/** ป็อบอัพรายละเอียดวัสดุ: แสดงข้อมูลจากผลค้นหาทันที แล้วโหลดส่วนที่เหลือ (รูป หมวด ราคา ฯลฯ) */
function ItemDetail({ hit, onClose, onOpenInventory, onAdjust }: { hit: Hit; onClose: () => void; onOpenInventory?: () => void; onAdjust?: () => void }) {
  const [d, setD] = useState<Detail | null>(null);
  const [err, setErr] = useState("");
  const [imgOk, setImgOk] = useState(true);

  useEffect(() => {
    let alive = true;
    inventoryApi.get(hit.id).then((x) => alive && setD(x)).catch((e) => alive && setErr(e?.message || "โหลดรายละเอียดไม่สำเร็จ"));
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => { alive = false; window.removeEventListener("keydown", onKey); };
  }, [hit.id]);

  const it = { ...hit, ...(d || {}) } as Partial<Detail> & Hit;
  const out = it.quantity <= 0;
  const low = it.active && !out && it.minQuantity > 0 && it.quantity <= it.minQuantity;
  const status = !it.active ? { t: "Inactive (เบิกไม่ได้)", c: "bg-slate-200 text-slate-600" } : out ? { t: "หมด", c: "bg-rose-50 text-rose-700" } : low ? { t: "ใกล้หมด", c: "bg-amber-50 text-amber-700" } : { t: "พร้อมเบิก", c: "bg-brand-50 text-brand-800" };
  const loadingVal = <span className="inline-block h-3.5 w-16 animate-pulse rounded bg-slate-100 align-middle" />;
  const v = (x: any) => (d ? x : err ? "-" : loadingVal);

  const Row = ({ icon: Icon, label, value }: { icon: any; label: string; value: any }) => (
    <div className="flex items-start gap-2.5 rounded-xl border border-slate-100 bg-slate-50/60 px-3 py-2.5">
      <Icon className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
      <div className="min-w-0">
        <div className="text-[11px] text-slate-400">{label}</div>
        <div className="break-words text-[13.5px] font-medium text-slate-700">{value}</div>
      </div>
    </div>
  );

  return (
    <Modal open onClose={onClose} title="รายละเอียดวัสดุ" width="max-w-xl">
      <div className="flex flex-col gap-4 sm:flex-row">
        <div className="flex h-28 w-full shrink-0 items-center justify-center overflow-hidden rounded-xl border border-slate-100 bg-slate-50 sm:h-32 sm:w-32">
          {d?.imageUrl && imgOk
            ? <img src={d.imageUrl} alt={it.name} onError={() => setImgOk(false)} className="h-full w-full object-contain" />
            : !d && !err ? <Loader2 className="h-5 w-5 animate-spin text-slate-300" />
            : <div className="flex flex-col items-center gap-1 text-[11px] text-slate-400"><ImageOff className="h-6 w-6" />ไม่มีรูป</div>}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-md bg-slate-100 px-1.5 py-0.5 font-mono text-[12px] font-semibold text-slate-600">{it.code}</span>
            <span className={`rounded-full px-2 py-0.5 text-[11.5px] font-semibold ${status.c}`}>{status.t}</span>
          </div>
          <div className="mt-1.5 text-[15.5px] font-semibold leading-snug text-slate-800">{it.name}</div>
          <div className="mt-3 flex items-end gap-1.5">
            <span className={`text-3xl font-bold tabular-nums leading-none ${out ? "text-rose-600" : low ? "text-amber-600" : "text-brand-800"}`}>{it.quantity.toLocaleString("th-TH")}</span>
            <span className="pb-0.5 text-sm text-slate-500">{it.unit || ""} คงเหลือ</span>
          </div>
        </div>
      </div>

      {err && <div className="mt-4 rounded-lg bg-rose-50 px-3 py-2 text-[13px] text-rose-700">{err}</div>}

      <div className="mt-4 grid grid-cols-2 gap-2">
        <Row icon={MapPin} label="ที่จัดเก็บ" value={it.location || "-"} />
        <Row icon={Tag} label="หมวดหมู่" value={v(it.category || "-")} />
        <Row icon={Ruler} label="หน่วยนับ" value={it.unit || "-"} />
        <Row icon={AlertTriangle} label="จุดสั่งซื้อ (ขั้นต่ำ)" value={`${(it.minQuantity ?? 0).toLocaleString("th-TH")} ${it.unit || ""}`} />
        <Row icon={Hand} label="เบิกสูงสุด/ครั้ง" value={v(it.maxIssueQuantity == null ? "ไม่จำกัด" : `${it.maxIssueQuantity.toLocaleString("th-TH")} ${it.unit || ""}`)} />
        <Row icon={Coins} label="ราคา/หน่วย · มูลค่าคงเหลือ" value={v(`${fmtBaht(it.unitPrice ?? 0)} · ${fmtBaht((it.unitPrice ?? 0) * it.quantity)} บาท`)} />
        <Row icon={Clock} label="แก้ไขข้อมูลล่าสุด" value={v(it.updatedAt ? fmtDateTime(it.updatedAt) : "-")} />
      </div>

      <div className="mt-5 flex flex-wrap justify-end gap-2">
        {onAdjust && (
          <button onClick={onAdjust} className="flex cursor-pointer items-center gap-1.5 rounded-[10px] border border-slate-200 bg-white px-3.5 py-2 text-[13px] font-medium text-slate-700 hover:bg-slate-50">
            <SlidersHorizontal className="h-4 w-4" />ปรับยอด
          </button>
        )}
        {onOpenInventory && (
          <button onClick={onOpenInventory} className="flex cursor-pointer items-center gap-1.5 rounded-[10px] border border-slate-200 bg-white px-3.5 py-2 text-[13px] font-medium text-slate-700 hover:bg-slate-50">
            <PackageSearch className="h-4 w-4" />ไปหน้าคลังพัสดุ
          </button>
        )}
        <button onClick={onClose} className="cursor-pointer rounded-[10px] border-none bg-brand px-4 py-2 text-[13px] font-semibold text-white hover:opacity-90">ปิด</button>
      </div>
    </Modal>
  );
}
