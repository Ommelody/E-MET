import { useState } from "react";
import { AlertTriangle, ArrowUpRight, Warehouse } from "lucide-react";
import { fmtBaht, fmtNumber } from "../lib/format";
import { Card } from "../ui";

export interface StockCategory {
  category: string; value: number; items: number;
  inStock: number; outOfStock: number; inactive: number; noPrice: number;
  top: { id: string; code: string; name: string; unit: string; quantity: number; value: number }[];
}

const TOP_ITEMS = 8;
const MAX_ROWS = 6; // ประเภทที่เกินนี้ซ่อนไว้หลังปุ่ม "แสดงทั้งหมด"

const STOCK_STATES = [
  { key: "inStock", label: "มีของ", color: "var(--brand)" },
  { key: "outOfStock", label: "หมดสต๊อก", color: "color-mix(in srgb, var(--brand) 32%, #fff)" },
  { key: "inactive", label: "Inactive", color: "#94a3b8" },
] as const;

const sum = (rows: StockCategory[], key: "value" | "items" | "inStock" | "outOfStock" | "inactive" | "noPrice") => rows.reduce((s, r) => s + r[key], 0);
/** ความยาวแท่ง — ค่าที่น้อยมากแต่ไม่ใช่ 0 ยังเห็นเป็นขีดเล็ก ๆ */
const barWidth = (v: number, max: number) => (v > 0 ? `${Math.max(1, (v / max) * 100)}%` : "0%");

function Figure({ label, value, unit, className = "" }: { label: string; value: string; unit: string; className?: string }) {
  return (
    <div className={`min-w-0 ${className}`}>
      <div className="text-xs text-slate-500">{label}</div>
      <div className="mt-1 flex flex-wrap items-baseline gap-x-1.5">
        <span className="text-2xl leading-none font-bold text-slate-800">{value}</span>
        <span className="text-xs text-slate-500">{unit}</span>
      </div>
    </div>
  );
}

