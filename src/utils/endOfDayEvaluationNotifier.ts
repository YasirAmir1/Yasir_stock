import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  setDoc,
  where,
} from 'firebase/firestore';
import { db } from '../lib/firebase';
import { cleanFirestoreData, isGlobalQuotaExceeded, logFirestoreErrorGracefully } from '../lib/firestoreUtils';
import {
  DelegateEvaluationSummary,
  EvaluationReturnsConfig,
  computeDelegatesEvaluation,
  formatDateShort,
  getBaghdadDateStr,
  normalizeEvalText,
} from './evaluationEngine';
import { formatWithCommas } from './numberUtils';
import {
  parseClosingScheduleFromDoc,
  getEffectiveClosingForDate,
} from './closingSchedule';
import { safeSetItem } from './safeStorage';
import {
  DelegateAccount,
  DelegatePenalty,
  DelegateTarget,
  EvaluationAlertLog,
  EvaluationPointEntry,
  MonthlyDelegateReturn,
  ProductItem,
  Report11CategoryTarget,
  Report11Config,
  RouteItem,
  SalesEntry,
} from '../types';

export interface DailyStandingRecord {
  id: string;
  date: string;
  delegateName: string;
  delegateCode?: string;
  evaluationScore: number;
  gradeLabel: string;
  dailyPct: number;
  dailySalesKg: number;
  dailyTargetKg: number;
  totalCartons: number;
  totalInvoicesCount: number;
  rawGoodPoints: number;
  rawBadPoints: number;
  cancelledBadPoints: number;
  netBadPoints: number;
  updatedAt: number;
}

const STANDINGS_COLLECTION = 'evaluation_daily_standings';
const ALERTS_LOG_COLLECTION = 'evaluation_alerts_log';

const makeSafeKey = (val: string): string =>
  normalizeEvalText(val)
    .replace(/\s+/g, '_')
    .replace(/[^a-z0-9_\u0600-\u06FF]/gi, '')
    .slice(0, 60) || 'delegate';

export const buildDailyReportNotificationText = (
  summary: DelegateEvaluationSummary,
  dateStr: string
): string => {
  const formattedDate = formatDateShort(dateStr);
  const routeText =
    summary.dailyRouteTotalShops > 0
      ? `${summary.dailyRouteCoveragePct}% (${summary.dailyRouteCoveredShops}/${summary.dailyRouteTotalShops} زبون)`
      : 'لا يوجد مسار مجدول';
  const penaltyLine =
    summary.penaltiesCount > 0
      ? `• الغرامات المسجلة: ${summary.penaltiesCount} غرامة (${formatWithCommas(summary.penaltiesTotalAmount)} د.ع — خصم تلقائي -${summary.penaltiesDeductedPoints} سلبية)`
      : null;

  return [
    `ملخص تقييمك وأدائك ليوم (${formattedDate}):`,
    `• التقييم العام: ${summary.evaluationScore}% (${summary.gradeLabel})`,
    `• مبيعات الوزن: ${formatWithCommas(summary.dailySalesKg)} من أصل ${formatWithCommas(summary.dailyTargetKg)} كغم (${summary.dailyPct}%)`,
    `• الكراتين والفواتير: ${formatWithCommas(summary.totalCartons)} كارتون (${summary.totalInvoicesCount} فاتورة)`,
    `• تغطية المسار: ${routeText}`,
    `• أول فاتورة مسجلة: ${summary.todayFirstInvoiceTime || 'لا توجد فواتير مسجلة'}`,
    penaltyLine,
    `• رصيد النقاط: +${summary.rawGoodPoints} مكافأة · -${summary.rawBadPoints} سلبية · محذوفة ${summary.cancelledBadPoints} · الصافي ${summary.netBadPoints}`,
    summary.netBadPoints > 0
      ? `💡 لمسح نقطة سلبية إضافية: تبقّت لك ${summary.goodPointsNeededForNextCancel} نقطة مكافأة.`
      : `✨ سجلّك نظيف ومتوازن — واصل هذا الالتزام غداً.`,
  ]
    .filter(Boolean)
    .join('\n');
};

