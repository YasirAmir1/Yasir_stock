import {
  DelegatePenalty,
  DelegateTarget,
  EvaluationPeriodType,
  EvaluationPointEntry,
  MonthlyDelegateReturn,
  ProductItem,
  Report11CategoryTarget,
  Report11Config,
  RouteItem,
  SalesEntry,
} from '../types';
import { formatWithCommas } from './numberUtils';
import { getEffectiveRouteDay } from './routeUtils';

export interface PointReasonItem {
  id: string;
  type: 'good' | 'bad';
  source: 'auto' | 'manual' | 'penalty';
  points: number;
  title: string;
  dateString?: string;
  deductionReason?: string;
  penaltyAmount?: number;
  penaltyTime?: string;
  penaltyNotes?: string;
}

export interface DelegateEvaluationSummary {
  delegateName: string;
  delegateCode?: string;
  periodType: EvaluationPeriodType;
  periodKey: string;
  periodLabel: string;

  // Timing commitment (Shift 08:00 AM - 04:30 PM, Early < 08:00 AM, Late > 09:00 AM)
  activeDaysCount: number;
  earlyDaysCount: number;    // < 08:00 AM
  onTimeDaysCount: number;   // 08:00 - 09:00 AM
  lateDaysCount: number;     // > 09:00 AM
  latestFirstInvoiceTime?: string;
  todayFirstInvoiceTime?: string;
  todayTimingStatus?: 'early' | 'on_time' | 'late' | 'none';
  todaySalesEnded: boolean;
  todayStatusLabel: string;

  // Weight & Sales performance
  periodWeightKg: number;
  dailyTargetKg: number;
  dailySalesKg: number;
  dailyPct: number;
  monthlyTargetKg: number;
  monthlySalesKg: number;
  monthlyPct: number;
  below70DailyCount: number;
  above80DailyCount: number;

  // Route Coverage (Daily & Monthly)
  dailyRouteTotalShops: number;
  dailyRouteCoveredShops: number;
  dailyRouteCoveragePct: number;
  monthlyRouteTotalShops: number;
  monthlyRouteCoveredShops: number;
  monthlyRouteCoveragePct: number;
  goodRouteDaysCount: number;
  poorRouteDaysCount: number;

  // Cartons & Invoices
  totalCartons: number;
  totalInvoicesCount: number;
  cartonsRank: number;

  // Returns (Synced 1:1 with ReturnsScreen per delegate)
  returnsDailyTargetKg: number;
  returnsMonthlyTargetKg: number;
  actualReturnKg: number;
  allowedReturnKg: number;
  returnsDiffKg: number;
  returnsMoneyPenaltyAmount: number;
  returnInvoicesCount: number;
  allowedReturnInvoices: number;
  isReturnsOverLimit: boolean;

  // Penalties count/amount & automatically deducted bad points in period
  penaltiesCount: number;
  penaltiesTotalAmount: number;
  penaltiesDeductedPoints: number;

  // Points & Cancellation System
  rawGoodPoints: number;
  rawBadPoints: number;
  cancelledBadPoints: number;
  maxRemovableBadPoints: number;
  netBadPoints: number;
  nextCancelMilestoneGoodPoints: number;
  goodPointsNeededForNextCancel: number;
  nextCancelGainBadPoints: number;
  progressInFivePct: number;
  rewardPoints: number;
  goodReasons: PointReasonItem[];
  badReasons: PointReasonItem[];

  // Final evaluation score & tier
  evaluationScore: number; // 0..100
  gradeLabel: string;
  needsImprovementAlert: boolean; // netBadPoints >= 5
}

export interface EvaluationReturnsConfig {
  workingDays: number;
  allowedPercentage: number;
  penaltyWeightStep: number;
  penaltyAmountStep?: number;
  maxAllowedReturnInvoices?: number;
  dailyTargets?: Record<string, number>;
}

export interface ComputeEvaluationInput {
  delegates: Array<{ name: string; code?: string; monthlyTargetKg?: number }>;
  delegateAccounts?: Array<{
    delegateName?: string;
    delegateCode?: string;
    username?: string;
    monthlyTargetKg?: number;
  }>;
  periodType: EvaluationPeriodType;
  selectedDate: string;  // YYYY-MM-DD
  selectedMonth: string; // YYYY-MM
  selectedYear: string;  // YYYY
  salesEntries: SalesEntry[];
  productsList: ProductItem[];
  routes: RouteItem[];
  report11Targets: Report11CategoryTarget[];
  report11Config: Report11Config;
  delegateTargets: DelegateTarget[];
  returnsList: MonthlyDelegateReturn[];
  returnsConfig: EvaluationReturnsConfig;
  manualPoints: EvaluationPointEntry[];
  penaltiesList: DelegatePenalty[];
  completedTodayDelegates?: string[];
  autoLockTime?: string;
  delegateCustomLockTimes?: Record<
    string,
    { customTime?: string; durationMinutes?: number; expireAtTimestamp?: number; active: boolean }
  >;
  nowTimestamp?: number;
}

export const normalizeEvalText = (text: any): string => {
  if (text === null || text === undefined) return '';
  return String(text)
    .trim()
    .toLowerCase()
    .replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d).toString())
    .replace(/[\u064B-\u065F\u0670]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي');
};

export const getBaghdadDateStr = (ts?: number): string => {
  try {
    const d = ts ? new Date(ts) : new Date();
    return d.toLocaleDateString('en-CA', { timeZone: 'Asia/Baghdad' });
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
};

const getArabicWeekdayNormForDate = (dateStr: string): string => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr || '')) return '';
  try {
    const d = new Date(`${dateStr}T12:00:00Z`);
    const day = new Intl.DateTimeFormat('ar-IQ', {
      weekday: 'long',
      timeZone: 'UTC',
    }).format(d);
    return normalizeEvalText(day);
  } catch {
    return '';
  }
};

const getBaghdadTimeMinutes = (timestamp: number): { minutes: number; formatted12h: string } | null => {
  if (!timestamp || isNaN(timestamp)) return null;
  try {
    const d = new Date(timestamp);
    const hm = new Intl.DateTimeFormat('en-GB', {
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
      timeZone: 'Asia/Baghdad',
    }).format(d);
    const [hStr, mStr] = hm.split(':');
    const h = parseInt(hStr, 10);
    const m = parseInt(mStr, 10);
    if (isNaN(h) || isNaN(m)) return null;
    const formatted12h = new Intl.DateTimeFormat('en-US', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
      timeZone: 'Asia/Baghdad',
    }).format(d);
    return { minutes: h * 60 + m, formatted12h };
  } catch {
    return null;
  }
};

