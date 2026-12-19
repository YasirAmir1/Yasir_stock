/**
 * Centralized Firestore Error and Quota Exceeded Handler.
 * Prevents unhandled exceptions, suppresses backoff spam when quota is reached,
 * and ensures the application falls back gracefully to local IndexedDB and localStorage caches.
 */

import { onSnapshot } from 'firebase/firestore';

export const setGlobalQuotaExceeded = () => {
  try {
    sessionStorage.setItem('fs_quota_exceeded', 'true');
    sessionStorage.setItem('fs_quota_exceeded_time', String(Date.now()));
    localStorage.setItem('fs_quota_exceeded_time', String(Date.now()));
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('firestore-quota-exceeded'));
    }
  } catch {}
};

export const clearGlobalQuotaExceeded = () => {
  try {
    sessionStorage.removeItem('fs_quota_exceeded');
    sessionStorage.removeItem('fs_quota_exceeded_time');
    localStorage.removeItem('fs_quota_exceeded_time');
  } catch {}
};

export const isGlobalQuotaExceeded = (): boolean => {
  try {
    const val = sessionStorage.getItem('fs_quota_exceeded');
    const time = Number(sessionStorage.getItem('fs_quota_exceeded_time') || localStorage.getItem('fs_quota_exceeded_time') || '0');
    if (val === 'true' || time > 0) {
      if (Date.now() - time < 12 * 60 * 60 * 1000) {
        return true;
      }
    }
  } catch {}
  return false;
};

export const isQuotaExceededError = (err: any): boolean => {
  if (!err) return false;
  const code = String(err?.code || '');
  const message = String(err?.message || err || '');
  return (
    code === 'resource-exhausted' ||
    message.includes('resource-exhausted') ||
    message.includes('Quota exceeded') ||
    message.includes('overloading the backend')
  );
};

export const isOfflineOrNetworkError = (err: any): boolean => {
  if (!err) return false;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
  const code = String(err?.code || '').toLowerCase();
  const message = String(err?.message || err || '').toLowerCase();
  return (
    code === 'unavailable' ||
    code === 'aborted' ||
    message.includes('the client is offline') ||
    message.includes('client is offline') ||
    message.includes('failed to get document because the client is offline') ||
    message.includes('network-request-failed') ||
    message.includes('failed to fetch')
  );
};

export const logFirestoreErrorGracefully = (err: any, context = 'Firestore') => {
  if (!err) return;
  if (isQuotaExceededError(err)) {
    setGlobalQuotaExceeded();
    const now = Date.now();
    const lastWarn = Number(sessionStorage.getItem('fs_quota_warn_time') || '0');
    if (now - lastWarn > 300000) {
      sessionStorage.setItem('fs_quota_warn_time', String(now));
      console.warn(`[Firestore Quota] Limit reached in ${context}. Operating smoothly on local cache.`);
    }
  } else if (isOfflineOrNetworkError(err)) {
    const now = Date.now();
    const lastOfflineWarn = Number(sessionStorage.getItem('fs_offline_warn_time') || '0');
    if (now - lastOfflineWarn > 300000) {
      sessionStorage.setItem('fs_offline_warn_time', String(now));
      console.warn(`[Firestore Offline] Client is offline in ${context}. Operating smoothly on local cache.`);
    }
  } else {
    console.error(`[Firestore Error] in ${context}:`, err);
  }
};

/**
 * Safe wrapper around Firestore onSnapshot.
 * Suppresses subscriptions when quota is exceeded, handles quota errors gracefully,
 * and immediately unsubscribes to prevent exponential backoff loops.
 */
export const safeOnSnapshot = (
  refOrQuery: any,
  onNext: (snapshot: any) => void,
  onError?: (err: any) => void,
  contextName = 'Firestore'
): (() => void) => {
  if (isGlobalQuotaExceeded()) {
    return () => {};
  }

  let unsubInternal: (() => void) | null = null;
  try {
    unsubInternal = onSnapshot(
      refOrQuery,
      onNext,
      (err) => {
        logFirestoreErrorGracefully(err, contextName);
        if (isQuotaExceededError(err)) {
          if (unsubInternal) {
            try {
              unsubInternal();
            } catch {}
            unsubInternal = null;
          }
        }
        if (onError) onError(err);
      }
    );
  } catch (err) {
    logFirestoreErrorGracefully(err, contextName);
    if (onError) onError(err);
    return () => {};
  }

  return () => {
    if (unsubInternal) {
      try {
        unsubInternal();
      } catch {}
      unsubInternal = null;
    }
  };
};