export const buildBestDelegateTodayText = (
  best: {
    delegateName: string;
    evaluationScore: number;
    gradeLabel?: string;
    dailyPct?: number;
    totalCartons?: number;
  },
  dateStr: string
): string => {
  const formattedDate = formatDateShort(dateStr);
  const gradeText = best.gradeLabel ? ` · التقدير: ${best.gradeLabel}` : '';
  return [
    `نبارك للمندوب المتألق (${best.delegateName}) تصدّره قائمة أفضل مندوب اليوم (${formattedDate}).`,
    `• التقييم اليومي: ${best.evaluationScore}%${gradeText}`,
    `• المبيعات والإنجاز: ${formatWithCommas(best.totalCartons || 0)} كارتون · ${best.dailyPct ?? 0}% من الهدف`,
    `شكراً على تميّزك والتزامك الميداني، ونتمنى لجميع الزملاء دوام التقدم والمنافسة الإيجابية.`,
  ].join('\n');
};

const getLocalJson = <T>(key: string, fallback: T): T => {
  try {
    const raw = localStorage.getItem(key);
    if (raw) return JSON.parse(raw) as T;
  } catch {}
  return fallback;
};

export interface RuntimeEvaluationContextData {
  returnsList: MonthlyDelegateReturn[];
  returnsConfig: EvaluationReturnsConfig;
  manualPoints: EvaluationPointEntry[];
  penaltiesList: DelegatePenalty[];
  completedTodayDelegates: string[];
  autoLockTime: string;
  delegateCustomLockTimes: Record<
    string,
    { customTime?: string; durationMinutes?: number; expireAtTimestamp?: number; active: boolean }
  >;
}

