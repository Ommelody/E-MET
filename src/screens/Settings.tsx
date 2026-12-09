import { useEffect, useMemo, useState } from "react";
import { Settings, Hash, CalendarRange, ShoppingCart, Shield, Save, RotateCcw, Info, FileText } from "lucide-react";
import { settingsApi } from "../lib/api";
import { Button, Card, Field, inputClass, Spinner, EmptyState, PageHeader, useToast } from "../ui";
import type { User } from "../types";

type DocType = "REQ" | "GI1" | "GI2";
interface DocCfg {
  prefix: string; separator: string; yearType: "AD" | "BE"; yearDigits: 2 | 4;
  yearBasis: "calendar" | "fiscal"; period: "year" | "month" | "none"; runDigits: number;
}
interface SettingsValue {
  fiscalYearStartMonth: number;
  docNumbers: Record<DocType, DocCfg>;
  purchasing: { lookbackDays: number; leadTimeDays: number; safetyDays: number; reviewDays: number };
}

const DOC_TYPES: DocType[] = ["REQ", "GI1", "GI2"];
const DOC_HINT: Record<DocType, string> = {
  REQ: "ออกเลขเมื่อผู้ใช้สร้างใบเบิก",
  GI1: "ออกเลขเมื่อเจ้าหน้าที่พัสดุอนุมัติจ่าย",
  GI2: "ออกเลขเมื่อจ่ายของที่ค้างจ่าย",
};
const MONTHS = ["มกราคม", "กุมภาพันธ์", "มีนาคม", "เมษายน", "พฤษภาคม", "มิถุนายน", "กรกฎาคม", "สิงหาคม", "กันยายน", "ตุลาคม", "พฤศจิกายน", "ธันวาคม"];
const SEPARATORS = [
  { v: "-", label: "ขีด ( - )" }, { v: "/", label: "ทับ ( / )" }, { v: "_", label: "ขีดล่าง ( _ )" },
  { v: ".", label: "จุด ( . )" }, { v: "", label: "ไม่มีตัวคั่น" },
];

/** คำนวณตัวอย่างเลขที่ (ตรงกับ server/lib/settings.ts) */
function bangkokNow() {
  const t = new Date(Date.now() + 7 * 3600_000);
  return { year: t.getUTCFullYear(), month: t.getUTCMonth() + 1 };
}
function fiscalYearAD(startMonth: number) {
  const { year, month } = bangkokNow();
  return startMonth > 1 && month >= startMonth ? year + 1 : year;
}
function sampleNumber(c: DocCfg, fiscalStart: number, run = 1) {
  const { year, month } = bangkokNow();
  let y = c.yearBasis === "fiscal" ? fiscalYearAD(fiscalStart) : year;
  if (c.yearType === "BE") y += 543;
  const yStr = c.yearDigits === 4 ? String(y) : String(y).slice(-2);
  const datePart = c.period === "none" ? "" : c.period === "month" ? yStr + String(month).padStart(2, "0") : yStr;
  return `${c.prefix}${c.separator}${datePart}${String(run).padStart(c.runDigits, "0")}`;
}
function patternText(c: DocCfg) {
  const y = (c.yearType === "BE" ? "ป" : "Y").repeat(c.yearDigits);
  const datePart = c.period === "none" ? "" : c.period === "month" ? y + "MM" : y;
  return `${c.prefix}${c.separator}${datePart}${"N".repeat(c.runDigits)}`;
}

