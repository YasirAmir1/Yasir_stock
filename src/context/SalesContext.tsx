import React, { createContext, useContext, useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { collection, doc, setDoc, deleteDoc, writeBatch, query, where, getDocs, getDoc, runTransaction, increment, orderBy, limit } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { isQuotaExceededError, cleanFirestoreData, setGlobalQuotaExceeded, isGlobalQuotaExceeded, safeOnSnapshot, sharedOnSnapshot, logFirestoreErrorGracefully } from '../lib/firestoreUtils';
import localData from '../../data.json';
import * as XLSX from 'xlsx';
import { parseArabicDigits, parseArabicNumber, getInvoiceKey } from '../utils/numberUtils';
import { formatEnglishDate } from '../utils/dateUtils';
import { playSuccessChimeSound } from '../utils/audioUtils';
import { safeSetItem, pruneDisposableLocalStorageCaches } from '../utils/safeStorage';
import { hashPassword, isHashedPassword, verifyPasswordWithMigration } from '../utils/passwordHash';
import { logSecurityEvent } from '../utils/auditLog';
import { csrfHeaders } from '../utils/csrf';
import { parseCoordinate, parseShopLocationString, formatShopLocationString, syncCustomerRowsToSupabase, markCustomerVisitedToday, resolveShopLocationInputsBatch } from '../lib/fleetTrackingService';
import {
  UserAccount,
  DelegateTarget,
  DelegateAccount,
  SalesEntry,
  CategoryReportItem,
  ToastNotification,
  ProductItem,
  RouteItem,
  AppTab,
  GiftPromotion,
  InventoryLogRecord,
  RestockedProductItem,
  UnifiedSalesStats,
  DelegateSalesStatsBreakdown,
  PowerSavingSyncConfig,
  DebtItem,
  UnlockedDebtRecord,
  DiscountPromotion
} from '../types';
import {
  DEFAULT_RETAIL_DISCOUNT_PROMOTIONS,
  DEFAULT_WHOLESALE_DISCOUNT_PROMOTIONS,
  DEFAULT_ALL_DISCOUNT_PROMOTIONS,
  findMatchingDiscountPromotion,
  calculateDiscountedPiecePrice,
  getEffectiveEntryUnitPrice,
  isRetailPriceMode,
  getBaghdadDateYMD,
  getDiscountEndDec29YMD
} from '../utils/discountUtils';
import {
  uploadExcelToSupabaseStorage,
  uploadInvoiceImageToSupabaseStorage,
  fetchProductsFromSupabase,
  syncProductsToSupabase,
  SupabaseUploadResult
} from '../lib/supabaseService';

export interface ProcessOrderOversoldItem {
  productId?: string;
  productName: string;
  requestedUnits: number;
  availableUnits: number;
  unitsPerCarton: number;
  reason: 'insufficient_stock' | 'removed_from_inventory' | 'unavailable';
}

export interface ProcessOrderResult {
  success: boolean;
  oversoldItems?: ProcessOrderOversoldItem[];
  message?: string;
}

export const ORDERED_CATEGORY_PRIORITY = [
  'قشطة',
  'جبن بيتزا',
  'جبن 1',
  'جبن ويلي',
  'لبن',
  'حليب بطل',
  'حليب باكيت',
  'عصير',
  'دوغ',
  'دانيت',
  'حلويات',
  'خضراوات مجمدة و فنكر',
  'صوصج',
  'مربى',
];

export const getCategoryPriorityIndex = (catName?: string): number => {
  if (!catName) return 999;
  const norm = catName.trim().toLowerCase()
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/[يى]/g, 'ي')
    .replace(/\s+/g, ' ');

  // 1. Exact match check
  for (let i = 0; i < ORDERED_CATEGORY_PRIORITY.length; i++) {
    const target = ORDERED_CATEGORY_PRIORITY[i].trim().toLowerCase()
      .replace(/[أإآٱ]/g, 'ا')
      .replace(/ة/g, 'ه')
      .replace(/[يى]/g, 'ي')
      .replace(/\s+/g, ' ');

    if (norm === target) {
      return i;
    }
  }

  // 2. Contains match check
  for (let i = 0; i < ORDERED_CATEGORY_PRIORITY.length; i++) {
    const target = ORDERED_CATEGORY_PRIORITY[i].trim().toLowerCase()
      .replace(/[أإآٱ]/g, 'ا')
      .replace(/ة/g, 'ه')
      .replace(/[يى]/g, 'ي')
      .replace(/\s+/g, ' ');

    if (norm.includes(target) || target.includes(norm)) {
      return i;
    }
  }

  if (norm.includes('خضراوات') || norm.includes('خضروات') || norm.includes('فنكر')) {
    return 11;
  }

  return 999;
};

export const DEFAULT_CATEGORIES_LIST = [
  'الكل',
  'قشطة',
  'جبن بيتزا',
  'جبن 1',
  'جبن ويلي',
  'لبن',
  'حليب بطل',
  'حليب باكيت',
  'عصير',
  'دوغ',
  'دانيت',
  'حلويات',
  'خضراوات مجمدة و فنكر',
  'صوصج',
  'مربى',
  'بيتزا جاهز وبركر ومقرمش',
  'صلصات',
  'منتجات بروتين',
  'بروميلك',
  'سولاتا',
  'عصير بروتين',
  'منتج جديد',
  'برو شيك',
  'حليب دنو',
  'ماء اطفال',
];

export const EXCLUDED_DELEGATE_REPORT_CATEGORIES = [
  'الكل',
  'مربى',
  'بروميلك',
  'سولاتا',
  'عصير برتين',
  'عصير بروتين',
  'برو شيك',
  'حليب دنو',
  'ماء اطفال'
];

export const isExcludedDelegateCategory = (catName: string) => {
  if (!catName) return false;
  const norm = catName.trim().toLowerCase();
  return EXCLUDED_DELEGATE_REPORT_CATEGORIES.some(exc => 
    exc.trim().toLowerCase() === norm ||
    norm.includes(exc.trim().toLowerCase()) ||
    exc.trim().toLowerCase().includes(norm)
  );
};

// ارقام المندوبين الثابتة المحفوظة والمحمية من التغيير
export const FIXED_DELEGATE_PHONES: Record<string, string> = {
  'محمد جاسم': '07748172328',
  '60037329': '07748172328',
  'mohkala': '07748172328',

  'فيصل فؤاد': '07729268559',
  '60042245': '07729268559',
  'fslkala': '07729268559',

  'خلدون جمال': '07710664989',
  '60032667': '07710664989',
  'kldkala': '07710664989',

  'بكر بدران': '07722209322',
  '60042244': '07722209322',
  'bkrkala': '07722209322',

  'محمود يوسف': '07759228689',
  '60040892': '07759228689',
  'sbhkala': '07759228689',

  'ناجي خلف': '07748172333',
  '60037899': '07748172333',
  'najikala': '07748172333',
};

