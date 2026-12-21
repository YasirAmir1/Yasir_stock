import React, { useEffect, useMemo, useState } from 'react';
import { deleteDoc, doc, setDoc, updateDoc } from 'firebase/firestore';
import {
  CheckCircle2,
  Clock,
  Hash,
  Image as ImageIcon,
  Loader2,
  MailCheck,
  MapPin,
  Search,
  Sparkles,
  Store,
  Trash2,
  User,
  X,
  XCircle,
  FileSpreadsheet,
  ZoomIn,
  Barcode,
  AlertCircle,
  Ban,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import * as XLSX from 'xlsx';
import { db } from '../lib/firebase';
import { cleanFirestoreData } from '../lib/firestoreUtils';
import { ProteinProductRequest, ProteinProductRequestStatus } from '../types';
import { formatEnglishDateTime } from '../utils/dateUtils';
import { useDebounce } from '../hooks/useDebounce';
import { useInfiniteScroll } from '../hooks/useInfiniteScroll';

interface ProteinProductRequestsSectionProps {
  requests: ProteinProductRequest[];
  isAdminViewer: boolean;
  isStrictAdmin?: boolean;
  currentDelegateName: string;
  currentDelegateCode?: string;
  currentUsername?: string;
  isDarkMode: boolean;
  onNotify?: (title: string, message: string, type?: 'success' | 'info') => void;
  isLoading?: boolean;
  hasMoreServer?: boolean;
  isLoadingMoreServer?: boolean;
  onLoadMoreServer?: () => void;
}

const normalizeStr = (val?: string | null): string =>
  String(val || '')
    .trim()
    .toLowerCase()
    .replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d).toString())
    .replace(/[۰-۹]/g, (d) => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d).toString())
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/[يىی]/g, 'ي')
    .replace(/[كک]/g, 'ك')
    .replace(/[\u064B-\u065F\u0670ـ]/g, '')
    .replace(/\s+/g, ' ');

const PHOTO_SLOT_BADGES = ['عامة', 'قريبة', 'اكسباير', 'إضافية'];

const getInitials = (name?: string): string => {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'م';
  if (parts.length === 1) return parts[0].slice(0, 1);
  return `${parts[0].slice(0, 1)}${parts[1].slice(0, 1)}`;
};

