import crypto from "crypto";
import {
  collection as fsCollection,
  doc as fsDoc,
  getDoc as fsGetDoc,
  getDocs as fsGetDocs,
  limit as fsLimit,
  query as fsQuery,
  setDoc as fsSetDoc,
  updateDoc as fsUpdateDoc,
  where as fsWhere,
  Firestore as ServerFirestore,
} from "firebase/firestore";
import {
  cleanNormalizedShopCode,
  evaluateShopLocationCheckInDecision,
  getCanonicalShopLocationDocId,
  isFieldRepAccount,
  isRepExcludedFromAutoLocation,
  isValidCoordinatePair,
} from "../lib/invoiceLocationCheckin";
import type {
  InvoiceLocationExclusionEntry,
  InvoiceLocationHistoryRecord,
} from "../types";

export interface SessionActor {
  username: string;
  name: string;
  role: string;
  isAdmin: boolean;
  delegateCode?: string;
}

export interface ExistingShopLookupResult {
  found: boolean;
  latitude: number | null;
  longitude: number | null;
  shopLocationDocId: string;
  routeId?: string;
  matchedShopDocIds: string[];
  matchedRouteDocIds: string[];
  existingShopData?: Record<string, unknown>;
}

export interface InvoiceLocationStore {
  getExclusions(): Promise<{
    excludedReps: InvoiceLocationExclusionEntry[];
    updatedAt?: string;
    updatedBy?: string;
  }>;
  saveExclusions(
    excludedReps: InvoiceLocationExclusionEntry[],
    updatedBy: string
  ): Promise<{
    excludedReps: InvoiceLocationExclusionEntry[];
    updatedAt: string;
    updatedBy: string;
  }>;
  findExistingShopLocation(params: {
    customerCode: string;
    customerName: string;
  }): Promise<ExistingShopLookupResult>;
  upsertShopLocationCoordinates(params: {
    lookup: ExistingShopLookupResult;
    customerCode: string;
    customerName: string;
    customerAddress: string;
    customerType: string;
    latitude: number;
    longitude: number;
    accuracyMeters: number | null;
    repName: string;
    repCode: string;
    timestamp: number;
    isoTime: string;
    updatedByOverride?: string;
  }): Promise<void>;
  appendHistoryRecord(record: InvoiceLocationHistoryRecord): Promise<void>;
  listHistoryRecords(limitCount: number): Promise<InvoiceLocationHistoryRecord[]>;
  getHistoryRecordById(recordId: string): Promise<InvoiceLocationHistoryRecord | null>;
  reviewHistoryRecord(params: {
    recordId: string;
    status: "approved" | "rejected";
    reviewedAt: string;
    reviewedBy: string;
    supersedeMatchingPending?: boolean;
  }): Promise<InvoiceLocationHistoryRecord | null>;
}

const deriveHmacDocId = (sessionSecret: string, scopeKey: string): string => {
  if (!sessionSecret || sessionSecret.length < 16) {
    throw new Error("SESSION_SECRET is required to derive admin document keys");
  }
  return crypto
    .createHmac("sha256", sessionSecret)
    .update(`tikrit:${scopeKey}`)
    .digest("hex");
};

const stripUndefinedShallow = <T extends Record<string, unknown>>(obj: T): T => {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) {
      out[k] = v;
    }
  }
  return out as T;
};

