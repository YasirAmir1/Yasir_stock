-- ====================================================================
-- Auto-Create Missing Supabase Database Tables & Refresh Schema Cache
-- Run this script in your Supabase project's SQL Editor.
-- ====================================================================

-- 1. Enable UUID Extension
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- 2. Representatives Table (id, name, phone, target_kg, created_at)
CREATE TABLE IF NOT EXISTS public.representatives (
    id TEXT PRIMARY KEY DEFAULT uuid_generate_v4()::text,
    name TEXT NOT NULL,
    phone TEXT,
    target_kg NUMERIC DEFAULT 0,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Ensure target_kg column exists if table was previously created without it
DO $$ BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns 
        WHERE table_schema = 'public' AND table_name = 'representatives' AND column_name = 'target_kg'
    ) THEN
        ALTER TABLE public.representatives ADD COLUMN target_kg NUMERIC DEFAULT 0;
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_representatives_name ON public.representatives(name);

-- 3. Products Table (id, name, price, category, image_url, created_at)
CREATE TABLE IF NOT EXISTS public.products (
    id TEXT PRIMARY KEY DEFAULT uuid_generate_v4()::text,
    name TEXT NOT NULL,
    price NUMERIC DEFAULT 0,
    category TEXT DEFAULT 'عام',
    image_url TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_products_category ON public.products(category);
CREATE INDEX IF NOT EXISTS idx_products_name ON public.products(name);

-- 4. Sales Table (id, representative_id, customer_name, customer_phone, total_amount, invoice_image_url, created_at)
CREATE TABLE IF NOT EXISTS public.sales (
    id TEXT PRIMARY KEY DEFAULT uuid_generate_v4()::text,
    representative_id TEXT REFERENCES public.representatives(id) ON DELETE SET NULL,
    customer_name TEXT NOT NULL,
    customer_phone TEXT,
    total_amount NUMERIC DEFAULT 0,
    invoice_image_url TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sales_representative ON public.sales(representative_id);
CREATE INDEX IF NOT EXISTS idx_sales_customer ON public.sales(customer_name);
CREATE INDEX IF NOT EXISTS idx_sales_created ON public.sales(created_at DESC);

-- 5. Sales Records Table (monthly target & metrics)
CREATE TABLE IF NOT EXISTS public.sales_records (
    id TEXT PRIMARY KEY DEFAULT uuid_generate_v4()::text,
    representative_id TEXT REFERENCES public.representatives(id) ON DELETE CASCADE,
    target_kg NUMERIC DEFAULT 0,
    sales_kg NUMERIC DEFAULT 0,
    target_customer INTEGER DEFAULT 0,
    acceptable_customer INTEGER DEFAULT 0,
    month_year TEXT NOT NULL,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sales_records_rep ON public.sales_records(representative_id);
CREATE INDEX IF NOT EXISTS idx_sales_records_month ON public.sales_records(month_year);

-- 6. Invoices Table
CREATE TABLE IF NOT EXISTS public.invoices (
    id TEXT PRIMARY KEY DEFAULT uuid_generate_v4()::text,
    customer_name TEXT NOT NULL,
    customer_phone TEXT,
    total_amount NUMERIC DEFAULT 0,
    invoice_image_url TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_invoices_customer ON public.invoices(customer_name);
CREATE INDEX IF NOT EXISTS idx_invoices_created ON public.invoices(created_at DESC);

-- ====================================================================
-- 7. Storage Buckets Configuration
-- ====================================================================
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES 
    ('sales-bucket', 'sales-bucket', true, 20971520, ARRAY['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'application/pdf', 'text/csv', 'application/vnd.ms-excel', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet']),
    ('invoice-images', 'invoice-images', true, 10485760, ARRAY['image/jpeg', 'image/png', 'image/webp', 'image/gif']),
    ('product-images', 'product-images', true, 10485760, ARRAY['image/jpeg', 'image/png', 'image/webp', 'image/gif'])
ON CONFLICT (id) DO UPDATE SET
    public = true,
    file_size_limit = EXCLUDED.file_size_limit,
    allowed_mime_types = EXCLUDED.allowed_mime_types;

-- ====================================================================
-- 8. Row Level Security (RLS) & Access Policies
-- NOTE: Pair these policies with Supabase Auth before applying in production,
-- otherwise unauthenticated browser writes will be rejected by RLS.
-- ====================================================================
ALTER TABLE public.representatives ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.products ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sales ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sales_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.invoices ENABLE ROW LEVEL SECURITY;

DO $$ BEGIN
    DROP POLICY IF EXISTS "Public full access representatives" ON public.representatives;
    DROP POLICY IF EXISTS "Authenticated access representatives" ON public.representatives;
    CREATE POLICY "Authenticated access representatives" ON public.representatives
      FOR ALL TO authenticated USING (auth.uid() IS NOT NULL) WITH CHECK (auth.uid() IS NOT NULL);
END $$;

DO $$ BEGIN
    DROP POLICY IF EXISTS "Public full access products" ON public.products;
    DROP POLICY IF EXISTS "Authenticated access products" ON public.products;
    CREATE POLICY "Authenticated access products" ON public.products
      FOR ALL TO authenticated USING (auth.uid() IS NOT NULL) WITH CHECK (auth.uid() IS NOT NULL);
END $$;

DO $$ BEGIN
    DROP POLICY IF EXISTS "Public full access sales" ON public.sales;
    DROP POLICY IF EXISTS "Authenticated access sales" ON public.sales;
    CREATE POLICY "Authenticated access sales" ON public.sales
      FOR ALL TO authenticated USING (auth.uid() IS NOT NULL) WITH CHECK (auth.uid() IS NOT NULL);
END $$;

DO $$ BEGIN
    DROP POLICY IF EXISTS "Public full access sales_records" ON public.sales_records;
    DROP POLICY IF EXISTS "Authenticated access sales_records" ON public.sales_records;
    CREATE POLICY "Authenticated access sales_records" ON public.sales_records
      FOR ALL TO authenticated USING (auth.uid() IS NOT NULL) WITH CHECK (auth.uid() IS NOT NULL);
END $$;

DO $$ BEGIN
    DROP POLICY IF EXISTS "Public full access invoices" ON public.invoices;
    DROP POLICY IF EXISTS "Authenticated access invoices" ON public.invoices;
    CREATE POLICY "Authenticated access invoices" ON public.invoices
      FOR ALL TO authenticated USING (auth.uid() IS NOT NULL) WITH CHECK (auth.uid() IS NOT NULL);
END $$;

-- Storage RLS Policies (restrict uploads/updates to authenticated users)
DO $$ BEGIN
    DROP POLICY IF EXISTS "Public Storage Upload Policy" ON storage.objects;
    DROP POLICY IF EXISTS "Authenticated Storage Upload Policy" ON storage.objects;
    CREATE POLICY "Authenticated Storage Upload Policy" ON storage.objects
      FOR INSERT TO authenticated WITH CHECK (bucket_id IN ('sales-bucket', 'invoice-images', 'product-images'));

    DROP POLICY IF EXISTS "Public Storage Select Policy" ON storage.objects;
    CREATE POLICY "Public Storage Select Policy" ON storage.objects
      FOR SELECT USING (bucket_id IN ('sales-bucket', 'invoice-images', 'product-images'));

    DROP POLICY IF EXISTS "Public Storage Update Policy" ON storage.objects;
    DROP POLICY IF EXISTS "Authenticated Storage Update Policy" ON storage.objects;
    CREATE POLICY "Authenticated Storage Update Policy" ON storage.objects
      FOR UPDATE TO authenticated USING (bucket_id IN ('sales-bucket', 'invoice-images', 'product-images'));
END $$;

-- ====================================================================
-- 9. RPC Functions & Instant PostgREST Schema Cache Refresh
-- ====================================================================
CREATE OR REPLACE FUNCTION public.refresh_schema_cache()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER AS $$
BEGIN
    NOTIFY pgrst, 'reload schema';
    RETURN jsonb_build_object('success', true, 'message', 'PostgREST schema cache reloaded successfully', 'timestamp', NOW());
END;
$$;

GRANT EXECUTE ON FUNCTION public.refresh_schema_cache() TO anon, authenticated, service_role;

-- Remove unrestricted raw SQL execution RPC (prevent SQL injection / privilege escalation)
DROP FUNCTION IF EXISTS public.exec_sql(text);

-- 10. Customers Table (with GPS latitude/longitude & visited_today for Geofencing & Map)
CREATE TABLE IF NOT EXISTS public.customers (
    id TEXT PRIMARY KEY DEFAULT uuid_generate_v4()::text,
    customer_code TEXT,
    customer_name TEXT NOT NULL,
    customer_address TEXT,
    delegate_name TEXT,
    delegate_code TEXT,
    path TEXT,
    latitude DOUBLE PRECISION,
    longitude DOUBLE PRECISION,
    visited_today BOOLEAN DEFAULT FALSE,
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'customers' AND column_name = 'latitude') THEN
        ALTER TABLE public.customers ADD COLUMN latitude DOUBLE PRECISION;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'customers' AND column_name = 'longitude') THEN
        ALTER TABLE public.customers ADD COLUMN longitude DOUBLE PRECISION;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'customers' AND column_name = 'visited_today') THEN
        ALTER TABLE public.customers ADD COLUMN visited_today BOOLEAN DEFAULT FALSE;
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_customers_code ON public.customers(customer_code);
CREATE INDEX IF NOT EXISTS idx_customers_delegate ON public.customers(delegate_name);

-- 11. Lightweight Live Representative Locations Table (UPSERT single row per rep)
CREATE TABLE IF NOT EXISTS public.rep_live_locations (
    rep_id TEXT PRIMARY KEY REFERENCES public.representatives(id) ON DELETE CASCADE,
    rep_name TEXT,
    delegate_code TEXT,
    latitude DOUBLE PRECISION NOT NULL,
    longitude DOUBLE PRECISION NOT NULL,
    is_active BOOLEAN DEFAULT TRUE,
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_rep_live_locations_active ON public.rep_live_locations(is_active);

ALTER TABLE public.customers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rep_live_locations ENABLE ROW LEVEL SECURITY;

DO $$ BEGIN
    DROP POLICY IF EXISTS "Public full access customers" ON public.customers;
    DROP POLICY IF EXISTS "Authenticated access customers" ON public.customers;
    CREATE POLICY "Authenticated access customers" ON public.customers
      FOR ALL TO authenticated USING (auth.uid() IS NOT NULL) WITH CHECK (auth.uid() IS NOT NULL);
    DROP POLICY IF EXISTS "Public full access rep_live_locations" ON public.rep_live_locations;
    DROP POLICY IF EXISTS "Authenticated access rep_live_locations" ON public.rep_live_locations;
    CREATE POLICY "Authenticated access rep_live_locations" ON public.rep_live_locations
      FOR ALL TO authenticated USING (auth.uid() IS NOT NULL) WITH CHECK (auth.uid() IS NOT NULL);
END $$;

DO $$ BEGIN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.rep_live_locations;
EXCEPTION WHEN duplicate_object THEN NULL; WHEN undefined_object THEN NULL;
END $$;

DO $$ BEGIN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.customers;
EXCEPTION WHEN duplicate_object THEN NULL; WHEN undefined_object THEN NULL;
END $$;

-- 12. Immediately trigger schema cache reload
NOTIFY pgrst, 'reload schema';