/**
 * Wraps any Promise with a timeout guard so slow connections do not hang the UI.
 */
export const withTimeout = <T>(
  promise: Promise<T>,
  timeoutMs = 12000,
  label = 'Network request'
): Promise<T> => {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      const err: any = new Error(`${label} timed out after ${timeoutMs}ms`);
      err.code = 'deadline-exceeded';
      reject(err);
    }, timeoutMs);

    promise
      .then((value) => {
        clearTimeout(timer);
        resolve(value);
      })
      .catch((err) => {
        clearTimeout(timer);
        reject(err);
      });
  });
};

/**
 * Deduplicates identical concurrent async/Firestore fetches by key.
 * Once the in-flight promise settles, it is removed from the map.
 */
const inFlightRequests = new Map<string, Promise<any>>();

export const dedupeInFlight = <T>(key: string, fetcher: () => Promise<T>): Promise<T> => {
  const existing = inFlightRequests.get(key);
  if (existing) return existing as Promise<T>;

  const promise = Promise.resolve()
    .then(() => fetcher())
    .finally(() => {
      inFlightRequests.delete(key);
    });

  inFlightRequests.set(key, promise);
  return promise;
};

interface SharedListenerEntry {
  unsub: () => void;
  subscribers: Map<number, { onNext: (snapshot: any) => void; onError?: (err: any) => void }>;
  hasSnapshot: boolean;
  lastSnapshot: any;
  nextId: number;
}

const sharedListeners = new Map<string, SharedListenerEntry>();

/**
 * Multiplexes identical Firestore real-time listeners across mounted components under one shared key.
 * Replays the last received snapshot immediately to late subscribers and automatically unsubscribes
 * from Firestore when the last subscriber detaches.
 */
export const sharedOnSnapshot = (
  key: string,
  refOrQuery: any,
  onNext: (snapshot: any) => void,
  onError?: (err: any) => void,
  contextName = 'Firestore'
): (() => void) => {
  if (isGlobalQuotaExceeded()) {
    return () => {};
  }

  let entry = sharedListeners.get(key);
  if (!entry) {
    const created: SharedListenerEntry = {
      unsub: () => {},
      subscribers: new Map(),
      hasSnapshot: false,
      lastSnapshot: null,
      nextId: 1,
    };
    sharedListeners.set(key, created);
    entry = created;

    created.unsub = safeOnSnapshot(
      refOrQuery,
      (snap: any) => {
        created.hasSnapshot = true;
        created.lastSnapshot = snap;
        created.subscribers.forEach((sub) => {
          try {
            sub.onNext(snap);
          } catch (e) {
            console.error(`[sharedOnSnapshot] subscriber error in ${contextName}:`, e);
          }
        });
      },
      (err: any) => {
        created.subscribers.forEach((sub) => {
          try {
            sub.onError?.(err);
          } catch {}
        });
        if (isQuotaExceededError(err)) {
          sharedListeners.delete(key);
        }
      },
      contextName
    );
  }

  const subId = entry.nextId++;
  entry.subscribers.set(subId, { onNext, onError });

  // Immediately replay latest snapshot for late subscribers
  if (entry.hasSnapshot) {
    try {
      onNext(entry.lastSnapshot);
    } catch (e) {
      console.error(`[sharedOnSnapshot] replay error in ${contextName}:`, e);
    }
  }

  let detached = false;
  return () => {
    if (detached) return;
    detached = true;
    const current = sharedListeners.get(key);
    if (!current) return;
    current.subscribers.delete(subId);
    if (current.subscribers.size === 0) {
      sharedListeners.delete(key);
      try {
        current.unsub();
      } catch {}
    }
  };
};

/**
 * Recursively strips `undefined` fields from an object or array to ensure it is valid for Firestore setDoc / updateDoc.
 * Firestore throws a fatal error if any field is `undefined`.
 */
export const cleanFirestoreData = <T = any>(obj: T): T => {
  if (!obj || typeof obj !== 'object') return obj;
  if (Array.isArray(obj)) {
    return obj
      .filter((item) => item !== undefined)
      .map((item) => (typeof item === 'object' && item !== null && !(item instanceof Date) ? cleanFirestoreData(item) : item)) as any;
  }
  const result: any = {};
  for (const [key, value] of Object.entries(obj as Record<string, any>)) {
    if (value !== undefined) {
      if (value !== null && typeof value === 'object' && !(value instanceof Date)) {
        result[key] = cleanFirestoreData(value);
      } else {
        result[key] = value;
      }
    }
  }
  return result as T;
};

