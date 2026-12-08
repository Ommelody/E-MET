import { appIconDataUrl } from "./lib/appIcon";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";

/* ── ธีมสีและฟอนต์ ─────────────────────────────────────────────
   ผู้ใช้แต่ละคนเลือกได้เอง ค่าถูกจำไว้ใน localStorage ของเครื่องนั้น */
export const THEMES = [
  { id: "green", name: "เขียว THAMC", color: "#1f6b46" },
  { id: "blue", name: "น้ำเงิน", color: "#1d5fbf" },
  { id: "teal", name: "เขียวหัวเป็ด", color: "#0f766e" },
  { id: "purple", name: "ม่วง", color: "#5b4df6" },
  { id: "orange", name: "ส้มอิฐ", color: "#c2560f" },
  { id: "pink", name: "ชมพู", color: "#be185d" },
  { id: "maroon", name: "เลือดหมู", color: "#9f1239" },
  { id: "slate", name: "เทาเข้ม", color: "#334155" },
] as const;

export const FONTS = ["IBM Plex Sans Thai", "Prompt", "Sarabun"] as const;

const KEY = "thamc_theme";
type Prefs = { theme: string; font: string };
const DEFAULT: Prefs = { theme: "green", font: "IBM Plex Sans Thai" };

function load(): Prefs {
  try { return { ...DEFAULT, ...JSON.parse(localStorage.getItem(KEY) || "{}") }; } catch { return DEFAULT; }
}

function apply(p: Prefs) {
  const color = (THEMES.find((t) => t.id === p.theme) || THEMES[0]).color;
  const root = document.documentElement;
  root.style.setProperty("--brand", color);
  root.style.setProperty("--app-font", `"${p.font}"`);
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", color);
  applyIcon(p.theme === DEFAULT.theme ? null : color);
}

// ไอคอนบนแท็บ (และ iOS ตอนกด "เพิ่มไปยังหน้าจอโฮม") เปลี่ยนสีตามธีม
// ธีมเขียว THAMC ใช้ไฟล์ไอคอนเดิมใน public/
function applyIcon(color: string | null) {
  document.querySelectorAll<HTMLLinkElement>('link[rel="icon"], link[rel="apple-touch-icon"]').forEach((l) => {
    if (l.dataset.orig === undefined) { l.dataset.orig = l.getAttribute("href") || ""; l.dataset.origType = l.getAttribute("type") || ""; }
    if (!color) { l.href = l.dataset.orig; if (l.dataset.origType) l.type = l.dataset.origType; else l.removeAttribute("type"); return; }
    if (l.rel === "icon") { l.href = appIconDataUrl(color); l.type = "image/svg+xml"; return; }
    // iOS ไม่รับ SVG สำหรับ apple-touch-icon จึงแปลงเป็น PNG 180px ก่อน
    const img = new Image();
    img.onload = () => {
      const c = document.createElement("canvas"); c.width = c.height = 180;
      c.getContext("2d")?.drawImage(img, 0, 0, 180, 180);
      try { l.href = c.toDataURL("image/png"); } catch { /* ignore */ }
    };
    img.src = appIconDataUrl(color, "full");
  });
}

// ใช้ก่อน React render เพื่อไม่ให้สีกระพริบตอนเปิดหน้า
export function applySavedTheme() { apply(load()); }

const Ctx = createContext<{ prefs: Prefs; setTheme: (id: string) => void; setFont: (f: string) => void }>({
  prefs: DEFAULT, setTheme: () => {}, setFont: () => {},
});
export const useTheme = () => useContext(Ctx);

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [prefs, setPrefs] = useState<Prefs>(load);
  useEffect(() => {
    apply(prefs);
    try { localStorage.setItem(KEY, JSON.stringify(prefs)); } catch { /* ignore */ }
  }, [prefs]);
  return (
    <Ctx.Provider value={{ prefs, setTheme: (theme) => setPrefs((p) => ({ ...p, theme })), setFont: (font) => setPrefs((p) => ({ ...p, font })) }}>
      {children}
    </Ctx.Provider>
  );
}