const getWeekRangeForDate = (dateStr: string): { start: string; end: string } => {
  try {
    const d = new Date(`${dateStr}T12:00:00Z`);
    const dayOfWeek = d.getUTCDay(); // 0=Sun ... 6=Sat
    // Iraqi work week starts Saturday (6) -> Friday (5)
    const diffToSat = dayOfWeek === 6 ? 0 : dayOfWeek + 1;
    const sat = new Date(d);
    sat.setUTCDate(d.getUTCDate() - diffToSat);
    const fri = new Date(sat);
    fri.setUTCDate(sat.getUTCDate() + 6);
    return {
      start: sat.toISOString().slice(0, 10),
      end: fri.toISOString().slice(0, 10),
    };
  } catch {
    return { start: dateStr, end: dateStr };
  }
};

export const formatDateShort = (dateStr?: string): string => {
  if (!dateStr) return '';
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
  if (!m) {
    const mm = /^(\d{4})-(\d{2})$/.exec(dateStr.trim());
    if (mm) return `${mm[2]}/${mm[1]}`;
    return dateStr.trim();
  }
  return `${m[3]}/${m[2]}/${m[1]}`;
};

export const formatMonthShort = (monthStr?: string): string => {
  if (!monthStr) return '';
  const mm = /^(\d{4})-(\d{2})/.exec(monthStr.trim());
  if (!mm) return monthStr.trim();
  return `${mm[2]}/${mm[1]}`;
};

const formatPenaltyTime12h = (timeStr?: string): string => {
  if (!timeStr) return '';
  const trimmed = String(timeStr).trim();
  if (/am|pm/i.test(trimmed)) return trimmed;
  const match = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(trimmed);
  if (!match) return trimmed;
  let hours = parseInt(match[1], 10);
  const minutes = match[2];
  if (isNaN(hours)) return trimmed;
  const period = hours >= 12 ? 'PM' : 'AM';
  hours = hours % 12;
  if (hours === 0) hours = 12;
  return `${String(hours).padStart(2, '0')}:${minutes} ${period}`;
};

export const getPeriodMeta = (
  periodType: EvaluationPeriodType,
  selectedDate: string,
  selectedMonth: string,
  selectedYear: string
): { periodKey: string; periodLabel: string; start?: string; end?: string } => {
  if (periodType === 'daily') {
    return {
      periodKey: selectedDate,
      periodLabel: `اليوم (${formatDateShort(selectedDate)})`,
    };
  }
  if (periodType === 'weekly') {
    const range = getWeekRangeForDate(selectedDate);
    return {
      periodKey: `${range.start}_${range.end}`,
      periodLabel: `الأسبوع الحالي (${formatDateShort(range.start)} - ${formatDateShort(range.end)})`,
      start: range.start,
      end: range.end,
    };
  }
  if (periodType === 'monthly') {
    const [y, m] = selectedMonth.split('-');
    return {
      periodKey: selectedMonth,
      periodLabel: `الشهر (${m}/${y})`,
    };
  }
  return {
    periodKey: selectedYear,
    periodLabel: `السنة (${selectedYear})`,
  };
};

const isDateInPeriod = (
  dateStr: string,
  periodType: EvaluationPeriodType,
  selectedDate: string,
  selectedMonth: string,
  selectedYear: string,
  weekRange: { start: string; end: string }
): boolean => {
  if (!dateStr) return false;
  let normalized = dateStr.trim();
  const dmy = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(normalized);
  if (dmy) {
    normalized = `${dmy[3]}-${dmy[2]}-${dmy[1]}`;
  }
  if (periodType === 'daily') return normalized === selectedDate;
  if (periodType === 'weekly') return normalized >= weekRange.start && normalized <= weekRange.end;
  if (periodType === 'monthly') return normalized.startsWith(selectedMonth);
  return normalized.startsWith(selectedYear);
};

const isSameDelegate = (a?: string, b?: string): boolean => {
  const na = normalizeEvalText(a).replace(/^(مندوب|المندوب)\s+/, '').trim();
  const nb = normalizeEvalText(b).replace(/^(مندوب|المندوب)\s+/, '').trim();
  if (!na || !nb) return false;
  if (na === nb) return true;
  if (na.length >= 4 && nb.length >= 4) {
    return na.includes(nb) || nb.includes(na);
  }
  return false;
};

const normalizeCustomerCode = (code?: string | null): string => {
  const s = String(code || '').trim().toLowerCase();
  if (!s || s === '0' || s === '-' || s === 'غير محدد') return '';
  return s;
};

const getUniqueRouteShops = (items: RouteItem[]): Array<{ code: string; nameNorm: string }> => {
  const seen = new Set<string>();
  const shops: Array<{ code: string; nameNorm: string }> = [];
  items.forEach((r) => {
    const code = normalizeCustomerCode(r.customerCode);
    const nameNorm = normalizeEvalText(r.customerName);
    const key = code ? `code::${code}` : nameNorm ? `name::${nameNorm}` : '';
    if (!key || seen.has(key)) return;
    seen.add(key);
    shops.push({ code, nameNorm });
  });
  return shops;
};

const countCoveredShops = (
  shops: Array<{ code: string; nameNorm: string }>,
  entries: SalesEntry[]
): number => {
  if (shops.length === 0 || entries.length === 0) return 0;
  const coveredCodes = new Set<string>();
  const coveredNames = new Set<string>();
  entries.forEach((e) => {
    if (e.status === 'cancelled') return;
    const code = normalizeCustomerCode(e.customerCode);
    const nameNorm = normalizeEvalText(e.customerName);
    if (code) coveredCodes.add(code);
    if (nameNorm) coveredNames.add(nameNorm);
  });

  let covered = 0;
  shops.forEach((s) => {
    if ((s.code && coveredCodes.has(s.code)) || (s.nameNorm && coveredNames.has(s.nameNorm))) {
      covered += 1;
    }
  });
  return covered;
};

/**
 * Computes how many bad points are automatically cancelled by good points:
 * - Every 10 good points cancels 3 bad points
 * - Every 5 remaining good points cancels 1 bad point
 */
export const calculateCancelledBadPoints = (
  rawGoodPoints: number,
  rawBadPoints: number
): { maxRemovableBadPoints: number; cancelledBadPoints: number; netBadPoints: number } => {
  const good = Math.max(0, Math.floor(rawGoodPoints));
  const bad = Math.max(0, Math.floor(rawBadPoints));
  const tens = Math.floor(good / 10);
  const fives = Math.floor((good % 10) / 5);
  const maxRemovableBadPoints = tens * 3 + fives * 1;
  const cancelledBadPoints = Math.min(bad, maxRemovableBadPoints);
  const netBadPoints = Math.max(0, bad - cancelledBadPoints);
  return { maxRemovableBadPoints, cancelledBadPoints, netBadPoints };
};

