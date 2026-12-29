import { ProductItem, RouteItem, SalesEntry } from '../types';

export const YOGURT_RENT_MIN_IQD = 40000;
export const YOGURT_RENT_MAX_IQD = 50000;
export const YOGURT_RENT_PRESETS_IQD = [40000, 45000, 50000] as const;

export const YOGURT_RENT_DURATION_MONTHS = 1;
export const YOGURT_MIN_MONTHLY_WEIGHT_KG = 200;

export type YogurtRentalStatus = 'pending' | 'approved' | 'rejected';

export interface YogurtProductDefinition {
  productCode: string;
  productName: string;
  categoryName: 'لبن';
  unitsPerCarton: number;
  pieceWeightKg: number;
  aliases: string[];
}

export const YOGURT_PRODUCTS: YogurtProductDefinition[] = [
  {
    productCode: '30007044',
    productName: 'جاموس 400 غم',
    categoryName: 'لبن',
    unitsPerCarton: 8,
    pieceWeightKg: 0.4,
    aliases: ['جاموس 400', 'لبن جاموس 400', 'جاموس 400 غرام'],
  },
  {
    productCode: '30007045',
    productName: 'جاموس 800 غم',
    categoryName: 'لبن',
    unitsPerCarton: 4,
    pieceWeightKg: 0.8,
    aliases: ['جاموس 800', 'لبن جاموس 800', 'جاموس 800 غرام'],
  },
  {
    productCode: '30016355',
    productName: 'جاموس 1.5 كيلو',
    categoryName: 'لبن',
    unitsPerCarton: 4,
    pieceWeightKg: 1.5,
    aliases: ['جاموس 1.5', 'جاموس 1500', 'لبن جاموس 1.5 كيلو'],
  },
  {
    productCode: '30016789',
    productName: 'سفن 185 غم',
    categoryName: 'لبن',
    unitsPerCarton: 24,
    pieceWeightKg: 0.185,
    aliases: ['سفن 185', 'لبن سفن 185', 'سفن 185 غرام'],
  },
  {
    productCode: '30001639',
    productName: 'سفن 400 غم',
    categoryName: 'لبن',
    unitsPerCarton: 12,
    pieceWeightKg: 0.4,
    aliases: ['سفن 400', 'لبن سفن 400', 'سفن 400 غرام'],
  },
  {
    productCode: '30014525',
    productName: 'سفن 1800 غم',
    categoryName: 'لبن',
    unitsPerCarton: 4,
    pieceWeightKg: 1.8,
    aliases: ['سفن 1800', 'لبن سفن 1800', 'سفن 1.8 كيلو'],
  },
  {
    productCode: '30013282',
    productName: 'لبن صباحي 700 غم',
    categoryName: 'لبن',
    unitsPerCarton: 6,
    pieceWeightKg: 0.7,
    aliases: ['لبن صباحي 700', 'صباحي 700 غم'],
  },
  {
    productCode: '30012980',
    productName: 'لبنك 400 غم',
    categoryName: 'لبن',
    unitsPerCarton: 8,
    pieceWeightKg: 0.4,
    aliases: ['لبنك 400', 'لبنك 400 غرام'],
  },
  {
    productCode: '30012979',
    productName: 'لبنك 1650 غم',
    categoryName: 'لبن',
    unitsPerCarton: 4,
    pieceWeightKg: 1.65,
    aliases: ['لبنك 1650', 'لبنك 1650 غرام'],
  },
  {
    productCode: '30013008',
    productName: 'لبنك 400 غم (ماست تو)',
    categoryName: 'لبن',
    unitsPerCarton: 8,
    pieceWeightKg: 0.4,
    aliases: ['لبنك 400 ماست تو', 'ماست تو 400'],
  },
  {
    productCode: '30013007',
    productName: 'لبنك 1650 غم (ماست تو)',
    categoryName: 'لبن',
    unitsPerCarton: 4,
    pieceWeightKg: 1.65,
    aliases: ['لبنك 1650 ماست تو', 'ماست تو 1650'],
  },
  {
    productCode: '30009880',
    productName: 'لبن 650 غرام كاله قليل الدسم',
    categoryName: 'لبن',
    unitsPerCarton: 9,
    pieceWeightKg: 0.65,
    aliases: ['لبن 650 قليل الدسم', 'كاله قليل الدسم 650', 'لبن 650 غم'],
  },
  {
    productCode: '30013078',
    productName: 'زبادي قليل دسم كربلاء 1800 غم',
    categoryName: 'لبن',
    unitsPerCarton: 4,
    pieceWeightKg: 1.8,
    aliases: ['زبادي قليل دسم كربلاء 1800', 'كربلاء 1800 غم', 'زبادي كربلاء 1800'],
  },
  {
    productCode: '30010925',
    productName: 'ماست ست 400 غم',
    categoryName: 'لبن',
    unitsPerCarton: 12,
    pieceWeightKg: 0.4,
    aliases: ['ماست ست 400', 'ماست ست 400 غرام'],
  },
  {
    productCode: '30016146',
    productName: 'زبادي بالقشطة 400 غم',
    categoryName: 'لبن',
    unitsPerCarton: 12,
    pieceWeightKg: 0.4,
    aliases: ['زبادي بالقشطة 400', 'زبادي قشطة 400'],
  },
  {
    productCode: '30012484',
    productName: 'زبادي كريمي ازرق 450 غم',
    categoryName: 'لبن',
    unitsPerCarton: 12,
    pieceWeightKg: 0.45,
    aliases: ['زبادي كريمي ازرق 450', 'كريمي ازرق 450'],
  },
  {
    productCode: '30012486',
    productName: 'زبادي كريمي ازرق 900 غم',
    categoryName: 'لبن',
    unitsPerCarton: 6,
    pieceWeightKg: 0.9,
    aliases: ['زبادي كريمي ازرق 900', 'كريمي ازرق 900'],
  },
  {
    productCode: '30016920',
    productName: 'زبادي كريمي ازرق 850 غم',
    categoryName: 'لبن',
    unitsPerCarton: 6,
    pieceWeightKg: 0.85,
    aliases: ['زبادي كريمي ازرق 850', 'كريمي ازرق 850'],
  },
  {
    productCode: '30013097',
    productName: 'زبادي كريمي ازرق 1500 غم',
    categoryName: 'لبن',
    unitsPerCarton: 6,
    pieceWeightKg: 1.5,
    aliases: ['زبادي كريمي ازرق 1500', 'كريمي ازرق 1500'],
  },
  {
    productCode: '30013281',
    productName: 'لبن صباحي 450 غم',
    categoryName: 'لبن',
    unitsPerCarton: 12,
    pieceWeightKg: 0.45,
    aliases: ['لبن صباحي 450', 'صباحي 450 غم'],
  },
  {
    productCode: '30016107',
    productName: 'لبن صباحي 400 غم',
    categoryName: 'لبن',
    unitsPerCarton: 12,
    pieceWeightKg: 0.4,
    aliases: ['لبن صباحي 400', 'صباحي 400 غم'],
  },
];

