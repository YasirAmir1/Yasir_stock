import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  captureAlreadyGrantedGpsSilently,
  evaluateShopLocationCheckInDecision,
  startSilentInvoiceLocationCapture,
} from "../src/lib/invoiceLocationCheckin";
import {
  ExistingShopLookupResult,
  handleGetAdminInvoiceLocationHistory,
  handleGetAdminInvoiceLocationSettings,
  handleInvoiceLocationCheckIn,
  handleReviewAdminInvoiceLocation,
  handleSaveAdminInvoiceLocationSettings,
  InvoiceLocationStore,
  SessionActor,
} from "../src/server/invoiceLocationHandlers";
import type {
  InvoiceLocationExclusionEntry,
  InvoiceLocationHistoryRecord,
} from "../src/types";

interface InMemoryShopDoc {
  id: string;
  customerCode: string;
  customerName: string;
  latitude: number;
  longitude: number;
  shopLocation: string;
  accuracyMeters?: number;
  savedBy: string;
  updatedAt?: string;
  updatedBy?: string;
  [key: string]: unknown;
}

function createMockStore(initial?: {
  shops?: InMemoryShopDoc[];
  routes?: Array<{
    id: string;
    customerCode: string;
    customerName: string;
    latitude?: number | null;
    longitude?: number | null;
    repLocationSaved?: boolean;
  }>;
  exclusions?: InvoiceLocationExclusionEntry[];
}): InvoiceLocationStore & {
  shops: Map<string, InMemoryShopDoc>;
  routes: Map<string, { id: string; customerCode: string; customerName: string; latitude?: number | null; longitude?: number | null; repLocationSaved?: boolean }>;
  exclusions: InvoiceLocationExclusionEntry[];
  history: InvoiceLocationHistoryRecord[];
} {
  const shops = new Map<string, InMemoryShopDoc>();
  (initial?.shops || []).forEach((s) => shops.set(s.id, { ...s }));

  const routes = new Map<string, { id: string; customerCode: string; customerName: string; latitude?: number | null; longitude?: number | null; repLocationSaved?: boolean }>();
  (initial?.routes || []).forEach((r) => routes.set(r.id, { ...r }));

  let exclusions: InvoiceLocationExclusionEntry[] = [...(initial?.exclusions || [])];
  const history: InvoiceLocationHistoryRecord[] = [];

  return {
    shops,
    routes,
    get exclusions() {
      return exclusions;
    },
    history,

    async getExclusions() {
      return { excludedReps: [...exclusions] };
    },

    async saveExclusions(next, updatedBy) {
      exclusions = [...next];
      return {
        excludedReps: [...exclusions],
        updatedAt: new Date().toISOString(),
        updatedBy,
      };
    },

    async findExistingShopLocation({ customerCode, customerName }): Promise<ExistingShopLookupResult> {
      const matchedShopDocIds: string[] = [];
      const matchedRouteDocIds: string[] = [];
      let lat: number | null = null;
      let lng: number | null = null;
      let shopLocationDocId = customerCode ? `cust_${customerCode}` : `shop_${customerName}`;

      for (const s of shops.values()) {
        if ((customerCode && s.customerCode === customerCode) || s.customerName === customerName) {
          matchedShopDocIds.push(s.id);
          shopLocationDocId = s.id;
          if (lat === null && typeof s.latitude === "number" && typeof s.longitude === "number") {
            lat = s.latitude;
            lng = s.longitude;
          }
        }
      }
      for (const r of routes.values()) {
        if ((customerCode && r.customerCode === customerCode) || r.customerName === customerName) {
          matchedRouteDocIds.push(r.id);
          if (lat === null && typeof r.latitude === "number" && typeof r.longitude === "number" && r.latitude !== 0) {
            lat = r.latitude;
            lng = r.longitude;
          }
        }
      }

      return {
        found: lat !== null && lng !== null,
        latitude: lat,
        longitude: lng,
        shopLocationDocId,
        matchedShopDocIds,
        matchedRouteDocIds,
      };
    },

    async upsertShopLocationCoordinates(params) {
      const docId = params.lookup.shopLocationDocId;
      const existing = shops.get(docId);
      const lat = Number(params.latitude.toFixed(6));
      const lng = Number(params.longitude.toFixed(6));
      // Only standard shop fields — never history or invoiceId
      shops.set(docId, {
        ...(existing || {}),
        id: docId,
        customerCode: params.customerCode,
        customerName: params.customerName,
        latitude: lat,
        longitude: lng,
        shopLocation: `${lat.toFixed(6)}, ${lng.toFixed(6)}`,
        accuracyMeters: params.accuracyMeters ?? undefined,
        savedBy: existing?.savedBy || params.repName,
        updatedAt: params.isoTime,
        updatedBy: params.repName,
      });

      for (const routeId of params.lookup.matchedRouteDocIds) {
        const r = routes.get(routeId);
        if (r) {
          routes.set(routeId, {
            ...r,
            latitude: lat,
            longitude: lng,
            repLocationSaved: true,
          });
        }
      }
    },

    async appendHistoryRecord(record) {
      history.unshift(record);
    },

    async listHistoryRecords(limitCount) {
      return history.slice(0, limitCount);
    },

    async getHistoryRecordById(recordId) {
      return history.find((r) => r.id === recordId) || null;
    },

    async reviewHistoryRecord({ recordId, status, reviewedAt, reviewedBy, supersedeMatchingPending }) {
      const target = history.find((r) => r.id === recordId);
      if (!target) return null;
      const targetCleanCode = target.customerCode.trim().toLowerCase();
      for (let i = 0; i < history.length; i++) {
        const rec = history[i];
        if (rec.id === recordId) {
          history[i] = {
            ...rec,
            reviewStatus: status,
            applied: status === "approved",
            reviewedAt,
            reviewedBy,
          };
        } else if (
          supersedeMatchingPending &&
          rec.reviewStatus === "pending" &&
          (rec.shopLocationDocId === target.shopLocationDocId ||
            (targetCleanCode !== "" && rec.customerCode.trim().toLowerCase() === targetCleanCode))
        ) {
          history[i] = {
            ...rec,
            reviewStatus: "superseded",
            applied: false,
            reviewedAt,
            reviewedBy,
          };
        }
      }
      return history.find((r) => r.id === recordId) || null;
    },
  };
}

