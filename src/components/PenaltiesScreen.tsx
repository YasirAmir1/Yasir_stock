import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { useSales, isExcludedReportDelegate } from '../context/SalesContext';
import { db } from '../lib/firebase';
import { collection, doc, setDoc, deleteDoc, query, orderBy, limit } from 'firebase/firestore';
import { safeOnSnapshot, cleanFirestoreData, logFirestoreErrorGracefully } from '../lib/firestoreUtils';
import { DelegatePenalty } from '../types';
import { formatWithCommas, parseArabicNumber } from '../utils/numberUtils';
import { showConfirm, showAlert } from '../utils/dialogService';
import { safeSetItem } from '../utils/safeStorage';
import * as XLSX from 'xlsx';
import {
  Gavel,
  Plus,
  Search,
  Calendar,
  Clock,
  Coins,
  User,
  Pencil,
  Trash2,
  X,
  FileSpreadsheet,
  Filter,
  ArrowUpDown,
  AlertCircle,
  CheckCircle2,
  FileText,
  Users,
  ShieldCheck,
  Award,
} from 'lucide-react';
import { DelegateEvaluationSection } from './DelegateEvaluationSection';

enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
}

interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
}

const PENALTIES_COLLECTION = 'delegate_penalties';
const PENALTIES_CACHE_KEY = 'app_delegate_penalties_v1';