export const YOGURT_PRODUCTS_BY_CODE = new Map<string, YogurtProductDefinition>(
  YOGURT_PRODUCTS.map((p) => [p.productCode, p])
);

export interface EligibleYogurtCustomer {
  customerCode: string;
  shopName: string;
  ownerName: string;
  phone: string;
  region: string;
  customerType: 'مفرد';
  rawLabel: string;
  aliases: string[];
}

export interface EnrichedEligibleYogurtCustomer extends EligibleYogurtCustomer {
  matchedRoute: RouteItem | null;
  matchedRoutes: RouteItem[];
  belongsToDelegate: boolean;
  routeCustomerName: string;
  routeDelegateName: string;
  routeDelegateCode: string;
  routePath: string;
  routeAddress: string;
  routePhone: string;
  shopLocation: string;
}

export interface CustomerYogurtProductBreakdown {
  productCode: string;
  productName: string;
  totalWeightKg: number;
  cartonsSold: number;
  unitsPerCarton: number;
  pieceWeightKg: number;
  meetsOneCartonMin: boolean;
  entriesCount: number;
}

export interface CustomerMonthlyYogurtSummary {
  customerCode: string;
  monthString: string;
  totalWeightKg: number;
  remainingWeightKg: number;
  progressPercent: number;
  isPayoutEligible: boolean;
  entriesCount: number;
  coveredOneCartonCount: number;
  totalYogurtProductsCount: number;
  productsBreakdown: CustomerYogurtProductBreakdown[];
}

export interface YogurtFridgeRentalRequest {
  id: string;
  delegateName: string;
  delegateCode?: string;
  submittedByUsername?: string;
  customerCode: string;
  customerName: string;
  customerOwnerName?: string;
  customerPhone?: string;
  customerAddress?: string;
  routePath?: string;
  routeDelegateName?: string;
  region?: string;
  customerType: 'مفرد';
  rentAmount: number;
  durationMonths?: number;
  minMonthlyWeightKg?: number;
  yogurtSoldWeightKgSnapshot?: number;
  payoutEligible?: boolean;
  exclusivityAgreed: boolean;
  notes?: string;
  status: YogurtRentalStatus;
  adminNote?: string;
  rejectionReason?: string;
  reviewedBy?: string;
  reviewedAt?: string;
  monthString?: string;
  createdAt: number;
  updatedAt: number;
}

