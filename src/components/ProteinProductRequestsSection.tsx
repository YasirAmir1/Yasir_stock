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
} from 'lucide-react';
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

      // Dispatch notification to the submitting representative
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

        {/* Filters */}
        <div className="w-full sm:w-auto flex flex-wrap items-center gap-2">
          {isAdminViewer && (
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
                  isApproved
                    ? isDarkMode
                      ? 'bg-emerald-950/45 border-emerald-600/80'
                      : 'bg-emerald-50/75 border-emerald-300'
                    : isCompensated
                    ? isDarkMode
                      ? 'bg-indigo-950/45 border-indigo-600/80'
                      : 'bg-indigo-50/75 border-indigo-300'
                    : isRejected
                    ? isDarkMode
                      ? 'bg-rose-950/45 border-rose-600/80'
                      : 'bg-rose-50/75 border-rose-300'
                    : isDarkMode
                    ? 'bg-slate-800/90 border-slate-600 hover:border-teal-400'
                    : 'bg-white border-teal-200 hover:border-teal-400'
                }`}
              >
                <div className="space-y-2">
                  {/* Top Row: Product Name + Code + Status */}
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h4 className="font-black text-xs sm:text-sm text-slate-900 dark:text-white flex items-center gap-1.5">
                        <Sparkles className="w-4 h-4 text-teal-600 dark:text-teal-400 shrink-0" />
                        <span className="truncate">{rec.productName}</span>
                      </h4>
                      <div className="flex flex-wrap items-center gap-1.5 mt-1">
                        <p className="text-[11px] font-mono font-bold text-slate-700 dark:text-teal-300">
                          كود المنتج: {rec.productCode || 'غير متوفر'}
                        </p>
                        {typeof rec.pieceCount === 'number' && rec.pieceCount > 0 && (
                          <span
                            className={`px-2 py-0.5 rounded-md text-[10px] font-black border tabular-nums ${
                              isDarkMode
                                ? 'bg-sky-950/70 border-sky-500/50 text-sky-200'
                                : 'bg-sky-50 border-sky-300 text-sky-900'
                            }`}
                          >
                            عدد القطع: {rec.pieceCount} قطعة
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-col items-end gap-1 shrink-0">
                      <span
                        className={`px-2.5 py-0.5 rounded-md text-[10px] font-black border ${
                          isApproved
                            ? 'bg-emerald-500/20 text-emerald-800 dark:text-emerald-200 border-emerald-500/50'
                            : isCompensated
                            ? 'bg-indigo-500/20 text-indigo-800 dark:text-indigo-200 border-indigo-500/50'
                            : isRejected
                            ? 'bg-rose-500/20 text-rose-800 dark:text-rose-200 border-rose-500/50'
                            : 'bg-amber-500/20 text-amber-800 dark:text-amber-200 border-amber-500/50'
                        }`}
                      >
                        {isApproved
                          ? 'موافقة ✓'
                          : isCompensated
                          ? 'تم تعويض 🔄'
                          : isRejected
                          ? 'رفض ✕'
                          : 'قيد المراجعة ⏳'}
                      </span>
                    </div>
                  </div>

                  {/* Rejection Reason */}
                  {isRejected && rec.rejectionReason && (
                    <div
                      className={`p-2 rounded-xl border text-[11px] font-bold ${
                        isDarkMode
                          ? 'bg-rose-900/50 border-rose-600/70 text-rose-100'
                          : 'bg-rose-100/80 border-rose-300 text-rose-900'
                      }`}
                    >
                      سبب الرفض: {rec.rejectionReason}
                    </div>
                  )}

                  {/* Customer / Shop & Code & Address */}
                  <div className="text-[11px] font-bold text-slate-800 dark:text-slate-100 space-y-0.5">
                    <div className="flex items-center justify-between gap-1.5 flex-wrap">
                      <p className="flex items-center gap-1 min-w-0">
                        <Store className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400 shrink-0" />
                        <span className="truncate">الزبون: {rec.shopName}</span>
                      </p>
                      {rec.customerCode && (
                        <span
                          dir="ltr"
                          className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-bold border shrink-0 ${
                            isDarkMode
                              ? 'bg-slate-900/80 border-slate-600 text-teal-300'
                              : 'bg-teal-50 border-teal-200 text-teal-900'
                          }`}
                        >
                          كود: {rec.customerCode}
                        </span>
                      )}
                    </div>
                    <p className="flex items-center gap-1 text-slate-700 dark:text-slate-200">
                      <MapPin className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400 shrink-0" />
                      <span>العنوان: {rec.customerAddress}</span>
                    </p>
                  </div>

                  {/* Rep Name & Reviewer Info */}
                  <div className="flex flex-wrap items-center justify-between gap-1 text-[11px] font-bold text-slate-600 dark:text-slate-300">
                    <span>
                      المندوب:{' '}
                      <span className="text-slate-900 dark:text-white font-black">
                        {rec.delegateName}
                      </span>
                    </span>
                    {rec.reviewedBy && rec.status !== 'pending' && (
                      <span className="text-[10px] text-slate-600 dark:text-slate-300">
                        المراجع: {rec.reviewedBy}
                      </span>
                    )}
                  </div>

                  {/* 4 Images Grid */}
                  {rec.images && rec.images.length > 0 && (
                    <div className="grid grid-cols-4 gap-1.5 pt-1">
                      {rec.images.map((imgSrc, imgIdx) => (
                        <button
                          key={`req-img-${imgIdx}`}
                          type="button"
                          onClick={() =>
                            setPreviewImage({
                              src: imgSrc,
                              title: `صورة #${imgIdx + 1} (${PHOTO_SLOT_BADGES[imgIdx] || 'المنتج'}) — ${rec.productName}`,
                              subtitle: `الزبون: ${rec.shopName}${
                                rec.customerCode ? ` (${rec.customerCode})` : ''
                              } • المندوب: ${rec.delegateName}${
                                rec.pieceCount ? ` • عدد القطع: ${rec.pieceCount} قطعة` : ''
                              }`,
                            })
                          }
                          className="group relative rounded-lg overflow-hidden border border-slate-300 dark:border-slate-600 aspect-square bg-slate-100 dark:bg-slate-900 cursor-pointer hover:border-teal-400 transition-colors"
                        >
                          <img src={imgSrc} alt={`صورة ${imgIdx + 1}`} className="w-full h-full object-cover" />
                          <span className="absolute bottom-0 inset-x-0 bg-black/75 text-white text-[8.5px] font-black py-0.5 text-center truncate px-0.5">
                            {PHOTO_SLOT_BADGES[imgIdx] || `#${imgIdx + 1}`}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {/* Footer Timestamp & Admin / Data Entry Controls */}
                <div className="pt-2 border-t border-slate-200/80 dark:border-slate-700 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span
                      dir="ltr"
                      className="text-[10px] text-slate-600 dark:text-slate-300 font-mono font-bold"
                    >
                      {formatEnglishDateTime(rec.createdAt || rec.timestamp, rec.dateString)}
                    </span>

                    <div className="flex items-center gap-1 flex-wrap">
                      {isAdminViewer && (
                        <>
                          <button
                            type="button"
                            disabled={isUpdating}
                            onClick={() => handleUpdateStatus(rec, 'approved')}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white text-[10px] font-black cursor-pointer shadow-xs"
                          >
                            {isUpdating ? (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            ) : (
                              <CheckCircle2 className="w-3 h-3" />
                            )}
                            <span>موافقة</span>
                          </button>

                          <button
                            type="button"
                            disabled={isUpdating}
                            onClick={() => handleUpdateStatus(rec, 'compensated')}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-60 text-white text-[10px] font-black cursor-pointer shadow-xs"
                          >
                            <RefreshCw className="w-3 h-3" />
                            <span>تم تعويض</span>
                          </button>

                          <button
                            type="button"
                            disabled={isUpdating}
                            onClick={() => {
                              setRejectingId(isRejectingThis ? null : rec.id);
                              setRejectionReasonInput('');
                            }}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-rose-600 hover:bg-rose-500 disabled:opacity-60 text-white text-[10px] font-black cursor-pointer shadow-xs"
                          >
                            <XCircle className="w-3 h-3" />
                            <span>رفض</span>
                          </button>

                          {isConfirmingDel ? (
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => handleDeleteRequest(rec)}
                                className="px-2 py-0.5 rounded-md bg-rose-600 hover:bg-rose-500 text-white text-[10px] font-black cursor-pointer"
                              >
                                تأكيد
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(null)}
                                className="px-2 py-0.5 rounded-md bg-slate-200 dark:bg-slate-700 text-slate-800 dark:text-slate-100 text-[10px] font-bold cursor-pointer"
                              >
                                إلغاء
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(rec.id)}
                              className="p-1 text-slate-500 dark:text-slate-300 hover:text-rose-500 dark:hover:text-rose-400 transition-colors rounded-lg cursor-pointer"
                              title="حذف الطلب"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </>
                      )}
                    </div>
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
              </div>
            );
          })}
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
