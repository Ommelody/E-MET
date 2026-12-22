import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, Copy, FileSpreadsheet, Info, KeyRound, Plug, RefreshCw, Search } from "lucide-react";
import * as XLSX from "xlsx";
import { sapStockApi, type SapStock as SapStockData } from "../lib/api";
import { fmtDateTime, fmtNumber, todayISO } from "../lib/format";
import { Badge, Button, Card, CardList, EmptyState, inputClass, ListCard, Modal, PageHeader, Spinner, TableWrap, useToast } from "../ui";
import type { User } from "../types";

type RowStatus = "diff" | "match" | "notInSap" | "sapOnly";
interface Row {
  code: string;
  name: string;
  emetUnit: string;
  sapUnit: string;
  emetQty: number | null;
  sapQty: number | null;
  committed: number;
  onOrder: number;
  diff: number; // SAP - E-MET
  unitDiffers: boolean;
  status: RowStatus;
}

const STATUS: Record<RowStatus, { label: string; bg: string; color: string }> = {
  diff: { label: "ยอดไม่ตรง", bg: "#fef3c7", color: "#b45309" },
  match: { label: "ยอดตรงกัน", bg: "#d1fae5", color: "#047857" },
  notInSap: { label: "ไม่พบใน SAP", bg: "#ffe4e6", color: "#be123c" },
  sapOnly: { label: "มีเฉพาะใน SAP", bg: "#e0f2fe", color: "#0369a1" },
};
const FILTERS: (RowStatus | "all")[] = ["diff", "all", "match", "notInSap", "sapOnly"];
const MAX_SHOWN = 500;
/** เกินเวลานี้ถือว่ายอดเก่า (ตัวกลางตั้งไว้ทุก 30 นาที) */
const STALE_MS = 2 * 3600_000;

const norm = (s: string | null | undefined) => String(s ?? "").replace(/\s+/g, "").toLowerCase();
// ยอด SAP เป็นทศนิยมได้ — ปัดเศษที่เกิดจากการลบเลขทศนิยม
const round = (n: number) => Math.round(n * 1e4) / 1e4;
const signed = (n: number) => (n > 0 ? "+" : "") + fmtNumber(n);

function compare(data: SapStockData): Row[] {
  if (!data.snapshot) return [];
  const sap = new Map(data.snapshot.items.map((r) => [norm(r[0]), r]));
  const rows: Row[] = data.inventory.map((it) => {
    const key = norm(it.code);
    const s = sap.get(key);
    sap.delete(key);
    const emetQty = Number(it.quantity) || 0;
    const diff = s ? round(s[3] - emetQty) : 0;
    return {
      code: it.code, name: it.name, emetUnit: it.unit || "", sapUnit: s?.[2] || "",
      emetQty, sapQty: s ? s[3] : null, committed: s?.[4] ?? 0, onOrder: s?.[5] ?? 0, diff,
      unitDiffers: !!s && !!it.unit && !!s[2] && norm(it.unit) !== norm(s[2]),
      status: !s ? "notInSap" : diff === 0 ? "match" : "diff",
    };
  });
  for (const s of sap.values()) {
    rows.push({
      code: s[0], name: s[1], emetUnit: "", sapUnit: s[2], emetQty: null, sapQty: s[3],
      committed: s[4], onOrder: s[5], diff: 0, unitDiffers: false, status: "sapOnly",
    });
  }
  return rows.sort((a, b) => Math.abs(b.diff) - Math.abs(a.diff) || a.code.localeCompare(b.code));
}

