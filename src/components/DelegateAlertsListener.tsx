import React, { useEffect, useState, useRef } from 'react';
import { collection, query, where, doc, writeBatch, getDocs, updateDoc } from 'firebase/firestore';
import { AlertTriangle, Clock, Pencil, X } from 'lucide-react';
import { db } from '../lib/firebase';
import { useSales } from '../context/SalesContext';
import { DebtItem, NewCustomerDefinition } from '../types';
import { logFirestoreErrorGracefully, isGlobalQuotaExceeded, safeOnSnapshot } from '../lib/firestoreUtils';
import { playNotificationSound } from '../utils/soundAlert';
import {
  isNewCustomerDefForDelegate,
  isNotificationForDelegate,
  OPEN_EDIT_NEW_CUSTOMER_DEF_EVENT,
  PENDING_EDIT_NEW_CUSTOMER_DEF_KEY,
  REJECTED_NEW_CUST_REMINDER_INTERVAL_MS,
} from '../utils/notificationUtils';

interface AlertData {
  id: string;
  note: string;
  targetTime: number;
  notified?: boolean;
}

export const DelegateAlertsListener: React.FC = () => {
  const { currentUser, addToast, setActiveTab, isDarkMode } = useSales();
  const [activeAlerts, setActiveAlerts] = useState<AlertData[]>([]);
  const [rejectedNewDefs, setRejectedNewDefs] = useState<NewCustomerDefinition[]>([]);
  const [dueRejectedDefs, setDueRejectedDefs] = useState<NewCustomerDefinition[]>([]);

  // Refs to prevent false audio alerts on initial page mount/load
  const isInitialNotifsLoaded = useRef(false);
  const knownNotifIds = useRef(new Set<string>());
  const lastTaskTimestamp = useRef<number>(Date.now());
  const initialTaskLoaded = useRef(false);
  const initialNotesLoaded = useRef(false);
  const knownNoteActionIds = useRef(new Set<string>());

  const isAdminOrDataEntry = Boolean(
    currentUser?.isAdmin ||
    currentUser?.role === 'admin' ||
    currentUser?.role === 'dataEntry' ||
    currentUser?.username?.toLowerCase() === 'rafatdata' ||
    currentUser?.name === 'الأدمن' ||
    currentUser?.name?.includes('مدخل')
  );

  useEffect(() => {
    if (!currentUser || isGlobalQuotaExceeded()) return;

    const unsubs: (() => void)[] = [];

    // 1. SCHEDULED ALERTS LISTENER
    if (isAdminOrDataEntry) {
      const alertsQ = collection(db, 'admin_data_entry_alerts');
      const unsub = safeOnSnapshot(
        alertsQ, 
        (snap: any) => {
          const loaded: AlertData[] = [];
          snap.forEach((d: any) => {
            const data = d.data() as AlertData;
            if (!data.notified) {
              if (data.note && (data.note.includes('قام الأدمن بتحديث') || data.note.includes('أهدافك ومبيعاتك') || data.note.includes('ملف أهداف'))) {
                updateDoc(doc(db, 'admin_data_entry_alerts', d.id), { notified: true }).catch(() => {});
                return;
              }
              loaded.push({ ...data, id: d.id });
            }
          });
          setActiveAlerts(loaded);
        },
        (err: any) => logFirestoreErrorGracefully(err, 'admin_data_entry_alerts'),
        'delegate_alerts_admin'
      );
      unsubs.push(unsub);
    } else {
      const delegateName = currentUser.name;
      const alertsQ = query(collection(db, 'delegate_alerts'), where('delegateName', '==', delegateName));
      const unsub = safeOnSnapshot(
        alertsQ, 
        (snap: any) => {
          const loaded: AlertData[] = [];
          snap.forEach((d: any) => {
            const data = d.data() as AlertData;
            if (!data.notified) {
              if (data.note && (data.note.includes('قام الأدمن بتحديث') || data.note.includes('أهدافك ومبيعاتك') || data.note.includes('ملف أهداف'))) {
                updateDoc(doc(db, 'delegate_alerts', d.id), { notified: true }).catch(() => {});
                return;
              }
              loaded.push({ ...data, id: d.id });
            }
          });
          setActiveAlerts(loaded);
        },
        (err: any) => logFirestoreErrorGracefully(err, 'delegate_alerts'),
        'delegate_alerts_user'
      );
      unsubs.push(unsub);
    }

    // 2. REAL-TIME ADMIN NOTIFICATIONS TO DELEGATES (Audio Chime on Arrival)
    if (!isAdminOrDataEntry) {
      const notifsQ = collection(db, 'admin_notifications');
      const unsubNotifs = safeOnSnapshot(
        notifsQ,
        (snap: any) => {
          if (!isInitialNotifsLoaded.current) {
            snap.forEach((d: any) => knownNotifIds.current.add(d.id));
            isInitialNotifsLoaded.current = true;
            return;
          }

          snap.docChanges().forEach((change: any) => {
            if (change.type === 'added' && !knownNotifIds.current.has(change.doc.id)) {
              knownNotifIds.current.add(change.doc.id);
              const notifData = change.doc.data();

              // Ignore targeted notifications meant for other representatives
              if (!isNotificationForDelegate(notifData, currentUser)) {
                return;
              }
              
              // Play audio alert chime!
              playNotificationSound();

              const isStatusAlert = notifData.notificationType === 'new_customer_status';
              const toastTitle =
                notifData.title ||
                (isStatusAlert
                  ? 'تحديث حالة طلب تعريف محل جديد'
                  : 'إشعار جديد من الإدارة 📢');
              const toastType = isStatusAlert
                ? notifData.status === 'rejected'
                  ? 'info'
                  : 'success'
                : notifData.notificationType === 'evaluation_best_recognition'
                ? 'success'
                : notifData.notificationType === 'evaluation_warning'
                ? 'reminder'
                : 'milestone_100';

              addToast({
                title: toastTitle,
                message: notifData.text || 'وصلك إشعار وتوجيه جديد من الإدارة',
                type: toastType
              });

              if ('Notification' in window && Notification.permission === 'granted') {
                try {
                  new Notification(toastTitle, {
                    body: notifData.text || 'وصلك إشعار وتوجيه جديد من الإدارة',
                    icon: '/favicon.ico'
                  });
                } catch {
                  // Ignore
                }
              }
            }
          });
        },
        (err: any) => logFirestoreErrorGracefully(err, 'admin_notifications_listener'),
        'delegate_alerts_admin_notifs'
      );
      unsubs.push(unsubNotifs);

      // 3. DAILY TASKS LISTENER (Audio Chime when admin assigns/updates tasks)
      const taskDocRef = doc(db, 'admin_daily_tasks', currentUser.name);
      const unsubTask = safeOnSnapshot(
        taskDocRef,
        (dSnap: any) => {
          if (!initialTaskLoaded.current) {
            if (dSnap.exists()) {
              lastTaskTimestamp.current = dSnap.data().timestamp || Date.now();
            }
            initialTaskLoaded.current = true;
            return;
          }

          if (dSnap.exists()) {
            const data = dSnap.data();
            const newTimestamp = data.timestamp || 0;
            if (newTimestamp > lastTaskTimestamp.current) {
              lastTaskTimestamp.current = newTimestamp;
              
              // Play audio alert chime!
              playNotificationSound();

              addToast({
                title: 'مهمة يومية جديدة 📋',
                message: data.taskText ? `تم تحديث المهام: ${data.taskText.slice(0, 50)}...` : 'قام الأدمن بتعيين مهمة يومية جديدة لك',
                type: 'milestone_100'
              });

              if ('Notification' in window && Notification.permission === 'granted') {
                try {
                  new Notification('مهمة يومية جديدة 📋', {
                    body: data.taskText || 'قام الأدمن بتعيين مهمة يومية جديدة لك',
                    icon: '/favicon.ico'
                  });
                } catch {
                  // Ignore
                }
              }
            }
          }
        },
        (err: any) => logFirestoreErrorGracefully(err, 'admin_daily_tasks_listener'),
        'delegate_alerts_daily_tasks'
      );
      unsubs.push(unsubTask);

      // 4. CUSTOMER NOTES ACTION LISTENER (Audio Chime when admin takes action on note)
      const delegateNotesQ = query(collection(db, 'delegate_notes'), where('delegateName', '==', currentUser.name));
      const unsubNotes = safeOnSnapshot(
        delegateNotesQ,
        (snap: any) => {
          if (!initialNotesLoaded.current) {
            snap.forEach((d: any) => {
              const data = d.data();
              if (data.actionTaken || data.actionTakenAt) {
                knownNoteActionIds.current.add(d.id);
              }
            });
            initialNotesLoaded.current = true;
            return;
          }

          snap.docChanges().forEach((change: any) => {
            const noteData = change.doc.data();
            const isActionNow = Boolean(noteData.actionTaken || noteData.actionTakenAt);
            if (isActionNow && !knownNoteActionIds.current.has(change.doc.id)) {
              knownNoteActionIds.current.add(change.doc.id);
              
              // Play audio alert chime!
              playNotificationSound();

              addToast({
                title: 'تم اتخاذ إجراء بشأن الزبون ✅',
                message: `قام الأدمن باتخاذ إجراء بخصوص الزبون (${noteData.customerName || 'المحدد'})`,
                type: 'milestone_100'
              });
            }
          });
        },
        (err: any) => logFirestoreErrorGracefully(err, 'delegate_notes_action_listener'),
        'delegate_alerts_notes_action'
      );
      unsubs.push(unsubNotes);

      // 4b. REJECTED NEW CUSTOMER DEFINITIONS LISTENER (2-hour correction reminder)
      const rejectedDefsQ = query(
        collection(db, 'new_customer_definitions'),
        where('status', '==', 'rejected')
      );
      const unsubRejectedDefs = safeOnSnapshot(
        rejectedDefsQ,
        (snap: any) => {
          const mine: NewCustomerDefinition[] = [];
          snap.forEach((d: any) => {
            const data = d.data() as NewCustomerDefinition;
            const rec = { ...data, id: d.id };
            if (isNewCustomerDefForDelegate(rec, currentUser)) {
              mine.push(rec);
            }
          });
          setRejectedNewDefs(mine);
        },
        (err: any) => logFirestoreErrorGracefully(err, 'rejected_new_customer_definitions_listener'),
        'delegate_alerts_rejected_new_defs'
      );
      unsubs.push(unsubRejectedDefs);
    } else {
      // 5. FOR ADMIN / DATA ENTRY: Sound alert when a delegate sends a new note
      const adminNotesQ = collection(db, 'admin_data_entry_notes');
      let initialAdminNotes = false;
      const knownAdminNoteIds = new Set<string>();

      const unsubAdminNotes = safeOnSnapshot(
        adminNotesQ,
        (snap: any) => {
          if (!initialAdminNotes) {
            snap.forEach((d: any) => knownAdminNoteIds.add(d.id));
            initialAdminNotes = true;
            return;
          }

          snap.docChanges().forEach((change: any) => {
            if (change.type === 'added' && !knownAdminNoteIds.has(change.doc.id)) {
              knownAdminNoteIds.add(change.doc.id);
              const noteData = change.doc.data();
              
              playNotificationSound();

              addToast({
                title: 'ملاحظة جديدة من مندوب 📝',
                message: `${noteData.delegateName || 'مندوب'}: ${noteData.customerName || noteData.note || 'ملاحظة جديدة'}`,
                type: 'milestone_100'
              });
            }
          });
        },
        (err: any) => logFirestoreErrorGracefully(err, 'admin_notes_sound_listener'),
        'delegate_alerts_admin_notes'
      );
      unsubs.push(unsubAdminNotes);
    }

    // 6. DEBTS DUE DATES CHECK
    const checkDebts = async () => {
      if (isGlobalQuotaExceeded()) return;
      try {
        const debtsQuery = currentUser.isAdmin
          ? collection(db, 'debts')
          : query(collection(db, 'debts'), where('delegateName', '==', currentUser.name));

        const debtsSnap = await getDocs(debtsQuery);
        const now = Date.now();
        const twoDaysInMs = 2 * 24 * 60 * 60 * 1000;
        const batch = writeBatch(db);
        let updateCount = 0;

        debtsSnap.forEach((d) => {
          const debt = { id: d.id, ...d.data() } as DebtItem;
          const dueDate = new Date(debt.paymentDueDate).getTime();
          
          if (dueDate - now <= twoDaysInMs && dueDate - now > 0 && !debt.notified) {
            playNotificationSound();
            addToast({
              type: 'reminder',
              title: 'تنبيه موعد سداد دين ⏳',
              message: `فاتورة الزبون (${debt.customerName}) تستحق السداد خلال يومين!`,
              delegateName: debt.delegateName,
            });
            batch.update(d.ref, { notified: true });
            updateCount++;
          }
        });

        if (updateCount > 0) {
          await batch.commit().catch(() => {});
        }
      } catch (err) {
        logFirestoreErrorGracefully(err, 'checkDebts');
      }
    };

    checkDebts();
    const interval = setInterval(checkDebts, 3600000); // Hourly

    return () => {
      unsubs.forEach(u => u());
      clearInterval(interval);
    };
  }, [currentUser, isAdminOrDataEntry, addToast]);

  // Periodic active scheduled alerts check (runs every 10 seconds)
  useEffect(() => {
    if (activeAlerts.length === 0) return;
    const checkAlerts = () => {
      const now = Date.now();
      activeAlerts.forEach(async (alertItem) => {
        if (now >= alertItem.targetTime) {
          // Play audio notification chime!
          playNotificationSound();

          addToast({
            title: 'تنبيه جديد 🔔',
            message: alertItem.note,
            type: 'milestone_100'
          });

          if ('Notification' in window && Notification.permission === 'granted') {
            try {
              new Notification('تنبيه كالة تكريت 📊', {
                body: alertItem.note,
                icon: '/favicon.ico'
              });
            } catch {}
          } else if ('Notification' in window && Notification.permission === 'default') {
            try {
              Notification.requestPermission();
            } catch {}
          }

          try {
            if (isAdminOrDataEntry) {
              await updateDoc(doc(db, 'admin_data_entry_alerts', alertItem.id), { notified: true });
            } else {
              await updateDoc(doc(db, 'delegate_alerts', alertItem.id), { notified: true });
            }
          } catch (e) {
            console.error('Error updating alert status:', e);
          }
        }
      });
    };
    checkAlerts();
    const interval = setInterval(checkAlerts, 10000);
    return () => clearInterval(interval);
  }, [activeAlerts, isAdminOrDataEntry, addToast]);

  // Every-2-hour reminder check for rejected new customer definitions (delegate side, zero extra reads per tick)
  useEffect(() => {
    if (isAdminOrDataEntry) {
      setDueRejectedDefs([]);
      return;
    }

    if (rejectedNewDefs.length === 0) {
      setDueRejectedDefs([]);
      return;
    }

    // Drop any requests from the currently shown modal if they were edited/approved/deleted
    setDueRejectedDefs((prev) =>
      prev.filter((item) => rejectedNewDefs.some((r) => r.id === item.id))
    );

    const getLastReminderBaseline = (def: NewCustomerDefinition): number => {
      let localLast = 0;
      try {
        const stored = localStorage.getItem(`rejected_new_cust_last_alert_${def.id}`);
        if (stored) localLast = Number(stored) || 0;
      } catch {
        // ignore storage errors
      }
      const reviewedMs = def.reviewedAt ? new Date(def.reviewedAt).getTime() : 0;
      const safeReviewedMs = Number.isFinite(reviewedMs) ? reviewedMs : 0;
      const rejectedMs = Number(def.rejectedAt || 0);
      const createdMs = Number(def.timestamp || 0);
      return Math.max(localLast, rejectedMs, safeReviewedMs, createdMs);
    };

    const checkRejectedNewDefs = () => {
      const now = Date.now();
      const newlyDue: NewCustomerDefinition[] = [];

      rejectedNewDefs.forEach((def) => {
        const baseline = getLastReminderBaseline(def);
        if (baseline > 0 && now - baseline >= REJECTED_NEW_CUST_REMINDER_INTERVAL_MS) {
          newlyDue.push(def);
          try {
            localStorage.setItem(`rejected_new_cust_last_alert_${def.id}`, String(now));
          } catch {
            // ignore storage errors
          }
        }
      });

      if (newlyDue.length > 0) {
        playNotificationSound();

        const first = newlyDue[0];
        const title = 'تذكير: طلب تعريف محل مرفوض ⚠️';
        const body =
          newlyDue.length === 1
            ? `الطلب (${first.shopSignName}) مرفوض${first.rejectionReason ? ` — السبب: ${first.rejectionReason}` : ''}. يرجى تعديل الطلب وإعادة إرساله.`
            : `لديك ${newlyDue.length} طلبات تعريف محلات مرفوضة تحتاج تعديل وإعادة إرسال.`;

        addToast({
          title,
          message: body,
          type: 'reminder',
        });

        if ('Notification' in window && Notification.permission === 'granted') {
          try {
            new Notification(title, {
              body,
              icon: '/favicon.ico',
            });
          } catch {
            // ignore
          }
        }

        setDueRejectedDefs((prev) => {
          const map = new Map<string, NewCustomerDefinition>();
          prev.forEach((p) => map.set(p.id, p));
          newlyDue.forEach((n) => map.set(n.id, n));
          return Array.from(map.values());
        });
      }
    };

    checkRejectedNewDefs();
    const interval = setInterval(checkRejectedNewDefs, 60 * 1000);
    return () => clearInterval(interval);
  }, [rejectedNewDefs, isAdminOrDataEntry, addToast]);

  const handleSnoozeRejectedReminders = () => {
    const now = Date.now();
    dueRejectedDefs.forEach((def) => {
      try {
        localStorage.setItem(`rejected_new_cust_last_alert_${def.id}`, String(now));
      } catch {
        // ignore
      }
    });
    setDueRejectedDefs([]);
  };

  const handleOpenEditRejectedDef = (def: NewCustomerDefinition) => {
    const now = Date.now();
    try {
      localStorage.setItem(`rejected_new_cust_last_alert_${def.id}`, String(now));
      sessionStorage.setItem(PENDING_EDIT_NEW_CUSTOMER_DEF_KEY, def.id);
    } catch {
      // ignore
    }
    setDueRejectedDefs((prev) => prev.filter((item) => item.id !== def.id));
    setActiveTab('routes');
    const dispatchOpen = () => {
      window.dispatchEvent(
        new CustomEvent(OPEN_EDIT_NEW_CUSTOMER_DEF_EVENT, {
          detail: { id: def.id, record: def },
        })
      );
    };
    dispatchOpen();
    window.setTimeout(dispatchOpen, 180);
  };

  if (dueRejectedDefs.length === 0) return null;

  return (
    <div
      className="fixed inset-0 z-[150] flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs animate-in fade-in duration-200"
      dir="rtl"
    >
      <div
        className={`w-full max-w-md rounded-2xl border-2 shadow-2xl p-4 space-y-3 ${
          isDarkMode
            ? 'bg-slate-900 border-rose-600/80 text-white'
            : 'bg-white border-rose-400 text-slate-900'
        }`}
      >
        <div className="flex items-start justify-between gap-2 pb-2 border-b border-rose-200/70 dark:border-rose-800/70">
          <div className="flex items-center gap-2">
            <div className="p-2 rounded-xl bg-rose-600 text-white shrink-0">
              <AlertTriangle className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm font-black text-rose-700 dark:text-rose-300">
                تذكير: طلب تعريف محل مرفوض
              </h3>
              <p className="text-[11px] font-bold text-slate-500 dark:text-slate-400 flex items-center gap-1">
                <Clock className="w-3 h-3 shrink-0" />
                <span>يتكرر التنبيه كل ساعتين حتى التعديل وإعادة الإرسال</span>
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleSnoozeRejectedReminders}
            className="p-1 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400 hover:text-slate-600 cursor-pointer"
            title="إغلاق والتذكير بعد ساعتين"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="space-y-2 max-h-[50vh] overflow-y-auto">
          {dueRejectedDefs.map((def) => (
            <div
              key={def.id}
              className={`p-3 rounded-xl border space-y-2 ${
                isDarkMode
                  ? 'bg-rose-950/40 border-rose-700/70'
                  : 'bg-rose-50 border-rose-200'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-black truncate">{def.shopSignName}</span>
                <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-rose-600/15 text-rose-700 dark:text-rose-300 shrink-0">
                  {def.customerType}
                </span>
              </div>
              <p className="text-[11px] font-bold text-rose-800 dark:text-rose-200">
                سبب الرفض: {def.rejectionReason?.trim() || 'يرجى مراجعة بيانات الطلب والصور والموقع ثم إعادة الإرسال.'}
              </p>
              <button
                type="button"
                onClick={() => handleOpenEditRejectedDef(def)}
                className="w-full py-2 px-3 rounded-xl bg-rose-600 hover:bg-rose-500 active:scale-[0.99] text-white text-xs font-black flex items-center justify-center gap-1.5 shadow-sm cursor-pointer transition-all"
              >
                <Pencil className="w-3.5 h-3.5 shrink-0" />
                <span>تعديل وتصحيح الطلب وإعادة إرساله الآن</span>
              </button>
            </div>
          ))}
        </div>

        <button
          type="button"
          onClick={handleSnoozeRejectedReminders}
          className={`w-full py-2 rounded-xl border text-xs font-bold cursor-pointer transition-colors ${
            isDarkMode
              ? 'bg-slate-800 border-slate-700 text-slate-300 hover:bg-slate-700'
              : 'bg-slate-100 border-slate-300 text-slate-700 hover:bg-slate-200'
          }`}
        >
          تأجيل والتذكير بعد ساعتين
        </button>
      </div>
    </div>
  );
};
