export type AppTab = 'entry' | 'old_invoices' | 'routes' | 'report_11' | 'additional_target' | 'products' | 'returns' | 'penalties' | 'qc' | 'admin' | 'item_tracking' | 'forecast';

export interface AdditionalTargetConfig {
  id?: string;
  delegateName: string;
  // Large Bottle Milk (حليب بطل كبير)
  familyMonthlyWeightTargetKg: number;
  familyTargetShopsCount: number;
  familyMinWeightPerShopKg: number;
  familyCoveredShopsCount?: number;
  familyMonthlySalesWeightKg?: number;
  // Small Bottle Milk (حليب بطل صغير)
  smallMonthlyWeightTargetKg: number;
  smallTargetShopsCount: number;
  smallMinWeightPerShopKg: number;
  smallCoveredShopsCount?: number;
  smallMonthlySalesWeightKg?: number;
  // Willie Cheese (قسم ويلي)
  willieMonthlyWeightTargetKg?: number;
  willieTargetShopsCount?: number;
  willieMinWeightPerShopKg?: number;
  willieCoveredShopsCount?: number;
  willieMonthlySalesWeightKg?: number;
  isLocked?: boolean;
  updatedAt?: string;
  updatedBy?: string;
}

export interface AdditionalTargetSalesEntry {
  id: string;
  delegateName: string;
  customerCode: string;
  customerName: string;
  productCode: string;
  productName: string;
  categoryName?: string;
  salesWeightKg: number;
  dateString: string;
  monthString: string; // YYYY-MM
  uploadedAt: string;
}

export interface Report11CategoryTarget {
  id?: string;
  delegateName: string;
  categoryName: string;
  monthlyTarget: number;
  monthlySales: number;
  updatedAt?: string;
  updatedBy?: string;
}

export interface Report11Config {
  workingDays: number;
  remainingDays: number;
  updatedAt?: string;
  updatedBy?: string;
}

export interface UserAccount {
  name: string;
  roleName: string;
  role?: 'admin' | 'delegate' | 'dataEntry' | 'sauceOnly' | 'viewer';
  isAdmin: boolean;
  username: string;
  monthlyTargetKg: number;
  delegateCode?: string;
  phone?: string;
  email?: string;
  delegateName?: string;
  targetSetTimestamp?: number;
}

export interface Category {
  id: number;
  name: string;
  dailyTargetWeightKg: number;
}

export interface DelegateTarget {
  id: string;
  delegateName: string;
  categoryName: string;
  dailyTargetWeightKg: number;
  lastUpdatedTimestamp?: number;
}

export interface DelegateAccount {
  username: string;
  password: string;
  delegateName: string;
  delegateCode?: string; // Add this
  phone?: string;
  monthlyTargetKg: number;
  isAdmin: boolean;
  role?: 'admin' | 'delegate' | 'dataEntry' | 'sauceOnly' | 'viewer';
  targetSetTimestamp?: number;
}

export interface SalesEntry {
  id: string;
  invoiceId?: string;
  customerCode?: string;
  customerName: string;
  customerAddress?: string;
  customerPhone?: string;
  customerType?: 'مفرد' | 'جملة';
  productName: string;
  categoryName: string;
  quantity: number;
  entryUnit?: 'piece' | 'carton';
  enteredQuantity?: number;
  pieceWeightKg: number;
  priceMode?: 'retail' | 'wholesale';
  totalWeightKg: number;
  delegateName: string;
  timestamp: number;
  dateString: string;
  isGift?: boolean;            // هل السطر هدية مجانية ترويجية
  giftPromotionId?: string;   // معرف عرض الهدية المرتبط إن وجد
  discountPercent?: number;    // نسبة التخفيض % المطبقة على سعر القطعة (للمفرد فقط)
  originalUnitPrice?: number;  // سعر القطعة الأصلي قبل التخفيض
  discountedUnitPrice?: number; // سعر القطعة بعد التخفيض
  discountPromotionId?: string; // معرف عرض التخفيض المطبق إن وجد
  status?: 'active' | 'cancelled'; // حالة الطلب
}

export interface DelegateSalesStatsBreakdown {
  name: string;
  totalInvoicesCount: number;
  totalSalesWeight: number;
  totalSalesPrice: number;
  retailInvoicesCount: number;
  retailSalesWeight: number;
  retailSalesPrice: number;
  wholesaleInvoicesCount: number;
  wholesaleSalesWeight: number;
  wholesaleSalesPrice: number;
}

