import React, { useState, useEffect, lazy, Suspense } from 'react';
import { SalesProvider, useSales } from './context/SalesContext';
import { LoginScreen } from './components/LoginScreen';
import { ToastContainer } from './components/ToastContainer';
import { AppLogo } from './components/AppLogo';
import { ScrollToTopButton } from './components/ScrollToTopButton';
import { DelegateAlertsListener } from './components/DelegateAlertsListener';
import { BroadcastAlertsListener } from './components/BroadcastAlertsListener';
import { RepresentativeLiveTracker } from './components/RepresentativeLiveTracker';
import { UnreadBadge } from './components/UnreadBadge';
import { BottomNav } from './components/BottomNav';
import { GlobalDialogModal } from './components/GlobalDialogModal';
import { PWAInstallButton } from './components/PWAInstallButton';
import { ScreenErrorBoundary } from './components/ScreenErrorBoundary';
import { HeaderDelegateActivityBar } from './components/HeaderDelegateActivityBar';
import { CalculatorModal } from './components/CalculatorModal';

const ReportSnapshotViewer = lazyWithRetry(
  () => import('./components/ReportSnapshotViewer').then(m => ({ default: m.ReportSnapshotViewer })),
  '/src/components/ReportSnapshotViewer.tsx',
  'ReportSnapshotViewer'
);

// Silent hover-prefetch helper (production only so dev HMR/server restarts never poison ES module cache)
const prefetchModule = (loader: () => Promise<unknown>) => {
  if (import.meta.env.DEV) return;
  try {
    loader().catch(() => {});
  } catch {}
};

// Resilient code-splitting with health-checked progressive retry, dev cache-busting, and chunk recovery
function lazyWithRetry<T extends React.ComponentType<any>>(
  componentImport: () => Promise<{ default: T }>,
  devModulePath?: string,
  exportName?: string,
  retries = 5
): React.LazyExoticComponent<T> {
  const delays = [400, 800, 1200, 2000, 3000];
  return lazy(() =>
    new Promise<{ default: T }>((resolve, reject) => {
      const attempt = (remaining: number, attemptIdx: number) => {
        const loader =
          attemptIdx >= 2 && import.meta.env.DEV && devModulePath
            ? () =>
                import(/* @vite-ignore */ `${devModulePath}?retry=${Date.now()}-${attemptIdx}`).then(
                  (m: Record<string, any>) => ({
                    default: ((exportName && m[exportName]) || m.default) as T,
                  })
                )
            : componentImport;

        loader()
          .then(resolve)
          .catch(async (error) => {
            if (remaining > 0) {
              const waitMs = delays[Math.min(attemptIdx, delays.length - 1)] || 1200;
              await new Promise((r) => setTimeout(r, waitMs));
              for (let h = 0; h < 2; h++) {
                try {
                  const res = await fetch('/api/health', { cache: 'no-store' });
                  if (res.ok) break;
                } catch {
                  await new Promise((r) => setTimeout(r, 400));
                }
              }
              attempt(remaining - 1, attemptIdx + 1);
            } else {
              // Try an automatic reload once if chunk or Vite dep graph became stale
              try {
                const reloadKey = 'chunk_reload_lock';
                const lastReload = sessionStorage.getItem(reloadKey);
                const now = Date.now();
                if (!lastReload || now - parseInt(lastReload, 10) > 12000) {
                  sessionStorage.setItem(reloadKey, String(now));
                  console.warn('[Module Loader] Stale module detected; reloading page automatically:', error);
                  window.location.reload();
                  return;
                }
              } catch {}
              console.error('[Module Loader] Dynamic import failed after retries:', error);
              reject(error);
            }
          });
      };
      attempt(retries, 0);
    })
  );
}

// Code-split heavy screens using lazyWithRetry
const EntryScreen = lazyWithRetry(() => import('./components/EntryScreen').then(m => ({ default: m.EntryScreen })), '/src/components/EntryScreen.tsx', 'EntryScreen');
const Report11Screen = lazyWithRetry(() => import('./components/Report11Screen').then(m => ({ default: m.Report11Screen })), '/src/components/Report11Screen.tsx', 'Report11Screen');
const AdditionalTargetScreen = lazyWithRetry(() => import('./components/AdditionalTargetScreen').then(m => ({ default: m.AdditionalTargetScreen })), '/src/components/AdditionalTargetScreen.tsx', 'AdditionalTargetScreen');
const TargetDistributionScreen = lazyWithRetry(() => import('./components/TargetDistributionScreen').then(m => ({ default: m.TargetDistributionScreen })), '/src/components/TargetDistributionScreen.tsx', 'TargetDistributionScreen');
const AdminScreen = lazyWithRetry(() => import('./components/AdminScreen').then(m => ({ default: m.AdminScreen })), '/src/components/AdminScreen.tsx', 'AdminScreen');
const ProductsScreen = lazyWithRetry(() => import('./components/ProductsScreen').then(m => ({ default: m.ProductsScreen })), '/src/components/ProductsScreen.tsx', 'ProductsScreen');
const RoutesScreen = lazyWithRetry(() => import('./components/RoutesScreen').then(m => ({ default: m.RoutesScreen })), '/src/components/RoutesScreen.tsx', 'RoutesScreen');
const OldInvoicesScreen = lazyWithRetry(() => import('./components/OldInvoicesScreen').then(m => ({ default: m.OldInvoicesScreen })), '/src/components/OldInvoicesScreen.tsx', 'OldInvoicesScreen');
const ReturnsScreen = lazyWithRetry(() => import('./components/ReturnsScreen').then(m => ({ default: m.ReturnsScreen })), '/src/components/ReturnsScreen.tsx', 'ReturnsScreen');
const QCScreen = lazyWithRetry(() => import('./components/QCScreen').then(m => ({ default: m.QCScreen })), '/src/components/QCScreen.tsx', 'QCScreen');
const ItemTrackingScreen = lazyWithRetry(() => import('./components/ItemTrackingScreen').then(m => ({ default: m.ItemTrackingScreen })), '/src/components/ItemTrackingScreen.tsx', 'ItemTrackingScreen');
const ForecastScreen = lazyWithRetry(() => import('./components/ForecastScreen').then(m => ({ default: m.ForecastScreen })), '/src/components/ForecastScreen.tsx', 'ForecastScreen');
const PenaltiesScreen = lazyWithRetry(() => import('./components/PenaltiesScreen').then(m => ({ default: m.PenaltiesScreen })), '/src/components/PenaltiesScreen.tsx', 'PenaltiesScreen');

// Code-split heavy on-demand modals and widgets
const DelegatePanelModal = lazyWithRetry(() => import('./components/DelegatePanelModal').then(m => ({ default: m.default || m.DelegatePanelModal })), '/src/components/DelegatePanelModal.tsx', 'DelegatePanelModal');
const AccountSwitcherModal = lazyWithRetry(() => import('./components/AccountSwitcherModal').then(m => ({ default: m.default || m.AccountSwitcherModal })), '/src/components/AccountSwitcherModal.tsx', 'AccountSwitcherModal');
const SupabaseManagerModal = lazyWithRetry(() => import('./components/SupabaseManagerModal').then(m => ({ default: m.default || m.SupabaseManagerModal })), '/src/components/SupabaseManagerModal.tsx', 'SupabaseManagerModal');
import './utils/dialogService';
import { getFormattedWeekday, formatEnglishDate, formatEnglishTime } from './utils/dateUtils';
import {
  RotateCcw,
  FileText,
  BarChart2,
  FileSpreadsheet,
  Shield,
  CheckCircle2,
  X,
  Target,
  Sun,
  Moon,
  LogOut,
  Calculator,
  Package,
  User,
  MapPin,
  Bell,
  History,
  Layers,
  RefreshCw,
  AlertTriangle,
  Database,
  TrendingUp,
  Award,
  PieChart,
} from 'lucide-react';

