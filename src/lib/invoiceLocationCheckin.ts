import type {
  InvoiceLocationDecisionReason,
  InvoiceLocationExclusionEntry,
  UserAccount,
} from '../types';

export const INVOICE_LOCATION_HIGH_ACCURACY_THRESHOLD_METERS = 100;
export const SILENT_GPS_READ_TIMEOUT_MS = 4500;
export const SILENT_GPS_MAX_AGE_MS = 60000;

export interface SilentGpsFix {
  latitude: number;
  longitude: number;
  accuracyMeters: number | null;
  capturedAt: number;
}

export interface SilentInvoiceCheckInPayload {
  customerCode: string;
  customerName: string;
  customerAddress?: string;
  customerType?: 'مفرد' | 'جملة' | string;
  invoiceId: string;
  latitude: number;
  longitude: number;
  accuracyMeters: number | null;
  timestamp: number;
}

export const normalizeRepMatchKey = (value?: string | null): string => {
  if (!value) return '';
  return String(value)
    .trim()
    .toLowerCase()
    .replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d).toString())
    .replace(/[\u064B-\u065F\u0670]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/[يى]/g, 'ي')
    .replace(/ـ/g, '')
    .replace(/\s+/g, ' ');
};

export const isPlaceholderShopCode = (code?: string | null): boolean => {
  const c = String(code || '').trim();
  return !c || /^cust-\d+$/i.test(c);
};

export const cleanNormalizedShopCode = (code?: string | null): string => {
  if (isPlaceholderShopCode(code)) return '';
  return String(code || '').trim().replace(/\.0+$/, '');
};

export const getCanonicalShopLocationDocId = (
  customerCode?: string | null,
  routeId?: string | null,
  customerName?: string | null
): string => {
  const rawCode = cleanNormalizedShopCode(customerCode);
  if (rawCode) {
    const cleanCode = rawCode.replace(/[^a-zA-Z0-9_-]/g, '_');
    if (cleanCode && !/^_+$/.test(cleanCode) && /[a-zA-Z0-9]/.test(cleanCode)) {
      return `cust_${cleanCode}`;
    }
  }
  const cleanRouteId = String(routeId || '').trim().replace(/[^a-zA-Z0-9_-]/g, '_');
  if (cleanRouteId && !/^_+$/.test(cleanRouteId)) {
    return `route_${cleanRouteId}`;
  }
  const cleanName = normalizeRepMatchKey(customerName).replace(/[^a-z0-9\u0621-\u064a_-]+/gi, '_').slice(0, 48);
  if (cleanName) {
    return `shop_${cleanName}`;
  }
  return `shop_${Date.now()}`;
};

export const isValidCoordinatePair = (lat: unknown, lng: unknown): boolean => {
  if (lat === null || lat === undefined || lng === null || lng === undefined) return false;
  if (lat === '' || lng === '') return false;
  const nLat = typeof lat === 'number' ? lat : Number(String(lat).trim().replace(',', '.'));
  const nLng = typeof lng === 'number' ? lng : Number(String(lng).trim().replace(',', '.'));
  if (!Number.isFinite(nLat) || !Number.isFinite(nLng)) return false;
  if (nLat === 0 && nLng === 0) return false;
  if (nLat < -90 || nLat > 90 || nLng < -180 || nLng > 180) return false;
  return true;
};

export const isFieldRepAccount = (user?: Partial<UserAccount> | null): boolean => {
  if (!user) return false;
  const lowerUser = String(user.username || '').trim().toLowerCase();
  const isRafat =
    lowerUser === 'rafatdata' ||
    user.role === 'dataEntry' ||
    user.name === 'رأفت جمال' ||
    user.delegateName === 'رأفت جمال';
  const isSauce =
    lowerUser === 'mohammedsauce' ||
    user.role === 'sauceOnly' ||
    user.role === 'viewer' ||
    user.name === 'محمد الصلصات' ||
    user.delegateName === 'محمد الصلصات';
  if (user.isAdmin || user.role === 'admin' || user.name === 'الأدمن' || isRafat || isSauce) {
    return false;
  }
  return true;
};