export const ELIGIBLE_YOGURT_B2C_CUSTOMERS: EligibleYogurtCustomer[] = [
  {
    customerCode: '30039296',
    shopName: 'براد الخيرات',
    ownerName: '',
    phone: '7708428018',
    region: 'تكريت',
    customerType: 'مفرد',
    rawLabel: '7708428018-براد الخيرات',
    aliases: ['براد الخيرات', '7708428018'],
  },
  {
    customerCode: '30038896',
    shopName: 'اسواق الايمان',
    ownerName: '',
    phone: '7711611749',
    region: 'تكريت',
    customerType: 'مفرد',
    rawLabel: '7711611749-اسواق الايمان',
    aliases: ['اسواق الايمان', 'أسواق الإيمان', '7711611749'],
  },
  {
    customerCode: '30038996',
    shopName: 'مول القادسية',
    ownerName: 'عداي صدام ابراهيم',
    phone: '7724822155',
    region: 'تكريت',
    customerType: 'مفرد',
    rawLabel: 'مول القادسية -7724822155 عداي صدام ابراهيم',
    aliases: ['مول القادسية', 'عداي صدام ابراهيم', '7724822155'],
  },
  {
    customerCode: '30069537',
    shopName: 'ماركت الفاتح',
    ownerName: 'حمزة ثامر العجيلي',
    phone: '07726723816',
    region: 'تكريت',
    customerType: 'مفرد',
    rawLabel: 'ماركت الفاتح - 07726723816 حمزة ثامر العجيلي',
    aliases: ['ماركت الفاتح', 'حمزة ثامر العجيلي', '07726723816', '7726723816'],
  },
  {
    customerCode: '30038987',
    shopName: 'اسواق المدينة المنورة',
    ownerName: '',
    phone: '7701818104',
    region: 'تكريت',
    customerType: 'مفرد',
    rawLabel: '7701818104-اسواق المدينة المنورة',
    aliases: ['اسواق المدينة المنورة', 'المدينة المنورة', '7701818104'],
  },
  {
    customerCode: '30062122',
    shopName: 'مول الزاب',
    ownerName: 'وعد جمعه عبد',
    phone: '',
    region: 'تكريت',
    customerType: 'مفرد',
    rawLabel: 'مول الزاب وعد جمعه عبد',
    aliases: ['مول الزاب', 'وعد جمعه عبد', 'وعد جمعة عبد'],
  },
  {
    customerCode: '30054523',
    shopName: 'محمد جليل',
    ownerName: 'محمد جليل هاشم',
    phone: '07713285184',
    region: 'تكريت',
    customerType: 'مفرد',
    rawLabel: 'محمد جليل - 07713285184 محمد جليل هاشم',
    aliases: ['محمد جليل', 'محمد جليل هاشم', '07713285184', '7713285184'],
  },
  {
    customerCode: '30041326',
    shopName: 'ماركت الورد',
    ownerName: '',
    phone: '7712153008',
    region: 'تكريت',
    customerType: 'مفرد',
    rawLabel: '7712153008-ماركت الورد',
    aliases: ['ماركت الورد', '7712153008'],
  },
  {
    customerCode: '30058579',
    shopName: 'سنتر مول نونو',
    ownerName: 'اشرف عباس اجعاز',
    phone: '07703767450',
    region: 'تكريت',
    customerType: 'مفرد',
    rawLabel: 'سنتر مول نونو - 07703767450 اشرف عباس اجعاز',
    aliases: ['سنتر مول نونو', 'مول نونو', 'اشرف عباس اجعاز', '07703767450', '7703767450'],
  },
  {
    customerCode: '30041746',
    shopName: 'اسواق عبيده',
    ownerName: 'عثمان سامي عبيد',
    phone: '07716960709',
    region: 'تكريت',
    customerType: 'مفرد',
    rawLabel: 'اسواق عبيده - 07716960709 عثمان سامي عبيد',
    aliases: ['اسواق عبيده', 'اسواق عبيدة', 'عثمان سامي عبيد', '07716960709', '7716960709'],
  },
  {
    customerCode: '30061933',
    shopName: 'أسواق النزال',
    ownerName: 'وعد نزال محجوب',
    phone: '',
    region: 'تكريت',
    customerType: 'مفرد',
    rawLabel: 'أسواق النزال وعد نزال محجوب',
    aliases: ['أسواق النزال', 'اسواق النزال', 'وعد نزال محجوب'],
  },
  {
    customerCode: '30039318',
    shopName: 'مول احمد الخلاوي',
    ownerName: '',
    phone: '7735906305',
    region: 'تكريت',
    customerType: 'مفرد',
    rawLabel: '7735906305-مول احمد الخلاوي',
    aliases: ['مول احمد الخلاوي', 'احمد الخلاوي', '7735906305'],
  },
  {
    customerCode: '30038876',
    shopName: 'زياد الكراعي',
    ownerName: '',
    phone: '7808301184',
    region: 'تكريت',
    customerType: 'مفرد',
    rawLabel: '7808301184-زياد الكراعي',
    aliases: ['زياد الكراعي', '7808301184'],
  },
  {
    customerCode: '30055965',
    shopName: 'اسواق الباندا',
    ownerName: 'ياسر حميد ابراهيم',
    phone: '07830344042',
    region: 'تكريت',
    customerType: 'مفرد',
    rawLabel: 'اسواق الباندا - 07830344042 ياسر حميد ابراهيم',
    aliases: ['اسواق الباندا', 'الباندا', 'ياسر حميد ابراهيم', '07830344042', '7830344042'],
  },
  {
    customerCode: '30043255',
    shopName: 'ماركت السيد',
    ownerName: '',
    phone: '07712125550',
    region: 'تكريت',
    customerType: 'مفرد',
    rawLabel: '5550 212 0771-ماركت السيد',
    aliases: ['ماركت السيد', '07712125550', '7712125550', '5550 212 0771'],
  },
  {
    customerCode: '30039116',
    shopName: 'ماركت الزوبعي',
    ownerName: '',
    phone: '7815347695',
    region: 'تكريت',
    customerType: 'مفرد',
    rawLabel: '7815347695-ماركت الزوبعي',
    aliases: ['ماركت الزوبعي', 'الزوبعي', '7815347695'],
  },
  {
    customerCode: '30039034',
    shopName: 'اسواق العبد',
    ownerName: '',
    phone: '7731987694',
    region: 'تكريت',
    customerType: 'مفرد',
    rawLabel: '7731987694-اسواق العبد',
    aliases: ['اسواق العبد', 'العبد', '7731987694'],
  },
  {
    customerCode: '30074695',
    shopName: 'هايبر ماركت بلو بيري',
    ownerName: 'كرم مضهر ايوب',
    phone: '07702008533',
    region: 'تكريت',
    customerType: 'مفرد',
    rawLabel: 'هايبر ماركت بلو ييرى - 07702008533 كرم مضهر ايوب',
    aliases: [
      'هايبر ماركت بلو بيري',
      'هايبر ماركت بلو ييرى',
      'بلو بيري',
      'بلو ييرى',
      'كرم مضهر ايوب',
      '07702008533',
      '7702008533',
    ],
  },
  {
    customerCode: '30064113',
    shopName: 'ماركت الحارث',
    ownerName: 'حارث ثامر حواس',
    phone: '07708469167',
    region: 'تكريت',
    customerType: 'مفرد',
    rawLabel: 'ماركت الحارث - 07708469167 حارث ثامر حواس',
    aliases: ['ماركت الحارث', 'حارث ثامر حواس', '07708469167', '7708469167'],
  },
  {
    customerCode: '30038900',
    shopName: 'جكليتة',
    ownerName: '',
    phone: '7702008533',
    region: 'تكريت',
    customerType: 'مفرد',
    rawLabel: '7702008533-جكليتة',
    aliases: ['جكليتة', 'جكليته', '7702008533'],
  },
  {
    customerCode: '30057273',
    shopName: 'اسواق سيد صفاء',
    ownerName: 'صفاء جبار محيي',
    phone: '07709398760',
    region: 'تكريت',
    customerType: 'مفرد',
    rawLabel: 'اسواق سيد صفاء - 07709398760 صفاء جبار محيي',
    aliases: ['اسواق سيد صفاء', 'سيد صفاء', 'صفاء جبار محيي', '07709398760', '7709398760'],
  },
  {
    customerCode: '30038901',
    shopName: 'مول ماركت التفاحة',
    ownerName: '',
    phone: '7701991154',
    region: 'تكريت',
    customerType: 'مفرد',
    rawLabel: '7701991154-مول ماركت التفاحة',
    aliases: ['مول ماركت التفاحة', 'ماركت التفاحة', 'التفاحة', '7701991154'],
  },
];