export default function SystemSettings({ user }: { user: User }) {
  const toast = useToast();
  const [tab, setTab] = useState<"docs" | "fiscal" | "purchasing">("docs");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState<SettingsValue | null>(null);
  const [form, setForm] = useState<SettingsValue | null>(null);
  const [defaults, setDefaults] = useState<SettingsValue | null>(null);
  const [labels, setLabels] = useState<Record<string, string>>({});
  const [nextNums, setNextNums] = useState<Record<string, string>>({});

  const loadNext = () => settingsApi.nextNumbers(user).then(setNextNums).catch(() => setNextNums({}));
  useEffect(() => {
    if (user.role !== "Admin") return;
    settingsApi.get()
      .then((r) => { setSaved(r.settings); setForm(r.settings); setDefaults(r.defaults); setLabels(r.docLabels); })
      .catch((e) => toast.push({ type: "error", msg: e.message }))
      .finally(() => setLoading(false));
    loadNext();
    // eslint-disable-next-line
  }, []);

  const dirty = useMemo(() => JSON.stringify(form) !== JSON.stringify(saved), [form, saved]);

  if (user.role !== "Admin") return <EmptyState icon={<Shield className="h-6 w-6" />} title="เฉพาะผู้ดูแลระบบ" hint="คุณไม่มีสิทธิ์เข้าถึงหน้านี้" />;
  if (loading || !form || !defaults) return <Spinner label="กำลังโหลด…" />;

  const setDoc = (t: DocType, patch: Partial<DocCfg>) =>
    setForm({ ...form, docNumbers: { ...form.docNumbers, [t]: { ...form.docNumbers[t], ...patch } } });
  const setP = (k: keyof SettingsValue["purchasing"], v: string) =>
    setForm({ ...form, purchasing: { ...form.purchasing, [k]: v === "" ? ("" as any) : parseInt(v) } });

  const save = async () => {
    setSaving(true);
    try {
      const r = await settingsApi.update(user, form);
      setSaved(r.settings); setForm(r.settings);
      toast.push({ type: "success", msg: "บันทึกการตั้งค่าระบบแล้ว" });
      loadNext();
    } catch (e: any) { toast.push({ type: "error", msg: e.message }); }
    finally { setSaving(false); }
  };

  const tabBtn = (id: typeof tab, icon: React.ReactNode, label: string) => (
    <button onClick={() => setTab(id)} className={`inline-flex cursor-pointer items-center gap-2 rounded-lg border-none px-4 py-2 text-sm font-semibold transition ${tab === id ? "bg-white text-slate-800 shadow-sm" : "bg-transparent text-slate-500"}`}>{icon}{label}</button>
  );

  const usesFiscal = DOC_TYPES.some((t) => form.docNumbers[t].yearBasis === "fiscal");

  return (
    <div className="pb-24">
      <PageHeader title="ตั้งค่าระบบ" subtitle="กำหนดเลขที่เอกสาร ปีงบประมาณ และค่าเริ่มต้นของระบบ" />

      <div className="mb-4 inline-flex max-w-full flex-wrap gap-1 rounded-xl bg-slate-100 p-1">
        {tabBtn("docs", <Hash className="h-4 w-4" />, "เลขที่เอกสาร")}
        {tabBtn("fiscal", <CalendarRange className="h-4 w-4" />, "ปีงบประมาณ")}
        {tabBtn("purchasing", <ShoppingCart className="h-4 w-4" />, "จุดสั่งซื้อ")}
      </div>

      {tab === "docs" && (
        <div className="flex flex-col gap-4">
          <div className="flex items-start gap-2 rounded-xl border border-sky-100 bg-sky-50 px-4 py-3 text-xs text-sky-800">
            <Info className="mt-0.5 h-4 w-4 shrink-0" />
            <div>การเปลี่ยนรูปแบบมีผลกับเอกสารที่สร้าง <b>หลังจากบันทึก</b> เท่านั้น เอกสารเดิมยังใช้เลขที่เดิม
              · เลขรันจะเริ่มนับ 1 ใหม่เมื่อขึ้นรอบใหม่ (ปีใหม่ / เดือนใหม่) หรือเมื่อเปลี่ยนตัวอักษรนำหน้าหรือส่วนของปี</div>
          </div>
          {DOC_TYPES.map((t) => {
            const c = form.docNumbers[t];
            const isDefault = JSON.stringify(c) === JSON.stringify(defaults.docNumbers[t]);
            const unchanged = !!saved && JSON.stringify(c) === JSON.stringify(saved.docNumbers[t]) && form.fiscalYearStartMonth === saved.fiscalYearStartMonth;
            return (
              <Card key={t} className="p-5">
                <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-50 text-brand-700"><FileText className="h-5 w-5" /></div>
                    <div>
                      <div className="text-sm font-bold text-slate-800">{labels[t] || t}</div>
                      <div className="text-xs text-slate-500">{DOC_HINT[t]}</div>
                    </div>
                  </div>
                  <div className="text-right">
                    {unchanged && nextNums[t] ? <>
                      <div className="text-[11px] text-slate-500">เลขที่ถัดไป</div>
                      <div className="font-mono text-lg font-bold text-brand-700">{nextNums[t]}</div>
                    </> : <>
                      <div className="text-[11px] text-amber-600">ตัวอย่างหลังบันทึก (เลขแรกของรอบ)</div>
                      <div className="font-mono text-lg font-bold text-brand-700">{sampleNumber(c, form.fiscalYearStartMonth)}</div>
                    </>}
                    <div className="text-[11px] text-slate-400">รูปแบบ {patternText(c)}</div>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                  <Field label="ตัวอักษรนำหน้า">
                    <input className={inputClass + " font-mono uppercase"} maxLength={10} value={c.prefix}
                      onChange={(e) => setDoc(t, { prefix: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "") })} />
                  </Field>
                  <Field label="ตัวคั่น">
                    <select className={inputClass} value={c.separator} onChange={(e) => setDoc(t, { separator: e.target.value })}>
                      {SEPARATORS.map((s) => <option key={s.label} value={s.v}>{s.label}</option>)}
                    </select>
                  </Field>
                  <Field label="ส่วนวันที่ / รอบเริ่มนับใหม่">
                    <select className={inputClass} value={c.period} onChange={(e) => setDoc(t, { period: e.target.value as DocCfg["period"] })}>
                      <option value="year">ปี — เริ่มนับใหม่ทุกปี</option>
                      <option value="month">ปี+เดือน — เริ่มนับใหม่ทุกเดือน</option>
                      <option value="none">ไม่มี — นับต่อเนื่อง</option>
                    </select>
                  </Field>
                  <Field label="จำนวนหลักเลขรัน">
                    <select className={inputClass} value={c.runDigits} onChange={(e) => setDoc(t, { runDigits: parseInt(e.target.value) })}>
                      {[3, 4, 5, 6, 7, 8].map((n) => <option key={n} value={n}>{n} หลัก ({"0".repeat(n - 1)}1)</option>)}
                    </select>
                  </Field>
                  {c.period !== "none" && <>
                    <Field label="ปีที่ใช้">
                      <select className={inputClass} value={c.yearBasis} onChange={(e) => setDoc(t, { yearBasis: e.target.value as DocCfg["yearBasis"] })}>
                        <option value="calendar">ปีปฏิทิน (ม.ค.–ธ.ค.)</option>
                        <option value="fiscal">ปีงบประมาณ (เริ่ม {MONTHS[form.fiscalYearStartMonth - 1]})</option>
                      </select>
                    </Field>
                    <Field label="ศักราช">
                      <select className={inputClass} value={c.yearType} onChange={(e) => setDoc(t, { yearType: e.target.value as DocCfg["yearType"] })}>
                        <option value="AD">ค.ศ.</option>
                        <option value="BE">พ.ศ.</option>
                      </select>
                    </Field>
                    <Field label="จำนวนหลักของปี">
                      <select className={inputClass} value={c.yearDigits} onChange={(e) => setDoc(t, { yearDigits: parseInt(e.target.value) as 2 | 4 })}>
                        <option value={2}>2 หลัก</option>
                        <option value={4}>4 หลัก</option>
                      </select>
                    </Field>
                  </>}
                  <div className="flex items-end">
                    {!isDefault && <Button variant="ghost" size="sm" onClick={() => setDoc(t, defaults.docNumbers[t])}><RotateCcw className="h-3.5 w-3.5" />คืนค่าเดิม ({patternText(defaults.docNumbers[t])})</Button>}
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      {tab === "fiscal" && (
        <Card className="p-5">
          <div className="grid gap-4 md:grid-cols-2">
            <Field label="เดือนเริ่มต้นปีงบประมาณ">
              <select className={inputClass} value={form.fiscalYearStartMonth} onChange={(e) => setForm({ ...form, fiscalYearStartMonth: parseInt(e.target.value) })}>
                {MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}{i + 1 === defaults.fiscalYearStartMonth ? " (ราชการไทย)" : ""}</option>)}
              </select>
            </Field>
            <div className="rounded-xl bg-slate-50 px-4 py-3 text-sm text-slate-600">
              ปีงบประมาณปัจจุบัน: <b>พ.ศ. {fiscalYearAD(form.fiscalYearStartMonth) + 543}</b>
              <div className="mt-1 text-xs text-slate-500">
                {form.fiscalYearStartMonth === 1 ? "ตรงกับปีปฏิทิน" :
                  `${MONTHS[form.fiscalYearStartMonth - 1]} ${fiscalYearAD(form.fiscalYearStartMonth) + 542} – ${MONTHS[(form.fiscalYearStartMonth + 10) % 12]} ${fiscalYearAD(form.fiscalYearStartMonth) + 543}`}
              </div>
            </div>
          </div>
          <p className="mb-0 mt-4 text-xs text-slate-500">
            ใช้กับเลขที่เอกสารที่ตั้ง “ปีที่ใช้” เป็นปีงบประมาณ{usesFiscal ? " (ตอนนี้มีเอกสารที่ใช้ปีงบประมาณอยู่)" : " (ตอนนี้ทุกเอกสารใช้ปีปฏิทิน)"}
          </p>
        </Card>
      )}

      {tab === "purchasing" && (
        <Card className="p-5">
          <p className="mb-4 mt-0 text-sm text-slate-600">ค่าเริ่มต้นที่กรอกไว้ให้ในหน้า “จุดสั่งซื้ออัตโนมัติ” (ผู้ใช้ยังปรับเองได้ตอนดูรายงาน)</p>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Field label="ย้อนหลังคำนวณ (วัน)"><input type="number" min={1} className={inputClass} value={form.purchasing.lookbackDays} onChange={(e) => setP("lookbackDays", e.target.value)} /></Field>
            <Field label="รอของ Lead time (วัน)"><input type="number" min={0} className={inputClass} value={form.purchasing.leadTimeDays} onChange={(e) => setP("leadTimeDays", e.target.value)} /></Field>
            <Field label="วันสำรอง Safety (วัน)"><input type="number" min={0} className={inputClass} value={form.purchasing.safetyDays} onChange={(e) => setP("safetyDays", e.target.value)} /></Field>
            <Field label="รอบสั่งซื้อ (วัน)"><input type="number" min={1} className={inputClass} value={form.purchasing.reviewDays} onChange={(e) => setP("reviewDays", e.target.value)} /></Field>
          </div>
        </Card>
      )}

      <div className="pointer-events-none fixed inset-x-0 bottom-20 z-20 flex justify-center px-4 lg:bottom-6">
        {dirty && (
          <div className="pointer-events-auto flex flex-wrap items-center gap-3 rounded-2xl border border-slate-200 bg-white px-4 py-2.5 shadow-lg">
            <span className="text-sm text-slate-600"><Settings className="mr-1 inline h-4 w-4" />มีการแก้ไขที่ยังไม่บันทึก</span>
            <Button variant="outline" size="sm" onClick={() => setForm(saved)}>ยกเลิก</Button>
            <Button size="sm" onClick={save} disabled={saving}><Save className="h-3.5 w-3.5" />{saving ? "กำลังบันทึก…" : "บันทึก"}</Button>
          </div>
        )}
      </div>
    </div>
  );
}