const repSession: SessionActor = {
  username: "rep_ali",
  name: "علي حسن",
  role: "delegate",
  isAdmin: false,
  delegateCode: "D101",
};

const adminSession: SessionActor = {
  username: "admin",
  name: "المدير العام",
  role: "admin",
  isAdmin: true,
};

test("Decision rule: new shop saves coordinates regardless of high or low GPS accuracy", () => {
  const highAccNew = evaluateShopLocationCheckInDecision({
    existingLocation: null,
    accuracyMeters: 18,
  });
  assert.equal(highAccNew.shouldUpdateShop, true);
  assert.equal(highAccNew.reason, "no_prior_location");

  const lowAccNew = evaluateShopLocationCheckInDecision({
    existingLocation: null,
    accuracyMeters: 250,
  });
  assert.equal(lowAccNew.shouldUpdateShop, true);
  assert.equal(lowAccNew.reason, "no_prior_location");
});

test("Decision rule: already-located shop updates ONLY when accuracy < 100m, keeps existing when >= 100m or null", () => {
  const existing = { latitude: 34.615, longitude: 43.678 };

  const highAcc = evaluateShopLocationCheckInDecision({
    existingLocation: existing,
    accuracyMeters: 99.9,
  });
  assert.equal(highAcc.shouldUpdateShop, true);
  assert.equal(highAcc.reason, "high_accuracy_update");

  const exactBoundary = evaluateShopLocationCheckInDecision({
    existingLocation: existing,
    accuracyMeters: 100,
  });
  assert.equal(exactBoundary.shouldUpdateShop, false);
  assert.equal(exactBoundary.reason, "low_accuracy_existing_kept");

  const lowAcc = evaluateShopLocationCheckInDecision({
    existingLocation: existing,
    accuracyMeters: 185,
  });
  assert.equal(lowAcc.shouldUpdateShop, false);
  assert.equal(lowAcc.reason, "low_accuracy_existing_kept");

  const missingAcc = evaluateShopLocationCheckInDecision({
    existingLocation: existing,
    accuracyMeters: null,
  });
  assert.equal(missingAcc.shouldUpdateShop, false);
  assert.equal(missingAcc.reason, "low_accuracy_existing_kept");
});

