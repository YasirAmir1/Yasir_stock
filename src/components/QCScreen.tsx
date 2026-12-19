import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { useSales } from '../context/SalesContext';
import { db } from '../lib/firebase';
import {
  collection,
  query,
  orderBy,
  limit,
  startAfter,
  getDocs,
  updateDoc,
  doc,
  setDoc,
  deleteDoc,
} from 'firebase/firestore';
import { sharedOnSnapshot, withTimeout, logFirestoreErrorGracefully } from '../lib/firestoreUtils';
import {
  DamagedProductItem,
  DamagedProductStatus,
  ExpiredProductRequest,
  ProteinProductRequest,
  RouteItem,
} from '../types';
import { DamagedProductsQCSection } from './DamagedProductsQCSection';
import { DamagedProductsModal } from './DamagedProductsModal';
import { ExpiredProductRequestsSection } from './ExpiredProductRequestsSection';
import { ExpiredProductRequestModal } from './ExpiredProductRequestModal';
import { ProteinProductRequestsSection } from './ProteinProductRequestsSection';
import { ProteinProductRequestModal } from './ProteinProductRequestModal';
import {
  AlertTriangle,
  Calendar,
  CalendarX2,
  CheckCircle2,
  PackagePlus,
  ShieldCheck,
  X,
} from 'lucide-react';

const normalizeArabic = (text?: string | null): string =>
  String(text || '')
    .trim()
    .toLowerCase()
    .replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d).toString())
    .replace(/[\u064B-\u065F\u0670ـ]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/[يى]/g, 'ي')
    .replace(/\s+/g, ' ');