const sanitizeExclusionEntries = (raw: unknown): InvoiceLocationExclusionEntry[] => {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: InvoiceLocationExclusionEntry[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const obj = item as Record<string, unknown>;
    const delegateName =
      typeof obj.delegateName === "string" ? obj.delegateName.trim().slice(0, 160) : "";
    const username =
      typeof obj.username === "string" ? obj.username.trim().slice(0, 120) : "";
    const delegateCode =
      typeof obj.delegateCode === "string" ? obj.delegateCode.trim().slice(0, 64) : "";
    if (!delegateName && !username) continue;
    const dedupeKey = `${username.toLowerCase()}::${delegateName.toLowerCase()}::${delegateCode.toLowerCase()}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    out.push(
      stripUndefinedShallow({
        delegateName: delegateName || username,
        username: username || undefined,
        delegateCode: delegateCode || undefined,
        excludedAt:
          typeof obj.excludedAt === "string" && obj.excludedAt.trim()
            ? obj.excludedAt.trim().slice(0, 64)
            : new Date().toISOString(),
        excludedBy:
          typeof obj.excludedBy === "string" && obj.excludedBy.trim()
            ? obj.excludedBy.trim().slice(0, 160)
            : undefined,
      })
    );
    if (out.length >= 500) break;
  }
  return out;
};

export const createFirestoreInvoiceLocationStore = (
  db: ServerFirestore,
  sessionSecret: string
): InvoiceLocationStore => {
  const exclusionsDocId = deriveHmacDocId(sessionSecret, "admin_exclusions_v1");
  const historyManifestDocId = deriveHmacDocId(sessionSecret, "admin_history_manifest_v1");

  return {
    async getExclusions() {
      const ref = fsDoc(db, "admin_location_exclusions", exclusionsDocId);
      const snap = await fsGetDoc(ref);
      if (!snap.exists()) {
        return { excludedReps: [] };
      }
      const data = snap.data() || {};
      return {
        excludedReps: sanitizeExclusionEntries(data.excludedReps),
        updatedAt: typeof data.updatedAt === "string" ? data.updatedAt : undefined,
        updatedBy: typeof data.updatedBy === "string" ? data.updatedBy : undefined,
      };
    },

    async saveExclusions(excludedReps, updatedBy) {
      const sanitized = sanitizeExclusionEntries(excludedReps).map((entry) => ({
        ...entry,
        excludedBy: entry.excludedBy || updatedBy,
      }));
      const nowIso = new Date().toISOString();
      const ref = fsDoc(db, "admin_location_exclusions", exclusionsDocId);
      const payload = {
        id: "exclusions_v1",
        excludedReps: sanitized,
        updatedAt: nowIso,
        updatedBy: updatedBy.slice(0, 160),
      };
      await fsSetDoc(ref, payload);
      return {
        excludedReps: sanitized,
        updatedAt: nowIso,
        updatedBy: payload.updatedBy,
      };
    },

    async findExistingShopLocation({ customerCode, customerName }) {
      const cleanCode = cleanNormalizedShopCode(customerCode);
      const trimmedName = String(customerName || "").trim();
      const canonicalDocId = getCanonicalShopLocationDocId(cleanCode, null, trimmedName);

      const matchedShopDocIds = new Set<string>();
      const matchedRouteDocIds = new Set<string>();
      let existingLat: number | null = null;
      let existingLng: number | null = null;
      let routeId: string | undefined;
      let existingShopData: Record<string, unknown> | undefined;

      const considerCoordSource = (data: Record<string, unknown> | undefined) => {
        if (!data) return;
        const lat = Number(data.latitude);
        const lng = Number(data.longitude);
        if (existingLat === null && existingLng === null && isValidCoordinatePair(lat, lng)) {
          existingLat = Number(lat.toFixed(6));
          existingLng = Number(lng.toFixed(6));
        }
      };

      try {
        const directSnap = await fsGetDoc(fsDoc(db, "rep_shop_locations", canonicalDocId));
        if (directSnap.exists()) {
          const data = directSnap.data() as Record<string, unknown>;
          const dCode = cleanNormalizedShopCode(String(data?.customerCode || ""));
          if (!cleanCode || !dCode || dCode.toLowerCase() === cleanCode.toLowerCase()) {
            matchedShopDocIds.add(directSnap.id);
            existingShopData = data;
            if (typeof data.routeId === "string" && data.routeId) routeId = data.routeId;
            considerCoordSource(data);
          }
        }
      } catch {
        // continue to secondary lookup
      }

      if (cleanCode) {
        try {
          const byCodeShopSnap = await fsGetDocs(
            fsQuery(
              fsCollection(db, "rep_shop_locations"),
              fsWhere("customerCode", "==", cleanCode),
              fsLimit(10)
            )
          );
          for (const d of byCodeShopSnap.docs) {
            matchedShopDocIds.add(d.id);
            const data = d.data() as Record<string, unknown>;
            if (!existingShopData) existingShopData = data;
            if (!routeId && typeof data.routeId === "string" && data.routeId) {
              routeId = data.routeId;
            }
            considerCoordSource(data);
          }
        } catch {
          // ignore
        }

        try {
          const byCodeRouteSnap = await fsGetDocs(
            fsQuery(
              fsCollection(db, "routes"),
              fsWhere("customerCode", "==", cleanCode),
              fsLimit(10)
            )
          );
          for (const d of byCodeRouteSnap.docs) {
            matchedRouteDocIds.add(d.id);
            const data = d.data() as Record<string, unknown>;
            if (!routeId) routeId = d.id;
            considerCoordSource(data);
          }
        } catch {
          // ignore
        }
      } else if (trimmedName) {
        try {
          const byNameShopSnap = await fsGetDocs(
            fsQuery(
              fsCollection(db, "rep_shop_locations"),
              fsWhere("customerName", "==", trimmedName),
              fsLimit(5)
            )
          );
          for (const d of byNameShopSnap.docs) {
            matchedShopDocIds.add(d.id);
            const data = d.data() as Record<string, unknown>;
            if (!existingShopData) existingShopData = data;
            if (!routeId && typeof data.routeId === "string" && data.routeId) {
              routeId = data.routeId;
            }
            considerCoordSource(data);
          }
        } catch {
          // ignore
        }

        try {
          const byNameRouteSnap = await fsGetDocs(
            fsQuery(
              fsCollection(db, "routes"),
              fsWhere("customerName", "==", trimmedName),
              fsLimit(5)
            )
          );
          for (const d of byNameRouteSnap.docs) {
            matchedRouteDocIds.add(d.id);
            const data = d.data() as Record<string, unknown>;
            if (!routeId) routeId = d.id;
            considerCoordSource(data);
          }
        } catch {
          // ignore
        }
      }

      const chosenDocId =
        matchedShopDocIds.values().next().value || canonicalDocId;

      return {
        found: existingLat !== null && existingLng !== null,
        latitude: existingLat,
        longitude: existingLng,
        shopLocationDocId: chosenDocId,
        routeId,
        matchedShopDocIds: Array.from(matchedShopDocIds),
        matchedRouteDocIds: Array.from(matchedRouteDocIds),
        existingShopData,
      };
    },

    async upsertShopLocationCoordinates(params) {
      const {
        lookup,
        customerCode,
        customerName,
        customerAddress,
        customerType,
        latitude,
        longitude,
        accuracyMeters,
        repName,
        repCode,
        timestamp,
        isoTime,
        updatedByOverride,
      } = params;

      const lat = Number(latitude.toFixed(6));
      const lng = Number(longitude.toFixed(6));
      const shopLocation = `${lat.toFixed(6)}, ${lng.toFixed(6)}`;
      const cleanCode = cleanNormalizedShopCode(customerCode);
      const todayStr = isoTime.slice(0, 10);
      const actorUpdatedBy = updatedByOverride || repName;

      // Update standard fields ONLY on rep_shop_locations & routes (never leak history/invoiceId to reps)
      const updatePayload = stripUndefinedShallow({
        latitude: lat,
        longitude: lng,
        shopLocation,
        accuracyMeters: accuracyMeters !== null ? accuracyMeters : undefined,
        updatedAt: isoTime,
        updatedBy: actorUpdatedBy,
      });

      const writeTasks: Promise<unknown>[] = [];

      if (lookup.matchedShopDocIds.length > 0) {
        for (const docId of lookup.matchedShopDocIds) {
          writeTasks.push(
            fsUpdateDoc(fsDoc(db, "rep_shop_locations", docId), updatePayload).catch(() =>
              fsSetDoc(fsDoc(db, "rep_shop_locations", docId), updatePayload, { merge: true })
            )
          );
        }
      } else {
        const existing = lookup.existingShopData || {};
        const createPayload = stripUndefinedShallow({
          id: lookup.shopLocationDocId,
          routeId: lookup.routeId || lookup.shopLocationDocId,
          customerCode: cleanCode,
          customerName,
          customerAddress,
          customerType: customerType === "جملة" ? "جملة" : "مفرد",
          path: typeof existing.path === "string" ? existing.path : "",
          delegateName:
            typeof existing.delegateName === "string" && existing.delegateName
              ? existing.delegateName
              : repName,
          delegateCode:
            typeof existing.delegateCode === "string" && existing.delegateCode
              ? existing.delegateCode
              : repCode,
          latitude: lat,
          longitude: lng,
          shopLocation,
          accuracyMeters: accuracyMeters !== null ? accuracyMeters : undefined,
          savedBy:
            typeof existing.savedBy === "string" && existing.savedBy
              ? existing.savedBy
              : repName,
          savedByCode:
            typeof existing.savedByCode === "string" && existing.savedByCode
              ? existing.savedByCode
              : repCode,
          savedAt:
            typeof existing.savedAt === "string" && existing.savedAt
              ? existing.savedAt
              : isoTime,
          timestamp:
            typeof existing.timestamp === "number" && existing.timestamp > 0
              ? existing.timestamp
              : timestamp,
          dateString:
            typeof existing.dateString === "string" && existing.dateString
              ? existing.dateString
              : todayStr,
          updatedAt: isoTime,
          updatedBy: actorUpdatedBy,
        });
        writeTasks.push(
          fsSetDoc(fsDoc(db, "rep_shop_locations", lookup.shopLocationDocId), createPayload, {
            merge: true,
          })
        );
      }

      const routeCoordPayload = {
        latitude: lat,
        longitude: lng,
        shopLocation,
        locationClearedAt: 0,
        repLocationSaved: true,
        updatedAt: timestamp,
        updatedBy: actorUpdatedBy,
      };
      for (const routeDocId of lookup.matchedRouteDocIds) {
        writeTasks.push(fsUpdateDoc(fsDoc(db, "routes", routeDocId), routeCoordPayload));
      }

      await Promise.all(writeTasks);
    },

    async appendHistoryRecord(record) {
      const monthKey = record.isoTime.slice(0, 7); // YYYY-MM
      const bucketId = `bucket_${monthKey}`;
      const bucketDocId = deriveHmacDocId(sessionSecret, `admin_history_${bucketId}`);
      const bucketRef = fsDoc(db, "admin_shop_location_history", bucketDocId);

      let existingRecords: InvoiceLocationHistoryRecord[] = [];
      try {
        const snap = await fsGetDoc(bucketRef);
        if (snap.exists() && Array.isArray(snap.data()?.records)) {
          existingRecords = snap.data().records as InvoiceLocationHistoryRecord[];
        }
      } catch {
        // start fresh if bucket doesn't exist yet
      }

      const cleanedRecord = stripUndefinedShallow(
        record as unknown as Record<string, unknown>
      ) as unknown as InvoiceLocationHistoryRecord;

      const nextRecords = [
        cleanedRecord,
        ...existingRecords.filter((r) => r && r.id !== cleanedRecord.id),
      ].slice(0, 3000);

      const nowIso = new Date().toISOString();
      await fsSetDoc(bucketRef, {
        id: bucketId,
        bucketId,
        monthKey,
        records: nextRecords,
        updatedAt: nowIso,
      });

      // Keep manifest compact & updated only when a new month bucket is added
      const manifestRef = fsDoc(db, "admin_shop_location_history", historyManifestDocId);
      const manifestSnap = await fsGetDoc(manifestRef);
      const currentBuckets: string[] =
        manifestSnap.exists() && Array.isArray(manifestSnap.data()?.buckets)
          ? manifestSnap.data().buckets.filter((b: unknown): b is string => typeof b === "string")
          : [];
      if (!currentBuckets.includes(monthKey)) {
        const nextBuckets = [monthKey, ...currentBuckets]
          .sort((a, b) => b.localeCompare(a))
          .slice(0, 60);
        await fsSetDoc(manifestRef, {
          id: "manifest_v1",
          bucketId: "manifest",
          buckets: nextBuckets,
          updatedAt: nowIso,
        });
      }
    },

    async listHistoryRecords(limitCount) {
      const clampedLimit = Math.max(1, Math.min(500, limitCount || 200));
      const manifestRef = fsDoc(db, "admin_shop_location_history", historyManifestDocId);
      const manifestSnap = await fsGetDoc(manifestRef);
      const currentMonthKey = new Date().toISOString().slice(0, 7);
      const buckets: string[] =
        manifestSnap.exists() && Array.isArray(manifestSnap.data()?.buckets)
          ? manifestSnap.data().buckets.filter((b: unknown): b is string => typeof b === "string")
          : [currentMonthKey];

      const sortedBuckets = Array.from(new Set(buckets)).sort((a, b) => b.localeCompare(a));
      const collected: InvoiceLocationHistoryRecord[] = [];

      for (const monthKey of sortedBuckets) {
        if (collected.length >= clampedLimit) break;
        const bucketDocId = deriveHmacDocId(sessionSecret, `admin_history_bucket_${monthKey}`);
        const snap = await fsGetDoc(fsDoc(db, "admin_shop_location_history", bucketDocId));
        if (snap.exists() && Array.isArray(snap.data()?.records)) {
          for (const rec of snap.data().records as InvoiceLocationHistoryRecord[]) {
            if (rec && rec.id) {
              collected.push(rec);
              if (collected.length >= clampedLimit) break;
            }
          }
        }
      }

      return collected.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
    },

    async getHistoryRecordById(recordId) {
      if (!recordId) return null;
      const manifestRef = fsDoc(db, "admin_shop_location_history", historyManifestDocId);
      const manifestSnap = await fsGetDoc(manifestRef);
      const currentMonthKey = new Date().toISOString().slice(0, 7);
      const buckets: string[] =
        manifestSnap.exists() && Array.isArray(manifestSnap.data()?.buckets)
          ? manifestSnap.data().buckets.filter((b: unknown): b is string => typeof b === "string")
          : [currentMonthKey];
      const sortedBuckets = Array.from(new Set(buckets)).sort((a, b) => b.localeCompare(a));

      for (const monthKey of sortedBuckets) {
        const bucketDocId = deriveHmacDocId(sessionSecret, `admin_history_bucket_${monthKey}`);
        const snap = await fsGetDoc(fsDoc(db, "admin_shop_location_history", bucketDocId));
        if (snap.exists() && Array.isArray(snap.data()?.records)) {
          const found = (snap.data().records as InvoiceLocationHistoryRecord[]).find(
            (r) => r && r.id === recordId
          );
          if (found) return found;
        }
      }
      return null;
    },

    async reviewHistoryRecord(params) {
      const { recordId, status, reviewedAt, reviewedBy, supersedeMatchingPending } = params;
      if (!recordId) return null;

      const manifestRef = fsDoc(db, "admin_shop_location_history", historyManifestDocId);
      const manifestSnap = await fsGetDoc(manifestRef);
      const currentMonthKey = new Date().toISOString().slice(0, 7);
      const buckets: string[] =
        manifestSnap.exists() && Array.isArray(manifestSnap.data()?.buckets)
          ? manifestSnap.data().buckets.filter((b: unknown): b is string => typeof b === "string")
          : [currentMonthKey];
      const sortedBuckets = Array.from(new Set(buckets)).sort((a, b) => b.localeCompare(a));

      const loadedBuckets: Array<{
        monthKey: string;
        bucketDocId: string;
        records: InvoiceLocationHistoryRecord[];
      }> = [];
      let targetRecord: InvoiceLocationHistoryRecord | null = null;

      for (const monthKey of sortedBuckets) {
        const bucketDocId = deriveHmacDocId(sessionSecret, `admin_history_bucket_${monthKey}`);
        const snap = await fsGetDoc(fsDoc(db, "admin_shop_location_history", bucketDocId));
        if (!snap.exists() || !Array.isArray(snap.data()?.records)) continue;
        const recs = snap.data().records as InvoiceLocationHistoryRecord[];
        loadedBuckets.push({ monthKey, bucketDocId, records: recs });
        if (!targetRecord) {
          const found = recs.find((r) => r && r.id === recordId);
          if (found) targetRecord = found;
        }
      }

      if (!targetRecord) return null;

      const targetCleanCode = cleanNormalizedShopCode(targetRecord.customerCode).toLowerCase();
      let updatedTarget: InvoiceLocationHistoryRecord | null = null;

      for (const bucket of loadedBuckets) {
        let changed = false;
        const nextRecords = bucket.records.map((rec) => {
          if (!rec || !rec.id) return rec;
          if (rec.id === recordId) {
            changed = true;
            updatedTarget = stripUndefinedShallow({
              ...rec,
              reviewStatus: status,
              applied: status === "approved",
              reviewedAt,
              reviewedBy,
            } as unknown as Record<string, unknown>) as unknown as InvoiceLocationHistoryRecord;
            return updatedTarget;
          }
          if (
            supersedeMatchingPending &&
            rec.reviewStatus === "pending" &&
            (rec.shopLocationDocId === targetRecord.shopLocationDocId ||
              (targetCleanCode !== "" &&
                cleanNormalizedShopCode(rec.customerCode).toLowerCase() === targetCleanCode))
          ) {
            changed = true;
            return stripUndefinedShallow({
              ...rec,
              reviewStatus: "superseded",
              applied: false,
              reviewedAt,
              reviewedBy,
            } as unknown as Record<string, unknown>) as unknown as InvoiceLocationHistoryRecord;
          }
          return rec;
        });

        if (changed) {
          await fsSetDoc(fsDoc(db, "admin_shop_location_history", bucket.bucketDocId), {
            id: `bucket_${bucket.monthKey}`,
            bucketId: `bucket_${bucket.monthKey}`,
            monthKey: bucket.monthKey,
            records: nextRecords,
            updatedAt: reviewedAt,
          });
        }
      }

      return updatedTarget;
    },
  };
};

export interface HandlerResponse {
  status: number;
  body: Record<string, unknown>;
}

export const handleInvoiceLocationCheckIn = async (params: {
  session: SessionActor | null;
  body: Record<string, unknown> | undefined;
  store: InvoiceLocationStore;
}): Promise<HandlerResponse> => {
  const { session, body, store } = params;
  if (!session) {
    return { status: 401, body: { ok: false, error: "Authentication required" } };
  }

  // Admin / non-field roles never trigger rep invoice check-in updates
  if (session.isAdmin || !isFieldRepAccount(session)) {
    return { status: 200, body: { ok: true } };
  }

  const customerName =
    typeof body?.customerName === "string" ? body.customerName.trim().slice(0, 200) : "";
  const customerCode =
    typeof body?.customerCode === "string" ? body.customerCode.trim().slice(0, 64) : "";
  const customerAddress =
    typeof body?.customerAddress === "string" ? body.customerAddress.trim().slice(0, 300) : "";
  const customerType =
    body?.customerType === "جملة" ? "جملة" : "مفرد";
  const invoiceId =
    typeof body?.invoiceId === "string" ? body.invoiceId.trim().slice(0, 128) : "";

  const latitude = Number(body?.latitude);
  const longitude = Number(body?.longitude);
  const rawAcc = body?.accuracyMeters;
  const accuracyMeters =
    rawAcc !== null &&
    rawAcc !== undefined &&
    rawAcc !== "" &&
    typeof rawAcc === "number" &&
    Number.isFinite(rawAcc) &&
    rawAcc >= 0 &&
    rawAcc <= 1_000_000
      ? Math.round(rawAcc * 10) / 10
      : null;

  if (!customerName || !invoiceId || !isValidCoordinatePair(latitude, longitude)) {
    return { status: 400, body: { ok: false, error: "Invalid check-in payload" } };
  }

  const nowMs = Date.now();
  const rawTs = Number(body?.timestamp);
  const timestamp =
    Number.isFinite(rawTs) && rawTs > 1_600_000_000_000 && rawTs <= nowMs + 5 * 60_000
      ? rawTs
      : nowMs;
  const isoTime = new Date(timestamp).toISOString();

  // Check per-rep exclusion list strictly on server; return opaque ok:true to skip silently
  const { excludedReps } = await store.getExclusions();
  if (
    isRepExcludedFromAutoLocation(
      {
        name: session.name,
        username: session.username,
        delegateCode: session.delegateCode,
      },
      excludedReps
    )
  ) {
    return { status: 200, body: { ok: true } };
  }

  const lookup = await store.findExistingShopLocation({ customerCode, customerName });
  const decision = evaluateShopLocationCheckInDecision({
    existingLocation: lookup.found
      ? { latitude: lookup.latitude, longitude: lookup.longitude }
      : null,
    accuracyMeters,
  });

  // Eligible captures wait as 'pending' for Admin Approve/Reject inside RoutesScreen;
  // low-accuracy captures on already-located shops remain logged without queueing a pending overwrite.
  const reviewStatus = decision.shouldUpdateShop ? "pending" : "skipped_low_accuracy";

  const historyRecord: InvoiceLocationHistoryRecord = {
    id: `chk_${timestamp}_${crypto.randomBytes(6).toString("hex")}`,
    customerCode: cleanNormalizedShopCode(customerCode),
    customerName,
    customerAddress: customerAddress || undefined,
    routeId: lookup.routeId,
    shopLocationDocId: lookup.shopLocationDocId,
    latitude: Number(latitude.toFixed(6)),
    longitude: Number(longitude.toFixed(6)),
    accuracyMeters,
    timestamp,
    isoTime,
    repName: session.name,
    repUsername: session.username,
    repCode: session.delegateCode || undefined,
    invoiceId,
    reason: decision.reason,
    applied: false,
    reviewStatus,
    previousLatitude: lookup.latitude,
    previousLongitude: lookup.longitude,
  };

  await store.appendHistoryRecord(historyRecord);

  // Never expose exclusion status, history, or decision details back to rep caller
  return { status: 200, body: { ok: true } };
};

export const handleReviewAdminInvoiceLocation = async (params: {
  session: SessionActor | null;
  body: Record<string, unknown> | undefined;
  store: InvoiceLocationStore;
}): Promise<HandlerResponse> => {
  const { session, body, store } = params;
  if (!session || !session.isAdmin) {
    return { status: 403, body: { success: false, error: "Admin access required" } };
  }

  const recordId =
    typeof body?.recordId === "string" ? body.recordId.trim().slice(0, 128) : "";
  const action =
    body?.action === "approve" ? "approve" : body?.action === "reject" ? "reject" : null;

  if (!recordId || !action) {
    return { status: 400, body: { success: false, error: "Invalid review request" } };
  }

  const existing = await store.getHistoryRecordById(recordId);
  if (!existing) {
    return { status: 404, body: { success: false, error: "Capture record not found" } };
  }

  if (!isValidCoordinatePair(existing.latitude, existing.longitude)) {
    return { status: 400, body: { success: false, error: "Invalid capture coordinates" } };
  }

  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const reviewerName = session.name || session.username || "الأدمن";

  if (action === "approve") {
    const lookup = await store.findExistingShopLocation({
      customerCode: existing.customerCode,
      customerName: existing.customerName,
    });
    if (!lookup.routeId && existing.routeId) {
      lookup.routeId = existing.routeId;
    }
    if (!lookup.shopLocationDocId && existing.shopLocationDocId) {
      lookup.shopLocationDocId = existing.shopLocationDocId;
    }

    await store.upsertShopLocationCoordinates({
      lookup,
      customerCode: existing.customerCode,
      customerName: existing.customerName,
      customerAddress: existing.customerAddress || "",
      customerType: "مفرد",
      latitude: existing.latitude,
      longitude: existing.longitude,
      accuracyMeters: existing.accuracyMeters,
      repName: existing.repName || reviewerName,
      repCode: existing.repCode || "",
      timestamp: existing.timestamp || nowMs,
      isoTime: existing.isoTime || nowIso,
      updatedByOverride: reviewerName,
    });
  }

  const updated = await store.reviewHistoryRecord({
    recordId,
    status: action === "approve" ? "approved" : "rejected",
    reviewedAt: nowIso,
    reviewedBy: reviewerName,
    supersedeMatchingPending: true,
  });

  return {
    status: 200,
    body: {
      success: true,
      action,
      record: updated || {
        ...existing,
        reviewStatus: action === "approve" ? "approved" : "rejected",
        applied: action === "approve",
        reviewedAt: nowIso,
        reviewedBy: reviewerName,
      },
    },
  };
};

export const handleGetAdminInvoiceLocationSettings = async (params: {
  session: SessionActor | null;
  store: InvoiceLocationStore;
}): Promise<HandlerResponse> => {
  const { session, store } = params;
  if (!session || !session.isAdmin) {
    return { status: 403, body: { success: false, error: "Admin access required" } };
  }
  const settings = await store.getExclusions();
  return { status: 200, body: { success: true, ...settings } };
};

export const handleSaveAdminInvoiceLocationSettings = async (params: {
  session: SessionActor | null;
  body: Record<string, unknown> | undefined;
  store: InvoiceLocationStore;
}): Promise<HandlerResponse> => {
  const { session, body, store } = params;
  if (!session || !session.isAdmin) {
    return { status: 403, body: { success: false, error: "Admin access required" } };
  }
  if (!Array.isArray(body?.excludedReps)) {
    return { status: 400, body: { success: false, error: "Invalid excludedReps list" } };
  }
  const saved = await store.saveExclusions(
    sanitizeExclusionEntries(body.excludedReps),
    session.name || session.username || "الأدمن"
  );
  return { status: 200, body: { success: true, ...saved } };
};

export const handleGetAdminInvoiceLocationHistory = async (params: {
  session: SessionActor | null;
  limitRaw: unknown;
  store: InvoiceLocationStore;
}): Promise<HandlerResponse> => {
  const { session, limitRaw, store } = params;
  if (!session || !session.isAdmin) {
    return { status: 403, body: { success: false, error: "Admin access required" } };
  }
  const parsed = Number(limitRaw);
  const limit = Number.isFinite(parsed) && parsed > 0 ? Math.min(500, Math.floor(parsed)) : 250;
  const records = await store.listHistoryRecords(limit);
  return { status: 200, body: { success: true, records } };
};
