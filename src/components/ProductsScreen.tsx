import React, { useState, useMemo } from 'react';
import { useSales, getCategoryPriorityIndex, getBaghdadDateAndSeconds } from '../context/SalesContext';
import { useDebounce } from '../hooks/useDebounce';
import { ProductItem, GiftPromotion, Report11CategoryTarget, SalesEntry } from '../types';
import { Package, Upload, Search, Edit3, Check, X, Shield, Plus, Minus, Trash2, Camera, ImagePlus, AlertTriangle, HelpCircle, Info, Scale, ShoppingCart, Gift, Boxes, Tag, Filter, History, TrendingUp, TrendingDown, CheckCheck, RefreshCw, Loader2, Banknote, Receipt, Lock, Calendar, Hash } from 'lucide-react';
import { db } from '../lib/firebase';
import { collection, doc, setDoc } from 'firebase/firestore';
import { logFirestoreErrorGracefully, isGlobalQuotaExceeded, safeOnSnapshot, sharedOnSnapshot } from '../lib/firestoreUtils';
import { showConfirm } from '../utils/dialogService';
import { safeSetItem } from '../utils/safeStorage';
import { GiftsManagementTable } from './GiftsManagementTable';
import { StoreNotificationsModal } from './StoreNotificationsModal';
import { AdminProductDemandPanel } from './AdminProductDemandPanel';
import {
  REPORT_11_CATEGORIES,
  dedupeReport11Targets,
  isMatchingReport11Category,
  matchSalesEntryToReport11Category,
  normalizeArabic as normalizeReport11Arabic,
} from './Report11Screen';
import { playSuccessChimeSound, playProductSavedSound } from '../utils/audioUtils';
import {
  getProductDiscountTiers,
  findMatchingDiscountPromotion,
  calculateDiscountedPiecePrice,
} from '../utils/discountUtils';
import {
  getLastKnownGpsTrackingStatus,
  getLastKnownRepCoords,
  isFieldRepresentativeUser,
  requestGeolocationFromUserGesture,
} from '../lib/fleetTrackingService';
import { startSilentInvoiceLocationCapture } from '../lib/invoiceLocationCheckin';

export interface PriceChangeStatus {
  hasAnyChange: boolean;
  hasCurrentModeChange: boolean;
  hasRetailChange: boolean;
  hasWholesaleChange: boolean;
  currentModePrice: number;
  prevModePrice?: number;
  diff: number;
  diffPercent: number;
  isIncrease: boolean;
  isDecrease: boolean;
  cartonQty: number;
  currentCartonPrice: number;
  prevCartonPrice: number;
  cartonDiff: number;
  currentRetail: number;
  prevRetail: number;
  retailDiff: number;
  currentWholesale: number;
  prevWholesale: number;
  wholesaleDiff: number;
  priceUpdatedAt?: number;
}

interface CartProductSnapshot {
  id: string;
  productName: string;
  productCode: string;
  categoryName: string;
  cartonQuantity: number;
  pieceWeightKg: number;
  retailPrice: number;
  wholesalePrice: number;
  imageUrl?: string;
}

interface CartStockIssue {
  prodId: string;
  productName: string;
  productCode: string;
  categoryName: string;
  cartonQuantity: number;
  imageUrl?: string;
  reason: 'insufficient' | 'unavailable' | 'removed';
  requestedQty: number;
  unit: 'piece' | 'carton';
  requestedUnits: number;
  availableUnits: number;
  unitsPerCarton: number;
}

export const getPriceChangeStatus = (
  prod: ProductItem,
  currentPriceMode: 'retail' | 'wholesale'
): PriceChangeStatus => {
  const currentModePrice = currentPriceMode === 'retail' ? (prod.retailPrice ?? 0) : (prod.wholesalePrice ?? 0);
  const prevModePrice = currentPriceMode === 'retail' ? prod.previousRetailPrice : prod.previousWholesalePrice;

  const currentRetail = Number(prod.retailPrice) || 0;
  const prevRetail = Number(prod.previousRetailPrice) || 0;
  const currentWholesale = Number(prod.wholesalePrice) || 0;
  const prevWholesale = Number(prod.previousWholesalePrice) || 0;

  const hasRetailChange = Boolean(
    prod.previousRetailPrice !== undefined &&
    prod.previousRetailPrice !== null &&
    prevRetail > 0 &&
    currentRetail > 0 &&
    currentRetail !== prevRetail
  );

  const hasWholesaleChange = Boolean(
    prod.previousWholesalePrice !== undefined &&
    prod.previousWholesalePrice !== null &&
    prevWholesale > 0 &&
    currentWholesale > 0 &&
    currentWholesale !== prevWholesale
  );

  const hasAnyChange = hasRetailChange || hasWholesaleChange;

  const hasCurrentModeChange = Boolean(
    prevModePrice !== undefined &&
    prevModePrice !== null &&
    Number(prevModePrice) > 0 &&
    currentModePrice > 0 &&
    currentModePrice !== Number(prevModePrice)
  );

  const diff = hasCurrentModeChange ? currentModePrice - Number(prevModePrice || 0) : 0;
  const diffPercent = (hasCurrentModeChange && Number(prevModePrice || 0) > 0) ? (diff / Number(prevModePrice)) * 100 : 0;
  const isIncrease = diff > 0;
  const isDecrease = diff < 0;

  const cartonQty = Number(prod.cartonQuantity ?? prod.unitsPerCarton ?? 12) || 1;
  const currentCartonPrice = currentModePrice * cartonQty;
  const prevCartonPrice = Number(prevModePrice || 0) * cartonQty;
  const cartonDiff = hasCurrentModeChange ? currentCartonPrice - prevCartonPrice : 0;

  const retailDiff = hasRetailChange ? currentRetail - prevRetail : 0;
  const wholesaleDiff = hasWholesaleChange ? currentWholesale - prevWholesale : 0;

  return {
    hasAnyChange,
    hasCurrentModeChange,
    hasRetailChange,
    hasWholesaleChange,
    currentModePrice,
    prevModePrice: prevModePrice ? Number(prevModePrice) : undefined,
    diff,
    diffPercent,
    isIncrease,
    isDecrease,
    cartonQty,
    currentCartonPrice,
    prevCartonPrice,
    cartonDiff,
    currentRetail,
    prevRetail,
    retailDiff,
    currentWholesale,
    prevWholesale,
    wholesaleDiff,
    priceUpdatedAt: prod.priceUpdatedAt,
  };
};

const getAvatarProps = (name: string) => {
  const colors = [
    'bg-gradient-to-br from-red-400 to-red-600',
    'bg-gradient-to-br from-blue-400 to-blue-600',
    'bg-gradient-to-br from-green-400 to-green-600',
    'bg-gradient-to-br from-yellow-400 to-yellow-600',
    'bg-gradient-to-br from-purple-400 to-purple-600',
    'bg-gradient-to-br from-pink-400 to-pink-600',
    'bg-gradient-to-br from-indigo-400 to-indigo-600',
    'bg-gradient-to-br from-teal-400 to-teal-600',
    'bg-gradient-to-br from-orange-400 to-orange-600',
    'bg-gradient-to-br from-cyan-400 to-cyan-600'
  ];
  const charCode = name && name.length > 0 ? name.charCodeAt(0) : 0;
  const initial = name && name.length > 0 ? name.charAt(0).toUpperCase() : '?';
  const colorClass = colors[charCode % colors.length];
  return { initial, colorClass };
};

interface ProductsScreenProps {}

