import * as XLSX from 'xlsx';
import type { ProductItem, RouteItem } from '../types';

export type ForecastFieldKey =
  | 'customerCode'
  | 'customerName'
  | 'materialCode'
  | 'materialDescription'
  | 'quantity'
  | 'uom'
  | 'amount'
  | 'postingDate'
  | 'netWeight';

export type ForecastColumnMapping = Record<ForecastFieldKey, number>;

export interface ForecastFieldMeta {
  key: ForecastFieldKey;
  labelAr: string;
  required: boolean;
  headerPatterns: RegExp[];
}

export const FORECAST_FIELD_META: ForecastFieldMeta[] = [
  {
    key: 'customerCode',
    labelAr: 'كود العميل (Customer)',
    required: true,
    headerPatterns: [/^customer$/i, /^customer\s*(id|code|no\.?|number)$/i, /كود\s*العميل|رمز\s*العميل|رقم\s*العميل/i],
  },
  {
    key: 'customerName',
    labelAr: 'اسم العميل والهاتف (Customer Name)',
    required: true,
    headerPatterns: [/customer\s*name/i, /name\s*1/i, /اسم\s*العميل|اسم\s*المحل|العميل/i],
  },
  {
    key: 'materialCode',
    labelAr: 'كود المادة (Material)',
    required: true,
    headerPatterns: [/^material$/i, /^material\s*(id|code|no\.?|number)$/i, /كود\s*الماده|كود\s*الصنف|رمز\s*الماده/i],
  },
  {
    key: 'materialDescription',
    labelAr: 'وصف المادة (Material Description)',
    required: true,
    headerPatterns: [/material\s*desc/i, /description/i, /وصف\s*الماده|اسم\s*الماده|اسم\s*الصنف|الصنف/i],
  },
  {
    key: 'quantity',
    labelAr: 'الكمية بالقطع (Quantity)',
    required: true,
    headerPatterns: [/^quantity$/i, /^qty$/i, /الكميه|كميه|العدد/i],
  },
  {
    key: 'uom',
    labelAr: 'وحدة القياس (Base Unit of Measure)',
    required: false,
    headerPatterns: [/base\s*unit/i, /unit\s*of\s*measure/i, /^uom$/i, /^unit$/i, /وحده\s*القياس|الوحده/i],
  },
  {
    key: 'amount',
    labelAr: 'المبلغ (Amount in LC)',
    required: true,
    headerPatterns: [/amount\s*in\s*lc/i, /^amount$/i, /net\s*value/i, /المبلغ|القيمه|السعر\s*الكلي/i],
  },
  {
    key: 'postingDate',
    labelAr: 'تاريخ الترحيل (Posting Date)',
    required: true,
    headerPatterns: [/posting\s*date/i, /doc\.?\s*date/i, /^date$/i, /تاريخ\s*الترحيل|التاريخ/i],
  },
  {
    key: 'netWeight',
    labelAr: 'الوزن الصافي كغم (Net Weight)',
    required: true,
    headerPatterns: [/net\s*weight/i, /^weight$/i, /الوزن\s*الصافي|الوزن/i],
  },
];

export interface ForecastRawWorkbook {
  fileName: string;
  sheetName: string;
  sheetNames: string[];
  rows: unknown[][];
  suggestedHeaderRowIndex: number;
  suggestedMapping: ForecastColumnMapping;
}

export interface ForecastRow {
  rowNumber: number;
  customerCode: string;
  customerName: string;
  materialCode: string;
  materialDescription: string;
  quantity: number;
  uom: string;
  amount: number;
  postingDate: string; // YYYY-MM-DD
  netWeight: number;
}

export interface ForecastSubtotalRow {
  rowNumber: number;
  materialDescription: string;
  quantity: number;
  uom: string;
  amount: number;
  netWeight: number;
}

export interface ForecastGrandTotalRow {
  rowNumber: number;
  label: string;
  quantity: number;
  amount: number;
  netWeight: number;
}

export interface ForecastParseResult {
  rows: ForecastRow[];
  subtotals: ForecastSubtotalRow[];
  grandTotal: ForecastGrandTotalRow | null;
  skippedEmptyCount: number;
  invalidDateCount: number;
  invalidDateRows: number[];
  minDate: string;
  maxDate: string;
}

export interface ForecastSubtotalVerificationItem {
  kind: 'subtotal' | 'grand_total';
  rowNumber: number;
  label: string;
  expectedQuantity: number;
  actualQuantity: number;
  diffQuantity: number;
  expectedAmount: number;
  actualAmount: number;
  diffAmount: number;
  expectedWeight: number;
  actualWeight: number;
  diffWeight: number;
  matchedRowCount: number;
  isMatch: boolean;
}

export interface ForecastSubtotalVerificationResult {
  items: ForecastSubtotalVerificationItem[];
  mismatches: ForecastSubtotalVerificationItem[];
  matchedCount: number;
}

export type ProductMatchMethod = 'code' | 'description' | 'none';

export interface ForecastProductMatch {
  matched: boolean;
  matchMethod: ProductMatchMethod;
  product: ProductItem | null;
  pieceWeightKg: number | null;
  unitsPerCarton: number | null;
  hasMissingSpec: boolean;
}

export interface CartonsBreakdown {
  cartons: number;
  remainderPieces: number;
  formatted: string;
}

export type RouteMatchMethod = 'id' | 'phone' | 'name' | 'none';

export type ForecastCustomerChannel = 'مفرد' | 'جملة' | 'unknown';

export interface ForecastRouteMatch {
  matched: boolean;
  matchMethod: RouteMatchMethod;
  route: RouteItem | null;
  resolvedCustomerType: ForecastCustomerChannel;
  delegateName: string;
  delegateCode: string;
  extractedPhones: string[];
  normalizedShopName: string;
  ambiguousReason?: string;
  ambiguousDelegates?: string[];
}

export interface ForecastImportMetadataDoc {
  fileName: string;
  ownerUid: string;
  ownerEmail: string;
  uploadedAt: string;
  rowCount: number;
  chunkCount: number;
  subtotalCount: number;
  subtotalsJson?: string;
  grandTotalJson?: string;
  minDate?: string;
  maxDate?: string;
}

export interface ForecastImportChunkDoc {
  index: number;
  ownerUid: string;
  rowCount: number;
  payloadJson: string;
  updatedAt: string;
}

export interface EnrichedForecastRow extends ForecastRow {
  shopDisplayName: string;
  extractedPhones: string[];
  routeMatch: ForecastRouteMatch;
  productMatch: ForecastProductMatch;
}

export interface ForecastMaterialGroup {
  key: string;
  materialCode: string;
  materialDescription: string;
  uom: string;
  productMatch: ForecastProductMatch;
  rows: EnrichedForecastRow[];
  totalQuantity: number;
  totalAmount: number;
  totalNetWeight: number;
  cartonsBreakdown: CartonsBreakdown | null;
  repCount: number;
  shopCount: number;
}