export interface UnifiedSalesStats {
  totalInvoicesCount: number;
  totalSalesWeight: number;
  totalSalesPrice: number;
  retailInvoicesCount: number;
  retailSalesWeight: number;
  retailSalesPrice: number;
  wholesaleInvoicesCount: number;
  wholesaleSalesWeight: number;
  wholesaleSalesPrice: number;
  delegatesBreakdown: Record<string, DelegateSalesStatsBreakdown>;
}


export interface CustomerInfoNote {
  id?: string;
  customerCode: string;
  customerName: string;
  customerAddress?: string;
  delegateName: string;
  delegateCode?: string;
  selectedOption: string;
  notes?: string;
  timestamp: number;
  dateString?: string;
  createdAt?: string;
  adminActionTaken?: boolean; // هل تم اتخاذ إجراء من قبل الإدارة / الأدمن
  adminActionDetails?: string; // تفاصيل الإجراء المتخذ من الأدمن
  adminActionBy?: string; // اسم الأدمن أو مدخل البيانات الذي اتخذ الإجراء
  adminActionAt?: string; // تاريخ ووقت اتخاذ الإجراء
  status?: 'pending' | 'action_taken'; // حالة الملاحظة
}

export const CUSTOMER_INFO_OPTIONS = [
  'NT|3-4 يوم',
  'يحتاج لوحة خارجية',
  'يحتاج لوحات بوسترات داخلية',
  'عنده مشكلة مع التوزيع',
  'لا يتعامل معي',
  'عنده مشكلة مع الشركة',
  'يقبل ايجارات منتجات كالة',
  'تعديل اسم',
  'تعديل رقم',
  'تعديل عنوان',
];

export interface GiftPromotion {
  id: string;
  productCode: string;           // كود المنتج المطلوبة منه الشراء
  productName: string;           // اسم المنتج المطلوبة منه الشراء
  requirementCondition: string;  // الشرط المراد تحقيقه (نص توضيحي مثل: كل 15 قطعة أو كل 1 كارتون)
  conditionUnit?: 'piece' | 'carton'; // وحدة الشرط (قطعة أو كارتون)
  conditionQuantity: number;     // الكمية المطلوبة لتحقيق الشرط (مثلاً 15 قطعة)
  giftProductCode?: string;      // كود المنتج الممنوح كهدية (اختياري إن كان مختلفاً عن المنتج الأصلي)
  giftProductName?: string;      // اسم المنتج الممنوح كهدية (اختياري إن كان مختلفاً عن المنتج الأصلي)
  giftQuantityPieces: number;    // كمية الهدية بالقطع (مثلاً 1 قطعة هدية)
  customerType?: 'الكل' | 'مفرد' | 'جملة'; // نوع الزبون المشمول بالعرض (مفرد / جملة / الكل)
  startDate: string;             // تاريخ بدء التنفيذ (YYYY-MM-DD)
  endDate: string;               // تاريخ انتهاء التنفيذ (YYYY-MM-DD)
  notes?: string;                // ملاحظات إضافية
  isActive?: boolean;            // حالة التفعيل (مفعل أم معطل)
  createdAt?: number;
  updatedAt?: number;
}

export interface DiscountPromotion {
  id: string;
  productCode: string;           // كود المنتج المشمول بالتخفيض
  productName?: string;          // اسم المنتج (اختياري أو مستخرج من الكتالوج)
  minQuantity: number;           // العدد المطلوب من (بالقطع)
  maxQuantity: number;           // العدد المطلوب إلى (بالقطع)
  discountPercent: number;       // نسبة التخفيض % من سعر القطعة
  customerType: 'مفرد' | 'جملة'; // مفرد لفواتير المفرد فقط، أو جملة لفواتير الجملة فقط
  startDate?: string;            // تاريخ بدء التنفيذ (YYYY-MM-DD)
  endDate?: string;              // تاريخ انتهاء التنفيذ (YYYY-MM-DD)
  isActive?: boolean;            // حالة التفعيل (مفعل أم معطل)
  notes?: string;
  createdAt?: number;
  updatedAt?: number;
}

export interface GridRow {
  id: string;
  category: string;
  pieceWeight: string;
  quantity: string;
  entryUnit?: 'piece' | 'carton';
  productName: string;
}

export interface CategoryReportItem {
  categoryId: number;
  categoryName: string;
  dailySalesWeightKg: number;
  dailyTargetWeightKg: number;
  percentage: number;
  isAchieved: boolean;
  remainingWeightKg: number;
}



