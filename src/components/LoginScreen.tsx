import React, { useEffect, useState } from 'react';
import { useSales } from '../context/SalesContext';
import { ensureCsrfToken } from '../utils/csrf';
import { AppLogo } from './AppLogo';
import { User, Key, Eye, EyeOff, Sun, Moon, LogIn, Loader2, AlertCircle } from 'lucide-react';

export const LoginScreen: React.FC = () => {
  const { loginWithCredentials, isDarkMode, toggleDarkMode } = useSales();
  const [usernameInput, setUsernameInput] = useState('');
  const [passwordInput, setPasswordInput] = useState('');
  const [loginError, setLoginError] = useState<string | null>(null);
  const [showPassword, setShowPassword] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Pre-warm CSRF cookie quietly while the user enters credentials
  useEffect(() => {
    ensureCsrfToken().catch(() => {});
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!usernameInput.trim() || !passwordInput.trim()) {
      setLoginError('يرجى كتابة اسم المستخدم والرمز السري');
      return;
    }

    setIsSubmitting(true);
    setLoginError(null);
    try {
      const res = await loginWithCredentials(usernameInput, passwordInput);
      if (!res.success) {
        setLoginError(res.error || 'اسم المستخدم أو الرمز السري غير صحيح');
      }
    } catch (err) {
      console.error('Error during login:', err);
      setLoginError('حدث خطأ أثناء الاتصال بقاعدة البيانات. يرجى المحاولة مرة أخرى.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div
      dir="rtl"
      className={`min-h-[100dvh] relative overflow-hidden flex flex-col justify-between transition-colors duration-300 ${
        isDarkMode ? 'bg-slate-950 text-slate-100' : 'bg-slate-50 text-slate-900'
      }`}
    >
      {/* Subtle Ambient Background Accent */}
      <div
        aria-hidden="true"
        className={`pointer-events-none absolute -top-28 left-1/2 -translate-x-1/2 w-[380px] sm:w-[560px] h-[240px] sm:h-[300px] rounded-full blur-3xl opacity-50 ${
          isDarkMode ? 'bg-emerald-900/35' : 'bg-emerald-200/60'
        }`}
      />

      {/* Top Bar */}
      <header className="relative z-10 w-full max-w-5xl mx-auto px-4 pt-3.5 pb-1 flex items-center justify-between gap-3">
        <div className="min-w-0">
          <h1
            className={`font-black text-lg sm:text-xl tracking-tight truncate ${
              isDarkMode ? 'text-emerald-400' : 'text-emerald-800'
            }`}
          >
            Tikrit Sales
          </h1>
          <p className="text-[11px] font-bold text-slate-500 dark:text-slate-400 truncate">
            نظام إدارة المبيعات والتوزيع
          </p>
        </div>

        {/* Theme Toggle */}
        <button
          type="button"
          onClick={toggleDarkMode}
          aria-label={isDarkMode ? 'تفعيل الوضع الفاتح' : 'تفعيل الوضع المظلم'}
          className={`min-h-[40px] px-3 py-1.5 rounded-xl border font-bold text-xs flex items-center gap-1.5 transition-all cursor-pointer shrink-0 active:scale-95 ${
            isDarkMode
              ? 'bg-slate-900 text-amber-300 hover:bg-slate-800 border-slate-800'
              : 'bg-white text-slate-700 hover:bg-slate-100 border-slate-200 shadow-xs'
          }`}
        >
          {isDarkMode ? (
            <>
              <Sun className="w-4 h-4 text-amber-400 shrink-0" />
              <span>فاتح</span>
            </>
          ) : (
            <>
              <Moon className="w-4 h-4 text-emerald-700 shrink-0" />
              <span>داكن</span>
            </>
          )}
        </button>
      </header>

      {/* Main Centered Login Card */}
      <main className="relative z-10 flex-1 flex items-center justify-center px-4 py-4">
        <div className="w-full max-w-[400px]">
          <div
            className={`rounded-3xl border overflow-hidden shadow-xl transition-colors ${
              isDarkMode
                ? 'bg-slate-900/95 border-slate-800 shadow-black/50 text-slate-100'
                : 'bg-white border-slate-200/90 shadow-slate-200/80 text-slate-900'
            }`}
          >
            {/* Subtle Top Accent Stripe */}
            <div className="h-1.5 w-full bg-gradient-to-l from-emerald-500 via-teal-500 to-emerald-600" />

            <div className="p-5 sm:p-7 space-y-5">
              {/* Brand Focal Logo & Title */}
              <div className="text-center space-y-2.5">
                <div className="flex items-center justify-center">
                  <div
                    className={`p-1.5 rounded-full ring-4 ${
                      isDarkMode
                        ? 'bg-slate-800/80 ring-emerald-500/15'
                        : 'bg-emerald-50/70 ring-emerald-500/10'
                    }`}
                  >
                    <AppLogo size="md" className="h-20 sm:h-24!" isPulsing={isSubmitting} />
                  </div>
                </div>
                <div className="space-y-0.5">
                  <h2 className="text-xl sm:text-2xl font-black tracking-tight">
                    تسجيل الدخول
                  </h2>
                  <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                    أدخل اسم المستخدم والرمز السري للمتابعة
                  </p>
                </div>
              </div>

              {/* Login Form */}
              <form onSubmit={handleSubmit} className="space-y-3.5">
                {/* Username Field */}
                <div className="space-y-1.5">
                  <label
                    htmlFor="login-username"
                    className="block text-xs font-bold text-slate-700 dark:text-slate-200"
                  >
                    اسم المستخدم
                  </label>
                  <div className="relative">
                    <User className="w-4 h-4 text-emerald-600 dark:text-emerald-400 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="login-username"
                      type="text"
                      autoComplete="username"
                      value={usernameInput}
                      onChange={(e) => {
                        setUsernameInput(e.target.value);
                        setLoginError(null);
                      }}
                      placeholder="أدخل اسم المستخدم"
                      className={`w-full h-12 pl-3.5 pr-10 rounded-2xl border font-bold text-sm outline-none transition-all ${
                        isDarkMode
                          ? 'bg-slate-950/70 border-slate-700 text-white placeholder-slate-500 focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20'
                          : 'bg-slate-50/80 border-slate-200 text-slate-900 placeholder-slate-400 focus:bg-white focus:border-emerald-600 focus:ring-2 focus:ring-emerald-600/15'
                      }`}
                      required
                    />
                  </div>
                </div>

                {/* Password Field */}
                <div className="space-y-1.5">
                  <label
                    htmlFor="login-password"
                    className="block text-xs font-bold text-slate-700 dark:text-slate-200"
                  >
                    الرمز السري
                  </label>
                  <div className="relative">
                    <Key className="w-4 h-4 text-emerald-600 dark:text-emerald-400 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="login-password"
                      type={showPassword ? 'text' : 'password'}
                      autoComplete="current-password"
                      value={passwordInput}
                      onChange={(e) => {
                        setPasswordInput(e.target.value);
                        setLoginError(null);
                      }}
                      placeholder="أدخل الرمز السري"
                      className={`w-full h-12 pl-12 pr-10 rounded-2xl border font-bold text-sm outline-none transition-all ${
                        isDarkMode
                          ? 'bg-slate-950/70 border-slate-700 text-white placeholder-slate-500 focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20'
                          : 'bg-slate-50/80 border-slate-200 text-slate-900 placeholder-slate-400 focus:bg-white focus:border-emerald-600 focus:ring-2 focus:ring-emerald-600/15'
                      }`}
                      required
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      aria-label={showPassword ? 'إخفاء الرمز السري' : 'إظهار الرمز السري'}
                      className={`absolute left-1 top-1/2 -translate-y-1/2 w-10 h-10 rounded-xl flex items-center justify-center transition-colors cursor-pointer ${
                        isDarkMode
                          ? 'text-slate-400 hover:text-white hover:bg-slate-800'
                          : 'text-slate-500 hover:text-slate-900 hover:bg-slate-200/60'
                      }`}
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                {/* Error Banner */}
                {loginError && (
                  <div
                    role="alert"
                    className={`px-3 py-2.5 rounded-2xl border text-xs font-bold flex items-center justify-center gap-1.5 text-center animate-in fade-in duration-150 ${
                      isDarkMode
                        ? 'bg-rose-950/60 border-rose-700/70 text-rose-200'
                        : 'bg-rose-50 border-rose-200 text-rose-700'
                    }`}
                  >
                    <AlertCircle className="w-4 h-4 shrink-0" />
                    <span>{loginError}</span>
                  </div>
                )}

                {/* Submit CTA */}
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="w-full h-12 mt-1 px-4 bg-gradient-to-l from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 disabled:opacity-70 text-white font-black text-sm rounded-2xl shadow-lg shadow-emerald-600/25 flex items-center justify-center gap-2 transition-all active:scale-[0.98] cursor-pointer"
                >
                  {isSubmitting ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>جاري التحقق...</span>
                    </>
                  ) : (
                    <>
                      <LogIn className="w-4 h-4" />
                      <span>تسجيل الدخول</span>
                    </>
                  )}
                </button>
              </form>
            </div>
          </div>
        </div>
      </main>

      {/* Quiet Footer */}
      <footer className="relative z-10 pb-4 pt-1 px-4 text-center">
        <p className="text-[11px] font-bold text-slate-400 dark:text-slate-500">
          برمجة المهندس ياسر المعجون
        </p>
      </footer>
    </div>
  );
};