export const loadRuntimeEvaluationExtras = async (
  baghdadToday: string
): Promise<RuntimeEvaluationContextData> => {
  const returnsList = getLocalJson<MonthlyDelegateReturn[]>('app_monthly_delegate_returns', []);
  const returnsConfig: EvaluationReturnsConfig = {
    workingDays: Number(localStorage.getItem('app_returns_working_days')) || 26,
    allowedPercentage: Number(localStorage.getItem('app_returns_allowed_percentage')) || 3,
    penaltyWeightStep: Number(localStorage.getItem('app_returns_penalty_weight_step')) || 100,
    penaltyAmountStep: Number(localStorage.getItem('app_returns_penalty_amount_step')) || 10,
    maxAllowedReturnInvoices: Number(localStorage.getItem('app_returns_max_invoices')) || 0,
    dailyTargets: getLocalJson<Record<string, number>>('app_returns_daily_targets', {}),
  };
  const manualPoints = getLocalJson<EvaluationPointEntry[]>('app_eval_manual_points_v1', []);
  let penaltiesList = getLocalJson<DelegatePenalty[]>('app_delegate_penalties_v1', []);

  let completedTodayDelegates: string[] = [];
  let autoLockTime = '16:30';
  const delegateCustomLockTimes: RuntimeEvaluationContextData['delegateCustomLockTimes'] = {};

  const isBrowserOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
  if (isGlobalQuotaExceeded() || isBrowserOffline) {
    return {
      returnsList,
      returnsConfig,
      manualPoints,
      penaltiesList,
      completedTodayDelegates,
      autoLockTime,
      delegateCustomLockTimes,
    };
  }

  const utcToday = new Date().toISOString().split('T')[0];

  try {
    const results = await Promise.allSettled([
      getDocs(query(collection(db, 'daily_sales_completion'), limit(50))),
      getDoc(doc(db, 'settings', 'auto_lock_time')),
      getDocs(query(collection(db, 'delegate_custom_lock_times'), limit(50))),
      getDoc(doc(db, 'app_settings', 'returns_config')),
      getDocs(query(collection(db, 'delegate_penalties'), limit(300))),
    ]);

    const [compRes, lockRes, customRes, retCfgRes, penRes] = results;

    if (compRes.status === 'fulfilled') {
      const completedSet = new Set<string>();
      compRes.value.forEach((d) => {
        const data = d.data() || {};
        const ds = String(data.date || '');
        if ((ds === baghdadToday || ds === utcToday) && data.delegate) {
          completedSet.add(String(data.delegate));
        }
      });
      completedTodayDelegates = Array.from(completedSet);
    } else {
      logFirestoreErrorGracefully(compRes.reason, 'Eval-runtime-extras');
    }

    if (lockRes.status === 'fulfilled') {
      if (lockRes.value.exists()) {
        const parsed = parseClosingScheduleFromDoc(lockRes.value.data(), '16:30');
        const eff = getEffectiveClosingForDate(parsed);
        autoLockTime = eff.enabled && eff.time ? eff.time : '';
      }
    } else {
      logFirestoreErrorGracefully(lockRes.reason, 'Eval-runtime-extras');
    }

    if (customRes.status === 'fulfilled') {
      customRes.value.forEach((d) => {
        const data = d.data() || {};
        const ds = String(data.date || '');
        if ((ds === baghdadToday || ds === utcToday) && data.delegate && data.active !== false) {
          delegateCustomLockTimes[String(data.delegate)] = {
            customTime: data.customTime ? String(data.customTime) : undefined,
            durationMinutes: Number(data.durationMinutes) || 0,
            expireAtTimestamp: Number(data.expireAtTimestamp) || 0,
            active: true,
          };
        }
      });
    } else {
      logFirestoreErrorGracefully(customRes.reason, 'Eval-runtime-extras');
    }

    if (retCfgRes.status === 'fulfilled') {
      if (retCfgRes.value.exists()) {
        const cfg = retCfgRes.value.data() || {};
        returnsConfig.workingDays = Number(cfg.workingDays) || returnsConfig.workingDays;
        if (cfg.allowedPercentage !== undefined) {
          returnsConfig.allowedPercentage = Number(cfg.allowedPercentage);
        }
        returnsConfig.penaltyWeightStep =
          Number(cfg.penaltyWeightStep) || returnsConfig.penaltyWeightStep;
        if (cfg.penaltyAmountStep !== undefined) {
          returnsConfig.penaltyAmountStep = Number(cfg.penaltyAmountStep);
        }
        if (cfg.maxAllowedReturnInvoices !== undefined) {
          returnsConfig.maxAllowedReturnInvoices = Number(cfg.maxAllowedReturnInvoices) || 0;
        }
        if (cfg.dailyTargets || cfg.customDailyTargets) {
          returnsConfig.dailyTargets = cfg.dailyTargets || cfg.customDailyTargets;
        }
      }
    } else {
      logFirestoreErrorGracefully(retCfgRes.reason, 'Eval-runtime-extras');
    }

    if (penRes.status === 'fulfilled') {
      if (!penRes.value.empty) {
        penaltiesList = penRes.value.docs.map((d) => ({ id: d.id, ...d.data() } as DelegatePenalty));
      }
    } else {
      logFirestoreErrorGracefully(penRes.reason, 'Eval-runtime-extras');
    }
  } catch (err) {
    logFirestoreErrorGracefully(err, 'Eval-runtime-extras');
  }

  return {
    returnsList,
    returnsConfig,
    manualPoints,
    penaltiesList,
    completedTodayDelegates,
    autoLockTime,
    delegateCustomLockTimes,
  };
};

/**
 * Upserts the delegate's daily standing record & sends their targeted daily report/evaluation notification
 * (at most once per day unless force=true).
 */