export interface ForecastProductChannelSummaryRow {
  key: string;
  materialCode: string;
  materialDescription: string;
  unitsPerCarton: number | null;
  retailWeightKg: number;
  retailQuantity: number;
  retailCartons: CartonsBreakdown | null;
  wholesaleWeightKg: number;
  wholesaleQuantity: number;
  wholesaleCartons: CartonsBreakdown | null;
  unclassifiedWeightKg: number;
  unclassifiedQuantity: number;
  unclassifiedCartons: CartonsBreakdown | null;
  totalWeightKg: number;
  totalQuantity: number;
  totalCartons: CartonsBreakdown | null;
}

export interface ForecastProductChannelSummaryResult {
  rows: ForecastProductChannelSummaryRow[];
  totals: {
    retailWeightKg: number;
    retailQuantity: number;
    wholesaleWeightKg: number;
    wholesaleQuantity: number;
    unclassifiedWeightKg: number;
    unclassifiedQuantity: number;
    totalWeightKg: number;
    totalQuantity: number;
  };
}

export interface UnmatchedShopSummary {
  key: string;
  customerCode: string;
  customerName: string;
  shopDisplayName: string;
  extractedPhones: string[];
  rowCount: number;
  totalAmount: number;
  totalNetWeight: number;
  totalQuantity: number;
  ambiguousReason?: string;
  ambiguousDelegates?: string[];
}

export interface MissingProductSummary {
  key: string;
  materialCode: string;
  materialDescription: string;
  reason: 'missing' | 'missing_specs';
  rowCount: number;
  totalQuantity: number;
  totalAmount: number;
  totalNetWeight: number;
}

// ---------------------------------------------------------------------------
// Text, digit, phone, date, and numeric normalization helpers
// ---------------------------------------------------------------------------

const ARABIC_DIGIT_MAP: Record<string, string> = {
  '٠': '0',
  '١': '1',
  '٢': '2',
  '٣': '3',
  '٤': '4',
  '٥': '5',
  '٦': '6',
  '٧': '7',
  '٨': '8',
  '٩': '9',
  '۰': '0',
  '۱': '1',
  '۲': '2',
  '۳': '3',
  '۴': '4',
  '۵': '5',
  '۶': '6',
  '۷': '7',
  '۸': '8',
  '۹': '9',
};

export function toAsciiDigits(input: string): string {
  return String(input ?? '').replace(/[٠-٩۰-۹]/g, (ch) => ARABIC_DIGIT_MAP[ch] ?? ch);
}

export function cleanCode(raw: unknown): string {
  if (raw === null || raw === undefined) return '';
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return Number.isInteger(raw) ? String(raw) : String(raw).trim();
  }
  const str = toAsciiDigits(String(raw)).trim();
  if (!str) return '';
  // Remove trailing ".0" / ".00" from Excel numeric imports
  return str.replace(/\.0+$/, '').trim();
}

export function normalizeArabicText(raw: unknown): string {
  if (raw === null || raw === undefined) return '';
  return toAsciiDigits(String(raw))
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '') // diacritics & tatweel
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/[ىی]/g, 'ي')
    .replace(/[ة]/g, 'ه')
    .replace(/[ک]/g, 'ك')
    .replace(/[گ]/g, 'ك')
    .replace(/[ؤ]/g, 'و')
    .replace(/[ئ]/g, 'ي')
    .replace(/[.,،؛:;()[\]{}<>'"`~!?/\\|_—–-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

export function normalizeNumber(raw: unknown): number {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? raw : 0;
  }
  if (raw === null || raw === undefined) return 0;
  let str = toAsciiDigits(String(raw))
    .replace(/\u00A0/g, ' ')
    .replace(/٬/g, ',')
    .replace(/٫/g, '.')
    .trim();
  if (!str) return 0;

  let isNegative = false;
  if (/^\(.*\)$/.test(str)) {
    isNegative = true;
    str = str.slice(1, -1).trim();
  }
  str = str.replace(/[^\d.,-]/g, '');
  if (!str) return 0;

  const lastComma = str.lastIndexOf(',');
  const lastDot = str.lastIndexOf('.');
  if (lastComma > -1 && lastDot > -1) {
    if (lastComma > lastDot) {
      // European format: 1.234,56
      str = str.replace(/\./g, '').replace(',', '.');
    } else {
      // Standard SAP/US format: 16,275.000
      str = str.replace(/,/g, '');
    }
  } else if (lastComma > -1) {
    // Only commas: check if thousands separator (3 digits after single comma) or decimal
    const parts = str.split(',');
    if (parts.length === 2 && parts[1].length !== 3) {
      str = parts[0] + '.' + parts[1];
    } else {
      str = str.replace(/,/g, '');
    }
  }

  const parsed = Number(str);
  if (!Number.isFinite(parsed)) return 0;
  return isNegative ? -parsed : parsed;
}

export function hasNumericValue(raw: unknown): boolean {
  if (typeof raw === 'number') return Number.isFinite(raw);
  if (raw === null || raw === undefined) return false;
  const cleaned = toAsciiDigits(String(raw)).trim();
  return /\d/.test(cleaned);
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function isValidYmd(y: number, m: number, d: number): boolean {
  if (y < 1990 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export function parsePostingDate(raw: unknown): string {
  if (raw === null || raw === undefined || raw === '') return '';

  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 20000 && raw < 80000) {
    const parsed = XLSX.SSF.parse_date_code(raw);
    if (parsed && isValidYmd(parsed.y, parsed.m, parsed.d)) {
      return `${parsed.y}-${pad2(parsed.m)}-${pad2(parsed.d)}`;
    }
    return '';
  }

  if (raw instanceof Date && !Number.isNaN(raw.getTime())) {
    const y = raw.getFullYear();
    const m = raw.getMonth() + 1;
    const d = raw.getDate();
    return isValidYmd(y, m, d) ? `${y}-${pad2(m)}-${pad2(d)}` : '';
  }

  const str = toAsciiDigits(String(raw)).trim();
  if (!str) return '';

  // ISO / YYYY-MM-DD / YYYY/MM/DD / YYYY.MM.DD (with optional time suffix)
  const ymd = str.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T\s].*)?$/);
  if (ymd) {
    const y = Number(ymd[1]);
    const m = Number(ymd[2]);
    const d = Number(ymd[3]);
    return isValidYmd(y, m, d) ? `${y}-${pad2(m)}-${pad2(d)}` : '';
  }

  // DD/MM/YYYY or DD-MM-YYYY or DD.MM.YYYY
  const dmy = str.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})(?:[T\s].*)?$/);
  if (dmy) {
    const a = Number(dmy[1]);
    const b = Number(dmy[2]);
    const y = Number(dmy[3]);
    // Prefer DD/MM/YYYY unless second segment > 12 (MM/DD/YYYY)
    if (a <= 31 && b <= 12 && isValidYmd(y, b, a)) {
      return `${y}-${pad2(b)}-${pad2(a)}`;
    }
    if (b <= 31 && a <= 12 && isValidYmd(y, a, b)) {
      return `${y}-${pad2(a)}-${pad2(b)}`;
    }
    return '';
  }

  // Numeric string representing Excel serial date
  if (/^\d{5}(?:\.\d+)?$/.test(str)) {
    const serial = Number(str);
    const parsed = XLSX.SSF.parse_date_code(serial);
    if (parsed && isValidYmd(parsed.y, parsed.m, parsed.d)) {
      return `${parsed.y}-${pad2(parsed.m)}-${pad2(parsed.d)}`;
    }
  }

  return '';
}