export const ProductsScreen: React.FC<ProductsScreenProps> = () => {
  const { 
    routes, 
    currentUser, 
    productsList, 
    importProductsFromExcel, 
    importPiecesInventoryFromExcel,
    updateProduct, 
    acknowledgePriceChanges,
    uploadProductImage, 
    deleteProduct, 
    deleteAllProducts, 
    isDarkMode, 
    setUserMessage, 
    saveSalesEntries, 
    selectedDelegate, 
    rawSavedEntries, 
    showQuickAdd, 
    setShowQuickAdd, 
    prefilledEntryData, 
    setPrefilledEntryData,
    giftPromotions,
    addGiftPromotion,
    updateGiftPromotion,
    deleteGiftPromotion,
    discountPromotions = [],
    addDiscountPromotion,
    updateDiscountPromotion,
    deleteDiscountPromotion,
    bulkUpdateDiscountDates,
    addToast,
    inventoryLogs = [],
    deleteInventoryLog,
    processOrder,
    todaySalesByProductName = {},
    getProductLiveStock,
    allSalesEntries = [],
    setActiveTab,
    getCustomerDebtBlockStatus,
    delegatesList = [],
  } = useSales();
  const [searchTerm, setSearchTerm] = useState('');
  const debouncedSearchTerm = useDebounce(searchTerm, 400);
  const [showSearch, setShowSearch] = useState(false);
  const [showStoreNotificationsModal, setShowStoreNotificationsModal] = useState(false);
  const [showOnlyPriceChanged, setShowOnlyPriceChanged] = useState<boolean>(false);
  const [adminStockTab, setAdminStockTab] = useState<'inStock' | 'outOfStock'>('inStock');
  const [showPriceChangesModal, setShowPriceChangesModal] = useState<boolean>(false);
  const [acknowledgingPriceId, setAcknowledgingPriceId] = useState<string | null>(null);
  const [failedImageUrls, setFailedImageUrls] = useState<Record<string, string>>({});
  const [isExportingCatalogPdf, setIsExportingCatalogPdf] = useState(false);
  const [catalogPdfProgressLabel, setCatalogPdfProgressLabel] = useState('');

  // Unique sanitized key for current user (persisted across sessions)
  const userKey = useMemo(() => {
    const raw = currentUser?.username || currentUser?.name || currentUser?.email || 'guest_user';
    return String(raw).trim().replace(/[/\\.#$\[\]]/g, '_');
  }, [currentUser]);

  // Read status timestamp for this user (cached locally and synced with Firestore)
  const [userLastReadTimestamp, setUserLastReadTimestamp] = useState<number>(() => {
    try {
      const initialKey = currentUser?.username || currentUser?.name || currentUser?.email || 'guest_user';
      const safeKey = String(initialKey).trim().replace(/[/\\.#$\[\]]/g, '_');
      const saved = localStorage.getItem(`last_read_inv_${safeKey}`);
      return saved ? Number(saved) : 0;
    } catch {
      return 0;
    }
  });

  // Reset from per-user localStorage immediately whenever userKey changes
  React.useEffect(() => {
    if (!userKey) return;
    try {
      const saved = localStorage.getItem(`last_read_inv_${userKey}`);
      setUserLastReadTimestamp(saved ? Number(saved) : 0);
    } catch {
      setUserLastReadTimestamp(0);
    }
  }, [userKey]);

  // Real-time listener for user's read state document from Firestore
  React.useEffect(() => {
    if (!userKey || isGlobalQuotaExceeded()) return;
    const unsub = safeOnSnapshot(
      doc(db, 'store_notification_reads', userKey),
      (snapshot: any) => {
        if (snapshot.exists()) {
          const data = snapshot.data();
          if (typeof data?.lastReadTimestamp === 'number') {
            setUserLastReadTimestamp(prev => {
              const localSaved = (() => {
                try {
                  return Number(localStorage.getItem(`last_read_inv_${userKey}`) || '0');
                } catch {
                  return 0;
                }
              })();
              const resolved = Math.max(data.lastReadTimestamp, localSaved, prev);
              try {
                localStorage.setItem(`last_read_inv_${userKey}`, String(resolved));
              } catch {}
              return resolved;
            });
          }
        }
      },
      (err: any) => {
        logFirestoreErrorGracefully(err, 'store_notification_reads');
      },
      'store_notification_reads'
    );
    return () => unsub();
  }, [userKey]);

  // Latest upload timestamp across all inventory logs
  const latestUploadTimestamp = useMemo(() => {
    if (!inventoryLogs || inventoryLogs.length === 0) return 0;
    return Math.max(...inventoryLogs.map(l => l.timestamp || 0));
  }, [inventoryLogs]);

  // Only treat upload logs as unread alerts when they contain newly arrived products (>10 cartons vs old file)
  const unreadArrivedLogs = useMemo(() => {
    const isAdminForBadge = Boolean(
      currentUser?.isAdmin ||
      currentUser?.name === 'الأدمن' ||
      currentUser?.email === 'yasiramirit@gmail.com'
    );
    const isSauceForBadge = Boolean(
      currentUser?.username?.toLowerCase() === 'mohammedsauce' ||
      currentUser?.role === 'sauceOnly' ||
      currentUser?.role === 'viewer' ||
      currentUser?.name === 'محمد الصلصات' ||
      currentUser?.delegateName === 'محمد الصلصات' ||
      currentUser?.username?.toLowerCase() === 'محمد الصلصات'
    );
    return inventoryLogs.filter(log => {
      if ((log.timestamp || 0) <= userLastReadTimestamp) return false;
      const items = log.restockedProducts || [];
      return items.some(p => {
        const curr = Math.floor(Number(p.stockCartons || 0));
        const prev = p.previousStock !== undefined ? Math.floor(Number(p.previousStock)) : 0;
        const added = p.addedCartons !== undefined
          ? Math.max(0, Math.floor(Number(p.addedCartons)))
          : (curr > prev ? curr - prev : 0);
        if (added <= 10) return false;
        if (!isAdminForBadge) {
          if (isSauceForBadge && p.categoryName?.trim() !== 'صلصات') return false;
          if (curr < 5 || p.isAvailable === false || p.isVisible === false) return false;
        }
        return true;
      });
    });
  }, [inventoryLogs, userLastReadTimestamp, currentUser]);

  // Determine if pulse / glow effect is active:
  const hasUnreadInventory = unreadArrivedLogs.length > 0;

  const unreadLogsCount = unreadArrivedLogs.length;

  const markStoreNotificationsAsRead = async () => {
    const readTs = Math.max(Date.now(), latestUploadTimestamp);
    setUserLastReadTimestamp(readTs);
    try {
      localStorage.setItem(`last_read_inv_${userKey}`, String(readTs));
    } catch {}

    if (userKey) {
      try {
        await setDoc(
          doc(db, 'store_notification_reads', userKey),
          {
            userKey,
            userName: currentUser?.name || currentUser?.username || 'مستخدم',
            userRole: currentUser?.role || (currentUser?.isAdmin ? 'admin' : 'delegate'),
            lastReadTimestamp: readTs,
            readAtIso: new Date(readTs).toISOString(),
          },
          { merge: true }
        );
      } catch (err) {
        console.error('Error saving store notification read status in Firestore:', err);
      }
    }
  };

  // Open modal without wiping unread badges immediately so users can see what is new inside
  const handleOpenStoreNotifications = () => {
    setShowStoreNotificationsModal(true);
  };

  // Mark currently viewed logs as read when closing the modal so the external alert badge clears
  const handleCloseStoreNotifications = () => {
    setShowStoreNotificationsModal(false);
    if (hasUnreadInventory) {
      void markStoreNotificationsAsRead();
    }
  };

  // Render helper for the Store Notifications button with Pulse & Glow effect when unread
  const renderStoreNotificationsButton = (customClasses = 'text-xs sm:text-sm') => (
    <div className="relative inline-flex items-center shrink-0 max-w-full">
      {hasUnreadInventory && (
        <>
          <span className="absolute -inset-1 rounded-2xl bg-gradient-to-r from-emerald-500 via-amber-400 to-teal-400 opacity-80 blur-md animate-pulse pointer-events-none" />
          <span className="absolute -top-1.5 -right-1.5 flex h-4 w-4 z-20 pointer-events-none">
            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-amber-400 opacity-90" />
            <span className="relative inline-flex rounded-full h-4 w-4 bg-amber-500 border-2 border-white dark:border-slate-900 shadow-sm" />
          </span>
        </>
      )}
      <button
        type="button"
        onClick={handleOpenStoreNotifications}
        className={`relative z-10 cursor-pointer px-2 sm:px-3.5 py-1 sm:py-2 rounded-lg sm:rounded-xl font-black flex items-center gap-1 sm:gap-1.5 shadow-sm transition-all active:scale-95 border max-w-full ${customClasses} ${
          hasUnreadInventory
            ? 'bg-gradient-to-r from-emerald-600 via-teal-600 to-emerald-600 text-white border-2 border-amber-300 shadow-lg shadow-emerald-500/40 ring-2 ring-emerald-400/40 animate-[pulse_2s_cubic-bezier(0.4,0,0.6,1)_infinite]'
            : isDarkMode
            ? 'bg-slate-800 text-emerald-400 border-slate-700 hover:bg-slate-700 shadow-sm'
            : 'bg-emerald-50 text-emerald-800 border-emerald-300 hover:bg-emerald-100 shadow-sm'
        }`}
        title="إشعارات وسجل عمليات الجرد بالمخزن"
      >
        <Boxes className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
        <span className="truncate whitespace-nowrap text-[10.5px] sm:text-xs">إشعارات المخزن</span>
        {hasUnreadInventory ? (
          <span className="px-1.5 py-0.2 rounded-full text-[8.5px] font-black bg-amber-400 text-slate-950 animate-bounce shadow-xs whitespace-nowrap shrink-0">
            {unreadLogsCount > 1 ? `${unreadLogsCount} جديد! 🔔` : 'جرد جديد! 🔔'}
          </span>
        ) : inventoryLogs.length > 0 ? (
          <span className="px-1.5 py-0.2 rounded-full text-[9.5px] font-black bg-emerald-700 text-white font-mono shadow-xs shrink-0">
            {inventoryLogs.length}
          </span>
        ) : null}
      </button>
    </div>
  );
  
  const suggestedProducts = useMemo(() => {
    if (!prefilledEntryData || !prefilledEntryData.customerName) return [];
    
    const customerEntries = rawSavedEntries.filter(e => e.customerName === prefilledEntryData.customerName);
    const productFrequency: Record<string, number> = {};
    customerEntries.forEach(e => {
        productFrequency[e.productName] = (productFrequency[e.productName] || 0) + 1;
    });

    const frequentProducts = Object.entries(productFrequency)
        .filter(([_, freq]) => freq >= 3)
        .map(([name]) => name);
    
    // Filter out already added products in this session (this is hard since ProductsScreen doesn't hold cart)
    // We'll just suggest frequent products.
    return productsList.filter(p => frequentProducts.includes(p.productName)).slice(0, 5);
  }, [prefilledEntryData, rawSavedEntries, productsList]);
  const [selectedCategoryFilter, setSelectedCategoryFilter] = useState(() => localStorage.getItem('pref_categoryFilter') || 'الكل');
  const [adminBrowsePriceMode, setAdminBrowsePriceMode] = useState<'retail' | 'wholesale'>('retail');
  const [priceMode, setPriceMode] = useState<'retail' | 'wholesale'>(() => {
    if (showQuickAdd) {
      const typeToUse = prefilledEntryData?.customerInvoiceType || prefilledEntryData?.customerType;
      if (typeToUse) {
        return typeToUse === 'جملة' ? 'wholesale' : 'retail';
      }
    }
    // Default to retail
    return 'retail';
  });
  const [sortBy, setSortBy] = useState(() => localStorage.getItem('pref_sortBy') || 'category');
  const [mobileGridCols, setMobileGridCols] = useState(() => localStorage.getItem('pref_mobileGridCols') || '2');

  const isAdminUser = Boolean(currentUser?.isAdmin || currentUser?.role === 'admin');
  const isDataEntryUserForDebt = Boolean(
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
  const isAdmin = currentUser?.isAdmin || currentUser?.name === 'الأدمن' || currentUser?.email === 'yasiramirit@gmail.com';
  const isRafat = isDataEntryUserForDebt;
  const isStrictAdminForDebt = Boolean(
    (currentUser?.isAdmin || currentUser?.role === 'admin' || currentUser?.name === 'الأدمن') &&
    currentUser?.role !== 'delegate' &&
    !isDataEntryUserForDebt &&
    !isSauceUser
  );

  // Real-time supervisor monthly category targets (to hide categories reaching >= 120% from ALL delegates)
  const [report11Targets, setReport11Targets] = useState<Report11CategoryTarget[]>(() => {
    try {
      const cached = localStorage.getItem('cache_report11_targets');
      if (cached) {
        const parsed = JSON.parse(cached);
        if (Array.isArray(parsed)) return dedupeReport11Targets(parsed);
      }
    } catch {}
    return [];
  });

  React.useEffect(() => {
    if (isGlobalQuotaExceeded()) return;
    const unsubTargets = sharedOnSnapshot(
      'col:report11_targets',
      collection(db, 'report11_targets'),
      (snapshot: any) => {
        const rawList: Report11CategoryTarget[] = [];
        snapshot.forEach((docSnap: any) => {
          const data = docSnap.data() as Report11CategoryTarget;
          if (data && data.delegateName && data.categoryName) {
            rawList.push({ ...data, id: docSnap.id });
          }
        });
        const dedupedList = dedupeReport11Targets(rawList);
        setReport11Targets(dedupedList);
        try {
          localStorage.setItem('cache_report11_targets', JSON.stringify(dedupedList));
        } catch {}
      },
      (err: any) => logFirestoreErrorGracefully(err, 'report11_targets in ProductsScreen'),
      'products-report11-targets'
    );
    return () => unsubTargets();
  }, []);

  // Compute categories where Supervisor total monthly sales >= 120% of monthly target
  // (Matches Report11Screen supervisorTableData calculation identically)
  const supervisorAchieved120List = useMemo(() => {
    if (!report11Targets || report11Targets.length === 0) return [] as Array<{ categoryName: string; monthlyPct: number }>;

    const activeDelegates = delegatesList.filter(
      (d) =>
        d !== 'الكل' &&
        d !== 'الأدمن' &&
        d !== 'رأفت جمال' &&
        !d.toLowerCase().includes('sauce') &&
        !d.includes('مندوب عام 1') &&
        !d.includes('مندوب عام 2') &&
        !normalizeReport11Arabic(d).includes('شرقاط')
    );
    const standard = ['بكر بدران', 'فيصل فؤاد', 'خلدون جمال', 'محمد جاسم', 'ناجي خلف', 'محمود يوسف'];
    standard.forEach((s) => {
      if (!activeDelegates.includes(s) && !normalizeReport11Arabic(s).includes('شرقاط')) {
        activeDelegates.push(s);
      }
    });

    const achieved: Array<{ categoryName: string; monthlyPct: number }> = [];
    REPORT_11_CATEGORIES.forEach((categoryName) => {
      let catMonthlyTarget = 0;
      let catMonthlySales = 0;

      activeDelegates.forEach((del) => {
        const delNorm = normalizeReport11Arabic(del);
        const targetObj = report11Targets.find((t) => {
          if (normalizeReport11Arabic(t.delegateName) !== delNorm) return false;
          return isMatchingReport11Category(t.categoryName, categoryName);
        });
        if (targetObj) {
          catMonthlyTarget += Number(targetObj.monthlyTarget) || 0;
          catMonthlySales += Number(targetObj.monthlySales) || 0;
        }
      });

      const monthlyPct = catMonthlyTarget > 0 ? (catMonthlySales / catMonthlyTarget) * 100 : 0;
      if (catMonthlyTarget > 0 && monthlyPct >= 120) {
        achieved.push({ categoryName, monthlyPct });
      }
    });

    return achieved;
  }, [report11Targets, delegatesList]);

  const supervisorAchieved120Categories = useMemo(
    () => new Set(supervisorAchieved120List.map((item) => item.categoryName)),
    [supervisorAchieved120List]
  );

  // Hide achieved >= 120% categories from ALL delegates (Admins, Data Entry, and Supervisor can still see them)
  const shouldHideSupervisor120Products = useMemo(() => {
    const isSupervisorRole = Boolean(
      currentUser?.role === 'supervisor' || currentUser?.username?.toLowerCase() === 'supervisor'
    );
    return !isAdmin && !isDataEntryUserForDebt && !isSupervisorRole;
  }, [isAdmin, isDataEntryUserForDebt, currentUser]);

  const isProductHiddenBySupervisor120 = React.useCallback(
    (p: ProductItem): boolean => {
      if (supervisorAchieved120Categories.size === 0) return false;
      const matchedCat = matchSalesEntryToReport11Category({
        categoryName: p.categoryName || '',
        productName: p.productName || '',
      } as SalesEntry);
      return Boolean(matchedCat && supervisorAchieved120Categories.has(matchedCat));
    },
    [supervisorAchieved120Categories]
  );

  React.useEffect(() => {
    if (!isAdmin || isRafat) return;
    const timer = window.setTimeout(() => {
      import('../utils/productCatalogPdf').catch(() => {});
    }, 900);
    return () => window.clearTimeout(timer);
  }, [isAdmin, isRafat]);

  // ... (rest of the component)

  const [customerName, setCustomerName] = useState(() => localStorage.getItem('autosave_customerName') || '');
  const [customerCode, setCustomerCode] = useState(() => localStorage.getItem('autosave_customerCode') || '');
  const [customerAddress, setCustomerAddress] = useState(() => localStorage.getItem('autosave_customerAddress') || '');
  const [customerType, setCustomerType] = useState<'مفرد' | 'جملة'>(() => (localStorage.getItem('autosave_customerType') as 'مفرد' | 'جملة') || 'مفرد');

  const customerDebtBlockStatus = useMemo(
    () => getCustomerDebtBlockStatus(customerCode, customerName),
    [getCustomerDebtBlockStatus, customerCode, customerName]
  );
  const isBlockedByCustomerDebt = Boolean(!isStrictAdminForDebt && customerDebtBlockStatus.isInvoiceBlocked);

  React.useEffect(() => {
    safeSetItem('autosave_customerName', customerName);
    safeSetItem('autosave_customerCode', customerCode);
    safeSetItem('autosave_customerAddress', customerAddress);
    safeSetItem('autosave_customerType', customerType);
  }, [customerName, customerCode, customerAddress, customerType]);

  const determinedCustomerType = useMemo(() => {
    if (!customerCode) return null;
    const route = routes.find(r => r.customerCode === customerCode);
    return route ? route.customerType : 'مفرد';
  }, [routes, customerCode]);

  React.useEffect(() => {
    if (!showQuickAdd) {
      // أثناء التصفح بدون إدخال فاتورة: للأدمن يطبق اختيار زر مفرد/جملة، ولغير الأدمن المفرد افتراضياً
      setPriceMode(isAdmin && !isRafat && !isSauceUser ? adminBrowsePriceMode : 'retail');
      return;
    }
    // عند إدخال فاتورة: يُطبّق نوع الفاتورة أو نوع الزبون على الأسعار تلقائياً ولا يعتمد على زر الأدمن
    const typeToUse = prefilledEntryData?.customerInvoiceType || prefilledEntryData?.customerType;
    if (typeToUse) {
      const mode = typeToUse === 'جملة' ? 'wholesale' : 'retail';
      setPriceMode(mode);
      setCustomerType(typeToUse);
    } else if (determinedCustomerType && !prefilledEntryData) {
      setCustomerType(determinedCustomerType);
      setPriceMode(determinedCustomerType === 'جملة' ? 'wholesale' : 'retail');
    } else {
      setPriceMode(customerType === 'جملة' ? 'wholesale' : 'retail');
    }
  }, [determinedCustomerType, prefilledEntryData, showQuickAdd, customerType, isAdmin, isRafat, isSauceUser, adminBrowsePriceMode]);

  // Removed localStorage sync for priceMode to prevent override

  React.useEffect(() => {
    safeSetItem('pref_sortBy', sortBy);
  }, [sortBy]);

  React.useEffect(() => {
    safeSetItem('pref_mobileGridCols', mobileGridCols);
  }, [mobileGridCols]);



  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  React.useEffect(() => {
    if (prefilledEntryData) {
      setCustomerName(prefilledEntryData.customerName);
      setCustomerCode(prefilledEntryData.customerCode);
      setCustomerAddress(prefilledEntryData.customerAddress);
      if (prefilledEntryData.customerType) {
        setCustomerType(prefilledEntryData.customerType);
      }
    }
  }, [prefilledEntryData]);

  const [selectedQuantities, setSelectedQuantities] = useState<Record<string, string>>(() => {
    try {
      const saved = localStorage.getItem('app_selected_quantities');
      return saved ? JSON.parse(saved) : {};
    } catch { return {}; }
  });
  const [entryModes, setEntryModes] = useState<Record<string, 'piece' | 'carton'>>(() => {
    try {
      const saved = localStorage.getItem('app_entry_modes');
      return saved ? JSON.parse(saved) : {};
    } catch { return {}; }
  });
  const [selectedProductSnapshots, setSelectedProductSnapshots] = useState<Record<string, CartProductSnapshot>>(() => {
    try {
      const saved = localStorage.getItem('app_selected_product_snapshots');
      return saved ? JSON.parse(saved) : {};
    } catch { return {}; }
  });
  const [highlightedIssueId, setHighlightedIssueId] = useState<string | null>(null);
  const [isSavingOrder, setIsSavingOrder] = useState(false);
  const [addingQuantityId, setAddingQuantityId] = useState<string | null>(null);
  const [draftCartons, setDraftCartons] = useState<string>('0');
  const [draftPieces, setDraftPieces] = useState<string>('0');
  const [showLiveInvoiceModal, setShowLiveInvoiceModal] = useState(false);
  const [liveInvoiceNotes, setLiveInvoiceNotes] = useState('');
  const [draftModalQty, setDraftModalQty] = useState<{ prodId: string; value: string } | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);

  React.useEffect(() => {
    safeSetItem('app_selected_quantities', JSON.stringify(selectedQuantities));
  }, [selectedQuantities]);

  React.useEffect(() => {
    safeSetItem('app_entry_modes', JSON.stringify(entryModes));
  }, [entryModes]);

  React.useEffect(() => {
    safeSetItem('app_selected_product_snapshots', JSON.stringify(selectedProductSnapshots));
  }, [selectedProductSnapshots]);

  // Keep metadata snapshots synced for active cart items so deleted/disappeared inventory products remain visible & removable
  React.useEffect(() => {
    setSelectedProductSnapshots(prev => {
      let changed = false;
      const next: Record<string, CartProductSnapshot> = {};

      for (const [prodId, qtyStr] of Object.entries(selectedQuantities)) {
        const q = parseInt(qtyStr, 10);
        if (isNaN(q) || q <= 0) continue;

        const liveProd = productsList.find(p => p.id === prodId);
        if (liveProd) {
          const snap: CartProductSnapshot = {
            id: liveProd.id,
            productName: liveProd.productName,
            productCode: liveProd.productCode || '',
            categoryName: liveProd.categoryName || '',
            cartonQuantity: Number(liveProd.cartonQuantity || liveProd.unitsPerCarton) || 12,
            pieceWeightKg: Number(liveProd.pieceWeightKg) || 0,
            retailPrice: Number(liveProd.retailPrice) || 0,
            wholesalePrice: Number(liveProd.wholesalePrice) || 0,
            imageUrl: liveProd.imageUrl || ''
          };
          const old = prev[prodId];
          if (
            !old ||
            old.productName !== snap.productName ||
            old.productCode !== snap.productCode ||
            old.cartonQuantity !== snap.cartonQuantity ||
            old.imageUrl !== snap.imageUrl
          ) {
            changed = true;
          }
          next[prodId] = snap;
        } else if (prev[prodId]) {
          next[prodId] = prev[prodId];
        }
      }

      if (Object.keys(next).length !== Object.keys(prev).length) {
        changed = true;
      }

      return changed ? next : prev;
    });
  }, [selectedQuantities, productsList]);

  // Inline editing state for Admin
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editCategoryName, setEditCategoryName] = useState('');
  const [editProductCode, setEditProductCode] = useState('');
  const [editProductName, setEditProductName] = useState('');
  const [editCartonQuantity, setEditCartonQuantity] = useState<string | number>('');
  const [editPieceWeightKg, setEditPieceWeightKg] = useState<string | number>('');
  const [editRetailPrice, setEditRetailPrice] = useState<string | number>('');
  const [editWholesalePrice, setEditWholesalePrice] = useState<string | number>('');
  const [editStockCartons, setEditStockCartons] = useState<string | number>('');
  const [editImageUrl, setEditImageUrl] = useState('');
  const [editIsAvailable, setEditIsAvailable] = useState(true);
  const [restockModalProduct, setRestockModalProduct] = useState<ProductItem | null>(null);
  const [restockModalQty, setRestockModalQty] = useState<string>('');
  const [restockingProductId, setRestockingProductId] = useState<string | null>(null);

  // Standalone Image Upload Modal State
  const [showImageUploadModal, setShowImageUploadModal] = useState(false);
  const [imageUploadCode, setImageUploadCode] = useState('');
  const [imageUploadBase64, setImageUploadBase64] = useState('');
  const [imageUploadFile, setImageUploadFile] = useState<File | null>(null);
  const [imageUploadError, setImageUploadError] = useState('');
  const [pendingImageFiles, setPendingImageFiles] = useState<Record<string, { file: File; previewUrl: string }>>({});
  const [uploadingImageIds, setUploadingImageIds] = useState<Record<string, boolean>>({});

  const [isStandaloneUploading, setIsStandaloneUploading] = useState(false);

  // >5s Long-Press Product Details Modal
  const LONG_PRESS_DURATION_MS = 5100;
  const [longPressProduct, setLongPressProduct] = useState<ProductItem | null>(null);
  const [holdingProgress, setHoldingProgress] = useState<{ prodId: string; progress: number } | null>(null);
  const longPressTimerRef = React.useRef<number | null>(null);
  const longPressTickRef = React.useRef<number | null>(null);
  const longPressStartRef = React.useRef<{ x: number; y: number; prodId: string } | null>(null);
  const longPressTriggeredRef = React.useRef<boolean>(false);

  const clearLongPressTimers = React.useCallback(() => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    if (longPressTickRef.current !== null) {
      window.clearInterval(longPressTickRef.current);
      longPressTickRef.current = null;
    }
    longPressStartRef.current = null;
    setHoldingProgress(null);
  }, []);

  React.useEffect(() => () => clearLongPressTimers(), [clearLongPressTimers]);

  const handleCardPointerDown = (e: React.PointerEvent<HTMLDivElement>, prod: ProductItem, isEditingCard: boolean) => {
    if (isEditingCard) return;
    const target = e.target as HTMLElement | null;
    if (target && target.closest('button, input, select, textarea, label, a')) return;
    if (e.button !== undefined && e.button !== 0 && e.pointerType === 'mouse') return;

    clearLongPressTimers();
    longPressTriggeredRef.current = false;
    const startX = e.clientX;
    const startY = e.clientY;
    const startedAt = Date.now();
    longPressStartRef.current = { x: startX, y: startY, prodId: prod.id };

    longPressTickRef.current = window.setInterval(() => {
      const elapsed = Date.now() - startedAt;
      if (elapsed < 400) return;
      const pct = Math.min(100, Math.round(((elapsed - 400) / (LONG_PRESS_DURATION_MS - 400)) * 100));
      setHoldingProgress({ prodId: prod.id, progress: pct });
    }, 80);

    longPressTimerRef.current = window.setTimeout(() => {
      longPressTriggeredRef.current = true;
      clearLongPressTimers();
      setLongPressProduct(prod);
      if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
        try { navigator.vibrate(40); } catch {}
      }
    }, LONG_PRESS_DURATION_MS);
  };

  const handleCardPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const start = longPressStartRef.current;
    if (!start) return;
    if (Math.abs(e.clientX - start.x) > 12 || Math.abs(e.clientY - start.y) > 12) {
      clearLongPressTimers();
    }
  };

  const updateProductImage = async (productId: string, file: File) => {
    try {
      setUploadingImageIds(prev => ({ ...prev, [productId]: true }));
      const prod = productsList.find(p => p.id === productId);
      const downloadUrl = await uploadProductImage(productId, file, prod?.imageUrl);
      if (downloadUrl) {
        setUserMessage('تم حفظ وتحديث صورة المنتج في Firebase بنجاح 🖼️✅');
        setPendingImageFiles(prev => {
          const next = { ...prev };
          delete next[productId];
          return next;
        });
        setFailedImageUrls(prev => {
          const next = { ...prev };
          delete next[productId];
          return next;
        });
      } else {
        setUserMessage('فشل رفع وتحديث صورة المنتج');
      }
    } catch (err) {
      console.error('Error updating product image:', err);
      setUserMessage('حدث خطأ أثناء رفع الصورة');
    } finally {
      setUploadingImageIds(prev => ({ ...prev, [productId]: false }));
    }
  };

  const isNewInvoice = !!prefilledEntryData;

  // Gift Promotion Notification Alert State
  const [giftAlertNotification, setGiftAlertNotification] = useState<{
    isOpen: boolean;
    earnedGifts: {
      productName: string;
      orderedText: string;
      giftPieces: number;
      conditionText: string;
    }[];
  } | null>(null);

  const exportProductCardsPdf = async () => {
    if (isExportingCatalogPdf) return;
    if (!productsList || productsList.length === 0) {
      setUserMessage('لا توجد منتجات لتصديرها في الكتلوك');
      return;
    }

    setIsExportingCatalogPdf(true);
    setCatalogPdfProgressLabel('جاري التحضير...');
    try {
      const { exportAllProductsCatalogPdf } = await import('../utils/productCatalogPdf');
      const count = await exportAllProductsCatalogPdf(productsList, (progress) => {
        if (progress.phase === 'images') {
          setCatalogPdfProgressLabel(`تجهيز الصور ${progress.current}/${progress.total}`);
        } else {
          setCatalogPdfProgressLabel(`صفحة ${progress.current}/${progress.total}`);
        }
      });
      if (count > 0) {
        setUserMessage(`تم تصدير كتلوك المنتجات بالكامل (${count} صنف) بصيغة PDF ✅`);
      }
    } catch (err) {
      console.error('Error exporting product catalog PDF:', err);
      setUserMessage('حدث خطأ أثناء تصدير كتلوك المنتجات PDF');
    } finally {
      setIsExportingCatalogPdf(false);
      setCatalogPdfProgressLabel('');
    }
  };

  const handleImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.readAsDataURL(file);
    reader.onload = (event) => {
      const img = new Image();
      img.src = event.target?.result as string;
      img.onload = () => {
        const canvas = document.createElement('canvas');
        const MAX_WIDTH = 500;
        const MAX_HEIGHT = 500;
        let width = img.width;
        let height = img.height;

        if (width > height) {
          if (width > MAX_WIDTH) {
            height *= MAX_WIDTH / width;
            width = MAX_WIDTH;
          }
        } else {
          if (height > MAX_HEIGHT) {
            width *= MAX_HEIGHT / height;
            height = MAX_HEIGHT;
          }
        }
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(img, 0, 0, width, height);
          const compressedDataUrl = canvas.toDataURL('image/jpeg', 0.7);
          setEditImageUrl(compressedDataUrl);
        }
      };
    };
    e.target.value = ''; // Reset input
  };

  const { adminInStockCount, adminOutOfStockCount } = useMemo(() => {
    if (!isAdmin) return { adminInStockCount: 0, adminOutOfStockCount: 0 };
    let inStock = 0;
    let outOfStock = 0;
    productsList.forEach(p => {
      const liveStock = getProductLiveStock(p);
      if (p.isAvailable !== false && liveStock.cartons >= 2) {
        inStock += 1;
      } else {
        outOfStock += 1;
      }
    });
    return { adminInStockCount: inStock, adminOutOfStockCount: outOfStock };
  }, [productsList, isAdmin, getProductLiveStock]);

  const { categoriesList, categoryCountsMap } = useMemo(() => {
    if (isSauceUser) return { categoriesList: ['صلصات'], categoryCountsMap: {} as Record<string, number> };
    const cats = new Set<string>();
    const counts: Record<string, number> = {};
    let totalInTab = 0;

    productsList.forEach(p => {
      const cat = (p.categoryName || '').trim();
      const liveStock = getProductLiveStock(p);
      const isAdminAvailable = p.isAvailable !== false && liveStock.cartons >= 2;
      const isAvailableInCurrentView = isAdmin
        ? (adminStockTab === 'inStock' ? isAdminAvailable : !isAdminAvailable)
        : (p.isAvailable !== false && liveStock.cartons >= 5 && (!shouldHideSupervisor120Products || !isProductHiddenBySupervisor120(p)));

      if (isAvailableInCurrentView) {
        totalInTab += 1;
        if (cat) {
          cats.add(cat);
          counts[cat] = (counts[cat] || 0) + 1;
        }
      }
    });
    counts['الكل'] = totalInTab;

    const sortedCats = Array.from(cats).sort((a, b) => {
      const prioA = getCategoryPriorityIndex(a);
      const prioB = getCategoryPriorityIndex(b);
      if (prioA !== prioB) return prioA - prioB;
      return a.localeCompare(b, 'ar');
    });
    return { categoriesList: ['الكل', ...sortedCats], categoryCountsMap: counts };
  }, [productsList, isSauceUser, isAdmin, adminStockTab, getProductLiveStock, shouldHideSupervisor120Products, isProductHiddenBySupervisor120]);

  // في حال اختفى تصنيف محدد لعدم توفره في المخزن، يتم إعادة ضبط الفلتر تلقائياً إلى "الكل"
  React.useEffect(() => {
    if (selectedCategoryFilter !== 'الكل' && !categoriesList.includes(selectedCategoryFilter)) {
      setSelectedCategoryFilter('الكل');
      try {
        localStorage.setItem('pref_categoryFilter', 'الكل');
      } catch {}
    }
  }, [categoriesList, selectedCategoryFilter]);

  // حساب قائمة الأصناف التي طرأ تغيير على أسعارها تلقائياً مقارنة بآخر سجل
  const priceChangedProducts = useMemo(() => {
    return productsList.filter(p => {
      const status = getPriceChangeStatus(p, priceMode);
      return status.hasAnyChange;
    });
  }, [productsList, priceMode]);

  // Real-time stock & catalog-presence validation for all items in the active invoice
  const cartStockIssues = useMemo<CartStockIssue[]>(() => {
    const issues: CartStockIssue[] = [];
    for (const [prodId, qtyStr] of Object.entries(selectedQuantities)) {
      const q = parseInt(qtyStr, 10);
      if (isNaN(q) || q <= 0) continue;

      const unit = entryModes[prodId] || 'piece';
      const prod = productsList.find(p => p.id === prodId);

      if (!prod) {
        const snap = selectedProductSnapshots[prodId];
        const upc = Number(snap?.cartonQuantity) || 12;
        issues.push({
          prodId,
          productName: snap?.productName || 'منتج غير متوفر بالجرد',
          productCode: snap?.productCode || '',
          categoryName: snap?.categoryName || 'اختفى من الجرد',
          cartonQuantity: upc,
          imageUrl: snap?.imageUrl || '',
          reason: 'removed',
          requestedQty: q,
          unit,
          requestedUnits: unit === 'carton' ? q * upc : q,
          availableUnits: 0,
          unitsPerCarton: upc
        });
        continue;
      }

      const { totalUnits, unitsPerCarton: upc } = getProductLiveStock(prod);
      const requestedUnits = unit === 'carton' ? (q * upc) : q;
      const effectiveAvailable = prod.isAvailable === false ? 0 : totalUnits;

      if (requestedUnits > effectiveAvailable) {
        issues.push({
          prodId,
          productName: prod.productName,
          productCode: prod.productCode || '',
          categoryName: prod.categoryName || '',
          cartonQuantity: Number(prod.cartonQuantity || prod.unitsPerCarton) || upc,
          imageUrl: prod.imageUrl || '',
          reason: prod.isAvailable === false ? 'unavailable' : 'insufficient',
          requestedQty: q,
          unit,
          requestedUnits,
          availableUnits: effectiveAvailable,
          unitsPerCarton: upc
        });
      }
    }
    return issues;
  }, [selectedQuantities, productsList, selectedProductSnapshots, entryModes, getProductLiveStock]);

  const removedCartIssues = useMemo(
    () => cartStockIssues.filter(issue => issue.reason === 'removed'),
    [cartStockIssues]
  );

  const hasAnyOversoldProduct = cartStockIssues.length > 0;
  const oversoldProductMessage = useMemo(() => {
    if (cartStockIssues.length === 0) return '';
    const first = cartStockIssues[0];
    if (first.reason === 'removed') {
      return `المنتج (${first.productName}) انتهى واختفى من الجرد الحالي. يرجى مسحه من الفاتورة ثم إعادة الحفظ.`;
    }
    if (first.reason === 'unavailable') {
      return `المنتج (${first.productName}) غير متوفر حالياً بالمخزن. يرجى مسحه من الفاتورة ثم إعادة الحفظ.`;
    }
    const availCartons = Math.floor(first.availableUnits / first.unitsPerCarton);
    const availPieces = first.availableUnits % first.unitsPerCarton;
    return `الكمية المطلوبة تتجاوز المخزون المتوفر للمنتج (${first.productName}). المتاح: ${availCartons} كارتون و ${availPieces} قطعة.`;
  }, [cartStockIssues]);

  const focusProblematicProduct = (targetProdId?: string) => {
    setShowQuickAdd(true);
    setSelectedCategoryFilter('الكل');
    setSearchTerm('');
    setShowOnlyPriceChanged(false);
    setAddingQuantityId(null);

    const idToFocus = targetProdId || cartStockIssues[0]?.prodId || null;
    if (idToFocus) {
      if (isAdmin) {
        const targetProd = productsList.find(p => p.id === idToFocus);
        if (targetProd) {
          const live = getProductLiveStock(targetProd);
          const isAvail = targetProd.isAvailable !== false && live.cartons >= 2;
          setAdminStockTab(isAvail ? 'inStock' : 'outOfStock');
        }
      }
      setHighlightedIssueId(idToFocus);
      setTimeout(() => {
        const el = document.getElementById(`product-card-${idToFocus}`);
        if (el) {
          el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      }, 150);
    }
  };

  const cartIssueIdsSet = useMemo(
    () => new Set(cartStockIssues.map(i => i.prodId)),
    [cartStockIssues]
  );

  const filteredProducts = useMemo(() => {
    let filtered = productsList.filter(p => {
      const hasCartQty = (parseInt(selectedQuantities[p.id] || '0', 10) || 0) > 0;
      const isIssueItem = cartIssueIdsSet.has(p.id);

      // If user is mohammedsauce, strictly limit to category "صلصات" unless it's an active invoice issue
      if (isSauceUser && !isIssueItem && p.categoryName?.trim() !== 'صلصات') {
        return false;
      }

      // فلترة الأصناف المغيرة أسعارها مؤخراً عند تفعيل الخيار (باستثناء الأصناف المشمولة بمشكلة في الفاتورة)
      if (showOnlyPriceChanged && !isIssueItem) {
        const status = getPriceChangeStatus(p, priceMode);
        if (!status.hasAnyChange) return false;
      }

      const liveStock = getProductLiveStock(p);
      if (isAdmin) {
        const isAdminAvailable = p.isAvailable !== false && liveStock.cartons >= 2;
        if (adminStockTab === 'inStock' && !isAdminAvailable) return false;
        if (adminStockTab === 'outOfStock' && isAdminAvailable) return false;
      } else {
        // Never hide products that the rep already entered in the current invoice even if stock dropped < 5 cartons or unavailable
        if (!hasCartQty && (p.isAvailable === false || liveStock.cartons < 5)) return false;
        // Hide product cards from ALL delegates when supervisor monthly sales reach >= 120% of monthly target for that category
        if (shouldHideSupervisor120Products && !hasCartQty && !isIssueItem && isProductHiddenBySupervisor120(p)) {
          return false;
        }
      }

      if (isIssueItem) return true;

      const term = (debouncedSearchTerm || '').toLowerCase();
      const matchSearch = 
        (p.productName || '').toLowerCase().includes(term) ||
        (p.productCode || '').toLowerCase().includes(term) ||
        (p.categoryName || '').toLowerCase().includes(term);
      
      const matchCat = isSauceUser ? true : (selectedCategoryFilter === 'الكل' || p.categoryName === selectedCategoryFilter);
      return matchSearch && matchCat;
    });

    filtered.sort((a, b) => {
      // 0. Always float problematic cart products to the very top so the rep can fix or delete them immediately
      const issueA = cartIssueIdsSet.has(a.id) ? 1 : 0;
      const issueB = cartIssueIdsSet.has(b.id) ? 1 : 0;
      if (issueA !== issueB) return issueB - issueA;

      // 1. Primary Sort: Category Priority Order
      const prioA = getCategoryPriorityIndex(a.categoryName);
      const prioB = getCategoryPriorityIndex(b.categoryName);
      if (prioA !== prioB) return prioA - prioB;

      // 2. Secondary Sort: Selected user criteria within the same category
      if (sortBy === 'price_changed') {
        const changeA = getPriceChangeStatus(a, priceMode).hasAnyChange ? 1 : 0;
        const changeB = getPriceChangeStatus(b, priceMode).hasAnyChange ? 1 : 0;
        if (changeA !== changeB) return changeB - changeA;
        return (b.priceUpdatedAt || 0) - (a.priceUpdatedAt || 0);
      } else if (sortBy === 'most_sold') {
        const salesMap = new globalThis.Map<string, number>();
        rawSavedEntries?.forEach(entry => {
          salesMap.set(entry.productName, (salesMap.get(entry.productName) || 0) + entry.quantity);
        });
        const salesA = salesMap.get(a.productName) || 0;
        const salesB = salesMap.get(b.productName) || 0;
        if (salesA !== salesB) return salesB - salesA;
      } else if (sortBy === 'file_order') {
        return productsList.indexOf(a) - productsList.indexOf(b);
      } else if (sortBy === 'weight') {
        const wA = Number(a.pieceWeightKg) || 0;
        const wB = Number(b.pieceWeightKg) || 0;
        if (wA !== wB) return wB - wA;
      } else if (sortBy === 'price') {
        const priceA = ((priceMode === 'retail' ? a.retailPrice : a.wholesalePrice) || 0) * (Number(a.cartonQuantity) || 1);
        const priceB = ((priceMode === 'retail' ? b.retailPrice : b.wholesalePrice) || 0) * (Number(b.cartonQuantity) || 1);
        if (priceA !== priceB) return priceB - priceA;
      } else if (sortBy === 'stock') {
        const stockA = a.stockCartons || 0;
        const stockB = b.stockCartons || 0;
        if (stockA !== stockB) return stockB - stockA;
      }

      // Default secondary: Product Name
      return a.productName.localeCompare(b.productName, 'ar');
    });

    return filtered;
  }, [productsList, debouncedSearchTerm, selectedCategoryFilter, isAdmin, adminStockTab, isSauceUser, sortBy, priceMode, rawSavedEntries, showOnlyPriceChanged, getProductLiveStock, selectedQuantities, cartIssueIdsSet, shouldHideSupervisor120Products, isProductHiddenBySupervisor120]);

  const handleStandaloneImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImageUploadFile(file);
    const reader = new FileReader();
    reader.readAsDataURL(file);
    reader.onload = (event) => {
      setImageUploadBase64(event.target?.result as string);
    };
    e.target.value = '';
  };

  const handleStandaloneImageSubmit = async () => {
    if (isStandaloneUploading) return;
    setImageUploadError('');
    const targetCode = imageUploadCode.trim().toLowerCase();
    if (!targetCode) {
      setImageUploadError('يرجى إدخال كود المنتج');
      return;
    }
    if (!imageUploadFile) {
      setImageUploadError('يرجى اختيار صورة');
      return;
    }

    const prod = productsList.find(
      p => String(p.productCode || '').trim().toLowerCase() === targetCode
    );
    if (!prod) {
      setImageUploadError('لم يتم العثور على منتج بهذا الكود');
      return;
    }

    try {
      setIsStandaloneUploading(true);
      const downloadURL = await uploadProductImage(prod.id, imageUploadFile, prod.imageUrl);
      if (downloadURL) {
        setFailedImageUrls(prev => {
          const next = { ...prev };
          delete next[prod.id];
          return next;
        });
        setShowImageUploadModal(false);
        setImageUploadCode('');
        setImageUploadBase64('');
        setImageUploadFile(null);
        setUserMessage('تم حفظ صورة المنتج في Firebase وربطها بنجاح ✅');
      } else {
        setImageUploadError('تعذر حفظ الصورة في Firebase، يرجى المحاولة مرة أخرى');
      }
    } finally {
      setIsStandaloneUploading(false);
    }
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    importProductsFromExcel(file);
    e.target.value = '';
  };

  const handlePiecesFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    importPiecesInventoryFromExcel(file);
    e.target.value = '';
  };

  const downloadExcelTemplate = () => {
    const headers = [
      'صنف المنتج',
      'كود المنتج',
      'عدد بالكارتون',
      'اسم المنتج',
      'وزن القطعة الواحدة',
      'سعر القطعة مفرد',
      'سعر القطعة جملة',
      'عدد الكارتون المتوفر بالمخزن'
    ];
    const csvContent = '\uFEFF' + headers.join(',') + '\n';
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.setAttribute('href', url);
    link.setAttribute('download', 'نموذج_المنتجات.csv');
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const startEditing = (p: ProductItem) => {
    if (!isAdmin || isRafat) return;
    setEditingId(p.id);
    setEditCategoryName(p.categoryName);
    setEditProductCode(p.productCode);
    setEditProductName(p.productName);
    setEditCartonQuantity(p.cartonQuantity ?? p.unitsPerCarton ?? 12);
    setEditPieceWeightKg(p.pieceWeightKg.toString());
    setEditRetailPrice(p.retailPrice?.toString() || '0');
    setEditWholesalePrice(p.wholesalePrice?.toString() || '0');
    const currentCartons =
      p.totalCartons ??
      p.stockCartons ??
      Math.floor((p.totalUnits ?? p.totalPieces ?? 0) / (Number(p.unitsPerCarton || p.cartonQuantity) || 12));
    setEditStockCartons(currentCartons.toString());
    setEditImageUrl(p.imageUrl || '');
    setEditIsAvailable(p.isAvailable !== false);
    setExpandedId(p.id); // Expand when editing
  };

  const cancelEditing = () => {
    setEditingId(null);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement | HTMLSelectElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      const container = e.currentTarget.closest('.entry-grid-container');
      if (!container) return;
      const focusableElements = Array.from(
        container.querySelectorAll('input, select')
      ) as HTMLElement[];
      const index = focusableElements.indexOf(e.currentTarget);
      if (index > -1 && index + 1 < focusableElements.length) {
        focusableElements[index + 1].focus();
      }
    }
  };

  const saveEditing = (id: string) => {
    const currentProd = productsList.find(p => p.id === id);
    const newStockCartons = Number(editStockCartons) || 0;
    const unitsPerCarton = Number(editCartonQuantity) || 12;
    const newTotalPieces = newStockCartons * unitsPerCarton;
    const newRetail = Number(editRetailPrice) || 0;
    const newWholesale = Number(editWholesalePrice) || 0;

    const currentRetail = Number(currentProd?.retailPrice) || 0;
    const currentWholesale = Number(currentProd?.wholesalePrice) || 0;
    const retailChanged = currentRetail > 0 && newRetail > 0 && newRetail !== currentRetail;
    const wholesaleChanged = currentWholesale > 0 && newWholesale > 0 && newWholesale !== currentWholesale;

    updateProduct(id, {
      categoryName: editCategoryName.trim() || 'عام',
      productCode: editProductCode.trim() || 'PRD-000',
      productName: editProductName.trim() || 'منتج جديد',
      unitsPerCarton: unitsPerCarton,
      cartonQuantity: unitsPerCarton,
      totalPieces: newTotalPieces,
      totalUnits: newTotalPieces,
      totalCartons: newStockCartons,
      stockCartons: newStockCartons,
      initialStockCartons: newStockCartons,
      pieceWeightKg: Number(editPieceWeightKg) || 0,
      retailPrice: newRetail,
      wholesalePrice: newWholesale,
      previousRetailPrice: retailChanged ? currentRetail : currentProd?.previousRetailPrice,
      previousWholesalePrice: wholesaleChanged ? currentWholesale : currentProd?.previousWholesalePrice,
      priceUpdatedAt: (retailChanged || wholesaleChanged) ? Date.now() : currentProd?.priceUpdatedAt,
      imageUrl: editImageUrl.trim(),
      isAvailable: editIsAvailable,
      isVisible: editIsAvailable && newStockCartons >= 5,
      isGift: Boolean(currentProd?.isGift),
    });
    setEditingId(null);
  };

  const handleAdminQuickRestock = async (prod: ProductItem) => {
    if (!isAdmin || isRafat || restockingProductId) return;
    const addCartons = parseInt(restockModalQty, 10) || 0;
    if (addCartons <= 0) return;

    try {
      setRestockingProductId(prod.id);
      const live = getProductLiveStock(prod);
      const upc = live.unitsPerCarton || Number(prod.unitsPerCarton || prod.cartonQuantity) || 12;
      const addedUnits = addCartons * upc;
      const newLiveUnits = live.totalUnits + addedUnits;
      const newLiveCartons = Math.floor(newLiveUnits / upc);
      const newBaselineUnits = newLiveUnits + live.soldToday;
      const newBaselineCartons = Math.floor(newBaselineUnits / upc);
      const isNowVisibleToReps = newLiveCartons >= 5;

      await updateProduct(prod.id, {
        totalPieces: newBaselineUnits,
        totalUnits: newBaselineUnits,
        totalCartons: newBaselineCartons,
        stockCartons: newBaselineCartons,
        initialStockCartons: newBaselineCartons,
        isAvailable: true,
        isVisible: isNowVisibleToReps,
      });

      setRestockModalQty('');
      setRestockModalProduct(null);

      if (isNowVisibleToReps) {
        setUserMessage(
          `تمت إضافة ${addCartons} كارتون للمنتج (${prod.productName}) — المتوفر الآن ${newLiveCartons} كارتون وأصبح ظاهراً للمندوبين ✅`
        );
      } else {
        setUserMessage(
          `تمت إضافة ${addCartons} كارتون للمنتج (${prod.productName}) — المتوفر الآن ${newLiveCartons} كارتون (يظهر للمندوبين عند توفر 5 كارتون فأكثر)`
        );
      }
    } finally {
      setRestockingProductId(null);
    }
  };

  const [showConfirmDialog, setShowConfirmDialog] = useState(false);
  const [showConditionsModal, setShowConditionsModal] = useState(false);
  const [minInvoiceAlertData, setMinInvoiceAlertData] = useState<{ total: number; count: number } | null>(null);
  const [saveSummary, setSaveSummary] = useState<{ total: number, itemCount: number } | null>(null);

  const isEditingInvoice = useMemo(() => {
    const trimmedCustomerName = customerName.trim();
    const cCode = String(customerCode || '').trim();
    return Boolean(
      prefilledEntryData?.isEditing ||
      (trimmedCustomerName && rawSavedEntries.some(e => e.customerName.trim() === trimmedCustomerName)) ||
      (cCode && rawSavedEntries.some(e => e.customerCode && String(e.customerCode).trim() === cCode))
    );
  }, [prefilledEntryData, customerName, customerCode, rawSavedEntries]);

  // Current Invoice Totals for the sticky bottom bar and validation
  const currentInvoiceTotals = useMemo(() => {
    const entries = Object.entries(selectedQuantities);
    let totalAmount = 0;
    let totalWeightKg = 0;
    let itemCount = 0;
    let cartItemCount = 0;
    const uniqueProducts = new Set<string>();

    for (const [prodId, qtyStr] of entries) {
      let q = parseInt(qtyStr, 10);
      if (isNaN(q) || q <= 0) continue;
      cartItemCount += 1;

      const prod = productsList.find(p => p.id === prodId);
      if (!prod) continue;

      const unit = entryModes[prodId] || 'piece';
      if (unit === 'carton') {
        q = q * (Number(prod.cartonQuantity) || 1);
      }

      const price = priceMode === 'retail' ? (prod.retailPrice || 0) : (prod.wholesalePrice || 0);
      const matchedDisc = findMatchingDiscountPromotion(discountPromotions, prod.productCode, prod.productName, q, priceMode);
      const effectivePrice = calculateDiscountedPiecePrice(price, matchedDisc?.discountPercent || 0);
      totalAmount += (effectivePrice * q);
      itemCount += 1;
      uniqueProducts.add(prod.productName);

      const wGrams = Math.round(Number(prod.pieceWeightKg) * 1000) || 0;
      const totalW = (q * wGrams) / 1000;
      totalWeightKg += totalW;
    }

    return {
      totalAmount,
      totalWeightKg,
      itemCount,
      cartItemCount,
      uniqueCount: uniqueProducts.size,
    };
  }, [selectedQuantities, productsList, entryModes, priceMode, discountPromotions]);

  const liveInvoiceItems = useMemo(() => {
    const items: {
      prodId: string;
      productName: string;
      imageUrl: string;
      entryUnit: 'piece' | 'carton';
      enteredQty: number;
      totalPieces: number;
      cartonQuantity: number;
      originalUnitPiecePrice: number;
      discountPercent: number;
      unitPiecePrice: number;
      displayUnitPrice: number;
      lineTotal: number;
      lineWeightKg: number;
      availableUnits: number;
      existsInInventory: boolean;
      isUnavailable: boolean;
      isOversold: boolean;
    }[] = [];

    for (const [prodId, qtyStr] of Object.entries(selectedQuantities)) {
      const q = parseInt(qtyStr, 10);
      if (isNaN(q) || q <= 0) continue;

      const prod = productsList.find(p => p.id === prodId);
      const snap = selectedProductSnapshots[prodId];
      const entryUnit = entryModes[prodId] || 'piece';

      if (!prod) {
        const upc = Number(snap?.cartonQuantity) || 12;
        const totalPieces = entryUnit === 'carton' ? q * upc : q;
        const unitPiecePrice = snap
          ? (priceMode === 'retail' ? (snap.retailPrice || 0) : (snap.wholesalePrice || 0))
          : 0;
        const displayUnitPrice = entryUnit === 'carton' ? unitPiecePrice * upc : unitPiecePrice;
        const wGrams = Math.round(Number(snap?.pieceWeightKg || 0) * 1000) || 0;
        items.push({
          prodId,
          productName: snap?.productName || 'منتج غير متوفر بالجرد',
          imageUrl: snap?.imageUrl || '',
          entryUnit,
          enteredQty: q,
          totalPieces,
          cartonQuantity: upc,
          originalUnitPiecePrice: unitPiecePrice,
          discountPercent: 0,
          unitPiecePrice,
          displayUnitPrice,
          lineTotal: unitPiecePrice * totalPieces,
          lineWeightKg: (totalPieces * wGrams) / 1000,
          availableUnits: 0,
          existsInInventory: false,
          isUnavailable: true,
          isOversold: true,
        });
        continue;
      }

      const { totalUnits, unitsPerCarton } = getProductLiveStock(prod);
      const upc = Number(prod.cartonQuantity || unitsPerCarton) || 12;
      const totalPieces = entryUnit === 'carton' ? q * upc : q;
      const originalUnitPiecePrice = priceMode === 'retail' ? (prod.retailPrice || 0) : (prod.wholesalePrice || 0);
      const matchedDisc = findMatchingDiscountPromotion(discountPromotions, prod.productCode, prod.productName, totalPieces, priceMode);
      const discountPercent = matchedDisc?.discountPercent || 0;
      const unitPiecePrice = calculateDiscountedPiecePrice(originalUnitPiecePrice, discountPercent);
      const displayUnitPrice = entryUnit === 'carton' ? unitPiecePrice * upc : unitPiecePrice;
      const wGrams = Math.round(Number(prod.pieceWeightKg) * 1000) || 0;
      const effectiveAvailable = prod.isAvailable === false ? 0 : totalUnits;

      items.push({
        prodId,
        productName: prod.productName,
        imageUrl: prod.imageUrl || snap?.imageUrl || '',
        entryUnit,
        enteredQty: q,
        totalPieces,
        cartonQuantity: upc,
        originalUnitPiecePrice,
        discountPercent,
        unitPiecePrice,
        displayUnitPrice,
        lineTotal: unitPiecePrice * totalPieces,
        lineWeightKg: (totalPieces * wGrams) / 1000,
        availableUnits: effectiveAvailable,
        existsInInventory: true,
        isUnavailable: prod.isAvailable === false,
        isOversold: totalPieces > effectiveAvailable,
      });
    }

    return items;
  }, [selectedQuantities, productsList, selectedProductSnapshots, entryModes, priceMode, getProductLiveStock, discountPromotions]);

  const prepareSave = () => {
    setErrorMessage(null);
    if (isFieldRepresentativeUser(currentUser)) {
      const gpsStatusNow = getLastKnownGpsTrackingStatus();
      const liveCoordsNow = getLastKnownRepCoords();
      if (gpsStatusNow !== 'idle' && (gpsStatusNow !== 'active' || !liveCoordsNow)) {
        const msg = 'يجب تفعيل صلاحية الموقع (GPS) أولاً عند طلب أو حفظ فاتورة للزبون.';
        setErrorMessage(msg);
        addToast?.({
          title: 'مطلوب تفعيل الموقع (GPS)',
          message: msg,
          type: 'reminder',
        });
        requestGeolocationFromUserGesture({ openHelpOnError: true });
        return;
      }
    }
    if (hasAnyOversoldProduct) {
      const msg = oversoldProductMessage || 'الكمية المطلوبة تتجاوز المخزون المتوفر أو أن الصنف اختفى من الجرد.';
      setErrorMessage(msg);
      addToast?.({
        type: 'reminder',
        title: 'يرجى مراجعة المنتجات المحددة ⚠️',
        message: msg
      });
      focusProblematicProduct(cartStockIssues[0]?.prodId);
      return;
    }
    const trimmedCustomerName = customerName.trim();
    if (!trimmedCustomerName) {
      setErrorMessage('تنبيه: لم تقم بإدخال اسم الزبون!');
      return;
    }

    const itemsToSave = [];
    const entries = Object.entries(selectedQuantities);
    
    let total = 0;
    let itemCount = 0;
    const uniqueProducts = new Set<string>();

    for (const [prodId, qtyStr] of entries) {
      let q = parseInt(qtyStr, 10);
      if (isNaN(q) || q <= 0) continue;
      
      const prod = productsList.find(p => p.id === prodId);
      if (!prod) continue;
      
      const unit = entryModes[prodId] || 'piece';
      const enteredQty = q;
      if (unit === 'carton') {
        q = q * (Number(prod.cartonQuantity) || 1);
      }
      
      const price = priceMode === 'retail' ? (prod.retailPrice || 0) : (prod.wholesalePrice || 0);
      const matchedDisc = findMatchingDiscountPromotion(discountPromotions, prod.productCode, prod.productName, q, priceMode);
      const discountedPrice = calculateDiscountedPiecePrice(price, matchedDisc?.discountPercent || 0);
      total += (discountedPrice * q);
      itemCount += 1;
      uniqueProducts.add(prod.productName);
    }

    if (itemCount === 0) {
      setErrorMessage('تنبيه: لم تقم باختيار أي منتجات لإضافتها للفاتورة!');
      return;
    }

    if (!isEditingInvoice && isBlockedByCustomerDebt) {
      setErrorMessage(
        `ممنوع إنشاء فاتورة: كود هذا الزبون مذكور في جدول الديون بمبلغ (${Math.round(customerDebtBlockStatus.totalDebtAmount).toLocaleString('en-US')} د.ع — ${customerDebtBlockStatus.hasDueDebt ? 'مستحق' : 'غير مستحق'})، ويُمنع إنشاء الفاتورة بغض النظر عن حالة الاستحقاق.`
      );
      return;
    }

    // شرط الـ 25 ألف و 2 أصناف يطبق فقط على الفواتير الجديدة ويستثنى في حالة التعديل أو عند دخول الأدمن
    if (!isEditingInvoice && !isAdminUser) {
      if (total < 25000 || uniqueProducts.size < 2) {
        setMinInvoiceAlertData({ total, count: uniqueProducts.size });
        return;
      }
    }

    // Check for earned gift promotions
    const today = new Date().toISOString().split('T')[0];
    const earnedGiftsList: {
      productName: string;
      orderedText: string;
      giftPieces: number;
      conditionText: string;
    }[] = [];

    entries.forEach(([prodId, qtyStr]) => {
      const q = parseInt(qtyStr, 10);
      if (isNaN(q) || q <= 0) return;
      const prod = productsList.find(p => p.id === prodId);
      if (!prod) return;

      const unit = entryModes[prodId] || 'piece';
      const cartonSize = Number(prod.cartonQuantity) || 1;
      const totalPiecesOrdered = unit === 'carton' ? (q * cartonSize) : q;
      const orderedText = unit === 'carton' 
        ? `${q} كارتون (${totalPiecesOrdered} قطعة)` 
        : `${q} قطعة`;

      // Find active gift promotion for this product
      const norm = (s: string) => (s || '').trim().toLowerCase();
      const baghdadToday = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Baghdad' });
      const invoiceType = priceMode === 'wholesale' ? 'جملة' : 'مفرد';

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
        const requiredUnit = matchingPromotion.conditionUnit || 'piece';
        const requiredQty = matchingPromotion.conditionQuantity;
        let qualifiedMultiplier = 0;

        if (requiredUnit === 'carton') {
          const cartonsOrdered = unit === 'carton' ? q : Math.floor(q / cartonSize);
          if (requiredQty > 0) {
            qualifiedMultiplier = Math.floor(cartonsOrdered / requiredQty);
          }
        } else {
          // piece unit
          if (requiredQty > 0) {
            qualifiedMultiplier = Math.floor(totalPiecesOrdered / requiredQty);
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

          earnedGiftsList.push({
            productName: giftProd.productName,
            orderedText,
            giftPieces: totalGiftPieces,
            conditionText: matchingPromotion.requirementCondition
          });
        }
      }
    });

    setSaveSummary({ total, itemCount });
    setShowConfirmDialog(true);
  };

  const handleSaveQuickAdd = async () => {
    if (isSavingOrder) return;
    // Re-calculating items for the actual save
    if (hasAnyOversoldProduct) {
      setShowConfirmDialog(false);
      setErrorMessage(oversoldProductMessage || 'الكمية المطلوبة تتجاوز المخزون المتوفر أو الصنف اختفى من الجرد.');
      focusProblematicProduct(cartStockIssues[0]?.prodId);
      return;
    }
    const trimmedCustomerName = customerName.trim();
    if (!trimmedCustomerName) {
      setErrorMessage('تنبيه: لم تقم بإدخال اسم الزبون!');
      return;
    }

    const itemsToSave = [];
    const entries = Object.entries(selectedQuantities);
    let total = 0;
    const uniqueProducts = new Set<string>();

    const currentInvoiceId = prefilledEntryData?.lastInvoiceToday?.invoiceId || (Date.now().toString() + "_" + Math.random().toString(36).substr(2, 5));

    for (const [prodId, qtyStr] of entries) {
      let q = parseInt(qtyStr, 10);
      if (isNaN(q) || q <= 0) continue;
      const prod = productsList.find(p => p.id === prodId);
      if (!prod) continue;
      
      const unit = entryModes[prodId] || 'piece';
      const enteredQty = q;
      if (unit === 'carton') {
        q = q * (Number(prod.cartonQuantity) || 1);
      }
      
      const price = priceMode === 'retail' ? (prod.retailPrice || 0) : (prod.wholesalePrice || 0);
      const matchedDisc = findMatchingDiscountPromotion(discountPromotions, prod.productCode, prod.productName, q, priceMode);
      const discPct = matchedDisc?.discountPercent || 0;
      const effectivePrice = calculateDiscountedPiecePrice(price, discPct);
      total += (effectivePrice * q);
      uniqueProducts.add(prod.productName);

      const wGrams = Math.round(Number(prod.pieceWeightKg) * 1000) || 0;
      const pieceWeightKg = wGrams / 1000;
      const totalW = (q * wGrams) / 1000;
      
      itemsToSave.push({
        productName: prod.productName,
        categoryName: prod.categoryName,
        quantity: q,
        entryUnit: unit,
        enteredQuantity: enteredQty,
        pieceWeightKg: pieceWeightKg,
        totalWeightKg: totalW,
        delegateName: (currentUser?.isAdmin ? (selectedDelegate && selectedDelegate !== 'الكل' ? selectedDelegate : 'الأدمن') : currentUser?.name) || 'عام',
        dateString: getBaghdadDateAndSeconds().todayStr,
        customerName: trimmedCustomerName,
        customerCode: String(customerCode || '').trim(),
        customerAddress: String(customerAddress || '').trim(),
        priceMode: priceMode,
        invoiceId: currentInvoiceId,
        discountPercent: discPct > 0 ? discPct : 0,
        originalUnitPrice: discPct > 0 ? price : 0,
        discountedUnitPrice: discPct > 0 ? effectivePrice : 0,
        discountPromotionId: discPct > 0 && matchedDisc ? matchedDisc.id : '',
      });
    }

    if (itemsToSave.length === 0) {
      setErrorMessage('تنبيه: لم تقم باختيار أي منتجات لإضافتها للفاتورة!');
      return;
    }

    if (!isEditingInvoice && isBlockedByCustomerDebt) {
      setShowConfirmDialog(false);
      setErrorMessage(
        `ممنوع إنشاء فاتورة: كود هذا الزبون مذكور في جدول الديون بمبلغ (${Math.round(customerDebtBlockStatus.totalDebtAmount).toLocaleString('en-US')} د.ع — ${customerDebtBlockStatus.hasDueDebt ? 'مستحق' : 'غير مستحق'})، ويُمنع إنشاء الفاتورة بغض النظر عن حالة الاستحقاق.`
      );
      return;
    }

    // شرط الـ 25 ألف و 2 أصناف يطبق فقط على الفواتير الجديدة ويستثنى في حالة التعديل أو عند دخول الأدمن
    if (!isEditingInvoice && !isAdminUser) {
      if (total < 25000 || uniqueProducts.size < 2) {
        setMinInvoiceAlertData({ total, count: uniqueProducts.size });
        return;
      }
    }

    // 2 & 3. Validate earned gifts and append them as separate rows without price/code
    const baghdadToday = getBaghdadDateAndSeconds().todayStr;
    const today = baghdadToday;
    const invoiceType = priceMode === 'wholesale' ? 'جملة' : 'مفرد';
    const norm = (s: string) => (s || '').trim().toLowerCase();

    const earnedGiftsList: {
      productName: string;
      orderedText: string;
      giftPieces: number;
      conditionText: string;
    }[] = [];

    entries.forEach(([prodId, qtyStr]) => {
      const q = parseInt(qtyStr, 10);
      if (isNaN(q) || q <= 0) return;
      const prod = productsList.find(p => p.id === prodId);
      if (!prod) return;

      const unit = entryModes[prodId] || 'piece';
      const cartonSize = Number(prod.cartonQuantity) || 1;
      const totalPiecesOrdered = unit === 'carton' ? (q * cartonSize) : q;
      const orderedText = unit === 'carton' 
        ? `${q} كارتون (${totalPiecesOrdered} قطعة)` 
        : `${q} قطعة`;

      // Active gift promotion with customerType condition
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
        const requiredUnit = matchingPromotion.conditionUnit || 'piece';
        const requiredQty = matchingPromotion.conditionQuantity;
        let qualifiedMultiplier = 0;

        if (requiredUnit === 'carton') {
          const cartonsOrdered = unit === 'carton' ? q : Math.floor(q / cartonSize);
          if (requiredQty > 0) {
            qualifiedMultiplier = Math.floor(cartonsOrdered / requiredQty);
          }
        } else {
          if (requiredQty > 0) {
            qualifiedMultiplier = Math.floor(totalPiecesOrdered / requiredQty);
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

          earnedGiftsList.push({
            productName: giftProd.productName,
            orderedText,
            giftPieces: totalGiftPieces,
            conditionText: matchingPromotion.requirementCondition
          });

          // Append earned gift pieces as separate row in customer's invoice
          const wGrams = Math.round(Number(giftProd.pieceWeightKg) * 1000) || 0;
          const pieceWeightKg = wGrams / 1000;
          const totalGiftWeight = (totalGiftPieces * wGrams) / 1000;

          itemsToSave.push({
            productName: giftProd.productName,
            categoryName: giftProd.categoryName || prod.categoryName,
            quantity: totalGiftPieces,
            entryUnit: 'piece' as const,
            enteredQuantity: totalGiftPieces,
            pieceWeightKg: pieceWeightKg,
            totalWeightKg: totalGiftWeight,
            delegateName: (currentUser?.isAdmin ? (selectedDelegate && selectedDelegate !== 'الكل' ? selectedDelegate : 'الأدمن') : currentUser?.name) || 'عام',
            dateString: getBaghdadDateAndSeconds().todayStr,
            customerName: trimmedCustomerName,
            customerCode: String(customerCode || '').trim(),
            customerAddress: String(customerAddress || '').trim(),
            priceMode: priceMode,
            invoiceId: currentInvoiceId,
            isGift: true,
            giftPromotionId: matchingPromotion.id
          });
        }
      }
    });

    setIsSavingOrder(true);
    try {
      const commitSilentLocationCheckIn = startSilentInvoiceLocationCapture(currentUser);
      const result = await processOrder(itemsToSave);

      if (!result.success) {
        // Keep the entire draft invoice intact and direct the representative to the problematic product(s)
        setShowConfirmDialog(false);
        setShowQuickAdd(true);
        setSaveSummary(null);
        setErrorMessage(
          result.message ||
          'تعذر حفظ الفاتورة لأن أحد الأصناف أصبح أقل من الكمية المطلوبة أو انتهى من الجرد. يرجى مسحه ثم إعادة الحفظ.'
        );

        const firstOversold = result.oversoldItems?.[0];
        let targetProdId = firstOversold?.productId;
        if (!targetProdId && firstOversold?.productName) {
          const targetLower = firstOversold.productName.trim().toLowerCase();
          targetProdId = Object.keys(selectedQuantities).find(id => {
            const p = productsList.find(item => item.id === id);
            const snap = selectedProductSnapshots[id];
            const name = (p?.productName || snap?.productName || '').trim().toLowerCase();
            return name && name === targetLower;
          });
        }
        focusProblematicProduct(targetProdId);
        return;
      }

      commitSilentLocationCheckIn({
        customerCode: String(customerCode || '').trim(),
        customerName: trimmedCustomerName,
        customerAddress: String(customerAddress || '').trim(),
        customerType: priceMode === 'wholesale' ? 'جملة' : 'مفرد',
        invoiceId: String(currentInvoiceId),
      });

      if (earnedGiftsList.length > 0) {
        setGiftAlertNotification({
          isOpen: true,
          earnedGifts: earnedGiftsList
        });
        setUserMessage(`تم حفظ الفاتورة بنجاح مع إضافة ${earnedGiftsList.reduce((s, g) => s + g.giftPieces, 0)} قطعة هدية مجانية 🎁✅`);
      } else {
        setUserMessage(`تم حفظ ${itemsToSave.length} منتجات للزبون ${trimmedCustomerName} وتم إرسالها لصفحة الإدخالات.`);
      }

      playSuccessChimeSound();

      setSelectedQuantities({});
      setSelectedProductSnapshots({});
      setHighlightedIssueId(null);
      setCustomerName('');
      setCustomerCode('');
      setCustomerAddress('');
      setErrorMessage(null);
      setShowQuickAdd(false);
      setShowConfirmDialog(false);
      setSaveSummary(null);
      setPrefilledEntryData(null);
    } finally {
      setIsSavingOrder(false);
    }
  };

  const handleUpdateQuantity = (prodId: string, val: string) => {
    if (val === '') {
      const newQ = { ...selectedQuantities };
      delete newQ[prodId];
      setSelectedQuantities(newQ);
      setSelectedProductSnapshots(prev => {
        if (!prev[prodId]) return prev;
        const next = { ...prev };
        delete next[prodId];
        return next;
      });
      if (highlightedIssueId === prodId) {
        setHighlightedIssueId(null);
      }
    } else {
      const liveProd = productsList.find(p => p.id === prodId);
      if (liveProd) {
        setSelectedProductSnapshots(prev => ({
          ...prev,
          [prodId]: {
            id: liveProd.id,
            productName: liveProd.productName,
            productCode: liveProd.productCode || '',
            categoryName: liveProd.categoryName || '',
            cartonQuantity: Number(liveProd.cartonQuantity || liveProd.unitsPerCarton) || 12,
            pieceWeightKg: Number(liveProd.pieceWeightKg) || 0,
            retailPrice: Number(liveProd.retailPrice) || 0,
            wholesalePrice: Number(liveProd.wholesalePrice) || 0,
            imageUrl: liveProd.imageUrl || ''
          }
        }));
      }
      setSelectedQuantities(prev => ({ ...prev, [prodId]: val }));
    }
  };

  const handleUpdateModalPieces = (prodId: string, piecesCount: number) => {
    if (isNaN(piecesCount) || piecesCount <= 0) {
      handleUpdateQuantity(prodId, '');
      return;
    }
    setEntryModes(prev => ({ ...prev, [prodId]: 'piece' }));
    handleUpdateQuantity(prodId, String(piecesCount));
  };

  const openQuantityEditor = (prod: ProductItem) => {
    const upc = Number(prod.cartonQuantity || prod.unitsPerCarton) || 12;
    const existingVal = parseInt(selectedQuantities[prod.id] || '0', 10) || 0;
    const existingMode = entryModes[prod.id] || 'piece';

    if (existingVal <= 0) {
      setDraftCartons('0');
      setDraftPieces('0');
    } else if (existingMode === 'carton') {
      setDraftCartons(String(existingVal));
      setDraftPieces('0');
    } else {
      const c = Math.floor(existingVal / upc);
      const p = existingVal % upc;
      setDraftCartons(String(c));
      setDraftPieces(String(p));
    }
    setAddingQuantityId(prod.id);
  };

  const saveQuantityEditor = (prod: ProductItem, effectiveCardUnits: number) => {
    const upc = Number(prod.cartonQuantity || prod.unitsPerCarton) || 12;
    const cNum = Math.max(0, parseInt(draftCartons || '0', 10) || 0);
    const pNum = Math.max(0, parseInt(draftPieces || '0', 10) || 0);
    const totalPieces = (cNum * upc) + pNum;

    if (totalPieces <= 0) {
      if (selectedQuantities[prod.id]) {
        handleUpdateQuantity(prod.id, '');
      }
      setAddingQuantityId(null);
      return;
    }

    if (totalPieces > effectiveCardUnits) {
      setUserMessage(
        prod.isAvailable === false
          ? `الصنف (${prod.productName}) غير متوفر حالياً بالمخزن.`
          : `الكمية المطلوبة تتجاوز المخزون المتوفر للمنتج (${prod.productName}). المتاح: ${effectiveCardUnits} قطعة.`
      );
      return;
    }

    if (cNum > 0 && pNum === 0) {
      setEntryModes(prev => ({ ...prev, [prod.id]: 'carton' }));
      handleUpdateQuantity(prod.id, String(cNum));
      triggerGiftToastIfEligible(prod.id, String(cNum), 'carton');
    } else {
      setEntryModes(prev => ({ ...prev, [prod.id]: 'piece' }));
      handleUpdateQuantity(prod.id, String(totalPieces));
      triggerGiftToastIfEligible(prod.id, String(totalPieces), 'piece');
    }
    playProductSavedSound();
    setAddingQuantityId(null);
  };

  // Check and trigger gift toast notification when a product is added or quantity is updated
  const triggerGiftToastIfEligible = (prodId: string, qtyStr: string, unit: 'piece' | 'carton') => {
    const q = parseInt(qtyStr, 10);
    if (isNaN(q) || q <= 0) return;
    const prod = productsList.find(p => p.id === prodId);
    if (!prod) return;

    const today = new Date().toISOString().split('T')[0];
    const baghdadToday = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Baghdad' });
    const norm = (s: string) => (s || '').trim().toLowerCase();
    const invoiceType = priceMode === 'wholesale' ? 'جملة' : 'مفرد';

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
      const totalPiecesOrdered = unit === 'carton' ? (q * cartonSize) : q;
      const requiredUnit = matchingPromotion.conditionUnit || 'piece';
      const requiredQty = matchingPromotion.conditionQuantity;
      let qualifiedMultiplier = 0;

      if (requiredUnit === 'carton') {
        const cartonsOrdered = unit === 'carton' ? q : Math.floor(q / cartonSize);
        if (requiredQty > 0) {
          qualifiedMultiplier = Math.floor(cartonsOrdered / requiredQty);
        }
      } else {
        if (requiredQty > 0) {
          qualifiedMultiplier = Math.floor(totalPiecesOrdered / requiredQty);
        }
      }

      if (qualifiedMultiplier > 0) {
        const totalGiftPieces = qualifiedMultiplier * (matchingPromotion.giftQuantityPieces || 1);
        const orderedDesc = unit === 'carton' ? `${q} كارتون (${totalPiecesOrdered} قطعة)` : `${q} قطعة`;
        addToast({
          type: 'gift_earned',
          title: `مبروك! هدية ترويجية (${prod.productName}) 🎁`,
          message: `لقد طلبت ${orderedDesc} وتأهلت لـ ${totalGiftPieces} قطع هدية مجانية!`,
          percentage: 100,
          delegateName: currentUser?.name || ''
        });
      }
    }
  };

  return (
    <div className={`max-w-7xl mx-auto px-2 sm:px-4 py-1.5 sm:py-4 space-y-1.5 sm:space-y-4 animate-in fade-in duration-300 ${showQuickAdd ? 'pb-28 sm:pb-24' : ''}`}>

      {/* Top Header Bar: Gifts Box | Products & Inventory Actions Box | Retail/Wholesale Box | In-Stock/Out-of-Stock Box */}
      <div
        className={
          isSauceUser
            ? 'space-y-2.5'
            : isAdmin && !isRafat
            ? 'grid grid-cols-2 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.55fr)_auto_auto] gap-2 sm:gap-2.5 lg:items-stretch'
            : isAdmin && isRafat
            ? 'grid grid-cols-1 md:grid-cols-2 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)_auto] gap-2 sm:gap-2.5 lg:items-stretch'
            : 'grid grid-cols-2 gap-1.5 sm:gap-3 items-stretch'
        }
      >
        {/* 1. Gifts Management Box (First / Rightmost in RTL) - Hidden for mohammedsauce */}
        {!isSauceUser && (
          <GiftsManagementTable
            giftPromotions={giftPromotions}
            discountPromotions={discountPromotions}
            productsList={productsList}
            isAdmin={Boolean(isAdmin)}
            isDarkMode={isDarkMode}
            onAddGift={addGiftPromotion}
            onUpdateGift={updateGiftPromotion}
            onDeleteGift={deleteGiftPromotion}
            onAddDiscount={addDiscountPromotion}
            onUpdateDiscount={updateDiscountPromotion}
            onDeleteDiscount={deleteDiscountPromotion}
            onBulkUpdateDiscountDates={bulkUpdateDiscountDates}
            splitHeaderMode={true}
          />
        )}

        {/* 2. Products List & Store Action Buttons Box (Admin/Rafat) OR Compact Store Notifications Box (Delegates) */}
        {(isAdmin || isRafat) ? (
          <div
            className={`${!isSauceUser ? 'col-span-2 lg:col-span-1' : ''} h-full px-3 py-2.5 rounded-2xl border shadow-sm flex flex-col justify-between gap-2 ${
              isDarkMode ? 'bg-slate-900 border-slate-800 text-white' : 'bg-white border-emerald-200 text-slate-900'
            }`}
          >
            <div className="flex items-center gap-2 min-w-0">
              <div className="w-8 h-8 rounded-lg bg-emerald-600/15 flex items-center justify-center border border-emerald-500/30 shrink-0">
                <Package className="w-4 h-4 text-emerald-500 dark:text-emerald-400" />
              </div>
              <div className="min-w-0">
                <h2 className="text-xs sm:text-[13px] font-black tracking-tight leading-tight truncate">
                  قائمة المنتجات والأصناف
                </h2>
                <p className="text-[10px] text-slate-500 dark:text-slate-400 leading-tight truncate mt-0.5">
                  {isAdmin ? 'إدارة الأصناف، رفع الجرد، والتسعير' : 'إدارة المخزون ورفع الجرد'}
                </p>
              </div>
            </div>

            {/* Store Action Buttons */}
            <div className="flex items-center gap-1.5 flex-wrap">
              {renderStoreNotificationsButton('text-[10px] whitespace-nowrap shrink-0')}

              {!isRafat && (
                <button
                  type="button"
                  onClick={exportProductCardsPdf}
                  disabled={isExportingCatalogPdf}
                  title="تصدير كتلوك جميع المنتجات بصيغة PDF (بدون أسعار أو كميات المخزن)"
                  className="cursor-pointer disabled:cursor-wait disabled:opacity-75 px-2.5 py-1.5 bg-rose-600 hover:bg-rose-500 text-white rounded-lg text-[10px] font-black flex items-center gap-1 shadow-xs transition-all active:scale-95 whitespace-nowrap shrink-0"
                >
                  {isExportingCatalogPdf ? (
                    <>
                      <Loader2 className="w-3 h-3 animate-spin" />
                      <span>{catalogPdfProgressLabel || 'جاري التصدير...'}</span>
                    </>
                  ) : (
                    <>
                      <Package className="w-3 h-3" />
                      <span>PDF</span>
                    </>
                  )}
                </button>
              )}

              <button
                onClick={() => document.getElementById('excel-upload')?.click()}
                className="cursor-pointer px-2.5 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg text-[10px] font-black flex items-center gap-1 shadow-xs transition-all active:scale-95 whitespace-nowrap shrink-0"
              >
                <Upload className="w-3 h-3" />
                <span>رفع جرد</span>
              </button>
              <input id="excel-upload" type="file" className="hidden" accept=".csv, .xlsx, .xls" onChange={handleFileUpload} />

              {(isAdmin || isRafat) && !isSauceUser && (
                <>
                  <button
                    onClick={() => document.getElementById('excel-pieces-upload')?.click()}
                    title="رفع جرد المخزن بالقطع (عمود A كود المنتج وعمود I عدد القطع)"
                    className="cursor-pointer px-2.5 py-1.5 bg-sky-600 hover:bg-sky-500 text-white rounded-lg text-[10px] font-black flex items-center gap-1 shadow-xs transition-all active:scale-95 whitespace-nowrap shrink-0"
                  >
                    <Upload className="w-3 h-3" />
                    <span>رفع جرد (بالقطع)</span>
                  </button>
                  <input id="excel-pieces-upload" type="file" className="hidden" accept=".csv, .xlsx, .xls" onChange={handlePiecesFileUpload} />
                </>
              )}

              {!isRafat && (
                <button
                  onClick={() => setShowImageUploadModal(true)}
                  className="cursor-pointer px-2.5 py-1.5 bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg text-[10px] font-black flex items-center gap-1 shadow-xs transition-all active:scale-95 whitespace-nowrap shrink-0"
                >
                  <ImagePlus className="w-3 h-3" />
                  <span>تغيير صورة</span>
                </button>
              )}
            </div>
          </div>
        ) : (
          <>
            {/* Mobile Compact Store Notifications Box (Side-by-side with Gifts Box for Delegates) */}
            {!isSauceUser && (
              <button
                type="button"
                onClick={handleOpenStoreNotifications}
                title="إشعارات وسجل عمليات الجرد بالمخزن"
                className={`sm:hidden col-span-1 relative w-full h-full px-2 py-1.5 rounded-xl border shadow-sm flex items-center justify-between gap-1.5 cursor-pointer transition-all active:scale-[0.98] ${
                  hasUnreadInventory
                    ? 'bg-gradient-to-r from-emerald-600 via-teal-600 to-emerald-600 text-white border-amber-300 shadow-emerald-500/30'
                    : isDarkMode
                    ? 'bg-slate-900 border-slate-800 text-emerald-300 hover:bg-slate-800/80'
                    : 'bg-white border-emerald-200 text-emerald-900 hover:bg-emerald-50/70'
                }`}
              >
                <div className="flex items-center gap-1.5 min-w-0">
                  <div className={`w-6 h-6 rounded-md flex items-center justify-center border shrink-0 ${
                    hasUnreadInventory
                      ? 'bg-white/15 border-white/30 text-white'
                      : 'bg-emerald-600/15 border-emerald-500/30 text-emerald-600 dark:text-emerald-400'
                  }`}>
                    <Boxes className="w-3.5 h-3.5" />
                  </div>
                  <span className="text-[10.5px] font-black tracking-tight truncate">
                    إشعارات المخزن
                  </span>
                </div>

                {hasUnreadInventory ? (
                  <span className="px-1.5 py-0.5 rounded-full text-[8.5px] font-black bg-amber-400 text-slate-950 whitespace-nowrap shrink-0 animate-pulse">
                    {unreadLogsCount > 1 ? `${unreadLogsCount} جديد` : 'جديد'}
                  </span>
                ) : inventoryLogs.length > 0 ? (
                  <span className={`px-1.5 py-0.5 rounded-full text-[9px] font-black font-mono tabular-nums shrink-0 ${
                    isDarkMode ? 'bg-emerald-900/80 text-emerald-300' : 'bg-emerald-100 text-emerald-800'
                  }`}>
                    {inventoryLogs.length}
                  </span>
                ) : null}
              </button>
            )}

            {/* Desktop/Tablet View (or Sauce User) */}
            <div
              className={`${!isSauceUser ? 'hidden sm:flex col-span-1' : 'flex'} h-full px-3 sm:px-3.5 py-2.5 rounded-2xl border shadow-sm items-center justify-between gap-2.5 ${
                isDarkMode ? 'bg-slate-900 border-slate-800 text-white' : 'bg-white border-emerald-200 text-slate-900'
              }`}
            >
              <div className="flex items-center gap-2 min-w-0">
                <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-lg bg-emerald-600/15 flex items-center justify-center border border-emerald-500/30 shrink-0">
                  <Package className="w-4 h-4 sm:w-5 sm:h-5 text-emerald-500 dark:text-emerald-400" />
                </div>
                <div className="min-w-0">
                  <h2 className="text-xs sm:text-sm font-black tracking-tight leading-tight truncate">
                    {isSauceUser ? 'منتجات الصلصات وتحديثات المخزن' : 'قائمة المنتجات وتحديثات المخزن'}
                  </h2>
                  <p className="text-[10px] sm:text-[11px] text-slate-500 dark:text-slate-400 leading-tight truncate">
                    متابعة الكميات المتوفرة والوارد الجديد
                  </p>
                </div>
              </div>

              <div className="shrink-0">
                {renderStoreNotificationsButton('text-[10px] sm:text-xs whitespace-nowrap shrink-0')}
              </div>
            </div>
          </>
        )}

        {/* 3. Retail / Wholesale Box (Admin Only, excluding Rafat & Sauce) */}
        {isAdmin && !isRafat && !isSauceUser && (
          <div
            title={
              showQuickAdd
                ? 'أثناء إدخال الفاتورة يتم تطبيق سعر الفاتورة أو نوع الزبون تلقائياً'
                : 'تبديل عرض الأسعار للأدمن (مفرد / جملة)'
            }
            className={`col-span-1 h-full px-2.5 py-2.5 rounded-2xl border shadow-sm flex flex-col justify-between gap-2 ${
              showQuickAdd ? 'opacity-70' : ''
            } ${
              isDarkMode ? 'bg-slate-900 border-slate-800 text-white' : 'bg-white border-slate-200 text-slate-900'
            }`}
          >
            <div className="flex items-center gap-1.5 min-w-0">
              <div className="w-6 h-6 rounded-md bg-blue-500/15 text-blue-600 dark:text-blue-400 flex items-center justify-center border border-blue-500/25 shrink-0">
                <Banknote className="w-3.5 h-3.5" />
              </div>
              <span className="text-[11px] sm:text-xs font-black tracking-tight whitespace-nowrap truncate">
                عرض الأسعار
              </span>
            </div>

            <div
              className={`grid grid-cols-2 items-center p-0.5 rounded-lg border ${
                isDarkMode ? 'bg-slate-800/80 border-slate-700' : 'bg-slate-100 border-slate-200'
              }`}
            >
              <button
                type="button"
                disabled={showQuickAdd}
                onClick={() => setAdminBrowsePriceMode('retail')}
                className={`px-2.5 py-1.5 rounded-md font-black text-[10.5px] sm:text-xs transition-all cursor-pointer disabled:cursor-not-allowed whitespace-nowrap shrink-0 ${
                  (showQuickAdd ? priceMode === 'retail' : adminBrowsePriceMode === 'retail')
                    ? 'bg-blue-600 text-white shadow-xs'
                    : isDarkMode
                    ? 'text-slate-300 hover:text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                مفرد
              </button>
              <button
                type="button"
                disabled={showQuickAdd}
                onClick={() => setAdminBrowsePriceMode('wholesale')}
                className={`px-2.5 py-1.5 rounded-md font-black text-[10.5px] sm:text-xs transition-all cursor-pointer disabled:cursor-not-allowed whitespace-nowrap shrink-0 ${
                  (showQuickAdd ? priceMode === 'wholesale' : adminBrowsePriceMode === 'wholesale')
                    ? 'bg-amber-500 text-slate-950 shadow-xs'
                    : isDarkMode
                    ? 'text-slate-300 hover:text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                جملة
              </button>
            </div>
          </div>
        )}

        {/* 4. In-Stock / Out-of-Stock Box (Admin Only, excluding Sauce) */}
        {isAdmin && !isSauceUser && (
          <div
            className={`col-span-1 h-full px-2.5 py-2.5 rounded-2xl border shadow-sm flex flex-col justify-between gap-2 ${
              isDarkMode ? 'bg-slate-900 border-slate-800 text-white' : 'bg-white border-slate-200 text-slate-900'
            }`}
          >
            <div className="flex items-center gap-1.5 min-w-0">
              <div className="w-6 h-6 rounded-md bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 flex items-center justify-center border border-emerald-500/25 shrink-0">
                <Boxes className="w-3.5 h-3.5" />
              </div>
              <span className="text-[11px] sm:text-xs font-black tracking-tight whitespace-nowrap truncate">
                حالة المخزون
              </span>
            </div>

            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setAdminStockTab('inStock');
                  setSelectedCategoryFilter('الكل');
                }}
                title="عرض المنتجات المتوفرة (2 كارتون فأكثر)"
                className={`px-2 sm:px-2.5 py-1.5 rounded-lg font-black text-[10.5px] sm:text-xs flex items-center justify-center gap-1 transition-all cursor-pointer border whitespace-nowrap shrink-0 ${
                  adminStockTab === 'inStock'
                    ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
                    : isDarkMode
                    ? 'bg-slate-800/70 text-slate-300 border-slate-700 hover:bg-slate-800'
                    : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                }`}
              >
                <span>متوفر</span>
                <span className="text-[9.5px] font-black tabular-nums opacity-90">
                  ({adminInStockCount})
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setAdminStockTab('outOfStock');
                  setSelectedCategoryFilter('الكل');
                }}
                title="عرض المنتجات النافذة من المخزون (أقل من 2 كارتون)"
                className={`px-2 sm:px-2.5 py-1.5 rounded-lg font-black text-[10.5px] sm:text-xs flex items-center justify-center gap-1 transition-all cursor-pointer border whitespace-nowrap shrink-0 ${
                  adminStockTab === 'outOfStock'
                    ? 'bg-rose-600 text-white border-rose-600 shadow-xs'
                    : isDarkMode
                    ? 'bg-slate-800/70 text-slate-300 border-slate-700 hover:bg-slate-800'
                    : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                }`}
              >
                <span>نفذ</span>
                <span className="text-[9.5px] font-black tabular-nums opacity-90">
                  ({adminOutOfStockCount})
                </span>
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Representative Gift Qualification Alert Notification Modal */}
      {giftAlertNotification && giftAlertNotification.isOpen && (
        <div 
          className="fixed inset-0 bg-black/70 backdrop-blur-md flex items-center justify-center z-[140] p-4 animate-in fade-in zoom-in-95 duration-200"
          onClick={() => setGiftAlertNotification(null)}
        >
          <div 
            onClick={e => e.stopPropagation()}
            className={`w-full max-w-md rounded-2xl p-6 shadow-2xl border text-center space-y-4 ${
              isDarkMode ? 'bg-slate-900 border-amber-600/50 text-white' : 'bg-white border-amber-400 text-slate-900'
            }`}
          >
            {/* Animated Icon */}
            <div className="w-16 h-16 mx-auto rounded-2xl bg-gradient-to-tr from-amber-500 to-amber-300 text-white flex items-center justify-center shadow-lg shadow-amber-500/30 animate-pulse">
              <Gift className="w-9 h-9" />
            </div>

            <div className="space-y-1.5">
              <span className="px-3 py-1 rounded-full text-xs font-black bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200 border border-amber-300 dark:border-amber-700 inline-block mb-1">
                تهانينا! تأهلت الفاتورة لهدايا مجانية 🎉
              </span>
              <h3 className="text-lg sm:text-xl font-black text-amber-600 dark:text-amber-400">
                إشعار استحقاق الهدايا الترويجية
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 font-bold">
                تمت إضافة قطع الهدية تلقائياً كسطر مستقل في فاتورة الزبون!
              </p>
            </div>

            {/* List of Earned Gifts */}
            <div className="space-y-2.5 max-h-60 overflow-y-auto text-right">
              {giftAlertNotification.earnedGifts.map((gift, idx) => (
                <div 
                  key={idx}
                  className={`p-3.5 rounded-xl border flex flex-col gap-1.5 ${
                    isDarkMode ? 'bg-amber-950/30 border-amber-800/60' : 'bg-amber-50/80 border-amber-200'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="font-black text-sm text-slate-900 dark:text-white">
                      {gift.productName}
                    </span>
                    <span className="px-2.5 py-0.5 rounded-lg text-xs font-black bg-amber-500 text-white shadow-xs">
                      +{gift.giftPieces} قطع هدية 🎁
                    </span>
                  </div>

                  <p className="text-xs font-bold text-amber-800 dark:text-amber-300">
                    لقد طلبت {gift.orderedText} وتأهلت لـ {gift.giftPieces} قطع هدية مجانية!
                  </p>

                  <div className="text-[10px] text-slate-500 dark:text-slate-400 font-semibold">
                    شرط العرض: {gift.conditionText}
                  </div>
                </div>
              ))}
            </div>

            <div className="pt-2">
              <button
                type="button"
                onClick={() => setGiftAlertNotification(null)}
                className="w-full py-3 px-4 bg-gradient-to-r from-amber-600 to-amber-500 hover:from-amber-500 hover:to-amber-400 text-white rounded-xl font-black text-sm shadow-lg shadow-amber-600/30 transition-all active:scale-95 cursor-pointer"
              >
                رائع، تم تأكيد وإضافة الهدايا ✅
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Search and Discount Bar */}
      
      {/* Minimum Invoice Alert Modal */}
      {minInvoiceAlertData && (
        <div 
          className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-[130] p-4 animate-in fade-in duration-200"
          onClick={() => setMinInvoiceAlertData(null)}
        >
          <div 
            onClick={e => e.stopPropagation()}
            className={`w-full max-w-md rounded-2xl p-6 shadow-2xl border text-center space-y-4 ${
              isDarkMode ? 'bg-slate-900 border-slate-700 text-white' : 'bg-white border-slate-200 text-slate-900'
            }`}
          >
            <div className="w-14 h-14 mx-auto rounded-2xl bg-amber-500/15 text-amber-500 flex items-center justify-center shadow-inner">
              <AlertTriangle className="w-8 h-8" />
            </div>

            <div className="space-y-2">
              <h3 className="text-base sm:text-lg font-black text-amber-600 dark:text-amber-400">
                تنبيه شروط حفظ الفاتورة
              </h3>
              <p className="text-sm sm:text-base font-bold text-slate-800 dark:text-slate-100 leading-relaxed px-2">
                تنبيه: يجب أن لا تقل قيمة الفاتورة عن 25000، ويجب أن تحتوي على 2 أصناف مختلفة على الأقل.
              </p>
            </div>

            <div className="bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-xl p-3.5 space-y-2 text-right text-xs">
              <div className="flex justify-between items-center">
                <span className="text-slate-500 dark:text-slate-400 font-bold">المبلغ الحالي للفاتورة:</span>
                <span className={`font-black ${minInvoiceAlertData.total < 25000 ? 'text-red-500' : 'text-emerald-500'}`}>
                  {minInvoiceAlertData.total.toLocaleString()} د.ع (المطلوب: 25,000 د.ع على الأقل)
                </span>
              </div>
              <div className="flex justify-between items-center">
                <span className="text-slate-500 dark:text-slate-400 font-bold">عدد الأصناف المختارة:</span>
                <span className={`font-black ${minInvoiceAlertData.count < 2 ? 'text-red-500' : 'text-emerald-500'}`}>
                  {minInvoiceAlertData.count} أصناف (المطلوب: 2 أصناف على الأقل)
                </span>
              </div>
            </div>

            <div className="pt-2">
              <button
                type="button"
                onClick={() => setMinInvoiceAlertData(null)}
                className="w-full py-2.5 px-4 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl font-black text-sm shadow-lg transition-all active:scale-95"
              >
                حسناً، فهمت ذلك
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Conditions Explanation Modal */}
      {showConditionsModal && (
        <div 
          className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-[110] p-2.5 sm:p-4 animate-in fade-in duration-200"
          onClick={() => setShowConditionsModal(false)}
        >
          <div 
            onClick={e => e.stopPropagation()}
            className={`w-full max-w-md max-h-[88vh] overflow-y-auto rounded-2xl p-3 sm:p-6 shadow-2xl border text-right space-y-2 sm:space-y-4 ${
              isDarkMode ? 'bg-slate-900 border-slate-700 text-white' : 'bg-white border-slate-200 text-slate-900'
            }`}
          >
            {/* Modal Header */}
            <div className="flex items-center justify-between pb-2 sm:pb-3 border-b border-slate-200 dark:border-slate-800">
              <div className="flex items-center gap-2 sm:gap-2.5">
                <div className={`p-1.5 sm:p-2.5 rounded-lg sm:rounded-xl ${isEditingInvoice ? 'bg-amber-500/15 text-amber-500' : 'bg-emerald-500/15 text-emerald-500'}`}>
                  <Info className="w-4 h-4 sm:w-5 sm:h-5" />
                </div>
                <div>
                  <h3 className="text-xs sm:text-base font-black">حالة الفاتورة وشروط الحفظ</h3>
                  <p className="text-[10px] sm:text-[11px] text-slate-500 dark:text-slate-400">توضيح نظام الفواتير الجديدة مقابل التعديل والإضافة</p>
                </div>
              </div>
              <button 
                onClick={() => setShowConditionsModal(false)}
                className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 p-1 rounded-lg transition-colors cursor-pointer"
                title="إغلاق"
              >
                <X className="w-4 h-4 sm:w-5 sm:h-5" />
              </button>
            </div>

            {/* Current Selected Customer Status Card */}
            <div className={`p-2.5 sm:p-3.5 rounded-xl border ${
              isEditingInvoice 
                ? 'bg-amber-500/10 border-amber-300 dark:border-amber-700/60 text-amber-900 dark:text-amber-200' 
                : 'bg-emerald-500/10 border-emerald-300 dark:border-emerald-700/60 text-emerald-900 dark:text-emerald-200'
            }`}>
              <div className="flex items-center gap-1.5 sm:gap-2 font-black text-[11px] sm:text-sm mb-0.5 sm:mb-1.5">
                <span className="text-sm sm:text-base">{isEditingInvoice ? '✏️' : '🆕'}</span>
                <span>الزبون: {customerName.trim() || 'غير محدد حتى الآن'}</span>
              </div>
              <div className="text-[11px] sm:text-xs font-bold mb-1 sm:mb-2">
                الحالة المطبقة: <span className="underline">
                  {currentUser?.isAdmin 
                    ? 'إدخال من قبل الإدارة (معفى بالكامل من الشروط 👑)'
                    : isEditingInvoice 
                      ? 'تعديل / إضافة مستثناة من الشروط' 
                      : 'فاتورة جديدة خاضعة للشروط'}
                </span>
              </div>
              <p className="text-[10.5px] sm:text-xs leading-snug sm:leading-relaxed opacity-90">
                {currentUser?.isAdmin
                  ? `بصفتك مسؤول النظام (الأدمن)، تم رفع شرط الحد الأدنى (25,000 د.ع) وشرط عدد الأصناف (2 أصناف) بالكامل. يمكنك حفظ أي فاتورة بأي كمية أو مبلغ بحرية تامّة.`
                  : isEditingInvoice 
                    ? `هذا الزبون لديه فاتورة مسجلة بالفعل اليوم، لذلك تُعامل هذه العملية كملحق أو تعديل، وهي معفية تماماً من شرط الحد الأدنى (25,000 د.ع) وشرط عدد الأصناف (2 أصناف). يمكنك حفظ أي كمية لأي صنف بحرية.`
                    : `هذا الزبون لا يمتلك أي فاتورة مسجلة لليوم الحالي، لذا تُعتبر هذه فاتورة افتتاحية جديدة وتخضع إلزامياً لشرطي الحد الأدنى.`}
              </p>
            </div>

            {/* Detailed Conditions Comparison */}
            <div className="space-y-1.5 sm:space-y-2.5 text-[11px] sm:text-xs">
              {currentUser?.isAdmin && (
                <div className="p-2 sm:p-3 rounded-xl bg-purple-50 dark:bg-purple-950/40 border border-purple-300 dark:border-purple-700 space-y-0.5 sm:space-y-1.5 text-purple-900 dark:text-purple-200">
                  <div className="flex items-center gap-1.5 font-black text-purple-700 dark:text-purple-300">
                    <span>👑 إعفاء حساب الأدمن (مرفوع الشرط):</span>
                  </div>
                  <p className="text-[10.5px] sm:text-[11px] leading-snug sm:leading-relaxed pr-2">
                    تم رفع وتجاوز شرط الـ 25 ألف و 2 أصناف تلقائياً لحساب الإدارة (الأدمن)، مما يتيح إدخال أي فاتورة بحرية تامة دون قيود.
                  </p>
                </div>
              )}
              <div className="p-2 sm:p-3 rounded-xl bg-slate-100 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/70 space-y-0.5 sm:space-y-1.5">
                <div className="flex items-center gap-1.5 font-black text-emerald-600 dark:text-emerald-400">
                  <span className="w-2 h-2 sm:w-2.5 sm:h-2.5 rounded-full bg-emerald-500 inline-block"></span>
                  <span>1. الفاتورة الافتتاحية الجديدة (تخضع للشرطين): لجميع المندوبين</span>
                </div>
                <ul className="list-disc list-inside text-slate-600 dark:text-slate-300 pr-2 space-y-0.5 sm:space-y-1 text-[10.5px] sm:text-[11px] leading-snug sm:leading-relaxed">
                  <li><strong>الحد الأدنى للمبلغ:</strong> لا يقل إجمالي قيمة الفاتورة عن <span className="font-black text-emerald-600 dark:text-emerald-400">25,000 د.ع</span>.</li>
                  <li><strong>الحد الأدنى للأصناف:</strong> يجب أن تحتوي على <span className="font-black text-emerald-600 dark:text-emerald-400">2 أصناف مختلفة</span> على الأقل.</li>
                  <li className="text-[10px] text-slate-500 dark:text-slate-400">الهدف: ضمان الكفاءة والجدوى البيعية لزيارة الزبون الأولى.</li>
                </ul>
              </div>

              <div className="p-2 sm:p-3 rounded-xl bg-slate-100 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/70 space-y-0.5 sm:space-y-1.5">
                <div className="flex items-center gap-1.5 font-black text-amber-600 dark:text-amber-400">
                  <span className="w-2 h-2 sm:w-2.5 sm:h-2.5 rounded-full bg-amber-500 inline-block"></span>
                  <span>2. التعديل والإضافة الملحقة (مستثناة بالكامل):</span>
                </div>
                <ul className="list-disc list-inside text-slate-600 dark:text-slate-300 pr-2 space-y-0.5 sm:space-y-1 text-[10.5px] sm:text-[11px] leading-snug sm:leading-relaxed">
                  <li>تُطبّق تلقائياً عند طلب الزبون منتجاً إضافياً لاحقاً أو تعديل كمية مادة.</li>
                  <li><strong>مستثناة تماماً:</strong> يُسمح بحفظ حتى صنف واحد وبأي مبلغ دون قيود.</li>
                </ul>
              </div>
            </div>

            <div className="pt-0.5 sm:pt-2">
              <button 
                type="button"
                onClick={() => setShowConditionsModal(false)}
                className="w-full py-2 sm:py-2.5 bg-emerald-600 hover:bg-emerald-500 text-white font-black text-xs sm:text-sm rounded-xl shadow-lg transition-all active:scale-95 cursor-pointer"
              >
                حسناً، فهمت ذلك
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirm Dialog */}
      {showConfirmDialog && saveSummary && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-[100] p-4" onClick={() => { if (!isSavingOrder) setShowConfirmDialog(false); }}>
          <div className={`w-full max-w-sm rounded-2xl p-6 shadow-2xl ${isDarkMode ? 'bg-slate-800 text-white' : 'bg-white'}`} onClick={(e) => e.stopPropagation()}>
            <h3 className="text-lg font-black mb-3">تأكيد حفظ المنتجات</h3>
            
            {/* Status indicator inside confirm modal */}
            <div className={`p-3 rounded-xl border text-xs font-bold mb-4 flex items-center justify-between gap-2 ${
              currentUser?.isAdmin
                ? 'bg-purple-50 dark:bg-purple-950/30 border-purple-300 dark:border-purple-700 text-purple-900 dark:text-purple-200'
                : isEditingInvoice 
                  ? 'bg-amber-50 dark:bg-amber-950/30 border-amber-300 dark:border-amber-700 text-amber-900 dark:text-amber-200' 
                  : 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-300 dark:border-emerald-700 text-emerald-900 dark:text-emerald-200'
            }`}>
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="shrink-0 text-sm">{currentUser?.isAdmin ? '👑' : isEditingInvoice ? '✏️' : '🆕'}</span>
                <span className="truncate">
                  {currentUser?.isAdmin
                    ? 'إدخال أدمن (مستثنى بالكامل من شرط الـ 25 ألف و 2 أصناف 👑)'
                    : isEditingInvoice 
                      ? 'تعديل / ملحق لفاتورة (مستثناة من الشروط)' 
                      : 'فاتورة جديدة (مستوفية لشروط الـ 25 ألف و 2 أصناف ✅)'}
                </span>
              </div>
              <button 
                type="button"
                onClick={() => setShowConditionsModal(true)} 
                className="shrink-0 text-[11px] underline font-black text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
              >
                توضيح
              </button>
            </div>

            <div className="space-y-3 mb-6">
              <div className="flex justify-between items-center text-sm font-bold">
                <span>عدد الأصناف:</span>
                <span>{saveSummary.itemCount}</span>
              </div>
              <div className="flex justify-between items-center text-lg font-black text-emerald-500">
                <span>الإجمالي:</span>
                <span>{saveSummary.total.toLocaleString()} د.ع</span>
              </div>
            </div>
            <div className="flex gap-3">
              <button
                type="button"
                disabled={isSavingOrder}
                onClick={() => setShowConfirmDialog(false)}
                className={`flex-1 py-2.5 rounded-xl font-bold disabled:opacity-50 ${isDarkMode ? 'bg-slate-700 hover:bg-slate-600' : 'bg-slate-200 hover:bg-slate-300'}`}
              >
                إلغاء
              </button>
              <button
                type="button"
                disabled={isSavingOrder}
                onClick={handleSaveQuickAdd}
                className="flex-1 py-2.5 rounded-xl font-black bg-emerald-600 hover:bg-emerald-500 text-white disabled:opacity-60 flex items-center justify-center gap-1.5"
              >
                {isSavingOrder ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>جاري التحقق والحفظ...</span>
                  </>
                ) : (
                  <span>حفظ</span>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Quick Add Customer Info Box */}
      {showQuickAdd && !isSauceUser && (
        <div
          dir="rtl"
          className={`rounded-xl border p-1.5 sm:p-2.5 shadow-sm space-y-1 sm:space-y-1.5 transition-all ${
            isDarkMode
              ? 'bg-slate-900/95 border-slate-700/80 text-white'
              : 'bg-white border-slate-200/90 text-slate-900'
          }`}
        >
          {/* Header Row: Ultra-compact single line */}
          <div className={`flex items-center justify-between gap-1.5 pb-1 border-b ${
            isDarkMode ? 'border-slate-800' : 'border-slate-100'
          }`}>
            <div className="flex items-center gap-1.5 min-w-0">
              <div className="w-4 h-4 sm:w-5 sm:h-5 rounded bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
                <Receipt className="w-2.5 h-2.5 sm:w-3 sm:h-3" />
              </div>
              <h3 className="text-[10.5px] sm:text-xs font-black text-slate-800 dark:text-slate-100 truncate">
                إضافة سريعة للمنتجات
              </h3>
              <span className="text-slate-300 dark:text-slate-600 text-[10px] font-bold shrink-0" aria-hidden="true">·</span>
              <span className={`text-[10px] font-black whitespace-nowrap shrink-0 ${
                priceMode === 'wholesale'
                  ? 'text-amber-700 dark:text-amber-300'
                  : 'text-blue-700 dark:text-blue-300'
              }`}>
                {priceMode === 'wholesale' ? 'جملة' : 'مفرد'}
              </span>
            </div>

            {/* Clickable Invoice Conditions Trigger */}
            <button
              type="button"
              onClick={() => setShowConditionsModal(true)}
              className={`cursor-pointer px-1.5 sm:px-2 py-0.5 rounded-md text-[9.5px] sm:text-[10px] font-black flex items-center gap-1 transition-all whitespace-nowrap shrink-0 ${
                currentUser?.isAdmin
                  ? 'bg-purple-50 text-purple-900 border border-purple-200 hover:bg-purple-100 dark:bg-purple-900/40 dark:text-purple-300 dark:border-purple-700'
                  : isEditingInvoice
                    ? 'bg-amber-50 text-amber-900 border border-amber-200 hover:bg-amber-100 dark:bg-amber-900/40 dark:text-amber-300 dark:border-amber-700'
                    : 'bg-emerald-50 text-emerald-900 border border-emerald-200 hover:bg-emerald-100 dark:bg-emerald-900/40 dark:text-emerald-300 dark:border-emerald-700'
              }`}
              title="انقر لفتح توضيح شروط الفاتورة"
            >
              <span className="sm:hidden">
                {currentUser?.isAdmin
                  ? 'إدخال أدمن'
                  : isEditingInvoice
                    ? 'تعديل فاتورة'
                    : 'شروط الفاتورة'}
              </span>
              <span className="hidden sm:inline">
                {currentUser?.isAdmin
                  ? '👑 إدخال أدمن (مستثنى من الشروط)'
                  : isEditingInvoice
                    ? '✏️ تعديل / إضافة (مستثناة من الشروط)'
                    : '🆕 فاتورة جديدة (شرط الـ 25 ألف و 2 أصناف)'}
              </span>
              <HelpCircle className="w-2.5 h-2.5 sm:w-3 sm:h-3 opacity-80 shrink-0" />
            </button>
          </div>

          {errorMessage && (
            <div className="px-2 py-1.5 bg-red-100 dark:bg-red-900/30 border border-red-200 dark:border-red-800 text-red-600 dark:text-red-400 text-[11px] font-bold rounded-lg flex items-center justify-between">
              <span>{errorMessage}</span>
              <button onClick={() => setErrorMessage(null)} className="text-red-500 hover:text-red-700 font-bold px-1 cursor-pointer">&times;</button>
            </div>
          )}

          {!isEditingInvoice && isBlockedByCustomerDebt && (
            <div className="p-2 rounded-lg border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 text-rose-800 dark:text-rose-200 text-[11px] font-bold flex items-start gap-1.5">
              <Lock className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
              <div className="space-y-0.5">
                <div className="font-black">ممنوع إنشاء فاتورة لهذا الزبون:</div>
                <div className="text-[10px]">
                  كود هذا الزبون مذكور في جدول الديون بمبلغ ({Math.round(customerDebtBlockStatus.totalDebtAmount).toLocaleString('en-US')} د.ع)
                  {' • '}الحالة: {customerDebtBlockStatus.hasDueDebt ? 'مستحق' : 'غير مستحق'}
                  {customerDebtBlockStatus.earliestDueDate ? ` • تاريخ السداد: ${customerDebtBlockStatus.earliestDueDate}` : ''}
                  ، ويُمنع إنشاء فاتورة جديدة له بغض النظر عن الاستحقاق.
                </div>
              </div>
            </div>
          )}

          {cartStockIssues.length > 0 && (
            <div className="p-2 rounded-lg border-2 border-rose-500 bg-rose-50 dark:bg-rose-950/60 text-rose-900 dark:text-rose-100 space-y-1.5 shadow-sm">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-start gap-1.5">
                  <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
                  <div>
                    <div className="text-xs font-black">
                      لم يتم حفظ الفاتورة (الفاتورة محفوظة مؤقتاً ولم تُفقد) — توجد {cartStockIssues.length} مواد تحتاج تعديل أو مسح:
                    </div>
                    <p className="text-[10px] font-bold text-rose-700 dark:text-rose-300 mt-0.5">
                      يرجى مسح المنتج غير المتوفر أو تعديل كميته ثم الضغط على «حفظ» مرة ثانية.
                    </p>
                  </div>
                </div>
              </div>
              <div className="space-y-1">
                {cartStockIssues.map(issue => {
                  const availCartons = Math.floor(issue.availableUnits / issue.unitsPerCarton);
                  const availPieces = issue.availableUnits % issue.unitsPerCarton;
                  return (
                    <div
                      key={issue.prodId}
                      className="flex flex-wrap items-center justify-between gap-1.5 p-1.5 rounded-lg bg-white/90 dark:bg-slate-900/80 border border-rose-300 dark:border-rose-800"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-black text-slate-900 dark:text-white truncate">
                          {issue.productName}
                        </div>
                        <div className="text-[10px] font-bold text-rose-700 dark:text-rose-300">
                          {issue.reason === 'removed'
                            ? `انتهى واختفى من الجرد الحالي (المطلوب: ${issue.requestedQty} ${issue.unit === 'carton' ? 'كارتون' : 'قطعة'})`
                            : issue.reason === 'unavailable'
                            ? `الصنف غير متوفر حالياً بالمخزن (المطلوب: ${issue.requestedQty} ${issue.unit === 'carton' ? 'كارتون' : 'قطعة'})`
                            : `المطلوب يتجاوز المخزون — المتاح حالياً: ${availCartons} كارتون و ${availPieces} قطعة`}
                        </div>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => focusProblematicProduct(issue.prodId)}
                          className="px-2 py-1 rounded-md bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-[10px] transition-all cursor-pointer"
                        >
                          الانتقال للمنتج
                        </button>
                        <button
                          type="button"
                          onClick={() => handleUpdateQuantity(issue.prodId, '')}
                          className="px-2 py-1 rounded-md bg-rose-600 hover:bg-rose-500 text-white font-black text-[10px] flex items-center gap-1 transition-all cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" />
                          <span>مسح من الفاتورة</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Slim Compact 12-Col Grid: Customer Fields + Action Buttons */}
          <div className="grid grid-cols-12 gap-1 sm:gap-1.5 items-center">
            {/* Customer Name (8 cols mobile | 5 cols tablet | 3 cols desktop) */}
            <label className={`col-span-8 sm:col-span-5 lg:col-span-3 h-8 sm:h-9 px-2 rounded-lg border flex items-center gap-1 min-w-0 cursor-text focus-within:ring-2 focus-within:ring-emerald-500/40 ${
              isDarkMode
                ? 'bg-slate-950/70 border-slate-700/80'
                : 'bg-slate-50/80 border-slate-200'
            }`}>
              <span className="text-[9.5px] font-black text-slate-400 dark:text-slate-500 shrink-0 select-none">
                الزبون:
              </span>
              <input
                type="text"
                value={customerName}
                readOnly={!!prefilledEntryData}
                onChange={(e) => setCustomerName(e.target.value)}
                placeholder="اسم الزبون (إلزامي)"
                className="w-full min-w-0 bg-transparent text-[11px] sm:text-xs font-bold text-slate-900 dark:text-white focus:outline-none placeholder:text-slate-400/80"
              />
            </label>

            {/* Customer Code (4 cols mobile | 3 cols tablet | 2 cols desktop) */}
            <label className={`col-span-4 sm:col-span-3 lg:col-span-2 h-8 sm:h-9 px-2 rounded-lg border flex items-center gap-1 min-w-0 cursor-text focus-within:ring-2 focus-within:ring-emerald-500/40 ${
              isDarkMode
                ? 'bg-slate-950/70 border-slate-700/80'
                : 'bg-slate-50/80 border-slate-200'
            }`}>
              <span className="text-[9.5px] font-black text-slate-400 dark:text-slate-500 shrink-0 select-none">
                كود:
              </span>
              <input
                type="text"
                value={customerCode}
                readOnly={!!prefilledEntryData}
                onChange={(e) => setCustomerCode(e.target.value)}
                placeholder="الكود"
                className="w-full min-w-0 bg-transparent text-[11px] sm:text-xs font-bold text-slate-900 dark:text-white focus:outline-none placeholder:text-slate-400/80 tabular-nums"
              />
            </label>

            {/* Customer Address + Customer Type (12 cols mobile | 4 cols tablet/desktop) */}
            <div className={`col-span-12 sm:col-span-4 lg:col-span-4 h-8 sm:h-9 px-2 rounded-lg border flex items-center gap-1.5 min-w-0 focus-within:ring-2 focus-within:ring-emerald-500/40 ${
              isDarkMode
                ? 'bg-slate-950/70 border-slate-700/80'
                : 'bg-slate-50/80 border-slate-200'
            }`}>
              <label className="flex-1 min-w-0 flex items-center gap-1 cursor-text">
                <span className="text-[9.5px] font-black text-slate-400 dark:text-slate-500 shrink-0 select-none">
                  العنوان:
                </span>
                <input
                  type="text"
                  value={customerAddress}
                  readOnly={!!prefilledEntryData}
                  onChange={(e) => setCustomerAddress(e.target.value)}
                  placeholder="العنوان..."
                  className="w-full min-w-0 bg-transparent text-[11px] sm:text-xs font-bold text-slate-900 dark:text-white focus:outline-none placeholder:text-slate-400/80"
                />
              </label>
              <span className={`text-[9.5px] font-black px-1.5 py-0.5 rounded border shrink-0 whitespace-nowrap leading-none ${
                customerType === 'جملة'
                  ? 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800'
                  : 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800'
              }`}>
                {customerType}
              </span>
            </div>

            {/* Save Products CTA */}
            <button
              type="button"
              onClick={prepareSave}
              className="col-span-6 lg:col-span-2 h-8 sm:h-9 px-2.5 bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white rounded-lg font-black text-[11px] sm:text-xs shadow-xs transition-all active:scale-[0.98] cursor-pointer flex items-center justify-center gap-1 whitespace-nowrap"
            >
              <Check className="w-3.5 h-3.5 shrink-0" />
              <span>حفظ المنتجات</span>
            </button>

            {/* Cancel CTA */}
            <button
              type="button"
              onClick={() => setShowQuickAdd(false)}
              className={`col-span-6 lg:col-span-1 h-8 sm:h-9 px-2.5 rounded-lg font-black text-[11px] sm:text-xs border transition-all active:scale-[0.98] cursor-pointer flex items-center justify-center gap-1 whitespace-nowrap ${
                isDarkMode
                  ? 'bg-slate-800 hover:bg-rose-950/50 border-slate-700 hover:border-rose-700 text-slate-200 hover:text-rose-300'
                  : 'bg-slate-100 hover:bg-rose-50 border-slate-200 hover:border-rose-300 text-slate-700 hover:text-rose-700'
              }`}
            >
              <X className="w-3.5 h-3.5 shrink-0" />
              <span>إلغاء</span>
            </button>
          </div>
        </div>
      )}

      {/* 🏷️ Price Changes Highlight Alert Banner */}
      {priceChangedProducts.length > 0 && (
        <div className={`p-3 sm:p-4 rounded-2xl border shadow-md flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 transition-all ${
          isDarkMode ? 'bg-amber-950/30 border-amber-800/70 text-amber-100' : 'bg-amber-50/90 border-amber-300 text-amber-950'
        }`}>
          <div className="flex items-start sm:items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-amber-500/20 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0 shadow-inner">
              <Tag className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <span className="font-black text-xs sm:text-sm">
                  تنبيه تلقائي: تم رصد {priceChangedProducts.length} صنف تغير سعرها مؤخراً
                </span>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-amber-500/20 border border-amber-500/40 text-amber-800 dark:text-amber-300">
                  مقارنة بآخر سجل موجود
                </span>
              </div>
              <p className="text-[11px] text-slate-600 dark:text-slate-400 font-bold mt-0.5">
                تظهر الأصناف التي طرأ تغيير على أسعارها (مفرد أو جملة) مميزة ببطاقات تنبيهية مع إظهار السعر السابق والجديد وقيمة الفرق.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap w-full sm:w-auto justify-end shrink-0">
            <button
              type="button"
              onClick={() => setShowOnlyPriceChanged(prev => !prev)}
              className={`px-3 py-1.5 rounded-xl text-xs font-black transition-all cursor-pointer flex items-center gap-1.5 shadow-xs ${
                showOnlyPriceChanged
                  ? 'bg-amber-600 text-white hover:bg-amber-700'
                  : isDarkMode
                  ? 'bg-slate-800 hover:bg-slate-700 text-amber-300 border border-amber-600/40'
                  : 'bg-white hover:bg-amber-100 text-amber-900 border border-amber-300'
              }`}
            >
              <Filter className="w-3.5 h-3.5" />
              <span>{showOnlyPriceChanged ? 'إلغاء الفلترة وعرض الكل' : 'فلترة المغيرة فقط'}</span>
            </button>

            <button
              type="button"
              onClick={() => setShowPriceChangesModal(true)}
              className="px-3 py-1.5 rounded-xl text-xs font-black bg-indigo-600 hover:bg-indigo-700 text-white transition-all cursor-pointer flex items-center gap-1.5 shadow-xs"
            >
              <History className="w-3.5 h-3.5" />
              <span>جدول مقارنة الأسعار ({priceChangedProducts.length})</span>
            </button>
          </div>
        </div>
      )}

      {/* Discount and Search Bar */}
      <div className="flex flex-col gap-1.5 sm:gap-2.5">
        
        {/* Search Bar */}
        {showSearch && (
          <div className="flex items-center gap-2 p-3 bg-slate-100 dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800">
             <Search className="w-4 h-4 text-slate-500 dark:text-slate-400" />
             <input 
               type="text"
               value={searchTerm}
               onChange={(e) => setSearchTerm(e.target.value)}
               placeholder="بحث عن منتج (اسم، كود، صنف)..."
               className="w-full bg-transparent text-xs font-bold text-slate-900 dark:text-white focus:outline-none"
               autoFocus
             />
          </div>
        )}
        
        {suggestedProducts.length > 0 && (
          <div className="p-3 bg-amber-50 dark:bg-amber-900/20 rounded-xl border border-amber-200 dark:border-amber-800">
             <h4 className="text-xs font-bold text-amber-800 dark:text-amber-200 mb-2">اقتراحات للزبون:</h4>
             <div className="flex gap-2 overflow-x-auto pb-1">
               {suggestedProducts.map(p => (
                 <button key={p.id} className="px-3 py-1 bg-white dark:bg-amber-950 text-amber-800 dark:text-amber-200 border border-amber-300 dark:border-amber-700 rounded-full text-xs font-bold shrink-0">
                   {p.productName}
                 </button>
               ))}
             </div>
          </div>
        )}

        <div className="flex flex-col gap-1.5 sm:gap-2">
          {/* Admin-only Search, Sort & Category Controls Panel */}
          {isAdmin && !isSauceUser && (
            <div className={`rounded-xl sm:rounded-2xl border p-2 sm:p-3 space-y-2 sm:space-y-2.5 shadow-2xs ${
              isDarkMode ? 'bg-slate-900/90 border-slate-800' : 'bg-white border-slate-200'
            }`}>
              {/* Top Row: Categories Title / Filter + Search + Sort cleanly aligned on Desktop */}
              <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-2">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span className="text-[9.5px] sm:text-[11px] font-black text-slate-500 dark:text-slate-400 shrink-0 ml-0.5">
                    تصنيف المنتجات:
                  </span>
                  {categoriesList.map(cat => (
                    <button
                      key={cat}
                      onClick={() => {
                        setSelectedCategoryFilter(cat);
                        try {
                          localStorage.setItem('pref_categoryFilter', cat);
                        } catch {}
                      }}
                      className={`px-2.5 py-1 rounded-lg text-[9.5px] sm:text-[11px] font-extrabold transition-all cursor-pointer flex items-center gap-1 whitespace-nowrap shrink-0 ${
                        selectedCategoryFilter === cat
                          ? (adminStockTab === 'outOfStock' ? 'bg-rose-600 text-white shadow-xs' : 'bg-emerald-600 text-white shadow-xs')
                          : isDarkMode
                          ? 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                          : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                      }`}
                    >
                      <span>{cat}</span>
                      <span className="text-[8.5px] sm:text-[9.5px] font-black tabular-nums opacity-80">
                        ({categoryCountsMap[cat] ?? 0})
                      </span>
                    </button>
                  ))}

                  {/* زر الفلترة السريعة للأصناف المغيرة أسعارها */}
                  {priceChangedProducts.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setShowOnlyPriceChanged(prev => !prev)}
                      className={`px-2.5 py-1 rounded-lg text-[9.5px] sm:text-[11px] font-black transition-all flex items-center gap-1 cursor-pointer border whitespace-nowrap shrink-0 ${
                        showOnlyPriceChanged
                          ? 'bg-amber-500 text-slate-950 border-amber-600 shadow-sm ring-1 ring-amber-400'
                          : isDarkMode
                          ? 'bg-slate-800 text-amber-400 border-amber-500/40 hover:bg-slate-700'
                          : 'bg-amber-50 text-amber-800 border-amber-300 hover:bg-amber-100'
                      }`}
                      title="تصفية وعرض الأصناف التي تغيرت أسعارها مؤخراً فقط"
                    >
                      <Tag className="w-3 h-3 text-amber-500 shrink-0" />
                      <span>المغيرة أسعارها</span>
                      <span className="px-1.5 py-0.2 rounded-full text-[8.5px] font-black bg-amber-600 text-white tabular-nums">
                        {priceChangedProducts.length}
                      </span>
                    </button>
                  )}
                </div>

                {/* Desktop & Mobile Search, Display (Mobile Only), and Sort Controls */}
                <div className="grid grid-cols-3 gap-1.5 sm:flex sm:items-center sm:justify-end sm:gap-2 w-full lg:w-auto shrink-0">
                  <div className="flex items-center gap-1.5 min-w-0 sm:w-52 lg:w-56">
                    <span className="text-[9px] sm:hidden font-bold shrink-0">بحث:</span>
                    <div className={`relative flex items-center w-full ${isDarkMode ? 'bg-slate-800 border-slate-700 text-white' : 'bg-slate-50 border-slate-300 text-slate-900'} rounded-lg border px-2 py-1 sm:py-1.5`}>
                      <Search className="w-3.5 h-3.5 text-slate-400 shrink-0 ml-1.5" />
                      <input 
                        type="text"
                        value={searchTerm}
                        onChange={(e) => setSearchTerm(e.target.value)}
                        placeholder="بحث بالاسم أو الكود..."
                        className="w-full bg-transparent text-[10px] sm:text-xs font-bold focus:outline-none"
                      />
                      {searchTerm && (
                        <button
                          type="button"
                          onClick={() => setSearchTerm('')}
                          className="text-slate-400 hover:text-rose-500 text-[10px] font-black mr-1 cursor-pointer"
                        >
                          ✕
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="flex sm:hidden items-center gap-1 min-w-0">
                    <span className="text-[9px] font-bold shrink-0">العرض:</span>
                    <select
                      value={mobileGridCols}
                      onChange={(e) => setMobileGridCols(e.target.value)}
                      className={`w-full text-[9.5px] font-bold rounded-lg px-1.5 py-1 border focus:outline-none ${
                        isDarkMode ? 'bg-slate-800 text-slate-200 border-slate-700' : 'bg-slate-100 text-slate-800 border-slate-300'
                      }`}
                    >
                      <option value="1">1 بطاقة</option>
                      <option value="2">2 بطاقة</option>
                      <option value="3">3 بطاقات</option>
                    </select>
                  </div>

                  <div className="flex items-center gap-1.5 min-w-0 shrink-0">
                    <span className="text-[9px] sm:text-[11px] font-black text-slate-500 dark:text-slate-400 shrink-0">الترتيب:</span>
                    <select
                      value={sortBy}
                      onChange={(e) => setSortBy(e.target.value)}
                      className={`w-full sm:w-auto text-[9.5px] sm:text-xs font-bold rounded-lg px-2 py-1 sm:py-1.5 border focus:outline-none cursor-pointer ${
                        isDarkMode ? 'bg-slate-800 text-slate-200 border-slate-700' : 'bg-slate-50 text-slate-800 border-slate-300'
                      }`}
                    >
                      <option value="name">الاسم</option>
                      <option value="category">الصنف</option>
                      <option value="weight">الوزن</option>
                      <option value="price">سعر الكارتون</option>
                      <option value="stock">الكمية المتوفرة</option>
                      <option value="price_changed">🏷️ المغيرة أسعارها أولاً</option>
                      <option value="most_sold">الأكثر مبيعاً</option>
                      <option value="file_order">ترتيب الملف المرفوع</option>
                    </select>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Non-admin Category + Search/Sort Controls */}
          {!isAdmin && categoriesList.length > 1 && !isSauceUser && (
            <div className={`rounded-xl sm:rounded-2xl border p-2 sm:p-2.5 space-y-2 shadow-2xs ${
              isDarkMode ? 'bg-slate-900/90 border-slate-800' : 'bg-white border-slate-200'
            }`}>
              <div className="flex items-center gap-1 sm:gap-1.5 flex-wrap">
                <span className="text-[9px] sm:text-[11px] font-black text-slate-500 dark:text-slate-400 shrink-0">الصنف:</span>
                {categoriesList.map(cat => (
                  <button
                    key={cat}
                    onClick={() => {
                      setSelectedCategoryFilter(cat);
                      try {
                        localStorage.setItem('pref_categoryFilter', cat);
                      } catch {}
                    }}
                    className={`px-2 py-0.5 sm:px-2.5 sm:py-1 rounded-lg text-[8.5px] sm:text-[11px] font-extrabold transition-all cursor-pointer ${
                      selectedCategoryFilter === cat
                        ? 'bg-emerald-600 text-white shadow-xs'
                        : isDarkMode
                        ? 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                        : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                    }`}
                  >
                    {cat}
                  </button>
                ))}

                {/* زر الفلترة السريعة للأصناف المغيرة أسعارها */}
                {priceChangedProducts.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setShowOnlyPriceChanged(prev => !prev)}
                    className={`px-2 py-0.5 sm:px-2.5 sm:py-1 rounded-lg text-[8.5px] sm:text-[11px] font-black transition-all flex items-center gap-1 cursor-pointer border sm:mr-auto ${
                      showOnlyPriceChanged
                        ? 'bg-amber-500 text-slate-950 border-amber-600 shadow-sm ring-1 ring-amber-400'
                        : isDarkMode
                        ? 'bg-slate-800 text-amber-400 border-amber-500/40 hover:bg-slate-700'
                        : 'bg-amber-50 text-amber-800 border-amber-300 hover:bg-amber-100'
                    }`}
                    title="تصفية وعرض الأصناف التي تغيرت أسعارها مؤخراً فقط"
                  >
                    <Tag className="w-2.5 h-2.5 text-amber-500 shrink-0" />
                    <span>المغيرة أسعارها</span>
                    <span className="px-1 py-0.2 rounded-full text-[8px] font-black bg-amber-600 text-white">
                      {priceChangedProducts.length}
                    </span>
                  </button>
                )}
              </div>

              <div className="grid grid-cols-3 gap-1.5 sm:flex sm:items-center sm:justify-end sm:gap-2 w-full pt-1.5 border-t border-slate-100 dark:border-slate-800">
                <div className="flex items-center gap-1 min-w-0 sm:w-56">
                  <span className="text-[9px] sm:hidden font-bold shrink-0">بحث:</span>
                  <div className={`relative flex items-center w-full ${isDarkMode ? 'bg-slate-800 border-slate-700 text-white' : 'bg-slate-50 border-slate-300 text-slate-900'} rounded-lg border px-2 py-1`}>
                    <Search className="w-3.5 h-3.5 text-slate-400 shrink-0 ml-1" />
                    <input 
                      type="text"
                      value={searchTerm}
                      onChange={(e) => setSearchTerm(e.target.value)}
                      placeholder="بحث..."
                      className="w-full bg-transparent text-[9.5px] sm:text-xs font-bold focus:outline-none"
                    />
                    {searchTerm && (
                      <button
                        type="button"
                        onClick={() => setSearchTerm('')}
                        className="text-slate-400 hover:text-rose-500 text-[10px] font-black mr-1 cursor-pointer"
                      >
                        ✕
                      </button>
                    )}
                  </div>
                </div>

                <div className="flex sm:hidden items-center gap-1 min-w-0">
                  <span className="text-[9px] font-bold shrink-0">العرض:</span>
                  <select
                    value={mobileGridCols}
                    onChange={(e) => setMobileGridCols(e.target.value)}
                    className={`w-full text-[9.5px] font-bold rounded-lg px-1.5 py-1 border focus:outline-none ${
                      isDarkMode ? 'bg-slate-800 text-slate-200 border-slate-700' : 'bg-slate-100 text-slate-800 border-slate-300'
                    }`}
                  >
                    <option value="1">1 بطاقة</option>
                    <option value="2">2 بطاقة</option>
                    <option value="3">3 بطاقات</option>
                  </select>
                </div>

                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="text-[9px] sm:text-[11px] font-bold shrink-0">الترتيب:</span>
                  <select
                    value={sortBy}
                    onChange={(e) => setSortBy(e.target.value)}
                    className={`w-full sm:w-auto text-[9.5px] sm:text-xs font-bold rounded-lg px-2 py-1 border focus:outline-none ${
                      isDarkMode ? 'bg-slate-800 text-slate-200 border-slate-700' : 'bg-slate-50 text-slate-800 border-slate-300'
                    }`}
                  >
                    <option value="name">الاسم</option>
                    <option value="category">الصنف</option>
                    <option value="weight">الوزن</option>
                    <option value="price">سعر الكارتون</option>
                    <option value="stock">الكمية المتوفرة</option>
                    <option value="price_changed">🏷️ المغيرة أسعارها أولاً</option>
                    <option value="most_sold">الأكثر مبيعاً</option>
                    <option value="file_order">ترتيب الملف المرفوع</option>
                  </select>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Admin/DataEntry Notice: Categories automatically hidden from delegates (>= 120% supervisor monthly target) */}
      {!shouldHideSupervisor120Products && supervisorAchieved120List.length > 0 && (
        <div
          className={`mt-2 px-3 py-2 rounded-xl border flex flex-wrap items-center gap-2 text-[11px] font-bold ${
            isDarkMode
              ? 'bg-emerald-950/40 border-emerald-700/60 text-emerald-200'
              : 'bg-emerald-50 border-emerald-200 text-emerald-900'
          }`}
          dir="rtl"
        >
          <span className="inline-flex items-center gap-1 font-black shrink-0">
            <Shield className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
            <span>أصناف مخفية تلقائياً عن المندوبين (تجاوز المشرف 120%):</span>
          </span>
          <div className="flex flex-wrap items-center gap-1.5">
            {supervisorAchieved120List.map((item) => (
              <span
                key={item.categoryName}
                className="px-2 py-0.5 rounded-full bg-emerald-600 text-white text-[10px] font-black tabular-nums"
              >
                {item.categoryName} ({Math.round(item.monthlyPct)}%)
              </span>
            ))}
          </div>
        </div>
      )}

      {/* Products Grid */}
      <div className="mt-2 sm:mt-3 pb-10">
        {filteredProducts.length === 0 && removedCartIssues.length === 0 ? (
          <div className={`rounded-2xl border shadow-xl flex flex-col items-center justify-center py-12 px-4 text-center ${
            isDarkMode ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-200'
          }`}>
            <Package className="w-12 h-12 text-slate-500 opacity-40 mb-3" />
            <p className="font-bold text-slate-400">
              {isAdmin && adminStockTab === 'outOfStock'
                ? 'لا توجد منتجات نافدة أو غير متوفرة في المخزون حالياً.'
                : isAdmin && adminStockTab === 'inStock'
                ? 'لا توجد منتجات متوفرة بكمية في المخزون حالياً.'
                : 'لا توجد منتجات مسجلة حالياً.'}
            </p>
            {isAdmin && (
              <p className="text-xs text-slate-500 mt-1">
                قم بإضافة منتج جديد أو رفع ملف إكسل.
              </p>
            )}
          </div>
        ) : (
          <div className={`grid ${mobileGridCols === '1' ? 'grid-cols-1' : mobileGridCols === '3' ? 'grid-cols-3' : 'grid-cols-2'} sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-1.5 sm:gap-2.5`}>
            {/* Synthetic Red Cards for products entered in invoice that disappeared completely after inventory update */}
            {removedCartIssues.map(issue => (
              <div
                key={`removed-${issue.prodId}`}
                id={`product-card-${issue.prodId}`}
                className={`relative overflow-hidden flex flex-col justify-between gap-2 p-2.5 rounded-lg border-2 border-rose-500 ring-2 ring-rose-500/40 shadow-md ${
                  isDarkMode ? 'bg-rose-950/40 text-white' : 'bg-rose-50 text-slate-900'
                } ${highlightedIssueId === issue.prodId ? 'animate-pulse' : ''}`}
              >
                <div className="w-full py-1 px-2 rounded-md flex items-center justify-between font-black text-[9px] sm:text-[10px] bg-rose-600 text-white shadow-xs">
                  <div className="flex items-center gap-1 min-w-0">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">اختفى من الجرد</span>
                  </div>
                  <span className="shrink-0">0 كارتون</span>
                </div>

                {issue.productCode && (
                  <div className="font-mono text-[9px] sm:text-[10px] font-black text-rose-700 dark:text-rose-300 text-left">
                    {issue.productCode}
                  </div>
                )}

                <div className="flex flex-col gap-1.5 items-center justify-center my-1 w-full">
                  <h3 className="font-black leading-tight text-rose-800 dark:text-rose-200 text-center text-xs sm:text-sm">
                    {issue.productName}
                  </h3>
                  {issue.imageUrl && failedImageUrls[issue.prodId] !== issue.imageUrl ? (
                    <img
                      src={issue.imageUrl}
                      alt={issue.productName}
                      onError={() => setFailedImageUrls(prev => ({ ...prev, [issue.prodId]: issue.imageUrl || '' }))}
                      className="w-[120px] h-[130px] object-contain rounded-md border border-rose-300 dark:border-rose-700 bg-white p-1 opacity-75"
                    />
                  ) : (
                    <div className={`w-[120px] h-[130px] flex flex-col items-center justify-center rounded-md border border-rose-300 text-white opacity-80 ${getAvatarProps(issue.productName).colorClass} p-2 text-center`}>
                      <span className="text-4xl font-black">{getAvatarProps(issue.productName).initial}</span>
                      <span className="text-[10px] font-black mt-1 px-1.5 py-0.5 rounded bg-black/30">انتهى من الجرد</span>
                    </div>
                  )}
                </div>

                <div className="p-1.5 rounded-md bg-rose-100 dark:bg-rose-900/50 border border-rose-300 dark:border-rose-700 text-[10px] font-black text-rose-800 dark:text-rose-200 text-center">
                  تم إدخال {issue.requestedQty} {issue.unit === 'carton' ? 'كارتون' : 'قطعة'} — هذا الصنف انتهى بعد تحديث الجرد
                </div>

                <button
                  type="button"
                  onClick={() => handleUpdateQuantity(issue.prodId, '')}
                  className="w-full py-2 px-3 bg-rose-600 hover:bg-rose-500 active:scale-95 text-white rounded-lg font-black text-xs flex items-center justify-center gap-1.5 shadow-md cursor-pointer transition-all"
                >
                  <Trash2 className="w-4 h-4" />
                  <span>مسح من الفاتورة</span>
                </button>
              </div>
            ))}

            {filteredProducts.map((prod, idx) => {
              const isEditing = editingId === prod.id;
              const hasQuantity = !!selectedQuantities[prod.id];
              const isCardIssue = cartIssueIdsSet.has(prod.id);
              const norm = (s: any) => 
                String(s || '')
                  .trim()
                  .toLowerCase()
                  .replace(/[أإآ]/g, 'ا')
                  .replace(/ة/g, 'ه')
                  .replace(/ى/g, 'ي')
                  .replace(/\s+/g, ' ');

              const pCode = String(prod.productCode || '').trim().toLowerCase();
              const pName = norm(prod.productName);

              const activeInvoiceType: 'مفرد' | 'جملة' = priceMode === 'wholesale' ? 'جملة' : 'مفرد';
              const today = new Date().toISOString().split('T')[0];
              const baghdadToday = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Baghdad' });

              const allMatchingGiftPromotions = giftPromotions.filter(gp => {
                if (gp.isActive === false) return false;
                const gCode = String(gp.productCode || '').trim().toLowerCase();
                const gName = norm(gp.productName);

                const matchCode = Boolean(pCode && gCode && (pCode === gCode || pCode.includes(gCode) || gCode.includes(pCode)));
                const matchName = Boolean(pName && gName && (pName === gName || pName.includes(gName) || gName.includes(pName)));

                return matchCode || matchName;
              });

              const dateFilteredGiftPromotions = allMatchingGiftPromotions.filter(gp => {
                const startOk = !gp.startDate || today >= gp.startDate || baghdadToday >= gp.startDate;
                const endOk = !gp.endDate || today <= gp.endDate || baghdadToday <= gp.endDate;
                return startOk && endOk;
              });

              const activeGiftsSource = dateFilteredGiftPromotions.length > 0 ? dateFilteredGiftPromotions : allMatchingGiftPromotions;

              // إظهار هدية الجملة فقط في فاتورة الجملة، وهدية المفرد فقط في فاتورة المفرد
              const visibleGiftPromotions = activeGiftsSource.filter(gp => {
                const cType = gp.customerType || 'الكل';
                return cType === 'الكل' || cType === activeInvoiceType;
              });

              const matchingGiftPromotion = visibleGiftPromotions[0];
              const isProductInGiftsTable = visibleGiftPromotions.length > 0;

              const { totalUnits, cartons: remainingCartons, unitsPerCarton } = getProductLiveStock(prod);
              const priceStatus = getPriceChangeStatus(prod, priceMode);

              const productDiscountTiers = getProductDiscountTiers(discountPromotions, prod.productCode, prod.productName, priceMode);
              const cardQtyValForDisc = parseInt(selectedQuantities[prod.id] || '0', 10);
              const cardModeForDisc = entryModes[prod.id] || 'piece';
              const cardReqPiecesForDisc = cardQtyValForDisc > 0
                ? (cardModeForDisc === 'carton' ? cardQtyValForDisc * unitsPerCarton : cardQtyValForDisc)
                : 0;
              const draftCartonsForDisc = Math.max(0, parseInt(draftCartons || '0', 10) || 0);
              const draftPiecesForDisc = Math.max(0, parseInt(draftPieces || '0', 10) || 0);
              const activePiecesForDisc = addingQuantityId === prod.id
                ? (draftCartonsForDisc * unitsPerCarton) + draftPiecesForDisc
                : cardReqPiecesForDisc;
              const activeMatchedDiscount = activePiecesForDisc > 0
                ? findMatchingDiscountPromotion(discountPromotions, prod.productCode, prod.productName, activePiecesForDisc, priceMode)
                : null;

              return (
                <div
                  key={prod.id || idx}
                  id={`product-card-${prod.id}`}
                  onPointerDown={(e) => handleCardPointerDown(e, prod, isEditing)}
                  onPointerMove={handleCardPointerMove}
                  onPointerUp={clearLongPressTimers}
                  onPointerCancel={clearLongPressTimers}
                  onPointerLeave={clearLongPressTimers}
                  onContextMenu={(e) => {
                    if (longPressStartRef.current || longPressTriggeredRef.current) {
                      e.preventDefault();
                    }
                  }}
                  onClick={() => {
                    if (longPressTriggeredRef.current) {
                      longPressTriggeredRef.current = false;
                      return;
                    }
                    if (!isEditing) setExpandedId(expandedId === prod.id ? null : prod.id);
                  }}
                  className={`relative overflow-hidden select-none flex flex-col justify-between gap-1.5 p-2 rounded-lg border shadow-sm transition-colors ${prod.isAvailable === false && !isEditing && !isCardIssue ? 'opacity-60 grayscale-[30%]' : ''} ${
                    isCardIssue
                      ? `${isDarkMode ? 'bg-rose-950/30' : 'bg-rose-50/70'} border-2 border-rose-500 ring-2 ${highlightedIssueId === prod.id ? 'ring-rose-500 shadow-lg shadow-rose-500/20' : 'ring-rose-500/40'}`
                      : hasQuantity
                        ? (isDarkMode
                            ? 'bg-emerald-950/65 border-emerald-500/80 ring-1 ring-emerald-500/35'
                            : 'bg-emerald-100/70 border-emerald-500 ring-1 ring-emerald-500/30')
                        : isDarkMode 
                          ? `bg-slate-900 ${priceStatus.hasAnyChange ? (priceStatus.isIncrease ? 'border-amber-500/80 ring-1 ring-amber-500/50 shadow-amber-500/10' : 'border-emerald-500/80 ring-1 ring-emerald-500/50 shadow-emerald-500/10') : 'border-slate-800'}` 
                          : `bg-white ${priceStatus.hasAnyChange ? (priceStatus.isIncrease ? 'border-amber-400 ring-1 ring-amber-400/60 shadow-amber-500/10' : 'border-emerald-400 ring-1 ring-emerald-400/60 shadow-emerald-500/10') : 'border-slate-200'}`
                  } ${expandedId === prod.id ? (isDarkMode ? 'ring-1 ring-emerald-500/50' : 'ring-1 ring-emerald-400') : ''} sm:hover:shadow-md sm:cursor-pointer`}
                >
                    {/* >5s Long-Press Hold Progress Indicator */}
                    {holdingProgress?.prodId === prod.id && (
                      <div className="absolute top-0 left-0 right-0 h-1 bg-slate-200/90 dark:bg-slate-800/90 z-30 pointer-events-none">
                        <div
                          className="h-full bg-gradient-to-r from-emerald-500 to-amber-500 transition-[width] duration-75"
                          style={{ width: `${holdingProgress.progress}%` }}
                        />
                      </div>
                    )}

                    {/* Combined Slim Stock & Category Header Bar */}
                    <div 
                      className={`w-full py-1 px-2 rounded-md flex items-center justify-between gap-1 font-black text-[9px] sm:text-[10px] transition-colors shadow-2xs ${
                        remainingCartons < 2 || totalUnits <= 0 || prod.isAvailable === false
                          ? 'bg-rose-100 text-rose-800 dark:bg-rose-950/70 dark:text-rose-200 border border-rose-300 dark:border-rose-800'
                          : totalUnits < (6 * unitsPerCarton)
                          ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-200 border border-amber-300 dark:border-amber-800'
                          : 'bg-emerald-50 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-800'
                      }`}
                      title={`المخزون المتوفر: ${remainingCartons} كارتون`}
                    >
                      <div className="flex items-center gap-1 min-w-0">
                        <Package className="w-3 h-3 shrink-0" />
                        <span className="truncate">
                          {remainingCartons} كارتون
                        </span>
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        {(remainingCartons < 2 || totalUnits <= 0 || prod.isAvailable === false) && (
                          <span className="text-[8px] font-black text-rose-600 dark:text-rose-400">
                            نفد
                          </span>
                        )}
                        {isEditing ? (
                          <input
                            type="text"
                            value={editCategoryName}
                            onChange={(e) => setEditCategoryName(e.target.value)}
                            onKeyDown={handleKeyDown}
                            onClick={(e) => e.stopPropagation()}
                            className="w-14 px-1 py-0.2 text-[8px] rounded border border-emerald-500 bg-slate-800 text-white font-bold text-center"
                            placeholder="الصنف"
                          />
                        ) : (
                          <span className={`inline-block px-1.5 py-0.2 rounded-full text-[8px] font-black max-w-[65px] truncate ${
                            isDarkMode ? 'bg-slate-800/90 text-emerald-300 border border-emerald-700/60' : 'bg-white/90 text-emerald-900 border border-emerald-300/80'
                          }`}>
                            {prod.categoryName}
                          </span>
                        )}
                      </div>
                    </div>

                    {/* 🏷️ شريط تمييز تغير السعر مؤخراً تلقائياً */}
                    {priceStatus.hasAnyChange && (
                      <div 
                        className={`w-full py-0.5 px-1.5 rounded-md flex items-center justify-between text-[8.5px] font-black border shadow-2xs animate-in fade-in ${
                          priceStatus.isIncrease
                            ? 'bg-amber-100 dark:bg-amber-950/80 text-amber-900 dark:text-amber-200 border-amber-300 dark:border-amber-700'
                            : priceStatus.isDecrease
                            ? 'bg-emerald-100 dark:bg-emerald-950/80 text-emerald-900 dark:text-emerald-200 border-emerald-300 dark:border-emerald-700'
                            : 'bg-indigo-100 dark:bg-indigo-950/80 text-indigo-900 dark:text-indigo-200 border-indigo-300 dark:border-indigo-700'
                        }`}
                        title={`تغير السعر مؤخراً: ${priceStatus.hasRetailChange ? `المفرد (السابق ${priceStatus.prevRetail} د.ع ➔ الحالي ${priceStatus.currentRetail} د.ع) ` : ''}${priceStatus.hasWholesaleChange ? `الجملة (السابق ${priceStatus.prevWholesale} د.ع ➔ الحالي ${priceStatus.currentWholesale} د.ع)` : ''}`}
                      >
                        <div className="flex items-center gap-1 min-w-0">
                          <Tag className="w-2.5 h-2.5 text-amber-600 dark:text-amber-400 shrink-0" />
                          <span className="truncate">تغير السعر</span>
                        </div>
                        {priceStatus.hasCurrentModeChange && (
                          <span className="font-extrabold dir-ltr shrink-0 flex items-center gap-0.5">
                            {priceStatus.isIncrease ? '▲ +' : '▼ '}
                            {Math.abs(priceStatus.diff).toLocaleString()}
                          </span>
                        )}
                      </div>
                    )}

                    {/* Slanted Gift Ribbon / Banner */}
                    {isProductInGiftsTable && (
                      <div className="absolute top-0 left-0 overflow-hidden w-20 h-20 pointer-events-none z-10 rounded-tl-lg">
                        <div className="absolute transform -rotate-45 bg-amber-400 text-slate-950 font-black text-[9px] py-0.5 left-[-28px] top-[14px] w-[85px] text-center shadow-xs uppercase tracking-wider border-y border-amber-500">
                          هدية
                        </div>
                      </div>
                    )}

                    {/* Gift Badge + Admin Edit Controls + Product Code on one compact line */}
                    {(isProductInGiftsTable || (isAdmin && !isRafat) || !isEditing || isEditing) && (
                      <div className="flex items-center justify-between gap-1 leading-none">
                        <div className="flex items-center gap-1 min-w-0">
                          {isEditing ? (
                            <input
                              type="text"
                              value={editProductCode}
                              onChange={(e) => setEditProductCode(e.target.value)}
                              onKeyDown={handleKeyDown}
                              className="w-20 px-1.5 py-0.5 text-[10px] rounded border border-emerald-500 bg-slate-800 text-white font-mono text-right"
                              placeholder="كود المنتج"
                            />
                          ) : (
                            <span className="font-mono text-[9px] sm:text-[9.5px] font-black text-cyan-600 dark:text-cyan-400 opacity-85">
                              {prod.productCode}
                            </span>
                          )}
                          {isProductInGiftsTable && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                if (isAdmin && !isRafat && matchingGiftPromotion) {
                                  updateGiftPromotion(matchingGiftPromotion.id, { isActive: false });
                                }
                              }}
                              title={isAdmin && !isRafat ? "اضغط لإلغاء تفعيل الهدية من جدول الهدايا" : "هدية ترويجية مفعلة"}
                              className={`px-1 py-0.2 text-[8.5px] font-black rounded flex items-center gap-0.5 transition-all bg-amber-500 text-slate-950 border border-amber-600 shadow-2xs ${isAdmin && !isRafat ? 'cursor-pointer hover:bg-amber-400' : 'cursor-default'}`}
                            >
                              <span>🎁 هدية</span>
                            </button>
                          )}
                          {productDiscountTiers.length > 0 && (
                            <span
                              title={priceMode === 'wholesale' ? 'تخفيض كمية للجملة (نسبة مئوية)' : 'تخفيض كمية للمفرد (نسبة مئوية)'}
                              className={`px-1 py-0.2 text-[8.5px] font-black rounded flex items-center gap-0.5 text-white border shadow-2xs ${
                                priceMode === 'wholesale'
                                  ? 'bg-purple-600 border-purple-700'
                                  : 'bg-teal-600 border-teal-700'
                              }`}
                            >
                              <span>{priceMode === 'wholesale' ? '🏷️ خصم جملة %' : '🏷️ خصم مفرد %'}</span>
                            </span>
                          )}
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          {isEditing && (
                            <input
                              type="number"
                              value={editStockCartons}
                              onChange={(e) => setEditStockCartons(e.target.value)}
                              onKeyDown={handleKeyDown}
                              className="w-14 px-1 py-0.5 text-[10px] rounded border border-emerald-500 bg-slate-800 text-white font-extrabold text-center"
                              placeholder="المخزن"
                            />
                          )}
                          {isAdmin && !isRafat && (
                            isEditing ? (
                              <div className="flex items-center gap-1">
                                <button
                                  onClick={() => saveEditing(prod.id)}
                                  title="حفظ"
                                  className="px-1.5 py-0.5 bg-emerald-600 hover:bg-emerald-500 text-white text-[9.5px] rounded shadow save-btn transition-all flex items-center gap-0.5 font-bold"
                                >
                                  <Check className="w-3 h-3" /> حفظ
                                </button>
                                <button
                                  onClick={cancelEditing}
                                  title="إلغاء"
                                  className="px-1.5 py-0.5 bg-rose-600 hover:bg-rose-500 text-white text-[9.5px] rounded shadow transition-all flex items-center gap-0.5 font-bold"
                                >
                                  <X className="w-3 h-3" /> إلغاء
                                </button>
                              </div>
                            ) : (
                              <div className="flex items-center gap-1">
                                <input
                                  type="file"
                                  id={`card-img-upload-${prod.id}`}
                                  className="hidden"
                                  accept="image/*"
                                  onChange={(e) => {
                                    const file = e.target.files?.[0];
                                    if (file) {
                                      const previewUrl = URL.createObjectURL(file);
                                      setPendingImageFiles(prev => ({ ...prev, [prod.id]: { file, previewUrl } }));
                                    }
                                    e.target.value = '';
                                  }}
                                />
                                {pendingImageFiles[prod.id] ? (
                                  <div className="flex items-center gap-1">
                                    <button
                                      onClick={() => {
                                        const pending = pendingImageFiles[prod.id];
                                        if (pending) {
                                          updateProductImage(prod.id, pending.file);
                                        }
                                      }}
                                      disabled={uploadingImageIds[prod.id]}
                                      title="حفظ الصورة الجديدة"
                                      className="px-1.5 py-0.5 bg-emerald-600 hover:bg-emerald-500 text-white text-[9.5px] rounded shadow transition-all flex items-center gap-0.5 font-bold cursor-pointer disabled:opacity-50"
                                    >
                                      {uploadingImageIds[prod.id] ? (
                                        <Loader2 className="w-3 h-3 animate-spin" />
                                      ) : (
                                        <Check className="w-3 h-3" />
                                      )}
                                      <span>حفظ</span>
                                    </button>
                                    <button
                                      onClick={() => {
                                        setPendingImageFiles(prev => {
                                          const next = { ...prev };
                                          delete next[prod.id];
                                          return next;
                                        });
                                      }}
                                      title="إلغاء"
                                      className="px-1.5 py-0.5 bg-rose-600 hover:bg-rose-500 text-white text-[9.5px] rounded shadow transition-all flex items-center gap-0.5 font-bold cursor-pointer"
                                    >
                                      <X className="w-3 h-3" />
                                    </button>
                                  </div>
                                ) : (
                                  <>
                                    <button
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        document.getElementById(`card-img-upload-${prod.id}`)?.click();
                                      }}
                                      title="رفع صورة للمنتج"
                                      className={`p-1 rounded transition-all cursor-pointer ${
                                        isDarkMode
                                          ? 'bg-slate-800 hover:bg-cyan-950 text-slate-400 hover:text-cyan-400 border border-slate-700'
                                          : 'bg-slate-100 hover:bg-cyan-50 text-slate-500 hover:text-cyan-700 border border-slate-300'
                                      }`}
                                    >
                                      <ImagePlus className="w-2.5 h-2.5" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        setRestockModalQty('');
                                        setRestockModalProduct(prod);
                                      }}
                                      onPointerDown={(e) => e.stopPropagation()}
                                      title="إضافة كمية للمخزن"
                                      className={`p-1 rounded transition-all cursor-pointer ${
                                        isDarkMode
                                          ? 'bg-emerald-950/70 hover:bg-emerald-900 text-emerald-400 border border-emerald-700/70'
                                          : 'bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-300'
                                      }`}
                                    >
                                      <Plus className="w-2.5 h-2.5" />
                                    </button>
                                    <button
                                      onClick={async (e) => {
                                        e.stopPropagation();
                                        if (await showConfirm('هل أنت متأكد من حذف هذا المنتج؟')) {
                                          deleteProduct(prod.id);
                                        }
                                      }}
                                      title="حذف المنتج"
                                      className={`p-1 rounded transition-all cursor-pointer ${
                                        isDarkMode
                                          ? 'bg-slate-800 hover:bg-rose-950 text-slate-400 hover:text-rose-400 border border-slate-700'
                                          : 'bg-slate-100 hover:bg-rose-50 text-slate-500 hover:text-rose-700 border border-slate-300'
                                      }`}
                                    >
                                      <Trash2 className="w-2.5 h-2.5" />
                                    </button>
                                  </>
                                )}
                              </div>
                            )
                          )}
                        </div>
                      </div>
                    )}

                  {/* Compact Product Name, Code & Image */}
                  <div className="flex flex-col gap-1.5 items-center justify-center my-1 w-full">
                    <div className="text-center w-full flex items-center justify-center gap-1 flex-wrap">
                      {isEditing ? (
                        <input
                          type="text"
                          value={editProductName}
                          onChange={(e) => setEditProductName(e.target.value)}
                          onKeyDown={handleKeyDown}
                          className="w-full px-2 py-1 text-xs rounded border border-emerald-500 bg-slate-800 text-white font-bold text-center"
                          placeholder="اسم المنتج"
                        />
                      ) : (
                        <h3 id="product-name-label" className={`font-black leading-tight text-center text-xs sm:text-sm ${
                          hasQuantity && !isCardIssue
                            ? 'text-orange-600 dark:text-white'
                            : 'text-orange-500 dark:text-white'
                        }`}>
                          {prod.productName}
                        </h3>
                      )}
                    </div>
                    
                    {/* Image Display */}
                    {!isEditing && (
                      <div className="w-full flex justify-center shrink-0 animate-in fade-in zoom-in-95 duration-200">
                        {pendingImageFiles[prod.id] ? (
                          <img 
                            src={pendingImageFiles[prod.id].previewUrl} 
                            alt={prod.productName} 
                            draggable={false}
                            style={{ WebkitTouchCallout: 'none' }}
                            className={`${mobileGridCols === '1' ? 'w-[285px] max-w-full h-[323px]' : 'w-[150px] max-w-full h-[170px]'} object-contain rounded-md shadow-sm border-2 border-amber-500 bg-white p-1`}
                          />
                        ) : prod.imageUrl && failedImageUrls[prod.id] !== prod.imageUrl ? (
                          <img 
                            key={`${prod.id}-${prod.imageUpdatedAt || prod.imageUrl.slice(-24)}`}
                            src={prod.imageUrl} 
                            alt={prod.productName} 
                            loading="lazy"
                            decoding="async"
                            draggable={false}
                            style={{ WebkitTouchCallout: 'none' }}
                            className={`${mobileGridCols === '1' ? 'w-[285px] max-w-full h-[323px]' : 'w-[150px] max-w-full h-[170px]'} object-contain rounded-md shadow-sm border border-slate-200 dark:border-slate-700 bg-white p-1`}
                            onError={() => setFailedImageUrls(prev => ({ ...prev, [prod.id]: prod.imageUrl || '' }))}
                          />
                        ) : (
                          <div className={`${mobileGridCols === '1' ? 'w-[285px] max-w-full h-[323px]' : 'w-[150px] max-w-full h-[170px]'} flex flex-col items-center justify-center rounded-md shadow-sm border border-slate-200 dark:border-slate-700 text-white ${getAvatarProps(prod.productName).colorClass} p-2 text-center select-none`}>
                            <span className="text-4xl font-black opacity-90 drop-shadow-md mb-0.5">{getAvatarProps(prod.productName).initial}</span>
                            <span className="text-[10px] font-black truncate max-w-full px-2 py-0.5 rounded bg-black/25 text-white">
                              {prod.categoryName || 'منتج'}
                            </span>
                          </div>
                        )}
                      </div>
                    )}

                    {/* نص تفاصيل الهدية أسفل الصورة بخط صغير جداً حسب نوع الفاتورة (مفرد / جملة) */}
                    {!isEditing && isProductInGiftsTable && (
                      <div className="w-full flex flex-col items-center gap-0.5 px-0.5">
                        {visibleGiftPromotions.map((gp, gIdx) => {
                          const unitLabel = gp.conditionUnit === 'carton' ? 'كارتون' : 'قطعة';
                          const sameGiftItem = !gp.giftProductName || norm(gp.giftProductName) === pName;
                          const modeTag = gp.customerType === 'جملة'
                            ? 'جملة'
                            : gp.customerType === 'مفرد'
                              ? 'مفرد'
                              : activeInvoiceType;
                          const promoSummary = sameGiftItem
                            ? `كل ${gp.conditionQuantity} ${unitLabel} هدية ${gp.giftQuantityPieces} قطعة`
                            : `كل ${gp.conditionQuantity} ${unitLabel} هدية ${gp.giftQuantityPieces} قطعة (${gp.giftProductName})`;
                          return (
                            <div
                              key={gp.id || gIdx}
                              dir="rtl"
                              className={`w-full text-center font-black leading-tight rounded px-1 py-0.5 border ${
                                modeTag === 'جملة'
                                  ? 'bg-amber-50/90 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 border-amber-200/80 dark:border-amber-800/60'
                                  : 'bg-emerald-50/90 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300 border-emerald-200/80 dark:border-emerald-800/60'
                              }`}
                              style={{ fontSize: '8px' }}
                              title={`${modeTag} (${promoSummary})`}
                            >
                              🎁 {modeTag} ({promoSummary})
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {/* نص تفاصيل تخفيضات النسبة المئوية (حسب نوع السعر: مفرد أو جملة) أسفل الصورة */}
                    {!isEditing && productDiscountTiers.length > 0 && (
                      <div className="w-full flex flex-wrap items-center justify-center gap-0.5 px-0.5" dir="rtl">
                        {productDiscountTiers.map((tier, tIdx) => {
                          const isMatchedTier = activeMatchedDiscount?.id === tier.id;
                          return (
                            <span
                              key={tier.id || tIdx}
                              className={`font-black leading-tight rounded px-1 py-0.5 border transition-colors ${
                                isMatchedTier
                                  ? 'bg-emerald-600 text-white border-emerald-700 shadow-2xs'
                                  : priceMode === 'wholesale'
                                    ? (isDarkMode
                                        ? 'bg-purple-950/50 text-purple-300 border-purple-800/70'
                                        : 'bg-purple-50/90 text-purple-800 border-purple-200/90')
                                    : (isDarkMode
                                        ? 'bg-teal-950/50 text-teal-300 border-teal-800/70'
                                        : 'bg-teal-50/90 text-teal-800 border-teal-200/90')
                              }`}
                              style={{ fontSize: '7.5px' }}
                              title={`${priceMode === 'wholesale' ? 'جملة' : 'مفرد'}: من ${tier.minQuantity} إلى ${tier.maxQuantity} قطعة تخفيض ${tier.discountPercent}%`}
                            >
                              🏷️ {tier.minQuantity}–{tier.maxQuantity}ق (-{tier.discountPercent}%)
                            </span>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {/* Compact Stats Grid */}
                  <div className={`grid grid-cols-2 gap-1.5 p-1.5 rounded-md border transition-colors ${
                    hasQuantity && !isCardIssue
                      ? (isDarkMode ? 'bg-emerald-900/30 border-emerald-700/70' : 'bg-emerald-50/90 border-emerald-300/80')
                      : (isDarkMode ? 'bg-slate-950/50 border-slate-800/80' : 'bg-slate-50 border-slate-200/80')
                  }`}>
                    <div className={`flex flex-col items-center justify-center text-center border-l ${
                      hasQuantity && !isCardIssue
                        ? 'border-emerald-200/90 dark:border-emerald-800/70'
                        : 'border-slate-200 dark:border-slate-800'
                    }`}>
                      <span className="text-[8px] font-bold text-slate-400 dark:text-slate-500">العدد بالكرتون</span>
                      {isEditing ? (
                        <input
                          type="number"
                          value={editCartonQuantity}
                          onChange={(e) => setEditCartonQuantity(e.target.value)}
                          onKeyDown={handleKeyDown}
                          className="w-10 px-0.5 py-0.5 text-[10px] rounded border border-emerald-500 bg-slate-800 text-white font-extrabold text-center mt-0.5"
                        />
                      ) : (
                        <span className="font-black text-amber-600 dark:text-amber-400 text-xs mt-0.5">
                          {prod.cartonQuantity}
                        </span>
                      )}
                    </div>
                    
                    <div className="flex flex-col items-center justify-center text-center">
                      <span className="text-[8px] font-bold text-slate-400 dark:text-slate-500">وزن القطعة</span>
                      {isEditing ? (
                        <input
                          type="number"
                          step="0.01"
                          value={editPieceWeightKg}
                          onChange={(e) => setEditPieceWeightKg(e.target.value)}
                          onKeyDown={handleKeyDown}
                          className="w-10 px-0.5 py-0.5 text-[10px] rounded border border-emerald-500 bg-slate-800 text-white font-extrabold text-center mt-0.5"
                        />
                      ) : (
                        <span className="font-black text-emerald-600 dark:text-emerald-400 text-xs mt-0.5">
                          {Math.round(Number(prod.pieceWeightKg) * 1000)} غ
                        </span>
                      )}
                    </div>
                  </div>
                  
                  {/* Compact Price Section - Hidden for mohammedsauce */}
                  {!isSauceUser && (
                    <div className={`grid grid-cols-2 gap-1.5 p-1.5 rounded-md border transition-colors ${
                      priceStatus.hasCurrentModeChange
                        ? (isDarkMode ? 'bg-amber-950/25 border-amber-800/60 text-slate-300' : 'bg-amber-50/80 border-amber-300 text-slate-700')
                        : hasQuantity && !isCardIssue
                          ? (isDarkMode ? 'bg-emerald-900/30 border-emerald-700/70 text-emerald-100' : 'bg-emerald-50/90 border-emerald-300/80 text-slate-800')
                          : (isDarkMode ? 'bg-slate-900 border-slate-800 text-slate-300' : 'bg-slate-50 border-slate-200 text-slate-700')
                    }`}>
                      <div className={`flex flex-col items-center justify-center text-center border-l ${
                        hasQuantity && !isCardIssue
                          ? 'border-emerald-200/90 dark:border-emerald-800/70'
                          : 'border-slate-200 dark:border-slate-700'
                      }`}>
                        <span className="text-[8px] font-bold text-slate-400">سعر ({priceMode === 'retail' ? 'مفرد' : 'جملة'})</span>
                        {isEditing ? (
                          <input
                            type="number"
                            step="0.01"
                            value={priceMode === 'retail' ? editRetailPrice : editWholesalePrice}
                            onChange={(e) => priceMode === 'retail' ? setEditRetailPrice(e.target.value) : setEditWholesalePrice(e.target.value)}
                            onKeyDown={handleKeyDown}
                            className="w-14 px-1 py-0.5 text-[10px] rounded border border-emerald-500 bg-slate-800 text-white font-extrabold text-center mt-0.5"
                          />
                        ) : (
                          <div className="flex flex-col items-center">
                            {priceStatus.hasCurrentModeChange && priceStatus.prevModePrice ? (
                              <div className="flex items-center gap-0.5 mt-0.5">
                                <span className="line-through text-slate-400 dark:text-slate-500 text-[8.5px] font-bold">
                                  {Number(priceStatus.prevModePrice).toLocaleString('en-US', {maximumFractionDigits: 2})}
                                </span>
                                <span className={`text-[8px] font-black px-0.5 rounded ${
                                  priceStatus.isIncrease ? 'bg-amber-200 dark:bg-amber-900/60 text-amber-900 dark:text-amber-300' : 'bg-emerald-200 dark:bg-emerald-900/60 text-emerald-900 dark:text-emerald-300'
                                }`}>
                                  {priceStatus.isIncrease ? '▲+' : '▼'}
                                  {Math.abs(priceStatus.diff).toLocaleString()}
                                </span>
                              </div>
                            ) : null}
                            {activeMatchedDiscount ? (() => {
                              const currentModeUnitPrice = priceMode === 'retail' ? (prod.retailPrice || 0) : (prod.wholesalePrice || 0);
                              return (
                                <div className="flex flex-col items-center mt-0.5">
                                  <div className="flex items-center gap-1">
                                    <span className="line-through text-slate-400 dark:text-slate-500 text-[9px] font-bold">
                                      {Number(currentModeUnitPrice).toLocaleString('en-US', {maximumFractionDigits: 2})}
                                    </span>
                                    <span className={`text-[8px] font-black px-1 rounded text-white ${
                                      priceMode === 'wholesale' ? 'bg-purple-600' : 'bg-emerald-600'
                                    }`}>
                                      -{activeMatchedDiscount.discountPercent}%
                                    </span>
                                  </div>
                                  <span className="font-black text-sm sm:text-base text-emerald-600 dark:text-emerald-400">
                                    {calculateDiscountedPiecePrice(currentModeUnitPrice, activeMatchedDiscount.discountPercent).toLocaleString('en-US', {maximumFractionDigits: 2})}
                                  </span>
                                </div>
                              );
                            })() : (
                              <span className={`font-black text-sm sm:text-base mt-0.5 ${
                                priceStatus.hasCurrentModeChange
                                  ? (priceStatus.isIncrease ? 'text-amber-600 dark:text-amber-400 font-extrabold' : 'text-emerald-600 dark:text-emerald-400 font-extrabold')
                                  : 'text-emerald-600 dark:text-emerald-400'
                              }`}>
                                {Number(priceMode === 'retail' ? (prod.retailPrice || 0) : (prod.wholesalePrice || 0)).toLocaleString('en-US', {maximumFractionDigits: 2})}
                              </span>
                            )}
                            {priceMode === 'retail' && (
                              <span className="text-[6.5px] font-extrabold text-slate-400 dark:text-slate-500 leading-none" style={{ fontSize: '6.5px' }}>
                                جملة: {Number(prod.wholesalePrice || 0).toLocaleString('en-US', {maximumFractionDigits: 2})}
                              </span>
                            )}
                          </div>
                        )}
                      </div>
                      
                      <div className="flex flex-col items-center justify-center text-center">
                        <span className="text-[8px] font-bold text-slate-400">الكارتون</span>
                        <div className="flex flex-col items-center">
                          {priceStatus.hasCurrentModeChange && priceStatus.prevCartonPrice ? (
                            <span className="line-through text-slate-400 dark:text-slate-500 text-[8.5px] font-bold mt-0.5">
                              {Number(priceStatus.prevCartonPrice).toLocaleString('en-US', {maximumFractionDigits: 2})}
                            </span>
                          ) : null}
                          {activeMatchedDiscount ? (() => {
                            const currentModeUnitPrice = priceMode === 'retail' ? (prod.retailPrice || 0) : (prod.wholesalePrice || 0);
                            const upc = Number(prod.cartonQuantity) || 1;
                            const discountedPiece = calculateDiscountedPiecePrice(currentModeUnitPrice, activeMatchedDiscount.discountPercent);
                            return (
                              <>
                                <span className="line-through text-slate-400 dark:text-slate-500 text-[8.5px] font-bold mt-0.5">
                                  {Number(currentModeUnitPrice * upc).toLocaleString('en-US', {maximumFractionDigits: 2})}
                                </span>
                                <span className="font-black text-indigo-600 dark:text-indigo-400 text-sm sm:text-base">
                                  {Number(discountedPiece * upc).toLocaleString('en-US', {maximumFractionDigits: 2})}
                                </span>
                              </>
                            );
                          })() : (
                            <span className="font-black text-indigo-600 dark:text-indigo-400 text-sm sm:text-base mt-0.5">
                              {Number((priceMode === 'retail' ? (prod.retailPrice || 0) : (prod.wholesalePrice || 0)) * (Number(prod.cartonQuantity) || 1)).toLocaleString('en-US', {maximumFractionDigits: 2})}
                            </span>
                          )}
                          {priceMode === 'retail' && (
                            <span className="text-[6.5px] font-extrabold text-slate-400 dark:text-slate-500 leading-none" style={{ fontSize: '6.5px' }}>
                              جملة: {(Number(prod.wholesalePrice || 0) * (Number(prod.cartonQuantity) || 1)).toLocaleString('en-US', {maximumFractionDigits: 2})}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  )}
                  
                  {/* Quick Add Section - Hidden for mohammedsauce */}
                  {!isEditing && showQuickAdd && !isSauceUser && (
                    <div className="mt-1 flex flex-col gap-1 w-full">
                      {(() => {
                        const { totalUnits: cardTotalUnits, unitsPerCarton } = getProductLiveStock(prod);
                        const cardQtyVal = parseInt(selectedQuantities[prod.id] || '0', 10);
                        const cardMode = entryModes[prod.id] || 'piece';
                        const cardReqPieces = cardMode === 'carton' ? (cardQtyVal * unitsPerCarton) : cardQtyVal;
                        const effectiveCardUnits = prod.isAvailable === false ? 0 : cardTotalUnits;
                        const isCardOversold = cardQtyVal > 0 && cardReqPieces > effectiveCardUnits;
                        const upc = Number(prod.cartonQuantity || unitsPerCarton) || 12;
                        const draftCartonsNum = Math.max(0, parseInt(draftCartons || '0', 10) || 0);
                        const draftPiecesNum = Math.max(0, parseInt(draftPieces || '0', 10) || 0);
                        const draftTotalPieces = (draftCartonsNum * upc) + draftPiecesNum;
                        const isDraftOversold = addingQuantityId === prod.id && draftTotalPieces > 0 && draftTotalPieces > effectiveCardUnits;

                        return addingQuantityId === prod.id ? (
                          <div
                            onClick={(e) => e.stopPropagation()}
                            className={`w-full rounded-xl p-2 border shadow-xs transition-colors ${
                              isDraftOversold
                                ? 'bg-rose-50/90 dark:bg-rose-950/40 border-rose-300 dark:border-rose-700'
                                : 'bg-emerald-50/75 dark:bg-slate-800/90 border-emerald-200 dark:border-emerald-700/60'
                            }`}
                          >
                            {/* Two adjacent boxes: Carton (right in RTL) & Piece (left in RTL), with default 0 below */}
                            <div className="grid grid-cols-2 gap-1.5">
                              <div className="flex flex-col items-center gap-1">
                                <label className="text-[11px] font-black text-slate-600 dark:text-slate-300 select-none">
                                  كارتون
                                </label>
                                <input
                                  type="text"
                                  inputMode="numeric"
                                  pattern="[0-9]*"
                                  placeholder="0"
                                  value={draftCartons}
                                  onFocus={(e) => {
                                    if (e.target.value === '0') setDraftCartons('');
                                    else e.target.select();
                                  }}
                                  onBlur={() => {
                                    if (draftCartons.trim() === '') setDraftCartons('0');
                                  }}
                                  onChange={(e) =>
                                    setDraftCartons(
                                      e.target.value
                                        .replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d).toString())
                                        .replace(/[^0-9]/g, '')
                                    )
                                  }
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                      e.preventDefault();
                                      e.stopPropagation();
                                      saveQuantityEditor(prod, effectiveCardUnits);
                                    }
                                  }}
                                  className={`w-full h-9 px-1.5 rounded-lg border-2 bg-white dark:bg-slate-900 text-slate-900 dark:text-white text-sm font-black text-center focus:outline-none transition-all ${
                                    isDraftOversold
                                      ? 'border-rose-500 focus:ring-2 focus:ring-rose-500/40'
                                      : 'border-slate-700/80 dark:border-slate-500 focus:border-emerald-600 focus:ring-2 focus:ring-emerald-500/30'
                                  }`}
                                  autoFocus
                                />
                              </div>

                              <div className="flex flex-col items-center gap-1">
                                <label className="text-[11px] font-black text-slate-600 dark:text-slate-300 select-none">
                                  قطعة
                                </label>
                                <input
                                  type="text"
                                  inputMode="numeric"
                                  pattern="[0-9]*"
                                  placeholder="0"
                                  value={draftPieces}
                                  onFocus={(e) => {
                                    if (e.target.value === '0') setDraftPieces('');
                                    else e.target.select();
                                  }}
                                  onBlur={() => {
                                    if (draftPieces.trim() === '') setDraftPieces('0');
                                  }}
                                  onChange={(e) =>
                                    setDraftPieces(
                                      e.target.value
                                        .replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d).toString())
                                        .replace(/[^0-9]/g, '')
                                    )
                                  }
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                      e.preventDefault();
                                      e.stopPropagation();
                                      saveQuantityEditor(prod, effectiveCardUnits);
                                    }
                                  }}
                                  className={`w-full h-9 px-1.5 rounded-lg border-2 bg-white dark:bg-slate-900 text-slate-900 dark:text-white text-sm font-black text-center focus:outline-none transition-all ${
                                    isDraftOversold
                                      ? 'border-rose-500 focus:ring-2 focus:ring-rose-500/40'
                                      : 'border-slate-700/80 dark:border-slate-500 focus:border-emerald-600 focus:ring-2 focus:ring-emerald-500/30'
                                  }`}
                                />
                              </div>
                            </div>

                            {draftTotalPieces > 0 && !isDraftOversold && (() => {
                              const draftMatchedDisc = findMatchingDiscountPromotion(discountPromotions, prod.productCode, prod.productName, draftTotalPieces, priceMode);
                              const draftBaseUnitPrice = priceMode === 'retail' ? (prod.retailPrice || 0) : (prod.wholesalePrice || 0);
                              const draftDiscPrice = draftMatchedDisc
                                ? calculateDiscountedPiecePrice(draftBaseUnitPrice, draftMatchedDisc.discountPercent)
                                : null;
                              return (
                                <div className="mt-1.5 flex flex-col items-center gap-0.5 text-[10px] font-black text-emerald-700 dark:text-emerald-300 text-center">
                                  <span>الإجمالي: {draftTotalPieces} قطعة</span>
                                  {draftMatchedDisc && draftDiscPrice !== null && (
                                    <span className={`px-1.5 py-0.5 rounded text-white text-[9px] ${
                                      priceMode === 'wholesale' ? 'bg-purple-600' : 'bg-teal-600'
                                    }`}>
                                      🏷️ خصم {priceMode === 'wholesale' ? 'جملة' : 'مفرد'} {draftMatchedDisc.discountPercent}% — سعر القطعة: {draftDiscPrice.toLocaleString('en-US', {maximumFractionDigits: 2})} د.ع
                                    </span>
                                  )}
                                </div>
                              );
                            })()}

                            {/* Inline error message & delete option if oversold */}
                            {isDraftOversold && (
                              <div className="mt-1.5 flex flex-col gap-1">
                                <div className="p-1 text-[9px] font-black text-rose-700 bg-rose-100 dark:bg-rose-950/80 dark:text-rose-300 rounded border border-rose-300 dark:border-rose-800 text-center flex items-center justify-center gap-1">
                                  <AlertTriangle className="w-3 h-3 text-rose-600 shrink-0" />
                                  <span>
                                    {prod.isAvailable === false
                                      ? 'الصنف غير متوفر حالياً بالمخزن'
                                      : `تجاوز المخزون المتاح (${effectiveCardUnits} قطعة)`}
                                  </span>
                                </div>
                                {selectedQuantities[prod.id] && (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      handleUpdateQuantity(prod.id, '');
                                      setAddingQuantityId(null);
                                    }}
                                    className="w-full py-1 px-2 bg-rose-600 hover:bg-rose-500 text-white rounded-lg text-[10px] font-black flex items-center justify-center gap-1 cursor-pointer"
                                  >
                                    <Trash2 className="w-3 h-3" />
                                    <span>مسح من الفاتورة</span>
                                  </button>
                                )}
                              </div>
                            )}

                            {/* Cancel & Save buttons */}
                            <div className="grid grid-cols-2 gap-1.5 mt-2">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setAddingQuantityId(null);
                                }}
                                className="w-full py-1.5 rounded-lg text-xs font-black bg-slate-200 hover:bg-slate-300 dark:bg-slate-700 dark:hover:bg-slate-600 text-slate-800 dark:text-slate-100 transition-all cursor-pointer"
                              >
                                إلغاء
                              </button>
                              <button
                                type="button"
                                disabled={isDraftOversold}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  saveQuantityEditor(prod, effectiveCardUnits);
                                }}
                                className={`w-full py-1.5 rounded-lg text-xs font-black transition-all shadow-sm ${
                                  isDraftOversold
                                    ? 'bg-slate-300 dark:bg-slate-700 text-slate-500 dark:text-slate-400 cursor-not-allowed opacity-70'
                                    : 'bg-emerald-600 hover:bg-emerald-500 active:scale-95 text-white cursor-pointer'
                                }`}
                              >
                                حفظ
                              </button>
                            </div>
                          </div>
                        ) : selectedQuantities[prod.id] ? (
                          <div className="flex flex-col gap-1 w-full">
                            <div 
                              className={`flex items-center justify-between w-full p-1.5 rounded-lg cursor-pointer border ${
                                isCardOversold 
                                  ? 'bg-rose-100 dark:bg-rose-950/50 border-rose-500 text-rose-800 dark:text-rose-200' 
                                  : 'bg-emerald-200/75 dark:bg-emerald-800/50 border-emerald-500 text-emerald-900 dark:text-emerald-200'
                              }`}
                              onClick={(e) => {
                                e.stopPropagation();
                                openQuantityEditor(prod);
                              }}
                            >
                              <span className="text-[10px] font-bold">
                                {(() => {
                                  if (cardMode === 'carton') {
                                    return `تم ادخال ${cardQtyVal} كارتون | ${cardQtyVal * upc} قطع`;
                                  }
                                  const splitCartons = Math.floor(cardQtyVal / upc);
                                  const splitPieces = cardQtyVal % upc;
                                  if (splitCartons > 0 && splitPieces > 0) {
                                    return `تم ادخال ${splitCartons} كارتون و ${splitPieces} قطعة (${cardQtyVal} قطع)`;
                                  }
                                  if (splitCartons > 0 && splitPieces === 0) {
                                    return `تم ادخال ${splitCartons} كارتون | ${cardQtyVal} قطع`;
                                  }
                                  return `تم ادخال ${cardQtyVal} قطع`;
                                })()}
                                {isCardOversold && (prod.isAvailable === false ? ' (غير متوفر ⚠️)' : ' (يتجاوز المخزون ⚠️)')}
                              </span>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleUpdateQuantity(prod.id, '');
                                }}
                                className="text-slate-600 hover:text-red-600 transition-colors p-0.5"
                                title="مسح من الفاتورة"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            </div>
                            {isCardOversold && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleUpdateQuantity(prod.id, '');
                                }}
                                className="w-full py-1.5 px-2 bg-rose-600 hover:bg-rose-500 active:scale-95 text-white rounded-lg font-black text-[10px] flex items-center justify-center gap-1 shadow-sm cursor-pointer transition-all"
                              >
                                <Trash2 className="w-3 h-3" />
                                <span>مسح من الفاتورة</span>
                              </button>
                            )}
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              openQuantityEditor(prod);
                            }}
                            className="w-full py-1.5 px-2 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 border border-slate-300 dark:border-slate-700 rounded-md flex items-center justify-center gap-1.5 text-slate-600 dark:text-slate-300 transition-colors relative cursor-pointer"
                          >
                            <Plus className="w-4 h-4" />
                            <span className="text-[10px] font-bold">إضافة</span>
                            {totalUnits < (5 * unitsPerCarton) && (
                              <span title="الكمية قاربت على النفاد بالمخزن" className="absolute left-2">
                                <AlertTriangle className="w-3.5 h-3.5 text-amber-500" />
                              </span>
                            )}
                          </button>
                        );
                      })()}
                    </div>
                  )}

                  {/* Expanded Details Section */}
                  {(expandedId === prod.id || isEditing) && (
                    <div className={`mt-2 pt-2 border-t ${isDarkMode ? 'border-slate-800' : 'border-slate-200'} flex flex-col gap-2 animate-in slide-in-from-top-1 fade-in duration-200`}>
                      {isEditing ? (
                        <>
                        <div className="flex flex-col gap-2 w-full">
                          <label className="text-[9px] font-bold text-slate-400">صورة المنتج (رابط أو رفع)</label>
                          <div className="flex items-center gap-1.5">
                            <input
                              type="text"
                              value={editImageUrl}
                              onChange={(e) => setEditImageUrl(e.target.value)}
                              onKeyDown={handleKeyDown}
                              className="flex-1 px-2 py-1.5 text-[10px] rounded border border-emerald-500 bg-slate-800 text-white text-right"
                              placeholder="رابط الصورة (URL)"
                            />
                            <label className="cursor-pointer px-2 py-1.5 bg-slate-700 hover:bg-slate-600 rounded border border-slate-600 flex items-center justify-center transition-colors" title="رفع من الجهاز">
                              <ImagePlus className="w-3.5 h-3.5 text-emerald-400" />
                              <input
                                type="file"
                                accept="image/*"
                                className="hidden"
                                onChange={handleImageUpload}
                              />
                            </label>
                            <label className="cursor-pointer px-2 py-1.5 bg-slate-700 hover:bg-slate-600 rounded border border-slate-600 flex items-center justify-center transition-colors" title="التقاط بالكاميرا">
                              <Camera className="w-3.5 h-3.5 text-amber-400" />
                              <input
                                type="file"
                                accept="image/*"
                                capture="environment"
                                className="hidden"
                                onChange={handleImageUpload}
                              />
                            </label>
                          </div>
                          {editImageUrl && (
                            <img src={editImageUrl} alt="Preview" loading="lazy" decoding="async" className="w-16 h-16 object-contain mx-auto mt-1 rounded border border-slate-700 bg-white" />
                          )}
                        </div>
                        
                        <div className="flex items-center justify-between p-2 rounded-md border border-slate-700 bg-slate-800/50 mt-1">
                          <span className="text-[10px] font-bold text-white">حالة المنتج</span>
                          <button
                            type="button"
                            onClick={() => setEditIsAvailable(!editIsAvailable)}
                            className={`relative inline-flex h-5 w-10 shrink-0 cursor-pointer items-center justify-center rounded-full transition-colors focus:outline-none focus:ring-2 focus:ring-emerald-500 focus:ring-offset-2 focus:ring-offset-slate-900 ${
                              editIsAvailable ? 'bg-emerald-500' : 'bg-slate-600'
                            }`}
                          >
                            <span
                              className={`pointer-events-none inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out ${
                                editIsAvailable ? '-translate-x-2' : 'translate-x-2'
                              }`}
                            />
                          </button>
                        </div>
                        </>
                      ) : null}
                    </div>
                  )}

                </div>
              );
            })}
          </div>
        )}

        {/* Footer Summary */}
        <div className={`mt-6 p-4 rounded-xl border flex items-center justify-between text-xs font-bold ${
          isDarkMode ? 'bg-slate-900 border-slate-800 text-slate-400' : 'bg-slate-50 border-slate-200 text-slate-600'
        }`}>
          <span>إجمالي المنتجات: <strong className="text-emerald-500">{filteredProducts.length}</strong></span>
          {isAdmin && !isRafat && (
            <span className="text-amber-500 dark:text-amber-400">✨ يمكنك تعديل أي منتج بالضغط على أيقونة التعديل</span>
          )}
        </div>
      </div>

      {showImageUploadModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-in fade-in duration-200" onClick={() => setShowImageUploadModal(false)}>
          <div className={`w-full max-w-sm p-6 rounded-2xl shadow-2xl border ${isDarkMode ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-200'}`} onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-4">
              <h3 className={`font-black text-lg ${isDarkMode ? 'text-white' : 'text-slate-900'}`}>إضافة صورة لمنتج</h3>
              <button onClick={() => setShowImageUploadModal(false)} className="p-1 rounded-lg hover:bg-slate-200 dark:hover:bg-slate-800 transition-colors">
                <X className="w-5 h-5 text-slate-500" />
              </button>
            </div>
            
            {imageUploadError && (
              <div className="mb-4 p-3 bg-red-500/20 border border-red-500/50 rounded-xl text-red-500 text-xs font-bold">
                {imageUploadError}
              </div>
            )}

            <div className="space-y-4">
              <div>
                <label className={`block text-xs font-bold mb-1.5 ${isDarkMode ? 'text-slate-400' : 'text-slate-600'}`}>كود المنتج</label>
                <input
                  type="text"
                  value={imageUploadCode}
                  onChange={(e) => setImageUploadCode(e.target.value)}
                  className={`w-full px-3 py-2 rounded-xl border text-sm font-bold text-center ${isDarkMode ? 'bg-slate-800 border-slate-700 text-white focus:border-emerald-500' : 'bg-slate-50 border-slate-300 text-slate-900 focus:border-emerald-500'} focus:outline-none focus:ring-1 focus:ring-emerald-500 transition-all`}
                  placeholder="مثال: PRD-1234"
                  dir="ltr"
                />
              </div>

              <div>
                <label className={`block text-xs font-bold mb-1.5 ${isDarkMode ? 'text-slate-400' : 'text-slate-600'}`}>صورة المنتج</label>
                <div className="flex flex-col items-center gap-3">
                  {imageUploadBase64 ? (
                    <div className="relative">
                      <img src={imageUploadBase64} alt="Preview" loading="lazy" decoding="async" className="w-32 h-32 object-contain rounded-xl border border-slate-300 dark:border-slate-700 bg-white" />
                      <button onClick={() => setImageUploadBase64('')} className="absolute -top-2 -right-2 p-1 bg-rose-500 text-white rounded-full shadow-lg hover:bg-rose-600">
                        <X className="w-3 h-3" />
                      </button>
                    </div>
                  ) : (
                    <label className={`w-full flex flex-col items-center justify-center p-6 border-2 border-dashed rounded-xl cursor-pointer transition-colors ${isDarkMode ? 'border-slate-700 hover:border-emerald-500 bg-slate-800/50 hover:bg-slate-800' : 'border-slate-300 hover:border-emerald-500 bg-slate-50 hover:bg-emerald-50/50'}`}>
                      <ImagePlus className={`w-8 h-8 mb-2 ${isDarkMode ? 'text-slate-500' : 'text-slate-400'}`} />
                      <span className={`text-xs font-bold ${isDarkMode ? 'text-slate-400' : 'text-slate-500'}`}>اضغط لاختيار صورة</span>
                      <input type="file" accept="image/*" className="hidden" onChange={handleStandaloneImageUpload} />
                    </label>
                  )}
                </div>
              </div>

              <button
                onClick={handleStandaloneImageSubmit}
                disabled={isStandaloneUploading}
                className="w-full py-3 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white rounded-xl font-black text-sm shadow-lg shadow-emerald-900/20 transition-all active:scale-[0.98] flex items-center justify-center gap-2 cursor-pointer"
              >
                {isStandaloneUploading ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>جاري الحفظ في Firebase...</span>
                  </>
                ) : (
                  <span>حفظ الصورة</span>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Live Invoice Preview & Edit Modal (triggered from Current Weight / Current Total Amount) */}
      {showQuickAdd && showLiveInvoiceModal && (
        <div
          className="fixed inset-0 z-[120] bg-black/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-3 animate-in fade-in duration-150"
          onClick={() => setShowLiveInvoiceModal(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            dir="rtl"
            className={`w-full max-w-lg max-h-[92vh] rounded-t-2xl sm:rounded-2xl shadow-2xl border flex flex-col overflow-hidden ${
              isDarkMode ? 'bg-slate-900 border-slate-700 text-white' : 'bg-slate-50 border-slate-200 text-slate-900'
            }`}
          >
            {/* Compact top bar */}
            <div className={`px-3 py-2 border-b flex items-center justify-between gap-2 shrink-0 ${
              isDarkMode ? 'bg-slate-950/70 border-slate-800' : 'bg-white border-slate-200'
            }`}>
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="font-black text-xs truncate">
                  {customerName.trim() ? `فاتورة: ${customerName.trim()}` : 'الفاتورة الحالية (معاينة لحظية)'}
                </span>
                <span className={`px-1.5 py-0.5 rounded-full text-[9px] font-black shrink-0 ${
                  priceMode === 'wholesale'
                    ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                    : 'bg-blue-100 text-blue-800 dark:bg-blue-950/60 dark:text-blue-300'
                }`}>
                  {priceMode === 'wholesale' ? 'جملة' : 'مفرد'}
                </span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <span className="text-[11px] font-black text-slate-600 dark:text-slate-300">
                  المواد المختارة ({liveInvoiceItems.length})
                </span>
                <button
                  type="button"
                  onClick={() => setShowLiveInvoiceModal(false)}
                  className="text-[11px] font-bold text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 transition-colors cursor-pointer"
                >
                  رجوع
                </button>
              </div>
            </div>

            {/* Scrollable Items List */}
            <div className="p-2 space-y-1.5 overflow-y-auto flex-1">
              {liveInvoiceItems.length === 0 ? (
                <div className={`rounded-xl border p-4 text-center space-y-1.5 ${
                  isDarkMode ? 'bg-slate-950 border-slate-800 text-slate-400' : 'bg-white border-slate-200 text-slate-500'
                }`}>
                  <ShoppingCart className="w-7 h-7 mx-auto opacity-30" />
                  <p className="text-xs font-bold">لا توجد مواد مضافة في الفاتورة حتى الآن.</p>
                  <p className="text-[10px]">اضغط خارج النافذة للعودة إلى قائمة المنتجات وإضافة المواد.</p>
                </div>
              ) : (
                <div className={`rounded-xl border divide-y shadow-xs overflow-hidden ${
                  isDarkMode ? 'bg-slate-950 border-slate-800 divide-slate-800' : 'bg-white border-slate-200 divide-slate-100'
                }`}>
                  {liveInvoiceItems.map(item => {
                    return (
                      <div
                        key={item.prodId}
                        className={`px-2 py-1 transition-colors flex items-center gap-2 ${
                          item.isOversold ? (isDarkMode ? 'bg-rose-950/30' : 'bg-rose-50/70') : ''
                        }`}
                      >
                        {/* Product Thumbnail in Invoice Cart */}
                        {item.imageUrl && failedImageUrls[item.prodId] !== item.imageUrl ? (
                          <img
                            src={item.imageUrl}
                            alt={item.productName}
                            loading="lazy"
                            decoding="async"
                            onError={() => setFailedImageUrls(prev => ({ ...prev, [item.prodId]: item.imageUrl }))}
                            className="w-9 h-9 rounded-lg object-contain bg-white border border-slate-200 dark:border-slate-700 p-0.5 shrink-0 shadow-2xs"
                          />
                        ) : (
                          <div className={`w-9 h-9 rounded-lg flex items-center justify-center text-white font-black text-sm shrink-0 border border-slate-200/40 dark:border-slate-700 select-none ${getAvatarProps(item.productName).colorClass}`}>
                            {getAvatarProps(item.productName).initial}
                          </div>
                        )}

                        <div className="min-w-0 flex-1">
                          {/* Top row: Product Name + Pieces indicator on right, Trash button on left */}
                          <div className="flex items-center justify-between gap-1.5 leading-tight">
                            <div className="min-w-0 flex-1 text-right truncate">
                              <span className="text-xs font-black text-slate-900 dark:text-white">
                                {item.productName}
                              </span>
                              <span className="text-[10.5px] font-bold text-slate-400 dark:text-slate-500 mr-1">
                                · قطعة
                              </span>
                              {item.totalPieces >= item.cartonQuantity && item.cartonQuantity > 1 && (
                                <span className="text-[10px] font-bold text-emerald-600 dark:text-emerald-400 mr-1">
                                  ({Math.floor(item.totalPieces / item.cartonQuantity)} ك
                                  {item.totalPieces % item.cartonQuantity > 0 ? ` + ${item.totalPieces % item.cartonQuantity} ق` : ''})
                                </span>
                              )}
                            </div>

                            <button
                              type="button"
                              onClick={() => handleUpdateQuantity(item.prodId, '')}
                              className="p-0.5 text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 transition-colors cursor-pointer shrink-0"
                              title="حذف من الفاتورة"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>

                          {/* Warning badge if oversold / removed from inventory */}
                          {item.isOversold && (
                            <div className="mt-0.5 text-[10px] font-black text-rose-600 dark:text-rose-400 flex items-center gap-1 leading-tight">
                              <AlertTriangle className="w-3 h-3 shrink-0" />
                              <span className="truncate">
                                {!item.existsInInventory
                                  ? 'اختفى من الجرد — يرجى حذفه'
                                  : item.isUnavailable
                                  ? 'غير متوفر حالياً بالمخزن'
                                  : `يتجاوز المتوفر (المتاح: ${item.availableUnits} قطعة)`}
                              </span>
                            </div>
                          )}

                        {/* Bottom row: [-] [qty in pieces] [+]  |  Piece Price Pill  |  Line Total */}
                        <div className="mt-0.5 flex items-center justify-between gap-1.5">
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => {
                                if (item.totalPieces > 1) {
                                  handleUpdateModalPieces(item.prodId, item.totalPieces - 1);
                                } else {
                                  handleUpdateQuantity(item.prodId, '');
                                }
                              }}
                              className={`w-6 h-6 rounded-md border flex items-center justify-center transition-all cursor-pointer active:scale-95 ${
                                isDarkMode
                                  ? 'bg-slate-900 border-slate-700 hover:bg-slate-800 text-slate-200'
                                  : 'bg-white border-slate-200 hover:bg-slate-100 text-slate-700'
                              }`}
                              title="إنقاص قطعة"
                            >
                              <Minus className="w-3 h-3" />
                            </button>

                            <input
                              type="text"
                              inputMode="numeric"
                              pattern="[0-9]*"
                              value={draftModalQty?.prodId === item.prodId ? draftModalQty.value : String(item.totalPieces)}
                              onFocus={(e) => {
                                setDraftModalQty({ prodId: item.prodId, value: String(item.totalPieces) });
                                e.target.select();
                              }}
                              onChange={(e) => {
                                const clean = e.target.value
                                  .replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d).toString())
                                  .replace(/[^0-9]/g, '');
                                setDraftModalQty({ prodId: item.prodId, value: clean });
                                const num = parseInt(clean, 10);
                                if (!isNaN(num) && num > 0) {
                                  handleUpdateModalPieces(item.prodId, num);
                                }
                              }}
                              onBlur={() => {
                                const rawVal = draftModalQty?.prodId === item.prodId ? draftModalQty.value : '';
                                const num = parseInt(rawVal, 10);
                                if (draftModalQty?.prodId === item.prodId && (isNaN(num) || num <= 0)) {
                                  handleUpdateModalPieces(item.prodId, 1);
                                }
                                setDraftModalQty(null);
                              }}
                              className={`w-10 h-6 rounded-md border text-center text-xs font-black focus:outline-none focus:ring-2 focus:ring-emerald-500/40 ${
                                item.isOversold
                                  ? 'border-rose-400 bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-200'
                                  : isDarkMode
                                  ? 'bg-slate-900 border-slate-700 text-white'
                                  : 'bg-white border-slate-200 text-slate-900'
                              }`}
                            />

                            <button
                              type="button"
                              onClick={() => {
                                const nextPieces = item.totalPieces + 1;
                                if (nextPieces > item.availableUnits) {
                                  setUserMessage(`الكمية المطلوبة تتجاوز المخزون المتوفر للمنتج (${item.productName}).`);
                                  return;
                                }
                                handleUpdateModalPieces(item.prodId, nextPieces);
                              }}
                              disabled={!item.existsInInventory || item.isUnavailable || item.totalPieces >= item.availableUnits}
                              className={`w-6 h-6 rounded-md border flex items-center justify-center transition-all ${
                                !item.existsInInventory || item.isUnavailable || item.totalPieces >= item.availableUnits
                                  ? 'opacity-40 cursor-not-allowed bg-slate-100 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-400'
                                  : isDarkMode
                                  ? 'bg-slate-900 border-slate-700 hover:bg-slate-800 text-slate-200 cursor-pointer active:scale-95'
                                  : 'bg-white border-slate-200 hover:bg-slate-100 text-slate-700 cursor-pointer active:scale-95'
                              }`}
                              title="زيادة قطعة"
                            >
                              <Plus className="w-3 h-3" />
                            </button>
                          </div>

                          {/* Compact Piece Price Pill */}
                          <div className={`px-1.5 py-0.5 rounded-md text-[10px] font-black shrink-0 flex items-center gap-1 ${
                            item.discountPercent > 0
                              ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                              : isDarkMode ? 'bg-slate-800 text-slate-200' : 'bg-slate-100 text-slate-700'
                          }`}>
                            {item.discountPercent > 0 && (
                              <>
                                <span className="line-through opacity-60 text-[9px]">
                                  {item.originalUnitPiecePrice.toLocaleString()}
                                </span>
                                <span className="px-1 rounded bg-emerald-600 text-white text-[8.5px]">
                                  -{item.discountPercent}%
                                </span>
                              </>
                            )}
                            <span>{item.unitPiecePrice.toLocaleString()} د.ع</span>
                          </div>

                          {/* Line Total */}
                          <div className="text-xs font-black text-slate-900 dark:text-white whitespace-nowrap mr-auto">
                            {item.lineTotal.toLocaleString()} د.ع
                          </div>
                        </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Notes input */}
              <input
                type="text"
                value={liveInvoiceNotes}
                onChange={(e) => setLiveInvoiceNotes(e.target.value)}
                placeholder="ملاحظات الفاتورة (اختياري)..."
                className={`w-full px-2.5 py-1.5 rounded-lg border text-[11px] font-bold focus:outline-none focus:ring-2 focus:ring-emerald-500/40 ${
                  isDarkMode
                    ? 'bg-slate-950 border-slate-800 text-white placeholder-slate-500'
                    : 'bg-white border-slate-200 text-slate-900 placeholder-slate-400'
                }`}
              />
            </div>

            {/* Sticky Bottom Footer inside Modal */}
            <div className={`px-3.5 py-2.5 border-t flex items-center justify-between gap-2 shrink-0 ${
              isDarkMode ? 'bg-slate-950 border-slate-800' : 'bg-white border-slate-200'
            }`}>
              <div className="flex flex-col text-right">
                <span className="text-[10px] font-bold text-slate-500 dark:text-slate-400">
                  {liveInvoiceItems.length} مادة · نقدي · {currentInvoiceTotals.totalWeightKg.toLocaleString(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 2 })} كغم
                </span>
                <span className="text-sm font-black text-emerald-700 dark:text-emerald-400">
                  {currentInvoiceTotals.totalAmount.toLocaleString()} د.ع
                </span>
              </div>

              <button
                type="button"
                disabled={currentInvoiceTotals.cartItemCount === 0 || isSavingOrder}
                onClick={() => {
                  setShowLiveInvoiceModal(false);
                  prepareSave();
                }}
                className={`px-3.5 py-2 rounded-xl text-xs font-black shadow-md flex items-center gap-1.5 transition-all shrink-0 ${
                  currentInvoiceTotals.cartItemCount === 0 || isSavingOrder
                    ? 'bg-slate-300 dark:bg-slate-700 text-slate-500 dark:text-slate-400 cursor-not-allowed opacity-70'
                    : hasAnyOversoldProduct
                    ? 'bg-rose-600 hover:bg-rose-500 text-white cursor-pointer'
                    : 'bg-teal-700 hover:bg-teal-600 active:scale-95 text-white cursor-pointer'
                }`}
              >
                <Receipt className="w-4 h-4 shrink-0" />
                <span>{hasAnyOversoldProduct ? `مراجعة وحذف غير المتوفر (${cartStockIssues.length})` : 'حفظ ومعاينة الفاتورة'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Sticky Bottom Bar for Current Invoice Totals */}
      {showQuickAdd && (
        <div
          dir="rtl"
          className="fixed bottom-[56px] sm:bottom-0 left-0 right-0 z-40 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-t border-slate-200 dark:border-slate-800 shadow-[0_-6px_24px_rgba(15,23,42,0.10)] dark:shadow-[0_-6px_24px_rgba(0,0,0,0.45)] transition-all"
        >
          {/* Mobile Layout (< sm): Crisp single-row dock (Amount + Weight | Save Invoice | View Invoice) */}
          <div className="sm:hidden px-2 py-1.5">
            {hasAnyOversoldProduct && (
              <button
                type="button"
                onClick={() => focusProblematicProduct(cartStockIssues[0]?.prodId)}
                className="w-full pb-1 mb-1 border-b border-rose-200/70 dark:border-rose-900/50 text-[10.5px] font-bold text-rose-600 dark:text-rose-400 flex items-center justify-center gap-1 leading-tight cursor-pointer underline"
              >
                <AlertTriangle className="w-3 h-3 shrink-0" />
                <span>الانتقال للمنتج غير المتوفر ({cartStockIssues.length})</span>
              </button>
            )}

            <div className="flex items-center justify-between gap-1.5">
              {/* Right side: Amount & Weight summary (clickable to open invoice) */}
              <button
                type="button"
                onClick={() => setShowLiveInvoiceModal(true)}
                title="تفاصيل المبلغ والوزن للفاتورة الحالية"
                className="min-w-0 flex-1 flex flex-col justify-center gap-0.5 text-right rounded-lg px-1 py-0.5 hover:bg-slate-100/80 dark:hover:bg-slate-800/60 active:opacity-80 cursor-pointer"
              >
                <div className="flex items-baseline gap-1 min-w-0 leading-tight">
                  <span className="text-[10px] font-bold text-slate-500 dark:text-slate-400 shrink-0">المبلغ:</span>
                  <span className="text-[12.5px] font-extrabold text-emerald-700 dark:text-emerald-400 tabular-nums truncate">
                    {currentInvoiceTotals.totalAmount.toLocaleString()}
                  </span>
                  <span className="text-[9.5px] font-semibold text-slate-500 dark:text-slate-400 shrink-0">د.ع</span>
                </div>
                <div className="flex items-baseline gap-1 min-w-0 leading-tight">
                  <span className="text-[10px] font-bold text-slate-500 dark:text-slate-400 shrink-0">الوزن:</span>
                  <span className="text-[11px] font-bold text-slate-900 dark:text-slate-100 tabular-nums truncate">
                    {currentInvoiceTotals.totalWeightKg.toLocaleString(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 2 })}
                  </span>
                  <span className="text-[9.5px] font-semibold text-slate-500 dark:text-slate-400 shrink-0">
                    كغم{currentInvoiceTotals.totalWeightKg >= 1000 ? ` (${(currentInvoiceTotals.totalWeightKg / 1000).toFixed(0)} طن)` : ''}
                  </span>
                </div>
              </button>

              {/* Left side: Save Invoice + View Invoice in one row */}
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={prepareSave}
                  disabled={currentInvoiceTotals.cartItemCount === 0 || isSavingOrder}
                  className={`h-10 px-2.5 rounded-lg text-[11.5px] font-extrabold flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 transition-all ${
                    currentInvoiceTotals.cartItemCount === 0 || isSavingOrder
                      ? 'bg-slate-300 dark:bg-slate-800 text-slate-500 dark:text-slate-500 cursor-not-allowed'
                      : hasAnyOversoldProduct
                      ? 'bg-rose-600 hover:bg-rose-500 active:scale-[0.98] text-white cursor-pointer'
                      : 'bg-emerald-600 hover:bg-emerald-500 active:scale-[0.98] text-white shadow-sm shadow-emerald-600/20 cursor-pointer'
                  }`}
                  title={hasAnyOversoldProduct ? "اضغط للانتقال إلى الصنف المتجاوز للمخزون أو المنتهي من الجرد" : "معاينة وحفظ الفاتورة"}
                >
                  <span>
                    {hasAnyOversoldProduct ? `مراجعة (${cartStockIssues.length})` : 'حفظ الفاتورة'}
                  </span>
                  {!hasAnyOversoldProduct && (
                    <span
                      className={`px-1.5 py-0.5 rounded text-[10px] font-extrabold tabular-nums leading-none ${
                        currentInvoiceTotals.cartItemCount === 0 || isSavingOrder
                          ? 'bg-slate-400/30 dark:bg-slate-700'
                          : 'bg-emerald-800/50'
                      }`}
                    >
                      {currentInvoiceTotals.cartItemCount}
                    </span>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => setShowLiveInvoiceModal(true)}
                  title="اضغط لعرض وتعديل الفاتورة الحالية"
                  className="h-10 px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 hover:bg-slate-100 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 font-bold text-[11px] flex items-center justify-center gap-1 whitespace-nowrap shrink-0 transition-all active:scale-[0.98] cursor-pointer"
                >
                  <Receipt className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  <span>عرض الفاتورة</span>
                </button>
              </div>
            </div>
          </div>

          {/* Tablet / Desktop Layout (sm+): Single-row horizontal dock */}
          <div className="hidden sm:flex max-w-7xl mx-auto px-6 py-2.5 items-center justify-between gap-4">
            {/* Right side: Save Invoice Quick Button */}
            <div className="flex flex-col items-start gap-1 shrink-0">
              <button
                type="button"
                onClick={prepareSave}
                disabled={currentInvoiceTotals.cartItemCount === 0 || isSavingOrder}
                className={`min-h-[44px] px-6 py-2.5 rounded-xl text-sm font-black shadow-md flex items-center gap-2 whitespace-nowrap transition-all ${
                  currentInvoiceTotals.cartItemCount === 0 || isSavingOrder
                    ? 'bg-slate-400 dark:bg-slate-700 text-slate-100 dark:text-slate-400 cursor-not-allowed opacity-80'
                    : hasAnyOversoldProduct
                    ? 'bg-rose-600 hover:bg-rose-500 active:scale-95 text-white shadow-rose-600/30 cursor-pointer'
                    : 'bg-emerald-600 hover:bg-emerald-500 active:scale-95 text-white shadow-emerald-600/20 cursor-pointer'
                }`}
                title={hasAnyOversoldProduct ? "اضغط للانتقال إلى الصنف المتجاوز للمخزون أو المنتهي من الجرد" : "معاينة وحفظ الفاتورة"}
              >
                <span>{hasAnyOversoldProduct ? `مراجعة غير المتوفر (${cartStockIssues.length})` : 'حفظ الفاتورة'}</span>
                <span className={`px-2 py-0.5 rounded-lg text-[11px] font-black tabular-nums ${hasAnyOversoldProduct ? 'bg-rose-800/70' : 'bg-emerald-700/60'}`}>
                  {currentInvoiceTotals.cartItemCount}
                </span>
              </button>
              {hasAnyOversoldProduct && (
                <button
                  type="button"
                  onClick={() => focusProblematicProduct(cartStockIssues[0]?.prodId)}
                  className="text-xs font-black text-rose-600 dark:text-rose-400 flex items-center gap-1 cursor-pointer underline"
                >
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                  <span>الانتقال للمنتج غير المتوفر</span>
                </button>
              )}
            </div>

            {/* Center: View Invoice Button */}
            <button
              type="button"
              onClick={() => setShowLiveInvoiceModal(true)}
              title="اضغط لعرض وتعديل الفاتورة الحالية"
              className="min-h-[44px] px-6 py-2.5 rounded-xl border border-emerald-500/40 dark:border-emerald-500/50 bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-950/50 dark:hover:bg-emerald-900/60 text-emerald-700 dark:text-emerald-300 font-black text-sm flex items-center justify-center gap-2 whitespace-nowrap shadow-xs transition-all active:scale-95 cursor-pointer"
            >
              <Receipt className="w-4 h-4 shrink-0" />
              <span>عرض الفاتورة</span>
            </button>

            {/* Left side: Weight & Amount Summary */}
            <button
              type="button"
              onClick={() => setShowLiveInvoiceModal(true)}
              title="تفاصيل الوزن والمبلغ للفاتورة الحالية"
              className="flex items-center gap-3.5 text-left cursor-pointer rounded-xl px-2 py-1.5 transition-all hover:bg-slate-100 dark:hover:bg-slate-800/80 active:scale-[0.98] shrink-0"
            >
              <div className="flex items-center justify-end gap-1.5 text-xs md:text-sm">
                <Scale className="w-4 h-4 text-purple-600 dark:text-purple-400 shrink-0" />
                <span className="text-slate-500 dark:text-slate-400 font-bold">الوزن:</span>
                <span className="font-black text-slate-900 dark:text-white tabular-nums">
                  {currentInvoiceTotals.totalWeightKg.toLocaleString(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 2 })}
                </span>
                <span className="text-xs font-bold text-slate-500">
                  كغم{currentInvoiceTotals.totalWeightKg >= 1000 ? ` (${(currentInvoiceTotals.totalWeightKg / 1000).toFixed(0)} طن)` : ''}
                </span>
              </div>
              <div className="flex items-center justify-end gap-1.5 text-xs md:text-sm">
                <Banknote className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                <span className="text-slate-500 dark:text-slate-400 font-bold">المبلغ:</span>
                <span className="font-black text-emerald-600 dark:text-emerald-400 tabular-nums">
                  {currentInvoiceTotals.totalAmount.toLocaleString()}
                </span>
                <span className="text-xs font-bold text-slate-500">د.ع</span>
              </div>
            </button>
          </div>
        </div>
      )}

      {/* 🏷️ Price Changes Comparison Modal */}
      {showPriceChangesModal && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5 animate-in fade-in" onClick={() => setShowPriceChangesModal(false)}>
          <div className={`w-full max-w-4xl max-h-[90vh] rounded-2xl border shadow-2xl flex flex-col overflow-hidden ${
            isDarkMode ? 'bg-slate-900 border-slate-700 text-white' : 'bg-white border-slate-200 text-slate-900'
          }`} onClick={(e) => e.stopPropagation()}>
            {/* Header */}
            <div className={`p-4 border-b flex items-center justify-between gap-3 ${
              isDarkMode ? 'bg-slate-950 border-slate-800' : 'bg-slate-100 border-slate-200'
            }`}>
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-amber-500/20 text-amber-500 flex items-center justify-center shrink-0">
                  <Tag className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base sm:text-lg font-black flex items-center gap-2">
                    <span>جدول مقارنة الأصناف التي تغيرت أسعارها</span>
                    <span className="px-2 py-0.5 rounded-full text-xs bg-amber-500/20 text-amber-600 dark:text-amber-400 font-bold border border-amber-500/30">
                      {priceChangedProducts.length} صنف
                    </span>
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 font-bold">
                    مقارنة تلقائية وفورية بين آخر سجل محفوظ والأسعار الحالية (مفرد، جملة، كارتون)
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setShowPriceChangesModal(false)}
                className="p-2 rounded-xl text-slate-400 hover:text-white hover:bg-slate-800 transition-all cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Content Table */}
            <div className="p-4 overflow-y-auto overflow-x-auto flex-1 space-y-3">
              {priceChangedProducts.length === 0 ? (
                <div className="text-center py-12">
                  <CheckCheck className="w-12 h-12 text-emerald-500 mx-auto mb-2 opacity-80" />
                  <p className="font-bold text-sm">لا توجد أصناف مسجل عليها تغيير في الأسعار حالياً.</p>
                  <p className="text-xs text-slate-500 mt-1">جميع الأسعار متطابقة مع السجل المرجعي.</p>
                </div>
              ) : (
                <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
                  <table className="w-full text-right border-collapse text-xs">
                    <thead>
                      <tr className={`border-b text-[11px] font-black ${
                        isDarkMode ? 'bg-slate-950 text-slate-300 border-slate-800' : 'bg-slate-100 text-slate-700 border-slate-300'
                      }`}>
                        <th className="p-2.5 text-center border-l border-slate-200 dark:border-slate-800 w-10">ت</th>
                        <th className="p-2.5 border-l border-slate-200 dark:border-slate-800">الصنف والمنتج</th>
                        <th className="p-2.5 text-center border-l border-slate-200 dark:border-slate-800 bg-amber-500/10 text-amber-700 dark:text-amber-300">
                          سعر المفرد (السابق ➔ الحالي)
                        </th>
                        <th className="p-2.5 text-center border-l border-slate-200 dark:border-slate-800 bg-indigo-500/10 text-indigo-700 dark:text-indigo-300">
                          سعر الجملة (السابق ➔ الحالي)
                        </th>
                        <th className="p-2.5 text-center border-l border-slate-200 dark:border-slate-800">
                          سعر الكارتون الحالي
                        </th>
                        {isAdmin && (
                          <th className="p-2.5 text-center">إجراء الاعتماد</th>
                        )}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                      {priceChangedProducts.map((p, idx) => {
                        const status = getPriceChangeStatus(p, priceMode);
                        return (
                          <tr 
                            key={p.id}
                            className={`transition-colors ${
                              isDarkMode ? 'hover:bg-slate-800/60' : 'hover:bg-slate-50'
                            }`}
                          >
                            <td className="p-2.5 text-center font-bold border-l border-slate-200 dark:border-slate-800 text-slate-400">
                              {idx + 1}
                            </td>
                            <td className="p-2.5 border-l border-slate-200 dark:border-slate-800 font-bold">
                              <div className="flex items-center gap-2">
                                <span className="px-1.5 py-0.5 rounded text-[9px] bg-slate-200 dark:bg-slate-800 font-mono">
                                  {p.productCode || 'PRD'}
                                </span>
                                <div>
                                  <div className="font-black text-xs sm:text-sm">{p.productName}</div>
                                  <div className="text-[10px] text-slate-500">{p.categoryName}</div>
                                </div>
                              </div>
                            </td>
                            <td className="p-2.5 text-center border-l border-slate-200 dark:border-slate-800">
                              {status.hasRetailChange ? (
                                <div className="flex flex-col items-center">
                                  <div className="flex items-center gap-1.5 text-xs font-black">
                                    <span className="line-through text-slate-400 dark:text-slate-500">
                                      {status.prevRetail.toLocaleString()}
                                    </span>
                                    <span className="text-slate-400">➔</span>
                                    <span className="text-emerald-500">
                                      {status.currentRetail.toLocaleString()} د.ع
                                    </span>
                                  </div>
                                  <span className={`text-[10px] font-black px-1.5 py-0.5 rounded mt-0.5 ${
                                    status.retailDiff > 0 ? 'bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300' : 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300'
                                  }`}>
                                    {status.retailDiff > 0 ? `▲ ارتفاع (+${status.retailDiff.toLocaleString()} د.ع)` : `▼ انخفاض (${status.retailDiff.toLocaleString()} د.ع)`}
                                  </span>
                                </div>
                              ) : (
                                <span className="text-slate-400 font-bold">
                                  ثابت ({status.currentRetail.toLocaleString()} د.ع)
                                </span>
                              )}
                            </td>
                            <td className="p-2.5 text-center border-l border-slate-200 dark:border-slate-800">
                              {status.hasWholesaleChange ? (
                                <div className="flex flex-col items-center">
                                  <div className="flex items-center gap-1.5 text-xs font-black">
                                    <span className="line-through text-slate-400 dark:text-slate-500">
                                      {status.prevWholesale.toLocaleString()}
                                    </span>
                                    <span className="text-slate-400">➔</span>
                                    <span className="text-indigo-500">
                                      {status.currentWholesale.toLocaleString()} د.ع
                                    </span>
                                  </div>
                                  <span className={`text-[10px] font-black px-1.5 py-0.5 rounded mt-0.5 ${
                                    status.wholesaleDiff > 0 ? 'bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300' : 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300'
                                  }`}>
                                    {status.wholesaleDiff > 0 ? `▲ ارتفاع (+${status.wholesaleDiff.toLocaleString()} د.ع)` : `▼ انخفاض (${status.wholesaleDiff.toLocaleString()} د.ع)`}
                                  </span>
                                </div>
                              ) : (
                                <span className="text-slate-400 font-bold">
                                  ثابت ({status.currentWholesale.toLocaleString()} د.ع)
                                </span>
                              )}
                            </td>
                            <td className="p-2.5 text-center border-l border-slate-200 dark:border-slate-800 font-black">
                              <span className="text-xs text-indigo-600 dark:text-indigo-400">
                                {status.currentCartonPrice.toLocaleString()} د.ع
                              </span>
                              <div className="text-[10px] text-slate-400">
                                ({status.cartonQty} قطعة)
                              </div>
                            </td>
                            {isAdmin && (
                              <td className="p-2.5 text-center">
                                <button
                                  type="button"
                                  onClick={async () => {
                                    setAcknowledgingPriceId(p.id);
                                    await acknowledgePriceChanges([p.id]);
                                    setAcknowledgingPriceId(null);
                                  }}
                                  disabled={acknowledgingPriceId === p.id}
                                  className="px-2.5 py-1 rounded-lg text-[10px] font-black bg-emerald-600 hover:bg-emerald-500 text-white transition-all cursor-pointer shadow-xs disabled:opacity-50"
                                  title="اعتماد السعر الحالي كمرجع لهذا الصنف وإزالة علامة التمييز"
                                >
                                  {acknowledgingPriceId === p.id ? 'جاري الاعتماد...' : 'اعتماد السعر'}
                                </button>
                              </td>
                            )}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* Footer */}
            <div className={`p-4 border-t flex flex-col sm:flex-row items-center justify-between gap-3 ${
              isDarkMode ? 'bg-slate-950 border-slate-800' : 'bg-slate-50 border-slate-200'
            }`}>
              <div className="text-xs text-slate-500 dark:text-slate-400 font-bold">
                إجمالي الأصناف التي رصد نظام المقارنة تغيراً في أسعارها: <span className="text-amber-500 font-black">{priceChangedProducts.length}</span> صنف
              </div>

              <div className="flex items-center gap-2 flex-wrap w-full sm:w-auto justify-end">
                {isAdmin && priceChangedProducts.length > 0 && (
                  <button
                    type="button"
                    onClick={async () => {
                      const confirmed = await showConfirm(
                        'هل أنت متأكد من اعتماد جميع الأسعار الحالية كمرجع أساسي جديد؟ سيؤدي ذلك لتحديث السجل المرجعي لكافة الأصناف.',
                        { title: 'اعتماد جميع الأسعار', confirmText: 'نعم، اعتماد الكل', cancelText: 'إلغاء' }
                      );
                      if (confirmed) {
                        await acknowledgePriceChanges();
                        setShowPriceChangesModal(false);
                      }
                    }}
                    className="px-4 py-2 rounded-xl text-xs font-black bg-emerald-600 hover:bg-emerald-500 text-white transition-all cursor-pointer shadow-md flex items-center gap-1.5"
                  >
                    <CheckCheck className="w-4 h-4" />
                    <span>اعتماد جميع الأسعار الحالية كمرجع</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => setShowPriceChangesModal(false)}
                  className="px-4 py-2 rounded-xl text-xs font-bold bg-slate-200 dark:bg-slate-800 hover:bg-slate-300 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 transition-all cursor-pointer"
                >
                  إغلاق
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Store Notifications Modal (إشعارات وسجل عمليات الجرد بالمخزن) */}
      <StoreNotificationsModal
        isOpen={showStoreNotificationsModal}
        onClose={handleCloseStoreNotifications}
        inventoryLogs={inventoryLogs}
        isDarkMode={isDarkMode}
        productsList={productsList}
        isSauceUser={isSauceUser}
        isAdmin={Boolean(isAdmin)}
        onDeleteLog={deleteInventoryLog}
        userLastReadTimestamp={userLastReadTimestamp}
        onMarkAllRead={markStoreNotificationsAsRead}
      />

      {/* Admin Forecast Link Banner */}
      {isAdmin && !isRafat && (
        <div
          className={`mt-8 p-4 sm:p-5 rounded-3xl border flex flex-col sm:flex-row items-center justify-between gap-4 shadow-md ${
            isDarkMode
              ? 'bg-slate-900/90 border-emerald-500/40 text-white'
              : 'bg-emerald-50/90 border-emerald-300 text-slate-900'
          }`}
          dir="rtl"
        >
          <div className="flex items-center gap-3">
            <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-emerald-600 to-teal-600 text-white flex items-center justify-center font-black shadow-md shrink-0">
              <TrendingUp className="w-6 h-6" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h4 className="font-black text-sm sm:text-base text-emerald-700 dark:text-emerald-300">
                  لوحة وجدول «فوركاست» (المنتجات الأكثر طلباً)
                </h4>
                <span className="px-2 py-0.5 rounded-lg text-[10px] font-black bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30">
                  صفحة جديدة للأدمن 🔒
                </span>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 font-bold mt-0.5">
                تم تحويل جدول تحليل المبيعات والطلب الأسبوعي بالكارتون وقرارات الشراء إلى صفحة مستقلة خاصة بالأدمن بعنوان «فوركاست».
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setActiveTab('forecast')}
            className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 text-white text-xs font-black shadow-md transition-all cursor-pointer flex items-center gap-2 shrink-0"
          >
            <TrendingUp className="w-4 h-4" />
            الانتقال لصفحة فوركاست 📊
          </button>
        </div>
      )}
      {/* Long-Press (> 5 seconds) Product Details Modal */}
      {longPressProduct && (() => {
        const { cartons: detailCartons } = getProductLiveStock(longPressProduct);
        const detailExpiry =
          longPressProduct.expiryDate ||
          (longPressProduct as any).expirationDate ||
          (longPressProduct as any).expDate ||
          (longPressProduct as any).validUntil ||
          '';
        const detailUpc = Number(longPressProduct.cartonQuantity || longPressProduct.unitsPerCarton) || 1;
        const detailRetail = Number(longPressProduct.retailPrice || 0);
        const detailWholesale = Number(longPressProduct.wholesalePrice || 0);

        return (
          <div
            className="fixed inset-0 z-[150] bg-black/70 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-200"
            onClick={() => setLongPressProduct(null)}
            dir="rtl"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className={`w-full max-w-md rounded-2xl border shadow-2xl overflow-hidden flex flex-col max-h-[90vh] ${
                isDarkMode ? 'bg-slate-900 border-slate-700 text-white' : 'bg-white border-slate-200 text-slate-900'
              }`}
            >
              {/* Modal Header */}
              <div className={`px-4 py-3 border-b flex items-center justify-between gap-2 ${
                isDarkMode ? 'bg-slate-950/70 border-slate-800' : 'bg-emerald-50/80 border-emerald-200'
              }`}>
                <div className="flex items-center gap-2 min-w-0">
                  <div className="w-9 h-9 rounded-xl bg-emerald-600/15 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
                    <Package className="w-5 h-5" />
                  </div>
                  <div className="min-w-0">
                    <h3 className="text-sm sm:text-base font-black truncate">{longPressProduct.productName}</h3>
                    <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
                      {longPressProduct.categoryName || 'صنف عام'}
                    </span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setLongPressProduct(null)}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-slate-800 transition-colors cursor-pointer shrink-0"
                  aria-label="إغلاق"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {/* Modal Body */}
              <div className="p-4 space-y-3 overflow-y-auto">
                {/* Illustrative Image */}
                <div className={`w-full flex items-center justify-center p-3 rounded-xl border ${
                  isDarkMode ? 'bg-slate-950/60 border-slate-800' : 'bg-slate-50 border-slate-200'
                }`}>
                  {longPressProduct.imageUrl && failedImageUrls[longPressProduct.id] !== longPressProduct.imageUrl ? (
                    <img
                      src={longPressProduct.imageUrl}
                      alt={longPressProduct.productName}
                      className="w-44 h-44 object-contain rounded-lg bg-white p-1.5 shadow-sm border border-slate-200 dark:border-slate-700"
                    />
                  ) : (
                    <div className={`w-44 h-44 flex flex-col items-center justify-center rounded-xl shadow-sm text-white ${getAvatarProps(longPressProduct.productName).colorClass} p-4 text-center`}>
                      <span className="text-6xl font-black opacity-90 drop-shadow-md mb-1">
                        {getAvatarProps(longPressProduct.productName).initial}
                      </span>
                      <span className="text-xs font-black px-2.5 py-0.5 rounded bg-black/25">
                        {longPressProduct.categoryName || 'منتج'}
                      </span>
                    </div>
                  )}
                </div>

                {/* Primary Details: Product Code & Expiry Date */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div className={`p-2.5 rounded-xl border flex items-center gap-2.5 ${
                    isDarkMode ? 'bg-slate-800/60 border-slate-700' : 'bg-slate-50 border-slate-200'
                  }`}>
                    <div className="w-8 h-8 rounded-lg bg-cyan-500/15 text-cyan-600 dark:text-cyan-400 flex items-center justify-center shrink-0">
                      <Hash className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <div className="text-[10px] font-bold text-slate-500 dark:text-slate-400">كود المنتج</div>
                      <div className="text-xs sm:text-sm font-black font-mono text-cyan-700 dark:text-cyan-300 truncate">
                        {longPressProduct.productCode || 'غير محدد'}
                      </div>
                    </div>
                  </div>

                  <div className={`p-2.5 rounded-xl border flex items-center gap-2.5 ${
                    detailExpiry
                      ? (isDarkMode ? 'bg-amber-950/30 border-amber-700/60' : 'bg-amber-50 border-amber-300')
                      : (isDarkMode ? 'bg-slate-800/60 border-slate-700' : 'bg-slate-50 border-slate-200')
                  }`}>
                    <div className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                      detailExpiry ? 'bg-amber-500/20 text-amber-600 dark:text-amber-400' : 'bg-slate-500/15 text-slate-500 dark:text-slate-400'
                    }`}>
                      <Calendar className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <div className="text-[10px] font-bold text-slate-500 dark:text-slate-400">تاريخ انتهاء الصلاحية</div>
                      <div className={`text-xs sm:text-sm font-black tabular-nums truncate ${
                        detailExpiry ? 'text-amber-700 dark:text-amber-300' : 'text-slate-500 dark:text-slate-400'
                      }`}>
                        {detailExpiry || 'غير مسجل حالياً'}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Specs & Stock */}
                <div className={`grid grid-cols-3 gap-2 p-2.5 rounded-xl border text-center ${
                  isDarkMode ? 'bg-slate-800/40 border-slate-800' : 'bg-slate-50 border-slate-200'
                }`}>
                  <div>
                    <div className="text-[10px] font-bold text-slate-500 dark:text-slate-400">العدد بالكرتون</div>
                    <div className="text-xs sm:text-sm font-black text-amber-600 dark:text-amber-400 tabular-nums">{detailUpc}</div>
                  </div>
                  <div>
                    <div className="text-[10px] font-bold text-slate-500 dark:text-slate-400">وزن القطعة</div>
                    <div className="text-xs sm:text-sm font-black text-emerald-600 dark:text-emerald-400 tabular-nums">
                      {Math.round(Number(longPressProduct.pieceWeightKg || 0) * 1000)} غ
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] font-bold text-slate-500 dark:text-slate-400">المخزون المتاح</div>
                    <div className={`text-xs sm:text-sm font-black tabular-nums ${detailCartons <= 0 ? 'text-rose-500' : 'text-emerald-600 dark:text-emerald-400'}`}>
                      {detailCartons} كارتون
                    </div>
                  </div>
                </div>

                {/* Prices (Hidden for sauce-only viewer) */}
                {!isSauceUser && (
                  <div className={`grid grid-cols-3 gap-2 p-2.5 rounded-xl border text-center ${
                    isDarkMode ? 'bg-emerald-950/20 border-emerald-800/50' : 'bg-emerald-50/70 border-emerald-200'
                  }`}>
                    <div>
                      <div className="text-[10px] font-bold text-slate-500 dark:text-slate-400">سعر المفرد</div>
                      <div className="text-xs sm:text-sm font-black text-emerald-600 dark:text-emerald-400 tabular-nums">
                        {detailRetail.toLocaleString('en-US', { maximumFractionDigits: 2 })} د.ع
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] font-bold text-slate-500 dark:text-slate-400">سعر الجملة</div>
                      <div className="text-xs sm:text-sm font-black text-amber-600 dark:text-amber-400 tabular-nums">
                        {detailWholesale.toLocaleString('en-US', { maximumFractionDigits: 2 })} د.ع
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] font-bold text-slate-500 dark:text-slate-400">سعر الكارتون</div>
                      <div className="text-xs sm:text-sm font-black text-indigo-600 dark:text-indigo-400 tabular-nums">
                        {((priceMode === 'retail' ? detailRetail : detailWholesale) * detailUpc).toLocaleString('en-US', { maximumFractionDigits: 2 })} د.ع
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* Modal Footer */}
              <div className={`px-4 py-3 border-t flex justify-end ${
                isDarkMode ? 'border-slate-800 bg-slate-950/50' : 'border-slate-200 bg-slate-50'
              }`}>
                <button
                  type="button"
                  onClick={() => setLongPressProduct(null)}
                  className="w-full py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 active:scale-[0.99] text-white font-black text-xs sm:text-sm shadow-sm transition-all cursor-pointer"
                >
                  إغلاق
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* نافذة إضافة كمية سريعة للمنتج (للأدمن فقط) */}
      {isAdmin && !isRafat && restockModalProduct && (() => {
        const live = getProductLiveStock(restockModalProduct);
        const addQty = parseInt(restockModalQty, 10) || 0;
        const projectedCartons = live.cartons + addQty;
        const isSaving = restockingProductId === restockModalProduct.id;

        return (
          <div
            className="fixed inset-0 z-[105] bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-4 animate-in fade-in duration-150"
            onClick={() => {
              if (!isSaving) {
                setRestockModalProduct(null);
                setRestockModalQty('');
              }
            }}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              dir="rtl"
              className={`w-full max-w-sm rounded-2xl border shadow-2xl overflow-hidden ${
                isDarkMode
                  ? 'bg-slate-900 border-emerald-700/60 text-white'
                  : 'bg-white border-emerald-200 text-slate-900'
              }`}
            >
              <div className="px-4 py-3 bg-gradient-to-l from-emerald-600 to-teal-700 text-white flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <Plus className="w-4 h-4 shrink-0" />
                  <h3 className="text-xs sm:text-sm font-black truncate">إضافة كمية للمخزن</h3>
                </div>
                <button
                  type="button"
                  disabled={isSaving}
                  onClick={() => {
                    setRestockModalProduct(null);
                    setRestockModalQty('');
                  }}
                  className="p-1 rounded-lg bg-white/15 hover:bg-white/25 transition-colors cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-4 space-y-3">
                <div className={`p-2.5 rounded-xl border ${
                  isDarkMode ? 'bg-slate-950/60 border-slate-800' : 'bg-slate-50 border-slate-200'
                }`}>
                  <div className="text-xs sm:text-sm font-black leading-snug">{restockModalProduct.productName}</div>
                  <div className="mt-1 flex items-center justify-between text-[11px] font-bold text-slate-500 dark:text-slate-400">
                    <span className="font-mono">{restockModalProduct.productCode}</span>
                    <span className={live.cartons < 2 ? 'text-rose-500 font-black' : 'text-emerald-600 dark:text-emerald-400 font-black'}>
                      المتوفر حالياً: {live.cartons} كارتون
                    </span>
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-black mb-1.5 text-slate-600 dark:text-slate-300">
                    الكمية المراد إضافتها (بالكارتون)
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    pattern="[0-9]*"
                    autoFocus
                    value={restockModalQty}
                    onChange={(e) => {
                      const val = e.target.value
                        .replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d).toString())
                        .replace(/[^0-9]/g, '');
                      setRestockModalQty(val);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && addQty > 0 && !isSaving) {
                        e.preventDefault();
                        void handleAdminQuickRestock(restockModalProduct);
                      }
                    }}
                    placeholder="أدخل عدد الكراتين..."
                    className={`w-full h-10 px-3 rounded-xl text-sm font-black text-center border focus:outline-none focus:ring-2 focus:ring-emerald-500 ${
                      isDarkMode
                        ? 'bg-slate-950 border-slate-700 text-white placeholder:text-slate-500'
                        : 'bg-white border-emerald-300 text-slate-900 placeholder:text-slate-400'
                    }`}
                  />

                  <div className="mt-2 grid grid-cols-4 gap-1.5">
                    {[3, 5, 10, 20].map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setRestockModalQty(String((parseInt(restockModalQty, 10) || 0) + preset))}
                        className={`py-1.5 rounded-lg text-xs font-black border transition-all cursor-pointer ${
                          isDarkMode
                            ? 'bg-slate-800 hover:bg-emerald-950 border-slate-700 text-emerald-300'
                            : 'bg-emerald-50 hover:bg-emerald-100 border-emerald-200 text-emerald-700'
                        }`}
                      >
                        +{preset}
                      </button>
                    ))}
                  </div>
                </div>

                {addQty > 0 && (
                  <div className={`px-3 py-2 rounded-xl text-[11px] font-black text-center border ${
                    projectedCartons >= 5
                      ? 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-300 dark:border-emerald-700 text-emerald-700 dark:text-emerald-300'
                      : 'bg-amber-50 dark:bg-amber-950/50 border-amber-300 dark:border-amber-700 text-amber-700 dark:text-amber-300'
                  }`}>
                    المخزون بعد الإضافة: {projectedCartons} كارتون {projectedCartons >= 5 ? '— سيظهر للمندوبين ✅' : '— يظهر للمندوبين عند 5 كارتون فأكثر'}
                  </div>
                )}
              </div>

              <div className={`px-4 py-3 border-t flex items-center gap-2 ${
                isDarkMode ? 'border-slate-800 bg-slate-950/50' : 'border-slate-200 bg-slate-50'
              }`}>
                <button
                  type="button"
                  disabled={isSaving || addQty <= 0}
                  onClick={() => void handleAdminQuickRestock(restockModalProduct)}
                  className="flex-1 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:bg-slate-400 dark:disabled:bg-slate-700 text-white font-black text-xs sm:text-sm shadow-sm transition-all flex items-center justify-center gap-1.5 cursor-pointer disabled:cursor-not-allowed"
                >
                  {isSaving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
                  <span>إضافة للمخزن</span>
                </button>
                <button
                  type="button"
                  disabled={isSaving}
                  onClick={() => {
                    setRestockModalProduct(null);
                    setRestockModalQty('');
                  }}
                  className={`px-4 py-2 rounded-xl font-black text-xs sm:text-sm border transition-all cursor-pointer ${
                    isDarkMode
                      ? 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-300'
                      : 'bg-white hover:bg-slate-100 border-slate-300 text-slate-700'
                  }`}
                >
                  إلغاء
                </button>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
};