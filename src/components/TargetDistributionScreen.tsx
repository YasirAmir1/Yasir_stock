import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  writeBatch,
} from 'firebase/firestore';
import {
  CheckCircle2,
  ClipboardPaste,
  Download,
  FileSpreadsheet,
  Info,
  Loader2,
  PieChart,
  RefreshCw,
  Save,
  Shield,
  SlidersHorizontal,
  Sparkles,
  Upload,
  X,
  AlertTriangle,
} from 'lucide-react';
import { db } from '../lib/firebase';
import { cleanFirestoreData, logFirestoreErrorGracefully } from '../lib/firestoreUtils';
import {
  DEFAULT_DELEGATE_ACCOUNTS_ENTITIES,
  isExcludedReportDelegate,
  mapDelegateName,
  useSales,
} from '../context/SalesContext';
import { Report11CategoryTarget } from '../types';
import {
  Report11CategoryName,
  matchReport11CategoryName,
  normalizeArabic,
} from './Report11Screen';
import {
  ProgressReportCategoryCell,
  ProgressReportDelegateRow,
  ProgressReportExcelSection,
  UploadedProgressReportData,
} from './ProgressReportExcelSection';
import { DailySalesTargetSection } from './DailySalesTargetSection';
import { TargetSalesByShopSection } from './TargetSalesByShopSection';

interface TargetCategoryMeta {
  key: Report11CategoryName;
  enLabel: string;
  arLabel: string;
  aliases: string[];
  sampleCompanyTarget: number;
}

const TARGET_CATEGORIES: TargetCategoryMeta[] = [
  { key: 'لبن', enLabel: 'Yogurt', arLabel: 'لبن / زبادي', aliases: ['yogurt', 'yoghurt', 'لبن', 'زبادي'], sampleCompanyTarget: 311840 },
  { key: 'قشطة', enLabel: 'Fat', arLabel: 'قشطة', aliases: ['fat', 'cream', 'قشطه', 'قشطة', 'قيمر'], sampleCompanyTarget: 3198214 },
  { key: 'حليب بطل', enLabel: 'ESL Milk', arLabel: 'حليب بطل', aliases: ['esl milk', 'eslmilk', 'esl', 'حليب بطل'], sampleCompanyTarget: 554166 },
  { key: 'حليب باكيت', enLabel: 'UHT Milk', arLabel: 'حليب باكيت', aliases: ['uht milk', 'uhtmilk', 'uht', 'حليب باكيت'], sampleCompanyTarget: 1549259 },
  { key: 'دانيت', enLabel: 'Dessert', arLabel: 'دانيت', aliases: ['dessert', 'deserts', 'دانيت', 'تحليه', 'حلويات لبنية'], sampleCompanyTarget: 295114 },
  { key: 'جبن 1', enLabel: 'Cheese', arLabel: 'جبن 1', aliases: ['cheese', 'جبن 1', 'جبن', 'جبن عادي'], sampleCompanyTarget: 2014547 },
  { key: 'جبن ويلي', enLabel: 'Willie Cheese', arLabel: 'جبن ويلي', aliases: ['willie cheese', 'willie', 'willy cheese', 'جبن ويلي', 'ويلي'], sampleCompanyTarget: 987318 },
  { key: 'دوغ', enLabel: 'Dough Drink', arLabel: 'دوغ / شنينة', aliases: ['dough drink', 'dough', 'doogh', 'شنينة', 'دوغ', 'شنينه'], sampleCompanyTarget: 340081 },
  { key: 'عصير', enLabel: 'Beverage', arLabel: 'عصير', aliases: ['beverage', 'beverages', 'juice', 'عصير', 'مشروبات'], sampleCompanyTarget: 597946 },
  { key: 'حلويات', enLabel: 'Confectionery', arLabel: 'حلويات', aliases: ['confectionery', 'confection ery', 'confectionary', 'حلويات'], sampleCompanyTarget: 480200 },
  { key: 'جبن بيتزا', enLabel: 'Pizza Cheese', arLabel: 'جبن بيتزا', aliases: ['pizza cheese', 'mozzarella', 'جبن بيتزا', 'بيتزا جبن'], sampleCompanyTarget: 3286276 },
  { key: 'بيتزا جاهز وبركر ومقرمش', enLabel: 'Burger & Breaded & Pizza', arLabel: 'بركر ومقرمش وبيتزا', aliases: ['burger & breaded & pizza', 'burger breaded pizza', 'burger', 'breaded', 'بيتزا جاهز وبركر ومقرمش', 'مقرمش وبركر وبيتزا جاهز'], sampleCompanyTarget: 585875 },
  { key: 'صوصج', enLabel: 'S&B', arLabel: 'صوصج', aliases: ['s&b', 's & b', 'sausage', 'sb', 'صوصج', 'سوسج', 'نقانق'], sampleCompanyTarget: 190065 },
  { key: 'خضراوات مجمدة و فنكر', enLabel: 'Vegtable & French Fries', arLabel: 'خضراوات وفنكر', aliases: ['vegtable & french fries', 'vegetable & french fries', 'vegetables & french fries', 'french fries', 'fries', 'vegtable', 'vegetable', 'خضراوات مجمدة و فنكر', 'خضراوات وفنكر', 'خضروات مجمدة وفنكر'], sampleCompanyTarget: 809927 },
  { key: 'صلصات', enLabel: 'Sauce', arLabel: 'صلصات', aliases: ['sauce', 'sauces', 'صلصات', 'صلصه', 'صوص'], sampleCompanyTarget: 756364 },
];

interface DelegateMetaInfo {
  code: string;
  delegateName: string;
  sapName: string;
  iOrderName: string;
  line: string;
  region: string;
}

const ORDERED_DELEGATE_CODES = [
  '60037899', // ناجي خلف حسن بيجي
  '60032667', // خلدون جمال ابراهيم قادسيه
  '60037329', // محمد جاسم اسماعيل العلم
  '60042244', // بكر بدران علي مكيشيفه
  '60042245', // فيصل فؤاد اسماعيل زهور
  '60040892', // صباح فرحان جارالله شركاط
] as const;

const getDelegateSortOrder = (code: string): number => {
  const idx = ORDERED_DELEGATE_CODES.indexOf(String(code || '').trim() as (typeof ORDERED_DELEGATE_CODES)[number]);
  return idx >= 0 ? idx : ORDERED_DELEGATE_CODES.length;
};

const KNOWN_DELEGATE_META: Record<string, DelegateMetaInfo> = {
  '60037899': {
    code: '60037899',
    delegateName: 'ناجي خلف',
    sapName: 'Naji Khalaf',
    iOrderName: 'ناجي خلف حسن بيجي',
    line: 'B2C',
    region: 'Tikrit',
  },
  '60032667': {
    code: '60032667',
    delegateName: 'خلدون جمال',
    sapName: 'Khaldoun Jamal',
    iOrderName: 'خلدون جمال ابراهيم قادسيه',
    line: 'B2C',
    region: 'Tikrit',
  },
  '60037329': {
    code: '60037329',
    delegateName: 'محمد جاسم',
    sapName: 'Mohammed Jasim',
    iOrderName: 'محمد جاسم اسماعيل العلم',
    line: 'B2C',
    region: 'Tikrit',
  },
  '60042244': {
    code: '60042244',
    delegateName: 'بكر بدران',
    sapName: 'Bakr Badran',
    iOrderName: 'بكر بدران علي مكيشيفه',
    line: 'B2C',
    region: 'Tikrit',
  },
  '60042245': {
    code: '60042245',
    delegateName: 'فيصل فؤاد',
    sapName: 'Faisal Fouad',
    iOrderName: 'فيصل فؤاد اسماعيل زهور',
    line: 'B2C',
    region: 'Tikrit',
  },
  '60040892': {
    code: '60040892',
    delegateName: 'محمود يوسف',
    sapName: 'Sabah Farhan',
    iOrderName: 'صباح فرحان جارالله شركاط',
    line: 'B2C',
    region: 'Tikrit',
  },
};

type WeightingMode = 'category_performance' | 'overall_performance' | 'sales_share';

interface DelegateBaselineRow {
  code: string;
  delegateName: string;
  sapName: string;
  iOrderName: string;
  line: string;
  region: string;
  prevTargets: Record<string, number>;
  prevSales: Record<string, number>;
}

interface SavedDistributionDoc {
  targetMonth: string;
  companyTargets: Record<string, number>;
  weightingMode: WeightingMode;
  sensitivity: number;
  delegatesBaseline: DelegateBaselineRow[];
  uploadedProgressReport?: UploadedProgressReportData | null;
  updatedAt: string;
  updatedBy: string;
}

const PLAN_DOC_PATH = 'target_distribution_state';

const parseNum = (val: unknown): number => {
  if (val === null || val === undefined || val === '') return 0;
  if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
  const normalized = String(val)
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
    .replace(/[\u200B-\u200F\uFEFF٬,،\s]/g, '')
    .replace(/[^\d.-]/g, '');
  const n = parseFloat(normalized);
  return Number.isFinite(n) && n >= 0 ? n : 0;
};

const fmtInt = (n: number): string => Math.round(n || 0).toLocaleString('en-US');