export function normalizeIraqiPhone(raw: unknown): string {
  if (raw === null || raw === undefined) return '';
  let digits = toAsciiDigits(String(raw)).replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('00964')) digits = digits.slice(5);
  else if (digits.startsWith('964')) digits = digits.slice(3);
  digits = digits.replace(/^0+/, '');
  if (digits.length < 7) return '';
  return digits;
}

export function extractPhonesFromText(raw: string): string[] {
  const ascii = toAsciiDigits(String(raw ?? ''));
  const matches = ascii.match(/(?:\+?964|00964)?\s*0?7\d(?:[\s-]?\d){8}\b|\b\d{8,15}\b/g);
  if (!matches) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const m of matches) {
    const norm = normalizeIraqiPhone(m);
    if (norm && norm.length >= 9 && !seen.has(norm)) {
      seen.add(norm);
      out.push(norm);
    }
  }
  return out;
}

export function stripPhoneFromShopName(raw: string): string {
  const ascii = toAsciiDigits(String(raw ?? ''));
  const withoutPhones = ascii
    .replace(/(?:\+?964|00964)?\s*0?7\d(?:[\s-]?\d){8}\b/g, ' ')
    .replace(/\b\d{8,15}\b/g, ' ');
  return withoutPhones
    .replace(/[-–—|/\\:]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function formatForecastAmount(value: number): string {
  const num = Number.isFinite(value) ? value : 0;
  return num.toLocaleString('en-US', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 3,
  });
}

export function formatForecastWeight(value: number): string {
  const num = Number.isFinite(value) ? value : 0;
  return num.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 3,
  });
}

export function formatForecastQty(value: number): string {
  const num = Number.isFinite(value) ? value : 0;
  return num.toLocaleString('en-US', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 3,
  });
}

export function computeCartonsBreakdown(
  quantity: number,
  unitsPerCarton: number | null | undefined
): CartonsBreakdown | null {
  if (!unitsPerCarton || !Number.isFinite(unitsPerCarton) || unitsPerCarton <= 0) {
    return null;
  }
  const safeQty = Number.isFinite(quantity) ? quantity : 0;
  const sign = safeQty < 0 ? -1 : 1;
  const absQty = Math.abs(safeQty);
  const cartons = Math.floor(absQty / unitsPerCarton);
  const remainderPieces = Math.round((absQty - cartons * unitsPerCarton) * 1000) / 1000;
  const signedCartons = sign * cartons;
  const signedRemainder = sign * remainderPieces;

  let formatted = '';
  if (cartons > 0 && remainderPieces > 0) {
    formatted = `${signedCartons} كارتون و ${formatForecastQty(Math.abs(signedRemainder))} قطعة`;
  } else if (cartons > 0) {
    formatted = `${signedCartons} كارتون`;
  } else if (remainderPieces > 0) {
    formatted = `${formatForecastQty(signedRemainder)} قطعة`;
  } else {
    formatted = '0 كارتون';
  }

  return {
    cartons: signedCartons,
    remainderPieces: signedRemainder,
    formatted,
  };
}

// ---------------------------------------------------------------------------
// Excel Reading & Auto Column Mapping
// ---------------------------------------------------------------------------

export function createEmptyColumnMapping(): ForecastColumnMapping {
  return {
    customerCode: -1,
    customerName: -1,
    materialCode: -1,
    materialDescription: -1,
    quantity: -1,
    uom: -1,
    amount: -1,
    postingDate: -1,
    netWeight: -1,
  };
}

export function autoDetectColumnMapping(headerRow: unknown[]): ForecastColumnMapping {
  const mapping = createEmptyColumnMapping();
  const normalizedHeaders = headerRow.map((cell) =>
    toAsciiDigits(String(cell ?? ''))
      .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase()
  );
  const usedCols = new Set<number>();

  for (const field of FORECAST_FIELD_META) {
    let bestCol = -1;
    for (const pattern of field.headerPatterns) {
      const idx = normalizedHeaders.findIndex((h, colIdx) => h && !usedCols.has(colIdx) && pattern.test(h));
      if (idx !== -1) {
        bestCol = idx;
        break;
      }
    }
    if (bestCol !== -1) {
      mapping[field.key] = bestCol;
      usedCols.add(bestCol);
    }
  }

  return mapping;
}

function detectHeaderRowIndex(rows: unknown[][]): number {
  const scanLimit = Math.min(rows.length, 20);
  let bestRow = 0;
  let bestScore = -1;

  for (let i = 0; i < scanLimit; i++) {
    const row = rows[i] || [];
    const mapping = autoDetectColumnMapping(row);
    const matchedCount = Object.values(mapping).filter((idx) => idx >= 0).length;
    if (matchedCount > bestScore) {
      bestScore = matchedCount;
      bestRow = i;
    }
  }

  return bestRow;
}

export function readForecastWorkbookFromBuffer(
  buffer: ArrayBuffer,
  fileName: string,
  preferredSheetName?: string
): ForecastRawWorkbook {
  const workbook = XLSX.read(buffer, { type: 'array', cellDates: false, raw: true });
  const sheetNames = workbook.SheetNames || [];
  if (sheetNames.length === 0) {
    throw new Error('ملف الإكسل لا يحتوي على أي أوراق عمل.');
  }
  const sheetName =
    preferredSheetName && sheetNames.includes(preferredSheetName)
      ? preferredSheetName
      : sheetNames[0];
  const sheet = workbook.Sheets[sheetName];
  const rawRows = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
    header: 1,
    defval: '',
    raw: true,
    blankrows: true,
  });

  const suggestedHeaderRowIndex = detectHeaderRowIndex(rawRows);
  const headerRow = rawRows[suggestedHeaderRowIndex] || [];
  const suggestedMapping = autoDetectColumnMapping(headerRow);

  return {
    fileName,
    sheetName,
    sheetNames,
    rows: rawRows,
    suggestedHeaderRowIndex,
    suggestedMapping,
  };
}