export const ELIGIBLE_YOGURT_CUSTOMER_CODES = ELIGIBLE_YOGURT_B2C_CUSTOMERS.map(
  (c) => c.customerCode
);

export function normalizeRentalText(value: unknown): string {
  if (value === null || value === undefined) return '';
  return String(value)
    .trim()
    .toLowerCase()
    .replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d).toString())
    .replace(/[\u064B-\u065F\u0670]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/[يى]/g, 'ي')
    .replace(/ـ/g, '')
    .replace(/[-–—/\\.,()]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizePhoneDigits(value: unknown): string {
  const digits = String(value ?? '')
    .replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d).toString())
    .replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('964') && digits.length >= 12) {
    return digits.slice(3).replace(/^0+/, '');
  }
  return digits.replace(/^0+/, '');
}

export function getBaghdadCurrentMonth(dateInput: Date | number = Date.now()): string {
  try {
    const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
    const ymd = d.toLocaleDateString('en-CA', { timeZone: 'Asia/Baghdad' });
    if (/^\d{4}-\d{2}-\d{2}$/.test(ymd)) {
      return ymd.slice(0, 7);
    }
  } catch {}
  return new Date(dateInput).toISOString().slice(0, 7);
}

export function getMonthPeriodBounds(monthString: string): { startDate: string; endDate: string; label: string } {
  const clean = /^\d{4}-\d{2}$/.test(String(monthString || '').trim())
    ? String(monthString).trim()
    : getBaghdadCurrentMonth();
  const [yearStr, monthStr] = clean.split('-');
  const year = Number(yearStr);
  const month = Number(monthStr);
  const lastDay = new Date(year, month, 0).getDate();
  const startDate = `${yearStr}-${monthStr}-01`;
  const endDate = `${yearStr}-${monthStr}-${String(lastDay).padStart(2, '0')}`;
  return {
    startDate,
    endDate,
    label: `شهر ${clean} (من ${startDate} إلى ${endDate} · شهر واحد فقط)`,
  };
}

