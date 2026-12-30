import type { ProductItem, RouteItem } from '../types';
import {
  buildProductLookupIndex,
  cleanCode,
  normalizeArabicText,
  type ForecastRow,
  type ProductLookupIndex,
} from './forecastImport';

// Canonical 15 categories defined on the Reports page (src/components/Report11Screen.tsx)
export const TARGET_REPORT_CATEGORIES = [
  'لبن',
  'قشطة',
  'حليب بطل',
  'حليب باكيت',
  'دانيت',
  'جبن 1',
  'جبن ويلي',
  'دوغ',
  'عصير',
  'حلويات',
  'جبن بيتزا',
  'بيتزا جاهز وبركر ومقرمش',
  'صوصج',
  'خضراوات مجمدة و فنكر',
  'صلصات',
] as const;

export type TargetReportCategoryName = string;

// Explicit product-code overrides mirrored from Report11Screen.tsx
export const REPORT_CRISPY_PRODUCT_CODES = new Set([
  '30008437',
  '30009380',
  '30009364',
  '30010574',
  '30010576',
  '30001206',
  '30012224',
  '30010575',
  '30012777',
  '30011631',
  '30001209',
  '30014667',
  '30016589',
  '30001116',
  '30015410',
  '30001117',
  '30010047',
  '30013582',
  '30013578',
]);

export const REPORT_BURGER_PRODUCT_CODES = new Set([
  '30016296',
  '30016297',
  '30008384',
  '30008385',
  '30015281',
  '30015280',
  '30002294',
  '30002322',
  '30015799',
]);

function normalizeReportArabic(str: unknown): string {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/[\u200B-\u200F\uFEFF]/g, '')
    .trim()
    .toLowerCase()
    .replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d).toString())
    .replace(/[۰-۹]/g, (d) => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d).toString())
    .replace(/[\u064B-\u065F\u0670]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/[يى]/g, 'ي')
    .replace(/ـ/g, '')
    .replace(/\s+/g, ' ');
}

/**
 * Mirrors matchSalesEntryToReport11Category from Report11Screen.tsx.
 * Maps a raw category + product name pair into one of the 15 canonical categories,
 * or returns null when no rule matches (never silently defaults to 0 or 'other').
 */