export const isRepExcludedFromAutoLocation = (
  rep: {
    name?: string | null;
    delegateName?: string | null;
    username?: string | null;
    delegateCode?: string | null;
  },
  exclusions: InvoiceLocationExclusionEntry[]
): boolean => {
  if (!Array.isArray(exclusions) || exclusions.length === 0) return false;
  const repUser = normalizeRepMatchKey(rep.username);
  const repCode = normalizeRepMatchKey(rep.delegateCode);
  const repName = normalizeRepMatchKey(rep.name || rep.delegateName);

  return exclusions.some((entry) => {
    if (!entry) return false;
    const entryUser = normalizeRepMatchKey(entry.username);
    const entryCode = normalizeRepMatchKey(entry.delegateCode);
    const entryName = normalizeRepMatchKey(entry.delegateName);

    if (repUser && entryUser && repUser === entryUser) return true;
    if (repCode && entryCode && repCode === entryCode) return true;
    if (repName && entryName && repName === entryName) return true;
    return false;
  });
};

export const evaluateShopLocationCheckInDecision = (params: {
  existingLocation: { latitude?: unknown; longitude?: unknown } | null | undefined;
  accuracyMeters: number | null | undefined;
  highAccuracyThresholdMeters?: number;
}): { shouldUpdateShop: boolean; reason: InvoiceLocationDecisionReason } => {
  const threshold =
    typeof params.highAccuracyThresholdMeters === 'number' && params.highAccuracyThresholdMeters > 0
      ? params.highAccuracyThresholdMeters
      : INVOICE_LOCATION_HIGH_ACCURACY_THRESHOLD_METERS;

  const hasSavedLocation = Boolean(
    params.existingLocation &&
      isValidCoordinatePair(params.existingLocation.latitude, params.existingLocation.longitude)
  );

  if (!hasSavedLocation) {
    return {
      shouldUpdateShop: true,
      reason: 'no_prior_location',
    };
  }

  const acc = params.accuracyMeters;
  if (typeof acc === 'number' && Number.isFinite(acc) && acc >= 0 && acc < threshold) {
    return {
      shouldUpdateShop: true,
      reason: 'high_accuracy_update',
    };
  }

  return {
    shouldUpdateShop: false,
    reason: 'low_accuracy_existing_kept',
  };
};

export interface SilentGpsDeps {
  isSecureContext?: () => boolean;
  queryPermission?: () => Promise<PermissionState | 'unsupported'>;
  getLastKnownStatus?: () => string;
  getCurrentPosition?: (
    successCallback: PositionCallback,
    errorCallback?: PositionErrorCallback | null,
    options?: PositionOptions
  ) => void;
  timeoutMs?: number;
}

const defaultIsSecureContext = (): boolean => {
  if (typeof window === 'undefined') return false;
  try {
    const hostname = window.location?.hostname || '';
    if (hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]') {
      return true;
    }
    return window.isSecureContext === true || window.location?.protocol === 'https:';
  } catch {
    return false;
  }
};

const defaultQueryPermission = async (): Promise<PermissionState | 'unsupported'> => {
  if (typeof navigator === 'undefined' || !navigator.permissions?.query) {
    return 'unsupported';
  }
  try {
    const status = await navigator.permissions.query({ name: 'geolocation' as PermissionName });
    if (status?.state === 'granted' || status?.state === 'denied' || status?.state === 'prompt') {
      return status.state;
    }
    return 'unsupported';
  } catch {
    return 'unsupported';
  }
};

const defaultGetLastKnownStatus = (): string => {
  if (typeof window === 'undefined') return 'idle';
  return String((window as unknown as { __repGpsTrackingStatus?: string }).__repGpsTrackingStatus || 'idle');
};

/**
 * Checks whether reading location will NOT trigger any OS/browser permission prompt.
 * Only allows reading if permission is already 'granted' (or active in this session when Permissions API is absent).
 */
export const canReadAlreadyGrantedLocation = async (deps?: SilentGpsDeps): Promise<boolean> => {
  const isSecure = (deps?.isSecureContext ?? defaultIsSecureContext)();
  if (!isSecure) return false;

  const hasGeoFn =
    typeof deps?.getCurrentPosition === 'function' ||
    (typeof navigator !== 'undefined' && Boolean(navigator.geolocation?.getCurrentPosition));
  if (!hasGeoFn) return false;

  const permState = await (deps?.queryPermission ?? defaultQueryPermission)();
  if (permState === 'granted') {
    return true;
  }
  if (permState === 'denied' || permState === 'prompt') {
    return false;
  }

  // Permissions API unsupported (e.g. older iOS Safari): only proceed if live tracker already proved active permission
  const lastStatus = (deps?.getLastKnownStatus ?? defaultGetLastKnownStatus)();
  return lastStatus === 'active';
};

