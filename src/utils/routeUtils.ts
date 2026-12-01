import { RouteItem } from '../types';
import { collection, doc, getDoc, getDocs, limit, query, setDoc, updateDoc, where, DocumentReference } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { cleanFirestoreData } from '../lib/firestoreUtils';

/**
 * Resolve the actual Firestore DocumentReference for a route item, handling
 * legacy Excel imports where the stored `id` field differed from the Firestore document ID.
 */
const resolveRouteDocRef = async (route: RouteItem): Promise<{ ref: DocumentReference; exists: boolean }> => {
  const directRef = doc(db, 'routes', route.id);
  const directSnap = await getDoc(directRef);
  if (directSnap.exists()) {
    return { ref: directRef, exists: true };
  }

  // Fallback 1: look up documents whose stored `id` field equals route.id
  if (route.id) {
    const byFieldIdSnap = await getDocs(query(collection(db, 'routes'), where('id', '==', route.id), limit(1)));
    if (!byFieldIdSnap.empty) {
      return { ref: byFieldIdSnap.docs[0].ref, exists: true };
    }
  }

  // Fallback 2: look up by customerCode + customerName/delegate
  if (route.customerCode) {
    const byCodeSnap = await getDocs(query(collection(db, 'routes'), where('customerCode', '==', route.customerCode)));
    if (!byCodeSnap.empty) {
      const matched =
        byCodeSnap.docs.find((d) => {
          const data = d.data();
          const sameName = String(data.customerName || '').trim() === String(route.customerName || '').trim();
          const sameDel =
            !route.delegateCode ||
            String(data.delegateCode || '').trim() === String(route.delegateCode || '').trim();
          return sameName && sameDel;
        }) || byCodeSnap.docs[0];
      return { ref: matched.ref, exists: true };
    }
  }

  return { ref: directRef, exists: false };
};

/**
 * Check if a route temporary override is currently active and not expired
 */
export const isRouteOverrideActive = (r?: Partial<RouteItem> | null): boolean => {
  if (!r) return false;
  const isOverride = Boolean(r.isTemporaryOverride ?? (r as any)?.is_temporary_override);
  const expiresAt = Number(r.overrideExpiresAt ?? (r as any)?.override_expires_at) || 0;
  if (!isOverride || !expiresAt) return false;
  return Date.now() < expiresAt;
};

/**
 * Check if a standalone admin location/distance exemption is currently active (before 9:00 PM today)
 */
export const isStandaloneLocationExemptActive = (r?: Partial<RouteItem> | null): boolean => {
  if (!r) return false;
  const isExempt = Boolean(r.isLocationExempt ?? (r as any)?.is_location_exempt);
  const expiresAt = Number(r.locationExemptExpiresAt ?? (r as any)?.location_exempt_expires_at) || 0;
  if (!isExempt || !expiresAt) return false;
  return Date.now() < expiresAt;
};

/**
 * Check if a route is currently exempt from GPS location / geofence distance restrictions.
 * True when EITHER a Temporary Route Shift is active OR an Admin standalone location exemption is active (until 9:00 PM).
 */
export const isRouteLocationExempt = (r?: Partial<RouteItem> | null): boolean => {
  return isRouteOverrideActive(r) || isStandaloneLocationExemptActive(r);
};

/**
 * Get the effective route day (returns tempAssignedDay if override is active, otherwise path)
 */
export const getEffectiveRouteDay = (r?: Partial<RouteItem> | null): string => {
  if (!r) return '';
  if (isRouteOverrideActive(r)) {
    const tempDay = r.tempAssignedDay || (r as any)?.assigned_day;
    if (tempDay) return tempDay;
  }
  return r.path || '';
};

/**
 * Get timestamp for Today at 21:00:00 (9:00 PM local time)
 */
export const getToday9PMTimestamp = (): number => {
  const now = new Date();
  const today9PM = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 21, 0, 0, 0);
  return today9PM.getTime();
};

/**
 * Temporarily shift a customer's route day until 21:00 today
 * (Also automatically exempts the representative from shop location/distance check for this shifted customer until 21:00)
 */