export const sendPersonalDailyReportNotification = async (
  summary: DelegateEvaluationSummary,
  baghdadToday: string,
  options?: { force?: boolean; customTitle?: string; customText?: string }
): Promise<boolean> => {
  if (isGlobalQuotaExceeded() || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
    return false;
  }
  const delKey = makeSafeKey(summary.delegateName);
  const reportNotifId = `eod_report_${baghdadToday}_${delKey}`;
  const sentLocalKey = `eod_report_sent_v1_${baghdadToday}_${delKey}`;
  const standingLocalKey = `eod_standing_hash_v1_${baghdadToday}_${delKey}`;
  const force = Boolean(options?.force);

  // 1. Sync lightweight daily standing summary (only if changed or forced)
  const standingHash = `${summary.evaluationScore}_${summary.dailySalesKg}_${summary.totalCartons}_${summary.rawGoodPoints}_${summary.netBadPoints}`;
  try {
    if (force || localStorage.getItem(standingLocalKey) !== standingHash) {
      const standingDoc: DailyStandingRecord = cleanFirestoreData({
        id: `${baghdadToday}_${delKey}`,
        date: baghdadToday,
        delegateName: summary.delegateName,
        delegateCode: summary.delegateCode,
        evaluationScore: summary.evaluationScore,
        gradeLabel: summary.gradeLabel,
        dailyPct: summary.dailyPct,
        dailySalesKg: summary.dailySalesKg,
        dailyTargetKg: summary.dailyTargetKg,
        totalCartons: summary.totalCartons,
        totalInvoicesCount: summary.totalInvoicesCount,
        rawGoodPoints: summary.rawGoodPoints,
        rawBadPoints: summary.rawBadPoints,
        cancelledBadPoints: summary.cancelledBadPoints,
        netBadPoints: summary.netBadPoints,
        updatedAt: Date.now(),
      });
      await setDoc(doc(db, STANDINGS_COLLECTION, `${baghdadToday}_${delKey}`), standingDoc, {
        merge: true,
      });
      safeSetItem(standingLocalKey, standingHash);
    }
  } catch (err) {
    logFirestoreErrorGracefully(err, 'Eval-upsert-standing');
  }

  // 2. Dispatch targeted daily report + evaluation notification (deduped)
  if (!force && localStorage.getItem(sentLocalKey) === '1') {
    return false;
  }

  try {
    if (!force) {
      const existingSnap = await getDoc(doc(db, 'admin_notifications', reportNotifId));
      if (existingSnap.exists()) {
        safeSetItem(sentLocalKey, '1');
        return false;
      }
    }

    const now = Date.now();
    const message =
      options?.customText && options.customText.trim()
        ? options.customText.trim()
        : buildDailyReportNotificationText(summary, baghdadToday);
    const title =
      options?.customTitle && options.customTitle.trim()
        ? options.customTitle.trim()
        : `تقريرك وتقييمك اليومي · ${formatDateShort(baghdadToday)}`;

    await setDoc(
      doc(db, 'admin_notifications', reportNotifId),
      cleanFirestoreData({
        title,
        text: message,
        notificationType: 'evaluation_daily_report',
        targetDelegateName: summary.delegateName,
        targetDelegateCode: summary.delegateCode,
        timestamp: now,
      }),
      { merge: true }
    );

    safeSetItem(sentLocalKey, '1');
    return true;
  } catch (err) {
    logFirestoreErrorGracefully(err, 'Eval-send-daily-report');
    return false;
  }
};

/**
 * Broadcasts Best Delegate of Today notification so all delegates see who had the top evaluation today.
 */
export const sendBestDelegateTodayNotification = async (
  baghdadToday: string,
  bestCandidate?: {
    delegateName: string;
    delegateCode?: string;
    evaluationScore: number;
    gradeLabel?: string;
    dailyPct?: number;
    totalCartons?: number;
    rawGoodPoints?: number;
    netBadPoints?: number;
  },
  options?: { force?: boolean; sentBy?: string; customTitle?: string; customText?: string }
): Promise<boolean> => {
  if (isGlobalQuotaExceeded() || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
    return false;
  }
  const force = Boolean(options?.force);
  const bestNotifId = `eod_best_${baghdadToday}`;
  const bestLocalKey = `eod_best_sent_v1_${baghdadToday}`;

  if (!force && localStorage.getItem(bestLocalKey) === '1') {
    return false;
  }

  try {
    if (!force) {
      const existing = await getDoc(doc(db, 'admin_notifications', bestNotifId));
      if (existing.exists()) {
        safeSetItem(bestLocalKey, '1');
        return false;
      }
    }

    let winner = bestCandidate;
    if (!winner) {
      const standingsSnap = await getDocs(
        query(collection(db, STANDINGS_COLLECTION), where('date', '==', baghdadToday), limit(30))
      );
      const list: DailyStandingRecord[] = [];
      standingsSnap.forEach((d) => {
        const data = d.data() as DailyStandingRecord;
        if (data && data.delegateName) list.push(data);
      });
      if (list.length === 0) return false;
      list.sort((a, b) => {
        if (b.evaluationScore !== a.evaluationScore) return b.evaluationScore - a.evaluationScore;
        if (b.dailySalesKg !== a.dailySalesKg) return b.dailySalesKg - a.dailySalesKg;
        return b.totalCartons - a.totalCartons;
      });
      winner = list[0];
    }

    if (!winner || !winner.delegateName) return false;

    const now = Date.now();
    const message =
      options?.customText && options.customText.trim()
        ? options.customText.trim()
        : buildBestDelegateTodayText(winner, baghdadToday);
    const title =
      options?.customTitle && options.customTitle.trim()
        ? options.customTitle.trim()
        : `تهنئة: أفضل مندوب اليوم · ${formatDateShort(baghdadToday)}`;

    await setDoc(
      doc(db, 'admin_notifications', bestNotifId),
      cleanFirestoreData({
        title,
        text: message,
        notificationType: 'evaluation_best_recognition',
        timestamp: now,
      }),
      { merge: true }
    );

    const logId = `best_daily_${baghdadToday}`;
    const logEntry: EvaluationAlertLog = cleanFirestoreData({
      id: logId,
      alertCategory: 'best_recognition',
      periodType: 'daily',
      periodKey: baghdadToday,
      periodLabel: `اليوم (${formatDateShort(baghdadToday)})`,
      delegateName: winner.delegateName,
      delegateCode: winner.delegateCode,
      evaluationScore: winner.evaluationScore,
      goodPoints: winner.rawGoodPoints || 0,
      netBadPoints: winner.netBadPoints || 0,
      message,
      sentBy: options?.sentBy || 'الأدمن',
      createdAt: now,
    });
    await setDoc(doc(db, ALERTS_LOG_COLLECTION, logId), logEntry, { merge: true });

    safeSetItem(bestLocalKey, '1');
    return true;
  } catch (err) {
    logFirestoreErrorGracefully(err, 'Eval-send-best-today');
    return false;
  }
};