export default function SapStock({ user }: { user: User }) {
  const toast = useToast();
  const [data, setData] = useState<SapStockData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState<RowStatus | "all">("diff");
  const [query, setQuery] = useState("");
  const [connOpen, setConnOpen] = useState(false);
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);

  const load = async () => {
    setLoading(true);
    setError("");
    try {
      setData(await sapStockApi.get());
    } catch (e: any) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => { load(); }, []);

  const rows = useMemo(() => (data ? compare(data) : []), [data]);
  const counts = useMemo(() => {
    const c = { all: rows.length, diff: 0, match: 0, notInSap: 0, sapOnly: 0, unit: 0 };
    rows.forEach((r) => { c[r.status]++; if (r.unitDiffers) c.unit++; });
    return c;
  }, [rows]);
  const shown = useMemo(() => {
    const q = norm(query);
    return rows.filter((r) => (filter === "all" || r.status === filter) && (!q || norm(r.code).includes(q) || norm(r.name).includes(q)));
  }, [rows, filter, query]);

  const snap = data?.snapshot;
  const stale = !!snap && Date.now() - new Date(snap.readAt).getTime() > STALE_MS;

  const exportExcel = () => {
    const ws = XLSX.utils.json_to_sheet(shown.map((r) => ({
      "รหัส": r.code, "ชื่อวัสดุ": r.name, "หน่วย (E-MET)": r.emetUnit, "หน่วย (SAP)": r.sapUnit,
      "คงเหลือ E-MET": r.emetQty ?? "", "คงเหลือ SAP": r.sapQty ?? "",
      "ส่วนต่าง (SAP − E-MET)": r.status === "diff" || r.status === "match" ? r.diff : "",
      "จองใน SAP": r.sapQty == null ? "" : r.committed, "กำลังสั่งซื้อใน SAP": r.sapQty == null ? "" : r.onOrder,
      "สถานะ": STATUS[r.status].label + (r.unitDiffers ? " (หน่วยไม่ตรง)" : ""),
    })));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "เทียบยอด SAP");
    XLSX.writeFile(wb, `THAMC_SAP_Compare_${todayISO()}.xlsx`);
  };

  const createToken = async () => {
    if (data?.connector && !window.confirm("สร้างรหัสใหม่แล้วรหัสเดิมจะใช้ไม่ได้ทันที ต้องการทำต่อหรือไม่")) return;
    setBusy(true);
    try {
      setToken((await sapStockApi.createToken()).token);
      await load();
    } catch (e: any) { toast.push({ type: "error", msg: e.message }); }
    finally { setBusy(false); }
  };
  const revokeToken = async () => {
    if (!window.confirm("ยกเลิกรหัสเชื่อมต่อแล้ว โปรแกรมตัวกลางจะส่งยอดเข้ามาไม่ได้อีก ต้องการทำต่อหรือไม่")) return;
    setBusy(true);
    try {
      await sapStockApi.revokeToken();
      setToken("");
      await load();
      toast.push({ type: "success", msg: "ยกเลิกรหัสเชื่อมต่อแล้ว" });
    } catch (e: any) { toast.push({ type: "error", msg: e.message }); }
    finally { setBusy(false); }
  };
  const copyToken = () => navigator.clipboard.writeText(token)
    .then(() => toast.push({ type: "success", msg: "คัดลอกแล้ว" }))
    .catch(() => toast.push({ type: "error", msg: "คัดลอกไม่ได้ กรุณาเลือกข้อความแล้วคัดลอกเอง" }));

  const unitText = (r: Row) => (r.unitDiffers ? `${r.emetUnit} / ${r.sapUnit}` : r.emetUnit || r.sapUnit);
  const diffText = (r: Row) => r.status === "diff" ? <b className={r.diff > 0 ? "text-emerald-600" : "text-rose-600"}>{signed(r.diff)}</b> : r.status === "match" ? "0" : "–";
  const qty = (n: number | null) => (n == null ? "–" : fmtNumber(n));
  const badges = (r: Row) => (
    <span className="inline-flex flex-wrap gap-1">
      <Badge {...STATUS[r.status]}>{STATUS[r.status].label}</Badge>
      {r.unitDiffers && <Badge bg="#f1f5f9" color="#475569">หน่วยไม่ตรง</Badge>}
    </span>
  );

  return (
    <div>
      <PageHeader
        title="เทียบยอด SAP"
        subtitle="ยอดคงเหลือที่อ่านจาก SAP เทียบกับยอดในระบบ — ดูอย่างเดียว ไม่เปลี่ยนยอดในระบบและไม่เขียนกลับไปที่ SAP"
        action={
          <div className="flex flex-wrap gap-2">
            {user.role === "Admin" && <Button size="sm" variant="outline" onClick={() => { setToken(""); setConnOpen(true); }}><Plug className="h-3.5 w-3.5" />การเชื่อมต่อ</Button>}
            <Button size="sm" variant="outline" onClick={load} disabled={loading}><RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />โหลดใหม่</Button>
          </div>
        }
      />

      {!data ? (
        <Card>{error ? <EmptyState icon={<AlertTriangle className="h-6 w-6" />} title="โหลดข้อมูลไม่สำเร็จ" hint={error} /> : <Spinner label="กำลังโหลด…" />}</Card>
      ) : !snap ? (
        <Card><EmptyState icon={<Plug className="h-6 w-6" />} title="ยังไม่ได้รับยอดจาก SAP"
          hint={user.role === "Admin" ? "กด “การเชื่อมต่อ” เพื่อสร้างรหัส แล้วติดตั้งโปรแกรมตัวกลางบนเครื่อง Windows ที่ต่อ SAP ได้" : "กรุณาติดต่อผู้ดูแลระบบให้ตั้งค่าการเชื่อมต่อ"} /></Card>
      ) : (
        <>
          <div className={`mb-4 flex items-start gap-2 rounded-xl border px-4 py-3 text-xs ${stale ? "border-amber-200 bg-amber-50 text-amber-800" : "border-slate-200 bg-white text-slate-600"}`}>
            {stale ? <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /> : <Info className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />}
            <div className="min-w-0">
              <div>อ่านจาก SAP เมื่อ <b>{fmtDateTime(snap.readAt)}</b> · คลัง <b>{snap.warehouse}</b> · ฐาน <b className="break-all">{snap.company}</b>{snap.companyName && ` (${snap.companyName})`}{stale && <b> — เกิน 2 ชั่วโมงแล้ว ตรวจสอบโปรแกรมตัวกลาง</b>}</div>
              <div className="mt-1 opacity-80">พัสดุที่จ่ายใน E-MET แล้วแต่ยังไม่ได้บันทึก Goods Issue ใน SAP จะทำให้ยอด SAP สูงกว่า{counts.unit > 0 && ` · มี ${fmtNumber(counts.unit)} รายการที่หน่วยนับไม่ตรงกัน ส่วนต่างของรายการเหล่านี้เทียบกันตรง ๆ ไม่ได้`}</div>
            </div>
          </div>

          <Card className="overflow-hidden">
            <div className="flex flex-col gap-2.5 border-b border-slate-100 px-4 py-3">
              <div className="flex flex-wrap gap-1.5">
                {FILTERS.map((k) => (
                  <button key={k} onClick={() => setFilter(k)}
                    className={`cursor-pointer rounded-full border px-3 py-1 text-xs font-semibold transition ${filter === k ? "border-brand bg-brand text-white" : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"}`}>
                    {k === "all" ? "ทั้งหมด" : STATUS[k].label} ({fmtNumber(counts[k])})
                  </button>
                ))}
              </div>
              <div className="flex gap-2">
                <div className="relative min-w-0 flex-1 sm:max-w-sm">
                  <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input className={inputClass + " pl-9"} placeholder="ค้นหารหัสหรือชื่อวัสดุ" value={query} onChange={(e) => setQuery(e.target.value)} />
                </div>
                <Button variant="success" className="shrink-0" onClick={exportExcel} disabled={!shown.length}><FileSpreadsheet className="h-4 w-4" />Export</Button>
              </div>
            </div>

            {!shown.length ? <EmptyState title="ไม่มีรายการตามเงื่อนไข" /> : (
              <>
                <CardList>
                  {shown.slice(0, MAX_SHOWN).map((r) => (
                    <ListCard key={r.status + r.code}>
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-sm font-semibold leading-snug text-slate-700">{r.name}</div>
                          <div className="font-mono text-[11px] text-indigo-600">{r.code}</div>
                        </div>
                        <div className="shrink-0">{badges(r)}</div>
                      </div>
                      <div className="mt-2 grid grid-cols-3 gap-2 rounded-lg bg-slate-50 px-3 py-2 text-xs">
                        <div><div className="text-[11px] text-slate-400">E-MET</div><div className="font-semibold text-slate-700">{qty(r.emetQty)}</div></div>
                        <div><div className="text-[11px] text-slate-400">SAP</div><div className="font-semibold text-slate-700">{qty(r.sapQty)}</div></div>
                        <div className="text-right"><div className="text-[11px] text-slate-400">ส่วนต่าง</div><div className="text-slate-700">{diffText(r)}</div></div>
                      </div>
                      <div className="mt-1.5 text-[11px] text-slate-400">หน่วย {unitText(r) || "–"}{r.sapQty != null && ` · จอง ${fmtNumber(r.committed)} · กำลังสั่ง ${fmtNumber(r.onOrder)}`}</div>
                    </ListCard>
                  ))}
                </CardList>
                <TableWrap>
                  <table className="w-full text-xs">
                    <thead><tr className="border-b border-slate-100 bg-slate-50/70 text-left font-semibold text-slate-500">
                      <th className="px-4 py-3">รหัส</th><th className="px-3 py-3">ชื่อวัสดุ</th><th className="px-3 py-3">หน่วย</th>
                      <th className="px-3 py-3 text-right">E-MET</th><th className="px-3 py-3 text-right">SAP</th>
                      <th className="px-3 py-3 text-right" title="SAP ลบ E-MET">ส่วนต่าง</th>
                      <th className="px-3 py-3 text-right">จองใน SAP</th><th className="px-3 py-3 text-right">กำลังสั่งซื้อ</th><th className="px-4 py-3">สถานะ</th>
                    </tr></thead>
                    <tbody className="divide-y divide-slate-50">
                      {shown.slice(0, MAX_SHOWN).map((r) => (
                        <tr key={r.status + r.code} className="hover:bg-slate-50/50">
                          <td className="whitespace-nowrap px-4 py-2.5 font-mono text-indigo-600">{r.code}</td>
                          <td className="px-3 py-2.5 text-slate-700">{r.name}</td>
                          <td className="px-3 py-2.5 text-slate-500">{unitText(r)}</td>
                          <td className="px-3 py-2.5 text-right text-slate-700">{qty(r.emetQty)}</td>
                          <td className="px-3 py-2.5 text-right font-semibold text-slate-700">{qty(r.sapQty)}</td>
                          <td className="px-3 py-2.5 text-right">{diffText(r)}</td>
                          <td className="px-3 py-2.5 text-right text-slate-500">{r.sapQty == null ? "–" : fmtNumber(r.committed)}</td>
                          <td className="px-3 py-2.5 text-right text-slate-500">{r.sapQty == null ? "–" : fmtNumber(r.onOrder)}</td>
                          <td className="px-4 py-2.5">{badges(r)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </TableWrap>
                {shown.length > MAX_SHOWN && <div className="border-t border-slate-100 px-4 py-2 text-xs text-slate-400">แสดง {MAX_SHOWN} จาก {fmtNumber(shown.length)} รายการ — ดูทั้งหมดได้จากปุ่ม Export</div>}
              </>
            )}
          </Card>
        </>
      )}

      <Modal open={connOpen} onClose={() => !busy && setConnOpen(false)} title="การเชื่อมต่อ SAP">
        <div className="space-y-3 text-sm text-slate-700">
          <p className="m-0 text-xs text-slate-500">โปรแกรมตัวกลางบนเครื่อง Windows ใช้รหัสนี้ส่งยอดเข้ามาที่ฐาน <b>{user.env === "demo" ? "Demo" : "Production"}</b> เท่านั้น รหัสของแต่ละฐานใช้แทนกันไม่ได้</p>
          {data?.connector ? (
            <div className="rounded-xl bg-slate-50 p-3 text-xs">รหัสที่ใช้อยู่ <b className="font-mono">{data.connector.hint}</b><br />สร้างโดย {data.connector.createdBy} เมื่อ {fmtDateTime(data.connector.createdAt)}</div>
          ) : (
            <div className="rounded-xl bg-slate-50 p-3 text-xs text-slate-500">ยังไม่มีรหัสเชื่อมต่อ</div>
          )}
          {token && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3">
              <div className="mb-1.5 text-xs font-semibold text-emerald-800">คัดลอกรหัสนี้ไปใส่ตอนตั้งค่าโปรแกรมตัวกลาง — จะแสดงครั้งนี้ครั้งเดียว</div>
              <div className="break-all rounded-lg bg-white p-2 font-mono text-xs">{token}</div>
              <Button size="sm" variant="outline" className="mt-2" onClick={copyToken}><Copy className="h-3.5 w-3.5" />คัดลอก</Button>
            </div>
          )}
          <div className="flex flex-wrap justify-end gap-2 pt-1">
            {data?.connector && <Button variant="outline" onClick={revokeToken} disabled={busy}>ยกเลิกรหัส</Button>}
            <Button onClick={createToken} disabled={busy}><KeyRound className="h-4 w-4" />{data?.connector ? "สร้างรหัสใหม่" : "สร้างรหัสเชื่อมต่อ"}</Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
