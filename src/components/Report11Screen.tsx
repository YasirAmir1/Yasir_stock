import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { DailySalesCompletionBar } from './DailySalesCompletionBar';
import { PullToRefresh } from './PullToRefresh';
import { useSales, getFixedDelegatePhone, isExcludedReportDelegate } from '../context/SalesContext';
import { db, storage } from '../lib/firebase';
import { collection, doc, setDoc, writeBatch, query, where } from 'firebase/firestore';
import { ref as storageRef, uploadBytes, getDownloadURL } from 'firebase/storage';
import { safeOnSnapshot, sharedOnSnapshot, logFirestoreErrorGracefully, isGlobalQuotaExceeded, withTimeout } from '../lib/firestoreUtils';
import { SalesEntry, Report11CategoryTarget, Report11Config } from '../types';
import { formatWithCommas, parseArabicDigits } from '../utils/numberUtils';
import { getEffectiveEntryUnitPrice } from '../utils/discountUtils';
import { showConfirm } from '../utils/dialogService';
import {
  WeeklyClosingSchedule,
  createDefaultWeeklySchedule,
  parseClosingScheduleFromDoc,
  getEffectiveClosingForDate,
} from '../utils/closingSchedule';
import * as XLSX from 'xlsx';
import html2canvas from 'html2canvas-pro';
import { uploadExcelToSupabaseStorage, uploadReportImageToStorage } from '../lib/supabaseService';
import {
  FileSpreadsheet,
  Calendar,
  Upload,
  Download,
  Printer,
  Share2,
  TrendingUp,
  Target,
  Clock,
  CheckCircle2,
  AlertCircle,
  AlertTriangle,
  Sparkles,
  User,
  Users,
  Save,
  Pencil,
  RotateCcw,
  Scale,
  Percent,
  Check,
  ChevronDown,
  ChevronUp,
  Layers,
  Search,
  MessageCircle,
  LayoutList,
  ArrowUpDown,
  SlidersHorizontal,
  Table as TableIcon,
  ShieldCheck,
  ShoppingBag,
  Store,
  Receipt,
  Coins,
  Award,
  PackagePlus,
  Package,
  Shield,
  Trash2,
  Crown,
  X,
  Copy,
  ExternalLink,
  Image as ImageIcon,
  Link2,
  Phone,
  Loader2
} from 'lucide-react';
import logoImg from '../assets/images/logo.png';
import { SalesCoverageReportSection } from './SalesCoverageReportSection';
import { getEffectiveRouteDay } from '../utils/routeUtils';

// The exact 15 categories required by the user
export const REPORT_11_CATEGORIES = [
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
  'صلصات'
] as const;

export const getCategoryDisplayName = (cat: string): string => {
  if (cat === 'زبادي' || cat === 'لبن') {
    return 'لبن';
  }
  if (
    cat === 'خضراوات وفنكر' ||
    cat === 'خضراوات مجمدة وفنكر' ||
    cat === 'خضروات مجمدة وفنكر' ||
    cat === 'خضروات وفنكر' ||
    cat === 'خضراوات مجمده وفنكر' ||
    cat === 'خضراوات مجمدة و فنكر' ||
    cat === 'خضروات مجمدة و فنكر'
  ) {
    return 'خضراوات مجمدة و فنكر';
  }
  if (cat === 'كل انواع الجبن العادي' || cat === 'جبن 1') {
    return 'جبن 1';
  }
  if (cat === 'مقرمش وبركر وبيتزا جاهز' || cat === 'بيتزا جاهز وبركر ومقرمش') {
    return 'بيتزا جاهز وبركر ومقرمش';
  }
  return cat;
};

export type Report11CategoryName = typeof REPORT_11_CATEGORIES[number];

// Helper to normalize Arabic strings
export const normalizeArabic = (str: any): string => {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/[\u200B-\u200F\uFEFF]/g, '')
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

// Parse numeric Excel values cleanly (supports Arabic-Indic digits, commas, Arabic thousands separator)
const parseExcelNumeric = (val: any): number | null => {
  if (val === null || val === undefined) return null;
  if (typeof val === 'number') return Number.isFinite(val) ? val : null;
  const raw = parseArabicDigits(String(val))
    .replace(/[\u200B-\u200F\uFEFF]/g, '')
    .replace(/[٬,،\s]/g, '')
    .replace(/[^\d.-]/g, '')
    .trim();
  if (!raw || raw === '-' || raw === '.') return null;
  const num = parseFloat(raw);
  return Number.isFinite(num) ? num : null;
};

// Trim object keys from Excel rows while keeping original values intact
const normalizeExcelRowKeys = (row: Record<string, any>): Record<string, any> => {
  const normalized: Record<string, any> = {};
  if (!row || typeof row !== 'object') return normalized;
  for (const [k, v] of Object.entries(row)) {
    normalized[k] = v;
    const trimmedKey = String(k).replace(/[\u200B-\u200F\uFEFF]/g, '').trim();
    if (trimmedKey && normalized[trimmedKey] === undefined) {
      normalized[trimmedKey] = v;
    }
  }
  return normalized;
};

// Pick the first value from candidate keys that is genuinely non-empty (ignores undefined, null, and '')
const pickFirstNonEmpty = (row: Record<string, any>, candidateKeys: string[]): any => {
  for (const key of candidateKeys) {
    if (Object.prototype.hasOwnProperty.call(row, key)) {
      const val = row[key];
      if (val !== undefined && val !== null && String(val).trim() !== '') {
        return val;
      }
    }
  }
  // Normalized header fallback for slight Arabic spacing/Alef/Taa variations
  const normalizedEntries = Object.entries(row).map(([k, v]) => ({
    normKey: normalizeArabic(k),
    val: v,
  }));
  for (const key of candidateKeys) {
    const targetNorm = normalizeArabic(key);
    const match = normalizedEntries.find(
      (e) => e.normKey === targetNorm && e.val !== undefined && e.val !== null && String(e.val).trim() !== ''
    );
    if (match) return match.val;
  }
  return null;
};

// Compare ISO/date timestamps safely
const getTimestampMs = (ts: any): number => {
  if (!ts) return 0;
  const parsed = Date.parse(String(ts));
  return Number.isFinite(parsed) ? parsed : 0;
};

// Match any raw category string (from Excel column/cell, Firestore record, or user input) to the canonical Report 11 category
export const matchReport11CategoryName = (rawInput: any): Report11CategoryName | null => {
  if (rawInput === null || rawInput === undefined) return null;
  const str = normalizeArabic(rawInput);
  if (!str) return null;

  // 1. Direct match with any canonical category
  for (const c of REPORT_11_CATEGORIES) {
    if (normalizeArabic(c) === str) return c;
  }

  // Handle old canonical names mapping to new ones
  if (
    str === normalizeArabic('زبادي') ||
    str === normalizeArabic('لبن') ||
    str === normalizeArabic('اللبن') ||
    str === normalizeArabic('خاثر') ||
    str === normalizeArabic('الخاثر') ||
    str === normalizeArabic('البان') ||
    str === normalizeArabic('الالبان') ||
    str === normalizeArabic('ماست')
  ) {
    return 'لبن';
  }
  if (str === normalizeArabic('كل انواع الجبن العادي') || str === normalizeArabic('جبن 1') || str === normalizeArabic('جبن1')) {
    return 'جبن 1';
  }
  if (str === normalizeArabic('مقرمش وبركر وبيتزا جاهز') || str === normalizeArabic('بيتزا جاهز وبركر ومقرمش')) {
    return 'بيتزا جاهز وبركر ومقرمش';
  }
  if (str === normalizeArabic('خضراوات مجمدة وفنكر') || str === normalizeArabic('خضراوات مجمدة و فنكر')) {
    return 'خضراوات مجمدة و فنكر';
  }

  // 2. Vegetables & Fries (خضراوات مجمدة و فنكر / خضراوات وفنكر / خضروات / فنكر / بطاطا / مجمدات)
  if (
    str.includes('خضراوات') ||
    str.includes('خضروات') ||
    str.includes('خضار') ||
    str.includes('فنكر') ||
    str.includes('فنجر') ||
    str.includes('بطاطا') ||
    str.includes('بازلاء') ||
    str.includes('مجمدات')
  ) {
    return 'خضراوات مجمدة و فنكر';
  }

  // 3. Pizza cheese (جبن بيتزا)
  if (
    str.includes('جبن بيتزا') ||
    str.includes('جبنه بيتزا') ||
    str.includes('موزاريلا') ||
    (str.includes('بيتزا') && str.includes('جبن'))
  ) {
    return 'جبن بيتزا';
  }

  // 4. Willy cheese (جبن ويلي)
  if (str.includes('ويلي') || str.includes('willy') || str.includes('willie')) {
    return 'جبن ويلي';
  }

  // 5. Crispy & Burger & Ready Pizza (بيتزا جاهز وبركر ومقرمش)
  if (
    str.includes('مقرمش') ||
    str.includes('بركر') ||
    str.includes('برجر') ||
    str.includes('برغر') ||
    str.includes('همبرغر') ||
    str.includes('ناجتس') ||
    str.includes('ناكت') ||
    str.includes('زنجر') ||
    str.includes('ستريبس') ||
    (str.includes('بيتزا') && str.includes('جاهز'))
  ) {
    return 'بيتزا جاهز وبركر ومقرمش';
  }

  // 6. Danette (دانيت)
  if (str.includes('دانيت') || str.includes('danette')) {
    return 'دانيت';
  }

  // 7. Bottle milk (حليب بطل)
  if (
    str.includes('حليب بطل') ||
    str.includes('حليب قنينه') ||
    (str.includes('حليب') && (str.includes('بطل') || str.includes('قنينه') || str.includes('زجاج')))
  ) {
    return 'حليب بطل';
  }

  // 8. Packet milk (حليب باكيت)
  if (
    str.includes('حليب باكيت') ||
    str.includes('حليب باكت') ||
    str.includes('حليب كارتون') ||
    str.includes('حليب كرتون') ||
    str.includes('حليب تترا') ||
    (str.includes('حليب') && (str.includes('باكيت') || str.includes('باكت') || str.includes('علب')))
  ) {
    return 'حليب باكيت';
  }

  // 9. Sausage (صوصج)
  if (str.includes('صوصج') || str.includes('سجق') || str.includes('سوسج') || str.includes('نقانق')) {
    return 'صوصج';
  }

  // 10. All regular cheese (جبن 1 / كل انواع الجبن العادي)
  if (
    str.includes('جبن 1') ||
    str.includes('جبن1') ||
    str === 'جبن' ||
    str.includes('جبن عادي') ||
    str.includes('جبن مثلث') ||
    str.includes('جبن ابيض') ||
    str.includes('جبن كريمي') ||
    str.includes('جبن كيري') ||
    str.includes('جبن اماه') ||
    str.includes('جبن مسدمر') ||
    str.includes('اجبان') ||
    str.includes('فيتا') ||
    str.includes('شيدر') ||
    str.includes('حلوم') ||
    str.includes('قشقوان') ||
    str.includes('كاسات') ||
    str.includes('مثلثات') ||
    str.includes('لبنه') ||
    str.includes('لبنة') ||
    str.includes('جبن')
  ) {
    return 'جبن 1';
  }

  // 11. Doogh (دوغ)
  if (str.includes('دوغ') || str.includes('شنينه') || str.includes('عيران')) {
    return 'دوغ';
  }

  // 12. Cream (قشطة)
  if (str.includes('قشط') || str.includes('قيمر') || str.includes('كيمر')) {
    return 'قشطة';
  }

  // 13. Yogurt / Laban (لبن / زبادي / خاثر / ألبان / ماست / رائب / سفن / جاموس)
  if (
    str.includes('زبادي') ||
    str.includes('لبن') ||
    str.includes('خاثر') ||
    str.includes('البان') ||
    str.includes('ماست') ||
    str.includes('رايب') ||
    str.includes('رائب') ||
    str.includes('يوغرت') ||
    str.includes('سفن') ||
    str.includes('جاموس')
  ) {
    return 'لبن';
  }

  // 14. Juice (عصير)
  if (str.includes('عصير') || str.includes('عصائر')) {
    return 'عصير';
  }

  // 15. Sweets (حلويات)
  if (str.includes('حلويات') || str.includes('كاسترد') || str.includes('مهلبيه')) {
    return 'حلويات';
  }

  // 16. Sauces (صلصات)
  if (str.includes('صلص') || str.includes('صوص') || str.includes('مايونيز') || str.includes('كاتشب')) {
    return 'صلصات';
  }

  // Substring fallback
  for (const c of REPORT_11_CATEGORIES) {
    const normC = normalizeArabic(c);
    if (str.includes(normC) || normC.includes(str)) {
      return c;
    }
  }

  return null;
};

// Deduplicate report11_targets by (normalized delegate, canonical category), keeping newest updatedAt
export const dedupeReport11Targets = (list: Report11CategoryTarget[]): Report11CategoryTarget[] => {
  const map = new Map<string, Report11CategoryTarget>();
  list.forEach((item) => {
    if (!item || !item.delegateName || !item.categoryName) return;
    const delNorm = normalizeArabic(item.delegateName);
    const matchedCat = matchReport11CategoryName(item.categoryName) || normalizeArabic(item.categoryName);
    const key = `${delNorm}__${matchedCat}`;
    const existing = map.get(key);
    if (!existing) {
      map.set(key, item);
      return;
    }
    const tsNew = getTimestampMs(item.updatedAt);
    const tsOld = getTimestampMs(existing.updatedAt);
    if (tsNew > tsOld) {
      map.set(key, item);
    } else if (tsNew === tsOld) {
      const itemIsCanonical = (REPORT_11_CATEGORIES as readonly string[]).includes(item.categoryName);
      const existingIsCanonical = (REPORT_11_CATEGORIES as readonly string[]).includes(existing.categoryName);
      if (itemIsCanonical && !existingIsCanonical) {
        map.set(key, item);
      } else if (itemIsCanonical === existingIsCanonical) {
        const sumNew = (Number(item.monthlyTarget) || 0) + (Number(item.monthlySales) || 0);
        const sumOld = (Number(existing.monthlyTarget) || 0) + (Number(existing.monthlySales) || 0);
        if (sumNew > sumOld) map.set(key, item);
      }
    }
  });
  return Array.from(map.values());
};

// Deduplicate per-delegate records (specific_product_targets, extra_targets, incentives), keeping newest updatedAt
const dedupeDelegateRecords = <T extends { delegateName?: string; updatedAt?: string }>(list: T[]): T[] => {
  const map = new Map<string, T>();
  list.forEach((item) => {
    if (!item || !item.delegateName) return;
    const key = normalizeArabic(item.delegateName);
    if (!key) return;
    const existing = map.get(key);
    if (!existing) {
      map.set(key, item);
      return;
    }
    if (getTimestampMs(item.updatedAt) >= getTimestampMs(existing.updatedAt)) {
      map.set(key, item);
    }
  });
  return Array.from(map.values());
};

// Commit large sets of Firestore batch operations safely in <= 400-write chunks (Firestore limit is 500)
const commitFirestoreOpsInChunks = async (ops: Array<(batch: ReturnType<typeof writeBatch>) => void>) => {
  const CHUNK_SIZE = 400;
  for (let i = 0; i < ops.length; i += CHUNK_SIZE) {
    const chunk = ops.slice(i, i + CHUNK_SIZE);
    const batch = writeBatch(db);
    chunk.forEach((fn) => fn(batch));
    await batch.commit();
  }
};

// Check if two category strings refer to the same canonical Report 11 category
export const isMatchingReport11Category = (catA: any, catB: any): boolean => {
  if (!catA || !catB) return false;
  if (catA === catB) return true;
  const normA = normalizeArabic(catA);
  const normB = normalizeArabic(catB);
  if (normA === normB) return true;

  const mA = matchReport11CategoryName(catA);
  const mB = matchReport11CategoryName(catB);
  if (mA && mB && mA === mB) return true;

  // Extra check for vegetables and fries variations
  const isVegA = normA.includes('خضراوات') || normA.includes('خضروات') || normA.includes('خضار') || normA.includes('فنكر') || normA.includes('فنجر') || normA.includes('بطاطا');
  const isVegB = normB.includes('خضراوات') || normB.includes('خضروات') || normB.includes('خضار') || normB.includes('فنكر') || normB.includes('فنجر') || normB.includes('بطاطا');
  if (isVegA && isVegB) return true;

  // Extra check for laban / yogurt / khather / alba'an variations
  const isLabanA = normA.includes('لبن') || normA.includes('زبادي') || normA.includes('خاثر') || normA.includes('البان') || normA.includes('ماست') || normA.includes('رايب') || normA.includes('رائب') || normA.includes('سفن') || normA.includes('جاموس');
  const isLabanB = normB.includes('لبن') || normB.includes('زبادي') || normB.includes('خاثر') || normB.includes('البان') || normB.includes('ماست') || normB.includes('رايب') || normB.includes('رائب') || normB.includes('سفن') || normB.includes('جاموس');
  if (isLabanA && isLabanB) return true;

  return false;
};

// Smart category matcher: maps any sales invoice entry to one of the 15 categories
export const matchSalesEntryToReport11Category = (entry: SalesEntry): Report11CategoryName | null => {
  const cat = normalizeArabic(entry.categoryName || '');
  const prod = normalizeArabic(entry.productName || '');
  const combined = `${cat} ${prod}`;

  // 1. Willy cheese (جبن ويلي)
  if (combined.includes('ويلي') || combined.includes('willy')) {
    return 'جبن ويلي';
  }

  // 2. Pizza cheese (جبن بيتزا)
  if (
    combined.includes('جبن بيتزا') ||
    combined.includes('جبنه بيتزا') ||
    combined.includes('موزاريلا بيتزا') ||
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
    (combined.includes('حليب') && (combined.includes('بطل') || combined.includes('زجاج')))
  ) {
    return 'حليب بطل';
  }

  // 5. Packet milk (حليب باكيت)
  if (
    combined.includes('حليب باكيت') ||
    combined.includes('حليب كارتون') ||
    combined.includes('حليب كرتون') ||
    combined.includes('حليب تترا') ||
    (combined.includes('حليب') && combined.includes('باكيت'))
  ) {
    return 'حليب باكيت';
  }

  // 6. Regular cheese (جبن 1 / كل انواع الجبن العادي)
  if (
    cat === 'جبن 1' ||
    cat === 'جبن' ||
    cat.includes('جبن عادي') ||
    combined.includes('جبن 1') ||
    combined.includes('جبن ابيض') ||
    combined.includes('جبن مثلثات') ||
    combined.includes('جبن كاسات') ||
    combined.includes('جبن فيتا') ||
    combined.includes('جبن شيدر') ||
    combined.includes('جبن حلوم') ||
    combined.includes('جبن قشقوان') ||
    combined.includes('جبن كريم') ||
    combined.includes('لبنه') ||
    combined.includes('لبنة') ||
    (combined.includes('جبن') && !combined.includes('بيتزا') && !combined.includes('ويلي'))
  ) {
    return 'جبن 1';
  }

  // 7. Doogh (دوغ)
  if (combined.includes('دوغ') || combined.includes('شنينه') || combined.includes('عيران') || cat === 'دوغ') {
    return 'دوغ';
  }

  // 8. Cream (قشطة)
  if (combined.includes('قشطه') || combined.includes('قيمر') || cat === 'قشطه') {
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
    cat.includes('لبن') ||
    cat.includes('زبادي') ||
    cat.includes('خاثر') ||
    cat.includes('البان') ||
    cat.includes('ماست') ||
    cat === 'لبن' ||
    cat === 'زبادي' ||
    cat === 'خاثر' ||
    cat === 'البان' ||
    cat === 'ماست'
  ) {
    return 'لبن';
  }

  // 10. Juice (عصير)
  if (combined.includes('عصير') || cat === 'عصير') {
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
    combined.includes('برغر') ||
    combined.includes('بيتزا جاهز') ||
    combined.includes('بيتزا جاهزه') ||
    combined.includes('ناجتس') ||
    combined.includes('زنجر') ||
    combined.includes('ستريبس') ||
    cat === 'بيتزا جاهز وبركر ومقرمش' ||
    cat === 'مقرمش وبركر وبيتزا جاهز'
  ) {
    return 'بيتزا جاهز وبركر ومقرمش';
  }

  // 13. Sausage (صوصج)
  if (combined.includes('صوصج') || combined.includes('سجق') || combined.includes('سوسج') || cat === 'صوصج') {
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
    combined.includes('مجمدات') ||
    cat.includes('خضراوات') ||
    cat.includes('خضروات') ||
    cat.includes('فنكر') ||
    cat === 'خضراوات مجمده و فنكر' ||
    cat === 'خضروات مجمده و فنكر' ||
    cat === 'خضراوات وفنكر' ||
    cat === 'خضروات وفنكر' ||
    cat === 'خضراوات مجمدة وفنكر' ||
    cat === 'خضروات مجمدة وفنكر' ||
    cat === 'خضراوات مجمدة و فنكر'
  ) {
    return 'خضراوات مجمدة و فنكر';
  }

  // 15. Sauces (صلصات)
  if (
    combined.includes('صلصات') ||
    combined.includes('صلصه') ||
    combined.includes('مايونيز') ||
    combined.includes('كاتشب') ||
    cat === 'صلصات'
  ) {
    return 'صلصات';
  }

  // Direct exact match
  for (const c of REPORT_11_CATEGORIES) {
    if (normalizeArabic(c) === cat || normalizeArabic(c) === prod) {
      return c;
    }
  }

  return null;
};

// Calculate default remaining working days in current month excluding Fridays
export const calculateRemainingWorkingDaysInMonth = (): number => {
  const now = new Date();
  const year = now.getFullYear();
  const month = now.getMonth();
  const today = now.getDate();
  const lastDay = new Date(year, month + 1, 0).getDate();
  
  let workingDays = 0;
  for (let day = today; day <= lastDay; day++) {
    const d = new Date(year, month, day);
    // 5 = Friday
    if (d.getDay() !== 5) {
      workingDays++;
    }
  }
  return Math.max(1, workingDays);
};

export const Report11Screen: React.FC = () => {
  const {
    currentUser,
    delegatesList = [],
    delegateAccounts = [],
    salesEntries = [],
    allSalesEntries = [],
    productsList = [],
    selectedDate,
    setSelectedDate,
    calculateUnifiedSalesStats,
    isDarkMode,
    setUserMessage,
    addToast,
    refreshAllData,
    routes = []
  } = useSales();

  const printRef = useRef<HTMLDivElement>(null);
  const allSalesTableRef = useRef<HTMLDivElement>(null);
  const totalDelegatesSummaryRef = useRef<HTMLDivElement>(null);
  const retailWholesaleSummaryRef = useRef<HTMLDivElement>(null);
  const [isSendingTotalDelegatesWhatsApp, setIsSendingTotalDelegatesWhatsApp] = useState(false);
  const [isSendingRetailWholesaleWhatsApp, setIsSendingRetailWholesaleWhatsApp] = useState(false);
  const shareModalRequestIdRef = useRef(0);
  const [reportShareModalData, setReportShareModalData] = useState<{
    imageUrl: string;
    previewUrl: string;
    fileName: string;
    caption: string;
    blob: Blob;
    createdAtLabel: string;
    isUploadingLink?: boolean;
    uploadError?: string;
  } | null>(null);
  const [shareRecipientMode, setShareRecipientMode] = useState<string>('picker');
  const [shareCustomPhone, setShareCustomPhone] = useState<string>('');
  const [copiedShareType, setCopiedShareType] = useState<'image' | 'whatsapp' | null>(null);

  const handleExportAllSalesTableJpeg = async () => {
    if (!allSalesTableRef.current) return;
    try {
      setUserMessage('جاري تجهيز وتحويل الجدول إلى صورة JPEG... 📸');
      const canvas = await html2canvas(allSalesTableRef.current, {
        scale: 2,
        useCORS: true,
        backgroundColor: '#1c1917'
      });
      const dataUrl = canvas.toDataURL('image/jpeg', 0.95);
      
      const link = document.createElement('a');
      link.href = dataUrl;
      link.download = `تقرير_مبيعات_الكل_${todayDateString}.jpg`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);

      if (navigator.canShare && navigator.canShare({ files: [new File([], 'test')] })) {
        canvas.toBlob(async (blob) => {
          if (blob) {
            const file = new File([blob], `تقرير_مبيعات_الكل_${todayDateString}.jpg`, { type: 'image/jpeg' });
            try {
              await navigator.share({
                title: 'تقرير مبيعات الكل',
                text: `📊 تقرير مبيعات الكل (مفرد + جملة) - التاريخ: ${todayDateString}`,
                files: [file]
              });
              setUserMessage('تم مشاركة صورة التقرير بنجاح 📤✅');
              return;
            } catch (e) {}
          }
        }, 'image/jpeg', 0.95);
      }

      let text = `📊 *تقرير مبيعات الكل (مفرد + جملة)*\n`;
      text += `📅 *التاريخ:* ${todayDateString}\n`;
      text += `📦 *إجمالي الفواتير:* ${totalAllStats.count}\n`;
      text += `⚖️ *إجمالي الوزن:* ${formatWithCommas(Math.round(totalAllStats.weight), true)} كغم\n`;
      text += `💰 *إجمالي المبلغ:* ${formatWithCommas(totalAllStats.amount, true)}\n`;
      text += `(تم تنزيل صورة التقرير بصيغة JPEG على جهازك 📷✅)`;

      const encoded = encodeURIComponent(text);
      window.open(`https://api.whatsapp.com/send?text=${encoded}`, '_blank');
      setUserMessage('تم تنزيل صورة التقرير JPEG وفتح واتساب بنجاح 🖼️📲');
    } catch (err) {
      console.error('Error exporting table to JPEG:', err);
      setUserMessage('حدث خطأ أثناء تصدير الجدول كصورة');
    }
  };

  const isDataEntry = Boolean(
    currentUser?.role === 'dataEntry' ||
    currentUser?.username?.toLowerCase() === 'rafatdata' ||
    currentUser?.username?.toLowerCase() === 'supervisor' ||
    currentUser?.name === 'مشرف'
  );

  const isRafatJamal = Boolean(currentUser?.name === 'رأفت جمال' || currentUser?.username?.toLowerCase() === 'rafatdata');

  const isAdmin = Boolean(
    currentUser?.isAdmin ||
    currentUser?.role === 'admin' ||
    currentUser?.name === 'الأدمن'
  );
  const isStrictAdmin = Boolean(isAdmin && !isDataEntry && !isRafatJamal);
  const isAdminOrDataEntryReport = Boolean((isAdmin || isDataEntry) && currentUser?.role !== 'delegate');

  const formatWhatsAppPhoneInput = (phone: string): string => {
    if (!phone) return '';
    const normalized = parseArabicDigits(String(phone));
    let cleaned = normalized.replace(/\D/g, '');
    if (cleaned.startsWith('00964')) {
      cleaned = cleaned.substring(2);
    } else if (cleaned.startsWith('07') && cleaned.length >= 10) {
      cleaned = '964' + cleaned.substring(1);
    } else if (cleaned.startsWith('7') && cleaned.length === 10) {
      cleaned = '964' + cleaned;
    }
    return cleaned;
  };

  const whatsappRecipientAccounts = useMemo(() => {
    const items: Array<{ id: string; name: string; phone: string; formattedPhone: string }> = [];
    const seen = new Set<string>();
    delegateAccounts.forEach((acc) => {
      const name = String(acc.delegateName || acc.username || '').trim();
      if (!name) return;
      const delKey = acc.delegateCode || name;
      let storedPhone = '';
      try {
        storedPhone = localStorage.getItem(`del_phone_${delKey}`) || '';
      } catch {}
      const rawPhone =
        getFixedDelegatePhone(acc.delegateName, acc.delegateCode, acc.username) ||
        (acc as any)?.phone ||
        storedPhone ||
        '';
      const formattedPhone = formatWhatsAppPhoneInput(rawPhone);
      if (!formattedPhone || seen.has(formattedPhone)) return;
      seen.add(formattedPhone);
      items.push({
        id: acc.delegateCode || acc.username || name,
        name,
        phone: rawPhone,
        formattedPhone,
      });
    });
    return items;
  }, [delegateAccounts]);

  // Send "جدول التقرير الكلي لجميع المندوبين (اليوم الحالي)" as a permanent static image link to WhatsApp (Strict Admin Only)
  const handleSendTotalDelegatesImageWhatsApp = async () => {
    if (!isStrictAdmin || !totalDelegatesSummaryRef.current || isSendingTotalDelegatesWhatsApp) return;

    setIsSendingTotalDelegatesWhatsApp(true);
    setUserMessage('جاري تحويل التقرير الحالي إلى صورة ثابتة وإنشاء رابط واتساب... 📸');

    try {
      const targetEl = totalDelegatesSummaryRef.current;

      // Allow UI loading state to paint & fonts to settle
      await new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 60)));
      if (typeof document !== 'undefined' && document.fonts?.ready) {
        await Promise.race([
          document.fonts.ready,
          new Promise((resolve) => setTimeout(resolve, 350)),
        ]);
      }

      const captureWidth = Math.max(targetEl.scrollWidth, 900);
      const canvas = await html2canvas(targetEl, {
        scale: 2,
        useCORS: true,
        allowTaint: true,
        backgroundColor: isDarkMode ? '#0f172a' : '#ffffff',
        logging: false,
        windowWidth: captureWidth,
        onclone: (_clonedDoc, clonedEl) => {
          // Hide action buttons & mobile-only cards marked data-no-capture so the image looks clean
          clonedEl.querySelectorAll('[data-no-capture="true"]').forEach((node) => {
            (node as HTMLElement).style.display = 'none';
          });

          // Force desktop table visible during capture even when initiated from mobile viewport
          clonedEl.querySelectorAll('[data-capture-table="true"]').forEach((node) => {
            (node as HTMLElement).style.display = 'block';
          });

          // Ensure full table width renders without mobile horizontal clipping
          clonedEl.style.width = `${captureWidth}px`;
          clonedEl.style.minWidth = `${captureWidth}px`;
          clonedEl.style.maxWidth = 'none';
          clonedEl.style.direction = 'rtl';

          clonedEl.querySelectorAll('.overflow-x-auto').forEach((wrapper) => {
            (wrapper as HTMLElement).style.overflow = 'visible';
          });

          // Stabilize animated warning icons during capture
          clonedEl.querySelectorAll('.animate-bounce').forEach((iconEl) => {
            (iconEl as HTMLElement).style.animation = 'none';
            (iconEl as HTMLElement).style.transform = 'none';
          });
        },
      });

      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob((b) => resolve(b), 'image/png')
      );

      if (!blob) {
        throw new Error('Failed to generate report image blob');
      }

      const previewUrl = canvas.toDataURL('image/png');
      const fileName = `جدول_التقرير_الكلي_للمندوبين_${todayDateString}.png`;
      const caption = `📊 جدول التقرير الكلي لجميع المندوبين (اليوم الحالي) - ${todayDateString}`;
      const createdAtLabel = new Date().toLocaleTimeString('en-US', {
        timeZone: 'Asia/Baghdad',
        hour: '2-digit',
        minute: '2-digit',
        hour12: true,
      });

      let publicImageUrl = '';

      // 1. Upload static PNG to Supabase Storage for a direct permanent image link
      try {
        const supaRes = await uploadReportImageToStorage(blob, `total_delegates_${todayDateString}`);
        if (supaRes.success && supaRes.publicUrl) {
          publicImageUrl = supaRes.publicUrl;
        }
      } catch (supaErr) {
        console.warn('Supabase report image upload fallback:', supaErr);
      }

      // 2. Fallback to Firebase Storage if Supabase upload did not return a URL
      if (!publicImageUrl) {
        try {
          const snapKey = `total_delegates_${todayDateString}_${Date.now()}.png`;
          const fbRef = storageRef(storage, `report_snapshots/${snapKey}`);
          await uploadBytes(fbRef, blob, { contentType: 'image/png' });
          publicImageUrl = await getDownloadURL(fbRef);
        } catch (fbStorageErr) {
          console.warn('Firebase Storage report image upload fallback:', fbStorageErr);
        }
      }

      // 3. Final guaranteed fallback: store compressed static JPEG snapshot in Firestore + public viewer URL
      if (!publicImageUrl) {
        const jpegDataUrl = canvas.toDataURL('image/jpeg', 0.85);
        const snapshotId = `rep_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
        await setDoc(doc(db, 'report_snapshots', snapshotId), {
          id: snapshotId,
          title: 'جدول التقرير الكلي لجميع المندوبين (اليوم الحالي)',
          dateString: todayDateString,
          imageDataUrl: jpegDataUrl,
          createdAt: Date.now(),
          createdBy: currentUser?.name || 'الأدمن',
        });
        const baseOrigin =
          typeof window !== 'undefined' && window.location?.origin
            ? window.location.origin
            : '';
        publicImageUrl = `${baseOrigin}/?reportSnapshot=${encodeURIComponent(snapshotId)}`;
      }

      setReportShareModalData({
        imageUrl: publicImageUrl,
        previewUrl,
        fileName,
        caption,
        blob,
        createdAtLabel,
      });
      setShareRecipientMode('picker');
      setCopiedShareType(null);
      setUserMessage('تم تحويل التقرير إلى صورة ثابتة وإنشاء رابط واتساب بنجاح — اختر الحساب للإرسال 🔗📲');
    } catch (err) {
      console.error('Error capturing total delegates summary as image:', err);
      setUserMessage('حدث خطأ أثناء تحويل التقرير إلى صورة.');
      addToast?.({
        title: 'خطأ في تجهيز الصورة',
        message: 'تعذر تحويل جدول التقرير إلى صورة، يرجى المحاولة مرة أخرى.',
        type: 'info',
        percentage: 0,
        delegateName: currentUser?.name || 'الأدمن',
      });
    } finally {
      setIsSendingTotalDelegatesWhatsApp(false);
    }
  };

  // Download & share "ملخص مبيعات المفرد والجملة (اليوم الحالي)" as PNG image + WhatsApp modal (Admin & Data Entry Only)
  const handleDownloadAndShareRetailWholesaleImage = async () => {
    if (!isAdminOrDataEntryReport || !retailWholesaleSummaryRef.current || isSendingRetailWholesaleWhatsApp) return;

    setIsSendingRetailWholesaleWhatsApp(true);
    setUserMessage('جاري تحميل صورة تقرير المفرد والجملة وتجهيزها للإرسال إلى واتساب... 📸');

    try {
      const targetEl = retailWholesaleSummaryRef.current;

      await new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 60)));
      if (typeof document !== 'undefined' && document.fonts?.ready) {
        await Promise.race([
          document.fonts.ready,
          new Promise((resolve) => setTimeout(resolve, 350)),
        ]);
      }

      const captureWidth = Math.max(targetEl.scrollWidth, 1020);
      const canvas = await html2canvas(targetEl, {
        scale: 2,
        useCORS: true,
        allowTaint: true,
        backgroundColor: isDarkMode ? '#0f172a' : '#ffffff',
        logging: false,
        windowWidth: captureWidth,
        onclone: (_clonedDoc, clonedEl) => {
          clonedEl.querySelectorAll('[data-no-capture="true"]').forEach((node) => {
            (node as HTMLElement).style.display = 'none';
          });
          clonedEl.querySelectorAll('[data-split-report="true"]').forEach((node) => {
            const gridEl = node as HTMLElement;
            gridEl.style.display = 'grid';
            gridEl.style.gridTemplateColumns = 'repeat(2, minmax(0, 1fr))';
          });
          clonedEl.style.width = `${captureWidth}px`;
          clonedEl.style.minWidth = `${captureWidth}px`;
          clonedEl.style.maxWidth = 'none';
          clonedEl.style.direction = 'rtl';
          clonedEl.querySelectorAll('.overflow-x-auto').forEach((wrapper) => {
            (wrapper as HTMLElement).style.overflow = 'visible';
          });
        },
      });

      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob((b) => resolve(b), 'image/png')
      );

      if (!blob) {
        throw new Error('Failed to generate retail/wholesale report image blob');
      }

      const previewUrl = canvas.toDataURL('image/png');
      const fileName = `تقرير_المفرد_والجملة_والأصناف_${todayDateString}.png`;

      // Immediately download the PNG image to the device
      const dlLink = document.createElement('a');
      dlLink.href = previewUrl;
      dlLink.download = fileName;
      document.body.appendChild(dlLink);
      dlLink.click();
      document.body.removeChild(dlLink);

      const caption = [
        `📊 تقرير المفرد والجملة ومبيعات الأصناف (اليوم الحالي) - ${todayDateString}`,
        `🛍️ المفرد: وزن ${formatWithCommas(Math.round(totalRetailStats.weight), true)} كغم | ${formatWithCommas(totalRetailStats.amount, true)} د.ع | ${totalRetailStats.count} فاتورة`,
        `📦 الجملة: وزن ${formatWithCommas(Math.round(totalWholesaleStats.weight), true)} كغم | ${formatWithCommas(totalWholesaleStats.amount, true)} د.ع | ${totalWholesaleStats.count} فاتورة`,
      ].join('\n');

      const createdAtLabel = new Date().toLocaleTimeString('en-US', {
        timeZone: 'Asia/Baghdad',
        hour: '2-digit',
        minute: '2-digit',
        hour12: true,
      });

      const requestId = ++shareModalRequestIdRef.current;

      // Open the WhatsApp share modal immediately so it never gets blocked by slow/failing uploads
      setReportShareModalData({
        imageUrl: '',
        previewUrl,
        fileName,
        caption,
        blob,
        createdAtLabel,
        isUploadingLink: true,
      });
      setShareRecipientMode('picker');
      setCopiedShareType(null);
      setIsSendingRetailWholesaleWhatsApp(false);
      setUserMessage('تم تحميل صورة التقرير — جاري إنشاء رابط الإرسال إلى واتساب... 📥📲');

      // Generate permanent public URL asynchronously with strict timeouts and Firestore-safe compression
      const buildCompressedSnapshotDataUrl = (sourceCanvas: HTMLCanvasElement): string => {
        const MAX_DATA_URL_LEN = 850000;
        const qualities = [0.82, 0.68, 0.55, 0.42];
        for (const q of qualities) {
          const candidate = sourceCanvas.toDataURL('image/jpeg', q);
          if (candidate.length <= MAX_DATA_URL_LEN) return candidate;
        }
        // Downscale if still too large for a single Firestore document
        const scaleFactor = 0.65;
        const smallCanvas = document.createElement('canvas');
        smallCanvas.width = Math.max(400, Math.round(sourceCanvas.width * scaleFactor));
        smallCanvas.height = Math.max(250, Math.round(sourceCanvas.height * scaleFactor));
        const ctx = smallCanvas.getContext('2d');
        if (ctx) {
          ctx.fillStyle = isDarkMode ? '#0f172a' : '#ffffff';
          ctx.fillRect(0, 0, smallCanvas.width, smallCanvas.height);
          ctx.drawImage(sourceCanvas, 0, 0, smallCanvas.width, smallCanvas.height);
          for (const q of [0.75, 0.55, 0.4]) {
            const candidate = smallCanvas.toDataURL('image/jpeg', q);
            if (candidate.length <= MAX_DATA_URL_LEN) return candidate;
          }
        }
        return smallCanvas.toDataURL('image/jpeg', 0.35);
      };

      void (async () => {
        let publicImageUrl = '';

        // 1. Supabase Storage (10s timeout)
        try {
          const supaRes = await withTimeout(
            uploadReportImageToStorage(blob, `retail_wholesale_${todayDateString}`),
            10000,
            'supabase_rw_report_image'
          );
          if (supaRes?.success && supaRes.publicUrl) {
            publicImageUrl = supaRes.publicUrl;
          }
        } catch (supaErr) {
          console.warn('Supabase retail/wholesale report image upload fallback:', supaErr);
        }

        // 2. Firebase Storage (10s timeout)
        if (!publicImageUrl) {
          try {
            const snapKey = `retail_wholesale_${todayDateString}_${Date.now()}.png`;
            const fbRef = storageRef(storage, `report_snapshots/${snapKey}`);
            publicImageUrl = await withTimeout(
              uploadBytes(fbRef, blob, { contentType: 'image/png' }).then(() => getDownloadURL(fbRef)),
              10000,
              'firebase_storage_rw_report_image'
            );
          } catch (fbStorageErr) {
            console.warn('Firebase Storage retail/wholesale report image upload fallback:', fbStorageErr);
          }
        }

        // 3. Firestore compressed JPEG snapshot fallback (10s timeout, guaranteed < 1MB)
        if (!publicImageUrl) {
          try {
            const jpegDataUrl = buildCompressedSnapshotDataUrl(canvas);
            if (jpegDataUrl.length <= 920000) {
              const snapshotId = `rep_rw_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
              await withTimeout(
                setDoc(doc(db, 'report_snapshots', snapshotId), {
                  id: snapshotId,
                  title: 'تقرير مبيعات المفرد والجملة (اليوم الحالي)',
                  dateString: todayDateString,
                  imageDataUrl: jpegDataUrl,
                  createdAt: Date.now(),
                  createdBy: currentUser?.name || 'الأدمن',
                }),
                10000,
                'firestore_rw_report_snapshot'
              );
              const baseOrigin =
                typeof window !== 'undefined' && window.location?.origin
                  ? window.location.origin
                  : '';
              publicImageUrl = `${baseOrigin}/?reportSnapshot=${encodeURIComponent(snapshotId)}`;
            }
          } catch (fsErr) {
            console.warn('Firestore retail/wholesale snapshot fallback failed:', fsErr);
          }
        }

        if (shareModalRequestIdRef.current !== requestId) return;

        if (publicImageUrl) {
          setReportShareModalData((prev) =>
            prev
              ? { ...prev, imageUrl: publicImageUrl, isUploadingLink: false, uploadError: undefined }
              : prev
          );
          setUserMessage('تم تحميل صورة التقرير وتجهيز رابط الإرسال إلى واتساب بنجاح 📥📲');
        } else {
          setReportShareModalData((prev) =>
            prev
              ? {
                  ...prev,
                  isUploadingLink: false,
                  uploadError:
                    'تعذر إنشاء رابط سحابي للصورة — تم تنزيل الصورة على جهازك ويمكنك مشاركتها مباشرة أو إرسال الملخص النصي عبر واتساب.',
                }
              : prev
          );
          setUserMessage('تم تحميل صورة التقرير — تعذر إنشاء الرابط السحابي.');
        }
      })();
    } catch (err) {
      console.error('Error capturing retail/wholesale report image:', err);
      setUserMessage('حدث خطأ أثناء تحميل صورة تقرير المفرد والجملة.');
      addToast?.({
        title: 'خطأ في تجهيز الصورة',
        message: 'تعذر تحميل صورة التقرير، يرجى المحاولة مرة أخرى.',
        type: 'info',
        percentage: 0,
        delegateName: currentUser?.name || (isStrictAdmin ? 'الأدمن' : 'مدخل البيانات'),
      });
    } finally {
      setIsSendingRetailWholesaleWhatsApp(false);
    }
  };

  // Comprehensive report view tab & collapse state
  const [comprehensiveViewTab, setComprehensiveViewTab] = useState<'all' | 'retail' | 'wholesale' | 'three_tables'>('all');
  const [isComprehensiveCollapsed, setIsComprehensiveCollapsed] = useState(true);
  const [isAdminSetupCollapsed, setIsAdminSetupCollapsed] = useState<boolean>(true);
  const toggleAdminSetupCollapsed = () => {
    setIsAdminSetupCollapsed(prev => !prev);
  };

  // Targets state: loaded from Firestore collection report11_targets
  const [categoryTargets, setCategoryTargets] = useState<Report11CategoryTarget[]>(() => {
    try {
      const cached = localStorage.getItem('cache_report11_targets');
      if (cached) return JSON.parse(cached);
    } catch {}
    return [];
  });

  // Config: working days & remaining days
  const [config, setConfig] = useState<Report11Config>(() => {
    try {
      const cached = localStorage.getItem('cache_report11_config');
      if (cached) return JSON.parse(cached);
    } catch {}
    return {
      workingDays: 26,
      remainingDays: calculateRemainingWorkingDaysInMonth()
    };
  });

  const [inputWorkingDays, setInputWorkingDays] = useState<number | string>(config.workingDays || 26);
  const [inputRemainingDays, setInputRemainingDays] = useState<number | string>(config.remainingDays || calculateRemainingWorkingDaysInMonth());
  const [isSavingConfig, setIsSavingConfig] = useState(false);
  const [inputExpiryBonusPercent, setInputExpiryBonusPercent] = useState<number | string>(
    typeof config.expiryBonusPercent === 'number' ? config.expiryBonusPercent : 10
  );
  const [isSavingExpiryBonusPercent, setIsSavingExpiryBonusPercent] = useState(false);

  // Completed delegates state from daily_sales_completion
  const [completedDelegatesMap, setCompletedDelegatesMap] = useState<Record<string, boolean>>({});
  const [weeklySchedule, setWeeklySchedule] = useState<WeeklyClosingSchedule>(() =>
    createDefaultWeeklySchedule('21:00')
  );
  const [isPastClosingTime, setIsPastClosingTime] = useState<boolean>(false);
  const [delegateCustomTimes, setDelegateCustomTimes] = useState<Record<string, { customTime: string; active: boolean }>>({});

  // Real-time listener for per-delegate custom lock timers
  useEffect(() => {
    const todayStr = new Date().toISOString().split('T')[0];
    const qCustom = query(collection(db, 'delegate_custom_lock_times'), where('date', '==', todayStr));
    const unsubCustom = safeOnSnapshot(
      qCustom,
      (snap: any) => {
        const customMap: Record<string, { customTime: string; active: boolean }> = {};
        snap.forEach((d: any) => {
          const data = d.data();
          if (data && data.delegate && data.active !== false) {
            customMap[data.delegate] = {
              customTime: data.customTime || '',
              active: true,
            };
          }
        });
        setDelegateCustomTimes(customMap);
      },
      (err: any) => logFirestoreErrorGracefully(err, 'delegate_custom_lock_times_report11'),
      'Report11Screen-custom-lock-times'
    );
    return () => unsubCustom();
  }, []);

  // Check Baghdad closing time
  useEffect(() => {
    const checkClosingTime = () => {
      try {
        const effective = getEffectiveClosingForDate(weeklySchedule);
        setIsPastClosingTime(effective.isPastClosing);
      } catch (err) {
        console.error('Error checking closing time in Report11Screen:', err);
      }
    };
    checkClosingTime();
    const interval = setInterval(checkClosingTime, 10000);
    return () => clearInterval(interval);
  }, [weeklySchedule]);

  const isDelegateCompleted = useCallback((name: string): boolean => {
    if (!name) return false;
    const norm = normalizeArabic(name);

    // Check if delegate has an active custom timer extension
    const customInfo = delegateCustomTimes[name] || delegateCustomTimes[norm];
    if (customInfo && customInfo.active && customInfo.customTime) {
      const now = new Date();
      const formatter = new Intl.DateTimeFormat('en-US', {
        timeZone: 'Asia/Baghdad',
        hour12: false,
        hour: 'numeric',
        minute: 'numeric',
        second: 'numeric',
      });
      const parts = formatter.formatToParts(now);
      const hour = parseInt(parts.find((p) => p.type === 'hour')?.value || '0', 10);
      const minute = parseInt(parts.find((p) => p.type === 'minute')?.value || '0', 10);
      const second = parseInt(parts.find((p) => p.type === 'second')?.value || '0', 10);
      const currentSeconds = hour * 3600 + minute * 60 + second;

      const [hStr, mStr] = customInfo.customTime.split(':');
      const targetHours = parseInt(hStr || '21', 10);
      const targetMinutes = parseInt(mStr || '00', 10);
      const targetSeconds = targetHours * 3600 + targetMinutes * 60;

      // If current time hasn't passed custom time yet, sales remain open!
      if (currentSeconds < targetSeconds) {
        return Boolean(completedDelegatesMap[norm] || completedDelegatesMap[name.trim()]);
      }
    }

    if (isPastClosingTime) return true;
    return Boolean(completedDelegatesMap[norm] || completedDelegatesMap[name.trim()]);
  }, [completedDelegatesMap, isPastClosingTime, delegateCustomTimes]);

  // List of active delegates to present (excluding system/admin names and شرقاط)
  const delegateNamesList = useMemo(() => {
    const list = delegatesList.filter(
      d => d !== 'الكل' && d !== 'الأدمن' && d !== 'رأفت جمال' && !d.toLowerCase().includes('sauce') && !d.includes('مندوب عام 1') && !d.includes('مندوب عام 2') && !normalizeArabic(d).includes('شرقاط')
    );
    // Guarantee the standard delegates always exist (excluding شرقاط)
    const standard = ['بكر بدران', 'فيصل فؤاد', 'خلدون جمال', 'محمد جاسم', 'ناجي خلف', 'محمود يوسف'];
    standard.forEach(s => {
      if (!list.includes(s) && !normalizeArabic(s).includes('شرقاط')) list.push(s);
    });
    return list;
  }, [delegatesList]);

  // Active delegate selection:
  // Standard default for strict admin is supervisor view (__SUPERVISOR__).
  const defaultDelegate = useMemo(() => {
    if (!isAdmin) {
      return currentUser?.name || 'مندوب';
    }
    return isStrictAdmin ? '__SUPERVISOR__' : 'الكل';
  }, [isAdmin, isStrictAdmin, currentUser]);

  const [activeDelegate, setActiveDelegate] = useState<string>(defaultDelegate);
  const [viewMode, setViewMode] = useState<'single' | 'all'>('all');

  useEffect(() => {
    if (isAdmin && !isStrictAdmin && activeDelegate === '__SUPERVISOR__') {
      setActiveDelegate('الكل');
      setViewMode('all');
    }
  }, [isAdmin, isStrictAdmin, activeDelegate]);

  const isSpecificDelegateView = Boolean(
    isAdmin &&
    viewMode === 'single' &&
    activeDelegate &&
    activeDelegate !== '__SUPERVISOR__' &&
    activeDelegate !== 'الكل'
  );

  // Excel Upload state
  const [isUploading, setIsUploading] = useState(false);
  const [uploadFeedback, setUploadFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  const [extraTargetsList, setExtraTargetsList] = useState<any[]>(() => {
    try {
      const cached = localStorage.getItem('cache_report11_extra_targets');
      if (cached) return JSON.parse(cached);
    } catch {}
    return [];
  });
  const [delegateIncentives, setDelegateIncentives] = useState<any[]>(() => {
    try {
      const cached = localStorage.getItem('cache_report11_incentives');
      if (cached) return JSON.parse(cached);
    } catch {}
    return [];
  });
  const [specificProductTargets, setSpecificProductTargets] = useState<any[]>(() => {
    try {
      const cached = localStorage.getItem('cache_specific_product_targets');
      if (cached) return JSON.parse(cached);
    } catch {}
    return [];
  });
  const [specificProductName, setSpecificProductName] = useState<string>(() => {
    try {
      return localStorage.getItem('cache_specific_product_name') || 'جبن اماه 200 غم';
    } catch {
      return 'جبن اماه 200 غم';
    }
  });
  const [tempSpecificProductName, setTempSpecificProductName] = useState<string>(() => {
    try {
      return localStorage.getItem('cache_specific_product_name') || 'جبن اماه 200 غم';
    } catch {
      return 'جبن اماه 200 غم';
    }
  });
  const [isSavingSpecificProductName, setIsSavingSpecificProductName] = useState<boolean>(false);
  const [showAdminSpecificBreakdown, setShowAdminSpecificBreakdown] = useState<boolean>(true);

  // Dedicated refs & messages for Excel uploads
  const specificProductExcelInputRef = useRef<HTMLInputElement>(null);
  const monthlyExcelInputRef = useRef<HTMLInputElement>(null);
  const [isUploadingMonthlyExcel, setIsUploadingMonthlyExcel] = useState<boolean>(false);
  const [monthlyUploadMessage, setMonthlyUploadMessage] = useState<{ text: string; type: 'success' | 'error' } | null>(null);
  const [isUploadingSpecificProductExcel, setIsUploadingSpecificProductExcel] = useState<boolean>(false);
  const [specificProductUploadMessage, setSpecificProductUploadMessage] = useState<{ text: string; type: 'success' | 'error' } | null>(null);

  // Extra targets modal state
  const [showEditExtraTargetsModal, setShowEditExtraTargetsModal] = useState<boolean>(false);
  const [editExtraTargetDelegate, setEditExtraTargetDelegate] = useState<string>('');
  const [editMonthlyIqdTarget, setEditMonthlyIqdTarget] = useState<string>('');
  const [editMonthlyIqdSales, setEditMonthlyIqdSales] = useState<string>('');
  const [editTargetShopsCount, setEditTargetShopsCount] = useState<string>('');
  const [editExtraProductName, setEditExtraProductName] = useState<string>('جبن مسدمر مثلث 90 غم');
  const [editExtraProductCustomersTarget, setEditExtraProductCustomersTarget] = useState<string>('');
  const [isSavingExtraTargets, setIsSavingExtraTargets] = useState<boolean>(false);

  // Specific product modal state
  const [showEditSpecificProductModal, setShowEditSpecificProductModal] = useState<boolean>(false);
  const [editSpecificProductDelegate, setEditSpecificProductDelegate] = useState<string>('');
  const [editSpecificTargetPieces, setEditSpecificTargetPieces] = useState<string>('');
  const [editSpecificSalesPieces, setEditSpecificSalesPieces] = useState<string>('');
  const [editSpecificTargetCartons, setEditSpecificTargetCartons] = useState<string>('');
  const [editSpecificSalesCartons, setEditSpecificSalesCartons] = useState<string>('');
  const [editSpecificTargetShops, setEditSpecificTargetShops] = useState<string>('');
  const [editSpecificActualShops, setEditSpecificActualShops] = useState<string>('');
  const [isSavingSpecificProductModal, setIsSavingSpecificProductModal] = useState<boolean>(false);

  // Inline editing state for Admin
  const [editingCell, setEditingCell] = useState<{
    delegateName: string;
    categoryName: string;
    field: 'monthlyTarget' | 'monthlySales';
  } | null>(null);
  const [editValue, setEditValue] = useState<string>('');

  // Keep activeDelegate in sync with role
  useEffect(() => {
    if (!isAdmin && currentUser?.name) {
      setActiveDelegate(currentUser.name);
    }
  }, [isAdmin, currentUser]);

  // Keep local inputs synced with config updates
  useEffect(() => {
    if (config.workingDays !== undefined) setInputWorkingDays(config.workingDays);
    if (config.remainingDays !== undefined) setInputRemainingDays(config.remainingDays);
    if (typeof config.expiryBonusPercent === 'number') setInputExpiryBonusPercent(config.expiryBonusPercent);
  }, [config]);

  // 1. Listen for report11_targets from Firestore
  useEffect(() => {
    if (isGlobalQuotaExceeded()) return;

    const unsubTargets = sharedOnSnapshot(
      'col:report11_targets',
      collection(db, 'report11_targets'),
      (snapshot: any) => {
        const rawList: Report11CategoryTarget[] = [];
        snapshot.forEach((docSnap: any) => {
          const data = docSnap.data() as Report11CategoryTarget;
          if (data && data.delegateName && data.categoryName) {
            rawList.push({ ...data, id: docSnap.id });
          }
        });

        const dedupedList = dedupeReport11Targets(rawList);
        // Keep report11_targets strictly synced with Firestore and Excel uploads
        setCategoryTargets(dedupedList);
        try {
          localStorage.setItem('cache_report11_targets', JSON.stringify(dedupedList));
        } catch {}
      },
      (err: any) => logFirestoreErrorGracefully(err, 'report11_targets'),
      'report11_targets'
    );

    // 2. Listen for report11_config
    const unsubConfig = safeOnSnapshot(
      doc(db, 'app_settings', 'report11_config'),
      (snap: any) => {
        if (snap.exists()) {
          const data = snap.data() as Report11Config;
          if (data) {
            setConfig(prev => ({
              workingDays: typeof data.workingDays === 'number' ? data.workingDays : prev.workingDays,
              remainingDays: typeof data.remainingDays === 'number' ? data.remainingDays : prev.remainingDays,
              expiryBonusPercent: typeof data.expiryBonusPercent === 'number' ? data.expiryBonusPercent : prev.expiryBonusPercent,
              updatedAt: data.updatedAt,
              updatedBy: data.updatedBy
            }));
            try {
              localStorage.setItem('cache_report11_config', JSON.stringify(data));
            } catch {}
          }
        }
      },
      (err: any) => logFirestoreErrorGracefully(err, 'report11_config'),
      'report11_config'
    );

    const unsubExtra = safeOnSnapshot(
      collection(db, 'delegate_monthly_extra_targets'),
      (snap: any) => {
        const list: any[] = [];
        snap.forEach((d: any) => list.push({ ...d.data(), id: d.id }));
        const deduped = dedupeDelegateRecords(list);
        setExtraTargetsList(deduped);
        try {
          localStorage.setItem('cache_report11_extra_targets', JSON.stringify(deduped));
        } catch {}
      },
      (err: any) => logFirestoreErrorGracefully(err, 'delegate_monthly_extra_targets'),
      'delegate_monthly_extra_targets'
    );

    const unsubInc = safeOnSnapshot(
      collection(db, 'delegate_incentives'),
      (snap: any) => {
        const list: any[] = [];
        snap.forEach((d: any) => list.push({ ...d.data(), id: d.id }));
        const deduped = dedupeDelegateRecords(list);
        setDelegateIncentives(deduped);
        try {
          localStorage.setItem('cache_report11_incentives', JSON.stringify(deduped));
        } catch {}
      },
      (err: any) => logFirestoreErrorGracefully(err, 'delegate_incentives'),
      'delegate_incentives'
    );

    const unsubSpec = safeOnSnapshot(
      collection(db, 'specific_product_targets'),
      (snap: any) => {
        const list: any[] = [];
        snap.forEach((d: any) => list.push({ ...d.data(), id: d.id }));
        const deduped = dedupeDelegateRecords(list);
        setSpecificProductTargets(deduped);
        try {
          localStorage.setItem('cache_specific_product_targets', JSON.stringify(deduped));
        } catch {}
      },
      (err: any) => logFirestoreErrorGracefully(err, 'specific_product_targets'),
      'specific_product_targets'
    );

    const unsubSpecName = safeOnSnapshot(
      doc(db, 'app_settings', 'specific_product_name'),
      (snap: any) => {
        const name = (snap.exists() && snap.data()?.productName)
          ? String(snap.data().productName).trim()
          : 'جبن اماه 200 غم';
        setSpecificProductName(name);
        setTempSpecificProductName(name);
        try {
          localStorage.setItem('cache_specific_product_name', name);
        } catch {}
      },
      (err: any) => logFirestoreErrorGracefully(err, 'specific_product_name'),
      'specific_product_name'
    );
    const todayStr = new Date().toISOString().split('T')[0];
    const qComp = query(collection(db, 'daily_sales_completion'), where('date', '==', todayStr));
    const unsubCompletion = safeOnSnapshot(
      qComp,
      (snap: any) => {
        const map: Record<string, boolean> = {};
        snap.forEach((d: any) => {
          const data = d.data();
          if (data && data.delegate) {
            const del = String(data.delegate).trim();
            map[normalizeArabic(del)] = true;
            map[del] = true;
          }
        });
        setCompletedDelegatesMap(map);
      },
      (err: any) => logFirestoreErrorGracefully(err, 'daily_sales_completion'),
      'Report11Screen-completion'
    );

    const unsubAutoLockTime = safeOnSnapshot(
      doc(db, 'settings', 'auto_lock_time'),
      (docSnap: any) => {
        if (docSnap.exists()) {
          setWeeklySchedule(parseClosingScheduleFromDoc(docSnap.data(), '21:00'));
        }
      },
      (err: any) => logFirestoreErrorGracefully(err, 'auto_lock_time'),
      'Report11Screen-auto-lock'
    );

    return () => {
      unsubTargets();
      unsubConfig();
      unsubExtra();
      unsubInc();
      unsubSpec();
      unsubSpecName();
      unsubCompletion();
      unsubAutoLockTime();
    };
  }, []);

  // Save Working Days and Remaining Days
  const handleSaveConfig = async () => {
    setIsSavingConfig(true);
    const newConfig: Report11Config = {
      workingDays: Math.max(1, Number(inputWorkingDays) || 26),
      remainingDays: Math.max(1, Number(inputRemainingDays) || 1),
      expiryBonusPercent: typeof config.expiryBonusPercent === 'number' ? config.expiryBonusPercent : 10,
      updatedAt: new Date().toISOString(),
      updatedBy: currentUser?.name || 'الأدمن'
    };

    setConfig(newConfig);
    try {
      localStorage.setItem('cache_report11_config', JSON.stringify(newConfig));
      await setDoc(doc(db, 'app_settings', 'report11_config'), newConfig, { merge: true });
      setUserMessage('تم حفظ وتحديث أيام العمل والأيام المتبقية بنجاح ومزامنتها لجميع المندوبين ⏱️✅');
    } catch (err) {
      console.error('Error saving report11 config:', err);
      setUserMessage('حدث خطأ أثناء حفظ أيام العمل');
    } finally {
      setIsSavingConfig(false);
    }
  };

  // Save isolated expiry bonus percentage inside total incentives
  const handleSaveExpiryBonusPercent = async () => {
    const parsed = Number(inputExpiryBonusPercent);
    const clampedRate = Number.isFinite(parsed) ? Math.min(30, Math.max(0, Math.round(parsed * 100) / 100)) : 10;
    setIsSavingExpiryBonusPercent(true);
    const patch = {
      expiryBonusPercent: clampedRate,
      updatedAt: new Date().toISOString(),
      updatedBy: currentUser?.name || 'الأدمن'
    };
    const nextConfig: Report11Config = { ...config, ...patch };
    setConfig(nextConfig);
    setInputExpiryBonusPercent(clampedRate);
    try {
      localStorage.setItem('cache_report11_config', JSON.stringify(nextConfig));
      await setDoc(doc(db, 'app_settings', 'report11_config'), patch, { merge: true });
      setUserMessage(`تم حفظ نسبة مكافأة الاكسبايرات (${clampedRate}%) ومزامنتها لجميع المندوبين ✅`);
    } catch (err) {
      console.error('Error saving expiryBonusPercent:', err);
      setUserMessage('حدث خطأ أثناء حفظ نسبة مكافأة الاكسبايرات');
    } finally {
      setIsSavingExpiryBonusPercent(false);
    }
  };



  // Daily Sales calculation for today from invoices:
  // Grouped by delegateName and matched to the 15 categories
  const todayDateString = useMemo(() => {
    return selectedDate || new Date().toISOString().split('T')[0];
  }, [selectedDate]);

  const salesPool = useMemo(() => {
    // If allSalesEntries is available, use it; otherwise fallback to salesEntries
    if (allSalesEntries && allSalesEntries.length > 0) return allSalesEntries;
    return salesEntries;
  }, [allSalesEntries, salesEntries]);

  // Map: delegateName -> categoryName -> total sales kg for today
  const dailySalesByDelegateAndCat = useMemo(() => {
    const map: Record<string, Record<string, number>> = {};

    // Initialize all delegates and categories
    delegateNamesList.forEach(del => {
      map[del] = {};
      REPORT_11_CATEGORIES.forEach(cat => {
        map[del][cat] = 0;
      });
    });

    salesPool.forEach(entry => {
      if (entry.status === 'cancelled') return;
      if (entry.dateString !== todayDateString) return;

      const delName = entry.delegateName ? entry.delegateName.trim() : '';
      if (!delName) return;

      // Find matched delegate
      const matchedDel = delegateNamesList.find(
        d => normalizeArabic(d) === normalizeArabic(delName)
      ) || delName;

      if (!map[matchedDel]) {
        map[matchedDel] = {};
        REPORT_11_CATEGORIES.forEach(cat => {
          map[matchedDel][cat] = 0;
        });
      }

      const matchedCat = matchSalesEntryToReport11Category(entry);
      if (matchedCat) {
        const weight = Number(entry.totalWeightKg) || 0;
        map[matchedDel][matchedCat] = (map[matchedDel][matchedCat] || 0) + weight;
      }
    });

    return map;
  }, [salesPool, todayDateString, delegateNamesList]);

  // Compute full table rows for a specific delegate
  const getDelegateTableData = useCallback((delName: string) => {
    const remainingDays = Math.max(1, config.remainingDays || 1);
    const delNorm = normalizeArabic(delName);

    let totalMonthlyTarget = 0;
    let totalMonthlySales = 0;
    let totalRemainingMonthly = 0;
    let totalDailyTarget = 0;
    let totalDailySales = 0;

    const rows = REPORT_11_CATEGORIES.map(categoryName => {
      const catNorm = normalizeArabic(categoryName);

      // Find target record using robust category matcher
      const targetObj = categoryTargets.find(
        t => {
          if (normalizeArabic(t.delegateName) !== delNorm) return false;
          return isMatchingReport11Category(t.categoryName, categoryName);
        }
      );

      const monthlyTarget = targetObj ? (Number(targetObj.monthlyTarget) || 0) : 0;
      const monthlySales = targetObj ? (Number(targetObj.monthlySales) || 0) : 0;
      
      // المتبقي من الهدف الشهري
      const remainingMonthly = Math.max(0, monthlyTarget - monthlySales);
      
      // التاركت اليومي = المتبقي من الهدف الشهري / عدد الأيام المتبقية
      const dailyTarget = remainingDays > 0 ? (remainingMonthly / remainingDays) : 0;
      
      // المبيعات اليومية من الفواتير لليوم
      const dailySales = (dailySalesByDelegateAndCat[delName] && dailySalesByDelegateAndCat[delName][categoryName]) || 0;

      // النسب المئوية
      const dailyPct = dailyTarget > 0 ? (dailySales / dailyTarget) * 100 : 0;
      const monthlyPct = monthlyTarget > 0 ? (monthlySales / monthlyTarget) * 100 : 0;

      totalMonthlyTarget += monthlyTarget;
      totalMonthlySales += monthlySales;
      totalRemainingMonthly += remainingMonthly;
      totalDailyTarget += dailyTarget;
      totalDailySales += dailySales;

      return {
        categoryName,
        monthlyTarget,
        monthlySales,
        remainingMonthly,
        dailyTarget,
        dailySales,
        dailyPct,
        monthlyPct
      };
    });

    const totalDailyPct = totalDailyTarget > 0 ? (totalDailySales / totalDailyTarget) * 100 : 0;
    const totalMonthlyPct = totalMonthlyTarget > 0 ? (totalMonthlySales / totalMonthlyTarget) * 100 : 0;

    return {
      delegateName: delName,
      rows,
      totals: {
        totalMonthlyTarget,
        totalMonthlySales,
        totalRemainingMonthly,
        totalDailyTarget,
        totalDailySales,
        totalDailyPct,
        totalMonthlyPct
      }
    };
  }, [categoryTargets, config.remainingDays, dailySalesByDelegateAndCat]);

  // Aggregated Supervisor Table Data (Sums up daily and monthly sales & targets of all delegates across all 15 categories)
  const supervisorTableData = useMemo(() => {
    let totalMonthlyTarget = 0;
    let totalMonthlySales = 0;
    let totalRemainingMonthly = 0;
    let totalDailyTarget = 0;
    let totalDailySales = 0;

    const remainingDays = Math.max(1, config.remainingDays || 1);

    const rows = REPORT_11_CATEGORIES.map(categoryName => {
      let catMonthlyTarget = 0;
      let catMonthlySales = 0;
      let catDailySales = 0;

      delegateNamesList.forEach(del => {
        const delNorm = normalizeArabic(del);
        const targetObj = categoryTargets.find(t => {
          if (normalizeArabic(t.delegateName) !== delNorm) return false;
          return isMatchingReport11Category(t.categoryName, categoryName);
        });

        if (targetObj) {
          catMonthlyTarget += Number(targetObj.monthlyTarget) || 0;
          catMonthlySales += Number(targetObj.monthlySales) || 0;
        }

        const dSales = (dailySalesByDelegateAndCat[del] && dailySalesByDelegateAndCat[del][categoryName]) || 0;
        catDailySales += dSales;
      });

      const remainingMonthly = Math.max(0, catMonthlyTarget - catMonthlySales);
      const catDailyTarget = remainingDays > 0 ? (remainingMonthly / remainingDays) : 0;
      const dailyPct = catDailyTarget > 0 ? (catDailySales / catDailyTarget) * 100 : 0;
      const monthlyPct = catMonthlyTarget > 0 ? (catMonthlySales / catMonthlyTarget) * 100 : 0;

      totalMonthlyTarget += catMonthlyTarget;
      totalMonthlySales += catMonthlySales;
      totalRemainingMonthly += remainingMonthly;
      totalDailyTarget += catDailyTarget;
      totalDailySales += catDailySales;

      return {
        categoryName,
        monthlyTarget: catMonthlyTarget,
        monthlySales: catMonthlySales,
        remainingMonthly,
        dailyTarget: catDailyTarget,
        dailySales: catDailySales,
        dailyPct,
        monthlyPct
      };
    });

    const totalDailyPct = totalDailyTarget > 0 ? (totalDailySales / totalDailyTarget) * 100 : 0;
    const totalMonthlyPct = totalMonthlyTarget > 0 ? (totalMonthlySales / totalMonthlyTarget) * 100 : 0;

    return {
      delegateName: 'تاركت المشرف (إجمالي المندوبين)',
      isSupervisor: true,
      rows,
      totals: {
        totalMonthlyTarget,
        totalMonthlySales,
        totalRemainingMonthly,
        totalDailyTarget,
        totalDailySales,
        totalDailyPct,
        totalMonthlyPct
      }
    };
  }, [delegateNamesList, categoryTargets, config.remainingDays, dailySalesByDelegateAndCat]);

  // Current delegate table data
  const currentTable = useMemo(() => {
    if (activeDelegate === '__SUPERVISOR__') {
      return supervisorTableData;
    }
    return getDelegateTableData(activeDelegate);
  }, [activeDelegate, supervisorTableData, getDelegateTableData]);

  // Daily target achievement status per delegate
  const delegatesDailyStatus = useMemo(() => {
    const statusMap: Record<string, {
      totalDailyTarget: number;
      totalDailySales: number;
      totalDailyPct: number;
      isAchieved: boolean;
      remainingDaily: number;
    }> = {};

    delegateNamesList.forEach(del => {
      const t = getDelegateTableData(del);
      const target = t.totals.totalDailyTarget;
      const sales = t.totals.totalDailySales;
      const pct = t.totals.totalDailyPct;
      const isAchieved = target <= 0 || sales >= target;
      const remainingDaily = Math.max(0, target - sales);
      statusMap[del] = {
        totalDailyTarget: target,
        totalDailySales: sales,
        totalDailyPct: pct,
        isAchieved,
        remainingDaily
      };
    });

    return statusMap;
  }, [delegateNamesList, getDelegateTableData]);

  // 1. All valid entries for today
  const entriesToday = useMemo(() => {
    return salesPool.filter(e => e.dateString === todayDateString && e.status !== 'cancelled');
  }, [salesPool, todayDateString]);

  // 2. Product price map for calculating retail & wholesale amounts
  const productPriceMap = useMemo(() => {
    const map = new Map<string, { retailPrice: number; wholesalePrice: number }>();
    productsList.forEach(p => {
      const pName = p.productName || (p as any).name || '';
      if (pName) {
        map.set(pName, {
          retailPrice: Number(p.retailPrice) || 0,
          wholesalePrice: Number(p.wholesalePrice) || 0
        });
      }
    });
    return map;
  }, [productsList]);

  // 3. Unified Daily Sales Report Data (Retail, Wholesale, and All Sales)
  const unifiedStats = useMemo(() => {
    return calculateUnifiedSalesStats(todayDateString, 'الكل');
  }, [calculateUnifiedSalesStats, todayDateString]);

  const {
    retailSalesList,
    wholesaleSalesList,
    allSalesList,
    totalRetailStats,
    totalWholesaleStats,
    totalAllStats
  } = useMemo(() => {
    const retailSalesList = delegateNamesList.map(name => {
      const b = unifiedStats.delegatesBreakdown[name] || { retailInvoicesCount: 0, retailSalesWeight: 0, retailSalesPrice: 0 };
      return {
        name,
        count: b.retailInvoicesCount,
        weight: b.retailSalesWeight,
        amount: b.retailSalesPrice
      };
    }).sort((a, b) => b.weight - a.weight);

    const wholesaleSalesList = delegateNamesList.map(name => {
      const b = unifiedStats.delegatesBreakdown[name] || { wholesaleInvoicesCount: 0, wholesaleSalesWeight: 0, wholesaleSalesPrice: 0 };
      return {
        name,
        count: b.wholesaleInvoicesCount,
        weight: b.wholesaleSalesWeight,
        amount: b.wholesaleSalesPrice
      };
    }).sort((a, b) => b.weight - a.weight);

    const allSalesList = delegateNamesList.map(name => {
      const b = unifiedStats.delegatesBreakdown[name] || { totalInvoicesCount: 0, totalSalesWeight: 0, totalSalesPrice: 0 };
      return {
        name,
        count: b.totalInvoicesCount,
        weight: b.totalSalesWeight,
        amount: b.totalSalesPrice
      };
    }).sort((a, b) => b.weight - a.weight);

    const totalRetailStats = {
      count: unifiedStats.retailInvoicesCount,
      weight: unifiedStats.retailSalesWeight,
      amount: unifiedStats.retailSalesPrice,
    };

    const totalWholesaleStats = {
      count: unifiedStats.wholesaleInvoicesCount,
      weight: unifiedStats.wholesaleSalesWeight,
      amount: unifiedStats.wholesaleSalesPrice,
    };

    const totalAllStats = {
      count: unifiedStats.totalInvoicesCount,
      weight: unifiedStats.totalSalesWeight,
      amount: unifiedStats.totalSalesPrice,
    };

    return {
      retailSalesList,
      wholesaleSalesList,
      allSalesList,
      totalRetailStats,
      totalWholesaleStats,
      totalAllStats
    };
  }, [delegateNamesList, unifiedStats]);

  // Daily sales breakdown for Dairy (الألبان) & Frozen (المجمدات) summary tables
  const CRISPY_PRODUCT_CODES = useMemo(
    () =>
      new Set([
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
      ]),
    []
  );

  const BURGER_PRODUCT_CODES = useMemo(
    () =>
      new Set([
        '30016296',
        '30016297',
        '30008384',
        '30008385',
        '30015281',
        '30015280',
        '30002294',
        '30002322',
        '30015799',
      ]),
    []
  );

  const dailyCategoryGroupsSummary = useMemo(() => {
    const dairyOrder = ['جبن', 'دوغ', 'قشطة', 'حليب', 'لبن'] as const;
    const frozenOrder = ['صوصج', 'مقرمش', 'جبن بيتزا', 'بركر', 'خضراوات مجمدة و فنكر'] as const;

    const dairy: Record<(typeof dairyOrder)[number], { weight: number; amount: number }> = {
      'جبن': { weight: 0, amount: 0 },
      'دوغ': { weight: 0, amount: 0 },
      'قشطة': { weight: 0, amount: 0 },
      'حليب': { weight: 0, amount: 0 },
      'لبن': { weight: 0, amount: 0 },
    };

    const frozen: Record<(typeof frozenOrder)[number], { weight: number; amount: number }> = {
      'صوصج': { weight: 0, amount: 0 },
      'مقرمش': { weight: 0, amount: 0 },
      'جبن بيتزا': { weight: 0, amount: 0 },
      'بركر': { weight: 0, amount: 0 },
      'خضراوات مجمدة و فنكر': { weight: 0, amount: 0 },
    };

    salesPool.forEach((entry) => {
      if (entry.dateString !== todayDateString) return;
      if (entry.status === 'cancelled') return;
      if (isExcludedReportDelegate(entry.delegateName)) return;

      const cat = normalizeArabic(entry.categoryName || '');
      const prod = normalizeArabic(entry.productName || '');
      const combined = `${cat} ${prod}`;

      const isRetail = entry.priceMode !== 'wholesale';
      const normalizedEntryCode = parseArabicDigits(String(entry.productCode || ''))
        .trim()
        .replace(/\s+/g, '');
      const matchedProd =
        (normalizedEntryCode
          ? productsList.find(
              (p) =>
                parseArabicDigits(String(p.productCode || ''))
                  .trim()
                  .replace(/\s+/g, '') === normalizedEntryCode
            )
          : undefined) ||
        productsList.find((p) => p.productName === entry.productName);
      const effectiveCode =
        normalizedEntryCode ||
        parseArabicDigits(String(matchedProd?.productCode || ''))
          .trim()
          .replace(/\s+/g, '');

      const weight = Number(entry.totalWeightKg) || 0;
      const amount = entry.isGift
        ? 0
        : (() => {
            const unitPrice = getEffectiveEntryUnitPrice(
              entry,
              matchedProd,
              isRetail ? 'retail' : 'wholesale'
            );
            return unitPrice * (Number(entry.quantity) || 0);
          })();

      // 1. Frozen items (مبيعات التجميد - مفرد فقط):
      // Always return on Frozen matches so wholesale Frozen items never fall through to Dairy.

      // 1a. Crispy (مقرمش) strictly by the 19 specified product codes (retail only)
      if (effectiveCode && CRISPY_PRODUCT_CODES.has(effectiveCode)) {
        if (isRetail) {
          frozen['مقرمش'].weight += weight;
          frozen['مقرمش'].amount += amount;
        }
        return;
      }

      // 1a-2. Burger (بركر) strictly by the 9 specified product codes (retail only)
      if (effectiveCode && BURGER_PRODUCT_CODES.has(effectiveCode)) {
        if (isRetail) {
          frozen['بركر'].weight += weight;
          frozen['بركر'].amount += amount;
        }
        return;
      }

      // 1b. Pizza cheese (جبن بيتزا) checked before generic Dairy cheese
      if (
        combined.includes('جبن بيتزا') ||
        combined.includes('جبنه بيتزا') ||
        combined.includes('موزاريلا') ||
        (cat.includes('جبن بيتزا') && !combined.includes('جاهز'))
      ) {
        if (isRetail) {
          frozen['جبن بيتزا'].weight += weight;
          frozen['جبن بيتزا'].amount += amount;
        }
        return;
      }

      // 1c. Sausage (صوصج)
      if (
        combined.includes('صوصج') ||
        combined.includes('سجق') ||
        combined.includes('سوسج') ||
        combined.includes('نقانق') ||
        cat === 'صوصج'
      ) {
        if (isRetail) {
          frozen['صوصج'].weight += weight;
          frozen['صوصج'].amount += amount;
        }
        return;
      }

      // 1d. Burger (بركر) is counted strictly via BURGER_PRODUCT_CODES above.

      // 1e. Frozen vegetables & fries (خضراوات مجمدة و فنكر)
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
        if (isRetail) {
          frozen['خضراوات مجمدة و فنكر'].weight += weight;
          frozen['خضراوات مجمدة و فنكر'].amount += amount;
        }
        return;
      }

      // 2. Dairy items via existing Report 11 category matching
      const matchedCat = matchSalesEntryToReport11Category(entry);
      if (matchedCat === 'جبن ويلي' || matchedCat === 'جبن 1') {
        dairy['جبن'].weight += weight;
        dairy['جبن'].amount += amount;
      } else if (matchedCat === 'دوغ') {
        dairy['دوغ'].weight += weight;
        dairy['دوغ'].amount += amount;
      } else if (matchedCat === 'قشطة') {
        dairy['قشطة'].weight += weight;
        dairy['قشطة'].amount += amount;
      } else if (matchedCat === 'حليب بطل' || matchedCat === 'حليب باكيت' || combined.includes('حليب')) {
        dairy['حليب'].weight += weight;
        dairy['حليب'].amount += amount;
      } else if (matchedCat === 'لبن') {
        dairy['لبن'].weight += weight;
        dairy['لبن'].amount += amount;
      }
    });

    const dairyRows = dairyOrder.map((label) => ({
      label,
      weight: dairy[label].weight,
      amount: dairy[label].amount,
    }));

    const frozenRows = frozenOrder.map((label) => ({
      label,
      weight: frozen[label].weight,
      amount: frozen[label].amount,
    }));

    const dairyTotalWeight = dairyRows.reduce((sum, r) => sum + r.weight, 0);
    const dairyTotalAmount = dairyRows.reduce((sum, r) => sum + r.amount, 0);

    const frozenTotalWeight = frozenRows.reduce((sum, r) => sum + r.weight, 0);
    const frozenTotalAmount = frozenRows.reduce((sum, r) => sum + r.amount, 0);

    return {
      dairyRows,
      dairyTotalWeight,
      dairyTotalAmount,
      frozenRows,
      frozenTotalWeight,
      frozenTotalAmount,
    };
  }, [salesPool, todayDateString, productsList, CRISPY_PRODUCT_CODES, BURGER_PRODUCT_CODES]);

  const todayDayName = useMemo(() => {
    try {
      const [y, m, d] = todayDateString.split('-').map(Number);
      const dateObj = new Date(y, m - 1, d);
      const dayIndex = dateObj.getDay();
      const ARABIC_DAYS = ['الأحد', 'الإثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
      return ARABIC_DAYS[dayIndex] || '';
    } catch {
      return '';
    }
  }, [todayDateString]);

  // 4. Total Delegate Daily Report Metrics (عدد الفواتير، وزن المبيعات اليومي، الهدف اليومي، والنسبة، ومحلات المسار والمتبقي)
  const delegateDailySummaryList = useMemo(() => {
    const normTodayDay = normalizeArabic(todayDayName);

    return delegateNamesList.map(name => {
      const delTable = getDelegateTableData(name);
      const b = unifiedStats.delegatesBreakdown[name];
      const invoiceCount = b ? b.totalInvoicesCount : 0;
      const dailySalesWeight = b ? b.totalSalesWeight : delTable.totals.totalDailySales;
      const dailyTarget = delTable.totals.totalDailyTarget;
      const pct = dailyTarget > 0 ? (dailySalesWeight / dailyTarget) * 100 : 0;
      const isAchieved = dailyTarget <= 0 || dailySalesWeight >= dailyTarget;
      const remaining = Math.max(0, dailyTarget - dailySalesWeight);

      // Route shops calculation for this delegate today — mirrors RoutesScreen.tsx (جدول المسارات) exact counting
      const normDel = normalizeArabic(name);
      const matchedAcc = delegateAccounts.find(
        acc =>
          (acc.delegateCode && normalizeArabic(acc.delegateCode) === normDel) ||
          (acc.username && normalizeArabic(acc.username) === normDel) ||
          (acc.delegateName && normalizeArabic(acc.delegateName) === normDel)
      );
      const matchCode = matchedAcc?.delegateCode ? normalizeArabic(matchedAcc.delegateCode) : '';
      const matchName = matchedAcc?.delegateName ? normalizeArabic(matchedAcc.delegateName) : '';
      const matchUser = matchedAcc?.username ? normalizeArabic(matchedAcc.username) : '';

      const delegateTodayRoutes = normTodayDay && normDel
        ? routes.filter(r => {
            const rDelName = normalizeArabic(r.delegateName || (r as any).delegate || '');
            const rDelCode = normalizeArabic(r.delegateCode || '');
            const isDelMatch =
              (rDelName !== '' && (
                rDelName === normDel ||
                rDelName.includes(normDel) ||
                normDel.includes(rDelName) ||
                (matchName !== '' && (rDelName === matchName || rDelName.includes(matchName))) ||
                (matchUser !== '' && (rDelName === matchUser || rDelName.includes(matchUser)))
              )) ||
              (rDelCode !== '' && (
                rDelCode === normDel ||
                rDelCode.includes(normDel) ||
                (matchCode !== '' && (rDelCode === matchCode || rDelCode.includes(matchCode))) ||
                (matchUser !== '' && (rDelCode === matchUser || rDelCode.includes(matchUser)))
              ));
            if (!isDelMatch) return false;

            const effDay = normalizeArabic(getEffectiveRouteDay(r) || r.path || '');
            if (!effDay) return false;
            return effDay.includes(normTodayDay) || normTodayDay.includes(effDay);
          })
        : [];

      const routeShopsCount = delegateTodayRoutes.length;
      const remainingRouteShops = Math.max(0, routeShopsCount - invoiceCount);

      return {
        name,
        invoiceCount,
        dailySalesWeight,
        dailyTarget,
        pct,
        isAchieved,
        remaining,
        routeShopsCount,
        remainingRouteShops
      };
    }).sort((a, b) => b.dailySalesWeight - a.dailySalesWeight);
  }, [delegateNamesList, getDelegateTableData, unifiedStats, routes, todayDayName, delegateAccounts]);

  // Scoped metrics for Comprehensive Daily Sales Report KPI cards (branch totals for admin/all, selected delegate when picked, or personal metrics for delegates)
  const comprehensiveSummaryMetrics = useMemo(() => {
    if (isAdmin && !isSpecificDelegateView) {
      return {
        count: totalAllStats.count,
        retailCount: totalRetailStats.count,
        wholesaleCount: totalWholesaleStats.count,
        weight: totalAllStats.weight,
        retailWeight: totalRetailStats.weight,
        wholesaleWeight: totalWholesaleStats.weight,
        amount: totalAllStats.amount,
        retailAmount: totalRetailStats.amount,
        wholesaleAmount: totalWholesaleStats.amount,
        dailyTarget: supervisorTableData.totals.totalDailyTarget,
        dailyPct: supervisorTableData.totals.totalDailyPct,
      };
    }

    const scopedName = isSpecificDelegateView ? activeDelegate : (currentUser?.name || '');
    const normUser = normalizeArabic(scopedName);
    const myRetail = retailSalesList.find(s => normalizeArabic(s.name) === normUser) || { count: 0, weight: 0, amount: 0 };
    const myWholesale = wholesaleSalesList.find(s => normalizeArabic(s.name) === normUser) || { count: 0, weight: 0, amount: 0 };
    const myAll = allSalesList.find(s => normalizeArabic(s.name) === normUser) || { count: 0, weight: 0, amount: 0 };
    const myDaily = delegateDailySummaryList.find(d => normalizeArabic(d.name) === normUser);
    const dailyTarget = myDaily ? myDaily.dailyTarget : getDelegateTableData(scopedName).totals.totalDailyTarget;
    const dailyPct = dailyTarget > 0 ? (myAll.weight / dailyTarget) * 100 : 0;

    return {
      count: myAll.count,
      retailCount: myRetail.count,
      wholesaleCount: myWholesale.count,
      weight: myAll.weight,
      retailWeight: myRetail.weight,
      wholesaleWeight: myWholesale.weight,
      amount: myAll.amount,
      retailAmount: myRetail.amount,
      wholesaleAmount: myWholesale.amount,
      dailyTarget,
      dailyPct,
    };
  }, [
    isAdmin,
    isSpecificDelegateView,
    activeDelegate,
    currentUser?.name,
    totalAllStats,
    totalRetailStats,
    totalWholesaleStats,
    supervisorTableData,
    retailSalesList,
    wholesaleSalesList,
    allSalesList,
    delegateDailySummaryList,
    getDelegateTableData,
  ]);

  // Active delegate's total summary for today
  const activeDelegateDailySummary = useMemo(() => {
    const targetName = activeDelegate === '__SUPERVISOR__'
      ? (delegateNamesList[0] || '')
      : activeDelegate;
    const found = delegateDailySummaryList.find(d => normalizeArabic(d.name) === normalizeArabic(targetName));
    if (found) return found;

    // Fallback
    const delTable = activeDelegate === '__SUPERVISOR__' ? supervisorTableData : getDelegateTableData(targetName);
    const delEntries = activeDelegate === '__SUPERVISOR__'
      ? entriesToday
      : entriesToday.filter(e => normalizeArabic(e.delegateName) === normalizeArabic(targetName));
    const invoiceCount = new Set(delEntries.map(e => `${e.dateString || ''}_${e.customerCode || e.customerName || e.invoiceId || e.id}`)).size;
    return {
      name: activeDelegate === '__SUPERVISOR__' ? 'تاركت المشرف (إجمالي المندوبين)' : targetName,
      invoiceCount,
      dailySalesWeight: delTable.totals.totalDailySales,
      dailyTarget: delTable.totals.totalDailyTarget,
      pct: delTable.totals.totalDailyPct,
      isAchieved: delTable.totals.totalDailyTarget <= 0 || delTable.totals.totalDailySales >= delTable.totals.totalDailyTarget,
      remaining: Math.max(0, delTable.totals.totalDailyTarget - delTable.totals.totalDailySales),
      routeShopsCount: 0,
      remainingRouteShops: 0
    };
  }, [activeDelegate, delegateDailySummaryList, supervisorTableData, getDelegateTableData, entriesToday, delegateNamesList]);

  // Overall totals for the branch delegates
  const branchDelegateDailyTotals = useMemo(() => {
    const invoiceCount = delegateDailySummaryList.reduce((s, d) => s + d.invoiceCount, 0);
    const dailySalesWeight = supervisorTableData.totals.totalDailySales;
    const dailyTarget = supervisorTableData.totals.totalDailyTarget;
    const pct = supervisorTableData.totals.totalDailyPct;
    const isAchieved = dailyTarget <= 0 || dailySalesWeight >= dailyTarget;
    const remaining = Math.max(0, dailyTarget - dailySalesWeight);
    const routeShopsCount = delegateDailySummaryList.reduce((s, d) => s + (d.routeShopsCount || 0), 0);
    const remainingRouteShops = delegateDailySummaryList.reduce((s, d) => s + (d.remainingRouteShops || 0), 0);

    return {
      name: 'الإجمالي العام للمندوبين',
      invoiceCount,
      dailySalesWeight,
      dailyTarget,
      pct,
      isAchieved,
      remaining,
      routeShopsCount,
      remainingRouteShops
    };
  }, [delegateDailySummaryList, supervisorTableData]);

  const currentMonthStr = useMemo(() => {
    return new Date().toISOString().slice(0, 7);
  }, []);

  // Compute stats for Section 2: الأهداف والمبيعات التراكمية الإضافية
  const extraTargetsStats = useMemo(() => {
    const isTotal = isAdmin && (viewMode === 'all' || activeDelegate === '__SUPERVISOR__' || activeDelegate === 'الكل' || !activeDelegate);
    const targetDelName = activeDelegate;

    const computeForDelegate = (delName: string) => {
      const delNorm = normalizeArabic(delName);
      const targetRecord = extraTargetsList.find(
        (t) => normalizeArabic(t.delegateName) === delNorm || t.delegateName === delName
      );

      const iqdTarget = targetRecord?.monthlyIqdTarget || 0;
      const iqdSalesOverride = targetRecord?.monthlyIqdSalesOverride;

      const delMonthSales = salesPool.filter((s) => {
        if (s.status === 'cancelled') return false;
        if (!s.dateString || !s.dateString.startsWith(currentMonthStr)) return false;
        return normalizeArabic(s.delegateName) === delNorm;
      });

      const actualIqdSales = delMonthSales.reduce((sum, s) => {
        const prod = productsList.find((p) => p.productName === s.productName);
        const price = getEffectiveEntryUnitPrice(s, prod);
        return sum + price * (s.quantity || 0);
      }, 0);

      const iqdSales = iqdSalesOverride !== undefined && iqdSalesOverride > 0 ? iqdSalesOverride : actualIqdSales;
      const iqdPct = iqdTarget > 0 ? (iqdSales / iqdTarget) * 100 : 0;

      const shopsTarget = targetRecord?.targetShopsCount || 0;
      const actualShopsOverride = targetRecord?.actualShopsCountOverride;

      const uniqueShopsSet = new Set(
        delMonthSales
          .map((s) => (s.customerCode || s.customerName || '').trim())
          .filter((name) => name.length > 0)
      );

      const shopsActual = actualShopsOverride !== undefined && actualShopsOverride > 0 ? actualShopsOverride : uniqueShopsSet.size;
      const shopsPct = shopsTarget > 0 ? (shopsActual / shopsTarget) * 100 : 0;

      const extraProdName = targetRecord?.extraProductName || 'جبن مسدمر مثلث 90 غم';
      const extraCustTarget = targetRecord?.extraProductCustomersTarget || 0;
      const extraCustActualOverride = targetRecord?.extraProductCustomersActualOverride;

      const normProdName = normalizeArabic(extraProdName);
      const extraCustSet = new Set(
        delMonthSales
          .filter((s) => {
            const pNorm = normalizeArabic(s.productName || '');
            const cNorm = normalizeArabic(s.categoryName || '');
            return pNorm === normProdName || cNorm === normProdName || pNorm.includes(normProdName);
          })
          .map((s) => (s.customerCode || s.customerName || '').trim())
          .filter((name) => name.length > 0)
      );

      const extraCustActual = extraCustActualOverride !== undefined && extraCustActualOverride > 0 ? extraCustActualOverride : extraCustSet.size;
      const extraCustPct = extraCustTarget > 0 ? (extraCustActual / extraCustTarget) * 100 : 0;

      return {
        delegateName: delName,
        iqdTarget,
        iqdSales,
        iqdPct,
        shopsTarget,
        shopsActual,
        shopsPct,
        extraProdName,
        extraCustTarget,
        extraCustActual,
        extraCustPct,
      };
    };

    if (!isTotal && targetDelName && targetDelName !== 'الكل' && targetDelName !== '__SUPERVISOR__') {
      const single = computeForDelegate(targetDelName);
      return {
        title: 'الأهداف والمبيعات التراكمية الإضافية',
        isTotal: false,
        ...single,
        delegateBreakdown: [] as Array<ReturnType<typeof computeForDelegate>>,
      };
    } else {
      const delegateBreakdown = delegateNamesList.map((delName) => computeForDelegate(delName));
      const sumIqdTarget = delegateBreakdown.reduce((s, d) => s + d.iqdTarget, 0);
      const sumIqdSales = delegateBreakdown.reduce((s, d) => s + d.iqdSales, 0);
      const sumShopsTarget = delegateBreakdown.reduce((s, d) => s + d.shopsTarget, 0);
      const sumShopsActual = delegateBreakdown.reduce((s, d) => s + d.shopsActual, 0);
      const sumExtraCustTarget = delegateBreakdown.reduce((s, d) => s + d.extraCustTarget, 0);
      const sumExtraCustActual = delegateBreakdown.reduce((s, d) => s + d.extraCustActual, 0);
      const commonExtraProdName = delegateBreakdown.find((d) => d.extraProdName)?.extraProdName || 'جبن مسدمر مثلث 90 غم';

      const iqdPct = sumIqdTarget > 0 ? (sumIqdSales / sumIqdTarget) * 100 : 0;
      const shopsPct = sumShopsTarget > 0 ? (sumShopsActual / sumShopsTarget) * 100 : 0;
      const extraCustPct = sumExtraCustTarget > 0 ? (sumExtraCustActual / sumExtraCustTarget) * 100 : 0;

      return {
        title: 'الأهداف والمبيعات التراكمية الإضافية',
        isTotal: true,
        delegateName: 'مجموع كافة المندوبين',
        iqdTarget: sumIqdTarget,
        iqdSales: sumIqdSales,
        iqdPct,
        shopsTarget: sumShopsTarget,
        shopsActual: sumShopsActual,
        shopsPct,
        extraProdName: commonExtraProdName,
        extraCustTarget: sumExtraCustTarget,
        extraCustActual: sumExtraCustActual,
        extraCustPct,
        delegateBreakdown,
      };
    }
  }, [
    isAdmin,
    viewMode,
    activeDelegate,
    extraTargetsList,
    salesPool,
    currentMonthStr,
    productsList,
    delegateNamesList,
  ]);

  // Compute stats for Section 3: تاركت اضافي للمنتج المحدد
  const specificProductStats = useMemo(() => {
    const isAggregated = isAdmin && (viewMode === 'all' || activeDelegate === 'الكل');
    const activeProdName = specificProductName || 'جبن اماه 200 غم';
    const matchedProd = productsList.find(
      (p) => normalizeArabic(p.productName) === normalizeArabic(activeProdName) || p.productName === activeProdName
    );
    const cartonQty = matchedProd?.cartonQuantity ? Number(matchedProd.cartonQuantity) : 0;

    const delegateBreakdown = delegateNamesList.map((del) => {
      const normDel = normalizeArabic(del);
      const record = specificProductTargets.find(
        (t) => normalizeArabic(t.delegateName || '') === normDel || t.delegateName === del
      );

      const delMonthSales = salesPool.filter((s) => {
        if (s.status === 'cancelled') return false;
        if (!s.dateString || !s.dateString.startsWith(currentMonthStr)) return false;
        return normalizeArabic(s.delegateName) === normDel;
      });

      const prodSalesEntries = delMonthSales.filter((s) => {
        const pNorm = normalizeArabic(s.productName || '');
        const normTarget = normalizeArabic(activeProdName);
        return pNorm === normTarget || pNorm.includes(normTarget) || normTarget.includes(pNorm);
      });

      const calculatedSalesPieces = prodSalesEntries.reduce((sum, s) => sum + (s.quantity || 0), 0);
      const salesPieces = record?.salesPiecesOverride !== undefined && record.salesPiecesOverride > 0
        ? record.salesPiecesOverride
        : calculatedSalesPieces;

      let salesCartons = record?.salesCartonsOverride || 0;
      if (salesCartons === 0 && cartonQty > 0 && salesPieces > 0) {
        salesCartons = parseFloat((salesPieces / cartonQty).toFixed(0));
      }

      let targetPieces = record?.targetPieces || 0;
      let targetCartons = record?.targetCartons || 0;
      if (targetPieces === 0 && targetCartons > 0 && cartonQty > 0) {
        targetPieces = Math.round(targetCartons * cartonQty);
      } else if (targetCartons === 0 && targetPieces > 0 && cartonQty > 0) {
        targetCartons = parseFloat((targetPieces / cartonQty).toFixed(0));
      }

      const salesPct = targetPieces > 0 ? (salesPieces / targetPieces) * 100 : (targetCartons > 0 ? (salesCartons / targetCartons) * 100 : 0);

      const targetShops = record?.targetShops || 0;
      const uniqueShops = new Set(
        prodSalesEntries
          .map((s) => (s.customerCode || s.customerName || '').trim())
          .filter((name) => name.length > 0)
      );

      const actualShops = record?.actualShopsOverride !== undefined && record.actualShopsOverride > 0
        ? record.actualShopsOverride
        : uniqueShops.size;

      const shopsPct = targetShops > 0 ? (actualShops / targetShops) * 100 : 0;

      return {
        delegateName: del,
        targetPieces,
        salesPieces,
        salesPct,
        targetCartons,
        salesCartons,
        targetShops,
        actualShops,
        shopsPct,
      };
    }).sort((a, b) => b.salesPieces - a.salesPieces);

    if (isAggregated) {
      const targetPieces = delegateBreakdown.reduce((sum, d) => sum + d.targetPieces, 0);
      const salesPieces = delegateBreakdown.reduce((sum, d) => sum + d.salesPieces, 0);
      const targetCartons = delegateBreakdown.reduce((sum, d) => sum + d.targetCartons, 0);
      const salesCartons = delegateBreakdown.reduce((sum, d) => sum + d.salesCartons, 0);
      const targetShops = delegateBreakdown.reduce((sum, d) => sum + d.targetShops, 0);
      const actualShops = delegateBreakdown.reduce((sum, d) => sum + d.actualShops, 0);

      const salesPct = targetPieces > 0 ? (salesPieces / targetPieces) * 100 : (targetCartons > 0 ? (salesCartons / targetCartons) * 100 : 0);
      const shopsPct = targetShops > 0 ? (actualShops / targetShops) * 100 : 0;

      return {
        productName: activeProdName,
        isAggregated: true,
        delegateName: 'مجموع كافة المندوبين',
        targetPieces,
        salesPieces,
        salesPct,
        targetCartons,
        salesCartons,
        targetShops,
        actualShops,
        shopsPct,
        delegateBreakdown,
      };
    } else {
      const single = delegateBreakdown.find((d) => normalizeArabic(d.delegateName) === normalizeArabic(activeDelegate)) || {
        delegateName: activeDelegate,
        targetPieces: 0,
        salesPieces: 0,
        salesPct: 0,
        targetCartons: 0,
        salesCartons: 0,
        targetShops: 0,
        actualShops: 0,
        shopsPct: 0,
      };

      return {
        productName: activeProdName,
        isAggregated: false,
        ...single,
        delegateBreakdown,
      };
    }
  }, [
    isAdmin,
    viewMode,
    specificProductName,
    productsList,
    delegateNamesList,
    specificProductTargets,
    salesPool,
    currentMonthStr,
    activeDelegate,
  ]);

  // Action Handlers
  const handleSaveSpecificProductName = async () => {
    const cleanName = tempSpecificProductName.trim();
    if (!cleanName) return;
    try {
      setIsSavingSpecificProductName(true);
      await setDoc(
        doc(db, 'app_settings', 'specific_product_name'),
        {
          productName: cleanName,
          updatedAt: new Date().toISOString(),
          updatedBy: currentUser?.name || 'الأدمن',
        },
        { merge: true }
      );
      setSpecificProductName(cleanName);
      try {
        localStorage.setItem('cache_specific_product_name', cleanName);
      } catch {}
      setUserMessage(`تم تعيين وحفظ المنتج المخصص (${cleanName}) بنجاح لكافة المندوبين ✅`);
    } catch (e) {
      console.error('Error saving specific product name:', e);
      setUserMessage('حدث خطأ أثناء حفظ اسم المنتج المخصص.');
    } finally {
      setIsSavingSpecificProductName(false);
    }
  };

  const handleSpecificProductExcelUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    try {
      setIsUploadingSpecificProductExcel(true);
      setSpecificProductUploadMessage(null);
      const buffer = await file.arrayBuffer();
      const workbook = XLSX.read(buffer, { type: 'array' });
      const firstSheetName = workbook.SheetNames[0];
      const worksheet = workbook.Sheets[firstSheetName];
      const rawRows = XLSX.utils.sheet_to_json<any[]>(worksheet, { header: 1, defval: '' });

      let headerRowIdx = 0;
      for (let r = 0; r < Math.min(rawRows.length, 15); r++) {
        const text = normalizeArabic((rawRows[r] || []).map((c: any) => String(c)).join(' '));
        if (text.includes('مندوب') || text.includes('delegate')) {
          headerRowIdx = r;
          break;
        }
      }

      const jsonData = XLSX.utils.sheet_to_json<any>(worksheet, { range: headerRowIdx, defval: '' });

      if (!jsonData || jsonData.length === 0) {
        setSpecificProductUploadMessage({ text: 'ملف الإكسل فارغ أو غير صالح!', type: 'error' });
        return;
      }

      const ops: Array<(batch: ReturnType<typeof writeBatch>) => void> = [];
      const uploadedRecordsMap = new Map<string, any>();
      let count = 0;
      const activeProdName = specificProductName || 'جبن اماه 200 غم';
      const nowIso = new Date().toISOString();

      jsonData.forEach((rawRowObj: any) => {
        const row = normalizeExcelRowKeys(rawRowObj);
        const rawDelegate = String(
          pickFirstNonEmpty(row, ['اسم المندوب', 'المندوب', 'مندوب', 'Delegate', 'delegateName']) || ''
        ).trim();

        if (!rawDelegate) return;
        const normDel = normalizeArabic(rawDelegate);
        if (normDel.startsWith('مجموع') || normDel.includes('اجمالي') || normDel === 'total') return;

        const matchedDel = delegateNamesList.find(
          (d) => normalizeArabic(d) === normDel || d.trim().toLowerCase() === rawDelegate.toLowerCase()
        ) || rawDelegate;

        const rowProdName = pickFirstNonEmpty(row, ['اسم المنتج', 'المنتج', 'الصنف']);
        const recordProdName = rowProdName ? String(rowProdName).trim() : activeProdName;

        const targetPieces = parseExcelNumeric(pickFirstNonEmpty(row, ['تاركت الصنف (قطعة)', 'تاركت القطعة', 'تاركت قطعة', 'تاركت (قطعة)', 'هدف الصنف (قطعة)'])) ?? 0;
        const salesPiecesOverride = parseExcelNumeric(pickFirstNonEmpty(row, ['مبيعات الصنف (قطعة)', 'مبيعات القطعة', 'مبيعات قطعة', 'مبيعات (قطعة)'])) ?? 0;
        const targetCartons = parseExcelNumeric(pickFirstNonEmpty(row, ['تاركت المنتج (كارتون)', 'تاركت الصنف (كارتون)', 'تاركت الكارتون', 'تاركت كارتون', 'تاركت (كارتون)'])) ?? 0;
        const salesCartonsOverride = parseExcelNumeric(pickFirstNonEmpty(row, ['مبيعات المنتج (كارتون)', 'مبيعات الصنف (كارتون)', 'مبيعات الكارتون', 'مبيعات كارتون', 'مبيعات (كارتون)'])) ?? 0;
        const targetShops = parseExcelNumeric(pickFirstNonEmpty(row, ['مطلوب تبيع لعدد محلات', 'تاركت المحلات', 'تاركت تغطية المحلات', 'هدف المحلات'])) ?? 0;
        const actualShopsOverride = parseExcelNumeric(pickFirstNonEmpty(row, ['تم بيع لعدد محلات', 'تم بيع لمحلات', 'محلات مباع لها', 'تغطية المحلات'])) ?? 0;

        const docKey = `del_${matchedDel}`.replace(/[\/\s#$[\]]/g, '_');
        const docRef = doc(db, 'specific_product_targets', docKey);
        const record = {
          id: docKey,
          delegateName: matchedDel,
          productName: recordProdName,
          targetPieces,
          salesPiecesOverride,
          targetCartons,
          salesCartonsOverride,
          targetShops,
          actualShopsOverride,
          updatedAt: nowIso,
          updatedBy: currentUser?.name || 'الأدمن',
        };

        // Clean up any stale duplicate docs for the same delegate with a different doc.id
        specificProductTargets.forEach((existingRec) => {
          if (
            existingRec?.id &&
            existingRec.id !== docKey &&
            normalizeArabic(existingRec.delegateName || '') === normalizeArabic(matchedDel)
          ) {
            ops.push((b) => b.delete(doc(db, 'specific_product_targets', existingRec.id)));
          }
        });

        ops.push((b) => b.set(docRef, record, { merge: true }));
        uploadedRecordsMap.set(normalizeArabic(matchedDel), record);
        count++;
      });

      if (count === 0) {
        setSpecificProductUploadMessage({ text: 'لم يتم العثور على صفوف صالحة في ملف الإكسل!', type: 'error' });
        return;
      }

      await commitFirestoreOpsInChunks(ops);

      setSpecificProductTargets((prev) => {
        const merged = [...prev.filter((r) => !uploadedRecordsMap.has(normalizeArabic(r.delegateName || '')))];
        uploadedRecordsMap.forEach((rec) => merged.push(rec));
        const deduped = dedupeDelegateRecords(merged);
        try {
          localStorage.setItem('cache_specific_product_targets', JSON.stringify(deduped));
        } catch {}
        return deduped;
      });

      setSpecificProductUploadMessage({
        text: `تم رفع وتحديث بيانات المنتج المخصص لـ (${count}) مندوب بنجاح وإرسال التنبيهات 🔔✅`,
        type: 'success',
      });
      setUserMessage(`تم تحديث بيانات المنتج المخصص لـ (${count}) مندوب بنجاح ✅`);
    } catch (err: any) {
      console.error('Error uploading specific product excel:', err);
      setSpecificProductUploadMessage({
        text: `حدث خطأ أثناء معالجة ملف الإكسل: ${err.message || 'خطأ غير معروف'}`,
        type: 'error',
      });
    } finally {
      setIsUploadingSpecificProductExcel(false);
      if (e.target) e.target.value = '';
    }
  };

  const handleDownloadSpecificProductTemplate = () => {
    try {
      const validDelegates = delegateNamesList;
      const rows: any[] = [];

      validDelegates.forEach((del) => {
        const normDel = normalizeArabic(del);
        const existingRecord = specificProductTargets.find(
          (t) => normalizeArabic(t.delegateName || '') === normDel || t.delegateName === del
        );

        rows.push({
          'اسم المندوب': del,
          'اسم المنتج': specificProductName,
          'تاركت الصنف (قطعة)': existingRecord?.targetPieces || 0,
          'مبيعات الصنف (قطعة)': existingRecord?.salesPiecesOverride || 0,
          'تاركت المنتج (كارتون)': existingRecord?.targetCartons || 0,
          'مبيعات المنتج (كارتون)': existingRecord?.salesCartonsOverride || 0,
          'مطلوب تبيع لعدد محلات': existingRecord?.targetShops || 0,
          'تم بيع لعدد محلات': existingRecord?.actualShopsOverride || 0,
        });
      });

      const worksheet = XLSX.utils.json_to_sheet(rows);
      const workbook = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(workbook, worksheet, 'متابعة_المنتج_المخصص');
      XLSX.writeFile(workbook, `نموذج_المنتج_المخصص_${specificProductName}_${new Date().toISOString().split('T')[0]}.xlsx`);
    } catch (err) {
      console.error('Error downloading specific product template:', err);
    }
  };

  const handleClearSpecificProductData = async () => {
    const confirmed = await showConfirm('هل أنت متأكد من مسح وتفريغ كافة بيانات ملف الإكسل للصنف المحدد؟');
    if (!confirmed) return;
    try {
      const ops: Array<(batch: ReturnType<typeof writeBatch>) => void> = [];
      specificProductTargets.forEach((t) => {
        if (t.id) {
          ops.push((b) => b.delete(doc(db, 'specific_product_targets', t.id)));
        }
      });
      await commitFirestoreOpsInChunks(ops);
      setSpecificProductTargets([]);
      try {
        localStorage.setItem('cache_specific_product_targets', '[]');
      } catch {}
      setUserMessage('تم مسح بيانات الصنف المحدد بنجاح ✅');
    } catch (err) {
      console.error('Error clearing specific product targets:', err);
    }
  };

  const openEditSpecificProduct = (delName: string) => {
    setEditSpecificProductDelegate(delName);
    const existing = specificProductTargets.find(
      (t) => normalizeArabic(t.delegateName || '') === normalizeArabic(delName) || t.delegateName === delName
    );
    setEditSpecificTargetPieces(existing ? String(existing.targetPieces || '') : '');
    setEditSpecificSalesPieces(existing ? String(existing.salesPiecesOverride || '') : '');
    setEditSpecificTargetCartons(existing ? String(existing.targetCartons || '') : '');
    setEditSpecificSalesCartons(existing ? String(existing.salesCartonsOverride || '') : '');
    setEditSpecificTargetShops(existing ? String(existing.targetShops || '') : '');
    setEditSpecificActualShops(existing ? String(existing.actualShopsOverride || '') : '');
    setShowEditSpecificProductModal(true);
  };

  const handleSaveSpecificProductModal = async () => {
    if (!editSpecificProductDelegate) return;
    try {
      setIsSavingSpecificProductModal(true);
      const docKey = `del_${editSpecificProductDelegate}`.replace(/[\/\s#$[\]]/g, '_');
      const existing = specificProductTargets.find(
        (t) => normalizeArabic(t.delegateName || '') === normalizeArabic(editSpecificProductDelegate)
      );
      const updatedRecord = {
        id: docKey,
        delegateName: editSpecificProductDelegate,
        productName: specificProductName,
        targetPieces: parseExcelNumeric(editSpecificTargetPieces) ?? 0,
        salesPiecesOverride: parseExcelNumeric(editSpecificSalesPieces) ?? 0,
        targetCartons: editSpecificTargetCartons.trim() !== '' ? (parseExcelNumeric(editSpecificTargetCartons) ?? 0) : (existing?.targetCartons || 0),
        salesCartonsOverride: editSpecificSalesCartons.trim() !== '' ? (parseExcelNumeric(editSpecificSalesCartons) ?? 0) : (existing?.salesCartonsOverride || 0),
        targetShops: parseExcelNumeric(editSpecificTargetShops) ?? 0,
        actualShopsOverride: parseExcelNumeric(editSpecificActualShops) ?? 0,
        updatedAt: new Date().toISOString(),
        updatedBy: currentUser?.name || 'الأدمن',
      };
      await setDoc(doc(db, 'specific_product_targets', docKey), updatedRecord, { merge: true });
      setSpecificProductTargets((prev) => {
        const next = dedupeDelegateRecords([...prev.filter((r) => normalizeArabic(r.delegateName || '') !== normalizeArabic(editSpecificProductDelegate)), updatedRecord]);
        try {
          localStorage.setItem('cache_specific_product_targets', JSON.stringify(next));
        } catch {}
        return next;
      });
      setShowEditSpecificProductModal(false);
      setUserMessage(`تم حفظ أهداف ومبيعات المنتج المخصص للمندوب (${editSpecificProductDelegate}) بنجاح ✅`);
    } catch (err) {
      console.error('Error saving specific product modal:', err);
    } finally {
      setIsSavingSpecificProductModal(false);
    }
  };

  const handleSaveExtraTargets = async () => {
    if (!editExtraTargetDelegate) return;
    try {
      setIsSavingExtraTargets(true);
      const docKey = `del_${editExtraTargetDelegate}`.replace(/[\/\s#$[\]]/g, '_');
      const existing = extraTargetsList.find(
        (t) => normalizeArabic(t.delegateName) === normalizeArabic(editExtraTargetDelegate)
      );
      const updatedExtra = {
        ...(existing || {}),
        id: docKey,
        delegateName: editExtraTargetDelegate,
        monthlyIqdTarget: parseExcelNumeric(editMonthlyIqdTarget) ?? 0,
        targetShopsCount: parseExcelNumeric(editTargetShopsCount) ?? 0,
        extraProductName: editExtraProductName.trim() || 'جبن مسدمر مثلث 90 غم',
        extraProductCustomersTarget: parseExcelNumeric(editExtraProductCustomersTarget) ?? 0,
        updatedAt: new Date().toISOString(),
        updatedBy: currentUser?.name || 'الأدمن',
      };
      await setDoc(doc(db, 'delegate_monthly_extra_targets', docKey), updatedExtra, { merge: true });
      setExtraTargetsList((prev) => {
        const next = dedupeDelegateRecords([
          ...prev.filter((t) => normalizeArabic(t.delegateName) !== normalizeArabic(editExtraTargetDelegate)),
          updatedExtra,
        ]);
        try {
          localStorage.setItem('cache_report11_extra_targets', JSON.stringify(next));
        } catch {}
        return next;
      });
      setShowEditExtraTargetsModal(false);
      setUserMessage('تم حفظ الأهداف الإضافية للمندوب بنجاح ✅');
    } catch (err) {
      console.error('Error saving extra targets:', err);
    } finally {
      setIsSavingExtraTargets(false);
    }
  };

  // Excel Import Handler (Unified parsing for Category Targets, Incentives, Extra Targets, & Specific Product Targets)
  const handleExcelUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setIsUploading(true);
    setUploadFeedback(null);

    try {
      // Archive Excel sheet in Supabase Storage ('sales-bucket' / excel-sales/)
      try {
        uploadExcelToSupabaseStorage(file, {
          uploadedBy: currentUser?.name || 'الأدمن',
          targetType: 'report11',
          description: 'شيت أهداف ومبيعات التقرير 11',
        }).catch((sErr) => console.warn('Supabase storage archive note:', sErr));
      } catch {}

      const data = await file.arrayBuffer();
      const workbook = XLSX.read(data, { type: 'array' });

      if (!workbook.SheetNames || workbook.SheetNames.length === 0) {
        throw new Error('ملف الإكسل فارغ ولا يحتوي على بيانات صالحة.');
      }

      const ops: Array<(batch: ReturnType<typeof writeBatch>) => void> = [];
      const newTargetsList: Report11CategoryTarget[] = [...categoryTargets];
      let processedCount = 0;

      const delegateIncentiveMap: Record<string, number> = {};
      const delegateExtraTargetsMap: Record<string, any> = {};
      const delegateSpecificProductMap: Record<string, any> = {};
      const uploadTimestamp = new Date().toISOString();

      workbook.SheetNames.forEach((sheetName) => {
        try {
          const worksheet = workbook.Sheets[sheetName];
          const rawRows = XLSX.utils.sheet_to_json<any[]>(worksheet, { header: 1, defval: '' });
          let headerRowIdx = -1;
          for (let r = 0; r < Math.min(rawRows.length, 15); r++) {
            const rCells = rawRows[r] || [];
            const text = normalizeArabic(rCells.map((c: any) => String(c)).join(' '));
            if (
              text.includes('مندوب') ||
              text.includes('صنف') ||
              text.includes('delegate') ||
              text.includes('category') ||
              text.includes('هدف') ||
              text.includes('تاركت')
            ) {
              headerRowIdx = r;
              break;
            }
          }

          const jsonData = XLSX.utils.sheet_to_json<any>(worksheet, {
            range: headerRowIdx >= 0 ? headerRowIdx : 0,
            defval: '',
          });
          if (!jsonData || jsonData.length === 0) return;

          let lastValidDelegate = '';

          for (let rowIdx = 0; rowIdx < jsonData.length; rowIdx++) {
            const row = normalizeExcelRowKeys(jsonData[rowIdx]);
            const rawRowOffset = (headerRowIdx >= 0 ? headerRowIdx : 0) + 1 + rowIdx;
            const rawRow = rawRowOffset < rawRows.length ? rawRows[rawRowOffset] : null;

            let rawDelegate = String(
              pickFirstNonEmpty(row, ['اسم المندوب', 'المندوب', 'مندوب', 'Delegate', 'delegateName']) ??
              (rawRow && rawRow[0] !== undefined ? rawRow[0] : '') ??
              ''
            ).trim();

            // Check category early to support merged delegate cells in Excel
            let rawCategory = String(
              pickFirstNonEmpty(row, [
                'الصنف', 'اسم الصنف', 'صنف', 'Category', 'categoryName',
                'الأصناف', 'الاصناف', 'المجموعة', 'اسم المجموعة', 'المجموعات',
                'القسم', 'اسم القسم', 'الفئة', 'اسم الفئة'
              ]) || ''
            ).trim();

            if (!rawCategory) {
              for (const [k, v] of Object.entries(row)) {
                if (v === undefined || v === null || String(v).trim() === '') continue;
                const normK = normalizeArabic(k);
                if (
                  normK.includes('تاركت') ||
                  normK.includes('هدف') ||
                  normK.includes('مبيعات') ||
                  normK.includes('قطعه') ||
                  normK.includes('كارتون') ||
                  normK.includes('محلات') ||
                  normK.includes('زبائن') ||
                  normK.includes('منتج')
                ) {
                  continue;
                }
                if (
                  normK === 'صنف' || normK === 'الصنف' || normK === 'اسم الصنف' ||
                  normK === 'مجموعه' || normK === 'المجموعه' || normK === 'اسم المجموعه' ||
                  normK === 'قسم' || normK === 'القسم' || normK === 'اسم القسم' ||
                  normK === 'فئه' || normK === 'الفئه' || normK === 'اسم الفئه' ||
                  normK.includes('category')
                ) {
                  rawCategory = String(v).trim();
                  break;
                }
              }
            }

            if (!rawDelegate && rawCategory && matchReport11CategoryName(rawCategory) && lastValidDelegate) {
              rawDelegate = lastValidDelegate;
            }

            if (!rawDelegate) continue;

            const normDel = normalizeArabic(rawDelegate);
            if (
              normDel.startsWith('مجموع') ||
              normDel === 'الاجمالي' ||
              normDel === 'اجمالي' ||
              normDel.includes('الاجمالي الكلي') ||
              normDel.includes('المجموع الكلي')
            ) {
              continue;
            }

            const matchedDel = delegateNamesList.find(d => normalizeArabic(d) === normDel) || rawDelegate;
            lastValidDelegate = matchedDel;

            if (rawCategory) {
              const normCatText = normalizeArabic(rawCategory);
              if (normCatText.includes('المجموع الكلي') || normCatText === 'المجموع' || normCatText === 'الاجمالي') {
                continue;
              }
              const matchedCat = matchReport11CategoryName(rawCategory) || rawCategory;

              let rawMonthlyTarget = pickFirstNonEmpty(row, [
                'الهدف الشهري', 'التاركت الشهري', 'تاركت شهري', 'هدف شهري',
                'الهدف الشهري (كغم)', 'التاركت الشهري (كغم)', 'هدف شهري (كغم)', 'تاركت شهري (كغم)',
                'الهدف (كغم)', 'التاركت (كغم)', 'الهدف', 'التاركت', 'هدف', 'تاركت',
                'Monthly Target', 'monthlyTarget', 'Target', 'target'
              ]);

              let rawMonthlySales = pickFirstNonEmpty(row, [
                'المبيعات الشهرية', 'المبيعات لحد الآن', 'المبيعات لحد الان',
                'مبيعات الشهر', 'المبيعات', 'المبيعات الشهرية (كغم)',
                'مبيعات شهرية (كغم)', 'المبيعات (كغم)', 'مبيعات (كغم)',
                'Monthly Sales', 'monthlySales', 'Sales', 'sales'
              ]);

              if (rawMonthlyTarget === null) {
                for (const [k, v] of Object.entries(row)) {
                  if (v === '' || v === null || v === undefined) continue;
                  const normK = normalizeArabic(k);
                  if (
                    (normK.includes('هدف') || normK.includes('تاركت') || normK.includes('target')) &&
                    !normK.includes('دينار') && !normK.includes('يومي') && !normK.includes('قطعه') && !normK.includes('كارتون') && !normK.includes('محل') && !normK.includes('زبائن')
                  ) {
                    rawMonthlyTarget = v;
                    break;
                  }
                }
              }

              if (rawMonthlySales === null) {
                for (const [k, v] of Object.entries(row)) {
                  if (v === '' || v === null || v === undefined) continue;
                  const normK = normalizeArabic(k);
                  if (
                    (normK.includes('مبيعات') || normK.includes('بيع') || normK.includes('sales')) &&
                    !normK.includes('دينار') && !normK.includes('يومي') && !normK.includes('نقد') && !normK.includes('قطعه') && !normK.includes('كارتون') && !normK.includes('محل') && !normK.includes('زبائن')
                  ) {
                    rawMonthlySales = v;
                    break;
                  }
                }
              }

              const parsedTarget = parseExcelNumeric(rawMonthlyTarget);
              const parsedSales = parseExcelNumeric(rawMonthlySales);

              if (parsedTarget !== null || parsedSales !== null) {
                const existingMatch = newTargetsList.find(
                  t => normalizeArabic(t.delegateName) === normalizeArabic(matchedDel) &&
                       isMatchingReport11Category(t.categoryName, matchedCat)
                );

                const monthlyTarget = parsedTarget !== null ? parsedTarget : (existingMatch?.monthlyTarget || 0);
                const monthlySales = parsedSales !== null ? parsedSales : (existingMatch?.monthlySales || 0);

                const docKey = `${matchedDel}_${matchedCat}`.replace(/[\/\s#$[\]]/g, '_');
                const docRef = doc(db, 'report11_targets', docKey);

                const record: Report11CategoryTarget = {
                  id: docKey,
                  delegateName: matchedDel,
                  categoryName: matchedCat,
                  monthlyTarget,
                  monthlySales,
                  updatedAt: uploadTimestamp,
                  updatedBy: currentUser?.name || 'الأدمن'
                };

                // Remove any legacy/duplicate Firestore docs for the same (delegate, category) with a different doc.id
                categoryTargets.forEach((oldRec) => {
                  if (
                    oldRec?.id &&
                    oldRec.id !== docKey &&
                    normalizeArabic(oldRec.delegateName) === normalizeArabic(matchedDel) &&
                    isMatchingReport11Category(oldRec.categoryName, matchedCat)
                  ) {
                    ops.push((b) => b.delete(doc(db, 'report11_targets', oldRec.id!)));
                  }
                });

                ops.push((b) => b.set(docRef, record, { merge: true }));

                const existingIdx = newTargetsList.findIndex(
                  t => normalizeArabic(t.delegateName) === normalizeArabic(matchedDel) &&
                       isMatchingReport11Category(t.categoryName, matchedCat)
                );
                if (existingIdx >= 0) {
                  newTargetsList[existingIdx] = record;
                } else {
                  newTargetsList.push(record);
                }

                processedCount++;
              }
            } else {
              // 1.B Wide / Horizontal Table Support: Categories as Columns!
              for (const [colKey, colVal] of Object.entries(row)) {
                if (colVal === null || colVal === undefined || String(colVal).trim() === '') continue;
                const normCol = normalizeArabic(colKey);
                if (
                  normCol.includes('مندوب') ||
                  normCol.includes('حوافز') ||
                  normCol.includes('ديناري') ||
                  normCol.includes('محلات') ||
                  normCol.includes('زبائن') ||
                  normCol.includes('تاكيدي') ||
                  normCol.includes('قطعه') ||
                  normCol.includes('كارتون')
                ) continue;

                const colCat = matchReport11CategoryName(colKey);
                if (colCat) {
                  const numVal = parseExcelNumeric(colVal);
                  if (numVal !== null && numVal >= 0) {
                    const docKey = `${matchedDel}_${colCat}`.replace(/[\/\s#$[\]]/g, '_');
                    const docRef = doc(db, 'report11_targets', docKey);

                    const existingRecord = newTargetsList.find(
                      t => normalizeArabic(t.delegateName) === normalizeArabic(matchedDel) &&
                           isMatchingReport11Category(t.categoryName, colCat)
                    );

                    const record: Report11CategoryTarget = {
                      id: docKey,
                      delegateName: matchedDel,
                      categoryName: colCat,
                      monthlyTarget: numVal,
                      monthlySales: existingRecord ? (existingRecord.monthlySales || 0) : 0,
                      updatedAt: uploadTimestamp,
                      updatedBy: currentUser?.name || 'الأدمن'
                    };

                    categoryTargets.forEach((oldRec) => {
                      if (
                        oldRec?.id &&
                        oldRec.id !== docKey &&
                        normalizeArabic(oldRec.delegateName) === normalizeArabic(matchedDel) &&
                        isMatchingReport11Category(oldRec.categoryName, colCat)
                      ) {
                        ops.push((b) => b.delete(doc(db, 'report11_targets', oldRec.id!)));
                      }
                    });

                    ops.push((b) => b.set(docRef, record, { merge: true }));

                    const existingIdx = newTargetsList.findIndex(
                      t => normalizeArabic(t.delegateName) === normalizeArabic(matchedDel) &&
                           isMatchingReport11Category(t.categoryName, colCat)
                    );
                    if (existingIdx >= 0) {
                      newTargetsList[existingIdx] = record;
                    } else {
                      newTargetsList.push(record);
                    }

                    processedCount++;
                  }
                }
              }
            }

            // 2. Incentives (الحوافز لحد الان)
            const rawInc = pickFirstNonEmpty(row, [
              'الحوافز لحد الان', 'الحوافز لحد الآن', 'الحوافز الكلية لحد الان',
              'الحوافز الكلية لحد الآن', 'الحوافز الكلية', 'مبلغ الحوافز',
              'الحوافز', 'Incentives', 'incentives', 'e'
            ]);

            if (rawInc !== null) {
              const incVal = parseExcelNumeric(rawInc);
              if (incVal !== null) {
                delegateIncentiveMap[matchedDel] = incVal;
              }
            }

            // 3. Extra Targets (التاركت الديناري الشهري من عمود F، والمبيعات النقدية بالدينار من عمود G)
            let rawColFVal: any = (rawRow && rawRow[5] !== undefined && String(rawRow[5]).trim() !== '') ? rawRow[5] : null;
            if (rawColFVal === null) {
              rawColFVal = pickFirstNonEmpty(row, [
                'التاركت الديناري الشهري', 'تاركت ديناري شهري', 'التاركت الديناري',
                'تاركت ديناري', 'الهدف الديناري الشهري', 'الهدف الديناري',
                'هدف ديناري شهري', 'هدف ديناري', 'تاركت المبيعات النقدية بالدينار',
                'تاركت المبيعات النقدية', 'تاركت مبيعات نقدية', 'تاركت نقدية',
                'تاركت نقدي', 'تاركت دينار', 'F', 'f', 'Col F', 'Column F'
              ]);
            }
            if (rawColFVal === null) {
              for (const [k, v] of Object.entries(row)) {
                if (v === '' || v === null || v === undefined) continue;
                const normK = normalizeArabic(k);
                if ((normK.includes('تاركت') || normK.includes('هدف')) && normK.includes('دينار')) {
                  rawColFVal = v;
                  break;
                }
              }
            }

            let rawColGVal: any = (rawRow && rawRow[6] !== undefined && String(rawRow[6]).trim() !== '') ? rawRow[6] : null;
            if (rawColGVal === null) {
              rawColGVal = pickFirstNonEmpty(row, [
                'المبيعات النقدية بالدينار', 'المبيعات النقدية', 'مبيعات نقدية بالدينار',
                'مبيعات نقدية', 'مبيعات ديناري شهري', 'المبيعات الدينارية',
                'المبيعات الدينارية الشهرية', 'مبيعات ديناري', 'مبيعات بالدينار',
                'المبيعات بالدينار', 'المبيعات النقديه', 'مبيعات نقديه', 'مبيعات نقدي',
                'مبيعات دينار', 'المبيعات الشهرية بالدينار', 'مبيعات شهرية بالدينار',
                'المبيعات الشهرية دينار', 'مبيعات شهرية دينار', 'G', 'g', 'Col G', 'Column G'
              ]);
            }
            if (rawColGVal === null) {
              for (const [k, v] of Object.entries(row)) {
                if (v === '' || v === null || v === undefined) continue;
                const normK = normalizeArabic(k);
                if (normK.includes('مبيعات') && (normK.includes('دينار') || normK.includes('نقد'))) {
                  rawColGVal = v;
                  break;
                }
              }
            }

            const parsedColF = parseExcelNumeric(rawColFVal);
            const parsedColG = parseExcelNumeric(rawColGVal);

            const rawShopsTarget = pickFirstNonEmpty(row, ['مطلوب تبيع لعدد محلات', 'تاركت المحلات', 'تغطية المحلات', 'هدف المحلات']);
            const rawShopsActual = pickFirstNonEmpty(row, ['تم بيع لعدد محلات', 'مبيعات المحلات', 'عدد المحلات المباعة']);
            const rawExtraProdName = pickFirstNonEmpty(row, ['اسم المنتج التأكيدي', 'اسم المنتج الإضافي', 'المنتج الإضافي', 'اسم المنتج المخصص']);
            const rawExtraCustTarget = pickFirstNonEmpty(row, ['تاركت زبائن شهري', 'تاركت الزبائن', 'هدف زبائن الصنف']);
            const rawExtraCustActual = pickFirstNonEmpty(row, ['تم بيع لهم', 'زبائن مباع لهم', 'مبيعات زبائن الصنف']);

            if (
              parsedColF !== null ||
              parsedColG !== null ||
              rawShopsTarget !== null ||
              rawShopsActual !== null ||
              rawExtraProdName !== null ||
              rawExtraCustTarget !== null ||
              rawExtraCustActual !== null
            ) {
              if (!delegateExtraTargetsMap[matchedDel]) {
                const existingExtra = extraTargetsList.find(
                  (t) => normalizeArabic(t.delegateName) === normalizeArabic(matchedDel) || t.delegateName === matchedDel
                );
                delegateExtraTargetsMap[matchedDel] = {
                  delegateName: matchedDel,
                  monthlyIqdTarget: existingExtra?.monthlyIqdTarget || 0,
                  monthlyIqdSalesOverride: existingExtra?.monthlyIqdSalesOverride || 0,
                  targetShopsCount: existingExtra?.targetShopsCount || 0,
                  actualShopsCountOverride: existingExtra?.actualShopsCountOverride || 0,
                  extraProductName: existingExtra?.extraProductName || 'جبن مسدمر مثلث 90 غم',
                  extraProductCustomersTarget: existingExtra?.extraProductCustomersTarget || 0,
                  extraProductCustomersActualOverride: existingExtra?.extraProductCustomersActualOverride || 0
                };
              }

              if (parsedColF !== null) delegateExtraTargetsMap[matchedDel].monthlyIqdTarget = parsedColF;
              if (parsedColG !== null) delegateExtraTargetsMap[matchedDel].monthlyIqdSalesOverride = parsedColG;

              const st = parseExcelNumeric(rawShopsTarget);
              if (st !== null && st > 0) delegateExtraTargetsMap[matchedDel].targetShopsCount = Math.round(st);

              const sa = parseExcelNumeric(rawShopsActual);
              if (sa !== null && sa > 0) delegateExtraTargetsMap[matchedDel].actualShopsCountOverride = Math.round(sa);

              if (rawExtraProdName !== null) delegateExtraTargetsMap[matchedDel].extraProductName = String(rawExtraProdName).trim();

              const ct = parseExcelNumeric(rawExtraCustTarget);
              if (ct !== null && ct > 0) delegateExtraTargetsMap[matchedDel].extraProductCustomersTarget = Math.round(ct);

              const ca = parseExcelNumeric(rawExtraCustActual);
              if (ca !== null && ca > 0) delegateExtraTargetsMap[matchedDel].extraProductCustomersActualOverride = Math.round(ca);
            }

            // 4. Specific Product Targets: merge safely and ONLY overwrite fields explicitly provided with non-zero/non-empty values
            const rawSpecPiecesTarget = pickFirstNonEmpty(row, ['تاركت الصنف (قطعة)', 'تاركت القطعة', 'تاركت قطعة', 'تاركت (قطعة)']);
            const rawSpecPiecesSales = pickFirstNonEmpty(row, ['مبيعات الصنف (قطعة)', 'مبيعات القطعة', 'مبيعات قطعة', 'مبيعات (قطعة)']);
            const rawSpecCartonsTarget = pickFirstNonEmpty(row, ['تاركت المنتج (كارتون)', 'تاركت الصنف (كارتون)', 'تاركت الكارتون', 'تاركت كارتون', 'تاركت (كارتون)']);
            const rawSpecCartonsSales = pickFirstNonEmpty(row, ['مبيعات المنتج (كارتون)', 'مبيعات الصنف (كارتون)', 'مبيعات الكارتون', 'مبيعات كارتون', 'مبيعات (كارتون)']);

            const pTargetPieces = parseExcelNumeric(rawSpecPiecesTarget);
            const pSalesPieces = parseExcelNumeric(rawSpecPiecesSales);
            const pTargetCartons = parseExcelNumeric(rawSpecCartonsTarget);
            const pSalesCartons = parseExcelNumeric(rawSpecCartonsSales);

            if (
              (pTargetPieces !== null && pTargetPieces > 0) ||
              (pSalesPieces !== null && pSalesPieces > 0) ||
              (pTargetCartons !== null && pTargetCartons > 0) ||
              (pSalesCartons !== null && pSalesCartons > 0)
            ) {
              const existingSpec = specificProductTargets.find(
                (p) => normalizeArabic(p.delegateName || '') === normalizeArabic(matchedDel)
              );
              const prevObj = delegateSpecificProductMap[matchedDel] || {
                delegateName: matchedDel,
                productName: existingSpec?.productName || specificProductName || 'جبن اماه 200 غم',
                targetPieces: existingSpec?.targetPieces || 0,
                salesPiecesOverride: existingSpec?.salesPiecesOverride || 0,
                targetCartons: existingSpec?.targetCartons || 0,
                salesCartonsOverride: existingSpec?.salesCartonsOverride || 0,
                targetShops: existingSpec?.targetShops || 0,
                actualShopsOverride: existingSpec?.actualShopsOverride || 0,
              };

              if (pTargetPieces !== null && pTargetPieces > 0) prevObj.targetPieces = pTargetPieces;
              if (pSalesPieces !== null && pSalesPieces > 0) prevObj.salesPiecesOverride = pSalesPieces;
              if (pTargetCartons !== null && pTargetCartons > 0) prevObj.targetCartons = pTargetCartons;
              if (pSalesCartons !== null && pSalesCartons > 0) prevObj.salesCartonsOverride = pSalesCartons;

              delegateSpecificProductMap[matchedDel] = prevObj;
            }
          }
        } catch (errSheet) {
          console.warn('Error parsing sheet:', sheetName, errSheet);
        }
      });

      // Save incentives
      let incCount = 0;
      Object.entries(delegateIncentiveMap).forEach(([delName, amount]) => {
        const docKey = `del_${delName}`.replace(/[\/\s#$[\]]/g, '_');
        const incRef = doc(db, 'delegate_incentives', docKey);
        ops.push((b) => b.set(incRef, { delegateName: delName, incentivesAmount: amount, updatedAt: uploadTimestamp }, { merge: true }));
        incCount++;
      });

      // Save extra targets
      let extraCount = 0;
      Object.entries(delegateExtraTargetsMap).forEach(([delName, extraData]) => {
        const docKey = `del_${delName}`.replace(/[\/\s#$[\]]/g, '_');
        const extraRef = doc(db, 'delegate_monthly_extra_targets', docKey);
        ops.push((b) => b.set(extraRef, { ...extraData, updatedAt: uploadTimestamp }, { merge: true }));
        extraCount++;
      });

      // Save specific product targets
      let specCount = 0;
      Object.entries(delegateSpecificProductMap).forEach(([delName, specData]) => {
        const docKey = `del_${delName}`.replace(/[\/\s#$[\]]/g, '_');
        const specRef = doc(db, 'specific_product_targets', docKey);
        ops.push((b) => b.set(specRef, { ...specData, updatedAt: uploadTimestamp }, { merge: true }));
        specCount++;
      });

      if (processedCount === 0 && incCount === 0 && extraCount === 0 && specCount === 0) {
        throw new Error('لم يتم العثور على بيانات صالحة في الملف. تأكد من إدراج اسم المندوب والأعمدة المطلوبة.');
      }

      await commitFirestoreOpsInChunks(ops);

      const finalTargetsList = dedupeReport11Targets(newTargetsList);
      setCategoryTargets(finalTargetsList);

      if (incCount > 0) {
        setDelegateIncentives(prev => {
          const next = [...prev];
          Object.entries(delegateIncentiveMap).forEach(([delName, amount]) => {
            const idx = next.findIndex(i => normalizeArabic(i.delegateName) === normalizeArabic(delName));
            if (idx >= 0) next[idx] = { ...next[idx], incentivesAmount: amount, updatedAt: uploadTimestamp };
            else next.push({ delegateName: delName, incentivesAmount: amount, updatedAt: uploadTimestamp });
          });
          const deduped = dedupeDelegateRecords(next);
          try { localStorage.setItem('cache_report11_incentives', JSON.stringify(deduped)); } catch {}
          return deduped;
        });
      }

      if (extraCount > 0) {
        setExtraTargetsList(prev => {
          const next = [...prev];
          Object.entries(delegateExtraTargetsMap).forEach(([delName, extraData]) => {
            const idx = next.findIndex(t => normalizeArabic(t.delegateName) === normalizeArabic(delName));
            if (idx >= 0) next[idx] = { ...next[idx], ...extraData, updatedAt: uploadTimestamp };
            else next.push({ ...extraData, updatedAt: uploadTimestamp });
          });
          const deduped = dedupeDelegateRecords(next);
          try { localStorage.setItem('cache_report11_extra_targets', JSON.stringify(deduped)); } catch {}
          return deduped;
        });
      }

      if (specCount > 0) {
        setSpecificProductTargets(prev => {
          const next = [...prev];
          Object.entries(delegateSpecificProductMap).forEach(([delName, specData]) => {
            const idx = next.findIndex(t => normalizeArabic(t.delegateName) === normalizeArabic(delName));
            if (idx >= 0) next[idx] = { ...next[idx], ...specData, updatedAt: uploadTimestamp };
            else next.push({ ...specData, updatedAt: uploadTimestamp });
          });
          const deduped = dedupeDelegateRecords(next);
          try { localStorage.setItem('cache_specific_product_targets', JSON.stringify(deduped)); } catch {}
          return deduped;
        });
      }

      try {
        localStorage.setItem('cache_report11_targets', JSON.stringify(finalTargetsList));
      } catch {}

      const detailParts = [];
      if (processedCount > 0) detailParts.push(`${processedCount} سجل أصناف`);
      if (incCount > 0) detailParts.push(`حوافز ${incCount} مندوب`);
      if (extraCount > 0) detailParts.push(`أهداف إضافية لـ ${extraCount} مندوب`);
      if (specCount > 0) detailParts.push(`أهداف منتج محدد لـ ${specCount} مندوب`);

      const summaryText = detailParts.join('، ');

      setUploadFeedback({
        type: 'success',
        message: `تم رفع وتحديث بيانات ملف الإكسل بنجاح (${summaryText}) وإرسال التنبيهات فوراً 📊✅`
      });
      setUserMessage(`تم استيراد ملف الإكسل وتحديث (${summaryText}) بنجاح ✅`);
    } catch (err: any) {
      console.error('Error importing Report 11 Excel:', err);
      setUploadFeedback({
        type: 'error',
        message: err.message || 'حدث خطأ أثناء قراءة ملف الإكسل'
      });
    } finally {
      setIsUploading(false);
      if (e.target) e.target.value = '';
    }
  };

  // Clear & Reset All Excel Category Targets & Monthly Sales for Admin
  const handleClearAllCategoryTargets = async () => {
    const confirmed = await showConfirm('هل أنت متأكد من مسح وتفريغ كافة أهداف ومبيعات الإكسل لجميع الأصناف والمندوبين وتصفيرها إلى 0؟');
    if (!confirmed) return;
    try {
      setIsUploading(true);
      const ops: Array<(batch: ReturnType<typeof writeBatch>) => void> = [];
      const clearedList: Report11CategoryTarget[] = [];
      const canonicalDocKeys = new Set<string>();
      const nowIso = new Date().toISOString();

      delegateNamesList.forEach((del) => {
        REPORT_11_CATEGORIES.forEach((cat) => {
          const docKey = `${del}_${cat}`.replace(/[\/\s#$[\]]/g, '_');
          canonicalDocKeys.add(docKey);
          const docRef = doc(db, 'report11_targets', docKey);
          const record: Report11CategoryTarget = {
            id: docKey,
            delegateName: del,
            categoryName: cat,
            monthlyTarget: 0,
            monthlySales: 0,
            updatedAt: nowIso,
            updatedBy: currentUser?.name || 'الأدمن'
          };
          ops.push((b) => b.set(docRef, record));
          clearedList.push(record);
        });
      });

      // Also delete any legacy / unlisted docs so stale values cannot reappear on reload
      categoryTargets.forEach((t) => {
        if (t.id && !canonicalDocKeys.has(t.id)) {
          ops.push((b) => b.delete(doc(db, 'report11_targets', t.id!)));
        }
      });

      await commitFirestoreOpsInChunks(ops);
      setCategoryTargets(clearedList);
      try {
        localStorage.setItem('cache_report11_targets', JSON.stringify(clearedList));
      } catch {}
      setUploadFeedback({
        type: 'success',
        message: 'تم مسح وتصفير كافة أهداف ومبيعات الإكسل بنجاح 🧹✅'
      });
      setUserMessage('تم تصفير أهداف ومبيعات الإكسل بنجاح ✅');
    } catch (err: any) {
      console.error('Error clearing targets:', err);
      setUserMessage('حدث خطأ أثناء التصفير.');
    } finally {
      setIsUploading(false);
    }
  };

  // Download Excel Template for all delegates & 15 categories & incentives & extra targets
  const handleDownloadTemplate = () => {
    try {
      const rows: any[] = [];

      delegateNamesList.forEach(del => {
        const delNorm = normalizeArabic(del);

        const existingInc = delegateIncentives.find(
          i => normalizeArabic(i.delegateName) === delNorm || i.delegateName === del
        );
        const existingExtra = extraTargetsList.find(
          t => normalizeArabic(t.delegateName) === delNorm || t.delegateName === del
        );
        const existingSpec = specificProductTargets.find(
          p => normalizeArabic(p.delegateName) === delNorm || p.delegateName === del
        );

        REPORT_11_CATEGORIES.forEach((cat, idx) => {
          const existing = categoryTargets.find(
            t => normalizeArabic(t.delegateName) === delNorm && isMatchingReport11Category(t.categoryName, cat)
          );

          rows.push({
            'اسم المندوب': del,
            'الصنف': getCategoryDisplayName(cat),
            'الهدف الشهري': existing ? existing.monthlyTarget : 0,
            'المبيعات الشهرية': existing ? existing.monthlySales : 0,
            'الحوافز لحد الان': idx === 0 && existingInc ? existingInc.incentivesAmount : (idx === 0 ? 0 : ''),
            'تاركت ديناري شهري': idx === 0 && existingExtra ? (existingExtra.monthlyIqdTarget || 0) : (idx === 0 ? 0 : ''),
            'مبيعات ديناري شهري': idx === 0 && existingExtra ? (existingExtra.monthlyIqdSalesOverride || 0) : (idx === 0 ? 0 : ''),
            'مطلوب تبيع لعدد محلات': idx === 0 && existingExtra ? (existingExtra.targetShopsCount || 0) : (idx === 0 ? 0 : ''),
            'تم بيع لعدد محلات': idx === 0 && existingExtra ? (existingExtra.actualShopsCountOverride || 0) : (idx === 0 ? 0 : ''),
            'اسم المنتج التأكيدي': idx === 0 && existingExtra ? (existingExtra.extraProductName || 'جبن اماه 200 غم') : (idx === 0 ? 'جبن اماه 200 غم' : ''),
            'تاركت زبائن شهري': idx === 0 && existingExtra ? (existingExtra.extraProductCustomersTarget || 0) : (idx === 0 ? 0 : ''),
            'تم بيع لهم': idx === 0 && existingExtra ? (existingExtra.extraProductCustomersActualOverride || 0) : (idx === 0 ? 0 : ''),
            'تاركت الصنف (قطعة)': idx === 0 && existingSpec ? (existingSpec.targetPieces || 0) : (idx === 0 ? 0 : ''),
            'مبيعات الصنف (قطعة)': idx === 0 && existingSpec ? (existingSpec.salesPiecesOverride || 0) : (idx === 0 ? 0 : '')
          });
        });
      });

      const worksheet = XLSX.utils.json_to_sheet(rows);
      worksheet['!cols'] = [
        { wch: 18 },
        { wch: 28 },
        { wch: 15 },
        { wch: 15 },
        { wch: 18 },
        { wch: 20 },
        { wch: 20 },
        { wch: 22 },
        { wch: 20 },
        { wch: 24 },
        { wch: 18 },
        { wch: 15 },
        { wch: 20 },
        { wch: 20 }
      ];

      const workbook = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(workbook, worksheet, 'التقرير 11 والشامل');
      XLSX.writeFile(workbook, `نموذج_أهداف_ومبيعات_وحوافز_التقرير_11_${new Date().toISOString().split('T')[0]}.xlsx`);

      setUserMessage('تم تنزيل نموذج الإكسل الشامل لجميع الأهداف والحوافز بنجاح 📥✅');
    } catch (err) {
      console.error('Error downloading template:', err);
      setUserMessage('حدث خطأ أثناء تنزيل النموذج');
    }
  };

  // Export Full Report to Excel
  const handleExportFullExcel = () => {
    try {
      const rows: any[] = [];
      const delegatesToExport = viewMode === 'all' ? delegateNamesList : [activeDelegate];

      delegatesToExport.forEach(del => {
        const delTable = getDelegateTableData(del);

        delTable.rows.forEach(r => {
          rows.push({
            'اسم المندوب': del,
            'الصنف': r.categoryName,
            'التاركت اليومي (كغم)': Math.round(r.dailyTarget),
            'المبيعات اليومية (كغم)': Math.round(r.dailySales),
            'نسبة الإنجاز اليومية %': `${Math.round(r.dailyPct)}%`,
            'التاركت الشهري (كغم)': r.monthlyTarget,
            'المبيعات الشهرية (كغم)': r.monthlySales,
            'المتبقي من الهدف الشهري (كغم)': Math.round(r.remainingMonthly),
            'نسبة الإنجاز الشهرية %': `${Math.round(r.monthlyPct)}%`
          });
        });

        // Totals row
        rows.push({
          'اسم المندوب': `مجموع ${del}`,
          'الصنف': 'المجموع الكلي',
          'التاركت اليومي (كغم)': Math.round(delTable.totals.totalDailyTarget),
          'المبيعات اليومية (كغم)': Math.round(delTable.totals.totalDailySales),
          'نسبة الإنجاز اليومية %': `${Math.round(delTable.totals.totalDailyPct)}%`,
          'التاركت الشهري (كغم)': delTable.totals.totalMonthlyTarget,
          'المبيعات الشهرية (كغم)': delTable.totals.totalMonthlySales,
          'المتبقي من الهدف الشهري (كغم)': Math.round(delTable.totals.totalRemainingMonthly),
          'نسبة الإنجاز الشهرية %': `${Math.round(delTable.totals.totalMonthlyPct)}%`
        });
      });

      const worksheet = XLSX.utils.json_to_sheet(rows);
      worksheet['!cols'] = [
        { wch: 18 },
        { wch: 28 },
        { wch: 20 },
        { wch: 20 },
        { wch: 20 },
        { wch: 20 },
        { wch: 20 },
        { wch: 24 },
        { wch: 20 }
      ];

      const workbook = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(workbook, worksheet, 'بيانات التقرير 11');
      XLSX.writeFile(workbook, `التقرير_11_${activeDelegate}_${todayDateString}.xlsx`);

      setUserMessage('تم تصدير تقرير 11 إلى ملف إكسل بنجاح 📊✅');
    } catch (err) {
      console.error('Error exporting report 11:', err);
      setUserMessage('حدث خطأ أثناء تصدير التقرير');
    }
  };

  // Inline Cell Save for Admin
  const handleSaveInlineEdit = async () => {
    if (!editingCell) return;
    const { delegateName, categoryName, field } = editingCell;
    const numVal = parseExcelNumeric(editValue) ?? 0;

    const matchedCat = matchReport11CategoryName(categoryName) || categoryName;
    const docKey = `${delegateName}_${matchedCat}`.replace(/[\/\s#$[\]]/g, '_');
    const existing = categoryTargets.find(
      t => normalizeArabic(t.delegateName) === normalizeArabic(delegateName) &&
           isMatchingReport11Category(t.categoryName, categoryName)
    );

    const updatedRecord: Report11CategoryTarget = {
      id: docKey,
      delegateName,
      categoryName: matchedCat,
      monthlyTarget: field === 'monthlyTarget' ? numVal : (existing?.monthlyTarget || 0),
      monthlySales: field === 'monthlySales' ? numVal : (existing?.monthlySales || 0),
      updatedAt: new Date().toISOString(),
      updatedBy: currentUser?.name || 'الأدمن'
    };

    const staleIds = categoryTargets
      .filter(
        (t) =>
          t.id &&
          t.id !== docKey &&
          normalizeArabic(t.delegateName) === normalizeArabic(delegateName) &&
          isMatchingReport11Category(t.categoryName, matchedCat)
      )
      .map((t) => t.id!);

    setCategoryTargets(prev => {
      const filtered = prev.filter(
        t => !(
          normalizeArabic(t.delegateName) === normalizeArabic(delegateName) &&
          isMatchingReport11Category(t.categoryName, matchedCat)
        )
      );
      const next = dedupeReport11Targets([...filtered, updatedRecord]);
      try {
        localStorage.setItem('cache_report11_targets', JSON.stringify(next));
      } catch {}
      return next;
    });

    try {
      const ops: Array<(batch: ReturnType<typeof writeBatch>) => void> = [
        (b) => b.set(doc(db, 'report11_targets', docKey), updatedRecord, { merge: true }),
      ];
      staleIds.forEach((staleId) => {
        ops.push((b) => b.delete(doc(db, 'report11_targets', staleId)));
      });
      await commitFirestoreOpsInChunks(ops);
      setUserMessage(`تم تحديث ${field === 'monthlyTarget' ? 'الهدف الشهري' : 'المبيعات الشهرية'} لصنف (${categoryName}) بنجاح ✅`);
    } catch (err) {
      console.error('Error saving inline cell:', err);
      setUserMessage('حدث خطأ أثناء الحفظ');
    } finally {
      setEditingCell(null);
      setEditValue('');
    }
  };

  // WhatsApp Share helper
  const handleShareWhatsApp = () => {
    const table = currentTable;
    let text = `📊 *تقرير (11) - كالة تكريت*\n`;
    text += `👤 *المندوب:* ${table.delegateName}\n`;
    text += `📅 *التاريخ:* ${todayDateString}\n`;
    text += `⏱️ *أيام العمل:* ${config.workingDays} يوم | *المتبقية:* ${config.remainingDays} يوم\n`;
    text += `━━━━━━━━━━━━━━━━━━━━\n`;
    text += `🎯 *إجمالي التاركت اليومي:* ${formatWithCommas(Math.round(table.totals.totalDailyTarget))} كغم\n`;
    text += `📦 *إجمالي المبيعات اليومية:* ${formatWithCommas(Math.round(table.totals.totalDailySales))} كغم\n`;
    text += `⚡ *نسبة الإنجاز اليومية:* ${table.totals.totalDailyPct.toFixed(0)}%\n`;
    text += `━━━━━━━━━━━━━━━━━━━━\n`;
    text += `🏆 *إجمالي التاركت الشهري:* ${formatWithCommas(table.totals.totalMonthlyTarget)} كغم\n`;
    text += `💰 *إجمالي المبيعات الشهرية:* ${formatWithCommas(table.totals.totalMonthlySales)} كغم\n`;
    text += `⏳ *المتبقي من الهدف الشهري:* ${formatWithCommas(Math.round(table.totals.totalRemainingMonthly))} كغم\n`;
    text += `📈 *نسبة الإنجاز الشهرية:* ${table.totals.totalMonthlyPct.toFixed(0)}%\n`;
    text += `━━━━━━━━━━━━━━━━━━━━\n`;
    text += `*تفاصيل الأصناف (15 صنف):*\n`;

    table.rows.forEach(r => {
      text += `▫️ *${r.categoryName}*:\n`;
      text += `   اليومي: تاركت ${Math.round(r.dailyTarget)} | بيع ${Math.round(r.dailySales)} (${Math.round(r.dailyPct)}%)\n`;
      text += `   الشهري: تاركت ${r.monthlyTarget} | بيع ${r.monthlySales} (${Math.round(r.monthlyPct)}%)\n`;
    });

    const encoded = encodeURIComponent(text);
    window.open(`https://api.whatsapp.com/send?text=${encoded}`, '_blank');
  };

  // Print Handler
  const handlePrint = () => {
    window.print();
  };

  // Render badge helper for achievement percentage
  // Requirement: Highlight in RED if < 75%, highlight in GREEN if > 120%
  const renderPercentBadge = (pct: number, showWarningIcon: boolean = true) => {
    const isUnder75 = pct < 75;
    const isOver120 = pct > 120;

    let colorClass = '';
    let icon = null;

    if (isUnder75) {
      // Red for < 75%
      colorClass = isDarkMode
        ? 'bg-red-950/90 text-red-300 border-red-700/80 shadow-xs ring-1 ring-red-500/40'
        : 'bg-red-100 text-red-800 border-red-300 shadow-xs ring-1 ring-red-400/40';
      if (showWarningIcon) {
        icon = <AlertTriangle className="w-3 h-3 text-red-600 dark:text-red-400 shrink-0" />;
      }
    } else if (isOver120) {
      // Green for > 120%
      colorClass = isDarkMode
        ? 'bg-emerald-950/90 text-emerald-300 border-emerald-600/80 shadow-xs ring-1 ring-emerald-500/40'
        : 'bg-emerald-100 text-emerald-800 border-emerald-400 shadow-xs ring-1 ring-emerald-400/40';
      icon = <CheckCircle2 className="w-3 h-3 text-emerald-600 dark:text-emerald-400 shrink-0" />;
      } else {
      // Regular / neutral between 75% and 120%
      colorClass = isDarkMode
        ? 'bg-slate-800 text-slate-100 border-slate-600'
        : 'bg-slate-100 text-slate-700 border-slate-200';
      if (pct >= 100) {
        icon = <Check className="w-3 h-3 text-emerald-400 shrink-0" />;
      }
    }

    return (
      <span
        title={isUnder75 ? 'النسبة أقل من 75% (تحت المستهدف)' : isOver120 ? 'النسبة تتجاوز 120% (إنجاز فائق)' : `النسبة: ${pct.toFixed(0)}%`}
        className={`inline-flex items-center justify-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] sm:text-xs font-black border transition-all ${colorClass}`}
      >
        {icon}
        <span>{pct.toFixed(0)}%</span>
      </span>
    );
  };

  return (
    <PullToRefresh onRefresh={async () => { await refreshAllData(); await new Promise(r => setTimeout(r, 500)); }}>
      <div className="w-full min-w-0 overflow-x-clip max-w-7xl mx-auto px-2 sm:px-4 py-1.5 sm:py-2.5 space-y-2 animate-in fade-in duration-200">
      
      {/* Daily Sales Completion Bar & Priority Table (Moved from ReportsScreen) */}
      <DailySalesCompletionBar focusedDelegateName={isSpecificDelegateView ? activeDelegate : null} />

      {/* 🚀 New Delegate Selector Bar (Moved to Top) */}
      {isAdmin && (
        <div
          className={`p-2 sm:p-2.5 rounded-2xl border shadow-xs space-y-1.5 transition-colors ${
            isDarkMode ? 'bg-slate-900 border-slate-700/80' : 'bg-white border-slate-200/90'
          }`}
        >
          {/* Card Header */}
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 min-w-0">
              <div className="w-5 h-5 rounded-md bg-emerald-500/20 text-emerald-600 dark:text-emerald-300 flex items-center justify-center shrink-0">
                <Users className="w-3 h-3" />
              </div>
              <h3 className="text-xs sm:text-[13px] font-black text-slate-900 dark:text-slate-100 truncate">
                اختيار المندوب / عرض التقرير
              </h3>
            </div>
            <span className="text-[10.5px] font-bold text-slate-600 dark:text-slate-300 truncate max-w-[130px] sm:max-w-none shrink-0">
              {viewMode === 'all'
                ? 'جدول الجميع'
                : isStrictAdmin && activeDelegate === '__SUPERVISOR__'
                ? 'إجمالي المشرف'
                : activeDelegate}
            </span>
          </div>

          {/* Tier 1: Global Report Modes */}
          <div className={`grid gap-1.5 ${isStrictAdmin ? 'grid-cols-2' : 'grid-cols-1'}`}>
            {isStrictAdmin && (
              <button
                type="button"
                onClick={() => {
                  setActiveDelegate('__SUPERVISOR__');
                  setViewMode('single');
                }}
                className={`min-h-[30px] sm:min-h-[34px] px-2 sm:px-3 py-1 rounded-lg text-[11px] sm:text-xs font-black transition-all border flex items-center justify-center gap-1 cursor-pointer active:scale-[0.98] ${
                  activeDelegate === '__SUPERVISOR__' && viewMode === 'single'
                    ? 'bg-indigo-600 border-indigo-500 text-white shadow-xs'
                    : isDarkMode
                    ? 'bg-slate-800 border-slate-600 text-slate-100 hover:bg-slate-700 hover:border-slate-400'
                    : 'bg-slate-50 border-slate-200/90 text-slate-700 hover:bg-slate-100'
                }`}
              >
                <ShieldCheck className="w-3 h-3 shrink-0" />
                <span className="truncate">مشرف (إجمالي المندوبين)</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                setViewMode('all');
                setActiveDelegate('الكل');
              }}
              className={`min-h-[30px] sm:min-h-[34px] px-2 sm:px-3 py-1 rounded-lg text-[11px] sm:text-xs font-black transition-all border flex items-center justify-center gap-1 cursor-pointer active:scale-[0.98] ${
                viewMode === 'all'
                  ? 'bg-amber-600 border-amber-500 text-white shadow-xs'
                  : isDarkMode
                  ? 'bg-slate-800 border-slate-600 text-slate-100 hover:bg-slate-700 hover:border-slate-400'
                  : 'bg-slate-50 border-slate-200/90 text-slate-700 hover:bg-slate-100'
              }`}
            >
              <TableIcon className="w-3 h-3 shrink-0" />
              <span className="truncate">عرض جدول جميع المندوبين</span>
            </button>
          </div>

          {/* Tier 2: Individual Delegates Uniform Grid (3 cols mobile = 2 compact rows, 6 cols desktop = 1 row) */}
          <div className="grid grid-cols-3 lg:grid-cols-6 gap-1 sm:gap-1.5">
            {delegateNamesList.map(name => {
              const isSelected = activeDelegate === name && viewMode === 'single';
              return (
                <button
                  type="button"
                  key={name}
                  onClick={() => {
                    setActiveDelegate(name);
                    setViewMode('single');
                  }}
                  className={`min-h-[28px] sm:min-h-[32px] px-1.5 sm:px-2 py-1 rounded-lg text-[11px] sm:text-xs transition-all border flex items-center justify-center gap-1 cursor-pointer active:scale-[0.98] ${
                    isSelected
                      ? 'bg-emerald-600 border-emerald-500 text-white font-black shadow-xs'
                      : isDarkMode
                      ? 'bg-slate-800 border-slate-600 text-slate-100 font-bold hover:bg-slate-700 hover:border-slate-400'
                      : 'bg-white border-slate-200/90 text-slate-700 font-bold hover:bg-slate-50 hover:border-slate-300'
                  }`}
                >
                  {isSelected && <Check className="w-3 h-3 shrink-0" />}
                  <span className="truncate">{name}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {(isAdmin && !isDataEntry && !isRafatJamal) && (
        <section
          className={`rounded-xl border overflow-hidden transition-colors ${
            isDarkMode
              ? 'bg-slate-900 border-slate-800 text-slate-100'
              : 'bg-white border-slate-200 text-slate-900'
          }`}
        >
          {/* Compact Header + Collapse Toggle */}
          <div
            className={`flex items-center justify-between gap-2 px-2.5 sm:px-3 py-1.5 sm:py-2 ${
              !isAdminSetupCollapsed
                ? isDarkMode
                  ? 'border-b border-slate-800 bg-slate-900'
                  : 'border-b border-slate-100 bg-slate-50/70'
                : ''
            }`}
          >
            <div className="flex items-center gap-2 min-w-0">
              <div
                className={`w-6 h-6 rounded-md flex items-center justify-center shrink-0 ${
                  isDarkMode
                    ? 'bg-emerald-500/15 text-emerald-400'
                    : 'bg-emerald-50 text-emerald-700'
                }`}
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
              </div>
              <div className="min-w-0 flex flex-col sm:flex-row sm:items-center sm:gap-2">
                <h2 className="text-xs font-bold tracking-tight text-slate-900 dark:text-slate-100 truncate">
                  إعدادات الشهر واستيراد البيانات
                </h2>
                <div className="flex items-center gap-1.5 text-[10.5px] font-medium text-slate-500 dark:text-slate-400 whitespace-nowrap">
                  <span className="tabular-nums">
                    العمل: <strong className="font-bold text-slate-700 dark:text-slate-200">{config.workingDays || inputWorkingDays}</strong>
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums">
                    المتبقي: <strong className="font-bold text-emerald-700 dark:text-emerald-400">{config.remainingDays ?? inputRemainingDays}</strong> يوم
                  </span>
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={toggleAdminSetupCollapsed}
              aria-expanded={!isAdminSetupCollapsed}
              className={`min-h-[28px] px-2.5 py-1 rounded-md border text-[11px] font-bold flex items-center gap-1 transition-colors duration-150 cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 ${
                isDarkMode
                  ? 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-100'
                  : 'bg-white hover:bg-slate-100 border-slate-200 text-slate-700'
              }`}
            >
              <span>{isAdminSetupCollapsed ? 'إظهار الإعدادات' : 'طي'}</span>
              {isAdminSetupCollapsed ? (
                <ChevronDown className="w-3.5 h-3.5 shrink-0" />
              ) : (
                <ChevronUp className="w-3.5 h-3.5 shrink-0" />
              )}
            </button>
          </div>

          {/* Collapsible Compact Two-Column Body */}
          {!isAdminSetupCollapsed && (
            <div className="grid grid-cols-1 lg:grid-cols-12">
              {/* Section 1: Working Days & Remaining Days Config */}
              <div
                className={`lg:col-span-6 px-2.5 sm:px-3 py-2.5 flex flex-col justify-between gap-2 ${
                  isDarkMode
                    ? 'border-b lg:border-b-0 lg:border-l border-slate-800'
                    : 'border-b lg:border-b-0 lg:border-l border-slate-100'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <Calendar className={`w-3.5 h-3.5 shrink-0 ${isDarkMode ? 'text-emerald-400' : 'text-emerald-600'}`} />
                    <h3 className="text-xs font-bold text-slate-900 dark:text-slate-100 truncate">
                      إعدادات أيام العمل للشهر
                    </h3>
                  </div>
                  <span className="text-[10px] text-slate-400 dark:text-slate-500 whitespace-nowrap shrink-0">
                    أدمن فقط
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div className="space-y-0.5">
                    <label
                      htmlFor="r11-working-days-input"
                      className="block text-[10.5px] font-semibold text-slate-600 dark:text-slate-300"
                    >
                      أيام العمل
                    </label>
                    <div className="relative">
                      <input
                        id="r11-working-days-input"
                        type="number"
                        min="1"
                        max="31"
                        value={inputWorkingDays}
                        onChange={(e) => setInputWorkingDays(Number(e.target.value))}
                        className={`w-full min-h-[34px] pl-9 pr-2.5 rounded-lg border text-xs font-mono tabular-nums font-bold transition-colors focus:outline-none focus:ring-2 focus:ring-emerald-500/25 ${
                          isDarkMode
                            ? 'bg-slate-800/80 border-slate-700 text-white focus:border-emerald-500'
                            : 'bg-slate-50 border-slate-200 text-slate-900 focus:border-emerald-600 focus:bg-white'
                        }`}
                      />
                      <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[10.5px] font-medium text-slate-400">
                        يوم
                      </span>
                    </div>
                  </div>

                  <div className="space-y-0.5">
                    <label
                      htmlFor="r11-remaining-days-input"
                      className="block text-[10.5px] font-semibold text-slate-600 dark:text-slate-300"
                    >
                      المتبقية
                    </label>
                    <div className="relative">
                      <input
                        id="r11-remaining-days-input"
                        type="number"
                        min="1"
                        max="31"
                        value={inputRemainingDays}
                        onChange={(e) => setInputRemainingDays(Number(e.target.value))}
                        className={`w-full min-h-[34px] pl-9 pr-2.5 rounded-lg border text-xs font-mono tabular-nums font-bold transition-colors focus:outline-none focus:ring-2 focus:ring-emerald-500/25 ${
                          isDarkMode
                            ? 'bg-slate-800/80 border-slate-700 text-white focus:border-emerald-500'
                            : 'bg-slate-50 border-slate-200 text-slate-900 focus:border-emerald-600 focus:bg-white'
                        }`}
                      />
                      <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[10.5px] font-medium text-slate-400">
                        يوم
                      </span>
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2">
                  <button
                    onClick={() => setInputRemainingDays(calculateRemainingWorkingDaysInMonth())}
                    type="button"
                    className={`min-h-[30px] px-2 py-1 rounded-md text-[11px] font-semibold flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/30 ${
                      isDarkMode
                        ? 'text-slate-300 hover:text-white hover:bg-slate-800'
                        : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                    }`}
                  >
                    <RotateCcw className="w-3 h-3 shrink-0" />
                    <span>حساب تلقائي</span>
                  </button>

                  <button
                    onClick={handleSaveConfig}
                    disabled={isSavingConfig}
                    type="button"
                    className="min-h-[30px] px-3.5 py-1 rounded-md bg-emerald-600 hover:bg-emerald-500 active:scale-[0.99] text-white text-[11px] font-bold flex items-center gap-1 transition-all duration-150 cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/50"
                  >
                    <Save className="w-3 h-3 shrink-0" />
                    <span>{isSavingConfig ? 'جاري الحفظ...' : 'تثبيت الأيام'}</span>
                  </button>
                </div>
              </div>

              {/* Section 2: Excel Import & Template Download */}
              <div className="lg:col-span-6 px-2.5 sm:px-3 py-2.5 flex flex-col justify-between gap-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <FileSpreadsheet className={`w-3.5 h-3.5 shrink-0 ${isDarkMode ? 'text-emerald-400' : 'text-emerald-600'}`} />
                    <h3 className="text-xs font-bold text-slate-900 dark:text-slate-100 truncate">
                      تحميل أهداف ومبيعات الشهر من الإكسل
                    </h3>
                  </div>

                  <button
                    type="button"
                    onClick={handleDownloadTemplate}
                    className={`min-h-[26px] px-2 py-0.5 rounded-md border text-[10.5px] font-bold flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/30 ${
                      isDarkMode
                        ? 'border-slate-700 bg-slate-800 hover:bg-slate-700 text-slate-200'
                        : 'border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700'
                    }`}
                  >
                    <Download className="w-3 h-3 shrink-0" />
                    <span>النموذج الفارغ</span>
                  </button>
                </div>

                <label
                  className={`group flex items-center justify-center gap-2 px-3 py-2 min-h-[42px] rounded-lg border border-dashed text-center transition-colors duration-150 ${
                    isUploading ? 'opacity-65 cursor-wait' : 'cursor-pointer'
                  } ${
                    isDarkMode
                      ? 'border-slate-700 bg-slate-800/40 hover:border-emerald-500/70 hover:bg-emerald-500/5'
                      : 'border-slate-300 bg-slate-50/70 hover:border-emerald-500 hover:bg-emerald-50/40'
                  }`}
                >
                  <div
                    className={`w-6 h-6 rounded-md flex items-center justify-center shrink-0 transition-colors ${
                      isDarkMode
                        ? 'bg-emerald-500/15 text-emerald-400 group-hover:bg-emerald-500/25'
                        : 'bg-emerald-100/80 text-emerald-700 group-hover:bg-emerald-100'
                    }`}
                  >
                    <Upload className="w-3.5 h-3.5 shrink-0" />
                  </div>
                  <span className="text-[11px] font-bold text-slate-900 dark:text-slate-100 truncate">
                    {isUploading ? 'جاري قراءة ورفع الملف...' : 'اختر ملف إكسل لتحميل الأهداف والمبيعات'}
                  </span>
                  <span className="hidden sm:inline text-[10px] font-medium text-slate-400 shrink-0" dir="ltr">
                    .xlsx / .csv
                  </span>
                  <input
                    type="file"
                    accept=".xlsx, .xls, .csv"
                    onChange={handleExcelUpload}
                    disabled={isUploading}
                    className="hidden"
                  />
                </label>

                <p className="text-[10px] text-slate-500 dark:text-slate-400 leading-tight truncate">
                  تحديث الهدف والمبيعات الشهرية لجميع المندوبين والـ 15 صنفاً من ملف واحد.
                </p>

                {uploadFeedback && (
                  <div
                    className={`px-2.5 py-1.5 rounded-md text-[11px] font-semibold flex items-center gap-1.5 border ${
                      uploadFeedback.type === 'success'
                        ? isDarkMode
                          ? 'bg-emerald-950/50 text-emerald-200 border-emerald-800'
                          : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                        : isDarkMode
                        ? 'bg-rose-950/50 text-rose-200 border-rose-800'
                        : 'bg-rose-50 text-rose-800 border-rose-200'
                    }`}
                  >
                    {uploadFeedback.type === 'success' ? (
                      <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                    ) : (
                      <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                    )}
                    <span>{uploadFeedback.message}</span>
                  </div>
                )}
              </div>
            </div>
          )}
        </section>
      )}

      {/* 📊 1. تقرير مبيعات اليوم الشامل (Comprehensive Daily Sales Report) */}
      <div
        className={`space-y-2 sm:space-y-2.5 p-2 sm:p-3.5 rounded-2xl border shadow-sm w-full min-w-0 transition-colors ${
          isDarkMode
            ? 'bg-slate-900 border-slate-700/80 text-slate-100'
            : 'bg-white border-slate-200/90 text-slate-900'
        }`}
      >
        {/* Header Row + View Tabs */}
        <div
          className={`flex flex-col gap-1.5 sm:gap-2 pb-2 border-b ${
            isDarkMode ? 'border-slate-700/80' : 'border-slate-100'
          }`}
        >
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-1.5 sm:gap-2">
            <div className="flex items-center justify-between gap-2 min-w-0">
              <div className="flex items-center gap-2 min-w-0">
                <div className="w-7 h-7 sm:w-8 sm:h-8 rounded-lg bg-emerald-500/20 text-emerald-600 dark:text-emerald-300 flex items-center justify-center shrink-0">
                  <TrendingUp className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <h3 className="font-black text-xs sm:text-sm text-slate-900 dark:text-white leading-tight truncate">
                    {isSpecificDelegateView
                      ? `تقرير مبيعات اليوم للمندوب: ${activeDelegate}`
                      : isAdmin
                      ? 'تقرير مبيعات اليوم الشامل'
                      : 'تقرير مبيعاتك اليومي'}
                  </h3>
                  <div className="flex items-center gap-1 text-[10px] sm:text-[11px] font-semibold text-slate-500 dark:text-slate-300 whitespace-nowrap overflow-hidden">
                    {(!isAdmin && currentUser?.name) || isSpecificDelegateView ? (
                      <>
                        <span className="text-emerald-600 dark:text-emerald-300 font-bold truncate max-w-[140px] sm:max-w-none">
                          {isSpecificDelegateView ? activeDelegate : currentUser?.name}
                        </span>
                        <span aria-hidden="true">·</span>
                      </>
                    ) : null}
                    <span>مفرد وجملة</span>
                    <span aria-hidden="true">·</span>
                    <span dir="ltr" className="font-mono tabular-nums shrink-0">
                      {todayDateString}
                    </span>
                  </div>
                </div>
              </div>

              {/* Collapse/Expand Toggle (Mobile right-inline, Desktop inside right actions) */}
              <button
                type="button"
                onClick={() => setIsComprehensiveCollapsed(prev => !prev)}
                className={`lg:hidden px-2.5 py-1 rounded-lg border text-[10.5px] font-black flex items-center gap-1 transition-colors cursor-pointer shrink-0 whitespace-nowrap ${
                  isDarkMode
                    ? 'bg-slate-800 hover:bg-slate-700 border-slate-600 text-slate-100'
                    : 'bg-slate-50 hover:bg-slate-100 border-slate-200 text-slate-700'
                }`}
                title={isComprehensiveCollapsed ? 'عرض جداول التفاصيل' : 'إخفاء جداول التفاصيل'}
              >
                <span>{isComprehensiveCollapsed ? 'عرض الجداول' : 'إخفاء الجداول'}</span>
                {isComprehensiveCollapsed ? (
                  <ChevronDown className="w-3.5 h-3.5 shrink-0" />
                ) : (
                  <ChevronUp className="w-3.5 h-3.5 shrink-0" />
                )}
              </button>
            </div>

            <div className="flex items-center gap-2 justify-between lg:justify-end">
              {/* Segmented View Tabs */}
              <div
                className={`flex items-center gap-1 p-0.5 rounded-xl border w-full sm:w-fit ${
                  isDarkMode
                    ? 'bg-slate-950 border-slate-700'
                    : 'bg-slate-100/90 border-slate-200/80'
                }`}
              >
                {[
                  { id: 'all' as const, label: 'الكل', activeClass: 'bg-amber-500 text-slate-950 shadow-xs' },
                  { id: 'retail' as const, label: 'المفرد', activeClass: 'bg-emerald-600 text-white shadow-xs' },
                  { id: 'wholesale' as const, label: 'الجملة', activeClass: 'bg-indigo-600 text-white shadow-xs' },
                  {
                    id: 'three_tables' as const,
                    label: 'الجداول الثلاثة',
                    activeClass: isDarkMode
                      ? 'bg-slate-700 text-white shadow-xs'
                      : 'bg-white text-slate-900 shadow-xs',
                  },
                ].map(tab => {
                  const isActive = comprehensiveViewTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => {
                        setComprehensiveViewTab(tab.id);
                        setIsComprehensiveCollapsed(false);
                      }}
                      className={`flex-1 sm:flex-initial px-2 sm:px-3 py-1 rounded-lg text-[10.5px] sm:text-xs font-black whitespace-nowrap transition-all cursor-pointer text-center ${
                        isActive
                          ? tab.activeClass
                          : 'text-slate-600 dark:text-slate-200 hover:text-slate-900 dark:hover:text-white dark:hover:bg-slate-800/80'
                      }`}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>

              {/* Collapse/Expand Toggle (Desktop inline) */}
              <button
                type="button"
                onClick={() => setIsComprehensiveCollapsed(prev => !prev)}
                className={`hidden lg:flex px-3 py-1.5 rounded-xl border text-xs font-black items-center gap-1.5 transition-colors cursor-pointer shrink-0 whitespace-nowrap ${
                  isDarkMode
                    ? 'bg-slate-800 hover:bg-slate-700 border-slate-600 text-slate-100'
                    : 'bg-slate-50 hover:bg-slate-100 border-slate-200 text-slate-700'
                }`}
                title={isComprehensiveCollapsed ? 'عرض جداول التفاصيل' : 'إخفاء جداول التفاصيل'}
              >
                <span>{isComprehensiveCollapsed ? 'عرض الجداول' : 'إخفاء الجداول'}</span>
                {isComprehensiveCollapsed ? (
                  <ChevronDown className="w-3.5 h-3.5 shrink-0" />
                ) : (
                  <ChevronUp className="w-3.5 h-3.5 shrink-0" />
                )}
              </button>
            </div>
          </div>
        </div>

        {/* KPI Metric Cards */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-1.5 sm:gap-2.5">
          {/* Card 1: Invoices */}
          <div
            className={`px-2.5 py-1.5 sm:px-3 sm:py-2 rounded-xl border flex flex-col justify-between gap-1 text-right ${
              isDarkMode
                ? 'bg-slate-800/90 border-slate-600/80'
                : 'bg-slate-50/70 border-slate-200/80'
            }`}
          >
            <div className="flex items-center justify-between gap-1">
              <span className="text-[10px] sm:text-[11px] font-bold text-slate-600 dark:text-slate-200 truncate">
                {isAdmin && !isSpecificDelegateView ? 'إجمالي الفواتير' : 'فواتير اليوم'}
              </span>
              <Receipt className="w-3.5 h-3.5 text-slate-400 dark:text-slate-300 shrink-0" />
            </div>
            <div className="text-base sm:text-lg font-black font-mono tabular-nums text-slate-900 dark:text-white leading-tight">
              {comprehensiveSummaryMetrics.count}
              <span className="font-sans text-[10px] font-bold text-slate-500 dark:text-slate-300 mr-1">فاتورة</span>
            </div>
            <div className="text-[9.5px] sm:text-[10.5px] font-semibold text-slate-600 dark:text-slate-300 tabular-nums leading-tight truncate">
              مفرد {comprehensiveSummaryMetrics.retailCount} · جملة {comprehensiveSummaryMetrics.wholesaleCount}
            </div>
          </div>

          {/* Card 2: Weight */}
          <div
            className={`px-2.5 py-1.5 sm:px-3 sm:py-2 rounded-xl border flex flex-col justify-between gap-1 text-right ${
              isDarkMode
                ? 'bg-slate-800/90 border-slate-600/80'
                : 'bg-slate-50/70 border-slate-200/80'
            }`}
          >
            <div className="flex items-center justify-between gap-1">
              <span className="text-[10px] sm:text-[11px] font-bold text-slate-600 dark:text-slate-200 truncate">
                {isAdmin && !isSpecificDelegateView ? 'إجمالي الوزن لليوم' : isSpecificDelegateView ? 'وزن مبيعات المندوب' : 'وزن مبيعاتك'}
              </span>
              <Scale className="w-3.5 h-3.5 text-amber-500 dark:text-amber-400 shrink-0" />
            </div>
            <div className="text-base sm:text-lg font-black font-mono tabular-nums text-amber-600 dark:text-amber-300 leading-tight">
              {formatWithCommas(Math.round(comprehensiveSummaryMetrics.weight), true)}
              <span className="font-sans text-[10px] font-bold text-slate-500 dark:text-slate-300 mr-1">كغم</span>
            </div>
            <div className="text-[9.5px] sm:text-[10.5px] font-semibold text-slate-600 dark:text-slate-300 tabular-nums leading-tight truncate">
              مفرد {formatWithCommas(Math.round(comprehensiveSummaryMetrics.retailWeight))} · جملة {formatWithCommas(Math.round(comprehensiveSummaryMetrics.wholesaleWeight))}
            </div>
          </div>

          {/* Card 3: Cash Total */}
          <div
            className={`px-2.5 py-1.5 sm:px-3 sm:py-2 rounded-xl border flex flex-col justify-between gap-1 text-right ${
              isDarkMode
                ? 'bg-slate-800/90 border-slate-600/80'
                : 'bg-slate-50/70 border-slate-200/80'
            }`}
          >
            <div className="flex items-center justify-between gap-1">
              <span className="text-[10px] sm:text-[11px] font-bold text-slate-600 dark:text-slate-200 truncate">
                {isAdmin && !isSpecificDelegateView ? 'إجمالي المبيعات نقدياً' : isSpecificDelegateView ? 'مبيعات المندوب نقدياً' : 'مبيعاتك نقدياً'}
              </span>
              <Coins className="w-3.5 h-3.5 text-emerald-500 dark:text-emerald-400 shrink-0" />
            </div>
            <div className="text-sm sm:text-lg font-black font-mono tabular-nums text-emerald-600 dark:text-emerald-300 leading-tight truncate">
              {formatWithCommas(comprehensiveSummaryMetrics.amount, true)}
              <span className="font-sans text-[10px] font-bold text-slate-500 dark:text-slate-300 mr-1">د.ع</span>
            </div>
            <div className="text-[9.5px] sm:text-[10.5px] font-semibold text-slate-600 dark:text-slate-300 leading-tight truncate">
              حسب أسعار المنتجات
            </div>
          </div>

          {/* Card 4: Daily Target & Achievement Bar */}
          <div
            className={`px-2.5 py-1.5 sm:px-3 sm:py-2 rounded-xl border flex flex-col justify-between gap-1 text-right ${
              isDarkMode
                ? 'bg-slate-800/90 border-slate-600/80'
                : 'bg-slate-50/70 border-slate-200/80'
            }`}
          >
            <div className="flex items-center justify-between gap-1">
              <span className="text-[10px] sm:text-[11px] font-bold text-slate-600 dark:text-slate-200 truncate">
                {isAdmin && !isSpecificDelegateView ? 'الهدف اليومي للفرع' : isSpecificDelegateView ? 'الهدف اليومي للمندوب' : 'هدفك اليومي'}
              </span>
              <Target className="w-3.5 h-3.5 text-indigo-500 dark:text-indigo-300 shrink-0" />
            </div>
            <div className="text-base sm:text-lg font-black font-mono tabular-nums text-indigo-600 dark:text-indigo-300 leading-tight">
              {formatWithCommas(Math.round(comprehensiveSummaryMetrics.dailyTarget), true)}
              <span className="font-sans text-[10px] font-bold text-slate-500 dark:text-slate-300 mr-1">كغم</span>
            </div>
            <div className="space-y-0.5">
              <div className="flex items-center justify-between text-[9.5px] sm:text-[10.5px] font-bold tabular-nums leading-tight">
                <span className="text-slate-500 dark:text-slate-400">نسبة التحقيق</span>
                <span
                  className={`font-black ${
                    comprehensiveSummaryMetrics.dailyPct >= 100
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : comprehensiveSummaryMetrics.dailyPct >= 50
                      ? 'text-amber-600 dark:text-amber-400'
                      : 'text-rose-600 dark:text-rose-400'
                  }`}
                >
                  {comprehensiveSummaryMetrics.dailyPct.toFixed(0)}%
                </span>
              </div>
              <div className={`h-1 w-full rounded-full overflow-hidden ${isDarkMode ? 'bg-slate-700' : 'bg-slate-200'}`}>
                <div
                  className={`h-full rounded-full transition-all duration-500 ${
                    comprehensiveSummaryMetrics.dailyPct >= 100
                      ? 'bg-emerald-500'
                      : comprehensiveSummaryMetrics.dailyPct >= 50
                      ? 'bg-amber-500'
                      : 'bg-indigo-500'
                  }`}
                  style={{ width: `${Math.min(100, Math.max(0, comprehensiveSummaryMetrics.dailyPct))}%` }}
                />
              </div>
            </div>
          </div>
        </div>

        {/* The Tables Container */}
        {!isComprehensiveCollapsed && (
          <div className="space-y-4 pt-1 animate-in fade-in duration-200">
            {/* 1. Retail Sales Table */}
            {(comprehensiveViewTab === 'three_tables' || comprehensiveViewTab === 'retail') && (
              <div
                className={`rounded-xl p-2 sm:p-4 border w-full min-w-0 ${
                  isDarkMode
                    ? 'bg-slate-800/60 border-slate-700/80 text-white'
                    : 'bg-slate-50/70 border-slate-200 text-slate-900'
                }`}
              >
                <h4 className="font-black mb-2 text-sm sm:text-base text-emerald-600 dark:text-emerald-400 flex items-center gap-1.5">
                  <ShoppingBag className="w-4 h-4 shrink-0" />
                  <span>جدول مبيعات المفرد (لليوم)</span>
                </h4>
                <div className="w-full overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-700">
                  <table className="w-full table-fixed sm:table-auto text-[11px] sm:text-sm font-bold text-center border-collapse">
                    <thead>
                      <tr className={isDarkMode ? 'bg-slate-900/90 text-slate-200 border-b border-slate-700' : 'bg-slate-100 text-slate-800 border-b border-slate-200'}>
                        <th className="w-[34%] sm:w-auto py-2 px-1.5 sm:px-3 text-right sm:text-center">المندوب</th>
                        <th className="w-[15%] sm:w-auto py-2 px-1 sm:px-2.5">
                          <span className="sm:hidden">فواتير</span>
                          <span className="hidden sm:inline">عدد الفواتير</span>
                        </th>
                        <th className="w-[22%] sm:w-auto py-2 px-1 sm:px-2.5">
                          <span className="sm:hidden leading-tight block">الوزن<span className="block text-[9px] font-semibold opacity-75">(كجم)</span></span>
                          <span className="hidden sm:inline">الوزن (كجم)</span>
                        </th>
                        <th className="w-[29%] sm:w-auto py-2 px-1 sm:px-2.5">المبلغ</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-slate-700/70">
                      {(isAdmin && !isSpecificDelegateView
                        ? retailSalesList
                        : retailSalesList.filter(s => normalizeArabic(s.name) === normalizeArabic(isSpecificDelegateView ? activeDelegate : (currentUser?.name || '')))
                      ).map(s => (
                        <tr key={s.name} className={`transition-colors ${isDelegateCompleted(s.name) ? 'bg-emerald-500/10' : isDarkMode ? 'hover:bg-slate-700/40' : 'hover:bg-white'}`}>
                          <td className={`py-2 px-1.5 sm:px-3 font-black text-right sm:text-center ${
                            isDelegateCompleted(s.name) ? 'text-emerald-600 dark:text-emerald-300' : ''
                          }`}>
                            <div className="flex flex-col items-start sm:flex-row sm:items-center sm:justify-center gap-0.5 sm:gap-1.5 min-w-0">
                              <span className="truncate max-w-full">{s.name}</span>
                              {isDelegateCompleted(s.name) && (
                                <span className="inline-flex items-center gap-0.5 text-[9.5px] sm:text-[10px] font-black text-emerald-600 dark:text-emerald-400 shrink-0">
                                  <Check className="w-3 h-3" />
                                  <span>مكتمل</span>
                                </span>
                              )}
                            </div>
                          </td>
                          <td className={`py-2 px-1 sm:px-2.5 font-black tabular-nums ${s.count < 1 ? 'text-rose-500 dark:text-rose-400' : ''}`}>{s.count}</td>
                          <td className="py-2 px-1 sm:px-2.5 font-bold tabular-nums">{formatWithCommas(Number(s.weight.toFixed(0)), true)}</td>
                          <td className="py-2 px-1 sm:px-2.5 font-black tabular-nums">{formatWithCommas(s.amount, true)}</td>
                        </tr>
                      ))}
                      <tr className={`border-t-2 font-black text-[11px] sm:text-sm ${isDarkMode ? 'border-slate-600 bg-slate-900 text-emerald-300' : 'border-slate-300 bg-emerald-50/70 text-emerald-800'}`}>
                        <td className="py-2 px-1.5 sm:px-3 text-right sm:text-center">
                          {isSpecificDelegateView ? `مفرد ${activeDelegate}` : isAdmin ? 'إجمالي المفرد' : `مفرد ${currentUser?.name}`}
                        </td>
                        <td className={`py-2 px-1 sm:px-2.5 tabular-nums ${comprehensiveSummaryMetrics.retailCount < 1 ? 'text-rose-500 dark:text-rose-400' : ''}`}>
                          {comprehensiveSummaryMetrics.retailCount}
                        </td>
                        <td className="py-2 px-1 sm:px-2.5 tabular-nums">
                          {formatWithCommas(Number(comprehensiveSummaryMetrics.retailWeight.toFixed(0)), true)}
                        </td>
                        <td className="py-2 px-1 sm:px-2.5 tabular-nums">
                          {formatWithCommas(comprehensiveSummaryMetrics.retailAmount, true)}
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* 2. Wholesale Sales Table */}
            {(comprehensiveViewTab === 'three_tables' || comprehensiveViewTab === 'wholesale') && (
              <div
                className={`rounded-xl p-2 sm:p-4 border w-full min-w-0 ${
                  isDarkMode
                    ? 'bg-slate-800/60 border-slate-700/80 text-white'
                    : 'bg-slate-50/70 border-slate-200 text-slate-900'
                }`}
              >
                <h4 className="font-black mb-2 text-sm sm:text-base text-indigo-600 dark:text-indigo-400 flex items-center gap-1.5">
                  <Package className="w-4 h-4 shrink-0" />
                  <span>جدول مبيعات الجملة (لليوم)</span>
                </h4>
                <div className="w-full overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-700">
                  <table className="w-full table-fixed sm:table-auto text-[11px] sm:text-sm font-bold text-center border-collapse">
                    <thead>
                      <tr className={isDarkMode ? 'bg-slate-900/90 text-slate-200 border-b border-slate-700' : 'bg-slate-100 text-slate-800 border-b border-slate-200'}>
                        <th className="w-[34%] sm:w-auto py-2 px-1.5 sm:px-3 text-right sm:text-center">المندوب</th>
                        <th className="w-[15%] sm:w-auto py-2 px-1 sm:px-2.5">
                          <span className="sm:hidden">فواتير</span>
                          <span className="hidden sm:inline">عدد الفواتير</span>
                        </th>
                        <th className="w-[22%] sm:w-auto py-2 px-1 sm:px-2.5">
                          <span className="sm:hidden leading-tight block">الوزن<span className="block text-[9px] font-semibold opacity-75">(كجم)</span></span>
                          <span className="hidden sm:inline">الوزن (كجم)</span>
                        </th>
                        <th className="w-[29%] sm:w-auto py-2 px-1 sm:px-2.5">المبلغ</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-slate-700/70">
                      {(isAdmin && !isSpecificDelegateView
                        ? wholesaleSalesList
                        : wholesaleSalesList.filter(s => normalizeArabic(s.name) === normalizeArabic(isSpecificDelegateView ? activeDelegate : (currentUser?.name || '')))
                      ).map(s => (
                        <tr key={s.name} className={`transition-colors ${isDelegateCompleted(s.name) ? 'bg-emerald-500/10' : isDarkMode ? 'hover:bg-slate-700/40' : 'hover:bg-white'}`}>
                          <td className={`py-2 px-1.5 sm:px-3 font-black text-right sm:text-center ${
                            isDelegateCompleted(s.name) ? 'text-emerald-600 dark:text-emerald-300' : ''
                          }`}>
                            <div className="flex flex-col items-start sm:flex-row sm:items-center sm:justify-center gap-0.5 sm:gap-1.5 min-w-0">
                              <span className="truncate max-w-full">{s.name}</span>
                              {isDelegateCompleted(s.name) && (
                                <span className="inline-flex items-center gap-0.5 text-[9.5px] sm:text-[10px] font-black text-emerald-600 dark:text-emerald-400 shrink-0">
                                  <Check className="w-3 h-3" />
                                  <span>مكتمل</span>
                                </span>
                              )}
                            </div>
                          </td>
                          <td className={`py-2 px-1 sm:px-2.5 font-black tabular-nums ${s.count < 1 ? 'text-rose-500 dark:text-rose-400' : ''}`}>{s.count}</td>
                          <td className="py-2 px-1 sm:px-2.5 font-bold tabular-nums">{formatWithCommas(Number(s.weight.toFixed(0)), true)}</td>
                          <td className="py-2 px-1 sm:px-2.5 font-black tabular-nums">{formatWithCommas(s.amount, true)}</td>
                        </tr>
                      ))}
                      <tr className={`border-t-2 font-black text-[11px] sm:text-sm ${isDarkMode ? 'border-slate-600 bg-slate-900 text-indigo-300' : 'border-slate-300 bg-indigo-50/70 text-indigo-800'}`}>
                        <td className="py-2 px-1.5 sm:px-3 text-right sm:text-center">
                          {isSpecificDelegateView ? `جملة ${activeDelegate}` : isAdmin ? 'إجمالي الجملة' : `جملة ${currentUser?.name}`}
                        </td>
                        <td className={`py-2 px-1 sm:px-2.5 tabular-nums ${comprehensiveSummaryMetrics.wholesaleCount < 1 ? 'text-rose-500 dark:text-rose-400' : ''}`}>
                          {comprehensiveSummaryMetrics.wholesaleCount}
                        </td>
                        <td className="py-2 px-1 sm:px-2.5 tabular-nums">
                          {formatWithCommas(Number(comprehensiveSummaryMetrics.wholesaleWeight.toFixed(0)), true)}
                        </td>
                        <td className="py-2 px-1 sm:px-2.5 tabular-nums">
                          {formatWithCommas(comprehensiveSummaryMetrics.wholesaleAmount, true)}
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* 3. All Sales Summary Table */}
            {(comprehensiveViewTab === 'three_tables' || comprehensiveViewTab === 'all') && (
              <div
                ref={allSalesTableRef}
                className={`rounded-xl p-2 sm:p-4 border w-full min-w-0 ${
                  isDarkMode
                    ? 'bg-amber-950/35 border-amber-500/40 text-white'
                    : 'bg-amber-50/50 border-amber-200 text-slate-900'
                }`}
              >
                <div className="flex items-center justify-between mb-2 flex-wrap gap-2">
                  <h4 className="font-black text-sm sm:text-base text-amber-600 dark:text-amber-400 flex items-center gap-1.5">
                    <Award className="w-4 h-4 shrink-0" />
                    <span>جدول مبيعات الكل (مفرد + جملة)</span>
                  </h4>
                  {isAdmin && (
                    <button
                      type="button"
                      onClick={handleExportAllSalesTableJpeg}
                      className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-black shadow-sm flex items-center gap-1.5 transition-all cursor-pointer"
                      title="إرسال صورة التقرير بصيغة JPEG إلى واتساب"
                    >
                      <MessageCircle className="w-4 h-4" />
                      <span>واتساب (صورة JPEG)</span>
                    </button>
                  )}
                </div>
                <div className={`w-full overflow-x-auto rounded-lg border ${isDarkMode ? 'border-amber-500/30' : 'border-amber-200'}`}>
                  <table className="w-full table-fixed sm:table-auto text-[11px] sm:text-sm font-bold text-center border-collapse">
                    <thead>
                      <tr className={isDarkMode ? 'bg-amber-900/40 text-amber-200 border-b border-amber-500/30' : 'bg-amber-100/80 text-amber-900 border-b border-amber-200'}>
                        <th className="w-[34%] sm:w-auto py-2 px-1.5 sm:px-3 text-right sm:text-center">المندوب</th>
                        <th className="w-[15%] sm:w-auto py-2 px-1 sm:px-2.5">
                          <span className="sm:hidden">فواتير</span>
                          <span className="hidden sm:inline">إجمالي الفواتير</span>
                        </th>
                        <th className="w-[22%] sm:w-auto py-2 px-1 sm:px-2.5">
                          <span className="sm:hidden leading-tight block">الوزن<span className="block text-[9px] font-semibold opacity-75">(كجم)</span></span>
                          <span className="hidden sm:inline">إجمالي الوزن (كجم)</span>
                        </th>
                        <th className="w-[29%] sm:w-auto py-2 px-1 sm:px-2.5">
                          <span className="sm:hidden">المبلغ</span>
                          <span className="hidden sm:inline">إجمالي المبلغ</span>
                        </th>
                      </tr>
                    </thead>
                    <tbody className={`divide-y ${isDarkMode ? 'divide-amber-500/20' : 'divide-amber-200/70'}`}>
                      {(isAdmin && !isSpecificDelegateView
                        ? allSalesList
                        : allSalesList.filter(s => normalizeArabic(s.name) === normalizeArabic(isSpecificDelegateView ? activeDelegate : (currentUser?.name || '')))
                      ).map(s => (
                        <tr key={s.name} className={`transition-colors ${isDelegateCompleted(s.name) ? 'bg-emerald-500/10' : isDarkMode ? 'hover:bg-amber-900/25' : 'hover:bg-white/70'}`}>
                          <td className={`py-2 px-1.5 sm:px-3 font-black text-right sm:text-center ${
                            isDelegateCompleted(s.name) ? 'text-emerald-600 dark:text-emerald-300' : ''
                          }`}>
                            <div className="flex flex-col items-start sm:flex-row sm:items-center sm:justify-center gap-0.5 sm:gap-1.5 min-w-0">
                              <span className="truncate max-w-full">{s.name}</span>
                              {isDelegateCompleted(s.name) && (
                                <span className="inline-flex items-center gap-0.5 text-[9.5px] sm:text-[10px] font-black text-emerald-600 dark:text-emerald-400 shrink-0">
                                  <Check className="w-3 h-3" />
                                  <span>مكتمل</span>
                                </span>
                              )}
                            </div>
                          </td>
                          <td className={`py-2 px-1 sm:px-2.5 font-black tabular-nums ${s.count < 1 ? 'text-rose-500 dark:text-rose-400' : ''}`}>{s.count}</td>
                          <td className="py-2 px-1 sm:px-2.5 font-bold tabular-nums">{formatWithCommas(Number(s.weight.toFixed(0)), true)}</td>
                          <td className="py-2 px-1 sm:px-2.5 font-black tabular-nums">{formatWithCommas(s.amount, true)}</td>
                        </tr>
                      ))}
                      <tr className={`border-t-2 font-black text-[11px] sm:text-sm ${isDarkMode ? 'border-amber-500/40 bg-amber-950 text-amber-300' : 'border-amber-300 bg-amber-100/70 text-amber-900'}`}>
                        <td className="py-2 px-1.5 sm:px-3 text-right sm:text-center">
                          {isSpecificDelegateView ? `إجمالي ${activeDelegate}` : isAdmin ? 'الإجمالي الكلي' : `إجمالي ${currentUser?.name}`}
                        </td>
                        <td className={`py-2 px-1 sm:px-2.5 tabular-nums ${comprehensiveSummaryMetrics.count < 1 ? 'text-rose-500 dark:text-rose-400' : ''}`}>
                          {comprehensiveSummaryMetrics.count}
                        </td>
                        <td className="py-2 px-1 sm:px-2.5 tabular-nums">
                          {formatWithCommas(Number(comprehensiveSummaryMetrics.weight.toFixed(0)), true)}
                        </td>
                        <td className="py-2 px-1 sm:px-2.5 tabular-nums">
                          {formatWithCommas(comprehensiveSummaryMetrics.amount, true)}
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
      {/* 📋 2. جدول التقرير الكلي لجميع المندوبين (اليوم الحالي) */}
      <div
        ref={totalDelegatesSummaryRef}
        className={`p-1.5 sm:p-4 rounded-2xl border shadow-xl space-y-2 sm:space-y-3 ${
          isDarkMode ? 'bg-slate-900 border-emerald-500/30' : 'bg-white border-emerald-200'
        }`}
      >
        {/* Aggregated Delegate Comparison Table (جدول التقرير الكلي لجميع المندوبين لليوم الحالي) */}
        <div className="pt-0.5 sm:pt-1">
          <div className="flex items-center justify-between gap-2 flex-wrap mb-1.5 sm:mb-2 px-1 sm:px-0">
            <h4 className="text-xs sm:text-sm font-black text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
              <Users className="w-4 h-4 text-emerald-500 shrink-0" />
              <span>
                {isSpecificDelegateView
                  ? `ملخص تقرير اليوم للمندوب: ${activeDelegate}`
                  : 'جدول التقرير الكلي لجميع المندوبين (اليوم الحالي)'}
              </span>
            </h4>
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-[11px] text-slate-400">
                {isSpecificDelegateView ? 'مندوب محدد' : `${delegateDailySummaryList.length} مندوبين`}
              </span>
              {isStrictAdmin && !isSpecificDelegateView && (
                <button
                  type="button"
                  data-no-capture="true"
                  disabled={isSendingTotalDelegatesWhatsApp}
                  onClick={handleSendTotalDelegatesImageWhatsApp}
                  className="px-2.5 sm:px-3 py-1 sm:py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white text-[11px] sm:text-xs font-black shadow-md flex items-center gap-1.5 transition-all active:scale-95 cursor-pointer"
                  title="تحويل التقرير الحالي إلى صورة ثابتة وإرسال رابطها عبر واتساب"
                >
                  {isSendingTotalDelegatesWhatsApp ? (
                    <Loader2 className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0 animate-spin" />
                  ) : (
                    <MessageCircle className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
                  )}
                  <span>{isSendingTotalDelegatesWhatsApp ? 'جاري التجهيز...' : 'إرسال للواتساب (صورة)'}</span>
                </button>
              )}
            </div>
          </div>

          <div data-capture-table="true" className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
            <table className="w-full text-[9px] sm:text-xs text-center border-collapse">
              <thead>
                <tr className={`font-black leading-tight sm:whitespace-nowrap ${
                  isDarkMode ? 'bg-slate-800 text-slate-200 border-b border-slate-700' : 'bg-slate-100 text-slate-800 border-b border-slate-200'
                }`}>
                  <th className="py-1.5 sm:py-2 px-1 sm:px-2">المندوب</th>
                  <th className="py-1.5 sm:py-2 px-[3px] sm:px-2">
                    <span className="sm:hidden block">الفواتير</span>
                    <span className="hidden sm:inline">عدد الفواتير</span>
                  </th>
                  <th className="py-1.5 sm:py-2 px-[3px] sm:px-2">
                    <span className="sm:hidden block">المبيعات</span>
                    <span className="sm:hidden block text-[7.5px] font-bold opacity-75">(كغم)</span>
                    <span className="hidden sm:inline">وزن المبيعات اليوم (كغم)</span>
                  </th>
                  <th className="py-1.5 sm:py-2 px-[3px] sm:px-2">النسبة</th>
                  <th className="py-1.5 sm:py-2 px-[3px] sm:px-2">
                    <span className="sm:hidden block">الهدف</span>
                    <span className="sm:hidden block text-[7.5px] font-bold opacity-75">(كغم)</span>
                    <span className="hidden sm:inline">الهدف (كغم)</span>
                  </th>
                  <th className="py-1.5 sm:py-2 px-[3px] sm:px-2">الحالة</th>
                  <th className="py-1.5 sm:py-2 px-[3px] sm:px-2">
                    <span className="sm:hidden block">المسار</span>
                    <span className="hidden sm:inline">عدد محلات المسار</span>
                  </th>
                  <th className="py-1.5 sm:py-2 px-[3px] sm:px-2">
                    <span className="sm:hidden block">المتبقي</span>
                    <span className="hidden sm:inline">عدد المسار المتبقي</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {(isAdmin && !isSpecificDelegateView
                  ? delegateDailySummaryList
                  : delegateDailySummaryList.filter(item => normalizeArabic(item.name) === normalizeArabic(isSpecificDelegateView ? activeDelegate : (currentUser?.name || '')))
                ).map(item => {
                  const isCurrent = activeDelegate === item.name;
                  return (
                    <tr
                      key={item.name}
                      onClick={() => {
                        if (isAdmin) {
                          setActiveDelegate(item.name);
                          setViewMode('single');
                        }
                      }}
                      className={`transition-colors font-bold ${
                        isAdmin ? 'cursor-pointer' : ''
                      } ${
                        isCurrent
                          ? isDarkMode ? 'bg-emerald-950/40 hover:bg-emerald-950/60' : 'bg-emerald-50/80 hover:bg-emerald-100/70'
                          : isDarkMode ? 'hover:bg-slate-800/50' : 'hover:bg-slate-50'
                      }`}
                    >
                      <td className={`py-1.5 px-1 sm:px-2 font-black transition-colors leading-tight max-w-[78px] sm:max-w-none sm:whitespace-nowrap ${
                        isDelegateCompleted(item.name) ? 'bg-emerald-500/25 text-emerald-600 dark:text-emerald-300' : ''
                      }`}>
                        <div className="flex flex-col sm:flex-row items-center justify-center gap-0.5 sm:gap-1.5">
                          <span className="break-words">{item.name}</span>
                          {isDelegateCompleted(item.name) && (
                            <span className="inline-flex items-center gap-0.5 px-1 sm:px-1.5 py-0.2 sm:py-0.5 rounded text-[7.5px] sm:text-[10px] font-black bg-emerald-500 text-slate-950 shrink-0 shadow-xs">
                              <Check className="w-2 h-2 sm:w-3 sm:h-3 text-slate-950 font-black" />
                              <span>مكتمل</span>
                            </span>
                          )}
                        </div>
                      </td>
                      <td className={`py-1.5 px-[3px] sm:px-2 font-black tabular-nums whitespace-nowrap ${item.invoiceCount < 1 ? 'text-red-500' : 'text-emerald-600 dark:text-emerald-400'}`}>
                        {item.invoiceCount}
                      </td>
                      <td className="py-1.5 px-[3px] sm:px-2 font-bold tabular-nums whitespace-nowrap">
                        {formatWithCommas(Math.round(item.dailySalesWeight), true)}
                      </td>
                      <td className="py-1.5 px-[2px] sm:px-2 whitespace-nowrap">
                        <span className="inline-flex items-center justify-center max-sm:[&>span]:px-1 max-sm:[&>span]:py-0.2 max-sm:[&>span]:text-[8.5px] max-sm:[&>span]:gap-0.5 max-sm:[&_svg]:w-2.5 max-sm:[&_svg]:h-2.5">
                          {renderPercentBadge(item.pct, false)}
                        </span>
                      </td>
                      <td className="py-1.5 px-[3px] sm:px-2 font-bold tabular-nums whitespace-nowrap">
                        {formatWithCommas(Math.round(item.dailyTarget), true)}
                      </td>
                      <td className="py-1.5 px-[3px] sm:px-2 leading-tight sm:whitespace-nowrap">
                        {item.isAchieved ? (
                          <span className="inline-flex items-center justify-center gap-0.5 sm:gap-1 text-[8.5px] sm:text-[11px] font-black text-emerald-600 dark:text-emerald-400">
                            <CheckCircle2 className="w-2.5 h-2.5 sm:w-3.5 sm:h-3.5 shrink-0" />
                            <span>مكتمل</span>
                          </span>
                        ) : (
                          <span className="inline-flex flex-col sm:inline-flex sm:flex-row items-center justify-center gap-0.5 sm:gap-1 text-[8px] sm:text-[11px] font-black text-red-600 dark:text-red-400">
                            <span className="inline-flex items-center gap-0.5">
                              <AlertTriangle className="hidden sm:inline w-3.5 h-3.5 shrink-0 animate-bounce" />
                              <span>متبقي</span>
                            </span>
                            <span className="tabular-nums">
                              {formatWithCommas(Math.round(item.remaining))}
                              <span className="hidden sm:inline"> كغم</span>
                            </span>
                          </span>
                        )}
                      </td>
                      <td className="py-1.5 px-[3px] sm:px-2 font-black tabular-nums whitespace-nowrap text-slate-700 dark:text-slate-300">
                        {item.routeShopsCount}
                      </td>
                      <td className={`py-1.5 px-[3px] sm:px-2 font-black tabular-nums whitespace-nowrap ${
                        item.remainingRouteShops > 0
                          ? 'text-amber-600 dark:text-amber-400'
                          : 'text-emerald-600 dark:text-emerald-400'
                      }`}>
                        {item.remainingRouteShops}
                      </td>
                    </tr>
                  );
                })}

                {/* Branch Totals Row - shown when viewing all delegates or supervisor */}
                {!isSpecificDelegateView && (
                <tr className={`font-black border-t-2 leading-tight sm:whitespace-nowrap ${
                  isDarkMode
                    ? 'bg-slate-950 text-emerald-400 border-emerald-500/40'
                    : 'bg-emerald-50/90 text-emerald-900 border-emerald-300'
                }`}>
                  <td className="py-2 px-1 sm:px-2 font-black max-w-[78px] sm:max-w-none">
                    {branchDelegateDailyTotals.name}
                  </td>
                  <td className="py-2 px-[3px] sm:px-2 font-black tabular-nums whitespace-nowrap">
                    {branchDelegateDailyTotals.invoiceCount}
                  </td>
                  <td className="py-2 px-[3px] sm:px-2 font-black tabular-nums whitespace-nowrap">
                    {formatWithCommas(Math.round(branchDelegateDailyTotals.dailySalesWeight), true)}
                  </td>
                  <td className="py-2 px-[2px] sm:px-2 whitespace-nowrap">
                    <span className="inline-flex items-center justify-center max-sm:[&>span]:px-1 max-sm:[&>span]:py-0.2 max-sm:[&>span]:text-[8.5px] max-sm:[&>span]:gap-0.5 max-sm:[&_svg]:w-2.5 max-sm:[&_svg]:h-2.5">
                      {renderPercentBadge(branchDelegateDailyTotals.pct, false)}
                    </span>
                  </td>
                  <td className="py-2 px-[3px] sm:px-2 font-black tabular-nums whitespace-nowrap">
                    {formatWithCommas(Math.round(branchDelegateDailyTotals.dailyTarget), true)}
                  </td>
                  <td className="py-2 px-[3px] sm:px-2">
                    {branchDelegateDailyTotals.isAchieved ? (
                      <span className="inline-flex items-center justify-center gap-0.5 sm:gap-1 text-[8.5px] sm:text-xs font-black text-emerald-600 dark:text-emerald-400">
                        <CheckCircle2 className="w-2.5 h-2.5 sm:w-3.5 sm:h-3.5 shrink-0" />
                        <span>محقق</span>
                        <span className="hidden sm:inline">إجمالاً</span>
                      </span>
                    ) : (
                      <span className="inline-flex flex-col sm:flex-row items-center justify-center gap-0.5 sm:gap-1 text-[8px] sm:text-xs font-black text-red-600 dark:text-red-400">
                        <span className="inline-flex items-center gap-0.5">
                          <AlertTriangle className="hidden sm:inline w-3.5 h-3.5 shrink-0" />
                          <span>متبقي</span>
                        </span>
                        <span className="tabular-nums">
                          {formatWithCommas(Math.round(branchDelegateDailyTotals.remaining))}
                          <span className="hidden sm:inline"> كغم</span>
                        </span>
                      </span>
                    )}
                  </td>
                  <td className="py-2 px-[3px] sm:px-2 font-black tabular-nums whitespace-nowrap">
                    {branchDelegateDailyTotals.routeShopsCount}
                  </td>
                  <td className="py-2 px-[3px] sm:px-2 font-black tabular-nums whitespace-nowrap">
                    {branchDelegateDailyTotals.remainingRouteShops}
                  </td>
                </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* 📊 3. تقرير المفرد والجملة + مبيعات الأصناف (الألبان والمجمدات) - للأدمن ومدخل البيانات فقط */}
      {isAdminOrDataEntryReport && (
        <div
          ref={retailWholesaleSummaryRef}
          className={`p-2.5 sm:p-5 rounded-2xl border shadow-xl space-y-4 ${
            isDarkMode ? 'bg-slate-900 border-slate-700/80' : 'bg-white border-slate-200'
          }`}
          dir="rtl"
        >
          {/* Unified Header & Download/WhatsApp Action */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pb-3 border-b border-slate-200 dark:border-slate-700/80">
            <div className="space-y-0.5">
              <h4 className="text-xs sm:text-base font-black text-slate-900 dark:text-white flex items-center gap-2">
                <Receipt className="w-4 h-4 sm:w-5 sm:h-5 text-emerald-500 shrink-0" />
                <span>تقرير مبيعات المفرد والجملة والأصناف (اليوم الحالي)</span>
              </h4>
              <p className="text-[10.5px] sm:text-xs font-bold text-slate-500 dark:text-slate-400">
                {todayDayName ? `${todayDayName} • ` : ''}{todayDateString}
              </p>
            </div>
            <button
              type="button"
              data-no-capture="true"
              disabled={isSendingRetailWholesaleWhatsApp}
              onClick={handleDownloadAndShareRetailWholesaleImage}
              className="w-full sm:w-auto px-3 sm:px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white text-[11px] sm:text-xs font-black shadow-md flex items-center justify-center gap-1.5 transition-all active:scale-95 cursor-pointer whitespace-nowrap"
              title="تحميل التقرير الحالي كصورة وإرساله إلى واتساب"
            >
              {isSendingRetailWholesaleWhatsApp ? (
                <Loader2 className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0 animate-spin" />
              ) : (
                <>
                  <Download className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
                  <MessageCircle className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
                </>
              )}
              <span>
                {isSendingRetailWholesaleWhatsApp
                  ? 'جاري تجهيز الصورة...'
                  : 'تحميل صورة التقرير وإرسالها للواتساب'}
              </span>
            </button>
          </div>

          {/* 2-Column Split Layout: Half 1 (Retail & Wholesale Totals) | Half 2 (Dairy & Frozen Categories) */}
          <div data-split-report="true" className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-stretch">
            {/* Half 1: Retail & Wholesale Totals (without delegates) — vertical structured layout */}
            <div className="flex flex-col justify-between gap-4 min-w-0">
              {/* 3A. Retail Table (جدول مبيعات المفرد) */}
              <div className="flex-1 flex flex-col justify-between overflow-hidden rounded-lg border border-black/80 shadow-xs bg-white">
                <table className="w-full h-full table-fixed text-xs sm:text-sm border-collapse">
                  <thead>
                    <tr className="bg-emerald-700 text-white">
                      <th colSpan={2} className="py-2 px-3 border-b border-black/80">
                        <div className="flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 font-black text-xs sm:text-sm">
                            <ShoppingBag className="w-4 h-4 shrink-0" />
                            <span>جدول مبيعات المفرد</span>
                          </span>
                          <span className="text-[11px] font-bold opacity-95 tabular-nums">
                            {todayDateString}
                          </span>
                        </div>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr>
                      <td className="bg-emerald-700 text-white font-black py-3 px-3 border-b border-l border-black/80 text-center">
                        مبيعات المفرد وزن
                      </td>
                      <td className="bg-white text-slate-950 font-black py-3 px-3 border-b border-black/80 text-center tabular-nums text-sm sm:text-base whitespace-nowrap">
                        {formatWithCommas(Math.round(totalRetailStats.weight), true)}{' '}
                        <span className="text-[11px] font-bold text-slate-600">كغم</span>
                      </td>
                    </tr>
                    <tr>
                      <td className="bg-emerald-700 text-white font-black py-3 px-3 border-b border-l border-black/80 text-center">
                        مبيعات المفرد ديناري
                      </td>
                      <td className="bg-emerald-50/70 text-emerald-900 font-black py-3 px-3 border-b border-black/80 text-center tabular-nums text-sm sm:text-base whitespace-nowrap">
                        {formatWithCommas(totalRetailStats.amount, true)}{' '}
                        <span className="text-[11px] font-bold text-emerald-700">د.ع</span>
                      </td>
                    </tr>
                    <tr>
                      <td className="bg-emerald-700 text-white font-black py-3 px-3 border-l border-black/80 text-center">
                        عدد فواتير المفرد
                      </td>
                      <td
                        className={`bg-white font-black py-3 px-3 text-center tabular-nums text-sm sm:text-base whitespace-nowrap ${
                          totalRetailStats.count < 1 ? 'text-rose-600' : 'text-slate-950'
                        }`}
                      >
                        {totalRetailStats.count}{' '}
                        <span className="text-[11px] font-bold text-slate-500">فاتورة</span>
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>

              {/* 3B. Wholesale Table (جدول مبيعات الجملة) */}
              <div className="flex-1 flex flex-col justify-between overflow-hidden rounded-lg border border-black/80 shadow-xs bg-white">
                <table className="w-full h-full table-fixed text-xs sm:text-sm border-collapse">
                  <thead>
                    <tr className="bg-indigo-700 text-white">
                      <th colSpan={2} className="py-2 px-3 border-b border-black/80">
                        <div className="flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 font-black text-xs sm:text-sm">
                            <Package className="w-4 h-4 shrink-0" />
                            <span>جدول مبيعات الجملة</span>
                          </span>
                          <span className="text-[11px] font-bold opacity-95 tabular-nums">
                            {todayDateString}
                          </span>
                        </div>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr>
                      <td className="bg-indigo-700 text-white font-black py-3 px-3 border-b border-l border-black/80 text-center">
                        مبيعات الجملة وزن
                      </td>
                      <td className="bg-white text-slate-950 font-black py-3 px-3 border-b border-black/80 text-center tabular-nums text-sm sm:text-base whitespace-nowrap">
                        {formatWithCommas(Math.round(totalWholesaleStats.weight), true)}{' '}
                        <span className="text-[11px] font-bold text-slate-600">كغم</span>
                      </td>
                    </tr>
                    <tr>
                      <td className="bg-indigo-700 text-white font-black py-3 px-3 border-b border-l border-black/80 text-center">
                        مبيعات الجملة ديناري
                      </td>
                      <td className="bg-indigo-50/70 text-indigo-900 font-black py-3 px-3 border-b border-black/80 text-center tabular-nums text-sm sm:text-base whitespace-nowrap">
                        {formatWithCommas(totalWholesaleStats.amount, true)}{' '}
                        <span className="text-[11px] font-bold text-indigo-700">د.ع</span>
                      </td>
                    </tr>
                    <tr>
                      <td className="bg-indigo-700 text-white font-black py-3 px-3 border-l border-black/80 text-center">
                        عدد فواتير الجملة
                      </td>
                      <td
                        className={`bg-white font-black py-3 px-3 text-center tabular-nums text-sm sm:text-base whitespace-nowrap ${
                          totalWholesaleStats.count < 1 ? 'text-rose-600' : 'text-slate-950'
                        }`}
                      >
                        {totalWholesaleStats.count}{' '}
                        <span className="text-[11px] font-bold text-slate-500">فاتورة</span>
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>

              {/* 3C. Combined Total Table (مجموع الجدولين: المفرد + الجملة) */}
              <div className="flex-1 flex flex-col justify-between overflow-hidden rounded-lg border border-black/80 shadow-xs bg-white">
                <table className="w-full h-full table-fixed text-xs sm:text-sm border-collapse">
                  <thead>
                    <tr className="bg-slate-800 text-white">
                      <th colSpan={2} className="py-2 px-3 border-b border-black/80">
                        <div className="flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 font-black text-xs sm:text-sm">
                            <Award className="w-4 h-4 text-amber-400 shrink-0" />
                            <span>المجموع (المفرد + الجملة)</span>
                          </span>
                          <span className="text-[11px] font-bold opacity-95 tabular-nums">
                            {todayDateString}
                          </span>
                        </div>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr>
                      <td className="bg-slate-800 text-white font-black py-2.5 px-3 border-b border-l border-black/80 text-center">
                        إجمالي المبيعات وزن
                      </td>
                      <td className="bg-white text-slate-950 font-black py-2.5 px-3 border-b border-black/80 text-center tabular-nums text-sm sm:text-base whitespace-nowrap">
                        {formatWithCommas(Math.round(totalAllStats.weight), true)}{' '}
                        <span className="text-[11px] font-bold text-slate-600">كغم</span>
                      </td>
                    </tr>
                    <tr>
                      <td className="bg-slate-800 text-white font-black py-2.5 px-3 border-b border-l border-black/80 text-center">
                        إجمالي المبيعات ديناري
                      </td>
                      <td className="bg-amber-50 text-amber-950 font-black py-2.5 px-3 border-b border-black/80 text-center tabular-nums text-sm sm:text-base whitespace-nowrap">
                        {formatWithCommas(totalAllStats.amount, true)}{' '}
                        <span className="text-[11px] font-bold text-amber-700">د.ع</span>
                      </td>
                    </tr>
                    <tr>
                      <td className="bg-slate-800 text-white font-black py-2.5 px-3 border-l border-black/80 text-center">
                        إجمالي عدد الفواتير
                      </td>
                      <td
                        className={`bg-white font-black py-2.5 px-3 text-center tabular-nums text-sm sm:text-base whitespace-nowrap ${
                          totalAllStats.count < 1 ? 'text-rose-600' : 'text-slate-950'
                        }`}
                      >
                        {totalAllStats.count}{' '}
                        <span className="text-[11px] font-bold text-slate-500">فاتورة</span>
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>

            {/* Half 2: Dairy (Gold) & Frozen (Blue) Category Sales Tables */}
            <div className="space-y-4 min-w-0">
              {/* Dairy Table (Gold / Amber) - مبيعات الاصناف */}
              <div className="space-y-1.5">
                <h5 className="text-xs sm:text-sm font-black text-[#9a6f00] dark:text-amber-300 flex items-center gap-1.5">
                  <Layers className="w-4 h-4 shrink-0" />
                  <span>مبيعات الاصناف</span>
                </h5>
                <div className="overflow-x-auto rounded-lg border border-black/80 shadow-xs">
                  <table className="w-full table-fixed text-xs sm:text-sm text-center border-collapse">
                  <thead>
                    <tr>
                      <th
                        rowSpan={2}
                        className="w-[44%] bg-[#b8860b] text-white font-black py-2 px-2 border border-black/80 tabular-nums align-middle"
                      >
                        {todayDateString}
                      </th>
                      <th
                        colSpan={2}
                        className="bg-[#f5d76e] text-slate-950 font-black py-1.5 px-2 border border-black/80"
                      >
                        المبيعات
                      </th>
                    </tr>
                    <tr>
                      <th className="w-[28%] bg-[#f5d76e] text-slate-950 font-black py-1.5 px-2 border border-black/80">
                        وزن
                      </th>
                      <th className="w-[28%] bg-[#f5d76e] text-slate-950 font-black py-1.5 px-2 border border-black/80">
                        ديناري
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {dailyCategoryGroupsSummary.dairyRows.map((row) => (
                      <tr key={`dairy_${row.label}`}>
                        <td className="bg-[#b8860b] text-white font-black py-1.5 px-2 border border-black/80">
                          {row.label}
                        </td>
                        <td className="bg-white text-slate-950 font-black py-1.5 px-2 border border-black/80 tabular-nums whitespace-nowrap">
                          {row.weight.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}
                        </td>
                        <td className="bg-white text-slate-950 font-black py-1.5 px-2 border border-black/80 tabular-nums whitespace-nowrap">
                          {formatWithCommas(Math.round(row.amount), true)}
                        </td>
                      </tr>
                    ))}
                    <tr className="bg-[#8a6500] text-white font-black">
                      <td className="py-2 px-2 border border-black/80">
                        المجموع
                      </td>
                      <td className="py-2 px-2 border border-black/80 tabular-nums whitespace-nowrap">
                        {dailyCategoryGroupsSummary.dairyTotalWeight.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}
                      </td>
                      <td className="py-2 px-2 border border-black/80 tabular-nums whitespace-nowrap">
                        {formatWithCommas(Math.round(dailyCategoryGroupsSummary.dairyTotalAmount), true)}
                      </td>
                    </tr>
                  </tbody>
                  </table>
                </div>
              </div>

              {/* Frozen Table (Blue) - مبيعات التجميد - مفرد */}
              <div className="space-y-1.5">
                <h5 className="text-xs sm:text-sm font-black text-[#2f5597] dark:text-blue-300 flex items-center gap-1.5">
                  <Package className="w-4 h-4 shrink-0" />
                  <span>مبيعات التجميد - مفرد</span>
                </h5>
                <div className="overflow-x-auto rounded-lg border border-black/80 shadow-xs">
                <table className="w-full table-fixed text-xs sm:text-sm text-center border-collapse">
                  <thead>
                    <tr>
                      <th
                        rowSpan={2}
                        className="w-[44%] bg-[#4472c4] text-white font-black py-2 px-2 border border-black/80 tabular-nums align-middle"
                      >
                        {todayDateString}
                      </th>
                      <th
                        colSpan={2}
                        className="bg-[#b4c6e7] text-slate-950 font-black py-1.5 px-2 border border-black/80"
                      >
                        المبيعات
                      </th>
                    </tr>
                    <tr>
                      <th className="w-[28%] bg-[#b4c6e7] text-slate-950 font-black py-1.5 px-2 border border-black/80">
                        وزن
                      </th>
                      <th className="w-[28%] bg-[#b4c6e7] text-slate-950 font-black py-1.5 px-2 border border-black/80">
                        ديناري
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {dailyCategoryGroupsSummary.frozenRows.map((row) => (
                      <tr key={`frozen_${row.label}`}>
                        <td className="bg-[#4472c4] text-white font-black py-1.5 px-2 border border-black/80 leading-tight">
                          {row.label}
                        </td>
                        <td className="bg-white text-slate-950 font-black py-1.5 px-2 border border-black/80 tabular-nums whitespace-nowrap">
                          {row.weight.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}
                        </td>
                        <td className="bg-white text-slate-950 font-black py-1.5 px-2 border border-black/80 tabular-nums whitespace-nowrap">
                          {formatWithCommas(Math.round(row.amount), true)}
                        </td>
                      </tr>
                    ))}
                    <tr className="bg-[#0070c0] text-white font-black">
                      <td className="py-2 px-2 border border-black/80">
                        المجموع
                      </td>
                      <td className="py-2 px-2 border border-black/80 tabular-nums whitespace-nowrap">
                        {dailyCategoryGroupsSummary.frozenTotalWeight.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}
                      </td>
                      <td className="py-2 px-2 border border-black/80 tabular-nums whitespace-nowrap">
                        {formatWithCommas(Math.round(dailyCategoryGroupsSummary.frozenTotalAmount), true)}
                      </td>
                    </tr>
                  </tbody>
                </table>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Delegate's Own Info Banner */}
      {!isAdmin && (
        <div className={`px-2.5 py-2 sm:px-3.5 sm:py-2.5 rounded-xl border shadow-xs flex items-center justify-between gap-2 ${
          isDarkMode ? 'bg-slate-900 border-emerald-500/30' : 'bg-emerald-50/80 border-emerald-300/80'
        }`}>
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-7 h-7 sm:w-9 sm:h-9 rounded-lg sm:rounded-xl bg-emerald-600 text-white flex items-center justify-center font-black shrink-0">
              <User className="w-4 h-4 sm:w-5 sm:h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-xs sm:text-sm font-black text-slate-900 dark:text-slate-100 truncate">
                جدول أهداف ومبيعات: {String(currentUser?.name || '')}
              </h2>
              <p className="text-[10px] sm:text-[11px] font-bold text-slate-600 dark:text-slate-400 tabular-nums truncate">
                أيام العمل: {config.workingDays} يوم · المتبقية: {config.remainingDays} يوم
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            {currentTable.totals.totalDailyTarget > 0 && (
              currentTable.totals.totalDailySales < currentTable.totals.totalDailyTarget ? (
                <div className="hidden sm:flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-red-100 dark:bg-red-950/70 border border-red-300 dark:border-red-800 text-red-800 dark:text-red-300 text-xs font-black">
                  <AlertTriangle className="w-3.5 h-3.5 text-red-600 dark:text-red-400 shrink-0 animate-bounce" />
                  <span>لم يحقق التاركت اليومي</span>
                </div>
              ) : (
                <div className="hidden sm:flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-100 dark:bg-emerald-950/70 border border-emerald-300 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300 text-xs font-black">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  <span>حقق التاركت اليومي</span>
                </div>
              )
            )}
            <div className="text-left px-2 py-0.5 sm:p-0 rounded-md sm:rounded-none bg-white/80 dark:bg-slate-800/80 sm:bg-transparent sm:dark:bg-transparent border border-emerald-200/80 dark:border-emerald-800/50 sm:border-0">
              <span className="text-[9px] sm:text-[10px] font-bold text-slate-500 dark:text-slate-400 block leading-none">تاريخ اليوم</span>
              <span className="text-[10.5px] sm:text-xs font-black text-emerald-700 dark:text-emerald-400 tabular-nums leading-tight">{todayDateString}</span>
            </div>
          </div>
        </div>
      )}

      {/* Main Table Content */}
      <div ref={printRef} className="space-y-3 sm:space-y-5">
        
        {viewMode === 'all' && isAdmin ? (
          /* All Delegates Tables Overview */
          <div className="space-y-6">
            {delegateNamesList.map(del => {
              const table = getDelegateTableData(del);
              return (
                <div key={del}>
                  <DelegateTableView
                    table={table}
                    isDarkMode={isDarkMode}
                    isAdmin={isAdmin}
                    remainingDays={config.remainingDays}
                    renderPercentBadge={renderPercentBadge}
                    onStartEdit={(delegateName, categoryName, field, currentVal) => {
                      setEditingCell({ delegateName, categoryName, field });
                      setEditValue(String(currentVal || ''));
                    }}
                    isRafatJamal={isRafatJamal}
                    isStrictAdmin={isStrictAdmin}
                    headerTitle={`جدول المندوب: ${del}`}
                  />
                </div>
              );
            })}

            {isStrictAdmin && (
              <div className="pt-4 border-t-2 border-indigo-500/30">
                <DelegateTableView
                  table={supervisorTableData}
                  isDarkMode={isDarkMode}
                  isAdmin={isAdmin}
                  remainingDays={config.remainingDays}
                  renderPercentBadge={renderPercentBadge}
                  onStartEdit={() => {}}
                  defaultLayoutMode="table"
                  isRafatJamal={isRafatJamal}
                  isStrictAdmin={isStrictAdmin}
                  headerTitle="جدول تاركت المشرف (إجمالي مبيعات وتاركت المندوبين)"
                  headerSubtitle="إجمالي الفرع بالكامل"
                />
              </div>
            )}
          </div>
        ) : (
          /* Single Delegate Table View */
          <div className="space-y-4">
            {/* Clear Delegate Name Header & KPI Summary Cards (Admin Only - Hidden from Delegates) */}
            {isAdmin && (
              <>
                <div className="flex items-center justify-between px-1 py-1 bg-emerald-50/50 dark:bg-emerald-950/20 rounded-2xl border border-emerald-100 dark:border-emerald-900/40 mb-1">
                  <h2 className="text-base sm:text-lg font-black text-emerald-800 dark:text-emerald-300 flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-emerald-600 text-white flex items-center justify-center shadow-sm shrink-0">
                      <User className="w-5 h-5 text-white" />
                    </div>
                    <div className="flex flex-col">
                      <span className="text-[10px] text-emerald-600/70 dark:text-emerald-500/50 font-bold leading-tight">عرض بيانات المندوب</span>
                      <span className="leading-tight">جدول المندوب: {activeDelegate === 'الكل' || !activeDelegate ? (currentUser?.name || 'المندوب') : activeDelegate}</span>
                    </div>
                  </h2>
                </div>

                {/* KPI Summary Cards */}
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                  {/* Daily Target */}
                  <div className={`p-3.5 rounded-2xl border shadow-sm space-y-1 ${
                    isDarkMode ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-200'
                  }`}>
                    <div className="flex items-center justify-between text-slate-500 dark:text-slate-400">
                      <span className="text-xs font-bold">التاركت اليومي</span>
                      <Target className="w-4 h-4 text-emerald-500" />
                    </div>
                    <div className="text-lg sm:text-xl font-black text-slate-900 dark:text-white">
                      {formatWithCommas(Math.round(currentTable.totals.totalDailyTarget))} <span className="text-xs font-normal text-slate-400">كغم</span>
                    </div>
                    <p className="text-[10px] text-slate-400">المتبقي ÷ {config.remainingDays} يوم</p>
                  </div>

                  {/* Daily Sales */}
                  <div className={`p-3.5 rounded-2xl border shadow-sm space-y-1 ${
                    isDarkMode ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-200'
                  }`}>
                    <div className="flex items-center justify-between text-slate-500 dark:text-slate-400">
                      <span className="text-xs font-bold">مبيعات اليوم</span>
                      <TrendingUp className="w-4 h-4 text-teal-500" />
                    </div>
                    <div className="text-lg sm:text-xl font-black text-slate-900 dark:text-white flex items-center justify-between">
                      <span>{formatWithCommas(Math.round(currentTable.totals.totalDailySales))} <span className="text-xs font-normal text-slate-400">كغم</span></span>
                      {renderPercentBadge(currentTable.totals.totalDailyPct, false)}
                    </div>
                    {currentTable.totals.totalDailyTarget > 0 && currentTable.totals.totalDailySales < currentTable.totals.totalDailyTarget ? (
                      <div className="flex items-center gap-1 text-[10px] font-black text-red-600 dark:text-red-400 pt-0.5">
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0 animate-bounce" />
                        <span>لم يحقق التاركت اليومي (متبقي {formatWithCommas(Math.round(currentTable.totals.totalDailyTarget - currentTable.totals.totalDailySales))} كغم)</span>
                      </div>
                    ) : (
                      <p className="text-[10px] text-slate-400">من الفواتير المسجلة اليوم</p>
                    )}
                  </div>

                  {/* Monthly Target */}
                  <div className={`p-3.5 rounded-2xl border shadow-sm space-y-1 ${
                    isDarkMode ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-200'
                  }`}>
                    <div className="flex items-center justify-between text-slate-500 dark:text-slate-400">
                      <span className="text-xs font-bold">التاركت الشهري</span>
                      <Scale className="w-4 h-4 text-indigo-500" />
                    </div>
                    <div className="text-lg sm:text-xl font-black text-slate-900 dark:text-white">
                      {formatWithCommas(Math.round(currentTable.totals.totalMonthlyTarget))} <span className="text-xs font-normal text-slate-400">كغم</span>
                    </div>
                    <p className="text-[10px] text-slate-400">من ملف الإكسل المرفوع</p>
                  </div>

                  {/* Monthly Sales */}
                  <div className={`p-3.5 rounded-2xl border shadow-sm space-y-1 ${
                    isDarkMode ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-200'
                  }`}>
                    <div className="flex items-center justify-between text-slate-500 dark:text-slate-400">
                      <span className="text-xs font-bold">المبيعات الشهرية</span>
                      <Percent className="w-4 h-4 text-amber-500" />
                    </div>
                    <div className="text-lg sm:text-xl font-black text-slate-900 dark:text-white flex items-center justify-between">
                      <span>{formatWithCommas(Math.round(currentTable.totals.totalMonthlySales))} <span className="text-xs font-normal text-slate-400">كغم</span></span>
                      {renderPercentBadge(currentTable.totals.totalMonthlyPct)}
                    </div>
                    <p className="text-[10px] text-slate-400">المتبقي: {formatWithCommas(Math.round(currentTable.totals.totalRemainingMonthly))} كغم</p>
                  </div>
                </div>
              </>
            )}

            {/* Table */}
            <DelegateTableView
              table={currentTable}
              isDarkMode={isDarkMode}
              isAdmin={isAdmin}
              remainingDays={config.remainingDays}
              renderPercentBadge={renderPercentBadge}
              onStartEdit={(delegateName, categoryName, field, currentVal) => {
                setEditingCell({ delegateName, categoryName, field });
                setEditValue(String(currentVal || ''));
              }}
              supervisorTable={isSpecificDelegateView ? undefined : supervisorTableData}
              isRafatJamal={isRafatJamal}
              isStrictAdmin={isStrictAdmin}
            />
          </div>
        )}
      </div>

      {/* Inline Edit Modal for Admin */}
      {editingCell && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-xs" onClick={() => setEditingCell(null)}>
          <div className={`w-full max-w-sm p-5 rounded-2xl shadow-2xl border text-right space-y-4 animate-in zoom-in-95 ${
            isDarkMode ? 'bg-slate-900 border-slate-700 text-white' : 'bg-white border-slate-200 text-slate-900'
          }`} onClick={(e) => e.stopPropagation()}>
            <div>
              <h3 className="text-sm font-black text-emerald-600 dark:text-emerald-400">
                تعديل {editingCell.field === 'monthlyTarget' ? 'الهدف الشهري' : 'المبيعات الشهرية'}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                المندوب: {editingCell.delegateName} | الصنف: {editingCell.categoryName}
              </p>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-1">
                القيمة الجديدة (بالكيلوغرام)
              </label>
              <input
                type="number"
                step="any"
                autoFocus
                value={editValue}
                onChange={(e) => setEditValue(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleSaveInlineEdit();
                  if (e.key === 'Escape') setEditingCell(null);
                }}
                className={`w-full px-3 py-2 rounded-xl text-sm font-black border text-center transition-all ${
                  isDarkMode
                    ? 'bg-slate-800 border-slate-700 text-white focus:border-emerald-500'
                    : 'bg-slate-50 border-slate-300 text-slate-900 focus:border-emerald-600'
                }`}
              />
            </div>

            <div className="flex items-center gap-2 pt-1">
              <button
                onClick={() => setEditingCell(null)}
                className={`flex-1 py-2 rounded-xl text-xs font-bold border transition-colors ${
                  isDarkMode ? 'bg-slate-800 border-slate-700 text-slate-300 hover:bg-slate-700' : 'bg-slate-100 border-slate-200 text-slate-700 hover:bg-slate-200'
                }`}
              >
                إلغاء
              </button>
              <button
                onClick={handleSaveInlineEdit}
                className="flex-1 py-2 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-black rounded-xl shadow-md transition-all cursor-pointer"
              >
                حفظ التعديل
              </button>
            </div>
          </div>
        </div>
      )}



      {/* Note / Guide Footer (Admin Only - hidden when a specific delegate is selected) */}
      {isAdmin && !isSpecificDelegateView && (
        <div className={`p-4 rounded-2xl border text-xs leading-relaxed space-y-1 ${
          isDarkMode ? 'bg-slate-900/60 border-slate-800/80 text-slate-400' : 'bg-slate-50 border-slate-200 text-slate-600'
        }`}>
          <p className="font-bold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
            <Sparkles className="w-4 h-4 text-emerald-500" />
            <span>ملاحظات الحساب والمعادلات في التقرير (11):</span>
          </p>
          <ul className="list-disc list-inside space-y-0.5 text-[11px] pr-2">
            <li><strong>المتبقي من الهدف الشهري:</strong> (الهدف الشهري - المبيعات الشهرية).</li>
            <li><strong>التاركت اليومي:</strong> (المتبقي من الهدف الشهري ÷ الأيام المتبقية للشهر).</li>
            <li><strong>المبيعات اليومية:</strong> يتم جلبها فوراً من فواتير اليوم للمندوب وتصنيفها آلياً حسب الصنف من الـ 15 صنفاً.</li>
            <li><strong>نسبة الإنجاز اليومية:</strong> (المبيعات اليومية ÷ التاركت اليومي) × 100%.</li>
            <li><strong>نسبة الإنجاز الشهرية:</strong> (المبيعات الشهرية ÷ الهدف الشهري) × 100%.</li>
          </ul>

          {/* Color and Status Legend */}
          <div className="pt-2.5 mt-2 border-t border-slate-200 dark:border-slate-800 flex items-center gap-3 flex-wrap text-[11px] font-black">
            <span className="text-slate-500 dark:text-slate-400">دلالات الألوان والرموز:</span>
            <span className="inline-flex items-center gap-1 text-red-700 dark:text-red-400">
              <span className="w-2.5 h-2.5 rounded-full bg-red-500 inline-block"></span>
              <span>أحمر: النسبة أقل من 75%</span>
            </span>
            <span className="inline-flex items-center gap-1 text-slate-600 dark:text-slate-300">
              <span className="w-2.5 h-2.5 rounded-full bg-slate-400 inline-block"></span>
              <span>عادي: النسبة بين 75% و 120%</span>
            </span>
            <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400">
              <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 inline-block"></span>
              <span>أخضر: النسبة تتجاوز 120%</span>
            </span>
          </div>
        </div>
      )}



      {/* 📊 2. الأهداف والمبيعات التراكمية الإضافية */}
      {!extraTargetsStats.isTotal ? (() => {
        const remainingWorkDays = Math.max(1, Number(config.remainingDays ?? inputRemainingDays) || 1);

        const iqdTarget = Number(extraTargetsStats.iqdTarget) || 0;
        const iqdSales = Number(extraTargetsStats.iqdSales) || 0;
        const iqdPct = iqdTarget > 0 ? Math.max(0, Number(extraTargetsStats.iqdPct) || 0) : 0;
        const iqdDone = iqdTarget > 0 && iqdPct >= 100;
        const iqdRemaining = Math.max(0, Math.round(iqdTarget - iqdSales));
        const iqdSurplus = Math.max(0, Math.round(iqdSales - iqdTarget));
        const iqdDailyPace = iqdRemaining > 0 ? Math.ceil(iqdRemaining / remainingWorkDays) : 0;

        const shopsTarget = Number(extraTargetsStats.shopsTarget) || 0;
        const shopsActual = Number(extraTargetsStats.shopsActual) || 0;
        const shopsPct = shopsTarget > 0 ? Math.max(0, Number(extraTargetsStats.shopsPct) || 0) : 0;
        const shopsDone = shopsTarget > 0 && shopsPct >= 100;
        const shopsRemaining = Math.max(0, Math.round(shopsTarget - shopsActual));
        const shopsSurplus = Math.max(0, Math.round(shopsActual - shopsTarget));
        const shopsDailyPace = shopsRemaining > 0 ? Math.ceil(shopsRemaining / remainingWorkDays) : 0;

        const extraTarget = Number(extraTargetsStats.extraCustTarget) || 0;
        const extraActual = Number(extraTargetsStats.extraCustActual) || 0;
        const extraPct = extraTarget > 0 ? Math.max(0, Number(extraTargetsStats.extraCustPct) || 0) : 0;
        const extraDone = extraTarget > 0 && extraPct >= 100;
        const extraRemaining = Math.max(0, Math.round(extraTarget - extraActual));
        const extraSurplus = Math.max(0, Math.round(extraActual - extraTarget));
        const extraDailyPace = extraRemaining > 0 ? Math.ceil(extraRemaining / remainingWorkDays) : 0;

        const configuredGoalsCount = (iqdTarget > 0 ? 1 : 0) + (shopsTarget > 0 ? 1 : 0) + (extraTarget > 0 ? 1 : 0);
        const completedGoalsCount = (iqdDone ? 1 : 0) + (shopsDone ? 1 : 0) + (extraDone ? 1 : 0);

        const renderRing = (pct: number, done: boolean, configured: boolean) => {
          const r = 23;
          const circ = 2 * Math.PI * r;
          const clamped = Math.min(100, Math.max(0, pct));
          const offset = circ * (1 - clamped / 100);
          const strokeClass = !configured
            ? 'text-slate-300 dark:text-slate-700'
            : done
            ? 'text-emerald-600 dark:text-emerald-400'
            : pct >= 70
            ? 'text-slate-800 dark:text-slate-200'
            : 'text-amber-500 dark:text-amber-400';

          return (
            <div className="relative w-[56px] h-[56px] sm:w-[64px] sm:h-[64px] shrink-0 flex items-center justify-center">
              <svg className="w-full h-full -rotate-90" viewBox="0 0 58 58" aria-hidden="true">
                <circle
                  cx="29"
                  cy="29"
                  r={r}
                  fill="none"
                  strokeWidth="5.5"
                  className="stroke-slate-200/80 dark:stroke-slate-800"
                />
                {configured && (
                  <circle
                    cx="29"
                    cy="29"
                    r={r}
                    fill="none"
                    strokeWidth="5.5"
                    strokeLinecap="round"
                    strokeDasharray={circ}
                    strokeDashoffset={offset}
                    stroke="currentColor"
                    className={`${strokeClass} transition-[stroke-dashoffset] duration-300`}
                  />
                )}
              </svg>
              <span
                className={`absolute inset-0 flex items-center justify-center text-xs sm:text-sm font-extrabold tabular-nums ${
                  !configured
                    ? 'text-slate-400 dark:text-slate-500'
                    : done
                    ? 'text-emerald-700 dark:text-emerald-300'
                    : 'text-slate-900 dark:text-white'
                }`}
              >
                {configured ? `${pct.toFixed(0)}%` : '—'}
              </span>
            </div>
          );
        };

        return (
          <div
            className={`rounded-xl sm:rounded-2xl border overflow-hidden ${
              isDarkMode
                ? 'bg-slate-900 border-slate-800 text-slate-100'
                : 'bg-white border-slate-200 text-slate-900'
            }`}
            dir="rtl"
          >
            {/* Compact Delegate Masthead */}
            <div className="px-3 sm:px-5 py-2 sm:py-2.5 bg-slate-900 dark:bg-slate-950 text-white flex flex-wrap items-center justify-between gap-2 border-b border-slate-800">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <div className="w-6 h-6 sm:w-7 sm:h-7 rounded-md bg-emerald-500/15 text-emerald-300 flex items-center justify-center shrink-0">
                    <TrendingUp className="w-3.5 h-3.5" />
                  </div>
                  <h3 className="font-bold text-xs sm:text-sm tracking-tight text-white leading-tight truncate">
                    {String(extraTargetsStats.title || 'الأهداف والمبيعات التراكمية الإضافية')}
                  </h3>
                </div>
                <p className="text-[10.5px] sm:text-xs text-slate-300 mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 leading-tight">
                  <span className="font-semibold text-white">{extraTargetsStats.delegateName}</span>
                  <span className="text-slate-500" aria-hidden="true">·</span>
                  <span className="tabular-nums">شهر {currentMonthStr}</span>
                  <span className="text-slate-500" aria-hidden="true">·</span>
                  <span className="tabular-nums">متبقي {remainingWorkDays} يوم عمل</span>
                </p>
              </div>

              <div className="flex items-center gap-2.5 sm:gap-3 shrink-0">
                {configuredGoalsCount > 0 && (
                  <div className="flex items-baseline gap-1.5 text-left">
                    <span className="text-[10px] sm:text-[11px] text-slate-400">الأهداف المكتملة:</span>
                    <span className="text-sm sm:text-base font-extrabold tabular-nums leading-none text-white">
                      <span className={completedGoalsCount === configuredGoalsCount ? 'text-emerald-400' : 'text-white'}>
                        {completedGoalsCount}
                      </span>
                      <span className="text-slate-500 font-semibold text-xs">/{configuredGoalsCount}</span>
                    </span>
                  </div>
                )}

                {isAdmin && !isRafatJamal && (
                  <button
                    type="button"
                    onClick={() => {
                      const targetDel = activeDelegate !== 'الكل' ? activeDelegate : (delegateNamesList[0] || '');
                      setEditExtraTargetDelegate(targetDel);
                      const existing = extraTargetsList.find(t => t.delegateName === targetDel);
                      setEditMonthlyIqdTarget(existing ? String(existing.monthlyIqdTarget || '') : '');
                      setEditTargetShopsCount(existing ? String(existing.targetShopsCount || '') : '');
                      setEditExtraProductName(existing?.extraProductName || 'جبن مسدمر مثلث 90 غم');
                      setEditExtraProductCustomersTarget(existing ? String(existing.extraProductCustomersTarget || '') : '');
                      setShowEditExtraTargetsModal(true);
                    }}
                    className="flex items-center gap-1 px-2.5 py-1 sm:py-1.5 bg-white/10 hover:bg-white/20 text-white text-[11px] font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer border border-white/15"
                  >
                    <Pencil className="w-3 h-3" />
                    <span>تعديل الأهداف</span>
                  </button>
                )}
              </div>
            </div>

            {/* 01. Primary Focal Anchor: التاركت الديناري الشهري */}
            <div className={`px-3 sm:px-5 py-2.5 sm:py-3 border-b ${isDarkMode ? 'border-slate-800' : 'border-slate-200'}`}>
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-2 sm:gap-4 items-center">
                {/* Right: Achieved Amount */}
                <div className="lg:col-span-5 min-w-0">
                  <div className="flex items-center gap-1.5 text-[11px] sm:text-xs font-bold text-slate-600 dark:text-slate-300">
                    <Coins className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400 shrink-0" />
                    <span>01. التاركت الديناري الشهري</span>
                  </div>
                  <div className="mt-1 flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
                    <span className="text-xl sm:text-2xl font-extrabold tabular-nums tracking-tight text-slate-900 dark:text-white leading-none">
                      {formatWithCommas(Math.round(iqdSales), true)}
                    </span>
                    <span className="text-[11px] sm:text-xs font-semibold text-slate-500 dark:text-slate-400">
                      د.ع محقق
                    </span>
                    {iqdTarget > 0 ? (
                      <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                        · من{' '}
                        <strong className="font-bold text-slate-800 dark:text-slate-200">
                          {formatWithCommas(Math.round(iqdTarget), true)}
                        </strong>
                      </span>
                    ) : (
                      <span className="text-[11px] text-slate-400 dark:text-slate-500">· غير محدد</span>
                    )}
                  </div>
                </div>

                {/* Left: Progress Bar + Actionable Summary */}
                <div className="lg:col-span-7 space-y-1.5 min-w-0">
                  <div className="flex items-baseline justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-[11px] font-semibold">
                      {iqdTarget <= 0 ? (
                        <span className="text-slate-400 dark:text-slate-500">لم يُحدد تاركت ديناري بعد</span>
                      ) : iqdDone ? (
                        <span className="text-emerald-700 dark:text-emerald-400 flex items-center gap-1">
                          <CheckCircle2 className="w-3 h-3" />
                          <span>مكتمل — فائض +{formatWithCommas(iqdSurplus, true)} د.ع</span>
                        </span>
                      ) : (
                        <span className="text-amber-700 dark:text-amber-400 tabular-nums">
                          متبقي {formatWithCommas(iqdRemaining, true)} د.ع
                        </span>
                      )}
                    </div>
                    <span
                      className={`text-base sm:text-lg font-extrabold tabular-nums leading-none ${
                        iqdTarget <= 0
                          ? 'text-slate-400 dark:text-slate-500'
                          : iqdDone
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-slate-900 dark:text-white'
                      }`}
                    >
                      {iqdTarget > 0 ? `${iqdPct.toFixed(0)}%` : '—'}
                    </span>
                  </div>

                  <div className="relative w-full h-2 sm:h-2.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                    {iqdTarget > 0 && (
                      <div
                        className={`h-full rounded-full transition-[width] duration-300 ${
                          iqdDone
                            ? 'bg-emerald-600 dark:bg-emerald-500'
                            : iqdPct >= 70
                            ? 'bg-slate-800 dark:bg-slate-200'
                            : 'bg-amber-500 dark:bg-amber-400'
                        }`}
                        style={{ width: `${Math.min(100, iqdPct)}%` }}
                      />
                    )}
                  </div>

                  {iqdTarget > 0 && (
                    <div className="text-[10.5px] sm:text-[11px] text-slate-500 dark:text-slate-400 leading-tight">
                      <span className="tabular-nums">
                        {!iqdDone ? (
                          <>
                            المعدل اليومي المطلوب:{' '}
                            <strong className="font-bold text-slate-800 dark:text-slate-200">
                              {formatWithCommas(iqdDailyPace, true)} د.ع
                            </strong>{' '}
                            / يوم
                          </>
                        ) : (
                          'تم تحقيق كامل التاركت الديناري للشهر الحالي'
                        )}
                      </span>
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* 02 & 03. Secondary Targets Split (Compact Radial Progress Rings + Hairline Divider) */}
            <div
              className={`grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x md:divide-x-reverse ${
                isDarkMode ? 'divide-slate-800' : 'divide-slate-200'
              }`}
            >
              {/* 02. تغطية عدد المحلات */}
              <div className="px-3 sm:px-5 py-2.5 sm:py-3 flex items-center justify-between gap-3">
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex items-center gap-1.5 text-[11px] sm:text-xs font-bold text-slate-600 dark:text-slate-300">
                    <Store className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400 shrink-0" />
                    <span>02. تغطية عدد المحلات</span>
                  </div>

                  <div className="flex flex-wrap items-baseline gap-x-1 gap-y-0.5 tabular-nums">
                    <span className="text-lg sm:text-xl font-extrabold text-slate-900 dark:text-white leading-none">
                      {formatWithCommas(Math.round(shopsActual), true)}
                    </span>
                    <span className="text-xs sm:text-sm font-semibold text-slate-400 dark:text-slate-500">
                      / {shopsTarget > 0 ? formatWithCommas(Math.round(shopsTarget), true) : '—'}
                    </span>
                    <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">محل</span>
                  </div>

                  <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[10.5px] sm:text-[11px] leading-tight">
                    {shopsTarget <= 0 ? (
                      <span className="text-slate-400 dark:text-slate-500">لم يُحدد مطلوب محلات بعد</span>
                    ) : shopsDone ? (
                      <span className="font-semibold text-emerald-700 dark:text-emerald-400 flex items-center gap-1 tabular-nums">
                        <CheckCircle2 className="w-3 h-3 shrink-0" />
                        <span>مكتمل · فائض +{formatWithCommas(shopsSurplus, true)} محل</span>
                      </span>
                    ) : (
                      <>
                        <span className="font-semibold text-amber-700 dark:text-amber-400 tabular-nums">
                          متبقي {formatWithCommas(shopsRemaining, true)} محل
                        </span>
                        <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">·</span>
                        <span className="text-slate-500 dark:text-slate-400 tabular-nums">
                          ≈ {formatWithCommas(shopsDailyPace, true)} / يوم
                        </span>
                      </>
                    )}
                  </div>
                </div>

                {renderRing(shopsPct, shopsDone, shopsTarget > 0)}
              </div>

              {/* 03. الصنف التأكيدي (زبائن) */}
              <div className="px-3 sm:px-5 py-2.5 sm:py-3 flex items-center justify-between gap-3">
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5 min-w-0">
                    <div className="flex items-center gap-1.5 text-[11px] sm:text-xs font-bold text-slate-600 dark:text-slate-300 shrink-0">
                      <PackagePlus className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400 shrink-0" />
                      <span>03. الصنف التأكيدي:</span>
                    </div>
                    <span
                      className={`text-xs sm:text-sm font-extrabold leading-tight truncate ${
                        isDarkMode ? 'text-emerald-300' : 'text-emerald-800'
                      }`}
                    >
                      {extraTargetsStats.extraProdName || '—'}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-baseline gap-x-1 gap-y-0.5 tabular-nums">
                    <span className="text-lg sm:text-xl font-extrabold text-slate-900 dark:text-white leading-none">
                      {formatWithCommas(Math.round(extraActual), true)}
                    </span>
                    <span className="text-xs sm:text-sm font-semibold text-slate-400 dark:text-slate-500">
                      / {extraTarget > 0 ? formatWithCommas(Math.round(extraTarget), true) : '—'}
                    </span>
                    <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">زبون</span>
                  </div>

                  <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[10.5px] sm:text-[11px] leading-tight">
                    {extraTarget <= 0 ? (
                      <span className="text-slate-400 dark:text-slate-500">لم يُحدد هدف زبائن بعد</span>
                    ) : extraDone ? (
                      <span className="font-semibold text-emerald-700 dark:text-emerald-400 flex items-center gap-1 tabular-nums">
                        <CheckCircle2 className="w-3 h-3 shrink-0" />
                        <span>مكتمل · فائض +{formatWithCommas(extraSurplus, true)} زبون</span>
                      </span>
                    ) : (
                      <>
                        <span className="font-semibold text-amber-700 dark:text-amber-400 tabular-nums">
                          متبقي {formatWithCommas(extraRemaining, true)} زبون
                        </span>
                        <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">·</span>
                        <span className="text-slate-500 dark:text-slate-400 tabular-nums">
                          ≈ {formatWithCommas(extraDailyPace, true)} / يوم
                        </span>
                      </>
                    )}
                  </div>
                </div>

                {renderRing(extraPct, extraDone, extraTarget > 0)}
              </div>
            </div>
          </div>
        );
      })() : (
      <div
        className={`rounded-2xl border overflow-hidden ${
          isDarkMode
            ? 'bg-slate-900 border-slate-800 text-slate-100'
            : 'bg-white border-slate-200 text-slate-900'
        }`}
        dir="rtl"
      >
        {/* Header Bar */}
        <div
          className={`px-4 sm:px-5 py-3.5 sm:py-4 border-b flex flex-wrap items-center justify-between gap-3 ${
            isDarkMode ? 'border-slate-800 bg-slate-900' : 'border-slate-200 bg-slate-50/70'
          }`}
        >
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-lg bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 flex items-center justify-center shrink-0">
              <TrendingUp className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 className="font-bold text-sm sm:text-base text-slate-900 dark:text-white leading-snug">
                {String(extraTargetsStats.title || '')}
              </h3>
              <p className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400 mt-0.5 leading-snug">
                {extraTargetsStats.isTotal
                  ? 'مجموع كافة المندوبين · متابعة التاركت الديناري وتغطية المحلات والمنتج التأكيدي للشهر الحالي'
                  : `المندوب: ${extraTargetsStats.delegateName} · متابعة التاركت الديناري وتغطية المحلات والمنتج التأكيدي للشهر الحالي`}
              </p>
            </div>
          </div>

          {isAdmin && !isRafatJamal && (
            <button
              type="button"
              onClick={() => {
                const targetDel = activeDelegate !== 'الكل' ? activeDelegate : (delegateNamesList[0] || '');
                setEditExtraTargetDelegate(targetDel);
                const existing = extraTargetsList.find(t => t.delegateName === targetDel);
                setEditMonthlyIqdTarget(existing ? String(existing.monthlyIqdTarget || '') : '');
                setEditTargetShopsCount(existing ? String(existing.targetShopsCount || '') : '');
                setEditExtraProductName(existing?.extraProductName || 'جبن مسدمر مثلث 90 غم');
                setEditExtraProductCustomersTarget(existing ? String(existing.extraProductCustomersTarget || '') : '');
                setShowEditExtraTargetsModal(true);
              }}
              className="flex items-center gap-1.5 px-3.5 py-2 bg-slate-900 hover:bg-slate-800 dark:bg-slate-100 dark:hover:bg-white text-white dark:text-slate-900 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Pencil className="w-3.5 h-3.5" />
              <span>تعديل الأهداف الإضافية</span>
            </button>
          )}
        </div>

        {/* 3-Column Seamless KPI Grid (single elevation, hairline dividers only) */}
        <div
          className={`grid grid-cols-1 md:grid-cols-3 divide-y md:divide-y-0 md:divide-x md:divide-x-reverse ${
            isDarkMode ? 'divide-slate-800' : 'divide-slate-200'
          }`}
        >
          {/* KPI 1: التاركت الديناري الشهري */}
          {(() => {
            const pct = Math.max(0, Number(extraTargetsStats.iqdPct) || 0);
            const achieved = pct >= 100;
            const remaining = Math.max(0, Math.round(extraTargetsStats.iqdTarget - extraTargetsStats.iqdSales));
            const surplus = Math.max(0, Math.round(extraTargetsStats.iqdSales - extraTargetsStats.iqdTarget));
            return (
              <div className="p-4 sm:p-5 flex flex-col justify-between gap-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800 dark:text-slate-200">
                      <Coins className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400 shrink-0" />
                      <span>التاركت الديناري الشهري</span>
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                      المبيعات النقدية التراكمية بالدينار
                    </p>
                  </div>
                  <div className="text-left shrink-0">
                    <div
                      className={`text-xl sm:text-2xl font-bold tabular-nums leading-none ${
                        achieved
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : pct >= 75
                          ? 'text-slate-900 dark:text-white'
                          : 'text-slate-700 dark:text-slate-300'
                      }`}
                    >
                      {pct.toFixed(0)}%
                    </div>
                    {achieved && (
                      <div className="text-[10px] font-semibold text-emerald-700 dark:text-emerald-400 mt-1 flex items-center justify-end gap-0.5">
                        <CheckCircle2 className="w-3 h-3" />
                        <span>مكتمل</span>
                      </div>
                    )}
                  </div>
                </div>

                <div className="space-y-2.5">
                  <div>
                    <span className="text-[11px] text-slate-500 dark:text-slate-400 block">
                      المبيعات المحققة
                    </span>
                    <div className="text-lg sm:text-xl font-bold text-emerald-800 dark:text-emerald-300 tabular-nums mt-0.5">
                      {formatWithCommas(Math.round(extraTargetsStats.iqdSales), true)}{' '}
                      <span className="text-xs font-medium text-slate-500 dark:text-slate-400">د.ع</span>
                    </div>
                  </div>

                  <div className="w-full h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-opacity duration-200 ${
                        achieved
                          ? 'bg-emerald-600 dark:bg-emerald-500'
                          : 'bg-slate-800 dark:bg-slate-300'
                      }`}
                      style={{ width: `${Math.min(100, pct)}%` }}
                    />
                  </div>

                  <div className="flex items-center justify-between gap-2 text-[11px] pt-1">
                    <span className="text-slate-600 dark:text-slate-400 tabular-nums">
                      الهدف:{' '}
                      <strong className="font-semibold text-slate-900 dark:text-slate-100">
                        {formatWithCommas(Math.round(extraTargetsStats.iqdTarget), true)}
                      </strong>{' '}
                      د.ع
                    </span>
                    <span
                      className={`font-semibold tabular-nums ${
                        achieved
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-amber-700 dark:text-amber-400'
                      }`}
                    >
                      {achieved
                        ? `فائض +${formatWithCommas(surplus, true)}`
                        : `المتبقي ${formatWithCommas(remaining, true)}`}
                    </span>
                  </div>
                </div>
              </div>
            );
          })()}

          {/* KPI 2: تغطية عدد المحلات */}
          {(() => {
            const pct = Math.max(0, Number(extraTargetsStats.shopsPct) || 0);
            const achieved = pct >= 100;
            const remaining = Math.max(0, Math.round(extraTargetsStats.shopsTarget - extraTargetsStats.shopsActual));
            const surplus = Math.max(0, Math.round(extraTargetsStats.shopsActual - extraTargetsStats.shopsTarget));
            return (
              <div className="p-4 sm:p-5 flex flex-col justify-between gap-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800 dark:text-slate-200">
                      <Store className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400 shrink-0" />
                      <span>تغطية عدد المحلات</span>
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                      الانتشار الفعلي مقارنةً بالمطلوب
                    </p>
                  </div>
                  <div className="text-left shrink-0">
                    <div
                      className={`text-xl sm:text-2xl font-bold tabular-nums leading-none ${
                        achieved
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : pct >= 75
                          ? 'text-slate-900 dark:text-white'
                          : 'text-slate-700 dark:text-slate-300'
                      }`}
                    >
                      {pct.toFixed(0)}%
                    </div>
                    {achieved && (
                      <div className="text-[10px] font-semibold text-emerald-700 dark:text-emerald-400 mt-1 flex items-center justify-end gap-0.5">
                        <CheckCircle2 className="w-3 h-3" />
                        <span>مكتمل</span>
                      </div>
                    )}
                  </div>
                </div>

                <div className="space-y-2.5">
                  <div>
                    <span className="text-[11px] text-slate-500 dark:text-slate-400 block">
                      تم البيع لعدد محلات
                    </span>
                    <div className="text-lg sm:text-xl font-bold text-slate-900 dark:text-white tabular-nums mt-0.5">
                      {formatWithCommas(Math.round(extraTargetsStats.shopsActual), true)}{' '}
                      <span className="text-xs font-medium text-slate-500 dark:text-slate-400">محل</span>
                    </div>
                  </div>

                  <div className="w-full h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-opacity duration-200 ${
                        achieved
                          ? 'bg-emerald-600 dark:bg-emerald-500'
                          : 'bg-slate-800 dark:bg-slate-300'
                      }`}
                      style={{ width: `${Math.min(100, pct)}%` }}
                    />
                  </div>

                  <div className="flex items-center justify-between gap-2 text-[11px] pt-1">
                    <span className="text-slate-600 dark:text-slate-400 tabular-nums">
                      المطلوب:{' '}
                      <strong className="font-semibold text-slate-900 dark:text-slate-100">
                        {formatWithCommas(Math.round(extraTargetsStats.shopsTarget), true)}
                      </strong>{' '}
                      محل
                    </span>
                    <span
                      className={`font-semibold tabular-nums ${
                        achieved
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-amber-700 dark:text-amber-400'
                      }`}
                    >
                      {achieved
                        ? `فائض +${formatWithCommas(surplus, true)}`
                        : `المتبقي ${formatWithCommas(remaining, true)}`}
                    </span>
                  </div>
                </div>
              </div>
            );
          })()}

          {/* KPI 3: المنتج التأكيدي */}
          {(() => {
            const pct = Math.max(0, Number(extraTargetsStats.extraCustPct) || 0);
            const achieved = pct >= 100;
            const remaining = Math.max(0, Math.round(extraTargetsStats.extraCustTarget - extraTargetsStats.extraCustActual));
            const surplus = Math.max(0, Math.round(extraTargetsStats.extraCustActual - extraTargetsStats.extraCustTarget));
            return (
              <div className="p-4 sm:p-5 flex flex-col justify-between gap-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800 dark:text-slate-200">
                      <PackagePlus className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400 shrink-0" />
                      <span>المنتج التأكيدي</span>
                    </div>
                    <p
                      className="text-[11px] font-medium text-slate-600 dark:text-slate-300 mt-0.5 truncate"
                      title={String(extraTargetsStats.extraProdName || '')}
                    >
                      {extraTargetsStats.extraProdName || '—'}
                    </p>
                  </div>
                  <div className="text-left shrink-0">
                    <div
                      className={`text-xl sm:text-2xl font-bold tabular-nums leading-none ${
                        achieved
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : pct >= 80
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : pct >= 70
                          ? 'text-amber-700 dark:text-amber-400'
                          : 'text-slate-700 dark:text-slate-300'
                      }`}
                    >
                      {pct.toFixed(0)}%
                    </div>
                    {achieved && (
                      <div className="text-[10px] font-semibold text-emerald-700 dark:text-emerald-400 mt-1 flex items-center justify-end gap-0.5">
                        <CheckCircle2 className="w-3 h-3" />
                        <span>مكتمل</span>
                      </div>
                    )}
                  </div>
                </div>

                <div className="space-y-2.5">
                  <div>
                    <span className="text-[11px] text-slate-500 dark:text-slate-400 block">
                      الزبائن الذين تم البيع لهم
                    </span>
                    <div className="text-lg sm:text-xl font-bold text-slate-900 dark:text-white tabular-nums mt-0.5">
                      {formatWithCommas(Math.round(extraTargetsStats.extraCustActual), true)}{' '}
                      <span className="text-xs font-medium text-slate-500 dark:text-slate-400">زبون</span>
                    </div>
                  </div>

                  <div className="w-full h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-opacity duration-200 ${
                        achieved
                          ? 'bg-emerald-600 dark:bg-emerald-500'
                          : pct >= 70
                          ? 'bg-amber-500 dark:bg-amber-400'
                          : 'bg-slate-800 dark:bg-slate-300'
                      }`}
                      style={{ width: `${Math.min(100, pct)}%` }}
                    />
                  </div>

                  <div className="flex items-center justify-between gap-2 text-[11px] pt-1">
                    <span className="text-slate-600 dark:text-slate-400 tabular-nums">
                      الهدف:{' '}
                      <strong className="font-semibold text-slate-900 dark:text-slate-100">
                        {formatWithCommas(Math.round(extraTargetsStats.extraCustTarget), true)}
                      </strong>{' '}
                      زبون
                    </span>
                    <span
                      className={`font-semibold tabular-nums ${
                        achieved
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-amber-700 dark:text-amber-400'
                      }`}
                    >
                      {achieved
                        ? `فائض +${formatWithCommas(surplus, true)}`
                        : `المتبقي ${formatWithCommas(remaining, true)}`}
                    </span>
                  </div>
                </div>
              </div>
            );
          })()}
        </div>
      </div>
      )}

      {/* Independent Delegate Breakdown Sections (Admin / Supervisor view) */}
      {isAdmin && extraTargetsStats.isTotal && extraTargetsStats.delegateBreakdown && extraTargetsStats.delegateBreakdown.length > 0 && (() => {
        const list = extraTargetsStats.delegateBreakdown;

        const iqdSorted = [...list].sort((a, b) => (Number(b.iqdPct) || 0) - (Number(a.iqdPct) || 0));
        const totalIqdTarget = iqdSorted.reduce((s, d) => s + (Number(d.iqdTarget) || 0), 0);
        const totalIqdSales = iqdSorted.reduce((s, d) => s + (Number(d.iqdSales) || 0), 0);
        const totalIqdPct = totalIqdTarget > 0 ? (totalIqdSales / totalIqdTarget) * 100 : 0;
        const totalIqdDiff = Math.round(totalIqdSales - totalIqdTarget);

        const shopsSorted = [...list].sort((a, b) => (Number(b.shopsPct) || 0) - (Number(a.shopsPct) || 0));
        const totalShopsTarget = shopsSorted.reduce((s, d) => s + (Number(d.shopsTarget) || 0), 0);
        const totalShopsActual = shopsSorted.reduce((s, d) => s + (Number(d.shopsActual) || 0), 0);
        const totalShopsPct = totalShopsTarget > 0 ? (totalShopsActual / totalShopsTarget) * 100 : 0;
        const totalShopsDiff = Math.round(totalShopsActual - totalShopsTarget);

        const extraSorted = [...list].sort((a, b) => (Number(b.extraCustPct) || 0) - (Number(a.extraCustPct) || 0));
        const totalExtraTarget = extraSorted.reduce((s, d) => s + (Number(d.extraCustTarget) || 0), 0);
        const totalExtraActual = extraSorted.reduce((s, d) => s + (Number(d.extraCustActual) || 0), 0);
        const totalExtraPct = totalExtraTarget > 0 ? (totalExtraActual / totalExtraTarget) * 100 : 0;
        const totalExtraDiff = Math.round(totalExtraActual - totalExtraTarget);

        const sectionCardCls = `rounded-xl border overflow-hidden ${
          isDarkMode
            ? 'bg-slate-900 border-slate-800 text-slate-100'
            : 'bg-white border-slate-200 text-slate-900'
        }`;
        const sectionHeaderCls = `px-3.5 py-2 flex flex-wrap items-center justify-between gap-2 border-b ${
          isDarkMode ? 'bg-slate-900 border-slate-800' : 'bg-slate-50/70 border-slate-200'
        }`;
        const iconBoxCls =
          'w-6 h-6 rounded-md bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 flex items-center justify-center shrink-0';

        return (
          <div className="space-y-2.5" dir="rtl">
            {/* Section A: التاركت الديناري الشهري */}
            <div className={sectionCardCls}>
              <div className={sectionHeaderCls}>
                <div className="flex items-center gap-2 min-w-0">
                  <div className={iconBoxCls}>
                    <Coins className="w-3.5 h-3.5" />
                  </div>
                  <h4 className="text-xs sm:text-[13px] font-bold text-slate-900 dark:text-white leading-none whitespace-nowrap">
                    1. التاركت الديناري الشهري للمندوبين
                  </h4>
                </div>
                <span className="text-[11px] text-slate-500 dark:text-slate-400 whitespace-nowrap">
                  {iqdSorted.length} مندوب · مرتب من الأعلى نسبة إنجاز
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-[11.5px] text-center border-collapse min-w-[600px]">
                  <thead>
                    <tr className="bg-slate-900 dark:bg-slate-800 text-white border-b border-slate-700 text-[11px]">
                      <th className="py-1.5 px-2.5 w-9 font-semibold">#</th>
                      <th className="py-1.5 px-2.5 text-right font-semibold whitespace-nowrap">المندوب</th>
                      <th className="py-1.5 px-2.5 font-semibold whitespace-nowrap border-r border-slate-700 bg-slate-800/80">
                        التاركت الديناري (د.ع)
                      </th>
                      <th className="py-1.5 px-2.5 font-semibold whitespace-nowrap bg-emerald-950/70">
                        المبيعات النقدية (د.ع)
                      </th>
                      <th className="py-1.5 px-2.5 font-semibold whitespace-nowrap border-r border-slate-700 bg-slate-800/80">
                        المتبقي / الفائض
                      </th>
                      <th className="py-1.5 px-2.5 font-semibold whitespace-nowrap bg-emerald-950/70">
                        نسبة الإنجاز
                      </th>
                    </tr>
                  </thead>
                  <tbody className={`divide-y ${isDarkMode ? 'divide-slate-800' : 'divide-slate-200'}`}>
                    {iqdSorted.map((d, idx) => {
                      const done = d.iqdPct >= 100;
                      const diff = Math.round((Number(d.iqdSales) || 0) - (Number(d.iqdTarget) || 0));
                      return (
                        <tr
                          key={d.delegateName}
                          className={`transition-colors leading-tight ${
                            idx % 2 === 0
                              ? 'bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                              : 'bg-slate-50/70 dark:bg-slate-800/25 hover:bg-slate-100/70 dark:hover:bg-slate-800/50'
                          }`}
                        >
                          <td className="py-1 px-2.5 text-slate-500 dark:text-slate-400 tabular-nums">{idx + 1}</td>
                          <td className="py-1 px-2.5 text-right font-bold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                            {d.delegateName}
                          </td>
                          <td className={`py-1 px-2.5 tabular-nums whitespace-nowrap border-r ${isDarkMode ? 'border-slate-800 text-slate-300' : 'border-slate-200 text-slate-700'}`}>
                            {formatWithCommas(Math.round(d.iqdTarget), true)}
                          </td>
                          <td className="py-1 px-2.5 tabular-nums font-semibold whitespace-nowrap bg-emerald-50/45 dark:bg-emerald-950/20 text-emerald-800 dark:text-emerald-300">
                            {formatWithCommas(Math.round(d.iqdSales), true)}
                          </td>
                          <td className={`py-1 px-2.5 tabular-nums font-semibold whitespace-nowrap border-r ${isDarkMode ? 'border-slate-800' : 'border-slate-200'} ${diff >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-amber-700 dark:text-amber-400'}`}>
                            {diff >= 0 ? `فائض +${formatWithCommas(diff, true)}` : `متبقي ${formatWithCommas(Math.abs(diff), true)}`}
                          </td>
                          <td className="py-1 px-2.5 whitespace-nowrap bg-emerald-50/45 dark:bg-emerald-950/20">
                            <div className="inline-flex items-center justify-center gap-2">
                              <span className={`tabular-nums font-bold min-w-[42px] text-left ${done ? 'text-emerald-700 dark:text-emerald-400' : 'text-slate-800 dark:text-slate-200'}`}>
                                {d.iqdPct.toFixed(0)}%
                              </span>
                              <div className="w-14 h-1.5 rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden shrink-0">
                                <div
                                  className={`h-full rounded-full ${done ? 'bg-emerald-600 dark:bg-emerald-500' : 'bg-slate-700 dark:bg-slate-300'}`}
                                  style={{ width: `${Math.min(100, Math.max(0, d.iqdPct))}%` }}
                                />
                              </div>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                  <tfoot>
                    <tr className="font-bold border-t-2 border-slate-300 dark:border-slate-600 bg-slate-100 dark:bg-slate-800/90 text-slate-900 dark:text-white leading-tight">
                      <td colSpan={2} className="py-1.5 px-2.5 text-right">الإجمالي ({iqdSorted.length} مندوب)</td>
                      <td className="py-1.5 px-2.5 tabular-nums whitespace-nowrap border-r border-slate-300 dark:border-slate-600">
                        {formatWithCommas(Math.round(totalIqdTarget), true)}
                      </td>
                      <td className="py-1.5 px-2.5 tabular-nums whitespace-nowrap bg-emerald-100/75 dark:bg-emerald-950/50 text-emerald-900 dark:text-emerald-200">
                        {formatWithCommas(Math.round(totalIqdSales), true)}
                      </td>
                      <td className={`py-1.5 px-2.5 tabular-nums whitespace-nowrap border-r border-slate-300 dark:border-slate-600 ${totalIqdDiff >= 0 ? 'text-emerald-800 dark:text-emerald-300' : 'text-amber-800 dark:text-amber-300'}`}>
                        {totalIqdDiff >= 0 ? `فائض +${formatWithCommas(totalIqdDiff, true)}` : `متبقي ${formatWithCommas(Math.abs(totalIqdDiff), true)}`}
                      </td>
                      <td className="py-1.5 px-2.5 tabular-nums whitespace-nowrap bg-emerald-100/75 dark:bg-emerald-950/50 text-emerald-900 dark:text-emerald-200">
                        {totalIqdPct.toFixed(0)}%
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>

            {/* Section B: تغطية المحلات (فعلي / مطلوب) */}
            <div className={sectionCardCls}>
              <div className={sectionHeaderCls}>
                <div className="flex items-center gap-2 min-w-0">
                  <div className={iconBoxCls}>
                    <Store className="w-3.5 h-3.5" />
                  </div>
                  <h4 className="text-xs sm:text-[13px] font-bold text-slate-900 dark:text-white leading-none whitespace-nowrap">
                    2. تغطية المحلات للمندوبين (فعلي / مطلوب)
                  </h4>
                </div>
                <span className="text-[11px] text-slate-500 dark:text-slate-400 whitespace-nowrap">
                  {shopsSorted.length} مندوب · مرتب من الأعلى نسبة تغطية
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-[11.5px] text-center border-collapse min-w-[560px]">
                  <thead>
                    <tr className="bg-slate-900 dark:bg-slate-800 text-white border-b border-slate-700 text-[11px]">
                      <th className="py-1.5 px-2.5 w-9 font-semibold">#</th>
                      <th className="py-1.5 px-2.5 text-right font-semibold whitespace-nowrap">المندوب</th>
                      <th className="py-1.5 px-2.5 font-semibold whitespace-nowrap border-r border-slate-700 bg-slate-800/80">
                        المطلوب (محل)
                      </th>
                      <th className="py-1.5 px-2.5 font-semibold whitespace-nowrap bg-emerald-950/70">
                        الفعلي (محل)
                      </th>
                      <th className="py-1.5 px-2.5 font-semibold whitespace-nowrap border-r border-slate-700 bg-slate-800/80">
                        المتبقي / الفائض
                      </th>
                      <th className="py-1.5 px-2.5 font-semibold whitespace-nowrap bg-emerald-950/70">
                        نسبة التغطية
                      </th>
                    </tr>
                  </thead>
                  <tbody className={`divide-y ${isDarkMode ? 'divide-slate-800' : 'divide-slate-200'}`}>
                    {shopsSorted.map((d, idx) => {
                      const done = d.shopsPct >= 100;
                      const diff = Math.round((Number(d.shopsActual) || 0) - (Number(d.shopsTarget) || 0));
                      return (
                        <tr
                          key={d.delegateName}
                          className={`transition-colors leading-tight ${
                            idx % 2 === 0
                              ? 'bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                              : 'bg-slate-50/70 dark:bg-slate-800/25 hover:bg-slate-100/70 dark:hover:bg-slate-800/50'
                          }`}
                        >
                          <td className="py-1 px-2.5 text-slate-500 dark:text-slate-400 tabular-nums">{idx + 1}</td>
                          <td className="py-1 px-2.5 text-right font-bold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                            {d.delegateName}
                          </td>
                          <td className={`py-1 px-2.5 tabular-nums whitespace-nowrap border-r ${isDarkMode ? 'border-slate-800 text-slate-300' : 'border-slate-200 text-slate-700'}`}>
                            {d.shopsTarget}
                          </td>
                          <td className="py-1 px-2.5 tabular-nums font-semibold whitespace-nowrap bg-emerald-50/45 dark:bg-emerald-950/20 text-emerald-800 dark:text-emerald-300">
                            {d.shopsActual}
                          </td>
                          <td className={`py-1 px-2.5 tabular-nums font-semibold whitespace-nowrap border-r ${isDarkMode ? 'border-slate-800' : 'border-slate-200'} ${diff >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-amber-700 dark:text-amber-400'}`}>
                            {diff >= 0 ? `فائض +${diff}` : `متبقي ${Math.abs(diff)}`}
                          </td>
                          <td className="py-1 px-2.5 whitespace-nowrap bg-emerald-50/45 dark:bg-emerald-950/20">
                            <div className="inline-flex items-center justify-center gap-2">
                              <span className={`tabular-nums font-bold min-w-[42px] text-left ${done ? 'text-emerald-700 dark:text-emerald-400' : 'text-slate-800 dark:text-slate-200'}`}>
                                {d.shopsPct.toFixed(0)}%
                              </span>
                              <div className="w-14 h-1.5 rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden shrink-0">
                                <div
                                  className={`h-full rounded-full ${done ? 'bg-emerald-600 dark:bg-emerald-500' : 'bg-slate-700 dark:bg-slate-300'}`}
                                  style={{ width: `${Math.min(100, Math.max(0, d.shopsPct))}%` }}
                                />
                              </div>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                  <tfoot>
                    <tr className="font-bold border-t-2 border-slate-300 dark:border-slate-600 bg-slate-100 dark:bg-slate-800/90 text-slate-900 dark:text-white leading-tight">
                      <td colSpan={2} className="py-1.5 px-2.5 text-right">الإجمالي ({shopsSorted.length} مندوب)</td>
                      <td className="py-1.5 px-2.5 tabular-nums whitespace-nowrap border-r border-slate-300 dark:border-slate-600">
                        {totalShopsTarget}
                      </td>
                      <td className="py-1.5 px-2.5 tabular-nums whitespace-nowrap bg-emerald-100/75 dark:bg-emerald-950/50 text-emerald-900 dark:text-emerald-200">
                        {totalShopsActual}
                      </td>
                      <td className={`py-1.5 px-2.5 tabular-nums whitespace-nowrap border-r border-slate-300 dark:border-slate-600 ${totalShopsDiff >= 0 ? 'text-emerald-800 dark:text-emerald-300' : 'text-amber-800 dark:text-amber-300'}`}>
                        {totalShopsDiff >= 0 ? `فائض +${totalShopsDiff}` : `متبقي ${Math.abs(totalShopsDiff)}`}
                      </td>
                      <td className="py-1.5 px-2.5 tabular-nums whitespace-nowrap bg-emerald-100/75 dark:bg-emerald-950/50 text-emerald-900 dark:text-emerald-200">
                        {totalShopsPct.toFixed(0)}%
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>

            {/* Section C: الصنف التأكيدي (زبائن) */}
            <div className={sectionCardCls}>
              <div className={sectionHeaderCls}>
                <div className="flex items-center gap-2 min-w-0 flex-wrap">
                  <div className={iconBoxCls}>
                    <PackagePlus className="w-3.5 h-3.5" />
                  </div>
                  <h4 className="text-[13px] sm:text-sm font-bold text-slate-900 dark:text-white leading-tight whitespace-nowrap">
                    3. الصنف التأكيدي للمندوبين (زبائن)
                  </h4>
                  {extraTargetsStats.extraProdName && (
                    <span
                      className={`text-sm sm:text-[15px] font-extrabold leading-tight border-r-2 pr-2.5 mr-0.5 ${
                        isDarkMode
                          ? 'text-emerald-300 border-emerald-500/70'
                          : 'text-emerald-800 border-emerald-600'
                      }`}
                    >
                      {extraTargetsStats.extraProdName}
                    </span>
                  )}
                </div>
                <span className="text-[11px] text-slate-500 dark:text-slate-400 whitespace-nowrap">
                  {extraSorted.length} مندوب · مرتب من الأعلى نسبة إنجاز
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-[11.5px] text-center border-collapse min-w-[560px]">
                  <thead>
                    <tr className="bg-slate-900 dark:bg-slate-800 text-white border-b border-slate-700 text-[11px]">
                      <th className="py-1.5 px-2.5 w-9 font-semibold">#</th>
                      <th className="py-1.5 px-2.5 text-right font-semibold whitespace-nowrap">المندوب</th>
                      <th className="py-1.5 px-2.5 font-semibold whitespace-nowrap border-r border-slate-700 bg-slate-800/80">
                        التاركت (زبون)
                      </th>
                      <th className="py-1.5 px-2.5 font-semibold whitespace-nowrap bg-emerald-950/70">
                        تم البيع (زبون)
                      </th>
                      <th className="py-1.5 px-2.5 font-semibold whitespace-nowrap border-r border-slate-700 bg-slate-800/80">
                        المتبقي / الفائض
                      </th>
                      <th className="py-1.5 px-2.5 font-semibold whitespace-nowrap bg-emerald-950/70">
                        نسبة الإنجاز
                      </th>
                    </tr>
                  </thead>
                  <tbody className={`divide-y ${isDarkMode ? 'divide-slate-800' : 'divide-slate-200'}`}>
                    {extraSorted.map((d, idx) => {
                      const done = d.extraCustPct >= 100;
                      const diff = Math.round((Number(d.extraCustActual) || 0) - (Number(d.extraCustTarget) || 0));
                      return (
                        <tr
                          key={d.delegateName}
                          className={`transition-colors leading-tight ${
                            idx % 2 === 0
                              ? 'bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                              : 'bg-slate-50/70 dark:bg-slate-800/25 hover:bg-slate-100/70 dark:hover:bg-slate-800/50'
                          }`}
                        >
                          <td className="py-1 px-2.5 text-slate-500 dark:text-slate-400 tabular-nums">{idx + 1}</td>
                          <td className="py-1 px-2.5 text-right font-bold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                            {d.delegateName}
                          </td>
                          <td className={`py-1 px-2.5 tabular-nums whitespace-nowrap border-r ${isDarkMode ? 'border-slate-800 text-slate-300' : 'border-slate-200 text-slate-700'}`}>
                            {d.extraCustTarget}
                          </td>
                          <td className="py-1 px-2.5 tabular-nums font-semibold whitespace-nowrap bg-emerald-50/45 dark:bg-emerald-950/20 text-emerald-800 dark:text-emerald-300">
                            {d.extraCustActual}
                          </td>
                          <td className={`py-1 px-2.5 tabular-nums font-semibold whitespace-nowrap border-r ${isDarkMode ? 'border-slate-800' : 'border-slate-200'} ${diff >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-amber-700 dark:text-amber-400'}`}>
                            {diff >= 0 ? `فائض +${diff}` : `متبقي ${Math.abs(diff)}`}
                          </td>
                          <td className="py-1 px-2.5 whitespace-nowrap bg-emerald-50/45 dark:bg-emerald-950/20">
                            <div className="inline-flex items-center justify-center gap-2">
                              <span className={`tabular-nums font-bold min-w-[42px] text-left ${done ? 'text-emerald-700 dark:text-emerald-400' : 'text-slate-800 dark:text-slate-200'}`}>
                                {d.extraCustPct.toFixed(0)}%
                              </span>
                              <div className="w-14 h-1.5 rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden shrink-0">
                                <div
                                  className={`h-full rounded-full ${done ? 'bg-emerald-600 dark:bg-emerald-500' : 'bg-slate-700 dark:bg-slate-300'}`}
                                  style={{ width: `${Math.min(100, Math.max(0, d.extraCustPct))}%` }}
                                />
                              </div>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                  <tfoot>
                    <tr className="font-bold border-t-2 border-slate-300 dark:border-slate-600 bg-slate-100 dark:bg-slate-800/90 text-slate-900 dark:text-white leading-tight">
                      <td colSpan={2} className="py-1.5 px-2.5 text-right">الإجمالي ({extraSorted.length} مندوب)</td>
                      <td className="py-1.5 px-2.5 tabular-nums whitespace-nowrap border-r border-slate-300 dark:border-slate-600">
                        {totalExtraTarget}
                      </td>
                      <td className="py-1.5 px-2.5 tabular-nums whitespace-nowrap bg-emerald-100/75 dark:bg-emerald-950/50 text-emerald-900 dark:text-emerald-200">
                        {totalExtraActual}
                      </td>
                      <td className={`py-1.5 px-2.5 tabular-nums whitespace-nowrap border-r border-slate-300 dark:border-slate-600 ${totalExtraDiff >= 0 ? 'text-emerald-800 dark:text-emerald-300' : 'text-amber-800 dark:text-amber-300'}`}>
                        {totalExtraDiff >= 0 ? `فائض +${totalExtraDiff}` : `متبقي ${Math.abs(totalExtraDiff)}`}
                      </td>
                      <td className="py-1.5 px-2.5 tabular-nums whitespace-nowrap bg-emerald-100/75 dark:bg-emerald-950/50 text-emerald-900 dark:text-emerald-200">
                        {totalExtraPct.toFixed(0)}%
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>
          </div>
        );
      })()}

      {/* 📦 1. تاركت اضافي للمنتج : (اسم المنتج) — مخفي من التطبيق */}
      {false && (
      <div className={`p-4 sm:p-5 rounded-2xl border-2 shadow-xl space-y-4 ${
        isDarkMode ? 'bg-slate-900 border-indigo-500/30 text-white' : 'bg-white border-indigo-200 text-slate-900'
      }`}>
        {/* Section Header */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 sm:w-11 sm:h-11 rounded-2xl bg-gradient-to-tr from-indigo-500 to-purple-600 text-white flex items-center justify-center font-black shadow-md shrink-0">
              <Package className="w-5 h-5 sm:w-6 sm:h-6" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="font-black text-sm sm:text-base flex items-center gap-2">
                  <span>تاركت اضافي للمنتج :</span>
                  <span className="text-xs px-2.5 py-0.5 rounded-lg bg-indigo-500/20 text-indigo-400 border border-indigo-500/30 font-bold">
                    {String(specificProductStats.productName || specificProductName || 'جبن اماه 200 غم')}
                  </span>
                </h3>
                {specificProductStats.isAggregated ? (
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-blue-900/40 text-blue-300 border border-blue-700/40">
                    مجموع كافة المندوبين
                  </span>
                ) : (
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-emerald-900/40 text-emerald-300 border border-emerald-700/40">
                    المندوب: {String(specificProductStats.delegateName || '')}
                  </span>
                )}
              </div>
              <div className="mt-1 flex items-center gap-2 flex-wrap">
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl text-xs font-black bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-500/30 shadow-sm">
                  <span className="text-amber-500 text-sm">💡</span>
                  <span>بيع هذه الكمية لهذه المحلات يتم حساب نصف كارتون للتغطية</span>
                </span>
              </div>
            </div>
          </div>

          {/* Admin Controls Toolbar */}
          {isAdmin && !isRafatJamal && (
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 flex-wrap">
              <div className="flex items-center gap-1.5 bg-slate-100 dark:bg-slate-800/80 p-1.5 rounded-xl border border-slate-300 dark:border-slate-700">
                <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400 whitespace-nowrap px-1">
                  اسم المنتج:
                </span>
                <input
                  type="text"
                  list="report11-specific-products-datalist"
                  value={tempSpecificProductName}
                  onChange={(e) => setTempSpecificProductName(e.target.value)}
                  placeholder="اكتب اسم المنتج..."
                  className="px-2 py-1 text-xs font-bold rounded-lg bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-white outline-none focus:ring-1 focus:ring-indigo-500 w-36 sm:w-44"
                />
                <datalist id="report11-specific-products-datalist">
                  {productsList.map((p) => (
                    <option key={p.id || p.productName} value={p.productName} />
                  ))}
                </datalist>
                <button
                  type="button"
                  onClick={handleSaveSpecificProductName}
                  disabled={isSavingSpecificProductName || !tempSpecificProductName.trim()}
                  className="px-2.5 py-1 bg-indigo-600 hover:bg-indigo-700 active:scale-95 text-white text-xs font-black rounded-lg shadow transition-all disabled:opacity-50 flex items-center gap-1 cursor-pointer"
                  title="حفظ وتحديد الصنف المخصص لكافة المندوبين"
                >
                  <Check className="w-3.5 h-3.5" />
                  <span>{isSavingSpecificProductName ? '...' : 'حفظ'}</span>
                </button>
              </div>

              <div className="flex items-center gap-1.5 justify-end flex-wrap">
                <input
                  type="file"
                  ref={specificProductExcelInputRef}
                  onChange={handleSpecificProductExcelUpload}
                  accept=".xlsx, .xls"
                  className="hidden"
                />
                {/* Excel upload button for specific product target */}
                <button
                  type="button"
                  onClick={() => specificProductExcelInputRef.current?.click()}
                  disabled={isUploadingSpecificProductExcel}
                  className="flex items-center gap-1.5 px-3 py-2 bg-indigo-600 hover:bg-indigo-700 active:scale-95 text-white text-xs font-black rounded-xl shadow-md transition-all disabled:opacity-50 cursor-pointer"
                  title="رفع ملف إكسل مخصص لتحديث مبيعات وتاركت ومحلات المنتج المحدد"
                >
                  <Upload className="w-4 h-4" />
                  <span>{isUploadingSpecificProductExcel ? 'جاري الرفع...' : 'رفع إكسل المنتج المحدد'}</span>
                </button>

                <button
                  type="button"
                  onClick={handleDownloadSpecificProductTemplate}
                  className="flex items-center gap-1 px-2.5 py-2 bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-300 hover:text-white text-xs font-bold rounded-xl transition-all shadow-sm cursor-pointer"
                  title="تحميل نموذج الإكسل الخاص بالصنف المحدد"
                >
                  <Download className="w-4 h-4" />
                  <span>نموذج الإكسل</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    const targetDel = activeDelegate !== 'الكل' ? activeDelegate : (delegateNamesList[0] || '');
                    openEditSpecificProduct(targetDel);
                  }}
                  className="flex items-center gap-1 px-2.5 py-2 bg-slate-700 hover:bg-slate-600 border border-slate-600 text-slate-200 hover:text-white text-xs font-bold rounded-xl transition-all shadow-sm cursor-pointer"
                  title="تعديل يدوي لأهداف ومبيعات المندوبين"
                >
                  <Pencil className="w-3.5 h-3.5" />
                  <span>تعديل يدوي</span>
                </button>

                {specificProductTargets.length > 0 && (
                  <button
                    type="button"
                    onClick={handleClearSpecificProductData}
                    className="flex items-center gap-1 px-2.5 py-2 bg-rose-950/40 hover:bg-rose-900/60 border border-rose-800/60 text-rose-300 hover:text-white text-xs font-bold rounded-xl transition-all shadow-sm cursor-pointer"
                    title="مسح وتفريغ كافة بيانات ملف الإكسل المرفوع للصنف المحدد"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>مسح بيانات الملف</span>
                  </button>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Upload Message Banner */}
        {specificProductUploadMessage && (
          <div
            className={`p-3 rounded-xl text-xs font-bold flex items-center justify-between border ${
              specificProductUploadMessage?.type === 'success'
                ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-600 dark:text-emerald-400'
                : 'bg-rose-500/10 border-rose-500/30 text-rose-600 dark:text-rose-400'
            }`}
          >
            <span>{specificProductUploadMessage?.text}</span>
            <button
              type="button"
              onClick={() => setSpecificProductUploadMessage(null)}
              className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Dynamic Metrics Cards */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          {/* Card 1: Product Sales (in pieces) vs Target (in pieces) & Achievement % */}
          <div
            className={`p-4 sm:p-5 rounded-2xl border transition-all duration-300 ${
              specificProductStats.salesPct >= 100
                ? 'bg-lime-400/20 dark:bg-lime-400/20 border-2 border-lime-400 shadow-[0_0_25px_rgba(163,230,53,0.35)] ring-2 ring-lime-400/40 text-lime-900 dark:text-[#39ff14]'
                : isDarkMode
                ? 'bg-slate-900/70 border-slate-800 text-white'
                : 'bg-white border-slate-200 shadow-sm text-slate-900'
            }`}
          >
            <div className="flex items-center justify-between gap-2 mb-3">
              <div className="flex items-center gap-2.5">
                <div
                  className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                    specificProductStats.salesPct >= 100
                      ? 'bg-lime-400/30 text-lime-700 dark:text-[#39ff14] shadow-[0_0_12px_rgba(163,230,53,0.5)]'
                      : 'bg-indigo-500/20 text-indigo-400'
                  }`}
                >
                  <Package className="w-5 h-5 sm:w-6 sm:h-6" />
                </div>
                <div>
                  <h4 className={`font-black text-xs sm:text-base flex items-center gap-1.5 ${
                    specificProductStats.salesPct >= 100 ? 'text-lime-800 dark:text-[#39ff14]' : ''
                  }`}>
                    <span>مبيعات لحد الان</span>
                    {specificProductStats.salesPct >= 100 && (
                      <Crown className="w-5 h-5 fill-amber-400 text-amber-400 drop-shadow-md animate-bounce inline shrink-0" />
                    )}
                  </h4>
                  <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
                    المنتج المحدد: {specificProductStats.productName || specificProductName}
                  </span>
                </div>
              </div>

              <div
                className={`px-3 py-1.5 rounded-xl font-mono font-black text-base sm:text-lg flex items-center gap-1.5 shadow-sm ${
                  specificProductStats.salesPct >= 100
                    ? 'bg-lime-400/30 text-lime-900 dark:text-[#39ff14] border-2 border-lime-400 shadow-[0_0_12px_rgba(163,230,53,0.4)]'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                }`}
              >
                {specificProductStats.salesPct >= 100 && (
                  <Crown className="w-4 h-4 fill-amber-400 text-amber-400 inline" />
                )}
                <span>{specificProductStats.salesPct.toFixed(0)}%</span>
                {specificProductStats.salesPct >= 100 && (
                  <span className="text-xs">🏆</span>
                )}
              </div>
            </div>

            <div className="w-full bg-slate-200 dark:bg-slate-800 h-3 rounded-full overflow-hidden mb-3">
              <div
                className={`h-full rounded-full transition-all duration-700 ${
                  specificProductStats.salesPct >= 100
                    ? 'bg-gradient-to-r from-lime-400 via-lime-300 to-[#39ff14] shadow-[0_0_15px_rgba(57,255,20,0.9)]'
                    : 'bg-gradient-to-r from-indigo-500 to-purple-600'
                }`}
                style={{ width: `${Math.min(specificProductStats.salesPct, 100)}%` }}
              />
            </div>

            {specificProductStats.salesPct >= 100 && (
              <div className="mb-3 p-2 rounded-xl bg-lime-400/30 border border-lime-500 flex items-center justify-between text-xs font-black text-lime-900 dark:text-[#39ff14]">
                <span className="flex items-center gap-1.5">
                  <Crown className="w-4 h-4 fill-amber-400 text-amber-400" />
                  تم الوصول إلى 100% من الهدف الشهري وتجاوزه بنجاح! 👑
                </span>
                <span className="font-mono text-sm font-black">
                  +{formatWithCommas(Math.max(0, specificProductStats.salesPieces - specificProductStats.targetPieces))} قطعة فائض
                </span>
              </div>
            )}

            <div className="grid grid-cols-3 gap-2 text-center pt-1 border-t border-slate-200/60 dark:border-slate-800/80">
              <div className="bg-slate-50 dark:bg-slate-800/40 p-2.5 rounded-xl">
                <div className="text-[10px] text-slate-400 font-bold mb-0.5">مبيعات الصنف (قطعة)</div>
                <div className={`font-mono font-black text-xs sm:text-base ${
                  specificProductStats.salesPct >= 100 ? 'text-lime-700 dark:text-[#39ff14]' : 'text-indigo-600 dark:text-indigo-400'
                }`}>
                  {formatWithCommas(specificProductStats.salesPieces)}
                  <span className="text-[10px] text-slate-400 mr-1">قطعة</span>
                </div>
                {specificProductStats.salesCartons > 0 && (
                  <div className="text-[10px] text-slate-400 font-mono mt-0.5">
                    ≈ {formatWithCommas(specificProductStats.salesCartons)} كارتون
                  </div>
                )}
              </div>

              <div className="bg-slate-50 dark:bg-slate-800/40 p-2.5 rounded-xl">
                <div className="text-[10px] text-slate-400 font-bold mb-0.5">تاركت الصنف (قطعة)</div>
                <div className="font-mono font-black text-xs sm:text-base text-slate-700 dark:text-slate-300">
                  {formatWithCommas(specificProductStats.targetPieces)}
                  <span className="text-[10px] text-slate-400 mr-1">قطعة</span>
                </div>
                {specificProductStats.targetCartons > 0 && (
                  <div className="text-[10px] text-slate-400 font-mono mt-0.5">
                    ≈ {formatWithCommas(specificProductStats.targetCartons)} كارتون
                  </div>
                )}
              </div>

              <div className="bg-slate-50 dark:bg-slate-800/40 p-2.5 rounded-xl">
                <div className="text-[10px] text-slate-400 font-bold mb-0.5">
                  {specificProductStats.salesPieces >= specificProductStats.targetPieces && specificProductStats.targetPieces > 0
                    ? 'الفائض عن التاركت'
                    : 'المتبقي للتاركت'}
                </div>
                <div
                  className={`font-mono font-black text-xs sm:text-base ${
                    specificProductStats.salesPieces >= specificProductStats.targetPieces && specificProductStats.targetPieces > 0
                      ? 'text-lime-700 dark:text-[#39ff14]'
                      : 'text-amber-600 dark:text-amber-400'
                  }`}
                >
                  {specificProductStats.salesPieces >= specificProductStats.targetPieces && specificProductStats.targetPieces > 0
                    ? `+${formatWithCommas(specificProductStats.salesPieces - specificProductStats.targetPieces)}`
                    : formatWithCommas(Math.max(0, specificProductStats.targetPieces - specificProductStats.salesPieces))}
                  <span className="text-[10px] text-slate-400 mr-1">قطعة</span>
                </div>
              </div>
            </div>
          </div>

          {/* Card 2: Number of Shops Sold To vs Target Shops & Achievement % */}
          <div
            className={`p-4 rounded-2xl border transition-all ${
              specificProductStats.shopsPct >= 100
                ? 'bg-lime-400/10 dark:bg-lime-400/15 border-lime-500/50 shadow-[0_0_15px_rgba(132,204,22,0.15)] ring-1 ring-lime-500/30'
                : isDarkMode
                ? 'bg-slate-900/70 border-slate-800'
                : 'bg-white border-slate-200 shadow-sm'
            }`}
          >
            <div className="flex items-center justify-between gap-2 mb-3">
              <div className="flex items-center gap-2">
                <div
                  className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                    specificProductStats.shopsPct >= 100
                      ? 'bg-lime-500/20 text-lime-600 dark:text-[#39ff14]'
                      : 'bg-emerald-500/20 text-emerald-400'
                  }`}
                >
                  <Store className="w-5 h-5" />
                </div>
                <div>
                  <h4 className="font-black text-xs sm:text-sm text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                    <span>تغطية عدد المحلات (الانتشار)</span>
                    {specificProductStats.shopsPct >= 100 && (
                      <CheckCircle2 className="w-4 h-4 text-emerald-500 dark:text-[#39ff14] inline" />
                    )}
                  </h4>
                  <span className="text-[10px] text-amber-600 dark:text-amber-400 font-bold block">
                    بيع هذه الكمية لهذه المحلات يتم حساب نصف كارتون للتغطية
                  </span>
                </div>
              </div>

              <div
                className={`px-3 py-1 rounded-xl font-mono font-black text-sm sm:text-base flex items-center gap-1 ${
                  specificProductStats.shopsPct >= 100
                    ? 'bg-lime-400/25 text-lime-700 dark:text-[#39ff14] border border-lime-500/40'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                }`}
              >
                <span>{specificProductStats.shopsPct.toFixed(0)}%</span>
              </div>
            </div>

            <div className="w-full bg-slate-200 dark:bg-slate-800 h-2.5 rounded-full overflow-hidden mb-3">
              <div
                className={`h-full rounded-full transition-all duration-500 ${
                  specificProductStats.shopsPct >= 100
                    ? 'bg-gradient-to-r from-lime-500 to-[#39ff14] shadow-[0_0_8px_rgba(57,255,20,0.6)]'
                    : 'bg-gradient-to-r from-emerald-500 to-teal-500'
                }`}
                style={{ width: `${Math.min(specificProductStats.shopsPct, 100)}%` }}
              />
            </div>

            <div className="grid grid-cols-3 gap-2 text-center pt-1 border-t border-slate-100 dark:border-slate-800/80">
              <div className="bg-slate-50 dark:bg-slate-800/40 p-2 rounded-xl">
                <div className="text-[10px] text-slate-400 font-bold mb-0.5">تم بيع لعدد محلات</div>
                <div className="font-mono font-black text-xs sm:text-sm text-emerald-600 dark:text-emerald-400">
                  {specificProductStats.actualShops}
                  <span className="text-[9px] text-slate-400 mr-1">محل</span>
                </div>
              </div>

              <div className="bg-slate-50 dark:bg-slate-800/40 p-2 rounded-xl">
                <div className="text-[10px] text-slate-400 font-bold mb-0.5">تاركت تغطية المحلات</div>
                <div className="font-mono font-black text-xs sm:text-sm text-slate-700 dark:text-slate-300">
                  {specificProductStats.targetShops}
                  <span className="text-[9px] text-slate-400 mr-1">محل مطلوب</span>
                </div>
              </div>

              <div className="bg-slate-50 dark:bg-slate-800/40 p-2 rounded-xl">
                <div className="text-[10px] text-slate-400 font-bold mb-0.5">
                  {specificProductStats.actualShops >= specificProductStats.targetShops && specificProductStats.targetShops > 0
                    ? 'تغطية مكتملة'
                    : 'متبقي للتغطية'}
                </div>
                <div
                  className={`font-mono font-black text-xs sm:text-sm ${
                    specificProductStats.actualShops >= specificProductStats.targetShops && specificProductStats.targetShops > 0
                      ? 'text-lime-600 dark:text-[#39ff14]'
                      : 'text-amber-600 dark:text-amber-400'
                  }`}
                >
                  {specificProductStats.actualShops >= specificProductStats.targetShops && specificProductStats.targetShops > 0
                    ? `+${specificProductStats.actualShops - specificProductStats.targetShops}`
                    : Math.max(0, specificProductStats.targetShops - specificProductStats.actualShops)}
                  <span className="text-[9px] text-slate-400 mr-1">محل</span>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Admin Aggregation: Breakdown Table */}
        {isAdmin && !isRafatJamal && specificProductStats.isAggregated && (
          <div className="pt-2 border-t border-slate-200 dark:border-slate-800">
            <div className="flex items-center justify-between mb-2">
              <button
                type="button"
                onClick={() => setShowAdminSpecificBreakdown(!showAdminSpecificBreakdown)}
                className="flex items-center gap-1.5 text-xs font-black text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer"
              >
                {showAdminSpecificBreakdown ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                <span>
                  {showAdminSpecificBreakdown ? 'إخفاء' : 'عرض'} مبيعات منتج محدد ({specificProductStats.productName || specificProductName}) ({specificProductStats.delegateBreakdown.length})
                </span>
              </button>
            </div>

            {showAdminSpecificBreakdown && (
              <div className="overflow-x-auto rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 shadow-inner">
                <table className="w-full text-right text-xs">
                  <thead>
                    <tr className="bg-slate-100 dark:bg-slate-800/80 text-slate-600 dark:text-slate-300 font-black text-[11px] border-b border-slate-200 dark:border-slate-700">
                      <th className="p-2.5">المندوب</th>
                      <th className="p-2.5 text-center">مبيعات (قطعة)</th>
                      <th className="p-2.5 text-center">تاركت (قطعة)</th>
                      <th className="p-2.5 text-center">نسبة الإنجاز %</th>
                      <th className="p-2.5 text-center">مبيعات (كارتون)</th>
                      <th className="p-2.5 text-center">تم بيع لمحلات</th>
                      <th className="p-2.5 text-center">تاركت المحلات</th>
                      <th className="p-2.5 text-center">نسبة المحلات</th>
                      <th className="p-2.5 text-center">إجراء</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {specificProductStats.delegateBreakdown.map((del, idx) => {
                      const isSalesAchieved = del.salesPct >= 100;
                      const isShopsAchieved = del.shopsPct >= 100;
                      const isTopSeller = idx === 0 && del.salesPieces > 0;
                      return (
                        <tr
                          key={del.delegateName}
                          className={`hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors ${
                            isTopSeller
                              ? 'bg-amber-500/10 dark:bg-amber-500/10 font-black ring-1 ring-amber-500/30'
                              : isSalesAchieved
                              ? 'bg-lime-400/20 text-lime-900 dark:text-[#39ff14] font-black'
                              : ''
                          }`}
                        >
                          <td className="p-2.5 font-extrabold flex items-center gap-1.5 flex-wrap">
                            {isTopSeller && (
                              <span className="px-1.5 py-0.5 rounded-md bg-amber-500/25 text-amber-700 dark:text-amber-300 text-[10px] font-black border border-amber-500/40 inline-flex items-center gap-0.5 shadow-sm">
                                <span>🥇</span>
                                <span>الأعلى مبيعاً</span>
                              </span>
                            )}
                            <span>{del.delegateName}</span>
                            {isSalesAchieved && (
                              <Crown className="w-4 h-4 fill-amber-400 text-amber-400 inline" />
                            )}
                          </td>
                          <td className={`p-2.5 text-center font-mono font-black ${
                            isTopSeller
                              ? 'text-amber-600 dark:text-amber-400 font-black'
                              : isSalesAchieved
                              ? 'text-lime-700 dark:text-[#39ff14]'
                              : 'text-indigo-600 dark:text-indigo-400'
                          }`}>
                            {formatWithCommas(del.salesPieces)}
                          </td>
                          <td className="p-2.5 text-center font-mono font-bold text-slate-600 dark:text-slate-300">
                            {formatWithCommas(del.targetPieces)}
                          </td>
                          <td className="p-2.5 text-center font-mono font-black">
                            <span
                              className={`px-2 py-0.5 rounded-lg text-[11px] inline-flex items-center gap-1 ${
                                isSalesAchieved
                                  ? 'bg-lime-400/30 text-lime-900 dark:text-[#39ff14] border border-lime-500'
                                  : 'text-slate-700 dark:text-slate-300'
                              }`}
                            >
                              {isSalesAchieved && (
                                <Crown className="w-3 h-3 fill-amber-400 text-amber-400 inline" />
                              )}
                              {del.salesPct.toFixed(0)}%
                            </span>
                          </td>
                          <td className="p-2.5 text-center font-mono font-bold text-slate-500 dark:text-slate-400">
                            {formatWithCommas(del.salesCartons)}
                          </td>
                          <td className="p-2.5 text-center font-mono font-black text-emerald-600 dark:text-emerald-400">
                            {del.actualShops}
                          </td>
                          <td className="p-2.5 text-center font-mono font-bold text-slate-600 dark:text-slate-300">
                            {del.targetShops}
                          </td>
                          <td className="p-2.5 text-center font-mono font-black">
                            <span
                              className={`px-2 py-0.5 rounded-lg text-[11px] ${
                                isShopsAchieved
                                  ? 'bg-lime-400/20 text-lime-700 dark:text-[#39ff14] border border-lime-500/30'
                                  : 'text-slate-700 dark:text-slate-300'
                              }`}
                            >
                              {del.shopsPct.toFixed(0)}%
                            </span>
                          </td>
                          <td className="p-2.5 text-center">
                            <button
                              type="button"
                              onClick={() => openEditSpecificProduct(del.delegateName)}
                              className="p-1 rounded-lg bg-slate-100 hover:bg-indigo-50 dark:bg-slate-800 dark:hover:bg-slate-700 text-indigo-600 dark:text-indigo-400 transition-all cursor-pointer"
                              title="تعديل أهداف ومبيعات هذا المندوب"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </div>
      )}

      {!isRafatJamal && (() => {
        const rawRate = typeof config.expiryBonusPercent === 'number' ? config.expiryBonusPercent : 10;
        const safeExpiryRate = Number.isFinite(rawRate) ? Math.min(30, Math.max(0, rawRate)) : 10;
        const displayExpiryRate = Number(safeExpiryRate.toFixed(2));
        const displayRemainingRate = Number((100 - safeExpiryRate).toFixed(2));

        const splitIncentive = (amount: number) => {
          const roundedTotal = Math.max(0, Math.round(Number(amount) || 0));
          const expiryBonus = Math.round((roundedTotal * safeExpiryRate) / 100);
          const remainingBase = Math.max(0, roundedTotal - expiryBonus);
          return {
            remainingBase,
            expiryBonus,
            total: remainingBase + expiryBonus,
          };
        };

        return (
          <div
            className={`rounded-2xl border overflow-hidden ${
              isDarkMode ? 'bg-slate-900 border-slate-800 text-slate-100' : 'bg-white border-slate-200 text-slate-900'
            }`}
            dir="rtl"
          >
            {(!isAdmin || isSpecificDelegateView) ? (
              /* Single Delegate Incentive View (Delegate's own view OR Admin viewing a single selected delegate) */
              (() => {
                const targetIncName = isSpecificDelegateView ? activeDelegate : (currentUser?.name || '');
                const targetIncAmount = delegateIncentives.find(
                  (inc) =>
                    normalizeArabic(inc.delegateName || '') === normalizeArabic(targetIncName) ||
                    inc.delegateName?.trim().toLowerCase() === targetIncName.trim().toLowerCase()
                )?.incentivesAmount || 0;
                const { remainingBase, expiryBonus, total } = splitIncentive(targetIncAmount);

                return (
                  <div>
                    {/* Compact Header */}
                    <div
                      className={`px-3 sm:px-4 py-2 border-b flex items-center justify-between gap-2 ${
                        isDarkMode ? 'bg-slate-900 border-slate-800' : 'bg-slate-50/70 border-slate-200'
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <div className="w-6 h-6 sm:w-7 sm:h-7 rounded-md bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 flex items-center justify-center shrink-0">
                          <Award className="w-3.5 h-3.5" />
                        </div>
                        <h4 className="font-bold text-xs sm:text-sm text-slate-900 dark:text-white leading-tight truncate">
                          الحوافز الكلية لحد الان ({targetIncName})
                        </h4>
                      </div>
                    </div>

                    {/* Compact 3-Part Breakdown: 2 columns on row 1 + full-width total strip on row 2 on mobile; 3 columns on desktop */}
                    <div
                      className={`grid grid-cols-2 md:grid-cols-3 divide-x divide-x-reverse ${
                        isDarkMode ? 'divide-slate-800' : 'divide-slate-200'
                      }`}
                    >
                      {/* Part 1: Remaining Incentive */}
                      <div className="px-2.5 sm:px-4 py-2 sm:py-2.5 flex flex-col justify-between gap-0.5">
                        <div className="text-[10.5px] sm:text-xs font-semibold text-slate-500 dark:text-slate-400 flex items-center justify-between gap-1.5">
                          <span className="truncate">صافي الحوافز المتبقية</span>
                          {isAdmin && (
                            <span className="tabular-nums font-bold text-slate-700 dark:text-slate-300 shrink-0">{displayRemainingRate}%</span>
                          )}
                        </div>
                        <div className="text-sm sm:text-lg font-bold tabular-nums text-slate-900 dark:text-slate-100 leading-tight">
                          {formatWithCommas(remainingBase, true)}{' '}
                          <span className="text-[10px] sm:text-xs font-medium text-slate-500 dark:text-slate-400">د.ع</span>
                        </div>
                        <span className="text-[10px] sm:text-[11px] text-slate-400 dark:text-slate-500 leading-tight">
                          الجزء الأساسي من الحوافز
                        </span>
                      </div>

                      {/* Part 2: Isolated Expiry Bonus */}
                      <div
                        className={`px-2.5 sm:px-4 py-2 sm:py-2.5 flex flex-col justify-between gap-0.5 ${
                          isDarkMode ? 'bg-amber-950/15' : 'bg-amber-50/45'
                        }`}
                      >
                        <div className="text-[10.5px] sm:text-xs font-semibold text-amber-800 dark:text-amber-300 flex items-center justify-between gap-1.5">
                          <span className="truncate">+ مكافأة الاكسبايرات</span>
                          {isAdmin && (
                            <span className="tabular-nums font-bold shrink-0">{displayExpiryRate}%</span>
                          )}
                        </div>
                        <div className="text-sm sm:text-lg font-extrabold tabular-nums text-amber-700 dark:text-amber-400 leading-tight">
                          {formatWithCommas(expiryBonus, true)}{' '}
                          <span className="text-[10px] sm:text-xs font-medium text-amber-700/80 dark:text-amber-300/80">د.ع</span>
                        </div>
                        <span className="text-[9.5px] sm:text-[10.5px] text-amber-800/75 dark:text-amber-300/75 leading-tight">
                          مكافأة من الادارة للمندوب لتعويض المنتجات الاكسباير في مساراتك
                        </span>
                      </div>

                      {/* Part 3: Combined Total (Horizontal strip on mobile, equal 3rd column on md+) */}
                      <div
                        className={`col-span-2 md:col-span-1 border-t md:border-t-0 px-3 sm:px-4 py-2 sm:py-2.5 flex md:flex-col items-center md:items-stretch justify-between gap-2 md:gap-0.5 ${
                          isDarkMode ? 'border-slate-800 bg-emerald-950/25' : 'border-slate-200 bg-emerald-50/55'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="text-[11px] sm:text-xs font-bold text-emerald-900 dark:text-emerald-200 flex items-center gap-1.5">
                            <span>= مبلغ الحوافز الكلي</span>
                            {isAdmin && (
                              <span className="tabular-nums font-bold">100%</span>
                            )}
                          </div>
                          <span className="block text-[10px] sm:text-[11px] text-emerald-800/75 dark:text-emerald-300/75 leading-tight md:hidden">
                            المتبقي + مكافأة الاكسبايرات
                          </span>
                        </div>
                        <div className="text-base sm:text-xl font-extrabold tabular-nums text-emerald-800 dark:text-emerald-300 leading-tight shrink-0">
                          {formatWithCommas(total, true)}{' '}
                          <span className="text-[10.5px] sm:text-xs font-semibold text-emerald-700/80 dark:text-emerald-300/80">د.ع</span>
                        </div>
                        <span className="hidden md:block text-[11px] text-emerald-800/75 dark:text-emerald-300/75 leading-tight">
                          المتبقي + مكافأة الاكسبايرات
                        </span>
                      </div>
                    </div>
                  </div>
                );
              })()
            ) : (
              /* Admin View (All Delegates / Supervisor) */
              <div className="p-4 sm:p-5 space-y-3.5">
                <div className="flex flex-col lg:flex-row items-start lg:items-center justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <h4 className="font-bold text-sm sm:text-base text-slate-900 dark:text-white flex items-center gap-2">
                        <Award className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
                        <span>إدارة حوافز المندوبين الكلية لحد الآن</span>
                      </h4>
                      <span className="text-[11px] text-slate-500 dark:text-slate-400">
                        · لوحة تحكم الإدارة
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                      تُعزل نسبة مكافأة الاكسبايرات تلقائياً من مبلغ كل مندوب وتظهر للمندوبين مجمّعةً مع المتبقي لإظهار المبلغ الكلي.
                    </p>
                  </div>

                  {/* Admin Control: Configure Expiry Bonus Percentage */}
                  <div
                    className={`flex flex-wrap items-center gap-2 px-3 py-2 rounded-xl border shrink-0 ${
                      isDarkMode ? 'bg-slate-800/70 border-slate-700' : 'bg-slate-50 border-slate-200'
                    }`}
                  >
                    <label
                      htmlFor="expiry-bonus-percent-input"
                      className="text-[11px] font-bold text-slate-700 dark:text-slate-200 whitespace-nowrap"
                    >
                      نسبة مكافأة الاكسبايرات:
                    </label>
                    <div className="flex items-center gap-1">
                      <input
                        id="expiry-bonus-percent-input"
                        type="number"
                        min={0}
                        max={30}
                        step={0.5}
                        value={inputExpiryBonusPercent}
                        onChange={(e) => setInputExpiryBonusPercent(e.target.value)}
                        className={`w-16 px-2 py-1 rounded-lg border text-center text-xs font-bold tabular-nums focus:outline-none focus:ring-2 focus:ring-emerald-500/40 ${
                          isDarkMode
                            ? 'bg-slate-900 border-slate-700 text-white'
                            : 'bg-white border-slate-300 text-slate-900'
                        }`}
                      />
                      <span className="text-xs font-bold text-slate-500 dark:text-slate-400">%</span>
                    </div>
                    <button
                      type="button"
                      onClick={handleSaveExpiryBonusPercent}
                      disabled={isSavingExpiryBonusPercent}
                      className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-slate-100 dark:hover:bg-white text-white dark:text-slate-900 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
                    >
                      {isSavingExpiryBonusPercent ? 'جارٍ الحفظ...' : 'حفظ النسبة'}
                    </button>
                  </div>
                </div>

                <div className={`pt-3 border-t ${isDarkMode ? 'border-slate-800' : 'border-slate-200'}`}>
                  <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 mb-2.5 flex flex-wrap items-center justify-between gap-2">
                    <span>أسماء المندوبين والحوافز المسجلة لكل مندوب (الكلي = المتبقي {displayRemainingRate}% + اكسبايرات {displayExpiryRate}%):</span>
                    <span className="text-[10px] text-slate-400 dark:text-slate-500">تظهر هذه التفاصيل في حساب كل مندوب على حدة</span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-2">
                    {delegateNamesList.map((del) => {
                      const incVal = delegateIncentives.find(
                        (inc) =>
                          normalizeArabic(inc.delegateName || '') === normalizeArabic(del) ||
                          inc.delegateName?.trim().toLowerCase() === del.trim().toLowerCase()
                      )?.incentivesAmount || 0;
                      const { remainingBase, expiryBonus, total } = splitIncentive(incVal);
                      const isSelected = activeDelegate === del;
                      return (
                        <div
                          key={del}
                          className={`p-2.5 rounded-xl border transition-colors ${
                            isSelected
                              ? 'border-emerald-600 bg-emerald-50/50 dark:bg-emerald-950/25'
                              : isDarkMode
                              ? 'bg-slate-900/60 border-slate-800 text-slate-200'
                              : 'bg-slate-50/50 border-slate-200 text-slate-800'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <span className="font-bold truncate">{del}</span>
                            <span className="tabular-nums font-extrabold text-emerald-700 dark:text-emerald-400 text-sm whitespace-nowrap">
                              {formatWithCommas(total, true)} <span className="text-[10px] font-medium text-slate-500 dark:text-slate-400">د.ع</span>
                            </span>
                          </div>
                          <div className="mt-1 flex items-center justify-between gap-2 text-[10.5px] tabular-nums text-slate-500 dark:text-slate-400">
                            <span>متبقي: {formatWithCommas(remainingBase, true)}</span>
                            <span className="text-amber-700 dark:text-amber-400 font-semibold">
                              اكسبايرات: {formatWithCommas(expiryBonus, true)}
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}
          </div>
        );
      })()}

      {/* Sales Coverage Daily & Monthly Report Section */}
      <SalesCoverageReportSection
        delegateNamesList={delegateNamesList}
        salesPool={salesPool}
        allSalesEntries={allSalesEntries}
        salesEntries={salesEntries}
        productsList={productsList}
        getDelegateTableData={getDelegateTableData}
        matchSalesEntryToReport11Category={matchSalesEntryToReport11Category}
        isAdmin={isAdmin}
        isDataEntry={isDataEntry}
        currentUser={currentUser}
        isSpecificDelegateView={isSpecificDelegateView}
        activeDelegate={activeDelegate}
        isDarkMode={isDarkMode}
        isDelegateCompleted={isDelegateCompleted}
        workingDaysInMonth={Number(config.workingDays) || 26}
        todayDateString={todayDateString}
      />

      {/* Hidden File Inputs */}
      <input
        type="file"
        ref={monthlyExcelInputRef}
        accept=".xlsx, .xls, .csv"
        onChange={handleExcelUpload}
        className="hidden"
      />

      {/* Modal 1: Edit Extra Targets Modal */}
      {showEditExtraTargetsModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm"
          onClick={() => setShowEditExtraTargetsModal(false)}
        >
          <div
            className={`p-6 rounded-3xl shadow-2xl w-full max-w-lg border text-right space-y-4 ${
              isDarkMode ? 'bg-slate-900 border-slate-700 text-white' : 'bg-white border-slate-200 text-slate-900'
            }`}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between pb-3 border-b border-slate-700">
              <h3 className="font-black text-base text-emerald-400 flex items-center gap-2">
                <Pencil className="w-5 h-5" />
                تعديل الأهداف التراكمية الشهرية للمندوب
              </h3>
              <button
                onClick={() => setShowEditExtraTargetsModal(false)}
                className="text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="block font-bold mb-1 text-slate-400">المندوب:</label>
                <select
                  value={editExtraTargetDelegate}
                  onChange={(e) => {
                    const del = e.target.value;
                    setEditExtraTargetDelegate(del);
                    const existing = extraTargetsList.find((t) => t.delegateName === del);
                    setEditMonthlyIqdTarget(existing ? String(existing.monthlyIqdTarget || '') : '');
                    setEditTargetShopsCount(existing ? String(existing.targetShopsCount || '') : '');
                    setEditExtraProductName(existing?.extraProductName || 'جبن مسدمر مثلث 90 غم');
                    setEditExtraProductCustomersTarget(existing ? String(existing.extraProductCustomersTarget || '') : '');
                  }}
                  className={`w-full p-2.5 rounded-xl border font-bold ${
                    isDarkMode ? 'bg-slate-800 border-slate-700 text-white' : 'bg-slate-50 border-slate-300 text-slate-900'
                  }`}
                >
                  {delegateNamesList.map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block font-bold mb-1 text-slate-400">تاركت ديناري شهري (د.ع):</label>
                <input
                  type="text"
                  value={editMonthlyIqdTarget}
                  onChange={(e) => setEditMonthlyIqdTarget(parseArabicDigits(e.target.value))}
                  placeholder="مثال: 50,000,000"
                  className={`w-full p-2.5 rounded-xl border font-mono font-bold ${
                    isDarkMode ? 'bg-slate-800 border-slate-700 text-white' : 'bg-slate-50 border-slate-300 text-slate-900'
                  }`}
                />
              </div>

              <div>
                <label className="block font-bold mb-1 text-slate-400">مطلوب تبيع لعدد محلات (محل):</label>
                <input
                  type="text"
                  value={editTargetShopsCount}
                  onChange={(e) => setEditTargetShopsCount(parseArabicDigits(e.target.value))}
                  placeholder="مثال: 150"
                  className={`w-full p-2.5 rounded-xl border font-mono font-bold ${
                    isDarkMode ? 'bg-slate-800 border-slate-700 text-white' : 'bg-slate-50 border-slate-300 text-slate-900'
                  }`}
                />
              </div>

              <div>
                <label className="block font-bold mb-1 text-slate-400">اسم المنتج التأكيدي:</label>
                <input
                  type="text"
                  value={editExtraProductName}
                  onChange={(e) => setEditExtraProductName(e.target.value)}
                  placeholder="مثال: جبن مسدمر مثلث 90 غم"
                  className={`w-full p-2.5 rounded-xl border font-bold ${
                    isDarkMode ? 'bg-slate-800 border-slate-700 text-white' : 'bg-slate-50 border-slate-300 text-slate-900'
                  }`}
                />
              </div>

              <div>
                <label className="block font-bold mb-1 text-slate-400">تاركت زبائن شهري للمنتج التأكيدي (زبون):</label>
                <input
                  type="text"
                  value={editExtraProductCustomersTarget}
                  onChange={(e) => setEditExtraProductCustomersTarget(parseArabicDigits(e.target.value))}
                  placeholder="مثال: 80"
                  className={`w-full p-2.5 rounded-xl border font-mono font-bold ${
                    isDarkMode ? 'bg-slate-800 border-slate-700 text-white' : 'bg-slate-50 border-slate-300 text-slate-900'
                  }`}
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-700">
              <button
                type="button"
                onClick={() => setShowEditExtraTargetsModal(false)}
                className="px-4 py-2 rounded-xl bg-slate-800 text-slate-300 hover:text-white font-bold cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="button"
                onClick={handleSaveExtraTargets}
                disabled={isSavingExtraTargets}
                className="px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-black shadow cursor-pointer disabled:opacity-50"
              >
                {isSavingExtraTargets ? 'جاري الحفظ...' : 'حفظ التعديلات'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal 2: Edit Specific Product Target Modal — مخفي من التطبيق */}
      {false && showEditSpecificProductModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm"
          onClick={() => setShowEditSpecificProductModal(false)}
        >
          <div
            className={`p-6 rounded-3xl shadow-2xl w-full max-w-lg border text-right space-y-4 ${
              isDarkMode ? 'bg-slate-900 border-slate-700 text-white' : 'bg-white border-slate-200 text-slate-900'
            }`}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between pb-3 border-b border-slate-700">
              <h3 className="font-black text-base text-indigo-400 flex items-center gap-2">
                <Pencil className="w-5 h-5" />
                تعديل أهداف ومبيعات المنتج المخصص ({specificProductName})
              </h3>
              <button
                onClick={() => setShowEditSpecificProductModal(false)}
                className="text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="block font-bold mb-1 text-slate-400">المندوب:</label>
                <select
                  value={editSpecificProductDelegate}
                  onChange={(e) => openEditSpecificProduct(e.target.value)}
                  className={`w-full p-2.5 rounded-xl border font-bold ${
                    isDarkMode ? 'bg-slate-800 border-slate-700 text-white' : 'bg-slate-50 border-slate-300 text-slate-900'
                  }`}
                >
                  {delegateNamesList.map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold mb-1 text-slate-400">تاركت الصنف (قطعة):</label>
                  <input
                    type="text"
                    value={editSpecificTargetPieces}
                    onChange={(e) => setEditSpecificTargetPieces(parseArabicDigits(e.target.value))}
                    placeholder="مثال: 500"
                    className={`w-full p-2.5 rounded-xl border font-mono font-bold ${
                      isDarkMode ? 'bg-slate-800 border-slate-700 text-white' : 'bg-slate-50 border-slate-300 text-slate-900'
                    }`}
                  />
                </div>

                <div>
                  <label className="block font-bold mb-1 text-slate-400">مبيعات الصنف (قطعة):</label>
                  <input
                    type="text"
                    value={editSpecificSalesPieces}
                    onChange={(e) => setEditSpecificSalesPieces(parseArabicDigits(e.target.value))}
                    placeholder="مثال: 320"
                    className={`w-full p-2.5 rounded-xl border font-mono font-bold ${
                      isDarkMode ? 'bg-slate-800 border-slate-700 text-white' : 'bg-slate-50 border-slate-300 text-slate-900'
                    }`}
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold mb-1 text-slate-400">مطلوب تبيع لعدد محلات:</label>
                  <input
                    type="text"
                    value={editSpecificTargetShops}
                    onChange={(e) => setEditSpecificTargetShops(parseArabicDigits(e.target.value))}
                    placeholder="مثال: 50"
                    className={`w-full p-2.5 rounded-xl border font-mono font-bold ${
                      isDarkMode ? 'bg-slate-800 border-slate-700 text-white' : 'bg-slate-50 border-slate-300 text-slate-900'
                    }`}
                  />
                </div>

                <div>
                  <label className="block font-bold mb-1 text-slate-400">تم بيع لعدد محلات:</label>
                  <input
                    type="text"
                    value={editSpecificActualShops}
                    onChange={(e) => setEditSpecificActualShops(parseArabicDigits(e.target.value))}
                    placeholder="مثال: 35"
                    className={`w-full p-2.5 rounded-xl border font-mono font-bold ${
                      isDarkMode ? 'bg-slate-800 border-slate-700 text-white' : 'bg-slate-50 border-slate-300 text-slate-900'
                    }`}
                  />
                </div>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-700">
              <button
                type="button"
                onClick={() => setShowEditSpecificProductModal(false)}
                className="px-4 py-2 rounded-xl bg-slate-800 text-slate-300 hover:text-white font-bold cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="button"
                onClick={handleSaveSpecificProductModal}
                disabled={isSavingSpecificProductModal}
                className="px-5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-black shadow cursor-pointer disabled:opacity-50"
              >
                {isSavingSpecificProductModal ? 'جاري الحفظ...' : 'حفظ التعديلات'}
              </button>
            </div>
          </div>
        </div>
      )}
      {/* WhatsApp Static Report Image Link & Recipient Chooser Modal */}
      {reportShareModalData && (() => {
        const selectedAccount =
          shareRecipientMode !== 'picker' && shareRecipientMode !== 'custom'
            ? whatsappRecipientAccounts.find((a) => a.id === shareRecipientMode)
            : null;
        const formattedTargetPhone =
          shareRecipientMode === 'custom'
            ? formatWhatsAppPhoneInput(shareCustomPhone)
            : selectedAccount
            ? selectedAccount.formattedPhone
            : '';
        const recipientLabel =
          shareRecipientMode === 'custom'
            ? (shareCustomPhone.trim() || 'الرقم المخصص')
            : selectedAccount
            ? selectedAccount.name
            : '';

        const whatsappText = reportShareModalData.imageUrl
          ? `${reportShareModalData.caption}\n🖼️ رابط صورة التقرير الثابتة:\n${reportShareModalData.imageUrl}`
          : reportShareModalData.caption;
        const whatsappHref = formattedTargetPhone
          ? `https://api.whatsapp.com/send?phone=${formattedTargetPhone}&text=${encodeURIComponent(whatsappText)}`
          : `https://api.whatsapp.com/send?text=${encodeURIComponent(whatsappText)}`;

        const handleCopyText = async (text: string, type: 'image' | 'whatsapp') => {
          try {
            await navigator.clipboard.writeText(text);
            setCopiedShareType(type);
            setTimeout(() => setCopiedShareType(null), 2200);
          } catch {}
        };

        const handleDownloadStaticImage = () => {
          const dlUrl = URL.createObjectURL(reportShareModalData.blob);
          const link = document.createElement('a');
          link.href = dlUrl;
          link.download = reportShareModalData.fileName;
          document.body.appendChild(link);
          link.click();
          document.body.removeChild(link);
          setTimeout(() => URL.revokeObjectURL(dlUrl), 1500);
        };

        let canNativeShareFile = false;
        try {
          canNativeShareFile = Boolean(
            typeof navigator !== 'undefined' &&
              typeof navigator.share === 'function' &&
              typeof navigator.canShare === 'function' &&
              navigator.canShare({
                files: [new File([reportShareModalData.blob], reportShareModalData.fileName, { type: 'image/png' })],
              })
          );
        } catch {
          canNativeShareFile = false;
        }

        const handleNativeFileShare = async () => {
          try {
            const file = new File([reportShareModalData.blob], reportShareModalData.fileName, { type: 'image/png' });
            await navigator.share({
              files: [file],
              title: reportShareModalData.caption,
              text: whatsappText,
            });
          } catch {}
        };

        const modalNode = (
          <div
            className="fixed inset-0 z-[9999] flex items-center justify-center p-3 sm:p-4 bg-black/65 backdrop-blur-sm animate-in fade-in duration-200"
            onClick={() => {
              shareModalRequestIdRef.current += 1;
              setReportShareModalData(null);
            }}
            dir="rtl"
          >
            <div
              className={`w-full max-w-2xl max-h-[92vh] overflow-y-auto rounded-2xl border shadow-2xl p-4 sm:p-5 space-y-4 text-right ${
                isDarkMode
                  ? 'bg-slate-900 border-slate-700 text-slate-100'
                  : 'bg-white border-slate-200 text-slate-900'
              }`}
              onClick={(e) => e.stopPropagation()}
            >
              {/* Modal Header */}
              <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-200 dark:border-slate-800">
                <div className="flex items-center gap-2.5">
                  <div className="p-2 rounded-xl bg-emerald-600 text-white shadow-sm">
                    <MessageCircle className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="font-black text-sm sm:text-base">
                      إرسال صورة التقرير الثابتة عبر واتساب
                    </h3>
                    <p className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
                      التاريخ: {todayDateString} • وقت اللقطة: {reportShareModalData.createdAtLabel}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    shareModalRequestIdRef.current += 1;
                    setReportShareModalData(null);
                  }}
                  className="p-1.5 rounded-xl text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {/* Static Image Preview */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs font-black text-slate-700 dark:text-slate-300">
                  <span className="flex items-center gap-1.5">
                    <ImageIcon className="w-4 h-4 text-emerald-500" />
                    <span>معاينة الصورة الثابتة للتقرير (بنفس شكله الحالي):</span>
                  </span>
                  <button
                    type="button"
                    onClick={handleDownloadStaticImage}
                    className="inline-flex items-center gap-1 text-[11px] font-black text-emerald-600 dark:text-emerald-400 hover:underline cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>تنزيل الصورة</span>
                  </button>
                </div>
                <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-950 p-2 max-h-60 overflow-auto">
                  <img
                    src={reportShareModalData.previewUrl}
                    alt={reportShareModalData.caption}
                    className="w-full h-auto rounded-lg shadow-xs"
                  />
                </div>
              </div>

              {/* Generated Image Link */}
              <div className={`p-3 rounded-xl border space-y-2 ${isDarkMode ? 'bg-slate-800/60 border-slate-700' : 'bg-slate-50 border-slate-200'}`}>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-black flex items-center gap-1.5 text-slate-700 dark:text-slate-200">
                    <Link2 className="w-3.5 h-3.5 text-emerald-500" />
                    <span>رابط الصورة الثابتة:</span>
                  </span>
                  {reportShareModalData.imageUrl && (
                    <div className="flex items-center gap-1.5">
                      <a
                        href={reportShareModalData.imageUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-200 dark:bg-slate-700 hover:bg-slate-300 dark:hover:bg-slate-600 text-[11px] font-black transition-colors"
                      >
                        <ExternalLink className="w-3 h-3" />
                        <span>فتح</span>
                      </a>
                      <button
                        type="button"
                        onClick={() => handleCopyText(reportShareModalData.imageUrl, 'image')}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-black transition-colors cursor-pointer"
                      >
                        {copiedShareType === 'image' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                        <span>{copiedShareType === 'image' ? 'تم النسخ' : 'نسخ رابط الصورة'}</span>
                      </button>
                    </div>
                  )}
                </div>
                {reportShareModalData.isUploadingLink ? (
                  <div className="flex items-center gap-2 text-xs font-bold text-amber-600 dark:text-amber-400 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg px-2.5 py-2">
                    <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                    <span>جاري رفع الصورة وإنشاء رابط ثابت للمشاركة...</span>
                  </div>
                ) : reportShareModalData.imageUrl ? (
                  <div className="text-[11px] font-mono break-all bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg px-2.5 py-1.5 text-slate-600 dark:text-slate-300" dir="ltr">
                    {reportShareModalData.imageUrl}
                  </div>
                ) : (
                  <div className="text-[11px] font-bold text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 rounded-lg px-2.5 py-2">
                    {reportShareModalData.uploadError || 'تعذر إنشاء الرابط السحابي حالياً — يمكنك إرسال الملخص النصي أو مشاركة ملف الصورة مباشرة.'}
                  </div>
                )}
              </div>

              {/* Choose Recipient WhatsApp Account */}
              <div className="space-y-2.5">
                <label className="block text-xs font-black text-slate-800 dark:text-slate-200">
                  اختر حساب الواتساب الذي تريد إرسال صورة التقرير إليه:
                </label>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setShareRecipientMode('picker')}
                    className={`p-2.5 rounded-xl border text-right text-xs font-black transition-all cursor-pointer flex items-center justify-between ${
                      shareRecipientMode === 'picker'
                        ? 'bg-emerald-600 text-white border-emerald-600 shadow-sm'
                        : isDarkMode
                        ? 'bg-slate-800 border-slate-700 text-slate-200 hover:bg-slate-750'
                        : 'bg-white border-slate-200 text-slate-800 hover:bg-slate-50'
                    }`}
                  >
                    <span>اختيار الحساب أو المجموعة داخل واتساب</span>
                    {shareRecipientMode === 'picker' && <CheckCircle2 className="w-4 h-4 shrink-0" />}
                  </button>

                  <button
                    type="button"
                    onClick={() => setShareRecipientMode('custom')}
                    className={`p-2.5 rounded-xl border text-right text-xs font-black transition-all cursor-pointer flex items-center justify-between ${
                      shareRecipientMode === 'custom'
                        ? 'bg-emerald-600 text-white border-emerald-600 shadow-sm'
                        : isDarkMode
                        ? 'bg-slate-800 border-slate-700 text-slate-200 hover:bg-slate-750'
                        : 'bg-white border-slate-200 text-slate-800 hover:bg-slate-50'
                    }`}
                  >
                    <span className="flex items-center gap-1.5">
                      <Phone className="w-3.5 h-3.5 shrink-0" />
                      <span>إدخال رقم واتساب مخصص</span>
                    </span>
                    {shareRecipientMode === 'custom' && <CheckCircle2 className="w-4 h-4 shrink-0" />}
                  </button>
                </div>

                {shareRecipientMode === 'custom' && (
                  <input
                    type="tel"
                    dir="ltr"
                    value={shareCustomPhone}
                    onChange={(e) => setShareCustomPhone(e.target.value)}
                    placeholder="0770xxxxxxx أو 964770xxxxxxx"
                    className={`w-full px-3 py-2 rounded-xl border text-sm font-mono font-bold focus:outline-none focus:ring-2 focus:ring-emerald-500 ${
                      isDarkMode
                        ? 'bg-slate-800 border-slate-600 text-white'
                        : 'bg-white border-slate-300 text-slate-900'
                    }`}
                  />
                )}

                {whatsappRecipientAccounts.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
                      أو اختر مباشرة من حسابات المندوبين المسجلة:
                    </div>
                    <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto">
                      {whatsappRecipientAccounts.map((acc) => {
                        const isSelected = shareRecipientMode === acc.id;
                        return (
                          <button
                            key={acc.id}
                            type="button"
                            onClick={() => setShareRecipientMode(acc.id)}
                            className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-black transition-all cursor-pointer flex items-center gap-1.5 ${
                              isSelected
                                ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
                                : isDarkMode
                                ? 'bg-slate-800 border-slate-700 text-slate-200 hover:border-emerald-500/60'
                                : 'bg-slate-50 border-slate-200 text-slate-800 hover:border-emerald-400'
                            }`}
                          >
                            <User className="w-3 h-3 shrink-0" />
                            <span>{acc.name}</span>
                            <span className="font-mono text-[10px] opacity-80" dir="ltr">{acc.phone}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>

              {/* Action Buttons */}
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                <a
                  href={whatsappHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={`flex-1 py-3 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-black text-xs sm:text-sm flex items-center justify-center gap-2 shadow-lg shadow-emerald-600/20 transition-all ${
                    shareRecipientMode === 'custom' && !formattedTargetPhone ? 'opacity-60 pointer-events-none' : ''
                  }`}
                >
                  <MessageCircle className="w-4 h-4 shrink-0" />
                  <span>
                    {recipientLabel
                      ? `إرسال رابط الصورة إلى (${recipientLabel}) عبر واتساب`
                      : 'فتح واتساب واختيار الحساب لإرسال الرابط'}
                  </span>
                </a>

                <button
                  type="button"
                  onClick={() => handleCopyText(whatsappHref, 'whatsapp')}
                  className="px-3.5 py-3 rounded-xl border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-black flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  {copiedShareType === 'whatsapp' ? <Check className="w-4 h-4 text-emerald-500" /> : <Copy className="w-4 h-4" />}
                  <span>{copiedShareType === 'whatsapp' ? 'تم نسخ رابط واتساب' : 'نسخ رابط واتساب'}</span>
                </button>

                {canNativeShareFile && (
                  <button
                    type="button"
                    onClick={handleNativeFileShare}
                    className="px-3.5 py-3 rounded-xl border border-emerald-300 dark:border-emerald-700 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/50 text-xs font-black flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Share2 className="w-4 h-4" />
                    <span>مشاركة ملف</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        );

        return typeof document !== 'undefined' ? createPortal(modalNode, document.body) : modalNode;
      })()}
    </div>
    </PullToRefresh>
  );
};


// Sub-component: Presentation of a Delegate's Table
interface DelegateTableViewProps {
  table: {
    delegateName: string;
    isSupervisor?: boolean;
    rows: Array<{
      categoryName: string;
      monthlyTarget: number;
      monthlySales: number;
      remainingMonthly: number;
      dailyTarget: number;
      dailySales: number;
      dailyPct: number;
      monthlyPct: number;
    }>;
    totals: {
      totalMonthlyTarget: number;
      totalMonthlySales: number;
      totalRemainingMonthly: number;
      totalDailyTarget: number;
      totalDailySales: number;
      totalDailyPct: number;
      totalMonthlyPct: number;
    };
  };
  isDarkMode: boolean;
  isAdmin: boolean;
  remainingDays: number;
  renderPercentBadge: (pct: number, showWarningIcon?: boolean) => React.ReactNode;
  onStartEdit: (delegateName: string, categoryName: string, field: 'monthlyTarget' | 'monthlySales', currentVal: number) => void;
  defaultLayoutMode?: 'cards' | 'table';
  supervisorTable?: {
    delegateName: string;
    isSupervisor?: boolean;
    rows: Array<{
      categoryName: string;
      monthlyTarget: number;
      monthlySales: number;
      remainingMonthly: number;
      dailyTarget: number;
      dailySales: number;
      dailyPct: number;
      monthlyPct: number;
    }>;
    totals: {
      totalMonthlyTarget: number;
      totalMonthlySales: number;
      totalRemainingMonthly: number;
      totalDailyTarget: number;
      totalDailySales: number;
      totalDailyPct: number;
      totalMonthlyPct: number;
    };
  };
  isRafatJamal?: boolean;
  isStrictAdmin?: boolean;
  headerTitle?: string;
  headerSubtitle?: string;
}

const DelegateTableView: React.FC<DelegateTableViewProps> = ({
  table,
  isDarkMode,
  isAdmin,
  remainingDays,
  renderPercentBadge,
  onStartEdit,
  defaultLayoutMode,
  supervisorTable,
  isRafatJamal,
  isStrictAdmin,
  headerTitle,
  headerSubtitle
}) => {
  const [layoutMode, setLayoutMode] = useState<'cards' | 'table'>(() => {
    if (defaultLayoutMode) return defaultLayoutMode;
    return isAdmin ? 'table' : 'cards';
  });
  const [sortOption, setSortOption] = useState<'default' | 'categories' | 'monthlyDesc' | 'salesDesc' | 'pctAsc' | 'alphabetical'>('default');

  const isDailyTargetAchieved = table.totals.totalDailyTarget <= 0 || table.totals.totalDailySales >= table.totals.totalDailyTarget;
  const remainingDailyTarget = Math.max(0, table.totals.totalDailyTarget - table.totals.totalDailySales);

  // Find the category with highest monthly achievement (المنتج الأعلى تحقيقاً)
  const highestMonthlyCategory = useMemo(() => {
    let bestName: string | null = null;
    let bestPct = -1;
    let bestSales = -1;
    for (const r of table.rows) {
      if (r.monthlyPct > 0 || r.monthlySales > 0) {
        if (r.monthlyPct > bestPct || (r.monthlyPct === bestPct && r.monthlySales > bestSales)) {
          bestName = r.categoryName;
          bestPct = r.monthlyPct;
          bestSales = r.monthlySales;
        }
      }
    }
    return bestName;
  }, [table.rows]);

  // Find the supervisor category with highest monthly achievement
  const highestSupervisorMonthlyCategory = useMemo(() => {
    if (!supervisorTable?.rows) return null;
    let bestName: string | null = null;
    let bestPct = -1;
    let bestSales = -1;
    for (const r of supervisorTable.rows) {
      if (r.monthlyPct > 0 || r.monthlySales > 0) {
        if (r.monthlyPct > bestPct || (r.monthlyPct === bestPct && r.monthlySales > bestSales)) {
          bestName = r.categoryName;
          bestPct = r.monthlyPct;
          bestSales = r.monthlySales;
        }
      }
    }
    return bestName;
  }, [supervisorTable?.rows]);

  // Sorted rows based on selected option:
  // DEFAULT: Sort from lowest to highest monthly ranking (من الأقل إلى الأعلى تصنيفاً شهرياً)
  const sortedRows = useMemo(() => {
    const rowsCopy = [...table.rows];
    if (sortOption === 'categories') {
      return rowsCopy;
    }
    if (sortOption === 'default') {
      return rowsCopy.sort((a, b) => {
        if (a.monthlyPct !== b.monthlyPct) return a.monthlyPct - b.monthlyPct;
        return a.monthlySales - b.monthlySales;
      });
    }
    if (sortOption === 'monthlyDesc') {
      return rowsCopy.sort((a, b) => b.monthlyPct - a.monthlyPct);
    }
    if (sortOption === 'alphabetical') {
      return rowsCopy.sort((a, b) =>
        getCategoryDisplayName(a.categoryName).localeCompare(getCategoryDisplayName(b.categoryName), 'ar')
      );
    }
    if (sortOption === 'salesDesc') {
      return rowsCopy.sort((a, b) => b.dailySales - a.dailySales);
    }
    if (sortOption === 'pctAsc') {
      return rowsCopy.sort((a, b) => a.dailyPct - b.dailyPct);
    }
    return rowsCopy;
  }, [table.rows, sortOption]);

  // Sorted supervisor rows based on selected option:
  // DEFAULT: Sort from lowest to highest monthly ranking (من الأقل إلى الأعلى تصنيفاً شهرياً)
  const sortedSupervisorRows = useMemo(() => {
    if (!supervisorTable) return [];
    const rowsCopy = [...supervisorTable.rows];
    if (sortOption === 'categories') {
      return rowsCopy;
    }
    if (sortOption === 'default') {
      return rowsCopy.sort((a, b) => {
        if (a.monthlyPct !== b.monthlyPct) return a.monthlyPct - b.monthlyPct;
        return a.monthlySales - b.monthlySales;
      });
    }
    if (sortOption === 'monthlyDesc') {
      return rowsCopy.sort((a, b) => b.monthlyPct - a.monthlyPct);
    }
    if (sortOption === 'alphabetical') {
      return rowsCopy.sort((a, b) =>
        getCategoryDisplayName(a.categoryName).localeCompare(getCategoryDisplayName(b.categoryName), 'ar')
      );
    }
    if (sortOption === 'salesDesc') {
      return rowsCopy.sort((a, b) => b.dailySales - a.dailySales);
    }
    if (sortOption === 'pctAsc') {
      return rowsCopy.sort((a, b) => a.dailyPct - b.dailyPct);
    }
    return rowsCopy;
  }, [supervisorTable, sortOption]);

  return (
    <div className={`overflow-hidden rounded-2xl border shadow-xl transition-all duration-500 ${
      isDarkMode ? 'bg-gradient-to-br from-[#0a1b4b] via-[#08153a] to-[#050c26] border-[#1e293b]' : 'bg-white border-slate-300'
    }`}>
      {/* Unified Card Header & Daily Status */}
      {(headerTitle || table.totals.totalDailyTarget > 0) && (
        <div className={`px-2.5 sm:px-4 py-1.5 sm:py-2 border-b flex items-center justify-between gap-2 ${
          headerTitle ? 'flex-wrap' : 'flex-nowrap'
        } ${
          table.isSupervisor
            ? isDarkMode ? 'bg-indigo-950/40 border-indigo-900/60' : 'bg-indigo-50/80 border-indigo-200'
            : table.totals.totalDailyTarget > 0 && !isDailyTargetAchieved
            ? isDarkMode ? 'bg-red-950/35 border-red-900/50' : 'bg-red-50/85 border-red-200/80'
            : isDarkMode ? 'bg-emerald-950/35 border-emerald-900/50' : 'bg-emerald-50/80 border-emerald-200/80'
        }`}>
          <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
            <div className={`w-5 h-5 sm:w-7 sm:h-7 rounded-md sm:rounded-lg flex items-center justify-center shrink-0 ${
              table.isSupervisor
                ? 'bg-indigo-600 text-white'
                : table.totals.totalDailyTarget > 0 && !isDailyTargetAchieved
                ? 'bg-red-600/15 text-red-600 dark:text-red-400'
                : 'bg-emerald-600/15 text-emerald-600 dark:text-emerald-400'
            }`}>
              {table.isSupervisor ? (
                <ShieldCheck className="w-3 h-3 sm:w-4 sm:h-4" />
              ) : (
                <User className="w-3 h-3 sm:w-4 sm:h-4" />
              )}
            </div>
            <div className="min-w-0">
              {headerTitle ? (
                <h3 className={`text-xs sm:text-base font-black truncate ${
                  table.isSupervisor
                    ? 'text-indigo-700 dark:text-indigo-300'
                    : 'text-slate-900 dark:text-white'
                }`}>
                  {headerTitle}
                </h3>
              ) : (
                <span className={`text-[11px] sm:text-sm font-black truncate block ${
                  !isDailyTargetAchieved
                    ? 'text-red-800 dark:text-red-300'
                    : 'text-emerald-800 dark:text-emerald-300'
                }`}>
                  {!isDailyTargetAchieved ? (
                    <>
                      <span className="sm:hidden">تنبيه: لم يحقق التاركت اليومي</span>
                      <span className="hidden sm:inline">تنبيه ({table.delegateName}): لم يتم تحقيق التاركت اليومي</span>
                    </>
                  ) : (
                    <>
                      <span className="sm:hidden">تم تحقيق التاركت اليومي</span>
                      <span className="hidden sm:inline">تم تحقيق التاركت اليومي ({table.delegateName})</span>
                    </>
                  )}
                </span>
              )}
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {headerSubtitle && (
              <span className="text-[10px] sm:text-xs font-black px-2 py-0.5 rounded-lg bg-indigo-100 dark:bg-indigo-950/70 text-indigo-800 dark:text-indigo-300 border border-indigo-300 dark:border-indigo-800">
                {headerSubtitle}
              </span>
            )}
            {table.totals.totalDailyTarget > 0 && (
              !isDailyTargetAchieved ? (
                <span className="inline-flex items-center gap-1 text-[10px] sm:text-xs font-black px-1.5 sm:px-2.5 py-0.5 rounded-lg bg-red-100 dark:bg-red-950/80 text-red-800 dark:text-red-300 border border-red-300 dark:border-red-800 shadow-2xs whitespace-nowrap">
                  <AlertTriangle className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-red-600 dark:text-red-400 shrink-0" />
                  <span className="sm:hidden tabular-nums">المتبقي {formatWithCommas(Math.round(remainingDailyTarget))} كغم</span>
                  <span className="hidden sm:inline tabular-nums">لم يحقق التاركت اليومي · المتبقي {formatWithCommas(Math.round(remainingDailyTarget))} كغم</span>
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 text-[10px] sm:text-xs font-black px-1.5 sm:px-2.5 py-0.5 rounded-lg bg-emerald-100 dark:bg-emerald-950/80 text-emerald-800 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-800 shadow-2xs whitespace-nowrap">
                  <CheckCircle2 className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  <span className="sm:hidden tabular-nums">{table.totals.totalDailyPct.toFixed(0)}%</span>
                  <span className="hidden sm:inline tabular-nums">حقق التاركت اليومي ({table.totals.totalDailyPct.toFixed(0)}%)</span>
                </span>
              )
            )}
          </div>
        </div>
      )}

      {/* View & Sort Toolbar */}
      <div className={`px-2 sm:px-4 py-1.5 border-b flex items-center justify-between gap-1.5 sm:gap-2 text-xs ${
        isDarkMode ? 'bg-slate-950/80 border-slate-800 text-slate-300' : 'bg-slate-100/90 border-slate-200 text-slate-700'
      }`}>
        <div className="flex items-center gap-2 shrink-0">
          <span className={`hidden sm:flex font-black text-[11px] items-center gap-1.5 shrink-0 ${isDarkMode ? 'text-slate-300' : 'text-slate-600'}`}>
            <SlidersHorizontal className="w-3.5 h-3.5 text-emerald-600" />
            <span>طريقة العرض:</span>
          </span>
          <div className={`inline-flex rounded-lg sm:rounded-xl p-0.5 border ${isDarkMode ? 'border-slate-700 bg-slate-800' : 'border-slate-300 bg-slate-200/70'}`}>
            <button
              onClick={() => setLayoutMode('table')}
              className={`px-2 sm:px-3 py-1 rounded-md sm:rounded-lg text-[10.5px] sm:text-xs font-black transition-all flex items-center gap-1 sm:gap-1.5 cursor-pointer whitespace-nowrap ${
                layoutMode === 'table'
                  ? 'bg-emerald-600 text-white shadow-xs'
                  : isDarkMode ? 'text-slate-400 hover:text-white' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <TableIcon className="w-3 h-3 sm:w-3.5 sm:h-3.5 shrink-0" />
              <span className="sm:hidden">الجدول</span>
              <span className="hidden sm:inline">الجدول الكلاسيكي</span>
            </button>
            <button
              onClick={() => setLayoutMode('cards')}
              className={`px-2 sm:px-3 py-1 rounded-md sm:rounded-lg text-[10.5px] sm:text-xs font-black transition-all flex items-center gap-1 sm:gap-1.5 cursor-pointer whitespace-nowrap ${
                layoutMode === 'cards'
                  ? 'bg-emerald-600 text-white shadow-xs'
                  : isDarkMode ? 'text-slate-400 hover:text-white' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <LayoutList className="w-3 h-3 sm:w-3.5 sm:h-3.5 shrink-0" />
              <span className="sm:hidden">القوائم</span>
              <span className="hidden sm:inline">تصميم القوائم</span>
            </button>
          </div>
        </div>

        <div className="flex items-center gap-1 sm:gap-2 min-w-0 flex-1 sm:flex-initial justify-end">
          <label className={`font-black text-[11px] flex items-center gap-1 shrink-0 ${isDarkMode ? 'text-slate-300' : 'text-slate-600'}`}>
            <ArrowUpDown className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
            <span className="hidden sm:inline">الترتيب:</span>
          </label>
          <select
            value={sortOption}
            onChange={(e) => setSortOption(e.target.value as any)}
            className={`w-full sm:w-auto max-w-[165px] sm:max-w-none sm:min-w-[175px] px-2 sm:px-3 py-1 rounded-lg sm:rounded-xl text-[10.5px] sm:text-xs font-bold border cursor-pointer truncate ${
              isDarkMode
                ? 'bg-[#050c26] border-slate-700 text-slate-200 focus:border-emerald-500'
                : 'bg-white border-slate-300 text-slate-800 focus:border-emerald-600'
            }`}
          >
            <option value="default">شهري (من الأقل)</option>
            <option value="categories">الترتيب القياسي للأصناف (15 صنف)</option>
            <option value="monthlyDesc">شهري (من الأعلى)</option>
            <option value="salesDesc">الأعلى مبيعات</option>
            <option value="pctAsc">الأقل إنجازاً</option>
            <option value="alphabetical">أبجدي (أ - ي)</option>
          </select>
        </div>
      </div>

      {layoutMode === 'cards' ? (
        /* REDESIGNED COMPACT ALIGNED ANALYTICS LEDGER CARDS */
        <div className={`p-1.5 sm:p-2.5 space-y-1.5 sm:space-y-2 transition-colors ${
          isDarkMode ? 'bg-slate-950/90' : 'bg-slate-200/75'
        }`}>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-1.5 sm:gap-2">
            {sortedRows.map((row) => {
              const hasSalesToday = row.dailySales > 0;
              const roundedMonthlyPct = row.monthlyTarget > 0 ? Math.round(row.monthlyPct) : 0;
              const roundedDailyPct = row.dailyTarget > 0 ? Math.round(row.dailyPct) : 0;
              const isAchieved = row.monthlyTarget > 0 && row.monthlySales >= row.monthlyTarget;
              const isMonthlyOver120 = row.monthlyTarget > 0 && row.monthlyPct >= 120;
              const isMonthly80 = row.monthlyTarget > 0 && !isAchieved && !isMonthlyOver120 && roundedMonthlyPct >= 80;
              const isMonthly70 = row.monthlyTarget > 0 && !isAchieved && !isMonthlyOver120 && !isMonthly80 && roundedMonthlyPct >= 70;
              const isDailyOver120 = row.dailyPct >= 120 || (row.dailyTarget > 0 && row.dailySales >= row.dailyTarget && row.dailyPct >= 100);
              const isDaily70 = row.dailyTarget > 0 && !isDailyOver120 && roundedDailyPct >= 70 && roundedDailyPct < 80;
              const hasFullCardGreen = isMonthlyOver120 || isAchieved || isMonthly80;

              return (
                <div
                  key={row.categoryName}
                  className={`rounded-xl border transition-all duration-200 shadow-xs overflow-hidden ${
                    isMonthlyOver120
                      ? isDarkMode
                        ? 'bg-emerald-950/80 border-emerald-500 text-emerald-50'
                        : 'bg-emerald-100/95 border-emerald-500 text-emerald-950'
                      : isAchieved
                      ? isDarkMode
                        ? 'bg-[#152e18] border-lime-500/80 text-white'
                        : 'bg-lime-100/90 border-lime-500 text-slate-900'
                      : isMonthly80
                      ? isDarkMode
                        ? 'bg-emerald-950/55 border-emerald-600/80 text-emerald-50'
                        : 'bg-emerald-50 border-emerald-400 text-emerald-950'
                      : isDarkMode
                      ? 'bg-slate-900 border-slate-700 text-slate-100'
                      : 'bg-white border-slate-300 text-slate-900'
                  }`}
                >
                  {/* Card Masthead: Category Title + Monthly Remaining / Achieved Status */}
                  <div className={`px-2 py-1 sm:px-3 sm:py-1.5 border-b flex flex-nowrap items-center justify-between gap-1.5 ${
                    hasFullCardGreen
                      ? isDarkMode ? 'border-white/15 bg-black/20' : 'border-black/15 bg-black/[0.04]'
                      : isDarkMode ? 'border-slate-700 bg-slate-800/75' : 'border-slate-300/80 bg-slate-100/90'
                  }`}>
                    <div className="flex items-center gap-1 min-w-0">
                      <h3 className={`font-black text-[11px] sm:text-sm leading-tight tracking-tight ${
                        isAchieved
                          ? isDarkMode ? 'text-lime-300' : 'text-slate-950'
                          : isMonthly80 || isMonthlyOver120
                          ? isDarkMode ? 'text-emerald-200' : 'text-emerald-950'
                          : isDarkMode ? 'text-white' : 'text-slate-900'
                      }`}>
                        {getCategoryDisplayName(row.categoryName)}
                      </h3>
                      {isAchieved && (
                        <span className="inline-flex items-center gap-0.5 bg-amber-400/90 text-slate-950 px-1 sm:px-1.5 py-0.2 rounded text-[8.5px] sm:text-[9px] font-black shrink-0 whitespace-nowrap">
                          <Crown className="w-2.5 h-2.5 shrink-0" />
                          <span className="tabular-nums">100%</span>
                        </span>
                      )}
                    </div>

                    <div className="shrink-0 text-left">
                      {row.remainingMonthly > 0 ? (
                        <span className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[9.5px] sm:text-[11px] leading-tight border whitespace-nowrap ${
                          hasFullCardGreen
                            ? isDarkMode
                              ? 'bg-emerald-900/60 border-emerald-500/40 text-emerald-100'
                              : 'bg-emerald-100/80 border-emerald-400/70 text-emerald-950'
                            : isDarkMode
                            ? 'bg-slate-900/80 border-slate-600/80 text-slate-200'
                            : 'bg-white border-slate-300 text-slate-800 shadow-2xs'
                        }`}>
                          <span className="font-bold opacity-85">المتبقي من التاركت الكلي:</span>
                          <span className="font-black tabular-nums">
                            {formatWithCommas(Math.round(row.remainingMonthly))} كغم
                          </span>
                        </span>
                      ) : row.monthlyTarget > 0 ? (
                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[9.5px] sm:text-[11px] font-black bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30 whitespace-nowrap">
                          تم تحقيق التاركت الكلي
                        </span>
                      ) : null}
                    </div>
                  </div>

                  {/* Micro Column Subheader */}
                  <div className={`grid grid-cols-12 items-center px-2.5 sm:px-3 py-0.5 text-[9px] sm:text-[9.5px] font-bold border-b ${
                    hasFullCardGreen
                      ? isDarkMode ? 'border-white/15 text-emerald-200/75' : 'border-black/15 text-emerald-900/70'
                      : isDarkMode ? 'border-slate-700/80 bg-slate-900/60 text-slate-400' : 'border-slate-200 bg-slate-50/80 text-slate-500'
                  }`}>
                    <span className="col-span-3 text-right">الفترة</span>
                    <span className="col-span-3 text-center">المبيعات</span>
                    <span className="col-span-3 text-center">الهدف</span>
                    <span className="col-span-3 text-left">الإنجاز</span>
                  </div>

                  {/* Daily Row */}
                  <div className={`px-2.5 sm:px-3 py-1 sm:py-1.5 grid grid-cols-12 items-center gap-1 border-b transition-colors ${
                    hasFullCardGreen
                      ? isDarkMode ? 'border-white/15' : 'border-black/15'
                      : isDailyOver120
                      ? isDarkMode ? 'border-slate-700/80 bg-emerald-950/45' : 'border-slate-200 bg-emerald-50/85'
                      : isDaily70
                      ? isDarkMode ? 'border-slate-700/80 bg-amber-950/35' : 'border-slate-200 bg-amber-50/85'
                      : isDarkMode ? 'border-slate-700/80' : 'border-slate-200'
                  }`}>
                    {/* Period Label */}
                    <div className="col-span-3 text-right flex items-center gap-1.5 min-w-0">
                      <span className={`w-1 h-3 rounded-full shrink-0 ${
                        isDailyOver120
                          ? 'bg-emerald-500'
                          : isDaily70
                          ? 'bg-amber-500'
                          : hasSalesToday
                          ? 'bg-sky-500'
                          : 'bg-slate-400 dark:bg-slate-600'
                      }`} />
                      <span className={`text-[11px] sm:text-xs font-extrabold truncate ${
                        !hasFullCardGreen && isDaily70
                          ? 'text-amber-900 dark:text-amber-200'
                          : hasFullCardGreen
                          ? isDarkMode ? 'text-emerald-100' : 'text-slate-900'
                          : 'text-slate-700 dark:text-slate-300'
                      }`}>
                        اليومي
                      </span>
                    </div>

                    {/* Daily Sales */}
                    <div className="col-span-3 text-center tabular-nums">
                      <span className={`text-xs sm:text-sm font-black ${
                        hasSalesToday
                          ? isDarkMode ? 'text-emerald-400' : 'text-emerald-700'
                          : isDarkMode ? 'text-slate-200' : 'text-slate-800'
                      }`}>
                        {formatWithCommas(Math.round(row.dailySales))}
                      </span>
                    </div>

                    {/* Daily Target */}
                    <div className="col-span-3 text-center tabular-nums">
                      <span className={`text-xs sm:text-sm font-bold ${
                        hasFullCardGreen
                          ? isDarkMode ? 'text-emerald-100/85' : 'text-slate-800'
                          : 'text-slate-600 dark:text-slate-300'
                      }`}>
                        {formatWithCommas(Math.round(row.dailyTarget))}
                      </span>
                    </div>

                    {/* Daily % + Progress Bar */}
                    <div className="col-span-3 flex flex-col items-end justify-center gap-0.5 min-w-0 tabular-nums">
                      <div className="flex items-center gap-1 justify-end leading-none">
                        {row.dailyPct >= 100 && (
                          <Check className="w-3 h-3 text-emerald-600 dark:text-emerald-400 shrink-0" />
                        )}
                        <span className={`text-[11px] sm:text-xs font-black ${
                          !hasFullCardGreen && isDaily70
                            ? 'text-amber-800 dark:text-amber-300'
                            : row.dailyPct < 75
                            ? 'text-red-600 dark:text-red-400'
                            : row.dailyPct >= 100
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-slate-800 dark:text-slate-200'
                        }`}>
                          {Math.round(row.dailyPct)}%
                        </span>
                      </div>
                      <div className="w-full max-w-[84px] sm:max-w-[110px] h-1 sm:h-1.5 bg-slate-200 dark:bg-slate-700/80 rounded-full overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all duration-300 ${
                            !hasFullCardGreen && isDaily70
                              ? 'bg-amber-500'
                              : row.dailyPct < 75
                              ? 'bg-red-500'
                              : isAchieved
                              ? 'bg-lime-600 dark:bg-lime-400'
                              : 'bg-emerald-500'
                          }`}
                          style={{ width: `${Math.min(100, Math.max(0, row.dailyPct))}%` }}
                        />
                      </div>
                    </div>
                  </div>

                  {/* Monthly Row */}
                  <div className={`px-2.5 sm:px-3 py-1 sm:py-1.5 grid grid-cols-12 items-center gap-1 transition-colors ${
                    isMonthly70
                      ? isDarkMode ? 'bg-amber-950/35' : 'bg-amber-50/85'
                      : ''
                  }`}>
                    {/* Period Label */}
                    <div className="col-span-3 text-right flex items-center gap-1.5 min-w-0">
                      <span className={`w-1 h-3 rounded-full shrink-0 ${
                        isAchieved
                          ? 'bg-lime-600 dark:bg-lime-400'
                          : isMonthly70
                          ? 'bg-amber-500'
                          : 'bg-emerald-500'
                      }`} />
                      <span className={`text-[11px] sm:text-xs font-black truncate ${
                        isMonthly70
                          ? 'text-amber-900 dark:text-amber-200'
                          : hasFullCardGreen
                          ? isDarkMode ? 'text-emerald-100' : 'text-slate-900'
                          : 'text-slate-700 dark:text-slate-200'
                      }`}>
                        الشهري
                      </span>
                    </div>

                    {/* Monthly Sales */}
                    <div className="col-span-3 text-center tabular-nums">
                      <span className={`text-xs sm:text-sm font-black whitespace-nowrap ${
                        isDarkMode ? 'text-white' : 'text-slate-900'
                      }`}>
                        {formatWithCommas(Math.round(row.monthlySales))} <span className="text-[9.5px] font-bold opacity-70">كغم</span>
                      </span>
                    </div>

                    {/* Monthly Target */}
                    <div className="col-span-3 text-center tabular-nums">
                      <span className={`text-xs sm:text-sm font-bold whitespace-nowrap ${
                        hasFullCardGreen
                          ? isDarkMode ? 'text-emerald-100/85' : 'text-slate-800'
                          : 'text-slate-600 dark:text-slate-300'
                      }`}>
                        {formatWithCommas(Math.round(row.monthlyTarget))} <span className="text-[9.5px] font-bold opacity-70">كغم</span>
                      </span>
                    </div>

                    {/* Monthly % + Progress Bar */}
                    <div className="col-span-3 flex flex-col items-end justify-center gap-0.5 min-w-0 tabular-nums">
                      <span className={`text-[11px] sm:text-xs font-black leading-none ${
                        isAchieved || isMonthly80 || isMonthlyOver120
                          ? 'text-emerald-800 dark:text-emerald-300'
                          : isMonthly70
                          ? 'text-amber-800 dark:text-amber-300'
                          : row.monthlyPct < 75
                          ? 'text-red-600 dark:text-red-400'
                          : 'text-slate-800 dark:text-slate-200'
                      }`}>
                        {row.monthlyPct.toFixed(0)}%
                      </span>
                      <div className="w-full max-w-[84px] sm:max-w-[110px] h-1 sm:h-1.5 bg-slate-200 dark:bg-slate-700/80 rounded-full overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all duration-300 ${
                            isAchieved
                              ? 'bg-lime-600 dark:bg-lime-400'
                              : isMonthly80 || isMonthlyOver120
                              ? 'bg-emerald-500 dark:bg-emerald-400'
                              : isMonthly70
                              ? 'bg-amber-500'
                              : row.monthlyPct < 75
                              ? 'bg-red-500'
                              : 'bg-emerald-500'
                          }`}
                          style={{ width: `${Math.min(100, Math.max(0, row.monthlyPct))}%` }}
                        />
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Unified Dark-Slate Grand Totals Summary Card */}
          <div className={`rounded-xl border overflow-hidden shadow-sm ${
            isDarkMode ? 'bg-slate-950 border-emerald-600/60 text-white' : 'bg-slate-900 border-slate-800 text-white'
          }`}>
            {/* Totals Header Strip */}
            <div className="px-2 sm:px-3.5 py-1.5 border-b border-slate-800 flex flex-nowrap items-center justify-between gap-1.5 bg-white/[0.03]">
              <div className="flex items-center gap-1 min-w-0">
                <Target className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-emerald-400 shrink-0" />
                <span className="font-black text-[10.5px] sm:text-sm leading-tight text-white">
                  المجموع الكلي لجميع الأصناف
                </span>
              </div>
              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-white/[0.08] border border-slate-700/80 text-[9.5px] sm:text-xs text-slate-200 whitespace-nowrap shrink-0">
                <span className="font-bold text-slate-300">المتبقي من التاركت الكلي:</span>
                <span className="font-black text-white tabular-nums">
                  {formatWithCommas(Math.round(table.totals.totalRemainingMonthly))} كغم
                </span>
              </span>
            </div>

            {/* Micro Column Header */}
            <div className="grid grid-cols-12 items-center px-2.5 sm:px-3.5 py-0.5 text-[9px] sm:text-[9.5px] font-bold text-slate-400 border-b border-slate-800/80">
              <span className="col-span-3 text-right">الفترة</span>
              <span className="col-span-3 text-center">المبيعات</span>
              <span className="col-span-3 text-center">الهدف</span>
              <span className="col-span-3 text-left">الإنجاز</span>
            </div>

            {/* Totals Daily Row */}
            <div className="px-2.5 sm:px-3.5 py-1.5 grid grid-cols-12 items-center gap-1 border-b border-slate-800/80">
              <div className="col-span-3 text-right flex items-center gap-1.5 min-w-0">
                <span className="w-1 h-3 rounded-full bg-emerald-400 shrink-0" />
                <span className="font-black text-slate-200 text-xs sm:text-sm">اليومي</span>
              </div>

              <div className="col-span-3 text-center tabular-nums">
                <span className="font-black text-emerald-400 text-xs sm:text-sm whitespace-nowrap">
                  {formatWithCommas(Math.round(table.totals.totalDailySales))} <span className="text-[9.5px] font-bold opacity-80">كغم</span>
                </span>
              </div>

              <div className="col-span-3 text-center tabular-nums">
                <span className="font-bold text-slate-300 text-xs sm:text-sm whitespace-nowrap">
                  {formatWithCommas(Math.round(table.totals.totalDailyTarget))} <span className="text-[9.5px] font-bold opacity-70">كغم</span>
                </span>
              </div>

              <div className="col-span-3 flex flex-col items-end justify-center gap-0.5 tabular-nums">
                <span className={`text-xs sm:text-sm font-black leading-none ${
                  table.totals.totalDailyPct < 75
                    ? 'text-rose-400'
                    : table.totals.totalDailyPct >= 100
                    ? 'text-emerald-400'
                    : 'text-white'
                }`}>
                  {Math.round(table.totals.totalDailyPct)}%
                </span>
                <div className="w-full max-w-[84px] sm:max-w-[140px] h-1 sm:h-1.5 bg-slate-800 rounded-full overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all duration-300 ${
                      table.totals.totalDailyPct < 75
                        ? 'bg-rose-500'
                        : 'bg-emerald-500'
                    }`}
                    style={{ width: `${Math.min(100, Math.max(0, table.totals.totalDailyPct))}%` }}
                  />
                </div>
              </div>
            </div>

            {/* Totals Monthly Row */}
            <div className="px-2.5 sm:px-3.5 py-1.5 grid grid-cols-12 items-center gap-1">
              <div className="col-span-3 text-right flex items-center gap-1.5 min-w-0">
                <span className="w-1 h-3 rounded-full bg-teal-400 shrink-0" />
                <span className="font-black text-slate-200 text-xs sm:text-sm">الشهري</span>
              </div>

              <div className="col-span-3 text-center tabular-nums">
                <span className="font-black text-white text-xs sm:text-sm whitespace-nowrap">
                  {formatWithCommas(Math.round(table.totals.totalMonthlySales))} <span className="text-[9.5px] font-bold opacity-70">كغم</span>
                </span>
              </div>

              <div className="col-span-3 text-center tabular-nums">
                <span className="font-bold text-slate-300 text-xs sm:text-sm whitespace-nowrap">
                  {formatWithCommas(Math.round(table.totals.totalMonthlyTarget))} <span className="text-[9.5px] font-bold opacity-70">كغم</span>
                </span>
              </div>

              <div className="col-span-3 flex flex-col items-end justify-center gap-0.5 tabular-nums">
                <span className={`text-xs sm:text-sm font-black leading-none ${
                  table.totals.totalMonthlyPct < 75
                    ? 'text-rose-400'
                    : table.totals.totalMonthlyPct >= 100
                    ? 'text-emerald-400'
                    : 'text-slate-200'
                }`}>
                  {table.totals.totalMonthlyPct.toFixed(0)}%
                </span>
                <div className="w-full max-w-[84px] sm:max-w-[140px] h-1 sm:h-1.5 bg-slate-800 rounded-full overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all duration-300 ${
                      table.totals.totalMonthlyPct < 75
                        ? 'bg-rose-400'
                        : 'bg-emerald-400'
                    }`}
                    style={{ width: `${Math.min(100, Math.max(0, table.totals.totalMonthlyPct))}%` }}
                  />
                </div>
              </div>
            </div>
          </div>
        </div>
      ) : (
        /* CLASSIC FULL DATA TABLE (Available via switcher) */
        <div className="space-y-5 p-1 sm:p-3">
          <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800 shadow-xs">
            <table className="w-full text-right border-collapse text-[9.5px] sm:text-xs">
            <thead>
              {/* Super Header: Grouping Daily & Monthly Sections */}
              <tr className={`border-b text-[9.5px] sm:text-xs font-black ${
                isDarkMode ? 'bg-slate-950 text-slate-200 border-slate-800' : 'bg-slate-100 text-slate-800 border-slate-200'
              }`}>
                <th rowSpan={2} className="hidden sm:table-cell p-2 text-center border-l border-slate-300 dark:border-slate-800 w-10">
                  ت
                </th>
                <th rowSpan={2} className={`sticky right-0 z-20 sm:static p-1.5 sm:px-3 border-l-2 min-w-[82px] max-w-[104px] sm:min-w-[170px] sm:max-w-none ${
                  isDarkMode ? 'bg-slate-950 border-slate-700' : 'bg-slate-100 border-slate-300'
                }`}>
                  الصنف
                </th>
                <th colSpan={3} className="p-1.5 sm:p-2 text-center border-l-2 border-emerald-500/40 dark:border-emerald-700/60 bg-emerald-500/12 text-emerald-800 dark:text-emerald-300 whitespace-nowrap">
                  <span className="sm:hidden">القسم اليومي</span>
                  <span className="hidden sm:inline">القسم اليومي (اليوم)</span>
                </th>
                <th colSpan={4} className="p-1.5 sm:p-2 text-center bg-teal-500/12 text-teal-800 dark:text-teal-300 whitespace-nowrap">
                  <span className="sm:hidden">القسم الشهري</span>
                  <span className="hidden sm:inline">القسم الشهري (تحميل إكسل)</span>
                </th>
              </tr>
              {/* Sub-Header: Columns */}
              <tr className={`border-b text-[9.5px] sm:text-[11px] font-black ${
                isDarkMode ? 'bg-slate-900 text-slate-300 border-slate-800' : 'bg-slate-50 text-slate-700 border-slate-200'
              }`}>
                {/* Daily Section */}
                <th className="px-1 py-1.5 sm:p-2 text-center border-l border-slate-200 dark:border-slate-800 whitespace-nowrap">
                  <span className="md:hidden">ت.ي</span>
                  <span className="hidden md:inline">التاركت اليومي</span>
                </th>
                <th className="px-1 py-1.5 sm:p-2 text-center border-l border-slate-200 dark:border-slate-800 whitespace-nowrap">
                  <span className="md:hidden">م.ي</span>
                  <span className="hidden md:inline">مبيعات اليوم</span>
                </th>
                <th className="px-1 py-1.5 sm:p-2 text-center border-l-2 border-emerald-500/35 dark:border-emerald-700/60 whitespace-nowrap">
                  <span className="md:hidden">ن.ي%</span>
                  <span className="hidden md:inline">نسبة اليوم %</span>
                </th>

                {/* Monthly Section */}
                <th className="px-1 py-1.5 sm:p-2 text-center border-l border-slate-200 dark:border-slate-800 whitespace-nowrap">
                  <span className="md:hidden">ت.ش</span>
                  <span className="hidden md:inline">التاركت الشهري</span>
                </th>
                <th className="px-1 py-1.5 sm:p-2 text-center border-l border-slate-200 dark:border-slate-800 whitespace-nowrap">
                  <span className="md:hidden">م.ش</span>
                  <span className="hidden md:inline">المبيعات الشهرية</span>
                </th>
                <th className="px-1 py-1.5 sm:p-2 text-center border-l border-slate-200 dark:border-slate-800 whitespace-nowrap">
                  <span className="md:hidden">متبقي</span>
                  <span className="hidden md:inline">المتبقي</span>
                </th>
                <th className="px-1 py-1.5 sm:p-2 text-center whitespace-nowrap">
                  <span className="md:hidden">ن.ش%</span>
                  <span className="hidden md:inline">نسبة الشهر %</span>
                </th>
              </tr>
            </thead>

            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {sortedRows.map((row, idx) => {
                const isEven = idx % 2 === 0;
                const hasSalesToday = row.dailySales > 0;
                const roundedMonthlyPct = row.monthlyTarget > 0 ? Math.round(row.monthlyPct) : 0;
                const roundedDailyPct = row.dailyTarget > 0 ? Math.round(row.dailyPct) : 0;
                const isHighestAchieved = row.monthlyTarget > 0 && row.monthlySales >= row.monthlyTarget;
                const isRowMonthlyOver120 = row.monthlyTarget > 0 && row.monthlyPct >= 120;
                const isRowMonthly80 = row.monthlyTarget > 0 && !isHighestAchieved && !isRowMonthlyOver120 && roundedMonthlyPct >= 80;
                const isRowMonthly70 = row.monthlyTarget > 0 && !isHighestAchieved && !isRowMonthlyOver120 && !isRowMonthly80 && roundedMonthlyPct >= 70;
                const isRowDailyOver120 = row.dailyPct >= 120 || (row.dailyTarget > 0 && row.dailySales >= row.dailyTarget && row.dailyPct >= 100);
                const isRowDaily70 = row.dailyTarget > 0 && !isRowDailyOver120 && roundedDailyPct >= 70 && roundedDailyPct < 80;
                const hasFullRowGreen = isRowMonthlyOver120 || isHighestAchieved || isRowMonthly80;
                const isDailyYellowCell = !hasFullRowGreen && isRowDaily70;
                const isMonthlyYellowCell = !hasFullRowGreen && isRowMonthly70;
                const dailyYellowBg = isDarkMode ? 'bg-yellow-950/45 text-yellow-100' : 'bg-yellow-100/90 text-yellow-950';
                const monthlyYellowBg = isDarkMode ? 'bg-yellow-950/45 text-yellow-100' : 'bg-yellow-100/90 text-yellow-950';
                const stickyCategoryBg = isRowMonthlyOver120
                  ? isDarkMode ? 'bg-[#0b3313]' : 'bg-emerald-200'
                  : isHighestAchieved
                  ? isDarkMode ? 'bg-[#063621]' : 'bg-emerald-100'
                  : isRowMonthly80
                  ? isDarkMode ? 'bg-[#072b1c]' : 'bg-emerald-100'
                  : isEven
                  ? isDarkMode ? 'bg-[#0b1635]' : 'bg-white'
                  : isDarkMode ? 'bg-[#0f1d42]' : 'bg-slate-50';

                return (
                  <tr
                    key={row.categoryName}
                    className={`transition-colors font-bold ${
                      isRowMonthlyOver120
                        ? isDarkMode
                          ? 'bg-[#0b3313] text-emerald-100 font-black ring-2 ring-emerald-500'
                          : 'bg-emerald-200/95 text-emerald-950 font-black ring-2 ring-emerald-700'
                        : isHighestAchieved
                        ? isDarkMode
                          ? 'bg-emerald-950/80 text-emerald-100 ring-1 ring-inset ring-emerald-500/50'
                          : 'bg-emerald-100/90 text-emerald-950 ring-1 ring-inset ring-emerald-500/50'
                        : isRowMonthly80
                        ? isDarkMode
                          ? 'bg-emerald-950/60 text-emerald-100 ring-1 ring-inset ring-emerald-500/40'
                          : 'bg-emerald-100/80 text-emerald-950 ring-1 ring-inset ring-emerald-400/60'
                        : isEven
                        ? isDarkMode ? 'bg-slate-900/40 hover:bg-slate-800/60' : 'bg-white hover:bg-slate-50/90'
                        : isDarkMode ? 'bg-slate-900/80 hover:bg-slate-800/70' : 'bg-slate-50/70 hover:bg-slate-100/70'
                    }`}
                  >
                    {/* Index */}
                    <td className="hidden sm:table-cell p-2 text-center font-bold text-slate-400 border-l border-slate-200 dark:border-slate-800 text-[11px] tabular-nums">
                      {idx + 1}
                    </td>

                    <td className={`sticky right-0 z-10 sm:static px-1.5 py-1.5 sm:px-3 sm:py-2 font-black border-l-2 min-w-[82px] max-w-[104px] sm:min-w-[170px] sm:max-w-none leading-tight ${stickyCategoryBg} ${
                      isDarkMode ? 'text-white border-slate-700' : 'text-slate-900 border-slate-200'
                    }`}>
                      <div className="flex items-center gap-1 sm:gap-1.5 flex-wrap">
                        <span className={`text-[10px] sm:text-xs ${
                          isHighestAchieved || isRowMonthly80
                            ? (isDarkMode ? 'text-emerald-300 font-black' : 'text-emerald-950 font-black')
                            : (isDarkMode ? 'text-white' : 'text-slate-900')
                        }`}>
                          <span className={isDarkMode ? 'text-white font-black' : ''}>
                            {getCategoryDisplayName(row.categoryName)}
                          </span>
                        </span>
                        {isHighestAchieved && (
                          <span className="inline-flex items-center gap-0.5 sm:gap-1 px-1 sm:px-1.5 py-0.5 rounded text-[8.5px] sm:text-[10px] font-black bg-emerald-600 text-white shrink-0 shadow-xs">
                            <Sparkles className="w-2 h-2 sm:w-2.5 sm:h-2.5 text-amber-300" />
                            <span>تم التحقيق 🎯</span>
                          </span>
                        )}
                      </div>
                    </td>

                    {/* Daily Target */}
                    <td className={`px-1 py-1.5 sm:p-2 text-center font-bold border-l border-slate-200 dark:border-slate-800 text-[9.5px] sm:text-xs tabular-nums whitespace-nowrap ${
                      !hasFullRowGreen && isRowDailyOver120
                        ? isDarkMode ? 'bg-emerald-950/90 text-emerald-200' : 'bg-emerald-100/90 text-emerald-950'
                        : isDailyYellowCell
                        ? dailyYellowBg
                        : 'text-slate-700 dark:text-slate-300'
                    }`}>
                      {row.dailyTarget > 0 ? formatWithCommas(Math.round(row.dailyTarget)) : '0'}
                    </td>

                    {/* Daily Sales */}
                    <td className={`px-1 py-1.5 sm:p-2 text-center font-black border-l border-slate-200 dark:border-slate-800 text-[9.5px] sm:text-xs tabular-nums whitespace-nowrap ${
                      !hasFullRowGreen && isRowDailyOver120
                        ? isDarkMode ? 'bg-emerald-950/90 text-emerald-200' : 'bg-emerald-100/90 text-emerald-950'
                        : isDailyYellowCell
                        ? `${dailyYellowBg} ${hasSalesToday ? (isDarkMode ? 'text-emerald-300' : 'text-emerald-800') : ''}`
                        : hasSalesToday ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-400'
                    }`}>
                      {hasSalesToday ? formatWithCommas(Math.round(row.dailySales)) : '0'}
                    </td>

                    {/* Daily % */}
                    <td className={`px-0.5 py-1.5 sm:p-2 text-center border-l-2 border-emerald-500/25 dark:border-emerald-700/50 whitespace-nowrap ${
                      !hasFullRowGreen && isRowDailyOver120
                        ? isDarkMode ? 'bg-emerald-950/90' : 'bg-emerald-100/90'
                        : isDailyYellowCell
                        ? dailyYellowBg
                        : ''
                    }`}>
                      <div className="flex justify-center max-sm:[&_span]:px-1 max-sm:[&_span]:py-0 max-sm:[&_span]:text-[8.5px] max-sm:[&_span]:gap-0.5 max-sm:[&_svg]:w-2.5 max-sm:[&_svg]:h-2.5">
                        {renderPercentBadge(row.dailyPct, false)}
                      </div>
                    </td>

                    {/* Monthly Target */}
                    <td className={`px-1 py-1.5 sm:p-2 text-center font-bold border-l border-slate-200 dark:border-slate-800 text-[9.5px] sm:text-xs tabular-nums whitespace-nowrap ${
                      isMonthlyYellowCell
                        ? monthlyYellowBg
                        : 'text-slate-800 dark:text-slate-200'
                    }`}>
                      {row.monthlyTarget > 0 ? formatWithCommas(Math.round(row.monthlyTarget)) : '0'}
                    </td>

                    {/* Monthly Sales */}
                    <td className={`px-1 py-1.5 sm:p-2 text-center font-bold border-l border-slate-200 dark:border-slate-800 text-[9.5px] sm:text-xs tabular-nums whitespace-nowrap ${
                      isMonthlyYellowCell
                        ? monthlyYellowBg
                        : 'text-slate-800 dark:text-slate-200'
                    }`}>
                      {row.monthlySales > 0 ? formatWithCommas(Math.round(row.monthlySales)) : '0'}
                    </td>

                    {/* Remaining Target */}
                    <td className={`px-1 py-1.5 sm:p-2 text-center font-black border-l border-slate-200 dark:border-slate-800 text-[9.5px] sm:text-xs tabular-nums whitespace-nowrap ${
                      isMonthlyYellowCell
                        ? (isDarkMode ? 'bg-yellow-950/45 text-amber-300' : 'bg-yellow-100/90 text-amber-800')
                        : 'text-amber-700 dark:text-amber-400'
                    }`}>
                      {row.remainingMonthly > 0 ? formatWithCommas(Math.round(row.remainingMonthly)) : '0'}
                    </td>

                    {/* Monthly % */}
                    <td className={`px-0.5 py-1.5 sm:p-2 text-center whitespace-nowrap ${
                      isMonthlyYellowCell ? monthlyYellowBg : ''
                    }`}>
                      <div className="flex justify-center max-sm:[&_span]:px-1 max-sm:[&_span]:py-0 max-sm:[&_span]:text-[8.5px] max-sm:[&_span]:gap-0.5 max-sm:[&_svg]:w-2.5 max-sm:[&_svg]:h-2.5">
                        {renderPercentBadge(row.monthlyPct)}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>

            {/* TOTALS SUMMARY ROW */}
            <tfoot>
              <tr className={`border-t-2 font-black text-[9.5px] sm:text-xs tabular-nums ${
                isDarkMode
                  ? 'bg-gradient-to-r from-emerald-950 via-slate-950 to-slate-950 text-white border-emerald-600'
                  : 'bg-gradient-to-r from-emerald-100 via-slate-100 to-slate-200 text-slate-950 border-emerald-500'
              }`}>
                <td colSpan={1} className={`sm:hidden sticky right-0 z-10 p-1.5 text-center border-l-2 font-black ${
                  isDarkMode ? 'bg-emerald-950 border-slate-700' : 'bg-emerald-100 border-slate-300'
                }`}>
                  <div className="flex items-center justify-center gap-1 leading-tight">
                    <Target className="w-3 h-3 text-emerald-500 shrink-0" />
                    <span>المجموع</span>
                  </div>
                </td>
                <td colSpan={2} className="hidden sm:table-cell p-2.5 text-center border-l-2 border-slate-300 dark:border-slate-700 font-black">
                  <div className="flex items-center justify-center gap-1.5">
                    <Target className="w-4 h-4 text-emerald-500 shrink-0" />
                    <span>المجموع الكلي</span>
                  </div>
                </td>

                {/* Total Daily Target */}
                <td className="px-1 py-1.5 sm:p-2.5 text-center border-l border-slate-300 dark:border-slate-800 text-emerald-700 dark:text-emerald-300 font-black sm:whitespace-nowrap leading-tight">
                  <span>{formatWithCommas(Math.round(table.totals.totalDailyTarget))}</span>
                  <span className="block sm:inline text-[8px] sm:text-xs font-bold opacity-80"> كغم</span>
                </td>

                {/* Total Daily Sales */}
                <td className="px-1 py-1.5 sm:p-2.5 text-center border-l border-slate-300 dark:border-slate-800 text-teal-700 dark:text-teal-300 font-black sm:whitespace-nowrap leading-tight">
                  <span>{formatWithCommas(Math.round(table.totals.totalDailySales))}</span>
                  <span className="block sm:inline text-[8px] sm:text-xs font-bold opacity-80"> كغم</span>
                </td>

                {/* Total Daily % - Highlight red if <75%, green if >120% with warning if target missed */}
                <td className={`px-0.5 py-1.5 sm:p-2.5 text-center border-l-2 border-emerald-500/35 dark:border-emerald-700/60 transition-colors ${
                  table.totals.totalDailyPct < 75
                    ? isDarkMode ? 'bg-red-950/40' : 'bg-red-100/70'
                    : table.totals.totalDailyPct > 120
                    ? isDarkMode ? 'bg-emerald-950/40' : 'bg-emerald-100/70'
                    : ''
                }`}>
                  <div className="flex items-center justify-center gap-0.5 sm:gap-1 max-sm:[&_span]:px-1 max-sm:[&_span]:py-0 max-sm:[&_span]:text-[8.5px] max-sm:[&_span]:gap-0.5 max-sm:[&_svg]:w-2.5 max-sm:[&_svg]:h-2.5">
                    {renderPercentBadge(table.totals.totalDailyPct, false)}
                  </div>
                </td>

                {/* Total Monthly Target */}
                <td className="px-1 py-1.5 sm:p-2.5 text-center border-l border-slate-300 dark:border-slate-800 font-black sm:whitespace-nowrap leading-tight">
                  <span>{formatWithCommas(Math.round(table.totals.totalMonthlyTarget))}</span>
                  <span className="block sm:inline text-[8px] sm:text-xs font-bold opacity-80"> كغم</span>
                </td>

                {/* Total Monthly Sales */}
                <td className="px-1 py-1.5 sm:p-2.5 text-center border-l border-slate-300 dark:border-slate-800 font-black sm:whitespace-nowrap leading-tight">
                  <span>{formatWithCommas(Math.round(table.totals.totalMonthlySales))}</span>
                  <span className="block sm:inline text-[8px] sm:text-xs font-bold opacity-80"> كغم</span>
                </td>

                {/* Total Remaining */}
                <td className="px-1 py-1.5 sm:p-2.5 text-center border-l border-slate-300 dark:border-slate-800 text-amber-700 dark:text-amber-400 font-black sm:whitespace-nowrap leading-tight">
                  <span>{formatWithCommas(Math.round(table.totals.totalRemainingMonthly))}</span>
                  <span className="block sm:inline text-[8px] sm:text-xs font-bold opacity-80"> كغم</span>
                </td>

                {/* Total Monthly % - Highlight red if <75%, green if >120% */}
                <td className={`px-0.5 py-1.5 sm:p-2.5 text-center transition-colors ${
                  table.totals.totalMonthlyPct < 75
                    ? isDarkMode ? 'bg-red-950/40' : 'bg-red-100/70'
                    : table.totals.totalMonthlyPct > 120
                    ? isDarkMode ? 'bg-emerald-950/40' : 'bg-emerald-100/70'
                    : ''
                }`}>
                  <div className="flex justify-center max-sm:[&_span]:px-1 max-sm:[&_span]:py-0 max-sm:[&_span]:text-[8.5px] max-sm:[&_span]:gap-0.5 max-sm:[&_svg]:w-2.5 max-sm:[&_svg]:h-2.5">
                    {renderPercentBadge(table.totals.totalMonthlyPct)}
                  </div>
                </td>
              </tr>
            </tfoot>
          </table>
        </div>

        {/* Supervisor Table: Aggregates daily & monthly sales and targets across all delegates (Strict Admin Only) */}
        {isStrictAdmin && supervisorTable && !table.isSupervisor && (
          <div className="pt-4 sm:pt-6 border-t-2 border-dashed border-indigo-400/50 space-y-2.5 sm:space-y-3">
            <div className="flex items-center justify-between flex-wrap gap-2 px-1">
              <div className="flex items-center gap-2 sm:gap-2.5">
                <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl bg-gradient-to-tr from-indigo-600 via-indigo-700 to-emerald-600 text-white flex items-center justify-center font-black shadow-md shrink-0">
                  <ShieldCheck className="w-4 h-4 sm:w-5 sm:h-5 text-amber-300" />
                </div>
                <div>
                  <h4 className="text-xs sm:text-sm font-black text-slate-900 dark:text-slate-100 flex items-center gap-1.5 sm:gap-2 flex-wrap">
                    <span>جدول تاركت المشرف</span>
                    <span className="px-2 py-0.5 rounded-full text-[9.5px] sm:text-[10px] font-black bg-indigo-100 dark:bg-indigo-950/80 text-indigo-800 dark:text-indigo-300 border border-indigo-300 dark:border-indigo-800">
                      تاركت المشرف العام
                    </span>
                  </h4>
                  <p className="text-[10px] sm:text-[11px] text-slate-500 dark:text-slate-400">
                    يجمع مبيعات وتاركت اليومي والشهري لكافة المندوبين لكل صنف على حدة
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2 text-[11px] sm:text-xs font-black bg-indigo-50/80 dark:bg-indigo-950/50 px-2.5 sm:px-3 py-1 sm:py-1.5 rounded-xl border border-indigo-200 dark:border-indigo-800">
                <span className="text-slate-600 dark:text-slate-300">نسبة إنجاز المشرف اليومية:</span>
                {renderPercentBadge(supervisorTable.totals.totalDailyPct, false)}
              </div>
            </div>

            {/* The supervisor classic table */}
            <div className="overflow-x-auto rounded-xl border-2 border-indigo-500/40 dark:border-indigo-800 shadow-md">
              <table className="w-full text-right border-collapse text-[9.5px] sm:text-xs">
                <thead>
                  <tr className={`border-b text-[9.5px] sm:text-[11px] font-black ${
                    isDarkMode ? 'bg-[#0a1b4b] text-indigo-100 border-[#1e293b]' : 'bg-indigo-100 text-indigo-950 border-indigo-300'
                  }`}>
                    <th rowSpan={2} className="hidden sm:table-cell p-2.5 text-center border-l border-indigo-200 dark:border-indigo-900 w-10">
                      ت
                    </th>
                    <th rowSpan={2} className={`sticky right-0 z-20 sm:static p-1.5 sm:p-3 border-l-2 min-w-[82px] max-w-[104px] sm:min-w-[170px] sm:max-w-none ${
                      isDarkMode ? 'bg-[#0a1b4b] border-indigo-800' : 'bg-indigo-100 border-indigo-300'
                    }`}>
                      <span className="sm:hidden">الصنف</span>
                      <span className="hidden sm:inline">الصنف (15 صنف - تاركت المشرف)</span>
                    </th>
                    <th colSpan={3} className="p-1.5 sm:p-2 text-center border-l-2 border-indigo-300 dark:border-indigo-800 bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 whitespace-nowrap">
                      <span className="sm:hidden">القسم اليومي</span>
                      <span className="hidden sm:inline">القسم اليومي (إجمالي مبيعات وتاركت المندوبين)</span>
                    </th>
                    <th colSpan={4} className="p-1.5 sm:p-2 text-center bg-teal-500/15 text-teal-800 dark:text-teal-300 whitespace-nowrap">
                      <span className="sm:hidden">القسم الشهري</span>
                      <span className="hidden sm:inline">القسم الشهري (إجمالي مبيعات وتاركت المندوبين)</span>
                    </th>
                  </tr>
                  <tr className={`border-b text-[9.5px] sm:text-[11px] font-black ${
                    isDarkMode ? 'bg-[#08153a] text-slate-300 border-[#1e293b]' : 'bg-indigo-50 text-slate-700 border-indigo-200'
                  }`}>
                    <th className="px-1 py-1.5 sm:p-2.5 text-center border-l border-indigo-200 dark:border-indigo-900 whitespace-nowrap">
                      <span className="md:hidden">ت.ي</span>
                      <span className="hidden md:inline">التاركت اليومي</span>
                    </th>
                    <th className="px-1 py-1.5 sm:p-2.5 text-center border-l border-indigo-200 dark:border-indigo-900 whitespace-nowrap">
                      <span className="md:hidden">م.ي</span>
                      <span className="hidden md:inline">مبيعات اليوم</span>
                    </th>
                    <th className="px-1 py-1.5 sm:p-2.5 text-center border-l-2 border-indigo-300 dark:border-indigo-800 whitespace-nowrap">
                      <span className="md:hidden">ن.ي%</span>
                      <span className="hidden md:inline">نسبة اليوم %</span>
                    </th>
                    <th className="px-1 py-1.5 sm:p-2.5 text-center border-l border-indigo-200 dark:border-indigo-900 whitespace-nowrap">
                      <span className="md:hidden">ت.ش</span>
                      <span className="hidden md:inline">التاركت الشهري</span>
                    </th>
                    <th className="px-1 py-1.5 sm:p-2.5 text-center border-l border-indigo-200 dark:border-indigo-900 whitespace-nowrap">
                      <span className="md:hidden">م.ش</span>
                      <span className="hidden md:inline">المبيعات الشهرية</span>
                    </th>
                    <th className="px-1 py-1.5 sm:p-2.5 text-center border-l border-indigo-200 dark:border-indigo-900 whitespace-nowrap">
                      <span className="md:hidden">متبقي</span>
                      <span className="hidden md:inline">المتبقي</span>
                    </th>
                    <th className="px-1 py-1.5 sm:p-2.5 text-center whitespace-nowrap">
                      <span className="md:hidden">ن.ش%</span>
                      <span className="hidden md:inline">نسبة الشهر %</span>
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-indigo-100 dark:divide-indigo-950">
                  {sortedSupervisorRows.map((row, idx) => {
                    const isEven = idx % 2 === 0;
                    const hasSalesToday = row.dailySales > 0;
                    const roundedMonthlyPct = row.monthlyTarget > 0 ? Math.round(row.monthlyPct) : 0;
                    const roundedDailyPct = row.dailyTarget > 0 ? Math.round(row.dailyPct) : 0;
                    const isHighestAchieved = row.monthlyTarget > 0 && row.monthlySales >= row.monthlyTarget;
                    const isSupMonthly80 = row.monthlyTarget > 0 && !isHighestAchieved && roundedMonthlyPct >= 80;
                    const isSupMonthly70 = row.monthlyTarget > 0 && !isHighestAchieved && !isSupMonthly80 && roundedMonthlyPct >= 70;
                    const isSupDaily70 = row.dailyTarget > 0 && roundedDailyPct >= 70 && roundedDailyPct < 80;
                    const hasFullSupGreen = isHighestAchieved || isSupMonthly80;
                    const isSupDailyYellowCell = !hasFullSupGreen && isSupDaily70;
                    const isSupMonthlyYellowCell = !hasFullSupGreen && isSupMonthly70;
                    const supYellowBg = isDarkMode ? 'bg-yellow-950/45 text-yellow-100' : 'bg-yellow-100/90 text-yellow-950';
                    const stickySupBg = isHighestAchieved
                      ? isDarkMode ? 'bg-[#063621]' : 'bg-emerald-100'
                      : isSupMonthly80
                      ? isDarkMode ? 'bg-[#072b1c]' : 'bg-emerald-100'
                      : isEven
                      ? isDarkMode ? 'bg-[#0b1635]' : 'bg-white'
                      : isDarkMode ? 'bg-[#0f1d42]' : 'bg-indigo-50';

                    return (
                      <tr
                        key={`sup_${row.categoryName}`}
                        className={`transition-colors font-bold ${
                          isHighestAchieved
                            ? isDarkMode
                              ? 'bg-emerald-950/80 text-emerald-100 ring-1 ring-inset ring-emerald-500/50'
                              : 'bg-emerald-100/90 text-emerald-950 ring-1 ring-inset ring-emerald-500/50'
                            : isSupMonthly80
                            ? isDarkMode
                              ? 'bg-emerald-950/60 text-emerald-100 ring-1 ring-inset ring-emerald-500/40'
                              : 'bg-emerald-100/80 text-emerald-950 ring-1 ring-inset ring-emerald-400/60'
                            : isEven
                            ? isDarkMode ? 'bg-slate-900/40' : 'bg-white'
                            : isDarkMode ? 'bg-slate-900/80' : 'bg-indigo-50/30'
                        }`}
                      >
                        <td className="hidden sm:table-cell p-2.5 text-center font-bold text-slate-400 border-l border-indigo-100 dark:border-indigo-950 text-[11px] tabular-nums">
                          {idx + 1}
                        </td>
                        <td className={`sticky right-0 z-10 sm:static px-1.5 py-1.5 sm:p-2.5 font-black border-l-2 min-w-[82px] max-w-[104px] sm:min-w-[170px] sm:max-w-none leading-tight ${stickySupBg} ${
                          isDarkMode ? 'text-white border-indigo-900' : 'text-slate-900 border-indigo-200'
                        }`}>
                          <div className="flex items-center gap-1 sm:gap-2 flex-wrap">
                            <span className={`text-[10px] sm:text-[13px] ${
                              isHighestAchieved || isSupMonthly80
                                ? (isDarkMode ? 'text-emerald-300 font-black' : 'text-emerald-950 font-black')
                                : (isDarkMode ? 'text-white font-black' : 'text-slate-900')
                            }`}>
                              {getCategoryDisplayName(row.categoryName)}
                            </span>
                            {isHighestAchieved && (
                              <span className="inline-flex items-center gap-0.5 sm:gap-1 px-1 sm:px-1.5 py-0.5 rounded text-[8.5px] sm:text-[10px] font-black bg-emerald-600 text-white shrink-0 shadow-xs">
                                <Sparkles className="w-2 h-2 sm:w-2.5 sm:h-2.5 text-amber-300" />
                                <span>تم التحقيق 🎯</span>
                              </span>
                            )}
                          </div>
                        </td>
                        <td className={`px-1 py-1.5 sm:p-2.5 text-center font-black border-l border-indigo-100 dark:border-indigo-950 tabular-nums whitespace-nowrap ${
                          isSupDailyYellowCell ? supYellowBg : 'text-slate-700 dark:text-slate-300'
                        }`}>
                          <span className="text-[9.5px] sm:text-xs">
                            {row.dailyTarget > 0 ? (
                              <>
                                {formatWithCommas(Math.round(row.dailyTarget))}
                                <span className="hidden sm:inline"> كغم</span>
                              </>
                            ) : '0'}
                          </span>
                        </td>
                        <td className={`px-1 py-1.5 sm:p-2.5 text-center font-black border-l border-indigo-100 dark:border-indigo-950 tabular-nums whitespace-nowrap ${
                          isSupDailyYellowCell
                            ? `${supYellowBg} ${hasSalesToday ? (isDarkMode ? 'text-emerald-300' : 'text-emerald-800') : ''}`
                            : hasSalesToday ? 'text-emerald-600 dark:text-emerald-400 font-black' : 'text-slate-400 dark:text-slate-500'
                        }`}>
                          <div className="flex items-center justify-center gap-0.5 sm:gap-1">
                            <span className="text-[9.5px] sm:text-xs">
                              {hasSalesToday ? (
                                <>
                                  {formatWithCommas(Math.round(row.dailySales))}
                                  <span className="hidden sm:inline"> كغم</span>
                                </>
                              ) : '0'}
                            </span>
                          </div>
                        </td>
                        <td className={`px-0.5 py-1.5 sm:p-2.5 text-center border-l-2 border-indigo-300 dark:border-indigo-800 transition-colors whitespace-nowrap ${
                          isSupDailyYellowCell
                            ? supYellowBg
                            : row.dailyPct < 75
                            ? isDarkMode ? 'bg-red-950/30' : 'bg-red-50/70'
                            : row.dailyPct > 120
                            ? isDarkMode ? 'bg-emerald-950/30' : 'bg-emerald-50/70'
                            : ''
                        }`}>
                          <div className="flex justify-center max-sm:[&_span]:px-1 max-sm:[&_span]:py-0 max-sm:[&_span]:text-[8.5px] max-sm:[&_span]:gap-0.5 max-sm:[&_svg]:w-2.5 max-sm:[&_svg]:h-2.5">
                            {renderPercentBadge(row.dailyPct, false)}
                          </div>
                        </td>
                        <td className={`px-1 py-1.5 sm:p-2.5 text-center font-black border-l border-indigo-100 dark:border-indigo-950 text-[9.5px] sm:text-xs tabular-nums whitespace-nowrap ${
                          isSupMonthlyYellowCell ? supYellowBg : 'text-slate-800 dark:text-slate-200'
                        }`}>
                          <span>
                            {row.monthlyTarget > 0 ? (
                              <>
                                {formatWithCommas(Math.round(row.monthlyTarget))}
                                <span className="hidden sm:inline"> كغم</span>
                              </>
                            ) : '0'}
                          </span>
                        </td>
                        <td className={`px-1 py-1.5 sm:p-2.5 text-center font-black border-l border-indigo-100 dark:border-indigo-950 text-[9.5px] sm:text-xs tabular-nums whitespace-nowrap ${
                          isSupMonthlyYellowCell ? supYellowBg : 'text-slate-800 dark:text-slate-200'
                        }`}>
                          <span>
                            {row.monthlySales > 0 ? (
                              <>
                                {formatWithCommas(Math.round(row.monthlySales))}
                                <span className="hidden sm:inline"> كغم</span>
                              </>
                            ) : '0'}
                          </span>
                        </td>
                        <td className={`px-1 py-1.5 sm:p-2.5 text-center font-black border-l border-indigo-100 dark:border-indigo-950 text-[9.5px] sm:text-xs tabular-nums whitespace-nowrap ${
                          isSupMonthlyYellowCell
                            ? (isDarkMode ? 'bg-yellow-950/45 text-amber-300' : 'bg-yellow-100/90 text-amber-800')
                            : 'text-amber-700 dark:text-amber-400'
                        }`}>
                          <span>
                            {row.remainingMonthly > 0 ? (
                              <>
                                {formatWithCommas(Math.round(row.remainingMonthly))}
                                <span className="hidden sm:inline"> كغم</span>
                              </>
                            ) : '0'}
                          </span>
                        </td>
                        <td className={`px-0.5 py-1.5 sm:p-2.5 text-center transition-colors whitespace-nowrap ${
                          isSupMonthlyYellowCell
                            ? supYellowBg
                            : row.monthlyPct < 75
                            ? isDarkMode ? 'bg-red-950/30' : 'bg-red-50/70'
                            : row.monthlyPct > 120
                            ? isDarkMode ? 'bg-emerald-950/30' : 'bg-emerald-50/70'
                            : ''
                        }`}>
                          <div className="flex justify-center max-sm:[&_span]:px-1 max-sm:[&_span]:py-0 max-sm:[&_span]:text-[8.5px] max-sm:[&_span]:gap-0.5 max-sm:[&_svg]:w-2.5 max-sm:[&_svg]:h-2.5">
                            {renderPercentBadge(row.monthlyPct)}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr className={`border-t-2 font-black text-[9.5px] sm:text-[13px] tabular-nums ${
                    isDarkMode
                      ? 'bg-gradient-to-r from-indigo-950 via-slate-950 to-emerald-950 text-white border-indigo-500'
                      : 'bg-gradient-to-r from-indigo-100 via-slate-100 to-emerald-100 text-slate-950 border-indigo-500'
                  }`}>
                    <td colSpan={1} className={`sm:hidden sticky right-0 z-10 p-1.5 text-center border-l-2 font-black ${
                      isDarkMode ? 'bg-indigo-950 border-indigo-800' : 'bg-indigo-100 border-indigo-300'
                    }`}>
                      <div className="flex items-center justify-center gap-1 leading-tight">
                        <ShieldCheck className="w-3 h-3 text-indigo-500 shrink-0" />
                        <span>إجمالي المشرف</span>
                      </div>
                    </td>
                    <td colSpan={2} className="hidden sm:table-cell p-3 text-center border-l border-indigo-200 dark:border-indigo-900 font-black">
                      <div className="flex items-center justify-center gap-2">
                        <ShieldCheck className="w-4 h-4 text-indigo-500" />
                        <span>إجمالي تاركت المشرف العام</span>
                      </div>
                    </td>
                    <td className="px-1 py-1.5 sm:p-3 text-center border-l border-indigo-200 dark:border-indigo-900 text-emerald-700 dark:text-emerald-300 font-black leading-tight sm:whitespace-nowrap">
                      <span>{formatWithCommas(Math.round(supervisorTable.totals.totalDailyTarget))}</span>
                      <span className="block sm:inline text-[8px] sm:text-xs font-bold opacity-80"> كغم</span>
                    </td>
                    <td className="px-1 py-1.5 sm:p-3 text-center border-l border-indigo-200 dark:border-indigo-900 text-teal-700 dark:text-teal-300 font-black leading-tight sm:whitespace-nowrap">
                      <span>{formatWithCommas(Math.round(supervisorTable.totals.totalDailySales))}</span>
                      <span className="block sm:inline text-[8px] sm:text-xs font-bold opacity-80"> كغم</span>
                    </td>
                    <td className={`px-0.5 py-1.5 sm:p-3 text-center border-l-2 border-indigo-300 dark:border-indigo-800 transition-colors ${
                      supervisorTable.totals.totalDailyPct < 75
                        ? isDarkMode ? 'bg-red-950/40' : 'bg-red-100/70'
                        : supervisorTable.totals.totalDailyPct > 120
                        ? isDarkMode ? 'bg-emerald-950/40' : 'bg-emerald-100/70'
                        : ''
                    }`}>
                      <div className="flex justify-center max-sm:[&_span]:px-1 max-sm:[&_span]:py-0 max-sm:[&_span]:text-[8.5px] max-sm:[&_span]:gap-0.5 max-sm:[&_svg]:w-2.5 max-sm:[&_svg]:h-2.5">
                        {renderPercentBadge(supervisorTable.totals.totalDailyPct, false)}
                      </div>
                    </td>
                    <td className="px-1 py-1.5 sm:p-3 text-center border-l border-indigo-200 dark:border-indigo-900 font-black leading-tight sm:whitespace-nowrap">
                      <span>{formatWithCommas(Math.round(supervisorTable.totals.totalMonthlyTarget))}</span>
                      <span className="block sm:inline text-[8px] sm:text-xs font-bold opacity-80"> كغم</span>
                    </td>
                    <td className="px-1 py-1.5 sm:p-3 text-center border-l border-indigo-200 dark:border-indigo-900 font-black leading-tight sm:whitespace-nowrap">
                      <span>{formatWithCommas(Math.round(supervisorTable.totals.totalMonthlySales))}</span>
                      <span className="block sm:inline text-[8px] sm:text-xs font-bold opacity-80"> كغم</span>
                    </td>
                    <td className="px-1 py-1.5 sm:p-3 text-center border-l border-indigo-200 dark:border-indigo-900 text-amber-700 dark:text-amber-400 font-black leading-tight sm:whitespace-nowrap">
                      <span>{formatWithCommas(Math.round(supervisorTable.totals.totalRemainingMonthly))}</span>
                      <span className="block sm:inline text-[8px] sm:text-xs font-bold opacity-80"> كغم</span>
                    </td>
                    <td className={`px-0.5 py-1.5 sm:p-3 text-center transition-colors ${
                      supervisorTable.totals.totalMonthlyPct < 75
                        ? isDarkMode ? 'bg-red-950/40' : 'bg-red-100/70'
                        : supervisorTable.totals.totalMonthlyPct > 120
                        ? isDarkMode ? 'bg-emerald-950/40' : 'bg-emerald-100/70'
                        : ''
                    }`}>
                      <div className="flex justify-center max-sm:[&_span]:px-1 max-sm:[&_span]:py-0 max-sm:[&_span]:text-[8.5px] max-sm:[&_span]:gap-0.5 max-sm:[&_svg]:w-2.5 max-sm:[&_svg]:h-2.5">
                        {renderPercentBadge(supervisorTable.totals.totalMonthlyPct)}
                      </div>
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>
        )}
        </div>
      )}
    </div>
  );
};

export default Report11Screen;
