import React, { useState, useEffect, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { useSales, DEFAULT_CATEGORIES_LIST, isExcludedDelegateCategory } from '../context/SalesContext';
import { db } from '../lib/firebase';
import { collection, doc, query, setDoc, where, writeBatch, deleteDoc } from 'firebase/firestore';
import { safeOnSnapshot, sharedOnSnapshot, logFirestoreErrorGracefully, cleanFirestoreData } from '../lib/firestoreUtils';
import { formatWithCommas } from '../utils/numberUtils';
import { Check, Clock, CheckCircle2, AlertTriangle, AlertCircle, Users, Pencil, ChevronDown, X, User, Unlock, MapPin, Loader2, Save } from 'lucide-react';
import { REPORT_11_CATEGORIES, isMatchingReport11Category, calculateRemainingWorkingDaysInMonth } from './Report11Screen';
import { deactivateRepLiveLocation, getRepTrackingId, normalizeTrackingText, getActiveBaghdadRouteDay } from '../lib/fleetTrackingService';
import { formatEnglishTime, formatEnglishDate, getFormattedWeekday } from '../utils/dateUtils';
import { getEffectiveRouteDay } from '../utils/routeUtils';
import { getEffectiveEntryUnitPrice } from '../utils/discountUtils';
import { Report11Config, UnsuccessfulVisit, RouteItem } from '../types';
import {
  ORDERED_WEEKDAYS,
  WeekdayKey,
  WeeklyClosingSchedule,
  createDefaultWeeklySchedule,
  parseClosingScheduleFromDoc,
  getEffectiveClosingForDate,
  getBaghdadNowInfo,
  formatClosingTime12hAr,
  formatClosingTime12hEn,
  validateWeeklySchedule,
  buildAutoLockFirestorePayload,
} from '../utils/closingSchedule';

export const formatTo12HourArabic = (timeStr?: string): string => {
  if (!timeStr) return '';
  try {
    const [hStr, mRaw] = timeStr.split(':');
    let h = parseInt(hStr, 10);
    const mPart = (mRaw || '00').trim().split(' ')[0];
    const m = mPart.padStart(2, '0');
    if (isNaN(h)) return timeStr;
    const isPM = timeStr.toUpperCase().includes('PM') || timeStr.includes('م');
    const isAM = timeStr.toUpperCase().includes('AM') || timeStr.includes('ص');
    if (isPM && h < 12) h += 12;
    if (isAM && h === 12) h = 0;
    const ampm = h >= 12 ? 'PM' : 'AM';
    h = h % 12;
    h = h ? h : 12;
    return `${h.toString().padStart(2, '0')}:${m} ${ampm}`;
  } catch {
    return timeStr || '';
  }
};

interface DailySalesCompletionBarProps {
  focusedDelegateName?: string | null;
}

export const DailySalesCompletionBar: React.FC<DailySalesCompletionBarProps> = ({ focusedDelegateName }) => {
  const {
    currentUser,
    selectedDelegate,
    salesEntries = [],
    productsList = [],
    isDarkMode,
    setUserMessage,
    addToast,
    delegatesList = [],
    delegateAccounts = [],
    allSalesEntries = [],
    delegateTargets = [],
    routes = [],
  } = useSales();

  // Rafat / Data Entry check
  const isRafat =
    currentUser?.username?.toLowerCase() === 'rafatdata' ||
    currentUser?.role === 'dataEntry' ||
    currentUser?.name === 'رأفت جمال' ||
    currentUser?.delegateName === 'رأفت جمال' ||
    Boolean(currentUser?.name && currentUser.name.includes('رأفت')) ||
    Boolean(currentUser?.delegateName && currentUser.delegateName.includes('رأفت'));

  const canManageActivation = Boolean(currentUser?.isAdmin || currentUser?.role === 'dataEntry' || isRafat);

  const [completedDelegates, setCompletedDelegates] = useState<Record<string, boolean>>({});
  const [completedDelegatesList, setCompletedDelegatesList] = useState<Array<{ delegate: string; completedAt: string; systemType?: string }>>([]);
  const [isCompletedLoaded, setIsCompletedLoaded] = useState(false);
  const [showConfirmModal, setShowConfirmModal] = useState(false);
  const [showUnvisitedShopsModal, setShowUnvisitedShopsModal] = useState(false);
  const [unvisitedReasons, setUnvisitedReasons] = useState<Record<string, string>>({});
  const [unvisitedSubmitAttempted, setUnvisitedSubmitAttempted] = useState(false);
  const [unvisitedValidationError, setUnvisitedValidationError] = useState('');
  const [isSavingUnvisitedReasons, setIsSavingUnvisitedReasons] = useState(false);
  const [unsuccessfulVisits, setUnsuccessfulVisits] = useState<UnsuccessfulVisit[]>([]);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [countdownText, setCountdownText] = useState('00:00:00');
  const [isPastTargetTime, setIsPastTargetTime] = useState(false);
  const [secondsRemaining, setSecondsRemaining] = useState(0);

  // Real-time listener for unsuccessful visits
  useEffect(() => {
    const unsub = safeOnSnapshot(
      collection(db, 'unsuccessful_visits'),
      (snap: any) => {
        const loaded: UnsuccessfulVisit[] = [];
        snap.forEach((d: any) => {
          const data = d.data();
          if (data) loaded.push({ ...data, id: d.id } as UnsuccessfulVisit);
        });
        setUnsuccessfulVisits(loaded);
      },
      (err: any) => logFirestoreErrorGracefully(err, 'unsuccessful_visits'),
      'CompletionBar-unsuccessful-visits'
    );
    return () => unsub();
  }, []);

  const todayIsoDate = new Date().toISOString().split('T')[0];
  const activeTodayDayName = getActiveBaghdadRouteDay();

  const activeDelegateUnvisitedShops = useMemo(() => {
    const activeDel = currentUser?.isAdmin
      ? selectedDelegate && selectedDelegate !== 'الكل'
        ? selectedDelegate
        : ''
      : currentUser?.name || '';
    if (!activeDel) return [];
    const normTodayDay = normalizeTrackingText(activeTodayDayName);
    const normActiveDel = normalizeTrackingText(activeDel);

    const visitedCodes = new Set<string>();
    const visitedNames = new Set<string>();
    salesEntries.forEach((e) => {
      if (e.dateString === todayIsoDate && e.status !== 'cancelled') {
        const cCode = String(e.customerCode || '').trim();
        if (cCode) visitedCodes.add(cCode);
        if (e.customerName) visitedNames.add(normalizeTrackingText(e.customerName));
      }
    });

    const unsuccessfulCodes = new Set<string>();
    const unsuccessfulNames = new Set<string>();
    unsuccessfulVisits.forEach((v) => {
      const vDate = v.date || '';
      const isToday = vDate === todayIsoDate || (v.timestamp && new Date(v.timestamp).toISOString().split('T')[0] === todayIsoDate);
      if (!isToday) return;
      const cCode = String(v.customerCode || '').trim();
      if (cCode) unsuccessfulCodes.add(cCode);
      if (v.customerName) unsuccessfulNames.add(normalizeTrackingText(v.customerName));
    });

    const seen = new Set<string>();
    const result: RouteItem[] = [];

    routes.forEach((r) => {
      const effDay = normalizeTrackingText(getEffectiveRouteDay(r));
      if (!effDay || (!effDay.includes(normTodayDay) && !normTodayDay.includes(effDay))) return;

      const rDel = normalizeTrackingText(r.delegateName);
      if (!rDel.includes(normActiveDel) && !normActiveDel.includes(rDel)) return;

      const cCode = String(r.customerCode || '').trim();
      const cNameNorm = normalizeTrackingText(r.customerName);

      if (cCode && visitedCodes.has(cCode)) return;
      if (!cCode && cNameNorm && visitedNames.has(cNameNorm)) return;

      if (cCode && unsuccessfulCodes.has(cCode)) return;
      if (!cCode && cNameNorm && unsuccessfulNames.has(cNameNorm)) return;

      const dedupeKey = cCode ? `code::${cCode}` : `name::${cNameNorm}`;
      if (seen.has(dedupeKey)) return;
      seen.add(dedupeKey);

      result.push(r);
    });

    return result;
  }, [routes, salesEntries, unsuccessfulVisits, selectedDelegate, currentUser?.isAdmin, currentUser?.name, todayIsoDate, activeTodayDayName]);

  // Configurable 7-day Asia/Baghdad auto-lock schedule (default 21:00 for all days)
  const [weeklySchedule, setWeeklySchedule] = useState<WeeklyClosingSchedule>(() =>
    createDefaultWeeklySchedule('21:00')
  );
  const [draftWeeklySchedule, setDraftWeeklySchedule] = useState<WeeklyClosingSchedule>(() =>
    createDefaultWeeklySchedule('21:00')
  );
  const [showEditTimeModal, setShowEditTimeModal] = useState(false);
  const [scheduleError, setScheduleError] = useState<string | null>(null);
  const [scheduleSuccess, setScheduleSuccess] = useState<string | null>(null);
  const [isUpdatingTime, setIsUpdatingTime] = useState(false);
  const [isTodayAutoCloseEnabled, setIsTodayAutoCloseEnabled] = useState(true);
  const [todayWeekdayAr, setTodayWeekdayAr] = useState<string>(() => getBaghdadNowInfo().weekdayAr);
  const [todayClosingTime, setTodayClosingTime] = useState<string | null>('21:00');

  // Activation Modal State
  const [showActivationModal, setShowActivationModal] = useState(false);
  const [activationTargetDelegate, setActivationTargetDelegate] = useState<string | null>(null);
  const [selectedActivationDelegates, setSelectedActivationDelegates] = useState<Record<string, boolean>>({});
  const [selectedDelegateCustomTimes, setSelectedDelegateCustomTimes] = useState<Record<string, string>>({});
  const [selectedDelegateMinutes, setSelectedDelegateMinutes] = useState<Record<string, number | string>>({});
  const [delegateCustomTimes, setDelegateCustomTimes] = useState<Record<string, { customTime?: string; durationMinutes?: number; expireAtTimestamp?: number; active: boolean }>>({});
  const [savingStatusMap, setSavingStatusMap] = useState<Record<string, boolean>>({});

  // Real-time listener for per-delegate custom lock timers (delegate_custom_lock_times)
  useEffect(() => {
    const today = new Date().toISOString().split('T')[0];
    const q = query(collection(db, 'delegate_custom_lock_times'), where('date', '==', today));
    const unsub = safeOnSnapshot(
      q,
      (snap: any) => {
        const customMap: Record<string, { customTime?: string; durationMinutes?: number; expireAtTimestamp?: number; active: boolean }> = {};
        snap.forEach((d: any) => {
          const data = d.data();
          if (data && data.delegate && data.active !== false) {
            customMap[data.delegate] = {
              customTime: data.customTime || '',
              durationMinutes: Number(data.durationMinutes) || 0,
              expireAtTimestamp: Number(data.expireAtTimestamp) || 0,
              active: true,
            };
          }
        });
        setDelegateCustomTimes(customMap);
      },
      (err: any) => {
        logFirestoreErrorGracefully(err, 'delegate_custom_lock_times');
      },
      'CompletionBar-custom-lock-times'
    );
    return () => unsub();
  }, []);

  // Monthly targets for low achievement warnings and Report 11 daily targets sync
  const [monthlyItemTargets, setMonthlyItemTargets] = useState<Array<{ categoryName: string; delegateName: string; monthlyTarget: number; monthlySales: number }>>(() => {
    try {
      const cached = localStorage.getItem('cache_report11_targets');
      if (cached) return JSON.parse(cached);
    } catch {}
    return [];
  });

  // Report 11 config (workingDays & remainingDays) to calculate identical daily target
  const [report11Config, setReport11Config] = useState<Report11Config>(() => {
    try {
      const cached = localStorage.getItem('cache_report11_config');
      if (cached) return JSON.parse(cached);
    } catch {}
    return {
      workingDays: 26,
      remainingDays: calculateRemainingWorkingDaysInMonth(),
    };
  });

  // Determine active delegate
  const activeDelegateName = currentUser?.isAdmin
    ? selectedDelegate && selectedDelegate !== 'الكل'
      ? selectedDelegate
      : ''
    : currentUser?.name || '';

  const isDelegateCompleted = activeDelegateName ? !!completedDelegates[activeDelegateName] : false;

  // Real-time listener for today's daily_sales_completion
  useEffect(() => {
    const today = new Date().toISOString().split('T')[0];
    const q = query(collection(db, 'daily_sales_completion'), where('date', '==', today));
    const unsub = safeOnSnapshot(
      q,
      (snap: any) => {
        const completed: Record<string, boolean> = {};
        const list: Array<{ delegate: string; completedAt: string; systemType?: string }> = [];
        snap.forEach((d: any) => {
          const data = d.data();
          if (data.delegate) {
            completed[data.delegate] = true;
            if (data.completedAt) {
              list.push({
                delegate: data.delegate,
                completedAt: data.completedAt,
                systemType: data.systemType || 'APP',
              });
            }
          }
        });
        list.sort((a, b) => new Date(a.completedAt).getTime() - new Date(b.completedAt).getTime());
        setCompletedDelegates(completed);
        setCompletedDelegatesList(list);
        setIsCompletedLoaded(true);
      },
      (err: any) => {
        logFirestoreErrorGracefully(err, 'daily_sales_completion');
        setIsCompletedLoaded(true);
      },
      'CompletionBar-completion'
    );
    return () => unsub();
  }, []);

  // Real-time listener for configurable 7-day auto_lock_time setting
  useEffect(() => {
    const unsub = safeOnSnapshot(
      doc(db, 'settings', 'auto_lock_time'),
      (docSnap: any) => {
        if (docSnap.exists()) {
          const parsed = parseClosingScheduleFromDoc(docSnap.data(), '21:00');
          setWeeklySchedule(parsed);
          setDraftWeeklySchedule((prev) => (showEditTimeModal ? prev : parsed));
        }
      },
      (err: any) => {
        logFirestoreErrorGracefully(err, 'auto_lock_time');
      },
      'CompletionBar-auto-lock'
    );
    return () => unsub();
  }, [showEditTimeModal]);

  // Real-time listener for report11_targets (monthly target Warnings)
  useEffect(() => {
    const unsub = sharedOnSnapshot(
      'col:report11_targets',
      collection(db, 'report11_targets'),
      (snapshot: any) => {
        const list: any[] = [];
        snapshot.forEach((docSnap: any) => {
          const data = docSnap.data();
          if (data && data.delegateName) {
            list.push({ ...data, id: docSnap.id });
          }
        });
        setMonthlyItemTargets(list);
      },
      (err: any) => logFirestoreErrorGracefully(err, 'report11_targets'),
      'CompletionBar-report11-targets'
    );
    return () => unsub();
  }, []);

  // Real-time listener for report11_config
  useEffect(() => {
    const unsub = safeOnSnapshot(
      doc(db, 'app_settings', 'report11_config'),
      (snap: any) => {
        if (snap.exists()) {
          const data = snap.data() as Report11Config;
          if (data) {
            setReport11Config((prev) => ({
              workingDays: typeof data.workingDays === 'number' ? data.workingDays : prev.workingDays,
              remainingDays: typeof data.remainingDays === 'number' ? data.remainingDays : prev.remainingDays,
              updatedAt: data.updatedAt,
              updatedBy: data.updatedBy,
            }));
            try {
              localStorage.setItem('cache_report11_config', JSON.stringify(data));
            } catch {}
          }
        }
      },
      (err: any) => logFirestoreErrorGracefully(err, 'report11_config'),
      'CompletionBar-report11-config'
    );
    return () => unsub();
  }, []);

  // Format today's effective closing time for display (Asia/Baghdad)
  const formattedTargetTime = useMemo(() => {
    if (!isTodayAutoCloseEnabled || !todayClosingTime) {
      return 'موقوف اليوم';
    }
    return formatClosingTime12hEn(todayClosingTime);
  }, [isTodayAutoCloseEnabled, todayClosingTime]);

  // Countdown timer calculation (Asia/Baghdad) - uses today's weekday schedule & per-delegate custom lock timers
  useEffect(() => {
    const calculateCountdown = () => {
      try {
        const nowMs = Date.now();
        const effective = getEffectiveClosingForDate(weeklySchedule, nowMs);
        setTodayWeekdayAr(effective.weekdayAr);
        setIsTodayAutoCloseEnabled(effective.enabled);
        setTodayClosingTime(effective.time);

        const activeCustomInfo = activeDelegateName ? delegateCustomTimes[activeDelegateName] : null;

        if (activeCustomInfo && activeCustomInfo.active && activeCustomInfo.expireAtTimestamp) {
          const diffSeconds = Math.floor((activeCustomInfo.expireAtTimestamp - nowMs) / 1000);
          setSecondsRemaining(diffSeconds);

          if (diffSeconds <= 0) {
            setIsPastTargetTime(true);
            setCountdownText('00:00:00');

            // Trigger automatic completion button click for active delegate when countdown hits 0!
            if (isCompletedLoaded && activeDelegateName && !completedDelegates[activeDelegateName]) {
              const today = effective.todayStr;
              const alertKey = `daily_custom_auto_complete_${today}_${activeDelegateName}`;
              if (!localStorage.getItem(alertKey)) {
                localStorage.setItem(alertKey, 'true');
                triggerAutoCompletion(activeDelegateName);
              }
            }
          } else {
            setIsPastTargetTime(false);
            const h = Math.floor(diffSeconds / 3600);
            const m = Math.floor((diffSeconds % 3600) / 60);
            const s = diffSeconds % 60;
            const pad = (n: number) => n.toString().padStart(2, '0');
            setCountdownText(`${pad(h)}:${pad(m)}:${pad(s)}`);
          }
        } else if (!effective.enabled || effective.diffSeconds === null) {
          // Today's auto-close is turned OFF — never auto-close today
          setIsPastTargetTime(false);
          setSecondsRemaining(Number.MAX_SAFE_INTEGER);
          setCountdownText('--:--:--');
        } else {
          // Standard Asia/Baghdad auto-lock calculation for today's weekday
          const diff = effective.diffSeconds;
          setSecondsRemaining(diff);

          if (diff <= 0) {
            setIsPastTargetTime(true);
            setCountdownText('00:00:00');

            if (isCompletedLoaded) {
              const today = effective.todayStr;
              const alertKey = `daily_auto_completion_alert_all_${today}`;
              if (!localStorage.getItem(alertKey)) {
                localStorage.setItem(alertKey, 'true');
                triggerAutoCompletionAll();
              }
            }
          } else {
            setIsPastTargetTime(false);
            const h = Math.floor(diff / 3600);
            const m = Math.floor((diff % 3600) / 60);
            const s = diff % 60;
            const pad = (n: number) => n.toString().padStart(2, '0');
            setCountdownText(`${pad(h)}:${pad(m)}:${pad(s)}`);
          }
        }

        // Automatically trigger completion button for ANY delegate whose custom timer has expired!
        Object.entries(delegateCustomTimes).forEach(([del, info]) => {
          if (info && info.active && info.expireAtTimestamp && Date.now() >= info.expireAtTimestamp) {
            if (isCompletedLoaded && !completedDelegates[del]) {
              const today = effective.todayStr;
              const alertKey = `daily_custom_auto_complete_${today}_${del}`;
              if (!localStorage.getItem(alertKey)) {
                localStorage.setItem(alertKey, 'true');
                triggerAutoCompletion(del);
              }
            }
          }
        });
      } catch (err) {
        console.error('Error calculating countdown:', err);
      }
    };

    calculateCountdown();
    const interval = setInterval(calculateCountdown, 1000);
    return () => clearInterval(interval);
  }, [activeDelegateName, completedDelegates, isCompletedLoaded, weeklySchedule, delegatesList, delegateCustomTimes]);

  // Today's summary totals for active delegate
  const { totalWeight, totalPrice } = useMemo(() => {
    if (!activeDelegateName) return { totalWeight: 0, totalPrice: 0 };
    const today = new Date().toISOString().split('T')[0];
    const delegateEntries = salesEntries.filter(
      (e) =>
        e.dateString === today &&
        (e.delegateName === activeDelegateName ||
          (currentUser?.isAdmin && activeDelegateName === 'الأدمن'))
    );
    const weight = delegateEntries.reduce((sum, e) => sum + (e.totalWeightKg || 0), 0);
    const price = delegateEntries.reduce((sum, e) => {
      const prod = productsList.find((p) => p.productName === e.productName);
      const unitPrice = getEffectiveEntryUnitPrice(e, prod);
      return sum + unitPrice * (e.quantity || 0);
    }, 0);
    return { totalWeight: weight, totalPrice: price };
  }, [salesEntries, activeDelegateName, productsList, currentUser]);

  // Auto completion trigger for ALL delegates when today's Asia/Baghdad closing time expires
  const triggerAutoCompletionAll = async () => {
    try {
      const effective = getEffectiveClosingForDate(weeklySchedule);
      if (!effective.enabled || !effective.isPastClosing) return;

      const today = effective.todayStr;
      const standardDelegates = ['بكر بدران', 'فيصل فؤاد', 'خلدون جمال', 'محمد جاسم', 'ناجي خلف', 'محمود يوسف'];
      const allDelegatesToComplete = new Set<string>([
        ...delegatesList.filter(d => d && d !== 'الكل' && d !== 'الأدمن' && !d.includes('شرقاط')),
        ...standardDelegates
      ]);

      const currentSeconds = effective.currentSeconds;

      const batch = writeBatch(db);
      let count = 0;
      allDelegatesToComplete.forEach((delName) => {
        // Skip delegates who have an active custom deadline that hasn't expired yet!
        const customInfo = delegateCustomTimes[delName];
        if (customInfo && customInfo.active && customInfo.customTime) {
          const [hStr, mStr] = customInfo.customTime.split(':');
          const targetHours = parseInt(hStr || '21', 10);
          const targetMinutes = parseInt(mStr || '00', 10);
          const targetSeconds = targetHours * 3600 + targetMinutes * 60;
          if (currentSeconds < targetSeconds) {
            return; // Sales remain open for this delegate!
          }
        }

        if (!completedDelegates[delName]) {
          const docRef = doc(db, 'daily_sales_completion', delName);
          batch.set(docRef, {
            delegate: delName,
            date: today,
            completedAt: new Date().toISOString(),
            autoCompleted: true,
            systemType: 'APP',
          }, { merge: true });
          deactivateRepLiveLocation(getRepTrackingId({ name: delName }, delName), delName);
          count++;
        }
      });

      if (count > 0) {
        await batch.commit();
        addToast({
          message: `تم إكمال وإغلاق مبيعات اليوم لجميع المندوبين تلقائياً بحلول وقت الإغلاق ✅`,
          type: 'info',
          title: 'إكمال تلقائي لجميع المندوبين',
          percentage: 100,
        });
        setUserMessage(`تم إكمال مبيعات اليوم تلقائياً لجميع المندوبين بحلول توقيت الإغلاق ✅`);
      }
    } catch (err) {
      console.error('Error in auto-completion all delegates:', err);
    }
  };

  // Auto completion trigger at 3:00 PM
  const triggerAutoCompletion = async (delegateName: string) => {
    try {
      const today = new Date().toISOString().split('T')[0];
      const alertKey = `daily_auto_completion_alert_${today}_${delegateName}`;
      localStorage.setItem(alertKey, 'true');

      await setDoc(doc(db, 'daily_sales_completion', delegateName), {
        delegate: delegateName,
        date: today,
        completedAt: new Date().toISOString(),
        autoCompleted: true,
      });

      // Immediately hide rep live pin when day sales complete
      deactivateRepLiveLocation(getRepTrackingId({ name: delegateName }, delegateName), delegateName);

      // Archive delegate's today invoices into sales_entries_archive
      try {
        const delegateEntries = salesEntries.filter(
          (e) =>
            (e.delegateName === delegateName || (e as any).delegateCode === delegateName) &&
            e.dateString === today
        );
        if (delegateEntries.length > 0) {
          const batch = writeBatch(db);
          delegateEntries.forEach((entry) => {
            if (entry.id) {
              const archiveRef = doc(db, 'sales_entries_archive', entry.id);
              batch.set(
                archiveRef,
                { ...entry, archivedAt: new Date().toISOString(), archiveReason: 'closing_time_expired' },
                { merge: true }
              );
            }
          });
          await batch.commit();
        }
      } catch (archiveErr) {
        console.error('Error auto-archiving entries on auto completion:', archiveErr);
      }

      addToast({
        message: `تم إغلاق وإكمال مبيعات اليوم للمندوب (${delegateName}) تلقائياً بحلول وقت الإغلاق ✅`,
        type: 'info',
        delegateName,
        title: 'إغلاق تلقائي',
        percentage: 0,
      });
      setUserMessage(`تم إكمال مبيعات اليوم تلقائياً للمندوب (${delegateName}) بحلول توقيت الإغلاق ✅`);
    } catch (err) {
      console.error('Error in auto-completion:', err);
    }
  };

  // Manual completion confirmation
  const handleConfirmCompletion = async () => {
    if (!activeDelegateName || isSubmitting) return;
    setIsSubmitting(true);
    try {
      const today = new Date().toISOString().split('T')[0];
      await setDoc(doc(db, 'daily_sales_completion', activeDelegateName), {
        delegate: activeDelegateName,
        date: today,
        completedAt: new Date().toISOString(),
        systemType: 'APP',
      });

      // Immediately stop geolocation watcher and hide rep pin from Admin map
      deactivateRepLiveLocation(getRepTrackingId(currentUser, activeDelegateName), activeDelegateName);

      // Archive delegate's today invoices into sales_entries_archive
      try {
        const delegateEntries = salesEntries.filter(
          (e) =>
            (e.delegateName === activeDelegateName || (e as any).delegateCode === activeDelegateName) &&
            e.dateString === today
        );
        if (delegateEntries.length > 0) {
          const batch = writeBatch(db);
          delegateEntries.forEach((entry) => {
            if (entry.id) {
              const archiveRef = doc(db, 'sales_entries_archive', entry.id);
              batch.set(
                archiveRef,
                { ...entry, archivedAt: new Date().toISOString(), archiveReason: 'delegate_completed_sales' },
                { merge: true }
              );
            }
          });
          await batch.commit();
        }
      } catch (archiveErr) {
        console.error('Error archiving entries on manual completion:', archiveErr);
      }

      addToast({
        message: `تم إنهاء وإكمال مبيعات اليوم بنجاح للمندوب (${activeDelegateName}) ✅`,
        type: 'success',
        delegateName: activeDelegateName,
        title: 'إكمال المبيعات',
        percentage: 100,
      });
      setUserMessage('تم إكمال مبيعات اليوم بنجاح! ✅');
      setShowConfirmModal(false);
    } catch (err) {
      console.error('Error confirming daily sales completion:', err);
      alert('حدث خطأ أثناء حفظ إنهاء المبيعات. يرجى المحاولة مرة أخرى.');
    } finally {
      setIsSubmitting(false);
    }
  };

  // Save configurable 7-day auto lock schedule (Admin Only, disabled for data entry / Rafat)
  const handleUpdateDraftDay = (
    dayKey: WeekdayKey,
    patch: Partial<{ enabled: boolean; time: string }>
  ) => {
    setScheduleError(null);
    setScheduleSuccess(null);
    setDraftWeeklySchedule((prev) => ({
      ...prev,
      [dayKey]: {
        enabled: patch.enabled !== undefined ? patch.enabled : prev[dayKey].enabled,
        time: patch.time !== undefined ? patch.time : prev[dayKey].time,
      },
    }));
  };

  const handleSaveAutoLockTime = async () => {
    if (isUpdatingTime || !currentUser?.isAdmin || isRafat) return;
    setScheduleError(null);
    setScheduleSuccess(null);

    const validation = validateWeeklySchedule(draftWeeklySchedule);
    if (!validation.valid) {
      setScheduleError(validation.error || 'يرجى التحقق من الأوقات المدخلة.');
      return;
    }

    setIsUpdatingTime(true);
    try {
      const payload = buildAutoLockFirestorePayload(
        draftWeeklySchedule,
        currentUser?.name || 'Admin'
      );
      await setDoc(doc(db, 'settings', 'auto_lock_time'), payload);
      const nextSchedule = parseClosingScheduleFromDoc(payload, '21:00');
      setWeeklySchedule(nextSchedule);
      const todayEff = getEffectiveClosingForDate(nextSchedule);
      const summaryMsg = todayEff.enabled
        ? `تم حفظ جدول الإغلاق الأسبوعي بنجاح — توقيت اليوم (${todayEff.weekdayAr}): ${formatClosingTime12hAr(todayEff.time)}`
        : `تم حفظ جدول الإغلاق الأسبوعي بنجاح — الإغلاق التلقائي موقوف ليوم ${todayEff.weekdayAr}`;
      setScheduleSuccess(summaryMsg);
      addToast({
        message: summaryMsg,
        type: 'success',
        title: 'تحديث التوقيت الأسبوعي',
        percentage: 0,
        delegateName: currentUser?.name || 'Admin',
      });
      setUserMessage(summaryMsg);
      setTimeout(() => {
        setShowEditTimeModal(false);
        setScheduleSuccess(null);
      }, 650);
    } catch (err) {
      console.error('Error saving weekly auto lock schedule:', err);
      const errMsg = 'حدث خطأ أثناء حفظ جدول أوقات الإغلاق. يرجى المحاولة مرة أخرى.';
      setScheduleError(errMsg);
      addToast({
        message: errMsg,
        type: 'reminder',
        title: 'خطأ في الحفظ',
        percentage: 0,
        delegateName: currentUser?.name || 'Admin',
      });
    } finally {
      setIsUpdatingTime(false);
    }
  };

  // Activation modal handlers with custom per-delegate timers
  const closeActivationModal = () => {
    setShowActivationModal(false);
    setActivationTargetDelegate(null);
  };

  const handleOpenActivationModal = (singleDelegate?: string) => {
    const target = typeof singleDelegate === 'string' && singleDelegate.trim() ? singleDelegate : null;
    const targetDelegates = target ? [target] : delegatesList;
    const initialCompletion: Record<string, boolean> = {};
    const initialCustomTimes: Record<string, string> = {};
    const initialMinutes: Record<string, number | string> = {};
    targetDelegates.forEach(del => {
      initialCompletion[del] = !!completedDelegates[del];
      const timerInfo = delegateCustomTimes[del];
      initialCustomTimes[del] = timerInfo?.customTime || '';
      if (timerInfo?.expireAtTimestamp && timerInfo.expireAtTimestamp > Date.now()) {
        const remainingMins = Math.ceil((timerInfo.expireAtTimestamp - Date.now()) / (60 * 1000));
        initialMinutes[del] = remainingMins > 0 ? remainingMins : '';
      } else {
        initialMinutes[del] = timerInfo?.durationMinutes || '';
      }
    });
    setActivationTargetDelegate(target);
    setSelectedActivationDelegates(initialCompletion);
    setSelectedDelegateCustomTimes(initialCustomTimes);
    setSelectedDelegateMinutes(initialMinutes);
    setShowActivationModal(true);
  };

  const handleSaveActivation = async () => {
    const today = new Date().toISOString().split('T')[0];
    const nowMs = Date.now();
    const targetDelegates = activationTargetDelegate ? [activationTargetDelegate] : delegatesList;
    try {
      for (const del of targetDelegates) {
        const completionRef = doc(db, 'daily_sales_completion', del);
        const customTimerRef = doc(db, 'delegate_custom_lock_times', del);
        const minsInput = selectedDelegateMinutes[del];
        const minutesVal = typeof minsInput === 'number' ? minsInput : parseInt(String(minsInput || ''), 10);
        const customTimeVal = (selectedDelegateCustomTimes[del] || '').trim();

        // 1. Per-delegate countdown timer save / delete
        if (!isNaN(minutesVal) && minutesVal > 0) {
          const expireAtTimestamp = nowMs + Math.round(minutesVal * 60 * 1000);
          const expDate = new Date(expireAtTimestamp);
          const computed24h = expDate.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'Asia/Baghdad' });

          await setDoc(customTimerRef, {
            delegate: del,
            date: today,
            durationMinutes: minutesVal,
            expireAtTimestamp: expireAtTimestamp,
            customTime: computed24h,
            active: true,
            updatedAt: new Date().toISOString(),
            updatedBy: currentUser?.name || 'الأدمن',
          }, { merge: true });
        } else if (customTimeVal) {
          await setDoc(customTimerRef, {
            delegate: del,
            date: today,
            customTime: customTimeVal,
            active: true,
            updatedAt: new Date().toISOString(),
            updatedBy: currentUser?.name || 'الأدمن',
          }, { merge: true });
        } else {
          await deleteDoc(customTimerRef);
        }

        // 2. Sales completion status save / delete
        if (selectedActivationDelegates[del]) {
          await setDoc(completionRef, {
            delegate: del,
            date: today,
            completedAt: new Date().toISOString(),
            systemType: 'APP',
          }, { merge: true });
          deactivateRepLiveLocation(getRepTrackingId({ name: del }, del), del);
        } else {
          // If un-checked (open sales), delete completion record so sales and invoice entry open!
          await deleteDoc(completionRef);
        }
      }

      const successMsg = activationTargetDelegate
        ? `تم حفظ حالة تفعيل المبيعات والمؤقت للمندوب (${activationTargetDelegate}) بنجاح ✅`
        : 'تم حفظ حالة تفعيل المبيعات ومؤقتات المندوبين بنجاح ✅';
      addToast({
        message: successMsg,
        type: 'success',
        title: activationTargetDelegate ? 'تحديث مبيعات ومؤقت المندوب' : 'تحديث المبيعات والمؤقتات',
        percentage: 100,
        delegateName: currentUser?.name || 'الأدمن',
      });
      setUserMessage(successMsg);
      closeActivationModal();
    } catch (err) {
      console.error("Error updating activation & custom timers:", err);
      setUserMessage('حدث خطأ أثناء حفظ حالة التفعيل والمؤقتات.');
    }
  };

  // Update System Type (SAP / APP) for a delegate
  const handleUpdateSystemType = async (delName: string, newType: string) => {
    const today = new Date().toISOString().split('T')[0];
    try {
      const docRef = doc(db, 'daily_sales_completion', delName);
      await setDoc(docRef, {
        delegate: delName,
        date: today,
        completedAt: new Date().toISOString(),
        systemType: newType,
      }, { merge: true });

      setSavingStatusMap(prev => ({ ...prev, [delName]: true }));
      setTimeout(() => {
        setSavingStatusMap(prev => ({ ...prev, [delName]: false }));
      }, 1500);
      setUserMessage(`تم حفظ نظام ${newType} للمندوب ${delName} بنجاح ✅`);
    } catch (err) {
      console.error("Error updating system type:", err);
      setUserMessage('حدث خطأ أثناء حفظ نوع النظام.');
    }
  };

  // Helper to format completion timestamp in English
  const formatCompletionTime = (isoStr?: string) => {
    return formatEnglishTime(isoStr, false, '');
  };

  // Resilient delegate matching
  const normalizeDelName = (name?: string): string => {
    if (!name) return '';
    const trimmed = name.trim();
    const DELEGATE_NAME_MAP: Record<string, string> = {
      'مندوب 1': 'ناجي خلف',
      'مندوب 2': 'خلدون جمال',
      'مندوب 3': 'محمد جاسم',
      'مندوب 4': 'بكر بدران',
      'مندوب 5': 'فيصل فؤاد',
      'مندوب 6': 'محمود يوسف',
      'صباح فرحان': 'محمود يوسف',
      'مندوب 7': 'مندوب عام 1',
      'مندوب 8': 'مندوب عام 2',
    };
    const norm = (s: string) => s.replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').trim().toLowerCase();
    if (DELEGATE_NAME_MAP[trimmed]) return norm(DELEGATE_NAME_MAP[trimmed]);
    for (const [k, v] of Object.entries(DELEGATE_NAME_MAP)) {
      if (trimmed.includes(k) || trimmed.includes(v)) {
        return norm(v);
      }
    }
    return norm(trimmed);
  };

  const isDelMatch = (nameA?: string, nameB?: string): boolean => {
    if (!nameA || !nameB) return false;
    const a = normalizeDelName(nameA);
    const b = normalizeDelName(nameB);
    if (a === b) return true;
    return (a.length >= 3 && b.includes(a)) || (b.length >= 3 && a.includes(b));
  };

  // Today's entries
  const todaysEntries = useMemo(() => {
    const today = new Date().toISOString().split('T')[0];
    return salesEntries.filter(e => e.dateString === today);
  }, [salesEntries]);

  // Priority Table Delegates
  const priorityTableDelegates = useMemo(() => {
    const completedMap = new Map<string, { completedAt: string; systemType: string }>();
    completedDelegatesList.forEach((item) => {
      completedMap.set(item.delegate.trim().toLowerCase(), {
        completedAt: item.completedAt,
        systemType: item.systemType || 'APP',
      });
    });

    if (!isPastTargetTime) {
      return completedDelegatesList.map((item, idx) => ({
        delegate: item.delegate,
        completedAt: item.completedAt,
        systemType: item.systemType || 'APP',
        hasManuallyCompleted: true,
        displayRank: idx + 1,
      }));
    }

    const allNamesSet = new Set<string>();
    delegatesList.forEach((d) => { if (d && d.trim()) allNamesSet.add(d.trim()); });
    todaysEntries.forEach((e) => { if (e.delegateName && e.delegateName.trim()) allNamesSet.add(e.delegateName.trim()); });
    completedDelegatesList.forEach((c) => { if (c.delegate && c.delegate.trim()) allNamesSet.add(c.delegate.trim()); });

    const allDelegates = Array.from(allNamesSet);

    const completedItems: Array<{
      delegate: string;
      completedAt: string;
      systemType: string;
      hasManuallyCompleted: boolean;
      totalWeight: number;
    }> = [];

    const remainingItems: Array<{
      delegate: string;
      completedAt?: string;
      systemType: string;
      hasManuallyCompleted: boolean;
      totalWeight: number;
    }> = [];

    allDelegates.forEach((delName) => {
      const lower = delName.toLowerCase();
      const delEntries = todaysEntries.filter((e) => isDelMatch(e.delegateName, delName));
      const totalWeight = delEntries.reduce((sum, e) => sum + (e.totalWeightKg || 0), 0);

      let foundCompleted: { completedAt: string; systemType: string } | undefined;
      for (const [key, val] of completedMap.entries()) {
        if (isDelMatch(key, lower)) {
          foundCompleted = val;
          break;
        }
      }

      if (foundCompleted) {
        completedItems.push({
          delegate: delName,
          completedAt: foundCompleted.completedAt,
          systemType: foundCompleted.systemType,
          hasManuallyCompleted: true,
          totalWeight,
        });
      } else {
        remainingItems.push({
          delegate: delName,
          systemType: 'APP',
          hasManuallyCompleted: false,
          totalWeight,
        });
      }
    });

    completedItems.sort((a, b) => new Date(a.completedAt).getTime() - new Date(b.completedAt).getTime());
    remainingItems.sort((a, b) => b.totalWeight - a.totalWeight);

    const combined = [...completedItems, ...remainingItems];

    return combined.map((item, idx) => ({
      ...item,
      displayRank: idx + 1,
    }));
  }, [isPastTargetTime, completedDelegatesList, delegatesList, todaysEntries]);

  const priorityTableRows = useMemo(() => {
    const remainingDays = Math.max(1, report11Config.remainingDays || 1);
    return priorityTableDelegates.map((item) => {
      const delName = item.delegate;
      const delEntries = todaysEntries.filter(e => isDelMatch(e.delegateName, delName));
      const invoiceCount = new Set(delEntries.map(e => `${e.dateString || ''}_${e.customerCode || e.customerName || e.invoiceId || e.id}`)).size;
      const totalWeight = delEntries.reduce((sum, e) => sum + (e.totalWeightKg || 0), 0);
      const totalAmount = delEntries.reduce((sum, e) => {
        const prod = productsList.find(p => p.productName === e.productName);
        const price = getEffectiveEntryUnitPrice(e, prod);
        return sum + (price * e.quantity);
      }, 0);

      let targetWeight = 0;
      REPORT_11_CATEGORIES.forEach((categoryName) => {
        const targetObj = monthlyItemTargets.find((t) => {
          if (!isDelMatch(t.delegateName, delName)) return false;
          return isMatchingReport11Category(t.categoryName, categoryName);
        });
        if (targetObj) {
          const mTarget = Number(targetObj.monthlyTarget) || 0;
          const mSales = Number(targetObj.monthlySales) || 0;
          const remMonthly = Math.max(0, mTarget - mSales);
          const catDaily = remainingDays > 0 ? (remMonthly / remainingDays) : 0;
          targetWeight += catDaily;
        }
      });

      if (targetWeight === 0 && delegateTargets.length > 0) {
        targetWeight = DEFAULT_CATEGORIES_LIST.filter((c) => !isExcludedDelegateCategory(c)).reduce((sum, cat) => {
          const found = delegateTargets.find((t) =>
            isDelMatch(t.delegateName, delName) &&
            t.categoryName?.trim().toLowerCase() === cat.trim().toLowerCase()
          );
          return sum + (found ? (Number(found.dailyTargetWeightKg) || 0) : 0);
        }, 0);
      }

      const pct = targetWeight > 0 ? (totalWeight / targetWeight) * 100 : 0;
      const delMonthlyTargets = monthlyItemTargets.filter(t => isDelMatch(t.delegateName, delName));
      const totalMonthlyTarget = delMonthlyTargets.reduce((sum, t) => sum + (Number(t.monthlyTarget) || 0), 0);
      const totalMonthlySales = delMonthlyTargets.reduce((sum, t) => sum + (Number(t.monthlySales) || 0), 0);
      const monthlyPct = totalMonthlyTarget > 0 ? (totalMonthlySales / totalMonthlyTarget) * 100 : 0;
      const isLowMonthlyAchievement = totalMonthlyTarget > 0 && monthlyPct < 30;

      return {
        ...item,
        delName,
        invoiceCount,
        totalWeight,
        totalAmount,
        targetWeight,
        pct,
        monthlyPct,
        isLowMonthlyAchievement,
      };
    });
  }, [priorityTableDelegates, todaysEntries, productsList, report11Config.remainingDays, monthlyItemTargets, delegateTargets]);

  const visiblePriorityTableRows = useMemo(() => {
    if (!focusedDelegateName) return priorityTableRows;
    return priorityTableRows.filter((row) => isDelMatch(row.delName, focusedDelegateName));
  }, [priorityTableRows, focusedDelegateName]);

  // Number of delegates completed today for Admin overview
  const completedCount = Object.keys(completedDelegates).length;
  const totalDelegatesCount = delegatesList.length || 0;

  const UNVISITED_QUICK_REASONS = [
    'المحل مغلق',
    'صاحب المحل غير موجود',
    'البراد ممتلئ',
    'لديه بضاعة متوفرة',
    'طلب مؤجل / سيولة',
    'رفض الشراء',
  ];

  const getUnvisitedShopKey = (r: RouteItem, idx: number): string =>
    String(r.id || r.customerCode || `${r.customerName || 'shop'}_${idx}`).trim();

  const filledUnvisitedCount = activeDelegateUnvisitedShops.reduce((count, r, idx) => {
    const key = getUnvisitedShopKey(r, idx);
    return count + ((unvisitedReasons[key] || '').trim().length > 0 ? 1 : 0);
  }, 0);
  const missingUnvisitedCount = Math.max(0, activeDelegateUnvisitedShops.length - filledUnvisitedCount);
  const unvisitedProgressPct =
    activeDelegateUnvisitedShops.length > 0
      ? Math.round((filledUnvisitedCount / activeDelegateUnvisitedShops.length) * 100)
      : 100;

  const handleSaveUnvisitedReasonsAndContinue = async () => {
    if (isSavingUnvisitedReasons) return;

    const missingEntry = activeDelegateUnvisitedShops
      .map((r, idx) => ({ r, key: getUnvisitedShopKey(r, idx) }))
      .find(({ key }) => !(unvisitedReasons[key] || '').trim());

    if (missingEntry) {
      setUnvisitedSubmitAttempted(true);
      setUnvisitedValidationError(
        `يرجى إدخال سبب عدم أخذ فاتورة لجميع الزبائن (متبقٍ ${missingUnvisitedCount})`
      );
      const el = document.getElementById(`unvisited-reason-${missingEntry.key}`);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        el.focus();
      }
      return;
    }

    setUnvisitedValidationError('');
    setIsSavingUnvisitedReasons(true);

    try {
      const now = new Date();
      const dateFormatted = formatEnglishDate(now);
      const timeFormatted = formatEnglishTime(now);
      const timestamp = now.getTime();
      const createdAt = now.toISOString();

      const records: UnsuccessfulVisit[] = activeDelegateUnvisitedShops.map((r, idx) => {
        const key = getUnvisitedShopKey(r, idx);
        const delegateName =
          r.delegateName || activeDelegateName || currentUser?.name || currentUser?.delegateName || 'مندوب';
        const delegateCode = r.delegateCode || currentUser?.delegateCode || '';
        const visitId = `uv_eod_${timestamp}_${idx}_${Math.random().toString(36).substring(2, 6)}`;

        return {
          id: visitId,
          customerCode: String(r.customerCode || '').trim(),
          customerName: r.customerName,
          customerAddress: r.customerAddress || '',
          customerType: r.customerType || 'مفرد',
          delegateName,
          delegateCode,
          routeDay: r.path || activeTodayDayName || getFormattedWeekday(now),
          date: dateFormatted,
          timeFormatted,
          timestamp,
          refrigeratorPhoto: '',
          reason: (unvisitedReasons[key] || '').trim(),
          latitude: r.latitude !== null && r.latitude !== undefined ? Number(r.latitude) : undefined,
          longitude: r.longitude !== null && r.longitude !== undefined ? Number(r.longitude) : undefined,
          recordedBy: currentUser?.username || currentUser?.name || delegateName,
          createdAt,
        };
      });

      // Chunk writes safely under Firestore's 500-op batch limit
      for (let i = 0; i < records.length; i += 400) {
        const batch = writeBatch(db);
        records.slice(i, i + 400).forEach((rec) => {
          batch.set(doc(db, 'unsuccessful_visits', rec.id), cleanFirestoreData(rec));
        });
        await batch.commit();
      }

      // Mirror into local backup used by unsuccessful visits view
      try {
        const localKey = 'unsuccessful_visits_backup';
        const cached = JSON.parse(localStorage.getItem(localKey) || '[]');
        localStorage.setItem(localKey, JSON.stringify([...records, ...cached].slice(0, 100)));
      } catch {}

      addToast({
        message: `تم حفظ أسباب عدم أخذ فاتورة لعدد ${records.length} زبون بنجاح`,
        type: 'success',
        delegateName: activeDelegateName,
        title: 'حفظ أسباب عدم الزيارة',
        percentage: 100,
      });

      setUnvisitedReasons({});
      setUnvisitedSubmitAttempted(false);
      setUnvisitedValidationError('');
      setShowUnvisitedShopsModal(false);
      setShowConfirmModal(true);
    } catch (err) {
      console.error('Error saving unvisited shop reasons:', err);
      setUnvisitedValidationError('حدث خطأ أثناء حفظ الأسباب. يرجى التحقق من الاتصال والمحاولة مرة أخرى.');
    } finally {
      setIsSavingUnvisitedReasons(false);
    }
  };

  return (
    <>
      {/* Unvisited Shops Modal (Per-Customer Reason Required) */}
      {showUnvisitedShopsModal && typeof document !== 'undefined' && createPortal(
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center p-2.5 sm:p-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] bg-black/65 backdrop-blur-sm animate-in fade-in duration-150"
          dir="rtl"
          onClick={() => !isSavingUnvisitedReasons && setShowUnvisitedShopsModal(false)}
        >
          <div
            className={`w-full max-w-2xl rounded-xl sm:rounded-2xl shadow-2xl border overflow-hidden flex flex-col max-h-[82dvh] sm:max-h-[88dvh] text-right ${
              isDarkMode
                ? 'bg-slate-900 border-slate-700 text-slate-100'
                : 'bg-white border-slate-200 text-slate-900'
            }`}
            onClick={(e) => e.stopPropagation()}
          >
            {/* Compact Header + Progress */}
            <div className={`shrink-0 border-b ${isDarkMode ? 'border-slate-800 bg-slate-900' : 'border-slate-100 bg-slate-50/70'}`}>
              <div className="flex items-center justify-between gap-2 px-3 py-2 sm:px-4 sm:py-2.5">
                <div className="flex items-center gap-2 min-w-0">
                  <div
                    className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
                      missingUnvisitedCount === 0
                        ? isDarkMode
                          ? 'bg-emerald-500/15 text-emerald-400'
                          : 'bg-emerald-50 text-emerald-700'
                        : isDarkMode
                        ? 'bg-amber-500/15 text-amber-400'
                        : 'bg-amber-50 text-amber-700'
                    }`}
                  >
                    {missingUnvisitedCount === 0 ? (
                      <CheckCircle2 className="w-4 h-4" />
                    ) : (
                      <AlertTriangle className="w-4 h-4" />
                    )}
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <h3 className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white truncate">
                        المحلات غير المزارة اليوم
                      </h3>
                      <span className="text-[11px] font-mono tabular-nums font-bold text-slate-500 dark:text-slate-400 shrink-0">
                        {filledUnvisitedCount}/{activeDelegateUnvisitedShops.length}
                      </span>
                    </div>
                    <p className="text-[10.5px] text-slate-500 dark:text-slate-400 truncate leading-tight">
                      أدخل سبب عدم أخذ فاتورة لكل زبون
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={isSavingUnvisitedReasons}
                  onClick={() => setShowUnvisitedShopsModal(false)}
                  className="p-1 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-200/60 dark:hover:bg-slate-800 transition-colors cursor-pointer shrink-0 disabled:opacity-50"
                  aria-label="إغلاق النافذة"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Thin Completion Progress Line */}
              <div className={`h-0.5 w-full ${isDarkMode ? 'bg-slate-800' : 'bg-slate-200/80'}`}>
                <div
                  className={`h-full transition-all duration-200 ${
                    missingUnvisitedCount === 0 ? 'bg-emerald-500' : 'bg-amber-500'
                  }`}
                  style={{ width: `${unvisitedProgressPct}%` }}
                />
              </div>
            </div>

            {/* Compact Scrollable Per-Customer Reason List */}
            <div className={`flex-1 min-h-0 overflow-y-auto divide-y ${isDarkMode ? 'divide-slate-800' : 'divide-slate-100'}`}>
              {activeDelegateUnvisitedShops.map((r, idx) => {
                const key = getUnvisitedShopKey(r, idx);
                const reasonVal = unvisitedReasons[key] || '';
                const hasReason = reasonVal.trim().length > 0;
                const isMissingError = unvisitedSubmitAttempted && !hasReason;
                const matchedPreset = UNVISITED_QUICK_REASONS.includes(reasonVal.trim())
                  ? reasonVal.trim()
                  : '';

                return (
                  <div
                    key={key}
                    className={`px-2.5 py-2 sm:px-3.5 sm:py-2.5 space-y-1.5 transition-colors ${
                      isMissingError
                        ? isDarkMode
                          ? 'bg-rose-950/25'
                          : 'bg-rose-50/70'
                        : hasReason
                        ? isDarkMode
                          ? 'bg-emerald-950/10'
                          : 'bg-emerald-50/25'
                        : ''
                    }`}
                  >
                    {/* Line 1: Single-line Customer Name + Code + Compact Status */}
                    <div className="flex items-center justify-between gap-2 min-w-0">
                      <div className="flex items-center gap-1 min-w-0">
                        <span className="text-[11px] font-mono tabular-nums font-bold text-slate-400 shrink-0">
                          {idx + 1}.
                        </span>
                        <span
                          className="text-xs sm:text-[13px] font-bold text-slate-900 dark:text-white truncate"
                          title={r.customerName}
                        >
                          {r.customerName}
                        </span>
                        {r.customerCode && (
                          <span className="text-[10px] font-mono tabular-nums text-slate-400 shrink-0">
                            · {r.customerCode}
                          </span>
                        )}
                        {(r.customerAddress || r.path) && (
                          <span className="hidden sm:inline-flex items-center gap-0.5 text-[10.5px] text-slate-400 truncate max-w-[160px]">
                            <span>·</span>
                            <MapPin className="w-2.5 h-2.5 shrink-0" />
                            <span className="truncate">{r.customerAddress || r.path}</span>
                          </span>
                        )}
                      </div>

                      {hasReason && (
                        <span className="inline-flex items-center gap-0.5 text-[10.5px] font-bold text-emerald-700 dark:text-emerald-400 whitespace-nowrap shrink-0">
                          <Check className="w-3 h-3 shrink-0" />
                          <span>تم</span>
                        </span>
                      )}
                    </div>

                    {/* Line 2: Compact Quick-Reason Select + Mandatory Reason Input Side-by-Side */}
                    <div className="flex items-center gap-1.5">
                      <label htmlFor={`unvisited-preset-${key}`} className="sr-only">
                        اختيار سبب سريع للزبون {r.customerName}
                      </label>
                      <select
                        id={`unvisited-preset-${key}`}
                        value={matchedPreset}
                        onChange={(e) => {
                          const picked = e.target.value;
                          if (!picked) return;
                          setUnvisitedReasons((prev) => ({ ...prev, [key]: picked }));
                          if (unvisitedValidationError) setUnvisitedValidationError('');
                        }}
                        className={`w-[116px] sm:w-[152px] h-[34px] px-1.5 rounded-lg border text-[11px] font-semibold shrink-0 cursor-pointer focus:outline-none focus:ring-2 ${
                          isDarkMode
                            ? 'bg-slate-800 border-slate-700 text-slate-200 focus:border-amber-500 focus:ring-amber-500/20'
                            : 'bg-slate-50 border-slate-200 text-slate-700 focus:border-amber-500 focus:ring-amber-500/20'
                        }`}
                      >
                        <option value="">سبب سريع...</option>
                        {UNVISITED_QUICK_REASONS.map((preset) => (
                          <option key={preset} value={preset}>
                            {preset}
                          </option>
                        ))}
                      </select>

                      <label htmlFor={`unvisited-reason-${key}`} className="sr-only">
                        سبب عدم أخذ فاتورة للزبون {r.customerName}
                      </label>
                      <input
                        id={`unvisited-reason-${key}`}
                        type="text"
                        value={reasonVal}
                        onChange={(e) => {
                          const nextVal = e.target.value;
                          setUnvisitedReasons((prev) => ({ ...prev, [key]: nextVal }));
                          if (unvisitedValidationError && nextVal.trim()) {
                            setUnvisitedValidationError('');
                          }
                        }}
                        placeholder="أو اكتب السبب هنا..."
                        className={`flex-1 min-w-0 h-[34px] px-2.5 rounded-lg border text-xs font-medium transition-colors focus:outline-none focus:ring-2 ${
                          isMissingError
                            ? 'border-rose-500 bg-white dark:bg-slate-900 text-slate-900 dark:text-white focus:ring-rose-500/25 placeholder:text-rose-400'
                            : hasReason
                            ? isDarkMode
                              ? 'border-emerald-700/70 bg-slate-800/80 text-white focus:border-emerald-500 focus:ring-emerald-500/25'
                              : 'border-emerald-300 bg-white text-slate-900 focus:border-emerald-600 focus:ring-emerald-500/20'
                            : isDarkMode
                            ? 'border-slate-700 bg-slate-800/80 text-white focus:border-amber-500 focus:ring-amber-500/20 placeholder:text-slate-400'
                            : 'border-slate-200 bg-white text-slate-900 focus:border-amber-500 focus:ring-amber-500/20 placeholder:text-slate-400'
                        }`}
                      />
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Clean Wrapped Notice + Balanced Footer Actions */}
            <div
              className={`shrink-0 border-t px-3 py-2.5 sm:px-4 sm:py-3 space-y-2 ${
                isDarkMode ? 'border-slate-800 bg-slate-900' : 'border-slate-200 bg-slate-50/90'
              }`}
            >
              {unvisitedValidationError && (
                <div
                  className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-bold leading-snug flex items-center justify-center gap-1.5 text-center ${
                    isDarkMode
                      ? 'bg-rose-950/60 border-rose-800 text-rose-200'
                      : 'bg-rose-50 border-rose-200 text-rose-800'
                  }`}
                >
                  <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                  <span>{unvisitedValidationError}</span>
                </div>
              )}

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={isSavingUnvisitedReasons}
                  onClick={handleSaveUnvisitedReasonsAndContinue}
                  className={`flex-1 min-w-0 min-h-[40px] py-2 px-3 rounded-xl font-black text-xs flex items-center justify-center gap-1.5 transition-all active:scale-[0.99] cursor-pointer disabled:opacity-60 leading-tight ${
                    missingUnvisitedCount === 0
                      ? 'bg-emerald-600 hover:bg-emerald-500 text-white'
                      : 'bg-slate-900 hover:bg-slate-800 dark:bg-amber-500 dark:hover:bg-amber-400 text-white dark:text-slate-950'
                  }`}
                >
                  {isSavingUnvisitedReasons ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                      <span>جاري الحفظ...</span>
                    </>
                  ) : missingUnvisitedCount === 0 ? (
                    <>
                      <Save className="w-3.5 h-3.5 shrink-0" />
                      <span>حفظ ومتابعة المبيعات</span>
                    </>
                  ) : (
                    <>
                      <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                      <span className="tabular-nums">
                        أكمل الأسباب (متبقٍ {missingUnvisitedCount})
                      </span>
                    </>
                  )}
                </button>
                <button
                  type="button"
                  disabled={isSavingUnvisitedReasons}
                  onClick={() => setShowUnvisitedShopsModal(false)}
                  className={`px-4 min-h-[40px] py-2 rounded-xl font-bold text-xs border transition-colors cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-50 ${
                    isDarkMode
                      ? 'bg-slate-800 hover:bg-slate-700 text-slate-200 border-slate-700'
                      : 'bg-white hover:bg-slate-100 text-slate-700 border-slate-300'
                  }`}
                >
                  العودة
                </button>
              </div>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* Confirmation Modal */}
      {showConfirmModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-in fade-in duration-200"
          dir="rtl"
          onClick={() => !isSubmitting && setShowConfirmModal(false)}
        >
          <div
            className={`w-full max-w-sm rounded-2xl p-5 shadow-2xl border text-right space-y-4 animate-in zoom-in-95 duration-200 ${
              isDarkMode
                ? 'bg-slate-900 border-red-500/40 text-white'
                : 'bg-white border-red-200 text-slate-900'
            }`}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-red-500/20 text-red-500 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-black">تأكيد إنهاء مبيعات اليوم</h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 font-bold">
                  {activeDelegateName}
                </p>
              </div>
            </div>

            <p className="text-xs font-bold leading-relaxed text-slate-600 dark:text-slate-300">
              هل أنت متأكد من إكمال مبيعات اليوم؟ بعد التأكيد سيتم قفل إدخال الفواتير الجديدة لهذا اليوم.
            </p>

            <div
              className={`p-3 rounded-xl space-y-1.5 text-xs font-black border ${
                isDarkMode
                  ? 'bg-slate-800/80 border-slate-700 text-slate-200'
                  : 'bg-slate-50 border-slate-200 text-slate-800'
              }`}
            >
              <div className="flex justify-between items-center">
                <span className="text-slate-500 dark:text-slate-400">إجمالي وزن اليوم:</span>
                <span className="text-emerald-600 dark:text-emerald-400 font-black">
                  {totalWeight.toFixed(0)} كجم
                </span>
              </div>
              <div className="flex justify-between items-center">
                <span className="text-slate-500 dark:text-slate-400">إجمالي مبالغ اليوم:</span>
                <span className="text-emerald-600 dark:text-emerald-400 font-black">
                  {Math.round(totalPrice).toLocaleString()} د.ع
                </span>
              </div>
            </div>

            <div className="flex gap-2 pt-1">
              <button
                type="button"
                disabled={isSubmitting}
                onClick={() => setShowConfirmModal(false)}
                className={`flex-1 py-2.5 rounded-xl font-black text-xs border transition-colors cursor-pointer ${
                  isDarkMode
                    ? 'bg-slate-800 hover:bg-slate-700 text-slate-300 border-slate-700'
                    : 'bg-slate-100 hover:bg-slate-200 text-slate-700 border-slate-300'
                }`}
              >
                إلغاء
              </button>
              <button
                type="button"
                disabled={isSubmitting}
                onClick={handleConfirmCompletion}
                className="flex-1 py-2.5 bg-red-600 hover:bg-red-700 text-white font-black text-xs rounded-xl shadow-md transition-all active:scale-95 cursor-pointer disabled:opacity-50"
              >
                {isSubmitting ? 'جاري التأكيد...' : 'تأكيد الإنهاء'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Edit Auto Lock Time Modal — 7-day Asia/Baghdad Schedule (Admin Only, hidden for Rafat) */}
      {showEditTimeModal && currentUser?.isAdmin && !isRafat && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/60 backdrop-blur-sm animate-in fade-in duration-200"
          dir="rtl"
          onClick={() => !isUpdatingTime && setShowEditTimeModal(false)}
        >
          <div
            className={`w-full max-w-md max-h-[90dvh] flex flex-col rounded-2xl p-4 sm:p-5 shadow-2xl border text-right space-y-3.5 animate-in zoom-in-95 duration-200 ${
              isDarkMode
                ? 'bg-slate-900 border-amber-500/40 text-white'
                : 'bg-white border-amber-200 text-slate-900'
            }`}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 shrink-0">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-10 h-10 rounded-xl bg-amber-500/20 text-amber-500 flex items-center justify-center shrink-0">
                  <Clock className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-base font-black leading-snug">تعديل وقت الإغلاق التلقائي للمبيعات</h3>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 font-bold mt-0.5">
                    حدد توقيت الإغلاق لكل يوم بتوقيت بغداد (مثال: الخميس 01:30 م)
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={isUpdatingTime}
                onClick={() => setShowEditTimeModal(false)}
                className={`p-1.5 rounded-lg transition-colors cursor-pointer shrink-0 ${
                  isDarkMode
                    ? 'hover:bg-slate-800 text-slate-400 hover:text-white'
                    : 'hover:bg-slate-100 text-slate-500 hover:text-slate-900'
                }`}
                aria-label="إغلاق النافذة"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-2 overflow-y-auto pl-0.5 pr-0.5 flex-1">
              {ORDERED_WEEKDAYS.map(({ key, arLabel }) => {
                const dayCfg = draftWeeklySchedule[key];
                const isToday = todayWeekdayAr === arLabel;
                return (
                  <div
                    key={key}
                    className={`flex items-center justify-between gap-2.5 p-2.5 rounded-xl border transition-colors ${
                      dayCfg.enabled
                        ? isToday
                          ? isDarkMode
                            ? 'bg-amber-950/30 border-amber-500/50'
                            : 'bg-amber-50/80 border-amber-300'
                          : isDarkMode
                          ? 'bg-slate-800/80 border-slate-700'
                          : 'bg-slate-50 border-slate-200'
                        : isDarkMode
                        ? 'bg-slate-900/60 border-slate-800 opacity-75'
                        : 'bg-slate-100/70 border-slate-200 opacity-80'
                    }`}
                  >
                    {/* Arabic day name & on/off toggle */}
                    <div className="flex items-center gap-2.5 min-w-0">
                      <button
                        type="button"
                        role="switch"
                        aria-checked={dayCfg.enabled}
                        aria-label={`تفعيل الإغلاق التلقائي ليوم ${arLabel}`}
                        disabled={isUpdatingTime}
                        onClick={() => handleUpdateDraftDay(key, { enabled: !dayCfg.enabled })}
                        className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full px-0.5 transition-colors cursor-pointer disabled:opacity-50 ${
                          dayCfg.enabled
                            ? 'justify-start bg-amber-500'
                            : isDarkMode
                            ? 'justify-end bg-slate-700'
                            : 'justify-end bg-slate-300'
                        }`}
                      >
                        <span className="inline-block h-5 w-5 rounded-full bg-white shadow-sm" />
                      </button>

                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="text-sm font-black truncate">{arLabel}</span>
                          {isToday && (
                            <span className="px-1.5 py-0.5 rounded-md text-[10px] font-black bg-amber-500/20 text-amber-600 dark:text-amber-300 leading-none">
                              اليوم
                            </span>
                          )}
                        </div>
                        <span
                          className={`text-[10.5px] font-bold block leading-tight mt-0.5 ${
                            dayCfg.enabled
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-slate-500 dark:text-slate-400'
                          }`}
                        >
                          {dayCfg.enabled ? formatClosingTime12hAr(dayCfg.time) : 'بدون إغلاق تلقائي'}
                        </span>
                      </div>
                    </div>

                    {/* Time input */}
                    <input
                      type="time"
                      dir="ltr"
                      value={dayCfg.time}
                      disabled={!dayCfg.enabled || isUpdatingTime}
                      aria-label={`وقت الإغلاق ليوم ${arLabel}`}
                      onChange={(e) => handleUpdateDraftDay(key, { time: e.target.value })}
                      className={`w-[122px] sm:w-[132px] py-2 px-2 rounded-lg border text-sm font-black font-mono text-center tabular-nums focus:outline-none focus:ring-2 focus:ring-amber-500 disabled:opacity-40 disabled:cursor-not-allowed shrink-0 ${
                        isDarkMode
                          ? 'bg-slate-900 border-slate-600 text-white'
                          : 'bg-white border-slate-300 text-slate-900'
                      }`}
                    />
                  </div>
                );
              })}
            </div>

            {scheduleError && (
              <div className="flex items-center gap-2 p-2.5 rounded-xl bg-rose-500/15 border border-rose-500/40 text-rose-700 dark:text-rose-300 text-xs font-bold shrink-0">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{scheduleError}</span>
              </div>
            )}

            {scheduleSuccess && (
              <div className="flex items-center gap-2 p-2.5 rounded-xl bg-emerald-500/15 border border-emerald-500/40 text-emerald-700 dark:text-emerald-300 text-xs font-bold shrink-0">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>{scheduleSuccess}</span>
              </div>
            )}

            <div className="flex gap-2 pt-1 shrink-0">
              <button
                type="button"
                disabled={isUpdatingTime}
                onClick={() => setShowEditTimeModal(false)}
                className={`flex-1 py-2.5 rounded-xl font-black text-xs border transition-colors cursor-pointer disabled:opacity-50 ${
                  isDarkMode
                    ? 'bg-slate-800 hover:bg-slate-700 text-slate-300 border-slate-700'
                    : 'bg-slate-100 hover:bg-slate-200 text-slate-700 border-slate-300'
                }`}
              >
                إلغاء
              </button>
              <button
                type="button"
                disabled={isUpdatingTime}
                onClick={handleSaveAutoLockTime}
                className="flex-1 py-2.5 bg-amber-500 hover:bg-amber-600 text-slate-950 font-black text-xs rounded-xl shadow-md transition-all active:scale-95 cursor-pointer disabled:opacity-50"
              >
                {isUpdatingTime ? 'جاري الحفظ...' : 'حفظ التوقيت الأسبوعي'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Activation Modal (إدارة وتفعيل مبيعات ومؤقتات المندوبين) */}
      {showActivationModal && canManageActivation && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/65 backdrop-blur-sm animate-in fade-in duration-200" dir="rtl" onClick={closeActivationModal}>
          <div className="w-full max-w-lg rounded-3xl p-5 sm:p-6 shadow-2xl bg-white dark:bg-slate-900 border-2 border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 space-y-4 max-h-[90vh] flex flex-col" onClick={(e) => e.stopPropagation()}>
            {/* Header */}
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3 shrink-0">
              <h3 className="text-base font-black flex items-center gap-2 text-amber-600 dark:text-amber-400">
                {activationTargetDelegate ? (
                  <>
                    <Unlock className="w-4 h-4 shrink-0" />
                    <span>فتح المبيعات والمؤقت — {activationTargetDelegate}</span>
                  </>
                ) : (
                  <span>⚙️ إدارة وتفعيل مبيعات ومؤقتات المندوبين</span>
                )}
              </h3>
              <button onClick={closeActivationModal} className="p-1 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>

            <p className="text-xs font-bold text-slate-600 dark:text-slate-300 shrink-0 leading-relaxed">
              {activationTargetDelegate
                ? `يمكنك إعادة فتح المبيعات أو تحديد مؤقت خاص بالدقائق للمندوب (${activationTargetDelegate}) فقط دون التأثير على باقي المندوبين:`
                : 'يمكن للأدمن تحديد مؤقت خاص لانتهاء المبيعات لأي مندوب، وتمرير فتح المبيعات وإدخال الفواتير حتى التوقيت المحدد:'}
            </p>

            {/* Delegates List */}
            <div className="flex-1 overflow-y-auto space-y-3 pr-1 pl-1">
              {(activationTargetDelegate ? [activationTargetDelegate] : delegatesList).map(del => {
                const customTime = selectedDelegateCustomTimes[del] || '';
                const isCompleted = !!selectedActivationDelegates[del];
                return (
                  <div
                    key={del}
                    className={`p-3.5 rounded-2xl border-2 space-y-2.5 transition-all shadow-xs ${
                      isCompleted
                        ? 'bg-emerald-50/90 dark:bg-emerald-950/35 border-emerald-300 dark:border-emerald-700/70'
                        : customTime
                        ? 'bg-amber-50/90 dark:bg-amber-950/35 border-amber-300 dark:border-amber-700/70'
                        : 'bg-white dark:bg-slate-800/80 border-slate-200 dark:border-slate-700 hover:border-amber-300 dark:hover:border-amber-500/70'
                    }`}
                  >
                    {/* Header Row: Delegate Name & Completion Toggle */}
                    <div className="flex items-center justify-between gap-2 border-b border-slate-200/80 dark:border-slate-700/80 pb-2">
                      <div className="flex items-center gap-2">
                        <User className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                        <span className="font-black text-sm text-slate-900 dark:text-white">{del}</span>
                      </div>

                      <label className="flex items-center gap-2 cursor-pointer select-none">
                        <span className={`text-[11px] font-black ${isCompleted ? 'text-emerald-700 dark:text-emerald-300' : 'text-slate-600 dark:text-slate-300'}`}>
                          {isCompleted ? 'المبيعات مكتملة ✓' : 'المبيعات مفتوحة 🔓'}
                        </span>
                        <input
                          type="checkbox"
                          checked={isCompleted}
                          onChange={(e) => setSelectedActivationDelegates({
                            ...selectedActivationDelegates,
                            [del]: e.target.checked
                          })}
                          className="w-4 h-4 accent-emerald-600 rounded cursor-pointer"
                        />
                      </label>
                    </div>

                    {/* Custom Timer Input & Presets */}
                    <div className="space-y-2">
                      <div className="flex items-center justify-between text-[11px] font-bold text-slate-700 dark:text-slate-300">
                        <span className="flex items-center gap-1 text-amber-800 dark:text-amber-300">
                          <Clock className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                          <span>مؤقت تنازلي بالدقائق لانتهاء مبيعات المندوب:</span>
                        </span>
                        {customTime ? (
                          <span className="text-amber-900 dark:text-amber-200 font-mono font-black bg-amber-100/90 dark:bg-amber-900/50 px-2.5 py-0.5 rounded-lg border border-amber-300 dark:border-amber-700 flex items-center gap-1">
                            <span>ينتهي:</span>
                            <span className="text-amber-950 dark:text-amber-100 font-black">{formatTo12HourArabic(customTime)}</span>
                          </span>
                        ) : (
                          <span className="text-slate-500 dark:text-slate-400 text-[10px]">
                            التوقيت العام ({formattedTargetTime})
                          </span>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        {/* Number of minutes input */}
                        <div className="flex items-center gap-1 bg-white dark:bg-slate-900 p-1 rounded-xl border-2 border-slate-300 dark:border-slate-600 focus-within:border-amber-500">
                          <input
                            type="number"
                            min="1"
                            max="1440"
                            placeholder="مثال: 40"
                            value={selectedDelegateMinutes[del] ?? ''}
                            onChange={(e) => {
                              const val = e.target.value;
                              setSelectedDelegateMinutes(prev => ({ ...prev, [del]: val }));
                              if (val && Number(val) > 0) {
                                const expMs = Date.now() + Number(val) * 60 * 1000;
                                const expDate = new Date(expMs);
                                const computed24h = expDate.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'Asia/Baghdad' });
                                setSelectedDelegateCustomTimes(prev => ({ ...prev, [del]: computed24h }));
                                setSelectedActivationDelegates(prev => ({ ...prev, [del]: false }));
                              } else if (!val) {
                                setSelectedDelegateCustomTimes(prev => ({ ...prev, [del]: '' }));
                              }
                            }}
                            className="w-20 p-1.5 text-sm font-black font-mono text-center focus:outline-none bg-transparent text-slate-900 dark:text-white"
                          />
                          <span className="pl-2 text-xs font-black text-slate-600 dark:text-slate-300">دقيقة</span>
                        </div>

                        {/* Quick Presets for minutes */}
                        <div className="flex items-center gap-1 flex-wrap">
                          {[15, 20, 30, 40, 60].map(mins => (
                            <button
                              key={mins}
                              type="button"
                              onClick={() => {
                                setSelectedDelegateMinutes(prev => ({ ...prev, [del]: mins }));
                                const expMs = Date.now() + mins * 60 * 1000;
                                const expDate = new Date(expMs);
                                const computed24h = expDate.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'Asia/Baghdad' });
                                setSelectedDelegateCustomTimes(prev => ({ ...prev, [del]: computed24h }));
                                setSelectedActivationDelegates(prev => ({ ...prev, [del]: false }));
                              }}
                              className={`px-2.5 py-1.5 rounded-xl text-xs font-black font-mono border transition-all cursor-pointer ${
                                Number(selectedDelegateMinutes[del]) === mins
                                  ? 'bg-amber-500 text-slate-950 border-2 border-amber-600 shadow-xs'
                                  : 'bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 border-slate-300 dark:border-slate-600'
                              }`}
                            >
                              +{mins} د
                            </button>
                          ))}

                          {(selectedDelegateMinutes[del] || customTime) && (
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedDelegateMinutes(prev => ({ ...prev, [del]: '' }));
                                setSelectedDelegateCustomTimes(prev => ({ ...prev, [del]: '' }));
                              }}
                              className="px-2.5 py-1.5 rounded-xl text-xs font-black bg-rose-100 dark:bg-rose-950/60 hover:bg-rose-200 dark:hover:bg-rose-900/70 text-rose-800 dark:text-rose-200 border border-rose-300 dark:border-rose-700 transition-colors cursor-pointer"
                              title="إلغاء المؤقت التنازلي وتطبيق التوقيت العام"
                            >
                              إلغاء المؤقت
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Bottom Actions */}
            <div className="flex gap-2 pt-3 border-t border-slate-200 dark:border-slate-800 shrink-0">
              <button
                type="button"
                onClick={closeActivationModal}
                className="flex-1 py-2.5 rounded-xl font-black text-xs bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700 transition-colors cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="button"
                onClick={handleSaveActivation}
                className="flex-1 py-2.5 rounded-xl font-black text-xs bg-amber-500 hover:bg-amber-600 text-slate-950 shadow-md transition-all active:scale-95 cursor-pointer border border-amber-600"
              >
                {activationTargetDelegate ? 'حفظ تغييرات المندوب' : 'حفظ التغيرات والمؤقتات'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Main Container */}
      <div className="w-full space-y-2" dir="rtl">
        {/* Unified Completion Action + Closing Countdown Bar */}
        <div
          className={`p-2 sm:px-3.5 sm:py-2.5 rounded-2xl border shadow-xs transition-colors duration-200 ${
            isDarkMode
              ? 'bg-slate-900 border-slate-800 text-white'
              : 'bg-white border-slate-200/90 text-slate-900'
          }`}
        >
          {activeDelegateName ? (
            /* Delegate View Layout */
            <div className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-3.5">
              <div className="w-full sm:w-auto sm:min-w-[220px] shrink-0">
                {isDelegateCompleted ? (
                  <div
                    className={`w-full min-h-[38px] sm:min-h-[40px] px-3 py-1.5 rounded-xl border flex items-center justify-center gap-2 text-center ${
                      isDarkMode
                        ? 'bg-emerald-950/50 border-emerald-700/60 text-emerald-200'
                        : 'bg-emerald-50/90 border-emerald-200 text-emerald-800'
                    }`}
                  >
                    <span className="w-4 h-4 rounded-full bg-emerald-600 text-white flex items-center justify-center shrink-0">
                      <Check className="w-2.5 h-2.5 stroke-[3]" />
                    </span>
                    <span className="text-xs sm:text-sm font-black tracking-tight truncate">
                      اكتملت مبيعات اليوم
                    </span>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      if (activeDelegateUnvisitedShops.length > 0) {
                        setShowUnvisitedShopsModal(true);
                      } else {
                        setShowConfirmModal(true);
                      }
                    }}
                    className="w-full min-h-[38px] sm:min-h-[40px] px-3.5 py-1.5 bg-rose-600 hover:bg-rose-700 text-white rounded-xl font-black text-xs sm:text-sm shadow-sm shadow-rose-600/20 transition-all active:scale-[0.98] flex items-center justify-center gap-2 cursor-pointer border border-rose-700/80 text-center"
                  >
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                    <span className="truncate">لقد أكملت مبيعات اليوم</span>
                  </button>
                )}
              </div>

              <div
                className={`flex-1 min-w-0 pt-1.5 border-t sm:border-t-0 sm:pt-0 sm:border-r sm:pr-3.5 flex items-center justify-between gap-2 ${
                  isDarkMode ? 'border-slate-700/80' : 'border-slate-100'
                }`}
              >
                {/* Target Closing Time */}
                <div className="flex items-center gap-1.5 min-w-0">
                  <div
                    className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
                      isPastTargetTime
                        ? 'bg-amber-500/15 text-amber-600 dark:text-amber-300'
                        : secondsRemaining < 1800
                        ? 'bg-rose-500/15 text-rose-600 dark:text-rose-300'
                        : 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300'
                    }`}
                  >
                    <Clock className="w-3.5 h-3.5" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-[10px] font-bold text-slate-500 dark:text-slate-300 leading-none whitespace-nowrap">
                      توقيت الإغلاق
                    </div>
                    <div className="flex items-center gap-1 mt-0.5">
                      <span
                        dir="ltr"
                        className="font-mono tabular-nums font-black text-xs text-slate-900 dark:text-white tracking-tight leading-none"
                      >
                        {formattedTargetTime}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Segmented Digital Countdown */}
                <div className="flex items-center gap-1.5 shrink-0">
                  <span
                    className={`text-[10px] sm:text-[11px] font-black whitespace-nowrap ${
                      isPastTargetTime
                        ? 'text-amber-600 dark:text-amber-300'
                        : secondsRemaining < 1800
                        ? 'text-rose-600 dark:text-rose-300'
                        : 'text-emerald-600 dark:text-emerald-300'
                    }`}
                  >
                    {isPastTargetTime ? 'انتهى' : 'المتبقي'}
                  </span>

                  <div
                    className={`flex items-center gap-1 px-2 py-1 rounded-lg border font-mono tabular-nums ${
                      isPastTargetTime
                        ? isDarkMode
                          ? 'bg-amber-950/40 border-amber-500/40 text-amber-200'
                          : 'bg-amber-50/80 border-amber-200 text-amber-900'
                        : secondsRemaining < 1800
                        ? isDarkMode
                          ? 'bg-rose-950/40 border-rose-500/50 text-rose-200'
                          : 'bg-rose-50 border-rose-200 text-rose-900'
                        : isDarkMode
                        ? 'bg-slate-800 border-slate-600 text-emerald-200'
                        : 'bg-slate-50 border-slate-200 text-slate-900'
                    }`}
                    dir="ltr"
                  >
                    {[
                      { val: (countdownText || '00:00:00').split(':')[0] || '00', unit: 'ساعة' },
                      { val: (countdownText || '00:00:00').split(':')[1] || '00', unit: 'دقيقة' },
                      { val: (countdownText || '00:00:00').split(':')[2] || '00', unit: 'ثانية' },
                    ].map((seg, idx) => (
                      <React.Fragment key={seg.unit}>
                        {idx > 0 && (
                          <span className="font-mono font-black text-[11px] opacity-55 -mt-2">:</span>
                        )}
                        <div className="flex flex-col items-center min-w-[24px] sm:min-w-[28px]">
                          <span className="text-xs font-black leading-none tracking-tight">
                            {seg.val}
                          </span>
                          <span className="font-sans text-[8px] font-bold text-slate-500 dark:text-slate-300 mt-0.5 leading-none">
                            {seg.unit}
                          </span>
                        </div>
                      </React.Fragment>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          ) : (
            /* Admin / Supervisor View Layout */
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-2 md:gap-3.5">
              {/* Top Row on Mobile: Completion Progress + Closing Time Side by Side */}
              <div className="flex items-center justify-between gap-2.5 flex-1 min-w-0">
                {/* Zone 1: Completion Progress */}
                <div className="flex items-center gap-2 min-w-0">
                  <div
                    className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
                      totalDelegatesCount > 0 && completedCount >= totalDelegatesCount
                        ? 'bg-emerald-500/12 text-emerald-600 dark:text-emerald-400'
                        : 'bg-amber-500/12 text-amber-600 dark:text-amber-400'
                    }`}
                  >
                    <Users className="w-3.5 h-3.5" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-baseline gap-1.5 leading-none whitespace-nowrap">
                      <span className="text-[10px] sm:text-[11px] font-bold text-slate-500 dark:text-slate-300">
                        اكتمل:
                      </span>
                      <span className="font-mono tabular-nums font-black text-xs sm:text-sm text-slate-900 dark:text-white">
                        {completedCount}
                      </span>
                      <span className="text-[10px] font-bold text-slate-500 dark:text-slate-300">
                        من {totalDelegatesCount}
                      </span>
                    </div>
                    <div className="w-20 sm:w-24 h-1 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden mt-1">
                      <div
                        className={`h-full rounded-full transition-all duration-300 ${
                          totalDelegatesCount > 0 && completedCount >= totalDelegatesCount
                            ? 'bg-emerald-500'
                            : 'bg-amber-500'
                        }`}
                        style={{
                          width: `${
                            totalDelegatesCount > 0
                              ? Math.min(100, Math.round((completedCount / totalDelegatesCount) * 100))
                              : 0
                          }%`,
                        }}
                      />
                    </div>
                  </div>
                </div>

                {/* Zone 2: Closing Time */}
                <div
                  className={`flex items-center gap-1.5 min-w-0 pr-2.5 border-r md:flex-1 md:pr-3.5 ${
                    isDarkMode ? 'border-slate-700/80' : 'border-slate-100'
                  }`}
                >
                  <div
                    className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
                      isPastTargetTime
                        ? 'bg-amber-500/15 text-amber-600 dark:text-amber-300'
                        : secondsRemaining < 1800
                        ? 'bg-rose-500/15 text-rose-600 dark:text-rose-300'
                        : 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300'
                    }`}
                  >
                    <Clock className="w-3.5 h-3.5" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-[10px] font-bold text-slate-500 dark:text-slate-300 leading-none whitespace-nowrap">
                      توقيت الإغلاق ({todayWeekdayAr})
                    </div>
                    <div className="flex items-center gap-1 mt-0.5">
                      <span
                        dir={isTodayAutoCloseEnabled ? 'ltr' : 'rtl'}
                        className="font-mono tabular-nums font-black text-xs text-slate-900 dark:text-white tracking-tight leading-none"
                      >
                        {formattedTargetTime}
                      </span>
                      {currentUser?.isAdmin && !isRafat && (
                        <button
                          type="button"
                          onClick={() => {
                            setDraftWeeklySchedule(weeklySchedule);
                            setScheduleError(null);
                            setScheduleSuccess(null);
                            setShowEditTimeModal(true);
                          }}
                          className="p-0.5 rounded text-amber-600 dark:text-amber-300 hover:bg-amber-500/20 transition-colors cursor-pointer shrink-0"
                          title="تعديل أوقات الإغلاق التلقائي لكل يوم"
                        >
                          <Pencil className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </div>

              {/* Zone 3: Countdown Strip */}
              <div
                className={`flex items-center justify-between gap-2 pt-1.5 border-t md:border-t-0 md:pt-0 md:border-r md:pr-3.5 shrink-0 ${
                  isDarkMode ? 'border-slate-700/80' : 'border-slate-100'
                }`}
              >
                <span
                  className={`text-[11px] font-black whitespace-nowrap ${
                    !isTodayAutoCloseEnabled
                      ? 'text-slate-500 dark:text-slate-400'
                      : isPastTargetTime
                      ? 'text-amber-600 dark:text-amber-300'
                      : secondsRemaining < 1800
                      ? 'text-rose-600 dark:text-rose-300'
                      : 'text-emerald-600 dark:text-emerald-300'
                  }`}
                >
                  {!isTodayAutoCloseEnabled
                    ? 'إغلاق تلقائي موقوف'
                    : isPastTargetTime
                    ? 'انتهى وقت الإغلاق'
                    : 'الوقت المتبقي'}
                </span>

                <div
                  className={`flex items-center gap-1 px-2 py-1 rounded-lg border font-mono tabular-nums ${
                    isPastTargetTime
                      ? isDarkMode
                        ? 'bg-amber-950/40 border-amber-500/40 text-amber-200'
                        : 'bg-amber-50/80 border-amber-200 text-amber-900'
                      : secondsRemaining < 1800
                      ? isDarkMode
                        ? 'bg-rose-950/40 border-rose-500/50 text-rose-200'
                        : 'bg-rose-50 border-rose-200 text-rose-900'
                      : isDarkMode
                      ? 'bg-slate-800 border-slate-600 text-emerald-200'
                      : 'bg-slate-50 border-slate-200 text-slate-900'
                  }`}
                  dir="ltr"
                >
                  {[
                    { val: (countdownText || '00:00:00').split(':')[0] || '00', unit: 'ساعة' },
                    { val: (countdownText || '00:00:00').split(':')[1] || '00', unit: 'دقيقة' },
                    { val: (countdownText || '00:00:00').split(':')[2] || '00', unit: 'ثانية' },
                  ].map((seg, idx) => (
                    <React.Fragment key={seg.unit}>
                      {idx > 0 && (
                        <span className="font-mono font-black text-[11px] opacity-55 -mt-2">:</span>
                      )}
                      <div className="flex flex-col items-center min-w-[24px] sm:min-w-[28px]">
                        <span className="text-xs font-black leading-none tracking-tight">
                          {seg.val}
                        </span>
                        <span className="font-sans text-[8px] font-bold text-slate-500 dark:text-slate-300 mt-0.5 leading-none">
                          {seg.unit}
                        </span>
                      </div>
                    </React.Fragment>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* 📊 Admin & Data Entry Completed Delegates Priority Table */}
        {canManageActivation && (focusedDelegateName ? visiblePriorityTableRows.length > 0 : (isPastTargetTime ? priorityTableRows.length > 0 : completedDelegatesList.length > 0)) && (
          <div className="bg-slate-900 border-2 border-amber-500/80 rounded-2xl p-2.5 sm:p-4 text-white shadow-xl space-y-3 w-full animate-in fade-in duration-300">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-800 pb-2.5">
              <div className="space-y-0.5">
                <h3 className="text-xs sm:text-sm font-black text-amber-400 flex items-center gap-1.5">
                  <span>📊</span>
                  <span>
                    {focusedDelegateName
                      ? `حالة إكمال مبيعات اليوم للمندوب (${focusedDelegateName}):`
                      : 'جدول المندوبين الذين أكملوا مبيعات اليوم (حسب التسلسل الزمني للأسبقية):'}
                  </span>
                </h3>
                {isPastTargetTime && !focusedDelegateName && (
                  <p className="text-[11px] font-bold text-emerald-300">
                    ✓ بعد الإغلاق الرسمي (<span dir="ltr" className="font-mono tabular-nums">{formattedTargetTime}</span>) · عرض كافة المندوبين ({visiblePriorityTableRows.length})
                  </p>
                )}
              </div>
            </div>

            {/* Mobile Zero-Horizontal-Scroll Cards View */}
            <div className="md:hidden space-y-2">
              {visiblePriorityTableRows.map((row) => (
                <div
                  key={`mobile-priority-${row.delName}`}
                  className={`p-2.5 rounded-xl border space-y-2 transition-colors ${
                    row.isLowMonthlyAchievement
                      ? 'bg-rose-950/50 border-rose-500/40'
                      : 'bg-slate-800/60 border-slate-700/80'
                  }`}
                >
                  {/* Top Row: Delegate Name + Time & SAP/APP Selector */}
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="font-black text-xs text-white truncate">{row.delName}</span>
                        {row.isLowMonthlyAchievement && (
                          <span
                            className="text-[10px] font-black text-rose-400 tabular-nums"
                            title={`إنجاز شهري أقل من 30% (${row.monthlyPct.toFixed(0)}%)`}
                          >
                            · شهري منخفض {row.monthlyPct.toFixed(0)}%
                          </span>
                        )}
                      </div>
                      {row.hasManuallyCompleted && row.completedAt ? (
                        <div className="text-[10px] text-emerald-400 font-bold mt-0.5 tabular-nums">
                          أتم المبيعات: {formatCompletionTime(row.completedAt)}
                        </div>
                      ) : isPastTargetTime ? (
                        <div className="text-[10px] text-slate-400 mt-0.5 tabular-nums">
                          إغلاق رسمي ({formattedTargetTime})
                        </div>
                      ) : null}
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <div
                        className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border shrink-0 transition-all ${
                          savingStatusMap[row.delName]
                            ? 'border-emerald-400 bg-emerald-500/30'
                            : 'bg-slate-900 border-slate-700'
                        }`}
                      >
                        <select
                          value={row.systemType || 'SAP'}
                          onChange={(e) => handleUpdateSystemType(row.delName, e.target.value)}
                          className={`bg-transparent font-black text-[11px] cursor-pointer focus:outline-none ${
                            row.systemType === 'APP' ? 'text-blue-400' : 'text-amber-400'
                          }`}
                        >
                          <option value="SAP" className="bg-slate-900 text-amber-400 font-bold">SAP</option>
                          <option value="APP" className="bg-slate-900 text-blue-400 font-bold">APP</option>
                        </select>
                        {savingStatusMap[row.delName] && (
                          <span className="text-[10px] text-emerald-300 font-bold">✓</span>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleOpenActivationModal(row.delName);
                        }}
                        title={`فتح المبيعات وإدارة مؤقت (${row.delName})`}
                        aria-label={`فتح المبيعات وإدارة مؤقت (${row.delName})`}
                        className="p-1.5 rounded-lg bg-amber-500/20 hover:bg-amber-500/35 border border-amber-500/50 text-amber-300 hover:text-amber-200 transition-all active:scale-95 cursor-pointer shrink-0"
                      >
                        <Unlock className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {/* Middle Row: 3 Core Metrics */}
                  <div className="grid grid-cols-3 gap-1.5 text-center">
                    <div className="p-1.5 rounded-lg bg-slate-900 border border-slate-600/80">
                      <div className="text-[9px] font-bold text-slate-300">الفواتير</div>
                      <div className="text-xs font-black font-mono tabular-nums text-white mt-0.5">
                        {formatWithCommas(row.invoiceCount)}
                      </div>
                    </div>
                    <div className="p-1.5 rounded-lg bg-slate-900 border border-slate-600/80">
                      <div className="text-[9px] font-bold text-slate-300">المبيعات (كجم)</div>
                      <div className="text-xs font-black font-mono tabular-nums text-emerald-300 mt-0.5">
                        {formatWithCommas(parseFloat(row.totalWeight.toFixed(0)), true)}
                      </div>
                    </div>
                    <div className="p-1.5 rounded-lg bg-slate-900 border border-slate-600/80">
                      <div className="text-[9px] font-bold text-slate-300">الهدف (كجم)</div>
                      <div className="text-xs font-black font-mono tabular-nums text-slate-100 mt-0.5">
                        {formatWithCommas(Math.round(row.targetWeight), true)}
                      </div>
                    </div>
                  </div>

                  {/* Bottom Row: Percentage & Total Cash */}
                  <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-slate-700/80 text-[11px] tabular-nums">
                    <div className="flex items-center gap-1">
                      <span className="text-slate-300 font-bold">التحقيق:</span>
                      <span className={`font-black font-mono ${row.pct < 100 ? 'text-rose-300' : 'text-emerald-300'}`}>
                        {row.pct.toFixed(0)}%
                      </span>
                    </div>
                    <div className="flex items-center gap-1">
                      <span className="text-slate-300 font-bold">المبلغ:</span>
                      <span className="font-black font-mono text-indigo-200">
                        {formatWithCommas(row.totalAmount, true)}
                      </span>
                    </div>
                  </div>
                </div>
              ))}
            </div>

            {/* Desktop Compact Table (Zero Forced Horizontal Overflow) */}
            <div className="hidden md:block overflow-x-auto w-full">
              <table className="w-full text-xs text-center border-collapse">
                <thead>
                  <tr className="border-b border-slate-700 text-slate-300 font-bold">
                    <th className="py-2 px-1.5 whitespace-nowrap">النظام</th>
                    <th className="py-2 px-1.5 whitespace-nowrap">اسم المندوب</th>
                    <th className="py-2 px-1.5 whitespace-nowrap">الفواتير</th>
                    <th className="py-2 px-1.5 whitespace-nowrap">الهدف (كجم)</th>
                    <th className="py-2 px-1.5 whitespace-nowrap">المبيعات (كجم)</th>
                    <th className="py-2 px-1.5 whitespace-nowrap">النسبة</th>
                    <th className="py-2 px-1.5 whitespace-nowrap">المبلغ الكلي</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800">
                  {visiblePriorityTableRows.map((row) => (
                    <tr
                      key={row.delName}
                      className={`transition-all ${
                        row.isLowMonthlyAchievement
                          ? 'bg-rose-950/50 hover:bg-rose-900/60 border-b border-rose-500/40'
                          : 'hover:bg-slate-800/50'
                      }`}
                    >
                      <td
                        className="py-2 px-1.5 text-center cursor-pointer"
                        onClick={(e) => {
                          const selectEl = e.currentTarget.querySelector('select');
                          if (selectEl) selectEl.focus();
                        }}
                      >
                        <div className="inline-flex items-center justify-center gap-1.5">
                          <div
                            className={`inline-flex items-center justify-center gap-1 px-2 py-1 rounded-xl border transition-all ${
                              savingStatusMap[row.delName]
                                ? 'border-emerald-400 bg-emerald-500/30 shadow-lg'
                                : 'bg-slate-800 border-slate-700'
                            }`}
                          >
                            <select
                              value={row.systemType || 'SAP'}
                              onChange={(e) => handleUpdateSystemType(row.delName, e.target.value)}
                              onClick={(e) => e.stopPropagation()}
                              className={`bg-transparent font-black text-xs cursor-pointer focus:outline-none ${
                                row.systemType === 'APP'
                                  ? 'text-blue-400 font-extrabold'
                                  : 'text-amber-400 font-extrabold'
                              }`}
                            >
                              <option value="SAP" className="bg-slate-900 text-amber-400 font-bold">SAP</option>
                              <option value="APP" className="bg-slate-900 text-blue-400 font-bold">APP</option>
                            </select>
                            {savingStatusMap[row.delName] && (
                              <span className="text-[10px] text-emerald-300 font-bold">✓</span>
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleOpenActivationModal(row.delName);
                            }}
                            title={`فتح المبيعات وإدارة مؤقت (${row.delName})`}
                            aria-label={`فتح المبيعات وإدارة مؤقت (${row.delName})`}
                            className="p-1.5 rounded-lg bg-amber-500/20 hover:bg-amber-500/35 border border-amber-500/50 text-amber-300 hover:text-amber-200 transition-all active:scale-95 cursor-pointer shrink-0"
                          >
                            <Unlock className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                      <td className="py-2 px-1.5 font-bold text-white">
                        <div className="flex flex-col items-center justify-center">
                          <div className="flex items-center gap-1.5 flex-wrap justify-center">
                            <span>{row.delName}</span>
                            {row.isLowMonthlyAchievement && (
                              <span
                                className="text-[10px] font-black text-rose-400 tabular-nums"
                                title={`إنجاز شهري أقل من 30% (${row.monthlyPct.toFixed(0)}%)`}
                              >
                                · منخفض ({row.monthlyPct.toFixed(0)}%)
                              </span>
                            )}
                          </div>
                          {row.hasManuallyCompleted && row.completedAt ? (
                            <span className="text-[9px] text-emerald-400 font-bold mt-0.5 tabular-nums">
                              أتم المبيعات: {formatCompletionTime(row.completedAt)}
                            </span>
                          ) : isPastTargetTime ? (
                            <span className="text-[9px] text-slate-400 font-normal mt-0.5 tabular-nums">
                              إغلاق رسمي ({formattedTargetTime})
                            </span>
                          ) : null}
                        </div>
                      </td>
                      <td className="py-2 px-1.5 font-bold font-mono tabular-nums">{formatWithCommas(row.invoiceCount)}</td>
                      <td className="py-2 px-1.5 font-bold font-mono tabular-nums">{formatWithCommas(Math.round(row.targetWeight), true)}</td>
                      <td className="py-2 px-1.5 font-bold font-mono tabular-nums text-emerald-300">{formatWithCommas(parseFloat(row.totalWeight.toFixed(0)), true)}</td>
                      <td className={`py-2 px-1.5 font-extrabold font-mono tabular-nums ${row.pct < 100 ? 'text-rose-400' : 'text-emerald-400'}`}>{row.pct.toFixed(0)}%</td>
                      <td className="py-2 px-1.5 font-extrabold font-mono tabular-nums text-indigo-300">{formatWithCommas(row.totalAmount, true)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </>
  );
};
