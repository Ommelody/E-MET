import { useEffect, useState } from "react";
import { Eye, EyeOff } from "lucide-react";
import { AppLogo } from "../ui";
import { authApi } from "../lib/api";
import type { User } from "../types";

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
    "w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-[15px] text-slate-800 outline-none transition placeholder:text-slate-400 focus:border-brand focus:ring-2 focus:ring-brand-100";
  const labelClass = "mb-1.5 block text-[13px] font-medium text-slate-600";

  return (
    <div className="min-h-screen bg-white font-sans md:grid md:grid-cols-[minmax(0,1fr)_minmax(380px,30%)]">
      {/* ภาพสะพานทางเดิน ย้อมสีตามธีมที่ผู้ใช้เลือก */}
      <div className="relative h-[230px] overflow-hidden text-white md:sticky md:top-0 md:h-screen">
        <picture>
          <source media="(max-width: 767px)" srcSet="/img/login-skywalk-sm.webp" />
          <img
            src="/img/login-skywalk.webp"
            alt=""
            className="absolute inset-0 h-full w-full object-cover"
            style={{ objectPosition: "50% 45%" }}
          />
        </picture>
        <div className="absolute inset-0 mix-blend-multiply" style={{ background: "var(--brand)", opacity: 0.5 }} />
        <div
          className="absolute inset-0"
          style={{
            background:
              "linear-gradient(to top, color-mix(in srgb, var(--brand) 55%, #000 45%) 0%, color-mix(in srgb, var(--brand) 40%, transparent) 38%, transparent 62%), linear-gradient(to bottom, rgba(0,0,0,.28), transparent 22%)",
          }}
        />

        <div
          className="relative flex h-full flex-col justify-between p-5 md:p-10"
          style={{ paddingTop: "max(1.25rem, env(safe-area-inset-top))" }}
        >
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-brand md:h-10 md:w-10">
              <AppLogo className="h-6 w-6 md:h-7 md:w-7" />
            </div>
            <div className="leading-tight">
              <div className="text-[15px] font-semibold">THAMC e-Material</div>
              <div className="text-[11.5px] text-white/75">Inventory Management</div>
            </div>
          </div>

          <div className="max-w-[460px]">
            <h1 className="m-0 text-[22px] font-semibold leading-snug md:text-[34px]">ระบบเบิกจ่ายพัสดุ</h1>
            <p className="m-0 mt-2 hidden text-[15px] leading-relaxed text-white/85 md:block">
              เบิก อนุมัติ และจ่ายพัสดุ พร้อมติดตามสถานะและออกรายงานได้ในที่เดียว
            </p>
            <div className="mt-6 hidden items-center gap-3 text-[12px] text-white/70 md:flex">
              <span className="h-px w-8 bg-white/50" />
              ฝ่ายการเงินและบัญชี
            </div>
          </div>
        </div>
      </div>

      {/* ฟอร์ม */}
      <div
        className="flex flex-col px-6 pt-8 md:min-h-screen md:px-10 md:py-10"
        style={{ paddingBottom: "max(1.5rem, env(safe-area-inset-bottom))" }}
      >
        <div className="flex flex-1 items-center justify-center">
          <div className="w-full max-w-[360px]">
            <h2 className="m-0 text-[24px] font-semibold text-slate-900">{isLogin ? "เข้าสู่ระบบ" : "ลงทะเบียนผู้ใช้ใหม่"}</h2>
            <p className="m-0 mt-1 mb-7 text-[14px] text-slate-500">
              {isLogin ? "ใช้ชื่อผู้ใช้และรหัสผ่านของคุณ" : "บัญชีใหม่ต้องรอผู้ดูแลระบบอนุมัติก่อนใช้งาน"}
            </p>

            {isLogin ? (
              <form onSubmit={handleLogin} className="flex flex-col gap-4">
                <div>
                  <label className={labelClass} htmlFor="login-username">ชื่อผู้ใช้</label>
                  <input
                    id="login-username"
                    className={fieldClass}
                    autoComplete="username"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    required
                  />
                </div>
                <div>
                  <label className={labelClass} htmlFor="login-password">รหัสผ่าน</label>
                  <div className="relative flex items-center">
                    <input
                      id="login-password"
                      type={showPw ? "text" : "password"}
                      className={fieldClass + " pr-11"}
                      autoComplete="current-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      required
                    />
                    <button
                      type="button"
                      onClick={() => setShowPw((v) => !v)}
                      aria-label={showPw ? "ซ่อนรหัสผ่าน" : "แสดงรหัสผ่าน"}
                      className="absolute right-2 flex cursor-pointer border-none bg-transparent p-1.5 text-slate-400 hover:text-slate-600"
                    >
                      {showPw ? <EyeOff className="h-[18px] w-[18px]" /> : <Eye className="h-[18px] w-[18px]" />}
                    </button>
                  </div>
                </div>
                {notice && !error && (
                  <p className="m-0 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-[13px] text-emerald-800">{notice}</p>
                )}
                {error && <p className="m-0 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-[13px] text-rose-700">{error}</p>}
                <button
                  type="submit"
                  disabled={loading}
                  className="mt-2 cursor-pointer rounded-lg border-none bg-brand py-3 text-[15px] font-semibold text-white transition hover:brightness-110 disabled:opacity-60"
                >
                  {loading ? "กำลังเข้าสู่ระบบ…" : "เข้าสู่ระบบ"}
                </button>
              </form>
            ) : (
              <form onSubmit={handleRegister} className="flex flex-col gap-4">
                <div>
                  <label className={labelClass} htmlFor="reg-username">ชื่อผู้ใช้</label>
                  <input id="reg-username" className={fieldClass} placeholder="เช่น user_name" autoComplete="username" value={regUsername} onChange={(e) => setRegUsername(e.target.value)} required />
                </div>
                <div>
                  <label className={labelClass} htmlFor="reg-password">รหัสผ่าน</label>
                  <input id="reg-password" type="password" className={fieldClass} autoComplete="new-password" value={regPassword} onChange={(e) => setRegPassword(e.target.value)} required />
                </div>
                <div>
                  <label className={labelClass} htmlFor="reg-name">ชื่อ–นามสกุล</label>
                  <input id="reg-name" className={fieldClass} value={regName} onChange={(e) => setRegName(e.target.value)} required />
                </div>
                <div>
                  <label className={labelClass} htmlFor="reg-dept">แผนก</label>
                  <select id="reg-dept" className={fieldClass} value={regDepartment} onChange={(e) => setRegDepartment(e.target.value)} required>
                    <option value="" disabled>
                      เลือกแผนก
                    </option>
                    {departments.map((d) => (
                      <option key={d} value={d}>
                        {d}
                      </option>
                    ))}
                  </select>
                </div>
                {error && <p className="m-0 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-[13px] text-rose-700">{error}</p>}
                <button
                  type="submit"
                  disabled={loading}
                  className="mt-2 cursor-pointer rounded-lg border-none bg-brand py-3 text-[15px] font-semibold text-white transition hover:brightness-110 disabled:opacity-60"
                >
                  {loading ? "กำลังลงทะเบียน…" : "ลงทะเบียน"}
                </button>
              </form>
            )}

            <div className="mt-7 border-t border-slate-200 pt-5 text-[14px] text-slate-500">
              {isLogin ? "ยังไม่มีบัญชี?" : "มีบัญชีอยู่แล้ว?"}{" "}
              <button
                onClick={() => {
                  setMode(isLogin ? "register" : "login");
                  setError("");
                }}
                className="cursor-pointer border-none bg-transparent p-0 text-[14px] font-semibold text-brand hover:underline"
              >
                {isLogin ? "ลงทะเบียนผู้ใช้ใหม่" : "กลับไปเข้าสู่ระบบ"}
              </button>
            </div>
          </div>
        </div>

        <div className="pt-8 text-center text-[11px] leading-relaxed text-slate-400">
          © 2025 THAMC e-Material · ฝ่ายการเงินและบัญชี · พัฒนาโดย SAWARiN
        </div>
      </div>
    </div>
  );
}
