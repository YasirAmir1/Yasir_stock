import React, { useMemo, useState } from 'react';
import { deleteDoc, doc, setDoc, updateDoc } from 'firebase/firestore';
import {
  CheckCircle2,
  Image as ImageIcon,
  Loader2,
  MapPin,
  RefreshCw,
  Search,
  Sparkles,
  Store,
  Trash2,
  X,
  XCircle,
  FileSpreadsheet,
} from 'lucide-react';
import * as XLSX from 'xlsx';
import { db } from '../lib/firebase';
import { cleanFirestoreData } from '../lib/firestoreUtils';
import { ProteinProductRequest, ProteinProductRequestStatus } from '../types';
import { formatEnglishDateTime } from '../utils/dateUtils';

interface ProteinProductRequestsSectionProps {
  requests: ProteinProductRequest[];
  isAdminViewer: boolean;
  isStrictAdmin?: boolean;
  currentDelegateName: string;
  currentDelegateCode?: string;
  currentUsername?: string;
  isDarkMode: boolean;
  onNotify?: (title: string, message: string, type?: 'success' | 'info') => void;
}

const normalizeStr = (val?: string | null): string =>
  String(val || '')
    .trim()
    .toLowerCase()
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/[يى]/g, 'ي')
    .replace(/\s+/g, ' ');

const PHOTO_SLOT_BADGES = ['عامة', 'قريبة', 'اكسباير', 'إضافية'];