export function matchReportCategoryFromText(
  rawCategory: string,
  rawProductName: string
): TargetReportCategoryName | null {
  const cat = normalizeReportArabic(rawCategory);
  const prod = normalizeReportArabic(rawProductName);
  const combined = `${cat} ${prod}`.trim();

  if (!combined) return null;

  // 1. Willy cheese (جبن ويلي)
  if (combined.includes('ويلي') || combined.includes('willy') || combined.includes('willie')) {
    return 'جبن ويلي';
  }

  // 2. Pizza cheese (جبن بيتزا)
  if (
    combined.includes('جبن بيتزا') ||
    combined.includes('جبنه بيتزا') ||
    combined.includes('موزاريلا') ||
    (cat.includes('جبن بيتزا') && !combined.includes('جاهز'))
  ) {
    return 'جبن بيتزا';
  }

  // 3. Danette (دانيت)
  if (combined.includes('دانيت') || combined.includes('danette')) {
    return 'دانيت';
  }

  // 4. Bottle milk (حليب بطل)
  if (
    combined.includes('حليب بطل') ||
    combined.includes('حليب قنينه') ||
    (combined.includes('حليب') &&
      (combined.includes('بطل') || combined.includes('قنينه') || combined.includes('زجاج')))
  ) {
    return 'حليب بطل';
  }

  // 5. Packet milk (حليب باكيت)
  if (
    combined.includes('حليب باكيت') ||
    combined.includes('حليب باكت') ||
    combined.includes('حليب كارتون') ||
    combined.includes('حليب كرتون') ||
    combined.includes('حليب تترا') ||
    (combined.includes('حليب') &&
      (combined.includes('باكيت') || combined.includes('باكت') || combined.includes('علب')))
  ) {
    return 'حليب باكيت';
  }

  // 6. Regular cheese (جبن 1)
  if (
    cat === 'جبن 1' ||
    cat === 'جبن' ||
    cat.includes('جبن عادي') ||
    combined.includes('جبن 1') ||
    combined.includes('جبن1') ||
    combined.includes('جبن ابيض') ||
    combined.includes('جبن مثلثات') ||
    combined.includes('جبن مثلث') ||
    combined.includes('جبن كاسات') ||
    combined.includes('جبن فيتا') ||
    combined.includes('جبن شيدر') ||
    combined.includes('جبن حلوم') ||
    combined.includes('جبن قشقوان') ||
    combined.includes('جبن كريم') ||
    combined.includes('جبن كيري') ||
    combined.includes('جبن اماه') ||
    combined.includes('جبن مسدمر') ||
    combined.includes('اجبان') ||
    combined.includes('لبنه') ||
    (combined.includes('جبن') && !combined.includes('بيتزا') && !combined.includes('ويلي'))
  ) {
    return 'جبن 1';
  }

  // 7. Doogh (دوغ)
  if (
    combined.includes('دوغ') ||
    combined.includes('شنينه') ||
    combined.includes('عيران') ||
    cat === 'دوغ'
  ) {
    return 'دوغ';
  }

  // 8. Cream (قشطة)
  if (
    combined.includes('قشطه') ||
    combined.includes('قشط') ||
    combined.includes('قيمر') ||
    combined.includes('كيمر') ||
    cat === 'قشطه'
  ) {
    return 'قشطة';
  }

  // 9. Yogurt / Laban (لبن)
  if (
    combined.includes('زبادي') ||
    combined.includes('لبن') ||
    combined.includes('يوغرت') ||
    combined.includes('خاثر') ||
    combined.includes('البان') ||
    combined.includes('ماست') ||
    combined.includes('رايب') ||
    combined.includes('رائب') ||
    combined.includes('سفن') ||
    combined.includes('جاموس') ||
    cat === 'لبن' ||
    cat === 'زبادي' ||
    cat === 'خاثر' ||
    cat === 'البان' ||
    cat === 'ماست'
  ) {
    return 'لبن';
  }

  // 10. Juice (عصير)
  if (combined.includes('عصير') || combined.includes('عصائر') || cat === 'عصير') {
    return 'عصير';
  }

  // 11. Sweets (حلويات)
  if (
    combined.includes('حلويات') ||
    combined.includes('كاسترد') ||
    combined.includes('مهلبيه') ||
    cat === 'حلويات'
  ) {
    return 'حلويات';
  }

  // 12. Crispy, Burger & Ready Pizza (بيتزا جاهز وبركر ومقرمش)
  if (
    combined.includes('مقرمش') ||
    combined.includes('بركر') ||
    combined.includes('برجر') ||
    combined.includes('برغر') ||
    combined.includes('همبرغر') ||
    combined.includes('بيتزا جاهز') ||
    combined.includes('بيتزا جاهزه') ||
    combined.includes('ناجتس') ||
    combined.includes('ناكت') ||
    combined.includes('زنجر') ||
    combined.includes('ستريبس') ||
    cat === 'بيتزا جاهز وبركر ومقرمش' ||
    cat === 'مقرمش وبركر وبيتزا جاهز'
  ) {
    return 'بيتزا جاهز وبركر ومقرمش';
  }

  // 13. Sausage (صوصج)
  if (
    combined.includes('صوصج') ||
    combined.includes('سجق') ||
    combined.includes('سوسج') ||
    combined.includes('نقانق') ||
    cat === 'صوصج'
  ) {
    return 'صوصج';
  }

  // 14. Vegetables & Fries (خضراوات مجمدة و فنكر)
  if (
    combined.includes('خضراوات') ||
    combined.includes('خضروات') ||
    combined.includes('خضار') ||
    combined.includes('فنكر') ||
    combined.includes('فنجر') ||
    combined.includes('بطاطا') ||
    combined.includes('بازلاء') ||
    combined.includes('مجمدات')
  ) {
    return 'خضراوات مجمدة و فنكر';
  }

  // 15. Sauces (صلصات)
  if (
    combined.includes('صلصات') ||
    combined.includes('صلصه') ||
    combined.includes('صلص') ||
    combined.includes('صوص') ||
    combined.includes('مايونيز') ||
    combined.includes('كاتشب') ||
    cat === 'صلصات'
  ) {
    return 'صلصات';
  }

  // Exact canonical match
  for (const c of TARGET_REPORT_CATEGORIES) {
    const nc = normalizeReportArabic(c);
    if (nc === cat || nc === prod) {
      return c;
    }
  }

  return null;
}

export interface TargetItemCategoryResolution {
  category: string | null;
  matchedBy: 'code_override' | 'product_code' | 'product_description' | 'row_description' | 'none';
  product: ProductItem | null;
  warningReason?: string;
}