const MainAppContent: React.FC = () => {
  const {
    currentUser,
    userMessage,
    setUserMessage,
    isDarkMode,
    toggleDarkMode,
    isLoggedIn,
    logout,
    isOnline,
    pendingSyncCount,
    syncProgress,
    syncData,
    activeTab,
    setActiveTab,
    showQuickAdd,
    setShowQuickAdd,
    delegateAccounts,
    delegatesList,
    salesEntries,
    allSalesEntries,
    selectedDelegate,
    setSelectedDelegate,
    fetchUnifiedDataFromFirestore,
    refreshAllData,
    isDataRefreshing,
    isNetworkDelayed,
    isFirestoreQuotaExceeded,
    isPowerSavingMode,
    powerSavingSyncConfig,
  } = useSales();
  const [isLoading, setIsLoading] = useState(false);
  const [showAccountModal, setShowAccountModal] = useState(false);
  const [showCalculatorModal, setShowCalculatorModal] = useState(false);
  const [showDelegateModal, setShowDelegateModal] = useState(false);
  const [showSupabaseModal, setShowSupabaseModal] = useState(false);
  const [showTooltip, setShowTooltip] = useState(false);
  const [showLogoutModal, setShowLogoutModal] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);

  // Role Access Control for Item Tracking (متابعة الأصناف): Admin, Data Entry, and mohammedsauce
  const isAllowedItemTracking = Boolean(
    currentUser?.isAdmin ||
    currentUser?.role === 'admin' ||
    currentUser?.role === 'dataEntry' ||
    currentUser?.role === 'sauceOnly' ||
    currentUser?.username?.toLowerCase() === 'rafatdata' ||
    currentUser?.username?.toLowerCase() === 'mohammedsauce' ||
    currentUser?.roleName?.includes('مدخل') ||
    currentUser?.roleName?.includes('أدمن') ||
    currentUser?.roleName?.includes('ادمن') ||
    currentUser?.name === 'الأدمن' ||
    currentUser?.name === 'رأفت جمال' ||
    currentUser?.delegateName === 'رأفت جمال'
  );

  const isSauceUser = Boolean(
    currentUser?.username?.toLowerCase() === 'mohammedsauce' ||
    currentUser?.role === 'sauceOnly' ||
    currentUser?.role === 'viewer' ||
    currentUser?.name === 'محمد الصلصات' ||
    currentUser?.delegateName === 'محمد الصلصات' ||
    currentUser?.username?.toLowerCase() === 'محمد الصلصات'
  );

  const isDataEntryUser = Boolean(
    currentUser?.role === 'dataEntry' ||
    currentUser?.username?.toLowerCase() === 'rafatdata' ||
    currentUser?.roleName?.includes('مدخل') ||
    currentUser?.name?.includes('مدخل') ||
    currentUser?.name === 'رأفت جمال' ||
    currentUser?.delegateName === 'رأفت جمال'
  );

  const isStrictAdmin = Boolean(
    (currentUser?.isAdmin || currentUser?.name === 'الأدمن') &&
    !isDataEntryUser &&
    !isSauceUser
  );

  // Strictly enforce that mohammedsauce is always on products or item_tracking, and delegates/dataEntry cannot access restricted admin tabs
  useEffect(() => {
    if (isSauceUser && activeTab !== 'products' && activeTab !== 'item_tracking') {
      setActiveTab('item_tracking');
    } else if (!currentUser?.isAdmin && (activeTab === 'old_invoices' || activeTab === 'admin' || activeTab === 'forecast' || activeTab === 'target_distribution')) {
      setActiveTab(!isDataEntryUser ? 'penalties' : 'report_11');
    } else if (!isStrictAdmin && (activeTab === 'admin' || activeTab === 'forecast' || activeTab === 'target_distribution')) {
      setActiveTab(!isDataEntryUser ? 'penalties' : 'report_11');
    }
  }, [isSauceUser, currentUser?.isAdmin, isStrictAdmin, isDataEntryUser, activeTab, setActiveTab]);

  const handleTabChange = (tab: string) => {
    if (!currentUser?.isAdmin && (tab === 'old_invoices' || tab === 'admin' || tab === 'forecast' || tab === 'target_distribution')) {
      return;
    }
    if (!isStrictAdmin && (tab === 'admin' || tab === 'forecast' || tab === 'target_distribution')) {
      return;
    }
    if (tab === 'routes' && typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('routes-tab-activated'));
    }
    setIsLoading(true);
    setActiveTab(tab as any);
    setTimeout(() => setIsLoading(false), 500);
  };

  // Distinct styling for admin-only pages in the top header (applied strictly for admin)
  const getAdminOnlyTabClasses = (isActive: boolean): string => {
    if (!isStrictAdmin) {
      if (isActive) {
        return isDarkMode
          ? 'border-emerald-400 text-emerald-300 bg-emerald-950/80 shadow-sm scale-105'
          : 'border-emerald-700 text-emerald-900 bg-emerald-50 shadow-sm scale-105';
      }
      return isDarkMode
        ? 'border-slate-800/80 bg-slate-800/40 text-slate-200 hover:text-white hover:bg-slate-800 hover:border-slate-600 font-bold'
        : 'border-transparent text-slate-600 hover:text-slate-900 hover:bg-slate-100 font-bold';
    }
    if (isActive) {
      return isDarkMode
        ? 'border-amber-400 text-amber-200 bg-amber-900/70 shadow-sm scale-105'
        : 'border-amber-600 text-amber-950 bg-amber-200/90 shadow-sm scale-105';
    }
    return isDarkMode
      ? 'border-amber-500/40 bg-amber-950/40 text-amber-300 hover:text-amber-200 hover:bg-amber-900/50 hover:border-amber-400/70 font-bold'
      : 'border-amber-300/90 bg-amber-50 text-amber-900 hover:text-amber-950 hover:bg-amber-100 hover:border-amber-400 font-bold';
  };

  const getAdminOnlyIconClass = (isActive: boolean): string => {
    if (!isStrictAdmin) {
      return isActive ? 'text-emerald-600 dark:text-emerald-400' : '';
    }
    return isActive ? 'text-amber-700 dark:text-amber-300' : 'text-amber-600 dark:text-amber-400';
  };

  const tabInfoMap: Record<string, { label: string; icon: React.ComponentType<{ className?: string }> }> = {
    entry: { label: 'الفواتير', icon: FileText },
    routes: { label: 'المسارات', icon: MapPin },
    report_11: { label: 'التقارير', icon: FileSpreadsheet },
    penalties: { label: 'التقييم', icon: Award },
    products: { label: 'المنتجات', icon: Package },
    returns: { label: 'المرتجعات', icon: RotateCcw },
    qc: { label: 'تعويضات', icon: AlertTriangle },
    forecast: { label: 'فوركاست', icon: TrendingUp },
    additional_target: { label: 'الاضافي', icon: Target },
    target_distribution: { label: 'التاركت', icon: PieChart },
    item_tracking: { label: 'الصلصات', icon: Layers },
    old_invoices: { label: 'الارشفة', icon: History },
    admin: { label: 'الإدارة', icon: Shield },
  };

  const currentTabInfo = tabInfoMap[activeTab] || { label: 'الفواتير', icon: FileText };

  if (!isLoggedIn) {
    return <LoginScreen />;
  }

  return (
    <div
      className={`min-h-screen flex flex-col dir-rtl transition-colors duration-300 w-full max-w-[100vw] overflow-x-clip ${isDarkMode ? 'dark bg-[#020617] text-slate-100' : 'bg-slate-200 text-slate-900'}`}
    >
      {isLoading && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/15 dark:bg-black/55 backdrop-blur-md">
          <div className="relative w-32 h-32 flex items-center justify-center animate-pulse">
            {/* Background circle */}
            <div className="absolute w-32 h-32 border-[12px] border-slate-200 dark:border-slate-700 rounded-full"></div>
            {/* Gradient progress circle */}
            <div className="absolute w-32 h-32 border-[12px] border-transparent border-t-emerald-400 border-r-emerald-700 rounded-full animate-[spin_1s_ease-in-out_infinite] drop-shadow-lg"></div>
            {/* Text */}
            <span className="text-xs font-black text-slate-700 dark:text-slate-100 leading-none text-center">كالة تكريت</span>
          </div>
        </div>
      )}
      {/* Offline / Sync Banner (hidden from delegates) */}
      {!isOnline && (isStrictAdmin || isDataEntryUser) && (
        <div className="bg-amber-500 text-slate-950 px-4 py-2 text-center font-black text-xs sm:text-sm flex items-center justify-center gap-2 shadow-md z-50">
          <span>
            ⚠️ أنت تعمل حالياً في وضع عدم الاتصال (Offline).
            {pendingSyncCount > 0
              ? ` يوجد (${pendingSyncCount}) مدخلات معلقة سيتم مزامنتها تلقائياً عند الاتصال.`
              : ' سيتم حفظ مبيعاتك محلياً ومزامنتها تلقائياً عند اتصال الإنترنت.'}
          </span>
        </div>
      )}
      {isOnline && (pendingSyncCount > 0 || syncProgress.isSyncing) && (
        <div
          className={`px-3 sm:px-4 py-2 border-b shadow-sm z-50 transition-colors ${
            isDarkMode
              ? 'bg-slate-900/95 border-emerald-500/35 text-slate-100'
              : 'bg-emerald-50 border-emerald-200 text-emerald-950'
          }`}
        >
          <div className="max-w-5xl mx-auto space-y-1.5">
            <div className="flex items-center justify-between gap-2 text-xs sm:text-sm font-black">
              <div className="flex items-center gap-2 min-w-0">
                <RefreshCw
                  className={`w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0 text-emerald-600 dark:text-emerald-400 ${
                    syncProgress.isSyncing ? 'animate-spin' : ''
                  }`}
                />
                <span className="truncate">
                  {syncProgress.isSyncing
                    ? 'جاري مزامنة المدخلات المعلقة مع قاعدة البيانات...'
                    : `توجد (${pendingSyncCount}) مدخلات معلقة بانتظار المزامنة`}
                </span>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <span
                  className={`text-[11px] sm:text-xs font-black tabular-nums ${
                    isDarkMode ? 'text-emerald-300' : 'text-emerald-800'
                  }`}
                >
                  المتبقي {syncProgress.remainingPercentage}% ({syncProgress.remaining}
                  {syncProgress.total > 0 ? ` / ${syncProgress.total}` : ''})
                </span>
                {!syncProgress.isSyncing && (
                  <button
                    type="button"
                    onClick={() => syncData()}
                    className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-black transition-colors cursor-pointer"
                  >
                    مزامنة الآن
                  </button>
                )}
              </div>
            </div>

            {/* Linear Progress Bar (Remaining % & Progress Track) */}
            <div
              className={`w-full h-2 rounded-full overflow-hidden ${
                isDarkMode ? 'bg-slate-800' : 'bg-emerald-200/80'
              }`}
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={syncProgress.remainingPercentage}
              aria-label="نسبة المزامنة المتبقية"
            >
              <div
                className="h-full rounded-full bg-emerald-500 transition-all duration-300 ease-out"
                style={{
                  width: `${
                    syncProgress.isSyncing
                      ? Math.max(4, syncProgress.remainingPercentage)
                      : 100
                  }%`,
                }}
              />
            </div>
          </div>
        </div>
      )}
      {/* Battery Saver Reduced Sync Banner (Admin Only) */}
      {currentUser?.isAdmin && isPowerSavingMode && powerSavingSyncConfig?.reduceSyncFrequencyOnPowerSave && (
        <div className="bg-teal-900/90 text-teal-100 border-b border-teal-500/30 px-3 py-1 text-center font-bold text-[10px] sm:text-xs flex items-center justify-center gap-1.5 shadow-xs z-40">
          <span>🔋</span>
          <span>
            وضع توفير بطارية الأجهزة اللوحية نشط — المزامنة التلقائية مخفضة إلى{' '}
            <span className="font-black text-amber-300">
              {powerSavingSyncConfig.powerSaveSyncIntervalMinutes === 0
                ? 'عند الحفظ فقط'
                : `كل ${powerSavingSyncConfig.powerSaveSyncIntervalMinutes} دقيقة`}
            </span>{' '}
            للحفاظ على شحن التابلت طوال فترة العمل الميداني.
          </span>
        </div>
      )}
      {/* Firestore Quota Exceeded Notification Banner */}
      {isFirestoreQuotaExceeded && (
        <div className="bg-gradient-to-r from-amber-600 via-orange-600 to-amber-700 text-white px-3 sm:px-4 py-2 text-center text-xs sm:text-sm font-bold shadow-lg z-50 border-b border-amber-300/30 flex flex-col md:flex-row items-center justify-center gap-1.5 sm:gap-3">
          <div className="flex items-center gap-2">
            <span className="text-base sm:text-lg">⚠️</span>
            <span>
              تم الوصول إلى الحد الأقصى للحصة اليومية المجانية لـ Firestore (Daily Read Quota Exceeded).
              يعمل التطبيق حالياً بسلاسة بالاعتماد على الذاكرة المحلية والنسخ الاحتياطية (Cache Mode).
            </span>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-[11px] opacity-90">
              (تتجدد الحصة تلقائياً يومياً عند منتصف الليل بتوقيت PST)
            </span>
            {currentUser?.isAdmin && (
              <a
                href="https://console.firebase.google.com/project/gen-lang-client-0813045373/firestore/databases/ai-studio-yam-a1e04888-c7a0-42eb-8316-f369aa12539e/data?openUpgradeDialog=true"
                target="_blank"
                rel="noopener noreferrer"
                className="bg-white text-orange-900 hover:bg-orange-50 font-black px-2.5 py-1 rounded-md text-[11px] sm:text-xs shadow inline-flex items-center gap-1 transition-all"
              >
                <span>ترقية الحصة في Firebase Console</span>
                <span>↗</span>
              </a>
            )}
          </div>
        </div>
      )}
      {/* Toast Notifications Overlay */}
      <ToastContainer />
      <DelegateAlertsListener />
      <BroadcastAlertsListener />
      <RepresentativeLiveTracker />

      {/* Scroll to Top Floating Button */}
      <ScrollToTopButton />

      {/* Calculator Modal */}
      {showCalculatorModal && (
        <ScreenErrorBoundary fallbackTitle="تعذر فتح الحاسبة">
          <CalculatorModal
            isOpen={showCalculatorModal}
            onClose={() => setShowCalculatorModal(false)}
          />
        </ScreenErrorBoundary>
      )}

      {/* Delegate Modal - Lazy Loaded */}
      {showDelegateModal && (
        <ScreenErrorBoundary fallbackTitle="تعذر فتح لوحة الإشعارات">
          <Suspense fallback={null}>
            <DelegatePanelModal
              onClose={() => setShowDelegateModal(false)}
              isDarkMode={isDarkMode}
            />
          </Suspense>
        </ScreenErrorBoundary>
      )}

      {/* Account Switcher Modal - Lazy Loaded */}
      {showAccountModal && (
        <ScreenErrorBoundary fallbackTitle="تعذر فتح شاشة تبديل الحساب">
          <Suspense fallback={null}>
            <AccountSwitcherModal
              isOpen={showAccountModal}
              onClose={() => setShowAccountModal(false)}
              onAccountSelect={(isAdmin: boolean) => {
                if (isAdmin) {
                  setActiveTab('admin');
                } else {
                  setActiveTab('penalties');
                }
              }}
            />
          </Suspense>
        </ScreenErrorBoundary>
      )}

      {/* Supabase Manager Modal - Lazy Loaded */}
      {isStrictAdmin && showSupabaseModal && (
        <ScreenErrorBoundary fallbackTitle="تعذر فتح إدارة السحابة">
          <Suspense fallback={null}>
            <SupabaseManagerModal
              isOpen={showSupabaseModal}
              onClose={() => setShowSupabaseModal(false)}
              isDarkMode={isDarkMode}
            />
          </Suspense>
        </ScreenErrorBoundary>
      )}

      {/* Top Header Bar & Navigation Tabs - Pinned / Sticky on Laptop view */}
      <header className="sticky top-0 z-50 w-full box-sizing-border-box max-w-[100vw] overflow-x-clip shadow-sm sm:shadow-md">
        <div
          className={`backdrop-blur-md transition-all duration-300 border-b ${
            isDarkMode
              ? 'bg-[#020617]/95 border-emerald-500/25 text-white'
              : 'bg-white/95 border-emerald-600/15 text-slate-900'
          }`}
        >
          <div className="header-container max-w-5xl mx-auto px-2 sm:px-5 py-1 sm:py-2.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1 sm:gap-2.5">
            {/* Tier 1: Brand + Active Tab + Mobile Compact Profile Card */}
            <div className="flex items-center justify-between w-full sm:w-auto shrink-0 gap-1 min-w-0">
              {/* Brand Logo, Title & Active Page Indicator */}
              <div className="flex items-center gap-1 sm:gap-2.5 min-w-0">
                <AppLogo size="sm" isPulsing={isLoading || isDataRefreshing} />
                <div className="flex flex-col min-w-0">
                  <h1
                    className={`font-black text-[11.5px] sm:text-lg tracking-tight leading-none whitespace-nowrap ${
                      isDarkMode ? 'text-white' : 'text-slate-900'
                    }`}
                  >
                    Tikrit Sales
                  </h1>
                  <span
                    className={`text-[7.5px] sm:text-[11px] font-bold leading-none mt-0.5 whitespace-nowrap ${
                      isDarkMode ? 'text-emerald-400' : 'text-emerald-700'
                    }`}
                  >
                    Build by: Eng.Yasir
                  </span>
                </div>

                {/* Active Page Indicator */}
                <div
                  className={`flex items-center gap-0.5 sm:gap-1 px-1.5 py-0.5 sm:px-2.5 sm:py-1 rounded-md sm:rounded-xl border text-[9px] sm:text-xs font-black transition-all min-w-0 max-w-[88px] sm:max-w-none shrink ${
                    isDarkMode
                      ? 'bg-emerald-950/70 border-emerald-500/40 text-emerald-300'
                      : 'bg-emerald-50/90 border-emerald-200 text-emerald-800'
                  }`}
                  title={`الصفحة الحالية: ${currentTabInfo.label}`}
                >
                  <currentTabInfo.icon className="w-2.5 h-2.5 sm:w-3.5 sm:h-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                  <span className="truncate">{currentTabInfo.label}</span>
                </div>
              </div>

              {/* Mobile Delegate User Info Chip */}
              {(() => {
                const matchedDelegateAcc = delegateAccounts?.find(
                  (a) =>
                    a.username?.toLowerCase() === currentUser?.username?.toLowerCase() ||
                    a.delegateName === currentUser?.name
                );
                const mobileDelegateCode =
                  matchedDelegateAcc?.delegateCode || currentUser?.delegateCode || '';
                const mobileTargetTs =
                  matchedDelegateAcc?.targetSetTimestamp || currentUser?.targetSetTimestamp;
                const canOpenTooltip = Boolean(!currentUser?.isAdmin && !isSauceUser && mobileDelegateCode);

                return (
                  <div className="sm:hidden flex items-center gap-1 shrink-0">
                    {/* Mobile Delegate User Info Chip */}
                    <div className="relative shrink-0">
                      <div
                        onClick={(e) => {
                          if (canOpenTooltip) {
                            e.stopPropagation();
                            setShowTooltip(!showTooltip);
                          }
                        }}
                        className={`px-1.5 py-0.5 rounded-lg border flex flex-col justify-center transition-colors ${
                          canOpenTooltip ? 'cursor-pointer active:scale-[0.98]' : ''
                        } ${
                          currentUser?.isAdmin ? 'items-center text-center' : 'items-end text-right'
                        } ${
                          isDarkMode
                            ? 'bg-slate-800/80 border-slate-700/90 text-slate-100'
                            : 'bg-slate-50/95 border-slate-200/90 text-slate-900'
                        }`}
                      >
                        <span className="font-black text-[9px] leading-tight truncate max-w-[84px]">
                          {currentUser?.name || 'مستخدم'}
                        </span>

                        {isSauceUser ? (
                          <span className="text-[7px] font-black text-amber-500 leading-none">
                            حساب مشاهدة
                          </span>
                        ) : !currentUser?.isAdmin ? (
                          <div className="flex items-center gap-1 mt-[1px]">
                            <span
                              className={`text-[7.5px] font-mono font-bold tabular-nums leading-none ${
                                isDarkMode ? 'text-emerald-400' : 'text-emerald-700'
                              }`}
                              dir="ltr"
                            >
                              {mobileDelegateCode || 'لا يوجد كود'}
                            </span>
                            {mobileDelegateCode && (
                              <span className="w-2.5 h-2.5 inline-flex items-center justify-center rounded-full bg-emerald-600 text-white text-[6px] font-black leading-none shrink-0 tabular-nums">
                                {mobileDelegateCode.slice(-2)}
                              </span>
                            )}
                          </div>
                        ) : null}
                      </div>

                      {showTooltip && canOpenTooltip && (
                        <div
                          onClick={(e) => e.stopPropagation()}
                          className="absolute top-full left-0 mt-1 z-50 w-44 p-2.5 rounded-xl shadow-xl border text-right text-xs bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700"
                        >
                          <p className="font-black text-slate-900 dark:text-white mb-1">
                            {currentUser?.delegateName || currentUser?.name}
                          </p>
                          <p className="text-[10px] text-slate-500 dark:text-slate-400">
                            آخر تحديث:{' '}
                            {mobileTargetTs ? (
                              <span dir="ltr">{formatEnglishDate(mobileTargetTs, 'غير متوفر')}</span>
                            ) : (
                              'غير متوفر'
                            )}
                          </p>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setShowTooltip(false);
                            }}
                            className="mt-2 py-1 rounded-lg bg-slate-100 dark:bg-slate-700 text-[10px] text-rose-600 dark:text-rose-400 font-bold w-full text-center cursor-pointer"
                          >
                            إغلاق
                          </button>
                        </div>
                      )}
                    </div>

                    {/* Mobile Date Badge (adjacent to delegate name box) */}
                    <div
                      className={`px-1.5 py-0.5 rounded-lg border flex flex-col items-center justify-center leading-none shrink-0 ${
                        isDarkMode
                          ? 'bg-slate-900/90 text-emerald-300 border-slate-700/80'
                          : 'bg-emerald-50/80 text-slate-800 border-emerald-200/80'
                      }`}
                    >
                      <span className="text-[8px] font-black text-emerald-700 dark:text-emerald-400 whitespace-nowrap leading-tight">
                        {getFormattedWeekday()}
                      </span>
                      <span
                        className="text-[7.5px] font-mono font-bold tabular-nums whitespace-nowrap opacity-85 leading-tight"
                        dir="ltr"
                      >
                        {new Date().toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' })}
                      </span>
                    </div>
                  </div>
                );
              })()}
            </div>

            {/* Tier 2 (Mobile Action Dock) / Right Zone (Desktop Toolbar) */}
            <div
              className={`w-full sm:w-auto flex flex-col sm:flex-row items-stretch sm:items-center sm:justify-end gap-1 sm:gap-2 p-1 sm:p-0 rounded-xl sm:rounded-none border sm:border-0 transition-colors ${
                isDarkMode
                  ? 'bg-slate-900/90 border-slate-800/90 sm:bg-transparent'
                  : 'bg-slate-50/90 border-slate-200/80 sm:bg-transparent'
              }`}
            >
              {/* Mobile-only compact admin & PWA quick bar (auto-hidden when empty) */}
              <div className="hidden has-[>*]:flex sm:hidden! items-center justify-end gap-1 px-0.5">
                <PWAInstallButton />
                {isStrictAdmin && (
                  <button
                    type="button"
                    onClick={() => setShowSupabaseModal(true)}
                    className={`h-6 w-6 rounded-md border flex items-center justify-center active:scale-95 transition-all cursor-pointer ${
                      isDarkMode
                        ? 'bg-slate-800/90 text-emerald-400 border-slate-700/80 hover:bg-slate-700'
                        : 'bg-white text-emerald-700 border-slate-200 hover:bg-emerald-50'
                    }`}
                    title="إدارة وتكامل Supabase Backend & Storage"
                  >
                    <Database className="w-3 h-3 shrink-0" strokeWidth={2} />
                  </button>
                )}
                {(currentUser.isAdmin || currentUser.name === 'الأدمن') &&
                  currentUser.username?.toLowerCase() !== 'rafatdata' &&
                  currentUser.role !== 'dataEntry' &&
                  !isSauceUser && (
                  <button
                    type="button"
                    onClick={() => setActiveTab('admin')}
                    className={`h-6 px-1.5 rounded-md border font-black flex items-center gap-1 text-[9px] active:scale-95 transition-all cursor-pointer ${
                      activeTab === 'admin'
                        ? 'bg-amber-500 text-slate-950 border-amber-400'
                        : isDarkMode
                        ? 'bg-slate-800/90 text-amber-300 border-slate-700/80 hover:bg-slate-700'
                        : 'bg-white text-amber-700 border-amber-200/80 hover:bg-amber-50'
                    }`}
                    title="صفحة الادمن"
                  >
                    <Shield className="w-3 h-3 shrink-0" strokeWidth={2} />
                    <span>الإدارة</span>
                  </button>
                )}
              </div>

              {/* Mobile-only Compact & Redesigned 5-Button Action Strip */}
              <div
                className={`grid sm:hidden gap-1 w-full ${
                  !isSauceUser ? 'grid-cols-5' : 'grid-cols-4'
                }`}
              >
                {!isSauceUser && (
                  <button
                    type="button"
                    onClick={() => setShowDelegateModal(true)}
                    className={`h-[38px] px-0.5 rounded-lg border font-bold flex flex-col items-center justify-center gap-0.5 transition-all active:scale-95 cursor-pointer ${
                      isDarkMode
                        ? 'bg-slate-800/70 text-slate-200 hover:bg-slate-800 border-slate-700/70'
                        : 'bg-white text-slate-700 hover:bg-blue-50/70 border-slate-200/80'
                    }`}
                    title="لوحة الإشعارات والتنبيهات"
                  >
                    <div className="relative flex items-center justify-center">
                      <Bell className={`w-[15px] h-[15px] text-blue-600 dark:text-blue-400 shrink-0 ${unreadCount > 0 ? 'animate-pulse' : ''}`} strokeWidth={2} />
                      <UnreadBadge
                        delegateName={currentUser.name}
                        delegateCode={currentUser.delegateCode}
                        username={currentUser.username}
                        isAdmin={currentUser.isAdmin}
                        role={currentUser.role}
                        onCountChange={setUnreadCount}
                      />
                    </div>
                    <span className="text-[8.5px] leading-none font-bold whitespace-nowrap">الإشعارات</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => setShowCalculatorModal(true)}
                  className={`h-[38px] px-0.5 rounded-lg border font-bold flex flex-col items-center justify-center gap-0.5 transition-all active:scale-95 cursor-pointer ${
                    isDarkMode
                      ? 'bg-slate-800/70 text-slate-200 hover:bg-slate-800 border-slate-700/70'
                      : 'bg-white text-slate-700 hover:bg-emerald-50/70 border-slate-200/80'
                  }`}
                  title="فتح الحاسبة السريعة"
                >
                  <Calculator className="w-[15px] h-[15px] text-emerald-600 dark:text-emerald-400 shrink-0" strokeWidth={2} />
                  <span className="text-[8.5px] leading-none font-bold whitespace-nowrap">الحاسبة</span>
                </button>

                <button
                  type="button"
                  onClick={() => refreshAllData()}
                  disabled={isDataRefreshing}
                  className={`relative overflow-hidden h-[38px] px-0.5 rounded-lg border font-bold flex flex-col items-center justify-center gap-0.5 transition-all active:scale-95 cursor-pointer ${
                    isDataRefreshing ? 'opacity-80' : ''
                  } ${
                    isDarkMode
                      ? 'bg-slate-800/70 text-slate-200 hover:bg-slate-800 border-slate-700/70'
                      : 'bg-white text-slate-700 hover:bg-indigo-50/70 border-slate-200/80'
                  }`}
                  title="تحديث فوري للبيانات"
                >
                  <RefreshCw className={`w-[15px] h-[15px] text-indigo-600 dark:text-indigo-400 shrink-0 ${isNetworkDelayed || isDataRefreshing || syncProgress.isSyncing ? 'animate-spin' : ''}`} strokeWidth={2} />
                  <span className="text-[8.5px] leading-none font-bold whitespace-nowrap">تحديث</span>
                  {(pendingSyncCount > 0 || syncProgress.isSyncing) && (
                    <span className={`absolute bottom-0 left-0 right-0 h-0.5 ${isDarkMode ? 'bg-slate-700' : 'bg-indigo-200'}`}>
                      <span
                        className="block h-full bg-emerald-500 transition-all duration-300 ease-out"
                        style={{
                          width: `${syncProgress.isSyncing ? Math.max(8, syncProgress.remainingPercentage) : 100}%`,
                        }}
                      />
                    </span>
                  )}
                </button>

                <button
                  type="button"
                  onClick={toggleDarkMode}
                  className={`h-[38px] px-0.5 rounded-lg border font-bold flex flex-col items-center justify-center gap-0.5 transition-all active:scale-95 cursor-pointer ${
                    isDarkMode
                      ? 'bg-slate-800/70 text-slate-200 hover:bg-slate-800 border-slate-700/70'
                      : 'bg-white text-slate-700 hover:bg-slate-100 border-slate-200/80'
                  }`}
                  title={isDarkMode ? 'التحويل للوضع الفاتح' : 'التحويل للوضع المظلم'}
                >
                  {isDarkMode ? (
                    <Sun className="w-[15px] h-[15px] text-amber-400 fill-amber-400/20 shrink-0" strokeWidth={2} />
                  ) : (
                    <Moon className="w-[15px] h-[15px] text-slate-700 fill-slate-700/10 shrink-0" strokeWidth={2} />
                  )}
                  <span className="text-[8.5px] leading-none font-bold whitespace-nowrap">
                    {isDarkMode ? 'فاتح' : 'داكن'}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => setShowLogoutModal(true)}
                  className={`h-[38px] px-0.5 rounded-lg border font-bold flex flex-col items-center justify-center gap-0.5 transition-all active:scale-95 cursor-pointer ${
                    isDarkMode
                      ? 'bg-rose-950/50 text-rose-300 hover:bg-rose-900/70 border-rose-800/60'
                      : 'bg-rose-50/80 text-rose-600 hover:bg-rose-100 border-rose-200/80'
                  }`}
                  title="تسجيل الخروج والعودة لشاشة الدخول"
                >
                  <LogOut className="w-[15px] h-[15px] shrink-0" strokeWidth={2} />
                  <span className="text-[8.5px] leading-none font-bold whitespace-nowrap">خروج</span>
                </button>
              </div>

              {/* Desktop Primary Tools Group (unchanged) */}
              <div className="hidden sm:flex items-center gap-2 shrink-0">
                <PWAInstallButton />

                {/* User Info Card (Desktop Only) */}
                <div
                  className={`hidden sm:flex px-3 py-1.5 rounded-xl border ${
                    currentUser?.isAdmin ? 'items-center justify-center text-center' : 'flex-col text-right'
                  } ${
                    isDarkMode
                      ? 'bg-slate-800/80 border-slate-700 text-slate-200'
                      : 'bg-emerald-50/80 border-emerald-200 text-slate-900'
                  }`}
                >
                  <div className={`flex flex-col ${currentUser?.isAdmin ? 'items-center justify-center text-center' : 'text-right'}`}>
                    <span className="font-extrabold text-xs sm:text-sm leading-tight">
                      {currentUser?.name || 'مستخدم'}
                    </span>
                    {isSauceUser ? (
                      <span className="text-[9px] font-black text-amber-500">
                        حساب مشاهدة
                      </span>
                    ) : !currentUser?.isAdmin && (
                      <span className={`text-[9px] font-black ${isDarkMode ? 'text-emerald-400' : 'text-emerald-700'}`}>
                        {delegateAccounts?.find(a => a.username?.toLowerCase() === currentUser?.username?.toLowerCase() || a.delegateName === currentUser?.name)?.delegateCode || currentUser?.delegateCode || 'لا يوجد كود'}
                      </span>
                    )}
                  </div>
                  {!currentUser?.isAdmin && !isSauceUser && (delegateAccounts?.find(a => a.username?.toLowerCase() === currentUser?.username?.toLowerCase() || a.delegateName === currentUser?.name)?.delegateCode || currentUser?.delegateCode) && (
                    <div className="relative">
                      <button
                        type="button"
                        onClick={(e) => { e.stopPropagation(); setShowTooltip(!showTooltip); }}
                        className="w-5 h-5 flex items-center justify-center rounded-full bg-emerald-600 text-white text-[9px] font-black shrink-0 cursor-pointer hover:bg-emerald-700 transition-colors"
                      >
                        {(delegateAccounts?.find(a => a.username?.toLowerCase() === currentUser?.username?.toLowerCase() || a.delegateName === currentUser?.name)?.delegateCode || currentUser?.delegateCode || '').slice(-2)}
                      </button>
                      {showTooltip && (
                        <div className="absolute top-7 right-0 z-50 w-48 p-3 rounded-xl shadow-xl border text-right text-xs bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700">
                          <p className="font-black text-slate-900 dark:text-white mb-1">{currentUser?.delegateName || currentUser?.name}</p>
                          <p className="text-[10px] text-slate-500 dark:text-slate-400">
                            آخر تحديث: {(delegateAccounts?.find(a => a.username?.toLowerCase() === currentUser?.username?.toLowerCase() || a.delegateName === currentUser?.name)?.targetSetTimestamp || currentUser?.targetSetTimestamp) ? <span dir="ltr">{formatEnglishDate(delegateAccounts?.find(a => a.username?.toLowerCase() === currentUser?.username?.toLowerCase() || a.delegateName === currentUser?.name)?.targetSetTimestamp || currentUser?.targetSetTimestamp, 'غير متوفر')}</span> : 'غير متوفر'}
                          </p>
                          <button
                            type="button"
                            onClick={(e) => { e.stopPropagation(); setShowTooltip(false); }}
                            className="mt-2 text-[9px] text-red-500 font-bold w-full text-center cursor-pointer"
                          >
                            إغلاق
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* Primary Tools Segmented Strip (Desktop) */}
                <div
                  className={`hidden sm:flex items-center gap-0.5 p-0.5 rounded-xl border shrink-0 ${
                    isDarkMode
                      ? 'bg-slate-900/90 border-slate-700/80'
                      : 'bg-slate-50 border-slate-200/90'
                  }`}
                >
                  {/* Notification Button (Desktop) */}
                  {!isSauceUser && (
                    <button
                      type="button"
                      onClick={() => setShowDelegateModal(true)}
                      onMouseEnter={() => prefetchModule(() => import('./components/DelegatePanelModal'))}
                      className={`w-8 h-8 rounded-lg flex items-center justify-center transition-all active:scale-95 shrink-0 cursor-pointer ${
                        isDarkMode
                          ? 'text-blue-400 hover:bg-slate-800'
                          : 'text-blue-600 hover:bg-white hover:shadow-xs'
                      }`}
                      title="لوحة الإشعارات والتنبيهات"
                    >
                      <div className="relative flex items-center justify-center">
                        <Bell className={`w-4 h-4 shrink-0 ${unreadCount > 0 ? 'animate-pulse' : ''}`} strokeWidth={2} />
                        <UnreadBadge
                          delegateName={currentUser.name}
                          delegateCode={currentUser.delegateCode}
                          username={currentUser.username}
                          isAdmin={currentUser.isAdmin}
                          role={currentUser.role}
                          onCountChange={setUnreadCount}
                        />
                      </div>
                    </button>
                  )}

                  {/* Calculator Button (Desktop) */}
                  <button
                    type="button"
                    onClick={() => setShowCalculatorModal(true)}
                    className={`w-8 h-8 rounded-lg flex items-center justify-center transition-all active:scale-95 shrink-0 cursor-pointer ${
                      isDarkMode
                        ? 'text-emerald-400 hover:bg-slate-800'
                        : 'text-emerald-600 hover:bg-white hover:shadow-xs'
                    }`}
                    title="فتح الحاسبة السريعة"
                  >
                    <Calculator className="w-4 h-4 shrink-0" strokeWidth={2} />
                  </button>

                  {/* Refresh Data Button (Desktop) */}
                  <button
                    type="button"
                    onClick={() => {
                      refreshAllData();
                    }}
                    disabled={isDataRefreshing}
                    className={`relative overflow-hidden w-8 h-8 rounded-lg flex items-center justify-center transition-all active:scale-95 shrink-0 cursor-pointer ${
                      isDataRefreshing ? 'opacity-80' : ''
                    } ${
                      isDarkMode
                        ? 'text-indigo-400 hover:bg-slate-800'
                        : 'text-indigo-600 hover:bg-white hover:shadow-xs'
                    }`}
                    title={
                      pendingSyncCount > 0 || syncProgress.isSyncing
                        ? `جاري المزامنة - المتبقي ${syncProgress.remainingPercentage}% (${syncProgress.remaining} معلق)`
                        : `تحديث فوري للبيانات - آخر تحديث: ${formatEnglishTime(new Date(), false)}`
                    }
                  >
                    <RefreshCw className={`w-4 h-4 shrink-0 ${isNetworkDelayed || isDataRefreshing || syncProgress.isSyncing ? 'animate-spin' : 'hover:rotate-180 transition-transform duration-500'}`} strokeWidth={2} />
                    {(pendingSyncCount > 0 || syncProgress.isSyncing) && (
                      <span
                        className={`absolute bottom-0 left-0 right-0 h-0.5 ${
                          isDarkMode ? 'bg-slate-700' : 'bg-indigo-200'
                        }`}
                      >
                        <span
                          className="block h-full bg-emerald-500 transition-all duration-300 ease-out"
                          style={{
                            width: `${
                              syncProgress.isSyncing
                                ? Math.max(8, syncProgress.remainingPercentage)
                                : 100
                            }%`,
                          }}
                        />
                      </span>
                    )}
                  </button>
                </div>
              </div>

              {/* Center: Date Display (Desktop Only — mobile date is neatly in sub-row above) */}
              <div
                className={`hidden sm:flex px-2 py-1 rounded-xl border font-bold flex-col items-center justify-center gap-0.5 min-w-[72px] shrink-0 ${
                  isDarkMode
                    ? 'bg-slate-900/90 text-emerald-300 border-slate-700/80'
                    : 'bg-slate-50 text-slate-800 border-slate-200/90'
                }`}
              >
                <span className="text-[10px] leading-none font-extrabold text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
                  {getFormattedWeekday()}
                </span>
                <span
                  className="text-[10px] leading-none font-mono font-bold tabular-nums whitespace-nowrap opacity-85"
                  style={{ direction: 'ltr' }}
                >
                  {new Date().toLocaleDateString('en-GB')}
                </span>
              </div>

              {/* Desktop System Controls Segmented Strip */}
              <div
                className={`hidden sm:flex items-center gap-0.5 p-0.5 rounded-xl border shrink-0 ${
                  isDarkMode
                    ? 'bg-slate-900/90 border-slate-700/80'
                    : 'bg-slate-50 border-slate-200/90'
                }`}
              >
                {/* Supabase Backend & Storage Manager Button */}
                {isStrictAdmin && (
                  <button
                    type="button"
                    onClick={() => setShowSupabaseModal(true)}
                    className={`w-8 h-8 rounded-lg flex items-center justify-center transition-all active:scale-95 shrink-0 cursor-pointer ${
                      isDarkMode
                        ? 'text-emerald-400 hover:bg-slate-800'
                        : 'text-emerald-600 hover:bg-white hover:shadow-xs'
                    }`}
                    title="إدارة وتكامل Supabase Backend & Storage"
                  >
                    <Database className="w-4 h-4 shrink-0" strokeWidth={2} />
                  </button>
                )}

                {/* Admin Button */}
                {(currentUser.isAdmin || currentUser.name === 'الأدمن') &&
                  currentUser.username?.toLowerCase() !== 'rafatdata' &&
                  currentUser.role !== 'dataEntry' &&
                  !isSauceUser && (
                  <button
                    type="button"
                    onClick={() => setActiveTab('admin')}
                    onMouseEnter={() => prefetchModule(() => import('./components/AdminScreen'))}
                    className={`w-8 h-8 rounded-lg flex items-center justify-center transition-all active:scale-95 shrink-0 cursor-pointer ${
                      activeTab === 'admin'
                        ? 'bg-amber-500 text-slate-950 shadow-xs'
                        : isDarkMode
                        ? 'text-amber-400 hover:bg-slate-800'
                        : 'text-amber-600 hover:bg-white hover:shadow-xs'
                    }`}
                    title="صفحة الادمن"
                  >
                    <Shield className="w-4 h-4 shrink-0" strokeWidth={2} />
                  </button>
                )}

                {/* Theme Toggle Button */}
                <button
                  type="button"
                  onClick={toggleDarkMode}
                  className={`w-8 h-8 rounded-lg flex items-center justify-center transition-all active:scale-95 shrink-0 cursor-pointer ${
                    isDarkMode
                      ? 'text-amber-400 hover:bg-slate-800'
                      : 'text-slate-700 hover:bg-white hover:shadow-xs'
                  }`}
                  title={isDarkMode ? 'التحويل للوضع الفاتح' : 'التحويل للوضع المظلم'}
                >
                  {isDarkMode ? (
                    <Sun className="w-4 h-4 fill-amber-400/20 shrink-0" strokeWidth={2} />
                  ) : (
                    <Moon className="w-4 h-4 fill-slate-700/10 shrink-0" strokeWidth={2} />
                  )}
                </button>

                {/* Thin divider before logout */}
                <span className={`w-px h-4 mx-0.5 ${isDarkMode ? 'bg-slate-700' : 'bg-slate-200'}`} aria-hidden="true" />

                {/* Logout Button */}
                <button
                  type="button"
                  onClick={() => setShowLogoutModal(true)}
                  className={`w-8 h-8 rounded-lg flex items-center justify-center transition-all active:scale-95 shrink-0 cursor-pointer ${
                    isDarkMode
                      ? 'text-rose-400 hover:bg-rose-950/70'
                      : 'text-rose-600 hover:bg-rose-50 hover:shadow-xs'
                  }`}
                  title="تسجيل الخروج والعودة لشاشة الدخول"
                >
                  <LogOut className="w-4 h-4 shrink-0" strokeWidth={2} />
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* Admin-only Live Delegate Last-Hour Activity Indicator Bar */}
        {isStrictAdmin && (
          <HeaderDelegateActivityBar
            delegatesList={delegatesList}
            allSalesEntries={allSalesEntries}
            salesEntries={salesEntries}
            isDarkMode={isDarkMode}
            selectedDelegate={selectedDelegate}
            onSelectDelegate={setSelectedDelegate}
          />
        )}

        {/* Navigation Tabs (Pinned inside desktop sticky header) */}
        <div
          className={`transition-colors border-b hidden sm:flex ${
            isDarkMode
              ? 'bg-slate-900/95 border-slate-800 text-white'
              : 'bg-white/95 border-slate-200 text-slate-900'
          }`}
        >
          <div className="max-w-5xl mx-auto px-1 sm:px-4 py-1.5 flex flex-wrap gap-1 items-center justify-between w-full">
          {!isSauceUser && (
            <button
              onClick={() => handleTabChange('entry')}
              onMouseEnter={() => prefetchModule(() => import('./components/EntryScreen'))}
              className={`flex-1 py-1.5 px-2 text-[10px] sm:text-xs font-black flex items-center justify-center gap-1.5 rounded-xl border-2 transition-all min-w-[65px] ${
                activeTab === 'entry'
                  ? isDarkMode
                    ? 'border-emerald-400 text-emerald-300 bg-emerald-950/80 shadow-sm scale-105'
                    : 'border-emerald-700 text-emerald-900 bg-emerald-50 shadow-sm scale-105'
                  : isDarkMode
                  ? 'border-slate-800/80 bg-slate-800/40 text-slate-200 hover:text-white hover:bg-slate-800 hover:border-slate-600 font-bold'
                  : 'border-transparent text-slate-600 hover:text-slate-900 hover:bg-slate-100 font-bold'
              }`}
            >
              <FileText className={`w-3.5 h-3.5 sm:w-4 sm:h-4 ${activeTab === 'entry' ? 'text-emerald-600 dark:text-emerald-400' : ''}`} />
              <span>الفواتير</span>
            </button>
          )}



          {!isSauceUser && (
            <button
              onClick={() => handleTabChange('routes')}
              onMouseEnter={() => prefetchModule(() => import('./components/RoutesScreen'))}
              className={`flex-1 py-1.5 px-2 text-[10px] sm:text-xs font-black flex items-center justify-center gap-1.5 rounded-xl border-2 transition-all min-w-[65px] ${
                activeTab === 'routes'
                  ? isDarkMode
                    ? 'border-emerald-400 text-emerald-300 bg-emerald-950/80 shadow-sm scale-105'
                    : 'border-emerald-700 text-emerald-900 bg-emerald-50 shadow-sm scale-105'
                  : isDarkMode
                  ? 'border-slate-800/80 bg-slate-800/40 text-slate-200 hover:text-white hover:bg-slate-800 hover:border-slate-600 font-bold'
                  : 'border-transparent text-slate-600 hover:text-slate-900 hover:bg-slate-100 font-bold'
              }`}
            >
              <MapPin className={`w-3.5 h-3.5 sm:w-4 sm:h-4 ${activeTab === 'routes' ? 'text-emerald-600 dark:text-emerald-400' : ''}`} />
              <span>المسارات</span>
            </button>
          )}

          {!isSauceUser && (
            <button
              onClick={() => handleTabChange('report_11')}
              onMouseEnter={() => prefetchModule(() => import('./components/Report11Screen'))}
              className={`flex-1 py-1.5 px-2 text-[10px] sm:text-xs font-black flex items-center justify-center gap-1.5 rounded-xl border-2 transition-all min-w-[75px] ${
                activeTab === 'report_11'
                  ? isDarkMode
                    ? 'border-emerald-400 text-emerald-300 bg-emerald-950/80 shadow-sm scale-105'
                    : 'border-emerald-700 text-emerald-900 bg-emerald-50 shadow-sm scale-105'
                  : isDarkMode
                  ? 'border-slate-800/80 bg-slate-800/40 text-slate-200 hover:text-white hover:bg-slate-800 hover:border-slate-600 font-bold'
                  : 'border-transparent text-slate-600 hover:text-slate-900 hover:bg-slate-100 font-bold'
              }`}
            >
              <FileSpreadsheet className={`w-3.5 h-3.5 sm:w-4 sm:h-4 ${activeTab === 'report_11' ? 'text-emerald-600 dark:text-emerald-400' : ''}`} />
              <span>التقارير</span>
            </button>
          )}

          {/* EVALUATION & PENALTIES TAB (التقييم) - ADJACENT TO REPORTS */}
          {!isSauceUser && (
            <button
              onClick={() => {
                setShowQuickAdd(false);
                handleTabChange('penalties');
              }}
              onMouseEnter={() => prefetchModule(() => import('./components/PenaltiesScreen'))}
              className={`flex-1 py-1.5 px-2 text-[10px] sm:text-xs font-black flex items-center justify-center gap-1.5 rounded-xl border-2 transition-all min-w-[65px] ${
                activeTab === 'penalties'
                  ? isDarkMode
                    ? 'border-emerald-400 text-emerald-300 bg-emerald-950/80 shadow-sm scale-105'
                    : 'border-emerald-700 text-emerald-900 bg-emerald-50 shadow-sm scale-105'
                  : isDarkMode
                  ? 'border-slate-800/80 bg-slate-800/40 text-slate-200 hover:text-white hover:bg-slate-800 hover:border-slate-600 font-bold'
                  : 'border-transparent text-slate-600 hover:text-slate-900 hover:bg-slate-100 font-bold'
              }`}
            >
              <Award className={`w-3.5 h-3.5 sm:w-4 sm:h-4 ${activeTab === 'penalties' ? 'text-emerald-600 dark:text-emerald-400' : ''}`} />
              <span>التقييم</span>
            </button>
          )}

          {/* PRODUCTS TAB (المنتجات) */}
          <button
            onClick={() => {
              setShowQuickAdd(false);
              handleTabChange('products');
            }}
            onMouseEnter={() => prefetchModule(() => import('./components/ProductsScreen'))}
            className={`flex-1 py-1.5 px-2 text-[10px] sm:text-xs font-black flex items-center justify-center gap-1.5 rounded-xl border-2 transition-all min-w-[65px] ${
              activeTab === 'products'
                ? isDarkMode
                  ? 'border-emerald-400 text-emerald-300 bg-emerald-950/80 shadow-sm scale-105'
                  : 'border-emerald-700 text-emerald-900 bg-emerald-50 shadow-sm scale-105'
                : isDarkMode
                ? 'border-transparent text-slate-400 hover:text-slate-200 hover:bg-slate-800/60 font-bold'
                : 'border-transparent text-slate-600 hover:text-slate-900 hover:bg-slate-100 font-bold'
            }`}
          >
            <Package className={`w-3.5 h-3.5 sm:w-4 sm:h-4 ${activeTab === 'products' ? 'text-emerald-600 dark:text-emerald-400' : ''}`} />
            <span>المنتجات</span>
          </button>

          {/* RETURNS TAB (المرتجعات) - DIRECTLY ADJACENT TO PRODUCTS */}
          {!isSauceUser && (
            <button
              onClick={() => {
                setShowQuickAdd(false);
                handleTabChange('returns');
              }}
              onMouseEnter={() => prefetchModule(() => import('./components/ReturnsScreen'))}
              className={`flex-1 py-1.5 px-2 text-[10px] sm:text-xs font-black flex items-center justify-center gap-1.5 rounded-xl border-2 transition-all min-w-[65px] ${
                activeTab === 'returns'
                  ? isDarkMode
                    ? 'border-emerald-400 text-emerald-300 bg-emerald-950/80 shadow-sm scale-105'
                    : 'border-emerald-700 text-emerald-900 bg-emerald-50 shadow-sm scale-105'
                  : isDarkMode
                  ? 'border-slate-800/80 bg-slate-800/40 text-slate-200 hover:text-white hover:bg-slate-800 hover:border-slate-600 font-bold'
                  : 'border-transparent text-slate-600 hover:text-slate-900 hover:bg-slate-100 font-bold'
              }`}
            >
              <RotateCcw className={`w-3.5 h-3.5 sm:w-4 sm:h-4 ${activeTab === 'returns' ? 'text-emerald-600 dark:text-emerald-400' : ''}`} />
              <span>المرتجعات</span>
            </button>
          )}

          {/* QC / COMPENSATIONS TAB (تعويضات) - DIRECTLY ADJACENT TO RETURNS */}
          {!isSauceUser && (
            <button
              onClick={() => {
                setShowQuickAdd(false);
                handleTabChange('qc');
              }}
              onMouseEnter={() => prefetchModule(() => import('./components/QCScreen'))}
              className={`flex-1 py-1.5 px-2 text-[10px] sm:text-xs font-black flex items-center justify-center gap-1.5 rounded-xl border-2 transition-all min-w-[60px] ${
                activeTab === 'qc'
                  ? isDarkMode
                    ? 'border-emerald-400 text-emerald-300 bg-emerald-950/80 shadow-sm scale-105'
                    : 'border-emerald-700 text-emerald-900 bg-emerald-50 shadow-sm scale-105'
                  : isDarkMode
                  ? 'border-slate-800/80 bg-slate-800/40 text-slate-200 hover:text-white hover:bg-slate-800 hover:border-slate-600 font-bold'
                  : 'border-transparent text-slate-600 hover:text-slate-900 hover:bg-slate-100 font-bold'
              }`}
            >
              <AlertTriangle className={`w-3.5 h-3.5 sm:w-4 sm:h-4 ${activeTab === 'qc' ? 'text-amber-500' : ''}`} />
              <span>تعويضات</span>
            </button>
          )}

          {/* ADDITIONAL TARGET TAB (الاضافي) - DIRECTLY ADJACENT TO QC / COMPENSATIONS (تعويضات) */}
          {!isSauceUser && (
            <button
              onClick={() => handleTabChange('additional_target')}
              onMouseEnter={() => prefetchModule(() => import('./components/AdditionalTargetScreen'))}
              className={`flex-1 py-1.5 px-2 text-[10px] sm:text-xs font-black flex items-center justify-center gap-1.5 rounded-xl border-2 transition-all min-w-[75px] ${
                activeTab === 'additional_target'
                  ? isDarkMode
                    ? 'border-emerald-400 text-emerald-300 bg-emerald-950/80 shadow-sm scale-105'
                    : 'border-emerald-700 text-emerald-900 bg-emerald-50 shadow-sm scale-105'
                  : isDarkMode
                  ? 'border-slate-800/80 bg-slate-800/40 text-slate-200 hover:text-white hover:bg-slate-800 hover:border-slate-600 font-bold'
                  : 'border-transparent text-slate-600 hover:text-slate-900 hover:bg-slate-100 font-bold'
              }`}
            >
              <Target className={`w-3.5 h-3.5 sm:w-4 sm:h-4 ${activeTab === 'additional_target' ? 'text-emerald-600 dark:text-emerald-400' : ''}`} />
              <span>الاضافي</span>
            </button>
          )}

          {/* ITEM TRACKING TAB (الصلصات) - BEFORE FORECAST */}
          {isAllowedItemTracking && (
            <button
              onClick={() => handleTabChange('item_tracking')}
              onMouseEnter={() => prefetchModule(() => import('./components/ItemTrackingScreen'))}
              className={`flex-1 py-1.5 px-2 text-[10px] sm:text-xs font-black flex items-center justify-center gap-1.5 rounded-xl border-2 transition-all min-w-[65px] ${
                activeTab === 'item_tracking'
                  ? isDarkMode
                    ? 'border-emerald-400 text-emerald-300 bg-emerald-950/80 shadow-sm scale-105'
                    : 'border-emerald-700 text-emerald-900 bg-emerald-50 shadow-sm scale-105'
                  : isDarkMode
                  ? 'border-slate-800/80 bg-slate-800/40 text-slate-200 hover:text-white hover:bg-slate-800 hover:border-slate-600 font-bold'
                  : 'border-transparent text-slate-600 hover:text-slate-900 hover:bg-slate-100 font-bold'
              }`}
            >
              <Layers className={`w-3.5 h-3.5 sm:w-4 sm:h-4 ${activeTab === 'item_tracking' ? 'text-emerald-600 dark:text-emerald-400' : ''}`} />
              <span>الصلصات</span>
            </button>
          )}

          {/* FORECAST TAB (فوركاست) - STRICTLY ADMIN ONLY */}
          {isStrictAdmin && (
            <button
              onClick={() => {
                setShowQuickAdd(false);
                handleTabChange('forecast');
              }}
              onMouseEnter={() => prefetchModule(() => import('./components/ForecastScreen'))}
              className={`flex-1 py-1.5 px-2 text-[10px] sm:text-xs font-black flex items-center justify-center gap-1.5 rounded-xl border-2 transition-all min-w-[70px] ${getAdminOnlyTabClasses(activeTab === 'forecast')}`}
            >
              <TrendingUp className={`w-3.5 h-3.5 sm:w-4 sm:h-4 ${getAdminOnlyIconClass(activeTab === 'forecast')}`} />
              <span>فوركاست</span>
            </button>
          )}

          {/* TARGET DISTRIBUTION TAB (التاركت) - STRICTLY ADMIN ONLY */}
          {isStrictAdmin && (
            <button
              onClick={() => handleTabChange('target_distribution')}
              onMouseEnter={() => prefetchModule(() => import('./components/TargetDistributionScreen'))}
              className={`flex-1 py-1.5 px-2 text-[10px] sm:text-xs font-black flex items-center justify-center gap-1.5 rounded-xl border-2 transition-all min-w-[75px] ${getAdminOnlyTabClasses(activeTab === 'target_distribution')}`}
            >
              <PieChart className={`w-3.5 h-3.5 sm:w-4 sm:h-4 ${getAdminOnlyIconClass(activeTab === 'target_distribution')}`} />
              <span>التاركت</span>
            </button>
          )}

          {/* OLD INVOICES TAB (الارشفة) - DIRECTLY ADJACENT TO FORECAST - STRICTLY ADMIN ONLY */}
          {currentUser?.isAdmin && !isSauceUser && (
            <button
              onClick={() => handleTabChange('old_invoices')}
              onMouseEnter={() => prefetchModule(() => import('./components/OldInvoicesScreen'))}
              className={`flex-1 py-1.5 px-2 text-[10px] sm:text-xs font-black flex items-center justify-center gap-1.5 rounded-xl border-2 transition-all min-w-[75px] ${getAdminOnlyTabClasses(activeTab === 'old_invoices')}`}
            >
              <History className={`w-3.5 h-3.5 sm:w-4 sm:h-4 ${getAdminOnlyIconClass(activeTab === 'old_invoices')}`} />
              <span>الارشفة</span>
            </button>
          )}

          {/* ADMIN TAB (الإدارة) */}
          {(currentUser?.isAdmin || currentUser?.name === 'الأدمن') &&
            currentUser?.username?.toLowerCase() !== 'rafatdata' &&
            currentUser?.role !== 'dataEntry' &&
            !isSauceUser && (
            <button
              onClick={() => handleTabChange('admin')}
              onMouseEnter={() => prefetchModule(() => import('./components/AdminScreen'))}
              className={`flex-1 py-1.5 px-2 text-[10px] sm:text-xs font-black flex items-center justify-center gap-1.5 rounded-xl border-2 transition-all min-w-[65px] ${getAdminOnlyTabClasses(activeTab === 'admin')}`}
            >
              <Shield className={`w-3.5 h-3.5 sm:w-4 sm:h-4 ${getAdminOnlyIconClass(activeTab === 'admin')}`} />
              <span>الإدارة</span>
            </button>
          )}

          </div>
        </div>
      </header>

      {/* Logout Confirmation Modal */}
      {showLogoutModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-sm animate-in fade-in duration-150"
          onClick={() => setShowLogoutModal(false)}
          role="dialog"
          aria-modal="true"
          aria-labelledby="logout-modal-title"
        >
          <div
            dir="rtl"
            className={`relative w-full max-w-[360px] rounded-2xl border shadow-xl overflow-hidden animate-in zoom-in-95 duration-150 ${
              isDarkMode
                ? 'bg-slate-900 border-slate-800 text-slate-100'
                : 'bg-white border-slate-200 text-slate-900'
            }`}
            onClick={(e) => e.stopPropagation()}
          >
            {/* Top-left dismiss button (RTL) */}
            <button
              type="button"
              onClick={() => setShowLogoutModal(false)}
              aria-label="إغلاق"
              className="absolute top-3.5 left-3.5 p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>

            {/* Body */}
            <div className="px-6 pt-7 pb-5 text-center space-y-4">
              <div
                className={`w-14 h-14 mx-auto rounded-2xl border flex items-center justify-center ${
                  isDarkMode
                    ? 'bg-rose-950/50 border-rose-900/60 text-rose-400'
                    : 'bg-rose-50 border-rose-100 text-rose-600'
                }`}
              >
                <LogOut className="w-6 h-6" />
              </div>

              <div className="space-y-1.5">
                <h3
                  id="logout-modal-title"
                  className="text-base sm:text-lg font-extrabold tracking-tight text-slate-900 dark:text-white"
                >
                  تأكيد تسجيل الخروج
                </h3>
                <p className="text-xs sm:text-[13px] leading-relaxed text-slate-500 dark:text-slate-400">
                  هل أنت متأكد من رغبتك في تسجيل الخروج والعودة إلى شاشة الدخول؟
                </p>
              </div>

              {currentUser?.name && (
                <div
                  className={`flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl border text-right ${
                    isDarkMode
                      ? 'bg-slate-800/50 border-slate-800'
                      : 'bg-slate-50 border-slate-200/80'
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div
                      className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                        isDarkMode ? 'bg-slate-800 text-slate-300' : 'bg-white border border-slate-200 text-slate-600'
                      }`}
                    >
                      <User className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-slate-900 dark:text-white truncate">
                        {currentUser.name}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                        {currentUser.roleName || (currentUser.isAdmin ? 'حساب الإدارة' : 'حساب مندوب مبيعات')}
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Footer Actions */}
            <div
              className={`px-5 py-3.5 border-t grid grid-cols-2 gap-2.5 ${
                isDarkMode
                  ? 'bg-slate-950/40 border-slate-800'
                  : 'bg-slate-50/70 border-slate-200'
              }`}
            >
              <button
                type="button"
                onClick={() => setShowLogoutModal(false)}
                className={`min-h-[42px] px-4 rounded-xl text-xs sm:text-[13px] font-bold border transition-colors cursor-pointer whitespace-nowrap ${
                  isDarkMode
                    ? 'bg-slate-900 text-slate-200 border-slate-700 hover:bg-slate-800'
                    : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                }`}
              >
                البقاء في الحساب
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowLogoutModal(false);
                  setActiveTab('entry');
                  logout();
                }}
                className="min-h-[42px] px-4 rounded-xl bg-rose-600 hover:bg-rose-700 active:scale-[0.98] text-white text-xs sm:text-[13px] font-bold transition-all flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <LogOut className="w-4 h-4 shrink-0" />
                <span>تأكيد الخروج</span>
              </button>
            </div>
          </div>
        </div>
      )}
        




      {/* Global Message Toast */}
      {userMessage && (
        <div className="max-w-5xl mx-auto w-full px-3 sm:px-4 pt-3">
          <div
            className={`p-3 rounded-xl text-xs font-bold flex items-center justify-between gap-2 shadow-lg animate-in fade-in slide-in-from-top-2 border ${
              isDarkMode
                ? 'bg-emerald-900/90 border-emerald-400 text-emerald-100'
                : 'bg-emerald-100 border-emerald-500 text-emerald-950'
            }`}
          >
            <div className="flex items-center gap-2">
              <CheckCircle2
                className={`w-4 h-4 shrink-0 ${isDarkMode ? 'text-emerald-400' : 'text-emerald-700'}`}
              />
              <span>{userMessage}</span>
            </div>
          </div>
        </div>
      )}

      {/* Main Screen Body - Strict Protection */}
      <main className="flex-1 min-w-0 w-full overflow-x-clip pb-20 sm:pb-12 pt-2">
        <ScreenErrorBoundary resetKey={activeTab}>
          <Suspense fallback={
            <div className="flex items-center justify-center py-24">
              <div className="relative w-16 h-16 flex items-center justify-center animate-pulse">
                <div className="absolute w-16 h-16 border-[6px] border-slate-200 rounded-full"></div>
                <div className="absolute w-16 h-16 border-[6px] border-transparent border-t-emerald-500 rounded-full animate-spin"></div>
              </div>
            </div>
          }>
            {isSauceUser ? (
              <>
                {activeTab === 'item_tracking' ? (
                  <ItemTrackingScreen />
                ) : (
                  <ProductsScreen />
                )}
              </>
            ) : (
              <>
                {activeTab === 'entry' && <EntryScreen />}
                {activeTab === 'routes' && <RoutesScreen />}

                {activeTab === 'report_11' && <Report11Screen />}
                {activeTab === 'additional_target' && <AdditionalTargetScreen />}
                {activeTab === 'target_distribution' && isStrictAdmin && <TargetDistributionScreen />}
                {activeTab === 'products' && <ProductsScreen />}
                {activeTab === 'returns' && <ReturnsScreen />}
                {activeTab === 'penalties' && <PenaltiesScreen />}
                {activeTab === 'forecast' && isStrictAdmin && <ForecastScreen />}
                {activeTab === 'old_invoices' && currentUser?.isAdmin && <OldInvoicesScreen />}
                {activeTab === 'qc' && <QCScreen />}
                {activeTab === 'item_tracking' && isAllowedItemTracking && <ItemTrackingScreen />}
                {activeTab === 'admin' && (
                  isStrictAdmin ? (
                    <AdminScreen />
                  ) : (
                    <EntryScreen />
                  )
                )}
              </>
            )}
          </Suspense>
        </ScreenErrorBoundary>
      </main>

      {/* Bottom Navigation (Mobile Only) */}
      <BottomNav 
        activeTab={activeTab} 
        setActiveTab={setActiveTab} 
        isDarkMode={isDarkMode} 
        setShowQuickAdd={setShowQuickAdd} 
        isAdmin={currentUser?.isAdmin}
        isStrictAdmin={isStrictAdmin}
        canAccessItemTracking={isAllowedItemTracking}
        isSauceUser={isSauceUser}
      />

      {/* Footer */}
      <footer
        className={`border-t py-4 text-center text-xs font-bold transition-colors ${
          isDarkMode
            ? 'bg-slate-950 border-slate-800/80 text-slate-400'
            : 'bg-slate-200 border-slate-300 text-slate-700'
        }`}
      >
تصميم وبرمجة  |  مهندس ياسر المعجون  |  كالة فرع صلاح الدين      </footer>
    </div>
  );
};

export const App: React.FC = () => {
  const reportSnapshotId =
    typeof window !== 'undefined'
      ? new URLSearchParams(window.location.search).get('reportSnapshot')
      : null;

  if (reportSnapshotId) {
    return (
      <Suspense
        fallback={
          <div className="min-h-screen flex items-center justify-center bg-slate-100 text-slate-600 font-bold text-sm">
            جاري تحميل التقرير...
          </div>
        }
      >
        <ReportSnapshotViewer snapshotId={reportSnapshotId} />
      </Suspense>
    );
  }

  return (
    <SalesProvider>
      <MainAppContent />
      <GlobalDialogModal />
    </SalesProvider>
  );
};

export default App;
