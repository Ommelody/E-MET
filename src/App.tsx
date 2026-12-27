import { useEffect, useMemo, useRef, useState } from "react";
import {
  LayoutDashboard, Package, FilePlus2, ClipboardCheck, PackagePlus,
  History as HistoryIcon, BarChart3, Shield, LogOut, Menu, Megaphone, ArrowLeftRight, FileSpreadsheet, ShoppingCart, ScrollText,
  DatabaseZap, PanelLeftClose, PanelLeftOpen, ClipboardList, Scale, Palette, Check, CalendarDays, MessageCircle, Settings as SettingsIcon, UserRound, ChevronDown, Plug, FlaskConical, Database, Repeat, BookOpen, SlidersHorizontal,
} from "lucide-react";
import Login from "./screens/Login";
import Announcements from "./screens/Announcements";
import Movement from "./screens/Movement";
import GoodIssueSAP from "./screens/GoodIssueSAP";
import Purchasing from "./screens/Purchasing";
import Audit from "./screens/Audit";
import Dashboard from "./screens/Dashboard";
import Inventory from "./screens/Inventory";
import Requisition from "./screens/Requisition";
import History from "./screens/History";
import Approvals from "./screens/Approvals";
import GoodsReceipt from "./screens/GoodsReceipt";
import StockCount from "./screens/StockCount";
import StockAdjust from "./screens/StockAdjust";
import StockAdjustModal from "./StockAdjustModal";
import SapStock from "./screens/SapStock";
import SapItems from "./screens/SapItems";
import Reports from "./screens/Reports";
import Admin from "./screens/Admin";
import SystemSettings from "./screens/Settings";
import Connections from "./screens/Connections";
import Profile from "./screens/Profile";
import QuickSearch from "./QuickSearch";
import ManualViewer, { canEmbedPdf, openManualInNewTab } from "./ManualViewer";
import Chat, { type ChatTarget } from "./screens/Chat";
import { authApi, chatApi, badgesApi, setDbEnv, type MenuBadges, type DbEnv } from "./lib/api";
import { ToastProvider, AppLogo, Modal, Button, inputClass } from "./ui";
import { THEMES, FONTS, useTheme } from "./theme";
import { alertDialog } from "./lib/dialog";
import type { User } from "./types";

const STORAGE_KEY = "thamc_user";
const ROLE_LABEL: Record<string, string> = { Admin: "ผู้ดูแลระบบ", Manager: "หัวหน้างาน", Staff: "เจ้าหน้าที่พัสดุ", User: "ผู้ใช้งาน" };
const SIDEBAR_KEY = "thamc_sidebar_collapsed";

type TabId = "announcements" | "dashboard" | "inventory" | "movement" | "requisition" | "approvals" | "goods-receipt" | "stock-count" | "stock-adjust" | "sap-stock" | "sap-items" | "reports" | "good-issue-sap" | "purchasing" | "audit" | "history" | "admin" | "settings" | "connections" | "profile" | "chat";

interface NavItem { id: TabId; label: string; icon: React.ComponentType<any>; roles?: string[]; group?: string; }

const NAV: NavItem[] = [
  { id: "announcements", label: "ประกาศข่าวสาร", icon: Megaphone, group: "ภาพรวม" },
  { id: "dashboard", label: "แดชบอร์ด", icon: LayoutDashboard, group: "ภาพรวม" },
  { id: "chat", label: "สนทนา", icon: MessageCircle, group: "ภาพรวม" },
  { id: "requisition", label: "สร้างใบเบิก", icon: FilePlus2, group: "งานเบิกจ่าย" },
  { id: "history", label: "ประวัติใบเบิก", icon: HistoryIcon, group: "งานเบิกจ่าย" },
  { id: "approvals", label: "อนุมัติใบเบิก", icon: ClipboardCheck, roles: ["Admin", "Manager", "Staff"], group: "งานเบิกจ่าย" },
  { id: "inventory", label: "คลังพัสดุ", icon: Package, group: "คลังและสต๊อก" },
  { id: "goods-receipt", label: "รับวัสดุเข้าคลัง", icon: PackagePlus, roles: ["Admin", "Manager", "Staff"], group: "คลังและสต๊อก" },
  { id: "stock-adjust", label: "ปรับปรุงสต๊อก", icon: SlidersHorizontal, roles: ["Admin", "Manager", "Staff"], group: "คลังและสต๊อก" },
  { id: "stock-count", label: "ตรวจนับสต๊อก", icon: ClipboardList, roles: ["Admin", "Manager", "Staff"], group: "คลังและสต๊อก" },
  { id: "sap-items", label: "พัสดุจาก SAP", icon: DatabaseZap, roles: ["Admin", "Manager", "Staff"], group: "คลังและสต๊อก" },
  { id: "sap-stock", label: "เทียบยอด SAP", icon: Scale, roles: ["Admin", "Manager", "Staff"], group: "คลังและสต๊อก" },
  { id: "purchasing", label: "จุดสั่งซื้ออัตโนมัติ", icon: ShoppingCart, roles: ["Admin", "Manager", "Staff"], group: "คลังและสต๊อก" },
  { id: "movement", label: "การเคลื่อนไหวพัสดุ", icon: ArrowLeftRight, roles: ["Admin", "Manager", "Staff"], group: "คลังและสต๊อก" },
  { id: "reports", label: "รายงาน", icon: BarChart3, roles: ["Admin", "Manager", "Staff"], group: "รายงานและข้อมูล" },
  { id: "good-issue-sap", label: "Good Issue SAP", icon: FileSpreadsheet, roles: ["Admin", "Manager", "Staff"], group: "รายงานและข้อมูล" },
  { id: "audit", label: "บันทึกการใช้งาน", icon: ScrollText, roles: ["Admin"], group: "ตั้งค่าระบบ" },
  { id: "admin", label: "ผู้ดูแลระบบ", icon: Shield, roles: ["Admin"], group: "ตั้งค่าระบบ" },
  { id: "settings", label: "ตั้งค่าระบบ", icon: SettingsIcon, roles: ["Admin"], group: "ตั้งค่าระบบ" },
  { id: "connections", label: "การเชื่อมต่อระบบ", icon: Plug, roles: ["Admin"], group: "ตั้งค่าระบบ" },
];

