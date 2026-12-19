import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { useSales, isExcludedReportDelegate } from '../context/SalesContext';
import { useDebounce } from '../hooks/useDebounce';
import { db } from '../lib/firebase';
import { collection, writeBatch, doc, getDocs, setDoc, deleteDoc, query, limit } from 'firebase/firestore';
import { safeOnSnapshot } from '../lib/firestoreUtils';
import { MonthlyDelegateReturn, MonthlyDelegateShopReturn } from '../types';
import { formatWithCommas, parseArabicNumber } from '../utils/numberUtils';
import { showConfirm, showAlert } from '../utils/dialogService';
import { safeSetItem } from '../utils/safeStorage';
import * as XLSX from 'xlsx';
import html2canvas from 'html2canvas-pro';
import {
  RotateCcw,
  FileSpreadsheet,
  Upload,
  Download,
  Trash2,
  Search,
  User,
  Store,
  Scale,
  Plus,
  RefreshCw,
  Image,
  CheckCircle2,
  Calendar,
  Layers,
  X,
  Coins,
  AlertTriangle,
  Pencil,
  Percent,
  Calculator,
  Info,
  ShieldAlert,
  ArrowDown,
  ArrowUp
} from 'lucide-react';

// Helper for Arabic/Persian text normalization
const normalizeArabic = (text: any): string => {
  if (text === null || text === undefined) return '';
  return String(text)
    .trim()
    .toLowerCase()
    .replace(/[\u200B-\u200F\uFEFF\u0640]/g, '')
    .replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d).toString())
    .replace(/[۰-۹]/g, (d) => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d).toString())
    .replace(/[\u064B-\u065F\u0670]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/[ىی]/g, 'ي')
    .replace(/ک/g, 'ك');
};

// Fixed delegates for returns reports as required by Admin
export const FIXED_RETURNS_DELEGATES = [
  'خلدون جمال',
  'محمد جاسم',
  'ناجي خلف',
  'محمود يوسف',
  'فيصل فؤاد',
  'بكر بدران',
];

export const matchFixedDelegate = (raw: string): string => {
  if (!raw) return '';
  const clean = normalizeArabic(raw)
    .replace(/^(مندوب|المندوب)\s+/, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (clean.length < 3) return '';
  if (clean === 'صباح فرحان' || clean.includes('صباح فرحان')) {
    return 'محمود يوسف';
  }
  const cleanWords = clean.split(' ').filter(Boolean);
  for (const del of FIXED_RETURNS_DELEGATES) {
    const norm = normalizeArabic(del).replace(/\s+/g, ' ').trim();
    if (clean === norm || clean.includes(norm)) {
      return del;
    }
    // Allow single-word first-name match only (e.g. "بكر" -> "بكر بدران"), never single characters or last-name ambiguity
    const delWords = norm.split(' ').filter(Boolean);
    if (cleanWords.length === 1 && delWords[0] === clean) {
      return del;
    }
  }
  return '';
};

// Exclude non-delegate placeholders such as "0" or route names like "مسار 1" from the delegate summary table
export const isHiddenSummaryDelegateName = (raw?: string | null): boolean => {
  if (!raw) return true;
  if (isExcludedReportDelegate(raw)) return true;
  const norm = normalizeArabic(String(raw)).replace(/\s+/g, ' ').trim();
  if (!norm || norm === '-' || norm === '—' || norm === 'null' || norm === 'undefined') return true;
  if (/^[\d\s.,٠-٩۰-۹٫+-]+$/.test(norm)) return true;
  if (norm.includes('مسار') || norm.startsWith('route') || norm.startsWith('path')) return true;
  return false;
};

// Distinct shop key identifier helper: uses customerCode if present, or phone/code anywhere in shopName, or clean shop name
export const getShopUniqueKey = (shopName: string, customerCode?: string): string => {
  if (customerCode && String(customerCode).trim()) {
    const cleanCode = normalizeArabic(customerCode).replace(/\s+/g, '');
    if (cleanCode && cleanCode !== '0' && cleanCode !== '-' && !/^0+$/.test(cleanCode)) return cleanCode;
  }
  const norm = normalizeArabic(shopName).replace(/\s+/g, '');
  const match = norm.match(/(\d{7,14})/);
  if (match && !/^0+$/.test(match[1])) {
    return match[1].replace(/^0+/, '') || match[1];
  }
  return norm;
};

const formatWeight = (num: number): string => {
  if (num === null || num === undefined || isNaN(num)) return '0';
  const rounded = Number(num.toFixed(2));
  return rounded.toLocaleString('en-US', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  });
};

// Color sanitizer for html2canvas compatibility
const sanitizeModernColors = (clonedDoc: Document, bgFallback: string = '#ffffff') => {
  const elements = clonedDoc.querySelectorAll('*');
  elements.forEach((el) => {
    const htmlEl = el as HTMLElement;
    const computed = window.getComputedStyle(htmlEl);
    const colorProps = ['color', 'backgroundColor', 'borderColor', 'outlineColor'];
    colorProps.forEach((prop) => {
      const val = (computed as any)[prop];
      if (val && typeof val === 'string' && (val.includes('oklch') || val.includes('oklab') || val.includes('color('))) {
        if (prop === 'color') {
          htmlEl.style.color = '#000000';
        } else if (prop === 'backgroundColor') {
          htmlEl.style.backgroundColor = bgFallback;
        } else {
          (htmlEl.style as any)[prop] = '#cbd5e1';
        }
      }
    });
  });

  if (clonedDoc.defaultView) {
    const origGetComputedStyle = clonedDoc.defaultView.getComputedStyle;
    clonedDoc.defaultView.getComputedStyle = function (elt: Element, pseudoElt?: string | null) {
      const style = origGetComputedStyle.call(this, elt, pseudoElt);
      return new Proxy(style, {
        get(target, prop) {
          if (typeof prop === 'string' && (prop === 'display' || prop === 'position' || prop === 'width' || prop === 'height')) {
            return (target as any)[prop];
          }
          const val = (target as any)[prop];
          if (typeof val === 'string' && (val.includes('oklch') || val.includes('oklab') || val.includes('color('))) {
            const p = String(prop).toLowerCase();
            if (p === 'color') return '#000000';
            if (p.includes('background')) return bgFallback;
            return '#cbd5e1';
          }
          return typeof val === 'function' ? val.bind(target) : val;
        },
      });
    };
  }
};