export const calculateNextEraseProgress = (
  rawGoodPoints: number
): {
  nextCancelMilestoneGoodPoints: number;
  goodPointsNeededForNextCancel: number;
  nextCancelGainBadPoints: number;
  progressInFivePct: number;
} => {
  const good = Math.max(0, Math.floor(rawGoodPoints));
  const nextMilestone = (Math.floor(good / 5) + 1) * 5;
  const needed = nextMilestone - good;
  const currentRemovable = Math.floor(good / 10) * 3 + Math.floor((good % 10) / 5);
  const nextRemovable =
    Math.floor(nextMilestone / 10) * 3 + Math.floor((nextMilestone % 10) / 5);
  const gain = Math.max(1, nextRemovable - currentRemovable);
  const progressInFivePct = Math.round(((good % 5) / 5) * 100);
  return {
    nextCancelMilestoneGoodPoints: nextMilestone,
    goodPointsNeededForNextCancel: needed,
    nextCancelGainBadPoints: gain,
    progressInFivePct,
  };
};

const parseHHMMToMinutes = (timeStr?: string, fallbackMinutes = 16 * 60 + 30): number => {
  if (!timeStr) return fallbackMinutes;
  const match = /^(\d{1,2}):(\d{1,2})/.exec(String(timeStr).trim());
  if (!match) return fallbackMinutes;
  const h = parseInt(match[1], 10);
  const m = parseInt(match[2], 10);
  if (isNaN(h) || isNaN(m) || h < 0 || h > 23 || m < 0 || m > 59) return fallbackMinutes;
  return h * 60 + m;
};