/* ── มูลค่าคงคลังและจำนวนรายการ แยกประเภทวัสดุ (ยอดปัจจุบัน ไม่ขึ้นกับปีงบที่เลือก) ── */
export default function StockOverview({ categories, onOpenInventory }: { categories: StockCategory[]; onOpenInventory: () => void }) {
  const [picked, setPicked] = useState("");
  const [showAll, setShowAll] = useState(false);

  // ประเภทที่เลือกอาจหายไปหลังโหลดข้อมูลใหม่ → กลับไปแสดงทุกประเภท
  const selected = categories.some((c) => c.category === picked) ? picked : "";
  const scope = selected ? categories.filter((c) => c.category === selected) : categories;
  const visible = showAll ? categories : categories.filter((c, i) => i < MAX_ROWS || c.category === selected);
  const toggle = (c: string) => setPicked(c === selected ? "" : c);

  const grandValue = sum(categories, "value");
  const maxValue = Math.max(1, ...categories.map((c) => c.value));
  const maxItems = Math.max(1, ...categories.map((c) => c.items));
  const noPrice = sum(scope, "noPrice");
  const inactive = sum(scope, "inactive");
  const states = STOCK_STATES.filter((s) => s.key !== "inactive" || sum(categories, "inactive") > 0);
  const top = scope.flatMap((c) => c.top).sort((a, b) => b.value - a.value).slice(0, TOP_ITEMS);
  const maxTop = Math.max(1, ...top.map((t) => t.value));

  const rowClass = (c: string) =>
    `-mx-2 block w-[calc(100%+1rem)] cursor-pointer rounded-lg border-none px-2 py-1.5 text-left transition ${c === selected ? "bg-brand-50" : "bg-transparent hover:bg-slate-50"} ${selected && c !== selected ? "opacity-45 hover:opacity-100" : ""}`;

  return (
    <Card className="mt-4 p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-x-2">
          <h3 className="m-0 flex items-center gap-2 text-base font-bold text-slate-800"><Warehouse className="h-[18px] w-[18px] text-brand" />มูลค่าวัสดุคงคลัง</h3>
          <span className="text-xs text-slate-400">ยอดคงเหลือปัจจุบัน × ราคาต่อหน่วย</span>
        </div>
        <div className="flex w-full items-center gap-4 sm:w-auto">
          <select value={selected} onChange={(e) => setPicked(e.target.value)} aria-label="เลือกประเภทวัสดุ"
            className="min-w-0 flex-1 cursor-pointer rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-800 outline-none focus:border-brand-400 focus:ring-2 focus:ring-brand-100 sm:max-w-64">
            <option value="">ทุกประเภทวัสดุ</option>
            {categories.map((c) => <option key={c.category} value={c.category}>{c.category}</option>)}
          </select>
          <button type="button" onClick={onOpenInventory} className="flex shrink-0 cursor-pointer items-center gap-1 border-none bg-transparent text-xs font-semibold text-brand-700 hover:underline">ดูคลังพัสดุ <ArrowUpRight className="h-3.5 w-3.5" /></button>
        </div>
      </div>

      <div className="mt-4 grid grid-cols-3 gap-4 rounded-xl bg-brand-50/60 p-4 lg:grid-cols-[1.6fr_1fr_1fr_1fr]">
        <Figure className="col-span-3 lg:col-span-1" label={selected ? `มูลค่า ${selected}` : "มูลค่าคงคลังทั้งหมด"} value={fmtBaht(sum(scope, "value"))} unit="บาท" />
        <Figure label="รายการพัสดุ" value={fmtNumber(sum(scope, "items"))} unit={inactive > 0 ? `รายการ (Inactive ${fmtNumber(inactive)})` : "รายการ"} />
        <Figure label="มีของในคลัง" value={fmtNumber(sum(scope, "inStock"))} unit="รายการ" />
        <Figure label="หมดสต๊อก" value={fmtNumber(sum(scope, "outOfStock"))} unit="รายการ" />
      </div>
      {noPrice > 0 && (
        <div className="mt-2.5 flex items-start gap-1.5 text-xs text-amber-700">
          <AlertTriangle className="mt-px h-3.5 w-3.5 shrink-0" />
          <span>มี {fmtNumber(noPrice)} รายการที่มีของแต่ราคาต่อหน่วยเป็น 0 มูลค่าจริงจึงสูงกว่าที่แสดง</span>
        </div>
      )}

      <div className="mt-5 grid grid-cols-1 gap-x-10 gap-y-7 xl:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-6">
          <section>
            <h4 className="m-0 mb-2 text-sm font-bold text-slate-700">มูลค่าแยกประเภท <span className="font-normal text-slate-400">(บาท)</span></h4>
            {visible.map((c) => (
              <button type="button" key={c.category} aria-pressed={c.category === selected} onClick={() => toggle(c.category)} className={rowClass(c.category)}>
                <span className="flex items-baseline justify-between gap-3 text-sm">
                  <span className="truncate text-slate-700">{c.category}</span>
                  <span className="shrink-0 font-bold text-slate-800">{fmtBaht(c.value)}<span className="ml-2 inline-block w-11 text-right text-[11px] font-normal text-slate-500">{(grandValue > 0 ? (c.value / grandValue) * 100 : 0).toFixed(1)}%</span></span>
                </span>
                <span className="mt-1.5 block h-3 rounded-r bg-slate-100"><span className="block h-full rounded-r bg-brand" style={{ width: barWidth(c.value, maxValue) }} /></span>
              </button>
            ))}
          </section>

          <section>
            <div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
              <h4 className="m-0 text-sm font-bold text-slate-700">จำนวนรายการแยกประเภท</h4>
              <div className="flex gap-3 text-[11px] text-slate-500">
                {states.map((s) => <span key={s.key} className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm" style={{ background: s.color }} />{s.label}</span>)}
              </div>
            </div>
            {visible.map((c) => (
              <button type="button" key={c.category} aria-pressed={c.category === selected} onClick={() => toggle(c.category)} className={rowClass(c.category)}
                title={states.map((s) => `${s.label} ${fmtNumber(c[s.key])}`).join(" · ")}>
                <span className="flex items-baseline justify-between gap-3 text-sm">
                  <span className="truncate text-slate-700">{c.category}</span>
                  <span className="shrink-0 text-[11px] text-slate-500">มีของ {fmtNumber(c.inStock)} จาก <b className="text-sm text-slate-800">{fmtNumber(c.items)}</b></span>
                </span>
                <span className="mt-1.5 flex h-3 gap-0.5" style={{ width: barWidth(c.items, maxItems) }}>
                  {states.filter((s) => c[s.key] > 0).map((s) => <span key={s.key} className="h-full min-w-[2px] last:rounded-r" style={{ flex: `${c[s.key]} 1 0`, background: s.color }} />)}
                </span>
              </button>
            ))}
          </section>

          {categories.length > MAX_ROWS && (
            <button type="button" onClick={() => setShowAll(!showAll)} className="cursor-pointer self-start border-none bg-transparent p-0 text-xs font-semibold text-brand-700 hover:underline">
              {showAll ? "แสดงน้อยลง" : `แสดงทั้งหมด ${fmtNumber(categories.length)} ประเภท`}
            </button>
          )}
        </div>

        <section className="min-w-0">
          <h4 className="m-0 mb-2 text-sm font-bold text-slate-700">พัสดุที่มีมูลค่าสูงสุด <span className="font-normal text-slate-400">{selected || "ทุกประเภท"}</span></h4>
          {top.length ? (
            <ol className="m-0 list-none p-0">
              {top.map((t) => (
                <li key={t.id} className="py-1.5" title={`${t.code} ${t.name}`}>
                  <div className="flex items-baseline justify-between gap-3 text-sm">
                    <span className="truncate text-slate-700">{t.name}</span>
                    <span className="shrink-0 font-bold text-slate-800">{fmtBaht(t.value)}</span>
                  </div>
                  <div className="mt-1.5 h-2 rounded-r bg-slate-100"><div className="h-full rounded-r bg-brand" style={{ width: barWidth(t.value, maxTop) }} /></div>
                  <div className="mt-1 truncate text-[11px] text-slate-400"><span className="font-mono">{t.code}</span> · คงเหลือ {fmtNumber(t.quantity)} {t.unit}</div>
                </li>
              ))}
            </ol>
          ) : <div className="py-10 text-center text-sm text-slate-400">ยังไม่มีพัสดุที่มีมูลค่าในประเภทนี้</div>}
        </section>
      </div>
    </Card>
  );
}
