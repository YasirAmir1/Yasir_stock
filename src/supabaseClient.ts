import { createClient, SupabaseClient } from '@supabase/supabase-js';

const DEFAULT_SUPABASE_URL = 'https://liywmqqmwpwkhdvsxsqj.supabase.co';
const DEFAULT_SUPABASE_ANON_KEY = 'sb_publishable_FochZJS67WxqCExCpN9N0Q_XAmOmu7E';

function resolveValidSupabaseUrl(raw: unknown): string {
  if (typeof raw !== 'string') return DEFAULT_SUPABASE_URL;
  const trimmed = raw.trim();
  if (!trimmed || /^sb_secret_/i.test(trimmed)) return DEFAULT_SUPABASE_URL;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return trimmed;
    }
  } catch {
    // Invalid URL format; fall back to default project URL
  }
  return DEFAULT_SUPABASE_URL;
}

function resolvePublicSupabaseKey(raw: unknown): string {
  if (typeof raw !== 'string') return DEFAULT_SUPABASE_ANON_KEY;
  const trimmed = raw.trim();
  if (!trimmed || /^sb_secret_/i.test(trimmed)) return DEFAULT_SUPABASE_ANON_KEY;
  return trimmed;
}

// Project credentials provided in integration specification
export const SUPABASE_URL: string = resolveValidSupabaseUrl(import.meta.env.VITE_SUPABASE_URL);

export const SUPABASE_ANON_KEY: string = resolvePublicSupabaseKey(import.meta.env.VITE_SUPABASE_ANON_KEY);

export const SUPABASE_STORAGE_BUCKET = 'sales-bucket';
export const BUCKET_SALES = 'sales-bucket';
export const BUCKET_INVOICE_IMAGES = 'invoice-images';
export const BUCKET_PRODUCT_IMAGES = 'product-images';

// Central typed Supabase Client
export const supabase: SupabaseClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
  },
  realtime: {
    params: {
      eventsPerSecond: 10,
    },
  },
});

export default supabase;
