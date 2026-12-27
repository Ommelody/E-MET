import { useEffect, useRef, useSyncExternalStore } from "react";
import { AlertTriangle, HelpCircle, Info } from "lucide-react";
import { Button } from "../ui";

/* หน้าต่างยืนยัน / แจ้งเตือนตามธีมระบบ ใช้แทน window.confirm และ window.alert
     if (!(await confirmDialog("ลบรายการนี้?\nกู้คืนไม่ได้", { ok: "ลบ", danger: true }))) return;
   บรรทัดแรกของข้อความเป็นหัวเรื่อง ที่เหลือเป็นรายละเอียด */
interface Dialog { kind: "confirm" | "alert"; message: string; ok: string; cancel: string; danger: boolean; done: (yes: boolean) => void }
let queue: Dialog[] = [];
const listeners = new Set<() => void>();
const update = (next: Dialog[]) => { queue = next; listeners.forEach((f) => f()); };
const show = (d: Omit<Dialog, "done">) => new Promise<boolean>((done) => update([...queue, { ...d, done }]));

/** ถามยืนยัน — คืน true เมื่อกดปุ่มยืนยัน */
export const confirmDialog = (message: string, { ok = "ตกลง", cancel = "ยกเลิก", danger = false } = {}) => show({ kind: "confirm", message, ok, cancel, danger });
/** แจ้งให้ทราบ */
export const alertDialog = (message: string) => show({ kind: "alert", message, ok: "ตกลง", cancel: "", danger: false });

/** วางไว้ครั้งเดียวที่ main.tsx นอก App เพื่อให้ยังแสดงอยู่ตอนออกจากระบบ */
export function DialogHost() {
  const dialog = useSyncExternalStore((f) => { listeners.add(f); return () => listeners.delete(f); }, () => queue[0]);
  const box = useRef<HTMLDivElement>(null);
  const close = (yes: boolean) => {
    if (!dialog || queue[0] !== dialog) return; // กดรัว ๆ ต้องไม่ปิดหน้าต่างถัดไป
    update(queue.slice(1));
    dialog.done(yes);
  };

  useEffect(() => {
    if (!dialog) return;
    const before = document.activeElement as HTMLElement | null;
    // เรื่องที่ย้อนกลับไม่ได้ ให้ปุ่มยกเลิกเป็นปุ่มตั้งต้น กัน Enter พลาด
    box.current?.querySelector<HTMLElement>(dialog.danger ? "[data-cancel]" : "[data-ok]")?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(false); return; }
      if (e.key !== "Tab") return;
      const buttons = [...box.current!.querySelectorAll("button")];
      const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
      e.preventDefault();
      buttons[(at + (e.shiftKey ? -1 : 1) + buttons.length) % buttons.length].focus();
    };
    window.addEventListener("keydown", onKey, true);
    return () => { window.removeEventListener("keydown", onKey, true); before?.focus?.(); };
  }, [dialog]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!dialog) return null;
  const [title, ...rest] = dialog.message.split("\n");
  const detail = rest.join("\n").trim();
  const Icon = dialog.danger ? AlertTriangle : dialog.kind === "alert" ? Info : HelpCircle;
  return (
    <div className="fixed inset-0 z-[90] flex items-center justify-center overflow-y-auto bg-slate-900/40 p-4 backdrop-blur-sm" onClick={() => close(false)}>
      <div ref={box} role="alertdialog" aria-modal="true" aria-labelledby="dialog-title" aria-describedby={detail ? "dialog-detail" : undefined}
        className="w-full max-w-md rounded-2xl bg-white p-5 shadow-2xl sm:p-6" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start gap-3.5">
          <div className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full ${dialog.danger ? "bg-rose-100 text-rose-600" : "bg-brand-50 text-brand-700"}`}><Icon className="h-5 w-5" /></div>
          <div className="min-w-0 flex-1 pt-1.5">
            <h3 id="dialog-title" className="m-0 break-words text-base font-bold leading-snug text-slate-800">{title}</h3>
            {detail && <p id="dialog-detail" className="mb-0 mt-2 whitespace-pre-line break-words text-sm leading-relaxed text-slate-600">{detail}</p>}
          </div>
        </div>
        <div className="mt-6 flex justify-end gap-2">
          {dialog.kind === "confirm" && <Button data-cancel variant="outline" onClick={() => close(false)}>{dialog.cancel}</Button>}
          <Button data-ok variant={dialog.danger ? "danger" : "primary"} onClick={() => close(true)}>{dialog.ok}</Button>
        </div>
      </div>
    </div>
  );
}
