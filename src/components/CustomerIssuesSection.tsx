import React, { useEffect, useMemo, useState } from 'react';
import {
  collection,
  deleteDoc,
  doc,
  limit,
  orderBy,
  query,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Hash,
  Loader2,
  MapPin,
  MessageSquareText,
  Plus,
  Route as RouteIcon,
  Search,
  Send,
  Store,
  Trash2,
  User,
  X,
} from 'lucide-react';
import { db } from '../lib/firebase';
import {
  cleanFirestoreData,
  logFirestoreErrorGracefully,
  safeOnSnapshot,
} from '../lib/firestoreUtils';
import { CustomerIssue, CustomerIssueStatus, RouteItem } from '../types';
import { formatEnglishDateTime } from '../utils/dateUtils';
import { parseArabicDigits } from '../utils/numberUtils';
import { getEffectiveRouteDay } from '../utils/routeUtils';

interface CustomerIssuesSectionProps {
  routes: RouteItem[];
  isAdminOrDataEntry: boolean;
  isStrictAdmin: boolean;
  currentUserName: string;
  currentUserRole: 'admin' | 'dataEntry';
  isDarkMode: boolean;
  onNotify?: (title: string, message: string, type?: 'success' | 'info') => void;
  openAddModalTrigger?: number;
}

const COLLECTION_NAME = 'customer_issues';

const normalizeText = (val?: string | null): string =>
  String(val || '')
    .trim()
    .toLowerCase()
    .replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d).toString())
    .replace(/[۰-۹]/g, (d) => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d).toString())
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/[يىی]/g, 'ي')
    .replace(/[\u064B-\u065F\u0670ـ]/g, '')
    .replace(/\s+/g, ' ');

const normalizeCode = (val?: string | null): string => {
  const parsed = parseArabicDigits(String(val || '')).trim().toLowerCase();
  const compact = parsed.replace(/\s+/g, '');
  if (!compact) return '';
  return compact.replace(/^0+(?=\d)/, '');
};