test("Client silent GPS capture never prompts on denied/prompt permission and never blocks or fails invoice save", async () => {
  let geoCalled = false;

  // 1. Denied permission -> getCurrentPosition MUST NOT be called, returns null
  const deniedFix = await captureAlreadyGrantedGpsSilently({
    isSecureContext: () => true,
    queryPermission: async () => "denied",
    getCurrentPosition: () => {
      geoCalled = true;
    },
  });
  assert.equal(deniedFix, null);
  assert.equal(geoCalled, false);

  // 2. Prompt permission -> NEVER trigger browser permission dialog
  const promptFix = await captureAlreadyGrantedGpsSilently({
    isSecureContext: () => true,
    queryPermission: async () => "prompt",
    getCurrentPosition: () => {
      geoCalled = true;
    },
  });
  assert.equal(promptFix, null);
  assert.equal(geoCalled, false);

  // 3. Permissions API unsupported (old iOS) + tracker inactive -> do NOT prompt
  const inactiveIosFix = await captureAlreadyGrantedGpsSilently({
    isSecureContext: () => true,
    queryPermission: async () => "unsupported",
    getLastKnownStatus: () => "idle",
    getCurrentPosition: () => {
      geoCalled = true;
    },
  });
  assert.equal(inactiveIosFix, null);
  assert.equal(geoCalled, false);

  // 4. Slow / failing GPS + failing network never throws or delays invoice saving
  const commitCheckIn = startSilentInvoiceLocationCapture(
    { name: "علي حسن", role: "delegate", isAdmin: false },
    {
      isSecureContext: () => true,
      queryPermission: async () => "granted",
      timeoutMs: 20,
      getCurrentPosition: (_ok, err) => {
        err?.({ code: 3, message: "Timeout" } as GeolocationPositionError);
      },
    },
    async () => {
      throw new Error("Network failure");
    }
  );
  // Invoice save flow commits immediately without awaiting GPS
  assert.doesNotThrow(() =>
    commitCheckIn({
      customerCode: "C100",
      customerName: "سوبر ماركت النور",
      invoiceId: "INV_FAILSAFE",
    })
  );

  // 5. Granted permission with high accuracy returns coordinates cleanly
  const grantedFix = await captureAlreadyGrantedGpsSilently({
    isSecureContext: () => true,
    queryPermission: async () => "granted",
    getCurrentPosition: (ok) => {
      ok({
        coords: {
          latitude: 34.6158123,
          longitude: 43.6786123,
          accuracy: 24.4,
        },
        timestamp: 1735580000000,
      } as GeolocationPosition);
    },
  });
  assert.deepEqual(grantedFix, {
    latitude: 34.615812,
    longitude: 43.678612,
    accuracyMeters: 24.4,
    capturedAt: 1735580000000,
  });
});