export const ProteinProductRequestsSection: React.FC<ProteinProductRequestsSectionProps> = ({
  requests,
  isAdminViewer,
  currentDelegateName,
  currentDelegateCode,
  currentUsername,
  isDarkMode,
  onNotify,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [delegateFilter, setDelegateFilter] = useState('');
  const [updatingStatusId, setUpdatingStatusId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [previewImage, setPreviewImage] = useState<{ src: string; title: string; subtitle?: string } | null>(null);
  const [rejectingId, setRejectingId] = useState<string | null>(null);
  const [rejectionReasonInput, setRejectionReasonInput] = useState('');

  // Multi-step export modal state for Admin / DataEntry
  const [showExportModal, setShowExportModal] = useState(false);
  const [exportStep, setExportStep] = useState<'delegate' | 'shop'>('delegate');
  const [selectedExportDelegate, setSelectedExportDelegate] = useState<string>('');
  const [selectedExportShops, setSelectedExportShops] = useState<string[]>([]);

  // Unique list of delegates who sent requests
  const exportDelegateOptions = useMemo(() => {
    const map = new Map<string, string>(); // name -> code
    requests.forEach(r => {
      const name = (r.delegateName || '').trim();
      if (name && !map.has(name)) {
        map.set(name, r.delegateCode || '');
      }
    });
    return Array.from(map.entries()).map(([name, code]) => ({ name, code })).sort((a, b) => a.name.localeCompare(b.name, 'ar'));
  }, [requests]);

  // Unique shops for the selected delegate
  const exportShopsForSelectedDelegate = useMemo(() => {
    if (!selectedExportDelegate) return [];
    const normDel = normalizeStr(selectedExportDelegate);
    const shopMap = new Map<string, string>(); // shopName -> customerCode
    requests.forEach(r => {
      if (normalizeStr(r.delegateName) === normDel) {
        const sName = (r.shopName || '').trim();
        if (sName && !shopMap.has(sName)) {
          shopMap.set(sName, r.customerCode || '');
        }
      }
    });
    return Array.from(shopMap.entries()).map(([shopName, customerCode]) => ({ shopName, customerCode })).sort((a, b) => a.shopName.localeCompare(b.shopName, 'ar'));
  }, [requests, selectedExportDelegate]);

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
    const matchedDelRecs = requests.filter(r => normalizeStr(r.delegateName) === normDel);
    const delegateCode = matchedDelRecs[0]?.delegateCode || '';

    const filteredRecs = matchedDelRecs.filter(r => {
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
        ['اسم المندوب', 'كود المندوب', 'اسم المحل', 'كود المحل', 'عنوان المحل', 'اسم الايتم', 'كود الايتم', 'عدد القطع']
      ];

      filteredRecs.forEach(r => {
        rows.push([
          r.delegateName || '',
          r.delegateCode || delegateCode,
          r.shopName || '',
          r.customerCode || '',
          r.customerAddress || '',
          r.productName || '',
          r.productCode || '',
          r.pieceCount ?? 1
        ]);
      });

      const ws = XLSX.utils.aoa_to_sheet(rows);
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, 'تفاصيل_منتجات_البروتين');
      const safeDel = selectedExportDelegate.replace(/[/\\?%*:|"<>]/g, '_');
      XLSX.writeFile(wb, `تفاصيل_منتجات_البروتين_${safeDel}.xlsx`);

      setShowExportModal(false);
      onNotify?.('تم التصدير بنجاح ✓', `تم تصدير ملف الإكسل لطلبات المندوب (${selectedExportDelegate}) بنجاح.`, 'success');
    } catch (err) {
      console.error('Error exporting protein product details:', err);
      onNotify?.('خطأ', 'حدث خطأ أثناء تصدير ملف الإكسل.', 'info');
    }
  };

  // Representative ONLY sees requests they submitted; Admin & DataEntry see all requests
  const roleScopedRequests = useMemo(() => {
    if (isAdminViewer) return requests;

    const myNameNorm = normalizeStr(currentDelegateName);
    const myUserNorm = normalizeStr(currentUsername);
    const myCodeNorm = normalizeStr(currentDelegateCode);

    return requests.filter((item) => {
      const itemDelNorm = normalizeStr(item.delegateName);
      const itemUserNorm = normalizeStr(item.submittedByUsername);
      const itemCodeNorm = normalizeStr(item.delegateCode);

      if (
        myUserNorm &&
        itemUserNorm &&
        (myUserNorm === itemUserNorm ||
          itemUserNorm.includes(myUserNorm) ||
          myUserNorm.includes(itemUserNorm))
      ) {
        return true;
      }
      if (
        myCodeNorm &&
        itemCodeNorm &&
        (myCodeNorm === itemCodeNorm ||
          itemCodeNorm.includes(myCodeNorm) ||
          myCodeNorm.includes(itemCodeNorm))
      ) {
        return true;
      }
      if (
        myNameNorm &&
        itemDelNorm &&
        (itemDelNorm === myNameNorm ||
          itemDelNorm.includes(myNameNorm) ||
          myNameNorm.includes(itemDelNorm))
      ) {
        return true;
      }
      return false;
    });
  }, [requests, isAdminViewer, currentDelegateName, currentDelegateCode, currentUsername]);

  const delegateFilterOptions = useMemo(() => {
    const set = new Set<string>();
    roleScopedRequests.forEach((d) => {
      if (d.delegateName) set.add(d.delegateName);
    });
    return Array.from(set).sort();
  }, [roleScopedRequests]);

  const visibleRequests = useMemo(() => {
    const q = normalizeStr(searchQuery);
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
  }, [roleScopedRequests, searchQuery, isAdminViewer, delegateFilter]);

  const handleUpdateStatus = async (
    rec: ProteinProductRequest,
    nextStatus: ProteinProductRequestStatus,
    reason?: string
  ) => {
    if (!isAdminViewer || !rec.id || updatingStatusId) return;
    setUpdatingStatusId(rec.id);

    const nowIso = new Date().toISOString();
    const reviewerName = currentDelegateName || 'الإدارة';
    const trimmedReason = (reason || '').trim();

    const updatePayload: Record<string, any> = {
      status: nextStatus,
      reviewedBy: reviewerName,
      reviewedAt: nowIso,
      rejectionReason: nextStatus === 'rejected' ? trimmedReason : '',
    };

    try {
      await updateDoc(doc(db, 'protein_product_requests', rec.id), updatePayload);

      if (rejectingId === rec.id) {
        setRejectingId(null);
        setRejectionReasonInput('');
      }

      const statusLabels: Record<ProteinProductRequestStatus, string> = {
        pending: 'قيد المراجعة',
        approved: 'موافقة ✓',
        rejected: 'رفض ✕',
        compensated: 'تم تعويض 🔄',
      };

      try {
        const notifId = `protein_req_${rec.id}_${Date.now()}`;
        const notifTitle =
          nextStatus === 'approved'
            ? 'تمت الموافقة على طلب البروتين ✅'
            : nextStatus === 'compensated'
            ? 'تم تعويض طلب البروتين 🔄'
            : nextStatus === 'rejected'
            ? 'تم رفض طلب البروتين ❌'
            : 'تحديث طلب البروتين ⏳';

        const piecesNote = rec.pieceCount && rec.pieceCount > 0 ? ` • عدد القطع: ${rec.pieceCount}` : '';
        const customerLabel = rec.customerCode ? `${rec.shopName} - كود ${rec.customerCode}` : rec.shopName;
        const notifText =
          nextStatus === 'approved'
            ? `تمت الموافقة على طلب (${rec.productName} - كود ${rec.productCode}${piecesNote}) للزبون (${customerLabel}) بواسطة (${reviewerName}).`
            : nextStatus === 'compensated'
            ? `تم تحديد حالة طلب (${rec.productName} - كود ${rec.productCode}${piecesNote}) للزبون (${customerLabel}) كـ «تم تعويض» بواسطة (${reviewerName}).`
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
      onNotify?.('خطأ', 'تعذر تحديث حالة الطلب.', 'info');
    } finally {
      setUpdatingStatusId(null);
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
      className={`mt-6 p-4 sm:p-5 rounded-2xl border shadow-md space-y-4 ${
        isDarkMode
          ? 'bg-gradient-to-br from-slate-900 via-slate-800/95 to-slate-900 border-teal-700/60'
          : 'bg-gradient-to-br from-teal-50/80 via-white to-slate-50 border-teal-200'
      }`}
    >
      {/* Header */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 pb-3 border-b border-teal-100 dark:border-slate-700">
        <div className="flex items-center gap-3">
          <div className="p-2.5 rounded-xl bg-teal-600 text-white shadow-md shadow-teal-600/30 shrink-0">
            <Sparkles className="w-6 h-6" />
          </div>
          <div>
            <h3 className="text-base sm:text-lg font-black text-slate-900 dark:text-white flex items-center gap-2 flex-wrap">
              <span>منتجات البروتين والمنتجات الجديدة</span>
              <span className="px-2.5 py-0.5 rounded-md text-[11px] font-black bg-teal-600 text-white shadow-xs tabular-nums">
                {isAdminViewer
                  ? `جميع الطلبات (${visibleRequests.length})`
                  : `طلباتي فقط (${visibleRequests.length})`}
              </span>
            </h3>
            <p className="text-xs text-slate-600 dark:text-slate-300 font-bold mt-0.5">
              {isAdminViewer
                ? 'مراجعة طلبات منتجات البروتين المرسلة من المندوبين (موافقة، رفض، أو تم تعويض).'
                : 'عرض حالة طلباتك المرسلة فقط (موافقة، رفض، أو تم تعويض).'}
            </p>
          </div>
        </div>

        {/* Filters & Export Details Button (Admin / DataEntry Only) */}
        <div className="w-full sm:w-auto flex flex-wrap items-center gap-2">
          {isAdminViewer && (
            <>
              <button
                type="button"
                onClick={handleOpenExportModal}
                title="تصدير تفاصيل طلبات المحلات للمندوبين بصيغة إكسل"
                className="px-3 py-1.5 rounded-xl bg-purple-600 hover:bg-purple-500 text-white text-xs font-black shadow-xs flex items-center gap-1.5 transition-all active:scale-95 cursor-pointer shrink-0"
              >
                <FileSpreadsheet className="w-4 h-4" />
                <span>تصدير تفاصيل المحلات (Excel)</span>
              </button>

              <select
                value={delegateFilter}
                onChange={(e) => setDelegateFilter(e.target.value)}
                className={`px-3 py-1.5 rounded-xl border text-xs font-bold ${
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
            <Search className="absolute right-3 top-2 w-4 h-4 text-slate-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="بحث باسم المنتج، الكود، المحل..."
              className={`w-full pr-9 pl-3 py-1.5 rounded-xl border text-xs font-bold ${
                isDarkMode
                  ? 'bg-slate-800 border-slate-600 text-white placeholder-slate-400'
                  : 'bg-white border-slate-300 text-slate-900 placeholder-slate-400'
              }`}
            />
          </div>
        </div>
      </div>

      {/* Cards Grid */}
      {visibleRequests.length === 0 ? (
        <div className="text-center py-8 text-slate-600 dark:text-slate-300 font-bold text-xs bg-white/50 dark:bg-slate-800/60 rounded-xl border border-dashed border-slate-300 dark:border-slate-600">
          {isAdminViewer
            ? 'لا توجد طلبات منتجات بروتين أو منتجات جديدة مرسلة حالياً.'
            : 'لم تقم بإرسال أي طلبات منتجات بروتين بعد. يمكنك الإرسال عبر الزر المجاور لـ «تعريف جديد» أعلى الصفحة.'}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
          {visibleRequests.map((rec) => {
            const isApproved = rec.status === 'approved';
            const isRejected = rec.status === 'rejected';
            const isCompensated = rec.status === 'compensated';
            const isUpdating = updatingStatusId === rec.id;
            const isRejectingThis = rejectingId === rec.id;
            const isConfirmingDel = confirmDeleteId === rec.id;

            return (
              <div
                key={rec.id}
                className={`p-3.5 rounded-2xl border shadow-xs transition-all space-y-2.5 flex flex-col justify-between ${
                  isDarkMode
                    ? isApproved
                      ? 'bg-emerald-950/30 border-emerald-700/70'
                      : isRejected
                      ? 'bg-rose-950/30 border-rose-700/70'
                      : isCompensated
                      ? 'bg-amber-950/30 border-amber-700/70'
                      : 'bg-slate-800/80 border-slate-700'
                    : isApproved
                    ? 'bg-emerald-50/70 border-emerald-200'
                    : isRejected
                    ? 'bg-rose-50/70 border-rose-200'
                    : isCompensated
                    ? 'bg-amber-50/70 border-amber-200'
                    : 'bg-white border-slate-200'
                }`}
              >
                {/* Top: Delegate Name + Status Badge */}
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="w-2 h-2 rounded-full bg-teal-500 shrink-0"></span>
                    <span className="text-[11px] font-black text-slate-700 dark:text-slate-200 truncate">
                      {rec.delegateName} {rec.delegateCode ? `(${rec.delegateCode})` : ''}
                    </span>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-black border ${
                        isApproved
                          ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300 border-emerald-300 dark:border-emerald-700'
                          : isRejected
                          ? 'bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300 border-rose-300 dark:border-rose-700'
                          : isCompensated
                          ? 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300 border-amber-300 dark:border-amber-700'
                          : 'bg-teal-100 text-teal-800 dark:bg-teal-950 dark:text-teal-300 border-teal-300 dark:border-teal-700'
                      }`}
                    >
                      {isApproved
                        ? 'موافقة ✓'
                        : isRejected
                        ? 'رفض ✕'
                        : isCompensated
                        ? 'تم تعويض 🔄'
                        : 'قيد المراجعة ⏳'}
                    </span>

                    {isAdminViewer && (
                      isConfirmingDel ? (
                        <div className="flex items-center gap-1 bg-rose-500/20 p-0.5 rounded-lg">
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
                          className="p-1 text-slate-400 hover:text-rose-600 transition-colors cursor-pointer"
                          title="حذف الطلب"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )
                    )}
                  </div>
                </div>

                {/* Product Name & Code */}
                <div className="space-y-0.5">
                  <div className="flex items-center justify-between gap-1">
                    <h4 className="text-sm font-black text-slate-900 dark:text-white leading-tight">
                      {rec.productName}
                    </h4>
                    <span className="font-mono text-xs font-black text-cyan-600 dark:text-cyan-400 shrink-0">
                      {rec.productCode}
                    </span>
                  </div>
                  {rec.pieceCount && rec.pieceCount > 0 ? (
                    <div className="text-[11px] font-black text-teal-700 dark:text-teal-300">
                      الكمية المطلوبة: <span className="underline">{rec.pieceCount} قطعة</span>
                    </div>
                  ) : null}
                </div>

                {/* Shop Info */}
                <div className="p-2.5 rounded-xl bg-slate-100 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 space-y-1 text-xs">
                  <div className="flex items-center gap-1.5 font-black text-slate-900 dark:text-white">
                    <Store className="w-3.5 h-3.5 text-teal-500 shrink-0" />
                    <span>{rec.shopName} {rec.customerCode ? `(كود: ${rec.customerCode})` : ''}</span>
                  </div>
                  <div className="flex items-start gap-1.5 text-slate-500 dark:text-slate-400 text-[11px]">
                    <MapPin className="w-3.5 h-3.5 text-rose-500 shrink-0 mt-0.5" />
                    <span className="leading-snug">{rec.customerAddress}</span>
                  </div>
                </div>

                {/* Rejection reason if rejected */}
                {isRejected && rec.rejectionReason && (
                  <div className="p-2 rounded-lg bg-rose-500/10 border border-rose-300 dark:border-rose-800 text-rose-800 dark:text-rose-300 text-[11px] font-bold">
                    سبب الرفض: {rec.rejectionReason}
                  </div>
                )}

                {/* 4 Photo Thumbnails */}
                <div className="grid grid-cols-4 gap-1.5 pt-1">
                  {(rec.images || []).map((imgUrl, imgIdx) => {
                    const slotLabel = PHOTO_SLOT_BADGES[imgIdx] || `صورة ${imgIdx + 1}`;
                    return (
                      <div
                        key={imgIdx}
                        onClick={() =>
                          setPreviewImage({
                            src: imgUrl,
                            title: `${slotLabel} - ${rec.productName}`,
                            subtitle: `المحل: ${rec.shopName} | المندوب: ${rec.delegateName}`,
                          })
                        }
                        className="relative group aspect-square rounded-lg overflow-hidden border border-slate-200 dark:border-slate-700 bg-black/10 cursor-pointer"
                      >
                        {imgUrl ? (
                          <img
                            src={imgUrl}
                            alt={slotLabel}
                            className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                          />
                        ) : (
                          <div className="w-full h-full flex items-center justify-center text-[9px] text-slate-400">
                            لا توجد
                          </div>
                        )}
                        <span className="absolute bottom-0 inset-x-0 bg-black/60 text-white text-[8px] font-bold text-center py-0.5">
                          {slotLabel}
                        </span>
                      </div>
                    );
                  })}
                </div>

                {/* Timestamp */}
                <div className="text-[10px] text-slate-400 font-mono text-left pt-0.5">
                  {formatEnglishDateTime(rec.timestamp || rec.createdAt, rec.dateString)}
                </div>

                {/* Admin Actions Bar */}
                {isAdminViewer && (
                  <div className="pt-2 border-t border-slate-200 dark:border-slate-700 flex flex-col gap-1.5">
                    <div className="grid grid-cols-3 gap-1.5">
                      <button
                        type="button"
                        disabled={isUpdating}
                        onClick={() => handleUpdateStatus(rec, 'approved')}
                        className={`py-1.5 px-1 rounded-xl text-[10.5px] font-black flex items-center justify-center gap-1 transition-all cursor-pointer disabled:opacity-50 ${
                          isApproved
                            ? 'bg-emerald-600 text-white shadow-xs'
                            : 'bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30'
                        }`}
                      >
                        {isUpdating ? <Loader2 className="w-3 h-3 animate-spin" /> : <CheckCircle2 className="w-3 h-3" />}
                        <span>موافقة</span>
                      </button>

                      <button
                        type="button"
                        disabled={isUpdating}
                        onClick={() => handleUpdateStatus(rec, 'compensated')}
                        className={`py-1.5 px-1 rounded-xl text-[10.5px] font-black flex items-center justify-center gap-1 transition-all cursor-pointer disabled:opacity-50 ${
                          isCompensated
                            ? 'bg-amber-500 text-slate-950 shadow-xs'
                            : 'bg-amber-500/15 hover:bg-amber-500/25 text-amber-700 dark:text-amber-300 border border-amber-500/30'
                        }`}
                      >
                        {isUpdating ? <Loader2 className="w-3 h-3 animate-spin" /> : <RefreshCw className="w-3 h-3" />}
                        <span>تعويض</span>
                      </button>

                      <button
                        type="button"
                        disabled={isUpdating}
                        onClick={() => setRejectingId(rejectingId === rec.id ? null : rec.id)}
                        className={`py-1.5 px-1 rounded-xl text-[10.5px] font-black flex items-center justify-center gap-1 transition-all cursor-pointer disabled:opacity-50 ${
                          isRejected
                            ? 'bg-rose-600 text-white shadow-xs'
                            : 'bg-rose-500/15 hover:bg-rose-500/25 text-rose-700 dark:text-rose-300 border border-rose-500/30'
                        }`}
                      >
                        <XCircle className="w-3 h-3" />
                        <span>رفض</span>
                      </button>
                    </div>

                    {isAdminViewer && isRejectingThis && (
                      <div
                        className={`p-2 rounded-xl border space-y-1.5 ${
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
                          className={`w-full px-2.5 py-1 rounded-lg border text-[11px] font-bold ${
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
                            className="px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-500 disabled:opacity-60 text-white text-[10px] font-black cursor-pointer"
                          >
                            {isUpdating ? 'جاري الإرسال...' : 'تأكيد الرفض'}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setRejectingId(null);
                              setRejectionReasonInput('');
                            }}
                            className="px-2.5 py-1 rounded-lg bg-slate-200 dark:bg-slate-700 text-slate-800 dark:text-slate-100 text-[10px] font-bold cursor-pointer"
                          >
                            إلغاء
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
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
                  <h4 className="text-sm sm:text-base font-black">تصدير تفاصيل طلبات منتجات البروتين للمحلات</h4>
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
                          <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${isSelected ? 'bg-white/20 text-white' : 'bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-300'}`}>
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
                    المندوب المحدد: <strong className="text-purple-600 dark:text-purple-400">{selectedExportDelegate}</strong>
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
                      onClick={() => setSelectedExportShops(exportShopsForSelectedDelegate.map(s => s.shopName))}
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
                          setSelectedExportShops(prev =>
                            isChecked ? prev.filter(n => n !== shop.shopName) : [...prev, shop.shopName]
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
};

export default ProteinProductRequestsSection;