export interface ToastNotification {
  id: string;
  type: 'milestone_50' | 'milestone_75' | 'milestone_100' | 'info' | 'success' | 'reminder' | 'gift_earned';
  title: string;
  message: string;
  percentage?: number;
  delegateName?: string;
  timestamp: number;
}

export interface DelegateEvaluation {
  delegateName: string;
  itemsCount?: number;
  totalPieces: number;
  totalCartons?: number;
  totalKg: number;
  totalWeightKg?: number;
  itemsScore?: number;
  piecesScore?: number;
  cartonsScore?: number;
  kgScore?: number;
  firstInvoiceTime?: string;
  firstInvoiceScore?: number;
  perfectItemsCount?: number;
  perfectItemsScore?: number;
  totalScore: number;
  breakdown?: {
    timeScore: number;
    salesScore: number;
    itemsScore: number;
    piecesScore: number;
    cartonsScore: number;
    targetCategoriesScore: number;
  };
}

export interface DailyEvaluationRecord {
  id: string;
  dateString: string;
  delegateName: string;
  totalScore: number;
  totalWeightKg: number;
  totalPieces: number;
  breakdown: {
    timeScore: number;
    salesScore: number;
    itemsScore: number;
    piecesScore: number;
    cartonsScore: number;
    targetCategoriesScore: number;
  };
  timestamp: number;
}

export interface ProductItem {
  id: string;
  productName: string;      // اسم المنتج
  unitsPerCarton: number;   // عدد القطع في الكارتون
  totalPieces: number;      // إجمالي القطع في المخزن
  totalUnits?: number;      // إجمالي الوحدات الفردية المتوفرة بالمخزن
  totalCartons?: number;    // إجمالي الكارتون المتوفر بالمخزن (totalUnits / unitsPerCarton)
  cartonQuantity?: number;  // للتوافق العكسي
  categoryName: string;     // صنف المنتج
  productCode: string;      // كود المنتج
  pieceWeightKg: string | number; // وزن القطعة الواحدة
  retailPrice?: number;     // سعر المفرد
  wholesalePrice?: number;  // سعر الجملة
  stockCartons?: number;    // حقل قديم (للتوافق)
  initialStockCartons?: number; // كمية الكارتون الثابتة من ملف جرد المخزن المرفوع
  imageUrl?: string;        // صورة المنتج
  isAvailable?: boolean;    // حالة المنتج
  isVisible?: boolean;      // ظهور المنتج بناءً على توفر الكمية
  isGift?: boolean;         // هل المنتج هدية
  imageUpdatedAt?: number;  // تاريخ آخر تعديل لصورة المنتج (Timestamp)
  priceUpdatedAt?: number;  // تاريخ آخر تعديل للأسعار (Timestamp)
  previousRetailPrice?: number;
  previousWholesalePrice?: number;
  expiryDate?: string;      // تاريخ انتهاء الصلاحية (إن وجد)
}

export interface RestockedProductItem {
  productName: string;
  productCode: string;
  categoryName: string;
  stockCartons: number; // الكمية الجديدة بالكارتون
  previousStock?: number;
  addedCartons?: number;
  imageUrl?: string;
  pieceWeightKg?: string | number;
  isAvailable?: boolean;
  isVisible?: boolean;
}

export interface InventoryLogRecord {
  id: string;
  timestamp: number;
  dateFormatted: string;
  uploaderName: string;
  totalProductsCount: number;
  restockedCount: number;
  restockedProducts: RestockedProductItem[];
}

export interface RouteItem {
  id: string;
  customerCode: string;
  customerName: string;
  customerAddress: string;
  customerPhone?: string;
  customerType: 'مفرد' | 'جملة';
  delegateName: string;
  delegateCode?: string;
  path: string;
  position?: number;
  isTemporaryOverride?: boolean;
  tempAssignedDay?: string;
  overrideExpiresAt?: number;
  originalPath?: string;
  isLocationExempt?: boolean;
  locationExemptExpiresAt?: number;
  locationExemptAt?: number;
  locationExemptBy?: string;
  latitude?: number | null;
  longitude?: number | null;
  shopLocation?: string;
  repLocationSaved?: boolean;
  locationClearedAt?: number;
  updatedAt?: number;
  updatedBy?: string;
  visitedToday?: boolean;
  tier?: 'gold' | 'silver' | 'bronze';
}

