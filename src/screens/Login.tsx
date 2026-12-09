import { useEffect, useState } from "react";
import { User as UserIcon, Lock, Eye, EyeOff, Settings } from "lucide-react";
import { AppLogo } from "../ui";
import { authApi } from "../lib/api";
import type { User } from "../types";

const ACCENT = "var(--brand)";
const mix = (pct: number) => `color-mix(in srgb, ${ACCENT} ${pct}%, transparent)`;

export default function Login({ onLogin }: { onLogin: (u: User) => void }) {
  const [mode, setMode] = useState<"login" | "register">("login");
  const [showPw, setShowPw] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [departments, setDepartments] = useState<string[]>([]);

  // login fields
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  // register fields
  const [regUsername, setRegUsername] = useState("");
  const [regPassword, setRegPassword] = useState("");
  const [regName, setRegName] = useState("");
  const [regDepartment, setRegDepartment] = useState("");

  useEffect(() => {
    authApi.departments().then(setDepartments).catch(() => setDepartments([]));
  }, []);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setNotice("");
    setLoading(true);
    try {
      const user = await authApi.login(username, password);
      onLogin(user);
    } catch (err) {
      setError(err instanceof Error ? err.message : "เข้าสู่ระบบไม่สำเร็จ");
    } finally {
      setLoading(false);
    }
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      await authApi.register({
        username: regUsername,
        password: regPassword,
        name: regName,
        department: regDepartment,
      });
      setMode("login");
      setUsername(regUsername);
      setPassword("");
      setError("");
      setNotice("ลงทะเบียนสำเร็จ บัญชีของคุณรอผู้ดูแลระบบอนุมัติก่อนเข้าใช้งาน");
    } catch (err) {
      setError(err instanceof Error ? err.message : "ลงทะเบียนไม่สำเร็จ");
    } finally {
      setLoading(false);
    }
  };

  const isLogin = mode === "login";

  const fieldClass =
    "w-full rounded-xl border-[1.5px] border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm text-slate-800 outline-none transition focus:border-brand focus:shadow-[0_0_0_3px_var(--color-brand-100)]";

  return (
    <div className="grid min-h-screen font-sans md:grid-cols-[1.05fr_1fr]" style={{ background: "var(--color-app)" }}>
      {/* BRAND PANEL */}
      <div
        className="relative hidden flex-col justify-between overflow-hidden p-11 text-white md:flex"
        style={{ background: "var(--color-brand-900)" }}
      >
        <div
          className="absolute inset-0 opacity-70"
          style={{
            backgroundImage: "radial-gradient(circle at 1px 1px, rgba(255,255,255,.09) 1px, transparent 0)",
            backgroundSize: "22px 22px",
          }}
        />
        <div
          className="absolute -right-32 -top-32 h-96 w-96 rounded-full blur-lg"
          style={{ background: `radial-gradient(circle, ${mix(53)}, transparent 70%)` }}
        />

        <div className="relative flex items-center gap-3">
          <div
            className="flex h-11 w-11 items-center justify-center rounded-xl"
            style={{ background: ACCENT, boxShadow: `0 8px 24px ${mix(45)}` }}
          >
            <AppLogo className="h-8 w-8" />
          </div>
          <div>
            <div className="text-base font-bold tracking-tight">THAMC e-Material</div>
            <div className="text-[11px] tracking-wide" style={{ color: "color-mix(in srgb, var(--brand) 25%, #cbd5e1)" }}>
              Inventory Management
            </div>
          </div>
        </div>

        <div className="relative">
          <div
            className="mb-6 inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/10 px-3 py-1.5 text-[11.5px] font-medium backdrop-blur"
            style={{ color: "color-mix(in srgb, var(--brand) 12%, #f1f5f9)" }}
          >
            <span className="h-1.5 w-1.5 rounded-full bg-green-400 shadow-[0_0_0_3px_rgba(74,222,128,.25)]" />
            ระบบเบิกจ่ายพัสดุศูนย์การแพทย์
          </div>
          <h1 className="m-0 mb-4 text-[38px] font-bold leading-[1.2] tracking-tight">
            จัดการคลังพัสดุ
            <br />
            อย่างเป็นระบบ
            <br />
            <span style={{ color: "color-mix(in srgb, var(--brand) 35%, #fff)" }}>ตั้งแต่เบิกจนจ่าย</span>
          </h1>
          <p className="m-0 max-w-[380px] text-[14.5px] leading-[1.7]" style={{ color: "color-mix(in srgb, var(--brand) 20%, #e2e8f0)" }}>
            เบิก–อนุมัติ–จ่ายของ ติดตามสถานะแบบเรียลไทม์ พร้อมรายงานและเอกสารครบวงจร
            สำหรับฝ่ายการเงินและบัญชี
          </p>
        </div>

        <div className="relative flex gap-7">
          {[
            // ["3", "ระดับอนุมัติ"],
            // ["9", "โมดูลใช้งาน"],
            // ["100%", "ตรวจสอบย้อนหลัง"],
          ].map(([n, l], i) => (
            <div key={i} className="flex items-center gap-7">
              {i > 0 && <div className="h-8 w-px bg-white/15" />}
              <div>
                <div className="text-2xl font-bold">{n}</div>
                <div className="text-[11.5px]" style={{ color: "color-mix(in srgb, var(--brand) 25%, #cbd5e1)" }}>
                  {l}
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* FORM SIDE */}
      <div className="flex min-h-screen flex-col px-8 py-10" style={{ background: "var(--color-app)", paddingTop: "max(2.5rem, env(safe-area-inset-top))", paddingBottom: "max(2.5rem, env(safe-area-inset-bottom))" }}>
        <div className="flex flex-1 items-center justify-center">
          <div className="w-full max-w-[400px]">
            <div className="mb-6 text-center">
              <h2 className="m-0 mb-1.5 text-2xl font-bold tracking-tight" style={{ color: "#1e293b" }}>
                {isLogin ? "ยินดีต้อนรับกลับ" : "สร้างบัญชีผู้ใช้"}
              </h2>
              <p className="m-0 text-[13.5px]" style={{ color: "#64748b" }}>
                {isLogin ? "ลงชื่อเข้าใช้เพื่อจัดการคลังพัสดุ" : "ลงทะเบียนเพื่อเริ่มเบิกจ่ายพัสดุ"}
              </p>
            </div>

            {/* segmented toggle */}
            <div className="mb-6 grid grid-cols-2 gap-1 rounded-xl bg-slate-100 p-1">
              {(["login", "register"] as const).map((m) => (
                <button
                  key={m}
                  onClick={() => {
                    setMode(m);
                    setError("");
                  }}
                  className="cursor-pointer rounded-[9px] border-none py-2.5 text-[13.5px] font-semibold transition"
                  style={
                    mode === m
                      ? { background: "#fff", color: "#1e293b", boxShadow: "0 1px 3px rgba(30,20,80,.12)" }
                      : { background: "transparent", color: "#64748b" }
                  }
                >
                  {m === "login" ? "เข้าสู่ระบบ" : "ลงทะเบียน"}
                </button>
              ))}
            </div>

            <div className="rounded-[18px] border border-slate-200/70 bg-white p-6 shadow-[0_12px_40px_-18px_rgba(30,20,80,.28)]">
              {isLogin ? (
                <form onSubmit={handleLogin} className="flex flex-col gap-4">
                  <div>
                    <label className="mb-1.5 block text-xs font-semibold" style={{ color: "#475569" }}>
                      ชื่อผู้ใช้ (Username)
                    </label>
                    <div className="relative flex items-center">
                      <UserIcon className="absolute left-3.5 h-4 w-4" style={{ color: "#94a3b8" }} />
                      <input
                        className={fieldClass + " pl-9"}
                        placeholder="กรอกชื่อผู้ใช้"
                        value={username}
                        onChange={(e) => setUsername(e.target.value)}
                        required
                      />
                    </div>
                  </div>
                  <div>
                    <label className="mb-1.5 block text-xs font-semibold" style={{ color: "#475569" }}>
                      รหัสผ่าน (Password)
                    </label>
                    <div className="relative flex items-center">
                      <Lock className="absolute left-3.5 h-4 w-4" style={{ color: "#94a3b8" }} />
                      <input
                        type={showPw ? "text" : "password"}
                        className={fieldClass + " pl-9 pr-11"}
                        placeholder="กรอกรหัสผ่าน"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        required
                      />
                      <button
                        type="button"
                        onClick={() => setShowPw((v) => !v)}
                        className="absolute right-2.5 flex cursor-pointer border-none bg-transparent p-1"
                        style={{ color: "#94a3b8" }}
                      >
                        {showPw ? <EyeOff className="h-[17px] w-[17px]" /> : <Eye className="h-[17px] w-[17px]" />}
                      </button>
                    </div>
                  </div>
                  {notice && !error && (
                    <p className="m-0 rounded-lg border border-emerald-100 bg-emerald-50 p-2 text-center text-xs font-semibold text-emerald-700">
                      {notice}
                    </p>
                  )}
                  {error && (
                    <p className="m-0 rounded-lg border border-rose-100 bg-rose-50 p-2 text-center text-xs font-semibold text-rose-600">
                      {error}
                    </p>
                  )}
                  <button
                    type="submit"
                    disabled={loading}
                    className="mt-1 cursor-pointer rounded-xl border-none py-3 text-[14.5px] font-bold text-white transition hover:-translate-y-px disabled:opacity-60"
                    style={{ background: ACCENT, boxShadow: `0 10px 26px -10px ${mix(80)}` }}
                  >
                    {loading ? "กำลังเข้าสู่ระบบ…" : "เข้าสู่ระบบ"}
                  </button>
                </form>
              ) : (
                <form onSubmit={handleRegister} className="flex flex-col gap-3.5">
                  <div>
                    <label className="mb-1.5 block text-xs font-semibold" style={{ color: "#475569" }}>
                      ชื่อผู้ใช้ (Username)
                    </label>
                    <input className={fieldClass} placeholder="เช่น user_name" value={regUsername} onChange={(e) => setRegUsername(e.target.value)} required />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-xs font-semibold" style={{ color: "#475569" }}>
                      รหัสผ่าน (Password)
                    </label>
                    <input type="password" className={fieldClass} placeholder="กรอกรหัสความปลอดภัย" value={regPassword} onChange={(e) => setRegPassword(e.target.value)} required />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-xs font-semibold" style={{ color: "#475569" }}>
                      ชื่อ–นามสกุล
                    </label>
                    <input className={fieldClass} placeholder="ชื่อสกุลผู้เบิก" value={regName} onChange={(e) => setRegName(e.target.value)} required />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-xs font-semibold" style={{ color: "#475569" }}>
                      แผนก
                    </label>
                    <select className={fieldClass} value={regDepartment} onChange={(e) => setRegDepartment(e.target.value)} required>
                      <option value="" disabled>
                        -- เลือกแผนก --
                      </option>
                      {departments.map((d) => (
                        <option key={d} value={d}>
                          {d}
                        </option>
                      ))}
                    </select>
                  </div>
                  {error && (
                    <p className="m-0 rounded-lg border border-rose-100 bg-rose-50 p-2 text-center text-xs font-semibold text-rose-600">
                      {error}
                    </p>
                  )}
                  <button
                    type="submit"
                    disabled={loading}
                    className="mt-1 cursor-pointer rounded-xl border-none bg-emerald-600 py-3 text-[14.5px] font-bold text-white shadow-[0_10px_26px_-12px_rgba(22,163,74,.7)] transition hover:-translate-y-px hover:bg-emerald-700 disabled:opacity-60"
                  >
                    {loading ? "กำลังลงทะเบียน…" : "ลงทะเบียน"}
                  </button>
                </form>
              )}
            </div>

            <p className="mt-5 text-center text-[12.5px]" style={{ color: "#94a3b8" }}>
              {isLogin ? "ยังไม่มีบัญชีผู้ใช้?" : "มีบัญชีอยู่แล้ว?"}{" "}
              <button
                onClick={() => {
                  setMode(isLogin ? "register" : "login");
                  setError("");
                }}
                className="cursor-pointer border-none bg-transparent p-0 text-[12.5px] font-bold"
                style={{ color: ACCENT }}
              >
                {isLogin ? "ลงทะเบียนผู้ใช้ใหม่" : "กลับเข้าสู่ระบบ"}
              </button>
            </p>
          </div>
        </div>

        <div className="pt-5 text-center text-[10.5px] leading-[1.7]" style={{ color: "#94a3b8" }}>
          © 2025 THAMC e-Material System
          <br />
          Finance and Accounting Division
          <br />
          พัฒนาโดย SAWARiN
        </div>
      </div>
    </div>
  );
}