export const ReturnsScreen: React.FC = () => {
  const {
    currentUser,
    isDarkMode,
    delegatesList = [],
    delegateTargets = [],
    delegateAccounts = [],
    addToast
  } = useSales();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const reportCaptureRef = useRef<HTMLDivElement>(null);

  // Role Checks
  const isAdmin = Boolean(
    currentUser?.isAdmin ||
    currentUser?.role === 'admin' ||
    currentUser?.name === 'الأدمن' ||
    currentUser?.username?.toLowerCase() === 'yasir' ||
    currentUser?.username?.toLowerCase() === 'supervisor' ||
    currentUser?.name === 'مشرف' ||
    currentUser?.roleName?.includes('مشرف') ||
    currentUser?.delegateName === '__SUPERVISOR__'
  );

  const isStrictAdmin = Boolean(isAdmin && currentUser?.role !== 'dataEntry');

  const isDataEntry = Boolean(
    currentUser?.role === 'dataEntry' ||
    currentUser?.username?.toLowerCase() === 'rafatdata' ||
    currentUser?.roleName?.includes('مدخل') ||
    currentUser?.name?.includes('مدخل') ||
    currentUser?.name === 'رأفت جمال' ||
    currentUser?.delegateName === 'رأفت جمال'
  );
  const isRafatJamal = Boolean(currentUser?.name === 'رأفت جمال' || currentUser?.username?.toLowerCase() === 'rafatdata');

  const isAdminOrDataEntry = Boolean(isAdmin || isDataEntry);

  const loggedInRepName = (currentUser?.delegateName || currentUser?.name || '').trim();

  // State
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

  const [shopReturnsList, setShopReturnsList] = useState<MonthlyDelegateShopReturn[]>(() => {
    try {
      const cached = localStorage.getItem('app_monthly_delegate_shop_returns');
      if (cached) {
        const parsed = JSON.parse(cached);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {}
    return [];
  });

  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isUploading, setIsUploading] = useState<boolean>(false);
  const [isDownloadingImage, setIsDownloadingImage] = useState<boolean>(false);
  const [searchTerm, setSearchTerm] = useState<string>('');
  const debouncedSearchTerm = useDebounce(searchTerm, 400);
  const [selectedShopDelegateFilter, setSelectedShopDelegateFilter] = useState<string>('ALL');
  const [shopWeightSortOrder, setShopWeightSortOrder] = useState<'desc' | 'asc'>('desc');
  const SHOP_RETURNS_PAGE_SIZE = 15;
  const [shopReturnsLimit, setShopReturnsLimit] = useState<number>(SHOP_RETURNS_PAGE_SIZE);
  const [showAddModal, setShowAddModal] = useState<boolean>(false);
  const [showAddShopModal, setShowAddShopModal] = useState<boolean>(false);

  // Number of working days in the month (Admin can change it, defaults to 26)
  const [workingDays, setWorkingDays] = useState<number>(() => {
    try {
      const saved = localStorage.getItem('app_returns_working_days');
      if (saved) {
        const parsed = parseInt(saved, 10);
        if (!isNaN(parsed) && parsed > 0 && parsed <= 31) return parsed;
      }
    } catch {}
    return 26;
  });

  const handleWorkingDaysChange = async (val: number) => {
    if (!isAdmin) return;
    const clean = Math.max(1, Math.min(31, val || 1));
    setWorkingDays(clean);
    try {
      localStorage.setItem('app_returns_working_days', String(clean));
      await setDoc(doc(db, 'app_settings', 'returns_config'), { workingDays: clean }, { merge: true });
    } catch {}
  };

  // Allowed returns percentage from monthly target (Admin can change it, defaults to 3%)
  const [allowedPercentage, setAllowedPercentage] = useState<number>(() => {
    try {
      const saved = localStorage.getItem('app_returns_allowed_percentage');
      if (saved) {
        const parsed = parseFloat(saved);
        if (!isNaN(parsed) && parsed >= 0 && parsed <= 100) return parsed;
      }
    } catch {}
    return 3;
  });

  const handleAllowedPercentageChange = async (val: number) => {
    if (!isAdmin) return;
    const clean = Math.max(0, Math.min(100, isNaN(val) ? 0 : val));
    setAllowedPercentage(clean);
    try {
      localStorage.setItem('app_returns_allowed_percentage', String(clean));
      await setDoc(doc(db, 'app_settings', 'returns_config'), { allowedPercentage: clean }, { merge: true });
    } catch {}
  };

  // Penalty step in kg configured by Admin (Default: 100 kg)
  // عندما يزيد الراجع بمقدار (X) كيلو فوق التاركت المسموح
  const [penaltyWeightStep, setPenaltyWeightStep] = useState<number>(() => {
    try {
      const saved = localStorage.getItem('app_returns_penalty_weight_step');
      if (saved) {
        const parsed = parseFloat(saved);
        if (!isNaN(parsed) && parsed > 0) return parsed;
      }
    } catch {}
    return 100;
  });

  const handlePenaltyWeightStepChange = async (val: number) => {
    if (!isAdmin) return;
    const clean = Math.max(1, isNaN(val) ? 100 : val);
    setPenaltyWeightStep(clean);
    try {
      localStorage.setItem('app_returns_penalty_weight_step', String(clean));
      await setDoc(doc(db, 'app_settings', 'returns_config'), { penaltyWeightStep: clean }, { merge: true });
    } catch {}
  };

  // Penalty amount per step in thousands IQD configured by Admin (Default: 10 thousand = 10,000 IQD)
  // تضاف غرامة (Y) آلاف د.ع
  const [penaltyAmountStep, setPenaltyAmountStep] = useState<number>(() => {
    try {
      const saved = localStorage.getItem('app_returns_penalty_amount_step');
      if (saved) {
        const parsed = parseFloat(saved);
        if (!isNaN(parsed) && parsed >= 0) return parsed;
      }
    } catch {}
    return 10;
  });

  const handlePenaltyAmountStepChange = async (val: number) => {
    if (!isAdmin) return;
    const clean = Math.max(0, isNaN(val) ? 0 : val);
    setPenaltyAmountStep(clean);
    try {
      localStorage.setItem('app_returns_penalty_amount_step', String(clean));
      await setDoc(doc(db, 'app_settings', 'returns_config'), { penaltyAmountStep: clean }, { merge: true });
    } catch {}
  };

  // Fixed Daily Targets entered by Admin per delegate (independent from Report 11, stays fixed until changed)
  const [dailyTargets, setDailyTargets] = useState<Record<string, number>>(() => {
    try {
      const saved = localStorage.getItem('app_returns_daily_targets');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed && typeof parsed === 'object') return parsed;
      }
      const oldCustom = localStorage.getItem('app_returns_custom_daily_targets');
      if (oldCustom) {
        const parsedOld = JSON.parse(oldCustom);
        if (parsedOld && typeof parsedOld === 'object') return parsedOld;
      }
    } catch {}
    return {};
  });

  // Modal state for editing a delegate's daily target (Admin Only)
  const [editingDailyTargetDelegate, setEditingDailyTargetDelegate] = useState<{
    delegateName: string;
    dailyTarget: number;
  } | null>(null);

  const handleSaveDailyTarget = async (delegateName: string, dailyVal: number) => {
    if (!isAdmin) return;
    const cleanVal = Math.max(0, Number(dailyVal) || 0);
    const updated = { ...dailyTargets, [delegateName]: cleanVal };
    setDailyTargets(updated);
    try {
      localStorage.setItem('app_returns_daily_targets', JSON.stringify(updated));
      await setDoc(doc(db, 'app_settings', 'returns_config'), { 
        dailyTargets: updated,
        customDailyTargets: updated 
      }, { merge: true });
    } catch (e) {
      console.error('Error saving daily target:', e);
    }
    setEditingDailyTargetDelegate(null);
    addToast({
      title: 'تم حفظ وتثبيت التاركت اليومي',
      message: `تم تثبيت التاركت اليومي للمندوب "${delegateName}" بقيمة (${formatWithCommas(cleanVal)} كغم).`,
      type: 'success',
    });
  };

  const handleResetDelegateDailyTarget = async (delegateName: string) => {
    if (!isAdmin) return;
    const updated = { ...dailyTargets };
    delete updated[delegateName];
    setDailyTargets(updated);
    try {
      localStorage.setItem('app_returns_daily_targets', JSON.stringify(updated));
      await setDoc(doc(db, 'app_settings', 'returns_config'), { 
        dailyTargets: updated,
        customDailyTargets: updated 
      }, { merge: true });
    } catch (e) {
      console.error('Error resetting daily target:', e);
    }
    setEditingDailyTargetDelegate(null);
    addToast({
      title: 'إلغاء التثبيت',
      message: `تمت استعادة التاركت اليومي الافتراضي للمندوب "${delegateName}".`,
      type: 'info',
    });
  };

  const handleResetAllDailyTargets = async () => {
    if (!isAdmin) return;
    const confirm = await showConfirm(
      `هل تريد إعادة ضبط وحذف التاركت اليومي الثابت لجميع المندوبين؟`,
      {
        title: 'إعادة ضبط التاركت اليومي',
        variant: 'warning',
        confirmText: 'نعم، إعادة الضبط',
        cancelText: 'إلغاء',
      }
    );
    if (!confirm) return;
    setDailyTargets({});
    try {
      localStorage.removeItem('app_returns_daily_targets');
      localStorage.removeItem('app_returns_custom_daily_targets');
      await setDoc(doc(db, 'app_settings', 'returns_config'), { 
        dailyTargets: {},
        customDailyTargets: {} 
      }, { merge: true });
    } catch (e) {
      console.error('Error resetting daily targets:', e);
    }
    addToast({
      title: 'تمت الاستعادة',
      message: 'تم تصفير التاركت اليومي الثابت لجميع المندوبين.',
      type: 'success',
    });
  };

  // Realtime Firestore synchronization for returns config (working days, allowed percentage, penalty rules, fixed daily targets)
  useEffect(() => {
    const unsubReturnsConfig = safeOnSnapshot(
      doc(db, 'app_settings', 'returns_config'),
      (docSnap: any) => {
        if (docSnap.exists()) {
          const data = docSnap.data();
          if (data.workingDays !== undefined && Number(data.workingDays) > 0) {
            setWorkingDays(Number(data.workingDays));
            safeSetItem('app_returns_working_days', String(data.workingDays));
          }
          if (data.allowedPercentage !== undefined && Number(data.allowedPercentage) >= 0) {
            setAllowedPercentage(Number(data.allowedPercentage));
            safeSetItem('app_returns_allowed_percentage', String(data.allowedPercentage));
          }
          if (data.penaltyWeightStep !== undefined && Number(data.penaltyWeightStep) > 0) {
            setPenaltyWeightStep(Number(data.penaltyWeightStep));
            safeSetItem('app_returns_penalty_weight_step', String(data.penaltyWeightStep));
          }
          if (data.penaltyAmountStep !== undefined && Number(data.penaltyAmountStep) >= 0) {
            setPenaltyAmountStep(Number(data.penaltyAmountStep));
            safeSetItem('app_returns_penalty_amount_step', String(data.penaltyAmountStep));
          }
          if (data.dailyTargets && typeof data.dailyTargets === 'object') {
            setDailyTargets(data.dailyTargets);
            safeSetItem('app_returns_daily_targets', JSON.stringify(data.dailyTargets));
          } else if (data.customDailyTargets && typeof data.customDailyTargets === 'object') {
            setDailyTargets(data.customDailyTargets);
            safeSetItem('app_returns_daily_targets', JSON.stringify(data.customDailyTargets));
          }
        }
      },
      (err: any) => console.warn('Could not listen to returns_config:', err),
      'ReturnsScreen-config'
    );

    return () => {
      unsubReturnsConfig();
    };
  }, []);

  // Helper to extract a delegate's daily target
  // Independent from Report 11! The Admin enters it and it stays fixed until changed.
  const getDelegateDailyTarget = (delName: string): number => {
    // 1. Highest Priority: Fixed daily target set by Admin
    if (dailyTargets[delName] !== undefined && Number(dailyTargets[delName]) >= 0) {
      return Number(dailyTargets[delName]);
    }

    const norm = normalizeArabic(delName);
    for (const [key, val] of Object.entries(dailyTargets)) {
      if (normalizeArabic(key) === norm && Number(val) >= 0) {
        return Number(val);
      }
    }

    // 2. Fallback: From delegateTargets (sum of categories) if configured
    const foundTargets = (delegateTargets || []).filter(
      (t) => normalizeArabic(t.delegateName) === norm
    );
    if (foundTargets.length > 0) {
      const sum = foundTargets.reduce((s, t) => s + (Number(t.dailyTargetWeightKg) || 0), 0);
      if (sum > 0) return Math.round(sum);
    }

    // 3. Fallback: From delegateAccounts (monthlyTargetKg / 26)
    const acc = (delegateAccounts || []).find((a) => normalizeArabic(a.delegateName) === norm);
    if (acc && acc.monthlyTargetKg > 0) {
      return Math.round((acc.monthlyTargetKg / 26) );
    }
    return 0;
  };

  // Helper to get total monthly target (Daily Target * Working Days)
  const getDelegateMonthlyTarget = (delName: string): number => {
    const daily = getDelegateDailyTarget(delName);
    return Math.round(daily * workingDays);
  };

  // New manual entry state
  const [newEntry, setNewEntry] = useState<{
    delegateName: string;
    shopsCount: number;
    monthlyReturnedWeightKg: number;
  }>({
    delegateName: delegatesList.filter(d => !isExcludedReportDelegate(d))[0] || '',
    shopsCount: 0,
    monthlyReturnedWeightKg: 0,
  });

  const [newShopEntry, setNewShopEntry] = useState<{
    delegateName: string;
    shopName: string;
    returnedWeightKg: number;
  }>({
    delegateName: delegatesList.filter(d => !isExcludedReportDelegate(d))[0] || '',
    shopName: '',
    returnedWeightKg: 0,
  });

  // Realtime Firestore synchronization
  useEffect(() => {
    setIsLoading(true);
    const colRef = collection(db, 'monthly_delegate_returns');
    const unsubscribe = safeOnSnapshot(
      colRef,
      (snapshot: any) => {
        const items: MonthlyDelegateReturn[] = [];
        snapshot.forEach((docSnap: any) => {
          const data = docSnap.data() as MonthlyDelegateReturn;
          items.push({
            ...data,
            id: docSnap.id,
            shopsCount: Number(data.shopsCount) || 0,
            monthlyReturnedWeightKg: Number(data.monthlyReturnedWeightKg) || 0,
          });
        });

        // Sort descending by weight
        items.sort((a, b) => (b.monthlyReturnedWeightKg || 0) - (a.monthlyReturnedWeightKg || 0));

        setReturnsList(items);
        safeSetItem('app_monthly_delegate_returns', JSON.stringify(items));
        setIsLoading(false);
      },
      (error: any) => {
        console.error('Error listening to monthly_delegate_returns:', error);
        setIsLoading(false);
      },
      'ReturnsScreen-returns'
    );

    const unsubShopReturns = safeOnSnapshot(
      collection(db, 'monthly_delegate_shop_returns'),
      (snapshot: any) => {
        const items: MonthlyDelegateShopReturn[] = [];
        snapshot.forEach((docSnap: any) => {
          const data = docSnap.data() as MonthlyDelegateShopReturn;
          items.push({
            ...data,
            id: docSnap.id,
            delegateName: String(data.delegateName || '').trim(),
            shopName: String(data.shopName || '').trim(),
            returnedWeightKg: Number(data.returnedWeightKg) || 0,
          });
        });

        items.sort((a, b) => (b.returnedWeightKg || 0) - (a.returnedWeightKg || 0));
        setShopReturnsList(items);
        safeSetItem('app_monthly_delegate_shop_returns', JSON.stringify(items));
      },
      (error: any) => {
        console.error('Error listening to monthly_delegate_shop_returns:', error);
      },
      'ReturnsScreen-shop-returns'
    );

    return () => {
      unsubscribe();
      unsubShopReturns();
    };
  }, []);

  // Helper to check if a delegate row belongs to the current logged-in delegate
  const isDelegateMatchingCurrentUser = useCallback((delName: string): boolean => {
    if (!currentUser) return false;
    const normRow = normalizeArabic(delName);

    const candidates = [
      loggedInRepName,
      currentUser.name,
      currentUser.delegateName,
      currentUser.username,
    ].filter(Boolean) as string[];

    for (const c of candidates) {
      const normC = normalizeArabic(c);
      if (normRow === normC) return true;

      const cleanRow = normRow.replace(/^(مندوب|المندوب)\s+/, '').trim();
      const cleanC = normC.replace(/^(مندوب|المندوب)\s+/, '').trim();
      if (cleanRow && cleanC) {
        if (cleanRow === cleanC) return true;
        if (cleanRow.length >= 3 && cleanC.length >= 3) {
          if (cleanRow.includes(cleanC) || cleanC.includes(cleanRow)) return true;
        }
      }
    }

    if (currentUser.username) {
      const acc = delegateAccounts.find(
        (a) => a.username?.toLowerCase() === currentUser.username?.toLowerCase()
      );
      if (acc && acc.delegateName) {
        const normAcc = normalizeArabic(acc.delegateName);
        if (normRow === normAcc) return true;
        const cleanRow = normRow.replace(/^(مندوب|المندوب)\s+/, '').trim();
        const cleanAcc = normAcc.replace(/^(مندوب|المندوب)\s+/, '').trim();
        if (cleanRow && cleanAcc && (cleanRow === cleanAcc || cleanRow.includes(cleanAcc) || cleanAcc.includes(cleanRow))) {
          return true;
        }
      }
    }

    if (currentUser.delegateCode) {
      const acc = delegateAccounts.find(
        (a) => a.delegateCode === currentUser.delegateCode
      );
      if (acc && acc.delegateName) {
        const normAcc = normalizeArabic(acc.delegateName);
        if (normRow === normAcc) return true;
      }
    }

    return false;
  }, [currentUser, loggedInRepName, delegateAccounts]);

  // Privacy-scoped per-shop returns list:
  // Merges and deduplicates multiple items for the same shop so each distinct shop appears EXACTLY ONCE
  const sanitizedShopReturnsList = useMemo(() => {
    const weekdaysSet = new Set([
      'الأحد', 'الاحد', 'الإثنين', 'الاثنين', 'الثلاثاء', 'الثلاثا',
      'الأربعاء', 'الاربعاء', 'الخميس', 'الجمعة', 'الجمعه', 'السبت',
      'احد', 'اثنين', 'ثلاثاء', 'اربعاء', 'خميس', 'جمعة', 'سبت',
    ]);

    const filtered = shopReturnsList.filter((item) => {
      if (isHiddenSummaryDelegateName(item.delegateName)) return false;
      if (weekdaysSet.has(normalizeArabic(item.delegateName))) return false;
      const cleanShop = String(item.shopName || '').trim();
      const cleanCode = String(item.customerCode || '').trim();
      // Reject empty or numeric-only shop names (e.g. "3", "15.000000000000009" from summary sheets)
      if (!cleanShop || /^[\d\s.,٠-٩۰-۹٫+-]+$/.test(cleanShop)) return false;
      // Reject rows where a delegate name leaked into customerCode or shopName
      if (cleanCode && (matchFixedDelegate(cleanCode) || normalizeArabic(cleanCode) === normalizeArabic(item.delegateName))) return false;
      if (normalizeArabic(cleanShop) === normalizeArabic(item.delegateName)) return false;
      // Only shops with positive, realistic weight (> 0 and < 100,000 kg) are valid returning shops
      const w = Number(item.returnedWeightKg) || 0;
      if (w <= 0 || w >= 100000) return false;
      return true;
    });

    const dedupMap = new Map<string, MonthlyDelegateShopReturn>();

    filtered.forEach((item) => {
      const canonicalDel = matchFixedDelegate(item.delegateName) || item.delegateName.trim();
      const cleanCode = String(item.customerCode || '').trim().replace(/\.0+$/, '');
      const shopUnique = getShopUniqueKey(item.shopName, cleanCode);
      const compositeKey = `${normalizeArabic(canonicalDel)}__${shopUnique}`;

      const existing = dedupMap.get(compositeKey);
      if (!existing) {
        dedupMap.set(compositeKey, {
          ...item,
          delegateName: canonicalDel,
          customerCode: cleanCode,
          returnedWeightKg: Number((Number(item.returnedWeightKg) || 0).toFixed(2)),
        });
      } else {
        existing.returnedWeightKg = Number(
          (existing.returnedWeightKg + (Number(item.returnedWeightKg) || 0)).toFixed(2)
        );
        const existingIsFallback = existing.shopName.startsWith('كود ');
        const incomingIsFallback = item.shopName.startsWith('كود ');
        if ((existingIsFallback && !incomingIsFallback) || (!incomingIsFallback && item.shopName.length > existing.shopName.length)) {
          existing.shopName = item.shopName;
        }
        if (!existing.customerCode && cleanCode) {
          existing.customerCode = cleanCode;
        }
      }
    });

    let list = Array.from(dedupMap.values());
    list.sort((a, b) => {
      const diff = (Number(b.returnedWeightKg) || 0) - (Number(a.returnedWeightKg) || 0);
      if (diff !== 0) return diff;
      return (a.shopName || '').localeCompare(b.shopName || '', 'ar');
    });

    if (!isAdminOrDataEntry) {
      return list.filter((item) => isDelegateMatchingCurrentUser(item.delegateName));
    }
    return list;
  }, [shopReturnsList, isAdminOrDataEntry, isDelegateMatchingCurrentUser]);

  // Fixed delegates list for the returns summary table:
  // 1. خلدون جمال
  // 2. محمد جاسم
  // 3. ناجي خلف
  // 4. محمود يوسف
  // 5. فيصل فؤاد
  // 6. بكر بدران
  // Each shop is counted as 1 (distinct shops count without duplication), and weight is the total sum for the delegate
  const sanitizedReturnsList = useMemo(() => {
    // 1. Calculate count of distinct shops and sum of weights directly from sanitizedShopReturnsList
    const shopAggByDel = new Map<string, { uniqueShops: Set<string>; weight: number }>();

    sanitizedShopReturnsList.forEach((s) => {
      const canonicalDel = matchFixedDelegate(s.delegateName) || s.delegateName;
      const key = normalizeArabic(canonicalDel);
      const prev = shopAggByDel.get(key) || { uniqueShops: new Set<string>(), weight: 0 };
      const shopKey = getShopUniqueKey(s.shopName, s.customerCode);
      prev.uniqueShops.add(shopKey);
      prev.weight = Number((prev.weight + (Number(s.returnedWeightKg) || 0)).toFixed(2));
      shopAggByDel.set(key, prev);
    });

    const hasValidShopRecords = sanitizedShopReturnsList.length > 0;

    // 2. Map existing summary records from returnsList
    const returnsByDel = new Map<string, MonthlyDelegateReturn>();
    returnsList.forEach((r) => {
      const canonical = matchFixedDelegate(r.delegateName) || r.delegateName;
      returnsByDel.set(normalizeArabic(canonical), r);
    });

    // 3. Construct the 6 fixed delegates in the required order
    const fixedItems: MonthlyDelegateReturn[] = FIXED_RETURNS_DELEGATES.map((delName, idx) => {
      const key = normalizeArabic(delName);
      const shopData = shopAggByDel.get(key);
      const retData = returnsByDel.get(key);

      const rawRetWeight = retData ? (Number(retData.monthlyReturnedWeightKg) || 0) : 0;
      const isRetCorrupt = rawRetWeight >= 1000000;

      // When shop-level details exist, compute strictly from sanitizedShopReturnsList;
      // otherwise only use summary if it is NOT corrupt
      const shopsCount = shopData !== undefined
        ? shopData.uniqueShops.size
        : (hasValidShopRecords || isRetCorrupt ? 0 : (retData ? retData.shopsCount : 0));

      const weight = shopData !== undefined
        ? shopData.weight
        : (hasValidShopRecords || isRetCorrupt ? 0 : rawRetWeight);

      return {
        id: retData?.id || `fixed_del_${idx}`,
        delegateName: delName,
        shopsCount,
        monthlyReturnedWeightKg: Number(weight.toFixed(2)),
        monthString: retData?.monthString || new Date().toISOString().slice(0, 7),
        createdAt: retData?.createdAt || Date.now(),
        updatedAt: retData?.updatedAt || Date.now(),
      };
    });

    // 4. Any other non-fixed delegates present in returnsList (excluding non-delegates like "0", "مسار 1", etc.)
    const otherItems: MonthlyDelegateReturn[] = [];
    returnsList.forEach((r) => {
      const canonical = matchFixedDelegate(r.delegateName);
      const isFixed = FIXED_RETURNS_DELEGATES.some((f) => normalizeArabic(f) === normalizeArabic(canonical));
      if (!isFixed && !isHiddenSummaryDelegateName(r.delegateName)) {
        const key = normalizeArabic(r.delegateName);
        const shopData = shopAggByDel.get(key);
        const rawW = Number(r.monthlyReturnedWeightKg) || 0;
        const isCorrupt = rawW >= 1000000;
        if (isCorrupt && !shopData) return;
        otherItems.push({
          ...r,
          shopsCount: shopData !== undefined ? shopData.uniqueShops.size : (hasValidShopRecords ? 0 : r.shopsCount),
          monthlyReturnedWeightKg: shopData !== undefined ? shopData.weight : (hasValidShopRecords ? 0 : rawW),
        });
      }
    });

    let list = [...fixedItems, ...otherItems];

    if (!isAdminOrDataEntry) {
      const userMatches = list.filter((item) => isDelegateMatchingCurrentUser(item.delegateName));
      if (userMatches.length > 0) {
        list = userMatches;
      } else {
        const myName = loggedInRepName || currentUser?.name || 'حسابك';
        list = [{
          id: `del_self_${Date.now()}`,
          delegateName: myName,
          shopsCount: 0,
          monthlyReturnedWeightKg: 0,
          monthString: new Date().toISOString().slice(0, 7),
          createdAt: Date.now(),
          updatedAt: Date.now(),
        }];
      }
    }

    return list;
  }, [returnsList, sanitizedShopReturnsList, isAdminOrDataEntry, isDelegateMatchingCurrentUser, loggedInRepName, currentUser]);

  // Filtered list based on search term (search only active for Admin / Data Entry)
  const filteredReturns = useMemo(() => {
    if (!isAdminOrDataEntry) return sanitizedReturnsList;
    if (!debouncedSearchTerm.trim()) return sanitizedReturnsList;
    const term = normalizeArabic(debouncedSearchTerm);
    return sanitizedReturnsList.filter((item) => normalizeArabic(item.delegateName).includes(term));
  }, [sanitizedReturnsList, debouncedSearchTerm, isAdminOrDataEntry]);

  const shopReturnDelegates = useMemo(() => {
    const map = new Map<string, string>();
    sanitizedShopReturnsList.forEach((s) => {
      const norm = normalizeArabic(s.delegateName);
      if (norm && !map.has(norm)) map.set(norm, s.delegateName);
    });
    return Array.from(map.values()).sort((a, b) => a.localeCompare(b, 'ar'));
  }, [sanitizedShopReturnsList]);

  const filteredShopReturns = useMemo(() => {
    let list = sanitizedShopReturnsList;

    if (isAdminOrDataEntry) {
      if (selectedShopDelegateFilter !== 'ALL') {
        const normSel = normalizeArabic(selectedShopDelegateFilter);
        list = list.filter((item) => normalizeArabic(item.delegateName) === normSel);
      }

      if (debouncedSearchTerm.trim()) {
        const term = normalizeArabic(debouncedSearchTerm);
        list = list.filter(
          (item) =>
            normalizeArabic(item.shopName).includes(term) ||
            normalizeArabic(item.customerCode || '').includes(term) ||
            normalizeArabic(item.delegateName).includes(term)
        );
      }
    }

    return [...list].sort((a, b) => {
      const diff = (Number(b.returnedWeightKg) || 0) - (Number(a.returnedWeightKg) || 0);
      if (diff !== 0) return shopWeightSortOrder === 'desc' ? diff : -diff;
      return (a.shopName || '').localeCompare(b.shopName || '', 'ar');
    });
  }, [sanitizedShopReturnsList, isAdminOrDataEntry, selectedShopDelegateFilter, debouncedSearchTerm, shopWeightSortOrder]);

  const totalShopReturnsCount = filteredShopReturns.length;
  const totalShopReturnsWeightKg = useMemo(
    () => Number(filteredShopReturns.reduce((sum, r) => sum + (Number(r.returnedWeightKg) || 0), 0).toFixed(2)),
    [filteredShopReturns]
  );

  useEffect(() => {
    setShopReturnsLimit(SHOP_RETURNS_PAGE_SIZE);
  }, [selectedShopDelegateFilter, debouncedSearchTerm, shopWeightSortOrder]);

  const displayedShopReturns = useMemo(
    () => filteredShopReturns.slice(0, shopReturnsLimit),
    [filteredShopReturns, shopReturnsLimit]
  );

  // Aggregated totals for main returns table
  const totalDelegatesCount = sanitizedReturnsList.length;
  const totalShopsCount = useMemo(
    () => sanitizedReturnsList.reduce((sum, r) => sum + (r.shopsCount || 0), 0),
    [sanitizedReturnsList]
  );
  const totalReturnedWeightKg = useMemo(
    () => Number(sanitizedReturnsList.reduce((sum, r) => sum + (r.monthlyReturnedWeightKg || 0), 0).toFixed(2)),
    [sanitizedReturnsList]
  );

  // Table 2: Data for Allowed Returns & Penalties (جدول الراجع المسموح وغراماته)
  const allowedReturnsData = useMemo(() => {
    const stepKg = penaltyWeightStep > 0 ? penaltyWeightStep : 100;
    const finePerStep = penaltyAmountStep >= 0 ? penaltyAmountStep * 1000 : 10000;

    return filteredReturns.map((item) => {
      const delName = item.delegateName;
      const dailyTargetKg = getDelegateDailyTarget(delName);
      const isCustomDaily = dailyTargets[delName] !== undefined && Number(dailyTargets[delName]) >= 0;
      const monthlyTotalTargetKg = getDelegateMonthlyTarget(delName);

      // Rule: Allowed returns = allowedPercentage % of monthly total target
      const allowedReturnKg = Number((monthlyTotalTargetKg * (allowedPercentage / 100)).toFixed(0));
      // Returned weight so far (from table above)
      const actualReturnKg = Number((item.monthlyReturnedWeightKg || 0).toFixed(2));
      // Difference
      const diffKg = Number((actualReturnKg - allowedReturnKg).toFixed(2));

      // Penalty Rule:
      // When excess >= penaltyWeightStep over allowed, add penaltyAmountStep thousands IQD.
      // For every additional penaltyWeightStep kg excess, add another penaltyAmountStep thousands IQD.
      let penaltyAmount = 0;
      let penaltyTiers = 0;
      if (diffKg >= stepKg) {
        penaltyTiers = Math.floor(diffKg / stepKg);
        penaltyAmount = penaltyTiers * finePerStep;
      }

      return {
        id: item.id,
        delegateName: delName,
        dailyTargetKg,
        monthlyTotalTargetKg,
        allowedReturnKg,
        actualReturnKg,
        diffKg,
        penaltyAmount,
        penaltyTiers,
        isCustomDaily,
      };
    });
  }, [filteredReturns, workingDays, allowedPercentage, penaltyWeightStep, penaltyAmountStep, dailyTargets, delegateTargets, delegateAccounts]);

  // Aggregated totals for Table 2 (Allowed Returns & Penalties)
  const totalMonthlyTargetSum = useMemo(
    () => Number(allowedReturnsData.reduce((sum, r) => sum + r.monthlyTotalTargetKg, 0).toFixed(0)),
    [allowedReturnsData]
  );

  const totalAllowedReturnSum = useMemo(
    () => Number(allowedReturnsData.reduce((sum, r) => sum + r.allowedReturnKg, 0).toFixed(0)),
    [allowedReturnsData]
  );

  const totalActualReturnSum = useMemo(
    () => Number(allowedReturnsData.reduce((sum, r) => sum + r.actualReturnKg, 0).toFixed(2)),
    [allowedReturnsData]
  );

  const totalPenaltiesSum = useMemo(
    () => allowedReturnsData.reduce((sum, r) => sum + r.penaltyAmount, 0),
    [allowedReturnsData]
  );

  // Dedicated Excel Upload Handler
  const handleFileUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;

    // Reset input so same file can be uploaded again if needed
    event.target.value = '';

    const confirmUpload = await showConfirm(
      `هل أنت متأكد من استيراد ملف المرتجعات الشهرية؟\n\nتنبيه: سيتم تحديث جدول ملخص المندوبين وجدول تفاصيل المحلات من الملف الجديد.`,
      {
        title: 'تأكيد استيراد ملف المرتجعات الشهرية',
        variant: 'warning',
        confirmText: 'نعم، استيراد واستبدال',
        cancelText: 'إلغاء',
      }
    );

    if (!confirmUpload) return;

    setIsUploading(true);

    try {
      const buffer = await file.arrayBuffer();
      const workbook = XLSX.read(buffer, { type: 'array' });

      if (!workbook.SheetNames || workbook.SheetNames.length === 0) {
        await showAlert('ملف الإكسل فارغ ولا يحتوي على أي أوراق عمل.', 'خطأ في الملف', 'danger');
        setIsUploading(false);
        return;
      }

      const timestampNow = Date.now();
      const currentMonthStr = new Date().toISOString().slice(0, 7);
      const summaryMap = new Map<string, MonthlyDelegateReturn>();
      const shopAggMap = new Map<
        string,
        {
          id: string;
          delegateName: string;
          shopName: string;
          customerCode?: string;
          rawSum: number;
        }
      >();

      interface ParsedSheetCandidate {
        sIdx: number;
        rows2D: any[][];
        headerRowIdx: number;
        colCodeIdx: number;
        colShopIdx: number;
        colShopsCountIdx: number;
        colWeightIdx: number;
        bestWeightPriority: number;
        colDelegateIdx: number;
        productColIndices: Set<number>;
        tier: 'explicit_shop_returns' | 'generic_shop_weight' | 'summary_only' | 'ignore';
      }

      const sheetCandidates: ParsedSheetCandidate[] = [];

      // Pass 1: Inspect and classify every visible sheet before parsing rows
      for (let sIdx = 0; sIdx < workbook.SheetNames.length; sIdx++) {
        // Skip hidden Excel sheets (e.g., pivot/lookup/backup sheets)
        const sheetMeta = workbook.Workbook?.Sheets?.[sIdx];
        if (sheetMeta && sheetMeta.Hidden) continue;

        const sheetName = workbook.SheetNames[sIdx];
        const sheet = workbook.Sheets[sheetName];
        if (!sheet) continue;

        const rows2D = XLSX.utils.sheet_to_json<any[]>(sheet, { header: 1, defval: '' });
        if (!rows2D || rows2D.length === 0) continue;

        // Locate the best actual table header row within first 20 rows (ignoring single-cell banner titles)
        let headerRowIdx = -1;
        let bestHeaderScore = 0;

        for (let r = 0; r < Math.min(rows2D.length, 20); r++) {
          const row = Array.isArray(rows2D[r]) ? rows2D[r] : [];
          let score = 0;
          for (let c = 0; c < row.length; c++) {
            const valNorm = normalizeArabic(row[c]).replace(/\s+/g, '');
            if (!valNorm) continue;
            if (
              valNorm.includes('زبون') ||
              valNorm.includes('محل') ||
              valNorm.includes('عميل') ||
              valNorm.includes('مندوب') ||
              valNorm.includes('وزن') ||
              valNorm.includes('راجع') ||
              valNorm.includes('كود') ||
              valNorm.includes('عددالمحلات') ||
              valNorm === 'weight' ||
              valNorm === 'salesrep'
            ) {
              score++;
            }
          }
          if (score >= 2 && score > bestHeaderScore) {
            bestHeaderScore = score;
            headerRowIdx = r;
          }
        }

        // Detect column indices strictly from headerRowIdx (or row 0 if headerRowIdx === -1)
        let colCodeIdx = -1;
        let colShopIdx = -1;
        let colShopsCountIdx = -1;
        let colWeightIdx = -1;
        let bestWeightPriority = 0;
        let colDelegateIdx = -1;
        const productColIndices = new Set<number>();

        const scanRows = headerRowIdx !== -1 ? [headerRowIdx] : [0];
        for (const r of scanRows) {
          const row = Array.isArray(rows2D[r]) ? rows2D[r] : [];
          for (let c = 0; c < row.length; c++) {
            const valNorm = normalizeArabic(row[c]).replace(/\s+/g, '');
            if (!valNorm) continue;

            if (valNorm.includes('منتج') || valNorm.includes('مادة') || valNorm.includes('صنف')) {
              productColIndices.add(c);
            }

            if (valNorm.includes('عددالمحلات') || valNorm === 'عددالمحل' || valNorm === 'shopscount') {
              if (colShopsCountIdx === -1) colShopsCountIdx = c;
              continue;
            }

            const isCodeHeader =
              valNorm.includes('كود') ||
              valNorm.includes('رمز') ||
              valNorm.includes('رقم') ||
              valNorm.includes('code') ||
              valNorm.includes('id') ||
              valNorm.includes('مستند') ||
              valNorm.includes('فاتورة');

            const isNonWeightAttr =
              valNorm.includes('سبب') ||
              valNorm.includes('ملاحظ') ||
              valNorm.includes('تاريخ') ||
              valNorm.includes('مبلغ') ||
              valNorm.includes('سعر') ||
              valNorm.includes('قيم') ||
              valNorm.includes('قياس') ||
              valNorm.includes('وحد') ||
              valNorm.includes('كمي') ||
              valNorm.includes('نسب') ||
              valNorm.includes('غرام') ||
              valNorm.includes('تاركت') ||
              valNorm.includes('مسموح') ||
              valNorm.includes('مبيع') ||
              valNorm.includes('بيع') ||
              valNorm.includes('منتج') ||
              valNorm.includes('ماده') ||
              valNorm.includes('مادة') ||
              valNorm.includes('صنف');

            if (isCodeHeader && (valNorm.includes('زبون') || valNorm.includes('عميل') || valNorm.includes('محل'))) {
              if (colCodeIdx === -1) colCodeIdx = c;
            } else if (
              !isCodeHeader &&
              ((valNorm.includes('اسم') && (valNorm.includes('زبون') || valNorm.includes('محل') || valNorm.includes('عميل'))) ||
                valNorm === 'اسمالزبون' ||
                valNorm === 'اسمالمحل' ||
                valNorm === 'اسمالعميل' ||
                valNorm === 'الزبون' ||
                valNorm === 'المحل' ||
                valNorm === 'العميل')
            ) {
              if (colShopIdx === -1) colShopIdx = c;
            } else if (!isCodeHeader && !isNonWeightAttr) {
              let priority = 0;
              if (
                valNorm === 'وزنالراجع' ||
                valNorm === 'الوزنالراجع' ||
                valNorm === 'وزنالراجعمنالمحل' ||
                valNorm === 'وزنالراجعللمحل' ||
                valNorm === 'وزنالراجعللمحلات' ||
                valNorm === 'shopweight' ||
                valNorm === 'shopreturnedweight' ||
                (valNorm.includes('وزنالراجع') && !valNorm.includes('شهري'))
              ) {
                priority = 3;
              } else if (
                valNorm === 'الراجع' ||
                valNorm === 'راجع' ||
                (valNorm.includes('وزنالراجع') && valNorm.includes('شهري'))
              ) {
                priority = 2;
              } else if (valNorm === 'الوزن' || valNorm === 'weight' || valNorm === 'kg' || valNorm.includes('وزن') || valNorm.includes('كغم')) {
                priority = 1;
              }
              if (priority > bestWeightPriority) {
                bestWeightPriority = priority;
                colWeightIdx = c;
              }
            }

            if (
              !isCodeHeader &&
              !valNorm.includes('منتج') &&
              !valNorm.includes('مادة') &&
              !valNorm.includes('صنف') &&
              (valNorm.includes('مندوب') || valNorm === 'المندوب' || valNorm === 'اسمالمندوب' || valNorm === 'salesrep')
            ) {
              if (colDelegateIdx === -1) colDelegateIdx = c;
            }
          }
        }

        const hasShopOrCodeCol = colShopIdx !== -1 || colCodeIdx !== -1;
        const isSummaryOnly =
          !hasShopOrCodeCol &&
          (colShopsCountIdx !== -1 || (colDelegateIdx !== -1 && colWeightIdx !== -1));

        let tier: ParsedSheetCandidate['tier'] = 'ignore';
        if (isSummaryOnly) {
          tier = 'summary_only';
        } else if (hasShopOrCodeCol && bestWeightPriority === 3) {
          tier = 'explicit_shop_returns';
        } else if ((hasShopOrCodeCol && colWeightIdx !== -1) || headerRowIdx === -1) {
          tier = 'generic_shop_weight';
        }

        if (tier !== 'ignore') {
          sheetCandidates.push({
            sIdx,
            rows2D,
            headerRowIdx,
            colCodeIdx,
            colShopIdx,
            colShopsCountIdx,
            colWeightIdx,
            bestWeightPriority,
            colDelegateIdx,
            productColIndices,
            tier,
          });
        }
      }

      const explicitShopSheets = sheetCandidates.filter((s) => s.tier === 'explicit_shop_returns');
      const genericShopSheets = sheetCandidates.filter((s) => s.tier === 'generic_shop_weight');
      const summarySheets = sheetCandidates.filter((s) => s.tier === 'summary_only');

      const pickBestShopSheet = (candidates: ParsedSheetCandidate[]): ParsedSheetCandidate[] => {
        if (candidates.length <= 1) return candidates;
        const scored = [...candidates].sort((a, b) => {
          const scoreSheet = (c: ParsedSheetCandidate) =>
            (c.colCodeIdx !== -1 ? 1000 : 0) +
            (c.colShopIdx !== -1 ? 1000 : 0) +
            (c.colDelegateIdx !== -1 ? 1000 : 0) +
            (c.productColIndices.size > 0 ? 500 : 0) +
            c.rows2D.length;
          return scoreSheet(b) - scoreSheet(a);
        });
        return [scored[0]];
      };

      // Only parse the SINGLE best shop-returns sheet so duplicate/backup/pivot tabs NEVER multiply weights by 2x
      const sheetsToProcess =
        explicitShopSheets.length > 0
          ? pickBestShopSheet(explicitShopSheets)
          : genericShopSheets.length > 0
          ? pickBestShopSheet(genericShopSheets)
          : summarySheets;

      // Pass 2: Parse only the selected sheet(s)
      for (const candidate of sheetsToProcess) {
        const {
          sIdx,
          rows2D,
          headerRowIdx,
          colShopsCountIdx,
          productColIndices,
          tier,
        } = candidate;
        let { colCodeIdx, colShopIdx, colWeightIdx, colDelegateIdx } = candidate;
        const explicitWeightHeaderFound = colWeightIdx !== -1;
        const dataStartRow = headerRowIdx !== -1 ? headerRowIdx + 1 : 0;

        if (tier === 'summary_only') {
          for (let i = dataStartRow; i < rows2D.length; i++) {
            const row = Array.isArray(rows2D[i]) ? rows2D[i] : [];
            if (!row.some((cell) => String(cell ?? '').trim() !== '')) continue;
            const rowTextsNoSpace = row.map((c) => normalizeArabic(c).replace(/\s+/g, ''));
            if (rowTextsNoSpace.some((t) => t.startsWith('المجموع') || t === 'الاجمالي' || t === 'total')) continue;

            const delVal = String(row[colDelegateIdx !== -1 ? colDelegateIdx : 0] ?? '').trim();
            const finalDel = matchFixedDelegate(delVal) || delVal;
            if (!finalDel || normalizeArabic(finalDel).includes('مندوب') || isHiddenSummaryDelegateName(finalDel)) continue;
            const sCount = colShopsCountIdx !== -1
              ? Math.max(0, Math.round(parseArabicNumber(String(row[colShopsCountIdx] ?? '0')) || 0))
              : 0;
            const wVal = colWeightIdx !== -1 ? Math.abs(parseArabicNumber(String(row[colWeightIdx] ?? '0')) || 0) : 0;
            if (wVal < 1000000) {
              const delKey = normalizeArabic(finalDel);
              if (!summaryMap.has(delKey)) {
                summaryMap.set(delKey, {
                  id: `mret_${timestampNow}_${sIdx}_${i}`,
                  delegateName: finalDel,
                  shopsCount: sCount,
                  monthlyReturnedWeightKg: Number(wVal.toFixed(2)),
                  monthString: currentMonthStr,
                  createdAt: timestampNow,
                  updatedAt: timestampNow,
                });
              }
            }
          }
          continue;
        }

        // Data-driven column verification for shop-detail sheet (only fallback when headerless)
        const colMaxVals: Record<number, number> = {};
        for (let r = dataStartRow; r < Math.min(rows2D.length, dataStartRow + 30); r++) {
          const row = Array.isArray(rows2D[r]) ? rows2D[r] : [];
          for (let c = 0; c < row.length; c++) {
            const cellStr = String(row[c] ?? '').trim();
            if (/^[\d\s.,٠-٩۰-۹٫-]+$/.test(cellStr)) {
              const num = Math.abs(parseArabicNumber(cellStr) || 0);
              if (!isNaN(num) && num > 0) {
                colMaxVals[c] = Math.max(colMaxVals[c] || 0, num);
              }
            }
            if (matchFixedDelegate(cellStr) && !productColIndices.has(c) && c !== colCodeIdx && c !== colShopIdx) {
              if (colDelegateIdx === -1 || colDelegateIdx === colWeightIdx) {
                colDelegateIdx = c;
              }
            }
          }
        }

        // Reject guessed weight column if it looks like 7-8 digit SAP codes (>= 100,000)
        if (!explicitWeightHeaderFound && colWeightIdx !== -1 && (colMaxVals[colWeightIdx] || 0) >= 100000) {
          colWeightIdx = -1;
        }

        // Only scan for an unnamed numeric weight column if the sheet had no header row at all
        if (colWeightIdx === -1 && headerRowIdx === -1) {
          for (const [colStr, maxV] of Object.entries(colMaxVals)) {
            const c = Number(colStr);
            if (c !== colCodeIdx && c !== colShopIdx && c !== colDelegateIdx && !productColIndices.has(c)) {
              if (maxV > 0 && maxV < 5000) {
                colWeightIdx = c;
                break;
              }
            }
          }
        }

        // Positional fallbacks ONLY when headerRowIdx === -1 (headerless sheets)
        if (headerRowIdx === -1) {
          const maxCols = Math.max(...rows2D.slice(0, 10).map((r) => (Array.isArray(r) ? r.length : 0)), 4);
          if (colCodeIdx === -1) colCodeIdx = 0;
          if (colShopIdx === -1) colShopIdx = 1;
          if (colWeightIdx === -1) colWeightIdx = maxCols >= 6 ? 4 : 2;
          if (colDelegateIdx === -1) colDelegateIdx = maxCols >= 6 ? 5 : 3;
        }

        if (colWeightIdx === -1 || (colShopIdx === -1 && colCodeIdx === -1)) {
          continue;
        }

        const weekdays = ['الأحد', 'الاحد', 'الإثنين', 'الاثنين', 'الثلاثاء', 'الثلاثا', 'الأربعاء', 'الاربعاء', 'الخميس', 'الجمعة', 'الجمعه', 'السبت', 'احد', 'اثنين', 'ثلاثاء', 'اربعاء', 'خميس', 'جمعة', 'سبت'];
        const codeToShopName = new Map<string, string>();

        for (let i = dataStartRow; i < rows2D.length; i++) {
          const row = Array.isArray(rows2D[i]) ? rows2D[i] : [];
          const hasAnyNonEmpty = row.some((cell) => String(cell ?? '').trim() !== '');
          if (!hasAnyNonEmpty) continue;

          // Check for header or total rows (strip spaces so 'كود الزبون' matches 'كودالزبون')
          const rowTextsNoSpace = row.map((c) => normalizeArabic(c).replace(/\s+/g, ''));
          const isHeaderOrTotal = rowTextsNoSpace.some(
            (t) =>
              t.includes('كودالزبون') ||
              t.includes('اسمالزبون') ||
              t.includes('اسمالمحل') ||
              t.includes('وزنالراجع') ||
              t === 'المندوب' ||
              t === 'اسمالمندوب' ||
              t === 'مجموع' ||
              t === 'المجموع' ||
              t === 'المجموعالكلي' ||
              t.startsWith('المجموع') ||
              t.startsWith('مجموعال') ||
              t.endsWith('المجموع') ||
              t === 'الاجمالي' ||
              t === 'اجمالي' ||
              t.startsWith('الاجمالي') ||
              t.startsWith('اجماليال') ||
              t.endsWith('الاجمالي') ||
              t === 'total' ||
              t.startsWith('total') ||
              t.endsWith('total') ||
              t.includes('grandtotal') ||
              t.includes('subtotal')
          );
          if (isHeaderOrTotal) continue;

          let delegateVal = colDelegateIdx !== -1 ? String(row[colDelegateIdx] ?? '').trim() : '';

          // Match delegate strictly
          let finalDelegate = matchFixedDelegate(delegateVal);
          if (!finalDelegate && !delegateVal) {
            for (let c = 0; c < row.length; c++) {
              if (c === colCodeIdx || c === colShopIdx || c === colWeightIdx || productColIndices.has(c)) continue;
              const cellStr = String(row[c] ?? '').trim();
              const matched = matchFixedDelegate(cellStr);
              if (matched) {
                finalDelegate = matched;
                break;
              }
            }
          }
          if (!finalDelegate && delegateVal && !weekdays.includes(normalizeArabic(delegateVal))) {
            finalDelegate = delegateVal;
          }

          if (!finalDelegate || weekdays.includes(normalizeArabic(finalDelegate)) || isHiddenSummaryDelegateName(finalDelegate)) {
            continue;
          }

          const rawCodeRaw = colCodeIdx !== -1 ? String(row[colCodeIdx] ?? '').trim().replace(/\.0+$/, '') : '';
          const normCodeKey = normalizeArabic(rawCodeRaw).replace(/\s+/g, '');
          const isCodeActuallyDelegate = Boolean(
            rawCodeRaw && (matchFixedDelegate(rawCodeRaw) || normCodeKey === normalizeArabic(finalDelegate).replace(/\s+/g, ''))
          );
          const rawCode = isCodeActuallyDelegate ? '' : rawCodeRaw;
          const hasValidCode = Boolean(normCodeKey && !isCodeActuallyDelegate && normCodeKey !== '0' && normCodeKey !== '-' && !/^0+$/.test(normCodeKey));

          const rawShopCell = colShopIdx !== -1 ? String(row[colShopIdx] ?? '').trim() : '';
          const isNumericOnlyShop = /^[\d\s.,٠-٩۰-۹٫+-]+$/.test(rawShopCell);
          const isShopActuallyDelegate = Boolean(
            rawShopCell && normalizeArabic(rawShopCell) === normalizeArabic(finalDelegate)
          );
          const isValidShopText = Boolean(rawShopCell && !isNumericOnlyShop && !isShopActuallyDelegate);

          if (hasValidCode && isValidShopText) {
            const prevName = codeToShopName.get(normCodeKey);
            if (!prevName || rawShopCell.length > prevName.length) {
              codeToShopName.set(normCodeKey, rawShopCell);
            }
          }

          const rawShop = isValidShopText
            ? rawShopCell
            : hasValidCode
            ? codeToShopName.get(normCodeKey) || `كود ${rawCode}`
            : '';

          if (!rawShop) continue;

          // Skip subtotal rows that don't have a valid customer code
          if (!hasValidCode && rowTextsNoSpace.some((t) => t === 'مجموع' || t.startsWith('مجموع') || t === 'اجمالي' || t.startsWith('اجمالي'))) {
            continue;
          }

          let rawWeight = Math.abs(parseArabicNumber(String(row[colWeightIdx] ?? '0')) || 0);

          // Safety Guard: Weight of a single return row must be > 0 and realistic (< 100,000 kg).
          // Numbers >= 100,000 are codes, never weights! Zero-weight rows are NOT returns!
          if (rawWeight >= 100000) {
            if (!explicitWeightHeaderFound) {
              let foundRealWeight = false;
              for (let c = 0; c < row.length; c++) {
                if (c === colCodeIdx || c === colShopIdx || c === colDelegateIdx || productColIndices.has(c)) continue;
                const cellStr = String(row[c] ?? '').trim();
                if (!/^[\d\s.,٠-٩۰-۹٫-]+$/.test(cellStr)) continue;
                const cand = Math.abs(parseArabicNumber(cellStr) || 0);
                if (cand > 0 && cand < 5000) {
                  rawWeight = cand;
                  foundRealWeight = true;
                  break;
                }
              }
              if (!foundRealWeight) {
                rawWeight = 0;
              }
            } else {
              rawWeight = 0;
            }
          }

          // Ignore zero-weight rows so customers without returns are NOT added to shopsCount
          if (rawWeight <= 0) continue;

          if (rawShop && finalDelegate && rawWeight > 0) {
            const cleanShop = rawShop.trim();
            const shopUnique = getShopUniqueKey(cleanShop, rawCode);
            const shopKey = `${normalizeArabic(finalDelegate)}__${shopUnique}`;

            const existingShop = shopAggMap.get(shopKey);
            if (!existingShop) {
              shopAggMap.set(shopKey, {
                id: `mshop_${timestampNow}_${sIdx}_${i}_${Math.random().toString(36).substring(2, 7)}`,
                delegateName: finalDelegate,
                shopName: cleanShop,
                customerCode: hasValidCode ? rawCode : '',
                rawSum: rawWeight,
              });
            } else {
              existingShop.rawSum += rawWeight;
              const existingIsFallback = existingShop.shopName.startsWith('كود ');
              const incomingIsFallback = cleanShop.startsWith('كود ');
              if ((existingIsFallback && !incomingIsFallback) || (!incomingIsFallback && cleanShop.length > existingShop.shopName.length)) {
                existingShop.shopName = cleanShop;
              }
              if (!existingShop.customerCode && hasValidCode) {
                existingShop.customerCode = rawCode;
              }
            }
          }
        }
      }

      const parsedShopItems: MonthlyDelegateShopReturn[] = Array.from(shopAggMap.values())
        .filter((entry) => entry.rawSum > 0)
        .map((entry) => ({
          id: entry.id,
          delegateName: entry.delegateName,
          shopName: entry.shopName,
          customerCode: entry.customerCode || '',
          returnedWeightKg: Number(Math.abs(entry.rawSum).toFixed(2)),
          monthString: currentMonthStr,
          createdAt: timestampNow,
          updatedAt: timestampNow,
        }));

      // Pre-initialize summaryMap with the 6 fixed delegates (preserve summary-only sheet values if no shop details exist)
      FIXED_RETURNS_DELEGATES.forEach((delName, idx) => {
        const key = normalizeArabic(delName);
        if (!summaryMap.has(key)) {
          summaryMap.set(key, {
            id: `mret_${timestampNow}_fixed_${idx}`,
            delegateName: delName,
            shopsCount: 0,
            monthlyReturnedWeightKg: 0,
            monthString: currentMonthStr,
            createdAt: timestampNow,
            updatedAt: timestampNow,
          });
        }
      });

      // Group aggregated shops by delegate: calculate unique shops count and sum of all return weights
      if (parsedShopItems.length > 0) {
        const groupedByDelegate = new Map<string, { delegateName: string; shops: Set<string>; totalWeight: number }>();
        parsedShopItems.forEach((shop) => {
          const cleanDel = matchFixedDelegate(shop.delegateName) || shop.delegateName.trim();
          if (!cleanDel) return;
          const key = normalizeArabic(cleanDel);
          const shopIdentifier = getShopUniqueKey(shop.shopName, shop.customerCode);
          const prev = groupedByDelegate.get(key);
          if (prev) {
            prev.shops.add(shopIdentifier);
            prev.totalWeight += shop.returnedWeightKg;
          } else {
            groupedByDelegate.set(key, {
              delegateName: cleanDel,
              shops: new Set([shopIdentifier]),
              totalWeight: shop.returnedWeightKg,
            });
          }
        });

        groupedByDelegate.forEach((agg, key) => {
          const existing = summaryMap.get(key);
          summaryMap.set(key, {
            id: existing?.id || `mret_${timestampNow}_${Math.random().toString(36).substring(2, 7)}`,
            delegateName: agg.delegateName,
            shopsCount: agg.shops.size, // Count of unique shops for this delegate
            monthlyReturnedWeightKg: Number(agg.totalWeight.toFixed(2)), // Sum of all returns for this delegate
            monthString: currentMonthStr,
            createdAt: timestampNow,
            updatedAt: timestampNow,
          });
        });
      }

      // Order parsedItems: Fixed 6 delegates first in user order, then any other delegates
      const parsedItems: MonthlyDelegateReturn[] = [];
      FIXED_RETURNS_DELEGATES.forEach((delName) => {
        const item = summaryMap.get(normalizeArabic(delName));
        if (item) {
          parsedItems.push(item);
        }
      });
      summaryMap.forEach((item, key) => {
        const isFixed = FIXED_RETURNS_DELEGATES.some((f) => normalizeArabic(f) === key);
        if (!isFixed && !isHiddenSummaryDelegateName(item.delegateName)) {
          parsedItems.push(item);
        }
      });

      if (parsedItems.length === 0 && parsedShopItems.length === 0) {
        await showAlert(
          'لم يتم العثور على أي صفوف صالحة. تأكد أن الملف يحتوي على أعمدة: اسم المندوب، عدد المحلات، الوزن الراجع الشهري، مع أعمدة المحلات (اسم المحل، وزن الراجع من المحل) في نفس الملف.',
          'تنبيه الملف',
          'danger'
        );
        setIsUploading(false);
        return;
      }

      // Step 1: Replace summary records in Firestore
      if (parsedItems.length > 0) {
        const oldDocsSnap = await getDocs(collection(db, 'monthly_delegate_returns'));
        const oldDocIds = oldDocsSnap.docs.map((d) => d.id);
        for (let i = 0; i < oldDocIds.length; i += 400) {
          const batch = writeBatch(db);
          const chunk = oldDocIds.slice(i, i + 400);
          chunk.forEach((docId) => batch.delete(doc(db, 'monthly_delegate_returns', docId)));
          await batch.commit();
        }

        for (let i = 0; i < parsedItems.length; i += 400) {
          const batch = writeBatch(db);
          const chunk = parsedItems.slice(i, i + 400);
          chunk.forEach((item) => batch.set(doc(db, 'monthly_delegate_returns', item.id), item));
          await batch.commit();
        }

        parsedItems.sort((a, b) => b.monthlyReturnedWeightKg - a.monthlyReturnedWeightKg);
        setReturnsList(parsedItems);
        safeSetItem('app_monthly_delegate_returns', JSON.stringify(parsedItems));
      }

      // Step 2: Always clear old shop-level return records and write new ones from the imported workbook
      const oldShopSnap = await getDocs(collection(db, 'monthly_delegate_shop_returns'));
      const oldShopIds = oldShopSnap.docs.map((d) => d.id);
      for (let i = 0; i < oldShopIds.length; i += 400) {
        const batch = writeBatch(db);
        const chunk = oldShopIds.slice(i, i + 400);
        chunk.forEach((docId) => batch.delete(doc(db, 'monthly_delegate_shop_returns', docId)));
        await batch.commit();
      }

      if (parsedShopItems.length > 0) {
        for (let i = 0; i < parsedShopItems.length; i += 400) {
          const batch = writeBatch(db);
          const chunk = parsedShopItems.slice(i, i + 400);
          chunk.forEach((item) => batch.set(doc(db, 'monthly_delegate_shop_returns', item.id), item));
          await batch.commit();
        }

        parsedShopItems.sort((a, b) => b.returnedWeightKg - a.returnedWeightKg);
        setShopReturnsList(parsedShopItems);
        safeSetItem('app_monthly_delegate_shop_returns', JSON.stringify(parsedShopItems));
      } else {
        setShopReturnsList([]);
        localStorage.removeItem('app_monthly_delegate_shop_returns');
      }

      addToast({
        title: 'تم استيراد الملف بنجاح',
        message:
          parsedShopItems.length > 0
            ? `تم تحميل بيانات ${parsedItems.length} مندوب و ${parsedShopItems.length} محل بنجاح.`
            : `تم تحميل بيانات ${parsedItems.length} مندوب بنجاح.`,
        type: 'success',
      });
    } catch (err: any) {
      console.error('Error importing returns Excel:', err);
      await showAlert(`فشل تحميل الملف: ${err.message || 'حدث خطأ غير معروف'}`, 'خطأ', 'danger');
    } finally {
      setIsUploading(false);
    }
  };

  // Direct Image Download to Laptop / Computer
  const handleDownloadReportAsImage = async () => {
    const el = reportCaptureRef.current;
    if (!el) {
      showAlert('تعذر العثور على عنصر التقرير لتحويله إلى صورة.', 'خطأ', 'danger');
      return;
    }

    try {
      setIsDownloadingImage(true);

      await document.fonts.ready;
      await new Promise((resolve) => setTimeout(resolve, 250));

      const canvas = await html2canvas(el, {
        backgroundColor: '#ffffff',
        scale: 2.5, // Crisp high-DPI output for laptops
        useCORS: true,
        allowTaint: true,
        logging: false,
        onclone: (clonedDoc) => {
          sanitizeModernColors(clonedDoc, '#ffffff');

          const card = clonedDoc.getElementById('monthly-returns-report-card');
          if (card) {
            // Inject styles ensuring 100% pure black text across the entire exported report image
            const styleTag = clonedDoc.createElement('style');
            styleTag.textContent = `
              #monthly-returns-report-card,
              #monthly-returns-report-card * {
                color: #000000 !important;
                -webkit-text-fill-color: #000000 !important;
              }
              #monthly-returns-report-card {
                background-color: #ffffff !important;
                border: 2px solid #000000 !important;
                box-shadow: none !important;
              }
              #monthly-returns-report-card .border-b,
              #monthly-returns-report-card .border-t {
                border-color: #000000 !important;
              }
              #monthly-returns-report-card table {
                background-color: #ffffff !important;
                border-color: #000000 !important;
                border: 1.5px solid #000000 !important;
              }
              #monthly-returns-report-card thead th {
                background-color: #f1f5f9 !important;
                color: #000000 !important;
                font-weight: 900 !important;
                border-bottom: 2px solid #000000 !important;
              }
              #monthly-returns-report-card tbody tr {
                background-color: #ffffff !important;
                border-bottom: 1px solid #cbd5e1 !important;
              }
              #monthly-returns-report-card tbody tr:nth-child(even) {
                background-color: #f8fafc !important;
              }
              #monthly-returns-report-card tbody td {
                color: #000000 !important;
              }
              #monthly-returns-report-card tfoot tr,
              #monthly-returns-report-card tfoot td {
                background-color: #f1f5f9 !important;
                color: #000000 !important;
                font-weight: 900 !important;
                border-top: 2px solid #000000 !important;
              }
              #monthly-returns-report-card .report-actions-col {
                display: none !important;
              }
              #monthly-returns-report-card svg {
                stroke: #000000 !important;
                color: #000000 !important;
              }
            `;
            clonedDoc.head.appendChild(styleTag);

            // Traverse and directly set style.color on all elements
            const allElements = card.querySelectorAll('*');
            allElements.forEach((element) => {
              const htmlEl = element as HTMLElement;
              htmlEl.style.setProperty('color', '#000000', 'important');
              if (
                htmlEl.tagName === 'TH' ||
                htmlEl.tagName === 'TD' ||
                htmlEl.tagName === 'SPAN' ||
                htmlEl.tagName === 'H2' ||
                htmlEl.tagName === 'P' ||
                htmlEl.tagName === 'DIV'
              ) {
                htmlEl.style.setProperty('color', '#000000', 'important');
              }
            });
          }
        },
      });

      const dataUrl = canvas.toDataURL('image/png', 1.0);
      const dateStr = new Date().toLocaleDateString('en-GB').replace(/\//g, '-');
      const fileName = `تقرير_المرتجعات_الشهرية_للمندوبين_${dateStr}.png`;

      // Trigger direct download to user's computer
      const link = document.createElement('a');
      link.download = fileName;
      link.href = dataUrl;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);

      addToast({
        title: 'تم تحميل التقرير',
        message: 'تم تحميل تقرير المرتجعات كصورة عالية الدقة إلى جهازك بنجاح ✅',
        type: 'success',
      });
    } catch (err: any) {
      console.error('Error generating image:', err);
      showAlert('حدث خطأ أثناء إنشاء وتحميل صورة التقرير.', 'خطأ', 'danger');
    } finally {
      setIsDownloadingImage(false);
    }
  };

  // Export Tables to Excel
  const handleExportToExcel = () => {
    if (sanitizedReturnsList.length === 0 && sanitizedShopReturnsList.length === 0) {
      showAlert('لا توجد بيانات في جدول المرتجعات لتصديرها.', 'تنبيه', 'warning');
      return;
    }

    try {
      const wb = XLSX.utils.book_new();

      // Sheet 1: ملخص المرتجعات الشهري + فقرة تفاصيل المحلات في نفس الورقة (بدون إنشاء ورقة منفصلة)
      const sheetRows: any[][] = [];

      if (sanitizedReturnsList.length > 0) {
        sheetRows.push(['ت', 'اسم المندوب', 'عدد المحلات خلال الشهر', 'الوزن الراجع للشهري (كغم)']);
        sanitizedReturnsList.forEach((r, idx) => {
          sheetRows.push([idx + 1, r.delegateName, r.shopsCount, r.monthlyReturnedWeightKg]);
        });
        sheetRows.push([
          'المجموع',
          `${sanitizedReturnsList.length} مندوب`,
          totalShopsCount,
          totalReturnedWeightKg,
        ]);
      }

      if (sanitizedShopReturnsList.length > 0) {
        if (sheetRows.length > 0) {
          sheetRows.push([]);
        }
        const sortedShopExportRows = [...sanitizedShopReturnsList].sort((a, b) => {
          const diff = (Number(b.returnedWeightKg) || 0) - (Number(a.returnedWeightKg) || 0);
          if (diff !== 0) return diff;
          return (a.shopName || '').localeCompare(b.shopName || '', 'ar');
        });
        sheetRows.push(['جدول تفاصيل الراجع حسب المحلات']);
        sheetRows.push(['ت', 'كود المحل', 'اسم المحل', 'اسم المندوب', 'وزن الراجع من المحل (كغم)']);
        sortedShopExportRows.forEach((s, idx) => {
          sheetRows.push([idx + 1, s.customerCode || '', s.shopName, s.delegateName, s.returnedWeightKg]);
        });
        const shopsWeightSum = sortedShopExportRows.reduce(
          (sum, s) => sum + (Number(s.returnedWeightKg) || 0),
          0
        );
        sheetRows.push([
          'المجموع',
          '',
          `${sortedShopExportRows.length} محل`,
          '',
          Number(shopsWeightSum.toFixed(2)),
        ]);
      }

      if (sheetRows.length > 0) {
        const ws1 = XLSX.utils.aoa_to_sheet(sheetRows);
        XLSX.utils.book_append_sheet(wb, ws1, 'المرتجعات الشهرية');
      }

      // Sheet 3: الراجع المسموح وغراماته (للأدمن فقط)
      if (isStrictAdmin && allowedReturnsData.length > 0) {
        const exportAllowedData = allowedReturnsData.map((row, idx) => ({
          'ت': idx + 1,
          'اسم المندوب': row.delegateName,
          'التاركت اليومي (كغم)': row.dailyTargetKg,
          'أيام العمل بالشهر': workingDays,
          'التاركت الكلي الشهري (كغم)': row.monthlyTotalTargetKg,
          [`الوزن الراجع المسموح (${allowedPercentage}%) (كغم)`]: row.allowedReturnKg,
          'الوزن الراجع لحد الآن (كغم)': row.actualReturnKg,
          'الفرق عن المسموح (كغم)': row.diffKg,
          [`الغرامة المفروضة (د.ع) (لكل ${penaltyWeightStep} كغم زيادة = +${penaltyAmountStep} آلاف)`]: row.penaltyAmount,
        }));

        exportAllowedData.push({
          'ت': 'المجموع',
          'اسم المندوب': `${allowedReturnsData.length} مندوب`,
          'التاركت اليومي (كغم)': '',
          'أيام العمل بالشهر': workingDays,
          'التاركت الكلي الشهري (كغم)': totalMonthlyTargetSum,
          [`الوزن الراجع المسموح (${allowedPercentage}%) (كغم)`]: totalAllowedReturnSum,
          'الوزن الراجع لحد الآن (كغم)': totalActualReturnSum,
          'الفرق عن المسموح (كغم)': '',
          [`الغرامة المفروضة (د.ع) (لكل ${penaltyWeightStep} كغم زيادة = +${penaltyAmountStep} آلاف)`]: totalPenaltiesSum,
        } as any);

        const ws2 = XLSX.utils.json_to_sheet(exportAllowedData);
        XLSX.utils.book_append_sheet(wb, ws2, 'الراجع المسموح وغراماته');
      }

      const dateStr = new Date().toISOString().split('T')[0];
      const fileName = isAdmin
        ? `تقرير_المرتجعات_والمحلات_والغرامات_${dateStr}.xlsx`
        : `تقرير_المرتجعات_الشهرية_${dateStr}.xlsx`;
      XLSX.writeFile(wb, fileName);

      addToast({
        title: 'تم التصدير',
        message: isAdmin
          ? 'تم تنزيل ملف الإكسل (ملخص المرتجعات + تفاصيل المحلات + الراجع المسموح وغراماته) بنجاح.'
          : 'تم تنزيل ملف الإكسل (ملخص المرتجعات + تفاصيل محلاتك) بنجاح.',
        type: 'success',
      });
    } catch (err) {
      console.error(err);
      showAlert('حدث خطأ أثناء تصدير ملف الإكسل.', 'خطأ', 'danger');
    }
  };

  // Download Sample Excel Template (Matches user 4-column returns report)
  const handleDownloadTemplate = () => {
    const templateData = [
      {
        'كود الزبون': 30038870,
        'اسم الزبون': '7704893043- اسواق ابو عبدالله',
        'وزن الراجع': 5.7,
        'المندوب': 'بكر بدران',
      },
      {
        'كود الزبون': 30038870,
        'اسم الزبون': '7704893043- اسواق ابو عبدالله',
        'وزن الراجع': 2.16,
        'المندوب': 'بكر بدران',
      },
      {
        'كود الزبون': 30038895,
        'اسم الزبون': '7724882034- اسواق ما شاء الله',
        'وزن الراجع': 3.6,
        'المندوب': 'ناجي خلف',
      },
      {
        'كود الزبون': 30038901,
        'اسم الزبون': '7701991154- مول ماركت التفاحة',
        'وزن الراجع': 9.6,
        'المندوب': 'خلدون جمال',
      },
      {
        'كود الزبون': 30038903,
        'اسم الزبون': '7749987203- اسواق العهد الجديد',
        'وزن الراجع': 9,
        'المندوب': 'محمد جاسم',
      },
      {
        'كود الزبون': 30039023,
        'اسم الزبون': '7712193974- اسواق الخالد',
        'وزن الراجع': 18,
        'المندوب': 'فيصل فؤاد',
      },
      {
        'كود الزبون': 30039088,
        'اسم الزبون': '7718902341- اسواق الفرح',
        'وزن الراجع': 12.5,
        'المندوب': 'محمود يوسف',
      },
    ];

    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.json_to_sheet(templateData);
    XLSX.utils.book_append_sheet(wb, ws, 'نموذج_المرتجعات');
    XLSX.writeFile(wb, 'نموذج_استيراد_المرتجعات_الشهرية.xlsx');
  };

  // Clear All Data
  const handleClearAll = async () => {
    if (returnsList.length === 0 && shopReturnsList.length === 0) return;
    const confirmed = await showConfirm(
      `هل أنت متأكد من مسح جميع بيانات جدول المرتجعات (${returnsList.length} مندوب و ${shopReturnsList.length} محل)؟`,
      { title: 'تأكيد المسح', variant: 'danger', confirmText: 'نعم، مسح الكل', cancelText: 'إلغاء' }
    );
    if (!confirmed) return;

    try {
      const snap = await getDocs(collection(db, 'monthly_delegate_returns'));
      const docIds = snap.docs.map((d) => d.id);
      for (let i = 0; i < docIds.length; i += 400) {
        const batch = writeBatch(db);
        const chunk = docIds.slice(i, i + 400);
        chunk.forEach((id) => batch.delete(doc(db, 'monthly_delegate_returns', id)));
        await batch.commit();
      }

      const shopSnap = await getDocs(collection(db, 'monthly_delegate_shop_returns'));
      const shopIds = shopSnap.docs.map((d) => d.id);
      for (let i = 0; i < shopIds.length; i += 400) {
        const batch = writeBatch(db);
        const chunk = shopIds.slice(i, i + 400);
        chunk.forEach((id) => batch.delete(doc(db, 'monthly_delegate_shop_returns', id)));
        await batch.commit();
      }

      setReturnsList([]);
      setShopReturnsList([]);
      localStorage.removeItem('app_monthly_delegate_returns');
      localStorage.removeItem('app_monthly_delegate_shop_returns');
      addToast({
        title: 'تم المسح',
        message: 'تم تصفير جدول المرتجعات الشهرية وجدول تفاصيل المحلات بنجاح.',
        type: 'info',
      });
    } catch (err: any) {
      console.error(err);
      showAlert(`فشل المسح: ${err.message}`, 'خطأ', 'danger');
    }
  };

  // Check if database contains legacy corrupt data (e.g. weights >= 100,000 from summing codes or summary rows parsed as shops)
  const hasCorruptLegacyData = useMemo(() => {
    return (
      shopReturnsList.some(
        (item) =>
          Number(item.returnedWeightKg) >= 100000 ||
          /^[\d\s.,٠-٩۰-۹٫+-]+$/.test(String(item.shopName || '').trim()) ||
          Boolean(item.customerCode && matchFixedDelegate(String(item.customerCode)))
      ) ||
      returnsList.some((item) => Number(item.monthlyReturnedWeightKg) >= 1000000)
    );
  }, [shopReturnsList, returnsList]);

  // Clean all corrupted legacy documents from Firestore and local state so a clean Excel upload can restore true data
  const handleCleanCorruptData = async () => {
    const confirmed = await showConfirm(
      'سيتم مسح وتصفير السجلات القديمة المشوهة بالكامل حتى تتمكن من رفع ملف الإكسل الصحيح واحتساب كل مندوب ومحلاته بدقة. هل تريد المتابعة؟',
      {
        title: 'تنظيف السجلات المشوهة',
        variant: 'warning',
        confirmText: 'نعم، تنظيف وتصفير الآن',
        cancelText: 'إلغاء',
      }
    );
    if (!confirmed) return;

    try {
      setIsLoading(true);
      const shopSnap = await getDocs(collection(db, 'monthly_delegate_shop_returns'));
      const toDeleteShopIds = shopSnap.docs.map((d) => d.id);

      for (let i = 0; i < toDeleteShopIds.length; i += 400) {
        const batch = writeBatch(db);
        const chunk = toDeleteShopIds.slice(i, i + 400);
        chunk.forEach((id) => batch.delete(doc(db, 'monthly_delegate_shop_returns', id)));
        await batch.commit();
      }

      const retSnap = await getDocs(collection(db, 'monthly_delegate_returns'));
      const toDeleteRetIds = retSnap.docs.map((d) => d.id);

      for (let i = 0; i < toDeleteRetIds.length; i += 400) {
        const batch = writeBatch(db);
        const chunk = toDeleteRetIds.slice(i, i + 400);
        chunk.forEach((id) => batch.delete(doc(db, 'monthly_delegate_returns', id)));
        await batch.commit();
      }

      setShopReturnsList([]);
      setReturnsList([]);
      localStorage.removeItem('app_monthly_delegate_shop_returns');
      localStorage.removeItem('app_monthly_delegate_returns');

      addToast({
        title: 'تم تنظيف وتصفير السجلات القديمة',
        message: 'تم مسح السجلات القديمة المشوهة بالكامل. ارفع ملف الإكسل الآن ليتم عرض الأرقام الحقيقية لكل مندوب.',
        type: 'success',
      });
    } catch (err: any) {
      console.error('Error cleaning corrupt data:', err);
      showAlert(`فشل تنظيف السجلات: ${err.message}`, 'خطأ', 'danger');
    } finally {
      setIsLoading(false);
    }
  };

  // (Edit and Delete single row functions removed as per requirement)

  // Add Manual Row
  const handleAddManualRow = async () => {
    if (!newEntry.delegateName.trim()) {
      showAlert('يرجى تحديد أو كتابة اسم المندوب.', 'بيانات ناقصة', 'warning');
      return;
    }

    try {
      const newItem: MonthlyDelegateReturn = {
        id: `mret_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
        delegateName: newEntry.delegateName.trim(),
        shopsCount: Math.max(0, parseInt(String(newEntry.shopsCount), 10) || 0),
        monthlyReturnedWeightKg: Number((parseFloat(String(newEntry.monthlyReturnedWeightKg)) || 0).toFixed(2)),
        monthString: new Date().toISOString().slice(0, 7),
        createdAt: Date.now(),
        updatedAt: Date.now(),
      };

      await setDoc(doc(db, 'monthly_delegate_returns', newItem.id), newItem);
      setReturnsList((prev) => [newItem, ...prev]);
      setShowAddModal(false);
      setNewEntry({
        delegateName: delegatesList[0] || '',
        shopsCount: 0,
        monthlyReturnedWeightKg: 0,
      });

      addToast({
        title: 'تمت الإضافة',
        message: `تمت إضافة سجل ${newItem.delegateName} بنجاح.`,
        type: 'success',
      });
    } catch (err) {
      console.error(err);
      showAlert('فشل في إضافة السجل', 'خطأ', 'danger');
    }
  };

  // Add Manual Shop Return Row
  const handleAddManualShopRow = async () => {
    if (!newShopEntry.delegateName.trim() || !newShopEntry.shopName.trim()) {
      showAlert('يرجى تحديد اسم المندوب وكتابة اسم المحل.', 'بيانات ناقصة', 'warning');
      return;
    }

    try {
      const newShop: MonthlyDelegateShopReturn = {
        id: `mshop_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
        delegateName: newShopEntry.delegateName.trim(),
        shopName: newShopEntry.shopName.trim(),
        returnedWeightKg: Math.max(0, Number((parseFloat(String(newShopEntry.returnedWeightKg)) || 0).toFixed(2))),
        monthString: new Date().toISOString().slice(0, 7),
        createdAt: Date.now(),
        updatedAt: Date.now(),
      };

      await setDoc(doc(db, 'monthly_delegate_shop_returns', newShop.id), newShop);
      setShopReturnsList((prev) => {
        const next = [newShop, ...prev].sort((a, b) => (b.returnedWeightKg || 0) - (a.returnedWeightKg || 0));
        safeSetItem('app_monthly_delegate_shop_returns', JSON.stringify(next));
        return next;
      });
      setShowAddShopModal(false);
      setNewShopEntry({
        delegateName: delegatesList.filter(d => !isExcludedReportDelegate(d))[0] || '',
        shopName: '',
        returnedWeightKg: 0,
      });

      addToast({
        title: 'تمت الإضافة',
        message: `تمت إضافة مرتجع محل "${newShop.shopName}" بنجاح.`,
        type: 'success',
      });
    } catch (err) {
      console.error(err);
      showAlert('فشل في إضافة سجل المحل', 'خطأ', 'danger');
    }
  };

  const handleDeleteShopReturn = async (item: MonthlyDelegateShopReturn) => {
    if (!isAdmin || isRafatJamal) return;
    const confirmed = await showConfirm(
      `هل تريد حذف سجل الراجع لمحل "${item.shopName}" (${item.delegateName})؟`,
      { title: 'حذف سجل محل', variant: 'danger', confirmText: 'حذف', cancelText: 'إلغاء' }
    );
    if (!confirmed) return;

    try {
      await deleteDoc(doc(db, 'monthly_delegate_shop_returns', item.id));
      setShopReturnsList((prev) => {
        const next = prev.filter((s) => s.id !== item.id);
        safeSetItem('app_monthly_delegate_shop_returns', JSON.stringify(next));
        return next;
      });
      addToast({
        title: 'تم الحذف',
        message: `تم حذف سجل "${item.shopName}".`,
        type: 'info',
      });
    } catch (err) {
      console.error(err);
      showAlert('تعذر حذف السجل.', 'خطأ', 'danger');
    }
  };

  return (
    <div className="max-w-5xl mx-auto px-3 sm:px-4 py-3 space-y-3 dir-rtl text-right">
      {/* Hidden File Input for Excel Import */}
      <input
        type="file"
        ref={fileInputRef}
        onChange={handleFileUpload}
        accept=".xlsx, .xls, application/vnd.openxmlformats-officedocument.spreadsheetml.sheet, application/vnd.ms-excel"
        className="hidden"
      />

      {/* Screen Header */}
      <div className={`p-3 sm:p-4 rounded-xl border shadow-sm transition-all ${
        isDarkMode ? 'bg-slate-900 border-slate-800 text-white' : 'bg-white border-slate-200 text-slate-900'
      }`}>
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-xl bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 flex items-center justify-center font-black shrink-0 shadow-inner">
              <RotateCcw className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-base sm:text-xl font-black flex items-center gap-2">
                <span>جدول المرتجعات الشهرية للمندوبين</span>
              </h1>
            </div>
          </div>

          {/* Top Quick Actions */}
          <div className="flex items-center gap-1.5 flex-wrap w-full sm:w-auto">
            {/* Direct Image Download Button to Laptop (Admin Only) */}
            {isAdmin && !isRafatJamal && (
              <button
                onClick={handleDownloadReportAsImage}
                disabled={isDownloadingImage || returnsList.length === 0}
                className="flex-1 sm:flex-none px-3 py-2 rounded-xl font-black text-xs bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 text-white shadow-md active:scale-95 transition-all flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                title="تحميل التقرير على شكل صورة عالية الدقة إلى لابتوبك"
              >
                <Image className={`w-3.5 h-3.5 ${isDownloadingImage ? 'animate-spin' : ''}`} />
                <span>{isDownloadingImage ? 'جاري التجهيز...' : 'تحميل التقرير كصورة 📥'}</span>
              </button>
            )}

            {/* Excel Upload (Admin Only) */}
            {isAdmin && !isRafatJamal && (
              <button
                onClick={() => fileInputRef.current?.click()}
                disabled={isUploading}
                className="flex-1 sm:flex-none px-3 py-2 rounded-xl font-bold text-xs bg-blue-600 hover:bg-blue-700 text-white shadow-sm active:scale-95 transition-all flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Upload className={`w-3.5 h-3.5 ${isUploading ? 'animate-bounce' : ''}`} />
                <span>{isUploading ? 'جاري الاستيراد...' : 'استيراد إكسل'}</span>
              </button>
            )}

            {/* Export Excel (Admin Only) */}
            {isAdminOrDataEntry && (
              <button
                onClick={handleExportToExcel}
                disabled={returnsList.length === 0 && shopReturnsList.length === 0}
                className={`p-2 rounded-xl border text-xs font-bold transition-all disabled:opacity-40 flex items-center gap-1.5 ${
                  isDarkMode ? 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-200' : 'bg-slate-100 hover:bg-slate-200 border-slate-200 text-slate-700'
                }`}
                title="تصدير كملف إكسل"
              >
                <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                <span className="hidden md:inline">تصدير إكسل</span>
              </button>
            )}

            {/* Manual Add Item (Admin) */}
            {isAdminOrDataEntry && (
              <button
                onClick={() => setShowAddModal(true)}
                className={`p-2 rounded-xl border text-xs font-bold transition-all flex items-center gap-1.5 ${
                  isDarkMode ? 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-200' : 'bg-slate-100 hover:bg-slate-200 border-slate-200 text-slate-700'
                }`}
                title="إضافة مندوب يدوياً"
              >
                <Plus className="w-3.5 h-3.5 text-emerald-500" />
                <span className="hidden md:inline">إضافة</span>
              </button>
            )}

            {/* Clear All Data */}
            {isAdmin && !isRafatJamal && (returnsList.length > 0 || shopReturnsList.length > 0) && (
              <button
                onClick={handleClearAll}
                className="p-2 rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 text-red-600 hover:bg-red-100 transition-colors"
                title="مسح وتصفير السجلات"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Corrupt Data Cleanup Banner */}
        {hasCorruptLegacyData && isAdminOrDataEntry && (
          <div className="mt-3 p-3 rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-amber-900 dark:text-amber-200 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-xs shadow-sm">
            <div className="flex items-center gap-2">
              <AlertTriangle className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0" />
              <div>
                <p className="font-black text-xs sm:text-sm">
                  تم رصد أوزان قديمة غير صحيحة بالملايين (ناتجة عن قراءة كود المادة بدلاً من الوزن في استيراد قديم)
                </p>
                <p className="text-[11px] text-amber-700 dark:text-amber-300">
                  تم حجبها تلقائياً من الجداول. اضغط على الزر لمسحها من قاعدة البيانات، أو ارفع ملف المرتجعات الجديد ليتم استبدالها تلقائياً بالأوزان الحقيقية.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={handleCleanCorruptData}
              className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-black text-xs shrink-0 transition-colors shadow-sm cursor-pointer whitespace-nowrap"
            >
              تنظيف السجلات المشوهة
            </button>
          </div>
        )}

        {/* Global Key Metrics Overview Cards */}
        <div className={`grid gap-2.5 mt-3 ${isAdmin ? 'grid-cols-2 lg:grid-cols-4' : 'grid-cols-1 sm:grid-cols-3'}`}>
          {/* Total Returned Weight */}
          <div className={`p-2.5 sm:p-3 rounded-xl border ${
            isDarkMode ? 'bg-slate-800/60 border-slate-700/60' : 'bg-emerald-50/70 border-emerald-200/70'
          }`}>
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-slate-500 dark:text-slate-400">
                {isAdminOrDataEntry ? 'إجمالي الراجع الشهري' : 'الراجع الشهري لحسابك'}
              </span>
              <Scale className="w-3.5 h-3.5 text-emerald-500" />
            </div>
            <div className="text-base sm:text-xl font-black font-mono text-emerald-600 dark:text-emerald-400 mt-0.5">
              {formatWeight(totalReturnedWeightKg)} <span className="text-[10px] font-bold">كغم</span>
            </div>
          </div>

          {/* Total Allowed Returns Weight (Admin Only) */}
          {isAdmin && (
            <div className={`p-2.5 sm:p-3 rounded-xl border ${
              isDarkMode ? 'bg-slate-800/60 border-slate-700/60' : 'bg-amber-50/70 border-amber-200/70'
            }`}>
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-500 dark:text-slate-400">
                  الراجع المسموح ({allowedPercentage}%)
                </span>
                <Coins className="w-3.5 h-3.5 text-amber-500" />
              </div>
              <div className="text-base sm:text-xl font-black font-mono text-amber-600 dark:text-amber-400 mt-0.5">
                {formatWithCommas(totalAllowedReturnSum)} <span className="text-[10px] font-bold">كغم</span>
              </div>
            </div>
          )}

          {/* Total Penalties (Admin Only) */}
          {isAdmin && (
            <div className={`p-2.5 sm:p-3 rounded-xl border ${
              totalPenaltiesSum > 0
                ? isDarkMode
                  ? 'bg-rose-950/30 border-rose-900/60'
                  : 'bg-rose-50/70 border-rose-200/70'
                : isDarkMode
                ? 'bg-slate-800/60 border-slate-700/60'
                : 'bg-slate-50 border-slate-200'
            }`}>
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-500 dark:text-slate-400">
                  إجمالي الغرامات المفروضة
                </span>
                <AlertTriangle className={`w-3.5 h-3.5 ${totalPenaltiesSum > 0 ? 'text-rose-500' : 'text-slate-400'}`} />
              </div>
              <div className={`text-base sm:text-xl font-black font-mono mt-0.5 ${
                totalPenaltiesSum > 0 ? 'text-rose-600 dark:text-rose-400' : 'text-slate-400'
              }`}>
                {totalPenaltiesSum > 0 ? `${formatWithCommas(totalPenaltiesSum)} د.ع` : '0 د.ع'}
              </div>
            </div>
          )}

          {/* Total Shops for non-admin representative */}
          {!isAdmin && (
            <div className={`p-2.5 sm:p-3 rounded-xl border ${
              isDarkMode ? 'bg-slate-800/60 border-slate-700/60' : 'bg-purple-50/70 border-purple-200/70'
            }`}>
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-500 dark:text-slate-400">
                  عدد المحلات خلال الشهر
                </span>
                <Store className="w-3.5 h-3.5 text-purple-500" />
              </div>
              <div className="text-base sm:text-xl font-black font-mono text-purple-600 dark:text-purple-400 mt-0.5">
                {formatWithCommas(totalShopsCount)} <span className="text-[10px] font-bold">محل</span>
              </div>
            </div>
          )}

          {/* Total Delegates Count / Delegate Name */}
          <div className={`p-2.5 sm:p-3 rounded-xl border ${
            isDarkMode ? 'bg-slate-800/60 border-slate-700/60' : 'bg-blue-50/70 border-blue-200/70'
          }`}>
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-slate-500 dark:text-slate-400">
                {isAdminOrDataEntry ? 'عدد المندوبين' : 'حساب المندوب'}
              </span>
              <User className="w-3.5 h-3.5 text-blue-500" />
            </div>
            {isAdminOrDataEntry ? (
              <div className="text-base sm:text-xl font-black font-mono text-blue-600 dark:text-blue-400 mt-0.5">
                {formatWithCommas(totalDelegatesCount)} <span className="text-[10px] font-bold">مندوب</span>
              </div>
            ) : (
              <div className="text-sm sm:text-base font-black text-blue-600 dark:text-blue-400 mt-0.5 truncate" title={sanitizedReturnsList[0]?.delegateName || loggedInRepName}>
                {sanitizedReturnsList[0]?.delegateName || loggedInRepName || 'حسابك'}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Search and Helper Filter Bar (Admin & Data Entry Only) */}
      {isAdminOrDataEntry && (
        <div className={`p-2.5 sm:p-3 rounded-xl border shadow-sm flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2.5 ${
          isDarkMode ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-200'
        }`}>
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="بحث باسم المندوب أو اسم المحل..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className={`w-full pr-9 pl-3 py-1.5 rounded-xl text-xs outline-none border transition-all ${
                isDarkMode
                  ? 'bg-slate-800 border-slate-700 text-white placeholder-slate-500 focus:border-emerald-500'
                  : 'bg-slate-50 border-slate-200 text-slate-900 placeholder-slate-400 focus:border-emerald-500'
              }`}
            />
            {searchTerm && (
              <button
                onClick={() => setSearchTerm('')}
                className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 p-0.5"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {/* Template Download link for users */}
          <button
            onClick={handleDownloadTemplate}
            className="text-xs font-bold text-emerald-600 hover:text-emerald-700 dark:text-emerald-400 flex items-center justify-center gap-1 py-1.5 px-3 rounded-lg border border-dashed border-emerald-300 dark:border-emerald-800"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            <span>تحميل نموذج إكسل للاستيراد</span>
          </button>
        </div>
      )}

      {/* THE MAIN REPORT CARD CONTAINER - ATTACHED WITH REF FOR HIGH-RES IMAGE CAPTURE */}
      <div
        ref={reportCaptureRef}
        id="monthly-returns-report-card"
        className={`p-3 sm:p-4 rounded-xl border shadow-sm space-y-3 ${
          isDarkMode ? 'bg-slate-900 border-slate-800 text-white' : 'bg-white border-slate-200 text-slate-900'
        }`}
      >
        {/* Table Header inside the report */}
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2 pb-2.5 border-b border-slate-200 dark:border-slate-800">
          <div>
            <h2 className="text-base sm:text-lg font-black flex items-center gap-2">
              <Scale className="w-4 h-4 text-emerald-500" />
              <span>جدول ملخص المرتجعات الشهري للمندوبين</span>
            </h2>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              بيانات المرتجعات للشهر الحالي مع إجمالي الأوزان وعدد المحلات
            </p>
          </div>

          <div className="flex items-center gap-1.5 font-mono text-xs font-bold text-slate-500 dark:text-slate-400">
            <Calendar className="w-3.5 h-3.5 text-emerald-500" />
            <span>لحد تاريخ: {new Date().toLocaleDateString('en-GB')}</span>
          </div>
        </div>

        {/* The Clean Main Table */}
        <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
          <table className="w-full text-right text-xs">
            <thead className={`font-black text-[10px] sm:text-[11px] uppercase border-b ${
              isDarkMode ? 'bg-slate-800/80 text-slate-300 border-slate-700' : 'bg-slate-100 text-slate-700 border-slate-200'
            }`}>
              <tr>
                <th className="py-2 px-1.5 sm:px-3 w-8 sm:w-10 text-center">#</th>
                <th className="py-2 px-2 sm:px-3">اسم المندوب</th>
                <th className="py-2 px-1.5 sm:px-3 text-center">عدد المحلات</th>
                <th className="py-2 px-2 sm:px-3 text-center font-black">الوزن الراجع (كغم)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-medium">
              {isLoading ? (
                <tr>
                  <td colSpan={4} className="py-6 text-center text-slate-400">
                    <RefreshCw className="w-4 h-4 animate-spin mx-auto mb-1 text-emerald-500" />
                    <span>جاري تحميل بيانات المرتجعات...</span>
                  </td>
                </tr>
              ) : filteredReturns.length === 0 ? (
                <tr>
                  <td colSpan={4} className="py-6 text-center text-slate-400 text-xs">
                    {returnsList.length === 0
                      ? 'لا توجد بيانات مرتجعات مسجلة حالياً. يمكنك استيراد ملف إكسل بالضغط على زر "استيراد إكسل" أعلاه.'
                      : 'لا توجد نتائج مطابقة لبحثك.'}
                  </td>
                </tr>
              ) : (
                filteredReturns.map((row, idx) => {
                  const isCurrentRep = loggedInRepName && normalizeArabic(row.delegateName) === normalizeArabic(loggedInRepName);

                  return (
                    <tr
                      key={row.id || idx}
                      className={`transition-colors ${
                        isCurrentRep
                          ? isDarkMode
                            ? 'bg-emerald-950/40 hover:bg-emerald-900/40'
                            : 'bg-emerald-50 hover:bg-emerald-100/70 font-bold'
                          : idx % 2 === 0
                          ? isDarkMode
                            ? 'bg-slate-900'
                            : 'bg-white hover:bg-slate-50'
                          : isDarkMode
                          ? 'bg-slate-800/30 hover:bg-slate-800/60'
                          : 'bg-slate-50/70 hover:bg-slate-100/70'
                      }`}
                    >
                      <td className="py-1.5 px-1.5 sm:px-3 text-center font-mono text-slate-400 text-[10px] sm:text-[11px]">
                        {idx + 1}
                      </td>
                      <td className="py-1.5 px-2 sm:px-3 font-black text-slate-900 dark:text-white text-xs sm:text-sm">
                        <div className="flex items-center gap-1.5">
                          <User className="w-3.5 h-3.5 text-blue-500 shrink-0" />
                          <span>{row.delegateName}</span>
                          {isCurrentRep && (
                            <span className="px-1.5 py-0.5 rounded-full text-[9px] font-bold bg-emerald-100 dark:bg-emerald-900 text-emerald-700 dark:text-emerald-300">
                              (أنت)
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-1.5 px-1.5 sm:px-3 text-center font-mono font-bold text-purple-700 dark:text-purple-400 text-xs sm:text-sm">
                        {formatWithCommas(row.shopsCount)} <span className="text-[10px] text-slate-400 font-sans">محل</span>
                      </td>
                      <td className="py-1.5 px-2 sm:px-3 text-center font-mono font-black text-emerald-700 dark:text-emerald-400 text-xs sm:text-sm">
                        {formatWeight(row.monthlyReturnedWeightKg)} <span className="text-[10px] text-slate-400 font-sans">كغم</span>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>

            {/* Table Footer: Totals */}
            {sanitizedReturnsList.length > 0 && (
              <tfoot className={`font-black border-t-2 ${
                isDarkMode ? 'bg-slate-800 text-white border-slate-700' : 'bg-slate-100 text-slate-900 border-slate-300'
              }`}>
                <tr>
                  <td colSpan={2} className="py-2 px-3 text-right">
                    {isAdminOrDataEntry
                      ? `المجموع الكلي (${sanitizedReturnsList.length} مندوب):`
                      : `المجموع لحسابك (${sanitizedReturnsList[0]?.delegateName || ''}):`}
                  </td>
                  <td className="py-2 px-3 text-center font-mono text-purple-700 dark:text-purple-300 text-xs sm:text-sm">
                    {formatWithCommas(totalShopsCount)} محل
                  </td>
                  <td className="py-2 px-3 text-center font-mono text-emerald-700 dark:text-emerald-300 text-xs sm:text-base">
                    {formatWeight(totalReturnedWeightKg)} كغم
                  </td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>

        {/* ============================================================== */}
        {/* TABLE 1.5: جدول تفاصيل الراجع حسب المحلات (أسماء المحلات ووزن الراجع) */}
        {/* ============================================================== */}
        <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2 pb-2.5 border-b border-slate-200 dark:border-slate-800">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-xl bg-purple-500/10 text-purple-600 dark:text-purple-400 flex items-center justify-center font-black shrink-0 border border-purple-500/20">
                <Store className="w-4 h-4" />
              </div>
              <div>
                <h2 className="text-base sm:text-lg font-black flex items-center gap-2 flex-wrap">
                  <span>جدول تفاصيل الراجع حسب المحلات</span>
                  <span className="px-2 py-0.5 rounded-full text-[11px] font-black bg-purple-100 dark:bg-purple-950/70 text-purple-800 dark:text-purple-300 border border-purple-300 dark:border-purple-800 tabular-nums">
                    {formatWithCommas(totalShopReturnsCount)} محل
                  </span>
                </h2>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  {isAdminOrDataEntry
                    ? 'كود المحل واسم المحل من الملف المرفوع مع مجموع وزن الراجع لكل كود محل حسب المندوب وبدون تكرار'
                    : `كود واسم المحل ومجموع وزن الراجع المسجل لمحلاتك فقط (${loggedInRepName || currentUser?.name || 'حسابك'})`}
                </p>
              </div>
            </div>

            {isAdminOrDataEntry && (
              <div className="flex items-center gap-1.5 sm:gap-2 flex-wrap report-actions-col w-full sm:w-auto">
                {shopReturnDelegates.length > 0 && (
                  <select
                    value={selectedShopDelegateFilter}
                    onChange={(e) => setSelectedShopDelegateFilter(e.target.value)}
                    className={`flex-1 sm:flex-none min-w-0 max-w-full px-2 sm:px-2.5 py-1.5 rounded-xl border text-xs font-bold outline-none cursor-pointer ${
                      isDarkMode
                        ? 'bg-slate-800 border-slate-700 text-slate-100'
                        : 'bg-slate-50 border-slate-200 text-slate-800'
                    }`}
                  >
                    <option value="ALL">جميع المندوبين ({shopReturnDelegates.length})</option>
                    {shopReturnDelegates.map((del) => (
                      <option key={del} value={del}>
                        {del}
                      </option>
                    ))}
                  </select>
                )}

                <button
                  type="button"
                  onClick={() => setShowAddShopModal(true)}
                  className={`px-2.5 py-1.5 rounded-xl border text-xs font-bold transition-all flex items-center gap-1 cursor-pointer shrink-0 ${
                    isDarkMode
                      ? 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-200'
                      : 'bg-slate-100 hover:bg-slate-200 border-slate-200 text-slate-700'
                  }`}
                >
                  <Plus className="w-3.5 h-3.5 text-purple-500" />
                  <span>إضافة محل</span>
                </button>
              </div>
            )}
          </div>

          <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
            <table className="w-full text-right text-xs">
              <thead
                className={`font-black text-[10px] sm:text-[11px] uppercase border-b ${
                  isDarkMode
                    ? 'bg-slate-800/80 text-slate-300 border-slate-700'
                    : 'bg-slate-100 text-slate-700 border-slate-200'
                }`}
              >
                <tr>
                  <th className="py-1.5 sm:py-2 px-1 sm:px-3 w-6 sm:w-10 text-center">#</th>
                  <th className="hidden sm:table-cell py-2 px-3 text-center">كود المحل</th>
                  <th className="py-1.5 sm:py-2 px-1.5 sm:px-3">
                    <span className="sm:hidden">المحل / الكود</span>
                    <span className="hidden sm:inline">اسم المحل</span>
                  </th>
                  {isAdminOrDataEntry && (
                    <th className="hidden sm:table-cell py-2 px-3">اسم المندوب</th>
                  )}
                  <th className="py-1.5 sm:py-2 px-1 sm:px-3 w-[74px] sm:w-auto text-center font-black whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => setShopWeightSortOrder((prev) => (prev === 'desc' ? 'asc' : 'desc'))}
                      className="inline-flex items-center justify-center gap-0.5 sm:gap-1 cursor-pointer hover:text-purple-600 dark:hover:text-purple-400 transition-colors"
                      title={shopWeightSortOrder === 'desc' ? 'مرتب من الأعلى وزن إلى الأقل وزن (اضغط لعكس الترتيب)' : 'مرتب من الأقل وزن إلى الأعلى وزن (اضغط للترتيب من الأعلى)'}
                    >
                      <span className="sm:hidden">الوزن (كغم)</span>
                      <span className="hidden sm:inline">وزن الراجع (كغم)</span>
                      {shopWeightSortOrder === 'desc' ? (
                        <ArrowDown className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-purple-600 dark:text-purple-400 shrink-0" />
                      ) : (
                        <ArrowUp className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-purple-600 dark:text-purple-400 shrink-0" />
                      )}
                    </button>
                  </th>
                  {isAdmin && !isRafatJamal && (
                    <th className="py-1.5 sm:py-2 px-1 sm:px-2 w-8 sm:w-10 text-center report-actions-col">حذف</th>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-medium">
                {isLoading ? (
                  <tr>
                    <td
                      colSpan={isAdminOrDataEntry ? (isAdmin && !isRafatJamal ? 6 : 5) : 4}
                      className="py-6 text-center text-slate-400"
                    >
                      <RefreshCw className="w-4 h-4 animate-spin mx-auto mb-1 text-purple-500" />
                      <span>جاري تحميل تفاصيل المحلات...</span>
                    </td>
                  </tr>
                ) : filteredShopReturns.length === 0 ? (
                  <tr>
                    <td
                      colSpan={isAdminOrDataEntry ? (isAdmin && !isRafatJamal ? 6 : 5) : 4}
                      className="py-6 text-center text-slate-400 text-xs"
                    >
                      {sanitizedShopReturnsList.length === 0
                        ? isAdminOrDataEntry
                          ? 'لا توجد بيانات محلات مسجلة حالياً. أضف أعمدة "كود الزبون" و"اسم الزبون" و"وزن الراجع" في نفس ملف الإكسل عند الاستيراد أو أضف محلاً يدوياً.'
                          : 'لا توجد محلات مرتجعات مسجلة لحسابك حالياً.'
                        : 'لا توجد محلات مطابقة لخيارات البحث الحالية.'}
                    </td>
                  </tr>
                ) : (
                  displayedShopReturns.map((shopRow, idx) => (
                    <tr
                      key={shopRow.id || idx}
                      className={`transition-colors ${
                        idx % 2 === 0
                          ? isDarkMode
                            ? 'bg-slate-900'
                            : 'bg-white hover:bg-slate-50'
                          : isDarkMode
                          ? 'bg-slate-800/30 hover:bg-slate-800/60'
                          : 'bg-slate-50/70 hover:bg-slate-100/70'
                      }`}
                    >
                      <td className="py-1.5 px-1 sm:px-3 text-center font-mono text-slate-400 text-[10px] sm:text-[11px]">
                        {idx + 1}
                      </td>
                      <td className="hidden sm:table-cell py-1.5 px-3 text-center font-mono font-bold text-slate-600 dark:text-slate-300 text-xs">
                        {shopRow.customerCode ? shopRow.customerCode : '—'}
                      </td>
                      <td className="py-1.5 px-1.5 sm:px-3 font-black text-slate-900 dark:text-white text-[11px] sm:text-sm min-w-0">
                        <div className="flex items-start sm:items-center gap-1 sm:gap-1.5">
                          <Store className="hidden sm:inline w-3.5 h-3.5 text-purple-500 shrink-0" />
                          <div className="min-w-0 flex-1">
                            <div className="leading-snug break-words">{shopRow.shopName}</div>
                            {/* Compact Mobile Sub-line: Shop Code + Delegate Name */}
                            {(shopRow.customerCode || (isAdminOrDataEntry && shopRow.delegateName)) && (
                              <div className="sm:hidden flex items-center flex-wrap gap-x-1.5 gap-y-0.5 mt-0.5 text-[9.5px] font-bold text-slate-500 dark:text-slate-400">
                                {shopRow.customerCode && (
                                  <span className="font-mono text-slate-600 dark:text-slate-300" dir="ltr">
                                    {shopRow.customerCode}
                                  </span>
                                )}
                                {shopRow.customerCode && isAdminOrDataEntry && shopRow.delegateName && (
                                  <span aria-hidden="true">·</span>
                                )}
                                {isAdminOrDataEntry && shopRow.delegateName && (
                                  <span className="text-blue-600 dark:text-blue-400 truncate max-w-[130px]">
                                    {shopRow.delegateName}
                                  </span>
                                )}
                              </div>
                            )}
                          </div>
                        </div>
                      </td>
                      {isAdminOrDataEntry && (
                        <td className="hidden sm:table-cell py-1.5 px-3 font-bold text-slate-700 dark:text-slate-300 text-sm">
                          <div className="flex items-center gap-1.5">
                            <User className="w-3 h-3 text-blue-500 shrink-0" />
                            <span>{shopRow.delegateName}</span>
                          </div>
                        </td>
                      )}
                      <td className="py-1.5 px-1 sm:px-3 text-center font-mono font-black text-purple-700 dark:text-purple-400 text-[11px] sm:text-sm whitespace-nowrap tabular-nums">
                        {formatWeight(shopRow.returnedWeightKg)}{' '}
                        <span className="text-[9px] sm:text-[10px] text-slate-400 font-sans">كغم</span>
                      </td>
                      {isAdmin && !isRafatJamal && (
                        <td className="py-1.5 px-1 sm:px-2 text-center report-actions-col">
                          <button
                            type="button"
                            onClick={() => handleDeleteShopReturn(shopRow)}
                            className="p-1 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors cursor-pointer"
                            title="حذف سجل المحل"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      )}
                    </tr>
                  ))
                )}
              </tbody>
              {filteredShopReturns.length > 0 && (
                <tfoot
                  className={`font-black border-t-2 ${
                    isDarkMode
                      ? 'bg-slate-800 text-white border-slate-700'
                      : 'bg-slate-100 text-slate-900 border-slate-300'
                  }`}
                >
                  <tr>
                    <td className="py-2 px-1 sm:px-3" />
                    <td className="hidden sm:table-cell py-2 px-3" />
                    <td className="py-2 px-1.5 sm:px-3 text-right text-[10.5px] sm:text-xs">
                      إجمالي المحلات ({formatWithCommas(totalShopReturnsCount)} محل):
                    </td>
                    {isAdminOrDataEntry && (
                      <td className="hidden sm:table-cell py-2 px-3" />
                    )}
                    <td className="py-2 px-1 sm:px-3 text-center font-mono text-purple-700 dark:text-purple-300 text-[11px] sm:text-base whitespace-nowrap tabular-nums">
                      {formatWeight(totalShopReturnsWeightKg)} كغم
                    </td>
                    {isAdmin && !isRafatJamal && <td className="report-actions-col" />}
                  </tr>
                </tfoot>
              )}
            </table>
          </div>

          {filteredShopReturns.length > SHOP_RETURNS_PAGE_SIZE && (
            <div className="flex items-center justify-center gap-2 pt-1 flex-wrap report-actions-col">
              <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400 tabular-nums">
                يتم عرض {formatWithCommas(displayedShopReturns.length)} من أصل {formatWithCommas(filteredShopReturns.length)} محل
              </span>
              {shopReturnsLimit < filteredShopReturns.length ? (
                <>
                  <button
                    type="button"
                    onClick={() => setShopReturnsLimit((prev) => prev + SHOP_RETURNS_PAGE_SIZE)}
                    className="px-4 py-1.5 rounded-xl bg-purple-600 hover:bg-purple-700 text-white text-xs font-black shadow-xs cursor-pointer transition-colors"
                  >
                    عرض المزيد (+{formatWithCommas(Math.min(SHOP_RETURNS_PAGE_SIZE, filteredShopReturns.length - shopReturnsLimit))})
                  </button>
                  <button
                    type="button"
                    onClick={() => setShopReturnsLimit(filteredShopReturns.length)}
                    className={`px-3 py-1.5 rounded-xl border text-xs font-bold cursor-pointer transition-colors ${
                      isDarkMode
                        ? 'border-slate-700 text-slate-300 hover:bg-slate-800'
                        : 'border-slate-300 text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    عرض الكل
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => setShopReturnsLimit(SHOP_RETURNS_PAGE_SIZE)}
                  className={`px-3 py-1.5 rounded-xl border text-xs font-bold cursor-pointer transition-colors ${
                    isDarkMode
                      ? 'border-slate-700 text-slate-300 hover:bg-slate-800'
                      : 'border-slate-300 text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  تقليص إلى أول {SHOP_RETURNS_PAGE_SIZE} محل
                </button>
              )}
            </div>
          )}
        </div>

        {/* ============================================================== */}
        {/* TABLE 2: جدول الراجع المسموح وغراماته (يظهر للجميع) */}
        {/* ============================================================== */}
        <div className="pt-3 sm:pt-4 border-t border-slate-200 dark:border-slate-800 space-y-2.5 sm:space-y-3">
          <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-2 pb-2 sm:pb-2.5 border-b border-slate-200 dark:border-slate-800">
            <div className="flex items-center gap-2 sm:gap-2.5 min-w-0">
              <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl bg-amber-500/15 text-amber-600 dark:text-amber-400 flex items-center justify-center font-black shrink-0 border border-amber-500/25">
                <Coins className="w-4 h-4 sm:w-[18px] sm:h-[18px]" />
              </div>
              <div className="min-w-0">
                <h2 className="text-sm sm:text-lg font-black flex items-center gap-1.5 flex-wrap leading-tight">
                  <span>جدول الراجع المسموح وغراماته</span>
                  {isAdmin && !isRafatJamal && (
                    <span className="px-1.5 sm:px-2 py-0.5 rounded-full text-[10px] sm:text-[11px] font-black bg-amber-100 dark:bg-amber-950/70 text-amber-800 dark:text-amber-300 border border-amber-300 dark:border-amber-800">
                      {allowedPercentage}% مسموح
                    </span>
                  )}
                </h2>
                {isAdmin && !isRafatJamal ? (
                  <p className="text-[10px] sm:text-[11px] text-slate-500 dark:text-slate-400 leading-snug">
                    احتساب الراجع المسموح ({allowedPercentage}% من التاركت الشهري الكلي) والغرامات عند التجاوز
                  </p>
                ) : (
                  <p className="text-[10px] sm:text-[11px] text-slate-500 dark:text-slate-400 leading-snug">
                    تفاصيل الراجع المسموح والغرامات المحتسبة لحسابك حسب التاركت اليومي
                  </p>
                )}
              </div>
            </div>

            {/* Controls: Allowed Percentage, Working Days, Penalty Rules & Reset */}
            {isAdmin && !isRafatJamal && (
              <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-1.5 sm:gap-2 w-full md:w-auto report-actions-col">
                {/* Allowed Percentage Input - Admin Only */}
                <div className={`flex items-center justify-between sm:justify-start gap-1.5 px-2 sm:px-3 py-1.5 rounded-xl border text-[10.5px] sm:text-xs shadow-xs ${
                  isDarkMode ? 'bg-slate-800 border-slate-700 text-slate-200' : 'bg-slate-50 border-slate-300 text-slate-800'
                }`}>
                  <div className="flex items-center gap-1 min-w-0">
                    <Percent className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-amber-500 shrink-0" />
                    <span className="font-bold truncate">النسبة:</span>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <input
                      type="number"
                      min="0"
                      max="100"
                      step="0.1"
                      value={allowedPercentage}
                      onChange={(e) => handleAllowedPercentageChange(parseFloat(e.target.value))}
                      className="w-12 sm:w-14 text-center font-mono font-black py-0.5 px-1 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-amber-600 dark:text-amber-400 outline-none focus:border-amber-500"
                      title="أدخل النسبة المئوية للراجع المسموح من التاركت الكلي"
                    />
                    <span className="text-amber-600 dark:text-amber-400 font-bold">%</span>
                  </div>
                </div>

                {/* Working Days Input - Admin Only */}
                <div className={`flex items-center justify-between sm:justify-start gap-1.5 px-2 sm:px-3 py-1.5 rounded-xl border text-[10.5px] sm:text-xs shadow-xs ${
                  isDarkMode ? 'bg-slate-800 border-slate-700 text-slate-200' : 'bg-slate-50 border-slate-300 text-slate-800'
                }`}>
                  <div className="flex items-center gap-1 min-w-0">
                    <Calendar className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-blue-500 shrink-0" />
                    <span className="font-bold truncate">أيام العمل:</span>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <input
                      type="number"
                      min="1"
                      max="31"
                      value={workingDays}
                      onChange={(e) => handleWorkingDaysChange(parseInt(e.target.value, 10))}
                      className="w-11 sm:w-14 text-center font-mono font-black py-0.5 px-1 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-slate-900 dark:text-white outline-none focus:border-blue-500"
                      title="أدخل عدد أيام العمل في الشهر لضرب التاركت اليومي بها"
                    />
                    <span className="text-slate-400 font-bold">يوم</span>
                  </div>
                </div>

                {/* Penalty Step and Amount Inputs - Admin Only */}
                <div className={`col-span-2 sm:col-span-1 flex items-center justify-center sm:justify-start gap-1 sm:gap-1.5 flex-wrap px-2 sm:px-3 py-1.5 rounded-xl border text-[10.5px] sm:text-xs shadow-xs ${
                  isDarkMode ? 'bg-slate-800 border-slate-700 text-slate-200' : 'bg-slate-50 border-slate-300 text-slate-800'
                }`}>
                  <ShieldAlert className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-rose-500 shrink-0" />
                  <span className="font-bold">زيادة لكل:</span>
                  <input
                    type="number"
                    min="1"
                    step="1"
                    value={penaltyWeightStep}
                    onChange={(e) => handlePenaltyWeightStepChange(parseFloat(e.target.value))}
                    className="w-12 sm:w-14 text-center font-mono font-black py-0.5 px-1 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-rose-600 dark:text-rose-400 outline-none focus:border-rose-500"
                    title="عندما يزيد الراجع بمقدار هذا الرقم (كغم) فوق التاركت المسموح"
                  />
                  <span className="text-slate-400 font-bold">كغم</span>
                  <span className="font-bold text-slate-500 dark:text-slate-400">= غرامة</span>
                  <input
                    type="number"
                    min="0"
                    step="1"
                    value={penaltyAmountStep}
                    onChange={(e) => handlePenaltyAmountStepChange(parseFloat(e.target.value))}
                    className="w-11 sm:w-12 text-center font-mono font-black py-0.5 px-1 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-rose-600 dark:text-rose-400 outline-none focus:border-rose-500"
                    title="مبلغ الغرامة المفروضة بآلاف الدنانير (مثلاً 10 = 10 آلاف د.ع)"
                  />
                  <span className="text-rose-600 dark:text-rose-400 font-bold">آلاف د.ع</span>
                </div>

                {Object.keys(dailyTargets).length > 0 && (
                  <button
                    onClick={handleResetAllDailyTargets}
                    className="col-span-2 sm:col-span-1 px-2.5 py-1.5 rounded-xl border border-dashed border-amber-300 dark:border-amber-800 bg-amber-50/50 dark:bg-amber-950/20 hover:bg-amber-100 text-[10.5px] sm:text-[11px] font-bold text-amber-700 dark:text-amber-300 transition-colors flex items-center justify-center gap-1 cursor-pointer"
                    title="إعادة ضبط التاركت اليومي لجميع المندوبين"
                  >
                    <RefreshCw className="w-3 h-3" />
                    <span>إعادة ضبط التاركت اليومي</span>
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Mobile Redesigned Cards View (No Horizontal Scroll) */}
          <div className="md:hidden space-y-2">
            {isLoading ? (
              <div className={`rounded-xl border py-6 px-3 text-center text-slate-400 text-xs ${
                isDarkMode ? 'bg-slate-800/30 border-slate-800' : 'bg-slate-50 border-slate-200'
              }`}>
                <RefreshCw className="w-5 h-5 animate-spin mx-auto mb-1.5 text-emerald-500" />
                <span>جاري تحميل البيانات...</span>
              </div>
            ) : allowedReturnsData.length === 0 ? (
              <div className={`rounded-xl border py-6 px-3 text-center text-slate-400 text-[11px] ${
                isDarkMode ? 'bg-slate-800/30 border-slate-800' : 'bg-slate-50 border-slate-200'
              }`}>
                {sanitizedReturnsList.length === 0
                  ? 'يرجى تسجيل أو استيراد بيانات المرتجعات في الجدول أعلاه لحساب الراجع المسموح والغرامات.'
                  : 'لا توجد نتائج مطابقة لبحثك.'}
              </div>
            ) : (
              <>
                {allowedReturnsData.map((row, idx) => {
                  const isCurrentRep = loggedInRepName && normalizeArabic(row.delegateName) === normalizeArabic(loggedInRepName);
                  const hasPenalty = row.penaltyAmount > 0;
                  const usagePct = row.allowedReturnKg > 0
                    ? Math.min(100, Math.round((row.actualReturnKg / row.allowedReturnKg) * 100))
                    : row.actualReturnKg > 0
                    ? 100
                    : 0;
                  const barColor =
                    row.diffKg >= penaltyWeightStep || hasPenalty
                      ? 'bg-rose-500'
                      : row.diffKg > 0
                      ? 'bg-amber-500'
                      : 'bg-emerald-500';

                  return (
                    <div
                      key={`allowed-m-${row.id || idx}`}
                      className={`rounded-2xl border p-2.5 space-y-2 transition-colors ${
                        isCurrentRep
                          ? isDarkMode
                            ? 'bg-amber-950/30 border-amber-700/60'
                            : 'bg-amber-50/80 border-amber-300/80'
                          : hasPenalty
                          ? isDarkMode
                            ? 'bg-rose-950/25 border-rose-800/60'
                            : 'bg-rose-50/70 border-rose-200'
                          : isDarkMode
                          ? 'bg-slate-800/40 border-slate-700/80'
                          : 'bg-white border-slate-200 shadow-2xs'
                      }`}
                    >
                      {/* Top Row: Rank + Delegate Name + Penalty */}
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className={`w-5 h-5 rounded-md flex items-center justify-center font-mono text-[10px] font-black shrink-0 ${
                            isDarkMode ? 'bg-slate-800 text-slate-300' : 'bg-slate-100 text-slate-600'
                          }`}>
                            {idx + 1}
                          </span>
                          <User className="w-3.5 h-3.5 text-blue-500 shrink-0" />
                          <span className="font-black text-xs text-slate-900 dark:text-white truncate">
                            {row.delegateName}
                          </span>
                          {isCurrentRep && (
                            <span className="px-1.5 py-0.2 rounded text-[9px] font-black bg-amber-100 dark:bg-amber-900 text-amber-700 dark:text-amber-300 shrink-0">
                              أنت
                            </span>
                          )}
                        </div>

                        {hasPenalty ? (
                          <span className="px-2 py-0.5 rounded-lg text-[10px] font-black font-mono bg-rose-600 text-white shadow-xs whitespace-nowrap shrink-0">
                            {formatWithCommas(row.penaltyAmount)} د.ع
                          </span>
                        ) : (
                          <span className={`px-2 py-0.5 rounded-lg text-[9.5px] font-bold whitespace-nowrap shrink-0 border ${
                            isDarkMode
                              ? 'bg-emerald-950/40 text-emerald-300 border-emerald-800/60'
                              : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                          }`}>
                            بدون غرامة
                          </span>
                        )}
                      </div>

                      {/* 2x2 Metrics Grid */}
                      <div className="grid grid-cols-2 gap-1.5">
                        {/* Daily Target */}
                        <div className={`rounded-xl px-2 py-1.5 border ${
                          isDarkMode ? 'bg-slate-900/50 border-slate-700/60' : 'bg-slate-50 border-slate-200/80'
                        }`}>
                          <div className="flex items-center justify-between gap-1">
                            <span className="text-[9.5px] font-bold text-slate-500 dark:text-slate-400">
                              ت. اليومي
                            </span>
                            <div className="flex items-center gap-0.5">
                              {row.isCustomDaily && (
                                <span className="text-[8px] px-1 rounded bg-amber-100 dark:bg-amber-900/60 text-amber-800 dark:text-amber-300 font-bold">
                                  ثابت
                                </span>
                              )}
                              {isAdmin && !isRafatJamal && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setEditingDailyTargetDelegate({
                                      delegateName: row.delegateName,
                                      dailyTarget: row.dailyTargetKg,
                                    })
                                  }
                                  className="p-0.5 rounded text-amber-500 hover:bg-amber-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                                  title="تعديل وتثبيت التاركت اليومي للمندوب"
                                >
                                  <Pencil className="w-3 h-3" />
                                </button>
                              )}
                            </div>
                          </div>
                          <div className="font-mono font-black text-xs text-slate-900 dark:text-slate-100 mt-0.5">
                            {row.dailyTargetKg > 0 ? formatWithCommas(row.dailyTargetKg) : '—'}
                          </div>
                        </div>

                        {/* Monthly Total Target */}
                        <div className={`rounded-xl px-2 py-1.5 border ${
                          isDarkMode ? 'bg-slate-900/50 border-slate-700/60' : 'bg-slate-50 border-slate-200/80'
                        }`}>
                          <span className="text-[9.5px] font-bold text-slate-500 dark:text-slate-400 block">
                            ت. الكلي ({workingDays}ي)
                          </span>
                          <div className="font-mono font-black text-xs text-slate-900 dark:text-slate-100 mt-0.5">
                            {formatWithCommas(row.monthlyTotalTargetKg)}
                          </div>
                        </div>

                        {/* Allowed Return */}
                        <div className={`rounded-xl px-2 py-1.5 border ${
                          isDarkMode ? 'bg-amber-950/25 border-amber-800/40' : 'bg-amber-50/70 border-amber-200/80'
                        }`}>
                          <span className="text-[9.5px] font-bold text-amber-700 dark:text-amber-400 block">
                            المسموح ({allowedPercentage}%)
                          </span>
                          <div className="font-mono font-black text-xs text-amber-700 dark:text-amber-300 mt-0.5">
                            {formatWithCommas(row.allowedReturnKg)}
                          </div>
                        </div>

                        {/* Actual Return */}
                        <div className={`rounded-xl px-2 py-1.5 border ${
                          isDarkMode ? 'bg-blue-950/25 border-blue-800/40' : 'bg-blue-50/70 border-blue-200/80'
                        }`}>
                          <span className="text-[9.5px] font-bold text-blue-700 dark:text-blue-400 block">
                            الراجع الحالي
                          </span>
                          <div className="font-mono font-black text-xs text-blue-700 dark:text-blue-300 mt-0.5">
                            {formatWeight(row.actualReturnKg)}
                          </div>
                        </div>
                      </div>

                      {/* Usage Progress Bar & Difference */}
                      <div className="space-y-1">
                        <div className="flex items-center justify-between gap-2 text-[10px]">
                          <span className="text-slate-500 dark:text-slate-400 font-bold">
                            نسبة الاستهلاك: <span className="font-mono">{usagePct}%</span>
                          </span>
                          {row.diffKg <= 0 ? (
                            <span className="px-1.5 py-0.5 rounded-md bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 font-black font-mono border border-emerald-200 dark:border-emerald-800/60">
                              متبقي {formatWeight(Math.abs(row.diffKg))}
                            </span>
                          ) : (
                            <span className={`px-1.5 py-0.5 rounded-md font-black font-mono border ${
                              row.diffKg >= penaltyWeightStep
                                ? 'bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border-rose-300 dark:border-rose-800'
                                : 'bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border-amber-300 dark:border-amber-800'
                            }`}>
                              +{formatWeight(row.diffKg)} زيادة
                            </span>
                          )}
                        </div>
                        <div className={`w-full h-1.5 rounded-full overflow-hidden ${
                          isDarkMode ? 'bg-slate-700/70' : 'bg-slate-200/80'
                        }`}>
                          <div
                            className={`h-full rounded-full transition-all duration-300 ${barColor}`}
                            style={{ width: `${usagePct}%` }}
                          />
                        </div>
                      </div>
                    </div>
                  );
                })}

                {/* Mobile Summary Totals Card */}
                <div className={`rounded-2xl border-2 p-2.5 space-y-2 ${
                  isDarkMode ? 'bg-slate-800/90 border-slate-700 text-white' : 'bg-slate-100 border-slate-300 text-slate-900'
                }`}>
                  <div className="text-[11px] font-black flex items-center justify-between">
                    <span>
                      {isAdminOrDataEntry
                        ? `المجموع الكلي (${allowedReturnsData.length} مندوب)`
                        : 'المجموع الكلي'}
                    </span>
                    <Coins className="w-3.5 h-3.5 text-amber-500" />
                  </div>
                  <div className="grid grid-cols-2 gap-1.5 text-[10px]">
                    <div className={`rounded-xl px-2 py-1.5 border ${
                      isDarkMode ? 'bg-slate-900/60 border-slate-700' : 'bg-white border-slate-200'
                    }`}>
                      <span className="text-slate-500 dark:text-slate-400 font-bold block">التاركت الكلي</span>
                      <span className="font-mono font-black text-xs">{formatWithCommas(totalMonthlyTargetSum)}</span>
                    </div>
                    <div className={`rounded-xl px-2 py-1.5 border ${
                      isDarkMode ? 'bg-amber-950/30 border-amber-800/50' : 'bg-amber-50 border-amber-200'
                    }`}>
                      <span className="text-amber-700 dark:text-amber-400 font-bold block">المسموح الكلي</span>
                      <span className="font-mono font-black text-xs text-amber-700 dark:text-amber-300">{formatWithCommas(totalAllowedReturnSum)}</span>
                    </div>
                    <div className={`rounded-xl px-2 py-1.5 border ${
                      isDarkMode ? 'bg-blue-950/30 border-blue-800/50' : 'bg-blue-50 border-blue-200'
                    }`}>
                      <span className="text-blue-700 dark:text-blue-400 font-bold block">الراجع الحالي</span>
                      <span className="font-mono font-black text-xs text-blue-700 dark:text-blue-300">{formatWeight(totalActualReturnSum)}</span>
                    </div>
                    <div className={`rounded-xl px-2 py-1.5 border ${
                      isDarkMode ? 'bg-rose-950/30 border-rose-800/50' : 'bg-rose-50 border-rose-200'
                    }`}>
                      <span className="text-rose-700 dark:text-rose-400 font-bold block">إجمالي الغرامات</span>
                      <span className="font-mono font-black text-xs text-rose-600 dark:text-rose-400">
                        {totalPenaltiesSum > 0 ? `${formatWithCommas(totalPenaltiesSum)} د.ع` : '0'}
                      </span>
                    </div>
                  </div>
                </div>
              </>
            )}
          </div>

          {/* Desktop / Tablet Table Container */}
          <div className="hidden md:block overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800 shadow-xs">
            <table className="w-full text-right text-xs">
              <thead className={`font-black text-[10px] sm:text-[11px] uppercase border-b ${
                isDarkMode ? 'bg-slate-800/80 text-slate-300 border-slate-700' : 'bg-slate-100 text-slate-700 border-slate-200'
              }`}>
                <tr>
                  <th className="py-2 px-1 w-6 text-center">#</th>
                  <th className="py-2 px-1 min-w-[75px] sm:min-w-[100px]">المندوب</th>
                  <th className="py-2 px-0.5 text-center min-w-[60px] sm:min-w-[85px]">
                    <div className="flex flex-col items-center justify-center">
                      <span>ت. اليومي</span>
                      {isAdmin && !isRafatJamal && (
                        <span className="text-[7.5px] text-amber-500 font-normal">(تعديل)</span>
                      )}
                    </div>
                  </th>
                  <th className="py-2 px-0.5 text-center min-w-[60px] sm:min-w-[85px]">
                    <div className="flex flex-col items-center justify-center">
                      <span>ت. الكلي</span>
                      <span className="text-[7.5px] text-slate-400 font-normal">({workingDays}ي)</span>
                    </div>
                  </th>
                  <th className="py-2 px-0.5 text-center text-amber-700 dark:text-amber-400 font-black min-w-[60px] sm:min-w-[85px]">
                    <div className="flex flex-col items-center justify-center">
                      <span>المسموح</span>
                      <span className="text-[7.5px] font-normal">({allowedPercentage}%)</span>
                    </div>
                  </th>
                  <th className="py-2 px-0.5 text-center text-blue-700 dark:text-blue-400 font-black min-w-[60px] sm:min-w-[80px]">
                    <span>الراجع الحالي</span>
                  </th>
                  <th className="py-2 px-0.5 text-center min-w-[65px] sm:min-w-[90px]">الفرق</th>
                  <th className="py-2 px-0.5 text-center text-rose-700 dark:text-rose-400 font-black min-w-[65px] sm:min-w-[95px]">
                    <div className="flex flex-col items-center">
                      <span>الغرامات</span>
                      {isAdmin && (
                        <span className="text-[7.5px] text-slate-400 font-normal">
                          (+{penaltyAmountStep}ك لكل +{penaltyWeightStep}ك)
                        </span>
                      )}
                    </div>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-medium">
                {isLoading ? (
                  <tr>
                    <td colSpan={8} className="py-8 text-center text-slate-400">
                      <RefreshCw className="w-5 h-5 animate-spin mx-auto mb-2 text-emerald-500" />
                      <span>جاري تحميل البيانات...</span>
                    </td>
                  </tr>
                ) : allowedReturnsData.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-8 text-center text-slate-400 text-xs">
                      {sanitizedReturnsList.length === 0
                        ? 'يرجى تسجيل أو استيراد بيانات المرتجعات في الجدول أعلاه لحساب الراجع المسموح والغرامات.'
                        : 'لا توجد نتائج مطابقة لبحثك.'}
                    </td>
                  </tr>
                ) : (
                  allowedReturnsData.map((row, idx) => {
                    const isCurrentRep = loggedInRepName && normalizeArabic(row.delegateName) === normalizeArabic(loggedInRepName);
                    const hasPenalty = row.penaltyAmount > 0;

                    return (
                      <tr
                        key={row.id || idx}
                        className={`transition-colors ${
                          isCurrentRep
                            ? isDarkMode
                              ? 'bg-amber-950/30 hover:bg-amber-900/30 font-bold'
                              : 'bg-amber-50/70 hover:bg-amber-100/70 font-bold'
                            : hasPenalty
                            ? isDarkMode
                              ? 'bg-rose-950/20 hover:bg-rose-950/30'
                              : 'bg-rose-50/50 hover:bg-rose-100/60'
                            : idx % 2 === 0
                            ? isDarkMode
                              ? 'bg-slate-900'
                              : 'bg-white hover:bg-slate-50'
                            : isDarkMode
                            ? 'bg-slate-800/30 hover:bg-slate-800/60'
                            : 'bg-slate-50/70 hover:bg-slate-100/70'
                        }`}
                      >
                        <td className="py-2 px-1 text-center font-mono text-slate-400 text-[10px] sm:text-[11px]">
                          {idx + 1}
                        </td>
                        <td className="py-2 px-1.5 font-black text-slate-900 dark:text-white text-[11px] sm:text-xs">
                          <div className="flex items-center gap-1">
                            <User className="w-3 h-3 text-blue-500 shrink-0" />
                            <span className="truncate">{row.delegateName}</span>
                            {isCurrentRep && (
                              <span className="px-1 py-0.2 rounded text-[8px] font-bold bg-amber-100 dark:bg-amber-900 text-amber-700 dark:text-amber-300 shrink-0">
                                أنت
                              </span>
                            )}
                          </div>
                        </td>

                        {/* Daily Target with direct edit button */}
                        <td className="py-2 px-1 text-center font-mono font-bold text-[11px] sm:text-xs">
                          <div className="flex items-center justify-center gap-0.5">
                            {row.dailyTargetKg > 0 ? (
                              <span className="text-slate-900 dark:text-slate-100 font-black">
                                {formatWithCommas(row.dailyTargetKg)}
                              </span>
                            ) : (
                              <span className="text-slate-400 text-[10px] font-normal">—</span>
                            )}
                            {row.isCustomDaily && (
                              <span className="text-[8px] px-1 py-0.2 rounded bg-amber-100 dark:bg-amber-900/60 text-amber-800 dark:text-amber-300 font-sans font-bold" title="تاركت يومي ثابت">
                                ثابت
                              </span>
                            )}
                            {isAdmin && !isRafatJamal && (
                              <button
                                onClick={() =>
                                  setEditingDailyTargetDelegate({
                                    delegateName: row.delegateName,
                                    dailyTarget: row.dailyTargetKg,
                                  })
                                }
                                className="p-0.5 rounded text-slate-400 hover:text-amber-600 hover:bg-amber-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                                title="تعديل وتثبيت التاركت اليومي للمندوب"
                              >
                                <Pencil className="w-3 h-3 text-amber-500 hover:text-amber-600" />
                              </button>
                            )}
                          </div>
                        </td>

                        {/* Monthly Total Target */}
                        <td className="py-2 px-1 text-center font-mono font-bold text-[11px] sm:text-xs">
                          <span className="text-slate-900 dark:text-slate-100 font-black">
                            {formatWithCommas(row.monthlyTotalTargetKg)}
                          </span>
                        </td>

                        {/* Allowed Return Weight */}
                        <td className="py-2 px-1 text-center font-mono font-black text-amber-700 dark:text-amber-400 text-[11px] sm:text-xs">
                          {formatWithCommas(row.allowedReturnKg)}
                        </td>

                        {/* Actual Return Weight from table above */}
                        <td className="py-2 px-1 text-center font-mono font-black text-blue-700 dark:text-blue-400 text-[11px] sm:text-xs">
                          {formatWeight(row.actualReturnKg)}
                        </td>

                        {/* Difference from Allowed */}
                        <td className="py-2 px-1 text-center font-mono text-[10px] sm:text-xs">
                          {row.diffKg <= 0 ? (
                            <span className="inline-block px-1.5 py-0.5 rounded bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 font-bold border border-emerald-200 dark:border-emerald-800/60 whitespace-nowrap">
                              متبقي {formatWeight(Math.abs(row.diffKg))}
                            </span>
                          ) : (
                            <span className={`inline-block px-1.5 py-0.5 rounded font-bold border whitespace-nowrap ${
                              row.diffKg >= penaltyWeightStep
                                ? 'bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border-rose-300 dark:border-rose-800'
                                : 'bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border-amber-300 dark:border-amber-800'
                            }`}>
                              +{formatWeight(row.diffKg)} زيادة
                            </span>
                          )}
                        </td>

                        {/* Penalties Column */}
                        <td className="py-2 px-1 text-center">
                          {hasPenalty ? (
                            <span className="inline-block px-1.5 py-0.5 rounded-lg text-[10px] sm:text-xs font-black font-mono bg-rose-600 text-white shadow-xs whitespace-nowrap">
                              {formatWithCommas(row.penaltyAmount)} د.ع
                            </span>
                          ) : (
                            <span className="text-[10px] text-slate-400 font-mono">
                              0
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>

              {/* Table Footer: Totals */}
              {allowedReturnsData.length > 0 && (
                <tfoot className={`font-black border-t-2 text-[10px] sm:text-xs ${
                  isDarkMode ? 'bg-slate-800 text-white border-slate-700' : 'bg-slate-100 text-slate-900 border-slate-300'
                }`}>
                  <tr>
                    <td colSpan={3} className="py-2.5 px-2 text-right">
                      {isAdminOrDataEntry
                        ? `المجموع (${allowedReturnsData.length}):`
                        : `المجموع:`}
                    </td>
                    <td className="py-2.5 px-1 text-center font-mono">
                      {formatWithCommas(totalMonthlyTargetSum)}
                    </td>
                    <td className="py-2.5 px-1 text-center font-mono text-amber-700 dark:text-amber-300">
                      {formatWithCommas(totalAllowedReturnSum)}
                    </td>
                    <td className="py-2.5 px-1 text-center font-mono text-blue-700 dark:text-blue-300">
                      {formatWeight(totalActualReturnSum)}
                    </td>
                    <td className="py-2.5 px-1 text-center text-[10px] text-slate-400">
                      —
                    </td>
                    <td className="py-2.5 px-1 text-center font-mono font-black text-rose-600 dark:text-rose-400">
                      {totalPenaltiesSum > 0 ? `${formatWithCommas(totalPenaltiesSum)} د.ع` : '0'}
                    </td>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>

          {/* Explanatory Box - Admin Only */}
          {isAdmin && !isRafatJamal && (
            <div className={`p-2.5 sm:p-3.5 rounded-xl border text-[10.5px] sm:text-xs space-y-1.5 ${
              isDarkMode ? 'bg-slate-800/40 border-slate-700/60 text-slate-300' : 'bg-slate-50 border-slate-200 text-slate-700'
            }`}>
              <div className="font-black text-slate-900 dark:text-white flex items-center gap-1.5">
                <Info className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-blue-500 shrink-0" />
                <span>قواعد احتساب جدول الراجع المسموح وغراماته:</span>
              </div>
              <ul className="list-disc list-inside space-y-1 text-[10px] sm:text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
                <li>
                  <strong className="text-slate-800 dark:text-slate-200">التاركت اليومي:</strong> يدخله الأدمن لكل مندوب بشكل ثابت بالضغط على زر القلم (✏️)، ويبقى محفوظاً وثابتاً لحين تغييره مرة ثانية (مفصول تماماً عن التقرير 11).
                </li>
                <li>
                  <strong className="text-slate-800 dark:text-slate-200">التاركت الكلي:</strong> حاصل ضرب التاركت اليومي للمندوب في عدد أيام العمل بالشهر ({workingDays} يوم).
                </li>
                <li>
                  <strong className="text-slate-800 dark:text-slate-200">الوزن الراجع المسموح:</strong> يحسب تلقائياً بنسبة {allowedPercentage}% من التاركت الكلي الشهري (التاركت الشهري × {allowedPercentage}%).
                </li>
                <li>
                  <strong className="text-slate-800 dark:text-slate-200">الوزن الراجع لحد الآن:</strong> محسوب ومأخوذ تلقائياً من جدول ملخص المرتجعات الشهري أعلاه.
                </li>
                <li>
                  <strong className="text-slate-800 dark:text-slate-200">سطر الغرامات:</strong> عندما يزيد الراجع بمقدار {penaltyWeightStep} كيلو فوق التاركت المسموح تضاف غرامة {penaltyAmountStep} آلاف د.ع، وعندما يزيد {penaltyWeightStep * 2} كيلو تضاف {penaltyAmountStep} آلاف أخرى فوق القديمة (تصبح {penaltyAmountStep * 2} ألف د.ع)، وتزداد {penaltyAmountStep} آلاف مع كل {penaltyWeightStep} كيلو إضافية.
                </li>
              </ul>
            </div>
          )}
        </div>

        {/* Footer Stamp on Image / Table */}
      </div>

      {/* MODAL: Manual Add Item */}
      {showAddModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-in fade-in duration-200" onClick={() => setShowAddModal(false)}>
          <div className={`p-6 rounded-3xl shadow-2xl w-full max-w-md border space-y-4 ${
            isDarkMode ? 'bg-slate-900 border-slate-700 text-white' : 'bg-white border-slate-200 text-slate-900'
          }`} onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-slate-800">
              <h3 className="font-black text-base flex items-center gap-2">
                <Plus className="w-5 h-5 text-emerald-500" />
                <span>إضافة سجل مرتجع جديد</span>
              </h3>
              <button onClick={() => setShowAddModal(false)} className="p-1 rounded-xl text-slate-400 hover:text-slate-600">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3 text-xs font-bold">
              <div>
                <label className="text-slate-500 dark:text-slate-400 mb-1 block">اسم المندوب:</label>
                <input
                  type="text"
                  placeholder="مثال: أحمد محمد"
                  value={newEntry.delegateName}
                  onChange={(e) => setNewEntry({ ...newEntry, delegateName: e.target.value })}
                  className={`w-full p-2.5 rounded-xl border outline-none ${
                    isDarkMode ? 'bg-slate-800 border-slate-700' : 'bg-slate-50 border-slate-300'
                  }`}
                />
              </div>

              <div>
                <label className="text-slate-500 dark:text-slate-400 mb-1 block">عدد المحلات خلال الشهر:</label>
                <input
                  type="number"
                  min="0"
                  placeholder="0"
                  value={newEntry.shopsCount}
                  onChange={(e) => setNewEntry({ ...newEntry, shopsCount: parseInt(e.target.value) || 0 })}
                  className={`w-full p-2.5 rounded-xl border font-mono outline-none ${
                    isDarkMode ? 'bg-slate-800 border-slate-700' : 'bg-slate-50 border-slate-300'
                  }`}
                />
              </div>

              <div>
                <label className="text-slate-500 dark:text-slate-400 mb-1 block">الوزن الراجع للشهري (كغم):</label>
                <input
                  type="number"
                  step="0.001"
                  min="0"
                  placeholder="0.000"
                  value={newEntry.monthlyReturnedWeightKg}
                  onChange={(e) => setNewEntry({ ...newEntry, monthlyReturnedWeightKg: parseFloat(e.target.value) || 0 })}
                  className={`w-full p-2.5 rounded-xl border font-mono outline-none ${
                    isDarkMode ? 'bg-slate-800 border-slate-700' : 'bg-slate-50 border-slate-300'
                  }`}
                />
              </div>
            </div>

            <div className="flex gap-2 pt-2">
              <button
                onClick={() => setShowAddModal(false)}
                className={`flex-1 py-2.5 rounded-xl font-bold border transition-colors ${
                  isDarkMode ? 'bg-slate-800 text-slate-300 border-slate-700' : 'bg-slate-100 text-slate-700 border-slate-200'
                }`}
              >
                إلغاء
              </button>
              <button
                onClick={handleAddManualRow}
                className="flex-1 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white font-black rounded-xl shadow-md transition-all flex items-center justify-center gap-1.5"
              >
                <Plus className="w-4 h-4" />
                <span>إضافة السجل</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: Manual Add Shop Return Row */}
      {showAddShopModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-in fade-in duration-200" onClick={() => setShowAddShopModal(false)}>
          <div className={`p-6 rounded-3xl shadow-2xl w-full max-w-md border space-y-4 ${
            isDarkMode ? 'bg-slate-900 border-slate-700 text-white' : 'bg-white border-slate-200 text-slate-900'
          }`} onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-slate-800">
              <h3 className="font-black text-base flex items-center gap-2">
                <Store className="w-5 h-5 text-purple-500" />
                <span>إضافة مرتجع محل جديد</span>
              </h3>
              <button onClick={() => setShowAddShopModal(false)} className="p-1 rounded-xl text-slate-400 hover:text-slate-600">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3 text-xs font-bold">
              <div>
                <label className="text-slate-500 dark:text-slate-400 mb-1 block">اسم المندوب:</label>
                <input
                  type="text"
                  placeholder="مثال: أحمد محمد"
                  value={newShopEntry.delegateName}
                  onChange={(e) => setNewShopEntry({ ...newShopEntry, delegateName: e.target.value })}
                  className={`w-full p-2.5 rounded-xl border outline-none ${
                    isDarkMode ? 'bg-slate-800 border-slate-700' : 'bg-slate-50 border-slate-300'
                  }`}
                />
              </div>

              <div>
                <label className="text-slate-500 dark:text-slate-400 mb-1 block">اسم المحل:</label>
                <input
                  type="text"
                  placeholder="مثال: أسواق النور"
                  value={newShopEntry.shopName}
                  onChange={(e) => setNewShopEntry({ ...newShopEntry, shopName: e.target.value })}
                  className={`w-full p-2.5 rounded-xl border outline-none ${
                    isDarkMode ? 'bg-slate-800 border-slate-700' : 'bg-slate-50 border-slate-300'
                  }`}
                />
              </div>

              <div>
                <label className="text-slate-500 dark:text-slate-400 mb-1 block">وزن الراجع من المحل (كغم):</label>
                <input
                  type="number"
                  step="0.1"
                  min="0"
                  placeholder="0"
                  value={newShopEntry.returnedWeightKg}
                  onChange={(e) => setNewShopEntry({ ...newShopEntry, returnedWeightKg: parseFloat(e.target.value) || 0 })}
                  className={`w-full p-2.5 rounded-xl border font-mono outline-none ${
                    isDarkMode ? 'bg-slate-800 border-slate-700' : 'bg-slate-50 border-slate-300'
                  }`}
                />
              </div>
            </div>

            <div className="flex gap-2 pt-2">
              <button
                onClick={() => setShowAddShopModal(false)}
                className={`flex-1 py-2.5 rounded-xl font-bold border transition-colors ${
                  isDarkMode ? 'bg-slate-800 text-slate-300 border-slate-700' : 'bg-slate-100 text-slate-700 border-slate-200'
                }`}
              >
                إلغاء
              </button>
              <button
                onClick={handleAddManualShopRow}
                className="flex-1 py-2.5 bg-purple-600 hover:bg-purple-700 text-white font-black rounded-xl shadow-md transition-all flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>إضافة المحل</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: Edit Delegate Daily Target (Admin Only) */}
      {isAdmin && editingDailyTargetDelegate && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-in fade-in duration-200" onClick={() => setEditingDailyTargetDelegate(null)}>
          <div className={`p-6 rounded-3xl shadow-2xl w-full max-w-md border space-y-4 ${
            isDarkMode ? 'bg-slate-900 border-slate-700 text-white' : 'bg-white border-slate-200 text-slate-900'
          }`} onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-slate-800">
              <h3 className="font-black text-base flex items-center gap-2">
                <Pencil className="w-5 h-5 text-amber-500" />
                <span>تحديد التاركت اليومي الثابت للمندوب</span>
              </h3>
              <button
                onClick={() => setEditingDailyTargetDelegate(null)}
                className="p-1 rounded-xl text-slate-400 hover:text-slate-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3 text-xs font-bold">
              <div className="p-3 rounded-xl bg-slate-100 dark:bg-slate-800/60 space-y-1.5 border border-slate-200 dark:border-slate-700">
                <div className="flex justify-between items-center">
                  <span className="text-slate-500 dark:text-slate-400">اسم المندوب:</span>
                  <span className="font-black text-slate-900 dark:text-white text-sm">{editingDailyTargetDelegate.delegateName}</span>
                </div>
                <div className="flex justify-between items-center">
                  <span className="text-slate-500 dark:text-slate-400">أيام العمل في الشهر:</span>
                  <span className="font-mono text-slate-700 dark:text-slate-300">{workingDays} يوم</span>
                </div>
              </div>

              <div>
                <label className="text-slate-500 dark:text-slate-400 mb-1.5 block">
                  التاركت اليومي (كغم) - يدخله الأدمن ويبقى ثابتاً:
                </label>
                <input
                  type="number"
                  step="0.1"
                  min="0"
                  autoFocus
                  value={editingDailyTargetDelegate.dailyTarget || ''}
                  onChange={(e) =>
                    setEditingDailyTargetDelegate({
                      ...editingDailyTargetDelegate,
                      dailyTarget: parseFloat(e.target.value) || 0,
                    })
                  }
                  placeholder="0.0"
                  className={`w-full p-2.5 rounded-xl border font-mono outline-none text-base font-black ${
                    isDarkMode ? 'bg-slate-800 border-slate-700 text-white' : 'bg-slate-50 border-slate-300 text-slate-900'
                  }`}
                />
                <div className="mt-2 p-2.5 rounded-xl bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200/60 dark:border-amber-900/40 text-[11px] text-amber-900 dark:text-amber-200 space-y-1">
                  <p>
                    • التاركت الكلي الشهري ({workingDays} يوم): <strong className="font-mono font-black">{formatWithCommas(Math.round(((editingDailyTargetDelegate.dailyTarget || 0) * workingDays) ))} كغم</strong>
                  </p>
                  <p>
                    • الراجع المسموح ({allowedPercentage}%): <strong className="font-mono font-black">{formatWithCommas(Number((((editingDailyTargetDelegate.dailyTarget || 0) * workingDays) * (allowedPercentage / 100)).toFixed(0)))} كغم</strong>
                  </p>
                </div>
              </div>
            </div>

            <div className="flex flex-col gap-2 pt-2">
              <div className="flex gap-2">
                <button
                  onClick={() => setEditingDailyTargetDelegate(null)}
                  className={`flex-1 py-2.5 rounded-xl font-bold border transition-colors ${
                    isDarkMode ? 'bg-slate-800 text-slate-300 border-slate-700' : 'bg-slate-100 text-slate-700 border-slate-200'
                  }`}
                >
                  إلغاء
                </button>
                <button
                  onClick={() =>
                    handleSaveDailyTarget(editingDailyTargetDelegate.delegateName, editingDailyTargetDelegate.dailyTarget)
                  }
                  className="flex-1 py-2.5 bg-amber-600 hover:bg-amber-700 text-white font-black rounded-xl shadow-md transition-all flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>حفظ وتثبيت التاركت</span>
                </button>
              </div>

              {dailyTargets[editingDailyTargetDelegate.delegateName] !== undefined && (
                <button
                  onClick={() => handleResetDelegateDailyTarget(editingDailyTargetDelegate.delegateName)}
                  className="w-full py-2 text-xs font-bold text-slate-500 hover:text-rose-600 dark:text-slate-400 hover:underline flex items-center justify-center gap-1 cursor-pointer"
                >
                  <RefreshCw className="w-3 h-3" />
                  <span>إلغاء التثبيت واستعادة التلقائي</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
