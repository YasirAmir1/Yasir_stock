import React, { useState, useEffect, useMemo } from 'react';
import {
  X,
  Send,
  Users,
  Search,
  CheckCircle2,
  AlertCircle,
  RefreshCw,
  Sparkles,
  CheckSquare,
  Square,
  Bell,
} from 'lucide-react';
import { doc, writeBatch } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { useSales } from '../context/SalesContext';
import { sendAdminWebPush } from '../utils/webPush';
import { normalizeNotifyIdentity } from '../utils/notificationUtils';
import { NOTIFICATION_TEMPLATES } from './AdminBroadcastModal';

interface TargetedDelegateNotificationModalProps {
  isOpen: boolean;
  onClose: () => void;
  isDarkMode: boolean;
}

interface SelectableDelegate {
  key: string;
  name: string;
  delegateCode?: string;
  username?: string;
}

export const TargetedDelegateNotificationModal: React.FC<TargetedDelegateNotificationModalProps> = ({
  isOpen,
  onClose,
  isDarkMode,
}) => {
  const { currentUser, delegatesList = [], delegateAccounts = [], addToast } = useSales();

  const [selectedKeys, setSelectedKeys] = useState<string[]>([]);
  const [searchTerm, setSearchTerm] = useState('');
  const [message, setMessage] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Build unified list of field delegates from accounts + delegatesList
  const allDelegates = useMemo<SelectableDelegate[]>(() => {
    const map = new Map<string, SelectableDelegate>();

    for (const acc of delegateAccounts) {
      if (!acc || acc.isAdmin || acc.role === 'admin' || acc.role === 'dataEntry' || acc.role === 'sauceOnly') {
        continue;
      }
      const name = String(acc.delegateName || '').trim();
      if (!name) continue;
      const normKey = normalizeNotifyIdentity(name);
      if (!normKey) continue;
      map.set(normKey, {
        key: normKey,
        name,
        delegateCode: acc.delegateCode ? String(acc.delegateCode).trim() : undefined,
        username: acc.username ? String(acc.username).trim() : undefined,
      });
    }

    for (const rawName of delegatesList) {
      const name = String(rawName || '').trim();
      if (!name) continue;
      const normKey = normalizeNotifyIdentity(name);
      if (!normKey || map.has(normKey)) continue;
      map.set(normKey, {
        key: normKey,
        name,
      });
    }

    return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name, 'ar'));
  }, [delegateAccounts, delegatesList]);

  const filteredDelegates = useMemo(() => {
    const q = normalizeNotifyIdentity(searchTerm);
    if (!q) return allDelegates;
    return allDelegates.filter(
      (d) =>
        normalizeNotifyIdentity(d.name).includes(q) ||
        normalizeNotifyIdentity(d.delegateCode).includes(q) ||
        normalizeNotifyIdentity(d.username).includes(q)
    );
  }, [allDelegates, searchTerm]);

  useEffect(() => {
    if (isOpen) {
      setFeedback(null);
      setSearchTerm('');
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const selectedSet = new Set(selectedKeys);
  const allSelected = allDelegates.length > 0 && selectedKeys.length === allDelegates.length;

  const toggleDelegate = (key: string) => {
    setSelectedKeys((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
    );
  };

  const handleSelectAll = () => {
    setSelectedKeys(allDelegates.map((d) => d.key));
  };

  const handleClearAll = () => {
    setSelectedKeys([]);
  };

  const handleToggleAllVisible = () => {
    const visibleKeys = filteredDelegates.map((d) => d.key);
    const allVisibleSelected =
      visibleKeys.length > 0 && visibleKeys.every((k) => selectedSet.has(k));
    if (allVisibleSelected) {
      const visibleSet = new Set(visibleKeys);
      setSelectedKeys((prev) => prev.filter((k) => !visibleSet.has(k)));
    } else {
      setSelectedKeys((prev) => Array.from(new Set([...prev, ...visibleKeys])));
    }
  };

  const handleSend = async () => {
    const trimmed = message.trim();
    if (selectedKeys.length === 0) {
      setFeedback({ type: 'error', text: 'يرجى تحديد مندوب واحد على الأقل أو الضغط على تحديد الكل.' });
      return;
    }
    if (!trimmed) {
      setFeedback({ type: 'error', text: 'يرجى كتابة نص الإشعار أو اختيار قالب جاهز أولاً.' });
      return;
    }

    const targets = allDelegates.filter((d) => selectedSet.has(d.key));
    if (targets.length === 0) {
      setFeedback({ type: 'error', text: 'لم يتم العثور على مندوبين محددين صالحين.' });
      return;
    }

    setIsSending(true);
    setFeedback(null);
    const now = Date.now();
    const senderName = currentUser?.name || 'الأدمن';
    const isAllTargets = targets.length === allDelegates.length;
    const pushTitle = isAllTargets ? 'إشعار عام - كالة تكريت' : 'إشعار خاص - كالة تكريت';

    try {
      const batch = writeBatch(db);
      if (isAllTargets) {
        const notifId = `notif_${now}`;
        batch.set(doc(db, 'admin_notifications', notifId), {
          title: pushTitle,
          text: trimmed,
          senderName,
          timestamp: now,
        });
      } else {
        targets.forEach((del, idx) => {
          const notifId = `notif_${now}_${idx}_${Math.random().toString(36).slice(2, 6)}`;
          const payload: Record<string, unknown> = {
            title: pushTitle,
            text: trimmed,
            senderName,
            timestamp: now,
            targetDelegateName: del.name,
          };
          if (del.delegateCode) payload.targetDelegateCode = del.delegateCode;
          if (del.username) payload.targetUsername = del.username;
          batch.set(doc(db, 'admin_notifications', notifId), payload);
        });
      }

      await batch.commit();

      // Send background Web Push notifications to matching devices
      let totalPushSent = 0;
      let totalPushTargets = 0;
      let totalPushCleaned = 0;
      let pushUnconfigured = false;

      if (isAllTargets) {
        const pushRes = await sendAdminWebPush({
          title: pushTitle,
          body: trimmed,
          url: '/',
          tag: `notif_${now}`,
        });
        if (pushRes.ok) {
          totalPushSent = pushRes.sent ?? 0;
          totalPushTargets = pushRes.totalTargets ?? 0;
          totalPushCleaned = pushRes.cleaned ?? 0;
        } else if (pushRes.unconfigured) {
          pushUnconfigured = true;
        }
      } else {
        const pushResults = await Promise.all(
          targets.map((del, idx) =>
            sendAdminWebPush({
              title: pushTitle,
              body: trimmed,
              url: '/',
              tag: `notif_${now}_${idx}`,
              targetDelegateName: del.name,
              targetDelegateCode: del.delegateCode,
              targetUsername: del.username,
            })
          )
        );
        pushResults.forEach((r) => {
          if (r.ok) {
            totalPushSent += r.sent ?? 0;
            totalPushTargets += r.totalTargets ?? 0;
            totalPushCleaned += r.cleaned ?? 0;
          } else if (r.unconfigured) {
            pushUnconfigured = true;
          }
        });
      }

      let pushNote = '';
      if (pushUnconfigured) {
        pushNote = ' (إشعارات الخلفية تحتاج ضبط مفاتيح VAPID)';
      } else if (totalPushTargets > 0) {
        const cleanNote = totalPushCleaned > 0 ? `، تم تنظيف ${totalPushCleaned} قديم` : '';
        pushNote = ` — وصل لهاتف: ${totalPushSent}/${totalPushTargets} جهاز${cleanNote}`;
      }

      const recipientLabel = isAllTargets
        ? `جميع المندوبين (${targets.length})`
        : `${targets.length} ${targets.length === 1 ? 'مندوب' : 'مندوبين'}`;

      const successText = `تم إرسال الإشعار بنجاح إلى ${recipientLabel}${pushNote}`;
      setFeedback({ type: 'success', text: successText });
      addToast({
        title: 'تم إرسال الإشعار ✅',
        message: successText,
        type: 'success',
      });
      setMessage('');
    } catch (err) {
      console.error('Targeted delegate notification error:', err);
      setFeedback({ type: 'error', text: 'حدث خطأ أثناء إرسال الإشعار. يرجى المحاولة مرة أخرى.' });
    } finally {
      setIsSending(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/60 backdrop-blur-md animate-in fade-in duration-200"
      dir="rtl"
      onClick={() => {
        if (!isSending) onClose();
      }}
    >
      <div
        className={`w-full max-w-2xl max-h-[92vh] flex flex-col rounded-3xl border shadow-2xl overflow-hidden text-right transition-all animate-in zoom-in-95 duration-200 ${
          isDarkMode
            ? 'bg-slate-900 border-slate-700 text-white'
            : 'bg-white border-slate-200 text-slate-900'
        }`}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="p-4 sm:p-5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 bg-gradient-to-r from-indigo-600/10 via-transparent to-emerald-500/10 shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-indigo-500/20 text-indigo-500 flex items-center justify-center shadow-xs">
              <Users className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-black text-sm sm:text-base text-slate-900 dark:text-white leading-tight">
                إرسال إشعار لمندوبين محددين 🎯
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 font-bold mt-0.5">
                حدد اسماً أو أكثر (أو الكل) لإرسال الإشعار داخل التطبيق وإلى لوحة إشعارات الهاتف
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={isSending}
            onClick={onClose}
            className="p-2 rounded-xl text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
          {/* Delegate Selection Section */}
          <div className={`p-3 rounded-2xl border space-y-2.5 ${
            isDarkMode ? 'bg-slate-950/70 border-slate-800' : 'bg-slate-50 border-slate-200'
          }`}>
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <span className="text-xs font-black flex items-center gap-1.5">
                <Bell className="w-3.5 h-3.5 text-indigo-500" />
                <span>اختر المندوبين ({selectedKeys.length} من {allDelegates.length})</span>
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleSelectAll}
                  className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[10px] sm:text-[11px] font-black flex items-center gap-1 cursor-pointer transition-colors"
                >
                  <CheckSquare className="w-3 h-3" />
                  <span>تحديد الكل</span>
                </button>
                <button
                  type="button"
                  onClick={handleClearAll}
                  disabled={selectedKeys.length === 0}
                  className="px-2.5 py-1 rounded-lg bg-slate-200 dark:bg-slate-800 hover:bg-slate-300 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 text-[10px] sm:text-[11px] font-black flex items-center gap-1 cursor-pointer transition-colors disabled:opacity-40"
                >
                  <Square className="w-3 h-3" />
                  <span>إلغاء التحديد</span>
                </button>
              </div>
            </div>

            {/* Search */}
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="ابحث عن اسم المندوب أو الكود..."
                className="w-full pr-8 pl-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-xs font-bold text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:border-indigo-500"
              />
            </div>

            {searchTerm.trim() && filteredDelegates.length > 0 && (
              <button
                type="button"
                onClick={handleToggleAllVisible}
                className="text-[10px] font-black text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer"
              >
                {filteredDelegates.every((d) => selectedSet.has(d.key))
                  ? `إلغاء تحديد نتائج البحث (${filteredDelegates.length})`
                  : `تحديد كل نتائج البحث (${filteredDelegates.length})`}
              </button>
            )}

            {/* Checkbox Grid */}
            {filteredDelegates.length === 0 ? (
              <p className="text-center text-xs font-bold text-slate-500 dark:text-slate-400 py-4">
                لا يوجد مندوبون مطابقون للبحث
              </p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-48 overflow-y-auto pr-0.5">
                {filteredDelegates.map((del) => {
                  const checked = selectedSet.has(del.key);
                  return (
                    <label
                      key={del.key}
                      className={`flex items-center gap-2.5 px-3 py-2 rounded-xl border text-xs font-bold cursor-pointer transition-all select-none ${
                        checked
                          ? 'bg-indigo-500/15 border-indigo-500/60 text-indigo-900 dark:text-indigo-200'
                          : isDarkMode
                          ? 'bg-slate-900 border-slate-800 hover:border-slate-600 text-slate-200'
                          : 'bg-white border-slate-200 hover:border-indigo-300 text-slate-800'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleDelegate(del.key)}
                        className="w-4 h-4 rounded accent-indigo-600 shrink-0 cursor-pointer"
                      />
                      <span className="truncate flex-1">{del.name}</span>
                      {del.delegateCode && (
                        <span className="text-[10px] font-mono opacity-65 shrink-0">
                          #{del.delegateCode}
                        </span>
                      )}
                    </label>
                  );
                })}
              </div>
            )}
          </div>

          {/* Message Box */}
          <div className="space-y-2">
            <label className="block text-xs font-black text-slate-800 dark:text-slate-200">
              نص الإشعار:
            </label>
            <textarea
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              placeholder="اكتب نص الإشعار هنا أو اختر من القوالب الجاهزة أدناه..."
              rows={3}
              maxLength={500}
              className="w-full p-3 rounded-2xl bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-xs sm:text-sm font-bold text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 transition-all resize-none"
            />
            <div className="flex justify-end text-[11px] text-slate-500 dark:text-slate-400 font-semibold">
              <span>{message.length} / 500 حرف</span>
            </div>

            {/* Quick Templates */}
            <div className="space-y-1.5">
              <span className="text-[10px] font-black text-slate-500 dark:text-slate-400 flex items-center gap-1">
                <Sparkles className="w-3 h-3 text-amber-500" />
                <span>قوالب رسائل جاهزة وسريعة:</span>
              </span>
              <div className="flex flex-wrap gap-1.5 max-h-36 overflow-y-auto pr-0.5">
                {NOTIFICATION_TEMPLATES.map((tmpl, idx) => (
                  <button
                    key={idx}
                    type="button"
                    title={tmpl.text}
                    onClick={() => setMessage(tmpl.text)}
                    className="text-[10px] sm:text-[11px] font-bold px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-indigo-50 dark:hover:bg-indigo-950/40 hover:border-indigo-400/60 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 transition-colors text-right cursor-pointer"
                  >
                    {tmpl.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Feedback */}
          {feedback && (
            <div
              className={`p-3 rounded-xl text-xs font-black flex items-center gap-2 ${
                feedback.type === 'success'
                  ? 'bg-emerald-500/15 border border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
                  : 'bg-red-500/15 border border-red-500/30 text-red-700 dark:text-red-300'
              }`}
            >
              {feedback.type === 'success' ? (
                <CheckCircle2 className="w-4 h-4 shrink-0" />
              ) : (
                <AlertCircle className="w-4 h-4 shrink-0" />
              )}
              <span>{feedback.text}</span>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="p-3.5 sm:p-4 border-t border-slate-200 dark:border-slate-800 flex items-center justify-end gap-2 bg-slate-50/70 dark:bg-slate-950/60 shrink-0">
          <button
            type="button"
            disabled={isSending}
            onClick={onClose}
            className="px-4 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-black cursor-pointer"
          >
            إغلاق
          </button>
          <button
            type="button"
            disabled={isSending || selectedKeys.length === 0 || !message.trim()}
            onClick={handleSend}
            className="flex-1 sm:flex-initial px-5 py-2.5 rounded-xl bg-gradient-to-r from-indigo-600 to-emerald-600 hover:from-indigo-500 hover:to-emerald-500 text-white font-black text-xs sm:text-sm flex items-center justify-center gap-2 shadow-md active:scale-95 transition-all cursor-pointer disabled:opacity-50"
          >
            {isSending ? (
              <>
                <RefreshCw className="w-4 h-4 animate-spin" />
                <span>جاري الإرسال...</span>
              </>
            ) : (
              <>
                <Send className="w-4 h-4" />
                <span>
                  {allSelected
                    ? `إرسال الإشعار لجميع المندوبين (${allDelegates.length})`
                    : selectedKeys.length > 0
                    ? `إرسال الإشعار إلى (${selectedKeys.length}) ${selectedKeys.length === 1 ? 'مندوب' : 'مندوبين'}`
                    : 'اختر مندوبين للإرسال'}
                </span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
};

export default TargetedDelegateNotificationModal;