export async function readForecastWorkbook(file: File): Promise<ForecastRawWorkbook> {
  const buffer = await file.arrayBuffer();
  return readForecastWorkbookFromBuffer(buffer, file.name);
}

// ---------------------------------------------------------------------------
// Parsing rows, skipping yellow subtotals / grand total / empty rows
// ---------------------------------------------------------------------------

const GRAND_TOTAL_REGEX = /^(?:grand\s*total|overall\s*result|total|totals|sum|result|المجموع(?:\s*الكلي)?|الاجمالي|الإجمالي|اجمالي|إجمالي|النتيجه|النتيجة)$/i;

function isGrandTotalLabel(text: string): boolean {
  const trimmed = text.replace(/\s+/g, ' ').trim();
  if (!trimmed) return false;
  if (GRAND_TOTAL_REGEX.test(trimmed)) return true;
  if (/\bgrand\s*total\b|\boverall\s*result\b|المجموع\s*الكلي|الإجمالي\s*العام|الاجمالي\s*العام/i.test(trimmed)) {
    return true;
  }
  return false;
}

function getCell(row: unknown[], colIdx: number): unknown {
  if (colIdx < 0 || colIdx >= row.length) return '';
  return row[colIdx];
}

export function parseForecastSheet(
  rawRows: unknown[][],
  headerRowIndex: number,
  mapping: ForecastColumnMapping
): ForecastParseResult {
  const rows: ForecastRow[] = [];
  const subtotals: ForecastSubtotalRow[] = [];
  let grandTotal: ForecastGrandTotalRow | null = null;
  let skippedEmptyCount = 0;
  let invalidDateCount = 0;
  const invalidDateRows: number[] = [];
  let minDate = '';
  let maxDate = '';

  const mappedCols = Object.values(mapping).filter((c) => c >= 0);

  for (let i = headerRowIndex + 1; i < rawRows.length; i++) {
    const rawRow = rawRows[i];
    const excelRowNumber = i + 1;

    if (!rawRow || rawRow.length === 0) {
      skippedEmptyCount++;
      continue;
    }

    // Check if mapped columns are completely empty
    const hasAnyMappedContent = mappedCols.some((c) => {
      const val = rawRow[c];
      return val !== null && val !== undefined && String(val).trim() !== '';
    });
    if (!hasAnyMappedContent) {
      skippedEmptyCount++;
      continue;
    }

    const customerCode = cleanCode(getCell(rawRow, mapping.customerCode));
    const customerName = toAsciiDigits(String(getCell(rawRow, mapping.customerName) ?? '')).trim();
    const materialCode = cleanCode(getCell(rawRow, mapping.materialCode));
    const materialDescription = String(getCell(rawRow, mapping.materialDescription) ?? '')
      .replace(/\s+/g, ' ')
      .trim();
    const uom = String(getCell(rawRow, mapping.uom) ?? '').trim();
    const rawDate = getCell(rawRow, mapping.postingDate);
    const hasRawDate = rawDate !== null && rawDate !== undefined && String(rawDate).trim() !== '';
    const postingDate = parsePostingDate(rawDate);

    const rawQty = getCell(rawRow, mapping.quantity);
    const rawAmount = getCell(rawRow, mapping.amount);
    const rawWeight = getCell(rawRow, mapping.netWeight);

    const quantity = normalizeNumber(rawQty);
    const amount = normalizeNumber(rawAmount);
    const netWeight = normalizeNumber(rawWeight);

    const hasNumbers =
      hasNumericValue(rawQty) || hasNumericValue(rawAmount) || hasNumericValue(rawWeight);

    // Subtotal / Grand Total detection:
    // Yellow subtotal rows in SAP exports have NO Customer, NO Material code, NO Posting Date.
    const noIdentityCols = !customerCode && !materialCode && !hasRawDate;

    if (noIdentityCols) {
      if (
        isGrandTotalLabel(materialDescription) ||
        isGrandTotalLabel(customerName) ||
        (!materialDescription && !customerName && hasNumbers)
      ) {
        if (hasNumbers) {
          grandTotal = {
            rowNumber: excelRowNumber,
            label: materialDescription || customerName || 'الإجمالي الكلي',
            quantity,
            amount,
            netWeight,
          };
        }
        continue;
      }

      if (materialDescription && hasNumbers) {
        subtotals.push({
          rowNumber: excelRowNumber,
          materialDescription,
          quantity,
          uom,
          amount,
          netWeight,
        });
        continue;
      }

      // Skip stray decorative/empty rows with no identifying data
      skippedEmptyCount++;
      continue;
    }

    // Check if it's a grand total row that put a label into customerCode/materialCode
    if (
      (isGrandTotalLabel(customerCode) ||
        isGrandTotalLabel(materialCode) ||
        isGrandTotalLabel(materialDescription)) &&
      !postingDate
    ) {
      if (hasNumbers) {
        grandTotal = {
          rowNumber: excelRowNumber,
          label: materialDescription || customerName || customerCode || 'الإجمالي الكلي',
          quantity,
          amount,
          netWeight,
        };
      }
      continue;
    }

    if (!postingDate) {
      invalidDateCount++;
      invalidDateRows.push(excelRowNumber);
    } else {
      if (!minDate || postingDate < minDate) minDate = postingDate;
      if (!maxDate || postingDate > maxDate) maxDate = postingDate;
    }

    rows.push({
      rowNumber: excelRowNumber,
      customerCode,
      customerName,
      materialCode,
      materialDescription,
      quantity,
      uom,
      amount,
      postingDate,
      netWeight,
    });
  }

  return {
    rows,
    subtotals,
    grandTotal,
    skippedEmptyCount,
    invalidDateCount,
    invalidDateRows,
    minDate,
    maxDate,
  };
}

// ---------------------------------------------------------------------------
// Subtotal & Grand Total Verification (used only to verify totals)
// ---------------------------------------------------------------------------

const VERIFY_TOLERANCE = 0.01;