export function extractSaleEntryDateStr(entry: { dateString?: string; timestamp?: number | string }): string {
  const rawDate = String(entry.dateString || '')
    .trim()
    .replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d).toString());

  if (/^\d{4}-\d{2}-\d{2}/.test(rawDate)) {
    return rawDate.slice(0, 10);
  }
  if (/^\d{2}\/\d{2}\/\d{4}$/.test(rawDate)) {
    const [dd, mm, yyyy] = rawDate.split('/');
    return `${yyyy}-${mm}-${dd}`;
  }
  const ts = Number(entry.timestamp);
  if (Number.isFinite(ts) && ts > 0) {
    try {
      const ymd = new Date(ts).toLocaleDateString('en-CA', { timeZone: 'Asia/Baghdad' });
      if (/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return ymd;
    } catch {}
  }
  return '';
}

const YOGURT_NORMALIZED_NAME_MAP = new Map<string, YogurtProductDefinition>();
for (const prod of YOGURT_PRODUCTS) {
  YOGURT_NORMALIZED_NAME_MAP.set(normalizeRentalText(prod.productName), prod);
  for (const alias of prod.aliases) {
    const normAlias = normalizeRentalText(alias);
    if (normAlias) {
      YOGURT_NORMALIZED_NAME_MAP.set(normAlias, prod);
    }
  }
}

export function matchYogurtProduct(entry: {
  productCode?: string;
  productName?: string;
}): YogurtProductDefinition | null {
  const code = String(entry.productCode || '').trim().replace(/\.0+$/, '');
  if (code && YOGURT_PRODUCTS_BY_CODE.has(code)) {
    return YOGURT_PRODUCTS_BY_CODE.get(code) || null;
  }
  const normName = normalizeRentalText(entry.productName);
  if (!normName) return null;
  if (YOGURT_NORMALIZED_NAME_MAP.has(normName)) {
    return YOGURT_NORMALIZED_NAME_MAP.get(normName) || null;
  }
  for (const prod of YOGURT_PRODUCTS) {
    const pNorm = normalizeRentalText(prod.productName);
    if (pNorm && (normName.includes(pNorm) || pNorm.includes(normName))) {
      return prod;
    }
  }
  return null;
}

export function isYogurtSaleEntry(entry: {
  productCode?: string;
  productName?: string;
  categoryName?: string;
  isCancelled?: boolean;
  status?: string;
}): boolean {
  if (entry.isCancelled === true || entry.status === 'cancelled') return false;
  if (matchYogurtProduct(entry)) return true;

  const normCat = normalizeRentalText(entry.categoryName);
  if (normCat === 'لبن' || normCat.startsWith('لبن ')) return true;

  const normProd = normalizeRentalText(entry.productName);
  if (
    normProd &&
    (normProd.includes('جاموس') ||
      normProd.includes('لبنك') ||
      normProd.includes('ماست تو') ||
      normProd.includes('ماست ست') ||
      normProd.includes('زبادي') ||
      normProd.includes('لبن صباحي') ||
      (normProd.includes('سفن') && !normProd.includes('شراب')) ||
      normProd.startsWith('لبن ')) &&
    !normProd.includes('حليب') &&
    !normProd.includes('جبن') &&
    !normProd.includes('قشطة') &&
    !normProd.includes('قشطه') &&
    !normProd.includes('لبنة') &&
    !normProd.includes('لبنه')
  ) {
    return true;
  }
  return false;
}

export function getYogurtSaleEntryWeightKg(
  entry: Partial<SalesEntry> & { weightKg?: number; weight?: number },
  catalogProducts: ProductItem[] = []
): number {
  const direct = Number(entry.totalWeightKg ?? entry.weightKg ?? entry.weight) || 0;
  if (direct > 0) return direct;

  const matchedYogurt = matchYogurtProduct(entry);
  const catalogMatch = catalogProducts.find((p) => {
    const code = String(entry.productCode || '').trim();
    if (code && String(p.productCode || '').trim() === code) return true;
    return normalizeRentalText(p.productName) === normalizeRentalText(entry.productName);
  });

  const pieceWeightKg =
    Number(entry.pieceWeightKg) ||
    matchedYogurt?.pieceWeightKg ||
    Number(catalogMatch?.pieceWeightKg) ||
    0;

  const unitsPerCarton =
    matchedYogurt?.unitsPerCarton ||
    Number(catalogMatch?.unitsPerCarton || catalogMatch?.cartonQuantity) ||
    1;

  if (pieceWeightKg <= 0) return 0;

  if (entry.entryUnit === 'carton') {
    const cartons = Number(entry.cartons ?? entry.enteredQuantity ?? entry.quantity) || 0;
    return cartons * unitsPerCarton * pieceWeightKg;
  }

  const pieces = Number(entry.pieces ?? entry.enteredQuantity ?? entry.quantity) || 0;
  return pieces * pieceWeightKg;
}

