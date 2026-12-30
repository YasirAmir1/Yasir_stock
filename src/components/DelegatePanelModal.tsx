import React, { useState, useEffect, useRef } from 'react';
import { X, Bell, FileText, Info, Trash2, Edit2, Volume2, VolumeX, Radio, CheckCircle2, XCircle, Clock, Trophy, AlertTriangle, Award, Smartphone, BellOff, Loader2, Users } from 'lucide-react';
import { useSales } from '../context/SalesContext';
import { db } from '../lib/firebase';
import { collection, doc, setDoc, deleteDoc, updateDoc, query, where, getDocs, getDoc } from 'firebase/firestore';
import { safeOnSnapshot, logFirestoreErrorGracefully } from '../lib/firestoreUtils';
import { isNotificationSoundEnabled, setNotificationSoundEnabled, testNotificationSound } from '../utils/soundAlert';
import { AdminBroadcastModal } from './AdminBroadcastModal';
import { TargetedDelegateNotificationModal } from './TargetedDelegateNotificationModal';
import { showConfirm } from '../utils/dialogService';
import { formatEnglishDate, formatEnglishTime, formatEnglishDateTime } from '../utils/dateUtils';
import { isNotificationForDelegate, isNotificationExpiredAfterRead } from '../utils/notificationUtils';
import { getWebPushStatus, subscribeToWebPush, unsubscribeFromWebPush, WebPushStatus } from '../utils/webPush';

interface DelegatePanelModalProps {
  onClose: () => void;
  isDarkMode: boolean;
}

interface AlertItem {
  id: string;
  delegateName?: string;
  authorName?: string;
  authorRole?: string;
  note: string;
  targetTime: number; // timestamp
  createdAt: number;
}

interface NoteItem {
  id: string;
  delegateName?: string;
  authorName?: string;
  authorRole?: string;
  content: string;
  createdAt: number;
  updatedAt?: number;
}

interface RouteItem {
  id: string;
  customerCode: string;
  customerName: string;
  customerAddress: string;
  customerPhone?: string;
  delegateName: string;
  path: string;
}