export function verifySubtotals(
  rows: ForecastRow[],
  subtotals: ForecastSubtotalRow[],
  grandTotal: ForecastGrandTotalRow | null
): ForecastSubtotalVerificationResult {
  const byDesc = new Map<string, { qty: number; amount: number; weight: number; count: number }>();

  let overallQty = 0;
  let overallAmount = 0;
  let overallWeight = 0;

  for (const r of rows) {
    overallQty += r.quantity;
    overallAmount += r.amount;
    overallWeight += r.netWeight;

    const key = normalizeArabicText(r.materialDescription);
    const prev = byDesc.get(key) || { qty: 0, amount: 0, weight: 0, count: 0 };
    prev.qty += r.quantity;
    prev.amount += r.amount;
    prev.weight += r.netWeight;
    prev.count += 1;
    byDesc.set(key, prev);
  }

  const items: ForecastSubtotalVerificationItem[] = [];

  for (const st of subtotals) {
    const key = normalizeArabicText(st.materialDescription);
    const actual = byDesc.get(key) || { qty: 0, amount: 0, weight: 0, count: 0 };
    const diffQuantity = Math.round((actual.qty - st.quantity) * 1000) / 1000;
    const diffAmount = Math.round((actual.amount - st.amount) * 1000) / 1000;
    const diffWeight = Math.round((actual.weight - st.netWeight) * 1000) / 1000;
    const isMatch =
      Math.abs(diffQuantity) <= VERIFY_TOLERANCE &&
      Math.abs(diffAmount) <= VERIFY_TOLERANCE &&
      Math.abs(diffWeight) <= VERIFY_TOLERANCE;

    items.push({
      kind: 'subtotal',
      rowNumber: st.rowNumber,
      label: st.materialDescription,
      expectedQuantity: st.quantity,
      actualQuantity: Math.round(actual.qty * 1000) / 1000,
      diffQuantity,
      expectedAmount: st.amount,
      actualAmount: Math.round(actual.amount * 1000) / 1000,
      diffAmount,
      expectedWeight: st.netWeight,
      actualWeight: Math.round(actual.weight * 1000) / 1000,
      diffWeight,
      matchedRowCount: actual.count,
      isMatch,
    });
  }

  if (grandTotal) {
    const diffQuantity = Math.round((overallQty - grandTotal.quantity) * 1000) / 1000;
    const diffAmount = Math.round((overallAmount - grandTotal.amount) * 1000) / 1000;
    const diffWeight = Math.round((overallWeight - grandTotal.netWeight) * 1000) / 1000;
    const isMatch =
      Math.abs(diffQuantity) <= VERIFY_TOLERANCE &&
      Math.abs(diffAmount) <= VERIFY_TOLERANCE &&
      Math.abs(diffWeight) <= VERIFY_TOLERANCE;

    items.push({
      kind: 'grand_total',
      rowNumber: grandTotal.rowNumber,
      label: grandTotal.label || 'الإجمالي الكلي',
      expectedQuantity: grandTotal.quantity,
      actualQuantity: Math.round(overallQty * 1000) / 1000,
      diffQuantity,
      expectedAmount: grandTotal.amount,
      actualAmount: Math.round(overallAmount * 1000) / 1000,
      diffAmount,
      expectedWeight: grandTotal.netWeight,
      actualWeight: Math.round(overallWeight * 1000) / 1000,
      diffWeight,
      matchedRowCount: rows.length,
      isMatch,
    });
  }

  const mismatches = items.filter((i) => !i.isMatch);
  return {
    items,
    mismatches,
    matchedCount: items.length - mismatches.length,
  };
}

// ---------------------------------------------------------------------------
// Product Lookup Index (by Material code first, then normalized Description)
// ---------------------------------------------------------------------------

export interface ProductLookupIndex {
  byCode: Map<string, ProductItem>;
  byCodeNoZeros: Map<string, ProductItem>;
  byDesc: Map<string, ProductItem>;
}

export function buildProductLookupIndex(productsList: ProductItem[]): ProductLookupIndex {
  const byCode = new Map<string, ProductItem>();
  const byCodeNoZeros = new Map<string, ProductItem>();
  const byDesc = new Map<string, ProductItem>();

  for (const p of productsList) {
    const code = cleanCode(p.productCode).toUpperCase();
    if (code) {
      if (!byCode.has(code)) {
        byCode.set(code, p);
      }
      const noZeros = code.replace(/^0+/, '');
      if (noZeros && !byCodeNoZeros.has(noZeros)) {
        byCodeNoZeros.set(noZeros, p);
      }
    }
    const desc = normalizeArabicText(p.productName);
    if (desc && !byDesc.has(desc)) {
      byDesc.set(desc, p);
    }
  }

  return { byCode, byCodeNoZeros, byDesc };
}

export function matchForecastProduct(
  materialCode: string,
  materialDescription: string,
  index: ProductLookupIndex
): ForecastProductMatch {
  const code = cleanCode(materialCode).toUpperCase();
  const codeNoZeros = code.replace(/^0+/, '');
  let product: ProductItem | undefined;
  let matchMethod: ProductMatchMethod = 'none';

  if (code && index.byCode.has(code)) {
    product = index.byCode.get(code);
    matchMethod = 'code';
  } else if (codeNoZeros && index.byCodeNoZeros.has(codeNoZeros)) {
    product = index.byCodeNoZeros.get(codeNoZeros);
    matchMethod = 'code';
  } else {
    const desc = normalizeArabicText(materialDescription);
    if (desc && index.byDesc.has(desc)) {
      product = index.byDesc.get(desc);
      matchMethod = 'description';
    }
  }

  if (!product) {
    return {
      matched: false,
      matchMethod: 'none',
      product: null,
      pieceWeightKg: null,
      unitsPerCarton: null,
      hasMissingSpec: true,
    };
  }

  const pieceWeightKg =
    Number.isFinite(Number(product.pieceWeightKg)) && Number(product.pieceWeightKg) > 0
      ? Number(product.pieceWeightKg)
      : null;
  const unitsPerCarton =
    Number.isFinite(Number(product.unitsPerCarton)) && Number(product.unitsPerCarton) > 0
      ? Number(product.unitsPerCarton)
      : null;

  return {
    matched: true,
    matchMethod,
    product,
    pieceWeightKg,
    unitsPerCarton,
    hasMissingSpec: pieceWeightKg === null || unitsPerCarton === null,
  };
}

// ---------------------------------------------------------------------------
// Route Lookup Index (Customer ID -> Phone in Name -> Normalized Shop Name)
// Never guesses across conflicting reps.
// ---------------------------------------------------------------------------

export interface RouteLookupIndex {
  byCode: Map<string, RouteItem[]>;
  byPhone: Map<string, RouteItem[]>;
  byName: Map<string, RouteItem[]>;
}

function pushMap<T>(map: Map<string, T[]>, key: string, item: T): void {
  if (!key) return;
  const list = map.get(key);
  if (list) list.push(item);
  else map.set(key, [item]);
}

export function buildRouteLookupIndex(routes: RouteItem[]): RouteLookupIndex {
  const byCode = new Map<string, RouteItem[]>();
  const byPhone = new Map<string, RouteItem[]>();
  const byName = new Map<string, RouteItem[]>();

  for (const r of routes) {
    const code = cleanCode(r.customerCode);
    if (code) pushMap(byCode, code, r);

    const phonesFromField = extractPhonesFromText(r.customerPhone || '');
    const directPhone = normalizeIraqiPhone(r.customerPhone || '');
    const phoneSet = new Set<string>(phonesFromField);
    if (directPhone && directPhone.length >= 9) phoneSet.add(directPhone);
    for (const p of extractPhonesFromText(r.customerName || '')) {
      phoneSet.add(p);
    }
    for (const p of phoneSet) {
      pushMap(byPhone, p, r);
    }

    const strippedName = normalizeArabicText(stripPhoneFromShopName(r.customerName || ''));
    if (strippedName) pushMap(byName, strippedName, r);
  }

  return { byCode, byPhone, byName };
}