export function computeCustomerMonthlyYogurtSales(
  entries: Array<Partial<SalesEntry> & { id?: string; weightKg?: number; weight?: number }>,
  monthString: string,
  catalogProducts: ProductItem[] = []
): Map<string, CustomerMonthlyYogurtSummary> {
  const cleanMonth = String(monthString || '').trim() || getBaghdadCurrentMonth();
  const eligibleCodeSet = new Set(ELIGIBLE_YOGURT_CUSTOMER_CODES);

  const summaryMap = new Map<
    string,
    {
      totalWeightKg: number;
      entriesCount: number;
      productsMap: Map<string, CustomerYogurtProductBreakdown>;
    }
  >();

  for (const cust of ELIGIBLE_YOGURT_B2C_CUSTOMERS) {
    summaryMap.set(cust.customerCode, {
      totalWeightKg: 0,
      entriesCount: 0,
      productsMap: new Map(),
    });
  }

  const seenEntryIds = new Set<string>();

  for (const entry of entries) {
    if (!entry) continue;
    if (entry.id) {
      if (seenEntryIds.has(entry.id)) continue;
      seenEntryIds.add(entry.id);
    }

    if (!isYogurtSaleEntry(entry)) continue;

    const dateStr = extractSaleEntryDateStr(entry);
    if (!dateStr || !dateStr.startsWith(cleanMonth)) continue;

    let custCode = String(entry.customerCode || '').trim().replace(/\.0+$/, '');
    if (!custCode || !eligibleCodeSet.has(custCode)) {
      const normCustName = normalizeRentalText(entry.customerName);
      if (normCustName) {
        const foundCust = ELIGIBLE_YOGURT_B2C_CUSTOMERS.find((c) => {
          const shopNorm = normalizeRentalText(c.shopName);
          return shopNorm && (normCustName === shopNorm || normCustName.includes(shopNorm));
        });
        if (foundCust) {
          custCode = foundCust.customerCode;
        }
      }
    }

    if (!custCode || !eligibleCodeSet.has(custCode)) continue;

    const weightKg = getYogurtSaleEntryWeightKg(entry, catalogProducts);
    if (weightKg <= 0) continue;

    const bucket = summaryMap.get(custCode);
    if (!bucket) continue;

    bucket.totalWeightKg += weightKg;
    bucket.entriesCount += 1;

    const matchedYogurt = matchYogurtProduct(entry);
    const prodCode = matchedYogurt?.productCode || String(entry.productCode || '').trim() || 'YOGURT';
    const prodName = matchedYogurt?.productName || String(entry.productName || 'منتج لبن').trim();
    const unitsPerCarton = matchedYogurt?.unitsPerCarton || 1;
    const pieceWeightKg = matchedYogurt?.pieceWeightKg || Number(entry.pieceWeightKg) || 0;
    const existingProd = bucket.productsMap.get(prodCode) || {
      productCode: prodCode,
      productName: prodName,
      totalWeightKg: 0,
      cartonsSold: 0,
      unitsPerCarton,
      pieceWeightKg,
      meetsOneCartonMin: false,
      entriesCount: 0,
    };
    existingProd.totalWeightKg += weightKg;
    existingProd.entriesCount += 1;
    bucket.productsMap.set(prodCode, existingProd);
  }

  const result = new Map<string, CustomerMonthlyYogurtSummary>();
  for (const cust of ELIGIBLE_YOGURT_B2C_CUSTOMERS) {
    const bucket = summaryMap.get(cust.customerCode)!;
    const roundedWeight = Math.round(bucket.totalWeightKg * 100) / 100;
    const remainingWeightKg =
      roundedWeight > YOGURT_MIN_MONTHLY_WEIGHT_KG
        ? 0
        : Math.max(0, Math.round((YOGURT_MIN_MONTHLY_WEIGHT_KG - roundedWeight) * 100) / 100);
    const progressPercent = Math.min(
      100,
      Math.round((roundedWeight / YOGURT_MIN_MONTHLY_WEIGHT_KG) * 1000) / 10
    );
    const productsBreakdown = Array.from(bucket.productsMap.values())
      .map((item) => {
        const cartonWeightKg = item.unitsPerCarton * item.pieceWeightKg;
        const cartonsSold =
          cartonWeightKg > 0 ? Math.round((item.totalWeightKg / cartonWeightKg) * 100) / 100 : 0;
        return {
          ...item,
          totalWeightKg: Math.round(item.totalWeightKg * 100) / 100,
          cartonsSold,
          meetsOneCartonMin: cartonsSold >= 0.999,
        };
      })
      .sort((a, b) => b.totalWeightKg - a.totalWeightKg);

    const coveredOneCartonCount = productsBreakdown.filter(
      (p) => p.meetsOneCartonMin && YOGURT_PRODUCTS_BY_CODE.has(p.productCode)
    ).length;

    result.set(cust.customerCode, {
      customerCode: cust.customerCode,
      monthString: cleanMonth,
      totalWeightKg: roundedWeight,
      remainingWeightKg,
      progressPercent,
      isPayoutEligible: roundedWeight > YOGURT_MIN_MONTHLY_WEIGHT_KG,
      entriesCount: bucket.entriesCount,
      coveredOneCartonCount,
      totalYogurtProductsCount: YOGURT_PRODUCTS.length,
      productsBreakdown,
    });
  }

  return result;
}