export const CustomerIssuesSection: React.FC<CustomerIssuesSectionProps> = React.memo(({
  routes,
  isAdminOrDataEntry,
  isStrictAdmin,
  currentUserName,
  currentUserRole,
  isDarkMode,
  onNotify,
  openAddModalTrigger,
}) => {
  const [issues, setIssues] = useState<CustomerIssue[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [statusFilter, setStatusFilter] = useState<'all' | CustomerIssueStatus>('all');
  const [delegateFilter, setDelegateFilter] = useState<string>('');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [updatingId, setUpdatingId] = useState<string | null>(null);
  const [expandedResolvedIds, setExpandedResolvedIds] = useState<Set<string>>(() => new Set());

  // Add Issue Modal State
  const [showAddModal, setShowAddModal] = useState<boolean>(false);
  const [codeInput, setCodeInput] = useState<string>('');
  const [selectedRouteOverride, setSelectedRouteOverride] = useState<RouteItem | null>(null);
  const [manualName, setManualName] = useState<string>('');
  const [manualDelegate, setManualDelegate] = useState<string>('');
  const [manualPath, setManualPath] = useState<string>('');
  const [manualAddress, setManualAddress] = useState<string>('');
  const [issueNoteInput, setIssueNoteInput] = useState<string>('');
  const [formError, setFormError] = useState<string>('');
  const [isSaving, setIsSaving] = useState<boolean>(false);

  // Strictly block non-admin / non-data-entry users from subscribing or rendering
  useEffect(() => {
    if (!isAdminOrDataEntry) {
      setIssues([]);
      setIsLoading(false);
      return;
    }

    setIsLoading(true);
    const q = query(
      collection(db, COLLECTION_NAME),
      orderBy('createdAt', 'desc'),
      limit(200)
    );

    const unsub = safeOnSnapshot(
      q,
      (snap: any) => {
        const list: CustomerIssue[] = [];
        snap.forEach((d: any) => {
          const data = d.data() || {};
          list.push({
            id: d.id,
            customerCode: String(data.customerCode || ''),
            customerName: String(data.customerName || ''),
            delegateName: String(data.delegateName || ''),
            delegateCode: data.delegateCode ? String(data.delegateCode) : undefined,
            path: String(data.path || ''),
            customerAddress: String(data.customerAddress || ''),
            issueNote: String(data.issueNote || ''),
            status:
              data.status === 'resolved'
                ? 'resolved'
                : data.status === 'jira_sent'
                ? 'jira_sent'
                : 'open',
            createdBy: String(data.createdBy || ''),
            createdByRole: data.createdByRole === 'admin' ? 'admin' : 'dataEntry',
            createdAt: Number(data.createdAt) || 0,
            dateString: String(data.dateString || ''),
            jiraSentBy: data.jiraSentBy ? String(data.jiraSentBy) : undefined,
            jiraSentAt: data.jiraSentAt ? Number(data.jiraSentAt) : undefined,
            resolvedBy: data.resolvedBy ? String(data.resolvedBy) : undefined,
            resolvedAt: data.resolvedAt ? Number(data.resolvedAt) : undefined,
          });
        });
        setIssues(list);
        setIsLoading(false);
      },
      (err: any) => {
        logFirestoreErrorGracefully(err, COLLECTION_NAME);
        setIsLoading(false);
      },
      COLLECTION_NAME
    );

    return () => unsub();
  }, [isAdminOrDataEntry]);

  // Close modal with Escape key
  useEffect(() => {
    if (!showAddModal) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowAddModal(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showAddModal]);

  // Fast lookup map by normalized customer code
  const routeLookup = useMemo(() => {
    const byNormCode = new Map<string, RouteItem>();
    for (const r of routes) {
      const nc = normalizeCode(r.customerCode);
      if (nc && !byNormCode.has(nc)) {
        byNormCode.set(nc, r);
      }
    }
    return byNormCode;
  }, [routes]);

  const normalizedInputCode = normalizeCode(codeInput);

  const exactMatchedRoute = useMemo(() => {
    if (selectedRouteOverride && normalizeCode(selectedRouteOverride.customerCode) === normalizedInputCode) {
      return selectedRouteOverride;
    }
    if (!normalizedInputCode) return null;
    return routeLookup.get(normalizedInputCode) || null;
  }, [normalizedInputCode, routeLookup, selectedRouteOverride]);

  const partialSuggestions = useMemo(() => {
    if (!normalizedInputCode || exactMatchedRoute) return [];
    const matches: RouteItem[] = [];
    for (const r of routes) {
      const nc = normalizeCode(r.customerCode);
      const nn = normalizeText(r.customerName);
      if ((nc && nc.includes(normalizedInputCode)) || (nn && nn.includes(normalizeText(codeInput)))) {
        matches.push(r);
        if (matches.length >= 6) break;
      }
    }
    return matches;
  }, [normalizedInputCode, codeInput, exactMatchedRoute, routes]);

  const openModal = () => {
    setCodeInput('');
    setSelectedRouteOverride(null);
    setManualName('');
    setManualDelegate('');
    setManualPath('');
    setManualAddress('');
    setIssueNoteInput('');
    setFormError('');
    setShowAddModal(true);
  };

  useEffect(() => {
    if (!isAdminOrDataEntry || !openAddModalTrigger) return;
    setCodeInput('');
    setSelectedRouteOverride(null);
    setManualName('');
    setManualDelegate('');
    setManualPath('');
    setManualAddress('');
    setIssueNoteInput('');
    setFormError('');
    setShowAddModal(true);
  }, [openAddModalTrigger, isAdminOrDataEntry]);

  const handleSelectSuggestion = (route: RouteItem) => {
    setSelectedRouteOverride(route);
    setCodeInput(route.customerCode || '');
    setFormError('');
  };

  const handleSaveIssue = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdminOrDataEntry || isSaving) return;

    const finalCode = (exactMatchedRoute?.customerCode || parseArabicDigits(codeInput).trim()).trim();
    const finalNote = issueNoteInput.trim();
    if (!finalCode) {
      setFormError('يرجى إدخال كود الزبون أولاً.');
      return;
    }
    if (!finalNote) {
      setFormError('يرجى كتابة الملاحظة أو وصف المشكلة.');
      return;
    }

    const finalName = (exactMatchedRoute?.customerName || manualName).trim();
    const finalDelegate = (exactMatchedRoute?.delegateName || manualDelegate).trim();
    const finalPath = (
      exactMatchedRoute
        ? getEffectiveRouteDay(exactMatchedRoute) || exactMatchedRoute.path || exactMatchedRoute.originalPath || ''
        : manualPath
    ).trim();
    const finalAddress = (exactMatchedRoute?.customerAddress || manualAddress).trim();

    setIsSaving(true);
    setFormError('');
    try {
      const now = Date.now();
      const dateString = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Baghdad' }).format(new Date(now));
      const id = `issue_${now}_${Math.random().toString(36).slice(2, 7)}`;

      const payload: CustomerIssue = cleanFirestoreData({
        id,
        customerCode: finalCode,
        customerName: finalName || 'غير محدد',
        delegateName: finalDelegate || 'غير محدد',
        delegateCode: exactMatchedRoute?.delegateCode || '',
        path: finalPath || 'غير محدد',
        customerAddress: finalAddress || 'غير محدد',
        issueNote: finalNote,
        status: 'open',
        createdBy: currentUserName || (currentUserRole === 'admin' ? 'الأدمن' : 'مدخل البيانات'),
        createdByRole: currentUserRole,
        createdAt: now,
        dateString,
      });

      await setDoc(doc(db, COLLECTION_NAME, id), payload);
      setShowAddModal(false);
      onNotify?.(
        'تم تسجيل ومشاركة المشكلة ✓',
        `تم حفظ مشكلة الزبون (${payload.customerName} - كود ${payload.customerCode}) وإظهارها للأدمن ومدخل البيانات.`,
        'success'
      );
    } catch (err) {
      logFirestoreErrorGracefully(err, 'save_customer_issue');
      setFormError('تعذر حفظ المشكلة حالياً. يرجى المحاولة مرة أخرى.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleChangeStatus = async (issue: CustomerIssue, nextStatus: CustomerIssueStatus) => {
    if (!isAdminOrDataEntry || updatingId === issue.id || issue.status === nextStatus) return;
    setUpdatingId(issue.id);
    try {
      const now = Date.now();
      const actor = currentUserName || 'الإدارة';
      const patch: Partial<CustomerIssue> = {
        status: nextStatus,
        ...(nextStatus === 'resolved'
          ? { resolvedBy: actor, resolvedAt: now }
          : { resolvedBy: '', resolvedAt: 0 }),
        ...(nextStatus === 'jira_sent'
          ? { jiraSentBy: actor, jiraSentAt: now }
          : {}),
      };

      await updateDoc(doc(db, COLLECTION_NAME, issue.id), cleanFirestoreData(patch));

      setExpandedResolvedIds((prev) => {
        const next = new Set(prev);
        next.delete(issue.id);
        return next;
      });

      const titleMap: Record<CustomerIssueStatus, string> = {
        open: 'قيد المراجعة',
        jira_sent: 'تم ارسال جيرا ✓',
        resolved: 'تم الحل ✓',
      };
      onNotify?.(
        titleMap[nextStatus],
        `تم تحديث حالة مشكلة الزبون (${issue.customerName} - كود ${issue.customerCode}).`,
        nextStatus === 'resolved' ? 'success' : 'info'
      );
    } catch (err) {
      logFirestoreErrorGracefully(err, 'update_customer_issue_status');
      onNotify?.('خطأ', 'تعذر تحديث حالة المشكلة.', 'info');
    } finally {
      setUpdatingId(null);
    }
  };

  const toggleExpandResolved = (issueId: string) => {
    setExpandedResolvedIds((prev) => {
      const next = new Set(prev);
      if (next.has(issueId)) {
        next.delete(issueId);
      } else {
        next.add(issueId);
      }
      return next;
    });
  };

  const handleDeleteIssue = async (issue: CustomerIssue) => {
    if (!isAdminOrDataEntry) return;
    try {
      await deleteDoc(doc(db, COLLECTION_NAME, issue.id));
      setConfirmDeleteId(null);
      onNotify?.('تم الحذف', `تم حذف سجل مشكلة الزبون (${issue.customerName}).`, 'info');
    } catch (err) {
      logFirestoreErrorGracefully(err, 'delete_customer_issue');
      onNotify?.('خطأ', 'تعذر حذف المشكلة.', 'info');
    }
  };

  const openCount = useMemo(
    () => issues.filter((i) => i.status === 'open').length,
    [issues]
  );
  const jiraSentCount = useMemo(
    () => issues.filter((i) => i.status === 'jira_sent').length,
    [issues]
  );
  const resolvedCount = useMemo(
    () => issues.filter((i) => i.status === 'resolved').length,
    [issues]
  );

  const delegateOptions = useMemo(() => {
    const set = new Set<string>();
    issues.forEach((i) => {
      if (i.delegateName && i.delegateName !== 'غير محدد') set.add(i.delegateName);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'ar'));
  }, [issues]);

  const filteredIssues = useMemo(() => {
    const q = normalizeText(searchQuery);
    return issues.filter((item) => {
      if (statusFilter !== 'all' && item.status !== statusFilter) return false;
      if (delegateFilter && item.delegateName !== delegateFilter) return false;
      if (!q) return true;
      const hay = normalizeText(
        `${item.customerCode} ${item.customerName} ${item.delegateName} ${item.path} ${item.customerAddress} ${item.issueNote} ${item.createdBy}`
      );
      return hay.includes(q);
    });
  }, [issues, statusFilter, delegateFilter, searchQuery]);

  if (!isAdminOrDataEntry) {
    return null;
  }

  return (
    <div
      className={`mt-6 p-3 sm:p-5 rounded-2xl border shadow-md space-y-3 sm:space-y-4 ${
        isDarkMode
          ? 'bg-gradient-to-br from-slate-900 via-slate-800/95 to-slate-900 border-amber-700/60'
          : 'bg-gradient-to-br from-amber-50/75 via-white to-slate-50 border-amber-200'
      }`}
      dir="rtl"
    >
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-3 pb-3 border-b border-amber-200/70 dark:border-slate-700/80">
        <div className="flex items-start sm:items-center gap-2.5 sm:gap-3 min-w-0">
          <div className="p-2 sm:p-2.5 rounded-xl bg-amber-500 text-slate-950 shadow-sm shadow-amber-500/30 shrink-0">
            <AlertTriangle className="w-5 h-5 sm:w-6 sm:h-6" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 sm:gap-2 flex-wrap">
              <h3 className="text-sm sm:text-lg font-black text-slate-900 dark:text-white leading-tight">
                مشاكل الزبائن وملاحظاتهم
              </h3>
              <span className="px-2 py-0.5 rounded-md text-[10px] font-black bg-amber-500/20 text-amber-800 dark:text-amber-300 border border-amber-400/50 tabular-nums">
                قيد المراجعة: {openCount}
              </span>
              <span className="px-2 py-0.5 rounded-md text-[10px] font-black bg-blue-500/15 text-blue-700 dark:text-blue-300 border border-blue-400/45 tabular-nums">
                جيرا: {jiraSentCount}
              </span>
              <span className="px-2 py-0.5 rounded-md text-[10px] font-black bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-400/40 tabular-nums">
                تم الحل: {resolvedCount}
              </span>
            </div>
            <p className="text-[11px] sm:text-xs text-slate-600 dark:text-slate-300 font-bold mt-0.5 leading-snug">
              مشتركة بين الأدمن ومدخل البيانات فقط — أدخل كود الزبون لجلب بيانات مساره ومشاركة مشكلته فوراً.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={openModal}
          className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 sm:py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 active:scale-[0.98] text-slate-950 text-xs sm:text-sm font-black shadow-sm shadow-amber-500/30 transition-all cursor-pointer shrink-0 w-full sm:w-auto"
        >
          <Plus className="w-4 h-4 shrink-0" />
          <span>إضافة مشكلة زبون</span>
        </button>
      </div>

      {/* Filters Toolbar */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-2 items-center">
        <div className="lg:col-span-6 grid grid-cols-2 sm:grid-cols-4 gap-0.5 p-0.5 rounded-xl bg-slate-200/80 dark:bg-slate-800 text-[10.5px] sm:text-[11px] font-black">
          <button
            type="button"
            onClick={() => setStatusFilter('all')}
            className={`py-1.5 px-1 rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
              statusFilter === 'all'
                ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            الكل ({issues.length})
          </button>
          <button
            type="button"
            onClick={() => setStatusFilter('open')}
            className={`py-1.5 px-1 rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
              statusFilter === 'open'
                ? 'bg-amber-500 text-slate-950 shadow-xs'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            قيد المراجعة ({openCount})
          </button>
          <button
            type="button"
            onClick={() => setStatusFilter('jira_sent')}
            className={`py-1.5 px-1 rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
              statusFilter === 'jira_sent'
                ? 'bg-blue-600 text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            تم ارسال جيرا ({jiraSentCount})
          </button>
          <button
            type="button"
            onClick={() => setStatusFilter('resolved')}
            className={`py-1.5 px-1 rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
              statusFilter === 'resolved'
                ? 'bg-emerald-600 text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            تم الحل ({resolvedCount})
          </button>
        </div>

        <div className="lg:col-span-2">
          <select
            value={delegateFilter}
            onChange={(e) => setDelegateFilter(e.target.value)}
            className={`w-full px-2.5 py-2 rounded-xl border text-xs font-bold outline-none focus:ring-2 focus:ring-amber-500 ${
              isDarkMode
                ? 'bg-slate-900 border-slate-700 text-white'
                : 'bg-white border-slate-300 text-slate-900'
            }`}
          >
            <option value="">جميع المناديب</option>
            {delegateOptions.map((del) => (
              <option key={del} value={del}>
                {del}
              </option>
            ))}
          </select>
        </div>

        <div className="lg:col-span-4 relative">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="بحث بالكود، اسم الزبون، المندوب، المسار أو الملاحظة..."
            className={`w-full pr-8 pl-3 py-2 rounded-xl border text-xs font-bold outline-none focus:ring-2 focus:ring-amber-500 ${
              isDarkMode
                ? 'bg-slate-900 border-slate-700 text-white placeholder-slate-400'
                : 'bg-white border-slate-300 text-slate-900 placeholder-slate-400'
            }`}
          />
        </div>
      </div>

      {/* Issues List */}
      {isLoading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2.5 animate-pulse">
          {[0, 1, 2].map((i) => (
            <div
              key={i}
              className={`h-32 rounded-2xl border ${
                isDarkMode ? 'bg-slate-800/60 border-slate-700' : 'bg-white border-slate-200'
              }`}
            />
          ))}
        </div>
      ) : filteredIssues.length === 0 ? (
        <div className="text-center py-7 px-3 text-slate-500 dark:text-slate-400 font-bold text-xs bg-white/50 dark:bg-slate-900/40 rounded-xl border border-dashed border-slate-300 dark:border-slate-700">
          {issues.length === 0
            ? 'لا توجد مشاكل زبائن مسجلة حالياً. اضغط «إضافة مشكلة زبون» لتسجيل مشكلة ومشاركتها مع الأدمن.'
            : 'لا توجد نتائج مطابقة للبحث أو الفلتر المحدد.'}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2.5 sm:gap-3 items-start">
          {filteredIssues.map((issue) => {
            const isResolved = issue.status === 'resolved';
            const isJiraSent = issue.status === 'jira_sent';
            const isInReview = issue.status === 'open';
            const isCollapsed = isResolved && !expandedResolvedIds.has(issue.id);
            const isUpdating = updatingId === issue.id;
            const canDelete = isStrictAdmin || issue.createdBy === currentUserName;

            const statusAccentBar = isResolved
              ? 'bg-emerald-500'
              : isJiraSent
              ? 'bg-blue-600'
              : 'bg-amber-500';

            const statusBadgeClass = isResolved
              ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/35'
              : isJiraSent
              ? 'bg-blue-500/15 text-blue-700 dark:text-blue-300 border-blue-500/35'
              : 'bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-500/40';

            const statusLabel = isResolved
              ? 'تم الحل ✓'
              : isJiraSent
              ? 'تم ارسال جيرا'
              : 'قيد المراجعة';

            const cardBorderClass = isResolved
              ? isDarkMode
                ? 'bg-emerald-950/25 border-emerald-700/60'
                : 'bg-emerald-50/50 border-emerald-300/80'
              : isJiraSent
              ? isDarkMode
                ? 'bg-blue-950/20 border-blue-600/60'
                : 'bg-white border-blue-300/90 shadow-xs'
              : isDarkMode
              ? 'bg-slate-900/95 border-amber-500/50'
              : 'bg-white border-amber-200/90 shadow-xs';

            return (
              <div
                key={issue.id}
                className={`rounded-2xl border overflow-hidden transition-all ${cardBorderClass}`}
              >
                <div className={`h-1 w-full ${statusAccentBar}`} />

                {isCollapsed ? (
                  <button
                    type="button"
                    onClick={() => toggleExpandResolved(issue.id)}
                    className="w-full px-2.5 py-2 flex items-center justify-between gap-2 text-right cursor-pointer hover:bg-emerald-500/10 transition-colors"
                    title="اضغط لعرض التفاصيل أو تغيير الحالة"
                  >
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-emerald-600 text-white font-mono text-[10px] font-black tabular-nums shrink-0">
                        <Hash className="w-2.5 h-2.5" />
                        <span>{issue.customerCode}</span>
                      </span>
                      <span className="text-xs font-black text-slate-900 dark:text-white truncate">
                        {issue.customerName}
                      </span>
                      {issue.delegateName && issue.delegateName !== 'غير محدد' && (
                        <span className="text-[10px] font-bold text-slate-500 dark:text-slate-400 truncate hidden xs:inline">
                          · {issue.delegateName}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <span className={`px-1.5 py-0.5 rounded-full text-[9px] font-black border whitespace-nowrap ${statusBadgeClass}`}>
                        تم الحل ✓
                      </span>
                      <ChevronDown className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-300" />
                    </div>
                  </button>
                ) : (
                  <div className="p-2.5 sm:p-3.5 space-y-2">
                    {/* Top Row: Code + Name + Status */}
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-slate-900 text-white dark:bg-amber-500 dark:text-slate-950 font-mono text-[10.5px] font-black tabular-nums shrink-0">
                            <Hash className="w-2.5 h-2.5" />
                            <span>{issue.customerCode}</span>
                          </span>
                          <h4 className="text-xs sm:text-sm font-black text-slate-900 dark:text-white leading-snug break-words">
                            {issue.customerName}
                          </h4>
                        </div>
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[9.5px] font-black border whitespace-nowrap ${statusBadgeClass}`}
                        >
                          {statusLabel}
                        </span>
                        {isResolved && (
                          <button
                            type="button"
                            onClick={() => toggleExpandResolved(issue.id)}
                            className="p-0.5 rounded-md text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/15 cursor-pointer"
                            title="طي البطاقة"
                            aria-label="طي البطاقة"
                          >
                            <ChevronUp className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Route Info Grid: Path, Delegate, Address */}
                    <div
                      className={`p-2 rounded-xl border text-[11px] font-bold space-y-1 ${
                        isDarkMode
                          ? 'bg-slate-800/70 border-slate-700/80 text-slate-200'
                          : 'bg-slate-50 border-slate-200/80 text-slate-700'
                      }`}
                    >
                      <div className="grid grid-cols-2 gap-1.5">
                        <div className="flex items-center gap-1 min-w-0">
                          <RouteIcon className="w-3 h-3 text-indigo-500 shrink-0" />
                          <span className="text-slate-400 text-[10px]">المسار:</span>
                          <span className="font-black text-slate-900 dark:text-white truncate">
                            {issue.path}
                          </span>
                        </div>
                        <div className="flex items-center gap-1 min-w-0">
                          <User className="w-3 h-3 text-teal-500 shrink-0" />
                          <span className="text-slate-400 text-[10px]">المندوب:</span>
                          <span className="font-black text-slate-900 dark:text-white truncate">
                            {issue.delegateName}
                          </span>
                        </div>
                      </div>
                      <div className="flex items-start gap-1">
                        <MapPin className="w-3 h-3 text-rose-500 shrink-0 mt-0.5" />
                        <span className="leading-snug break-words">{issue.customerAddress}</span>
                      </div>
                    </div>

                    {/* Highlighted Issue Note */}
                    <div
                      className={`p-2.5 rounded-xl border text-[11.5px] sm:text-xs font-bold leading-relaxed whitespace-pre-wrap break-words ${
                        isResolved
                          ? isDarkMode
                            ? 'bg-emerald-950/30 border-emerald-800/50 text-emerald-100'
                            : 'bg-white border-emerald-200 text-slate-800'
                          : isJiraSent
                          ? isDarkMode
                            ? 'bg-blue-950/30 border-blue-800/50 text-blue-100'
                            : 'bg-blue-50/70 border-blue-200 text-slate-900'
                          : isDarkMode
                          ? 'bg-amber-950/35 border-amber-700/60 text-amber-100'
                          : 'bg-amber-50 border-amber-300/80 text-slate-900'
                      }`}
                    >
                      <div className="flex items-center gap-1 text-[10px] font-black text-amber-700 dark:text-amber-400 mb-0.5">
                        <MessageSquareText className="w-3 h-3 shrink-0" />
                        <span>الملاحظة / المشكلة:</span>
                      </div>
                      {issue.issueNote}
                    </div>

                    {/* 3 Status Action Buttons */}
                    <div className="grid grid-cols-3 gap-1.5 pt-1">
                      <button
                        type="button"
                        disabled={isUpdating}
                        onClick={() => handleChangeStatus(issue, 'open')}
                        className={`inline-flex items-center justify-center gap-1 py-1.5 px-1.5 rounded-lg text-[10px] sm:text-[10.5px] font-black border transition-colors cursor-pointer disabled:opacity-60 whitespace-nowrap ${
                          isInReview
                            ? 'bg-amber-500 text-slate-950 border-amber-500 shadow-xs'
                            : isDarkMode
                            ? 'bg-slate-800/80 text-amber-300 border-slate-700 hover:bg-amber-500/20'
                            : 'bg-white text-amber-800 border-slate-200 hover:bg-amber-50'
                        }`}
                      >
                        {isUpdating && isInReview ? (
                          <Loader2 className="w-3 h-3 animate-spin shrink-0" />
                        ) : (
                          <Clock className="w-3 h-3 shrink-0" />
                        )}
                        <span>قيد المراجعة</span>
                      </button>

                      <button
                        type="button"
                        disabled={isUpdating}
                        onClick={() => handleChangeStatus(issue, 'jira_sent')}
                        className={`inline-flex items-center justify-center gap-1 py-1.5 px-1.5 rounded-lg text-[10px] sm:text-[10.5px] font-black border transition-colors cursor-pointer disabled:opacity-60 whitespace-nowrap ${
                          isJiraSent
                            ? 'bg-blue-600 text-white border-blue-600 shadow-xs'
                            : isDarkMode
                            ? 'bg-slate-800/80 text-blue-300 border-slate-700 hover:bg-blue-500/20'
                            : 'bg-white text-blue-700 border-slate-200 hover:bg-blue-50'
                        }`}
                      >
                        {isUpdating && isJiraSent ? (
                          <Loader2 className="w-3 h-3 animate-spin shrink-0" />
                        ) : (
                          <Send className="w-3 h-3 shrink-0" />
                        )}
                        <span>تم ارسال جيرا</span>
                      </button>

                      <button
                        type="button"
                        disabled={isUpdating}
                        onClick={() => handleChangeStatus(issue, 'resolved')}
                        className={`inline-flex items-center justify-center gap-1 py-1.5 px-1.5 rounded-lg text-[10px] sm:text-[10.5px] font-black border transition-colors cursor-pointer disabled:opacity-60 whitespace-nowrap ${
                          isResolved
                            ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
                            : isDarkMode
                            ? 'bg-slate-800/80 text-emerald-300 border-slate-700 hover:bg-emerald-500/20'
                            : 'bg-white text-emerald-700 border-slate-200 hover:bg-emerald-50'
                        }`}
                      >
                        {isUpdating && isResolved ? (
                          <Loader2 className="w-3 h-3 animate-spin shrink-0" />
                        ) : (
                          <CheckCircle2 className="w-3 h-3 shrink-0" />
                        )}
                        <span>تم الحل</span>
                      </button>
                    </div>

                    {/* Footer Meta & Delete */}
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-100 dark:border-slate-800">
                      <div className="text-[9.5px] sm:text-[10px] font-bold text-slate-500 dark:text-slate-400 space-y-0.5 min-w-0">
                        <div className="truncate">
                          أُضيفت بواسطة: <span className="text-slate-800 dark:text-slate-200 font-black">{issue.createdBy}</span>
                          <span className="mx-1 opacity-50">•</span>
                          <span>{issue.createdByRole === 'admin' ? 'أدمن' : 'مدخل بيانات'}</span>
                        </div>
                        <div className="flex items-center gap-1 font-mono" dir="ltr">
                          <Clock className="w-2.5 h-2.5 shrink-0" />
                          <span>{formatEnglishDateTime(issue.createdAt, issue.dateString)}</span>
                        </div>
                        {isJiraSent && issue.jiraSentBy && (
                          <div className="text-blue-600 dark:text-blue-400">
                            أُرسلت جيرا بواسطة: {issue.jiraSentBy}
                          </div>
                        )}
                        {isResolved && issue.resolvedBy && (
                          <div className="text-emerald-600 dark:text-emerald-400">
                            حُلّت بواسطة: {issue.resolvedBy}
                          </div>
                        )}
                      </div>

                      {canDelete && (
                        confirmDeleteId === issue.id ? (
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => handleDeleteIssue(issue)}
                              className="px-2 py-1 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-[10px] font-black cursor-pointer"
                            >
                              تأكيد
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="px-2 py-1 rounded-lg bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200 text-[10px] font-bold cursor-pointer"
                            >
                              إلغاء
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(issue.id)}
                            className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/50 transition-colors cursor-pointer shrink-0"
                            title="حذف المشكلة"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )
                      )}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Add Customer Issue Modal */}
      {showAddModal && (
        <div
          className="fixed inset-0 z-[150] flex items-center justify-center p-3 sm:p-4 bg-black/70 backdrop-blur-sm"
          onClick={() => setShowAddModal(false)}
          dir="rtl"
        >
          <div
            className={`w-full max-w-lg max-h-[92vh] flex flex-col rounded-2xl border shadow-2xl overflow-hidden ${
              isDarkMode
                ? 'bg-slate-900 border-slate-700 text-white'
                : 'bg-white border-slate-200 text-slate-900'
            }`}
            onClick={(e) => e.stopPropagation()}
          >
            {/* Modal Header */}
            <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-slate-200 dark:border-slate-800 bg-amber-500/10">
              <div className="flex items-center gap-2 min-w-0">
                <div className="p-1.5 rounded-lg bg-amber-500 text-slate-950 shrink-0">
                  <AlertTriangle className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <h4 className="text-sm sm:text-base font-black truncate">
                    تسجيل مشكلة زبون جديدة
                  </h4>
                  <p className="text-[10.5px] font-bold text-slate-500 dark:text-slate-400">
                    اكتب كود الزبون لجلب بيانات مساره تلقائياً ومشاركتها مع الأدمن.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-200/70 dark:hover:bg-slate-800 cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Modal Form Body */}
            <form onSubmit={handleSaveIssue} className="overflow-y-auto p-4 space-y-3">
              {/* Customer Code Lookup */}
              <div className="space-y-1.5">
                <label className="block text-xs font-black text-slate-700 dark:text-slate-200">
                  كود الزبون <span className="text-rose-500">*</span>
                </label>
                <div className="relative">
                  <Hash className="w-4 h-4 text-amber-500 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={codeInput}
                    onChange={(e) => {
                      setCodeInput(e.target.value);
                      setSelectedRouteOverride(null);
                      setFormError('');
                    }}
                    placeholder="اكتب كود الزبون (مثال: 1024)..."
                    autoFocus
                    className={`w-full pr-9 pl-3 py-2.5 rounded-xl border text-sm font-mono font-black outline-none focus:ring-2 focus:ring-amber-500 ${
                      isDarkMode
                        ? 'bg-slate-800 border-slate-600 text-white placeholder-slate-400'
                        : 'bg-slate-50 border-slate-300 text-slate-900 placeholder-slate-400'
                    }`}
                  />
                </div>

                {/* Partial Search Suggestions */}
                {partialSuggestions.length > 0 && (
                  <div
                    className={`rounded-xl border divide-y max-h-40 overflow-y-auto ${
                      isDarkMode
                        ? 'bg-slate-800 border-slate-700 divide-slate-700'
                        : 'bg-white border-slate-200 divide-slate-100'
                    }`}
                  >
                    {partialSuggestions.map((s) => (
                      <button
                        type="button"
                        key={s.id}
                        onClick={() => handleSelectSuggestion(s)}
                        className="w-full px-3 py-2 text-right hover:bg-amber-500/10 flex items-center justify-between gap-2 text-xs cursor-pointer"
                      >
                        <div className="min-w-0">
                          <span className="font-black text-slate-900 dark:text-white truncate block">
                            {s.customerName}
                          </span>
                          <span className="text-[10.5px] font-bold text-slate-500 dark:text-slate-400 truncate block">
                            {s.delegateName} • {getEffectiveRouteDay(s) || s.path}
                          </span>
                        </div>
                        <span className="font-mono text-[11px] font-black text-amber-600 dark:text-amber-400 shrink-0">
                          {s.customerCode}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Auto-fetched Customer Details Card */}
              {exactMatchedRoute ? (
                <div
                  className={`p-3 rounded-xl border space-y-2 ${
                    isDarkMode
                      ? 'bg-emerald-950/30 border-emerald-700/70'
                      : 'bg-emerald-50/70 border-emerald-300'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-[11px] font-black text-emerald-700 dark:text-emerald-300">
                    <span className="inline-flex items-center gap-1">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>تم جلب بيانات الزبون من المسارات</span>
                    </span>
                    <span className="font-mono">#{exactMatchedRoute.customerCode}</span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                    <div className="p-2 rounded-lg bg-white/80 dark:bg-slate-900/60 border border-emerald-200/70 dark:border-slate-700">
                      <span className="text-[10px] font-bold text-slate-500 dark:text-slate-400 flex items-center gap-1">
                        <Store className="w-3 h-3 text-emerald-600" />
                        اسم الزبون
                      </span>
                      <span className="font-black text-slate-900 dark:text-white block mt-0.5">
                        {exactMatchedRoute.customerName || '—'}
                      </span>
                    </div>

                    <div className="p-2 rounded-lg bg-white/80 dark:bg-slate-900/60 border border-emerald-200/70 dark:border-slate-700">
                      <span className="text-[10px] font-bold text-slate-500 dark:text-slate-400 flex items-center gap-1">
                        <RouteIcon className="w-3 h-3 text-indigo-600" />
                        المسار
                      </span>
                      <span className="font-black text-slate-900 dark:text-white block mt-0.5">
                        {getEffectiveRouteDay(exactMatchedRoute) || exactMatchedRoute.path || '—'}
                      </span>
                    </div>

                    <div className="p-2 rounded-lg bg-white/80 dark:bg-slate-900/60 border border-emerald-200/70 dark:border-slate-700">
                      <span className="text-[10px] font-bold text-slate-500 dark:text-slate-400 flex items-center gap-1">
                        <User className="w-3 h-3 text-teal-600" />
                        المندوب
                      </span>
                      <span className="font-black text-slate-900 dark:text-white block mt-0.5">
                        {exactMatchedRoute.delegateName || '—'}
                      </span>
                    </div>

                    <div className="p-2 rounded-lg bg-white/80 dark:bg-slate-900/60 border border-emerald-200/70 dark:border-slate-700">
                      <span className="text-[10px] font-bold text-slate-500 dark:text-slate-400 flex items-center gap-1">
                        <MapPin className="w-3 h-3 text-rose-500" />
                        العنوان
                      </span>
                      <span className="font-black text-slate-900 dark:text-white block mt-0.5 leading-snug">
                        {exactMatchedRoute.customerAddress || '—'}
                      </span>
                    </div>
                  </div>

                  {exactMatchedRoute.notes && (
                    <div className="text-[10.5px] font-bold text-slate-600 dark:text-slate-300 pt-1 border-t border-emerald-200/60 dark:border-emerald-800/50">
                      ملاحظة مسجلة بالمسار: <span className="font-black">{exactMatchedRoute.notes}</span>
                    </div>
                  )}
                </div>
              ) : (
                normalizedInputCode.length > 0 && (
                  <div
                    className={`p-3 rounded-xl border space-y-2 ${
                      isDarkMode
                        ? 'bg-slate-800/70 border-amber-600/50'
                        : 'bg-amber-50/70 border-amber-300'
                    }`}
                  >
                    <p className="text-[11px] font-black text-amber-800 dark:text-amber-300">
                      لم يُعثر على كود مطابق تماماً في المسارات — يمكنك اختياره من الاقتراحات أعلاه أو إدخال البيانات يدوياً:
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <input
                        type="text"
                        value={manualName}
                        onChange={(e) => setManualName(e.target.value)}
                        placeholder="اسم الزبون"
                        className={`px-2.5 py-1.5 rounded-lg border text-xs font-bold outline-none ${
                          isDarkMode ? 'bg-slate-900 border-slate-700 text-white' : 'bg-white border-slate-300 text-slate-900'
                        }`}
                      />
                      <input
                        type="text"
                        value={manualDelegate}
                        onChange={(e) => setManualDelegate(e.target.value)}
                        placeholder="المندوب"
                        className={`px-2.5 py-1.5 rounded-lg border text-xs font-bold outline-none ${
                          isDarkMode ? 'bg-slate-900 border-slate-700 text-white' : 'bg-white border-slate-300 text-slate-900'
                        }`}
                      />
                      <input
                        type="text"
                        value={manualPath}
                        onChange={(e) => setManualPath(e.target.value)}
                        placeholder="المسار (مثال: الأحد)"
                        className={`px-2.5 py-1.5 rounded-lg border text-xs font-bold outline-none ${
                          isDarkMode ? 'bg-slate-900 border-slate-700 text-white' : 'bg-white border-slate-300 text-slate-900'
                        }`}
                      />
                      <input
                        type="text"
                        value={manualAddress}
                        onChange={(e) => setManualAddress(e.target.value)}
                        placeholder="العنوان"
                        className={`px-2.5 py-1.5 rounded-lg border text-xs font-bold outline-none ${
                          isDarkMode ? 'bg-slate-900 border-slate-700 text-white' : 'bg-white border-slate-300 text-slate-900'
                        }`}
                      />
                    </div>
                  </div>
                )
              )}

              {/* Issue Note Input */}
              <div className="space-y-1">
                <label className="block text-xs font-black text-slate-700 dark:text-slate-200">
                  الملاحظة / وصف المشكلة <span className="text-rose-500">*</span>
                </label>
                <textarea
                  value={issueNoteInput}
                  onChange={(e) => {
                    setIssueNoteInput(e.target.value);
                    setFormError('');
                  }}
                  rows={3}
                  placeholder="اكتب مشكلة الزبون بالتفصيل لتتم مشاركتها مع الأدمن وحلها بأقرب وقت..."
                  className={`w-full px-3 py-2 rounded-xl border text-xs sm:text-sm font-bold outline-none focus:ring-2 focus:ring-amber-500 resize-none ${
                    isDarkMode
                      ? 'bg-slate-800 border-slate-600 text-white placeholder-slate-400'
                      : 'bg-slate-50 border-slate-300 text-slate-900 placeholder-slate-400'
                  }`}
                />
              </div>

              {formError && (
                <div className="p-2 rounded-lg bg-rose-500/15 border border-rose-400/50 text-rose-700 dark:text-rose-300 text-xs font-bold">
                  {formError}
                </div>
              )}

              {/* Actions */}
              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setShowAddModal(false)}
                  className="px-3.5 py-2 rounded-xl bg-slate-200 dark:bg-slate-800 text-slate-800 dark:text-slate-200 text-xs font-black cursor-pointer"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={isSaving}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-60 text-slate-950 text-xs font-black cursor-pointer shadow-sm"
                >
                  {isSaving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>{isSaving ? 'جاري الحفظ...' : 'حفظ ومشاركة المشكلة'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
});