function resolveUniqueDelegate(
  candidates: RouteItem[] | undefined
): { route: RouteItem } | { ambiguousDelegates: string[] } | null {
  if (!candidates || candidates.length === 0) return null;
  const delegates = new Set<string>();
  for (const c of candidates) {
    const repName = (c.delegateName || '').trim();
    if (repName) delegates.add(repName);
  }
  if (delegates.size === 1) {
    const firstWithRep = candidates.find((c) => (c.delegateName || '').trim()) || candidates[0];
    return { route: firstWithRep };
  }
  if (delegates.size > 1) {
    return { ambiguousDelegates: Array.from(delegates) };
  }
  return null;
}

function inferRouteCustomerType(
  candidates: RouteItem[] | undefined
): ForecastCustomerChannel {
  if (!candidates || candidates.length === 0) return 'unknown';
  const types = new Set<'مفرد' | 'جملة'>();
  for (const c of candidates) {
    const raw = String(c.customerType || '').trim();
    const low = raw.toLowerCase();
    if (raw === 'جملة' || low === 'b2b' || low === 'wholesale') {
      types.add('جملة');
    } else {
      types.add('مفرد');
    }
  }
  return types.size === 1 ? Array.from(types)[0] : 'unknown';
}

export function matchForecastRoute(
  customerCode: string,
  customerName: string,
  index: RouteLookupIndex
): ForecastRouteMatch {
  const code = cleanCode(customerCode);
  const extractedPhones = extractPhonesFromText(customerName);
  const strippedShop = stripPhoneFromShopName(customerName);
  const normalizedShopName = normalizeArabicText(strippedShop);

  // 1) Customer ID match first
  if (code) {
    const candidates = index.byCode.get(code);
    const res = resolveUniqueDelegate(candidates);
    const resolvedType = inferRouteCustomerType(candidates);
    if (res && 'route' in res) {
      return {
        matched: true,
        matchMethod: 'id',
        route: res.route,
        resolvedCustomerType: res.route.customerType === 'جملة' ? 'جملة' : 'مفرد',
        delegateName: res.route.delegateName.trim(),
        delegateCode: (res.route.delegateCode || '').trim(),
        extractedPhones,
        normalizedShopName,
      };
    }
    if (res && 'ambiguousDelegates' in res) {
      return {
        matched: false,
        matchMethod: 'none',
        route: null,
        resolvedCustomerType: resolvedType,
        delegateName: '',
        delegateCode: '',
        extractedPhones,
        normalizedShopName,
        ambiguousReason: 'كود العميل مرتبط بأكثر من مندوب في خط السير',
        ambiguousDelegates: res.ambiguousDelegates,
      };
    }
  }

  // 2) Phone number extracted from Customer Name
  if (extractedPhones.length > 0) {
    const phoneCandidates: RouteItem[] = [];
    for (const phone of extractedPhones) {
      const hits = index.byPhone.get(phone);
      if (hits) phoneCandidates.push(...hits);
    }
    const res = resolveUniqueDelegate(phoneCandidates);
    const resolvedType = inferRouteCustomerType(phoneCandidates);
    if (res && 'route' in res) {
      return {
        matched: true,
        matchMethod: 'phone',
        route: res.route,
        resolvedCustomerType: res.route.customerType === 'جملة' ? 'جملة' : 'مفرد',
        delegateName: res.route.delegateName.trim(),
        delegateCode: (res.route.delegateCode || '').trim(),
        extractedPhones,
        normalizedShopName,
      };
    }
    if (res && 'ambiguousDelegates' in res) {
      return {
        matched: false,
        matchMethod: 'none',
        route: null,
        resolvedCustomerType: resolvedType,
        delegateName: '',
        delegateCode: '',
        extractedPhones,
        normalizedShopName,
        ambiguousReason: 'رقم الهاتف مرتبط بأكثر من مندوب في خط السير',
        ambiguousDelegates: res.ambiguousDelegates,
      };
    }
  }

  // 3) Normalized shop name (without phone)
  if (normalizedShopName) {
    const nameCandidates = index.byName.get(normalizedShopName);
    const res = resolveUniqueDelegate(nameCandidates);
    const resolvedType = inferRouteCustomerType(nameCandidates);
    if (res && 'route' in res) {
      return {
        matched: true,
        matchMethod: 'name',
        route: res.route,
        resolvedCustomerType: res.route.customerType === 'جملة' ? 'جملة' : 'مفرد',
        delegateName: res.route.delegateName.trim(),
        delegateCode: (res.route.delegateCode || '').trim(),
        extractedPhones,
        normalizedShopName,
      };
    }
    if (res && 'ambiguousDelegates' in res) {
      return {
        matched: false,
        matchMethod: 'none',
        route: null,
        resolvedCustomerType: resolvedType,
        delegateName: '',
        delegateCode: '',
        extractedPhones,
        normalizedShopName,
        ambiguousReason: 'اسم المحل متكرر لأكثر من مندوب في خط السير',
        ambiguousDelegates: res.ambiguousDelegates,
      };
    }
  }

  return {
    matched: false,
    matchMethod: 'none',
    route: null,
    resolvedCustomerType: 'unknown',
    delegateName: '',
    delegateCode: '',
    extractedPhones,
    normalizedShopName,
  };
}

// ---------------------------------------------------------------------------
// Enrichment, Filtering, and Grouping
// ---------------------------------------------------------------------------

export function enrichForecastRows(
  rows: ForecastRow[],
  productsList: ProductItem[],
  routes: RouteItem[]
): EnrichedForecastRow[] {
  const productIndex = buildProductLookupIndex(productsList);
  const routeIndex = buildRouteLookupIndex(routes);

  return rows.map((row) => ({
    ...row,
    shopDisplayName: stripPhoneFromShopName(row.customerName) || row.customerName || row.customerCode || '—',
    extractedPhones: extractPhonesFromText(row.customerName),
    routeMatch: matchForecastRoute(row.customerCode, row.customerName, routeIndex),
    productMatch: matchForecastProduct(row.materialCode, row.materialDescription, productIndex),
  }));
}

