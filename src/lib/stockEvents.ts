import { useEffect, useRef } from "react";

/** เปิดฟอร์มปรับยอดจากเมนูใดก็ได้ — via = ชื่อเมนูที่เปิด (เก็บลงประวัติ), itemId ว่าง = ให้เลือกวัสดุในฟอร์ม */
export interface AdjustRequest { itemId?: string; via: string }
const OPEN = "emet:adjust-stock";
const CHANGED = "emet:stock-changed";

export const openStockAdjust = (detail: AdjustRequest) => window.dispatchEvent(new CustomEvent(OPEN, { detail }));

export function useStockAdjustRequest(onOpen: (r: AdjustRequest) => void) {
  const ref = useRef(onOpen);
  ref.current = onOpen;
  useEffect(() => {
    const h = (e: Event) => ref.current((e as CustomEvent<AdjustRequest>).detail);
    window.addEventListener(OPEN, h);
    return () => window.removeEventListener(OPEN, h);
  }, []);
}

/** แจ้งทุกหน้าที่เปิดอยู่ว่ายอดคงเหลือเปลี่ยน (รวมตัวเลขวัสดุใกล้หมดบนเมนู) */
export const notifyStockChanged = () => {
  window.dispatchEvent(new Event(CHANGED));
  window.dispatchEvent(new Event("emet:badges-refresh"));
};

export function useStockChanged(onChange: () => void) {
  const ref = useRef(onChange);
  ref.current = onChange;
  useEffect(() => {
    const h = () => ref.current();
    window.addEventListener(CHANGED, h);
    return () => window.removeEventListener(CHANGED, h);
  }, []);
}