export const computeDelegatesEvaluation = (input: ComputeEvaluationInput): DelegateEvaluationSummary[] => {
  const {
    delegates,
    delegateAccounts = [],
    periodType,
    selectedDate,
    selectedMonth,
    selectedYear,
    salesEntries,
    productsList,
    routes,
    report11Targets,
    report11Config,
    delegateTargets,
    returnsList,
    returnsConfig,
    manualPoints,
    penaltiesList,
    completedTodayDelegates = [],
    autoLockTime,
    delegateCustomLockTimes = {},
    nowTimestamp = Date.now(),
  } = input;

  const baghdadToday = getBaghdadDateStr(nowTimestamp);
  const nowMinutesBaghdad = getBaghdadTimeMinutes(nowTimestamp)?.minutes ?? 0;
  const globalClosingMinutes = parseHHMMToMinutes(autoLockTime, 16 * 60 + 30);

  const weekRange = getWeekRangeForDate(selectedDate);
  const { periodKey, periodLabel } = getPeriodMeta(
    periodType,
    selectedDate,
    selectedMonth,
    selectedYear
  );

  // Build product unitsPerCarton lookup
  const unitsPerCartonByName = new Map<string, number>();
  productsList.forEach((p) => {
    const key = normalizeEvalText(p.productName);
    const upc = Number(p.unitsPerCarton) || 1;
    if (key) unitsPerCartonByName.set(key, upc > 0 ? upc : 1);
  });

  const workingDays = Math.max(1, Number(report11Config?.workingDays) || Number(returnsConfig?.workingDays) || 26);
  const returnsWorkingDays = Math.max(1, Math.min(31, Number(returnsConfig?.workingDays) || 26));
  const remainingDays = Math.max(1, Number(report11Config?.remainingDays) || 1);
  const allowedReturnPct = Number(returnsConfig?.allowedPercentage ?? 3);
  const returnStepKg = Math.max(1, Number(returnsConfig?.penaltyWeightStep) || 100);
  const penaltyAmountStepThousands = Number(returnsConfig?.penaltyAmountStep ?? 10);
  const allowedReturnInvoices = Math.max(0, Number(returnsConfig?.maxAllowedReturnInvoices) || 0);

  // Track dates in the selected period where company sales actually occurred (excludes holidays/Fridays)
  const activeCompanyDatesInPeriod = new Set<string>();
  const activeCompanyMonthsInYear = new Set<string>();
  salesEntries.forEach((e) => {
    if (e.status === 'cancelled') return;
    const ds = e.dateString || getBaghdadDateStr(e.timestamp);
    if (isDateInPeriod(ds, periodType, selectedDate, selectedMonth, selectedYear, weekRange)) {
      activeCompanyDatesInPeriod.add(ds);
    }
    if (ds && ds.startsWith(selectedYear)) {
      activeCompanyMonthsInYear.add(ds.slice(0, 7));
    }
  });
  const anyDelegateActiveSelectedDate = activeCompanyDatesInPeriod.has(selectedDate);

  // First pass: calculate metrics before cross-delegate cartons ranking
  const interimResults: DelegateEvaluationSummary[] = delegates.map((del) => {
    const delName = del.name;
    const goodReasons: PointReasonItem[] = [];
    const badReasons: PointReasonItem[] = [];

    // Determine if today's sales have ended for this specific delegate
    const hasCompletedToday = completedTodayDelegates.some(
      (c) =>
        isSameDelegate(c, delName) ||
        (del.code && normalizeEvalText(c) === normalizeEvalText(del.code))
    );
    let customLockInfo: {
      customTime?: string;
      durationMinutes?: number;
      expireAtTimestamp?: number;
      active: boolean;
    } | null = null;
    for (const [k, v] of Object.entries(delegateCustomLockTimes)) {
      if (v && v.active && isSameDelegate(k, delName)) {
        customLockInfo = v;
        break;
      }
    }
    let isPastSalesClosingForDel = nowMinutesBaghdad >= globalClosingMinutes;
    if (customLockInfo) {
      if (customLockInfo.expireAtTimestamp && customLockInfo.expireAtTimestamp > 0) {
        isPastSalesClosingForDel = nowTimestamp >= customLockInfo.expireAtTimestamp;
      } else if (customLockInfo.customTime) {
        isPastSalesClosingForDel =
          nowMinutesBaghdad >= parseHHMMToMinutes(customLockInfo.customTime, globalClosingMinutes);
      }
    }
    const todaySalesEnded = hasCompletedToday || isPastSalesClosingForDel;
    const todayStatusLabel = hasCompletedToday
      ? 'تم إنهاء مبيعات اليوم'
      : isPastSalesClosingForDel
      ? 'انتهى وقت المبيعات'
      : 'قيد العمل اليوم';

    // 1. Gather delegate sales entries in selected period & in selectedMonth
    const validSales = salesEntries.filter(
      (e) => e.status !== 'cancelled' && isSameDelegate(e.delegateName, delName)
    );

    const periodSales = validSales.filter((e) => {
      const ds = e.dateString || getBaghdadDateStr(e.timestamp);
      return isDateInPeriod(ds, periodType, selectedDate, selectedMonth, selectedYear, weekRange);
    });

    const todaySalesEntries = validSales.filter(
      (e) => (e.dateString || getBaghdadDateStr(e.timestamp)) === selectedDate
    );

    const selectedMonthSalesEntries = validSales.filter((e) =>
      (e.dateString || getBaghdadDateStr(e.timestamp)).startsWith(selectedMonth)
    );

    // 2. Targets & Sales Weights (Monthly & Daily)
    const delR11Targets = report11Targets.filter((t) => isSameDelegate(t.delegateName, delName));
    let monthlyTargetKg = delR11Targets.reduce((s, t) => s + (Number(t.monthlyTarget) || 0), 0);
    let monthlySalesKg = delR11Targets.reduce((s, t) => s + (Number(t.monthlySales) || 0), 0);

    const sumDelegateTargets = delegateTargets
      .filter((t) => isSameDelegate(t.delegateName, delName))
      .reduce((s, t) => s + (Number(t.dailyTargetWeightKg) || 0), 0);

    const fixedReturnsDailyTarget = (() => {
      const map = returnsConfig.dailyTargets || {};
      for (const [k, v] of Object.entries(map)) {
        if (isSameDelegate(k, delName) && Number(v) > 0) return Number(v);
      }
      return 0;
    })();

    if (monthlyTargetKg <= 0) {
      if (Number(del.monthlyTargetKg) > 0) {
        monthlyTargetKg = Number(del.monthlyTargetKg);
      } else if (sumDelegateTargets > 0) {
        monthlyTargetKg = sumDelegateTargets * workingDays;
      } else if (fixedReturnsDailyTarget > 0) {
        monthlyTargetKg = fixedReturnsDailyTarget * workingDays;
      }
    }

    if (monthlySalesKg <= 0) {
      monthlySalesKg = selectedMonthSalesEntries.reduce(
        (s, e) => s + (Number(e.totalWeightKg) || 0),
        0
      );
    }

    const remainingMonthly = Math.max(0, monthlyTargetKg - monthlySalesKg);
    let dailyTargetKg = remainingDays > 0 ? remainingMonthly / remainingDays : 0;
    if (dailyTargetKg <= 0) {
      if (sumDelegateTargets > 0) dailyTargetKg = sumDelegateTargets;
      else if (fixedReturnsDailyTarget > 0) dailyTargetKg = fixedReturnsDailyTarget;
      else if (monthlyTargetKg > 0) dailyTargetKg = monthlyTargetKg / workingDays;
    }

    const dailyBaseForPastDays =
      sumDelegateTargets > 0
        ? sumDelegateTargets
        : fixedReturnsDailyTarget > 0
        ? fixedReturnsDailyTarget
        : monthlyTargetKg > 0
        ? monthlyTargetKg / workingDays
        : dailyTargetKg;

    const dailySalesKg = todaySalesEntries.reduce(
      (s, e) => s + (Number(e.totalWeightKg) || 0),
      0
    );
    const periodWeightKg = periodSales.reduce((s, e) => s + (Number(e.totalWeightKg) || 0), 0);

    const dailyPct = dailyTargetKg > 0 ? (dailySalesKg / dailyTargetKg) * 100 : 0;
    const monthlyPct = monthlyTargetKg > 0 ? (monthlySalesKg / monthlyTargetKg) * 100 : 0;

    // 3. Cartons & Invoices in period
    const calcEntriesCartons = (entries: SalesEntry[]): number => {
      let sum = 0;
      entries.forEach((e) => {
        if (e.entryUnit === 'carton' && Number(e.enteredQuantity) > 0) {
          sum += Number(e.enteredQuantity);
        } else {
          const upc = unitsPerCartonByName.get(normalizeEvalText(e.productName)) || 1;
          sum += (Number(e.quantity) || 0) / upc;
        }
      });
      return Math.round(sum * 10) / 10;
    };

    let totalCartons = 0;
    const invoiceKeys = new Set<string>();
    const entriesByDay = new Map<string, SalesEntry[]>();

    periodSales.forEach((e) => {
      const ds = e.dateString || getBaghdadDateStr(e.timestamp);
      if (!entriesByDay.has(ds)) entriesByDay.set(ds, []);
      entriesByDay.get(ds)!.push(e);

      const invKey =
        e.invoiceId && String(e.invoiceId).trim()
          ? String(e.invoiceId).trim()
          : `${ds}_${e.customerCode || e.customerName}_${Math.floor((e.timestamp || 0) / 5000)}`;
      invoiceKeys.add(invKey);
    });

    totalCartons = calcEntriesCartons(periodSales);
    const totalInvoicesCount = invoiceKeys.size;

    // 4. Per-day Timing (Early < 8:00 AM, On-Time 8:00-9:00 AM, Late > 9:00 AM), Daily Weight % & Daily Cartons (> 400)
    let earlyDaysCount = 0;
    let onTimeDaysCount = 0;
    let lateDaysCount = 0;
    let below70DailyCount = 0;
    let above80DailyCount = 0;
    let latestFirstInvoiceTime: string | undefined;
    let todayFirstInvoiceTime: string | undefined;
    let todayTimingStatus: 'early' | 'on_time' | 'late' | 'none' = 'none';

    const sortedDays = Array.from(entriesByDay.keys()).sort();
    sortedDays.forEach((dayStr) => {
      const dayItems = entriesByDay.get(dayStr) || [];
      let earliestTs = Infinity;
      let dayWeight = 0;

      dayItems.forEach((item) => {
        if (item.timestamp && item.timestamp < earliestTs) {
          earliestTs = item.timestamp;
        }
        dayWeight += Number(item.totalWeightKg) || 0;
      });
      const dayCartons = calcEntriesCartons(dayItems);

      const isDayPointsLockedUntilEnd =
        dayStr > baghdadToday || (dayStr === baghdadToday && !todaySalesEnded);

      if (earliestTs < Infinity) {
        const timeInfo = getBaghdadTimeMinutes(earliestTs);
        if (timeInfo) {
          latestFirstInvoiceTime = timeInfo.formatted12h;
          if (dayStr === selectedDate) {
            todayFirstInvoiceTime = timeInfo.formatted12h;
            if (timeInfo.minutes < 8 * 60) todayTimingStatus = 'early';
            else if (timeInfo.minutes <= 9 * 60) todayTimingStatus = 'on_time';
            else todayTimingStatus = 'late';
          }

          if (!isDayPointsLockedUntilEnd) {
            const formattedDay = formatDateShort(dayStr);
            if (timeInfo.minutes < 8 * 60) {
              earlyDaysCount += 1;
              goodReasons.push({
                id: `early_${delName}_${dayStr}`,
                type: 'good',
                source: 'auto',
                points: 1,
                title: `نقطة مكافأة: إدخال فواتير مبكر قبل 8:00 ص (أول فاتورة ${timeInfo.formatted12h} • وزن اليوم ${formatWithCommas(Math.round(dayWeight))} كغم) بتاريخ ${formattedDay}`,
                dateString: dayStr,
              });
            } else if (timeInfo.minutes <= 9 * 60) {
              onTimeDaysCount += 1;
            } else {
              lateDaysCount += 1;
              badReasons.push({
                id: `late_${delName}_${dayStr}`,
                type: 'bad',
                source: 'auto',
                points: 1,
                title: `تأخير في إدخال أول فاتورة بعد الساعة 9:00 صباحاً (الساعة ${timeInfo.formatted12h}) بتاريخ ${formattedDay}`,
                dateString: dayStr,
              });
            }
          }
        }
      }

      if (!isDayPointsLockedUntilEnd) {
        const targetForDay = dayStr === selectedDate ? dailyTargetKg : dailyBaseForPastDays;
        if (targetForDay > 0) {
          const dayPct = (dayWeight / targetForDay) * 100;
          const formattedDay = formatDateShort(dayStr);
          if (dayPct < 70) {
            below70DailyCount += 1;
            badReasons.push({
              id: `daily_low_${delName}_${dayStr}`,
              type: 'bad',
              source: 'auto',
              points: 1,
              title: `الوزن اليومي أقل من 70% (${Math.round(dayPct)}% — ${formatWithCommas(Math.round(dayWeight))} من ${formatWithCommas(Math.round(targetForDay))} كغم) بتاريخ ${formattedDay}`,
              dateString: dayStr,
            });
          } else if (dayPct > 80) {
            above80DailyCount += 1;
            goodReasons.push({
              id: `daily_high_${delName}_${dayStr}`,
              type: 'good',
              source: 'auto',
              points: 1,
              title: `نقطة مكافأة: تحقيق أكثر من 80% من الوزن اليومي (${Math.round(dayPct)}% — ${formatWithCommas(Math.round(dayWeight))} من ${formatWithCommas(Math.round(targetForDay))} كغم) بتاريخ ${formattedDay}`,
              dateString: dayStr,
            });
          }
        }

        if (dayCartons > 400) {
          goodReasons.push({
            id: `cartons_daily_400_${delName}_${dayStr}`,
            type: 'good',
            source: 'auto',
            points: 1,
            title: `نقطة مكافأة: مبيعات الكراتين اليومية أكثر من 400 كارتون (${formatWithCommas(dayCartons)} كارتون) بتاريخ ${formatDateShort(dayStr)}`,
            dateString: dayStr,
          });
        }
      }
    });

    const isSelectedDatePointsReady =
      selectedDate < baghdadToday || (selectedDate === baghdadToday && todaySalesEnded);

    if (
      periodType === 'daily' &&
      sortedDays.length === 0 &&
      anyDelegateActiveSelectedDate &&
      dailyTargetKg > 0 &&
      isSelectedDatePointsReady
    ) {
      below70DailyCount += 1;
      badReasons.push({
        id: `daily_zero_${delName}_${selectedDate}`,
        type: 'bad',
        source: 'auto',
        points: 1,
        title: `الوزن اليومي 0% (أقل من 70% — 0 من ${formatWithCommas(Math.round(dailyTargetKg))} كغم لعدم تسجيل فواتير) بتاريخ ${formatDateShort(selectedDate)}`,
        dateString: selectedDate,
      });
    }

    // 5. Route Coverage Evaluation (Daily ±1 pt, Monthly ±5 pts)
    const delegateRoutes = routes.filter(
      (r) =>
        isSameDelegate(r.delegateName, delName) ||
        (del.code && r.delegateCode && String(r.delegateCode).trim().toLowerCase() === del.code.trim().toLowerCase())
    );

    const monthlyRouteShops = getUniqueRouteShops(delegateRoutes);
    const monthlyRouteTotalShops = monthlyRouteShops.length;
    const monthlyRouteCoveredShops = countCoveredShops(monthlyRouteShops, selectedMonthSalesEntries);
    const monthlyRouteCoveragePct =
      monthlyRouteTotalShops > 0
        ? Math.round((monthlyRouteCoveredShops / monthlyRouteTotalShops) * 100)
        : 0;

    // Selected-date route shops (for daily badge & summary display)
    const selectedDayNorm = getArabicWeekdayNormForDate(selectedDate);
    const selectedDateRouteItems = selectedDayNorm
      ? delegateRoutes.filter((r) => {
          const eff = normalizeEvalText(getEffectiveRouteDay(r));
          return eff && (eff.includes(selectedDayNorm) || selectedDayNorm.includes(eff));
        })
      : [];
    const dailyRouteShopsToday = getUniqueRouteShops(selectedDateRouteItems);
    const dailyRouteTotalShops = dailyRouteShopsToday.length;
    const dailyRouteCoveredShops = countCoveredShops(dailyRouteShopsToday, todaySalesEntries);
    const dailyRouteCoveragePct =
      dailyRouteTotalShops > 0
        ? Math.round((dailyRouteCoveredShops / dailyRouteTotalShops) * 100)
        : 0;

    // Evaluate daily route coverage across active days whose sales have ended
    let goodRouteDaysCount = 0;
    let poorRouteDaysCount = 0;
    const datesForRouteEval = new Set<string>(sortedDays);
    if (periodType === 'daily' && anyDelegateActiveSelectedDate) {
      datesForRouteEval.add(selectedDate);
    } else if (periodType === 'weekly' || periodType === 'monthly') {
      activeCompanyDatesInPeriod.forEach((ds) => datesForRouteEval.add(ds));
    }

    Array.from(datesForRouteEval)
      .sort()
      .forEach((dayStr) => {
        if (dayStr > baghdadToday || (dayStr === baghdadToday && !todaySalesEnded)) {
          return;
        }
        const dayNorm = getArabicWeekdayNormForDate(dayStr);
        if (!dayNorm) return;
        const dayRouteItems = delegateRoutes.filter((r) => {
          const eff = normalizeEvalText(getEffectiveRouteDay(r));
          return eff && (eff.includes(dayNorm) || dayNorm.includes(eff));
        });
        const dayRouteShops = getUniqueRouteShops(dayRouteItems);
        if (dayRouteShops.length === 0) return;

        const dayEntries = entriesByDay.get(dayStr) || [];
        const coveredCount = countCoveredShops(dayRouteShops, dayEntries);
        const covPct = Math.round((coveredCount / dayRouteShops.length) * 100);

        if (covPct >= 80) {
          goodRouteDaysCount += 1;
          goodReasons.push({
            id: `route_daily_good_${delName}_${dayStr}`,
            type: 'good',
            source: 'auto',
            points: 1,
            title: `نقطة مكافأة: تغطية المسار اليومي بنسبة ${covPct}% (${coveredCount}/${dayRouteShops.length} زبون) بتاريخ ${formatDateShort(dayStr)}`,
            dateString: dayStr,
          });
        } else if (covPct <= 50) {
          poorRouteDaysCount += 1;
          badReasons.push({
            id: `route_daily_bad_${delName}_${dayStr}`,
            type: 'bad',
            source: 'auto',
            points: 1,
            title: `انخفاض تغطية المسار اليومي إلى ${covPct}% (50% أو أقل: ${coveredCount}/${dayRouteShops.length} زبون) بتاريخ ${formatDateShort(dayStr)}`,
            dateString: dayStr,
          });
        }
      });

    // Monthly route coverage rule (+5 reward points if >= 80%, +5 bad points if <= 50%)
    if (monthlyRouteTotalShops > 0) {
      if (periodType === 'monthly') {
        const hasCompanyActivityThisMonth = activeCompanyDatesInPeriod.size > 0;
        const monthFormatted = formatMonthShort(selectedMonth);
        if (monthlyRouteCoveragePct >= 80) {
          goodReasons.push({
            id: `route_monthly_good_${delName}_${selectedMonth}`,
            type: 'good',
            source: 'auto',
            points: 5,
            title: `نقطة مكافأة: تغطية المسار الشهري لشهر (${monthFormatted}) بنسبة ${monthlyRouteCoveragePct}% (${monthlyRouteCoveredShops}/${monthlyRouteTotalShops} زبون)`,
            dateString: selectedMonth,
          });
        } else if (hasCompanyActivityThisMonth && monthlyRouteCoveragePct <= 50) {
          badReasons.push({
            id: `route_monthly_bad_${delName}_${selectedMonth}`,
            type: 'bad',
            source: 'auto',
            points: 5,
            title: `تغطية المسار الشهري ${monthlyRouteCoveragePct}% فقط (50% أو أقل: ${monthlyRouteCoveredShops}/${monthlyRouteTotalShops} زبون) لشهر (${monthFormatted})`,
            dateString: selectedMonth,
          });
        }
      } else if (periodType === 'yearly') {
        Array.from(activeCompanyMonthsInYear)
          .sort()
          .forEach((monthKey) => {
            const monthSalesForDel = validSales.filter((e) =>
              (e.dateString || getBaghdadDateStr(e.timestamp)).startsWith(monthKey)
            );
            const cov = countCoveredShops(monthlyRouteShops, monthSalesForDel);
            const covPct = Math.round((cov / monthlyRouteTotalShops) * 100);
            const monthFormatted = formatMonthShort(monthKey);
            if (covPct >= 80) {
              goodReasons.push({
                id: `route_monthly_good_${delName}_${monthKey}`,
                type: 'good',
                source: 'auto',
                points: 5,
                title: `نقطة مكافأة: تغطية المسار الشهري لشهر (${monthFormatted}) بنسبة ${covPct}% (${cov}/${monthlyRouteTotalShops} زبون)`,
                dateString: monthKey,
              });
            } else if (covPct <= 50) {
              badReasons.push({
                id: `route_monthly_bad_${delName}_${monthKey}`,
                type: 'bad',
                source: 'auto',
                points: 5,
                title: `تغطية المسار الشهري لشهر (${monthFormatted}) ${covPct}% فقط (50% أو أقل: ${cov}/${monthlyRouteTotalShops} زبون)`,
                dateString: monthKey,
              });
            }
          });
      }
    }

    // 6. Monthly Weight Achievement Check
    if (monthlyTargetKg > 0 && (periodType !== 'daily' || monthlySalesKg > 0)) {
      const monthFormatted = formatMonthShort(selectedMonth);
      if (monthlyPct < 70) {
        badReasons.push({
          id: `monthly_low_${delName}_${selectedMonth}`,
          type: 'bad',
          source: 'auto',
          points: 2,
          title: `الإنجاز الشهري أقل من 70% (${Math.round(monthlyPct)}% — ${formatWithCommas(Math.round(monthlySalesKg))} من ${formatWithCommas(Math.round(monthlyTargetKg))} كغم) لشهر (${monthFormatted})`,
          dateString: selectedMonth,
        });
      } else if (monthlyPct > 80) {
        goodReasons.push({
          id: `monthly_high_${delName}_${selectedMonth}`,
          type: 'good',
          source: 'auto',
          points: 2,
          title: `نقطة مكافأة: تحقيق أكثر من 80% من الوزن الشهري (${Math.round(monthlyPct)}% — ${formatWithCommas(Math.round(monthlySalesKg))} من ${formatWithCommas(Math.round(monthlyTargetKg))} كغم) لشهر (${monthFormatted})`,
          dateString: selectedMonth,
        });
      }
    }

    // 6b. Monthly Cartons Target (> 1,000 Cartons -> +2 reward points)
    if (periodType === 'monthly') {
      const selectedMonthCartons = calcEntriesCartons(selectedMonthSalesEntries);
      if (selectedMonthCartons > 1000) {
        goodReasons.push({
          id: `cartons_monthly_1000_${delName}_${selectedMonth}`,
          type: 'good',
          source: 'auto',
          points: 2,
          title: `نقطة مكافأة: مبيعات الكراتين الشهرية أكثر من 1,000 كارتون (${formatWithCommas(selectedMonthCartons)} كارتون) لشهر (${formatMonthShort(selectedMonth)})`,
          dateString: selectedMonth,
        });
      }
    } else if (periodType === 'yearly') {
      Array.from(activeCompanyMonthsInYear)
        .sort()
        .forEach((monthKey) => {
          const monthSalesForDel = validSales.filter((e) =>
            (e.dateString || getBaghdadDateStr(e.timestamp)).startsWith(monthKey)
          );
          const monthCartons = calcEntriesCartons(monthSalesForDel);
          if (monthCartons > 1000) {
            goodReasons.push({
              id: `cartons_monthly_1000_${delName}_${monthKey}`,
              type: 'good',
              source: 'auto',
              points: 2,
              title: `نقطة مكافأة: مبيعات الكراتين الشهرية أكثر من 1,000 كارتون (${formatWithCommas(monthCartons)} كارتون) لشهر (${formatMonthShort(monthKey)})`,
              dateString: monthKey,
            });
          }
        });
    }

    // 7. Returns Weight & Return Invoices Count Check (Synced 1:1 with ReturnsScreen per delegate)
    const exactRetItem = returnsList.find(
      (r) => normalizeEvalText(r.delegateName) === normalizeEvalText(delName)
    );
    const retItem = exactRetItem || returnsList.find((r) => isSameDelegate(r.delegateName, delName));
    const actualReturnKg = Number((Number(retItem?.monthlyReturnedWeightKg) || 0).toFixed(0));
    const returnInvoicesCount = Number(retItem?.shopsCount) || 0;

    // Resolve delegate's fixed daily target identically to ReturnsScreen.tsx
    let returnsDailyTargetKg = 0;
    const returnsMap = returnsConfig.dailyTargets || {};
    if (returnsMap[delName] !== undefined && Number(returnsMap[delName]) >= 0) {
      returnsDailyTargetKg = Number(returnsMap[delName]);
    } else {
      let foundInMap = false;
      const normDel = normalizeEvalText(delName);
      for (const [k, v] of Object.entries(returnsMap)) {
        if (normalizeEvalText(k) === normDel && Number(v) >= 0) {
          returnsDailyTargetKg = Number(v);
          foundInMap = true;
          break;
        }
      }
      if (!foundInMap) {
        if (sumDelegateTargets > 0) {
          returnsDailyTargetKg = Math.round(sumDelegateTargets);
        } else {
          const matchingAcc = delegateAccounts.find((a) =>
            isSameDelegate(a.delegateName, delName)
          );
          if (matchingAcc && Number(matchingAcc.monthlyTargetKg) > 0) {
            returnsDailyTargetKg = Math.round(Number(matchingAcc.monthlyTargetKg) / 26);
          } else if (Number(del.monthlyTargetKg) > 0) {
            returnsDailyTargetKg = Math.round(Number(del.monthlyTargetKg) / 26);
          }
        }
      }
    }

    const returnsMonthlyTargetKg = Math.round(returnsDailyTargetKg * returnsWorkingDays);
    const allowedReturnKg = Number(
      (returnsMonthlyTargetKg * (allowedReturnPct / 100)).toFixed(0)
    );
    const returnsDiffKg = Number((actualReturnKg - allowedReturnKg).toFixed(0));
    const finePerStep =
      penaltyAmountStepThousands >= 0 ? penaltyAmountStepThousands * 1000 : 10000;
    const returnsMoneyPenaltyAmount =
      returnsDiffKg >= returnStepKg
        ? Math.floor(returnsDiffKg / returnStepKg) * finePerStep
        : 0;

    let isReturnsOverLimit = false;
    const returnsMonthFormatted = formatMonthShort(selectedMonth);
    if (allowedReturnKg > 0 && actualReturnKg > allowedReturnKg) {
      isReturnsOverLimit = true;
      const excessKg = Math.round(actualReturnKg - allowedReturnKg);
      const extraPoints = 1 + Math.min(2, Math.floor(excessKg / returnStepKg));
      badReasons.push({
        id: `returns_weight_${delName}_${selectedMonth}`,
        type: 'bad',
        source: 'auto',
        points: extraPoints,
        title: `تجاوز الوزن الراجع المسموح (${formatWithCommas(actualReturnKg)} كغم من أصل ${formatWithCommas(allowedReturnKg)} كغم — زيادة ${formatWithCommas(excessKg)} كغم في صفحة الراجع) لشهر (${returnsMonthFormatted})`,
        dateString: selectedMonth,
      });
    }

    if (allowedReturnInvoices > 0 && returnInvoicesCount > allowedReturnInvoices) {
      isReturnsOverLimit = true;
      badReasons.push({
        id: `returns_count_${delName}_${selectedMonth}`,
        type: 'bad',
        source: 'auto',
        points: 1,
        title: `تجاوز عدد محلات/فواتير الراجع المسموح (${returnInvoicesCount} محل من أصل ${allowedReturnInvoices} مسموح) لشهر (${returnsMonthFormatted})`,
        dateString: selectedMonth,
      });
    }

    // 8. Manual Points in period
    const delManualPoints = manualPoints.filter(
      (mp) =>
        isSameDelegate(mp.delegateName, delName) &&
        isDateInPeriod(mp.dateString, periodType, selectedDate, selectedMonth, selectedYear, weekRange)
    );
    delManualPoints.forEach((mp) => {
      const pts = Math.max(1, Math.round(Number(mp.points) || 1));
      const formattedMpDate = formatDateShort(mp.dateString);
      if (mp.pointType === 'good') {
        goodReasons.push({
          id: mp.id,
          type: 'good',
          source: 'manual',
          points: pts,
          title: `نقطة مكافأة إدارية: ${mp.reason}${formattedMpDate ? ` بتاريخ ${formattedMpDate}` : ''}`,
          dateString: mp.dateString,
        });
      } else {
        badReasons.push({
          id: mp.id,
          type: 'bad',
          source: 'manual',
          points: pts,
          title: `مخالفة إدارية: ${mp.reason}${formattedMpDate ? ` بتاريخ ${formattedMpDate}` : ''}`,
          dateString: mp.dateString,
        });
      }
    });

    // 9. Monetary & Administrative Penalties in period (automatically deducted in bad points)
    const delPenalties = penaltiesList.filter((p) => {
      const matchesDelegate =
        isSameDelegate(p.delegateName, delName) ||
        Boolean(
          del.code &&
            p.delegateCode &&
            normalizeEvalText(p.delegateCode) === normalizeEvalText(del.code)
        );
      if (!matchesDelegate) return false;
      const penDate =
        (p.penaltyDate || '').trim() || (p.createdAt ? getBaghdadDateStr(p.createdAt) : '');
      return isDateInPeriod(penDate, periodType, selectedDate, selectedMonth, selectedYear, weekRange);
    });
    let penaltiesDeductedPoints = 0;
    delPenalties.forEach((p) => {
      const amountVal = Number(p.amount) || 0;
      const penDate =
        (p.penaltyDate || '').trim() || (p.createdAt ? getBaghdadDateStr(p.createdAt) : '');
      const penaltyPoints =
        p.negativePoints !== undefined && !isNaN(Number(p.negativePoints))
          ? Math.max(0, Math.round(Number(p.negativePoints)))
          : 1;
      penaltiesDeductedPoints += penaltyPoints;
      if (penaltyPoints <= 0) return;

      const reasonText = String(p.reason || 'مخالفة إدارية/مالية').trim();
      const formattedTime = formatPenaltyTime12h(p.penaltyTime);
      const notesText = p.notes ? String(p.notes).trim() : '';
      const amountLabel = amountVal > 0 ? `${formatWithCommas(amountVal)} د.ع` : '';

      badReasons.push({
        id: `penalty_${p.id}`,
        type: 'bad',
        source: 'penalty',
        points: penaltyPoints,
        title: `خصم تلقائي بسبب غرامة: ${reasonText}${amountLabel ? ` (${amountLabel})` : ''}`,
        dateString: penDate,
        deductionReason: reasonText,
        penaltyAmount: amountVal > 0 ? amountVal : undefined,
        penaltyTime: formattedTime || undefined,
        penaltyNotes: notesText || undefined,
      });
    });

    return {
      delegateName: delName,
      delegateCode: del.code,
      periodType,
      periodKey,
      periodLabel,
      activeDaysCount: sortedDays.length,
      earlyDaysCount,
      onTimeDaysCount,
      lateDaysCount,
      latestFirstInvoiceTime,
      todayFirstInvoiceTime,
      todayTimingStatus,
      todaySalesEnded,
      todayStatusLabel,
      periodWeightKg: Math.round(periodWeightKg),
      dailyTargetKg: Math.round(dailyTargetKg),
      dailySalesKg: Math.round(dailySalesKg),
      dailyPct: Math.round(dailyPct),
      monthlyTargetKg: Math.round(monthlyTargetKg),
      monthlySalesKg: Math.round(monthlySalesKg),
      monthlyPct: Math.round(monthlyPct),
      below70DailyCount,
      above80DailyCount,
      dailyRouteTotalShops,
      dailyRouteCoveredShops,
      dailyRouteCoveragePct,
      monthlyRouteTotalShops,
      monthlyRouteCoveredShops,
      monthlyRouteCoveragePct,
      goodRouteDaysCount,
      poorRouteDaysCount,
      totalCartons,
      totalInvoicesCount,
      cartonsRank: 0,
      returnsDailyTargetKg: Math.round(returnsDailyTargetKg),
      returnsMonthlyTargetKg,
      actualReturnKg,
      allowedReturnKg,
      returnsDiffKg,
      returnsMoneyPenaltyAmount,
      returnInvoicesCount,
      allowedReturnInvoices,
      isReturnsOverLimit,
      penaltiesCount: delPenalties.length,
      penaltiesTotalAmount: delPenalties.reduce((s, p) => s + (Number(p.amount) || 0), 0),
      penaltiesDeductedPoints,
      rawGoodPoints: 0,
      rawBadPoints: 0,
      cancelledBadPoints: 0,
      maxRemovableBadPoints: 0,
      netBadPoints: 0,
      nextCancelMilestoneGoodPoints: 5,
      goodPointsNeededForNextCancel: 5,
      nextCancelGainBadPoints: 1,
      progressInFivePct: 0,
      rewardPoints: 0,
      goodReasons,
      badReasons,
      evaluationScore: 0,
      gradeLabel: '',
      needsImprovementAlert: false,
    };
  });

  // Second pass: Rank cartons sold & award cartons reward/good points, then finalize cancellation & score
  const cartonsSorted = [...interimResults]
    .filter((r) => r.totalCartons > 0)
    .sort((a, b) => b.totalCartons - a.totalCartons);

  const avgCartons =
    cartonsSorted.length > 0
      ? cartonsSorted.reduce((s, r) => s + r.totalCartons, 0) / cartonsSorted.length
      : 0;

  const finalResults = interimResults.map((row) => {
    const rankIdx = cartonsSorted.findIndex((c) => c.delegateName === row.delegateName);
    const cartonsRank = rankIdx >= 0 ? rankIdx + 1 : 0;

    // On daily view for today, only award cartons rank points once that delegate finishes sales or closing time ends
    const canAwardCartonsPoints =
      !(row.periodType === 'daily' && selectedDate >= baghdadToday && !row.todaySalesEnded);

    let cartonsBonusRewards = 0;
    const cartonsPeriodDateKey =
      row.periodType === 'daily'
        ? selectedDate
        : row.periodType === 'weekly'
        ? weekRange.end
        : row.periodType === 'monthly'
        ? selectedMonth
        : selectedYear;

    if (canAwardCartonsPoints) {
      if (cartonsRank === 1 && row.totalCartons > 0) {
        cartonsBonusRewards = 30;
        row.goodReasons.push({
          id: `cartons_rank1_${row.delegateName}_${row.periodKey}`,
          type: 'good',
          source: 'auto',
          points: 3,
          title: `نقطة مكافأة: المركز الأول في مبيعات الكراتين (${formatWithCommas(row.totalCartons)} كارتون عبر ${row.totalInvoicesCount} فاتورة) في ${row.periodLabel}`,
          dateString: cartonsPeriodDateKey,
        });
      } else if (cartonsRank === 2 && row.totalCartons > 0) {
        cartonsBonusRewards = 20;
        row.goodReasons.push({
          id: `cartons_rank2_${row.delegateName}_${row.periodKey}`,
          type: 'good',
          source: 'auto',
          points: 2,
          title: `نقطة مكافأة: المركز الثاني في مبيعات الكراتين (${formatWithCommas(row.totalCartons)} كارتون عبر ${row.totalInvoicesCount} فاتورة) في ${row.periodLabel}`,
          dateString: cartonsPeriodDateKey,
        });
      } else if ((cartonsRank === 3 || (avgCartons > 0 && row.totalCartons > avgCartons)) && row.totalCartons > 0) {
        cartonsBonusRewards = 10;
        row.goodReasons.push({
          id: `cartons_top_${row.delegateName}_${row.periodKey}`,
          type: 'good',
          source: 'auto',
          points: 1,
          title: `نقطة مكافأة: مبيعات كراتين مرتفعة فوق المعدل (${formatWithCommas(row.totalCartons)} كارتون مقارنة بمعدل ${formatWithCommas(Math.round(avgCartons))} كارتون) في ${row.periodLabel}`,
          dateString: cartonsPeriodDateKey,
        });
      }
    }

    // Sort reasons chronologically (newest date first, stable fallback by title) so repeated-type rules always show clear distinct dates
    const sortByDateDesc = (a: PointReasonItem, b: PointReasonItem) => {
      const da = a.dateString || '';
      const db = b.dateString || '';
      if (da !== db) return db.localeCompare(da);
      return a.title.localeCompare(b.title, 'ar');
    };
    row.goodReasons.sort(sortByDateDesc);
    row.badReasons.sort(sortByDateDesc);

    const rawGoodPoints = row.goodReasons.reduce((s, r) => s + r.points, 0);
    const rawBadPoints = row.badReasons.reduce((s, r) => s + r.points, 0);
    const { maxRemovableBadPoints, cancelledBadPoints, netBadPoints } =
      calculateCancelledBadPoints(rawGoodPoints, rawBadPoints);
    const {
      nextCancelMilestoneGoodPoints,
      goodPointsNeededForNextCancel,
      nextCancelGainBadPoints,
      progressInFivePct,
    } = calculateNextEraseProgress(rawGoodPoints);

    const rewardPoints = rawGoodPoints * 10 + cartonsBonusRewards;

    // Score calculation (0..100)
    const primaryWeightPct =
      row.periodType === 'daily'
        ? row.dailyPct
        : row.monthlyTargetKg > 0
        ? row.monthlyPct
        : row.dailyPct;
    const weightContribution = Math.min(20, Math.round((Math.min(primaryWeightPct, 125) / 100) * 16));
    const goodContribution = Math.min(15, rawGoodPoints * 2);
    const badDeduction = Math.min(65, netBadPoints * 7);
    const baseScore = row.activeDaysCount > 0 || row.monthlySalesKg > 0 ? 65 : 55;
    const evaluationScore = Math.max(
      0,
      Math.min(100, baseScore + weightContribution + goodContribution - badDeduction)
    );

    const gradeLabel =
      evaluationScore >= 90
        ? 'ممتاز'
        : evaluationScore >= 80
        ? 'جيد جداً'
        : evaluationScore >= 70
        ? 'جيد'
        : evaluationScore >= 55
        ? 'يحتاج متابعة'
        : 'ضعيف - يحتاج تحسين';

    return {
      ...row,
      cartonsRank,
      rawGoodPoints,
      rawBadPoints,
      cancelledBadPoints,
      maxRemovableBadPoints,
      netBadPoints,
      nextCancelMilestoneGoodPoints,
      goodPointsNeededForNextCancel,
      nextCancelGainBadPoints,
      progressInFivePct,
      rewardPoints,
      evaluationScore,
      gradeLabel,
      needsImprovementAlert: netBadPoints >= 5,
    };
  });

  // Sort highest evaluationScore first, tie-break by rewardPoints then totalCartons
  return finalResults.sort((a, b) => {
    if (b.evaluationScore !== a.evaluationScore) return b.evaluationScore - a.evaluationScore;
    if (b.rewardPoints !== a.rewardPoints) return b.rewardPoints - a.rewardPoints;
    return b.totalCartons - a.totalCartons;
  });
};