function resolveCategoryFromCatalogProduct(
  product: ProductItem,
  materialCode: string,
  materialDescription: string
): { category: string | null; warningReason?: string } {
  const code = cleanCode(materialCode).toUpperCase();
  const codeNoZeros = code.replace(/^0+/, '');
  const rawProdCat = (product.categoryName || '').trim();

  // Prefer the category directly configured on the Products page.
  // If it matches a canonical Reports spelling (e.g. قشطه -> قشطة), normalize to avoid split groups;
  // otherwise keep the exact Products-page categoryName verbatim instead of flagging it as unknown.
  if (rawProdCat) {
    const canonical = matchReportCategoryFromText(rawProdCat, '');
    return { category: canonical || rawProdCat };
  }

  // Products-page entry exists but categoryName is empty: check explicit code overrides then names.
  if (
    (code && (REPORT_CRISPY_PRODUCT_CODES.has(code) || REPORT_BURGER_PRODUCT_CODES.has(code))) ||
    (codeNoZeros &&
      (REPORT_CRISPY_PRODUCT_CODES.has(codeNoZeros) || REPORT_BURGER_PRODUCT_CODES.has(codeNoZeros)))
  ) {
    return { category: 'بيتزا جاهز وبركر ومقرمش' };
  }

  const fromName = matchReportCategoryFromText('', product.productName || materialDescription || '');
  if (fromName) {
    return { category: fromName };
  }

  return {
    category: null,
    warningReason: 'المنتج موجود في صفحة المنتجات لكن حقل الصنف فارغ',
  };
}

/**
 * Resolves a row's item category taking categories directly from the Products page:
 * 1. Products catalog lookup by Material code (exact, then stripped leading zeros) — uses categoryName directly
 * 2. Products catalog lookup by normalized Material description — uses categoryName directly
 * 3. Explicit Report11 code overrides (Crispy / Burger codes)
 * 4. Keyword match on raw Excel Material description
 * Otherwise returns category: null with an explicit warningReason.
 */
export function resolveTargetItemCategory(
  materialCode: string,
  materialDescription: string,
  productIndex: ProductLookupIndex
): TargetItemCategoryResolution {
  const code = cleanCode(materialCode).toUpperCase();
  const codeNoZeros = code.replace(/^0+/, '');

  // 1. Match by Material code in Products page first
  const catalogByCode =
    (code ? productIndex.byCode.get(code) : undefined) ||
    (codeNoZeros ? productIndex.byCodeNoZeros.get(codeNoZeros) : undefined) ||
    null;

  if (catalogByCode) {
    const resolved = resolveCategoryFromCatalogProduct(
      catalogByCode,
      materialCode,
      materialDescription
    );
    if (resolved.category) {
      return {
        category: resolved.category,
        matchedBy: 'product_code',
        product: catalogByCode,
      };
    }
    return {
      category: null,
      matchedBy: 'none',
      product: catalogByCode,
      warningReason: resolved.warningReason,
    };
  }

  // 2. Fallback: Match catalog by normalized description in Products page
  const descNorm = normalizeArabicText(materialDescription);
  const catalogByDesc = descNorm ? productIndex.byDesc.get(descNorm) || null : null;
  if (catalogByDesc) {
    const resolved = resolveCategoryFromCatalogProduct(
      catalogByDesc,
      materialCode,
      materialDescription
    );
    if (resolved.category) {
      return {
        category: resolved.category,
        matchedBy: 'product_description',
        product: catalogByDesc,
      };
    }
    return {
      category: null,
      matchedBy: 'none',
      product: catalogByDesc,
      warningReason: resolved.warningReason,
    };
  }

  // 3. Report11 explicit code overrides when not found in Products page
  if (
    (code && (REPORT_CRISPY_PRODUCT_CODES.has(code) || REPORT_BURGER_PRODUCT_CODES.has(code))) ||
    (codeNoZeros &&
      (REPORT_CRISPY_PRODUCT_CODES.has(codeNoZeros) || REPORT_BURGER_PRODUCT_CODES.has(codeNoZeros)))
  ) {
    return {
      category: 'بيتزا جاهز وبركر ومقرمش',
      matchedBy: 'code_override',
      product: null,
    };
  }

  // 4. Fallback: Classify raw Excel Material description with Reports page rules
  const fromDesc = matchReportCategoryFromText('', materialDescription || '');
  if (fromDesc) {
    return {
      category: fromDesc,
      matchedBy: 'row_description',
      product: null,
    };
  }

  return {
    category: null,
    matchedBy: 'none',
    product: null,
    warningReason: code
      ? 'كود المادة غير موجود في صفحة المنتجات ولم يتم التعرف على الصنف من الوصف'
      : 'لا يوجد كود مادة ولم يتم التعرف على الصنف من الوصف',
  };
}