export const ProteinProductRequestsSection: React.FC<ProteinProductRequestsSectionProps> = React.memo(({
  requests,
  isAdminViewer,
  currentDelegateName,
  currentDelegateCode,
  currentUsername,
  isDarkMode,
  onNotify,
  isLoading = false,
  hasMoreServer = false,
  isLoadingMoreServer = false,
  onLoadMoreServer,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const debouncedSearchQuery = useDebounce(searchQuery, 300);
  const [delegateFilter, setDelegateFilter] = useState('');
  const [updatingTarget, setUpdatingTarget] = useState<{ id: string; status: ProteinProductRequestStatus } | null>(null);
  const [optimisticStatuses, setOptimisticStatuses] = useState<Record<string, ProteinProductRequestStatus>>({});
  const [statusErrors, setStatusErrors] = useState<Record<string, string>>({});
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [previewImage, setPreviewImage] = useState<{ src: string; title: string; subtitle?: string } | null>(null);
  const [rejectingId, setRejectingId] = useState<string | null>(null);
  const [rejectionReasonInput, setRejectionReasonInput] = useState('');
  const [expandedCompensatedIds, setExpandedCompensatedIds] = useState<Record<string, boolean>>({});

  // Clear optimistic status overrides once Firestore live snapshot reflects the updated status
  useEffect(() => {
    setOptimisticStatuses((prev) => {
      const keys = Object.keys(prev);
      if (keys.length === 0) return prev;
      let changed = false;
      const next = { ...prev };
      for (const id of keys) {
        const match = requests.find((r) => r.id === id);
        if (!match || match.status === prev[id]) {
          delete next[id];
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [requests]);

  // Multi-step export modal state for Admin / DataEntry
  const [showExportModal, setShowExportModal] = useState(false);
  const [exportStep, setExportStep] = useState<'delegate' | 'shop'>('delegate');
  const [selectedExportDelegate, setSelectedExportDelegate] = useState<string>('');
  const [selectedExportShops, setSelectedExportShops] = useState<string[]>([]);

  // STRICT representative isolation: each delegate ONLY sees requests they submitted.
  // Admin & DataEntry see all requests.
  const roleScopedRequests = useMemo(() => {
    if (isAdminViewer) return requests;

    const myNameNorm = normalizeStr(currentDelegateName);
    const myUserNorm = normalizeStr(currentUsername);
    const myCodeNorm = normalizeStr(currentDelegateCode);

    return requests.filter((item) => {
      const itemDelNorm = normalizeStr(item.delegateName);
      const itemUserNorm = normalizeStr(item.submittedByUsername);
      const itemCodeNorm = normalizeStr(item.delegateCode);

      if (myCodeNorm && itemCodeNorm) {
        return myCodeNorm === itemCodeNorm;
      }
      if (myUserNorm && itemUserNorm) {
        return myUserNorm === itemUserNorm;
      }
      if (myNameNorm && itemDelNorm) {
        return myNameNorm === itemDelNorm;
      }
      return false;
    });
  }, [requests, isAdminViewer, currentDelegateName, currentDelegateCode, currentUsername]);

  // Unique list of delegates who sent requests (used only by Admin/DataEntry export)
  const exportDelegateOptions = useMemo(() => {
    const map = new Map<string, string>();
    roleScopedRequests.forEach((r) => {
      const name = (r.delegateName || '').trim();
      if (name && !map.has(name)) {
        map.set(name, r.delegateCode || '');
      }
    });
    return Array.from(map.entries())
      .map(([name, code]) => ({ name, code }))
      .sort((a, b) => a.name.localeCompare(b.name, 'ar'));
  }, [roleScopedRequests]);

  const exportShopsForSelectedDelegate = useMemo(() => {
    if (!selectedExportDelegate) return [];
    const normDel = normalizeStr(selectedExportDelegate);
    const shopMap = new Map<string, string>();
    roleScopedRequests.forEach((r) => {
      if (normalizeStr(r.delegateName) === normDel) {
        const sName = (r.shopName || '').trim();
        if (sName && !shopMap.has(sName)) {
          shopMap.set(sName, r.customerCode || '');
        }
      }
    });
    return Array.from(shopMap.entries())
      .map(([shopName, customerCode]) => ({ shopName, customerCode }))
      .sort((a, b) => a.shopName.localeCompare(b.shopName, 'ar'));
  }, [roleScopedRequests, selectedExportDelegate]);

  const handleOpenExportModal = () => {
    setSelectedExportDelegate('');
    setSelectedExportShops([]);
    setExportStep('delegate');
    setShowExportModal(true);
  };

  const handleExecuteExport = () => {
    if (!selectedExportDelegate) {
      onNotify?.('تنبيه', 'يرجى اختيار المندوب أولاً.', 'info');
      return;
    }
    const normDel = normalizeStr(selectedExportDelegate);
    const matchedDelRecs = roleScopedRequests.filter((r) => normalizeStr(r.delegateName) === normDel);
    const delegateCode = matchedDelRecs[0]?.delegateCode || '';

    const filteredRecs = matchedDelRecs.filter((r) => {
      if (selectedExportShops.length === 0) return true;
      const sName = (r.shopName || '').trim();
      return selectedExportShops.includes(sName);
    });

    if (filteredRecs.length === 0) {
      onNotify?.('تنبيه', 'لا توجد تفاصيل مطابقة للمحلات المحددة.', 'info');
      return;
    }

    try {
      const rows: any[][] = [
        ['اسم المندوب', 'كود المندوب', 'اسم المحل', 'كود المحل', 'عنوان المحل', 'اسم الايتم', 'كود الايتم', 'عدد القطع'],
      ];

      filteredRecs.forEach((r) => {
        rows.push([
          r.delegateName || '',
          r.delegateCode || delegateCode,
          r.shopName || '',
          r.customerCode || '',
          r.customerAddress || '',
          r.productName || '',
          r.productCode || '',
          r.pieceCount ?? 1,
        ]);
      });

      const ws = XLSX.utils.aoa_to_sheet(rows);
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, 'تفاصيل_تعويض_بروتين');
      const safeDel = selectedExportDelegate.replace(/[/\\?%*:|"<>]/g, '_');
      XLSX.writeFile(wb, `تفاصيل_تعويض_بروتين_${safeDel}.xlsx`);

      setShowExportModal(false);
      onNotify?.(
        'تم التصدير بنجاح ✓',
        `تم تصدير ملف الإكسل لطلبات المندوب (${selectedExportDelegate}) بنجاح.`,
        'success'
      );
    } catch (err) {
      console.error('Error exporting protein product details:', err);
      onNotify?.('خطأ', 'حدث خطأ أثناء تصدير ملف الإكسل.', 'info');
    }
  };

  const delegateFilterOptions = useMemo(() => {
    const set = new Set<string>();
    roleScopedRequests.forEach((d) => {
      if (d.delegateName) set.add(d.delegateName);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'ar'));
  }, [roleScopedRequests]);

  const visibleRequests = useMemo(() => {
    const q = normalizeStr(debouncedSearchQuery);
    return roleScopedRequests.filter((d) => {
      if (isAdminViewer && delegateFilter && d.delegateName !== delegateFilter) {
        return false;
      }
      if (!q) return true;
      const hay = normalizeStr(
        `${d.productName} ${d.productCode} ${d.shopName} ${d.customerCode || ''} ${d.customerAddress} ${d.delegateName}`
      );
      return hay.includes(q);
    });
  }, [roleScopedRequests, debouncedSearchQuery, isAdminViewer, delegateFilter]);

  const {
    visibleCount,
    hasMore,
    isLoadingMore,
    sentinelRef,
    loadMore,
  } = useInfiniteScroll({
    totalItems: visibleRequests.length,
    initialCount: 12,
    batchSize: 12,
    resetKey: `${debouncedSearchQuery}|${delegateFilter}`,
    hasMoreExternal: hasMoreServer,
    isLoadingExternal: isLoadingMoreServer,
    onReachEnd: onLoadMoreServer,
  });

  const pagedRequests = useMemo(
    () => visibleRequests.slice(0, visibleCount),
    [visibleRequests, visibleCount]
  );

  const handleUpdateStatus = async (
    rec: ProteinProductRequest,
    nextStatus: ProteinProductRequestStatus,
    reason?: string
  ) => {
    if (!isAdminViewer || !rec.id || updatingTarget?.id === rec.id) return;

    const previousEffectiveStatus: ProteinProductRequestStatus =
      optimisticStatuses[rec.id] || rec.status || 'pending';

    // Reflect immediately in UI & clear any prior error for this card
    setUpdatingTarget({ id: rec.id, status: nextStatus });
    setOptimisticStatuses((prev) => ({ ...prev, [rec.id]: nextStatus }));
    if (nextStatus === 'compensated') {
      setExpandedCompensatedIds((prev) => {
        if (!prev[rec.id]) return prev;
        const copy = { ...prev };
        delete copy[rec.id];
        return copy;
      });
    }
    setStatusErrors((prev) => {
      if (!prev[rec.id]) return prev;
      const copy = { ...prev };
      delete copy[rec.id];
      return copy;
    });

    const nowIso = new Date().toISOString();
    const reviewerName = currentDelegateName || 'الإدارة';
    const trimmedReason = (reason ?? rec.rejectionReason ?? '').trim();

    const updatePayload: Record<string, any> = {
      status: nextStatus,
      reviewedBy: reviewerName,
      reviewedAt: nowIso,
      rejectionReason: nextStatus === 'rejected' ? trimmedReason : '',
    };

    try {
      await updateDoc(doc(db, 'protein_product_requests', rec.id), updatePayload);

      if (nextStatus !== 'rejected' && rejectingId === rec.id) {
        setRejectingId(null);
        setRejectionReasonInput('');
      } else if (nextStatus === 'rejected' && reason !== undefined) {
        setRejectingId(null);
        setRejectionReasonInput('');
      }

      const statusLabels: Record<ProteinProductRequestStatus, string> = {
        pending: 'قيد المراجعة',
        admin_review: 'مراجعة الادارة',
        approved: 'تم ارسال ايميل به',
        compensated: 'تم تعويضه',
        not_compensated: 'لم يتم تعويضه',
        rejected: 'تم رفض الطلب',
      };

      try {
        const notifId = `protein_req_${rec.id}_${Date.now()}`;
        const notifTitle =
          nextStatus === 'pending'
            ? 'إعادة الطلب إلى قيد المراجعة (بروتين) ⏳'
            : nextStatus === 'approved'
            ? 'تم ارسال ايميل به 📧'
            : nextStatus === 'compensated'
            ? 'تم تعويضه ✅'
            : nextStatus === 'not_compensated'
            ? 'لم يتم تعويضه ⚠️'
            : nextStatus === 'rejected'
            ? 'تم رفض الطلب ❌'
            : 'تحديث طلب البروتين ⏳';

        const piecesNote = rec.pieceCount && rec.pieceCount > 0 ? ` • عدد القطع: ${rec.pieceCount}` : '';
        const customerLabel = rec.customerCode ? `${rec.shopName} - كود ${rec.customerCode}` : rec.shopName;
        const notifText =
          nextStatus === 'pending'
            ? `طلب (${rec.productName}${rec.productCode ? ` - كود ${rec.productCode}` : ''}${piecesNote}) للزبون (${customerLabel}) الآن قيد المراجعة بواسطة (${reviewerName}).`
            : nextStatus === 'approved'
            ? `تم ارسال ايميل به لطلب (${rec.productName} - كود ${rec.productCode}${piecesNote}) للزبون (${customerLabel}) بواسطة (${reviewerName}).`
            : nextStatus === 'compensated'
            ? `تم تعويض طلب (${rec.productName} - كود ${rec.productCode}${piecesNote}) للزبون (${customerLabel}) بواسطة (${reviewerName}).`
            : nextStatus === 'not_compensated'
            ? `تم تسجيل (لم يتم تعويضه) لطلب (${rec.productName} - كود ${rec.productCode}${piecesNote}) للزبون (${customerLabel}) بواسطة (${reviewerName}).`
            : `تم رفض طلب (${rec.productName} - كود ${rec.productCode}${piecesNote}) للزبون (${customerLabel}) بواسطة (${reviewerName}).${
                trimmedReason ? `\nالسبب: ${trimmedReason}` : ''
              }`;

        await setDoc(
          doc(db, 'admin_notifications', notifId),
          cleanFirestoreData({
            notificationType: 'protein_product_status',
            requestId: rec.id,
            customerName: rec.shopName,
            customerCode: rec.customerCode || '',
            productName: rec.productName,
            delegateName: rec.delegateName || '',
            delegateCode: rec.delegateCode || '',
            submittedByUsername: rec.submittedByUsername || '',
            status: nextStatus,
            title: notifTitle,
            message: notifText,
            sender: reviewerName,
            timestamp: Date.now(),
            dateString: nowIso.split('T')[0],
            isRead: false,
          })
        );
      } catch {
        // Non-blocking notification dispatch
      }

      onNotify?.(
        'تم تحديث حالة الطلب ✓',
        `تم تغيير حالة طلب (${rec.productName}) إلى (${statusLabels[nextStatus]}).`,
        nextStatus === 'rejected' ? 'info' : 'success'
      );
    } catch (err) {
      console.error('Error updating protein product request status:', err);
      // Roll back optimistic UI state to previous status on failure
      setOptimisticStatuses((prev) => {
        const next = { ...prev };
        if ((rec.status || 'pending') === previousEffectiveStatus) {
          delete next[rec.id];
        } else {
          next[rec.id] = previousEffectiveStatus;
        }
        return next;
      });
      const errMsg = 'تعذر حفظ تحديث الحالة في قاعدة البيانات، تم التراجع للحالة السابقة.';
      setStatusErrors((prev) => ({ ...prev, [rec.id]: errMsg }));
      onNotify?.('فشل التحديث', errMsg, 'info');
    } finally {
      setUpdatingTarget((prev) => (prev?.id === rec.id ? null : prev));
    }
  };

  const handleDeleteRequest = async (rec: ProteinProductRequest) => {
    if (!rec.id) return;
    try {
      await deleteDoc(doc(db, 'protein_product_requests', rec.id));
      setConfirmDeleteId(null);
      onNotify?.('تم الحذف', `تم حذف طلب (${rec.productName}).`, 'info');
    } catch {
      onNotify?.('خطأ', 'تعذر حذف الطلب.', 'info');
    }
  };

  return (
    <div
      className={`p-2 sm:p-4 rounded-2xl sm:rounded-3xl border shadow-sm space-y-2.5 sm:space-y-3.5 ${
        isDarkMode
          ? 'bg-slate-900/95 border-teal-800/60'
          : 'bg-gradient-to-b from-teal-50/70 via-white to-slate-50/80 border-teal-200/80'
      }`}
    >
      {/* Header */}
      <div className="flex flex-col lg:flex-row items-start lg:items-center justify-between gap-2 sm:gap-3 pb-2 sm:pb-3 border-b border-teal-200/60 dark:border-slate-700/80">
        <div className="flex items-center gap-2 sm:gap-3 min-w-0">
          <div className="p-1.5 sm:p-2.5 rounded-xl sm:rounded-2xl bg-gradient-to-br from-teal-500 to-teal-700 text-white shadow-sm shadow-teal-600/20 shrink-0">
            <Sparkles className="w-4 h-4 sm:w-5 sm:h-5" />
          </div>
          <div className="min-w-0">
            <h3 className="text-sm sm:text-lg font-black text-slate-900 dark:text-white flex items-center gap-1.5 sm:gap-2 flex-wrap leading-tight">
              <span>تعويض بروتين والمنتجات الجديدة</span>
              <span className="px-2 py-0.5 rounded-full text-[10px] sm:text-[11px] font-black bg-teal-600 text-white tabular-nums">
                {isAdminViewer
                  ? `جميع الطلبات (${visibleRequests.length})`
                  : `طلباتي (${visibleRequests.length})`}
              </span>
            </h3>
            <p className="text-[10.5px] sm:text-xs text-slate-600 dark:text-slate-300 font-bold mt-0.5 leading-snug">
              {isAdminViewer
                ? 'مراجعة طلبات تعويض بروتين المرسلة من المندوبين وتحديث حالتها مباشرة.'
                : 'تظهر هنا طلباتك ومحلاتك التي أرسلتها فقط مع متابعة حالتها.'}
            </p>
          </div>
        </div>

        {/* Filters & Export Details Button */}
        <div className="w-full lg:w-auto flex flex-wrap items-center gap-1.5 sm:gap-2">
          {isAdminViewer && (
            <>
              <button
                type="button"
                onClick={handleOpenExportModal}
                title="تصدير تفاصيل طلبات المحلات للمندوبين بصيغة إكسل"
                className="px-2.5 sm:px-3 py-1.5 sm:py-2 rounded-lg sm:rounded-xl bg-purple-600 hover:bg-purple-500 text-white text-[11px] sm:text-xs font-black shadow-xs flex items-center gap-1 sm:gap-1.5 transition-all active:scale-95 cursor-pointer shrink-0"
              >
                <FileSpreadsheet className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                <span>تصدير Excel</span>
              </button>

              <select
                value={delegateFilter}
                onChange={(e) => setDelegateFilter(e.target.value)}
                className={`px-2 sm:px-3 py-1.5 sm:py-2 rounded-lg sm:rounded-xl border text-[11px] sm:text-xs font-bold outline-none focus:ring-2 focus:ring-teal-500 ${
                  isDarkMode
                    ? 'bg-slate-800 border-slate-600 text-white'
                    : 'bg-white border-slate-300 text-slate-900'
                }`}
              >
                <option value="">جميع المناديب</option>
                {delegateFilterOptions.map((del) => (
                  <option key={del} value={del}>
                    {del}
                  </option>
                ))}
              </select>
            </>
          )}

          <div className="w-full sm:w-64 relative">
            <Search className="absolute right-2.5 top-2 w-3.5 h-3.5 sm:w-4 sm:h-4 text-slate-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="بحث باسم المنتج، الكود، المحل..."
              className={`w-full pr-8 pl-2.5 py-1.5 sm:py-2 rounded-lg sm:rounded-xl border text-[11px] sm:text-xs font-bold outline-none focus:ring-2 focus:ring-teal-500 ${
                isDarkMode
                  ? 'bg-slate-800 border-slate-600 text-white placeholder-slate-400'
                  : 'bg-white border-slate-300 text-slate-900 placeholder-slate-400'
              }`}
            />
          </div>
        </div>
      </div>

      {/* Cards Grid */}
      {isLoading && visibleRequests.length === 0 ? (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2 sm:gap-3.5">
          {[0, 1, 2].map((idx) => (
            <div
              key={`protein-skeleton-${idx}`}
              className={`rounded-xl sm:rounded-2xl border overflow-hidden animate-pulse ${
                isDarkMode ? 'bg-slate-800/80 border-slate-700' : 'bg-white border-slate-200'
              }`}
            >
              <div className="h-1 w-full bg-teal-400/50" />
              <div className="p-2.5 sm:p-3.5 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <div className="w-6 h-6 rounded-lg bg-slate-300/60 dark:bg-slate-700" />
                    <div className="h-3 w-20 rounded bg-slate-300/60 dark:bg-slate-700" />
                  </div>
                  <div className="h-4 w-14 rounded-full bg-slate-300/60 dark:bg-slate-700" />
                </div>
                <div className="h-11 rounded-lg bg-slate-200/70 dark:bg-slate-700/60" />
                <div className="h-10 rounded-lg bg-slate-200/60 dark:bg-slate-700/50" />
                <div className="grid grid-cols-4 gap-1">
                  {[0, 1, 2, 3].map((p) => (
                    <div key={p} className="aspect-square rounded-lg bg-slate-200/70 dark:bg-slate-700/60" />
                  ))}
                </div>
              </div>
            </div>
          ))}
        </div>
      ) : visibleRequests.length === 0 ? (
        <div className="text-center py-6 sm:py-10 px-3 text-slate-600 dark:text-slate-300 font-bold text-[11px] sm:text-xs bg-white/60 dark:bg-slate-800/50 rounded-xl sm:rounded-2xl border border-dashed border-slate-300 dark:border-slate-600">
          {isAdminViewer
            ? 'لا توجد طلبات تعويض بروتين أو منتجات جديدة مرسلة حالياً.'
            : 'لم تقم بإرسال أي طلبات تعويض بروتين بعد. يمكنك الإرسال عبر زر «تعويض بروتين» أعلى الصفحة.'}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2 sm:gap-3.5 items-start">
          {pagedRequests.map((rec) => {
            const effectiveStatus: ProteinProductRequestStatus =
              optimisticStatuses[rec.id] || rec.status || 'pending';
            const isPending = effectiveStatus === 'pending' || effectiveStatus === 'admin_review';
            const isApproved = effectiveStatus === 'approved';
            const isCompensated = effectiveStatus === 'compensated';
            const isNotCompensated = effectiveStatus === 'not_compensated';
            const isRejected = effectiveStatus === 'rejected';
            const isCollapsed = isCompensated && !expandedCompensatedIds[rec.id];
            const isUpdating = updatingTarget?.id === rec.id;
            const updatingStatus = isUpdating ? updatingTarget?.status : null;
            const statusError = statusErrors[rec.id];
            const isRejectingThis = rejectingId === rec.id;
            const isConfirmingDel = confirmDeleteId === rec.id;

            const toggleCompensatedExpand = () => {
              setExpandedCompensatedIds((prev) => ({
                ...prev,
                [rec.id]: !prev[rec.id],
              }));
            };

            const accentBarClass = isCompensated
              ? 'bg-emerald-500'
              : isApproved
              ? 'bg-blue-600'
              : isNotCompensated
              ? 'bg-orange-500'
              : isRejected
              ? 'bg-rose-600'
              : 'bg-amber-400';

            const cardSurfaceClass = isDarkMode
              ? isCompensated
                ? 'bg-emerald-950/50 border-emerald-600/80 shadow-emerald-900/20'
                : isApproved
                ? 'bg-slate-800/95 border-blue-500/70'
                : isNotCompensated
                ? 'bg-slate-800/95 border-orange-500/70'
                : isRejected
                ? 'bg-slate-800/95 border-rose-600/70'
                : 'bg-slate-800/95 border-amber-500/50'
              : isCompensated
              ? 'bg-emerald-50/90 border-emerald-400 shadow-emerald-500/10'
              : isApproved
              ? 'bg-white border-blue-300 shadow-blue-500/5'
              : isNotCompensated
              ? 'bg-white border-orange-300 shadow-orange-500/5'
              : isRejected
              ? 'bg-white border-rose-300 shadow-rose-500/5'
              : 'bg-white border-amber-200/90';

            return (
              <div
                key={rec.id}
                className={`rounded-2xl border shadow-sm hover:shadow-md transition-all overflow-hidden flex flex-col justify-between ${cardSurfaceClass}`}
              >
                {/* Top Status Accent Strip */}
                <div className={`h-1 w-full ${accentBarClass}`} />

                {isCollapsed ? (
                  <div className="p-2.5 sm:p-3 flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={toggleCompensatedExpand}
                      className="flex items-center gap-2 min-w-0 flex-1 text-right cursor-pointer group"
                      title="اضغط لفتح تفاصيل البطاقة"
                    >
                      <div
                        className={`w-7 h-7 rounded-lg flex items-center justify-center text-[10px] font-black shrink-0 ${
                          isDarkMode
                            ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                            : 'bg-emerald-100 text-emerald-800'
                        }`}
                      >
                        {isAdminViewer ? getInitials(rec.delegateName) : <CheckCircle2 className="w-3.5 h-3.5" />}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="text-[11.5px] sm:text-xs font-black text-slate-900 dark:text-white truncate">
                            {rec.productName}
                          </span>
                          {rec.pieceCount && rec.pieceCount > 0 ? (
                            <span className="px-1.5 py-0.2 rounded text-[9.5px] font-black bg-emerald-600 text-white shrink-0 tabular-nums">
                              {rec.pieceCount} ق
                            </span>
                          ) : null}
                        </div>
                        <div className="flex items-center gap-1.5 text-[10px] font-bold text-slate-500 dark:text-slate-400 truncate">
                          {rec.shopName && <span className="truncate">{rec.shopName}</span>}
                          {rec.delegateName && (
                            <>
                              <span className="opacity-50">•</span>
                              <span className="truncate">{rec.delegateName}</span>
                            </>
                          )}
                        </div>
                      </div>
                    </button>

                    <div className="flex items-center gap-1 shrink-0">
                      <span className="px-2 py-0.5 rounded-full text-[9.5px] font-black border whitespace-nowrap bg-emerald-100 text-emerald-800 border-emerald-300 dark:bg-emerald-900/70 dark:text-emerald-200 dark:border-emerald-600">
                        تم تعويضه
                      </span>

                      <button
                        type="button"
                        onClick={toggleCompensatedExpand}
                        className="inline-flex items-center gap-0.5 px-1.5 py-1 rounded-lg bg-emerald-600/10 hover:bg-emerald-600/20 text-emerald-800 dark:text-emerald-200 text-[10px] font-black cursor-pointer transition-colors"
                        title="فتح البطاقة"
                      >
                        <ChevronDown className="w-3.5 h-3.5" />
                        <span>فتح</span>
                      </button>

                      {isAdminViewer && (
                        isConfirmingDel ? (
                          <div className="flex items-center gap-1 bg-rose-500/15 p-0.5 rounded-lg border border-rose-500/30">
                            <button
                              type="button"
                              onClick={() => handleDeleteRequest(rec)}
                              className="px-1.5 py-0.5 bg-rose-600 text-white rounded text-[9px] font-black cursor-pointer"
                            >
                              حذف
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="px-1.5 py-0.5 bg-slate-500 text-white rounded text-[9px] font-bold cursor-pointer"
                            >
                              إلغاء
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(rec.id || null)}
                            className="p-1 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/50 transition-colors cursor-pointer"
                            title="حذف الطلب"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )
                      )}
                    </div>
                  </div>
                ) : (
                <div className="p-2.5 sm:p-3.5 space-y-2 sm:space-y-2.5 flex-1 flex flex-col">
                  {/* Top Metadata Bar: Delegate & Status */}
                  <div className="flex items-center justify-between gap-1.5">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <div
                        className={`w-6 h-6 sm:w-7 sm:h-7 rounded-lg sm:rounded-xl flex items-center justify-center text-[10px] sm:text-[11px] font-black shrink-0 ${
                          isDarkMode
                            ? 'bg-teal-500/20 text-teal-300 border border-teal-500/30'
                            : 'bg-teal-100 text-teal-800'
                        }`}
                      >
                        {isAdminViewer ? getInitials(rec.delegateName) : <User className="w-3 h-3 sm:w-3.5 sm:h-3.5" />}
                      </div>
                      <div className="min-w-0">
                        <p className="text-[11px] sm:text-[11.5px] font-black text-slate-800 dark:text-slate-100 truncate leading-tight">
                          {rec.delegateName || 'مندوب'}
                        </p>
                        {rec.delegateCode && (
                          <p className="text-[9px] sm:text-[9.5px] font-mono font-bold text-slate-400 leading-tight">
                            #{rec.delegateCode}
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <span
                        className={`px-2 py-0.5 rounded-full text-[9.5px] sm:text-[10px] font-black border whitespace-nowrap ${
                          isCompensated
                            ? 'bg-emerald-100 text-emerald-800 border-emerald-300 dark:bg-emerald-900/70 dark:text-emerald-200 dark:border-emerald-600'
                            : isApproved
                            ? 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/70 dark:text-blue-300 dark:border-blue-700/70'
                            : isNotCompensated
                            ? 'bg-orange-50 text-orange-800 border-orange-300 dark:bg-orange-950/70 dark:text-orange-200 dark:border-orange-600/80'
                            : isRejected
                            ? 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/70 dark:text-rose-300 dark:border-rose-700/70'
                            : 'bg-amber-50 text-amber-800 border-amber-300 dark:bg-amber-950/70 dark:text-amber-200 dark:border-amber-600/80'
                        }`}
                      >
                        {isCompensated
                          ? 'تم تعويضه'
                          : isApproved
                          ? 'تم ارسال ايميل به'
                          : isNotCompensated
                          ? 'لم يتم تعويضه'
                          : isRejected
                          ? 'تم رفض الطلب'
                          : 'قيد المراجعة'}
                      </span>

                      {isCompensated && (
                        <button
                          type="button"
                          onClick={toggleCompensatedExpand}
                          className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-lg bg-emerald-600/10 hover:bg-emerald-600/20 text-emerald-800 dark:text-emerald-200 text-[9.5px] font-black cursor-pointer transition-colors"
                          title="طي البطاقة"
                        >
                          <ChevronUp className="w-3.5 h-3.5" />
                          <span>طي</span>
                        </button>
                      )}

                      {isAdminViewer && (
                        isConfirmingDel ? (
                          <div className="flex items-center gap-1 bg-rose-500/15 p-0.5 rounded-lg border border-rose-500/30">
                            <button
                              type="button"
                              onClick={() => handleDeleteRequest(rec)}
                              className="px-1.5 py-0.5 bg-rose-600 text-white rounded text-[9px] font-black cursor-pointer"
                            >
                              حذف
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="px-1.5 py-0.5 bg-slate-500 text-white rounded text-[9px] font-bold cursor-pointer"
                            >
                              إلغاء
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(rec.id || null)}
                            className="p-1 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/50 transition-colors cursor-pointer"
                            title="حذف الطلب"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )
                      )}
                    </div>
                  </div>

                  {/* Product Hero Block */}
                  <div
                    className={`p-2 sm:p-2.5 rounded-lg sm:rounded-xl border space-y-1 sm:space-y-1.5 ${
                      isDarkMode
                        ? 'bg-slate-900/60 border-slate-700/80'
                        : 'bg-teal-50/40 border-teal-100'
                    }`}
                  >
                    <h4 className="text-xs sm:text-[14px] font-black text-slate-900 dark:text-white leading-snug line-clamp-2">
                      {rec.productName}
                    </h4>

                    <div className="flex items-center flex-wrap gap-1">
                      {rec.pieceCount && rec.pieceCount > 0 ? (
                        <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md text-[10px] font-black bg-teal-600 text-white shadow-xs">
                          <Hash className="w-2.5 h-2.5" />
                          <span>{rec.pieceCount} قطعة</span>
                        </span>
                      ) : null}

                      {rec.productCode && (
                        <span
                          className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-mono font-bold border ${
                            isDarkMode
                              ? 'bg-slate-800 border-slate-600 text-cyan-300'
                              : 'bg-white border-slate-200 text-slate-700'
                          }`}
                        >
                          <Barcode className="w-2.5 h-2.5 text-teal-600 dark:text-teal-400" />
                          <span>{rec.productCode}</span>
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Shop Info Block */}
                  <div
                    className={`p-1.5 sm:p-2 rounded-lg sm:rounded-xl border space-y-1 text-[10.5px] sm:text-xs ${
                      isDarkMode
                        ? 'bg-slate-900/40 border-slate-700/70'
                        : 'bg-slate-50 border-slate-200/80'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <div className="flex items-center gap-1 min-w-0">
                        <Store className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-teal-600 dark:text-teal-400 shrink-0" />
                        <span className="font-black text-slate-900 dark:text-white truncate">
                          {rec.shopName}
                        </span>
                      </div>
                      {rec.customerCode && (
                        <span className="px-1.5 py-0.5 rounded font-mono text-[9px] font-bold bg-slate-200/70 dark:bg-slate-700 text-slate-700 dark:text-slate-200 shrink-0">
                          {rec.customerCode}
                        </span>
                      )}
                    </div>
                    <div className="flex items-start gap-1 text-slate-500 dark:text-slate-400 text-[10px] sm:text-[11px]">
                      <MapPin className="w-3 h-3 text-rose-500 shrink-0 mt-0.5" />
                      <span className="leading-snug line-clamp-1 sm:line-clamp-2">{rec.customerAddress}</span>
                    </div>
                  </div>

                  {/* Rejection reason if rejected */}
                  {isRejected && rec.rejectionReason && (
                    <div className="p-2 rounded-lg bg-rose-500/10 border border-rose-300 dark:border-rose-800 text-rose-800 dark:text-rose-200 text-[10.5px] font-bold leading-snug">
                      سبب الرفض: {rec.rejectionReason}
                    </div>
                  )}

                  {/* 4 Photo Gallery */}
                  <div className="grid grid-cols-4 gap-1 sm:gap-1.5 mt-auto">
                    {(rec.images || []).map((imgUrl, imgIdx) => {
                      const slotLabel = PHOTO_SLOT_BADGES[imgIdx] || `صورة ${imgIdx + 1}`;
                      return (
                        <button
                          type="button"
                          key={imgIdx}
                          onClick={() =>
                            imgUrl &&
                            setPreviewImage({
                              src: imgUrl,
                              title: `${slotLabel} - ${rec.productName}`,
                              subtitle: `المحل: ${rec.shopName} | المندوب: ${rec.delegateName}`,
                            })
                          }
                          className="relative group aspect-square rounded-lg sm:rounded-xl overflow-hidden border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-900 cursor-pointer focus:outline-none focus:ring-2 focus:ring-teal-500"
                        >
                          {imgUrl ? (
                            <>
                              <img
                                src={imgUrl}
                                alt={slotLabel}
                                className="w-full h-full object-cover group-hover:scale-110 transition-transform duration-200"
                              />
                              <div className="absolute inset-0 bg-black/0 group-hover:bg-black/30 transition-colors flex items-center justify-center">
                                <ZoomIn className="w-3.5 h-3.5 text-white opacity-0 group-hover:opacity-100 transition-opacity drop-shadow" />
                              </div>
                            </>
                          ) : (
                            <div className="w-full h-full flex items-center justify-center text-[8.5px] text-slate-400">
                              لا توجد
                            </div>
                          )}
                          <span className="absolute bottom-0 inset-x-0 bg-gradient-to-t from-black/80 via-black/50 to-transparent text-white text-[8px] sm:text-[8.5px] font-bold text-center py-0.5 pt-1.5">
                            {slotLabel}
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  {/* Footer Meta */}
                  <div className="flex items-center justify-between gap-2 pt-1 text-[9.5px] sm:text-[10px] text-slate-500 dark:text-slate-400 border-t border-slate-100 dark:border-slate-700/60">
                    <span className="inline-flex items-center gap-1 font-mono font-bold">
                      <Clock className="w-2.5 h-2.5 sm:w-3 sm:h-3 shrink-0" />
                      {formatEnglishDateTime(rec.timestamp || rec.createdAt, rec.dateString)}
                    </span>
                    {rec.reviewedBy && (!isPending || rec.status === 'pending' || rec.status === 'admin_review') && (
                      <span className="text-[9px] sm:text-[9.5px] font-bold truncate max-w-[130px]">
                        بواسطة: {rec.reviewedBy}
                      </span>
                    )}
                  </div>

                  {/* Admin Actions Bar - 5 Responsive Status Buttons */}
                  {isAdminViewer && (
                    <div className="space-y-1.5 pt-1 border-t border-slate-100 dark:border-slate-700/60">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          disabled={isUpdating}
                          onClick={() => handleUpdateStatus(rec, 'pending')}
                          className={`flex-1 min-w-fit py-1.5 px-2 rounded-lg text-[10px] sm:text-[10.5px] font-black inline-flex items-center justify-center gap-1 transition-all cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed whitespace-nowrap border ${
                            isPending
                              ? 'bg-amber-400 text-slate-950 border-amber-500 shadow-sm shadow-amber-500/25 ring-1 ring-amber-500/40'
                              : 'bg-amber-500/10 hover:bg-amber-500/20 text-amber-800 dark:text-amber-300 border-amber-500/25'
                          }`}
                        >
                          {updatingStatus === 'pending' ? (
                            <Loader2 className="w-3 h-3 animate-spin shrink-0" />
                          ) : (
                            <Clock className="w-3 h-3 shrink-0" />
                          )}
                          <span>قيد المراجعة</span>
                        </button>

                        <button
                          type="button"
                          disabled={isUpdating}
                          onClick={() => handleUpdateStatus(rec, 'approved')}
                          className={`flex-1 min-w-fit py-1.5 px-2 rounded-lg text-[10px] sm:text-[10.5px] font-black inline-flex items-center justify-center gap-1 transition-all cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed whitespace-nowrap border ${
                            isApproved
                              ? 'bg-blue-600 text-white border-blue-600 shadow-sm shadow-blue-600/25 ring-1 ring-blue-400/50'
                              : 'bg-blue-500/10 hover:bg-blue-500/20 text-blue-700 dark:text-blue-300 border-blue-500/25'
                          }`}
                        >
                          {updatingStatus === 'approved' ? (
                            <Loader2 className="w-3 h-3 animate-spin shrink-0" />
                          ) : (
                            <MailCheck className="w-3 h-3 shrink-0" />
                          )}
                          <span>تم ارسال ايميل به</span>
                        </button>

                        <button
                          type="button"
                          disabled={isUpdating}
                          onClick={() => handleUpdateStatus(rec, 'compensated')}
                          className={`flex-1 min-w-fit py-1.5 px-2 rounded-lg text-[10px] sm:text-[10.5px] font-black inline-flex items-center justify-center gap-1 transition-all cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed whitespace-nowrap border ${
                            isCompensated
                              ? 'bg-emerald-600 text-white border-emerald-600 shadow-sm shadow-emerald-600/25 ring-1 ring-emerald-400/50'
                              : 'bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 border-emerald-500/25'
                          }`}
                        >
                          {updatingStatus === 'compensated' ? (
                            <Loader2 className="w-3 h-3 animate-spin shrink-0" />
                          ) : (
                            <CheckCircle2 className="w-3 h-3 shrink-0" />
                          )}
                          <span>تم تعويضه</span>
                        </button>

                        <button
                          type="button"
                          disabled={isUpdating}
                          onClick={() => handleUpdateStatus(rec, 'not_compensated')}
                          className={`flex-1 min-w-fit py-1.5 px-2 rounded-lg text-[10px] sm:text-[10.5px] font-black inline-flex items-center justify-center gap-1 transition-all cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed whitespace-nowrap border ${
                            isNotCompensated
                              ? 'bg-orange-600 text-white border-orange-600 shadow-sm shadow-orange-600/25 ring-1 ring-orange-400/50'
                              : 'bg-orange-500/10 hover:bg-orange-500/20 text-orange-700 dark:text-orange-300 border-orange-500/25'
                          }`}
                        >
                          {updatingStatus === 'not_compensated' ? (
                            <Loader2 className="w-3 h-3 animate-spin shrink-0" />
                          ) : (
                            <Ban className="w-3 h-3 shrink-0" />
                          )}
                          <span>لم يتم تعويضه</span>
                        </button>

                        <button
                          type="button"
                          disabled={isUpdating}
                          onClick={() => {
                            handleUpdateStatus(rec, 'rejected');
                            setRejectionReasonInput(rec.rejectionReason || '');
                            setRejectingId(rec.id);
                          }}
                          className={`flex-1 min-w-fit py-1.5 px-2 rounded-lg text-[10px] sm:text-[10.5px] font-black inline-flex items-center justify-center gap-1 transition-all cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed whitespace-nowrap border ${
                            isRejected
                              ? 'bg-rose-600 text-white border-rose-600 shadow-sm shadow-rose-600/25 ring-1 ring-rose-400/50'
                              : 'bg-rose-500/10 hover:bg-rose-500/20 text-rose-700 dark:text-rose-300 border-rose-500/25'
                          }`}
                        >
                          {updatingStatus === 'rejected' ? (
                            <Loader2 className="w-3 h-3 animate-spin shrink-0" />
                          ) : (
                            <XCircle className="w-3 h-3 shrink-0" />
                          )}
                          <span>تم رفض الطلب</span>
                        </button>
                      </div>

                      {statusError && (
                        <div className="px-2 py-1.5 rounded-lg bg-rose-500/15 border border-rose-400/60 text-rose-700 dark:text-rose-200 text-[10px] font-bold flex items-center gap-1.5">
                          <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                          <span>{statusError}</span>
                        </div>
                      )}

                      {isRejectingThis && (
                        <div
                          className={`p-2.5 rounded-xl border space-y-2 ${
                            isDarkMode
                              ? 'bg-rose-950/60 border-rose-600/80'
                              : 'bg-rose-50 border-rose-200'
                          }`}
                        >
                          <input
                            type="text"
                            value={rejectionReasonInput}
                            onChange={(e) => setRejectionReasonInput(e.target.value)}
                            placeholder="سبب الرفض (اختياري)..."
                            className={`w-full px-2.5 py-1.5 rounded-lg border text-[11px] font-bold outline-none focus:ring-2 focus:ring-rose-500 ${
                              isDarkMode
                                ? 'bg-slate-800 border-slate-600 text-white placeholder-slate-400'
                                : 'bg-white border-rose-300 text-slate-900 placeholder-slate-400'
                            }`}
                          />
                          <div className="flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              disabled={isUpdating}
                              onClick={() => handleUpdateStatus(rec, 'rejected', rejectionReasonInput)}
                              className="px-3 py-1 rounded-lg bg-rose-600 hover:bg-rose-500 disabled:opacity-60 text-white text-[10.5px] font-black cursor-pointer"
                            >
                              {isUpdating ? 'جاري الإرسال...' : 'تأكيد الرفض'}
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setRejectingId(null);
                                setRejectionReasonInput('');
                              }}
                              className="px-3 py-1 rounded-lg bg-slate-200 dark:bg-slate-700 text-slate-800 dark:text-slate-100 text-[10.5px] font-bold cursor-pointer"
                            >
                              إلغاء
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {visibleRequests.length > 0 && hasMore && (
        <div ref={sentinelRef} className="flex justify-center pt-1">
          <button
            type="button"
            onClick={loadMore}
            disabled={isLoadingMore}
            className={`px-4 py-2 rounded-xl text-xs font-black border flex items-center gap-2 cursor-pointer transition-all disabled:opacity-60 ${
              isDarkMode
                ? 'bg-slate-800 hover:bg-slate-700 border-slate-600 text-teal-300'
                : 'bg-white hover:bg-teal-50 border-teal-200 text-teal-700'
            }`}
          >
            {isLoadingMore && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            <span>{isLoadingMore ? 'جاري تحميل المزيد...' : 'عرض المزيد'}</span>
          </button>
        </div>
      )}

      {/* Multi-step Export Details Modal */}
      {showExportModal && (
        <div
          className="fixed inset-0 z-[140] flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm"
          onClick={() => setShowExportModal(false)}
          dir="rtl"
        >
          <div
            className={`w-full max-w-lg rounded-2xl p-5 border shadow-2xl space-y-4 ${
              isDarkMode ? 'bg-slate-900 border-slate-700 text-white' : 'bg-white border-slate-200 text-slate-900'
            }`}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <div className="p-2 rounded-xl bg-purple-500/15 text-purple-600 dark:text-purple-400">
                  <FileSpreadsheet className="w-5 h-5" />
                </div>
                <div>
                  <h4 className="text-sm sm:text-base font-black">تصدير تفاصيل طلبات تعويض بروتين للمحلات</h4>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    {exportStep === 'delegate' ? 'الخطوة 1: اختر المندوب' : 'الخطوة 2: اختر المحلات (أو الكل)'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowExportModal(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-200 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {exportStep === 'delegate' ? (
              <div className="space-y-3">
                <label className="block text-xs font-bold text-slate-600 dark:text-slate-300">
                  اختر اسم المندوب المراد تصدير تفاصيل طلباته:
                </label>
                {exportDelegateOptions.length === 0 ? (
                  <div className="text-center py-6 text-xs text-slate-400 font-bold">
                    لا توجد أي طلبات مرسلة من أي مندوب حالياً.
                  </div>
                ) : (
                  <div className="space-y-1.5 max-h-60 overflow-y-auto">
                    {exportDelegateOptions.map((del) => {
                      const isSelected = selectedExportDelegate === del.name;
                      return (
                        <div
                          key={del.name}
                          onClick={() => setSelectedExportDelegate(del.name)}
                          className={`p-3 rounded-xl border flex items-center justify-between cursor-pointer transition-all ${
                            isSelected
                              ? 'bg-purple-600 text-white border-purple-600 shadow-sm'
                              : isDarkMode
                              ? 'bg-slate-800/70 border-slate-700 hover:bg-slate-800'
                              : 'bg-slate-50 border-slate-200 hover:bg-slate-100'
                          }`}
                        >
                          <span className="font-black text-xs sm:text-sm">
                            {del.name} {del.code ? `(${del.code})` : ''}
                          </span>
                          <span
                            className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                              isSelected
                                ? 'bg-white/20 text-white'
                                : 'bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-300'
                            }`}
                          >
                            اختر
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}

                <div className="pt-2 flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShowExportModal(false)}
                    className="px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-bold cursor-pointer"
                  >
                    إلغاء
                  </button>
                  <button
                    type="button"
                    disabled={!selectedExportDelegate}
                    onClick={() => setExportStep('shop')}
                    className="px-5 py-2 rounded-xl bg-purple-600 hover:bg-purple-500 disabled:opacity-50 text-white text-xs font-black shadow-xs cursor-pointer"
                  >
                    التالي (اختر المحلات) ←
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-600 dark:text-slate-300">
                    المندوب المحدد:{' '}
                    <strong className="text-purple-600 dark:text-purple-400">{selectedExportDelegate}</strong>
                  </span>
                  <button
                    type="button"
                    onClick={() => setExportStep('delegate')}
                    className="text-[11px] font-bold text-purple-600 dark:text-purple-400 underline cursor-pointer"
                  >
                    ← تغيير المندوب
                  </button>
                </div>

                <div className="flex items-center justify-between text-xs font-bold">
                  <span>اختر المحلات (اترك الكل فارغاً لتصدير كافة محلات المندوب):</span>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => setSelectedExportShops(exportShopsForSelectedDelegate.map((s) => s.shopName))}
                      className="text-[11px] text-purple-600 dark:text-purple-400 font-bold hover:underline cursor-pointer"
                    >
                      تحديد الكل
                    </button>
                    <span className="text-slate-300">|</span>
                    <button
                      type="button"
                      onClick={() => setSelectedExportShops([])}
                      className="text-[11px] text-rose-500 font-bold hover:underline cursor-pointer"
                    >
                      إلغاء التحديد
                    </button>
                  </div>
                </div>

                <div className="space-y-1.5 max-h-60 overflow-y-auto">
                  {exportShopsForSelectedDelegate.map((shop) => {
                    const isChecked = selectedExportShops.includes(shop.shopName);
                    return (
                      <div
                        key={shop.shopName}
                        onClick={() => {
                          setSelectedExportShops((prev) =>
                            isChecked ? prev.filter((n) => n !== shop.shopName) : [...prev, shop.shopName]
                          );
                        }}
                        className={`p-2.5 rounded-xl border flex items-center justify-between cursor-pointer transition-all ${
                          isChecked
                            ? 'bg-purple-500/15 border-purple-500 text-purple-900 dark:text-purple-200'
                            : isDarkMode
                            ? 'bg-slate-800/70 border-slate-700 hover:bg-slate-800'
                            : 'bg-slate-50 border-slate-200 hover:bg-slate-100'
                        }`}
                      >
                        <div className="flex items-center gap-2">
                          <input
                            type="checkbox"
                            checked={isChecked}
                            onChange={() => {}}
                            className="w-4 h-4 rounded text-purple-600 focus:ring-purple-500 cursor-pointer"
                          />
                          <span className="font-bold text-xs">
                            {shop.shopName} {shop.customerCode ? `(كود: ${shop.customerCode})` : ''}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>

                <div className="pt-2 flex justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setExportStep('delegate')}
                    className="px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-bold cursor-pointer"
                  >
                    السابق
                  </button>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => setShowExportModal(false)}
                      className="px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-bold cursor-pointer"
                    >
                      إلغاء
                    </button>
                    <button
                      type="button"
                      onClick={handleExecuteExport}
                      className="px-5 py-2 rounded-xl bg-purple-600 hover:bg-purple-500 text-white text-xs font-black shadow-xs cursor-pointer flex items-center gap-1.5"
                    >
                      <FileSpreadsheet className="w-4 h-4" />
                      <span>تصدير الإكسل الآن</span>
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Fullscreen Image Lightbox */}
      {previewImage && (
        <div
          className="fixed inset-0 z-[130] flex items-center justify-center p-4 bg-black/85 backdrop-blur-sm"
          onClick={() => setPreviewImage(null)}
          dir="rtl"
        >
          <div
            className="w-full max-w-2xl bg-slate-900 rounded-2xl p-3 border border-slate-600 space-y-2.5"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2 text-white">
              <div className="min-w-0">
                <span className="text-xs sm:text-sm font-black flex items-center gap-1.5 truncate">
                  <ImageIcon className="w-4 h-4 text-teal-400 shrink-0" />
                  <span className="truncate">{previewImage.title}</span>
                </span>
                {previewImage.subtitle && (
                  <p className="text-[11px] font-bold text-slate-300 truncate mt-0.5">
                    {previewImage.subtitle}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setPreviewImage(null)}
                className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 cursor-pointer shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <img
              src={previewImage.src}
              alt={previewImage.title}
              className="w-full max-h-[75vh] object-contain rounded-xl bg-black"
            />
          </div>
        </div>
      )}
    </div>
  );
});

export default ProteinProductRequestsSection;

