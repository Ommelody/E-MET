import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, ArrowRight, CheckCircle2, Info, PackagePlus, Plug, RefreshCw, Search, Settings2 } from "lucide-react";
import { sapItemsApi, type SapItemRow, type SapItems as SapItemsData } from "../lib/api";
import { fmtBaht, fmtDateTime, fmtNumber } from "../lib/format";
import { Badge, Button, Card, EmptyState, inputClass, Modal, PageHeader, Spinner, useToast, usePaging, Pager } from "../ui";
import { confirmDialog } from "../lib/dialog";
import type { User } from "../types";

type View = SapItemRow["status"] | "notInSap";
const VIEW: Record<View, { label: string; hint: string }> = {
  new: { label: "พัสดุใหม่", hint: "มีใน SAP แต่ยังไม่มีในคลังพัสดุ นำเข้าแล้วยอดคงเหลือเริ่มที่ 0 ราคาเริ่มจากต้นทุนเฉลี่ยใน SAP" },
  changed: { label: "ชื่อ/หมวดไม่ตรง", hint: "นำเข้าแล้วชื่อและหมวดหมู่ในคลังพัสดุจะเปลี่ยนตาม SAP ส่วนยอดและราคาคงเดิม" },
  unit: { label: "หน่วยไม่ตรง", hint: "ตรวจก่อนว่ายอดในคลังนับเป็นหน่วยของ SAP แล้ว เพราะนำเข้าจะเปลี่ยนชื่อหน่วย แต่ไม่แปลงจำนวนให้" },
  newInactive: { label: "Inactive ใน SAP", hint: "ยังไม่มีในคลังพัสดุ และ SAP ปิดใช้แล้ว ปกติไม่ต้องนำเข้า" },
  notInSap: { label: "ไม่พบใน SAP", hint: "อยู่ในหมวดเดียวกันในคลังพัสดุ แต่ SAP ไม่มีรหัสนี้ในกลุ่มที่ดึง" },
  same: { label: "ตรงกันแล้ว", hint: "รหัส ชื่อ หมวดหมู่ และหน่วยตรงกับ SAP" },
};
const VIEWS = Object.keys(VIEW) as View[];
const FIELD_LABEL = { name: "ชื่อ", category: "หมวด", unit: "หน่วย" };
/** เกินเวลานี้ถือว่าไม่ได้ดึงตามรอบ (ปกติทุก 30 นาที) */
const STALE_MS = 2 * 3600_000;

const norm = (s: string | null | undefined) => String(s ?? "").replace(/\s+/g, "").toLowerCase();

