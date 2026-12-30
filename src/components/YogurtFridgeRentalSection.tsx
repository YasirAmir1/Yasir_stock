import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  CheckCircle2,
  ChevronDown,
  Edit3,
  ListChecks,
  MapPin,
  Phone,
  Search,
  Snowflake,
  Store,
  Trash2,
  User,
  Users,
  X,
  XCircle,
  AlertCircle,
  Calendar,
  Package,
  RefreshCw,
  Scale,
  ZoomIn,
} from 'lucide-react';
import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  orderBy,
  query,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { db } from '../lib/firebase';
import { safeOnSnapshot, logFirestoreErrorGracefully } from '../lib/firestoreUtils';
import { useSales } from '../context/SalesContext';
import { SalesEntry } from '../types';
import { formatWithCommas } from '../utils/numberUtils';
import {
  computeCustomerMonthlyYogurtSales,
  CustomerMonthlyYogurtSummary,
  doesRouteBelongToDelegate,
  ELIGIBLE_YOGURT_B2C_CUSTOMERS,
  ELIGIBLE_YOGURT_CUSTOMER_CODES,
  EnrichedEligibleYogurtCustomer,
  enrichEligibleCustomersWithRoutes,
  findNonEligibleRouteMatches,
  getBaghdadCurrentMonth,
  getMonthPeriodBounds,
  normalizeRentalText,
  searchEligibleCustomers,
  validateYogurtRentAmount,
  YOGURT_MIN_MONTHLY_WEIGHT_KG,
  YOGURT_PRODUCTS,
  YOGURT_RENT_DURATION_MONTHS,
  YOGURT_RENT_MAX_IQD,
  YOGURT_RENT_MIN_IQD,
  YOGURT_RENT_PRESETS_IQD,
  YogurtFridgeRentalRequest,
  YogurtRentalStatus,
} from '../utils/yogurtRental';

interface YogurtFridgeRentalSectionProps {
  isStrictAdmin: boolean;
}

const STATUS_LABELS: Record<YogurtRentalStatus, string> = {
  pending: 'قيد المراجعة',
  approved: 'موافق عليه',
  rejected: 'مرفوض',
};

const getStatusTextClass = (status: YogurtRentalStatus): string => {
  if (status === 'approved') return 'text-emerald-600 dark:text-emerald-400';
  if (status === 'rejected') return 'text-rose-600 dark:text-rose-400';
  return 'text-amber-600 dark:text-amber-400';
};

const getStatusSurfaceClass = (status: YogurtRentalStatus): string => {
  if (status === 'approved') {
    return 'bg-emerald-50/70 dark:bg-emerald-950/25 border-emerald-200 dark:border-emerald-800/60';
  }
  if (status === 'rejected') {
    return 'bg-rose-50/70 dark:bg-rose-950/25 border-rose-200 dark:border-rose-800/60';
  }
  return 'bg-amber-50/60 dark:bg-amber-950/20 border-amber-200 dark:border-amber-800/60';
};

const cleanPayload = <T extends Record<string, any>>(obj: T): T => {
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) {
      out[k] = v;
    }
  }
  return out as T;
};