export const QCScreen: React.FC = () => {
  const {
    currentUser,
    isDarkMode,
    addToast,
    delegatesList = [],
    delegateAccounts = [],
    productsList = [],
    routes: contextRoutes = [],
  } = useSales();

  const PAGE_SIZE = 60;
  const [damagedProducts, setDamagedProducts] = useState<DamagedProductItem[]>([]);
  const [expiredProductRequests, setExpiredProductRequests] = useState<ExpiredProductRequest[]>([]);
  const [proteinProductRequests, setProteinProductRequests] = useState<ProteinProductRequest[]>([]);

  const [isLoadingExpired, setIsLoadingExpired] = useState(true);
  const [isLoadingProtein, setIsLoadingProtein] = useState(true);
  const [isLoadingDamaged, setIsLoadingDamaged] = useState(true);

  const [hasMoreExpired, setHasMoreExpired] = useState(false);
  const [hasMoreProtein, setHasMoreProtein] = useState(false);
  const [hasMoreDamaged, setHasMoreDamaged] = useState(false);
  const [isLoadingMoreExpired, setIsLoadingMoreExpired] = useState(false);
  const [isLoadingMoreProtein, setIsLoadingMoreProtein] = useState(false);
  const [isLoadingMoreDamaged, setIsLoadingMoreDamaged] = useState(false);

  const lastExpiredDocRef = useRef<any>(null);
  const lastProteinDocRef = useRef<any>(null);
  const lastDamagedDocRef = useRef<any>(null);
  const olderExpiredRef = useRef<ExpiredProductRequest[]>([]);
  const olderProteinRef = useRef<ProteinProductRequest[]>([]);
  const olderDamagedRef = useRef<DamagedProductItem[]>([]);

  const [isDamagedProductModalOpen, setIsDamagedProductModalOpen] = useState(false);
  const [editingDamagedProduct, setEditingDamagedProduct] = useState<DamagedProductItem | null>(null);
  const [showExpiredRequestModal, setShowExpiredRequestModal] = useState(false);
  const [showProteinRequestModal, setShowProteinRequestModal] = useState(false);
  const [pendingCompIntroType, setPendingCompIntroType] = useState<'expired' | 'protein' | null>(null);
  const [showExpiredFineWarningModal, setShowExpiredFineWarningModal] = useState(false);

  const [routes, setRoutes] = useState<RouteItem[]>(() => contextRoutes);

  useEffect(() => {
    if (contextRoutes.length > 0) {
      setRoutes(contextRoutes);
    }
  }, [contextRoutes]);

  // Role & delegate identity checks (matching RoutesScreen strictly)
  const isDataEntry = Boolean(
    currentUser?.role === 'dataEntry' ||
      currentUser?.username?.toLowerCase() === 'rafatdata' ||
      currentUser?.roleName?.includes('مدخل') ||
      currentUser?.name?.includes('مدخل') ||
      currentUser?.name === 'رأفت جمال' ||
      currentUser?.delegateName === 'رأفت جمال'
  );
  const isAdminUser = Boolean(
    (currentUser?.isAdmin || currentUser?.role === 'admin' || currentUser?.name === 'الأدمن') &&
      currentUser?.role !== 'delegate' &&
      currentUser?.role !== 'sauceOnly' &&
      currentUser?.username?.toLowerCase() !== 'mohammedsauce'
  );
  const isStrictAdmin = Boolean(isAdminUser && !isDataEntry);
  const isAdminOrDataEntryViewer = Boolean(
    (currentUser?.isAdmin || currentUser?.role === 'admin' || isDataEntry) &&
      currentUser?.role !== 'delegate' &&
      currentUser?.role !== 'sauceOnly' &&
      currentUser?.username?.toLowerCase() !== 'mohammedsauce'
  );

  const effectiveDelegateCode = useMemo(() => {
    if (currentUser?.delegateCode) return String(currentUser.delegateCode).trim();
    const account = delegateAccounts.find(
      (a) =>
        (a.delegateName && currentUser?.name && normalizeArabic(a.delegateName) === normalizeArabic(currentUser?.name)) ||
        (a.username && currentUser?.username && a.username.toLowerCase() === currentUser?.username.toLowerCase())
    );
    return account?.delegateCode ? String(account.delegateCode).trim() : undefined;
  }, [currentUser, delegateAccounts]);

  // Real-time listener: Expired product requests (زبائن المفرد) — bounded first page shared across views
  useEffect(() => {
    let active = true;
    const safetyTimer = setTimeout(() => {
      if (active) setIsLoadingExpired(false);
    }, 10000);
    const qExpired = query(
      collection(db, 'expired_product_requests'),
      orderBy('timestamp', 'desc'),
      limit(PAGE_SIZE)
    );
    const unsubExpired = sharedOnSnapshot(
      `col:expired_product_requests:limit_${PAGE_SIZE}`,
      qExpired,
      (snap: any) => {
        if (!active) return;
        clearTimeout(safetyTimer);
        const loaded: ExpiredProductRequest[] = [];
        snap.forEach((d: any) => {
          const data = d.data();
          if (data) loaded.push({ ...data, id: d.id } as ExpiredProductRequest);
        });
        if (!lastExpiredDocRef.current || olderExpiredRef.current.length === 0) {
          lastExpiredDocRef.current = snap.docs.length > 0 ? snap.docs[snap.docs.length - 1] : null;
          setHasMoreExpired(snap.docs.length >= PAGE_SIZE);
        }
        const mergedMap = new Map<string, ExpiredProductRequest>();
        loaded.forEach((item) => mergedMap.set(item.id, item));
        olderExpiredRef.current.forEach((item) => {
          if (!mergedMap.has(item.id)) mergedMap.set(item.id, item);
        });
        const merged = Array.from(mergedMap.values()).sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
        setExpiredProductRequests(merged);
        setIsLoadingExpired(false);
      },
      (err: any) => {
        clearTimeout(safetyTimer);
        if (active) setIsLoadingExpired(false);
        logFirestoreErrorGracefully(err, 'expired_product_requests in QCScreen');
      },
      'QCScreen-expired-product-requests'
    );
    return () => {
      active = false;
      clearTimeout(safetyTimer);
      unsubExpired();
    };
  }, []);

  // Real-time listener: Protein & new product requests — bounded first page shared across views
  useEffect(() => {
    let active = true;
    const safetyTimer = setTimeout(() => {
      if (active) setIsLoadingProtein(false);
    }, 10000);
    const qProtein = query(
      collection(db, 'protein_product_requests'),
      orderBy('timestamp', 'desc'),
      limit(PAGE_SIZE)
    );
    const unsubProtein = sharedOnSnapshot(
      `col:protein_product_requests:limit_${PAGE_SIZE}`,
      qProtein,
      (snap: any) => {
        if (!active) return;
        clearTimeout(safetyTimer);
        const loaded: ProteinProductRequest[] = [];
        snap.forEach((d: any) => {
          const data = d.data();
          if (data) loaded.push({ ...data, id: d.id } as ProteinProductRequest);
        });
        if (!lastProteinDocRef.current || olderProteinRef.current.length === 0) {
          lastProteinDocRef.current = snap.docs.length > 0 ? snap.docs[snap.docs.length - 1] : null;
          setHasMoreProtein(snap.docs.length >= PAGE_SIZE);
        }
        const mergedMap = new Map<string, ProteinProductRequest>();
        loaded.forEach((item) => mergedMap.set(item.id, item));
        olderProteinRef.current.forEach((item) => {
          if (!mergedMap.has(item.id)) mergedMap.set(item.id, item);
        });
        const merged = Array.from(mergedMap.values()).sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
        setProteinProductRequests(merged);
        setIsLoadingProtein(false);
      },
      (err: any) => {
        clearTimeout(safetyTimer);
        if (active) setIsLoadingProtein(false);
        logFirestoreErrorGracefully(err, 'protein_product_requests in QCScreen');
      },
      'QCScreen-protein-product-requests'
    );
    return () => {
      active = false;
      clearTimeout(safetyTimer);
      unsubProtein();
    };
  }, []);

  // Real-time listener: Damaged products (QC) — bounded first page shared across views
  useEffect(() => {
    let active = true;
    const safetyTimer = setTimeout(() => {
      if (active) setIsLoadingDamaged(false);
    }, 10000);
    const q = query(
      collection(db, 'damaged_products'),
      orderBy('createdAt', 'desc'),
      limit(PAGE_SIZE)
    );
    const unsub = sharedOnSnapshot(
      `col:damaged_products:limit_${PAGE_SIZE}`,
      q,
      (snap: any) => {
        if (!active) return;
        clearTimeout(safetyTimer);
        const list: DamagedProductItem[] = [];
        snap.forEach((d: any) => {
          list.push({ id: d.id, ...d.data() } as DamagedProductItem);
        });
        if (!lastDamagedDocRef.current || olderDamagedRef.current.length === 0) {
          lastDamagedDocRef.current = snap.docs.length > 0 ? snap.docs[snap.docs.length - 1] : null;
          setHasMoreDamaged(snap.docs.length >= PAGE_SIZE);
        }
        const mergedMap = new Map<string, DamagedProductItem>();
        list.forEach((item) => mergedMap.set(item.id, item));
        olderDamagedRef.current.forEach((item) => {
          if (!mergedMap.has(item.id)) mergedMap.set(item.id, item);
        });
        const merged = Array.from(mergedMap.values()).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
        setDamagedProducts(merged);
        setIsLoadingDamaged(false);
      },
      (err: any) => {
        clearTimeout(safetyTimer);
        if (active) setIsLoadingDamaged(false);
        logFirestoreErrorGracefully(err, 'damaged_products in QCScreen');
      },
      'QCScreen-damaged-products'
    );
    return () => {
      active = false;
      clearTimeout(safetyTimer);
      unsub();
    };
  }, []);

  const loadMoreExpired = useCallback(async () => {
    if (isLoadingMoreExpired || !hasMoreExpired || !lastExpiredDocRef.current) return;
    setIsLoadingMoreExpired(true);
    try {
      const nextQ = query(
        collection(db, 'expired_product_requests'),
        orderBy('timestamp', 'desc'),
        startAfter(lastExpiredDocRef.current),
        limit(PAGE_SIZE)
      );
      const snap = await withTimeout(getDocs(nextQ), 12000, 'expired_product_requests pagination');
      const batch: ExpiredProductRequest[] = [];
      snap.forEach((d) => {
        const data = d.data();
        if (data) batch.push({ ...data, id: d.id } as ExpiredProductRequest);
      });
      if (snap.docs.length > 0) {
        lastExpiredDocRef.current = snap.docs[snap.docs.length - 1];
      }
      setHasMoreExpired(snap.docs.length >= PAGE_SIZE);
      if (batch.length > 0) {
        olderExpiredRef.current = [...olderExpiredRef.current, ...batch];
        setExpiredProductRequests((prev) => {
          const map = new Map<string, ExpiredProductRequest>();
          prev.forEach((i) => map.set(i.id, i));
          batch.forEach((i) => map.set(i.id, i));
          return Array.from(map.values()).sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
        });
      }
    } catch (err) {
      logFirestoreErrorGracefully(err, 'expired_product_requests loadMore');
    } finally {
      setIsLoadingMoreExpired(false);
    }
  }, [hasMoreExpired, isLoadingMoreExpired]);

  const loadMoreProtein = useCallback(async () => {
    if (isLoadingMoreProtein || !hasMoreProtein || !lastProteinDocRef.current) return;
    setIsLoadingMoreProtein(true);
    try {
      const nextQ = query(
        collection(db, 'protein_product_requests'),
        orderBy('timestamp', 'desc'),
        startAfter(lastProteinDocRef.current),
        limit(PAGE_SIZE)
      );
      const snap = await withTimeout(getDocs(nextQ), 12000, 'protein_product_requests pagination');
      const batch: ProteinProductRequest[] = [];
      snap.forEach((d) => {
        const data = d.data();
        if (data) batch.push({ ...data, id: d.id } as ProteinProductRequest);
      });
      if (snap.docs.length > 0) {
        lastProteinDocRef.current = snap.docs[snap.docs.length - 1];
      }
      setHasMoreProtein(snap.docs.length >= PAGE_SIZE);
      if (batch.length > 0) {
        olderProteinRef.current = [...olderProteinRef.current, ...batch];
        setProteinProductRequests((prev) => {
          const map = new Map<string, ProteinProductRequest>();
          prev.forEach((i) => map.set(i.id, i));
          batch.forEach((i) => map.set(i.id, i));
          return Array.from(map.values()).sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
        });
      }
    } catch (err) {
      logFirestoreErrorGracefully(err, 'protein_product_requests loadMore');
    } finally {
      setIsLoadingMoreProtein(false);
    }
  }, [hasMoreProtein, isLoadingMoreProtein]);

  const loadMoreDamaged = useCallback(async () => {
    if (isLoadingMoreDamaged || !hasMoreDamaged || !lastDamagedDocRef.current) return;
    setIsLoadingMoreDamaged(true);
    try {
      const nextQ = query(
        collection(db, 'damaged_products'),
        orderBy('createdAt', 'desc'),
        startAfter(lastDamagedDocRef.current),
        limit(PAGE_SIZE)
      );
      const snap = await withTimeout(getDocs(nextQ), 12000, 'damaged_products pagination');
      const batch: DamagedProductItem[] = [];
      snap.forEach((d) => {
        batch.push({ id: d.id, ...d.data() } as DamagedProductItem);
      });
      if (snap.docs.length > 0) {
        lastDamagedDocRef.current = snap.docs[snap.docs.length - 1];
      }
      setHasMoreDamaged(snap.docs.length >= PAGE_SIZE);
      if (batch.length > 0) {
        olderDamagedRef.current = [...olderDamagedRef.current, ...batch];
        setDamagedProducts((prev) => {
          const map = new Map<string, DamagedProductItem>();
          prev.forEach((i) => map.set(i.id, i));
          batch.forEach((i) => map.set(i.id, i));
          return Array.from(map.values()).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
        });
      }
    } catch (err) {
      logFirestoreErrorGracefully(err, 'damaged_products loadMore');
    } finally {
      setIsLoadingMoreDamaged(false);
    }
  }, [hasMoreDamaged, isLoadingMoreDamaged]);

  // Today's Baghdad date (YYYY-MM-DD)
  const todayDateStr = useMemo(() => {
    return new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Baghdad' });
  }, []);

  const todayArabicFormatted = useMemo(() => {
    try {
      return new Intl.DateTimeFormat('ar-IQ', {
        weekday: 'long',
        year: 'numeric',
        month: 'long',
        day: 'numeric',
        timeZone: 'Asia/Baghdad',
      }).format(new Date());
    } catch {
      return todayDateStr;
    }
  }, [todayDateStr]);

  const handleSaveDamagedProduct = async (
    data: Omit<DamagedProductItem, 'id' | 'createdAt'>,
    existingId?: string
  ) => {
    const id = existingId || `dp_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    const docRef = doc(db, 'damaged_products', id);
    const payload: DamagedProductItem = {
      id,
      ...data,
      createdAt: existingId ? editingDamagedProduct?.createdAt || Date.now() : Date.now(),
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

  const handleDeleteDamagedProduct = useCallback(async (id: string) => {
    await deleteDoc(doc(db, 'damaged_products', id));
    addToast?.({
      message: 'تم حذف تقرير المنتج التالف',
      type: 'info',
      delegateName: currentUser?.name || '',
      title: 'منتجات تالفة',
      percentage: 0,
    });
  }, [addToast, currentUser?.name]);

  const handleDeleteDamagedProductImage = useCallback(async (itemId: string, imageIndex: number) => {
    if (!currentUser?.isAdmin) return;
    const item = damagedProducts.find((p) => p.id === itemId);
    if (!item || !item.images || !item.images[imageIndex]) return;
    const newImages = item.images.filter((_, idx) => idx !== imageIndex);
    const docRef = doc(db, 'damaged_products', itemId);
    await updateDoc(docRef, { images: newImages, updatedAt: Date.now() });
    addToast?.({
      message: 'تم حذف الصورة من تقرير المنتج التالف بنجاح ✅',
      type: 'success',
      delegateName: currentUser?.name || '',
      title: 'منتجات تالفة',
      percentage: 0,
    });
  }, [addToast, currentUser?.isAdmin, currentUser?.name, damagedProducts]);

  const handleStatusChangeDamagedProduct = useCallback(async (id: string, newStatus: DamagedProductStatus) => {
    const docRef = doc(db, 'damaged_products', id);
    await updateDoc(docRef, { status: newStatus, updatedAt: Date.now() });
    addToast?.({
      message: `تم تحديث حالة المنتج التالف إلى: ${newStatus}`,
      type: 'success',
      delegateName: currentUser?.name || '',
      title: 'منتجات تالفة',
      percentage: 0,
    });
  }, [addToast, currentUser?.name]);

  const handleNotify = useCallback(
    (title: string, message: string, type?: 'success' | 'info') => {
      addToast?.({ title, message, type: type || 'info' });
    },
    [addToast]
  );

  const handleEditDamaged = useCallback((item: DamagedProductItem) => {
    setEditingDamagedProduct(item);
    setIsDamagedProductModalOpen(true);
  }, []);

  const handleAddDamaged = useCallback(() => {
    setEditingDamagedProduct(null);
    setIsDamagedProductModalOpen(true);
  }, []);

  return (
    <div className="max-w-7xl mx-auto px-1.5 sm:px-4 py-2 sm:py-4 space-y-2.5 sm:space-y-4" dir="rtl">
      {/* Page Header & Action Buttons (Matching Routes Page Buttons) */}
      <div
        className={`p-2.5 sm:p-4 rounded-xl sm:rounded-2xl border shadow-sm space-y-2 sm:space-y-3 ${
          isDarkMode ? 'bg-slate-900 border-slate-800 text-white' : 'bg-white border-slate-200 text-slate-900'
        }`}
      >
        <div className="flex flex-row items-center justify-between gap-2">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            <div className="p-2 sm:p-2.5 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 rounded-lg sm:rounded-xl shrink-0">
              <ShieldCheck className="w-5 h-5 sm:w-6 sm:h-6" />
            </div>
            <div className="min-w-0">
              <h1 className="text-base sm:text-xl font-black leading-tight">التعويضات</h1>
              <p className="text-[10.5px] sm:text-xs text-slate-500 dark:text-slate-400 mt-0.5 font-bold leading-snug line-clamp-2 sm:line-clamp-none">
                إدارة ومتابعة منتجات الاكسباير (زبائن المفرد)، تعويض البروتين والمنتجات الجديدة، ومنتجات التالف (QC)
              </p>
            </div>
          </div>
          <div className="flex items-center shrink-0">
            <div
              className={`flex items-center gap-1 sm:gap-1.5 px-2 sm:px-3 py-1 sm:py-1.5 rounded-lg sm:rounded-xl text-[10px] sm:text-xs font-semibold border whitespace-nowrap ${
                isDarkMode
                  ? 'bg-slate-800/80 border-slate-700 text-slate-300'
                  : 'bg-slate-50 border-slate-200 text-slate-700'
              }`}
            >
              <Calendar className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-emerald-500 shrink-0" />
              <span className="hidden sm:inline">{todayArabicFormatted}</span>
              <span className="sm:hidden">{todayArabicFormatted.split(' ').slice(0, 3).join(' ')}</span>
            </div>
          </div>
        </div>

        {/* Action Buttons Bar (similar to RoutesScreen) */}
        <div className="grid grid-cols-3 sm:flex sm:flex-wrap items-center gap-1.5 sm:gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
          <button
            type="button"
            onClick={() => {
              if (!isAdminOrDataEntryViewer) {
                setPendingCompIntroType('expired');
              } else {
                setShowExpiredRequestModal(true);
              }
            }}
            className="flex items-center justify-center gap-1 sm:gap-1.5 px-1.5 sm:px-3.5 py-1.5 rounded-lg sm:rounded-xl bg-rose-600 hover:bg-rose-500 text-white font-black text-[10.5px] sm:text-xs shadow-xs shadow-rose-600/20 active:scale-95 transition-all cursor-pointer whitespace-nowrap"
            title="إرسال طلب منتجات اكسباير لدى الزبائن المفرد فقط"
          >
            <CalendarX2 className="w-3 h-3 sm:w-3.5 sm:h-3.5 shrink-0" />
            <span>تعويض اكسباير</span>
          </button>

          <button
            type="button"
            onClick={() => {
              if (!isAdminOrDataEntryViewer) {
                setPendingCompIntroType('protein');
              } else {
                setShowProteinRequestModal(true);
              }
            }}
            className="flex items-center justify-center gap-1 sm:gap-1.5 px-1.5 sm:px-3.5 py-1.5 rounded-lg sm:rounded-xl bg-teal-600 hover:bg-teal-500 text-white font-black text-[10.5px] sm:text-xs shadow-xs shadow-teal-600/20 active:scale-95 transition-all cursor-pointer whitespace-nowrap"
            title="إرسال طلب تعويض بروتين أو منتج جديد"
          >
            <PackagePlus className="w-3 h-3 sm:w-3.5 sm:h-3.5 shrink-0" />
            <span>تعويض بروتين</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setEditingDamagedProduct(null);
              setIsDamagedProductModalOpen(true);
            }}
            className="flex items-center justify-center gap-1 sm:gap-1.5 px-1.5 sm:px-3.5 py-1.5 rounded-lg sm:rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-[10.5px] sm:text-xs shadow-xs shadow-amber-500/20 active:scale-95 transition-all cursor-pointer whitespace-nowrap"
            title="إضافة تقرير منتج تالف (QC)"
          >
            <AlertTriangle className="w-3 h-3 sm:w-3.5 sm:h-3.5 shrink-0" />
            <span className="truncate">تالفة (QC)</span>
          </button>
        </div>
      </div>

      {/* 1. Expired Products Section (منتجات الاكسباير - زبائن المفرد) - TOP */}
      <ExpiredProductRequestsSection
        requests={expiredProductRequests}
        isAdminViewer={isAdminOrDataEntryViewer}
        isStrictAdmin={isStrictAdmin}
        currentDelegateName={currentUser?.name || currentUser?.delegateName || ''}
        currentDelegateCode={effectiveDelegateCode}
        currentUsername={currentUser?.username}
        isDarkMode={isDarkMode}
        onNotify={handleNotify}
        isLoading={isLoadingExpired}
        hasMoreServer={hasMoreExpired}
        isLoadingMoreServer={isLoadingMoreExpired}
        onLoadMoreServer={loadMoreExpired}
      />

      {/* 2. Protein & New Products Section (تعويض بروتين والمنتجات الجديدة) - SECOND */}
      <ProteinProductRequestsSection
        requests={proteinProductRequests}
        isAdminViewer={isAdminOrDataEntryViewer}
        isStrictAdmin={isStrictAdmin}
        currentDelegateName={currentUser?.name || currentUser?.delegateName || ''}
        currentDelegateCode={effectiveDelegateCode}
        currentUsername={currentUser?.username}
        isDarkMode={isDarkMode}
        onNotify={handleNotify}
        isLoading={isLoadingProtein}
        hasMoreServer={hasMoreProtein}
        isLoadingMoreServer={isLoadingMoreProtein}
        onLoadMoreServer={loadMoreProtein}
      />

      {/* 3. Existing QC Section (منتجات تالفة QC) - BOTTOM */}
      <DamagedProductsQCSection
        damagedProducts={damagedProducts}
        onEdit={handleEditDamaged}
        onDelete={handleDeleteDamagedProduct}
        onDeleteImage={handleDeleteDamagedProductImage}
        onStatusChange={handleStatusChangeDamagedProduct}
        onAddNew={handleAddDamaged}
        isDarkMode={isDarkMode}
        currentUser={currentUser}
        isLoading={isLoadingDamaged}
        hasMoreServer={hasMoreDamaged}
        isLoadingMoreServer={isLoadingMoreDamaged}
        onLoadMoreServer={loadMoreDamaged}
      />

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
                <h4 className="text-[11px] font-black text-slate-900 dark:text-white">ما الفائدة منه؟</h4>
                <ul className="space-y-1 text-[11px] font-bold leading-snug text-slate-700 dark:text-slate-200">
                  <li className="flex items-start gap-1.5">
                    <CheckCircle2
                      className={`w-3.5 h-3.5 shrink-0 mt-0.5 ${
                        pendingCompIntroType === 'expired' ? 'text-rose-500' : 'text-teal-500'
                      }`}
                    />
                    <span>
                      يُرسل الطلب مباشرةً للإدارة وتستطيع متابعة حالته من صفحة التعويضات (تم ارسال ايميل به / تم التعويض / رفض).
                    </span>
                  </li>
                  <li className="flex items-start gap-1.5">
                    <CheckCircle2
                      className={`w-3.5 h-3.5 shrink-0 mt-0.5 ${
                        pendingCompIntroType === 'expired' ? 'text-rose-500' : 'text-teal-500'
                      }`}
                    />
                    <span>حفظ سجل موثق باسم المحل والمنتج والكمية والصور لحفظ حق الزبون والمندوب.</span>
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

      {/* Protein & New Products Request Modal */}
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

      {/* Damaged Products Modal */}
      <DamagedProductsModal
        isOpen={isDamagedProductModalOpen}
        onClose={() => {
          setIsDamagedProductModalOpen(false);
          setEditingDamagedProduct(null);
        }}
        editingItem={editingDamagedProduct}
        onSave={handleSaveDamagedProduct}
        routes={routes}
        productsList={productsList}
        delegatesList={delegatesList}
        currentDelegateName={currentUser?.delegateName || currentUser?.name || ''}
        isDarkMode={isDarkMode}
      />
    </div>
  );
};
