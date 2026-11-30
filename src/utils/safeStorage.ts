const DISPOSABLE_EXACT_KEYS = [
  'cache_all_sales_entries',
  'app_product_images_backup',
  'app_inventory_logs',
];

export function pruneDisposableLocalStorageCaches(): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    const todayKey = new Date().toISOString().split('T')[0];

    for (const key of DISPOSABLE_EXACT_KEYS) {
      try {
        window.localStorage.removeItem(key);
      } catch {}
    }

    const keysToRemove: string[] = [];
    for (let i = 0; i < window.localStorage.length; i++) {
      const k = window.localStorage.key(i);
      if (!k) continue;
      if (
        k.startsWith('sup_cache_') ||
        (k.startsWith('fixed_inventory_') && k !== `fixed_inventory_${todayKey}`) ||
        (k.startsWith('daily_auto_completion_alert_') && !k.includes(todayKey)) ||
        (k.startsWith('daily_custom_auto_complete_') && !k.includes(todayKey))
      ) {
        keysToRemove.push(k);
      }
    }
    for (const k of keysToRemove) {
      try {
        window.localStorage.removeItem(k);
      } catch {}
    }

    // Strip large inline base64 images from cached catalog if it was bloating storage
    try {
      const rawCatalog = window.localStorage.getItem('app_products_catalog');
      if (rawCatalog && rawCatalog.length > 500_000) {
        const parsed = JSON.parse(rawCatalog);
        if (Array.isArray(parsed)) {
          const compact = parsed.map((item: any) =>
            item && typeof item === 'object' && typeof item.imageUrl === 'string' && item.imageUrl.length > 512
              ? { ...item, imageUrl: '' }
              : item
          );
          window.localStorage.setItem('app_products_catalog', JSON.stringify(compact));
        }
      }
    } catch {
      try {
        window.localStorage.removeItem('app_products_catalog');
      } catch {}
    }
  } catch {}
}

export function safeSetItem(key: string, value: string): boolean {
  if (typeof window === 'undefined' || !window.localStorage) return false;
  try {
    window.localStorage.setItem(key, value);
    return true;
  } catch {
    pruneDisposableLocalStorageCaches();
    try {
      window.localStorage.setItem(key, value);
      return true;
    } catch {
      return false;
    }
  }
}

export function safeGetItem(key: string): string | null {
  if (typeof window === 'undefined' || !window.localStorage) return null;
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}