export function doesRouteBelongToDelegate(
  routeDelegateName: string | undefined,
  routeDelegateCode: string | undefined,
  delegateNameOrList: string | string[] | undefined,
  delegateCode?: string | undefined
): boolean {
  const normRouteName = normalizeRentalText(routeDelegateName);
  const candidateNames = Array.isArray(delegateNameOrList)
    ? delegateNameOrList
    : [delegateNameOrList];

  if (normRouteName) {
    for (const candidate of candidateNames) {
      const normDelName = normalizeRentalText(candidate);
      if (normDelName && normRouteName === normDelName) {
        return true;
      }
    }
  }

  const cleanRouteCode = String(routeDelegateCode || '').trim().toLowerCase();
  const cleanDelCode = String(delegateCode || '').trim().toLowerCase();
  if (cleanRouteCode && cleanDelCode && cleanRouteCode === cleanDelCode) {
    return true;
  }
  return false;
}

export function enrichEligibleCustomersWithRoutes(
  routes: RouteItem[],
  preferredDelegateName?: string | string[],
  preferredDelegateCode?: string
): EnrichedEligibleYogurtCustomer[] {
  const byCode = new Map<string, RouteItem[]>();
  const byPhone = new Map<string, RouteItem[]>();
  const byName = new Map<string, RouteItem[]>();

  for (const r of routes) {
    const code = String(r.customerCode || '').trim();
    if (code) {
      const list = byCode.get(code) || [];
      list.push(r);
      byCode.set(code, list);
    }
    const phone = normalizePhoneDigits(r.customerPhone || r.customerName);
    if (phone.length >= 9) {
      const key = phone.slice(-10);
      const list = byPhone.get(key) || [];
      list.push(r);
      byPhone.set(key, list);
    }
    const normName = normalizeRentalText(r.customerName);
    if (normName) {
      const list = byName.get(normName) || [];
      list.push(r);
      byName.set(normName, list);
    }
  }

  const hasDelegateScope = Boolean(
    (Array.isArray(preferredDelegateName)
      ? preferredDelegateName.some((n) => normalizeRentalText(n).length > 0)
      : normalizeRentalText(preferredDelegateName).length > 0) ||
      String(preferredDelegateCode || '').trim().length > 0
  );

  return ELIGIBLE_YOGURT_B2C_CUSTOMERS.map((cust) => {
    const matches: RouteItem[] = [];
    const seenIds = new Set<string>();
    const addMatch = (item: RouteItem) => {
      const key = item.id || `${item.customerCode}_${item.delegateName}_${item.path}`;
      if (!seenIds.has(key)) {
        seenIds.add(key);
        matches.push(item);
      }
    };

    const codeMatches = byCode.get(cust.customerCode) || [];
    codeMatches.forEach(addMatch);

    if (matches.length === 0) {
      const custPhone = normalizePhoneDigits(cust.phone);
      if (custPhone.length >= 9) {
        (byPhone.get(custPhone.slice(-10)) || []).forEach(addMatch);
      }
    }

    if (matches.length === 0) {
      const shopNorm = normalizeRentalText(cust.shopName);
      if (shopNorm) {
        (byName.get(shopNorm) || []).forEach(addMatch);
        if (matches.length === 0) {
          for (const [normKey, routeItems] of byName.entries()) {
            if (normKey.includes(shopNorm) || shopNorm.includes(normKey)) {
              routeItems.forEach(addMatch);
            }
          }
        }
      }
    }

    const delegateMatches = hasDelegateScope
      ? matches.filter((m) =>
          doesRouteBelongToDelegate(m.delegateName, m.delegateCode, preferredDelegateName, preferredDelegateCode)
        )
      : [];

    const belongsToDelegate = delegateMatches.length > 0;
    const primaryRoute = delegateMatches[0] || matches[0] || null;
    const pathsSource = belongsToDelegate ? delegateMatches : matches;
    const distinctPaths = Array.from(
      new Set(pathsSource.map((m) => String(m.path || '').trim()).filter(Boolean))
    );

    return {
      ...cust,
      matchedRoute: primaryRoute,
      matchedRoutes: matches,
      belongsToDelegate,
      routeCustomerName: primaryRoute?.customerName?.trim() || cust.rawLabel,
      routeDelegateName: primaryRoute?.delegateName?.trim() || '',
      routeDelegateCode: primaryRoute?.delegateCode?.trim() || '',
      routePath: distinctPaths.join('، ') || primaryRoute?.path?.trim() || '',
      routeAddress: primaryRoute?.customerAddress?.trim() || cust.region,
      routePhone: primaryRoute?.customerPhone?.trim() || cust.phone,
      shopLocation: primaryRoute?.shopLocation?.trim() || '',
    };
  });
}