export const YogurtFridgeRentalSection: React.FC<YogurtFridgeRentalSectionProps> = ({
  isStrictAdmin,
}) => {
  const {
    currentUser,
    isDarkMode,
    routes = [],
    delegatesList = [],
    salesEntries = [],
    allSalesEntries = [],
    productsList = [],
    addToast,
  } = useSales();

  const currentDelegateName = useMemo(() => {
    return String(currentUser?.delegateName || currentUser?.name || '').trim();
  }, [currentUser]);

  const currentDelegateCode = useMemo(() => {
    return String(currentUser?.delegateCode || '').trim();
  }, [currentUser]);

  const activeDelegates = useMemo(() => {
    const list: string[] = [];
    delegatesList.forEach((d) => {
      const s = String(d || '').trim();
      if (s && !list.includes(s) && !s.includes('مخزن') && !s.includes('تجريبي')) {
        list.push(s);
      }
    });
    return list;
  }, [delegatesList]);

  const defaultMonthString = useMemo(() => getBaghdadCurrentMonth(), []);
  const [selectedMonth, setSelectedMonth] = useState<string>(defaultMonthString);
  const [filterByMonth, setFilterByMonth] = useState<'all' | 'selected'>('selected');

  const monthPeriodInfo = useMemo(() => getMonthPeriodBounds(selectedMonth), [selectedMonth]);

  // Requests synced from Firestore
  const [requests, setRequests] = useState<YogurtFridgeRentalRequest[]>([]);
  const [isLoadingRequests, setIsLoadingRequests] = useState<boolean>(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Archive sales for the 22 eligible customers (to guarantee accurate monthly 100 kg yogurt calculation)
  const [archivedEligibleSales, setArchivedEligibleSales] = useState<SalesEntry[]>([]);
  const [isLoadingArchivedSales, setIsLoadingArchivedSales] = useState<boolean>(false);

  const loadArchivedEligibleSales = useCallback(async () => {
    if (ELIGIBLE_YOGURT_CUSTOMER_CODES.length === 0) return;
    setIsLoadingArchivedSales(true);
    try {
      const q = query(
        collection(db, 'sales_entries_archive'),
        where('customerCode', 'in', ELIGIBLE_YOGURT_CUSTOMER_CODES),
        limit(1500)
      );
      const snap = await getDocs(q);
      const loaded: SalesEntry[] = [];
      snap.forEach((d) => {
        const raw = d.data() as SalesEntry;
        loaded.push({
          ...raw,
          id: raw?.id || d.id,
        });
      });
      setArchivedEligibleSales(loaded);
    } catch (err) {
      logFirestoreErrorGracefully(err, 'yogurt archived eligible sales');
    } finally {
      setIsLoadingArchivedSales(false);
    }
  }, []);

  useEffect(() => {
    loadArchivedEligibleSales();
  }, [loadArchivedEligibleSales]);

  // Combined deduplicated pool of live + archived sales entries
  const combinedSalesEntries = useMemo(() => {
    const map = new Map<string, SalesEntry>();
    (allSalesEntries || []).forEach((e) => {
      if (e?.id) map.set(e.id, e);
    });
    (salesEntries || []).forEach((e) => {
      if (e?.id) map.set(e.id, e);
    });
    (archivedEligibleSales || []).forEach((e) => {
      if (e?.id) map.set(e.id, e);
    });
    return Array.from(map.values());
  }, [allSalesEntries, salesEntries, archivedEligibleSales]);

  // Monthly yogurt sales summary for selectedMonth
  const selectedMonthYogurtMap = useMemo(() => {
    return computeCustomerMonthlyYogurtSales(combinedSalesEntries, selectedMonth, productsList);
  }, [combinedSalesEntries, selectedMonth, productsList]);

  // Cache monthly summaries for any other months appearing in requests
  const monthlyYogurtMapByMonth = useMemo(() => {
    const cache = new Map<string, Map<string, CustomerMonthlyYogurtSummary>>();
    cache.set(selectedMonth, selectedMonthYogurtMap);

    const extraMonths = new Set<string>();
    requests.forEach((r) => {
      const m = String(r.monthString || '').trim() || defaultMonthString;
      if (m && !cache.has(m)) extraMonths.add(m);
    });

    extraMonths.forEach((m) => {
      cache.set(m, computeCustomerMonthlyYogurtSales(combinedSalesEntries, m, productsList));
    });
    return cache;
  }, [selectedMonth, selectedMonthYogurtMap, requests, defaultMonthString, combinedSalesEntries, productsList]);

  const getCustomerSummaryForMonth = useCallback(
    (customerCode: string, monthStr?: string): CustomerMonthlyYogurtSummary => {
      const m = String(monthStr || '').trim() || selectedMonth || defaultMonthString;
      const mapForMonth = monthlyYogurtMapByMonth.get(m) || selectedMonthYogurtMap;
      return (
        mapForMonth.get(customerCode) || {
          customerCode,
          monthString: m,
          totalWeightKg: 0,
          remainingWeightKg: YOGURT_MIN_MONTHLY_WEIGHT_KG,
          progressPercent: 0,
          isPayoutEligible: false,
          entriesCount: 0,
          coveredOneCartonCount: 0,
          totalYogurtProductsCount: YOGURT_PRODUCTS.length,
          productsBreakdown: [],
        }
      );
    },
    [monthlyYogurtMapByMonth, selectedMonthYogurtMap, selectedMonth, defaultMonthString]
  );

  // Delegate selection (fixed for reps, selectable for Admin if creating on behalf of rep)
  const [formDelegateName, setFormDelegateName] = useState<string>(() =>
    isStrictAdmin ? '' : currentDelegateName
  );

  useEffect(() => {
    if (!isStrictAdmin) {
      setFormDelegateName(currentDelegateName);
    } else if (!formDelegateName && activeDelegates.length > 0) {
      setFormDelegateName(activeDelegates[0]);
    }
  }, [isStrictAdmin, currentDelegateName, activeDelegates, formDelegateName]);

  const effectiveFormDelegateName = isStrictAdmin
    ? formDelegateName || currentDelegateName
    : currentDelegateName;

  const delegateMatchNames = useMemo(() => {
    if (isStrictAdmin) {
      return effectiveFormDelegateName ? [effectiveFormDelegateName] : [];
    }
    return Array.from(
      new Set(
        [
          currentDelegateName,
          String(currentUser?.name || '').trim(),
          String(currentUser?.delegateName || '').trim(),
        ].filter(Boolean)
      )
    );
  }, [isStrictAdmin, effectiveFormDelegateName, currentDelegateName, currentUser]);

  // Enrich the 22 eligible B2C customers with live info from Routes screen scoped to the delegate
  const enrichedEligibleCustomers = useMemo(() => {
    return enrichEligibleCustomersWithRoutes(
      routes,
      delegateMatchNames,
      isStrictAdmin ? undefined : currentDelegateCode
    );
  }, [routes, delegateMatchNames, isStrictAdmin, currentDelegateCode]);

  const delegateEligibleCustomers = useMemo(
    () => enrichedEligibleCustomers.filter((c) => c.belongsToDelegate),
    [enrichedEligibleCustomers]
  );

  const eligibleCodesSet = useMemo(() => new Set(ELIGIBLE_YOGURT_CUSTOMER_CODES), []);

  // Form State
  const [shopSearchQuery, setShopSearchQuery] = useState<string>('');
  const [isDropdownOpen, setIsDropdownOpen] = useState<boolean>(false);
  const [selectedCustomerCode, setSelectedCustomerCode] = useState<string>('');
  const [rentAmountInput, setRentAmountInput] = useState<string>(String(YOGURT_RENT_MIN_IQD));
  const [exclusivityAgreed, setExclusivityAgreed] = useState<boolean>(false);
  const [notesInput, setNotesInput] = useState<string>('');
  const [formError, setFormError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);

  // UI Helpers & Modals
  const [showEligibleListModal, setShowEligibleListModal] = useState<boolean>(false);
  const [showYogurtProductsModal, setShowYogurtProductsModal] = useState<boolean>(false);
  const [showPlanogramModal, setShowPlanogramModal] = useState<boolean>(false);
  const [planogramImageFailed, setPlanogramImageFailed] = useState<boolean>(false);
  const [yogurtProductFilter, setYogurtProductFilter] = useState<string>('');
  const [eligibleModalFilter, setEligibleModalFilter] = useState<string>('');
  const [eligibleModalShowAllForAdmin, setEligibleModalShowAllForAdmin] = useState<boolean>(false);
  const [statusFilter, setStatusFilter] = useState<'all' | YogurtRentalStatus>('all');
  const [adminDelegateFilter, setAdminDelegateFilter] = useState<string>('all');
  const [adminSearchFilter, setAdminSearchFilter] = useState<string>('');
  const [adminGroupedByDelegate, setAdminGroupedByDelegate] = useState<boolean>(true);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [busyActionId, setBusyActionId] = useState<string | null>(null);

  // Admin Edit Modal
  const [editingRequest, setEditingRequest] = useState<YogurtFridgeRentalRequest | null>(null);
  const [editRentAmount, setEditRentAmount] = useState<string>(String(YOGURT_RENT_MIN_IQD));
  const [editCustomerCode, setEditCustomerCode] = useState<string>('');
  const [editDelegateName, setEditDelegateName] = useState<string>('');
  const [editMonthString, setEditMonthString] = useState<string>(defaultMonthString);
  const [editNotes, setEditNotes] = useState<string>('');
  const [editAdminNote, setEditAdminNote] = useState<string>('');
  const [editStatus, setEditStatus] = useState<YogurtRentalStatus>('pending');
  const [editError, setEditError] = useState<string | null>(null);
  const [isSavingEdit, setIsSavingEdit] = useState<boolean>(false);

  // Admin Reject Modal
  const [rejectingRequest, setRejectingRequest] = useState<YogurtFridgeRentalRequest | null>(null);
  const [rejectionReasonInput, setRejectionReasonInput] = useState<string>('');
  const [isSavingReject, setIsSavingReject] = useState<boolean>(false);

  const dropdownContainerRef = useRef<HTMLDivElement>(null);

  // Close shop suggestions dropdown on outside click
  useEffect(() => {
    const handleOutsideClick = (event: MouseEvent) => {
      if (
        dropdownContainerRef.current &&
        !dropdownContainerRef.current.contains(event.target as Node)
      ) {
        setIsDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, []);

  // Firestore real-time subscription for yogurt_fridge_rentals
  useEffect(() => {
    setIsLoadingRequests(true);
    setLoadError(null);

    const q = query(
      collection(db, 'yogurt_fridge_rentals'),
      orderBy('createdAt', 'desc'),
      limit(300)
    );

    const unsub = safeOnSnapshot(
      q,
      (snap: any) => {
        const list: YogurtFridgeRentalRequest[] = [];
        snap.docs.forEach((d: any) => {
          const data = d.data() as YogurtFridgeRentalRequest;
          list.push({
            ...data,
            id: data.id || d.id,
          });
        });
        list.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
        setRequests(list);
        setIsLoadingRequests(false);
      },
      (err: any) => {
        logFirestoreErrorGracefully(err, 'yogurt_fridge_rentals listener');
        setLoadError('تعذر تحميل طلبات إيجار ثلاجات اللبن. يرجى المحاولة لاحقاً.');
        setIsLoadingRequests(false);
      },
      'col:yogurt_fridge_rentals:latest'
    );

    return () => unsub();
  }, []);

  const selectedCustomer = useMemo(() => {
    if (!selectedCustomerCode) return null;
    return (
      delegateEligibleCustomers.find((c) => c.customerCode === selectedCustomerCode) || null
    );
  }, [selectedCustomerCode, delegateEligibleCustomers]);

  const selectedCustomerMonthlySummary = useMemo(() => {
    if (!selectedCustomer) return null;
    return getCustomerSummaryForMonth(selectedCustomer.customerCode, selectedMonth);
  }, [selectedCustomer, getCustomerSummaryForMonth, selectedMonth]);

  const suggestedEligibleCustomers = useMemo(() => {
    return searchEligibleCustomers(
      shopSearchQuery,
      enrichedEligibleCustomers,
      delegateMatchNames,
      isStrictAdmin ? undefined : currentDelegateCode,
      true
    );
  }, [shopSearchQuery, enrichedEligibleCustomers, delegateMatchNames, isStrictAdmin, currentDelegateCode]);

  const nonEligibleRouteMatches = useMemo(() => {
    if (!shopSearchQuery.trim()) return [];
    return findNonEligibleRouteMatches(
      shopSearchQuery,
      routes,
      eligibleCodesSet,
      delegateMatchNames,
      isStrictAdmin ? undefined : currentDelegateCode,
      true
    );
  }, [shopSearchQuery, routes, eligibleCodesSet, delegateMatchNames, isStrictAdmin, currentDelegateCode]);

  const rentValidation = useMemo(
    () => validateYogurtRentAmount(rentAmountInput),
    [rentAmountInput]
  );

  // Scoped requests per user: reps ONLY see their own requests; Admin sees all
  const scopedRequests = useMemo(() => {
    const base = isStrictAdmin
      ? requests
      : requests.filter((req) => {
          const sameName =
            normalizeRentalText(req.delegateName) === normalizeRentalText(currentDelegateName);
          const sameCode =
            Boolean(currentDelegateCode) &&
            String(req.delegateCode || '').trim() === currentDelegateCode;
          return sameName || sameCode;
        });

    if (filterByMonth === 'selected') {
      return base.filter((req) => {
        const reqMonth = String(req.monthString || '').trim() || defaultMonthString;
        return reqMonth === selectedMonth;
      });
    }
    return base;
  }, [
    isStrictAdmin,
    requests,
    currentDelegateName,
    currentDelegateCode,
    filterByMonth,
    selectedMonth,
    defaultMonthString,
  ]);

  const filteredRequests = useMemo(() => {
    const searchNorm = normalizeRentalText(adminSearchFilter);
    return scopedRequests.filter((req) => {
      if (statusFilter !== 'all' && req.status !== statusFilter) return false;
      if (
        isStrictAdmin &&
        adminDelegateFilter !== 'all' &&
        normalizeRentalText(req.delegateName) !== normalizeRentalText(adminDelegateFilter)
      ) {
        return false;
      }
      if (searchNorm) {
        const hay = normalizeRentalText(
          `${req.customerName} ${req.customerCode} ${req.customerOwnerName || ''} ${req.customerPhone || ''} ${req.delegateName} ${req.routePath || ''} ${req.customerAddress || ''} ${req.monthString || ''}`
        );
        if (!hay.includes(searchNorm)) return false;
      }
      return true;
    });
  }, [scopedRequests, statusFilter, isStrictAdmin, adminDelegateFilter, adminSearchFilter]);

  const summaryStats = useMemo(() => {
    let pending = 0;
    let approved = 0;
    let rejected = 0;
    let approvedTotalIqd = 0;
    let payoutEligibleApproved = 0;
    let payoutEligibleIqd = 0;

    for (const r of scopedRequests) {
      const liveSummary = getCustomerSummaryForMonth(r.customerCode, r.monthString || defaultMonthString);
      if (r.status === 'pending') pending++;
      else if (r.status === 'approved') {
        approved++;
        approvedTotalIqd += Number(r.rentAmount) || 0;
        if (liveSummary.isPayoutEligible) {
          payoutEligibleApproved++;
          payoutEligibleIqd += Number(r.rentAmount) || 0;
        }
      } else if (r.status === 'rejected') rejected++;
    }
    return {
      total: scopedRequests.length,
      pending,
      approved,
      rejected,
      approvedTotalIqd,
      payoutEligibleApproved,
      payoutEligibleIqd,
    };
  }, [scopedRequests, getCustomerSummaryForMonth, defaultMonthString]);

  const adminDistinctDelegates = useMemo(() => {
    const set = new Set<string>(activeDelegates);
    requests.forEach((r) => {
      const name = String(r.delegateName || '').trim();
      if (name) set.add(name);
    });
    return Array.from(set);
  }, [activeDelegates, requests]);

  const groupedByDelegate = useMemo(() => {
    const groups = new Map<string, YogurtFridgeRentalRequest[]>();
    filteredRequests.forEach((req) => {
      const key = String(req.delegateName || 'غير محدد').trim() || 'غير محدد';
      const list = groups.get(key) || [];
      list.push(req);
      groups.set(key, list);
    });
    return Array.from(groups.entries()).sort((a, b) => a[0].localeCompare(b[0], 'ar'));
  }, [filteredRequests]);

  const handleSelectEligibleCustomer = (cust: EnrichedEligibleYogurtCustomer) => {
    setSelectedCustomerCode(cust.customerCode);
    setShopSearchQuery(cust.shopName);
    setIsDropdownOpen(false);
    setFormError(null);
  };

  const handleSubmitRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (!effectiveFormDelegateName) {
      setFormError('يرجى تحديد اسم المندوب.');
      return;
    }

    if (!selectedCustomer || !selectedCustomer.belongsToDelegate) {
      setFormError('يرجى اختيار أحد المحلات المؤهلة المسجلة ضمن مسارات هذا المندوب فقط.');
      return;
    }

    if (!rentValidation.valid) {
      setFormError(rentValidation.error || 'قيمة الإيجار غير صالحة.');
      return;
    }

    if (!exclusivityAgreed) {
      setFormError(
        'يجب التأكيد على تخصيص باب ثلاجة كامل لمنتجات اللبن لشركة كالة فقط لمدة 1 شهر، وتوفر كل الأصناف بحد أدنى 1 كارتون، وتحقيق أكثر من 200 كغم شهرياً.'
      );
      return;
    }

    // Prevent duplicate active (pending/approved) request for same customer IN THE SAME MONTH (1-month contract)
    const existingActive = requests.find((r) => {
      const reqMonth = String(r.monthString || '').trim() || defaultMonthString;
      return (
        String(r.customerCode).trim() === selectedCustomer.customerCode &&
        reqMonth === selectedMonth &&
        r.status !== 'rejected'
      );
    });
    if (existingActive) {
      setFormError(
        `يوجد بالفعل طلب ${existingActive.status === 'approved' ? 'موافق عليه' : 'قيد المراجعة'} لهذا الزبون (${selectedCustomer.shopName}) عن شهر ${selectedMonth} باسم المندوب: ${existingActive.delegateName}.`
      );
      return;
    }

    setIsSubmitting(true);
    try {
      const now = Date.now();
      const rand = Math.random().toString(36).slice(2, 8);
      const id = `yfr_${now}_${rand}`;
      const liveSummary = getCustomerSummaryForMonth(selectedCustomer.customerCode, selectedMonth);

      const record: YogurtFridgeRentalRequest = cleanPayload({
        id,
        delegateName: effectiveFormDelegateName.slice(0, 160),
        delegateCode: (!isStrictAdmin ? currentDelegateCode : selectedCustomer.routeDelegateCode || '').slice(0, 64),
        submittedByUsername: String(currentUser?.username || effectiveFormDelegateName).slice(0, 120),
        customerCode: selectedCustomer.customerCode,
        customerName: selectedCustomer.shopName.slice(0, 200),
        customerOwnerName: (selectedCustomer.ownerName || '').slice(0, 200),
        customerPhone: (selectedCustomer.routePhone || selectedCustomer.phone || '').slice(0, 64),
        customerAddress: (selectedCustomer.routeAddress || selectedCustomer.region || '').slice(0, 300),
        routePath: (selectedCustomer.routePath || '').slice(0, 200),
        routeDelegateName: (selectedCustomer.routeDelegateName || '').slice(0, 160),
        region: selectedCustomer.region.slice(0, 64),
        customerType: 'مفرد',
        rentAmount: rentValidation.amount,
        durationMonths: YOGURT_RENT_DURATION_MONTHS,
        minMonthlyWeightKg: YOGURT_MIN_MONTHLY_WEIGHT_KG,
        yogurtSoldWeightKgSnapshot: liveSummary.totalWeightKg,
        payoutEligible: liveSummary.isPayoutEligible,
        exclusivityAgreed: true,
        notes: notesInput.trim().slice(0, 500),
        status: 'pending',
        adminNote: '',
        rejectionReason: '',
        reviewedBy: '',
        reviewedAt: '',
        monthString: selectedMonth,
        createdAt: now,
        updatedAt: now,
      });

      await setDoc(doc(db, 'yogurt_fridge_rentals', id), record);

      setSelectedCustomerCode('');
      setShopSearchQuery('');
      setRentAmountInput(String(YOGURT_RENT_MIN_IQD));
      setExclusivityAgreed(false);
      setNotesInput('');
      setFormError(null);

      addToast({
        title: 'تم إرسال طلب إيجار اللبن (لمدة شهر واحد)',
        message: liveSummary.isPayoutEligible
          ? `تم تسجيل طلب ${record.customerName} لشهر ${selectedMonth} (${formatWithCommas(record.rentAmount)} د.ع) — تجاوز 200 كغم (${liveSummary.totalWeightKg} كغم).`
          : `تم تسجيل طلب ${record.customerName} لشهر ${selectedMonth} (${formatWithCommas(record.rentAmount)} د.ع) — مبيعاته الحالية ${liveSummary.totalWeightKg} كغم (يستحق الصرف بعد تجاوز 200 كغم).`,
        type: 'success',
      });
    } catch (err) {
      logFirestoreErrorGracefully(err, 'submit yogurt_fridge_rentals');
      setFormError('تعذر حفظ الطلب في قاعدة البيانات. يرجى المحاولة مرة أخرى.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleApproveRequest = async (req: YogurtFridgeRentalRequest) => {
    if (!isStrictAdmin) return;
    const reqMonth = String(req.monthString || '').trim() || defaultMonthString;
    const liveSummary = getCustomerSummaryForMonth(req.customerCode, reqMonth);

    setBusyActionId(req.id);
    try {
      const now = Date.now();
      await updateDoc(doc(db, 'yogurt_fridge_rentals', req.id), {
        status: 'approved',
        durationMonths: YOGURT_RENT_DURATION_MONTHS,
        minMonthlyWeightKg: YOGURT_MIN_MONTHLY_WEIGHT_KG,
        yogurtSoldWeightKgSnapshot: liveSummary.totalWeightKg,
        payoutEligible: liveSummary.isPayoutEligible,
        rejectionReason: '',
        reviewedBy: String(currentUser?.name || 'الأدمن').slice(0, 160),
        reviewedAt: new Date(now).toISOString().slice(0, 64),
        updatedAt: now,
      });
      addToast({
        title: 'تمت الموافقة على عقد الإيجار (شهر واحد)',
        message: liveSummary.isPayoutEligible
          ? `${req.customerName} تجاوز 200 كغم (${liveSummary.totalWeightKg} كغم) ويستحق دفع ${formatWithCommas(req.rentAmount)} د.ع.`
          : `تمت الموافقة على الاتفاق لشهر ${reqMonth}، ومبيعاته الحالية ${liveSummary.totalWeightKg} كغم (يستحق الدفع بعد تجاوز 200 كغم).`,
        type: 'success',
      });
    } catch (err) {
      logFirestoreErrorGracefully(err, 'approve yogurt_fridge_rentals');
      addToast({
        title: 'تعذر الموافقة',
        message: 'حدث خطأ أثناء تحديث حالة الطلب.',
        type: 'reminder',
      });
    } finally {
      setBusyActionId(null);
    }
  };

  const openEditModal = (req: YogurtFridgeRentalRequest) => {
    setEditingRequest(req);
    setEditRentAmount(String(req.rentAmount));
    setEditCustomerCode(req.customerCode);
    setEditDelegateName(req.delegateName);
    setEditMonthString(String(req.monthString || '').trim() || defaultMonthString);
    setEditNotes(req.notes || '');
    setEditAdminNote(req.adminNote || '');
    setEditStatus(req.status);
    setEditError(null);
  };

  const handleSaveEdit = async (andApprove: boolean) => {
    if (!isStrictAdmin || !editingRequest) return;
    const validation = validateYogurtRentAmount(editRentAmount);
    if (!validation.valid) {
      setEditError(validation.error || 'قيمة الإيجار غير صالحة.');
      return;
    }

    const cust = enrichedEligibleCustomers.find((c) => c.customerCode === editCustomerCode);
    if (!cust) {
      setEditError('يرجى اختيار زبون مؤهل من القائمة.');
      return;
    }

    const nextStatus: YogurtRentalStatus = andApprove ? 'approved' : editStatus;
    const cleanDel = editDelegateName.trim();
    if (!cleanDel) {
      setEditError('يرجى تحديد المندوب.');
      return;
    }

    const cleanMonth = /^\d{4}-\d{2}$/.test(editMonthString.trim())
      ? editMonthString.trim()
      : defaultMonthString;
    const liveSummary = getCustomerSummaryForMonth(cust.customerCode, cleanMonth);

    setIsSavingEdit(true);
    try {
      const now = Date.now();
      await updateDoc(
        doc(db, 'yogurt_fridge_rentals', editingRequest.id),
        cleanPayload({
          delegateName: cleanDel.slice(0, 160),
          customerCode: cust.customerCode,
          customerName: cust.shopName.slice(0, 200),
          customerOwnerName: (cust.ownerName || '').slice(0, 200),
          customerPhone: (cust.routePhone || cust.phone || '').slice(0, 64),
          customerAddress: (cust.routeAddress || cust.region || '').slice(0, 300),
          routePath: (cust.routePath || '').slice(0, 200),
          routeDelegateName: (cust.routeDelegateName || '').slice(0, 160),
          rentAmount: validation.amount,
          durationMonths: YOGURT_RENT_DURATION_MONTHS,
          minMonthlyWeightKg: YOGURT_MIN_MONTHLY_WEIGHT_KG,
          yogurtSoldWeightKgSnapshot: liveSummary.totalWeightKg,
          payoutEligible: liveSummary.isPayoutEligible,
          monthString: cleanMonth,
          notes: editNotes.trim().slice(0, 500),
          adminNote: editAdminNote.trim().slice(0, 500),
          status: nextStatus,
          rejectionReason: nextStatus === 'rejected' ? editingRequest.rejectionReason || '' : '',
          reviewedBy: String(currentUser?.name || 'الأدمن').slice(0, 160),
          reviewedAt: new Date(now).toISOString().slice(0, 64),
          updatedAt: now,
        })
      );
      addToast({
        title: andApprove ? 'تم التعديل والموافقة' : 'تم حفظ التعديلات',
        message: `تم تحديث طلب ${cust.shopName} لشهر ${cleanMonth} (${formatWithCommas(validation.amount)} د.ع).`,
        type: 'success',
      });
      setEditingRequest(null);
    } catch (err) {
      logFirestoreErrorGracefully(err, 'edit yogurt_fridge_rentals');
      setEditError('حدث خطأ أثناء حفظ التعديلات.');
    } finally {
      setIsSavingEdit(false);
    }
  };

  const openRejectModal = (req: YogurtFridgeRentalRequest) => {
    setRejectingRequest(req);
    setRejectionReasonInput(req.rejectionReason || '');
  };

  const handleConfirmReject = async () => {
    if (!isStrictAdmin || !rejectingRequest) return;
    setIsSavingReject(true);
    try {
      const now = Date.now();
      await updateDoc(doc(db, 'yogurt_fridge_rentals', rejectingRequest.id), {
        status: 'rejected',
        rejectionReason: rejectionReasonInput.trim().slice(0, 400),
        reviewedBy: String(currentUser?.name || 'الأدمن').slice(0, 160),
        reviewedAt: new Date(now).toISOString().slice(0, 64),
        updatedAt: now,
      });
      addToast({
        title: 'تم رفض الطلب',
        message: `تم رفض طلب إيجار اللبن لزبون ${rejectingRequest.customerName}.`,
        type: 'info',
      });
      setRejectingRequest(null);
      setRejectionReasonInput('');
    } catch (err) {
      logFirestoreErrorGracefully(err, 'reject yogurt_fridge_rentals');
      addToast({
        title: 'تعذر رفض الطلب',
        message: 'حدث خطأ أثناء تحديث حالة الطلب.',
        type: 'reminder',
      });
    } finally {
      setIsSavingReject(false);
    }
  };

  const handleDeleteRequest = async (req: YogurtFridgeRentalRequest) => {
    if (!isStrictAdmin) return;

    setBusyActionId(req.id);
    try {
      await deleteDoc(doc(db, 'yogurt_fridge_rentals', req.id));
      setConfirmDeleteId(null);
      addToast({
        title: 'تم حذف الطلب',
        message: `تم إلغاء وحذف طلب ${req.customerName}.`,
        type: 'info',
      });
    } catch (err) {
      logFirestoreErrorGracefully(err, 'delete yogurt_fridge_rentals');
      addToast({
        title: 'تعذر الحذف',
        message: 'حدث خطأ أثناء حذف الطلب.',
        type: 'reminder',
      });
    } finally {
      setBusyActionId(null);
    }
  };

  const modalFilteredEligibleCustomers = useMemo(() => {
    const onlyDelegate = !isStrictAdmin || !eligibleModalShowAllForAdmin;
    return searchEligibleCustomers(
      eligibleModalFilter,
      enrichedEligibleCustomers,
      delegateMatchNames,
      isStrictAdmin ? undefined : currentDelegateCode,
      onlyDelegate
    );
  }, [
    eligibleModalFilter,
    enrichedEligibleCustomers,
    delegateMatchNames,
    isStrictAdmin,
    currentDelegateCode,
    eligibleModalShowAllForAdmin,
  ]);

  const filteredYogurtProducts = useMemo(() => {
    const q = normalizeRentalText(yogurtProductFilter);
    if (!q) return YOGURT_PRODUCTS;
    return YOGURT_PRODUCTS.filter((p) => {
      const hay = normalizeRentalText(`${p.productCode} ${p.productName} ${p.aliases.join(' ')}`);
      return hay.includes(q);
    });
  }, [yogurtProductFilter]);

  const renderRequestCard = (req: YogurtFridgeRentalRequest) => {
    const isBusy = busyActionId === req.id;
    const isConfirmingDelete = confirmDeleteId === req.id;
    const reqMonth = String(req.monthString || '').trim() || defaultMonthString;
    const liveSummary = getCustomerSummaryForMonth(req.customerCode, reqMonth);
    const createdStr = req.createdAt
      ? new Date(req.createdAt).toLocaleDateString('ar-IQ', {
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
        })
      : '';

    return (
      <div
        key={req.id}
        className={`p-4 rounded-2xl border transition-colors ${getStatusSurfaceClass(req.status)}`}
      >
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          {/* Primary Info */}
          <div className="space-y-2 min-w-0 flex-1">
            <div className="flex items-center flex-wrap gap-x-2 gap-y-1">
              <h4 className="text-sm sm:text-base font-black text-slate-900 dark:text-slate-100">
                {req.customerName}
              </h4>
              <span aria-hidden="true" className="text-slate-400">·</span>
              <span className="font-mono tabular-nums text-xs font-bold text-slate-600 dark:text-slate-300">
                {req.customerCode}
              </span>
              <span aria-hidden="true" className="text-slate-400">·</span>
              <span className="text-xs font-bold text-slate-600 dark:text-slate-300">
                {req.customerType}
              </span>
              <span aria-hidden="true" className="text-slate-400">·</span>
              <span className="text-xs font-black text-cyan-700 dark:text-cyan-400 tabular-nums">
                لمدة شهر واحد ({reqMonth})
              </span>
              <span aria-hidden="true" className="text-slate-400">·</span>
              <span className={`text-xs font-black ${getStatusTextClass(req.status)}`}>
                {STATUS_LABELS[req.status]}
              </span>
            </div>

            {/* Metadata row (unboxed clean typography) */}
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-slate-600 dark:text-slate-400">
              <span>المندوب: <strong className="text-slate-800 dark:text-slate-200">{req.delegateName}</strong></span>
              {req.customerOwnerName && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>المالك: {req.customerOwnerName}</span>
                </>
              )}
              {req.customerPhone && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums">{req.customerPhone}</span>
                </>
              )}
              {req.routePath && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>المسار: {req.routePath}</span>
                </>
              )}
              {req.customerAddress && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>العنوان: {req.customerAddress}</span>
                </>
              )}
              {createdStr && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums">{createdStr}</span>
                </>
              )}
            </div>

            {/* Monthly 100 kg Yogurt Qualification Progress Bar */}
            <div
              className={`p-2.5 rounded-xl border ${
                liveSummary.isPayoutEligible
                  ? 'bg-emerald-50/80 dark:bg-emerald-950/35 border-emerald-200 dark:border-emerald-800/60'
                  : isDarkMode
                  ? 'bg-slate-900/70 border-slate-800'
                  : 'bg-white/80 border-slate-200'
              }`}
            >
              <div className="flex items-center justify-between gap-2 text-xs mb-1.5 flex-wrap">
                <div className="flex items-center gap-1.5 font-black">
                  <Scale
                    className={`w-3.5 h-3.5 ${
                      liveSummary.isPayoutEligible
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-cyan-600 dark:text-cyan-400'
                    }`}
                  />
                  <span>مبيعات اللبن لشهر {reqMonth}:</span>
                  <span className="tabular-nums text-slate-900 dark:text-white">
                    {liveSummary.totalWeightKg.toFixed(1)} / {YOGURT_MIN_MONTHLY_WEIGHT_KG} كغم
                  </span>
                </div>
                <span
                  className={`text-[11px] font-black tabular-nums ${
                    liveSummary.isPayoutEligible
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : 'text-amber-700 dark:text-amber-400'
                  }`}
                >
                  {liveSummary.isPayoutEligible
                    ? '✓ مستحق لدفع الإيجار (تجاوز 200 كغم)'
                    : liveSummary.totalWeightKg === YOGURT_MIN_MONTHLY_WEIGHT_KG
                    ? 'وصل 200 كغم — يلزم تجاوز 200 كغم للاستحقاق'
                    : `متبقي ${(YOGURT_MIN_MONTHLY_WEIGHT_KG - liveSummary.totalWeightKg).toFixed(1)} كغم ثم التجاوز (> 200 كغم)`}
                </span>
              </div>

              <div className="w-full h-2 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all duration-300 ${
                    liveSummary.isPayoutEligible ? 'bg-emerald-500' : 'bg-cyan-500'
                  }`}
                  style={{ width: `${Math.min(100, liveSummary.progressPercent)}%` }}
                />
              </div>

              <div className="flex items-center justify-between gap-2 text-[11px] text-slate-600 dark:text-slate-400 mt-1.5 flex-wrap">
                <span>
                  أصناف اللبن المسحوبة (≥ 1 كارتون):{' '}
                  <strong className="tabular-nums text-slate-800 dark:text-slate-200">
                    {liveSummary.coveredOneCartonCount} / {liveSummary.totalYogurtProductsCount} صنف
                  </strong>
                </span>
                <span>شرط الباب: كل الأصناف ≥ 1 كارتون لمدة 1 شهر</span>
              </div>
            </div>

            {/* Route delegate comparison note */}
            {req.routeDelegateName &&
              !doesRouteBelongToDelegate(
                req.routeDelegateName,
                undefined,
                req.delegateName,
                req.delegateCode
              ) && (
                <p className="text-[11px] font-bold text-amber-700 dark:text-amber-300">
                  تنبيه المسارات: هذا المحل مسجل في المسارات على المندوب ({req.routeDelegateName})
                </p>
              )}

            {/* Agreement & notes */}
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              الشروط: لمدة 1 شهر فقط · باب ثلاجة خاص بمنتجات لبن كالة فقط (وإلا يُلغى الإيجار) · توفر كل الأصناف ≥ 1 كارتون · مبيعات &gt; 200 كغم/شهر
              {req.notes ? ` · ملاحظة المندوب: ${req.notes}` : ''}
            </p>

            {req.adminNote && (
              <p className="text-xs font-bold text-blue-700 dark:text-blue-300">
                ملاحظة الإدارة: {req.adminNote}
              </p>
            )}

            {req.status === 'rejected' && req.rejectionReason && (
              <p className="text-xs font-bold text-rose-700 dark:text-rose-300">
                سبب الرفض / الإلغاء: {req.rejectionReason}
              </p>
            )}
          </div>

          {/* Rent Amount + Action Buttons */}
          <div className="flex flex-col sm:flex-row lg:flex-col items-start sm:items-center lg:items-end justify-between gap-2.5 shrink-0">
            <div className="text-right lg:text-left">
              <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400 block">
                إيجار شهر واحد ({reqMonth})
              </span>
              <span className="text-base sm:text-lg font-black tabular-nums text-emerald-700 dark:text-emerald-400">
                {formatWithCommas(req.rentAmount)} د.ع
              </span>
              <span
                className={`text-[11px] font-black block ${
                  liveSummary.isPayoutEligible
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-amber-600 dark:text-amber-400'
                }`}
              >
                {liveSummary.isPayoutEligible ? 'مستحق الصرف الآن' : 'معلق لحين تجاوز 200 كغم'}
              </span>
            </div>

            <div className="flex items-center gap-1.5 flex-wrap">
              {isStrictAdmin && (
                <>
                  {req.status !== 'approved' && (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => handleApproveRequest(req)}
                      className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-black flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
                    >
                      <Check className="w-3.5 h-3.5" />
                      <span>موافقة</span>
                    </button>
                  )}

                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => openEditModal(req)}
                    className="px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-black flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                    <span>تعديل</span>
                  </button>

                  {req.status !== 'rejected' && (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => openRejectModal(req)}
                      className="px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-black flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
                    >
                      <XCircle className="w-3.5 h-3.5" />
                      <span>رفض / إلغاء</span>
                    </button>
                  )}
                </>
              )}

              {isStrictAdmin &&
                (isConfirmingDelete ? (
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => handleDeleteRequest(req)}
                      className="px-2.5 py-1.5 rounded-xl bg-rose-700 hover:bg-rose-600 text-white text-[11px] font-black cursor-pointer whitespace-nowrap shrink-0"
                    >
                      تأكيد الحذف
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(null)}
                      className="px-2 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 text-[11px] font-bold cursor-pointer whitespace-nowrap shrink-0"
                    >
                      إلغاء
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => setConfirmDeleteId(req.id)}
                    className="px-2.5 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 hover:bg-rose-50 dark:hover:bg-rose-950/40 text-slate-600 dark:text-slate-300 hover:text-rose-600 text-xs font-bold flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                    title="حذف السجل"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>حذف</span>
                  </button>
                ))}
            </div>
          </div>
        </div>
      </div>
    );
  };

  return (
    <section
      aria-label="طلبات إيجار ثلاجات اللبن"
      className={`rounded-3xl border shadow-sm p-4 sm:p-6 space-y-6 ${
        isDarkMode
          ? 'bg-slate-900 border-slate-800 text-slate-100'
          : 'bg-white border-slate-200 text-slate-900'
      }`}
    >
      {/* Section Header */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4 border-b pb-4 border-slate-200 dark:border-slate-800">
        <div className="flex items-start sm:items-center gap-3.5">
          <div className="w-12 h-12 rounded-2xl bg-cyan-600 text-white flex items-center justify-center shrink-0">
            <Snowflake className="w-6 h-6" />
          </div>
          <div className="space-y-1">
            <h2 className="text-lg sm:text-xl font-black text-slate-900 dark:text-slate-100">
              طلبات إيجار ثلاجات اللبن (باب كامل لشركة كالة)
            </h2>
            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400">
              مدة الإيجار <strong className="text-cyan-700 dark:text-cyan-400">1 شهر فقط</strong> · الإيجار من{' '}
              <span className="font-black tabular-nums text-emerald-700 dark:text-emerald-400">
                40,000
              </span>{' '}
              إلى{' '}
              <span className="font-black tabular-nums text-emerald-700 dark:text-emerald-400">
                50,000
              </span>{' '}
              د.ع · بشرط بيع{' '}
              <span className="font-black tabular-nums text-cyan-700 dark:text-cyan-400">
                أكثر من 200 كغم
              </span>{' '}
              من جميع أنواع اللبن للزبون خلال الشهر وتوفر كل الأصناف (≥ 1 كارتون للصنف) لمدة شهر في باب ثلاجة خاص بمنتجاتنا وإلا يُلغى الإيجار
            </p>
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
              <span>
                {isStrictAdmin
                  ? 'صلاحية الإدارة: مراجعة وتعديل وموافقة ورفض الطلبات'
                  : `المندوب: ${currentDelegateName}`}
              </span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">
                زبائن المسار المؤهلون: {delegateEligibleCustomers.length} من 22 زبون مفرد
              </span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">{monthPeriodInfo.label}</span>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start xl:self-auto">
          <button
            type="button"
            onClick={() => setShowYogurtProductsModal(true)}
            className="px-3.5 py-2 rounded-xl border border-cyan-300 dark:border-cyan-800 bg-cyan-50/70 dark:bg-cyan-950/30 hover:bg-cyan-100/70 dark:hover:bg-cyan-900/40 text-cyan-800 dark:text-cyan-300 text-xs font-black flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <Package className="w-4 h-4" />
            <span>منتجات اللبن ({YOGURT_PRODUCTS.length} صنف)</span>
          </button>

          <button
            type="button"
            onClick={() => setShowEligibleListModal(true)}
            className="px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-black flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <ListChecks className="w-4 h-4 text-cyan-600 dark:text-cyan-400" />
            <span>
              {isStrictAdmin
                ? `زبائن المسار المؤهلون (${delegateEligibleCustomers.length})`
                : `زبائنك المؤهلون (${delegateEligibleCustomers.length})`}
            </span>
          </button>

          <button
            type="button"
            onClick={loadArchivedEligibleSales}
            disabled={isLoadingArchivedSales}
            title="تحديث أوزان مبيعات اللبن الشهرية من الأرشيف"
            className="p-2 rounded-xl border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 transition-colors cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-4 h-4 ${isLoadingArchivedSales ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Fridge Arrangement Guide (Planogram) */}
      <div
        className={`rounded-2xl border p-4 sm:p-5 ${
          isDarkMode ? 'bg-slate-950/50 border-slate-800' : 'bg-slate-50/70 border-slate-200'
        }`}
        dir="rtl"
      >
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-center">
          {/* Instructions */}
          <div className="lg:col-span-7 space-y-3 min-w-0">
            <div className="space-y-1">
              <h3 className="text-sm sm:text-base font-black text-slate-900 dark:text-white">
                دليل ترتيب باب الثلاجة المعتمد (شركة كالة · 9 SKUs)
              </h3>
              <p className="text-xs sm:text-[13px] text-slate-600 dark:text-slate-400 leading-relaxed">
                يرجى توجيه صاحب المحل وترتيب منتجات شركة كالة داخل باب الثلاجة المخصص تماماً كما هو موضّح في الصورة المرجعية لضمان ظهور جميع الأصناف بشكل منظم واستيفاء شرط الإيجار الشهري.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-5 gap-y-2 text-xs text-slate-700 dark:text-slate-300 pt-1 border-t border-slate-200 dark:border-slate-800">
              <div className="flex items-start gap-2">
                <span className="font-black text-cyan-700 dark:text-cyan-400 tabular-nums shrink-0">01.</span>
                <span><strong className="font-bold text-slate-900 dark:text-white">الرف العلوي:</strong> لبنة كالة بمقاساتها</span>
              </div>
              <div className="flex items-start gap-2">
                <span className="font-black text-cyan-700 dark:text-cyan-400 tabular-nums shrink-0">02.</span>
                <span><strong className="font-bold text-slate-900 dark:text-white">الرف الثاني:</strong> زبادي سفن ومنتجات النكهات</span>
              </div>
              <div className="flex items-start gap-2">
                <span className="font-black text-cyan-700 dark:text-cyan-400 tabular-nums shrink-0">03.</span>
                <span><strong className="font-bold text-slate-900 dark:text-white">الرف الثالث:</strong> زبادي فريش (Fresh) والعبوات المتوسطة والصغيرة</span>
              </div>
              <div className="flex items-start gap-2">
                <span className="font-black text-cyan-700 dark:text-cyan-400 tabular-nums shrink-0">04.</span>
                <span><strong className="font-bold text-slate-900 dark:text-white">الرف السفلي:</strong> السطول والعبوات الكبيرة (سفن وقليل الدسم)</span>
              </div>
            </div>

            <div className="pt-1 flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => setShowPlanogramModal(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 dark:bg-slate-100 dark:hover:bg-white text-white dark:text-slate-900 text-xs font-bold transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <ZoomIn className="w-3.5 h-3.5" />
                <span>تكبير صورة الترتيب</span>
              </button>
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                اضغط على الصورة لعرضها بالحجم الكامل
              </span>
            </div>
          </div>

          {/* Reference Image */}
          <div className="lg:col-span-5">
            {planogramImageFailed ? (
              <div className="w-full min-h-[220px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 flex flex-col items-center justify-center gap-2 p-6 text-center">
                <Snowflake className="w-8 h-8 text-cyan-600 dark:text-cyan-400" />
                <p className="text-xs font-bold text-slate-700 dark:text-slate-300">
                  صورة ترتيب باب الثلاجة المعتمد (شركة كالة — 9 SKUs)
                </p>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setShowPlanogramModal(true)}
                className="group relative block w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white p-2 overflow-hidden cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500"
                title="اضغط لتكبير صورة ترتيب الثلاجة"
              >
                <img
                  src="/assets/aistudio/image_6738a257.png"
                  alt="دليل ترتيب باب ثلاجة ألبان شركة كالة المعتمد (9 SKUs)"
                  referrerPolicy="no-referrer"
                  onError={() => setPlanogramImageFailed(true)}
                  className="w-full max-h-[300px] sm:max-h-[340px] object-contain mx-auto transition-transform duration-200 group-hover:scale-[1.02]"
                />
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Request Submission Form */}
      <form
        onSubmit={handleSubmitRequest}
        className={`p-4 sm:p-5 rounded-2xl border space-y-4 ${
          isDarkMode ? 'bg-slate-950/60 border-slate-800' : 'bg-slate-50/80 border-slate-200'
        }`}
      >
        <div className="flex items-center justify-between flex-wrap gap-2">
          <h3 className="text-sm sm:text-base font-black text-slate-900 dark:text-slate-100">
            تقديم طلب إيجار لبن جديد (عقد لمدة شهر واحد فقط)
          </h3>
          <span className="text-xs font-bold text-slate-500 dark:text-slate-400">
            اكتب اسم المحل ليتم اقتراحه تلقائياً من مسارات المندوب والزبائن المحددين فقط
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
          {/* Delegate Field */}
          <div className="md:col-span-3 space-y-1.5">
            <label className="block text-xs font-black text-slate-700 dark:text-slate-300">
              المندوب الطالب للإيجار
            </label>
            {isStrictAdmin ? (
              <select
                value={effectiveFormDelegateName}
                onChange={(e) => {
                  setFormDelegateName(e.target.value);
                  setSelectedCustomerCode('');
                  setShopSearchQuery('');
                  setFormError(null);
                }}
                className={`w-full px-3 py-2.5 rounded-xl border text-xs font-bold outline-none focus-visible:ring-2 focus-visible:ring-cyan-500 ${
                  isDarkMode
                    ? 'bg-slate-900 border-slate-700 text-slate-100'
                    : 'bg-white border-slate-300 text-slate-900'
                }`}
              >
                {activeDelegates.map((del) => (
                  <option key={del} value={del}>
                    {del}
                  </option>
                ))}
              </select>
            ) : (
              <div
                className={`w-full px-3 py-2.5 rounded-xl border text-xs font-black flex items-center gap-2 ${
                  isDarkMode
                    ? 'bg-slate-900 border-slate-800 text-slate-200'
                    : 'bg-white border-slate-200 text-slate-800'
                }`}
              >
                <User className="w-4 h-4 text-cyan-600 dark:text-cyan-400 shrink-0" />
                <span className="truncate">{currentDelegateName || 'المندوب'}</span>
              </div>
            )}
          </div>

          {/* 1-Month Period Field */}
          <div className="md:col-span-3 space-y-1.5">
            <label
              htmlFor="yogurt-rental-month"
              className="block text-xs font-black text-slate-700 dark:text-slate-300"
            >
              شهر الإيجار (لمدة 1 شهر فقط)
            </label>
            <div className="relative">
              <Calendar className="w-4 h-4 text-cyan-600 dark:text-cyan-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="yogurt-rental-month"
                type="month"
                value={selectedMonth}
                onChange={(e) => {
                  if (e.target.value) setSelectedMonth(e.target.value);
                  setFormError(null);
                }}
                className={`w-full pr-9 pl-3 py-2.5 rounded-xl border text-xs font-black tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-cyan-500 ${
                  isDarkMode
                    ? 'bg-slate-900 border-slate-700 text-white'
                    : 'bg-white border-slate-300 text-slate-900'
                }`}
              />
            </div>
          </div>

          {/* Shop Autocomplete Input */}
          <div className="md:col-span-6 space-y-1.5 relative" ref={dropdownContainerRef}>
            <label
              htmlFor="yogurt-shop-search"
              className="block text-xs font-black text-slate-700 dark:text-slate-300"
            >
              اسم المحل أو الكود أو الهاتف (من مسارات المندوب فقط)
            </label>
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="yogurt-shop-search"
                type="text"
                value={shopSearchQuery}
                onFocus={() => setIsDropdownOpen(true)}
                onChange={(e) => {
                  const val = e.target.value;
                  setShopSearchQuery(val);
                  setIsDropdownOpen(true);
                  if (
                    selectedCustomer &&
                    normalizeRentalText(val) !== normalizeRentalText(selectedCustomer.shopName)
                  ) {
                    setSelectedCustomerCode('');
                  }
                }}
                placeholder="اكتب اسم المحل مثل: براد الخيرات، ماركت الفاتح، مول القادسية..."
                className={`w-full pr-9 pl-10 py-2.5 rounded-xl border text-xs sm:text-sm font-bold outline-none focus-visible:ring-2 focus-visible:ring-cyan-500 ${
                  isDarkMode
                    ? 'bg-slate-900 border-slate-700 text-white placeholder:text-slate-500'
                    : 'bg-white border-slate-300 text-slate-900 placeholder:text-slate-400'
                }`}
              />
              {shopSearchQuery ? (
                <button
                  type="button"
                  onClick={() => {
                    setShopSearchQuery('');
                    setSelectedCustomerCode('');
                    setIsDropdownOpen(true);
                  }}
                  aria-label="مسح البحث"
                  className="p-1 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 absolute left-2.5 top-1/2 -translate-y-1/2 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              ) : (
                <ChevronDown className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              )}
            </div>

            {/* Autocomplete Dropdown Suggestions */}
            {isDropdownOpen && (
              <div
                className={`absolute left-0 right-0 z-40 mt-1 max-h-80 overflow-y-auto rounded-2xl border shadow-xl divide-y ${
                  isDarkMode
                    ? 'bg-slate-900 border-slate-700 divide-slate-800'
                    : 'bg-white border-slate-200 divide-slate-100'
                }`}
              >
                {suggestedEligibleCustomers.length > 0 ? (
                  suggestedEligibleCustomers.map((cust) => {
                    const isMineInRoute = cust.belongsToDelegate;
                    const isSelected = selectedCustomerCode === cust.customerCode;
                    const custSummary = getCustomerSummaryForMonth(cust.customerCode, selectedMonth);

                    return (
                      <button
                        key={cust.customerCode}
                        type="button"
                        onClick={() => handleSelectEligibleCustomer(cust)}
                        className={`w-full text-right p-3 transition-colors cursor-pointer flex flex-col gap-1 ${
                          isSelected
                            ? isDarkMode
                              ? 'bg-cyan-950/60'
                              : 'bg-cyan-50'
                            : isDarkMode
                            ? 'hover:bg-slate-800/80'
                            : 'hover:bg-slate-50'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs sm:text-sm font-black text-slate-900 dark:text-slate-100">
                            {cust.shopName}
                          </span>
                          <span className="font-mono tabular-nums text-[11px] font-bold text-slate-500 dark:text-slate-400">
                            {cust.customerCode} · مفرد
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                          {cust.ownerName && <span>المالك: {cust.ownerName}</span>}
                          {(cust.routePhone || cust.phone) && (
                            <>
                              {cust.ownerName && <span aria-hidden="true">·</span>}
                              <span className="font-mono tabular-nums">
                                {cust.routePhone || cust.phone}
                              </span>
                            </>
                          )}
                          {cust.routePath && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span>المسار: {cust.routePath}</span>
                            </>
                          )}
                          {cust.routeDelegateName && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span
                                className={
                                  isMineInRoute
                                    ? 'font-black text-emerald-600 dark:text-emerald-400'
                                    : 'font-bold text-amber-600 dark:text-amber-400'
                                }
                              >
                                ضمن مساراتك ({cust.routeDelegateName})
                              </span>
                            </>
                          )}
                          <span aria-hidden="true">·</span>
                          <span
                            className={`font-black tabular-nums ${
                              custSummary.isPayoutEligible
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-cyan-700 dark:text-cyan-400'
                            }`}
                          >
                            لبن {selectedMonth}: {custSummary.totalWeightKg.toFixed(1)} / &gt;200 كغم
                            {custSummary.isPayoutEligible ? ' (مستحق للصرف ✓)' : ''}
                          </span>
                        </div>
                      </button>
                    );
                  })
                ) : (
                  <div className="p-3 text-xs font-bold text-slate-500 dark:text-slate-400 text-center">
                    لا توجد محلات مطابقة ضمن مسارات المندوب ({effectiveFormDelegateName}) وقائمة الزبائن المحددين (22 زبون مفرد).
                  </div>
                )}

                {/* Non-eligible Route Matches Informational Notice (within delegate's routes only) */}
                {nonEligibleRouteMatches.length > 0 && (
                  <div
                    className={`p-3 space-y-1.5 ${
                      isDarkMode ? 'bg-slate-950/80' : 'bg-slate-50'
                    }`}
                  >
                    <p className="text-[11px] font-black text-slate-500 dark:text-slate-400">
                      محلات أخرى ضمن مسارات المندوب (غير مشمولة في قائمة إيجار اللبن المحددة):
                    </p>
                    {nonEligibleRouteMatches.map((r) => (
                      <div
                        key={r.id || r.customerCode}
                        className="text-[11px] text-slate-400 dark:text-slate-500 flex items-center justify-between gap-2"
                      >
                        <span className="truncate">
                          {r.customerName} ({r.customerType || 'غير محدد'}) · {r.path || r.delegateName}
                        </span>
                        <span className="font-mono tabular-nums shrink-0">{r.customerCode}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Selected Customer Route & 100 kg Yogurt Qualification Card */}
        {selectedCustomer && selectedCustomerMonthlySummary && (
          <div
            className={`p-4 rounded-xl border space-y-3 ${
              isDarkMode
                ? 'bg-slate-900 border-cyan-800/60'
                : 'bg-white border-cyan-200'
            }`}
          >
            <div className="flex items-center justify-between flex-wrap gap-2">
              <div className="flex items-center gap-2">
                <Store className="w-4 h-4 text-cyan-600 dark:text-cyan-400 shrink-0" />
                <span className="text-xs sm:text-sm font-black text-slate-900 dark:text-slate-100">
                  {selectedCustomer.shopName}
                </span>
                <span className="text-xs text-slate-400">·</span>
                <span className="text-xs font-bold text-emerald-600 dark:text-emerald-400">
                  زبون مفرد مؤهل
                </span>
              </div>
              <span className="font-mono tabular-nums text-xs font-black text-slate-600 dark:text-slate-300">
                كود: {selectedCustomer.customerCode}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 text-xs text-slate-600 dark:text-slate-300">
              <div className="flex items-center gap-1.5">
                <User className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                <span>
                  المالك: <strong>{selectedCustomer.ownerName || 'غير مسجل'}</strong>
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                <Phone className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                <span className="font-mono tabular-nums">
                  {selectedCustomer.routePhone || selectedCustomer.phone || 'بدون رقم'}
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                <span>
                  المسار: <strong>{selectedCustomer.routePath || 'تكريت'}</strong>
                  {selectedCustomer.routeAddress ? ` · ${selectedCustomer.routeAddress}` : ''}
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                <Users className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                <span>
                  المسارات:{' '}
                  <strong>{selectedCustomer.routeDelegateName || 'غير مربوط بمسار بعد'}</strong>
                </span>
              </div>
            </div>

            {/* Live 100 kg Yogurt Monthly Sales Progress */}
            <div
              className={`p-3 rounded-xl border space-y-2 ${
                selectedCustomerMonthlySummary.isPayoutEligible
                  ? 'bg-emerald-50/80 dark:bg-emerald-950/35 border-emerald-200 dark:border-emerald-800/70'
                  : isDarkMode
                  ? 'bg-slate-950/60 border-slate-800'
                  : 'bg-slate-50 border-slate-200'
              }`}
            >
              <div className="flex items-center justify-between flex-wrap gap-2 text-xs">
                <div className="flex items-center gap-1.5 font-black">
                  <Scale className="w-4 h-4 text-cyan-600 dark:text-cyan-400 shrink-0" />
                  <span>
                    تحقيق شرط &gt; 200 كغم لبن (شهر {selectedMonth}):
                  </span>
                  <span className="tabular-nums text-sm text-slate-900 dark:text-white">
                    {selectedCustomerMonthlySummary.totalWeightKg.toFixed(1)} / &gt;{YOGURT_MIN_MONTHLY_WEIGHT_KG} كغم
                  </span>
                </div>
                <span
                  className={`font-black tabular-nums ${
                    selectedCustomerMonthlySummary.isPayoutEligible
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : 'text-amber-700 dark:text-amber-400'
                  }`}
                >
                  {selectedCustomerMonthlySummary.isPayoutEligible
                    ? '✓ الزبون تجاوز 200 كغم ومستحق لدفع الإيجار'
                    : selectedCustomerMonthlySummary.totalWeightKg === YOGURT_MIN_MONTHLY_WEIGHT_KG
                    ? 'وصل 200 كغم — يلزم تجاوز 200 كغم للاستحقاق'
                    : `متبقي ${selectedCustomerMonthlySummary.remainingWeightKg.toFixed(1)} كغم ثم التجاوز (> 200 كغم)`}
                </span>
              </div>

              <div className="w-full h-2.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all duration-300 ${
                    selectedCustomerMonthlySummary.isPayoutEligible ? 'bg-emerald-500' : 'bg-cyan-500'
                  }`}
                  style={{
                    width: `${Math.min(100, selectedCustomerMonthlySummary.progressPercent)}%`,
                  }}
                />
              </div>

              <div className="text-[11px] font-bold text-slate-600 dark:text-slate-300 flex items-center justify-between flex-wrap gap-2">
                <span>
                  الأصناف المتوفرة/المسحوبة (≥ 1 كارتون للصنف):{' '}
                  <strong className="tabular-nums text-cyan-700 dark:text-cyan-400">
                    {selectedCustomerMonthlySummary.coveredOneCartonCount} / {selectedCustomerMonthlySummary.totalYogurtProductsCount} صنف
                  </strong>
                </span>
                <span className="text-amber-700 dark:text-amber-300">
                  يلزم توفر كل الأصناف (≥ 1 كارتون) طوال الشهر في باب خاص بمنتجاتنا وإلا يُلغى الإيجار
                </span>
              </div>

              {selectedCustomerMonthlySummary.productsBreakdown.length > 0 ? (
                <div className="text-[11px] text-slate-600 dark:text-slate-400 flex flex-wrap gap-x-3 gap-y-1">
                  <span className="font-bold">تفاصيل مبيعات اللبن في {selectedMonth}:</span>
                  {selectedCustomerMonthlySummary.productsBreakdown.slice(0, 8).map((item) => (
                    <span key={item.productCode} className="tabular-nums">
                      {item.productName}: <strong>{item.totalWeightKg} كغم</strong> ({item.cartonsSold} كارتون)
                    </span>
                  ))}
                </div>
              ) : (
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  لا توجد فواتير لبن مسجلة لهذا الزبون في شهر {selectedMonth} حتى الآن (يمكن تقديم الطلب وسيتم احتساب الوزن والكراتين تلقائياً عند تسجيل المبيعات).
                </p>
              )}
            </div>
          </div>
        )}

        {/* Rent Amount + Notes Row */}
        <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-start">
          <div className="md:col-span-5 space-y-2">
            <label
              htmlFor="yogurt-rent-amount"
              className="block text-xs font-black text-slate-700 dark:text-slate-300"
            >
              قيمة الإيجار المطلوبة لشهر واحد (من 40,000 إلى 50,000 د.ع)
            </label>
            <div className="flex items-center gap-2">
              <input
                id="yogurt-rent-amount"
                type="number"
                min={YOGURT_RENT_MIN_IQD}
                max={YOGURT_RENT_MAX_IQD}
                step={1000}
                value={rentAmountInput}
                onChange={(e) => {
                  setRentAmountInput(e.target.value);
                  setFormError(null);
                }}
                className={`w-full px-3 py-2.5 rounded-xl border text-sm font-black tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-cyan-500 ${
                  isDarkMode
                    ? 'bg-slate-900 border-slate-700 text-white'
                    : 'bg-white border-slate-300 text-slate-900'
                }`}
              />
              <span className="text-xs font-black text-slate-500 dark:text-slate-400 shrink-0">
                د.ع
              </span>
            </div>

            <div className="flex items-center gap-1.5 flex-wrap">
              {YOGURT_RENT_PRESETS_IQD.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => {
                    setRentAmountInput(String(preset));
                    setFormError(null);
                  }}
                  className={`px-3 py-1 rounded-lg border text-xs font-black tabular-nums transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    Number(rentAmountInput) === preset
                      ? 'bg-cyan-600 border-cyan-600 text-white'
                      : isDarkMode
                      ? 'bg-slate-900 border-slate-700 text-slate-300 hover:bg-slate-800'
                      : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  {formatWithCommas(preset)} د.ع
                </button>
              ))}
            </div>

            {!rentValidation.valid && rentAmountInput !== '' && (
              <p className="text-[11px] font-bold text-rose-600 dark:text-rose-400">
                {rentValidation.error}
              </p>
            )}
          </div>

          <div className="md:col-span-7 space-y-2">
            <label
              htmlFor="yogurt-rent-notes"
              className="block text-xs font-black text-slate-700 dark:text-slate-300"
            >
              تفاصيل إضافية أو ملاحظات حول الثلاجة والموقع (اختياري)
            </label>
            <textarea
              id="yogurt-rent-notes"
              rows={2}
              value={notesInput}
              onChange={(e) => setNotesInput(e.target.value)}
              maxLength={500}
              placeholder="مثال: باب الثلاجة الأمامي بالكامل لمنتجات لبن كالة لمدة شهر واحد..."
              className={`w-full px-3 py-2 rounded-xl border text-xs font-bold outline-none focus-visible:ring-2 focus-visible:ring-cyan-500 ${
                isDarkMode
                  ? 'bg-slate-900 border-slate-700 text-white placeholder:text-slate-500'
                  : 'bg-white border-slate-300 text-slate-900 placeholder:text-slate-400'
              }`}
            />
          </div>
        </div>

        {/* Exclusivity Confirmation + Submit */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t border-slate-200 dark:border-slate-800">
          <label className="flex items-start gap-2.5 text-xs font-bold text-slate-700 dark:text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={exclusivityAgreed}
              onChange={(e) => {
                setExclusivityAgreed(e.target.checked);
                setFormError(null);
              }}
              className="w-4 h-4 mt-0.5 accent-cyan-600 cursor-pointer shrink-0"
            />
            <span>
              أؤكد أن الإيجار لمدة <strong>شهر واحد فقط ({selectedMonth})</strong> على{' '}
              <strong>باب ثلاجة خاص بمنتجاتنا فقط</strong> مع توفر كل أصناف اللبن بما لا يقل عن{' '}
              <strong>1 كارتون لكل صنف</strong> طوال الشهر (وإلا <strong>يُلغى الإيجار</strong>)، وبشرط تجاوز مبيعات اللبن{' '}
              <strong>200 كغم شهرياً</strong> لاستحقاق دفع الإيجار.
            </span>
          </label>

          <button
            type="submit"
            disabled={isSubmitting}
            className="px-5 py-2.5 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white text-xs sm:text-sm font-black shadow-sm flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <CheckCircle2 className="w-4 h-4" />
            <span>{isSubmitting ? 'جاري إرسال الطلب...' : 'إرسال طلب الإيجار (شهر واحد)'}</span>
          </button>
        </div>

        {formError && (
          <div className="p-3 rounded-xl border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 text-xs font-bold flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{formError}</span>
          </div>
        )}
      </form>

      {/* Summary KPIs Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div
          className={`p-3.5 rounded-xl border ${
            isDarkMode ? 'bg-slate-950/60 border-slate-800' : 'bg-slate-50 border-slate-200'
          }`}
        >
          <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400 block">
            {isStrictAdmin ? 'إجمالي الطلبات' : 'إجمالي طلباتك'}
          </span>
          <span className="text-lg font-black tabular-nums text-slate-900 dark:text-slate-100">
            {summaryStats.total}
          </span>
          <span className="text-[11px] font-bold text-amber-600 dark:text-amber-400 block tabular-nums">
            قيد المراجعة: {summaryStats.pending}
          </span>
        </div>

        <div
          className={`p-3.5 rounded-xl border ${
            isDarkMode ? 'bg-slate-950/60 border-slate-800' : 'bg-slate-50 border-slate-200'
          }`}
        >
          <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400 block">
            طلبات موافق عليها (شهر واحد)
          </span>
          <span className="text-lg font-black tabular-nums text-emerald-600 dark:text-emerald-400">
            {summaryStats.approved}
          </span>
          <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400 block tabular-nums">
            إجمالي: {formatWithCommas(summaryStats.approvedTotalIqd)} د.ع
          </span>
        </div>

        <div
          className={`p-3.5 rounded-xl border ${
            isDarkMode ? 'bg-slate-950/60 border-slate-800' : 'bg-slate-50 border-slate-200'
          }`}
        >
          <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400 block">
            مستحقة للدفع (&gt; 200 كغم لبن)
          </span>
          <span className="text-lg font-black tabular-nums text-cyan-600 dark:text-cyan-400">
            {summaryStats.payoutEligibleApproved}
          </span>
          <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400 block tabular-nums">
            من أصل {summaryStats.approved} موافقة
          </span>
        </div>

        <div
          className={`p-3.5 rounded-xl border ${
            isDarkMode ? 'bg-slate-950/60 border-slate-800' : 'bg-slate-50 border-slate-200'
          }`}
        >
          <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400 block">
            مبلغ الإيجار المستحق صرفه فعلياً
          </span>
          <span className="text-lg font-black tabular-nums text-emerald-600 dark:text-emerald-400">
            {formatWithCommas(summaryStats.payoutEligibleIqd)} د.ع
          </span>
          <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400 block">
            بعد تجاوز 200 كغم شهرياً
          </span>
        </div>
      </div>

      {/* Filters Toolbar */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex items-center gap-1.5 flex-wrap">
          {(['all', 'pending', 'approved', 'rejected'] as const).map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`px-3 py-1.5 rounded-lg text-xs font-black transition-colors cursor-pointer whitespace-nowrap shrink-0 border ${
                statusFilter === st
                  ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 border-slate-900 dark:border-slate-100'
                  : isDarkMode
                  ? 'bg-slate-950 border-slate-800 text-slate-300 hover:bg-slate-800'
                  : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
              }`}
            >
              {st === 'all' ? 'الكل' : STATUS_LABELS[st]}
            </button>
          ))}

          <span className="mx-1 text-slate-300 dark:text-slate-700">|</span>

          <button
            type="button"
            onClick={() => setFilterByMonth('selected')}
            className={`px-3 py-1.5 rounded-lg text-xs font-black transition-colors cursor-pointer whitespace-nowrap shrink-0 border tabular-nums ${
              filterByMonth === 'selected'
                ? 'bg-cyan-600 border-cyan-600 text-white'
                : isDarkMode
                ? 'bg-slate-950 border-slate-800 text-slate-300 hover:bg-slate-800'
                : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
            }`}
          >
            شهر {selectedMonth}
          </button>
          <button
            type="button"
            onClick={() => setFilterByMonth('all')}
            className={`px-3 py-1.5 rounded-lg text-xs font-black transition-colors cursor-pointer whitespace-nowrap shrink-0 border ${
              filterByMonth === 'all'
                ? 'bg-cyan-600 border-cyan-600 text-white'
                : isDarkMode
                ? 'bg-slate-950 border-slate-800 text-slate-300 hover:bg-slate-800'
                : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
            }`}
          >
            كل الأشهر
          </button>
        </div>

        {isStrictAdmin && (
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={adminDelegateFilter}
              onChange={(e) => setAdminDelegateFilter(e.target.value)}
              className={`px-3 py-1.5 rounded-lg border text-xs font-bold outline-none ${
                isDarkMode
                  ? 'bg-slate-950 border-slate-800 text-slate-200'
                  : 'bg-white border-slate-200 text-slate-700'
              }`}
            >
              <option value="all">جميع المندوبين</option>
              {adminDistinctDelegates.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>

            <input
              type="text"
              value={adminSearchFilter}
              onChange={(e) => setAdminSearchFilter(e.target.value)}
              placeholder="بحث باسم المحل أو الكود أو المندوب..."
              className={`px-3 py-1.5 rounded-lg border text-xs font-bold outline-none min-w-[200px] ${
                isDarkMode
                  ? 'bg-slate-950 border-slate-800 text-white placeholder:text-slate-500'
                  : 'bg-white border-slate-200 text-slate-900 placeholder:text-slate-400'
              }`}
            />

            <button
              type="button"
              onClick={() => setAdminGroupedByDelegate((prev) => !prev)}
              className={`px-3 py-1.5 rounded-lg border text-xs font-black transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                adminGroupedByDelegate
                  ? 'bg-cyan-600 border-cyan-600 text-white'
                  : isDarkMode
                  ? 'bg-slate-950 border-slate-800 text-slate-300'
                  : 'bg-white border-slate-200 text-slate-700'
              }`}
            >
              {adminGroupedByDelegate ? 'مقسم حسب المندوب' : 'عرض قائمة موحدة'}
            </button>
          </div>
        )}
      </div>

      {/* Requests List */}
      {isLoadingRequests ? (
        <div className="space-y-3">
          {[1, 2].map((n) => (
            <div
              key={n}
              className={`h-24 rounded-2xl border animate-pulse ${
                isDarkMode ? 'bg-slate-950/60 border-slate-800' : 'bg-slate-50 border-slate-200'
              }`}
            />
          ))}
        </div>
      ) : loadError ? (
        <div className="p-4 rounded-2xl border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/30 text-xs font-bold text-rose-700 dark:text-rose-300">
          {loadError}
        </div>
      ) : filteredRequests.length === 0 ? (
        <div
          className={`p-8 rounded-2xl border text-center space-y-2 ${
            isDarkMode ? 'bg-slate-950/40 border-slate-800' : 'bg-slate-50/70 border-slate-200'
          }`}
        >
          <p className="text-sm font-black text-slate-700 dark:text-slate-300">
            {scopedRequests.length === 0
              ? isStrictAdmin
                ? `لا توجد طلبات إيجار ثلاجات لبن مسجلة${filterByMonth === 'selected' ? ` لشهر ${selectedMonth}` : ''} حتى الآن.`
                : `لم تقم بإرسال أي طلب إيجار لبن${filterByMonth === 'selected' ? ` لشهر ${selectedMonth}` : ''} حتى الآن.`
              : 'لا توجد طلبات مطابقة للتصفية الحالية.'}
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            اختر محلاً من مساراتك ضمن الزبائن المحددين (مدة الإيجار شهر واحد وبشرط بيع أكثر من 200 كغم لبن شهرياً وتوفر كل الأصناف ≥ 1 كارتون).
          </p>
        </div>
      ) : isStrictAdmin && adminGroupedByDelegate ? (
        <div className="space-y-5">
          {groupedByDelegate.map(([delName, delRequests]) => {
            const approvedCount = delRequests.filter((r) => r.status === 'approved').length;
            const eligibleSum = delRequests
              .filter(
                (r) =>
                  r.status === 'approved' &&
                  getCustomerSummaryForMonth(r.customerCode, r.monthString || defaultMonthString)
                    .isPayoutEligible
              )
              .reduce((s, r) => s + (Number(r.rentAmount) || 0), 0);

            return (
              <div key={delName} className="space-y-2.5">
                <div className="flex items-center justify-between flex-wrap gap-2 px-1">
                  <div className="flex items-center gap-2 text-xs sm:text-sm font-black text-slate-800 dark:text-slate-200">
                    <User className="w-4 h-4 text-cyan-600 dark:text-cyan-400" />
                    <span>المندوب: {delName}</span>
                  </div>
                  <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                    <span className="tabular-nums">{delRequests.length} طلب</span>
                    <span aria-hidden="true">·</span>
                    <span className="tabular-nums text-emerald-600 dark:text-emerald-400 font-bold">
                      موافق: {approvedCount} · مستحق للصرف: {formatWithCommas(eligibleSum)} د.ع
                    </span>
                  </div>
                </div>
                <div className="space-y-2.5">{delRequests.map((req) => renderRequestCard(req))}</div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="space-y-2.5">{filteredRequests.map((req) => renderRequestCard(req))}</div>
      )}

      {/* Modal: 21 Official Yogurt Products */}
      {showYogurtProductsModal && (
        <div
          className="fixed inset-0 z-[265] flex items-center justify-center p-3 sm:p-4 bg-black/60 backdrop-blur-xs"
          onClick={() => setShowYogurtProductsModal(false)}
        >
          <div
            className={`w-full max-w-3xl max-h-[88vh] flex flex-col rounded-3xl border shadow-2xl ${
              isDarkMode
                ? 'bg-slate-900 border-slate-700 text-slate-100'
                : 'bg-white border-slate-200 text-slate-900'
            }`}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="p-4 sm:p-5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-black">
                  جميع منتجات اللبن المعتمدة ({YOGURT_PRODUCTS.length} منتج · ≥ 1 كارتون لكل صنف)
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  يجب توفر البضاعة من كل هذه الأصناف بما لا يقل عن 1 كارتون طوال الشهر، وتجاوز إجمالي المبيعات 200 كغم شهرياً للاستحقاق
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowYogurtProductsModal(false)}
                className="p-1.5 rounded-xl text-slate-400 hover:text-slate-600 dark:hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-4 border-b border-slate-200 dark:border-slate-800">
              <input
                type="text"
                value={yogurtProductFilter}
                onChange={(e) => setYogurtProductFilter(e.target.value)}
                placeholder="بحث باسم منتج اللبن أو الكود..."
                className={`w-full px-3 py-2 rounded-xl border text-xs font-bold outline-none ${
                  isDarkMode
                    ? 'bg-slate-950 border-slate-700 text-white'
                    : 'bg-slate-50 border-slate-300 text-slate-900'
                }`}
              />
            </div>

            <div className="overflow-y-auto p-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {filteredYogurtProducts.map((prod, idx) => (
                  <div
                    key={prod.productCode}
                    className={`p-3 rounded-xl border flex items-center justify-between gap-2 ${
                      isDarkMode
                        ? 'bg-slate-950/60 border-slate-800'
                        : 'bg-slate-50/70 border-slate-200'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="text-[11px] font-mono tabular-nums text-slate-400">
                          {String(idx + 1).padStart(2, '0')}.
                        </span>
                        <span className="text-xs sm:text-sm font-black truncate">
                          {prod.productName}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-2 mt-0.5 tabular-nums flex-wrap">
                        <span className="font-mono text-cyan-600 dark:text-cyan-400 font-bold">
                          {prod.productCode}
                        </span>
                        <span>·</span>
                        <span>التعبئة: {prod.unitsPerCarton} قطعة</span>
                        <span>·</span>
                        <span>الحد الأدنى: ≥ 1 كارتون ({(prod.unitsPerCarton * prod.pieceWeightKg).toFixed(2)} كغم)</span>
                      </div>
                    </div>
                    <span className="text-[11px] font-black text-emerald-600 dark:text-emerald-400 shrink-0">
                      {prod.categoryName}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Eligible B2C Customers */}
      {showEligibleListModal && (
        <div
          className="fixed inset-0 z-[260] flex items-center justify-center p-3 sm:p-4 bg-black/60 backdrop-blur-xs"
          onClick={() => setShowEligibleListModal(false)}
        >
          <div
            className={`w-full max-w-3xl max-h-[88vh] flex flex-col rounded-3xl border shadow-2xl ${
              isDarkMode
                ? 'bg-slate-900 border-slate-700 text-slate-100'
                : 'bg-white border-slate-200 text-slate-900'
            }`}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="p-4 sm:p-5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-black">
                  {isStrictAdmin && eligibleModalShowAllForAdmin
                    ? 'جميع الزبائن المحددين لإيجار ثلاجات اللبن (22 زبون مفرد)'
                    : `الزبائن المؤهلون ضمن مسارات ${effectiveFormDelegateName || 'المندوب'} (${delegateEligibleCustomers.length})`}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  اضغط على أي زبون من مسارات المندوب لاختياره مباشرة (معرضة مع مبيعات اللبن لشهر {selectedMonth})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowEligibleListModal(false)}
                className="p-1.5 rounded-xl text-slate-400 hover:text-slate-600 dark:hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-4 border-b border-slate-200 dark:border-slate-800 space-y-2.5">
              {isStrictAdmin && (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setEligibleModalShowAllForAdmin(false)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-black border cursor-pointer ${
                      !eligibleModalShowAllForAdmin
                        ? 'bg-cyan-600 border-cyan-600 text-white'
                        : isDarkMode
                        ? 'bg-slate-950 border-slate-700 text-slate-300'
                        : 'bg-white border-slate-300 text-slate-700'
                    }`}
                  >
                    مسارات {effectiveFormDelegateName || 'المندوب'} ({delegateEligibleCustomers.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setEligibleModalShowAllForAdmin(true)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-black border cursor-pointer ${
                      eligibleModalShowAllForAdmin
                        ? 'bg-cyan-600 border-cyan-600 text-white'
                        : isDarkMode
                        ? 'bg-slate-950 border-slate-700 text-slate-300'
                        : 'bg-white border-slate-300 text-slate-700'
                    }`}
                  >
                    كافة القائمة المحددة (22)
                  </button>
                </div>
              )}
              <input
                type="text"
                value={eligibleModalFilter}
                onChange={(e) => setEligibleModalFilter(e.target.value)}
                placeholder="تصفية بالاسم أو الكود أو المالك..."
                className={`w-full px-3 py-2 rounded-xl border text-xs font-bold outline-none ${
                  isDarkMode
                    ? 'bg-slate-950 border-slate-700 text-white'
                    : 'bg-slate-50 border-slate-300 text-slate-900'
                }`}
              />
            </div>

            <div className="overflow-y-auto p-4 space-y-2">
              {modalFilteredEligibleCustomers.length === 0 ? (
                <div className="p-6 text-center text-xs font-bold text-slate-500 dark:text-slate-400">
                  لا توجد محلات من قائمة الـ 22 زبوناً مسجلة ضمن مسارات هذا المندوب حالياً.
                </div>
              ) : (
                modalFilteredEligibleCustomers.map((cust, index) => {
                  const custSummary = getCustomerSummaryForMonth(cust.customerCode, selectedMonth);
                  return (
                    <button
                      key={cust.customerCode}
                      type="button"
                      disabled={isStrictAdmin && eligibleModalShowAllForAdmin && !cust.belongsToDelegate}
                      onClick={() => {
                        handleSelectEligibleCustomer(cust);
                        setShowEligibleListModal(false);
                      }}
                      className={`w-full text-right p-3 rounded-xl border transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-2 ${
                        cust.belongsToDelegate
                          ? isDarkMode
                            ? 'bg-slate-950/60 border-slate-800 hover:border-cyan-600 cursor-pointer'
                            : 'bg-slate-50/60 border-slate-200 hover:border-cyan-500 cursor-pointer'
                          : 'opacity-60 cursor-not-allowed border-slate-200 dark:border-slate-800'
                      }`}
                    >
                      <div className="space-y-0.5">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-xs font-mono tabular-nums text-slate-400">
                            {String(index + 1).padStart(2, '0')}.
                          </span>
                          <span className="text-sm font-black">{cust.shopName}</span>
                          <span className="text-xs text-slate-400">·</span>
                          <span className="font-mono tabular-nums text-xs font-bold text-cyan-600 dark:text-cyan-400">
                            {cust.customerCode}
                          </span>
                          <span className="text-xs text-slate-400">·</span>
                          <span className="text-xs font-bold text-emerald-600 dark:text-emerald-400">
                            مفرد
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 flex flex-wrap gap-x-2">
                          {cust.ownerName && <span>المالك: {cust.ownerName}</span>}
                          {(cust.routePhone || cust.phone) && (
                            <span className="font-mono tabular-nums">
                              {cust.routePhone || cust.phone}
                            </span>
                          )}
                          {cust.routeDelegateName && <span>المسارات: {cust.routeDelegateName}</span>}
                          {cust.routePath && <span>المسار: {cust.routePath}</span>}
                          <span
                            className={`font-black tabular-nums ${
                              custSummary.isPayoutEligible
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-cyan-700 dark:text-cyan-400'
                            }`}
                          >
                            لبن {selectedMonth}: {custSummary.totalWeightKg.toFixed(1)} / &gt;200 كغم · {custSummary.coveredOneCartonCount}/21 صنف ≥ 1 كارتون
                          </span>
                        </div>
                      </div>

                      <span className="text-xs font-black text-cyan-600 dark:text-cyan-400 whitespace-nowrap shrink-0">
                        {cust.belongsToDelegate ? 'اختيار المحل' : 'خارج مسارات المندوب'}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}

      {/* Admin Edit Modal */}
      {isStrictAdmin && editingRequest && (
        <div
          className="fixed inset-0 z-[270] flex items-center justify-center p-3 sm:p-4 bg-black/60 backdrop-blur-xs"
          onClick={() => setEditingRequest(null)}
        >
          <div
            className={`w-full max-w-lg rounded-3xl border shadow-2xl p-5 sm:p-6 space-y-4 max-h-[90vh] overflow-y-auto ${
              isDarkMode
                ? 'bg-slate-900 border-slate-700 text-slate-100'
                : 'bg-white border-slate-200 text-slate-900'
            }`}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b pb-3 border-slate-200 dark:border-slate-800">
              <div>
                <h3 className="text-base font-black">تعديل طلب إيجار ثلاجة اللبن (لمدة شهر واحد)</h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  تعديل المبلغ (40,000 - 50,000 د.ع) أو الشهر أو بيانات المحل والملاحظات
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingRequest(null)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-black mb-1">المندوب</label>
                  <select
                    value={editDelegateName}
                    onChange={(e) => setEditDelegateName(e.target.value)}
                    className={`w-full px-3 py-2 rounded-xl border text-xs font-bold outline-none ${
                      isDarkMode
                        ? 'bg-slate-950 border-slate-700 text-white'
                        : 'bg-slate-50 border-slate-300 text-slate-900'
                    }`}
                  >
                    {adminDistinctDelegates.map((d) => (
                      <option key={d} value={d}>
                        {d}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-black mb-1">شهر الإيجار (1 شهر فقط)</label>
                  <input
                    type="month"
                    value={editMonthString}
                    onChange={(e) => setEditMonthString(e.target.value)}
                    className={`w-full px-3 py-2 rounded-xl border text-xs font-bold tabular-nums outline-none ${
                      isDarkMode
                        ? 'bg-slate-950 border-slate-700 text-white'
                        : 'bg-slate-50 border-slate-300 text-slate-900'
                    }`}
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-black mb-1">الزبون (من القائمة المحددة مفرد)</label>
                <select
                  value={editCustomerCode}
                  onChange={(e) => setEditCustomerCode(e.target.value)}
                  className={`w-full px-3 py-2 rounded-xl border text-xs font-bold outline-none ${
                    isDarkMode
                      ? 'bg-slate-950 border-slate-700 text-white'
                      : 'bg-slate-50 border-slate-300 text-slate-900'
                  }`}
                >
                  {enrichedEligibleCustomers.map((c) => (
                    <option key={c.customerCode} value={c.customerCode}>
                      {c.shopName} ({c.customerCode})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-black mb-1">
                  قيمة الإيجار (من 40,000 إلى 50,000 د.ع)
                </label>
                <input
                  type="number"
                  min={YOGURT_RENT_MIN_IQD}
                  max={YOGURT_RENT_MAX_IQD}
                  step={1000}
                  value={editRentAmount}
                  onChange={(e) => {
                    setEditRentAmount(e.target.value);
                    setEditError(null);
                  }}
                  className={`w-full px-3 py-2 rounded-xl border text-sm font-black tabular-nums outline-none ${
                    isDarkMode
                      ? 'bg-slate-950 border-slate-700 text-white'
                      : 'bg-slate-50 border-slate-300 text-slate-900'
                  }`}
                />
                <div className="flex items-center gap-1.5 mt-2">
                  {YOGURT_RENT_PRESETS_IQD.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => {
                        setEditRentAmount(String(preset));
                        setEditError(null);
                      }}
                      className={`px-2.5 py-1 rounded-lg border text-xs font-black tabular-nums cursor-pointer ${
                        Number(editRentAmount) === preset
                          ? 'bg-cyan-600 border-cyan-600 text-white'
                          : isDarkMode
                          ? 'bg-slate-950 border-slate-700 text-slate-300'
                          : 'bg-white border-slate-300 text-slate-700'
                      }`}
                    >
                      {formatWithCommas(preset)} د.ع
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-xs font-black mb-1">حالة الطلب</label>
                <select
                  value={editStatus}
                  onChange={(e) => setEditStatus(e.target.value as YogurtRentalStatus)}
                  className={`w-full px-3 py-2 rounded-xl border text-xs font-bold outline-none ${
                    isDarkMode
                      ? 'bg-slate-950 border-slate-700 text-white'
                      : 'bg-slate-50 border-slate-300 text-slate-900'
                  }`}
                >
                  <option value="pending">قيد المراجعة</option>
                  <option value="approved">موافق عليه</option>
                  <option value="rejected">مرفوض</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-black mb-1">ملاحظة المندوب</label>
                <input
                  type="text"
                  value={editNotes}
                  onChange={(e) => setEditNotes(e.target.value)}
                  maxLength={500}
                  className={`w-full px-3 py-2 rounded-xl border text-xs font-bold outline-none ${
                    isDarkMode
                      ? 'bg-slate-950 border-slate-700 text-white'
                      : 'bg-slate-50 border-slate-300 text-slate-900'
                  }`}
                />
              </div>

              <div>
                <label className="block text-xs font-black mb-1">ملاحظة الإدارة للمندوب</label>
                <textarea
                  rows={2}
                  value={editAdminNote}
                  onChange={(e) => setEditAdminNote(e.target.value)}
                  maxLength={500}
                  placeholder="ملاحظة اختيارية من الأدمن..."
                  className={`w-full px-3 py-2 rounded-xl border text-xs font-bold outline-none ${
                    isDarkMode
                      ? 'bg-slate-950 border-slate-700 text-white'
                      : 'bg-slate-50 border-slate-300 text-slate-900'
                  }`}
                />
              </div>

              {editError && (
                <p className="text-xs font-bold text-rose-600 dark:text-rose-400">{editError}</p>
              )}
            </div>

            <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-200 dark:border-slate-800 flex-wrap">
              <button
                type="button"
                onClick={() => setEditingRequest(null)}
                className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="button"
                disabled={isSavingEdit}
                onClick={() => handleSaveEdit(false)}
                className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-black cursor-pointer disabled:opacity-50"
              >
                حفظ التعديل
              </button>
              <button
                type="button"
                disabled={isSavingEdit}
                onClick={() => handleSaveEdit(true)}
                className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-black cursor-pointer disabled:opacity-50"
              >
                حفظ وموافقة
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Admin Reject Modal */}
      {isStrictAdmin && rejectingRequest && (
        <div
          className="fixed inset-0 z-[270] flex items-center justify-center p-3 sm:p-4 bg-black/60 backdrop-blur-xs"
          onClick={() => setRejectingRequest(null)}
        >
          <div
            className={`w-full max-w-md rounded-3xl border shadow-2xl p-5 sm:p-6 space-y-4 ${
              isDarkMode
                ? 'bg-slate-900 border-slate-700 text-slate-100'
                : 'bg-white border-slate-200 text-slate-900'
            }`}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b pb-3 border-slate-200 dark:border-slate-800">
              <h3 className="text-base font-black text-rose-600 dark:text-rose-400">
                رفض / إلغاء إيجار ثلاجة اللبن
              </h3>
              <button
                type="button"
                onClick={() => setRejectingRequest(null)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="text-xs space-y-1">
              <p className="font-bold">
                المحل: <strong>{rejectingRequest.customerName}</strong> ({rejectingRequest.customerCode})
              </p>
              <p className="text-slate-500 dark:text-slate-400">
                المندوب: {rejectingRequest.delegateName} · المبلغ:{' '}
                {formatWithCommas(rejectingRequest.rentAmount)} د.ع
              </p>
            </div>

            <div className="space-y-2">
              <span className="block text-[11px] font-black text-slate-500 dark:text-slate-400">
                أسباب الإلغاء / الرفض السريعة:
              </span>
              <div className="flex flex-wrap gap-1.5">
                {[
                  'باب الثلاجة غير مخصص لمنتجاتنا فقط (يُلغى الإيجار)',
                  'عدم توفر البضاعة لمدة 1 شهر في باب الثلاجة',
                  'نقص في توفير كل الأصناف (أقل من 1 كارتون للصنف)',
                  'مبيعات اللبن لم تتجاوز 200 كغم في الشهر',
                ].map((reason) => (
                  <button
                    key={reason}
                    type="button"
                    onClick={() => setRejectionReasonInput(reason)}
                    className={`px-2.5 py-1 rounded-lg border text-[11px] font-bold cursor-pointer transition-colors ${
                      rejectionReasonInput === reason
                        ? 'bg-rose-600 border-rose-600 text-white'
                        : isDarkMode
                        ? 'bg-slate-950 border-slate-700 text-slate-300 hover:bg-slate-800'
                        : 'bg-slate-50 border-slate-300 text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    {reason}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="block text-xs font-black mb-1">سبب الرفض أو الإلغاء</label>
              <textarea
                rows={3}
                value={rejectionReasonInput}
                onChange={(e) => setRejectionReasonInput(e.target.value)}
                maxLength={400}
                placeholder="مثال: الباب غير مخصص لمنتجاتنا فقط أو لم تتوفر الأصناف (1 كارتون/صنف) أو لم يتجاوز 200 كغم..."
                className={`w-full px-3 py-2 rounded-xl border text-xs font-bold outline-none ${
                  isDarkMode
                    ? 'bg-slate-950 border-slate-700 text-white'
                    : 'bg-slate-50 border-slate-300 text-slate-900'
                }`}
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setRejectingRequest(null)}
                className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                تراجع
              </button>
              <button
                type="button"
                disabled={isSavingReject}
                onClick={handleConfirmReject}
                className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-black cursor-pointer disabled:opacity-50"
              >
                {isSavingReject ? 'جاري التنفيذ...' : 'تأكيد الرفض / الإلغاء'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Full-Size Fridge Planogram Modal */}
      {showPlanogramModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm"
          onClick={() => setShowPlanogramModal(false)}
          role="dialog"
          aria-modal="true"
          aria-label="صورة ترتيب باب ثلاجة شركة كالة بالحجم الكامل"
        >
          <div
            className={`relative w-full max-w-2xl max-h-[92vh] rounded-2xl border overflow-hidden flex flex-col ${
              isDarkMode ? 'bg-slate-900 border-slate-700 text-white' : 'bg-white border-slate-200 text-slate-900'
            }`}
            onClick={(e) => e.stopPropagation()}
            dir="rtl"
          >
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 shrink-0">
              <div className="min-w-0">
                <h3 className="text-sm sm:text-base font-black truncate">
                  الترتيب المعتمد لباب ثلاجة شركة كالة (9 SKUs)
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  التزم بهذا الترتيب عند عرض منتجات اللبن في الثلاجة المؤجرة
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowPlanogramModal(false)}
                className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer shrink-0"
                aria-label="إغلاق"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-3 sm:p-4 bg-white overflow-auto flex items-center justify-center">
              <img
                src="/assets/aistudio/image_6738a257.png"
                alt="الترتيب المعتمد لباب ثلاجة شركة كالة (9 SKUs)"
                referrerPolicy="no-referrer"
                className="max-h-[76vh] w-auto max-w-full object-contain mx-auto"
              />
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