export const shiftCustomerRouteTemporarily = async (
  route: RouteItem,
  targetDay: string,
  adminName?: string
): Promise<{ success: boolean; message: string }> => {
  try {
    const expiresAt = getToday9PMTimestamp();
    const originalPath = route.originalPath || route.path;

    const payload = {
      isTemporaryOverride: true,
      tempAssignedDay: targetDay,
      overrideExpiresAt: expiresAt,
      originalPath: originalPath,
      // Snake_case aliases for compatibility with Supabase
      is_temporary_override: true,
      assigned_day: targetDay,
      override_expires_at: expiresAt,
      updatedAt: Date.now(),
      updatedBy: adminName || 'الأدمن',
    };

    const { ref, exists } = await resolveRouteDocRef(route);
    if (exists) {
      await updateDoc(ref, { ...payload, id: ref.id });
    } else {
      await setDoc(ref, cleanFirestoreData({ ...route, ...payload, id: ref.id }), { merge: true });
    }

    return {
      success: true,
      message: `تم تحويل مسار المحل (${route.customerName}) مؤقتاً إلى يوم (${targetDay}) واستثناؤه من شرط الموقع حتى الساعة 9:00 مساءً 🗓️⚡`,
    };
  } catch (err: any) {
    console.error('Error shifting route temporarily:', err);
    return {
      success: false,
      message: err.message || 'حدث خطأ أثناء تحويل المسار',
    };
  }
};

/**
 * Toggle Admin-only location & geofence distance exemption for a customer in its current route until 21:00 today
 */
export const toggleCustomerLocationExemption = async (
  route: RouteItem,
  exempt: boolean,
  adminName?: string
): Promise<{ success: boolean; expiresAt: number; updatedAt: number; message: string }> => {
  const nowMs = Date.now();
  const expiresAt = exempt ? getToday9PMTimestamp() : 0;
  try {
    const payload = {
      isLocationExempt: exempt,
      locationExemptExpiresAt: expiresAt,
      locationExemptAt: exempt ? nowMs : 0,
      locationExemptBy: exempt ? (adminName || 'الأدمن') : '',
      is_location_exempt: exempt,
      location_exempt_expires_at: expiresAt,
      updatedAt: nowMs,
      updatedBy: adminName || 'الأدمن',
    };

    const { ref, exists } = await resolveRouteDocRef(route);
    if (exists) {
      await updateDoc(ref, { ...payload, id: ref.id });
    } else {
      await setDoc(ref, cleanFirestoreData({ ...route, ...payload, id: ref.id }), { merge: true });
    }

    return {
      success: true,
      expiresAt,
      updatedAt: nowMs,
      message: exempt
        ? `تم استثناء محل (${route.customerName}) من شرط الموقع والمسافة وإتاحة إنشاء الفاتورة للمندوب (${route.delegateName}) حتى الساعة 9:00 مساءً 🔓`
        : `تم إلغاء استثناء الموقع والمسافة لمحل (${route.customerName}) وإعادة شرط الموقع التلقائي 🔒`,
    };
  } catch (err: any) {
    console.error('Error toggling customer location exemption:', err);
    return {
      success: false,
      expiresAt: 0,
      updatedAt: nowMs,
      message: err.message || 'حدث خطأ أثناء تحديث حالة استثناء الموقع',
    };
  }
};

/**
 * Revert a customer's temporary route override back to default path
 */
export const revertCustomerRouteOverride = async (
  route: RouteItem,
  adminName?: string
): Promise<{ success: boolean; message: string }> => {
  try {
    const payload = {
      isTemporaryOverride: false,
      tempAssignedDay: '',
      overrideExpiresAt: 0,
      // Snake_case aliases
      is_temporary_override: false,
      assigned_day: '',
      override_expires_at: 0,
      updatedAt: Date.now(),
      updatedBy: adminName || 'الأدمن',
    };

    const { ref, exists } = await resolveRouteDocRef(route);
    if (exists) {
      await updateDoc(ref, { ...payload, id: ref.id });
    } else {
      await setDoc(ref, cleanFirestoreData({ ...route, ...payload, id: ref.id }), { merge: true });
    }

    return {
      success: true,
      message: `تم إلغاء التحويل المؤقت وإعادة المحل (${route.customerName}) لمساره الأصلي (${route.originalPath || route.path}) 🔄`,
    };
  } catch (err: any) {
    console.error('Error reverting route override:', err);
    return {
      success: false,
      message: err.message || 'حدث خطأ أثناء إرجاع المسار',
    };
  }
};
