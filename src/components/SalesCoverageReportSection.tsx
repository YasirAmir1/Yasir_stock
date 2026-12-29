import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  Calendar,
  Target,
  TrendingUp,
  Percent,
  ShieldCheck,
  LayoutGrid,
  Table as TableIcon,
  Clock,
  CheckCircle2,
  SlidersHorizontal,
  ChevronRight,
  ArrowRight,
  Loader2,
  Archive,
  ArchiveX,
  RefreshCw,
  FileSpreadsheet,
} from 'lucide-react';
import * as XLSX from 'xlsx';
import { db } from '../lib/firebase';
import {
  collection,
  query,
  where,
  orderBy,
  startAfter,
  limit,
  getDocs,
  type DocumentData,
  type Query,
  type QueryDocumentSnapshot,
  type QuerySnapshot,
} from 'firebase/firestore';
import { logFirestoreErrorGracefully, isGlobalQuotaExceeded, isOfflineOrNetworkError, isQuotaExceededError, withTimeout } from '../lib/firestoreUtils';
import { formatWithCommas } from '../utils/numberUtils';

interface SalesCoverageReportSectionProps {
  delegateNamesList: string[];
  salesPool?: any[];
  allSalesEntries?: any[];
  salesEntries?: any[];
  productsList?: any[];
  getDelegateTableData: (delName: string) => any;
  matchSalesEntryToReport11Category?: (entry: any) => string | null;
  isAdmin: boolean;
  isDataEntry: boolean;
  currentUser: any;
  isSpecificDelegateView: boolean;
  activeDelegate: string;
  isDarkMode: boolean;
  isDelegateCompleted: (name: string) => boolean;
  workingDaysInMonth: number;
  todayDateString: string;
}

const normalizeStr = (val?: string | null): string =>
  String(val || '')
    .trim()
    .toLowerCase()
    .replace(/[\u200B-\u200F\uFEFF]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/[يى]/g, 'ي')
    .replace(/[\u064B-\u065F\u0670ـ]/g, '')
    .replace(/\s+/g, ' ');