export const normalizeArabicText = (text: any): string => {
  if (text === null || text === undefined) return '';
  return String(text)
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

export const getFixedDelegatePhone = (delegateName?: string, delegateCode?: string, username?: string): string => {
  const normName = delegateName ? normalizeArabicText(delegateName) : '';
  const codeStr = delegateCode ? String(delegateCode).trim() : '';
  const userStr = username ? username.trim().toLowerCase() : '';

  for (const [key, val] of Object.entries(FIXED_DELEGATE_PHONES)) {
    if (normName && normalizeArabicText(key) === normName) return val;
    if (codeStr && key.trim() === codeStr) return val;
    if (userStr && key.trim().toLowerCase() === userStr) return val;
  }
  return '';
};

export const getBaghdadDateAndSeconds = (): { todayStr: string; timeStr: string; currentSeconds: number; hour: number } => {
  try {
    const now = new Date();
    const dateOpts: Intl.DateTimeFormatOptions = {
      timeZone: 'Asia/Baghdad',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    };
    const timeOpts: Intl.DateTimeFormatOptions = {
      timeZone: 'Asia/Baghdad',
      hour12: false,
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    };
    const dateParts = new Intl.DateTimeFormat('en-CA', dateOpts).formatToParts(now);
    const y = dateParts.find(p => p.type === 'year')?.value || '';
    const m = dateParts.find(p => p.type === 'month')?.value || '';
    const d = dateParts.find(p => p.type === 'day')?.value || '';
    const todayStr = `${y}-${m}-${d}`;

    const timeParts = new Intl.DateTimeFormat('en-US', timeOpts).formatToParts(now);
    const parsedHour = parseInt(timeParts.find(p => p.type === 'hour')?.value || '0', 10);
    const hour = Number.isFinite(parsedHour) ? parsedHour % 24 : 0;
    const minute = parseInt(timeParts.find(p => p.type === 'minute')?.value || '0', 10);
    const second = parseInt(timeParts.find(p => p.type === 'second')?.value || '0', 10);

    const timeStr = `${hour.toString().padStart(2, '0')}:${minute.toString().padStart(2, '0')}`;
    const currentSeconds = hour * 3600 + minute * 60 + second;

    return { todayStr, timeStr, currentSeconds, hour };
  } catch {
    const now = new Date();
    const todayStr = now.toISOString().split('T')[0];
    const hour = now.getHours();
    const currentSeconds = hour * 3600 + now.getMinutes() * 60 + now.getSeconds();
    const timeStr = `${hour.toString().padStart(2, '0')}:${now.getMinutes().toString().padStart(2, '0')}`;
    return { todayStr, timeStr, currentSeconds, hour };
  }
};

// Metadata defaults only — passwords are never hardcoded in client source and must live hashed in Firestore.
export const DEFAULT_DELEGATE_ACCOUNTS_ENTITIES: DelegateAccount[] = [
  { username: 'YASIR', password: '', delegateName: 'الأدمن', monthlyTargetKg: 0, isAdmin: true },
  { username: 'najikala', password: '', delegateName: 'ناجي خلف', delegateCode: '60037899', phone: '07748172333', monthlyTargetKg: 1000, isAdmin: false },
  { username: 'kldkala', password: '', delegateName: 'خلدون جمال', delegateCode: '60032667', phone: '07710664989', monthlyTargetKg: 1000, isAdmin: false },
  { username: 'mohkala', password: '', delegateName: 'محمد جاسم', delegateCode: '60037329', phone: '07748172328', monthlyTargetKg: 1000, isAdmin: false },
  { username: 'bkrkala', password: '', delegateName: 'بكر بدران', delegateCode: '60042244', phone: '07722209322', monthlyTargetKg: 1000, isAdmin: false },
  { username: 'fslkala', password: '', delegateName: 'فيصل فؤاد', delegateCode: '60042245', phone: '07729268559', monthlyTargetKg: 1000, isAdmin: false },
  { username: 'sbhkala', password: '', delegateName: 'محمود يوسف', delegateCode: '60040892', phone: '07759228689', monthlyTargetKg: 1000, isAdmin: false },
  { username: 'rafatdata', password: '', delegateName: 'رأفت جمال', monthlyTargetKg: 0, isAdmin: true, role: 'dataEntry' },
  { username: 'mohammedsauce', password: '', delegateName: 'محمد الصلصات', monthlyTargetKg: 0, isAdmin: false, role: 'sauceOnly' },
];

const DELEGATE_NAME_MAP: Record<string, string> = {
  'مندوب 1': 'ناجي خلف',
  'مندوب 2': 'خلدون جمال',
  'مندوب 3': 'محمد جاسم',
  'مندوب 4': 'بكر بدران',
  'مندوب 5': 'فيصل فؤاد',
  'مندوب 6': 'محمود يوسف',
  'صباح فرحان': 'محمود يوسف',
};

export const mapDelegateName = (name?: string | null): string => {
  const trimmed = String(name || '').trim();
  if (!trimmed) return '';
  if (DELEGATE_NAME_MAP[trimmed]) return DELEGATE_NAME_MAP[trimmed];
  if (normalizeArabicText(trimmed) === 'صباح فرحان') return 'محمود يوسف';
  return trimmed;
};

export const isExcludedReportDelegate = (name?: string | null): boolean => {
  if (!name) return false;
  const n = name.trim();
  const norm = normalizeArabicText(n);
  return (
    n === 'مندوب عام 1' ||
    n === 'مندوب عام 2' ||
    n === 'رأفت جمال' ||
    n === 'محمد الصلصات' ||
    n.toLowerCase().includes('sauce') ||
    norm.includes('شرقاط') ||
    n.toLowerCase() === 'del6'
  );
};

const THIRTY_ONE_DAYS_MS = 31 * 24 * 60 * 60 * 1000;

export interface DelegateLockStatus {
  isLocked: boolean;
  daysRemaining: number;
  setDateStr: string;
  unlockDateStr: string;
  setTimestamp: number;
}

export interface Report11CategoryTarget {
  id?: string;
  categoryName: string;
  delegateName: string;
  monthlyTarget: number;
  monthlySales: number;
  updatedAt?: string;
}

export interface Report11Config {
  workingDays: number;
  remainingDays: number;
  expiryBonusPercent?: number;
  updatedAt?: string;
  updatedBy?: string;
}

interface SalesContextType {
  currentUser: UserAccount;
  selectedDate: string;
  selectedDelegate: string;
  loginTimestamp: number;
  availableAccounts: UserAccount[];
  delegatesList: string[];
  delegateAccounts: DelegateAccount[];
  delegateTargets: DelegateTarget[];
  salesEntries: SalesEntry[];
  allSalesEntries: SalesEntry[];
  rawSavedEntries: SalesEntry[];
  savedEntries: SalesEntry[];
  categoryReports: CategoryReportItem[];
  userMessage: string | null;
  targetLockMap: Record<string, number>;
  isDarkMode: boolean;
  isLoggedIn: boolean;
  isOnline: boolean;
  pendingSyncCount: number;
  syncProgress: {
    isSyncing: boolean;
    total: number;
    completed: number;
    remaining: number;
    remainingPercentage: number;
    completedPercentage: number;
  };
  syncFailureAlert: boolean;
  isPowerSavingMode: boolean;
  isFirestoreQuotaExceeded: boolean;
  powerSavingSyncConfig: PowerSavingSyncConfig;
  updatePowerSavingSyncConfig: (config: Partial<PowerSavingSyncConfig>) => Promise<void>;
  geofenceRadiusMeters: number;
  updateGeofenceRadiusMeters: (meters: number) => Promise<boolean>;
  debts: DebtItem[];
  debtsLoaded: boolean;
  unlockedDebtRecords: UnlockedDebtRecord[];
  unlockedCustomerCodes: Record<string, boolean>;
  getCustomerDebtBlockStatus: (customerCode?: string, customerName?: string) => {
    hasDebt: boolean;
    matchedDebts: DebtItem[];
    totalDebtAmount: number;
    earliestDueDate: string;
    hasDueDebt: boolean;
    isUnlocked: boolean;
    isInvoiceBlocked: boolean;
  };
  batteryLevel: number | null;
  isBatteryCharging: boolean | null;
  toggleDarkMode: () => void;
  togglePowerSavingMode: () => void;
  setUserMessage: (msg: string | null) => void;
  loginAccount: (acc: UserAccount) => void;
  loginWithCredentials: (username: string, password: string) => Promise<{ success: boolean; error?: string }>;
  logout: () => void;
  setSelectedDelegate: (delName: string) => void;
  setSelectedDate: (dateStr: string) => void;
  saveSalesEntries: (entries: Omit<SalesEntry, 'id' | 'timestamp'>[]) => void;
  deleteSalesEntry: (id: string, options?: { suppressToast?: boolean }) => void;
  updateSalesEntry: (id: string, updatedData: Partial<SalesEntry>) => void;
  updateDelegateTarget: (delegateName: string, categoryName: string, targetKg: number) => void;
  batchUpdateDelegateTargets: (
    delegateName: string,
    targetsList: { categoryName: string; targetKg: number }[],
    monthlyTargetKg?: number,
    forceUnlock?: boolean
  ) => boolean;
  getDelegateLockStatus: (delegateName: string) => DelegateLockStatus;
  unlockDelegateTargetManually: (delegateName: string) => void;
  saveDelegateAccount: (acc: DelegateAccount) => void;
  updateDelegateIdentity: (oldName: string, newName: string, oldUsername: string, newUsername: string, newPassword: string) => Promise<void>;
  resetDelegateAccount: (username: string) => Promise<void>;
  deleteDelegateAccount: (username: string) => void;
  addDelegateAccount: (acc: DelegateAccount) => void;
  syncData: () => Promise<void>;
  toasts: ToastNotification[];
  addToast: (toast: Omit<ToastNotification, 'id' | 'timestamp'>) => void;
  removeToast: (id: string) => void;
  checkAndTriggerMilestoneToasts: (
    delegateName: string,
    prevWeightKg: number,
    newWeightKg: number,
    dailyTargetKg: number
  ) => void;
  exportBackupData: () => void;
  restoreBackupData: (backupObj: any) => boolean;
  fetchUnifiedDataFromFirestore: () => Promise<void>;
  refreshAllData: () => Promise<void>;
  isDataRefreshing: boolean;
  isNetworkDelayed: boolean;
  productsList: ProductItem[];
  inventoryStockByCode: Record<string, number>;
  importProductsFromExcel: (file: File) => Promise<void>;
  importPiecesInventoryFromExcel: (file: File) => Promise<void>;
  importRoutesFromExcel: (file: File) => Promise<void>;
  updateProduct: (id: string, updatedData: Partial<ProductItem>) => void;
  acknowledgePriceChanges: (productIds?: string[]) => Promise<void>;
  uploadProductImage: (id: string, file: File, oldImageUrl?: string) => Promise<string | null>;
  addProduct: () => Promise<void>;
  deleteProduct: (id: string) => Promise<void>;
  deleteAllProducts: () => Promise<void>;
  giftPromotions: GiftPromotion[];
  addGiftPromotion: (gift: Omit<GiftPromotion, 'id' | 'createdAt'>) => Promise<void>;
  updateGiftPromotion: (id: string, updatedData: Partial<GiftPromotion>) => Promise<void>;
  deleteGiftPromotion: (id: string) => Promise<void>;
  discountPromotions: DiscountPromotion[];
  addDiscountPromotion: (discount: Omit<DiscountPromotion, 'id' | 'createdAt'>) => Promise<void>;
  updateDiscountPromotion: (id: string, updatedData: Partial<DiscountPromotion>) => Promise<void>;
  deleteDiscountPromotion: (id: string) => Promise<void>;
  bulkUpdateDiscountDates: (customerType: 'الكل' | 'مفرد' | 'جملة', startDate: string, endDate: string) => Promise<void>;
  prefilledEntryData: { customerCode: string, customerName: string, customerAddress: string, customerType?: 'مفرد' | 'جملة', customerInvoiceType?: 'مفرد' | 'جملة', lastInvoiceToday?: Partial<SalesEntry>, isEditing?: boolean } | null;
  showQuickAdd: boolean;
  setPrefilledEntryData: (data: { customerCode: string, customerName: string, customerAddress: string, customerType?: 'مفرد' | 'جملة', customerInvoiceType?: 'مفرد' | 'جملة', lastInvoiceToday?: Partial<SalesEntry>, isEditing?: boolean } | null) => void;
  setShowQuickAdd: (show: boolean) => void;
  routes: RouteItem[];
  activeTab: AppTab;
  setActiveTab: (tab: AppTab) => void;
  countUniqueInvoices: (date: string, delegateName: string, priceMode: 'retail' | 'wholesale') => number;
  inventoryLogs: InventoryLogRecord[];
  deleteInventoryLog: (logId: string) => Promise<void>;
  resetInventory: () => Promise<void>;
  processOrder: (orderEntries: Omit<SalesEntry, 'id' | 'timestamp'>[]) => Promise<ProcessOrderResult>;
  todaySalesByProductName: Record<string, number>;
  getProductLiveStock: (prod: ProductItem) => { totalUnits: number, cartons: number, pieces: number, unitsPerCarton: number, soldToday: number };
  report11Targets: Report11CategoryTarget[];
  report11Config: Report11Config;
  calculateUnifiedSalesStats: (targetDate?: string, delegateFilter?: string) => UnifiedSalesStats;
  unifiedSalesStats: UnifiedSalesStats;
  triggerDaily9PMArchivingManually: () => Promise<void>;
  uploadExcelToSupabase: (file: File, metadata?: any) => Promise<SupabaseUploadResult>;
  uploadInvoiceImageToSupabase: (file: File | Blob, invoiceId?: string, customerName?: string) => Promise<SupabaseUploadResult>;
}

const SalesContext = createContext<SalesContextType | undefined>(undefined);

export const SalesProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const todayDateString = getBaghdadDateAndSeconds().todayStr;

  const [selectedDate, setSelectedDate] = useState<string>(todayDateString);

  const [isPowerSavingMode, setIsPowerSavingMode] = useState<boolean>(() => {
    try {
      return localStorage.getItem('is_data_saver_mode') === 'true';
    } catch {
      return false;
    }
  });

  const DEFAULT_POWER_SAVING_SYNC_CONFIG: PowerSavingSyncConfig = {
    reduceSyncFrequencyOnPowerSave: true,
    powerSaveSyncIntervalMinutes: 30, // 30 mins default when power saver is on
    normalSyncIntervalMinutes: 5,     // 5 mins default in normal mode
    autoEnableOnLowBattery: true,
    lowBatteryThresholdPercent: 20,
  };

  const [powerSavingSyncConfig, setPowerSavingSyncConfig] = useState<PowerSavingSyncConfig>(() => {
    try {
      const saved = localStorage.getItem('power_saving_sync_config');
      if (saved) {
        return { ...DEFAULT_POWER_SAVING_SYNC_CONFIG, ...JSON.parse(saved) };
      }
    } catch {}
    return DEFAULT_POWER_SAVING_SYNC_CONFIG;
  });

  const DEFAULT_GEOFENCE_RADIUS_METERS = 100;
  const sanitizeGeofenceRadiusMeters = (val: unknown): number => {
    const parsed = Math.round(Number(val));
    if (!Number.isFinite(parsed) || parsed < 1) return DEFAULT_GEOFENCE_RADIUS_METERS;
    return Math.min(parsed, 50000);
  };

  const [geofenceRadiusMeters, setGeofenceRadiusMeters] = useState<number>(() => {
    try {
      const saved = localStorage.getItem('cache_geofence_radius_meters');
      if (saved) {
        return sanitizeGeofenceRadiusMeters(saved);
      }
    } catch {}
    return DEFAULT_GEOFENCE_RADIUS_METERS;
  });

  const [debts, setDebts] = useState<DebtItem[]>([]);
  const [debtsLoaded, setDebtsLoaded] = useState<boolean>(false);
  const [unlockedDebtRecords, setUnlockedDebtRecords] = useState<UnlockedDebtRecord[]>([]);
  const [unlockedCustomerCodes, setUnlockedCustomerCodes] = useState<Record<string, boolean>>({});

  const [batteryLevel, setBatteryLevel] = useState<number | null>(null);
  const [isBatteryCharging, setIsBatteryCharging] = useState<boolean | null>(null);

  const [currentUser, setCurrentUser] = useState<UserAccount>(() => {
    const saved = localStorage.getItem('app_current_user');

    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        const mappedName = mapDelegateName(parsed.name);
        const normalizedCode =
          String(parsed.username || '').trim().toLowerCase() === 'sbhkala' ||
          mappedName === 'محمود يوسف'
            ? '60040892'
            : parsed.delegateCode;
        const normalizedUser = {
          ...parsed,
          name: mappedName,
          ...(normalizedCode !== undefined ? { delegateCode: normalizedCode } : {}),
        };
        if (normalizedCode !== parsed.delegateCode || mappedName !== parsed.name) {
          try {
            localStorage.setItem('app_current_user', JSON.stringify(normalizedUser));
          } catch {}
        }
        return normalizedUser;
      } catch (e) {
        console.error('Error restoring current user:', e);
      }
    }

    return {
      name: 'ناجي خلف',
      roleName: 'مندوب مبيعات',
      isAdmin: false,
      username: 'najikala',
      monthlyTargetKg: 1500,
      delegateCode: '60037899',
    };
  });

  const [selectedDelegate, setSelectedDelegate] = useState<string>(() => {
    try {
      const saved = localStorage.getItem('app_current_user');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed && (parsed.isAdmin || parsed.role === 'sauceOnly' || parsed.username?.toLowerCase() === 'mohammedsauce' || parsed.name === 'محمد الصلصات')) {
          return 'الكل';
        } else if (parsed && parsed.name) {
          return mapDelegateName(parsed.name);
        }
      }
    } catch (e) {}
    return 'الكل';
  });
  const [loginTimestamp, setLoginTimestamp] = useState<number>(Date.now());

  const initialLocalAccounts = Array.isArray((localData as any)?.delegate_accounts)
    ? ((localData as any).delegate_accounts as DelegateAccount[])
    : [];

  const [delegateAccounts, setDelegateAccounts] = useState<DelegateAccount[]>(
    initialLocalAccounts.length > 0
      ? initialLocalAccounts
      : DEFAULT_DELEGATE_ACCOUNTS_ENTITIES
  );

  const [delegateTargets, setDelegateTargets] = useState<DelegateTarget[]>(() => {
    try {
      const cached = localStorage.getItem('cache_delegate_targets');
      if (cached) return JSON.parse(cached);
    } catch {}
    return [];
  });

  const [salesEntries, setSalesEntries] = useState<SalesEntry[]>(() => {
    try {
      const cached = localStorage.getItem('cache_sales_entries');
      if (cached) return JSON.parse(cached);
    } catch {}
    return [];
  });

  const [allSalesEntries, setAllSalesEntries] = useState<SalesEntry[]>(() => {
    try {
      const cached = localStorage.getItem('cache_all_sales_entries');
      if (cached) return JSON.parse(cached);
    } catch {}
    return [];
  });

  const [targetLockMap, setTargetLockMap] = useState<Record<string, number>>(() => {
    try {
      const cached = localStorage.getItem('cache_target_locks');
      if (cached) return JSON.parse(cached);
    } catch {}
    return {};
  });

  const [userMessage, setUserMessage] = useState<string | null>(null);
  const [isFirestoreQuotaExceeded, setIsFirestoreQuotaExceeded] = useState<boolean>(() => {
    return isGlobalQuotaExceeded();
  });

  useEffect(() => {
    const handleQuota = () => {
      setIsFirestoreQuotaExceeded(true);
    };
    window.addEventListener('firestore-quota-exceeded', handleQuota);
    return () => window.removeEventListener('firestore-quota-exceeded', handleQuota);
  }, []);

  const [toasts, setToasts] = useState<ToastNotification[]>([]);

  const addToast = (
    toastData: Omit<ToastNotification, 'id' | 'timestamp'>
  ) => {
    const newToast: ToastNotification = {
      ...toastData,
      id: `${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
      timestamp: Date.now(),
    };

    setToasts((prev) => [newToast, ...prev].slice(0, 5));
  };

  const removeToast = (id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  };

  const handleFirestoreError = (err: any, contextName = '') => {
    if (!err) return;
    if (isQuotaExceededError(err)) {
      setGlobalQuotaExceeded();
      setIsFirestoreQuotaExceeded(true);
      console.warn(`Firestore quota reached in ${contextName}. Operating on local offline cache.`);
      try {
        const lastShown = Number(sessionStorage.getItem('quota_warning_shown') || '0');
        if (Date.now() - lastShown > 300000) {
          sessionStorage.setItem('quota_warning_shown', String(Date.now()));
          addToast({
            title: 'حصة قاعدة البيانات اليومية (Firestore Quota)',
            message: 'تم بلوغ الحد الأقصى للحصة المجانية اليومية لـ Firestore. يستمر التطبيق بالعمل بسلاسة من الذاكرة المحلية والنسخ الاحتياطية (Cache Mode).',
            type: 'info',
          });
        }
      } catch {}
    } else {
      console.error(`Firestore error in ${contextName}:`, err);
    }
  };

  const [isDataRefreshing, setIsDataRefreshing] = useState<boolean>(false);
  const [isNetworkDelayed, setIsNetworkDelayed] = useState<boolean>(false);
  const [prefilledEntryData, setPrefilledEntryData] = useState<{ customerCode: string, customerName: string, customerAddress: string, customerType?: 'مفرد' | 'جملة', customerInvoiceType?: 'مفرد' | 'جملة', lastInvoiceToday?: Partial<SalesEntry>, isEditing?: boolean } | null>(null);
  const [showQuickAdd, setShowQuickAdd] = useState(false);
  const [routes, setRoutes] = useState<RouteItem[]>(() => {
    try {
      const cached = localStorage.getItem('cache_routes');
      if (cached) {
        const parsed = JSON.parse(cached);
        if (Array.isArray(parsed) && parsed.length > 0) {
          return parsed.map((r: any) => {
            const mappedDel = mapDelegateName(r?.delegateName);
            if (normalizeArabicText(mappedDel) === 'محمود يوسف') {
              return { ...r, delegateName: 'محمود يوسف', delegateCode: r.delegateCode || '60040892' };
            }
            return mappedDel !== r?.delegateName ? { ...r, delegateName: mappedDel } : r;
          });
        }
      }
    } catch {}
    return [];
  });
  const [activeTab, setActiveTab] = useState<AppTab>(() => {
    try {
      const savedUser = localStorage.getItem('app_current_user');
      if (savedUser) {
        const u = JSON.parse(savedUser);
        const isSauce =
          u?.username?.toLowerCase() === 'mohammedsauce' ||
          u?.role === 'sauceOnly' ||
          u?.role === 'viewer' ||
          u?.name === 'محمد الصلصات';
        if (isSauce) {
          return 'item_tracking';
        }
        const isAdminOrDataEntry =
          Boolean(u?.isAdmin) ||
          u?.role === 'admin' ||
          u?.role === 'dataEntry' ||
          u?.username?.toLowerCase() === 'rafatdata' ||
          u?.name === 'الأدمن' ||
          u?.name === 'رأفت جمال';
        if (!isAdminOrDataEntry) {
          return 'penalties';
        }
      }
    } catch {
      // fallback
    }
    return 'report_11';
  });

  const normalizeNameKey = (val: string) =>
    String(val || '')
      .replace(/[\u064B-\u065F\u0670]/g, '')
      .replace(/[أإآ]/g, 'ا')
      .replace(/ة/g, 'ه')
      .replace(/ى/g, 'ي')
      .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase();

  const normalizeCodeKey = (val: string) =>
    String(val || '')
      .trim()
      .replace(/\.0+$/, '')
      .toLowerCase();

  const saveImagesBackupMap = (items: ProductItem[]) => {
    try {
      const existingRaw = localStorage.getItem('app_product_images_backup');
      const map: Record<string, string> = existingRaw ? JSON.parse(existingRaw) : {};
      items.forEach((p) => {
        if (p.imageUrl && p.imageUrl.length < 8000) {
          if (p.productCode && !/^prd-\d+$/i.test(p.productCode.trim())) {
            map[`code:${normalizeCodeKey(p.productCode)}`] = p.imageUrl;
          }
          if (p.productName) {
            map[`name:${p.productName.trim().toLowerCase()}`] = p.imageUrl;
            map[`norm:${normalizeNameKey(p.productName)}`] = p.imageUrl;
          }
        }
      });
      localStorage.setItem('app_product_images_backup', JSON.stringify(map));
    } catch {}
  };

  const DEFAULT_PRODUCTS_LIST: ProductItem[] = [
    { id: 'p1', productName: 'قشطة عربية فاخرة', unitsPerCarton: 12, totalPieces: 120, totalUnits: 120, totalCartons: 10, cartonQuantity: 12, categoryName: 'قشطة', productCode: 'QSH-001', pieceWeightKg: 0.200 },
  ];

  const [productsList, setProductsList] = useState<ProductItem[]>(() => {
    try {
      const saved = localStorage.getItem('app_products_catalog');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch {}
    return DEFAULT_PRODUCTS_LIST;
  });

  const [inventoryLogs, setInventoryLogs] = useState<InventoryLogRecord[]>(() => {
    try {
      const saved = localStorage.getItem('app_inventory_logs');
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });

  const [inventoryStockByCode, setInventoryStockByCode] = useState<Record<string, number>>(() => {
    try {
      const saved = localStorage.getItem('inventory_stock_by_code');
      if (saved) return JSON.parse(saved);
    } catch {}
    return {};
  });

  const [lastInventoryUploadTimestamp, setLastInventoryUploadTimestamp] = useState<number>(() => {
    try {
      return Number(localStorage.getItem('last_inventory_upload_timestamp') || 0);
    } catch {
      return 0;
    }
  });

  const isImportingInventoryRef = useRef<boolean>(false);

  const firebaseProductImagesRef = useRef<{
    byCode: Map<string, string>;
    byId: Map<string, string>;
    byName: Map<string, string>;
    byNorm: Map<string, string>;
  }>({
    byCode: new globalThis.Map(),
    byId: new globalThis.Map(),
    byName: new globalThis.Map(),
    byNorm: new globalThis.Map(),
  });

  const isLegacyBrokenSupabaseUrl = (url?: string): boolean => {
    const clean = String(url || '').trim().toLowerCase();
    return clean.includes('supabase.co/storage/');
  };

  const getFirebaseProductImageDocId = (prod: { id?: string; productCode?: string }): string => {
    const codeStr = String(prod.productCode || '').trim();
    if (codeStr && !/^prd-\d+$/i.test(codeStr)) {
      const safeCode = normalizeCodeKey(codeStr).replace(/[^a-z0-9_-]/gi, '_');
      if (safeCode) return `code_${safeCode}`;
    }
    const safeId = String(prod.id || '').trim().replace(/[^a-z0-9_-]/gi, '_');
    return `id_${safeId || Date.now()}`;
  };

  const resolveFirebaseImageForProduct = useCallback((prod: Partial<ProductItem>): string => {
    const maps = firebaseProductImagesRef.current;
    const codeStr = String(prod.productCode || '').trim();
    const isAutoCode = /^prd-\d+$/i.test(codeStr);
    const firebaseImg =
      (!isAutoCode && codeStr ? maps.byCode.get(normalizeCodeKey(codeStr)) : undefined) ||
      (prod.id ? maps.byId.get(String(prod.id)) : undefined) ||
      (prod.productName ? maps.byName.get(prod.productName.trim().toLowerCase()) : undefined) ||
      (prod.productName ? maps.byNorm.get(normalizeNameKey(prod.productName)) : undefined) ||
      '';

    if (firebaseImg) return firebaseImg;
    return String(prod.imageUrl || '').trim();
  }, []);

  const compressProductImageFile = async (file: File): Promise<string> => {
    if (typeof document === 'undefined' || typeof Image === 'undefined') {
      return await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = reject;
        reader.readAsDataURL(file);
      });
    }

    const rawDataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });

    return await new Promise<string>((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        const encode = (maxSide: number, quality: number): string => {
          let w = img.width || 400;
          let h = img.height || 400;
          if (w > h && w > maxSide) {
            h = Math.round((h * maxSide) / w);
            w = maxSide;
          } else if (h >= w && h > maxSide) {
            w = Math.round((w * maxSide) / h);
            h = maxSide;
          }
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, w);
          canvas.height = Math.max(1, h);
          const ctx = canvas.getContext('2d');
          if (!ctx) return rawDataUrl;
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          return canvas.toDataURL('image/jpeg', quality);
        };

        let result = encode(420, 0.78);
        if (result.length > 160000) {
          result = encode(320, 0.65);
        }
        if (result.length > 260000) {
          result = encode(260, 0.55);
        }
        resolve(result);
      };
      img.onerror = () => reject(new Error('تعذر قراءة ملف الصورة'));
      img.src = rawDataUrl;
    });
  };

  const upsertFirebaseProductImageRecord = async (
    prod: { id: string; productCode?: string; productName?: string },
    imageUrl: string
  ): Promise<void> => {
    const docId = getFirebaseProductImageDocId(prod);
    const trimmedUrl = String(imageUrl || '').trim();
    try {
      if (!trimmedUrl) {
        await deleteDoc(doc(db, 'product_images', docId)).catch(() => {});
        return;
      }
      if (isLegacyBrokenSupabaseUrl(trimmedUrl)) return;
      await setDoc(
        doc(db, 'product_images', docId),
        cleanFirestoreData({
          imageKey: docId,
          productId: prod.id,
          productCode: String(prod.productCode || '').trim(),
          productName: String(prod.productName || '').trim(),
          imageUrl: trimmedUrl,
          updatedAt: Date.now(),
        }),
        { merge: true }
      );
    } catch (err) {
      console.warn('Notice saving product_images to Firestore:', err);
    }
  };

  const parseProductDoc = useCallback((docSnap: any): ProductItem | null => {
    const data = typeof docSnap?.data === 'function' ? docSnap.data() : docSnap;
    if (!data) return null;
    const unitsPerCarton = Number(data.unitsPerCarton || data.cartonQuantity) || 12;
    const totalUnits = Number(
      data.totalUnits !== undefined
        ? data.totalUnits
        : (data.totalPieces !== undefined
            ? data.totalPieces
            : ((Number(data.totalCartons ?? data.stockCartons ?? 0)) * unitsPerCarton))
    );
    const totalCartons = data.totalCartons !== undefined
      ? Number(data.totalCartons)
      : Math.floor(totalUnits / unitsPerCarton);

    const parsed: ProductItem = {
      ...data,
      id: docSnap.id || data.id,
      productName: String(data.productName || '').trim(),
      productCode: String(data.productCode || '').trim(),
      categoryName: String(data.categoryName || 'عام').trim(),
      unitsPerCarton,
      cartonQuantity: unitsPerCarton,
      totalPieces: totalUnits,
      totalUnits,
      totalCartons,
      stockCartons: totalCartons,
      pieceWeightKg: Number(data.pieceWeightKg) || 0.2,
      retailPrice: Number(data.retailPrice) || 0,
      wholesalePrice: Number(data.wholesalePrice) || 0,
    } as ProductItem;

    const resolvedImg = resolveFirebaseImageForProduct(parsed);
    if (resolvedImg) {
      parsed.imageUrl = resolvedImg;
    }
    return parsed;
  }, [resolveFirebaseImageForProduct]);

  const [report11Targets, setReport11Targets] = useState<Report11CategoryTarget[]>(() => {
    try {
      const cached = localStorage.getItem('cache_report11_targets');
      if (cached) return JSON.parse(cached);
    } catch {}
    return [];
  });

  const [report11Config, setReport11Config] = useState<Report11Config>(() => {
    try {
      const cached = localStorage.getItem('cache_report11_config');
      if (cached) return JSON.parse(cached);
    } catch {}
    return {
      workingDays: 26,
      remainingDays: 20
    };
  });

  // Sequential & Staged loading mechanism to prevent startup freezing and sluggishness
  useEffect(() => {
    if (isPowerSavingMode) {
      if (isFirestoreQuotaExceeded || isGlobalQuotaExceeded()) return;
      let cancelled = false;
      (async () => {
        try {
          const [imgSnap, prodsSnap, invLogsSnap] = await Promise.all([
            getDocs(collection(db, 'product_images')),
            getDocs(collection(db, 'products_catalog')),
            getDocs(collection(db, 'inventory_notifications')).catch(() => null),
          ]);
          if (cancelled) return;
          const byCode = new globalThis.Map<string, string>();
          const byId = new globalThis.Map<string, string>();
          const byName = new globalThis.Map<string, string>();
          const byNorm = new globalThis.Map<string, string>();
          imgSnap.forEach((d: any) => {
            const data = d.data();
            const imgUrl = String(data?.imageUrl || '').trim();
            if (!imgUrl) return;
            const codeStr = String(data?.productCode || '').trim();
            if (codeStr && !/^prd-\d+$/i.test(codeStr)) {
              byCode.set(normalizeCodeKey(codeStr), imgUrl);
            }
            if (data?.productId) byId.set(String(data.productId), imgUrl);
            if (data?.productName) {
              byName.set(String(data.productName).trim().toLowerCase(), imgUrl);
              byNorm.set(normalizeNameKey(data.productName), imgUrl);
            }
          });
          firebaseProductImagesRef.current = { byCode, byId, byName, byNorm };
          const products: ProductItem[] = [];
          prodsSnap.forEach((d: any) => {
            const item = parseProductDoc(d);
            if (item) products.push(item);
          });
          if (products.length > 0 && !cancelled) {
            setProductsList(products);
            saveImagesBackupMap(products);
            try { localStorage.setItem('app_products_catalog', JSON.stringify(products)); } catch {}
          }
          if (invLogsSnap && !cancelled) {
            const logs: InventoryLogRecord[] = [];
            invLogsSnap.forEach((docSnap: any) => {
              const d = docSnap.data();
              if (d) {
                logs.push({
                  id: docSnap.id,
                  timestamp: d.timestamp || 0,
                  dateFormatted: d.dateFormatted || '',
                  uploaderName: d.uploaderName || 'مسؤول المخزن',
                  totalProductsCount: d.totalProductsCount || 0,
                  restockedCount: d.restockedCount || 0,
                  restockedProducts: d.restockedProducts || [],
                });
              }
            });
            logs.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
            setInventoryLogs(logs);
            if (logs.length > 0 && Number(logs[0]?.timestamp) > 0) {
              const latestLogTs = Number(logs[0].timestamp);
              setLastInventoryUploadTimestamp(prev => {
                const next = Math.max(prev, latestLogTs);
                try { localStorage.setItem('last_inventory_upload_timestamp', String(next)); } catch {}
                return next;
              });
            }
            try { localStorage.setItem('app_inventory_logs', JSON.stringify(logs)); } catch {}
          }
        } catch (err) {
          handleFirestoreError(err, 'power_save_products_fetch');
        }
      })();
      return () => { cancelled = true; };
    }

    let isCancelled = false;
    const unsubList: (() => void)[] = [];
    const timers: any[] = [];

    // Phase 1: Do not overwrite existing delegate account passwords on mount.
    // Accounts and salted password hashes are managed exclusively through AdminScreen / login migration.

    // Phase 2 (Order 1): Load & sanitize Products (T+100ms) with non-blocking chunking
    let productsSnapshotGen = 0;
    const tProducts = setTimeout(() => {
      if (isCancelled) return;
      const unsubProducts = safeOnSnapshot(
        collection(db, 'products_catalog'),
        (snapshot: any) => {
          if (isCancelled || isImportingInventoryRef.current) return;
          const currentGen = ++productsSnapshotGen;
          const docs = snapshot.docs || [];
          const products: ProductItem[] = [];

          if (docs.length > 150) {
            let pIdx = 0;
            const processProductChunk = () => {
              if (isCancelled || currentGen !== productsSnapshotGen || isImportingInventoryRef.current) return;
              const limit = Math.min(pIdx + 150, docs.length);
              for (; pIdx < limit; pIdx++) {
                const item = parseProductDoc(docs[pIdx]);
                if (item) products.push(item);
              }
              if (pIdx < docs.length) {
                setTimeout(processProductChunk, 5);
              } else if (currentGen === productsSnapshotGen && !isImportingInventoryRef.current) {
                setProductsList(products);
                saveImagesBackupMap(products);
                try { localStorage.setItem('app_products_catalog', JSON.stringify(products)); } catch {}
              }
            };
            processProductChunk();
          } else {
            docs.forEach((d: any) => {
              const item = parseProductDoc(d);
              if (item) products.push(item);
            });
            setProductsList(products);
            saveImagesBackupMap(products);
            try { localStorage.setItem('app_products_catalog', JSON.stringify(products)); } catch {}
          }
        },
        (err: any) => handleFirestoreError(err, 'products_catalog'),
        'products_catalog'
      );
      unsubList.push(unsubProducts);

      const unsubProductImages = safeOnSnapshot(
        collection(db, 'product_images'),
        (imgSnap: any) => {
          if (isCancelled) return;
          const byCode = new globalThis.Map<string, string>();
          const byId = new globalThis.Map<string, string>();
          const byName = new globalThis.Map<string, string>();
          const byNorm = new globalThis.Map<string, string>();

          (imgSnap.docs || []).forEach((d: any) => {
            const data = d.data();
            const imgUrl = String(data?.imageUrl || '').trim();
            if (!imgUrl) return;
            const codeStr = String(data?.productCode || '').trim();
            if (codeStr && !/^prd-\d+$/i.test(codeStr)) {
              byCode.set(normalizeCodeKey(codeStr), imgUrl);
            }
            if (data?.productId) {
              byId.set(String(data.productId), imgUrl);
            }
            if (data?.productName) {
              byName.set(String(data.productName).trim().toLowerCase(), imgUrl);
              byNorm.set(normalizeNameKey(data.productName), imgUrl);
            }
          });

          firebaseProductImagesRef.current = { byCode, byId, byName, byNorm };

          if (byCode.size > 0 || byId.size > 0 || byName.size > 0) {
            setProductsList((prev) => {
              let changed = false;
              const next = prev.map((p) => {
                const resolved = resolveFirebaseImageForProduct(p);
                if (resolved && resolved !== p.imageUrl) {
                  changed = true;
                  return { ...p, imageUrl: resolved, imageUpdatedAt: Date.now() };
                }
                return p;
              });
              if (changed) {
                try { localStorage.setItem('app_products_catalog', JSON.stringify(next)); } catch {}
                return next;
              }
              return prev;
            });
          }
        },
        (err: any) => handleFirestoreError(err, 'product_images'),
        'product_images'
      );
      unsubList.push(unsubProductImages);
    }, 100);
    timers.push(tProducts);

    // Phase 2 (Order 1): Load & sanitize Routes immediately (T+20ms) for instant display
    const tRoutes = setTimeout(() => {
      if (isCancelled) return;
      const unsubRoutes = safeOnSnapshot(
        query(collection(db, 'routes')),
        (snap: any) => {
          if (isCancelled) return;
          const docs = snap.docs || [];
          const loaded: RouteItem[] = [];

          const parseRouteDoc = (d: any) => {
            const data = d.data();
            if (!data) return null;
            return {
              ...data,
              id: d.id,
              customerName: String(data.customerName || '').trim(),
              customerCode: String(data.customerCode || '').trim(),
              customerAddress: String(data.customerAddress || '').trim(),
              customerPhone: data.customerPhone ? String(data.customerPhone).trim() : '',
              delegateName: mapDelegateName(String(data.delegateName || '').trim()),
              delegateCode: String(data.delegateCode || '').trim(),
              path: String(data.path || '').trim(),
              customerType: data.customerType || 'مفرد',
              position: typeof data.position === 'number' ? data.position : 0,
              isTemporaryOverride: Boolean(data.isTemporaryOverride || data.is_temporary_override),
              tempAssignedDay: data.tempAssignedDay || data.assigned_day || '',
              overrideExpiresAt: Number(data.overrideExpiresAt || data.override_expires_at) || 0,
              originalPath: data.originalPath || data.path || '',
              isLocationExempt: Boolean(data.isLocationExempt || data.is_location_exempt),
              locationExemptExpiresAt: Number(data.locationExemptExpiresAt || data.location_exempt_expires_at) || 0,
              latitude: parseCoordinate(data.latitude),
              longitude: parseCoordinate(data.longitude),
              shopLocation: data.shopLocation ? String(data.shopLocation).trim() : '',
              repLocationSaved: Boolean(data.repLocationSaved),
              locationClearedAt: Number(data.locationClearedAt) || 0,
              visitedToday: Boolean(data.visitedToday ?? data.visited_today),
            } as RouteItem;
          };

          if (docs.length > 200) {
            let rIdx = 0;
            const processRouteChunk = () => {
              if (isCancelled) return;
              const limit = Math.min(rIdx + 200, docs.length);
              for (; rIdx < limit; rIdx++) {
                const item = parseRouteDoc(docs[rIdx]);
                if (item) loaded.push(item);
              }
              if (rIdx < docs.length) {
                setTimeout(processRouteChunk, 5);
              } else {
                setRoutes(loaded);
                try { localStorage.setItem('cache_routes', JSON.stringify(loaded)); } catch {}
              }
            };
            processRouteChunk();
          } else {
            docs.forEach((d: any) => {
              const item = parseRouteDoc(d);
              if (item) loaded.push(item);
            });
            setRoutes(loaded);
            try { localStorage.setItem('cache_routes', JSON.stringify(loaded)); } catch {}
          }
        },
        (err: any) => handleFirestoreError(err, 'routes'),
        'routes'
      );
      unsubList.push(unsubRoutes);
    }, 450);
    timers.push(tRoutes);

    // Phase 4 (Order 3): Load Inventory Notifications (T+850ms)
    const tInventory = setTimeout(() => {
      if (isCancelled) return;
      const unsubInventory = safeOnSnapshot(
        collection(db, 'inventory_notifications'),
        (snapshot: any) => {
          if (isCancelled) return;
          const logs: InventoryLogRecord[] = [];
          snapshot.forEach((docSnap: any) => {
            const d = docSnap.data();
            if (d) {
              logs.push({
                id: docSnap.id,
                timestamp: d.timestamp || 0,
                dateFormatted: d.dateFormatted || '',
                uploaderName: d.uploaderName || 'مسؤول المخزن',
                totalProductsCount: d.totalProductsCount || 0,
                restockedCount: d.restockedCount || 0,
                restockedProducts: d.restockedProducts || [],
              });
            }
          });
          logs.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
          setInventoryLogs(logs);
          if (logs.length > 0 && Number(logs[0]?.timestamp) > 0) {
            const latestLogTs = Number(logs[0].timestamp);
            setLastInventoryUploadTimestamp(prev => {
              const next = Math.max(prev, latestLogTs);
              try { localStorage.setItem('last_inventory_upload_timestamp', String(next)); } catch {}
              return next;
            });
          }
          try { localStorage.setItem('app_inventory_logs', JSON.stringify(logs)); } catch {}
        },
        (err: any) => handleFirestoreError(err, 'inventory_notifications'),
        'inventory_notifications'
      );
      unsubList.push(unsubInventory);
    }, 850);
    timers.push(tInventory);

    // Phase 5 (Order 4): Load Inventory Stock (T+1150ms)
    const tStock = setTimeout(() => {
      if (isCancelled) return;
      const unsubStock = safeOnSnapshot(
        doc(db, 'app_settings', 'inventory_stock'),
        (snap: any) => {
          if (isCancelled) return;
          if (snap.exists()) {
            const data = snap.data();
            if (data && data.stockByCode) {
              setInventoryStockByCode(data.stockByCode);
              try { localStorage.setItem('inventory_stock_by_code', JSON.stringify(data.stockByCode)); } catch {}
            }
            if (typeof data?.updatedAt === 'number' && data.updatedAt > 0) {
              setLastInventoryUploadTimestamp(prev => {
                const next = Math.max(prev, data.updatedAt);
                try { localStorage.setItem('last_inventory_upload_timestamp', String(next)); } catch {}
                return next;
              });
            }
          }
        },
        (err: any) => console.error('Error fetching inventory_stock setting:', err),
        'inventory_stock'
      );
      unsubList.push(unsubStock);
    }, 1150);
    timers.push(tStock);

    // Phase 6: Report 11 Targets and Config (T+1350ms)
    const tReport11 = setTimeout(() => {
      if (isCancelled) return;
      
      const unsubTargets = sharedOnSnapshot(
        'col:report11_targets',
        collection(db, 'report11_targets'),
        (snapshot: any) => {
          const normCat = (cat: string) => {
            const c = normalizeArabicText(cat);
            if (c === 'زبادي' || c === 'خاثر' || c === 'البان' || c === 'ماست') return 'لبن';
            if (c === 'كل انواع الجبن العادي' || c === 'جبن1') return 'جبن 1';
            if (c === 'مقرمش وبركر وبيتزا جاهز') return 'بيتزا جاهز وبركر ومقرمش';
            if (c.includes('خضراوات') || c.includes('خضروات') || c.includes('فنكر') || c.includes('فنجر')) return 'خضراوات مجمدة و فنكر';
            return c;
          };
          const dedupedMap = new Map<string, Report11CategoryTarget>();
          snapshot.forEach((docSnap: any) => {
            const data = docSnap.data() as Report11CategoryTarget;
            if (data && data.delegateName && data.categoryName) {
              const mappedDelName = mapDelegateName(data.delegateName);
              const item: Report11CategoryTarget = { ...data, delegateName: mappedDelName, id: docSnap.id };
              const key = `${normalizeArabicText(mappedDelName)}__${normCat(data.categoryName)}`;
              const existing = dedupedMap.get(key);
              if (!existing) {
                dedupedMap.set(key, item);
              } else {
                const tsNew = Date.parse(String(item.updatedAt || '')) || 0;
                const tsOld = Date.parse(String(existing.updatedAt || '')) || 0;
                if (tsNew > tsOld) {
                  dedupedMap.set(key, item);
                } else if (tsNew === tsOld) {
                  const sumNew = (Number(item.monthlyTarget) || 0) + (Number(item.monthlySales) || 0);
                  const sumOld = (Number(existing.monthlyTarget) || 0) + (Number(existing.monthlySales) || 0);
                  if (sumNew > sumOld) dedupedMap.set(key, item);
                }
              }
            }
          });
          const list = Array.from(dedupedMap.values());
          setReport11Targets(list);
          try { localStorage.setItem('cache_report11_targets', JSON.stringify(list)); } catch {}
        },
        (err: any) => logFirestoreErrorGracefully(err, 'report11_targets'),
        'report11_targets_context'
      );
      unsubList.push(unsubTargets);

      const unsubConfig = safeOnSnapshot(
        doc(db, 'app_settings', 'report11_config'),
        (snap: any) => {
          if (snap.exists()) {
            const data = snap.data() as Report11Config;
            if (data) {
              setReport11Config(prev => ({
                workingDays: typeof data.workingDays === 'number' ? data.workingDays : prev.workingDays,
                remainingDays: typeof data.remainingDays === 'number' ? data.remainingDays : prev.remainingDays,
                updatedAt: data.updatedAt,
                updatedBy: data.updatedBy
              }));
              try { localStorage.setItem('cache_report11_config', JSON.stringify(data)); } catch {}
            }
          }
        },
        (err: any) => logFirestoreErrorGracefully(err, 'report11_config'),
        'report11_config_context'
      );
      unsubList.push(unsubConfig);
    }, 1350);
    timers.push(tReport11);

    return () => {
      isCancelled = true;
      timers.forEach(t => clearTimeout(t));
      unsubList.forEach(unsub => {
        try { unsub(); } catch {}
      });
    };
  }, [isPowerSavingMode, isFirestoreQuotaExceeded]);

  const todaySalesByProductName = useMemo(() => {
    const map: Record<string, number> = {};
    const todayBaghdad = getBaghdadDateAndSeconds().todayStr;

    // Use allSalesEntries which is already synced with Firestore
    allSalesEntries.forEach(entry => {
      if (entry.dateString === todayBaghdad && entry.status !== 'cancelled') {
        const nameKey = normalizeNameKey(entry.productName || '');
        if (nameKey) {
          map[nameKey] = (map[nameKey] || 0) + (Number(entry.quantity) || 0);
        }
      }
    });
    return map;
  }, [allSalesEntries]);

  const getProductLiveStock = useCallback((prod: ProductItem) => {
    const nameKey = normalizeNameKey(prod.productName || '');
    const soldToday = todaySalesByProductName[nameKey] || 0;
    const unitsPerCarton = Number(prod.unitsPerCarton || prod.cartonQuantity) || 12;

    const baselineUnits = Number(
      prod.totalUnits !== undefined
        ? prod.totalUnits
        : (prod.totalPieces !== undefined
            ? prod.totalPieces
            : ((Number(prod.totalCartons ?? prod.stockCartons ?? 0)) * unitsPerCarton))
    );

    // المتبقي في المخزن = (إجمالي المخزون - المبيعات المسجلة اليوم بعد آخر رفع جرد)
    const liveTotalUnits = Math.max(0, baselineUnits - soldToday);
    const cartons = Math.floor(liveTotalUnits / unitsPerCarton);
    const pieces = liveTotalUnits % unitsPerCarton;

    return {
      totalUnits: liveTotalUnits,
      cartons,
      pieces,
      unitsPerCarton,
      soldToday
    };
  }, [todaySalesByProductName]);

  const deleteInventoryLog = async (logId: string) => {
    try {
      await deleteDoc(doc(db, 'inventory_notifications', logId));
      setInventoryLogs(prev => {
        const next = prev.filter(l => l.id !== logId);
        try { localStorage.setItem('app_inventory_logs', JSON.stringify(next)); } catch {}
        return next;
      });
      setUserMessage('تم حذف عملية الجرد بنجاح 🗑️');
    } catch (err) {
      console.error('Error deleting inventory log:', err);
      setUserMessage('حدث خطأ أثناء حذف العملية');
    }
  };

  const importProductsFromExcel = async (file: File) => {
    try {
      const data = await file.arrayBuffer();
      const workbook = XLSX.read(data, { type: 'array' });
      const normalizeExcelHeader = (h: any): string =>
        String(h ?? '')
          .replace(/[\u200E\u200F\u202A-\u202E\u00A0]/g, ' ')
          .replace(/[\r\n]+/g, ' ')
          .replace(/[\u064B-\u065F\u0670]/g, '')
          .replace(/[أإآٱ]/g, 'ا')
          .replace(/ة/g, 'ه')
          .replace(/[يى]/g, 'ي')
          .replace(/\s+/g, ' ')
          .trim()
          .toLowerCase();

      // Find the first worksheet that has non-empty tabular rows and detect the real header row
      let jsonData: Record<string, any>[] = [];
      for (const sheetName of workbook.SheetNames) {
        const ws = workbook.Sheets[sheetName];
        if (!ws) continue;
        const rawMatrix = XLSX.utils.sheet_to_json<any[]>(ws, { header: 1, defval: '' });
        if (!rawMatrix || rawMatrix.length === 0) continue;

        const headerHints = [
          'اسم المنتج', 'المنتج', 'اسم الماده', 'كود المنتج', 'كود', 'المخزن',
          'الكميه', 'كارتون', 'كرتون', 'سعر', 'الصنف', 'product', 'stock', 'code', 'qty'
        ];
        let headerRowIdx = -1;
        const scanLimit = Math.min(rawMatrix.length, 15);
        for (let r = 0; r < scanLimit; r++) {
          const rowArr = rawMatrix[r];
          if (!Array.isArray(rowArr)) continue;
          const matches = rowArr.filter(cell => {
            const normCell = normalizeExcelHeader(cell);
            return normCell.length > 0 && headerHints.some(hint => normCell.includes(hint));
          }).length;
          if (matches >= 2) {
            headerRowIdx = r;
            break;
          }
        }
        if (headerRowIdx === -1) {
          headerRowIdx = rawMatrix.findIndex(r => Array.isArray(r) && r.some(c => String(c ?? '').trim() !== ''));
        }
        if (headerRowIdx === -1) continue;

        const headers = (rawMatrix[headerRowIdx] || []).map((h, idx) => {
          const cleaned = String(h ?? '').replace(/[\u200E\u200F\u00A0]/g, ' ').replace(/[\r\n]+/g, ' ').trim();
          return cleaned || `__COL_${idx}`;
        });

        const rowsFromMatrix: Record<string, any>[] = [];
        for (let r = headerRowIdx + 1; r < rawMatrix.length; r++) {
          const rowArr = rawMatrix[r];
          if (!Array.isArray(rowArr) || !rowArr.some(c => String(c ?? '').trim() !== '')) continue;
          const rowObj: Record<string, any> = {};
          headers.forEach((h, cIdx) => {
            const cellVal = rowArr[cIdx];
            if (
              rowObj[h] === undefined ||
              rowObj[h] === null ||
              (String(rowObj[h]).trim() === '' &&
                cellVal !== undefined &&
                cellVal !== null &&
                String(cellVal).trim() !== '')
            ) {
              rowObj[h] = cellVal;
            }
          });
          rowsFromMatrix.push(rowObj);
        }
        if (rowsFromMatrix.length > 0) {
          jsonData = rowsFromMatrix;
          break;
        }
      }

      // Fetch authoritative existing products from Firestore first so images are preserved
      // even if local React state or localStorage lacked them
      let oldProductsSnap: any = null;
      const firestoreProducts: ProductItem[] = [];
      try {
        oldProductsSnap = await getDocs(collection(db, 'products_catalog'));
        oldProductsSnap.forEach((d: any) => {
          const item = d.data() as ProductItem;
          if (item) {
            firestoreProducts.push({ ...item, id: d.id });
          }
        });
      } catch (snapErr) {
        console.warn('Could not pre-fetch Firestore products before import:', snapErr);
      }

      const existingImagesByCode = new globalThis.Map<string, string>();
      const existingImagesByName = new globalThis.Map<string, string>();
      const existingImagesByNormName = new globalThis.Map<string, string>();
      const existingProductsByCode = new globalThis.Map<string, ProductItem>();
      const existingProductsByName = new globalThis.Map<string, ProductItem>();
      const existingProductsByNormName = new globalThis.Map<string, ProductItem>();

      // Seed image maps from persistent backup first (lowest priority)
      try {
        const backupRaw = localStorage.getItem('app_product_images_backup');
        if (backupRaw) {
          const backupMap = JSON.parse(backupRaw) as Record<string, string>;
          Object.entries(backupMap).forEach(([k, url]) => {
            if (!url) return;
            if (k.startsWith('code:')) existingImagesByCode.set(k.slice(5), url);
            else if (k.startsWith('name:')) existingImagesByName.set(k.slice(5), url);
            else if (k.startsWith('norm:')) existingImagesByNormName.set(k.slice(5), url);
          });
        }
      } catch {}

      const registerExistingProduct = (p: ProductItem) => {
        const codeStr = String(p.productCode || '').trim();
        const isAutoCode = /^prd-\d+$/i.test(codeStr);
        if (codeStr && !isAutoCode) {
          const codeKey = normalizeCodeKey(codeStr);
          const prevByCode = existingProductsByCode.get(codeKey);
          if (!prevByCode || (!prevByCode.imageUrl && p.imageUrl)) {
            existingProductsByCode.set(codeKey, p);
          }
          if (p.imageUrl) {
            existingImagesByCode.set(codeKey, p.imageUrl);
          }
        }
        if (p.productName) {
          const exactNameKey = String(p.productName).trim().toLowerCase();
          const normNameKey = normalizeNameKey(p.productName);
          const prevByName = existingProductsByName.get(exactNameKey);
          if (!prevByName || (!prevByName.imageUrl && p.imageUrl)) {
            existingProductsByName.set(exactNameKey, p);
          }
          const prevByNorm = existingProductsByNormName.get(normNameKey);
          if (!prevByNorm || (!prevByNorm.imageUrl && p.imageUrl)) {
            existingProductsByNormName.set(normNameKey, p);
          }
          if (p.imageUrl) {
            existingImagesByName.set(exactNameKey, p.imageUrl);
            existingImagesByNormName.set(normNameKey, p.imageUrl);
          }
        }
      };

      // Register both local state, Firestore snapshot, and Firebase product_images collection
      productsList.forEach(registerExistingProduct);
      firestoreProducts.forEach(registerExistingProduct);
      firebaseProductImagesRef.current.byCode.forEach((url, k) => existingImagesByCode.set(k, url));
      firebaseProductImagesRef.current.byName.forEach((url, k) => existingImagesByName.set(k, url));
      firebaseProductImagesRef.current.byNorm.forEach((url, k) => existingImagesByNormName.set(k, url));

      const rawParsedProducts: ProductItem[] = jsonData.map((row, index) => {
        const rowKeys = Object.keys(row);
        const normKeyMap = new globalThis.Map<string, string>();
        rowKeys.forEach(k => {
          const nk = normalizeExcelHeader(k);
          if (nk && !normKeyMap.has(nk)) normKeyMap.set(nk, k);
        });

        const findCell = (matchers: string[], excludedSubstrings: string[] = []): { found: boolean; value: any } => {
          // 1. Exact key or normalized exact header match
          for (const m of matchers) {
            if (row[m] !== undefined && row[m] !== null && String(row[m]).trim() !== '') {
              return { found: true, value: row[m] };
            }
            const origKey = normKeyMap.get(normalizeExcelHeader(m));
            if (origKey && row[origKey] !== undefined && row[origKey] !== null && String(row[origKey]).trim() !== '') {
              return { found: true, value: row[origKey] };
            }
          }
          // 2. Normalized substring match (skipping explicitly excluded headers)
          for (const m of matchers) {
            const normM = normalizeExcelHeader(m);
            if (!normM) continue;
            for (const origKey of rowKeys) {
              const normK = normalizeExcelHeader(origKey);
              if (!normK) continue;
              if (excludedSubstrings.some(ex => normK.includes(normalizeExcelHeader(ex)))) continue;
              if (normK.includes(normM)) {
                const val = row[origKey];
                if (val !== undefined && val !== null && String(val).trim() !== '') {
                  return { found: true, value: val };
                }
              }
            }
          }
          return { found: false, value: undefined };
        };

        const nameCell = findCell([
          'اسم المنتج', 'المنتج', 'اسم المادة', 'المادة', 'اسم الصنف', 'اسم', 'Product Name', 'Product', 'Item Name'
        ]);
        const codeCell = findCell([
          'كود المنتج', 'كود الصنف', 'كود المادة', 'الكود', 'كود', 'رمز المنتج', 'رمز المادة', 'الرمز', 'رمز',
          'Product Code', 'ProductCode', 'Item Code', 'ItemCode', 'SKU', 'Code'
        ]);

        const rawProductName = nameCell.found ? String(nameCell.value).trim() : '';
        const explicitProductCode = codeCell.found ? codeCell.value : undefined;
        const cleanedExplicitCode =
          explicitProductCode !== undefined && explicitProductCode !== null
            ? parseArabicDigits(String(explicitProductCode)).trim().replace(/\.0+$/, '')
            : '';
        const hasExplicitCode = cleanedExplicitCode !== '';
        const candidateCode = hasExplicitCode ? cleanedExplicitCode : `PRD-${100 + index}`;

        const codeKey = normalizeCodeKey(candidateCode);
        const isAutoCode = !hasExplicitCode || /^prd-\d+$/i.test(candidateCode);
        const exactNameKey = rawProductName.trim().toLowerCase();
        const normNameKey = normalizeNameKey(rawProductName);

        // Match existing product by exact SKU first.
        // Only fall back to product name if the row has no explicit SKU OR the name-matched existing item
        // does not belong to a different explicit SKU (prevents e.g. 30014880 from colliding with another SKU).
        const matchedByCode = !isAutoCode ? existingProductsByCode.get(codeKey) : undefined;
        const nameCandidate =
          (exactNameKey ? existingProductsByName.get(exactNameKey) : undefined) ||
          (normNameKey ? existingProductsByNormName.get(normNameKey) : undefined);
        const nameCandidateCode = nameCandidate ? String(nameCandidate.productCode || '').trim() : '';
        const nameCandidateIsAuto = !nameCandidateCode || /^prd-\d+$/i.test(nameCandidateCode);
        const canUseNameCandidate =
          Boolean(nameCandidate) &&
          (isAutoCode || nameCandidateIsAuto || normalizeCodeKey(nameCandidateCode) === codeKey);
        const matchedExisting = matchedByCode || (canUseNameCandidate ? nameCandidate : undefined);

        const productName = rawProductName || matchedExisting?.productName || `منتج ${index + 1}`;
        const productCode = hasExplicitCode ? candidateCode : (matchedExisting?.productCode || candidateCode);

        const cartonQtyCell = findCell([
          'عدد بالكارتون', 'عدد في الكارتون', 'عدد الكارتون', 'العدد بالكرتون', 'العدد بالكارتون',
          'التعبئة', 'تعبئة الكارتون', 'قطع بالكارتون', 'Carton Qty', 'Units Per Carton', 'Pack'
        ], ['سعر', 'متوفر', 'مخزن', 'رصيد']);
        const unitsPerCarton = cartonQtyCell.found
          ? (parseArabicNumber(cartonQtyCell.value) || matchedExisting?.unitsPerCarton || matchedExisting?.cartonQuantity || 12)
          : (matchedExisting?.unitsPerCarton || matchedExisting?.cartonQuantity || 12);

        const categoryCell = findCell([
          'صنف المنتج', 'الصنف', 'الفئة', 'التصنيف', 'المجموعة', 'Category'
        ], ['كود', 'اسم']);
        const categoryName = categoryCell.found
          ? String(categoryCell.value).trim()
          : (matchedExisting?.categoryName || 'قشطة');

        const weightCell = findCell([
          'وزن القطعة الواحدة', 'وزن القطعة', 'الوزن', 'Piece Weight', 'Weight'
        ]);
        const pieceWeightKg = weightCell.found
          ? (parseArabicNumber(weightCell.value) || matchedExisting?.pieceWeightKg || 0.2)
          : (matchedExisting?.pieceWeightKg || 0.2);

        const retailCell = findCell([
          'سعر القطعة مفرد', 'سعر  القطعة مفرد', 'سعر المفرد', 'سعر مفرد', 'المفرد', 'Retail Price', 'Retail'
        ]);
        const retailPrice = retailCell.found
          ? parseArabicNumber(retailCell.value)
          : (Number(matchedExisting?.retailPrice) || 0);

        const wholesaleCell = findCell([
          'سعر القطعة جملة', 'سعر الجملة', 'سعر جملة', 'الجملة', 'Wholesale Price', 'Wholesale'
        ]);
        const wholesalePrice = wholesaleCell.found
          ? parseArabicNumber(wholesaleCell.value)
          : (Number(matchedExisting?.wholesalePrice) || 0);

        // Matching all possible headers for current store cartons (excluding pack-size, price, and sales columns)
        const stockCell = findCell([
          'المخزن الحالي (كارتون)',
          'المخزن الحالي(كارتون)',
          'المخزن الحالي (كرتون)',
          'المخزن الحالي',
          'المخزون الحالي',
          'المخزون',
          'عدد الكارتون المتوفر بالمخزن',
          'عدد الكراتين المتوفر بالمخزن',
          'عدد الكارتون بالمخزن',
          'عدد كارتون بالمخزن',
          'كارتون بالمخزن',
          'اجمالي الكراتين',
          'إجمالي الكراتين',
          'اجمالي الكارتون',
          'إجمالي الكارتون',
          'الكمية المتوفرة',
          'الكمية الموجودة',
          'الكمية المتبقية',
          'الكمية بالكارتون',
          'الكمية (كارتون)',
          'الكمية (كرتون)',
          'الكمية بالكرتون',
          'الرصيد الحالي',
          'رصيد المخزن',
          'الرصيد (كارتون)',
          'الرصيد المتوفر',
          'الرصيد',
          'رصيد',
          'المتوفر بالمخزن',
          'المتوفر',
          'الموجود',
          'موجود',
          'المتبقي',
          'الباقي',
          'بالمخزن',
          'في المخزن',
          'كمية المخزن',
          'العدد المتوفر',
          'العدد الموجود',
          'المخزن',
          'عدد الكراتين',
          'كراتين',
          'كارتون متوفر',
          'كارتون',
          'كرتون',
          'الكمية',
          'كمية',
          'Current Stock',
          'Available Stock',
          'Available',
          'In Stock',
          'On Hand',
          'Balance',
          'Inventory',
          'Total Cartons',
          'Stock Cartons',
          'Stock',
          'Cartons',
          'Carton',
          'Quantity',
          'Remaining',
          'Remain',
          'Qty'
        ], [
          'عدد بالكارتون', 'عدد في الكارتون', 'العدد بالكرتون', 'العدد بالكارتون', 'قطع بالكارتون',
          'تعبئة', 'سعر', 'كود', 'وزن', 'مباع', 'مبيعات', 'مرتجع', 'راجع', 'تالف',
          'مطلوب', 'مقترح', 'هدف', 'تاركت', 'متوسط', 'معدل', 'بالقطعة', 'عدد القطع'
        ]);
        const piecesStockCell = !stockCell.found
          ? findCell([
              'الكمية بالقطعة', 'الرصيد بالقطعة', 'عدد القطع المتوفر', 'عدد القطع بالمخزن',
              'اجمالي القطع', 'إجمالي القطع', 'القطع المتوفرة', 'Total Pieces', 'Pieces', 'Units'
            ], ['سعر', 'وزن', 'كارتون', 'كرتون', 'تعبئة', 'مباع', 'مبيعات', 'مرتجع', 'تالف'])
          : { found: false, value: undefined };

        const stockCartonsNum = stockCell.found
          ? Math.max(0, parseArabicNumber(stockCell.value))
          : piecesStockCell.found
            ? Math.max(0, parseArabicNumber(piecesStockCell.value) / (unitsPerCarton || 1))
            : (matchedExisting ? Math.max(0, Number(matchedExisting.totalCartons ?? matchedExisting.stockCartons ?? 0)) : 0);

        const imageCell = findCell(['صورة', 'صورة المنتج', 'رابط الصورة', 'Image', 'imageUrl']);
        let imageUrl = imageCell.found ? String(imageCell.value).trim() : '';
        if (!imageUrl) {
          const fbImage =
            (!isAutoCode ? firebaseProductImagesRef.current.byCode.get(codeKey) : undefined) ||
            (matchedExisting?.id ? firebaseProductImagesRef.current.byId.get(matchedExisting.id) : undefined) ||
            (exactNameKey ? firebaseProductImagesRef.current.byName.get(exactNameKey) : undefined) ||
            (normNameKey ? firebaseProductImagesRef.current.byNorm.get(normNameKey) : undefined);
          imageUrl =
            fbImage ||
            matchedExisting?.imageUrl ||
            (!isAutoCode ? existingImagesByCode.get(codeKey) : undefined) ||
            (exactNameKey ? existingImagesByName.get(exactNameKey) : undefined) ||
            (normNameKey ? existingImagesByNormName.get(normNameKey) : undefined) ||
            '';
        }

        const totalPieces = Math.round(stockCartonsNum * unitsPerCarton);
        const isAvailableBool = row['isAvailable'] !== false;
        const isVisibleBool = isAvailableBool && totalPieces >= (5 * unitsPerCarton);

        const prodId = matchedExisting ? matchedExisting.id : `prod_${Date.now()}_${index}`;

        let prevRetail = matchedExisting?.previousRetailPrice;
        let prevWholesale = matchedExisting?.previousWholesalePrice;
        let priceUpdatedAt = matchedExisting?.priceUpdatedAt;
        const imageUpdatedAt = matchedExisting?.imageUpdatedAt;

        if (matchedExisting) {
          const oldRetail = Number(matchedExisting.retailPrice) || 0;
          const oldWholesale = Number(matchedExisting.wholesalePrice) || 0;
          const newRetail = Number(retailPrice) || 0;
          const newWholesale = Number(wholesalePrice) || 0;

          const retailChanged = newRetail > 0 && oldRetail > 0 && newRetail !== oldRetail;
          const wholesaleChanged = newWholesale > 0 && oldWholesale > 0 && newWholesale !== oldWholesale;

          if (retailChanged || wholesaleChanged) {
            prevRetail = oldRetail;
            prevWholesale = oldWholesale;
            priceUpdatedAt = Date.now();
          }
        }

        return {
          id: prodId,
          productName,
          unitsPerCarton,
          cartonQuantity: unitsPerCarton,
          totalPieces,
          totalUnits: totalPieces,
          totalCartons: stockCartonsNum,
          initialStockCartons: stockCartonsNum,
          stockCartons: stockCartonsNum,
          categoryName,
          productCode,
          pieceWeightKg,
          retailPrice,
          wholesalePrice,
          previousRetailPrice: prevRetail,
          previousWholesalePrice: prevWholesale,
          priceUpdatedAt: priceUpdatedAt,
          imageUpdatedAt: imageUpdatedAt,
          imageUrl,
          isAvailable: isAvailableBool,
          isVisible: isVisibleBool,
        };
      });

      // Deduplicate products by id without letting empty/0 duplicate rows wipe out positive quantities
      const dedupedByIdMap = new globalThis.Map<string, ProductItem>();
      rawParsedProducts.forEach(p => {
        const prev = dedupedByIdMap.get(p.id);
        if (!prev) {
          dedupedByIdMap.set(p.id, p);
          return;
        }
        const prevCartons = Number(prev.totalCartons ?? prev.stockCartons ?? 0);
        const nextCartons = Number(p.totalCartons ?? p.stockCartons ?? 0);
        if (nextCartons === 0 && prevCartons > 0) {
          dedupedByIdMap.set(p.id, {
            ...p,
            totalPieces: prev.totalPieces,
            totalUnits: prev.totalUnits,
            totalCartons: prev.totalCartons,
            initialStockCartons: prev.initialStockCartons,
            stockCartons: prev.stockCartons,
            isVisible: prev.isVisible,
          });
        } else if (nextCartons > 0 && prevCartons > 0) {
          const combinedCartons = prevCartons + nextCartons;
          const units = p.unitsPerCarton || prev.unitsPerCarton || 12;
          const combinedPieces = Math.round(combinedCartons * units);
          dedupedByIdMap.set(p.id, {
            ...p,
            totalPieces: combinedPieces,
            totalUnits: combinedPieces,
            totalCartons: combinedCartons,
            initialStockCartons: combinedCartons,
            stockCartons: combinedCartons,
            isVisible: p.isAvailable !== false && combinedPieces >= (5 * units),
          });
        } else {
          dedupedByIdMap.set(p.id, p);
        }
      });
      const parsedProducts = Array.from(dedupedByIdMap.values());

      if (parsedProducts.length > 0) {
        // مقارنة الملف المرفوع الآن مع الملف المرفوع القديم مباشرةً (بدون خصم المبيعات)
        const prevProductsById = new Map<string, ProductItem>();
        const prevProductsByCode = new Map<string, ProductItem>();
        const prevProductsByName = new Map<string, ProductItem>();
        const prevProductsByNormName = new Map<string, ProductItem>();
        const prevProductsSource = firestoreProducts.length > 0 ? firestoreProducts : productsList;
        prevProductsSource.forEach(p => {
          if (p.id) prevProductsById.set(p.id, p);
          if (p.productCode) prevProductsByCode.set(normalizeCodeKey(p.productCode), p);
          if (p.productName) {
            prevProductsByName.set(String(p.productName).trim().toLowerCase(), p);
            prevProductsByNormName.set(normalizeNameKey(p.productName), p);
          }
        });

        const restockedList: RestockedProductItem[] = [];

        parsedProducts.forEach(newProd => {
          const codeKey = normalizeCodeKey(newProd.productCode || '');
          const isNewAutoCode = !codeKey || /^prd-\d+$/i.test(codeKey);
          const nameKey = (newProd.productName || '').trim().toLowerCase();
          const normNameKey = normalizeNameKey(newProd.productName || '');

          const prevById = prevProductsById.get(newProd.id);
          const prevByCode = !isNewAutoCode ? prevProductsByCode.get(codeKey) : undefined;
          const prevByName = prevProductsByName.get(nameKey) || prevProductsByNormName.get(normNameKey);
          const prevNameCode = prevByName ? normalizeCodeKey(prevByName.productCode || '') : '';
          const prevNameIsAuto = !prevNameCode || /^prd-\d+$/i.test(prevNameCode);
          const prevProd =
            prevById ||
            prevByCode ||
            (isNewAutoCode || prevNameIsAuto || prevNameCode === codeKey ? prevByName : undefined);

          const newTotalPieces = newProd.totalPieces;
          const unitsPerCarton = newProd.unitsPerCarton || 12;
          const newCartons = Math.floor(newTotalPieces / unitsPerCarton);

          // كمية الملف المرفوع القديم بدون خصم المبيعات (0 للمنتج المضاف لأول مرة)
          let prevUploadedCartons = 0;
          if (prevProd) {
            const prevUnitsPerCarton = Number(prevProd.unitsPerCarton || prevProd.cartonQuantity) || 12;
            prevUploadedCartons = Math.floor(
              Number(
                prevProd.initialStockCartons ??
                prevProd.totalCartons ??
                prevProd.stockCartons ??
                Math.floor((prevProd.totalPieces || prevProd.totalUnits || 0) / prevUnitsPerCarton)
              ) || 0
            );
          }

          // الفارق بين الملف المرفوع الآن والملف المرفوع القديم (بدون المبيعات)
          const diffFromOldFile = newCartons - Math.max(0, prevUploadedCartons);

          // يُذكر المنتج كمنتج وارد/واصل جديد فقط إذا كان الفارق عن الملف القديم أكثر من 10 كارتون
          if (newCartons > 0 && newProd.isAvailable !== false && diffFromOldFile > 10) {
            restockedList.push({
              productName: newProd.productName,
              productCode: newProd.productCode,
              categoryName: newProd.categoryName,
              stockCartons: newCartons,
              previousStock: Math.max(0, prevUploadedCartons),
              addedCartons: diffFromOldFile,
              imageUrl: '',
              pieceWeightKg: newProd.pieceWeightKg,
              isAvailable: newProd.isAvailable,
              isVisible: newProd.isVisible
            });
          }
        });

        const cleanedProducts = parsedProducts.map(p => {
          return { ...p, imageUrl: p.imageUrl || '' };
        });

        // Sort so newly arrived / restocked items appear first, then by current stock descending
        const cleanedRestockedList = [...restockedList]
          .sort((a, b) => {
            const aArrived = (a.addedCartons || 0) > 0 ? 1 : 0;
            const bArrived = (b.addedCartons || 0) > 0 ? 1 : 0;
            if (aArrived !== bArrived) return bArrived - aArrived;
            if ((a.addedCartons || 0) !== (b.addedCartons || 0)) {
              return (b.addedCartons || 0) - (a.addedCartons || 0);
            }
            return (b.stockCartons || 0) - (a.stockCartons || 0);
          })
          .map(item => ({ ...item, imageUrl: '' }));

        // Generate Baghdad formatted timestamp with English numerals
        const now = new Date();
        const dateFormatted = now.toLocaleDateString('en-GB', {
          timeZone: 'Asia/Baghdad',
          year: 'numeric',
          month: '2-digit',
          day: '2-digit'
        }) + ' ' + now.toLocaleTimeString('en-US', {
          timeZone: 'Asia/Baghdad',
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
          hour12: true
        });

        const uploadTimestamp = Date.now();
        setLastInventoryUploadTimestamp(uploadTimestamp);
        try {
          localStorage.setItem('last_inventory_upload_timestamp', String(uploadTimestamp));
        } catch {}

        const logId = `inv_log_${uploadTimestamp}`;
        const newInventoryLog: InventoryLogRecord = {
          id: logId,
          timestamp: uploadTimestamp,
          dateFormatted,
          uploaderName: (currentUser?.isAdmin ? (selectedDelegate && selectedDelegate !== 'الكل' ? selectedDelegate : 'الأدمن') : currentUser?.name) || 'مسؤول المخزن',
          totalProductsCount: cleanedProducts.length,
          restockedCount: cleanedRestockedList.length,
          restockedProducts: cleanedRestockedList,
        };

        // Immediately prepend to local inventoryLogs state & storage so Admin sees it immediately
        setInventoryLogs(prev => {
          const next = [newInventoryLog, ...prev.filter(l => l.id !== logId)];
          try { safeSetItem('app_inventory_logs', JSON.stringify(next)); } catch {}
          return next;
        });

        // Save inventory notification to Firestore (protecting against 1MB limit)
        try {
          const logPayload = cleanFirestoreData(newInventoryLog);
          const jsonStr = JSON.stringify(logPayload);
          if (jsonStr.length > 900000) {
            logPayload.restockedProducts = cleanedRestockedList.slice(0, 120);
          }
          await setDoc(doc(db, 'inventory_notifications', logId), logPayload);
        } catch (err) {
          console.error('Error saving inventory notification log to Firestore:', err);
        }

        // Update local state immediately for fast feedback
        setProductsList(cleanedProducts);
        
        // Build inventoryStockByCode map
        const newStockByCode: Record<string, number> = {};
        cleanedProducts.forEach(p => {
          const code = String(p.productCode || '').trim();
          const normCode = normalizeCodeKey(code);
          const name = String(p.productName || '').trim();
          const cartons = Number(p.initialStockCartons ?? p.stockCartons ?? 0);
          if (code) {
            newStockByCode[code] = cartons;
            newStockByCode[code.toLowerCase()] = cartons;
          }
          if (normCode) {
            newStockByCode[normCode] = cartons;
          }
          if (name) {
            newStockByCode[name] = cartons;
          }
        });
        setInventoryStockByCode(prev => ({ ...prev, ...newStockByCode }));

        // Persist lightweight backup map of product images
        saveImagesBackupMap(cleanedProducts);

        try {
          const compactCatalog = cleanedProducts.map(p => ({
            ...p,
            imageUrl: p.imageUrl && p.imageUrl.length < 2000 ? p.imageUrl : ''
          }));
          safeSetItem('app_products_catalog', JSON.stringify(compactCatalog));
          safeSetItem('inventory_stock_by_code', JSON.stringify(newStockByCode));
          const todayKey = new Date().toISOString().split('T')[0];
          const fixedStockMap: Record<string, number> = {};
          cleanedProducts.forEach(p => {
            fixedStockMap[p.id] = (p as any).initialStockCartons || p.stockCartons || 0;
            if (p.productCode) fixedStockMap[p.productCode] = (p as any).initialStockCartons || p.stockCartons || 0;
          });
          safeSetItem(`fixed_inventory_${todayKey}`, JSON.stringify(fixedStockMap));

          await setDoc(doc(db, 'app_settings', 'inventory_stock'), {
            stockByCode: newStockByCode,
            updatedAt: uploadTimestamp,
            updatedAtFormatted: dateFormatted
          }, { merge: true });
        } catch (err) {
          console.error('Error saving inventory settings to Firestore:', err);
        }
        
        // Save to Firestore using chunked batches: upsert new products FIRST so onSnapshot never sees empty catalog,
        // then remove obsolete docs no longer present in the uploaded inventory.
        isImportingInventoryRef.current = true;
        try {
          const newIds = new Set(cleanedProducts.map(p => p.id));

          // 1. Upsert all imported products in chunks
          let insertBatch = writeBatch(db);
          let insertCount = 0;
          for (const prod of cleanedProducts) {
            const docRef = doc(db, 'products_catalog', prod.id);
            insertBatch.set(docRef, cleanFirestoreData(prod));
            insertCount++;
            if (insertCount === 450) {
              await insertBatch.commit();
              insertBatch = writeBatch(db);
              insertCount = 0;
            }
          }
          if (insertCount > 0) {
            await insertBatch.commit();
          }

          // 2. Delete only obsolete docs that are not part of the new inventory
          const snapForCleanup = oldProductsSnap || await getDocs(collection(db, 'products_catalog'));
          if (snapForCleanup && !snapForCleanup.empty) {
            let deleteBatch = writeBatch(db);
            let deleteCount = 0;
            for (const oldDoc of snapForCleanup.docs) {
              if (!newIds.has(oldDoc.id)) {
                deleteBatch.delete(oldDoc.ref);
                deleteCount++;
                if (deleteCount === 450) {
                  await deleteBatch.commit();
                  deleteBatch = writeBatch(db);
                  deleteCount = 0;
                }
              }
            }
            if (deleteCount > 0) {
              await deleteBatch.commit();
            }
          }
        } catch (err) {
          console.error('Error saving imported products to Firestore:', err);
        } finally {
          isImportingInventoryRef.current = false;
        }

        if (restockedList.length > 0) {
          setUserMessage(`تم استيراد ${parsedProducts.length} منتج بنجاح، وتوثيق وصول (${restockedList.length}) منتج وارد جديد (فارق أكثر من 10 كارتون) في إشعارات المخزن 📦🌟`);
        } else {
          setUserMessage(`تم استيراد وتحديث ${parsedProducts.length} منتج بنجاح من ملف الإكسل (لا توجد منتجات واردة جديدة تتجاوز 10 كارتون) 📊✅`);
        }
      } else {
        setUserMessage('لم يتم العثور على بيانات صالحة في ملف الإكسل المرفق.');
      }
    } catch (error) {
      console.error('Error importing excel:', error);
      setUserMessage('حدث خطأ أثناء قراءة ملف الإكسل. تأكد من صحة الملف.');
    }
  };

  const importPiecesInventoryFromExcel = async (file: File) => {
    try {
      const data = await file.arrayBuffer();
      const workbook = XLSX.read(data, { type: 'array' });

      const normalizePiecesHeader = (val: any): string =>
        String(val ?? '')
          .replace(/[\u200E\u200F\u202A-\u202E\u00A0]/g, ' ')
          .replace(/[\r\n]+/g, ' ')
          .replace(/[\u064B-\u065F\u0670]/g, '')
          .replace(/[أإآٱ]/g, 'ا')
          .replace(/ة/g, 'ه')
          .replace(/[يى]/g, 'ي')
          .replace(/\s+/g, ' ')
          .trim()
          .toLowerCase();

      const parseNumericQty = (raw: any): number | null => {
        if (typeof raw === 'number') {
          return Number.isFinite(raw) ? raw : null;
        }
        if (raw === null || raw === undefined) return null;
        const cleaned = parseArabicDigits(String(raw))
          .replace(/[\s,\u066C\u00A0]/g, '')
          .trim();
        if (!cleaned || !/^-?\d+(\.\d+)?$/.test(cleaned)) {
          return null;
        }
        const parsed = parseFloat(cleaned);
        return Number.isFinite(parsed) ? parsed : null;
      };

      const aggregatedPiecesByCode = new globalThis.Map<string, number>();
      let parsedRowCount = 0;

      for (const sheetName of workbook.SheetNames) {
        const ws = workbook.Sheets[sheetName];
        if (!ws) continue;
        const rawMatrix = XLSX.utils.sheet_to_json<any[]>(ws, { header: 1, defval: '' });
        if (!rawMatrix || rawMatrix.length === 0) continue;

        // Default strictly to Column A (index 0) for Product Code and Column I (index 8) for Pieces Qty
        let codeColIdx = 0;
        let qtyColIdx = 8;
        let startRowIdx = 0;

        // Detect header row if present in first 10 rows
        const scanLimit = Math.min(rawMatrix.length, 10);
        for (let r = 0; r < scanLimit; r++) {
          const rowArr = rawMatrix[r];
          if (!Array.isArray(rowArr)) continue;
          const colAHeader = normalizePiecesHeader(rowArr[0]);
          const colIHeader = normalizePiecesHeader(rowArr[8]);
          const looksLikeColAHeader =
            colAHeader === 'material' ||
            colAHeader.includes('كود') ||
            colAHeader === 'code' ||
            colAHeader === 'sku';
          const looksLikeColIHeader =
            colIHeader.includes('atp') ||
            colIHeader.includes('qty') ||
            colIHeader.includes('قطع') ||
            colIHeader.includes('كميه');

          if (looksLikeColAHeader || looksLikeColIHeader) {
            codeColIdx = 0;
            qtyColIdx = 8;
            startRowIdx = r + 1;
            break;
          }
        }

        for (let r = startRowIdx; r < rawMatrix.length; r++) {
          const rowArr = rawMatrix[r];
          if (!Array.isArray(rowArr)) continue;

          const rawCode = rowArr[codeColIdx];
          const rawQty = rowArr[qtyColIdx];

          const cleanedCode = parseArabicDigits(String(rawCode ?? ''))
            .replace(/[\u200E\u200F\u00A0]/g, '')
            .trim()
            .replace(/\.0+$/, '');

          if (!cleanedCode) continue;

          const normCodeLabel = normalizePiecesHeader(cleanedCode);
          if (
            normCodeLabel === 'material' ||
            normCodeLabel === 'code' ||
            normCodeLabel === 'sku' ||
            normCodeLabel.includes('كود المنتج') ||
            normCodeLabel.includes('المجموع') ||
            normCodeLabel === 'total'
          ) {
            continue;
          }

          const numericQty = parseNumericQty(rawQty);
          if (numericQty === null) continue;

          const codeKey = normalizeCodeKey(cleanedCode);
          if (!codeKey) continue;

          const safePieces = Math.max(0, Math.round(numericQty));
          aggregatedPiecesByCode.set(codeKey, (aggregatedPiecesByCode.get(codeKey) || 0) + safePieces);
          parsedRowCount++;
        }

        if (parsedRowCount > 0) break;
      }

      if (aggregatedPiecesByCode.size === 0) {
        setUserMessage('لم يتم العثور على أكواد منتجات في عمود A وكميات صالحة بالقطع في عمود I ضمن ملف الإكسل.');
        return;
      }

      // Fetch authoritative catalog from Firestore first so all product info, prices & images remain intact
      const firestoreProducts: ProductItem[] = [];
      try {
        const snap = await getDocs(collection(db, 'products_catalog'));
        snap.forEach((d: any) => {
          const item = d.data() as ProductItem;
          if (item) {
            firestoreProducts.push({ ...item, id: d.id });
          }
        });
      } catch (snapErr) {
        console.warn('Could not pre-fetch Firestore products before pieces import:', snapErr);
      }

      const sourceProductsMap = new globalThis.Map<string, ProductItem>();
      productsList.forEach(p => {
        if (p?.id) sourceProductsMap.set(p.id, p);
      });
      firestoreProducts.forEach(p => {
        if (p?.id) {
          const localMatch = sourceProductsMap.get(p.id);
          sourceProductsMap.set(p.id, {
            ...localMatch,
            ...p,
            imageUrl: p.imageUrl || localMatch?.imageUrl || ''
          });
        }
      });

      const baseCatalog = Array.from(sourceProductsMap.values());
      if (baseCatalog.length === 0) {
        setUserMessage('كتالوج المنتجات فارغ حالياً. يرجى رفع ملف المنتجات الأساسي أولاً.');
        return;
      }

      const matchedExcelKeys = new Set<string>();
      const updatedProductsToSave: ProductItem[] = [];
      const restockedList: RestockedProductItem[] = [];

      const nextCatalog = baseCatalog.map(prod => {
        const prodCodeRaw = parseArabicDigits(String(prod.productCode || '')).trim().replace(/\.0+$/, '');
        const prodCodeKey = normalizeCodeKey(prodCodeRaw);
        if (!prodCodeKey) return prod;

        let excelPieces = aggregatedPiecesByCode.get(prodCodeKey);
        let usedExcelKey = prodCodeKey;

        // Secondary fallback if leading zeros differ on numeric SKU
        if (excelPieces === undefined && /^\d+$/.test(prodCodeKey)) {
          const trimmedKey = prodCodeKey.replace(/^0+/, '');
          for (const [k, qty] of aggregatedPiecesByCode.entries()) {
            if (/^\d+$/.test(k) && k.replace(/^0+/, '') === trimmedKey) {
              excelPieces = qty;
              usedExcelKey = k;
              break;
            }
          }
        }

        if (excelPieces === undefined) {
          return prod;
        }

        matchedExcelKeys.add(usedExcelKey);

        const unitsPerCarton = Number(prod.unitsPerCarton || prod.cartonQuantity) || 12;
        const totalPieces = Math.max(0, Math.round(excelPieces));
        const newCartons = Math.floor(totalPieces / unitsPerCarton);
        const isAvailableBool = totalPieces > 0;
        const isVisibleBool = isAvailableBool && totalPieces >= (5 * unitsPerCarton);

        const prevUploadedCartons = Math.floor(
          Number(
            prod.initialStockCartons ??
            prod.totalCartons ??
            prod.stockCartons ??
            Math.floor((prod.totalPieces || prod.totalUnits || 0) / unitsPerCarton)
          ) || 0
        );
        const diffFromOldFile = newCartons - Math.max(0, prevUploadedCartons);

        if (newCartons > 0 && isAvailableBool && diffFromOldFile > 10) {
          restockedList.push({
            productName: prod.productName,
            productCode: prod.productCode,
            categoryName: prod.categoryName,
            stockCartons: newCartons,
            previousStock: Math.max(0, prevUploadedCartons),
            addedCartons: diffFromOldFile,
            imageUrl: '',
            pieceWeightKg: prod.pieceWeightKg,
            isAvailable: isAvailableBool,
            isVisible: isVisibleBool
          });
        }

        const updatedProd: ProductItem = {
          ...prod,
          unitsPerCarton,
          cartonQuantity: unitsPerCarton,
          totalPieces,
          totalUnits: totalPieces,
          totalCartons: newCartons,
          initialStockCartons: newCartons,
          stockCartons: newCartons,
          isAvailable: isAvailableBool,
          isVisible: isVisibleBool,
          imageUrl: prod.imageUrl || ''
        };

        updatedProductsToSave.push(updatedProd);
        return updatedProd;
      });

      if (updatedProductsToSave.length === 0) {
        setUserMessage(`لم يتطابق أي كود منتج من عمود A (${aggregatedPiecesByCode.size} كود بالملف) مع أكواد المنتجات الحالية.`);
        return;
      }

      const cleanedRestockedList = [...restockedList]
        .sort((a, b) => {
          const aArrived = (a.addedCartons || 0) > 0 ? 1 : 0;
          const bArrived = (b.addedCartons || 0) > 0 ? 1 : 0;
          if (aArrived !== bArrived) return bArrived - aArrived;
          if ((a.addedCartons || 0) !== (b.addedCartons || 0)) {
            return (b.addedCartons || 0) - (a.addedCartons || 0);
          }
          return (b.stockCartons || 0) - (a.stockCartons || 0);
        })
        .map(item => ({ ...item, imageUrl: '' }));

      const now = new Date();
      const dateFormatted = now.toLocaleDateString('en-GB', {
        timeZone: 'Asia/Baghdad',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
      }) + ' ' + now.toLocaleTimeString('en-US', {
        timeZone: 'Asia/Baghdad',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: true
      });

      const uploadTimestamp = Date.now();
      setLastInventoryUploadTimestamp(uploadTimestamp);
      try {
        localStorage.setItem('last_inventory_upload_timestamp', String(uploadTimestamp));
      } catch {}

      const logId = `inv_log_${uploadTimestamp}`;
      const isDataEntryUploader = Boolean(
        currentUser?.role === 'dataEntry' ||
        currentUser?.username?.toLowerCase() === 'rafatdata' ||
        currentUser?.name === 'رأفت جمال'
      );
      const newInventoryLog: InventoryLogRecord = {
        id: logId,
        timestamp: uploadTimestamp,
        dateFormatted,
        uploaderName: isDataEntryUploader
          ? `${currentUser?.name || 'مدخل البيانات'} (جرد بالقطع)`
          : (currentUser?.isAdmin ? (selectedDelegate && selectedDelegate !== 'الكل' ? `${selectedDelegate} (جرد بالقطع)` : 'الأدمن (جرد بالقطع)') : currentUser?.name) || 'مسؤول المخزن',
        totalProductsCount: updatedProductsToSave.length,
        restockedCount: cleanedRestockedList.length,
        restockedProducts: cleanedRestockedList,
      };

      setInventoryLogs(prev => {
        const next = [newInventoryLog, ...prev.filter(l => l.id !== logId)];
        try { safeSetItem('app_inventory_logs', JSON.stringify(next)); } catch {}
        return next;
      });

      try {
        const logPayload = cleanFirestoreData(newInventoryLog);
        if (JSON.stringify(logPayload).length > 900000) {
          logPayload.restockedProducts = cleanedRestockedList.slice(0, 120);
        }
        await setDoc(doc(db, 'inventory_notifications', logId), logPayload);
      } catch (err) {
        console.error('Error saving pieces inventory notification log to Firestore:', err);
      }

      setProductsList(nextCatalog);

      const newStockByCode: Record<string, number> = {};
      nextCatalog.forEach(p => {
        const code = String(p.productCode || '').trim();
        const normCode = normalizeCodeKey(code);
        const name = String(p.productName || '').trim();
        const cartons = Number(p.initialStockCartons ?? p.stockCartons ?? 0);
        if (code) {
          newStockByCode[code] = cartons;
          newStockByCode[code.toLowerCase()] = cartons;
        }
        if (normCode) {
          newStockByCode[normCode] = cartons;
        }
        if (name) {
          newStockByCode[name] = cartons;
        }
      });
      setInventoryStockByCode(prev => ({ ...prev, ...newStockByCode }));

      try {
        const compactCatalog = nextCatalog.map(p => ({
          ...p,
          imageUrl: p.imageUrl && p.imageUrl.length < 2000 ? p.imageUrl : ''
        }));
        safeSetItem('app_products_catalog', JSON.stringify(compactCatalog));
        safeSetItem('inventory_stock_by_code', JSON.stringify(newStockByCode));
        const todayKey = new Date().toISOString().split('T')[0];
        const fixedStockMap: Record<string, number> = {};
        nextCatalog.forEach(p => {
          fixedStockMap[p.id] = (p as any).initialStockCartons || p.stockCartons || 0;
          if (p.productCode) fixedStockMap[p.productCode] = (p as any).initialStockCartons || p.stockCartons || 0;
        });
        safeSetItem(`fixed_inventory_${todayKey}`, JSON.stringify(fixedStockMap));

        await setDoc(doc(db, 'app_settings', 'inventory_stock'), {
          stockByCode: newStockByCode,
          updatedAt: uploadTimestamp,
          updatedAtFormatted: dateFormatted
        }, { merge: true });
      } catch (err) {
        console.error('Error saving pieces inventory settings to Firestore:', err);
      }

      isImportingInventoryRef.current = true;
      try {
        let updateBatch = writeBatch(db);
        let updateCount = 0;
        for (const prod of updatedProductsToSave) {
          const docRef = doc(db, 'products_catalog', prod.id);
          updateBatch.set(docRef, cleanFirestoreData(prod), { merge: true });
          updateCount++;
          if (updateCount === 450) {
            await updateBatch.commit();
            updateBatch = writeBatch(db);
            updateCount = 0;
          }
        }
        if (updateCount > 0) {
          await updateBatch.commit();
        }
      } catch (err) {
        console.error('Error updating pieces inventory in Firestore:', err);
      } finally {
        isImportingInventoryRef.current = false;
      }

      const unmatchedCount = Math.max(0, aggregatedPiecesByCode.size - matchedExcelKeys.size);
      const unmatchedNote = unmatchedCount > 0 ? ` (${unmatchedCount} كود غير مسجل بالكتالوج)` : '';
      if (cleanedRestockedList.length > 0) {
        setUserMessage(`تم تحديث مخزون ${updatedProductsToSave.length} منتج بالقطع وتحويلها إلى كارتون${unmatchedNote}، وتوثيق (${cleanedRestockedList.length}) منتج وارد جديد 📦✅`);
      } else {
        setUserMessage(`تم تحديث مخزون ${updatedProductsToSave.length} منتج بالقطع وتحويلها إلى كارتون بنجاح${unmatchedNote} 📊✅`);
      }
    } catch (error) {
      console.error('Error importing pieces inventory excel:', error);
      setUserMessage('حدث خطأ أثناء قراءة ملف جرد القطع. تأكد من صحة الملف.');
    }
  };

  const importRoutesFromExcel = async (file: File) => {
    try {
      const data = await file.arrayBuffer();
      const workbook = XLSX.read(data, { type: 'array' });
      const firstSheetName = workbook.SheetNames[0];
      const worksheet = workbook.Sheets[firstSheetName];
      const jsonData = XLSX.utils.sheet_to_json<any>(worksheet);

      if (!jsonData || jsonData.length === 0) {
        setUserMessage('ملف المسارات فارغ أو لا يحتوي على بيانات صالحة.');
        return;
      }

      // Collect location cells from Excel to batch-resolve any short Google Maps links (e.g. maps.app.goo.gl)
      const locationColMatchers = [
        'موقع المحل',
        'الموقع الجغرافي',
        'احداثيات المحل',
        'إحداثيات المحل',
        'الاحداثيات',
        'الإحداثيات',
        'رابط الموقع',
        'موقع gps',
        'gps',
        'coordinates',
        'location',
        'google maps',
      ];
      const rawLocValuesToResolve: string[] = [];
      jsonData.forEach((row: any) => {
        const keys = Object.keys(row);
        for (const m of locationColMatchers) {
          if (row[m] !== undefined && row[m] !== null && String(row[m]).trim() !== '') {
            rawLocValuesToResolve.push(String(row[m]).trim());
            return;
          }
        }
        for (const k of keys) {
          const cleanK = k.trim().toLowerCase();
          for (const m of locationColMatchers) {
            if ((cleanK === m.toLowerCase() || cleanK.includes(m.toLowerCase())) && row[k] !== undefined && row[k] !== null && String(row[k]).trim() !== '') {
              rawLocValuesToResolve.push(String(row[k]).trim());
              return;
            }
          }
        }
      });

      const resolvedLinksMap = await resolveShopLocationInputsBatch(rawLocValuesToResolve);

      // Preserve existing pinned shop coordinates (from rep_shop_locations & existing routes) STRICTLY by customerCode
      // (Never match by customerName because different reps/areas can have identically named shops)
      const normalizeShopCodeKey = (val: unknown): string =>
        parseArabicDigits(String(val ?? '')).trim().replace(/\.0+$/, '').toLowerCase();

      const preservedCoordsByCode = new Map<string, { latitude: number; longitude: number; shopLocation?: string; repLocationSaved?: boolean }>();
      const existingRepLocRefsByCode = new Map<string, any>();
      const existingRepLocIds = new Set<string>();
      let oldRoutesSnap: any = null;
      try {
        const [routesSnapRes, repLocsSnapRes] = await Promise.allSettled([
          getDocs(collection(db, 'routes')),
          getDocs(collection(db, 'rep_shop_locations')),
        ]);
        if (routesSnapRes.status === 'fulfilled') {
          oldRoutesSnap = routesSnapRes.value;
          routesSnapRes.value.forEach((docSnap: any) => {
            const d = docSnap.data();
            const lat = parseCoordinate(d?.latitude);
            const lng = parseCoordinate(d?.longitude);
            if (lat !== null && lng !== null) {
              const cCode = normalizeShopCodeKey(d?.customerCode);
              if (cCode && !/^cust-\d+$/i.test(cCode) && !preservedCoordsByCode.has(cCode)) {
                preservedCoordsByCode.set(cCode, {
                  latitude: lat,
                  longitude: lng,
                  shopLocation: d?.shopLocation || formatShopLocationString(lat, lng),
                  repLocationSaved: Boolean(d?.repLocationSaved),
                });
              }
            }
          });
        }
        if (repLocsSnapRes.status === 'fulfilled') {
          repLocsSnapRes.value.forEach((docSnap: any) => {
            existingRepLocIds.add(docSnap.id);
            const d = docSnap.data();
            const cCode = normalizeShopCodeKey(d?.customerCode);
            if (cCode && !/^cust-\d+$/i.test(cCode)) {
              existingRepLocRefsByCode.set(cCode, docSnap.ref);
            }
            const lat = parseCoordinate(d?.latitude);
            const lng = parseCoordinate(d?.longitude);
            if (lat !== null && lng !== null && cCode && !/^cust-\d+$/i.test(cCode)) {
              preservedCoordsByCode.set(cCode, {
                latitude: lat,
                longitude: lng,
                shopLocation: d?.shopLocation || formatShopLocationString(lat, lng),
                repLocationSaved: true,
              });
            }
          });
        }
      } catch {}

      const parsedRoutes: RouteItem[] = jsonData.map((row: any, idx: number) => {
        const keys = Object.keys(row);

        const findVal = (matchers: string[]): string => {
          for (const m of matchers) {
            if (row[m] !== undefined && row[m] !== null && String(row[m]).trim() !== '') {
              return String(row[m]).trim();
            }
          }
          for (const k of keys) {
            const cleanK = k.trim().toLowerCase();
            for (const m of matchers) {
              if (cleanK === m.toLowerCase() || cleanK.includes(m.toLowerCase())) {
                if (row[k] !== undefined && row[k] !== null && String(row[k]).trim() !== '') {
                  return String(row[k]).trim();
                }
              }
            }
          }
          return '';
        };

        let customerName = findVal([
          'اسم الزبون', 'الزبون', 'اسم العميل', 'العميل', 'Customer Name', 'Customer'
        ]);

        let customerPhone = findVal([
          'رقم الزبون', 'هاتف الزبون', 'موبايل الزبون', 'رقم هاتف الزبون', 'رقم الهاتف',
          'الهاتف', 'الموبايل', 'موبايل', 'هاتف', 'Customer Phone', 'Phone', 'Mobile'
        ]);

        let customerCode = findVal([
          'كود الزبون', 'رمز الزبون', 'كود العميل', 'رقم الزبون التعريفي', 'الكود', 'Customer Code', 'Code'
        ]);

        let customerAddress = findVal([
          'العنوان', 'عنوان الزبون', 'المنطقة', 'Address'
        ]);
        if (!customerAddress && row['الموقع'] && parseShopLocationString(row['الموقع']).latitude === null) {
          customerAddress = String(row['الموقع']).trim();
        }

        let path = findVal([
          'المسار', 'خط السير', 'اليوم', 'يوم المسار', 'Path', 'Route', 'Day'
        ]);

        let delegateName = findVal([
          'اسم المندوب', 'المندوب', 'مندوب', 'Delegate', 'Delegate Name'
        ]);

        let delegateCode = findVal([
          'كود المندوب', 'رمز المندوب', 'Delegate Code'
        ]);

        let customerType = findVal([
          'نوع الزبون', 'النوع', 'فئة الزبون', 'Customer Type', 'Type'
        ]);

        const rawLocationCell = findVal(locationColMatchers);
        const parsedLoc =
          (rawLocationCell && resolvedLinksMap[rawLocationCell]) ||
          parseShopLocationString(rawLocationCell);
        const rawLat = findVal(['خط العرض', 'latitude', 'lat']);
        const rawLng = findVal(['خط الطول', 'longitude', 'lng', 'lon']);
        let latitude = parsedLoc.latitude ?? parseCoordinate(rawLat);
        let longitude = parsedLoc.longitude ?? parseCoordinate(rawLng);
        let repLocationSaved = false;

        // Positional fallbacks if headers were missing or custom
        if (!customerName && keys.length > 0) {
          customerName = String(row[keys[0]] ?? '').trim();
        }
        if (!customerCode && keys.length > 1) {
          customerCode = String(row[keys[1]] ?? '').trim();
        }
        // If customerPhone was not matched by name, check if key[2] or any column looks like a phone number
        if (!customerPhone && keys.length > 2) {
          const col2Val = String(row[keys[2]] ?? '').trim();
          if (/^(07\d{9}|9647\d{9}|\+9647\d{9}|7\d{9})$/.test(col2Val.replace(/[\s-]/g, ''))) {
            customerPhone = col2Val;
          }
        }

        // Check if customerName has phone number embedded (e.g. "أسواق السلام - 07701234567")
        if (!customerPhone && customerName) {
          const phoneMatch = customerName.match(/(07\d{9}|9647\d{9}|\+9647\d{9})/);
          if (phoneMatch) {
            customerPhone = phoneMatch[0];
            customerName = customerName.replace(phoneMatch[0], '').replace(/[-–—:]/g, '').trim();
          }
        }

        if (!customerName) customerName = `زبون ${idx + 1}`;
        const hasRealCustomerCode = customerCode.trim() !== '' && !/^cust-\d+$/i.test(customerCode.trim());
        if (hasRealCustomerCode) {
          customerCode = parseArabicDigits(customerCode).trim().replace(/\.0+$/, '');
        } else {
          customerCode = `CUST-${100 + idx}`;
        }
        if (!path) path = 'مسار 1';
        customerType = customerType === 'جملة' ? 'جملة' : 'مفرد';

        const codeLookupKey = hasRealCustomerCode ? normalizeShopCodeKey(customerCode) : '';
        const preserved = codeLookupKey ? preservedCoordsByCode.get(codeLookupKey) : undefined;
        if (preserved) {
          if (latitude === null || longitude === null) {
            latitude = preserved.latitude;
            longitude = preserved.longitude;
          }
          if (preserved.repLocationSaved) {
            repLocationSaved = true;
          }
        }

        return {
          id: `route_${Date.now()}_${idx}`,
          customerName,
          customerCode,
          path,
          delegateName,
          customerType,
          customerAddress,
          delegateCode,
          customerPhone,
          position: idx + 1,
          latitude,
          longitude,
          shopLocation: latitude !== null && longitude !== null ? formatShopLocationString(latitude, longitude) : undefined,
          repLocationSaved,
          visitedToday: false,
        } as RouteItem;
      });

      // Update state and local cache immediately
      setRoutes(parsedRoutes);
      try {
        localStorage.setItem('cache_routes', JSON.stringify(parsedRoutes));
        const { reconcileShopCoordinatesCache } = await import('../lib/fleetTrackingService');
        reconcileShopCoordinatesCache(parsedRoutes);
      } catch {}

      // Batch save to Firestore in safe chunks (400 items per batch)
      try {
        if (!oldRoutesSnap) {
          oldRoutesSnap = await getDocs(collection(db, 'routes'));
        }
        if (oldRoutesSnap && !oldRoutesSnap.empty) {
          let delBatch = writeBatch(db);
          let delCount = 0;
          for (const docSnap of oldRoutesSnap.docs) {
            delBatch.delete(docSnap.ref);
            delCount++;
            if (delCount === 400) {
              await delBatch.commit();
              delBatch = writeBatch(db);
              delCount = 0;
            }
          }
          if (delCount > 0) {
            await delBatch.commit();
          }
        }

        let insBatch = writeBatch(db);
        let insCount = 0;
        for (const item of parsedRoutes) {
          const docRef = doc(db, 'routes', item.id);
          insBatch.set(docRef, cleanFirestoreData(item));
          insCount++;
          if (insCount === 400) {
            await insBatch.commit();
            insBatch = writeBatch(db);
            insCount = 0;
          }
        }
        if (insCount > 0) {
          await insBatch.commit();
        }

        // Also mirror any mapped imported routes into `rep_shop_locations` so saved shop locations match routes
        const nowMs = Date.now();
        const nowIso = new Date(nowMs).toISOString();
        let locBatch = writeBatch(db);
        let locCount = 0;
        const seenLocKeys = new Set<string>();
        for (const item of parsedRoutes) {
          if (item.latitude === null || item.longitude === null || item.latitude === undefined || item.longitude === undefined) continue;
          const normCode = normalizeShopCodeKey(item.customerCode);
          const dedupeKey = normCode && !/^cust-\d+$/i.test(normCode) ? `code:${normCode}` : `route:${item.id}`;
          if (seenLocKeys.has(dedupeKey)) continue;
          seenLocKeys.add(dedupeKey);

          const isRealCode = normCode !== '' && !/^cust-\d+$/i.test(normCode);
          const safeCode = isRealCode ? String(item.customerCode || '').trim().replace(/[^a-zA-Z0-9_-]/g, '_') : '';
          const canonicalLocId = safeCode ? `cust_${safeCode}` : `route_${item.id}`;
          const existingRef =
            (isRealCode ? existingRepLocRefsByCode.get(normCode) : undefined) ||
            (existingRepLocIds.has(canonicalLocId) ? doc(db, 'rep_shop_locations', canonicalLocId) : undefined);

          if (existingRef) {
            locBatch.set(
              existingRef,
              cleanFirestoreData({
                routeId: item.id,
                customerName: item.customerName || '',
                customerAddress: item.customerAddress || '',
                customerType: item.customerType === 'جملة' ? 'جملة' : 'مفرد',
                path: item.path || '',
                delegateName: item.delegateName || '',
                delegateCode: item.delegateCode || '',
                latitude: item.latitude,
                longitude: item.longitude,
                shopLocation: item.shopLocation || formatShopLocationString(item.latitude, item.longitude),
              }),
              { merge: true }
            );
          } else {
            locBatch.set(
              doc(db, 'rep_shop_locations', canonicalLocId),
              cleanFirestoreData({
                id: canonicalLocId,
                routeId: item.id,
                customerCode: String(item.customerCode || '').trim(),
                customerName: item.customerName || '',
                customerAddress: item.customerAddress || '',
                customerType: item.customerType === 'جملة' ? 'جملة' : 'مفرد',
                path: item.path || '',
                delegateName: item.delegateName || '',
                delegateCode: item.delegateCode || '',
                latitude: item.latitude,
                longitude: item.longitude,
                shopLocation: item.shopLocation || formatShopLocationString(item.latitude, item.longitude),
                savedBy: item.delegateName || 'ملف المسارات (Excel)',
                savedByCode: item.delegateCode || '',
                savedAt: nowIso,
                timestamp: nowMs,
                dateString: nowIso.split('T')[0],
              }),
              { merge: true }
            );
          }
          locCount++;
          if (locCount === 400) {
            await locBatch.commit();
            locBatch = writeBatch(db);
            locCount = 0;
          }
        }
        if (locCount > 0) {
          await locBatch.commit();
        }

        await syncCustomerRowsToSupabase(parsedRoutes);
      } catch (err) {
        console.error('Error saving routes to Firestore:', err);
      }

      setUserMessage(`تم استيراد ${parsedRoutes.length} مسار بنجاح وتحديث قاعدة البيانات بالترتيب 🗺️✅`);
    } catch (err) {
      console.error('Error importing routes from excel:', err);
      setUserMessage('حدث خطأ أثناء قراءة ملف المسارات. تأكد من صحة الملف.');
    }
  };

  const updateProduct = async (id: string, updatedData: Partial<ProductItem>) => {
    const existing = productsList.find(p => p.id === id);
    const dataToUpdate = { ...updatedData };
    if (dataToUpdate.imageUrl !== undefined) {
      dataToUpdate.imageUpdatedAt = Date.now();
    }

    if (existing) {
      const oldRetail = Number(existing.retailPrice) || 0;
      const oldWholesale = Number(existing.wholesalePrice) || 0;
      const newRetail = dataToUpdate.retailPrice !== undefined ? Number(dataToUpdate.retailPrice) : oldRetail;
      const newWholesale = dataToUpdate.wholesalePrice !== undefined ? Number(dataToUpdate.wholesalePrice) : oldWholesale;

      const retailChanged = dataToUpdate.retailPrice !== undefined && oldRetail > 0 && newRetail !== oldRetail;
      const wholesaleChanged = dataToUpdate.wholesalePrice !== undefined && oldWholesale > 0 && newWholesale !== oldWholesale;

      if (retailChanged || wholesaleChanged) {
        if (dataToUpdate.previousRetailPrice === undefined && oldRetail > 0) {
          dataToUpdate.previousRetailPrice = oldRetail;
        }
        if (dataToUpdate.previousWholesalePrice === undefined && oldWholesale > 0) {
          dataToUpdate.previousWholesalePrice = oldWholesale;
        }
        dataToUpdate.priceUpdatedAt = Date.now();
      }
    }

    const cleaned = cleanFirestoreData(dataToUpdate);

    // Update local state immediately
    setProductsList(prev => {
      const next = prev.map(p => p.id === id ? { ...p, ...cleaned } : p);
      saveImagesBackupMap(next);
      try {
        localStorage.setItem('app_products_catalog', JSON.stringify(next));
      } catch {}
      return next;
    });

    // Save to Firestore
    try {
      const docRef = doc(db, 'products_catalog', id);
      await setDoc(docRef, cleaned, { merge: true });
      if (dataToUpdate.imageUrl !== undefined) {
        const mergedMeta = {
          id,
          productCode: dataToUpdate.productCode ?? existing?.productCode ?? '',
          productName: dataToUpdate.productName ?? existing?.productName ?? '',
        };
        await upsertFirebaseProductImageRecord(mergedMeta, String(dataToUpdate.imageUrl || ''));
      }
    } catch (err) {
      console.error('Error updating product in Firestore:', err);
    }
    
    setUserMessage('تم تحديث بيانات المنتج بنجاح ✅');
  };

  const acknowledgePriceChanges = async (productIds?: string[]) => {
    try {
      const targetIds = productIds && productIds.length > 0 ? new Set(productIds) : null;
      const updatedList = productsList.map(p => {
        if (!targetIds || targetIds.has(p.id)) {
          return {
            ...p,
            previousRetailPrice: p.retailPrice,
            previousWholesalePrice: p.wholesalePrice,
            priceUpdatedAt: Date.now()
          };
        }
        return p;
      });

      setProductsList(updatedList);
      try {
        localStorage.setItem('app_products_catalog', JSON.stringify(updatedList));
      } catch {}

      const targets = targetIds ? productsList.filter(p => targetIds.has(p.id)) : productsList.filter(p => (
        (p.previousRetailPrice !== undefined && p.previousRetailPrice !== p.retailPrice) ||
        (p.previousWholesalePrice !== undefined && p.previousWholesalePrice !== p.wholesalePrice)
      ));

      if (targets.length > 0) {
        let ackBatch = writeBatch(db);
        let ackCount = 0;
        const now = Date.now();
        for (const p of targets) {
          const docRef = doc(db, 'products_catalog', p.id);
          ackBatch.set(docRef, {
            previousRetailPrice: p.retailPrice,
            previousWholesalePrice: p.wholesalePrice,
            priceUpdatedAt: now
          }, { merge: true });
          ackCount++;
          if (ackCount === 450) {
            await ackBatch.commit();
            ackBatch = writeBatch(db);
            ackCount = 0;
          }
        }
        if (ackCount > 0) {
          await ackBatch.commit();
        }
      }

      setUserMessage('تم اعتماد وتحديث السجل المرجعي للأسعار بنجاح ✅');
    } catch (err) {
      console.error('Error acknowledging price changes:', err);
    }
  };

  const uploadProductImage = async (
    id: string,
    file: File,
    _oldImageUrl?: string
  ): Promise<string | null> => {
    try {
      const existingProduct = productsList.find((p) => p.id === id);
      const compressedDataUrl = await compressProductImageFile(file);
      if (!compressedDataUrl) {
        setUserMessage('تعذر معالجة ملف الصورة');
        return null;
      }

      // Save compressed image directly in Firebase Firestore (product_images + products_catalog)
      await upsertFirebaseProductImageRecord(
        {
          id,
          productCode: existingProduct?.productCode || '',
          productName: existingProduct?.productName || '',
        },
        compressedDataUrl
      );

      await updateProduct(id, { imageUrl: compressedDataUrl, imageUpdatedAt: Date.now() });
      return compressedDataUrl;
    } catch (err) {
      console.error('Error saving product image to Firebase:', err);
      setUserMessage('حدث خطأ أثناء حفظ الصورة في Firebase');
      return null;
    }
  };

  const uploadExcelToSupabase = async (
    file: File,
    metadata?: any
  ): Promise<SupabaseUploadResult> => {
    return await uploadExcelToSupabaseStorage(file, metadata);
  };

  const uploadInvoiceImageToSupabase = async (
    file: File | Blob,
    invoiceId?: string,
    customerName?: string
  ): Promise<SupabaseUploadResult> => {
    return await uploadInvoiceImageToSupabaseStorage(file, invoiceId, customerName);
  };

  const addProduct = async () => {
    const newProduct: ProductItem = {
      id: `prod_${Date.now()}_${Math.random().toString(36).substr(2, 5)}`,
      productName: 'منتج جديد',
      unitsPerCarton: 12,
      totalPieces: 0,
      categoryName: 'عام',
      productCode: `PRD-${Date.now().toString().slice(-4)}`,
      pieceWeightKg: 1,
      retailPrice: 0,
      wholesalePrice: 0,
      imageUrl: '',
      isAvailable: true,
      isVisible: true,
      isGift: false,
    };
    
    setProductsList(prev => {
      const next = [newProduct, ...prev];
      try {
        localStorage.setItem('app_products_catalog', JSON.stringify(next));
      } catch {}
      return next;
    });

    try {
      const docRef = doc(db, 'products_catalog', newProduct.id);
      await setDoc(docRef, cleanFirestoreData(newProduct));
    } catch (err) {
      console.error('Error adding product to Firestore:', err);
    }
    
    setUserMessage('تمت إضافة منتج جديد فارغ، يمكنك تعديله الآن ✅');
  };

  
  const deleteProduct = async (id: string) => {
    setProductsList(prev => {
      const next = prev.filter(p => p.id !== id);
      try {
        localStorage.setItem('app_products_catalog', JSON.stringify(next));
      } catch {}
      return next;
    });
    try {
      const docRef = doc(db, 'products_catalog', id);
      await deleteDoc(docRef);
    } catch (err) {
      console.error('Error deleting product:', err);
    }
    setUserMessage('تم حذف المنتج بنجاح 🗑️✅');
  };

  const resetInventory = async () => {
    try {
      setProductsList(prev => {
        const next = prev.map(p => ({
          ...p,
          totalPieces: 0,
          totalUnits: 0,
          totalCartons: 0,
          initialStockCartons: 0,
          stockCartons: 0,
          isVisible: false,
          isAvailable: false
        }));
        try {
          localStorage.setItem('app_products_catalog', JSON.stringify(next));
        } catch {}
        return next;
      });

      const snapshot = await getDocs(collection(db, 'products_catalog'));
      if (!snapshot.empty) {
        let batch = writeBatch(db);
        let count = 0;
        for (const d of snapshot.docs) {
          batch.update(d.ref, {
            totalPieces: 0,
            totalUnits: 0,
            totalCartons: 0,
            initialStockCartons: 0,
            stockCartons: 0,
            isVisible: false,
            isAvailable: false
          });
          count++;
          if (count === 450) {
            await batch.commit();
            batch = writeBatch(db);
            count = 0;
          }
        }
        if (count > 0) {
          await batch.commit();
        }
      }
      setUserMessage('تم تصفير كميات المخزون بالكامل بنجاح 🔄🗑️');
    } catch (err) {
      console.error('Error resetting inventory:', err);
      setUserMessage('حدث خطأ أثناء تصفير المخزون');
    }
  };

  const processOrder = async (orderEntries: Omit<SalesEntry, 'id' | 'timestamp'>[]): Promise<ProcessOrderResult> => {
    if (orderEntries.length === 0) {
      return { success: false, message: 'لا توجد منتجات في الفاتورة للحفظ.' };
    }

    // 1. Group requested quantities by product and track any items missing from current inventory
    const requestedUnitsByProduct = new Map<string, { product: ProductItem; requestedUnits: number }>();
    const missingFromCatalogItems: ProcessOrderOversoldItem[] = [];

    for (const entry of orderEntries) {
      if (entry.isGift) continue;

      const entryNameNorm = normalizeNameKey(entry.productName || '');
      const product = productsList.find(
        p =>
          (p.productName?.trim().toLowerCase() === entry.productName?.trim().toLowerCase()) ||
          (entryNameNorm && normalizeNameKey(p.productName || '') === entryNameNorm)
      );

      if (!product) {
        const reqUnits = Number(entry.quantity || entry.enteredQuantity || 0);
        missingFromCatalogItems.push({
          productName: entry.productName || 'منتج غير معروف',
          requestedUnits: reqUnits,
          availableUnits: 0,
          unitsPerCarton: 12,
          reason: 'removed_from_inventory'
        });
        continue;
      }

      const unitsPerCarton = Number(product.unitsPerCarton || product.cartonQuantity) || 12;
      const requestedUnits = entry.entryUnit === 'carton'
        ? Number(entry.enteredQuantity || 0) * unitsPerCarton
        : Number(entry.quantity || entry.enteredQuantity || 0);

      const current = requestedUnitsByProduct.get(product.id) || { product, requestedUnits: 0 };
      current.requestedUnits += requestedUnits;
      requestedUnitsByProduct.set(product.id, current);
    }

    // Pre-validate locally against live stock (totalUnits minus today's sales) and missing items
    const oversoldItems: ProcessOrderOversoldItem[] = [...missingFromCatalogItems];

    for (const [, item] of requestedUnitsByProduct) {
      const liveStock = getProductLiveStock(item.product);
      const effectiveAvailable = item.product.isAvailable === false ? 0 : liveStock.totalUnits;
      if (effectiveAvailable < item.requestedUnits) {
        oversoldItems.push({
          productId: item.product.id,
          productName: item.product.productName,
          requestedUnits: item.requestedUnits,
          availableUnits: effectiveAvailable,
          unitsPerCarton: liveStock.unitsPerCarton,
          reason: item.product.isAvailable === false ? 'unavailable' : 'insufficient_stock'
        });
      }
    }

    if (oversoldItems.length > 0) {
      const firstIssue = oversoldItems[0];
      let msg = '';
      if (firstIssue.reason === 'removed_from_inventory') {
        msg = `المنتج (${firstIssue.productName}) انتهى واختفى من الجرد الحالي. يرجى مسحه من الفاتورة ثم إعادة الحفظ.`;
      } else if (firstIssue.reason === 'unavailable') {
        msg = `المنتج (${firstIssue.productName}) غير متوفر حالياً بالمخزن. يرجى مسحه من الفاتورة ثم إعادة الحفظ.`;
      } else {
        const availCartons = Math.floor(firstIssue.availableUnits / firstIssue.unitsPerCarton);
        const availPieces = firstIssue.availableUnits % firstIssue.unitsPerCarton;
        msg = `الكمية المطلوبة تتجاوز المخزون المتوفر للمنتج (${firstIssue.productName}). المتاح: ${availCartons} كارتون و ${availPieces} قطعة.`;
      }
      setUserMessage(msg);
      addToast?.({
        type: 'reminder',
        title: 'تعذر حفظ الفاتورة ⚠️',
        message: msg
      });
      return { success: false, oversoldItems, message: msg };
    }

    // 2. Verify live stock in Firestore Transaction for safe concurrency
    try {
      if (navigator.onLine) {
        await runTransaction(db, async (transaction) => {
          for (const [prodId, item] of requestedUnitsByProduct) {
            const prodRef = doc(db, 'products_catalog', prodId);
            const snap = await transaction.get(prodRef);

            if (!snap.exists()) {
              throw new Error(`REMOVED|||${JSON.stringify({
                productId: prodId,
                productName: item.product.productName,
                requestedUnits: item.requestedUnits,
                unitsPerCarton: Number(item.product.unitsPerCarton || item.product.cartonQuantity) || 12
              })}`);
            }

            const data = snap.data() as any;
            const unitsPerCarton = Number(data.unitsPerCarton || data.cartonQuantity || item.product.unitsPerCarton || item.product.cartonQuantity) || 12;
            const baselineUnits = Number(
              data.totalUnits !== undefined
                ? data.totalUnits
                : (data.totalPieces !== undefined
                    ? data.totalPieces
                    : ((Number(data.totalCartons ?? data.stockCartons ?? 0)) * unitsPerCarton))
            );
            const liveStock = getProductLiveStock({
              ...item.product,
              ...data,
              totalUnits: baselineUnits,
              unitsPerCarton
            });
            const availableLiveUnits = data.isAvailable === false ? 0 : liveStock.totalUnits;

            if (availableLiveUnits < item.requestedUnits) {
              throw new Error(`OVERSELL|||${JSON.stringify({
                productId: prodId,
                productName: data.productName || item.product.productName,
                availableUnits: availableLiveUnits,
                unitsPerCarton,
                requestedUnits: item.requestedUnits,
                reason: data.isAvailable === false ? 'unavailable' : 'insufficient_stock'
              })}`);
            }
          }
        });
      }

      // 3. Save sales entries only after stock verification succeeded
      await saveSalesEntries(orderEntries);
      return { success: true };

    } catch (err: any) {
      const errMsg = String(err?.message || '');
      if (errMsg.startsWith('REMOVED|||')) {
        let payload: any = {};
        try { payload = JSON.parse(errMsg.slice('REMOVED|||'.length)); } catch {}
        const pName = payload.productName || 'المنتج';
        const msg = `المنتج (${pName}) انتهى واختفى من الجرد الحالي. يرجى مسحه من الفاتورة ثم إعادة الحفظ.`;
        setUserMessage(msg);
        addToast?.({
          type: 'reminder',
          title: 'المنتج غير موجود في الجرد ⚠️',
          message: msg
        });
        return {
          success: false,
          oversoldItems: [{
            productId: payload.productId,
            productName: pName,
            requestedUnits: Number(payload.requestedUnits) || 0,
            availableUnits: 0,
            unitsPerCarton: Number(payload.unitsPerCarton) || 12,
            reason: 'removed_from_inventory'
          }],
          message: msg
        };
      }

      if (errMsg.startsWith('OVERSELL|||')) {
        let payload: any = {};
        try { payload = JSON.parse(errMsg.slice('OVERSELL|||'.length)); } catch {}
        const pName = payload.productName || 'المنتج';
        const cUnits = Number(payload.availableUnits) || 0;
        const upc = Number(payload.unitsPerCarton) || 12;
        const cCartons = Math.floor(cUnits / upc);
        const cPieces = cUnits % upc;
        const msg = payload.reason === 'unavailable'
          ? `المنتج (${pName}) غير متوفر حالياً بالمخزن. يرجى مسحه من الفاتورة ثم إعادة الحفظ.`
          : `الكمية المطلوبة تتجاوز المخزون المتوفر للمنتج (${pName}). المتاح حالياً: ${cCartons} كارتون و ${cPieces} قطعة.`;
        setUserMessage(msg);
        addToast?.({
          type: 'reminder',
          title: 'الكمية المطلوبة تتجاوز المخزون المتوفر ⚠️',
          message: msg
        });
        return {
          success: false,
          oversoldItems: [{
            productId: payload.productId,
            productName: pName,
            requestedUnits: Number(payload.requestedUnits) || 0,
            availableUnits: cUnits,
            unitsPerCarton: upc,
            reason: payload.reason === 'unavailable' ? 'unavailable' : 'insufficient_stock'
          }],
          message: msg
        };
      }

      console.error('Error processing real-time stock verification:', err);
      // Fallback: still save offline for genuine network/Firestore transport issues
      await saveSalesEntries(orderEntries);
      return { success: true };
    }
  };

  const deleteAllProducts = async () => {
    setProductsList([]);
    try {
      localStorage.setItem('app_products_catalog', JSON.stringify([]));
    } catch {}
    
    try {
      const oldProductsSnap = await getDocs(collection(db, 'products_catalog'));
      if (!oldProductsSnap.empty) {
        let deleteBatch = writeBatch(db);
        let deleteCount = 0;
        for (const oldDoc of oldProductsSnap.docs) {
          deleteBatch.delete(oldDoc.ref);
          deleteCount++;
          if (deleteCount === 450) {
            await deleteBatch.commit();
            deleteBatch = writeBatch(db);
            deleteCount = 0;
          }
        }
        if (deleteCount > 0) {
          await deleteBatch.commit();
        }
      }
    } catch (err) {
      console.error('Error deleting all products:', err);
    }
    setUserMessage('تم حذف جميع المنتجات بنجاح 🗑️✅');
  };

  // Gift Promotions Management (العروض والهدايا الترويجية)
  const [giftPromotions, setGiftPromotions] = useState<GiftPromotion[]>(() => {
    try {
      const saved = localStorage.getItem('app_gift_promotions');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {}
    return [];
  });

  useEffect(() => {
    if (isPowerSavingMode || isFirestoreQuotaExceeded) return;
    let isCancelled = false;
    let unsub: (() => void) | null = null;

    const timer = setTimeout(() => {
      if (isCancelled) return;
      unsub = safeOnSnapshot(
        collection(db, 'gift_promotions'),
        (snapshot: any) => {
          if (isCancelled) return;
          const list: GiftPromotion[] = [];
          if (!snapshot.empty) {
            snapshot.forEach((docSnap: any) => {
              const data = docSnap.data() as GiftPromotion;
              if (data) {
                list.push({ ...data, id: docSnap.id });
              }
            });
          }
          setGiftPromotions(list);
          try {
            localStorage.setItem('app_gift_promotions', JSON.stringify(list));
          } catch {}
        },
        (err: any) => {
          handleFirestoreError(err, 'gift_promotions');
        },
        'gift_promotions'
      );
    }, 1400);

    return () => {
      isCancelled = true;
      clearTimeout(timer);
      if (unsub) {
        try { unsub(); } catch {}
      }
    };
  }, [isPowerSavingMode, isFirestoreQuotaExceeded]);

  const addGiftPromotion = async (giftData: Omit<GiftPromotion, 'id' | 'createdAt'>) => {
    const newId = `gift_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    const newGift: GiftPromotion = {
      ...giftData,
      id: newId,
      createdAt: Date.now(),
      updatedAt: Date.now()
    };

    setGiftPromotions(prev => {
      const next = [newGift, ...prev];
      try {
        localStorage.setItem('app_gift_promotions', JSON.stringify(next));
      } catch {}
      return next;
    });

    try {
      const docRef = doc(db, 'gift_promotions', newId);
      await setDoc(docRef, cleanFirestoreData(newGift));
    } catch (err) {
      console.error('Error adding gift promotion to Firestore:', err);
    }

    setUserMessage(`تمت إضافة عرض الهدية للمنتج (${giftData.productName}) بنجاح 🎁✅`);
  };

  const updateGiftPromotion = async (id: string, updatedData: Partial<GiftPromotion>) => {
    const updatePayload = { ...updatedData, updatedAt: Date.now() };
    const cleaned = cleanFirestoreData(updatePayload);
    setGiftPromotions(prev => {
      const next = prev.map(g => (g.id === id ? { ...g, ...updatePayload } : g));
      try {
        localStorage.setItem('app_gift_promotions', JSON.stringify(next));
      } catch {}
      return next;
    });

    try {
      const docRef = doc(db, 'gift_promotions', id);
      await setDoc(docRef, cleaned, { merge: true });
    } catch (err) {
      console.error('Error updating gift promotion in Firestore:', err);
    }

    setUserMessage('تم تحديث بيانات عرض الهدية بنجاح 🎁✨');
  };

  const deleteGiftPromotion = async (id: string) => {
    setGiftPromotions(prev => {
      const next = prev.filter(g => g.id !== id);
      try {
        localStorage.setItem('app_gift_promotions', JSON.stringify(next));
      } catch {}
      return next;
    });

    try {
      const docRef = doc(db, 'gift_promotions', id);
      await deleteDoc(docRef);
    } catch (err) {
      console.error('Error deleting gift promotion from Firestore:', err);
    }

    setUserMessage('تم حذف عرض الهدية بنجاح 🗑️🎁');
  };

  const getDefaultDiscountDateRange = () => {
    const start = getBaghdadDateYMD();
    const end = getDiscountEndDec29YMD(start);
    return { start, end };
  };

  // Percentage Quantity Discount Promotions (عروض تخفيض الأسعار % للمفرد والجملة)
  const [discountPromotions, setDiscountPromotions] = useState<DiscountPromotion[]>(() => {
    const { start, end } = getDefaultDiscountDateRange();
    const dec29AppliedLocal = (() => {
      try {
        return localStorage.getItem('app_discount_dec29_v1') === '1';
      } catch {
        return false;
      }
    })();
    try {
      const saved = localStorage.getItem('app_discount_promotions');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) {
          return parsed.map((d: DiscountPromotion) => ({
            ...d,
            startDate: d.startDate || start,
            endDate: dec29AppliedLocal ? (d.endDate || end) : end,
          }));
        }
      }
    } catch {}
    return DEFAULT_ALL_DISCOUNT_PROMOTIONS.map((item) => ({
      ...item,
      startDate: item.startDate || start,
      endDate: item.endDate || end,
    }));
  });

  const discountSeedAttemptedRef = useRef<boolean>(false);
  const discountWholesaleSeedAttemptedRef = useRef<boolean>(false);

  useEffect(() => {
    if (isPowerSavingMode || isFirestoreQuotaExceeded) return;
    let isCancelled = false;
    let unsub: (() => void) | null = null;

    const timer = setTimeout(() => {
      if (isCancelled) return;
      unsub = safeOnSnapshot(
        collection(db, 'discount_promotions'),
        async (snapshot: any) => {
          if (isCancelled) return;
          const { start: defaultStart, end: defaultEnd } = getDefaultDiscountDateRange();
          const list: DiscountPromotion[] = [];
          if (!snapshot.empty) {
            snapshot.forEach((docSnap: any) => {
              const data = docSnap.data() as DiscountPromotion;
              if (data) {
                list.push({
                  ...data,
                  id: docSnap.id,
                  customerType: data.customerType === 'جملة' ? 'جملة' : 'مفرد',
                });
              }
            });

            const hasWholesaleInSnapshot = list.some((d) => d.customerType === 'جملة');
            const hasMissingDates = list.some((d) => !d.startDate || !d.endDate);
            const needsDec29Check = list.some((d) => d.endDate !== defaultEnd);

            if ((!hasWholesaleInSnapshot || hasMissingDates || needsDec29Check) && !discountWholesaleSeedAttemptedRef.current) {
              discountWholesaleSeedAttemptedRef.current = true;
              try {
                const seedRef = doc(db, 'settings', 'discount_promotions_seed');
                const seedSnap = await getDoc(seedRef);
                const seedData = seedSnap.exists() ? seedSnap.data() : {};
                const needsWholesaleSeed = !hasWholesaleInSnapshot && !seedData?.seededWholesaleV1;
                const needsDateBackfill = hasMissingDates && !seedData?.backfilledDatesV1;
                const needsDec29Migration = !seedData?.dec29EndDateV1 && needsDec29Check;

                if (needsWholesaleSeed || needsDateBackfill || needsDec29Migration) {
                  const nowTs = Date.now();
                  const batch = writeBatch(db);
                  let updatedList = [...list];

                  if (needsDateBackfill || needsDec29Migration) {
                    updatedList = updatedList.map((existing) => {
                      const shouldSetStart = !existing.startDate;
                      const shouldSetEnd = !existing.endDate || (needsDec29Migration && existing.endDate !== defaultEnd);
                      if (shouldSetStart || shouldSetEnd) {
                        const patchDates = {
                          startDate: existing.startDate || defaultStart,
                          endDate: needsDec29Migration ? defaultEnd : (existing.endDate || defaultEnd),
                          updatedAt: nowTs,
                        };
                        batch.set(doc(db, 'discount_promotions', existing.id), cleanFirestoreData(patchDates), { merge: true });
                        return { ...existing, ...patchDates };
                      }
                      return existing;
                    });
                  }

                  if (needsWholesaleSeed) {
                    DEFAULT_WHOLESALE_DISCOUNT_PROMOTIONS.forEach((item) => {
                      const fullItem: DiscountPromotion = {
                        ...item,
                        customerType: 'جملة',
                        startDate: item.startDate || defaultStart,
                        endDate: defaultEnd,
                        createdAt: nowTs,
                        updatedAt: nowTs,
                      };
                      batch.set(doc(db, 'discount_promotions', item.id), cleanFirestoreData(fullItem));
                      updatedList.push(fullItem);
                    });
                  }

                  batch.set(
                    seedRef,
                    {
                      seededV1: true,
                      seededWholesaleV1: true,
                      backfilledDatesV1: true,
                      dec29EndDateV1: true,
                      seededWholesaleAt: nowTs,
                    },
                    { merge: true }
                  );
                  await batch.commit();
                  if (!isCancelled) {
                    setDiscountPromotions(updatedList);
                    try {
                      localStorage.setItem('app_discount_promotions', JSON.stringify(updatedList));
                      localStorage.setItem('app_discount_dec29_v1', '1');
                    } catch {}
                  }
                  return;
                }
              } catch (wsSeedErr) {
                console.error('Error seeding wholesale discount promotions:', wsSeedErr);
              }
            }

            setDiscountPromotions(list);
            try {
              localStorage.setItem('app_discount_promotions', JSON.stringify(list));
              localStorage.setItem('app_discount_dec29_v1', '1');
            } catch {}
          } else if (!discountSeedAttemptedRef.current) {
            discountSeedAttemptedRef.current = true;
            try {
              const seedRef = doc(db, 'settings', 'discount_promotions_seed');
              const seedSnap = await getDoc(seedRef);
              if (!seedSnap.exists() || !seedSnap.data()?.seededV1) {
                const nowTs = Date.now();
                const batch = writeBatch(db);
                const seededList: DiscountPromotion[] = DEFAULT_ALL_DISCOUNT_PROMOTIONS.map((item) => {
                  const fullItem: DiscountPromotion = {
                    ...item,
                    startDate: item.startDate || defaultStart,
                    endDate: item.endDate || defaultEnd,
                    createdAt: nowTs,
                    updatedAt: nowTs,
                  };
                  batch.set(doc(db, 'discount_promotions', item.id), cleanFirestoreData(fullItem));
                  return fullItem;
                });
                batch.set(
                  seedRef,
                  { seededV1: true, seededWholesaleV1: true, backfilledDatesV1: true, dec29EndDateV1: true, seededAt: nowTs },
                  { merge: true }
                );
                await batch.commit();
                if (!isCancelled) {
                  setDiscountPromotions(seededList);
                  try {
                    localStorage.setItem('app_discount_promotions', JSON.stringify(seededList));
                    localStorage.setItem('app_discount_dec29_v1', '1');
                  } catch {}
                }
              } else {
                setDiscountPromotions([]);
                try {
                  localStorage.setItem('app_discount_promotions', JSON.stringify([]));
                } catch {}
              }
            } catch (seedErr) {
              console.error('Error seeding discount promotions:', seedErr);
            }
          } else {
            setDiscountPromotions([]);
            try {
              localStorage.setItem('app_discount_promotions', JSON.stringify([]));
            } catch {}
          }
        },
        (err: any) => {
          handleFirestoreError(err, 'discount_promotions');
        },
        'discount_promotions'
      );
    }, 1500);

    return () => {
      isCancelled = true;
      clearTimeout(timer);
      if (unsub) {
        try { unsub(); } catch {}
      }
    };
  }, [isPowerSavingMode, isFirestoreQuotaExceeded]);

  const addDiscountPromotion = async (discountData: Omit<DiscountPromotion, 'id' | 'createdAt'>) => {
    const newId = `disc_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    const { start: defaultStart, end: defaultEnd } = getDefaultDiscountDateRange();
    const resolvedCustomerType: 'مفرد' | 'جملة' = discountData.customerType === 'جملة' ? 'جملة' : 'مفرد';
    const newDiscount: DiscountPromotion = {
      ...discountData,
      customerType: resolvedCustomerType,
      startDate: discountData.startDate || defaultStart,
      endDate: discountData.endDate || defaultEnd,
      id: newId,
      createdAt: Date.now(),
      updatedAt: Date.now()
    };

    setDiscountPromotions(prev => {
      const next = [newDiscount, ...prev];
      try {
        localStorage.setItem('app_discount_promotions', JSON.stringify(next));
      } catch {}
      return next;
    });

    try {
      const docRef = doc(db, 'discount_promotions', newId);
      await setDoc(docRef, cleanFirestoreData(newDiscount));
    } catch (err) {
      console.error('Error adding discount promotion to Firestore:', err);
    }

    setUserMessage(`تمت إضافة عرض التخفيض (${discountData.discountPercent}% - ${resolvedCustomerType}) للمنتج (${discountData.productCode}) بنجاح 🏷️✅`);
  };

  const updateDiscountPromotion = async (id: string, updatedData: Partial<DiscountPromotion>) => {
    const updatePayload: Partial<DiscountPromotion> = {
      ...updatedData,
      ...(updatedData.customerType ? { customerType: updatedData.customerType === 'جملة' ? 'جملة' : 'مفرد' } : {}),
      updatedAt: Date.now(),
    };
    const cleaned = cleanFirestoreData(updatePayload);
    setDiscountPromotions(prev => {
      const next = prev.map(d => (d.id === id ? { ...d, ...updatePayload } : d));
      try {
        localStorage.setItem('app_discount_promotions', JSON.stringify(next));
      } catch {}
      return next;
    });

    try {
      const docRef = doc(db, 'discount_promotions', id);
      await setDoc(docRef, cleaned, { merge: true });
    } catch (err) {
      console.error('Error updating discount promotion in Firestore:', err);
    }

    setUserMessage('تم تحديث بيانات عرض التخفيض بنجاح 🏷️✨');
  };

  const bulkUpdateDiscountDates = async (
    customerType: 'الكل' | 'مفرد' | 'جملة',
    startDate: string,
    endDate: string
  ) => {
    if (!startDate || !endDate) return;
    const nowTs = Date.now();
    const targetDocs: DiscountPromotion[] = [];

    setDiscountPromotions(prev => {
      const next = prev.map(d => {
        const dType = d.customerType === 'جملة' ? 'جملة' : 'مفرد';
        if (customerType === 'الكل' || dType === customerType) {
          const updated = { ...d, startDate, endDate, updatedAt: nowTs };
          targetDocs.push(updated);
          return updated;
        }
        return d;
      });
      try {
        localStorage.setItem('app_discount_promotions', JSON.stringify(next));
      } catch {}
      return next;
    });

    if (targetDocs.length === 0) return;

    try {
      const batch = writeBatch(db);
      targetDocs.forEach((d) => {
        batch.set(
          doc(db, 'discount_promotions', d.id),
          cleanFirestoreData({ startDate, endDate, updatedAt: nowTs }),
          { merge: true }
        );
      });
      await batch.commit();
    } catch (err) {
      console.error('Error bulk updating discount dates in Firestore:', err);
    }

    const label = customerType === 'الكل' ? 'جميع العروض' : customerType === 'جملة' ? 'عروض الجملة' : 'عروض المفرد';
    setUserMessage(`تم تحديث تاريخ (${label}) من ${startDate} إلى ${endDate} بنجاح 📅✅`);
  };

  const deleteDiscountPromotion = async (id: string) => {
    setDiscountPromotions(prev => {
      const next = prev.filter(d => d.id !== id);
      try {
        localStorage.setItem('app_discount_promotions', JSON.stringify(next));
      } catch {}
      return next;
    });

    try {
      const docRef = doc(db, 'discount_promotions', id);
      await deleteDoc(docRef);
    } catch (err) {
      console.error('Error deleting discount promotion from Firestore:', err);
    }

    setUserMessage('تم حذف عرض التخفيض بنجاح 🗑️🏷️');
  };

  const resolveDiscountFields = useCallback((
    entryLike: {
      productName: string;
      quantity: number;
      priceMode?: 'retail' | 'wholesale';
      customerType?: string;
      isGift?: boolean;
    }
  ): Pick<SalesEntry, 'discountPercent' | 'originalUnitPrice' | 'discountedUnitPrice' | 'discountPromotionId'> => {
    if (entryLike.isGift) {
      return {
        discountPercent: 0,
        originalUnitPrice: 0,
        discountedUnitPrice: 0,
        discountPromotionId: ''
      };
    }

    const normName = (entryLike.productName || '').trim().toLowerCase();
    const prod = productsList.find(p => (p.productName || '').trim().toLowerCase() === normName);
    if (!prod) {
      return {
        discountPercent: 0,
        originalUnitPrice: 0,
        discountedUnitPrice: 0,
        discountPromotionId: ''
      };
    }

    const targetMode: 'retail' | 'wholesale' = isRetailPriceMode(entryLike.priceMode, entryLike.customerType)
      ? 'retail'
      : 'wholesale';

    const matchedTier = findMatchingDiscountPromotion(
      discountPromotions,
      prod.productCode,
      prod.productName,
      Number(entryLike.quantity) || 0,
      targetMode
    );

    const baseRt = typeof prod.retailPrice === 'string' ? parseArabicNumber(prod.retailPrice) : Number(prod.retailPrice) || 0;
    const baseWs = typeof prod.wholesalePrice === 'string' ? parseArabicNumber(prod.wholesalePrice) : Number(prod.wholesalePrice) || 0;
    const baseUnitPrice = targetMode === 'wholesale' ? (baseWs > 0 ? baseWs : baseRt) : (baseRt > 0 ? baseRt : baseWs);

    if (!matchedTier || baseUnitPrice <= 0) {
      return {
        discountPercent: 0,
        originalUnitPrice: baseUnitPrice,
        discountedUnitPrice: baseUnitPrice,
        discountPromotionId: ''
      };
    }

    return {
      discountPercent: matchedTier.discountPercent,
      originalUnitPrice: baseUnitPrice,
      discountedUnitPrice: calculateDiscountedPiecePrice(baseUnitPrice, matchedTier.discountPercent),
      discountPromotionId: matchedTier.id
    };
  }, [productsList, discountPromotions]);

  // Strict Data Retention Policy:
  // Invoices and sales entries are NEVER deleted automatically.
  // Records in current month tables remain intact throughout the month,
  // and old/historical invoices are permanently retained (only manual deletion by Admin is permitted).

  const [isOnline, setIsOnline] = useState<boolean>(navigator.onLine);
  const [pendingSyncCount, setPendingSyncCount] = useState<number>(() => {
    try {
      const raw = localStorage.getItem('pending_sales_entries');
      const arr = raw ? JSON.parse(raw) : [];
      return Array.isArray(arr) ? arr.length : 0;
    } catch {
      return 0;
    }
  });

  const syncInFlightRef = useRef<boolean>(false);
  const [syncProgress, setSyncProgress] = useState<{
    isSyncing: boolean;
    total: number;
    completed: number;
    remaining: number;
    remainingPercentage: number;
    completedPercentage: number;
  }>(() => {
    const initialCount = (() => {
      try {
        const raw = localStorage.getItem('pending_sales_entries');
        const arr = raw ? JSON.parse(raw) : [];
        return Array.isArray(arr) ? arr.length : 0;
      } catch {
        return 0;
      }
    })();
    return {
      isSyncing: false,
      total: initialCount,
      completed: 0,
      remaining: initialCount,
      remainingPercentage: initialCount > 0 ? 100 : 0,
      completedPercentage: 0,
    };
  });

  const getPendingQueue = (): SalesEntry[] => {
    try {
      const raw = localStorage.getItem('pending_sales_entries');
      const arr = raw ? JSON.parse(raw) : [];
      return Array.isArray(arr) ? arr : [];
    } catch {
      return [];
    }
  };

  const savePendingQueue = (queue: SalesEntry[]) => {
    try {
      localStorage.setItem('pending_sales_entries', JSON.stringify(queue));
      setPendingSyncCount(queue.length);
      if (!syncInFlightRef.current) {
        setSyncProgress({
          isSyncing: false,
          total: queue.length,
          completed: 0,
          remaining: queue.length,
          remainingPercentage: queue.length > 0 ? 100 : 0,
          completedPercentage: 0,
        });
      }
    } catch (e) {
      console.error('Error saving pending queue:', e);
    }
  };

  const syncPendingEntries = async () => {
    if (!navigator.onLine || syncInFlightRef.current) return;
    const pending = getPendingQueue();
    if (pending.length === 0) return;

    syncInFlightRef.current = true;
    const totalPending = pending.length;
    setSyncProgress({
      isSyncing: true,
      total: totalPending,
      completed: 0,
      remaining: totalPending,
      remainingPercentage: 100,
      completedPercentage: 0,
    });

    try {
      const failedEntries: SalesEntry[] = [];
      const CHUNK_SIZE = 15;
      let committedCount = 0;

      for (let i = 0; i < totalPending; i += CHUNK_SIZE) {
        const chunk = pending.slice(i, i + CHUNK_SIZE);
        try {
          const batch = writeBatch(db);
          for (const entry of chunk) {
            const entryRef = doc(db, 'sales_entries', entry.id);
            batch.set(entryRef, entry, { merge: true });
          }
          await batch.commit();
          committedCount += chunk.length;
        } catch (err) {
          console.error('Failed to commit pending sync chunk:', err);
          failedEntries.push(...chunk);
        }

        const unprocessed = pending.slice(i + chunk.length);
        const remainingQueue = [...failedEntries, ...unprocessed];
        savePendingQueue(remainingQueue);

        const processedCount = Math.min(totalPending, i + chunk.length);
        const completedPct = Math.round((processedCount / totalPending) * 100);
        const remainingPct = Math.max(0, 100 - completedPct);

        setSyncProgress({
          isSyncing: true,
          total: totalPending,
          completed: committedCount,
          remaining: remainingQueue.length,
          remainingPercentage: remainingPct,
          completedPercentage: completedPct,
        });
      }

      const finalRemaining = getPendingQueue().length;
      if (finalRemaining === 0 && totalPending > 0) {
        setUserMessage(`تمت مزامنة ${committedCount} مبيعة معلقة مع قاعدة البيانات بنجاح 🔄✅`);
      } else if (finalRemaining > 0) {
        setUserMessage(`تمت مزامنة ${committedCount} مبيعة بنجاح، وفشل مزامنة ${finalRemaining} مبيعة 🔄⚠️`);
      }
    } catch (e) {
      console.error('Error in syncPendingEntries:', e);
    } finally {
      syncInFlightRef.current = false;
      const finalRemaining = getPendingQueue().length;
      setSyncProgress({
        isSyncing: false,
        total: finalRemaining,
        completed: 0,
        remaining: finalRemaining,
        remainingPercentage: finalRemaining > 0 ? 100 : 0,
        completedPercentage: 0,
      });
    }
  };

  useEffect(() => {
    const handleOnline = () => {
      setIsOnline(true);
      syncPendingEntries();
    };
    const handleOffline = () => {
      setIsOnline(false);
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    if (navigator.onLine) {
      syncPendingEntries();
    }

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  const [syncFailureAlert, setSyncFailureAlert] = useState<boolean>(false);

  // Periodically check connection and pending sync status
  useEffect(() => {
    const interval = setInterval(() => {
      if (currentUser.isAdmin && navigator.onLine) {
        const pending = getPendingQueue();
        if (pending.length > 0) {
          // If pending entries are older than 2 minutes, trigger alert
          const now = Date.now();
          const oldest = pending.reduce((min, p) => Math.min(min, p.timestamp || now), now);
          if (now - oldest > 120000) {
            setSyncFailureAlert(true);
          } else {
            setSyncFailureAlert(false);
          }
        } else {
          setSyncFailureAlert(false);
        }
      } else {
        setSyncFailureAlert(false);
      }
    }, 10000); // Check every 10 seconds

    return () => clearInterval(interval);
  }, [currentUser.isAdmin]);

  const togglePowerSavingMode = () => {
    setIsPowerSavingMode(prev => {
      const next = !prev;
      try {
        localStorage.setItem('is_data_saver_mode', String(next));
      } catch {}
      setUserMessage(next ? 'تم تفعيل وضع توفير الطاقة 🔋🔌' : 'تم إيقاف وضع توفير الطاقة 🔋🔋');
      return next;
    });
  };

  // Battery status API integration for tablets (Chromium/Android/Edge)
  useEffect(() => {
    if (typeof navigator !== 'undefined' && 'getBattery' in navigator) {
      (navigator as any).getBattery?.().then((battery: any) => {
        const updateBatteryInfo = () => {
          const level = Math.round(battery.level * 100);
          setBatteryLevel(level);
          setIsBatteryCharging(battery.charging);

          // If autoEnableOnLowBattery is true and tablet is unplugged and battery <= threshold
          if (
            powerSavingSyncConfig.autoEnableOnLowBattery &&
            !battery.charging &&
            level <= (powerSavingSyncConfig.lowBatteryThresholdPercent || 20)
          ) {
            setIsPowerSavingMode(true);
            try {
              localStorage.setItem('is_data_saver_mode', 'true');
            } catch {}
          }
        };

        updateBatteryInfo();
        battery.addEventListener('levelchange', updateBatteryInfo);
        battery.addEventListener('chargingchange', updateBatteryInfo);
      }).catch(() => {});
    }
  }, [powerSavingSyncConfig.autoEnableOnLowBattery, powerSavingSyncConfig.lowBatteryThresholdPercent]);

  // Synchronize power saving sync settings across all tablets in real-time via Firestore
  useEffect(() => {
    if (isFirestoreQuotaExceeded || isGlobalQuotaExceeded()) return;

    const unsub = safeOnSnapshot(
      doc(db, 'app_settings', 'power_saving_sync_config'),
      (snapshot: any) => {
        if (snapshot.exists()) {
          const data = snapshot.data() as Partial<PowerSavingSyncConfig>;
          if (data) {
            setPowerSavingSyncConfig(prev => {
              const merged = { ...prev, ...data };
              try {
                localStorage.setItem('power_saving_sync_config', JSON.stringify(merged));
              } catch {}
              return merged;
            });
          }
        }
      },
      (err: any) => {
        logFirestoreErrorGracefully(err, 'power_saving_sync_config');
      },
      'power_saving_sync_config'
    );

    return () => {
      try { unsub(); } catch {}
    };
  }, [isFirestoreQuotaExceeded]);

  const updatePowerSavingSyncConfig = async (newConfig: Partial<PowerSavingSyncConfig>) => {
    const updated: PowerSavingSyncConfig = {
      ...powerSavingSyncConfig,
      ...newConfig,
      updatedAt: Date.now(),
      updatedBy: currentUser.name || 'الادمن',
    };

    setPowerSavingSyncConfig(updated);
    try {
      localStorage.setItem('power_saving_sync_config', JSON.stringify(updated));
    } catch {}

    if (!isFirestoreQuotaExceeded && navigator.onLine) {
      try {
        await setDoc(doc(db, 'app_settings', 'power_saving_sync_config'), updated, { merge: true });
        setUserMessage('تم حفظ وتعميم إعدادات توفير بطارية أجهزة المندوبين بنجاح 🔋⚡');
      } catch (err) {
        console.error('Failed to save power_saving_sync_config to Firestore:', err);
        setUserMessage('تم حفظ الإعدادات محلياً على هذا الجهاز 💾');
      }
    } else {
      setUserMessage('تم حفظ الإعدادات محلياً 💾');
    }
  };

  // Synchronize geofence proximity distance (default 100m) across all devices in real-time via Firestore
  useEffect(() => {
    if (isFirestoreQuotaExceeded || isGlobalQuotaExceeded()) return;

    const unsub = safeOnSnapshot(
      doc(db, 'app_settings', 'geofence_distance'),
      (snapshot: any) => {
        if (snapshot.exists()) {
          const data = snapshot.data();
          if (data && data.radiusMeters !== undefined && data.radiusMeters !== null) {
            const cleanMeters = sanitizeGeofenceRadiusMeters(data.radiusMeters);
            setGeofenceRadiusMeters(cleanMeters);
            try {
              localStorage.setItem('cache_geofence_radius_meters', String(cleanMeters));
            } catch {}
          }
        }
      },
      (err: any) => {
        logFirestoreErrorGracefully(err, 'geofence_distance');
      },
      'geofence_distance'
    );

    return () => {
      try { unsub(); } catch {}
    };
  }, [isFirestoreQuotaExceeded]);

  const updateGeofenceRadiusMeters = async (meters: number): Promise<boolean> => {
    const isDataEntryUser = Boolean(
      currentUser?.role === 'dataEntry' ||
      currentUser?.username?.toLowerCase() === 'rafatdata' ||
      currentUser?.roleName?.includes('مدخل') ||
      currentUser?.name?.includes('مدخل') ||
      currentUser?.name === 'رأفت جمال' ||
      currentUser?.delegateName === 'رأفت جمال'
    );
    const isStrictAdminUser = Boolean(
      (currentUser?.isAdmin || currentUser?.role === 'admin' || currentUser?.name === 'الأدمن') &&
      currentUser?.role !== 'delegate' &&
      !isDataEntryUser
    );
    if (!isStrictAdminUser) {
      return false;
    }

    const parsed = Math.round(Number(meters));
    if (!Number.isFinite(parsed) || parsed < 1) {
      addToast({
        title: 'قيمة غير صالحة',
        message: 'يرجى إدخال مسافة صحيحة بالمتر (1 متر فأكثر).',
        type: 'reminder',
      });
      return false;
    }

    const cleanMeters = Math.min(parsed, 50000);
    setGeofenceRadiusMeters(cleanMeters);
    try {
      localStorage.setItem('cache_geofence_radius_meters', String(cleanMeters));
    } catch {}

    const payload = {
      radiusMeters: cleanMeters,
      updatedAt: Date.now(),
      updatedBy: currentUser?.name || 'الأدمن',
    };

    if (!isFirestoreQuotaExceeded && navigator.onLine) {
      try {
        await setDoc(doc(db, 'app_settings', 'geofence_distance'), payload, { merge: true });
        addToast({
          title: 'تم تحديث مسافة الشرط 📍',
          message: `تم حفظ مسافة السماح (${cleanMeters} متر) وتطبيقها على التطبيق بالكامل.`,
          type: 'success',
        });
        return true;
      } catch (err) {
        console.error('Failed to save geofence_distance to Firestore:', err);
        addToast({
          title: 'تعذر المزامنة السحابية',
          message: `تم حفظ المسافة (${cleanMeters} متر) محلياً، وسيتم إعادة المحاولة عند استقرار الاتصال.`,
          type: 'info',
        });
        return true;
      }
    } else {
      addToast({
        title: 'حفظ محلي',
        message: `تم حفظ مسافة السماح (${cleanMeters} متر) على هذا الجهاز.`,
        type: 'info',
      });
      return true;
    }
  };

  // --- Shared Debts & Invoice-Block Visibility Sync (used across Routes, Map, and Products screens) ---
  const effectiveDebtDelegateCode = useMemo(() => {
    if (currentUser?.delegateCode) return String(currentUser.delegateCode).trim();
    const account = delegateAccounts.find(
      (a) =>
        (a.delegateName && currentUser?.name && normalizeArabicText(a.delegateName) === normalizeArabicText(currentUser?.name)) ||
        (a.username && currentUser?.username && a.username.toLowerCase() === currentUser?.username.toLowerCase())
    );
    return account?.delegateCode ? String(account.delegateCode).trim() : undefined;
  }, [currentUser, delegateAccounts]);

  useEffect(() => {
    if (!currentUser) return;
    if (isFirestoreQuotaExceeded || isGlobalQuotaExceeded()) {
      setDebtsLoaded(true);
      return;
    }

    const activeCode = currentUser.delegateCode ? String(currentUser.delegateCode).trim() : effectiveDebtDelegateCode;
    const canViewAllDebts = Boolean(currentUser.isAdmin || currentUser.role === 'admin' || currentUser.role === 'dataEntry');

    let debtsQ;
    if (canViewAllDebts) {
      debtsQ = query(collection(db, 'debts'));
    } else if (activeCode) {
      debtsQ = query(collection(db, 'debts'), where('delegateCode', '==', activeCode));
    } else {
      debtsQ = query(collection(db, 'debts'), where('delegateCode', '==', 'NONE_MATCH'));
    }

    const unsubDebts = safeOnSnapshot(
      debtsQ,
      (snap: any) => {
        const loaded: DebtItem[] = [];
        snap.forEach((d: any) => loaded.push({ id: d.id, ...d.data() } as DebtItem));
        setDebts(loaded);
        setDebtsLoaded(true);
      },
      (err: any) => {
        logFirestoreErrorGracefully(err, 'debts in SalesContext');
        setDebtsLoaded(true);
      },
      'SalesContext-debts'
    );

    return () => {
      try { unsubDebts(); } catch {}
    };
  }, [currentUser, effectiveDebtDelegateCode, isFirestoreQuotaExceeded]);

  useEffect(() => {
    if (isFirestoreQuotaExceeded || isGlobalQuotaExceeded()) return;

    const unsubUnlocked = safeOnSnapshot(
      collection(db, 'unlocked_debts'),
      (snap: any) => {
        const map: Record<string, boolean> = {};
        const records: UnlockedDebtRecord[] = [];
        snap.forEach((docSnap: any) => {
          const data = docSnap.data();
          const rec: UnlockedDebtRecord = { id: docSnap.id, ...data };
          records.push(rec);
          map[docSnap.id] = true;
          const rawCode = String(data?.customerCode ?? '').trim();
          const normCode = parseArabicDigits(rawCode).trim().replace(/\.0+$/, '').toLowerCase();
          if (rawCode) map[rawCode] = true;
          if (normCode) map[`code:${normCode}`] = true;
          const rawName = String(data?.customerName ?? '').trim();
          const normName = normalizeArabicText(rawName);
          if (rawName) map[rawName] = true;
          if (normName) map[normName] = true;
        });
        setUnlockedDebtRecords(records);
        setUnlockedCustomerCodes(map);
      },
      (err: any) => {
        logFirestoreErrorGracefully(err, 'unlocked_debts in SalesContext');
      },
      'SalesContext-unlocked-debts'
    );

    return () => {
      try { unsubUnlocked(); } catch {}
    };
  }, [isFirestoreQuotaExceeded]);

  const normalizeDebtCustomerCode = useCallback((val?: unknown): string => {
    return parseArabicDigits(String(val ?? '')).trim().replace(/\.0+$/, '').toLowerCase();
  }, []);

  const isDebtDueTodayOrEarlier = useCallback((paymentDueDate?: string): boolean => {
    if (!paymentDueDate) return false;
    const raw = parseArabicDigits(String(paymentDueDate)).trim();
    if (!raw) return false;
    const todayStr = getBaghdadDateAndSeconds().todayStr;
    const parts = raw.split(/[-/]/);
    if (parts.length === 3) {
      let y = 0;
      let m = 0;
      let d = 0;
      if (parts[0].length === 4) {
        y = parseInt(parts[0], 10);
        m = parseInt(parts[1], 10);
        d = parseInt(parts[2], 10);
      } else if (parts[2].length === 4) {
        d = parseInt(parts[0], 10);
        m = parseInt(parts[1], 10);
        y = parseInt(parts[2], 10);
      }
      if (y > 1900 && m >= 1 && m <= 12 && d >= 1 && d <= 31) {
        const normalizedYmd = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
        return normalizedYmd <= todayStr;
      }
    }
    const dt = new Date(raw);
    if (isNaN(dt.getTime())) return false;
    const dtYmd = dt.toLocaleDateString('en-CA', { timeZone: 'Asia/Baghdad' });
    return dtYmd <= todayStr;
  }, []);

  const isCustomerDebtUnlocked = useCallback(
    (customerCode?: string, customerName?: string): boolean => {
      const rawCode = String(customerCode ?? '').trim();
      const normCode = normalizeDebtCustomerCode(rawCode);
      const rawName = String(customerName ?? '').trim();
      const normName = normalizeArabicText(rawName);

      if (rawCode && unlockedCustomerCodes[rawCode]) return true;
      if (normCode && unlockedCustomerCodes[`code:${normCode}`]) return true;
      if (rawName && unlockedCustomerCodes[rawName]) return true;
      if (normName && unlockedCustomerCodes[normName]) return true;

      return unlockedDebtRecords.some((rec) => {
        const recCode = normalizeDebtCustomerCode(rec.customerCode);
        const recName = normalizeArabicText(rec.customerName);
        if (normCode && recCode && normCode === recCode) return true;
        if (!normCode && normName && recName && normName === recName) return true;
        return false;
      });
    },
    [unlockedCustomerCodes, unlockedDebtRecords, normalizeDebtCustomerCode]
  );

  const getCustomerDebtBlockStatus = useCallback(
    (customerCode?: string, customerName?: string) => {
      const normCode = normalizeDebtCustomerCode(customerCode);
      const normName = normalizeArabicText(customerName);

      if (!normCode && !normName) {
        return {
          hasDebt: false,
          matchedDebts: [] as DebtItem[],
          totalDebtAmount: 0,
          earliestDueDate: '',
          hasDueDebt: false,
          isUnlocked: false,
          isInvoiceBlocked: false,
        };
      }

      // Whenever a debt row includes customerCode, match strictly by normalized code;
      // fall back to normalized name only when customerCode is absent on the debt row.
      // Matches regardless of due status (overdue "مستحق" OR not yet due "غير مستحق").
      const matchedDebts = debts.filter((d) => {
        const debtCode = normalizeDebtCustomerCode(d.customerCode);
        const debtName = normalizeArabicText(d.customerName);
        if (debtCode) {
          return Boolean(normCode && normCode === debtCode);
        }
        return Boolean(normName && debtName && normName === debtName);
      });

      const hasDebt = matchedDebts.length > 0;
      const totalDebtAmount = matchedDebts.reduce((sum, item) => sum + (Number(item.amountDue) || 0), 0);
      const earliestDueDate = matchedDebts
        .map((item) => String(item.paymentDueDate || '').trim())
        .filter(Boolean)
        .sort()[0] || '';
      const hasDueDebt = hasDebt && matchedDebts.some((item) => isDebtDueTodayOrEarlier(item.paymentDueDate));
      const isUnlocked = hasDebt ? isCustomerDebtUnlocked(customerCode, customerName) : false;
      const isInvoiceBlocked = hasDebt && !isUnlocked;

      return {
        hasDebt,
        matchedDebts,
        totalDebtAmount,
        earliestDueDate,
        hasDueDebt,
        isUnlocked,
        isInvoiceBlocked,
      };
    },
    [debts, normalizeDebtCustomerCode, isDebtDueTodayOrEarlier, isCustomerDebtUnlocked]
  );

  // Adaptive background data sync and polling interval based on power saving mode & tablet battery settings
  useEffect(() => {
    if (!navigator.onLine) return;

    let intervalMs: number | null = null;
    const isPowerSaveActive = isPowerSavingMode;

    if (isPowerSaveActive && powerSavingSyncConfig.reduceSyncFrequencyOnPowerSave) {
      const minutes = powerSavingSyncConfig.powerSaveSyncIntervalMinutes;
      if (minutes > 0) {
        intervalMs = minutes * 60 * 1000;
      } else {
        // 0 = On-action only (disable background periodic polling completely to maximize battery life)
        intervalMs = null;
      }
    } else {
      // Normal mode sync interval (default 5 minutes)
      const minutes = powerSavingSyncConfig.normalSyncIntervalMinutes || 5;
      intervalMs = minutes * 60 * 1000;
    }

    if (intervalMs === null) {
      return;
    }

    const pollingInterval = setInterval(() => {
      if (navigator.onLine) {
        syncPendingEntries();
      }
    }, intervalMs);

    return () => clearInterval(pollingInterval);
  }, [isPowerSavingMode, powerSavingSyncConfig]);

  // Lazy-load historical invoices & archive datasets (T+1800ms) with non-blocking chunking & indexed scoping
  useEffect(() => {
    if (isFirestoreQuotaExceeded || isGlobalQuotaExceeded()) return;

    let isCancelled = false;
    let unsubAll: (() => void) | null = null;
    const archiveMap = new globalThis.Map<string, SalesEntry>();

    const lazyTimer = setTimeout(() => {
      if (isCancelled) return;

      const isSauceUser =
        currentUser?.role === 'sauceOnly' ||
        currentUser?.username?.toLowerCase() === 'mohammedsauce' ||
        currentUser?.name === 'محمد الصلصات';

      const isDelegateUser = !currentUser?.isAdmin && !isSauceUser && Boolean(currentUser?.name);

      // Scoped & bounded query: avoid downloading tens of thousands of historical archive docs on startup
      // Full history is paginated via cursor-based Infinite Scroll in OldInvoicesScreen
      const archiveQuery = isDelegateUser
        ? query(
            collection(db, 'sales_entries_archive'),
            where('delegateName', '==', currentUser.name),
            orderBy('timestamp', 'desc'),
            limit(400)
          )
        : query(
            collection(db, 'sales_entries_archive'),
            orderBy('timestamp', 'desc'),
            limit(600)
          );

      // 1. Asynchronously fetch recent archive in the background and merge into state
      getDocs(archiveQuery)
        .then((snap) => {
          if (isCancelled) return;
          const loadedArchive: SalesEntry[] = [];
          snap.forEach((docSnap) => {
            const raw = docSnap.data() as SalesEntry;
            const entry = {
              ...raw,
              delegateName: mapDelegateName(raw?.delegateName),
              id: raw?.id || docSnap.id,
            } as SalesEntry;
            if (entry.id) {
              archiveMap.set(entry.id, entry);
              loadedArchive.push(entry);
            }
          });
          if (loadedArchive.length > 0) {
            setAllSalesEntries((prev) => {
              const merged = new globalThis.Map<string, SalesEntry>();
              loadedArchive.forEach((e) => {
                if (e.id) merged.set(e.id, e);
              });
              prev.forEach((e) => {
                if (e?.id) merged.set(e.id, e);
              });
              return Array.from(merged.values());
            });
          }
        })
        .catch((err) => {
          handleFirestoreError(err, 'sales_entries_archive');
        });

      // 2. Safe live listener with chunked batched processing (scoped for delegates)
      const salesLiveQuery = isDelegateUser
        ? query(collection(db, 'sales_entries'), where('delegateName', '==', currentUser.name))
        : collection(db, 'sales_entries');

      unsubAll = safeOnSnapshot(
        salesLiveQuery,
        (snapshot: any) => {
          if (isCancelled) return;

          const docs = snapshot.docs || [];
          const entriesMap = new globalThis.Map<string, SalesEntry>();

          archiveMap.forEach((entry, id) => {
            entriesMap.set(id, entry);
          });

          // Non-blocking chunking for heavy datasets (>250 rows)
          const CHUNK_SIZE = 250;
          if (docs.length > CHUNK_SIZE) {
            let idx = 0;
            const processBatch = () => {
              if (isCancelled) return;
              const limit = Math.min(idx + CHUNK_SIZE, docs.length);
              for (; idx < limit; idx++) {
                const docSnap = docs[idx];
                const data = docSnap.data() as SalesEntry;
                if (data && data.id) {
                  entriesMap.set(data.id, { ...data, delegateName: mapDelegateName(data.delegateName) });
                }
              }

              if (idx < docs.length) {
                setTimeout(processBatch, 8);
              } else {
                const allArr = Array.from(entriesMap.values());
                setAllSalesEntries(allArr);
                try {
                  const serialized = JSON.stringify(allArr);
                  if (serialized.length <= 1_500_000) {
                    safeSetItem('cache_all_sales_entries', serialized);
                  } else {
                    pruneDisposableLocalStorageCaches();
                  }
                } catch {}
              }
            };
            processBatch();
          } else {
            docs.forEach((docSnap: any) => {
              const data = docSnap.data() as SalesEntry;
              if (data && data.id) {
                entriesMap.set(data.id, { ...data, delegateName: mapDelegateName(data.delegateName) });
              }
            });
            const allArr = Array.from(entriesMap.values());
            setAllSalesEntries(allArr);
            try {
              const serialized = JSON.stringify(allArr);
              if (serialized.length <= 1_500_000) {
                safeSetItem('cache_all_sales_entries', serialized);
              } else {
                pruneDisposableLocalStorageCaches();
              }
            } catch {}
          }
        },
        (err: any) => {
          handleFirestoreError(err, 'sales_entries_all');
        },
        'sales_entries_all'
      );
    }, 1800);

    return () => {
      isCancelled = true;
      clearTimeout(lazyTimer);
      if (unsubAll) {
        try { unsubAll(); } catch {}
      }
    };
  }, [isFirestoreQuotaExceeded, currentUser?.isAdmin, currentUser?.name, currentUser?.role]);

  useEffect(() => {
    try {
      localStorage.setItem('cache_sales_entries', JSON.stringify(salesEntries));
    } catch {}
  }, [salesEntries]);



  useEffect(() => {
    if (userMessage) {
      const timer = setTimeout(() => {
        setUserMessage(null);
      }, 10000);
      return () => clearTimeout(timer);
    }
  }, [userMessage]);

  const [isLoggedIn, setIsLoggedIn] = useState<boolean>(() => {
    const loginFlag = localStorage.getItem('app_is_logged_in') === 'true';
    const savedUser = localStorage.getItem('app_current_user');

    return loginFlag && !!savedUser;
  });

  const [isDarkMode, setIsDarkMode] = useState<boolean>(() => {
    const saved = localStorage.getItem('app_is_dark_mode');
    return saved === 'true';
  });

  const toggleDarkMode = () => {
    setIsDarkMode((prev) => !prev);
  };

  useEffect(() => {
    safeSetItem('app_is_dark_mode', String(isDarkMode));
    if (typeof document !== 'undefined') {
      document.documentElement.classList.toggle('dark', isDarkMode);
      document.documentElement.style.colorScheme = isDarkMode ? 'dark' : 'light';
    }
  }, [isDarkMode]);

  const checkAndTriggerMilestoneToasts = (
    delegateName: string,
    prevWeightKg: number,
    newWeightKg: number,
    dailyTargetKg: number
  ) => {
    if (dailyTargetKg <= 0) return;

    const prevPct = (prevWeightKg / dailyTargetKg) * 100;
    const newPct = (newWeightKg / dailyTargetKg) * 100;

    if (prevPct < 50 && newPct >= 50) {
      addToast({
        type: 'milestone_50',
        title: 'وصلت إلى 50% من الهدف اليومي! 🎯',
        message: `أحسنت يا بطل (${delegateName})! أتممت 50% من هدفك اليومي (${newPct.toFixed(0)}%).`,
        percentage: newPct,
        delegateName,
      });
    }

    if (prevPct < 75 && newPct >= 75) {
      addToast({
        type: 'milestone_75',
        title: 'وصلت إلى 75% من الهدف اليومي! ⚡',
        message: `إنجاز ممتاز يا (${delegateName})! وصلت إلى 75% من هدفك اليومي.`,
        percentage: newPct,
        delegateName,
      });
    }

    if (prevPct < 100 && newPct >= 100) {
      addToast({
        type: 'milestone_100',
        title: 'تهانينا! تحقيق 100% من الهدف اليومي! 🏆🎉',
        message: `أداء استثنائي يا (${delegateName})! حققت كامل التاركت اليومي بنجاح (${newPct.toFixed(0)}%)!`,
        percentage: newPct,
        delegateName,
      });
    }
    
    if (prevPct <= 100 && newPct > 100) {
      addToast({
        type: 'success',
        title: 'تجاوزت الهدف اليومي! 🚀',
        message: `أنت رائع يا (${delegateName})! لقد تجاوزت هدفك اليومي بنسبة (${newPct.toFixed(0)}%). استمر في هذا الأداء الرائع!`,
        percentage: newPct,
        delegateName,
      });
    }
  };

  // 1. Independent listener for delegate accounts (only once on mount, immune to date/delegate switching)
  useEffect(() => {
    if (isFirestoreQuotaExceeded) return;
    const unsubAccounts = safeOnSnapshot(
      collection(db, 'delegate_accounts'),
      (snapshot: any) => {
        const accs: DelegateAccount[] = [];
        snapshot.forEach((docSnap: any) => {
          const data = docSnap.data() as DelegateAccount;
          if (data && data.username) {
            const rawNorm = normalizeArabicText(data.delegateName);
            if (rawNorm.includes('شرقاط') || data.username.trim().toLowerCase() === 'del6') {
              return;
            }
            const mappedDelName = mapDelegateName(data.delegateName);
            if (rawNorm === 'صباح فرحان' && mappedDelName === 'محمود يوسف') {
              setDoc(docSnap.ref, { delegateName: 'محمود يوسف' }, { merge: true }).catch(() => {});
            }
            const fixedPhone = getFixedDelegatePhone(mappedDelName, data.delegateCode, data.username);
            accs.push({
              ...data,
              delegateName: mappedDelName,
              phone: fixedPhone || data.phone,
            });
          }
        });

        // Merge metadata-only defaults for display without writing blank passwords back to Firestore
        const mergedAccs = [...accs];
        DEFAULT_DELEGATE_ACCOUNTS_ENTITIES.forEach((defAcc) => {
          const exists = mergedAccs.some(
            (a) => a.username.toLowerCase() === defAcc.username.toLowerCase()
          );
          if (!exists) {
            mergedAccs.push(defAcc);
          }
        });

        if (mergedAccs.length > 0) {
          setDelegateAccounts(mergedAccs);
          setCurrentUser((prev) => {
            if (!prev || prev.isAdmin) return prev;
            const matchedAcc = mergedAccs.find(
              (a) =>
                (prev.username && a.username?.toLowerCase() === prev.username.toLowerCase()) ||
                (prev.name && a.delegateName === prev.name)
            );
            if (matchedAcc && matchedAcc.delegateCode && matchedAcc.delegateCode !== prev.delegateCode) {
              const updated = { ...prev, delegateCode: matchedAcc.delegateCode };
              try {
                localStorage.setItem('app_current_user', JSON.stringify(updated));
              } catch {}
              return updated;
            }
            return prev;
          });
        }
      },
      (err: any) => {
        handleFirestoreError(err, 'delegate_accounts');
        setDelegateAccounts((prev) => (prev.length > 0 ? prev : DEFAULT_DELEGATE_ACCOUNTS_ENTITIES));
      },
      'delegate_accounts'
    );

    return () => unsubAccounts();
  }, [isFirestoreQuotaExceeded]);

  // 1.5 One-time guarded Firestore migration: replace صباح فرحان with محمود يوسف across all collections
  useEffect(() => {
    if (isFirestoreQuotaExceeded || isGlobalQuotaExceeded()) return;
    try {
      if (localStorage.getItem('migration_sabah_to_mahmoud_v1') === 'done') return;
    } catch {}

    let cancelled = false;
    (async () => {
      try {
        const sentinelRef = doc(db, 'app_settings', 'migration_sabah_to_mahmoud_v1');
        const sentinelSnap = await getDoc(sentinelRef);
        if (sentinelSnap.exists() && sentinelSnap.data()?.done === true) {
          try { localStorage.setItem('migration_sabah_to_mahmoud_v1', 'done'); } catch {}
          return;
        }
        if (cancelled) return;

        const oldName = 'صباح فرحان';
        const newName = 'محمود يوسف';
        const collectionsWithDelegateName = [
          'delegate_accounts',
          'routes',
          'delegate_targets',
          'report11_targets',
          'sales_entries',
          'sales_entries_archive',
          'target_locks',
          'additional_targets_delegates',
          'additional_target_uploaded_sales',
          'additional_target_willie_uploaded_sales',
          'product_customer_targets',
          'monthly_delegate_returns',
          'monthly_delegate_shop_returns',
          'delegate_penalties',
          'delegate_evaluation_points',
          'evaluation_alerts_log',
          'daily_evaluations',
          'daily_sales_completion',
          'delegate_custom_lock_times',
          'debts',
          'unlocked_debts',
          'damaged_products',
          'customer_info_notes',
          'rep_shop_locations',
          'new_customer_definitions',
          'unsuccessful_visits',
          'protein_product_requests',
          'expired_product_requests',
          'delegate_alerts',
          'delegate_notes',
          'delegate_notification_reads',
        ];

        const pendingUpdates: Array<{ ref: any; patch: Record<string, any> }> = [];
        const seenPaths = new Set<string>();
        const queueUpdate = (ref: any, patch: Record<string, any>) => {
          if (!ref?.path || seenPaths.has(ref.path)) return;
          seenPaths.add(ref.path);
          pendingUpdates.push({ ref, patch });
        };

        await Promise.all([
          ...collectionsWithDelegateName.map(async (colName) => {
            try {
              const snap = await getDocs(query(collection(db, colName), where('delegateName', '==', oldName)));
              snap.forEach((d) => queueUpdate(d.ref, { delegateName: newName }));
            } catch {}
          }),
          (async () => {
            try {
              const snap = await getDocs(query(collection(db, 'routes'), where('delegateCode', '==', '60040892')));
              snap.forEach((d) => {
                if (normalizeArabicText(d.data()?.delegateName) === oldName) {
                  queueUpdate(d.ref, { delegateName: newName });
                }
              });
            } catch {}
          })(),
          (async () => {
            try {
              const snap = await getDocs(query(collection(db, 'rep_live_locations'), where('rep_name', '==', oldName)));
              snap.forEach((d) => queueUpdate(d.ref, { rep_name: newName }));
            } catch {}
          })(),
          (async () => {
            try {
              const snap = await getDocs(query(collection(db, 'delegate_custom_lock_times'), where('delegate', '==', oldName)));
              snap.forEach((d) => queueUpdate(d.ref, { delegate: newName, delegateName: newName }));
            } catch {}
          })(),
          (async () => {
            try {
              const accRef = doc(db, 'delegate_accounts', 'sbhkala');
              const accSnap = await getDoc(accRef);
              if (accSnap.exists() && normalizeArabicText(accSnap.data()?.delegateName) === oldName) {
                queueUpdate(accRef, { delegateName: newName });
              }
            } catch {}
          })(),
        ]);

        if (cancelled) return;

        for (let i = 0; i < pendingUpdates.length; i += 400) {
          const chunk = pendingUpdates.slice(i, i + 400);
          const batch = writeBatch(db);
          chunk.forEach(({ ref, patch }) => batch.set(ref, patch, { merge: true }));
          await batch.commit();
        }

        await setDoc(
          sentinelRef,
          { done: true, updatedCount: pendingUpdates.length, migratedAt: new Date().toISOString() },
          { merge: true }
        );
        try { localStorage.setItem('migration_sabah_to_mahmoud_v1', 'done'); } catch {}
      } catch (err) {
        console.warn('Migration صباح فرحان -> محمود يوسف skipped/deferred:', err);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [isFirestoreQuotaExceeded]);

  // 2. Independent listener for targets and locks (depends only on user role/name, not date/delegate)
  useEffect(() => {
    if (isFirestoreQuotaExceeded) return;
    const isSauceUser =
      currentUser?.role === 'sauceOnly' ||
      currentUser?.username?.toLowerCase() === 'mohammedsauce' ||
      currentUser?.name === 'محمد الصلصات';

    let targetsQuery;
    if (currentUser?.isAdmin || isSauceUser) {
      targetsQuery = collection(db, 'delegate_targets');
    } else {
      targetsQuery = query(
        collection(db, 'delegate_targets'),
        where('delegateName', '==', currentUser?.name || '')
      );
    }

    const unsubTargets = safeOnSnapshot(
      targetsQuery,
      (snapshot: any) => {
        const targets: DelegateTarget[] = [];
        snapshot.forEach((doc: any) => {
          const data = doc.data() as DelegateTarget;
          if (data) {
            targets.push({ ...data, delegateName: mapDelegateName(data.delegateName), id: doc.id });
          }
        });
        setDelegateTargets(targets);
        try {
          localStorage.setItem('cache_delegate_targets', JSON.stringify(targets));
        } catch {}
      },
      (err: any) => {
        handleFirestoreError(err, 'delegate_targets');
      },
      'delegate_targets'
    );

    let locksQuery;
    if (currentUser?.isAdmin || isSauceUser) {
      locksQuery = collection(db, 'target_locks');
    } else {
      locksQuery = query(
        collection(db, 'target_locks'),
        where('delegateName', '==', currentUser?.name || '')
      );
    }

    const unsubLocks = safeOnSnapshot(
      locksQuery,
      (snapshot: any) => {
        const locks: Record<string, number> = {};
        snapshot.forEach((docSnap: any) => {
          const data = docSnap.data();
          const delName = mapDelegateName(data.delegateName || docSnap.id);
          if (delName && data.lockTimestamp) {
            locks[delName] = Number(data.lockTimestamp);
          }
        });
        setTargetLockMap(locks);
        try {
          localStorage.setItem('cache_target_locks', JSON.stringify(locks));
        } catch {}
      },
      (err: any) => {
        handleFirestoreError(err, 'target_locks');
      },
      'target_locks'
    );

    return () => {
      unsubTargets();
      unsubLocks();
    };
  }, [currentUser?.isAdmin, currentUser?.name, currentUser?.role, currentUser?.username, isFirestoreQuotaExceeded]);

  // 3. Independent listener for sales entries (scoped to selected date and delegate)
  useEffect(() => {
    if (isFirestoreQuotaExceeded) return;
    const isSauceUser =
      currentUser?.role === 'sauceOnly' ||
      currentUser?.username?.toLowerCase() === 'mohammedsauce' ||
      currentUser?.name === 'محمد الصلصات';

    let salesQuery;
    if (currentUser?.isAdmin || isSauceUser) {
      if (selectedDelegate === 'الكل' || isSauceUser) {
        salesQuery = query(collection(db, 'sales_entries'), where('dateString', '==', selectedDate));
      } else {
        salesQuery = query(
          collection(db, 'sales_entries'),
          where('dateString', '==', selectedDate),
          where('delegateName', '==', selectedDelegate)
        );
      }
    } else {
      salesQuery = query(
        collection(db, 'sales_entries'),
        where('dateString', '==', selectedDate),
        where('delegateName', '==', currentUser?.name || '')
      );
    }

    const unsubSales = safeOnSnapshot(
      salesQuery,
      (snapshot: any) => {
        const entriesMap = new globalThis.Map<string, SalesEntry>();
        snapshot.forEach((doc: any) => {
          const data = doc.data() as SalesEntry;
          if (data && data.id) {
            entriesMap.set(data.id, { ...data, delegateName: mapDelegateName(data.delegateName) });
          }
        });
        const pending = getPendingQueue();
        pending.forEach((entry) => {
          if (entry.dateString === selectedDate) {
            if (currentUser?.isAdmin || isSauceUser) {
              if (selectedDelegate === 'الكل' || isSauceUser || entry.delegateName?.trim().toLowerCase() === selectedDelegate?.trim().toLowerCase()) {
                entriesMap.set(entry.id, entry);
              }
            } else {
              if (entry.delegateName?.trim().toLowerCase() === currentUser?.name?.trim().toLowerCase()) {
                entriesMap.set(entry.id, entry);
              }
            }
          }
        });
        setSalesEntries(Array.from(entriesMap.values()));
      },
      (err: any) => {
        handleFirestoreError(err, 'sales_entries');
        const entriesMap = new globalThis.Map<string, SalesEntry>();
        const pending = getPendingQueue();
        pending.forEach((entry) => {
          if (entry.dateString === selectedDate) {
            if (currentUser?.isAdmin || isSauceUser) {
              if (selectedDelegate === 'الكل' || isSauceUser || entry.delegateName?.trim().toLowerCase() === selectedDelegate?.trim().toLowerCase()) {
                entriesMap.set(entry.id, entry);
              }
            } else {
              if (entry.delegateName?.trim().toLowerCase() === currentUser?.name?.trim().toLowerCase()) {
                entriesMap.set(entry.id, entry);
              }
            }
          }
        });
        setSalesEntries(Array.from(entriesMap.values()));
      },
      'sales_entries_today'
    );

    return () => {
      unsubSales();
    };
  }, [currentUser?.isAdmin, currentUser?.name, currentUser?.role, currentUser?.username, selectedDate, selectedDelegate, isFirestoreQuotaExceeded]);

  const saveSalesEntries = async (
    newEntriesData: Omit<SalesEntry, 'id' | 'timestamp'>[]
  ) => {
    if (newEntriesData.length === 0) return;

    const activeDelegateName = newEntriesData[0].delegateName;
    const addedWeight = newEntriesData.reduce((sum, e) => sum + e.totalWeightKg, 0);
    

    const prevWeight = salesEntries
      .filter(
        (e) =>
          e.delegateName?.trim().toLowerCase() === activeDelegateName?.trim().toLowerCase() &&
          e.dateString === selectedDate
      )
      .reduce((sum, e) => sum + e.totalWeightKg, 0);

    const newWeight = prevWeight + addedWeight;

    const delTargets = delegateTargets.filter(
      (t) => t.delegateName?.trim().toLowerCase() === activeDelegateName?.trim().toLowerCase()
    );

    const dailyTargetKg = delTargets.reduce((sum, t) => sum + t.dailyTargetWeightKg, 0) || 800;
    const now = Date.now();

    const newCommittedEntries: SalesEntry[] = [];
    const updatedEntries: SalesEntry[] = [];

    newEntriesData.forEach((data, idx) => {
      const existing = salesEntries.find(
        (e) => 
          e.dateString === selectedDate &&
          e.delegateName?.trim().toLowerCase() === activeDelegateName?.trim().toLowerCase() &&
          e.customerName?.trim() === data.customerName?.trim() &&
          e.productName === data.productName &&
          e.priceMode === data.priceMode &&
          Boolean(e.isGift) === Boolean(data.isGift)
      );
      
      if (existing) {
        const alreadyUpdatedIndex = updatedEntries.findIndex(e => e.id === existing.id);
        if (alreadyUpdatedIndex >= 0) {
           const prevUpd = updatedEntries[alreadyUpdatedIndex];
           const mergedQty = prevUpd.quantity + data.quantity;
           const discFields = resolveDiscountFields({
             productName: prevUpd.productName,
             quantity: mergedQty,
             priceMode: prevUpd.priceMode,
             customerType: prevUpd.customerType,
             isGift: prevUpd.isGift
           });
           updatedEntries[alreadyUpdatedIndex] = {
             ...prevUpd,
             quantity: mergedQty,
             enteredQuantity: (prevUpd.enteredQuantity || 0) + (data.enteredQuantity || 0),
             totalWeightKg: prevUpd.totalWeightKg + data.totalWeightKg,
             ...discFields
           };
        } else {
           const mergedQty = existing.quantity + data.quantity;
           const discFields = resolveDiscountFields({
             productName: existing.productName,
             quantity: mergedQty,
             priceMode: existing.priceMode,
             customerType: existing.customerType,
             isGift: existing.isGift
           });
           updatedEntries.push({
             ...existing,
             quantity: mergedQty,
             enteredQuantity: (existing.enteredQuantity || 0) + (data.enteredQuantity || 0),
             totalWeightKg: existing.totalWeightKg + data.totalWeightKg,
             ...discFields
           });
        }
      } else {
        const alreadyNewIndex = newCommittedEntries.findIndex(e => 
          e.productName === data.productName && 
          e.customerName?.trim() === data.customerName?.trim() && 
          e.priceMode === data.priceMode &&
          Boolean(e.isGift) === Boolean(data.isGift)
        );
        if (alreadyNewIndex >= 0) {
           const prevNew = newCommittedEntries[alreadyNewIndex];
           const mergedQty = prevNew.quantity + data.quantity;
           const discFields = resolveDiscountFields({
             productName: prevNew.productName,
             quantity: mergedQty,
             priceMode: prevNew.priceMode,
             customerType: prevNew.customerType,
             isGift: prevNew.isGift
           });
           newCommittedEntries[alreadyNewIndex] = {
             ...prevNew,
             quantity: mergedQty,
             enteredQuantity: (prevNew.enteredQuantity || 0) + (data.enteredQuantity || 0),
             totalWeightKg: prevNew.totalWeightKg + data.totalWeightKg,
             ...discFields
           };
        } else {
           const id = `${now}_${idx}_${Math.random().toString(36).substr(2, 5)}`;
           const discFields = resolveDiscountFields({
             productName: data.productName,
             quantity: data.quantity,
             priceMode: data.priceMode,
             customerType: data.customerType,
             isGift: data.isGift
           });
           newCommittedEntries.push({ ...data, ...discFields, id, timestamp: now });
        }
      }
    });

    // Play subtle audio chime sound & trigger local notification toast
    playSuccessChimeSound();
    const custName = newEntriesData[0]?.customerName || 'الزبون';
    const custCode = newEntriesData[0]?.customerCode || '';
    markCustomerVisitedToday(custCode, custName);
    addToast({
      title: 'تم حفظ الفاتورة بنجاح 🧾✨',
      message: `زبون: ${custName} • الوزن: ${addedWeight.toFixed(1)} كغم (${newEntriesData.length} أصناف)`,
      type: 'success',
      delegateName: activeDelegateName,
    });

    if (!navigator.onLine) {
      const pending = getPendingQueue();
      savePendingQueue([...pending, ...newCommittedEntries, ...updatedEntries]);
      setSalesEntries((prev) => {
        let next = [...prev];
        updatedEntries.forEach(upd => {
           const i = next.findIndex(x => x.id === upd.id);
           if(i >= 0) next[i] = upd;
        });
        return [...next, ...newCommittedEntries];
      });
      setUserMessage('أنت في وضع عدم الاتصال. تم حفظ المبيعات محلياً وسيتم مزامنتها تلقائياً عند الاتصال 📴');
      checkAndTriggerMilestoneToasts(activeDelegateName, prevWeight, newWeight, dailyTargetKg);
      return;
    }

    try {
      const batch = writeBatch(db);
      newCommittedEntries.forEach((entry) => {
        const entryRef = doc(db, 'sales_entries', entry.id);
        batch.set(entryRef, entry);
      });
      updatedEntries.forEach((entry) => {
        const entryRef = doc(db, 'sales_entries', entry.id);
        batch.set(entryRef, entry, { merge: true });
      });
      await batch.commit();
      setUserMessage('تم حفظ المبيعات بنجاح ومزامنتها فوراً مع الأدمن ✅');
      checkAndTriggerMilestoneToasts(activeDelegateName, prevWeight, newWeight, dailyTargetKg);
    } catch (e) {
      console.error('Error saving sales entries, queueing offline:', e);
      const pending = getPendingQueue();
      savePendingQueue([...pending, ...newCommittedEntries, ...updatedEntries]);
      setSalesEntries((prev) => {
        let next = [...prev];
        updatedEntries.forEach(upd => {
           const i = next.findIndex(x => x.id === upd.id);
           if(i >= 0) next[i] = upd;
        });
        return [...next, ...newCommittedEntries];
      });
      setUserMessage('تعذر الاتصال بالخادم. تم حفظ المبيعات محلياً وسيتم مزامنتها لاحقاً 📴');
    }
  };

  const deleteSalesEntry = async (id: string, options?: { suppressToast?: boolean }) => {
    const entry = allSalesEntries.find(e => e.id === id) || salesEntries.find(e => e.id === id);
    setSalesEntries(prev => prev.filter(e => e.id !== id));
    setAllSalesEntries(prev => prev.filter(e => e.id !== id));
    try {
      await deleteDoc(doc(db, 'sales_entries', id));
      setUserMessage('تم حذف المنتج المسجل بنجاح ✅');
      if (entry && !options?.suppressToast) {
        addToast({
          title: 'تم حذف المنتج من الفاتورة 🗑️',
          message: `تم إزالة المنتج (${entry.productName}) من فاتورة الزبون (${entry.customerName || 'الزبون'})`,
          type: 'info',
          delegateName: entry.delegateName,
        });
      }
    } catch (e) {
      console.error('Error deleting entry:', e);
    }
  };

  const updateSalesEntry = async (id: string, updatedData: Partial<SalesEntry>) => {
    const entry = allSalesEntries.find(e => e.id === id);
    if (!entry) return;

    const newStatus = updatedData.status;
    const isCancelling = newStatus === 'cancelled' && entry.status !== 'cancelled';

    let finalPatch: Partial<SalesEntry> = { ...updatedData };
    if (
      updatedData.quantity !== undefined ||
      updatedData.productName !== undefined ||
      updatedData.priceMode !== undefined ||
      updatedData.customerType !== undefined ||
      updatedData.isGift !== undefined
    ) {
      const mergedEntry = { ...entry, ...updatedData };
      const discFields = resolveDiscountFields({
        productName: mergedEntry.productName,
        quantity: Number(mergedEntry.quantity) || 0,
        priceMode: mergedEntry.priceMode,
        customerType: mergedEntry.customerType,
        isGift: mergedEntry.isGift
      });
      finalPatch = { ...finalPatch, ...discFields };
    }
    
    const cleaned = cleanFirestoreData(finalPatch);
    setSalesEntries(prev => prev.map(e => e.id === id ? { ...e, ...cleaned } : e));
    setAllSalesEntries(prev => prev.map(e => e.id === id ? { ...e, ...cleaned } : e));
    
    try {
      await setDoc(doc(db, 'sales_entries', id), cleaned, { merge: true });
      setUserMessage('تم تعديل بيانات الطلب بنجاح');
    } catch (e) {
      console.error('Error updating entry:', e);
      setUserMessage('حدث خطأ أثناء تحديث الطلب');
    }
  };

  const availableAccounts = useMemo(() => {
    const accs: UserAccount[] = [
      { name: 'الأدمن', roleName: 'مدير النظام', isAdmin: true, username: 'YASIR', monthlyTargetKg: 0 },
    ];

    delegateAccounts.forEach((a) => {
      if (a.username.toLowerCase() === 'yasir') return;
      const isSauce =
        a.username?.toLowerCase() === 'mohammedsauce' ||
        a.role === 'sauceOnly' ||
        a.delegateName === 'محمد الصلصات';

      const fixedPhone = getFixedDelegatePhone(a.delegateName, a.delegateCode, a.username);
      accs.push({
        name: a.delegateName,
        phone: fixedPhone || a.phone,
        roleName: isSauce
          ? 'حساب مشاهدة'
          : a.isAdmin
          ? (a.role === 'dataEntry' ? 'مدخل بيانات / مدير' : 'مدير النظام')
          : 'مندوب مبيعات',
        isAdmin: isSauce ? false : a.isAdmin,
        role: isSauce ? 'sauceOnly' : a.role,
        username: a.username,
        monthlyTargetKg: isSauce ? 0 : a.monthlyTargetKg,
        delegateCode: isSauce ? undefined : a.delegateCode,
      });
    });

    if (!accs.some((a) => a.username?.toLowerCase() === 'rafatdata')) {
      accs.push({
        name: 'رأفت جمال',
        roleName: 'مدخل بيانات / مدير',
        isAdmin: true,
        role: 'dataEntry',
        username: 'rafatdata',
        monthlyTargetKg: 0,
      });
    }

    return accs;
  }, [delegateAccounts]);

  const delegatesList = useMemo(() => {
    return Array.from(
      new Set(
        availableAccounts
          .filter(
            (a) =>
              !a.isAdmin &&
              a.role !== 'dataEntry' &&
              a.role !== 'sauceOnly' &&
              a.role !== 'viewer' &&
              a.username?.toLowerCase() !== 'mohammedsauce' &&
              a.name !== 'محمد الصلصات' &&
              !a.name?.toLowerCase().includes('sauce') &&
              !isExcludedReportDelegate(a.name) &&
              !isExcludedReportDelegate(a.username)
          )
          .map((a) => a.name)
      )
    );
  }, [availableAccounts]);

  const rawSavedEntries = useMemo(() => {
    return salesEntries.filter((entry) => entry.dateString === selectedDate);
  }, [salesEntries, selectedDate]);

  const savedEntries = useMemo(() => {
    if (currentUser.isAdmin) {
      if (selectedDelegate === 'الكل') {
        return rawSavedEntries.filter((e) => !isExcludedReportDelegate(e.delegateName));
      }
      return rawSavedEntries.filter(
        (e) => e.delegateName?.trim().toLowerCase() === selectedDelegate?.trim().toLowerCase()
      );
    }
    return rawSavedEntries.filter(
      (e) => e.delegateName?.trim().toLowerCase() === currentUser.name?.trim().toLowerCase()
    );
  }, [rawSavedEntries, currentUser, selectedDelegate]);

  const categoryReports = useMemo(() => {
    const effectiveDelegate = !currentUser.isAdmin ? currentUser.name : selectedDelegate;

    let filteredEntries =
      effectiveDelegate === 'الكل' || effectiveDelegate === 'الأدمن'
        ? rawSavedEntries
        : rawSavedEntries.filter(
            (e) => e.delegateName?.trim().toLowerCase() === effectiveDelegate?.trim().toLowerCase()
          );

    filteredEntries = filteredEntries.filter((e) => !isExcludedReportDelegate(e.delegateName));

    const categoriesToUse = DEFAULT_CATEGORIES_LIST.filter(c => !isExcludedDelegateCategory(c));

    const reports = categoriesToUse.map((displayName, index) => {
      const salesWeightForCategory = filteredEntries
        .filter(
          (e) => (e.categoryName || '').trim().toLowerCase() === (displayName || '').trim().toLowerCase()
        )
        .reduce((sum, item) => sum + (Number(item.totalWeightKg) || 0), 0);

      let targetKg = 0;

      if (effectiveDelegate !== 'الكل' && effectiveDelegate !== 'الأدمن') {
        const found = delegateTargets.find(
          (t) =>
            t.delegateName?.trim().toLowerCase() === effectiveDelegate?.trim().toLowerCase() &&
            (t.categoryName || '').trim().toLowerCase() === (displayName || '').trim().toLowerCase()
        );
        targetKg = found ? (Number(found.dailyTargetWeightKg) || 0) : 0;
      } else {
        targetKg = (delegatesList || []).reduce((sum, del) => {
          const found = delegateTargets.find(
            (t) =>
              t.delegateName?.trim().toLowerCase() === del.trim().toLowerCase() &&
              (t.categoryName || '').trim().toLowerCase() === (displayName || '').trim().toLowerCase()
          );
          return sum + (found ? (Number(found.dailyTargetWeightKg) || 0) : 0);
        }, 0);
      }

      const percentage = targetKg > 0 ? (salesWeightForCategory / targetKg) * 100.0 : 0.0;
      const isAchieved = percentage >= 100.0;
      const remainingWeightKg = targetKg > salesWeightForCategory ? targetKg - salesWeightForCategory : 0;

      return {
        categoryId: index + 1,
        categoryName: displayName,
        dailySalesWeightKg: salesWeightForCategory,
        dailyTargetWeightKg: targetKg,
        percentage,
        isAchieved,
        remainingWeightKg,
      };
    });

    return reports.sort((a, b) => {
      const pA = isNaN(a.percentage) ? 0 : a.percentage;
      const pB = isNaN(b.percentage) ? 0 : b.percentage;
      return pA !== pB ? pA - pB : a.categoryId - b.categoryId;
    });
  }, [currentUser, selectedDelegate, rawSavedEntries, delegateTargets, delegatesList]);

  const loginAccount = (account: UserAccount) => {
    const isSauce =
      account.username?.toLowerCase() === 'mohammedsauce' ||
      account.role === 'sauceOnly' ||
      account.name === 'محمد الصلصات' ||
      account.delegateName === 'محمد الصلصات';

    const normalizedAccount: UserAccount = {
      ...account,
      name: mapDelegateName(account.name),
      roleName: isSauce ? 'حساب مشاهدة' : account.roleName,
      isAdmin: isSauce ? false : account.isAdmin,
      role: isSauce ? 'sauceOnly' : account.role,
      monthlyTargetKg: isSauce ? 0 : (account.monthlyTargetKg || 0),
      delegateCode: isSauce ? undefined : account.delegateCode,
    };
    setCurrentUser(normalizedAccount);
    const now = Date.now();
    setLoginTimestamp(now);
    const isDataEntryAcc =
      normalizedAccount.role === 'dataEntry' ||
      normalizedAccount.username?.toLowerCase() === 'rafatdata' ||
      normalizedAccount.name === 'رأفت جمال';
    const isAdminAcc =
      Boolean(normalizedAccount.isAdmin) ||
      normalizedAccount.role === 'admin' ||
      normalizedAccount.name === 'الأدمن' ||
      isDataEntryAcc;

    if (isSauce) {
      setSelectedDelegate('الكل');
      setActiveTab('item_tracking');
    } else if (!isAdminAcc) {
      setSelectedDelegate(normalizedAccount.name);
      setActiveTab('penalties');
    } else {
      setSelectedDelegate('الكل');
      setActiveTab('report_11');
    }
    setIsLoggedIn(true);
    safeSetItem('app_is_logged_in', 'true');
    safeSetItem('app_current_user', JSON.stringify(normalizedAccount));
    setUserMessage(`تم تسجيل الدخول بنجاح كـ: ${normalizedAccount.name}`);
  };

  const loginWithCredentials = async (
    usernameInput: string,
    passwordInput: string
  ): Promise<{ success: boolean; error?: string }> => {
    const u = usernameInput.trim().toLowerCase();
    const p = parseArabicDigits(passwordInput.trim());
    if (!u || !p) {
      return { success: false, error: 'يرجى كتابة اسم المستخدم والرمز السري' };
    }

    const withTimeout = <T,>(promise: Promise<T>, ms: number, fallback: T): Promise<T> => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      return Promise.race([
        promise.finally(() => {
          if (timer) clearTimeout(timer);
        }),
        new Promise<T>((resolve) => {
          timer = setTimeout(() => resolve(fallback), ms);
        }),
      ]);
    };

    // 0. Run server-side brute-force rate-limit check IN PARALLEL with short timeout
    const rateLimitPromise: Promise<boolean> = withTimeout(
      (async () => {
        try {
          const rlRes = await fetch('/api/auth/login-check', {
            method: 'POST',
            headers: await csrfHeaders({ 'Content-Type': 'application/json' }),
            credentials: 'same-origin',
            body: JSON.stringify({ username: u }),
          });
          return rlRes.status === 429;
        } catch {
          return false;
        }
      })(),
      1500,
      false
    );

    let matched: DelegateAccount | null = null;
    let matchedDocId: string | null = null;
    let needsRehash = false;

    const tryMatchAccount = async (candidate: DelegateAccount | undefined | null, docId?: string) => {
      if (!candidate || !candidate.password) return false;
      const check = await verifyPasswordWithMigration(p, candidate.password);
      if (check.matches) {
        matched = candidate;
        matchedDocId = docId || candidate.username.toLowerCase();
        needsRehash = check.needsRehash;
        return true;
      }
      return false;
    };

    // 1. Fast path: verify immediately against the live delegateAccounts snapshot already in memory (0ms network wait)
    const exactLocal = delegateAccounts.filter(
      (it) => it?.password && it.username?.toLowerCase() === u
    );
    const nameLocal =
      exactLocal.length > 0
        ? []
        : delegateAccounts.filter(
            (it) => it?.password && it.delegateName?.toLowerCase() === u
          );
    const localCandidates = exactLocal.length > 0 ? exactLocal : nameLocal;
    for (const candidate of localCandidates) {
      if (await tryMatchAccount(candidate, candidate.username.toLowerCase())) break;
    }

    // 2. Fallback to live Firestore only if not matched locally (e.g., fresh password change or empty cache)
    if (!matched) {
      try {
        const trimmedRaw = usernameInput.trim();
        const candidateIds = Array.from(
          new Set([u, trimmedRaw, u.toUpperCase()].filter(Boolean))
        );
        for (const cid of candidateIds) {
          const docRef = doc(db, 'delegate_accounts', cid);
          const docSnap = await withTimeout(getDoc(docRef), 3500, null);
          if (docSnap && docSnap.exists()) {
            if (await tryMatchAccount(docSnap.data() as DelegateAccount, docSnap.id)) {
              break;
            }
          }
        }

        if (!matched && candidateIds.length > 0) {
          const q = query(collection(db, 'delegate_accounts'), where('username', 'in', candidateIds));
          const querySnap = await withTimeout(getDocs(q), 3500, null);
          if (querySnap && !querySnap.empty) {
            for (const d of querySnap.docs) {
              if (await tryMatchAccount(d.data() as DelegateAccount, d.id)) break;
            }
          }
        }

        if (!matched) {
          const nameSnap = await withTimeout(getDocs(collection(db, 'delegate_accounts')), 3500, null);
          if (nameSnap) {
            for (const d of nameSnap.docs) {
              const data = d.data() as DelegateAccount;
              if (
                d.id.toLowerCase() === u ||
                data?.username?.toLowerCase() === u ||
                data?.delegateName?.toLowerCase() === u
              ) {
                if (await tryMatchAccount(data, d.id)) break;
              }
            }
          }
        }
      } catch (err) {
        console.error('Firestore lookup error during login:', err);
      }
    }

    // Enforce server brute-force rate limit if it responded 429
    const isRateLimited = await rateLimitPromise;
    if (isRateLimited) {
      logSecurityEvent({
        action: 'LOGIN_RATE_LIMITED',
        actorUsername: u,
        outcome: 'blocked',
      });
      return {
        success: false,
        error: 'محاولات تسجيل دخول كثيرة جداً. يرجى الانتظار والمحاولة لاحقاً.',
      };
    }

    if (matched) {
      const acc = matched as DelegateAccount;

      // Upgrade legacy plaintext passwords to salted PBKDF2-SHA-256 in the background (non-blocking)
      if (needsRehash && matchedDocId) {
        const docIdForRehash = matchedDocId;
        hashPassword(p)
          .then((hashed) =>
            setDoc(doc(db, 'delegate_accounts', docIdForRehash), { password: hashed }, { merge: true })
          )
          .catch((rehashErr) => {
            console.error('Password hash migration error:', rehashErr);
          });
      }

      const isSauce =
        acc.username?.toLowerCase() === 'mohammedsauce' ||
        acc.role === 'sauceOnly' ||
        acc.delegateName === 'محمد الصلصات';

      const userAcc: UserAccount = {
        name: acc.delegateName,
        roleName: isSauce
          ? 'حساب مشاهدة'
          : acc.isAdmin
          ? (acc.role === 'dataEntry' ? 'مدخل بيانات / مدير' : 'مدير النظام')
          : 'مندوب مبيعات',
        isAdmin: isSauce ? false : !!acc.isAdmin,
        role: isSauce ? 'sauceOnly' : (acc.role || (acc.isAdmin ? 'admin' : 'delegate')),
        username: acc.username,
        monthlyTargetKg: isSauce ? 0 : (acc.monthlyTargetKg || 0),
        delegateCode: isSauce ? undefined : acc.delegateCode,
      };

      // Create signed HttpOnly server session cookie in the background (non-blocking)
      csrfHeaders({ 'Content-Type': 'application/json' })
        .then((headers) =>
          fetch('/api/auth/session', {
            method: 'POST',
            headers,
            credentials: 'same-origin',
            keepalive: true,
            body: JSON.stringify({
              username: userAcc.username,
              name: userAcc.name,
              role: userAcc.role,
              isAdmin: userAcc.isAdmin,
              delegateCode: userAcc.delegateCode,
            }),
          })
        )
        .catch(() => {
          // non-blocking if server endpoint is offline
        });

      logSecurityEvent({
        action: 'LOGIN_SUCCESS',
        actorUsername: userAcc.username,
        actorName: userAcc.name,
        actorRole: userAcc.role,
        outcome: 'success',
      });

      loginAccount(userAcc);
      return { success: true };
    }

    csrfHeaders({ 'Content-Type': 'application/json' })
      .then((headers) =>
        fetch('/api/auth/login-failed', {
          method: 'POST',
          headers,
          credentials: 'same-origin',
          body: JSON.stringify({ username: u }),
        })
      )
      .catch(() => {});

    logSecurityEvent({
      action: 'LOGIN_FAILED',
      actorUsername: u,
      outcome: 'failure',
    });

    return { success: false, error: 'اسم المستخدم أو الرمز السري غير صحيح' };
  };

  const logout = () => {
    logSecurityEvent({
      action: 'LOGOUT',
      actorUsername: currentUser?.username || 'unknown',
      actorName: currentUser?.name,
      actorRole: currentUser?.role,
      outcome: 'success',
    });
    csrfHeaders()
      .then((headers) =>
        fetch('/api/auth/logout', { method: 'POST', headers, credentials: 'same-origin' })
      )
      .catch(() => {});
    setIsLoggedIn(false);
    safeSetItem('app_is_logged_in', 'false');
    try { localStorage.removeItem('app_current_user'); } catch {}
    setCurrentUser({
      name: 'ناجي خلف',
      roleName: 'مندوب مبيعات',
      isAdmin: false,
      username: 'najikala',
      monthlyTargetKg: 1500,
      delegateCode: '60037899',
    });
    setSelectedDelegate('الكل');
    setPrefilledEntryData(null);
    setShowQuickAdd(false);
    setActiveTab('entry');
    setUserMessage('تم تسجيل الخروج بنجاح');
  };



  const getDelegateLockStatus = (delegateName: string): DelegateLockStatus => {
    const setTimestamp = targetLockMap[delegateName] || 0;
    if (!setTimestamp) {
      return { isLocked: false, daysRemaining: 0, setDateStr: 'غير محدد', unlockDateStr: 'متاح', setTimestamp: 0 };
    }
    const elapsedMs = Date.now() - setTimestamp;
    const daysElapsed = Math.floor(elapsedMs / (24 * 60 * 60 * 1000));
    const isLocked = elapsedMs < THIRTY_ONE_DAYS_MS;
    const daysRemaining = isLocked ? Math.max(1, 31 - daysElapsed) : 0;
    return {
      isLocked,
      daysRemaining,
      setDateStr: formatEnglishDate(setTimestamp, 'غير محدد'),
      unlockDateStr: formatEnglishDate(setTimestamp + THIRTY_ONE_DAYS_MS, 'متاح'),
      setTimestamp,
    };
  };

  const unlockDelegateTargetManually = async (delegateName: string) => {
    try {
      const docId = delegateName.replace(/[\/\s]/g, '_');
      await deleteDoc(doc(db, 'target_locks', docId));
      setUserMessage(`تم إلغاء قفل التاركت للمندوب (${delegateName}) بنجاح.`);
    } catch (e) {
      console.error('Error unlocking target:', e);
    }
  };

  const updateDelegateTarget = async (delegateName: string, categoryName: string, targetKg: number) => {
    const now = Date.now();
    // Update local state immediately to avoid race condition and delay
    setDelegateTargets((prev) => {
      const idx = prev.findIndex(
        (t) =>
          t.delegateName?.trim().toLowerCase() === delegateName?.trim().toLowerCase() &&
          t.categoryName?.trim().toLowerCase() === categoryName?.trim().toLowerCase()
      );
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = { ...next[idx], dailyTargetWeightKg: targetKg, lastUpdatedTimestamp: now };
        return next;
      }
      return [
        ...prev,
        {
          id: `${delegateName}_${categoryName}`.replace(/[\/\s]/g, '_'),
          delegateName,
          categoryName,
          dailyTargetWeightKg: targetKg,
          lastUpdatedTimestamp: now,
        },
      ];
    });

    try {
      const docId = `${delegateName}_${categoryName}`.replace(/[\/\s]/g, '_');
      await setDoc(
        doc(db, 'delegate_targets', docId),
        {
          delegateName,
          categoryName,
          dailyTargetWeightKg: targetKg,
          lastUpdatedTimestamp: now,
          updatedAt: new Date(now).toISOString(),
        },
        { merge: true }
      );
      setIsOnline(true);
      setSyncFailureAlert(false);
      setPendingSyncCount(getPendingQueue().length);
    } catch (e) {
      console.error('Error updating delegate target:', e);
    }
  };

  const batchUpdateDelegateTargets = (
    delegateName: string,
    targetsList: { categoryName: string; targetKg: number }[],
    monthlyTargetKg?: number,
    forceUnlock: boolean = false
  ): boolean => {
    const lockStatus = getDelegateLockStatus(delegateName);
    if (lockStatus.isLocked && !forceUnlock) {
      setUserMessage(`عذراً! التاركت للمندوب (${delegateName}) مثبت لمدة 31 يوماً.`);
      return false;
    }

    const now = Date.now();

    // 1. Immediately update local targets to avoid race conditions and UI delay
    setDelegateTargets((prev) => {
      const filtered = prev.filter(
        (t) => t.delegateName?.trim().toLowerCase() !== delegateName.trim().toLowerCase()
      );
      const newTargets = targetsList.map((item) => ({
        id: `${delegateName}_${item.categoryName}`.replace(/[\/\s]/g, '_'),
        delegateName,
        categoryName: item.categoryName,
        dailyTargetWeightKg: item.targetKg,
        lastUpdatedTimestamp: now,
      }));
      return [...filtered, ...newTargets];
    });

    setTargetLockMap((prev) => ({ ...prev, [delegateName]: now }));

    // 2. Preserve cumulative monthly target without overwriting or losing saved values
    const accMatch = delegateAccounts.find(
      (a) =>
        a.delegateName?.trim().toLowerCase() === delegateName?.trim().toLowerCase() ||
        a.username?.toLowerCase() === delegateName?.trim().toLowerCase()
    );

    let effectiveMonthlyTarget: number;
    if (monthlyTargetKg !== undefined && monthlyTargetKg > 0) {
      effectiveMonthlyTarget = monthlyTargetKg;
    } else if (accMatch?.monthlyTargetKg && accMatch.monthlyTargetKg > 0) {
      effectiveMonthlyTarget = accMatch.monthlyTargetKg;
    } else {
      // Calculate cumulative target across 26 working days of daily category targets
      effectiveMonthlyTarget = targetsList.reduce((sum, item) => sum + (Number(item.targetKg) || 0), 0) * 26;
    }

    if (accMatch) {
      setDelegateAccounts((prev) =>
        prev.map((a) =>
          a.username.toLowerCase() === accMatch.username.toLowerCase()
            ? { ...a, monthlyTargetKg: effectiveMonthlyTarget, targetSetTimestamp: now }
            : a
        )
      );
    }

    try {
      const batch = writeBatch(db);
      targetsList.forEach((item) => {
        const docId = `${delegateName}_${item.categoryName}`.replace(/[\/\s]/g, '_');
        const targetRef = doc(db, 'delegate_targets', docId);
        batch.set(
          targetRef,
          {
            delegateName,
            categoryName: item.categoryName,
            dailyTargetWeightKg: item.targetKg,
            lastUpdatedTimestamp: now,
            updatedAt: new Date(now).toISOString(),
          },
          { merge: true }
        );
      });

      if (accMatch) {
        const updatedAcc = { ...accMatch, monthlyTargetKg: effectiveMonthlyTarget, targetSetTimestamp: now };
        const accRef = doc(db, 'delegate_accounts', accMatch.username.toLowerCase());
        batch.set(accRef, updatedAcc, { merge: true });
      }

      const lockDocId = delegateName.replace(/[\/\s]/g, '_');
      const lockRef = doc(db, 'target_locks', lockDocId);
      batch.set(
        lockRef,
        { delegateName, lockTimestamp: now, updatedAt: new Date(now).toISOString() },
        { merge: true }
      );

      // Commit to Firestore and update sync status immediately upon success
      batch
        .commit()
        .then(() => {
          setIsOnline(true);
          setSyncFailureAlert(false);
          setPendingSyncCount(getPendingQueue().length);
          setUserMessage(`تم تثبيت وتحديث التاركت للمندوب (${delegateName}) لمدة 31 يوماً بنجاح ومزامنته فوراً ✅`);
        })
        .catch((err) => {
          console.error('Batch update target commit error:', err);
          setUserMessage(`فشل مزامنة التاركت مع السيرفر: ${err.message || ''}`);
        });

      return true;
    } catch (e) {
      console.error('Batch update target error:', e);
      setUserMessage('حدث خطأ أثناء حفظ الأهداف.');
      return false;
    }
  };

  const saveDelegateAccount = async (acc: DelegateAccount) => {
    try {
      const fixedPhone = getFixedDelegatePhone(acc.delegateName, acc.delegateCode, acc.username);
      const docId = acc.username.trim().toLowerCase();
      const rawPassword = acc.password ? parseArabicDigits(acc.password.trim()) : '';
      const toSave: Partial<DelegateAccount> = {
        ...acc,
        phone: fixedPhone || acc.phone,
      };
      if (rawPassword) {
        toSave.password = isHashedPassword(rawPassword) ? rawPassword : await hashPassword(rawPassword);
      } else {
        delete toSave.password;
      }
      await setDoc(doc(db, 'delegate_accounts', docId), toSave, { merge: true });
      logSecurityEvent({
        action: rawPassword ? 'ACCOUNT_PASSWORD_CHANGED' : 'ACCOUNT_UPDATED',
        actorUsername: currentUser?.username || 'unknown',
        actorName: currentUser?.name,
        actorRole: currentUser?.role,
        target: docId,
        outcome: 'success',
      });
      setUserMessage(`تم حفظ بيانات المندوب (${acc.delegateName}) بنجاح`);
    } catch (e) {
      console.error('Error saving account:', e);
    }
  };

  const addDelegateAccount = async (acc: DelegateAccount) => {
    try {
      const fixedPhone = getFixedDelegatePhone(acc.delegateName, acc.delegateCode, acc.username);
      const docId = acc.username.trim().toLowerCase();
      const rawPassword = parseArabicDigits((acc.password || '').trim());
      if (!rawPassword) {
        setUserMessage('يرجى إدخال كلمة مرور صالحة للحساب الجديد.');
        return;
      }
      const hashedPassword = isHashedPassword(rawPassword)
        ? rawPassword
        : await hashPassword(rawPassword);
      const toSave: DelegateAccount = {
        ...acc,
        password: hashedPassword,
        phone: fixedPhone || acc.phone,
      };
      await setDoc(doc(db, 'delegate_accounts', docId), toSave);
      setDelegateAccounts(prev => [...prev, toSave]);
      logSecurityEvent({
        action: 'ACCOUNT_CREATED',
        actorUsername: currentUser?.username || 'unknown',
        actorName: currentUser?.name,
        actorRole: currentUser?.role,
        target: docId,
        outcome: 'success',
      });
      setUserMessage(`تم إضافة المندوب (${acc.delegateName}) بنجاح`);
    } catch (e) {
      console.error('Error adding account:', e);
      setUserMessage('حدث خطأ أثناء إضافة المندوب.');
    }
  };

  const updateDelegateIdentity = async (oldName: string, newName: string, oldUsername: string, newUsername: string, newPassword: string) => {
    try {
      // 1. Rename DelegateAccount
      const oldDocId = oldUsername.trim().toLowerCase();
      const newDocId = newUsername.trim().toLowerCase();
      
      const accSnap = await getDoc(doc(db, 'delegate_accounts', oldDocId));
      if (!accSnap.exists()) {
        setUserMessage('لم يتم العثور على حساب المندوب.');
        return;
      }
      
      const accData = accSnap.data() as DelegateAccount;
      const trimmedPass = parseArabicDigits((newPassword || '').trim());
      const finalPassword = trimmedPass
        ? (isHashedPassword(trimmedPass) ? trimmedPass : await hashPassword(trimmedPass))
        : accData.password;
      const batch = writeBatch(db);
      
      // Update Account
      batch.delete(doc(db, 'delegate_accounts', oldDocId));
      batch.set(doc(db, 'delegate_accounts', newDocId), { ...accData, delegateName: newName, username: newUsername, password: finalPassword });
      
      // Update Sales Entries
      const salesSnap = await getDocs(query(collection(db, 'sales_entries'), where('delegateName', '==', oldName)));
      salesSnap.forEach(d => batch.update(d.ref, { delegateName: newName }));
      
      // Update Targets
      const targetsSnap = await getDocs(query(collection(db, 'delegate_targets'), where('delegateName', '==', oldName)));
      targetsSnap.forEach(d => batch.update(d.ref, { delegateName: newName }));
      
      // Update Locks
      const locksSnap = await getDocs(query(collection(db, 'target_locks'), where('delegateName', '==', oldName)));
      locksSnap.forEach(d => batch.update(d.ref, { delegateName: newName }));

      // Update Alerts/Notes (assuming collections exist)
      const alertsSnap = await getDocs(query(collection(db, 'delegate_alerts'), where('delegateName', '==', oldName)));
      alertsSnap.forEach(d => batch.update(d.ref, { delegateName: newName }));
      
      const notesSnap = await getDocs(query(collection(db, 'delegate_notes'), where('delegateName', '==', oldName)));
      notesSnap.forEach(d => batch.update(d.ref, { delegateName: newName }));

      await batch.commit();
      logSecurityEvent({
        action: 'ACCOUNT_IDENTITY_UPDATED',
        actorUsername: currentUser?.username || 'unknown',
        actorName: currentUser?.name,
        actorRole: currentUser?.role,
        target: `${oldDocId}->${newDocId}`,
        outcome: 'success',
      });
      setUserMessage(`تم تحديث بيانات المندوب إلى ${newName} بنجاح.`);
    } catch (e) {
      console.error('Error updating delegate identity:', e);
      setUserMessage('حدث خطأ أثناء التحديث.');
    }
  };

  const resetDelegateAccount = async (username: string) => {
    try {
      const accSnap = await getDoc(doc(db, 'delegate_accounts', username.trim().toLowerCase()));
      if (!accSnap.exists()) {
        setUserMessage('لم يتم العثور على حساب المندوب.');
        return;
      }
      const accData = accSnap.data() as DelegateAccount;

      const batch = writeBatch(db);
      
      // Delete old
      batch.delete(doc(db, 'delegate_accounts', username.trim().toLowerCase()));
      
      // Create new placeholder account with a unique random hashed password (admin must set password)
      const defaultUser = 'del2-9';
      const randomBytes = new Uint8Array(12);
      crypto.getRandomValues(randomBytes);
      const randomToken = Array.from(randomBytes).map((b) => b.toString(16).padStart(2, '0')).join('');
      const hashedPlaceholder = await hashPassword(randomToken);
      batch.set(doc(db, 'delegate_accounts', defaultUser), {
        username: defaultUser,
        password: hashedPlaceholder,
        delegateName: 'مندوب',
        monthlyTargetKg: 1000,
        isAdmin: false
      });

      // Reset targets for this delegateName
      const targetsSnap = await getDocs(query(collection(db, 'delegate_targets'), where('delegateName', '==', accData.delegateName)));
      targetsSnap.forEach(d => batch.update(d.ref, { dailyTargetWeightKg: 1 }));

      await batch.commit();
      logSecurityEvent({
        action: 'ACCOUNT_RESET',
        actorUsername: currentUser?.username || 'unknown',
        actorName: currentUser?.name,
        actorRole: currentUser?.role,
        target: username.trim().toLowerCase(),
        outcome: 'success',
      });
      setUserMessage('تم إعادة تعيين حساب المندوب بنجاح — يرجى تعيين كلمة مرور جديدة من الإدارة ✅');
    } catch (e) {
      console.error('Error resetting delegate account:', e);
      setUserMessage('حدث خطأ أثناء إعادة التعيين.');
    }
  };

  const deleteDelegateAccount = async (username: string) => {
    try {
      const cleanUsername = username.trim();
      const docId = cleanUsername.toLowerCase();
      // Delete the account document by expected docId
      await deleteDoc(doc(db, 'delegate_accounts', docId));
      logSecurityEvent({
        action: 'ACCOUNT_DELETED',
        actorUsername: currentUser?.username || 'unknown',
        actorName: currentUser?.name,
        actorRole: currentUser?.role,
        target: docId,
        outcome: 'success',
      });

      // Also delete any Firestore docs matching username (in case doc was stored with an auto-generated ID or different casing)
      try {
        const allAccountsSnap = await getDocs(collection(db, 'delegate_accounts'));
        const deletePromises: Promise<void>[] = [];
        allAccountsSnap.forEach((d) => {
          const data = d.data() as DelegateAccount;
          if (data?.username && data.username.trim().toLowerCase() === docId && d.id !== docId) {
            deletePromises.push(deleteDoc(d.ref));
          }
        });
        if (deletePromises.length > 0) {
          await Promise.all(deletePromises);
        }
      } catch (cleanupErr) {
        console.warn('Secondary delegate_accounts cleanup warning:', cleanupErr);
      }

      // Update local state to remove the deleted account
      setDelegateAccounts(prev => prev.filter(acc => acc.username.trim().toLowerCase() !== docId));
      
      setUserMessage('تم حذف حساب المندوب تماماً من النظام');
    } catch (e) {
      console.error('Error deleting account:', e);
      setUserMessage('حدث خطأ أثناء الحذف.');
    }
  };

  const exportBackupData = () => {
    const backupData = { salesEntries, delegateTargets, delegateAccounts, targetLockMap };
    const blob = new Blob([JSON.stringify(backupData, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `backup_${selectedDate}.json`;
    a.click();
    a.remove();
    setUserMessage('تم تصدير النسخة الاحتياطية بنجاح ✅');
  };

  const restoreBackupData = (backupObj: any): boolean => {
    try {
      if (!backupObj) return false;
      if (backupObj.salesEntries) setSalesEntries(backupObj.salesEntries);
      setUserMessage('تمت استعادة البيانات بنجاح ✅');
      return true;
    } catch (e) {
      setUserMessage('فشلت الاستعادة.');
      return false;
    }
  };

  const fetchUnifiedDataFromFirestore = async () => {
    if (isDataRefreshing) return;
    setIsDataRefreshing(true);
    setIsNetworkDelayed(false);

    // Latency-Aware Timer: Only display delay indicator if network takes > 350ms
    const delayTimer = setTimeout(() => {
      setIsNetworkDelayed(true);
    }, 350);

    try {
      const isSauceUser =
        currentUser?.role === 'sauceOnly' ||
        currentUser?.username?.toLowerCase() === 'mohammedsauce' ||
        currentUser?.name === 'محمد الصلصات';

      const isDelegateUser = !currentUser?.isAdmin && !isSauceUser && Boolean(currentUser?.name);

      // Scoped queries utilizing composite indexes (delegateName + dateString + timestamp)
      const salesQuery = isDelegateUser
        ? query(collection(db, 'sales_entries'), where('delegateName', '==', currentUser.name))
        : collection(db, 'sales_entries');

      const archiveQuery = isDelegateUser
        ? query(collection(db, 'sales_entries_archive'), where('delegateName', '==', currentUser.name))
        : collection(db, 'sales_entries_archive');

      // 1. Fetch live sales entries and archive in parallel
      const [salesSnap, archiveSnap] = await Promise.all([
        getDocs(salesQuery),
        getDocs(archiveQuery).catch(() => null),
      ]);

      const incomingMap = new globalThis.Map<string, SalesEntry>();
      if (archiveSnap) {
        archiveSnap.forEach((docSnap) => {
          const data = docSnap.data() as SalesEntry;
          if (data && data.id) {
            incomingMap.set(data.id, { ...data, delegateName: mapDelegateName(data.delegateName) });
          }
        });
      }
      salesSnap.forEach((docSnap) => {
        const data = docSnap.data() as SalesEntry;
        if (data && data.id) {
          incomingMap.set(data.id, { ...data, delegateName: mapDelegateName(data.delegateName) });
        }
      });

      // Synchronously update allSalesEntries and salesEntries without blanking
      const mergedArray = Array.from(incomingMap.values());
      setAllSalesEntries(mergedArray);

      // Update salesEntries matching the current date & delegate
      let currentFiltered = mergedArray.filter((e) => e.dateString === selectedDate);
      if (!currentUser?.isAdmin && !isSauceUser) {
        currentFiltered = currentFiltered.filter(
          (e) => e.delegateName?.trim().toLowerCase() === currentUser?.name?.trim().toLowerCase()
        );
      } else if (selectedDelegate !== 'الكل' && !isSauceUser) {
        currentFiltered = currentFiltered.filter(
          (e) => e.delegateName?.trim().toLowerCase() === selectedDelegate?.trim().toLowerCase()
        );
      }
      setSalesEntries(currentFiltered);

      try {
        localStorage.setItem('cache_all_sales_entries', JSON.stringify(mergedArray));
        localStorage.setItem('cache_sales_entries', JSON.stringify(currentFiltered));
      } catch {}

      // 2. Fetch delegate targets
      let targetsQuery;
      if (currentUser?.isAdmin || isSauceUser) {
        targetsQuery = collection(db, 'delegate_targets');
      } else {
        targetsQuery = query(
          collection(db, 'delegate_targets'),
          where('delegateName', '==', currentUser?.name || '')
        );
      }
      const targetsSnap = await getDocs(targetsQuery);
      const incomingTargets: DelegateTarget[] = [];
      targetsSnap.forEach((docSnap) => {
        const data = docSnap.data() as DelegateTarget;
        if (data) incomingTargets.push({ ...data, delegateName: mapDelegateName(data.delegateName), id: docSnap.id });
      });
      setDelegateTargets(incomingTargets);
      try {
        localStorage.setItem('cache_delegate_targets', JSON.stringify(incomingTargets));
      } catch {}

      // 3. Fetch target locks
      let locksQuery;
      if (currentUser?.isAdmin || isSauceUser) {
        locksQuery = collection(db, 'target_locks');
      } else {
        locksQuery = query(
          collection(db, 'target_locks'),
          where('delegateName', '==', currentUser?.name || '')
        );
      }
      const locksSnap = await getDocs(locksQuery);
      const incomingLocks: Record<string, number> = {};
      locksSnap.forEach((docSnap) => {
        const data = docSnap.data();
        const delName = mapDelegateName(data.delegateName || docSnap.id);
        if (delName && data.lockTimestamp) {
          incomingLocks[delName] = Number(data.lockTimestamp);
        }
      });
      setTargetLockMap(incomingLocks);
      try {
        localStorage.setItem('cache_target_locks', JSON.stringify(incomingLocks));
      } catch {}

      // 4. Fetch delegate accounts
      const accountsSnap = await getDocs(collection(db, 'delegate_accounts'));
      const accs: DelegateAccount[] = [];
      accountsSnap.forEach((docSnap) => {
        const data = docSnap.data() as DelegateAccount;
        if (data && data.username) {
          const normName = normalizeArabicText(data.delegateName);
          if (normName.includes('شرقاط') || data.username.trim().toLowerCase() === 'del6') {
            return;
          }
          const mappedDel = mapDelegateName(data.delegateName);
          accs.push({ ...data, delegateName: mappedDel });
        }
      });
      if (accs.length > 0) {
        const merged = [...accs];
        DEFAULT_DELEGATE_ACCOUNTS_ENTITIES.forEach((defAcc) => {
          if (!merged.some((a) => a.username.toLowerCase() === defAcc.username.toLowerCase())) {
            merged.push(defAcc);
          }
        });
        setDelegateAccounts(merged);
      }

      // 5. Fetch product images, products catalog, and inventory notifications
      const [imgSnap, prodsSnap, invLogsSnap] = await Promise.all([
        getDocs(collection(db, 'product_images')),
        getDocs(collection(db, 'products_catalog')),
        getDocs(collection(db, 'inventory_notifications')).catch(() => null),
      ]);
      const byCode = new globalThis.Map<string, string>();
      const byId = new globalThis.Map<string, string>();
      const byName = new globalThis.Map<string, string>();
      const byNorm = new globalThis.Map<string, string>();
      imgSnap.forEach((d: any) => {
        const data = d.data();
        const imgUrl = String(data?.imageUrl || '').trim();
        if (!imgUrl) return;
        const codeStr = String(data?.productCode || '').trim();
        if (codeStr && !/^prd-\d+$/i.test(codeStr)) {
          byCode.set(normalizeCodeKey(codeStr), imgUrl);
        }
        if (data?.productId) byId.set(String(data.productId), imgUrl);
        if (data?.productName) {
          byName.set(String(data.productName).trim().toLowerCase(), imgUrl);
          byNorm.set(normalizeNameKey(data.productName), imgUrl);
        }
      });
      firebaseProductImagesRef.current = { byCode, byId, byName, byNorm };

      const prods: ProductItem[] = [];
      prodsSnap.forEach((docSnap) => {
        const parsed = parseProductDoc(docSnap);
        if (parsed) prods.push(parsed);
      });
      if (prods.length > 0) {
        setProductsList(prods);
        try {
          localStorage.setItem('app_products_catalog', JSON.stringify(prods));
        } catch {}
      }

      if (invLogsSnap) {
        const refreshedLogs: InventoryLogRecord[] = [];
        invLogsSnap.forEach((docSnap: any) => {
          const d = docSnap.data();
          if (d) {
            refreshedLogs.push({
              id: docSnap.id,
              timestamp: d.timestamp || 0,
              dateFormatted: d.dateFormatted || '',
              uploaderName: d.uploaderName || 'مسؤول المخزن',
              totalProductsCount: d.totalProductsCount || 0,
              restockedCount: d.restockedCount || 0,
              restockedProducts: d.restockedProducts || [],
            });
          }
        });
        refreshedLogs.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
        setInventoryLogs(refreshedLogs);
        if (refreshedLogs.length > 0 && Number(refreshedLogs[0]?.timestamp) > 0) {
          const latestLogTs = Number(refreshedLogs[0].timestamp);
          setLastInventoryUploadTimestamp(prev => {
            const next = Math.max(prev, latestLogTs);
            try { localStorage.setItem('last_inventory_upload_timestamp', String(next)); } catch {}
            return next;
          });
        }
        try { localStorage.setItem('app_inventory_logs', JSON.stringify(refreshedLogs)); } catch {}
      }

      // 6. Fetch routes
      const routesSnap = await getDocs(collection(db, 'routes'));
      const loadedRoutes: RouteItem[] = [];
      routesSnap.forEach((docSnap) => {
        loadedRoutes.push({ ...docSnap.data(), id: docSnap.id } as RouteItem);
      });
      if (loadedRoutes.length > 0) {
        setRoutes(loadedRoutes);
      }

      // Always display a clear, reassuring success notification confirming refresh
      const adminDetailedMsg = currentUser.isAdmin
        ? 'تم تحديث ومزامنة كافة البيانات والفواتير بنجاح من Firestore ☁️'
        : 'تم تحديث ومزامنة كافة البيانات والفواتير بنجاح 🔄✅';

      addToast({
        title: 'تم تحديث البيانات',
        message: adminDetailedMsg,
        type: 'success',
      });
      setUserMessage(adminDetailedMsg);
    } catch (err: any) {
      console.error('Error fetching unified data from Firestore:', err);
      const adminErrMsg = currentUser.isAdmin
        ? 'تعذر الاتصال بـ Firestore، تم تحميل البيانات من الذاكرة المؤقتة (Cache) 💾⚠️'
        : 'تعذر الاتصال بالخادم، تم الإبقاء على بياناتك الحالية دون أي مساس.';
      addToast({
        title: 'تنبيه',
        message: adminErrMsg,
        type: 'info',
      });
    } finally {
      clearTimeout(delayTimer);
      setIsDataRefreshing(false);
      setIsNetworkDelayed(false);
    }
  };

  const refreshAllData = async () => {
    await syncPendingEntries();
    await fetchUnifiedDataFromFirestore();
  };

  const calculateUnifiedSalesStats = useCallback(
    (targetDate?: string, delegateFilter?: string): UnifiedSalesStats => {
      const dateToUse = targetDate || selectedDate;
      const filterDel = delegateFilter || 'الكل';

      const entriesToFilter = allSalesEntries.length > 0 ? allSalesEntries : salesEntries;

      const dateMatched = entriesToFilter.filter(
        (e) =>
          e.dateString === dateToUse &&
          e.status !== 'cancelled' &&
          !isExcludedReportDelegate(e.delegateName)
      );

      const scopedEntries =
        filterDel !== 'الكل'
          ? dateMatched.filter(
              (e) => normalizeArabicText(e.delegateName) === normalizeArabicText(filterDel)
            )
          : dateMatched;

      const getEntryInvoiceKey = (entry: SalesEntry) => {
        const del = entry.delegateName || 'غير محدد';
        const custKey = entry.customerCode
          ? entry.customerCode.trim()
          : normalizeArabicText(entry.customerName || 'بدون اسم');
        const mode = entry.priceMode === 'wholesale' ? 'wholesale' : 'retail';
        return `${del}__${custKey}__${mode}`;
      };

      const retailEntries = scopedEntries.filter((e) => e.priceMode !== 'wholesale');
      const wholesaleEntries = scopedEntries.filter((e) => e.priceMode === 'wholesale');

      const retailInvoicesSet = new Set(retailEntries.map(getEntryInvoiceKey));
      const retailInvoicesCount = retailInvoicesSet.size;
      const retailSalesWeight = retailEntries.reduce(
        (sum, e) => sum + (Number(e.totalWeightKg) || 0),
        0
      );
      const retailSalesPrice = retailEntries.reduce((sum, e) => {
        if (e.isGift) return sum;
        const prod = productsList.find((p) => p.productName === e.productName);
        const price = getEffectiveEntryUnitPrice(e, prod, 'retail');
        return sum + price * (Number(e.quantity) || 0);
      }, 0);

      const wholesaleInvoicesSet = new Set(wholesaleEntries.map(getEntryInvoiceKey));
      const wholesaleInvoicesCount = wholesaleInvoicesSet.size;
      const wholesaleSalesWeight = wholesaleEntries.reduce(
        (sum, e) => sum + (Number(e.totalWeightKg) || 0),
        0
      );
      const wholesaleSalesPrice = wholesaleEntries.reduce((sum, e) => {
        if (e.isGift) return sum;
        const prod = productsList.find((p) => p.productName === e.productName);
        const price = getEffectiveEntryUnitPrice(e, prod, 'wholesale');
        return sum + price * (Number(e.quantity) || 0);
      }, 0);

      const totalInvoicesCount = retailInvoicesCount + wholesaleInvoicesCount;
      const totalSalesWeight = retailSalesWeight + wholesaleSalesWeight;
      const totalSalesPrice = retailSalesPrice + wholesaleSalesPrice;

      const delegatesBreakdown: Record<string, DelegateSalesStatsBreakdown> = {};

      const delegateNamesSet = new Set<string>();
      dateMatched.forEach((e) => {
        if (e.delegateName) delegateNamesSet.add(e.delegateName);
      });

      delegateNamesSet.forEach((delName) => {
        const delEntries = dateMatched.filter(
          (e) => normalizeArabicText(e.delegateName) === normalizeArabicText(delName)
        );
        const delRetail = delEntries.filter((e) => e.priceMode !== 'wholesale');
        const delWholesale = delEntries.filter((e) => e.priceMode === 'wholesale');

        const dRetailInvSet = new Set(delRetail.map(getEntryInvoiceKey));
        const dWholesaleInvSet = new Set(delWholesale.map(getEntryInvoiceKey));

        const dRetailWeight = delRetail.reduce(
          (sum, e) => sum + (Number(e.totalWeightKg) || 0),
          0
        );
        const dRetailPrice = delRetail.reduce((sum, e) => {
          if (e.isGift) return sum;
          const prod = productsList.find((p) => p.productName === e.productName);
          const price = getEffectiveEntryUnitPrice(e, prod, 'retail');
          return sum + price * (Number(e.quantity) || 0);
        }, 0);

        const dWholesaleWeight = delWholesale.reduce(
          (sum, e) => sum + (Number(e.totalWeightKg) || 0),
          0
        );
        const dWholesalePrice = delWholesale.reduce((sum, e) => {
          if (e.isGift) return sum;
          const prod = productsList.find((p) => p.productName === e.productName);
          const price = getEffectiveEntryUnitPrice(e, prod, 'wholesale');
          return sum + price * (Number(e.quantity) || 0);
        }, 0);

        delegatesBreakdown[delName] = {
          name: delName,
          totalInvoicesCount: dRetailInvSet.size + dWholesaleInvSet.size,
          totalSalesWeight: dRetailWeight + dWholesaleWeight,
          totalSalesPrice: dRetailPrice + dWholesalePrice,
          retailInvoicesCount: dRetailInvSet.size,
          retailSalesWeight: dRetailWeight,
          retailSalesPrice: dRetailPrice,
          wholesaleInvoicesCount: dWholesaleInvSet.size,
          wholesaleSalesWeight: dWholesaleWeight,
          wholesaleSalesPrice: dWholesalePrice,
        };
      });

      return {
        totalInvoicesCount,
        totalSalesWeight,
        totalSalesPrice,
        retailInvoicesCount,
        retailSalesWeight,
        retailSalesPrice,
        wholesaleInvoicesCount,
        wholesaleSalesWeight,
        wholesaleSalesPrice,
        delegatesBreakdown,
      };
    },
    [allSalesEntries, salesEntries, selectedDate, productsList]
  );

  const unifiedSalesStats = useMemo(() => {
    return calculateUnifiedSalesStats(selectedDate, selectedDelegate);
  }, [calculateUnifiedSalesStats, selectedDate, selectedDelegate]);

  const checkAndRunAuto9PMArchiving = useCallback(async (isManualTrigger = false) => {
    try {
      const { todayStr, currentSeconds } = getBaghdadDateAndSeconds();
      // 9:00 PM = 21:00 = 21 * 3600 = 75600 seconds
      const targetArchiveSeconds = 21 * 3600;

      // If not manual trigger and current Baghdad time is before 9 PM (21:00), skip
      if (!isManualTrigger && currentSeconds < targetArchiveSeconds) {
        return;
      }

      // Query active entries from sales_entries
      const salesSnap = await getDocs(collection(db, 'sales_entries'));
      if (salesSnap.empty) {
        if (isManualTrigger) {
          setUserMessage('لا توجد فواتير نشطة حالياً في صفحة الفواتير لأرشفتها.');
        }
        return;
      }

      const entriesToArchive: { id: string; data: SalesEntry }[] = [];
      salesSnap.forEach((docSnap) => {
        const data = docSnap.data() as SalesEntry;
        if (data && data.id) {
          if (isManualTrigger || (data.dateString && data.dateString <= todayStr)) {
            entriesToArchive.push({ id: data.id, data });
          }
        }
      });

      if (entriesToArchive.length === 0) {
        if (isManualTrigger) {
          setUserMessage('جميع الفواتير مؤرشفة بالفعل في صفحة الفواتير القديمة.');
        }
        return;
      }

      console.log(`[9 PM Auto Archiving] Archiving ${entriesToArchive.length} active invoices...`);

      let batch = writeBatch(db);
      let count = 0;

      for (const item of entriesToArchive) {
        const archiveRef = doc(db, 'sales_entries_archive', item.id);
        const activeRef = doc(db, 'sales_entries', item.id);

        batch.set(archiveRef, cleanFirestoreData(item.data), { merge: true });
        batch.delete(activeRef);
        count++;

        if (count === 400) {
          await batch.commit();
          batch = writeBatch(db);
          count = 0;
        }
      }

      if (count > 0) {
        await batch.commit();
      }

      // Zero out active salesEntries in local state & cache
      setSalesEntries([]);
      try {
        localStorage.setItem('cache_sales_entries', JSON.stringify([]));
      } catch {}

      const msg = '⏰ تمت الساعة 9:00 مساءً — تم أرشفة جميع الفواتير وتحويلها لصفحة الفواتير القديمة بنجاح، وتصفير العدادات للبدء بيوم مبيعات جديد 🚀✨';
      setUserMessage(msg);
      addToast({
        title: 'أرشفة وتصفير المبيعات (9:00 م)',
        message: msg,
        type: 'success',
      });

      // Refresh unified state from Firestore
      await fetchUnifiedDataFromFirestore();
    } catch (err) {
      console.error('Error performing 9 PM daily archiving:', err);
    }
  }, [addToast, fetchUnifiedDataFromFirestore]);

  const triggerDaily9PMArchivingManually = useCallback(async () => {
    await checkAndRunAuto9PMArchiving(true);
  }, [checkAndRunAuto9PMArchiving]);

  // Automated timer to check and trigger 9 PM archiving and app reset
  useEffect(() => {
    checkAndRunAuto9PMArchiving();
    const interval = setInterval(() => {
      checkAndRunAuto9PMArchiving();
    }, 15000); // Check every 15 seconds
    return () => clearInterval(interval);
  }, [checkAndRunAuto9PMArchiving]);

  const countUniqueInvoices = (
    date: string,
    delegateName: string,
    priceMode: 'retail' | 'wholesale'
  ): number => {
    const filtered = salesEntries.filter(
      (e) =>
        e.dateString === date &&
        (delegateName === 'الكل' || e.delegateName === delegateName) &&
        e.priceMode === priceMode
    );
    const uniqueInvoiceIds = new Set(filtered.map(getInvoiceKey));
    return uniqueInvoiceIds.size;
  };

  return (
    <SalesContext.Provider
      value={{
        currentUser,
        calculateUnifiedSalesStats,
        unifiedSalesStats,
        triggerDaily9PMArchivingManually,
        countUniqueInvoices,
        selectedDate,
        selectedDelegate,
        loginTimestamp,
        availableAccounts,
        delegatesList,
        delegateAccounts,
        delegateTargets,
        salesEntries,
        allSalesEntries,
        rawSavedEntries,
        savedEntries,
        categoryReports,
        userMessage,
        targetLockMap,
        isDarkMode,
        isLoggedIn,
        isOnline,
        pendingSyncCount,
        syncProgress,
        isPowerSavingMode,
        isFirestoreQuotaExceeded,
        powerSavingSyncConfig,
        updatePowerSavingSyncConfig,
        geofenceRadiusMeters,
        updateGeofenceRadiusMeters,
        debts,
        debtsLoaded,
        unlockedDebtRecords,
        unlockedCustomerCodes,
        getCustomerDebtBlockStatus,
        batteryLevel,
        isBatteryCharging,
        syncFailureAlert,
        toggleDarkMode,
        togglePowerSavingMode,
        setUserMessage,
        loginAccount,
        loginWithCredentials,
        logout,
        setSelectedDelegate,
        setSelectedDate,
        saveSalesEntries,
        deleteSalesEntry,
        updateSalesEntry,
        updateDelegateTarget,
        batchUpdateDelegateTargets,
        getDelegateLockStatus,
        unlockDelegateTargetManually,
        saveDelegateAccount,
        addDelegateAccount,
        updateDelegateIdentity,
        resetDelegateAccount,
        deleteDelegateAccount,
        toasts,
        addToast,
        removeToast,
        exportBackupData,
        restoreBackupData,
        fetchUnifiedDataFromFirestore,
        refreshAllData,
        isDataRefreshing,
        isNetworkDelayed,
        checkAndTriggerMilestoneToasts,
        productsList,
        inventoryStockByCode,
        importProductsFromExcel,
        importPiecesInventoryFromExcel,
        importRoutesFromExcel,
        updateProduct,
        acknowledgePriceChanges,
        uploadProductImage,
        addProduct,
        deleteProduct,
        deleteAllProducts,
        giftPromotions,
        addGiftPromotion,
        updateGiftPromotion,
        deleteGiftPromotion,
        discountPromotions,
        addDiscountPromotion,
        updateDiscountPromotion,
        deleteDiscountPromotion,
        bulkUpdateDiscountDates,
        syncData: syncPendingEntries,
        prefilledEntryData,
        showQuickAdd,
        setPrefilledEntryData,
        setShowQuickAdd,
        routes,
        activeTab,
        setActiveTab,
        inventoryLogs,
        deleteInventoryLog,
        resetInventory,
        processOrder,
        todaySalesByProductName,
        getProductLiveStock,
        report11Targets,
        report11Config,
        uploadExcelToSupabase,
        uploadInvoiceImageToSupabase,
      }}
    >
      {children}
    </SalesContext.Provider>
  );
};

export const useSales = () => {
  const context = useContext(SalesContext);
  if (!context) {
    throw new Error('useSales must be used within SalesProvider');
  }
  return context;
};