// ---------------------------------------------------------------------------
// Strict customer-code-only route matching (no guessing by phone or name)
// ---------------------------------------------------------------------------

export interface StrictRouteCodeIndex {
  byCode: Map<string, RouteItem[]>;
}

export function buildStrictRouteCodeIndex(routes: RouteItem[]): StrictRouteCodeIndex {
  const byCode = new Map<string, RouteItem[]>();
  for (const r of routes) {
    const code = cleanCode(r.customerCode);
    if (!code) continue;
    const list = byCode.get(code);
    if (list) list.push(r);
    else byCode.set(code, [r]);
  }
  return { byCode };
}

export interface StrictRouteMatchResult {
  matched: boolean;
  route: RouteItem | null;
  delegateName: string;
  delegateCode: string;
  warningReason?: string;
  ambiguousDelegates?: string[];
}

export function matchRouteByCustomerCodeStrict(
  customerCode: string,
  index: StrictRouteCodeIndex
): StrictRouteMatchResult {
  const code = cleanCode(customerCode);
  if (!code) {
    return {
      matched: false,
      route: null,
      delegateName: '',
      delegateCode: '',
      warningReason: 'لا يوجد كود عميل في الصف',
    };
  }

  const candidates = index.byCode.get(code);
  if (!candidates || candidates.length === 0) {
    return {
      matched: false,
      route: null,
      delegateName: '',
      delegateCode: '',
      warningReason: 'كود العميل غير موجود في صفحة المسارات',
    };
  }

  const delegateSet = new Set<string>();
  for (const c of candidates) {
    const rep = (c.delegateName || '').trim();
    if (rep) delegateSet.add(rep);
  }

  if (delegateSet.size === 0) {
    return {
      matched: false,
      route: candidates[0],
      delegateName: '',
      delegateCode: '',
      warningReason: 'العميل موجود في المسارات لكن بدون اسم مندوب',
    };
  }

  if (delegateSet.size > 1) {
    return {
      matched: false,
      route: null,
      delegateName: '',
      delegateCode: '',
      warningReason: 'كود العميل مرتبط بأكثر من مندوب في صفحة المسارات',
      ambiguousDelegates: Array.from(delegateSet),
    };
  }

  const chosen = candidates.find((c) => (c.delegateName || '').trim()) || candidates[0];
  return {
    matched: true,
    route: chosen,
    delegateName: chosen.delegateName.trim(),
    delegateCode: (chosen.delegateCode || '').trim(),
  };
}

// ---------------------------------------------------------------------------
// Asia/Baghdad Current Month Date Helpers
// ---------------------------------------------------------------------------

export interface BaghdadDateParts {
  dateString: string; // YYYY-MM-DD
  monthPrefix: string; // YYYY-MM
  year: number;
  month: number; // 1..12
  dayOfMonth: number; // 1..31 (days elapsed in the current month)
}

export function getBaghdadDateParts(now: Date = new Date()): BaghdadDateParts {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Baghdad',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  const parts = formatter.formatToParts(now);
  const yearStr = parts.find((p) => p.type === 'year')?.value || String(now.getUTCFullYear());
  const monthStr = parts.find((p) => p.type === 'month')?.value || String(now.getUTCMonth() + 1).padStart(2, '0');
  const dayStr = parts.find((p) => p.type === 'day')?.value || String(now.getUTCDate()).padStart(2, '0');

  const year = Number(yearStr);
  const month = Number(monthStr);
  const dayOfMonth = Math.max(1, Number(dayStr) || 1);

  return {
    dateString: `${yearStr}-${monthStr}-${dayStr}`,
    monthPrefix: `${yearStr}-${monthStr}`,
    year,
    month,
    dayOfMonth,
  };
}

// ---------------------------------------------------------------------------
// Grouping: Rep -> Category (صنف) -> Shop (by Customer Code)
// ---------------------------------------------------------------------------