export interface ShopLocationRecord {
  id: string;
  routeId: string;
  customerCode: string;
  customerName: string;
  customerAddress?: string;
  customerType?: 'مفرد' | 'جملة';
  path?: string;
  delegateName: string;
  delegateCode?: string;
  latitude: number;
  longitude: number;
  shopLocation?: string;
  accuracyMeters?: number;
  savedBy: string;
  savedByCode?: string;
  savedAt: string;
  timestamp: number;
  dateString: string;
  updatedAt?: string;
  updatedBy?: string;
}

export interface NewCustomerDefinition {
  id: string;
  shopSignName: string;          // اسم المشتري (بالقطعة الخارجية)
  buyerFullName: string;         // الاسم الثلاثي للمشتري
  buyerAddress: string;          // عنوان المشتري
  phone1: string;                // رقم هاتف الزبون 1
  phone2: string;                // رقم هاتف الزبون 2
  customerType: 'مفرد' | 'جملة'; // نوع المشتري (مفرد/جملة)
  latitude: number;              // خط العرض GPS
  longitude: number;             // خط الطول GPS
  gpsLocation: string;           // نص الإحداثيات
  exteriorSignImage: string;     // صورة اللوحة الخارجية
  idCardFrontImage?: string;     // صورة هوية الزبون (الوجه الأمامي - للجملة)
  idCardBackImage?: string;      // صورة هوية الزبون (الظهر الخلفي - للجملة)
  delegateName: string;          // اسم المندوب المرسل
  delegateCode?: string;         // كود المندوب
  submittedByUsername?: string;  // اسم المستخدم المرسل
  status?: 'pending' | 'approved' | 'rejected';
  approvedBy?: string;
  approvedAt?: string;
  reviewedBy?: string;
  reviewedAt?: string;
  rejectionReason?: string;
  timestamp: number;
  createdAt: string;
  dateString: string;
}

export interface RepLiveLocation {
  rep_id: string;
  rep_name?: string;
  delegate_code?: string;
  latitude: number;
  longitude: number;
  is_active: boolean;
  updated_at: string;
}

export interface DebtItem {
  id: string;
  customerCode: string;
  customerName: string;
  customerAddress: string;
  amountDue: number;
  invoiceDate: string;
  paymentDueDate: string;
  delegateName: string;
  delegateCode?: string;
  notified?: boolean;
}

export interface UnlockedDebtRecord {
  id: string;
  customerCode?: string;
  customerName?: string;
  delegateCode?: string;
  delegateName?: string;
  unlockedBy?: string;
  unlockedAt?: number;
}

export type DamagedProductStatus = 
  | 'تم ارسال ايميل به'
  | 'تم تعويضه'
  | 'لم يتم تعويضه لحد الان'
  | 'تم رفض التعويض';

export interface DamagedProductItem {
  id: string;
  customerCode: string;
  customerName: string;
  customerAddress: string;
  customerType: 'مفرد' | 'جملة';
  productName: string;
  productCode: string;
  delegateName: string;
  batchNumber: string;
  purchaseDate: string; // YYYY-MM-DD
  purchaseQuantity: number;
  defectReason: string;
  images: string[]; // Base64 data URLs, minimum 3
  invoiceImage?: string; // Optional Base64 data URL for customer invoice photo
  status: DamagedProductStatus;
  createdAt: number;
  createdBy?: string;
  updatedAt?: number;
}

export interface MonthlyDelegateReturn {
  id: string;
  delegateName: string;            // اسم المندوب
  shopsCount: number;              // عدد المحلات خلال الشهر
  monthlyReturnedWeightKg: number; // الوزن الراجع للشهري (كغم)
  monthString?: string;            // الشهر/السنة
  createdAt?: number;
  updatedAt?: number;
}

export interface MonthlyDelegateShopReturn {
  id: string;
  delegateName: string;            // اسم المندوب
  shopName: string;                // اسم المحل
  customerCode?: string;           // كود الزبون / المحل
  returnedWeightKg: number;        // وزن الراجع من المحل (كغم)
  monthString?: string;            // الشهر/السنة
  createdAt?: number;
  updatedAt?: number;
}

export interface PowerSavingSyncConfig {
  reduceSyncFrequencyOnPowerSave: boolean; // تقليل تكرار المزامنة التلقائية عند تفعيل وضع توفير الطاقة
  powerSaveSyncIntervalMinutes: number;   // فاصل المزامنة بالدقائق في وضع توفير الطاقة (15, 30, 60, 0 = عند الإجراء فقط)
  normalSyncIntervalMinutes: number;      // فاصل المزامنة بالدقائق في الوضع العادي (افتراضياً 5 دقائق)
  autoEnableOnLowBattery: boolean;        // تفعيل وضع توفير الطاقة تلقائياً عند انخفاض البطارية
  lowBatteryThresholdPercent: number;     // نسبة البطارية للتفعيل التلقائي (مثلاً 20%)
  updatedAt?: number;
  updatedBy?: string;
}

