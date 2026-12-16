import { useEffect, useRef, useState } from "react";
import { BookOpen, Download, ExternalLink, X } from "lucide-react";
import { manualApi, type ManualInfo } from "./lib/api";
import { Spinner } from "./ui";

/** เบราว์เซอร์นี้แสดง PDF ฝังในหน้าได้ดีไหม (มือถือ/แท็บเล็ตส่วนใหญ่แสดงไม่ครบ → เปิดแท็บใหม่แทน) */
export function canEmbedPdf() {
  const nav = navigator as Navigator & { pdfViewerEnabled?: boolean };
  const touch = window.matchMedia("(pointer: coarse)").matches;
  return nav.pdfViewerEnabled !== false && !touch && window.innerWidth >= 768;
}

/** เปิดคู่มือในแท็บใหม่ (เปิดหน้าต่างก่อนรอ API เพื่อไม่ให้ถูกบล็อก popup) */
export async function openManualInNewTab() {
  const w = window.open("", "_blank");
  try {
    const m = await manualApi.get();
    if (w) w.location.href = m.url;
    else window.location.href = m.url;
  } catch (e) {
    w?.close();
    throw e;
  }
}

/** หน้าต่างแสดงคู่มือการใช้งาน (PDF) แบบฝังในระบบ */
export default function ManualViewer({ onClose }: { onClose: () => void }) {
  const [info, setInfo] = useState<ManualInfo | null>(null);
  const [error, setError] = useState("");
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    manualApi.get().then(setInfo).catch((e) => setError(e.message));
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && closeRef.current();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const btn = "inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-[10px] border border-slate-200 bg-white px-3 text-[13px] font-semibold text-slate-600 no-underline transition hover:bg-brand-50 hover:text-brand-800";
  return (
    <div className="fixed inset-0 z-[60] flex items-stretch justify-center bg-slate-900/50 p-3 backdrop-blur-sm sm:p-6" onClick={onClose}>
      <div role="dialog" aria-label="คู่มือการใช้งานระบบ" className="flex w-full max-w-6xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex shrink-0 items-center gap-3 border-b border-slate-100 px-4 py-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-brand-700"><BookOpen className="h-[18px] w-[18px]" /></div>
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm font-bold text-slate-800">คู่มือการใช้งานระบบ</div>
            {info && <div className="truncate text-xs text-slate-500">{info.name}</div>}
          </div>
          {info && <>
            <a className={btn} href={info.url} target="_blank" rel="noopener"><ExternalLink className="h-4 w-4" /><span className="hidden sm:inline">เปิดในแท็บใหม่</span></a>
            <a className={btn} href={info.url} download={info.name}><Download className="h-4 w-4" /><span className="hidden sm:inline">ดาวน์โหลด</span></a>
          </>}
          <button onClick={onClose} aria-label="ปิด" className="flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-[10px] border-none bg-transparent text-slate-400 hover:bg-slate-100"><X className="h-5 w-5" /></button>
        </div>
        <div className="min-h-0 flex-1 bg-slate-100">
          {error ? <div className="p-8 text-center text-sm text-rose-600">{error}</div>
            : !info ? <Spinner label="กำลังโหลดคู่มือ…" />
            : <iframe title="คู่มือการใช้งานระบบ" src={info.url + "#view=FitH"} className="h-full w-full border-0" />}
        </div>
      </div>
    </div>
  );
}
