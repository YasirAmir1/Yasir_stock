export interface DelegateNotificationIdentity {
  name?: string;
  delegateName?: string;
  delegateCode?: string;
  username?: string;
}

export const normalizeNotifyIdentity = (val?: string | null): string =>
  String(val || '')
    .trim()
    .toLowerCase()
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/[يى]/g, 'ي')
    .replace(/\s+/g, ' ');

/**
 * Checks whether an admin_notifications document belongs to the current representative.
 * Global notifications (no targetDelegateName / targetDelegateCode / targetUsername) match all delegates.
 * Targeted notifications match only the specific representative.
 */
export const isNotificationForDelegate = (
  notif: any,
  user?: DelegateNotificationIdentity | null
): boolean => {
  if (!notif) return false;

  const targetName = normalizeNotifyIdentity(notif.targetDelegateName);
  const targetCode = normalizeNotifyIdentity(notif.targetDelegateCode);
  const targetUser = normalizeNotifyIdentity(notif.targetUsername);

  // Global broadcast notification (no targeting fields set)
  if (!targetName && !targetCode && !targetUser) {
    return true;
  }

  if (!user) return false;

  const myName = normalizeNotifyIdentity(user.name);
  const myDelName = normalizeNotifyIdentity(user.delegateName);
  const myCode = normalizeNotifyIdentity(user.delegateCode);
  const myUser = normalizeNotifyIdentity(user.username);

  if (targetUser && myUser && targetUser === myUser) return true;
  if (targetCode && myCode && targetCode === myCode) return true;
  if (targetName && ((myName && targetName === myName) || (myDelName && targetName === myDelName))) {
    return true;
  }

  return false;
};

/** Duration after a delegate views/reads a notification before it auto-hides (12 hours). */
export const NOTIFICATION_HIDE_AFTER_READ_MS = 12 * 60 * 60 * 1000;

/** Returns true when a notification was seen/read and 12+ hours have elapsed since readAt. */
export const isNotificationExpiredAfterRead = (
  readAt?: number | null,
  now: number = Date.now()
): boolean => {
  if (!readAt || typeof readAt !== 'number') return false;
  return now - readAt >= NOTIFICATION_HIDE_AFTER_READ_MS;
};

/** Interval between reminders for a rejected new-customer definition (2 hours). */
export const REJECTED_NEW_CUST_REMINDER_INTERVAL_MS = 2 * 60 * 60 * 1000;

/** Event & storage key for jumping straight into editing a rejected new-customer definition. */
export const OPEN_EDIT_NEW_CUSTOMER_DEF_EVENT = 'open-edit-new-customer-def';
export const PENDING_EDIT_NEW_CUSTOMER_DEF_KEY = 'pending_edit_new_customer_def_id';

/** Checks whether a new_customer_definitions record belongs to the given delegate user. */
export const isNewCustomerDefForDelegate = (
  def: {
    delegateName?: string;
    delegateCode?: string;
    submittedByUsername?: string;
  } | null | undefined,
  user?: DelegateNotificationIdentity | null
): boolean => {
  if (!def || !user) return false;
  const itemDel = normalizeNotifyIdentity(def.delegateName);
  const itemUser = normalizeNotifyIdentity(def.submittedByUsername);
  const itemCode = normalizeNotifyIdentity(def.delegateCode);

  const myName = normalizeNotifyIdentity(user.name);
  const myDelName = normalizeNotifyIdentity(user.delegateName);
  const myUser = normalizeNotifyIdentity(user.username);
  const myCode = normalizeNotifyIdentity(user.delegateCode);

  if (myUser && itemUser && (myUser === itemUser || itemUser.includes(myUser) || myUser.includes(itemUser))) {
    return true;
  }
  if (myCode && itemCode && (myCode === itemCode || itemCode.includes(myCode) || myCode.includes(itemCode))) {
    return true;
  }
  if (itemDel) {
    if (myName && (itemDel === myName || itemDel.includes(myName) || myName.includes(itemDel))) return true;
    if (myDelName && (itemDel === myDelName || itemDel.includes(myDelName) || myDelName.includes(itemDel))) return true;
  }
  return false;
};