/** ข้อมูลพัสดุจาก SAP: เจ้าหน้าที่เลือกนำเข้าคลังพัสดุ จับคู่ด้วย Item Code */
export default function SapItems({ user }: { user: User }) {
  const toast = useToast();
  const canSet = user.role === "Admin" || user.role === "Manager";
  const [data, setData] = useState<SapItemsData | null>(null);
  const [error, setError] = useState("");
  const [view, setView] = useState<View>("new");
  const [query, setQuery] = useState("");
  const [group, setGroup] = useState("");
  const [stocked, setStocked] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [groupForm, setGroupForm] = useState<string[] | null>(null);

  const load = async () => {
    setError("");
    try {
      setData(await sapItemsApi.get());
      setPicked(new Set());
    } catch (e: any) { setError(e.message); }
  };
  useEffect(() => { load(); }, []);

  /** ทำงานกับเซิร์ฟเวอร์แล้วโหลดใหม่ */
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    try { await fn(); await load(); } catch (e: any) { toast.push({ type: "error", msg: e.message }); } finally { setBusy(false); }
  };

  const counts = useMemo(() => {
    const c: Record<View, number> = { new: 0, changed: 0, unit: 0, newInactive: 0, same: 0, notInSap: data?.notInSap.length ?? 0 };
    data?.rows.forEach((r) => c[r.status]++);
    return c;
  }, [data]);

  const matches = (code: string, name: string, category: string) => {
    const q = norm(query);
    return (!q || norm(code).includes(q) || norm(name).includes(q)) && (!group || category === group);
  };
  const rows = (data?.rows ?? []).filter((r) => r.status === view && matches(r.code, r.sap.name + (r.emet?.name ?? ""), r.sap.category) && (!stocked || r.sap.onHand > 0));
  const orphans = view === "notInSap" ? (data?.notInSap ?? []).filter((i) => matches(i.code, i.name, i.category)) : [];
  const total = view === "notInSap" ? orphans.length : rows.length;
  const pg = usePaging(total, `${view}|${query}|${group}|${stocked}`);
  const canPick = view !== "same" && view !== "notInSap";
  // เลือกค้างไว้แล้วเปลี่ยนตัวกรอง: นำเข้าเฉพาะที่ยังอยู่ในรายการที่กรอง
  const chosen = canPick ? rows.filter((r) => picked.has(r.code)) : [];

  const show = (v: View) => { setView(v); setPicked(new Set()); };
  const toggle = (rs: SapItemRow[], on: boolean) => setPicked((cur) => {
    const next = new Set(cur);
    rs.forEach((r) => (on ? next.add(r.code) : next.delete(r.code)));
    return next;
  });
  const apply = async () => {
    const what = view === "new" || view === "newInactive" ? `เพิ่มพัสดุใหม่ ${fmtNumber(chosen.length)} รายการเข้าคลังพัสดุ?`
      : view === "unit" ? `เปลี่ยนหน่วยของ ${fmtNumber(chosen.length)} รายการตาม SAP?\n\nจำนวนคงเหลือจะไม่ถูกแปลงให้`
        : `ปรับข้อมูล ${fmtNumber(chosen.length)} รายการตาม SAP?`;
    if (!(await confirmDialog(what, { ok: view === "new" || view === "newInactive" ? "เพิ่มเข้าคลัง" : "ปรับตาม SAP" }))) return;
    run(async () => {
      const r = await sapItemsApi.apply(chosen.map(({ code, sig }) => ({ code, sig })));
      if (r.added) toast.push({ type: "success", msg: `เพิ่มพัสดุใหม่แล้ว ${fmtNumber(r.added)} รายการ` });
      if (r.updated) toast.push({ type: "success", msg: `ปรับข้อมูลตาม SAP แล้ว ${fmtNumber(r.updated)} รายการ` });
      if (r.changed) toast.push({ type: "info", msg: `${fmtNumber(r.changed)} รายการมีการเปลี่ยนแปลงระหว่างนี้ กรุณาตรวจอีกครั้ง` });
    });
  };

  const toggleAuto = async () => {
    const on = !data!.auto;
    if (on && !(await confirmDialog(
      `เปิดนำเข้าพัสดุใหม่อัตโนมัติ?\n\nรหัสใหม่ในกลุ่มที่ดึงจะเข้าคลังพัสดุและเบิกได้ทุกรอบที่ดึงจาก SAP โดยยอดเริ่มที่ 0${counts.new ? `\nรวมพัสดุใหม่ที่รออยู่ตอนนี้ ${fmtNumber(counts.new)} รายการ` : ""}`,
      { ok: "เปิดใช้" },
    ))) return;
    run(async () => {
      await sapItemsApi.saveAuto(on);
      toast.push({ type: "success", msg: on ? "เปิดแล้ว มีผลในรอบดึงถัดไป" : "ปิดแล้ว พัสดุใหม่จะรอให้กดนำเข้า" });
    });
  };

  if (error && !data) return <Card><EmptyState icon={<AlertTriangle className="h-6 w-6" />} title="โหลดข้อมูลไม่สำเร็จ" hint={error} /></Card>;
  if (!data) return <Card><Spinner label="กำลังโหลด…" /></Card>;

  const snap = data.snapshot;
  const stale = !!snap && Date.now() - new Date(snap.readAt).getTime() > STALE_MS;
  const warn = stale || data.missingGroups.length > 0;
  // กลุ่มที่เลือกไว้แต่ไม่มีใน SAP ต้องแสดงด้วย เพื่อให้เอาออกได้
  const groupChoices = [...data.missingGroups, ...data.sapGroups];
  const isChosen = (g: string) => !!groupForm?.some((x) => norm(x) === norm(g));

  return (
    <div>
      <PageHeader
        title="พัสดุจาก SAP"
        subtitle="ข้อมูลพัสดุ (Item Master) จาก SAP จับคู่กับคลังพัสดุด้วยรหัส ยอดคงเหลือไม่เปลี่ยนตามข้อมูลนี้"
        action={
          <div className="flex flex-wrap gap-2">
            {canSet && snap && <Button size="sm" variant="outline" onClick={() => setGroupForm(data.groups)}><Settings2 className="h-3.5 w-3.5" />เลือกกลุ่มพัสดุ</Button>}
            <Button size="sm" variant="outline" onClick={() => run(async () => {})} disabled={busy}><RefreshCw className={`h-3.5 w-3.5 ${busy ? "animate-spin" : ""}`} />โหลดใหม่</Button>
          </div>
        }
      />
      {error && <Card className="mb-4 p-4 text-sm text-rose-700">{error}</Card>}

      {!snap ? (
        <Card><EmptyState icon={<Plug className="h-6 w-6" />} title="ยังไม่ได้รับข้อมูลพัสดุจาก SAP"
          hint={`ต้องใช้โปรแกรมตัวกลางรุ่น 1.4 ขึ้นไปบนเครื่อง Windows เมื่อติดตั้งแล้วข้อมูลจะเข้ามาในรอบดึงถัดไป กลุ่มที่จะดึง: ${data.groups.join(", ")}`} /></Card>
      ) : (
        <>
          <div className={`mb-4 flex items-start gap-2 rounded-xl border px-4 py-3 text-xs ${warn ? "border-amber-200 bg-amber-50 text-amber-800" : "border-slate-200 bg-white text-slate-600"}`}>
            {warn ? <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /> : <Info className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />}
            <div className="min-w-0">
              <div>อ่านจาก SAP เมื่อ <b>{fmtDateTime(snap.readAt)}</b> · ฐาน <b className="break-all">{snap.company}</b> · ยอดและต้นทุนของคลัง <b>{snap.warehouse}</b>{stale && <b> · เกิน 2 ชั่วโมงแล้ว ตรวจสอบโปรแกรมตัวกลาง</b>}</div>
              <div className="mt-1 opacity-80">กลุ่มที่ดึง: {data.groups.join(", ")}</div>
              {data.missingGroups.length > 0 && <div className="mt-1 font-semibold">ไม่พบกลุ่มชื่อ {data.missingGroups.join(", ")} ใน SAP {canSet ? "กด “เลือกกลุ่มพัสดุ” เพื่อเลือกชื่อที่ถูกต้อง" : "กรุณาแจ้งผู้ดูแลระบบหรือหัวหน้างาน"}</div>}
              {data.waitingGroups.length > 0 && <div className="mt-1">กลุ่ม {data.waitingGroups.join(", ")} จะเข้ามาในรอบดึงถัดไป</div>}
            </div>
          </div>

          <Card className="mb-4 flex flex-wrap items-center justify-between gap-3 px-4 py-3">
            <div className="min-w-0 flex-1 basis-60 text-xs text-slate-500">
              {data.auto
                ? "พัสดุใหม่จาก SAP เข้าคลังพัสดุเองทุกรอบที่ดึง ยอดเริ่มที่ 0 ถ้าไม่ต้องการใช้รหัสใด ให้ติ๊ก Inactive ในคลังพัสดุ เพราะถ้าลบ รหัสจะกลับเข้ามาอีก"
                : "พัสดุใหม่จาก SAP รอให้เจ้าหน้าที่กดนำเข้า"}
              {" "}ส่วนการแก้ชื่อ หมวด หรือหน่วยของพัสดุเดิม ต้องกดเองเสมอ
            </div>
            <button role="switch" aria-checked={data.auto} disabled={!canSet || busy} onClick={toggleAuto}
              className="flex cursor-pointer items-center gap-2.5 text-sm font-semibold text-slate-700 disabled:cursor-not-allowed disabled:opacity-60">
              <span className={`relative h-5 w-9 shrink-0 rounded-full transition ${data.auto ? "bg-emerald-600" : "bg-slate-300"}`}><span className={`absolute top-0.5 h-4 w-4 rounded-full bg-white transition-all ${data.auto ? "left-[18px]" : "left-0.5"}`} /></span>
              นำเข้าพัสดุใหม่อัตโนมัติ: {data.auto ? "เปิด" : "ปิด"}
            </button>
          </Card>

          <div className="mb-3 flex flex-wrap gap-1.5">
            {VIEWS.map((v) => (
              <button key={v} onClick={() => show(v)}
                className={`cursor-pointer rounded-full border px-3 py-1 text-xs font-semibold transition ${view === v ? "border-brand bg-brand text-white" : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"}`}>
                {VIEW[v].label} ({fmtNumber(counts[v])})
              </button>
            ))}
          </div>

          <Card className="mb-3 flex flex-col gap-3 p-4">
            <div className="text-xs text-slate-500">{VIEW[view].hint}</div>
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <div className="relative min-w-0 flex-1">
                <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input className={inputClass + " pl-9"} placeholder="ค้นหารหัสหรือชื่อวัสดุ" value={query} onChange={(e) => setQuery(e.target.value)} />
              </div>
              <select className={inputClass + " sm:max-w-[220px]"} aria-label="กลุ่มพัสดุ" value={group} onChange={(e) => setGroup(e.target.value)}>
                <option value="">ทุกกลุ่ม</option>
                {data.groups.map((g) => <option key={g} value={g}>{g}</option>)}
              </select>
              {view !== "notInSap" && (
                <label className="flex shrink-0 cursor-pointer items-center gap-2 text-xs font-semibold text-slate-600">
                  <input type="checkbox" className="h-4 w-4" checked={stocked} onChange={(e) => setStocked(e.target.checked)} />มียอดใน {snap.warehouse}
                </label>
              )}
            </div>
          </Card>

          {canPick && rows.length > 0 && (
            <Card className="sticky top-0 z-10 mb-3 flex flex-wrap items-center justify-between gap-3 px-4 py-3">
              <label className="flex cursor-pointer items-center gap-2.5 text-sm font-semibold text-slate-700">
                <input type="checkbox" className="h-4 w-4" checked={chosen.length === rows.length} onChange={(e) => toggle(rows, e.target.checked)} />เลือกทั้งหมด ({fmtNumber(rows.length)})
              </label>
              <Button variant="success" onClick={apply} disabled={busy || !chosen.length}>
                <PackagePlus className="h-4 w-4" />{view === "new" || view === "newInactive" ? "นำเข้าคลังพัสดุ" : "ปรับตาม SAP"}{chosen.length > 0 && ` (${fmtNumber(chosen.length)})`}
              </Button>
            </Card>
          )}

          <Card className="scroll-mt-32 overflow-hidden sm:scroll-mt-20">
            {!total ? <EmptyState icon={<CheckCircle2 className="h-6 w-6" />} title="ไม่มีรายการ" /> : (
              <div className="divide-y divide-slate-100">
                {pg.slice(rows).map((r) => (
                  <label key={r.code} className={`flex items-start gap-3 px-4 py-3 ${canPick ? "cursor-pointer hover:bg-slate-50/60" : ""}`}>
                    {canPick && <input type="checkbox" className="mt-1 h-4 w-4 shrink-0" checked={picked.has(r.code)} onChange={(e) => toggle([r], e.target.checked)} />}
                    <div className="flex min-w-0 flex-1 flex-col gap-1.5 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2 text-sm font-semibold leading-snug text-slate-700">{r.emet?.name ?? r.sap.name}{r.sap.inactive && <Badge bg="#f1f5f9" color="#475569">Inactive ใน SAP</Badge>}</div>
                        <div className="mt-0.5 text-[11px] text-slate-400"><span className="font-mono text-indigo-600">{r.code}</span> · {r.sap.category}</div>
                        {r.changes.map((f) => (
                          <div key={f} className="mt-1 flex flex-wrap items-center gap-1.5 text-xs">
                            <span className="text-slate-400">{FIELD_LABEL[f]}</span>
                            <span className="text-slate-500 line-through">{r.emet![f] || "(ว่าง)"}</span>
                            <ArrowRight className="h-3 w-3 shrink-0 text-slate-400" />
                            <b className="text-emerald-700">{r.sap[f]}</b>
                          </div>
                        ))}
                      </div>
                      <div className="shrink-0 text-xs text-slate-500 sm:text-right">
                        {r.emet
                          ? <div>คงเหลือ E-MET <b className="text-slate-700">{fmtNumber(r.emet.quantity)}</b> {r.emet.unit}</div>
                          : <div>ต้นทุน SAP <b className="text-slate-700">{fmtBaht(r.sap.price)}</b> / {r.sap.unit || "(ไม่มีหน่วย)"}</div>}
                        <div className="text-[11px] text-slate-400">คงเหลือ SAP {fmtNumber(r.sap.onHand)} {r.sap.unit}</div>
                      </div>
                    </div>
                  </label>
                ))}
                {pg.slice(orphans).map((i) => (
                  <div key={i.id} className="flex flex-col gap-1 px-4 py-3 sm:flex-row sm:justify-between sm:gap-4">
                    <div className="min-w-0">
                      <div className="text-sm font-semibold leading-snug text-slate-700">{i.name}</div>
                      <div className="mt-0.5 text-[11px] text-slate-400"><span className="font-mono text-indigo-600">{i.code}</span> · {i.category}</div>
                    </div>
                    <div className="shrink-0 text-xs text-slate-500">คงเหลือ E-MET <b className="text-slate-700">{fmtNumber(i.quantity)}</b> {i.unit}</div>
                  </div>
                ))}
              </div>
            )}
            {total > 0 && <Pager pg={pg} note={canPick && pg.pages > 1 && "“เลือกทั้งหมด” รวมทุกหน้า"} />}
          </Card>
        </>
      )}

      <Modal open={!!groupForm} onClose={() => setGroupForm(null)} title="กลุ่มพัสดุที่ดึงจาก SAP">
        {groupForm && (
          <div className="flex flex-col gap-4">
            <div className="max-h-[50vh] divide-y divide-slate-100 overflow-y-auto rounded-xl border border-slate-200">
              {groupChoices.map((g) => (
                <label key={g} className="flex cursor-pointer items-center gap-2.5 px-4 py-2.5 text-sm text-slate-700">
                  <input type="checkbox" className="h-4 w-4 shrink-0" checked={isChosen(g)}
                    onChange={(e) => setGroupForm(e.target.checked ? [...groupForm, g] : groupForm.filter((x) => norm(x) !== norm(g)))} />
                  <span>{g}{data.missingGroups.includes(g) && <span className="text-amber-700"> (ไม่พบใน SAP)</span>}</span>
                </label>
              ))}
            </div>
            <div className="text-xs text-slate-500">มีผลในรอบดึงถัดไป ชื่อกลุ่มจะใช้เป็นหมวดหมู่ในคลังพัสดุ พัสดุที่นำเข้าแล้วไม่ถูกลบเมื่อเอากลุ่มออก</div>
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setGroupForm(null)}>ยกเลิก</Button>
              <Button disabled={busy || !groupForm.length} onClick={() => run(async () => {
                await sapItemsApi.saveGroups(groupForm);
                setGroupForm(null);
                toast.push({ type: "success", msg: "บันทึกแล้ว มีผลในรอบดึงถัดไป" });
              })}>บันทึก</Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
