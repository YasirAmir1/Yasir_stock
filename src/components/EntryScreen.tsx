import React, { useState, useMemo, useEffect } from 'react';
import { useSales, DEFAULT_CATEGORIES_LIST, normalizeArabicText, getBaghdadDateAndSeconds } from '../context/SalesContext';
import { useDebounce } from '../hooks/useDebounce';
import { db } from '../lib/firebase';
import { collection, query, where, doc, setDoc } from 'firebase/firestore';
import { logFirestoreErrorGracefully, isGlobalQuotaExceeded, safeOnSnapshot } from '../lib/firestoreUtils';
import { GridRow, SalesEntry } from '../types';
import { Star, Save, Plus, Trash2, Check, AlertCircle, AlertTriangle, Pencil, X, Download, ShoppingCart, Package, Printer, MessageCircle, Clock, RotateCcw, RefreshCw, UserCheck, Shield, ChevronDown, ChevronUp, Scale, Phone, Store, ShoppingBag, TrendingUp, MapPin, FileText, CreditCard, Search, ArrowLeftRight, Receipt, Percent, Settings } from 'lucide-react';
import { DelegateLoginModal } from './DelegateLoginModal';
import { parseArabicDigits, parseArabicNumber, formatWithCommas, getInvoiceKey } from '../utils/numberUtils';
import { getFormattedWeekday } from '../utils/dateUtils';
import { getEffectiveRouteDay } from '../utils/routeUtils';
import {
  WeeklyClosingSchedule,
  createDefaultWeeklySchedule,
  parseClosingScheduleFromDoc,
  getEffectiveClosingForDate,
} from '../utils/closingSchedule';
import { PullToRefresh } from './PullToRefresh';
import { markCustomerVisitedToday } from '../lib/fleetTrackingService';
import { startSilentInvoiceLocationCapture } from '../lib/invoiceLocationCheckin';
import logoImg from '../assets/images/logo.png';
import * as XLSX from 'xlsx';
import html2canvas from 'html2canvas-pro';
import { captureInvoiceToBlob, shareOrDownloadInvoice } from '../utils/invoiceCapture';
import { printInvoiceDirectly } from '../utils/directInvoicePrint';
import { safeSetItem } from '../utils/safeStorage';
import { escapeHtml } from '../utils/securityUtils';
import {
  getEffectiveEntryPriceInfo,
  getEffectiveEntryUnitPrice,
  findMatchingDiscountPromotion,
  calculateDiscountedPiecePrice,
} from '../utils/discountUtils';

const TARGET_CATEGORIES = [
  'قشطة', 'جبن بيتزا', 'جبن 1', 'جبن ويلي', 'لبن', 'حليب بطل', 'حليب باكيت',
  'عصير', 'دوغ', 'دانيت', 'حلويات', 'خضراوات مجمدة و فنكر', 'صوصج', 'مربى',
  'بيتزا جاهز وبركر ومقرمش', 'صلصات', 'منتج جديد', 'منتجات بروتين'
];