test("Server check-in scenarios: high accuracy, low accuracy, already-located shop, and zero leaked history on rep_shop_locations", async () => {
  const store = createMockStore({
    shops: [
      {
        id: "cust_200",
        customerCode: "200",
        customerName: "ماركت دجلة",
        latitude: 34.6,
        longitude: 43.65,
        shopLocation: "34.600000, 43.650000",
        savedBy: "سالم أحمد",
      },
    ],
    routes: [
      {
        id: "route_200",
        customerCode: "200",
        customerName: "ماركت دجلة",
        latitude: 34.6,
        longitude: 43.65,
        repLocationSaved: true,
      },
      {
        id: "route_300",
        customerCode: "300",
        customerName: "محل جديد بلا موقع",
        latitude: null,
        longitude: null,
      },
    ],
  });

  // Scenario A: Shop with NO location yet + low accuracy (160m) -> logged as 'pending' awaiting Admin review
  const resNewShop = await handleInvoiceLocationCheckIn({
    session: repSession,
    body: {
      customerCode: "300",
      customerName: "محل جديد بلا موقع",
      invoiceId: "INV_NEW_01",
      latitude: 34.621,
      longitude: 43.691,
      accuracyMeters: 160,
      timestamp: Date.now(),
    },
    store,
  });
  assert.equal(resNewShop.status, 200);
  assert.deepEqual(resNewShop.body, { ok: true }); // Opaque response to rep
  assert.equal(store.shops.get("cust_300"), undefined); // Not written officially until Admin approves

  // Scenario B: Already-located shop (cust_200) + low accuracy (180m) -> skipped_low_accuracy, DO NOT overwrite or queue pending
  const resExistingLowAcc = await handleInvoiceLocationCheckIn({
    session: repSession,
    body: {
      customerCode: "200",
      customerName: "ماركت دجلة",
      invoiceId: "INV_LOW_02",
      latitude: 34.999,
      longitude: 43.999,
      accuracyMeters: 180,
      timestamp: Date.now(),
    },
    store,
  });
  assert.equal(resExistingLowAcc.status, 200);
  const existingAfterLow = store.shops.get("cust_200");
  assert.equal(existingAfterLow?.latitude, 34.6); // Preserved!
  assert.equal(existingAfterLow?.longitude, 43.65);

  // Scenario C: Already-located shop (cust_200) + high accuracy (22m < 100m) -> queued as 'pending' for Admin review
  const resExistingHighAcc = await handleInvoiceLocationCheckIn({
    session: repSession,
    body: {
      customerCode: "200",
      customerName: "ماركت دجلة",
      invoiceId: "INV_HIGH_03",
      latitude: 34.6055,
      longitude: 43.6555,
      accuracyMeters: 22,
      timestamp: Date.now(),
    },
    store,
  });
  assert.equal(resExistingHighAcc.status, 200);
  assert.equal(store.shops.get("cust_200")?.latitude, 34.6); // Still preserved while pending Admin decision

  // Verify Admin history captured all 3 check-ins with timestamp, accuracy, rep, and invoiceId
  const adminHistoryRes = await handleGetAdminInvoiceLocationHistory({
    session: adminSession,
    limitRaw: 50,
    store,
  });
  assert.equal(adminHistoryRes.status, 200);
  const recs = adminHistoryRes.body.records as InvoiceLocationHistoryRecord[];
  assert.equal(recs.length, 3);
  const recHigh = recs.find((r) => r.invoiceId === "INV_HIGH_03");
  const recLow = recs.find((r) => r.invoiceId === "INV_LOW_02");
  const recNew = recs.find((r) => r.invoiceId === "INV_NEW_01");
  assert.equal(recHigh?.reviewStatus, "pending");
  assert.equal(recHigh?.applied, false);
  assert.equal(recHigh?.accuracyMeters, 22);
  assert.equal(recHigh?.repName, "علي حسن");
  assert.equal(recLow?.reviewStatus, "skipped_low_accuracy");
  assert.equal(recLow?.applied, false);
  assert.equal(recLow?.reason, "low_accuracy_existing_kept");
  assert.equal(recNew?.reviewStatus, "pending");
  assert.equal(recNew?.reason, "no_prior_location");

  // Rep CANNOT approve or reject pending locations
  const repReviewAttempt = await handleReviewAdminInvoiceLocation({
    session: repSession,
    body: { recordId: recNew?.id, action: "approve" },
    store,
  });
  assert.equal(repReviewAttempt.status, 403);

  // Admin APPROVES new shop location -> writes to rep_shop_locations without leaking invoiceId/history
  const approveNewRes = await handleReviewAdminInvoiceLocation({
    session: adminSession,
    body: { recordId: recNew?.id, action: "approve" },
    store,
  });
  assert.equal(approveNewRes.status, 200);
  const savedNewShop = store.shops.get("cust_300");
  assert.ok(savedNewShop);
  assert.equal(savedNewShop.latitude, 34.621);
  assert.equal(savedNewShop.longitude, 43.691);
  assert.equal("invoiceId" in savedNewShop, false);
  assert.equal("history" in savedNewShop, false);
  assert.equal(store.routes.get("route_300")?.latitude, 34.621);
  assert.equal(store.history.find((h) => h.id === recNew?.id)?.reviewStatus, "approved");

  // Admin REJECTS update for cust_200 -> existing official shop coordinates remain untouched
  const rejectHighRes = await handleReviewAdminInvoiceLocation({
    session: adminSession,
    body: { recordId: recHigh?.id, action: "reject" },
    store,
  });
  assert.equal(rejectHighRes.status, 200);
  assert.equal(store.shops.get("cust_200")?.latitude, 34.6);
  assert.equal(store.shops.get("cust_200")?.longitude, 43.65);
  assert.equal(store.history.find((h) => h.id === recHigh?.id)?.reviewStatus, "rejected");
});