export interface TargetShopSummaryRow {
  customerCode: string;
  customerName: string;
  shopDisplayName: string;
  rowCount: number;
  totalWeightKg: number;
  totalAmount: number;
  currentMonthWeightKg: number;
  currentMonthAmount: number;
  avgCurrentMonthWeightKg: number;
  avgCurrentMonthAmount: number;
}

export interface TargetCategoryGroup {
  categoryName: TargetReportCategoryName;
  rowCount: number;
  shopCount: number;
  totalWeightKg: number;
  totalAmount: number;
  currentMonthWeightKg: number;
  currentMonthAmount: number;
  avgCurrentMonthWeightKg: number;
  avgCurrentMonthAmount: number;
  shops: TargetShopSummaryRow[];
}

export interface TargetRepGroup {
  delegateName: string;
  delegateCode: string;
  rowCount: number;
  shopCount: number;
  categoryCount: number;
  totalWeightKg: number;
  totalAmount: number;
  currentMonthWeightKg: number;
  currentMonthAmount: number;
  avgCurrentMonthWeightKg: number;
  avgCurrentMonthAmount: number;
  categories: TargetCategoryGroup[];
}

export interface TargetUnmatchedCustomerWarning {
  customerCode: string;
  customerName: string;
  rowCount: number;
  totalWeightKg: number;
  totalAmount: number;
  warningReason: string;
  ambiguousDelegates?: string[];
}

export interface TargetUncategorizedItemWarning {
  key: string;
  materialCode: string;
  materialDescription: string;
  rowCount: number;
  totalWeightKg: number;
  totalAmount: number;
  warningReason: string;
}

export interface TargetShopTotalSummary {
  customerCode: string;
  customerName: string;
  delegateName: string;
  rowCount: number;
  totalWeightKg: number;
  totalAmount: number;
  currentMonthWeightKg: number;
  currentMonthAmount: number;
  avgCurrentMonthWeightKg: number;
  avgCurrentMonthAmount: number;
}

export interface TargetSalesAnalysisResult {
  baghdad: BaghdadDateParts;
  daysElapsed: number;
  totalParsedRows: number;
  dateFilteredRowsCount: number;
  matchedCategorizedRowsCount: number;
  repGroups: TargetRepGroup[];
  shopTotals: TargetShopTotalSummary[];
  unmatchedCustomers: TargetUnmatchedCustomerWarning[];
  uncategorizedItems: TargetUncategorizedItemWarning[];
  availableReps: string[];
  availableCategories: TargetReportCategoryName[];
  grandTotals: {
    rowCount: number;
    repCount: number;
    shopCount: number;
    totalWeightKg: number;
    totalAmount: number;
    currentMonthWeightKg: number;
    currentMonthAmount: number;
    avgCurrentMonthWeightKg: number;
    avgCurrentMonthAmount: number;
  };
}

const round3 = (n: number): number => Math.round(n * 1000) / 1000;