export const EntryScreen: React.FC = () => {
  const {
    currentUser,
    selectedDelegate,
    setSelectedDelegate,
    selectedDate,
    calculateUnifiedSalesStats,
    delegatesList = [],
    delegateAccounts = [],
    delegateTargets = [],
    savedEntries = [],
    productsList = [],
    saveSalesEntries,
    deleteSalesEntry,
    updateSalesEntry,
    refreshAllData,
    isDarkMode,
    prefilledEntryData,
    setPrefilledEntryData,
    showQuickAdd,
    setShowQuickAdd,
    setActiveTab,
    giftPromotions = [],
    discountPromotions = [],
    addToast,
    processOrder,
    todaySalesByProductName = {},
    getProductLiveStock,
    report11Targets = [],
    report11Config = { workingDays: 26, remainingDays: 20 },
    routes = []
  } = useSales();

  // Helper to extract customer phone from entry, routes, or name
  const getCustomerPhoneForInvoice = (entries: SalesEntry[], customerNameRaw?: string): string => {
    if (entries[0]?.customerPhone && String(entries[0].customerPhone).trim()) {
      return String(entries[0].customerPhone).trim();
    }
    const cCode = entries[0]?.customerCode ? String(entries[0].customerCode).trim() : '';
    if (cCode) {
      const matched = routes.find(r => String(r.customerCode || '').trim() === cCode);
      if (matched?.customerPhone && String(matched.customerPhone).trim()) {
        return String(matched.customerPhone).trim();
      }
    }
    const rawName = customerNameRaw || entries[0]?.customerName || '';
    const cleanName = rawName.split(' | الزبون: ').pop()?.trim() || rawName.trim();
    if (cleanName) {
      const matchedByName = routes.find(r => r.customerName && r.customerName.trim() === cleanName);
      if (matchedByName?.customerPhone && String(matchedByName.customerPhone).trim()) {
        return String(matchedByName.customerPhone).trim();
      }
    }
    const phoneRegex = /(?:\+964|0)?7[3-9]\d[\s-]?\d{3}[\s-]?\d{4}/;
    const phoneMatch = rawName.match(phoneRegex);
    if (phoneMatch) return phoneMatch[0].trim();
    return '';
  };

  const [showLoginModal, setShowLoginModal] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  useEffect(() => {
    if (successMessage) {
      const timer = setTimeout(() => {
        setSuccessMessage(null);
      }, 10000);
      return () => clearTimeout(timer);
    }
  }, [successMessage]);

  const productSuggestions = useMemo(() => {
    return productsList
      .filter((p: any) => p.isAvailable !== false)
      .map((p: any) => ({
        name: p.productName,
        category: p.categoryName,
        code: p.productCode,
        pieceWeightKg: Number(p.pieceWeightKg) || 0,
      }));
  }, [productsList]);

  const [customerName, setCustomerName] = useState(() => localStorage.getItem('entry_draft_customerName') || '');
  const [customerCode, setCustomerCode] = useState(() => localStorage.getItem('entry_draft_customerCode') || '');
  const [customerAddress, setCustomerAddress] = useState(() => localStorage.getItem('entry_draft_customerAddress') || '');
  const [isSharingWhatsApp, setIsSharingWhatsApp] = useState<string | null>(null);

  useEffect(() => {
    if (prefilledEntryData) {
      setCustomerName(prefilledEntryData.customerName);
      setCustomerCode(prefilledEntryData.customerCode);
      setCustomerAddress(prefilledEntryData.customerAddress);
      if (prefilledEntryData.lastInvoiceToday) {
        setInvoicePriceMode(prefilledEntryData.lastInvoiceToday.priceMode || 'retail');
      } else if (prefilledEntryData.customerType) {
        setInvoicePriceMode(prefilledEntryData.customerType === 'مفرد' ? 'retail' : 'wholesale');
      }
      setPrefilledEntryData(null);
    }
  }, [prefilledEntryData, setPrefilledEntryData]);
  const [customerSearchTerm, setCustomerSearchTerm] = useState('');
  const debouncedCustomerSearchTerm = useDebounce(customerSearchTerm, 400);
  const [productSearchTerm, setProductSearchTerm] = useState('');
  const debouncedProductSearchTerm = useDebounce(productSearchTerm, 300);
  const [selectedProductFilter, setSelectedProductFilter] = useState<string>('الكل');
  const [invoicePriceMode, setInvoicePriceMode] = useState<'retail' | 'wholesale'>(() => (localStorage.getItem('pref_priceMode') as 'retail' | 'wholesale') || 'retail');
  const [savedEntriesFilterDelegate, setSavedEntriesFilterDelegate] = useState<string>('الكل');
  const [savedEntriesFilterPriceMode, setSavedEntriesFilterPriceMode] = useState<'الكل' | 'retail' | 'wholesale'>('الكل');
  const [completedDelegates, setCompletedDelegates] = useState<Record<string, boolean>>({});
  const [showCustomExportModal, setShowCustomExportModal] = useState(false);
  const [selectedDelegatesForExport, setSelectedDelegatesForExport] = useState<Set<string>>(new Set());
  const [weeklySchedule, setWeeklySchedule] = useState<WeeklyClosingSchedule>(() =>
    createDefaultWeeklySchedule('21:00')
  );
  const [targetAutoLockTime, setTargetAutoLockTime] = useState<string>('21:00');
  const [isPastClosing, setIsPastClosing] = useState<boolean>(false);
  const [isPastDiscountCutoff, setIsPastDiscountCutoff] = useState<boolean>(() => {
    const { hour } = getBaghdadDateAndSeconds();
    return (hour % 24) >= 13;
  });

  const [delegateCustomTimes, setDelegateCustomTimes] = useState<Record<string, { customTime: string; durationMinutes?: number; expireAtTimestamp?: number; active: boolean }>>({});

  useEffect(() => {
    const unsub = safeOnSnapshot(
      doc(db, 'settings', 'auto_lock_time'),
      (snap: any) => {
        if (snap.exists()) {
          const parsed = parseClosingScheduleFromDoc(snap.data(), '21:00');
          setWeeklySchedule(parsed);
          const eff = getEffectiveClosingForDate(parsed);
          setTargetAutoLockTime(eff.enabled && eff.time ? eff.time : '');
        }
      },
      (err: any) => console.error('Error listening to auto_lock_time in EntryScreen:', err),
      'auto_lock_time_entry'
    );
    return () => unsub();
  }, []);

  // Real-time listener for per-delegate custom lock timers
  useEffect(() => {
    const today = new Date().toISOString().split('T')[0];
    const q = query(collection(db, 'delegate_custom_lock_times'), where('date', '==', today));
    const unsub = safeOnSnapshot(
      q,
      (snap: any) => {
        const customMap: Record<string, { customTime: string; durationMinutes?: number; expireAtTimestamp?: number; active: boolean }> = {};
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
      (err: any) => logFirestoreErrorGracefully(err, 'delegate_custom_lock_times_entry'),
      'EntryScreen-custom-lock-times'
    );
    return () => unsub();
  }, []);

  useEffect(() => {
    const checkClosing = () => {
      try {
        const { hour: baghdadHour } = getBaghdadDateAndSeconds();
        setIsPastDiscountCutoff((baghdadHour % 24) >= 13);

        const delName = currentUser?.name || currentUser?.delegateName || '';
        const customInfo = delName ? delegateCustomTimes[delName] : null;
        const effective = getEffectiveClosingForDate(weeklySchedule);
        setTargetAutoLockTime(effective.enabled && effective.time ? effective.time : '');

        if (customInfo && customInfo.active && customInfo.expireAtTimestamp) {
          setIsPastClosing(Date.now() >= customInfo.expireAtTimestamp);
          return;
        }

        if (customInfo && customInfo.active && customInfo.customTime) {
          const [hStr, mStr] = customInfo.customTime.split(':');
          const targetHours = parseInt(hStr || '21', 10);
          const targetMinutes = parseInt(mStr || '00', 10);
          const targetSeconds = targetHours * 3600 + targetMinutes * 60;
          setIsPastClosing(effective.currentSeconds >= targetSeconds);
          return;
        }

        setIsPastClosing(effective.isPastClosing);
      } catch {
        setIsPastClosing(false);
      }
    };
    checkClosing();
    const timer = setInterval(checkClosing, 1000);
    return () => clearInterval(timer);
  }, [weeklySchedule, delegateCustomTimes, currentUser]);

  useEffect(() => {
    if (isGlobalQuotaExceeded()) return;
    const today = new Date().toISOString().split('T')[0];
    const q = query(collection(db, 'daily_sales_completion'), where('date', '==', today));
    const unsub = safeOnSnapshot(
      q, 
      (snap: any) => {
        const completed: Record<string, boolean> = {};
        snap.forEach((d: any) => {
          completed[d.id] = true;
        });
        setCompletedDelegates(completed);
      },
      (err: any) => logFirestoreErrorGracefully(err, 'daily_sales_completion_entry'),
      'daily_sales_completion_entry'
    );
    return () => unsub();
  }, []);

  useEffect(() => {
    safeSetItem('pref_priceMode', invoicePriceMode);
  }, [invoicePriceMode]);

  const [activeAutocompleteRowId, setActiveAutocompleteRowId] = useState<string | null>(null);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement | HTMLSelectElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      const container = e.currentTarget.closest('.entry-grid-container, .edit-form-container');
      if (!container) return;
      const focusableElements = Array.from(
        container.querySelectorAll('input, select')
      ) as HTMLElement[];
      const index = focusableElements.indexOf(e.currentTarget);
      if (index > -1 && index + 1 < focusableElements.length) {
        focusableElements[index + 1].focus();
      } else if (index === focusableElements.length - 1) {
        const saveBtn = container.querySelector('button.save-btn') as HTMLElement;
        if (saveBtn) saveBtn.focus();
      }
    }
  };

  const isDataEntryUser = Boolean(
    currentUser?.role === 'dataEntry' ||
    currentUser?.username?.toLowerCase() === 'rafatdata' ||
    currentUser?.roleName?.includes('مدخل') ||
    currentUser?.name?.includes('مدخل') ||
    currentUser?.name === 'رأفت جمال' ||
    currentUser?.delegateName === 'رأفت جمال'
  );
  const isStrictAdmin = Boolean(
    !isDataEntryUser &&
    (currentUser?.isAdmin || currentUser?.role === 'admin' || currentUser?.name === 'الأدمن')
  );
  const canAlwaysSeeDiscountButton = Boolean(isStrictAdmin || isDataEntryUser);
  const isDiscountButtonTimeAllowed = canAlwaysSeeDiscountButton || !isPastDiscountCutoff;

  // Admin-configured range-based retail invoice discount preview settings (Firestore synced, preview-only for delegates)
  const RETAIL_DISCOUNT_PREVIEW_CACHE_KEY = 'app_retail_discount_preview_cfg_v1';
  type RetailDiscountRangeTier = {
    minAmount: number;
    maxAmount: number | null;
    discountPercents: number[];
  };
  const normalizeRetailDiscountTiers = (raw: any): RetailDiscountRangeTier[] => {
    const grouped = new Map<string, { minAmount: number; maxAmount: number | null; pcts: Set<number> }>();
    const addEntry = (minRaw: any, maxRaw: any, pctsRaw: any[]) => {
      const minAmount = Math.max(0, Math.round(Number(minRaw)));
      if (!Number.isFinite(minAmount) || minAmount < 0) return;
      let maxAmount: number | null = null;
      if (maxRaw !== null && maxRaw !== undefined && String(maxRaw).trim() !== '') {
        const parsedMax = Math.round(Number(maxRaw));
        if (Number.isFinite(parsedMax) && parsedMax > 0) {
          maxAmount = parsedMax;
        }
      }
      if (maxAmount !== null && maxAmount < minAmount) return;
      const key = `${minAmount}|${maxAmount === null ? 'inf' : maxAmount}`;
      let bucket = grouped.get(key);
      if (!bucket) {
        bucket = { minAmount, maxAmount, pcts: new Set<number>() };
        grouped.set(key, bucket);
      }
      for (const v of pctsRaw) {
        const pct = Number(Number(v).toFixed(2));
        if (Number.isFinite(pct) && pct > 0 && pct <= 100) {
          bucket.pcts.add(pct);
        }
      }
    };

    if (Array.isArray(raw?.tiers)) {
      for (const item of raw.tiers) {
        if (Array.isArray(item?.discountPercents)) {
          addEntry(item.minAmount, item.maxAmount, item.discountPercents);
        } else if (item?.discountPercent !== undefined) {
          // Backward compatibility with previous single-percent tier format
          addEntry(item.minAmount, item.maxAmount ?? null, [item.discountPercent]);
        }
      }
    } else if (raw && typeof raw === 'object' && Array.isArray(raw.discountPercents)) {
      // Backward compatibility with legacy single-threshold format { minAmountThreshold, discountPercents }
      addEntry(raw.minAmountThreshold, null, raw.discountPercents);
    }

    return Array.from(grouped.values())
      .map((b) => ({
        minAmount: b.minAmount,
        maxAmount: b.maxAmount,
        discountPercents: Array.from(b.pcts).sort((a, b2) => a - b2),
      }))
      .sort((a, b) => a.minAmount - b.minAmount || (a.maxAmount ?? Infinity) - (b.maxAmount ?? Infinity));
  };
  const DEFAULT_RETAIL_DISCOUNT_TIERS: RetailDiscountRangeTier[] = [
    { minAmount: 300000, maxAmount: 500000, discountPercents: [1, 2] },
    { minAmount: 500001, maxAmount: 1000000, discountPercents: [2, 3] },
    { minAmount: 1000001, maxAmount: null, discountPercents: [4, 5] },
  ];
  const [retailDiscountTiers, setRetailDiscountTiers] = useState<RetailDiscountRangeTier[]>(() => {
    try {
      const cached = localStorage.getItem(RETAIL_DISCOUNT_PREVIEW_CACHE_KEY);
      if (cached) {
        const parsed = JSON.parse(cached);
        if (Array.isArray(parsed?.tiers)) {
          return normalizeRetailDiscountTiers(parsed);
        }
        const legacy = normalizeRetailDiscountTiers(parsed);
        if (legacy.length > 0) return legacy;
      }
    } catch {}
    return DEFAULT_RETAIL_DISCOUNT_TIERS;
  });
  const [showRetailDiscountSettings, setShowRetailDiscountSettings] = useState<boolean>(false);
  const [draftDiscountTiers, setDraftDiscountTiers] = useState<
    Array<{ minAmount: string; maxAmount: string; discountPercents: number[]; newPercentInput: string }>
  >([]);
  const [newTierMinInput, setNewTierMinInput] = useState<string>('');
  const [newTierMaxInput, setNewTierMaxInput] = useState<string>('');
  const [newTierPercentInput, setNewTierPercentInput] = useState<string>('');
  const [isSavingRetailDiscountCfg, setIsSavingRetailDiscountCfg] = useState<boolean>(false);
  // Temporary local-only discount preview selection per invoice card (never persists or modifies real invoice data)
  const [previewDiscountByInvoice, setPreviewDiscountByInvoice] = useState<Record<string, number>>({});
  const [discountPickerModalData, setDiscountPickerModalData] = useState<{
    invoiceKey: string;
    totalInvoiceAmount: number;
    percents: number[];
    activePct: number;
    top: number;
    left: number;
    width: number;
  } | null>(null);

  useEffect(() => {
    if (!discountPickerModalData) return;
    const handleClose = () => setDiscountPickerModalData(null);
    window.addEventListener('scroll', handleClose, true);
    window.addEventListener('resize', handleClose);
    return () => {
      window.removeEventListener('scroll', handleClose, true);
      window.removeEventListener('resize', handleClose);
    };
  }, [discountPickerModalData]);

  useEffect(() => {
    if (!isDiscountButtonTimeAllowed && discountPickerModalData) {
      setDiscountPickerModalData(null);
    }
  }, [isDiscountButtonTimeAllowed, discountPickerModalData]);

  useEffect(() => {
    const unsub = safeOnSnapshot(
      doc(db, 'app_settings', 'retail_discount_preview_config'),
      (snap: any) => {
        if (!snap.exists()) return;
        const data = snap.data() || {};
        const nextTiers = normalizeRetailDiscountTiers(data);
        setRetailDiscountTiers(nextTiers);
        safeSetItem(RETAIL_DISCOUNT_PREVIEW_CACHE_KEY, JSON.stringify({ tiers: nextTiers }));
      },
      (err: any) => logFirestoreErrorGracefully(err, 'retail_discount_preview_config'),
      'retail_discount_preview_config'
    );
    return () => unsub();
  }, []);

  const formatTierRangeLabel = (minAmount: number, maxAmount: number | null) =>
    maxAmount !== null
      ? `${formatWithCommas(minAmount)} - ${formatWithCommas(maxAmount)}`
      : `${formatWithCommas(minAmount)}+`;

  const handleOpenRetailDiscountSettings = () => {
    setDraftDiscountTiers(
      retailDiscountTiers.map((t) => ({
        minAmount: String(t.minAmount),
        maxAmount: t.maxAmount !== null ? String(t.maxAmount) : '',
        discountPercents: [...t.discountPercents],
        newPercentInput: '',
      }))
    );
    setNewTierMinInput('');
    setNewTierMaxInput('');
    setNewTierPercentInput('');
    setShowRetailDiscountSettings((prev) => !prev);
  };

  const handleAddPercentToDraftTier = (tierIdx: number) => {
    const rawVal = draftDiscountTiers[tierIdx]?.newPercentInput ?? '';
    const pct = parseArabicNumber(rawVal);
    if (!rawVal.trim() || !Number.isFinite(pct) || pct <= 0 || pct > 100) {
      addToast?.({ title: 'تنبيه', message: 'يرجى إدخال نسبة خصم صحيحة بين 0.1 و 100.', type: 'info' });
      return;
    }
    const roundedPct = Number(pct.toFixed(2));
    setDraftDiscountTiers((prev) =>
      prev.map((row, idx) =>
        idx === tierIdx
          ? {
              ...row,
              discountPercents: Array.from(new Set<number>([...row.discountPercents, roundedPct])).sort((a, b) => a - b),
              newPercentInput: '',
            }
          : row
      )
    );
  };

  const handleAddDraftDiscountTier = () => {
    const minAmt = Math.round(parseArabicNumber(newTierMinInput));
    if (!newTierMinInput.trim() || !Number.isFinite(minAmt) || minAmt < 0) {
      addToast?.({ title: 'تنبيه', message: 'يرجى إدخال مبلغ البداية (من مبلغ) بشكل صحيح.', type: 'info' });
      return;
    }
    const hasMax = Boolean(newTierMaxInput.trim());
    const maxAmt = hasMax ? Math.round(parseArabicNumber(newTierMaxInput)) : null;
    if (hasMax && (maxAmt === null || !Number.isFinite(maxAmt) || maxAmt < minAmt)) {
      addToast?.({ title: 'تنبيه', message: 'يجب أن يكون «إلى مبلغ» أكبر من أو يساوي «من مبلغ».', type: 'info' });
      return;
    }
    const startingPercents: number[] = [];
    if (newTierPercentInput.trim()) {
      const pct = parseArabicNumber(newTierPercentInput);
      if (!Number.isFinite(pct) || pct <= 0 || pct > 100) {
        addToast?.({ title: 'تنبيه', message: 'يرجى إدخال نسبة خصم صحيحة بين 0.1 و 100.', type: 'info' });
        return;
      }
      startingPercents.push(Number(pct.toFixed(2)));
    }
    setDraftDiscountTiers((prev) => [
      ...prev,
      {
        minAmount: String(minAmt),
        maxAmount: maxAmt !== null ? String(maxAmt) : '',
        discountPercents: startingPercents,
        newPercentInput: '',
      },
    ]);
    setNewTierMinInput('');
    setNewTierMaxInput('');
    setNewTierPercentInput('');
  };

  const handleSaveRetailDiscountConfig = async () => {
    if (!isStrictAdmin || isSavingRetailDiscountCfg) return;
    const combinedDraft = draftDiscountTiers.map((row) => {
      const pcts = [...row.discountPercents];
      if (row.newPercentInput.trim()) {
        const pendingPct = parseArabicNumber(row.newPercentInput);
        if (Number.isFinite(pendingPct) && pendingPct > 0 && pendingPct <= 100) {
          pcts.push(Number(pendingPct.toFixed(2)));
        }
      }
      return {
        minAmount: row.minAmount,
        maxAmount: row.maxAmount,
        discountPercents: pcts,
      };
    });

    // Include pending new tier row if Admin typed a starting amount without clicking "+"
    if (newTierMinInput.trim()) {
      const pendingMin = Math.round(parseArabicNumber(newTierMinInput));
      const pendingHasMax = Boolean(newTierMaxInput.trim());
      const pendingMax = pendingHasMax ? Math.round(parseArabicNumber(newTierMaxInput)) : null;
      const pendingPcts: number[] = [];
      if (newTierPercentInput.trim()) {
        const p = parseArabicNumber(newTierPercentInput);
        if (Number.isFinite(p) && p > 0 && p <= 100) pendingPcts.push(Number(p.toFixed(2)));
      }
      if (Number.isFinite(pendingMin) && pendingMin >= 0 && (!pendingHasMax || (pendingMax !== null && pendingMax >= pendingMin))) {
        combinedDraft.push({
          minAmount: String(pendingMin),
          maxAmount: pendingMax !== null ? String(pendingMax) : '',
          discountPercents: pendingPcts,
        });
      }
    }

    // Validate no tier has maxAmount < minAmount
    for (const row of combinedDraft) {
      if (!row.minAmount.trim()) continue;
      const minA = Math.round(parseArabicNumber(row.minAmount));
      if (row.maxAmount.trim()) {
        const maxA = Math.round(parseArabicNumber(row.maxAmount));
        if (!Number.isFinite(maxA) || maxA < minA) {
          addToast?.({
            title: 'تحقق من المبالغ',
            message: `في السقف من ${formatWithCommas(minA)}، يجب أن يكون «إلى مبلغ» أكبر من أو يساوي البداية.`,
            type: 'info',
          });
          return;
        }
      }
    }

    const parsedTiers = normalizeRetailDiscountTiers({
      tiers: combinedDraft.map((row) => ({
        minAmount: parseArabicNumber(row.minAmount),
        maxAmount: row.maxAmount.trim() ? parseArabicNumber(row.maxAmount) : null,
        discountPercents: row.discountPercents,
      })),
    });
    const minThreshold = parsedTiers.length > 0 ? parsedTiers[0].minAmount : 300000;
    const allPercents = Array.from(
      new Set<number>(parsedTiers.flatMap((t) => t.discountPercents))
    ).sort((a, b) => a - b);

    setIsSavingRetailDiscountCfg(true);
    try {
      const payload = {
        tiers: parsedTiers,
        minAmountThreshold: minThreshold,
        discountPercents: allPercents,
        updatedAt: Date.now(),
        updatedBy: currentUser?.name || 'الأدمن',
      };
      await setDoc(doc(db, 'app_settings', 'retail_discount_preview_config'), payload, { merge: true });
      setRetailDiscountTiers(parsedTiers);
      safeSetItem(RETAIL_DISCOUNT_PREVIEW_CACHE_KEY, JSON.stringify({ tiers: parsedTiers }));
      setNewTierMinInput('');
      setNewTierMaxInput('');
      setNewTierPercentInput('');
      setShowRetailDiscountSettings(false);
      addToast?.({
        title: 'تم حفظ سقوف خصم المفرد ✓',
        message:
          parsedTiers.length > 0
            ? `تم تفعيل ${parsedTiers.length} سقف خصم لفواتير المفرد.`
            : 'تم إيقاف قائمة خصم المفرد لعدم وجود سقوف مضافة.',
        type: 'success',
      });
    } catch (err) {
      logFirestoreErrorGracefully(err, 'save_retail_discount_preview_config');
      addToast?.({ title: 'خطأ', message: 'تعذر حفظ الإعدادات حالياً.', type: 'info' });
    } finally {
      setIsSavingRetailDiscountCfg(false);
    }
  };

  // Edit Saved Entry State
  const [editingEntryId, setEditingEntryId] = useState<string | null>(null);
  const [transferModal, setTransferModal] = useState<{
    isOpen: boolean;
    invoiceId: string;
    currentDelegate: string;
    entryIds?: string[];
  } | null>(null);
  const [customerTransferModal, setCustomerTransferModal] = useState<{
    isOpen: boolean;
    entryIds: string[];
    entries: SalesEntry[];
    currentCustomerName: string;
    currentCustomerDisplayName: string;
    currentCustomerCode: string;
    currentCustomerAddress: string;
    currentDelegate: string;
    currentPriceMode: 'retail' | 'wholesale';
  } | null>(null);
  const [transferTargetDelegate, setTransferTargetDelegate] = useState<string>('');
  const [transferCustomerSearch, setTransferCustomerSearch] = useState<string>('');
  const [transferTargetRouteId, setTransferTargetRouteId] = useState<string>('');
  const [transferShowAllRoutes, setTransferShowAllRoutes] = useState<boolean>(false);
  const [isTransferringCustomer, setIsTransferringCustomer] = useState<boolean>(false);
  const [minInvoiceAlertData, setMinInvoiceAlertData] = useState<{
    total: number;
    count: number;
    customerName?: string;
    context?: 'new' | 'edit' | 'deleteItem';
  } | null>(null);
  const [discountEligibleAlertData, setDiscountEligibleAlertData] = useState<{
    customerName: string;
    customerCode: string;
    customerAddress: string;
    delegateName: string;
    invoiceTotal: number;
    itemCount: number;
    discountPercents: number[];
    rangeHint: string;
  } | null>(null);
  const [deleteConfirmation, setDeleteConfirmation] = useState<{
    isOpen: boolean;
    title: string;
    message: string;
    subMessage?: string;
    confirmButtonText: string;
    onConfirm: () => void;
  } | null>(null);
  const [editFormData, setEditFormData] = useState<{
    productName: string;
    categoryName: string;
    quantity: string;
    pieceWeightKg: string;
  }>({
    productName: '',
    categoryName: '',
    quantity: '0',
    pieceWeightKg: '0',
  });

  const handleStartEdit = (entry: SalesEntry) => {
    setEditingEntryId(entry.id);
    if (entry.priceMode) {
      setInvoicePriceMode(entry.priceMode);
    }
    const grams = entry.pieceWeightKg ? Math.round(entry.pieceWeightKg * 1000) : 0;
    setEditFormData({
      productName: entry.productName,
      categoryName: entry.categoryName,
      quantity: String(entry.quantity),
      pieceWeightKg: String(grams),
    });
    setErrorMessage(null);
    setSuccessMessage(null);
  };

  const handleSaveEdit = (id: string) => {
    const qStr = parseArabicDigits(editFormData.quantity.trim());
    const wGramsStr = parseArabicDigits(editFormData.pieceWeightKg.trim());
    const name = editFormData.productName.trim();

    if (!name) {
      setErrorMessage('يرجى كتابة اسم المنتج المراد تعديله');
      return;
    }

    const q = parseInt(qStr, 10);
    const wGrams = parseFloat(wGramsStr);

    if (isNaN(q) || q <= 0) {
      setErrorMessage('يرجى إدخال عدد قطع صحيح أكبر من صفر');
      return;
    }
    if (isNaN(wGrams) || wGrams <= 0) {
      setErrorMessage('يرجى إدخال وزن قطعة صحيح بالغرام أكبر من صفر (مثال: 250)');
      return;
    }

    const pieceWeightKg = wGrams / 1000;
    const totalW = (q * wGrams) / 1000;

    // Get product to calculate carton quantity
    const prod = productsList.find(p => p.productName === name);
    const cq = Number(prod?.cartonQuantity) || 1;
    
    // Find old entry to get its unit
    const oldEntry = safeSavedEntries.find(e => e.id === id);
    const newEnteredQuantity = oldEntry?.entryUnit === 'carton' ? (q / cq) : q;

    // التحقق من أن القيم المحدثة منطقية قبل التمرير
    if (totalW <= 0 || isNaN(totalW)) {
      setErrorMessage('خطأ في حساب الوزن الإجمالي، يرجى التأكد من القيم المدخلة.');
      return;
    }

    // Validate stock for edited quantity
    if (prod) {
      const liveStock = getProductLiveStock(prod);
      const unitsPerCarton = liveStock.unitsPerCarton;
      
      const currentEntryUnits = oldEntry ? (oldEntry.entryUnit === 'carton' ? ((Number(oldEntry.enteredQuantity) || 0) * unitsPerCarton) : oldEntry.quantity) : 0;
      
      // availableUnits = liveStock.totalUnits (which is already baseline - soldToday) + currentEntryUnits
      const availableUnits = liveStock.totalUnits + currentEntryUnits;
      
      if (q > availableUnits) {
        const availCartons = Math.floor(availableUnits / unitsPerCarton);
        const availPieces = availableUnits % unitsPerCarton;
        setErrorMessage(`الكمية المطلوبة تتجاوز المخزون المتوفر للمنتج (${prod.productName}). المتاح: ${availCartons} كارتون و ${availPieces} قطعة.`);
        return;
      }
    }

    // التحقق الصارم من شروط حفظ الفاتورة بعد التعديل (ألا يقل عن 2 أصناف ولا يقل عن 25,000 د.ع)
    // استثناء: عند إدخال أو تعديل الفاتورة من قبل الأدمن يتم رفع هذا الشرط بالكامل
    const isAdminUser = Boolean(currentUser?.isAdmin || currentUser?.role === 'admin');
    if (!isAdminUser && oldEntry) {
      const targetCustomerCode = oldEntry.customerCode ? String(oldEntry.customerCode).trim() : '';
      const targetCustomerName = oldEntry.customerName ? oldEntry.customerName.trim().toLowerCase() : '';

      const invoiceEntries = safeSavedEntries.filter(e => {
        const isSameDate = (e.dateString === oldEntry.dateString) || (!e.dateString && !oldEntry.dateString);
        const matchCode = targetCustomerCode && e.customerCode && String(e.customerCode).trim() === targetCustomerCode;
        const matchName = e.customerName && e.customerName.trim().toLowerCase() === targetCustomerName;
        return isSameDate && (matchCode || matchName);
      });

      // محاكاة الفاتورة بعد التعديل
      const simulatedEntries = invoiceEntries.map(e => {
        if (e.id === id) {
          return {
            ...e,
            productName: name,
            quantity: q,
            priceMode: e.priceMode || invoicePriceMode
          };
        }
        return e;
      });

      const simulatedUniqueProducts = new Set(simulatedEntries.map(e => e.productName)).size;
      const simulatedTotalPrice = simulatedEntries.reduce((sum, e) => {
        const p = productsList.find(prodItem => prodItem.productName === e.productName);
        if (e.id === id) {
          const mode = e.priceMode || invoicePriceMode;
          const isWs = mode === 'wholesale';
          const base = p ? (isWs ? (p.wholesalePrice || 0) : (p.retailPrice || 0)) : 0;
          const matchedDisc = findMatchingDiscountPromotion(discountPromotions, p?.productCode, e.productName, e.quantity, mode);
          const effective = calculateDiscountedPiecePrice(base, matchedDisc?.discountPercent || 0);
          return sum + (effective * e.quantity);
        }
        const price = getEffectiveEntryUnitPrice(e, p);
        return sum + (price * e.quantity);
      }, 0);

      // شرط الـ 25 ألف و 2 أصناف يطبق فقط على الفواتير الجديدة ويستثنى في حالة التعديل عند الأدمن
      const isAdminUser = Boolean(currentUser?.isAdmin || currentUser?.role === 'admin');
      if (!isAdminUser && (simulatedUniqueProducts < 2 || simulatedTotalPrice < 25000)) {
        setMinInvoiceAlertData({
          total: simulatedTotalPrice,
          count: simulatedUniqueProducts,
          customerName: oldEntry.customerName,
          context: 'edit'
        });
        return;
      }
    }

    updateSalesEntry(id, {
      productName: name,
      categoryName: editFormData.categoryName,
      quantity: q,
      pieceWeightKg: pieceWeightKg,
      totalWeightKg: totalW,
      enteredQuantity: newEnteredQuantity,
    });

    setEditingEntryId(null);
    setSuccessMessage('تم تعديل المنتج ومزامنة البيانات بنجاح ✅');
    setErrorMessage(null);
    setTimeout(() => setSuccessMessage(null), 3000);
  };

  const handleCancelEdit = () => {
    setEditingEntryId(null);
  };

  const defaultCategory = DEFAULT_CATEGORIES_LIST[0] || 'قشطة';

  const getEffectivePieces = (quantityStr: string | number, productName: string, entryUnit?: 'piece' | 'carton'): number => {
    const q = typeof quantityStr === 'string' ? parseInt(parseArabicDigits(quantityStr.trim()), 10) || 0 : quantityStr;
    if (entryUnit === 'carton') {
      const prod = productsList.find(p => p.productName === productName);
      const cartonQuantity = Number(prod?.cartonQuantity) || 1;
      return q * cartonQuantity;
    }
    return q;
  };

  // Active delegate details
  const getProductCode = (productName: string) => {
    const match = productSuggestions.find(p => p.name === productName);
    return match ? match.code : '000';
  };

  const getCartonsDisplay = (productName: string, quantity: number) => {
    const productItem = productsList.find(p => p.productName === productName);
    if (productItem && productItem.cartonQuantity) {
      const cq = Number(productItem.cartonQuantity);
      if (cq > 0 && quantity >= cq) {
        const cartons = Math.floor(quantity / cq);
        const remainder = quantity % cq;
        return cartons + (remainder > 0 ? ` كرتون و ${remainder} ق` : ' كرتون');
      }
    }
    return null;
  };

  const activeDelegateName = currentUser?.isAdmin ? selectedDelegate : currentUser?.name;
  const isRafat = activeDelegateName === 'رأفت جمال';
  const isCompleted = completedDelegates[activeDelegateName || ''] || false;
  
  // حماية آمنة للبحث
  const safeDelegateAccounts = Array.isArray(delegateAccounts) ? delegateAccounts : [];
  const safeDelegateTargets = Array.isArray(delegateTargets) ? delegateTargets : [];
  const safeSavedEntries = Array.isArray(savedEntries) ? savedEntries : [];
  const uniqueCustomerNames = Array.from(new Set(safeSavedEntries.map(e => e.customerName).filter(Boolean))).sort();
  // Unique list of product names extracted from products database and invoices
  const availableProductNames = useMemo(() => {
    const namesSet = new Set<string>();
    if (Array.isArray(productsList)) {
      productsList.forEach((p) => {
        const name = (p?.productName || '').trim();
        if (name) namesSet.add(name);
      });
    }
    if (Array.isArray(safeSavedEntries)) {
      safeSavedEntries.forEach((e) => {
        const name = (e?.productName || '').trim();
        if (name) namesSet.add(name);
      });
    }
    return Array.from(namesSet).sort((a, b) => a.localeCompare(b, 'ar'));
  }, [productsList, safeSavedEntries]);

  const normalizeProductSearch = (str: any): string => {
    if (!str) return '';
    return parseArabicDigits(String(str))
      .trim()
      .toLowerCase()
      .replace(/[أإآٱ]/g, 'ا')
      .replace(/ة/g, 'ه')
      .replace(/[يى]/g, 'ي')
      .replace(/[\u064B-\u065F\u0670]/g, '')
      .replace(/\s+/g, ' ');
  };

  const productNameToCodeMap = useMemo(() => {
    const map = new Map<string, string>();
    if (Array.isArray(productsList)) {
      productsList.forEach((p) => {
        if (p?.productName) {
          const normName = normalizeProductSearch(p.productName);
          const code = String(p.productCode || '').trim();
          if (normName && code) map.set(normName, code);
        }
      });
    }
    return map;
  }, [productsList]);

  const filteredAvailableProductNames = useMemo(() => {
    if (!debouncedProductSearchTerm.trim()) {
      return availableProductNames;
    }
    const q = normalizeProductSearch(debouncedProductSearchTerm);
    return availableProductNames.filter((pName) => {
      const normName = normalizeProductSearch(pName);
      if (normName.includes(q)) return true;
      const code = productNameToCodeMap.get(normName) || '';
      if (normalizeProductSearch(code).includes(q)) return true;
      return false;
    });
  }, [availableProductNames, debouncedProductSearchTerm, productNameToCodeMap]);
  const activeAccountObj = safeDelegateAccounts.find((a) => a.delegateName === activeDelegateName);

  const transferAvailableDelegates = useMemo(() => {
    const set = new Set<string>(delegatesList);
    routes.forEach((r) => {
      const del = (r.delegateName || '').trim();
      if (del) set.add(del);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'ar'));
  }, [delegatesList, routes]);

  const transferCandidateRoutes = useMemo(() => {
    const normTargetDel = normalizeArabicText(transferTargetDelegate);
    const deduped = new Map<string, (typeof routes)[number]>();

    routes.forEach((r) => {
      if (!transferShowAllRoutes && normTargetDel) {
        const rDel = normalizeArabicText(r.delegateName || '');
        if (!rDel || (!rDel.includes(normTargetDel) && !normTargetDel.includes(rDel))) {
          return;
        }
      }
      const cleanCode = parseArabicDigits(String(r.customerCode || '')).trim().replace(/\.0+$/, '').toLowerCase();
      const isRealCode = cleanCode !== '' && !/^cust-\d+$/i.test(cleanCode);
      const delKey = normalizeArabicText(r.delegateName || '');
      const key = isRealCode
        ? `code:${cleanCode}::${delKey}`
        : `name:${normalizeArabicText(r.customerName || '')}::${delKey}`;

      const existing = deduped.get(key);
      if (!existing) {
        deduped.set(key, r);
      } else {
        const existingScore = (existing.customerPhone ? 1 : 0) + (existing.customerAddress ? 1 : 0);
        const curScore = (r.customerPhone ? 1 : 0) + (r.customerAddress ? 1 : 0);
        if (curScore > existingScore) deduped.set(key, r);
      }
    });

    const list = Array.from(deduped.values()).sort((a, b) =>
      String(a.customerName || '').localeCompare(String(b.customerName || ''), 'ar')
    );

    const rawQ = parseArabicDigits(transferCustomerSearch).trim();
    if (!rawQ) return list;
    const qLower = rawQ.toLowerCase();
    const qNorm = normalizeArabicText(rawQ);
    return list.filter((r) => {
      const codeStr = parseArabicDigits(String(r.customerCode || '')).trim().replace(/\.0+$/, '').toLowerCase();
      const nameNorm = normalizeArabicText(r.customerName || '');
      const addrNorm = normalizeArabicText(r.customerAddress || '');
      const delNorm = normalizeArabicText(r.delegateName || '');
      return (
        (codeStr !== '' && codeStr.includes(qLower)) ||
        (qNorm !== '' && (nameNorm.includes(qNorm) || addrNorm.includes(qNorm) || delNorm.includes(qNorm)))
      );
    });
  }, [routes, transferTargetDelegate, transferShowAllRoutes, transferCustomerSearch]);

  const selectedTransferTargetRoute = useMemo(
    () =>
      transferCandidateRoutes.find((r) => r.id === transferTargetRouteId) ||
      routes.find((r) => r.id === transferTargetRouteId) ||
      null,
    [transferCandidateRoutes, routes, transferTargetRouteId]
  );

  const transferPriceSummary = useMemo(() => {
    if (!customerTransferModal || !selectedTransferTargetRoute) return null;
    const targetIsWholesale = selectedTransferTargetRoute.customerType === 'جملة';
    const currentIsWholesale = customerTransferModal.currentPriceMode === 'wholesale';

    const currentTotal = customerTransferModal.entries.reduce((sum, e) => {
      if (e.isGift) return sum;
      const normName = (e.productName || '').trim().toLowerCase();
      const prod = productsList.find((p) => (p.productName || '').trim().toLowerCase() === normName);
      if (!prod) return sum;
      const unitPrice = getEffectiveEntryUnitPrice(e, prod, currentIsWholesale ? 'wholesale' : 'retail');
      return sum + unitPrice * (Number(e.quantity) || 0);
    }, 0);

    const newTotal = customerTransferModal.entries.reduce((sum, e) => {
      if (e.isGift) return sum;
      const normName = (e.productName || '').trim().toLowerCase();
      const prod = productsList.find((p) => (p.productName || '').trim().toLowerCase() === normName);
      if (!prod) return sum;
      const ws = typeof prod.wholesalePrice === 'string' ? parseArabicNumber(prod.wholesalePrice) : Number(prod.wholesalePrice) || 0;
      const rt = typeof prod.retailPrice === 'string' ? parseArabicNumber(prod.retailPrice) : Number(prod.retailPrice) || 0;
      const basePrice = targetIsWholesale ? (ws > 0 ? ws : rt) : (rt > 0 ? rt : ws);
      const matchedDisc = findMatchingDiscountPromotion(
        discountPromotions,
        prod.productCode,
        prod.productName,
        Number(e.quantity) || 0,
        targetIsWholesale ? 'wholesale' : 'retail'
      );
      return sum + calculateDiscountedPiecePrice(basePrice, matchedDisc?.discountPercent || 0) * (Number(e.quantity) || 0);
    }, 0);

    return {
      currentTotal,
      newTotal,
      targetCustomerType: (targetIsWholesale ? 'جملة' : 'مفرد') as 'مفرد' | 'جملة',
      targetPriceMode: (targetIsWholesale ? 'wholesale' : 'retail') as 'retail' | 'wholesale',
    };
  }, [customerTransferModal, selectedTransferTargetRoute, productsList, discountPromotions]);

  const handleConfirmCustomerTransfer = async () => {
    if (!isStrictAdmin || !customerTransferModal || isTransferringCustomer) return;
    const chosenDelegate = transferTargetDelegate.trim();
    if (!chosenDelegate) {
      addToast?.({
        title: 'بيانات ناقصة',
        message: 'يجب تحديد اسم المندوب الجديد أولاً.',
        type: 'info',
      });
      return;
    }
    if (!selectedTransferTargetRoute) {
      addToast?.({
        title: 'بيانات ناقصة',
        message: 'يجب تحديد اسم الزبون الجديد أولاً.',
        type: 'info',
      });
      return;
    }

    const newCustomerName = String(selectedTransferTargetRoute.customerName || '').trim();
    const newCustomerCode = String(selectedTransferTargetRoute.customerCode || '').trim();
    const newCustomerAddress = String(selectedTransferTargetRoute.customerAddress || '').trim();
    const newCustomerPhone = String(selectedTransferTargetRoute.customerPhone || '').trim();
    const newCustomerType: 'مفرد' | 'جملة' = selectedTransferTargetRoute.customerType === 'جملة' ? 'جملة' : 'مفرد';
    const newPriceMode: 'retail' | 'wholesale' = newCustomerType === 'جملة' ? 'wholesale' : 'retail';

    const isSameDelegate = normalizeArabicText(chosenDelegate) === normalizeArabicText(customerTransferModal.currentDelegate);
    const isSameCustomerName = normalizeArabicText(newCustomerName) === normalizeArabicText(customerTransferModal.currentCustomerName);
    const isSameCode =
      newCustomerCode &&
      customerTransferModal.currentCustomerCode &&
      newCustomerCode.replace(/\.0+$/, '').toLowerCase() === customerTransferModal.currentCustomerCode.replace(/\.0+$/, '').toLowerCase();

    if (isSameDelegate && (isSameCode || isSameCustomerName)) {
      addToast?.({
        title: 'تنبيه',
        message: 'الزبون والمندوب المختاران مطابقان للفاتورة الحالية بالفعل.',
        type: 'info',
      });
      return;
    }

    setIsTransferringCustomer(true);
    try {
      const targetInvoiceId =
        customerTransferModal.entries[0]?.invoiceId ||
        `inv_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

      await Promise.all(
        customerTransferModal.entryIds.map((entryId) =>
          updateSalesEntry(entryId, {
            invoiceId: targetInvoiceId,
            delegateName: chosenDelegate,
            customerName: newCustomerName,
            customerCode: newCustomerCode,
            customerAddress: newCustomerAddress,
            customerPhone: newCustomerPhone,
            customerType: newCustomerType,
            priceMode: newPriceMode,
          })
        )
      );

      await markCustomerVisitedToday(newCustomerCode, newCustomerName);

      addToast?.({
        title: 'تم تحويل البضاعة والفاتورة بنجاح ✅',
        message: `من (${customerTransferModal.currentCustomerDisplayName}) إلى (${newCustomerName}) • المندوب: ${chosenDelegate} • الأسعار: ${newCustomerType}`,
        type: 'success',
        delegateName: chosenDelegate,
      });

      setCustomerTransferModal(null);
      setTransferTargetDelegate('');
      setTransferCustomerSearch('');
      setTransferTargetRouteId('');
      setTransferShowAllRoutes(false);
    } catch (err) {
      console.error('Error transferring customer invoice:', err);
      addToast?.({
        title: 'تعذر التحويل',
        message: 'حدث خطأ أثناء تحويل البضاعة إلى الزبون الجديد.',
        type: 'info',
      });
    } finally {
      setIsTransferringCustomer(false);
    }
  };

  // Active delegate targets
  const delCategoryTargets = safeDelegateTargets.filter((t) => t.delegateName === activeDelegateName);
  const dailyTargetKg = delCategoryTargets.reduce((sum, t) => sum + t.dailyTargetWeightKg, 0) || 800;

  // Saved metrics for active delegate
  // Saved metrics for active delegate (Audited & Unified)
  const totalSavedWeight = safeSavedEntries.reduce((sum, e) => sum + (Number(e.totalWeightKg) || 0), 0);
  const totalSavedQuantity = safeSavedEntries.reduce((sum, e) => sum + (Number(e.quantity) || 0), 0);
  const totalSavedPrice = safeSavedEntries.reduce((sum, e) => {
    if (e.isGift) return sum;
    const prod = productsList.find(p => p.productName === e.productName);
    const price = getEffectiveEntryUnitPrice(e, prod);
    return sum + (price * (Number(e.quantity) || 0));
  }, 0);

  const dailyPct = dailyTargetKg > 0 ? (totalSavedWeight / dailyTargetKg) * 100 : 0;

  const { modalTotalWeight, modalTotalPrice } = useMemo(() => {
    const delegateEntries = safeSavedEntries.filter(e => e.delegateName === activeDelegateName);
    const weight = delegateEntries.reduce((sum, e) => sum + (Number(e.totalWeightKg) || 0), 0);
    const price = delegateEntries.reduce((sum, e) => {
      if (e.isGift) return sum;
      const prod = productsList.find(p => p.productName === e.productName);
      const price = getEffectiveEntryUnitPrice(e, prod);
      return sum + (price * (Number(e.quantity) || 0));
    }, 0);
    return { modalTotalWeight: weight, modalTotalPrice: price };
  }, [safeSavedEntries, activeDelegateName, productsList]);

  const [isDashboardCardExpanded, setIsDashboardCardExpanded] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('entry_dashboard_expanded');
      return saved === null ? true : saved === 'true';
    } catch {
      return true;
    }
  });
  const [isCategoryTargetsExpanded, setIsCategoryTargetsExpanded] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('entry_category_targets_expanded');
      return saved === null ? true : saved === 'true';
    } catch {
      return true;
    }
  });

  useEffect(() => {
    safeSetItem('entry_dashboard_expanded', String(isDashboardCardExpanded));
  }, [isDashboardCardExpanded]);

  useEffect(() => {
    safeSetItem('entry_category_targets_expanded', String(isCategoryTargetsExpanded));
  }, [isCategoryTargetsExpanded]);

  // Live Daily Performance Stats: Fully Audited and Unified across invoices, weights, amounts, and routes
  const dailyPerformanceStats = useMemo(() => {
    // 1. Determine active delegate scope
    const targetDelegate = currentUser?.isAdmin
      ? (savedEntriesFilterDelegate !== 'الكل' ? savedEntriesFilterDelegate : (selectedDelegate !== 'الكل' ? selectedDelegate : ''))
      : (currentUser?.name || '');

    const stats = calculateUnifiedSalesStats(selectedDate, targetDelegate || 'الكل');

    // Filter today's entries according to active delegate scope
    const scopedEntries = targetDelegate
      ? safeSavedEntries.filter(e => normalizeArabicText(e.delegateName || '') === normalizeArabicText(targetDelegate))
      : safeSavedEntries;

    // Remaining stores in route for today
    let todayDayName = '';
    try {
      todayDayName = new Intl.DateTimeFormat('ar-IQ', { weekday: 'long', timeZone: 'Asia/Baghdad' }).format(new Date());
    } catch {
      todayDayName = getFormattedWeekday();
    }
    const normToday = normalizeArabicText(todayDayName);

    // Filter routes for active delegate and today's path weekday
    const todayStores = routes.filter(r => {
      if (targetDelegate) {
        if (normalizeArabicText(r.delegateName) !== normalizeArabicText(targetDelegate)) return false;
      }
      const normPath = normalizeArabicText(getEffectiveRouteDay(r) || '');
      return normPath.includes(normToday) || normToday.includes(normPath);
    });

    // Customer codes and names visited / registered today
    const visitedCodes = new Set<string>();
    const visitedNames = new Set<string>();

    scopedEntries.forEach(e => {
      if (e.customerCode) visitedCodes.add(String(e.customerCode).trim());
      if (e.customerName) visitedNames.add(normalizeArabicText(e.customerName));
    });

    const visitedRouteStoresCount = todayStores.filter(r => {
      const code = String(r.customerCode || '').trim();
      const name = normalizeArabicText(r.customerName || '');
      const isVisitedByCode = Boolean(code && visitedCodes.has(code));
      const isVisitedByName = Boolean(name && visitedNames.has(name));
      return isVisitedByCode || isVisitedByName;
    }).length;

    const remainingStoresCount = Math.max(0, todayStores.length - visitedRouteStoresCount);

    const activeDelegateDisplay = targetDelegate || (currentUser?.isAdmin ? 'جميع المندوبين' : currentUser?.name || 'المندوب');

    return {
      totalInvoicesCount: stats.totalInvoicesCount,
      totalSalesPrice: stats.totalSalesPrice,
      totalSalesWeight: stats.totalSalesWeight,
      retailInvoicesCount: stats.retailInvoicesCount,
      retailSalesWeight: stats.retailSalesWeight,
      retailSalesPrice: stats.retailSalesPrice,
      wholesaleInvoicesCount: stats.wholesaleInvoicesCount,
      wholesaleSalesWeight: stats.wholesaleSalesWeight,
      wholesaleSalesPrice: stats.wholesaleSalesPrice,
      todayDayName,
      totalRouteStoresCount: todayStores.length,
      remainingStoresCount,
      visitedRouteStoresCount,
      activeDelegateDisplay
    };
  }, [calculateUnifiedSalesStats, selectedDate, safeSavedEntries, routes, currentUser, selectedDelegate, savedEntriesFilterDelegate]);

  // Initialize default 6 rows with unique keys
  const [gridRows, setGridRows] = useState<GridRow[]>(() => {
    const saved = localStorage.getItem('entry_draft_gridRows');
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      } catch (e) {}
    }
    return Array.from({ length: 6 }, (_, i) => ({
      id: `row_${Date.now()}_${i}_${Math.random().toString(36).substring(2, 6)}`,
      category: defaultCategory,
      pieceWeight: '',
      quantity: '',
      productName: '',
    }));
  });

  useEffect(() => {
    safeSetItem('entry_draft_customerName', customerName);
    safeSetItem('entry_draft_customerCode', customerCode);
    safeSetItem('entry_draft_customerAddress', customerAddress);
    safeSetItem('entry_draft_gridRows', JSON.stringify(gridRows));
  }, [customerName, customerCode, customerAddress, gridRows]);

  const currentGridTotalKg = useMemo(() => {
    return gridRows.reduce((sum, row) => {
      const q = getEffectivePieces(row.quantity, row.productName, row.entryUnit || 'piece');
      const g = parseFloat(parseArabicDigits(row.pieceWeight.trim())) || 0;
      return sum + (q * g) / 1000;
    }, 0);
  }, [gridRows]);

  const handleRowChange = (id: string, field: keyof GridRow, value: string) => {
    const normalizedValue =
      field === 'pieceWeight' || field === 'quantity' ? parseArabicDigits(value) : value;

    setGridRows((prev) => {
      const rowIndex = prev.findIndex((r) => r.id === id);
      const updated = prev.map((row) => (row.id === id ? { ...row, [field]: normalizedValue } : row));

      if (rowIndex >= prev.length - 2 && normalizedValue.trim().length > 0) {
        const isLastRowFilled = updated[updated.length - 1].productName.trim() !== '' ||
                                updated[updated.length - 1].quantity.trim() !== '' ||
                                updated[updated.length - 1].pieceWeight.trim() !== '';
        
        if (rowIndex === prev.length - 1 || (rowIndex === prev.length - 2 && isLastRowFilled)) {
          updated.push({
            id: `row_${Date.now()}_${updated.length}_${Math.random().toString(36).substring(2, 6)}`,
            category: defaultCategory,
            pieceWeight: '',
            quantity: '',
            productName: '',
          });
        }
      }

      return updated;
    });
    setErrorMessage(null);
    setSuccessMessage(null);
  };

  const handleAddMoreRows = () => {
    setGridRows((prev) => [
      ...prev,
      ...Array.from({ length: 6 }, (_, i) => ({
        id: `row_${Date.now()}_${prev.length + i}_${Math.random().toString(36).substring(2, 6)}`,
        category: defaultCategory,
        pieceWeight: '',
        quantity: '',
        productName: '',
      })),
    ]);
  };

  const handleClearGrid = () => {
    setGridRows(
      Array.from({ length: 6 }, (_, i) => ({
        id: `row_clear_${Date.now()}_${i}_${Math.random().toString(36).substring(2, 6)}`,
        category: defaultCategory,
        pieceWeight: '',
        quantity: '',
        productName: '',
      }))
    );
    setCustomerName('');
    setCustomerCode('');
    setCustomerAddress('');
    setErrorMessage(null);
    setSuccessMessage(null);
  };

  const handleWhatsAppInvoice = async (customerName: string, entries: typeof safeSavedEntries, targetPhoneOverride?: string) => {
    const invoiceKey = getInvoiceKey(entries[0]);
    setIsSharingWhatsApp(invoiceKey);

    // Defer the heavy work to the next frame to allow the loading state to render first
    await new Promise(resolve => setTimeout(resolve, 100));

    const delegateName = entries[0]?.delegateName || 'غير محدد';
    const customerAddress = entries[0]?.customerAddress || '';
    
    // 1. Clean the customer name for the filename and message
    const phoneRegex = /(?:\+964|0)?7[3-9]\d[\s-]?\d{3}[\s-]?\d{4}/;
    let actualCustomerName = customerName.split(' | الزبون: ').pop() || customerName;
    actualCustomerName = actualCustomerName.replace(phoneRegex, '').replace(/[|\\/?:*"><]/g, '').replace(/^[\s-–—:]+|[\s-–—:]+$/g, '').trim() || 'زبون';
    
    let customerPhone = targetPhoneOverride || getCustomerPhoneForInvoice(entries, customerName);
    const phoneMatch = customerName.match(phoneRegex);
    if (phoneMatch && !customerPhone) {
      customerPhone = phoneMatch[0];
    }
    
    const invoicePriceModeStr = entries[0]?.priceMode === 'wholesale' ? 'جملة' : 'مفرد';
    const entryDate = entries[0]?.timestamp ? new Date(entries[0].timestamp) : new Date();
    const formattedDate = `${String(entryDate.getDate()).padStart(2, '0')}/${String(entryDate.getMonth() + 1).padStart(2, '0')}/${entryDate.getFullYear()}`;
    const formattedTime = `${String(entryDate.getHours()).padStart(2, '0')}:${String(entryDate.getMinutes()).padStart(2, '0')}:${String(entryDate.getSeconds()).padStart(2, '0')}`;

    const container = document.createElement('div');
    container.style.position = 'fixed';
    container.style.top = '-9999px';
    container.style.left = '-9999px';
    container.style.width = '350px';
    container.style.background = '#ffffff';
    container.style.fontFamily = "'Segoe UI', Tahoma, Geneva, Verdana, sans-serif";
    container.style.padding = '14px 16px';
    container.style.color = '#000000';
    container.style.direction = 'rtl';
    container.style.boxSizing = 'border-box';
    container.style.border = '1px solid #000';

    let rowsHtml = '';
    let totalPrice = 0;
    
    entries.forEach((e, idx) => {
      const isGift = Boolean(e.isGift);
      const prod = productsList.find(p => p.productName === e.productName);
      const priceInfo = getEffectiveEntryPriceInfo(e, prod);
      const price = isGift ? 0 : priceInfo.effectiveUnitPrice;
      const rowPrice = price * e.quantity;
      totalPrice += rowPrice;
      
      const cartonQty = Number(prod?.cartonQuantity) || 1;
      let qtyMain = `${e.quantity} قطعة`;
      let qtySub = '';

      if (cartonQty > 1) {
        if (e.quantity % cartonQty === 0) {
          const cartons = e.quantity / cartonQty;
          qtyMain = `${cartons} كارتون`;
          qtySub = `(${e.quantity} قطعة)`;
        } else if (e.quantity >= cartonQty) {
          const fullCartons = Math.floor(e.quantity / cartonQty);
          const remainder = e.quantity % cartonQty;
          qtyMain = `${fullCartons} كارتون`;
          if (remainder > 0) {
            qtyMain += ` و ${remainder} ق`;
          }
          qtySub = `(${e.quantity} قطعة)`;
        } else {
          qtyMain = `${e.quantity} قطعة`;
          qtySub = '';
        }
      }

      // Column order in visual (RTL): # (right), Product, Quantity, Price (left)
      rowsHtml += `
        <tr style="border-bottom: 1px dashed #bbb;">
          <td style="padding: 7px 2px; text-align: center; font-size: 13px; font-weight: bold; color: #000; width: 8%;">
            ${idx + 1}
          </td>
          <td style="padding: 7px 4px; text-align: right; font-size: 12px; font-weight: bold; line-height: 1.25; color: #000; width: 42%;">
            ${isGift ? '<span style="color: #b45309;">[هدية] </span>' : ''}${escapeHtml(e.productName)}${!isGift && priceInfo.discountPercent > 0 ? `<span style="color: #047857; font-size: 10px;"> (خصم ${escapeHtml(priceInfo.discountPercent)}%)</span>` : ''}
          </td>
          <td style="padding: 7px 2px; text-align: center; font-size: 12px; line-height: 1.2; width: 25%;">
            <div style="font-weight: 900; color: #000;">${qtyMain}</div>
            ${qtySub ? `<div style="font-size: 10px; color: #444; font-weight: bold;">${qtySub}</div>` : ''}
          </td>
          <td style="padding: 7px 2px; text-align: left; font-size: 13px; font-weight: bold; white-space: nowrap; width: 25%;">
            ${formatWithCommas(rowPrice, true)} د.ع
          </td>
        </tr>
      `;
    });

    const displayPhone = customerPhone ? parseArabicDigits(customerPhone).replace(/\D/g, '') : '';

    container.innerHTML = `
      <div style="text-align: center; margin-bottom: 4px;">
        <img src="${logoImg}" style="height: 48px; max-width: 100px; object-fit: contain; margin: 0 auto 4px auto; display: block;" />
        <div style="font-size: 16px; font-weight: 900; color: #000; text-align: center;">تطبيق ياسر للمبيعات | كالة فرع صلاح الدين</div>
      </div>
      <div style="border-top: 1.5px dashed #000; margin: 8px 0;"></div>
      
      <div style="display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 8px;">
        <div style="text-align: left; font-family: monospace; font-size: 11px; font-weight: bold; color: #000; line-height: 1.3; direction: ltr;">
          ,${formattedDate}<br/>${formattedTime}
        </div>
        <div style="text-align: right; flex: 1;">
          <div style="font-size: 20px; font-weight: 900; color: #000;">اسم الزبون: ${escapeHtml(actualCustomerName)}</div>
          ${displayPhone ? `
            <div style="font-size: 22px; font-weight: 900; font-family: monospace; direction: ltr; text-align: right; margin-top: 2px; color: #000;">${escapeHtml(displayPhone)}-</div>
            <div style="text-align: right; margin-top: 4px;">
              <span style="border: 2px solid #000; border-radius: 6px; padding: 2px 10px; font-size: 14px; font-weight: 900; font-family: monospace; background: #fff; display: inline-block; direction: ltr;">${escapeHtml(displayPhone)}</span>
            </div>
          ` : ''}
        </div>
      </div>

      <div style="font-size: 13px; font-weight: bold; color: #000; line-height: 1.5; margin-bottom: 6px;">
        <div style="display: flex; justify-content: flex-end; align-items: center; gap: 4px;">
          <span>${escapeHtml(delegateName || 'غير محدد')}</span>
          <span style="font-weight: 900;">:اسم المندوب</span>
          <span style="font-size: 11px; color: #444; font-weight: normal; margin-right: 4px;">(غير محدد)</span>
        </div>
        <div style="display: flex; justify-content: flex-end; align-items: center; gap: 4px;">
          <span>${escapeHtml(customerAddress || 'غير محدد')}</span>
          <span style="font-weight: 900;">:عنوان الزبون</span>
        </div>
      </div>

      <div style="border-top: 1.5px dashed #000; margin: 8px 0;"></div>
      
      <table style="width: 100%; border-collapse: collapse; margin-bottom: 6px;">
        <thead>
          <tr style="border-top: 2px solid #000; border-bottom: 2px solid #000;">
            <th style="padding: 6px 2px; text-align: center; font-size: 13px; font-weight: 900; width: 8%;">#</th>
            <th style="padding: 6px 4px; text-align: right; font-size: 13px; font-weight: 900; width: 42%;">المنتج</th>
            <th style="padding: 6px 2px; text-align: center; font-size: 13px; font-weight: 900; width: 25%;">الكمية</th>
            <th style="padding: 6px 2px; text-align: left; font-size: 13px; font-weight: 900; width: 25%;">السعر (${invoicePriceModeStr})</th>
          </tr>
        </thead>
        <tbody>${rowsHtml}</tbody>
      </table>

      <div style="border-top: 2px solid #000; border-bottom: 2px solid #000; padding: 8px 4px; display: flex; justify-content: space-between; align-items: center; margin: 6px 0 10px 0;">
        <div style="font-size: 19px; font-weight: 900; text-align: left;">${formatWithCommas(totalPrice, true)} د.ع</div>
        <div style="font-size: 18px; font-weight: 900; text-align: right;">الإجمالي</div>
      </div>

      <div style="border: 1.5px solid #000; padding: 6px 8px; text-align: center; font-size: 12px; font-weight: 900; color: #000; margin-bottom: 8px;">ملاحظة: قد تختلف الكميات اعلاه لنفاد المخزون.</div>
      <div style="border: 1.5px solid #0b3b8c; padding: 6px 8px; text-align: center; font-size: 13px; font-weight: 900; color: #000;">رقم المبيعات : 07718458337</div>
    `;

    try {
      const fileName = `فاتورة-${actualCustomerName.replace(/\s+/g, '-')}.jpg`;
      const blob = await captureInvoiceToBlob(container, {
        scale: 1.6,
        quality: 0.78,
        maxWidth: 720,
      });

      const message = `🧾 *فاتورة مبيعات - تطبيق كالة*\n👤 *الزبون:* ${actualCustomerName}\n💰 *الإجمالي:* ${formatWithCommas(totalPrice, true)} د.ع\n*(صورة الفاتورة مرفقة)*`;

      await shareOrDownloadInvoice({
        blob,
        fileName,
        message,
        customerPhone,
        actualCustomerName,
        addToast,
      });
    } catch (err) {
      if (container.parentNode) document.body.removeChild(container);
      console.error('Error generating image:', err);
      alert('حدث خطأ أثناء توليد صورة الفاتورة');
    } finally {
      setIsSharingWhatsApp(null);
    }
  };

  const handlePrintInvoice = (customerName: string, entries: typeof safeSavedEntries) => {
    const delegateName = entries[0]?.delegateName || 'غير محدد';
    const customerAddress = entries[0]?.customerAddress || '';
    const priceMode = entries[0]?.priceMode === 'wholesale' ? 'wholesale' : 'retail';
    const customerPhone = getCustomerPhoneForInvoice(entries, customerName);
    const customerCode = customerName.includes('كود:') ? customerName.split('كود: ')[1].split(' |')[0] : '';

    printInvoiceDirectly({
      customerName,
      customerCode,
      customerPhone,
      customerAddress,
      delegateName,
      timestamp: entries[0]?.timestamp || Date.now(),
      priceMode,
      entries: entries.map((e) => ({
        productName: e.productName,
        quantity: e.quantity,
        isGift: Boolean(e.isGift),
        priceMode: e.priceMode,
        discountPercent: e.discountPercent,
        originalUnitPrice: e.originalUnitPrice,
        discountedUnitPrice: e.discountedUnitPrice,
      })),
      productsList,
    });
  };

  const handleSaveGrid = async () => {
    if (isCompleted) {
      setErrorMessage('لا يمكن حفظ فواتير جديدة بعد إكمال مبيعات اليوم');
      return;
    }
    const trimmedCustomerName = customerName.trim();
    if (!trimmedCustomerName) {
      setErrorMessage('تنبيه: لم تقم بإدخال اسم الزبون!');
      return;
    }
    
    if (!invoicePriceMode) {
      setErrorMessage('تنبيه: يرجى اختيار نوع السعر (مفرد أو جملة) قبل الحفظ');
      return;
    }

    const itemsToSave: {
      productName: string;
      categoryName: string;
      quantity: number;
      entryUnit?: 'piece' | 'carton';
      enteredQuantity?: number;
      pieceWeightKg: number;
      totalWeightKg: number;
      delegateName: string;
      dateString: string;
      customerName: string;
      customerCode?: string;
      customerAddress?: string;
      priceMode?: 'retail' | 'wholesale';
      invoiceId?: string;
      isGift?: boolean;
      giftPromotionId?: string;
      discountPercent?: number;
      originalUnitPrice?: number;
      discountedUnitPrice?: number;
      discountPromotionId?: string;
    }[] = [];

    let invalidFound = false;

    const invoiceId = Date.now().toString() + "_" + Math.random().toString(36).substr(2, 5);

    for (let i = 0; i < gridRows.length; i++) {
      const row = gridRows[i];
      const name = row.productName.trim();
      const qStr = parseArabicDigits(row.quantity.trim());
      const wStr = parseArabicDigits(row.pieceWeight.trim());

      if (name.length > 0 || qStr.length > 0 || wStr.length > 0) {
        const enteredQ = parseInt(qStr, 10);
        const effectiveQ = getEffectivePieces(qStr, name, row.entryUnit || 'piece');
        const wGrams = parseFloat(wStr);
        const cat = row.category || defaultCategory;

        if (!name) {
          setErrorMessage(`يرجى كتابة اسم المنتج في الصف رقم ${i + 1}`);
          invalidFound = true;
          break;
        }
        if (isNaN(enteredQ) || enteredQ <= 0) {
          setErrorMessage(`يرجى كتابة إدخال صحيح في الصف رقم ${i + 1}`);
          invalidFound = true;
          break;
        }
        if (isNaN(wGrams) || wGrams <= 0) {
          setErrorMessage(`يرجى كتابة وزن قطعة صحيح بالغرام في الصف رقم ${i + 1} (مثال: 250)`);
          invalidFound = true;
          break;
        }

        const pieceWeightKg = wGrams / 1000;
        const totalW = (effectiveQ * wGrams) / 1000;
        if (!trimmedCustomerName) {
          setErrorMessage('يرجى إدخال اسم الزبون قبل الحفظ');
          invalidFound = true;
          break;
        }

        // Validate requested quantity against available stock and presence in inventory
        const matchedProd = productsList.find(p => p.productName?.trim().toLowerCase() === name.toLowerCase());
        if (!matchedProd) {
          setErrorMessage(`المنتج (${name}) في الصف رقم ${i + 1} انتهى واختفى من الجرد الحالي. يرجى مسحه من الفاتورة ثم إعادة الحفظ.`);
          invalidFound = true;
          break;
        }
        const liveStock = getProductLiveStock(matchedProd);
        const unitsPerCarton = liveStock.unitsPerCarton;
        const totalUnits = matchedProd.isAvailable === false ? 0 : liveStock.totalUnits;

        if (effectiveQ > totalUnits) {
          const availCartons = Math.floor(totalUnits / unitsPerCarton);
          const availPieces = totalUnits % unitsPerCarton;
          setErrorMessage(
            matchedProd.isAvailable === false
              ? `المنتج (${matchedProd.productName}) غير متوفر حالياً بالمخزن. يرجى مسحه من الفاتورة ثم إعادة الحفظ.`
              : `الكمية المطلوبة تتجاوز المخزون المتوفر للمنتج (${matchedProd.productName}). المتاح: ${availCartons} كارتون و ${availPieces} قطعة.`
          );
          invalidFound = true;
          break;
        }

        const baseUnitPrice = invoicePriceMode === 'wholesale' ? (matchedProd.wholesalePrice || 0) : (matchedProd.retailPrice || 0);
        const matchedDisc = findMatchingDiscountPromotion(discountPromotions, matchedProd.productCode, matchedProd.productName, effectiveQ, invoicePriceMode);
        const discPct = matchedDisc?.discountPercent || 0;
        const discountedUnitPrice = calculateDiscountedPiecePrice(baseUnitPrice, discPct);

        itemsToSave.push({
          productName: name,
          categoryName: cat,
          quantity: effectiveQ,
          entryUnit: row.entryUnit || 'piece',
          enteredQuantity: enteredQ,
          pieceWeightKg: pieceWeightKg,
          totalWeightKg: totalW,
          delegateName: activeDelegateName || 'عام',
          dateString: new Date().toISOString().split('T')[0],
          customerName: trimmedCustomerName,
          customerCode: String(customerCode || '').trim(),
          customerAddress: String(customerAddress || '').trim(),
          priceMode: invoicePriceMode,
          invoiceId: invoiceId,
          discountPercent: discPct > 0 ? discPct : 0,
          originalUnitPrice: discPct > 0 ? baseUnitPrice : 0,
          discountedUnitPrice: discPct > 0 ? discountedUnitPrice : 0,
          discountPromotionId: discPct > 0 && matchedDisc ? matchedDisc.id : '',
        });
      }
    }

    if (invalidFound) return;

    // التحقق الصارم من شروط حفظ الفاتورة (للفواتير الجديدة وحتى بعد التعديل أو الإضافة):
    // 1. لا تحفظ فاتورة فيها عدد المنتجات أقل من 2
    // 2. لا تحفظ فاتورة يقل مجموعها عن 25,000 د.ع
    // استثناء: عند إدخال الفاتورة من قبل الأدمن يتم رفع هذا الشرط بالكامل
    const isAdminUser = Boolean(currentUser?.isAdmin || currentUser?.role === 'admin');
    if (!isAdminUser) {
      const existingEntriesForCustomer = safeSavedEntries.filter(e => {
        const isToday = e.dateString === new Date().toISOString().split('T')[0] || !e.dateString;
        const matchCustomer = (customerCode && e.customerCode && String(e.customerCode).trim() === String(customerCode).trim()) ||
                              (e.customerName && e.customerName.trim().toLowerCase() === trimmedCustomerName.toLowerCase());
        return isToday && matchCustomer;
      });

      const isAddingToExisting = existingEntriesForCustomer.length > 0;

      const allProductNames = [
        ...existingEntriesForCustomer.map(e => e.productName),
        ...itemsToSave.map(e => e.productName)
      ];
      const totalUniqueProducts = new Set(allProductNames).size;

      const existingTotal = existingEntriesForCustomer.reduce((sum, e) => {
        const prod = productsList.find(p => p.productName === e.productName);
        const price = getEffectiveEntryUnitPrice(e, prod);
        return sum + (price * e.quantity);
      }, 0);

      const newItemsTotal = itemsToSave.reduce((sum, e) => {
        const prod = productsList.find(p => p.productName === e.productName);
        const price = getEffectiveEntryUnitPrice(e, prod, invoicePriceMode);
        return sum + (price * e.quantity);
      }, 0);

      const combinedTotalPrice = existingTotal + newItemsTotal;

      const isAdminUser = Boolean(currentUser?.isAdmin || currentUser?.role === 'admin');
      if (!isAdminUser && (totalUniqueProducts < 2 || combinedTotalPrice < 25000)) {
        setMinInvoiceAlertData({
          total: combinedTotalPrice,
          count: totalUniqueProducts,
          customerName: trimmedCustomerName,
          context: isAddingToExisting ? 'edit' : 'new'
        });
        return;
      }
    }

    // Check for earned gift promotions
    const today = new Date().toISOString().split('T')[0];
    const baghdadToday = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Baghdad' });
    const invoiceType = invoicePriceMode === 'wholesale' ? 'جملة' : 'مفرد';
    const norm = (s: string) => (s || '').trim().toLowerCase();

    itemsToSave.forEach(savedItem => {
      const prod = productsList.find(p => p.productName === savedItem.productName);
      if (!prod) return;

      const pCode = norm(prod.productCode);
      const pName = norm(prod.productName);

      const matchingPromotion = giftPromotions.find(gp => {
        const gCode = norm(gp.productCode);
        const gName = norm(gp.productName);
        const matchCode = pCode && gCode && (pCode === gCode || pCode.includes(gCode) || gCode.includes(pCode));
        const matchName = pName && gName && (pName === gName || pName.includes(gName) || gName.includes(pName));
        const isDateActive = (today >= gp.startDate && today <= gp.endDate) || (baghdadToday >= gp.startDate && baghdadToday <= gp.endDate);
        const matchCustomerType = !gp.customerType || gp.customerType === 'الكل' || gp.customerType === invoiceType;
        return (matchCode || matchName) && gp.isActive !== false && isDateActive && matchCustomerType;
      });

      if (matchingPromotion) {
        const cartonSize = Number(prod.cartonQuantity) || 1;
        const requiredUnit = matchingPromotion.conditionUnit || 'piece';
        const requiredQty = matchingPromotion.conditionQuantity;
        let qualifiedMultiplier = 0;

        if (requiredUnit === 'carton') {
          const cartons = savedItem.entryUnit === 'carton' ? (savedItem.enteredQuantity || 0) : Math.floor(savedItem.quantity / cartonSize);
          if (requiredQty > 0) {
            qualifiedMultiplier = Math.floor(cartons / requiredQty);
          }
        } else {
          if (requiredQty > 0) {
            qualifiedMultiplier = Math.floor(savedItem.quantity / requiredQty);
          }
        }

        if (qualifiedMultiplier > 0) {
          const totalGiftPieces = qualifiedMultiplier * (matchingPromotion.giftQuantityPieces || 1);
          
          const giftTargetName = matchingPromotion.giftProductName || matchingPromotion.productName;
          const giftTargetCode = matchingPromotion.giftProductCode || matchingPromotion.productCode;
          const giftProd = (giftTargetName || giftTargetCode)
            ? productsList.find(p => {
                const codeMatch = giftTargetCode && norm(p.productCode) === norm(giftTargetCode);
                const nameMatch = giftTargetName && norm(p.productName) === norm(giftTargetName);
                return codeMatch || nameMatch;
              }) || prod
            : prod;

          const wGrams = Math.round(Number(giftProd.pieceWeightKg) * 1000) || 0;
          const pieceWeightKg = wGrams / 1000;
          const totalGiftWeight = (totalGiftPieces * wGrams) / 1000;

          itemsToSave.push({
            productName: giftProd.productName,
            categoryName: giftProd.categoryName || prod.categoryName,
            quantity: totalGiftPieces,
            entryUnit: 'piece',
            enteredQuantity: totalGiftPieces,
            pieceWeightKg: pieceWeightKg,
            totalWeightKg: totalGiftWeight,
            delegateName: activeDelegateName || 'عام',
            dateString: today,
            customerName: trimmedCustomerName,
            customerCode: String(customerCode || '').trim(),
            customerAddress: String(customerAddress || '').trim(),
            priceMode: invoicePriceMode,
            invoiceId: invoiceId,
            isGift: true,
            giftPromotionId: matchingPromotion.id
          });

          addToast?.({
            type: 'gift_earned',
            title: `مبروك! هدية ترويجية (${giftProd.productName}) 🎁`,
            message: `لقد أضفت ${savedItem.quantity} قطعة وتأهلت لـ ${totalGiftPieces} قطعة هدية مجانية من (${giftProd.productName})!`,
            percentage: 100,
            delegateName: activeDelegateName || ''
          });
        }
      }
    });

    const commitSilentLocationCheckIn = startSilentInvoiceLocationCapture(currentUser);
    const result = await processOrder(itemsToSave);
    if (!result.success) {
      setErrorMessage(
        result.message ||
        'تعذر حفظ الفاتورة لأن أحد الأصناف أصبح أقل من الكمية المطلوبة أو اختفى من الجرد. يرجى مسحه ثم إعادة الحفظ.'
      );
      return;
    }

    commitSilentLocationCheckIn({
      customerCode: String(customerCode || '').trim(),
      customerName: trimmedCustomerName,
      customerAddress: String(customerAddress || '').trim(),
      customerType: invoicePriceMode === 'wholesale' ? 'جملة' : 'مفرد',
      invoiceId: String(invoiceId),
    });

    setErrorMessage(null);

    // Notify delegate if the saved retail invoice qualifies for (or crosses) a discount tier
    if (invoicePriceMode === 'retail' && retailDiscountTiers.length > 0) {
      const todayKey = new Date().toISOString().split('T')[0];
      const normCode = String(customerCode || '').trim();
      const normName = trimmedCustomerName.toLowerCase();

      const existingRetailForCustomer = safeSavedEntries.filter((e) => {
        if (e.isGift || e.status === 'cancelled') return false;
        const isWholesale = Boolean(
          e.priceMode === 'wholesale' ||
          (e.priceMode as unknown as string) === 'جملة' ||
          e.customerType === 'جملة'
        );
        if (isWholesale) return false;
        const isToday = e.dateString === todayKey || !e.dateString;
        const matchCust =
          (normCode && e.customerCode && String(e.customerCode).trim() === normCode) ||
          (e.customerName && e.customerName.trim().toLowerCase() === normName);
        return isToday && matchCust;
      });

      const existingRetailTotal = existingRetailForCustomer.reduce((sum, e) => {
        const prod = productsList.find((p) => p.productName === e.productName);
        const price = getEffectiveEntryUnitPrice(e, prod, 'retail');
        return sum + price * (Number(e.quantity) || 0);
      }, 0);

      const newRetailItems = itemsToSave.filter((e) => !e.isGift);
      const newRetailTotal = newRetailItems.reduce((sum, e) => {
        const prod = productsList.find((p) => p.productName === e.productName);
        const price = getEffectiveEntryUnitPrice(e, prod, 'retail');
        return sum + price * (Number(e.quantity) || 0);
      }, 0);

      const combinedRetailTotal = Math.round(existingRetailTotal + newRetailTotal);
      const matchingTiers = retailDiscountTiers.filter(
        (t) =>
          t.discountPercents.length > 0 &&
          combinedRetailTotal >= t.minAmount &&
          (t.maxAmount === null || combinedRetailTotal <= t.maxAmount)
      );
      const eligiblePercents = Array.from(
        new Set<number>(matchingTiers.flatMap((t) => t.discountPercents))
      ).sort((a, b) => a - b);

      if (eligiblePercents.length > 0) {
        const uniqueItemsCount = new Set([
          ...existingRetailForCustomer.map((e) => e.productName),
          ...newRetailItems.map((e) => e.productName),
        ]).size;
        const rangeHint = matchingTiers
          .map((t) => formatTierRangeLabel(t.minAmount, t.maxAmount))
          .join(' | ');
        const resolvedDelegateName = activeDelegateName || currentUser?.name || 'غير محدد';
        const resolvedCode = normCode || 'بدون كود';
        const resolvedAddress = String(customerAddress || '').trim() || 'غير محدد';

        setDiscountEligibleAlertData({
          customerName: trimmedCustomerName,
          customerCode: resolvedCode,
          customerAddress: resolvedAddress,
          delegateName: resolvedDelegateName,
          invoiceTotal: combinedRetailTotal,
          itemCount: uniqueItemsCount,
          discountPercents: eligiblePercents,
          rangeHint,
        });

        addToast?.({
          type: 'info',
          title: `تنبيه خصم للزبون: ${trimmedCustomerName}`,
          message: `مبلغ الفاتورة (${formatWithCommas(combinedRetailTotal, true)} د.ع) يستحق خصماً بنسبة (${eligiblePercents.join('%, ')}%).`,
          delegateName: resolvedDelegateName,
        });
      }
    }

    setGridRows(
      Array.from({ length: 6 }, (_, i) => ({
        id: `row_saved_${Date.now()}_${i}_${Math.random().toString(36).substring(2, 6)}`,
        category: defaultCategory,
        pieceWeight: '',
        quantity: '',
        productName: '',
      }))
    );

    setCustomerName('');
    setCustomerCode('');
    setCustomerAddress('');
    setSuccessMessage(`تم حفظ الإدخال بنجاح (${itemsToSave.length} منتجات)`);
    setErrorMessage(null);
  };


    const formatEntriesForExport = (entries: typeof safeSavedEntries) => {
        const headers = ['تاريخ الادخال', 'المندوب', 'اسم الزبون', 'كود الزبون', 'اسم المنتج', 'الصنف', 'كود المنتج', 'عدد القطع', 'وزن القطعة (كجم)', 'الوزن الكلي (كجم)', 'سعر البيع (د.ع)', 'المبلغ الإجمالي (د.ع)', 'نوع الفاتورة', 'ملاحظات / هدية'];

        const getCustomerSortKey = (entry: typeof safeSavedEntries[0]) => {
            const rawCode = entry.customerCode ? String(entry.customerCode).trim() : '';
            if (rawCode) return rawCode;
            const rawName = entry.customerName ? entry.customerName.trim() : '';
            return rawName || 'بدون كود';
        };

        // Sort: Delegate Name (ASC Arabic), then Customer Code / Key (ASC Arabic numeric), then timestamp
        const sortedEntries = [...entries].sort((a, b) => {
            const delegateA = (a.delegateName || 'غير محدد').trim();
            const delegateB = (b.delegateName || 'غير محدد').trim();
            const delCompare = delegateA.localeCompare(delegateB, 'ar');
            if (delCompare !== 0) return delCompare;

            const keyA = getCustomerSortKey(a);
            const keyB = getCustomerSortKey(b);
            const keyCompare = keyA.localeCompare(keyB, 'ar', { numeric: true });
            if (keyCompare !== 0) return keyCompare;

            return (a.timestamp || 0) - (b.timestamp || 0);
        });

        const worksheetData: any[] = [headers];

        let lastDelegate = '';
        let lastCustomerKey = '';

        sortedEntries.forEach((entry, index) => {
            if (entry.isGift) return;
            const delegate = (entry.delegateName || 'غير محدد').trim();
            const customerKey = getCustomerSortKey(entry);
            const customerCode = entry.customerCode ? String(entry.customerCode).trim() : 'بدون كود';

            const prod = productsList.find(p => p.productName === entry.productName);
            const unitPrice = getEffectiveEntryUnitPrice(entry, prod);

            // Add separator row for new delegate
            if (index > 0 && delegate !== lastDelegate) {
                worksheetData.push(Array(headers.length).fill('')); 
            }
            // Add separator row for new customer (grouping by customer code)
            else if (index > 0 && customerKey !== lastCustomerKey) {
                worksheetData.push(Array(headers.length).fill(''));
            }

            worksheetData.push([
                entry.timestamp ? new Date(entry.timestamp).toLocaleString('en-GB') : '',
                delegate,
                entry.customerName || 'بدون اسم زبون',
                customerCode,
                entry.productName,
                entry.categoryName,
                getProductCode(entry.productName),
                entry.quantity.toString(),
                entry.pieceWeightKg.toString(),
                entry.totalWeightKg.toString(),
                unitPrice.toString(),
                (unitPrice * entry.quantity).toString(),
                entry.priceMode === 'wholesale' ? 'جملة' : 'مفرد',
                'بيع اعتيادي'
            ]);

            lastDelegate = delegate;
            lastCustomerKey = customerKey;
        });

        return worksheetData;
    };

    const handleExportInvoicesExcel = () => {
        if (safeSavedEntries.length === 0) {
            window.alert('لا توجد فواتير لتصديرها');
            return;
        }

        // Group into distinct invoices
        const allGroups: Record<string, {
            invoiceKey: string;
            customerName: string;
            customerCode: string;
            customerAddress: string;
            delegateName: string;
            dateString: string;
            timestamp: number;
            priceMode: 'retail' | 'wholesale';
            entries: SalesEntry[];
            totalWeight: number;
            totalAmount: number;
        }> = {};

        safeSavedEntries.forEach(entry => {
            if (entry.isGift) return; // skip gifts
            const cName = entry.customerName || 'بدون اسم زبون';
            const cCode = String(entry.customerCode || '').trim();
            const dDate = entry.dateString || new Date().toISOString().split('T')[0];
            const del = entry.delegateName || 'غير محدد';
            const mode = entry.priceMode || 'retail';
            const invId = entry.invoiceId || '';

            const groupKey = invId ? `${invId}` : `${dDate}_${cCode || cName}_${del}_${mode}`;

            if (!allGroups[groupKey]) {
                allGroups[groupKey] = {
                    invoiceKey: invId || groupKey,
                    customerName: cName,
                    customerCode: cCode,
                    customerAddress: entry.customerAddress || '',
                    delegateName: del,
                    dateString: dDate,
                    timestamp: entry.timestamp || Date.now(),
                    priceMode: mode,
                    entries: [],
                    totalWeight: 0,
                    totalAmount: 0
                };
            }

            const grp = allGroups[groupKey];
            grp.entries.push(entry);
            grp.totalWeight += (entry.totalWeightKg || 0);

            const prod = productsList.find(p => p.productName === entry.productName);
            const unitPrice = getEffectiveEntryUnitPrice(entry, prod, mode);
            grp.totalAmount += (unitPrice * (entry.quantity || 0));
        });

        const invoiceRows: any[] = [];
        Object.values(allGroups).forEach(inv => {
            inv.entries.forEach(e => {
                if (e.isGift) return; // skip gifts
                const prod = productsList.find(p => p.productName === e.productName);
                const unitPrice = getEffectiveEntryUnitPrice(e, prod, inv.priceMode);
                invoiceRows.push({
                    'تاريخ الفاتورة': inv.dateString,
                    'اسم المندوب': inv.delegateName,
                    'اسم المحل / الزبون': inv.customerName,
                    'كود الزبون': inv.customerCode || '---',
                    'عنوان الزبون': inv.customerAddress || '---',
                    'نوع الفاتورة': inv.priceMode === 'wholesale' ? 'جملة' : 'مفرد',
                    'اسم المنتج': e.productName,
                    'الصنف': e.categoryName || '---',
                    'كود المنتج': getProductCode(e.productName),
                    'الكمية (قطع)': e.quantity,
                    'وزن القطعة (كجم)': e.pieceWeightKg || 0,
                    'الوزن الكلي (كجم)': e.totalWeightKg || 0,
                    'سعر البيع (د.ع)': unitPrice,
                    'المبلغ الإجمالي (د.ع)': (unitPrice * e.quantity),
                    'ملاحظات / حالة السطر': 'بيع اعتيادي'
                });
            });
        });

        const worksheet = XLSX.utils.json_to_sheet(invoiceRows);
        const workbook = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(workbook, worksheet, 'فواتير_اليوم');
        const todayStr = new Date().toISOString().split('T')[0];
        XLSX.writeFile(workbook, `سجل_فواتير_اليوم_الشامل_${todayStr}.xlsx`);
    };

    const handleExportCSV = () => {
        if (safeSavedEntries.length === 0) {
            window.alert('لا توجد بيانات لتصديرها');
            return;
        }

        const worksheetData = formatEntriesForExport(safeSavedEntries);
        const worksheet = XLSX.utils.aoa_to_sheet(worksheetData);
        const workbook = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(workbook, worksheet, 'SalesData');
        XLSX.writeFile(workbook, `sales_entries_${new Date().toISOString().split('T')[0]}.xlsx`);
    };

    const handleCustomExport = () => {
        if (selectedDelegatesForExport.size === 0) {
            window.alert('يرجى اختيار مندوب واحد على الأقل');
            return;
        }

        const filtered = safeSavedEntries.filter(e => selectedDelegatesForExport.has(e.delegateName || 'غير محدد'));
        if (filtered.length === 0) {
            window.alert('لا توجد بيانات للمندوبين المحددين لتصديرها');
            return;
        }

        const worksheetData = formatEntriesForExport(filtered);
        const worksheet = XLSX.utils.aoa_to_sheet(worksheetData);
        const workbook = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(workbook, worksheet, 'SalesData');
        XLSX.writeFile(workbook, `sales_entries_custom_${new Date().toISOString().split('T')[0]}.xlsx`);
        
        setShowCustomExportModal(false);
    };

    const handleExportDiscountInvoicesExcel = () => {
        if (!canAlwaysSeeDiscountButton) return;

        // Group ALL delegates' saved entries (ignoring UI search/delegate/priceMode filters)
        const allInvoiceGroups: Record<string, {
            delegateName: string;
            customerName: string;
            priceMode: 'retail' | 'wholesale';
            uiKey: string;
            plainKey: string;
            entries: SalesEntry[];
        }> = {};

        safeSavedEntries.forEach((entry) => {
            if (entry.status === 'cancelled') return;
            const delegate = (entry.delegateName || 'غير محدد').trim();
            const cName = (entry.customerName || 'بدون اسم زبون').trim();
            const isWholesaleEntry = Boolean(
                entry.priceMode === 'wholesale' ||
                (entry.priceMode as unknown as string) === 'جملة' ||
                entry.customerType === 'جملة'
            );
            const mode: 'retail' | 'wholesale' = isWholesaleEntry ? 'wholesale' : 'retail';
            const plainKey = `${cName}__${mode}`;
            const adminGroupKey = `${delegate} | الزبون: ${plainKey}`;

            if (!allInvoiceGroups[adminGroupKey]) {
                allInvoiceGroups[adminGroupKey] = {
                    delegateName: delegate,
                    customerName: cName,
                    priceMode: mode,
                    uiKey: adminGroupKey,
                    plainKey,
                    entries: [],
                };
            }
            allInvoiceGroups[adminGroupKey].entries.push(entry);
        });

        const qualifyingInvoices: Array<{
            delegateName: string;
            customerName: string;
            customerCode: string;
            customerPhone: string;
            dateString: string;
            timeString: string;
            timestamp: number;
            rangeHint: string;
            applicablePercents: number[];
            selectedPreviewPct: number;
            totalWeightKg: number;
            totalInvoiceAmount: number;
            previewDiscountAmount: number;
            netAfterDiscount: number;
            itemsCount: number;
            entries: SalesEntry[];
        }> = [];

        Object.values(allInvoiceGroups).forEach((grp) => {
            // Strictly exclude wholesale invoices and item-level discounts;
            // only include retail invoices that qualify for the red "خصم" button.
            if (grp.priceMode === 'wholesale') return;

            const nonGiftEntries = grp.entries.filter((e) => !e.isGift);
            if (nonGiftEntries.length === 0) return;

            let totalInvoiceAmount = 0;
            let totalWeightKg = 0;

            nonGiftEntries.forEach((e) => {
                const prod = productsList.find((p) => p.productName === e.productName);
                const priceInfo = getEffectiveEntryPriceInfo(e, prod, grp.priceMode);
                const qty = Number(e.quantity) || 0;
                totalInvoiceAmount += priceInfo.effectiveUnitPrice * qty;
                totalWeightKg += Number(e.totalWeightKg) || 0;
            });

            const matchingTiers = retailDiscountTiers.filter(
                (t) =>
                    t.discountPercents.length > 0 &&
                    totalInvoiceAmount >= t.minAmount &&
                    (t.maxAmount === null || totalInvoiceAmount <= t.maxAmount)
            );
            const applicablePercents = Array.from(
                new Set<number>(matchingTiers.flatMap((t) => t.discountPercents))
            ).sort((a, b) => a - b);

            if (applicablePercents.length === 0) return;

            const rawPreview = Number(
                previewDiscountByInvoice[grp.uiKey] ?? previewDiscountByInvoice[grp.plainKey] ?? 0
            );
            const selectedPreviewPct = applicablePercents.includes(rawPreview) ? rawPreview : 0;
            const previewDiscountAmount =
                selectedPreviewPct > 0
                    ? Math.max(0, Math.round(totalInvoiceAmount - Math.round(totalInvoiceAmount * (1 - selectedPreviewPct / 100))))
                    : 0;
            const netAfterDiscount = Math.max(0, Math.round(totalInvoiceAmount - previewDiscountAmount));

            const firstEntry = nonGiftEntries[0] || grp.entries[0];
            const ts = firstEntry?.timestamp || 0;
            const dateString = firstEntry?.dateString || (ts ? new Date(ts).toISOString().split('T')[0] : getBaghdadDateAndSeconds().todayStr);
            const timeString = ts
                ? new Date(ts).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Asia/Baghdad' })
                : '---';

            qualifyingInvoices.push({
                delegateName: grp.delegateName,
                customerName: grp.customerName,
                customerCode: String(firstEntry?.customerCode || '').trim() || '---',
                customerPhone: getCustomerPhoneForInvoice(grp.entries, grp.customerName) || '---',
                dateString,
                timeString,
                timestamp: ts,
                rangeHint: matchingTiers.map((t) => formatTierRangeLabel(t.minAmount, t.maxAmount)).join(' | ') || '---',
                applicablePercents,
                selectedPreviewPct,
                totalWeightKg: Number(totalWeightKg.toFixed(2)),
                totalInvoiceAmount: Math.round(totalInvoiceAmount),
                previewDiscountAmount,
                netAfterDiscount,
                itemsCount: nonGiftEntries.length,
                entries: nonGiftEntries,
            });
        });

        if (qualifyingInvoices.length === 0) {
            addToast?.({
                title: 'لا توجد فواتير زر خصم',
                message: 'لا توجد فواتير يظهر عليها زر «خصم» حالياً لجميع المندوبين.',
                type: 'info',
            });
            return;
        }

        qualifyingInvoices.sort((a, b) => {
            const delCmp = a.delegateName.localeCompare(b.delegateName, 'ar');
            if (delCmp !== 0) return delCmp;
            const codeA = a.customerCode !== '---' ? a.customerCode : a.customerName;
            const codeB = b.customerCode !== '---' ? b.customerCode : b.customerName;
            const custCmp = codeA.localeCompare(codeB, 'ar', { numeric: true });
            if (custCmp !== 0) return custCmp;
            return a.timestamp - b.timestamp;
        });

        // Main sheet: each invoice stacked vertically with a blank row between invoices,
        // leading with: اسم الزبون | كود الزبون | كود المنتج | نسبة الخصم
        const detailHeaders = [
            'اسم الزبون',
            'كود الزبون',
            'كود المنتج',
            'نسبة الخصم',
            'اسم المنتج',
            'الكمية (قطع)',
            'السعر (د.ع)',
            'الإجمالي (د.ع)',
            'اسم المندوب',
            'رقم الهاتف',
            'مبلغ الفاتورة (د.ع)',
            'تاريخ ووقت الفاتورة',
        ];
        const detailRows: any[] = [detailHeaders];

        qualifyingInvoices.forEach((inv, idx) => {
            if (idx > 0) {
                detailRows.push(Array(detailHeaders.length).fill(''));
            }
            const discountPctLabel =
                inv.selectedPreviewPct > 0
                    ? `${inv.selectedPreviewPct}%`
                    : inv.applicablePercents.map((p) => `${p}%`).join(', ');

            inv.entries.forEach((e) => {
                const prod = productsList.find((p) => p.productName === e.productName);
                const unitPrice = getEffectiveEntryPriceInfo(e, prod, 'retail').effectiveUnitPrice;
                const qty = Number(e.quantity) || 0;
                detailRows.push([
                    inv.customerName,
                    inv.customerCode,
                    getProductCode(e.productName) || '---',
                    discountPctLabel,
                    e.productName,
                    qty,
                    Math.round(unitPrice),
                    Math.round(unitPrice * qty),
                    inv.delegateName,
                    inv.customerPhone,
                    inv.totalInvoiceAmount,
                    e.timestamp ? new Date(e.timestamp).toLocaleString('en-GB', { timeZone: 'Asia/Baghdad' }) : inv.dateString,
                ]);
            });
        });

        const summaryRows = qualifyingInvoices.map((inv) => ({
            'اسم الزبون': inv.customerName,
            'كود الزبون': inv.customerCode,
            'نسبة الخصم': inv.selectedPreviewPct > 0
                ? `${inv.selectedPreviewPct}%`
                : inv.applicablePercents.map((p) => `${p}%`).join(', '),
            'اسم المندوب': inv.delegateName,
            'رقم الهاتف': inv.customerPhone,
            'السقف المؤهل': inv.rangeHint,
            'عدد الأصناف': inv.itemsCount,
            'الوزن الكلي (كجم)': inv.totalWeightKg,
            'مبلغ الفاتورة (د.ع)': inv.totalInvoiceAmount,
            'قيمة الخصم (د.ع)': inv.previewDiscountAmount,
            'الصافي بعد الخصم (د.ع)': inv.netAfterDiscount,
            'تاريخ الفاتورة': inv.dateString,
            'وقت الفاتورة': inv.timeString,
        }));

        const workbook = XLSX.utils.book_new();
        const detailSheet = XLSX.utils.aoa_to_sheet(detailRows);
        detailSheet['!cols'] = [
            { wch: 24 }, { wch: 13 }, { wch: 13 }, { wch: 13 }, { wch: 26 },
            { wch: 11 }, { wch: 13 }, { wch: 14 }, { wch: 18 }, { wch: 15 },
            { wch: 16 }, { wch: 20 },
        ];
        const summarySheet = XLSX.utils.json_to_sheet(summaryRows);
        summarySheet['!cols'] = [
            { wch: 24 }, { wch: 13 }, { wch: 14 }, { wch: 18 }, { wch: 15 },
            { wch: 20 }, { wch: 11 }, { wch: 14 }, { wch: 16 }, { wch: 15 },
            { wch: 17 }, { wch: 13 }, { wch: 11 },
        ];

        XLSX.utils.book_append_sheet(workbook, detailSheet, 'تفاصيل_فواتير_الخصم');
        XLSX.utils.book_append_sheet(workbook, summarySheet, 'ملخص_الفواتير');

        const todayStr = getBaghdadDateAndSeconds().todayStr;
        XLSX.writeFile(workbook, `فواتير_زر_الخصم_${todayStr}.xlsx`);

        addToast?.({
            title: 'تم تصدير فواتير الخصم ✓',
            message: `تم تحميل ملف Excel يحتوي على ${qualifyingInvoices.length} فاتورة مؤهلة لزر «خصم» (بدون خصم الأصناف).`,
            type: 'success',
        });
    };

  const isProductFilterActive = Boolean(
    (selectedProductFilter && selectedProductFilter !== 'الكل') ||
    debouncedProductSearchTerm.trim() !== ''
  );

  const activeProductFilterLabel = useMemo(() => {
    const hasSearch = Boolean(debouncedProductSearchTerm.trim());
    const hasDropdown = Boolean(selectedProductFilter && selectedProductFilter !== 'الكل');

    if (hasSearch && hasDropdown) {
      return `${selectedProductFilter} (بحث: ${debouncedProductSearchTerm.trim()})`;
    }
    if (hasDropdown) {
      return selectedProductFilter;
    }
    if (hasSearch) {
      return `بحث: "${debouncedProductSearchTerm.trim()}"`;
    }
    return '';
  }, [debouncedProductSearchTerm, selectedProductFilter]);

  const isEntryMatchingProductFilter = (entry: SalesEntry) => {
    // 1. If dropdown product is selected, it must match exactly
    if (selectedProductFilter && selectedProductFilter !== 'الكل') {
      if ((entry.productName || '').trim() !== selectedProductFilter.trim()) {
        return false;
      }
    }

    // 2. If search query is entered, check product name or product code
    const q = normalizeProductSearch(debouncedProductSearchTerm);
    if (!q) return true;

    const entryNameNorm = normalizeProductSearch(entry.productName);
    if (entryNameNorm.includes(q)) return true;

    // Check direct code on entry
    const directCode = (entry as any).productCode ? normalizeProductSearch((entry as any).productCode) : '';
    if (directCode && directCode.includes(q)) return true;

    // Check mapped code from productsList
    const mappedCode = productNameToCodeMap.get(entryNameNorm) || '';
    if (mappedCode && normalizeProductSearch(mappedCode).includes(q)) return true;

    return false;
  };

  // Filter entries based on customer search, delegate, and price mode
  const baseFilteredSavedEntries = safeSavedEntries.filter((e) => {
    const matchSearch = !debouncedCustomerSearchTerm || (e.customerName && e.customerName.includes(debouncedCustomerSearchTerm));
    const matchDelegate = savedEntriesFilterDelegate === 'الكل' || e.delegateName === savedEntriesFilterDelegate;
    const matchPrice = savedEntriesFilterPriceMode === 'الكل' || e.priceMode === savedEntriesFilterPriceMode;
    return matchSearch && matchDelegate && matchPrice;
  });

  // Group base entries into full invoices (Audited & Unified by Customer & PriceMode)
  const fullGroupedInvoices: Record<string, typeof safeSavedEntries> = {};
  baseFilteredSavedEntries.forEach((entry) => {
    const cName = entry.customerName || 'بدون اسم زبون';
    const mode = entry.priceMode === 'wholesale' ? 'wholesale' : 'retail';
    let groupKey = `${cName}__${mode}`;
    if (currentUser?.isAdmin && selectedDelegate === 'الكل') {
      groupKey = `${entry.delegateName || 'مندوب غير محدد'} | الزبون: ${groupKey}`;
    }
    if (!fullGroupedInvoices[groupKey]) {
      fullGroupedInvoices[groupKey] = [];
    }
    fullGroupedInvoices[groupKey].push(entry);
  });

  // Apply product filter:
  // 1. Only include invoices that contain the selected/searched product
  // 2. Inside each invoice, show ONLY the line item corresponding to the matching product (hide other items)
  // When "All Products" is selected and search is empty, restore full view with all original line items intact
  const groupedEntries: Record<string, typeof safeSavedEntries> = {};
  const invoiceOriginalCounts: Record<string, number> = {};

  Object.entries(fullGroupedInvoices).forEach(([groupKey, allInvoiceEntries]) => {
    invoiceOriginalCounts[groupKey] = allInvoiceEntries.length;

    if (!isProductFilterActive) {
      groupedEntries[groupKey] = allInvoiceEntries;
    } else {
      const matchingItems = allInvoiceEntries.filter(isEntryMatchingProductFilter);
      if (matchingItems.length > 0) {
        groupedEntries[groupKey] = matchingItems;
      }
    }
  });

  // Calculate total weight of currently displayed entries
  const displayedEntriesList = Object.values(groupedEntries).flat();
  const currentDisplayedWeight = displayedEntriesList.reduce((sum, e) => sum + (e.totalWeightKg || 0), 0);

  // Calculate cartons & pieces for displayed entries
  const { totalDisplayedPieces, totalDisplayedCartons, displayedRemainderPieces, currentGroupedCount, totalGroupedCount } = useMemo(() => {
    let pieces = 0;
    let cartons = 0;

    // Standardize grouping key for counting (matches fullGroupedInvoices logic)
    const getGroupKey = (entry: SalesEntry) => {
      const cName = entry.customerName || 'بدون اسم زبون';
      const mode = entry.priceMode === 'wholesale' ? 'wholesale' : 'retail';
      let key = `${cName}__${mode}`;
      if (currentUser?.isAdmin && selectedDelegate === 'الكل') {
        key = `${entry.delegateName || 'مندوب غير محدد'} | الزبون: ${key}`;
      }
      return key;
    };

    const currentGroupedCount = Object.keys(groupedEntries).length;
    const totalGroupedCount = new Set(safeSavedEntries.map(getGroupKey)).size;

    if (isProductFilterActive) {
      const uniqueProdNames = Array.from(new Set(displayedEntriesList.map(e => normalizeProductSearch(e.productName))));
      if (uniqueProdNames.length === 1) {
        const matchedProd = productsList.find(
          (p) => normalizeProductSearch(p.productName) === uniqueProdNames[0]
        );
        const cartonQty = Number(matchedProd?.cartonQuantity) || 1;

        pieces = displayedEntriesList.reduce((sum, e) => sum + (Number(e.quantity) || 0), 0);

        if (cartonQty > 1) {
          cartons = Math.floor(pieces / cartonQty);
          const remainder = pieces % cartonQty;
          return {
            totalDisplayedPieces: pieces,
            totalDisplayedCartons: cartons,
            displayedRemainderPieces: remainder,
            currentGroupedCount,
            totalGroupedCount
          };
        } else {
          return {
            totalDisplayedPieces: pieces,
            totalDisplayedCartons: pieces,
            displayedRemainderPieces: 0,
            currentGroupedCount,
            totalGroupedCount
          };
        }
      } else {
        displayedEntriesList.forEach((e) => {
          const q = Number(e.quantity) || 0;
          pieces += q;
          const normalizedName = normalizeProductSearch(e.productName);
          const prod = productsList.find(
            (p) => normalizeProductSearch(p.productName) === normalizedName
          );
          const cq = Number(prod?.cartonQuantity) || 1;
          if (e.entryUnit === 'carton') {
            cartons += Number(e.enteredQuantity) || (cq > 1 ? Math.floor(q / cq) : q);
          } else if (cq > 1 && q >= cq) {
            cartons += Math.floor(q / cq);
          }
        });

        return {
          totalDisplayedPieces: pieces,
          totalDisplayedCartons: cartons,
          displayedRemainderPieces: 0,
          currentGroupedCount,
          totalGroupedCount
        };
      }
    } else {
      displayedEntriesList.forEach((e) => {
        const q = Number(e.quantity) || 0;
        pieces += q;
        const normalizedName = (e.productName || '').trim().toLowerCase();
        const prod = productsList.find(
          (p) => (p.productName || '').trim().toLowerCase() === normalizedName
        );
        const cq = Number(prod?.cartonQuantity) || 1;
        if (e.entryUnit === 'carton') {
          cartons += Number(e.enteredQuantity) || (cq > 1 ? Math.floor(q / cq) : q);
        } else if (cq > 1 && q >= cq) {
          cartons += Math.floor(q / cq);
        }
      });

      return {
        totalDisplayedPieces: pieces,
        totalDisplayedCartons: cartons,
        displayedRemainderPieces: 0,
        currentGroupedCount,
        totalGroupedCount
      };
    }
  }, [groupedEntries, safeSavedEntries, isProductFilterActive, selectedProductFilter, debouncedProductSearchTerm, productsList, displayedEntriesList, currentUser?.isAdmin, selectedDelegate]);
  
  const uniqueDelegatesForFilter = Array.from(new Set(safeSavedEntries.map(e => e.delegateName || 'غير محدد'))).sort();

  const delegateStats: Record<string, { retail: Set<string>, wholesale: Set<string>, total: Set<string> }> = {};
  safeSavedEntries.forEach((entry) => {
    const delegate = entry.delegateName || 'غير محدد';
    const customer = entry.customerName || 'بدون اسم زبون';
    if (!delegateStats[delegate]) {
      delegateStats[delegate] = { retail: new Set(), wholesale: new Set(), total: new Set() };
    }
    if (entry.priceMode === 'wholesale') {
      delegateStats[delegate].wholesale.add(customer);
    } else {
      delegateStats[delegate].retail.add(customer);
    }
    delegateStats[delegate].total.add(customer);
  });

  const isPrivilegedRole = currentUser?.isAdmin || currentUser?.role === 'dataEntry' || currentUser?.username?.toLowerCase() === 'rafatdata';

  const categorySalesSummary = useMemo(() => {
    const summary: Record<string, { actual: number; target: number }> = {};
    const remainingDays = Math.max(1, report11Config.remainingDays || 1);
    
    TARGET_CATEGORIES.forEach(cat => {
      summary[cat] = { actual: 0, target: 0 };
      
      // Calculate target for this category for the selected delegate
      const matchedTargets = report11Targets.filter(t => {
        const catMatch = t.categoryName === cat || t.categoryName.includes(cat) || cat.includes(t.categoryName);
        const delMatch = selectedDelegate === 'الكل' || t.delegateName === selectedDelegate;
        return catMatch && delMatch;
      });

      const mTarget = matchedTargets.reduce((sum, t) => sum + (Number(t.monthlyTarget) || 0), 0);
      const mSales = matchedTargets.reduce((sum, t) => sum + (Number(t.monthlySales) || 0), 0);
      const remainingMonthly = Math.max(0, mTarget - mSales);
      summary[cat].target = remainingMonthly / remainingDays;
    });

    savedEntries.forEach(entry => {
      const cat = entry.categoryName || '';
      const matchedCat = TARGET_CATEGORIES.find(tc => 
        cat === tc || cat.includes(tc) || tc.includes(cat)
      );

      if (matchedCat) {
        const totalWeight = Number(entry.totalWeightKg) || 0;
        summary[matchedCat].actual += totalWeight;
      }
    });

    return summary;
  }, [savedEntries, productsList, report11Targets, report11Config, selectedDelegate]);

  // 12-hour formatted auto lock time in English (e.g. 15:00 -> 3:00 PM)
  const formattedLockTime12h = useMemo(() => {
    if (!targetAutoLockTime) return '';
    const [hStr, mStr] = targetAutoLockTime.split(':');
    const h = parseInt(hStr || '0', 10);
    const m = mStr || '00';
    const period = h >= 12 ? 'PM' : 'AM';
    const h12 = h % 12 === 0 ? 12 : h % 12;
    return `${h12}:${m} ${period}`;
  }, [targetAutoLockTime]);

  // First invoice of each delegate today (for Admin & Data Entry top section)
  const delegateFirstInvoicesToday = useMemo(() => {
    const todayDate = new Date();
    const todayStr = todayDate.toISOString().split('T')[0];
    const map: Record<string, {
      firstTimestamp: number | null;
      firstTimeFormatted: string;
      firstDateFormatted: string;
      isReset: boolean;
      totalInvoicesToday: number;
    }> = {};

    delegatesList.forEach((del) => {
      const isCompleted = !!completedDelegates[del.trim()];
      const isReset = isCompleted || isPastClosing;

      const delEntries = safeSavedEntries.filter(
        (e) => (e.dateString === todayStr || (!e.dateString && e.timestamp)) && (e.delegateName || '').trim() === del.trim()
      );

      const validTimestamps = delEntries
        .map((e) => e.timestamp)
        .filter((t): t is number => typeof t === 'number' && t > 0);

      const firstTimestamp = validTimestamps.length > 0 ? Math.min(...validTimestamps) : null;

      let firstTimeFormatted = '---';
      let firstDateFormatted = '---';
      if (firstTimestamp) {
        const d = new Date(firstTimestamp);
        // Format Date in English YYYY-MM-DD
        firstDateFormatted = d.toLocaleDateString('en-CA');
        // Format Time in 12-hour format in English (e.g. 1:05:20 PM - 1 instead of 13)
        firstTimeFormatted = d.toLocaleTimeString('en-US', {
          hour: 'numeric',
          minute: '2-digit',
          second: '2-digit',
          hour12: true,
        });
      }

      const uniqueInvoicesCount = new Set(delEntries.map(e => e.customerCode || e.customerName || e.id)).size;

      map[del] = {
        firstTimestamp,
        firstTimeFormatted,
        firstDateFormatted,
        isReset,
        totalInvoicesToday: uniqueInvoicesCount,
      };
    });

    return map;
  }, [delegatesList, safeSavedEntries, completedDelegates, isPastClosing]);

  // Sorted list of delegates from earliest first invoice time to latest (furthest) time today
  const sortedDelegatesByFirstInvoice = useMemo(() => {
    return [...delegatesList].sort((a, b) => {
      const infoA = delegateFirstInvoicesToday[a];
      const infoB = delegateFirstInvoicesToday[b];

      const timeA = infoA?.firstTimestamp;
      const timeB = infoB?.firstTimestamp;

      // Both have a recorded first invoice: sort earliest to latest (ascending)
      if (timeA && timeB) {
        if (timeA !== timeB) return timeA - timeB;
        return a.localeCompare(b, 'ar');
      }

      // Delegate with an invoice comes before one without
      if (timeA && !timeB) return -1;
      if (!timeA && timeB) return 1;

      // Neither has an invoice yet: sort alphabetically
      return a.localeCompare(b, 'ar');
    });
  }, [delegatesList, delegateFirstInvoicesToday]);

  const currentInvoiceTotalWeight = gridRows.reduce((sum, row) => {
    const qVal = getEffectivePieces(row.quantity, row.productName, row.entryUnit || 'piece');
    const gVal = parseFloat(parseArabicDigits(row.pieceWeight.trim())) || 0;
    return sum + ((qVal * gVal) / 1000);
  }, 0);

  const currentInvoiceTotalPrice = gridRows.reduce((sum, row) => {
    const qVal = getEffectivePieces(row.quantity, row.productName, row.entryUnit || 'piece');
    const prod = productsList.find(p => p.productName === row.productName);
    const basePrice = prod ? (invoicePriceMode === 'wholesale' ? (prod.wholesalePrice || 0) : (prod.retailPrice || 0)) : 0;
    const matchedDisc = prod ? findMatchingDiscountPromotion(discountPromotions, prod.productCode, prod.productName, qVal, invoicePriceMode) : null;
    const effectivePrice = calculateDiscountedPiecePrice(basePrice, matchedDisc?.discountPercent || 0);
    return sum + (qVal * effectivePrice);
  }, 0);

  return (
    <PullToRefresh onRefresh={async () => { await refreshAllData(); await new Promise(r => setTimeout(r, 500)); }}>
      <div className="w-full min-w-0 overflow-x-clip p-2.5 sm:p-4 lg:p-6 max-w-7xl mx-auto space-y-3 sm:space-y-4 dir-rtl text-slate-900 dark:text-slate-100">
      <DelegateLoginModal isOpen={showLoginModal} onClose={() => setShowLoginModal(false)} />
      {/* Comprehensive Live Daily Performance Card */}
      <div className={`w-full min-w-0 rounded-2xl shadow-sm border transition-all duration-300 overflow-hidden ${
        isDarkMode 
          ? 'bg-gradient-to-br from-slate-900 via-slate-800 to-emerald-950/80 border-emerald-500/30 text-white' 
          : 'bg-white border-slate-200/90 text-slate-800 shadow-sm'
      }`}>
        {/* Touch-Ergonomic Single-Row Card Header */}
        <div className={`px-3 py-2 sm:px-4 sm:py-2.5 flex items-center justify-between gap-2.5 border-b transition-colors ${
          isDarkMode 
            ? 'border-white/10 bg-black/25' 
            : 'border-emerald-100 bg-emerald-50/70'
        }`}>
          <div className="min-w-0 flex-1 flex items-center gap-2 flex-wrap">
            <span className={`font-black text-xs sm:text-sm md:text-base tracking-tight shrink-0 ${isDarkMode ? 'text-white' : 'text-emerald-950'}`}>
              ملخص مبيعات اليوم
            </span>
            <span className={`text-[11px] sm:text-xs font-bold truncate ${
              isDarkMode ? 'text-emerald-200/90' : 'text-emerald-800/85'
            }`}>
              · {dailyPerformanceStats.activeDelegateDisplay} · مسار {dailyPerformanceStats.todayDayName}
            </span>
          </div>

          <button
            type="button"
            onClick={() => setIsDashboardCardExpanded(prev => !prev)}
            className={`shrink-0 min-h-[38px] sm:min-h-[40px] flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-black transition-all cursor-pointer active:scale-[0.98] ${
              isDarkMode 
                ? 'bg-white/10 hover:bg-white/20 text-white border border-white/10' 
                : 'bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 shadow-2xs'
            }`}
            title={isDashboardCardExpanded ? "طي البطاقة" : "عرض التفاصيل"}
          >
            <span>{isDashboardCardExpanded ? 'تصغير' : 'توسيع'}</span>
            {isDashboardCardExpanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
          </button>
        </div>

        {/* Collapsible Content */}
        {isDashboardCardExpanded ? (
          <div className="p-2.5 sm:p-4 space-y-2.5 sm:space-y-3">
            {/* 4 Main Performance Metrics (2 cols mobile, 4 cols tablet & desktop) */}
            <div className="grid grid-cols-2 md:grid-cols-4 gap-2 sm:gap-3">
              {/* 1. Total Daily Sales (Weight & Price) */}
              <div className={`min-w-0 px-3 py-2.5 sm:p-3.5 rounded-xl border transition-colors ${
                isDarkMode 
                  ? 'bg-white/10 hover:bg-white/15 border-white/10 backdrop-blur-xs' 
                  : 'bg-emerald-50/70 hover:bg-emerald-50 border-emerald-200/80'
              }`}>
                <div className="flex items-center justify-between gap-1.5 mb-1">
                  <span className={`text-[11px] sm:text-xs font-bold truncate ${
                    isDarkMode ? 'text-emerald-200' : 'text-emerald-800'
                  }`}>
                    إجمالي مبيعات اليوم
                  </span>
                  <TrendingUp className={`w-4 h-4 shrink-0 ${
                    isDarkMode ? 'text-emerald-300' : 'text-emerald-600'
                  }`} />
                </div>
                <div className={`text-sm sm:text-base md:text-lg font-black tabular-nums leading-tight truncate ${
                  isDarkMode ? 'text-white' : 'text-emerald-950'
                }`} title={`${formatWithCommas(dailyPerformanceStats.totalSalesPrice, true)} د.ع`}>
                  {formatWithCommas(dailyPerformanceStats.totalSalesPrice, true)} <span className="text-[10px] sm:text-xs font-bold opacity-80">د.ع</span>
                </div>
                <div className={`text-[10.5px] sm:text-xs font-bold tabular-nums leading-tight mt-1 truncate ${
                  isDarkMode ? 'text-emerald-200/85' : 'text-emerald-700'
                }`}>
                  الوزن: {formatWithCommas(parseFloat(dailyPerformanceStats.totalSalesWeight.toFixed(1)), true)} كجم
                </div>
              </div>

              {/* 2. Total Invoices Count */}
              <div className={`min-w-0 px-3 py-2.5 sm:p-3.5 rounded-xl border transition-colors ${
                isDarkMode 
                  ? 'bg-white/10 hover:bg-white/15 border-white/10 backdrop-blur-xs' 
                  : 'bg-sky-50/70 hover:bg-sky-50 border-sky-200/80'
              }`}>
                <div className="flex items-center justify-between gap-1.5 mb-1">
                  <span className={`text-[11px] sm:text-xs font-bold truncate ${
                    isDarkMode ? 'text-sky-200' : 'text-sky-800'
                  }`}>
                    عدد الفواتير
                  </span>
                  <FileText className={`w-4 h-4 shrink-0 ${
                    isDarkMode ? 'text-sky-300' : 'text-sky-600'
                  }`} />
                </div>
                <div className={`text-sm sm:text-base md:text-lg font-black tabular-nums leading-tight truncate ${
                  isDarkMode ? 'text-white' : 'text-sky-950'
                }`}>
                  {formatWithCommas(dailyPerformanceStats.totalInvoicesCount, true)} <span className="text-[10px] sm:text-xs font-bold opacity-80">فاتورة</span>
                </div>
                <div className={`text-[10.5px] sm:text-xs font-bold leading-tight mt-1 truncate ${
                  isDarkMode ? 'text-sky-200/85' : 'text-sky-700'
                }`}>
                  تحديث لحظي
                </div>
              </div>

              {/* 3. Total Amount of Invoices */}
              <div className={`min-w-0 px-3 py-2.5 sm:p-3.5 rounded-xl border transition-colors ${
                isDarkMode 
                  ? 'bg-white/10 hover:bg-white/15 border-white/10 backdrop-blur-xs' 
                  : 'bg-amber-50/70 hover:bg-amber-50 border-amber-200/80'
              }`}>
                <div className="flex items-center justify-between gap-1.5 mb-1">
                  <span className={`text-[11px] sm:text-xs font-bold truncate ${
                    isDarkMode ? 'text-amber-200' : 'text-amber-800'
                  }`}>
                    مبلغ الفواتير
                  </span>
                  <CreditCard className={`w-4 h-4 shrink-0 ${
                    isDarkMode ? 'text-amber-300' : 'text-amber-600'
                  }`} />
                </div>
                <div className={`text-sm sm:text-base md:text-lg font-black tabular-nums leading-tight truncate ${
                  isDarkMode ? 'text-amber-200' : 'text-amber-950'
                }`} title={`${formatWithCommas(dailyPerformanceStats.totalSalesPrice, true)} د.ع`}>
                  {formatWithCommas(dailyPerformanceStats.totalSalesPrice, true)} <span className="text-[10px] sm:text-xs font-bold opacity-80">د.ع</span>
                </div>
                <div className={`text-[10.5px] sm:text-xs font-bold leading-tight mt-1 truncate ${
                  isDarkMode ? 'text-amber-200/85' : 'text-amber-700'
                }`}>
                  صافي مبيعات مسجلة
                </div>
              </div>

              {/* 4. Remaining Stores in Today's Route */}
              <div className={`min-w-0 px-3 py-2.5 sm:p-3.5 rounded-xl border transition-colors ${
                isDarkMode 
                  ? 'bg-white/10 hover:bg-white/15 border-white/10 backdrop-blur-xs' 
                  : 'bg-rose-50/70 hover:bg-rose-50 border-rose-200/80'
              }`}>
                <div className="flex items-center justify-between gap-1.5 mb-1">
                  <span className={`text-[11px] sm:text-xs font-bold truncate ${
                    isDarkMode ? 'text-rose-200' : 'text-rose-800'
                  }`}>
                    المحلات المتبقية
                  </span>
                  <MapPin className={`w-4 h-4 shrink-0 ${
                    isDarkMode ? 'text-rose-300' : 'text-rose-600'
                  }`} />
                </div>
                <div className={`text-sm sm:text-base md:text-lg font-black tabular-nums leading-tight truncate ${
                  isDarkMode ? 'text-white' : 'text-rose-950'
                }`}>
                  {formatWithCommas(dailyPerformanceStats.remainingStoresCount, true)} <span className="text-[10px] sm:text-xs font-bold opacity-80">متبقي</span>
                </div>
                <div className={`text-[10.5px] sm:text-xs font-bold tabular-nums leading-tight mt-1 truncate ${
                  isDarkMode ? 'text-rose-200/85' : 'text-rose-700'
                }`} title={`من أصل ${dailyPerformanceStats.totalRouteStoresCount} محل (${dailyPerformanceStats.visitedRouteStoresCount} تمت زيارتهم)`}>
                  من {dailyPerformanceStats.totalRouteStoresCount} · زيارات {dailyPerformanceStats.visitedRouteStoresCount}
                </div>
              </div>
            </div>

            {/* Compact Retail (المفرد) & Wholesale (الجملة) Strip */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2 sm:gap-3">
              {/* Sub-box 1: المفرد (Retail) */}
              <div className={`min-w-0 px-3.5 py-2.5 rounded-xl border ${
                isDarkMode 
                  ? 'bg-sky-950/35 border-sky-400/25' 
                  : 'bg-sky-50/70 border-sky-200/80'
              }`}>
                <div className="flex items-center justify-between gap-x-2 gap-y-1 flex-wrap">
                  <div className={`flex items-center gap-1.5 font-black text-xs sm:text-sm min-w-0 ${
                    isDarkMode ? 'text-sky-200' : 'text-sky-900'
                  }`}>
                    <Store className={`w-4 h-4 shrink-0 ${isDarkMode ? 'text-sky-300' : 'text-sky-600'}`} />
                    <span className="truncate">فواتير المفرد</span>
                  </div>
                  <div className={`flex items-center gap-2 text-xs sm:text-sm font-bold tabular-nums shrink-0 ${
                    isDarkMode ? 'text-slate-200' : 'text-slate-700'
                  }`}>
                    <span>{formatWithCommas(dailyPerformanceStats.retailInvoicesCount, true)} فاتورة</span>
                    <span className="opacity-40">|</span>
                    <span className={isDarkMode ? 'text-sky-300' : 'text-sky-700'}>
                      {formatWithCommas(parseFloat(dailyPerformanceStats.retailSalesWeight.toFixed(1)), true)} كجم
                    </span>
                    <span className="opacity-40">|</span>
                    <span className={`font-black ${isDarkMode ? 'text-white' : 'text-slate-900'}`}>
                      {formatWithCommas(dailyPerformanceStats.retailSalesPrice, true)} د.ع
                    </span>
                  </div>
                </div>
              </div>

              {/* Sub-box 2: الجملة (Wholesale) */}
              <div className={`min-w-0 px-3.5 py-2.5 rounded-xl border ${
                isDarkMode 
                  ? 'bg-amber-950/35 border-amber-400/25' 
                  : 'bg-amber-50/70 border-amber-200/80'
              }`}>
                <div className="flex items-center justify-between gap-x-2 gap-y-1 flex-wrap">
                  <div className={`flex items-center gap-1.5 font-black text-xs sm:text-sm min-w-0 ${
                    isDarkMode ? 'text-amber-200' : 'text-amber-900'
                  }`}>
                    <Package className={`w-4 h-4 shrink-0 ${isDarkMode ? 'text-amber-300' : 'text-amber-600'}`} />
                    <span className="truncate">فواتير الجملة</span>
                  </div>
                  <div className={`flex items-center gap-2 text-xs sm:text-sm font-bold tabular-nums shrink-0 ${
                    isDarkMode ? 'text-slate-200' : 'text-slate-700'
                  }`}>
                    <span>{formatWithCommas(dailyPerformanceStats.wholesaleInvoicesCount, true)} فاتورة</span>
                    <span className="opacity-40">|</span>
                    <span className={isDarkMode ? 'text-amber-300' : 'text-amber-700'}>
                      {formatWithCommas(parseFloat(dailyPerformanceStats.wholesaleSalesWeight.toFixed(1)), true)} كجم
                    </span>
                    <span className="opacity-40">|</span>
                    <span className={`font-black ${isDarkMode ? 'text-white' : 'text-slate-900'}`}>
                      {formatWithCommas(dailyPerformanceStats.wholesaleSalesPrice, true)} د.ع
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        ) : (
          /* Compact Collapsed View */
          <div className={`px-3.5 py-2.5 grid grid-cols-3 md:grid-cols-5 gap-2.5 text-center text-xs sm:text-sm ${
            isDarkMode ? 'text-white' : 'text-slate-800 bg-slate-50/70'
          }`}>
            <div className="min-w-0">
              <span className={`text-[11px] font-bold block ${isDarkMode ? 'opacity-80' : 'text-slate-500'}`}>المبيعات</span>
              <span className="font-black tabular-nums truncate block">{formatWithCommas(dailyPerformanceStats.totalSalesPrice, true)} د.ع</span>
            </div>
            <div className="min-w-0">
              <span className={`text-[11px] font-bold block ${isDarkMode ? 'opacity-80' : 'text-slate-500'}`}>الوزن</span>
              <span className="font-black tabular-nums truncate block">{formatWithCommas(parseFloat(dailyPerformanceStats.totalSalesWeight.toFixed(0)), true)} كجم</span>
            </div>
            <div className="min-w-0">
              <span className={`text-[11px] font-bold block ${isDarkMode ? 'opacity-80' : 'text-slate-500'}`}>الفواتير</span>
              <span className="font-black tabular-nums truncate block">{dailyPerformanceStats.totalInvoicesCount}</span>
            </div>
            <div className="hidden md:block min-w-0">
              <span className={`text-[11px] font-bold block ${isDarkMode ? 'opacity-80' : 'text-slate-500'}`}>المفرد</span>
              <span className="font-black tabular-nums truncate block">{dailyPerformanceStats.retailInvoicesCount} ({formatWithCommas(dailyPerformanceStats.retailSalesPrice, true)})</span>
            </div>
            <div className="hidden md:block min-w-0">
              <span className={`text-[11px] font-bold block ${isDarkMode ? 'opacity-80' : 'text-slate-500'}`}>الجملة</span>
              <span className="font-black tabular-nums truncate block">{dailyPerformanceStats.wholesaleInvoicesCount} ({formatWithCommas(dailyPerformanceStats.wholesaleSalesPrice, true)})</span>
            </div>
          </div>
        )}
      </div>

      {/* 1. Representatives First Invoice Timestamps & Status (Admin & Data Entry Only) */}
      {isPrivilegedRole && (
        <div
          className={`p-3 sm:p-4 rounded-2xl border shadow-sm space-y-2.5 ${
            isDarkMode
              ? 'bg-slate-900 border-emerald-500/40 text-white'
              : 'bg-white border-emerald-200 text-slate-900'
          }`}
        >
          {/* Compact Single-Row Header */}
          <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-100 dark:border-slate-800">
            <div className="flex items-center gap-2 min-w-0">
              <Clock className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
              <h3 className="text-xs sm:text-sm font-black truncate">
                مواعيد بدء مبيعات المندوبين اليوم
              </h3>
              <span
                className="font-mono tabular-nums text-[11px] text-slate-500 dark:text-slate-400 font-bold shrink-0 hidden sm:inline"
                dir="ltr"
              >
                · {new Date().toLocaleDateString('en-CA')}
              </span>
            </div>

            <div className="flex items-center gap-1.5 shrink-0 text-[11px] sm:text-xs font-black">
              {isPastClosing ? (
                <span className="inline-flex items-center gap-1 text-amber-600 dark:text-amber-400">
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>تم التصفير ({formattedLockTime12h || targetAutoLockTime})</span>
                </span>
              ) : (
                <span className="text-emerald-600 dark:text-emerald-400 tabular-nums">
                  إغلاق <span dir="ltr" className="font-mono">{formattedLockTime12h || targetAutoLockTime}</span>
                </span>
              )}
            </div>
          </div>

          {/* Responsive Tablet Grid of Delegates */}
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-2">
            {sortedDelegatesByFirstInvoice.map((del, index) => {
              const info = delegateFirstInvoicesToday[del] || {
                firstTimestamp: null,
                firstTimeFormatted: '---',
                firstDateFormatted: '---',
                isReset: false,
                totalInvoicesToday: 0,
              };

              const rank = info.firstTimestamp ? index + 1 : null;

              return (
                <div
                  key={`del-start-${del}`}
                  className={`px-2.5 py-2 rounded-xl border flex flex-col justify-between gap-1.5 transition-colors ${
                    info.isReset
                      ? isDarkMode
                        ? 'bg-slate-800/50 border-slate-700/60 opacity-80'
                        : 'bg-slate-100 border-slate-200 opacity-80'
                      : info.firstTimestamp
                      ? isDarkMode
                        ? 'bg-emerald-950/30 border-emerald-500/40 text-emerald-100'
                        : 'bg-emerald-50/75 border-emerald-200 text-emerald-950'
                      : isDarkMode
                        ? 'bg-slate-800/60 border-slate-700 text-slate-300'
                        : 'bg-slate-50 border-slate-200 text-slate-700'
                  }`}
                >
                  {/* Line 1: Rank + Delegate Name + Status */}
                  <div className="flex items-center justify-between gap-1.5">
                    <div className="flex items-center gap-1.5 min-w-0">
                      {rank && (
                        <span
                          className="text-[10px] font-black w-5 h-5 rounded-md bg-emerald-600 text-white flex items-center justify-center shrink-0 tabular-nums"
                          title={`المرتبة ${rank} في بدء المبيعات`}
                        >
                          {rank}
                        </span>
                      )}
                      <span className="font-black text-xs truncate" title={del}>
                        {del}
                      </span>
                    </div>
                    {info.isReset ? (
                      <span className="text-[10px] font-black text-amber-600 dark:text-amber-400 shrink-0">
                        مصفّر
                      </span>
                    ) : info.firstTimestamp ? (
                      <span className="text-[10.5px] font-bold text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
                        {info.totalInvoicesToday} ف
                      </span>
                    ) : null}
                  </div>

                  {/* Line 2: First Invoice Time or State */}
                  {info.isReset ? (
                    <div className="flex items-center gap-1 text-[11px] font-bold text-amber-600 dark:text-amber-400">
                      <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                      <span>تم التصفير</span>
                    </div>
                  ) : info.firstTimestamp ? (
                    <div className="flex items-center justify-between gap-1">
                      <div
                        className="font-mono tabular-nums font-black text-xs text-emerald-700 dark:text-emerald-300 flex items-center gap-1"
                        dir="ltr"
                      >
                        <Clock className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                        <span>{info.firstTimeFormatted}</span>
                      </div>
                      <span className="text-[10px] font-bold text-slate-500 dark:text-slate-400 tabular-nums">
                        أول فاتورة
                      </span>
                    </div>
                  ) : (
                    <div className="text-[11px] font-bold text-slate-400 truncate">
                      بانتظار أول فاتورة
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

        {/* 1.2 Category Sales & Targets Summary Grid */}
        {(isPrivilegedRole || (!currentUser?.isAdmin && currentUser?.name)) && (
          <div className={`p-3 sm:p-4 rounded-2xl border shadow-sm space-y-2.5 ${
            isDarkMode 
              ? 'bg-slate-900 border-amber-500/35 text-white' 
              : 'bg-white border-amber-200 text-slate-900'
          }`}>
            <div className="flex items-center justify-between gap-2 border-b pb-2 dark:border-slate-800 flex-wrap">
              <div className="flex items-center gap-2 min-w-0 flex-wrap">
                <div className="p-1.5 rounded-lg bg-amber-600 text-white shadow-xs shrink-0">
                  <Package className="w-4 h-4" />
                </div>
                <h3 className="text-xs sm:text-sm font-black truncate">
                  متابعة مبيعات وأهداف الأصناف اليوم (كجم)
                </h3>
                <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400 shrink-0">
                  · {selectedDelegate === 'الكل' ? 'الإجمالي العام' : (!currentUser?.isAdmin ? 'أدائي اليومي وتاركت الأصناف' : `للمندوب: ${selectedDelegate}`)}
                </span>
              </div>

              <button
                type="button"
                onClick={() => setIsCategoryTargetsExpanded(prev => !prev)}
                className={`shrink-0 min-h-[36px] sm:min-h-[38px] flex items-center gap-1 px-3 py-1 rounded-xl text-xs font-bold border transition-all cursor-pointer active:scale-[0.98] ${
                  isDarkMode
                    ? 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-200'
                    : 'bg-slate-50 hover:bg-slate-100 border-slate-200 text-slate-700'
                }`}
                title={isCategoryTargetsExpanded ? 'طي أهداف الأصناف' : 'عرض أهداف الأصناف'}
              >
                <span>{isCategoryTargetsExpanded ? 'تصغير' : 'توسيع'}</span>
                {isCategoryTargetsExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
              </button>
            </div>

            {isCategoryTargetsExpanded && (
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 lg:grid-cols-6 xl:grid-cols-9 gap-2">
                {TARGET_CATEGORIES.filter(cat => cat !== 'مربى' && cat !== 'منتجات بروتين' && cat !== 'منتج جديد').map((cat) => {
                  const { actual, target } = categorySalesSummary[cat] || { actual: 0, target: 0 };
                  const isAchieved = target > 0 && actual >= target;
                  
                  return (
                    <div key={cat} className={`min-w-0 px-2.5 py-2 rounded-xl border flex flex-col items-center justify-center text-center transition-all ${
                      isAchieved
                        ? 'bg-blue-800 dark:bg-blue-900 border-blue-900 shadow-sm ring-1 ring-blue-500/20' 
                        : actual > 0 
                          ? isDarkMode ? 'bg-emerald-950/25 border-emerald-500/40' : 'bg-emerald-50 border-emerald-200 shadow-2xs'
                          : isDarkMode ? 'bg-slate-800/50 border-slate-700 opacity-75' : 'bg-slate-50 border-slate-200 opacity-75'
                    }`}>
                      <span className={`text-[11px] sm:text-xs font-black mb-1 truncate w-full leading-tight ${isAchieved ? 'text-white' : 'text-slate-700 dark:text-slate-200'}`} title={cat}>{cat}</span>
                      <div className="flex flex-col w-full leading-tight tabular-nums">
                        <div className="flex items-center gap-1 justify-center">
                          <span className={`text-[10px] font-bold ${isAchieved ? 'text-blue-100' : 'text-slate-500 dark:text-slate-400'}`}>محقق:</span>
                          <span className={`text-xs font-black ${isAchieved ? 'text-white' : actual > 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-500 dark:text-slate-400'}`}>
                            {actual > 0 ? parseFloat(actual.toFixed(1)) : '0'} <span className="text-[9px]">كجم</span>
                          </span>
                        </div>
                        {target > 0 && (
                          <div className={`flex items-center gap-1 justify-center border-t pt-1 mt-1 ${isAchieved ? 'border-blue-500/50' : 'border-slate-200 dark:border-slate-700'}`}>
                            <span className={`text-[10px] font-bold ${isAchieved ? 'text-blue-100' : 'text-slate-500 dark:text-slate-400'}`}>هدف:</span>
                            <span className={`text-[11px] font-black ${isAchieved ? 'text-white' : 'text-amber-600 dark:text-amber-400'}`}>
                              {parseFloat(target.toFixed(0))} <span className="text-[9px]">كجم</span>
                            </span>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

      {/* Messages */}
      {errorMessage && (
        <div className="p-3.5 bg-red-900 text-white font-bold text-xs sm:text-sm rounded-xl border border-red-500 text-center flex items-center justify-center gap-2">
          <AlertCircle className="w-4 h-4 text-red-300 shrink-0" />
          <span>{errorMessage}</span>
        </div>
      )}

      {successMessage && (
        <div className="p-3.5 bg-emerald-900 text-white font-bold text-xs sm:text-sm rounded-xl border border-emerald-400 text-center flex items-center justify-center gap-2">
          <Check className="w-4 h-4 text-emerald-300 shrink-0" />
          <span>{successMessage}</span>
        </div>
      )}

      {/* Daily Stats Summary for Admin */}
      {currentUser?.isAdmin && (
        <div className="grid grid-cols-2 gap-2.5 sm:gap-3">
          <div className={`p-3.5 rounded-xl shadow-xs border ${
            isDarkMode ? 'bg-slate-900 text-white border-slate-700' : 'bg-white text-slate-900 border-slate-200'
          }`}>
            <div className="text-xs text-slate-500 dark:text-slate-400 font-bold">عدد الفواتير الكلي</div>
            <div className="text-xl sm:text-2xl font-black tabular-nums mt-0.5">{totalGroupedCount}</div>
          </div>
          <div className={`p-3.5 rounded-xl shadow-xs border ${
            isDarkMode ? 'bg-slate-900 text-white border-slate-700' : 'bg-white text-slate-900 border-slate-200'
          }`}>
            <div className="text-xs text-slate-500 dark:text-slate-400 font-bold">إجمالي المبيعات اليوم</div>
            <div className="text-xl sm:text-2xl font-black tabular-nums mt-0.5 text-emerald-600 dark:text-emerald-400">
              {formatWithCommas(parseFloat(totalSavedWeight.toFixed(0)), true)} كجم
            </div>
          </div>
        </div>
      )}

      {/* Saved Sales List Toolbar & Table */}
      <div className="space-y-2 pt-0.5">
        <div
          className={`rounded-xl sm:rounded-2xl border p-2 sm:p-3 space-y-1.5 sm:space-y-2 transition-colors ${
            isDarkMode
              ? 'bg-slate-900/90 border-slate-700/80'
              : 'bg-white border-slate-200/90 shadow-xs'
          }`}
        >
          {/* Row 1: Title + Quick New Invoice + Price Mode Tabs + Admin Export Actions */}
          <div className="flex items-center justify-between gap-1.5 sm:gap-2 flex-wrap">
            <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
              <h3 className="font-black text-slate-900 dark:text-slate-100 text-[13px] sm:text-sm whitespace-nowrap flex items-center gap-1">
                <span>فواتير اليوم</span>
                <span className="font-mono text-emerald-600 dark:text-emerald-400 tabular-nums">
                  ({currentGroupedCount})
                </span>
              </h3>

              {/* Invoices Shown indicator if any filter or search is active */}
              {(isProductFilterActive || customerSearchTerm || savedEntriesFilterPriceMode !== 'الكل') && (
                <span className="text-[10.5px] sm:text-xs font-bold text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 px-2 py-0.5 rounded-md border border-slate-200 dark:border-slate-700/60 shrink-0 tabular-nums">
                  معروض: <strong className="font-mono text-emerald-600 dark:text-emerald-400">{Object.keys(groupedEntries).length}</strong>
                </span>
              )}
            </div>

            <div className="flex items-center gap-1.5 flex-wrap">
              {/* Quick 1-Tap New Invoice CTA for Field Tablets */}
              {(!isCompleted && !isPastClosing || currentUser?.isAdmin) && (
                <button
                  type="button"
                  onClick={() => setActiveTab('routes')}
                  className="min-h-[32px] sm:min-h-[36px] px-2.5 sm:px-3 bg-emerald-600 hover:bg-emerald-500 active:scale-[0.98] text-white rounded-lg font-black text-[11px] sm:text-xs shadow-sm flex items-center gap-1 transition-all whitespace-nowrap cursor-pointer shrink-0"
                  title="اختيار زبون من المسار وبدء فاتورة جديدة"
                >
                  <Plus className="w-3.5 h-3.5 shrink-0" />
                  <span>فاتورة جديدة</span>
                </button>
              )}

              {/* Segmented Mode: الكل / مفرد / جملة */}
              <div className="inline-flex bg-slate-100 dark:bg-slate-800 rounded-lg p-0.5 border border-slate-200 dark:border-slate-700 shrink-0">
                <button
                  type="button"
                  onClick={() => setSavedEntriesFilterPriceMode('الكل')}
                  className={`min-h-[28px] sm:min-h-[30px] px-2.5 sm:px-3 text-[11px] sm:text-xs font-black rounded-md transition-all whitespace-nowrap cursor-pointer ${
                    savedEntriesFilterPriceMode === 'الكل'
                      ? 'bg-white dark:bg-slate-900 shadow-xs text-slate-900 dark:text-white'
                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'
                  }`}
                >
                  الكل
                </button>
                <button
                  type="button"
                  onClick={() => setSavedEntriesFilterPriceMode('retail')}
                  className={`min-h-[28px] sm:min-h-[30px] px-2.5 sm:px-3 text-[11px] sm:text-xs font-black rounded-md transition-all whitespace-nowrap cursor-pointer ${
                    savedEntriesFilterPriceMode === 'retail'
                      ? 'bg-white dark:bg-slate-900 shadow-xs text-emerald-700 dark:text-emerald-400'
                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'
                  }`}
                >
                  مفرد
                </button>
                <button
                  type="button"
                  onClick={() => setSavedEntriesFilterPriceMode('wholesale')}
                  className={`min-h-[28px] sm:min-h-[30px] px-2.5 sm:px-3 text-[11px] sm:text-xs font-black rounded-md transition-all whitespace-nowrap cursor-pointer ${
                    savedEntriesFilterPriceMode === 'wholesale'
                      ? 'bg-white dark:bg-slate-900 shadow-xs text-emerald-700 dark:text-emerald-400'
                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'
                  }`}
                >
                  جملة
                </button>
              </div>

              {/* Admin & Data Entry Exports & Retail Discount Preview Settings */}
              {(currentUser?.isAdmin || canAlwaysSeeDiscountButton) && (
                <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
                  {isStrictAdmin && (
                    <button
                      type="button"
                      onClick={handleOpenRetailDiscountSettings}
                      className={`min-h-[32px] sm:min-h-[36px] px-2 sm:px-3 rounded-lg border flex items-center gap-1 text-[11px] sm:text-xs font-black transition-colors whitespace-nowrap cursor-pointer ${
                        showRetailDiscountSettings
                          ? 'bg-emerald-600 text-white border-emerald-600 shadow-sm'
                          : 'bg-emerald-50 dark:bg-emerald-950/60 hover:bg-emerald-100 dark:hover:bg-emerald-900/70 text-emerald-800 dark:text-emerald-200 border-emerald-300 dark:border-emerald-700'
                      }`}
                      title="إعدادات سقف ونسب قائمة الخصم التجريبي لفواتير المفرد (للأدمن فقط)"
                    >
                      <Percent className="w-3.5 h-3.5 shrink-0" />
                      <span className="hidden sm:inline">إعدادات خصم المفرد</span>
                      <span className="sm:hidden">خصم المفرد</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleExportCSV}
                    className="min-h-[32px] sm:min-h-[36px] px-2 sm:px-3 bg-blue-50 dark:bg-blue-950/60 hover:bg-blue-100 dark:hover:bg-blue-900/70 text-blue-800 dark:text-blue-200 rounded-lg border border-blue-200 dark:border-blue-800 flex items-center gap-1 text-[11px] sm:text-xs font-bold transition-colors whitespace-nowrap cursor-pointer"
                    title="تصدير الادخالات كملف Excel شامل الهدايا"
                  >
                    <Download className="w-3.5 h-3.5 shrink-0" />
                    <span className="hidden sm:inline">تصدير الادخالات</span>
                    <span className="sm:hidden">تصدير</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowCustomExportModal(true)}
                    className="min-h-[32px] sm:min-h-[36px] px-2 sm:px-3 bg-purple-50 dark:bg-purple-950/60 hover:bg-purple-100 dark:hover:bg-purple-900/70 text-purple-800 dark:text-purple-200 rounded-lg border border-purple-200 dark:border-purple-800 flex items-center gap-1 text-[11px] sm:text-xs font-bold transition-colors whitespace-nowrap cursor-pointer"
                    title="تصدير مخصص"
                  >
                    <Download className="w-3.5 h-3.5 shrink-0" />
                    <span className="hidden sm:inline">تصدير مخصص</span>
                    <span className="sm:hidden">مخصص</span>
                  </button>
                  {canAlwaysSeeDiscountButton && (
                    <button
                      type="button"
                      onClick={handleExportDiscountInvoicesExcel}
                      className="min-h-[32px] sm:min-h-[36px] px-2 sm:px-3 bg-rose-50 dark:bg-rose-950/60 hover:bg-rose-100 dark:hover:bg-rose-900/70 text-rose-800 dark:text-rose-200 rounded-lg border border-rose-200 dark:border-rose-800 flex items-center gap-1 text-[11px] sm:text-xs font-black transition-colors whitespace-nowrap cursor-pointer"
                      title="تحميل Excel لجميع الفواتير المؤهلة لزر «خصم» لجميع المندوبين (بدون خصم الأصناف)"
                    >
                      <Download className="w-3.5 h-3.5 shrink-0" />
                      <span className="hidden sm:inline">خصومات</span>
                      <span className="sm:hidden">خصومات</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Admin-Only Panel: Clean Single-Elevation Range Discount Schedule */}
          {isStrictAdmin && showRetailDiscountSettings && (
            <div
              className={`mt-3 rounded-2xl border overflow-hidden ${
                isDarkMode
                  ? 'bg-slate-900 border-slate-700/80 text-slate-100'
                  : 'bg-white border-slate-200 text-slate-900'
              }`}
              dir="rtl"
            >
              {/* Panel Header */}
              <div
                className={`px-4 py-3.5 sm:px-5 border-b flex items-start justify-between gap-3 ${
                  isDarkMode ? 'border-slate-800' : 'border-slate-100'
                }`}
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    <h4 className="text-sm sm:text-[15px] font-black tracking-tight text-slate-900 dark:text-white">
                      إعدادات سقوف خصم المفرد
                    </h4>
                    <span className="text-slate-300 dark:text-slate-600 hidden sm:inline" aria-hidden="true">·</span>
                    <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
                      للأدمن فقط · معاينة مؤقتة للمندوبين دون تغيير السعر الأصلي
                    </span>
                  </div>
                  <p className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                    حدّد نطاق المبلغ لكل سقف (من ← إلى) وأضف نسب الخصم المسموحة تحته. ترك خانة «إلى» فارغة يجعل السقف مفتوحاً فأكثر.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowRetailDiscountSettings(false)}
                  className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer shrink-0"
                  title="إغلاق"
                  aria-label="إغلاق إعدادات سقوف الخصم"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Desktop Column Labels */}
              {draftDiscountTiers.length > 0 && (
                <div
                  className={`hidden md:grid md:grid-cols-12 gap-3 px-5 py-2 text-[11px] font-bold border-b ${
                    isDarkMode
                      ? 'bg-slate-950/40 border-slate-800 text-slate-400'
                      : 'bg-slate-50/80 border-slate-100 text-slate-500'
                  }`}
                >
                  <div className="col-span-5">نطاق مبلغ الفاتورة (د.ع)</div>
                  <div className="col-span-6">نسب الخصم المتاحة (%)</div>
                  <div className="col-span-1 text-left">حذف</div>
                </div>
              )}

              {/* Tier Rows */}
              {draftDiscountTiers.length === 0 ? (
                <div className="px-5 py-7 text-center space-y-1">
                  <p className="text-xs sm:text-sm font-bold text-slate-700 dark:text-slate-200">
                    لا توجد سقوف خصم مضافة بعد
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    أضف أول سقف بالأسفل ليظهر زر قائمة الخصم في فواتير المفرد المؤهلة.
                  </p>
                </div>
              ) : (
                <div className={`divide-y ${isDarkMode ? 'divide-slate-800' : 'divide-slate-100'}`}>
                  {draftDiscountTiers.map((tier, idx) => (
                    <div
                      key={idx}
                      className={`px-4 py-3.5 sm:px-5 transition-colors ${
                        isDarkMode ? 'hover:bg-slate-800/30' : 'hover:bg-slate-50/60'
                      }`}
                    >
                      <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-start md:items-center">
                        {/* Range Inputs Column */}
                        <div className="md:col-span-5 flex items-center gap-2">
                          <span className="text-[11px] font-mono tabular-nums font-bold text-slate-400 dark:text-slate-500 w-5 shrink-0 text-center">
                            {String(idx + 1).padStart(2, '0')}
                          </span>
                          <div className="flex-1 min-w-0">
                            <label className="block md:hidden text-[10px] font-bold text-slate-400 mb-0.5">من مبلغ</label>
                            <input
                              type="text"
                              inputMode="numeric"
                              value={tier.minAmount}
                              onChange={(e) => {
                                const val = parseArabicDigits(e.target.value);
                                setDraftDiscountTiers((prev) =>
                                  prev.map((row, i) => (i === idx ? { ...row, minAmount: val } : row))
                                );
                              }}
                              placeholder="300000"
                              aria-label="من مبلغ"
                              className={`w-full min-h-[38px] px-2.5 py-1.5 rounded-lg border text-xs sm:text-[13px] font-mono tabular-nums font-bold outline-none transition-colors focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 ${
                                isDarkMode
                                  ? 'bg-slate-950 border-slate-700 text-white placeholder-slate-500'
                                  : 'bg-white border-slate-200 text-slate-900 placeholder-slate-400'
                              }`}
                            />
                          </div>
                          <span className="text-xs font-bold text-slate-400 dark:text-slate-500 shrink-0 pt-4 md:pt-0">
                            إلى
                          </span>
                          <div className="flex-1 min-w-0">
                            <label className="block md:hidden text-[10px] font-bold text-slate-400 mb-0.5">إلى مبلغ</label>
                            <input
                              type="text"
                              inputMode="numeric"
                              value={tier.maxAmount}
                              onChange={(e) => {
                                const val = parseArabicDigits(e.target.value);
                                setDraftDiscountTiers((prev) =>
                                  prev.map((row, i) => (i === idx ? { ...row, maxAmount: val } : row))
                                );
                              }}
                              placeholder="فأكثر"
                              aria-label="إلى مبلغ"
                              className={`w-full min-h-[38px] px-2.5 py-1.5 rounded-lg border text-xs sm:text-[13px] font-mono tabular-nums font-bold outline-none transition-colors focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 ${
                                isDarkMode
                                  ? 'bg-slate-950 border-slate-700 text-white placeholder-slate-500'
                                  : 'bg-white border-slate-200 text-slate-900 placeholder-slate-400'
                              }`}
                            />
                          </div>
                          <button
                            type="button"
                            onClick={() => setDraftDiscountTiers((prev) => prev.filter((_, i) => i !== idx))}
                            className="md:hidden mt-4 p-2 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors cursor-pointer shrink-0"
                            title="حذف السقف"
                            aria-label="حذف السقف"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>

                        {/* Discount Percentages Column */}
                        <div className="md:col-span-6 flex flex-wrap items-center gap-1.5 pr-7 md:pr-0">
                          {tier.discountPercents.map((pct) => (
                            <button
                              key={pct}
                              type="button"
                              onClick={() =>
                                setDraftDiscountTiers((prev) =>
                                  prev.map((row, i) =>
                                    i === idx
                                      ? { ...row, discountPercents: row.discountPercents.filter((x) => x !== pct) }
                                      : row
                                  )
                                )
                              }
                              className={`group inline-flex items-center gap-1 min-h-[32px] px-2.5 py-1 rounded-lg border text-xs font-mono tabular-nums font-bold transition-colors cursor-pointer ${
                                isDarkMode
                                  ? 'bg-slate-800 border-slate-700 text-emerald-300 hover:bg-rose-950/50 hover:border-rose-700 hover:text-rose-300'
                                  : 'bg-slate-100 border-slate-200 text-slate-800 hover:bg-rose-50 hover:border-rose-200 hover:text-rose-700'
                              }`}
                              title="اضغط لإزالة هذه النسبة"
                            >
                              <span>{pct}%</span>
                              <X className="w-3 h-3 opacity-50 group-hover:opacity-100" />
                            </button>
                          ))}

                          <div className="inline-flex items-center gap-1">
                            <input
                              type="text"
                              inputMode="decimal"
                              value={tier.newPercentInput}
                              onChange={(e) => {
                                const val = parseArabicDigits(e.target.value);
                                setDraftDiscountTiers((prev) =>
                                  prev.map((row, i) => (i === idx ? { ...row, newPercentInput: val } : row))
                                );
                              }}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  e.preventDefault();
                                  handleAddPercentToDraftTier(idx);
                                }
                              }}
                              placeholder="+ %"
                              aria-label="إضافة نسبة خصم"
                              className={`w-16 min-h-[32px] px-2 py-1 rounded-lg border text-xs font-mono tabular-nums font-bold text-center outline-none transition-colors focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 ${
                                isDarkMode
                                  ? 'bg-slate-950 border-slate-700 text-white placeholder-slate-500'
                                  : 'bg-white border-slate-200 text-slate-900 placeholder-slate-400'
                              }`}
                            />
                            <button
                              type="button"
                              onClick={() => handleAddPercentToDraftTier(idx)}
                              className={`min-h-[32px] px-2.5 py-1 rounded-lg border text-[11px] font-bold transition-colors cursor-pointer whitespace-nowrap shrink-0 inline-flex items-center gap-1 ${
                                isDarkMode
                                  ? 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-100'
                                  : 'bg-white hover:bg-slate-100 border-slate-200 text-slate-700'
                              }`}
                            >
                              <Plus className="w-3 h-3" />
                              <span>نسبة</span>
                            </button>
                          </div>
                        </div>

                        {/* Delete Button (Desktop) */}
                        <div className="hidden md:flex md:col-span-1 justify-end">
                          <button
                            type="button"
                            onClick={() => setDraftDiscountTiers((prev) => prev.filter((_, i) => i !== idx))}
                            className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors cursor-pointer"
                            title="حذف هذا السقف"
                            aria-label="حذف هذا السقف"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {/* Inline Add New Tier Bar */}
              <div
                className={`px-4 py-3 sm:px-5 border-t ${
                  isDarkMode
                    ? 'bg-slate-950/45 border-slate-800'
                    : 'bg-slate-50/80 border-slate-200/80'
                }`}
              >
                <div className="flex flex-col md:flex-row md:items-center gap-2.5">
                  <span className="text-[11px] font-black text-slate-600 dark:text-slate-300 shrink-0 whitespace-nowrap md:w-20">
                    سقف جديد
                  </span>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 flex-1">
                    <input
                      type="text"
                      inputMode="numeric"
                      value={newTierMinInput}
                      onChange={(e) => setNewTierMinInput(parseArabicDigits(e.target.value))}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleAddDraftDiscountTier();
                        }
                      }}
                      placeholder="من مبلغ (مثال: 300000)"
                      className={`min-h-[38px] px-2.5 py-1.5 rounded-lg border text-xs font-mono tabular-nums font-bold outline-none transition-colors focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 ${
                        isDarkMode
                          ? 'bg-slate-900 border-slate-700 text-white placeholder-slate-500'
                          : 'bg-white border-slate-200 text-slate-900 placeholder-slate-400'
                      }`}
                    />
                    <input
                      type="text"
                      inputMode="numeric"
                      value={newTierMaxInput}
                      onChange={(e) => setNewTierMaxInput(parseArabicDigits(e.target.value))}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleAddDraftDiscountTier();
                        }
                      }}
                      placeholder="إلى مبلغ (اختياري)"
                      className={`min-h-[38px] px-2.5 py-1.5 rounded-lg border text-xs font-mono tabular-nums font-bold outline-none transition-colors focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 ${
                        isDarkMode
                          ? 'bg-slate-900 border-slate-700 text-white placeholder-slate-500'
                          : 'bg-white border-slate-200 text-slate-900 placeholder-slate-400'
                      }`}
                    />
                    <input
                      type="text"
                      inputMode="decimal"
                      value={newTierPercentInput}
                      onChange={(e) => setNewTierPercentInput(parseArabicDigits(e.target.value))}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleAddDraftDiscountTier();
                        }
                      }}
                      placeholder="أول نسبة خصم %"
                      className={`col-span-2 sm:col-span-1 min-h-[38px] px-2.5 py-1.5 rounded-lg border text-xs font-mono tabular-nums font-bold outline-none transition-colors focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 ${
                        isDarkMode
                          ? 'bg-slate-900 border-slate-700 text-white placeholder-slate-500'
                          : 'bg-white border-slate-200 text-slate-900 placeholder-slate-400'
                      }`}
                    />
                  </div>
                  <button
                    type="button"
                    onClick={handleAddDraftDiscountTier}
                    className={`min-h-[38px] px-4 py-1.5 rounded-lg border text-xs font-black transition-colors cursor-pointer whitespace-nowrap shrink-0 inline-flex items-center justify-center gap-1.5 ${
                      isDarkMode
                        ? 'bg-slate-800 hover:bg-slate-700 border-slate-600 text-white'
                        : 'bg-slate-900 hover:bg-slate-800 border-slate-900 text-white'
                    }`}
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>إضافة سقف</span>
                  </button>
                </div>
              </div>

              {/* Footer Actions */}
              <div
                className={`px-4 py-3 sm:px-5 border-t flex items-center justify-between gap-3 flex-wrap ${
                  isDarkMode ? 'border-slate-800' : 'border-slate-200/80'
                }`}
              >
                <div className="flex items-center gap-2 text-[11px] font-bold text-slate-500 dark:text-slate-400 tabular-nums">
                  <span>{draftDiscountTiers.length} سقوف</span>
                  <span aria-hidden="true">·</span>
                  <span>
                    {draftDiscountTiers.reduce((acc, r) => acc + r.discountPercents.length, 0)} نسبة خصم
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowRetailDiscountSettings(false)}
                    className="min-h-[38px] px-4 py-1.5 rounded-lg text-xs font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    إلغاء
                  </button>
                  <button
                    type="button"
                    disabled={isSavingRetailDiscountCfg}
                    onClick={handleSaveRetailDiscountConfig}
                    className="min-h-[38px] px-5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white text-xs font-black transition-colors cursor-pointer whitespace-nowrap inline-flex items-center gap-1.5"
                  >
                    {isSavingRetailDiscountCfg ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                    <span>حفظ التعديلات</span>
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Row 2: Compact Search Bars & Product Filter Grid */}
          <div className="pt-1.5 border-t border-slate-200/80 dark:border-slate-800">
            <div className="grid grid-cols-2 lg:grid-cols-12 gap-1.5 sm:gap-2">
              {/* Customer Search Bar */}
              <div className="relative min-w-0 col-span-1 lg:col-span-4">
                <input
                  type="text"
                  placeholder="بحث باسم الزبون..."
                  value={customerSearchTerm}
                  onChange={(e) => setCustomerSearchTerm(e.target.value)}
                  className={`w-full min-h-[34px] sm:min-h-[38px] pr-7 sm:pr-8 pl-6 sm:pl-8 py-1 border rounded-lg text-[11px] sm:text-xs font-bold focus:outline-none focus:ring-2 focus:ring-emerald-500 transition-all ${
                    customerSearchTerm
                      ? 'border-emerald-500 bg-emerald-50 text-emerald-900 dark:bg-emerald-950/70 dark:text-emerald-100 ring-2 ring-emerald-500/20'
                      : isDarkMode
                      ? 'bg-slate-800 border-slate-700 text-white placeholder-slate-400'
                      : 'bg-slate-50/70 border-slate-300 text-slate-800 placeholder-slate-400 focus:bg-white'
                  }`}
                />
                <div className="absolute right-2 sm:right-2.5 top-1/2 -translate-y-1/2 pointer-events-none text-slate-400">
                  <Search className="w-3.5 h-3.5" />
                </div>
                {customerSearchTerm && (
                  <button
                    type="button"
                    onClick={() => setCustomerSearchTerm('')}
                    className="absolute left-1 top-1/2 -translate-y-1/2 w-6 h-6 flex items-center justify-center rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-slate-700/70 text-[11px] cursor-pointer font-bold"
                    title="مسح البحث"
                  >
                    ✕
                  </button>
                )}
              </div>

              {/* Product Search Bar (Name or Code) */}
              <div className="relative min-w-0 col-span-1 lg:col-span-4">
                <input
                  type="text"
                  placeholder="بحث بالمنتج أو الكود..."
                  value={productSearchTerm}
                  onChange={(e) => setProductSearchTerm(e.target.value)}
                  className={`w-full min-h-[34px] sm:min-h-[38px] pr-7 sm:pr-8 pl-6 sm:pl-8 py-1 border rounded-lg text-[11px] sm:text-xs font-bold focus:outline-none focus:ring-2 focus:ring-emerald-500 transition-all ${
                    productSearchTerm
                      ? 'border-emerald-500 bg-emerald-50 text-emerald-900 dark:bg-emerald-950/70 dark:text-emerald-100 ring-2 ring-emerald-500/20'
                      : isDarkMode
                      ? 'bg-slate-800 border-slate-700 text-white placeholder-slate-400'
                      : 'bg-slate-50/70 border-slate-300 text-slate-800 placeholder-slate-400 focus:bg-white'
                  }`}
                />
                <div className="absolute right-2 sm:right-2.5 top-1/2 -translate-y-1/2 pointer-events-none text-emerald-600 dark:text-emerald-400">
                  <Search className="w-3.5 h-3.5" />
                </div>
                {productSearchTerm && (
                  <button
                    type="button"
                    onClick={() => setProductSearchTerm('')}
                    className="absolute left-1 top-1/2 -translate-y-1/2 w-6 h-6 flex items-center justify-center rounded-md text-slate-400 hover:text-red-500 hover:bg-rose-50 dark:hover:bg-rose-950/50 text-[11px] cursor-pointer font-bold"
                    title="مسح بحث المنتج"
                  >
                    ✕
                  </button>
                )}
              </div>

              {/* Product Dropdown Selector + Clear Filter Button */}
              <div className="flex items-center gap-1.5 min-w-0 col-span-2 lg:col-span-4">
                <div className="relative flex-1 min-w-0 flex items-center">
                  <select
                    value={selectedProductFilter}
                    onChange={(e) => setSelectedProductFilter(e.target.value)}
                    className={`w-full min-h-[34px] sm:min-h-[38px] py-1 pr-7 sm:pr-8 pl-7 sm:pl-8 border rounded-lg text-[11px] sm:text-xs font-black transition-all appearance-none cursor-pointer focus:outline-none focus:ring-2 focus:ring-emerald-500 ${
                      selectedProductFilter !== 'الكل'
                        ? 'border-emerald-500 bg-emerald-50 text-emerald-900 dark:bg-emerald-950/70 dark:text-emerald-200 dark:border-emerald-500 ring-2 ring-emerald-500/20'
                        : isDarkMode
                        ? 'bg-slate-800 border-slate-700 text-slate-200'
                        : 'bg-slate-50/70 border-slate-300 text-slate-700'
                    }`}
                    title="فلترة الفواتير حسب منتج محدد"
                  >
                    <option value="الكل">
                      {productSearchTerm.trim()
                        ? `جميع المنتجات المطابقة للبحث (${filteredAvailableProductNames.length})`
                        : 'جميع المنتجات (عرض كامل)'}
                    </option>
                    {filteredAvailableProductNames.map((pName) => {
                      const code = productNameToCodeMap.get(normalizeProductSearch(pName));
                      return (
                        <option key={`prod_filter_${pName}`} value={pName}>
                          {pName} {code ? `(${code})` : ''}
                        </option>
                      );
                    })}
                  </select>

                  {/* Leading Package Icon */}
                  <div className="absolute right-2 sm:right-2.5 top-1/2 -translate-y-1/2 pointer-events-none text-emerald-600 dark:text-emerald-400">
                    <Package className="w-3.5 h-3.5" />
                  </div>

                  {/* Trailing Clear Button or Arrow */}
                  {selectedProductFilter !== 'الكل' ? (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setSelectedProductFilter('الكل');
                      }}
                      className="absolute left-1 top-1/2 -translate-y-1/2 w-6 h-6 flex items-center justify-center text-emerald-700 dark:text-emerald-300 hover:text-red-500 dark:hover:text-red-400 hover:bg-emerald-100/70 dark:hover:bg-emerald-900/50 text-[11px] font-black cursor-pointer rounded-md"
                      title="إلغاء فلترة المنتج وعرض كافة المنتجات"
                    >
                      ✕
                    </button>
                  ) : (
                    <div className="absolute left-2 sm:left-2.5 top-1/2 -translate-y-1/2 pointer-events-none text-slate-400">
                      <ChevronDown className="w-3.5 h-3.5" />
                    </div>
                  )}
                </div>

                {/* Reset / Clear Filters Button */}
                {(isProductFilterActive || customerSearchTerm || selectedProductFilter !== 'الكل') && (
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedProductFilter('الكل');
                      setProductSearchTerm('');
                      setCustomerSearchTerm('');
                    }}
                    className="min-h-[34px] sm:min-h-[38px] px-2.5 text-[11px] font-black text-rose-600 dark:text-rose-400 bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/60 dark:hover:bg-rose-900/60 border border-rose-200 dark:border-rose-800 rounded-lg shrink-0 cursor-pointer transition-colors whitespace-nowrap shadow-2xs"
                    title="إلغاء التصفية وإظهار كافة الفواتير"
                  >
                    إلغاء ✕
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Row 3: Totals Summary Grid */}
          {safeSavedEntries.length > 0 && (
            <div className="grid grid-cols-2 gap-1.5 sm:gap-2 pt-1.5 border-t border-slate-100 dark:border-slate-800/80">
              {/* Total Weight Badge */}
              <div
                className={`min-h-[30px] sm:min-h-[34px] text-[10.5px] sm:text-xs font-black px-2 sm:px-3 py-1 rounded-lg border transition-all flex items-center justify-center gap-1 sm:gap-1.5 text-center min-w-0 ${
                  isProductFilterActive
                    ? 'bg-emerald-100 text-emerald-900 border-emerald-300 dark:bg-emerald-900/60 dark:text-emerald-200 dark:border-emerald-700'
                    : 'bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-slate-800 dark:text-emerald-400 dark:border-slate-700'
                }`}
                title={isProductFilterActive ? `وزن (${activeProductFilterLabel})` : 'الوزن الكلي'}
              >
                <Scale className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                <span className="truncate tracking-tight sm:tracking-normal">
                  <span className="opacity-85 font-bold">
                    {isProductFilterActive ? 'الوزن:' : 'الوزن الكلي:'}{' '}
                  </span>
                  <strong className="font-mono tabular-nums text-emerald-700 dark:text-emerald-300">
                    {formatWithCommas(parseFloat(currentDisplayedWeight.toFixed(0)), true)}
                  </strong>{' '}
                  <span>كجم</span>
                </span>
              </div>

              {/* Sold Cartons & Pieces Badge */}
              <div
                className={`min-h-[30px] sm:min-h-[34px] text-[10.5px] sm:text-xs font-black px-1.5 sm:px-3 py-1 rounded-lg border transition-all flex items-center justify-center gap-1 sm:gap-1.5 text-center min-w-0 ${
                  isProductFilterActive
                    ? 'bg-indigo-100 text-indigo-900 border-indigo-300 dark:bg-indigo-950/70 dark:text-indigo-200 dark:border-indigo-700'
                    : 'bg-indigo-50 text-indigo-900 border-indigo-200 dark:bg-slate-800 dark:text-indigo-300 dark:border-slate-700'
                }`}
                title="إجمالي المباع من الكراتين والقطع"
              >
                <Package className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400 shrink-0" />
                <span className="truncate flex items-center justify-center gap-1 tracking-tight sm:tracking-normal">
                  <span className="opacity-85 font-bold">المباع:</span>
                  <strong className="text-indigo-700 dark:text-indigo-300 font-mono tabular-nums">
                    {formatWithCommas(totalDisplayedCartons)}
                  </strong>
                  <span>كارتون</span>
                  {displayedRemainderPieces > 0 ? (
                    <>
                      <span>و</span>
                      <strong className="text-indigo-700 dark:text-indigo-300 font-mono tabular-nums">
                        {formatWithCommas(displayedRemainderPieces)}
                      </strong>
                      <span>قطعة</span>
                    </>
                  ) : (
                    <span className="text-[10px] sm:text-[11px] opacity-80 font-mono tabular-nums">
                      ({formatWithCommas(totalDisplayedPieces)} ق)
                    </span>
                  )}
                </span>
              </div>
            </div>
          )}

          {/* Row 4: Delegate Filter Buttons for Admin */}
          {currentUser?.isAdmin && uniqueDelegatesForFilter.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 pt-1.5 border-t border-slate-200/80 dark:border-slate-800">
              <span className="text-[11px] sm:text-xs font-black text-slate-600 dark:text-slate-300 ml-1 whitespace-nowrap">
                تصفية حسب المندوب:
              </span>
              <button
                type="button"
                onClick={() => setSavedEntriesFilterDelegate('الكل')}
                className={`min-h-[30px] sm:min-h-[34px] px-2.5 sm:px-3 py-1 rounded-lg text-[11px] sm:text-xs font-black transition-colors whitespace-nowrap cursor-pointer ${
                  savedEntriesFilterDelegate === 'الكل'
                    ? 'bg-slate-800 dark:bg-emerald-600 text-white shadow-xs'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                }`}
              >
                الكل
              </button>
              {uniqueDelegatesForFilter.map((delegate) => (
                <button
                  type="button"
                  key={`filter_${delegate}`}
                  onClick={() => setSavedEntriesFilterDelegate(delegate)}
                  className={`min-h-[30px] sm:min-h-[34px] px-2.5 sm:px-3 py-1 rounded-lg text-[11px] sm:text-xs font-black transition-colors whitespace-nowrap cursor-pointer ${
                    savedEntriesFilterDelegate === delegate
                      ? 'bg-emerald-600 text-white shadow-xs'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                  }`}
                >
                  {delegate}
                </button>
              ))}
            </div>
          )}
        </div>

        {safeSavedEntries.length === 0 ? (
          <div className="p-4 bg-slate-100 dark:bg-slate-800/70 border border-slate-300 dark:border-slate-700 rounded-xl text-center text-xs text-slate-600 dark:text-slate-300 font-bold">
            لا توجد مبيعات محفوظة اليوم
          </div>
        ) : Object.keys(groupedEntries).length === 0 ? (
          <div className={`p-6 border rounded-xl text-center space-y-2 ${
            isDarkMode ? 'bg-slate-800/60 border-slate-700 text-slate-300' : 'bg-slate-50 border-slate-300 text-slate-600'
          }`}>
            <div className="text-2xl">📦</div>
            <div className="text-xs font-black">
              {isProductFilterActive
                ? `لا توجد فواتير تحتوي على ${activeProductFilterLabel} ${customerSearchTerm ? `مع اسم الزبون "${customerSearchTerm}"` : ''}`
                : 'لا توجد فواتير مطابقة لمعايير البحث الحالية'}
            </div>
            {(isProductFilterActive || customerSearchTerm) && (
              <button
                type="button"
                onClick={() => {
                  setSelectedProductFilter('الكل');
                  setProductSearchTerm('');
                  setCustomerSearchTerm('');
                }}
                className="px-3 py-1 bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg text-xs font-bold transition-all cursor-pointer shadow-xs inline-block"
              >
                إلغاء التصفية وعرض جميع الفواتير
              </button>
            )}
          </div>
        ) : (
          <div className="space-y-3 lg:space-y-2">
            {Object.entries(groupedEntries)
              .sort(([, entriesA], [, entriesB]) => {
                const timeA = entriesA[0]?.timestamp || (entriesA[0]?.dateString ? new Date(entriesA[0].dateString).getTime() : 0);
                const timeB = entriesB[0]?.timestamp || (entriesB[0]?.dateString ? new Date(entriesB[0].dateString).getTime() : 0);
                if (timeA !== timeB) return timeA - timeB; // Sort by entry time (oldest first)
                return (entriesA[0]?.id || '').localeCompare(entriesB[0]?.id || '');
              })
              .map(([customerName, entries]) => {
                let customerDisplayName = currentUser?.isAdmin && selectedDelegate === 'الكل'
                  ? (customerName.split(' | الزبون: ').pop() || customerName)
                  : customerName;
                
                customerDisplayName = customerDisplayName.replace(/__(wholesale|retail)/g, '').trim();
                
                // Remove phone number from display name if present
                const phoneRegex = /(?:\+964|0)?7[3-9]\d[\s-]?\d{3}[\s-]?\d{4}/;
                customerDisplayName = customerDisplayName.replace(phoneRegex, '').replace(/^[\s-–—:]+|[\s-–—:]+$/g, '').trim();

                const getEntryCartons = (entry: SalesEntry) => {
                  if (entry.isGift) return 0;
                  const prod = productsList.find(p => p.productName === entry.productName);
                  const cq = Number(prod?.cartonQuantity) || 1;
                  if (entry.entryUnit === 'carton') {
                    return Number(entry.enteredQuantity) || 0;
                  }
                  if (cq > 1 && entry.quantity >= cq) {
                    return Math.floor(entry.quantity / cq);
                  }
                  return 0;
                };

                const formatPriceValue = (val: number): string => {
                  if (val === null || val === undefined || isNaN(val)) return '0';
                  const num = Number(val);
                  if (num === 0) return '0';
                  if (Number.isInteger(num)) {
                    return num.toLocaleString('en-US');
                  }
                  return num.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 2 });
                };

                const totalInvoiceCartons = entries.reduce((sum, e) => sum + getEntryCartons(e), 0);
                const totalInvoicePieces = entries.reduce((sum, e) => sum + (Number(e.quantity) || 0), 0);
                const totalInvoiceWeight = entries.reduce((sum, e) => sum + (Number(e.totalWeightKg) || 0), 0);
                const totalInvoiceAmount = entries.reduce((sum, e) => {
                  if (e.isGift) return sum;
                  const normalizedName = (e.productName || '').trim();
                  const prod = productsList.find(p => (p.productName || '').trim() === normalizedName)
                    || productsList.find(p => (p.productName || '').trim().toLowerCase() === normalizedName.toLowerCase())
                    || (e.customerCode ? productsList.find(p => Boolean(p.productCode && e.customerCode && p.productCode.trim() === e.customerCode.trim())) : undefined);
                  const fallbackMode: 'retail' | 'wholesale' = (
                    entries[0]?.priceMode === 'wholesale' ||
                    (entries[0]?.priceMode as unknown as string) === 'جملة' ||
                    entries[0]?.customerType === 'جملة'
                  ) ? 'wholesale' : 'retail';
                  const price = getEffectiveEntryUnitPrice(e, prod, fallbackMode);
                  return sum + (price * e.quantity);
                }, 0);

                const invoiceDelegateName = (entries[0]?.delegateName || activeDelegateName || '').trim();
                const isAdminUser = Boolean(currentUser?.isAdmin || currentUser?.role === 'admin');
                const isInvoiceSalesCompleted = Boolean(
                  ((invoiceDelegateName && completedDelegates[invoiceDelegateName]) ||
                  isCompleted ||
                  isPastClosing) && !isAdminUser
                );
                // عمود إجراءات يختفي بعدما يضغط المندوب زر لقد أكملت مبيعات اليوم أو ينتهي توقيت ووقت المبيعات
                const showActionsColumn = !isInvoiceSalesCompleted;

                const invoiceDateTimeStr = entries[0]?.timestamp
                  ? `${new Date(entries[0].timestamp).toISOString().split('T')[0]} ${new Date(entries[0].timestamp).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true })}`
                  : entries[0]?.dateString
                  ? `${entries[0].dateString} 0:00`
                  : '1900-01-00 0:00';

                const invoicePhone = getCustomerPhoneForInvoice(entries, customerName);
                const currentInvoiceKey = getInvoiceKey(entries[0]);
                const isInvoiceProcessingWhatsApp = isSharingWhatsApp === currentInvoiceKey;

                const isWholesaleInvoice = Boolean(
                  entries[0]?.priceMode === 'wholesale' ||
                  (entries[0]?.priceMode as unknown as string) === 'جملة' ||
                  entries[0]?.customerType === 'جملة'
                );
                const matchingDiscountTiers = !isWholesaleInvoice
                  ? retailDiscountTiers.filter(
                      (t) =>
                        t.discountPercents.length > 0 &&
                        totalInvoiceAmount >= t.minAmount &&
                        (t.maxAmount === null || totalInvoiceAmount <= t.maxAmount)
                    )
                  : [];
                const applicableDiscountPercents = Array.from(
                  new Set<number>(matchingDiscountTiers.flatMap((t) => t.discountPercents))
                ).sort((a, b) => a - b);
                const applicableRangeHint = matchingDiscountTiers
                  .map((t) => formatTierRangeLabel(t.minAmount, t.maxAmount))
                  .join(' | ');
                const isEligibleForRetailDiscountPreview =
                  applicableDiscountPercents.length > 0 && isDiscountButtonTimeAllowed;
                const rawPreviewPct = Number(previewDiscountByInvoice[customerName] || 0);
                const activePreviewDiscountPct =
                  isEligibleForRetailDiscountPreview && applicableDiscountPercents.includes(rawPreviewPct)
                    ? rawPreviewPct
                    : 0;
                const previewMultiplier = activePreviewDiscountPct > 0 ? 1 - activePreviewDiscountPct / 100 : 1;
                const displayedInvoiceTotal =
                  activePreviewDiscountPct > 0
                    ? Math.max(0, Math.round(totalInvoiceAmount * previewMultiplier))
                    : totalInvoiceAmount;

                return (
                  <div
                    key={customerName}
                    className={`invoice-card border-2 rounded-2xl shadow-md overflow-hidden transition-all ${
                      isDarkMode ? 'bg-slate-900 border-slate-700' : 'bg-white border-slate-300'
                    }`}
                  >
                    {/* Compact Header Bar */}
                    <div
                      className={`px-3 py-2 sm:px-3.5 sm:py-2.5 border-b space-y-2 transition-colors ${
                        isDarkMode ? 'bg-slate-800/80 border-slate-700' : 'bg-slate-50/60 border-slate-200'
                      }`}
                    >
                      {/* Row 1: Customer Name + Inline Count & Compact Total */}
                      <div className="flex items-center justify-between gap-2 min-w-0">
                        <div className="flex items-center gap-1.5 min-w-0 flex-1">
                          <h3
                            onClick={() => {
                              if (!isStrictAdmin) return;
                              const allInvoiceEntries = fullGroupedInvoices[customerName] || entries;
                              setTransferTargetDelegate('');
                              setTransferCustomerSearch('');
                              setTransferTargetRouteId('');
                              setTransferShowAllRoutes(false);
                              setIsTransferringCustomer(false);
                              setCustomerTransferModal({
                                isOpen: true,
                                entryIds: allInvoiceEntries.map((e) => e.id),
                                entries: allInvoiceEntries,
                                currentCustomerName: allInvoiceEntries[0]?.customerName || customerDisplayName,
                                currentCustomerDisplayName: customerDisplayName,
                                currentCustomerCode: allInvoiceEntries[0]?.customerCode || '',
                                currentCustomerAddress: allInvoiceEntries[0]?.customerAddress || '',
                                currentDelegate: allInvoiceEntries[0]?.delegateName || 'غير محدد',
                                currentPriceMode:
                                  allInvoiceEntries[0]?.priceMode === 'wholesale' ||
                                  (allInvoiceEntries[0]?.priceMode as unknown as string) === 'جملة' ||
                                  allInvoiceEntries[0]?.customerType === 'جملة'
                                    ? 'wholesale'
                                    : 'retail',
                              });
                            }}
                            title={
                              isStrictAdmin
                                ? 'اضغط لتحويل البضاعة والفاتورة إلى زبون ومندوب آخر (خاص بالأدمن فقط)'
                                : undefined
                            }
                            className={`font-black text-[13.5px] sm:text-base text-[#1f4e78] dark:text-blue-300 tracking-tight truncate ${
                              isStrictAdmin
                                ? 'cursor-pointer hover:bg-amber-100/80 dark:hover:bg-amber-900/40 rounded-md px-1 -mr-1 transition-colors'
                                : ''
                            }`}
                          >
                            {customerDisplayName}
                          </h3>
                          <span className="text-[10.5px] font-bold text-slate-400 dark:text-slate-500 shrink-0 hidden xs:inline" aria-hidden="true">·</span>
                          {isProductFilterActive ? (
                            <span className="text-[10.5px] font-black text-emerald-700 dark:text-emerald-300 whitespace-nowrap shrink-0">
                              {activeProductFilterLabel}
                            </span>
                          ) : (
                            <span className="text-[10.5px] font-bold text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap shrink-0">
                              {entries.length} مواد
                            </span>
                          )}
                        </div>

                        {/* Compact Inline Invoice Total */}
                        <div className="flex items-baseline gap-1.5 shrink-0 whitespace-nowrap">
                          {activePreviewDiscountPct > 0 && (
                            <span className="font-mono tabular-nums text-[10px] sm:text-[11px] font-bold text-slate-400 line-through">
                              {formatPriceValue(totalInvoiceAmount)}
                            </span>
                          )}
                          <span
                            className={`font-mono tabular-nums text-[13px] sm:text-[15px] font-black ${
                              activePreviewDiscountPct > 0
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : isDarkMode
                                ? 'text-amber-300'
                                : 'text-slate-900'
                            }`}
                          >
                            {formatPriceValue(displayedInvoiceTotal)}
                            <span className="text-[9.5px] sm:text-[10.5px] font-bold text-slate-500 dark:text-slate-400 mr-0.5">
                              د.ع
                            </span>
                          </span>
                        </div>
                      </div>

                      {/* Row 2: Single Unified Compact Action Strip + Retail Discount Selector */}
                      <div
                        className={`flex ${
                          activePreviewDiscountPct > 0 ? 'flex-col sm:flex-row sm:items-center' : 'flex-row items-center'
                        } justify-between gap-1.5 pt-1.5 border-t border-slate-200/70 dark:border-slate-700/60`}
                      >
                        {/* Action Buttons */}
                        <div
                          className={`flex items-center ${
                            activePreviewDiscountPct > 0 ? 'justify-between sm:justify-start' : 'justify-start'
                          } gap-1 sm:gap-1.5 min-w-0`}
                        >
                          {invoicePhone && (
                            <a
                              href={`tel:${invoicePhone}`}
                              onClick={(e) => e.stopPropagation()}
                              className={`inline-flex items-center justify-center w-8 h-8 rounded-lg border transition-colors cursor-pointer shrink-0 active:scale-95 ${
                                isDarkMode
                                  ? 'bg-slate-900/70 border-slate-700 text-emerald-400 hover:bg-emerald-950/60'
                                  : 'bg-white border-slate-200 text-emerald-700 hover:bg-emerald-50 hover:border-emerald-300'
                              }`}
                              title={`اتصال بالزبون: ${invoicePhone}`}
                              dir="ltr"
                            >
                              <Phone className="w-3.5 h-3.5" />
                            </a>
                          )}

                          <button
                            type="button"
                            disabled={isInvoiceProcessingWhatsApp}
                            onClick={(e) => {
                              e.stopPropagation();
                              handleWhatsAppInvoice(customerName, entries, invoicePhone);
                            }}
                            className={`h-8 px-2 sm:px-2.5 rounded-lg border text-[11px] font-bold transition-colors cursor-pointer flex items-center justify-center gap-1 whitespace-nowrap shrink-0 active:scale-95 ${
                              isInvoiceProcessingWhatsApp
                                ? 'bg-slate-100 text-slate-400 border-slate-200 cursor-not-allowed'
                                : isDarkMode
                                  ? 'bg-slate-900/70 border-slate-700 text-emerald-400 hover:bg-emerald-950/60'
                                  : 'bg-white border-slate-200 text-emerald-700 hover:bg-emerald-50 hover:border-emerald-300'
                            }`}
                            title={isInvoiceProcessingWhatsApp ? 'جاري تجهيز الفاتورة...' : invoicePhone ? `مشاركة صورة الفاتورة إلى واتساب الزبون (${invoicePhone})` : 'مشاركة صورة الفاتورة عبر واتساب'}
                          >
                            {isInvoiceProcessingWhatsApp ? (
                              <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <MessageCircle className="w-3.5 h-3.5" />
                            )}
                            <span className="hidden sm:inline">{isInvoiceProcessingWhatsApp ? 'جاري...' : 'واتساب'}</span>
                          </button>

                          {!isInvoiceSalesCompleted && (
                            <button
                              type="button"
                              onClick={() => {
                                setPrefilledEntryData({
                                  customerName: entries[0].customerName,
                                  customerCode: entries[0].customerCode || '',
                                  customerAddress: entries[0].customerAddress || '',
                                  customerInvoiceType: entries[0].priceMode === 'wholesale' ? 'جملة' : 'مفرد',
                                  lastInvoiceToday: { priceMode: entries[0].priceMode },
                                  isEditing: true,
                                });
                                setShowQuickAdd(true);
                                setActiveTab('products');
                              }}
                              className={`h-8 px-2 sm:px-2.5 rounded-lg border text-[11px] font-black transition-colors cursor-pointer flex items-center justify-center gap-1 whitespace-nowrap shrink-0 active:scale-95 ${
                                isDarkMode
                                  ? 'bg-emerald-950/50 border-emerald-700/70 text-emerald-300 hover:bg-emerald-900/60'
                                  : 'bg-emerald-50 border-emerald-200 text-emerald-800 hover:bg-emerald-100'
                              }`}
                              title="تعديل الفاتورة / إضافة مواد"
                            >
                              <Plus className="w-3.5 h-3.5 shrink-0" />
                              <span className="hidden sm:inline">إضافة مواد</span>
                              <span className="sm:hidden">مواد</span>
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() => handlePrintInvoice(customerName, entries)}
                            className={`w-8 h-8 rounded-lg border transition-colors cursor-pointer flex items-center justify-center shrink-0 active:scale-95 ${
                              isDarkMode
                                ? 'bg-slate-900/70 border-slate-700 text-blue-400 hover:bg-blue-950/60'
                                : 'bg-white border-slate-200 text-blue-700 hover:bg-blue-50 hover:border-blue-300'
                            }`}
                            title="طباعة الفاتورة"
                          >
                            <Printer className="w-3.5 h-3.5" />
                          </button>

                          {!isInvoiceSalesCompleted && (
                            <button
                              type="button"
                              onClick={() => {
                                const allEntriesToDelete = fullGroupedInvoices[customerName] || entries;
                                setDeleteConfirmation({
                                  isOpen: true,
                                  title: 'حذف الفاتورة بالكامل',
                                  message: 'هل تريد حذف هذه الفاتورة ؟',
                                  subMessage: `سيتم حذف جميع إدخالات فاتورة الزبون (${customerName}) نهائياً (${allEntriesToDelete.length} سجل).`,
                                  confirmButtonText: 'نعم، حذف الفاتورة',
                                  onConfirm: () => {
                                    allEntriesToDelete.forEach((e) => deleteSalesEntry(e.id, { suppressToast: true }));
                                    addToast?.({
                                      title: 'تم حذف الفاتورة بالكامل 🗑️⚠️',
                                      message: `تم حذف فاتورة الزبون (${customerDisplayName}) بجميع أصنافها (${allEntriesToDelete.length} صنف)`,
                                      type: 'info',
                                      delegateName: allEntriesToDelete[0]?.delegateName || '',
                                    });
                                    setDeleteConfirmation(null);
                                  },
                                });
                              }}
                              className={`w-8 h-8 rounded-lg border transition-colors cursor-pointer flex items-center justify-center shrink-0 active:scale-95 ${
                                isDarkMode
                                  ? 'bg-slate-900/70 border-slate-700 text-rose-400 hover:bg-rose-950/60'
                                  : 'bg-white border-slate-200 text-rose-600 hover:bg-rose-50 hover:border-rose-300'
                              }`}
                              title="مسح / حذف الفاتورة بالكامل"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>

                        {/* Retail Discount Preview Selector (Balanced full-width row on mobile when active, flush end on desktop) */}
                        {isEligibleForRetailDiscountPreview && (
                          <div
                            className={`flex items-center gap-1.5 shrink-0 print:hidden ${
                              activePreviewDiscountPct > 0 ? 'w-full sm:w-auto' : 'w-auto'
                            }`}
                          >
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                if (discountPickerModalData?.invoiceKey === customerName) {
                                  setDiscountPickerModalData(null);
                                  return;
                                }
                                const rect = e.currentTarget.getBoundingClientRect();
                                const menuWidth = Math.min(248, Math.max(200, window.innerWidth - 16));
                                const clampedLeft = Math.min(
                                  Math.max(8, rect.left),
                                  window.innerWidth - menuWidth - 8
                                );
                                const estimatedHeight = Math.min(
                                  window.innerHeight * 0.6,
                                  48 + applicableDiscountPercents.length * 50 + (activePreviewDiscountPct > 0 ? 40 : 0)
                                );
                                const openAbove = rect.bottom + 6 + estimatedHeight > window.innerHeight - 10 && rect.top > estimatedHeight + 12;
                                const top = openAbove
                                  ? Math.max(8, rect.top - estimatedHeight - 6)
                                  : rect.bottom + 6;
                                setDiscountPickerModalData({
                                  invoiceKey: customerName,
                                  totalInvoiceAmount,
                                  percents: applicableDiscountPercents,
                                  activePct: activePreviewDiscountPct,
                                  top,
                                  left: clampedLeft,
                                  width: menuWidth,
                                });
                              }}
                              className={`inline-flex items-center justify-center gap-1.5 h-8 px-2.5 rounded-lg border text-[11px] font-black transition-colors cursor-pointer discount-btn-float-pulse ${
                                activePreviewDiscountPct > 0
                                  ? 'flex-1 sm:flex-none bg-gradient-to-l from-red-500 to-rose-400 hover:from-red-600 hover:to-rose-500 text-white border-rose-200'
                                  : 'bg-gradient-to-l from-red-400 to-rose-400 hover:from-red-500 hover:to-rose-500 text-white border-rose-200'
                              }`}
                              title="اختيار نسبة خصم للفاتورة"
                              aria-label="فتح قائمة نسب الخصم"
                              aria-expanded={discountPickerModalData?.invoiceKey === customerName}
                            >
                              <Percent className="w-3.5 h-3.5 shrink-0" />
                              <span className="tabular-nums whitespace-nowrap">
                                {activePreviewDiscountPct > 0 ? `خصم ${activePreviewDiscountPct}%` : 'خصم'}
                              </span>
                              <ChevronDown
                                className={`w-3.5 h-3.5 shrink-0 opacity-90 transition-transform duration-150 ${
                                  discountPickerModalData?.invoiceKey === customerName ? 'rotate-180' : ''
                                }`}
                              />
                            </button>
                            {activePreviewDiscountPct > 0 && (
                              <>
                                <a
                                  href={`https://wa.me/?text=${encodeURIComponent(
                                    `طلب خصم فاتورة\nاسم المندوب: ${entries[0]?.delegateName || currentUser?.name || 'غير محدد'}\nاسم الزبون: ${customerDisplayName}\nكود الزبون: ${entries[0]?.customerCode || 'بدون كود'}\nمبلغ الفاتورة: ${formatPriceValue(totalInvoiceAmount)} د.ع\nنسبة الخصم: ${activePreviewDiscountPct}%\nالمبلغ بعد الخصم: ${formatPriceValue(displayedInvoiceTotal)} د.ع`
                                  )}`}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  onClick={(e) => e.stopPropagation()}
                                  className="flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 h-8 px-2.5 rounded-lg bg-[#25D366] hover:bg-[#1fb858] text-white text-[11px] font-black transition-colors whitespace-nowrap shrink-0 active:scale-95"
                                  title="ارسال لرأفت عبر واتساب"
                                  aria-label="ارسال لرأفت عبر واتساب"
                                >
                                  <MessageCircle className="w-3.5 h-3.5 shrink-0" />
                                  <span>ارسال لرأفت</span>
                                </a>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setPreviewDiscountByInvoice((prev) => {
                                      const next = { ...prev };
                                      delete next[customerName];
                                      return next;
                                    })
                                  }
                                  className={`w-8 h-8 rounded-lg border transition-colors cursor-pointer flex items-center justify-center shrink-0 active:scale-95 ${
                                    isDarkMode
                                      ? 'bg-slate-900 border-slate-700 text-slate-300 hover:bg-slate-700'
                                      : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-100'
                                  }`}
                                  title="إرجاع الأسعار إلى الطبيعي"
                                  aria-label="إرجاع للطبيعي"
                                >
                                  <RotateCcw className="w-3.5 h-3.5" />
                                </button>
                              </>
                            )}
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Flat Compact Metadata Strip (No nested boxes) */}
                    <div
                      className={`grid grid-cols-2 sm:grid-cols-4 border-b text-[10.5px] sm:text-[11px] ${
                        isDarkMode
                          ? 'bg-slate-900/60 border-slate-700/80 divide-slate-800'
                          : 'bg-slate-50/40 border-slate-200 divide-slate-200/70'
                      }`}
                    >
                      <div className={`flex items-center justify-between sm:justify-center gap-1 px-2.5 py-1 sm:py-1.5 border-l ${isDarkMode ? 'border-slate-800' : 'border-slate-200/70'}`}>
                        <span className="font-bold text-slate-400 dark:text-slate-500 whitespace-nowrap">الكود</span>
                        <span className="font-mono tabular-nums font-bold text-slate-800 dark:text-slate-100 truncate">
                          {entries[0]?.customerCode || '---'}
                        </span>
                      </div>

                      <div className={`flex items-center justify-between sm:justify-center gap-1 px-2.5 py-1 sm:py-1.5 sm:border-l ${isDarkMode ? 'border-slate-800' : 'border-slate-200/70'}`}>
                        <span className="font-bold text-slate-400 dark:text-slate-500 whitespace-nowrap">النوع</span>
                        <span className="font-bold text-slate-800 dark:text-slate-100 whitespace-nowrap">
                          {entries[0]?.priceMode === 'wholesale' ? 'جملة' : 'مفرد'}
                        </span>
                      </div>

                      <div className={`flex items-center justify-between sm:justify-center gap-1 px-2.5 py-1 sm:py-1.5 border-t sm:border-t-0 border-l ${isDarkMode ? 'border-slate-800' : 'border-slate-200/70'}`}>
                        <span className="font-bold text-slate-400 dark:text-slate-500 whitespace-nowrap hidden sm:inline">التوقيت</span>
                        <span className="font-mono tabular-nums font-bold text-slate-600 dark:text-slate-300 text-[9.5px] sm:text-[10.5px] truncate" dir="ltr">
                          {invoiceDateTimeStr}
                        </span>
                      </div>

                      <div
                        className={`flex items-center justify-between sm:justify-center gap-1 px-2.5 py-1 sm:py-1.5 border-t sm:border-t-0 transition-colors ${
                          isDarkMode ? 'border-slate-800' : 'border-slate-200/70'
                        } ${currentUser?.isAdmin ? 'cursor-pointer hover:bg-amber-50 dark:hover:bg-amber-900/30' : ''}`}
                        title={currentUser?.isAdmin ? 'اضغط لتغيير المندوب لهذه الفاتورة' : undefined}
                        onClick={() => {
                          if (currentUser?.isAdmin) {
                            const allInvoiceEntries = fullGroupedInvoices[customerName] || entries;
                            setTransferModal({
                              isOpen: true,
                              invoiceId: entries[0]?.invoiceId || '',
                              currentDelegate: entries[0]?.delegateName || 'غير محدد',
                              entryIds: allInvoiceEntries.map((e) => e.id),
                            });
                          }
                        }}
                      >
                        <span className="font-bold text-slate-400 dark:text-slate-500 whitespace-nowrap">المندوب</span>
                        <span className="font-bold text-slate-800 dark:text-slate-100 truncate">
                          {entries[0]?.delegateName || 'غير محدد'}
                        </span>
                      </div>
                    </div>

                    {/* Active Product Filter Info Banner inside the invoice card */}
                    {isProductFilterActive && (
                      <div className="px-3 py-1 bg-emerald-50/90 dark:bg-emerald-950/50 border-b border-emerald-200 dark:border-emerald-800 flex items-center justify-between text-[11px] font-bold text-emerald-900 dark:text-emerald-200">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <Package className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                          <span className="truncate">
                            يتم عرض: <strong className="font-black underline">{activeProductFilterLabel}</strong> فقط في هذه الفاتورة (تم إخفاء باقي المواد مؤقتاً)
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedProductFilter('الكل');
                            setProductSearchTerm('');
                          }}
                          className="text-[10px] text-emerald-700 dark:text-emerald-300 hover:text-emerald-950 dark:hover:text-white underline cursor-pointer font-bold shrink-0 mr-2"
                        >
                          إلغاء التصفية وعرض جميع المواد
                        </button>
                      </div>
                    )}

                    {/* Slim 1-Line Temporary Retail Discount Preview Strip */}
                    {activePreviewDiscountPct > 0 && (
                      <div className="px-3 py-1.5 sm:py-1 bg-emerald-50/90 dark:bg-emerald-950/50 border-b border-emerald-200 dark:border-emerald-800/80 flex items-center justify-between gap-2 text-[10.5px] font-bold text-emerald-900 dark:text-emerald-200 print:hidden">
                        <span className="flex items-start sm:items-center gap-1.5 min-w-0 leading-snug">
                          <Percent className="w-3 h-3 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5 sm:mt-0" />
                          <span className="whitespace-normal break-words sm:truncate">
                            مبلغ الخصم من الفاتورة ({' '}
                            <span className="font-mono tabular-nums font-black">
                              {formatPriceValue(Math.max(0, totalInvoiceAmount - displayedInvoiceTotal))}
                            </span>{' '}
                            د.ع)
                          </span>
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setPreviewDiscountByInvoice((prev) => {
                              const next = { ...prev };
                              delete next[customerName];
                              return next;
                            })
                          }
                          className="text-[10px] font-black text-emerald-700 dark:text-emerald-300 hover:underline cursor-pointer whitespace-nowrap shrink-0"
                        >
                          إرجاع للطبيعي
                        </button>
                      </div>
                    )}

                    {/* Main Invoice Table matching attached image with touch-friendly tablet layout */}
                    <div className="overflow-x-auto">
                      <table className="w-full text-center border-collapse text-[10.5px] sm:text-xs md:text-[13px]">
                        <thead>
                          <tr className="bg-[#1f4e78] text-white font-black">
                            {/* عمود ت: يستبدل بالإجراءات */}
                            <th
                              className={`py-1.5 sm:py-2 px-0.5 sm:px-1 text-center border border-slate-400/30 ${
                                showActionsColumn ? 'w-[52px] sm:w-[76px]' : 'w-7 sm:w-9'
                              }`}
                            >
                              {showActionsColumn ? (
                                <>
                                  <span className="sm:hidden text-[9px] leading-none whitespace-nowrap">إجراء</span>
                                  <span className="hidden sm:inline whitespace-nowrap">تعديل / حذف</span>
                                </>
                              ) : (
                                'ت'
                              )}
                            </th>
                            <th className="py-2 px-1.5 sm:px-3 text-right border border-slate-400/30">اسم المنتج</th>
                            
                            {/* الصنف: يختفي في عرض الموبايل ويظهر في الشاشات الأكبر */}
                            <th className="hidden sm:table-cell py-2 px-2 text-center border border-slate-400/30">الصنف</th>
                            
                            {/* الكمية في الموبايل: دمج الكمية كارتون (عدد القطع) */}
                            <th className="sm:hidden py-2 px-1 text-center border border-slate-400/30">
                              <div className="flex flex-col items-center leading-tight">
                                <span>الكمية</span>
                                <span className="text-[9px] font-normal opacity-90">كارتون (قطع)</span>
                              </div>
                            </th>

                            {/* الكمية (كارتون) للشاشات الأكبر */}
                            <th className="hidden sm:table-cell py-2 px-2 text-center border border-slate-400/30 whitespace-nowrap">
                              <div className="flex flex-col lg:flex-row items-center justify-center lg:gap-1 leading-tight">
                                <span>الكمية</span>
                                <span className="text-[10px] font-normal opacity-90">(كارتون)</span>
                              </div>
                            </th>

                            {/* الكمية (قطعة) للشاشات الأكبر */}
                            <th className="hidden sm:table-cell py-2 px-2 text-center border border-slate-400/30 whitespace-nowrap">
                              <div className="flex flex-col lg:flex-row items-center justify-center lg:gap-1 leading-tight">
                                <span>الكمية</span>
                                <span className="text-[10px] font-normal opacity-90">(قطعة)</span>
                              </div>
                            </th>

                            {/* الوزن الكلي */}
                            <th className="py-2 px-1 sm:px-2 text-center border border-slate-400/30 whitespace-nowrap">
                              <div className="flex flex-col lg:flex-row items-center justify-center lg:gap-1 leading-tight">
                                <span>الوزن</span>
                                <span className="text-[9px] sm:text-[10px] font-normal opacity-90">(كجم)</span>
                              </div>
                            </th>

                            {/* سعر القطعة */}
                            <th className="py-2 px-1 sm:px-2 text-center border border-slate-400/30 whitespace-nowrap">
                              <div className="flex flex-col lg:flex-row items-center justify-center lg:gap-1 leading-tight">
                                <span className="sm:hidden">السعر</span>
                                <span className="hidden sm:inline">سعر القطعة</span>
                                <span className="text-[9px] sm:text-[10px] font-normal opacity-90">(د.ع)</span>
                              </div>
                            </th>

                            {/* المبلغ */}
                            <th className="py-2 px-1 sm:px-2.5 text-center border border-slate-400/30 whitespace-nowrap">
                              <div className="flex flex-col lg:flex-row items-center justify-center lg:gap-1 leading-tight">
                                <span>المبلغ</span>
                                <span className="text-[9px] sm:text-[10px] font-normal opacity-90">(د.ع)</span>
                              </div>
                            </th>
                          </tr>
                        </thead>
                        <tbody className={`divide-y ${isDarkMode ? 'divide-slate-800' : 'divide-slate-200'}`}>
                          {entries.map((entry, index) => {
                            const isEditing = editingEntryId === entry.id;

                            if (isEditing) {
                              const currentQty = parseArabicNumber(editFormData.quantity) || 0;
                              const currentGrams = parseArabicNumber(editFormData.pieceWeightKg) || 0;
                              const calcTotalWeight = ((currentQty * currentGrams) / 1000).toFixed(0);

                              return (
                                <tr key={`edit_${entry.id || 'item'}_${index}`} className="bg-amber-50 dark:bg-amber-950/40">
                                  <td colSpan={8} className="p-3 sm:p-4 border-2 border-amber-500 text-slate-900 dark:text-slate-100 text-xs sm:text-sm text-right">
                                    <div className="font-extrabold text-amber-800 dark:text-amber-300 text-xs sm:text-sm flex items-center justify-between mb-3">
                                      <div className="flex items-center gap-2">
                                        <Pencil className="w-4 h-4 text-amber-600" />
                                        <span>تعديل المبيعات المحفوظة</span>
                                      </div>
                                      <button
                                        type="button"
                                        onClick={handleCancelEdit}
                                        className="w-9 h-9 flex items-center justify-center rounded-lg bg-amber-200/70 dark:bg-amber-900/60 hover:bg-amber-300 dark:hover:bg-amber-800 text-slate-800 dark:text-amber-200 cursor-pointer"
                                        title="إغلاق التعديل"
                                      >
                                        <X className="w-4 h-4" />
                                      </button>
                                    </div>

                                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3 mb-3">
                                      <div>
                                        <label className="block text-xs font-extrabold text-slate-700 dark:text-slate-300 mb-1">اسم المنتج</label>
                                        <input
                                          type="text"
                                          value={editFormData.productName}
                                          readOnly
                                          className="w-full min-h-[42px] px-3 py-2 border border-slate-300 dark:border-slate-600 rounded-xl text-xs sm:text-sm font-bold text-slate-500 bg-slate-100 dark:bg-slate-800"
                                        />
                                      </div>

                                      <div>
                                        <label className="block text-xs font-extrabold text-slate-700 dark:text-slate-300 mb-1">الصنف</label>
                                        <input
                                          type="text"
                                          value={editFormData.categoryName}
                                          readOnly
                                          className="w-full min-h-[42px] px-3 py-2 border border-slate-300 dark:border-slate-600 rounded-xl text-xs sm:text-sm font-bold text-slate-500 bg-slate-100 dark:bg-slate-800"
                                        />
                                      </div>

                                      <div>
                                        <label className="block text-xs font-extrabold text-slate-700 dark:text-slate-300 mb-1">عدد القطع (رقم الإدخال)</label>
                                        <input
                                          type="text"
                                          inputMode="numeric"
                                          value={editFormData.quantity}
                                          onChange={(e) =>
                                            setEditFormData({ ...editFormData, quantity: parseArabicDigits(e.target.value) })
                                          }
                                          onKeyDown={handleKeyDown}
                                          className="w-full min-h-[42px] px-3 py-2 border-2 border-amber-400 dark:border-amber-600 rounded-xl text-sm font-black text-slate-900 dark:text-white bg-white dark:bg-slate-900 focus:outline-none focus:ring-2 focus:ring-amber-500 tabular-nums"
                                        />
                                      </div>

                                      <div>
                                        <label className="block text-xs font-extrabold text-slate-700 dark:text-slate-300 mb-1">وزن القطعة (غرام)</label>
                                        <input
                                          type="text"
                                          value={editFormData.pieceWeightKg}
                                          readOnly
                                          className="w-full min-h-[42px] px-3 py-2 border border-slate-300 dark:border-slate-600 rounded-xl text-xs sm:text-sm font-bold text-slate-500 bg-slate-100 dark:bg-slate-800 tabular-nums"
                                        />
                                      </div>
                                    </div>

                                    <div className="flex flex-col sm:flex-row items-center justify-between gap-2.5 pt-2.5 border-t border-amber-300/50">
                                      <div className="text-xs sm:text-sm font-black text-amber-900 dark:text-amber-300 tabular-nums">
                                        الوزن الإجمالي المعدل: {calcTotalWeight} كجم
                                      </div>

                                      <div className="flex items-center gap-2.5 w-full sm:w-auto justify-end">
                                        <button
                                          type="button"
                                          onClick={() => handleSaveEdit(entry.id)}
                                          className="flex-1 sm:flex-initial min-h-[42px] px-5 py-2 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl font-black text-xs sm:text-sm flex items-center justify-center gap-1.5 shadow cursor-pointer save-btn active:scale-[0.98]"
                                        >
                                          <Check className="w-4 h-4" />
                                          <span>حفظ التعديل</span>
                                        </button>

                                        <button
                                          type="button"
                                          onClick={handleCancelEdit}
                                          className="flex-1 sm:flex-initial min-h-[42px] px-4 py-2 bg-slate-200 dark:bg-slate-700 hover:bg-slate-300 text-slate-800 dark:text-slate-200 rounded-xl font-bold text-xs sm:text-sm cursor-pointer active:scale-[0.98]"
                                        >
                                          إلغاء
                                        </button>
                                      </div>
                                    </div>
                                  </td>
                                </tr>
                              );
                            }

                            const isGift = Boolean(entry.isGift);
                            const normalizedEntryName = (entry.productName || '').trim();
                            const prod = productsList.find((p) => (p.productName || '').trim() === normalizedEntryName)
                              || productsList.find((p) => (p.productName || '').trim().toLowerCase() === normalizedEntryName.toLowerCase())
                              || (entry.customerCode ? productsList.find((p) => Boolean(p.productCode && entry.customerCode && p.productCode.trim() === entry.customerCode.trim())) : undefined);

                            const fallbackMode: 'retail' | 'wholesale' = (
                              entries[0]?.priceMode === 'wholesale' ||
                              (entries[0]?.priceMode as unknown as string) === 'جملة' ||
                              entries[0]?.customerType === 'جملة'
                            ) ? 'wholesale' : 'retail';
                            const priceInfo = getEffectiveEntryPriceInfo(entry, prod, fallbackMode);
                            const baseRowUnitPrice = isGift ? 0 : priceInfo.effectiveUnitPrice;
                            const baseRowAmount = isGift ? 0 : baseRowUnitPrice * entry.quantity;
                            const unitPrice =
                              isGift || activePreviewDiscountPct <= 0
                                ? baseRowUnitPrice
                                : calculateDiscountedPiecePrice(baseRowUnitPrice, activePreviewDiscountPct);
                            const itemAmount =
                              isGift || activePreviewDiscountPct <= 0
                                ? baseRowAmount
                                : Math.max(0, Math.round(baseRowAmount * previewMultiplier));
                            const itemCartons = getEntryCartons(entry);

                            return (
                              <tr
                                key={`saved_${entry.id || 'item'}_${index}`}
                                className={`transition-colors border-b ${
                                  isDarkMode ? 'border-slate-800' : 'border-slate-200'
                                } ${
                                  isGift
                                    ? isDarkMode
                                      ? 'bg-amber-950/20 hover:bg-amber-950/30'
                                      : 'bg-amber-50/60 hover:bg-amber-100/60'
                                    : index % 2 === 0
                                    ? isDarkMode
                                      ? 'bg-slate-900 hover:bg-slate-800/60'
                                      : 'bg-white hover:bg-blue-50/40'
                                    : isDarkMode
                                    ? 'bg-slate-800/40 hover:bg-slate-800/70'
                                    : 'bg-slate-50/70 hover:bg-blue-50/40'
                                }`}
                              >
                                {/* عمود ت المستبدل بالإجراءات: شريط مصغّر مدمج لتوفير المساحة الطولية والعرضية */}
                                <td className="py-1 px-0.5 sm:py-1.5 sm:px-1 text-center border-l border-slate-200 dark:border-slate-800 whitespace-nowrap">
                                  {showActionsColumn ? (
                                    <div
                                      className={`inline-flex items-center rounded-md sm:rounded-lg border overflow-hidden divide-x divide-x-reverse shadow-2xs print:hidden ${
                                        isDarkMode
                                          ? 'border-slate-700 divide-slate-700 bg-slate-900'
                                          : 'border-slate-300 divide-slate-200 bg-white'
                                      }`}
                                    >
                                      {/* زر القلم (تعديل) */}
                                      <button
                                        type="button"
                                        onClick={() => handleStartEdit(entry)}
                                        className={`w-6 h-6 sm:w-8 sm:h-8 transition-colors flex items-center justify-center cursor-pointer active:scale-90 ${
                                          isDarkMode
                                            ? 'text-amber-400 hover:text-amber-200 bg-amber-950/25 hover:bg-amber-900/50'
                                            : 'text-amber-700 hover:text-amber-900 bg-amber-50/70 hover:bg-amber-100'
                                        }`}
                                        title="تعديل هذا الإدخال"
                                        aria-label="تعديل هذا الإدخال"
                                      >
                                        <Pencil className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
                                      </button>

                                      {/* زر الحذف */}
                                      <button
                                        type="button"
                                        onClick={() => {
                                          const isAdminUser = Boolean(currentUser?.isAdmin || currentUser?.role === 'admin');
                                          if (!isAdminUser) {
                                            const remainingEntries = entries.filter((e) => e.id !== entry.id);
                                            const remainingCount = new Set(remainingEntries.map((e) => e.productName)).size;
                                            const remainingTotal = remainingEntries.reduce((sum, e) => {
                                              const p = productsList.find((prodItem) => prodItem.productName === e.productName);
                                              const price = getEffectiveEntryUnitPrice(e, p);
                                              return sum + price * e.quantity;
                                            }, 0);

                                            if (remainingCount < 2 || remainingTotal < 25000) {
                                              setMinInvoiceAlertData({
                                                total: remainingTotal,
                                                count: remainingCount,
                                                customerName: entry.customerName,
                                                context: 'deleteItem',
                                              });
                                              return;
                                            }
                                          }

                                          setDeleteConfirmation({
                                            isOpen: true,
                                            title: 'حذف السجل',
                                            message: 'هل أنت متأكد من حذف هذا السجل؟',
                                            subMessage: `سيتم حذف سجل منتج "${entry.productName || 'المحدد'}" بكمية (${entry.quantity}) نهائياً.`,
                                            confirmButtonText: 'نعم، حذف السجل',
                                            onConfirm: () => {
                                              deleteSalesEntry(entry.id);
                                              setDeleteConfirmation(null);
                                            },
                                          });
                                        }}
                                        className={`w-6 h-6 sm:w-8 sm:h-8 transition-colors flex items-center justify-center cursor-pointer active:scale-90 ${
                                          isDarkMode
                                            ? 'text-red-400 hover:text-red-200 bg-red-950/25 hover:bg-red-900/50'
                                            : 'text-red-600 hover:text-red-800 bg-red-50/70 hover:bg-red-100'
                                        }`}
                                        title="حذف هذا السجل"
                                        aria-label="حذف هذا السجل"
                                      >
                                        <Trash2 className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
                                      </button>
                                    </div>
                                  ) : (
                                    <span className="font-mono text-slate-400 text-[10px] sm:text-xs">{index + 1}</span>
                                  )}
                                  <span className="hidden print:inline font-mono">{index + 1}</span>
                                </td>

                                {/* اسم المنتج (وتحته في الموبايل، وبجانبه في الشاشات الأكبر: كود المنتج) */}
                                <td className="py-2 px-1.5 sm:px-3 text-right font-black text-slate-900 dark:text-white border-l border-slate-200 dark:border-slate-800">
                                  <div className="flex flex-col lg:flex-row lg:items-center lg:gap-2 text-right">
                                    <div className="flex items-center gap-1.5 justify-start">
                                      {isGift ? (
                                        <span className="text-[9px] sm:text-[10px] font-black px-1.5 py-0.5 rounded bg-amber-500 text-white shadow-xs shrink-0">
                                          هدية 🎁
                                        </span>
                                      ) : null}
                                      <span className="font-bold sm:font-black text-slate-900 dark:text-white text-[11px] sm:text-xs md:text-[13px] leading-snug line-clamp-2 lg:line-clamp-1">
                                        {entry.productName}
                                      </span>
                                    </div>

                                    {/* في عرض الموبايل: اسم المنتج وتحته كود المنتج (صنف المنتج) */}
                                    <div className="text-[10px] text-slate-500 dark:text-slate-400 font-mono sm:hidden flex items-center gap-1 mt-0.5 leading-none">
                                      <span className="font-bold text-slate-700 dark:text-slate-300">
                                        {getProductCode(entry.productName)}
                                      </span>
                                      {entry.categoryName ? (
                                        <span className="text-slate-500 dark:text-slate-400">
                                          ({entry.categoryName})
                                        </span>
                                      ) : null}
                                    </div>

                                    {/* في عرض الشاشات الأكبر: كود المنتج */}
                                    {entry.customerCode && (
                                      <span className="text-[10px] sm:text-[11px] text-slate-400 font-mono hidden md:inline shrink-0">
                                        ({getProductCode(entry.productName)})
                                      </span>
                                    )}
                                  </div>
                                </td>

                                {/* الصنف: يختفي في الموبايل */}
                                <td className="hidden sm:table-cell py-2 px-2 text-center text-slate-600 dark:text-slate-300 font-bold border-l border-slate-200 dark:border-slate-800 text-xs">
                                  {entry.categoryName || '—'}
                                </td>

                                {/* الكمية في الموبايل: الكمية كارتون (عدد القطع) */}
                                <td className="sm:hidden py-2 px-1 text-center font-mono tabular-nums border-l border-slate-200 dark:border-slate-800 text-[10px] whitespace-nowrap leading-tight">
                                  <div className="font-bold text-slate-900 dark:text-white">
                                    {itemCartons} كارتون
                                  </div>
                                  <div className="text-[9.5px] text-slate-500 dark:text-slate-400 font-semibold">
                                    ({formatWithCommas(entry.quantity)})
                                  </div>
                                </td>

                                {/* الكمية (كارتون) للشاشات الأكبر */}
                                <td className="hidden sm:table-cell py-2 px-2 text-center font-mono tabular-nums font-bold text-slate-800 dark:text-slate-200 border-l border-slate-200 dark:border-slate-800">
                                  {itemCartons > 0 ? formatWithCommas(itemCartons) : 0}
                                </td>

                                {/* الكمية (قطعة) للشاشات الأكبر */}
                                <td className="hidden sm:table-cell py-2 px-2 text-center font-mono tabular-nums font-black text-slate-900 dark:text-white border-l border-slate-200 dark:border-slate-800">
                                  {formatWithCommas(entry.quantity)}
                                </td>

                                {/* الوزن الكلي (كجم) */}
                                <td className="py-2 px-1 sm:px-2 text-center font-mono tabular-nums font-bold sm:font-black text-emerald-700 dark:text-emerald-400 border-l border-slate-200 dark:border-slate-800 whitespace-nowrap text-[10.5px] sm:text-xs md:text-[13px]">
                                  {formatWithCommas(parseFloat((entry.totalWeightKg || 0).toFixed(0)), true)}
                                </td>

                                {/* سعر القطعة (د.ع) */}
                                <td className="py-2 px-1 sm:px-2 text-center font-mono tabular-nums font-bold text-slate-700 dark:text-slate-300 border-l border-slate-200 dark:border-slate-800 whitespace-nowrap text-[10.5px] sm:text-xs md:text-[13px]">
                                  {isGift ? '0' : (
                                    <div className="flex flex-col lg:flex-row items-center justify-center lg:gap-1 leading-tight">
                                      {activePreviewDiscountPct > 0 && (
                                        <span className="text-[9px] text-slate-400 line-through">
                                          {formatPriceValue(baseRowUnitPrice)}
                                        </span>
                                      )}
                                      <span className={activePreviewDiscountPct > 0 ? 'text-emerald-700 dark:text-emerald-400 font-black' : ''}>
                                        {formatPriceValue(unitPrice)}
                                      </span>
                                      {activePreviewDiscountPct > 0 ? (
                                        <span className="text-[8.5px] sm:text-[10px] font-black text-emerald-700 dark:text-emerald-400">
                                          (-{activePreviewDiscountPct}%)
                                        </span>
                                      ) : priceInfo.discountPercent > 0 ? (
                                        <span className="text-[8.5px] sm:text-[10px] font-black text-emerald-700 dark:text-emerald-400">
                                          (-{priceInfo.discountPercent}%)
                                        </span>
                                      ) : null}
                                    </div>
                                  )}
                                </td>

                                {/* المبلغ (د.ع) */}
                                <td className="py-2 px-1 sm:px-2.5 text-center font-mono tabular-nums font-bold sm:font-black text-indigo-700 dark:text-indigo-400 border-l border-slate-200 dark:border-slate-800 whitespace-nowrap text-[10.5px] sm:text-xs md:text-[13px]">
                                  {isGift ? '0' : (
                                    <div className="flex flex-col items-center leading-tight">
                                      {activePreviewDiscountPct > 0 && (
                                        <span className="text-[9px] text-slate-400 line-through font-bold">
                                          {formatPriceValue(baseRowAmount)}
                                        </span>
                                      )}
                                      <span className={activePreviewDiscountPct > 0 ? 'text-emerald-700 dark:text-emerald-400 font-black' : ''}>
                                        {formatPriceValue(itemAmount)}
                                      </span>
                                    </div>
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>

                        {/* Footer Row matching attached image */}
                        <tfoot>
                          <tr className="bg-[#d9e1f2] dark:bg-slate-800 text-[#1f4e78] dark:text-blue-200 font-black border-t-2 border-slate-400 text-[10.5px] sm:text-xs md:text-[13px]">
                            {/* الإجمالي: يغطي عمودين في الموبايل وثلاثة أعمدة في الشاشات الأكبر */}
                            <td colSpan={2} className="sm:hidden py-2 px-1.5 text-right font-black border-l border-slate-300 dark:border-slate-700">
                              الإجمالي
                            </td>
                            <td colSpan={3} className="hidden sm:table-cell py-2.5 px-2.5 text-right font-black border-l border-slate-300 dark:border-slate-700">
                              الإجمالي
                            </td>

                            {/* إجمالي الكمية في الموبايل: كارتون (قطع) */}
                            <td className="sm:hidden py-2 px-1 text-center font-mono tabular-nums font-black border-l border-slate-300 dark:border-slate-700 text-[9.5px] leading-tight">
                              <div>{formatWithCommas(totalInvoiceCartons)} ك</div>
                              <div className="text-[9px] opacity-80">({formatWithCommas(totalInvoicePieces)})</div>
                            </td>

                            {/* إجمالي الكمية (كارتون) للشاشات الأكبر */}
                            <td className="hidden sm:table-cell py-2.5 px-2 text-center font-mono tabular-nums font-black border-l border-slate-300 dark:border-slate-700">
                              {formatWithCommas(totalInvoiceCartons)}
                            </td>

                            {/* إجمالي الكمية (قطعة) للشاشات الأكبر */}
                            <td className="hidden sm:table-cell py-2.5 px-2 text-center font-mono tabular-nums font-black border-l border-slate-300 dark:border-slate-700">
                              {formatWithCommas(totalInvoicePieces)}
                            </td>

                            {/* إجمالي الوزن الكلي */}
                            <td className="py-2.5 px-1 sm:px-2 text-center font-mono tabular-nums font-black border-l border-slate-300 dark:border-slate-700">
                              {formatWithCommas(parseFloat(totalInvoiceWeight.toFixed(0)), true)} <span className="hidden sm:inline">كجم</span>
                            </td>

                            {/* سعر القطعة */}
                            <td className="py-2.5 px-1 sm:px-2 text-center font-mono font-black border-l border-slate-300 dark:border-slate-700">
                              —
                            </td>

                            {/* إجمالي المبلغ */}
                            <td className="py-2.5 px-1 sm:px-2.5 text-center font-mono tabular-nums font-black text-rose-700 dark:text-rose-300 border-l border-slate-300 dark:border-slate-700">
                              <div className="flex flex-col items-center leading-tight">
                                {activePreviewDiscountPct > 0 && (
                                  <span className="text-[9.5px] text-slate-500 line-through font-bold">
                                    {formatPriceValue(totalInvoiceAmount)}
                                  </span>
                                )}
                                <span className={activePreviewDiscountPct > 0 ? 'text-emerald-700 dark:text-emerald-400' : ''}>
                                  {formatPriceValue(displayedInvoiceTotal)} <span className="hidden sm:inline">د.ع</span>
                                </span>
                              </div>
                            </td>
                          </tr>
                        </tfoot>
                      </table>
                    </div>
                  </div>
                );
              })}
          </div>
        )}
      </div>

      {/* Minimum Invoice Alert Modal */}
      {minInvoiceAlertData && (
        <div 
          className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-[130] p-2.5 sm:p-4 animate-in fade-in duration-200"
          onClick={() => setMinInvoiceAlertData(null)}
        >
          <div 
            onClick={e => e.stopPropagation()}
            className={`w-full max-w-lg max-h-[88vh] overflow-y-auto rounded-2xl p-3.5 sm:p-6 shadow-2xl border text-center space-y-2.5 sm:space-y-4 ${
              isDarkMode ? 'bg-slate-900 border-slate-700 text-white' : 'bg-white border-slate-200 text-slate-900'
            }`}
          >
            <div className="w-10 h-10 sm:w-14 sm:h-14 mx-auto rounded-xl sm:rounded-2xl bg-amber-500/15 text-amber-500 flex items-center justify-center shadow-inner">
              <AlertTriangle className="w-6 h-6 sm:w-8 sm:h-8" />
            </div>

            <div className="space-y-1 sm:space-y-1.5">
              <h3 className="text-sm sm:text-lg font-black text-amber-600 dark:text-amber-400">
                تنبيه: حالة الفاتورة وشروط الحفظ
              </h3>
              {minInvoiceAlertData.customerName && (
                <div className="text-[11px] sm:text-xs font-bold text-slate-500 dark:text-slate-400">
                  الزبون: <span className="font-extrabold text-slate-800 dark:text-slate-200">{minInvoiceAlertData.customerName}</span>
                </div>
              )}
              <p className="text-[11px] sm:text-sm font-bold text-slate-700 dark:text-slate-300 leading-snug sm:leading-relaxed px-1">
                {minInvoiceAlertData.context === 'edit'
                  ? 'لا يمكن حفظ هذا التعديل لأن الفاتورة ستصبح غير مستوفية لشروط الحفظ الإلزامية (أقل من 2 أصناف أو أقل من 25,000 د.ع).'
                  : minInvoiceAlertData.context === 'deleteItem'
                  ? 'لا يمكن حذف هذا الصنف لأن الفاتورة ستصبح غير مستوفية لشروط الحفظ الإلزامية (أقل من 2 أصناف أو أقل من 25,000 د.ع). لحذف كامل الفاتورة يرجى استخدام زر مسح/حذف الفاتورة بالكامل بالأعلى.'
                  : 'لا يمكن حفظ الفاتورة لأنها غير مستوفية لشروط الحفظ الإلزامية. يجب أن تحتوي الفاتورة على 2 أصناف مختلفة على الأقل وبقيمة لا تقل عن 25,000 د.ع.'}
              </p>
            </div>

            {/* شروط الحفظ الإلزامية */}
            <div className={`p-2 sm:p-3 rounded-xl border text-right text-[11px] sm:text-xs space-y-1 sm:space-y-1.5 ${
              isDarkMode ? 'bg-amber-950/20 border-amber-500/30 text-amber-200' : 'bg-amber-50/80 border-amber-200 text-amber-900'
            }`}>
              <div className="font-black text-[11px] sm:text-xs flex items-center gap-1.5 text-amber-600 dark:text-amber-400">
                <Shield className="w-3.5 h-3.5" />
                <span>شروط حفظ الفاتورة الإلزامية:</span>
              </div>
              <ul className="space-y-0.5 sm:space-y-1 font-bold text-[10.5px] sm:text-[11px] pr-2 list-disc list-inside">
                <li>عدد المنتجات: <span className="font-black">2 أصناف مختلفة على الأقل</span> في الفاتورة الواحدة.</li>
                <li>المبلغ الإجمالي: <span className="font-black">25,000 د.ع على الأقل</span>.</li>
              </ul>
            </div>

            {/* حالة الفاتورة الحالية */}
            <div className="bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-xl p-2.5 sm:p-3.5 space-y-1.5 sm:space-y-2.5 text-right text-[11px] sm:text-xs">
              <div className="font-black text-[11px] sm:text-xs text-slate-700 dark:text-slate-300 pb-1 border-b border-slate-200 dark:border-slate-700">
                تقرير التحقق من حالة الفاتورة:
              </div>

              {/* الشرط 1: عدد الأصناف */}
              <div className="flex justify-between items-center gap-2">
                <span className="text-slate-600 dark:text-slate-400 font-bold">عدد الأصناف في الفاتورة:</span>
                <div className="flex items-center gap-1.5">
                  <span className="font-mono font-black text-[11px] sm:text-xs">
                    {minInvoiceAlertData.count} / 2 أصناف
                  </span>
                  {minInvoiceAlertData.count >= 2 ? (
                    <span className="px-1.5 sm:px-2 py-0.5 rounded text-[9.5px] sm:text-[10px] font-black bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 border border-emerald-300">
                      مستوفي ✅
                    </span>
                  ) : (
                    <span className="px-1.5 sm:px-2 py-0.5 rounded text-[9.5px] sm:text-[10px] font-black bg-red-100 text-red-800 dark:bg-red-950/60 dark:text-red-300 border border-red-300">
                      ينقص {2 - minInvoiceAlertData.count} صنف ❌
                    </span>
                  )}
                </div>
              </div>

              {/* الشرط 2: المبلغ الإجمالي */}
              <div className="flex justify-between items-center gap-2">
                <span className="text-slate-600 dark:text-slate-400 font-bold">المبلغ الإجمالي للفاتورة:</span>
                <div className="flex items-center gap-1.5">
                  <span className="font-mono font-black text-[11px] sm:text-xs" dir="ltr">
                    {formatWithCommas(minInvoiceAlertData.total, true)} د.ع
                  </span>
                  {minInvoiceAlertData.total >= 25000 ? (
                    <span className="px-1.5 sm:px-2 py-0.5 rounded text-[9.5px] sm:text-[10px] font-black bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 border border-emerald-300">
                      مستوفي ✅
                    </span>
                  ) : (
                    <span className="px-1.5 sm:px-2 py-0.5 rounded text-[9.5px] sm:text-[10px] font-black bg-red-100 text-red-800 dark:bg-red-950/60 dark:text-red-300 border border-red-300">
                      ينقص {formatWithCommas(25000 - minInvoiceAlertData.total, true)} د.ع ❌
                    </span>
                  )}
                </div>
              </div>
            </div>

            <div className="pt-1 sm:pt-2">
              <button
                type="button"
                onClick={() => setMinInvoiceAlertData(null)}
                className="w-full min-h-[44px] py-2.5 px-4 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl font-black text-xs sm:text-sm shadow-lg transition-all active:scale-95 cursor-pointer"
              >
                حسناً، فهمت ذلك (سأقوم باستيفاء شروط الحفظ)
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Discount Eligibility Alert Modal (After Saving Qualifying Retail Invoice) */}
      {discountEligibleAlertData && (
        <div
          className="fixed inset-0 bg-black/65 backdrop-blur-sm flex items-center justify-center z-[135] p-2.5 sm:p-4 animate-in fade-in duration-200"
          onClick={() => setDiscountEligibleAlertData(null)}
          dir="rtl"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className={`w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-2xl p-4 sm:p-6 shadow-2xl border-2 text-center space-y-3 sm:space-y-4 ${
              isDarkMode
                ? 'bg-slate-900 border-red-500/60 text-white'
                : 'bg-white border-red-300 text-slate-900'
            }`}
          >
            <div className="w-12 h-12 sm:w-14 sm:h-14 mx-auto rounded-2xl bg-red-600 text-white flex items-center justify-center shadow-lg shadow-red-600/30">
              <Percent className="w-6 h-6 sm:w-7 sm:h-7" />
            </div>

            <div className="space-y-1">
              <h3 className="text-base sm:text-lg font-black text-red-600 dark:text-red-400">
                تنبيه: هذا الزبون يستحق خصماً!
              </h3>
              <p className="text-xs sm:text-sm font-bold text-slate-600 dark:text-slate-300 leading-relaxed">
                تم حفظ الفاتورة بنجاح وبلغت أو تجاوزت شرط الخصم المحدد لفواتير المفرد.
              </p>
            </div>

            <div
              className={`rounded-xl border p-3 sm:p-4 text-right text-xs sm:text-sm space-y-2 ${
                isDarkMode
                  ? 'bg-slate-800/80 border-slate-700'
                  : 'bg-red-50/60 border-red-200'
              }`}
            >
              <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-red-200/70 dark:border-slate-700">
                <span className="font-bold text-slate-500 dark:text-slate-400">اسم الزبون:</span>
                <span className="font-black text-slate-900 dark:text-white">
                  {discountEligibleAlertData.customerName}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-slate-500 dark:text-slate-400">كود الزبون:</span>
                <span className="font-mono font-black text-slate-900 dark:text-white">
                  {discountEligibleAlertData.customerCode}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-slate-500 dark:text-slate-400">العنوان:</span>
                <span className="font-bold text-slate-800 dark:text-slate-200 text-left break-words">
                  {discountEligibleAlertData.customerAddress}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-slate-500 dark:text-slate-400">المندوب:</span>
                <span className="font-black text-slate-900 dark:text-white">
                  {discountEligibleAlertData.delegateName}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-slate-500 dark:text-slate-400">عدد الأصناف:</span>
                <span className="font-black tabular-nums text-slate-900 dark:text-white">
                  {discountEligibleAlertData.itemCount} أصناف
                </span>
              </div>
              <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-red-200/70 dark:border-slate-700">
                <span className="font-bold text-slate-500 dark:text-slate-400">مبلغ الفاتورة الكلي:</span>
                <span className="font-black tabular-nums text-emerald-700 dark:text-emerald-400 text-sm sm:text-base">
                  {formatWithCommas(discountEligibleAlertData.invoiceTotal, true)} د.ع
                </span>
              </div>
              {discountEligibleAlertData.rangeHint && (
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-slate-500 dark:text-slate-400">السقف المؤهل:</span>
                  <span className="font-black tabular-nums text-slate-800 dark:text-slate-200">
                    {discountEligibleAlertData.rangeHint} د.ع
                  </span>
                </div>
              )}
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-slate-500 dark:text-slate-400">نسب الخصم المتاحة:</span>
                <span className="font-black tabular-nums text-red-600 dark:text-red-400">
                  {discountEligibleAlertData.discountPercents.map((p) => `${p}%`).join(' ، ')}
                </span>
              </div>
            </div>

            <p className="text-[11px] sm:text-xs font-bold text-slate-600 dark:text-slate-300 leading-snug">
              {isDiscountButtonTimeAllowed ? (
                <>
                  يمكنك الآن الضغط على زر <span className="font-black text-red-600 dark:text-red-400">«خصم»</span> الأحمر في أعلى الفاتورة لاختيار النسبة وإرسال الطلب لرأفت عبر واتساب.
                </>
              ) : (
                <>
                  تم حفظ الفاتورة بعد الساعة 1:00 ظهراً، لذا يختفي زر <span className="font-black text-red-600 dark:text-red-400">«خصم»</span> من أعلى الفواتير للمندوبين ويبقى متاحاً للأدمن ومدخل البيانات فقط.
                </>
              )}
            </p>

            <button
              type="button"
              onClick={() => setDiscountEligibleAlertData(null)}
              className="w-full min-h-[44px] py-2.5 px-4 bg-red-600 hover:bg-red-500 text-white rounded-xl font-black text-xs sm:text-sm shadow-lg transition-all active:scale-95 cursor-pointer"
            >
              حسناً، فهمت
            </button>
          </div>
        </div>
      )}

      {/* Floating Discount Dropdown Menu anchored beneath the 'خصم' button */}
      {discountPickerModalData && isDiscountButtonTimeAllowed && (
        <>
          <div
            className="fixed inset-0 z-[139]"
            onClick={() => setDiscountPickerModalData(null)}
          />
          <div
            dir="rtl"
            style={{
              top: `${discountPickerModalData.top}px`,
              left: `${discountPickerModalData.left}px`,
              width: `${discountPickerModalData.width}px`,
            }}
            onClick={(e) => e.stopPropagation()}
            className={`fixed z-[140] rounded-xl border shadow-2xl overflow-hidden max-h-[60vh] flex flex-col animate-in fade-in zoom-in-95 duration-100 ${
              isDarkMode
                ? 'bg-slate-900 border-slate-700 text-white'
                : 'bg-white border-rose-200 text-slate-900'
            }`}
          >
            {/* Compact Dropdown Header */}
            <div
              className={`px-3 py-2 border-b flex items-center justify-between gap-2 text-[11px] ${
                isDarkMode
                  ? 'bg-slate-950/90 border-slate-800'
                  : 'bg-rose-50/80 border-rose-100'
              }`}
            >
              <span className="font-black text-rose-600 dark:text-rose-400">
                اختر نسبة الخصم
              </span>
              <span className="font-bold tabular-nums text-slate-500 dark:text-slate-400 text-[10.5px]">
                {formatWithCommas(Math.round(discountPickerModalData.totalInvoiceAmount), true)} د.ع
              </span>
            </div>

            {/* Dropdown Items */}
            <div className="overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
              {discountPickerModalData.percents.map((pct) => {
                const isSelected = discountPickerModalData.activePct === pct;
                const afterTotal = Math.max(
                  0,
                  Math.round(discountPickerModalData.totalInvoiceAmount * (1 - pct / 100))
                );
                const savedAmount = Math.max(
                  0,
                  Math.round(discountPickerModalData.totalInvoiceAmount - afterTotal)
                );

                return (
                  <button
                    key={pct}
                    type="button"
                    onClick={() => {
                      setPreviewDiscountByInvoice((prev) => ({
                        ...prev,
                        [discountPickerModalData.invoiceKey]: pct,
                      }));
                      setDiscountPickerModalData(null);
                    }}
                    className={`w-full px-3 py-2 flex items-center justify-between gap-2 text-right transition-colors cursor-pointer ${
                      isSelected
                        ? isDarkMode
                          ? 'bg-rose-950/50 text-white'
                          : 'bg-rose-50 text-slate-900'
                        : isDarkMode
                        ? 'hover:bg-slate-800/80 text-slate-100'
                        : 'hover:bg-slate-50 text-slate-900'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span
                        className={`min-w-[2.9rem] py-1 px-1.5 rounded-lg text-center font-black text-xs tabular-nums shrink-0 ${
                          isSelected
                            ? 'bg-gradient-to-l from-red-500 to-rose-400 text-white shadow-2xs'
                            : isDarkMode
                            ? 'bg-rose-500/20 text-rose-300'
                            : 'bg-rose-100 text-red-600'
                        }`}
                      >
                        {pct}%
                      </span>
                      <div className="min-w-0 leading-tight space-y-0.5">
                        <div className="text-[11.5px] font-black tabular-nums">
                          {formatWithCommas(afterTotal, true)} د.ع
                        </div>
                        <div className="text-[10px] font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
                          خصم {formatWithCommas(savedAmount, true)} د.ع
                        </div>
                      </div>
                    </div>

                    {isSelected && (
                      <Check className="w-4 h-4 text-rose-500 shrink-0 stroke-[3]" />
                    )}
                  </button>
                );
              })}
            </div>

            {/* Optional Reset Row */}
            {discountPickerModalData.activePct > 0 && (
              <button
                type="button"
                onClick={() => {
                  setPreviewDiscountByInvoice((prev) => {
                    const next = { ...prev };
                    delete next[discountPickerModalData.invoiceKey];
                    return next;
                  });
                  setDiscountPickerModalData(null);
                }}
                className={`w-full px-3 py-2 border-t text-[11px] font-black flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                  isDarkMode
                    ? 'bg-slate-950/60 border-slate-800 text-rose-300 hover:bg-slate-800'
                    : 'bg-slate-50 border-slate-200 text-rose-600 hover:bg-rose-50'
                }`}
              >
                <RotateCcw className="w-3 h-3 shrink-0" />
                <span>إلغاء الخصم</span>
              </button>
            )}
          </div>
        </>
      )}

      {/* Custom Export Modal */}
      {showCustomExportModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm" onClick={() => setShowCustomExportModal(false)}>
            <div className="bg-white dark:bg-slate-900 rounded-2xl p-6 w-full max-w-md shadow-2xl border border-slate-200 dark:border-slate-700" onClick={e => e.stopPropagation()}>
                <h3 className="text-lg font-black text-slate-800 dark:text-slate-200 mb-4 text-center">اختيار المندوبين للتصدير</h3>
                <div className="space-y-1.5 max-h-64 overflow-y-auto mb-4">
                    {uniqueDelegatesForFilter.map(delegate => (
                        <label key={delegate} className="flex items-center gap-3 cursor-pointer min-h-[42px] px-3 py-2 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-xl">
                            <input 
                                type="checkbox" 
                                className="w-4 h-4 rounded"
                                checked={selectedDelegatesForExport.has(delegate)}
                                onChange={e => {
                                    const newSelected = new Set(selectedDelegatesForExport);
                                    if (e.target.checked) newSelected.add(delegate);
                                    else newSelected.delete(delegate);
                                    setSelectedDelegatesForExport(newSelected);
                                }}
                            />
                            <span className="text-sm font-bold text-slate-700 dark:text-slate-300">{delegate}</span>
                        </label>
                    ))}
                </div>
                <div className="flex gap-2.5">
                    <button onClick={() => setShowCustomExportModal(false)} className="flex-1 min-h-[44px] px-4 py-2.5 bg-slate-200 dark:bg-slate-800 text-slate-800 dark:text-slate-200 hover:bg-slate-300 dark:hover:bg-slate-700 rounded-xl font-bold transition-colors cursor-pointer">إلغاء</button>
                    <button onClick={handleCustomExport} className="flex-1 min-h-[44px] px-4 py-2.5 bg-purple-600 hover:bg-purple-500 text-white rounded-xl font-black transition-colors cursor-pointer">تصدير</button>
                </div>
            </div>
        </div>
      )}

      {/* Delete Confirmation Modal (Centered Modal with Blurred Backdrop) */}
      {deleteConfirmation && deleteConfirmation.isOpen && (
        <div 
          className="fixed inset-0 bg-black/60 backdrop-blur-md flex items-center justify-center z-[150] p-4 animate-in fade-in duration-200"
          onClick={() => setDeleteConfirmation(null)}
          dir="rtl"
        >
          <div 
            onClick={e => e.stopPropagation()}
            className={`w-full max-w-md rounded-2xl p-6 shadow-2xl border text-center space-y-4 animate-in zoom-in-95 duration-200 ${
              isDarkMode 
                ? 'bg-slate-900 border-red-500/40 text-white shadow-red-950/20' 
                : 'bg-white border-red-200 text-slate-900 shadow-slate-300/50'
            }`}
          >
            {/* Trash Warning Icon */}
            <div className="w-14 h-14 mx-auto rounded-2xl bg-red-500/15 text-red-500 flex items-center justify-center shadow-inner border border-red-500/30">
              <Trash2 className="w-7 h-7" />
            </div>

            {/* Title & Message */}
            <div className="space-y-1.5">
              <h3 className="text-base sm:text-lg font-black text-slate-900 dark:text-white">
                {deleteConfirmation.title}
              </h3>
              <p className="text-sm sm:text-base font-black text-red-600 dark:text-red-400">
                {deleteConfirmation.message}
              </p>
              {deleteConfirmation.subMessage && (
                <p className="text-xs sm:text-sm font-bold text-slate-500 dark:text-slate-400 pt-1 leading-relaxed">
                  {deleteConfirmation.subMessage}
                </p>
              )}
            </div>

            {/* Action Buttons */}
            <div className="flex items-center gap-3 pt-2">
              <button
                type="button"
                onClick={() => setDeleteConfirmation(null)}
                className={`flex-1 min-h-[44px] py-2.5 px-4 rounded-xl font-bold text-xs sm:text-sm border transition-all active:scale-95 cursor-pointer ${
                  isDarkMode 
                    ? 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-200' 
                    : 'bg-slate-100 hover:bg-slate-200 border-slate-300 text-slate-700'
                }`}
              >
                إلغاء
              </button>

              <button
                type="button"
                onClick={deleteConfirmation.onConfirm}
                className="flex-1 min-h-[44px] py-2.5 px-4 bg-red-600 hover:bg-red-500 active:scale-95 text-white rounded-xl font-black text-xs sm:text-sm shadow-lg shadow-red-600/30 flex items-center justify-center gap-1.5 transition-all cursor-pointer"
              >
                <Trash2 className="w-4 h-4 shrink-0" />
                <span>{deleteConfirmation.confirmButtonText}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delegate Transfer Modal */}
      {transferModal?.isOpen && (
        <div className="fixed inset-0 z-[200] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-in fade-in duration-200" onClick={() => setTransferModal(null)}>
          <div className={`p-6 rounded-3xl shadow-2xl w-full max-w-md border text-right space-y-4 ring-1 ring-black/10 dark:ring-white/10 ${isDarkMode ? 'bg-slate-900 border-slate-700' : 'bg-white border-slate-200'}`} onClick={e => e.stopPropagation()}>
            <h3 className="font-black text-lg text-slate-800 dark:text-white">نقل الفاتورة إلى مندوب آخر</h3>
            <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">اختر المندوب الجديد لنقل جميع محتويات الفاتورة له:</p>
            <select
              className="w-full min-h-[44px] p-3 rounded-xl border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 font-bold text-sm"
              onChange={(e) => {
                const newDelegate = e.target.value;
                if (newDelegate && newDelegate !== transferModal.currentDelegate) {
                  const affectedEntries = transferModal.entryIds && transferModal.entryIds.length > 0
                    ? safeSavedEntries.filter(entry => transferModal.entryIds!.includes(entry.id))
                    : safeSavedEntries.filter(entry => entry.invoiceId && entry.invoiceId === transferModal.invoiceId);
                  affectedEntries.forEach(entry => {
                    updateSalesEntry(entry.id, { delegateName: newDelegate });
                  });
                  setTransferModal(null);
                  addToast?.({ title: 'تم تحويل الفاتورة', message: `تم تحويل الفاتورة للمندوب: ${newDelegate}`, type: 'success' });
                }
              }}
            >
              <option value="">اختر مندوباً...</option>
              {delegatesList.map(del => (
                <option key={del} value={del}>{del}</option>
              ))}
            </select>
            <button onClick={() => setTransferModal(null)} className="w-full min-h-[44px] py-2.5 rounded-xl font-bold text-sm bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 cursor-pointer">إلغاء</button>
          </div>
        </div>
      )}

      {/* Strict Admin-Only Customer & Goods Transfer Modal */}
      {isStrictAdmin && customerTransferModal?.isOpen && (
        <div
          className="fixed inset-0 z-[210] flex items-center justify-center p-4 bg-black/65 backdrop-blur-sm animate-in fade-in duration-200"
          dir="rtl"
          onClick={() => {
            if (!isTransferringCustomer) setCustomerTransferModal(null);
          }}
        >
          <div
            className={`p-5 sm:p-6 rounded-3xl shadow-2xl w-full max-w-lg border text-right space-y-4 ring-1 ring-black/10 dark:ring-white/10 max-h-[90vh] overflow-y-auto ${
              isDarkMode ? 'bg-slate-900 border-slate-700 text-white' : 'bg-white border-slate-200 text-slate-900'
            }`}
            onClick={(e) => e.stopPropagation()}
          >
            {/* Modal Header */}
            <div className="flex items-start justify-between gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="w-10 h-10 rounded-2xl bg-amber-500/15 text-amber-600 dark:text-amber-400 border border-amber-500/30 flex items-center justify-center shrink-0">
                  <ArrowLeftRight className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-black text-base sm:text-lg text-slate-900 dark:text-white">
                    تحويل البضاعة إلى زبون آخر
                  </h3>
                  <p className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
                    خاص بالأدمن فقط • يتم اعتماد أسعار وتفاصيل الزبون الجديد تلقائياً
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={isTransferringCustomer}
                onClick={() => setCustomerTransferModal(null)}
                className="w-9 h-9 flex items-center justify-center rounded-xl text-slate-400 hover:text-slate-700 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Source Invoice Summary */}
            <div
              className={`p-3 rounded-2xl border text-xs space-y-1 ${
                isDarkMode ? 'bg-slate-800/70 border-slate-700' : 'bg-slate-50 border-slate-200'
              }`}
            >
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className="font-black text-slate-700 dark:text-slate-200">
                  الزبون الحالي: <span className="text-[#1f4e78] dark:text-blue-300">{customerTransferModal.currentCustomerDisplayName}</span>
                </span>
                <span className="px-2 py-0.5 rounded-lg text-[10.5px] font-black bg-slate-200/80 dark:bg-slate-700 text-slate-700 dark:text-slate-200">
                  {customerTransferModal.currentPriceMode === 'wholesale' ? 'جملة' : 'مفرد'} • {customerTransferModal.entries.length} مواد
                </span>
              </div>
              <div className="text-[11px] font-bold text-slate-500 dark:text-slate-400 flex flex-wrap gap-x-3 gap-y-0.5">
                <span>الكود: <b className="font-mono text-slate-700 dark:text-slate-200">{customerTransferModal.currentCustomerCode || '---'}</b></span>
                <span>المندوب الحالي: <b className="text-slate-700 dark:text-slate-200">{customerTransferModal.currentDelegate}</b></span>
              </div>
            </div>

            {/* Required Step 1: Select New Delegate */}
            <div className="space-y-1.5">
              <label className="block text-xs font-black text-slate-700 dark:text-slate-200">
                1. اسم المندوب الجديد <span className="text-red-500">*</span>
              </label>
              <select
                value={transferTargetDelegate}
                onChange={(e) => {
                  setTransferTargetDelegate(e.target.value);
                  setTransferTargetRouteId('');
                }}
                className={`w-full min-h-[44px] p-2.5 rounded-xl border font-bold text-xs sm:text-sm outline-none focus:ring-2 focus:ring-amber-500 ${
                  isDarkMode
                    ? 'bg-slate-800 border-slate-600 text-white'
                    : 'bg-white border-slate-300 text-slate-900'
                }`}
              >
                <option value="">-- اختر اسم المندوب الجديد --</option>
                {transferAvailableDelegates.map((del) => (
                  <option key={del} value={del}>
                    {del}
                  </option>
                ))}
              </select>
            </div>

            {/* Required Step 2: Select New Customer (with Search by Name or Code) */}
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <label className="block text-xs font-black text-slate-700 dark:text-slate-200">
                  2. اسم الزبون / المحل الجديد <span className="text-red-500">*</span>
                </label>
                <label className="inline-flex items-center gap-1.5 text-[11px] font-bold text-slate-500 dark:text-slate-400 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={transferShowAllRoutes}
                    onChange={(e) => {
                      setTransferShowAllRoutes(e.target.checked);
                      setTransferTargetRouteId('');
                    }}
                    className="rounded border-slate-300 text-amber-600 focus:ring-amber-500"
                  />
                  <span>عرض زبائن جميع المندوبين</span>
                </label>
              </div>

              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={transferCustomerSearch}
                  onChange={(e) => {
                    setTransferCustomerSearch(e.target.value);
                    if (transferTargetRouteId) setTransferTargetRouteId('');
                  }}
                  placeholder="ابحث باسم المحل أو كود الزبون..."
                  className={`w-full min-h-[44px] pr-9 pl-10 py-2 rounded-xl border text-xs sm:text-sm font-bold outline-none focus:ring-2 focus:ring-amber-500 ${
                    isDarkMode
                      ? 'bg-slate-800 border-slate-600 text-white placeholder:text-slate-500'
                      : 'bg-white border-slate-300 text-slate-900 placeholder:text-slate-400'
                  }`}
                />
                {transferCustomerSearch && (
                  <button
                    type="button"
                    onClick={() => {
                      setTransferCustomerSearch('');
                      setTransferTargetRouteId('');
                    }}
                    className="absolute left-2 top-1/2 -translate-y-1/2 w-8 h-8 flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-600 cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>

              <select
                value={transferTargetRouteId}
                onChange={(e) => setTransferTargetRouteId(e.target.value)}
                disabled={!transferTargetDelegate && !transferShowAllRoutes}
                className={`w-full min-h-[44px] p-2.5 rounded-xl border font-bold text-xs sm:text-sm outline-none focus:ring-2 focus:ring-amber-500 disabled:opacity-50 ${
                  isDarkMode
                    ? 'bg-slate-800 border-slate-600 text-white'
                    : 'bg-white border-slate-300 text-slate-900'
                }`}
              >
                <option value="">
                  {!transferTargetDelegate && !transferShowAllRoutes
                    ? '-- اختر اسم المندوب الجديد أولاً --'
                    : `-- اختر الزبون الجديد (${transferCandidateRoutes.length}) --`}
                </option>
                {transferCandidateRoutes.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.customerName} | كود: {r.customerCode || '-'} | {r.customerType === 'جملة' ? 'جملة' : 'مفرد'}
                    {transferShowAllRoutes && r.delegateName ? ` (${r.delegateName})` : ''}
                  </option>
                ))}
              </select>

              {/* Quick clickable chips while searching */}
              {transferCustomerSearch.trim() !== '' && !selectedTransferTargetRoute && (
                <div className="flex flex-wrap gap-2">
                  {transferCandidateRoutes.length === 0 ? (
                    <span className="text-xs font-bold text-rose-500">
                      لا يوجد زبون مطابق — جرّب تفعيل &quot;عرض زبائن جميع المندوبين&quot;
                    </span>
                  ) : (
                    transferCandidateRoutes.slice(0, 6).map((r) => (
                      <button
                        key={r.id}
                        type="button"
                        onClick={() => setTransferTargetRouteId(r.id)}
                        className={`min-h-[38px] px-3 py-1.5 rounded-xl border text-xs font-black transition-colors cursor-pointer ${
                          isDarkMode
                            ? 'bg-slate-800 hover:bg-amber-900/50 border-amber-700/60 text-amber-200'
                            : 'bg-amber-50 hover:bg-amber-100 border-amber-300 text-amber-900'
                        }`}
                      >
                        {r.customerName} ({r.customerCode || '-'}) • {r.customerType === 'جملة' ? 'جملة' : 'مفرد'}
                      </button>
                    ))
                  )}
                </div>
              )}
            </div>

            {/* New Customer Details & Price Re-calculation Preview */}
            {selectedTransferTargetRoute && transferPriceSummary && (
              <div
                className={`p-3 rounded-2xl border space-y-1.5 text-xs ${
                  isDarkMode
                    ? 'bg-emerald-950/35 border-emerald-700/60 text-emerald-100'
                    : 'bg-emerald-50 border-emerald-200 text-emerald-950'
                }`}
              >
                <div className="font-black text-emerald-700 dark:text-emerald-300 flex items-center justify-between gap-2">
                  <span>تفاصيل وأسعار الزبون الجديد بعد التحويل:</span>
                  <span className="px-2 py-0.5 rounded-lg text-[10.5px] font-black bg-emerald-600 text-white">
                    سعر {transferPriceSummary.targetCustomerType}
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-1.5 text-[11px] font-bold">
                  <div>الاسم: <b className="font-black">{selectedTransferTargetRoute.customerName}</b></div>
                  <div>الكود: <b className="font-mono">{selectedTransferTargetRoute.customerCode || '---'}</b></div>
                  <div>العنوان: <b>{selectedTransferTargetRoute.customerAddress || 'غير مسجل'}</b></div>
                  <div>الهاتف: <b dir="ltr">{selectedTransferTargetRoute.customerPhone || 'غير مسجل'}</b></div>
                </div>
                <div className="pt-1.5 mt-1 border-t border-emerald-200 dark:border-emerald-800/60 flex items-center justify-between text-xs font-black">
                  <span>إجمالي الفاتورة بأسعار الزبون الجديد:</span>
                  <span className="text-sm font-mono tabular-nums text-emerald-700 dark:text-emerald-300">
                    {transferPriceSummary.newTotal.toLocaleString('en-US')} د.ع
                  </span>
                </div>
              </div>
            )}

            {/* Action Buttons */}
            <div className="flex items-center gap-2.5 pt-1">
              <button
                type="button"
                disabled={isTransferringCustomer}
                onClick={() => setCustomerTransferModal(null)}
                className={`flex-1 min-h-[44px] py-2.5 px-4 rounded-xl font-bold text-xs sm:text-sm border transition-colors cursor-pointer ${
                  isDarkMode
                    ? 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-200'
                    : 'bg-slate-100 hover:bg-slate-200 border-slate-300 text-slate-700'
                }`}
              >
                إلغاء
              </button>
              <button
                type="button"
                onClick={handleConfirmCustomerTransfer}
                disabled={
                  isTransferringCustomer ||
                  !transferTargetDelegate.trim() ||
                  !selectedTransferTargetRoute
                }
                className="flex-1 min-h-[44px] py-2.5 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-45 disabled:cursor-not-allowed text-white font-black text-xs sm:text-sm shadow-lg shadow-emerald-600/25 flex items-center justify-center gap-1.5 transition-all cursor-pointer"
              >
                {isTransferringCustomer ? (
                  <RefreshCw className="w-4 h-4 animate-spin" />
                ) : (
                  <ArrowLeftRight className="w-4 h-4" />
                )}
                <span>{isTransferringCustomer ? 'جاري التحويل...' : 'تحويل البضاعة والفاتورة'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
    </PullToRefresh>
  );
};