test("Excluded rep skips entire feature + admin-only enforcement blocks reps on settings/history", async () => {
  const store = createMockStore();

  // Rep CANNOT read or write exclusion settings or history
  const repGetSettings = await handleGetAdminInvoiceLocationSettings({ session: repSession, store });
  assert.equal(repGetSettings.status, 403);

  const repSaveSettings = await handleSaveAdminInvoiceLocationSettings({
    session: repSession,
    body: { excludedReps: [] },
    store,
  });
  assert.equal(repSaveSettings.status, 403);

  const repGetHistory = await handleGetAdminInvoiceLocationHistory({
    session: repSession,
    limitRaw: 50,
    store,
  });
  assert.equal(repGetHistory.status, 403);

  // Admin excludes rep_ali ("استثناء من تحديث الموقع تلقائياً")
  const adminSaveRes = await handleSaveAdminInvoiceLocationSettings({
    session: adminSession,
    body: {
      excludedReps: [
        {
          delegateName: "علي حسن",
          username: "rep_ali",
          delegateCode: "D101",
          excludedAt: new Date().toISOString(),
        },
      ],
    },
    store,
  });
  assert.equal(adminSaveRes.status, 200);

  // Excluded rep saves an invoice with high accuracy GPS -> skipped completely
  const checkInRes = await handleInvoiceLocationCheckIn({
    session: repSession,
    body: {
      customerCode: "999",
      customerName: "محل مستثنى",
      invoiceId: "INV_EXCLUDED_01",
      latitude: 34.7,
      longitude: 43.7,
      accuracyMeters: 10,
      timestamp: Date.now(),
    },
    store,
  });
  assert.equal(checkInRes.status, 200);
  assert.deepEqual(checkInRes.body, { ok: true });
  assert.equal(store.shops.size, 0);
  assert.equal(store.history.length, 0);
});

test("Firestore rules enforce list restriction & 64-hex document IDs for admin exclusion/history collections", () => {
  const rulesText = fs.readFileSync(path.resolve(process.cwd(), "firestore.rules"), "utf8");
  assert.match(rulesText, /match \/admin_location_exclusions\/\{docId\}[\s\S]*allow list: if isDbAdmin\(\);/);
  assert.match(rulesText, /match \/admin_shop_location_history\/\{docId\}[\s\S]*allow list: if isDbAdmin\(\);/);
  assert.match(rulesText, /docId\.matches\('\^\[a-f0-9\]\{64\}\$'\)/);
});