const ALL_TABS: TabId[] = [...NAV.map((n) => n.id), "profile"];
const DEFAULT_TAB: TabId = "announcements";

// แต่ละหน้ามี URL ของตัวเอง เช่น /announcements, /requisition (ตาม id ของเมนู)
const tabFromPath = (path: string): TabId | null => {
  const seg = path.replace(/^\/+|\/+$/g, "").split("/")[0];
  return (ALL_TABS as string[]).includes(seg) ? (seg as TabId) : null;
};
const pathOf = (t: TabId) => `/${t}`;

const canAccess = (t: TabId, user: User | null) => {
  const n = NAV.find((x) => x.id === t);
  return !n || !n.roles || (!!user && n.roles.includes(user.role));
};

const GROUP_ORDER = ["ภาพรวม", "งานเบิกจ่าย", "คลังและสต๊อก", "รายงานและข้อมูล", "ตั้งค่าระบบ"];

export default function App() {
  const [user, setUser] = useState<User | null>(() => {
    try { const s = localStorage.getItem(STORAGE_KEY); return s ? (JSON.parse(s) as User) : null; } catch { return null; }
  });
  const [tab, setTabState] = useState<TabId>(() => tabFromPath(window.location.pathname) || DEFAULT_TAB);
  // เปลี่ยนหน้า = เปลี่ยน URL (push เพื่อให้ปุ่มย้อนกลับ/ไปข้างหน้าของเบราว์เซอร์ใช้ได้)
  const setTab = (t: TabId, replace = false) => {
    setTabState(t);
    if (window.location.pathname !== pathOf(t)) {
      if (replace) window.history.replaceState(null, "", pathOf(t));
      else window.history.pushState(null, "", pathOf(t));
    }
  };
  // เปลี่ยนหน้าแล้วเลื่อนกลับขึ้นบนสุด (เนื้อหาเลื่อนใน #app-scroll ไม่ใช่ทั้งหน้า)
  useEffect(() => { document.getElementById("app-scroll")?.scrollTo(0, 0); }, [tab]);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(() => { try { return localStorage.getItem(SIDEBAR_KEY) === "1"; } catch { return false; } });
  const [themeOpen, setThemeOpen] = useState(false);
  const [connectionsTab, setConnectionsTab] = useState<"sap" | undefined>();
  const [movementQuery, setMovementQuery] = useState("");
  const [profileOpen, setProfileOpen] = useState(false);
  const [manualOpen, setManualOpen] = useState(false);
  // Admin สลับโหมด Demo / Production (แสดงเมื่อเปิดโหมด Demo ไว้)
  const [envOptions, setEnvOptions] = useState<{ id: DbEnv; label: string }[]>([]);
  const [switchTo, setSwitchTo] = useState<DbEnv | null>(null);
  const [switchPw, setSwitchPw] = useState("");
  const [switchErr, setSwitchErr] = useState("");
  const [switching, setSwitching] = useState(false);
  const { prefs, setTheme, setFont } = useTheme();
  const [chatUnread, setChatUnread] = useState(0);
  const [chatTarget, setChatTarget] = useState<ChatTarget>(null);
  const [badges, setBadges] = useState<MenuBadges | null>(null);
  const lowStockAt = useRef(0);
  const toggleCollapsed = () => setCollapsed((c) => { try { localStorage.setItem(SIDEBAR_KEY, c ? "0" : "1"); } catch { /* ignore */ } return !c; });

  const setAndStore = (u: User | null) => {
    if (u) localStorage.setItem(STORAGE_KEY, JSON.stringify(u));
    else localStorage.removeItem(STORAGE_KEY);
    setUser(u);
  };

  // ออกจากระบบ: ลบ session ฝั่งเซิร์ฟเวอร์ (cookie) แล้วล้างข้อมูลในเครื่อง
  const logout = () => {
    authApi.logout().catch(() => {});
    setAndStore(null);
    setTab(DEFAULT_TAB, true);
  };

  // เซิร์ฟเวอร์ตอบว่ายังไม่ได้เข้าสู่ระบบ (session หมดอายุ / บัญชีถูกปิด) → กลับหน้าเข้าสู่ระบบ
  const userRef = useRef(user);
  userRef.current = user;
  useEffect(() => {
    const onUnauthorized = (e: Event) => {
      if (!userRef.current) return;
      userRef.current = null;
      setAndStore(null);
      alertDialog((e as CustomEvent).detail || "กรุณาเข้าสู่ระบบใหม่");
    };
    window.addEventListener("emet:unauthorized", onUnauthorized);
    return () => window.removeEventListener("emet:unauthorized", onUnauthorized);
  }, []);

  useEffect(() => {
    if (user?.role !== "Admin") return setEnvOptions([]);
    authApi.environments().then((r) => setEnvOptions(r.environments)).catch(() => setEnvOptions([]));
  }, [user?.username, user?.role, user?.env]);

  const doSwitch = async (target: DbEnv, password?: string) => {
    setSwitching(true);
    setSwitchErr("");
    try {
      const u = await authApi.switchEnv(target, password);
      setDbEnv(target);
      setAndStore(u);
      setSwitchTo(null);
      setSwitchPw("");
      // โหลดหน้าใหม่ให้ทุกหน้าดึงข้อมูลจากฐานใหม่
      window.location.assign(pathOf(DEFAULT_TAB));
    } catch (e: any) {
      setSwitchErr(e.message);
      setSwitchTo(target);
    } finally {
      setSwitching(false);
    }
  };
  const startSwitch = (target: DbEnv) => {
    setProfileOpen(false);
    setSwitchErr("");
    setSwitchPw("");
    // ไป Demo สลับได้ทันที / ไป Production ต้องยืนยันรหัสผ่าน
    if (target === "demo") doSwitch("demo");
    else setSwitchTo("production");
  };

  // เปิดแอปแล้วตรวจ session กับเซิร์ฟเวอร์ + อัปเดตชื่อ/แผนก/สิทธิ์ล่าสุด
  useEffect(() => {
    if (!user) return;
    authApi.me().then((u) => {
      if (u && (u.role !== user.role || u.name !== user.name || u.department !== user.department || (u.env ?? "production") !== (user.env ?? "production"))) setAndStore({ ...user, ...u });
    }).catch(() => {});
  }, [user?.username]);

  const visibleNav = useMemo(
    () => NAV.filter((n) => canAccess(n.id, user)),
    [user]
  );

  // ปุ่มย้อนกลับ/ไปข้างหน้าของเบราว์เซอร์
  useEffect(() => {
    const onPop = () => setTabState(tabFromPath(window.location.pathname) || DEFAULT_TAB);
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  // URL ที่ไม่รู้จัก หรือหน้าที่สิทธิ์ไม่ถึง → กลับไปหน้าประกาศข่าวสาร (ไม่เพิ่มประวัติ)
  useEffect(() => {
    if (!user) return;
    if (!canAccess(tab, user)) setTab(DEFAULT_TAB, true);
    else if (window.location.pathname !== pathOf(tab)) window.history.replaceState(null, "", pathOf(tab));
  }, [user, tab]);

  // ตัวเลขข้อความแชทที่ยังไม่อ่าน (ดึงทุก 30 วินาที เฉพาะตอนเปิดแท็บอยู่ / หน้าแชทอัปเดตเองถี่กว่า)
  useEffect(() => {
    if (!user || tab === "chat") return;
    const load = () => { if (document.visibilityState === "visible") chatApi.unread(user).then((r) => setChatUnread(r.total || 0)).catch(() => {}); };
    load();
    const t = window.setInterval(load, 30_000);
    document.addEventListener("visibilitychange", load);
    return () => { window.clearInterval(t); document.removeEventListener("visibilitychange", load); };
  }, [user?.username, tab]);

  // ตัวเลขบนเมนูอื่น ๆ: ใบเบิกรออนุมัติ/รอจ่าย, ใบเบิกของฉันที่มีความคืบหน้า, วัสดุต่ำกว่าขั้นต่ำ
  // ดึงทุก 30 วินาที เฉพาะตอนเปิดแท็บอยู่ (วัสดุต่ำกว่าขั้นต่ำดึงทุก 5 นาที เพราะต้องอ่านทั้งตาราง)
  useEffect(() => {
    if (!user) return;
    const seenKey = `thamc_history_seen_${user.username}`;
    // เปิดหน้าประวัติ = ถือว่าเห็นความคืบหน้าแล้ว / ครั้งแรกเริ่มนับจากตอนนี้
    if (tab === "history" || !localStorage.getItem(seenKey)) {
      try { localStorage.setItem(seenKey, new Date().toISOString()); } catch { /* ignore */ }
    }
    const staff = ["Admin", "Manager", "Staff"].includes(user.role);
    const load = () => {
      if (document.visibilityState !== "visible") return;
      const wantStock = staff && Date.now() - lowStockAt.current > 5 * 60_000;
      badgesApi.get(user, localStorage.getItem(seenKey) || undefined, wantStock).then((r) => {
        // บัญชีถูกปิดการใช้งาน/ลบ ระหว่างที่ยังเปิดเว็บอยู่ → ออกจากระบบทันที
        if (r.accountDisabled) {
          authApi.logout().catch(() => {});
          setAndStore(null);
          alertDialog("บัญชีของคุณถูกปิดการใช้งาน กรุณาติดต่อผู้ดูแลระบบ");
          return;
        }
        if (wantStock) lowStockAt.current = Date.now();
        setBadges((prev) => ({ ...r, lowStock: r.lowStock ?? prev?.lowStock }));
      }).catch(() => {});
    };
    load();
    const t = window.setInterval(load, 30_000);
    const onRefresh = () => { lowStockAt.current = 0; load(); };
    document.addEventListener("visibilitychange", load);
    window.addEventListener("emet:badges-refresh", onRefresh);
    return () => { window.clearInterval(t); document.removeEventListener("visibilitychange", load); window.removeEventListener("emet:badges-refresh", onRefresh); };
  }, [user?.username, user?.role, tab]);

  // ชื่อแท็บเบราว์เซอร์ตามหน้า
  useEffect(() => {
    const label = tab === "profile" ? "โปรไฟล์" : NAV.find((n) => n.id === tab)?.label;
    document.title = user && label ? `${label} · THAMC e-Material` : "THAMC e-Material";
  }, [user, tab]);

  // ยังไม่เข้าสู่ระบบ: คง URL เดิมไว้ เพื่อให้ลิงก์ตรง (เช่น /approvals) พาไปหน้านั้นหลังล็อกอิน
  if (!user) return <ToastProvider><Login onLogin={(u) => { setAndStore(u); setTab(tabFromPath(window.location.pathname) || DEFAULT_TAB, true); }} /></ToastProvider>;

  const go = (t: TabId) => { setTab(t); setMobileOpen(false); setConnectionsTab(undefined); setMovementQuery(""); };
  const openReqChat = (reqId: string) => { setChatTarget({ kind: "requisition", id: reqId }); go("chat"); };
  const openMovement = (code: string) => { go("movement"); setMovementQuery(code); };
  const canAdjust = canAccess("stock-adjust", user);
  const countBadge = (n: number, cls = "", tone = "bg-rose-500", title?: string) => n > 0 && (
    <span title={title} className={`flex h-[18px] min-w-[18px] items-center justify-center rounded-full px-1 text-[10px] font-bold leading-none text-white ${tone} ${cls}`}>{n > 99 ? "99+" : n}</span>
  );
  const unreadBadge = (cls = "") => countBadge(chatUnread, cls);
  // ตัวเลขของแต่ละเมนู (สีแดง = มีงานต้องทำ / สีส้ม = แจ้งเตือนสต๊อก)
  const navBadge = (id: string): { n: number; tone?: string; title?: string } => {
    if (id === "chat") return { n: tab === "chat" ? 0 : chatUnread, title: `ข้อความยังไม่อ่าน ${chatUnread}` };
    if (!badges) return { n: 0 };
    if (id === "approvals") {
      const a = badges.approvals;
      const parts = [a.manager > 0 && `รออนุมัติ ${a.manager}`, a.stock > 0 && `รอจ่าย ${a.stock}`].filter(Boolean).join(" · ");
      return { n: a.total, title: parts ? `ใบเบิก ${parts}` : undefined };
    }
    if (id === "history") return { n: tab === "history" ? 0 : badges.history, title: `ใบเบิกของคุณมีความคืบหน้า ${badges.history} ใบ` };
    if (id === "admin") return { n: badges.pendingUsers || 0, title: `ผู้สมัครใหม่รออนุมัติ ${badges.pendingUsers || 0} คน` };
    if (id === "goods-receipt") return { n: badges.sapReceipts || 0, title: `ใบรับจาก SAP รอจัดการ ${badges.sapReceipts || 0} รายการ` };
    if (id === "inventory") return { n: badges.lowStock || 0, tone: "bg-amber-500", title: `วัสดุต่ำกว่าจุดสั่งซื้อขั้นต่ำ ${badges.lowStock || 0} รายการ` };
    return { n: 0 };
  };

  // เมนูล่างมือถือ: 4 เมนูหลักตามสิทธิ์ + ปุ่ม "เพิ่มเติม" เปิด drawer
  const bottomPriority = ["announcements", "requisition", "history", "approvals", "inventory"];
  const bottomMain = bottomPriority
    .map((id) => visibleNav.find((n) => n.id === id))
    .filter(Boolean)
    .slice(0, 4) as typeof NAV;
  const bottomNav = [...bottomMain, { id: "__more", label: "เพิ่มเติม", icon: Menu } as any];
  // ปุ่ม "เพิ่มเติม" รวมตัวเลขของเมนูที่ไม่ได้อยู่บนแถบล่าง (ยกเว้นแชท ซึ่งมีไอคอนบนแถบหัวอยู่แล้ว)
  const hiddenBadges = visibleNav.filter((n) => n.id !== "chat" && !bottomMain.some((m) => m.id === n.id)).map((n) => navBadge(n.id));
  const moreBadge = { n: hiddenBadges.reduce((s, x) => s + x.n, 0), tone: hiddenBadges.some((x) => x.n > 0 && !x.tone) ? undefined : "bg-amber-500" };

  // mini = ย่อเหลือแต่ไอคอน (เฉพาะจอใหญ่) ส่วนใน drawer มือถือแสดงเต็มเสมอ
  const Sidebar = ({ mini }: { mini: boolean }) => (
    <div className="flex h-full flex-col">
      <div className={`flex items-center gap-2.5 py-[18px] ${mini ? "justify-center px-0" : "px-[18px]"}`}>
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand text-white"><AppLogo className="h-7 w-7" /></div>
        {!mini && (
          <div className="min-w-0">
            <div className="truncate text-[15px] font-bold text-slate-800">THAMC e-Material</div>
            <div className="truncate text-[11px] text-slate-500">ศูนย์การแพทย์ธรรมศาสตร์</div>
          </div>
        )}
      </div>

      <nav className="flex-1 overflow-y-auto overflow-x-hidden px-3 pb-2">
        {GROUP_ORDER.filter((g) => visibleNav.some((n) => n.group === g)).map((g) => (
          <div key={g} className={mini ? "mt-1.5 border-t border-slate-100 pt-1.5 first:mt-0 first:border-t-0" : "mb-1"}>
            {!mini && <div className="px-3 pb-1 pt-3 text-[11px] font-semibold text-slate-400">{g}</div>}
            <div className="space-y-0.5">
              {visibleNav.filter((n) => n.group === g).map((n) => {
                const Icon = n.icon;
                const active = tab === n.id;
                const b = navBadge(n.id);
                return (
                  <button key={n.id} onClick={() => go(n.id)} title={mini ? (b.n > 0 && b.title ? `${n.label} (${b.title})` : n.label) : undefined}
                    className={`flex w-full cursor-pointer items-center gap-3 whitespace-nowrap rounded-[11px] border-none py-2.5 text-left text-sm font-medium transition ${mini ? "justify-center px-0" : "px-3"} ${active ? "bg-brand text-white shadow-[0_8px_18px_-10px_var(--brand)]" : "bg-transparent text-slate-700 hover:bg-brand-50 hover:text-brand-800"}`}>
                    <span className="relative flex shrink-0"><Icon className="h-[18px] w-[18px] shrink-0" />{mini && countBadge(b.n, "absolute -right-2.5 -top-2", b.tone)}</span>{!mini && n.label}
                    {!mini && countBadge(b.n, `ml-auto ${active ? "ring-2 ring-white/70" : ""}`, b.tone, b.title)}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </nav>

      {!mini && <div className="border-t border-slate-100 p-3 text-center text-[10.5px] text-slate-400">พัฒนาโดย SAWARiN</div>}
    </div>
  );

  const currentLabel = tab === "profile" ? "โปรไฟล์" : NAV.find((n) => n.id === tab)?.label || "";
  const today = new Date().toLocaleDateString("th-TH", { day: "numeric", month: "short", year: "numeric" });

  const ThemePicker = (
    <div className="relative shrink-0">
      <button onClick={() => setThemeOpen((o) => !o)} title="เลือกธีมสี" aria-label="เลือกธีมสี"
        className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-[10px] border-none bg-transparent text-slate-500 transition hover:bg-brand-50 hover:text-brand-800">
        <Palette className="h-[18px] w-[18px]" />
      </button>
      {themeOpen && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setThemeOpen(false)} />
          <div className="absolute right-0 top-11 z-50 w-[272px] rounded-2xl border border-slate-200 bg-white p-4 shadow-[0_18px_40px_-12px_rgba(15,23,42,.25)]">
            <div className="mb-2.5 text-[13px] font-bold text-slate-800">ธีมสีของระบบ</div>
            <div className="grid grid-cols-4 gap-2">
              {THEMES.map((t) => {
                const on = prefs.theme === t.id;
                return (
                  <button key={t.id} onClick={() => setTheme(t.id)} title={t.name}
                    className={`flex cursor-pointer flex-col items-center gap-1.5 rounded-[10px] border bg-white px-1 py-2 text-[11px] text-slate-600 transition ${on ? "border-brand shadow-[0_0_0_2px_var(--color-brand-100)]" : "border-slate-200 hover:border-slate-300"}`}>
                    <span className="flex h-6 w-6 items-center justify-center rounded-full text-white" style={{ background: t.color }}>{on && <Check className="h-3.5 w-3.5" />}</span>
                    <span className="leading-tight">{t.name}</span>
                  </button>
                );
              })}
            </div>
            <div className="mb-2 mt-4 text-[13px] font-bold text-slate-800">ฟอนต์</div>
            <div className="flex flex-col gap-1">
              {FONTS.map((f) => (
                <button key={f} onClick={() => setFont(f)} style={{ fontFamily: `"${f}"` }}
                  className={`flex cursor-pointer items-center justify-between rounded-lg border-none px-3 py-2 text-left text-sm transition ${prefs.font === f ? "bg-brand-50 font-semibold text-brand-800" : "bg-transparent text-slate-700 hover:bg-slate-50"}`}>
                  {f}{prefs.font === f && <Check className="h-4 w-4" />}
                </button>
              ))}
            </div>
            <p className="m-0 mt-3 text-[11.5px] text-slate-400">ระบบจำค่าที่เลือกไว้ในเครื่องนี้</p>
          </div>
        </>
      )}
    </div>
  );

  const render = () => {
    switch (tab) {
      case "announcements": return <Announcements user={user} />;
      case "dashboard": return <Dashboard user={user} onNavigate={(t) => go(t as TabId)} />;
      case "inventory": return <Inventory user={user} />;
      case "requisition": return <Requisition user={user} onDone={() => setTab("history")} />;
      case "history": return <History user={user} onChat={openReqChat} />;
      case "approvals": return <Approvals user={user} onChat={openReqChat} />;
      case "chat": return <Chat user={user} target={chatTarget} onTargetHandled={() => setChatTarget(null)} onUnreadChange={setChatUnread} />;
      case "goods-receipt": return <GoodsReceipt user={user} sapWaiting={(badges?.sapReceipts || 0) > 0} />;
      case "stock-count": return <StockCount user={user} />;
      case "stock-adjust": return <StockAdjust onOpenCount={() => go("stock-count")} onOpenMovement={openMovement} />;
      case "sap-stock": return <SapStock user={user} onOpenSettings={() => { go("connections"); setConnectionsTab("sap"); }} />;
      case "sap-items": return <SapItems user={user} />;
      case "movement": return <Movement key={movementQuery} initialQuery={movementQuery} />;
      case "reports": return <Reports user={user} />;
      case "good-issue-sap": return <GoodIssueSAP user={user} />;
      case "purchasing": return <Purchasing user={user} />;
      case "audit": return <Audit user={user} />;
      case "admin": return <Admin user={user} />;
      case "settings": return <SystemSettings user={user} />;
      case "connections": return <Connections user={user} initialTab={connectionsTab} />;
      case "profile": return <Profile user={user} onUpdate={setAndStore} />;
      default: return <Dashboard user={user} onNavigate={(t) => go(t as TabId)} />;
    }
  };

  return (
    <ToastProvider>
      <div className="flex h-[100dvh] overflow-hidden bg-app font-sans">
        {/* Sidebar (desktop) — ย่อ/ขยายได้ */}
        <aside className={`hidden h-full shrink-0 flex-col overflow-hidden border-r border-slate-200/80 bg-white transition-[width] duration-200 lg:flex ${collapsed ? "w-[76px]" : "w-64"}`}><Sidebar mini={collapsed} /></aside>

        {/* Sidebar (mobile drawer) */}
        {mobileOpen && (
          <div className="fixed inset-0 z-40 lg:hidden">
            <div className="absolute inset-0 bg-slate-900/45" onClick={() => setMobileOpen(false)} />
            <aside className="absolute left-0 top-0 h-full w-[min(18rem,85vw)] bg-white shadow-xl" style={{ paddingTop: "env(safe-area-inset-top, 0px)", paddingBottom: "env(safe-area-inset-bottom, 0px)" }}><Sidebar mini={false} /></aside>
          </div>
        )}

        {/* Main */}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          {/* หัวโปรแกรมอยู่นอกส่วนที่เลื่อน — iOS 26 Safari จะไม่เบลอทับหัว (scroll-edge effect ใช้กับการเลื่อนทั้งหน้าเท่านั้น) */}
          <header className="relative z-30 flex shrink-0 items-center gap-2 border-b border-slate-200/80 bg-white px-3 sm:gap-3 pb-2.5 sm:px-4 lg:px-5 lg:pt-2.5" style={{ paddingTop: "max(10px, env(safe-area-inset-top, 0px))" }}>
            <button onClick={toggleCollapsed} title={collapsed ? "ขยายเมนู" : "ย่อเมนู"} aria-label={collapsed ? "ขยายเมนู" : "ย่อเมนู"}
              className="hidden h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-[10px] border-none bg-transparent text-slate-500 transition hover:bg-brand-50 hover:text-brand-800 lg:flex">
              {collapsed ? <PanelLeftOpen className="h-[18px] w-[18px]" /> : <PanelLeftClose className="h-[18px] w-[18px]" />}
            </button>
            <button onClick={() => setMobileOpen(true)} aria-label="เปิดเมนู" className="flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-[10px] border-none bg-brand-50 text-brand-800 lg:hidden"><Menu className="h-5 w-5" /></button>
            <div className="flex min-w-0 flex-1 items-center gap-2 md:flex-none lg:hidden">
              <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-brand"><AppLogo className="h-5 w-5" /></div>
              <span className="min-w-0 truncate text-sm font-bold text-slate-700"><span className="hidden min-[400px]:inline">THAMC </span>e-Material</span>
            </div>
            <div className="hidden truncate text-sm font-semibold text-slate-700 lg:block">{currentLabel}</div>
            <div className="flex shrink-0 justify-end md:min-w-0 md:flex-1 md:shrink md:justify-center md:px-1 lg:px-4"><QuickSearch canAdjust={canAdjust} onOpenInventory={() => go("inventory")} /></div>
            <div className="hidden items-center gap-1.5 whitespace-nowrap rounded-[10px] border border-slate-200 bg-white px-2.5 py-1.5 text-[13px] text-slate-600 md:flex"><CalendarDays className="h-4 w-4 text-slate-400" />{today}</div>
            <button onClick={() => go("chat")} title="สนทนา" aria-label="สนทนา"
              className={`relative flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-[10px] border-none transition ${tab === "chat" ? "bg-brand-50 text-brand-800" : "bg-transparent text-slate-500 hover:bg-brand-50 hover:text-brand-800"}`}>
              <MessageCircle className="h-[18px] w-[18px]" />
              {unreadBadge("absolute -right-0.5 -top-0.5 ring-2 ring-white")}
            </button>
            {ThemePicker}
            <div className="relative shrink-0">
              <button onClick={() => setProfileOpen((o) => !o)} title="บัญชีผู้ใช้" aria-label="บัญชีผู้ใช้" aria-haspopup="menu" aria-expanded={profileOpen}
                className={`flex cursor-pointer items-center gap-2 rounded-full border-none p-0 pr-1 transition xl:pr-2 ${profileOpen ? "bg-brand-50" : "bg-transparent hover:bg-brand-50"}`}>
                <span className="flex h-[34px] w-[34px] items-center justify-center rounded-full bg-brand text-sm font-bold text-white">{user.name.charAt(0)}</span>
                <span className="hidden max-w-[160px] truncate text-[13px] font-semibold text-slate-700 xl:block">{user.name}</span>
                <ChevronDown className={`hidden h-4 w-4 text-slate-400 transition xl:block ${profileOpen ? "rotate-180" : ""}`} />
              </button>
              {profileOpen && (
                <>
                  <div className="fixed inset-0 z-40" onClick={() => setProfileOpen(false)} />
                  <div role="menu" className="absolute right-0 top-11 z-50 w-[248px] overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-[0_18px_40px_-12px_rgba(15,23,42,.25)]">
                    <div className="flex items-center gap-3 border-b border-slate-100 bg-brand-50/60 px-4 py-3">
                      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-brand text-base font-bold text-white">{user.name.charAt(0)}</span>
                      <div className="min-w-0">
                        <div className="truncate text-sm font-bold text-slate-800">{user.name}</div>
                        <div className="truncate text-xs text-slate-500">{[ROLE_LABEL[user.role] || user.role, user.department].filter(Boolean).join(" · ")}</div>
                      </div>
                    </div>
                    <div className="p-1.5">
                      <button role="menuitem" onClick={() => { setProfileOpen(false); go("profile"); }}
                        className="flex w-full cursor-pointer items-center gap-3 rounded-[10px] border-none bg-transparent px-3 py-2.5 text-left text-sm font-medium text-slate-700 transition hover:bg-brand-50 hover:text-brand-800">
                        <UserRound className="h-[18px] w-[18px] shrink-0" />ดูโปรไฟล์
                      </button>
                      <button role="menuitem" onClick={() => {
                        setProfileOpen(false);
                        if (canEmbedPdf()) setManualOpen(true);
                        else openManualInNewTab().catch(() => setManualOpen(true));
                      }}
                        className="flex w-full cursor-pointer items-center gap-3 rounded-[10px] border-none bg-transparent px-3 py-2.5 text-left text-sm font-medium text-slate-700 transition hover:bg-brand-50 hover:text-brand-800">
                        <BookOpen className="h-[18px] w-[18px] shrink-0" />คู่มือการใช้งาน
                      </button>
                      {envOptions.length > 1 && (() => {
                        const target: DbEnv = user.env === "demo" ? "production" : "demo";
                        const label = target === "demo" ? "โหมด Demo" : "โหมด Production";
                        return (
                          <>
                            <div className="mx-2 my-1 border-t border-slate-100" />
                            <div className="px-3 pb-1 pt-1.5 text-[11px] font-semibold text-slate-400">
                              ตอนนี้: {user.env === "demo" ? "โหมด Demo" : "โหมด Production"}
                            </div>
                            <button role="menuitem" disabled={switching} onClick={() => startSwitch(target)}
                              className={`flex w-full cursor-pointer items-center gap-3 rounded-[10px] border-none bg-transparent px-3 py-2.5 text-left text-sm font-medium transition ${target === "demo" ? "text-amber-700 hover:bg-amber-50" : "text-slate-700 hover:bg-brand-50 hover:text-brand-800"}`}>
                              {target === "demo" ? <FlaskConical className="h-[18px] w-[18px] shrink-0" /> : <Database className="h-[18px] w-[18px] shrink-0" />}
                              <span className="min-w-0 flex-1 truncate">สลับไป {label}</span>
                              <Repeat className="h-4 w-4 shrink-0 opacity-60" />
                            </button>
                          </>
                        );
                      })()}
                      <div className="mx-2 my-1 border-t border-slate-100" />
                      <button role="menuitem" onClick={() => { setProfileOpen(false); logout(); }}
                        className="flex w-full cursor-pointer items-center gap-3 rounded-[10px] border-none bg-transparent px-3 py-2.5 text-left text-sm font-medium text-rose-600 transition hover:bg-rose-50 hover:text-rose-700">
                        <LogOut className="h-[18px] w-[18px] shrink-0" />ออกจากระบบ
                      </button>
                    </div>
                  </div>
                </>
              )}
            </div>
          </header>
          {user.env === "demo" && (
            <div role="status" className="flex shrink-0 items-center justify-center gap-2 border-b border-amber-200 bg-amber-50 px-3 py-1.5 text-center text-[12.5px] font-medium text-amber-800">
              <FlaskConical className="h-4 w-4 shrink-0" />
              <span>โหมด Demo · ข้อมูลตัวอย่าง ไม่ใช่ข้อมูลจริง</span>
            </div>
          )}
          <div id="app-scroll" className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
            <main className="mx-auto w-full max-w-7xl px-4 pt-4 pb-[calc(6rem+env(safe-area-inset-bottom))] sm:px-6 sm:pt-6 md:px-8 md:pt-8 lg:pb-8">{render()}</main>
          </div>
        </div>

        <Modal open={!!switchTo} onClose={() => !switching && setSwitchTo(null)} title={switchTo === "production" ? "สลับไปโหมด Production" : "สลับไปโหมด Demo"} width="max-w-sm">
          <form onSubmit={(e) => { e.preventDefault(); if (switchTo) doSwitch(switchTo, switchPw || undefined); }} className="flex flex-col gap-3">
            {switchTo === "production" && (
              <>
                <p className="m-0 text-sm text-slate-600">ยืนยันรหัสผ่านของบัญชี <b>{user.username}</b> ในฐาน Production</p>
                <input type="password" autoFocus autoComplete="current-password" className={inputClass} value={switchPw} onChange={(e) => setSwitchPw(e.target.value)} placeholder="รหัสผ่าน Production" required />
              </>
            )}
            {switchErr && <p className="m-0 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-[13px] text-rose-700">{switchErr}</p>}
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setSwitchTo(null)} disabled={switching}>ยกเลิก</Button>
              <Button type="submit" disabled={switching}>{switching ? "กำลังสลับ…" : "สลับโหมด"}</Button>
            </div>
          </form>
        </Modal>

        {canAdjust && <StockAdjustModal />}
        {manualOpen && <ManualViewer onClose={() => setManualOpen(false)} />}

        {/* Bottom nav (mobile) */}
        <nav className="fixed inset-x-0 bottom-0 z-30 flex items-stretch justify-around border-t border-slate-200 bg-white lg:hidden" style={{ paddingBottom: "env(safe-area-inset-bottom, 0px)" }}>
          {bottomNav.map((n) => {
            const Icon = n.icon;
            const active = tab === n.id;
            const b = n.id === "__more" ? moreBadge : navBadge(n.id);
            return (
              <button key={n.id} onClick={() => n.id === "__more" ? setMobileOpen(true) : go(n.id as TabId)}
                className={`flex min-w-0 flex-1 cursor-pointer flex-col items-center gap-0.5 border-none bg-transparent py-2 text-[10px] font-medium transition ${active ? "text-brand" : "text-slate-400"}`}>
                <span className="relative flex"><Icon className="h-[22px] w-[22px]" strokeWidth={active ? 2.5 : 2} />{countBadge(b.n, "absolute -right-2.5 -top-1.5 ring-2 ring-white", b.tone)}</span>
                <span className="max-w-full truncate whitespace-nowrap px-0.5 leading-tight">{n.label}</span>
              </button>
            );
          })}
        </nav>
      </div>
    </ToastProvider>
  );
}
