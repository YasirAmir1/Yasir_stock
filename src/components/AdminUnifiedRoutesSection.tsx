import React from 'react';
import {
  AlertTriangle,
  Calendar,
  Check,
  Clock,
  Copy,
  Download,
  Edit3,
  FileSpreadsheet,
  FileText,
  Loader2,
  MapPin,
  Phone,
  Save,
  Search,
  ShoppingBag,
  Trash2,
  Unlock,
  Upload,
  User,
  Users,
  X,
} from 'lucide-react';
import { InvoiceLocationHistoryRecord, RouteItem, ShopLocationRecord } from '../types';
import { formatEnglishDateTime } from '../utils/dateUtils';
import { isRouteLocationExempt, isRouteOverrideActive, isStandaloneLocationExemptActive } from '../utils/routeUtils';
import { formatShopLocationString, parseCoordinate } from '../lib/fleetTrackingService';

export interface UnifiedRouteItem extends RouteItem {
  _standaloneSavedLoc?: ShopLocationRecord;
}

interface AdminUnifiedRoutesSectionProps {
  isDarkMode: boolean;
  isStrictAdmin: boolean;
  isAdminUser: boolean;
  isDataEntry: boolean;
  routesLoaded: boolean;
  unifiedFilteredRoutes: UnifiedRouteItem[];
  groupedUnifiedRoutesByDay: Array<[string, UnifiedRouteItem[]]>;
  unifiedStats: {
    total: number;
    mapped: number;
    unmapped: number;
    duplicates: number;
  };
  duplicateLocationsCount: number;
  displayLimit: number;
  onLoadMore: () => void;
  onShowAll: () => void;

  // Filters
  searchQuery: string;
  setSearchQuery: (q: string) => void;
  routeFilterType: '' | 'مفرد' | 'جملة';
  setRouteFilterType: (t: '' | 'مفرد' | 'جملة') => void;
  customerTypeCounts: { all: number; mifrad: number; jumla: number };
  routeFilterDay: string;
  setRouteFilterDay: (d: string) => void;
  dayCounts: Record<string, number>;
  routeFilterDelegate: string;
  setRouteFilterDelegate: (del: string) => void;
  allAvailableDelegates: Array<{ key: string; value: string; label?: string }>;
  delegateCounts: Record<string, number>;
  excelLocFilter: 'all' | 'mapped' | 'unmapped';
  setExcelLocFilter: (f: 'all' | 'mapped' | 'unmapped') => void;
  showDuplicateShopLocationsOnly: boolean;
  setShowDuplicateShopLocationsOnly: React.Dispatch<React.SetStateAction<boolean>>;

  // State
  selectedRowId: string | null;
  togglingExemptRouteId: string | null;
  editingLocationRouteId: string | null;
  editingLocationInput: string;
  isSavingInlineLocation: boolean;
  confirmDeleteLocationRouteId: string | null;
  deletingLocationRouteId: string | null;
  copiedCoordKey: string | null;
  isUploadingLocationsExcel: boolean;
  customerNotesCountMap: Map<string, number>;

  // Helpers
  getCustomerSalesSummary: (r: RouteItem) => { visitedToday?: boolean; totalWeightToday?: number } | undefined;
  isRouteUnsuccessfulToday: (r: RouteItem) => boolean;
  getCustomerDebtBlockStatus: (
    code?: string,
    name?: string
  ) => { hasDebt: boolean; isUnlocked: boolean; isInvoiceBlocked: boolean };
  getCustomerPhone: (r: RouteItem) => string;
  getSavedLocationForRoute: (r: RouteItem | null) => ShopLocationRecord | undefined;
  getDuplicatePeersForRoute: (r: RouteItem, savedLoc?: ShopLocationRecord) => ShopLocationRecord[];

  // Actions
  onRowClick: (r: UnifiedRouteItem) => void;
  onOrderClick: (r: UnifiedRouteItem) => void;
  onOpenShiftModal: (r: RouteItem, e?: React.MouseEvent) => void;
  onRevertRouteShift: (r: RouteItem, e?: React.MouseEvent) => void;
  onToggleLocationExemption: (r: RouteItem, e?: React.MouseEvent) => void;
  onDownloadFilteredRoutes: () => void;
  onExportShopLocationsExcel: () => void;
  onDownloadRoutesTemplate: () => void;
  onUploadShopLocationsExcel: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onUploadRoutes: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onCopyCoords: (key: string, coordsText: string) => void;
  onStartInlineEdit: (routeId: string, currentLoc: string) => void;
  onChangeInlineInput: (val: string) => void;
  onCancelInlineEdit: () => void;
  onSaveInlineLocation: (r: UnifiedRouteItem) => void;
  onOpenLocationModal: (r: UnifiedRouteItem, savedLoc?: ShopLocationRecord) => void;
  onRequestDeleteLocation: (routeId: string) => void;
  onCancelDeleteLocation: () => void;
  onConfirmDeleteLocation: (r: UnifiedRouteItem, savedLoc?: ShopLocationRecord) => void;

  // Pending invoice-captured location review (Admin-only)
  getPendingInvoiceCaptureForRoute?: (r: UnifiedRouteItem) => InvoiceLocationHistoryRecord | undefined;
  reviewingCaptureId?: string | null;
  onReviewPendingCapture?: (
    record: InvoiceLocationHistoryRecord,
    action: 'approve' | 'reject'
  ) => void;
}

const ORDERED_DAYS = ['', 'السبت', 'الأحد', 'الاثنين', 'الثلاثاء', 'الاربعاء', 'الخميس'];

