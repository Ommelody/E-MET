import { useEffect, useState } from "react";
import { Eye, EyeOff, X, Database } from "lucide-react";
import { AppLogo } from "../ui";
import { authApi, getDbEnv, setDbEnv, setDefaultDbEnv, clearDbEnv, type DbEnv } from "../lib/api";
import type { User } from "../types";

export default function Login({ onLogin }: { onLogin: (u: User) => void }) {
  const [mode, setMode] = useState<"login" | "register">("login");
  const [showPw, setShowPw] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [departments, setDepartments] = useState<string[]>([]);
  // โหมดฐานข้อมูล (แสดงตัวเลือกเมื่อผู้ดูแลระบบเปิดโหมด Demo ไว้)
  const [envs, setEnvs] = useState<{ id: DbEnv; label: string }[]>([]);
  const [env, setEnv] = useState<DbEnv>(getDbEnv);

  // login fields
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  // register fields
  const [regUsername, setRegUsername] = useState("");
  const [regPassword, setRegPassword] = useState("");
  const [regName, setRegName] = useState("");
  const [regDepartment, setRegDepartment] = useState("");

  useEffect(() => {
    authApi
      .environments()
      .then((r) => {
        setEnvs(r.environments);
        // โหมดที่เคยเลือกไว้ถูกปิดไปแล้ว → ใช้ค่าเริ่มต้น
        if (!r.environments.some((e) => e.id === getDbEnv())) clearDbEnv();
        setDefaultDbEnv(r.environments.some((e) => e.id === r.defaultEnv) ? r.defaultEnv : "production");
        setEnv(getDbEnv());
      })
      .catch(() => setEnvs([]));
  }, []);

  useEffect(() => {
    authApi.departments().then(setDepartments).catch(() => setDepartments([]));
  }, [env]);

  const pickEnv = (v: DbEnv) => {
    setDbEnv(v);
    setEnv(v);
    setError("");
    setNotice("");
  };
  const isDemo = env === "demo";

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
  const labelClass = "mb-1 block text-[13px] font-medium text-slate-600";

  const closeRegister = () => {
    setMode("login");
    setError("");
  };

  return (
    <div className="relative min-h-screen overflow-hidden font-sans text-white">
      {/* ภาพสะพานทางเดินเต็มจอ สีจริง ย้อมสีธีมบาง ๆ ด้านล่าง */}
      <picture>
        <source media="(max-width: 767px)" srcSet="/img/login-skywalk-sm.webp" />
        <img
          src="/img/login-skywalk.webp"
          alt=""
          className="fixed inset-0 h-full w-full object-cover"
          style={{ objectPosition: "50% 55%" }}
        />
      </picture>
      <div
        className="fixed inset-0"
        style={{
          background:
            "linear-gradient(to bottom, rgba(0,0,0,.3), transparent 16%, transparent 58%, color-mix(in srgb, var(--brand) 22%, transparent) 78%, color-mix(in srgb, var(--brand) 55%, transparent) 100%)",
        }}
      />

      <div
        className="relative flex min-h-screen flex-col px-5"
        style={{ paddingTop: "max(1.25rem, env(safe-area-inset-top))", paddingBottom: "max(1rem, env(safe-area-inset-bottom))" }}
      >
        <header className="flex items-center gap-2.5 md:px-5 md:pt-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-brand md:h-10 md:w-10">
            <AppLogo className="h-6 w-6 md:h-7 md:w-7" />
          </div>
          <div className="leading-tight">
            <div className="text-[15px] font-semibold">THAMC e-Material</div>
            <div className="text-[11.5px] text-white/75">Inventory Management</div>
          </div>
        </header>

        {/* หน้าต่างล็อคอินเล็ก ๆ กลางทางเดิน */}
        <main className="flex flex-1 items-center justify-center py-8">
          <div className="w-full max-w-[340px] rounded-xl bg-white p-6 text-slate-800 shadow-[0_20px_50px_-20px_rgba(0,0,0,.55)]">
            <h1 className="m-0 text-[20px] font-semibold text-slate-900">เข้าสู่ระบบ</h1>
            <p className="m-0 mt-0.5 mb-5 text-[13px] text-slate-500">ระบบเบิกจ่ายพัสดุ</p>

            <form onSubmit={handleLogin} className="flex flex-col gap-3.5">
              {envs.length > 1 && (
                <div>
                  <label className={labelClass} htmlFor="login-env">ฐานข้อมูล</label>
                  <div className="relative flex items-center">
                    <Database className={`pointer-events-none absolute left-3 h-4 w-4 ${isDemo ? "text-amber-600" : "text-slate-400"}`} />
                    <select
                      id="login-env"
                      className={fieldClass + " pl-9 " + (isDemo ? "border-amber-300 bg-amber-50 text-amber-900" : "")}
                      value={env}
                      onChange={(e) => pickEnv(e.target.value as DbEnv)}
                    >
                      {envs.map((e) => (
                        <option key={e.id} value={e.id}>{e.label}</option>
                      ))}
                    </select>
                  </div>
                  {isDemo && <p className="m-0 mt-1 text-[12px] text-amber-700">ทดลองใช้งานกับข้อมูลตัวอย่าง ไม่กระทบข้อมูลจริง</p>}
                </div>
              )}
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
              {error && isLogin && <p className="m-0 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-[13px] text-rose-700">{error}</p>}
              <button
                type="submit"
                disabled={loading}
                className="mt-1 cursor-pointer rounded-lg border-none bg-brand py-2.5 text-[15px] font-semibold text-white transition hover:brightness-110 disabled:opacity-60"
              >
                {loading && isLogin ? "กำลังเข้าสู่ระบบ…" : "เข้าสู่ระบบ"}
              </button>
            </form>

            <div className="mt-5 border-t border-slate-200 pt-4 text-center text-[13.5px] text-slate-500">
              ยังไม่มีบัญชี?{" "}
              <button
                onClick={() => {
                  setMode("register");
                  setError("");
                }}
                className="cursor-pointer border-none bg-transparent p-0 text-[13.5px] font-semibold text-brand hover:underline"
              >
                ลงทะเบียนผู้ใช้ใหม่
              </button>
            </div>
          </div>
        </main>

        <footer className="text-center text-[11px] leading-relaxed text-white/70">
          © 2025 THAMC e-Material · ฝ่ายการเงินและบัญชี · พัฒนาโดย SAWARiN
        </footer>
      </div>

      {/* หน้าต่างลงทะเบียน (ใหญ่กว่า) */}
      {!isLogin && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/45 p-4"
          onMouseDown={(e) => e.target === e.currentTarget && closeRegister()}
          onKeyDown={(e) => e.key === "Escape" && closeRegister()}
        >
          <div role="dialog" aria-modal="true" aria-labelledby="reg-title" className="w-full max-w-[520px] rounded-xl bg-white text-slate-800 shadow-2xl">
            <div className="flex items-start justify-between border-b border-slate-200 px-6 py-4">
              <div>
                <h2 id="reg-title" className="m-0 text-[18px] font-semibold text-slate-900">ลงทะเบียนผู้ใช้ใหม่</h2>
                <p className="m-0 mt-0.5 text-[13px] text-slate-500">บัญชีใหม่ต้องรอผู้ดูแลระบบอนุมัติก่อนใช้งาน</p>
              </div>
              <button
                type="button"
                onClick={closeRegister}
                aria-label="ปิด"
                className="-mr-2 flex cursor-pointer border-none bg-transparent p-1.5 text-slate-400 hover:text-slate-700"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <form onSubmit={handleRegister} className="grid gap-4 px-6 py-5 sm:grid-cols-2">
              <div>
                <label className={labelClass} htmlFor="reg-username">ชื่อผู้ใช้</label>
                <input id="reg-username" autoFocus className={fieldClass} placeholder="เช่น user_name" autoComplete="username" value={regUsername} onChange={(e) => setRegUsername(e.target.value)} required />
              </div>
              <div>
                <label className={labelClass} htmlFor="reg-password">รหัสผ่าน</label>
                <input id="reg-password" type="password" className={fieldClass} autoComplete="new-password" value={regPassword} onChange={(e) => setRegPassword(e.target.value)} required />
              </div>
              <div className="sm:col-span-2">
                <label className={labelClass} htmlFor="reg-name">ชื่อ–นามสกุล</label>
                <input id="reg-name" className={fieldClass} value={regName} onChange={(e) => setRegName(e.target.value)} required />
              </div>
              <div className="sm:col-span-2">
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
              {error && (
                <p className="m-0 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-[13px] text-rose-700 sm:col-span-2">{error}</p>
              )}
              <div className="flex justify-end gap-2 pt-1 sm:col-span-2">
                <button
                  type="button"
                  onClick={closeRegister}
                  className="cursor-pointer rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-[14px] font-medium text-slate-600 hover:bg-slate-50"
                >
                  ยกเลิก
                </button>
                <button
                  type="submit"
                  disabled={loading}
                  className="cursor-pointer rounded-lg border-none bg-brand px-5 py-2.5 text-[14px] font-semibold text-white transition hover:brightness-110 disabled:opacity-60"
                >
                  {loading ? "กำลังลงทะเบียน…" : "ลงทะเบียน"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