export function filterEnrichedForecastRows(
  rows: EnrichedForecastRow[],
  options: {
    dateMode: 'all' | 'single' | 'range';
    singleDate?: string;
    startDate?: string;
    endDate?: string;
    delegateFilter?: string; // '' = all, '__unmatched__' = unmatched only
    materialFilter?: string; // '' = all, key = materialCode || normalized description
  }
): EnrichedForecastRow[] {
  return rows.filter((row) => {
    if (options.dateMode === 'single' && options.singleDate) {
      if (row.postingDate !== options.singleDate) return false;
    } else if (options.dateMode === 'range') {
      if (options.startDate && (!row.postingDate || row.postingDate < options.startDate)) return false;
      if (options.endDate && (!row.postingDate || row.postingDate > options.endDate)) return false;
    }

    if (options.delegateFilter) {
      if (options.delegateFilter === '__unmatched__') {
        if (row.routeMatch.matched) return false;
      } else if (row.routeMatch.delegateName !== options.delegateFilter) {
        return false;
      }
    }

    if (options.materialFilter) {
      const matKey = getMaterialKey(row);
      if (matKey !== options.materialFilter) return false;
    }

    return true;
  });
}

export function getMaterialKey(row: Pick<ForecastRow, 'materialCode' | 'materialDescription'>): string {
  return cleanCode(row.materialCode) || `desc:${normalizeArabicText(row.materialDescription)}`;
}

export function groupForecastByMaterial(rows: EnrichedForecastRow[]): {
  groups: ForecastMaterialGroup[];
  totals: { quantity: number; amount: number; netWeight: number };
  unmatchedShops: UnmatchedShopSummary[];
  missingProducts: MissingProductSummary[];
} {
  const groupMap = new Map<string, ForecastMaterialGroup>();
  const unmatchedMap = new Map<string, UnmatchedShopSummary>();
  const missingMap = new Map<string, MissingProductSummary>();

  let overallQty = 0;
  let overallAmount = 0;
  let overallWeight = 0;

  for (const row of rows) {
    overallQty += row.quantity;
    overallAmount += row.amount;
    overallWeight += row.netWeight;

    const matKey = getMaterialKey(row);
    let group = groupMap.get(matKey);
    if (!group) {
      group = {
        key: matKey,
        materialCode: row.materialCode,
        materialDescription: row.materialDescription || row.materialCode,
        uom: row.uom || 'PC',
        productMatch: row.productMatch,
        rows: [],
        totalQuantity: 0,
        totalAmount: 0,
        totalNetWeight: 0,
        cartonsBreakdown: null,
        repCount: 0,
        shopCount: 0,
      };
      groupMap.set(matKey, group);
    }

    group.rows.push(row);
    group.totalQuantity += row.quantity;
    group.totalAmount += row.amount;
    group.totalNetWeight += row.netWeight;

    if (!row.routeMatch.matched) {
      const shopKey = cleanCode(row.customerCode) || `name:${normalizeArabicText(row.customerName)}`;
      let shopSummary = unmatchedMap.get(shopKey);
      if (!shopSummary) {
        shopSummary = {
          key: shopKey,
          customerCode: row.customerCode,
          customerName: row.customerName,
          shopDisplayName: row.shopDisplayName,
          extractedPhones: row.extractedPhones,
          rowCount: 0,
          totalAmount: 0,
          totalNetWeight: 0,
          totalQuantity: 0,
          ambiguousReason: row.routeMatch.ambiguousReason,
          ambiguousDelegates: row.routeMatch.ambiguousDelegates,
        };
        unmatchedMap.set(shopKey, shopSummary);
      }
      shopSummary.rowCount += 1;
      shopSummary.totalAmount += row.amount;
      shopSummary.totalNetWeight += row.netWeight;
      shopSummary.totalQuantity += row.quantity;
    }

    if (!row.productMatch.matched || row.productMatch.hasMissingSpec) {
      let mp = missingMap.get(matKey);
      if (!mp) {
        mp = {
          key: matKey,
          materialCode: row.materialCode,
          materialDescription: row.materialDescription || row.materialCode,
          reason: !row.productMatch.matched ? 'missing' : 'missing_specs',
          rowCount: 0,
          totalQuantity: 0,
          totalAmount: 0,
          totalNetWeight: 0,
        };
        missingMap.set(matKey, mp);
      }
      mp.rowCount += 1;
      mp.totalQuantity += row.quantity;
      mp.totalAmount += row.amount;
      mp.totalNetWeight += row.netWeight;
    }
  }

  const groups = Array.from(groupMap.values()).map((g) => {
    const reps = new Set<string>();
    const shops = new Set<string>();
    for (const r of g.rows) {
      if (r.routeMatch.matched) reps.add(r.routeMatch.delegateName);
      shops.add(cleanCode(r.customerCode) || normalizeArabicText(r.customerName));
    }
    g.repCount = reps.size;
    g.shopCount = shops.size;
    g.cartonsBreakdown = computeCartonsBreakdown(g.totalQuantity, g.productMatch.unitsPerCarton);
    g.rows.sort((a, b) => {
      const repA = a.routeMatch.matched ? a.routeMatch.delegateName : 'ي_غير_مطابق';
      const repB = b.routeMatch.matched ? b.routeMatch.delegateName : 'ي_غير_مطابق';
      const repCmp = repA.localeCompare(repB, 'ar');
      if (repCmp !== 0) return repCmp;
      return a.shopDisplayName.localeCompare(b.shopDisplayName, 'ar');
    });
    return g;
  });

  groups.sort((a, b) => b.totalAmount - a.totalAmount);

  const unmatchedShops = Array.from(unmatchedMap.values()).sort(
    (a, b) => b.totalAmount - a.totalAmount
  );
  const missingProducts = Array.from(missingMap.values()).sort(
    (a, b) => b.totalAmount - a.totalAmount
  );

  return {
    groups,
    totals: {
      quantity: Math.round(overallQty * 1000) / 1000,
      amount: Math.round(overallAmount * 1000) / 1000,
      netWeight: Math.round(overallWeight * 1000) / 1000,
    },
    unmatchedShops,
    missingProducts,
  };
}