const normalizeDateStr = (dateVal: any): string => {
  if (!dateVal) return '';
  const str = String(dateVal).trim().split('T')[0];
  const parts = str.split(/[-/]/);
  if (parts.length === 3) {
    const y = parts[0];
    const m = parts[1].padStart(2, '0');
    const d = parts[2].padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  return str;
};

const ARABIC_WEEKDAYS = ['الأحد', 'الإثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];

const ARCHIVE_PAGE_SIZE = 300;
const ARCHIVE_MAX_PAGES = 100;
const ARCHIVE_PAGE_TIMEOUT_MS = 25000;
const ARCHIVE_MAX_RETRIES = 2;
const ARCHIVE_CACHE_TTL_MS = 5 * 60 * 1000;
const monthArchiveCache = new Map<string, { entries: any[]; fetchedAt: number }>();

export const SalesCoverageReportSection: React.FC<SalesCoverageReportSectionProps> = React.memo(({
  delegateNamesList,
  salesPool = [],
  allSalesEntries = [],
  salesEntries = [],
  productsList = [],
  getDelegateTableData,
  matchSalesEntryToReport11Category,
  isAdmin,
  isDataEntry,
  currentUser,
  isSpecificDelegateView,
  activeDelegate,
  isDarkMode,
  isDelegateCompleted,
  workingDaysInMonth = 26,
  todayDateString,
}) => {
  // Period filter: default to 'all_month' to show all past days (including 1-12) up to today
  const [periodFilter, setPeriodFilter] = useState<'all_month' | 'days_1_to_12' | 'current_week' | 'last_7_days'>('all_month');
  // View mode: 'table' or 'cards' (cards view is ideal for mobile with zero horizontal scroll)
  const [viewMode, setViewMode] = useState<'table' | 'cards'>('table');

  // Toggle to enable/disable loading and merging archived invoices from Firestore 'sales_entries_archive'
  // Always defaults to OFF (false) unless explicitly turned ON by the user
  const [includeArchive, setIncludeArchive] = useState<boolean>(false);

  // Ensure any previously saved archive preference is cleared so default is always OFF
  useEffect(() => {
    try {
      localStorage.removeItem('sales_coverage_archive_enabled');
    } catch {}
  }, []);

  // State for archived invoices loaded from Firestore 'sales_entries_archive'
  const [archivedEntries, setArchivedEntries] = useState<any[]>([]);
  const [isArchiveLoading, setIsArchiveLoading] = useState<boolean>(false);
  const [isArchiveFinished, setIsArchiveFinished] = useState<boolean>(false);
  const [archiveError, setArchiveError] = useState<string | null>(null);
  const [archiveRefreshNonce, setArchiveRefreshNonce] = useState<number>(0);

  const handleToggleArchive = () => {
    setIncludeArchive((prev) => {
      const next = !prev;
      if (!next) {
        setArchivedEntries([]);
        setIsArchiveLoading(false);
        setIsArchiveFinished(false);
        setArchiveError(null);
      }
      return next;
    });
  };

  const tableContainerRef = useRef<HTMLDivElement>(null);

  // Access control:
  // "واعرضه فقط للادمن ومدخل البيانات ولكل مندوب اعرض له جدوله"
  const isPermittedViewer = Boolean(isAdmin || isDataEntry || currentUser?.role === 'delegate' || currentUser?.delegateName || currentUser?.name);

  // Effective today string (Baghdad time fallback if not provided)
  const effectiveToday = useMemo(() => {
    if (todayDateString && todayDateString.length === 10) return todayDateString;
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Baghdad' }).format(new Date());
  }, [todayDateString]);

  const currentMonth = effectiveToday.substring(0, 7); // e.g. "2026-12"

  // Scope archive query to the single delegate when viewed by a regular delegate (matches composite index delegateName + dateString)
  const scopedDelegateName = useMemo(() => {
    if (isAdmin || isDataEntry) return '';
    const myName = (currentUser?.name || currentUser?.delegateName || '').trim();
    if (!myName) return '';
    const matched = delegateNamesList.find(d => normalizeStr(d) === normalizeStr(myName));
    return matched || myName;
  }, [isAdmin, isDataEntry, currentUser, delegateNamesList]);

  const archiveCacheKey = `${currentMonth}::${scopedDelegateName || 'ALL'}`;

  // Cursor-paginated fetcher for archived invoices in `sales_entries_archive` across the entire current month.
  // Uses smaller pages (300 docs, adaptive halving on timeout) to stay well within long-polling limits.
  useEffect(() => {
    if (!isPermittedViewer || !includeArchive) {
      setIsArchiveLoading(false);
      setIsArchiveFinished(false);
      setArchiveError(null);
      return;
    }

    let isCancelled = false;
    const monthStart = `${currentMonth}-01`;
    const monthEnd = `${currentMonth}-31`;
    const forceRefresh = archiveRefreshNonce > 0;

    if (!forceRefresh) {
      const cached = monthArchiveCache.get(archiveCacheKey);
      if (cached && Date.now() - cached.fetchedAt < ARCHIVE_CACHE_TTL_MS) {
        setArchivedEntries(cached.entries);
        setArchiveError(null);
        setIsArchiveLoading(false);
        setIsArchiveFinished(true);
        return;
      }
    }

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      const cached = monthArchiveCache.get(archiveCacheKey);
      if (cached) setArchivedEntries(cached.entries);
      setArchiveError('لا يوجد اتصال بالإنترنت — يتم عرض البيانات المحفوظة');
      setIsArchiveLoading(false);
      setIsArchiveFinished(false);
      return;
    }

    if (isGlobalQuotaExceeded()) {
      const cached = monthArchiveCache.get(archiveCacheKey);
      if (cached) setArchivedEntries(cached.entries);
      setArchiveError(null);
      setIsArchiveLoading(false);
      setIsArchiveFinished(false);
      return;
    }

    setIsArchiveLoading(true);
    setIsArchiveFinished(false);
    setArchiveError(null);

    const buildArchivePageQuery = (
      colRef: ReturnType<typeof collection>,
      cursor: QueryDocumentSnapshot<DocumentData> | null,
      pageSize: number
    ): Query<DocumentData> => {
      if (scopedDelegateName) {
        return cursor
          ? query(
              colRef,
              where('delegateName', '==', scopedDelegateName),
              where('dateString', '>=', monthStart),
              where('dateString', '<=', monthEnd),
              orderBy('dateString', 'asc'),
              startAfter(cursor),
              limit(pageSize)
            )
          : query(
              colRef,
              where('delegateName', '==', scopedDelegateName),
              where('dateString', '>=', monthStart),
              where('dateString', '<=', monthEnd),
              orderBy('dateString', 'asc'),
              limit(pageSize)
            );
      }
      return cursor
        ? query(
            colRef,
            where('dateString', '>=', monthStart),
            where('dateString', '<=', monthEnd),
            orderBy('dateString', 'desc'),
            startAfter(cursor),
            limit(pageSize)
          )
        : query(
            colRef,
            where('dateString', '>=', monthStart),
            where('dateString', '<=', monthEnd),
            orderBy('dateString', 'desc'),
            limit(pageSize)
          );
    };

    const fetchPageWithRetry = async (
      colRef: ReturnType<typeof collection>,
      cursor: QueryDocumentSnapshot<DocumentData> | null,
      initialSize: number
    ): Promise<{ snap: QuerySnapshot<DocumentData>; usedSize: number }> => {
      let currentSize = initialSize;
      for (let attempt = 0; attempt <= ARCHIVE_MAX_RETRIES; attempt++) {
        try {
          const qPage = buildArchivePageQuery(colRef, cursor, currentSize);
          const snap: QuerySnapshot<DocumentData> = await withTimeout(
            getDocs(qPage),
            ARCHIVE_PAGE_TIMEOUT_MS,
            'sales_entries_archive_coverage_page'
          );
          return { snap, usedSize: currentSize };
        } catch (err: any) {
          const isTimeout =
            err?.code === 'deadline-exceeded' ||
            String(err?.message || '').toLowerCase().includes('timed out');
          const isRetryable = isTimeout || isOfflineOrNetworkError(err);

          if (!isRetryable || isQuotaExceededError(err) || attempt === ARCHIVE_MAX_RETRIES || isCancelled) {
            throw err;
          }

          // Reduce page size on timeout so slower long-polling connections succeed cleanly
          if (isTimeout) {
            currentSize = Math.max(75, Math.floor(currentSize / 2));
          }
          await new Promise(resolve => setTimeout(resolve, 400 * (attempt + 1)));
        }
      }
      throw new Error('sales_entries_archive_coverage_page retries exhausted');
    };

    const fetchAllMonthArchivePages = async () => {
      const colRef = collection(db, 'sales_entries_archive');
      const accumulatedMap = new Map<string, any>();
      let cursor: QueryDocumentSnapshot<DocumentData> | null = null;
      let pageCount = 0;
      let currentPageSize = ARCHIVE_PAGE_SIZE;
      let completedCleanly = false;

      try {
        while (!isCancelled && pageCount < ARCHIVE_MAX_PAGES) {
          pageCount += 1;
          const { snap, usedSize } = await fetchPageWithRetry(colRef, cursor, currentPageSize);
          if (isCancelled) return;
          currentPageSize = usedSize;

          if (snap.empty) {
            completedCleanly = true;
            break;
          }

          snap.forEach((d: QueryDocumentSnapshot<DocumentData>) => {
            const raw = d.data();
            if (!raw) return;
            const entryId = raw?.id || d.id;
            const dStr = normalizeDateStr(raw?.dateString || raw?.date || (raw?.timestamp ? String(raw.timestamp).split('T')[0] : ''));
            // Project only required fields to reduce memory and avoid holding unused invoice blobs
            accumulatedMap.set(entryId, {
              id: entryId,
              dateString: dStr,
              delegateName: raw?.delegateName,
              delegateCode: raw?.delegateCode,
              repName: raw?.repName,
              delegate: raw?.delegate,
              productName: raw?.productName,
              quantity: raw?.quantity,
              qty: raw?.qty,
              pieceWeight: raw?.pieceWeight,
              pieceWeightKg: raw?.pieceWeightKg,
              totalWeight: raw?.totalWeight,
              totalWeightKg: raw?.totalWeightKg,
              weight: raw?.weight,
              weightKg: raw?.weightKg,
              timestamp: raw?.timestamp,
              status: raw?.status,
            });
          });

          // Update progressively after each page so days appear as they stream in
          const currentList = Array.from(accumulatedMap.values());
          setArchivedEntries(currentList);

          if (snap.docs.length < usedSize) {
            completedCleanly = true;
            break;
          }
          cursor = snap.docs[snap.docs.length - 1];
        }

        if (!isCancelled) {
          const finalList = Array.from(accumulatedMap.values());
          const finishedCleanly = completedCleanly || pageCount >= ARCHIVE_MAX_PAGES;
          if (finishedCleanly) {
            monthArchiveCache.set(archiveCacheKey, { entries: finalList, fetchedAt: Date.now() });
          }
          setArchivedEntries(finalList);
          setArchiveError(null);
          setIsArchiveFinished(finishedCleanly);
        }
      } catch (err: any) {
        if (!isCancelled) {
          const isTimeout =
            err?.code === 'deadline-exceeded' ||
            String(err?.message || '').toLowerCase().includes('timed out');
          if (isTimeout) {
            console.warn('[Firestore Timeout] sales_entries_archive_coverage timed out after retries; showing loaded entries.');
            setArchiveError('اتصال بطيء — اضغط لإكمال التحميل');
          } else {
            logFirestoreErrorGracefully(err, 'sales_entries_archive_coverage');
            setArchiveError(isQuotaExceededError(err) ? 'تم بلوغ حد القراءة اليومي' : 'تعذر اكتمال التحميل — إعادة المحاولة');
          }
          if (accumulatedMap.size > 0) {
            const partialList = Array.from(accumulatedMap.values());
            setArchivedEntries(partialList);
          }
          setIsArchiveFinished(false);
        }
      } finally {
        if (!isCancelled) {
          setIsArchiveLoading(false);
        }
      }
    };

    fetchAllMonthArchivePages();

    return () => {
      isCancelled = true;
    };
  }, [currentMonth, scopedDelegateName, archiveCacheKey, isPermittedViewer, includeArchive, archiveRefreshNonce]);

  // 1. Determine which delegates to display:
  // Admin & DataEntry see all delegates (or filtered by activeDelegate if in specific delegate view).
  // Regular representative sees only their own table.
  const targetDelegates = useMemo(() => {
    if (isAdmin || isDataEntry) {
      if (isSpecificDelegateView && activeDelegate && activeDelegate !== 'الكل' && activeDelegate !== '__SUPERVISOR__') {
        const matched = delegateNamesList.find(d => normalizeStr(d) === normalizeStr(activeDelegate));
        return matched ? [matched] : [activeDelegate];
      }
      return delegateNamesList;
    }
    const myName = currentUser?.name || currentUser?.delegateName || '';
    const matched = delegateNamesList.find(d => normalizeStr(d) === normalizeStr(myName));
    return matched ? [matched] : [myName || 'مندوب'];
  }, [isAdmin, isDataEntry, isSpecificDelegateView, activeDelegate, delegateNamesList, currentUser]);

  // 2. Compute all valid month dates up to today, strictly excluding Fridays
  // "واعرض المبيعات يوميا عدا يوم الجمعة اخفيه من الجدول"
  const allMonthDaysList = useMemo(() => {
    try {
      const [yStr, mStr, dStr] = effectiveToday.split('-');
      const year = parseInt(yStr, 10);
      const month = parseInt(mStr, 10) - 1; // 0-indexed
      const todayDay = parseInt(dStr, 10);

      const list: { dateStr: string; label: string; shortLabel: string; dayName: string; dayNum: number }[] = [];
      for (let day = 1; day <= todayDay; day++) {
        const d = new Date(year, month, day);
        // Exclude Friday (day 5)
        if (d.getDay() !== 5) {
          const yyyy = d.getFullYear();
          const mm = String(d.getMonth() + 1).padStart(2, '0');
          const dd = String(d.getDate()).padStart(2, '0');
          const dateStr = `${yyyy}-${mm}-${dd}`;
          const dayName = ARABIC_WEEKDAYS[d.getDay()] || '';
          list.push({
            dateStr,
            label: dateStr,
            shortLabel: `${dayName} ${day}`,
            dayName,
            dayNum: day,
          });
        }
      }
      return list;
    } catch {
      return [];
    }
  }, [effectiveToday]);

  // Total working days elapsed so far in the month (excluding Fridays)
  const workingDaysSoFar = allMonthDaysList.length;

  const currentTodayDayNum = useMemo(() => {
    const parts = effectiveToday.split('-');
    return parts.length === 3 ? parseInt(parts[2], 10) : 1;
  }, [effectiveToday]);

  // 3. Filtered days list based on user's period filter:
  // Supports: All Month | Days 1 to 12 | Current Week | Last 7 Days
  const displayedDaysList = useMemo(() => {
    if (allMonthDaysList.length === 0) return [];

    if (periodFilter === 'days_1_to_12') {
      const d12 = allMonthDaysList.filter(d => d.dayNum >= 1 && d.dayNum <= 12);
      return d12.length > 0 ? d12 : allMonthDaysList;
    }

    if (periodFilter === 'last_7_days') {
      return allMonthDaysList.slice(-7);
    }

    if (periodFilter === 'current_week') {
      try {
        const [yStr, mStr, dStr] = effectiveToday.split('-');
        const todayDateObj = new Date(parseInt(yStr, 10), parseInt(mStr, 10) - 1, parseInt(dStr, 10));
        const dayOfWeek = todayDateObj.getDay();
        const daysBackToSaturday = (dayOfWeek + 1) % 7;

        const satDate = new Date(todayDateObj);
        satDate.setDate(todayDateObj.getDate() - daysBackToSaturday);
        satDate.setHours(0, 0, 0, 0);

        const weekDays = allMonthDaysList.filter(d => {
          const [yy, mm, dd] = d.dateStr.split('-').map(Number);
          const curDate = new Date(yy, mm - 1, dd);
          curDate.setHours(0, 0, 0, 0);
          const diffDays = Math.round((curDate.getTime() - satDate.getTime()) / (1000 * 60 * 60 * 24));
          return diffDays >= 0 && diffDays <= 6;
        });

        return weekDays.length > 0 ? weekDays : allMonthDaysList.slice(-6);
      } catch {
        return allMonthDaysList.slice(-6);
      }
    }

    // Default: 'all_month' (from day 1 to today)
    return allMonthDaysList;
  }, [allMonthDaysList, periodFilter, effectiveToday]);

  // 4. Combined pool: merges live invoices AND old archived invoices from `sales_entries_archive`
  const combinedEntries = useMemo(() => {
    const map = new Map<string, any>();
    // Add live entries first
    (allSalesEntries || []).forEach(e => { if (e && e.id) map.set(e.id, e); });
    (salesEntries || []).forEach(e => { if (e && e.id) map.set(e.id, e); });
    (salesPool || []).forEach(e => { if (e && e.id) map.set(e.id, e); });
    // Add archived old invoices for past days (including 1-12) only when archive is enabled
    if (includeArchive) {
      (archivedEntries || []).forEach(e => { if (e && e.id) map.set(e.id, e); });
    }
    return Array.from(map.values());
  }, [allSalesEntries, salesEntries, salesPool, archivedEntries, includeArchive]);

  // 5. Historical daily sales weight map: delegateName -> dateStr -> totalSalesWeightKg
  const delegateDailySalesMap = useMemo(() => {
    const map: Record<string, Record<string, number>> = {};
    delegateNamesList.forEach(del => {
      map[del] = {};
    });

    combinedEntries.forEach(entry => {
      if (entry.status === 'cancelled') return;
      const dStr = normalizeDateStr(entry.dateString || entry.date || (entry.timestamp ? String(entry.timestamp).split('T')[0] : ''));
      if (!dStr) return;

      const rawDel = (entry.delegateName || entry.delegate || entry.repName || entry.user || '').trim();
      if (!rawDel) return;

      // Match delegate name
      const matchedDel = delegateNamesList.find(
        d => normalizeStr(d) === normalizeStr(rawDel)
      ) || (entry.delegateCode ? delegateNamesList.find(d => normalizeStr(d) === normalizeStr(entry.delegateCode)) : null) || rawDel;

      if (!map[matchedDel]) {
        map[matchedDel] = {};
      }

      // Weight calculation: prioritize totalWeightKg, weightKg, weight; fallback to quantity * pieceWeightKg
      let weight = Number(entry.totalWeightKg || entry.weightKg || entry.weight || entry.totalWeight) || 0;
      if (weight <= 0) {
        const q = Number(entry.quantity || entry.qty || entry.count) || 0;
        let pw = Number(entry.pieceWeightKg || entry.pieceWeight) || 0;
        if (pw <= 0 && productsList && productsList.length > 0) {
          const prod = productsList.find((p: any) =>
            normalizeStr(p.productName) === normalizeStr(entry.productName)
          );
          pw = prod ? (Number(prod.pieceWeightKg) || 0) : 0;
        }
        weight = q * pw;
      }

      map[matchedDel][dStr] = (map[matchedDel][dStr] || 0) + weight;
    });

    return map;
  }, [combinedEntries, delegateNamesList, productsList]);

  // 6. Per-delegate metrics computation following the user's 5 exact rules:
  // 1: التاركت الشهري = التاركت اليومي × عدد أيام العمل في الشهر (workingDaysInMonth)
  // 2: معدل المبيعات اليومي = مجموع مبيعات المندوب اليومية لحد الآن ÷ عدد أيام العمل لحد الآن (مستثنى منها الجمعة)
  // 3: المبيعات اليومية = لليوم الحالي تؤخذ من الجداول أعلاه وتظهر بعد انتهاء وقت المبيعات أو اعتماد زر لقد أكملت مبيعات اليوم، وللأيام السابقة من الفواتير المؤرشفة
  // 4: التاركت اليومي للمندوب
  // 5: النسبة المئوية % بين المبيعات اليومية والتاركت اليومي
  const computedDelegatesData = useMemo(() => {
    const list = targetDelegates.map((delName: string) => {
      const delTable = getDelegateTableData(delName);
      const dailyTarget = Number(delTable?.totals?.totalDailyTarget) || 0;

      // 1. التاركت الشهري = التاركت اليومي للمندوب مضروبا في عدد ايام العمل في الشهر ومأخوذا من فقرة إعدادات أيام العمل للشهر
      const monthlyTarget = Math.round(dailyTarget * (workingDaysInMonth || 26));

      const delMap = delegateDailySalesMap[delName] || {};
      const isCompletedToday = isDelegateCompleted(delName);
      const tableAboveTodaySales = Number(delTable?.totals?.totalDailySales) || 0;

      // Compute all days in the month for total metrics and averages
      let totalMonthSalesSoFar = 0;
      let completedDaysCount = 0;

      const fullMonthDaysData = allMonthDaysList.map(d => {
        const isPastDay = d.dateStr < effectiveToday;
        const isToday = d.dateStr === effectiveToday;
        const canShowSales = isPastDay || (isToday && isCompletedToday);

        // 3. المبيعات اليومية:
        // لليوم الحالي: تؤخذ من الجداول أعلاه (delTable.totals.totalDailySales) وتظهر فقط بعد انتهاء وقت العمل أو الضغط على لقد أكملت مبيعات اليوم
        // للأيام السابقة (مثل 1-12 وما قبل اليوم): تؤخذ من الفواتير القديمة المؤرشفة بالسجل التاريخي
        const rawSales = isToday
          ? (tableAboveTodaySales > 0 ? tableAboveTodaySales : (delMap[d.dateStr] || 0))
          : (delMap[d.dateStr] || 0);

        const daySales = canShowSales ? rawSales : 0;

        if (canShowSales) {
          totalMonthSalesSoFar += rawSales;
          completedDaysCount += 1;
        }

        const pct = (canShowSales && dailyTarget > 0)
          ? Math.round((daySales / dailyTarget) * 100)
          : 0;

        return {
          dateStr: d.dateStr,
          label: d.label,
          shortLabel: d.shortLabel,
          dayName: d.dayName,
          dayNum: d.dayNum,
          isToday,
          isPastDay,
          canShowSales,
          daySales,
          dailyTarget,
          pct,
        };
      });

      // 2. معدل المبيعات اليومي = مبيعات المندوب اليومية (الوزن) مقسم على عدد ايام العمل لحد الان ومستثنى منها يوم الجمعة
      const activeDivisor = isCompletedToday ? workingDaysSoFar : Math.max(1, completedDaysCount);
      const averageDailySales = activeDivisor > 0
        ? Math.round(totalMonthSalesSoFar / activeDivisor)
        : 0;

      // Filtered days for current view
      const displayedDatesSet = new Set(displayedDaysList.map(d => d.dateStr));
      const displayedDaysData = fullMonthDaysData.filter(d => displayedDatesSet.has(d.dateStr));

      // Today's specific cell data
      const todayCell = fullMonthDaysData.find(d => d.isToday) || null;

      return {
        delName,
        dailyTarget,
        monthlyTarget,
        averageDailySales,
        totalMonthSalesSoFar,
        isCompletedToday,
        tableAboveTodaySales,
        todayCell,
        fullMonthDaysData,
        displayedDaysData,
      };
    });

    // "رتب المندوبين حسب اقل معدل مبيعات الى اعلى معدل مبيعات" (ترتيب تصاعدي من الأقل للأعلى)
    return list.sort((a, b) => {
      if (a.averageDailySales !== b.averageDailySales) {
        return a.averageDailySales - b.averageDailySales;
      }
      return a.totalMonthSalesSoFar - b.totalMonthSalesSoFar;
    });
  }, [
    targetDelegates,
    getDelegateTableData,
    workingDaysInMonth,
    delegateDailySalesMap,
    isDelegateCompleted,
    allMonthDaysList,
    displayedDaysList,
    effectiveToday,
    workingDaysSoFar,
  ]);

  // Branch totals across the displayed days
  const branchTotals = useMemo(() => {
    if (computedDelegatesData.length <= 1) return null;

    let totalMonthlyTarget = 0;
    let totalDailyTarget = 0;
    let totalSalesSoFar = 0;

    const daysTotals = displayedDaysList.map(d => {
      let sumDaySales = 0;
      let sumDayTarget = 0;
      let hasAnySales = false;

      computedDelegatesData.forEach(dData => {
        const cell = dData.displayedDaysData.find(c => c.dateStr === d.dateStr);
        if (cell) {
          sumDayTarget += cell.dailyTarget;
          if (cell.canShowSales) {
            sumDaySales += cell.daySales;
            hasAnySales = true;
          }
        }
      });

      const dayPct = sumDayTarget > 0 ? Math.round((sumDaySales / sumDayTarget) * 100) : 0;
      return {
        dateStr: d.dateStr,
        sumDaySales,
        sumDayTarget,
        dayPct,
        hasAnySales,
      };
    });

    computedDelegatesData.forEach(dData => {
      totalMonthlyTarget += dData.monthlyTarget;
      totalDailyTarget += dData.dailyTarget;
      totalSalesSoFar += dData.totalMonthSalesSoFar;
    });

    const totalAverageDailySales = workingDaysSoFar > 0
      ? Math.round(totalSalesSoFar / workingDaysSoFar)
      : 0;

    return {
      totalMonthlyTarget,
      totalDailyTarget,
      totalAverageDailySales,
      daysTotals,
    };
  }, [computedDelegatesData, displayedDaysList, workingDaysSoFar]);

  // Scroll table horizontally to today's column smoothly
  const handleScrollToToday = () => {
    const el = document.getElementById(`day_col_${effectiveToday}`);
    if (el && tableContainerRef.current) {
      el.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
    }
  };

  // Export ALL coverage data (full month daily matrix, delegate summary, and month entries) to Excel
  const handleExportAllToExcel = () => {
    try {
      const wb = XLSX.utils.book_new();
      wb.Workbook = { Views: [{ RTL: true }] };

      // Sheet 1: Full-month coverage matrix (mirrors the table across ALL working days in the month)
      const dayHeaders = allMonthDaysList.map((d) => `${d.dayNum} ${d.dayName} (${d.dateStr})`);
      const matrixRows: (string | number)[][] = [
        [
          'المندوب',
          `التاركت الشهري (${workingDaysInMonth} يوم) كغم`,
          'معدل المبيعات اليومي كغم',
          'إجمالي المبيعات لحد الآن كغم',
          'البيان',
          ...dayHeaders,
        ],
      ];

      computedDelegatesData.forEach((delData) => {
        const salesValues = delData.fullMonthDaysData.map((d) =>
          d.canShowSales ? Math.round(d.daySales * 100) / 100 : 'قيد العمل'
        );
        const targetValues = delData.fullMonthDaysData.map((d) =>
          d.dailyTarget > 0 ? Math.round(d.dailyTarget * 100) / 100 : 0
        );
        const pctValues = delData.fullMonthDaysData.map((d) =>
          d.canShowSales && d.dailyTarget > 0 ? `${d.pct}%` : '—'
        );

        matrixRows.push([
          delData.delName,
          delData.monthlyTarget,
          delData.averageDailySales,
          Math.round(delData.totalMonthSalesSoFar * 100) / 100,
          'المبيعات',
          ...salesValues,
        ]);
        matrixRows.push([
          delData.delName,
          delData.monthlyTarget,
          delData.averageDailySales,
          Math.round(delData.totalMonthSalesSoFar * 100) / 100,
          'الهدف',
          ...targetValues,
        ]);
        matrixRows.push([
          delData.delName,
          delData.monthlyTarget,
          delData.averageDailySales,
          Math.round(delData.totalMonthSalesSoFar * 100) / 100,
          'النسبة %',
          ...pctValues,
        ]);
      });

      // Append Branch Totals rows across all working days when multiple delegates are shown
      if (computedDelegatesData.length > 1) {
        let totalMonthlyTarget = 0;
        let totalSalesSoFar = 0;
        computedDelegatesData.forEach((d) => {
          totalMonthlyTarget += d.monthlyTarget;
          totalSalesSoFar += d.totalMonthSalesSoFar;
        });
        const totalAvgDaily =
          workingDaysSoFar > 0 ? Math.round(totalSalesSoFar / workingDaysSoFar) : 0;

        const branchSalesRow: (string | number)[] = [];
        const branchTargetRow: (string | number)[] = [];
        const branchPctRow: (string | number)[] = [];

        allMonthDaysList.forEach((d) => {
          let sumSales = 0;
          let sumTarget = 0;
          let hasAny = false;
          computedDelegatesData.forEach((delData) => {
            const cell = delData.fullMonthDaysData.find((c) => c.dateStr === d.dateStr);
            if (cell) {
              sumTarget += cell.dailyTarget;
              if (cell.canShowSales) {
                sumSales += cell.daySales;
                hasAny = true;
              }
            }
          });
          branchSalesRow.push(hasAny ? Math.round(sumSales * 100) / 100 : '—');
          branchTargetRow.push(sumTarget > 0 ? Math.round(sumTarget * 100) / 100 : 0);
          branchPctRow.push(
            hasAny && sumTarget > 0 ? `${Math.round((sumSales / sumTarget) * 100)}%` : '—'
          );
        });

        matrixRows.push([
          'إجمالي الفرع',
          totalMonthlyTarget,
          totalAvgDaily,
          Math.round(totalSalesSoFar * 100) / 100,
          'المبيعات',
          ...branchSalesRow,
        ]);
        matrixRows.push([
          'إجمالي الفرع',
          totalMonthlyTarget,
          totalAvgDaily,
          Math.round(totalSalesSoFar * 100) / 100,
          'الهدف',
          ...branchTargetRow,
        ]);
        matrixRows.push([
          'إجمالي الفرع',
          totalMonthlyTarget,
          totalAvgDaily,
          Math.round(totalSalesSoFar * 100) / 100,
          'النسبة %',
          ...branchPctRow,
        ]);
      }

      const wsMatrix = XLSX.utils.aoa_to_sheet(matrixRows);
      wsMatrix['!cols'] = [
        { wch: 22 },
        { wch: 22 },
        { wch: 20 },
        { wch: 22 },
        { wch: 12 },
        ...allMonthDaysList.map(() => ({ wch: 18 })),
      ];
      XLSX.utils.book_append_sheet(wb, wsMatrix, 'تغطية المبيعات');

      // Sheet 2: Clean Delegate Summary
      const summaryRows: (string | number)[][] = [
        [
          'المندوب',
          'حالة اليوم',
          `التاركت الشهري (${workingDaysInMonth} يوم) كغم`,
          'التاركت اليومي كغم',
          'معدل المبيعات اليومي كغم',
          'إجمالي المبيعات لحد الآن كغم',
          'مبيعات اليوم كغم',
          'نسبة تحقيق الشهر لحد الآن %',
        ],
      ];

      computedDelegatesData.forEach((delData) => {
        const expectedSoFar = delData.dailyTarget * workingDaysSoFar;
        const overallPct =
          expectedSoFar > 0 ? Math.round((delData.totalMonthSalesSoFar / expectedSoFar) * 100) : 0;
        summaryRows.push([
          delData.delName,
          delData.isCompletedToday ? 'مكتمل' : 'قيد العمل',
          delData.monthlyTarget,
          Math.round(delData.dailyTarget * 100) / 100,
          delData.averageDailySales,
          Math.round(delData.totalMonthSalesSoFar * 100) / 100,
          delData.todayCell?.canShowSales
            ? Math.round(delData.todayCell.daySales * 100) / 100
            : 'قيد العمل',
          `${overallPct}%`,
        ]);
      });

      const wsSummary = XLSX.utils.aoa_to_sheet(summaryRows);
      wsSummary['!cols'] = [
        { wch: 22 },
        { wch: 12 },
        { wch: 24 },
        { wch: 18 },
        { wch: 20 },
        { wch: 22 },
        { wch: 16 },
        { wch: 22 },
      ];
      XLSX.utils.book_append_sheet(wb, wsSummary, 'ملخص المندوبين');

      // Sheet 3: All merged month entries scoped to permitted target delegates
      const targetSet = new Set(targetDelegates.map((d) => normalizeStr(d)));
      const detailRows: (string | number)[][] = [
        [
          'التاريخ',
          'المندوب',
          'كود المندوب',
          'اسم الصنف',
          'الكمية',
          'وزن القطعة كغم',
          'الوزن الكلي كغم',
          'الحالة',
        ],
      ];

      const monthEntries = combinedEntries
        .filter((entry) => {
          if (!entry) return false;
          const dStr = normalizeDateStr(
            entry.dateString ||
              entry.date ||
              (entry.timestamp ? String(entry.timestamp).split('T')[0] : '')
          );
          if (!dStr || !dStr.startsWith(currentMonth)) return false;

          const rawDel = (
            entry.delegateName ||
            entry.delegate ||
            entry.repName ||
            entry.user ||
            ''
          ).trim();
          const matchedDel =
            delegateNamesList.find((d) => normalizeStr(d) === normalizeStr(rawDel)) ||
            (entry.delegateCode
              ? delegateNamesList.find((d) => normalizeStr(d) === normalizeStr(entry.delegateCode))
              : null) ||
            rawDel;

          return targetSet.size === 0 || targetSet.has(normalizeStr(matchedDel));
        })
        .sort((a, b) => {
          const da = normalizeDateStr(a.dateString || a.date || '');
          const dbStr = normalizeDateStr(b.dateString || b.date || '');
          if (da !== dbStr) return da.localeCompare(dbStr);
          return String(a.delegateName || '').localeCompare(String(b.delegateName || ''), 'ar');
        });

      monthEntries.forEach((entry) => {
        const dStr = normalizeDateStr(
          entry.dateString ||
            entry.date ||
            (entry.timestamp ? String(entry.timestamp).split('T')[0] : '')
        );
        const qty = Number(entry.quantity || entry.qty || entry.count) || 0;
        let pw = Number(entry.pieceWeightKg || entry.pieceWeight) || 0;
        if (pw <= 0 && productsList && productsList.length > 0) {
          const prod = productsList.find(
            (p: any) => normalizeStr(p.productName) === normalizeStr(entry.productName)
          );
          pw = prod ? Number(prod.pieceWeightKg) || 0 : 0;
        }
        let weight =
          Number(entry.totalWeightKg || entry.weightKg || entry.weight || entry.totalWeight) || 0;
        if (weight <= 0 && qty > 0 && pw > 0) {
          weight = qty * pw;
        }

        detailRows.push([
          dStr,
          String(entry.delegateName || entry.delegate || entry.repName || ''),
          String(entry.delegateCode || ''),
          String(entry.productName || ''),
          qty,
          Math.round(pw * 1000) / 1000,
          Math.round(weight * 1000) / 1000,
          entry.status === 'cancelled' ? 'ملغي' : 'نشط',
        ]);
      });

      const wsDetails = XLSX.utils.aoa_to_sheet(detailRows);
      wsDetails['!cols'] = [
        { wch: 13 },
        { wch: 22 },
        { wch: 14 },
        { wch: 30 },
        { wch: 10 },
        { wch: 15 },
        { wch: 15 },
        { wch: 10 },
      ];
      XLSX.utils.book_append_sheet(wb, wsDetails, 'سجل الفواتير');

      const scopeSuffix =
        targetDelegates.length === 1
          ? `_${targetDelegates[0].replace(/\s+/g, '_')}`
          : '';
      XLSX.writeFile(wb, `تغطية_المبيعات_${effectiveToday}${scopeSuffix}.xlsx`);
    } catch (err) {
      console.error('Excel export failed in SalesCoverageReportSection:', err);
    }
  };

  if (!isPermittedViewer) {
    return null;
  }

  return (
    <div
      className={`mt-6 p-3 sm:p-5 rounded-2xl border shadow-md space-y-4 ${
        isDarkMode
          ? 'bg-gradient-to-br from-slate-900 via-slate-800/95 to-slate-900 border-indigo-700/60'
          : 'bg-gradient-to-br from-indigo-50/70 via-white to-slate-50 border-indigo-200'
      }`}
    >
      {/* Section Header with Responsive Controls & Archive Status */}
      <div className="flex flex-col lg:flex-row items-start lg:items-center justify-between gap-3 pb-3 border-b border-indigo-100 dark:border-slate-700">
        <div className="flex items-center gap-2.5 sm:gap-3">
          <div className="p-2 sm:p-2.5 rounded-xl bg-indigo-600 text-white shadow-md shadow-indigo-600/30 shrink-0">
            <Calendar className="w-5 h-5 sm:w-6 sm:h-6" />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="text-sm sm:text-base lg:text-lg font-black text-slate-900 dark:text-white">
                تغطية المبيعات اليومية والشهرية
              </h3>
              <span className="px-2 py-0.5 rounded-md text-[10px] sm:text-[11px] font-black bg-indigo-600 text-white shadow-xs tabular-nums">
                أيام العمل لحد الآن: {workingDaysSoFar} يوم
              </span>
              <span className="px-1.5 py-0.5 rounded-md text-[9.5px] sm:text-[10px] font-bold bg-indigo-100 text-indigo-900 dark:bg-indigo-950 dark:text-indigo-200 border border-indigo-300 dark:border-indigo-800 tabular-nums">
                أيام العمل بالشهر: {workingDaysInMonth} يوم
              </span>
              {/* Archive ON/OFF Toggle Button */}
              <button
                type="button"
                role="switch"
                aria-checked={includeArchive}
                onClick={handleToggleArchive}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[10px] sm:text-[10.5px] font-black border transition-all cursor-pointer active:scale-95 ${
                  includeArchive
                    ? 'bg-emerald-600 hover:bg-emerald-700 text-white border-emerald-700 shadow-xs'
                    : isDarkMode
                    ? 'bg-slate-800 hover:bg-slate-700 text-slate-300 border-slate-600'
                    : 'bg-slate-100 hover:bg-slate-200 text-slate-700 border-slate-300'
                }`}
                title={includeArchive ? 'إطفاء جلب ودمج الفواتير المؤرشفة' : 'تشغيل جلب ودمج الفواتير المؤرشفة'}
              >
                {includeArchive ? (
                  <Archive className="w-3.5 h-3.5 shrink-0" />
                ) : (
                  <ArchiveX className="w-3.5 h-3.5 shrink-0" />
                )}
                <span>الأرشيف: {includeArchive ? 'تشغيل' : 'إطفاء'}</span>
                <span
                  className={`inline-flex h-3.5 w-6 items-center rounded-full px-0.5 transition-colors ${
                    includeArchive
                      ? 'justify-start bg-white/30'
                      : 'justify-end bg-slate-400/50 dark:bg-slate-600'
                  }`}
                >
                  <span className="inline-block h-2.5 w-2.5 rounded-full bg-white shadow-xs" />
                </span>
              </button>

              {/* Archive Load Status Badge + Manual Refresh (shown only when enabled) */}
              {includeArchive && (
                isArchiveLoading ? (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[9.5px] sm:text-[10px] font-bold bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-300 dark:border-amber-800">
                    <Loader2 className="w-2.5 h-2.5 animate-spin" />
                    <span>جاري جلب الأرشيف ({archivedEntries.length})...</span>
                  </span>
                ) : archiveError ? (
                  <button
                    type="button"
                    onClick={() => {
                      monthArchiveCache.delete(archiveCacheKey);
                      setArchiveRefreshNonce((n) => n + 1);
                    }}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[9.5px] sm:text-[10px] font-bold bg-rose-100 hover:bg-rose-200 text-rose-800 dark:bg-rose-950 dark:hover:bg-rose-900 dark:text-rose-300 border border-rose-300 dark:border-rose-800 tabular-nums transition-colors cursor-pointer"
                    title={archiveError}
                  >
                    <RefreshCw className="w-2.5 h-2.5" />
                    <span>{archivedEntries.length} فاتورة ({archiveError})</span>
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        monthArchiveCache.delete(archiveCacheKey);
                        setIsArchiveFinished(false);
                        setArchiveRefreshNonce((n) => n + 1);
                      }}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[9.5px] sm:text-[10px] font-bold bg-emerald-100 hover:bg-emerald-200 text-emerald-800 dark:bg-emerald-950 dark:hover:bg-emerald-900 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-800 tabular-nums transition-colors cursor-pointer"
                      title="إعادة تحميل كامل أرشيف الشهر"
                    >
                      <Archive className="w-2.5 h-2.5" />
                      <span>{archivedEntries.length} فاتورة مؤرشفة</span>
                      <RefreshCw className="w-2.5 h-2.5 opacity-75" />
                    </button>

                    {/* Export All Data to Excel Button — shown only after archive finishes */}
                    {isArchiveFinished && (
                      <button
                        type="button"
                        onClick={handleExportAllToExcel}
                        className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md text-[9.5px] sm:text-[10px] font-black bg-teal-600 hover:bg-teal-700 text-white border border-teal-700 shadow-xs transition-all cursor-pointer active:scale-95"
                        title="تحميل كامل بيانات تغطية المبيعات والأرشيف إلى ملف إكسل"
                      >
                        <FileSpreadsheet className="w-3 h-3 shrink-0" />
                        <span>تحميل إكسل</span>
                      </button>
                    )}
                  </>
                )
              )}
              <span className="px-1.5 py-0.5 rounded-md text-[9px] sm:text-[9.5px] font-black bg-teal-100 text-teal-900 dark:bg-teal-950 dark:text-teal-200 border border-teal-300 dark:border-teal-800">
                ترتيب: من الأقل إلى الأعلى بمعدل المبيعات ↑
              </span>
            </div>
          </div>
        </div>

        {/* View Controls & Period Filter */}
        <div className="flex items-center gap-1.5 sm:gap-2 flex-wrap w-full lg:w-auto justify-between lg:justify-end">
          {/* Period Selector Tabs: All Month / Days 1-12 / Current Week / Last 7 Days */}
          <div className="inline-flex items-center p-0.5 rounded-xl bg-slate-200/80 dark:bg-slate-800 text-[10.5px] font-black flex-wrap">
            <button
              type="button"
              onClick={() => setPeriodFilter('all_month')}
              className={`px-2.5 py-1 rounded-lg transition-all ${
                periodFilter === 'all_month'
                  ? 'bg-indigo-600 text-white shadow-xs'
                  : 'text-slate-700 dark:text-slate-300 hover:text-indigo-600'
              }`}
              title="عرض جميع أيام العمل بالشهر الحالي من اليوم 1 حتى اليوم"
            >
              كامل الشهر (1 - {currentTodayDayNum})
            </button>
            <button
              type="button"
              onClick={() => setPeriodFilter('days_1_to_12')}
              className={`px-2.5 py-1 rounded-lg transition-all ${
                periodFilter === 'days_1_to_12'
                  ? 'bg-indigo-600 text-white shadow-xs'
                  : 'text-slate-700 dark:text-slate-300 hover:text-indigo-600'
              }`}
              title="عرض مبيعات الأيام من 1 إلى 12 من الفواتير المؤرشفة"
            >
              أيام 1 - 12
            </button>
            <button
              type="button"
              onClick={() => setPeriodFilter('current_week')}
              className={`px-2.5 py-1 rounded-lg transition-all ${
                periodFilter === 'current_week'
                  ? 'bg-indigo-600 text-white shadow-xs'
                  : 'text-slate-700 dark:text-slate-300 hover:text-indigo-600'
              }`}
              title="عرض أيام عمل الأسبوع الحالي فقط لمنع التمرير العرضي"
            >
              الأسبوع الحالي
            </button>
            <button
              type="button"
              onClick={() => setPeriodFilter('last_7_days')}
              className={`px-2.5 py-1 rounded-lg transition-all ${
                periodFilter === 'last_7_days'
                  ? 'bg-indigo-600 text-white shadow-xs'
                  : 'text-slate-700 dark:text-slate-300 hover:text-indigo-600'
              }`}
              title="عرض آخر 7 أيام عمل فقط"
            >
              آخر 7 أيام
            </button>
          </div>

          {/* View Mode Toggle: Table vs Cards */}
          <div className="inline-flex items-center p-0.5 rounded-xl bg-slate-200/80 dark:bg-slate-800 text-[10.5px] font-black">
            <button
              type="button"
              onClick={() => setViewMode('table')}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg transition-all ${
                viewMode === 'table'
                  ? 'bg-white dark:bg-slate-700 text-indigo-600 dark:text-indigo-300 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              <TableIcon className="w-3.5 h-3.5" />
              <span>جدول</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('cards')}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg transition-all ${
                viewMode === 'cards'
                  ? 'bg-white dark:bg-slate-700 text-indigo-600 dark:text-indigo-300 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              <LayoutGrid className="w-3.5 h-3.5" />
              <span>بطاقات</span>
            </button>
          </div>

          {/* Jump to Today Button (Visible in Table mode) */}
          {viewMode === 'table' && (
            <button
              type="button"
              onClick={handleScrollToToday}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-emerald-600 text-white hover:bg-emerald-700 text-[10.5px] font-bold shadow-xs transition-colors"
              title="التمرير المباشر لليوم الحالي بالجدول"
            >
              <Clock className="w-3 h-3" />
              <span>اليوم الحالي</span>
            </button>
          )}
        </div>
      </div>

      {/* Skeleton Placeholder while Archive Loads Initially */}
      {includeArchive && isArchiveLoading && archivedEntries.length === 0 && (
        <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 animate-pulse space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="h-3 w-40 rounded bg-slate-200 dark:bg-slate-700" />
            <div className="h-3 w-20 rounded bg-slate-200 dark:bg-slate-700" />
          </div>
          <div className="grid grid-cols-4 sm:grid-cols-6 gap-2">
            {[0, 1, 2, 3, 4, 5].map((i) => (
              <div key={i} className="h-7 rounded-lg bg-slate-200/70 dark:bg-slate-800" />
            ))}
          </div>
        </div>
      )}

      {/* Mode 1: Compact Table View (With pinned columns and full historical days) */}
      {viewMode === 'table' && (
        <div
          ref={tableContainerRef}
          className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800 shadow-sm bg-white dark:bg-slate-900 scroll-smooth"
        >
          <table className="w-full text-[10px] sm:text-xs text-center border-collapse">
            <thead>
              <tr className={`font-black ${isDarkMode ? 'bg-slate-800 text-slate-200 border-b border-slate-700' : 'bg-slate-100 text-slate-800 border-b border-slate-200'}`}>
                {/* Pinned Delegate Column */}
                <th className="py-2 px-1.5 sm:px-2 sticky right-0 z-20 bg-inherit border-l border-slate-200 dark:border-slate-700 min-w-[85px] sm:min-w-[110px]">
                  المندوب
                </th>
                {/* 1 - Monthly Target */}
                <th className="py-2 px-1.5 border-l border-slate-200 dark:border-slate-700 whitespace-nowrap min-w-[65px] sm:min-w-[80px]">
                  <span className="inline-flex items-center gap-0.5 text-indigo-700 dark:text-indigo-400 font-extrabold text-[10px] sm:text-xs">
                    <span className="w-3.5 h-3.5 rounded-full bg-indigo-600 text-white text-[8px] flex items-center justify-center">1</span>
                    <span>الشهري</span>
                  </span>
                  <span className="block text-[7.5px] sm:text-[8px] font-normal text-slate-400">
                    ({workingDaysInMonth} يوم)
                  </span>
                </th>
                {/* 2 - Daily Average */}
                <th className="py-2 px-1.5 border-l border-slate-200 dark:border-slate-700 whitespace-nowrap min-w-[65px] sm:min-w-[80px]">
                  <span className="inline-flex items-center gap-0.5 text-teal-700 dark:text-teal-400 font-extrabold text-[10px] sm:text-xs">
                    <span className="w-3.5 h-3.5 rounded-full bg-teal-600 text-white text-[8px] flex items-center justify-center">2</span>
                    <span>المعدل ↑</span>
                  </span>
                  <span className="block text-[7.5px] sm:text-[8px] font-normal text-slate-400">
                    (الأقل للأعلى)
                  </span>
                </th>
                {/* Row Type Indicator */}
                <th className="py-2 px-1 border-l border-slate-200 dark:border-slate-700 whitespace-nowrap min-w-[55px] sm:min-w-[65px]">
                  البيان
                </th>
                {/* Day Columns */}
                {displayedDaysList.map(d => {
                  const isToday = d.dateStr === effectiveToday;
                  return (
                    <th
                      key={d.dateStr}
                      id={`day_col_${d.dateStr}`}
                      className={`py-2 px-1 border-l border-slate-200 dark:border-slate-700 whitespace-nowrap min-w-[48px] sm:min-w-[58px] ${
                        isToday ? 'bg-amber-100/60 dark:bg-amber-950/40 text-amber-900 dark:text-amber-200' : ''
                      }`}
                    >
                      <div className="font-mono text-[9.5px] sm:text-[10.5px] font-bold">
                        {d.dayNum}
                      </div>
                      <div className="text-[8.5px] sm:text-[9px] text-slate-500 dark:text-slate-400 font-medium">
                        {d.dayName}
                      </div>
                      {isToday && (
                        <span className="inline-block px-1 py-0.2 rounded text-[7.5px] font-black bg-amber-500 text-slate-950">
                          اليوم
                        </span>
                      )}
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800 font-bold">
              {computedDelegatesData.map(delData => {
                const {
                  delName,
                  monthlyTarget,
                  averageDailySales,
                  isCompletedToday,
                  displayedDaysData,
                } = delData;

                return (
                  <React.Fragment key={delName}>
                    {/* Row 1: Daily Sales (٣ - المبيعات اليومية) */}
                    <tr className={isDarkMode ? 'hover:bg-slate-800/40' : 'hover:bg-slate-50'}>
                      {/* Delegate Name & Badge (rowSpan = 3) */}
                      <td
                        rowSpan={3}
                        className={`py-1.5 px-1 sm:px-2 sticky right-0 z-10 font-black border-l-2 border-slate-300 dark:border-slate-700 align-middle ${
                          isDarkMode ? 'bg-slate-900 text-white' : 'bg-white text-slate-900'
                        }`}
                      >
                        <div className="flex flex-col items-center justify-center gap-0.5">
                          <span className="text-[11px] sm:text-xs font-black text-indigo-600 dark:text-indigo-400 truncate max-w-[85px] sm:max-w-[110px]">
                            {delName}
                          </span>
                          {isCompletedToday ? (
                            <span className="px-1 py-0.2 rounded text-[7.5px] sm:text-[8px] bg-emerald-500 text-white font-black whitespace-nowrap">
                              مكتمل ✓
                            </span>
                          ) : (
                            <span className="px-1 py-0.2 rounded text-[7px] sm:text-[7.5px] bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300 font-bold whitespace-nowrap">
                              قيد العمل
                            </span>
                          )}
                        </div>
                      </td>

                      {/* 1 - التاركت الشهري (الهدف اليومي × أيام العمل بالشهر) */}
                      <td
                        rowSpan={3}
                        className="py-1.5 px-1 sm:px-2 border-l border-slate-200 dark:border-slate-700 font-mono font-black text-indigo-600 dark:text-indigo-400 align-middle text-[11px] sm:text-xs tabular-nums whitespace-nowrap"
                      >
                        <span>{formatWithCommas(monthlyTarget)}</span>
                        <span className="block text-[7.5px] font-bold text-slate-400">كغم</span>
                      </td>

                      {/* 2 - معدل المبيعات اليومي */}
                      <td
                        rowSpan={3}
                        className="py-1.5 px-1 sm:px-2 border-l border-slate-200 dark:border-slate-700 font-mono font-black text-teal-600 dark:text-teal-400 align-middle text-[11px] sm:text-xs tabular-nums whitespace-nowrap"
                      >
                        <span>{formatWithCommas(averageDailySales)}</span>
                        <span className="block text-[7.5px] font-bold text-slate-400">كغم</span>
                      </td>

                      {/* Row 1 Indicator: المبيعات */}
                      <td className="py-1 px-1 border-l border-slate-200 dark:border-slate-700 whitespace-nowrap bg-emerald-50/50 dark:bg-emerald-950/20">
                        <span className="px-1 py-0.5 rounded text-[9px] sm:text-[9.5px] font-black text-emerald-800 dark:text-emerald-300">
                          المبيعات
                        </span>
                      </td>

                      {/* 3 - خلايا المبيعات اليومية */}
                      {displayedDaysData.map(d => (
                        <td
                          key={`sales_${d.dateStr}`}
                          className={`py-1 px-1 border-l border-slate-200 dark:border-slate-800 font-mono whitespace-nowrap tabular-nums ${
                            d.isToday ? 'bg-amber-50/70 dark:bg-amber-950/25' : 'bg-emerald-50/40 dark:bg-emerald-950/20'
                          }`}
                        >
                          {d.canShowSales ? (
                            d.daySales > 0 ? (
                              <span className="font-black text-emerald-700 dark:text-emerald-300">
                                {formatWithCommas(Math.round(d.daySales))}
                              </span>
                            ) : (
                              <span className="text-slate-400">0</span>
                            )
                          ) : (
                            <span
                              className="text-[8.5px] font-bold text-amber-600 dark:text-amber-400"
                              title="تظهر مبيعات اليوم بعد انتهاء وقت المبيعات أو الضغط على زر لقد أكملت مبيعات اليوم"
                            >
                              قيد العمل
                            </span>
                          )}
                        </td>
                      ))}
                    </tr>

                    {/* Row 2: Daily Target (٤ - التاركت اليومي) */}
                    <tr className={isDarkMode ? 'hover:bg-slate-800/40' : 'hover:bg-slate-50'}>
                      {/* Row 2 Indicator: الهدف */}
                      <td className="py-1 px-1 border-l border-slate-200 dark:border-slate-700 whitespace-nowrap bg-amber-50/50 dark:bg-amber-950/20">
                        <span className="px-1 py-0.5 rounded text-[9px] sm:text-[9.5px] font-black text-amber-800 dark:text-amber-300">
                          الهدف
                        </span>
                      </td>

                      {/* 4 - خلايا التاركت اليومي */}
                      {displayedDaysData.map(d => (
                        <td
                          key={`target_${d.dateStr}`}
                          className="py-1 px-1 border-l border-slate-200 dark:border-slate-800 font-mono text-amber-700 dark:text-amber-400 bg-amber-50/30 dark:bg-amber-950/15 whitespace-nowrap tabular-nums"
                        >
                          {d.dailyTarget > 0 ? formatWithCommas(Math.round(d.dailyTarget)) : '—'}
                        </td>
                      ))}
                    </tr>

                    {/* Row 3: Percentage (٥ - النسبة المئوية %) */}
                    <tr className={`border-b-2 border-slate-300 dark:border-slate-700 ${isDarkMode ? 'hover:bg-slate-800/40' : 'hover:bg-slate-50'}`}>
                      {/* Row 3 Indicator: النسبة % */}
                      <td className="py-1 px-1 border-l border-slate-200 dark:border-slate-700 whitespace-nowrap bg-indigo-50/50 dark:bg-indigo-950/20">
                        <span className="px-1 py-0.5 rounded text-[9px] sm:text-[9.5px] font-black text-indigo-800 dark:text-indigo-300">
                          النسبة %
                        </span>
                      </td>

                      {/* 5 - خلايا النسبة المئوية */}
                      {displayedDaysData.map(d => {
                        if (!d.canShowSales) {
                          return (
                            <td
                              key={`pct_${d.dateStr}`}
                              className="py-1 px-1 border-l border-slate-200 dark:border-slate-800 font-mono text-slate-400 whitespace-nowrap"
                            >
                              —
                            </td>
                          );
                        }

                        const isHigh = d.pct >= 100;
                        const isGood = d.pct >= 75;

                        return (
                          <td
                            key={`pct_${d.dateStr}`}
                            className={`py-1 px-1 border-l border-slate-200 dark:border-slate-800 font-mono font-black whitespace-nowrap tabular-nums ${
                              isHigh
                                ? 'text-emerald-700 dark:text-emerald-300 bg-emerald-100/70 dark:bg-emerald-900/40'
                                : isGood
                                ? 'text-teal-700 dark:text-teal-300 bg-teal-50/60 dark:bg-teal-950/30'
                                : d.pct > 0
                                ? 'text-rose-700 dark:text-rose-300 bg-rose-50/60 dark:bg-rose-950/30'
                                : 'text-slate-400'
                            }`}
                          >
                            {d.dailyTarget > 0 ? `${d.pct}%` : '—'}
                          </td>
                        );
                      })}
                    </tr>
                  </React.Fragment>
                );
              })}
            </tbody>

            {/* Overall Branch Summary Footer */}
            {branchTotals && (
              <tfoot className="border-t-2 border-indigo-500 font-black">
                {/* Branch Row 1: Total Sales */}
                <tr className={isDarkMode ? 'bg-indigo-950/70 text-white' : 'bg-indigo-50 text-slate-900'}>
                  <td rowSpan={3} className="py-2 px-1.5 sticky right-0 z-10 font-black border-l-2 border-indigo-400 align-middle bg-inherit">
                    <div className="flex items-center justify-center gap-0.5 text-xs font-black text-indigo-700 dark:text-indigo-300">
                      <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                      <span>إجمالي الفرع</span>
                    </div>
                  </td>
                  <td rowSpan={3} className="py-2 px-1.5 border-l border-slate-300 dark:border-slate-700 font-mono font-black text-indigo-700 dark:text-indigo-300 align-middle text-xs tabular-nums whitespace-nowrap">
                    <span>{formatWithCommas(branchTotals.totalMonthlyTarget)}</span>
                    <span className="block text-[7.5px] font-bold text-slate-400">كغم</span>
                  </td>
                  <td rowSpan={3} className="py-2 px-1.5 border-l border-slate-300 dark:border-slate-700 font-mono font-black text-teal-700 dark:text-teal-300 align-middle text-xs tabular-nums whitespace-nowrap">
                    <span>{formatWithCommas(branchTotals.totalAverageDailySales)}</span>
                    <span className="block text-[7.5px] font-bold text-slate-400">كغم</span>
                  </td>
                  <td className="py-1 px-1 border-l border-slate-300 dark:border-slate-700 whitespace-nowrap bg-emerald-100/70 dark:bg-emerald-950/50 text-[9px] font-black text-emerald-800 dark:text-emerald-300">
                    المبيعات
                  </td>
                  {branchTotals.daysTotals.map(dt => (
                    <td key={`bt_sales_${dt.dateStr}`} className="py-1 px-1 border-l border-slate-300 dark:border-slate-700 font-mono font-black text-emerald-700 dark:text-emerald-300 whitespace-nowrap tabular-nums">
                      {dt.hasAnySales ? formatWithCommas(Math.round(dt.sumDaySales)) : '—'}
                    </td>
                  ))}
                </tr>

                {/* Branch Row 2: Total Target */}
                <tr className={isDarkMode ? 'bg-indigo-950/60 text-white' : 'bg-indigo-50/80 text-slate-900'}>
                  <td className="py-1 px-1 border-l border-slate-300 dark:border-slate-700 whitespace-nowrap bg-amber-100/70 dark:bg-amber-950/50 text-[9px] font-black text-amber-800 dark:text-amber-300">
                    الهدف
                  </td>
                  {branchTotals.daysTotals.map(dt => (
                    <td key={`bt_target_${dt.dateStr}`} className="py-1 px-1 border-l border-slate-300 dark:border-slate-700 font-mono font-black text-amber-700 dark:text-amber-400 whitespace-nowrap tabular-nums">
                      {dt.sumDayTarget > 0 ? formatWithCommas(Math.round(dt.sumDayTarget)) : '—'}
                    </td>
                  ))}
                </tr>

                {/* Branch Row 3: Total Percentage */}
                <tr className={isDarkMode ? 'bg-indigo-950/50 text-white' : 'bg-indigo-100/70 text-slate-900'}>
                  <td className="py-1 px-1 border-l border-slate-300 dark:border-slate-700 whitespace-nowrap bg-indigo-200/70 dark:bg-indigo-900/50 text-[9px] font-black text-indigo-900 dark:text-indigo-200">
                    النسبة %
                  </td>
                  {branchTotals.daysTotals.map(dt => (
                    <td key={`bt_pct_${dt.dateStr}`} className={`py-1 px-1 border-l border-slate-300 dark:border-slate-700 font-mono font-black whitespace-nowrap tabular-nums ${
                      dt.dayPct >= 100
                        ? 'text-emerald-700 dark:text-emerald-300 bg-emerald-100/60 dark:bg-emerald-900/30'
                        : dt.dayPct >= 75
                        ? 'text-teal-700 dark:text-teal-300'
                        : 'text-rose-700 dark:text-rose-300'
                    }`}>
                      {dt.hasAnySales && dt.sumDayTarget > 0 ? `${dt.dayPct}%` : '—'}
                    </td>
                  ))}
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      )}

      {/* Mode 2: Smart Cards View (Zero horizontal scroll on Mobile & Laptop) */}
      {viewMode === 'cards' && (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {computedDelegatesData.map(delData => {
            const {
              delName,
              dailyTarget,
              monthlyTarget,
              averageDailySales,
              totalMonthSalesSoFar,
              isCompletedToday,
              todayCell,
              displayedDaysData,
            } = delData;

            return (
              <div
                key={delName}
                className={`p-4 rounded-xl border shadow-sm transition-all flex flex-col justify-between ${
                  isDarkMode
                    ? 'bg-slate-900/90 border-slate-800 text-white'
                    : 'bg-white border-slate-200 text-slate-900'
                }`}
              >
                {/* Delegate Header */}
                <div>
                  <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-slate-200 dark:border-slate-800">
                    <div className="flex items-center gap-2">
                      <span className="text-base font-black text-indigo-600 dark:text-indigo-400">
                        {delName}
                      </span>
                    </div>
                    {isCompletedToday ? (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] bg-emerald-500 text-white font-black shadow-xs">
                        <CheckCircle2 className="w-3 h-3" />
                        <span>مكتمل اليوم</span>
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300 font-bold border border-amber-300 dark:border-amber-800">
                        <Clock className="w-3 h-3" />
                        <span>قيد العمل</span>
                      </span>
                    )}
                  </div>

                  {/* Summary Metric Strip */}
                  <div className="grid grid-cols-3 gap-2 my-3 text-center">
                    {/* 1 - Monthly Target */}
                    <div className="p-2 rounded-lg bg-indigo-50/70 dark:bg-indigo-950/30 border border-indigo-100 dark:border-indigo-900/50">
                      <span className="block text-[10px] font-bold text-slate-500 dark:text-slate-400">
                        1- التاركت الشهري
                      </span>
                      <span className="text-xs sm:text-sm font-black font-mono text-indigo-600 dark:text-indigo-400">
                        {formatWithCommas(monthlyTarget)}
                      </span>
                      <span className="block text-[8px] text-slate-400">كغم</span>
                    </div>

                    {/* 2 - Daily Average */}
                    <div className="p-2 rounded-lg bg-teal-50/70 dark:bg-teal-950/30 border border-teal-100 dark:border-teal-900/50">
                      <span className="block text-[10px] font-bold text-slate-500 dark:text-slate-400">
                        2- معدل المبيعات
                      </span>
                      <span className="text-xs sm:text-sm font-black font-mono text-teal-600 dark:text-teal-400">
                        {formatWithCommas(averageDailySales)}
                      </span>
                      <span className="block text-[8px] text-slate-400">كغم</span>
                    </div>

                    {/* Today's Target */}
                    <div className="p-2 rounded-lg bg-amber-50/70 dark:bg-amber-950/30 border border-amber-100 dark:border-amber-900/50">
                      <span className="block text-[10px] font-bold text-slate-500 dark:text-slate-400">
                        4- التاركت اليومي
                      </span>
                      <span className="text-xs sm:text-sm font-black font-mono text-amber-600 dark:text-amber-400">
                        {formatWithCommas(Math.round(dailyTarget))}
                      </span>
                      <span className="block text-[8px] text-slate-400">كغم</span>
                    </div>
                  </div>

                  {/* Today's Progress Box */}
                  {todayCell && (
                    <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-1.5 mb-3">
                      <div className="flex items-center justify-between text-xs font-bold">
                        <span className="text-slate-600 dark:text-slate-300">
                          مبيعات اليوم ({todayCell.shortLabel}):
                        </span>
                        {todayCell.canShowSales ? (
                          <span className="font-mono font-black text-emerald-600 dark:text-emerald-400">
                            {formatWithCommas(Math.round(todayCell.daySales))} كغم ({todayCell.pct}%)
                          </span>
                        ) : (
                          <span className="text-amber-600 dark:text-amber-400 font-bold text-[11px]">
                            قيد العمل (تظهر بعد الإكمال)
                          </span>
                        )}
                      </div>
                      {todayCell.canShowSales && (
                        <div className="w-full bg-slate-200 dark:bg-slate-700 h-2 rounded-full overflow-hidden">
                          <div
                            className={`h-full transition-all duration-500 rounded-full ${
                              todayCell.pct >= 100 ? 'bg-emerald-500' : todayCell.pct >= 75 ? 'bg-teal-500' : 'bg-indigo-500'
                            }`}
                            style={{ width: `${Math.min(100, todayCell.pct)}%` }}
                          />
                        </div>
                      )}
                    </div>
                  )}

                  {/* Days List for the selected period */}
                  <div className="space-y-1">
                    <div className="text-[10.5px] font-black text-slate-500 dark:text-slate-400 px-1 flex items-center justify-between">
                      <span>سجل أيام الفترة (من الفواتير المؤرشفة واليومية)</span>
                      <span>(مبيعات • هدف • نسبة %)</span>
                    </div>
                    <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden max-h-48 overflow-y-auto">
                      {displayedDaysData.map(d => (
                        <div
                          key={d.dateStr}
                          className={`flex items-center justify-between p-2 text-xs font-mono ${
                            d.isToday ? 'bg-amber-500/10 font-black' : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                          }`}
                        >
                          <div className="flex items-center gap-1.5">
                            <span className="font-sans font-bold text-slate-700 dark:text-slate-300 text-[11px]">
                              {d.shortLabel}
                            </span>
                            {d.isToday && (
                              <span className="px-1 py-0.2 rounded text-[7.5px] font-black bg-amber-500 text-slate-950 font-sans">
                                اليوم
                              </span>
                            )}
                          </div>

                          <div className="flex items-center gap-2">
                            {d.canShowSales ? (
                              <span className="font-black text-emerald-600 dark:text-emerald-400">
                                {formatWithCommas(Math.round(d.daySales))} كغم
                              </span>
                            ) : (
                              <span className="text-amber-600 dark:text-amber-400 font-sans font-bold text-[10px]">
                                قيد العمل
                              </span>
                            )}

                            <span className="text-slate-300 dark:text-slate-600">/</span>

                            <span className="text-amber-600 dark:text-amber-400">
                              {formatWithCommas(Math.round(d.dailyTarget))}
                            </span>

                            {d.canShowSales && (
                              <span className={`px-1.5 py-0.2 rounded text-[10px] font-black ${
                                d.pct >= 100
                                  ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
                                  : d.pct >= 75
                                  ? 'bg-teal-100 text-teal-800 dark:bg-teal-950 dark:text-teal-300'
                                  : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
                              }`}>
                                {d.pct}%
                              </span>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Card Footer: Total sales achieved in month */}
                <div className="pt-3 mt-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs font-bold text-slate-500 dark:text-slate-400">
                  <span>إجمالي مبيعات الشهر لحد الآن:</span>
                  <span className="font-mono font-black text-indigo-600 dark:text-indigo-400 text-sm">
                    {formatWithCommas(totalMonthSalesSoFar)} كغم
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
});

export default SalesCoverageReportSection;