export function analyzeTargetSalesRows(params: {
  rows: ForecastRow[];
  productsList: ProductItem[];
  routes: RouteItem[];
  repFilter?: string;
  categoryFilter?: string;
  startDate?: string;
  endDate?: string;
  now?: Date;
}): TargetSalesAnalysisResult {
  const {
    rows,
    productsList,
    routes,
    repFilter = '',
    categoryFilter = '',
    startDate = '',
    endDate = '',
    now = new Date(),
  } = params;

  const baghdad = getBaghdadDateParts(now);
  const daysElapsed = baghdad.dayOfMonth; // >= 1
  const currentMonthPrefix = baghdad.monthPrefix;

  const productIndex = buildProductLookupIndex(productsList);
  const routeIndex = buildStrictRouteCodeIndex(routes);

  const availableRepsSet = new Set<string>();
  const availableCategoriesSet = new Set<TargetReportCategoryName>();

  const unmatchedMap = new Map<string, TargetUnmatchedCustomerWarning>();
  const uncategorizedMap = new Map<string, TargetUncategorizedItemWarning>();

  const repMap = new Map<
    string,
    {
      delegateName: string;
      delegateCode: string;
      distinctShops: Set<string>;
      rowCount: number;
      totalWeightKg: number;
      totalAmount: number;
      currentMonthWeightKg: number;
      currentMonthAmount: number;
      categories: Map<
        TargetReportCategoryName,
        {
          categoryName: TargetReportCategoryName;
          rowCount: number;
          totalWeightKg: number;
          totalAmount: number;
          currentMonthWeightKg: number;
          currentMonthAmount: number;
          shops: Map<string, TargetShopSummaryRow>;
        }
      >;
    }
  >();

  const shopTotalMap = new Map<string, TargetShopTotalSummary>();
  const grandDistinctShops = new Set<string>();

  let dateFilteredRowsCount = 0;
  let matchedCategorizedRowsCount = 0;
  let grandRowCount = 0;
  let grandWeight = 0;
  let grandAmount = 0;
  let grandMonthWeight = 0;
  let grandMonthAmount = 0;

  // Build current-month lookup per (rep, category, customerCode) and per customerCode
  // so that "معدل مبيعات الشهر الحالي" always uses current-month Posting Dates in Asia/Baghdad time.
  const currentMonthByKey = new Map<string, { weight: number; amount: number }>();
  const currentMonthByShop = new Map<string, { weight: number; amount: number }>();

  for (const row of rows) {
    const code = cleanCode(row.customerCode);
    const routeMatch = matchRouteByCustomerCodeStrict(code, routeIndex);
    const catMatch = resolveTargetItemCategory(row.materialCode, row.materialDescription, productIndex);

    // Populate filter options from matched rows across the whole dataset
    if (routeMatch.matched) availableRepsSet.add(routeMatch.delegateName);
    if (catMatch.category) availableCategoriesSet.add(catMatch.category);

    // Accumulate current-month sales (Asia/Baghdad YYYY-MM)
    const isCurrentMonth = Boolean(row.postingDate && row.postingDate.startsWith(currentMonthPrefix));
    if (isCurrentMonth && routeMatch.matched && catMatch.category) {
      const repMatches = !repFilter || routeMatch.delegateName === repFilter;
      const catMatches = !categoryFilter || catMatch.category === categoryFilter;
      if (repMatches && catMatches) {
        const key = `${routeMatch.delegateName}|||${catMatch.category}|||${code}`;
        const prev = currentMonthByKey.get(key) || { weight: 0, amount: 0 };
        prev.weight += row.netWeight;
        prev.amount += row.amount;
        currentMonthByKey.set(key, prev);

        const prevShop = currentMonthByShop.get(code) || { weight: 0, amount: 0 };
        prevShop.weight += row.netWeight;
        prevShop.amount += row.amount;
        currentMonthByShop.set(code, prevShop);
      }
    }

    // Apply optional date range filter for main totals & warnings
    if (startDate && (!row.postingDate || row.postingDate < startDate)) continue;
    if (endDate && (!row.postingDate || row.postingDate > endDate)) continue;
    dateFilteredRowsCount += 1;

    // 1. Check strict customer code -> rep matching (no guessing)
    if (!routeMatch.matched) {
      const warnKey = code || `no_code:${normalizeArabicText(row.customerName) || row.rowNumber}`;
      let warn = unmatchedMap.get(warnKey);
      if (!warn) {
        warn = {
          customerCode: code || '—',
          customerName: row.customerName || '—',
          rowCount: 0,
          totalWeightKg: 0,
          totalAmount: 0,
          warningReason: routeMatch.warningReason || 'غير مطابق لأي مندوب',
          ambiguousDelegates: routeMatch.ambiguousDelegates,
        };
        unmatchedMap.set(warnKey, warn);
      }
      warn.rowCount += 1;
      warn.totalWeightKg += row.netWeight;
      warn.totalAmount += row.amount;
    }

    // 2. Check category mapping (warn on uncategorized items, never treat as zero)
    if (!catMatch.category) {
      const matCode = cleanCode(row.materialCode);
      const itemKey = matCode || `desc:${normalizeArabicText(row.materialDescription) || row.rowNumber}`;
      let warn = uncategorizedMap.get(itemKey);
      if (!warn) {
        warn = {
          key: itemKey,
          materialCode: matCode || '—',
          materialDescription: row.materialDescription || '—',
          rowCount: 0,
          totalWeightKg: 0,
          totalAmount: 0,
          warningReason: catMatch.warningReason || 'لا يوجد تصنيف مطابق في التقارير',
        };
        uncategorizedMap.set(itemKey, warn);
      }
      warn.rowCount += 1;
      warn.totalWeightKg += row.netWeight;
      warn.totalAmount += row.amount;
    }

    // Only include strictly matched & categorized rows in the grouped Rep -> Category -> Shop report
    if (!routeMatch.matched || !catMatch.category) continue;
    if (repFilter && routeMatch.delegateName !== repFilter) continue;
    if (categoryFilter && catMatch.category !== categoryFilter) continue;

    matchedCategorizedRowsCount += 1;
    grandRowCount += 1;
    grandWeight += row.netWeight;
    grandAmount += row.amount;
    grandDistinctShops.add(code);

    const shopDisplayName =
      routeMatch.route?.customerName?.trim() || row.customerName || code || '—';

    // Overall per-shop accumulator (grouped by customerCode)
    let shopTotal = shopTotalMap.get(code);
    if (!shopTotal) {
      shopTotal = {
        customerCode: code,
        customerName: shopDisplayName,
        delegateName: routeMatch.delegateName,
        rowCount: 0,
        totalWeightKg: 0,
        totalAmount: 0,
        currentMonthWeightKg: 0,
        currentMonthAmount: 0,
        avgCurrentMonthWeightKg: 0,
        avgCurrentMonthAmount: 0,
      };
      shopTotalMap.set(code, shopTotal);
    }
    shopTotal.rowCount += 1;
    shopTotal.totalWeightKg += row.netWeight;
    shopTotal.totalAmount += row.amount;

    // Rep -> Category -> Shop accumulator
    let repEntry = repMap.get(routeMatch.delegateName);
    if (!repEntry) {
      repEntry = {
        delegateName: routeMatch.delegateName,
        delegateCode: routeMatch.delegateCode,
        distinctShops: new Set<string>(),
        rowCount: 0,
        totalWeightKg: 0,
        totalAmount: 0,
        currentMonthWeightKg: 0,
        currentMonthAmount: 0,
        categories: new Map(),
      };
      repMap.set(routeMatch.delegateName, repEntry);
    }

    repEntry.distinctShops.add(code);
    repEntry.rowCount += 1;
    repEntry.totalWeightKg += row.netWeight;
    repEntry.totalAmount += row.amount;

    let catEntry = repEntry.categories.get(catMatch.category);
    if (!catEntry) {
      catEntry = {
        categoryName: catMatch.category,
        rowCount: 0,
        totalWeightKg: 0,
        totalAmount: 0,
        currentMonthWeightKg: 0,
        currentMonthAmount: 0,
        shops: new Map(),
      };
      repEntry.categories.set(catMatch.category, catEntry);
    }

    catEntry.rowCount += 1;
    catEntry.totalWeightKg += row.netWeight;
    catEntry.totalAmount += row.amount;

    let shopRow = catEntry.shops.get(code);
    if (!shopRow) {
      shopRow = {
        customerCode: code,
        customerName: row.customerName || shopDisplayName,
        shopDisplayName,
        rowCount: 0,
        totalWeightKg: 0,
        totalAmount: 0,
        currentMonthWeightKg: 0,
        currentMonthAmount: 0,
        avgCurrentMonthWeightKg: 0,
        avgCurrentMonthAmount: 0,
      };
      catEntry.shops.set(code, shopRow);
    }
    shopRow.rowCount += 1;
    shopRow.totalWeightKg += row.netWeight;
    shopRow.totalAmount += row.amount;
  }

  // Finalize Rep -> Category -> Shop hierarchy & compute current-month averages
  const categoryOrderMap = new Map<string, number>(
    TARGET_REPORT_CATEGORIES.map((c, idx) => [c, idx])
  );
  const compareCategories = (a: string, b: string) => {
    const oa = categoryOrderMap.get(a) ?? 999;
    const ob = categoryOrderMap.get(b) ?? 999;
    if (oa !== ob) return oa - ob;
    return a.localeCompare(b, 'ar');
  };

  const repGroups: TargetRepGroup[] = Array.from(repMap.values())
    .map((rep) => {
      let repMonthWeight = 0;
      let repMonthAmount = 0;

      const categories: TargetCategoryGroup[] = Array.from(rep.categories.values())
        .map((cat) => {
          let catMonthWeight = 0;
          let catMonthAmount = 0;

          const shops: TargetShopSummaryRow[] = Array.from(cat.shops.values())
            .map((shop) => {
              const cm = currentMonthByKey.get(
                `${rep.delegateName}|||${cat.categoryName}|||${shop.customerCode}`
              ) || { weight: 0, amount: 0 };

              catMonthWeight += cm.weight;
              catMonthAmount += cm.amount;

              return {
                ...shop,
                totalWeightKg: round3(shop.totalWeightKg),
                totalAmount: round3(shop.totalAmount),
                currentMonthWeightKg: round3(cm.weight),
                currentMonthAmount: round3(cm.amount),
                avgCurrentMonthWeightKg: round3(cm.weight / daysElapsed),
                avgCurrentMonthAmount: round3(cm.amount / daysElapsed),
              };
            })
            .sort((a, b) => b.totalAmount - a.totalAmount);

          repMonthWeight += catMonthWeight;
          repMonthAmount += catMonthAmount;

          return {
            categoryName: cat.categoryName,
            rowCount: cat.rowCount,
            shopCount: shops.length,
            totalWeightKg: round3(cat.totalWeightKg),
            totalAmount: round3(cat.totalAmount),
            currentMonthWeightKg: round3(catMonthWeight),
            currentMonthAmount: round3(catMonthAmount),
            avgCurrentMonthWeightKg: round3(catMonthWeight / daysElapsed),
            avgCurrentMonthAmount: round3(catMonthAmount / daysElapsed),
            shops,
          };
        })
        .sort((a, b) => {
          const diff = (Number(b.totalAmount) || 0) - (Number(a.totalAmount) || 0);
          if (diff !== 0) return diff;
          return compareCategories(a.categoryName, b.categoryName);
        });

      grandMonthWeight += repMonthWeight;
      grandMonthAmount += repMonthAmount;

      return {
        delegateName: rep.delegateName,
        delegateCode: rep.delegateCode,
        rowCount: rep.rowCount,
        shopCount: rep.distinctShops.size,
        categoryCount: categories.length,
        totalWeightKg: round3(rep.totalWeightKg),
        totalAmount: round3(rep.totalAmount),
        currentMonthWeightKg: round3(repMonthWeight),
        currentMonthAmount: round3(repMonthAmount),
        avgCurrentMonthWeightKg: round3(repMonthWeight / daysElapsed),
        avgCurrentMonthAmount: round3(repMonthAmount / daysElapsed),
        categories,
      };
    })
    .sort((a, b) => b.totalAmount - a.totalAmount);

  const shopTotals: TargetShopTotalSummary[] = Array.from(shopTotalMap.values())
    .map((s) => {
      const cm = currentMonthByShop.get(s.customerCode) || { weight: 0, amount: 0 };
      return {
        ...s,
        totalWeightKg: round3(s.totalWeightKg),
        totalAmount: round3(s.totalAmount),
        currentMonthWeightKg: round3(cm.weight),
        currentMonthAmount: round3(cm.amount),
        avgCurrentMonthWeightKg: round3(cm.weight / daysElapsed),
        avgCurrentMonthAmount: round3(cm.amount / daysElapsed),
      };
    })
    .sort((a, b) => b.totalAmount - a.totalAmount);

  const unmatchedCustomers = Array.from(unmatchedMap.values())
    .map((u) => ({
      ...u,
      totalWeightKg: round3(u.totalWeightKg),
      totalAmount: round3(u.totalAmount),
    }))
    .sort((a, b) => b.totalAmount - a.totalAmount);

  const uncategorizedItems = Array.from(uncategorizedMap.values())
    .map((u) => ({
      ...u,
      totalWeightKg: round3(u.totalWeightKg),
      totalAmount: round3(u.totalAmount),
    }))
    .sort((a, b) => b.totalAmount - a.totalAmount);

  const availableReps = Array.from(availableRepsSet).sort((a, b) => a.localeCompare(b, 'ar'));
  const availableCategories = Array.from(availableCategoriesSet).sort(compareCategories);

  return {
    baghdad,
    daysElapsed,
    totalParsedRows: rows.length,
    dateFilteredRowsCount,
    matchedCategorizedRowsCount,
    repGroups,
    shopTotals,
    unmatchedCustomers,
    uncategorizedItems,
    availableReps,
    availableCategories,
    grandTotals: {
      rowCount: grandRowCount,
      repCount: repGroups.length,
      shopCount: grandDistinctShops.size,
      totalWeightKg: round3(grandWeight),
      totalAmount: round3(grandAmount),
      currentMonthWeightKg: round3(grandMonthWeight),
      currentMonthAmount: round3(grandMonthAmount),
      avgCurrentMonthWeightKg: round3(grandMonthWeight / daysElapsed),
      avgCurrentMonthAmount: round3(grandMonthAmount / daysElapsed),
    },
  };
}