export function summarizeForecastProductsByChannel(
  rows: EnrichedForecastRow[]
): ForecastProductChannelSummaryResult {
  const map = new Map<string, ForecastProductChannelSummaryRow>();

  let retailWeightTotal = 0;
  let retailQtyTotal = 0;
  let wholesaleWeightTotal = 0;
  let wholesaleQtyTotal = 0;
  let unclassifiedWeightTotal = 0;
  let unclassifiedQtyTotal = 0;

  for (const row of rows) {
    const matKey = getMaterialKey(row);
    const catalogName = row.productMatch.product?.productName?.trim() || '';
    const catalogCode = row.productMatch.product?.productCode?.trim() || '';
    let item = map.get(matKey);
    if (!item) {
      item = {
        key: matKey,
        materialCode: row.materialCode || catalogCode || '',
        materialDescription:
          catalogName ||
          row.materialDescription ||
          row.materialCode ||
          '—',
        unitsPerCarton: row.productMatch.unitsPerCarton,
        retailWeightKg: 0,
        retailQuantity: 0,
        retailCartons: null,
        wholesaleWeightKg: 0,
        wholesaleQuantity: 0,
        wholesaleCartons: null,
        unclassifiedWeightKg: 0,
        unclassifiedQuantity: 0,
        unclassifiedCartons: null,
        totalWeightKg: 0,
        totalQuantity: 0,
        totalCartons: null,
      };
      map.set(matKey, item);
    } else if (catalogName && item.materialDescription !== catalogName) {
      item.materialDescription = catalogName;
    }

    const channel = row.routeMatch.resolvedCustomerType;
    if (channel === 'مفرد') {
      item.retailWeightKg += row.netWeight;
      item.retailQuantity += row.quantity;
      retailWeightTotal += row.netWeight;
      retailQtyTotal += row.quantity;
    } else if (channel === 'جملة') {
      item.wholesaleWeightKg += row.netWeight;
      item.wholesaleQuantity += row.quantity;
      wholesaleWeightTotal += row.netWeight;
      wholesaleQtyTotal += row.quantity;
    } else {
      item.unclassifiedWeightKg += row.netWeight;
      item.unclassifiedQuantity += row.quantity;
      unclassifiedWeightTotal += row.netWeight;
      unclassifiedQtyTotal += row.quantity;
    }

    item.totalWeightKg += row.netWeight;
    item.totalQuantity += row.quantity;
  }

  const round3 = (n: number) => Math.round(n * 1000) / 1000;

  const summaryRows = Array.from(map.values())
    .map((item) => ({
      ...item,
      retailWeightKg: round3(item.retailWeightKg),
      retailQuantity: round3(item.retailQuantity),
      retailCartons: computeCartonsBreakdown(item.retailQuantity, item.unitsPerCarton),
      wholesaleWeightKg: round3(item.wholesaleWeightKg),
      wholesaleQuantity: round3(item.wholesaleQuantity),
      wholesaleCartons: computeCartonsBreakdown(item.wholesaleQuantity, item.unitsPerCarton),
      unclassifiedWeightKg: round3(item.unclassifiedWeightKg),
      unclassifiedQuantity: round3(item.unclassifiedQuantity),
      unclassifiedCartons: computeCartonsBreakdown(item.unclassifiedQuantity, item.unitsPerCarton),
      totalWeightKg: round3(item.totalWeightKg),
      totalQuantity: round3(item.totalQuantity),
      totalCartons: computeCartonsBreakdown(item.totalQuantity, item.unitsPerCarton),
    }))
    .sort((a, b) => b.totalWeightKg - a.totalWeightKg || b.totalQuantity - a.totalQuantity);

  return {
    rows: summaryRows,
    totals: {
      retailWeightKg: round3(retailWeightTotal),
      retailQuantity: round3(retailQtyTotal),
      wholesaleWeightKg: round3(wholesaleWeightTotal),
      wholesaleQuantity: round3(wholesaleQtyTotal),
      unclassifiedWeightKg: round3(unclassifiedWeightTotal),
      unclassifiedQuantity: round3(unclassifiedQtyTotal),
      totalWeightKg: round3(retailWeightTotal + wholesaleWeightTotal + unclassifiedWeightTotal),
      totalQuantity: round3(retailQtyTotal + wholesaleQtyTotal + unclassifiedQtyTotal),
    },
  };
}

// ---------------------------------------------------------------------------
// Firestore Chunk Serialization (matches firestore.rules limits verbatim)
// ---------------------------------------------------------------------------

const MAX_CHUNK_CHARS = 380000; // safe margin under 850,000 rule limit
const MAX_CHUNK_ROWS = 1500; // safe margin under 2,000 rule limit
const MAX_SUBTOTALS_JSON_CHARS = 390000; // safe margin under 400,000 rule limit
const MAX_GRAND_TOTAL_JSON_CHARS = 1900; // safe margin under 2,000 rule limit

export function buildForecastImportChunks(
  rows: ForecastRow[],
  ownerUid: string,
  updatedAtIso = new Date().toISOString()
): ForecastImportChunkDoc[] {
  const chunks: ForecastImportChunkDoc[] = [];
  let batch: ForecastRow[] = [];
  let currentChars = 2; // "[]"

  const flush = () => {
    if (batch.length === 0) return;
    const payloadJson = JSON.stringify(batch);
    chunks.push({
      index: chunks.length,
      ownerUid,
      rowCount: batch.length,
      payloadJson,
      updatedAt: updatedAtIso,
    });
    batch = [];
    currentChars = 2;
  };

  for (const row of rows) {
    const serialized = JSON.stringify(row);
    const addedLen = serialized.length + (batch.length > 0 ? 1 : 0);
    if (
      batch.length > 0 &&
      (currentChars + addedLen > MAX_CHUNK_CHARS || batch.length >= MAX_CHUNK_ROWS)
    ) {
      flush();
    }
    batch.push(row);
    currentChars += addedLen;
  }
  flush();

  return chunks;
}

export function buildForecastMetadataDoc(params: {
  fileName: string;
  ownerUid: string;
  ownerEmail: string;
  uploadedAt?: string;
  rows: ForecastRow[];
  chunkCount: number;
  subtotals: ForecastSubtotalRow[];
  grandTotal: ForecastGrandTotalRow | null;
  minDate: string;
  maxDate: string;
}): ForecastImportMetadataDoc {
  const doc: ForecastImportMetadataDoc = {
    fileName: params.fileName.slice(0, 240) || 'forecast.xlsx',
    ownerUid: params.ownerUid,
    ownerEmail: params.ownerEmail.slice(0, 240),
    uploadedAt: params.uploadedAt || new Date().toISOString(),
    rowCount: params.rows.length,
    chunkCount: params.chunkCount,
    subtotalCount: params.subtotals.length,
  };

  const subtotalsJson = JSON.stringify(params.subtotals);
  if (subtotalsJson.length <= MAX_SUBTOTALS_JSON_CHARS) {
    doc.subtotalsJson = subtotalsJson;
  }

  if (params.grandTotal) {
    const grandTotalJson = JSON.stringify(params.grandTotal);
    if (grandTotalJson.length <= MAX_GRAND_TOTAL_JSON_CHARS) {
      doc.grandTotalJson = grandTotalJson;
    }
  }

  if (params.minDate && /^\d{4}-\d{2}-\d{2}$/.test(params.minDate)) {
    doc.minDate = params.minDate;
  }
  if (params.maxDate && /^\d{4}-\d{2}-\d{2}$/.test(params.maxDate)) {
    doc.maxDate = params.maxDate;
  }

  return doc;
}

export function parseForecastChunks(chunkDocs: Array<{ index?: number; payloadJson?: string }>): ForecastRow[] {
  const sorted = [...chunkDocs].sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
  const out: ForecastRow[] = [];
  for (const ch of sorted) {
    if (!ch.payloadJson) continue;
    try {
      const parsed = JSON.parse(ch.payloadJson);
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          if (item && typeof item === 'object') {
            out.push(item as ForecastRow);
          }
        }
      }
    } catch {
      // Skip malformed chunk safely
    }
  }
  return out;
}