export const AdminUnifiedRoutesSection: React.FC<AdminUnifiedRoutesSectionProps> = ({
  isDarkMode,
  isStrictAdmin,
  isAdminUser,
  routesLoaded,
  unifiedFilteredRoutes,
  groupedUnifiedRoutesByDay,
  unifiedStats,
  duplicateLocationsCount,
  displayLimit,
  onLoadMore,
  onShowAll,
  searchQuery,
  setSearchQuery,
  routeFilterType,
  setRouteFilterType,
  customerTypeCounts,
  routeFilterDay,
  setRouteFilterDay,
  dayCounts,
  routeFilterDelegate,
  setRouteFilterDelegate,
  allAvailableDelegates,
  delegateCounts,
  excelLocFilter,
  setExcelLocFilter,
  showDuplicateShopLocationsOnly,
  setShowDuplicateShopLocationsOnly,
  selectedRowId,
  togglingExemptRouteId,
  editingLocationRouteId,
  editingLocationInput,
  isSavingInlineLocation,
  confirmDeleteLocationRouteId,
  deletingLocationRouteId,
  copiedCoordKey,
  isUploadingLocationsExcel,
  customerNotesCountMap,
  getCustomerSalesSummary,
  isRouteUnsuccessfulToday,
  getCustomerDebtBlockStatus,
  getCustomerPhone,
  getSavedLocationForRoute,
  getDuplicatePeersForRoute,
  onRowClick,
  onOrderClick,
  onOpenShiftModal,
  onRevertRouteShift,
  onToggleLocationExemption,
  onDownloadFilteredRoutes,
  onExportShopLocationsExcel,
  onDownloadRoutesTemplate,
  onUploadShopLocationsExcel,
  onUploadRoutes,
  onCopyCoords,
  onStartInlineEdit,
  onChangeInlineInput,
  onCancelInlineEdit,
  onSaveInlineLocation,
  onOpenLocationModal,
  onRequestDeleteLocation,
  onCancelDeleteLocation,
  onConfirmDeleteLocation,
  getPendingInvoiceCaptureForRoute,
  reviewingCaptureId,
  onReviewPendingCapture,
}) => {
  const resolveRowLocationMeta = (r: UnifiedRouteItem) => {
    const standalone = r._standaloneSavedLoc;
    const savedLoc = standalone || getSavedLocationForRoute(r);
    const lat = parseCoordinate(r.latitude) ?? parseCoordinate(savedLoc?.latitude);
    const lng = parseCoordinate(r.longitude) ?? parseCoordinate(savedLoc?.longitude);
    const hasCoords = lat !== null && lng !== null;
    const locString =
      r.shopLocation ||
      savedLoc?.shopLocation ||
      (hasCoords ? formatShopLocationString(lat, lng) : '');
    const duplicatePeers = getDuplicatePeersForRoute(r, savedLoc);
    const pendingCapture =
      isStrictAdmin && getPendingInvoiceCaptureForRoute
        ? getPendingInvoiceCaptureForRoute(r)
        : undefined;
    return {
      savedLoc,
      hasCoords,
      locString,
      duplicatePeers,
      isStandalone: Boolean(standalone),
      pendingCapture,
    };
  };

  const renderPendingCaptureBox = (pendingCapture: InvoiceLocationHistoryRecord) => {
    if (!isStrictAdmin || !onReviewPendingCapture) return null;
    const isBusy = reviewingCaptureId === pendingCapture.id;
    const coordsText = formatShopLocationString(pendingCapture.latitude, pendingCapture.longitude);
    return (
      <div
        onClick={(e) => e.stopPropagation()}
        className={`mt-1 px-1.5 py-1 rounded-md border border-dashed flex items-center justify-between gap-1.5 flex-wrap text-[9.5px] leading-tight ${
          isDarkMode
            ? 'bg-amber-950/35 border-amber-500/60 text-amber-200'
            : 'bg-amber-50/90 border-amber-400 text-amber-950'
        }`}
      >
        <div className="flex items-center gap-1 flex-wrap min-w-0">
          <span className="font-black text-amber-700 dark:text-amber-300 whitespace-nowrap">
            التقاط فاتورة:
          </span>
          <span dir="ltr" className="font-mono font-bold select-all whitespace-nowrap">
            {coordsText}
          </span>
          {typeof pendingCapture.accuracyMeters === 'number' && (
            <span className="font-mono tabular-nums text-amber-700/90 dark:text-amber-300/90 whitespace-nowrap">
              (±{Math.round(pendingCapture.accuracyMeters)}م)
            </span>
          )}
          {pendingCapture.repName && (
            <span className="text-slate-600 dark:text-slate-300 font-semibold truncate max-w-[110px]">
              · {pendingCapture.repName}
            </span>
          )}
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            disabled={isBusy || Boolean(reviewingCaptureId)}
            onClick={() => onReviewPendingCapture(pendingCapture, 'approve')}
            className="px-1.5 py-0.5 rounded bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-[9.5px] font-bold inline-flex items-center gap-0.5 cursor-pointer whitespace-nowrap"
            title="اعتماد وحفظ هذا الموقع للزبون"
          >
            {isBusy ? (
              <Loader2 className="w-2.5 h-2.5 animate-spin shrink-0" />
            ) : (
              <Check className="w-2.5 h-2.5 shrink-0" />
            )}
            <span>موافقة</span>
          </button>
          <button
            type="button"
            disabled={isBusy || Boolean(reviewingCaptureId)}
            onClick={() => onReviewPendingCapture(pendingCapture, 'reject')}
            className="px-1.5 py-0.5 rounded bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white text-[9.5px] font-bold inline-flex items-center gap-0.5 cursor-pointer whitespace-nowrap"
            title="رفض الموقع الملتقط"
          >
            <X className="w-2.5 h-2.5 shrink-0" />
            <span>رفض</span>
          </button>
        </div>
      </div>
    );
  };

  return (
    <section
      className={`rounded-2xl border shadow-sm overflow-hidden ${
        isDarkMode
          ? 'bg-slate-900 border-slate-800 text-slate-100'
          : 'bg-white border-slate-200 text-slate-900'
      }`}
      dir="rtl"
    >
      {/* 1. Unified Header & Route Management / Export Toolbar */}
      <div
        className={`p-2.5 sm:px-4 sm:py-2.5 border-b space-y-1.5 ${
          isDarkMode ? 'border-slate-800 bg-slate-900' : 'border-slate-200 bg-slate-50/70'
        }`}
      >
        <div className="flex flex-col xl:flex-row xl:items-center xl:justify-between gap-2">
          {/* Title & Clean Tabular Summary */}
          <div className="space-y-0.5 min-w-0">
            <h3 className="text-sm sm:text-base font-black text-slate-900 dark:text-white tracking-tight">
              جدول المسارات والمواقع الموحد
            </h3>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] font-semibold text-slate-600 dark:text-slate-400 tabular-nums">
              <span>
                المعروض: <strong className="text-slate-900 dark:text-slate-100">{unifiedFilteredRoutes.length}</strong>
              </span>
              <span aria-hidden="true">·</span>
              <span>
                محدد الموقع:{' '}
                <strong className="text-emerald-700 dark:text-emerald-400">{unifiedStats.mapped}</strong>
              </span>
              <span aria-hidden="true">·</span>
              <span>
                بدون موقع:{' '}
                <strong className="text-rose-600 dark:text-rose-400">{unifiedStats.unmapped}</strong>
              </span>
              {duplicateLocationsCount > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>
                    مكررة:{' '}
                    <strong className="text-amber-600 dark:text-amber-400">{duplicateLocationsCount}</strong>
                  </span>
                </>
              )}
            </div>
          </div>

          {/* Compact Route Management & Export Buttons (Strict Admin only — hidden from Data Entry) */}
          {isStrictAdmin && (
            <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-1">
              <button
                type="button"
                onClick={onDownloadFilteredRoutes}
                className="min-h-[30px] px-2 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 active:scale-[0.99] text-white text-[11px] font-bold inline-flex items-center justify-center gap-1 transition-colors cursor-pointer whitespace-nowrap"
                title="تصدير جدول المسارات الحالي مع عمود موقع المحل"
              >
                <Download className="w-3 h-3 shrink-0" />
                <span>تصدير المسار Excel</span>
              </button>

              <button
                type="button"
                onClick={onExportShopLocationsExcel}
                className={`min-h-[30px] px-2 py-1 rounded-lg text-[11px] font-bold inline-flex items-center justify-center gap-1 border transition-colors cursor-pointer whitespace-nowrap ${
                  isDarkMode
                    ? 'bg-slate-800 hover:bg-slate-700 text-teal-300 border-slate-700'
                    : 'bg-teal-50 hover:bg-teal-100 text-teal-800 border-teal-200'
                }`}
                title="تصدير مواقع المحلات المحددة فقط بصيغة Excel"
              >
                <MapPin className="w-3 h-3 shrink-0" />
                <span>تصدير المواقع</span>
              </button>

              <button
                type="button"
                onClick={onDownloadRoutesTemplate}
                className={`min-h-[30px] px-2 py-1 rounded-lg text-[11px] font-bold inline-flex items-center justify-center gap-1 border transition-colors cursor-pointer whitespace-nowrap ${
                  isDarkMode
                    ? 'bg-slate-800 hover:bg-slate-700 text-slate-200 border-slate-700'
                    : 'bg-slate-100 hover:bg-slate-200 text-slate-700 border-slate-200'
                }`}
                title="تحميل نموذج إكسل شامل عمود موقع المحل"
              >
                <FileSpreadsheet className="w-3 h-3 shrink-0" />
                <span>نموذج Excel</span>
              </button>

              <label
                className={`min-h-[30px] px-2 py-1 rounded-lg bg-sky-600 hover:bg-sky-500 active:scale-[0.99] text-white text-[11px] font-bold inline-flex items-center justify-center gap-1 transition-colors cursor-pointer whitespace-nowrap ${
                  isUploadingLocationsExcel ? 'opacity-60 pointer-events-none' : ''
                }`}
                title="رفع ملف إكسل لتحديث عمود (موقع المحل) للزبائن الحاليين فقط"
              >
                <MapPin className="w-3 h-3 shrink-0" />
                <span>{isUploadingLocationsExcel ? 'جاري التحديث...' : 'رفع المواقع فقط'}</span>
                <input
                  type="file"
                  accept=".xlsx, .xls"
                  onChange={onUploadShopLocationsExcel}
                  className="hidden"
                />
              </label>

              <label
                className="col-span-2 sm:col-span-1 min-h-[30px] px-2 py-1 rounded-lg bg-amber-500 hover:bg-amber-400 active:scale-[0.99] text-slate-950 text-[11px] font-black inline-flex items-center justify-center gap-1 transition-colors cursor-pointer whitespace-nowrap"
                title="رفع واستبدال المسارات كاملة من ملف إكسل"
              >
                <Upload className="w-3 h-3 shrink-0" />
                <span>رفع مسارات كاملة</span>
                <input
                  type="file"
                  accept=".xlsx, .xls"
                  onChange={onUploadRoutes}
                  className="hidden"
                />
              </label>
            </div>
          )}
        </div>

        {/* Concise Excel Format Note */}
        {isStrictAdmin && (
          <p className="text-[10.5px] font-medium text-slate-500 dark:text-slate-400 leading-snug">
            يدعم عمود <strong className="text-slate-800 dark:text-slate-200">«موقع المحل»</strong> الإحداثيات (
            <span className="font-mono" dir="ltr">34.615800, 43.678600</span>) أو روابط خرائط كوكل.
          </p>
        )}
      </div>

      {/* 2. Organized Compact Filters Console */}
      <div
        className={`p-2.5 sm:px-4 sm:py-2 border-b space-y-1.5 ${
          isDarkMode ? 'border-slate-800 bg-slate-900/60' : 'border-slate-200 bg-white'
        }`}
      >
        {/* Search Bar */}
        <div className="relative">
          <Search className="absolute right-2.5 top-2 w-3.5 h-3.5 text-slate-400 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="بحث شامل (الاسم، الكود، العنوان، الهاتف، المسار، المندوب)..."
            className={`w-full pr-8 pl-8 py-1.5 rounded-lg border text-xs font-bold outline-none focus:ring-2 focus:ring-emerald-500 transition-colors ${
              isDarkMode
                ? 'bg-slate-950 border-slate-700 text-white placeholder-slate-500'
                : 'bg-slate-50 border-slate-300 text-slate-900 placeholder-slate-400'
            }`}
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="absolute left-2 top-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 p-0.5 cursor-pointer"
              title="مسح البحث"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {/* Ordered Days Row */}
        <div className="space-y-1">
          <div className="flex items-center justify-between text-[10.5px] font-bold text-slate-500 dark:text-slate-400">
            <span className="inline-flex items-center gap-1">
              <Calendar className="w-3 h-3 text-teal-600 dark:text-teal-400" />
              <span>اليوم / المسار</span>
            </span>
            {routeFilterDay && (
              <button
                type="button"
                onClick={() => setRouteFilterDay('')}
                className="text-teal-700 dark:text-teal-400 hover:underline cursor-pointer"
              >
                عرض كل الأيام
              </button>
            )}
          </div>
          <div className="flex flex-wrap sm:grid sm:grid-cols-7 gap-1">
            {ORDERED_DAYS.map((day) => {
              const isSelected = routeFilterDay === day;
              const label = day || 'كل الأيام';
              const count = dayCounts[day] || 0;
              return (
                <button
                  key={day || 'all-days'}
                  type="button"
                  onClick={() => setRouteFilterDay(day)}
                  className={`min-h-[30px] px-2 sm:px-1.5 py-1 rounded-lg text-[11px] font-bold border transition-colors cursor-pointer flex items-center justify-center gap-1 whitespace-nowrap ${
                    isSelected
                      ? 'bg-teal-600 text-white border-teal-600 shadow-xs'
                      : isDarkMode
                      ? 'bg-slate-800/80 text-slate-200 border-slate-700 hover:bg-slate-800'
                      : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  <span>{label}</span>
                  <span
                    className={`font-mono text-[10px] tabular-nums ${
                      isSelected ? 'text-teal-100' : 'text-slate-400 dark:text-slate-400'
                    }`}
                  >
                    ({count})
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Customer Type + Location Status Segmented Controls */}
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-1.5 pt-1.5 border-t border-slate-200/70 dark:border-slate-800">
          {/* Customer Type */}
          <div className="flex items-center gap-1 flex-wrap">
            <span className="text-[10.5px] font-bold text-slate-500 dark:text-slate-400 inline-flex items-center gap-1 ml-0.5">
              <Users className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
              <span>النوع:</span>
            </span>
            <div
              className={`inline-flex items-center gap-0.5 p-0.5 rounded-lg border ${
                isDarkMode ? 'bg-slate-950 border-slate-800' : 'bg-slate-100 border-slate-200'
              }`}
            >
              {([
                { id: '', label: 'الكل', count: customerTypeCounts.all },
                { id: 'مفرد', label: 'مفرد', count: customerTypeCounts.mifrad },
                { id: 'جملة', label: 'جملة', count: customerTypeCounts.jumla },
              ] as const).map((opt) => {
                const active = routeFilterType === opt.id;
                return (
                  <button
                    key={opt.id || 'all-type'}
                    type="button"
                    onClick={() => setRouteFilterType(opt.id)}
                    className={`min-h-[26px] px-2 py-0.5 rounded-md text-[11px] font-bold transition-colors cursor-pointer inline-flex items-center gap-1 whitespace-nowrap ${
                      active
                        ? 'bg-emerald-600 text-white shadow-xs'
                        : isDarkMode
                        ? 'text-slate-300 hover:bg-slate-800'
                        : 'text-slate-700 hover:bg-white'
                    }`}
                  >
                    <span>{opt.label}</span>
                    <span className={`font-mono text-[10px] tabular-nums ${active ? 'text-emerald-100' : 'text-slate-400'}`}>
                      {opt.count}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Location Status + Duplicate Alert Filter */}
          <div className="flex items-center gap-1 flex-wrap">
            <span className="text-[10.5px] font-bold text-slate-500 dark:text-slate-400 inline-flex items-center gap-1 ml-0.5">
              <MapPin className="w-3 h-3 text-sky-600 dark:text-sky-400" />
              <span>الموقع:</span>
            </span>
            <div
              className={`inline-flex items-center gap-0.5 p-0.5 rounded-lg border ${
                isDarkMode ? 'bg-slate-950 border-slate-800' : 'bg-slate-100 border-slate-200'
              }`}
            >
              {[
                { id: 'all' as const, label: 'الكل', count: unifiedStats.total },
                { id: 'mapped' as const, label: 'محدد', count: unifiedStats.mapped },
                { id: 'unmapped' as const, label: 'بدون موقع', count: unifiedStats.unmapped },
              ].map((opt) => {
                const active = excelLocFilter === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setExcelLocFilter(opt.id)}
                    className={`min-h-[26px] px-2 py-0.5 rounded-md text-[11px] font-bold transition-colors cursor-pointer inline-flex items-center gap-1 whitespace-nowrap ${
                      active
                        ? 'bg-sky-600 text-white shadow-xs'
                        : isDarkMode
                        ? 'text-slate-300 hover:bg-slate-800'
                        : 'text-slate-700 hover:bg-white'
                    }`}
                  >
                    <span>{opt.label}</span>
                    <span className={`font-mono text-[10px] tabular-nums ${active ? 'text-sky-100' : 'text-slate-400'}`}>
                      {opt.count}
                    </span>
                  </button>
                );
              })}
            </div>

            {duplicateLocationsCount > 0 && (
              <button
                type="button"
                onClick={() => setShowDuplicateShopLocationsOnly((v) => !v)}
                className={`min-h-[28px] px-2 py-0.5 rounded-lg text-[10.5px] font-bold border inline-flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap ${
                  showDuplicateShopLocationsOnly
                    ? 'bg-amber-600 text-white border-amber-600 shadow-xs'
                    : isDarkMode
                    ? 'bg-amber-950/40 text-amber-300 border-amber-700/60 hover:bg-amber-900/50'
                    : 'bg-amber-50 text-amber-800 border-amber-300 hover:bg-amber-100'
                }`}
                title="عرض المحلات التي تشترك بنفس الإحداثيات لمراجعتها"
              >
                <AlertTriangle className="w-3 h-3 shrink-0" />
                <span>مكررة</span>
                <span className="font-mono tabular-nums">({duplicateLocationsCount})</span>
              </button>
            )}
          </div>
        </div>

        {/* Delegates Filter Strip */}
        <div className="space-y-1 pt-1.5 border-t border-slate-200/70 dark:border-slate-800">
          <div className="flex items-center gap-1 text-[10.5px] font-bold text-slate-500 dark:text-slate-400">
            <User className="w-3 h-3 text-blue-600 dark:text-blue-400" />
            <span>المندوب</span>
          </div>
          <div className="flex items-center gap-1 flex-wrap">
            <button
              type="button"
              onClick={() => setRouteFilterDelegate('')}
              className={`min-h-[28px] px-2 py-0.5 rounded-lg text-[11px] font-bold border transition-colors cursor-pointer whitespace-nowrap inline-flex items-center gap-1 ${
                !routeFilterDelegate
                  ? 'bg-blue-600 text-white border-blue-600 shadow-xs'
                  : isDarkMode
                  ? 'bg-slate-800/80 text-slate-300 border-slate-700 hover:bg-slate-800'
                  : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
              }`}
            >
              <span>الكل</span>
              <span className={`font-mono text-[10px] tabular-nums ${!routeFilterDelegate ? 'text-blue-100' : 'text-slate-400'}`}>
                ({delegateCounts[''] || 0})
              </span>
            </button>

            {allAvailableDelegates.map((d) => {
              const isSelected = routeFilterDelegate === d.value || routeFilterDelegate === d.key;
              const count = delegateCounts[d.value] ?? delegateCounts[d.key] ?? 0;
              return (
                <button
                  key={d.key}
                  type="button"
                  onClick={() => setRouteFilterDelegate(isSelected ? '' : d.value)}
                  className={`min-h-[28px] px-2 py-0.5 rounded-lg text-[11px] font-bold border transition-colors cursor-pointer whitespace-nowrap inline-flex items-center gap-1 ${
                    isSelected
                      ? 'bg-blue-600 text-white border-blue-600 shadow-xs'
                      : isDarkMode
                      ? 'bg-slate-800/80 text-slate-300 border-slate-700 hover:bg-slate-800'
                      : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  <span>{d.value}</span>
                  <span className={`font-mono text-[10px] tabular-nums ${isSelected ? 'text-blue-100' : 'text-slate-400'}`}>
                    ({count})
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* 3. Unified Table (Desktop) & Cards (Mobile) */}
      {!routesLoaded ? (
        <div className="p-4 space-y-2.5">
          {Array.from({ length: 5 }).map((_, i) => (
            <div
              key={`unified-skeleton-${i}`}
              className="animate-pulse h-14 rounded-xl bg-slate-100 dark:bg-slate-800/70"
            />
          ))}
        </div>
      ) : unifiedFilteredRoutes.length === 0 ? (
        <div className="text-center py-10 px-4 text-slate-500 dark:text-slate-400 font-bold text-xs space-y-2">
          <Search className="w-8 h-8 mx-auto text-slate-400" />
          <p>لا توجد بيانات زبائن مطابقة للتصفية الحالية.</p>
          {(searchQuery || routeFilterDay || routeFilterDelegate || routeFilterType || excelLocFilter !== 'all' || showDuplicateShopLocationsOnly) && (
            <button
              type="button"
              onClick={() => {
                setSearchQuery('');
                setRouteFilterDay('');
                setRouteFilterDelegate('');
                setRouteFilterType('');
                setExcelLocFilter('all');
                setShowDuplicateShopLocationsOnly(false);
              }}
              className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-bold cursor-pointer hover:bg-emerald-500"
            >
              إعادة ضبط جميع الفلاتر
            </button>
          )}
        </div>
      ) : (
        <>
          {/* Mobile Zero-Horizontal-Scroll Compact Unified Cards & Redesigned Action Dock */}
          <div className="md:hidden divide-y divide-slate-200 dark:divide-slate-800">
            {groupedUnifiedRoutesByDay.map(([day, dayRoutes]) => (
              <div key={`unified-mob-day-${day}`}>
                <div
                  className={`px-2.5 py-1 text-[11px] font-black flex items-center justify-between ${
                    isDarkMode
                      ? 'bg-slate-800/90 text-emerald-400'
                      : 'bg-slate-100 text-emerald-800'
                  }`}
                >
                  <span>مسار {day}</span>
                  <span className="font-mono text-[10.5px] tabular-nums">{dayRoutes.length} محل</span>
                </div>

                <div className="divide-y divide-slate-200 dark:divide-slate-800">
                  {dayRoutes.map((r, idx) => {
                    const cCode = String(r.customerCode ?? '').trim();
                    const summary = getCustomerSalesSummary(r);
                    const visitedBySale = Boolean(summary?.visitedToday);
                    const unsuccessfulToday = !visitedBySale && isRouteUnsuccessfulToday(r);
                    const totalWeightToday = summary?.totalWeightToday || 0;
                    const rowDebtStatus = getCustomerDebtBlockStatus(r.customerCode, r.customerName);
                    const phone = getCustomerPhone(r);
                    const { savedLoc, hasCoords, locString, duplicatePeers, isStandalone, pendingCapture } = resolveRowLocationMeta(r);
                    const isEditing = editingLocationRouteId === r.id;
                    const isConfirmingDelete = confirmDeleteLocationRouteId === r.id;

                    const rowTint = visitedBySale
                      ? isDarkMode
                        ? 'bg-emerald-950/25'
                        : 'bg-emerald-50/60'
                      : duplicatePeers.length > 0
                      ? isDarkMode
                        ? 'bg-amber-950/25'
                        : 'bg-amber-50/60'
                      : rowDebtStatus.hasDebt && !rowDebtStatus.isUnlocked
                      ? isDarkMode
                        ? 'bg-rose-950/25'
                        : 'bg-rose-50/60'
                      : unsuccessfulToday
                      ? isDarkMode
                        ? 'bg-amber-950/20'
                        : 'bg-amber-50/40'
                      : selectedRowId === r.id
                      ? isDarkMode
                        ? 'bg-slate-800/70'
                        : 'bg-slate-100'
                      : '';

                    return (
                      <div
                        key={`unified-mob-${r.id}`}
                        onClick={() => onRowClick(r)}
                        className={`px-2.5 py-1.5 space-y-1 transition-colors ${rowTint}`}
                      >
                        {/* Line 1: Code + Inline Statuses + Phone */}
                        <div className="flex items-center justify-between gap-1.5 text-[10.5px] leading-tight">
                          <div className="flex items-center gap-1 flex-wrap min-w-0">
                            <span className="font-mono font-bold text-slate-500 dark:text-slate-400 tabular-nums">
                              #{idx + 1} · {r.customerCode || '-'}
                            </span>
                            {visitedBySale && (
                              <span className="font-bold text-emerald-700 dark:text-emerald-400">
                                · فاتورة {totalWeightToday > 0 ? `(${totalWeightToday.toFixed(0)} كجم)` : '✓'}
                              </span>
                            )}
                            {rowDebtStatus.hasDebt && (
                              <span
                                className={`font-bold ${
                                  rowDebtStatus.isUnlocked
                                    ? 'text-amber-600 dark:text-amber-400'
                                    : 'text-rose-600 dark:text-rose-400'
                                }`}
                              >
                                · {rowDebtStatus.isUnlocked ? 'دين (مفتوح)' : 'ممنوع (دين)'}
                              </span>
                            )}
                            {unsuccessfulToday && (
                              <span className="font-bold text-amber-700 dark:text-amber-400">
                                · غير ناجحة
                              </span>
                            )}
                            {customerNotesCountMap.has(cCode) && (
                              <span className="font-bold text-blue-600 dark:text-blue-400">
                                · ملاحظة ({customerNotesCountMap.get(cCode)})
                              </span>
                            )}
                          </div>

                          {phone && (
                            <a
                              href={`tel:${phone}`}
                              onClick={(e) => e.stopPropagation()}
                              dir="ltr"
                              className="inline-flex items-center gap-0.5 font-mono text-[10.5px] font-bold text-emerald-700 dark:text-emerald-400 underline shrink-0"
                            >
                              <Phone className="w-2.5 h-2.5" />
                              <span>{phone}</span>
                            </a>
                          )}
                        </div>

                        {/* Line 2: Customer Name & Compact Address */}
                        <div className="leading-tight">
                          <div className="text-[12.5px] font-black text-slate-900 dark:text-white leading-tight">
                            {r.customerName}
                          </div>
                          {r.customerAddress && (
                            <div className="text-[10.5px] text-slate-500 dark:text-slate-400 leading-tight truncate">
                              {r.customerAddress}
                            </div>
                          )}
                        </div>

                        {/* Line 3: Delegate · Type · Path + GPS Coordinates */}
                        <div className="flex items-center justify-between gap-1.5 flex-wrap text-[10px] leading-tight">
                          <div className="flex items-center gap-1 flex-wrap text-slate-600 dark:text-slate-300 font-semibold">
                            <span>{r.delegateName || '-'}</span>
                            <span aria-hidden="true">·</span>
                            <span>{r.customerType || 'مفرد'}</span>
                            <span aria-hidden="true">·</span>
                            {isRouteOverrideActive(r) ? (
                              <span className="text-amber-700 dark:text-amber-300 font-bold inline-flex items-center gap-0.5">
                                <Clock className="w-2.5 h-2.5" />
                                <span>مؤقت: {r.tempAssignedDay}</span>
                                {isStrictAdmin && (
                                  <button
                                    type="button"
                                    onClick={(e) => onRevertRouteShift(r, e)}
                                    className="text-rose-600 dark:text-rose-400 underline mr-0.5 cursor-pointer"
                                  >
                                    إلغاء
                                  </button>
                                )}
                              </span>
                            ) : (
                              <span>{r.path || day}</span>
                            )}
                            {isRouteLocationExempt(r) && (
                              <span className="text-indigo-600 dark:text-indigo-400 font-bold">· مستثنى</span>
                            )}
                          </div>

                          <div className="flex items-center gap-1 min-w-0">
                            <MapPin
                              className={`w-3 h-3 shrink-0 ${
                                hasCoords ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-500'
                              }`}
                            />
                            {hasCoords && locString ? (
                              <span
                                dir="ltr"
                                className="font-mono text-[10px] font-bold text-emerald-700 dark:text-emerald-300 select-all"
                              >
                                {locString}
                              </span>
                            ) : (
                              <span className="text-[10px] font-bold text-rose-600 dark:text-rose-400">
                                غير محدد
                              </span>
                            )}
                            {typeof savedLoc?.accuracyMeters === 'number' && (
                              <span className="text-[9.5px] font-mono text-slate-400 tabular-nums">
                                (±{savedLoc.accuracyMeters}م)
                              </span>
                            )}
                          </div>
                        </div>

                        {duplicatePeers.length > 0 && (
                          <div className="text-[10px] font-bold text-amber-700 dark:text-amber-300 flex items-center gap-1 leading-tight">
                            <AlertTriangle className="w-2.5 h-2.5 shrink-0" />
                            <span className="truncate">نفس إحداثيات: {duplicatePeers[0].customerName}</span>
                          </div>
                        )}

                        {pendingCapture && renderPendingCaptureBox(pendingCapture)}

                        {/* Line 4: Redesigned Compact Mobile Action Dock */}
                        <div
                          onClick={(e) => e.stopPropagation()}
                          className={`pt-1 border-t ${
                            isDarkMode ? 'border-slate-800' : 'border-slate-200/80'
                          }`}
                        >
                          {isEditing ? (
                            <div className="flex items-center gap-1">
                              <input
                                type="text"
                                dir="ltr"
                                value={editingLocationInput}
                                onChange={(e) => onChangeInlineInput(e.target.value)}
                                placeholder="34.6158, 43.6786 أو رابط"
                                className={`flex-1 min-w-0 px-2 py-1 rounded-lg border text-[11px] font-mono ${
                                  isDarkMode
                                    ? 'bg-slate-800 border-emerald-500 text-white'
                                    : 'bg-white border-emerald-500 text-slate-900'
                                }`}
                              />
                              <button
                                type="button"
                                disabled={isSavingInlineLocation}
                                onClick={() => onSaveInlineLocation(r)}
                                className="h-7 px-2 rounded-lg bg-emerald-600 text-white text-[10.5px] font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                              >
                                <Save className="w-3 h-3" />
                                <span>حفظ</span>
                              </button>
                              <button
                                type="button"
                                onClick={onCancelInlineEdit}
                                className="h-7 px-2 rounded-lg bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200 text-[10.5px] font-bold cursor-pointer"
                              >
                                إلغاء
                              </button>
                            </div>
                          ) : isConfirmingDelete ? (
                            <div className="flex items-center justify-between gap-1.5 text-[11px]">
                              <span className="font-bold text-rose-600 dark:text-rose-400">
                                تأكيد حذف موقع المحل؟
                              </span>
                              <div className="flex items-center gap-1">
                                <button
                                  type="button"
                                  disabled={deletingLocationRouteId === r.id}
                                  onClick={() => onConfirmDeleteLocation(r, savedLoc)}
                                  className="h-7 px-2 rounded-lg bg-rose-600 text-white text-[10.5px] font-bold cursor-pointer inline-flex items-center gap-1"
                                >
                                  {deletingLocationRouteId === r.id ? (
                                    <Loader2 className="w-3 h-3 animate-spin" />
                                  ) : (
                                    <Trash2 className="w-3 h-3" />
                                  )}
                                  <span>تأكيد</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={onCancelDeleteLocation}
                                  className="h-7 px-2 rounded-lg bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200 text-[10.5px] font-bold cursor-pointer"
                                >
                                  إلغاء
                                </button>
                              </div>
                            </div>
                          ) : (
                            <div className="flex items-center gap-1 flex-wrap">
                              {!isStandalone && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onOrderClick(r);
                                  }}
                                  className="h-7 px-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[10.5px] font-bold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                                >
                                  <ShoppingBag className="w-3 h-3 shrink-0" />
                                  <span>فاتورة</span>
                                </button>
                              )}

                              {isStrictAdmin && !isStandalone && (
                                <>
                                  <button
                                    type="button"
                                    onClick={(e) => onOpenShiftModal(r, e)}
                                    className={`h-7 px-2 rounded-lg border text-[10.5px] font-bold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap ${
                                      isDarkMode
                                        ? 'bg-slate-800 border-slate-700 text-amber-300 hover:bg-slate-700'
                                        : 'bg-amber-50 border-amber-200 text-amber-800 hover:bg-amber-100'
                                    }`}
                                  >
                                    <Calendar className="w-3 h-3 shrink-0" />
                                    <span>تحويل</span>
                                  </button>

                                  <button
                                    type="button"
                                    disabled={togglingExemptRouteId === r.id}
                                    onClick={(e) => onToggleLocationExemption(r, e)}
                                    className={`h-7 px-2 rounded-lg border text-[10.5px] font-bold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap disabled:opacity-50 ${
                                      isStandaloneLocationExemptActive(r)
                                        ? 'bg-indigo-600 border-indigo-600 text-white'
                                        : isDarkMode
                                        ? 'bg-slate-800 border-slate-700 text-indigo-300 hover:bg-slate-700'
                                        : 'bg-indigo-50 border-indigo-200 text-indigo-700 hover:bg-indigo-100'
                                    }`}
                                  >
                                    {togglingExemptRouteId === r.id ? (
                                      <Loader2 className="w-3 h-3 animate-spin shrink-0" />
                                    ) : (
                                      <Unlock className="w-3 h-3 shrink-0" />
                                    )}
                                    <span>{isStandaloneLocationExemptActive(r) ? 'إلغاء الاستثناء' : 'استثناء'}</span>
                                  </button>
                                </>
                              )}

                              {hasCoords && locString && (
                                <button
                                  type="button"
                                  onClick={() => onCopyCoords(`uni_${r.id}`, locString)}
                                  className="h-7 px-2 rounded-lg bg-teal-600 hover:bg-teal-500 text-white text-[10.5px] font-bold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                                >
                                  {copiedCoordKey === `uni_${r.id}` ? (
                                    <Check className="w-3 h-3 shrink-0" />
                                  ) : (
                                    <Copy className="w-3 h-3 shrink-0" />
                                  )}
                                  <span>{copiedCoordKey === `uni_${r.id}` ? 'تم' : 'نسخ'}</span>
                                </button>
                              )}

                              {isStrictAdmin && !isStandalone && (
                                <button
                                  type="button"
                                  onClick={() => onStartInlineEdit(r.id, locString)}
                                  className={`h-7 px-2 rounded-lg border text-[10.5px] font-bold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap ${
                                    isDarkMode
                                      ? 'bg-slate-800 border-slate-700 text-slate-200 hover:bg-slate-700'
                                      : 'bg-slate-100 border-slate-300 text-slate-700 hover:bg-slate-200'
                                  }`}
                                >
                                  <Edit3 className="w-3 h-3 shrink-0" />
                                  <span>تعديل</span>
                                </button>
                              )}

                              {isAdminUser && (
                                <button
                                  type="button"
                                  onClick={() => onOpenLocationModal(r, savedLoc)}
                                  className={`h-7 px-2 rounded-lg border text-[10.5px] font-bold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap ${
                                    isDarkMode
                                      ? 'bg-slate-800 border-teal-700/60 text-teal-300 hover:bg-slate-700'
                                      : 'bg-teal-50 border-teal-200 text-teal-800 hover:bg-teal-100'
                                  }`}
                                >
                                  <MapPin className="w-3 h-3 shrink-0" />
                                  <span>خريطة</span>
                                </button>
                              )}

                              {isStrictAdmin && (hasCoords || r.repLocationSaved || savedLoc) && (
                                <button
                                  type="button"
                                  onClick={() => onRequestDeleteLocation(r.id)}
                                  className="h-7 px-2 rounded-lg border border-rose-300 dark:border-rose-800 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/50 text-[10.5px] font-bold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                                >
                                  <Trash2 className="w-3 h-3 shrink-0" />
                                  <span>حذف</span>
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>

          {/* Desktop / Laptop High-Density Unified Table View */}
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full table-auto text-[11px] text-right">
              <thead
                className={`sticky top-0 z-10 font-black border-b ${
                  isDarkMode
                    ? 'bg-slate-950 text-slate-300 border-slate-800'
                    : 'bg-slate-100 text-slate-700 border-slate-200'
                }`}
              >
                <tr>
                  <th className="px-2 py-1.5 whitespace-nowrap">الكود والزيارة</th>
                  <th className="px-2 py-1.5 min-w-[190px]">الزبون والهاتف والعنوان</th>
                  <th className="px-2 py-1.5 min-w-[170px]">المسار والمندوب والتحكم</th>
                  <th className="px-2 py-1.5 min-w-[260px]">موقع المحل (GPS) وأزرار المواقع</th>
                </tr>
              </thead>
              <tbody
                className={`divide-y ${
                  isDarkMode
                    ? 'divide-slate-800 bg-slate-900 text-slate-200'
                    : 'divide-slate-200 bg-white text-slate-800'
                }`}
              >
                {groupedUnifiedRoutesByDay.map(([day, dayRoutes]) => (
                  <React.Fragment key={`unified-desk-day-${day}`}>
                    <tr
                      className={
                        isDarkMode
                          ? 'bg-slate-800/80 text-emerald-400'
                          : 'bg-slate-50 text-emerald-800'
                      }
                    >
                      <td colSpan={4} className="px-2.5 py-1 font-black text-[11px] border-y border-slate-200 dark:border-slate-800">
                        <div className="flex items-center justify-between">
                          <span>مسار {day}</span>
                          <span className="font-mono text-[10.5px] tabular-nums">{dayRoutes.length} محل</span>
                        </div>
                      </td>
                    </tr>

                    {dayRoutes.map((r, idx) => {
                      const cCode = String(r.customerCode ?? '').trim();
                      const summary = getCustomerSalesSummary(r);
                      const visitedBySale = Boolean(summary?.visitedToday);
                      const unsuccessfulToday = !visitedBySale && isRouteUnsuccessfulToday(r);
                      const totalWeightToday = summary?.totalWeightToday || 0;
                      const rowDebtStatus = getCustomerDebtBlockStatus(r.customerCode, r.customerName);
                      const phone = getCustomerPhone(r);
                      const { savedLoc, hasCoords, locString, duplicatePeers, isStandalone, pendingCapture } = resolveRowLocationMeta(r);
                      const isEditing = editingLocationRouteId === r.id;
                      const isConfirmingDelete = confirmDeleteLocationRouteId === r.id;
                      const hasRowStatus =
                        visitedBySale ||
                        rowDebtStatus.hasDebt ||
                        unsuccessfulToday ||
                        customerNotesCountMap.has(cCode);

                      const rowBg = visitedBySale
                        ? isDarkMode
                          ? 'bg-emerald-950/30 hover:bg-emerald-950/45'
                          : 'bg-emerald-50/70 hover:bg-emerald-50'
                        : duplicatePeers.length > 0
                        ? isDarkMode
                          ? 'bg-amber-950/20 hover:bg-amber-950/35'
                          : 'bg-amber-50/60 hover:bg-amber-100/50'
                        : rowDebtStatus.hasDebt && !rowDebtStatus.isUnlocked
                        ? isDarkMode
                          ? 'bg-rose-950/25 hover:bg-rose-950/40'
                          : 'bg-rose-50/60 hover:bg-rose-100/50'
                        : unsuccessfulToday
                        ? isDarkMode
                          ? 'bg-amber-950/20 hover:bg-amber-950/30'
                          : 'bg-amber-50/40 hover:bg-amber-50/70'
                        : selectedRowId === r.id
                        ? isDarkMode
                          ? 'bg-slate-800/80'
                          : 'bg-slate-100'
                        : isDarkMode
                        ? 'hover:bg-slate-800/50'
                        : 'hover:bg-slate-50';

                      return (
                        <tr
                          key={`unified-desk-${r.id}`}
                          onClick={() => onRowClick(r)}
                          className={`align-middle transition-colors cursor-pointer ${rowBg}`}
                        >
                          {/* Column 1: Index, Code, Invoice & Status */}
                          <td className="px-2 py-1 whitespace-nowrap">
                            <div className="flex items-center gap-1.5 leading-tight">
                              <span className="font-mono text-[10px] text-slate-400 tabular-nums">
                                {idx + 1}.
                              </span>
                              <span className="font-mono font-bold text-slate-900 dark:text-white tabular-nums">
                                {r.customerCode || '-'}
                              </span>
                              {!isStandalone && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onOrderClick(r);
                                  }}
                                  className="px-1.5 py-0.5 rounded-md bg-emerald-600 hover:bg-emerald-500 text-white text-[10px] font-bold inline-flex items-center gap-1 cursor-pointer transition-colors whitespace-nowrap"
                                  title="إنشاء فاتورة / تسجيل ملاحظة"
                                >
                                  <ShoppingBag className="w-2.5 h-2.5 shrink-0" />
                                  <span>فاتورة</span>
                                </button>
                              )}
                            </div>

                            {hasRowStatus && (
                              <div className="mt-0.5 flex items-center gap-x-1.5 gap-y-0.5 flex-wrap text-[10px] font-bold leading-tight">
                                {visitedBySale && (
                                  <span className="text-emerald-700 dark:text-emerald-400">
                                    فاتورة اليوم {totalWeightToday > 0 ? `(${totalWeightToday.toFixed(0)} كجم)` : '✓'}
                                  </span>
                                )}
                                {rowDebtStatus.hasDebt && (
                                  <span
                                    className={
                                      rowDebtStatus.isUnlocked
                                        ? 'text-amber-600 dark:text-amber-400'
                                        : 'text-rose-600 dark:text-rose-400'
                                    }
                                  >
                                    {rowDebtStatus.isUnlocked ? 'دين (مفتوح)' : 'ممنوع (دين)'}
                                  </span>
                                )}
                                {unsuccessfulToday && (
                                  <span className="text-amber-700 dark:text-amber-400 inline-flex items-center gap-0.5">
                                    <AlertTriangle className="w-2.5 h-2.5 shrink-0" />
                                    <span>غير ناجحة</span>
                                  </span>
                                )}
                                {customerNotesCountMap.has(cCode) && (
                                  <span className="text-blue-600 dark:text-blue-400 inline-flex items-center gap-0.5">
                                    <FileText className="w-2.5 h-2.5 shrink-0" />
                                    <span>ملاحظة ({customerNotesCountMap.get(cCode)})</span>
                                  </span>
                                )}
                              </div>
                            )}
                          </td>

                          {/* Column 2: Customer Name, Phone & Address */}
                          <td className="px-2 py-1 max-w-[290px] xl:max-w-[340px]">
                            <div className="flex items-center gap-1.5 flex-wrap leading-tight">
                              <span className="font-black text-slate-900 dark:text-white leading-tight">
                                {r.customerName}
                              </span>
                              {phone && (
                                <a
                                  href={`tel:${phone}`}
                                  onClick={(e) => e.stopPropagation()}
                                  dir="ltr"
                                  className="inline-flex items-center gap-0.5 font-mono text-[10.5px] font-bold text-emerald-700 dark:text-emerald-400 hover:underline shrink-0"
                                  title="اضغط للاتصال المباشر"
                                >
                                  <Phone className="w-2.5 h-2.5 shrink-0" />
                                  <span>{phone}</span>
                                </a>
                              )}
                            </div>
                            {r.customerAddress && (
                              <p
                                title={r.customerAddress}
                                className="mt-0.5 text-[10.5px] text-slate-500 dark:text-slate-400 leading-tight truncate"
                              >
                                {r.customerAddress}
                              </p>
                            )}
                          </td>

                          {/* Column 3: Path, Type, Delegate & Admin Controls */}
                          <td className="px-2 py-1" onClick={(e) => e.stopPropagation()}>
                            <div className="flex items-center justify-between gap-1.5 flex-wrap leading-tight">
                              <div className="flex items-center gap-1 text-[10.5px] font-bold whitespace-nowrap">
                                <span className="text-slate-900 dark:text-slate-100">
                                  {r.delegateName || '-'}
                                </span>
                                <span className="text-slate-400" aria-hidden="true">·</span>
                                <span className="text-slate-600 dark:text-slate-300">
                                  {r.customerType || 'مفرد'}
                                </span>
                                <span className="text-slate-400" aria-hidden="true">·</span>
                                {isRouteOverrideActive(r) ? (
                                  <span className="text-amber-700 dark:text-amber-300 inline-flex items-center gap-0.5">
                                    <Clock className="w-2.5 h-2.5 shrink-0" />
                                    <span>مؤقت: {r.tempAssignedDay}</span>
                                  </span>
                                ) : (
                                  <span className="text-slate-700 dark:text-slate-200">{r.path || day}</span>
                                )}
                              </div>

                              {/* Admin Route Controls (Always visible for Admin) */}
                              {isStrictAdmin && !isStandalone && (
                                <div className="flex items-center gap-1 shrink-0">
                                  <button
                                    type="button"
                                    onClick={(e) => onOpenShiftModal(r, e)}
                                    className={`px-1.5 py-0.5 rounded-md border text-[10px] font-bold inline-flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap ${
                                      isDarkMode
                                        ? 'bg-slate-800 border-slate-700 text-amber-300 hover:bg-slate-700'
                                        : 'bg-amber-50 border-amber-200 text-amber-800 hover:bg-amber-100'
                                    }`}
                                    title="تحويل مسار هذا المحل مؤقتاً ليوم آخر حتى 9:00 مساءً"
                                  >
                                    <Calendar className="w-2.5 h-2.5 shrink-0" />
                                    <span>تحويل مسار</span>
                                  </button>

                                  <button
                                    type="button"
                                    disabled={togglingExemptRouteId === r.id}
                                    onClick={(e) => onToggleLocationExemption(r, e)}
                                    className={`px-1.5 py-0.5 rounded-md border text-[10px] font-bold inline-flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50 ${
                                      isStandaloneLocationExemptActive(r)
                                        ? 'bg-indigo-600 border-indigo-600 text-white hover:bg-indigo-500'
                                        : isDarkMode
                                        ? 'bg-slate-800 border-slate-700 text-indigo-300 hover:bg-slate-700'
                                        : 'bg-indigo-50 border-indigo-200 text-indigo-700 hover:bg-indigo-100'
                                    }`}
                                    title={
                                      isStandaloneLocationExemptActive(r)
                                        ? 'إلغاء استثناء الموقع والمسافة لهذا المحل'
                                        : 'استثناء المحل من شرط الموقع والمسافة حتى 9:00 مساءً'
                                    }
                                  >
                                    {togglingExemptRouteId === r.id ? (
                                      <Loader2 className="w-2.5 h-2.5 animate-spin shrink-0" />
                                    ) : (
                                      <Unlock className="w-2.5 h-2.5 shrink-0" />
                                    )}
                                    <span>{isStandaloneLocationExemptActive(r) ? 'إلغاء الاستثناء' : 'استثناء موقع'}</span>
                                  </button>
                                </div>
                              )}
                            </div>

                            {(isRouteOverrideActive(r) || isStandaloneLocationExemptActive(r)) && (
                              <div className="mt-0.5 flex items-center gap-2 flex-wrap text-[10px] font-bold leading-tight">
                                {isRouteOverrideActive(r) && (
                                  <span className="text-slate-500 dark:text-slate-400 inline-flex items-center gap-1">
                                    <span>الأصلي: {r.originalPath || r.path}</span>
                                    {isStrictAdmin && (
                                      <button
                                        type="button"
                                        onClick={(e) => onRevertRouteShift(r, e)}
                                        className="text-rose-600 dark:text-rose-400 hover:underline font-black cursor-pointer"
                                      >
                                        إلغاء التحويل
                                      </button>
                                    )}
                                  </span>
                                )}
                                {isStandaloneLocationExemptActive(r) && (
                                  <span className="text-indigo-600 dark:text-indigo-400">
                                    مستثنى موقع حتى 9 م
                                  </span>
                                )}
                              </div>
                            )}
                          </td>

                          {/* Column 4: Shop Location (GPS) & Actions */}
                          <td className="px-2 py-1" onClick={(e) => e.stopPropagation()}>
                            {isEditing ? (
                              <div className="flex items-center gap-1">
                                <input
                                  type="text"
                                  dir="ltr"
                                  value={editingLocationInput}
                                  onChange={(e) => onChangeInlineInput(e.target.value)}
                                  placeholder="إحداثيات أو رابط خرائط"
                                  className={`w-40 px-2 py-1 rounded-md border text-[11px] font-mono ${
                                    isDarkMode
                                      ? 'bg-slate-800 border-emerald-500 text-white'
                                      : 'bg-white border-emerald-500 text-slate-900'
                                  }`}
                                />
                                <button
                                  type="button"
                                  disabled={isSavingInlineLocation}
                                  onClick={() => onSaveInlineLocation(r)}
                                  className="px-2 py-1 rounded-md bg-emerald-600 hover:bg-emerald-500 text-white text-[10px] font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                                >
                                  <Save className="w-3 h-3" />
                                  <span>حفظ</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={onCancelInlineEdit}
                                  className="px-2 py-1 rounded-md bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200 text-[10px] font-bold cursor-pointer"
                                >
                                  إلغاء
                                </button>
                              </div>
                            ) : isConfirmingDelete ? (
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="text-[10.5px] font-bold text-rose-600 dark:text-rose-400">
                                  حذف موقع المحل؟
                                </span>
                                <button
                                  type="button"
                                  disabled={deletingLocationRouteId === r.id}
                                  onClick={() => onConfirmDeleteLocation(r, savedLoc)}
                                  className="px-2 py-0.5 rounded-md bg-rose-600 hover:bg-rose-500 text-white text-[10px] font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                                >
                                  {deletingLocationRouteId === r.id ? (
                                    <Loader2 className="w-3 h-3 animate-spin" />
                                  ) : (
                                    <Trash2 className="w-3 h-3" />
                                  )}
                                  <span>تأكيد</span>
                                </button>
                                <button
                                  type="button"
                                  disabled={deletingLocationRouteId === r.id}
                                  onClick={onCancelDeleteLocation}
                                  className="px-2 py-0.5 rounded-md bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200 text-[10px] font-bold cursor-pointer"
                                >
                                  إلغاء
                                </button>
                              </div>
                            ) : (
                              <div>
                                <div className="flex items-center justify-between gap-1.5 flex-nowrap">
                                  <div className="flex items-center gap-1 min-w-0">
                                    <MapPin
                                      className={`w-3 h-3 shrink-0 ${
                                        hasCoords ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-500'
                                      }`}
                                    />
                                    {hasCoords && locString ? (
                                      <span
                                        dir="ltr"
                                        className="font-mono text-[10.5px] font-bold text-emerald-700 dark:text-emerald-300 select-all whitespace-nowrap"
                                      >
                                        {locString}
                                      </span>
                                    ) : (
                                      <span className="text-[10.5px] font-bold text-rose-600 dark:text-rose-400 whitespace-nowrap">
                                        غير محدد
                                      </span>
                                    )}
                                  </div>

                                  {/* Location Action Buttons (Always visible for Admin) */}
                                  <div className="flex items-center gap-1 shrink-0">
                                    {hasCoords && locString && (
                                      <button
                                        type="button"
                                        onClick={() => onCopyCoords(`uni_${r.id}`, locString)}
                                        className="px-1.5 py-0.5 rounded-md bg-teal-600 hover:bg-teal-500 text-white text-[10px] font-bold inline-flex items-center gap-0.5 cursor-pointer transition-colors whitespace-nowrap"
                                        title="نسخ إحداثيات موقع المحل"
                                      >
                                        {copiedCoordKey === `uni_${r.id}` ? (
                                          <Check className="w-2.5 h-2.5 shrink-0" />
                                        ) : (
                                          <Copy className="w-2.5 h-2.5 shrink-0" />
                                        )}
                                        <span>{copiedCoordKey === `uni_${r.id}` ? 'تم' : 'نسخ'}</span>
                                      </button>
                                    )}

                                    {isStrictAdmin && !isStandalone && (
                                      <button
                                        type="button"
                                        onClick={() => onStartInlineEdit(r.id, locString)}
                                        className={`px-1.5 py-0.5 rounded-md border text-[10px] font-bold inline-flex items-center gap-0.5 cursor-pointer transition-colors whitespace-nowrap ${
                                          isDarkMode
                                            ? 'bg-slate-800 border-slate-700 text-slate-200 hover:bg-slate-700'
                                            : 'bg-slate-100 border-slate-300 text-slate-700 hover:bg-slate-200'
                                        }`}
                                        title="إضافة أو تعديل الإحداثيات يدوياً أو برابط خرائط"
                                      >
                                        <Edit3 className="w-2.5 h-2.5 shrink-0" />
                                        <span>تعديل</span>
                                      </button>
                                    )}

                                    {isAdminUser && (
                                      <button
                                        type="button"
                                        onClick={() => onOpenLocationModal(r, savedLoc)}
                                        className={`px-1.5 py-0.5 rounded-md border text-[10px] font-bold inline-flex items-center gap-0.5 cursor-pointer transition-colors whitespace-nowrap ${
                                          isDarkMode
                                            ? 'bg-slate-800 border-teal-700/60 text-teal-300 hover:bg-slate-700'
                                            : 'bg-teal-50 border-teal-200 text-teal-800 hover:bg-teal-100'
                                        }`}
                                        title="تحديد أو تعديل موقع المحل عبر الخريطة والنافذة"
                                      >
                                        <MapPin className="w-2.5 h-2.5 shrink-0" />
                                        <span>خريطة</span>
                                      </button>
                                    )}

                                    {isStrictAdmin && (hasCoords || r.repLocationSaved || savedLoc) && (
                                      <button
                                        type="button"
                                        onClick={() => onRequestDeleteLocation(r.id)}
                                        className="px-1.5 py-0.5 rounded-md border border-rose-300 dark:border-rose-800 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/50 text-[10px] font-bold inline-flex items-center gap-0.5 cursor-pointer transition-colors whitespace-nowrap"
                                        title="حذف موقع المحل لإتاحة إضافته للمندوب من جديد"
                                      >
                                        <Trash2 className="w-2.5 h-2.5 shrink-0" />
                                        <span>حذف</span>
                                      </button>
                                    )}
                                  </div>
                                </div>

                                {/* Saved Metadata & Duplicate Coordinates Warning */}
                                {(savedLoc || duplicatePeers.length > 0) && (
                                  <div className="mt-0.5 flex items-center gap-x-2 gap-y-0.5 flex-wrap text-[10px] leading-tight">
                                    {savedLoc && (
                                      <span className="text-slate-500 dark:text-slate-400 inline-flex items-center gap-1 flex-wrap">
                                        {savedLoc.savedBy && <span>حُفظ: {savedLoc.savedBy}</span>}
                                        {typeof savedLoc.accuracyMeters === 'number' && (
                                          <span className="font-mono tabular-nums">(±{savedLoc.accuracyMeters}م)</span>
                                        )}
                                        {(savedLoc.savedAt || savedLoc.timestamp || savedLoc.dateString) && (
                                          <span dir="ltr" className="font-mono tabular-nums">
                                            · {formatEnglishDateTime(savedLoc.savedAt || savedLoc.timestamp, savedLoc.dateString)}
                                          </span>
                                        )}
                                      </span>
                                    )}
                                    {duplicatePeers.length > 0 && (
                                      <span className="text-amber-700 dark:text-amber-300 font-bold inline-flex items-center gap-0.5">
                                        <AlertTriangle className="w-2.5 h-2.5 shrink-0" />
                                        <span>
                                          مكرر: {duplicatePeers.map((p) => p.customerName).slice(0, 2).join('، ')}
                                        </span>
                                      </span>
                                    )}
                                  </div>
                                )}

                                {pendingCapture && renderPendingCaptureBox(pendingCapture)}
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </React.Fragment>
                ))}
              </tbody>
            </table>
          </div>

          {/* Pagination Footer */}
          {!searchQuery.trim() && displayLimit < unifiedFilteredRoutes.length && (
            <div
              className={`p-3 border-t flex items-center justify-center gap-2 flex-wrap ${
                isDarkMode ? 'border-slate-800 bg-slate-900' : 'border-slate-200 bg-slate-50/70'
              }`}
            >
              <button
                type="button"
                onClick={onLoadMore}
                className="min-h-[38px] px-4 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition-colors cursor-pointer"
              >
                عرض المزيد (+30) · متبقي {unifiedFilteredRoutes.length - displayLimit}
              </button>
              <button
                type="button"
                onClick={onShowAll}
                className={`min-h-[38px] px-4 py-1.5 rounded-xl border text-xs font-bold transition-colors cursor-pointer ${
                  isDarkMode
                    ? 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-200'
                    : 'bg-white hover:bg-slate-100 border-slate-300 text-slate-700'
                }`}
              >
                عرض الكل ({unifiedFilteredRoutes.length})
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
};
