import React, { useState, useEffect, useMemo, useRef } from 'react';
import { useSales, getFixedDelegatePhone, DEFAULT_DELEGATE_ACCOUNTS_ENTITIES, mapDelegateName } from '../context/SalesContext';
import { db } from '../lib/firebase';
import { logFirestoreErrorGracefully, isGlobalQuotaExceeded, cleanFirestoreData } from '../lib/firestoreUtils';
import { collection, query, where, orderBy, limit, updateDoc, doc, writeBatch, getDocs, getDoc, setDoc, deleteDoc } from 'firebase/firestore';
import { safeOnSnapshot, sharedOnSnapshot } from '../lib/firestoreUtils';
import { RouteItem, DebtItem, SalesEntry, DamagedProductItem, DamagedProductStatus, CustomerInfoNote, CUSTOMER_INFO_OPTIONS, ShopLocationRecord, NewCustomerDefinition, UnsuccessfulVisit, EndOfDayUnvisitedShop, DailyUnvisitedSnapshot, ProteinProductRequest, ExpiredProductRequest, InvoiceLocationHistoryRecord } from '../types';
import { cleanNormalizedShopCode, getCanonicalShopLocationDocId, normalizeRepMatchKey } from '../lib/invoiceLocationCheckin';
import { csrfHeaders } from '../utils/csrf';
import { parseArabicDigits } from '../utils/numberUtils';
import { CheckCircle2, Circle, AlertCircle, AlertTriangle, ArrowUp, ArrowRight, Upload, CheckSquare, Square, ShoppingBag, MapPin, Phone, User, CreditCard, Save, Search, X, FileSpreadsheet, Download, Calendar, Users, XCircle, ChevronDown, ChevronUp, ChevronLeft, Clock, Pause, Play, MessageCircle, FileText, Trash2, Send, Plus, PlusCircle, Lock, Unlock, ShieldCheck, RotateCcw, Edit3, Navigation, Loader2, ExternalLink, Crosshair, Copy, Check, Store, PackagePlus, CalendarX2 } from 'lucide-react';
import { getFormattedWeekday, formatEnglishDate, formatEnglishDateTime } from '../utils/dateUtils';
import { getEffectiveRouteDay, isRouteOverrideActive, isStandaloneLocationExemptActive, isRouteLocationExempt, shiftCustomerRouteTemporarily, revertCustomerRouteOverride, toggleCustomerLocationExemption } from '../utils/routeUtils';
import {
  WeeklyClosingSchedule,
  createDefaultWeeklySchedule,
  parseClosingScheduleFromDoc,
  getEffectiveClosingForDate,
  formatClosingTime12hEn,
} from '../utils/closingSchedule';
import { SaladinFleetMap } from './SaladinFleetMap';
import { AdminUnifiedRoutesSection, UnifiedRouteItem } from './AdminUnifiedRoutesSection';
import { NewCustomerDefinitionModal } from './NewCustomerDefinitionModal';
import { NewCustomerDefinitionsSection } from './NewCustomerDefinitionsSection';
import { OPEN_EDIT_NEW_CUSTOMER_DEF_EVENT, PENDING_EDIT_NEW_CUSTOMER_DEF_KEY } from '../utils/notificationUtils';
import { CustomerIssuesSection } from './CustomerIssuesSection';
import { ProteinProductRequestModal } from './ProteinProductRequestModal';
import { ExpiredProductRequestModal } from './ExpiredProductRequestModal';
import { DamagedProductsModal } from './DamagedProductsModal';
import { CustomerVisitModal } from './CustomerVisitModal';
import { UnsuccessfulVisitModal } from './UnsuccessfulVisitModal';
import { UnsuccessfulVisitsSection } from './UnsuccessfulVisitsSection';
import {
  isFieldRepresentativeUser,
  parseCoordinate,
  parseShopLocationString,
  formatShopLocationString,
  saveCustomerCoordinates,
  deleteCustomerCoordinates,
  bulkUpdateRouteLocations,
  getRepTrackingId,
  GPS_STATUS_EVENT,
  GPS_RETRY_REQUEST_EVENT,
  GPS_POSITION_GRANTED_EVENT,
  GPS_OPEN_HELP_MODAL_EVENT,
  GpsTrackingStatus,
  getLastKnownGpsTrackingStatus,
  isGeolocationSecureContext,
  mapGeolocationErrorToStatus,
  requestGeolocationFromUserGesture,
  calculateHaversineDistanceMeters,
  cacheShopCoordinatesLocally,
  reconcileShopCoordinatesCache,
  removeCachedShopCoordinates,
  getCachedShopCoordinates,
  resolveRouteCoordinatesWithCache,
  REP_COORDS_EVENT,
  RepLiveCoords,
  getLastKnownRepCoords,
  dispatchRepLiveCoords,
  REP_GPS_FORCE_SYNC_EVENT,
  OPEN_SHOP_ACTION_MODAL_EVENT,
  consumePendingShopActionRoute,
  isShortOrExternalMapsUrl,
  resolveShopLocationInput,
  resolveShopLocationInputsBatch,
} from '../lib/fleetTrackingService';


// Helper to format HH:MM into 12-hour English format (e.g. 11:30 PM)
const formatTo12HourArabic = (timeStr?: string): string => {
  if (!timeStr) return '';
  try {
    const [hStr, mRaw] = timeStr.split(':');
    let h = parseInt(hStr, 10);
    const m = (mRaw || '00').trim().split(' ')[0].padStart(2, '0');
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
const normalizeArabic = (text: any): string => {
  if (text === null || text === undefined) return '';
  return String(text)
    .trim()
    .toLowerCase()
    // Replace Arabic-Indic digits with standard digits (e.g. ١٢٣ -> 123)
    .replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d).toString())
    // Remove diacritics / tashkeel
    .replace(/[\u064B-\u065F\u0670]/g, '')
    // Normalize Alefs
    .replace(/[أإآٱ]/g, 'ا')
    // Normalize Ta Marbuta to Ha
    .replace(/ة/g, 'ه')
    // Normalize Ya and Alef Maqsura
    .replace(/[يى]/g, 'ي')
    // Remove tatweel (kashida)
    .replace(/ـ/g, '')
    // Collapse multiple whitespace
    .replace(/\s+/g, ' ');
};

// Helper to format debt amounts without decimal numbers: 1,000.4 -> 1,000
const formatDebtAmount = (val: number | string | undefined | null): string => {
  if (val === undefined || val === null || val === '') return '0';
  const num = typeof val === 'number' ? val : Number(val);
  if (isNaN(num)) return '0';
  return Math.round(num).toLocaleString('en-US', {
    maximumFractionDigits: 0
  });
};

const isHiddenDelegateForFilter = (name: any): boolean => {
  if (!name) return false;
  const norm = normalizeArabic(name);
  if (!norm) return false;
  return (
    norm.includes('مندوب عام 1') ||
    norm.includes('مندوب عام 2') ||
    norm.includes('مندوب عام 1 و2') ||
    norm.includes('مندوب عام 1 و 2') ||
    norm.includes('مندوب عام 1و2') ||
    norm.includes('محمد الصلصات') ||
    norm.includes('محمد صلصات') ||
    (norm.includes('صلصات') && norm.includes('محمد')) ||
    norm.includes('رافت جمال') ||
    norm.includes('رأفت جمال')
  );
};

export const RoutesScreen: React.FC = () => {
  const salesContext = useSales();
  const {
    currentUser,
    delegatesList = [],
    delegateAccounts = [],
    isDarkMode,
    setPrefilledEntryData,
    setShowQuickAdd,
    setActiveTab,
    setSelectedDelegate,
    salesEntries,
    allSalesEntries,
    addToast,
    geofenceRadiusMeters = 100,
    debts = [],
    debtsLoaded,
    getCustomerDebtBlockStatus,
  } = salesContext;
  const productsList = salesContext.productsList || [];

  // Data Entry account check
  const isDataEntry = Boolean(
    currentUser?.role === 'dataEntry' ||
    currentUser?.username?.toLowerCase() === 'rafatdata' ||
    currentUser?.roleName?.includes('مدخل') ||
    currentUser?.name?.includes('مدخل') ||
    currentUser?.name === 'رأفت جمال' ||
    currentUser?.delegateName === 'رأفت جمال'
  );
  const isRafatJamal = Boolean(currentUser?.name === 'رأفت جمال' || currentUser?.username?.toLowerCase() === 'rafatdata');

  // Monthly reports visible for Data Entry and Admin, strictly hidden from delegates
  const canViewMonthlyReports = Boolean(
    (currentUser?.isAdmin || isDataEntry) && currentUser?.role !== 'delegate'
  );
  const isAdminUser = Boolean(
    (currentUser?.isAdmin || currentUser?.role === 'admin' || currentUser?.name === 'الأدمن') &&
      currentUser?.role !== 'delegate' &&
      currentUser?.role !== 'sauceOnly' &&
      currentUser?.username?.toLowerCase() !== 'mohammedsauce'
  );
  const isStrictAdmin = Boolean(isAdminUser && !isDataEntry);

  const effectiveDelegateCode = useMemo(() => {
    if (currentUser?.delegateCode) return String(currentUser.delegateCode).trim();
    const account = delegateAccounts.find(
      (a) =>
        (a.delegateName && currentUser?.name && normalizeArabic(a.delegateName) === normalizeArabic(currentUser?.name)) ||
        (a.username && currentUser?.username && a.username.toLowerCase() === currentUser?.username.toLowerCase())
    );
    return account?.delegateCode ? String(account.delegateCode).trim() : undefined;
  }, [currentUser, delegateAccounts]);

  const parseDateToMidnight = (dateStr?: string) => {
    if (!dateStr) return null;
    const parts = String(dateStr).trim().split(/[-/]/);
    if (parts.length === 3) {
      const y = parseInt(parts[0], 10);
      const m = parseInt(parts[1], 10) - 1;
      const d = parseInt(parts[2], 10);
      if (!isNaN(y) && !isNaN(m) && !isNaN(d)) {
        return new Date(y, m, d, 0, 0, 0, 0);
      }
    }
    const dt = new Date(dateStr);
    if (isNaN(dt.getTime())) return null;
    dt.setHours(0, 0, 0, 0);
    return dt;
  };

  const [routes, setRoutes] = useState<RouteItem[]>([]);
  const [routesLoaded, setRoutesLoaded] = useState<boolean>(false);
  const [completedDelegates, setCompletedDelegates] = useState<Record<string, boolean>>({});
  const [manualVisits, setManualVisits] = useState<Record<string, boolean>>({});

  // Customer info notes state & listeners
  const [customerNotes, setCustomerNotes] = useState<CustomerInfoNote[]>([]);
  const [availableOptions, setAvailableOptions] = useState<string[]>(CUSTOMER_INFO_OPTIONS);
  const [newOptionInput, setNewOptionInput] = useState<string>('');
  const [actionModalRoute, setActionModalRoute] = useState<RouteItem | null>(null);
  const [actionModalStep, setActionModalStep] = useState<'choice' | 'other_info' | 'shop_location' | null>(null);
  const [selectedOption, setSelectedOption] = useState<string>(CUSTOMER_INFO_OPTIONS[0]);
  const [otherInfoNotesInput, setOtherInfoNotesInput] = useState<string>('');
  const [isSubmittingNote, setIsSubmittingNote] = useState<boolean>(false);
  const [notesSearchQuery, setNotesSearchQuery] = useState<string>('');
  const [notesActionFilter, setNotesActionFilter] = useState<'all' | 'pending' | 'action_taken'>('all');
  const [notesVisibleLimit, setNotesVisibleLimit] = useState<number>(10);
  const [notesDelegateFilter, setNotesDelegateFilter] = useState<string>('');
  const [actionModalNote, setActionModalNote] = useState<CustomerInfoNote | null>(null);
  const [actionDetailsInput, setActionDetailsInput] = useState<string>('');
  const [isSubmittingAdminAction, setIsSubmittingAdminAction] = useState<boolean>(false);
  const [notesDownloadModalStep, setNotesDownloadModalStep] = useState<'status' | 'delegate' | null>(null);
  const [notesDownloadStatus, setNotesDownloadStatus] = useState<'pending' | 'action_taken' | 'all'>('all');
  const [isExportingDelegateNotes, setIsExportingDelegateNotes] = useState<boolean>(false);

  // Representative one-time Shop Location state & Firestore listener
  const [savedShopLocations, setSavedShopLocations] = useState<ShopLocationRecord[]>([]);
  const [shopLocationsSearchQuery, setShopLocationsSearchQuery] = useState<string>('');
  const [shopLocationsDelegateFilter, setShopLocationsDelegateFilter] = useState<string>('');
  const [showDuplicateShopLocationsOnly, setShowDuplicateShopLocationsOnly] = useState<boolean>(false);
  const captureTargetRouteIdRef = useRef<string | null>(null);
  const [capturedLatLng, setCapturedLatLng] = useState<{ lat: number; lng: number; accuracy?: number } | null>(null);
  const [isCapturingGps, setIsCapturingGps] = useState<boolean>(false);
  const [gpsCaptureError, setGpsCaptureError] = useState<string | null>(null);
  const [manualCoordInput, setManualCoordInput] = useState<string>('');
  const [isSavingShopLocationOnce, setIsSavingShopLocationOnce] = useState<boolean>(false);
  const [isResolvingMapsUrl, setIsResolvingMapsUrl] = useState<boolean>(false);
  const [confirmDeleteShopLocId, setConfirmDeleteShopLocId] = useState<string | null>(null);
  const [editingSavedLocationRecord, setEditingSavedLocationRecord] = useState<ShopLocationRecord | null>(null);
  const [copiedCoordKey, setCopiedCoordKey] = useState<string | null>(null);
  const [pendingInvoiceCaptures, setPendingInvoiceCaptures] = useState<InvoiceLocationHistoryRecord[]>([]);
  const [reviewingCaptureId, setReviewingCaptureId] = useState<string | null>(null);
  const lastPendingCaptureFetchRef = useRef<number>(0);

  // New Customer Definition (تعريف جديد) modal & submissions state
  const [showNewCustomerDefModal, setShowNewCustomerDefModal] = useState<boolean>(false);
  const [editingNewCustomerDef, setEditingNewCustomerDef] = useState<NewCustomerDefinition | null>(null);
  const [newCustomerDefinitions, setNewCustomerDefinitions] = useState<NewCustomerDefinition[]>([]);

  useEffect(() => {
    const openById = (targetId: string | null) => {
      if (!targetId) return;
      const found = newCustomerDefinitions.find((item) => item.id === targetId && item.status === 'rejected');
      if (found) {
        setEditingNewCustomerDef(found);
        setShowNewCustomerDefModal(true);
        try {
          sessionStorage.removeItem(PENDING_EDIT_NEW_CUSTOMER_DEF_KEY);
        } catch {
          // ignore
        }
      }
    };

    try {
      const pendingId = sessionStorage.getItem(PENDING_EDIT_NEW_CUSTOMER_DEF_KEY);
      if (pendingId && newCustomerDefinitions.length > 0) {
        openById(pendingId);
      }
    } catch {
      // ignore
    }

    const handleOpenEvent = (ev: Event) => {
      const detail = (ev as CustomEvent<{ id?: string; record?: NewCustomerDefinition }>).detail;
      if (detail?.record && detail.record.id) {
        setEditingNewCustomerDef(detail.record);
        setShowNewCustomerDefModal(true);
        try {
          sessionStorage.removeItem(PENDING_EDIT_NEW_CUSTOMER_DEF_KEY);
        } catch {
          // ignore
        }
        return;
      }
      if (detail?.id) {
        openById(detail.id);
      }
    };

    window.addEventListener(OPEN_EDIT_NEW_CUSTOMER_DEF_EVENT, handleOpenEvent as EventListener);
    return () => {
      window.removeEventListener(OPEN_EDIT_NEW_CUSTOMER_DEF_EVENT, handleOpenEvent as EventListener);
    };
  }, [newCustomerDefinitions]);
  const [customerIssueModalTrigger, setCustomerIssueModalTrigger] = useState<number>(0);

  // Protein & New Product Requests (تعويض بروتين) modal & submissions state
  const [showProteinRequestModal, setShowProteinRequestModal] = useState<boolean>(false);
  const [proteinProductRequests, setProteinProductRequests] = useState<ProteinProductRequest[]>([]);

  // Expired Product Requests (اكسباير - زبائن المفرد فقط) modal & submissions state
  const [showExpiredRequestModal, setShowExpiredRequestModal] = useState<boolean>(false);
  const [expiredProductRequests, setExpiredProductRequests] = useState<ExpiredProductRequest[]>([]);

  // Damaged Products (QC - تسجيل منتج تالف جديد) modal state
  const [showDamagedProductModal, setShowDamagedProductModal] = useState<boolean>(false);

  const handleSaveDamagedProduct = async (
    data: Omit<DamagedProductItem, 'id' | 'createdAt'>,
    existingId?: string
  ) => {
    const id = existingId || `dp_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    const docRef = doc(db, 'damaged_products', id);
    const payload: DamagedProductItem = {
      id,
      ...data,
      createdAt: Date.now(),
      createdBy: currentUser?.name || currentUser?.delegateName || 'مستخدم',
      updatedAt: Date.now(),
    };
    await setDoc(docRef, payload);
    addToast?.({
      message: 'تم حفظ تقرير المنتج التالف بنجاح ✅',
      type: 'success',
      delegateName: currentUser?.name || '',
      title: 'منتجات تالفة',
      percentage: 0,
    });
  };

  // Delegate explanatory intro card shown in center before opening Expired or Protein Compensation modal
  const [pendingCompIntroType, setPendingCompIntroType] = useState<'expired' | 'protein' | null>(null);
  const [showExpiredFineWarningModal, setShowExpiredFineWarningModal] = useState<boolean>(false);

  // Today's route pending compensation/expiry alert (shown on every entry for Admin & Data Entry)
  const [dismissedTodayCompAlert, setDismissedTodayCompAlert] = useState<boolean>(false);

  useEffect(() => {
    const handleRoutesTabActivated = () => {
      setDismissedTodayCompAlert(false);
    };
    window.addEventListener('routes-tab-activated', handleRoutesTabActivated);
    return () => window.removeEventListener('routes-tab-activated', handleRoutesTabActivated);
  }, []);

  // Unsuccessful Visits (زيارات غير ناجحة) state & modals
  const [unsuccessfulVisits, setUnsuccessfulVisits] = useState<UnsuccessfulVisit[]>([]);
  const [customerVisitModalRoute, setCustomerVisitModalRoute] = useState<RouteItem | null>(null);
  const [unsuccessfulVisitTargetRoute, setUnsuccessfulVisitTargetRoute] = useState<RouteItem | null>(null);
  const unsuccessfulSectionRef = useRef<HTMLDivElement | null>(null);
  const [focusedUnsuccessfulQuery, setFocusedUnsuccessfulQuery] = useState<string>('');

  // End-of-day Unvisited (Red) Shops snapshots (Admin-only section)
  const [dailyUnvisitedSnapshots, setDailyUnvisitedSnapshots] = useState<DailyUnvisitedSnapshot[]>([]);
  const lastSyncedUnvisitedSigRef = useRef<string>('');

  const handleCopyCoords = (key: string, coordsText: string) => {
    if (!coordsText) return;
    navigator.clipboard?.writeText(coordsText).catch(() => {});
    setCopiedCoordKey(key);
    window.setTimeout(() => setCopiedCoordKey((prev) => (prev === key ? null : prev)), 1800);
  };

  // Firestore real-time listener for preset customer info options
  useEffect(() => {
    const unsubOptions = safeOnSnapshot(
      doc(db, 'settings', 'customer_info_options'),
      (docSnap: any) => {
        if (docSnap.exists() && Array.isArray(docSnap.data()?.options) && docSnap.data().options.length > 0) {
          setAvailableOptions(docSnap.data().options);
        } else {
          setAvailableOptions(CUSTOMER_INFO_OPTIONS);
        }
      },
      (err: any) => {
        logFirestoreErrorGracefully(err, 'customer_info_options setting in RoutesScreen');
      },
      'RoutesScreen-info-options'
    );
    return () => unsubOptions();
  }, []);

  useEffect(() => {
    const unsubNotes = safeOnSnapshot(
      collection(db, 'customer_info_notes'),
      (snap: any) => {
        const loaded: CustomerInfoNote[] = [];
        snap.forEach((d: any) => {
          loaded.push({ ...d.data(), id: d.id } as CustomerInfoNote);
        });
        loaded.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
        setCustomerNotes(loaded);
      },
      (err: any) => {
        logFirestoreErrorGracefully(err, 'customer_info_notes in RoutesScreen');
      },
      'RoutesScreen-customer-notes'
    );
    return () => unsubNotes();
  }, []);

  useEffect(() => {
    const unsubShopLocs = safeOnSnapshot(
      collection(db, 'rep_shop_locations'),
      (snap: any) => {
        const loaded: ShopLocationRecord[] = [];
        snap.forEach((d: any) => {
          const data = d.data();
          if (data && Number.isFinite(Number(data.latitude)) && Number.isFinite(Number(data.longitude))) {
            loaded.push({ ...data, id: d.id } as ShopLocationRecord);
          }
        });
        loaded.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
        setSavedShopLocations(loaded);
      },
      (err: any) => {
        logFirestoreErrorGracefully(err, 'rep_shop_locations in RoutesScreen');
      },
      'RoutesScreen-rep-shop-locations'
    );
    return () => unsubShopLocs();
  }, []);

  useEffect(() => {
    const unsubNewDefs = safeOnSnapshot(
      collection(db, 'new_customer_definitions'),
      (snap: any) => {
        const loaded: NewCustomerDefinition[] = [];
        snap.forEach((d: any) => {
          const data = d.data();
          if (data) loaded.push({ ...data, id: d.id } as NewCustomerDefinition);
        });
        loaded.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
        setNewCustomerDefinitions(loaded);
      },
      (err: any) => {
        logFirestoreErrorGracefully(err, 'new_customer_definitions in RoutesScreen');
      },
      'RoutesScreen-new-customer-defs'
    );
    return () => unsubNewDefs();
  }, []);

  useEffect(() => {
    const canViewAdminCompAlert = Boolean(
      (currentUser?.isAdmin || currentUser?.role === 'admin' || currentUser?.name === 'الأدمن' || isDataEntry) &&
        currentUser?.role !== 'delegate' &&
        currentUser?.role !== 'sauceOnly' &&
        currentUser?.username?.toLowerCase() !== 'mohammedsauce'
    );
    if (!canViewAdminCompAlert) {
      setProteinProductRequests([]);
      return;
    }
    const qProtein = query(
      collection(db, 'protein_product_requests'),
      where('status', 'in', ['pending', 'admin_review'])
    );
    const unsubProteinReqs = sharedOnSnapshot(
      'col:protein_product_requests:unresolved',
      qProtein,
      (snap: any) => {
        const loaded: ProteinProductRequest[] = [];
        snap.forEach((d: any) => {
          const data = d.data();
          if (data) loaded.push({ ...data, id: d.id } as ProteinProductRequest);
        });
        loaded.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
        setProteinProductRequests(loaded);
      },
      (err: any) => {
        logFirestoreErrorGracefully(err, 'protein_product_requests in RoutesScreen');
      },
      'RoutesScreen-protein-product-requests'
    );
    return () => unsubProteinReqs();
  }, [currentUser?.isAdmin, currentUser?.role, currentUser?.name, currentUser?.username, isDataEntry]);

  useEffect(() => {
    const canViewAdminCompAlert = Boolean(
      (currentUser?.isAdmin || currentUser?.role === 'admin' || currentUser?.name === 'الأدمن' || isDataEntry) &&
        currentUser?.role !== 'delegate' &&
        currentUser?.role !== 'sauceOnly' &&
        currentUser?.username?.toLowerCase() !== 'mohammedsauce'
    );
    if (!canViewAdminCompAlert) {
      setExpiredProductRequests([]);
      return;
    }
    const qExpired = query(
      collection(db, 'expired_product_requests'),
      where('status', 'in', ['pending', 'admin_review'])
    );
    const unsubExpiredReqs = sharedOnSnapshot(
      'col:expired_product_requests:unresolved',
      qExpired,
      (snap: any) => {
        const loaded: ExpiredProductRequest[] = [];
        snap.forEach((d: any) => {
          const data = d.data();
          if (data) loaded.push({ ...data, id: d.id } as ExpiredProductRequest);
        });
        loaded.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
        setExpiredProductRequests(loaded);
      },
      (err: any) => {
        logFirestoreErrorGracefully(err, 'expired_product_requests in RoutesScreen');
      },
      'RoutesScreen-expired-product-requests'
    );
    return () => unsubExpiredReqs();
  }, [currentUser?.isAdmin, currentUser?.role, currentUser?.name, currentUser?.username, isDataEntry]);

  // Firestore real-time listener for unsuccessful visits
  useEffect(() => {
    const unsubVisits = safeOnSnapshot(
      collection(db, 'unsuccessful_visits'),
      (snap: any) => {
        const loaded: UnsuccessfulVisit[] = [];
        snap.forEach((d: any) => {
          const data = d.data();
          if (data) loaded.push({ ...data, id: d.id } as UnsuccessfulVisit);
        });
        loaded.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
        setUnsuccessfulVisits(loaded);
      },
      (err: any) => {
        logFirestoreErrorGracefully(err, 'unsuccessful_visits in RoutesScreen');
      },
      'RoutesScreen-unsuccessful-visits'
    );
    return () => unsubVisits();
  }, []);

  // Firestore real-time listener for End-of-Day Unvisited (Red) Shops snapshots (Admin only)
  useEffect(() => {
    if (!isStrictAdmin) {
      setDailyUnvisitedSnapshots([]);
      return;
    }
    const unsubUnvisited = safeOnSnapshot(
      collection(db, 'daily_unvisited_shops'),
      (snap: any) => {
        const loaded: DailyUnvisitedSnapshot[] = [];
        snap.forEach((d: any) => {
          const data = d.data();
          if (data) {
            loaded.push({
              ...data,
              id: d.id,
              dateString: data.dateString || d.id,
              shops: Array.isArray(data.shops) ? data.shops : [],
              dismissedShopIds: Array.isArray(data.dismissedShopIds) ? data.dismissedShopIds : [],
            } as DailyUnvisitedSnapshot);
          }
        });
        loaded.sort((a, b) => (b.dateString || '').localeCompare(a.dateString || ''));
        setDailyUnvisitedSnapshots(loaded);
      },
      (err: any) => {
        logFirestoreErrorGracefully(err, 'daily_unvisited_shops in RoutesScreen');
      },
      'RoutesScreen-daily-unvisited-shops'
    );
    return () => unsubUnvisited();
  }, [isStrictAdmin]);

  // Admin-only fetch of pending invoice-captured shop locations for inline Approve/Reject review
  useEffect(() => {
    if (!isStrictAdmin || !currentUser?.isAdmin) {
      setPendingInvoiceCaptures([]);
      return;
    }
    let active = true;
    const loadPendingCaptures = async () => {
      lastPendingCaptureFetchRef.current = Date.now();
      try {
        const res = await fetch('/api/admin/invoice-location-history?limit=250', {
          credentials: 'same-origin',
        });
        if (!res.ok) return;
        const data = await res.json();
        if (active && data?.success && Array.isArray(data.records)) {
          const onlyPending = (data.records as InvoiceLocationHistoryRecord[]).filter(
            (r) => r && r.reviewStatus === 'pending'
          );
          setPendingInvoiceCaptures(onlyPending);
        }
      } catch {
        // Silent fallback if admin session or server endpoint is unavailable
      }
    };
    void loadPendingCaptures();

    const handleWindowFocus = () => {
      if (Date.now() - lastPendingCaptureFetchRef.current > 20000) {
        void loadPendingCaptures();
      }
    };
    if (typeof window !== 'undefined') {
      window.addEventListener('focus', handleWindowFocus);
    }
    return () => {
      active = false;
      if (typeof window !== 'undefined') {
        window.removeEventListener('focus', handleWindowFocus);
      }
    };
  }, [isStrictAdmin, currentUser?.isAdmin]);

  const handleDeleteUnsuccessfulVisit = async (visitId: string) => {
    if (!visitId) return;
    try {
      await deleteDoc(doc(db, 'unsuccessful_visits', visitId));
      setUnsuccessfulVisits((prev) => prev.filter((v) => v.id !== visitId));
      try {
        const localKey = 'unsuccessful_visits_backup';
        const cached = JSON.parse(localStorage.getItem(localKey) || '[]');
        const updated = cached.filter((c: any) => c.id !== visitId);
        localStorage.setItem(localKey, JSON.stringify(updated));
      } catch {}
      addToast?.({
        title: 'تم مسح السجل بنجاح',
        message: 'تم حذف تقرير الزيارة غير الناجحة بنجاح.',
        type: 'success',
      });
    } catch (err: any) {
      logFirestoreErrorGracefully(err, 'handleDeleteUnsuccessfulVisit');
      addToast?.({
        title: 'تعذر الحذف',
        message: 'حدث خطأ أثناء محاولة حذف السجل، يرجى المحاولة لاحقاً.',
        type: 'reminder',
      });
    }
  };

  const unsuccessfulVisitsTodayKeys = useMemo(() => {
    const codeSet = new Set<string>();
    const nameDelegateSet = new Set<string>();
    const todayFormatted = formatEnglishDate(new Date());

    const getBaghdadDateKey = (ts: number): string => {
      try {
        const parts = new Intl.DateTimeFormat('en-CA', {
          timeZone: 'Asia/Baghdad',
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
        }).formatToParts(new Date(ts));
        const y = parts.find((p) => p.type === 'year')?.value || '';
        const m = parts.find((p) => p.type === 'month')?.value || '';
        const d = parts.find((p) => p.type === 'day')?.value || '';
        return y && m && d ? `${y}-${m}-${d}` : '';
      } catch {
        return '';
      }
    };

    const todayBaghdadKey = getBaghdadDateKey(Date.now());

    unsuccessfulVisits.forEach((v) => {
      const isToday =
        (v.date && v.date === todayFormatted) ||
        (v.timestamp && getBaghdadDateKey(v.timestamp) === todayBaghdadKey) ||
        (v.createdAt && getBaghdadDateKey(new Date(v.createdAt).getTime()) === todayBaghdadKey);

      if (!isToday) return;

      const cCode = String(v.customerCode || '').trim();
      if (cCode) codeSet.add(cCode);
      if (v.customerName) {
        nameDelegateSet.add(`${normalizeArabic(v.customerName)}::${normalizeArabic(v.delegateName)}`);
      }
    });

    return { codeSet, nameDelegateSet };
  }, [unsuccessfulVisits]);

  const isRouteUnsuccessfulToday = (r: RouteItem): boolean => {
    const cCode = String(r.customerCode || '').trim();
    if (cCode && unsuccessfulVisitsTodayKeys.codeSet.has(cCode)) return true;
    const cNorm = normalizeArabic(r.customerName);
    const delNorm = normalizeArabic(r.delegateName);
    return Boolean(cNorm && unsuccessfulVisitsTodayKeys.nameDelegateSet.has(`${cNorm}::${delNorm}`));
  };

  // Overdue Debts Auto-Dismissing Alert Modal State
  const [showOverdueAlertModal, setShowOverdueAlertModal] = useState<boolean>(false);
  const [countdownSeconds, setCountdownSeconds] = useState<number>(3);
  const [isCountdownPaused, setIsCountdownPaused] = useState<boolean>(false);
  const hasTriggeredAlertOnEntryRef = useRef<boolean>(false);

  const [selectedDelegateFilter, setSelectedDelegateFilter] = useState<string | null>(null);
  const [repGpsStatus, setRepGpsStatus] = useState<GpsTrackingStatus>(() => getLastKnownGpsTrackingStatus());
  const [repLiveCoords, setRepLiveCoords] = useState<RepLiveCoords | null>(() => getLastKnownRepCoords());

  const normalizeLocationCode = (val: unknown): string =>
    parseArabicDigits(String(val ?? '')).trim().replace(/\.0+$/, '').toLowerCase();

  const isRealCustomerCode = (val: unknown): boolean => {
    const norm = normalizeLocationCode(val);
    return norm !== '' && !/^cust-\d+$/i.test(norm);
  };

  const getShopLocationDocId = (route: RouteItem): string => {
    if (isRealCustomerCode(route.customerCode)) {
      const cleanCode = String(route.customerCode || '').trim().replace(/\.0+$/, '').replace(/[^a-zA-Z0-9_-]/g, '_');
      if (cleanCode && /[a-zA-Z0-9]/.test(cleanCode)) return `cust_${cleanCode}`;
    }
    const cleanRouteId = String(route.id || '').trim().replace(/[^a-zA-Z0-9_-]/g, '_');
    if (cleanRouteId) return `route_${cleanRouteId}`;
    return `shop_${Date.now()}`;
  };

  const savedShopLocationsLookup = useMemo(() => {
    const byDocId = new Map<string, ShopLocationRecord>();
    const byCode = new Map<string, ShopLocationRecord>();
    const byRouteId = new Map<string, ShopLocationRecord>();
    savedShopLocations.forEach((rec) => {
      if (rec.id) byDocId.set(rec.id, rec);
      if (isRealCustomerCode(rec.customerCode)) {
        const code = normalizeLocationCode(rec.customerCode);
        if (code) byCode.set(code, rec);
      }
      const rId = String(rec.routeId || '').trim();
      if (rId) byRouteId.set(rId, rec);
    });
    return { byDocId, byCode, byRouteId };
  }, [savedShopLocations]);

  const getSavedLocationForRoute = (route: RouteItem | null): ShopLocationRecord | undefined => {
    if (!route) return undefined;
    const docId = getShopLocationDocId(route);
    if (savedShopLocationsLookup.byDocId.has(docId)) return savedShopLocationsLookup.byDocId.get(docId);
    const hasRealCode = isRealCustomerCode(route.customerCode);
    if (hasRealCode) {
      const code = normalizeLocationCode(route.customerCode);
      if (code && savedShopLocationsLookup.byCode.has(code)) return savedShopLocationsLookup.byCode.get(code);
      if (route.id && savedShopLocationsLookup.byRouteId.has(route.id)) {
        const byRId = savedShopLocationsLookup.byRouteId.get(route.id);
        if (byRId && (!isRealCustomerCode(byRId.customerCode) || normalizeLocationCode(byRId.customerCode) === code)) {
          return byRId;
        }
      }
      return undefined;
    }
    if (route.id && savedShopLocationsLookup.byRouteId.has(route.id)) return savedShopLocationsLookup.byRouteId.get(route.id);
    return undefined;
  };

  const pendingInvoiceCapturesLookup = useMemo(() => {
    const byDocId = new Map<string, InvoiceLocationHistoryRecord>();
    const byCode = new Map<string, InvoiceLocationHistoryRecord>();
    const byRouteId = new Map<string, InvoiceLocationHistoryRecord>();
    const byName = new Map<string, InvoiceLocationHistoryRecord>();

    const sorted = [...pendingInvoiceCaptures].sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
    sorted.forEach((rec) => {
      if (rec.reviewStatus !== 'pending') return;
      if (rec.shopLocationDocId && !byDocId.has(rec.shopLocationDocId)) {
        byDocId.set(rec.shopLocationDocId, rec);
      }
      const cleanCode = cleanNormalizedShopCode(rec.customerCode).toLowerCase();
      if (cleanCode && !byCode.has(cleanCode)) {
        byCode.set(cleanCode, rec);
      }
      if (rec.routeId && !byRouteId.has(rec.routeId)) {
        byRouteId.set(rec.routeId, rec);
      }
      const cleanName = normalizeRepMatchKey(rec.customerName);
      if (cleanName && !byName.has(cleanName)) {
        byName.set(cleanName, rec);
      }
    });

    return { byDocId, byCode, byRouteId, byName };
  }, [pendingInvoiceCaptures]);

  const getPendingInvoiceCaptureForRoute = (route: RouteItem): InvoiceLocationHistoryRecord | undefined => {
    if (!isStrictAdmin || pendingInvoiceCaptures.length === 0) return undefined;
    const cleanCode = cleanNormalizedShopCode(route.customerCode).toLowerCase();
    if (cleanCode && pendingInvoiceCapturesLookup.byCode.has(cleanCode)) {
      return pendingInvoiceCapturesLookup.byCode.get(cleanCode);
    }
    const canonicalId = getCanonicalShopLocationDocId(route.customerCode, route.id, route.customerName);
    if (canonicalId && pendingInvoiceCapturesLookup.byDocId.has(canonicalId)) {
      return pendingInvoiceCapturesLookup.byDocId.get(canonicalId);
    }
    if (route.id && pendingInvoiceCapturesLookup.byRouteId.has(route.id)) {
      return pendingInvoiceCapturesLookup.byRouteId.get(route.id);
    }
    if (!cleanCode) {
      const cleanName = normalizeRepMatchKey(route.customerName);
      if (cleanName && pendingInvoiceCapturesLookup.byName.has(cleanName)) {
        return pendingInvoiceCapturesLookup.byName.get(cleanName);
      }
    }
    return undefined;
  };

  const handleReviewPendingInvoiceCapture = async (
    record: InvoiceLocationHistoryRecord,
    action: 'approve' | 'reject'
  ) => {
    if (!isStrictAdmin || !currentUser?.isAdmin || reviewingCaptureId) return;
    setReviewingCaptureId(record.id);
    try {
      const headers = await csrfHeaders({ 'Content-Type': 'application/json' });
      const res = await fetch('/api/admin/invoice-location-review', {
        method: 'POST',
        headers,
        credentials: 'same-origin',
        body: JSON.stringify({ recordId: record.id, action }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) {
        addToast({
          title: 'تعذر إتمام الإجراء',
          message:
            res.status === 403 || res.status === 503
              ? 'يرجى التأكد من تفعيل جلسة الأدمن وإعدادات الخادم ثم المحاولة مرة أخرى.'
              : data?.error || 'حدث خطأ أثناء مراجعة الموقع الملتقط.',
          type: 'reminder',
        });
        return;
      }

      const targetCleanCode = cleanNormalizedShopCode(record.customerCode).toLowerCase();
      setPendingInvoiceCaptures((prev) =>
        prev.filter((item) => {
          if (item.id === record.id) return false;
          if (record.shopLocationDocId && item.shopLocationDocId === record.shopLocationDocId) return false;
          if (targetCleanCode && cleanNormalizedShopCode(item.customerCode).toLowerCase() === targetCleanCode) {
            return false;
          }
          return true;
        })
      );

      if (action === 'approve') {
        const nLat = Number(record.latitude.toFixed(6));
        const nLng = Number(record.longitude.toFixed(6));
        const locString = formatShopLocationString(nLat, nLng);
        const nowIso = new Date().toISOString();
        const actorName = currentUser?.name || 'الأدمن';
        const docId =
          record.shopLocationDocId ||
          getCanonicalShopLocationDocId(record.customerCode, record.routeId, record.customerName);

        const nextShopLoc: ShopLocationRecord = {
          id: docId,
          routeId: record.routeId || docId,
          customerCode: record.customerCode || '',
          customerName: record.customerName,
          customerAddress: record.customerAddress || '',
          customerType: 'مفرد',
          delegateName: record.repName || '',
          delegateCode: record.repCode || '',
          latitude: nLat,
          longitude: nLng,
          shopLocation: locString,
          accuracyMeters: record.accuracyMeters ?? undefined,
          savedBy: record.repName || actorName,
          savedAt: record.isoTime || nowIso,
          timestamp: record.timestamp || Date.now(),
          dateString: (record.isoTime || nowIso).slice(0, 10),
          updatedAt: nowIso,
          updatedBy: actorName,
        };

        setSavedShopLocations((prev) => {
          const existingIdx = prev.findIndex(
            (s) =>
              s.id === docId ||
              (targetCleanCode !== '' && cleanNormalizedShopCode(s.customerCode).toLowerCase() === targetCleanCode)
          );
          if (existingIdx >= 0) {
            const copy = [...prev];
            copy[existingIdx] = {
              ...copy[existingIdx],
              latitude: nLat,
              longitude: nLng,
              shopLocation: locString,
              accuracyMeters: record.accuracyMeters ?? copy[existingIdx].accuracyMeters,
              updatedAt: nowIso,
              updatedBy: actorName,
            };
            return copy;
          }
          return [nextShopLoc, ...prev];
        });

        setRoutes((prev) =>
          prev.map((item) => {
            const matchesCode =
              targetCleanCode !== '' && cleanNormalizedShopCode(item.customerCode).toLowerCase() === targetCleanCode;
            const matchesRouteId = Boolean(record.routeId && item.id === record.routeId);
            if (!matchesCode && !matchesRouteId) return item;
            return {
              ...item,
              latitude: nLat,
              longitude: nLng,
              shopLocation: locString,
              repLocationSaved: true,
              locationClearedAt: 0,
              updatedAt: Date.now(),
              updatedBy: actorName,
            };
          })
        );

        cacheShopCoordinatesLocally([
          {
            id: record.routeId || docId,
            customerCode: record.customerCode || '',
            customerName: record.customerName,
            customerAddress: record.customerAddress || '',
            customerType: 'مفرد',
            path: '',
            delegateName: record.repName || '',
            latitude: nLat,
            longitude: nLng,
            shopLocation: locString,
            repLocationSaved: true,
            locationClearedAt: 0,
          },
        ]);

        addToast({
          title: 'تمت الموافقة على موقع المحل ✅',
          message: `تم اعتماد وتثبيت موقع (${record.customerName}) بنجاح.`,
          type: 'success',
        });
      } else {
        addToast({
          title: 'تم رفض الموقع الملتقط',
          message: `تم تجاهل الموقع الملتقط لـ (${record.customerName}) والإبقاء على الوضع السابق.`,
          type: 'info',
        });
      }
    } catch {
      addToast({
        title: 'خطأ في الاتصال',
        message: 'تعذر إرسال قرار المراجعة إلى الخادم.',
        type: 'reminder',
      });
    } finally {
      setReviewingCaptureId(null);
    }
  };

  // Merge permanently saved rep_shop_locations into routes so map & geofence always rely on pinned shop coordinates
  const enrichedRoutes = useMemo(() => {
    if (savedShopLocations.length === 0) return routes;
    return routes.map((r) => {
      const savedLoc = getSavedLocationForRoute(r);
      if (!savedLoc) return r;
      const lat = parseCoordinate(r.latitude) ?? parseCoordinate(savedLoc.latitude);
      const lng = parseCoordinate(r.longitude) ?? parseCoordinate(savedLoc.longitude);
      return {
        ...r,
        latitude: lat,
        longitude: lng,
        shopLocation:
          r.shopLocation ||
          savedLoc.shopLocation ||
          (lat !== null && lng !== null ? formatShopLocationString(lat, lng) : undefined),
        repLocationSaved: true,
      };
    });
  }, [routes, savedShopLocationsLookup, savedShopLocations.length]);

  // Unified saved shop locations list: includes all `rep_shop_locations` records (deduplicated) PLUS
  // any mapped routes saved via "إدارة ملفات المسارات (Excel)" / inline edit so both sections stay 100% consistent
  const mergedSavedShopLocations = useMemo(() => {
    const byKey = new Map<string, ShopLocationRecord>();
    const routeByCode = new Map<string, RouteItem>();
    const routeById = new Map<string, RouteItem>();

    enrichedRoutes.forEach((r) => {
      if (r.id) routeById.set(String(r.id).trim(), r);
      const normCode = normalizeLocationCode(r.customerCode);
      if (normCode && !routeByCode.has(normCode)) routeByCode.set(normCode, r);
    });

    savedShopLocations.forEach((rec) => {
      const lat = parseCoordinate(rec.latitude);
      const lng = parseCoordinate(rec.longitude);
      if (lat === null || lng === null) return;
      const normCode = normalizeLocationCode(rec.customerCode);
      const hasRealCode = normCode !== '' && !/^cust-\d+$/i.test(normCode);
      const key = hasRealCode
        ? `code:${normCode}`
        : rec.routeId
        ? `route:${String(rec.routeId).trim()}`
        : `id:${rec.id}`;
      const routeMatchedById = rec.routeId ? routeById.get(String(rec.routeId).trim()) : undefined;
      const matchedRoute = hasRealCode
        ? routeByCode.get(normCode) ||
          (routeMatchedById && normalizeLocationCode(routeMatchedById.customerCode) === normCode
            ? routeMatchedById
            : undefined)
        : routeMatchedById || (normCode ? routeByCode.get(normCode) : undefined);

      const enrichedRec: ShopLocationRecord = matchedRoute
        ? {
            ...rec,
            customerName: rec.customerName || matchedRoute.customerName || '',
            customerCode: rec.customerCode || matchedRoute.customerCode || '',
            customerAddress: rec.customerAddress || matchedRoute.customerAddress || '',
            customerType: rec.customerType || matchedRoute.customerType || 'مفرد',
            path: rec.path || getEffectiveRouteDay(matchedRoute) || matchedRoute.path || '',
            delegateName: rec.delegateName || matchedRoute.delegateName || '',
            delegateCode: rec.delegateCode || matchedRoute.delegateCode || '',
            shopLocation: rec.shopLocation || formatShopLocationString(lat, lng),
          }
        : {
            ...rec,
            shopLocation: rec.shopLocation || formatShopLocationString(lat, lng),
          };

      const existing = byKey.get(key);
      if (!existing || (Number(enrichedRec.timestamp) || 0) >= (Number(existing.timestamp) || 0)) {
        byKey.set(key, enrichedRec);
      }
    });

    enrichedRoutes.forEach((r) => {
      const lat = parseCoordinate(r.latitude);
      const lng = parseCoordinate(r.longitude);
      if (lat === null || lng === null) return;
      const normCode = normalizeLocationCode(r.customerCode);
      const key =
        normCode && !/^cust-\d+$/i.test(normCode)
          ? `code:${normCode}`
          : r.id
          ? `route:${String(r.id).trim()}`
          : '';
      if (!key || byKey.has(key)) return;

      const canonicalId = getShopLocationDocId(r);
      const updatedTs = Number(r.updatedAt) || 0;
      byKey.set(key, {
        id: canonicalId,
        routeId: r.id || canonicalId,
        customerCode: String(r.customerCode || '').trim(),
        customerName: r.customerName || '',
        customerAddress: r.customerAddress || '',
        customerType: r.customerType === 'جملة' ? 'جملة' : 'مفرد',
        path: getEffectiveRouteDay(r) || r.path || '',
        delegateName: r.delegateName || '',
        delegateCode: r.delegateCode || '',
        latitude: Number(lat.toFixed(6)),
        longitude: Number(lng.toFixed(6)),
        shopLocation: r.shopLocation || formatShopLocationString(lat, lng),
        savedBy: r.updatedBy || r.delegateName || 'إدارة المسارات',
        savedByCode: r.delegateCode || '',
        savedAt: updatedTs ? new Date(updatedTs).toISOString() : '',
        timestamp: updatedTs,
        dateString: updatedTs ? new Date(updatedTs).toISOString().split('T')[0] : '',
      });
    });

    return Array.from(byKey.values()).sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
  }, [savedShopLocations, enrichedRoutes]);

  const cachedShopCoordsMap = useMemo(() => {
    if (routesLoaded) {
      reconcileShopCoordinatesCache(enrichedRoutes);
    } else {
      cacheShopCoordinatesLocally(enrichedRoutes);
    }
    return getCachedShopCoordinates();
  }, [enrichedRoutes, routesLoaded]);

  const openShopActionModalForRoute = (r: RouteItem) => {
    setSelectedRowId(r.id);
    setEditingSavedLocationRecord(null);
    setActionModalRoute(r);
    setActionModalStep('choice');
    setSelectedOption(availableOptions[0] || CUSTOMER_INFO_OPTIONS[0]);
    setOtherInfoNotesInput('');
  };

  const openShopActionRef = useRef(openShopActionModalForRoute);
  openShopActionRef.current = openShopActionModalForRoute;

  useEffect(() => {
    const onGpsChange = (ev: Event) => {
      const next = (ev as CustomEvent<{ status: GpsTrackingStatus }>).detail?.status;
      if (next) setRepGpsStatus(next);
    };
    const onCoordsChange = (ev: Event) => {
      const next = (ev as CustomEvent<{ coords: RepLiveCoords | null }>).detail?.coords ?? null;
      setRepLiveCoords(next);
    };
    const onOpenShopAction = (ev: Event) => {
      const route = (ev as CustomEvent<{ route?: RouteItem }>).detail?.route || consumePendingShopActionRoute();
      if (route) {
        consumePendingShopActionRoute();
        openShopActionRef.current(route);
      }
    };

    const pending = consumePendingShopActionRoute();
    if (pending) {
      openShopActionRef.current(pending);
    }

    window.addEventListener(GPS_STATUS_EVENT, onGpsChange);
    window.addEventListener(REP_COORDS_EVENT, onCoordsChange);
    window.addEventListener(OPEN_SHOP_ACTION_MODAL_EVENT, onOpenShopAction);
    return () => {
      window.removeEventListener(GPS_STATUS_EVENT, onGpsChange);
      window.removeEventListener(REP_COORDS_EVENT, onCoordsChange);
      window.removeEventListener(OPEN_SHOP_ACTION_MODAL_EVENT, onOpenShopAction);
    };
  }, []);

  // Refresh local GPS position while the Shop Action Modal is open for a representative so entering <= 100m reveals Create Invoice immediately
  useEffect(() => {
    if (!actionModalRoute || actionModalStep !== 'choice') return;
    if (currentUser?.isAdmin || isDataEntry) return;
    if (repGpsStatus !== 'active') return;
    const { latitude: shopLat, longitude: shopLng } = resolveRouteCoordinatesWithCache(
      actionModalRoute,
      cachedShopCoordsMap
    );
    if (shopLat === null || shopLng === null) return;
    if (!isGeolocationSecureContext() || typeof navigator === 'undefined' || !navigator.geolocation) return;

    let cancelled = false;
    const requestFreshFix = () => {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          if (cancelled) return;
          dispatchRepLiveCoords({
            latitude: pos.coords.latitude,
            longitude: pos.coords.longitude,
          });
        },
        () => {
          // Non-blocking: RepresentativeLiveTracker manages permission UI & watchPosition
        },
        { enableHighAccuracy: true, maximumAge: 0, timeout: 10000 }
      );
    };

    requestFreshFix();
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent(REP_GPS_FORCE_SYNC_EVENT));
    }
    const intervalId = window.setInterval(requestFreshFix, 5000);
    return () => {
      cancelled = true;
      window.clearInterval(intervalId);
    };
  }, [actionModalRoute, actionModalStep, currentUser?.isAdmin, isDataEntry, cachedShopCoordsMap, repGpsStatus]);

  // Compute overdue debts strictly belonging to the logged-in representative with Due Days > 1
  const representativeOverdueDebts = useMemo(() => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const todayTime = today.getTime();
    const msPerDay = 1000 * 3600 * 24;

    const targetCode = String(currentUser?.delegateCode || effectiveDelegateCode || '').trim().toLowerCase();
    const targetName = normalizeArabic(currentUser?.name || currentUser?.delegateName || '');
    const targetUsername = String(currentUser?.username || '').trim().toLowerCase();

    return debts
      .filter((item) => {
        // If not admin, enforce strict role isolation to representative's assigned customers
        if (!currentUser?.isAdmin) {
          const itemCode = String(item.delegateCode || '').trim().toLowerCase();
          const itemName = normalizeArabic(item.delegateName || '');
          const matches =
            (targetCode && itemCode === targetCode) ||
            (targetUsername && itemCode === targetUsername) ||
            (targetName && itemName === targetName);
          if (!matches) return false;
        } else if (selectedDelegateFilter) {
          const filterNorm = normalizeArabic(selectedDelegateFilter);
          const targetAcc = delegateAccounts.find(
            (a) =>
              (a.delegateCode && normalizeArabic(a.delegateCode) === filterNorm) ||
              (a.delegateName && normalizeArabic(a.delegateName) === filterNorm) ||
              (a.username && a.username.toLowerCase() === selectedDelegateFilter.toLowerCase())
          );
          const matchCode = targetAcc?.delegateCode ? normalizeArabic(targetAcc.delegateCode) : filterNorm;
          const dCode = normalizeArabic(item.delegateCode);
          const dName = normalizeArabic(item.delegateName);
          if (dCode !== matchCode && dName !== filterNorm) return false;
        }
        return true;
      })
      .map((item) => {
        const payDateObj = parseDateToMidnight(item.paymentDueDate);
        let dueDays = 0;
        if (payDateObj) {
          const payDateTime = payDateObj.getTime();
          if (todayTime > payDateTime) {
            dueDays = Math.round((todayTime - payDateTime) / msPerDay);
          }
        }
        return {
          ...item,
          dueDays,
        };
      })
      .filter((item) => item.dueDays > 1)
      .sort((a, b) => b.dueDays - a.dueDays);
  }, [debts, currentUser, effectiveDelegateCode, selectedDelegateFilter, delegateAccounts]);

  // Trigger overdue debts modal alert upon entering Routes page for Representatives
  useEffect(() => {
    if (!debtsLoaded || hasTriggeredAlertOnEntryRef.current) return;

    const isRep = Boolean(
      !currentUser?.isAdmin &&
      !isDataEntry
    );

    if (isRep && representativeOverdueDebts.length > 0) {
      hasTriggeredAlertOnEntryRef.current = true;
      setShowOverdueAlertModal(true);
      setCountdownSeconds(3);
      setIsCountdownPaused(false);
    }
  }, [debtsLoaded, representativeOverdueDebts, currentUser, isDataEntry]);

  // Auto-dismiss countdown timer (3 seconds) & manual close / pause handling
  useEffect(() => {
    if (!showOverdueAlertModal) {
      setIsCountdownPaused(false);
      return;
    }

    if (isCountdownPaused) {
      return;
    }

    const intervalId = setInterval(() => {
      setCountdownSeconds((prev) => {
        if (prev <= 1) {
          setShowOverdueAlertModal(false);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);

    return () => {
      clearInterval(intervalId);
    };
  }, [showOverdueAlertModal, isCountdownPaused]);
  
  const [selectedDebt, setSelectedDebt] = useState<DebtItem | null>(null);
  const [paymentModalDebt, setPaymentModalDebt] = useState<DebtItem | null>(null);
  const [paymentAmountInput, setPaymentAmountInput] = useState<string>('');
  const [isProcessingPayment, setIsProcessingPayment] = useState(false);
  const [debtSearch, setDebtSearch] = useState('');

  // WhatsApp Alert to Delegate Modal state
  const [whatsappModalDebt, setWhatsappModalDebt] = useState<DebtItem | null>(null);
  const [delegatePhoneInput, setDelegatePhoneInput] = useState<string>('');

  // Temporary Route Shift Modal state
  const [routeToShift, setRouteToShift] = useState<RouteItem | null>(null);
  const [showShiftModal, setShowShiftModal] = useState<boolean>(false);
  const [selectedShiftDay, setSelectedShiftDay] = useState<string>('الأحد');
  const [isShiftingRoute, setIsShiftingRoute] = useState<boolean>(false);

  // Live Fleet Map state
  const [showFleetMap, setShowFleetMap] = useState<boolean>(true);

  // Unified routes & shop locations table state (inline GPS editing & location filtering)
  const [excelLocFilter, setExcelLocFilter] = useState<'all' | 'mapped' | 'unmapped'>('all');
  const [isUploadingLocationsExcel, setIsUploadingLocationsExcel] = useState<boolean>(false);
  const [editingLocationRouteId, setEditingLocationRouteId] = useState<string | null>(null);
  const [editingLocationInput, setEditingLocationInput] = useState<string>('');
  const [isSavingInlineLocation, setIsSavingInlineLocation] = useState<boolean>(false);
  const [confirmDeleteLocationRouteId, setConfirmDeleteLocationRouteId] = useState<string | null>(null);
  const [deletingLocationRouteId, setDeletingLocationRouteId] = useState<string | null>(null);

  const isFieldRep = useMemo(() => isFieldRepresentativeUser(currentUser), [currentUser]);

  const handleOpenShiftModal = (route: RouteItem, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    if (isDataEntry) return;
    setRouteToShift(route);
    setSelectedShiftDay(route.tempAssignedDay || 'الأحد');
    setShowShiftModal(true);
  };

  const handleConfirmRouteShift = async () => {
    if (!routeToShift || !selectedShiftDay) return;
    setIsShiftingRoute(true);
    try {
      const result = await shiftCustomerRouteTemporarily(routeToShift, selectedShiftDay, currentUser?.name);
      if (result.success) {
        if (addToast) {
          addToast({
            title: 'تحويل المسار المؤقت',
            message: result.message,
            type: 'success',
          });
        }
        setShowShiftModal(false);
        setRouteToShift(null);
      } else {
        alert(result.message);
      }
    } catch (err: any) {
      console.error('Error in handleConfirmRouteShift:', err);
      alert('حدث خطأ أثناء تنفيذ تحويل المسار.');
    } finally {
      setIsShiftingRoute(false);
    }
  };

  const [togglingExemptRouteId, setTogglingExemptRouteId] = useState<string | null>(null);

  const handleToggleLocationExemption = async (route: RouteItem, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    const isAdminOnly = Boolean((currentUser?.isAdmin || currentUser?.name === 'الأدمن') && !isDataEntry);
    if (!isAdminOnly) return;

    const currentlyExempt = isStandaloneLocationExemptActive(route);
    const nextExempt = !currentlyExempt;
    setTogglingExemptRouteId(route.id);
    try {
      const result = await toggleCustomerLocationExemption(route, nextExempt, currentUser?.name);
      if (result.success) {
        setRoutes((prev) =>
          prev.map((item) =>
            item.id === route.id
              ? {
                  ...item,
                  isLocationExempt: nextExempt,
                  locationExemptExpiresAt: result.expiresAt,
                  locationExemptAt: nextExempt ? result.updatedAt : 0,
                  locationExemptBy: nextExempt ? (currentUser?.name || 'الأدمن') : '',
                  updatedAt: result.updatedAt,
                  updatedBy: currentUser?.name || 'الأدمن',
                }
              : item
          )
        );
        if (addToast) {
          addToast({
            title: nextExempt ? 'تفعيل استثناء الموقع والمسافة' : 'إلغاء استثناء الموقع والمسافة',
            message: result.message,
            type: nextExempt ? 'success' : 'info',
          });
        }
      } else if (addToast) {
        addToast({
          title: 'تعذر تحديث الاستثناء',
          message: result.message,
          type: 'reminder',
        });
      }
    } catch (err) {
      console.error('Error in handleToggleLocationExemption:', err);
    } finally {
      setTogglingExemptRouteId(null);
    }
  };

  const handleRevertRouteShift = async (route: RouteItem, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    if (!confirm(`هل أنت متأكد من إلغاء تحويل مسار الزبون (${route.customerName}) وإعادته لمساره الأصلي (${route.originalPath || route.path})؟`)) {
      return;
    }
    try {
      const result = await revertCustomerRouteOverride(route, currentUser?.name);
      if (result.success && addToast) {
        addToast({
          title: 'إلغاء تحويل المسار',
          message: result.message,
          type: 'info',
        });
      }
    } catch (err) {
      console.error('Error in handleRevertRouteShift:', err);
    }
  };

  const handleOpenWhatsAppModal = (debt: DebtItem) => {
    setWhatsappModalDebt(debt);
    const matchedAccount = delegateAccounts.find(
      (acc) =>
        (debt.delegateCode && acc.delegateCode && String(acc.delegateCode).trim() === String(debt.delegateCode).trim()) ||
        (debt.delegateName && acc.delegateName && normalizeArabic(acc.delegateName) === normalizeArabic(debt.delegateName))
    );
    const delKey = debt.delegateCode || debt.delegateName || '';
    const fixedPhone = getFixedDelegatePhone(debt.delegateName, debt.delegateCode, matchedAccount?.username);
    const existingPhone = fixedPhone || (matchedAccount as any)?.phone || localStorage.getItem(`del_phone_${delKey}`) || '';
    setDelegatePhoneInput(existingPhone);
  };

  const formatWhatsAppPhone = (phone: string): string => {
    if (!phone) return '';
    const normalized = parseArabicDigits(String(phone));
    let cleaned = normalized.replace(/\D/g, '');
    if (cleaned.startsWith('00964')) {
      cleaned = cleaned.substring(2);
    } else if (cleaned.startsWith('07')) {
      cleaned = '964' + cleaned.substring(1);
    } else if (cleaned.startsWith('0')) {
      cleaned = '964' + cleaned.substring(1);
    } else if (cleaned.startsWith('7') && cleaned.length === 10) {
      cleaned = '964' + cleaned;
    } else if (!cleaned.startsWith('964') && cleaned.length >= 10) {
      cleaned = '964' + cleaned;
    }
    return cleaned;
  };

  const handleSendWhatsAppAlert = () => {
    if (!whatsappModalDebt) return;
    const debt = whatsappModalDebt;
    const matchedAccount = delegateAccounts.find(
      (acc) =>
        (debt.delegateCode && acc.delegateCode && String(acc.delegateCode).trim() === String(debt.delegateCode).trim()) ||
        (debt.delegateName && acc.delegateName && normalizeArabic(acc.delegateName) === normalizeArabic(debt.delegateName))
    );
    const delName = matchedAccount?.delegateName || debt.delegateName || debt.delegateCode || 'المندوب';
    const delKey = debt.delegateCode || debt.delegateName || '';
    const fixedPhone = getFixedDelegatePhone(debt.delegateName, debt.delegateCode, matchedAccount?.username);

    // Guaranteed fixed phone cannot be altered
    const cleanRawPhone = (fixedPhone || delegatePhoneInput).trim();
    if (cleanRawPhone) {
      try {
        localStorage.setItem(`del_phone_${delKey}`, cleanRawPhone);
        if (matchedAccount?.username) {
          setDoc(doc(db, 'delegate_accounts', matchedAccount.username.toLowerCase()), { phone: cleanRawPhone }, { merge: true }).catch(() => {});
        }
      } catch {}
    }

    const payDateObj = parseDateToMidnight(debt.paymentDueDate);
    let dueStatusText = 'غير محدد';
    if (payDateObj) {
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      const diffDays = Math.round((today.getTime() - payDateObj.getTime()) / (1000 * 3600 * 24));
      if (today.getTime() >= payDateObj.getTime()) {
        dueStatusText = `مستحقة (تأخير ${diffDays} يوم)`;
      } else {
        dueStatusText = `غير مستحقة (NT) • متبقي ${Math.abs(diffDays)} يوم على موعد السداد`;
      }
    }

    const message = `⚠️ *تنبيه دين مستحق للمندوب* ⚠️

👤 *المندوب:* ${delName}
🏬 *اسم الزبون:* ${debt.customerName}
🔢 *كود الزبون:* ${debt.customerCode}
${debt.customerAddress ? `📍 *عنوان الزبون:* ${debt.customerAddress}\n` : ''}💰 *المبلغ المستحق:* ${formatDebtAmount(debt.amountDue)} د.ع
📅 *تاريخ الفاتورة:* ${debt.invoiceDate}
⏰ *تاريخ السداد:* ${debt.paymentDueDate}
📌 *حالة الاستحقاق:* ${dueStatusText}

يرجى متابعة واستحصال المبلغ المستحق من الزبون وإبلاغ الإدارة فور الاستلام.`;

    const formattedPhone = formatWhatsAppPhone(cleanRawPhone);
    const whatsappUrl = formattedPhone 
      ? `https://wa.me/${formattedPhone}?text=${encodeURIComponent(message)}`
      : `https://wa.me/?text=${encodeURIComponent(message)}`;

    window.open(whatsappUrl, '_blank');
    setWhatsappModalDebt(null);
    if (addToast) {
      addToast({
        title: 'تم تجهيز الرسالة',
        message: `تم فتح واتساب لإرسال تنبيه الدين للمندوب (${delName})`,
        type: 'success'
      });
    }
  };





  // Configurable auto-lock closing time (default 21:00 / 9:00 PM) & real-time clock tick
  const [weeklySchedule, setWeeklySchedule] = useState<WeeklyClosingSchedule>(() =>
    createDefaultWeeklySchedule('21:00')
  );
  const [delegateCustomTimes, setDelegateCustomTimes] = useState<Record<string, { customTime: string; durationMinutes?: number; expireAtTimestamp?: number; active: boolean }>>({});
  const [timeTick, setTimeTick] = useState<number>(Date.now());

  useEffect(() => {
    const unsub = safeOnSnapshot(
      doc(db, 'settings', 'auto_lock_time'),
      (docSnap: any) => {
        if (docSnap.exists()) {
          setWeeklySchedule(parseClosingScheduleFromDoc(docSnap.data(), '21:00'));
        }
      },
      (err: any) => {
        logFirestoreErrorGracefully(err, 'auto_lock_time in RoutesScreen');
      },
      'RoutesScreen-auto-lock'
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
      (err: any) => logFirestoreErrorGracefully(err, 'delegate_custom_lock_times_routes'),
      'RoutesScreen-custom-lock-times'
    );
    return () => unsub();
  }, []);

  // Live timer tick every 10 seconds to detect closing time trigger in real-time
  useEffect(() => {
    const interval = setInterval(() => {
      setTimeTick(Date.now());
    }, 10000);
    return () => clearInterval(interval);
  }, []);

  // Current Baghdad date info & whether today's official closing time has been reached
  const baghdadStatus = useMemo(() => {
    const effective = getEffectiveClosingForDate(weeklySchedule, timeTick);
    return {
      todayBaghdad: effective.todayStr,
      isPastClosing: effective.isPastClosing,
      enabled: effective.enabled,
      time: effective.time,
    };
  }, [weeklySchedule, timeTick]);

  // Format today's effective closing time for English display (e.g. 13:30 -> 01:30 PM)
  const formattedTargetTime = useMemo(() => {
    if (!baghdadStatus.enabled || !baghdadStatus.time) return 'OFF';
    return formatClosingTime12hEn(baghdadStatus.time);
  }, [baghdadStatus.enabled, baghdadStatus.time]);

  // Check if a representative has marked today's sales as completed
  const isDelegateCompletedToday = (delName?: string, delCode?: string) => {
    if (!delName && !delCode) return false;
    const nName = delName ? normalizeArabic(delName) : '';
    const nCode = delCode ? normalizeArabic(delCode) : '';

    for (const [key, val] of Object.entries(completedDelegates)) {
      if (!val) continue;
      const nKey = normalizeArabic(key);
      if (nName && (nKey === nName || nKey.includes(nName) || nName.includes(nKey))) return true;
      if (nCode && nKey === nCode) return true;
    }
    return false;
  };

  const handleSavePayment = async () => {
    if (!paymentModalDebt || !(currentUser?.isAdmin || isDataEntry)) return;
    const paidAmount = parseFloat(paymentAmountInput);
    if (isNaN(paidAmount) || paidAmount <= 0) {
      alert('يرجى إدخال مبلغ تسديد صحيح أكبر من الصفر');
      return;
    }

    setIsProcessingPayment(true);
    try {
      if (paidAmount >= paymentModalDebt.amountDue) {
        // Full settlement
        await deleteDoc(doc(db, 'debts', paymentModalDebt.id));
        addToast({
          message: `تم تسديد كامل دين الزبون (${paymentModalDebt.customerName}) بمبلغ ${paidAmount.toLocaleString()} د.ع بنجاح`,
          type: 'success',
          delegateName: currentUser?.name || '',
          title: 'تسديد الدين',
          percentage: 0
        });
      } else {
        // Partial settlement
        const remainingAmount = paymentModalDebt.amountDue - paidAmount;
        await setDoc(doc(db, 'debts', paymentModalDebt.id), {
          amountDue: remainingAmount
        }, { merge: true });
        addToast({
          message: `تم تسديد ${paidAmount.toLocaleString()} د.ع من دين الزبون (${paymentModalDebt.customerName})، المتبقي: ${remainingAmount.toLocaleString()} د.ع`,
          type: 'success',
          delegateName: currentUser?.name || '',
          title: 'تسديد جزئي',
          percentage: 0
        });
      }
      setPaymentModalDebt(null);
      setPaymentAmountInput('');
    } catch (error) {
      console.error('Error settling debt:', error);
      alert('حدث خطأ أثناء حفظ التسديد. يرجى المحاولة مرة أخرى.');
    } finally {
      setIsProcessingPayment(false);
    }
  };

  const totalDebts = useMemo(() => debts.reduce((sum, d) => sum + (Number(d.amountDue) || 0), 0), [debts]);
  const totalCustomers = useMemo(() => new Set(debts.map(d => d.customerCode)).size, [debts]);

  const getDelegateTotalDebt = useMemo(() => {
    return (delegate: { delegateCode?: string; username?: string; delegateName?: string }) => {
      const targetCode = (delegate.delegateCode || '').trim().toLowerCase();
      const targetUser = (delegate.username || '').trim().toLowerCase();
      const targetName = (delegate.delegateName || '').trim().toLowerCase();

      return debts.reduce((sum, item) => {
        const itemCode = (item.delegateCode || '').trim().toLowerCase();
        const itemName = (item.delegateName || '').trim().toLowerCase();

        const matchCode = targetCode !== '' && (itemCode === targetCode || itemName === targetCode);
        const matchUser = targetUser !== '' && (itemCode === targetUser || itemName === targetUser);
        const matchName = targetName !== '' && (itemName === targetName || itemCode === targetName);

        if (matchCode || matchUser || matchName) {
          return sum + (Number(item.amountDue) || 0);
        }
        return sum;
      }, 0);
    };
  }, [debts]);

  const resolveDebtDelegateName = useMemo(() => {
    const allKnownAccounts = [...delegateAccounts, ...DEFAULT_DELEGATE_ACCOUNTS_ENTITIES];
    return (debt?: { delegateCode?: string; delegateName?: string } | null): string => {
      if (!debt) return '';
      const rawCode = String(debt.delegateCode || '').trim();
      const rawName = String(debt.delegateName || '').trim();
      const normCode = normalizeArabic(rawCode);
      const normName = normalizeArabic(rawName);
      const matched = allKnownAccounts.find((acc) => {
        const accCode = String(acc.delegateCode || '').trim();
        const accUser = normalizeArabic(acc.username);
        const accName = normalizeArabic(acc.delegateName);
        return (
          (rawCode !== '' && accCode === rawCode) ||
          (normCode !== '' && (accUser === normCode || accName === normCode)) ||
          (normName !== '' && (accName === normName || accUser === normName))
        );
      });
      return matched?.delegateName || rawName || rawCode;
    };
  }, [delegateAccounts]);

  const filteredDebts = useMemo(() => {
      let result = debts;
      if (selectedDelegateFilter) {
          const filterNorm = normalizeArabic(selectedDelegateFilter);
          const targetAcc = delegateAccounts.find(
            a => (a.delegateCode && normalizeArabic(a.delegateCode) === filterNorm) ||
                 (a.username && normalizeArabic(a.username) === filterNorm) ||
                 (a.delegateName && normalizeArabic(a.delegateName) === filterNorm)
          );
          const matchCode = targetAcc?.delegateCode ? normalizeArabic(targetAcc.delegateCode) : filterNorm;
          const matchUser = targetAcc?.username ? normalizeArabic(targetAcc.username) : filterNorm;
          const matchName = targetAcc?.delegateName ? normalizeArabic(targetAcc.delegateName) : filterNorm;

          result = result.filter(d => {
            const dCode = normalizeArabic(d.delegateCode);
            const dName = normalizeArabic(d.delegateName);
            return dCode === matchCode || dCode === matchUser || dCode === filterNorm ||
                   dName === matchName || dName === matchUser || dName === filterNorm;
          });
      }

      const q = normalizeArabic(debtSearch);
      if (q) {
        result = result.filter(d => {
            const delegateName = resolveDebtDelegateName(d);
            const searchable = [
              normalizeArabic(d.customerName),
              normalizeArabic(d.customerCode),
              normalizeArabic(delegateName),
              normalizeArabic(d.invoiceDate),
              normalizeArabic(d.paymentDueDate)
            ].join(' ');
            return searchable.includes(q);
        });
      }

      return [...result].sort((a, b) => {
        const payA = parseDateToMidnight(a.paymentDueDate)?.getTime() || 0;
        const payB = parseDateToMidnight(b.paymentDueDate)?.getTime() || 0;
        return payA - payB;
      });
  }, [debts, debtSearch, selectedDelegateFilter, delegateAccounts, resolveDebtDelegateName]);

  const visibleDebtsTotal = useMemo(
    () => filteredDebts.reduce((sum, d) => sum + (Number(d.amountDue) || 0), 0),
    [filteredDebts]
  );

  const exportDebtsToExcel = async () => {
    try {
      const XLSX = await import('xlsx');
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      const msPerDay = 1000 * 3600 * 24;

      const worksheet = XLSX.utils.json_to_sheet(debts.map(d => {
          const payDateObj = parseDateToMidnight(d.paymentDueDate);
          let mustahaqaVal: string | number = 'NT';
          let baqiaVal = 0;
          if (payDateObj) {
            if (today.getTime() >= payDateObj.getTime()) {
              mustahaqaVal = Math.round((today.getTime() - payDateObj.getTime()) / msPerDay);
              baqiaVal = 0;
            } else {
              mustahaqaVal = 'NT';
              baqiaVal = Math.round((payDateObj.getTime() - today.getTime()) / msPerDay);
            }
          }
          return {
              'اسم الزبون': d.customerName,
              'كود الزبون': d.customerCode,
              'المبلغ': d.amountDue,
              'كود المندوب': d.delegateCode,
              'اسم المندوب': resolveDebtDelegateName(d),
              'تاريخ الفاتورة': d.invoiceDate,
              'تاريخ السداد': d.paymentDueDate,
              'مستحقة': mustahaqaVal,
              'باقي': baqiaVal
          };
      }));
      const workbook = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(workbook, worksheet, 'الديون');
      XLSX.writeFile(workbook, 'الديون.xlsx');
    } catch (err) {
      console.error('Error exporting debts to Excel:', err);
      alert('حدث خطأ أثناء تصدير ملف الإكسل');
    }
  };

  const renderDebtsTable = () => {
    return (
      <div className="space-y-4">
        {currentUser?.isAdmin && (
          <div className={`grid grid-cols-2 gap-4 p-4 rounded-xl border shadow-sm ${isDarkMode ? 'bg-slate-800 border-slate-700' : 'bg-white border-slate-200'}`}>
              <div className="text-center">
                  <div className="text-[10px] font-bold text-slate-500 mb-1">إجمالي الديون</div>
                  <div className="text-lg font-black text-slate-900 dark:text-white">{formatDebtAmount(totalDebts)}</div>
              </div>
              <div className="text-center">
                  <div className="text-[10px] font-bold text-emerald-600 dark:text-emerald-400 mb-1">عدد الزبائن</div>
                  <div className="text-lg font-black text-emerald-600 dark:text-emerald-400">{totalCustomers}</div>
              </div>
          </div>
        )}

        <div className="flex flex-col gap-2.5">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
              <div className="flex flex-wrap items-center justify-between sm:justify-start gap-2 min-w-0">
                <h3 className="text-emerald-800 dark:text-emerald-200 font-black text-base sm:text-lg whitespace-nowrap">جدول الديون</h3>
                {representativeOverdueDebts.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setShowOverdueAlertModal(true);
                      setCountdownSeconds(3);
                      setIsCountdownPaused(false);
                    }}
                    data-testid="open-overdue-debts-modal-btn"
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 bg-rose-500/10 hover:bg-rose-500/20 text-rose-700 dark:text-rose-300 border border-rose-500/30 rounded-xl text-[11px] sm:text-xs font-black transition-all cursor-pointer shadow-xs active:scale-95 whitespace-nowrap shrink-0"
                    title="تنبيه الديون المتأخرة المستحقة (> 1 يوم)"
                  >
                    <AlertTriangle className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400 animate-pulse shrink-0" />
                    <span>تنبيه الديون المتأخرة</span>
                    <span className="bg-rose-600 text-white text-[10px] px-1.5 py-0.5 rounded-full font-black leading-none">
                      {representativeOverdueDebts.length}
                    </span>
                  </button>
                )}
              </div>
              {((currentUser?.isAdmin || isDataEntry) || (currentUser?.isAdmin && !isRafatJamal)) && (
                <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 w-full sm:w-auto shrink-0">
                  {(currentUser?.isAdmin || isDataEntry) && (
                      <button onClick={exportDebtsToExcel} className="flex-1 sm:flex-none flex items-center justify-center gap-1.5 px-3 py-2 sm:py-1.5 bg-blue-600 text-white rounded-xl sm:rounded-lg text-xs font-black sm:font-bold hover:bg-blue-700 active:scale-95 transition-all whitespace-nowrap cursor-pointer">
                        <Download className="w-3.5 h-3.5 shrink-0" />
                        <span>تصدير Excel</span>
                      </button>
                  )}
                  {currentUser?.isAdmin && !isRafatJamal && (
                      <label className="flex-1 sm:flex-none flex items-center justify-center gap-1.5 px-3 py-2 sm:py-1.5 bg-emerald-600 text-white rounded-xl sm:rounded-lg cursor-pointer text-xs font-black sm:font-bold hover:bg-emerald-700 active:scale-95 transition-all whitespace-nowrap">
                      <Upload className="w-3.5 h-3.5 shrink-0" />
                      <span>استيراد</span>
                      <input type="file" className="hidden" onChange={handleImportDebts} accept=".xlsx, .xls" />
                      </label>
                  )}
                </div>
              )}
            </div>

            {currentUser?.isAdmin && (
                <div className="grid grid-cols-2 sm:flex sm:flex-wrap gap-2 pt-1 pb-1">
                    {/* All Button */}
                    <button 
                      key="filter-all-delegates" 
                      onClick={() => setSelectedDelegateFilter(null)} 
                      className={`col-span-2 sm:col-span-1 px-3 py-2 sm:py-1.5 rounded-xl text-center transition-all cursor-pointer shadow-sm flex flex-col items-center justify-center sm:min-w-[75px] ${
                        !selectedDelegateFilter 
                           ? 'bg-emerald-600 text-white shadow-emerald-600/30' 
                          : isDarkMode 
                            ? 'bg-slate-800 text-slate-300 hover:bg-slate-700 border border-slate-700' 
                            : 'bg-slate-100 text-slate-700 hover:bg-slate-200 border border-slate-200'
                      }`}
                    >
                      <span className="text-xs font-black leading-tight">الكل</span>
                      <span className={`text-[10px] font-bold mt-0.5 leading-tight ${!selectedDelegateFilter ? 'text-emerald-100' : 'text-emerald-600 dark:text-emerald-400'}`}>
                        {formatDebtAmount(totalDebts)} <span className="text-[8px]">د.ع</span>
                      </span>
                    </button>

                    {/* Delegate Buttons */}
                    {delegateAccounts
                      .filter(d => getDelegateTotalDebt(d) > 0 && !isHiddenDelegateForFilter(d.delegateName) && !isHiddenDelegateForFilter(d.username))
                      .map((d, idx) => {
                        const filterKey = d.delegateCode || d.username;
                        const isSelected = selectedDelegateFilter === filterKey || (selectedDelegateFilter && (d.delegateName === selectedDelegateFilter || d.username === selectedDelegateFilter));
                        const delegateTotal = getDelegateTotalDebt(d);

                        return (
                          <button 
                            key={d.username || d.delegateCode || `debts-filter-${idx}`} 
                            onClick={() => setSelectedDelegateFilter(filterKey || null)} 
                            className={`px-2.5 sm:px-3 py-2 sm:py-1.5 rounded-xl text-center transition-all cursor-pointer shadow-sm flex flex-col items-center justify-center min-w-0 sm:min-w-[80px] ${
                              isSelected 
                                ? 'bg-emerald-600 text-white shadow-emerald-600/30 ring-2 ring-emerald-500/50' 
                                : isDarkMode 
                                  ? 'bg-slate-800 text-slate-300 hover:bg-slate-700 border border-slate-700' 
                                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200 border border-slate-200'
                            }`}
                          >
                            <span className="text-xs font-black leading-tight truncate max-w-full sm:max-w-[130px]">
                              {d.delegateName || d.username}
                            </span>
                            <span className={`text-[10px] font-bold mt-0.5 leading-tight ${
                              isSelected 
                                ? 'text-emerald-100' 
                                : 'text-amber-600 dark:text-amber-400 font-black'
                            }`}>
                              {formatDebtAmount(delegateTotal)} <span className="text-[8px]">د.ع</span>
                            </span>
                          </button>
                        );
                    })}
                </div>
            )}
        </div>

        <input 
          type="text" 
          value={debtSearch} 
          onChange={e => setDebtSearch(e.target.value)} 
          placeholder="بحث (اسم، كود، مندوب، أو تاريخ)..." 
          className={`w-full p-2 rounded-lg border text-xs font-bold ${isDarkMode ? 'bg-slate-900 border-slate-700' : 'bg-white border-slate-300'}`}
        />

        {/* Mobile Zero-Horizontal-Scroll Debts Cards View */}
        <div className={`md:hidden p-2 space-y-2 rounded-xl border ${isDarkMode ? 'bg-slate-950/60 border-slate-700' : 'bg-slate-100/80 border-slate-300'}`}>
          {!debtsLoaded ? (
            Array.from({ length: 4 }).map((_, i) => (
              <div key={`mobile-debt-skeleton-${i}`} className="animate-pulse p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 space-y-2">
                <div className="h-4 w-2/3 bg-slate-200 dark:bg-slate-800 rounded" />
                <div className="grid grid-cols-4 gap-1.5">
                  <div className="h-8 bg-slate-200 dark:bg-slate-800 rounded" />
                  <div className="h-8 bg-slate-200 dark:bg-slate-800 rounded" />
                  <div className="h-8 bg-slate-200 dark:bg-slate-800 rounded" />
                  <div className="h-8 bg-slate-200 dark:bg-slate-800 rounded" />
                </div>
              </div>
            ))
          ) : filteredDebts.length === 0 ? (
            <div className="text-center py-6 text-xs font-bold text-slate-500 dark:text-slate-400">
              لا توجد ديون مطابقة للبحث الحالي.
            </div>
          ) : (
            <>
              {filteredDebts.map(d => {
                const today = new Date();
                today.setHours(0, 0, 0, 0);
                const todayTime = today.getTime();
                const msPerDay = 1000 * 3600 * 24;

                const payDateObj = parseDateToMidnight(d.paymentDueDate);
                let mustahaqaDisplay: string | number = 'NT';
                let isDue = false;
                let baqia = 0;

                if (payDateObj) {
                  const payDateTime = payDateObj.getTime();
                  if (todayTime >= payDateTime) {
                    isDue = true;
                    mustahaqaDisplay = Math.round((todayTime - payDateTime) / msPerDay);
                    baqia = 0;
                  } else {
                    mustahaqaDisplay = 'NT';
                    baqia = Math.round((payDateTime - todayTime) / msPerDay);
                  }
                } else {
                  mustahaqaDisplay = 'NT';
                  baqia = 0;
                }

                const isRed = isDue || (mustahaqaDisplay === 'NT' && baqia <= 1);
                const isGreen = !isDue && baqia > 5;
                const cardBgClass = isRed
                  ? (isDarkMode ? 'bg-rose-950/50 border-rose-800/80 text-rose-100' : 'bg-rose-50 border-rose-300 text-rose-950')
                  : isGreen
                  ? (isDarkMode ? 'bg-emerald-950/35 border-emerald-800/70 text-emerald-100' : 'bg-emerald-50/80 border-emerald-300 text-slate-900')
                  : (isDarkMode ? 'bg-slate-900 border-slate-700 text-slate-100' : 'bg-white border-slate-300 text-slate-900');

                const cellClass = isDarkMode
                  ? 'bg-slate-900/80 border-slate-800'
                  : 'bg-white/85 border-slate-200/90';

                const handlePay = (e: React.MouseEvent) => {
                  e.stopPropagation();
                  setPaymentModalDebt(d);
                  setPaymentAmountInput(d.amountDue.toString());
                };

                return (
                  <div
                    key={`mobile-debt-${d.id}`}
                    onClick={() => setSelectedDebt(d)}
                    className={`p-2.5 rounded-xl border shadow-2xs space-y-2 cursor-pointer transition-colors font-bold ${cardBgClass}`}
                  >
                    {/* Header: Customer Name & Code on right, Amount badge on left */}
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="text-xs font-black text-slate-900 dark:text-white leading-tight break-words">
                            {d.customerName}
                          </span>
                          {typeof mustahaqaDisplay === 'number' && mustahaqaDisplay > 1 && (
                            <span className="text-[8.5px] font-black bg-rose-500 text-white px-1.5 py-0.2 rounded-full shrink-0">
                              مستحق
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="px-1.5 py-0.2 rounded font-mono text-[10px] font-bold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700">
                            {d.customerCode}
                          </span>
                          {(currentUser?.isAdmin || isDataEntry) && (
                            <span className="text-[10px] font-extrabold text-slate-600 dark:text-slate-300">
                              • {resolveDebtDelegateName(d)}
                            </span>
                          )}
                        </div>
                      </div>

                      <div
                        className={`shrink-0 px-2 py-1 rounded-lg border text-center ${
                          isDarkMode
                            ? 'bg-emerald-950/70 border-emerald-700/70 text-emerald-300'
                            : 'bg-emerald-50 border-emerald-300 text-emerald-800'
                        }`}
                      >
                        <div className="font-mono text-xs font-black leading-tight whitespace-nowrap">
                          {formatDebtAmount(d.amountDue)}
                        </div>
                        <div className="text-[8.5px] font-bold opacity-80 leading-none mt-0.5">د.ع</div>
                      </div>
                    </div>

                    {/* Structured 4-Column Details Grid */}
                    <div className="grid grid-cols-4 gap-1 text-center">
                      <div className={`px-1 py-1 rounded-lg border ${cellClass}`}>
                        <div className="text-[8.5px] font-bold text-slate-500 dark:text-slate-400 leading-tight">الفاتورة</div>
                        <div className="text-[9.5px] font-mono font-black text-slate-700 dark:text-slate-200 mt-0.5 leading-tight" dir="ltr">
                          {d.invoiceDate || '-'}
                        </div>
                      </div>

                      <div className={`px-1 py-1 rounded-lg border ${cellClass}`}>
                        <div className="text-[8.5px] font-bold text-slate-500 dark:text-slate-400 leading-tight">السداد</div>
                        <div className="text-[9.5px] font-mono font-black text-slate-700 dark:text-slate-200 mt-0.5 leading-tight" dir="ltr">
                          {d.paymentDueDate || '-'}
                        </div>
                      </div>

                      <div className={`px-1 py-1 rounded-lg border ${cellClass}`}>
                        <div className="text-[8.5px] font-bold text-slate-500 dark:text-slate-400 leading-tight">مستحقة</div>
                        <div className="mt-0.5 flex justify-center">
                          {mustahaqaDisplay === 'NT' ? (
                            <span className="px-1.5 py-0.2 rounded font-black text-[9px] bg-slate-200/80 dark:bg-slate-800 text-slate-600 dark:text-slate-300 font-mono leading-tight">
                              NT
                            </span>
                          ) : (
                            <span className="px-1.5 py-0.2 rounded font-black text-[9px] bg-rose-500/20 text-rose-700 dark:text-rose-300 font-mono leading-tight">
                              {mustahaqaDisplay}
                            </span>
                          )}
                        </div>
                      </div>

                      <div className={`px-1 py-1 rounded-lg border ${cellClass}`}>
                        <div className="text-[8.5px] font-bold text-slate-500 dark:text-slate-400 leading-tight">باقي</div>
                        <div className="mt-0.5 flex justify-center">
                          {baqia > 0 ? (
                            <span className="px-1.5 py-0.2 rounded font-black text-[9px] bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 font-mono leading-tight">
                              {baqia}
                            </span>
                          ) : (
                            <span className="font-mono text-[9.5px] font-black text-slate-400 leading-tight">0</span>
                          )}
                        </div>
                      </div>
                    </div>

                    {(currentUser?.isAdmin || isDataEntry) && (
                      <div className="flex items-center justify-end gap-1.5 pt-1 border-t border-slate-200/60 dark:border-slate-800/70 flex-wrap" onClick={(e) => e.stopPropagation()}>
                        {!isRafatJamal && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleOpenWhatsAppModal(d);
                            }}
                            className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-500 active:scale-95 text-white rounded-lg text-[10px] font-black shadow-xs transition-all cursor-pointer flex items-center gap-1"
                          >
                            <MessageCircle className="w-3 h-3" />
                            <span>واتساب</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={async (e) => {
                            e.stopPropagation();
                            const delName = resolveDebtDelegateName(d);
                            if (delName && setSelectedDelegate) {
                              setSelectedDelegate(delName);
                            }
                            if (delName && setRouteFilterDelegate) {
                              setRouteFilterDelegate(delName);
                            }

                            const rawCode = String(d.customerCode || '').trim();
                            const rawName = String(d.customerName || '').trim();
                            const unlockKey = (rawCode || rawName || String(d.id || '')).trim().replace(/[/\\#?[\]]/g, '_');
                            if (unlockKey) {
                              try {
                                await setDoc(
                                  doc(db, 'unlocked_debts', unlockKey),
                                  cleanFirestoreData({
                                    customerCode: rawCode,
                                    customerName: rawName,
                                    delegateCode: d.delegateCode || '',
                                    delegateName: delName,
                                    unlockedBy: currentUser?.name || currentUser?.username || 'Admin',
                                    unlockedAt: Date.now(),
                                  }),
                                  { merge: true }
                                );
                              } catch (unlockErr) {
                                console.error('Error unlocking customer debt in Firestore:', unlockErr);
                              }
                            }

                            const todayStr = new Date().toISOString().split('T')[0];
                            const customerEntries = (allSalesEntries || salesEntries || []).filter(
                              (entry) => entry.customerCode === d.customerCode || entry.customerName === d.customerName
                            );
                            const lastInvoiceToday = customerEntries
                              .filter((entry) => entry.dateString === todayStr)
                              .sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0))[0];

                            if (setPrefilledEntryData) {
                              setPrefilledEntryData({
                                customerCode: d.customerCode || '',
                                customerName: d.customerName || '',
                                customerAddress: d.customerAddress || '',
                                customerType: 'مفرد',
                                lastInvoiceToday
                              });
                            }
                            if (setShowQuickAdd) setShowQuickAdd(true);

                            if (addToast) {
                              addToast({
                                title: 'تم تفعيل زر الطلب للزبون',
                                message: `تم اختيار المندوب (${delName}) وفتح إمكانية الطلب للزبون (${d.customerName}).`,
                                type: 'success'
                              });
                            }
                          }}
                          className="px-2.5 py-1 bg-amber-600 hover:bg-amber-500 active:scale-95 text-white rounded-lg text-[10px] font-black shadow-xs transition-all cursor-pointer flex items-center gap-1"
                        >
                          <ShoppingBag className="w-3 h-3" />
                          <span>فتح</span>
                        </button>
                        <button
                          type="button"
                          onClick={handlePay}
                          className="px-3 py-1 bg-indigo-600 hover:bg-indigo-500 active:scale-95 text-white rounded-lg text-[10px] font-black shadow-xs transition-all cursor-pointer"
                        >
                          تسديد
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}

              <div
                className={`p-2.5 rounded-xl border-2 flex items-center justify-between gap-2 font-black ${
                  isDarkMode
                    ? 'bg-slate-800/95 border-slate-700 text-slate-100'
                    : 'bg-emerald-50 border-emerald-300 text-slate-900'
                }`}
              >
                <span className="text-xs font-black">مجموع المبالغ ({filteredDebts.length})</span>
                <span className="font-mono text-xs font-black text-emerald-700 dark:text-emerald-300">
                  {formatDebtAmount(visibleDebtsTotal)} <span className="text-[9px] font-sans">د.ع</span>
                </span>
              </div>
            </>
          )}
        </div>

        {/* Desktop Debts Table */}
        <div className="hidden md:block overflow-x-auto rounded-xl border border-slate-300 dark:border-slate-700 shadow-xs">
          <table className="w-full min-w-[600px] text-[11px] text-right">
            <thead className={`font-black text-[10px] sm:text-[11px] ${isDarkMode ? 'bg-slate-800 text-slate-100 border-b border-slate-700' : 'bg-slate-200/90 text-slate-900 border-b border-slate-300'}`}>
              <tr>
                {(currentUser?.isAdmin || isDataEntry) && <th className="px-2 py-2 whitespace-nowrap">المندوب</th>}
                <th className="px-2 py-2 min-w-[100px]">الزبون</th>
                <th className="px-1.5 py-2 whitespace-nowrap">الكود</th>
                <th className="px-2 py-2 whitespace-nowrap">المبلغ</th>
                <th className="px-1.5 py-2 whitespace-nowrap">الفاتورة</th>
                <th className="px-1.5 py-2 whitespace-nowrap">السداد</th>
                <th className="px-1.5 py-2 text-center whitespace-nowrap">مستحقة</th>
                <th className="px-1.5 py-2 text-center whitespace-nowrap">باقي</th>
                {(currentUser?.isAdmin || isDataEntry) && <th className="px-2 py-2 text-center whitespace-nowrap">إجراءات</th>}
              </tr>
            </thead>
            <tbody className={`divide-y ${isDarkMode ? 'divide-slate-800 bg-slate-900 text-slate-100' : 'divide-slate-200 bg-white text-slate-900'}`}>
              {!debtsLoaded ? (
                // Skeleton Loader
                Array.from({ length: 5 }).map((_, i) => (
                  <tr key={`skeleton-${i}`} className="animate-pulse">
                    <td className="px-2.5 py-4"><div className="h-4 bg-slate-200 dark:bg-slate-800 rounded"></div></td>
                    <td className="px-2.5 py-4"><div className="h-4 bg-slate-200 dark:bg-slate-800 rounded"></div></td>
                    <td className="px-2.5 py-4"><div className="h-4 bg-slate-200 dark:bg-slate-800 rounded"></div></td>
                    <td className="px-2.5 py-4"><div className="h-4 bg-slate-200 dark:bg-slate-800 rounded"></div></td>
                    <td className="px-2.5 py-4"><div className="h-4 bg-slate-200 dark:bg-slate-800 rounded"></div></td>
                    <td className="px-2.5 py-4"><div className="h-4 bg-slate-200 dark:bg-slate-800 rounded"></div></td>
                    <td className="px-2.5 py-4"><div className="h-4 bg-slate-200 dark:bg-slate-800 rounded"></div></td>
                    <td className="px-2.5 py-4"><div className="h-4 bg-slate-200 dark:bg-slate-800 rounded"></div></td>
                    {(currentUser?.isAdmin || isDataEntry) && <td className="px-2.5 py-4"><div className="h-4 bg-slate-200 dark:bg-slate-800 rounded"></div></td>}
                  </tr>
                ))
              ) : filteredDebts.map(d => {
                const today = new Date();
                today.setHours(0, 0, 0, 0);
                const todayTime = today.getTime();
                const msPerDay = 1000 * 3600 * 24;
                
                const payDateObj = parseDateToMidnight(d.paymentDueDate);
                const invDateObj = parseDateToMidnight(d.invoiceDate);
                
                let mustahaqaDisplay: string | number = 'NT';
                let isDue = false;
                let baqia = 0;
                
                if (payDateObj) {
                  const payDateTime = payDateObj.getTime();
                  if (todayTime >= payDateTime) {
                    // تاريخ السداد واصل / مستحق -> تجمع عدد الأيام بين تاريخ السداد وتاريخ اليوم
                    isDue = true;
                    mustahaqaDisplay = Math.round((todayTime - payDateTime) / msPerDay);
                    baqia = 0;
                  } else {
                    // تاريخ السداد غير واصل (غير مستحق) -> NT
                    mustahaqaDisplay = 'NT';
                    baqia = Math.round((payDateTime - todayTime) / msPerDay);
                  }
                } else {
                  mustahaqaDisplay = 'NT';
                  baqia = 0;
                }
                
                const daysOld = invDateObj ? Math.round((todayTime - invDateObj.getTime()) / msPerDay) : 0;
                const isOldDebt = daysOld > 11;

                const isRed = isDue || (mustahaqaDisplay === 'NT' && baqia <= 1);
                const isGreen = !isDue && baqia > 5;
                const rowBgClass = isRed 
                  ? (isDarkMode ? 'bg-rose-950/40 text-rose-100 hover:bg-rose-900/50' : 'bg-rose-50 text-rose-950 hover:bg-rose-100/90') 
                  : isGreen 
                  ? (isDarkMode ? 'bg-emerald-950/30 text-emerald-100 hover:bg-emerald-900/40' : 'bg-emerald-50/70 text-slate-900 hover:bg-emerald-100/80') 
                  : (isDarkMode ? 'hover:bg-slate-800' : 'hover:bg-slate-100/70');
                
                const handlePay = (e: React.MouseEvent) => {
                    e.stopPropagation();
                    setPaymentModalDebt(d);
                    setPaymentAmountInput(d.amountDue.toString());
                };

                return (
                  <tr key={d.id} className={`${rowBgClass} transition-colors cursor-pointer font-bold`} onClick={() => setSelectedDebt(d)}>
                    {(currentUser?.isAdmin || isDataEntry) && (
                        <td className="px-2 py-1.5 font-extrabold text-slate-800 dark:text-slate-200 whitespace-nowrap">
                            <span>{resolveDebtDelegateName(d)}</span>
                        </td>
                    )}
                    <td className="px-2 py-1.5 font-black text-slate-900 dark:text-white">
                      <div className="flex items-center gap-1 flex-wrap">
                        <span>{d.customerName}</span>
                        {typeof mustahaqaDisplay === 'number' && mustahaqaDisplay > 1 && (
                          <span className="text-[8px] font-black bg-rose-500 text-white px-1.5 py-0.2 rounded-full shadow-xs shrink-0">
                            مستحق
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-1.5 py-1.5 font-mono text-[10px] text-slate-700 dark:text-slate-300 whitespace-nowrap">
                      <span className="px-1 py-0.2 rounded bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
                        {d.customerCode}
                      </span>
                    </td>
                    <td className="px-2 py-1.5 font-black text-emerald-700 dark:text-emerald-300 font-mono text-[11px] sm:text-xs whitespace-nowrap">
                      {formatDebtAmount(d.amountDue)} <span className="text-[9px] font-sans">د.ع</span>
                    </td>
                    <td className="px-1.5 py-1.5 font-mono text-slate-700 dark:text-slate-300 text-[10px] whitespace-nowrap">{d.invoiceDate}</td>
                    <td className="px-1.5 py-1.5 font-mono text-slate-700 dark:text-slate-300 text-[10px] whitespace-nowrap">{d.paymentDueDate}</td>
                    <td className="px-1.5 py-1.5 text-center font-mono whitespace-nowrap">
                      {mustahaqaDisplay === 'NT' ? (
                        <span className="px-1 py-0.2 rounded font-black text-[9px] bg-slate-200/70 dark:bg-slate-800 text-slate-500 dark:text-slate-400 border border-slate-300 dark:border-slate-700">
                          NT
                        </span>
                      ) : (
                        <span className="px-1 py-0.2 rounded font-black text-[9px] bg-rose-500/20 text-rose-700 dark:text-rose-300 border border-rose-500/30">
                          {mustahaqaDisplay}
                        </span>
                      )}
                    </td>
                    <td className="px-1.5 py-1.5 text-center whitespace-nowrap">
                      {baqia > 0 ? (
                        <span className="px-1 py-0.2 rounded font-black text-[9px] bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30 font-mono">
                          {baqia}
                        </span>
                      ) : (
                        <span className="text-slate-400 font-mono text-[9px]">0</span>
                      )}
                    </td>
                    {(currentUser?.isAdmin || isDataEntry) && (
                      <td className="px-2 py-1.5 text-center whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                        <div className="flex items-center justify-center gap-1.5">
                          {!isRafatJamal && (
                            <button 
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleOpenWhatsAppModal(d);
                              }} 
                              className="px-2 py-1 bg-emerald-600 hover:bg-emerald-500 active:scale-95 text-white rounded-lg text-[10px] font-black shadow-xs transition-all cursor-pointer flex items-center gap-1"
                              title="إرسال رسالة تنبيه بالدين إلى واتساب المندوب"
                            >
                              <MessageCircle className="w-3.5 h-3.5" />
                              <span>واتساب</span>
                            </button>
                          )}
                          <button 
                            type="button"
                            onClick={async (e) => {
                              e.stopPropagation();
                              const delName = resolveDebtDelegateName(d);
                              if (delName && setSelectedDelegate) {
                                setSelectedDelegate(delName);
                              }
                              if (delName && setRouteFilterDelegate) {
                                setRouteFilterDelegate(delName);
                              }

                              const rawCode = String(d.customerCode || '').trim();
                              const rawName = String(d.customerName || '').trim();
                              const unlockKey = (rawCode || rawName || String(d.id || '')).trim().replace(/[/\\#?[\]]/g, '_');
                              if (unlockKey) {
                                try {
                                  await setDoc(
                                    doc(db, 'unlocked_debts', unlockKey),
                                    cleanFirestoreData({
                                      customerCode: rawCode,
                                      customerName: rawName,
                                      delegateCode: d.delegateCode || '',
                                      delegateName: delName,
                                      unlockedBy: currentUser?.name || currentUser?.username || 'Admin',
                                      unlockedAt: Date.now(),
                                    }),
                                    { merge: true }
                                  );
                                } catch (unlockErr) {
                                  console.error('Error unlocking customer debt in Firestore:', unlockErr);
                                }
                              }

                              const todayStr = new Date().toISOString().split('T')[0];
                              const customerEntries = (allSalesEntries || salesEntries || []).filter(
                                (entry) => entry.customerCode === d.customerCode || entry.customerName === d.customerName
                              );
                              const lastInvoiceToday = customerEntries
                                .filter((entry) => entry.dateString === todayStr)
                                .sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0))[0];

                              if (setPrefilledEntryData) {
                                setPrefilledEntryData({
                                  customerCode: d.customerCode || '',
                                  customerName: d.customerName || '',
                                  customerAddress: d.customerAddress || '',
                                  customerType: 'مفرد',
                                  lastInvoiceToday
                                });
                              }
                              if (setShowQuickAdd) setShowQuickAdd(true);

                              if (addToast) {
                                addToast({
                                  title: 'تم تفعيل زر الطلب للزبون',
                                  message: `تم اختيار المندوب (${delName}) وفتح إمكانية الطلب للزبون (${d.customerName}).`,
                                  type: 'success'
                                });
                              }
                            }} 
                            className="px-2 py-1 bg-amber-600 hover:bg-amber-500 active:scale-95 text-white rounded-lg text-[10px] font-black shadow-xs transition-all cursor-pointer flex items-center gap-1"
                            title="تحديد المندوب وفتح إمكانية إنشاء فاتورة للزبون مباشرة"
                          >
                            <ShoppingBag className="w-3.5 h-3.5" />
                            <span>فتح</span>
                          </button>
                          <button 
                            type="button"
                            onClick={handlePay} 
                            className="px-2.5 py-1 bg-indigo-600 hover:bg-indigo-500 active:scale-95 text-white rounded-lg text-[10px] font-black shadow-xs transition-all cursor-pointer"
                            title="تسديد دين الزبون"
                          >
                            تسديد
                          </button>
                        </div>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
            {debtsLoaded && filteredDebts.length > 0 && (
              <tfoot
                className={`border-t-2 font-black ${
                  isDarkMode
                    ? 'bg-slate-800/95 border-slate-700 text-slate-100'
                    : 'bg-emerald-50/90 border-emerald-200 text-slate-900'
                }`}
              >
                <tr>
                  <td
                    colSpan={currentUser?.isAdmin || isDataEntry ? 3 : 2}
                    className="px-2 py-2.5 text-[10px] sm:text-xs font-black text-slate-700 dark:text-slate-200 whitespace-nowrap"
                  >
                    مجموع المبالغ ({filteredDebts.length})
                  </td>
                  <td className="px-2 py-2.5 font-black text-emerald-700 dark:text-emerald-300 font-mono text-[11px] sm:text-xs whitespace-nowrap">
                    {formatDebtAmount(visibleDebtsTotal)} <span className="text-[9px] font-sans">د.ع</span>
                  </td>
                  <td colSpan={currentUser?.isAdmin || isDataEntry ? 5 : 4} className="px-2 py-2.5" />
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </div>
    );
  };

  const handleImportDebts = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    try {
      const XLSX = await import('xlsx');
      const data = await file.arrayBuffer();
      const workbook = XLSX.read(data, { type: 'array' });
      const worksheet = workbook.Sheets[workbook.SheetNames[0]];
      const jsonData = XLSX.utils.sheet_to_json<any>(worksheet, { header: 1 });

      const batch = writeBatch(db);
      const debtsSnap = await getDocs(collection(db, 'debts'));
      debtsSnap.forEach(d => batch.delete(d.ref));

      // New format: Name, Code, Amount, DelegateCode, InvoiceDate, PaymentDate
      jsonData.slice(1).forEach((row: any) => {
        if (!row[0]) return;
        
        // Helper to convert Excel serial date to YYYY-MM-DD string
        const excelDateToJSDate = (serial: any) => {
            if (typeof serial === 'number') {
                const utc_days = Math.floor(serial - 25569);
                const utc_value = utc_days * 86400;
                const date_info = new Date(utc_value * 1000);
                return date_info.toISOString().split('T')[0];
            }
            return serial; // Assume it's already a string
        };

        const delCodeStr = String(row[3] || '').trim();
        const resolvedDelName = resolveDebtDelegateName({ delegateCode: delCodeStr, delegateName: '' });
        const newDebt = {
          customerName: row[0] || '',
          customerCode: row[1] || '',
          amountDue: Math.round(parseFloat(row[2] || 0) || 0),
          delegateCode: delCodeStr,
          invoiceDate: excelDateToJSDate(row[4]),
          paymentDueDate: excelDateToJSDate(row[5]),
          delegateName: resolvedDelName !== delCodeStr ? resolvedDelName : '',
        };
        
        const debtRef = doc(collection(db, 'debts'));
        batch.set(debtRef, newDebt);
      });
      
      await batch.commit();
      addToast({ message: 'تم استيراد الديون بنجاح ✅', type: 'success', delegateName: currentUser?.name || '', title: 'استيراد', percentage: 0 });
    } catch (e) {
      console.error('Error importing debts:', e);
      addToast({ message: 'فشل استيراد الديون.', type: 'info', delegateName: currentUser?.name || '', title: 'خطأ', percentage: 0 });
    }
  };

  /*
  useEffect(() => {
    if (!currentUser || currentUser.isAdmin) return;
    
    const today = new Date().toISOString().split('T')[0];
    const currentDayName = getFormattedWeekday();

    const delegateRoutes = routes.filter(r =>
        r.delegateName.trim() === currentUser.name.trim() &&
        r.path?.includes(currentDayName)
    );

    const unvisitedCount = delegateRoutes.filter(r => {
        const customerEntries = salesEntries.filter(e => e.customerCode === r.customerCode);
        return !customerEntries.some(e => e.dateString === today);
    }).length;

    if (unvisitedCount > 0) {
        addToast({ message: `تذكير: لديك ${unvisitedCount} زبون لم تتم زيارتهم بعد اليوم.`, type: 'info' });
    }
  }, [routes, salesEntries, currentUser]);
  */

  useEffect(() => {
    const today = new Date().toISOString().split('T')[0];
    const baghdadToday = baghdadStatus.todayBaghdad;
    const queryDates = Array.from(new Set([today, baghdadToday]));
    const q = query(collection(db, 'daily_sales_completion'), where('date', 'in', queryDates));
    const unsub = safeOnSnapshot(
      q, 
      (snap: any) => {
        const completed: Record<string, boolean> = {};
        snap.forEach((d: any) => {
          completed[d.id] = true;
          const data = d.data();
          if (data.delegate) completed[data.delegate] = true;
          if (data.delegateName) completed[data.delegateName] = true;
          if (data.delegateCode) completed[data.delegateCode] = true;
        });
        setCompletedDelegates(completed);
      },
      (err: any) => {
        logFirestoreErrorGracefully(err, 'daily_sales_completion in RoutesScreen');
      },
      'RoutesScreen-completion'
    );
    
    // Load manual visits
    const delegateCode = String(effectiveDelegateCode || '').trim();
    if (delegateCode) {
        const visitsQ = query(collection(db, 'daily_visits'), where('date', '==', today), where('delegateCode', '==', delegateCode));
        const unsubVisits = safeOnSnapshot(
          visitsQ, 
          (snap: any) => {
            const v: Record<string, boolean> = {};
            snap.forEach((d: any) => {
              v[d.data().customerCode] = true;
            });
            setManualVisits(v);
          },
          (err: any) => {
            logFirestoreErrorGracefully(err, 'daily_visits in RoutesScreen');
          },
          'RoutesScreen-manual-visits'
        );
        return () => { unsub(); unsubVisits(); };
    }
    
    return () => unsub();
  }, [currentUser, effectiveDelegateCode, baghdadStatus.todayBaghdad]);

  const [routeFilterDelegate, setRouteFilterDelegate] = useState((currentUser?.isAdmin || isDataEntry) ? '' : currentUser?.delegateCode || '');
  const [routeFilterDay, setRouteFilterDay] = useState('');
  const [routeFilterType, setRouteFilterType] = useState<'' | 'مفرد' | 'جملة'>('');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedRowId, setSelectedRowId] = useState<string | null>(null);
  const [displayLimit, setDisplayLimit] = useState(20);

  // Available delegates for the filter dropdown
  const allAvailableDelegates = useMemo(() => {
    const list: { key: string; value: string; label: string }[] = [];
    const seen = new Set<string>();

    // 1. From delegateAccounts
    delegateAccounts.forEach((acc, idx) => {
      const name = (acc.delegateName || acc.username || '').trim();
      if (name && !seen.has(name.toLowerCase())) {
        seen.add(name.toLowerCase());
        list.push({
          key: acc.username || acc.delegateCode || `del-acc-${idx}`,
          value: name,
          label: acc.delegateName ? `${acc.delegateName} (${acc.delegateCode || acc.username})` : acc.username
        });
      }
    });

    // 2. From delegatesList
    delegatesList.forEach((name, idx) => {
      const cleanName = (name || '').trim();
      if (cleanName && !seen.has(cleanName.toLowerCase())) {
        seen.add(cleanName.toLowerCase());
        list.push({
          key: `del-list-${idx}`,
          value: cleanName,
          label: cleanName
        });
      }
    });

    // 3. From routes themselves
    routes.forEach((r, idx) => {
      const cleanName = (r.delegateName || '').trim();
      if (cleanName && !seen.has(cleanName.toLowerCase())) {
        seen.add(cleanName.toLowerCase());
        list.push({
          key: `route-del-${idx}`,
          value: cleanName,
          label: cleanName
        });
      }
    });

    return list
      .filter((d) => !isHiddenDelegateForFilter(d.value) && !isHiddenDelegateForFilter(d.label))
      .sort((a, b) => a.label.localeCompare(b.label, 'ar'));
  }, [delegateAccounts, delegatesList, routes]);

  useEffect(() => {
    if (!currentUser) return;
    
    // Always load all routes; permissions are granted in rules and delegate filtering is handled securely in memory
    const routesQ = query(collection(db, 'routes'));

    const unsubRoutes = safeOnSnapshot(routesQ, (snap: any) => {
      const loaded: RouteItem[] = [];
      snap.forEach((d: any) => {
        const data = d.data();
        loaded.push({
          ...data,
          id: d.id,
          customerName: String(data.customerName ?? '').trim(),
          customerCode: String(data.customerCode ?? '').trim(),
          customerAddress: String(data.customerAddress ?? '').trim(),
          customerPhone: data.customerPhone ? String(data.customerPhone).trim() : '',
          delegateName: mapDelegateName(String(data.delegateName ?? '').trim()),
          delegateCode: String(data.delegateCode ?? '').trim(),
          path: String(data.path ?? '').trim(),
          customerType: data.customerType || 'مفرد',
          position: typeof data.position === 'number' ? data.position : 0,
          isTemporaryOverride: Boolean(data.isTemporaryOverride || data.is_temporary_override),
          tempAssignedDay: data.tempAssignedDay || data.assigned_day || '',
          overrideExpiresAt: Number(data.overrideExpiresAt || data.override_expires_at) || 0,
          originalPath: data.originalPath || data.path || '',
          isLocationExempt: Boolean(data.isLocationExempt || data.is_location_exempt),
          locationExemptExpiresAt: Number(data.locationExemptExpiresAt || data.location_exempt_expires_at) || 0,
          latitude: parseCoordinate(data.latitude),
          longitude: parseCoordinate(data.longitude),
          shopLocation: data.shopLocation ? String(data.shopLocation).trim() : '',
          repLocationSaved: Boolean(data.repLocationSaved),
          locationClearedAt: Number(data.locationClearedAt) || 0,
          visitedToday: Boolean(data.visitedToday ?? data.visited_today),
        } as RouteItem);
      });
      setRoutes(loaded);
      setRoutesLoaded(true);
    }, (err: any) => {
      logFirestoreErrorGracefully(err, 'routes in RoutesScreen');
      setRoutesLoaded(true);
    }, 'RoutesScreen-routes');
    return () => unsubRoutes();
  }, [currentUser]);

  // Real-time Baghdad time & active route day calculation
  // At 6:00 PM (18:00) Baghdad time daily, the active route switches to tomorrow's route
  const [nowDate, setNowDate] = useState(() => new Date());

  useEffect(() => {
    // Tick every 30 seconds to catch the 6:00 PM (18:00) shift accurately
    const timer = setInterval(() => {
      setNowDate(new Date());
    }, 30000);
    return () => clearInterval(timer);
  }, []);

  const routeDayInfo = useMemo(() => {
    try {
      const timeFormatter = new Intl.DateTimeFormat('en-US', {
        timeZone: 'Asia/Baghdad',
        hour12: false,
        hour: 'numeric',
        minute: 'numeric',
      });
      const parts = timeFormatter.formatToParts(nowDate);
      const hour = parseInt(parts.find((p) => p.type === 'hour')?.value || '0', 10);
      const minute = parseInt(parts.find((p) => p.type === 'minute')?.value || '0', 10);

      // Check if current Baghdad time is 6:00 PM (18:00) or later
      const isPast6PM = hour > 18 || (hour === 18 && minute >= 0);

      // Today in Baghdad
      const todayDayName = new Intl.DateTimeFormat('ar', { weekday: 'long', timeZone: 'Asia/Baghdad' }).format(nowDate);

      // Tomorrow in Baghdad
      const tomorrowDate = new Date(nowDate.getTime() + 24 * 60 * 60 * 1000);
      const tomorrowDayName = new Intl.DateTimeFormat('ar', { weekday: 'long', timeZone: 'Asia/Baghdad' }).format(tomorrowDate);

      const activeDay = isPast6PM ? tomorrowDayName : todayDayName;

      return {
        isPast6PM,
        todayDayName,
        tomorrowDayName,
        activeDay
      };
    } catch {
      const fallbackDay = new Intl.DateTimeFormat('ar', { weekday: 'long' }).format(nowDate);
      return {
        isPast6PM: false,
        todayDayName: fallbackDay,
        tomorrowDayName: fallbackDay,
        activeDay: fallbackDay
      };
    }
  }, [nowDate]);

  const currentDay = routeDayInfo.activeDay;
  const isCompleted = Boolean(
    completedDelegates[currentUser?.name || ''] ||
    isDelegateCompletedToday(currentUser?.name, currentUser?.delegateCode)
  );

  // Pre-indexed summary of customer sales (visited today, weight today) scoped strictly by customerCode
  // (falling back to customerName + delegateName ONLY when an invoice has no customerCode)
  const customerSalesSummaryMap = useMemo(() => {
    const todayStr = baghdadStatus.todayBaghdad || new Date().toISOString().split('T')[0];
    const byCode = new Map<string, { visitedToday: boolean; totalWeightToday: number }>();
    const byNameDelegateNoCode = new Map<string, { visitedToday: boolean; totalWeightToday: number }>();

    allSalesEntries.forEach(e => {
      if (e.status === 'cancelled') return;
      if (e.dateString !== todayStr) return;

      const cCode = String(e.customerCode ?? '').trim();
      const weight = Number(e.totalWeightKg) || 0;

      if (cCode) {
        let item = byCode.get(cCode);
        if (!item) {
          item = { visitedToday: false, totalWeightToday: 0 };
          byCode.set(cCode, item);
        }
        item.visitedToday = true;
        item.totalWeightToday += weight;
      } else if (e.customerName) {
        const cNameNorm = normalizeArabic(e.customerName);
        const delNorm = normalizeArabic(e.delegateName);
        if (!cNameNorm) return;
        const key = `${cNameNorm}::${delNorm}`;
        let item = byNameDelegateNoCode.get(key);
        if (!item) {
          item = { visitedToday: false, totalWeightToday: 0 };
          byNameDelegateNoCode.set(key, item);
        }
        item.visitedToday = true;
        item.totalWeightToday += weight;
      }
    });

    return { byCode, byNameDelegateNoCode };
  }, [allSalesEntries, baghdadStatus.todayBaghdad]);

  const getCustomerSalesSummary = React.useCallback((r: RouteItem) => {
    const cCode = String(r.customerCode ?? '').trim();
    if (cCode) {
      return customerSalesSummaryMap.byCode.get(cCode);
    }
    const cNameNorm = normalizeArabic(r.customerName);
    const delNorm = normalizeArabic(r.delegateName);
    if (!cNameNorm) return undefined;
    return customerSalesSummaryMap.byNameDelegateNoCode.get(`${cNameNorm}::${delNorm}`);
  }, [customerSalesSummaryMap]);

  const isVisited = React.useCallback((r: RouteItem) => {
    const cCode = String(r.customerCode ?? '').trim();
    const summary = getCustomerSalesSummary(r);
    return Boolean(summary?.visitedToday || (cCode && manualVisits[cCode]));
  }, [getCustomerSalesSummary, manualVisits]);

  // Precompute distinct invoice counts per customer code (never cross-colliding common shop names)
  const customerInvoicesCountMap = useMemo(() => {
    const byCode = new Map<string, Set<string>>();
    const byNameDelegateNoCode = new Map<string, Set<string>>();
    allSalesEntries.forEach(e => {
      if (e.status === 'cancelled') return;
      const cCode = String(e.customerCode ?? '').trim().toLowerCase();
      const cNameNorm = normalizeArabic(e.customerName);
      const delNorm = normalizeArabic(e.delegateName);
      const invKey = e.invoiceId || `${e.dateString}_${delNorm}_${cCode || cNameNorm}`;
      if (cCode) {
        if (!byCode.has(cCode)) byCode.set(cCode, new Set());
        byCode.get(cCode)!.add(invKey);
      } else if (cNameNorm) {
        const key = `${cNameNorm}::${delNorm}`;
        if (!byNameDelegateNoCode.has(key)) byNameDelegateNoCode.set(key, new Set());
        byNameDelegateNoCode.get(key)!.add(invKey);
      }
    });
    return { byCode, byNameDelegateNoCode };
  }, [allSalesEntries]);

  const getRouteItemInvoicesCount = React.useCallback((r: RouteItem) => {
    const cCode = String(r.customerCode ?? '').trim().toLowerCase();
    if (cCode) {
      return customerInvoicesCountMap.byCode.get(cCode)?.size || 0;
    }
    const cNameNorm = normalizeArabic(r.customerName);
    const delNorm = normalizeArabic(r.delegateName);
    if (!cNameNorm) return 0;
    return customerInvoicesCountMap.byNameDelegateNoCode.get(`${cNameNorm}::${delNorm}`)?.size || 0;
  }, [customerInvoicesCountMap]);

  // Customer phone lookup across debts and sales entries for instant fallback
  const customerPhoneLookup = useMemo(() => {
    const map = new Map<string, string>();
    debts.forEach((d: any) => {
      const code = String(d.customerCode ?? '').trim();
      const phone = String(d.customerPhone || d.phone || '').trim();
      if (code && phone) map.set(code, phone);
    });
    allSalesEntries.forEach((e: any) => {
      const code = String(e.customerCode ?? '').trim();
      const phone = String(e.customerPhone || e.phone || '').trim();
      if (code && phone && !map.has(code)) map.set(code, phone);
    });
    return map;
  }, [debts, allSalesEntries]);

  const getCustomerPhone = React.useCallback((r: RouteItem): string => {
    if (r.customerPhone && r.customerPhone.trim()) return r.customerPhone.trim();
    const cCode = String(r.customerCode || '').trim();
    const fromMap = customerPhoneLookup.get(cCode);
    if (fromMap) return fromMap;
    const match = r.customerName?.match(/(07\d{9}|9647\d{9}|\+9647\d{9})/);
    if (match) return match[0];
    return '';
  }, [customerPhoneLookup]);

  // Helper: determine if a given delegate's workday has ended today
  // (either they clicked "لقد أكملت مبيعات اليوم" OR official closing time has passed without an active custom extension)
  const getDelegateDayEndStatus = React.useCallback(
    (delName?: string, delCode?: string): { ended: boolean; reason: 'closing_time_expired' | 'delegate_completed_sales' } => {
      const nameStr = (delName || '').trim();
      const normDel = normalizeArabic(nameStr);
      const customTimerInfo = delegateCustomTimes[nameStr] || delegateCustomTimes[normDel];

      let hasActiveCustomExtension = false;
      if (customTimerInfo && customTimerInfo.active) {
        if (customTimerInfo.expireAtTimestamp) {
          hasActiveCustomExtension = Date.now() < customTimerInfo.expireAtTimestamp;
        } else if (customTimerInfo.customTime) {
          try {
            const now = new Date();
            const parts = new Intl.DateTimeFormat('en-US', {
              timeZone: 'Asia/Baghdad',
              hour12: false,
              hour: 'numeric',
              minute: 'numeric',
              second: 'numeric',
            }).formatToParts(now);
            const h = parseInt(parts.find((p) => p.type === 'hour')?.value || '0', 10);
            const m = parseInt(parts.find((p) => p.type === 'minute')?.value || '0', 10);
            const s = parseInt(parts.find((p) => p.type === 'second')?.value || '0', 10);
            const currentSec = h * 3600 + m * 60 + s;
            const [th, tm] = customTimerInfo.customTime.split(':');
            const targetSec = parseInt(th || '21', 10) * 3600 + parseInt(tm || '00', 10) * 60;
            hasActiveCustomExtension = currentSec < targetSec;
          } catch {
            hasActiveCustomExtension = false;
          }
        }
      }

      const delegateCompleted = Boolean(
        (nameStr && completedDelegates[nameStr]) ||
          (normDel && completedDelegates[normDel]) ||
          isDelegateCompletedToday(delName, delCode)
      );

      if (delegateCompleted && !hasActiveCustomExtension) {
        return { ended: true, reason: 'delegate_completed_sales' };
      }
      if (baghdadStatus.isPastClosing && !hasActiveCustomExtension) {
        return { ended: true, reason: 'closing_time_expired' };
      }
      return { ended: false, reason: 'closing_time_expired' };
    },
    [delegateCustomTimes, completedDelegates, baghdadStatus.isPastClosing, timeTick]
  );

  // Count how many distinct delegates have completed their sales today
  const completedDelegatesCountToday = useMemo(() => {
    const names = new Set<string>();
    Object.entries(completedDelegates).forEach(([k, v]) => {
      if (v) names.add(normalizeArabic(k));
    });
    return names.size;
  }, [completedDelegates]);

  const isAdminOrDataEntryViewer = Boolean(
    (currentUser?.isAdmin || currentUser?.role === 'admin' || currentUser?.name === 'الأدمن' || isDataEntry) &&
      currentUser?.role !== 'delegate' &&
      currentUser?.role !== 'sauceOnly' &&
      currentUser?.username?.toLowerCase() !== 'mohammedsauce'
  );

  // Shops on TODAY's route that have pending or admin_review Protein Compensation or Expiry requests.
  // Appears as an alert every time Admin / Data Entry opens the Routes page regardless of Compensation page pagination.
  // Once marked "تم ارسال ايميل به" (approved), "تم التعويض" (compensated), or "رفض" (rejected), the request leaves this alert immediately.
  const todayRoutePendingCompShops = useMemo(() => {
    if (!isAdminOrDataEntryViewer || routes.length === 0) return [];
    const normTodayDay = normalizeArabic(routeDayInfo.todayDayName);
    if (!normTodayDay) return [];

    const normCode = (val?: string | number | null) =>
      normalizeArabic(parseArabicDigits(String(val ?? '')).trim().replace(/\.0+$/, ''));

    const todayByCode = new Set<string>();
    const todayByNameAndDelName = new Set<string>();
    const todayByNameAndDelCode = new Set<string>();
    const todayByNameOnly = new Set<string>();

    routes.forEach((r) => {
      const effDay = normalizeArabic(getEffectiveRouteDay(r));
      if (!effDay || (!effDay.includes(normTodayDay) && !normTodayDay.includes(effDay))) {
        return;
      }
      const cCode = normCode(r.customerCode);
      const cName = normalizeArabic(r.customerName);
      const dName = normalizeArabic(mapDelegateName(String(r.delegateName || '')));
      const dCode = normCode(r.delegateCode);

      if (cCode) todayByCode.add(cCode);
      if (cName) {
        todayByNameOnly.add(cName);
        if (dName) todayByNameAndDelName.add(`${cName}::${dName}`);
        if (dCode) todayByNameAndDelCode.add(`${cName}::${dCode}`);
      }
    });

    const isShopOnTodayRoute = (item: {
      shopName?: string;
      customerCode?: string;
      delegateName?: string;
      delegateCode?: string;
    }): boolean => {
      const cCode = normCode(item.customerCode);
      const cName = normalizeArabic(item.shopName);
      const dName = normalizeArabic(mapDelegateName(String(item.delegateName || '')));
      const dCode = normCode(item.delegateCode);

      if (cCode && todayByCode.has(cCode)) return true;
      if (cName && dCode && todayByNameAndDelCode.has(`${cName}::${dCode}`)) return true;
      if (cName && dName && todayByNameAndDelName.has(`${cName}::${dName}`)) return true;
      if (!cCode && cName && todayByNameOnly.has(cName)) return true;
      return false;
    };

    type PendingCompItem = {
      id: string;
      kind: 'protein' | 'expired';
      status: 'pending' | 'admin_review';
      productName: string;
      pieceCount?: number;
      shopName: string;
      customerCode?: string;
      delegateName: string;
      delegateCode?: string;
    };

    const grouped = new Map<
      string,
      {
        key: string;
        shopName: string;
        customerCode: string;
        delegateName: string;
        hasProtein: boolean;
        hasExpired: boolean;
        items: PendingCompItem[];
      }
    >();

    const pushIfPendingToday = (
      req: ProteinProductRequest | ExpiredProductRequest,
      kind: 'protein' | 'expired'
    ) => {
      const reqStatus = req.status || 'pending';
      if (reqStatus !== 'pending' && reqStatus !== 'admin_review') return;
      if (!isShopOnTodayRoute(req)) return;

      const cCode = String(req.customerCode || '').trim();
      const sName = String(req.shopName || '').trim();
      const dName = String(req.delegateName || '').trim();
      const key = cCode
        ? `code::${normCode(cCode)}`
        : `name::${normalizeArabic(sName)}::${normalizeArabic(dName)}`;

      const existing = grouped.get(key);
      const entry: PendingCompItem = {
        id: `${kind}_${req.id}`,
        kind,
        status: reqStatus,
        productName: req.productName || '',
        pieceCount: req.pieceCount,
        shopName: sName,
        customerCode: cCode,
        delegateName: dName,
        delegateCode: req.delegateCode,
      };

      if (!existing) {
        grouped.set(key, {
          key,
          shopName: sName,
          customerCode: cCode,
          delegateName: dName,
          hasProtein: kind === 'protein',
          hasExpired: kind === 'expired',
          items: [entry],
        });
      } else {
        if (!existing.customerCode && cCode) existing.customerCode = cCode;
        if (kind === 'protein') existing.hasProtein = true;
        if (kind === 'expired') existing.hasExpired = true;
        existing.items.push(entry);
      }
    };

    proteinProductRequests.forEach((r) => pushIfPendingToday(r, 'protein'));
    expiredProductRequests.forEach((r) => pushIfPendingToday(r, 'expired'));

    return Array.from(grouped.values()).sort((a, b) =>
      a.shopName.localeCompare(b.shopName, 'ar')
    );
  }, [
    isAdminOrDataEntryViewer,
    routes,
    routeDayInfo.todayDayName,
    proteinProductRequests,
    expiredProductRequests,
  ]);

  // Compute ALL today's live RED shops (scheduled on today's Baghdad weekday,
  // NO non-cancelled invoice today (`!isVisited`), and NO unsuccessful visit today (`!isRouteUnsuccessfulToday`)).
  // Successful visits (GREEN) are NEVER included; unsuccessful visits (YELLOW) belong to Sub-section 1.
  const todayLiveRedShops = useMemo<EndOfDayUnvisitedShop[]>(() => {
    const todayStr = baghdadStatus.todayBaghdad || new Date().toISOString().split('T')[0];
    const normTodayDay = normalizeArabic(routeDayInfo.todayDayName);
    if (!normTodayDay || enrichedRoutes.length === 0) return [];

    const seenKeys = new Set<string>();
    const results: EndOfDayUnvisitedShop[] = [];
    const nowIso = new Date().toISOString();

    enrichedRoutes.forEach((r) => {
      const effDay = normalizeArabic(getEffectiveRouteDay(r));
      if (!effDay || (!effDay.includes(normTodayDay) && !normTodayDay.includes(effDay))) {
        return;
      }

      // Exclude GREEN shops (invoiced/visited today)
      if (isVisited(r)) return;

      // Exclude YELLOW shops (unsuccessful visit recorded today — shown in Sub-section 1)
      if (isRouteUnsuccessfulToday(r)) return;

      const cCode = String(r.customerCode ?? '').trim();
      const cNameNorm = normalizeArabic(r.customerName);
      const delNorm = normalizeArabic(r.delegateName);
      const dedupeKey = cCode ? `code::${cCode}` : `name::${cNameNorm}::${delNorm}`;
      if (seenKeys.has(dedupeKey)) return;
      seenKeys.add(dedupeKey);

      const endStatus = getDelegateDayEndStatus(r.delegateName, r.delegateCode);
      const coords = resolveRouteCoordinatesWithCache(r, cachedShopCoordsMap);
      const hasMapLocation = coords.latitude !== null && coords.longitude !== null;
      const safeIdPart = (cCode || cNameNorm || r.id || 'shop').replace(/[^a-zA-Z0-9\u0600-\u06FF_-]/g, '_');
      const safeDelPart = (delNorm || 'rep').replace(/[^a-zA-Z0-9\u0600-\u06FF_-]/g, '_');

      results.push({
        id: `${todayStr}_${safeIdPart}_${safeDelPart}`,
        routeId: r.id,
        customerCode: cCode,
        customerName: r.customerName,
        customerAddress: r.customerAddress || '',
        customerType: r.customerType || 'مفرد',
        phone: getCustomerPhone(r) || '',
        delegateName: r.delegateName || '',
        delegateCode: r.delegateCode || '',
        routeDay: getEffectiveRouteDay(r) || routeDayInfo.todayDayName,
        dateString: todayStr,
        latitude: hasMapLocation ? coords.latitude : null,
        longitude: hasMapLocation ? coords.longitude : null,
        hasMapLocation,
        closureReason: endStatus.ended ? endStatus.reason : 'in_progress_unvisited',
        recordedAt: nowIso,
      });
    });

    results.sort((a, b) => {
      const delCmp = (a.delegateName || '').localeCompare(b.delegateName || '', 'ar');
      if (delCmp !== 0) return delCmp;
      return (a.customerName || '').localeCompare(b.customerName || '', 'ar');
    });

    return results;
  }, [
    enrichedRoutes,
    baghdadStatus.todayBaghdad,
    routeDayInfo.todayDayName,
    getDelegateDayEndStatus,
    isVisited,
    unsuccessfulVisitsTodayKeys,
    cachedShopCoordsMap,
    getCustomerPhone,
  ]);

  // Subset of today's red shops whose delegate's day has ended (persisted to Firestore for subsequent days)
  const todayEndedUnvisitedShops = useMemo<EndOfDayUnvisitedShop[]>(
    () => todayLiveRedShops.filter((s) => s.closureReason !== 'in_progress_unvisited'),
    [todayLiveRedShops]
  );

  // Persist today's ended-day unvisited (red) shops snapshot to Firestore (1 compact doc per date)
  // so Admin always has a persistent record even on subsequent days.
  useEffect(() => {
    if (isGlobalQuotaExceeded() || enrichedRoutes.length === 0) return;
    const todayStr = baghdadStatus.todayBaghdad;
    if (!todayStr) return;

    if (isStrictAdmin) {
      const existingTodaySnap = dailyUnvisitedSnapshots.find((s) => s.dateString === todayStr);
      const dismissedSet = new Set<string>(existingTodaySnap?.dismissedShopIds || []);
      const effectiveShops = todayEndedUnvisitedShops.filter((s) => !dismissedSet.has(s.id));

      if (effectiveShops.length === 0 && !existingTodaySnap) return;

      const nextSig = `admin|${todayStr}|${effectiveShops.map((s) => s.id).join(',')}`;
      const savedSig = existingTodaySnap
        ? `admin|${todayStr}|${(existingTodaySnap.shops || []).map((s) => s.id).join(',')}`
        : '';

      if (nextSig === savedSig || nextSig === lastSyncedUnvisitedSigRef.current) return;
      lastSyncedUnvisitedSigRef.current = nextSig;

      const payload: DailyUnvisitedSnapshot = {
        id: todayStr,
        dateString: todayStr,
        routeDay: routeDayInfo.todayDayName,
        closingTime: formattedTargetTime,
        shops: effectiveShops,
        dismissedShopIds: existingTodaySnap?.dismissedShopIds || [],
        updatedAt: new Date().toISOString(),
        timestamp: Date.now(),
      };

      setDoc(doc(db, 'daily_unvisited_shops', todayStr), cleanFirestoreData(payload), { merge: true }).catch((err) => {
        logFirestoreErrorGracefully(err, 'sync daily_unvisited_shops (admin)');
      });
      return;
    }

    // Representative side: if this rep's own day has ended, merge ONLY their own unvisited red shops once
    // so Admin sees them even if Admin didn't open the app before midnight.
    if (isFieldRep && currentUser) {
      const myName = normalizeArabic(currentUser.name || currentUser.delegateName || '');
      const myCode = normalizeArabic(effectiveDelegateCode || currentUser.delegateCode || '');
      if (!myName && !myCode) return;

      const myOwnShops = todayEndedUnvisitedShops.filter((s) => {
        const sDel = normalizeArabic(s.delegateName);
        const sCode = normalizeArabic(s.delegateCode);
        return (
          (myName !== '' && (sDel === myName || sDel.includes(myName) || myName.includes(sDel))) ||
          (myCode !== '' && sCode === myCode)
        );
      });

      if (myOwnShops.length === 0) return;

      const repSig = `rep|${todayStr}|${myName || myCode}|${myOwnShops.map((s) => s.id).join(',')}`;
      if (repSig === lastSyncedUnvisitedSigRef.current) return;
      try {
        if (sessionStorage.getItem(`eod_unvisited_synced_${todayStr}`) === repSig) {
          lastSyncedUnvisitedSigRef.current = repSig;
          return;
        }
      } catch {}

      lastSyncedUnvisitedSigRef.current = repSig;
      const docRef = doc(db, 'daily_unvisited_shops', todayStr);

      getDoc(docRef)
        .then((snap) => {
          const existing = snap.exists() ? (snap.data() as Partial<DailyUnvisitedSnapshot>) : null;
          const dismissedSet = new Set<string>(Array.isArray(existing?.dismissedShopIds) ? existing!.dismissedShopIds! : []);
          const existingShops: EndOfDayUnvisitedShop[] = Array.isArray(existing?.shops) ? existing!.shops! : [];

          const otherDelegatesShops = existingShops.filter((s) => {
            const sDel = normalizeArabic(s.delegateName);
            const sCode = normalizeArabic(s.delegateCode);
            const isMine =
              (myName !== '' && (sDel === myName || sDel.includes(myName) || myName.includes(sDel))) ||
              (myCode !== '' && sCode === myCode);
            return !isMine;
          });

          const filteredMyShops = myOwnShops.filter((s) => !dismissedSet.has(s.id));
          const mergedShops = [...otherDelegatesShops, ...filteredMyShops];

          return setDoc(
            docRef,
            cleanFirestoreData({
              id: todayStr,
              dateString: todayStr,
              routeDay: existing?.routeDay || routeDayInfo.todayDayName,
              closingTime: formattedTargetTime,
              shops: mergedShops,
              dismissedShopIds: Array.from(dismissedSet),
              updatedAt: new Date().toISOString(),
              timestamp: Date.now(),
            }),
            { merge: true }
          );
        })
        .then(() => {
          try {
            sessionStorage.setItem(`eod_unvisited_synced_${todayStr}`, repSig);
          } catch {}
        })
        .catch((err) => {
          logFirestoreErrorGracefully(err, 'sync daily_unvisited_shops (rep)');
        });
    }
  }, [
    isStrictAdmin,
    isFieldRep,
    currentUser,
    effectiveDelegateCode,
    enrichedRoutes.length,
    baghdadStatus.todayBaghdad,
    routeDayInfo.todayDayName,
    formattedTargetTime,
    todayEndedUnvisitedShops,
    dailyUnvisitedSnapshots,
  ]);

  const handleDeleteUnvisitedShopRow = async (dateString: string, shopId: string) => {
    if (!isStrictAdmin || !dateString || !shopId) return;
    try {
      const existingSnap = dailyUnvisitedSnapshots.find((s) => s.dateString === dateString);
      const currentShops =
        dateString === baghdadStatus.todayBaghdad && (!existingSnap || existingSnap.shops.length === 0)
          ? todayEndedUnvisitedShops
          : existingSnap?.shops || [];
      const updatedShops = currentShops.filter((s) => s.id !== shopId);
      const updatedDismissed = Array.from(new Set([...(existingSnap?.dismissedShopIds || []), shopId]));

      await setDoc(
        doc(db, 'daily_unvisited_shops', dateString),
        cleanFirestoreData({
          id: dateString,
          dateString,
          routeDay: existingSnap?.routeDay || routeDayInfo.todayDayName,
          closingTime: existingSnap?.closingTime || formattedTargetTime,
          shops: updatedShops,
          dismissedShopIds: updatedDismissed,
          updatedAt: new Date().toISOString(),
          timestamp: Date.now(),
        }),
        { merge: true }
      );

      addToast?.({
        title: 'تم الحذف بنجاح',
        message: 'تمت إزالة المحل من سجل المحلات الحمراء غير المزارة.',
        type: 'success',
      });
    } catch (err) {
      logFirestoreErrorGracefully(err, 'handleDeleteUnvisitedShopRow');
      addToast?.({
        title: 'تعذر الحذف',
        message: 'حدث خطأ أثناء حذف السجل، يرجى المحاولة لاحقاً.',
        type: 'reminder',
      });
    }
  };

  const handleDeleteUnvisitedDaySnapshot = async (dateString: string) => {
    if (!isStrictAdmin || !dateString) return;
    try {
      if (dateString === baghdadStatus.todayBaghdad) {
        const existingSnap = dailyUnvisitedSnapshots.find((s) => s.dateString === dateString);
        const allTodayIds = Array.from(
          new Set([
            ...(existingSnap?.dismissedShopIds || []),
            ...(existingSnap?.shops || []).map((s) => s.id),
            ...todayLiveRedShops.map((s) => s.id),
          ])
        );
        await setDoc(
          doc(db, 'daily_unvisited_shops', dateString),
          cleanFirestoreData({
            id: dateString,
            dateString,
            routeDay: existingSnap?.routeDay || routeDayInfo.todayDayName,
            closingTime: formattedTargetTime,
            shops: [],
            dismissedShopIds: allTodayIds,
            updatedAt: new Date().toISOString(),
            timestamp: Date.now(),
          }),
          { merge: true }
        );
      } else {
        await deleteDoc(doc(db, 'daily_unvisited_shops', dateString));
      }

      addToast?.({
        title: 'تم مسح سجل اليوم',
        message: `تم مسح جدول المحلات غير المزارة لتاريخ ${dateString} بنجاح.`,
        type: 'success',
      });
    } catch (err) {
      logFirestoreErrorGracefully(err, 'handleDeleteUnvisitedDaySnapshot');
      addToast?.({
        title: 'تعذر المسح',
        message: 'حدث خطأ أثناء مسح سجل اليوم، يرجى المحاولة لاحقاً.',
        type: 'reminder',
      });
    }
  };

  // Base routes filtered by Customer Type and Search Query (for counting Days & Delegates)
  const routesFilteredByTypeAndSearch = useMemo(() => {
    const rawQuery = searchQuery.trim();
    const normalizedQuery = normalizeArabic(rawQuery);
    const searchTerms = normalizedQuery.split(' ').filter(Boolean);
    const isSearching = searchTerms.length > 0;

    return enrichedRoutes.filter(r => {
      // 1. Customer Type filter
      if (routeFilterType === 'جملة' && r.customerType !== 'جملة') return false;
      if (routeFilterType === 'مفرد' && r.customerType === 'جملة') return false;

      // 2. Search query filter
      if (isSearching) {
        const searchableText = [
          normalizeArabic(r.customerName),
          normalizeArabic(r.customerCode),
          normalizeArabic(r.customerAddress),
          normalizeArabic(r.customerPhone),
          normalizeArabic(r.path),
          normalizeArabic(r.delegateName),
          normalizeArabic(r.delegateCode),
          normalizeArabic(r.customerType)
        ].join(' ');

        const matchesAll = searchTerms.every(term => searchableText.includes(term));
        if (!matchesAll) return false;
      }

      return true;
    });
  }, [enrichedRoutes, routeFilterType, searchQuery]);

  // Dynamic Day shop counts
  const dayCounts = useMemo(() => {
    const delegateFiltered = routesFilteredByTypeAndSearch.filter(r => {
      if (!currentUser?.isAdmin && !isDataEntry) {
        const currentName = normalizeArabic(currentUser?.name);
        const currentCode = normalizeArabic(currentUser?.delegateCode);
        const currentUsername = normalizeArabic(currentUser?.username);
        const rDelName = normalizeArabic(r.delegateName);
        const rDelCode = normalizeArabic(r.delegateCode);

        return (currentName !== '' && (rDelName.includes(currentName) || currentName.includes(rDelName))) ||
               (currentCode !== '' && (rDelCode === currentCode || rDelName.includes(currentCode))) ||
               (currentUsername !== '' && (rDelName.includes(currentUsername) || rDelCode === currentUsername));
      }

      if (!routeFilterDelegate) return true;

      const filterNorm = normalizeArabic(routeFilterDelegate);
      const rDelName = normalizeArabic(r.delegateName);
      const rDelCode = normalizeArabic(r.delegateCode);

      const matchedAccount = delegateAccounts.find(
        a => (a.delegateCode && normalizeArabic(a.delegateCode) === filterNorm) ||
             (a.username && normalizeArabic(a.username) === filterNorm) ||
             (a.delegateName && normalizeArabic(a.delegateName) === filterNorm)
      );

      const matchCode = matchedAccount?.delegateCode ? normalizeArabic(matchedAccount.delegateCode) : '';
      const matchName = matchedAccount?.delegateName ? normalizeArabic(matchedAccount.delegateName) : '';
      const matchUser = matchedAccount?.username ? normalizeArabic(matchedAccount.username) : '';

      return (
        (rDelName !== '' && (
          rDelName === filterNorm ||
          rDelName.includes(filterNorm) ||
          filterNorm.includes(rDelName) ||
          (matchName !== '' && (rDelName === matchName || rDelName.includes(matchName))) ||
          (matchUser !== '' && (rDelName === matchUser || rDelName.includes(matchUser)))
        )) ||
        (rDelCode !== '' && (
          rDelCode === filterNorm ||
          rDelCode.includes(filterNorm) ||
          (matchCode !== '' && (rDelCode === matchCode || rDelCode.includes(matchCode))) ||
          (matchUser !== '' && (rDelCode === matchUser || rDelCode.includes(matchUser)))
        ))
      );
    });

    const counts: Record<string, number> = {
      '': delegateFiltered.length
    };

    const daysList = ['السبت', 'الأحد', 'الاثنين', 'الثلاثاء', 'الاربعاء', 'الخميس'];
    daysList.forEach(day => {
      const normDay = normalizeArabic(day);
      counts[day] = delegateFiltered.filter(r => normalizeArabic(getEffectiveRouteDay(r)).includes(normDay)).length;
    });

    return counts;
  }, [routesFilteredByTypeAndSearch, currentUser, isDataEntry, routeFilterDelegate, delegateAccounts]);

  // Dynamic Delegate shop counts
  const delegateCounts = useMemo(() => {
    const dayFiltered = routesFilteredByTypeAndSearch.filter(r => {
      if (currentUser?.isAdmin || isDataEntry) {
        if (routeFilterDay) {
          return normalizeArabic(getEffectiveRouteDay(r)).includes(normalizeArabic(routeFilterDay));
        }
        return true;
      } else {
        const normCurrentDay = normalizeArabic(currentDay);
        const normPath = normalizeArabic(getEffectiveRouteDay(r));
        return normPath.includes(normCurrentDay) || normCurrentDay.includes(normPath);
      }
    });

    const counts: Record<string, number> = {
      '': dayFiltered.length
    };

    allAvailableDelegates.forEach(d => {
      const filterNorm = normalizeArabic(d.value);
      const matchedAccount = delegateAccounts.find(
        a => (a.delegateCode && normalizeArabic(a.delegateCode) === filterNorm) ||
             (a.username && normalizeArabic(a.username) === filterNorm) ||
             (a.delegateName && normalizeArabic(a.delegateName) === filterNorm)
      );

      const matchCode = matchedAccount?.delegateCode ? normalizeArabic(matchedAccount.delegateCode) : '';
      const matchName = matchedAccount?.delegateName ? normalizeArabic(matchedAccount.delegateName) : '';
      const matchUser = matchedAccount?.username ? normalizeArabic(matchedAccount.username) : '';

      const count = dayFiltered.filter(r => {
        const rDelName = normalizeArabic(r.delegateName);
        const rDelCode = normalizeArabic(r.delegateCode);

        return (
          (rDelName !== '' && (
            rDelName === filterNorm ||
            rDelName.includes(filterNorm) ||
            filterNorm.includes(rDelName) ||
            (matchName !== '' && (rDelName === matchName || rDelName.includes(matchName))) ||
            (matchUser !== '' && (rDelName === matchUser || rDelName.includes(matchUser)))
          )) ||
          (rDelCode !== '' && (
            rDelCode === filterNorm ||
            rDelCode.includes(filterNorm) ||
            (matchCode !== '' && (rDelCode === matchCode || rDelCode.includes(matchCode))) ||
            (matchUser !== '' && (rDelCode === matchUser || rDelCode.includes(matchUser)))
          ))
        );
      }).length;

      counts[d.value] = count;
      counts[d.key] = count;
    });

    return counts;
  }, [routesFilteredByTypeAndSearch, currentUser, isDataEntry, routeFilterDay, currentDay, allAvailableDelegates, delegateAccounts]);

  const routesBeforeTypeFilter = useMemo(() => {
    const rawQuery = searchQuery.trim();
    const normalizedQuery = normalizeArabic(rawQuery);
    const searchTerms = normalizedQuery.split(' ').filter(Boolean);
    const isSearching = searchTerms.length > 0;

    return enrichedRoutes.filter(r => {
      // 1. Delegate matching
      let delegateMatch = true;
      if (currentUser?.isAdmin || isDataEntry) {
        if (routeFilterDelegate) {
          const filterNorm = normalizeArabic(routeFilterDelegate);
          const rDelName = normalizeArabic(r.delegateName);
          const rDelCode = normalizeArabic(r.delegateCode);

          const matchedAccount = delegateAccounts.find(
            a => (a.delegateCode && normalizeArabic(a.delegateCode) === filterNorm) ||
                 (a.username && normalizeArabic(a.username) === filterNorm) ||
                 (a.delegateName && normalizeArabic(a.delegateName) === filterNorm)
          );

          const matchCode = matchedAccount?.delegateCode ? normalizeArabic(matchedAccount.delegateCode) : '';
          const matchName = matchedAccount?.delegateName ? normalizeArabic(matchedAccount.delegateName) : '';
          const matchUser = matchedAccount?.username ? normalizeArabic(matchedAccount.username) : '';

          delegateMatch = 
            (rDelName !== '' && (
              rDelName === filterNorm ||
              rDelName.includes(filterNorm) ||
              filterNorm.includes(rDelName) ||
              (matchName !== '' && (rDelName === matchName || rDelName.includes(matchName))) ||
              (matchUser !== '' && (rDelName === matchUser || rDelName.includes(matchUser)))
            )) ||
            (rDelCode !== '' && (
              rDelCode === filterNorm ||
              rDelCode.includes(filterNorm) ||
              (matchCode !== '' && (rDelCode === matchCode || rDelCode.includes(matchCode))) ||
              (matchUser !== '' && (rDelCode === matchUser || rDelCode.includes(matchUser)))
            ));
        }
      } else {
        // Non-admin delegate: match only their own routes
        const currentName = normalizeArabic(currentUser?.name);
        const currentCode = normalizeArabic(currentUser?.delegateCode);
        const currentUsername = normalizeArabic(currentUser?.username);
        const rDelName = normalizeArabic(r.delegateName);
        const rDelCode = normalizeArabic(r.delegateCode);

        delegateMatch = (currentName !== '' && (rDelName.includes(currentName) || currentName.includes(rDelName))) ||
                        (currentCode !== '' && (rDelCode === currentCode || rDelName.includes(currentCode))) ||
                        (currentUsername !== '' && (rDelName.includes(currentUsername) || rDelCode === currentUsername));
      }

      if (!delegateMatch) return false;

      // 2. Day / Active Route matching (Strictly restricted to currently active/selected route)
      let dayMatch = true;
      if (currentUser?.isAdmin || isDataEntry) {
        if (routeFilterDay) {
          dayMatch = normalizeArabic(getEffectiveRouteDay(r)).includes(normalizeArabic(routeFilterDay));
        }
      } else {
        // For delegate / representative: restricted strictly to today's active route
        const normCurrentDay = normalizeArabic(currentDay);
        const normPath = normalizeArabic(getEffectiveRouteDay(r));
        dayMatch = normPath.includes(normCurrentDay) || normCurrentDay.includes(normPath);
      }

      if (!dayMatch) return false;

      // 3. Search matching across customer fields
      if (isSearching) {
        const searchableText = [
          normalizeArabic(r.customerName),
          normalizeArabic(r.customerCode),
          normalizeArabic(r.customerAddress),
          normalizeArabic(r.customerPhone),
          normalizeArabic(getEffectiveRouteDay(r)),
          normalizeArabic(r.delegateName),
          normalizeArabic(r.delegateCode),
          normalizeArabic(r.customerType)
        ].join(' ');

        const matchesAll = searchTerms.every(term => searchableText.includes(term));
        if (!matchesAll) return false;
      }

      return true;
    });
  }, [enrichedRoutes, currentUser, routeFilterDelegate, delegateAccounts, routeFilterDay, currentDay, searchQuery, isDataEntry]);

  const customerTypeCounts = useMemo(() => {
    let mifrad = 0;
    let jumla = 0;
    routesBeforeTypeFilter.forEach(r => {
      if (r.customerType === 'جملة') {
        jumla++;
      } else {
        mifrad++;
      }
    });
    return {
      all: routesBeforeTypeFilter.length,
      mifrad,
      jumla
    };
  }, [routesBeforeTypeFilter]);

  const filteredRoutes = useMemo(() => {
    return routesBeforeTypeFilter.filter(r => {
      if (!routeFilterType) return true;
      if (routeFilterType === 'جملة') return r.customerType === 'جملة';
      if (routeFilterType === 'مفرد') return r.customerType !== 'جملة';
      return true;
    }).sort((a, b) => {
      const aVisited = isVisited(a);
      const bVisited = isVisited(b);
      const aSummary = getCustomerSalesSummary(a);
      const bSummary = getCustomerSalesSummary(b);
      const aWeight = aSummary?.totalWeightToday || 0;
      const bWeight = bSummary?.totalWeightToday || 0;

      const aUnvisitedZero = !aVisited && aWeight === 0;
      const bUnvisitedZero = !bVisited && bWeight === 0;

      // 1. First in table: unvisited shops with zero weight
      if (aUnvisitedZero && !bUnvisitedZero) return -1;
      if (!aUnvisitedZero && bUnvisitedZero) return 1;

      // 2. Sort shops by sales weight ascending (lowest weight first, more weight at bottom / من الأسفل إلى الأعلى)
      if (aWeight !== bWeight) {
        return aWeight - bWeight;
      }

      // 3. Secondary: unvisited before visited among weighted shops
      if (aVisited !== bVisited) {
        return aVisited ? 1 : -1;
      }

      // 4. Tertiary: Position
      const aPos = a.position || 0;
      const bPos = b.position || 0;
      if (aPos !== bPos) return bPos - aPos;

      return 0;
    });
  }, [routesBeforeTypeFilter, routeFilterType, getCustomerSalesSummary, isVisited]);

  const finalRoutes = filteredRoutes;

  // Summary report above Debts table: route shops, invoices today, unvisited shops with recorded reason, and remaining shops
  const delegateDailyRouteReasonSummary = useMemo(() => {
    const todayStr = baghdadStatus.todayBaghdad || new Date().toISOString().split('T')[0];
    const normTodayDay = normalizeArabic(routeDayInfo.todayDayName);

    const rows = allAvailableDelegates.map((del) => {
      const delNameNorm = normalizeArabic(del.value);

      const seenRouteKeys = new Set<string>();
      const delTodayRoutes: RouteItem[] = [];

      enrichedRoutes.forEach((r) => {
        const rDelName = normalizeArabic(r.delegateName);
        const rDelCode = normalizeArabic(r.delegateCode);
        const matchDel =
          (rDelName && (rDelName === delNameNorm || rDelName.includes(delNameNorm) || delNameNorm.includes(rDelName))) ||
          (rDelCode && rDelCode === delNameNorm);
        if (!matchDel) return;

        const effDay = normalizeArabic(getEffectiveRouteDay(r));
        if (!effDay || (normTodayDay && !effDay.includes(normTodayDay) && !normTodayDay.includes(effDay))) {
          return;
        }

        const cCode = String(r.customerCode ?? '').trim();
        const cNameNorm = normalizeArabic(r.customerName);
        const dedupeKey = cCode ? `code::${cCode}` : `name::${cNameNorm}`;
        if (seenRouteKeys.has(dedupeKey)) return;
        seenRouteKeys.add(dedupeKey);

        delTodayRoutes.push(r);
      });

      const routeCount = delTodayRoutes.length;

      let unvisitedWithReasonCount = 0;
      let remainingAfterAll = 0;
      delTodayRoutes.forEach((r) => {
        if (isVisited(r)) return;
        if (isRouteUnsuccessfulToday(r)) {
          unvisitedWithReasonCount++;
        } else {
          remainingAfterAll++;
        }
      });

      const invoiceKeys = new Set<string>();
      allSalesEntries.forEach((e) => {
        if (e.status === 'cancelled' || e.dateString !== todayStr) return;
        const eDelName = normalizeArabic(e.delegateName);
        const eDelCode = normalizeArabic((e as any).delegateCode || '');
        const matchDel =
          (eDelName && (eDelName === delNameNorm || eDelName.includes(delNameNorm) || delNameNorm.includes(eDelName))) ||
          (eDelCode && eDelCode === delNameNorm);
        if (!matchDel) return;

        const cCode = String(e.customerCode ?? '').trim().toLowerCase();
        const cNameNorm = normalizeArabic(e.customerName);
        const invKey = e.invoiceId || `${e.dateString}_${eDelName}_${cCode || cNameNorm}`;
        invoiceKeys.add(invKey);
      });

      const invoicesToday = invoiceKeys.size;

      return {
        name: del.value,
        label: del.label || del.value,
        routeCount,
        invoicesToday,
        unvisitedWithReasonCount,
        remainingAfterAll,
      };
    }).filter((row) => row.routeCount > 0 || row.invoicesToday > 0 || row.unvisitedWithReasonCount > 0);

    if (isAdminOrDataEntryViewer) {
      return rows;
    }

    const myNameNorm = normalizeArabic(currentUser?.delegateName || currentUser?.name || '');
    const myCodeNorm = normalizeArabic(effectiveDelegateCode || currentUser?.delegateCode || '');
    return rows.filter((row) => {
      const rNorm = normalizeArabic(row.name);
      return Boolean(
        (myNameNorm && (rNorm === myNameNorm || rNorm.includes(myNameNorm) || myNameNorm.includes(rNorm))) ||
        (myCodeNorm && rNorm === myCodeNorm)
      );
    });
  }, [
    allAvailableDelegates,
    enrichedRoutes,
    allSalesEntries,
    baghdadStatus.todayBaghdad,
    routeDayInfo.todayDayName,
    isVisited,
    unsuccessfulVisitsTodayKeys,
    isAdminOrDataEntryViewer,
    currentUser?.delegateName,
    currentUser?.name,
    currentUser?.delegateCode,
    effectiveDelegateCode,
  ]);

  const delegateDailyRouteReasonTotals = useMemo(() => {
    return delegateDailyRouteReasonSummary.reduce(
      (acc, row) => {
        acc.routeCount += row.routeCount;
        acc.invoicesToday += row.invoicesToday;
        acc.unvisitedWithReasonCount += row.unvisitedWithReasonCount;
        acc.remainingAfterAll += row.remainingAfterAll;
        return acc;
      },
      { routeCount: 0, invoicesToday: 0, unvisitedWithReasonCount: 0, remainingAfterAll: 0 }
    );
  }, [delegateDailyRouteReasonSummary]);

  // Group routes by path/day in a single pass without re-sorting inline in JSX
  const groupedRoutesByDay = useMemo(() => {
    const listToDisplay = searchQuery.trim() ? finalRoutes : finalRoutes.slice(0, displayLimit);
    const groups: Record<string, RouteItem[]> = {};
    for (const r of listToDisplay) {
      const day = getEffectiveRouteDay(r) || 'غير مصنف';
      if (!groups[day]) groups[day] = [];
      groups[day].push(r);
    }
    return Object.entries(groups).sort((a, b) => a[0].localeCompare(b[0], 'ar'));
  }, [finalRoutes, searchQuery, displayLimit]);

  // Optionally keep a check, but inform instead of block, or just rely on the effective code
  if (!currentUser?.isAdmin && !isDataEntry && !effectiveDelegateCode) {
      return (
          <div className="text-center py-10">
            <AlertCircle className="w-12 h-12 mx-auto text-amber-500 mb-2" />
            <p className="text-slate-600 dark:text-slate-400 font-bold">لا يتوفر كود مندوب لهذا المستخدم.</p>
          </div>
      );
  }

  const handleRowClick = (r: RouteItem) => {
    setSelectedRowId(r.id);
  };

  const moveToTop = async (r: RouteItem) => {
    try {
      await updateDoc(doc(db, 'routes', r.id), { position: Date.now() });
      addToast({ message: 'تم تصعيد المحل للأعلى بنجاح', type: 'success', delegateName: currentUser?.name || '', title: 'تصعيد', percentage: 0 });
    } catch (e) {
      addToast({ message: 'حدث خطأ أثناء التصعيد', type: 'info', delegateName: currentUser?.name || '', title: 'خطأ', percentage: 0 });
    }
  };

  const noteMatchesDelegate = React.useCallback((note: CustomerInfoNote, filterDel: string): boolean => {
    if (!filterDel) return true;
    const filterNorm = normalizeArabic(filterDel);
    const nDelName = normalizeArabic(note.delegateName);
    const nDelCode = String(note.delegateCode || '').trim().toLowerCase();

    const matchedAcc = delegateAccounts.find(
      a =>
        (a.delegateName && normalizeArabic(a.delegateName) === filterNorm) ||
        (a.username && normalizeArabic(a.username) === filterNorm) ||
        (a.delegateCode && normalizeArabic(a.delegateCode) === filterNorm)
    );
    const matchCode = matchedAcc?.delegateCode ? String(matchedAcc.delegateCode).trim().toLowerCase() : '';
    const matchName = matchedAcc?.delegateName ? normalizeArabic(matchedAcc.delegateName) : '';

    return Boolean(
      (nDelName && (nDelName === filterNorm || (matchName && nDelName === matchName))) ||
      (nDelCode && ((matchCode && nDelCode === matchCode) || nDelCode === filterNorm))
    );
  }, [delegateAccounts]);

  // Delegate filter buttons list & counts for Customer Notes
  const notesDelegateOptions = useMemo(() => {
    const namesMap = new Map<string, { name: string; count: number }>();

    allAvailableDelegates.forEach((d) => {
      const clean = (d.value || '').trim();
      const norm = normalizeArabic(clean);
      if (clean && norm && !isHiddenDelegateForFilter(clean) && norm !== normalizeArabic('الأدمن')) {
        if (!namesMap.has(norm)) {
          namesMap.set(norm, { name: clean, count: 0 });
        }
      }
    });

    customerNotes.forEach((note) => {
      const clean = (note.delegateName || '').trim();
      const norm = normalizeArabic(clean);
      if (!clean || !norm || isHiddenDelegateForFilter(clean)) return;
      if (!namesMap.has(norm)) {
        namesMap.set(norm, { name: clean, count: 0 });
      }
    });

    const list = Array.from(namesMap.values()).map((item) => ({
      name: item.name,
      count: customerNotes.filter((n) => noteMatchesDelegate(n, item.name)).length,
    }));

    return list.sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'ar'));
  }, [allAvailableDelegates, customerNotes, noteMatchesDelegate]);

  // User role filtering for customer notes (delegates see their own notes, admins see all)
  const visibleCustomerNotes = useMemo(() => {
    const isPrivileged = Boolean(currentUser?.isAdmin || isDataEntry);
    const currentDelName = normalizeArabic(currentUser?.name || currentUser?.delegateName || '');
    const currentDelCode = String(currentUser?.delegateCode || effectiveDelegateCode || '').trim().toLowerCase();

    let list = customerNotes;
    if (!isPrivileged) {
      list = list.filter(note => {
        const nDelName = normalizeArabic(note.delegateName);
        const nDelCode = String(note.delegateCode || '').trim().toLowerCase();
        return (currentDelName && (nDelName === currentDelName || nDelName.includes(currentDelName))) ||
               (currentDelCode && nDelCode === currentDelCode);
      });
    } else if (notesDelegateFilter) {
      list = list.filter(note => noteMatchesDelegate(note, notesDelegateFilter));
    }

    // Filter by action status
    if (notesActionFilter === 'pending') {
      list = list.filter(note => !note.adminActionTaken);
    } else if (notesActionFilter === 'action_taken') {
      list = list.filter(note => Boolean(note.adminActionTaken));
    }

    const q = normalizeArabic(notesSearchQuery);
    if (q) {
      list = list.filter(note => {
        const searchStr = [
          normalizeArabic(note.customerName),
          normalizeArabic(note.customerCode),
          normalizeArabic(note.customerAddress),
          normalizeArabic(note.delegateName),
          normalizeArabic(note.selectedOption),
          normalizeArabic(note.notes),
          normalizeArabic(note.adminActionDetails),
          normalizeArabic(note.adminActionBy)
        ].join(' ');
        return searchStr.includes(q);
      });
    }

    return [...list].sort((a, b) => {
      const aDone = a.adminActionTaken ? 1 : 0;
      const bDone = b.adminActionTaken ? 1 : 0;
      if (aDone !== bDone) return aDone - bDone;
      const aTs = Number(a.timestamp) || (a.createdAt ? new Date(a.createdAt).getTime() : 0) || 0;
      const bTs = Number(b.timestamp) || (b.createdAt ? new Date(b.createdAt).getTime() : 0) || 0;
      return bTs - aTs;
    });
  }, [customerNotes, currentUser, isDataEntry, effectiveDelegateCode, notesActionFilter, notesSearchQuery, notesDelegateFilter, noteMatchesDelegate]);

  // Reset notes table pagination back to first 10 whenever filters or search change
  useEffect(() => {
    setNotesVisibleLimit(10);
  }, [notesActionFilter, notesSearchQuery, notesDelegateFilter]);

  const isPrivilegedShopLocsViewer = Boolean(
    (currentUser?.isAdmin ||
      currentUser?.role === 'admin' ||
      currentUser?.name === 'الأدمن' ||
      isDataEntry) &&
      currentUser?.role !== 'delegate'
  );

  const shopLocationsDelegateOptions = useMemo(() => {
    const map = new Map<string, { name: string; count: number }>();
    mergedSavedShopLocations.forEach((rec) => {
      const rawName = (rec.delegateName || rec.savedBy || '').trim();
      if (!rawName) return;
      const key = normalizeArabic(rawName);
      if (!key) return;
      const existing = map.get(key);
      if (existing) {
        existing.count += 1;
      } else {
        map.set(key, { name: rawName, count: 1 });
      }
    });
    return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name, 'ar'));
  }, [mergedSavedShopLocations]);

  const duplicateCoordPeersMap = useMemo(() => {
    const bucketMap = new Map<string, Array<{ rec: ShopLocationRecord; identityKey: string }>>();
    mergedSavedShopLocations.forEach((rec) => {
      const lat = parseCoordinate(rec.latitude);
      const lng = parseCoordinate(rec.longitude);
      if (lat === null || lng === null) return;
      const bucket = `${lat.toFixed(5)}_${lng.toFixed(5)}`;
      const identityKey = isRealCustomerCode(rec.customerCode)
        ? `code:${normalizeLocationCode(rec.customerCode)}`
        : `name:${normalizeArabic(rec.customerName)}::del:${normalizeArabic(rec.delegateName || rec.savedBy)}`;
      const arr = bucketMap.get(bucket) || [];
      arr.push({ rec, identityKey });
      bucketMap.set(bucket, arr);
    });

    const peersByRecId = new Map<string, ShopLocationRecord[]>();
    bucketMap.forEach((entries) => {
      const uniqueIds = new Set(entries.map((e) => e.identityKey));
      if (uniqueIds.size <= 1) return;
      entries.forEach((entry) => {
        const peersMap = new Map<string, ShopLocationRecord>();
        entries.forEach((other) => {
          if (other.identityKey !== entry.identityKey && !peersMap.has(other.identityKey)) {
            peersMap.set(other.identityKey, other.rec);
          }
        });
        if (peersMap.size > 0) {
          peersByRecId.set(entry.rec.id, Array.from(peersMap.values()));
        }
      });
    });
    return peersByRecId;
  }, [mergedSavedShopLocations]);

  const duplicateLocationsCount = duplicateCoordPeersMap.size;

  // Lookup duplicate coordinate peers by route/customer code/docId for the unified table
  const duplicatePeersLookup = useMemo(() => {
    const byDocId = new Map<string, ShopLocationRecord[]>();
    const byCode = new Map<string, ShopLocationRecord[]>();
    const byRouteId = new Map<string, ShopLocationRecord[]>();
    mergedSavedShopLocations.forEach((rec) => {
      const peers = duplicateCoordPeersMap.get(rec.id);
      if (!peers || peers.length === 0) return;
      if (rec.id) byDocId.set(rec.id, peers);
      if (isRealCustomerCode(rec.customerCode)) {
        const c = normalizeLocationCode(rec.customerCode);
        if (c && !byCode.has(c)) byCode.set(c, peers);
      }
      const rId = String(rec.routeId || '').trim();
      if (rId && !byRouteId.has(rId)) byRouteId.set(rId, peers);
    });
    return { byDocId, byCode, byRouteId };
  }, [mergedSavedShopLocations, duplicateCoordPeersMap]);

  const getDuplicatePeersForRoute = React.useCallback(
    (r: RouteItem, savedLoc?: ShopLocationRecord): ShopLocationRecord[] => {
      if (savedLoc?.id && duplicatePeersLookup.byDocId.has(savedLoc.id)) {
        return duplicatePeersLookup.byDocId.get(savedLoc.id) || [];
      }
      if (isRealCustomerCode(r.customerCode)) {
        const c = normalizeLocationCode(r.customerCode);
        if (c && duplicatePeersLookup.byCode.has(c)) {
          return duplicatePeersLookup.byCode.get(c) || [];
        }
      }
      if (r.id && duplicatePeersLookup.byRouteId.has(r.id)) {
        return duplicatePeersLookup.byRouteId.get(r.id) || [];
      }
      return [];
    },
    [duplicatePeersLookup]
  );

  // Unified list for Admin & Data Entry: merges `finalRoutes` with any standalone saved locations not linked to an active route
  const unifiedBaseRoutes = useMemo<UnifiedRouteItem[]>(() => {
    if (!isAdminOrDataEntryViewer) return finalRoutes;

    const existingRouteIds = new Set<string>();
    const existingCodes = new Set<string>();
    enrichedRoutes.forEach((r) => {
      if (r.id) existingRouteIds.add(String(r.id).trim());
      if (isRealCustomerCode(r.customerCode)) {
        const c = normalizeLocationCode(r.customerCode);
        if (c) existingCodes.add(c);
      }
    });

    const rawQuery = searchQuery.trim();
    const searchTerms = normalizeArabic(rawQuery).split(' ').filter(Boolean);

    const standaloneRows: UnifiedRouteItem[] = [];
    mergedSavedShopLocations.forEach((rec) => {
      const rId = String(rec.routeId || '').trim();
      const cCode = isRealCustomerCode(rec.customerCode) ? normalizeLocationCode(rec.customerCode) : '';
      if ((rId && existingRouteIds.has(rId)) || (cCode && existingCodes.has(cCode))) {
        return;
      }

      const synthetic: UnifiedRouteItem = {
        id: rec.routeId || rec.id,
        customerCode: rec.customerCode || '',
        customerName: rec.customerName || 'محل غير مسمى',
        customerAddress: rec.customerAddress || '',
        customerType: rec.customerType === 'جملة' ? 'جملة' : 'مفرد',
        path: rec.path || 'غير مصنف',
        delegateName: rec.delegateName || rec.savedBy || '',
        delegateCode: rec.delegateCode || rec.savedByCode || '',
        latitude: rec.latitude,
        longitude: rec.longitude,
        shopLocation: rec.shopLocation || formatShopLocationString(rec.latitude, rec.longitude),
        repLocationSaved: true,
        _standaloneSavedLoc: rec,
      };

      // Apply active Admin filters cleanly
      if (routeFilterType === 'جملة' && synthetic.customerType !== 'جملة') return;
      if (routeFilterType === 'مفرد' && synthetic.customerType === 'جملة') return;
      if (routeFilterDay && !normalizeArabic(synthetic.path).includes(normalizeArabic(routeFilterDay))) return;
      if (routeFilterDelegate) {
        const filterNorm = normalizeArabic(routeFilterDelegate);
        const delNorm = normalizeArabic(synthetic.delegateName);
        const codeNorm = normalizeArabic(synthetic.delegateCode);
        if (
          !delNorm.includes(filterNorm) &&
          !filterNorm.includes(delNorm) &&
          codeNorm !== filterNorm
        ) {
          return;
        }
      }
      if (searchTerms.length > 0) {
        const hay = [
          normalizeArabic(synthetic.customerName),
          normalizeArabic(synthetic.customerCode),
          normalizeArabic(synthetic.customerAddress),
          normalizeArabic(synthetic.path),
          normalizeArabic(synthetic.delegateName),
          normalizeArabic(synthetic.customerType),
        ].join(' ');
        if (!searchTerms.every((t) => hay.includes(t))) return;
      }

      standaloneRows.push(synthetic);
    });

    return standaloneRows.length > 0 ? [...finalRoutes, ...standaloneRows] : finalRoutes;
  }, [
    isAdminOrDataEntryViewer,
    finalRoutes,
    enrichedRoutes,
    mergedSavedShopLocations,
    searchQuery,
    routeFilterType,
    routeFilterDay,
    routeFilterDelegate,
  ]);

  const unifiedStats = useMemo(() => {
    let mapped = 0;
    let duplicates = 0;
    unifiedBaseRoutes.forEach((r) => {
      const savedLoc = r._standaloneSavedLoc || getSavedLocationForRoute(r);
      const lat = parseCoordinate(r.latitude) ?? parseCoordinate(savedLoc?.latitude);
      const lng = parseCoordinate(r.longitude) ?? parseCoordinate(savedLoc?.longitude);
      if (lat !== null && lng !== null) mapped += 1;
      if (getDuplicatePeersForRoute(r, savedLoc).length > 0) duplicates += 1;
    });
    return {
      total: unifiedBaseRoutes.length,
      mapped,
      unmapped: Math.max(0, unifiedBaseRoutes.length - mapped),
      duplicates,
    };
  }, [unifiedBaseRoutes, getDuplicatePeersForRoute]);

  const unifiedFilteredRoutes = useMemo(() => {
    return unifiedBaseRoutes.filter((r) => {
      const savedLoc = r._standaloneSavedLoc || getSavedLocationForRoute(r);
      const lat = parseCoordinate(r.latitude) ?? parseCoordinate(savedLoc?.latitude);
      const lng = parseCoordinate(r.longitude) ?? parseCoordinate(savedLoc?.longitude);
      const hasLoc = lat !== null && lng !== null;

      if (excelLocFilter === 'mapped' && !hasLoc) return false;
      if (excelLocFilter === 'unmapped' && hasLoc) return false;
      if (showDuplicateShopLocationsOnly && getDuplicatePeersForRoute(r, savedLoc).length === 0) {
        return false;
      }
      return true;
    });
  }, [unifiedBaseRoutes, excelLocFilter, showDuplicateShopLocationsOnly, getDuplicatePeersForRoute]);

  const groupedUnifiedRoutesByDay = useMemo(() => {
    const listToDisplay = searchQuery.trim()
      ? unifiedFilteredRoutes
      : unifiedFilteredRoutes.slice(0, displayLimit);
    const groups: Record<string, UnifiedRouteItem[]> = {};
    for (const r of listToDisplay) {
      const day = getEffectiveRouteDay(r) || 'غير مصنف';
      if (!groups[day]) groups[day] = [];
      groups[day].push(r);
    }
    const dayOrder = ['السبت', 'الأحد', 'الاثنين', 'الثلاثاء', 'الاربعاء', 'الخميس'];
    return Object.entries(groups).sort((a, b) => {
      const ia = dayOrder.findIndex((d) => normalizeArabic(a[0]).includes(normalizeArabic(d)));
      const ib = dayOrder.findIndex((d) => normalizeArabic(b[0]).includes(normalizeArabic(d)));
      if (ia !== -1 && ib !== -1) return ia - ib;
      if (ia !== -1) return -1;
      if (ib !== -1) return 1;
      return a[0].localeCompare(b[0], 'ar');
    });
  }, [unifiedFilteredRoutes, searchQuery, displayLimit]);

  const visibleShopLocations = useMemo(() => {
    let list = mergedSavedShopLocations;
    if (!isPrivilegedShopLocsViewer) {
      // Build exact identity sets for the logged-in representative (no loose cross-rep substring matches)
      const myNames = new Set<string>();
      const myCodes = new Set<string>();

      const addName = (val?: string) => {
        const n = normalizeArabic(val || '');
        if (n) myNames.add(n);
      };
      const addCode = (val?: string) => {
        const c = String(val || '').trim().toLowerCase();
        if (c) myCodes.add(c);
      };

      addName(currentUser?.name);
      addName(currentUser?.delegateName);
      addCode(currentUser?.delegateCode);
      addCode(effectiveDelegateCode);
      addCode(currentUser?.username);

      const matchedAcc = delegateAccounts.find(
        (a) =>
          (currentUser?.username && a.username?.toLowerCase() === currentUser.username.toLowerCase()) ||
          (currentUser?.delegateCode && a.delegateCode && a.delegateCode.trim().toLowerCase() === currentUser.delegateCode.trim().toLowerCase()) ||
          (currentUser?.name && a.delegateName && normalizeArabic(a.delegateName) === normalizeArabic(currentUser.name))
      );
      if (matchedAcc) {
        addName(matchedAcc.delegateName);
        addCode(matchedAcc.delegateCode);
        addCode(matchedAcc.username);
      }

      const matchesRepIdentity = (dName?: string, dCode?: string): boolean => {
        const nName = normalizeArabic(dName || '');
        const nCode = String(dCode || '').trim().toLowerCase();
        return (nCode !== '' && myCodes.has(nCode)) || (nName !== '' && myNames.has(nName));
      };

      // Lookup routes by ID and normalized customerCode to verify current shop ownership
      const routeById = new Map<string, RouteItem>();
      const routeByCode = new Map<string, RouteItem>();
      enrichedRoutes.forEach((rt) => {
        if (rt.id) routeById.set(String(rt.id).trim(), rt);
        if (isRealCustomerCode(rt.customerCode)) {
          const c = normalizeLocationCode(rt.customerCode);
          if (c && !routeByCode.has(c)) routeByCode.set(c, rt);
        }
      });

      list = list.filter((rec) => {
        const rId = String(rec.routeId || '').trim();
        const rCustCode = isRealCustomerCode(rec.customerCode) ? normalizeLocationCode(rec.customerCode) : '';
        const matchedRoute = (rId && routeById.get(rId)) || (rCustCode && routeByCode.get(rCustCode)) || undefined;

        if (matchedRoute) {
          return matchesRepIdentity(matchedRoute.delegateName, matchedRoute.delegateCode);
        }

        return (
          matchesRepIdentity(rec.delegateName, rec.delegateCode) ||
          matchesRepIdentity(rec.savedBy, rec.savedByCode)
        );
      });
    } else if (shopLocationsDelegateFilter) {
      const targetNorm = normalizeArabic(shopLocationsDelegateFilter);
      list = list.filter((rec) => {
        const d1 = normalizeArabic(rec.delegateName || '');
        const d2 = normalizeArabic(rec.savedBy || '');
        return d1 === targetNorm || d2 === targetNorm;
      });
    }

    if (isPrivilegedShopLocsViewer && showDuplicateShopLocationsOnly) {
      list = list.filter((rec) => duplicateCoordPeersMap.has(rec.id));
    }

    const q = normalizeArabic(shopLocationsSearchQuery);
    if (q) {
      list = list.filter((rec) => {
        const hay = [
          normalizeArabic(rec.customerName),
          normalizeArabic(rec.customerCode),
          normalizeArabic(rec.customerAddress),
          normalizeArabic(rec.delegateName),
          normalizeArabic(rec.savedBy),
          normalizeArabic(rec.path),
        ].join(' ');
        return hay.includes(q);
      });
    }
    return list;
  }, [
    mergedSavedShopLocations,
    isPrivilegedShopLocsViewer,
    currentUser,
    effectiveDelegateCode,
    delegateAccounts,
    enrichedRoutes,
    shopLocationsDelegateFilter,
    showDuplicateShopLocationsOnly,
    duplicateCoordPeersMap,
    shopLocationsSearchQuery,
  ]);

  // Overall counts for tabs (total, pending, action_taken) based on user's visibility
  const notesCounts = useMemo(() => {
    const isPrivileged = Boolean(currentUser?.isAdmin || isDataEntry);
    const currentDelName = normalizeArabic(currentUser?.name || currentUser?.delegateName || '');
    const currentDelCode = String(currentUser?.delegateCode || effectiveDelegateCode || '').trim().toLowerCase();

    let baseList = customerNotes;
    if (!isPrivileged) {
      baseList = baseList.filter(note => {
        const nDelName = normalizeArabic(note.delegateName);
        const nDelCode = String(note.delegateCode || '').trim().toLowerCase();
        return (currentDelName && (nDelName === currentDelName || nDelName.includes(currentDelName))) ||
               (currentDelCode && nDelCode === currentDelCode);
      });
    } else if (notesDelegateFilter) {
      baseList = baseList.filter(note => noteMatchesDelegate(note, notesDelegateFilter));
    }

    const total = baseList.length;
    const actionTaken = baseList.filter(n => Boolean(n.adminActionTaken)).length;
    const pending = total - actionTaken;
    return { total, actionTaken, pending };
  }, [customerNotes, currentUser, isDataEntry, effectiveDelegateCode, notesDelegateFilter, noteMatchesDelegate]);

  // Customer code -> Notes count map for route table badges (excluding action taken / completed notes)
  const customerNotesCountMap = useMemo(() => {
    const map = new Map<string, number>();
    customerNotes.forEach(note => {
      if (note.adminActionTaken) return;
      const code = String(note.customerCode || '').trim();
      if (code) {
        map.set(code, (map.get(code) || 0) + 1);
      }
    });
    return map;
  }, [customerNotes]);

  const handleExportNotesCSV = () => {
    if (visibleCustomerNotes.length === 0) {
      addToast({ title: 'تنبيه', message: 'لا توجد ملاحظات لتحميلها', type: 'info' });
      return;
    }

    const headers = [
      'التاريخ',
      'المندوب',
      'اسم الزبون',
      'كود الزبون',
      'ملاحظة المندوب',
      'تفاصيل الملاحظة',
      'العنوان',
      'حالة الإجراء',
      'تفاصيل إجراء الإدارة',
      'تم الإجراء بواسطة',
      'تاريخ الإجراء'
    ];

    const rows = visibleCustomerNotes.map(note => [
      formatEnglishDateTime(note.timestamp, '-'),
      note.delegateName || '',
      note.customerName || '',
      note.customerCode || '',
      note.selectedOption || '',
      note.notes || '',
      note.customerAddress || '',
      note.adminActionTaken ? 'تم اتخاذ إجراء' : 'قيد الانتظار',
      note.adminActionDetails || '',
      note.adminActionBy || '',
      note.adminActionAt ? formatEnglishDateTime(note.adminActionAt, '') : ''
    ]);

    const csvContent = [
      headers.join(','),
      ...rows.map(row => row.map(cell => `"${String(cell).replace(/"/g, '""')}"`).join(','))
    ].join('\n');

    const blob = new Blob(['\ufeff' + csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', `ملاحظات_المندوبين_${new Date().toISOString().split('T')[0]}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    addToast({ title: 'نجاح', message: 'تم تحميل ملف الملاحظات بنجاح', type: 'success' });
  };

  const notesFilteredByDownloadStatus = useMemo(() => {
    if (notesDownloadStatus === 'pending') {
      return customerNotes.filter((n) => !n.adminActionTaken);
    }
    if (notesDownloadStatus === 'action_taken') {
      return customerNotes.filter((n) => Boolean(n.adminActionTaken));
    }
    return customerNotes;
  }, [customerNotes, notesDownloadStatus]);

  const notesDownloadDelegateOptions = useMemo(() => {
    return notesDelegateOptions
      .map((del) => ({
        name: del.name,
        count: notesFilteredByDownloadStatus.filter((n) => noteMatchesDelegate(n, del.name)).length,
      }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'ar'));
  }, [notesDelegateOptions, notesFilteredByDownloadStatus, noteMatchesDelegate]);

  const handleDownloadDelegateNotesExcel = async (selectedDelegate: string | 'ALL') => {
    if (!isStrictAdmin || isExportingDelegateNotes) return;

    const filteredNotes =
      selectedDelegate === 'ALL'
        ? notesFilteredByDownloadStatus
        : notesFilteredByDownloadStatus.filter((n) => noteMatchesDelegate(n, selectedDelegate));

    if (filteredNotes.length === 0) {
      addToast({
        title: 'تنبيه',
        message: 'لا توجد ملاحظات مطابقة للتصنيف والمندوب المحددين',
        type: 'info',
      });
      return;
    }

    setIsExportingDelegateNotes(true);
    try {
      const XLSX = await import('xlsx');
      const sortedNotes = [...filteredNotes].sort((a, b) => {
        const aDone = a.adminActionTaken ? 1 : 0;
        const bDone = b.adminActionTaken ? 1 : 0;
        if (aDone !== bDone) return aDone - bDone;
        const aTs = Number(a.timestamp) || (a.createdAt ? new Date(a.createdAt).getTime() : 0) || 0;
        const bTs = Number(b.timestamp) || (b.createdAt ? new Date(b.createdAt).getTime() : 0) || 0;
        return bTs - aTs;
      });

      const rows = sortedNotes.map((note, idx) => ({
        'ت': idx + 1,
        'التاريخ': formatEnglishDateTime(note.createdAt || note.timestamp, note.dateString || '-'),
        'المندوب': note.delegateName || '',
        'اسم الزبون': note.customerName || '',
        'كود الزبون': note.customerCode || '',
        'ملاحظة المندوب': note.selectedOption || '',
        'تفاصيل الملاحظة': note.notes || '',
        'العنوان': note.customerAddress || '',
        'حالة الإجراء': note.adminActionTaken ? 'تم اتخاذ اجراء' : 'بأنتظار اجراء',
        'تفاصيل إجراء الإدارة': note.adminActionDetails || '',
        'تم الإجراء بواسطة': note.adminActionBy || '',
        'تاريخ الإجراء': note.adminActionAt ? formatEnglishDateTime(note.adminActionAt, '') : '',
      }));

      const worksheet = XLSX.utils.json_to_sheet(rows);
      worksheet['!cols'] = [
        { wch: 6 },  // ت
        { wch: 20 }, // التاريخ
        { wch: 18 }, // المندوب
        { wch: 26 }, // اسم الزبون
        { wch: 14 }, // كود الزبون
        { wch: 22 }, // ملاحظة المندوب
        { wch: 36 }, // تفاصيل الملاحظة
        { wch: 28 }, // العنوان
        { wch: 16 }, // حالة الإجراء
        { wch: 32 }, // تفاصيل إجراء الإدارة
        { wch: 16 }, // تم الإجراء بواسطة
        { wch: 20 }, // تاريخ الإجراء
      ];

      const workbook = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(workbook, worksheet, 'الملاحظات');

      const statusSlug =
        notesDownloadStatus === 'pending'
          ? 'بانتظار_اجراء'
          : notesDownloadStatus === 'action_taken'
          ? 'تم_اتخاذ_اجراء'
          : 'الكل';
      const delegateSlug =
        selectedDelegate === 'ALL' ? 'جميع_المندوبين' : selectedDelegate.trim().replace(/\s+/g, '_');
      const todayStr = new Date().toISOString().split('T')[0];

      XLSX.writeFile(workbook, `ملاحظات_${delegateSlug}_${statusSlug}_${todayStr}.xlsx`);
      setNotesDownloadModalStep(null);

      addToast({
        title: 'تم التحميل بنجاح',
        message: `تم تحميل ${sortedNotes.length} ملاحظة (${selectedDelegate === 'ALL' ? 'جميع المندوبين' : selectedDelegate})`,
        type: 'success',
      });
    } catch (err) {
      console.error('Error exporting delegate notes:', err);
      addToast({
        title: 'خطأ',
        message: 'تعذر تحميل ملف الملاحظات، يرجى المحاولة مرة أخرى',
        type: 'info',
      });
    } finally {
      setIsExportingDelegateNotes(false);
    }
  };

  const handleOpenAdminActionModal = (note: CustomerInfoNote) => {
    if (!isStrictAdmin) return;
    setActionModalNote(note);
    setActionDetailsInput(note.adminActionDetails || '');
  };

  const handleSaveAdminAction = async () => {
    if (!isStrictAdmin) return;
    if (!actionModalNote?.id) {
      addToast({ title: 'خطأ', message: 'لم يتم العثور على معرف الملاحظة', type: 'info' });
      return;
    }
    if (!actionDetailsInput.trim()) {
      alert('يرجى كتابة الإجراء المتخذ بخصوص هذا الزبون ليظهر للمندوب في أعلى البطاقة');
      return;
    }

    setIsSubmittingAdminAction(true);
    try {
      const noteRef = doc(db, 'customer_info_notes', actionModalNote.id);
      const actionBy = currentUser?.name || currentUser?.delegateName || 'الادمن';
      const nowIso = new Date().toISOString();

      await updateDoc(noteRef, {
        adminActionTaken: true,
        adminActionDetails: actionDetailsInput.trim(),
        adminActionBy: actionBy,
        adminActionAt: nowIso,
        status: 'action_taken'
      });

      addToast({
        title: 'تم اعتماد الإجراء',
        message: `تم اتخاذ الإجراء وحفظه بنجاح لزبون: ${actionModalNote.customerName}`,
        type: 'success'
      });

      setActionModalNote(null);
      setActionDetailsInput('');
    } catch (err) {
      console.error('Error saving admin action:', err);
      alert('حدث خطأ أثناء حفظ الإجراء، يرجى المحاولة مرة أخرى.');
    } finally {
      setIsSubmittingAdminAction(false);
    }
  };

  const handleRevertAdminAction = async (note: CustomerInfoNote) => {
    if (!isStrictAdmin || !note.id) return;
    if (!confirm(`هل أنت متأكد من إلغاء الإجراء المتخذ وإعادة بطاقة الزبون (${note.customerName}) إلى قيد الانتظار؟`)) {
      return;
    }

    try {
      const noteRef = doc(db, 'customer_info_notes', note.id);
      await updateDoc(noteRef, {
        adminActionTaken: false,
        adminActionDetails: '',
        adminActionBy: '',
        adminActionAt: '',
        status: 'pending'
      });

      addToast({
        title: 'تم التراجع',
        message: `تمت إعادة حالة الزبون (${note.customerName}) إلى قيد الانتظار`,
        type: 'info'
      });
    } catch (err) {
      console.error('Error reverting admin action:', err);
      alert('حدث خطأ أثناء التراجع عن الإجراء.');
    }
  };

  const handleOrderClick = (r: RouteItem) => {
    setSelectedRowId(r.id);
    setEditingSavedLocationRecord(null);
    setActionModalRoute(r);
    setActionModalStep('choice');
    setSelectedOption(availableOptions[0] || CUSTOMER_INFO_OPTIONS[0]);
    setOtherInfoNotesInput('');
  };

  const handleNoteClick = (r: RouteItem) => {
    setSelectedRowId(r.id);
    setEditingSavedLocationRecord(null);
    setActionModalRoute(r);
    setActionModalStep('other_info');
    setSelectedOption(availableOptions[0] || CUSTOMER_INFO_OPTIONS[0]);
    setOtherInfoNotesInput('');
  };

  const handleAddCustomOption = async () => {
    const trimmed = newOptionInput.trim();
    if (!trimmed) return;

    if (availableOptions.includes(trimmed)) {
      alert('هذا الخيار موجود بالفعل في القائمة');
      return;
    }

    const updated = [...availableOptions, trimmed];
    try {
      await setDoc(doc(db, 'settings', 'customer_info_options'), { options: updated }, { merge: true });
      setSelectedOption(trimmed);
      setNewOptionInput('');
      if (addToast) {
        addToast({
          title: 'تمت الإضافة',
          message: `تم إضافة الخيار الجديد "${trimmed}" إلى القائمة`,
          type: 'success'
        });
      }
    } catch (err) {
      console.error('Error adding custom option:', err);
      alert('حدث خطأ أثناء إضافة الخيار.');
    }
  };

  const handleDeleteCustomOption = async (optionToDelete: string) => {
    if (availableOptions.length <= 1) {
      alert('يجب أن تحتوي القائمة على خيار واحد على الأقل');
      return;
    }

    if (!confirm(`هل أنت تأكد من حذف الخيار "${optionToDelete}" من القائمة؟`)) return;

    const updated = availableOptions.filter(opt => opt !== optionToDelete);
    try {
      await setDoc(doc(db, 'settings', 'customer_info_options'), { options: updated }, { merge: true });
      if (selectedOption === optionToDelete) {
        setSelectedOption(updated[0] || '');
      }
      if (addToast) {
        addToast({
          title: 'تم الحذف',
          message: `تم حذف الخيار "${optionToDelete}" من القائمة`,
          type: 'success'
        });
      }
    } catch (err) {
      console.error('Error deleting custom option:', err);
      alert('حدث خطأ أثناء حذف الخيار.');
    }
  };

  const handleProceedToNewOrder = (r: RouteItem) => {
    const isPrivilegedUser = Boolean(currentUser?.isAdmin || isDataEntry);
    if (!isStrictAdmin) {
      const debtStatus = getCustomerDebtBlockStatus(r.customerCode, r.customerName);
      if (debtStatus.isInvoiceBlocked) {
        addToast?.({
          title: 'ممنوع إنشاء فاتورة لوجود دين',
          message: `لا يمكن إنشاء فاتورة لمحل (${r.customerName}) لأن كوده مذكور في جدول الديون (${formatDebtAmount(debtStatus.totalDebtAmount)} د.ع — ${debtStatus.hasDueDebt ? 'مستحق' : 'غير مستحق'})، ويُمنع إنشاء الفاتورة بغض النظر عن حالة الاستحقاق.`,
          type: 'reminder',
        });
        return;
      }
    }
    const isLocationExempt = isRouteLocationExempt(r);
    if (!isPrivilegedUser && !isLocationExempt && isFieldRep && !isCompleted && (repGpsStatus !== 'active' || !repLiveCoords)) {
      addToast?.({
        title: 'مطلوب تفعيل الموقع (GPS)',
        message: 'يجب تفعيل صلاحية الموقع (GPS) أولاً عند طلب فاتورة للزبون.',
        type: 'reminder',
      });
      requestGeolocationFromUserGesture({ openHelpOnError: true });
      return;
    }

    setActionModalRoute(null);
    setActionModalStep(null);
    
    const todayStr = new Date().toISOString().split('T')[0];
    const customerEntries = allSalesEntries.filter(e => e.customerCode === r.customerCode);
    const lastInvoiceToday = customerEntries
        .filter(e => e.dateString === todayStr)
        .sort((a,b) => b.timestamp - a.timestamp)[0];

    setPrefilledEntryData({
      customerCode: r.customerCode,
      customerName: r.customerName,
      customerAddress: r.customerAddress,
      customerType: r.customerType,
      lastInvoiceToday: lastInvoiceToday
    });
    setShowQuickAdd(true);
    setActiveTab('products');
  };

  const canCreateInvoiceOnMap = (r: RouteItem): boolean => {
    const debtStatus = getCustomerDebtBlockStatus(r.customerCode, r.customerName);
    if (!isStrictAdmin && debtStatus.isInvoiceBlocked) return false;

    const isPrivilegedUser = Boolean(currentUser?.isAdmin || isDataEntry);
    if (isPrivilegedUser) return true;

    // Check configured geofence radius if shop has coordinates
    const { latitude: shopLat, longitude: shopLng } = resolveRouteCoordinatesWithCache(r, cachedShopCoordsMap);
    const savedLoc = getSavedLocationForRoute(r);
    const effLat = shopLat ?? (savedLoc ? savedLoc.latitude : null);
    const effLng = shopLng ?? (savedLoc ? savedLoc.longitude : null);

    if (!isRouteLocationExempt(r) && effLat !== null && effLng !== null && repLiveCoords) {
      const dist = calculateHaversineDistanceMeters(repLiveCoords.latitude, repLiveCoords.longitude, effLat, effLng);
      if (dist > geofenceRadiusMeters) return false;
    }

    const delName = r.delegateName || currentUser?.name || currentUser?.delegateName || '';
    const normDel = normalizeArabic(delName);
    const customTimerInfo = delegateCustomTimes[delName] || delegateCustomTimes[normDel];

    let isSalesClosedByTime = Boolean(baghdadStatus?.isPastClosing);
    let isSalesCompleted = Boolean(
      completedDelegates[delName] ||
      completedDelegates[normDel] ||
      isDelegateCompletedToday(r.delegateName, r.delegateCode)
    );

    if (customTimerInfo && customTimerInfo.active) {
      if (customTimerInfo.expireAtTimestamp) {
        if (Date.now() < customTimerInfo.expireAtTimestamp) {
          isSalesClosedByTime = false;
          isSalesCompleted = false;
        } else {
          isSalesClosedByTime = true;
        }
      } else if (customTimerInfo.customTime) {
        const now = new Date();
        const timeFormatter = new Intl.DateTimeFormat('en-US', {
          timeZone: 'Asia/Baghdad',
          hour12: false,
          hour: 'numeric',
          minute: 'numeric',
          second: 'numeric',
        });
        const parts = timeFormatter.formatToParts(now);
        const hour = parseInt(parts.find((p) => p.type === 'hour')?.value || '0', 10);
        const minute = parseInt(parts.find((p) => p.type === 'minute')?.value || '0', 10);
        const second = parseInt(parts.find((p) => p.type === 'second')?.value || '0', 10);
        const currentSeconds = hour * 3600 + minute * 60 + second;

        const [hStr, mStr] = customTimerInfo.customTime.split(':');
        const targetHours = parseInt(hStr || '21', 10);
        const targetMinutes = parseInt(mStr || '00', 10);
        const targetSeconds = targetHours * 3600 + targetMinutes * 60;

        if (currentSeconds < targetSeconds) {
          isSalesClosedByTime = false;
          isSalesCompleted = false;
        } else {
          isSalesClosedByTime = true;
        }
      }
    }

    return !isSalesClosedByTime && !isSalesCompleted;
  };

  const handleDirectCreateInvoiceFromMap = (r: RouteItem) => {
    const mapDebtStatus = getCustomerDebtBlockStatus(r.customerCode, r.customerName);
    if (!isStrictAdmin && mapDebtStatus.isInvoiceBlocked) {
      addToast?.({
        title: 'ممنوع إنشاء فاتورة لوجود دين',
        message: `لا يمكن إنشاء فاتورة لمحل (${r.customerName}) لأن كوده مذكور في جدول الديون (${formatDebtAmount(mapDebtStatus.totalDebtAmount)} د.ع — ${mapDebtStatus.hasDueDebt ? 'مستحق' : 'غير مستحق'})، ويُمنع إنشاء الفاتورة بغض النظر عن حالة الاستحقاق.`,
        type: 'reminder',
      });
      return;
    }

    const isPrivilegedUser = Boolean(currentUser?.isAdmin || isDataEntry);
    if (isPrivilegedUser) {
      handleProceedToNewOrder(r);
      return;
    }

    const delName = r.delegateName || currentUser?.name || currentUser?.delegateName || '';
    const normDel = normalizeArabic(delName);
    const customTimerInfo = delegateCustomTimes[delName] || delegateCustomTimes[normDel];

    let isSalesClosedByTime = Boolean(baghdadStatus?.isPastClosing);
    let isSalesCompleted = Boolean(
      completedDelegates[delName] ||
      completedDelegates[normDel] ||
      isDelegateCompletedToday(r.delegateName, r.delegateCode)
    );

    if (customTimerInfo && customTimerInfo.active) {
      if (customTimerInfo.expireAtTimestamp) {
        if (Date.now() < customTimerInfo.expireAtTimestamp) {
          isSalesClosedByTime = false;
          isSalesCompleted = false;
        } else {
          isSalesClosedByTime = true;
        }
      } else if (customTimerInfo.customTime) {
        const now = new Date();
        const timeFormatter = new Intl.DateTimeFormat('en-US', {
          timeZone: 'Asia/Baghdad',
          hour12: false,
          hour: 'numeric',
          minute: 'numeric',
          second: 'numeric',
        });
        const parts = timeFormatter.formatToParts(now);
        const hour = parseInt(parts.find((p) => p.type === 'hour')?.value || '0', 10);
        const minute = parseInt(parts.find((p) => p.type === 'minute')?.value || '0', 10);
        const second = parseInt(parts.find((p) => p.type === 'second')?.value || '0', 10);
        const currentSeconds = hour * 3600 + minute * 60 + second;

        const [hStr, mStr] = customTimerInfo.customTime.split(':');
        const targetHours = parseInt(hStr || '21', 10);
        const targetMinutes = parseInt(mStr || '00', 10);
        const targetSeconds = targetHours * 3600 + targetMinutes * 60;

        if (currentSeconds < targetSeconds) {
          isSalesClosedByTime = false;
          isSalesCompleted = false;
        } else {
          isSalesClosedByTime = true;
        }
      }
    }

    if (!isStrictAdmin && mapDebtStatus.isInvoiceBlocked) {
      addToast?.({
        title: 'ممنوع إنشاء فاتورة لوجود دين',
        message: `لا يمكن إنشاء فاتورة لمحل (${r.customerName}) لأن كوده مذكور في جدول الديون (${formatDebtAmount(mapDebtStatus.totalDebtAmount)} د.ع — ${mapDebtStatus.hasDueDebt ? 'مستحق' : 'غير مستحق'})، ويُمنع إنشاء الفاتورة بغض النظر عن حالة الاستحقاق.`,
        type: 'reminder',
      });
      return;
    }

    if (isSalesCompleted) {
      addToast?.({
        title: 'تم إكمال المبيعات',
        message: 'تم إكمال مبيعات اليوم لهذا المندوب.',
        type: 'reminder',
      });
      return;
    }

    if (isSalesClosedByTime) {
      addToast?.({
        title: 'انتهى وقت المبيعات',
        message: 'انتهى وقت المبيعات المتاحة لهذا اليوم.',
        type: 'reminder',
      });
      return;
    }

    const isLocationExempt = isRouteLocationExempt(r);

    if (!isLocationExempt) {
      if (isFieldRep && !isCompleted && (repGpsStatus !== 'active' || !repLiveCoords)) {
        addToast?.({
          title: 'مطلوب تفعيل الموقع (GPS)',
          message: 'يجب تفعيل صلاحية الموقع (GPS) أولاً عند طلب فاتورة للزبون.',
          type: 'reminder',
        });
        requestGeolocationFromUserGesture({ openHelpOnError: true });
        return;
      }

      const { latitude: shopLat, longitude: shopLng } = resolveRouteCoordinatesWithCache(
        r,
        cachedShopCoordsMap
      );
      const savedLoc = getSavedLocationForRoute(r);
      const effectiveLat = shopLat ?? (savedLoc ? savedLoc.latitude : null);
      const effectiveLng = shopLng ?? (savedLoc ? savedLoc.longitude : null);

      if (effectiveLat !== null && effectiveLng !== null) {
        if (!repLiveCoords) {
          if (repGpsStatus !== 'denied' && repGpsStatus !== 'gps_off' && repGpsStatus !== 'insecure') {
            addToast?.({
              title: 'تحديد الموقع (GPS)',
              message: 'جاري تحديد موقعك الحالي (GPS) للتحقق من القرب من المحل...',
              type: 'reminder',
            });
          }
          requestGeolocationFromUserGesture({ openHelpOnError: true });
          return;
        }

        const distanceMeters = Math.round(
          calculateHaversineDistanceMeters(
            repLiveCoords.latitude,
            repLiveCoords.longitude,
            effectiveLat,
            effectiveLng
          )
        );
        if (distanceMeters > geofenceRadiusMeters) {
          addToast?.({
            title: 'تأكيد موقع الزيارة',
            message: `يرجى التواجد عند موقع المحل (${r.customerName}) لتسجيل الفاتورة.`,
            type: 'reminder',
          });
          return;
        }
      }
    }

    handleProceedToNewOrder(r);
  };

  const handleOpenVisitModalFromMap = (r: RouteItem) => {
    const isPrivilegedUser = Boolean(currentUser?.isAdmin || isDataEntry);
    const isLocationExempt = isRouteLocationExempt(r);
    if (!isPrivilegedUser && !isLocationExempt) {
      const { latitude: shopLat, longitude: shopLng } = resolveRouteCoordinatesWithCache(
        r,
        cachedShopCoordsMap
      );
      const savedLoc = getSavedLocationForRoute(r);
      const effectiveLat = shopLat ?? (savedLoc ? savedLoc.latitude : null);
      const effectiveLng = shopLng ?? (savedLoc ? savedLoc.longitude : null);

      if (effectiveLat !== null && effectiveLng !== null) {
        if (!repLiveCoords) {
          addToast?.({
            title: 'تأكيد موقع الزيارة',
            message: `يرجى تفعيل الموقع (GPS) والتواجد عند المحل (${r.customerName}) لتسجيل الزيارة.`,
            type: 'reminder',
          });
          requestGeolocationFromUserGesture({ openHelpOnError: true });
          return;
        }
        const distanceMeters = calculateHaversineDistanceMeters(
          repLiveCoords.latitude,
          repLiveCoords.longitude,
          effectiveLat,
          effectiveLng
        );
        if (distanceMeters > geofenceRadiusMeters) {
          addToast?.({
            title: 'تأكيد موقع الزيارة',
            message: `يرجى التواجد عند موقع المحل (${r.customerName}) لتسجيل الزيارة.`,
            type: 'reminder',
          });
          return;
        }
      }
    }

    setCustomerVisitModalRoute(r);
  };

  const handleProceedToOtherInfo = () => {
    setActionModalStep('other_info');
  };

  const captureShopLocationGps = (targetRouteIdOverride?: string | null) => {
    const requestTargetRouteId = targetRouteIdOverride ?? actionModalRoute?.id ?? null;
    captureTargetRouteIdRef.current = requestTargetRouteId;
    setGpsCaptureError(null);
    if (repLiveCoords && Date.now() - repLiveCoords.updatedAt < 20000) {
      setCapturedLatLng({
        lat: Number(repLiveCoords.latitude.toFixed(6)),
        lng: Number(repLiveCoords.longitude.toFixed(6)),
      });
    }

    if (!isGeolocationSecureContext()) {
      setGpsCaptureError('يتطلب التقاط الموقع (GPS) فتح التطبيق عبر اتصال آمن (HTTPS). يمكنك لصق الإحداثيات أو رابط خرائط كوكل.');
      return;
    }

    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      if (!repLiveCoords) {
        setGpsCaptureError('المتصفح لا يدعم تحديد الموقع التلقائي (GPS). يرجى التأكد من تفعيل خدمة الموقع.');
      }
      return;
    }

    setIsCapturingGps(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        if (captureTargetRouteIdRef.current !== requestTargetRouteId) return;
        const lat = Number(pos.coords.latitude.toFixed(6));
        const lng = Number(pos.coords.longitude.toFixed(6));
        const acc = Number.isFinite(pos.coords.accuracy) ? Math.round(pos.coords.accuracy) : undefined;
        setCapturedLatLng({ lat, lng, accuracy: acc });
        setManualCoordInput(`${lat}, ${lng}`);
        setIsCapturingGps(false);
        setGpsCaptureError(null);
        dispatchRepLiveCoords({ latitude: lat, longitude: lng });
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent(GPS_POSITION_GRANTED_EVENT, { detail: { position: pos } }));
        }
      },
      (err) => {
        if (captureTargetRouteIdRef.current !== requestTargetRouteId) return;
        setIsCapturingGps(false);
        const mapped = mapGeolocationErrorToStatus(err);
        let msg = 'تعذر تحديد الموقع تلقائياً (GPS). تأكد من تفعيل خدمة الموقع وإعطاء الصلاحية للمتصفح.';
        if (mapped === 'denied') {
          msg = 'تم رفض صلاحية الموقع (GPS). يرجى السماح للمتصفح وتفعيل «الموقع الدقيق» من إعدادات Safari أو Chrome ثم الضغط على «تحديث GPS».';
        } else if (mapped === 'gps_off') {
          msg = 'خدمة الموقع (GPS) متوقفة في الهاتف أو الإشارة غير متوفرة. شغّل GPS في الهاتف ثم اضغط «تحديث GPS».';
        } else if (mapped === 'timeout') {
          msg = 'انتهت مهلة التقاط إشارة GPS. حاول مجدداً في مكان مكشوف عبر «تحديث GPS».';
        }
        setGpsCaptureError(msg);
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 }
    );
  };

  const handleProceedToShopLocation = (routeOverride?: RouteItem, savedRecordOverride?: ShopLocationRecord) => {
    const targetRoute = routeOverride || actionModalRoute;
    if (routeOverride) {
      setActionModalRoute(routeOverride);
    }
    captureTargetRouteIdRef.current = targetRoute?.id ?? null;
    const existingRecord = savedRecordOverride || (targetRoute ? getSavedLocationForRoute(targetRoute) : undefined);
    setEditingSavedLocationRecord(savedRecordOverride || existingRecord || null);
    setActionModalStep('shop_location');
    setGpsCaptureError(null);

    const resolvedCoords = targetRoute
      ? resolveRouteCoordinatesWithCache(targetRoute, cachedShopCoordsMap)
      : { latitude: null, longitude: null };
    const prefillLat = existingRecord?.latitude ?? resolvedCoords.latitude;
    const prefillLng = existingRecord?.longitude ?? resolvedCoords.longitude;

    if (
      isAdminUser &&
      prefillLat !== null &&
      prefillLng !== null &&
      Number.isFinite(Number(prefillLat)) &&
      Number.isFinite(Number(prefillLng))
    ) {
      const latNum = Number(Number(prefillLat).toFixed(6));
      const lngNum = Number(Number(prefillLng).toFixed(6));
      setCapturedLatLng({ lat: latNum, lng: lngNum, accuracy: existingRecord?.accuracyMeters });
      setManualCoordInput(formatShopLocationString(latNum, lngNum));
      setIsCapturingGps(false);
    } else {
      setCapturedLatLng(null);
      setManualCoordInput('');
      captureShopLocationGps(targetRoute?.id ?? null);
    }
  };

  // Auto-resolve short Google Maps URLs (e.g. https://maps.app.goo.gl/...) when entered in shop_location modal
  useEffect(() => {
    if (actionModalStep !== 'shop_location') {
      setIsResolvingMapsUrl(false);
      return;
    }
    const raw = manualCoordInput.trim();
    if (!raw) {
      setIsResolvingMapsUrl(false);
      return;
    }
    const syncParsed = parseShopLocationString(raw);
    if (syncParsed.latitude !== null && syncParsed.longitude !== null) {
      setCapturedLatLng({ lat: syncParsed.latitude, lng: syncParsed.longitude });
      setGpsCaptureError(null);
      setIsResolvingMapsUrl(false);
      return;
    }
    if (!isShortOrExternalMapsUrl(raw)) {
      setIsResolvingMapsUrl(false);
      return;
    }

    let cancelled = false;
    setIsResolvingMapsUrl(true);
    setGpsCaptureError(null);
    const timer = window.setTimeout(async () => {
      const resolved = await resolveShopLocationInput(raw);
      if (cancelled) return;
      setIsResolvingMapsUrl(false);
      if (resolved.latitude !== null && resolved.longitude !== null) {
        setCapturedLatLng({ lat: resolved.latitude, lng: resolved.longitude });
        setGpsCaptureError(null);
      } else {
        setGpsCaptureError('تعذر استخراج الإحداثيات من رابط الخرائط. تأكد من صحة الرابط أو التقط الموقع عبر GPS.');
      }
    }, 250);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [manualCoordInput, actionModalStep]);

  const handleSaveShopLocationOnce = async () => {
    if (!actionModalRoute) return;

    const existingLocal = editingSavedLocationRecord || getSavedLocationForRoute(actionModalRoute);
    const hasPinnedRoute = Boolean(
      existingLocal ||
      actionModalRoute.repLocationSaved ||
      (parseCoordinate(actionModalRoute.latitude) !== null && parseCoordinate(actionModalRoute.longitude) !== null)
    );
    if (!isStrictAdmin && hasPinnedRoute) {
      addToast?.({
        title: 'تم تثبيت الموقع مسبقاً',
        message: `موقع المحل (${actionModalRoute.customerName}) مثبت ومحفوظ مسبقاً على الخريطة.`,
        type: 'info',
      });
      setActionModalRoute(null);
      setActionModalStep(null);
      setEditingSavedLocationRecord(null);
      return;
    }

    setIsSavingShopLocationOnce(true);
    try {
      let parsedManual = manualCoordInput.trim()
        ? parseShopLocationString(manualCoordInput)
        : { latitude: null, longitude: null };

      if (
        (parsedManual.latitude === null || parsedManual.longitude === null) &&
        manualCoordInput.trim() &&
        isShortOrExternalMapsUrl(manualCoordInput)
      ) {
        const resolvedFromLink = await resolveShopLocationInput(manualCoordInput);
        parsedManual = {
          latitude: resolvedFromLink.latitude,
          longitude: resolvedFromLink.longitude,
        };
      }

      const finalLat = parsedManual.latitude ?? capturedLatLng?.lat ?? null;
      const finalLng = parsedManual.longitude ?? capturedLatLng?.lng ?? null;

      if (finalLat === null || finalLng === null) {
        setGpsCaptureError('يرجى التقاط الموقع عبر زر «تحديث GPS» أولاً.');
        setIsSavingShopLocationOnce(false);
        return;
      }

      const docId = existingLocal?.id || getShopLocationDocId(actionModalRoute);
      const locDocRef = doc(db, 'rep_shop_locations', docId);

      // Strict once-only server check for non-admin users (reps/data entry); strict Admin can edit any saved location
      if (!isStrictAdmin) {
        try {
          const existingSnap = await getDoc(locDocRef);
          if (existingSnap.exists()) {
            addToast?.({
              title: 'تم الحفظ مسبقاً',
              message: `تم تسجيل موقع هذا المحل مسبقاً في النظام.`,
              type: 'info',
            });
            setActionModalRoute(null);
            setActionModalStep(null);
            setEditingSavedLocationRecord(null);
            return;
          }
        } catch {
          // Proceed with write if offline check cannot complete
        }
      }

      const now = new Date();
      const todayStr = now.toISOString().split('T')[0];
      const actorName = currentUser?.name || currentUser?.delegateName || actionModalRoute.delegateName || 'الأدمن';
      const actorCode = currentUser?.delegateCode || effectiveDelegateCode || actionModalRoute.delegateCode || '';

      const record: ShopLocationRecord = {
        id: docId,
        routeId: existingLocal?.routeId || actionModalRoute.id || docId,
        customerCode: existingLocal?.customerCode || actionModalRoute.customerCode || '',
        customerName: existingLocal?.customerName || actionModalRoute.customerName,
        customerAddress: existingLocal?.customerAddress || actionModalRoute.customerAddress || '',
        customerType: existingLocal?.customerType || actionModalRoute.customerType || 'مفرد',
        path: existingLocal?.path || getEffectiveRouteDay(actionModalRoute) || actionModalRoute.path || '',
        delegateName: existingLocal?.delegateName || actionModalRoute.delegateName || actorName,
        delegateCode: existingLocal?.delegateCode || actionModalRoute.delegateCode || actorCode,
        latitude: Number(finalLat.toFixed(6)),
        longitude: Number(finalLng.toFixed(6)),
        shopLocation: formatShopLocationString(finalLat, finalLng),
        accuracyMeters: capturedLatLng?.accuracy ?? existingLocal?.accuracyMeters,
        savedBy: existingLocal?.savedBy || actorName,
        savedByCode: existingLocal?.savedByCode || actorCode,
        savedAt: existingLocal?.savedAt || now.toISOString(),
        timestamp: existingLocal?.timestamp || now.getTime(),
        dateString: existingLocal?.dateString || todayStr,
        ...(existingLocal ? { updatedAt: now.toISOString(), updatedBy: actorName } : {}),
      };

      await setDoc(locDocRef, cleanFirestoreData(record), { merge: true });

      // Sync coordinates into `routes` & Supabase `customers` & any duplicate `rep_shop_locations` and mark `repLocationSaved: true`
      await saveCustomerCoordinates(
        actionModalRoute,
        record.latitude,
        record.longitude,
        actorName,
        { repLocationSaved: true }
      );
      if (!isStrictAdmin && typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent(REP_GPS_FORCE_SYNC_EVENT));
      }

      // Optimistically update savedShopLocations & routes & cache immediately so map pins and button hides instantaneously
      setSavedShopLocations((prev) => [record, ...prev.filter((item) => item.id !== record.id)]);
      const targetCode = isRealCustomerCode(actionModalRoute.customerCode)
        ? normalizeLocationCode(actionModalRoute.customerCode)
        : '';
      setRoutes((prev) =>
        prev.map((item) => {
          const itemCode = normalizeLocationCode(item.customerCode);
          const matchesCode = targetCode !== '' && itemCode === targetCode;
          const matchesId = !targetCode && item.id && actionModalRoute.id && item.id === actionModalRoute.id;
          if (!matchesId && !matchesCode) return item;
          return {
            ...item,
            latitude: record.latitude,
            longitude: record.longitude,
            shopLocation: record.shopLocation,
            repLocationSaved: true,
            locationClearedAt: 0,
          };
        })
      );
      cacheShopCoordinatesLocally([
        {
          ...actionModalRoute,
          latitude: record.latitude,
          longitude: record.longitude,
          shopLocation: record.shopLocation,
          repLocationSaved: true,
          locationClearedAt: 0,
        },
      ]);

      addToast?.({
        title: existingLocal ? 'تم تعديل موقع المحل بنجاح 📍✅' : 'تم تثبيت وحفظ موقع المحل بنجاح 📍✅',
        message: existingLocal
          ? `تم تحديث موقع (${actionModalRoute.customerName}) في الخريطة وسجل المواقع.`
          : `تم تثبيت موقع (${actionModalRoute.customerName}) على الخريطة والاعتماد عليه بشكل دائم.`,
        type: 'success',
        delegateName: actorName,
      });

      setActionModalRoute(null);
      setActionModalStep(null);
      setEditingSavedLocationRecord(null);
      setCapturedLatLng(null);
      setManualCoordInput('');
    } catch (err) {
      console.error('Error saving shop location:', err);
      setGpsCaptureError('حدث خطأ أثناء حفظ موقع المحل. يرجى المحاولة مرة أخرى.');
    } finally {
      setIsSavingShopLocationOnce(false);
    }
  };

  const handleDeleteSavedShopLocation = async (rec: ShopLocationRecord) => {
    if (!isAdminUser || !rec.id) return;
    try {
      const targetCode = normalizeLocationCode(rec.customerCode);
      const matchingDocsToDelete = savedShopLocations.filter((item) => {
        if (item.id === rec.id) return true;
        if (rec.routeId && item.routeId === rec.routeId) return true;
        if (targetCode !== '' && normalizeLocationCode(item.customerCode) === targetCode) return true;
        return false;
      });
      const docIdsToDelete = Array.from(new Set([rec.id, ...matchingDocsToDelete.map((d) => d.id).filter(Boolean)]));
      await Promise.all(docIdsToDelete.map((id) => deleteDoc(doc(db, 'rep_shop_locations', id))));

      const matchedRoute = routes.find(
        (r) =>
          (rec.routeId && r.id === rec.routeId) ||
          (targetCode !== '' && normalizeLocationCode(r.customerCode) === targetCode)
      );
      const fallbackRoute: RouteItem = matchedRoute || {
        id: rec.routeId || rec.id,
        customerCode: rec.customerCode || '',
        customerName: rec.customerName || '',
        customerAddress: rec.customerAddress || '',
        customerType: rec.customerType === 'جملة' ? 'جملة' : 'مفرد',
        delegateName: rec.delegateName || '',
        path: rec.path || '',
      };
      const res = await deleteCustomerCoordinates(fallbackRoute, currentUser?.name || 'الأدمن');
      const clearedAt = res.clearedAt || Date.now();
      setSavedShopLocations((prev) =>
        prev.filter((item) => {
          if (docIdsToDelete.includes(item.id)) return false;
          if (rec.routeId && item.routeId === rec.routeId) return false;
          if (targetCode !== '' && normalizeLocationCode(item.customerCode) === targetCode) return false;
          return true;
        })
      );
      setRoutes((prev) =>
        prev.map((r) => {
          const matchesId = (rec.routeId && r.id === rec.routeId) || (matchedRoute && r.id === matchedRoute.id);
          const matchesCode = targetCode !== '' && normalizeLocationCode(r.customerCode) === targetCode;
          if (!matchesId && !matchesCode) return r;
          return {
            ...r,
            latitude: null,
            longitude: null,
            shopLocation: '',
            repLocationSaved: false,
            locationClearedAt: clearedAt,
          };
        })
      );
      removeCachedShopCoordinates(fallbackRoute);
      setConfirmDeleteShopLocId(null);
      addToast?.({
        title: 'تم حذف الموقع',
        message: `تم حذف الموقع المسجل للمحل (${rec.customerName}) ويمكن للمندوب إضافته من جديد.`,
        type: 'info',
      });
    } catch (err) {
      console.error('Error deleting saved shop location:', err);
      addToast?.({ title: 'خطأ', message: 'تعذر حذف سجل موقع المحل.', type: 'info' });
    }
  };

  const handleExportShopLocationsExcel = async () => {
    try {
      const XLSX = await import('xlsx');
      let rows: Array<Record<string, unknown>> = [];

      if (isAdminOrDataEntryViewer) {
        const mappedList = unifiedFilteredRoutes
          .map((r) => {
            const savedLoc = r._standaloneSavedLoc || getSavedLocationForRoute(r);
            const lat = parseCoordinate(r.latitude) ?? parseCoordinate(savedLoc?.latitude);
            const lng = parseCoordinate(r.longitude) ?? parseCoordinate(savedLoc?.longitude);
            if (lat === null || lng === null) return null;
            return { r, savedLoc, lat, lng };
          })
          .filter((item): item is NonNullable<typeof item> => item !== null);

        if (mappedList.length === 0) {
          addToast({
            title: 'تنبيه',
            message: 'لا توجد محلات محددة الموقع ضمن التصفية الحالية للتصدير.',
            type: 'info',
          });
          return;
        }

        rows = mappedList.map(({ r, savedLoc, lat, lng }, idx) => ({
          'ت': idx + 1,
          'كود الزبون': r.customerCode || '',
          'اسم المحل / الزبون': r.customerName || '',
          'النوع': r.customerType || '',
          'المسار': getEffectiveRouteDay(r) || r.path || '',
          'العنوان': r.customerAddress || '',
          'المندوب': r.delegateName || savedLoc?.savedBy || '',
          'موقع المحل': r.shopLocation || savedLoc?.shopLocation || formatShopLocationString(lat, lng),
          'خط العرض': lat,
          'خط الطول': lng,
          'دقة GPS (متر)': savedLoc?.accuracyMeters ?? '',
          'تاريخ الحفظ': savedLoc ? formatEnglishDateTime(savedLoc.savedAt || savedLoc.timestamp, savedLoc.dateString) : '',
        }));
      } else {
        if (visibleShopLocations.length === 0) return;
        rows = visibleShopLocations.map((rec, idx) => ({
          'ت': idx + 1,
          'كود الزبون': rec.customerCode || '',
          'اسم المحل / الزبون': rec.customerName || '',
          'النوع': rec.customerType || '',
          'المسار': rec.path || '',
          'العنوان': rec.customerAddress || '',
          'المندوب': rec.delegateName || rec.savedBy || '',
          'موقع المحل': rec.shopLocation || formatShopLocationString(rec.latitude, rec.longitude),
          'خط العرض': rec.latitude,
          'خط الطول': rec.longitude,
          'دقة GPS (متر)': rec.accuracyMeters ?? '',
          'تاريخ الحفظ': formatEnglishDateTime(rec.savedAt, rec.dateString),
        }));
      }

      const ws = XLSX.utils.json_to_sheet(rows);
      ws['!views'] = [{ rightToLeft: true }];
      ws['!cols'] = [
        { wch: 6 },
        { wch: 14 },
        { wch: 26 },
        { wch: 10 },
        { wch: 14 },
        { wch: 26 },
        { wch: 18 },
        { wch: 24 },
        { wch: 13 },
        { wch: 13 },
        { wch: 14 },
        { wch: 22 },
      ];
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, 'مواقع_المحلات');
      XLSX.writeFile(wb, `مواقع_المحلات_المسجلة_${new Date().toISOString().split('T')[0]}.xlsx`);
      addToast({
        title: 'تم التصدير بنجاح ✓',
        message: `تم تصدير (${rows.length}) موقع محل بنجاح.`,
        type: 'success',
      });
    } catch (err) {
      console.error('Error exporting shop locations:', err);
    }
  };

  const handleSubmitOtherInfo = async () => {
    if (!actionModalRoute) return;
    if (!selectedOption) {
      alert('يرجى اختيار أحد الخيارات من القائمة');
      return;
    }

    setIsSubmittingNote(true);
    try {
      const todayStr = new Date().toISOString().split('T')[0];
      const delName = currentUser?.name || currentUser?.delegateName || actionModalRoute.delegateName || '';
      const delCode = currentUser?.delegateCode || effectiveDelegateCode || actionModalRoute.delegateCode || '';

      const newNote: Omit<CustomerInfoNote, 'id'> = {
        customerCode: actionModalRoute.customerCode,
        customerName: actionModalRoute.customerName,
        customerAddress: actionModalRoute.customerAddress || '',
        delegateName: delName,
        delegateCode: delCode,
        selectedOption: selectedOption,
        notes: otherInfoNotesInput.trim(),
        timestamp: Date.now(),
        dateString: todayStr,
        createdAt: new Date().toISOString(),
        adminActionTaken: false,
        adminActionDetails: '',
        adminActionBy: '',
        adminActionAt: '',
        status: 'pending'
      };

      const docRef = doc(collection(db, 'customer_info_notes'));
      await setDoc(docRef, newNote);

      if (addToast) {
        addToast({
          title: 'تم تسجيل المعلومات بنجاح',
          message: `تمت إضافة ملاحظة للزبون (${actionModalRoute.customerName})`,
          type: 'success',
          delegateName: delName
        });
      }

      setActionModalRoute(null);
      setActionModalStep(null);
      setOtherInfoNotesInput('');
    } catch (err) {
      console.error('Error adding customer note:', err);
      alert('حدث خطأ أثناء إرسال المعلومات. يرجى المحاولة مرة أخرى.');
    } finally {
      setIsSubmittingNote(false);
    }
  };

  const handleDeleteCustomerNote = async (noteId: string, custName: string) => {
    if (isDataEntry) return;
    if (!noteId) {
      addToast({ title: 'خطأ', message: 'لم يتم العثور على معرف الملاحظة', type: 'info' });
      return;
    }

    if (!confirm(`هل أنت تأكد من حذف الملاحظة المسجلة للزبون (${custName})؟`)) return;

    try {
      const noteRef = doc(db, 'customer_info_notes', noteId);
      await deleteDoc(noteRef);
      
      addToast({
        title: 'تم الحذف',
        message: `تم حذف الملاحظة بنجاح`,
        type: 'success'
      });
    } catch (err) {
      console.error('Error deleting note:', err);
      addToast({
        title: 'فشل الحذف',
        message: 'حدث خطأ أثناء محاولة حذف الملاحظة',
        type: 'info'
      });
    }
  };

  const handleUploadRoutes = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    try {
      if (salesContext.importRoutesFromExcel) {
        await salesContext.importRoutesFromExcel(file);
      }
      addToast({ message: 'تم استيراد ومعالجة المسارات بنجاح ✅', type: 'success', delegateName: currentUser?.name || '', title: 'استيراد', percentage: 0 });
    } catch (e) {
      console.error('Error importing routes:', e);
      addToast({ message: 'فشل استيراد المسارات. تأكد من صحة الملف.', type: 'info', delegateName: currentUser?.name || '', title: 'خطأ', percentage: 0 });
    } finally {
      e.target.value = '';
    }
  };

  const handleUploadShopLocationsExcel = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || isUploadingLocationsExcel) return;

    setIsUploadingLocationsExcel(true);
    try {
      const XLSX = await import('xlsx');
      const data = await file.arrayBuffer();
      const workbook = XLSX.read(data, { type: 'array' });
      const firstSheetName = workbook.SheetNames[0];
      const worksheet = workbook.Sheets[firstSheetName];
      const jsonData = XLSX.utils.sheet_to_json<Record<string, unknown>>(worksheet);

      if (!jsonData || jsonData.length === 0) {
        addToast({ title: 'تنبيه', message: 'ملف الإكسل فارغ أو لا يحتوي على بيانات.', type: 'info' });
        return;
      }

      const routeByCode = new Map<string, RouteItem>();
      routes.forEach((r) => {
        const code = normalizeLocationCode(r.customerCode);
        if (code && !routeByCode.has(code)) routeByCode.set(code, r);
      });

      const updates: Array<{ route: RouteItem; latitude: number; longitude: number }> = [];

      const locationMatchers = [
        'موقع المحل',
        'الموقع الجغرافي',
        'احداثيات المحل',
        'إحداثيات المحل',
        'الاحداثيات',
        'الإحداثيات',
        'رابط الموقع',
        'موقع gps',
        'gps',
        'coordinates',
        'location',
        'google maps',
      ];

      const getLocCell = (row: Record<string, unknown>): string => {
        const keys = Object.keys(row);
        for (const m of locationMatchers) {
          if (row[m] !== undefined && row[m] !== null && String(row[m]).trim() !== '') {
            return String(row[m]).trim();
          }
        }
        for (const k of keys) {
          const cleanK = k.trim().toLowerCase();
          for (const m of locationMatchers) {
            if (
              (cleanK === m.toLowerCase() || cleanK.includes(m.toLowerCase())) &&
              row[k] !== undefined &&
              row[k] !== null &&
              String(row[k]).trim() !== ''
            ) {
              return String(row[k]).trim();
            }
          }
        }
        return '';
      };

      const rawLocCells = jsonData.map((row) => getLocCell(row)).filter(Boolean);
      const resolvedBatchMap = await resolveShopLocationInputsBatch(rawLocCells);

      jsonData.forEach((row) => {
        const keys = Object.keys(row);
        const findColVal = (matchers: string[]): string => {
          for (const m of matchers) {
            if (row[m] !== undefined && row[m] !== null && String(row[m]).trim() !== '') {
              return String(row[m]).trim();
            }
          }
          for (const k of keys) {
            const cleanK = k.trim().toLowerCase();
            for (const m of matchers) {
              if (cleanK === m.toLowerCase() || cleanK.includes(m.toLowerCase())) {
                if (row[k] !== undefined && row[k] !== null && String(row[k]).trim() !== '') {
                  return String(row[k]).trim();
                }
              }
            }
          }
          return '';
        };

        const rawCode = findColVal(['كود الزبون', 'رمز الزبون', 'كود العميل', 'الكود', 'Customer Code', 'Code']);
        const code = normalizeLocationCode(rawCode);
        const locCell = getLocCell(row);
        const parsed = (locCell && resolvedBatchMap[locCell]) || parseShopLocationString(locCell);
        const lat = parsed.latitude ?? parseCoordinate(findColVal(['خط العرض', 'latitude', 'lat']));
        const lng = parsed.longitude ?? parseCoordinate(findColVal(['خط الطول', 'longitude', 'lng', 'lon']));

        if (lat === null || lng === null || !code) return;

        // Match strictly by shop customerCode (never by customerName)
        const matchedRoute = routeByCode.get(code);

        if (matchedRoute) {
          updates.push({ route: matchedRoute, latitude: lat, longitude: lng });
        }
      });

      if (updates.length === 0) {
        addToast({
          title: 'لم يتم العثور على مواقع مطابقة',
          message: 'تأكد من وجود عمود "كود الزبون" مطابق وعمود "موقع المحل" بإحداثيات (34.615800, 43.678600) أو رابط خرائط كوكل.',
          type: 'info',
        });
        return;
      }

      const updatedCount = await bulkUpdateRouteLocations(updates, currentUser?.name || 'الأدمن');
      const updatesByCode = new Map<string, { lat: number; lng: number }>();
      const updatesById = new Map<string, { lat: number; lng: number }>();
      updates.forEach((u) => {
        const normC = normalizeLocationCode(u.route.customerCode);
        if (normC) updatesByCode.set(normC, { lat: u.latitude, lng: u.longitude });
        if (u.route.id) updatesById.set(u.route.id, { lat: u.latitude, lng: u.longitude });
      });
      setRoutes((prev) =>
        prev.map((item) => {
          const hit =
            (item.id ? updatesById.get(item.id) : undefined) ||
            updatesByCode.get(normalizeLocationCode(item.customerCode));
          if (!hit) return item;
          const nLat = Number(hit.lat.toFixed(6));
          const nLng = Number(hit.lng.toFixed(6));
          return {
            ...item,
            latitude: nLat,
            longitude: nLng,
            shopLocation: formatShopLocationString(nLat, nLng),
            repLocationSaved: true,
            locationClearedAt: 0,
            updatedAt: Date.now(),
            updatedBy: currentUser?.name || 'الأدمن',
          };
        })
      );
      addToast({
        title: 'تم تحديث مواقع المحلات 📍✅',
        message: `تم تحديث موقع (${updatedCount}) محل بنجاح من ملف الإكسل ومزامنتها مع قائمة المواقع المحفوظة.`,
        type: 'success',
        delegateName: currentUser?.name || '',
      });
    } catch (err) {
      console.error('Error uploading shop locations Excel:', err);
      addToast({ title: 'خطأ', message: 'حدث خطأ أثناء قراءة ملف مواقع المحلات.', type: 'info' });
    } finally {
      setIsUploadingLocationsExcel(false);
      e.target.value = '';
    }
  };

  const handleSaveInlineLocation = async (route: RouteItem) => {
    setIsSavingInlineLocation(true);
    const parsed = await resolveShopLocationInput(editingLocationInput);
    if (parsed.latitude === null || parsed.longitude === null) {
      setIsSavingInlineLocation(false);
      addToast({
        title: 'تنبيه',
        message: 'يرجى إدخال الإحداثيات بصيغة صحيحة (مثال: 34.6158, 43.6786) أو رابط خرائط كوكل (مثل maps.app.goo.gl).',
        type: 'info',
      });
      return;
    }
    const actorName = currentUser?.name || 'الأدمن';
    const res = await saveCustomerCoordinates(route, parsed.latitude, parsed.longitude, actorName);
    setIsSavingInlineLocation(false);
    addToast({
      title: res.success ? 'تم حفظ الموقع 📍' : 'خطأ',
      message: res.message,
      type: res.success ? 'success' : 'info',
    });
    if (res.success && parsed.latitude !== null && parsed.longitude !== null) {
      const targetCode = normalizeLocationCode(route.customerCode);
      const nLat = Number(parsed.latitude.toFixed(6));
      const nLng = Number(parsed.longitude.toFixed(6));
      const locText = formatShopLocationString(nLat, nLng);
      const nowMs = Date.now();
      setRoutes((prev) =>
        prev.map((item) => {
          const matchesId = item.id && route.id && item.id === route.id;
          const matchesCode = targetCode !== '' && normalizeLocationCode(item.customerCode) === targetCode;
          if (!matchesId && !matchesCode) return item;
          return {
            ...item,
            latitude: nLat,
            longitude: nLng,
            shopLocation: locText,
            repLocationSaved: true,
            locationClearedAt: 0,
            updatedAt: nowMs,
            updatedBy: actorName,
          };
        })
      );
      setEditingLocationRouteId(null);
      setEditingLocationInput('');
    }
  };

  const handleDeleteInlineLocation = async (route: RouteItem) => {
    if (!isStrictAdmin) return;
    setDeletingLocationRouteId(route.id);
    const res = await deleteCustomerCoordinates(route, currentUser?.name || 'الأدمن');
    setDeletingLocationRouteId(null);
    setConfirmDeleteLocationRouteId(null);

    if (res.success) {
      const targetCode = normalizeLocationCode(route.customerCode);
      setSavedShopLocations((prev) =>
        prev.filter((rec) => {
          if (route.id && rec.routeId === route.id) return false;
          if (targetCode !== '' && normalizeLocationCode(rec.customerCode) === targetCode) return false;
          return true;
        })
      );
      setRoutes((prev) =>
        prev.map((item) => {
          const matchesId = item.id && route.id && item.id === route.id;
          const matchesCode = targetCode !== '' && normalizeLocationCode(item.customerCode) === targetCode;
          if (!matchesId && !matchesCode) return item;
          return {
            ...item,
            latitude: null,
            longitude: null,
            shopLocation: '',
            repLocationSaved: false,
            locationClearedAt: res.clearedAt,
          };
        })
      );
      removeCachedShopCoordinates(route);
      if (editingLocationRouteId === route.id) {
        setEditingLocationRouteId(null);
        setEditingLocationInput('');
      }
    }

    addToast({
      title: res.success ? 'تم حذف موقع المحل 🗑️' : 'خطأ',
      message: res.message,
      type: res.success ? 'success' : 'info',
    });
  };

  const handleDownloadFilteredRoutes = async () => {
    try {
      const XLSX = await import('xlsx');
      
      const exportList = isAdminOrDataEntryViewer ? unifiedFilteredRoutes : filteredRoutes;
      if (exportList.length === 0) {
        addToast({
          message: 'لا توجد مسارات مطابقة للتنزيل بناءً على التصفية الحالية.',
          type: 'info',
          title: 'تنبيه',
          delegateName: currentUser?.name || '',
          percentage: 0
        });
        return;
      }

      const rows = exportList.map((r, idx) => {
        const phone = getCustomerPhone(r);
        return {
          'ت': idx + 1,
          'كود الزبون': r.customerCode || '',
          'اسم الزبون': r.customerName || '',
          'رقم الزبون': phone || '',
          'العنوان': r.customerAddress || '',
          'موقع المحل': r.shopLocation || formatShopLocationString(r.latitude, r.longitude),
          'المسار': r.path || '',
          'نوع الزبون': r.customerType || 'مفرد',
          'اسم المندوب': r.delegateName || '',
          'كود المندوب': r.delegateCode || '',
        };
      });

      const worksheet = XLSX.utils.json_to_sheet(rows);
      worksheet['!cols'] = [
        { wch: 6 },  // ت
        { wch: 14 }, // كود الزبون
        { wch: 28 }, // اسم الزبون
        { wch: 18 }, // رقم الزبون
        { wch: 28 }, // العنوان
        { wch: 26 }, // موقع المحل
        { wch: 16 }, // المسار
        { wch: 12 }, // نوع الزبون
        { wch: 20 }, // اسم المندوب
        { wch: 14 }, // كود المندوب
      ];

      const workbook = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(workbook, worksheet, "مسارات");

      const delegatePart = routeFilterDelegate ? routeFilterDelegate.replace(/\s+/g, '_') : 'كل_المندوبين';
      const dayPart = routeFilterDay ? routeFilterDay.replace(/\s+/g, '_') : 'كل_الايام';
      const todayStr = new Date().toISOString().split('T')[0];
      const filename = `مسارات_${delegatePart}_${dayPart}_${todayStr}.xlsx`;

      XLSX.writeFile(workbook, filename);

      addToast({
        message: `تم تحميل ملف المسارات (${exportList.length} زبون) مع عمود موقع المحل بنجاح 📥✅`,
        type: 'success',
        title: 'تحميل المسارات',
        delegateName: currentUser?.name || '',
        percentage: 0
      });
    } catch (err) {
      console.error('Error downloading routes excel:', err);
      addToast({
        message: 'حدث خطأ أثناء تحميل ملف المسارات.',
        type: 'info',
        title: 'خطأ',
        delegateName: currentUser?.name || '',
        percentage: 0
      });
    }
  };

  const handleDownloadRoutesTemplate = async () => {
    try {
      const XLSX = await import('xlsx');
      const sampleRows = [
        {
          'كود الزبون': '30071831',
          'اسم الزبون': 'اسواق ابو بلال',
          'رقم الزبون': '07719836783',
          'العنوان': 'العلم مدخل الخزامية',
          'موقع المحل': '34.615800, 43.678600',
          'المسار': 'السبت',
          'نوع الزبون': 'مفرد',
          'اسم المندوب': 'محمد جاسم',
          'كود المندوب': '60037329',
        },
        {
          'كود الزبون': '30071832',
          'اسم الزبون': 'اسواق السلام',
          'رقم الزبون': '07701234567',
          'العنوان': 'تكريت حي الزهور',
          'موقع المحل': '34.608500, 43.675200',
          'المسار': 'الاحد',
          'نوع الزبون': 'جملة',
          'اسم المندوب': 'فيصل فؤاد',
          'كود المندوب': '60042245',
        }
      ];

      const worksheet = XLSX.utils.json_to_sheet(sampleRows);
      worksheet['!cols'] = [
        { wch: 14 },
        { wch: 28 },
        { wch: 18 },
        { wch: 28 },
        { wch: 26 }, // موقع المحل
        { wch: 16 },
        { wch: 12 },
        { wch: 20 },
        { wch: 14 },
      ];

      const workbook = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(workbook, worksheet, "نموذج_مسارات");
      XLSX.writeFile(workbook, "نموذج_مسارات_ومواقع_المحلات.xlsx");

      addToast({
        message: 'تم تحميل نموذج المسارات (شامل عمود موقع المحل) بنجاح 📋✅',
        type: 'success',
        title: 'نموذج المسارات',
        delegateName: currentUser?.name || '',
        percentage: 0
      });
    } catch (err) {
      console.error('Error downloading template:', err);
    }
  };



  return (
    <div className="max-w-5xl mx-auto px-2 sm:px-4 py-1.5 sm:py-3 space-y-1.5 sm:space-y-2.5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1.5 sm:gap-2">
        <h2 className="text-emerald-800 dark:text-emerald-200 font-black text-base sm:text-xl leading-none">المسارات</h2>
        
        <div className="grid grid-cols-2 sm:flex sm:flex-wrap sm:items-center gap-1 sm:gap-1.5 w-full sm:w-auto">
          {(currentUser?.isAdmin || isDataEntry) && (
            <button
              type="button"
              onClick={() => setShowFleetMap((v) => !v)}
              className={`flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-lg sm:rounded-xl font-black text-[11px] sm:text-xs shadow-xs active:scale-95 transition-all cursor-pointer whitespace-nowrap ${
                showFleetMap
                  ? 'bg-emerald-600 hover:bg-emerald-500 text-white shadow-emerald-600/20'
                  : 'bg-slate-200 dark:bg-slate-800 border border-slate-300 dark:border-slate-600 text-slate-800 dark:text-slate-100 hover:bg-slate-300 dark:hover:bg-slate-700'
              }`}
              title={currentUser?.isAdmin ? "خريطة مسارات المندوبين لمحافظة صلاح الدين" : "خريطة مسار ومحلات محافظة صلاح الدين"}
            >
              <Navigation className="w-3 h-3 sm:w-3.5 sm:h-3.5 shrink-0" />
              <span>{showFleetMap ? 'إخفاء خريطة صلاح الدين' : (currentUser?.isAdmin ? 'خريطة المندوبين' : 'خريطة مسار اليوم')}</span>
            </button>
          )}

          {/* Damaged Products (تسجيل منتج تالف جديد) Button - exact same modal & details as QCScreen */}
          <button
            type="button"
            onClick={() => {
              setShowDamagedProductModal(true);
            }}
            className="flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-lg sm:rounded-xl bg-rose-600 hover:bg-rose-500 text-white font-black text-[11px] sm:text-xs shadow-xs shadow-rose-600/20 active:scale-95 transition-all cursor-pointer whitespace-nowrap"
            title="تسجيل منتج تالف جديد (QC)"
          >
            <Plus className="w-3 h-3 sm:w-3.5 sm:h-3.5 shrink-0" />
            <span>تسجيل منتج تالف جديد</span>
          </button>

          {/* New Customer Definition (تعريف زبون جديد) Button */}
          <button
            type="button"
            onClick={() => setShowNewCustomerDefModal(true)}
            className="flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-lg sm:rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-black text-[11px] sm:text-xs shadow-xs shadow-indigo-600/20 active:scale-95 transition-all cursor-pointer whitespace-nowrap"
            title="إرسال طلب تعريف زبون جديد إلى الأدمن"
          >
            <Store className="w-3 h-3 sm:w-3.5 sm:h-3.5 shrink-0" />
            <span>تعريف زبون جديد</span>
          </button>

          {/* Add Customer Issue (إضافة مشكلة زبون) Button - Admin & Data Entry ONLY */}
          {isAdminOrDataEntryViewer && (
            <button
              type="button"
              onClick={() => setCustomerIssueModalTrigger((n) => n + 1)}
              className="flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-lg sm:rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-[11px] sm:text-xs shadow-xs shadow-amber-500/25 active:scale-95 transition-all cursor-pointer whitespace-nowrap"
              title="تسجيل ومشاركة مشكلة زبون بين الأدمن ومدخل البيانات"
            >
              <AlertTriangle className="w-3 h-3 sm:w-3.5 sm:h-3.5 shrink-0" />
              <span>إضافة مشكلة زبون</span>
            </button>
          )}

          {isAdminOrDataEntryViewer && (
            <>
              {/* Expired Products (اكسباير - زبائن المفرد فقط) Button */}
              <button
                type="button"
                onClick={() => setPendingCompIntroType('expired')}
                className="flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-lg sm:rounded-xl bg-rose-600 hover:bg-rose-500 text-white font-black text-[11px] sm:text-xs shadow-xs shadow-rose-600/20 active:scale-95 transition-all cursor-pointer whitespace-nowrap"
                title="إرسال طلب منتجات اكسباير لدى الزبائن المفرد فقط"
              >
                <CalendarX2 className="w-3 h-3 sm:w-3.5 sm:h-3.5 shrink-0" />
                <span>تعويض اكسباير</span>
              </button>

              {/* Protein Compensation (تعويض بروتين) Button */}
              <button
                type="button"
                onClick={() => setPendingCompIntroType('protein')}
                className="flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-lg sm:rounded-xl bg-teal-600 hover:bg-teal-500 text-white font-black text-[11px] sm:text-xs shadow-xs shadow-teal-600/20 active:scale-95 transition-all cursor-pointer whitespace-nowrap"
                title="إرسال طلب تعويض بروتين أو منتج جديد"
              >
                <PackagePlus className="w-3 h-3 sm:w-3.5 sm:h-3.5 shrink-0" />
                <span>تعويض بروتين</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* Live Tracking Status Badge (Completion is controlled from Reports page) */}
      {isFieldRep && (
        <div
          className={`py-1 px-2.5 rounded-lg border flex flex-wrap items-center justify-between gap-1 ${
            isCompleted
              ? 'bg-emerald-500/10 border-emerald-500/35 text-emerald-900 dark:text-emerald-200'
              : repGpsStatus === 'denied' || repGpsStatus === 'gps_off' || repGpsStatus === 'timeout' || repGpsStatus === 'insecure' || repGpsStatus === 'unavailable'
              ? 'bg-amber-500/15 border-amber-500/50 text-amber-950 dark:text-amber-100'
              : 'bg-gradient-to-r from-rose-500/10 via-amber-500/10 to-rose-500/10 border-rose-500/30 text-slate-900 dark:text-white'
          }`}
        >
          <div className="flex items-center gap-1.5 text-[10.5px] sm:text-xs font-black leading-tight min-w-0">
            {isCompleted ? (
              <>
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                <span className="truncate">اكتملت مبيعات اليوم بنجاح — شكراً لجهودكم وبالتوفيق ✅</span>
              </>
            ) : repGpsStatus === 'insecure' ? (
              <>
                <AlertTriangle className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0" />
                <span>لا يتوفر GPS عبر اتصال غير آمن (HTTP) — يتطلب فتح التطبيق عبر رابط HTTPS آمن</span>
              </>
            ) : repGpsStatus === 'unavailable' ? (
              <>
                <AlertTriangle className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0" />
                <span>المتصفح الحالي لا يدعم خدمة تحديد الموقع (GPS)</span>
              </>
            ) : repGpsStatus === 'denied' ? (
              <>
                <AlertTriangle className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0" />
                <span>تم رفض إذن الموقع (GPS) — يرجى السماح بالوصول للموقع من إعدادات المتصفح والهاتف لتأكيد الوصول للمحلات</span>
              </>
            ) : repGpsStatus === 'gps_off' ? (
              <>
                <AlertTriangle className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0" />
                <span>خدمة الموقع (GPS) متوقفة في الهاتف — يرجى تشغيل GPS في الجهاز ثم الضغط على «إعادة المحاولة»</span>
              </>
            ) : repGpsStatus === 'timeout' ? (
              <>
                <AlertTriangle className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0" />
                <span>انتهت مهلة التقاط إشارة GPS — تأكد من التواجد في مكان مكشوف وتفعيل «الموقع الدقيق» ثم أعد المحاولة</span>
              </>
            ) : repGpsStatus === 'requesting' ? (
              <>
                <Loader2 className="w-4 h-4 text-amber-600 dark:text-amber-400 animate-spin shrink-0" />
                <span>جاري التقاط موقعك الحالي (GPS)...</span>
              </>
            ) : repGpsStatus === 'prompt' || repGpsStatus === 'idle' ? (
              <>
                <Navigation className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                <span>يرجى الضغط على «تفعيل الموقع» للسماح بتحديد موقعك (GPS) لتأكيد زيارة المحلات وتحديث المسار</span>
              </>
            ) : (
              <>
                <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 animate-ping shrink-0"></span>
                <span>تحديد الموقع نشط لتأكيد زيارة المحلات وتحديث المسار اليومي</span>
              </>
            )}
          </div>
          {!isCompleted && repGpsStatus !== 'active' && repGpsStatus !== 'unavailable' && (
            <button
              type="button"
              disabled={repGpsStatus === 'requesting'}
              onClick={() => {
                if (repGpsStatus === 'insecure') {
                  window.dispatchEvent(new CustomEvent(GPS_OPEN_HELP_MODAL_EVENT, { detail: { status: 'insecure' } }));
                } else {
                  requestGeolocationFromUserGesture({ openHelpOnError: true });
                }
              }}
              className="px-3 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-60 text-slate-950 font-black text-xs shadow-sm cursor-pointer transition-colors"
            >
              {repGpsStatus === 'insecure'
                ? 'عرض التفاصيل'
                : repGpsStatus === 'requesting'
                ? 'جاري التفعيل...'
                : repGpsStatus === 'denied' || repGpsStatus === 'gps_off' || repGpsStatus === 'timeout'
                ? 'إعادة المحاولة / تفعيل الموقع'
                : 'تفعيل الموقع'}
            </button>
          )}
        </div>
      )}

      {/* Admin Live Fleet Tracking & Saladin Governorate Map */}
      {(currentUser?.isAdmin || isDataEntry) && showFleetMap && (
        <SaladinFleetMap
          routes={enrichedRoutes}
          strictAuthoritativeRoutes={routesLoaded}
          salesEntries={allSalesEntries}
          unsuccessfulVisits={unsuccessfulVisits}
          isDarkMode={isDarkMode}
          canEditCoordinates={isStrictAdmin}
          canManageGeofence={isStrictAdmin}
          selectedDayFilter={routeFilterDay}
          selectedDelegateFilter={routeFilterDelegate}
          onSelectCustomerAction={(route) => setCustomerVisitModalRoute(route)}
          canCreateInvoiceForRoute={(route) => canCreateInvoiceOnMap(route)}
          onFocusUnsuccessfulVisit={(route) => {
            const queryText = route.customerCode || route.customerName;
            setFocusedUnsuccessfulQuery(queryText);
            unsuccessfulSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
            addToast?.({
              title: 'توجيه لجدول الزيارات غير الناجحة',
              message: `تم الانتقال مباشرة إلى الزيارة غير الناجحة للزبون: ${route.customerName}`,
              type: 'info',
            });
          }}
          onNotify={(msg) =>
            addToast?.({
              title: 'خريطة صلاح الدين',
              message: msg,
              type: 'success',
            })
          }
          onLocationSaved={(savedRoute, lat, lng) => {
            const normalizedLat = Number(lat.toFixed(6));
            const normalizedLng = Number(lng.toFixed(6));
            const shopLocStr = formatShopLocationString(normalizedLat, normalizedLng);
            const nowMs = Date.now();
            const nowIso = new Date(nowMs).toISOString();
            const targetCode = isRealCustomerCode(savedRoute.customerCode)
              ? normalizeLocationCode(savedRoute.customerCode)
              : '';

            setRoutes((prev) =>
              prev.map((item) => {
                const matchesId = item.id && savedRoute.id && item.id === savedRoute.id;
                const matchesCode = targetCode !== '' && normalizeLocationCode(item.customerCode) === targetCode;
                if (!matchesId && !matchesCode) return item;
                return {
                  ...item,
                  latitude: normalizedLat,
                  longitude: normalizedLng,
                  shopLocation: shopLocStr,
                  repLocationSaved: true,
                  locationClearedAt: 0,
                  updatedAt: nowMs,
                  updatedBy: currentUser?.name || 'الأدمن',
                };
              })
            );

            setSavedShopLocations((prev) => {
              let updatedExisting = false;
              const next = prev.map((rec) => {
                const matchesId = savedRoute.id && rec.routeId === savedRoute.id;
                const matchesCode = targetCode !== '' && normalizeLocationCode(rec.customerCode) === targetCode;
                if (!matchesId && !matchesCode) return rec;
                updatedExisting = true;
                return {
                  ...rec,
                  latitude: normalizedLat,
                  longitude: normalizedLng,
                  shopLocation: shopLocStr,
                  updatedAt: nowIso,
                  updatedBy: currentUser?.name || 'الأدمن',
                  timestamp: nowMs,
                };
              });

              if (!updatedExisting) {
                const canonicalId = getShopLocationDocId(savedRoute);
                next.unshift({
                  id: canonicalId,
                  routeId: savedRoute.id || canonicalId,
                  customerCode: String(savedRoute.customerCode || '').trim(),
                  customerName: savedRoute.customerName || '',
                  customerAddress: savedRoute.customerAddress || '',
                  customerType: savedRoute.customerType === 'جملة' ? 'جملة' : 'مفرد',
                  path: getEffectiveRouteDay(savedRoute) || savedRoute.path || '',
                  delegateName: savedRoute.delegateName || currentUser?.name || 'الأدمن',
                  delegateCode: savedRoute.delegateCode || '',
                  latitude: normalizedLat,
                  longitude: normalizedLng,
                  shopLocation: shopLocStr,
                  savedBy: currentUser?.name || 'الأدمن',
                  savedByCode: currentUser?.delegateCode || '',
                  savedAt: nowIso,
                  timestamp: nowMs,
                  dateString: nowIso.split('T')[0],
                });
              }

              return next;
            });
          }}
          onLocationDeleted={(deletedRoute, clearedAt) => {
            const targetCode = isRealCustomerCode(deletedRoute.customerCode)
              ? normalizeLocationCode(deletedRoute.customerCode)
              : '';
            setSavedShopLocations((prev) =>
              prev.filter((rec) => {
                if (deletedRoute.id && rec.routeId === deletedRoute.id) return false;
                if (targetCode !== '' && normalizeLocationCode(rec.customerCode) === targetCode) return false;
                return true;
              })
            );
            setRoutes((prev) =>
              prev.map((item) => {
                const matchesId = item.id && deletedRoute.id && item.id === deletedRoute.id;
                const matchesCode = targetCode !== '' && normalizeLocationCode(item.customerCode) === targetCode;
                if (!matchesId && !matchesCode) return item;
                return {
                  ...item,
                  latitude: null,
                  longitude: null,
                  shopLocation: '',
                  repLocationSaved: false,
                  locationClearedAt: clearedAt,
                };
              })
            );
          }}
        />
      )}

      {/* Representative Live Route & Saladin Governorate Map (Positioned at top of Routes page) */}
      {isFieldRep && !currentUser?.isAdmin && !isDataEntry && showFleetMap && (
        <SaladinFleetMap
          routes={enrichedRoutes}
          strictAuthoritativeRoutes={routesLoaded}
          salesEntries={allSalesEntries}
          unsuccessfulVisits={unsuccessfulVisits}
          isDarkMode={isDarkMode}
          canEditCoordinates={false}
          repViewOnly={true}
          restrictRepId={getRepTrackingId(currentUser)}
          restrictRepName={currentUser?.name || currentUser?.delegateName || ''}
          restrictDelegateCode={currentUser?.delegateCode || effectiveDelegateCode || ''}
          restrictUsername={currentUser?.username || ''}
          restrictDay={currentDay}
          onSelectCustomerAction={(route) => handleOpenVisitModalFromMap(route)}
          canCreateInvoiceForRoute={(route) => canCreateInvoiceOnMap(route)}
          onNotify={(msg) =>
            addToast?.({
              title: 'خريطة صلاح الدين',
              message: msg,
              type: 'success',
            })
          }
        />
      )}
      
      {/* Active Route Day Notice / Indicator */}
      {(!currentUser?.isAdmin && !isDataEntry) && (
        <div className={`p-2.5 sm:p-3 rounded-xl border flex items-center justify-between gap-2 shadow-xs ${
          routeDayInfo.isPast6PM 
            ? 'bg-gradient-to-r from-amber-500/15 via-emerald-500/10 to-teal-500/15 border-amber-500/30 text-amber-900 dark:text-amber-200' 
            : 'bg-emerald-500/10 border-emerald-500/20 text-emerald-900 dark:text-emerald-200'
        }`}>
          <div className="flex items-center gap-2 text-xs sm:text-sm font-black">
            <Clock className="w-4 h-4 sm:w-5 sm:h-5 text-emerald-600 dark:text-emerald-400 shrink-0" />
            <span>
              مسار اليوم المعروض: <span className="underline decoration-2 decoration-emerald-500 text-emerald-700 dark:text-emerald-300 font-extrabold">{currentDay}</span>
            </span>
          </div>
          {routeDayInfo.isPast6PM ? (
            <span className="px-2 py-0.5 rounded-full text-[10px] sm:text-xs font-black bg-amber-500 text-slate-950 shadow-xs">
              مسار الغد (تحديث 6:00 م) 🌙
            </span>
          ) : (
            <span className="px-2 py-0.5 rounded-full text-[10px] sm:text-xs font-bold bg-emerald-600 text-white shadow-xs">
              مسار اليوم ☀️
            </span>
          )}
        </div>
      )}

      {/* Daily Route Coverage & Unvisited Reasons Report (replaces today summary below map) */}
      {(() => {
        const hideDelegateNameCol =
          !isAdminOrDataEntryViewer ||
          Boolean(selectedDelegateFilter) ||
          delegateDailyRouteReasonSummary.length === 1;
        return (
          <section
            className={`rounded-2xl border overflow-hidden transition-colors shadow-sm ${
              isDarkMode
                ? 'bg-slate-900 border-slate-800 text-slate-100'
                : 'bg-white border-slate-200 text-slate-900'
            }`}
            dir="rtl"
          >
            <div
              className={`flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 sm:px-4 border-b ${
                isDarkMode ? 'border-slate-800 bg-slate-900' : 'border-slate-100 bg-slate-50/70'
              }`}
            >
              <div className="flex items-center gap-2 min-w-0">
                <div
                  className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
                    isDarkMode
                      ? 'bg-emerald-500/15 text-emerald-400'
                      : 'bg-emerald-50 text-emerald-700'
                  }`}
                >
                  <Users className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white truncate">
                    تقرير تغطية المسار والفواتير وأسباب عدم الزيارة
                  </h3>
                  <div className="flex items-center gap-1.5 text-[10.5px] font-medium text-slate-500 dark:text-slate-400">
                    <span>{routeDayInfo.todayDayName}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums" dir="ltr">
                      {baghdadStatus.todayBaghdad || formatEnglishDate(new Date())}
                    </span>
                    {!hideDelegateNameCol && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="tabular-nums">{delegateDailyRouteReasonSummary.length} مندوب</span>
                      </>
                    )}
                  </div>
                </div>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-[10px] sm:text-xs text-center border-collapse">
                <thead>
                  <tr
                    className={`font-bold leading-tight border-b ${
                      isDarkMode
                        ? 'bg-slate-800/80 text-slate-200 border-slate-700'
                        : 'bg-slate-100/80 text-slate-700 border-slate-200'
                    }`}
                  >
                    {!hideDelegateNameCol && (
                      <th className="py-2 px-1.5 sm:px-3 text-right">اسم المندوب</th>
                    )}
                    <th className="py-2 px-1 sm:px-2">
                      <span className="sm:hidden block">بالمسير</span>
                      <span className="hidden sm:inline">عدد المحلات في المسير</span>
                    </th>
                    <th className="py-2 px-1 sm:px-2">
                      <span className="sm:hidden block">الفواتير</span>
                      <span className="hidden sm:inline">عدد الفواتير اليوم</span>
                    </th>
                    <th className="py-2 px-1 sm:px-2">
                      <span className="sm:hidden block">غير مزارة</span>
                      <span className="sm:hidden block text-[8.5px] font-medium opacity-75">(بسبب)</span>
                      <span className="hidden sm:inline">المحلات غير المزارة اليوم (بسبب)</span>
                    </th>
                    <th className="py-2 px-1 sm:px-2">
                      <span className="sm:hidden block">المتبقية</span>
                      <span className="hidden sm:inline">المتبقية بعد الفواتير والسبب</span>
                    </th>
                  </tr>
                </thead>
                <tbody className={`divide-y ${isDarkMode ? 'divide-slate-800' : 'divide-slate-100'}`}>
                  {delegateDailyRouteReasonSummary.length === 0 ? (
                    <tr>
                      <td
                        colSpan={hideDelegateNameCol ? 4 : 5}
                        className="py-5 px-3 text-xs text-slate-500 dark:text-slate-400"
                      >
                        لا توجد بيانات مسير أو فواتير مسجلة لهذا اليوم حتى الآن.
                      </td>
                    </tr>
                  ) : (
                    delegateDailyRouteReasonSummary.map((row) => {
                      const isSelected = selectedDelegateFilter === row.name;
                      const isAllClear = row.remainingAfterAll === 0 && row.routeCount > 0;
                      return (
                        <tr
                          key={row.name}
                          onClick={() => {
                            if (!isAdminOrDataEntryViewer) return;
                            setSelectedDelegateFilter((prev) => (prev === row.name ? null : row.name));
                          }}
                          className={`transition-colors ${
                            isAdminOrDataEntryViewer ? 'cursor-pointer' : ''
                          } ${
                            isSelected
                              ? isDarkMode
                                ? 'bg-emerald-950/40'
                                : 'bg-emerald-50/90'
                              : isDarkMode
                              ? 'hover:bg-slate-800/50'
                              : 'hover:bg-slate-50'
                          }`}
                        >
                          {!hideDelegateNameCol && (
                            <td className="py-2 px-1.5 sm:px-3 text-right font-bold text-slate-900 dark:text-white leading-tight max-w-[110px] sm:max-w-none">
                              <span className="break-words">{row.name}</span>
                            </td>
                          )}
                          <td className="py-2 px-1 sm:px-2 font-mono tabular-nums font-bold text-slate-700 dark:text-slate-200 whitespace-nowrap">
                            {row.routeCount}
                          </td>
                          <td
                            className={`py-2 px-1 sm:px-2 font-mono tabular-nums font-bold whitespace-nowrap ${
                              row.invoicesToday > 0
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : 'text-rose-600 dark:text-rose-400'
                            }`}
                          >
                            {row.invoicesToday}
                          </td>
                          <td
                            className={`py-2 px-1 sm:px-2 font-mono tabular-nums font-bold whitespace-nowrap ${
                              row.unvisitedWithReasonCount > 0
                                ? 'text-amber-700 dark:text-amber-400'
                                : 'text-slate-400 dark:text-slate-500'
                            }`}
                          >
                            {row.unvisitedWithReasonCount}
                          </td>
                          <td className="py-2 px-1 sm:px-2 font-mono tabular-nums font-bold whitespace-nowrap">
                            {isAllClear ? (
                              <span className="inline-flex items-center justify-center gap-0.5 text-emerald-700 dark:text-emerald-400">
                                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                                <span>0</span>
                              </span>
                            ) : (
                              <span
                                className={
                                  row.remainingAfterAll > 0
                                    ? 'text-rose-600 dark:text-rose-400'
                                    : 'text-slate-500 dark:text-slate-400'
                                }
                              >
                                {row.remainingAfterAll}
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}

                  {delegateDailyRouteReasonSummary.length > 1 && (
                    <tr
                      className={`font-black border-t-2 ${
                        isDarkMode
                          ? 'bg-slate-950 text-emerald-300 border-emerald-500/40'
                          : 'bg-emerald-50/90 text-emerald-900 border-emerald-300'
                      }`}
                    >
                      {!hideDelegateNameCol && (
                        <td className="py-2 px-1.5 sm:px-3 text-right">الإجمالي</td>
                      )}
                      <td className="py-2 px-1 sm:px-2 font-mono tabular-nums whitespace-nowrap">
                        {delegateDailyRouteReasonTotals.routeCount}
                      </td>
                      <td className="py-2 px-1 sm:px-2 font-mono tabular-nums whitespace-nowrap">
                        {delegateDailyRouteReasonTotals.invoicesToday}
                      </td>
                      <td className="py-2 px-1 sm:px-2 font-mono tabular-nums whitespace-nowrap text-amber-700 dark:text-amber-400">
                        {delegateDailyRouteReasonTotals.unvisitedWithReasonCount}
                      </td>
                      <td
                        className={`py-2 px-1 sm:px-2 font-mono tabular-nums whitespace-nowrap ${
                          delegateDailyRouteReasonTotals.remainingAfterAll > 0
                            ? 'text-rose-600 dark:text-rose-400'
                            : 'text-emerald-700 dark:text-emerald-400'
                        }`}
                      >
                        {delegateDailyRouteReasonTotals.remainingAfterAll}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
        );
      })()}

      {isAdminOrDataEntryViewer ? (
        <AdminUnifiedRoutesSection
          isDarkMode={isDarkMode}
          isStrictAdmin={isStrictAdmin}
          isAdminUser={isAdminUser}
          isDataEntry={isDataEntry}
          routesLoaded={routesLoaded}
          unifiedFilteredRoutes={unifiedFilteredRoutes}
          groupedUnifiedRoutesByDay={groupedUnifiedRoutesByDay}
          unifiedStats={unifiedStats}
          duplicateLocationsCount={duplicateLocationsCount}
          displayLimit={displayLimit}
          onLoadMore={() => setDisplayLimit((l) => l + 30)}
          onShowAll={() => setDisplayLimit(unifiedFilteredRoutes.length)}
          searchQuery={searchQuery}
          setSearchQuery={setSearchQuery}
          routeFilterType={routeFilterType}
          setRouteFilterType={setRouteFilterType}
          customerTypeCounts={customerTypeCounts}
          routeFilterDay={routeFilterDay}
          setRouteFilterDay={setRouteFilterDay}
          dayCounts={dayCounts}
          routeFilterDelegate={routeFilterDelegate}
          setRouteFilterDelegate={setRouteFilterDelegate}
          allAvailableDelegates={allAvailableDelegates}
          delegateCounts={delegateCounts}
          excelLocFilter={excelLocFilter}
          setExcelLocFilter={setExcelLocFilter}
          showDuplicateShopLocationsOnly={showDuplicateShopLocationsOnly}
          setShowDuplicateShopLocationsOnly={setShowDuplicateShopLocationsOnly}
          selectedRowId={selectedRowId}
          togglingExemptRouteId={togglingExemptRouteId}
          editingLocationRouteId={editingLocationRouteId}
          editingLocationInput={editingLocationInput}
          isSavingInlineLocation={isSavingInlineLocation}
          confirmDeleteLocationRouteId={confirmDeleteLocationRouteId}
          deletingLocationRouteId={deletingLocationRouteId}
          copiedCoordKey={copiedCoordKey}
          isUploadingLocationsExcel={isUploadingLocationsExcel}
          customerNotesCountMap={customerNotesCountMap}
          getCustomerSalesSummary={getCustomerSalesSummary}
          isRouteUnsuccessfulToday={isRouteUnsuccessfulToday}
          getCustomerDebtBlockStatus={getCustomerDebtBlockStatus}
          getCustomerPhone={getCustomerPhone}
          getSavedLocationForRoute={getSavedLocationForRoute}
          getDuplicatePeersForRoute={getDuplicatePeersForRoute}
          onRowClick={handleRowClick}
          onOrderClick={handleOrderClick}
          onOpenShiftModal={handleOpenShiftModal}
          onRevertRouteShift={handleRevertRouteShift}
          onToggleLocationExemption={handleToggleLocationExemption}
          onDownloadFilteredRoutes={handleDownloadFilteredRoutes}
          onExportShopLocationsExcel={handleExportShopLocationsExcel}
          onDownloadRoutesTemplate={handleDownloadRoutesTemplate}
          onUploadShopLocationsExcel={handleUploadShopLocationsExcel}
          onUploadRoutes={handleUploadRoutes}
          onCopyCoords={handleCopyCoords}
          onStartInlineEdit={(routeId, currentLoc) => {
            setConfirmDeleteLocationRouteId(null);
            setEditingLocationRouteId(routeId);
            setEditingLocationInput(currentLoc);
          }}
          onChangeInlineInput={setEditingLocationInput}
          onCancelInlineEdit={() => {
            setEditingLocationRouteId(null);
            setEditingLocationInput('');
          }}
          onSaveInlineLocation={handleSaveInlineLocation}
          onOpenLocationModal={(r, savedLoc) => handleProceedToShopLocation(r, savedLoc)}
          onRequestDeleteLocation={(routeId) => setConfirmDeleteLocationRouteId(routeId)}
          onCancelDeleteLocation={() => setConfirmDeleteLocationRouteId(null)}
          onConfirmDeleteLocation={async (r, savedLoc) => {
            if (r._standaloneSavedLoc) {
              await handleDeleteSavedShopLocation(r._standaloneSavedLoc);
              setConfirmDeleteLocationRouteId(null);
            } else if (savedLoc && !r.id) {
              await handleDeleteSavedShopLocation(savedLoc);
              setConfirmDeleteLocationRouteId(null);
            } else {
              await handleDeleteInlineLocation(r);
            }
          }}
          getPendingInvoiceCaptureForRoute={getPendingInvoiceCaptureForRoute}
          reviewingCaptureId={reviewingCaptureId}
          onReviewPendingCapture={handleReviewPendingInvoiceCapture}
        />
      ) : (
        <>
          {/* Delegate Search and Option Pill Filters */}
          <div className={`p-3 sm:p-4 rounded-2xl border space-y-3 shadow-xs ${isDarkMode ? 'bg-slate-800/90 border-slate-700' : 'bg-white border-slate-200'}`}>
        {/* Search Input */}
        <div className="relative">
          <Search className="absolute right-3 top-2.5 w-4 h-4 text-slate-400 pointer-events-none" />
          <input 
            type="text" 
            value={searchQuery} 
            onChange={e => setSearchQuery(e.target.value)} 
            placeholder="بحث عن زبون (الاسم، الكود، العنوان، الهاتف، المسار)..." 
            className={`w-full pr-9 pl-8 p-2 rounded-xl border text-xs font-bold transition-all ${isDarkMode ? 'bg-slate-900 border-slate-700 text-white' : 'bg-slate-50 border-slate-300 text-slate-900'}`}
          />
          {searchQuery && (
            <button 
              type="button" 
              onClick={() => setSearchQuery('')} 
              className="absolute left-2.5 top-2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 text-sm font-bold p-0.5 cursor-pointer"
              title="مسح البحث"
            >
              ✕
            </button>
          )}
        </div>

        {/* Customer Type Filter Options (نوع الزبون) */}
        <div className="space-y-1">
          <div className="text-[11px] font-black text-slate-600 dark:text-slate-200 flex items-center gap-1.5">
            <Users className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
            <span>نوع الزبون:</span>
          </div>
          <div className="flex items-center gap-2 overflow-x-auto pb-1 scrollbar-none">
            {/* All Option */}
            <button
              type="button"
              onClick={() => setRouteFilterType('')}
              className={`px-3 py-1.5 rounded-xl text-xs font-black transition-all cursor-pointer flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
                !routeFilterType
                  ? 'bg-emerald-600 text-white shadow-md shadow-emerald-600/30 border border-emerald-500'
                  : isDarkMode
                  ? 'bg-slate-900 text-slate-100 hover:bg-slate-700 border border-slate-600'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200 border border-slate-200'
              }`}
            >
              <span>الكل</span>
              <span className={`px-1.5 py-0.2 rounded-full text-[10px] font-mono font-black ${
                !routeFilterType ? 'bg-emerald-700 text-white' : 'bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-100'
              }`}>
                {customerTypeCounts.all}
              </span>
            </button>

            {/* Mifrad (مفرد) Option */}
            <button
              type="button"
              onClick={() => setRouteFilterType('مفرد')}
              className={`px-3 py-1.5 rounded-xl text-xs font-black transition-all cursor-pointer flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
                routeFilterType === 'مفرد'
                  ? 'bg-emerald-600 text-white shadow-md shadow-emerald-600/30 border border-emerald-500'
                  : isDarkMode
                  ? 'bg-slate-900 text-slate-100 hover:bg-slate-700 border border-slate-600'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200 border border-slate-200'
              }`}
            >
              <span>مفرد</span>
              <span className={`px-1.5 py-0.2 rounded-full text-[10px] font-mono font-black ${
                routeFilterType === 'مفرد' ? 'bg-emerald-700 text-white' : 'bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-100'
              }`}>
                {customerTypeCounts.mifrad}
              </span>
            </button>

            {/* Jumla (جملة) Option */}
            <button
              type="button"
              onClick={() => setRouteFilterType('جملة')}
              className={`px-3 py-1.5 rounded-xl text-xs font-black transition-all cursor-pointer flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
                routeFilterType === 'جملة'
                  ? 'bg-emerald-600 text-white shadow-md shadow-emerald-600/30 border border-emerald-500'
                  : isDarkMode
                  ? 'bg-slate-900 text-slate-100 hover:bg-slate-700 border border-slate-600'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200 border border-slate-200'
              }`}
            >
              <span>جملة</span>
              <span className={`px-1.5 py-0.2 rounded-full text-[10px] font-mono font-black ${
                routeFilterType === 'جملة' ? 'bg-emerald-700 text-white' : 'bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-100'
              }`}>
                {customerTypeCounts.jumla}
              </span>
            </button>
          </div>
        </div>

        {/* Days Option Pills (الأيام) for Admin/DataEntry */}
        {(currentUser?.isAdmin || isDataEntry) && (
          <div className="space-y-1 pt-1.5 border-t border-slate-200/60 dark:border-slate-700/80">
            <div className="text-[11px] font-black text-slate-600 dark:text-slate-200 flex items-center gap-1.5">
              <Calendar className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400" />
              <span>اليوم / المسار:</span>
            </div>
            <div className="flex items-center gap-1.5 overflow-x-auto pb-1 scrollbar-none">
              {['', 'السبت', 'الأحد', 'الاثنين', 'الثلاثاء', 'الاربعاء', 'الخميس'].map((day) => {
                const isSelected = routeFilterDay === day;
                const label = day || 'كل الأيام';
                const count = dayCounts[day] || 0;
                return (
                  <button
                    key={day || 'all-days-pill'}
                    type="button"
                    onClick={() => setRouteFilterDay(day)}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer whitespace-nowrap shrink-0 flex items-center gap-1.5 ${
                      isSelected
                        ? 'bg-teal-600 text-white font-black shadow-md shadow-teal-600/20 border border-teal-500'
                        : isDarkMode
                        ? 'bg-slate-900 text-slate-100 hover:bg-slate-700 border border-slate-600'
                        : 'bg-slate-100 text-slate-700 hover:bg-slate-200 border border-slate-200'
                    }`}
                  >
                    <span>{label}</span>
                    <span className={`px-1.5 py-0.2 rounded-full text-[10px] font-mono font-black ${
                      isSelected ? 'bg-teal-700 text-white' : 'bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                    }`}>
                      {count}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Delegate Option Pills (المندوبين) for Admin/DataEntry */}
        {(currentUser?.isAdmin || isDataEntry) && (
          <div className="space-y-1 pt-1.5 border-t border-slate-200/60 dark:border-slate-700/60">
            <div className="text-[11px] font-black text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
              <User className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
              <span>المندوب:</span>
            </div>
            <div className="flex items-center gap-1.5 overflow-x-auto pb-1 scrollbar-none">
              <button
                type="button"
                onClick={() => setRouteFilterDelegate('')}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer whitespace-nowrap shrink-0 flex items-center gap-1.5 ${
                  !routeFilterDelegate
                    ? 'bg-blue-600 text-white font-black shadow-md shadow-blue-600/20'
                    : isDarkMode
                    ? 'bg-slate-900 text-slate-300 hover:bg-slate-700 border border-slate-700'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200 border border-slate-200'
                }`}
              >
                <span>كل المندوبين</span>
                <span className={`px-1.5 py-0.2 rounded-full text-[10px] font-mono font-black ${
                  !routeFilterDelegate ? 'bg-blue-700 text-white' : 'bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                }`}>
                  {delegateCounts[''] || 0}
                </span>
              </button>

              {allAvailableDelegates.map((d) => {
                const isSelected = routeFilterDelegate === d.value || routeFilterDelegate === d.key;
                const count = delegateCounts[d.value] ?? delegateCounts[d.key] ?? 0;
                return (
                  <button
                    key={d.key}
                    type="button"
                    onClick={() => setRouteFilterDelegate(d.value)}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer whitespace-nowrap shrink-0 flex items-center gap-1.5 ${
                      isSelected
                        ? 'bg-blue-600 text-white font-black shadow-md shadow-blue-600/20'
                        : isDarkMode
                        ? 'bg-slate-900 text-slate-300 hover:bg-slate-700 border border-slate-700'
                        : 'bg-slate-100 text-slate-700 hover:bg-slate-200 border border-slate-200'
                    }`}
                  >
                    <span>{d.value}</span>
                    <span className={`px-1.5 py-0.2 rounded-full text-[10px] font-mono font-black ${
                      isSelected ? 'bg-blue-700 text-white' : 'bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                    }`}>
                      {count}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {searchQuery.trim() && (
          <div className="flex items-center justify-between text-[11px] font-bold text-emerald-600 dark:text-emerald-400 px-1 pt-1">
            <span>نتائج البحث: تم العثور على {finalRoutes.length} زبون</span>
            <button 
              type="button" 
              onClick={() => setSearchQuery('')}
              className="text-slate-500 hover:text-slate-700 dark:hover:text-slate-300 underline cursor-pointer"
            >
              إلغاء البحث
            </button>
          </div>
        )}
      </div>
      
      {/* Mobile Zero-Horizontal-Scroll View */}
      <div className="md:hidden space-y-2">
        {!routesLoaded ? (
          Array.from({ length: 4 }).map((_, i) => (
            <div key={`mobile-route-skeleton-${i}`} className="animate-pulse p-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 space-y-1.5">
              <div className="h-4 w-1/3 bg-slate-200 dark:bg-slate-800 rounded" />
              <div className="h-4 w-2/3 bg-slate-200 dark:bg-slate-800 rounded" />
              <div className="h-3 w-full bg-slate-200 dark:bg-slate-800 rounded" />
            </div>
          ))
        ) : finalRoutes.length === 0 ? (
          <div className="text-center py-6 px-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-500 font-bold text-xs">
            {searchQuery.trim() ? (
              <div className="flex flex-col items-center justify-center gap-2">
                <Search className="w-8 h-8 text-slate-400" />
                <span>لا توجد نتائج مطابقة لبحثك عن "{searchQuery}"</span>
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="text-emerald-600 hover:underline text-xs"
                >
                  مسح البحث وعرض الكل
                </button>
              </div>
            ) : (
              'لا توجد محلات مجدولة لهذا اليوم.'
            )}
          </div>
        ) : (
          groupedRoutesByDay.map(([day, dayRoutes]) => (
            <div key={`mobile-day-${day}`} className="rounded-xl border border-slate-300 dark:border-slate-700 overflow-hidden">
              <div className={`px-3 py-1 font-black text-xs border-b border-slate-300 dark:border-slate-700 ${isDarkMode ? 'bg-slate-800 text-emerald-400' : 'bg-slate-100 text-emerald-700'}`}>
                {day}
              </div>
              <div className={`p-1.5 space-y-1.5 ${isDarkMode ? 'bg-slate-950/60 text-slate-300' : 'bg-slate-100/70 text-slate-700'}`}>
                {dayRoutes.map(r => {
                  const cCode = String(r.customerCode ?? '').trim();
                  const summary = getCustomerSalesSummary(r);
                  const visitedBySale = Boolean(summary?.visitedToday);
                  const unsuccessfulToday = !visitedBySale && isRouteUnsuccessfulToday(r);
                  const totalWeightToday = summary?.totalWeightToday || 0;
                  const rowDebtStatus = getCustomerDebtBlockStatus(r.customerCode, r.customerName);
                  const isDebtLocked = !isStrictAdmin && rowDebtStatus.isInvoiceBlocked;
                  const isCustomerInDebtTable = Boolean(rowDebtStatus.hasDebt && !rowDebtStatus.isUnlocked);
                  const phone = getCustomerPhone(r);
                  const savedLocForCard = getSavedLocationForRoute(r);
                  const { latitude: shopLat, longitude: shopLng } = resolveRouteCoordinatesWithCache(
                    r,
                    cachedShopCoordsMap
                  );
                  const effectiveShopLat = shopLat ?? (savedLocForCard ? savedLocForCard.latitude : null);
                  const effectiveShopLng = shopLng ?? (savedLocForCard ? savedLocForCard.longitude : null);
                  const hasShopCoordinates =
                    effectiveShopLat !== null &&
                    effectiveShopLng !== null &&
                    Number.isFinite(Number(effectiveShopLat)) &&
                    Number.isFinite(Number(effectiveShopLng));
                  const distanceFromRepMeters =
                    hasShopCoordinates &&
                    repLiveCoords &&
                    Number.isFinite(repLiveCoords.latitude) &&
                    Number.isFinite(repLiveCoords.longitude)
                      ? Math.round(
                          calculateHaversineDistanceMeters(
                            repLiveCoords.latitude,
                            repLiveCoords.longitude,
                            Number(effectiveShopLat),
                            Number(effectiveShopLng)
                          )
                        )
                      : null;

                  return (
                    <div
                      key={`mobile-card-${r.id}`}
                      onClick={() => handleRowClick(r)}
                      className={`group relative rounded-xl border p-1.5 shadow-2xs cursor-pointer transition-all space-y-0.5 ${
                        visitedBySale
                          ? (isDarkMode ? 'bg-emerald-900/75 border-emerald-500' : 'bg-emerald-200 border-emerald-600')
                          : isCustomerInDebtTable
                          ? (isDarkMode ? 'bg-rose-950/45 border-rose-700/60' : 'bg-red-50/90 border-red-300')
                          : unsuccessfulToday
                          ? (isDarkMode ? 'bg-amber-950/40 border-amber-700/60' : 'bg-amber-50/90 border-amber-300')
                          : selectedRowId === r.id
                          ? 'bg-red-100 border-red-400 font-black'
                          : (isDarkMode ? 'bg-slate-900 border-slate-700/80 hover:border-slate-600' : 'bg-white border-slate-200 hover:border-slate-300')
                      }`}
                    >
                      {/* Row 1: Customer Name, Code & Invoice Button */}
                      <div className="flex items-center justify-between gap-1.5 min-h-[22px]">
                        <div className="flex items-center gap-1 min-w-0 flex-1">
                          <span className="inline-flex items-center justify-center px-1 py-0.2 rounded bg-slate-100 dark:bg-slate-800 font-mono text-[10px] font-black text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700 shrink-0">
                            {r.customerCode}
                          </span>
                          <span className="text-[11.5px] font-black text-slate-900 dark:text-white tracking-wide truncate">
                            {r.customerName}
                          </span>
                          {isDebtLocked ? (
                            <span className="text-[9px] font-black bg-rose-500/15 text-rose-700 dark:text-rose-300 px-1 py-0.2 rounded border border-rose-500/30 shrink-0">
                              ممنوع (دين)
                            </span>
                          ) : rowDebtStatus.hasDebt && rowDebtStatus.isUnlocked ? (
                            <span className="text-[9px] font-black bg-amber-500/15 text-amber-700 dark:text-amber-300 px-1 py-0.2 rounded border border-amber-500/30 shrink-0">
                              طلب (مفتوح)
                            </span>
                          ) : null}
                        </div>

                        {!visitedBySale && (isAdminUser || !hasShopCoordinates || isRouteLocationExempt(r)) && canCreateInvoiceOnMap(r) && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleOrderClick(r);
                            }}
                            className="shrink-0 inline-flex items-center justify-center gap-1 px-2 py-0.5 rounded bg-emerald-600 hover:bg-emerald-500 active:scale-95 text-white text-[10px] font-black whitespace-nowrap shadow-xs cursor-pointer transition-all"
                            title="خيارات الفاتورة والملاحظة"
                          >
                            <ShoppingBag className="w-2.5 h-2.5 shrink-0" />
                            <span>فاتورة</span>
                          </button>
                        )}
                      </div>

                      {/* Row 2: Address Bar opposite Distance / Add Location + Note Icon */}
                      <div className="flex items-center justify-between gap-1.5 min-h-[20px]">
                        <div className="flex items-center gap-1 min-w-0 flex-1 text-[9.5px] font-medium text-slate-600 dark:text-slate-300 leading-tight">
                          {r.customerAddress && (
                            <>
                              <MapPin className="w-2.5 h-2.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                              <span className="truncate">{r.customerAddress}</span>
                            </>
                          )}
                        </div>

                        <div className="shrink-0 flex items-center gap-1">
                          {hasShopCoordinates ? (
                            <div
                              onClick={(e) => {
                                if (distanceFromRepMeters === null && isFieldRep) {
                                  e.stopPropagation();
                                  requestGeolocationFromUserGesture();
                                  if (typeof window !== 'undefined') {
                                    window.dispatchEvent(new CustomEvent(REP_GPS_FORCE_SYNC_EVENT));
                                  }
                                }
                              }}
                              className={`inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded border text-[9.5px] font-black tabular-nums shadow-2xs whitespace-nowrap ${
                                distanceFromRepMeters !== null
                                  ? distanceFromRepMeters <= geofenceRadiusMeters
                                    ? isDarkMode
                                      ? 'bg-emerald-950/70 border-emerald-700 text-emerald-300'
                                      : 'bg-emerald-100 border-emerald-400 text-emerald-800'
                                    : isDarkMode
                                    ? 'bg-sky-950/70 border-sky-700 text-sky-300'
                                    : 'bg-sky-50 border-sky-300 text-sky-800'
                                  : isDarkMode
                                  ? 'bg-slate-800 border-slate-600 text-slate-300'
                                  : 'bg-slate-100 border-slate-300 text-slate-600'
                              }`}
                              title={
                                distanceFromRepMeters !== null
                                  ? `المسافة عن موقع المندوب الحالي: ${distanceFromRepMeters} متر`
                                  : 'المسافة بالأمتار عن موقع المندوب الحالي (بانتظار إشارة GPS)'
                              }
                            >
                              <Navigation className="w-2.5 h-2.5 shrink-0" />
                              <span className="font-mono" dir="ltr">
                                {distanceFromRepMeters !== null ? distanceFromRepMeters.toLocaleString('en-US') : '--'}
                              </span>
                              <span>متر</span>
                            </div>
                          ) : isFieldRep ? (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleProceedToShopLocation(r, savedLocForCard);
                              }}
                              className="inline-flex items-center gap-1 px-1.5 py-0.2 rounded bg-teal-600 hover:bg-teal-500 active:scale-95 text-white text-[9.5px] font-black whitespace-nowrap shadow-xs cursor-pointer transition-all"
                              title="تحديد وحفظ موقع المحل"
                            >
                              <MapPin className="w-2.5 h-2.5 shrink-0" />
                              <span>أضف موقع</span>
                            </button>
                          ) : null}

                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleNoteClick(r);
                            }}
                            className="inline-flex items-center justify-center w-6 h-[20px] rounded bg-blue-600 hover:bg-blue-500 active:scale-95 text-white shadow-xs cursor-pointer transition-all shrink-0"
                            title="تسجيل ملاحظة للزبون"
                            aria-label="تسجيل ملاحظة للزبون"
                          >
                            <FileText className="w-3 h-3 shrink-0" />
                          </button>
                        </div>
                      </div>

                      {/* Bottom Footer Bar: Route Path, Type, Phone, Weight, Delegate, Status */}
                      <div className="flex items-center justify-between gap-1 pt-1 border-t border-slate-200/60 dark:border-slate-800 text-[10px] font-bold text-slate-600 dark:text-slate-300 flex-wrap">
                        <div className="flex items-center gap-1 flex-wrap">
                          {isRouteOverrideActive(r) ? (
                            <span className="px-1 py-0.2 rounded bg-amber-500/15 text-amber-800 dark:text-amber-200 border border-amber-500/30 inline-flex items-center gap-1 text-[9px] font-black">
                              <Clock className="w-2.5 h-2.5 text-amber-500" />
                              <span>مؤقت: {r.tempAssignedDay}</span>
                              {(currentUser?.isAdmin || currentUser?.name === 'الأدمن') && !isDataEntry && (
                                <button
                                  type="button"
                                  onClick={(e) => handleRevertRouteShift(r, e)}
                                  className="text-rose-600 dark:text-rose-400 hover:underline font-black mr-0.5 cursor-pointer"
                                >
                                  إلغاء
                                </button>
                              )}
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-1 py-0.2 rounded bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-[9.5px] font-black">
                              <span>{r.path}</span>
                              {(currentUser?.isAdmin || currentUser?.name === 'الأدمن') && !isDataEntry && (
                                <div className="flex items-center gap-0.5 mr-0.5 border-r border-slate-300 dark:border-slate-600 pr-0.5">
                                  <button
                                    type="button"
                                    onClick={(e) => handleOpenShiftModal(r, e)}
                                    className="p-0.5 rounded hover:bg-amber-100 dark:hover:bg-amber-900/50 text-amber-600 dark:text-amber-400 cursor-pointer"
                                    title="تحويل مسار هذا المحل مؤقتاً ليوم آخر حتى 9:00 مساءً"
                                  >
                                    <Calendar className="w-2.5 h-2.5" />
                                  </button>
                                  <button
                                    type="button"
                                    disabled={togglingExemptRouteId === r.id}
                                    onClick={(e) => handleToggleLocationExemption(r, e)}
                                    className={`p-0.5 rounded transition-all cursor-pointer disabled:opacity-50 ${
                                      isStandaloneLocationExemptActive(r)
                                        ? 'bg-indigo-600 text-white hover:bg-indigo-500 shadow-2xs'
                                        : 'hover:bg-indigo-100 dark:hover:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400'
                                    }`}
                                    title={
                                      isStandaloneLocationExemptActive(r)
                                        ? 'إلغاء استثناء الموقع والمسافة لهذا المحل'
                                        : 'استثناء المحل الحالي للمندوب من شرط الموقع والمسافة وإدخال الفاتورة حتى 9:00 مساءً'
                                    }
                                  >
                                    {togglingExemptRouteId === r.id ? (
                                      <Loader2 className="w-2.5 h-2.5 animate-spin" />
                                    ) : (
                                      <Unlock className="w-2.5 h-2.5" />
                                    )}
                                  </button>
                                </div>
                              )}
                            </span>
                          )}

                          {isRouteLocationExempt(r) && (
                            <span className="inline-flex items-center gap-0.5 px-1 py-0.2 rounded bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border border-indigo-400/30 text-[9px] font-black">
                              <Unlock className="w-2.5 h-2.5 shrink-0" />
                              <span>مستثنى</span>
                            </span>
                          )}

                          <span className="px-1 py-0.2 rounded bg-slate-100 dark:bg-slate-800 text-[9.5px] font-bold border border-slate-200 dark:border-slate-700">
                            {r.customerType}
                          </span>

                          {phone && (
                            <a
                              href={`tel:${phone}`}
                              onClick={(e) => e.stopPropagation()}
                              className="inline-flex items-center gap-0.5 font-mono text-[9.5px] font-black text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/60 px-1.5 py-0.2 rounded border border-emerald-300/70 dark:border-emerald-700/60 shrink-0"
                              dir="ltr"
                              title="رقم الزبون - اضغط للاتصال المباشر"
                            >
                              <Phone className="w-2.5 h-2.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                              <span className="font-mono">{phone}</span>
                            </a>
                          )}

                          {totalWeightToday > 0 && (
                            <span className="px-1 py-0.2 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 rounded text-[9.5px] font-black border border-emerald-500/30">
                              {totalWeightToday.toFixed(0)} كجم
                            </span>
                          )}

                          {unsuccessfulToday && (
                            <span className="inline-flex items-center gap-0.5 px-1 py-0.2 rounded text-[9px] font-black bg-amber-500/20 text-amber-800 dark:text-amber-300 border border-amber-500/40">
                              <AlertTriangle className="w-2.5 h-2.5" />
                              <span>غير ناجحة</span>
                            </span>
                          )}

                          {customerNotesCountMap.has(cCode) && (
                            <span className="inline-flex items-center gap-0.5 px-1 py-0.2 rounded text-[9px] font-black bg-blue-500/15 text-blue-700 dark:text-blue-300 border border-blue-500/30">
                              <FileText className="w-2.5 h-2.5 text-blue-600 dark:text-blue-400" />
                              <span>ملاحظة</span>
                            </span>
                          )}
                        </div>

                        <span className="font-extrabold text-slate-700 dark:text-slate-200 text-[10px] bg-slate-100 dark:bg-slate-800 px-1 py-0.2 rounded border border-slate-200 dark:border-slate-700">
                          {r.delegateName}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ))
        )}
      </div>

      {/* Desktop / Laptop Compact Table View */}
      <div className="hidden md:block overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-700">
        <table className="w-full table-auto text-[11px] lg:text-xs text-right">
          <thead className={`font-bold text-[11px] ${isDarkMode ? 'bg-slate-800 text-slate-300' : 'bg-slate-100 text-slate-700'}`}>
            <tr>
              <th className="px-1.5 py-2 border-b dark:border-slate-700 whitespace-nowrap">كود الزبون</th>
              <th className="px-1.5 py-2 border-b dark:border-slate-700">اسم ورقم الزبون</th>
              <th className="px-1.5 py-2 border-b dark:border-slate-700 min-w-[140px]">العنوان</th>
              <th className="px-1.5 py-2 border-b dark:border-slate-700 whitespace-nowrap">المسار</th>
              <th className="px-1.5 py-2 border-b dark:border-slate-700 whitespace-nowrap">النوع</th>
              <th className="px-1.5 py-2 border-b dark:border-slate-700 whitespace-nowrap">المندوب</th>
            </tr>
          </thead>
          <tbody className={`divide-y-2 ${isDarkMode ? 'divide-slate-700 bg-slate-900 text-slate-300' : 'divide-slate-300 bg-white text-slate-700'}`}>
            {!routesLoaded ? (
              // Skeleton Loader
              Array.from({ length: 5 }).map((_, i) => (
                <tr key={`route-skeleton-${i}`} className="animate-pulse">
                  <td className="px-3 py-4"><div className="h-4 bg-slate-200 dark:bg-slate-800 rounded"></div></td>
                  <td className="px-3 py-4"><div className="h-4 bg-slate-200 dark:bg-slate-800 rounded"></div></td>
                  <td className="px-3 py-4"><div className="h-4 bg-slate-200 dark:bg-slate-800 rounded"></div></td>
                  <td className="px-3 py-4"><div className="h-4 bg-slate-200 dark:bg-slate-800 rounded"></div></td>
                  <td className="px-3 py-4"><div className="h-4 bg-slate-200 dark:bg-slate-800 rounded"></div></td>
                  <td className="px-3 py-4"><div className="h-4 bg-slate-200 dark:bg-slate-800 rounded"></div></td>
                </tr>
              ))
            ) : finalRoutes.length === 0 ? (
              <tr>
                <td colSpan={6} className="text-center py-10 text-slate-500 font-bold">
                  {searchQuery.trim() ? (
                    <div className="flex flex-col items-center justify-center gap-2">
                      <Search className="w-8 h-8 text-slate-400" />
                      <span>لا توجد نتائج مطابقة لبحثك عن "{searchQuery}"</span>
                      <button 
                        type="button" 
                        onClick={() => setSearchQuery('')}
                        className="text-emerald-600 hover:underline text-xs"
                      >
                        مسح البحث وعرض الكل
                      </button>
                    </div>
                  ) : (
                    'لا توجد محلات مجدولة لهذا اليوم.'
                  )}
                </td>
              </tr>
            ) : (
              groupedRoutesByDay.map(([day, dayRoutes]) => (
                <React.Fragment key={day}>
                  <tr>
                    <td colSpan={6} className={`px-3 py-2 font-bold ${isDarkMode ? 'bg-slate-800 text-emerald-400' : 'bg-slate-100 text-emerald-700'}`}>
                      {day}
                    </td>
                  </tr>
                  {dayRoutes.map(r => {
                    const cCode = String(r.customerCode ?? '').trim();
                    const summary = getCustomerSalesSummary(r);
                    const visitedBySale = Boolean(summary?.visitedToday);
                    const unsuccessfulToday = !visitedBySale && isRouteUnsuccessfulToday(r);
                    const totalWeightToday = summary?.totalWeightToday || 0;
                    
                    const isPrivilegedUser = Boolean(currentUser?.isAdmin || isDataEntry);

                    const rowDebtStatus = getCustomerDebtBlockStatus(r.customerCode, r.customerName);
                    const isDebtLocked = !isStrictAdmin && rowDebtStatus.isInvoiceBlocked;
                    const isCustomerInDebtTable = Boolean(rowDebtStatus.hasDebt && !rowDebtStatus.isUnlocked);

                    const canOrder = !isDebtLocked && (isPrivilegedUser || !completedDelegates[r.delegateName || '']);

                    return (
                      <tr 
                        key={r.id} 
                        onClick={() => handleRowClick(r)}
                        className={`cursor-pointer transition-all ${
                          visitedBySale
                            ? (isDarkMode ? 'bg-emerald-900/75' : 'bg-emerald-200')
                            : isCustomerInDebtTable
                            ? (isDarkMode ? 'bg-rose-950/45 hover:bg-rose-900/55' : 'bg-red-100/85 hover:bg-red-100')
                            : unsuccessfulToday
                            ? (isDarkMode ? 'bg-amber-950/40' : 'bg-amber-50/90')
                            : selectedRowId === r.id
                            ? 'bg-red-100 font-black'
                            : `hover:${isDarkMode ? 'bg-slate-800' : 'bg-slate-50'}`
                        }`}
                      >
                        <td className={`px-1.5 py-1.5 whitespace-nowrap ${(isCustomerInDebtTable || selectedRowId === r.id) ? (isDarkMode ? 'text-red-300 font-black' : 'text-red-700 font-black') : ''}`}>
                          <div className="flex items-center gap-1">
                            <span className="font-mono text-[11px]">{r.customerCode}</span>
                            <button 
                              onClick={(e) => { e.stopPropagation(); handleOrderClick(r); }}
                              className="p-1 rounded-lg flex items-center font-extrabold transition-all active:scale-95 cursor-pointer hover:bg-slate-200 dark:hover:bg-slate-700 text-emerald-600 shrink-0"
                              title="إنشاء فاتورة / تسجيل ملاحظة"
                            >
                              <ShoppingBag className="w-3.5 h-3.5" />
                            </button>
                            {!visitedBySale && !isPrivilegedUser && isRouteLocationExempt(r) && canCreateInvoiceOnMap(r) && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleProceedToNewOrder(r);
                                }}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-600 hover:bg-emerald-500 active:scale-95 text-white text-[10px] font-black whitespace-nowrap shadow-2xs cursor-pointer transition-all shrink-0"
                                title="إنشاء فاتورة للمحل المستثنى"
                              >
                                <ShoppingBag className="w-3 h-3 shrink-0" />
                                <span>إنشاء فاتورة</span>
                              </button>
                            )}
                            {isDebtLocked ? (
                              <span 
                                className="text-[9px] font-black bg-rose-500/20 text-rose-700 dark:text-rose-300 px-1 py-0.5 rounded border border-rose-500/30 shrink-0"
                                title="ممنوع إنشاء فاتورة لذكر كود الزبون في جدول الديون (مستحق أو غير مستحق) - يمكنك النقر على الزر وتسجيل ملاحظات"
                              >
                                ممنوع (دين)
                              </span>
                            ) : rowDebtStatus.hasDebt && rowDebtStatus.isUnlocked ? (
                              <span
                                className="text-[9px] font-black bg-amber-500/20 text-amber-700 dark:text-amber-300 px-1 py-0.5 rounded border border-amber-500/30 shrink-0"
                                title="تم فتح إمكانية إنشاء الفاتورة لهذا الزبون من جدول الديون"
                              >
                                طلب (مفتوح)
                              </span>
                            ) : null}
                            {totalWeightToday > 0 && (
                              <span className="px-1 py-0.5 bg-amber-100 dark:bg-amber-900 text-amber-800 dark:text-amber-200 rounded text-[9px] font-black shrink-0">
                                {totalWeightToday.toFixed(0)} كجم
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="px-1.5 py-1.5 font-bold">
                          <div className="flex items-center gap-1 flex-wrap">
                            <span className="text-slate-900 dark:text-white font-black whitespace-normal break-words">{r.customerName}</span>
                            {unsuccessfulToday && (
                              <span
                                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[10px] font-black bg-amber-400 text-slate-950 border border-amber-500 shadow-2xs shrink-0"
                                title="تم توثيق زيارة غير ناجحة لهذا المحل اليوم"
                              >
                                <AlertTriangle className="w-3 h-3" />
                                <span>زيارة غير ناجحة</span>
                              </span>
                            )}
                            {customerNotesCountMap.has(cCode) && (
                              <span
                                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[9px] font-black bg-blue-100 dark:bg-blue-950 text-blue-700 dark:text-blue-300 border border-blue-300 dark:border-blue-800 shrink-0"
                                title={`ملاحظات مسجلة لهذا المحل: (${customerNotesCountMap.get(cCode)})`}
                              >
                                <FileText className="w-3 h-3 text-blue-600 dark:text-blue-400" />
                                <span>ملاحظة</span>
                              </span>
                            )}
                            {(() => {
                              const phone = getCustomerPhone(r);
                              if (!phone) return null;
                              return (
                                <a 
                                  href={`tel:${phone}`}
                                  onClick={(e) => e.stopPropagation()}
                                  className="inline-flex items-center gap-1 font-mono text-[10px] font-bold text-emerald-700 dark:text-emerald-300 hover:text-emerald-800 dark:hover:text-emerald-200 bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-950/60 dark:hover:bg-emerald-900/60 px-1.5 py-0.5 rounded-md border border-emerald-300 dark:border-emerald-700/60 shrink-0 transition-all shadow-2xs"
                                  title="رقم الزبون - اضغط للاتصال المباشر"
                                  dir="ltr"
                                >
                                  <Phone className="w-3 h-3 text-emerald-600 dark:text-emerald-400 shrink-0" />
                                  <span className="font-mono">{phone}</span>
                                </a>
                              );
                            })()}
                          </div>
                        </td>
                        <td className="px-1.5 py-1.5 min-w-[140px] max-w-[280px] whitespace-normal break-words leading-snug" title={r.customerAddress}>{r.customerAddress}</td>
                        <td className="px-1.5 py-1.5 whitespace-nowrap">
                          {isRouteOverrideActive(r) ? (
                            <div className="flex flex-col items-start gap-0.5">
                              <span
                                className="px-1.5 py-0.5 rounded-md text-[10px] font-black bg-amber-500/20 text-amber-800 dark:text-amber-200 border border-amber-500/40 flex items-center gap-1 shadow-2xs"
                                title={`مسار مؤقت حتى الساعة 9:00 مساءً مع استثناء الموقع والمسافة (اليوم الأصلي: ${r.originalPath || r.path})`}
                              >
                                <Clock className="w-3 h-3 text-amber-500 animate-spin shrink-0" />
                                <span>مؤقت: {r.tempAssignedDay}</span>
                              </span>
                              <span className="inline-flex items-center gap-1 px-1.5 py-0.2 rounded bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border border-indigo-400/40 text-[9px] font-black">
                                <Unlock className="w-2.5 h-2.5 shrink-0" />
                                <span>مستثنى موقع حتى 9 م</span>
                              </span>
                              <div className="flex items-center gap-1.5 text-[9px] text-slate-500 font-bold pr-0.5">
                                <span>الأصلي: {r.originalPath || r.path}</span>
                                {(currentUser?.isAdmin || currentUser?.name === 'الأدمن') && !isDataEntry && (
                                  <button
                                    type="button"
                                    onClick={(e) => handleRevertRouteShift(r, e)}
                                    className="text-rose-600 dark:text-rose-400 hover:underline font-black cursor-pointer"
                                    title="إلغاء التحويل المؤقت وإعادة المسار الأصلي فوراً"
                                  >
                                    إلغاء
                                  </button>
                                )}
                              </div>
                            </div>
                          ) : (
                            <div className="flex flex-col items-start gap-0.5">
                              <div className="flex items-center gap-1">
                                <span>{r.path}</span>
                                {(currentUser?.isAdmin || currentUser?.name === 'الأدمن') && !isDataEntry && (
                                  <>
                                    <button
                                      type="button"
                                      onClick={(e) => handleOpenShiftModal(r, e)}
                                      className="p-0.5 rounded hover:bg-amber-100 dark:hover:bg-amber-950/60 text-amber-600 dark:text-amber-400 transition-all cursor-pointer"
                                      title="تحويل مسار هذا المحل مؤقتاً ليوم آخر حتى 9:00 مساءً"
                                    >
                                      <Calendar className="w-3.5 h-3.5" />
                                    </button>
                                    <button
                                      type="button"
                                      disabled={togglingExemptRouteId === r.id}
                                      onClick={(e) => handleToggleLocationExemption(r, e)}
                                      className={`p-0.5 rounded transition-all cursor-pointer disabled:opacity-50 ${
                                        isStandaloneLocationExemptActive(r)
                                          ? 'bg-indigo-600 text-white hover:bg-indigo-500 shadow-2xs'
                                          : 'hover:bg-indigo-100 dark:hover:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400'
                                      }`}
                                      title={
                                        isStandaloneLocationExemptActive(r)
                                          ? 'إلغاء استثناء الموقع والمسافة لهذا المحل'
                                          : 'استثناء المحل الحالي للمندوب من شرط الموقع والمسافة وإدخال الفاتورة حتى 9:00 مساءً (للأدمن فقط)'
                                      }
                                      aria-label={
                                        isStandaloneLocationExemptActive(r)
                                          ? 'إلغاء استثناء الموقع'
                                          : 'استثناء الموقع'
                                      }
                                    >
                                      {togglingExemptRouteId === r.id ? (
                                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                      ) : (
                                        <Unlock className="w-3.5 h-3.5" />
                                      )}
                                    </button>
                                  </>
                                )}
                              </div>
                              {isStandaloneLocationExemptActive(r) && (
                                <span className="inline-flex items-center gap-1 px-1.5 py-0.2 rounded bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border border-indigo-400/40 text-[9px] font-black">
                                  <Unlock className="w-2.5 h-2.5 shrink-0" />
                                  <span>مستثنى موقع ومسافة حتى 9 م</span>
                                </span>
                              )}
                            </div>
                          )}
                        </td>
                        <td className="px-1.5 py-1.5 whitespace-nowrap">{r.customerType}</td>
                        <td className="px-1.5 py-1.5 whitespace-nowrap">{r.delegateName}</td>
                      </tr>
                    );
                  })}
                </React.Fragment>
              ))
            )}
          </tbody>
        </table>
      </div>
      {!searchQuery.trim() && displayLimit < finalRoutes.length && (
        <button
          onClick={() => setDisplayLimit(l => l + 20)}
          className="w-full p-3 text-center bg-emerald-100 dark:bg-emerald-900/30 text-emerald-800 dark:text-emerald-400 font-black text-xs rounded-xl"
        >
          عرض المزيد
        </button>
      )}
        </>
      )}



      {/* Debts Table rendered below */}
      <div className="mt-6">
        {renderDebtsTable()}
      </div>



      {/* Debt Details Modal */}
      {selectedDebt && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-md" onClick={() => setSelectedDebt(null)}>
          <div className="bg-white dark:bg-slate-900 rounded-2xl p-6 w-full max-w-md shadow-2xl border border-slate-200 dark:border-slate-700 space-y-4" onClick={e => e.stopPropagation()}>
            <h3 className="text-lg font-black text-amber-600 dark:text-amber-400 text-center">تفاصيل الدين</h3>
            <div className="space-y-3 text-sm">
                <p><span className="font-bold text-slate-500">اسم الزبون:</span> {selectedDebt.customerName}</p>
                <p><span className="font-bold text-slate-500">كود الزبون:</span> {selectedDebt.customerCode}</p>
                <p><span className="font-bold text-slate-500">تاريخ الفاتورة:</span> {selectedDebt.invoiceDate}</p>
                <p><span className="font-bold text-slate-500">تاريخ السداد:</span> {selectedDebt.paymentDueDate}</p>
                <p><span className="font-bold text-slate-500">المبلغ:</span> {formatDebtAmount(selectedDebt.amountDue)} د.ع</p>
                <div className="flex items-center justify-between p-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs border border-slate-200 dark:border-slate-700">
                  <span className="font-bold text-slate-600 dark:text-slate-400">حالة الاستحقاق (مستحقة):</span>
                  {(() => {
                    const payDateObj = parseDateToMidnight(selectedDebt.paymentDueDate);
                    if (!payDateObj) return <span className="font-mono font-bold text-slate-500">NT</span>;
                    const today = new Date();
                    today.setHours(0, 0, 0, 0);
                    const diff = Math.round((today.getTime() - payDateObj.getTime()) / (1000 * 3600 * 24));
                    if (today.getTime() >= payDateObj.getTime()) {
                      return <span className="font-black text-rose-600 dark:text-rose-400 font-mono">مستحقة ({diff} يوم)</span>;
                    }
                    const remaining = Math.round((payDateObj.getTime() - today.getTime()) / (1000 * 3600 * 24));
                    return <span className="font-bold text-slate-500 font-mono">غير مستحقة (NT) • باقي {remaining} يوم</span>;
                  })()}
                </div>
                <div className="p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800/60 text-[11px] font-bold text-rose-700 dark:text-rose-300 leading-relaxed">
                  يُمنع إنشاء فاتورة لهذا الزبون عند ذكر كوده في جدول الديون سواء كان الدين مستحقاً أو غير مستحق (بغض النظر عن حالة الاستحقاق).
                </div>
            </div>
            <div className="flex gap-2 pt-1">
                <button 
                    onClick={() => setSelectedDebt(null)}
                    className="flex-1 py-2 bg-slate-200 dark:bg-slate-800 hover:bg-slate-300 text-slate-800 dark:text-slate-200 font-bold rounded-xl transition-colors cursor-pointer"
                >
                    إغلاق
                </button>
                {currentUser?.isAdmin && (
                  <>
                    <button 
                        onClick={() => {
                            const target = selectedDebt;
                            setSelectedDebt(null);
                            handleOpenWhatsAppModal(target);
                        }}
                        className="flex-1 py-2 bg-emerald-600 hover:bg-emerald-500 text-white font-bold rounded-xl transition-colors cursor-pointer flex items-center justify-center gap-1.5"
                    >
                        <MessageCircle className="w-4 h-4" />
                        <span>واتساب</span>
                    </button>
                    <button 
                        onClick={() => {
                            const target = selectedDebt;
                            setSelectedDebt(null);
                            setPaymentModalDebt(target);
                            setPaymentAmountInput(target.amountDue.toString());
                        }}
                        className="flex-1 py-2 bg-indigo-600 hover:bg-indigo-500 text-white font-bold rounded-xl transition-colors cursor-pointer flex items-center justify-center gap-1.5"
                    >
                        <CreditCard className="w-4 h-4" />
                        <span>تسديد الدين</span>
                    </button>
                  </>
                )}
            </div>
          </div>
        </div>
      )}

      {/* Debt Settlement Modal (Centered with Blurred Backdrop) - Admin Only */}
      {paymentModalDebt && currentUser?.isAdmin && (
        <div 
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-md animate-in fade-in duration-200"
          onClick={() => !isProcessingPayment && setPaymentModalDebt(null)}
          dir="rtl"
        >
          <div 
            className={`w-full max-w-sm rounded-2xl p-6 shadow-2xl border text-center space-y-4 animate-in zoom-in-95 duration-200 ${
              isDarkMode ? 'bg-slate-900 border-emerald-500/40 text-white shadow-emerald-950/20' : 'bg-white border-emerald-200 text-slate-900 shadow-slate-300/50'
            }`}
            onClick={e => e.stopPropagation()}
          >
            {/* Header Icon */}
            <div className="w-14 h-14 mx-auto rounded-2xl bg-emerald-500/15 text-emerald-500 flex items-center justify-center shadow-inner border border-emerald-500/30">
              <CreditCard className="w-7 h-7" />
            </div>

            {/* Title & Customer Info */}
            <div className="space-y-1">
              <h3 className="text-base sm:text-lg font-black text-slate-900 dark:text-white">
                تسديد دين الزبون
              </h3>
              <p className="text-xs font-bold text-slate-500 dark:text-slate-400">
                {paymentModalDebt.customerName} ({paymentModalDebt.customerCode})
              </p>
            </div>

            {/* Input field */}
            <div className="space-y-1.5 text-right">
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300">
                أدخل المبلغ المطلوب تسديده:
              </label>
              <div className="relative">
                <input
                  type="number"
                  dir="ltr"
                  autoFocus
                  value={paymentAmountInput}
                  onChange={(e) => setPaymentAmountInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleSavePayment();
                    }
                  }}
                  className="w-full text-center text-xl font-black py-2.5 px-3 rounded-xl border border-emerald-500/50 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-500 transition-all shadow-inner"
                  placeholder="المبلغ المسدد..."
                />
              </div>

              {/* Sub-text: required amount and status */}
              <div className="text-center pt-1 space-y-0.5">
                <p className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
                  المبلغ المطلوب: <span className="font-black text-emerald-600 dark:text-emerald-400">{formatDebtAmount(paymentModalDebt.amountDue)} د.ع</span>
                </p>
                {(() => {
                  const val = parseFloat(paymentAmountInput) || 0;
                  if (val > 0 && val < paymentModalDebt.amountDue) {
                    return (
                      <p className="text-[10px] font-bold text-amber-600 dark:text-amber-400">
                        المتبقي في ذمة الزبون بعد التسديد: {formatDebtAmount(paymentModalDebt.amountDue - val)} د.ع
                      </p>
                    );
                  }
                  if (val >= paymentModalDebt.amountDue && val > 0) {
                    return (
                      <p className="text-[10px] font-bold text-emerald-500">
                        ✓ سيتم تسديد وإغلاق الدين بالكامل
                      </p>
                    );
                  }
                  return null;
                })()}
              </div>
            </div>

            {/* Action Buttons */}
            <div className="flex items-center gap-3 pt-2">
              <button
                type="button"
                disabled={isProcessingPayment}
                onClick={() => setPaymentModalDebt(null)}
                className={`flex-1 py-2.5 px-4 rounded-xl font-bold text-xs sm:text-sm border transition-all active:scale-95 cursor-pointer ${
                  isDarkMode 
                    ? 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-300' 
                    : 'bg-slate-100 hover:bg-slate-200 border-slate-300 text-slate-700'
                }`}
              >
                إلغاء
              </button>

              <button
                type="button"
                disabled={isProcessingPayment}
                onClick={handleSavePayment}
                className="flex-1 py-2.5 px-4 bg-emerald-600 hover:bg-emerald-500 active:scale-95 disabled:opacity-50 text-white rounded-xl font-black text-xs sm:text-sm shadow-lg shadow-emerald-600/30 flex items-center justify-center gap-1.5 transition-all cursor-pointer"
              >
                {isProcessingPayment ? (
                  <span>جاري الحفظ...</span>
                ) : (
                  <>
                    <Save className="w-4 h-4 shrink-0" />
                    <span>حفظ</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* WhatsApp Debt Alert to Delegate Modal - Admin Only */}
      {whatsappModalDebt && currentUser?.isAdmin && (
        <div 
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-md animate-in fade-in duration-200"
          onClick={() => setWhatsappModalDebt(null)}
          dir="rtl"
        >
          <div 
            className={`w-full max-w-md rounded-2xl p-6 shadow-2xl border text-center space-y-4 animate-in zoom-in-95 duration-200 ${
              isDarkMode ? 'bg-slate-900 border-emerald-500/40 text-white shadow-emerald-950/20' : 'bg-white border-emerald-200 text-slate-900 shadow-slate-300/50'
            }`}
            onClick={e => e.stopPropagation()}
          >
            {/* Header Icon */}
            <div className="w-14 h-14 mx-auto rounded-2xl bg-emerald-500/15 text-emerald-500 flex items-center justify-center shadow-inner border border-emerald-500/30">
              <MessageCircle className="w-7 h-7" />
            </div>

            {/* Title & Info */}
            <div className="space-y-1">
              <h3 className="text-base sm:text-lg font-black text-slate-900 dark:text-white">
                إرسال تنبيه دين للمندوب عبر واتساب
              </h3>
              <p className="text-xs font-bold text-slate-500 dark:text-slate-400">
                سيتم إرسال رسالة تنبيه مفصلة بالدين لمندوب الزبون للمتابعة والاستحصال
              </p>
            </div>

            {/* Summary Box */}
            <div className="text-right p-3 rounded-xl bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700/60 text-xs space-y-1.5">
              <div className="flex justify-between items-center">
                <span className="text-slate-500 dark:text-slate-400">المندوب المسؤول:</span>
                <span className="font-bold text-slate-800 dark:text-slate-200">
                  {resolveDebtDelegateName(whatsappModalDebt) || 'غير محدد'}
                </span>
              </div>
              <div className="flex justify-between items-center">
                <span className="text-slate-500 dark:text-slate-400">الزبون:</span>
                <span className="font-bold text-slate-800 dark:text-slate-200">
                  {whatsappModalDebt.customerName} ({whatsappModalDebt.customerCode})
                </span>
              </div>
              <div className="flex justify-between items-center">
                <span className="text-slate-500 dark:text-slate-400">المبلغ المستحق:</span>
                <span className="font-black text-rose-600 dark:text-rose-400">
                  {formatDebtAmount(whatsappModalDebt.amountDue)} د.ع
                </span>
              </div>
              <div className="flex justify-between items-center">
                <span className="text-slate-500 dark:text-slate-400">تاريخ السداد:</span>
                <span className="font-bold text-slate-800 dark:text-slate-200" dir="ltr">
                  {whatsappModalDebt.paymentDueDate}
                </span>
              </div>
            </div>

            {/* Phone Input field */}
            {(() => {
              const allKnown = [...delegateAccounts, ...DEFAULT_DELEGATE_ACCOUNTS_ENTITIES];
              const matchedAccount = allKnown.find(
                (acc) =>
                  (whatsappModalDebt.delegateCode && acc.delegateCode && String(acc.delegateCode).trim() === String(whatsappModalDebt.delegateCode).trim()) ||
                  (whatsappModalDebt.delegateName && acc.delegateName && normalizeArabic(acc.delegateName) === normalizeArabic(whatsappModalDebt.delegateName))
              );
              const isFixed = Boolean(getFixedDelegatePhone(whatsappModalDebt.delegateName, whatsappModalDebt.delegateCode, matchedAccount?.username));

              return (
                <div className="space-y-1.5 text-right">
                  <div className="flex items-center justify-between">
                    <label className="block text-xs font-bold text-slate-700 dark:text-slate-300">
                      رقم هاتف المندوب على واتساب:
                    </label>
                    {isFixed && (
                      <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-600 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-300 dark:border-emerald-800/60 px-2 py-0.5 rounded-full">
                        <span>🔒 رقم ثابت ومحفوظ</span>
                      </span>
                    )}
                  </div>
                  <div className="relative">
                    <input
                      type="tel"
                      dir="ltr"
                      autoFocus={!isFixed}
                      readOnly={isFixed}
                      value={delegatePhoneInput}
                      onChange={(e) => !isFixed && setDelegatePhoneInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleSendWhatsAppAlert();
                        }
                      }}
                      className={`w-full text-center text-base font-bold py-2 px-3 rounded-xl border ${
                        isFixed
                          ? 'border-emerald-500/60 bg-emerald-50/50 dark:bg-emerald-950/20 text-emerald-700 dark:text-emerald-300 select-all cursor-default'
                          : 'border-emerald-500/50 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-500'
                      } transition-all shadow-inner`}
                      placeholder="مثال: 07701234567 أو 9647701234567"
                    />
                  </div>
                  <p className="text-[10px] text-slate-500 dark:text-slate-400 text-center">
                    {isFixed
                      ? 'تم تثبيت وحفظ هذا الرقم للمندوب بصورة دائمة ومحمية من التغيير.'
                      : 'يمكن إدخال الرقم للإرسال المباشر، أو تركه فارغاً لاختيار المحادثة من واتساب مباشرة.'}
                  </p>
                </div>
              );
            })()}

            {/* Action Buttons */}
            <div className="flex items-center gap-3 pt-2">
              <button
                type="button"
                onClick={() => setWhatsappModalDebt(null)}
                className={`flex-1 py-2.5 px-4 rounded-xl font-bold text-xs sm:text-sm border transition-all active:scale-95 cursor-pointer ${
                  isDarkMode 
                    ? 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-300' 
                    : 'bg-slate-100 hover:bg-slate-200 border-slate-300 text-slate-700'
                }`}
              >
                إلغاء
              </button>

              <button
                type="button"
                onClick={handleSendWhatsAppAlert}
                className="flex-1 py-2.5 px-4 bg-emerald-600 hover:bg-emerald-500 active:scale-95 text-white rounded-xl font-black text-xs sm:text-sm shadow-lg shadow-emerald-600/30 flex items-center justify-center gap-1.5 transition-all cursor-pointer"
              >
                <MessageCircle className="w-4 h-4 shrink-0" />
                <span>إرسال واتساب</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Auto-Dismissing Overdue Debts Modal Alert */}
      {showOverdueAlertModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/60 backdrop-blur-md animate-in fade-in duration-200"
          role="dialog"
          aria-modal="true"
          aria-labelledby="overdue-debts-modal-title"
          data-testid="overdue-debts-modal"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setShowOverdueAlertModal(false);
            }
          }}
          dir="rtl"
        >
          <div
            className={`relative w-full max-w-[95%] sm:max-w-md max-h-[85vh] flex flex-col rounded-xl shadow-xl overflow-hidden border border-rose-300 dark:border-rose-900/60 ${
              isDarkMode ? 'bg-slate-900 text-slate-100' : 'bg-white text-slate-900'
            }`}
            onClick={(e) => e.stopPropagation()}
          >
            {/* 3-Second Auto-Dismiss Countdown Progress Bar */}
            <div className="w-full bg-rose-100 dark:bg-rose-950/60 h-1.5 overflow-hidden">
              <div
                className={`h-full transition-all duration-1000 ease-linear ${isCountdownPaused ? 'bg-amber-500' : 'bg-rose-600'}`}
                style={{ width: isCountdownPaused ? '100%' : `${Math.max(0, (countdownSeconds / 3) * 100)}%` }}
              />
            </div>

            {/* Modal Header */}
            <div className="flex items-center justify-between p-3 border-b border-rose-100 dark:border-rose-900/40 bg-rose-50/70 dark:bg-rose-950/30">
              <div className="flex items-center gap-2.5">
                <div className="p-2 rounded-xl bg-rose-500 text-white shadow-md shadow-rose-500/30 shrink-0">
                  <AlertTriangle className="w-5 h-5 animate-pulse" />
                </div>
                <div>
                  <div className="flex items-center gap-1.5">
                    <h2 id="overdue-debts-modal-title" className="text-sm sm:text-base font-black text-rose-700 dark:text-rose-300">
                      تنبيه: ديون مستحقة متأخرة
                    </h2>
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-rose-600 text-white shadow-xs">
                      {representativeOverdueDebts.length} زبائن
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-600 dark:text-slate-400 font-bold">
                    ديون تجاوزت مدة استحقاقها يوماً واحداً لزبائنك المسندين إليك
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-1.5">
                {/* Countdown / Paused badge */}
                <span className={`hidden sm:inline-flex items-center gap-1 text-[10px] font-bold px-2 py-1 rounded-lg border ${
                  isCountdownPaused
                    ? 'text-amber-700 dark:text-amber-300 bg-amber-100 dark:bg-amber-950/50 border-amber-300 dark:border-amber-800'
                    : 'text-rose-600 dark:text-rose-400 bg-rose-100 dark:bg-rose-900/50 border-rose-200 dark:border-rose-800'
                }`}>
                  {isCountdownPaused ? <Pause className="w-3 h-3" /> : <Clock className="w-3 h-3" />}
                  <span>{isCountdownPaused ? 'متوقف' : `${countdownSeconds}ث`}</span>
                </span>

                {/* Manual close button (X) */}
                <button
                  type="button"
                  onClick={() => setShowOverdueAlertModal(false)}
                  data-testid="close-overdue-modal-x"
                  aria-label="Close"
                  title="إغلاق"
                  className="p-1 rounded-lg text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-100/60 dark:hover:bg-rose-950/50 transition-colors cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Modal Content Table */}
            <div className="p-2.5 overflow-y-auto max-h-[50vh]">
              <div className="rounded-xl border border-rose-200 dark:border-rose-900/60 shadow-xs">
                <table data-testid="overdue-debts-table" className="w-full text-right text-xs">
                  <thead className={`font-black ${isDarkMode ? 'bg-slate-800 text-rose-200 border-b border-rose-900/50' : 'bg-rose-50 text-rose-900 border-b border-rose-200'}`}>
                    <tr>
                      <th className="px-2 py-1.5 text-center w-8">#</th>
                      <th className="px-2 py-1.5">اسم الزبون</th>
                      <th className="px-2 py-1.5 text-left">المبلغ</th>
                      <th className="px-2 py-1.5 text-center w-16">المدة</th>
                    </tr>
                  </thead>
                  <tbody className={`divide-y font-bold ${isDarkMode ? 'divide-slate-800 bg-slate-900 text-slate-100' : 'divide-rose-100 bg-white text-slate-900'}`}>
                    {representativeOverdueDebts.map((debt, idx) => (
                      <tr key={debt.id || `overdue-debt-${idx}`} className={`hover:bg-rose-500/10 transition-colors ${isDarkMode ? 'odd:bg-slate-900 even:bg-slate-800/40' : 'odd:bg-white even:bg-rose-50/30'}`}>
                        <td className="px-2 py-1.5 text-center font-mono text-[10px] text-slate-400">
                          {idx + 1}
                        </td>
                        <td className="px-2 py-1.5 font-black text-slate-900 dark:text-white">
                          <div className="flex flex-col">
                            <span className="font-black text-xs">{debt.customerName}</span>
                            {debt.customerCode && (
                              <span className="text-[9px] text-slate-400 font-mono">كود: {debt.customerCode}</span>
                            )}
                          </div>
                        </td>
                        <td className="px-2 py-1.5 text-left font-mono font-black text-rose-600 dark:text-rose-400 text-xs whitespace-nowrap">
                          {formatDebtAmount(debt.amountDue)} <span className="text-[9px] font-sans">د.ع</span>
                        </td>
                        <td className="px-2 py-1.5 text-center whitespace-nowrap">
                          <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full text-[10px] font-black bg-rose-500 text-white shadow-xs">
                            <Clock className="w-3 h-3" />
                            <span>{debt.dueDays}يوم</span>
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot className={`font-black text-xs border-t ${isDarkMode ? 'bg-slate-800 text-slate-200 border-slate-700' : 'bg-slate-50 text-slate-800 border-slate-200'}`}>
                    <tr>
                      <td colSpan={2} className="px-2 py-1.5">
                        الإجمالي ({representativeOverdueDebts.length} زبائن)
                      </td>
                      <td className="px-2 py-1.5 text-left font-mono font-black text-rose-600 dark:text-rose-400 text-xs whitespace-nowrap">
                        {formatDebtAmount(representativeOverdueDebts.reduce((sum, it) => sum + (Number(it.amountDue) || 0), 0))} <span className="text-[9px] font-sans">د.ع</span>
                      </td>
                      <td className="px-2 py-1.5 text-center text-[9px] text-slate-400 font-bold">&gt; 1يوم</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>

            {/* Modal Footer with Pause Counter Button & Manual Close ("Close" / "إغلاق") Button */}
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 p-3 sm:p-4 border-t border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/80">
              <div className="text-xs text-slate-500 dark:text-slate-400 font-bold flex items-center gap-1.5">
                {isCountdownPaused ? (
                  <span className="flex items-center gap-1.5 text-amber-600 dark:text-amber-400 font-black">
                    <Pause className="w-4 h-4 shrink-0" />
                    <span>تم إيقاف العداد (يمكنك قراءة الديون بدون إغلاق تلقائي)</span>
                  </span>
                ) : (
                  <>
                    <Clock className="w-4 h-4 text-rose-500 shrink-0" />
                    <span>يغلق تلقائياً بعد {countdownSeconds} ثوانٍ</span>
                  </>
                )}
              </div>

              <div className="flex items-center gap-2 justify-end">
                {/* Pause / Resume Button adjacent to the Close button */}
                <button
                  type="button"
                  onClick={() => setIsCountdownPaused((prev) => !prev)}
                  data-testid="pause-overdue-modal-countdown-btn"
                  className={`px-3.5 py-2 rounded-xl text-xs font-black transition-all cursor-pointer flex items-center gap-1.5 active:scale-95 shadow-xs ${
                    isCountdownPaused
                      ? 'bg-amber-500 hover:bg-amber-600 text-white shadow-amber-500/20'
                      : 'bg-amber-100 hover:bg-amber-200 dark:bg-amber-950/60 dark:hover:bg-amber-900/70 text-amber-900 dark:text-amber-200 border border-amber-300 dark:border-amber-700'
                  }`}
                  title={isCountdownPaused ? 'استئناف العداد التلقائي' : 'إيقاف العداد لقراءة الديون'}
                >
                  {isCountdownPaused ? (
                    <>
                      <Play className="w-4 h-4 shrink-0 fill-current" />
                      <span>استئناف العداد</span>
                    </>
                  ) : (
                    <>
                      <Pause className="w-4 h-4 shrink-0 fill-current" />
                      <span>إيقاف العداد</span>
                    </>
                  )}
                </button>

                {/* Close Button */}
                <button
                  type="button"
                  onClick={() => setShowOverdueAlertModal(false)}
                  data-testid="close-overdue-modal-btn"
                  className="px-4 py-2 bg-slate-200 hover:bg-slate-300 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 rounded-xl text-xs font-black transition-all cursor-pointer flex items-center gap-1.5 active:scale-95 shadow-xs"
                >
                  <X className="w-4 h-4" />
                  <span>إغلاق (Close)</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      






      {/* Customer Notes / Delegate Information Section at the bottom of Routes page */}
      <div className={`mt-4 p-2.5 sm:p-3 rounded-xl border shadow-xs space-y-2 ${
        isDarkMode 
          ? 'bg-gradient-to-br from-slate-900 via-slate-800 to-slate-900 border-blue-900/60' 
          : 'bg-gradient-to-br from-blue-50/70 via-white to-slate-50 border-blue-200'
      }`}>
        {/* Compact Header Bar: Title, Badge, Download CSV & Search */}
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-1.5 pb-2 border-b border-blue-100 dark:border-slate-800">
          <div className="flex items-center justify-between gap-2 min-w-0 flex-wrap">
            <div className="flex items-center gap-1.5 min-w-0">
              <div className="p-1 rounded-lg bg-blue-600 text-white shadow-xs shrink-0">
                <FileText className="w-3.5 h-3.5" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <h3 className="text-xs sm:text-sm font-black text-slate-900 dark:text-white leading-tight">
                    ملاحظات ومعلومات المحلات
                  </h3>
                  <span className="px-1.5 py-0.2 rounded-full text-[9px] font-black bg-blue-600 text-white shadow-2xs">
                    {isStrictAdmin
                      ? 'أدمن'
                      : isDataEntry
                      ? 'الكل'
                      : 'ملاحظاتي فقط'}
                  </span>
                </div>
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
              {isStrictAdmin && (
                <button
                  type="button"
                  onClick={() => setNotesDownloadModalStep('status')}
                  className="flex items-center gap-1 px-2.5 py-1 text-[10px] sm:text-[11px] font-black bg-blue-600 text-white rounded-md hover:bg-blue-700 shadow-2xs cursor-pointer transition-colors whitespace-nowrap shrink-0"
                  title="تحميل الملاحظات للمندوبين حسب الحالة والمندوب"
                >
                  <Download className="w-3 h-3 shrink-0" />
                  <span>تحميل الملاحظات للمندوبين</span>
                </button>
              )}

              {(isStrictAdmin || isDataEntry) && (
                <button
                  onClick={handleExportNotesCSV}
                  className="flex items-center gap-1 px-2 py-1 text-[9.5px] font-black bg-emerald-600 text-white rounded-md hover:bg-emerald-700 shadow-2xs cursor-pointer transition-colors whitespace-nowrap shrink-0"
                  title="تحميل البيانات CSV"
                >
                  <Download className="w-2.5 h-2.5 shrink-0" />
                  <span>CSV</span>
                </button>
              )}
            </div>
          </div>

          {/* Search Box */}
          <div className="w-full sm:w-56 relative shrink-0">
            <Search className="absolute right-2.5 top-2 w-3.5 h-3.5 text-slate-400" />
            <input
              type="text"
              value={notesSearchQuery}
              onChange={(e) => setNotesSearchQuery(e.target.value)}
              placeholder="بحث بالزبون، المندوب، الإجراء..."
              className={`w-full pr-8 pl-2.5 py-1 rounded-lg border text-[11px] font-bold ${
                isDarkMode ? 'bg-slate-900 border-slate-700 text-white' : 'bg-white border-slate-300 text-slate-900'
              }`}
            />
          </div>
        </div>

        {/* Action Status Filter Tabs - Sleek single row grid on mobile */}
        <div className="grid grid-cols-3 sm:flex sm:items-center gap-1">
          <button
            type="button"
            onClick={() => setNotesActionFilter('all')}
            className={`flex items-center justify-center gap-1 py-1 px-1.5 rounded-lg text-[10.5px] font-black transition-all cursor-pointer shadow-2xs ${
              notesActionFilter === 'all'
                ? 'bg-blue-600 text-white'
                : isDarkMode
                ? 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                : 'bg-white text-slate-700 hover:bg-slate-100 border border-slate-200'
            }`}
          >
            <span>الكل</span>
            <span className={`px-1 py-0.2 rounded-full text-[9px] font-mono font-black ${
              notesActionFilter === 'all' ? 'bg-white/20 text-white' : 'bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-300'
            }`}>
              {notesCounts.total}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setNotesActionFilter('pending')}
            className={`flex items-center justify-center gap-1 py-1 px-1.5 rounded-lg text-[10.5px] font-black transition-all cursor-pointer shadow-2xs ${
              notesActionFilter === 'pending'
                ? 'bg-amber-600 text-white'
                : isDarkMode
                ? 'bg-slate-800 text-amber-300 hover:bg-slate-700'
                : 'bg-white text-amber-700 hover:bg-amber-50 border border-amber-200'
            }`}
          >
            <Clock className="w-2.5 h-2.5 shrink-0" />
            <span>بانتظار إجراء</span>
            <span className={`px-1 py-0.2 rounded-full text-[9px] font-mono font-black ${
              notesActionFilter === 'pending' ? 'bg-white/20 text-white' : 'bg-amber-100 dark:bg-amber-950 text-amber-800 dark:text-amber-300'
            }`}>
              {notesCounts.pending}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setNotesActionFilter('action_taken')}
            className={`flex items-center justify-center gap-1 py-1 px-1.5 rounded-lg text-[10.5px] font-black transition-all cursor-pointer shadow-2xs ${
              notesActionFilter === 'action_taken'
                ? 'bg-emerald-600 text-white'
                : isDarkMode
                ? 'bg-slate-800 text-emerald-300 hover:bg-slate-700'
                : 'bg-white text-emerald-700 hover:bg-emerald-50 border border-emerald-200'
            }`}
          >
            <ShieldCheck className="w-2.5 h-2.5 shrink-0" />
            <span>تم اتخاذ إجراء</span>
            <span className={`px-1 py-0.2 rounded-full text-[9px] font-mono font-black ${
              notesActionFilter === 'action_taken' ? 'bg-white/20 text-white' : 'bg-emerald-100 dark:bg-emerald-950 text-emerald-800 dark:text-emerald-300'
            }`}>
              {notesCounts.actionTaken}
            </span>
          </button>
        </div>

        {/* Delegate Name Filter Buttons (Admin & Data Entry) */}
        {(currentUser?.isAdmin || isDataEntry) && notesDelegateOptions.length > 0 && (
          <div className="space-y-1 pt-0.5">
            <div className="text-[10px] font-black text-slate-500 dark:text-slate-400 flex items-center gap-1">
              <User className="w-3 h-3 text-blue-600 dark:text-blue-400" />
              <span>فلترة حسب المندوب:</span>
            </div>
            <div className="flex items-center gap-1 flex-wrap">
              <button
                type="button"
                onClick={() => setNotesDelegateFilter('')}
                className={`px-2 py-0.5 rounded-lg text-[10px] font-black transition-all cursor-pointer flex items-center gap-1 shadow-2xs ${
                  !notesDelegateFilter
                    ? 'bg-blue-600 text-white'
                    : isDarkMode
                    ? 'bg-slate-800 text-slate-300 hover:bg-slate-700 border border-slate-700'
                    : 'bg-white text-slate-700 hover:bg-slate-100 border border-slate-200'
                }`}
              >
                <span>الكل</span>
                <span className={`px-1 py-0.2 rounded-full text-[9px] font-mono font-black ${
                  !notesDelegateFilter ? 'bg-white/20 text-white' : 'bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-300'
                }`}>
                  {customerNotes.length}
                </span>
              </button>

              {notesDelegateOptions.map((del) => {
                const isSelected = normalizeArabic(notesDelegateFilter) === normalizeArabic(del.name);
                return (
                  <button
                    key={del.name}
                    type="button"
                    onClick={() => setNotesDelegateFilter(isSelected ? '' : del.name)}
                    className={`px-2 py-0.5 rounded-lg text-[10px] font-black transition-all cursor-pointer flex items-center gap-1 shadow-2xs ${
                      isSelected
                        ? 'bg-blue-600 text-white'
                        : isDarkMode
                        ? 'bg-slate-800 text-slate-300 hover:bg-slate-700 border border-slate-700'
                        : 'bg-white text-slate-700 hover:bg-blue-50 border border-slate-200'
                    }`}
                  >
                    <span>{del.name}</span>
                    <span className={`px-1 py-0.2 rounded-full text-[9px] font-mono font-black ${
                      isSelected ? 'bg-white/20 text-white' : 'bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-300'
                    }`}>
                      {del.count}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Notes Table */}
        {visibleCustomerNotes.length === 0 ? (
          <div className="text-center py-6 text-slate-500 dark:text-slate-400 font-bold text-xs bg-white/40 dark:bg-slate-900/40 rounded-xl border border-dashed border-slate-300 dark:border-slate-800">
            لا توجد ملاحظات مطابقة للتصفية الحالية.
          </div>
        ) : (
          <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-xs overflow-hidden">
            {/* Mobile Zero-Horizontal-Scroll Notes Cards View */}
            <div className={`md:hidden p-1.5 space-y-1.5 ${isDarkMode ? 'bg-slate-950/60' : 'bg-slate-100/80'}`}>
              {visibleCustomerNotes.slice(0, notesVisibleLimit).map((note) => {
                const canDelete = Boolean(
                  !isDataEntry && (
                    isStrictAdmin ||
                    normalizeArabic(note.delegateName) === normalizeArabic(currentUser?.name || currentUser?.delegateName)
                  )
                );
                const showAdminControls = Boolean(!isDataEntry && isStrictAdmin);
                const cellClass = isDarkMode
                  ? 'bg-slate-900/80 border-slate-800'
                  : 'bg-white/85 border-slate-200/90';

                return (
                  <div
                    key={`mobile-note-${note.id || note.timestamp}`}
                    className={`px-2.5 py-1.5 rounded-lg border shadow-2xs space-y-1 transition-colors ${
                      note.adminActionTaken
                        ? isDarkMode
                          ? 'bg-emerald-950/40 border-emerald-700/70 text-emerald-50'
                          : 'bg-emerald-50/90 border-emerald-300 text-emerald-950'
                        : isDarkMode
                        ? 'bg-slate-900 border-slate-700 text-slate-100'
                        : 'bg-white border-slate-300 text-slate-900'
                    }`}
                  >
                    {/* Header: Customer Name, Code & Address on right, Note Type badge on left */}
                    <div className="flex items-start justify-between gap-2 leading-tight">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1 flex-wrap">
                          <span className="font-black text-[11.5px] text-slate-900 dark:text-white break-words">
                            {note.customerName}
                          </span>
                          {note.customerCode && (
                            <span className="px-1 py-0.2 rounded font-mono text-[9.5px] font-bold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700">
                              {note.customerCode}
                            </span>
                          )}
                        </div>
                        {note.customerAddress && (
                          <div className="text-[9.5px] font-bold text-slate-500 dark:text-slate-400 leading-snug break-words mt-0.5">
                            {note.customerAddress}
                          </div>
                        )}
                      </div>

                      <span className="shrink-0 inline-block px-1.5 py-0.5 rounded-md text-[9px] font-black bg-blue-100 dark:bg-blue-950/80 text-blue-800 dark:text-blue-200 border border-blue-200 dark:border-blue-800">
                        {note.selectedOption}
                      </span>
                    </div>

                    {/* Compact Note Body */}
                    {note.notes && (
                      <p className={`px-2 py-1 rounded-md border text-[10.5px] font-bold text-slate-800 dark:text-slate-100 leading-snug whitespace-pre-wrap break-words ${cellClass}`}>
                        {note.notes}
                      </p>
                    )}

                    {/* Single-Row Delegate & Timestamp Strip */}
                    <div className={`flex items-center justify-between gap-2 px-2 py-1 rounded-md border text-[9.5px] ${cellClass}`}>
                      <span className="font-black text-slate-800 dark:text-slate-200 flex items-center gap-1 min-w-0 truncate">
                        <User className="w-3 h-3 text-slate-400 shrink-0" />
                        <span className="truncate">{note.delegateName || 'مندوب'}</span>
                      </span>
                      <span className="font-mono font-bold text-slate-500 dark:text-slate-400 shrink-0" dir="ltr">
                        {formatEnglishDateTime(note.createdAt || note.timestamp, note.dateString || '')}
                      </span>
                    </div>

                    {/* Unified Compact Admin Status & Action Bar */}
                    <div
                      className={`px-2 py-1 rounded-md border space-y-1 ${
                        note.adminActionTaken
                          ? isDarkMode
                            ? 'bg-emerald-950/50 border-emerald-800/70'
                            : 'bg-white/90 border-emerald-200'
                          : isDarkMode
                          ? 'bg-amber-950/25 border-amber-800/50'
                          : 'bg-amber-50/70 border-amber-200/80'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1.5 flex-wrap">
                        <div className="flex items-center gap-1 flex-wrap min-w-0">
                          {note.adminActionTaken ? (
                            <>
                              <span className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded text-[9px] font-black bg-emerald-600 text-white shrink-0">
                                <ShieldCheck className="w-2.5 h-2.5 shrink-0" />
                                <span>معتمد ✅</span>
                              </span>
                              <span className="text-[9px] font-black text-emerald-700 dark:text-emerald-300">
                                {note.adminActionBy || 'الادمن'}
                              </span>
                              {note.adminActionAt && (
                                <span className="text-[8.5px] font-mono font-bold text-emerald-700/80 dark:text-emerald-400/80" dir="ltr">
                                  {formatEnglishDateTime(note.adminActionAt)}
                                </span>
                              )}
                            </>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-1.5 py-0.2 rounded text-[9px] font-black bg-amber-500/15 text-amber-800 dark:text-amber-200 border border-amber-300 dark:border-amber-700">
                              <Clock className="w-2.5 h-2.5 text-amber-600 dark:text-amber-400 shrink-0" />
                              <span>قيد الانتظار ⏳</span>
                            </span>
                          )}
                        </div>

                        {(showAdminControls || (canDelete && note.id)) && (
                          <div className="flex items-center gap-1 shrink-0">
                            {showAdminControls && (
                              <button
                                type="button"
                                onClick={() => handleOpenAdminActionModal(note)}
                                className={`px-2 py-0.5 rounded-md text-[9.5px] font-black flex items-center gap-1 transition-all cursor-pointer ${
                                  note.adminActionTaken
                                    ? 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700'
                                    : 'bg-emerald-600 hover:bg-emerald-500 text-white shadow-xs'
                                }`}
                              >
                                <ShieldCheck className="w-2.5 h-2.5 shrink-0" />
                                <span>{note.adminActionTaken ? 'تعديل' : 'إجراء'}</span>
                              </button>
                            )}
                            {showAdminControls && note.adminActionTaken && (
                              <button
                                type="button"
                                onClick={() => handleRevertAdminAction(note)}
                                className="p-1 rounded-md text-amber-700 dark:text-amber-300 bg-amber-500/10 hover:bg-amber-500/20 border border-amber-300/70 dark:border-amber-700/70 cursor-pointer"
                                title="تراجع عن الإجراء وإعادته لقيد الانتظار"
                              >
                                <RotateCcw className="w-3 h-3" />
                              </button>
                            )}
                            {canDelete && note.id && (
                              <button
                                type="button"
                                onClick={() => handleDeleteCustomerNote(note.id!, note.customerName)}
                                className="p-1 rounded-md text-rose-600 dark:text-rose-400 bg-rose-500/10 hover:bg-rose-500/20 border border-rose-300/60 dark:border-rose-800/60 cursor-pointer"
                                title="حذف الملاحظة"
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                            )}
                          </div>
                        )}
                      </div>

                      {note.adminActionTaken && note.adminActionDetails && (
                        <div className="text-[10px] font-bold text-slate-800 dark:text-slate-100 pt-0.5 border-t border-emerald-200/70 dark:border-emerald-800/50 leading-snug whitespace-pre-wrap break-words">
                          {note.adminActionDetails}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Desktop Notes Table View */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-[11px] sm:text-xs text-right">
                <thead className={`font-black text-[10px] sm:text-[11px] border-b ${isDarkMode ? 'bg-slate-800 text-slate-300 border-slate-700' : 'bg-slate-100 text-slate-700 border-slate-200'}`}>
                  <tr>
                    <th className="px-2.5 py-2 whitespace-nowrap">الزبون</th>
                    <th className="px-2 py-2 whitespace-nowrap">النوع</th>
                    <th className="px-2.5 py-2 min-w-[140px]">الملاحظة</th>
                    <th className="px-2 py-2 whitespace-nowrap">المندوب / التاريخ</th>
                    <th className="px-2.5 py-2 min-w-[170px]">حالة وإجراء الإدارة</th>
                    {!isDataEntry && <th className="px-2 py-2 whitespace-nowrap text-center">إجراءات</th>}
                  </tr>
                </thead>
                <tbody className={`divide-y ${isDarkMode ? 'divide-slate-800 text-slate-200' : 'divide-slate-200 text-slate-800'}`}>
                  {visibleCustomerNotes.slice(0, notesVisibleLimit).map((note) => {
                    const canDelete = Boolean(
                      !isDataEntry && (
                        isStrictAdmin ||
                        normalizeArabic(note.delegateName) === normalizeArabic(currentUser?.name || currentUser?.delegateName)
                      )
                    );

                    return (
                      <tr
                        key={note.id || `note-${note.timestamp}`}
                        className={`transition-colors align-top ${
                          note.adminActionTaken
                            ? isDarkMode
                              ? 'bg-emerald-900/45 hover:bg-emerald-900/65 text-emerald-50'
                              : 'bg-emerald-100 hover:bg-emerald-200/75 text-emerald-950'
                            : isDarkMode
                            ? 'bg-amber-950/15 hover:bg-slate-800/70'
                            : 'bg-amber-50/35 hover:bg-amber-50/70'
                        }`}
                      >
                        {/* Customer Name, Code, Address */}
                        <td className="px-2.5 py-2 min-w-[140px] max-w-[210px]">
                          <div className="font-black text-slate-900 dark:text-white leading-tight">
                            {note.customerName}
                          </div>
                          <div className="text-[10px] text-slate-500 dark:text-slate-400 font-mono mt-0.5 leading-snug">
                            {note.customerCode ? `${note.customerCode}` : ''}
                            {note.customerCode && note.customerAddress ? ' • ' : ''}
                            {note.customerAddress ? (
                              <span className="font-sans">{note.customerAddress}</span>
                            ) : null}
                          </div>
                        </td>

                        {/* Selected Option */}
                        <td className="px-2 py-2 whitespace-nowrap">
                          <span className="inline-block px-2 py-0.5 rounded-md text-[10px] font-black bg-blue-100 dark:bg-blue-950/80 text-blue-800 dark:text-blue-200 border border-blue-200 dark:border-blue-800">
                            {note.selectedOption}
                          </span>
                        </td>

                        {/* Note Text */}
                        <td className="px-2.5 py-2 max-w-[220px]">
                          {note.notes ? (
                            <p className="text-[11px] font-bold text-slate-700 dark:text-slate-100 leading-snug whitespace-pre-wrap break-words">
                              {note.notes}
                            </p>
                          ) : (
                            <span className="text-[10px] text-slate-400">-</span>
                          )}
                        </td>

                        {/* Delegate & Date */}
                        <td className="px-2 py-2 whitespace-nowrap">
                          <div className="font-bold text-slate-700 dark:text-slate-200 flex items-center gap-1 text-[11px]">
                            <User className="w-3 h-3 text-slate-400 shrink-0" />
                            <span>{note.delegateName || 'مندوب'}</span>
                          </div>
                          <div className="text-[9px] text-slate-500 dark:text-slate-400 font-mono mt-0.5" dir="ltr">
                            {formatEnglishDateTime(note.createdAt || note.timestamp, note.dateString || '')}
                          </div>
                        </td>

                        {/* Admin Status & Action Details */}
                        <td className="px-2.5 py-2 min-w-[170px] max-w-[250px]">
                          {note.adminActionTaken ? (
                            <div className="space-y-1">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[9px] font-black bg-emerald-600 text-white">
                                  <ShieldCheck className="w-3 h-3 shrink-0" />
                                  <span>معتمد ومكتمل ✅</span>
                                </span>
                                <span className="text-[9px] font-bold text-emerald-700 dark:text-emerald-400">
                                  {note.adminActionBy || 'الادمن'}
                                </span>
                              </div>
                              {note.adminActionDetails && (
                                <div className="text-[11px] font-bold text-slate-800 dark:text-slate-100 bg-white/90 dark:bg-slate-800/80 px-2 py-1 rounded-md border border-emerald-200 dark:border-emerald-800/60 leading-snug whitespace-pre-wrap">
                                  {note.adminActionDetails}
                                </div>
                              )}
                              {note.adminActionAt && (
                                <div className="text-[9px] font-mono text-emerald-700/80 dark:text-emerald-400/80" dir="ltr">
                                  {formatEnglishDateTime(note.adminActionAt)}
                                </div>
                              )}
                            </div>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-black bg-amber-500/15 text-amber-800 dark:text-amber-200 border border-amber-300 dark:border-amber-700">
                              <Clock className="w-3 h-3 text-amber-600 dark:text-amber-400 shrink-0" />
                              <span>قيد الانتظار ⏳</span>
                            </span>
                          )}
                        </td>

                        {/* Actions */}
                        {!isDataEntry && (
                          <td className="px-2 py-2 whitespace-nowrap">
                            <div className="flex items-center justify-center gap-1">
                              {isStrictAdmin && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => handleOpenAdminActionModal(note)}
                                    className={`px-2 py-1 rounded-lg text-[10px] font-black flex items-center gap-1 transition-all cursor-pointer active:scale-95 ${
                                      note.adminActionTaken
                                        ? 'bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700'
                                        : 'bg-emerald-600 hover:bg-emerald-500 text-white shadow-xs'
                                    }`}
                                    title={note.adminActionTaken ? 'تعديل الإجراء المتخذ' : 'اتخاذ إجراء وموافقة'}
                                  >
                                    <ShieldCheck className="w-3 h-3 shrink-0" />
                                    <span>{note.adminActionTaken ? 'تعديل' : 'إجراء'}</span>
                                  </button>

                                  {note.adminActionTaken && (
                                    <button
                                      type="button"
                                      onClick={() => handleRevertAdminAction(note)}
                                      className="p-1 rounded-lg text-slate-400 hover:text-amber-600 hover:bg-amber-50 dark:hover:bg-amber-950/30 border border-slate-200 dark:border-slate-700 transition-colors cursor-pointer"
                                      title="تراجع عن الإجراء وإعادته لقيد الانتظار"
                                    >
                                      <RotateCcw className="w-3 h-3" />
                                    </button>
                                  )}
                                </>
                              )}

                              {canDelete && note.id && (
                                <button
                                  type="button"
                                  onClick={() => handleDeleteCustomerNote(note.id!, note.customerName)}
                                  className="p-1 text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 rounded-lg transition-colors cursor-pointer"
                                  title="حذف الملاحظة"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {visibleCustomerNotes.length > 10 && (
              <div className="p-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-center gap-2 flex-wrap bg-slate-50/70 dark:bg-slate-900/80">
                <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
                  يتم عرض {Math.min(notesVisibleLimit, visibleCustomerNotes.length)} من أصل {visibleCustomerNotes.length} ملاحظة
                </span>
                {notesVisibleLimit < visibleCustomerNotes.length ? (
                  <>
                    <button
                      type="button"
                      onClick={() => setNotesVisibleLimit((prev) => prev + 10)}
                      className="px-4 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-black shadow-xs transition-colors cursor-pointer"
                    >
                      عرض المزيد (+{Math.min(10, visibleCustomerNotes.length - notesVisibleLimit)})
                    </button>
                    <button
                      type="button"
                      onClick={() => setNotesVisibleLimit(visibleCustomerNotes.length)}
                      className="px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-bold transition-colors cursor-pointer"
                    >
                      عرض الكل ({visibleCustomerNotes.length})
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={() => setNotesVisibleLimit(10)}
                    className="px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-bold transition-colors cursor-pointer"
                  >
                    تقليص إلى أول 10 ملاحظات
                  </button>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Representative-only Saved Shop Locations (Admin & Data Entry now have this merged in AdminUnifiedRoutesSection above) */}
      {!isAdminOrDataEntryViewer && (
        <div
          className={`mt-6 p-4 sm:p-5 rounded-2xl border shadow-md space-y-4 ${
            isDarkMode
              ? 'bg-gradient-to-br from-slate-900 via-slate-800 to-slate-900 border-teal-800/60'
              : 'bg-gradient-to-br from-teal-50/80 via-white to-slate-50 border-teal-200'
          }`}
        >
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 pb-3 border-b border-teal-100 dark:border-slate-700/80">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-xl bg-teal-600 text-white shadow-md shadow-teal-600/30 shrink-0">
              <MapPin className="w-6 h-6" />
            </div>
            <div>
              <h3 className="text-base sm:text-lg font-black text-slate-900 dark:text-white flex items-center gap-2 flex-wrap">
                <span>مواقع المحلات المحفوظة (موقع المحل)</span>
                <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black bg-teal-600 text-white shadow-xs">
                  {isPrivilegedShopLocsViewer
                    ? `جميع المواقع (${visibleShopLocations.length})`
                    : `محلاتي فقط (${visibleShopLocations.length})`}
                </span>
                {isPrivilegedShopLocsViewer && visibleShopLocations.length > 0 && (
                  <button
                    type="button"
                    onClick={handleExportShopLocationsExcel}
                    className="flex items-center gap-1 px-2.5 py-1 text-[10px] font-black bg-emerald-600 text-white rounded-lg hover:bg-emerald-700 shadow-xs cursor-pointer transition-colors"
                  >
                    <Download className="w-3 h-3" />
                    <span>تصدير Excel</span>
                  </button>
                )}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 font-bold mt-0.5">
                {isPrivilegedShopLocsViewer
                  ? 'جميع مواقع المحلات المحفوظة (المثبتة عبر المندوبين أو إدارة المسارات وملفات Excel).'
                  : 'مواقع محلاتك المحفوظة فقط.'}
              </p>
            </div>
          </div>

          <div className="w-full sm:w-auto flex flex-wrap items-center gap-2">
            {isPrivilegedShopLocsViewer && (
              <div className="flex items-center gap-1.5 w-full sm:w-auto">
                <div className="relative flex-1 sm:flex-initial min-w-[185px]">
                  <Users className="absolute right-2.5 top-2 w-4 h-4 text-teal-600 dark:text-teal-400 pointer-events-none" />
                  <select
                    value={shopLocationsDelegateFilter}
                    onChange={(e) => setShopLocationsDelegateFilter(e.target.value)}
                    aria-label="فلتر باسم المندوب"
                    className={`w-full pr-8 pl-3 py-1.5 rounded-xl border text-xs font-bold cursor-pointer ${
                      shopLocationsDelegateFilter
                        ? 'border-teal-500 ring-1 ring-teal-500/30 '
                        : ''
                    }${
                      isDarkMode ? 'bg-slate-900 border-slate-700 text-white' : 'bg-white border-slate-300 text-slate-900'
                    }`}
                  >
                    <option value="">فلتر المندوب: جميع المناديب ({mergedSavedShopLocations.length})</option>
                    {shopLocationsDelegateOptions.map((del) => (
                      <option key={del.name} value={del.name}>
                        {del.name} ({del.count})
                      </option>
                    ))}
                  </select>
                </div>
                {shopLocationsDelegateFilter && (
                  <button
                    type="button"
                    onClick={() => setShopLocationsDelegateFilter('')}
                    className="p-1.5 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 text-rose-600 dark:text-rose-400 border border-rose-500/20 cursor-pointer shrink-0"
                    title="إلغاء فلتر المندوب"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            )}

            <div className="w-full sm:w-64 relative">
              <Search className="absolute right-3 top-2 w-4 h-4 text-slate-400" />
              <input
                type="text"
                value={shopLocationsSearchQuery}
                onChange={(e) => setShopLocationsSearchQuery(e.target.value)}
                placeholder="بحث باسم المحل، الكود، المندوب..."
                className={`w-full pr-9 pl-3 py-1.5 rounded-xl border text-xs font-bold ${
                  isDarkMode ? 'bg-slate-900 border-slate-700 text-white' : 'bg-white border-slate-300 text-slate-900'
                }`}
              />
            </div>
          </div>
        </div>

        {/* Delegate Name Filter Bar + Duplicate Coordinates Alert Filter */}
        {isPrivilegedShopLocsViewer && (shopLocationsDelegateOptions.length > 0 || duplicateLocationsCount > 0) && (
          <div className="flex items-center gap-1.5 flex-wrap">
            {duplicateLocationsCount > 0 && (
              <button
                type="button"
                onClick={() => setShowDuplicateShopLocationsOnly((v) => !v)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-black border flex items-center gap-1 transition-colors cursor-pointer ${
                  showDuplicateShopLocationsOnly
                    ? 'bg-amber-600 text-white border-amber-600 shadow-xs'
                    : isDarkMode
                    ? 'bg-amber-950/50 text-amber-300 border-amber-700/70 hover:bg-amber-900/60'
                    : 'bg-amber-50 text-amber-800 border-amber-300 hover:bg-amber-100'
                }`}
                title="عرض المحلات المختلفة التي تشترك بنفس الإحداثيات تماماً لمراجعتها وحذف الموقع الخاطئ"
              >
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                <span>مواقع مكررة الإحداثيات ({duplicateLocationsCount})</span>
              </button>
            )}
            {shopLocationsDelegateOptions.length > 0 && (
              <>
                <span className="text-[11px] font-black text-slate-500 dark:text-slate-400 flex items-center gap-1 ml-1">
                  <User className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400" />
                  <span>تصفية حسب المندوب:</span>
                </span>
                <button
                  type="button"
                  onClick={() => setShopLocationsDelegateFilter('')}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-black border transition-colors cursor-pointer ${
                    shopLocationsDelegateFilter === ''
                      ? 'bg-teal-600 text-white border-teal-600 shadow-xs'
                      : isDarkMode
                      ? 'bg-slate-800 text-slate-300 border-slate-700 hover:bg-slate-700'
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  جميع المناديب ({mergedSavedShopLocations.length})
                </button>
                {shopLocationsDelegateOptions.map((del) => {
                  const isSelected = normalizeArabic(shopLocationsDelegateFilter) === normalizeArabic(del.name);
                  return (
                    <button
                      key={del.name}
                      type="button"
                      onClick={() => setShopLocationsDelegateFilter(isSelected ? '' : del.name)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-black border transition-colors cursor-pointer ${
                        isSelected
                          ? 'bg-teal-600 text-white border-teal-600 shadow-xs'
                          : isDarkMode
                          ? 'bg-slate-800 text-slate-300 border-slate-700 hover:bg-slate-700'
                          : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      {del.name} ({del.count})
                    </button>
                  );
                })}
              </>
            )}
          </div>
        )}

        {visibleShopLocations.length === 0 ? (
          <div className="text-center py-8 text-slate-500 dark:text-slate-400 font-bold text-xs bg-white/40 dark:bg-slate-900/40 rounded-xl border border-dashed border-slate-300 dark:border-slate-800">
            لا توجد مواقع محلات محفوظة مطابقة للعرض الحالي.
          </div>
        ) : (
          <>
            {/* Mobile Zero-Horizontal-Scroll Saved Shop Locations Cards View */}
            <div className={`md:hidden max-h-[520px] overflow-y-auto p-1.5 space-y-1.5 rounded-xl border shadow-xs ${isDarkMode ? 'bg-slate-950/60 border-slate-700' : 'bg-slate-100/80 border-teal-200/80'}`}>
              {visibleShopLocations.map((rec, idx) => {
                const coordsText = rec.shopLocation || formatShopLocationString(rec.latitude, rec.longitude);
                const isConfirmingDelete = confirmDeleteShopLocId === rec.id;
                const duplicatePeers = duplicateCoordPeersMap.get(rec.id) || [];
                const cellClass = isDarkMode
                  ? 'bg-slate-900/80 border-slate-800'
                  : 'bg-white/85 border-slate-200/90';

                return (
                  <div
                    key={`mobile-saved-loc-${rec.id}`}
                    className={`px-2.5 py-1.5 rounded-lg border shadow-2xs space-y-1 transition-colors ${
                      duplicatePeers.length > 0
                        ? isDarkMode
                          ? 'bg-amber-950/35 border-amber-700/70 text-amber-100'
                          : 'bg-amber-50/90 border-amber-300 text-slate-900'
                        : isDarkMode
                        ? 'bg-slate-900 border-slate-700 text-slate-100'
                        : 'bg-white border-slate-300 text-slate-900'
                    }`}
                  >
                    {/* Header: Index, Pin, Customer Name, Saved Badge + Admin Actions */}
                    <div className="flex items-start justify-between gap-1.5 leading-tight">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1 flex-wrap">
                          <span className="px-1 py-0.2 rounded font-mono text-[9px] font-black bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700">
                            #{idx + 1}
                          </span>
                          <MapPin className="w-3 h-3 text-teal-600 dark:text-teal-400 shrink-0" />
                          <span className="text-[11.5px] font-black text-slate-900 dark:text-white break-words">
                            {rec.customerName}
                          </span>
                          <span className="px-1 py-0.2 rounded text-[8.5px] font-black bg-teal-500/15 text-teal-700 dark:text-teal-300 border border-teal-500/30 shrink-0">
                            محفوظ ✓
                          </span>
                          {duplicatePeers.length > 0 && (
                            <span
                              className="inline-flex items-center gap-0.5 px-1 py-0.2 rounded text-[8.5px] font-black bg-amber-500/20 text-amber-800 dark:text-amber-300 border border-amber-500/40"
                              title={`يشترك بنفس الإحداثيات مع: ${duplicatePeers.map((p) => `${p.customerName} (${p.customerCode})`).join('، ')}`}
                            >
                              <AlertTriangle className="w-2.5 h-2.5 shrink-0" />
                              <span>نفس إحداثيات: {duplicatePeers[0].customerName}</span>
                            </span>
                          )}
                        </div>

                        <div className="flex items-center gap-1 flex-wrap mt-0.5">
                          <span className="px-1 py-0.2 rounded font-mono text-[9.5px] font-bold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700">
                            {rec.customerCode || '-'}
                          </span>
                          {rec.customerAddress && (
                            <span className="text-[9.5px] font-bold text-slate-500 dark:text-slate-400 whitespace-normal break-words leading-snug">
                              {rec.customerAddress}
                            </span>
                          )}
                        </div>
                      </div>

                      {isAdminUser && (
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => {
                              const targetRecCode = isRealCustomerCode(rec.customerCode)
                                ? normalizeLocationCode(rec.customerCode)
                                : '';
                              const matchedRoute =
                                (targetRecCode
                                  ? routes.find((mr) => normalizeLocationCode(mr.customerCode) === targetRecCode)
                                  : undefined) ||
                                routes.find((mr) => mr.id === rec.routeId) ||
                                ({
                                  id: rec.routeId || rec.id,
                                  customerCode: rec.customerCode || '',
                                  customerName: rec.customerName,
                                  customerAddress: rec.customerAddress || '',
                                  customerType: rec.customerType || 'مفرد',
                                  path: rec.path || '',
                                  delegateName: rec.delegateName || '',
                                  delegateCode: rec.delegateCode || '',
                                  latitude: rec.latitude,
                                  longitude: rec.longitude,
                                  repLocationSaved: true,
                                } as RouteItem);
                              handleProceedToShopLocation(matchedRoute, rec);
                            }}
                            className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30 text-[9px] font-black cursor-pointer"
                          >
                            <Edit3 className="w-2.5 h-2.5" />
                            <span>تعديل</span>
                          </button>
                          {isConfirmingDelete ? (
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => handleDeleteSavedShopLocation(rec)}
                                className="px-1.5 py-0.5 rounded-md bg-rose-600 text-white text-[9px] font-black cursor-pointer"
                              >
                                تأكيد
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteShopLocId(null)}
                                className="px-1.5 py-0.5 rounded-md bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200 text-[9px] font-bold cursor-pointer"
                              >
                                إلغاء
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteShopLocId(rec.id)}
                              className="p-1 rounded-md text-rose-500 hover:bg-rose-500/10 border border-rose-200/70 dark:border-rose-800/60 cursor-pointer"
                              title="حذف الموقع لإتاحة إعادة التحديد للمندوب"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          )}
                        </div>
                      )}
                    </div>

                    {/* Compact 3-Column Details Strip */}
                    <div className="grid grid-cols-3 gap-1 text-center">
                      <div className={`px-1 py-0.5 rounded-md border ${cellClass}`}>
                        <div className="text-[8px] font-bold text-slate-500 dark:text-slate-400 leading-none">المندوب</div>
                        <div className="text-[9.5px] font-black text-slate-800 dark:text-slate-200 mt-0.5 leading-tight break-words">
                          {rec.savedBy || rec.delegateName || '-'}
                          {typeof rec.accuracyMeters === 'number' && (
                            <span className="font-mono text-[8.5px] font-bold text-slate-500 dark:text-slate-400"> (±{rec.accuracyMeters}م)</span>
                          )}
                        </div>
                      </div>

                      <div className={`px-1 py-0.5 rounded-md border ${cellClass}`}>
                        <div className="text-[8px] font-bold text-slate-500 dark:text-slate-400 leading-none">المسار</div>
                        <div className="text-[9.5px] font-black text-slate-800 dark:text-slate-200 mt-0.5 leading-tight break-words">
                          {rec.path || '-'}
                          {rec.customerType && (
                            <span className="text-[8.5px] font-bold text-teal-700 dark:text-teal-300"> • {rec.customerType}</span>
                          )}
                        </div>
                      </div>

                      <div className={`px-1 py-0.5 rounded-md border ${cellClass}`}>
                        <div className="text-[8px] font-bold text-slate-500 dark:text-slate-400 leading-none">تاريخ الحفظ</div>
                        <div className="text-[8.5px] font-mono font-black text-slate-700 dark:text-slate-300 mt-0.5 leading-tight" dir="ltr">
                          {formatEnglishDateTime(rec.savedAt || rec.timestamp, rec.dateString)}
                        </div>
                      </div>
                    </div>

                    {/* Compact GPS Coordinates Bar */}
                    <div
                      className={`flex items-center justify-between gap-2 px-2 py-1 rounded-md border ${
                        isDarkMode
                          ? 'bg-teal-950/30 border-teal-800/60'
                          : 'bg-teal-50/70 border-teal-200/90'
                      }`}
                    >
                      <span
                        dir="ltr"
                        className="font-mono text-[9.5px] font-black text-teal-700 dark:text-teal-300 select-all break-all leading-tight"
                      >
                        {coordsText}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleCopyCoords(`saved_${rec.id}`, coordsText)}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-teal-600 hover:bg-teal-500 active:scale-95 text-white text-[9.5px] font-black shrink-0 shadow-xs transition-all cursor-pointer"
                      >
                        {copiedCoordKey === `saved_${rec.id}` ? <Check className="w-2.5 h-2.5" /> : <Copy className="w-2.5 h-2.5" />}
                        <span>{copiedCoordKey === `saved_${rec.id}` ? 'تم' : 'نسخ'}</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Desktop Saved Shop Locations Table View */}
            <div className="hidden md:block overflow-x-auto max-h-[520px] overflow-y-auto rounded-xl border border-teal-200/80 dark:border-slate-700 shadow-xs">
              <table className="w-full table-auto text-[11px] sm:text-xs text-right">
                <thead
                  className={`sticky top-0 z-10 font-black ${
                    isDarkMode ? 'bg-slate-800 text-slate-200' : 'bg-teal-50 text-slate-800'
                  }`}
                >
                  <tr>
                    <th className="px-2 py-2 border-b border-teal-200/70 dark:border-slate-700">المحل والكود</th>
                    <th className="px-2 py-2 border-b border-teal-200/70 dark:border-slate-700">المندوب والمسار</th>
                    <th className="px-2 py-2 border-b border-teal-200/70 dark:border-slate-700">موقع المحل (GPS)</th>
                    <th className="px-2 py-2 border-b border-teal-200/70 dark:border-slate-700">تاريخ الحفظ</th>
                    {isAdminUser && (
                      <th className="px-2 py-2 border-b border-teal-200/70 dark:border-slate-700 text-center w-[88px]">إجراء</th>
                    )}
                  </tr>
                </thead>
                <tbody
                  className={`divide-y ${
                    isDarkMode ? 'divide-slate-800 bg-slate-900 text-slate-200' : 'divide-slate-200 bg-white text-slate-800'
                  }`}
                >
                  {visibleShopLocations.map((rec, idx) => {
                    const coordsText = rec.shopLocation || formatShopLocationString(rec.latitude, rec.longitude);
                    const isConfirmingDelete = confirmDeleteShopLocId === rec.id;
                    const duplicatePeers = duplicateCoordPeersMap.get(rec.id) || [];

                    return (
                      <tr
                        key={rec.id}
                        className={`transition-colors align-top ${
                          duplicatePeers.length > 0
                            ? isDarkMode
                              ? 'bg-amber-950/20 hover:bg-amber-950/35'
                              : 'bg-amber-50/60 hover:bg-amber-100/50'
                            : isDarkMode
                            ? 'hover:bg-slate-800/70'
                            : 'hover:bg-teal-50/40'
                        }`}
                      >
                        <td className="px-2 py-2">
                          <div className="flex items-center gap-1 flex-wrap">
                            <span className="font-mono text-[10px] text-slate-400">{idx + 1}.</span>
                            <MapPin className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400 shrink-0" />
                            <span className="font-black text-slate-900 dark:text-white leading-tight">{rec.customerName}</span>
                            <span className="px-1.5 py-0.5 rounded text-[9px] font-black bg-teal-500/15 text-teal-700 dark:text-teal-300 border border-teal-500/30">
                              محفوظ ✓
                            </span>
                            {duplicatePeers.length > 0 && (
                              <span
                                className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[9px] font-black bg-amber-500/20 text-amber-800 dark:text-amber-300 border border-amber-500/40"
                                title={`يشترك بنفس الإحداثيات مع: ${duplicatePeers.map((p) => `${p.customerName} (${p.customerCode})`).join('، ')}`}
                              >
                                <AlertTriangle className="w-2.5 h-2.5" />
                                <span>نفس إحداثيات: {duplicatePeers[0].customerName}</span>
                              </span>
                            )}
                          </div>
                          <div className="mt-0.5 flex items-center gap-1.5 flex-wrap text-[10px] text-slate-500 dark:text-slate-400">
                            <span className="font-mono font-bold">كود: {rec.customerCode || '-'}</span>
                            {rec.customerAddress && (
                              <span className="whitespace-normal break-words leading-relaxed" title={rec.customerAddress}>
                                • {rec.customerAddress}
                              </span>
                            )}
                          </div>
                        </td>

                        <td className="px-2 py-2">
                          <div className="flex items-center gap-1 flex-wrap">
                            <User className="w-3 h-3 text-slate-400 shrink-0" />
                            <span className="font-bold text-slate-800 dark:text-slate-200">{rec.savedBy || rec.delegateName || '-'}</span>
                            {typeof rec.accuracyMeters === 'number' && (
                              <span className="text-[9.5px] font-mono px-1 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400">
                                ±{rec.accuracyMeters}م
                              </span>
                            )}
                          </div>
                          <div className="mt-0.5 flex items-center gap-1 flex-wrap text-[10px] text-slate-600 dark:text-slate-400">
                            <span className="font-bold">{rec.path || '-'}</span>
                            {rec.customerType && (
                              <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 font-bold text-slate-600 dark:text-slate-300">
                                {rec.customerType}
                              </span>
                            )}
                          </div>
                        </td>

                        <td className="px-2 py-2">
                          <div className="flex items-center gap-1 flex-wrap">
                            <span
                              dir="ltr"
                              className="inline-flex items-center px-1.5 py-0.5 rounded-lg bg-teal-500/10 text-teal-700 dark:text-teal-300 border border-teal-500/30 font-mono text-[10px] font-black select-all"
                            >
                              {coordsText}
                            </span>
                            <button
                              type="button"
                              onClick={() => handleCopyCoords(`saved_${rec.id}`, coordsText)}
                              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-teal-600 hover:bg-teal-500 text-white text-[10px] font-black shrink-0 transition-colors cursor-pointer"
                              title="نسخ إحداثيات موقع المحل"
                            >
                              {copiedCoordKey === `saved_${rec.id}` ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                              <span>{copiedCoordKey === `saved_${rec.id}` ? 'تم' : 'نسخ'}</span>
                            </button>
                          </div>
                        </td>

                        <td className="px-2 py-2">
                          <div className="flex flex-col">
                            <span dir="ltr" className="text-[10px] text-slate-500 dark:text-slate-400 font-mono text-right">
                              {formatEnglishDateTime(rec.savedAt || rec.timestamp, rec.dateString)}
                            </span>
                            {rec.updatedAt && (
                              <span className="text-[9px] text-amber-600 dark:text-amber-400 font-bold">
                                عُدّل: <span dir="ltr" className="font-mono">{formatEnglishDateTime(rec.updatedAt)}</span>
                              </span>
                            )}
                          </div>
                        </td>

                        {isAdminUser && (
                          <td className="px-2 py-2 text-center">
                            <div className="flex items-center justify-center gap-1">
                              <button
                                type="button"
                                onClick={() => {
                                  const targetRecCode = isRealCustomerCode(rec.customerCode)
                                    ? normalizeLocationCode(rec.customerCode)
                                    : '';
                                  const matchedRoute =
                                    (targetRecCode
                                      ? routes.find((mr) => normalizeLocationCode(mr.customerCode) === targetRecCode)
                                      : undefined) ||
                                    routes.find((mr) => mr.id === rec.routeId) ||
                                    ({
                                      id: rec.routeId || rec.id,
                                      customerCode: rec.customerCode || '',
                                      customerName: rec.customerName,
                                      customerAddress: rec.customerAddress || '',
                                      customerType: rec.customerType || 'مفرد',
                                      path: rec.path || '',
                                      delegateName: rec.delegateName || '',
                                      delegateCode: rec.delegateCode || '',
                                      latitude: rec.latitude,
                                      longitude: rec.longitude,
                                      repLocationSaved: true,
                                    } as RouteItem);
                                  handleProceedToShopLocation(matchedRoute, rec);
                                }}
                                className="inline-flex items-center gap-0.5 px-1.5 py-1 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 text-amber-700 dark:text-amber-300 border border-amber-500/30 text-[10px] font-black transition-colors cursor-pointer"
                                title="تعديل إحداثيات موقع المحل"
                              >
                                <Edit3 className="w-3 h-3" />
                                <span>تعديل</span>
                              </button>

                              {isConfirmingDelete ? (
                                <div className="flex items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() => handleDeleteSavedShopLocation(rec)}
                                    className="px-1.5 py-1 rounded-md bg-rose-600 hover:bg-rose-500 text-white text-[10px] font-black cursor-pointer"
                                  >
                                    تأكيد
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteShopLocId(null)}
                                    className="px-1.5 py-1 rounded-md bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200 text-[10px] font-bold cursor-pointer"
                                  >
                                    إلغاء
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteShopLocId(rec.id)}
                                  className="p-1 text-slate-400 hover:text-rose-600 transition-colors rounded-lg cursor-pointer"
                                  title="حذف الموقع لإتاحة إعادة التحديد للمندوب"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
        </div>
      )}

      {/* New Section at End of Routes Page: New Customer Definition Requests (تعريف جديد) */}
      <NewCustomerDefinitionsSection
        definitions={newCustomerDefinitions}
        isAdminViewer={Boolean((currentUser?.isAdmin || isDataEntry) && currentUser?.role !== 'delegate')}
        isStrictAdmin={isStrictAdmin}
        currentDelegateName={currentUser?.name || currentUser?.delegateName || ''}
        currentDelegateCode={effectiveDelegateCode}
        currentUsername={currentUser?.username}
        isDarkMode={isDarkMode}
        onNotify={(title, message, type) => addToast?.({ title, message, type: type || 'info' })}
        onEditRejected={(rec) => {
          setEditingNewCustomerDef(rec);
          setShowNewCustomerDefModal(true);
        }}
      />

      {/* Shared Customer Issues Section at Bottom of Routes Page (Admin & Data Entry ONLY) */}
      {isAdminOrDataEntryViewer && (
        <CustomerIssuesSection
          routes={routes}
          isAdminOrDataEntry={isAdminOrDataEntryViewer}
          isStrictAdmin={isStrictAdmin}
          currentUserName={currentUser?.name || currentUser?.delegateName || currentUser?.username || ''}
          currentUserRole={isStrictAdmin ? 'admin' : 'dataEntry'}
          isDarkMode={isDarkMode}
          onNotify={(title, message, type) => addToast?.({ title, message, type: type || 'info' })}
          openAddModalTrigger={customerIssueModalTrigger}
        />
      )}

      {/* New Customer Definition Modal (تعريف جديد) */}
      <NewCustomerDefinitionModal
        isOpen={showNewCustomerDefModal}
        onClose={() => {
          setShowNewCustomerDefModal(false);
          setEditingNewCustomerDef(null);
        }}
        currentUser={currentUser}
        effectiveDelegateCode={effectiveDelegateCode}
        isDarkMode={isDarkMode}
        editingRecord={editingNewCustomerDef}
        onSuccess={(rec, isResubmit) => {
          setEditingNewCustomerDef(null);
          addToast?.({
            title: isResubmit ? 'تم تعديل الطلب وإعادة إرساله ✅' : 'تم إرسال تعريف المحل الجديد ✅',
            message: isResubmit
              ? `تم تصحيح بيانات (${rec.shopSignName}) وإعادة إرسالها للمراجعة من جديد.`
              : `تم إرسال بيانات (${rec.shopSignName}) بنجاح إلى الأدمن.`,
            type: 'success',
            delegateName: rec.delegateName,
          });
        }}
      />

      {/* Protein & New Products Request Modal (Section moved to التعويضات page) */}
      <ProteinProductRequestModal
        isOpen={showProteinRequestModal}
        onClose={() => setShowProteinRequestModal(false)}
        currentUser={currentUser}
        effectiveDelegateCode={effectiveDelegateCode}
        routes={routes}
        isDarkMode={isDarkMode}
        onSuccess={(rec) => {
          addToast?.({
            title: 'تم إرسال طلب المنتج بنجاح ✅',
            message: `تم إرسال طلب (${rec.productName}) للزبون (${rec.shopName}${rec.customerCode ? ` - كود ${rec.customerCode}` : ''}).`,
            type: 'success',
            delegateName: rec.delegateName,
          });
        }}
      />

      {/* Damaged Products Modal (exact same modal as تسجيل منتج تالف جديد in التعويضات/QC page) */}
      <DamagedProductsModal
        isOpen={showDamagedProductModal}
        onClose={() => setShowDamagedProductModal(false)}
        editingItem={null}
        onSave={handleSaveDamagedProduct}
        routes={routes}
        productsList={productsList}
        delegatesList={delegatesList}
        currentDelegateName={currentUser?.delegateName || currentUser?.name || ''}
        isDarkMode={isDarkMode}
      />

      {/* Entry Alert Modal for Admin & Data Entry: Pending Compensation/Expiry Shops on Today's Route */}
      {isAdminOrDataEntryViewer && !dismissedTodayCompAlert && todayRoutePendingCompShops.length > 0 && (
        <div
          className="fixed inset-0 z-[150] flex items-center justify-center p-3 sm:p-4 bg-black/70 backdrop-blur-sm animate-in fade-in duration-200"
          dir="rtl"
          onClick={() => setDismissedTodayCompAlert(true)}
        >
          <div
            className={`w-full max-w-lg max-h-[88vh] flex flex-col rounded-2xl border shadow-2xl overflow-hidden animate-in zoom-in-95 duration-200 ${
              isDarkMode
                ? 'bg-slate-900 border-amber-500/60 text-slate-100'
                : 'bg-white border-amber-300 text-slate-900'
            }`}
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="p-4 bg-gradient-to-l from-amber-500 via-orange-500 to-rose-500 text-white flex items-start justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <div className="p-2 rounded-xl bg-white/20 shrink-0 mt-0.5">
                  <AlertTriangle className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm sm:text-base font-black leading-tight">
                    تنبيه: محلات مسار اليوم ({routeDayInfo.todayDayName}) تحتاج إلى تعويض
                  </h3>
                  <p className="text-[11px] font-bold text-white/90 mt-0.5">
                    عدد المحلات بانتظار الموافقة: {todayRoutePendingCompShops.length} محل (تظهر محلات مسار اليوم فقط)
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setDismissedTodayCompAlert(true)}
                className="p-1 rounded-lg bg-white/15 hover:bg-white/25 text-white cursor-pointer shrink-0"
                title="إغلاق"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Body: Shop List */}
            <div className="p-3.5 overflow-y-auto space-y-2 flex-1">
              {todayRoutePendingCompShops.map((shop) => (
                <div
                  key={shop.key}
                  className={`p-3 rounded-xl border space-y-1.5 ${
                    isDarkMode
                      ? 'bg-slate-800/80 border-slate-700'
                      : 'bg-amber-50/60 border-amber-200'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <Store className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                      <span className="font-black text-xs sm:text-sm text-slate-900 dark:text-white">
                        {shop.shopName}
                      </span>
                      {shop.customerCode && (
                        <span className="font-mono text-[10px] font-bold text-slate-500 dark:text-slate-300">
                          ({shop.customerCode})
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      {shop.hasProtein && (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-teal-500/15 text-teal-800 dark:text-teal-200 border border-teal-500/30">
                          تعويض بروتين
                        </span>
                      )}
                      {shop.hasExpired && (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-rose-500/15 text-rose-800 dark:text-rose-200 border border-rose-500/30">
                          تعويض اكسباير
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="text-[11px] font-bold text-slate-600 dark:text-slate-300">
                    المندوب: <span className="text-slate-900 dark:text-white">{shop.delegateName || '-'}</span>
                  </div>
                  <div className="space-y-1 pt-0.5">
                    {shop.items.map((it) => (
                      <div
                        key={it.id}
                        className={`text-[11px] font-bold px-2 py-1 rounded-lg flex items-center justify-between gap-2 ${
                          isDarkMode ? 'bg-slate-900/70 text-slate-200' : 'bg-white text-slate-800 border border-slate-200/80'
                        }`}
                      >
                        <span className="truncate">
                          • {it.productName}
                        </span>
                        <div className="flex items-center gap-1.5 shrink-0">
                          {it.status === 'admin_review' && (
                            <span className="px-1.5 py-0.5 rounded text-[9px] font-black bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-500/30">
                              مراجعة الادارة
                            </span>
                          )}
                          {it.pieceCount && it.pieceCount > 0 ? (
                            <span className="text-[10px] font-black text-amber-700 dark:text-amber-300">
                              {it.pieceCount} قطعة
                            </span>
                          ) : null}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>

            {/* Footer */}
            <div className={`p-3 border-t flex flex-wrap items-center justify-between gap-2 ${
              isDarkMode ? 'bg-slate-900 border-slate-700' : 'bg-slate-50 border-slate-200'
            }`}>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setDismissedTodayCompAlert(true);
                    setActiveTab('qc');
                  }}
                  className="px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-black cursor-pointer transition-colors"
                >
                  الانتقال إلى صفحة التعويضات
                </button>
              </div>
              <button
                type="button"
                onClick={() => setDismissedTodayCompAlert(true)}
                className={`px-4 py-1.5 rounded-xl text-xs font-black border cursor-pointer ${
                  isDarkMode
                    ? 'bg-slate-800 hover:bg-slate-700 border-slate-600 text-white'
                    : 'bg-white hover:bg-slate-100 border-slate-300 text-slate-800'
                }`}
              >
                إغلاق
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delegate Explanatory Card before opening Expired or Protein Compensation Modal */}
      {pendingCompIntroType && (
        <div
          className="fixed inset-0 z-[145] flex items-center justify-center p-3 sm:p-4 bg-black/70 backdrop-blur-sm animate-in fade-in duration-200"
          dir="rtl"
          onClick={() => setPendingCompIntroType(null)}
        >
          <div
            className={`w-full max-w-md rounded-2xl border shadow-2xl overflow-hidden animate-in zoom-in-95 duration-200 ${
              isDarkMode
                ? pendingCompIntroType === 'expired'
                  ? 'bg-slate-900 border-rose-500/60 text-slate-100'
                  : 'bg-slate-900 border-teal-500/60 text-slate-100'
                : pendingCompIntroType === 'expired'
                ? 'bg-white border-rose-200 text-slate-900'
                : 'bg-white border-teal-200 text-slate-900'
            }`}
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div
              className={`px-3 py-2.5 text-white flex items-start justify-between gap-2 ${
                pendingCompIntroType === 'expired'
                  ? 'bg-gradient-to-l from-rose-600 to-rose-700'
                  : 'bg-gradient-to-l from-teal-600 to-teal-700'
              }`}
            >
              <div className="flex items-center gap-2">
                <div className="p-1.5 rounded-lg bg-white/20 shrink-0">
                  {pendingCompIntroType === 'expired' ? (
                    <CalendarX2 className="w-4 h-4" />
                  ) : (
                    <PackagePlus className="w-4 h-4" />
                  )}
                </div>
                <div>
                  <h3 className="text-[13px] sm:text-sm font-black leading-tight">
                    {pendingCompIntroType === 'expired'
                      ? 'ما فائدة زر «تعويض اكسباير»؟'
                      : 'ما فائدة زر «تعويض بروتين»؟'}
                  </h3>
                  <p className="text-[10.5px] font-bold text-white/90">
                    {pendingCompIntroType === 'expired'
                      ? 'مخصص لمنتجات الاكسباير لدى زبائن المفرد فقط'
                      : 'مخصص لتعويض منتجات البروتين والمنتجات الجديدة'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setPendingCompIntroType(null)}
                className="p-1 rounded-lg bg-white/15 hover:bg-white/25 text-white cursor-pointer shrink-0"
                title="إغلاق"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            {/* Body */}
            <div className="p-2.5 sm:p-3 space-y-2 text-right">
              <div
                className={`p-2 sm:p-2.5 rounded-xl border space-y-0.5 ${
                  isDarkMode
                    ? 'bg-slate-800/80 border-slate-700'
                    : pendingCompIntroType === 'expired'
                    ? 'bg-rose-50/70 border-rose-200'
                    : 'bg-teal-50/70 border-teal-200'
                }`}
              >
                <h4
                  className={`text-[11px] font-black ${
                    pendingCompIntroType === 'expired'
                      ? 'text-rose-700 dark:text-rose-300'
                      : 'text-teal-700 dark:text-teal-300'
                  }`}
                >
                  لماذا نستخدم هذا الزر؟
                </h4>
                <p className="text-[11px] font-bold leading-snug text-slate-700 dark:text-slate-200">
                  {pendingCompIntroType === 'expired'
                    ? 'لتوثيق أي منتج منتهي الصلاحية (اكسباير) لدى زبائن المفرد وإرساله مباشرةً إلى الإدارة مع صورة واضحة لتاريخ الاكسباير وعدد القطع قبل أن يُنسى أو يضيع حق الزبون.'
                    : 'لتوثيق منتجات البروتين أو المنتجات الجديدة التي تحتاج إلى تعويض لدى زبائنك وإرسالها مباشرةً إلى الإدارة بصور واضحة وتحديد عدد القطع بدقة.'}
                </p>
              </div>

              <div className="space-y-1">
                <h4 className="text-[11px] font-black text-slate-900 dark:text-white">
                  ما الفائدة منه؟
                </h4>
                <ul className="space-y-1 text-[11px] font-bold leading-snug text-slate-700 dark:text-slate-200">
                  <li className="flex items-start gap-1.5">
                    <CheckCircle2
                      className={`w-3.5 h-3.5 shrink-0 mt-0.5 ${
                        pendingCompIntroType === 'expired' ? 'text-rose-500' : 'text-teal-500'
                      }`}
                    />
                    <span>
                      يُرسل الطلب مباشرةً للإدارة وتستطيع متابعة حالته من صفحة التعويضات (مراجعة الادارة / تم ارسال ايميل به / تم التعويض / رفض).
                    </span>
                  </li>
                  <li className="flex items-start gap-1.5">
                    <CheckCircle2
                      className={`w-3.5 h-3.5 shrink-0 mt-0.5 ${
                        pendingCompIntroType === 'expired' ? 'text-rose-500' : 'text-teal-500'
                      }`}
                    />
                    <span>
                      حفظ سجل موثق باسم المحل والمنتج والكمية والصور لحفظ حق الزبون والمندوب.
                    </span>
                  </li>
                </ul>
              </div>

              <div
                className={`px-2.5 py-1.5 rounded-xl border text-[10.5px] font-black flex items-center gap-1.5 ${
                  isDarkMode
                    ? 'bg-amber-950/40 border-amber-600/50 text-amber-200'
                    : 'bg-amber-50 border-amber-200 text-amber-900'
                }`}
              >
                <AlertTriangle className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                <span>
                  {pendingCompIntroType === 'expired'
                    ? 'مسموح لزبائن المفرد فقط (لا يشمل زبائن الجملة) ويتطلب 4 صور واضحة.'
                    : 'مخصص لأصناف البروتين والمنتج الجديد ويتطلب إرفاق 4 صور واضحة.'}
                </span>
              </div>
            </div>

            {/* Footer */}
            <div
              className={`px-2.5 py-2 border-t flex items-center justify-end gap-1.5 ${
                isDarkMode ? 'bg-slate-900 border-slate-700' : 'bg-slate-50 border-slate-200'
              }`}
            >
              <button
                type="button"
                onClick={() => setPendingCompIntroType(null)}
                className={`px-3 py-1.5 rounded-xl text-[11px] font-bold border cursor-pointer ${
                  isDarkMode
                    ? 'bg-slate-800 hover:bg-slate-700 border-slate-600 text-slate-100'
                    : 'bg-white hover:bg-slate-100 border-slate-300 text-slate-800'
                }`}
              >
                إغلاق
              </button>
              <button
                type="button"
                onClick={() => {
                  const target = pendingCompIntroType;
                  setPendingCompIntroType(null);
                  if (target === 'expired') {
                    setShowExpiredFineWarningModal(true);
                  } else if (target === 'protein') {
                    setShowProteinRequestModal(true);
                  }
                }}
                className={`px-3.5 py-1.5 rounded-xl text-white text-[11px] font-black shadow-sm cursor-pointer transition-colors ${
                  pendingCompIntroType === 'expired'
                    ? 'bg-rose-600 hover:bg-rose-500'
                    : 'bg-teal-600 hover:bg-teal-500'
                }`}
              >
                فهمت، متابعة الإرسال
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Second Important Warning Modal after Expired Intro Modal (Delegate Accountability Notice) */}
      {showExpiredFineWarningModal && (
        <div
          className="fixed inset-0 z-[146] flex items-center justify-center p-2.5 sm:p-4 bg-black/75 backdrop-blur-sm animate-in fade-in duration-200"
          dir="rtl"
          onClick={() => setShowExpiredFineWarningModal(false)}
        >
          <div
            className={`w-full max-w-md rounded-2xl border shadow-2xl overflow-hidden animate-in zoom-in-95 duration-200 ${
              isDarkMode
                ? 'bg-slate-900 border-amber-500/70 text-slate-100'
                : 'bg-white border-amber-300 text-slate-900'
            }`}
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="px-3 py-2.5 text-white bg-gradient-to-l from-amber-600 to-rose-700 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <div className="p-1.5 rounded-lg bg-white/20 shrink-0">
                  <AlertTriangle className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-[13px] sm:text-sm font-black leading-tight">
                    تنبيه مهم حول حفظ المنتجات
                  </h3>
                  <p className="text-[10.5px] font-bold text-white/90">
                    يُرجى القراءة والالتزام قبل رفع طلب الاكسباير
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowExpiredFineWarningModal(false)}
                className="p-1 rounded-lg bg-white/15 hover:bg-white/25 text-white cursor-pointer shrink-0"
                title="إغلاق"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            {/* Body */}
            <div className="p-2.5 sm:p-3 space-y-2 text-right">
              <div
                className={`p-2 sm:p-2.5 rounded-xl border space-y-0.5 ${
                  isDarkMode
                    ? 'bg-slate-800/80 border-slate-700'
                    : 'bg-amber-50/70 border-amber-200'
                }`}
              >
                <h4 className="text-[11px] font-black text-amber-700 dark:text-amber-300">
                  تعليمات إلزامية للمندوب
                </h4>
                <p className="text-[11px] font-bold leading-snug text-slate-700 dark:text-slate-200">
                  يجب التنسيق المسبق مع الزبون وإقناعه بالاحتفاظ بالمنتجات المنتهية الصلاحية (الاكسباير) وعدم إتلافها أو التخلص منها، لحين صدور موافقة الإدارة واستلامها فعلياً من قِبل الموزع لإرجاعها إلى مخزن الشركة.
                </p>
              </div>

              <div
                className={`p-2 sm:p-2.5 rounded-xl border flex items-start gap-2 ${
                  isDarkMode
                    ? 'bg-rose-950/50 border-rose-500/60 text-rose-100'
                    : 'bg-rose-50 border-rose-300 text-rose-900'
                }`}
              >
                <AlertTriangle className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
                <p className="text-[11px] font-black leading-snug">
                  في حال قيام الزبون بإتلاف المنتج قبل استلامه من الموزع، سيتم تغريم المندوب قيمة المنتج كاملةً، وذلك لعدم التنسيق مع الزبون وإقناعه بإبقاء المنتجات لديه لحين إرجاعها وفق الإجراءات المعتمدة.
                </p>
              </div>

              <div
                className={`p-2 sm:p-2.5 rounded-xl border space-y-1.5 ${
                  isDarkMode
                    ? 'bg-slate-800/90 border-rose-500/40 text-slate-100'
                    : 'bg-slate-50 border-rose-200 text-slate-800'
                }`}
              >
                <div className="flex items-center gap-1.5 text-[11px] font-black text-rose-700 dark:text-rose-300">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                  <span>الأصناف التالية غير مشمولة في الاكسباير:</span>
                </div>
                <div className="flex flex-wrap gap-1">
                  {['قشطة', 'جبن', 'دوغ', 'لبن', 'جبن ويلي', 'حليب بطل', 'حليب باكيت'].map((excludedItem) => (
                    <span
                      key={excludedItem}
                      className={`px-2 py-0.5 rounded-lg text-[10.5px] font-black border ${
                        isDarkMode
                          ? 'bg-rose-950/50 border-rose-700/60 text-rose-200'
                          : 'bg-rose-50 border-rose-200 text-rose-800'
                      }`}
                    >
                      {excludedItem}
                    </span>
                  ))}
                </div>
                <p className="text-[10.5px] font-bold text-slate-600 dark:text-slate-300 leading-tight">
                  هذه الأصناف لا يتم شمولها في الاكسباير.
                </p>
              </div>

              <ul className="space-y-1 text-[10.5px] font-bold leading-snug text-slate-700 dark:text-slate-200">
                <li className="flex items-start gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5 text-amber-500 shrink-0 mt-0.5" />
                  <span>وضّح للزبون أن بقاء المنتج وتسليمه للموزع شرط أساسي لإتمام التعويض.</span>
                </li>
                <li className="flex items-start gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5 text-amber-500 shrink-0 mt-0.5" />
                  <span>تأكد من حفظ المنتجات في مكان آمن لدى الزبون لحين وصول الموزع.</span>
                </li>
              </ul>
            </div>

            {/* Footer */}
            <div
              className={`px-2.5 py-2 border-t flex items-center justify-end gap-1.5 ${
                isDarkMode ? 'bg-slate-900 border-slate-700' : 'bg-slate-50 border-slate-200'
              }`}
            >
              <button
                type="button"
                onClick={() => setShowExpiredFineWarningModal(false)}
                className={`px-3 py-1.5 rounded-xl text-[11px] font-bold border cursor-pointer ${
                  isDarkMode
                    ? 'bg-slate-800 hover:bg-slate-700 border-slate-600 text-slate-100'
                    : 'bg-white hover:bg-slate-100 border-slate-300 text-slate-800'
                }`}
              >
                إلغاء
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowExpiredFineWarningModal(false);
                  setShowExpiredRequestModal(true);
                }}
                className="px-3.5 py-1.5 rounded-xl text-white text-[11px] font-black bg-rose-600 hover:bg-rose-500 shadow-sm cursor-pointer transition-colors"
              >
                فهمت، المتابعة لرفع الطلب
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Expired Products Request Modal (زبائن المفرد فقط) */}
      <ExpiredProductRequestModal
        isOpen={showExpiredRequestModal}
        onClose={() => setShowExpiredRequestModal(false)}
        currentUser={currentUser}
        effectiveDelegateCode={effectiveDelegateCode}
        routes={routes}
        isDarkMode={isDarkMode}
        onSuccess={(rec) => {
          addToast?.({
            title: 'تم إرسال طلب الاكسباير بنجاح ✅',
            message: `تم إرسال طلب الاكسباير (${rec.productName}) للزبون المفرد (${rec.shopName}${rec.customerCode ? ` - كود ${rec.customerCode}` : ''}).`,
            type: 'success',
            delegateName: rec.delegateName,
          });
        }}
      />

      {/* Unsuccessful Visits & Red Unvisited Shops Section at End of Routes Page (خاص بالأدمن ومدخل البيانات - يضم الفقرتين معاً) */}
      <div ref={unsuccessfulSectionRef}>
        {(currentUser?.isAdmin || isDataEntry) && (
          <UnsuccessfulVisitsSection
            visits={unsuccessfulVisits}
            onDeleteVisit={handleDeleteUnsuccessfulVisit}
            todayDateString={baghdadStatus.todayBaghdad || new Date().toISOString().split('T')[0]}
            todayRouteDayName={routeDayInfo.todayDayName}
            formattedClosingTime={formattedTargetTime}
            isPastClosing={Boolean(baghdadStatus.isPastClosing)}
            completedDelegatesCount={completedDelegatesCountToday}
            todayLiveRedShops={todayLiveRedShops}
            savedRedSnapshots={dailyUnvisitedSnapshots}
            onDeleteRedShopRow={handleDeleteUnvisitedShopRow}
            onDeleteRedDaySnapshot={handleDeleteUnvisitedDaySnapshot}
            isDarkMode={isDarkMode}
            externalSearchQuery={focusedUnsuccessfulQuery}
            onNotify={(title, message, type) => addToast?.({ title, message, type: type || 'info' })}
          />
        )}
      </div>

      {/* Customer Visit Modal (عند النقر على زيارة في الخريطة) */}
      <CustomerVisitModal
        isOpen={Boolean(customerVisitModalRoute)}
        onClose={() => setCustomerVisitModalRoute(null)}
        route={customerVisitModalRoute}
        onSelectCreateInvoice={(route) => {
          handleDirectCreateInvoiceFromMap(route);
        }}
        onSelectUnsuccessfulVisit={(route) => {
          setUnsuccessfulVisitTargetRoute(route);
        }}
        isDarkMode={isDarkMode}
        debtBlockInfo={
          customerVisitModalRoute
            ? (() => {
                const st = getCustomerDebtBlockStatus(
                  customerVisitModalRoute.customerCode,
                  customerVisitModalRoute.customerName
                );
                return {
                  isBlocked: !isStrictAdmin && st.isInvoiceBlocked,
                  totalAmount: st.totalDebtAmount,
                  dueDate: st.earliestDueDate,
                  hasDueDebt: st.hasDueDebt,
                };
              })()
            : undefined
        }
      />

      {/* Unsuccessful Visit Modal (التقاط صورة للبراد وذكر السبب) */}
      <UnsuccessfulVisitModal
        isOpen={Boolean(unsuccessfulVisitTargetRoute)}
        onClose={() => setUnsuccessfulVisitTargetRoute(null)}
        route={unsuccessfulVisitTargetRoute}
        currentUser={currentUser}
        effectiveDelegateCode={effectiveDelegateCode}
        isDarkMode={isDarkMode}
        onSuccess={(rec) => {
          setUnsuccessfulVisits((prev) => [rec, ...prev.filter((v) => v.id !== rec.id)]);
        }}
        onNotify={(title, message, type) => addToast?.({ title, message, type: type || 'info' })}
      />

      {/* Choice Modal (Step 1) - Redesigned Mobile Bottom Sheet / Desktop Dialog */}
      {actionModalRoute && actionModalStep === 'choice' && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-950/55 backdrop-blur-xs animate-in fade-in duration-150"
          onClick={() => { setActionModalRoute(null); setActionModalStep(null); }}
          dir="rtl"
        >
          <div
            className={`w-full sm:max-w-[400px] rounded-t-3xl sm:rounded-2xl shadow-2xl border-t sm:border text-right overflow-hidden animate-in slide-in-from-bottom-4 sm:zoom-in-95 duration-200 ${
              isDarkMode ? 'bg-slate-900 border-slate-700/80 text-white' : 'bg-white border-slate-200 text-slate-900'
            }`}
            onClick={(e) => e.stopPropagation()}
          >
            {/* Mobile Drag Handle */}
            <div className="sm:hidden pt-2.5 flex justify-center">
              <div className="w-10 h-1 rounded-full bg-slate-300 dark:bg-slate-700" />
            </div>

            {/* Clean Header */}
            <div
              className={`px-5 pt-3.5 pb-4 sm:py-4 border-b flex items-start justify-between gap-3 ${
                isDarkMode ? 'border-slate-800' : 'border-slate-100'
              }`}
            >
              <div className="min-w-0 space-y-1">
                <p className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
                  إجراء على المحل
                </p>
                <h3 className="font-black text-base sm:text-lg text-slate-900 dark:text-white leading-snug truncate">
                  {actionModalRoute.customerName}
                </h3>
                <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11.5px] font-bold text-slate-500 dark:text-slate-400">
                  <span className="font-mono tabular-nums">كود {actionModalRoute.customerCode}</span>
                  {(actionModalRoute.customerAddress || actionModalRoute.path) && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="truncate max-w-[230px]">
                        {actionModalRoute.customerAddress || actionModalRoute.path}
                      </span>
                    </>
                  )}
                </div>
              </div>
              <button
                type="button"
                onClick={() => { setActionModalRoute(null); setActionModalStep(null); }}
                className="w-9 h-9 rounded-xl flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer shrink-0"
                aria-label="إغلاق"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {(() => {
              const delName = actionModalRoute.delegateName || currentUser?.name || currentUser?.delegateName || '';
              const normDel = normalizeArabic(delName);
              const customTimerInfo = delegateCustomTimes[delName] || delegateCustomTimes[normDel];

              const modalDebtStatus = getCustomerDebtBlockStatus(
                actionModalRoute.customerCode,
                actionModalRoute.customerName
              );
              const isPrivilegedUser = Boolean(currentUser?.isAdmin || isDataEntry);

              let isSalesClosedByTime = Boolean(baghdadStatus?.isPastClosing);
              let isSalesCompleted = Boolean(
                completedDelegates[delName] ||
                completedDelegates[normDel] ||
                isDelegateCompletedToday(actionModalRoute.delegateName, actionModalRoute.delegateCode)
              );

              let hasActiveCustomExtension = false;
              let customLockTimeFormatted = '';

              if (customTimerInfo && customTimerInfo.active) {
                if (customTimerInfo.expireAtTimestamp) {
                  const nowMs = Date.now();
                  if (nowMs < customTimerInfo.expireAtTimestamp) {
                    isSalesClosedByTime = false;
                    isSalesCompleted = false;
                    hasActiveCustomExtension = true;
                    const remainingMs = customTimerInfo.expireAtTimestamp - nowMs;
                    const remainingMins = Math.max(1, Math.ceil(remainingMs / (60 * 1000)));
                    customLockTimeFormatted = `${remainingMins} دقيقة (${formatTo12HourArabic(customTimerInfo.customTime)})`;
                  } else {
                    isSalesClosedByTime = true;
                  }
                } else if (customTimerInfo.customTime) {
                  const now = new Date();
                  const timeFormatter = new Intl.DateTimeFormat('en-US', {
                    timeZone: 'Asia/Baghdad',
                    hour12: false,
                    hour: 'numeric',
                    minute: 'numeric',
                    second: 'numeric',
                  });
                  const parts = timeFormatter.formatToParts(now);
                  const hour = parseInt(parts.find((p) => p.type === 'hour')?.value || '0', 10);
                  const minute = parseInt(parts.find((p) => p.type === 'minute')?.value || '0', 10);
                  const second = parseInt(parts.find((p) => p.type === 'second')?.value || '0', 10);
                  const currentSeconds = hour * 3600 + minute * 60 + second;

                  const [hStr, mStr] = customTimerInfo.customTime.split(':');
                  const targetHours = parseInt(hStr || '21', 10);
                  const targetMinutes = parseInt(mStr || '00', 10);
                  const targetSeconds = targetHours * 3600 + targetMinutes * 60;

                  if (currentSeconds < targetSeconds) {
                    isSalesClosedByTime = false;
                    isSalesCompleted = false;
                    hasActiveCustomExtension = true;
                    customLockTimeFormatted = formatTo12HourArabic(customTimerInfo.customTime);
                  } else {
                    isSalesClosedByTime = true;
                  }
                }
              }

              const isDebtLocked = !isStrictAdmin && modalDebtStatus.isInvoiceBlocked;

              let disabledReason = '';
              if (isDebtLocked) {
                disabledReason = 'ممنوع إنشاء فاتورة لذكر كود الزبون في جدول الديون (مستحق أو غير مستحق)';
              } else if (isSalesCompleted) {
                disabledReason = 'تم إكمال مبيعات اليوم لهذا المندوب';
              } else if (isSalesClosedByTime) {
                disabledReason = 'انتهى وقت المبيعات المتاحة لهذا اليوم';
              }

              const isNewOrderDisabled = isDebtLocked || (!isPrivilegedUser && Boolean(disabledReason));

              // Check whether shop already has saved map coordinates (hydrating from routes + savedShopLocations)
              const savedLocForModal = getSavedLocationForRoute(actionModalRoute);
              const matchedEnrichedRoute = enrichedRoutes.find(
                (er) =>
                  er.id === actionModalRoute.id ||
                  (actionModalRoute.customerCode &&
                    String(er.customerCode || '').trim() === String(actionModalRoute.customerCode).trim())
              );
              const resolvedModalRoute = matchedEnrichedRoute || actionModalRoute;
              const { latitude: shopLat, longitude: shopLng } = resolveRouteCoordinatesWithCache(
                resolvedModalRoute,
                cachedShopCoordsMap
              );
              const effectiveShopLat = shopLat ?? (savedLocForModal ? savedLocForModal.latitude : null);
              const effectiveShopLng = shopLng ?? (savedLocForModal ? savedLocForModal.longitude : null);
              const hasShopCoordinates = effectiveShopLat !== null && effectiveShopLng !== null;
              const isShopLocationSavedPermanently = Boolean(
                savedLocForModal || resolvedModalRoute.repLocationSaved || hasShopCoordinates
              );

              const currentDistanceMeters =
                hasShopCoordinates && repLiveCoords && effectiveShopLat !== null && effectiveShopLng !== null
                  ? Math.round(
                      calculateHaversineDistanceMeters(
                        repLiveCoords.latitude,
                        repLiveCoords.longitude,
                        effectiveShopLat,
                        effectiveShopLng
                      )
                    )
                  : null;
              const isWithinGeofence =
                hasShopCoordinates &&
                currentDistanceMeters !== null &&
                currentDistanceMeters <= geofenceRadiusMeters;
              const isLocationExempt = isRouteLocationExempt(resolvedModalRoute);
              const isWithinGeofenceOrNoCoords =
                isPrivilegedUser || !hasShopCoordinates || isWithinGeofence || isLocationExempt;
              const isGeofenceBlocked = !isWithinGeofenceOrNoCoords;

              // For Admin: ALWAYS keep all options visible in Shop Action Modal
              // For Reps: hide Create Invoice & Shop Location when shop already has saved/pinned map coordinates UNLESS location-exempt / temporarily shifted
              const shouldShowNewOrderSectionInModal = isAdminUser || !hasShopCoordinates || isLocationExempt;
              const shouldShowCreateInvoiceButton =
                shouldShowNewOrderSectionInModal &&
                !isDebtLocked &&
                (isPrivilegedUser || (!isSalesCompleted && !isSalesClosedByTime && !isGeofenceBlocked && !isNewOrderDisabled));
              const showShopLocationButton = isStrictAdmin || !isShopLocationSavedPermanently;
              const isEditingExistingLoc = Boolean(isShopLocationSavedPermanently);

              return (
                <div className="p-4 sm:p-5 space-y-2.5">
                  {/* Contextual Notices (calm inline hints) */}
                  {shouldShowNewOrderSectionInModal && hasActiveCustomExtension && !isSalesClosedByTime && (
                    <div
                      className={`px-3.5 py-2.5 rounded-xl text-xs font-bold flex items-center justify-between gap-2 ${
                        isDarkMode ? 'bg-amber-950/45 text-amber-200' : 'bg-amber-50 text-amber-900'
                      }`}
                    >
                      <span className="flex items-center gap-2">
                        <Clock className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                        <span>إنشاء الفواتير متاح حتى</span>
                      </span>
                      <span className="font-mono tabular-nums font-black">{customLockTimeFormatted}</span>
                    </div>
                  )}

                  {shouldShowNewOrderSectionInModal && !isPrivilegedUser && !isSalesCompleted && !isSalesClosedByTime && !isDebtLocked && (
                    isLocationExempt ? (
                      <div
                        className={`px-3.5 py-2.5 rounded-xl text-[11.5px] font-bold flex items-start gap-2 leading-snug ${
                          isDarkMode ? 'bg-indigo-950/45 text-indigo-200' : 'bg-indigo-50 text-indigo-800'
                        }`}
                      >
                        <Unlock className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0 mt-0.5" />
                        <span>
                          {isRouteOverrideActive(resolvedModalRoute)
                            ? 'تم تحويل مسار هذا المحل مؤقتاً — مستثنى من شرط الموقع حتى 9:00 مساءً.'
                            : 'تم استثناء هذا المحل من شرط الموقع والمسافة حتى 9:00 مساءً.'}
                        </span>
                      </div>
                    ) : !hasShopCoordinates ? (
                      <div
                        className={`px-3.5 py-2 rounded-xl text-[11.5px] font-bold flex items-center gap-2 ${
                          isDarkMode ? 'bg-slate-800/80 text-slate-300' : 'bg-slate-100 text-slate-600'
                        }`}
                      >
                        <MapPin className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                        <span>لا توجد إحداثيات مسجلة لهذا المحل بعد — يمكنك إنشاء الفاتورة</span>
                      </div>
                    ) : null
                  )}

                  {/* 1. إنشاء فاتورة (Primary Action) */}
                  {shouldShowCreateInvoiceButton && (
                    <button
                      type="button"
                      onClick={() => handleProceedToNewOrder(actionModalRoute)}
                      className="group w-full min-h-[64px] px-4 py-3 rounded-2xl bg-emerald-600 hover:bg-emerald-500 active:scale-[0.985] text-white transition-all flex items-center justify-between gap-3 cursor-pointer shadow-sm shadow-emerald-600/20"
                    >
                      <span className="flex items-center gap-3.5 min-w-0">
                        <span className="w-11 h-11 rounded-xl bg-white/18 flex items-center justify-center shrink-0">
                          <ShoppingBag className="w-5 h-5" />
                        </span>
                        <span className="text-right min-w-0">
                          <span className="block text-[15px] font-black leading-tight">إنشاء فاتورة</span>
                          <span className="block text-[11.5px] font-bold text-emerald-100 mt-0.5">
                            بدء طلب جديد للزبون
                          </span>
                        </span>
                      </span>
                      <ChevronLeft className="w-5 h-5 text-white/80 shrink-0 transition-transform group-hover:-translate-x-0.5" />
                    </button>
                  )}

                  {/* Disabled state for إنشاء فاتورة */}
                  {((shouldShowNewOrderSectionInModal && isNewOrderDisabled) || isDebtLocked) && (isDebtLocked || (!isSalesCompleted && !isSalesClosedByTime)) && (
                    <div
                      className={`w-full px-4 py-3.5 rounded-2xl border space-y-1.5 ${
                        isDarkMode
                          ? 'bg-slate-800/60 border-slate-700/80 text-slate-300'
                          : 'bg-slate-50 border-slate-200 text-slate-600'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="flex items-center gap-3">
                          <span className="w-10 h-10 rounded-xl bg-slate-200/80 dark:bg-slate-700/70 flex items-center justify-center text-slate-400 shrink-0">
                            <Lock className="w-4 h-4" />
                          </span>
                          <span className="text-sm font-black text-slate-500 dark:text-slate-400">إنشاء فاتورة</span>
                        </span>
                        <span className="text-[11px] font-black text-rose-600 dark:text-rose-400">غير متاح</span>
                      </div>
                      <p className="text-[11.5px] font-bold text-rose-600 dark:text-rose-400 leading-snug pr-[52px]">
                        {disabledReason}
                      </p>
                      {isDebtLocked && modalDebtStatus.totalDebtAmount > 0 && (
                        <p className="text-[11px] font-bold text-slate-500 dark:text-slate-400 pr-[52px] tabular-nums">
                          {formatDebtAmount(modalDebtStatus.totalDebtAmount)} د.ع · {modalDebtStatus.hasDueDebt ? 'مستحق' : 'غير مستحق'}
                          {modalDebtStatus.earliestDueDate ? ` · سداد: ${modalDebtStatus.earliestDueDate}` : ''}
                        </p>
                      )}
                    </div>
                  )}

                  {/* 2. موقع المحل */}
                  {showShopLocationButton && (
                    <button
                      type="button"
                      onClick={() => handleProceedToShopLocation(resolvedModalRoute, savedLocForModal)}
                      className={`group w-full min-h-[62px] px-4 py-3 rounded-2xl border transition-all active:scale-[0.985] flex items-center justify-between gap-3 cursor-pointer ${
                        isDarkMode
                          ? 'bg-slate-800/55 hover:bg-slate-800 border-slate-700/80 text-white'
                          : 'bg-slate-50/80 hover:bg-slate-100/90 border-slate-200/90 text-slate-900'
                      }`}
                    >
                      <span className="flex items-center gap-3.5 min-w-0">
                        <span
                          className={`w-11 h-11 rounded-xl flex items-center justify-center shrink-0 ${
                            isDarkMode ? 'bg-teal-500/15 text-teal-400' : 'bg-teal-500/10 text-teal-700'
                          }`}
                        >
                          <MapPin className="w-5 h-5" />
                        </span>
                        <span className="text-right min-w-0">
                          <span className="block text-[15px] font-black leading-tight">موقع المحل</span>
                          <span className="block text-[11.5px] font-bold text-slate-500 dark:text-slate-400 mt-0.5">
                            {isEditingExistingLoc ? 'عرض أو تعديل إحداثيات الموقع' : 'تحديد وحفظ موقع المحل على الخريطة'}
                          </span>
                        </span>
                      </span>
                      <ChevronLeft className="w-5 h-5 text-slate-400 shrink-0 transition-transform group-hover:-translate-x-0.5" />
                    </button>
                  )}

                  {/* 3. ملاحظات */}
                  <button
                    type="button"
                    onClick={handleProceedToOtherInfo}
                    className={`group w-full min-h-[62px] px-4 py-3 rounded-2xl border transition-all active:scale-[0.985] flex items-center justify-between gap-3 cursor-pointer ${
                      isDarkMode
                        ? 'bg-slate-800/55 hover:bg-slate-800 border-slate-700/80 text-white'
                        : 'bg-slate-50/80 hover:bg-slate-100/90 border-slate-200/90 text-slate-900'
                    }`}
                  >
                    <span className="flex items-center gap-3.5 min-w-0">
                      <span
                        className={`w-11 h-11 rounded-xl flex items-center justify-center shrink-0 ${
                          isDarkMode ? 'bg-blue-500/15 text-blue-400' : 'bg-blue-500/10 text-blue-700'
                        }`}
                      >
                        <FileText className="w-5 h-5" />
                      </span>
                      <span className="text-right min-w-0">
                        <span className="block text-[15px] font-black leading-tight">ملاحظات</span>
                        <span className="block text-[11.5px] font-bold text-slate-500 dark:text-slate-400 mt-0.5">
                          تسجيل أو إضافة ملاحظة للزبون
                        </span>
                      </span>
                    </span>
                    <ChevronLeft className="w-5 h-5 text-slate-400 shrink-0 transition-transform group-hover:-translate-x-0.5" />
                  </button>

                  {/* Mobile quick dismiss */}
                  <button
                    type="button"
                    onClick={() => { setActionModalRoute(null); setActionModalStep(null); }}
                    className={`sm:hidden w-full min-h-[44px] mt-1 rounded-xl text-sm font-bold transition-colors cursor-pointer ${
                      isDarkMode
                        ? 'text-slate-300 hover:bg-slate-800'
                        : 'text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    إلغاء
                  </button>
                </div>
              );
            })()}
          </div>
        </div>
      )}

      {/* Other Info Modal (Step 2) */}
      {actionModalRoute && actionModalStep === 'other_info' && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-md animate-in fade-in duration-200"
          onClick={() => { setActionModalRoute(null); setActionModalStep(null); }}
          dir="rtl"
        >
          <div
            className={`w-full max-w-xl rounded-2xl p-5 sm:p-6 shadow-2xl border text-right space-y-4 max-h-[90vh] overflow-y-auto animate-in zoom-in-95 duration-200 ${
              isDarkMode ? 'bg-slate-900 border-slate-700 text-white' : 'bg-white border-slate-200 text-slate-900'
            }`}
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <div className="p-2 rounded-xl bg-blue-500/15 text-blue-600 dark:text-blue-400">
                  <FileText className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-black text-sm sm:text-base text-slate-900 dark:text-white">ملاحظات - {actionModalRoute.customerName}</h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 font-bold">كود: {actionModalRoute.customerCode} {actionModalRoute.customerAddress ? `| ${actionModalRoute.customerAddress}` : ''}</p>
                </div>
              </div>
              <button
                onClick={() => { setActionModalRoute(null); setActionModalStep(null); }}
                className="p-1 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Grid layout for Preset Options & Notes */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {/* Preset Options List */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="block text-xs font-black text-slate-700 dark:text-slate-300">
                    اختر من القائمة التالية:
                  </label>
                  {(currentUser?.isAdmin || isDataEntry) && (
                    <span className="text-[10px] font-bold text-emerald-600 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/60 px-2 py-0.5 rounded-full">
                      تحكم الأدمن
                    </span>
                  )}
                </div>

                <div className="space-y-1.5 max-h-[220px] overflow-y-auto p-1.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50">
                  {availableOptions.map((opt) => {
                    const isSelected = selectedOption === opt;
                    const isPrivileged = Boolean(currentUser?.isAdmin || isDataEntry);

                    return (
                      <div key={opt} className="flex items-center gap-1 group">
                        <button
                          type="button"
                          onClick={() => setSelectedOption(opt)}
                          className={`flex-1 text-right p-2.5 rounded-lg text-xs font-bold transition-all flex items-center justify-between cursor-pointer ${
                            isSelected
                              ? 'bg-blue-600 text-white shadow-xs font-black ring-2 ring-blue-400/50'
                              : isDarkMode
                              ? 'bg-slate-900 text-slate-200 hover:bg-slate-800'
                              : 'bg-white text-slate-800 hover:bg-slate-100 border border-slate-200'
                          }`}
                        >
                          <span>{opt}</span>
                          {isSelected && <CheckCircle2 className="w-4 h-4 shrink-0 text-white" />}
                        </button>

                        {isPrivileged && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleDeleteCustomOption(opt);
                            }}
                            className="p-2 text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/50 rounded-lg transition-colors cursor-pointer shrink-0"
                            title={`حذف الخيار "${opt}" من القائمة`}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>

                {/* Admin Add New Option Form */}
                {(currentUser?.isAdmin || isDataEntry) && (
                  <div className="flex items-center gap-1.5 pt-1">
                    <input
                      type="text"
                      value={newOptionInput}
                      onChange={(e) => setNewOptionInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleAddCustomOption();
                        }
                      }}
                      placeholder="إضافة خيار جديد للقائمة..."
                      className={`flex-1 p-2 rounded-xl border text-xs font-bold ${
                        isDarkMode ? 'bg-slate-900 border-slate-700 text-white' : 'bg-white border-slate-300 text-slate-900'
                      }`}
                    />
                    <button
                      type="button"
                      onClick={handleAddCustomOption}
                      className="px-3 py-2 bg-emerald-600 hover:bg-emerald-500 active:scale-95 text-white rounded-xl text-xs font-black shrink-0 transition-all cursor-pointer flex items-center gap-1 shadow-xs"
                      title="إضافة الخيار الجديد إلى القائمة"
                    >
                      <PlusCircle className="w-3.5 h-3.5" />
                      <span>إضافة</span>
                    </button>
                  </div>
                )}
              </div>

              {/* Freeform Notes Section */}
              <div className="space-y-2 flex flex-col justify-between">
                <div>
                  <label className="block text-xs font-black text-slate-700 dark:text-slate-300 mb-1">
                    فقرة ملاحظات:
                  </label>
                  <textarea
                    rows={7}
                    value={otherInfoNotesInput}
                    onChange={(e) => setOtherInfoNotesInput(e.target.value)}
                    placeholder="اكتب تفاصيل أو ملاحظات المندوب حول هذا المحل..."
                    className={`w-full p-3 rounded-xl border text-xs font-bold transition-all focus:outline-none focus:ring-2 focus:ring-blue-500 resize-none ${
                      isDarkMode ? 'bg-slate-900 border-slate-700 text-white' : 'bg-slate-50 border-slate-300 text-slate-900'
                    }`}
                  />
                </div>

                <p className="text-[10px] text-slate-500 dark:text-slate-400 font-bold">
                  تظهر هذه الملاحظات في أسفل صفحة المسارات للمندوب وللأدمن.
                </p>
              </div>
            </div>

            {/* Modal Buttons */}
            <div className="flex items-center gap-3 pt-3 border-t border-slate-200 dark:border-slate-800">
              <button
                type="button"
                disabled={isSubmittingNote}
                onClick={() => setActionModalStep('choice')}
                className={`px-4 py-2.5 rounded-xl font-bold text-xs border transition-all active:scale-95 cursor-pointer ${
                  isDarkMode ? 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-300' : 'bg-slate-100 hover:bg-slate-200 border-slate-300 text-slate-700'
                }`}
              >
                رجوع
              </button>

              <button
                type="button"
                disabled={isSubmittingNote}
                onClick={handleSubmitOtherInfo}
                className="flex-1 py-2.5 px-4 bg-blue-600 hover:bg-blue-500 active:scale-95 disabled:opacity-50 text-white rounded-xl font-black text-xs sm:text-sm shadow-md shadow-blue-600/30 flex items-center justify-center gap-1.5 transition-all cursor-pointer"
              >
                {isSubmittingNote ? (
                  <span>جاري الإرسال...</span>
                ) : (
                  <>
                    <Send className="w-4 h-4 shrink-0" />
                    <span>إرسال</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Shop Location One-Time Capture Modal (Step 3) */}
      {actionModalRoute && actionModalStep === 'shop_location' && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-md animate-in fade-in duration-200"
          onClick={() => {
            if (!isSavingShopLocationOnce) {
              setActionModalRoute(null);
              setActionModalStep(null);
            }
          }}
          dir="rtl"
        >
          <div
            className={`w-full max-w-md rounded-2xl p-5 sm:p-6 shadow-2xl border text-right space-y-4 animate-in zoom-in-95 duration-200 ${
              isDarkMode ? 'bg-slate-900 border-slate-700 text-white' : 'bg-white border-slate-200 text-slate-900'
            }`}
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <div className="p-2 rounded-xl bg-teal-500/15 text-teal-600 dark:text-teal-400">
                  <MapPin className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-black text-sm sm:text-base text-slate-900 dark:text-white">
                    موقع المحل - {actionModalRoute.customerName}
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 font-bold">
                    كود: {actionModalRoute.customerCode} {actionModalRoute.customerAddress ? `| ${actionModalRoute.customerAddress}` : ''}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  if (!isSavingShopLocationOnce) {
                    setActionModalRoute(null);
                    setActionModalStep(null);
                  }
                }}
                className="p-1 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* GPS Detection Card */}
            <div
              className={`p-4 rounded-2xl border space-y-3 ${
                isDarkMode ? 'bg-slate-800/70 border-slate-700' : 'bg-teal-50/70 border-teal-200'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-black text-teal-700 dark:text-teal-300 flex items-center gap-1.5">
                  <Crosshair className={`w-4 h-4 ${isCapturingGps ? 'animate-spin' : ''}`} />
                  <span>إحداثيات الموقع الحالي (GPS):</span>
                </span>

                <button
                  type="button"
                  disabled={isCapturingGps || isSavingShopLocationOnce}
                  onClick={() => captureShopLocationGps()}
                  className="px-2.5 py-1 rounded-lg bg-teal-600 hover:bg-teal-500 disabled:opacity-50 text-white text-[11px] font-black cursor-pointer flex items-center gap-1"
                >
                  {isCapturingGps ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>جاري التحديد...</span>
                    </>
                  ) : (
                    <>
                      <Navigation className="w-3.5 h-3.5" />
                      <span>تحديث GPS</span>
                    </>
                  )}
                </button>
              </div>

              {capturedLatLng ? (
                <div className="p-3 rounded-xl bg-white dark:bg-slate-900 border border-teal-300 dark:border-teal-700 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span dir="ltr" className="font-mono text-sm font-black text-emerald-600 dark:text-emerald-400">
                      {capturedLatLng.lat.toFixed(6)}, {capturedLatLng.lng.toFixed(6)}
                    </span>
                    <a
                      href={`https://www.google.com/maps?q=${capturedLatLng.lat},${capturedLatLng.lng}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[10px] font-black"
                    >
                      <ExternalLink className="w-3 h-3" />
                      <span>معاينة</span>
                    </a>
                  </div>
                  {typeof capturedLatLng.accuracy === 'number' && (
                    <p className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
                      دقة تحديد الموقع: <span className="font-mono text-teal-600 dark:text-teal-400">±{capturedLatLng.accuracy} متر</span>
                    </p>
                  )}
                </div>
              ) : isCapturingGps ? (
                <div className="py-4 text-center text-xs font-bold text-teal-700 dark:text-teal-300 flex items-center justify-center gap-2">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>جاري التقاط إحداثيات موقع المحل عبر GPS...</span>
                </div>
              ) : (
                <div className="py-3 text-center text-xs font-bold text-slate-500 dark:text-slate-400">
                  اضغط «تحديث GPS» لالتقاط موقعك الحالي داخل المحل. (شرط داخل المحل لتحديد الموقع بشكل دقيق)
                </div>
              )}

              {gpsCaptureError && (
                <div className="p-2.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-600 dark:text-rose-400 text-[11px] font-bold leading-relaxed">
                  ⚠️ {gpsCaptureError}
                </div>
              )}
            </div>

            {/* Notice */}
            {isStrictAdmin ? (
              <div className="p-3 rounded-xl bg-teal-500/10 border border-teal-500/30 text-teal-800 dark:text-teal-300 text-[11px] font-bold flex items-start gap-2 leading-relaxed">
                <MapPin className="w-4 h-4 shrink-0 mt-0.5 text-teal-600 dark:text-teal-400" />
                <span>
                  صلاحية الأدمن: يمكنك تعديل وحفظ إحداثيات موقع المحل في أي وقت عبر GPS، وسيتم التحديث فوراً على الخريطة وسجل المواقع.
                </span>
              </div>
            ) : (
              <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-800 dark:text-amber-300 text-[11px] font-bold flex items-start gap-2 leading-relaxed">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
                <span>
                  ملاحظة: بعد حفظ وتثبيت موقع المحل سيتم تثبيته على الخريطة والاعتماد عليه بشكل دائم، وستختفي فقرة «3- موقع المحل» تماماً.
                </span>
              </div>
            )}

            {/* Modal Buttons */}
            <div className="flex items-center gap-3 pt-2 border-t border-slate-200 dark:border-slate-800">
              <button
                type="button"
                disabled={isSavingShopLocationOnce}
                onClick={() => {
                  setEditingSavedLocationRecord(null);
                  setActionModalStep('choice');
                }}
                className={`px-4 py-2.5 rounded-xl font-bold text-xs border transition-all active:scale-95 cursor-pointer ${
                  isDarkMode ? 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-300' : 'bg-slate-100 hover:bg-slate-200 border-slate-300 text-slate-700'
                }`}
              >
                رجوع
              </button>

              <button
                type="button"
                disabled={isSavingShopLocationOnce || isResolvingMapsUrl || !capturedLatLng}
                onClick={handleSaveShopLocationOnce}
                className="flex-1 py-2.5 px-4 bg-teal-600 hover:bg-teal-500 active:scale-95 disabled:opacity-50 text-white rounded-xl font-black text-xs sm:text-sm shadow-md shadow-teal-600/30 flex items-center justify-center gap-1.5 transition-all cursor-pointer"
              >
                {isSavingShopLocationOnce ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>جاري الحفظ...</span>
                  </>
                ) : (
                  <>
                    <Save className="w-4 h-4 shrink-0" />
                    <span>
                      {isStrictAdmin
                        ? editingSavedLocationRecord ||
                          actionModalRoute.repLocationSaved ||
                          (actionModalRoute.latitude && actionModalRoute.longitude)
                          ? 'حفظ تعديل الموقع'
                          : 'حفظ موقع المحل'
                        : 'حفظ موقع المحل نهائياً'}
                    </span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Admin Only: Two-Step Modal to Download Representative Notes */}
      {isStrictAdmin && notesDownloadModalStep && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto"
          onClick={() => {
            if (!isExportingDelegateNotes) {
              setNotesDownloadModalStep(null);
            }
          }}
        >
          <div
            className={`w-full max-w-md max-h-[90vh] overflow-y-auto rounded-2xl border shadow-2xl p-4 sm:p-5 space-y-4 my-auto ${
              isDarkMode ? 'bg-slate-900 border-slate-700 text-white' : 'bg-white border-slate-200 text-slate-900'
            }`}
            onClick={(e) => e.stopPropagation()}
          >
            {/* Modal Header */}
            <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-200 dark:border-slate-800">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="p-2 rounded-xl bg-blue-600 text-white shrink-0">
                  <Download className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-sm sm:text-base font-black truncate">
                    {notesDownloadModalStep === 'status' ? 'تحميل الملاحظات للمندوبين' : 'اختر اسم المندوب'}
                  </h3>
                  <div className="text-[11px] font-bold text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                    {notesDownloadModalStep === 'status' ? (
                      <span>الخطوة 1 من 2 · اختر تصنيف الملاحظات</span>
                    ) : (
                      <>
                        <span>الخطوة 2 من 2</span>
                        <span aria-hidden="true">·</span>
                        <span className="text-blue-600 dark:text-blue-400">
                          {notesDownloadStatus === 'pending'
                            ? 'بأنتظار اجراء'
                            : notesDownloadStatus === 'action_taken'
                            ? 'تم اتخاذ اجراء'
                            : 'الكل'}
                        </span>
                      </>
                    )}
                  </div>
                </div>
              </div>

              <button
                type="button"
                disabled={isExportingDelegateNotes}
                onClick={() => setNotesDownloadModalStep(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer shrink-0"
                aria-label="إغلاق"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Step 1: Select Status */}
            {notesDownloadModalStep === 'status' && (
              <div className="space-y-2.5">
                <button
                  type="button"
                  onClick={() => {
                    setNotesDownloadStatus('pending');
                    setNotesDownloadModalStep('delegate');
                  }}
                  className={`w-full min-h-[48px] px-4 py-3 rounded-xl border text-right flex items-center justify-between gap-3 transition-colors cursor-pointer ${
                    isDarkMode
                      ? 'bg-slate-800/80 hover:bg-amber-950/40 border-slate-700 hover:border-amber-600/60 text-white'
                      : 'bg-white hover:bg-amber-50 border-slate-200 hover:border-amber-300 text-slate-900'
                  }`}
                >
                  <div className="flex items-center gap-2.5">
                    <Clock className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                    <span className="text-sm font-black">بأنتظار اجراء</span>
                  </div>
                  <span className="text-xs font-mono font-bold tabular-nums text-amber-700 dark:text-amber-300">
                    {customerNotes.filter((n) => !n.adminActionTaken).length} ملاحظة
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setNotesDownloadStatus('action_taken');
                    setNotesDownloadModalStep('delegate');
                  }}
                  className={`w-full min-h-[48px] px-4 py-3 rounded-xl border text-right flex items-center justify-between gap-3 transition-colors cursor-pointer ${
                    isDarkMode
                      ? 'bg-slate-800/80 hover:bg-emerald-950/40 border-slate-700 hover:border-emerald-600/60 text-white'
                      : 'bg-white hover:bg-emerald-50 border-slate-200 hover:border-emerald-300 text-slate-900'
                  }`}
                >
                  <div className="flex items-center gap-2.5">
                    <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                    <span className="text-sm font-black">تم اتخاذ اجراء</span>
                  </div>
                  <span className="text-xs font-mono font-bold tabular-nums text-emerald-700 dark:text-emerald-300">
                    {customerNotes.filter((n) => Boolean(n.adminActionTaken)).length} ملاحظة
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setNotesDownloadStatus('all');
                    setNotesDownloadModalStep('delegate');
                  }}
                  className={`w-full min-h-[48px] px-4 py-3 rounded-xl border text-right flex items-center justify-between gap-3 transition-colors cursor-pointer ${
                    isDarkMode
                      ? 'bg-slate-800/80 hover:bg-blue-950/40 border-slate-700 hover:border-blue-600/60 text-white'
                      : 'bg-white hover:bg-blue-50 border-slate-200 hover:border-blue-300 text-slate-900'
                  }`}
                >
                  <div className="flex items-center gap-2.5">
                    <FileSpreadsheet className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
                    <span className="text-sm font-black">الكل</span>
                  </div>
                  <span className="text-xs font-mono font-bold tabular-nums text-blue-700 dark:text-blue-300">
                    {customerNotes.length} ملاحظة
                  </span>
                </button>
              </div>
            )}

            {/* Step 2: Select Delegate Name + All Delegates Option Below */}
            {notesDownloadModalStep === 'delegate' && (
              <div className="space-y-3">
                <div className="max-h-[46vh] overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-2 pl-0.5">
                  {notesDownloadDelegateOptions.map((del) => (
                    <button
                      key={`dl-del-${del.name}`}
                      type="button"
                      disabled={isExportingDelegateNotes}
                      onClick={() => handleDownloadDelegateNotesExcel(del.name)}
                      className={`min-h-[44px] px-3 py-2.5 rounded-xl border text-right flex items-center justify-between gap-2 transition-colors cursor-pointer disabled:opacity-60 ${
                        isDarkMode
                          ? 'bg-slate-800/80 hover:bg-slate-700 border-slate-700 text-slate-100'
                          : 'bg-white hover:bg-blue-50 border-slate-200 hover:border-blue-300 text-slate-900'
                      }`}
                    >
                      <span className="flex items-center gap-1.5 min-w-0">
                        <User className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
                        <span className="text-xs font-black truncate">{del.name}</span>
                      </span>
                      <span className="text-[11px] font-mono font-bold tabular-nums text-slate-500 dark:text-slate-400 shrink-0">
                        {del.count}
                      </span>
                    </button>
                  ))}
                </div>

                {/* Below Delegates List: Select All Delegates */}
                <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-2">
                  <button
                    type="button"
                    disabled={isExportingDelegateNotes}
                    onClick={() => handleDownloadDelegateNotesExcel('ALL')}
                    className="w-full min-h-[46px] px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-black text-sm flex items-center justify-between gap-2 shadow-sm transition-colors cursor-pointer disabled:opacity-60"
                  >
                    <span className="flex items-center gap-2">
                      {isExportingDelegateNotes ? (
                        <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                      ) : (
                        <Users className="w-4 h-4 shrink-0" />
                      )}
                      <span>الكل</span>
                      <span className="text-xs font-bold text-blue-100">· جميع المندوبين</span>
                    </span>
                    <span className="text-xs font-mono font-bold tabular-nums">
                      {notesFilteredByDownloadStatus.length} ملاحظة
                    </span>
                  </button>

                  <button
                    type="button"
                    disabled={isExportingDelegateNotes}
                    onClick={() => setNotesDownloadModalStep('status')}
                    className={`w-full py-2 px-3 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                      isDarkMode
                        ? 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-300'
                        : 'bg-slate-50 hover:bg-slate-100 border-slate-200 text-slate-700'
                    }`}
                  >
                    <ArrowRight className="w-3.5 h-3.5" />
                    <span>رجوع لاختيار الحالة</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Admin Action & Approval Modal */}
      {isStrictAdmin && actionModalNote && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto"
          onClick={() => {
            if (!isSubmittingAdminAction) {
              setActionModalNote(null);
              setActionDetailsInput('');
            }
          }}
        >
          <div
            className={`w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-2xl border shadow-2xl p-4 sm:p-5 space-y-4 my-auto ${
              actionModalNote.adminActionTaken
                ? isDarkMode
                  ? 'bg-emerald-950 border-emerald-700 text-emerald-50'
                  : 'bg-emerald-50 border-emerald-300 text-emerald-950'
                : isDarkMode
                ? 'bg-slate-900 border-slate-700 text-white'
                : 'bg-white border-slate-200 text-slate-900'
            }`}
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <div className="p-2 rounded-xl bg-emerald-600 text-white shadow-md shadow-emerald-600/30">
                  <ShieldCheck className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm sm:text-base font-black">
                    اتخاذ إجراء وموافقة على ملاحظة الزبون
                  </h3>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 font-bold">
                    الزبون: {actionModalNote.customerName} (كود: {actionModalNote.customerCode})
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  if (!isSubmittingAdminAction) {
                    setActionModalNote(null);
                    setActionDetailsInput('');
                  }
                }}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Note Summary Card */}
            <div className={`p-3 rounded-xl border text-xs space-y-1.5 ${
              isDarkMode ? 'bg-slate-800/60 border-slate-700' : 'bg-slate-50 border-slate-200'
            }`}>
              <div className="flex items-center justify-between font-bold text-slate-600 dark:text-slate-300">
                <span>المندوب: {actionModalNote.delegateName}</span>
                <span className="px-2 py-0.5 rounded text-[10px] bg-blue-100 dark:bg-blue-950 text-blue-700 dark:text-blue-300 font-black">
                  {actionModalNote.selectedOption}
                </span>
              </div>
              {actionModalNote.notes && (
                <p className="text-slate-700 dark:text-slate-200 font-bold bg-white dark:bg-slate-900 p-2 rounded-lg border border-slate-200 dark:border-slate-800 leading-relaxed whitespace-pre-wrap">
                  ملاحظة المندوب: {actionModalNote.notes}
                </p>
              )}
            </div>

            {/* Quick Action Presets */}
            <div className="space-y-1.5">
              <label className="block text-xs font-black text-slate-700 dark:text-slate-300">
                نماذج سريعة للإجراءات (اضغط للاختيار السريع):
              </label>
              <div className="flex flex-wrap gap-1.5">
                {[
                  'تم التواصل مع الزبون والاتفاق معه وحل المشكلة',
                  'تمت الموافقة وتجهيز اللوحة الخارجية المطلوبة للمحل',
                  'تم تعديل جدول الزيارات للمحل والتنسيق مع المندوب',
                  'تمت تسوية الحساب والاتفاق على موعد التسديد',
                  'تم فحص الموقع وتحديث بيانات المحل رسمياً'
                ].map((preset, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => setActionDetailsInput(preset)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-colors cursor-pointer text-right ${
                      actionDetailsInput === preset
                        ? 'bg-emerald-600 text-white border-emerald-600'
                        : isDarkMode
                        ? 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-300'
                        : 'bg-emerald-50 hover:bg-emerald-100 border-emerald-200 text-emerald-800'
                    }`}
                  >
                    {preset}
                  </button>
                ))}
              </div>
            </div>

            {/* Action Details Input */}
            <div className="space-y-1.5">
              <label className="block text-xs font-black text-slate-700 dark:text-slate-300">
                تفاصيل الإجراء المتخذ من الإدارة: <span className="text-rose-500">*</span>
              </label>
              <textarea
                rows={4}
                value={actionDetailsInput}
                onChange={(e) => setActionDetailsInput(e.target.value)}
                placeholder="اكتب هنا الإجراء الذي تم اتخاذه بخصوص هذا الزبون (سيظهر للمندوب في أعلى بطاقة الزبون)..."
                className={`w-full p-3 rounded-xl border text-xs font-bold transition-all focus:outline-none focus:ring-2 focus:ring-emerald-500 resize-none ${
                  isDarkMode ? 'bg-slate-900 border-slate-700 text-white' : 'bg-slate-50 border-slate-300 text-slate-900'
                }`}
              />
              <p className="text-[10px] text-slate-500 dark:text-slate-400 font-bold">
                هذه الفقرة تظهر للمندوب في أعلى بطاقة الزبون لتأكيد اتخاذ الإجراء وموافقة الأدمن.
              </p>
            </div>

            {/* Modal Actions */}
            <div className="flex items-center gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
              <button
                type="button"
                disabled={isSubmittingAdminAction}
                onClick={() => {
                  setActionModalNote(null);
                  setActionDetailsInput('');
                }}
                className={`px-4 py-2 rounded-xl font-bold text-xs border transition-all cursor-pointer ${
                  isDarkMode ? 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-300' : 'bg-slate-100 hover:bg-slate-200 border-slate-300 text-slate-700'
                }`}
              >
                إلغاء
              </button>

              <button
                type="button"
                disabled={isSubmittingAdminAction || !actionDetailsInput.trim()}
                onClick={handleSaveAdminAction}
                className="flex-1 py-2 px-4 bg-emerald-600 hover:bg-emerald-500 active:scale-95 disabled:opacity-50 text-white rounded-xl font-black text-xs sm:text-sm shadow-md shadow-emerald-600/30 flex items-center justify-center gap-1.5 transition-all cursor-pointer"
              >
                {isSubmittingAdminAction ? (
                  <span>جاري حفظ الإجراء...</span>
                ) : (
                  <>
                    <ShieldCheck className="w-4 h-4 shrink-0" />
                    <span>اعتماد وحفظ الإجراء المتخذ</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Dynamic Temporary Customer Route Override Modal */}
      {showShiftModal && routeToShift && (
        <div
          className="fixed inset-0 z-[120] flex items-center justify-center p-3 sm:p-4 bg-black/60 backdrop-blur-xs animate-in fade-in duration-200"
          onClick={() => {
            if (!isShiftingRoute) {
              setShowShiftModal(false);
              setRouteToShift(null);
            }
          }}
        >
          <div
            className={`w-full max-w-lg rounded-3xl border shadow-2xl overflow-hidden transition-all duration-300 my-auto ${
              isDarkMode
                ? 'bg-slate-900 border-amber-500/30 text-white'
                : 'bg-white border-amber-600/30 text-slate-900'
            }`}
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className={`flex items-center justify-between p-4 sm:p-5 border-b ${
              isDarkMode ? 'bg-slate-800/80 border-slate-700' : 'bg-amber-50/80 border-amber-200'
            }`}>
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-amber-500/20 text-amber-600 dark:text-amber-400 flex items-center justify-center border border-amber-500/30 shadow-xs">
                  <Calendar className="w-5 h-5 animate-bounce" />
                </div>
                <div>
                  <h3 className="text-base sm:text-lg font-black tracking-tight">
                    تحويل مسار المحل مؤقتاً (Temporary Route Shift)
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 font-bold">
                    إعادة توجيه الزبون لمسار آخر لغاية الساعة 9:00 مساءً اليوم
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  if (!isShiftingRoute) {
                    setShowShiftModal(false);
                    setRouteToShift(null);
                  }
                }}
                className="p-1.5 rounded-xl text-slate-400 hover:text-slate-600 dark:hover:text-white hover:bg-slate-200/50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Body */}
            <div className="p-4 sm:p-6 space-y-4 text-right">
              {/* Customer Box */}
              <div className={`p-3.5 rounded-2xl border ${
                isDarkMode ? 'bg-slate-800/60 border-slate-700' : 'bg-slate-50 border-slate-200'
              }`}>
                <div className="flex items-center justify-between font-black text-sm text-slate-900 dark:text-white">
                  <span>{routeToShift.customerName}</span>
                  <span className="font-mono text-xs text-emerald-600 dark:text-emerald-400 bg-emerald-500/10 px-2 py-0.5 rounded-md border border-emerald-500/20">
                    {routeToShift.customerCode}
                  </span>
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 truncate">
                  📍 {routeToShift.customerAddress} | 👤 المندوب: {routeToShift.delegateName}
                </p>
                <div className="mt-2 pt-2 border-t border-slate-200 dark:border-slate-700 flex items-center justify-between text-xs font-bold">
                  <span className="text-slate-500">المسار الأصلي الحالي:</span>
                  <span className="px-2 py-0.5 rounded bg-slate-200 dark:bg-slate-700 text-slate-800 dark:text-slate-200">
                    {routeToShift.originalPath || routeToShift.path}
                  </span>
                </div>
              </div>

              {/* Day Selection */}
              <div className="space-y-2">
                <label className="block text-xs font-black text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                  <Clock className="w-4 h-4 text-amber-500" />
                  <span>اختر اليوم الجديد لتحويل المسار إليه مؤقتاً:</span>
                </label>

                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                  {['السبت', 'الأحد', 'الاثنين', 'الثلاثاء', 'الاربعاء', 'الخميس'].map((day) => {
                    const isSelected = selectedShiftDay === day;
                    const isOriginal = (routeToShift.originalPath || routeToShift.path) === day;

                    return (
                      <button
                        key={day}
                        type="button"
                        onClick={() => setSelectedShiftDay(day)}
                        className={`p-3 rounded-2xl border text-xs font-black transition-all cursor-pointer flex flex-col items-center justify-center gap-1 relative ${
                          isSelected
                            ? 'bg-amber-500 text-slate-950 border-amber-500 shadow-md shadow-amber-500/20 ring-2 ring-amber-400/50'
                            : isDarkMode
                            ? 'bg-slate-800 text-slate-200 border-slate-700 hover:bg-slate-700'
                            : 'bg-white text-slate-800 border-slate-200 hover:bg-slate-50 shadow-2xs'
                        }`}
                      >
                        <span className="text-sm font-extrabold">{day}</span>
                        {isOriginal && (
                          <span className={`text-[9px] px-1.5 py-0.2 rounded-full font-bold ${
                            isSelected ? 'bg-slate-900/30 text-slate-950' : 'bg-slate-200 dark:bg-slate-700 text-slate-500'
                          }`}>
                            المسار الأصلي
                          </span>
                        )}
                        {isSelected && (
                          <CheckCircle2 className="w-4 h-4 text-slate-950 absolute top-1.5 left-1.5" />
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Expiration Banner */}
              <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/20 text-amber-900 dark:text-amber-200 text-xs font-bold leading-relaxed flex items-start gap-2">
                <AlertCircle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                <div>
                  <span>تحديث المسار المؤقت واستثناء الموقع:</span>
                  <p className="text-[11px] font-normal opacity-90 mt-0.5">
                    سيظهر الزبون فوراً على شاشة المندوب في يوم (<strong className="font-bold">{selectedShiftDay}</strong>) مع <strong className="font-bold">استثناء المندوب تلقائياً من شرط التواجد في موقع المحل والمسافة</strong> ليتمكن من إنشاء الفاتورة له. وينتهي هذا التعيين والاستثناء تلقائياً عند الساعة <strong className="font-bold">9:00 مساءً اليوم</strong> ليعود الزبون لمساره الأصلي دون التأثير على الفواتير المسبقة.
                  </p>
                </div>
              </div>

              {/* Actions */}
              <div className="flex items-center gap-2 pt-2">
                <button
                  type="button"
                  onClick={handleConfirmRouteShift}
                  disabled={isShiftingRoute}
                  className="flex-1 py-3 rounded-2xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-xs sm:text-sm flex items-center justify-center gap-2 shadow-lg shadow-amber-500/20 transition-all active:scale-95 disabled:opacity-50 cursor-pointer"
                >
                  {isShiftingRoute ? (
                    <span>جاري حفظ تحويل المسار...</span>
                  ) : (
                    <>
                      <CheckCircle2 className="w-4 h-4" />
                      <span>تأكيد تحويل المسار إلى ({selectedShiftDay})</span>
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowShiftModal(false);
                    setRouteToShift(null);
                  }}
                  disabled={isShiftingRoute}
                  className="px-4 py-3 rounded-2xl border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 font-bold text-xs transition-all cursor-pointer"
                >
                  إلغاء
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

    </div>
  );
};