export const DelegatePanelModal: React.FC<DelegatePanelModalProps> = ({ onClose, isDarkMode }) => {
  const { currentUser, productsList = [], delegatesList = [], addToast } = useSales();

  const isAdmin = Boolean(currentUser?.isAdmin || currentUser?.role === 'admin' || currentUser?.name === 'الأدمن');
  const isDataEntry = Boolean(currentUser?.role === 'dataEntry' || currentUser?.username?.toLowerCase() === 'rafatdata' || currentUser?.name?.includes('مدخل'));
  const isAdminOrDataEntry = isAdmin || isDataEntry;

  const [activeTab, setActiveTab] = useState<'alerts' | 'notes' | 'notifications' | 'route' | 'tasks'>('alerts');
  const userSwitchedTabRef = useRef(false);
  const [soundEnabled, setSoundEnabled] = useState(isNotificationSoundEnabled());
  const [webPushStatus, setWebPushStatus] = useState<WebPushStatus>('loading');
  const [isPushBusy, setIsPushBusy] = useState(false);

  useEffect(() => {
    if (isAdminOrDataEntry) return;
    let active = true;
    getWebPushStatus().then((status) => {
      if (active) setWebPushStatus(status);
    });
    return () => {
      active = false;
    };
  }, [isAdminOrDataEntry]);

  const handleEnableWebPush = async () => {
    if (isPushBusy) return;
    setIsPushBusy(true);
    try {
      const result = await subscribeToWebPush();
      setWebPushStatus(result.status);
      addToast({
        title: result.ok ? 'تم تفعيل إشعارات الهاتف' : 'تنبيه إشعارات الهاتف',
        message: result.message,
        type: result.ok ? 'milestone_100' : 'info',
      });
    } finally {
      setIsPushBusy(false);
    }
  };

  const handleDisableWebPush = async () => {
    if (isPushBusy) return;
    setIsPushBusy(true);
    try {
      const result = await unsubscribeFromWebPush();
      setWebPushStatus(result.status);
      addToast({
        title: result.ok ? 'تم إيقاف إشعارات الهاتف' : 'تعذر الإيقاف',
        message: result.message,
        type: 'info',
      });
    } finally {
      setIsPushBusy(false);
    }
  };

  const handleToggleSound = async () => {
    const nextState = !soundEnabled;
    setSoundEnabled(nextState);
    setNotificationSoundEnabled(nextState);
    if (nextState) {
      await testNotificationSound();
    }
  };
  
  // Alerts State
  const [alerts, setAlerts] = useState<AlertItem[]>([]);
  const [alertNote, setAlertNote] = useState('');
  const [alertDate, setAlertDate] = useState('');
  const [alertHour, setAlertHour] = useState('12');
  const [alertMinute, setAlertMinute] = useState('00');
  const [deletingAlertId, setDeletingAlertId] = useState<string | null>(null);
  const [isClearingAllAlerts, setIsClearingAllAlerts] = useState<boolean>(false);
  const [alertActionError, setAlertActionError] = useState<string | null>(null);
  
  // Notes State
  const [notes, setNotes] = useState<NoteItem[]>([]);
  const [newNote, setNewNote] = useState('');
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [editingNoteContent, setEditingNoteContent] = useState<string>('');

  // Route & Tasks States
  const [routes, setRoutes] = useState<RouteItem[]>([]);
  const [routeFilterDelegate, setRouteFilterDelegate] = useState(currentUser?.isAdmin ? '' : currentUser?.name || '');
  const [routeFilterDay, setRouteFilterDay] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [dailyTask, setDailyTask] = useState<string>('');
  const [completedTasks, setCompletedTasks] = useState<Record<number, boolean>>({});
  const [completionTimes, setCompletionTimes] = useState<Record<number, number>>({});
  const [sortConfig, setSortConfig] = useState<{ key: keyof RouteItem; direction: 'asc' | 'desc' } | null>(null);
  const [showBroadcastModal, setShowBroadcastModal] = useState<boolean>(false);
  const [showTargetedNotifModal, setShowTargetedNotifModal] = useState<boolean>(false);

  const filteredRoutes = routes.filter(r => 
    (routeFilterDelegate ? r.delegateName.trim() === routeFilterDelegate.trim() : true) && 
    (routeFilterDay ? r.path?.includes(routeFilterDay) : true) &&
    (searchQuery ? r.customerName.includes(searchQuery) : true)
  );

  const handleSort = (key: keyof RouteItem) => {
    let direction: 'asc' | 'desc' = 'asc';
    if (sortConfig && sortConfig.key === key && sortConfig.direction === 'asc') {
      direction = 'desc';
    }
    setSortConfig({ key, direction });
  };

  // Notifications State
  const [globalNotifs, setGlobalNotifs] = useState<any[]>([]);
  const [readsMap, setReadsMap] = useState<Record<string, number>>({});
  const [nowTick, setNowTick] = useState<number>(() => Date.now());
  const autoMarkedSeenRef = useRef<Set<string>>(new Set());

  // Periodically refresh clock while viewing notifications so items past 12h after being seen auto-hide live
  useEffect(() => {
    if (activeTab !== 'notifications') return;
    setNowTick(Date.now());
    const timer = setInterval(() => setNowTick(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, [activeTab]);

  // Automatically record seen/read timestamp for directly visible (unblurred) notifications
  // (congrats/appreciation, daily evaluation report, warnings, and customer status updates)
  // so they hide cleanly 12 hours after the delegate views them even without clicking.
  useEffect(() => {
    if (isAdminOrDataEntry || activeTab !== 'notifications' || !currentUser?.name) return;

    const unseenDirectlyVisible = globalNotifs.filter((n) => {
      if (!n?.id || readsMap[n.id] || autoMarkedSeenRef.current.has(n.id)) return false;
      return (
        n.notificationType === 'new_customer_status' ||
        n.notificationType === 'evaluation_daily_report' ||
        n.notificationType === 'evaluation_best_recognition' ||
        n.notificationType === 'evaluation_warning'
      );
    });

    if (unseenDirectlyVisible.length === 0) return;

    const delegateName = currentUser.name;
    const timer = setTimeout(() => {
      const seenAt = Date.now();
      const idsToMark: string[] = [];

      unseenDirectlyVisible.forEach((n) => {
        if (!autoMarkedSeenRef.current.has(n.id)) {
          autoMarkedSeenRef.current.add(n.id);
          idsToMark.push(n.id);
        }
      });

      if (idsToMark.length === 0) return;

      setReadsMap((prev) => {
        const next = { ...prev };
        let changed = false;
        idsToMark.forEach((id) => {
          if (!next[id]) {
            next[id] = seenAt;
            changed = true;
          }
        });
        return changed ? next : prev;
      });
      setNowTick(seenAt);

      idsToMark.forEach((notifId) => {
        setDoc(doc(db, 'delegate_notification_reads', `${delegateName}_${notifId}`), {
          delegateName,
          notificationId: notifId,
          readAt: seenAt,
        }).catch((e) => {
          console.error('Error auto-marking notification as seen:', e);
          autoMarkedSeenRef.current.delete(notifId);
        });
      });
    }, 1500);

    return () => clearTimeout(timer);
  }, [isAdminOrDataEntry, activeTab, currentUser?.name, globalNotifs, readsMap]);

  useEffect(() => {
    if (!currentUser) return;

    if (isAdminOrDataEntry) {
      // Shared real-time Alerts for Admin & Data Entry
      const alertsQ = collection(db, 'admin_data_entry_alerts');
      const unsubAlerts = safeOnSnapshot(
        alertsQ, 
        (snap: any) => {
          const loaded: AlertItem[] = [];
          snap.forEach((d: any) => loaded.push({ ...(d.data() as AlertItem), id: d.id }));
          setAlerts(loaded.sort((a, b) => a.targetTime - b.targetTime));
        },
        (err: any) => logFirestoreErrorGracefully(err, 'admin_data_entry_alerts'),
        'DelegatePanel-admin-alerts'
      );

      // Shared real-time Notes for Admin & Data Entry
      const notesQ = collection(db, 'admin_data_entry_notes');
      const unsubNotes = safeOnSnapshot(
        notesQ, 
        (snap: any) => {
          const loaded: NoteItem[] = [];
          snap.forEach((d: any) => loaded.push({ ...(d.data() as NoteItem), id: d.id }));
          setNotes(loaded.sort((a, b) => b.createdAt - a.createdAt));
        },
        (err: any) => logFirestoreErrorGracefully(err, 'admin_data_entry_notes'),
        'DelegatePanel-admin-notes'
      );

      return () => {
        unsubAlerts();
        unsubNotes();
      };
    } else {
      // Delegate-specific alerts and notes
      const delegateName = currentUser.name;
      
      // Load Alerts
      const alertsQ = query(collection(db, 'delegate_alerts'), where('delegateName', '==', delegateName));
      const unsubAlerts = safeOnSnapshot(
        alertsQ, 
        (snap: any) => {
          const loaded: AlertItem[] = [];
          snap.forEach((d: any) => loaded.push({ ...(d.data() as AlertItem), id: d.id }));
          setAlerts(loaded.sort((a, b) => a.targetTime - b.targetTime));
        },
        (err: any) => logFirestoreErrorGracefully(err, 'delegate_alerts'),
        'DelegatePanel-delegate-alerts'
      );

      // Load Notes
      const notesQ = query(collection(db, 'delegate_notes'), where('delegateName', '==', delegateName));
      const unsubNotes = safeOnSnapshot(
        notesQ, 
        (snap: any) => {
          const loaded: NoteItem[] = [];
          snap.forEach((d: any) => loaded.push({ ...(d.data() as NoteItem), id: d.id }));
          setNotes(loaded.sort((a, b) => b.createdAt - a.createdAt));
        },
        (err: any) => logFirestoreErrorGracefully(err, 'delegate_notes'),
        'DelegatePanel-delegate-notes'
      );

      // Load Reads
      const readsQ = query(collection(db, 'delegate_notification_reads'), where('delegateName', '==', delegateName));
      const unsubReads = safeOnSnapshot(
        readsQ, 
        (snap: any) => {
          const rm: Record<string, number> = {};
          snap.forEach((d: any) => {
            rm[d.data().notificationId] = d.data().readAt;
          });
          setReadsMap(rm);
        },
        (err: any) => logFirestoreErrorGracefully(err, 'delegate_notification_reads'),
        'DelegatePanel-delegate-reads'
      );

      // Load Global & Targeted Notifications for this representative
      const notifsQ = query(collection(db, 'admin_notifications'));
      const unsubNotifs = safeOnSnapshot(
        notifsQ, 
        (snap: any) => {
          const loaded: any[] = [];
          snap.forEach((d: any) => {
            const item = { id: d.id, ...d.data() };
            if (isNotificationForDelegate(item, currentUser)) {
              loaded.push(item);
            }
          });
          setGlobalNotifs(loaded.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0)));
        },
        (err: any) => logFirestoreErrorGracefully(err, 'admin_notifications'),
        'DelegatePanel-global-notifs'
      );

      return () => {
        unsubAlerts();
        unsubNotes();
        unsubNotifs();
        unsubReads();
      };
    }
  }, [currentUser, isAdminOrDataEntry]);

  // Auto-open notifications tab when delegate has unread notifications (e.g., request accepted/rejected) and hasn't manually switched tabs
  useEffect(() => {
    if (isAdminOrDataEntry || userSwitchedTabRef.current) return;
    const now = Date.now();
    const visibleUnread = globalNotifs.filter((n) => {
      const readAt = readsMap[n.id];
      if (!readAt) return true;
      return false;
    });
    const hasUnreadStatusAlert = visibleUnread.some(
      (n) => n.notificationType === 'new_customer_status'
    );
    const anyUnreadVisible = visibleUnread.some(
      (n) => !readsMap[n.id] && !isNotificationExpiredAfterRead(readsMap[n.id], now)
    );
    if (hasUnreadStatusAlert || (anyUnreadVisible && alerts.length === 0)) {
      setActiveTab('notifications');
    }
  }, [isAdminOrDataEntry, globalNotifs, readsMap, alerts.length]);

  useEffect(() => {
    if (currentUser?.name && !isAdminOrDataEntry) {
      const taskDocRef = doc(db, 'admin_daily_tasks', currentUser.name);
      
      const unsub = safeOnSnapshot(
        taskDocRef, 
        (dSnap: any) => {
          if (dSnap.exists()) {
            const data = dSnap.data();
            setDailyTask(data.taskText || '');
            setCompletedTasks(data.completedTasks || {});
            setCompletionTimes(data.completionTimes || {});
          } else {
            setDailyTask('');
            setCompletedTasks({});
            setCompletionTimes({});
          }
        },
        (err: any) => logFirestoreErrorGracefully(err, 'admin_daily_tasks'),
        'DelegatePanel-daily-tasks'
      );
      
      return () => unsub();
    }
  }, [currentUser, isAdminOrDataEntry]);

  const toggleTaskCompletion = async (index: number, isComplete: boolean) => {
    if (!currentUser?.name) return;
    
    const newCompleted = { ...completedTasks, [index]: isComplete };
    const newCompletionTimes = { ...completionTimes, [index]: isComplete ? Date.now() : 0 };
    setCompletedTasks(newCompleted);
    setCompletionTimes(newCompletionTimes);

    try {
      await setDoc(doc(db, 'admin_daily_tasks', currentUser.name), {
        taskText: dailyTask,
        completedTasks: newCompleted,
        completionTimes: newCompletionTimes
      }, { merge: true });
    } catch (e) {
      console.error('Error toggling task:', e);
      setCompletedTasks(completedTasks); // Revert
      setCompletionTimes(completionTimes);
    }
  };

  const handleSaveAlert = async () => {
    if (!alertNote.trim() || !alertDate) {
      alert('يرجى كتابة الملاحظة واختيار التاريخ');
      return;
    }
    const [year, month, day] = alertDate.split('-');
    const dateObj = new Date(parseInt(year), parseInt(month) - 1, parseInt(day), parseInt(alertHour), parseInt(alertMinute));
    
    if (isAdminOrDataEntry) {
      const alertId = `ad_alert_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;
      const newAlert: AlertItem = {
        id: alertId,
        authorName: currentUser.name || (isAdmin ? 'الأدمن' : 'مدخل البيانات'),
        authorRole: isAdmin ? 'الأدمن' : 'مدخل البيانات',
        note: alertNote.trim(),
        targetTime: dateObj.getTime(),
        createdAt: Date.now()
      };
      
      try {
        await setDoc(doc(db, 'admin_data_entry_alerts', alertId), newAlert);
        setAlertNote('');
      } catch (e) {
        console.error('Error saving shared alert:', e);
      }
    } else {
      const newAlert: AlertItem = {
        id: `alert_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`,
        delegateName: currentUser.name,
        note: alertNote.trim(),
        targetTime: dateObj.getTime(),
        createdAt: Date.now()
      };
      
      try {
        await setDoc(doc(db, 'delegate_alerts', newAlert.id), newAlert);
        setAlertNote('');
      } catch (e) {
        console.error('Error saving alert:', e);
      }
    }
  };

  const handleSaveNote = async () => {
    if (!newNote.trim()) return;
    
    if (isAdminOrDataEntry) {
      const noteId = `ad_note_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;
      const noteObj: NoteItem = {
        id: noteId,
        authorName: currentUser.name || (isAdmin ? 'الأدمن' : 'مدخل البيانات'),
        authorRole: isAdmin ? 'الأدمن' : 'مدخل البيانات',
        content: newNote.trim(),
        createdAt: Date.now(),
        updatedAt: Date.now()
      };
      
      try {
        await setDoc(doc(db, 'admin_data_entry_notes', noteId), noteObj);
        setNewNote('');
      } catch (e) {
        console.error('Error saving shared note:', e);
      }
    } else {
      const noteObj: NoteItem = {
        id: `note_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`,
        delegateName: currentUser.name,
        content: newNote.trim(),
        createdAt: Date.now()
      };
      
      try {
        await setDoc(doc(db, 'delegate_notes', noteObj.id), noteObj);
        setNewNote('');
      } catch (e) {
        console.error('Error saving note:', e);
      }
    }
  };

  const handleUpdateNote = async (id: string) => {
    if (!editingNoteContent.trim()) return;
    try {
      if (isAdminOrDataEntry) {
        await updateDoc(doc(db, 'admin_data_entry_notes', id), {
          content: editingNoteContent.trim(),
          updatedAt: Date.now()
        });
      } else {
        await updateDoc(doc(db, 'delegate_notes', id), {
          content: editingNoteContent.trim(),
          updatedAt: Date.now()
        });
      }
      setEditingNoteId(null);
      setEditingNoteContent('');
    } catch (e) {
      console.error('Error updating note:', e);
    }
  };

  const handleDeleteNote = async (id: string) => {
    try {
      if (isAdminOrDataEntry) {
        await deleteDoc(doc(db, 'admin_data_entry_notes', id));
      } else {
        await deleteDoc(doc(db, 'delegate_notes', id));
      }
    } catch (e) {
      console.error('Error deleting note:', e);
    }
  };
  
  const handleDeleteAlert = async (id: string) => {
    if (!id) return;
    setAlertActionError(null);
    setDeletingAlertId(id);
    try {
      const colName = isAdminOrDataEntry ? 'admin_data_entry_alerts' : 'delegate_alerts';
      await deleteDoc(doc(db, colName, id));
      setAlerts((prev) => prev.filter((item) => item.id !== id));
    } catch (e) {
      console.error('Error deleting alert:', e);
      setAlertActionError('تعذر حذف التنبيه. يرجى المحاولة مرة أخرى.');
    } finally {
      setDeletingAlertId(null);
    }
  };

  const handleDeleteAllAlerts = async () => {
    if (alerts.length === 0 || isClearingAllAlerts) return;
    if (!(await showConfirm(`هل أنت متأكد من مسح جميع التنبيهات المحفوظة (${alerts.length})؟`))) return;
    setAlertActionError(null);
    setIsClearingAllAlerts(true);
    try {
      const colName = isAdminOrDataEntry ? 'admin_data_entry_alerts' : 'delegate_alerts';
      await Promise.all(
        alerts
          .filter((item) => Boolean(item.id))
          .map((item) => deleteDoc(doc(db, colName, item.id)))
      );
      setAlerts([]);
    } catch (e) {
      console.error('Error deleting all alerts:', e);
      setAlertActionError('حدث خطأ أثناء حذف بعض التنبيهات.');
    } finally {
      setIsClearingAllAlerts(false);
    }
  };

  return (
    <div 
      className="fixed inset-0 z-[100] flex items-center justify-center p-2.5 sm:p-4 bg-black/75 backdrop-blur-md animate-in fade-in duration-200 overflow-y-auto" 
      onClick={onClose}
      dir="rtl"
    >
      <div 
        className={`w-full max-w-[96vw] sm:max-w-xl h-[88dvh] sm:h-[82vh] max-h-[640px] sm:max-h-[800px] my-auto flex flex-col rounded-2xl sm:rounded-3xl shadow-2xl border overflow-hidden ${isDarkMode ? 'bg-slate-900 border-slate-700 text-slate-100' : 'bg-white border-slate-200 text-slate-800'}`}
        onClick={e => e.stopPropagation()}
      >
        
        {/* Header */}
        <div className={`flex items-center justify-between px-3.5 py-2.5 sm:px-6 sm:py-3.5 border-b shrink-0 ${isDarkMode ? 'border-slate-800 bg-slate-800/80' : 'border-slate-100 bg-slate-50'}`}>
          <h2 className="text-xs sm:text-base font-black flex items-center gap-1.5 sm:gap-2 min-w-0">
            <div className="relative shrink-0">
              <Bell className="w-4 h-4 sm:w-5 sm:h-5 text-emerald-500" />
              {(() => {
                const count = alerts.length + notes.length + (!isAdminOrDataEntry ? globalNotifs.filter(n => !readsMap[n.id]).length : 0);
                return count > 0 ? (
                  <span className="absolute -top-1.5 -right-1.5 bg-red-500 text-white text-[9px] rounded-full w-3.5 h-3.5 sm:w-4 sm:h-4 flex items-center justify-center font-bold">{count}</span>
                ) : null;
              })()}
            </div>
            <span className="truncate">
              {isAdmin 
                ? 'إشعارات وتنبيهات الأدمن' 
                : isDataEntry 
                ? 'إشعارات وتنبيهات مدخل البيانات' 
                : `لوحة المندوب: ${currentUser?.name}`}
            </span>
          </h2>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={handleToggleSound}
              className={`px-2 py-1 rounded-xl border text-[10px] sm:text-xs font-black flex items-center gap-1 transition-all shadow-xs cursor-pointer ${
                soundEnabled
                  ? 'bg-emerald-50 dark:bg-emerald-950/80 text-emerald-800 dark:text-emerald-300 border-emerald-300 dark:border-emerald-700'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 border-slate-300 dark:border-slate-700'
              }`}
              title={soundEnabled ? 'التنبيه الصوتي مفعل - انقر للاختبار أو الكتم' : 'التنبيه الصوتي مكتوم - انقر للتفعيل'}
            >
              {soundEnabled ? (
                <Volume2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
              ) : (
                <VolumeX className="w-3.5 h-3.5 text-slate-400" />
              )}
              <span className="hidden xs:inline">{soundEnabled ? 'صوت التنبيه 🔊' : 'صامت 🔇'}</span>
            </button>
            <button 
              onClick={onClose} 
              className="p-1 sm:p-1.5 rounded-full hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors shrink-0 text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
              title="إغلاق النافذة"
            >
              <X className="w-4 h-4 sm:w-5 sm:h-5" />
            </button>
          </div>
        </div>

        {/* Tabs - Responsive tabs that never overflow or exit the screen */}
        <div className="p-1.5 sm:p-2.5 border-b border-slate-200 dark:border-slate-700 shrink-0 w-full min-w-0 bg-slate-50/70 dark:bg-slate-900/70">
          <div className="flex items-center gap-1 sm:gap-1.5 w-full min-w-0">
            <button 
              onClick={() => {
                userSwitchedTabRef.current = true;
                setActiveTab('alerts');
              }} 
              className={`flex-1 min-w-0 px-1 sm:px-2.5 py-1.5 sm:py-2 rounded-xl font-bold text-[10px] sm:text-xs transition-all flex items-center justify-center gap-1 text-center cursor-pointer ${
                activeTab === 'alerts' 
                  ? 'bg-emerald-500 text-white shadow-sm' 
                  : (isDarkMode ? 'bg-slate-800 text-slate-300 hover:bg-slate-700' : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-100')
              }`}
            >
              <Bell className="w-3 h-3 sm:w-3.5 sm:h-3.5 shrink-0" />
              <span className="truncate">{isAdminOrDataEntry ? 'تنبيهات مشتركة' : 'تنبيهاتي'}</span>
              {alerts.length > 0 && (
                <span className="bg-red-500 text-white text-[9px] px-1 py-0.2 rounded-full font-black shrink-0">
                  {alerts.length}
                </span>
              )}
            </button>

            <button 
              onClick={() => {
                userSwitchedTabRef.current = true;
                setActiveTab('notes');
              }} 
              className={`flex-1 min-w-0 px-1 sm:px-2.5 py-1.5 sm:py-2 rounded-xl font-bold text-[10px] sm:text-xs transition-all flex items-center justify-center gap-1 text-center cursor-pointer ${
                activeTab === 'notes' 
                  ? 'bg-emerald-500 text-white shadow-sm' 
                  : (isDarkMode ? 'bg-slate-800 text-slate-300 hover:bg-slate-700' : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-100')
              }`}
            >
              <FileText className="w-3 h-3 sm:w-3.5 sm:h-3.5 shrink-0" />
              <span className="truncate">{isAdminOrDataEntry ? 'ملاحظات مشتركة' : 'ملاحظاتي'}</span>
              {notes.length > 0 && (
                <span className="bg-blue-500 text-white text-[9px] px-1 py-0.2 rounded-full font-black shrink-0">
                  {notes.length}
                </span>
              )}
            </button>

            {/* Daily tasks and Notifications are ONLY for delegates */}
            {!isAdminOrDataEntry && (
              <>
                <button 
                  onClick={() => {
                    userSwitchedTabRef.current = true;
                    setActiveTab('notifications');
                  }} 
                  className={`flex-1 min-w-0 px-1 sm:px-2.5 py-1.5 sm:py-2 rounded-xl font-bold text-[10px] sm:text-xs transition-all flex items-center justify-center gap-1 text-center cursor-pointer ${
                    activeTab === 'notifications' 
                      ? 'bg-emerald-500 text-white shadow-sm' 
                      : (isDarkMode ? 'bg-slate-800 text-slate-300 hover:bg-slate-700' : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-100')
                  }`}
                >
                  <span className="truncate">إشعارات</span>
                  {(() => {
                    const unreadNotifsCount = globalNotifs.filter((n) => !readsMap[n.id]).length;
                    return unreadNotifsCount > 0 ? (
                      <span className="bg-red-500 text-white text-[9px] px-1.5 py-0.2 rounded-full font-black shrink-0 animate-pulse">
                        {unreadNotifsCount}
                      </span>
                    ) : null;
                  })()}
                </button>
                <button 
                  onClick={() => {
                    userSwitchedTabRef.current = true;
                    setActiveTab('tasks');
                  }} 
                  className={`flex-1 min-w-0 px-1 sm:px-2.5 py-1.5 sm:py-2 rounded-xl font-bold text-[10px] sm:text-xs transition-all flex items-center justify-center gap-1 text-center cursor-pointer ${
                    activeTab === 'tasks' 
                      ? 'bg-emerald-500 text-white shadow-sm' 
                      : (isDarkMode ? 'bg-slate-800 text-slate-300 hover:bg-slate-700' : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-100')
                  }`}
                >
                  <span className="truncate">المهام</span>
                </button>
              </>
            )}
          </div>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto overflow-x-hidden p-3 sm:p-5 min-w-0">
          {activeTab === 'alerts' && (
            <div className="space-y-4 sm:space-y-5">
              {isAdmin && (
                <div className="space-y-2">
                  <button
                    type="button"
                    onClick={() => setShowBroadcastModal(true)}
                    className="w-full py-3 px-4 rounded-2xl bg-gradient-to-r from-amber-500 via-orange-500 to-amber-600 hover:from-amber-400 hover:to-orange-400 text-slate-950 font-black text-xs sm:text-sm flex items-center justify-center gap-2 shadow-md transition-all cursor-pointer active:scale-98"
                  >
                    <Radio className="w-4 h-4 sm:w-5 sm:h-5 animate-pulse" />
                    <span>إرسال إشعارات عامة للمندوبين (Broadcast to Representatives) 📢</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowTargetedNotifModal(true)}
                    className="w-full py-2.5 px-4 rounded-2xl bg-gradient-to-r from-indigo-600 via-blue-600 to-emerald-600 hover:from-indigo-500 hover:to-emerald-500 text-white font-black text-xs sm:text-sm flex items-center justify-center gap-2 shadow-md transition-all cursor-pointer active:scale-98"
                  >
                    <Users className="w-4 h-4 sm:w-5 sm:h-5 shrink-0" />
                    <span>تحديد مندوبين وإرسال إشعار (اختيار بالأسماء) 🎯</span>
                  </button>
                </div>
              )}

              <div className={`p-3 sm:p-4 rounded-xl border ${isDarkMode ? 'bg-slate-800 border-slate-700' : 'bg-slate-50 border-slate-200'}`}>
                <h3 className="font-bold mb-2 text-xs sm:text-sm flex items-center gap-1.5 sm:gap-2">
                  <Bell className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-emerald-500" />
                  <span>{isAdminOrDataEntry ? 'إضافة تنبيه يظهر للأدمن ومدخل البيانات فوراً' : 'إضافة تنبيه جديد'}</span>
                </h3>
                <textarea 
                  value={alertNote}
                  onChange={(e) => setAlertNote(e.target.value)}
                  placeholder={isAdminOrDataEntry ? "اكتب التنبيه هنا (سيظهر للأدمن ومدخل البيانات فوراً)..." : "اكتب التنبيه هنا..."}
                  className={`w-full p-2.5 rounded-lg border text-xs sm:text-sm mb-2.5 ${isDarkMode ? 'bg-slate-900 border-slate-700' : 'bg-white border-slate-300'}`}
                  rows={2}
                />
                <div className="flex flex-wrap gap-2 mb-2.5">
                  <div className="flex-1 min-w-[120px]">
                    <label className="block text-[9px] sm:text-[10px] mb-0.5 opacity-70">التاريخ</label>
                    <input type="date" value={alertDate} onChange={e => setAlertDate(e.target.value)} className={`w-full p-1.5 sm:p-2 rounded-lg border text-xs ${isDarkMode ? 'bg-slate-900 border-slate-700' : 'bg-white border-slate-300'}`} />
                  </div>
                  <div className="w-[68px] sm:w-[80px]">
                    <label className="block text-[9px] sm:text-[10px] mb-0.5 opacity-70">الساعة</label>
                    <select value={alertHour} onChange={e => setAlertHour(e.target.value)} className={`w-full p-1.5 sm:p-2 rounded-lg border text-xs ${isDarkMode ? 'bg-slate-900 border-slate-700' : 'bg-white border-slate-300'}`}>
                      {Array.from({length: 24}).map((_, i) => <option key={i} value={i.toString().padStart(2, '0')}>{i.toString().padStart(2, '0')}</option>)}
                    </select>
                  </div>
                  <div className="w-[68px] sm:w-[80px]">
                    <label className="block text-[9px] sm:text-[10px] mb-0.5 opacity-70">الدقيقة</label>
                    <select value={alertMinute} onChange={e => setAlertMinute(e.target.value)} className={`w-full p-1.5 sm:p-2 rounded-lg border text-xs ${isDarkMode ? 'bg-slate-900 border-slate-700' : 'bg-white border-slate-300'}`}>
                      {Array.from({length: 60}).map((_, i) => <option key={i} value={i.toString().padStart(2, '0')}>{i.toString().padStart(2, '0')}</option>)}
                    </select>
                  </div>
                </div>
                <button onClick={handleSaveAlert} className="w-full py-1.5 sm:py-2 bg-emerald-600 hover:bg-emerald-500 text-white font-bold rounded-lg transition-colors text-xs sm:text-sm shadow-sm cursor-pointer">
                  حفظ التنبيه
                </button>
              </div>
              
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-bold text-xs sm:text-sm opacity-80 flex items-center gap-1.5">
                    <span>التنبيهات المحفوظة</span>
                    <span className="text-[11px] opacity-60">({alerts.length})</span>
                  </h3>
                  {alerts.length > 1 && (
                    <button
                      type="button"
                      onClick={handleDeleteAllAlerts}
                      disabled={isClearingAllAlerts}
                      className="px-2.5 py-1 rounded-lg bg-red-500/10 hover:bg-red-500/20 text-red-600 dark:text-red-400 text-[11px] font-black flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-50"
                      title="مسح جميع التنبيهات المحفوظة"
                    >
                      <Trash2 className="w-3 h-3" />
                      <span>{isClearingAllAlerts ? 'جاري المسح...' : 'مسح الكل'}</span>
                    </button>
                  )}
                </div>
                {alertActionError && (
                  <div className="p-2 rounded-lg bg-red-500/10 border border-red-500/30 text-red-600 dark:text-red-400 text-[11px] font-bold text-center">
                    {alertActionError}
                  </div>
                )}
                {alerts.length === 0 ? (
                  <p className="text-xs opacity-50 text-center py-4">لا توجد تنبيهات محفوظة</p>
                ) : alerts.map((a, idx) => (
                  <div key={a.id || `alert-${idx}`} className={`p-2.5 sm:p-3.5 rounded-xl border flex items-start justify-between gap-2.5 shadow-sm ${isDarkMode ? 'bg-slate-800 border-slate-700' : 'bg-white border-slate-200'}`}>
                    <div className="flex-1">
                      {isAdminOrDataEntry && (
                        <div className="flex items-center gap-1.5 mb-1">
                          <span className={`px-1.5 py-0.2 rounded text-[9px] sm:text-[10px] font-black ${
                            (a.authorRole === 'الأدمن' || a.authorName === 'الأدمن')
                              ? 'bg-purple-600 text-white'
                              : 'bg-blue-600 text-white'
                          }`}>
                            بواسطة: {a.authorRole || a.authorName || 'تنبيه'}
                          </span>
                        </div>
                      )}
                      <p className="font-bold text-xs sm:text-sm mb-0.5 leading-relaxed">{a.note}</p>
                      <p className="text-[9px] sm:text-[10px] opacity-70 text-emerald-500 font-bold">
                        موعد التنبيه: <span dir="ltr">{formatEnglishDateTime(a.targetTime, '-', false)}</span>
                      </p>
                    </div>
                    <button 
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleDeleteAlert(a.id);
                      }}
                      disabled={deletingAlertId === a.id || isClearingAllAlerts}
                      className="px-2 py-1 rounded-md hover:bg-red-500/10 text-red-500 transition-colors flex items-center gap-1 text-[11px] font-bold shrink-0 cursor-pointer disabled:opacity-50"
                      title="مسح التنبيه"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>{deletingAlertId === a.id ? 'جاري...' : 'مسح'}</span>
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {activeTab === 'notes' && (
            <div className="space-y-4 sm:space-y-5">
              <div className={`p-3 sm:p-4 rounded-xl border ${isDarkMode ? 'bg-slate-800 border-slate-700' : 'bg-slate-50 border-slate-200'}`}>
                <h3 className="font-bold mb-2 text-xs sm:text-sm flex items-center gap-1.5 sm:gap-2">
                  <FileText className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-emerald-500" />
                  <span>{isAdminOrDataEntry ? 'إضافة ملاحظة تظهر للأدمن ومدخل البيانات فوراً' : 'إضافة ملاحظة'}</span>
                </h3>
                <textarea 
                  value={newNote}
                  onChange={(e) => setNewNote(e.target.value)}
                  placeholder={isAdminOrDataEntry ? "اكتب ملاحظتك هنا (ستظهر مباشرة للأدمن ومدخل البيانات)..." : "اكتب ملاحظتك هنا..."}
                  className={`w-full p-2.5 rounded-lg border text-xs sm:text-sm mb-2.5 min-h-[75px] sm:min-h-[90px] ${isDarkMode ? 'bg-slate-900 border-slate-700' : 'bg-white border-slate-300'}`}
                />
                <button onClick={handleSaveNote} className="w-full py-1.5 sm:py-2 bg-emerald-600 hover:bg-emerald-500 text-white font-bold rounded-lg transition-colors text-xs sm:text-sm shadow-sm cursor-pointer">
                  حفظ الملاحظة
                </button>
              </div>

              <div className="space-y-2.5">
                <h3 className="font-bold text-xs sm:text-sm opacity-80 flex items-center justify-between">
                  <span>الملاحظات المحفوظة</span>
                  <span className="text-[11px] opacity-60">({notes.length})</span>
                </h3>

                {notes.length === 0 ? (
                  <p className="text-xs opacity-50 text-center py-4">لا توجد ملاحظات محفوظة</p>
                ) : notes.map(n => (
                  <div 
                    key={n.id} 
                    className={`p-2.5 sm:p-3.5 rounded-xl border flex flex-col gap-2 transition-all shadow-sm ${
                      isDarkMode ? 'bg-slate-800/90 border-slate-700' : 'bg-amber-50/80 border-amber-200'
                    }`}
                  >
                    {/* Header above the note: Author + Edit and Delete buttons (تعديل أو مسح) */}
                    <div className="flex items-center justify-between pb-1.5 border-b border-slate-200/50 dark:border-slate-700/60">
                      <div className="flex items-center gap-1.5">
                        <span className={`px-1.5 py-0.2 rounded text-[9px] sm:text-[10px] font-black ${
                          (n.authorRole === 'الأدمن' || n.authorName === 'الأدمن')
                            ? 'bg-purple-600 text-white'
                            : 'bg-blue-600 text-white'
                        }`}>
                          {n.authorRole || n.authorName || 'ملاحظة'}
                        </span>
                        <span className="text-[9px] sm:text-[10px] opacity-60 font-bold" dir="ltr">
                          {formatEnglishDate(n.createdAt, '-')} - {formatEnglishTime(n.createdAt, false, '')}
                        </span>
                        {n.updatedAt && n.updatedAt !== n.createdAt && (
                          <span className="text-[8px] text-amber-500 font-bold">(معدلة)</span>
                        )}
                      </div>

                      {/* Action buttons: تعديل او مسح فوق الملاحظة */}
                      <div className="flex items-center gap-1">
                        <button
                          onClick={() => {
                            setEditingNoteId(n.id);
                            setEditingNoteContent(n.content);
                          }}
                          className="flex items-center gap-0.5 px-2 py-0.5 rounded text-[11px] font-bold bg-amber-500 hover:bg-amber-600 text-white transition-all shadow-sm active:scale-95 cursor-pointer"
                          title="تعديل الملاحظة"
                        >
                          <Edit2 className="w-3 h-3" />
                          <span>تعديل</span>
                        </button>

                        <button
                          onClick={() => handleDeleteNote(n.id)}
                          className="flex items-center gap-0.5 px-2 py-0.5 rounded text-[11px] font-bold bg-red-500 hover:bg-red-600 text-white transition-all shadow-sm active:scale-95 cursor-pointer"
                          title="مسح الملاحظة"
                        >
                          <Trash2 className="w-3 h-3" />
                          <span>مسح</span>
                        </button>
                      </div>
                    </div>

                    {/* Content of the note or Edit Form */}
                    {editingNoteId === n.id ? (
                      <div className="flex flex-col gap-1.5 mt-1">
                        <textarea
                          value={editingNoteContent}
                          onChange={(e) => setEditingNoteContent(e.target.value)}
                          className={`w-full p-2 rounded-lg border text-xs sm:text-sm font-bold ${
                            isDarkMode ? 'bg-slate-900 border-slate-600 text-white' : 'bg-white border-amber-300 text-slate-800'
                          }`}
                          rows={3}
                          autoFocus
                        />
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            onClick={() => handleUpdateNote(n.id)}
                            className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-bold rounded-lg transition-all shadow-sm cursor-pointer"
                          >
                            حفظ التعديل
                          </button>
                          <button
                            onClick={() => {
                              setEditingNoteId(null);
                              setEditingNoteContent('');
                            }}
                            className="px-2.5 py-1 bg-slate-500 hover:bg-slate-600 text-white text-[11px] font-bold rounded-lg transition-all cursor-pointer"
                          >
                            إلغاء
                          </button>
                        </div>
                      </div>
                    ) : (
                      <p className="font-bold text-xs sm:text-sm leading-relaxed whitespace-pre-wrap text-slate-900 dark:text-slate-100 pr-0.5">
                        {n.content}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {activeTab === 'notifications' && !isAdminOrDataEntry && (
            <div className="space-y-4">
              {/* Background Web Push Notifications Card */}
              <div className={`p-3 rounded-2xl border space-y-2 text-xs ${
                webPushStatus === 'subscribed'
                  ? 'bg-emerald-50/90 dark:bg-emerald-950/40 border-emerald-300 dark:border-emerald-700 text-emerald-900 dark:text-emerald-200'
                  : webPushStatus === 'denied'
                  ? 'bg-rose-50/90 dark:bg-rose-950/40 border-rose-300 dark:border-rose-800 text-rose-900 dark:text-rose-200'
                  : webPushStatus === 'ios_install_required'
                  ? 'bg-amber-50/90 dark:bg-amber-950/40 border-amber-300 dark:border-amber-700 text-amber-900 dark:text-amber-200'
                  : 'bg-sky-50/80 dark:bg-sky-950/30 border-sky-200 dark:border-sky-800 text-slate-800 dark:text-slate-200'
              }`}>
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-2 min-w-0">
                    {webPushStatus === 'subscribed' ? (
                      <Smartphone className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                    ) : webPushStatus === 'denied' ? (
                      <BellOff className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
                    ) : (
                      <Bell className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />
                    )}
                    <div className="min-w-0">
                      <p className="font-black text-xs leading-tight">
                        إشعارات الهاتف (حتى عند إغلاق التطبيق)
                      </p>
                      <p className="text-[11px] opacity-85 mt-0.5 leading-snug">
                        {webPushStatus === 'loading' && 'جاري التحقق من حالة الإشعارات...'}
                        {webPushStatus === 'subscribed' && 'مفعّل على هذا الجهاز — ستصلك إشعارات الإدارة في لوحة إشعارات الهاتف.'}
                        {webPushStatus === 'unsubscribed' && 'غير مفعّل — فعّل الإشعارات لتصلك تنبيهات الإدارة حتى عندما يكون المتصفح مغلقاً.'}
                        {webPushStatus === 'denied' && 'مرفوض من المتصفح — يرجى السماح بالإشعارات من إعدادات المتصفح ثم إعادة المحاولة.'}
                        {webPushStatus === 'ios_install_required' && 'اضغط مشاركة ثم إضافة إلى الشاشة الرئيسية، وافتح التطبيق من الأيقونة لتفعيل إشعارات الهاتف.'}
                        {webPushStatus === 'unconfigured' && 'إشعارات الخلفية بانتظار إكمال إعداد مفاتيح VAPID على السيرفر.'}
                        {webPushStatus === 'unsupported' && 'هذا المتصفح لا يدعم إشعارات الدفع في الخلفية.'}
                      </p>
                    </div>
                  </div>
                  {webPushStatus === 'subscribed' ? (
                    <button
                      type="button"
                      disabled={isPushBusy}
                      onClick={handleDisableWebPush}
                      className="px-3 py-1.5 rounded-xl bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-200 text-[11px] font-black hover:bg-slate-50 dark:hover:bg-slate-700 transition-all shadow-xs cursor-pointer shrink-0 disabled:opacity-60 inline-flex items-center gap-1"
                    >
                      {isPushBusy && <Loader2 className="w-3 h-3 animate-spin" />}
                      <span>إلغاء التفعيل</span>
                    </button>
                  ) : (webPushStatus === 'unsubscribed' || webPushStatus === 'denied') ? (
                    <button
                      type="button"
                      disabled={isPushBusy}
                      onClick={handleEnableWebPush}
                      className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-black transition-all shadow-xs cursor-pointer shrink-0 disabled:opacity-60 inline-flex items-center gap-1"
                    >
                      {isPushBusy ? <Loader2 className="w-3 h-3 animate-spin" /> : <Bell className="w-3 h-3" />}
                      <span>تفعيل إشعارات الهاتف</span>
                    </button>
                  ) : null}
                </div>
              </div>

              {/* Audio Notification Sound Status & Test Card */}
              <div className={`p-2.5 sm:p-3 rounded-2xl border flex items-center justify-between text-xs font-bold ${
                soundEnabled 
                  ? 'bg-emerald-50/80 dark:bg-emerald-950/40 border-emerald-300 dark:border-emerald-700 text-emerald-900 dark:text-emerald-200' 
                  : 'bg-slate-100 dark:bg-slate-800/60 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
              }`}>
                <div className="flex items-center gap-2">
                  {soundEnabled ? (
                    <Volume2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  ) : (
                    <VolumeX className="w-4 h-4 text-slate-400 shrink-0" />
                  )}
                  <span>{soundEnabled ? '🔔 التنبيه الصوتي مفعل: ستسمع نغمة واضحة عند أي إشعار جديد' : '🔕 التنبيه الصوتي متوقف'}</span>
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    if (!soundEnabled) {
                      setSoundEnabled(true);
                      setNotificationSoundEnabled(true);
                    }
                    await testNotificationSound();
                  }}
                  className="px-2.5 py-1 rounded-xl bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 text-[10px] sm:text-[11px] font-black hover:bg-slate-50 dark:hover:bg-slate-700 transition-all shadow-xs cursor-pointer shrink-0"
                >
                  🔊 تجربة النغمة
                </button>
              </div>

              {(() => {
                const visibleNotifs = globalNotifs.filter(
                  (notif) => !isNotificationExpiredAfterRead(readsMap[notif.id], nowTick)
                );
                if (visibleNotifs.length === 0) {
                  return <p className="text-center p-4 text-xs opacity-60">لا توجد إشعارات</p>;
                }
                return visibleNotifs.map((notif) => {
                const readAt = readsMap[notif.id];
                const isRead = !!readAt;

                const isStatusAlert = notif.notificationType === 'new_customer_status';
                const isApprovedAlert = isStatusAlert && notif.status === 'approved';
                const isRejectedAlert = isStatusAlert && notif.status === 'rejected';

                const markAsRead = async () => {
                  if (!isRead && currentUser?.name) {
                    const clickedAt = Date.now();
                    setReadsMap((prev) => ({ ...prev, [notif.id]: clickedAt }));
                    setNowTick(clickedAt);
                    try {
                      await setDoc(doc(db, 'delegate_notification_reads', `${currentUser.name}_${notif.id}`), {
                        delegateName: currentUser.name,
                        notificationId: notif.id,
                        readAt: clickedAt
                      });
                    } catch (e) {
                      console.error(e);
                      setReadsMap((prev) => {
                        const next = { ...prev };
                        delete next[notif.id];
                        return next;
                      });
                    }
                  }
                };

                if (isStatusAlert) {
                  return (
                    <div
                      key={notif.id}
                      onClick={markAsRead}
                      className={`p-3.5 sm:p-4 rounded-2xl border flex items-start gap-3 cursor-pointer transition-all shadow-xs ${
                        isApprovedAlert
                          ? isDarkMode
                            ? 'bg-emerald-950/40 border-emerald-700/70 hover:bg-emerald-950/60'
                            : 'bg-emerald-50/90 border-emerald-300 hover:bg-emerald-100/70'
                          : isRejectedAlert
                          ? isDarkMode
                            ? 'bg-rose-950/40 border-rose-700/70 hover:bg-rose-950/60'
                            : 'bg-rose-50/90 border-rose-300 hover:bg-rose-100/70'
                          : isDarkMode
                          ? 'bg-amber-950/40 border-amber-700/70 hover:bg-amber-950/60'
                          : 'bg-amber-50/90 border-amber-300 hover:bg-amber-100/70'
                      } ${!isRead ? 'ring-2 ring-offset-1 ring-indigo-500/60' : 'opacity-85'}`}
                    >
                      <div
                        className={`p-2.5 rounded-xl shrink-0 ${
                          isApprovedAlert
                            ? 'bg-emerald-500/20 text-emerald-600 dark:text-emerald-300'
                            : isRejectedAlert
                            ? 'bg-rose-500/20 text-rose-600 dark:text-rose-300'
                            : 'bg-amber-500/20 text-amber-600 dark:text-amber-300'
                        }`}
                      >
                        {isApprovedAlert ? (
                          <CheckCircle2 className="w-5 h-5" />
                        ) : isRejectedAlert ? (
                          <XCircle className="w-5 h-5" />
                        ) : (
                          <Clock className="w-5 h-5" />
                        )}
                      </div>

                      <div className="flex-1 min-w-0 space-y-1">
                        <div className="flex items-start justify-between gap-2">
                          <h4 className="font-black text-xs sm:text-sm text-slate-900 dark:text-white">
                            {notif.title || 'تحديث حالة طلب تعريف محل جديد'}
                          </h4>
                          {notif.timestamp && (
                            <span dir="ltr" className="text-[10px] font-mono font-bold text-slate-500 dark:text-slate-400 shrink-0">
                              {formatEnglishDateTime(notif.timestamp, '', false)}
                            </span>
                          )}
                        </div>

                        <p className="text-xs sm:text-sm font-bold leading-relaxed whitespace-pre-wrap text-slate-800 dark:text-slate-100">
                          {notif.text}
                        </p>

                        <div className="pt-1 flex items-center justify-between gap-2">
                          <span
                            className={`text-[10px] font-black ${
                              !isRead
                                ? 'text-indigo-600 dark:text-indigo-400'
                                : 'text-emerald-600 dark:text-emerald-400'
                            }`}
                          >
                            {!isRead ? 'تنبيه جديد — انقر لتأكيد القراءة' : 'تمت القراءة ✓ • يُخفى بعد 12 ساعة'}
                          </span>
                        </div>
                      </div>
                    </div>
                  );
                }

                const isEvalNotif =
                  notif.notificationType === 'evaluation_daily_report' ||
                  notif.notificationType === 'evaluation_best_recognition' ||
                  notif.notificationType === 'evaluation_warning';

                if (isEvalNotif) {
                  const isBest = notif.notificationType === 'evaluation_best_recognition';
                  const isWarning = notif.notificationType === 'evaluation_warning';

                  const cardBorderClass = isBest
                    ? isDarkMode
                      ? 'bg-slate-900 border-amber-500/45 hover:bg-slate-800/80'
                      : 'bg-white border-amber-300 hover:bg-amber-50/40'
                    : isWarning
                    ? isDarkMode
                      ? 'bg-slate-900 border-rose-500/45 hover:bg-slate-800/80'
                      : 'bg-white border-rose-300 hover:bg-rose-50/40'
                    : isDarkMode
                    ? 'bg-slate-900 border-emerald-500/35 hover:bg-slate-800/80'
                    : 'bg-white border-emerald-200 hover:bg-emerald-50/30';

                  const accentBarClass = isBest
                    ? 'border-r-4 border-r-amber-500'
                    : isWarning
                    ? 'border-r-4 border-r-rose-500'
                    : 'border-r-4 border-r-emerald-500';

                  const iconWrapClass = isBest
                    ? 'bg-amber-500/15 text-amber-600 dark:text-amber-400'
                    : isWarning
                    ? 'bg-rose-500/15 text-rose-600 dark:text-rose-400'
                    : 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400';

                  const categoryLabel = isBest
                    ? 'تهنئة وتقدير'
                    : isWarning
                    ? 'تنبيه التزام وأداء'
                    : 'التقرير اليومي للتقييم';

                  const categoryLabelColor = isBest
                    ? 'text-amber-600 dark:text-amber-400'
                    : isWarning
                    ? 'text-rose-600 dark:text-rose-400'
                    : 'text-emerald-600 dark:text-emerald-400';

                  return (
                    <div
                      key={notif.id}
                      onClick={markAsRead}
                      className={`p-3.5 sm:p-4 rounded-xl border ${accentBarClass} flex items-start gap-3 cursor-pointer transition-colors ${cardBorderClass}`}
                    >
                      <div className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${iconWrapClass}`}>
                        {isBest ? (
                          <Trophy className="w-4.5 h-4.5" />
                        ) : isWarning ? (
                          <AlertTriangle className="w-4.5 h-4.5" />
                        ) : (
                          <Award className="w-4.5 h-4.5" />
                        )}
                      </div>

                      <div className="flex-1 min-w-0 space-y-1.5">
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <span className={`text-[11px] font-black ${categoryLabelColor}`}>
                            {categoryLabel}
                          </span>
                          {notif.timestamp && (
                            <span dir="ltr" className="text-[10px] font-mono font-bold text-slate-400 tabular-nums">
                              {formatEnglishDateTime(notif.timestamp, '', false)}
                            </span>
                          )}
                        </div>

                        {notif.title && (
                          <h4 className="font-black text-xs sm:text-sm text-slate-900 dark:text-white leading-snug">
                            {notif.title}
                          </h4>
                        )}

                        <p className="text-xs font-bold leading-relaxed whitespace-pre-line text-slate-700 dark:text-slate-200">
                          {notif.text}
                        </p>

                        <div
                          className={`pt-1.5 border-t flex items-center justify-between gap-2 text-[10px] font-black ${
                            isDarkMode ? 'border-slate-800' : 'border-slate-100'
                          }`}
                        >
                          {!isRead ? (
                            <span className="text-indigo-600 dark:text-indigo-400">
                              رسالة جديدة — انقر لتأكيد القراءة
                            </span>
                          ) : (
                            <span className="text-emerald-600 dark:text-emerald-400">تمت القراءة ✓ • يُخفى بعد 12 ساعة</span>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                }

                return (
                  <div 
                    key={notif.id} 
                    onClick={markAsRead}
                    className={`p-4 rounded-xl border flex items-start gap-3.5 cursor-pointer transition-all ${
                      isDarkMode
                        ? 'bg-slate-800 border-slate-700 hover:bg-slate-700'
                        : 'bg-white border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    <div
                      className={`p-2.5 rounded-lg shrink-0 ${
                        isRead
                          ? 'bg-emerald-100 text-emerald-600'
                          : 'bg-blue-100 text-blue-600'
                      }`}
                    >
                      <Info className="w-5 h-5" />
                    </div>
                    <div className="flex-1 min-w-0">
                      {notif.title && (
                        <h4 className="font-black text-xs sm:text-sm text-slate-900 dark:text-white mb-1">
                          {notif.title}
                        </h4>
                      )}
                      <p 
                        className={`transition-all duration-300 whitespace-pre-wrap leading-relaxed ${
                          isRead
                            ? 'font-normal text-sm opacity-90'
                            : 'font-black text-lg blur-[3px] opacity-70 select-none'
                        }`}
                      >
                        {notif.text}
                      </p>
                      <div className="flex items-center justify-between gap-2 mt-2">
                        {!isRead ? (
                          <p className="text-[10px] text-blue-500 font-bold">
                            انقر للقراءة
                          </p>
                        ) : (
                          <p className="text-[10px] text-emerald-600 dark:text-emerald-400 font-bold">تمت القراءة ✓ • يُخفى بعد 12 ساعة</p>
                        )}
                        {notif.timestamp && (
                          <span dir="ltr" className="text-[10px] font-mono font-bold text-slate-400">
                            {formatEnglishDateTime(notif.timestamp, '', false)}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                );
              });
              })()}
            </div>
          )}

          {activeTab === 'route' && (
            <div className="space-y-4">
              <div className={`p-3 rounded-xl border flex flex-col sm:flex-row gap-2 ${isDarkMode ? 'bg-slate-800 border-slate-700' : 'bg-white border-slate-200'}`}>
                <select disabled={!currentUser?.isAdmin} value={routeFilterDelegate} onChange={e => setRouteFilterDelegate(e.target.value)} className={`flex-1 p-2 rounded-lg border text-xs font-bold ${isDarkMode ? 'bg-slate-900 border-slate-700' : 'bg-slate-50 border-slate-300'} ${!currentUser?.isAdmin ? 'opacity-50 cursor-not-allowed' : ''}`}>
                  <option value="">كل المندوبين</option>
                  {delegatesList.map(d => (
                    <option key={d} value={d}>{d}</option>
                  ))}
                </select>
                <select value={routeFilterDay} onChange={e => setRouteFilterDay(e.target.value)} className={`flex-1 p-2 rounded-lg border text-xs font-bold ${isDarkMode ? 'bg-slate-900 border-slate-700' : 'bg-slate-50 border-slate-300'}`}>
                  <option value="">كل الأيام</option>
                  <option value="السبت">السبت</option>
                  <option value="الاحد">الاحد</option>
                  <option value="الاثنين">الاثنين</option>
                  <option value="الثلاثاء">الثلاثاء</option>
                  <option value="الاربعاء">الاربعاء</option>
                  <option value="الخميس">الخميس</option>
                </select>
                <input 
                  type="text" 
                  value={searchQuery} 
                  onChange={e => setSearchQuery(e.target.value)} 
                  placeholder="بحث عن اسم محل..." 
                  className={`flex-1 p-2 rounded-lg border text-xs font-bold ${isDarkMode ? 'bg-slate-900 border-slate-700' : 'bg-slate-50 border-slate-300'}`}
                />
              </div>
              
              <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-700">
                <table className="w-full text-[10px] sm:text-xs text-right whitespace-nowrap">
                  <thead className={`font-bold ${isDarkMode ? 'bg-slate-800 text-slate-300' : 'bg-slate-100 text-slate-700'}`}>
                    <tr>
                      <th className="px-3 py-2 border-b dark:border-slate-700 cursor-pointer" onClick={() => handleSort('customerCode')}>الكود</th>
                      <th className="px-3 py-2 border-b dark:border-slate-700 cursor-pointer" onClick={() => handleSort('customerName')}>الاسم ({filteredRoutes.length})</th>
                      <th className="px-3 py-2 border-b dark:border-slate-700 cursor-pointer" onClick={() => handleSort('customerAddress')}>العنوان</th>
                      <th className="px-3 py-2 border-b dark:border-slate-700 cursor-pointer" onClick={() => handleSort('path')}>المسار</th>
                    </tr>
                  </thead>
                  <tbody className={`divide-y ${isDarkMode ? 'divide-slate-700 bg-slate-900 text-slate-300' : 'divide-slate-200 bg-white text-slate-700'}`}>
                    {Object.entries(filteredRoutes.reduce((acc, r) => {
                      const day = r.path || 'غير مصنف';
                      if (!acc[day]) acc[day] = [];
                      acc[day].push(r);
                      return acc;
                    }, {} as Record<string, RouteItem[]>)).map(([day, dayRoutes]) => (
                      <React.Fragment key={day}>
                        <tr>
                          <td colSpan={4} className={`px-3 py-2 font-bold ${isDarkMode ? 'bg-slate-800 text-emerald-400' : 'bg-slate-100 text-emerald-700'}`}>
                            {day}
                          </td>
                        </tr>
                        {dayRoutes.map(r => (
                          <tr key={r.id} className={`hover:${isDarkMode ? 'bg-slate-800' : 'bg-slate-50'} transition-colors`}>
                            <td className="px-3 py-2">{r.customerCode}</td>
                            <td className="px-3 py-2">{r.customerName}</td>
                            <td className="px-3 py-2">{r.customerAddress}</td>
                            <td className="px-3 py-2">{r.path}</td>
                          </tr>
                        ))}
                      </React.Fragment>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {activeTab === 'tasks' && !isAdminOrDataEntry && (
            <div className="space-y-4">
              <h3 className="text-emerald-800 dark:text-emerald-200 font-black text-lg mb-4 text-center">المهام اليومية المسندة إليك</h3>
              {dailyTask ? (
                dailyTask.split('\n').filter(t => t.trim() !== '').map((task, index) => {
                  const isCompleted = completedTasks[index];
                  const completionTime = completionTimes[index] || 0;
                  const sixHoursMs = 6 * 60 * 60 * 1000;
                  
                  if (isCompleted && Date.now() - completionTime > sixHoursMs) {
                    return null;
                  }

                  return (
                    <div key={index} className="flex items-center p-4 bg-white dark:bg-slate-800 rounded-xl border border-emerald-100 dark:border-emerald-900 shadow-sm gap-3">
                      <div className="flex gap-1">
                        <button 
                          onClick={() => toggleTaskCompletion(index, true)}
                          className={`w-8 h-8 flex items-center justify-center rounded-lg transition-colors ${
                            isCompleted
                              ? 'bg-emerald-500 text-white' 
                              : 'bg-emerald-100 text-emerald-700 hover:bg-emerald-200'
                          }`}
                        >
                          ✓
                        </button>
                        <button 
                          onClick={() => toggleTaskCompletion(index, false)}
                          className={`w-8 h-8 flex items-center justify-center rounded-lg transition-colors ${
                            !isCompleted
                              ? 'bg-red-500 text-white' 
                              : 'bg-red-100 text-red-700 hover:bg-red-200'
                          }`}
                        >
                          ✗
                        </button>
                      </div>
                      <div className="flex-1 text-right">
                        <p className="font-bold text-sm sm:text-base text-emerald-900 dark:text-emerald-100">
                          {task}
                        </p>
                        {isCompleted && (
                          <p className="text-[10px] text-emerald-600 font-bold mt-1">
                            مكتملة في: <span dir="ltr">{formatEnglishDateTime(completionTime, '-', true)}</span>
                          </p>
                        )}
                      </div>
                    </div>
                  );
                })
              ) : (
                <p className="text-center font-bold text-sm sm:text-base text-emerald-900 dark:text-emerald-100 bg-white/50 dark:bg-black/20 p-4 rounded-xl w-full shadow-sm">
                  لا توجد مهام مسندة لهذا اليوم.
                </p>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Admin Broadcast Modal */}
      <AdminBroadcastModal
        isOpen={showBroadcastModal}
        onClose={() => setShowBroadcastModal(false)}
        isDarkMode={isDarkMode}
      />

      {/* Targeted Delegate Notification Modal */}
      <TargetedDelegateNotificationModal
        isOpen={showTargetedNotifModal}
        onClose={() => setShowTargetedNotifModal(false)}
        isDarkMode={isDarkMode}
      />
    </div>
  );
};

export default DelegatePanelModal;

