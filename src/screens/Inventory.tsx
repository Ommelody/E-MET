import { useEffect, useMemo, useState } from "react";
import { Plus, Search, Pencil, Trash2, Package, ImageOff, QrCode, ScanLine, Tag, SlidersHorizontal } from "lucide-react";
import { inventoryApi } from "../lib/api";
import { fmtBaht, fmtNumber } from "../lib/format";
import { notifyStockChanged, openStockAdjust, useStockChanged } from "../lib/stockEvents";
import { Button, Card, Field, inputClass, Modal, Spinner, EmptyState, PageHeader, useToast, CardList, ListCard, TableWrap, usePaging, Pager } from "../ui";
import { printLocationLabel } from "../lib/qr";
import QRScanner from "./QRScanner";
import { confirmDialog } from "../lib/dialog";
import type { User } from "../types";

const empty = { code: "", name: "", category: "", unit: "", quantity: "0", minQuantity: "0", maxIssueQuantity: "", unitPrice: "0", location: "" };

const InactiveTag = () => <span className="ml-1.5 inline-block rounded-full bg-slate-200 px-2 py-0.5 align-middle text-[10.5px] font-semibold text-slate-600">Inactive</span>;

export default function Inventory({ user }: { user: User }) {
  const toast = useToast();
  const canEdit = ["Admin", "Manager", "Staff"].includes(user.role);
  const [items, setItems] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("");
  const [status, setStatus] = useState<"" | "active" | "inactive">("");
  const [toggling, setToggling] = useState<string | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<any | null>(null);
  const [form, setForm] = useState(empty);
  const [saving, setSaving] = useState(false);
  const [imageFile, setImageFile] = useState<{ base64: string; mime: string; preview: string } | null>(null);
  const [lightbox, setLightbox] = useState<string | null>(null);
  const [scanOpen, setScanOpen] = useState(false);
  const [scanned, setScanned] = useState<any | null>(null);

  // เงียบ = โหลดยอดใหม่โดยไม่ล้างหน้าจอ (คงตำแหน่งที่เลื่อนไว้)
  const load = (quiet = false) => {
    if (!quiet) setLoading(true);
    inventoryApi.list().then((list) => {
      setItems(list);
      // ฟอร์มแก้ไขที่เปิดค้างอยู่ให้แสดงยอดล่าสุด (ข้อมูลที่กำลังแก้ยังอยู่)
      setEditing((cur: any) => (cur ? list.find((i) => i.id === cur.id) ?? cur : cur));
    }).catch((e) => toast.push({ type: "error", msg: e.message })).finally(() => setLoading(false));
  };
  useEffect(() => load(), []);
  useStockChanged(() => load(true));
  const adjust = (itemId: string, via = "คลังพัสดุ") => { setScanned(null); openStockAdjust({ itemId, via }); };

  const categories = useMemo(() => [...new Set(items.map((i) => i.category).filter(Boolean))].sort(), [items]);
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((i) => {
      const matchQ = !q || i.name.toLowerCase().includes(q) || i.code.toLowerCase().includes(q) || (i.location || "").toLowerCase().includes(q);
      const matchC = !category || i.category === category;
      // ผู้ใช้ทั่วไปไม่เห็นรายการ Inactive เพราะเบิกไม่ได้
      const matchS = canEdit ? !status || i.active === (status === "active") : i.active;
      return matchQ && matchC && matchS;
    });
  }, [items, search, category, status, canEdit]);
  const pg = usePaging(filtered.length, `${search}|${category}|${status}`);
  const inactiveCount = useMemo(() => items.filter((i) => !i.active).length, [items]);

  const openAdd = () => { setEditing(null); setForm(empty); setImageFile(null); setModalOpen(true); };
  const openEdit = (it: any) => {
    setEditing(it);
    setForm({ code: it.code, name: it.name, category: it.category || "", unit: it.unit || "",
      quantity: String(it.quantity), minQuantity: String(it.minQuantity), maxIssueQuantity: it.maxIssueQuantity == null ? "" : String(it.maxIssueQuantity), unitPrice: String(it.unitPrice), location: it.location || "" });
    setImageFile(null);
    setModalOpen(true);
  };

  const onPickImage = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const res = reader.result as string;
      setImageFile({ base64: res.split(",")[1], mime: file.type, preview: res });
    };
    reader.readAsDataURL(file);
  };

  const save = async () => {
    if (!form.code.trim() || !form.name.trim()) return toast.push({ type: "error", msg: "กรุณากรอกรหัสและชื่อวัสดุ" });
    setSaving(true);
    try {
      let id = editing?.id;
      const { quantity, ...info } = form; // ยอดของวัสดุเดิมแก้ผ่านปุ่ม "ปรับยอด" เท่านั้น
      if (editing) await inventoryApi.update(editing.id, info);
      else { const r = await inventoryApi.create(form); id = r.id; }
      if (imageFile && id) await inventoryApi.uploadImage(id, imageFile.base64, imageFile.mime);
      toast.push({ type: "success", msg: editing ? "แก้ไขวัสดุสำเร็จ" : "เพิ่มวัสดุสำเร็จ" });
      setModalOpen(false);
      if (!editing && Number(quantity) > 0) notifyStockChanged();
      load();
    } catch (e: any) {
      toast.push({ type: "error", msg: e.message });
    } finally { setSaving(false); }
  };

  const toggleActive = async (it: any) => {
    const active = !it.active;
    setToggling(it.id);
    try {
      await inventoryApi.setActive(it.id, active);
      setItems((cur) => cur.map((i) => (i.id === it.id ? { ...i, active } : i)));
      toast.push({ type: "success", msg: active ? `"${it.name}" กลับมาใช้งานแล้ว` : `ตั้ง "${it.name}" เป็น Inactive แล้ว เบิกใหม่ไม่ได้` });
    } catch (e: any) { toast.push({ type: "error", msg: e.message }); }
    finally { setToggling(null); }
  };

  const remove = async (it: any) => {
    if (!(await confirmDialog(`ยืนยันการลบวัสดุ "${it.name}"?`, { ok: "ลบ", danger: true }))) return;
    try { await inventoryApi.remove(it.id); toast.push({ type: "success", msg: "ลบวัสดุแล้ว" }); load(); }
    catch (e: any) { toast.push({ type: "error", msg: e.message }); }
  };

  if (loading) return <Spinner label="กำลังโหลดคลังพัสดุ…" />;

  // เมื่อสแกน QR เจอ → หาวัสดุตามรหัส แล้วเปิดรายละเอียด/ปรับสต๊อก
  const onScanFound = (text: string) => {
    setScanOpen(false);
    const key = (text || "").trim().toLowerCase();
    const found = items.find((i) => (i.code || "").toLowerCase() === key)
      || items.find((i) => (i.code || "").toLowerCase().includes(key) || (i.name || "").toLowerCase().includes(key));
    if (found) setScanned(found);
    else toast.push({ type: "error", msg: `ไม่พบพัสดุจากรหัส: ${text}` });
  };

  return (
    <div>
      <PageHeader title="คลังพัสดุ" subtitle={canEdit ? `ทั้งหมด ${fmtNumber(items.length)} รายการ${inactiveCount ? ` · Inactive ${fmtNumber(inactiveCount)} รายการ` : ""}` : `ทั้งหมด ${fmtNumber(items.length - inactiveCount)} รายการ`}
        action={canEdit && <Button onClick={openAdd}><Plus className="h-4 w-4" />เพิ่มวัสดุ</Button>} />

      <Card className="mb-4 p-4">
        <div className="grid grid-cols-2 gap-3 sm:flex sm:flex-wrap">
          <div className="relative col-span-2 min-w-0 sm:min-w-[220px] sm:flex-1">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input className={inputClass + " pl-9"} placeholder="ค้นหาชื่อ / รหัส / ที่ตั้ง" value={search} onChange={(e) => setSearch(e.target.value)} />
          </div>
          <Button variant="outline" onClick={() => setScanOpen(true)}><ScanLine className="h-4 w-4" />สแกน QR</Button>
          <select className={inputClass + " min-w-0 sm:max-w-[220px]"} value={category} onChange={(e) => setCategory(e.target.value)}>
            <option value="">ทุกหมวดหมู่</option>
            {categories.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
          {canEdit && (
            <select className={inputClass + " col-span-2 min-w-0 sm:max-w-[160px]"} value={status} onChange={(e) => setStatus(e.target.value as typeof status)} aria-label="สถานะ">
              <option value="">ทุกสถานะ</option>
              <option value="active">ใช้งาน</option>
              <option value="inactive">Inactive</option>
            </select>
          )}
        </div>
      </Card>

      <Card className="overflow-hidden">
        {filtered.length === 0 ? (
          <EmptyState icon={<Package className="h-6 w-6" />} title="ไม่พบวัสดุ" hint="ลองปรับคำค้นหรือเพิ่มวัสดุใหม่" />
        ) : (
          <>
          <CardList>
            {pg.slice(filtered).map((it) => {
              const low = it.active && it.quantity <= it.minQuantity;
              return (
                <ListCard key={it.id}>
                  <div className={`flex gap-3 ${it.active ? "" : "opacity-55"}`}>
                    {it.imageUrl ? (
                      <img src={it.imageUrl} alt="" onClick={() => setLightbox(it.imageUrl)} className="h-14 w-14 shrink-0 cursor-zoom-in rounded-lg object-cover" />
                    ) : (
                      <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-300"><ImageOff className="h-5 w-5" /></div>
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-semibold leading-snug text-slate-700">{it.name}{!it.active && <InactiveTag />}</div>
                      <div className="font-mono text-[11px] text-slate-400">{it.code}</div>
                      <div className="mt-0.5 truncate text-[11px] text-slate-400">{it.category || "-"}</div>
                      {it.location && <div className="mt-0.5 text-[11px] text-slate-500">ที่ตั้ง: {it.location}</div>}
                    </div>
                  </div>
                  <div className="mt-3 flex items-end justify-between gap-2 rounded-lg bg-slate-50 px-3 py-2">
                    <div>
                      <div className="text-[11px] text-slate-400">คงเหลือ</div>
                      <div><span className={`text-base font-bold ${low ? "text-amber-600" : "text-slate-800"}`}>{fmtNumber(it.quantity)}</span><span className="text-xs text-slate-400"> {it.unit}</span></div>
                      {low && <div className="text-[10px] text-amber-500">ต่ำกว่าขั้นต่ำ ({fmtNumber(it.minQuantity)})</div>}
                    </div>
                    <div className="text-right">
                      <div className="text-[11px] text-slate-400">ราคา/หน่วย</div>
                      <div className="text-sm font-semibold text-slate-700">{fmtBaht(it.unitPrice)}</div>
                    </div>
                  </div>
                  {canEdit && (
                    <div className="mt-2.5 flex flex-wrap items-center justify-end gap-1.5">
                      <label className="mr-auto flex min-h-9 cursor-pointer items-center gap-2 text-sm text-slate-600">
                        <input type="checkbox" className="h-5 w-5 cursor-pointer accent-brand" checked={!it.active} disabled={toggling === it.id} onChange={() => toggleActive(it)} />Inactive
                      </label>
                      <Button size="sm" variant="outline" onClick={() => printLocationLabel(it)} title="พิมพ์ป้าย Location (QR)"><Tag className="h-4 w-4" />ป้าย QR</Button>
                      <Button size="sm" variant="outline" onClick={() => adjust(it.id)}><SlidersHorizontal className="h-4 w-4" />ปรับยอด</Button>
                      <Button size="sm" variant="outline" onClick={() => openEdit(it)}><Pencil className="h-4 w-4" />แก้ไข</Button>
                      {user.role === "Admin" && <Button size="sm" variant="outline" className="text-rose-600" onClick={() => remove(it)} aria-label="ลบ"><Trash2 className="h-4 w-4" /></Button>}
                    </div>
                  )}
                </ListCard>
              );
            })}
          </CardList>
          <TableWrap>
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-100 bg-slate-50/70 text-left text-xs font-semibold text-slate-500">
                  <th className="px-2.5 py-3 xl:px-4">วัสดุ</th>
                  <th className="px-2.5 py-3 xl:px-4">หมวดหมู่</th>
                  <th className="px-2.5 py-3 xl:px-4 whitespace-nowrap text-center">คงเหลือ</th>
                  <th className="px-2.5 py-3 xl:px-4 whitespace-nowrap text-right">ราคา/หน่วย</th>
                  <th className="min-w-[150px] px-2.5 py-3 xl:min-w-[230px] xl:px-4">ที่ตั้ง</th>
                  {canEdit && <th className="px-2.5 py-3 xl:px-4 text-center">Inactive</th>}
                  {canEdit && <th className="px-2.5 py-3 xl:px-4 text-right">จัดการ</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-50">
                {pg.slice(filtered).map((it) => {
                  const low = it.active && it.quantity <= it.minQuantity;
                  return (
                    <tr key={it.id} className={it.active ? "hover:bg-slate-50/50" : "bg-slate-50/70 [&>td:not(.keep)]:opacity-55"}>
                      <td className="px-2.5 py-3 xl:px-4">
                        <div className="flex items-center gap-3">
                          {it.imageUrl ? (
                            <img src={it.imageUrl} alt="" onClick={() => setLightbox(it.imageUrl)} className="h-10 w-10 shrink-0 cursor-zoom-in rounded-lg object-cover transition hover:scale-105" />
                          ) : (
                            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-300"><ImageOff className="h-4 w-4" /></div>
                          )}
                          <div>
                            <div className="font-medium text-slate-700">{it.name}{!it.active && <InactiveTag />}</div>
                            <div className="font-mono text-[11px] text-slate-400">{it.code}</div>
                          </div>
                        </div>
                      </td>
                      <td className="px-2.5 py-3 xl:px-4 text-slate-500">{it.category || "-"}</td>
                      <td className="px-2.5 py-3 xl:px-4 text-center">
                        <span className={`font-semibold ${low ? "text-amber-600" : "text-slate-700"}`}>{fmtNumber(it.quantity)}</span>
                        <span className="text-slate-400"> {it.unit}</span>
                        {low && <div className="text-[10px] text-amber-500">ต่ำกว่าขั้นต่ำ ({fmtNumber(it.minQuantity)})</div>}
                      </td>
                      <td className="px-2.5 py-3 xl:px-4 text-right font-medium text-slate-700">{fmtBaht(it.unitPrice)}</td>
                      <td className="px-2.5 py-3 xl:px-4 text-slate-600">{it.location || "-"}</td>
                      {canEdit && (
                        <td className="keep px-2.5 py-3 xl:px-4 text-center">
                          <input type="checkbox" className="h-[18px] w-[18px] cursor-pointer accent-brand align-middle" checked={!it.active} disabled={toggling === it.id} onChange={() => toggleActive(it)}
                            aria-label={`Inactive: ${it.name}`} title={it.active ? "ติ๊กเพื่อไม่ให้เบิกรายการนี้" : "เอาติ๊กออกเพื่อกลับมาใช้งาน"} />
                        </td>
                      )}
                      {canEdit && (
                        <td className="keep px-2.5 py-3 xl:px-4">
                          <div className="flex justify-end gap-1">
                            <button onClick={() => printLocationLabel(it)} title="พิมพ์ป้าย Location (QR)" className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border-none bg-transparent text-slate-400 hover:bg-sky-50 hover:text-sky-600"><Tag className="h-4 w-4" /></button>
                            <button onClick={() => adjust(it.id)} title="ปรับยอดพร้อมเหตุผล" aria-label={`ปรับยอด ${it.name}`} className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border-none bg-transparent text-slate-400 hover:bg-brand-50 hover:text-brand-800"><SlidersHorizontal className="h-4 w-4" /></button>
                            <button onClick={() => openEdit(it)} className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border-none bg-transparent text-slate-400 hover:bg-indigo-50 hover:text-indigo-600"><Pencil className="h-4 w-4" /></button>
                            {user.role === "Admin" && <button onClick={() => remove(it)} className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border-none bg-transparent text-slate-400 hover:bg-rose-50 hover:text-rose-600"><Trash2 className="h-4 w-4" /></button>}
                          </div>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </TableWrap>
          <Pager pg={pg} />
          </>
        )}
      </Card>

      <Modal open={modalOpen} onClose={() => setModalOpen(false)} title={editing ? "แก้ไขวัสดุ" : "เพิ่มวัสดุใหม่"} width="max-w-2xl">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="รหัสวัสดุ *"><input className={inputClass} value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} /></Field>
          <Field label="ชื่อวัสดุ *"><input className={inputClass} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
          <Field label="หมวดหมู่"><input className={inputClass} value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} /></Field>
          <Field label="หน่วยนับ"><input className={inputClass} value={form.unit} onChange={(e) => setForm({ ...form, unit: e.target.value })} /></Field>
          {editing ? (
            <div>
              <span className="mb-1.5 block text-xs font-semibold text-slate-600">จำนวนคงเหลือ</span>
              <div className="flex items-center justify-between gap-2 py-1">
                <span className="text-sm font-bold text-slate-800">{fmtNumber(editing.quantity)} <span className="font-normal text-slate-400">{editing.unit}</span></span>
                <Button size="sm" variant="outline" onClick={() => adjust(editing.id)}><SlidersHorizontal className="h-4 w-4" />ปรับยอด</Button>
              </div>
            </div>
          ) : (
            <Field label="ยอดตั้งต้น"><input type="number" min={0} className={inputClass} value={form.quantity} onChange={(e) => setForm({ ...form, quantity: e.target.value })} /></Field>
          )}
          <Field label="จุดสั่งซื้อขั้นต่ำ"><input type="number" className={inputClass} value={form.minQuantity} onChange={(e) => setForm({ ...form, minQuantity: e.target.value })} /></Field>
          <Field label="จำนวนเบิกสูงสุด/ครั้ง (เว้นว่าง=ไม่จำกัด)"><input type="number" min={0} className={inputClass} value={form.maxIssueQuantity} onChange={(e) => setForm({ ...form, maxIssueQuantity: e.target.value })} placeholder="ไม่จำกัด" /></Field>
          <Field label="ราคาต่อหน่วย"><input type="number" step="0.01" className={inputClass} value={form.unitPrice} onChange={(e) => setForm({ ...form, unitPrice: e.target.value })} /></Field>
          <Field label="ที่ตั้ง"><input className={inputClass} value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} /></Field>
          <div className="sm:col-span-2">
            <Field label="รูปภาพวัสดุ">
              <div className="flex items-center gap-3">
                {(imageFile?.preview || editing?.imageUrl) && <img src={imageFile?.preview || editing?.imageUrl} alt="" className="h-16 w-16 rounded-lg object-cover" />}
                <input type="file" accept="image/*" onChange={onPickImage} className="min-w-0 flex-1 text-xs text-slate-500" />
              </div>
            </Field>
          </div>
        </div>
        <div className="mt-6 grid grid-cols-2 gap-2 sm:flex sm:justify-end">
          <Button variant="outline" onClick={() => setModalOpen(false)}>ยกเลิก</Button>
          <Button onClick={save} disabled={saving}>{saving ? "กำลังบันทึก…" : "บันทึก"}</Button>
        </div>
      </Modal>

      {lightbox && (
        <div onClick={() => setLightbox(null)} className="fixed inset-0 z-[60] flex items-center justify-center bg-black/90 p-4 backdrop-blur-sm">
          <button onClick={() => setLightbox(null)} className="absolute right-4 top-4 flex h-10 w-10 items-center justify-center rounded-full bg-white/20 text-white hover:bg-white/40">✕</button>
          <img src={lightbox} alt="" className="max-h-[85vh] max-w-full rounded-lg object-contain shadow-2xl" />
        </div>
      )}

      {scanOpen && <QRScanner onFound={onScanFound} onClose={() => setScanOpen(false)} />}

      <Modal open={!!scanned} onClose={() => setScanned(null)} title="ผลการสแกนพัสดุ">
        {scanned && (
          <div>
            <div className="flex items-center gap-3">
              {scanned.imageUrl ? <img src={scanned.imageUrl} alt="" className="h-16 w-16 rounded-lg object-cover" /> : <div className="flex h-16 w-16 items-center justify-center rounded-lg bg-slate-100 text-slate-300"><ImageOff className="h-6 w-6" /></div>}
              <div>
                <div className="text-base font-bold text-slate-800">{scanned.name}{!scanned.active && <InactiveTag />}</div>
                <div className="font-mono text-xs text-slate-400">{scanned.code}</div>
              </div>
            </div>
            <div className="mt-4 grid grid-cols-2 gap-3 rounded-xl bg-slate-50 p-4 text-sm">
              <div><div className="text-[11px] text-slate-400">หมวดหมู่</div><div className="text-slate-700">{scanned.category || "-"}</div></div>
              <div><div className="text-[11px] text-slate-400">ที่ตั้ง</div><div className="text-slate-700">{scanned.location || "-"}</div></div>
              <div><div className="text-[11px] text-slate-400">คงเหลือปัจจุบัน</div><div className="font-bold text-slate-800">{fmtNumber(scanned.quantity)} {scanned.unit}</div></div>
              <div><div className="text-[11px] text-slate-400">ราคา/หน่วย</div><div className="text-slate-700">{fmtBaht(scanned.unitPrice)}</div></div>
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <Button variant="outline" onClick={() => setScanned(null)}>ปิด</Button>
              {canEdit && <Button onClick={() => adjust(scanned.id, "สแกน QR")}><SlidersHorizontal className="h-4 w-4" />ปรับยอด</Button>}
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