const normalizeHeaderKey = (raw: unknown): string =>
  normalizeArabic(String(raw ?? ''))
    .replace(/[_\-/\\]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const matchTargetCategory = (rawHeader: unknown): TargetCategoryMeta | null => {
  const norm = normalizeHeaderKey(rawHeader);
  if (!norm) return null;
  const compact = norm.replace(/\s+/g, '').replace(/&/g, '');

  // Exact match against English label, Arabic label, key, or alias
  for (const cat of TARGET_CATEGORIES) {
    if (normalizeHeaderKey(cat.enLabel) === norm) return cat;
    if (normalizeHeaderKey(cat.key) === norm) return cat;
    if (normalizeHeaderKey(cat.arLabel) === norm) return cat;
    if (cat.aliases.some((a) => normalizeHeaderKey(a) === norm)) return cat;
    if (cat.aliases.some((a) => normalizeHeaderKey(a).replace(/\s+/g, '').replace(/&/g, '') === compact)) return cat;
  }

  // Fallback to canonical Report 11 matcher
  const matched = matchReport11CategoryName(rawHeader);
  if (matched) {
    return TARGET_CATEGORIES.find((c) => c.key === matched) || null;
  }

  // Partial safeguard for common truncated Excel headers like "Confection ery" or "Vegtable"
  if (compact.includes('confection')) return TARGET_CATEGORIES.find((c) => c.enLabel === 'Confectionery') || null;
  if (compact.includes('vegtable') || compact.includes('vegetable') || compact.includes('fries')) {
    return TARGET_CATEGORIES.find((c) => c.enLabel === 'Vegtable & French Fries') || null;
  }
  if (compact.includes('willie') || compact.includes('willy')) {
    return TARGET_CATEGORIES.find((c) => c.enLabel === 'Willie Cheese') || null;
  }
  if (compact.includes('pizza') && (compact.includes('burger') || compact.includes('breaded'))) {
    return TARGET_CATEGORIES.find((c) => c.enLabel === 'Burger & Breaded & Pizza') || null;
  }
  if (compact.includes('pizzacheese') || (compact.includes('pizza') && compact.includes('cheese'))) {
    return TARGET_CATEGORIES.find((c) => c.enLabel === 'Pizza Cheese') || null;
  }
  if (compact.includes('dough')) return TARGET_CATEGORIES.find((c) => c.enLabel === 'Dough Drink') || null;
  if (compact.includes('esl')) return TARGET_CATEGORIES.find((c) => c.enLabel === 'ESL Milk') || null;
  if (compact.includes('uht')) return TARGET_CATEGORIES.find((c) => c.enLabel === 'UHT Milk') || null;
  return null;
};

const emptyCategoryMap = (): Record<string, number> => {
  const out: Record<string, number> = {};
  TARGET_CATEGORIES.forEach((c) => {
    out[c.key] = 0;
  });
  return out;
};

/**
 * Largest Remainder Method (Hamilton Method)
 * Guarantees strictly integer allocations that sum to `total` with ZERO remainder.
 */
const distributeExactInteger = (total: number, weights: number[]): number[] => {
  const targetTotal = Math.max(0, Math.round(total));
  const n = weights.length;
  if (n === 0) return [];
  if (targetTotal === 0) return new Array(n).fill(0);

  const safeWeights = weights.map((w) => (Number.isFinite(w) && w > 0 ? w : 0));
  const sumW = safeWeights.reduce((acc, w) => acc + w, 0);
  const effectiveWeights = sumW > 0 ? safeWeights : new Array(n).fill(1);
  const effectiveSum = effectiveWeights.reduce((acc, w) => acc + w, 0);

  const rawAlloc = effectiveWeights.map((w) => (targetTotal * w) / effectiveSum);
  const floors = rawAlloc.map((v) => Math.floor(v));
  let remainder = targetTotal - floors.reduce((acc, v) => acc + v, 0);

  const ranked = rawAlloc
    .map((val, idx) => ({
      idx,
      frac: val - floors[idx],
      weight: effectiveWeights[idx],
    }))
    .sort((a, b) => {
      if (Math.abs(b.frac - a.frac) > 1e-12) return b.frac - a.frac;
      return b.weight - a.weight;
    });

  const result = [...floors];
  for (let i = 0; i < remainder && i < ranked.length; i++) {
    result[ranked[i].idx] += 1;
  }
  return result;
};

const getDefaultNextMonthString = (): string => {
  const d = new Date();
  const next = new Date(d.getFullYear(), d.getMonth() + 1, 1);
  return `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, '0')}`;
};

const isExcludedTargetDelegate = (name?: string | null, username?: string | null): boolean => {
  if (isExcludedReportDelegate(name)) return true;
  const norm = normalizeArabic(String(name || '')).replace(/\s+/g, ' ').trim();
  if (
    norm.includes('مندوب عام 1') ||
    norm.includes('مندوب عام 2') ||
    norm.includes('مندوب عام1') ||
    norm.includes('مندوب عام2') ||
    norm === 'مندوب 7' ||
    norm === 'مندوب 8'
  ) {
    return true;
  }
  const uname = String(username || '').toLowerCase().trim();
  return (
    uname === 'rafatdata' ||
    uname === 'mohammedsauce' ||
    uname === 'del6' ||
    uname === 'del7' ||
    uname === 'del8'
  );
};

export const TargetDistributionScreen: React.FC = () => {
  const { delegateAccounts, currentUser, isDarkMode, setUserMessage } = useSales();
  const isDataEntryUser = Boolean(
    currentUser?.role === 'dataEntry' ||
      currentUser?.username?.toLowerCase() === 'rafatdata' ||
      currentUser?.roleName?.includes('مدخل') ||
      currentUser?.name?.includes('مدخل') ||
      currentUser?.name === 'رأفت جمال' ||
      currentUser?.delegateName === 'رأفت جمال'
  );
  const isStrictAdmin = Boolean(
    (currentUser?.isAdmin ||
      currentUser?.name === 'الأدمن' ||
      currentUser?.role === 'admin' ||
      currentUser?.email === 'yasiramirit@gmail.com') &&
      !isDataEntryUser
  );

  const [targetMonth, setTargetMonth] = useState<string>(getDefaultNextMonthString());
  const [companyTargets, setCompanyTargets] = useState<Record<string, number>>(() => emptyCategoryMap());
  const [delegatesBaseline, setDelegatesBaseline] = useState<DelegateBaselineRow[]>([]);
  const [weightingMode, setWeightingMode] = useState<WeightingMode>('category_performance');
  const [sensitivity, setSensitivity] = useState<number>(1.0);
  const [isLoadingInitial, setIsLoadingInitial] = useState<boolean>(true);
  const [isSyncingReport11, setIsSyncingReport11] = useState<boolean>(false);
  const [isSavingPlan, setIsSavingPlan] = useState<boolean>(false);
  const [isApplyingToReport11, setIsApplyingToReport11] = useState<boolean>(false);
  const [showApplyConfirmModal, setShowApplyConfirmModal] = useState<boolean>(false);
  const [showPasteModal, setShowPasteModal] = useState<boolean>(false);
  const [pasteText, setPasteText] = useState<string>('');
  const [statusNotice, setStatusNotice] = useState<{ type: 'success' | 'error' | 'info'; text: string } | null>(null);
  const [lastSavedAt, setLastSavedAt] = useState<string | null>(null);
  const [uploadedProgressReport, setUploadedProgressReport] = useState<UploadedProgressReportData | null>(null);

  const companyFileInputRef = useRef<HTMLInputElement | null>(null);
  const prevMonthFileInputRef = useRef<HTMLInputElement | null>(null);
  const progressReportFileInputRef = useRef<HTMLInputElement | null>(null);

  const showNotice = (type: 'success' | 'error' | 'info', text: string) => {
    setStatusNotice({ type, text });
    if (type === 'success') {
      setUserMessage(text);
    }
  };

  // Build default delegate rows from live delegateAccounts + known metadata
  const buildDelegateRoster = (existing?: DelegateBaselineRow[]): DelegateBaselineRow[] => {
    const map = new Map<string, DelegateBaselineRow>();

    // Start from known 6 delegates in the exact explicit order (avoids JS numeric-key auto-sorting!)
    ORDERED_DELEGATE_CODES.forEach((code) => {
      const meta = KNOWN_DELEGATE_META[code];
      map.set(meta.code, {
        code: meta.code,
        delegateName: meta.delegateName,
        sapName: meta.sapName,
        iOrderName: meta.iOrderName,
        line: meta.line,
        region: meta.region,
        prevTargets: emptyCategoryMap(),
        prevSales: emptyCategoryMap(),
      });
    });

    // Include any additional live sales delegates from Firestore
    const allAccounts = [...DEFAULT_DELEGATE_ACCOUNTS_ENTITIES, ...delegateAccounts];
    allAccounts.forEach((acc) => {
      if (!acc || acc.isAdmin) return;
      const role = String(acc.role || '').toLowerCase();
      if (role === 'dataentry' || role === 'sauceonly' || role === 'admin') return;
      const uname = String(acc.username || '').toLowerCase();
      const mapped = mapDelegateName(acc.delegateName);
      if (!mapped || isExcludedTargetDelegate(mapped, uname) || isExcludedTargetDelegate(acc.delegateName, uname)) {
        return;
      }
      const code = String(acc.delegateCode || '').trim() || `del_${mapped}`;
      if (!map.has(code)) {
        const knownByName = Object.values(KNOWN_DELEGATE_META).find(
          (m) => normalizeArabic(m.delegateName) === normalizeArabic(mapped)
        );
        if (knownByName) return;
        map.set(code, {
          code,
          delegateName: mapped,
          sapName: acc.username || mapped,
          iOrderName: mapped,
          line: 'B2C',
          region: 'Tikrit',
          prevTargets: emptyCategoryMap(),
          prevSales: emptyCategoryMap(),
        });
      }
    });

    // Restore any saved baseline targets/sales by code or name
    if (existing && existing.length > 0) {
      existing.forEach((row) => {
        let targetRow = map.get(row.code);
        if (!targetRow) {
          targetRow = Array.from(map.values()).find(
            (r) =>
              normalizeArabic(r.delegateName) === normalizeArabic(row.delegateName) ||
              normalizeArabic(r.iOrderName) === normalizeArabic(row.iOrderName)
          );
        }
        if (targetRow) {
          targetRow.sapName = row.sapName || targetRow.sapName;
          targetRow.iOrderName = row.iOrderName || targetRow.iOrderName;
          targetRow.line = row.line || targetRow.line;
          targetRow.region = row.region || targetRow.region;
          targetRow.prevTargets = { ...emptyCategoryMap(), ...(row.prevTargets || {}) };
          targetRow.prevSales = { ...emptyCategoryMap(), ...(row.prevSales || {}) };
        }
      });
    }

    return Array.from(map.values()).sort(
      (a, b) => getDelegateSortOrder(a.code) - getDelegateSortOrder(b.code)
    );
  };

  // Pull current monthlyTarget & monthlySales live from Firestore report11_targets
  const syncFromReport11Targets = async (silent = false, baseRoster?: DelegateBaselineRow[]) => {
    setIsSyncingReport11(true);
    try {
      const snap = await getDocs(collection(db, 'report11_targets'));
      const roster = buildDelegateRoster(baseRoster ?? delegatesBaseline).map((r) => ({
        ...r,
        prevTargets: emptyCategoryMap(),
        prevSales: emptyCategoryMap(),
      }));

      let matchedRecords = 0;
      snap.forEach((docSnap) => {
        const data = docSnap.data() as Report11CategoryTarget;
        if (!data || !data.delegateName || !data.categoryName) return;
        const cat = matchTargetCategory(data.categoryName);
        if (!cat) return;

        const mappedDel = mapDelegateName(data.delegateName);
        const normDel = normalizeArabic(mappedDel);
        const targetRow = roster.find(
          (r) =>
            normalizeArabic(r.delegateName) === normDel ||
            normalizeArabic(r.iOrderName).includes(normDel)
        );
        if (!targetRow) return;

        targetRow.prevTargets[cat.key] = (targetRow.prevTargets[cat.key] || 0) + Number(data.monthlyTarget || data.monthlyTargetKg || 0);
        targetRow.prevSales[cat.key] = (targetRow.prevSales[cat.key] || 0) + Number(data.monthlySales || 0);
        matchedRecords += 1;
      });

      setDelegatesBaseline(roster);
      if (!silent) {
        if (matchedRecords > 0) {
          showNotice('success', `تم سحب بيانات ${matchedRecords} سجل من التقارير (التاركت ومبيعات الشهر الماضي).`);
        } else {
          showNotice('info', 'لا توجد بيانات مسجلة في التقارير حالياً؛ يمكنك رفع ملف Excel للشهر الماضي أو إدخال الأرقام يدوياً.');
        }
      }
      return roster;
    } catch (err) {
      logFirestoreErrorGracefully(err, 'report11_targets');
      if (!silent) {
        showNotice('error', 'تعذر قراءة بيانات التقارير. تحقق من الاتصال وأعد المحاولة.');
      }
      return null;
    } finally {
      setIsSyncingReport11(false);
    }
  };

  // Load saved distribution state on mount (or initialize from Report 11)
  useEffect(() => {
    let active = true;
    const init = async () => {
      setIsLoadingInitial(true);
      try {
        const planSnap = await getDoc(doc(db, 'app_settings', PLAN_DOC_PATH));
        if (!active) return;

        if (planSnap.exists()) {
          const data = planSnap.data() as SavedDistributionDoc;
          if (data.targetMonth) setTargetMonth(data.targetMonth);
          if (data.weightingMode) setWeightingMode(data.weightingMode);
          if (typeof data.sensitivity === 'number') setSensitivity(data.sensitivity);
          if (data.updatedAt) setLastSavedAt(data.updatedAt);
          if (data.uploadedProgressReport) {
            setUploadedProgressReport(data.uploadedProgressReport);
          }

          const mergedCompany = { ...emptyCategoryMap(), ...(data.companyTargets || {}) };
          setCompanyTargets(mergedCompany);

          const hasBaselineNumbers = (data.delegatesBaseline || []).some(
            (r) =>
              Object.values(r.prevTargets || {}).some((v) => v > 0) ||
              Object.values(r.prevSales || {}).some((v) => v > 0)
          );

          if (hasBaselineNumbers) {
            setDelegatesBaseline(buildDelegateRoster(data.delegatesBaseline));
          } else {
            await syncFromReport11Targets(true, data.delegatesBaseline);
          }
        } else {
          await syncFromReport11Targets(true);
        }
      } catch (err) {
        logFirestoreErrorGracefully(err, PLAN_DOC_PATH);
        if (active) setDelegatesBaseline(buildDelegateRoster());
      } finally {
        if (active) setIsLoadingInitial(false);
      }
    };
    init();
    return () => {
      active = false;
    };
  }, []);

  // Load the exact sample company totals shown in the user's attached image
  const handleLoadSampleCompanyTarget = () => {
    const sample: Record<string, number> = {};
    TARGET_CATEGORIES.forEach((c) => {
      sample[c.key] = c.sampleCompanyTarget;
    });
    setCompanyTargets(sample);
    showNotice('info', 'تم تحميل مثال هدف الشركة المرفق بالصورة (المجموع: 15,957,192).');
  };

  // Helper to format Excel cell dates (serial numbers, Date objects, or strings) as YYYY-MM-DD
  const parseExcelDateValue = (val: unknown): string => {
    if (val === null || val === undefined || val === '') return '';
    if (val instanceof Date && !Number.isNaN(val.getTime())) {
      return `${val.getFullYear()}-${String(val.getMonth() + 1).padStart(2, '0')}-${String(val.getDate()).padStart(2, '0')}`;
    }
    if (typeof val === 'number' && val > 20000 && val < 90000) {
      const parsed = XLSX.SSF.parse_date_code(val);
      if (parsed && parsed.y && parsed.m && parsed.d) {
        return `${parsed.y}-${String(parsed.m).padStart(2, '0')}-${String(parsed.d).padStart(2, '0')}`;
      }
    }
    const raw = String(val).trim();
    const isoMatch = raw.match(/(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
    if (isoMatch) {
      return `${isoMatch[1]}-${isoMatch[2].padStart(2, '0')}-${isoMatch[3].padStart(2, '0')}`;
    }
    return raw;
  };

  // Helper to normalize Excel Achv percentage (handles decimal ratios like 0.92 AND numbers like 92 or "92%")
  const parseAchvPct = (val: unknown, sales: number, target: number): number => {
    if (typeof val === 'string' && val.includes('%')) {
      const num = parseFloat(val.replace(/[^\d.-]/g, ''));
      if (Number.isFinite(num) && num >= 0) return num;
    } else if (typeof val === 'number' && Number.isFinite(val) && val >= 0) {
      // Excel percentage formatted cells come through as 0.92 for 92%
      if (val > 0 && val <= 5) return val * 100;
      return val;
    }
    return target > 0 ? (sales / target) * 100 : 0;
  };

  // Parse the full company progress report Excel (Report Date, Working/Elapsed Days, merged IQD + 15 categories × 4 sub-cols)
  const handleUploadProgressReportExcel = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    try {
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf, { type: 'array' });
      const ws = wb.Sheets[wb.SheetNames[0]];
      const rows = XLSX.utils.sheet_to_json<any[]>(ws, { header: 1, defval: '' });
      if (!rows || rows.length < 3) {
        showNotice('error', 'الملف فارغ أو لا يحتوي على صفوف التقرير الكافية.');
        return;
      }

      // 1. Expand merged header cells across a working copy for easy group detection
      const expanded: any[][] = rows.map((r) => (Array.isArray(r) ? [...r] : []));
      const merges = ws['!merges'] || [];
      merges.forEach((m) => {
        const val = rows[m.s.r]?.[m.s.c];
        if (val === undefined || val === null || val === '') return;
        for (let r = m.s.r; r <= m.e.r; r++) {
          if (!expanded[r]) expanded[r] = [];
          for (let c = m.s.c; c <= m.e.c; c++) {
            if (expanded[r][c] === '' || expanded[r][c] === undefined) {
              expanded[r][c] = val;
            }
          }
        }
      });

      // 2. Find group header row containing >= 3 recognized category labels
      let groupRowIdx = -1;
      for (let r = 0; r < Math.min(expanded.length, 20); r++) {
        const seen = new Set<string>();
        expanded[r].forEach((cell) => {
          const cat = matchTargetCategory(cell);
          if (cat) seen.add(cat.key);
        });
        if (seen.size >= 3) {
          groupRowIdx = r;
          break;
        }
      }

      if (groupRowIdx === -1) {
        showNotice('error', 'تعذر العثور على صف أسماء الأصناف (Yogurt, Fat, Cheese...) في ملف التقرير.');
        return;
      }

      // 3. Extract metadata (Report Date, Working Days, Elapsed Days, Remaining Days) from rows above header
      let reportDate = '';
      let workingDays = 0;
      let elapsedDays = 0;
      let remainingDays = 0;
      for (let r = 0; r < groupRowIdx; r++) {
        const row = rows[r] || [];
        const label = normalizeHeaderKey(row[0] ?? '');
        const value = row.slice(1).find((c) => c !== '' && c !== null && c !== undefined);
        if (label.includes('report date') || label.includes('تاريخ')) {
          reportDate = parseExcelDateValue(value);
        } else if (label.includes('working day') || label.includes('ايام العمل')) {
          workingDays = Math.round(parseNum(value));
        } else if (label.includes('elapsed') || label.includes('منقضي') || label.includes('المنقضية')) {
          elapsedDays = Math.round(parseNum(value));
        } else if (!label && value !== undefined && workingDays > 0 && elapsedDays > 0 && remainingDays === 0) {
          remainingDays = Math.round(parseNum(value));
        }
      }
      if (workingDays > 0 && remainingDays === 0) {
        remainingDays = Math.max(0, workingDays - elapsedDays);
      }

      // 4. Identify sub-header row (directly below group header row) and map columns
      const subRowIdx = groupRowIdx + 1;
      const groupRow = expanded[groupRowIdx] || [];
      const subRow = expanded[subRowIdx] || [];
      const maxCols = Math.max(groupRow.length, subRow.length);

      let codeCol = -1;
      let regionCol = -1;
      let nameCol = -1;

      interface BlockCols {
        targetCol: number;
        salesCol: number;
        achvCol: number;
        incCol: number;
      }
      const makeEmptyBlock = (): BlockCols => ({ targetCol: -1, salesCol: -1, achvCol: -1, incCol: -1 });
      const overallBlock: BlockCols = makeEmptyBlock();
      const categoryBlocks: Record<string, BlockCols> = {};

      let lastGroupNorm = '';
      let lastMatchedCatKey: string | null = null;

      for (let c = 0; c < maxCols; c++) {
        const rawSub = normalizeHeaderKey(subRow[c] ?? '');
        const rawGroupCell = groupRow[c];
        const rawGroupNorm = normalizeHeaderKey(rawGroupCell ?? '');

        if (rawSub === 'code' || rawSub.includes('كود')) {
          codeCol = c;
          continue;
        }
        if (rawSub === 'region' || rawSub.includes('منطقه') || rawSub.includes('منطقة')) {
          regionCol = c;
          continue;
        }
        if (rawSub === 'name' || rawSub.includes('iorder') || rawSub.includes('اسم') || rawSub.includes('مندوب')) {
          nameCol = c;
          continue;
        }

        // Propagate group header when Excel wasn't explicitly merged
        if (rawGroupNorm) {
          lastGroupNorm = rawGroupNorm;
          const isIgnoredCoverageGroup =
            rawGroupNorm.includes('200 غم') ||
            rawGroupNorm.includes('200غم') ||
            rawGroupNorm.includes('اماد') ||
            rawGroupNorm.includes('اماه') ||
            rawGroupNorm === 'customers' ||
            rawGroupNorm === 'spc' ||
            rawGroupNorm === 'invoices' ||
            rawGroupNorm === 'total inc' ||
            rawGroupNorm === '0';
          if (isIgnoredCoverageGroup) {
            lastMatchedCatKey = null;
          } else {
            const matched = matchTargetCategory(rawGroupCell);
            lastMatchedCatKey = matched ? matched.key : null;
          }
        }

        const isOverallIqd =
          !lastMatchedCatKey && (lastGroupNorm === 'iqd' || lastGroupNorm === 'total iqd');
        const targetBlock: BlockCols | null = isOverallIqd
          ? overallBlock
          : lastMatchedCatKey
          ? (categoryBlocks[lastMatchedCatKey] ||= makeEmptyBlock())
          : null;

        if (!targetBlock) continue;

        if (targetBlock.targetCol === -1 && (rawSub.includes('target') || rawSub.includes('هدف')) && !rawSub.includes('customer')) {
          targetBlock.targetCol = c;
        } else if (targetBlock.salesCol === -1 && (rawSub.includes('sales') || rawSub.includes('مبيعات'))) {
          targetBlock.salesCol = c;
        } else if (targetBlock.achvCol === -1 && (rawSub.includes('achv') || rawSub.includes('ach') || rawSub.includes('تحقيق'))) {
          targetBlock.achvCol = c;
        } else if (targetBlock.incCol === -1 && (rawSub === 'inc' || rawSub.includes('incent') || rawSub.includes('حافز'))) {
          targetBlock.incCol = c;
        }
      }

      if (codeCol === -1) codeCol = 0;
      if (regionCol === -1 && nameCol !== 1) regionCol = 1;
      if (nameCol === -1) nameCol = 2;

      const recognizedCatKeys = Object.keys(categoryBlocks);
      if (recognizedCatKeys.length < 3) {
        showNotice('error', 'لم يتم التعرف على أعمدة التاركت والمبيعات للأصناف داخل الملف.');
        return;
      }

      // 5. Parse delegate data rows (skipping supervisor total row and excluded delegates)
      const parsedDelegates: ProgressReportDelegateRow[] = [];
      const nextRoster = buildDelegateRoster(delegatesBaseline).map((r) => ({ ...r }));
      let totalReportSales = 0;
      let totalReportTarget = 0;

      for (let r = subRowIdx + 1; r < rows.length; r++) {
        const row = rows[r];
        if (!Array.isArray(row) || row.length === 0) continue;

        const rawCode = String(row[codeCol] ?? '').trim().replace(/\.0+$/, '');
        const rowCode = rawCode.replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).trim();
        const rowRegion = regionCol >= 0 ? String(row[regionCol] ?? '').trim() : 'Tikrit';
        const rowName = nameCol >= 0 ? String(row[nameCol] ?? '').trim() : '';
        const normName = normalizeArabic(rowName);

        if (!rowCode && !rowName) continue;
        // Skip supervisor / total / footer rows
        if (
          !rowCode ||
          normName.includes('مشرف') ||
          normName.includes('ياسر عامر') ||
          normName.includes('total') ||
          normName.includes('مجموع') ||
          normName.includes('اجمالي') ||
          normName.includes('الاجمالي') ||
          isExcludedTargetDelegate(rowName)
        ) {
          continue;
        }

        const readCell = (block: BlockCols): ProgressReportCategoryCell => {
          const target = block.targetCol >= 0 ? Math.round(parseNum(row[block.targetCol])) : 0;
          const sales = block.salesCol >= 0 ? Math.round(parseNum(row[block.salesCol])) : 0;
          const achvPct =
            block.achvCol >= 0 ? parseAchvPct(row[block.achvCol], sales, target) : target > 0 ? (sales / target) * 100 : 0;
          const inc = block.incCol >= 0 ? Math.round(parseNum(row[block.incCol])) : 0;
          return { target, sales, achvPct, inc };
        };

        const catCells: Record<string, ProgressReportCategoryCell> = {};
        let sumCatTarget = 0;
        let sumCatSales = 0;
        TARGET_CATEGORIES.forEach((cat) => {
          const block = categoryBlocks[cat.key];
          const cell = block ? readCell(block) : { target: 0, sales: 0, achvPct: 0, inc: 0 };
          catCells[cat.key] = cell;
          sumCatTarget += cell.target;
          sumCatSales += cell.sales;
        });

        const overallCell =
          overallBlock.targetCol >= 0 || overallBlock.salesCol >= 0
            ? readCell(overallBlock)
            : {
                target: sumCatTarget,
                sales: sumCatSales,
                achvPct: sumCatTarget > 0 ? (sumCatSales / sumCatTarget) * 100 : 0,
                inc: 0,
              };

        parsedDelegates.push({
          code: rowCode,
          region: rowRegion || 'Tikrit',
          name: rowName,
          overall: overallCell,
          categories: catCells,
        });

        totalReportTarget += overallCell.target || sumCatTarget;
        totalReportSales += overallCell.sales || sumCatSales;

        // Feed uploaded target & sales directly into delegatesBaseline for company target distribution
        let targetDel = nextRoster.find((d) => String(d.code).trim() === rowCode);
        if (!targetDel && normName) {
          targetDel = nextRoster.find(
            (d) =>
              normalizeArabic(d.delegateName) === normName ||
              normalizeArabic(d.iOrderName) === normName ||
              normalizeArabic(d.iOrderName).includes(normName)
          );
        }
        if (!targetDel) {
          targetDel = {
            code: rowCode,
            delegateName: rowName,
            sapName: '',
            iOrderName: rowName,
            line: 'B2C',
            region: rowRegion || 'Tikrit',
            prevTargets: emptyCategoryMap(),
            prevSales: emptyCategoryMap(),
          };
          nextRoster.push(targetDel);
        }
        if (rowName) targetDel.iOrderName = rowName;
        if (rowRegion) targetDel.region = rowRegion;

        const nextPrevT = { ...emptyCategoryMap() };
        const nextPrevS = { ...emptyCategoryMap() };
        TARGET_CATEGORIES.forEach((cat) => {
          nextPrevT[cat.key] = catCells[cat.key]?.target || 0;
          nextPrevS[cat.key] = catCells[cat.key]?.sales || 0;
        });
        targetDel.prevTargets = nextPrevT;
        targetDel.prevSales = nextPrevS;
      }

      if (parsedDelegates.length === 0) {
        showNotice('error', 'لم يتم العثور على صفوف مندوبين صالحة داخل الملف.');
        return;
      }

      // Enforce exact requested delegate order
      parsedDelegates.sort((a, b) => getDelegateSortOrder(a.code) - getDelegateSortOrder(b.code));
      nextRoster.sort((a, b) => getDelegateSortOrder(a.code) - getDelegateSortOrder(b.code));

      const reportPayload: UploadedProgressReportData = {
        fileName: file.name,
        reportDate,
        workingDays,
        elapsedDays,
        remainingDays,
        delegates: parsedDelegates,
        uploadedAt: new Date().toISOString(),
      };

      setUploadedProgressReport(reportPayload);
      setDelegatesBaseline(nextRoster);
      // Automatically switch weighting to sales_share so new company target divides per uploaded sales
      setWeightingMode('sales_share');

      showNotice(
        'success',
        `تم رفع تقرير المبيعات والأهداف (${parsedDelegates.length} مندوب · ${recognizedCatKeys.length} صنف${
          reportDate ? ` · بتاريخ ${reportDate}` : ''
        }) — إجمالي المبيعات: ${fmtInt(totalReportSales)} / الهدف: ${fmtInt(totalReportTarget)}. تم تفعيل التوزيع حسب المبيعات تلقائياً.`
      );
    } catch (err) {
      console.error('Progress report upload error:', err);
      showNotice('error', 'حدث خطأ أثناء قراءة ملف تقرير المبيعات والأهداف. تأكد من صيغة الملف (.xlsx / .xls / .csv).');
    }
  };

  const handleClearProgressReport = () => {
    setUploadedProgressReport(null);
    showNotice('info', 'تم مسح تقرير المبيعات والأهداف المعروض. اضغط حفظ الخطة لتثبيت التغيير.');
  };

  // Download ready 2-row Excel template matching the company target sheet (headers row 1, values row 2)
  const handleDownloadCompanyTemplate = () => {
    try {
      const headers = TARGET_CATEGORIES.map((c) => c.enLabel);
      const hasCurrentValues = TARGET_CATEGORIES.some((c) => (companyTargets[c.key] || 0) > 0);
      const values = TARGET_CATEGORIES.map((c) =>
        hasCurrentValues ? Math.round(companyTargets[c.key] || 0) : c.sampleCompanyTarget
      );
      const ws = XLSX.utils.aoa_to_sheet([headers, values]);
      ws['!cols'] = TARGET_CATEGORIES.map((c) => ({
        wch: Math.max(12, c.enLabel.length + 2),
      }));
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, 'Company Target');
      XLSX.writeFile(wb, `نموذج_تاركت_الشركة_${targetMonth}.xlsx`);
      showNotice('success', 'تم تنزيل نموذج Excel بنفس تنسيق جدول الشركة (الصف الأول الأصناف والصف الثاني الأرقام).');
    } catch (err) {
      console.error('Download template error:', err);
      showNotice('error', 'تعذر تنزيل نموذج Excel.');
    }
  };

  // Parse company target Excel / CSV file (prioritizes exact 2-row format: headers row 1, values row 2)
  const handleUploadCompanyExcel = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    try {
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf, { type: 'array' });
      const ws = wb.Sheets[wb.SheetNames[0]];
      const rows = XLSX.utils.sheet_to_json<any[]>(ws, { header: 1, defval: '' });
      if (!rows || rows.length === 0) {
        showNotice('error', 'الملف فارغ أو لا يحتوي على صفوف قابلة للقراءة.');
        return;
      }

      // Detect header row containing at least 3 recognized categories
      let headerRowIdx = -1;
      let colMap: Array<{ colIdx: number; cat: TargetCategoryMeta }> = [];
      for (let r = 0; r < Math.min(rows.length, 20); r++) {
        const currentCols: Array<{ colIdx: number; cat: TargetCategoryMeta }> = [];
        rows[r].forEach((cell, cIdx) => {
          const cat = matchTargetCategory(cell);
          if (cat && !currentCols.some((x) => x.cat.key === cat.key)) {
            currentCols.push({ colIdx: cIdx, cat });
          }
        });
        if (currentCols.length >= 3) {
          headerRowIdx = r;
          colMap = currentCols;
          break;
        }
      }

      if (headerRowIdx === -1) {
        showNotice('error', 'لم يتم التعرف على أعمدة الأصناف داخل الملف. تأكد من وجود أسماء مثل Yogurt, Fat, Cheese أو الأسماء العربية.');
        return;
      }

      const nextTargets = emptyCategoryMap();

      // Priority 1: Numeric data rows BELOW header (exact format of uploaded image: Row 1 headers, Row 2 values)
      const dataRowsBelow = rows.slice(headerRowIdx + 1).filter((row) =>
        colMap.some((m) => parseNum(row[m.colIdx]) > 0)
      );

      if (dataRowsBelow.length > 0) {
        if (dataRowsBelow.length === 1) {
          colMap.forEach((m) => {
            nextTargets[m.cat.key] = Math.round(parseNum(dataRowsBelow[0][m.colIdx]));
          });
        } else {
          const totalRow = dataRowsBelow.find((row) => {
            const joined = row.slice(0, 5).map((v) => normalizeArabic(v)).join(' ');
            return (
              joined.includes('total') ||
              joined.includes('مجموع') ||
              joined.includes('اجمالي') ||
              joined.includes('الاجمالي')
            );
          });
          if (totalRow) {
            colMap.forEach((m) => {
              nextTargets[m.cat.key] = Math.round(parseNum(totalRow[m.colIdx]));
            });
          } else {
            dataRowsBelow.forEach((row) => {
              colMap.forEach((m) => {
                nextTargets[m.cat.key] += Math.round(parseNum(row[m.colIdx]));
              });
            });
          }
        }
      } else if (headerRowIdx > 0) {
        // Priority 2: Fallback if numbers row is directly ABOVE header row
        const aboveRow = rows[headerRowIdx - 1];
        const numericCellsAbove = colMap.filter((m) => parseNum(aboveRow[m.colIdx]) > 0).length;
        if (numericCellsAbove >= 2) {
          colMap.forEach((m) => {
            nextTargets[m.cat.key] = Math.round(parseNum(aboveRow[m.colIdx]));
          });
        }
      }

      const grand = Object.values(nextTargets).reduce((s, v) => s + v, 0);
      if (grand <= 0) {
        showNotice('error', 'تم العثور على الأعمدة لكن جميع القيم تساوي صفر.');
        return;
      }

      setCompanyTargets(nextTargets);
      showNotice(
        'success',
        `تم رفع هدف الشركة بنجاح لعدد ${colMap.length} صنف (الإجمالي: ${fmtInt(grand)}).`
      );
    } catch (err) {
      console.error('Company target upload error:', err);
      showNotice('error', 'حدث خطأ أثناء قراءة ملف Excel. تأكد من صيغة الملف (.xlsx / .xls / .csv).');
    }
  };

  // Download ready 17-column previous-month delegate Excel template matching image_c7008b12.png (Code, iOrder Name, 15 categories)
  const handleDownloadPrevMonthTemplate = () => {
    try {
      const headers = [
        'Code',
        'iOrder Name',
        ...TARGET_CATEGORIES.map((c) => c.enLabel),
      ];
      const rows = (delegatesBaseline.length > 0 ? delegatesBaseline : buildDelegateRoster()).map((d) => [
        d.code,
        d.iOrderName || d.delegateName,
        ...TARGET_CATEGORIES.map((c) => Math.round(d.prevTargets[c.key] || 0)),
      ]);
      const ws = XLSX.utils.aoa_to_sheet([headers, ...rows]);
      ws['!cols'] = [
        { wch: 12 },
        { wch: 30 },
        ...TARGET_CATEGORIES.map((c) => ({ wch: Math.max(12, c.enLabel.length + 2) })),
      ];
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, 'Prev Month Target');
      XLSX.writeFile(wb, `نموذج_تاركت_الشهر_الماضي.xlsx`);
      showNotice('success', 'تم تنزيل نموذج تاركت الشهر الماضي بنفس تنسيق الصورة (Code، iOrder Name، والأصناف الـ 15).');
    } catch (err) {
      console.error('Download prev month template error:', err);
      showNotice('error', 'تعذر تنزيل نموذج تاركت الشهر الماضي.');
    }
  };

  // Parse previous month delegate Excel sheet (exact format of image_c7008b12.png: Code, iOrder Name, 15 categories)
  // Also tolerates optional SAP Name / Line / Region / Total columns if present.
  const handleUploadPrevMonthExcel = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    try {
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf, { type: 'array' });
      const ws = wb.Sheets[wb.SheetNames[0]];
      const rows = XLSX.utils.sheet_to_json<any[]>(ws, { header: 1, defval: '' });
      if (!rows || rows.length < 2) {
        showNotice('error', 'الملف لا يحتوي على صفوف بيانات للمندوبين.');
        return;
      }

      let headerRowIdx = -1;
      let catCols: Array<{ colIdx: number; cat: TargetCategoryMeta }> = [];
      let codeCol = -1;
      let nameCol = -1;
      let sapCol = -1;
      let lineCol = -1;
      let regionCol = -1;

      for (let r = 0; r < Math.min(rows.length, 20); r++) {
        const currentCats: Array<{ colIdx: number; cat: TargetCategoryMeta }> = [];
        rows[r].forEach((cell, cIdx) => {
          const cat = matchTargetCategory(cell);
          if (cat && !currentCats.some((x) => x.cat.key === cat.key)) {
            currentCats.push({ colIdx: cIdx, cat });
          }
        });
        if (currentCats.length >= 3) {
          headerRowIdx = r;
          catCols = currentCats;
          let fallbackNameCol = -1;
          rows[r].forEach((cell, cIdx) => {
            const h = normalizeHeaderKey(cell);
            if (!h) return;
            if (h === 'code' || h.includes('code') || h.includes('كود') || h.includes('رمز')) codeCol = cIdx;
            else if (h.includes('iorder') || h.includes('i order')) nameCol = cIdx;
            else if (h.includes('sap')) sapCol = cIdx;
            else if (h === 'line' || h.includes('خط')) lineCol = cIdx;
            else if (h === 'region' || h.includes('منطقه') || h.includes('منطقة')) regionCol = cIdx;
            else if (h.includes('مندوب') || h === 'name' || h.includes('اسم')) {
              if (fallbackNameCol === -1) fallbackNameCol = cIdx;
            }
          });
          if (nameCol === -1) nameCol = fallbackNameCol;
          // If still no code/name headers found, infer positional Code (col 0) and iOrder Name (col 1) when before category columns
          const firstCatIdx = Math.min(...catCols.map((c) => c.colIdx));
          if (codeCol === -1 && firstCatIdx >= 1) codeCol = 0;
          if (nameCol === -1 && firstCatIdx >= 2 && codeCol !== 1) nameCol = 1;
          break;
        }
      }

      if (headerRowIdx === -1) {
        showNotice('error', 'تعذر تحديد صف العناوين وأعمدة الأصناف في ملف المندوبين (يجب أن يحتوي على Code و iOrder Name وأعمدة الأصناف).');
        return;
      }

      const nextRoster = buildDelegateRoster(delegatesBaseline).map((r) => ({ ...r }));
      let matchedDelegates = 0;
      let importedTotal = 0;

      for (let r = headerRowIdx + 1; r < rows.length; r++) {
        const row = rows[r];
        if (!Array.isArray(row) || row.length === 0) continue;

        const rawCode = codeCol >= 0 ? String(row[codeCol] ?? '').trim().replace(/\.0+$/, '') : '';
        const rowCode = rawCode.replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).trim();
        const rowName = nameCol >= 0 ? String(row[nameCol] ?? '').trim() : '';
        const rowNorm = normalizeArabic(rowName);
        const codeNorm = normalizeArabic(rowCode);

        if (!rowCode && !rowName) continue;
        if (
          rowNorm.includes('total') ||
          rowNorm.includes('مجموع') ||
          rowNorm.includes('اجمالي') ||
          rowNorm.includes('الاجمالي') ||
          codeNorm.includes('total') ||
          codeNorm.includes('مجموع') ||
          codeNorm.includes('اجمالي') ||
          isExcludedTargetDelegate(rowName)
        ) {
          continue;
        }

        const catSum = catCols.reduce((s, m) => s + Math.round(parseNum(row[m.colIdx])), 0);
        if (catSum <= 0 && !/^\d{5,}$/.test(rowCode)) continue;

        // Match primarily by exact Code (handles spelling variations like شركاط / شرقاط automatically!)
        let targetDel = rowCode ? nextRoster.find((d) => String(d.code).trim() === rowCode) : undefined;
        if (!targetDel && rowNorm) {
          targetDel = nextRoster.find(
            (d) =>
              normalizeArabic(d.delegateName) === rowNorm ||
              normalizeArabic(d.iOrderName) === rowNorm ||
              normalizeArabic(d.iOrderName).includes(rowNorm) ||
              rowNorm.includes(normalizeArabic(d.delegateName))
          );
        }

        if (!targetDel) {
          if (catSum <= 0) continue;
          targetDel = {
            code: rowCode || `del_${r}`,
            delegateName: rowName || `مندوب ${r}`,
            sapName: sapCol >= 0 ? String(row[sapCol] ?? '').trim() : '',
            iOrderName: rowName || '',
            line: lineCol >= 0 && row[lineCol] ? String(row[lineCol]).trim() : 'B2C',
            region: regionCol >= 0 && row[regionCol] ? String(row[regionCol]).trim() : 'Tikrit',
            prevTargets: emptyCategoryMap(),
            prevSales: emptyCategoryMap(),
          };
          nextRoster.push(targetDel);
        }

        if (rowCode && targetDel.code.startsWith('del_')) targetDel.code = rowCode;
        if (sapCol >= 0 && row[sapCol]) targetDel.sapName = String(row[sapCol]).trim();
        if (rowName) targetDel.iOrderName = rowName;
        if (lineCol >= 0 && row[lineCol]) targetDel.line = String(row[lineCol]).trim();
        if (regionCol >= 0 && row[regionCol]) targetDel.region = String(row[regionCol]).trim();

        const nextPrevTargets = { ...emptyCategoryMap() };
        catCols.forEach((m) => {
          nextPrevTargets[m.cat.key] = Math.round(parseNum(row[m.colIdx]));
        });
        targetDel.prevTargets = nextPrevTargets;
        importedTotal += catSum;
        matchedDelegates += 1;
      }

      if (matchedDelegates === 0) {
        showNotice('error', 'لم يتم مطابقة أي مندوب في الملف. تأكد من وجود أعمدة Code و iOrder Name والأرقام.');
        return;
      }

      setDelegatesBaseline(nextRoster);
      showNotice(
        'success',
        `تم رفع تاركت الشهر الماضي لعدد ${matchedDelegates} مندوب (${catCols.length} صنف) — الإجمالي: ${fmtInt(importedTotal)}.`
      );
    } catch (err) {
      console.error('Prev month upload error:', err);
      showNotice('error', 'حدث خطأ أثناء قراءة ملف التاركت السابق للمندوبين.');
    }
  };

  // Shared helper to parse pasted Excel text (supports headers row 1 + values row 2, values + headers, or single row)
  const applyPastedCompanyText = (rawText: string): boolean => {
    const lines = rawText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length === 0) {
      showNotice('error', 'الصق الأرقام أولاً من ملف Excel.');
      return false;
    }

    const splitLine = (line: string): string[] => {
      if (line.includes('\t')) return line.split('\t').map((s) => s.trim());
      if (/\s{2,}/.test(line)) return line.split(/\s{2,}/).map((s) => s.trim());
      if (!/[a-zA-Z\u0600-\u06FF]/.test(line)) {
        // Pure numeric line: split by spaces when numbers have thousands commas, otherwise CSV commas
        if (/\s+/.test(line)) return line.split(/\s+/).map((s) => s.trim()).filter(Boolean);
      }
      return line.split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/).map((s) => s.trim());
    };

    const nextTargets = { ...companyTargets };
    if (lines.length >= 2) {
      const cols0 = splitLine(lines[0]);
      const cols1 = splitLine(lines[1]);
      const cats0 = cols0.map(matchTargetCategory);
      const cats1 = cols1.map(matchTargetCategory);

      // Priority 1: Row 1 headers, Row 2 values (exact uploaded company sheet format)
      if (cats0.filter(Boolean).length >= 3) {
        cats0.forEach((cat, idx) => {
          if (cat) nextTargets[cat.key] = Math.round(parseNum(cols1[idx]));
        });
      } else if (cats1.filter(Boolean).length >= 3) {
        // Priority 2: Numbers row on top, headers row underneath
        cats1.forEach((cat, idx) => {
          if (cat) nextTargets[cat.key] = Math.round(parseNum(cols0[idx]));
        });
      } else {
        showNotice('error', 'تعذر مطابقة الصف الملصوق. الصق صف أسماء الأصناف وتحته صف الأرقام بترتيب Yogurt إلى Sauce.');
        return false;
      }
    } else {
      const tokens = splitLine(lines[0]);
      const values = tokens.map((v) => parseNum(v));
      if (values.length < 3) {
        showNotice('error', 'يرجى لصق أرقام الأصناف مفصولة بـ Tab من Excel.');
        return false;
      }
      TARGET_CATEGORIES.forEach((cat, idx) => {
        if (idx < values.length) {
          nextTargets[cat.key] = Math.round(values[idx]);
        }
      });
    }

    const total = Object.values(nextTargets).reduce((s, v) => s + v, 0);
    if (total <= 0) {
      showNotice('error', 'لم يتم العثور على أرقام صالحة في النص الملصوق.');
      return false;
    }

    setCompanyTargets(nextTargets);
    showNotice('success', `تم إدخال هدف الشركة بنجاح (الإجمالي: ${fmtInt(total)}).`);
    return true;
  };

  // Parse pasted row from Excel modal
  const handleApplyPastedTargets = () => {
    if (applyPastedCompanyText(pasteText)) {
      setPasteText('');
      setShowPasteModal(false);
    }
  };

  // Support direct Ctrl+V paste of multi-column Excel data right into any Step 1 input cell
  const handleCellPaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    const pasted = e.clipboardData?.getData('text') || '';
    if (pasted.includes('\t') || pasted.includes('\n')) {
      e.preventDefault();
      applyPastedCompanyText(pasted);
    }
  };

  // Core Zero-Remainder Distribution Calculation
  const distribution = useMemo(() => {
    // 1. Overall previous stats per delegate
    const overallByDelegate = delegatesBaseline.map((d) => {
      const totalPrevTarget = TARGET_CATEGORIES.reduce((s, c) => s + (d.prevTargets[c.key] || 0), 0);
      const totalPrevSales = TARGET_CATEGORIES.reduce((s, c) => s + (d.prevSales[c.key] || 0), 0);
      const overallAchRatio = totalPrevTarget > 0 ? totalPrevSales / totalPrevTarget : 0;
      return { totalPrevTarget, totalPrevSales, overallAchRatio };
    });

    const totalAllPrevTargets = overallByDelegate.reduce((s, x) => s + x.totalPrevTarget, 0);
    const totalAllPrevSales = overallByDelegate.reduce((s, x) => s + x.totalPrevSales, 0);
    const avgOverallAch = totalAllPrevTargets > 0 ? totalAllPrevSales / totalAllPrevTargets : 1;

    // 2. Distribute EVERY category individually with ZERO remainder
    const perDelegateCategory: Record<string, Record<string, number>> = {};
    delegatesBaseline.forEach((d) => {
      perDelegateCategory[d.code] = emptyCategoryMap();
    });

    const distributedCategoryTotals: Record<string, number> = emptyCategoryMap();
    const companyCategoryTotals: Record<string, number> = emptyCategoryMap();

    TARGET_CATEGORIES.forEach((cat) => {
      const compCatTarget = Math.round(companyTargets[cat.key] || 0);
      companyCategoryTotals[cat.key] = compCatTarget;

      const weights = delegatesBaseline.map((d, idx) => {
        const prevT = Math.max(0, d.prevTargets[cat.key] || 0);
        const prevS = Math.max(0, d.prevSales[cat.key] || 0);
        const overall = overallByDelegate[idx];

        if (weightingMode === 'sales_share') {
          if (prevS > 0) return prevS;
          return prevT > 0 ? prevT * 0.25 : 0;
        }

        // Base share is the delegate's previous target in this category (or overall share fallback)
        const baseTarget =
          prevT > 0
            ? prevT
            : overall.totalPrevTarget > 0
            ? overall.totalPrevTarget / TARGET_CATEGORIES.length
            : 1;

        let achFactor = 1;
        if (weightingMode === 'overall_performance') {
          achFactor = overall.overallAchRatio > 0 ? overall.overallAchRatio : avgOverallAch;
        } else {
          // category_performance: use category achievement when both target & sales exist, otherwise blend with overall
          if (prevT > 0 && prevS > 0) {
            achFactor = prevS / prevT;
          } else if (prevT > 0 && totalAllPrevSales > 0) {
            // If delegate had a target and 0 sales recorded in this category, keep a small floor factor (0.25) so they are reduced strongly without disappearing completely
            achFactor = 0.25;
          } else {
            achFactor = overall.overallAchRatio > 0 ? overall.overallAchRatio : 1;
          }
        }

        const clampedAch = Math.max(0.15, Math.min(2.5, achFactor));
        const adjustedWeight = baseTarget * Math.pow(clampedAch, sensitivity);
        return adjustedWeight;
      });

      const allocated = distributeExactInteger(compCatTarget, weights);
      allocated.forEach((val, idx) => {
        const code = delegatesBaseline[idx].code;
        perDelegateCategory[code][cat.key] = val;
        distributedCategoryTotals[cat.key] += val;
      });
    });

    // 3. Build Delegate Summary Rows
    const companyGrandTotal = Object.values(companyCategoryTotals).reduce((s, v) => s + v, 0);
    const distributedGrandTotal = Object.values(distributedCategoryTotals).reduce((s, v) => s + v, 0);

    const delegateSummaries = delegatesBaseline.map((d, idx) => {
      const ov = overallByDelegate[idx];
      const newTotal = TARGET_CATEGORIES.reduce((s, c) => s + (perDelegateCategory[d.code][c.key] || 0), 0);
      const achPct = ov.totalPrevTarget > 0 ? ov.overallAchRatio * 100 : 0;

      return {
        delegate: d,
        totalPrevTarget: Math.round(ov.totalPrevTarget),
        totalPrevSales: Math.round(ov.totalPrevSales),
        achPct,
        newTotal,
        newCategories: perDelegateCategory[d.code],
      };
    });

    delegateSummaries.sort(
      (a, b) => getDelegateSortOrder(a.delegate.code) - getDelegateSortOrder(b.delegate.code)
    );

    return {
      delegateSummaries,
      companyCategoryTotals,
      distributedCategoryTotals,
      companyGrandTotal,
      distributedGrandTotal,
      remainder: companyGrandTotal - distributedGrandTotal,
      totalAllPrevTargets: Math.round(totalAllPrevTargets),
      totalAllPrevSales: Math.round(totalAllPrevSales),
      avgOverallAchPct: totalAllPrevTargets > 0 ? (totalAllPrevSales / totalAllPrevTargets) * 100 : 0,
      hasPrevData: totalAllPrevTargets > 0 || totalAllPrevSales > 0,
    };
  }, [delegatesBaseline, companyTargets, weightingMode, sensitivity]);

  // Save plan to Firestore app_settings/target_distribution_state
  const handleSavePlan = async () => {
    setIsSavingPlan(true);
    try {
      const nowIso = new Date().toISOString();
      const payload: SavedDistributionDoc = {
        targetMonth,
        companyTargets,
        weightingMode,
        sensitivity,
        delegatesBaseline,
        uploadedProgressReport: uploadedProgressReport || null,
        updatedAt: nowIso,
        updatedBy: currentUser?.name || currentUser?.username || 'Admin',
      };
      await setDoc(doc(db, 'app_settings', PLAN_DOC_PATH), cleanFirestoreData(payload), { merge: true });
      setLastSavedAt(nowIso);
      showNotice('success', `تم حفظ خطة توزيع التاركت لشهر ${targetMonth} بنجاح.`);
    } catch (err) {
      logFirestoreErrorGracefully(err, PLAN_DOC_PATH);
      showNotice('error', 'تعذر حفظ خطة التاركت. تحقق من الاتصال وأعد المحاولة.');
    } finally {
      setIsSavingPlan(false);
    }
  };

  // Apply distributed targets straight to report11_targets (gated by confirmation modal)
  const handleApplyToReport11 = async () => {
    if (distribution.companyGrandTotal <= 0) {
      showNotice('error', 'أدخل هدف الشركة الجديد أولاً قبل الاعتماد.');
      return;
    }
    setIsApplyingToReport11(true);
    try {
      const batch = writeBatch(db);
      const nowIso = new Date().toISOString();
      const actor = currentUser?.name || currentUser?.username || 'Admin';

      distribution.delegateSummaries.forEach((row) => {
        const delName = row.delegate.delegateName;
        TARGET_CATEGORIES.forEach((cat) => {
          const val = Math.round(row.newCategories[cat.key] || 0);
          const safeId = `${normalizeArabic(delName).replace(/\s+/g, '_')}_${normalizeArabic(cat.key).replace(/\s+/g, '_')}`;
          batch.set(
            doc(db, 'report11_targets', safeId),
            cleanFirestoreData({
              delegateName: delName,
              categoryName: cat.key,
              monthlyTarget: val,
              monthlyTargetKg: val,
              monthlySales: 0,
              updatedAt: nowIso,
              updatedBy: actor,
            }),
            { merge: true }
          );
        });
      });

      await batch.commit();
      setShowApplyConfirmModal(false);
      await handleSavePlan();
      showNotice('success', 'تم اعتماد التاركت الجديد في صفحة التقارير لجميع المندوبين والأصناف.');
    } catch (err) {
      logFirestoreErrorGracefully(err, 'report11_targets');
      showNotice('error', 'حدث خطأ أثناء اعتماد التاركت في التقارير.');
    } finally {
      setIsApplyingToReport11(false);
    }
  };

  return (
    <div
      dir="rtl"
      className="w-full min-w-0 max-w-[1440px] mx-auto px-2.5 sm:px-4 py-3 space-y-3 text-right"
    >
      {/* Hidden File Inputs */}
      <input
        ref={companyFileInputRef}
        type="file"
        accept=".xlsx,.xls,.csv"
        className="hidden"
        onChange={handleUploadCompanyExcel}
      />
      <input
        ref={prevMonthFileInputRef}
        type="file"
        accept=".xlsx,.xls,.csv"
        className="hidden"
        onChange={handleUploadPrevMonthExcel}
      />
      <input
        ref={progressReportFileInputRef}
        type="file"
        accept=".xlsx,.xls,.csv"
        className="hidden"
        onChange={handleUploadProgressReportExcel}
      />

      {/* Top Header Bar */}
      <div
        className={`rounded-xl border p-3 sm:p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3 ${
          isDarkMode ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-200'
        }`}
      >
        <div className="flex items-start gap-2.5 min-w-0">
          <div className="w-9 h-9 rounded-lg bg-[#00a8e8]/15 text-[#0086b8] dark:text-sky-400 flex items-center justify-center shrink-0">
            <PieChart className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="font-black text-sm sm:text-base text-slate-900 dark:text-white leading-tight">
                التاركت — تقسيم هدف الشركة على المندوبين والأصناف
              </h1>
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-black bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-500/30">
                <Shield className="w-3 h-3" />
                <span>للأدمن فقط</span>
              </span>
            </div>
            <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400 mt-0.5 leading-snug">
              ارفع هدف الشركة الجديد ليتم توزيعه تلقائياً بدون باقي حسب تحقيق كل مندوب: زيادة للمحقق وتخفيض لغير المحقق لكل صنف.
              {lastSavedAt && (
                <span className="mr-1 font-mono tabular-nums text-[10px] text-slate-400" dir="ltr">
                  ({new Date(lastSavedAt).toLocaleDateString('en-CA')})
                </span>
              )}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 flex-wrap shrink-0">
          <input
            type="month"
            value={targetMonth}
            onChange={(e) => setTargetMonth(e.target.value)}
            className={`h-8 px-2 rounded-lg border text-[11px] font-mono tabular-nums font-bold ${
              isDarkMode
                ? 'bg-slate-800 border-slate-700 text-slate-100'
                : 'bg-slate-50 border-slate-200 text-slate-800'
            }`}
            title="شهر التاركت الجديد"
          />

          <button
            type="button"
            onClick={handleSavePlan}
            disabled={isSavingPlan}
            className="h-8 px-2.5 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-slate-100 dark:hover:bg-white text-white dark:text-slate-900 text-[11px] font-black inline-flex items-center gap-1 cursor-pointer disabled:opacity-60 whitespace-nowrap"
          >
            {isSavingPlan ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
            <span>حفظ الخطة</span>
          </button>

          <button
            type="button"
            onClick={() => setShowApplyConfirmModal(true)}
            disabled={distribution.companyGrandTotal <= 0}
            className="h-8 px-2.5 rounded-lg bg-[#0086b8] hover:bg-[#0073a0] text-white text-[11px] font-black inline-flex items-center gap-1 cursor-pointer disabled:opacity-50 whitespace-nowrap"
          >
            <CheckCircle2 className="w-3.5 h-3.5" />
            <span>اعتماد في التقارير</span>
          </button>
        </div>
      </div>

      {/* Inline Feedback Notice */}
      {statusNotice && (
        <div
          className={`px-3 py-2 rounded-lg border text-xs font-bold flex items-center justify-between gap-2 ${
            statusNotice.type === 'success'
              ? 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
              : statusNotice.type === 'error'
              ? 'bg-rose-50 dark:bg-rose-950/50 border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200'
              : 'bg-sky-50 dark:bg-sky-950/50 border-sky-200 dark:border-sky-800 text-sky-900 dark:text-sky-200'
          }`}
        >
          <div className="flex items-center gap-1.5">
            {statusNotice.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : statusNotice.type === 'error' ? (
              <AlertTriangle className="w-4 h-4 shrink-0" />
            ) : (
              <Info className="w-4 h-4 shrink-0" />
            )}
            <span>{statusNotice.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setStatusNotice(null)}
            className="p-0.5 hover:opacity-70 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {isLoadingInitial ? (
        <div
          className={`rounded-xl border p-8 flex items-center justify-center gap-2 text-xs font-bold ${
            isDarkMode ? 'bg-slate-900 border-slate-800 text-slate-300' : 'bg-white border-slate-200 text-slate-600'
          }`}
        >
          <Loader2 className="w-4 h-4 animate-spin text-sky-500" />
          <span>جاري تحميل بيانات المندوبين والأهداف...</span>
        </div>
      ) : (
        <>
          {/* Compact KPI Summary Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
            <div className={`rounded-xl border p-2.5 sm:p-3 ${isDarkMode ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-200'}`}>
              <span className="text-[10.5px] font-bold text-slate-500 dark:text-slate-400 block">هدف الشركة الجديد</span>
              <span className="text-base sm:text-lg font-black font-mono tabular-nums text-[#0086b8] dark:text-sky-400">
                {fmtInt(distribution.companyGrandTotal)}
              </span>
            </div>
            <div className={`rounded-xl border p-2.5 sm:p-3 ${isDarkMode ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-200'}`}>
              <span className="text-[10.5px] font-bold text-slate-500 dark:text-slate-400 block">مجموع التوزيع للمندوبين</span>
              <div className="flex items-center gap-1.5">
                <span className="text-base sm:text-lg font-black font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                  {fmtInt(distribution.distributedGrandTotal)}
                </span>
                <span className="text-[10px] font-mono tabular-nums font-bold text-emerald-600 dark:text-emerald-400">
                  (الباقي: {distribution.remainder})
                </span>
              </div>
            </div>
            <div className={`rounded-xl border p-2.5 sm:p-3 ${isDarkMode ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-200'}`}>
              <span className="text-[10.5px] font-bold text-slate-500 dark:text-slate-400 block">إجمالي تاركت الشهر الماضي</span>
              <span className="text-base sm:text-lg font-black font-mono tabular-nums text-slate-800 dark:text-slate-100">
                {fmtInt(distribution.totalAllPrevTargets)}
              </span>
            </div>
            <div className={`rounded-xl border p-2.5 sm:p-3 ${isDarkMode ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-200'}`}>
              <span className="text-[10.5px] font-bold text-slate-500 dark:text-slate-400 block">تحقيق الشهر الماضي الإجمالي</span>
              <span
                className={`text-base sm:text-lg font-black font-mono tabular-nums ${
                  distribution.avgOverallAchPct >= 100
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : distribution.avgOverallAchPct >= 80
                    ? 'text-amber-600 dark:text-amber-400'
                    : 'text-rose-600 dark:text-rose-400'
                }`}
              >
                {distribution.avgOverallAchPct.toFixed(1)}%
              </span>
            </div>
          </div>

          {/* Step 1: Company New Target Input Panel — exact 2-row sky-blue format */}
          <div
            className={`rounded-xl border p-3 space-y-2.5 ${
              isDarkMode ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-200'
            }`}
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2 border-b border-slate-100 dark:border-slate-800">
              <div className="flex items-center gap-2 min-w-0">
                <span className="w-5 h-5 rounded bg-[#00a8e8] text-white text-[11px] font-mono font-black flex items-center justify-center shrink-0">
                  1
                </span>
                <div className="min-w-0">
                  <h2 className="font-black text-xs sm:text-sm text-slate-900 dark:text-white leading-tight">
                    هدف الشركة الجديد لكل صنف (15 صنف)
                  </h2>
                  <p className="text-[10.5px] font-bold text-slate-500 dark:text-slate-400">
                    نفس تنسيق ملف الشركة: الصف الأول أسماء الأصناف والصف الثاني الأرقام (يمكنك الرفع أو اللصق المباشر في أي خانة).
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-1.5 flex-wrap shrink-0">
                <button
                  type="button"
                  onClick={() => companyFileInputRef.current?.click()}
                  className="h-7 px-2.5 rounded-lg bg-[#0086b8] hover:bg-[#0073a0] text-white text-[11px] font-black inline-flex items-center gap-1 cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>رفع Excel الشركة</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowPasteModal(true)}
                  className={`h-7 px-2.5 rounded-lg border text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer ${
                    isDarkMode
                      ? 'bg-slate-800 border-slate-700 text-slate-200 hover:bg-slate-700'
                      : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  <ClipboardPaste className="w-3.5 h-3.5" />
                  <span>لصق من Excel</span>
                </button>
                <button
                  type="button"
                  onClick={handleDownloadCompanyTemplate}
                  className={`h-7 px-2.5 rounded-lg border text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer ${
                    isDarkMode
                      ? 'bg-emerald-950/50 border-emerald-800 text-emerald-300 hover:bg-emerald-900/50'
                      : 'bg-emerald-50 border-emerald-200 text-emerald-800 hover:bg-emerald-100'
                  }`}
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>نموذج Excel</span>
                </button>
                <button
                  type="button"
                  onClick={handleLoadSampleCompanyTarget}
                  className={`h-7 px-2.5 rounded-lg border text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer ${
                    isDarkMode
                      ? 'bg-sky-950/50 border-sky-800 text-sky-300 hover:bg-sky-900/50'
                      : 'bg-sky-50 border-sky-200 text-sky-800 hover:bg-sky-100'
                  }`}
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>تحميل مثال الصورة</span>
                </button>
              </div>
            </div>

            {/* Exact 2-Row Sky-Blue Editable Table (Row 1 = Headers, Row 2 = Values) */}
            <div className="overflow-x-auto rounded-lg border border-black/30 dark:border-slate-700">
              <table className="w-full min-w-[1180px] border-collapse text-center" dir="ltr">
                <thead>
                  <tr className="bg-[#00a8e8] text-white">
                    {TARGET_CATEGORIES.map((cat) => (
                      <th
                        key={`inp_hdr_${cat.key}`}
                        className="py-2 px-1.5 border border-black/35 leading-tight align-middle"
                      >
                        <div className="text-[11px] font-black whitespace-nowrap">{cat.enLabel}</div>
                        <div className="text-[9px] font-bold text-white/85 mt-0.5 truncate">{cat.arLabel}</div>
                      </th>
                    ))}
                    <th className="py-2 px-2.5 border border-black/35 bg-[#007eb0] leading-tight align-middle whitespace-nowrap">
                      <div className="text-[11px] font-black">Total</div>
                      <div className="text-[9px] font-bold text-white/85 mt-0.5">المجموع</div>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  <tr className="bg-[#00a8e8] text-white">
                    {TARGET_CATEGORIES.map((cat) => (
                      <td
                        key={`inp_val_${cat.key}`}
                        className="p-0.5 border border-black/35 align-middle"
                      >
                        <input
                          type="text"
                          inputMode="numeric"
                          dir="ltr"
                          aria-label={cat.enLabel}
                          value={companyTargets[cat.key] ? fmtInt(companyTargets[cat.key]) : ''}
                          onPaste={handleCellPaste}
                          onChange={(e) => {
                            const v = Math.round(parseNum(e.target.value));
                            setCompanyTargets((prev) => ({ ...prev, [cat.key]: v }));
                          }}
                          placeholder="0"
                          className="w-full h-9 px-1 bg-transparent hover:bg-white/15 focus:bg-white focus:text-slate-900 rounded text-center text-[11.5px] font-mono tabular-nums font-black text-white placeholder-white/60 outline-none transition-colors"
                        />
                      </td>
                    ))}
                    <td className="px-2.5 py-2 border border-black/35 bg-[#007eb0] font-mono tabular-nums text-[12px] font-black text-white whitespace-nowrap">
                      {fmtInt(distribution.companyGrandTotal)}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>

          {/* Step 2: Weighting Controls & Previous Month Data Sync */}
          <div
            className={`rounded-xl border p-3 flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 ${
              isDarkMode ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-200'
            }`}
          >
            <div className="flex items-center gap-2 flex-wrap">
              <span className="w-5 h-5 rounded bg-emerald-600 text-white text-[11px] font-mono font-black flex items-center justify-center shrink-0">
                2
              </span>
              <span className="text-xs font-black text-slate-900 dark:text-white inline-flex items-center gap-1">
                <SlidersHorizontal className="w-3.5 h-3.5 text-emerald-600" />
                <span>معادلة التوزيع:</span>
              </span>
              <div
                className={`inline-flex items-center rounded-lg border p-0.5 flex-wrap ${
                  isDarkMode ? 'bg-slate-950 border-slate-800' : 'bg-slate-100 border-slate-200'
                }`}
              >
                {(
                  [
                    { id: 'category_performance', label: 'حسب تحقيق الصنف' },
                    { id: 'overall_performance', label: 'حسب التحقيق الإجمالي' },
                    { id: 'sales_share', label: 'حسب المبيعات الفعلية' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setWeightingMode(opt.id)}
                    className={`px-2 py-1 rounded-md text-[10.5px] font-black transition-colors cursor-pointer whitespace-nowrap ${
                      weightingMode === opt.id
                        ? 'bg-emerald-600 text-white'
                        : 'text-slate-600 dark:text-slate-300 hover:bg-white/60 dark:hover:bg-slate-800'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              {weightingMode !== 'sales_share' && (
                <div className="inline-flex items-center gap-1.5 text-[11px] font-bold text-slate-600 dark:text-slate-300">
                  <span>قوة التعديل:</span>
                  <input
                    type="range"
                    min={0.5}
                    max={2}
                    step={0.1}
                    value={sensitivity}
                    onChange={(e) => setSensitivity(Number(e.target.value))}
                    className="w-20 accent-emerald-600 cursor-pointer"
                  />
                  <span className="font-mono tabular-nums font-black text-emerald-700 dark:text-emerald-400 w-7" dir="ltr">
                    {sensitivity.toFixed(1)}×
                  </span>
                </div>
              )}
            </div>

            <div className="flex items-center gap-1.5 flex-wrap shrink-0">
              <button
                type="button"
                onClick={() => syncFromReport11Targets(false)}
                disabled={isSyncingReport11}
                className={`h-7 px-2.5 rounded-lg border text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer ${
                  isDarkMode
                    ? 'bg-slate-800 border-slate-700 text-slate-200 hover:bg-slate-700'
                    : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                }`}
              >
                <RefreshCw className={`w-3 h-3 ${isSyncingReport11 ? 'animate-spin' : ''}`} />
                <span>سحب من التقارير</span>
              </button>
              <button
                type="button"
                onClick={() => prevMonthFileInputRef.current?.click()}
                title="رفع ملف Excel بأعمدة: Code, iOrder Name والأصناف الـ 15"
                className="h-7 px-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-black inline-flex items-center gap-1 cursor-pointer"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                <span>رفع تاركت الشهر الماضي</span>
              </button>
              <button
                type="button"
                onClick={handleDownloadPrevMonthTemplate}
                title="تنزيل نموذج Excel بنفس الشكل (Code, iOrder Name, 15 صنف)"
                className={`h-7 px-2 rounded-lg border text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer ${
                  isDarkMode
                    ? 'bg-emerald-950/50 border-emerald-800 text-emerald-300 hover:bg-emerald-900/50'
                    : 'bg-emerald-50 border-emerald-200 text-emerald-800 hover:bg-emerald-100'
                }`}
              >
                <Download className="w-3 h-3" />
                <span>نموذج</span>
              </button>
              <button
                type="button"
                onClick={() => progressReportFileInputRef.current?.click()}
                title="رفع تقرير المبيعات والأهداف اليومي (تاركت، مبيعات، % لكل صنف)"
                className="h-7 px-2.5 rounded-lg bg-indigo-700 hover:bg-indigo-600 text-white text-[11px] font-black inline-flex items-center gap-1 cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>رفع تقرير المبيعات والأهداف</span>
              </button>
            </div>
          </div>

          {!distribution.hasPrevData && (
            <div
              className={`px-3 py-2 rounded-lg border text-[11px] font-bold flex items-center gap-2 ${
                isDarkMode
                  ? 'bg-amber-950/40 border-amber-800/70 text-amber-200'
                  : 'bg-amber-50 border-amber-200 text-amber-900'
              }`}
            >
              <Info className="w-4 h-4 shrink-0" />
              <span>
                لم يتم العثور على أهداف/مبيعات سابقة للمندوبين بعد — يتم الآن التوزيع بالتساوي. اضغط «سحب من التقارير» أو «رفع تاركت الشهر الماضي» أو «رفع تقرير المبيعات والأهداف».
              </span>
            </div>
          )}

          {/* Step 3: Uploaded Progress Report Excel Table (تاركت، مبيعات، %، حوافز) */}
          <ProgressReportExcelSection
            report={uploadedProgressReport}
            categories={TARGET_CATEGORIES.map((c) => ({
              key: c.key,
              enLabel: c.enLabel,
              arLabel: c.arLabel,
            }))}
            isDarkMode={isDarkMode}
            onUploadClick={() => progressReportFileInputRef.current?.click()}
            onClearReport={handleClearProgressReport}
          />

          {/* Step 4: Daily Target Matrix distributed strictly by uploaded category sales (zero remainder) */}
          <DailySalesTargetSection
            targetMonth={targetMonth}
            categories={TARGET_CATEGORIES.map((c) => ({
              key: c.key,
              enLabel: c.enLabel,
              arLabel: c.arLabel,
            }))}
            delegates={distribution.delegateSummaries.map((s) => ({
              code: s.delegate.code,
              delegateName: s.delegate.delegateName,
              iOrderName: s.delegate.iOrderName,
              prevSales: s.delegate.prevSales,
            }))}
            companyTargets={companyTargets}
            uploadedReport={uploadedProgressReport}
            isDarkMode={isDarkMode}
            onNotify={showNotice}
          />
        </>
      )}

      {/* Visual Divider Below All Existing Target Sections */}
      {isStrictAdmin && (
        <div className="pt-4">
          <div className="relative flex items-center py-4">
            <div className="flex-grow border-t-2 border-dashed border-indigo-400/60 dark:border-indigo-500/40" />
            <span
              className={`shrink-0 mx-3 px-3.5 py-1 rounded-full text-[11px] font-black border ${
                isDarkMode
                  ? 'bg-slate-900 border-indigo-500/40 text-indigo-300'
                  : 'bg-indigo-50 border-indigo-200 text-indigo-800'
              }`}
            >
              قسم جديد خاص بالأدمن فقط — تحليل مبيعات المحلات والأصناف
            </span>
            <div className="flex-grow border-t-2 border-dashed border-indigo-400/60 dark:border-indigo-500/40" />
          </div>

          <TargetSalesByShopSection
            isDarkMode={isDarkMode}
            isStrictAdmin={isStrictAdmin}
            onNotify={(msg, type = 'info') => showNotice(type, msg)}
          />
        </div>
      )}

      {/* Paste From Excel Modal */}
      {showPasteModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-3 bg-black/65 backdrop-blur-sm"
          dir="rtl"
          onClick={() => setShowPasteModal(false)}
        >
          <div
            className={`w-full max-w-lg rounded-2xl border p-4 space-y-3 shadow-2xl ${
              isDarkMode ? 'bg-slate-900 border-slate-700 text-white' : 'bg-white border-slate-200 text-slate-900'
            }`}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="font-black text-sm">لصق هدف الشركة مباشرة من Excel</h3>
              <button
                type="button"
                onClick={() => setShowPasteModal(false)}
                className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400 leading-relaxed">
              انسخ الصفين من Excel (الأصناف في الصف الأول والأرقام في الصف الثاني، أو الأرقام وحدها بترتيب Yogurt إلى Sauce) والصقهما هنا:
            </p>
            <textarea
              value={pasteText}
              onChange={(e) => setPasteText(e.target.value)}
              rows={5}
              dir="ltr"
              placeholder={'Yogurt\tFat\tESL Milk\tUHT Milk\t...\n311,840\t3,198,214\t554,166\t1,549,259\t...'}
              className={`w-full p-2.5 rounded-xl border font-mono text-xs outline-none ${
                isDarkMode
                  ? 'bg-slate-950 border-slate-700 text-white focus:border-sky-400'
                  : 'bg-slate-50 border-slate-200 text-slate-900 focus:border-sky-500'
              }`}
            />
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowPasteModal(false)}
                className="px-3.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-bold cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="button"
                onClick={handleApplyPastedTargets}
                className="px-4 py-1.5 rounded-lg bg-[#0086b8] hover:bg-[#0073a0] text-white text-xs font-black cursor-pointer"
              >
                تطبيق وتوزيع
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirmation Modal: Apply Distributed Targets into report11_targets */}
      {showApplyConfirmModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-3 bg-black/65 backdrop-blur-sm"
          dir="rtl"
          onClick={() => !isApplyingToReport11 && setShowApplyConfirmModal(false)}
        >
          <div
            className={`w-full max-w-md rounded-2xl border p-4 sm:p-5 space-y-3 shadow-2xl ${
              isDarkMode ? 'bg-slate-900 border-slate-700 text-white' : 'bg-white border-slate-200 text-slate-900'
            }`}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-sky-500/15 text-[#0086b8] dark:text-sky-400 flex items-center justify-center shrink-0">
                <CheckCircle2 className="w-5 h-5" />
              </div>
              <div>
                <h3 className="font-black text-sm">اعتماد التاركت في صفحة التقارير</h3>
                <p className="text-[11px] font-bold text-slate-500 dark:text-slate-400">شهر {targetMonth}</p>
              </div>
            </div>
            <p className="text-xs font-medium text-slate-600 dark:text-slate-300 leading-relaxed">
              سيتم تحديث أهداف جميع المندوبين ({distribution.delegateSummaries.length} مندوب × 15 صنف) بإجمالي{' '}
              <span className="font-mono tabular-nums font-black text-[#0086b8] dark:text-sky-400">
                {fmtInt(distribution.distributedGrandTotal)}
              </span>{' '}
              داخل صفحة التقارير. هل تريد المتابعة؟
            </p>
            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={isApplyingToReport11}
                onClick={() => setShowApplyConfirmModal(false)}
                className="px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-bold cursor-pointer disabled:opacity-50"
              >
                إلغاء
              </button>
              <button
                type="button"
                disabled={isApplyingToReport11}
                onClick={handleApplyToReport11}
                className="px-4 py-2 rounded-lg bg-[#0086b8] hover:bg-[#0073a0] text-white text-xs font-black inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                {isApplyingToReport11 && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>تأكيد الاعتماد</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default TargetDistributionScreen;