export interface BroadcastAlert {
  id: string;
  message: string;
  sender_id: string;
  created_at: string; // ISO string
  expires_at: string; // ISO string (today at 23:59:59)
  acknowledged?: boolean;
}

export interface UnsuccessfulVisit {
  id: string;
  customerCode: string;
  customerName: string;
  customerAddress?: string;
  customerType?: string;
  delegateName: string;
  delegateCode?: string;
  routeDay: string;              // اليوم / المسار (مثال: الثلاثاء)
  date: string;                  // التاريخ بالإنجليزية (YYYY-MM-DD أو DD/MM/YYYY)
  timeFormatted: string;          // وقت التسجيل بتوقيت بغداد (مثال: 10:45 AM)
  timestamp: number;             // وقت التسجيل بالميلي ثانية
  refrigeratorPhoto: string;     // رابط / كود الصورة للبراد المضغوط (Base64) - إلزامي
  optionalPhoto1?: string;       // صورة إضافية اختيارية 1
  optionalPhoto2?: string;       // صورة إضافية اختيارية 2
  reason: string;                // سبب عدم نجاح الزيارة
  latitude?: number | null;             // إحداثيات الموقع عند تسجيل الزيارة
  longitude?: number | null;
  recordedBy?: string;           // اسم المستخدم المسجل
  createdAt: string;             // ISO Date String
}

export interface EndOfDayUnvisitedShop {
  id: string;                    // Unique key per date + customer + delegate
  routeId?: string;
  customerCode: string;
  customerName: string;
  customerAddress?: string;
  customerType?: string;
  phone?: string;
  delegateName: string;
  delegateCode?: string;
  routeDay: string;              // مسار اليوم (مثال: الخميس)
  dateString: string;            // تاريخ بغداد YYYY-MM-DD
  latitude?: number | null;
  longitude?: number | null;
  hasMapLocation: boolean;
  closureReason: 'in_progress_unvisited' | 'closing_time_expired' | 'delegate_completed_sales';
  recordedAt: string;            // ISO timestamp
}

export interface DailyUnvisitedSnapshot {
  id: string;                    // YYYY-MM-DD (Baghdad date)
  dateString: string;
  routeDay: string;
  closingTime?: string;
  shops: EndOfDayUnvisitedShop[];
  dismissedShopIds?: string[];   // Admin-deleted shop IDs so auto-sync does not re-add them
  updatedAt: string;
  timestamp: number;
}

export interface DelegatePenalty {
  id: string;
  delegateName: string;
  delegateCode?: string;
  penaltyDate: string;     // YYYY-MM-DD (Baghdad date)
  penaltyDay: string;      // Arabic weekday name (e.g. الإثنين)
  penaltyTime: string;     // HH:mm (24h) or formatted time
  amount: number;          // Penalty amount in IQD
  negativePoints?: number; // Automatic negative evaluation points deducted (defaults to 1)
  reason: string;          // Penalty reason
  notes?: string;          // Optional extra details
  createdBy: string;       // Admin name
  createdAt: number;       // Timestamp ms
  updatedAt: number;       // Timestamp ms
}

export type EvaluationPeriodType = 'daily' | 'weekly' | 'monthly' | 'yearly';

export interface EvaluationPointEntry {
  id: string;
  delegateName: string;
  delegateCode?: string;
  pointType: 'good' | 'bad';
  points: number;
  reason: string;
  dateString: string;      // YYYY-MM-DD
  monthString: string;     // YYYY-MM
  yearString: string;      // YYYY
  createdBy: string;
  createdAt: number;
}

export interface EvaluationAlertLog {
  id: string;
  alertCategory: 'best_recognition' | 'worst_warning' | 'bad_points_5_alert';
  periodType: EvaluationPeriodType;
  periodKey: string;       // e.g. 2026-12-07 or 2026-12 or 2026
  periodLabel: string;     // e.g. الشهر الحالي (12/2026)
  delegateName: string;
  delegateCode?: string;
  evaluationScore: number;
  netBadPoints?: number;
  goodPoints?: number;
  message: string;
  badPointReasons?: string[];
  sentBy: string;
  createdAt: number;
}