export function searchEligibleCustomers(
  query: string,
  enrichedCustomers: EnrichedEligibleYogurtCustomer[],
  delegateName?: string | string[],
  delegateCode?: string,
  onlyDelegateRoutes = true
): EnrichedEligibleYogurtCustomer[] {
  const normQ = normalizeRentalText(query);
  const digitsQ = normalizePhoneDigits(query);

  const hasDelegateScope = Boolean(
    (Array.isArray(delegateName)
      ? delegateName.some((n) => normalizeRentalText(n).length > 0)
      : normalizeRentalText(delegateName).length > 0) ||
      String(delegateCode || '').trim().length > 0
  );

  const baseList =
    onlyDelegateRoutes && hasDelegateScope
      ? enrichedCustomers.filter((cust) => cust.belongsToDelegate)
      : enrichedCustomers;

  const filtered = normQ || digitsQ
    ? baseList.filter((cust) => {
        if (cust.customerCode.includes(normQ.replace(/\s+/g, ''))) return true;
        if (digitsQ && normalizePhoneDigits(cust.phone + ' ' + cust.routePhone).includes(digitsQ)) {
          return true;
        }
        const searchable = normalizeRentalText(
          [
            cust.shopName,
            cust.ownerName,
            cust.rawLabel,
            cust.routeCustomerName,
            cust.routeAddress,
            cust.routePath,
            cust.routeDelegateName,
            ...cust.aliases,
          ].join(' ')
        );
        const tokens = normQ.split(' ').filter(Boolean);
        return tokens.every((t) => searchable.includes(t));
      })
    : baseList;

  return [...filtered].sort((a, b) => {
    const score = (item: EnrichedEligibleYogurtCustomer): number => {
      if (item.belongsToDelegate) return 0;
      if (
        hasDelegateScope &&
        doesRouteBelongToDelegate(item.routeDelegateName, item.routeDelegateCode, delegateName, delegateCode)
      ) {
        return 0;
      }
      if (!item.routeDelegateName) return 1;
      return 2;
    };
    const diff = score(a) - score(b);
    if (diff !== 0) return diff;
    return a.shopName.localeCompare(b.shopName, 'ar');
  });
}

export function findNonEligibleRouteMatches(
  query: string,
  routes: RouteItem[],
  eligibleCodesSet: Set<string>,
  delegateName?: string | string[],
  delegateCode?: string,
  onlyDelegateRoutes = true
): RouteItem[] {
  const normQ = normalizeRentalText(query);
  const digitsQ = normalizePhoneDigits(query);
  if (!normQ && !digitsQ) return [];

  const hasDelegateScope = Boolean(
    (Array.isArray(delegateName)
      ? delegateName.some((n) => normalizeRentalText(n).length > 0)
      : normalizeRentalText(delegateName).length > 0) ||
      String(delegateCode || '').trim().length > 0
  );

  const tokens = normQ.split(' ').filter(Boolean);
  const seen = new Set<string>();
  const results: RouteItem[] = [];

  for (const r of routes) {
    if (
      onlyDelegateRoutes &&
      hasDelegateScope &&
      !doesRouteBelongToDelegate(r.delegateName, r.delegateCode, delegateName, delegateCode)
    ) {
      continue;
    }

    const code = String(r.customerCode || '').trim();
    if (code && eligibleCodesSet.has(code)) continue;
    const dedupKey = code || r.id || normalizeRentalText(r.customerName);
    if (!dedupKey || seen.has(dedupKey)) continue;

    const hay = normalizeRentalText(`${r.customerCode} ${r.customerName} ${r.customerAddress} ${r.delegateName}`);
    const phoneMatch = digitsQ && normalizePhoneDigits(r.customerPhone || r.customerName).includes(digitsQ);
    const textMatch = tokens.length > 0 && tokens.every((t) => hay.includes(t));

    if (phoneMatch || textMatch) {
      seen.add(dedupKey);
      results.push(r);
      if (results.length >= 4) break;
    }
  }
  return results;
}

export function validateYogurtRentAmount(value: unknown): { valid: boolean; amount: number; error?: string } {
  const num = Number(value);
  if (!Number.isFinite(num)) {
    return {
      valid: false,
      amount: 0,
      error: 'يرجى إدخال قيمة إيجار رقمية صحيحة.',
    };
  }
  const rounded = Math.round(num);
  if (rounded < YOGURT_RENT_MIN_IQD || rounded > YOGURT_RENT_MAX_IQD) {
    return {
      valid: false,
      amount: rounded,
      error: 'قيمة الإيجار يجب أن تكون حصراً بين 40,000 و 50,000 دينار عراقي.',
    };
  }
  return { valid: true, amount: rounded };
}

export function isEligibleYogurtCustomerCode(code: string | undefined): boolean {
  const clean = String(code || '').trim();
  return ELIGIBLE_YOGURT_B2C_CUSTOMERS.some((c) => c.customerCode === clean);
}

export function findEligibleCustomerByCode(code: string | undefined): EligibleYogurtCustomer | undefined {
  const clean = String(code || '').trim();
  return ELIGIBLE_YOGURT_B2C_CUSTOMERS.find((c) => c.customerCode === clean);
}