/**
 * Reads GPS coordinates silently in the background ONLY using already-granted permission.
 * Never prompts, never rejects, never surfaces UI dialogs/errors.
 */
export const captureAlreadyGrantedGpsSilently = async (
  deps?: SilentGpsDeps
): Promise<SilentGpsFix | null> => {
  try {
    const allowed = await canReadAlreadyGrantedLocation(deps);
    if (!allowed) return null;

    const getPos =
      deps?.getCurrentPosition ??
      (typeof navigator !== 'undefined' && navigator.geolocation
        ? navigator.geolocation.getCurrentPosition.bind(navigator.geolocation)
        : null);

    if (!getPos) return null;

    const timeoutMs = deps?.timeoutMs ?? SILENT_GPS_READ_TIMEOUT_MS;

    return await new Promise<SilentGpsFix | null>((resolve) => {
      let settled = false;
      const finish = (value: SilentGpsFix | null) => {
        if (settled) return;
        settled = true;
        clearTimeout(safetyTimer);
        resolve(value);
      };

      const safetyTimer = setTimeout(() => {
        finish(null);
      }, timeoutMs + 500);

      try {
        getPos(
          (pos) => {
            const lat = Number(pos?.coords?.latitude);
            const lng = Number(pos?.coords?.longitude);
            if (!isValidCoordinatePair(lat, lng)) {
              finish(null);
              return;
            }
            const rawAcc = pos?.coords?.accuracy;
            const accuracyMeters =
              typeof rawAcc === 'number' && Number.isFinite(rawAcc) && rawAcc >= 0
                ? Math.round(rawAcc * 10) / 10
                : null;
            finish({
              latitude: Number(lat.toFixed(6)),
              longitude: Number(lng.toFixed(6)),
              accuracyMeters,
              capturedAt: Number(pos?.timestamp) > 0 ? Number(pos.timestamp) : Date.now(),
            });
          },
          () => {
            finish(null);
          },
          {
            enableHighAccuracy: true,
            timeout: timeoutMs,
            maximumAge: SILENT_GPS_MAX_AGE_MS,
          }
        );
      } catch {
        finish(null);
      }
    });
  } catch {
    return null;
  }
};

export const submitInvoiceLocationCheckIn = async (
  payload: SilentInvoiceCheckInPayload,
  fetchImpl: typeof fetch = fetch
): Promise<boolean> => {
  try {
    if (!isValidCoordinatePair(payload.latitude, payload.longitude)) {
      return false;
    }
    const { csrfHeaders } = await import('../utils/csrf');
    const headers = await csrfHeaders({ 'Content-Type': 'application/json' });
    const res = await fetchImpl('/api/shop-locations/invoice-checkin', {
      method: 'POST',
      headers,
      credentials: 'same-origin',
      keepalive: true,
      body: JSON.stringify(payload),
    });
    return res.ok;
  } catch {
    return false;
  }
};

/**
 * Starts a silent background GPS capture handle in parallel with invoice saving.
 * Never delays invoice saving and only transmits to the server if `commitAfterInvoiceSaved()` is called.
 */
export const startSilentInvoiceLocationCapture = (
  currentUser: Partial<UserAccount> | null | undefined,
  deps?: SilentGpsDeps,
  fetchImpl?: typeof fetch
): ((meta: Omit<SilentInvoiceCheckInPayload, 'latitude' | 'longitude' | 'accuracyMeters' | 'timestamp'>) => void) => {
  if (!isFieldRepAccount(currentUser)) {
    return () => {};
  }

  const fixPromise = captureAlreadyGrantedGpsSilently(deps).catch(() => null);

  return (meta) => {
    void fixPromise
      .then((fix) => {
        if (!fix) return;
        return submitInvoiceLocationCheckIn(
          {
            ...meta,
            latitude: fix.latitude,
            longitude: fix.longitude,
            accuracyMeters: fix.accuracyMeters,
            timestamp: fix.capturedAt,
          },
          fetchImpl
        );
      })
      .catch(() => {});
  };
};
