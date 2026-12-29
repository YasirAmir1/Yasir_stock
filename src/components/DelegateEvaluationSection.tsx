import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { useSales, isExcludedReportDelegate } from '../context/SalesContext';
import { db } from '../lib/firebase';
import {
  collection,
  doc,
  setDoc,
  deleteDoc,
  query,
  orderBy,
  limit,
} from 'firebase/firestore';
import {
  safeOnSnapshot,
  cleanFirestoreData,
  logFirestoreErrorGracefully,
} from '../lib/firestoreUtils';
import {
  DelegatePenalty,
  EvaluationAlertLog,
  EvaluationPeriodType,
  EvaluationPointEntry,
  MonthlyDelegateReturn,
} from '../types';
import {
  parseClosingScheduleFromDoc,
  getEffectiveClosingForDate,
} from '../utils/closingSchedule';
import {
  computeDelegatesEvaluation,
  DelegateEvaluationSummary,
  formatDateShort,
  getBaghdadDateStr,
  getPeriodMeta,
  normalizeEvalText,
} from '../utils/evaluationEngine';
import {
  buildBestDelegateTodayText,
  buildDailyReportNotificationText,
  sendBestDelegateTodayNotification,
  sendPersonalDailyReportNotification,
} from '../utils/endOfDayEvaluationNotifier';
import { formatWithCommas } from '../utils/numberUtils';
import { showAlert, showConfirm } from '../utils/dialogService';
import { safeSetItem } from '../utils/safeStorage';
import * as XLSX from 'xlsx';
import {
  Award,
  Trophy,
  AlertTriangle,
  Sparkles,
  Clock,
  CheckCircle2,
  XCircle,
  Package,
  Scale,
  RotateCcw,
  Plus,
  Send,
  Search,
  Eye,
  X,
  Trash2,
  FileSpreadsheet,
  BellRing,
  ThumbsUp,
  ThumbsDown,
  ShieldAlert,
  ShieldCheck,
  Target,
  Calendar,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';

interface DelegateEvaluationSectionProps {
  isStrictAdmin: boolean;
  isDataEntryUser: boolean;
  isSauceUser: boolean;
  penaltiesList: DelegatePenalty[];
  isDelegateMatchingCurrentUser: (name: string, code?: string) => boolean;
}

const POINTS_COLLECTION = 'delegate_evaluation_points';
const ALERTS_LOG_COLLECTION = 'evaluation_alerts_log';
const POINTS_CACHE_KEY = 'app_eval_manual_points_v1';
const ALERTS_CACHE_KEY = 'app_eval_alerts_log_v1';

export const DelegateEvaluationSection: React.FC<DelegateEvaluationSectionProps> = ({
  isStrictAdmin,
  isDataEntryUser,
  isSauceUser,
  penaltiesList,
  isDelegateMatchingCurrentUser,
}) => {
  const {
    currentUser,
    isDarkMode,
    delegatesList = [],
    delegateAccounts = [],
    allSalesEntries = [],
    salesEntries = [],
    productsList = [],
    routes = [],
    report11Targets = [],
    report11Config,
    delegateTargets = [],
    addToast,
  } = useSales();

  const baghdadToday = useMemo(() => getBaghdadDateStr(), []);
  const [viewScope, setViewScope] = useState<'all_split' | EvaluationPeriodType>('all_split');
  const periodType: EvaluationPeriodType = viewScope === 'all_split' ? 'monthly' : viewScope;
  const [selectedDate, setSelectedDate] = useState<string>(baghdadToday);
  const [selectedMonth, setSelectedMonth] = useState<string>(baghdadToday.slice(0, 7));
  const [selectedYear, setSelectedYear] = useState<string>(baghdadToday.slice(0, 4));
  const [searchTerm, setSearchTerm] = useState<string>('');
  const [showRulesMobile, setShowRulesMobile] = useState<boolean>(false);
  const [showBestMessageMobile, setShowBestMessageMobile] = useState<boolean>(false);

  // Firestore synced: Returns & Returns Config
  const [returnsList, setReturnsList] = useState<MonthlyDelegateReturn[]>(() => {
    try {
      const cached = localStorage.getItem('app_monthly_delegate_returns');
      if (cached) {
        const parsed = JSON.parse(cached);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {}
    return [];
  });

  const [returnsConfig, setReturnsConfig] = useState<{
    workingDays: number;
    allowedPercentage: number;
    penaltyWeightStep: number;
    penaltyAmountStep: number;
    maxAllowedReturnInvoices: number;
    dailyTargets: Record<string, number>;
  }>(() => {
    try {
      return {
        workingDays: Number(localStorage.getItem('app_returns_working_days')) || 26,
        allowedPercentage: Number(localStorage.getItem('app_returns_allowed_percentage')) || 3,
        penaltyWeightStep: Number(localStorage.getItem('app_returns_penalty_weight_step')) || 100,
        penaltyAmountStep: Number(localStorage.getItem('app_returns_penalty_amount_step')) || 10,
        maxAllowedReturnInvoices:
          Number(localStorage.getItem('app_returns_max_invoices')) || 0,
        dailyTargets: JSON.parse(localStorage.getItem('app_returns_daily_targets') || '{}') || {},
      };
    } catch {
      return {
        workingDays: 26,
        allowedPercentage: 3,
        penaltyWeightStep: 100,
        penaltyAmountStep: 10,
        maxAllowedReturnInvoices: 0,
        dailyTargets: {},
      };
    }
  });

  // Live daily sales completion & closing timers (to wait until delegate completes sales or closing time expires)
  const [completedTodayDelegates, setCompletedTodayDelegates] = useState<string[]>([]);
  const [autoLockTime, setAutoLockTime] = useState<string>('16:30');
  const [delegateCustomLockTimes, setDelegateCustomLockTimes] = useState<
    Record<
      string,
      { customTime?: string; durationMinutes?: number; expireAtTimestamp?: number; active: boolean }
    >
  >({});
  const [nowTimestamp, setNowTimestamp] = useState<number>(() => Date.now());

  // Firestore synced: Manual Good/Bad Points
  const [manualPoints, setManualPoints] = useState<EvaluationPointEntry[]>(() => {
    try {
      const cached = localStorage.getItem(POINTS_CACHE_KEY);
      if (cached) {
        const parsed = JSON.parse(cached);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {}
    return [];
  });

  // Firestore synced: Published Recognitions & Warning Logs
  const [alertsLog, setAlertsLog] = useState<EvaluationAlertLog[]>(() => {
    try {
      const cached = localStorage.getItem(ALERTS_CACHE_KEY);
      if (cached) {
        const parsed = JSON.parse(cached);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {}
    return [];
  });

  // UI Modals & Loading flags
  const [detailRow, setDetailRow] = useState<DelegateEvaluationSummary | null>(null);
  const [detailPointsFilter, setDetailPointsFilter] = useState<'all' | 'good' | 'bad'>('all');
  const [showAddPointModal, setShowAddPointModal] = useState<boolean>(false);
  const [isSavingPoint, setIsSavingPoint] = useState<boolean>(false);
  const [isSendingAlert, setIsSendingAlert] = useState<string | null>(null);
  const [notifPreview, setNotifPreview] = useState<{
    mode: 'best_recognition' | 'bad_points_5_alert' | 'worst_warning' | 'eod_all';
    recipientLabel: string;
    title: string;
    text: string;
    targetDelegate?: DelegateEvaluationSummary;
    eodBestTitle?: string;
    eodBestText?: string;
    eodBestDelegate?: DelegateEvaluationSummary;
    eodReports?: Array<{
      summary: DelegateEvaluationSummary;
      title: string;
      text: string;
    }>;
    selectedEodDelegateName?: string;
  } | null>(null);

  const [pointForm, setPointForm] = useState<{
    delegateName: string;
    pointType: 'good' | 'bad';
    points: number;
    reason: string;
    dateString: string;
  }>({
    delegateName: '',
    pointType: 'good',
    points: 1,
    reason: '',
    dateString: baghdadToday,
  });

  // Sync returnsList
  useEffect(() => {
    const unsub = safeOnSnapshot(
      query(collection(db, 'monthly_delegate_returns'), limit(150)),
      (snap: any) => {
        const items: MonthlyDelegateReturn[] = [];
        snap.forEach((d: any) => {
          const data = d.data() || {};
          items.push({
            ...(data as MonthlyDelegateReturn),
            id: d.id,
            shopsCount: Number(data.shopsCount) || 0,
            monthlyReturnedWeightKg: Number(data.monthlyReturnedWeightKg) || 0,
          });
        });
        setReturnsList(items);
        safeSetItem('app_monthly_delegate_returns', JSON.stringify(items));
      },
      (err: any) => logFirestoreErrorGracefully(err, 'Eval-returns'),
      'Eval-returns'
    );
    return () => unsub();
  }, []);

  // Sync returnsConfig
  useEffect(() => {
    const unsub = safeOnSnapshot(
      doc(db, 'app_settings', 'returns_config'),
      (docSnap: any) => {
        if (docSnap.exists()) {
          const data = docSnap.data() || {};
          setReturnsConfig((prev) => ({
            workingDays: Number(data.workingDays) || prev.workingDays,
            allowedPercentage:
              data.allowedPercentage !== undefined
                ? Number(data.allowedPercentage)
                : prev.allowedPercentage,
            penaltyWeightStep: Number(data.penaltyWeightStep) || prev.penaltyWeightStep,
            penaltyAmountStep:
              data.penaltyAmountStep !== undefined
                ? Number(data.penaltyAmountStep)
                : prev.penaltyAmountStep,
            maxAllowedReturnInvoices:
              data.maxAllowedReturnInvoices !== undefined
                ? Number(data.maxAllowedReturnInvoices)
                : prev.maxAllowedReturnInvoices,
            dailyTargets: data.dailyTargets || data.customDailyTargets || prev.dailyTargets,
          }));
          if (data.maxAllowedReturnInvoices !== undefined) {
            safeSetItem('app_returns_max_invoices', String(data.maxAllowedReturnInvoices));
          }
        }
      },
      (err: any) => logFirestoreErrorGracefully(err, 'Eval-returns-config'),
      'Eval-returns-config'
    );
    return () => unsub();
  }, []);

  // Sync today's daily sales completion, global closing time, and per-delegate timers
  useEffect(() => {
    const utcToday = new Date().toISOString().split('T')[0];

    const unsubCompletion = safeOnSnapshot(
      query(collection(db, 'daily_sales_completion'), limit(60)),
      (snap: any) => {
        const list: string[] = [];
        snap.forEach((d: any) => {
          const data = d.data() || {};
          const docDate = String(data.date || '');
          if ((docDate === baghdadToday || docDate === utcToday) && data.delegate) {
            list.push(String(data.delegate));
          }
        });
        setCompletedTodayDelegates(list);
      },
      (err: any) => logFirestoreErrorGracefully(err, 'Eval-daily-completion'),
      'Eval-daily-completion'
    );

    const unsubAutoLock = safeOnSnapshot(
      doc(db, 'settings', 'auto_lock_time'),
      (docSnap: any) => {
        if (docSnap.exists()) {
          const parsed = parseClosingScheduleFromDoc(docSnap.data(), '16:30');
          const eff = getEffectiveClosingForDate(parsed);
          setAutoLockTime(eff.enabled && eff.time ? eff.time : '23:59');
        }
      },
      (err: any) => logFirestoreErrorGracefully(err, 'Eval-auto-lock'),
      'Eval-auto-lock'
    );

    const unsubCustomLocks = safeOnSnapshot(
      query(collection(db, 'delegate_custom_lock_times'), limit(60)),
      (snap: any) => {
        const map: Record<
          string,
          { customTime?: string; durationMinutes?: number; expireAtTimestamp?: number; active: boolean }
        > = {};
        snap.forEach((d: any) => {
          const data = d.data() || {};
          const docDate = String(data.date || '');
          if (
            (docDate === baghdadToday || docDate === utcToday) &&
            data.delegate &&
            data.active !== false
          ) {
            map[String(data.delegate)] = {
              customTime: data.customTime ? String(data.customTime) : undefined,
              durationMinutes: Number(data.durationMinutes) || 0,
              expireAtTimestamp: Number(data.expireAtTimestamp) || 0,
              active: true,
            };
          }
        });
        setDelegateCustomLockTimes(map);
      },
      (err: any) => logFirestoreErrorGracefully(err, 'Eval-custom-locks'),
      'Eval-custom-locks'
    );

    const timer = setInterval(() => setNowTimestamp(Date.now()), 60000);

    return () => {
      unsubCompletion();
      unsubAutoLock();
      unsubCustomLocks();
      clearInterval(timer);
    };
  }, [baghdadToday]);

  // Sync manual evaluation points
  useEffect(() => {
    const unsub = safeOnSnapshot(
      query(collection(db, POINTS_COLLECTION), orderBy('createdAt', 'desc'), limit(300)),
      (snap: any) => {
        const items: EvaluationPointEntry[] = [];
        snap.forEach((d: any) => {
          const data = d.data() || {};
          items.push({
            id: d.id,
            delegateName: String(data.delegateName || ''),
            delegateCode: data.delegateCode ? String(data.delegateCode) : undefined,
            pointType: data.pointType === 'bad' ? 'bad' : 'good',
            points: Number(data.points) || 1,
            reason: String(data.reason || ''),
            dateString: String(data.dateString || baghdadToday),
            monthString: String(data.monthString || baghdadToday.slice(0, 7)),
            yearString: String(data.yearString || baghdadToday.slice(0, 4)),
            createdBy: String(data.createdBy || 'الأدمن'),
            createdAt: Number(data.createdAt) || Date.now(),
          });
        });
        setManualPoints(items);
        safeSetItem(POINTS_CACHE_KEY, JSON.stringify(items));
      },
      (err: any) => logFirestoreErrorGracefully(err, 'Eval-manual-points'),
      'Eval-manual-points'
    );
    return () => unsub();
  }, [baghdadToday]);

  // Sync evaluation alerts & published recognitions log
  useEffect(() => {
    const unsub = safeOnSnapshot(
      query(collection(db, ALERTS_LOG_COLLECTION), orderBy('createdAt', 'desc'), limit(100)),
      (snap: any) => {
        const items: EvaluationAlertLog[] = [];
        snap.forEach((d: any) => {
          const data = d.data() || {};
          items.push({ ...(data as EvaluationAlertLog), id: d.id });
        });
        setAlertsLog(items);
        safeSetItem(ALERTS_CACHE_KEY, JSON.stringify(items));
      },
      (err: any) => logFirestoreErrorGracefully(err, 'Eval-alerts-log'),
      'Eval-alerts-log'
    );
    return () => unsub();
  }, []);

  // Build delegates list
  const evaluatedDelegatesList = useMemo(() => {
    const map = new Map<
      string,
      { name: string; code?: string; monthlyTargetKg?: number }
    >();
    const addCandidate = (name?: string, code?: string, monthlyTargetKg?: number) => {
      const clean = String(name || '').trim();
      if (!clean || isExcludedReportDelegate(clean)) return;
      const key = normalizeEvalText(clean);
      if (!key) return;
      if (!map.has(key)) {
        map.set(key, {
          name: clean,
          code: code ? String(code).trim() : undefined,
          monthlyTargetKg,
        });
      } else {
        const existing = map.get(key)!;
        map.set(key, {
          name: existing.name,
          code: existing.code || (code ? String(code).trim() : undefined),
          monthlyTargetKg: existing.monthlyTargetKg || monthlyTargetKg,
        });
      }
    };

    delegatesList.forEach((d) => addCandidate(d));
    delegateAccounts.forEach((acc) => {
      if (
        acc.isAdmin ||
        acc.role === 'admin' ||
        acc.role === 'dataEntry' ||
        acc.role === 'sauceOnly' ||
        acc.role === 'viewer'
      ) {
        return;
      }
      addCandidate(acc.delegateName, acc.delegateCode, acc.monthlyTargetKg);
    });

    const all = Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name, 'ar'));
    if (isStrictAdmin) return all;

    // For a delegate user, filter strictly to their own delegate entry so evaluation computes cleanly
    const mine = all.filter((d) => isDelegateMatchingCurrentUser(d.name, d.code));
    if (mine.length > 0) return mine;

    if (currentUser && !isDataEntryUser && !isSauceUser) {
      return [
        {
          name: currentUser.delegateName || currentUser.name,
          code: currentUser.delegateCode,
          monthlyTargetKg: currentUser.monthlyTargetKg,
        },
      ];
    }
    return [];
  }, [
    delegatesList,
    delegateAccounts,
    isStrictAdmin,
    isDataEntryUser,
    isSauceUser,
    currentUser,
    isDelegateMatchingCurrentUser,
  ]);

  const salesPool = useMemo(() => {
    return allSalesEntries && allSalesEntries.length > 0 ? allSalesEntries : salesEntries;
  }, [allSalesEntries, salesEntries]);

  // Available years & months
  const availableMonths = useMemo(() => {
    const set = new Set<string>([baghdadToday.slice(0, 7)]);
    salesPool.forEach((e) => {
      if (e.dateString && e.dateString.length >= 7) set.add(e.dateString.slice(0, 7));
    });
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [salesPool, baghdadToday]);

  const availableYears = useMemo(() => {
    const set = new Set<string>([baghdadToday.slice(0, 4)]);
    salesPool.forEach((e) => {
      if (e.dateString && e.dateString.length >= 4) set.add(e.dateString.slice(0, 4));
    });
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [salesPool, baghdadToday]);

  const computeForPeriod = useCallback(
    (targetPeriod: EvaluationPeriodType) =>
      computeDelegatesEvaluation({
        delegates: evaluatedDelegatesList,
        delegateAccounts,
        periodType: targetPeriod,
        selectedDate,
        selectedMonth,
        selectedYear,
        salesEntries: salesPool,
        productsList,
        routes,
        report11Targets,
        report11Config,
        delegateTargets,
        returnsList,
        returnsConfig,
        manualPoints,
        penaltiesList,
        completedTodayDelegates,
        autoLockTime,
        delegateCustomLockTimes,
        nowTimestamp,
      }),
    [
      evaluatedDelegatesList,
      delegateAccounts,
      selectedDate,
      selectedMonth,
      selectedYear,
      salesPool,
      productsList,
      routes,
      report11Targets,
      report11Config,
      delegateTargets,
      returnsList,
      returnsConfig,
      manualPoints,
      penaltiesList,
      completedTodayDelegates,
      autoLockTime,
      delegateCustomLockTimes,
      nowTimestamp,
    ]
  );

  // Separate evaluation tables datasets: Monthly, Weekly, Daily (+ Yearly when active)
  const dailyEvaluations = useMemo(() => computeForPeriod('daily'), [computeForPeriod]);
  const weeklyEvaluations = useMemo(() => computeForPeriod('weekly'), [computeForPeriod]);
  const monthlyEvaluations = useMemo(() => computeForPeriod('monthly'), [computeForPeriod]);
  const yearlyEvaluations = useMemo(
    () => (viewScope === 'yearly' ? computeForPeriod('yearly') : []),
    [viewScope, computeForPeriod]
  );

  const evaluations = useMemo(() => {
    if (viewScope === 'daily') return dailyEvaluations;
    if (viewScope === 'weekly') return weeklyEvaluations;
    if (viewScope === 'yearly') return yearlyEvaluations;
    return monthlyEvaluations;
  }, [viewScope, dailyEvaluations, weeklyEvaluations, monthlyEvaluations, yearlyEvaluations]);

  const dailyPeriodMeta = useMemo(
    () => getPeriodMeta('daily', selectedDate, selectedMonth, selectedYear),
    [selectedDate, selectedMonth, selectedYear]
  );
  const weeklyPeriodMeta = useMemo(
    () => getPeriodMeta('weekly', selectedDate, selectedMonth, selectedYear),
    [selectedDate, selectedMonth, selectedYear]
  );
  const monthlyPeriodMeta = useMemo(
    () => getPeriodMeta('monthly', selectedDate, selectedMonth, selectedYear),
    [selectedDate, selectedMonth, selectedYear]
  );
  const yearlyPeriodMeta = useMemo(
    () => getPeriodMeta('yearly', selectedDate, selectedMonth, selectedYear),
    [selectedDate, selectedMonth, selectedYear]
  );
  const periodMeta = useMemo(
    () => getPeriodMeta(periodType, selectedDate, selectedMonth, selectedYear),
    [periodType, selectedDate, selectedMonth, selectedYear]
  );

  // Best & Worst in Admin live computation
  const bestLiveDelegate = useMemo(() => {
    if (!isStrictAdmin || evaluations.length === 0) return null;
    return evaluations[0];
  }, [isStrictAdmin, evaluations]);

  const worstLiveDelegate = useMemo(() => {
    if (!isStrictAdmin || evaluations.length < 2) return null;
    return evaluations[evaluations.length - 1];
  }, [isStrictAdmin, evaluations]);

  // Published best recognition from Firestore (so ALL delegates see who is #1!)
  const publishedBestRecognition = useMemo(() => {
    const exact = alertsLog.find(
      (a) =>
        a.alertCategory === 'best_recognition' &&
        a.periodType === periodType &&
        a.periodKey === periodMeta.periodKey
    );
    if (exact) return exact;
    return alertsLog.find((a) => a.alertCategory === 'best_recognition') || null;
  }, [alertsLog, periodType, periodMeta.periodKey]);

  const filterEvaluationsList = useCallback(
    (rows: DelegateEvaluationSummary[]) => {
      if (!isStrictAdmin) return rows;
      const term = normalizeEvalText(searchTerm);
      if (!term) return rows;
      return rows.filter(
        (e) =>
          normalizeEvalText(e.delegateName).includes(term) ||
          normalizeEvalText(e.delegateCode).includes(term)
      );
    },
    [isStrictAdmin, searchTerm]
  );

  // Delegates currently needing 5+ bad points alert
  const delegatesNeeding5BadAlert = useMemo(
    () => evaluations.filter((e) => e.needsImprovementAlert),
    [evaluations]
  );

  const activeDetailRow = useMemo(() => {
    if (!detailRow) return null;
    const sourceList =
      detailRow.periodType === 'daily'
        ? dailyEvaluations
        : detailRow.periodType === 'weekly'
        ? weeklyEvaluations
        : detailRow.periodType === 'yearly'
        ? yearlyEvaluations
        : monthlyEvaluations;
    return sourceList.find((e) => e.delegateName === detailRow.delegateName) || detailRow;
  }, [detailRow, dailyEvaluations, weeklyEvaluations, monthlyEvaluations, yearlyEvaluations]);

  useEffect(() => {
    setDetailPointsFilter('all');
  }, [detailRow?.delegateName, detailRow?.periodKey]);

  // Modal Escape close
  useEffect(() => {
    if (!showAddPointModal && !detailRow && !notifPreview) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowAddPointModal(false);
        setDetailRow(null);
        if (!isSendingAlert) setNotifPreview(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [showAddPointModal, detailRow, notifPreview, isSendingAlert]);

  // Admin: Save manual Good/Bad Point
  const handleSaveManualPoint = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isStrictAdmin || isSavingPoint) return;

    const delName = pointForm.delegateName.trim();
    const reason = pointForm.reason.trim();
    const dateString = pointForm.dateString || baghdadToday;
    const points = Math.max(1, Math.min(20, Math.round(Number(pointForm.points) || 1)));

    if (!delName || !reason) {
      await showAlert('يرجى اختيار المندوب وكتابة سبب النقطة.', 'بيانات ناقصة', 'warning');
      return;
    }

    setIsSavingPoint(true);
    try {
      const matchedDel = evaluatedDelegatesList.find(
        (d) => normalizeEvalText(d.name) === normalizeEvalText(delName)
      );
      const id = `evpt_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const entry: EvaluationPointEntry = cleanFirestoreData({
        id,
        delegateName: delName,
        delegateCode: matchedDel?.code,
        pointType: pointForm.pointType,
        points,
        reason,
        dateString,
        monthString: dateString.slice(0, 7),
        yearString: dateString.slice(0, 4),
        createdBy: currentUser?.name || 'الأدمن',
        createdAt: Date.now(),
      });

      await setDoc(doc(db, POINTS_COLLECTION, id), entry, { merge: true });
      addToast({
        title: pointForm.pointType === 'good' ? 'تمت إضافة نقطة مكافأة' : 'تم تسجيل نقطة سلبية',
        message: `تمت إضافة (${points}) ${
          pointForm.pointType === 'good' ? 'نقطة مكافأة' : 'نقطة سلبية'
        } للمندوب "${delName}".`,
        type: pointForm.pointType === 'good' ? 'success' : 'info',
      });
      setShowAddPointModal(false);
      setPointForm((prev) => ({ ...prev, reason: '', points: 1 }));
    } catch (err) {
      logFirestoreErrorGracefully(err, 'Eval-save-point');
      await showAlert('تعذر حفظ النقطة في قاعدة البيانات.', 'خطأ', 'danger');
    } finally {
      setIsSavingPoint(false);
    }
  };

  const handleDeleteManualPoint = async (pointId: string) => {
    if (!isStrictAdmin) return;
    const confirmed = await showConfirm('هل تريد حذف هذه النقطة اليدوية من سجل التقييم؟', {
      title: 'حذف نقطة التقييم',
      variant: 'danger',
      confirmText: 'حذف',
      cancelText: 'إلغاء',
    });
    if (!confirmed) return;

    try {
      await deleteDoc(doc(db, POINTS_COLLECTION, pointId));
      setDetailRow((prev) => {
        if (!prev) return null;
        return {
          ...prev,
          goodReasons: prev.goodReasons.filter((r) => r.id !== pointId),
          badReasons: prev.badReasons.filter((r) => r.id !== pointId),
        };
      });
      addToast({
        title: 'تم الحذف',
        message: 'تم حذف النقطة بنجاح.',
        type: 'info',
      });
    } catch (err) {
      logFirestoreErrorGracefully(err, 'Eval-delete-point');
    }
  };

  // Admin: Open Preview Modal before broadcasting Best Performer Notification to ALL delegates
  const handleSendBestRecognition = (best: DelegateEvaluationSummary) => {
    if (!isStrictAdmin || isSendingAlert) return;
    const message = [
      `نبارك للمندوب المتألق (${best.delegateName}) تصدّره قائمة التقييم كأفضل مندوب في ${best.periodLabel}.`,
      `• التقييم العام: ${best.evaluationScore}% (${best.gradeLabel})`,
      `• المبيعات: ${formatWithCommas(best.totalCartons)} كارتون (${best.totalInvoicesCount} فاتورة)`,
      `• رصيد المكافأة: +${best.rawGoodPoints} نقطة`,
      `شكراً على التزامك وتميّزك الميداني، ونتمنى لجميع الزملاء دوام التفوق والمنافسة الإيجابية.`,
    ].join('\n');
    setNotifPreview({
      mode: 'best_recognition',
      recipientLabel: 'جميع المندوبين',
      title: `تهنئة وتقدير: أفضل مندوب في ${best.periodLabel}`,
      text: message,
      targetDelegate: best,
    });
  };

  // Admin: Open Preview Modal before sending Targeted 5+ Bad Points / Worst Warning
  const handleSendBadPointsAlert = (
    target: DelegateEvaluationSummary,
    category: 'bad_points_5_alert' | 'worst_warning'
  ) => {
    if (!isStrictAdmin || isSendingAlert) return;
    const badSummaryLines = target.badReasons
      .slice(0, 6)
      .map((r, i) => `${i + 1}. ${r.title} (-${r.points})`)
      .join('\n');

    const title =
      category === 'bad_points_5_alert'
        ? `تنبيه التزام: ${target.netBadPoints} نقاط سلبية متبقية (${target.periodLabel})`
        : `تنبيه أداء: التقييم الحالي ${target.evaluationScore}% (${target.periodLabel})`;

    const eraseTip =
      target.netBadPoints > 0
        ? `• لمسح نقطة سلبية: تبقّت لك ${target.goodPointsNeededForNextCancel} نقطة مكافأة فقط (كل 5 مكافأة تمسح 1 سلبية، وكل 10 تمسح 3).`
        : '';

    const message =
      category === 'bad_points_5_alert'
        ? [
            `أخي المندوب (${target.delegateName})، وصل صافي نقاطك السلبية إلى (${target.netBadPoints}) نقطة خلال ${target.periodLabel}.`,
            `أبرز الملاحظات المسجلة:`,
            badSummaryLines || '• يرجى مراجعة سجل النقاط والالتزام بالتعليمات.',
            eraseTip,
            `نرجو التركيز على التبكير، تغطية المسار، وزيادة المبيعات لتحسين تقييمك ومسح النقاط السلبية.`,
          ]
            .filter(Boolean)
            .join('\n')
        : [
            `أخي المندوب (${target.delegateName})، تقييمك الحالي (${target.evaluationScore}% - ${target.gradeLabel}) خلال ${target.periodLabel} يحتاج إلى متابعة عاجلة.`,
            `أهم أسباب التراجع المسجلة:`,
            badSummaryLines || '• انخفاض نسبة الإنجاز أو تغطية المسار أو التأخير عن الدوام.',
            eraseTip,
            `العمل المنضبط وتغطية زبائن المسار سيمنحك نقاط مكافأة تحسّن ترتيبك فوراً.`,
          ]
            .filter(Boolean)
            .join('\n');

    setNotifPreview({
      mode: category,
      recipientLabel: `المندوب: ${target.delegateName}`,
      title,
      text: message,
      targetDelegate: target,
    });
  };

  // Admin: Open Preview Modal before sending End-of-Day Daily Reports + Best Delegate of Today
  const handleSendEndOfDayReportsAndBest = async () => {
    if (!isStrictAdmin || isSendingAlert) return;
    const dailyResults = computeDelegatesEvaluation({
      delegates: evaluatedDelegatesList,
      delegateAccounts,
      periodType: 'daily',
      selectedDate: baghdadToday,
      selectedMonth: baghdadToday.slice(0, 7),
      selectedYear: baghdadToday.slice(0, 4),
      salesEntries: salesPool,
      productsList,
      routes,
      report11Targets,
      report11Config,
      delegateTargets,
      returnsList,
      returnsConfig,
      manualPoints,
      penaltiesList,
      completedTodayDelegates,
      autoLockTime,
      delegateCustomLockTimes,
      nowTimestamp,
    });

    if (dailyResults.length === 0) {
      await showAlert('لا توجد بيانات مندوبين لإرسال تقارير اليوم.', 'تنبيه', 'warning');
      return;
    }

    const bestToday = dailyResults[0];
    const eodReports = dailyResults.map((row) => ({
      summary: row,
      title: `تقريرك وتقييمك اليومي · ${formatDateShort(baghdadToday)}`,
      text: buildDailyReportNotificationText(row, baghdadToday),
    }));

    setNotifPreview({
      mode: 'eod_all',
      recipientLabel: `جميع المندوبين (${dailyResults.length} مندوب)`,
      title: `تهنئة: أفضل مندوب اليوم · ${formatDateShort(baghdadToday)}`,
      text: buildBestDelegateTodayText(bestToday, baghdadToday),
      eodBestTitle: `تهنئة: أفضل مندوب اليوم · ${formatDateShort(baghdadToday)}`,
      eodBestText: buildBestDelegateTodayText(bestToday, baghdadToday),
      eodBestDelegate: bestToday,
      eodReports,
      selectedEodDelegateName: eodReports[0]?.summary.delegateName,
    });
  };

  // Admin: Confirm and Send Previewed Notification(s)
  const handleConfirmSendPreviewNotification = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isStrictAdmin || !notifPreview || isSendingAlert) return;

    if (notifPreview.mode === 'best_recognition' && notifPreview.targetDelegate) {
      const best = notifPreview.targetDelegate;
      const finalTitle = notifPreview.title.trim() || '🏆 أفضل مندوب تقييماً';
      const finalText = notifPreview.text.trim();
      if (!finalText) return;

      setIsSendingAlert('best');
      try {
        const now = Date.now();
        const notifId = `notif_best_${now}`;
        await setDoc(doc(db, 'admin_notifications', notifId), {
          title: finalTitle,
          text: finalText,
          notificationType: 'evaluation_best_recognition',
          timestamp: now,
        });

        const logId = `best_${best.periodType}_${best.periodKey}`;
        const logEntry: EvaluationAlertLog = cleanFirestoreData({
          id: logId,
          alertCategory: 'best_recognition',
          periodType: best.periodType,
          periodKey: best.periodKey,
          periodLabel: best.periodLabel,
          delegateName: best.delegateName,
          delegateCode: best.delegateCode,
          evaluationScore: best.evaluationScore,
          goodPoints: best.rawGoodPoints,
          netBadPoints: best.netBadPoints,
          message: finalText,
          sentBy: currentUser?.name || 'الأدمن',
          createdAt: now,
        });
        await setDoc(doc(db, ALERTS_LOG_COLLECTION, logId), logEntry, { merge: true });

        addToast({
          title: 'تم إرسال التقدير لجميع المندوبين 🏆',
          message: `تم إشعار جميع المندوبين بأن "${best.delegateName}" هو أفضل تقييم في ${best.periodLabel}.`,
          type: 'success',
        });
        setNotifPreview(null);
      } catch (err) {
        logFirestoreErrorGracefully(err, 'Eval-send-best');
        await showAlert('حدث خطأ أثناء إرسال إشعار التقدير.', 'خطأ', 'danger');
      } finally {
        setIsSendingAlert(null);
      }
      return;
    }

    if (
      (notifPreview.mode === 'bad_points_5_alert' || notifPreview.mode === 'worst_warning') &&
      notifPreview.targetDelegate
    ) {
      const target = notifPreview.targetDelegate;
      const category = notifPreview.mode;
      const finalTitle = notifPreview.title.trim() || '⚠️ تنبيه تقييم الأداء';
      const finalText = notifPreview.text.trim();
      if (!finalText) return;

      setIsSendingAlert(`${category}_${target.delegateName}`);
      try {
        const now = Date.now();
        const notifId = `notif_eval_${category}_${now}_${Math.random().toString(36).slice(2, 5)}`;
        await setDoc(
          doc(db, 'admin_notifications', notifId),
          cleanFirestoreData({
            title: finalTitle,
            text: finalText,
            notificationType: 'evaluation_warning',
            targetDelegateName: target.delegateName,
            targetDelegateCode: target.delegateCode,
            timestamp: now,
          })
        );

        const logId = `${category}_${normalizeEvalText(target.delegateName)}_${target.periodKey}`;
        const logEntry: EvaluationAlertLog = cleanFirestoreData({
          id: logId,
          alertCategory: category,
          periodType: target.periodType,
          periodKey: target.periodKey,
          periodLabel: target.periodLabel,
          delegateName: target.delegateName,
          delegateCode: target.delegateCode,
          evaluationScore: target.evaluationScore,
          netBadPoints: target.netBadPoints,
          goodPoints: target.rawGoodPoints,
          message: finalText,
          badPointReasons: target.badReasons.map((r) => r.title),
          sentBy: currentUser?.name || 'الأدمن',
          createdAt: now,
        });
        await setDoc(doc(db, ALERTS_LOG_COLLECTION, logId), logEntry, { merge: true });

        addToast({
          title: 'تم إرسال التنبيه للمندوب ⚠️',
          message: `تم إرسال تفاصيل النقاط السلبية وإشعار التحسين إلى "${target.delegateName}".`,
          type: 'info',
        });
        setNotifPreview(null);
      } catch (err) {
        logFirestoreErrorGracefully(err, 'Eval-send-warning');
        await showAlert('تعذر إرسال التنبيه للمندوب.', 'خطأ', 'danger');
      } finally {
        setIsSendingAlert(null);
      }
      return;
    }

    if (notifPreview.mode === 'eod_all' && notifPreview.eodReports) {
      setIsSendingAlert('eod_all');
      try {
        let reportsCount = 0;
        for (const item of notifPreview.eodReports) {
          const sent = await sendPersonalDailyReportNotification(item.summary, baghdadToday, {
            force: true,
            customTitle: item.title,
            customText: item.text,
          });
          if (sent) reportsCount += 1;
        }

        const bestToday = notifPreview.eodBestDelegate;
        if (bestToday) {
          await sendBestDelegateTodayNotification(baghdadToday, bestToday, {
            force: true,
            sentBy: currentUser?.name || 'الأدمن',
            customTitle: notifPreview.eodBestTitle,
            customText: notifPreview.eodBestText,
          });
        }

        addToast({
          title: 'تم إرسال تقارير نهاية اليوم 🏆',
          message: `تم إرسال التقرير والتقييم اليومي لـ (${reportsCount}) مندوب مع إشعار أفضل مندوب اليوم (${bestToday?.delegateName || ''}).`,
          type: 'success',
        });
        setNotifPreview(null);
      } catch (err) {
        logFirestoreErrorGracefully(err, 'Eval-send-eod-all');
        await showAlert('حدث خطأ أثناء إرسال إشعارات نهاية اليوم.', 'خطأ', 'danger');
      } finally {
        setIsSendingAlert(null);
      }
    }
  };

  const handleExportExcel = (rowsToExport: DelegateEvaluationSummary[], periodKeyLabel: string) => {
    if (!isStrictAdmin || rowsToExport.length === 0) return;
    const rows = rowsToExport.map((row, idx) => ({
      'الترتيب': idx + 1,
      'اسم المندوب': row.delegateName,
      'حالة مبيعات اليوم': row.todayStatusLabel,
      'التقييم النهائي %': row.evaluationScore,
      'التقدير': row.gradeLabel,
      'أيام مبكرة (قبل 8:00)': row.earlyDaysCount,
      'أيام متأخرة (بعد 9:00)': row.lateDaysCount,
      'نسبة اليومي %': row.dailyPct,
      'نسبة الشهري %': row.monthlyPct,
      'تغطية المسار اليومي %': row.dailyRouteTotalShops > 0 ? row.dailyRouteCoveragePct : '-',
      'تغطية المسار الشهري %': row.monthlyRouteTotalShops > 0 ? row.monthlyRouteCoveragePct : '-',
      'الكراتين المباعة': row.totalCartons,
      'عدد الفواتير': row.totalInvoicesCount,
      'الراجع الفعلي (كغم)': row.actualReturnKg,
      'الراجع المسموح (كغم)': row.allowedReturnKg,
      'الفرق عن المسموح (كغم)': row.returnsDiffKg,
      'غرامة الراجع (د.ع)': row.returnsMoneyPenaltyAmount,
      'محلات الراجع': row.returnInvoicesCount,
      'نقاط المكافأة': row.rawGoodPoints,
      'رصيد الحوافز التراكمي': row.rewardPoints,
      'النقاط السلبية قبل الحذف': row.rawBadPoints,
      'المحذوفة بنقاط المكافأة': row.cancelledBadPoints,
      'صافي النقاط السلبية': row.netBadPoints,
      'نقاط المكافأة المطلوبة للمسح القادم': row.goodPointsNeededForNextCancel,
      'حالة التنبيه (5+ سلبية)': row.needsImprovementAlert ? 'يستحق تنبيه' : 'سليم',
    }));

    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'التقييم');
    XLSX.writeFile(wb, `تقييم_المندوبين_${periodKeyLabel}.xlsx`);
  };

  const myEvaluation = !isStrictAdmin ? evaluations[0] || null : null;

  return (
    <div className="space-y-2 sm:space-y-4">
      {/* Top Official Best Performer Recognition Banner (Visible to ALL Delegates & Admin) */}
      {(bestLiveDelegate || publishedBestRecognition) && (
        <div
          className={`rounded-2xl border px-2.5 py-2 sm:px-4 sm:py-3.5 transition-colors ${
            isDarkMode
              ? 'bg-amber-950/20 border-amber-500/30 text-slate-100'
              : 'bg-amber-50/70 border-amber-200/90 text-slate-900 shadow-xs'
          }`}
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 sm:gap-3">
            <div className="flex items-start gap-2 sm:gap-3 min-w-0">
              <div className="w-7 h-7 sm:w-10 sm:h-10 rounded-lg sm:rounded-xl bg-amber-500/20 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0 mt-0.5 sm:mt-0">
                <Trophy className="w-3.5 h-3.5 sm:w-5 sm:h-5" />
              </div>
              <div className="min-w-0 flex-1 space-y-0.5">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-1.5 text-[10px] sm:text-[11px] font-black text-amber-700 dark:text-amber-400">
                    <span>أفضل مندوب</span>
                    <span aria-hidden="true" className="text-amber-400/60">·</span>
                    <span className="font-bold text-slate-500 dark:text-slate-400">
                      {isStrictAdmin && bestLiveDelegate
                        ? bestLiveDelegate.periodLabel
                        : publishedBestRecognition?.periodLabel || periodMeta.periodLabel}
                    </span>
                  </div>
                  {isStrictAdmin && bestLiveDelegate && (
                    <button
                      type="button"
                      disabled={isSendingAlert === 'best'}
                      onClick={() => handleSendBestRecognition(bestLiveDelegate)}
                      className="sm:hidden inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-amber-500 hover:bg-amber-600 text-slate-950 text-[10px] font-black cursor-pointer shrink-0 whitespace-nowrap disabled:opacity-60"
                    >
                      <Send className="w-3 h-3" />
                      <span>{isSendingAlert === 'best' ? 'إرسال...' : 'تهنئة'}</span>
                    </button>
                  )}
                </div>

                <p className="text-[11.5px] sm:text-sm font-black text-slate-900 dark:text-white leading-snug">
                  <span className="text-amber-700 dark:text-amber-400">
                    {isStrictAdmin && bestLiveDelegate
                      ? bestLiveDelegate.delegateName
                      : publishedBestRecognition?.delegateName}
                  </span>{' '}
                  <span className="text-emerald-600 dark:text-emerald-400 tabular-nums">
                    {isStrictAdmin && bestLiveDelegate
                      ? `${bestLiveDelegate.evaluationScore}%`
                      : `${publishedBestRecognition?.evaluationScore || 0}%`}
                  </span>
                  {isStrictAdmin && bestLiveDelegate && (
                    <span className="text-[10.5px] sm:text-xs font-bold text-slate-500 dark:text-slate-400 tabular-nums">
                      {' '}
                      · {formatWithCommas(bestLiveDelegate.totalCartons)} كارتون · +
                      {bestLiveDelegate.rawGoodPoints} مكافأة
                    </span>
                  )}
                </p>

                {publishedBestRecognition && !isStrictAdmin && (
                  <div>
                    <p
                      className={`text-[10.5px] sm:text-xs font-bold text-slate-600 dark:text-slate-300 whitespace-pre-line leading-snug ${
                        showBestMessageMobile ? '' : 'line-clamp-2 sm:line-clamp-none'
                      }`}
                    >
                      {publishedBestRecognition.message}
                    </p>
                    <button
                      type="button"
                      onClick={() => setShowBestMessageMobile((prev) => !prev)}
                      className="sm:hidden mt-0.5 text-[10px] font-black text-amber-700 dark:text-amber-400 cursor-pointer"
                    >
                      {showBestMessageMobile ? 'إخفاء التفاصيل' : 'عرض الرسالة كاملة'}
                    </button>
                  </div>
                )}
              </div>
            </div>

            {isStrictAdmin && bestLiveDelegate && (
              <button
                type="button"
                disabled={isSendingAlert === 'best'}
                onClick={() => handleSendBestRecognition(bestLiveDelegate)}
                className="hidden sm:inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-slate-950 text-xs font-black transition-colors cursor-pointer shrink-0 whitespace-nowrap disabled:opacity-60"
              >
                <Send className="w-3.5 h-3.5" />
                <span>
                  {isSendingAlert === 'best' ? 'جاري النشر...' : 'إرسال التهنئة للمندوبين'}
                </span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Delegate Personal 5+ Bad Points Alert Banner (Strictly Visible to That Delegate) */}
      {!isStrictAdmin && myEvaluation && myEvaluation.needsImprovementAlert && (
        <div
          className={`rounded-2xl border overflow-hidden ${
            isDarkMode
              ? 'bg-rose-950/20 border-rose-500/35 text-slate-100'
              : 'bg-rose-50/70 border-rose-200 text-slate-900 shadow-xs'
          }`}
        >
          <div className="px-2.5 py-2 sm:px-4 sm:py-3 flex items-center justify-between gap-2">
            <div className="flex items-start gap-2 sm:gap-3 min-w-0">
              <div className="w-7 h-7 sm:w-9 sm:h-9 rounded-lg sm:rounded-xl bg-rose-500/15 text-rose-600 dark:text-rose-400 flex items-center justify-center shrink-0">
                <ShieldAlert className="w-3.5 h-3.5 sm:w-4.5 sm:h-4.5" />
              </div>
              <div className="min-w-0 space-y-0.5">
                <h3 className="text-[11.5px] sm:text-sm font-black text-rose-700 dark:text-rose-400 leading-tight">
                  تنبيه: {myEvaluation.netBadPoints} نقاط سلبية متبقية
                </h3>
                <p className="text-[10px] sm:text-[11px] font-bold text-slate-600 dark:text-slate-300 tabular-nums leading-snug">
                  من {myEvaluation.rawBadPoints} · مسح {myEvaluation.cancelledBadPoints} · باقي{' '}
                  <strong className="text-indigo-600 dark:text-indigo-400">
                    {myEvaluation.goodPointsNeededForNextCancel}
                  </strong>{' '}
                  مكافأة للمسح
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setDetailRow(myEvaluation)}
              className={`inline-flex items-center gap-1 px-2 py-1 sm:px-3 sm:py-1.5 rounded-lg sm:rounded-xl border text-[10px] sm:text-[11px] font-black cursor-pointer whitespace-nowrap shrink-0 ${
                isDarkMode
                  ? 'bg-slate-800 border-slate-700 text-slate-200 hover:bg-slate-700'
                  : 'bg-white border-rose-200 text-rose-800 hover:bg-rose-100'
              }`}
            >
              <Eye className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
              <span>السجل ({myEvaluation.badReasons.length})</span>
            </button>
          </div>

          <div
            className={`border-t divide-y ${
              isDarkMode
                ? 'border-slate-800 divide-slate-800 bg-slate-950/30'
                : 'border-rose-100 divide-rose-100 bg-rose-50/35'
            }`}
          >
            {myEvaluation.badReasons.slice(0, 4).map((r, rIdx) => (
              <div
                key={r.id}
                className={`px-3 py-1.5 sm:px-4 sm:py-2 items-start justify-between gap-2 text-[11px] sm:text-xs ${
                  rIdx >= 2 ? 'hidden sm:flex' : 'flex'
                }`}
              >
                <div className="min-w-0 flex-1 leading-relaxed">
                  <span className="font-bold text-slate-800 dark:text-slate-100 break-words">
                    • {r.title}
                  </span>
                  {r.dateString && (
                    <span className="text-[10px] font-bold text-slate-500 dark:text-slate-400 tabular-nums mr-1.5 whitespace-nowrap">
                      ({formatDateShort(r.dateString)})
                    </span>
                  )}
                </div>
                <span className="shrink-0 font-black text-rose-600 dark:text-rose-400 tabular-nums pt-0.5">
                  -{r.points}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Period & Filter Controls (Single-Row Mobile Segmented Tabs) */}
      <div
        className={`rounded-2xl border p-2 sm:p-4 space-y-2 sm:space-y-3 ${
          isDarkMode ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-200 shadow-xs'
        }`}
      >
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2 sm:gap-3">
          {/* Separated Tables Scope Switcher — Single-Row 5-Column Grid on Mobile (Zero Scroll, Zero Wrap) */}
          <div
            className={`grid grid-cols-5 sm:inline-flex items-center gap-0.5 sm:gap-1 p-0.5 sm:p-1 rounded-xl ${
              isDarkMode ? 'bg-slate-800/80' : 'bg-slate-100'
            }`}
          >
            {(
              [
                { id: 'all_split', label: 'الكل (شهري · أسبوعي · يومي)', shortLabel: 'الكل' },
                { id: 'monthly', label: 'الشهري', shortLabel: 'شهري' },
                { id: 'weekly', label: 'الأسبوعي', shortLabel: 'أسبوعي' },
                { id: 'daily', label: 'اليومي', shortLabel: 'يومي' },
                { id: 'yearly', label: 'السنوي', shortLabel: 'سنوي' },
              ] as Array<{ id: 'all_split' | EvaluationPeriodType; label: string; shortLabel: string }>
            ).map((tab) => {
              const active = viewScope === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setViewScope(tab.id)}
                  className={`min-h-[34px] px-1 py-1 sm:px-3 sm:py-1.5 rounded-lg text-[10.5px] sm:text-xs font-black transition-all cursor-pointer whitespace-nowrap text-center ${
                    active
                      ? isDarkMode
                        ? 'bg-emerald-600 text-white shadow-xs'
                        : 'bg-white text-emerald-800 shadow-xs'
                      : isDarkMode
                      ? 'text-slate-400 hover:text-slate-200'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <span className="sm:hidden">{tab.shortLabel}</span>
                  <span className="hidden sm:inline">{tab.label}</span>
                </button>
              );
            })}
          </div>

          {/* Admin Toolbar Buttons — Balanced 2-Column Row on Mobile */}
          {isStrictAdmin && (
            <div className="grid grid-cols-2 sm:flex items-center gap-1.5 sm:gap-2">
              <button
                type="button"
                disabled={isSendingAlert === 'eod_all'}
                onClick={handleSendEndOfDayReportsAndBest}
                className="inline-flex items-center justify-center gap-1.5 min-h-[34px] px-2 py-1.5 sm:px-3 sm:py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-slate-950 text-[10.5px] sm:text-xs font-black shadow-xs cursor-pointer disabled:opacity-60 whitespace-nowrap"
                title="إرسال التقرير اليومي والتقييم لكل مندوب + إشعار أفضل مندوب اليوم للجميع"
              >
                <Send className="w-3.5 h-3.5 shrink-0" />
                <span className="sm:hidden">
                  {isSendingAlert === 'eod_all' ? 'إرسال...' : 'تقارير اليوم'}
                </span>
                <span className="hidden sm:inline">
                  {isSendingAlert === 'eod_all'
                    ? 'جاري الإرسال...'
                    : 'إرسال تقارير اليوم وأفضل مندوب'}
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setPointForm({
                    delegateName: evaluatedDelegatesList[0]?.name || '',
                    pointType: 'good',
                    points: 1,
                    reason: '',
                    dateString: baghdadToday,
                  });
                  setShowAddPointModal(true);
                }}
                className="inline-flex items-center justify-center gap-1.5 min-h-[34px] px-2 py-1.5 sm:px-3.5 sm:py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-[10.5px] sm:text-xs font-black shadow-xs cursor-pointer whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5 shrink-0" />
                <span className="sm:hidden">إضافة نقطة</span>
                <span className="hidden sm:inline">إضافة نقطة مكافأة / سلبية</span>
              </button>
            </div>
          )}
        </div>

        {/* Admin Search + Alert Shortcuts */}
        {isStrictAdmin && (
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 sm:gap-2">
            <div className="relative flex-1 max-w-sm">
              <Search className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-slate-400 absolute right-2.5 sm:right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="بحث باسم المندوب أو الكود..."
                className={`w-full pr-8 pl-3 py-1.5 sm:py-2 rounded-xl border text-[11px] sm:text-xs font-bold outline-none ${
                  isDarkMode
                    ? 'bg-slate-800 border-slate-700 text-slate-100 placeholder:text-slate-500'
                    : 'bg-slate-50 border-slate-200 text-slate-900 placeholder:text-slate-400'
                }`}
              />
            </div>

            {(worstLiveDelegate || delegatesNeeding5BadAlert.length > 0) && (
              <div className="flex items-center gap-1.5 flex-wrap">
                {worstLiveDelegate && (
                  <button
                    type="button"
                    disabled={
                      isSendingAlert === `worst_warning_${worstLiveDelegate.delegateName}`
                    }
                    onClick={() =>
                      handleSendBadPointsAlert(worstLiveDelegate, 'worst_warning')
                    }
                    className={`inline-flex items-center gap-1 px-2 py-1 sm:px-3 sm:py-2 rounded-lg sm:rounded-xl border text-[10px] sm:text-xs font-black cursor-pointer transition-colors whitespace-nowrap ${
                      isDarkMode
                        ? 'bg-amber-950/60 border-amber-500/40 text-amber-300 hover:bg-amber-900/60'
                        : 'bg-amber-50 border-amber-300 text-amber-900 hover:bg-amber-100'
                    }`}
                  >
                    <BellRing className="w-3 h-3 sm:w-3.5 sm:h-3.5 shrink-0" />
                    <span>تنبيه الأقل ({worstLiveDelegate.delegateName})</span>
                  </button>
                )}

                {delegatesNeeding5BadAlert.length > 0 && (
                  <span className="inline-flex items-center gap-1 text-[10px] sm:text-xs font-black text-rose-600 dark:text-rose-400 tabular-nums whitespace-nowrap">
                    <AlertTriangle className="w-3 h-3 sm:w-3.5 sm:h-3.5 shrink-0" />
                    <span>{delegatesNeeding5BadAlert.length} بـ 5+ سلبية</span>
                  </span>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Delegate Personal Summary Strip + Bad-Point Erasure Radar (When logged in as Delegate) */}
      {!isStrictAdmin && myEvaluation && (
        <div className="space-y-2 sm:space-y-3">
          {/* Today's Pending Sales Info Strip */}
          {!myEvaluation.todaySalesEnded && (
            <div
              className={`rounded-xl sm:rounded-2xl border px-3 py-1.5 sm:px-4 sm:py-2.5 flex items-center justify-between gap-2 text-[11px] sm:text-xs font-bold ${
                isDarkMode
                  ? 'bg-sky-950/40 border-sky-500/30 text-sky-200'
                  : 'bg-sky-50 border-sky-200 text-sky-900'
              }`}
            >
              <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
                <Clock className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-sky-500 shrink-0" />
                <span className="leading-snug">
                  الدوام 8:00 ص – 4:30 م · تُحتسب نقاط اليوم عند إنهاء المبيعات أو الإغلاق
                </span>
              </div>
              <span className="px-2 py-0.5 rounded-lg bg-sky-500/15 text-sky-700 dark:text-sky-300 text-[10px] sm:text-[11px] font-black shrink-0 whitespace-nowrap">
                {myEvaluation.todayStatusLabel}
              </span>
            </div>
          )}

          {/* Unified Single-Elevation 4-Cell KPI Strip */}
          <div
            className={`rounded-2xl border overflow-hidden grid grid-cols-2 sm:grid-cols-4 gap-px ${
              isDarkMode ? 'border-slate-800 bg-slate-800' : 'border-slate-200 bg-slate-200 shadow-xs'
            }`}
          >
            <div className={`p-2 sm:p-4 ${isDarkMode ? 'bg-slate-900' : 'bg-white'}`}>
              <span className="text-[10px] sm:text-xs font-bold text-slate-500 dark:text-slate-400">
                تقييمك العام
              </span>
              <div className="mt-0.5 sm:mt-1 flex items-baseline gap-1">
                <span className="text-lg sm:text-2xl font-black tabular-nums text-emerald-600 dark:text-emerald-400 leading-tight">
                  {myEvaluation.evaluationScore}%
                </span>
                <span className="text-[10px] sm:text-xs font-black text-emerald-700 dark:text-emerald-300 truncate">
                  · {myEvaluation.gradeLabel}
                </span>
              </div>
            </div>

            <div className={`p-2 sm:p-4 ${isDarkMode ? 'bg-slate-900' : 'bg-white'}`}>
              <span className="text-[10px] sm:text-xs font-bold text-slate-500 dark:text-slate-400">
                نقاط المكافأة
              </span>
              <div className="mt-0.5 sm:mt-1 flex items-baseline gap-1 tabular-nums">
                <span className="text-lg sm:text-2xl font-black text-emerald-600 dark:text-emerald-400 leading-tight">
                  +{myEvaluation.rawGoodPoints}
                </span>
                <span className="text-[9.5px] sm:text-[11px] font-bold text-slate-500 dark:text-slate-400 truncate">
                  حوافز: {formatWithCommas(myEvaluation.rewardPoints)}
                </span>
              </div>
            </div>

            <div className={`p-2 sm:p-4 ${isDarkMode ? 'bg-slate-900' : 'bg-white'}`}>
              <span className="text-[10px] sm:text-xs font-bold text-slate-500 dark:text-slate-400">
                النقاط السلبية
              </span>
              <div className="mt-0.5 sm:mt-1 flex items-baseline gap-1 tabular-nums">
                <span
                  className={`text-lg sm:text-2xl font-black leading-tight ${
                    myEvaluation.netBadPoints >= 5
                      ? 'text-rose-600 dark:text-rose-400'
                      : 'text-slate-800 dark:text-slate-100'
                  }`}
                >
                  {myEvaluation.netBadPoints}
                </span>
                <span className="text-[9.5px] sm:text-[11px] font-bold text-slate-500 dark:text-slate-400 truncate">
                  من {myEvaluation.rawBadPoints}
                  {myEvaluation.cancelledBadPoints > 0 ? ` · مسح ${myEvaluation.cancelledBadPoints}` : ''}
                </span>
              </div>
            </div>

            <div className={`p-2 sm:p-4 ${isDarkMode ? 'bg-slate-900' : 'bg-white'}`}>
              <span className="text-[10px] sm:text-xs font-bold text-slate-500 dark:text-slate-400">
                المسار والراجع ({myEvaluation.returnInvoicesCount})
              </span>
              <div className="mt-0.5 sm:mt-1 text-[11px] sm:text-sm font-black tabular-nums leading-tight">
                <span
                  className={
                    myEvaluation.isReturnsOverLimit
                      ? 'text-rose-600 dark:text-rose-400'
                      : 'text-emerald-600 dark:text-emerald-400'
                  }
                >
                  {formatWithCommas(myEvaluation.actualReturnKg)}/{formatWithCommas(myEvaluation.allowedReturnKg)} كغم
                </span>
              </div>
              <div className="text-[9.5px] sm:text-[11px] font-bold text-slate-500 dark:text-slate-400 tabular-nums truncate">
                مسار: {myEvaluation.dailyRouteTotalShops > 0 ? `${myEvaluation.dailyRouteCoveragePct}%` : '—'} ي · {myEvaluation.monthlyRouteTotalShops > 0 ? `${myEvaluation.monthlyRouteCoveragePct}%` : '—'} ش
              </div>
            </div>
          </div>

          {/* Compact Bad-Point Erasure Radar & Focus Box */}
          <div
            className={`rounded-2xl border p-2 sm:p-4 space-y-1 sm:space-y-2 ${
              myEvaluation.netBadPoints > 0
                ? isDarkMode
                  ? 'bg-gradient-to-l from-indigo-950/70 via-slate-900 to-emerald-950/40 border-indigo-500/40 text-slate-100'
                  : 'bg-gradient-to-l from-indigo-50 via-white to-emerald-50/70 border-indigo-300 text-slate-900 shadow-xs'
                : isDarkMode
                ? 'bg-emerald-950/30 border-emerald-500/35 text-emerald-100'
                : 'bg-emerald-50/70 border-emerald-300 text-emerald-950 shadow-xs'
            }`}
          >
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
                <div className="w-6 h-6 sm:w-9 sm:h-9 rounded-lg sm:rounded-xl bg-indigo-600 text-white flex items-center justify-center shrink-0">
                  <Target className="w-3.5 h-3.5 sm:w-5 sm:h-5" />
                </div>
                <div className="min-w-0">
                  <h4 className="text-[11px] sm:text-sm font-black leading-snug">
                    رادار مسح النقاط السلبية
                  </h4>
                  <p className="hidden sm:block text-[11px] font-bold text-slate-600 dark:text-slate-300">
                    كل 5 نقاط مكافأة تمسح 1 نقطة سلبية تلقائياً • وكل 10 نقاط مكافأة تمسح 3 نقاط سلبية!
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2 text-[11px] sm:text-xs font-black tabular-nums shrink-0">
                <span className="text-indigo-700 dark:text-indigo-300">
                  محذوفة: {myEvaluation.cancelledBadPoints}/{myEvaluation.rawBadPoints}
                </span>
                <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">·</span>
                <span className="text-emerald-700 dark:text-emerald-300">
                  +{myEvaluation.rawGoodPoints}
                </span>
              </div>
            </div>

            <div className="space-y-1">
              <div className="w-full h-2 sm:h-2.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                <div
                  className="h-full rounded-full bg-gradient-to-l from-emerald-500 to-indigo-500 transition-all"
                  style={{ width: `${Math.max(8, myEvaluation.progressInFivePct)}%` }}
                />
              </div>
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1 text-[10.5px] sm:text-[11px] font-bold">
                {myEvaluation.netBadPoints > 0 ? (
                  <span className="text-indigo-700 dark:text-indigo-300 font-black">
                    🎯 تبقّت لك {myEvaluation.goodPointsNeededForNextCancel} مكافأة لمسح{' '}
                    {Math.min(myEvaluation.netBadPoints, myEvaluation.nextCancelGainBadPoints)}{' '}
                    {Math.min(myEvaluation.netBadPoints, myEvaluation.nextCancelGainBadPoints) >= 2
                      ? 'نقطتين سلبيتين'
                      : 'نقطة سلبية'}{' '}
                    (كل 5 تمسح 1 · كل 10 تمسح 3)
                  </span>
                ) : myEvaluation.rawBadPoints > 0 ? (
                  <span className="text-emerald-700 dark:text-emerald-300 font-black">
                    ✅ نجحت نقاط المكافأة (+{myEvaluation.rawGoodPoints}) في مسح جميع نقاطك السلبية ({myEvaluation.cancelledBadPoints}/{myEvaluation.rawBadPoints}).
                  </span>
                ) : (
                  <span className="text-emerald-700 dark:text-emerald-300 font-black">
                    🛡️ سجلّك نظيف (0 سلبية) · رصيد حماية يمسح حتى {myEvaluation.maxRemovableBadPoints} نقاط سلبية
                  </span>
                )}
                <span className="hidden sm:inline text-slate-500 dark:text-slate-400">
                  اكسب نقاط المكافأة عبر: التبكير قبل 8:00 ص • تغطية 80%+ للمسار • وزن +80% • كراتين +400 يومي / +1,000 شهري
                </span>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Separated Monthly, Weekly & Daily Evaluation Tables */}
      <div className="space-y-2.5 sm:space-y-4">
        {(
          [
            ...(viewScope === 'all_split' || viewScope === 'monthly'
              ? [
                  {
                    periodKind: 'monthly' as EvaluationPeriodType,
                    title: 'جدول التقييم الشهري',
                    accentBorder: 'border-r-emerald-500',
                    meta: monthlyPeriodMeta,
                    allRows: monthlyEvaluations,
                    picker: (
                      <select
                        value={selectedMonth}
                        onChange={(e) => setSelectedMonth(e.target.value)}
                        className={`px-2.5 py-1.5 rounded-xl border text-xs font-bold outline-none cursor-pointer ${
                          isDarkMode
                            ? 'bg-slate-800 border-slate-700 text-slate-100'
                            : 'bg-white border-slate-200 text-slate-900'
                        }`}
                      >
                        {availableMonths.map((m) => (
                          <option key={m} value={m}>
                            شهر {m}
                          </option>
                        ))}
                      </select>
                    ),
                  },
                ]
              : []),
            ...(viewScope === 'all_split' || viewScope === 'weekly'
              ? [
                  {
                    periodKind: 'weekly' as EvaluationPeriodType,
                    title: 'جدول التقييم الأسبوعي',
                    accentBorder: 'border-r-indigo-500',
                    meta: weeklyPeriodMeta,
                    allRows: weeklyEvaluations,
                    picker: (
                      <input
                        type="date"
                        value={selectedDate}
                        onChange={(e) => setSelectedDate(e.target.value)}
                        className={`px-2.5 py-1.5 rounded-xl border text-xs font-bold outline-none ${
                          isDarkMode
                            ? 'bg-slate-800 border-slate-700 text-slate-100'
                            : 'bg-white border-slate-200 text-slate-900'
                        }`}
                      />
                    ),
                  },
                ]
              : []),
            ...(viewScope === 'all_split' || viewScope === 'daily'
              ? [
                  {
                    periodKind: 'daily' as EvaluationPeriodType,
                    title: 'جدول التقييم اليومي',
                    accentBorder: 'border-r-sky-500',
                    meta: dailyPeriodMeta,
                    allRows: dailyEvaluations,
                    picker: (
                      <input
                        type="date"
                        value={selectedDate}
                        onChange={(e) => setSelectedDate(e.target.value)}
                        className={`px-2.5 py-1.5 rounded-xl border text-xs font-bold outline-none ${
                          isDarkMode
                            ? 'bg-slate-800 border-slate-700 text-slate-100'
                            : 'bg-white border-slate-200 text-slate-900'
                        }`}
                      />
                    ),
                  },
                ]
              : []),
            ...(viewScope === 'yearly'
              ? [
                  {
                    periodKind: 'yearly' as EvaluationPeriodType,
                    title: 'جدول التقييم السنوي',
                    accentBorder: 'border-r-amber-500',
                    meta: yearlyPeriodMeta,
                    allRows: yearlyEvaluations,
                    picker: (
                      <select
                        value={selectedYear}
                        onChange={(e) => setSelectedYear(e.target.value)}
                        className={`px-2.5 py-1.5 rounded-xl border text-xs font-bold outline-none cursor-pointer ${
                          isDarkMode
                            ? 'bg-slate-800 border-slate-700 text-slate-100'
                            : 'bg-white border-slate-200 text-slate-900'
                        }`}
                      >
                        {availableYears.map((y) => (
                          <option key={y} value={y}>
                            سنة {y}
                          </option>
                        ))}
                      </select>
                    ),
                  },
                ]
              : []),
          ]
        ).map((section) => {
          const rows = filterEvaluationsList(section.allRows);
          const sectionBest = isStrictAdmin && section.allRows.length > 0 ? section.allRows[0] : null;
          const sectionWorst =
            isStrictAdmin && section.allRows.length > 1
              ? section.allRows[section.allRows.length - 1]
              : null;
          const isDaily = section.periodKind === 'daily';
          const isWeekly = section.periodKind === 'weekly';

          return (
            <div
              key={section.periodKind}
              className={`rounded-2xl border overflow-hidden ${
                isDarkMode ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-200 shadow-xs'
              }`}
            >
              {/* Separated Table Header — Single-Line Compact Mobile Bar */}
              <div
                className={`px-2.5 py-2 sm:px-4 sm:py-3 border-b flex items-center justify-between gap-1.5 sm:gap-2 ${
                  isDarkMode ? 'border-slate-800 bg-slate-900' : 'border-slate-200 bg-slate-50/70'
                }`}
              >
                <div className="flex items-center gap-1.5 min-w-0">
                  <span
                    className={`w-2 h-2 rounded-full shrink-0 ${
                      section.periodKind === 'monthly'
                        ? 'bg-emerald-500'
                        : section.periodKind === 'weekly'
                        ? 'bg-indigo-500'
                        : section.periodKind === 'daily'
                        ? 'bg-sky-500'
                        : 'bg-amber-500'
                    }`}
                  />
                  <h3 className="text-xs sm:text-sm font-black text-slate-900 dark:text-white truncate">
                    <span className="sm:hidden">{section.title.replace('جدول ', '')}</span>
                    <span className="hidden sm:inline">{section.title}</span>
                  </h3>
                  <span className="text-[10.5px] sm:text-xs font-bold text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
                    ({rows.length})
                  </span>
                  <span className="hidden sm:inline text-slate-300 dark:text-slate-600" aria-hidden="true">·</span>
                  <span className="hidden sm:inline text-[11px] font-bold text-slate-500 dark:text-slate-400 tabular-nums truncate">
                    {section.meta.periodLabel}
                  </span>
                </div>

                <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
                  <div className="max-w-[122px] sm:max-w-none [&>input]:w-full [&>input]:px-1.5 [&>input]:py-1 [&>input]:text-[10.5px] sm:[&>input]:px-2.5 sm:[&>input]:py-1.5 sm:[&>input]:text-xs [&>select]:px-1.5 [&>select]:py-1 [&>select]:text-[10.5px] sm:[&>select]:px-2.5 sm:[&>select]:py-1.5 sm:[&>select]:text-xs">
                    {section.picker}
                  </div>
                  {isStrictAdmin && (
                    <button
                      type="button"
                      onClick={() => handleExportExcel(rows, `${section.periodKind}_${section.meta.periodKey}`)}
                      disabled={rows.length === 0}
                      title="تصدير Excel"
                      className={`inline-flex items-center gap-1 px-2 py-1 sm:px-2.5 sm:py-1.5 rounded-lg sm:rounded-xl border text-[11px] sm:text-xs font-black cursor-pointer disabled:opacity-40 shrink-0 ${
                        isDarkMode
                          ? 'bg-slate-800 border-slate-700 text-slate-200 hover:bg-slate-700'
                          : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                      <span className="hidden sm:inline">تصدير</span>
                    </button>
                  )}
                </div>
              </div>

              {rows.length === 0 ? (
                <div className="py-10 px-4 text-center text-xs sm:text-sm font-bold text-slate-500 dark:text-slate-400">
                  لا توجد بيانات تقييم متاحة لهذه الفترة.
                </div>
              ) : (
                <>
                  {/* Desktop Table (8 Clean Single-Topic Columns - Zero Horizontal Scroll) */}
                  <div className="hidden lg:block">
                    <table className="w-full table-fixed text-right border-collapse">
                      <thead>
                        <tr
                          className={`border-b text-[11px] font-black ${
                            isDarkMode
                              ? 'bg-slate-800/60 border-slate-800 text-slate-300'
                              : 'bg-slate-50/90 border-slate-200 text-slate-600'
                          }`}
                        >
                          <th className="py-2.5 px-3 w-[19%]">المندوب والحالة</th>
                          <th className="py-2.5 px-2.5 w-[11%]">التقييم</th>
                          <th className="py-2.5 px-2.5 w-[13%]">
                            {isDaily ? 'حضور اليوم' : 'الدوام'}
                          </th>
                          <th className="py-2.5 px-2.5 w-[14%]">
                            {isDaily ? 'الوزن اليومي والكراتين' : isWeekly ? 'وزن الأسبوع والكراتين' : 'الوزن والكراتين'}
                          </th>
                          <th className="py-2.5 px-2.5 w-[10%]">
                            {isDaily ? 'مسار اليوم' : 'تغطية المسار'}
                          </th>
                          <th className="py-2.5 px-2.5 w-[12%]">الراجع (الشهر)</th>
                          <th className="py-2.5 px-2.5 w-[13%]">رصيد النقاط</th>
                          <th className="py-2.5 px-2.5 text-center w-[8%]">الإجراء</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200/80 dark:divide-slate-800 text-xs">
                        {rows.map((row, idx) => {
                          const isBest = isStrictAdmin && sectionBest?.delegateName === row.delegateName;
                          const isWorst =
                            isStrictAdmin &&
                            sectionWorst?.delegateName === row.delegateName &&
                            rows.length > 1;
                          const scoreColor =
                            row.evaluationScore >= 80
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : row.evaluationScore >= 65
                              ? 'text-amber-600 dark:text-amber-400'
                              : 'text-rose-600 dark:text-rose-400';
                          const barColor =
                            row.evaluationScore >= 80
                              ? 'bg-emerald-500'
                              : row.evaluationScore >= 65
                              ? 'bg-amber-500'
                              : 'bg-rose-500';
                          const primaryWeightPct = isDaily || isWeekly ? row.dailyPct : row.monthlyPct;
                          const primaryWeightTarget =
                            isDaily || isWeekly ? row.dailyTargetKg : row.monthlyTargetKg;
                          const routePct = isDaily
                            ? row.dailyRouteCoveragePct
                            : row.monthlyRouteCoveragePct;
                          const routeTotal = isDaily
                            ? row.dailyRouteTotalShops
                            : row.monthlyRouteTotalShops;
                          const routeCovered = isDaily
                            ? row.dailyRouteCoveredShops
                            : row.monthlyRouteCoveredShops;

                          return (
                            <tr
                              key={`${section.periodKind}_${row.delegateName}`}
                              className={`transition-colors align-middle ${
                                isBest
                                  ? isDarkMode
                                    ? 'bg-amber-950/20 hover:bg-amber-950/35'
                                    : 'bg-amber-50/45 hover:bg-amber-50/80'
                                  : row.needsImprovementAlert
                                  ? isDarkMode
                                    ? 'bg-rose-950/15 hover:bg-rose-950/30'
                                    : 'bg-rose-50/30 hover:bg-rose-50/65'
                                  : isDarkMode
                                  ? 'hover:bg-slate-800/45'
                                  : 'hover:bg-slate-50/90'
                              }`}
                            >
                              {/* 1. Delegate Name & Unboxed Status Meta */}
                              <td className="py-3 px-3">
                                <div className="flex items-center gap-2.5 min-w-0">
                                  <span
                                    className={`inline-flex items-center justify-center w-7 h-7 rounded-lg text-xs font-black shrink-0 tabular-nums ${
                                      isBest
                                        ? 'bg-amber-500 text-slate-950'
                                        : isDarkMode
                                        ? 'bg-slate-800 text-slate-300'
                                        : 'bg-slate-100 text-slate-700'
                                    }`}
                                  >
                                    {isBest ? <Trophy className="w-3.5 h-3.5" /> : idx + 1}
                                  </span>
                                  <div className="min-w-0 flex-1 space-y-0.5">
                                    <button
                                      type="button"
                                      onClick={() => setDetailRow(row)}
                                      className="font-black text-[13px] text-slate-900 dark:text-white hover:text-emerald-600 dark:hover:text-emerald-400 truncate block max-w-full text-right cursor-pointer transition-colors"
                                    >
                                      {row.delegateName}
                                    </button>
                                    <div className="flex items-center gap-1.5 flex-wrap text-[10px] font-bold leading-tight">
                                      {isDaily ? (
                                        <span
                                          className={
                                            row.todaySalesEnded
                                              ? 'text-emerald-600 dark:text-emerald-400'
                                              : 'text-sky-600 dark:text-sky-400'
                                          }
                                        >
                                          {row.todaySalesEnded ? 'مكتمل اليوم' : 'قيد العمل'}
                                        </span>
                                      ) : (
                                        <span className="text-slate-500 dark:text-slate-400 tabular-nums">
                                          أيام العمل: {row.activeDaysCount}
                                        </span>
                                      )}
                                      {isBest && (
                                        <>
                                          <span className="text-slate-300 dark:text-slate-600">·</span>
                                          <span className="text-amber-600 dark:text-amber-400 font-black">
                                            أفضل تقييم
                                          </span>
                                        </>
                                      )}
                                      {isWorst && (
                                        <>
                                          <span className="text-slate-300 dark:text-slate-600">·</span>
                                          <span className="text-rose-600 dark:text-rose-400 font-black">
                                            أقل تقييم
                                          </span>
                                        </>
                                      )}
                                      {row.needsImprovementAlert && (
                                        <>
                                          <span className="text-slate-300 dark:text-slate-600">·</span>
                                          <span className="text-rose-600 dark:text-rose-400 font-black">
                                            تنبيه 5+
                                          </span>
                                        </>
                                      )}
                                    </div>
                                  </div>
                                </div>
                              </td>

                              {/* 2. Evaluation Score & Compact Progress */}
                              <td className="py-3 px-2.5 tabular-nums">
                                <div className="space-y-1">
                                  <div className="flex items-baseline justify-between gap-1">
                                    <span className={`text-sm sm:text-base font-black leading-none ${scoreColor}`}>
                                      {row.evaluationScore}%
                                    </span>
                                  </div>
                                  <div className="w-full max-w-[92px] h-1.5 rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden">
                                    <div
                                      className={`h-full rounded-full ${barColor}`}
                                      style={{ width: `${row.evaluationScore}%` }}
                                    />
                                  </div>
                                  <div className="text-[10px] font-bold text-slate-500 dark:text-slate-400 truncate">
                                    {row.gradeLabel}
                                  </div>
                                </div>
                              </td>

                              {/* 3. Shift Commitment */}
                              <td className="py-3 px-2.5 tabular-nums">
                                {isDaily ? (
                                  <div className="space-y-0.5">
                                    <div
                                      className={`text-[11px] font-black whitespace-nowrap ${
                                        row.todayTimingStatus === 'early'
                                          ? 'text-emerald-600 dark:text-emerald-400'
                                          : row.todayTimingStatus === 'late'
                                          ? 'text-rose-600 dark:text-rose-400'
                                          : row.todayTimingStatus === 'on_time'
                                          ? 'text-sky-600 dark:text-sky-400'
                                          : 'text-slate-400'
                                      }`}
                                    >
                                      {row.todayTimingStatus === 'early'
                                        ? 'مبكر (<8:00)'
                                        : row.todayTimingStatus === 'late'
                                        ? 'متأخر (>9:00)'
                                        : row.todayTimingStatus === 'on_time'
                                        ? 'في الوقت'
                                        : 'لم يبدأ بعد'}
                                    </div>
                                    <div className="text-[10px] font-bold text-slate-500 dark:text-slate-400 whitespace-nowrap">
                                      {row.todayFirstInvoiceTime ? (
                                        <span dir="ltr" className="font-black text-slate-700 dark:text-slate-300">
                                          {row.todayFirstInvoiceTime}
                                        </span>
                                      ) : (
                                        <span>بانتظار أول فاتورة</span>
                                      )}
                                    </div>
                                  </div>
                                ) : (
                                  <div className="space-y-0.5">
                                    <div className="flex items-center gap-1.5 text-[11px] font-black whitespace-nowrap">
                                      <span className="text-emerald-600 dark:text-emerald-400">
                                        مبكر {row.earlyDaysCount}
                                      </span>
                                      <span className="text-slate-300 dark:text-slate-600">·</span>
                                      <span
                                        className={
                                          row.lateDaysCount > 0
                                            ? 'text-rose-600 dark:text-rose-400'
                                            : 'text-slate-500 dark:text-slate-400'
                                        }
                                      >
                                        متأخر {row.lateDaysCount}
                                      </span>
                                    </div>
                                    <div className="text-[10px] font-bold text-slate-500 dark:text-slate-400 whitespace-nowrap">
                                      في الوقت: {row.onTimeDaysCount} يوم
                                    </div>
                                  </div>
                                )}
                              </td>

                              {/* 4. Weight & Cartons (Period-Specific) */}
                              <td className="py-3 px-2.5 tabular-nums">
                                <div className="space-y-0.5">
                                  <div className="flex items-center gap-1.5 text-[11px] font-bold whitespace-nowrap">
                                    <span
                                      className={
                                        primaryWeightPct > 80
                                          ? 'text-emerald-600 dark:text-emerald-400 font-black'
                                          : primaryWeightPct < 70 && primaryWeightTarget > 0
                                          ? 'text-rose-600 dark:text-rose-400 font-black'
                                          : 'text-slate-700 dark:text-slate-200 font-black'
                                      }
                                    >
                                      {primaryWeightPct}% من الهدف
                                    </span>
                                  </div>
                                  <div className="text-[11px] font-black text-slate-700 dark:text-slate-200 whitespace-nowrap">
                                    {formatWithCommas(row.totalCartons)} كارتون
                                    {row.cartonsRank > 0 && row.cartonsRank <= 3 && (
                                      <span className="mr-1 text-amber-600 dark:text-amber-400">
                                        · #{row.cartonsRank}
                                      </span>
                                    )}
                                  </div>
                                </div>
                              </td>

                              {/* 5. Route Coverage (Period-Specific) */}
                              <td className="py-3 px-2.5 tabular-nums">
                                <div className="space-y-0.5 text-[11px] font-bold">
                                  <div
                                    className={`font-black whitespace-nowrap ${
                                      routeTotal === 0
                                        ? 'text-slate-400'
                                        : routePct >= 80
                                        ? 'text-emerald-600 dark:text-emerald-400'
                                        : routePct <= 50
                                        ? 'text-rose-600 dark:text-rose-400'
                                        : 'text-slate-700 dark:text-slate-200'
                                    }`}
                                  >
                                    {routeTotal > 0 ? `${routePct}%` : '—'}
                                  </div>
                                  <div className="text-[10px] font-bold text-slate-500 dark:text-slate-400 whitespace-nowrap">
                                    {routeTotal > 0 ? `${routeCovered}/${routeTotal} زبون` : 'بدون مسار'}
                                  </div>
                                </div>
                              </td>

                              {/* 6. Returns (Synced 1:1 from ReturnsScreen) */}
                              <td className="py-3 px-2.5 tabular-nums">
                                <div className="space-y-0.5">
                                  <div
                                    className={`text-[11px] font-black whitespace-nowrap ${
                                      row.isReturnsOverLimit
                                        ? 'text-rose-600 dark:text-rose-400'
                                        : 'text-emerald-600 dark:text-emerald-400'
                                    }`}
                                  >
                                    {formatWithCommas(row.actualReturnKg)} /{' '}
                                    {formatWithCommas(row.allowedReturnKg)} كغم
                                  </div>
                                  <div className="flex items-center gap-1 text-[10px] font-bold whitespace-nowrap">
                                    <span className="text-slate-500 dark:text-slate-400">
                                      {row.returnInvoicesCount} محل
                                    </span>
                                    <span className="text-slate-300 dark:text-slate-600">·</span>
                                    <span
                                      className={
                                        row.returnsDiffKg > 0
                                          ? 'text-rose-600 dark:text-rose-400 font-black'
                                          : 'text-emerald-600 dark:text-emerald-400'
                                      }
                                    >
                                      {row.returnsDiffKg > 0
                                        ? `+${formatWithCommas(row.returnsDiffKg)} زيادة`
                                        : `متبقي ${formatWithCommas(Math.abs(row.returnsDiffKg))}`}
                                    </span>
                                  </div>
                                </div>
                              </td>

                              {/* 7. Points Balance */}
                              <td className="py-3 px-2.5 tabular-nums">
                                <div className="space-y-0.5">
                                  <div className="flex items-center gap-1.5 text-[11px] font-black whitespace-nowrap">
                                    <span className="text-emerald-600 dark:text-emerald-400">
                                      +{row.rawGoodPoints} مكافأة
                                    </span>
                                    <span className="text-slate-300 dark:text-slate-600">·</span>
                                    <span className="text-rose-600 dark:text-rose-400">
                                      -{row.rawBadPoints} سلبية
                                    </span>
                                  </div>
                                  <div className="flex items-center gap-1.5 text-[10px] font-bold whitespace-nowrap">
                                    <span
                                      className={
                                        row.netBadPoints >= 5
                                          ? 'text-rose-600 dark:text-rose-400 font-black'
                                          : 'text-slate-700 dark:text-slate-200 font-black'
                                      }
                                    >
                                      الصافي: {row.netBadPoints}
                                    </span>
                                    {row.cancelledBadPoints > 0 && (
                                      <>
                                        <span className="text-slate-300 dark:text-slate-600">·</span>
                                        <span className="text-indigo-600 dark:text-indigo-400">
                                          ممسوح {row.cancelledBadPoints}
                                        </span>
                                      </>
                                    )}
                                    {row.netBadPoints > 0 && (
                                      <>
                                        <span className="text-slate-300 dark:text-slate-600">·</span>
                                        <span className="text-slate-500 dark:text-slate-400">
                                          باقي {row.goodPointsNeededForNextCancel}
                                        </span>
                                      </>
                                    )}
                                  </div>
                                </div>
                              </td>

                              {/* 8. Row Actions */}
                              <td className="py-3 px-2.5 text-center">
                                <div className="flex flex-col items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() => setDetailRow(row)}
                                    className={`w-full px-2 py-1.5 rounded-lg border text-[11px] font-black inline-flex items-center justify-center gap-1 cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
                                      isDarkMode
                                        ? 'bg-slate-800 border-slate-700 text-slate-200 hover:bg-slate-700'
                                        : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-100'
                                    }`}
                                  >
                                    <Eye className="w-3.5 h-3.5 shrink-0" />
                                    <span>التفاصيل</span>
                                  </button>

                                  {isStrictAdmin && row.needsImprovementAlert && (
                                    <button
                                      type="button"
                                      disabled={
                                        isSendingAlert ===
                                        `bad_points_5_alert_${row.delegateName}`
                                      }
                                      onClick={() =>
                                        handleSendBadPointsAlert(row, 'bad_points_5_alert')
                                      }
                                      className="w-full px-2 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[10px] font-black inline-flex items-center justify-center gap-1 cursor-pointer disabled:opacity-60 whitespace-nowrap shrink-0 transition-colors"
                                      title="إرسال إشعار النقاط السلبية الـ 5+ للمندوب"
                                    >
                                      <Send className="w-3 h-3 shrink-0" />
                                      <span>تنبيه</span>
                                    </button>
                                  )}
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  {/* Mobile & Tablet Ultra-Compact Scannable Row View (Zero Horizontal Scroll) */}
                  <div className="lg:hidden divide-y divide-slate-200/80 dark:divide-slate-800">
                    {rows.map((row, idx) => {
                      const isBest =
                        isStrictAdmin && sectionBest?.delegateName === row.delegateName;
                      const isWorst =
                        isStrictAdmin &&
                        sectionWorst?.delegateName === row.delegateName &&
                        rows.length > 1;
                      const scoreColor =
                        row.evaluationScore >= 80
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : row.evaluationScore >= 65
                          ? 'text-amber-600 dark:text-amber-400'
                          : 'text-rose-600 dark:text-rose-400';
                      const barColor =
                        row.evaluationScore >= 80
                          ? 'bg-emerald-500'
                          : row.evaluationScore >= 65
                          ? 'bg-amber-500'
                          : 'bg-rose-500';
                      const primaryWeightPct = isDaily || isWeekly ? row.dailyPct : row.monthlyPct;
                      const routePct = isDaily
                        ? row.dailyRouteCoveragePct
                        : row.monthlyRouteCoveragePct;
                      const routeTotal = isDaily
                        ? row.dailyRouteTotalShops
                        : row.monthlyRouteTotalShops;

                      return (
                        <div
                          key={`${section.periodKind}_m_${row.delegateName}`}
                          className={`px-2.5 py-2 space-y-1.5 ${
                            isBest
                              ? isDarkMode
                                ? 'bg-amber-950/15'
                                : 'bg-amber-50/40'
                              : row.needsImprovementAlert
                              ? isDarkMode
                                ? 'bg-rose-950/10'
                                : 'bg-rose-50/25'
                              : ''
                          }`}
                        >
                          {/* Row 1: Rank + Name + Status (right) | Score + Bar + Grade (left) */}
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-1.5 min-w-0 flex-1">
                              <span
                                className={`inline-flex items-center justify-center w-5 h-5 rounded-md text-[10px] font-black shrink-0 tabular-nums ${
                                  isBest
                                    ? 'bg-amber-500 text-slate-950'
                                    : isDarkMode
                                    ? 'bg-slate-800 text-slate-300'
                                    : 'bg-slate-100 text-slate-700'
                                }`}
                              >
                                {isBest ? <Trophy className="w-3 h-3" /> : idx + 1}
                              </span>
                              <button
                                type="button"
                                onClick={() => setDetailRow(row)}
                                className="text-[12.5px] font-black text-slate-900 dark:text-white leading-tight truncate cursor-pointer text-right"
                              >
                                {row.delegateName}
                              </button>
                              <span
                                className={`text-[10px] font-bold shrink-0 whitespace-nowrap ${
                                  isBest
                                    ? 'text-amber-600 dark:text-amber-400'
                                    : row.needsImprovementAlert
                                    ? 'text-rose-600 dark:text-rose-400'
                                    : isDaily
                                    ? row.todaySalesEnded
                                      ? 'text-emerald-600 dark:text-emerald-400'
                                      : 'text-sky-600 dark:text-sky-400'
                                    : 'text-slate-500 dark:text-slate-400'
                                }`}
                              >
                                ·{' '}
                                {isBest
                                  ? 'الأفضل'
                                  : row.needsImprovementAlert
                                  ? 'تنبيه 5+'
                                  : isWorst
                                  ? 'الأقل'
                                  : isDaily
                                  ? row.todaySalesEnded
                                    ? 'مكتمل'
                                    : 'قيد العمل'
                                  : `${row.activeDaysCount} ي`}
                              </span>
                            </div>

                            <div className="flex items-center gap-1.5 shrink-0 tabular-nums">
                              <div className="hidden xs:block w-10 h-1.5 rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden">
                                <div
                                  className={`h-full rounded-full ${barColor}`}
                                  style={{ width: `${row.evaluationScore}%` }}
                                />
                              </div>
                              <span className={`text-sm font-black leading-none ${scoreColor}`}>
                                {row.evaluationScore}%
                              </span>
                              <span className="text-[9.5px] font-bold text-slate-500 dark:text-slate-400">
                                {row.gradeLabel}
                              </span>
                            </div>
                          </div>

                          {/* Row 2: Aligned 4-Column Mini Metrics Strip */}
                          <div
                            className={`grid grid-cols-4 gap-px rounded-lg overflow-hidden text-center tabular-nums border ${
                              isDarkMode
                                ? 'border-slate-800 bg-slate-800'
                                : 'border-slate-200/90 bg-slate-200/80'
                            }`}
                          >
                            <div className={`py-1 px-1 ${isDarkMode ? 'bg-slate-900' : 'bg-slate-50/70'}`}>
                              <div className="text-[8.5px] font-bold text-slate-400 leading-none">الوزن</div>
                              <div
                                className={`text-[10.5px] font-black leading-tight mt-0.5 ${
                                  primaryWeightPct > 80
                                    ? 'text-emerald-600 dark:text-emerald-400'
                                    : primaryWeightPct < 70 && primaryWeightPct > 0
                                    ? 'text-rose-600 dark:text-rose-400'
                                    : 'text-slate-800 dark:text-slate-100'
                                }`}
                              >
                                {primaryWeightPct}%
                              </div>
                            </div>
                            <div className={`py-1 px-1 ${isDarkMode ? 'bg-slate-900' : 'bg-slate-50/70'}`}>
                              <div className="text-[8.5px] font-bold text-slate-400 leading-none">الكراتين</div>
                              <div className="text-[10.5px] font-black text-slate-800 dark:text-slate-100 leading-tight mt-0.5 truncate">
                                {formatWithCommas(row.totalCartons)}
                              </div>
                            </div>
                            <div className={`py-1 px-1 ${isDarkMode ? 'bg-slate-900' : 'bg-slate-50/70'}`}>
                              <div className="text-[8.5px] font-bold text-slate-400 leading-none">المسار</div>
                              <div
                                className={`text-[10.5px] font-black leading-tight mt-0.5 ${
                                  routeTotal === 0
                                    ? 'text-slate-400'
                                    : routePct >= 80
                                    ? 'text-emerald-600 dark:text-emerald-400'
                                    : routePct <= 50
                                    ? 'text-rose-600 dark:text-rose-400'
                                    : 'text-slate-800 dark:text-slate-100'
                                }`}
                              >
                                {routeTotal > 0 ? `${routePct}%` : '—'}
                              </div>
                            </div>
                            <div className={`py-1 px-1 ${isDarkMode ? 'bg-slate-900' : 'bg-slate-50/70'}`}>
                              <div className="text-[8.5px] font-bold text-slate-400 leading-none">الراجع</div>
                              <div
                                className={`text-[10px] font-black leading-tight mt-0.5 truncate ${
                                  row.isReturnsOverLimit
                                    ? 'text-rose-600 dark:text-rose-400'
                                    : 'text-emerald-600 dark:text-emerald-400'
                                }`}
                              >
                                {formatWithCommas(row.actualReturnKg)}/{formatWithCommas(row.allowedReturnKg)}
                              </div>
                            </div>
                          </div>

                          {/* Row 3: Compact Points Line + Crisp Action Buttons */}
                          <div className="flex items-center justify-between gap-1.5">
                            <div className="flex items-center gap-1.5 text-[10px] font-black tabular-nums min-w-0 flex-wrap">
                              <span className="text-emerald-600 dark:text-emerald-400 whitespace-nowrap">
                                +{row.rawGoodPoints}
                              </span>
                              <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">·</span>
                              <span className="text-rose-600 dark:text-rose-400 whitespace-nowrap">
                                -{row.rawBadPoints}
                              </span>
                              <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">·</span>
                              <span className="text-indigo-600 dark:text-indigo-400 whitespace-nowrap">
                                مسح {row.cancelledBadPoints}
                              </span>
                              <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">·</span>
                              <span
                                className={`whitespace-nowrap ${
                                  row.netBadPoints >= 5
                                    ? 'text-rose-600 dark:text-rose-400'
                                    : 'text-slate-700 dark:text-slate-200'
                                }`}
                              >
                                صافي {row.netBadPoints}
                              </span>
                            </div>

                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                onClick={() => setDetailRow(row)}
                                className={`px-2 py-1 rounded-lg border text-[10px] font-black inline-flex items-center justify-center gap-1 cursor-pointer whitespace-nowrap min-h-[28px] ${
                                  isDarkMode
                                    ? 'bg-slate-800 border-slate-700 text-slate-200 hover:bg-slate-700'
                                    : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                                }`}
                              >
                                <Eye className="w-3 h-3 shrink-0" />
                                <span>التفاصيل</span>
                              </button>

                              {isStrictAdmin && row.needsImprovementAlert && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleSendBadPointsAlert(row, 'bad_points_5_alert')
                                  }
                                  className="px-2 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[10px] font-black inline-flex items-center justify-center gap-1 cursor-pointer whitespace-nowrap min-h-[28px]"
                                  title="إرسال إشعار النقاط السلبية الـ 5+ للمندوب"
                                >
                                  <Send className="w-3 h-3 shrink-0" />
                                  <span>تنبيه</span>
                                </button>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </>
              )}
            </div>
          );
        })}
      </div>

      {/* Rules Reference Card + Comprehensive Guide — BOTH Collapsible on Mobile to Cut Vertical Height */}
      <div
        className={`rounded-2xl border p-2.5 sm:p-4 text-xs ${
          isDarkMode
            ? 'bg-slate-900 border-slate-800 text-slate-300'
            : 'bg-white border-slate-200 text-slate-700 shadow-xs'
        }`}
      >
        <button
          type="button"
          onClick={() => setShowRulesMobile((prev) => !prev)}
          className="w-full flex items-center justify-between gap-2 text-right cursor-pointer lg:cursor-default min-h-[32px]"
        >
          <span className="font-black text-[11.5px] sm:text-sm text-slate-900 dark:text-white flex items-center gap-1.5 sm:gap-2 min-w-0">
            <Award className="w-4 h-4 text-emerald-500 shrink-0" />
            <span className="truncate">ضوابط التقييم ودليل المندوب</span>
          </span>
          <span className="lg:hidden inline-flex items-center gap-1 text-[10.5px] font-black text-emerald-600 dark:text-emerald-400 shrink-0">
            <span>{showRulesMobile ? 'إخفاء' : 'عرض'}</span>
            {showRulesMobile ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
          </span>
        </button>

        <div className={`${showRulesMobile ? 'block' : 'hidden lg:block'} mt-2.5 space-y-2.5 sm:space-y-3`}>
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2 sm:gap-2.5 font-bold text-[10.5px] sm:text-[11px] leading-relaxed">
            <div
              className={`p-2.5 sm:p-3 rounded-xl border space-y-1 ${
                isDarkMode ? 'bg-slate-800/50 border-slate-700/80' : 'bg-slate-50 border-slate-200'
              }`}
            >
              <div className="font-black text-slate-900 dark:text-white flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5 text-sky-500 shrink-0" />
                <span>1. الالتزام بالدوام (8:00 ص – 4:30 م)</span>
              </div>
              <p>
                • التبكير بإدخال الفواتير قبل 8:00 ص: <span className="text-emerald-600 dark:text-emerald-400 font-black">+1 نقطة مكافأة</span>.<br />
                • التأخير بعد الساعة 9:00 ص: <span className="text-rose-600 dark:text-rose-400 font-black">-1 نقطة سلبية</span>.
              </p>
            </div>

            <div
              className={`p-2.5 sm:p-3 rounded-xl border space-y-1 ${
                isDarkMode ? 'bg-slate-800/50 border-slate-700/80' : 'bg-slate-50 border-slate-200'
              }`}
            >
              <div className="font-black text-slate-900 dark:text-white flex items-center gap-1.5">
                <Scale className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                <span>2. تحقيق الأهداف (يومي وشهري)</span>
              </div>
              <p>
                • إنجاز أكثر من 80% من الوزن: <span className="text-emerald-600 dark:text-emerald-400 font-black">+1 مكافأة يومي / +2 شهري</span>.<br />
                • النزول عن 70% من الوزن: <span className="text-rose-600 dark:text-rose-400 font-black">-1 سلبية يومي / -2 شهري</span>.
              </p>
            </div>

            <div
              className={`p-2.5 sm:p-3 rounded-xl border space-y-1 ${
                isDarkMode ? 'bg-slate-800/50 border-slate-700/80' : 'bg-slate-50 border-slate-200'
              }`}
            >
              <div className="font-black text-slate-900 dark:text-white flex items-center gap-1.5">
                <Target className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
                <span>3. تغطية المسار (أخذ فاتورة للزبون)</span>
              </div>
              <p>
                • تغطية 80% فأكثر: <span className="text-emerald-600 dark:text-emerald-400 font-black">+1 مكافأة يومي / +5 مكافأة شهري</span>.<br />
                • تغطية 50% أو أقل: <span className="text-rose-600 dark:text-rose-400 font-black">-1 سلبية يومي / -5 سلبية شهري</span>.
              </p>
            </div>

            <div
              className={`p-2.5 sm:p-3 rounded-xl border space-y-1 ${
                isDarkMode ? 'bg-slate-800/50 border-slate-700/80' : 'bg-slate-50 border-slate-200'
              }`}
            >
              <div className="font-black text-slate-900 dark:text-white flex items-center gap-1.5">
                <Package className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                <span>4. الكراتين والراجع والغرامات</span>
              </div>
              <p>
                • تجاوز <strong>400 كارتون يومياً</strong> يمنح <span className="text-emerald-600 dark:text-emerald-400 font-black">+1 مكافأة</span>، وتجاوز <strong>1,000 كارتون شهرياً</strong> يمنح <span className="text-emerald-600 dark:text-emerald-400 font-black">+2 مكافأة</span>.<br />
                • تجاوز الراجع أو تسجيل <strong>غرامة جديدة</strong> يخصم <span className="text-rose-600 dark:text-rose-400 font-black">نقاطاً سلبية تلقائياً</span> (افتراضياً -1 سلبية أو حسب المحدد للغرامة) مع توضيح سبب الخصم في تفاصيل التقييم.
              </p>
            </div>

            <div
              className={`p-2.5 sm:p-3 rounded-xl border space-y-1 ${
                isDarkMode ? 'bg-indigo-950/35 border-indigo-500/30' : 'bg-indigo-50/70 border-indigo-200'
              }`}
            >
              <div className="font-black text-indigo-800 dark:text-indigo-300 flex items-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                <span>5. إلغاء النقاط السلبية بنقاط المكافأة</span>
              </div>
              <p>
                • كل <strong>5 نقاط مكافأة</strong> تمسح <strong>1 نقطة سلبية</strong> تلقائياً.<br />
                • كل <strong>10 نقاط مكافأة</strong> تمسح <strong>3 نقاط سلبية</strong> تلقائياً.<br />
                • عند بقاء 5 نقاط سلبية صافية يظهر تنبيه تحسين فوري.
              </p>
            </div>

            <div
              className={`p-2.5 sm:p-3 rounded-xl border space-y-1 ${
                isDarkMode ? 'bg-slate-800/50 border-slate-700/80' : 'bg-slate-50 border-slate-200'
              }`}
            >
              <div className="font-black text-slate-900 dark:text-white flex items-center gap-1.5">
                <BellRing className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                <span>6. احتساب اليوم وإشعارات نهاية الدوام</span>
              </div>
              <p>
                • تُحتسب نقاط اليوم وتُرسل للمندوب خلاصة تقريره وتقييمه اليومي مع إشعار أفضل مندوب اليوم فور إنهاء مبيعاته أو انتهاء وقت المبيعات.
              </p>
            </div>
          </div>

          {/* Comprehensive Delegate Guide Card: Benefits, Penalties & 3-Month Termination Rule */}
          <div
            className={`p-3 sm:p-4 rounded-xl border space-y-2.5 text-xs leading-relaxed ${
              isDarkMode
                ? 'bg-gradient-to-br from-slate-900 via-slate-900 to-rose-950/20 border-rose-900/40 text-slate-200'
                : 'bg-gradient-to-br from-slate-50 via-white to-rose-50/50 border-rose-200 text-slate-800'
            }`}
          >
            <div className="flex items-center gap-2 font-black text-xs sm:text-sm text-rose-700 dark:text-rose-400 border-b pb-2 border-slate-200 dark:border-slate-800">
              <ShieldAlert className="w-4 h-4 shrink-0" />
              <span>دليل المندوب الشامل: فوائد التقييم، محاذير الإهمال، وسياسة الـ 3 أشهر للفصل</span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 font-bold text-[10.5px] sm:text-[11px]">
              <div
                className={`p-2.5 sm:p-3 rounded-xl border space-y-1.5 ${
                  isDarkMode ? 'bg-emerald-950/25 border-emerald-500/30' : 'bg-emerald-50/70 border-emerald-200'
                }`}
              >
                <div className="font-black text-emerald-800 dark:text-emerald-300 flex items-center gap-1.5 text-xs">
                  <Award className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  <span>فوائد ومميزات التقييم العالي والمكافآت</span>
                </div>
                <ul className="space-y-1 text-slate-700 dark:text-slate-300">
                  <li>• <strong>الحوافز والتقدير المالي:</strong> التقييم الممتاز (أعلى من 85%) يضمن لك حوافز شهرية وتكريم مستمر كأفضل مندوب.</li>
                  <li>• <strong>مسح النقاط السلبية:</strong> كل 5 نقاط مكافأة تمسح 1 نقطة سلبية، وكل 10 نقاط مكافأة تمسح 3 نقاط سلبية تلقائياً.</li>
                  <li>• <strong>الأمان الوظيفي والترقية:</strong> التزامك المستمر بالدوام وتغطية المسار وتحقيق الأهداف يعزز مكانتك وثقة الإدارة بك.</li>
                </ul>
              </div>

              <div
                className={`p-2.5 sm:p-3 rounded-xl border space-y-1.5 ${
                  isDarkMode ? 'bg-rose-950/30 border-rose-500/40' : 'bg-rose-50/80 border-rose-200'
                }`}
              >
                <div className="font-black text-rose-800 dark:text-rose-300 flex items-center gap-1.5 text-xs">
                  <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
                  <span>مضار الإهمال وسياسة الـ (3 أشهر مندوب سيء يتم فصله)</span>
                </div>
                <ul className="space-y-1 text-slate-700 dark:text-slate-300">
                  <li>• <strong>تراكم النقاط السلبية:</strong> الوصول إلى 5+ نقاط سلبية صافية أو تكرار التأخير وضعف التغطية يرسل إنذارات حمراء للإدارة.</li>
                  <li>• <strong>سياسة الـ 3 أشهر الحازمة:</strong> إذا استمر تقييم المندوب ضعيفاً أو سيئاً وغير ملتزم بالمعايير طوال <strong>3 أشهر متتالية</strong>، يتم اتخاذ قرار <strong>فصل المندوب نهائياً</strong> لضمان كفاءة العمل.</li>
                  <li>• <strong>الخصومات والغرامات:</strong> تكرار تجاوز الراجع أو التأخر يترتب عليه غرامات مالية وخصومات تؤثر على صافي أرباحك الشهرية.</li>
                </ul>
              </div>
            </div>

            <div className="pt-1 text-[10.5px] font-bold text-slate-500 dark:text-slate-400 text-center border-t border-slate-200/80 dark:border-slate-800">
              نظام التقييم والالتزام مصمم لمكافأة المندوبين المجتهدين وحماية بيئة العمل — حافظ على سجلك الأخضر دائماً.
            </div>
          </div>
        </div>
      </div>

      {/* Delegate Evaluation Details Modal — Compact & Streamlined */}
      {activeDetailRow && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 bg-black/55 backdrop-blur-sm"
          onClick={() => setDetailRow(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className={`w-full max-w-2xl max-h-[90vh] flex flex-col rounded-2xl border shadow-2xl overflow-hidden ${
              isDarkMode
                ? 'bg-slate-900 border-slate-700 text-slate-100'
                : 'bg-white border-slate-200 text-slate-900'
            }`}
          >
            {/* Compact Header */}
            <div
              className={`px-3 sm:px-5 py-2.5 sm:py-3.5 border-b flex items-center justify-between gap-2 sm:gap-3 shrink-0 ${
                isDarkMode ? 'border-slate-800 bg-slate-900' : 'border-slate-200 bg-slate-50/90'
              }`}
            >
              <div className="min-w-0 space-y-0.5">
                <h3 className="text-sm sm:text-base font-black leading-snug truncate">
                  {activeDetailRow.delegateName}
                </h3>
                <div className="flex items-center gap-1 flex-wrap text-[10px] sm:text-[11px] font-bold text-slate-500 dark:text-slate-400">
                  <span>{activeDetailRow.periodLabel}</span>
                  <span aria-hidden="true">·</span>
                  <span>{activeDetailRow.gradeLabel}</span>
                  <span aria-hidden="true">·</span>
                  <span>{activeDetailRow.todayStatusLabel}</span>
                </div>
              </div>

              <div className="flex items-center gap-2 sm:gap-3 shrink-0">
                <div
                  className={`text-lg sm:text-xl font-black tabular-nums ${
                    activeDetailRow.evaluationScore >= 85
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : activeDetailRow.evaluationScore >= 70
                      ? 'text-sky-600 dark:text-sky-400'
                      : activeDetailRow.evaluationScore >= 50
                      ? 'text-amber-600 dark:text-amber-400'
                      : 'text-rose-600 dark:text-rose-400'
                  }`}
                >
                  {activeDetailRow.evaluationScore}%
                </div>

                <button
                  type="button"
                  onClick={() => setDetailRow(null)}
                  aria-label="إغلاق"
                  className={`p-1.5 rounded-xl transition-colors cursor-pointer ${
                    isDarkMode
                      ? 'text-slate-400 hover:text-slate-100 hover:bg-slate-800'
                      : 'text-slate-500 hover:text-slate-900 hover:bg-slate-200/70'
                  }`}
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Slim Body */}
            <div className="p-3 sm:p-5 overflow-y-auto space-y-2.5 sm:space-y-4">
              {/* Compact Summary Strip (Points + Operational Highlights + Penalties) */}
              <div
                className={`rounded-xl border overflow-hidden ${
                  isDarkMode ? 'border-slate-800' : 'border-slate-200'
                }`}
              >
                {/* 4-cell Points Balance */}
                <div
                  className={`grid grid-cols-4 gap-px text-center tabular-nums ${
                    isDarkMode ? 'bg-slate-800' : 'bg-slate-200'
                  }`}
                >
                  <div className={`py-2.5 px-2 ${isDarkMode ? 'bg-slate-900' : 'bg-white'}`}>
                    <div className="text-base font-black text-emerald-600 dark:text-emerald-400">
                      +{activeDetailRow.rawGoodPoints}
                    </div>
                    <div className="text-[10px] font-bold text-slate-500">مكافأة</div>
                  </div>
                  <div className={`py-2.5 px-2 ${isDarkMode ? 'bg-slate-900' : 'bg-white'}`}>
                    <div className="text-base font-black text-rose-600 dark:text-rose-400">
                      -{activeDetailRow.rawBadPoints}
                    </div>
                    <div className="text-[10px] font-bold text-slate-500">سلبية مسجلة</div>
                  </div>
                  <div className={`py-2.5 px-2 ${isDarkMode ? 'bg-slate-900' : 'bg-white'}`}>
                    <div className="text-base font-black text-indigo-600 dark:text-indigo-400">
                      {activeDetailRow.cancelledBadPoints}
                    </div>
                    <div className="text-[10px] font-bold text-slate-500">ممسوحة</div>
                  </div>
                  <div className={`py-2.5 px-2 ${isDarkMode ? 'bg-slate-900' : 'bg-white'}`}>
                    <div
                      className={`text-base font-black ${
                        activeDetailRow.netBadPoints >= 5
                          ? 'text-rose-600 dark:text-rose-400'
                          : 'text-slate-900 dark:text-slate-100'
                      }`}
                    >
                      {activeDetailRow.netBadPoints}
                    </div>
                    <div className="text-[10px] font-bold text-slate-500">صافي السلبية</div>
                  </div>
                </div>

                {/* Compact Operational Metrics & Penalties Row */}
                <div
                  className={`grid grid-cols-2 sm:grid-cols-4 gap-px border-t text-[11px] tabular-nums ${
                    isDarkMode ? 'border-slate-800 bg-slate-800' : 'border-slate-200 bg-slate-200'
                  }`}
                >
                  <div className={`px-3 py-2 ${isDarkMode ? 'bg-slate-900/90' : 'bg-slate-50/70'}`}>
                    <div className="text-[10px] font-bold text-slate-500">الدوام</div>
                    <div className="font-black text-slate-800 dark:text-slate-200">
                      مبكر {activeDetailRow.earlyDaysCount} · متأخر {activeDetailRow.lateDaysCount}
                    </div>
                  </div>
                  <div className={`px-3 py-2 ${isDarkMode ? 'bg-slate-900/90' : 'bg-slate-50/70'}`}>
                    <div className="text-[10px] font-bold text-slate-500">الوزن والكراتين</div>
                    <div className="font-black text-slate-800 dark:text-slate-200">
                      {activeDetailRow.dailyPct}%/{activeDetailRow.monthlyPct}% · {formatWithCommas(activeDetailRow.totalCartons)} كرتون
                    </div>
                  </div>
                  <div className={`px-3 py-2 ${isDarkMode ? 'bg-slate-900/90' : 'bg-slate-50/70'}`}>
                    <div className="text-[10px] font-bold text-slate-500">المسار والراجع</div>
                    <div className="font-black text-slate-800 dark:text-slate-200">
                      {activeDetailRow.dailyRouteTotalShops > 0 ? `${activeDetailRow.dailyRouteCoveragePct}%` : '—'} · {formatWithCommas(activeDetailRow.actualReturnKg)}/{formatWithCommas(activeDetailRow.allowedReturnKg)} كغم
                    </div>
                  </div>
                  <div className={`px-3 py-2 ${isDarkMode ? 'bg-slate-900/90' : 'bg-slate-50/70'}`}>
                    <div className="text-[10px] font-bold text-slate-500">الغرامات المسجلة</div>
                    <div
                      className={`font-black ${
                        activeDetailRow.penaltiesCount > 0
                          ? 'text-rose-600 dark:text-rose-400'
                          : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      {activeDetailRow.penaltiesCount > 0 ? (
                        <div className="space-y-0.5">
                          <div>
                            {activeDetailRow.penaltiesCount} غرامة ({formatWithCommas(activeDetailRow.penaltiesTotalAmount)} د.ع)
                          </div>
                          {activeDetailRow.penaltiesDeductedPoints > 0 && (
                            <div className="text-[10px] font-black text-rose-600 dark:text-rose-400">
                              خصم تلقائي: -{activeDetailRow.penaltiesDeductedPoints} سلبية
                            </div>
                          )}
                        </div>
                      ) : (
                        'لا توجد غرامات'
                      )}
                    </div>
                  </div>
                </div>

                {/* Slim Erasure Progress Line (Full Text Visible on Mobile) */}
                <div
                  className={`px-3.5 py-2 border-t flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 sm:gap-3 text-[11px] font-bold ${
                    isDarkMode
                      ? 'border-slate-800 bg-slate-800/40 text-slate-300'
                      : 'border-slate-200 bg-white text-slate-600'
                  }`}
                >
                  <span className="min-w-0 leading-relaxed">
                    {activeDetailRow.netBadPoints > 0 ? (
                      <>
                        تبقّت{' '}
                        <strong className="font-black text-indigo-600 dark:text-indigo-400 tabular-nums">
                          {activeDetailRow.goodPointsNeededForNextCancel}
                        </strong>{' '}
                        مكافأة لمسح سلبية (كل 5 مكافأة تمسح 1 · كل 10 تمسح 3)
                      </>
                    ) : (
                      <span className="text-emerald-700 dark:text-emerald-400">
                        السجل نظيف (محذوفة بنقاط المكافأة: {activeDetailRow.cancelledBadPoints})
                      </span>
                    )}
                  </span>
                  {activeDetailRow.netBadPoints > 0 && (
                    <div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
                      <div className="w-24 sm:w-20 h-1.5 rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden">
                        <div
                          className="h-full rounded-full bg-indigo-600 dark:bg-indigo-400"
                          style={{ width: `${Math.min(100, Math.max(0, activeDetailRow.progressInFivePct))}%` }}
                        />
                      </div>
                      <span className="text-[10px] font-black tabular-nums text-indigo-600 dark:text-indigo-400">
                        {activeDetailRow.progressInFivePct}%
                      </span>
                    </div>
                  )}
                </div>
              </div>

              {/* Filterable Points Ledger */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="text-xs font-black text-slate-700 dark:text-slate-200">
                    سجل النقاط والغرامات المسجلة
                  </span>

                  <div
                    className={`inline-flex items-center gap-1 p-0.5 rounded-xl border ${
                      isDarkMode ? 'bg-slate-800/70 border-slate-700' : 'bg-slate-100 border-slate-200'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setDetailPointsFilter('all')}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-black transition-colors cursor-pointer ${
                        detailPointsFilter === 'all'
                          ? isDarkMode
                            ? 'bg-slate-900 text-white shadow-xs'
                            : 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      الكل ({activeDetailRow.goodReasons.length + activeDetailRow.badReasons.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setDetailPointsFilter('good')}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-black transition-colors cursor-pointer ${
                        detailPointsFilter === 'good'
                          ? 'bg-emerald-600 text-white shadow-xs'
                          : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      المكافآت (+{activeDetailRow.rawGoodPoints})
                    </button>
                    <button
                      type="button"
                      onClick={() => setDetailPointsFilter('bad')}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-black transition-colors cursor-pointer ${
                        detailPointsFilter === 'bad'
                          ? 'bg-rose-600 text-white shadow-xs'
                          : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      السلبية (-{activeDetailRow.rawBadPoints})
                    </button>
                  </div>
                </div>

                {/* Compact Combined/Filtered List */}
                <div className="space-y-3">
                  {(detailPointsFilter === 'all' || detailPointsFilter === 'good') && (
                    <div
                      className={`rounded-xl border overflow-hidden ${
                        isDarkMode ? 'border-emerald-500/30 bg-slate-900' : 'border-emerald-200 bg-white'
                      }`}
                    >
                      <div
                        className={`px-3.5 py-2 border-b flex items-center justify-between text-[11px] font-black ${
                          isDarkMode
                            ? 'border-emerald-500/25 bg-emerald-950/35 text-emerald-300'
                            : 'border-emerald-100 bg-emerald-50/70 text-emerald-800'
                        }`}
                      >
                        <span className="flex items-center gap-1.5">
                          <ThumbsUp className="w-3.5 h-3.5 shrink-0" />
                          <span>نقاط المكافأة ({activeDetailRow.goodReasons.length})</span>
                        </span>
                        <span className="tabular-nums">+{activeDetailRow.rawGoodPoints}</span>
                      </div>

                      {activeDetailRow.goodReasons.length === 0 ? (
                        <div className="px-3.5 py-3 text-center text-[11px] font-bold text-slate-500 dark:text-slate-400">
                          لا توجد نقاط مكافأة مسجلة في هذه الفترة.
                        </div>
                      ) : (
                        <div className={`divide-y ${isDarkMode ? 'divide-slate-800' : 'divide-slate-100'}`}>
                          {activeDetailRow.goodReasons.map((r) => (
                            <div
                              key={r.id}
                              className="px-3.5 py-2 flex items-center justify-between gap-3 text-xs"
                            >
                              <div className="min-w-0 flex-1">
                                <div className="font-bold text-slate-900 dark:text-slate-100 leading-snug">
                                  {r.title}
                                </div>
                                <div className="text-[10px] font-bold text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
                                  {r.dateString ? `${formatDateShort(r.dateString)} · ` : ''}
                                  {r.source === 'manual' ? 'إضافة يدوية' : 'احتساب تلقائي'}
                                </div>
                              </div>
                              <div className="flex items-center gap-1.5 shrink-0">
                                <span className="font-black text-emerald-600 dark:text-emerald-400 tabular-nums">
                                  +{r.points}
                                </span>
                                {isStrictAdmin && r.source === 'manual' && (
                                  <button
                                    type="button"
                                    onClick={() => handleDeleteManualPoint(r.id)}
                                    className="p-1 rounded-lg text-rose-500 hover:bg-rose-500/10 cursor-pointer"
                                    title="حذف النقطة اليدوية"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {(detailPointsFilter === 'all' || detailPointsFilter === 'bad') && (
                    <div
                      className={`rounded-xl border overflow-hidden ${
                        isDarkMode ? 'border-rose-500/30 bg-slate-900' : 'border-rose-200 bg-white'
                      }`}
                    >
                      <div
                        className={`px-3.5 py-2 border-b flex items-center justify-between text-[11px] font-black ${
                          isDarkMode
                            ? 'border-rose-500/25 bg-rose-950/35 text-rose-300'
                            : 'border-rose-100 bg-rose-50/70 text-rose-800'
                        }`}
                      >
                        <span className="flex items-center gap-1.5">
                          <ThumbsDown className="w-3.5 h-3.5 shrink-0" />
                          <span>النقاط السلبية والغرامات ({activeDetailRow.badReasons.length})</span>
                        </span>
                        <span className="tabular-nums">-{activeDetailRow.rawBadPoints}</span>
                      </div>

                      {activeDetailRow.badReasons.length === 0 ? (
                        <div className="px-3.5 py-3 text-center text-[11px] font-bold text-emerald-600 dark:text-emerald-400">
                          لا توجد أي نقاط سلبية أو غرامات مسجلة في هذه الفترة.
                        </div>
                      ) : (
                        <div className={`divide-y ${isDarkMode ? 'divide-slate-800' : 'divide-slate-100'}`}>
                          {activeDetailRow.badReasons.map((r) => (
                            <div
                              key={r.id}
                              className={`px-3.5 py-2.5 flex items-start justify-between gap-3 text-xs ${
                                r.source === 'penalty'
                                  ? isDarkMode
                                    ? 'border-r-2 border-r-rose-500 bg-rose-950/20'
                                    : 'border-r-2 border-r-rose-500 bg-rose-50/45'
                                  : ''
                              }`}
                            >
                              <div className="min-w-0 flex-1">
                                {r.source === 'penalty' ? (
                                  <div className="space-y-1">
                                    <div className="font-bold text-slate-900 dark:text-slate-100 leading-snug">
                                      <span className="font-black text-rose-700 dark:text-rose-400">
                                        سبب الخصم (غرامة):{' '}
                                      </span>
                                      <span>{r.deductionReason || r.title}</span>
                                    </div>
                                    <div className="flex items-center gap-x-2 gap-y-0.5 flex-wrap text-[10px] font-bold text-slate-600 dark:text-slate-300 tabular-nums">
                                      <span className="text-rose-600 dark:text-rose-400 font-black">
                                        خصم تلقائي من التقييم
                                      </span>
                                      {r.penaltyAmount && r.penaltyAmount > 0 && (
                                        <>
                                          <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">·</span>
                                          <span>المبلغ: {formatWithCommas(r.penaltyAmount)} د.ع</span>
                                        </>
                                      )}
                                      {r.dateString && (
                                        <>
                                          <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">·</span>
                                          <span>التاريخ: {formatDateShort(r.dateString)}</span>
                                        </>
                                      )}
                                      {r.penaltyTime && (
                                        <>
                                          <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">·</span>
                                          <span dir="ltr">{r.penaltyTime}</span>
                                        </>
                                      )}
                                    </div>
                                    {r.penaltyNotes && (
                                      <div className="text-[10.5px] font-bold text-slate-500 dark:text-slate-400 leading-snug">
                                        ملاحظة الغرامة: {r.penaltyNotes}
                                      </div>
                                    )}
                                  </div>
                                ) : (
                                  <>
                                    <div className="font-bold text-slate-900 dark:text-slate-100 leading-snug">
                                      {r.title}
                                    </div>
                                    <div className="text-[10px] font-bold text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
                                      {r.dateString ? `${formatDateShort(r.dateString)} · ` : ''}
                                      {r.source === 'manual' ? 'إضافة يدوية' : 'احتساب تلقائي'}
                                    </div>
                                  </>
                                )}
                              </div>
                              <div className="flex items-center gap-1.5 shrink-0 pt-0.5">
                                <span className="font-black text-rose-600 dark:text-rose-400 tabular-nums">
                                  -{r.points}
                                </span>
                                {isStrictAdmin && r.source === 'manual' && (
                                  <button
                                    type="button"
                                    onClick={() => handleDeleteManualPoint(r.id)}
                                    className="p-1 rounded-lg text-rose-500 hover:bg-rose-500/10 cursor-pointer"
                                    title="حذف النقطة اليدوية"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Compact Footer */}
            <div
              className={`px-4 sm:px-5 py-2.5 border-t flex items-center justify-between gap-3 shrink-0 ${
                isDarkMode ? 'border-slate-800 bg-slate-900' : 'border-slate-200 bg-slate-50/90'
              }`}
            >
              {isStrictAdmin ? (
                <button
                  type="button"
                  onClick={() => {
                    setPointForm({
                      delegateName: activeDetailRow.delegateName,
                      pointType: 'good',
                      points: 1,
                      reason: '',
                      dateString: baghdadToday,
                    });
                    setShowAddPointModal(true);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>إضافة نقطة للمندوب</span>
                </button>
              ) : (
                <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
                  التقييم محدث تلقائياً
                </span>
              )}

              <button
                type="button"
                onClick={() => setDetailRow(null)}
                className={`px-4 py-1.5 rounded-xl border text-xs font-black cursor-pointer whitespace-nowrap shrink-0 ${
                  isDarkMode
                    ? 'bg-slate-800 border-slate-700 text-slate-200 hover:bg-slate-700'
                    : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-100'
                }`}
              >
                إغلاق
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Admin: Add Manual Commitment Point Modal */}
      {isStrictAdmin && showAddPointModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 bg-black/50 backdrop-blur-sm"
          onClick={() => setShowAddPointModal(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className={`w-full max-w-md max-h-[92vh] flex flex-col rounded-2xl border shadow-2xl overflow-hidden ${
              isDarkMode
                ? 'bg-slate-900 border-slate-700 text-slate-100'
                : 'bg-white border-slate-200 text-slate-900'
            }`}
          >
            <div
              className={`px-3.5 py-2.5 sm:px-5 sm:py-4 border-b flex items-center justify-between shrink-0 ${
                isDarkMode ? 'border-slate-800' : 'border-slate-200 bg-slate-50'
              }`}
            >
              <h3 className="text-sm sm:text-base font-black">إضافة نقطة التزام / مكافأة</h3>
              <button
                type="button"
                onClick={() => setShowAddPointModal(false)}
                className="p-1.5 rounded-xl text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveManualPoint} className="p-3.5 sm:p-5 overflow-y-auto space-y-2.5 sm:space-y-3.5">
              <div className="space-y-1">
                <label className="block text-xs font-black">المندوب *</label>
                <select
                  value={pointForm.delegateName}
                  onChange={(e) =>
                    setPointForm((prev) => ({ ...prev, delegateName: e.target.value }))
                  }
                  required
                  className={`w-full px-3 py-2.5 rounded-xl border text-xs font-bold outline-none ${
                    isDarkMode
                      ? 'bg-slate-800 border-slate-700 text-slate-100'
                      : 'bg-slate-50 border-slate-300 text-slate-900'
                  }`}
                >
                  <option value="">-- اختر المندوب --</option>
                  {evaluatedDelegatesList.map((d) => (
                    <option key={d.name} value={d.name}>
                      {d.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() =>
                    setPointForm((prev) => ({ ...prev, pointType: 'good' }))
                  }
                  className={`py-2.5 rounded-xl border text-xs font-black flex items-center justify-center gap-1.5 cursor-pointer ${
                    pointForm.pointType === 'good'
                      ? 'bg-emerald-600 border-emerald-600 text-white'
                      : isDarkMode
                      ? 'bg-slate-800 border-slate-700 text-slate-300'
                      : 'bg-slate-50 border-slate-200 text-slate-700'
                  }`}
                >
                  <ThumbsUp className="w-3.5 h-3.5" />
                  <span>نقطة مكافأة (+)</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setPointForm((prev) => ({ ...prev, pointType: 'bad' }))
                  }
                  className={`py-2.5 rounded-xl border text-xs font-black flex items-center justify-center gap-1.5 cursor-pointer ${
                    pointForm.pointType === 'bad'
                      ? 'bg-rose-600 border-rose-600 text-white'
                      : isDarkMode
                      ? 'bg-slate-800 border-slate-700 text-slate-300'
                      : 'bg-slate-50 border-slate-200 text-slate-700'
                  }`}
                >
                  <ThumbsDown className="w-3.5 h-3.5" />
                  <span>نقطة سلبية (-)</span>
                </button>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div className="space-y-1">
                  <label className="block text-xs font-black">عدد النقاط *</label>
                  <input
                    type="number"
                    min={1}
                    max={20}
                    value={pointForm.points}
                    onChange={(e) =>
                      setPointForm((prev) => ({
                        ...prev,
                        points: Math.max(1, Number(e.target.value) || 1),
                      }))
                    }
                    className={`w-full px-3 py-2 rounded-xl border text-xs font-bold outline-none ${
                      isDarkMode
                        ? 'bg-slate-800 border-slate-700 text-slate-100'
                        : 'bg-slate-50 border-slate-300 text-slate-900'
                    }`}
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-xs font-black">التاريخ *</label>
                  <input
                    type="date"
                    value={pointForm.dateString}
                    onChange={(e) =>
                      setPointForm((prev) => ({ ...prev, dateString: e.target.value }))
                    }
                    className={`w-full px-3 py-2 rounded-xl border text-xs font-bold outline-none ${
                      isDarkMode
                        ? 'bg-slate-800 border-slate-700 text-slate-100'
                        : 'bg-slate-50 border-slate-300 text-slate-900'
                    }`}
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-black">السبب *</label>
                <textarea
                  rows={2}
                  required
                  value={pointForm.reason}
                  onChange={(e) =>
                    setPointForm((prev) => ({ ...prev, reason: e.target.value }))
                  }
                  placeholder="مثال: التزام ممتاز بزيارات الزبائن / أو تأخير ميداني..."
                  className={`w-full px-3 py-2 rounded-xl border text-xs font-bold outline-none resize-none ${
                    isDarkMode
                      ? 'bg-slate-800 border-slate-700 text-slate-100'
                      : 'bg-slate-50 border-slate-300 text-slate-900'
                  }`}
                />
              </div>

              <div className="flex gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setShowAddPointModal(false)}
                  className={`flex-1 py-2.5 rounded-xl border text-xs font-black cursor-pointer ${
                    isDarkMode
                      ? 'bg-slate-800 border-slate-700 text-slate-300'
                      : 'bg-slate-100 border-slate-200 text-slate-700'
                  }`}
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={isSavingPoint}
                  className="flex-1 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black cursor-pointer disabled:opacity-60"
                >
                  {isSavingPoint ? 'جاري الحفظ...' : 'حفظ النقطة'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Admin: Notification Preview & Edit Modal Before Sending */}
      {isStrictAdmin && notifPreview && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/60 backdrop-blur-sm"
          onClick={() => !isSendingAlert && setNotifPreview(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className={`w-full max-w-xl max-h-[90vh] flex flex-col rounded-2xl border shadow-2xl overflow-hidden ${
              isDarkMode
                ? 'bg-slate-900 border-slate-700 text-slate-100'
                : 'bg-white border-slate-200 text-slate-900'
            }`}
          >
            <div
              className={`px-5 py-4 border-b flex items-center justify-between gap-3 ${
                isDarkMode ? 'border-slate-800 bg-slate-900' : 'border-slate-200 bg-slate-50'
              }`}
            >
              <div className="space-y-0.5">
                <h3 className="text-sm sm:text-base font-black flex items-center gap-2">
                  <BellRing className="w-4 h-4 text-amber-500 shrink-0" />
                  <span>معاينة نص الإشعار قبل الإرسال</span>
                </h3>
                <p className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
                  المستلم: <span className="text-emerald-600 dark:text-emerald-400 font-black">{notifPreview.recipientLabel}</span>
                </p>
              </div>
              <button
                type="button"
                disabled={Boolean(isSendingAlert)}
                onClick={() => setNotifPreview(null)}
                className="p-1.5 rounded-xl text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer disabled:opacity-40"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleConfirmSendPreviewNotification} className="p-5 overflow-y-auto space-y-4">
              {notifPreview.mode === 'eod_all' ? (
                <>
                  {/* 1. Best Delegate Broadcast Text Preview */}
                  <div
                    className={`rounded-xl border p-3.5 space-y-2.5 ${
                      isDarkMode ? 'bg-amber-950/25 border-amber-500/35' : 'bg-amber-50/70 border-amber-200'
                    }`}
                  >
                    <div className="text-xs font-black text-amber-700 dark:text-amber-300 flex items-center gap-1.5">
                      <Trophy className="w-4 h-4 shrink-0" />
                      <span>1. إشعار أفضل مندوب اليوم (يُرسل لجميع المندوبين)</span>
                    </div>
                    <input
                      type="text"
                      value={notifPreview.eodBestTitle || ''}
                      onChange={(e) =>
                        setNotifPreview((prev) => (prev ? { ...prev, eodBestTitle: e.target.value } : null))
                      }
                      className={`w-full px-3 py-2 rounded-xl border text-xs font-black outline-none ${
                        isDarkMode
                          ? 'bg-slate-900 border-slate-700 text-slate-100'
                          : 'bg-white border-slate-300 text-slate-900'
                      }`}
                    />
                    <textarea
                      rows={3}
                      value={notifPreview.eodBestText || ''}
                      onChange={(e) =>
                        setNotifPreview((prev) => (prev ? { ...prev, eodBestText: e.target.value } : null))
                      }
                      className={`w-full px-3 py-2 rounded-xl border text-xs font-bold outline-none leading-relaxed resize-y ${
                        isDarkMode
                          ? 'bg-slate-900 border-slate-700 text-slate-100'
                          : 'bg-white border-slate-300 text-slate-900'
                      }`}
                    />
                  </div>

                  {/* 2. Per-Delegate Daily Report Preview */}
                  {notifPreview.eodReports && notifPreview.eodReports.length > 0 && (
                    <div
                      className={`rounded-xl border p-3.5 space-y-2.5 ${
                        isDarkMode ? 'bg-slate-800/50 border-slate-700' : 'bg-slate-50 border-slate-200'
                      }`}
                    >
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <span className="text-xs font-black text-emerald-700 dark:text-emerald-300">
                          2. نص التقرير اليومي الخاص بكل مندوب ({notifPreview.eodReports.length})
                        </span>
                        <select
                          value={notifPreview.selectedEodDelegateName || ''}
                          onChange={(e) =>
                            setNotifPreview((prev) =>
                              prev ? { ...prev, selectedEodDelegateName: e.target.value } : null
                            )
                          }
                          className={`px-3 py-1.5 rounded-xl border text-xs font-black outline-none cursor-pointer ${
                            isDarkMode
                              ? 'bg-slate-900 border-slate-700 text-slate-100'
                              : 'bg-white border-slate-300 text-slate-900'
                          }`}
                        >
                          {notifPreview.eodReports.map((item) => (
                            <option key={item.summary.delegateName} value={item.summary.delegateName}>
                              {item.summary.delegateName} ({item.summary.evaluationScore}%)
                            </option>
                          ))}
                        </select>
                      </div>

                      {(() => {
                        const activeReport =
                          notifPreview.eodReports.find(
                            (r) => r.summary.delegateName === notifPreview.selectedEodDelegateName
                          ) || notifPreview.eodReports[0];
                        if (!activeReport) return null;
                        return (
                          <div className="space-y-2">
                            <input
                              type="text"
                              value={activeReport.title}
                              onChange={(e) => {
                                const val = e.target.value;
                                setNotifPreview((prev) => {
                                  if (!prev || !prev.eodReports) return prev;
                                  return {
                                    ...prev,
                                    eodReports: prev.eodReports.map((item) =>
                                      item.summary.delegateName === activeReport.summary.delegateName
                                        ? { ...item, title: val }
                                        : item
                                    ),
                                  };
                                });
                              }}
                              className={`w-full px-3 py-2 rounded-xl border text-xs font-black outline-none ${
                                isDarkMode
                                  ? 'bg-slate-900 border-slate-700 text-slate-100'
                                  : 'bg-white border-slate-300 text-slate-900'
                              }`}
                            />
                            <textarea
                              rows={7}
                              value={activeReport.text}
                              onChange={(e) => {
                                const val = e.target.value;
                                setNotifPreview((prev) => {
                                  if (!prev || !prev.eodReports) return prev;
                                  return {
                                    ...prev,
                                    eodReports: prev.eodReports.map((item) =>
                                      item.summary.delegateName === activeReport.summary.delegateName
                                        ? { ...item, text: val }
                                        : item
                                    ),
                                  };
                                });
                              }}
                              className={`w-full px-3 py-2 rounded-xl border text-xs font-bold outline-none leading-relaxed resize-y ${
                                isDarkMode
                                  ? 'bg-slate-900 border-slate-700 text-slate-100'
                                  : 'bg-white border-slate-300 text-slate-900'
                              }`}
                            />
                          </div>
                        );
                      })()}
                    </div>
                  )}
                </>
              ) : (
                <>
                  <div className="space-y-1">
                    <label className="block text-xs font-black">عنوان الإشعار</label>
                    <input
                      type="text"
                      required
                      value={notifPreview.title}
                      onChange={(e) =>
                        setNotifPreview((prev) => (prev ? { ...prev, title: e.target.value } : null))
                      }
                      className={`w-full px-3 py-2 rounded-xl border text-xs font-black outline-none ${
                        isDarkMode
                          ? 'bg-slate-800 border-slate-700 text-slate-100'
                          : 'bg-slate-50 border-slate-300 text-slate-900'
                      }`}
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="block text-xs font-black">نص الإشعار الذي سيصل للمندوب</label>
                    <textarea
                      rows={6}
                      required
                      value={notifPreview.text}
                      onChange={(e) =>
                        setNotifPreview((prev) => (prev ? { ...prev, text: e.target.value } : null))
                      }
                      className={`w-full px-3 py-2.5 rounded-xl border text-xs font-bold outline-none leading-relaxed resize-y ${
                        isDarkMode
                          ? 'bg-slate-800 border-slate-700 text-slate-100'
                          : 'bg-slate-50 border-slate-300 text-slate-900'
                      }`}
                    />
                  </div>
                </>
              )}

              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  disabled={Boolean(isSendingAlert)}
                  onClick={() => setNotifPreview(null)}
                  className={`flex-1 py-2.5 rounded-xl border text-xs font-black cursor-pointer disabled:opacity-50 ${
                    isDarkMode
                      ? 'bg-slate-800 border-slate-700 text-slate-300 hover:bg-slate-700'
                      : 'bg-slate-100 border-slate-200 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={Boolean(isSendingAlert)}
                  className="flex-1 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60 shadow-xs"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>{isSendingAlert ? 'جاري الإرسال...' : 'تأكيد وإرسال الإشعار'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

export default DelegateEvaluationSection;