/**
 * Convenience helper called when a single delegate ends their day or when Admin triggers EOD dispatch.
 */
export const runEndOfDayCheckForCurrentUser = async (params: {
  isAdmin: boolean;
  currentUserName: string;
  currentUserCode?: string;
  currentUserMonthlyTarget?: number;
  delegatesList: string[];
  delegateAccounts: DelegateAccount[];
  salesEntries: SalesEntry[];
  productsList: ProductItem[];
  routes: RouteItem[];
  report11Targets: Report11CategoryTarget[];
  report11Config: Report11Config;
  delegateTargets: DelegateTarget[];
  penaltiesList: DelegatePenalty[];
  forceReport?: boolean;
  forceBest?: boolean;
}): Promise<{ reportSent: boolean; bestSent: boolean; bestDelegateName?: string }> => {
  if (!params.isAdmin) {
    return { reportSent: false, bestSent: false };
  }
  const baghdadToday = getBaghdadDateStr();
  const extras = await loadRuntimeEvaluationExtras(baghdadToday);

  const resolvedPenalties =
    extras.penaltiesList && extras.penaltiesList.length > 0
      ? extras.penaltiesList
      : params.penaltiesList || [];

  if (params.isAdmin) {
    const candidateMap = new Map<string, { name: string; code?: string; monthlyTargetKg?: number }>();
    params.delegatesList.forEach((d) => {
      const clean = String(d || '').trim();
      if (!clean || clean === 'الكل' || clean === 'الأدمن' || clean.includes('شرقاط')) return;
      candidateMap.set(normalizeEvalText(clean), { name: clean });
    });
    params.delegateAccounts.forEach((acc) => {
      if (
        acc.isAdmin ||
        acc.role === 'admin' ||
        acc.role === 'dataEntry' ||
        acc.role === 'sauceOnly' ||
        acc.role === 'viewer'
      ) {
        return;
      }
      const clean = String(acc.delegateName || '').trim();
      if (!clean || clean.includes('شرقاط')) return;
      const key = normalizeEvalText(clean);
      const prev = candidateMap.get(key);
      candidateMap.set(key, {
        name: prev?.name || clean,
        code: prev?.code || acc.delegateCode,
        monthlyTargetKg: prev?.monthlyTargetKg || acc.monthlyTargetKg,
      });
    });

    const dailyEvals = computeDelegatesEvaluation({
      delegates: Array.from(candidateMap.values()),
      delegateAccounts: params.delegateAccounts,
      periodType: 'daily',
      selectedDate: baghdadToday,
      selectedMonth: baghdadToday.slice(0, 7),
      selectedYear: baghdadToday.slice(0, 4),
      salesEntries: params.salesEntries,
      productsList: params.productsList,
      routes: params.routes,
      report11Targets: params.report11Targets,
      report11Config: params.report11Config,
      delegateTargets: params.delegateTargets,
      returnsList: extras.returnsList,
      returnsConfig: extras.returnsConfig,
      manualPoints: extras.manualPoints,
      penaltiesList: resolvedPenalties,
      completedTodayDelegates: extras.completedTodayDelegates,
      autoLockTime: extras.autoLockTime,
      delegateCustomLockTimes: extras.delegateCustomLockTimes,
      nowTimestamp: Date.now(),
    });

    let anyReportSent = false;
    for (const row of dailyEvals) {
      if (row.todaySalesEnded || params.forceReport) {
        const sent = await sendPersonalDailyReportNotification(row, baghdadToday, {
          force: params.forceReport,
        });
        if (sent) anyReportSent = true;
      }
    }

    let bestSent = false;
    const allEndedOrPastClosing =
      params.forceBest || (dailyEvals.length > 0 && dailyEvals.some((d) => d.todaySalesEnded));
    if (allEndedOrPastClosing && dailyEvals.length > 0) {
      // Only send automatically if past closing time / all completed OR forced
      const allEnded = dailyEvals.every((d) => d.todaySalesEnded);
      if (params.forceBest || allEnded) {
        bestSent = await sendBestDelegateTodayNotification(baghdadToday, dailyEvals[0], {
          force: params.forceBest,
          sentBy: params.currentUserName,
        });
      }
    }

    return {
      reportSent: anyReportSent,
      bestSent,
      bestDelegateName: dailyEvals[0]?.delegateName,
    };
  }

  // Non-admin delegate flow
  const myDailyEvals = computeDelegatesEvaluation({
    delegates: [
      {
        name: params.currentUserName,
        code: params.currentUserCode,
        monthlyTargetKg: params.currentUserMonthlyTarget,
      },
    ],
    delegateAccounts: params.delegateAccounts,
    periodType: 'daily',
    selectedDate: baghdadToday,
    selectedMonth: baghdadToday.slice(0, 7),
    selectedYear: baghdadToday.slice(0, 4),
    salesEntries: params.salesEntries,
    productsList: params.productsList,
    routes: params.routes,
    report11Targets: params.report11Targets,
    report11Config: params.report11Config,
    delegateTargets: params.delegateTargets,
    returnsList: extras.returnsList,
    returnsConfig: extras.returnsConfig,
    manualPoints: extras.manualPoints,
    penaltiesList: resolvedPenalties,
    completedTodayDelegates: extras.completedTodayDelegates,
    autoLockTime: extras.autoLockTime,
    delegateCustomLockTimes: extras.delegateCustomLockTimes,
    nowTimestamp: Date.now(),
  });

  const myRow = myDailyEvals[0];
  if (!myRow) return { reportSent: false, bestSent: false };

  let reportSent = false;
  let bestSent = false;

  if (myRow.todaySalesEnded || params.forceReport) {
    reportSent = await sendPersonalDailyReportNotification(myRow, baghdadToday, {
      force: params.forceReport,
    });
  }

  // Check if closing time has passed to also ensure Best Delegate Today notification is delivered
  if (myRow.todaySalesEnded || params.forceBest) {
    const nowBaghdadHm = new Intl.DateTimeFormat('en-GB', {
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
      timeZone: 'Asia/Baghdad',
    }).format(new Date());
    const [ch, cm] = nowBaghdadHm.split(':').map((n) => parseInt(n, 10));
    const hasClosingTime = Boolean(extras.autoLockTime && extras.autoLockTime.includes(':'));
    const [lh, lm] = (hasClosingTime ? extras.autoLockTime : '23:59')
      .split(':')
      .map((n) => parseInt(n, 10));
    const nowMins = (isNaN(ch) ? 0 : ch) * 60 + (isNaN(cm) ? 0 : cm);
    const lockMins = (isNaN(lh) ? 23 : lh) * 60 + (isNaN(lm) ? 59 : lm);

    if (params.forceBest || (hasClosingTime && nowMins >= lockMins)) {
      bestSent = await sendBestDelegateTodayNotification(baghdadToday, undefined, {
        force: params.forceBest,
      });
    }
  }

  return { reportSent, bestSent };
};