const normalizeArabic = (text: any): string => {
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

const getBaghdadTodayDateStr = (): string => {
  try {
    return new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Baghdad' });
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
};

const getBaghdadCurrentTimeStr = (): string => {
  try {
    return new Date().toLocaleTimeString('en-GB', {
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
      timeZone: 'Asia/Baghdad',
    });
  } catch {
    const now = new Date();
    return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  }
};

const getArabicWeekdayFromDateStr = (dateStr: string): string => {
  if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return '';
  try {
    const date = new Date(`${dateStr}T12:00:00Z`);
    const day = new Intl.DateTimeFormat('ar-IQ', { weekday: 'long', timeZone: 'UTC' }).format(date);
    const mapping: Record<string, string> = {
      الاثنين: 'الإثنين',
      الاحد: 'الأحد',
      الاربعاء: 'الأربعاء',
    };
    return mapping[day] || day;
  } catch {
    return '';
  }
};

const formatDateDisplay = (dateStr: string): string => {
  if (!dateStr) return '—';
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
  if (match) {
    return `${match[3]}/${match[2]}/${match[1]}`;
  }
  return dateStr;
};

const formatTimeDisplay = (timeStr: string): string => {
  if (!timeStr) return '—';
  const trimmed = timeStr.trim();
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

const normalizeTimeForInput = (timeStr: string): string => {
  if (!timeStr) return getBaghdadCurrentTimeStr();
  const trimmed = timeStr.trim();
  if (/^\d{2}:\d{2}$/.test(trimmed)) return trimmed;
  const match12 = /^(\d{1,2}):(\d{2})\s*(AM|PM)$/i.exec(trimmed);
  if (match12) {
    let h = parseInt(match12[1], 10);
    const m = match12[2];
    const p = match12[3].toUpperCase();
    if (p === 'PM' && h < 12) h += 12;
    if (p === 'AM' && h === 12) h = 0;
    return `${String(h).padStart(2, '0')}:${m}`;
  }
  return trimmed.slice(0, 5);
};

const getMonthNameArabic = (monthKey: string): string => {
  if (!/^\d{4}-\d{2}$/.test(monthKey)) return monthKey;
  const [year, month] = monthKey.split('-');
  const monthNames = [
    'كانون الثاني (1)',
    'شباط (2)',
    'آذار (3)',
    'نيسان (4)',
    'أيار (5)',
    'حزيران (6)',
    'تموز (7)',
    'آب (8)',
    'أيلول (9)',
    'تشرين الأول (10)',
    'تشرين الثاني (11)',
    'كانون الأول (12)',
  ];
  const idx = parseInt(month, 10) - 1;
  return `${monthNames[idx] || month} - ${year}`;
};

type SortMode = 'newest' | 'oldest' | 'highest_amount' | 'lowest_amount';

interface PenaltyFormState {
  delegateName: string;
  penaltyDate: string;
  penaltyTime: string;
  amountText: string;
  negativePoints: number;
  reason: string;
  notes: string;
}

export const PenaltiesScreen: React.FC = () => {
  const {
    currentUser,
    isDarkMode,
    delegatesList = [],
    delegateAccounts = [],
    addToast,
  } = useSales();

  // Role detection consistent with App.tsx
  const isDataEntryUser = Boolean(
    currentUser?.role === 'dataEntry' ||
      currentUser?.username?.toLowerCase() === 'rafatdata' ||
      currentUser?.roleName?.includes('مدخل') ||
      currentUser?.name?.includes('مدخل') ||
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

  const isStrictAdmin = Boolean(
    (currentUser?.isAdmin || currentUser?.name === 'الأدمن') &&
      !isDataEntryUser &&
      !isSauceUser
  );

  const loggedInRepName = (currentUser?.delegateName || currentUser?.name || '').trim();

  // Available delegates list for Admin dropdown
  const availableDelegates = useMemo(() => {
    const map = new Map<string, { name: string; code?: string }>();
    const addCandidate = (name?: string, code?: string) => {
      const cleanName = String(name || '').trim();
      if (!cleanName || isExcludedReportDelegate(cleanName)) return;
      const key = normalizeArabic(cleanName);
      if (!key) return;
      if (!map.has(key)) {
        map.set(key, { name: cleanName, code: code ? String(code).trim() : undefined });
      } else if (code && !map.get(key)?.code) {
        map.set(key, { name: map.get(key)!.name, code: String(code).trim() });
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
      addCandidate(acc.delegateName, acc.delegateCode);
    });

    return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name, 'ar'));
  }, [delegatesList, delegateAccounts]);

  // Strict per-delegate matching check
  const isDelegateMatchingCurrentUser = useCallback(
    (penaltyDelegateName: string, penaltyDelegateCode?: string): boolean => {
      if (!currentUser) return false;

      // 1. Match by delegateCode if both sides have a code
      const userAccountByUsername = currentUser.username
        ? delegateAccounts.find(
            (a) => a.username?.toLowerCase() === currentUser.username?.toLowerCase()
          )
        : undefined;
      const userCode = String(
        currentUser.delegateCode || userAccountByUsername?.delegateCode || ''
      )
        .trim()
        .toLowerCase();
      const rowCode = String(penaltyDelegateCode || '').trim().toLowerCase();
      if (userCode && rowCode && userCode === rowCode) {
        return true;
      }

      // 2. Match by normalized delegate name
      const normRow = normalizeArabic(penaltyDelegateName);
      if (!normRow) return false;

      const candidates = [
        loggedInRepName,
        currentUser.name,
        currentUser.delegateName,
        currentUser.username,
        userAccountByUsername?.delegateName,
      ].filter(Boolean) as string[];

      for (const c of candidates) {
        const normC = normalizeArabic(c);
        if (!normC) continue;
        if (normRow === normC) return true;

        const cleanRow = normRow.replace(/^(مندوب|المندوب)\s+/, '').trim();
        const cleanC = normC.replace(/^(مندوب|المندوب)\s+/, '').trim();
        if (cleanRow && cleanC) {
          if (cleanRow === cleanC) return true;
          if (cleanRow.length >= 4 && cleanC.length >= 4) {
            if (cleanRow.includes(cleanC) || cleanC.includes(cleanRow)) return true;
          }
        }
      }

      return false;
    },
    [currentUser, loggedInRepName, delegateAccounts]
  );

  // State: penalties records
  const [rawPenalties, setRawPenalties] = useState<DelegatePenalty[]>(() => {
    try {
      const cached = localStorage.getItem(PENALTIES_CACHE_KEY);
      if (cached) {
        const parsed = JSON.parse(cached);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {}
    return [];
  });
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [activeSubTab, setActiveSubTab] = useState<'evaluation' | 'penalties'>('evaluation');

  // Filters & sorting
  const [searchTerm, setSearchTerm] = useState<string>('');
  const [selectedDelegateFilter, setSelectedDelegateFilter] = useState<string>('ALL');
  const [selectedMonth, setSelectedMonth] = useState<string>('ALL');
  const [sortMode, setSortMode] = useState<SortMode>('newest');

  // Add / Edit Modal State (Admin only)
  const [isModalOpen, setIsModalOpen] = useState<boolean>(false);
  const [editingPenalty, setEditingPenalty] = useState<DelegatePenalty | null>(null);
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [formState, setFormState] = useState<PenaltyFormState>({
    delegateName: '',
    penaltyDate: getBaghdadTodayDateStr(),
    penaltyTime: getBaghdadCurrentTimeStr(),
    amountText: '',
    negativePoints: 1,
    reason: '',
    notes: '',
  });

  const handleFirestoreError = useCallback(
    (error: unknown, operationType: OperationType, path: string | null) => {
      const errInfo: FirestoreErrorInfo = {
        error: error instanceof Error ? error.message : String(error),
        operationType,
        path,
      };
      logFirestoreErrorGracefully(error, `PenaltiesScreen-${operationType}`);
      console.error('Firestore Error:', JSON.stringify(errInfo));
    },
    []
  );

  // Live Firestore Listener
  useEffect(() => {
    setIsLoading(true);
    setLoadError(null);
    const penaltiesQuery = query(
      collection(db, PENALTIES_COLLECTION),
      orderBy('createdAt', 'desc'),
      limit(300)
    );

    const unsubscribe = safeOnSnapshot(
      penaltiesQuery,
      (snapshot: any) => {
        const items: DelegatePenalty[] = [];
        snapshot.forEach((docSnap: any) => {
          const data = docSnap.data() || {};
          const penaltyDate = String(data.penaltyDate || '').trim() || getBaghdadTodayDateStr();
          items.push({
            id: docSnap.id,
            delegateName: String(data.delegateName || '').trim(),
            delegateCode: data.delegateCode ? String(data.delegateCode).trim() : undefined,
            penaltyDate,
            penaltyDay:
              String(data.penaltyDay || '').trim() || getArabicWeekdayFromDateStr(penaltyDate),
            penaltyTime: String(data.penaltyTime || '').trim() || '12:00',
            amount: Number(data.amount) || 0,
            negativePoints:
              data.negativePoints !== undefined && !isNaN(Number(data.negativePoints))
                ? Math.max(0, Math.round(Number(data.negativePoints)))
                : 1,
            reason: String(data.reason || '').trim(),
            notes: data.notes ? String(data.notes).trim() : undefined,
            createdBy: String(data.createdBy || 'الأدمن'),
            createdAt: Number(data.createdAt) || Date.now(),
            updatedAt: Number(data.updatedAt) || Number(data.createdAt) || Date.now(),
          });
        });

        setRawPenalties(items);
        safeSetItem(PENALTIES_CACHE_KEY, JSON.stringify(items));
        setLoadError(null);
        setIsLoading(false);
      },
      (err: any) => {
        handleFirestoreError(err, OperationType.LIST, PENALTIES_COLLECTION);
        setLoadError('تعذر مزامنة بيانات الغرامات حالياً؛ يتم عرض النسخة المحفوظة مؤقتاً.');
        setIsLoading(false);
      },
      'PenaltiesScreen-list'
    );

    return () => unsubscribe();
  }, [handleFirestoreError]);

  // Scoped Penalties: Admin sees all, Delegate sees ONLY their own
  const scopedPenalties = useMemo(() => {
    if (isStrictAdmin) {
      return rawPenalties;
    }
    if (isDataEntryUser || isSauceUser) {
      return rawPenalties.filter((p) =>
        isDelegateMatchingCurrentUser(p.delegateName, p.delegateCode)
      );
    }
    return rawPenalties.filter((p) =>
      isDelegateMatchingCurrentUser(p.delegateName, p.delegateCode)
    );
  }, [
    rawPenalties,
    isStrictAdmin,
    isDataEntryUser,
    isSauceUser,
    isDelegateMatchingCurrentUser,
  ]);

  // Available months from scoped penalties + current Baghdad month
  const currentMonthKey = useMemo(() => getBaghdadTodayDateStr().slice(0, 7), []);
  const availableMonths = useMemo(() => {
    const months = new Set<string>([currentMonthKey]);
    scopedPenalties.forEach((p) => {
      if (p.penaltyDate && p.penaltyDate.length >= 7) {
        months.add(p.penaltyDate.slice(0, 7));
      }
    });
    return Array.from(months).sort((a, b) => b.localeCompare(a));
  }, [scopedPenalties, currentMonthKey]);

  // Apply UI filters & sorting
  const filteredPenalties = useMemo(() => {
    const normSearch = normalizeArabic(searchTerm);
    const normDelegateFilter = normalizeArabic(selectedDelegateFilter);

    const list = scopedPenalties.filter((item) => {
      if (selectedMonth !== 'ALL') {
        const itemMonth = (item.penaltyDate || '').slice(0, 7);
        if (itemMonth !== selectedMonth) return false;
      }

      if (isStrictAdmin && selectedDelegateFilter !== 'ALL') {
        if (normalizeArabic(item.delegateName) !== normDelegateFilter) return false;
      }

      if (normSearch) {
        const haystack = [
          item.reason,
          item.penaltyDay,
          item.penaltyDate,
          item.notes,
          isStrictAdmin ? item.delegateName : '',
          isStrictAdmin ? item.delegateCode : '',
        ]
          .map(normalizeArabic)
          .join(' ');
        if (!haystack.includes(normSearch)) return false;
      }

      return true;
    });

    const sorted = [...list];
    sorted.sort((a, b) => {
      if (sortMode === 'highest_amount') {
        return (b.amount || 0) - (a.amount || 0);
      }
      if (sortMode === 'lowest_amount') {
        return (a.amount || 0) - (b.amount || 0);
      }
      const keyA = `${a.penaltyDate || ''}T${normalizeTimeForInput(a.penaltyTime)}`;
      const keyB = `${b.penaltyDate || ''}T${normalizeTimeForInput(b.penaltyTime)}`;
      if (keyA !== keyB) {
        return sortMode === 'oldest' ? keyA.localeCompare(keyB) : keyB.localeCompare(keyA);
      }
      return sortMode === 'oldest'
        ? (a.createdAt || 0) - (b.createdAt || 0)
        : (b.createdAt || 0) - (a.createdAt || 0);
    });

    return sorted;
  }, [scopedPenalties, selectedMonth, selectedDelegateFilter, searchTerm, sortMode, isStrictAdmin]);

  // KPI Metrics (computed over filteredPenalties for instant insight, plus current month)
  const kpiStats = useMemo(() => {
    const totalCount = filteredPenalties.length;
    const totalAmount = filteredPenalties.reduce((sum, p) => sum + (Number(p.amount) || 0), 0);
    const uniqueDelegates = new Set(
      filteredPenalties.map((p) => normalizeArabic(p.delegateName)).filter(Boolean)
    ).size;

    const currentMonthItems = scopedPenalties.filter(
      (p) => (p.penaltyDate || '').slice(0, 7) === currentMonthKey
    );
    const currentMonthCount = currentMonthItems.length;
    const currentMonthAmount = currentMonthItems.reduce(
      (sum, p) => sum + (Number(p.amount) || 0),
      0
    );

    return {
      totalCount,
      totalAmount,
      uniqueDelegates,
      currentMonthCount,
      currentMonthAmount,
    };
  }, [filteredPenalties, scopedPenalties, currentMonthKey]);

  // Admin: per-delegate summary chips (for selected month)
  const adminDelegateSummary = useMemo(() => {
    if (!isStrictAdmin) return [];
    const grouped = new Map<
      string,
      { delegateName: string; count: number; totalAmount: number }
    >();
    scopedPenalties.forEach((p) => {
      if (selectedMonth !== 'ALL' && (p.penaltyDate || '').slice(0, 7) !== selectedMonth) {
        return;
      }
      const key = normalizeArabic(p.delegateName);
      if (!key) return;
      const prev = grouped.get(key);
      if (prev) {
        prev.count += 1;
        prev.totalAmount += Number(p.amount) || 0;
      } else {
        grouped.set(key, {
          delegateName: p.delegateName,
          count: 1,
          totalAmount: Number(p.amount) || 0,
        });
      }
    });
    return Array.from(grouped.values()).sort((a, b) => b.totalAmount - a.totalAmount);
  }, [scopedPenalties, selectedMonth, isStrictAdmin]);

  // Modal handlers
  const closeModal = useCallback(() => {
    if (isSaving) return;
    setIsModalOpen(false);
    setEditingPenalty(null);
    setFormError(null);
  }, [isSaving]);

  useEffect(() => {
    if (!isModalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        closeModal();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isModalOpen, closeModal]);

  const openAddModal = () => {
    if (!isStrictAdmin) return;
    const defaultDelegate =
      selectedDelegateFilter !== 'ALL'
        ? selectedDelegateFilter
        : availableDelegates[0]?.name || '';
    setEditingPenalty(null);
    setFormError(null);
    setFormState({
      delegateName: defaultDelegate,
      penaltyDate: getBaghdadTodayDateStr(),
      penaltyTime: getBaghdadCurrentTimeStr(),
      amountText: '',
      negativePoints: 1,
      reason: '',
      notes: '',
    });
    setIsModalOpen(true);
  };

  const openEditModal = (penalty: DelegatePenalty) => {
    if (!isStrictAdmin) return;
    setEditingPenalty(penalty);
    setFormError(null);
    setFormState({
      delegateName: penalty.delegateName,
      penaltyDate: penalty.penaltyDate || getBaghdadTodayDateStr(),
      penaltyTime: normalizeTimeForInput(penalty.penaltyTime),
      amountText: String(penalty.amount || ''),
      negativePoints:
        penalty.negativePoints !== undefined && !isNaN(Number(penalty.negativePoints))
          ? Math.max(1, Math.round(Number(penalty.negativePoints)))
          : 1,
      reason: penalty.reason || '',
      notes: penalty.notes || '',
    });
    setIsModalOpen(true);
  };

  const handleSavePenalty = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isStrictAdmin || isSaving) return;

    const cleanDelegate = formState.delegateName.trim();
    const cleanDate = formState.penaltyDate.trim();
    const cleanTime = formState.penaltyTime.trim();
    const numericAmount = Math.round(parseArabicNumber(formState.amountText));
    const cleanReason = formState.reason.trim();
    const cleanNotes = formState.notes.trim();

    if (!cleanDelegate) {
      setFormError('يرجى اختيار اسم المندوب.');
      return;
    }
    if (!cleanDate) {
      setFormError('يرجى تحديد تاريخ الغرامة.');
      return;
    }
    if (!cleanTime) {
      setFormError('يرجى تحديد وقت الغرامة.');
      return;
    }
    if (!numericAmount || numericAmount <= 0) {
      setFormError('يرجى إدخال مبلغ غرامة صحيح أكبر من صفر.');
      return;
    }
    if (!cleanReason) {
      setFormError('يرجى كتابة سبب الغرامة.');
      return;
    }

    setFormError(null);
    setIsSaving(true);

    try {
      const now = Date.now();
      const matchedDelegate = availableDelegates.find(
        (d) => normalizeArabic(d.name) === normalizeArabic(cleanDelegate)
      );
      const matchedAcc = delegateAccounts.find(
        (a) => normalizeArabic(a.delegateName) === normalizeArabic(cleanDelegate)
      );
      const delegateCode = matchedDelegate?.code || matchedAcc?.delegateCode;

      const penaltyId =
        editingPenalty?.id || `pen_${now}_${Math.random().toString(36).slice(2, 7)}`;
      const penaltyDay = getArabicWeekdayFromDateStr(cleanDate) || '—';
      const deductedNegativePoints = Math.max(
        1,
        Math.min(20, Math.round(Number(formState.negativePoints) || 1))
      );

      const payload: DelegatePenalty = cleanFirestoreData({
        id: penaltyId,
        delegateName: cleanDelegate,
        delegateCode: delegateCode || undefined,
        penaltyDate: cleanDate,
        penaltyDay,
        penaltyTime: cleanTime,
        amount: numericAmount,
        negativePoints: deductedNegativePoints,
        reason: cleanReason,
        notes: cleanNotes || undefined,
        createdBy: editingPenalty?.createdBy || currentUser?.name || 'الأدمن',
        createdAt: editingPenalty?.createdAt || now,
        updatedAt: now,
      });

      // Optimistic local update
      setRawPenalties((prev) => {
        const next = editingPenalty
          ? prev.map((p) => (p.id === penaltyId ? payload : p))
          : [payload, ...prev];
        safeSetItem(PENALTIES_CACHE_KEY, JSON.stringify(next));
        return next;
      });

      await setDoc(doc(db, PENALTIES_COLLECTION, penaltyId), payload, { merge: true });

      addToast({
        title: editingPenalty ? 'تم تعديل الغرامة' : 'تمت إضافة الغرامة وخصم النقاط',
        message: `تم ${editingPenalty ? 'تحديث' : 'تسجيل'} غرامة بمبلغ (${formatWithCommas(numericAmount)} د.ع) للمندوب "${cleanDelegate}" مع خصم (-${deductedNegativePoints}) نقطة سلبية من تقييمه تلقائياً.`,
        type: 'success',
      });

      setIsModalOpen(false);
      setEditingPenalty(null);
    } catch (err) {
      handleFirestoreError(
        err,
        editingPenalty ? OperationType.UPDATE : OperationType.CREATE,
        `${PENALTIES_COLLECTION}/${editingPenalty?.id || 'new'}`
      );
      await showAlert('حدث خطأ أثناء حفظ الغرامة في قاعدة البيانات. يرجى المحاولة مرة أخرى.', 'خطأ في الحفظ', 'danger');
    } finally {
      setIsSaving(false);
    }
  };

  const handleDeletePenalty = async (penalty: DelegatePenalty) => {
    if (!isStrictAdmin) return;
    const confirmed = await showConfirm(
      `هل أنت متأكد من حذف غرامة المندوب "${penalty.delegateName}" بمبلغ (${formatWithCommas(penalty.amount)} د.ع) بتاريخ (${formatDateDisplay(penalty.penaltyDate)})؟`,
      {
        title: 'تأكيد حذف الغرامة',
        variant: 'danger',
        confirmText: 'نعم، احذف الغرامة',
        cancelText: 'إلغاء',
      }
    );
    if (!confirmed) return;

    try {
      setRawPenalties((prev) => {
        const next = prev.filter((p) => p.id !== penalty.id);
        safeSetItem(PENALTIES_CACHE_KEY, JSON.stringify(next));
        return next;
      });

      await deleteDoc(doc(db, PENALTIES_COLLECTION, penalty.id));

      addToast({
        title: 'تم حذف الغرامة',
        message: `تم حذف الغرامة المسجلة على "${penalty.delegateName}" بنجاح.`,
        type: 'info',
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `${PENALTIES_COLLECTION}/${penalty.id}`);
      await showAlert('تعذر حذف الغرامة من قاعدة البيانات. يرجى المحاولة مجدداً.', 'خطأ في الحذف', 'danger');
    }
  };

  const handleExportExcel = () => {
    if (!isStrictAdmin || filteredPenalties.length === 0) return;
    const rows = filteredPenalties.map((p, idx) => ({
      'ت': idx + 1,
      'اسم المندوب': p.delegateName,
      'كود المندوب': p.delegateCode || '—',
      'اليوم': p.penaltyDay || getArabicWeekdayFromDateStr(p.penaltyDate),
      'التاريخ': formatDateDisplay(p.penaltyDate),
      'الوقت': formatTimeDisplay(p.penaltyTime),
      'مبلغ الغرامة (د.ع)': p.amount,
      'النقاط السلبية المخصومة': p.negativePoints ?? 1,
      'سبب الغرامة': p.reason,
      'ملاحظات': p.notes || '',
      'مسجلة بواسطة': p.createdBy || 'الأدمن',
    }));
    rows.push({
      'ت': '' as any,
      'اسم المندوب': 'الإجمالي',
      'كود المندوب': '',
      'اليوم': '',
      'التاريخ': '',
      'الوقت': '',
      'مبلغ الغرامة (د.ع)': kpiStats.totalAmount,
      'النقاط السلبية المخصومة': filteredPenalties.reduce(
        (sum, p) => sum + (p.negativePoints ?? 1),
        0
      ),
      'سبب الغرامة': `عدد الغرامات: ${kpiStats.totalCount}`,
      'ملاحظات': '',
      'مسجلة بواسطة': '',
    });

    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'الغرامات');
    XLSX.writeFile(wb, `سجل_الغرامات_${getBaghdadTodayDateStr()}.xlsx`);
  };

  const liveFormDay = useMemo(
    () => getArabicWeekdayFromDateStr(formState.penaltyDate),
    [formState.penaltyDate]
  );

  const liveFormAmount = useMemo(
    () => Math.round(parseArabicNumber(formState.amountText)),
    [formState.amountText]
  );

  return (
    <div className="max-w-7xl mx-auto px-2.5 sm:px-5 py-2.5 sm:py-4 space-y-2.5 sm:space-y-4 dir-rtl">
      {/* Page Header Card */}
      <div
        className={`rounded-2xl border p-3 sm:p-5 transition-colors ${
          isDarkMode
            ? 'bg-slate-900 border-slate-800 text-slate-100'
            : 'bg-white border-slate-200 text-slate-900 shadow-xs'
        }`}
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 sm:gap-3">
          <div className="flex items-center sm:items-start gap-2.5 sm:gap-3">
            <div
              className={`w-9 h-9 sm:w-11 sm:h-11 rounded-xl sm:rounded-2xl flex items-center justify-center shrink-0 border ${
                isDarkMode
                  ? 'bg-emerald-950/70 border-emerald-500/30 text-emerald-400'
                  : 'bg-emerald-50 border-emerald-200 text-emerald-600'
              }`}
            >
              <Award className="w-4.5 h-4.5 sm:w-5 sm:h-5" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-base sm:text-xl font-black tracking-tight">
                  {isStrictAdmin ? 'صفحة التقييم والغرامات' : 'سجل التقييم الخاص بي'}
                </h2>
                <span
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[10px] sm:text-[11px] font-black border ${
                    isStrictAdmin
                      ? isDarkMode
                        ? 'bg-amber-950/60 border-amber-500/30 text-amber-300'
                        : 'bg-amber-50 border-amber-200 text-amber-800'
                      : isDarkMode
                      ? 'bg-emerald-950/60 border-emerald-500/30 text-emerald-300'
                      : 'bg-emerald-50 border-emerald-200 text-emerald-800'
                  }`}
                >
                  <ShieldCheck className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
                  {isStrictAdmin ? 'صلاحية الإدارة' : `${loggedInRepName || currentUser?.name || 'مندوب'}`}
                </span>
              </div>
              <p
                className={`hidden sm:block text-xs sm:text-sm font-bold mt-1 ${
                  isDarkMode ? 'text-slate-400' : 'text-slate-500'
                }`}
              >
                {activeSubTab === 'evaluation'
                  ? isStrictAdmin
                    ? 'متابعة التقييم الشهري والسنوي للالتزام بالدوام (8:00 ص – 4:30 م)، تغطية المسار، الأوزان، الكراتين، الراجع، ونظام مسح النقاط السلبية.'
                    : 'يعرض هنا تقييمك الشهري والسنوي ونقاط الالتزام وتغطية المسار وتفاصيل الراجع ومسح النقاط السلبية بنقاط المكافأة.'
                  : isStrictAdmin
                  ? 'إضافة وتعديل وحذف ومتابعة غرامات المندوبين مع تحديد اليوم والوقت والمبلغ والسبب.'
                  : 'تظهر هنا الغرامات المسجلة عليك فقط متضمنة اليوم والوقت والمبلغ وسبب الغرامة.'}
              </p>
            </div>
          </div>

          {isStrictAdmin && activeSubTab === 'penalties' && (
            <div className="flex items-center gap-2 shrink-0 flex-wrap">
              <button
                type="button"
                onClick={handleExportExcel}
                disabled={filteredPenalties.length === 0}
                className={`inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-black border transition-all cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                  isDarkMode
                    ? 'bg-slate-800 border-slate-700 text-slate-200 hover:bg-slate-700'
                    : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                }`}
              >
                <FileSpreadsheet className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                <span>تصدير Excel</span>
              </button>

              <button
                type="button"
                onClick={openAddModal}
                className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs sm:text-sm font-black shadow-sm transition-all active:scale-95 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>إضافة غرامة جديدة</span>
              </button>
            </div>
          )}
        </div>

        {/* Sub-Tabs Switcher: Evaluation vs Monetary Penalties */}
        <div className="mt-2.5 pt-2.5 sm:mt-4 sm:pt-3 border-t border-slate-200 dark:border-slate-800 grid grid-cols-2 sm:flex items-center gap-1.5 sm:gap-2">
          <button
            type="button"
            onClick={() => setActiveSubTab('evaluation')}
            className={`px-2.5 py-1.5 sm:px-4 sm:py-2 rounded-xl border text-[11px] sm:text-sm font-black flex items-center justify-center gap-1.5 sm:gap-2 transition-all cursor-pointer whitespace-nowrap ${
              activeSubTab === 'evaluation'
                ? isDarkMode
                  ? 'bg-emerald-950/80 border-emerald-400 text-emerald-300'
                  : 'bg-emerald-50 border-emerald-700 text-emerald-900'
                : isDarkMode
                ? 'bg-slate-800/60 border-slate-700 text-slate-400 hover:text-slate-200'
                : 'bg-slate-50 border-slate-200 text-slate-600 hover:text-slate-900'
            }`}
          >
            <Award className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
            <span className="truncate">التقييم والالتزام</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveSubTab('penalties')}
            className={`px-2.5 py-1.5 sm:px-4 sm:py-2 rounded-xl border text-[11px] sm:text-sm font-black flex items-center justify-center gap-1.5 sm:gap-2 transition-all cursor-pointer whitespace-nowrap ${
              activeSubTab === 'penalties'
                ? isDarkMode
                  ? 'bg-rose-950/80 border-rose-400 text-rose-300'
                  : 'bg-rose-50 border-rose-600 text-rose-900'
                : isDarkMode
                ? 'bg-slate-800/60 border-slate-700 text-slate-400 hover:text-slate-200'
                : 'bg-slate-50 border-slate-200 text-slate-600 hover:text-slate-900'
            }`}
          >
            <Gavel className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
            <span className="truncate">سجل الغرامات ({formatWithCommas(scopedPenalties.length)})</span>
          </button>
        </div>
      </div>

      {activeSubTab === 'evaluation' ? (
        <DelegateEvaluationSection
          isStrictAdmin={isStrictAdmin}
          isDataEntryUser={isDataEntryUser}
          isSauceUser={isSauceUser}
          penaltiesList={rawPenalties}
          isDelegateMatchingCurrentUser={isDelegateMatchingCurrentUser}
        />
      ) : (
        <>
      {/* Warning banner if offline/sync fallback */}
      {loadError && (
        <div
          className={`rounded-xl border px-3.5 py-2.5 text-xs font-bold flex items-center gap-2 ${
            isDarkMode
              ? 'bg-amber-950/60 border-amber-500/30 text-amber-200'
              : 'bg-amber-50 border-amber-300 text-amber-900'
          }`}
        >
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{loadError}</span>
        </div>
      )}

      {/* KPI Cards */}
      <div
        className={`grid gap-3 ${
          isStrictAdmin ? 'grid-cols-2 lg:grid-cols-4' : 'grid-cols-1 sm:grid-cols-3'
        }`}
      >
        <div
          className={`rounded-2xl border p-4 ${
            isDarkMode ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-200 shadow-xs'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span
              className={`text-xs font-bold ${isDarkMode ? 'text-slate-400' : 'text-slate-500'}`}
            >
              {isStrictAdmin ? 'إجمالي عدد الغرامات' : 'عدد الغرامات المسجلة عليك'}
            </span>
            <FileText className="w-4 h-4 text-slate-400" />
          </div>
          <div className="mt-2 text-2xl font-black tabular-nums">
            {formatWithCommas(kpiStats.totalCount)}
          </div>
          <div
            className={`mt-1 text-[11px] font-bold ${
              isDarkMode ? 'text-slate-400' : 'text-slate-500'
            }`}
          >
            ضمن الفلترة الحالية
          </div>
        </div>

        <div
          className={`rounded-2xl border p-4 ${
            isDarkMode ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-200 shadow-xs'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span
              className={`text-xs font-bold ${isDarkMode ? 'text-slate-400' : 'text-slate-500'}`}
            >
              {isStrictAdmin ? 'إجمالي مبالغ الغرامات' : 'إجمالي مبلغ الغرامات'}
            </span>
            <Coins className="w-4 h-4 text-rose-500" />
          </div>
          <div className="mt-2 text-2xl font-black tabular-nums text-rose-600 dark:text-rose-400">
            {formatWithCommas(kpiStats.totalAmount)}{' '}
            <span className="text-xs font-extrabold">د.ع</span>
          </div>
          <div
            className={`mt-1 text-[11px] font-bold ${
              isDarkMode ? 'text-slate-400' : 'text-slate-500'
            }`}
          >
            مجموع المبالغ المحتسبة
          </div>
        </div>

        <div
          className={`rounded-2xl border p-4 ${
            isDarkMode ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-200 shadow-xs'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span
              className={`text-xs font-bold ${isDarkMode ? 'text-slate-400' : 'text-slate-500'}`}
            >
              غرامات الشهر الحالي
            </span>
            <Calendar className="w-4 h-4 text-amber-500" />
          </div>
          <div className="mt-2 flex items-baseline gap-2 flex-wrap">
            <span className="text-2xl font-black tabular-nums">
              {formatWithCommas(kpiStats.currentMonthAmount)}
            </span>
            <span className="text-xs font-extrabold text-slate-500 dark:text-slate-400">د.ع</span>
          </div>
          <div
            className={`mt-1 text-[11px] font-bold tabular-nums ${
              isDarkMode ? 'text-slate-400' : 'text-slate-500'
            }`}
          >
            ({formatWithCommas(kpiStats.currentMonthCount)} غرامة في هذا الشهر)
          </div>
        </div>

        {isStrictAdmin && (
          <div
            className={`rounded-2xl border p-4 ${
              isDarkMode ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-200 shadow-xs'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span
                className={`text-xs font-bold ${isDarkMode ? 'text-slate-400' : 'text-slate-500'}`}
              >
                المندوبون المشمولون
              </span>
              <Users className="w-4 h-4 text-indigo-500" />
            </div>
            <div className="mt-2 text-2xl font-black tabular-nums">
              {formatWithCommas(kpiStats.uniqueDelegates)}
            </div>
            <div
              className={`mt-1 text-[11px] font-bold ${
                isDarkMode ? 'text-slate-400' : 'text-slate-500'
              }`}
            >
              مندوب مسجل عليه غرامة
            </div>
          </div>
        )}
      </div>

      {/* Admin Quick Delegate Breakdown Strip */}
      {isStrictAdmin && adminDelegateSummary.length > 0 && (
        <div
          className={`rounded-2xl border p-3.5 ${
            isDarkMode ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-200 shadow-xs'
          }`}
        >
          <div className="flex items-center justify-between gap-2 mb-2.5">
            <span
              className={`text-xs font-black flex items-center gap-1.5 ${
                isDarkMode ? 'text-slate-300' : 'text-slate-700'
              }`}
            >
              <Users className="w-3.5 h-3.5 text-rose-500" />
              ملخص الغرامات حسب المندوب (اضغط للتصفية السريعة)
            </span>
            {selectedDelegateFilter !== 'ALL' && (
              <button
                type="button"
                onClick={() => setSelectedDelegateFilter('ALL')}
                className="text-[11px] font-black text-emerald-600 dark:text-emerald-400 hover:underline cursor-pointer"
              >
                عرض جميع المندوبين
              </button>
            )}
          </div>
          <div className="flex items-center gap-2 overflow-x-auto pb-1 no-scrollbar">
            {adminDelegateSummary.map((entry) => {
              const isSelected =
                normalizeArabic(selectedDelegateFilter) === normalizeArabic(entry.delegateName);
              return (
                <button
                  key={entry.delegateName}
                  type="button"
                  onClick={() =>
                    setSelectedDelegateFilter(isSelected ? 'ALL' : entry.delegateName)
                  }
                  className={`shrink-0 px-3 py-2 rounded-xl border text-right transition-all cursor-pointer ${
                    isSelected
                      ? isDarkMode
                        ? 'bg-rose-950/80 border-rose-400 text-rose-200'
                        : 'bg-rose-50 border-rose-500 text-rose-950'
                      : isDarkMode
                      ? 'bg-slate-800/70 border-slate-700 text-slate-200 hover:bg-slate-800'
                      : 'bg-slate-50 border-slate-200 text-slate-800 hover:bg-slate-100'
                  }`}
                >
                  <div className="text-xs font-black">{entry.delegateName}</div>
                  <div className="text-[11px] font-bold mt-0.5 tabular-nums flex items-center gap-2">
                    <span className="text-rose-600 dark:text-rose-400">
                      {formatWithCommas(entry.totalAmount)} د.ع
                    </span>
                    <span className="text-slate-400">•</span>
                    <span className={isDarkMode ? 'text-slate-400' : 'text-slate-500'}>
                      {entry.count} غرامة
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Filter & Search Toolbar */}
      <div
        className={`rounded-2xl border p-3.5 ${
          isDarkMode ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-200 shadow-xs'
        }`}
      >
        <div
          className={`grid gap-2.5 ${
            isStrictAdmin
              ? 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-4'
              : 'grid-cols-1 sm:grid-cols-3'
          }`}
        >
          {/* Search Input */}
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder={
                isStrictAdmin
                  ? 'بحث باسم المندوب أو سبب الغرامة...'
                  : 'بحث في سبب الغرامة أو اليوم...'
              }
              className={`w-full pr-9 pl-8 py-2.5 rounded-xl border text-xs font-bold outline-none transition-colors ${
                isDarkMode
                  ? 'bg-slate-800 border-slate-700 text-slate-100 placeholder:text-slate-500 focus:border-emerald-500'
                  : 'bg-slate-50 border-slate-200 text-slate-900 placeholder:text-slate-400 focus:border-emerald-600 focus:bg-white'
              }`}
            />
            {searchTerm && (
              <button
                type="button"
                onClick={() => setSearchTerm('')}
                className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
                title="مسح البحث"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {/* Admin Delegate Filter */}
          {isStrictAdmin && (
            <div className="relative">
              <User className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <select
                value={selectedDelegateFilter}
                onChange={(e) => setSelectedDelegateFilter(e.target.value)}
                className={`w-full pr-9 pl-3 py-2.5 rounded-xl border text-xs font-bold outline-none cursor-pointer transition-colors ${
                  isDarkMode
                    ? 'bg-slate-800 border-slate-700 text-slate-100 focus:border-emerald-500'
                    : 'bg-slate-50 border-slate-200 text-slate-900 focus:border-emerald-600 focus:bg-white'
                }`}
              >
                <option value="ALL">جميع المندوبين</option>
                {availableDelegates.map((d) => (
                  <option key={d.name} value={d.name}>
                    {d.name}
                    {d.code ? ` (${d.code})` : ''}
                  </option>
                ))}
              </select>
            </div>
          )}

          {/* Month Filter */}
          <div className="relative">
            <Filter className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <select
              value={selectedMonth}
              onChange={(e) => setSelectedMonth(e.target.value)}
              className={`w-full pr-9 pl-3 py-2.5 rounded-xl border text-xs font-bold outline-none cursor-pointer transition-colors ${
                isDarkMode
                  ? 'bg-slate-800 border-slate-700 text-slate-100 focus:border-emerald-500'
                  : 'bg-slate-50 border-slate-200 text-slate-900 focus:border-emerald-600 focus:bg-white'
              }`}
            >
              <option value="ALL">جميع الأشهر</option>
              {availableMonths.map((m) => (
                <option key={m} value={m}>
                  {getMonthNameArabic(m)}
                </option>
              ))}
            </select>
          </div>

          {/* Sort Mode */}
          <div className="relative">
            <ArrowUpDown className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <select
              value={sortMode}
              onChange={(e) => setSortMode(e.target.value as SortMode)}
              className={`w-full pr-9 pl-3 py-2.5 rounded-xl border text-xs font-bold outline-none cursor-pointer transition-colors ${
                isDarkMode
                  ? 'bg-slate-800 border-slate-700 text-slate-100 focus:border-emerald-500'
                  : 'bg-slate-50 border-slate-200 text-slate-900 focus:border-emerald-600 focus:bg-white'
              }`}
            >
              <option value="newest">الأحدث أولاً</option>
              <option value="oldest">الأقدم أولاً</option>
              <option value="highest_amount">الأعلى مبلغاً</option>
              <option value="lowest_amount">الأقل مبلغاً</option>
            </select>
          </div>
        </div>
      </div>

      {/* Main Content: Loading / Empty / Desktop Table + Mobile Cards */}
      <div
        className={`rounded-2xl border overflow-hidden ${
          isDarkMode ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-200 shadow-xs'
        }`}
      >
        {isLoading && filteredPenalties.length === 0 ? (
          <div className="py-16 px-4 text-center space-y-3">
            <div className="w-10 h-10 border-4 border-slate-200 dark:border-slate-700 border-t-rose-500 rounded-full animate-spin mx-auto" />
            <p className="text-xs sm:text-sm font-bold text-slate-500 dark:text-slate-400">
              جاري تحميل سجل الغرامات...
            </p>
          </div>
        ) : filteredPenalties.length === 0 ? (
          <div className="py-16 px-4 text-center space-y-3">
            <div
              className={`w-14 h-14 rounded-2xl mx-auto flex items-center justify-center border ${
                isDarkMode
                  ? 'bg-emerald-950/60 border-emerald-500/30 text-emerald-400'
                  : 'bg-emerald-50 border-emerald-200 text-emerald-600'
              }`}
            >
              <CheckCircle2 className="w-7 h-7" />
            </div>
            <h3 className="text-base font-black">
              {isStrictAdmin
                ? 'لا توجد غرامات مطابقة لخيارات البحث'
                : 'لا توجد غرامات مسجلة عليك'}
            </h3>
            <p
              className={`text-xs font-bold max-w-md mx-auto ${
                isDarkMode ? 'text-slate-400' : 'text-slate-500'
              }`}
            >
              {isStrictAdmin
                ? 'يمكنك إضافة غرامة جديدة من زر "إضافة غرامة جديدة" أو تعديل فلاتر البحث أعلاه.'
                : 'سجلك نظيف تماماً حالياً ضمن الفترة المختارة.'}
            </p>
            {isStrictAdmin && (
              <button
                type="button"
                onClick={openAddModal}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-black transition-colors cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>إضافة غرامة الآن</span>
              </button>
            )}
          </div>
        ) : (
          <>
            {/* Desktop Table View */}
            <div className="hidden sm:block overflow-x-auto">
              <table className="w-full text-right border-collapse">
                <thead>
                  <tr
                    className={`border-b text-xs font-black ${
                      isDarkMode
                        ? 'bg-slate-800/80 border-slate-700 text-slate-300'
                        : 'bg-slate-50 border-slate-200 text-slate-700'
                    }`}
                  >
                    <th className="py-3.5 px-3 text-center w-12">ت</th>
                    <th className="py-3.5 px-4 whitespace-nowrap">اليوم والتاريخ</th>
                    <th className="py-3.5 px-4 whitespace-nowrap">الوقت</th>
                    {isStrictAdmin && (
                      <th className="py-3.5 px-4 whitespace-nowrap">المندوب</th>
                    )}
                    <th className="py-3.5 px-4 whitespace-nowrap">مبلغ الغرامة</th>
                    <th className="py-3.5 px-4 min-w-[240px]">سبب الغرامة</th>
                    {isStrictAdmin && (
                      <th className="py-3.5 px-4 text-center whitespace-nowrap">الإجراءات</th>
                    )}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-xs sm:text-sm">
                  {filteredPenalties.map((penalty, index) => {
                    const dayName =
                      penalty.penaltyDay || getArabicWeekdayFromDateStr(penalty.penaltyDate);
                    return (
                      <tr
                        key={penalty.id}
                        className={`transition-colors ${
                          isDarkMode ? 'hover:bg-slate-800/50' : 'hover:bg-slate-50/90'
                        }`}
                      >
                        <td className="py-3.5 px-3 text-center font-bold text-slate-400 tabular-nums">
                          {index + 1}
                        </td>

                        <td className="py-3.5 px-4 whitespace-nowrap">
                          <div className="flex flex-col gap-0.5">
                            <span className="font-black text-slate-900 dark:text-slate-100">
                              {dayName || '—'}
                            </span>
                            <span
                              className="text-xs font-bold text-slate-500 dark:text-slate-400 tabular-nums"
                              dir="ltr"
                            >
                              {formatDateDisplay(penalty.penaltyDate)}
                            </span>
                          </div>
                        </td>

                        <td className="py-3.5 px-4 whitespace-nowrap">
                          <span
                            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs font-black tabular-nums ${
                              isDarkMode
                                ? 'bg-slate-800 border-slate-700 text-slate-200'
                                : 'bg-slate-50 border-slate-200 text-slate-700'
                            }`}
                          >
                            <Clock className="w-3.5 h-3.5 text-slate-400" />
                            <span dir="ltr">{formatTimeDisplay(penalty.penaltyTime)}</span>
                          </span>
                        </td>

                        {isStrictAdmin && (
                          <td className="py-3.5 px-4 whitespace-nowrap">
                            <div className="flex flex-col">
                              <span className="font-black text-slate-900 dark:text-white">
                                {penalty.delegateName}
                              </span>
                              {penalty.delegateCode && (
                                <span className="text-[11px] font-bold text-emerald-600 dark:text-emerald-400 tabular-nums">
                                  كود: {penalty.delegateCode}
                                </span>
                              )}
                            </div>
                          </td>
                        )}

                        <td className="py-3.5 px-4 whitespace-nowrap">
                          <div className="flex flex-col items-start gap-1">
                            <span
                              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border font-black tabular-nums text-xs sm:text-sm ${
                                isDarkMode
                                  ? 'bg-rose-950/70 border-rose-500/30 text-rose-300'
                                  : 'bg-rose-50 border-rose-200 text-rose-700'
                              }`}
                            >
                              {formatWithCommas(penalty.amount)} د.ع
                            </span>
                            {(penalty.negativePoints ?? 1) > 0 && (
                              <span className="text-[10px] font-black text-rose-600 dark:text-rose-400 tabular-nums">
                                خصم -{penalty.negativePoints ?? 1} سلبية من التقييم
                              </span>
                            )}
                          </div>
                        </td>

                        <td className="py-3.5 px-4">
                          <p className="font-bold text-slate-800 dark:text-slate-200 leading-relaxed">
                            {penalty.reason}
                          </p>
                          {penalty.notes && (
                            <p className="text-xs font-medium text-slate-500 dark:text-slate-400 mt-1">
                              ملاحظة: {penalty.notes}
                            </p>
                          )}
                        </td>

                        {isStrictAdmin && (
                          <td className="py-3.5 px-4 whitespace-nowrap">
                            <div className="flex items-center justify-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => openEditModal(penalty)}
                                className={`p-2 rounded-xl border transition-colors cursor-pointer ${
                                  isDarkMode
                                    ? 'bg-slate-800 border-slate-700 text-amber-300 hover:bg-slate-700'
                                    : 'bg-amber-50 border-amber-200 text-amber-700 hover:bg-amber-100'
                                }`}
                                title="تعديل الغرامة"
                              >
                                <Pencil className="w-4 h-4" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeletePenalty(penalty)}
                                className={`p-2 rounded-xl border transition-colors cursor-pointer ${
                                  isDarkMode
                                    ? 'bg-rose-950/60 border-rose-500/30 text-rose-300 hover:bg-rose-900/70'
                                    : 'bg-rose-50 border-rose-200 text-rose-700 hover:bg-rose-100'
                                }`}
                                title="حذف الغرامة"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </div>
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr
                    className={`border-t font-black text-xs sm:text-sm ${
                      isDarkMode
                        ? 'bg-slate-800/80 border-slate-700 text-slate-100'
                        : 'bg-slate-50 border-slate-200 text-slate-900'
                    }`}
                  >
                    <td
                      colSpan={isStrictAdmin ? 4 : 3}
                      className="py-3 px-4 text-right"
                    >
                      المجموع الكلي ({formatWithCommas(kpiStats.totalCount)} غرامة)
                    </td>
                    <td className="py-3 px-4 text-rose-600 dark:text-rose-400 tabular-nums whitespace-nowrap">
                      {formatWithCommas(kpiStats.totalAmount)} د.ع
                    </td>
                    <td colSpan={isStrictAdmin ? 2 : 1} />
                  </tr>
                </tfoot>
              </table>
            </div>

            {/* Mobile Card List View */}
            <div className="sm:hidden divide-y divide-slate-200 dark:divide-slate-800">
              {filteredPenalties.map((penalty, index) => {
                const dayName =
                  penalty.penaltyDay || getArabicWeekdayFromDateStr(penalty.penaltyDate);
                return (
                  <div key={penalty.id} className="p-3.5 space-y-2.5">
                    {/* Top Row: Day/Date + Amount */}
                    <div className="flex items-start justify-between gap-2">
                      <div className="space-y-1 min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="text-[11px] font-black text-slate-400 tabular-nums">
                            #{index + 1}
                          </span>
                          <span className="text-sm font-black text-slate-900 dark:text-white">
                            {dayName || '—'}
                          </span>
                          <span
                            className="text-xs font-bold text-slate-500 dark:text-slate-400 tabular-nums"
                            dir="ltr"
                          >
                            {formatDateDisplay(penalty.penaltyDate)}
                          </span>
                        </div>
                        <div className="inline-flex items-center gap-1 text-[11px] font-extrabold text-slate-500 dark:text-slate-400">
                          <Clock className="w-3.5 h-3.5" />
                          <span>الوقت:</span>
                          <span dir="ltr" className="tabular-nums text-slate-700 dark:text-slate-200">
                            {formatTimeDisplay(penalty.penaltyTime)}
                          </span>
                        </div>
                      </div>

                      <div className="flex flex-col items-end gap-1 shrink-0">
                        <span
                          className={`px-2.5 py-1 rounded-xl border text-xs font-black tabular-nums ${
                            isDarkMode
                              ? 'bg-rose-950/70 border-rose-500/30 text-rose-300'
                              : 'bg-rose-50 border-rose-200 text-rose-700'
                          }`}
                        >
                          {formatWithCommas(penalty.amount)} د.ع
                        </span>
                        {(penalty.negativePoints ?? 1) > 0 && (
                          <span className="text-[10px] font-black text-rose-600 dark:text-rose-400 tabular-nums">
                            خصم -{penalty.negativePoints ?? 1} سلبية
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Delegate Badge (Admin only) */}
                    {isStrictAdmin && (
                      <div className="flex items-center gap-1.5 text-xs font-black text-emerald-700 dark:text-emerald-400">
                        <User className="w-3.5 h-3.5" />
                        <span>{penalty.delegateName}</span>
                        {penalty.delegateCode && (
                          <span className="text-[11px] text-slate-500 dark:text-slate-400 font-bold">
                            ({penalty.delegateCode})
                          </span>
                        )}
                      </div>
                    )}

                    {/* Reason Box */}
                    <div
                      className={`rounded-xl border p-2.5 space-y-1 ${
                        isDarkMode
                          ? 'bg-slate-800/60 border-slate-700/80'
                          : 'bg-slate-50 border-slate-200/80'
                      }`}
                    >
                      <div className="text-[11px] font-black text-slate-500 dark:text-slate-400">
                        سبب الغرامة:
                      </div>
                      <p className="text-xs font-bold text-slate-800 dark:text-slate-100 leading-relaxed">
                        {penalty.reason}
                      </p>
                      {penalty.notes && (
                        <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400 pt-0.5">
                          ملاحظة: {penalty.notes}
                        </p>
                      )}
                    </div>

                    {/* Admin Actions */}
                    {isStrictAdmin && (
                      <div className="flex items-center gap-2 pt-0.5">
                        <button
                          type="button"
                          onClick={() => openEditModal(penalty)}
                          className={`flex-1 py-2 px-3 rounded-xl border text-xs font-black flex items-center justify-center gap-1.5 cursor-pointer ${
                            isDarkMode
                              ? 'bg-slate-800 border-slate-700 text-amber-300'
                              : 'bg-amber-50 border-amber-200 text-amber-800'
                          }`}
                        >
                          <Pencil className="w-3.5 h-3.5" />
                          <span>تعديل</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeletePenalty(penalty)}
                          className={`flex-1 py-2 px-3 rounded-xl border text-xs font-black flex items-center justify-center gap-1.5 cursor-pointer ${
                            isDarkMode
                              ? 'bg-rose-950/60 border-rose-500/30 text-rose-300'
                              : 'bg-rose-50 border-rose-200 text-rose-700'
                          }`}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>حذف</span>
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </>
        )}
      </div>

      {/* Add / Edit Penalty Modal (Admin Only) */}
      {isStrictAdmin && isModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/50 backdrop-blur-sm animate-in fade-in duration-150"
          onClick={closeModal}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className={`w-full max-w-lg rounded-2xl border shadow-2xl overflow-hidden animate-in zoom-in-95 duration-150 ${
              isDarkMode
                ? 'bg-slate-900 border-slate-700 text-slate-100'
                : 'bg-white border-slate-200 text-slate-900'
            }`}
          >
            {/* Modal Header */}
            <div
              className={`px-5 py-4 border-b flex items-center justify-between gap-3 ${
                isDarkMode ? 'border-slate-800 bg-slate-900' : 'border-slate-200 bg-slate-50'
              }`}
            >
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-rose-600 text-white flex items-center justify-center">
                  <Gavel className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm sm:text-base font-black">
                    {editingPenalty ? 'تعديل بيانات الغرامة' : 'تسجيل غرامة جديدة'}
                  </h3>
                  <p className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
                    ستظهر تفاصيل الغرامة في حساب المندوب المحدد فقط
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={closeModal}
                className="p-2 rounded-xl text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-200/60 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                title="إغلاق"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Modal Form */}
            <form onSubmit={handleSavePenalty} className="p-5 space-y-4">
              {formError && (
                <div className="rounded-xl border border-rose-300 dark:border-rose-500/40 bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-200 px-3.5 py-2.5 text-xs font-bold flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{formError}</span>
                </div>
              )}

              {/* Delegate */}
              <div className="space-y-1.5">
                <label className="block text-xs font-black">المندوب *</label>
                <select
                  value={formState.delegateName}
                  onChange={(e) =>
                    setFormState((prev) => ({ ...prev, delegateName: e.target.value }))
                  }
                  required
                  className={`w-full px-3.5 py-2.5 rounded-xl border text-xs sm:text-sm font-bold outline-none cursor-pointer ${
                    isDarkMode
                      ? 'bg-slate-800 border-slate-700 text-slate-100 focus:border-rose-500'
                      : 'bg-slate-50 border-slate-300 text-slate-900 focus:border-rose-600 focus:bg-white'
                  }`}
                >
                  <option value="">-- اختر المندوب --</option>
                  {availableDelegates.map((d) => (
                    <option key={d.name} value={d.name}>
                      {d.name}
                      {d.code ? ` (${d.code})` : ''}
                    </option>
                  ))}
                </select>
              </div>

              {/* Date & Time */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <label className="block text-xs font-black">التاريخ (اليوم) *</label>
                    {liveFormDay && (
                      <span className="text-[11px] font-black text-emerald-600 dark:text-emerald-400">
                        اليوم: {liveFormDay}
                      </span>
                    )}
                  </div>
                  <input
                    type="date"
                    value={formState.penaltyDate}
                    onChange={(e) =>
                      setFormState((prev) => ({ ...prev, penaltyDate: e.target.value }))
                    }
                    required
                    className={`w-full px-3.5 py-2.5 rounded-xl border text-xs sm:text-sm font-bold outline-none ${
                      isDarkMode
                        ? 'bg-slate-800 border-slate-700 text-slate-100 focus:border-rose-500'
                        : 'bg-slate-50 border-slate-300 text-slate-900 focus:border-rose-600 focus:bg-white'
                    }`}
                  />
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <label className="block text-xs font-black">الوقت *</label>
                    {formState.penaltyTime && (
                      <span
                        className="text-[11px] font-black text-slate-500 dark:text-slate-400 tabular-nums"
                        dir="ltr"
                      >
                        {formatTimeDisplay(formState.penaltyTime)}
                      </span>
                    )}
                  </div>
                  <input
                    type="time"
                    value={formState.penaltyTime}
                    onChange={(e) =>
                      setFormState((prev) => ({ ...prev, penaltyTime: e.target.value }))
                    }
                    required
                    className={`w-full px-3.5 py-2.5 rounded-xl border text-xs sm:text-sm font-bold outline-none ${
                      isDarkMode
                        ? 'bg-slate-800 border-slate-700 text-slate-100 focus:border-rose-500'
                        : 'bg-slate-50 border-slate-300 text-slate-900 focus:border-rose-600 focus:bg-white'
                    }`}
                  />
                </div>
              </div>

              {/* Amount */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label className="block text-xs font-black">مبلغ الغرامة (د.ع) *</label>
                  {liveFormAmount > 0 && (
                    <span className="text-xs font-black text-rose-600 dark:text-rose-400 tabular-nums">
                      {formatWithCommas(liveFormAmount)} د.ع
                    </span>
                  )}
                </div>
                <input
                  type="text"
                  inputMode="numeric"
                  value={formState.amountText}
                  onChange={(e) =>
                    setFormState((prev) => ({ ...prev, amountText: e.target.value }))
                  }
                  placeholder="مثال: 25000"
                  required
                  className={`w-full px-3.5 py-2.5 rounded-xl border text-xs sm:text-sm font-bold outline-none tabular-nums ${
                    isDarkMode
                      ? 'bg-slate-800 border-slate-700 text-slate-100 placeholder:text-slate-500 focus:border-rose-500'
                      : 'bg-slate-50 border-slate-300 text-slate-900 placeholder:text-slate-400 focus:border-rose-600 focus:bg-white'
                  }`}
                />
              </div>

              {/* Automatic Negative Points Deduction */}
              <div
                className={`rounded-xl border p-3 space-y-2 ${
                  isDarkMode
                    ? 'bg-rose-950/25 border-rose-500/30'
                    : 'bg-rose-50/60 border-rose-200'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <label className="block text-xs font-black text-rose-700 dark:text-rose-300">
                    النقاط السلبية المخصومة تلقائياً من التقييم *
                  </label>
                  <span className="text-xs font-black text-rose-600 dark:text-rose-400 tabular-nums">
                    -{Math.max(1, Number(formState.negativePoints) || 1)} سلبية
                  </span>
                </div>

                <div className="flex items-center gap-1.5 flex-wrap">
                  {[1, 2, 3, 5].map((preset) => {
                    const active = formState.negativePoints === preset;
                    return (
                      <button
                        key={preset}
                        type="button"
                        onClick={() =>
                          setFormState((prev) => ({ ...prev, negativePoints: preset }))
                        }
                        className={`px-3 py-1.5 rounded-lg border text-xs font-black tabular-nums transition-colors cursor-pointer ${
                          active
                            ? 'bg-rose-600 border-rose-600 text-white'
                            : isDarkMode
                            ? 'bg-slate-800 border-slate-700 text-slate-300 hover:bg-slate-700'
                            : 'bg-white border-rose-200 text-rose-700 hover:bg-rose-100'
                        }`}
                      >
                        -{preset}
                      </button>
                    );
                  })}

                  <input
                    type="number"
                    min={1}
                    max={20}
                    value={formState.negativePoints}
                    onChange={(e) =>
                      setFormState((prev) => ({
                        ...prev,
                        negativePoints: Math.max(1, Math.min(20, Math.round(Number(e.target.value) || 1))),
                      }))
                    }
                    className={`w-20 px-2.5 py-1.5 rounded-lg border text-xs font-black text-center tabular-nums outline-none ${
                      isDarkMode
                        ? 'bg-slate-800 border-slate-700 text-slate-100 focus:border-rose-500'
                        : 'bg-white border-rose-200 text-slate-900 focus:border-rose-600'
                    }`}
                  />
                </div>

                <p className="text-[11px] font-bold text-slate-600 dark:text-slate-300 leading-snug">
                  عند حفظ الغرامة سيتم خصم النقاط السلبية تلقائياً من تقييم المندوب وتوضيح سبب الخصم داخل تفاصيل التقييم.
                </p>
              </div>

              {/* Reason */}
              <div className="space-y-1.5">
                <label className="block text-xs font-black">سبب الغرامة *</label>
                <textarea
                  rows={3}
                  value={formState.reason}
                  onChange={(e) =>
                    setFormState((prev) => ({ ...prev, reason: e.target.value }))
                  }
                  placeholder="اكتب سبب الغرامة بوضوح ليظهر للمندوب..."
                  required
                  className={`w-full px-3.5 py-2.5 rounded-xl border text-xs sm:text-sm font-bold outline-none resize-none ${
                    isDarkMode
                      ? 'bg-slate-800 border-slate-700 text-slate-100 placeholder:text-slate-500 focus:border-rose-500'
                      : 'bg-slate-50 border-slate-300 text-slate-900 placeholder:text-slate-400 focus:border-rose-600 focus:bg-white'
                  }`}
                />
              </div>

              {/* Optional Notes */}
              <div className="space-y-1.5">
                <label className="block text-xs font-black text-slate-600 dark:text-slate-300">
                  ملاحظات إضافية (اختياري)
                </label>
                <input
                  type="text"
                  value={formState.notes}
                  onChange={(e) =>
                    setFormState((prev) => ({ ...prev, notes: e.target.value }))
                  }
                  placeholder="أي تفاصيل إضافية..."
                  className={`w-full px-3.5 py-2 rounded-xl border text-xs font-bold outline-none ${
                    isDarkMode
                      ? 'bg-slate-800 border-slate-700 text-slate-100 placeholder:text-slate-500 focus:border-rose-500'
                      : 'bg-slate-50 border-slate-300 text-slate-900 placeholder:text-slate-400 focus:border-rose-600 focus:bg-white'
                  }`}
                />
              </div>

              {/* Modal Actions */}
              <div className="flex items-center gap-2 pt-2">
                <button
                  type="button"
                  onClick={closeModal}
                  disabled={isSaving}
                  className={`flex-1 py-2.5 rounded-xl border text-xs font-black transition-colors cursor-pointer ${
                    isDarkMode
                      ? 'bg-slate-800 border-slate-700 text-slate-300 hover:bg-slate-700'
                      : 'bg-slate-100 border-slate-200 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={isSaving}
                  className="flex-1 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-black shadow-sm transition-all disabled:opacity-60 cursor-pointer"
                >
                  {isSaving
                    ? 'جاري الحفظ...'
                    : editingPenalty
                    ? 'حفظ التعديلات'
                    : 'تأكيد وإضافة الغرامة'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
        </>
      )}
    </div>
  );
};

export default PenaltiesScreen;
