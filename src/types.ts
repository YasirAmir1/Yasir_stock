export type AppTab =
  | 'entry'
  | 'routes'
  | 'report_11'
  | 'penalties'
  | 'products'
  | 'returns'
  | 'forecast'
  | 'additional_target'
  | 'target_distribution'
  | 'item_tracking'
  | 'old_invoices'
  | 'qc'
  | 'admin';

export interface UserAccount {
  id?: string;
  username: string;
  name: string;
  delegateName?: string;
  delegateCode?: string;
  phone?: string;
  email?: string;
  isAdmin: boolean;
  role?: 'admin' | 'delegate' | 'dataEntry' | 'sauceOnly' | 'supervisor' | string;
  roleName?: string;
  monthlyTargetKg?: number;
  targetSetTimestamp?: number;
}

export interface DelegateAccount {
  id?: string;
  username: string;
  password: string;
  delegateName: string;
  delegateCode?: string;
  phone?: string;
  monthlyTargetKg: number;
  isAdmin: boolean;
  role?: 'admin' | 'delegate' | 'dataEntry' | 'sauceOnly' | 'supervisor' | string;
  targetSetTimestamp?: number;
}

export interface DelegateTarget {
  id?: string;
  delegateName: string;
  categoryName: string;
  dailyTargetWeightKg: number;
  monthlyTargetWeightKg?: number;
  updatedAt?: string;
  lastUpdatedTimestamp?: number;
}

export interface GridRow {
  id: string;
  category: string;
  pieceWeight: string;
  quantity: string;
  productName: string;
  entryUnit?: 'piece' | 'carton';
  categoryName?: string;
  productCode?: string;
  cartons?: string | number;
  pieces?: string | number;
  pieceWeightKg?: string | number;
  cartonQuantity?: string | number;
  unitPrice?: number;
  retailPrice?: number;
  wholesalePrice?: number;
  totalWeightKg?: number;
  isGift?: boolean;
  giftRuleId?: string;
  isManualPrice?: boolean;
  notes?: string;
}

export interface SalesEntry {
  id: string;
  invoiceId?: string;
  customerCode?: string;
  customerName: string;
  customerAddress?: string;
  customerPhone?: string;
  customerType?: 'مفرد' | 'جملة' | string;
  productName: string;
  productCode?: string;
  categoryName: string;
  quantity: number;
  enteredQuantity?: number;
  entryUnit?: 'piece' | 'carton';
  cartons?: number;
  pieces?: number;
  pieceWeightKg: number;
  totalWeightKg: number;
  unitPrice?: number;
  originalUnitPrice?: number;
  effectiveUnitPrice?: number;
  discountedUnitPrice?: number;
  discountPercent?: number;
  discountPromoId?: string;
  discountPromotionId?: string;
  totalPrice?: number;
  priceMode?: 'retail' | 'wholesale';
  status?: 'active' | 'cancelled' | string;
  delegateName: string;
  delegateCode?: string;
  isCancelled?: boolean;
  isGift?: boolean;
  giftRuleId?: string;
  notes?: string;
  invoiceImageUrl?: string;
  timestamp: number;
  dateString: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface ProductItem {
  id: string;
  productName: string;
  cartonQuantity?: number;
  unitsPerCarton: number;
  categoryName: string;
  productCode: string;
  pieceWeightKg: number;
  retailPrice?: number;
  wholesalePrice?: number;
  previousRetailPrice?: number;
  previousWholesalePrice?: number;
  priceUpdatedAt?: number;
  stockCartons?: number;
  initialStockCartons?: number;
  totalCartons?: number;
  totalPieces: number;
  totalUnits?: number;
  expiryDate?: string;
  imageUrl?: string;
  imageUpdatedAt?: number;
  isAvailable?: boolean;
  isVisible?: boolean;
  isGift?: boolean;
  updatedAt?: string;
}

export interface RouteItem {
  id: string;
  customerCode: string;
  customerName: string;
  customerAddress: string;
  customerPhone?: string;
  customerType?: 'مفرد' | 'جملة';
  delegateName: string;
  delegateCode?: string;
  path: string;
  originalPath?: string;
  tempAssignedDay?: string;
  isTemporaryOverride?: boolean;
  overrideExpiresAt?: number;
  isLocationExempt?: boolean;
  locationExemptExpiresAt?: number;
  tier?: string;
  position?: number;
  latitude?: number | null;
  longitude?: number | null;
  shopLocation?: string;
  repLocationSaved?: boolean;
  locationClearedAt?: number;
  visitedToday?: boolean;
  notes?: string;
  updatedAt?: number;
  updatedBy?: string;
}

export interface CategoryReportItem {
  categoryId?: number;
  categoryName: string;
  dailySalesWeightKg: number;
  dailyTargetWeightKg: number;
  percentage: number;
  isAchieved: boolean;
  remainingWeightKg: number;
  totalWeightKg?: number;
  achievementPercentage?: number;
  entriesCount?: number;
  totalQuantity?: number;
  totalCartons?: number;
  totalRevenue?: number;
}

export interface DelegateSalesStatsBreakdown {
  name: string;
  delegateName?: string;
  delegateCode?: string;
  totalInvoicesCount: number;
  totalSalesWeight: number;
  totalSalesPrice: number;
  retailInvoicesCount: number;
  retailSalesWeight: number;
  retailSalesPrice: number;
  wholesaleInvoicesCount: number;
  wholesaleSalesWeight: number;
  wholesaleSalesPrice: number;
  totalWeightKg?: number;
  dailyTargetWeightKg?: number;
  achievementPercentage?: number;
  entriesCount?: number;
  invoicesCount?: number;
  categories?: Record<string, number>;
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
  totalWeightKg?: number;
  totalTargetKg?: number;
  achievementPercentage?: number;
  totalEntriesCount?: number;
  totalCartons?: number;
  totalRevenue?: number;
  byDelegate?: Record<string, DelegateSalesStatsBreakdown>;
  byCategory?: Record<string, CategoryReportItem>;
}

export interface ToastNotification {
  id: string;
  title: string;
  message: string;
  type:
    | 'milestone_50'
    | 'milestone_75'
    | 'milestone_100'
    | 'reminder'
    | 'success'
    | 'gift_earned'
    | 'info';
  delegateName?: string;
  percentage?: number;
  timestamp?: number;
  createdAt?: number;
}

export interface GiftPromotion {
  id: string;
  title?: string;
  productCode: string;
  productName: string;
  giftProductCode?: string;
  giftProductName?: string;
  conditionUnit?: 'piece' | 'carton';
  conditionQuantity: number;
  giftQuantityPieces: number;
  requirementCondition: string;
  buyProductCode?: string;
  buyProductName?: string;
  minQuantity?: number;
  giftQuantity?: number;
  customerType?: 'الكل' | 'مفرد' | 'جملة';
  startDate: string;
  endDate: string;
  isActive?: boolean;
  notes?: string;
  createdAt?: number;
  updatedAt?: number;
}

export interface DiscountPromotion {
  id: string;
  productCode: string;
  productName: string;
  minQuantity: number;
  maxQuantity: number;
  discountPercent: number;
  customerType: 'مفرد' | 'جملة';
  startDate?: string;
  endDate?: string;
  isActive?: boolean;
  notes?: string;
  createdAt?: number;
  updatedAt?: number;
}

export interface RestockedProductItem {
  id?: string;
  productCode: string;
  productName: string;
  categoryName?: string;
  stockCartons: number;
  previousStockCartons?: number;
  previousStock?: number;
  addedCartons?: number;
  imageUrl?: string;
  pieceWeightKg?: number;
  isAvailable?: boolean;
  isVisible?: boolean;
  isNewProduct?: boolean;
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

export interface PowerSavingSyncConfig {
  reduceSyncFrequencyOnPowerSave: boolean;
  powerSaveSyncIntervalMinutes: number;
  normalSyncIntervalMinutes: number;
  autoEnableOnLowBattery: boolean;
  lowBatteryThresholdPercent: number;
  updatedAt?: number;
  updatedBy?: string;
}

export interface DebtItem {
  id: string;
  customerCode: string;
  customerName: string;
  customerAddress?: string;
  delegateCode?: string;
  delegateName?: string;
  amount: number;
  amountDue: number;
  dueDate?: string;
  paymentDueDate: string;
  dueDays?: number;
  invoiceNumber?: string;
  invoiceDate: string;
  notes?: string;
  daysOverdue?: number;
  notified?: boolean;
}

export interface UnlockedDebtRecord {
  id?: string;
  customerCode: string;
  customerName: string;
  delegateCode?: string;
  delegateName?: string;
  unlockedBy: string;
  unlockedAt: number;
}

export interface Report11CategoryTarget {
  id?: string;
  delegateName: string;
  categoryName: string;
  monthlyTarget: number;
  monthlySales: number;
  monthlyTargetKg?: number;
  dailyTargetKg?: number;
  updatedAt?: string;
  updatedBy?: string;
}

export interface Report11Config {
  workingDays: number;
  remainingDays: number;
  monthString?: string;
  expiryBonusPercent?: number;
  updatedAt?: string;
  updatedBy?: string;
}

export interface AdditionalTargetConfig {
  id?: string;
  delegateName: string;
  familyDailyWeightTargetKg?: number;
  familyMonthlyWeightTargetKg: number;
  familyMonthlySalesWeightKg?: number;
  familyTargetShopsCount: number;
  familyCoveredShopsCount?: number;
  familyMinWeightPerShopKg: number;
  smallDailyWeightTargetKg?: number;
  smallMonthlyWeightTargetKg: number;
  smallMonthlySalesWeightKg?: number;
  smallTargetShopsCount: number;
  smallCoveredShopsCount?: number;
  smallMinWeightPerShopKg: number;
  willieDailyWeightTargetKg?: number;
  willieMonthlyWeightTargetKg?: number;
  willieMonthlySalesWeightKg?: number;
  willieTargetShopsCount?: number;
  willieCoveredShopsCount?: number;
  willieMinWeightPerShopKg?: number;
  willieMinWeightPerInvoiceKg?: number;
  willieMinWeightPerCustomerMonthKg?: number;
  isLocked?: boolean;
  manualSalesOverride?: Record<string, number>;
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
  quantity?: number;
  totalWeightKg?: number;
  salesWeightKg: number;
  dateString: string;
  monthString?: string;
  uploadedAt?: string;
}

export interface MonthlyDelegateReturn {
  id: string;
  delegateName: string;
  shopsCount: number;
  monthlyReturnedWeightKg: number;
  monthString?: string;
  createdAt?: string | number;
  updatedAt?: string | number;
}

export interface MonthlyDelegateShopReturn {
  id: string;
  delegateName: string;
  shopName: string;
  customerCode?: string;
  returnedWeightKg: number;
  monthString?: string;
  createdAt?: string | number;
  updatedAt?: string | number;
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
  customerAddress?: string;
  customerType: 'مفرد' | 'جملة';
  productName: string;
  productCode?: string;
  delegateName: string;
  delegateCode?: string;
  batchNumber?: string;
  purchaseDate?: string;
  purchaseQuantity?: number;
  defectReason: string;
  notes?: string;
  images: string[];
  invoiceImage?: string;
  status: DamagedProductStatus;
  createdBy?: string;
  createdAt: number;
  updatedAt?: number;
  reviewedBy?: string;
  reviewedAt?: string;
}

export const CUSTOMER_INFO_OPTIONS: string[] = [
  'الزبون مسافر أو المحل مغلق',
  'يوجد راجع بضاعة فقط',
  'تم تحصيل قائمة / دين سابق',
  'البضاعة متوفرة حالياً لدى الزبون',
  'الزبون يطلب بضاعة في موعد لاحق',
  'تغيير صاحب المحل أو رقم الهاتف',
  'الزبون ممتنع عن الشراء حالياً',
  'ملاحظة أخرى',
];

export interface CustomerInfoNote {
  id: string;
  customerCode: string;
  customerName: string;
  customerAddress?: string;
  delegateName: string;
  delegateCode?: string;
  selectedOption: string;
  notes?: string;
  timestamp: number;
  dateString: string;
  createdAt: string;
  adminActionTaken?: boolean;
  adminActionDetails?: string;
  adminActionBy?: string;
  adminActionAt?: string;
  status?: 'pending' | 'action_taken' | string;
}

export interface ShopLocationRecord {
  id: string;
  routeId?: string;
  customerCode: string;
  customerName: string;
  customerAddress?: string;
  customerType?: 'مفرد' | 'جملة' | string;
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
  shopSignName: string;
  buyerFullName: string;
  buyerAddress: string;
  phone1: string;
  phone2: string;
  visitDays?: string;
  visitDaysList?: string[];
  customerType: 'مفرد' | 'جملة';
  latitude: number;
  longitude: number;
  gpsLocation: string;
  exteriorSignImage: string;
  idCardFrontImage?: string;
  idCardBackImage?: string;
  delegateName: string;
  delegateCode?: string;
  submittedByUsername?: string;
  status?: 'pending' | 'approved' | 'rejected';
  approvedBy?: string;
  approvedAt?: string;
  reviewedBy?: string;
  reviewedAt?: string;
  rejectionReason?: string;
  rejectedAt?: number;
  lastRejectionReminderAt?: number;
  previousRejectionReason?: string;
  resubmittedAt?: string;
  resubmittedCount?: number;
  timestamp: number;
  createdAt: string;
  dateString: string;
}

export interface UnsuccessfulVisit {
  id: string;
  customerCode?: string;
  customerName: string;
  customerAddress?: string;
  customerType?: string;
  delegateName: string;
  delegateCode?: string;
  routeDay?: string;
  date?: string;
  timeFormatted?: string;
  timestamp: number;
  refrigeratorPhoto: string;
  optionalPhoto1?: string;
  optionalPhoto2?: string;
  reason: string;
  latitude?: number | null;
  longitude?: number | null;
  recordedBy?: string;
  createdAt?: string;
}

export interface EndOfDayUnvisitedShop {
  id: string;
  routeId?: string;
  customerCode: string;
  customerName: string;
  customerAddress?: string;
  customerType?: string;
  phone?: string;
  delegateName: string;
  delegateCode?: string;
  routeDay?: string;
  dateString: string;
  latitude?: number | null;
  longitude?: number | null;
  hasMapLocation?: boolean;
  closureReason: 'delegate_completed_sales' | 'closing_time_expired' | 'in_progress_unvisited' | string;
  recordedAt?: string;
}

export interface DailyUnvisitedSnapshot {
  id: string;
  dateString: string;
  routeDay: string;
  closingTime: string;
  shops: EndOfDayUnvisitedShop[];
  dismissedShopIds?: string[];
  updatedAt?: string;
  timestamp: number;
}

export interface RepLiveLocation {
  rep_id: string;
  rep_name: string;
  delegate_code?: string;
  latitude: number;
  longitude: number;
  accuracy?: number;
  is_active: boolean;
  updated_at: string;
}

export interface BroadcastAlert {
  id: string;
  message: string;
  sender_id: string;
  created_at: string;
  expires_at: string;
}

export interface DelegatePenalty {
  id: string;
  delegateName: string;
  delegateCode?: string;
  penaltyDate: string;
  penaltyDay: string;
  penaltyTime: string;
  amount: number;
  negativePoints?: number;
  reason: string;
  notes?: string;
  createdBy: string;
  createdAt: number;
  updatedAt?: number;
}

export type EvaluationPeriodType = 'daily' | 'weekly' | 'monthly' | 'yearly';

export interface EvaluationPointEntry {
  id: string;
  delegateName: string;
  delegateCode?: string;
  pointType: 'good' | 'bad';
  points: number;
  reason: string;
  dateString: string;
  monthString?: string;
  yearString?: string;
  createdBy: string;
  createdAt: number;
}

export interface EvaluationAlertLog {
  id: string;
  alertCategory: 'best_recognition' | 'worst_warning' | 'bad_points_5_alert';
  periodType: EvaluationPeriodType;
  periodKey: string;
  periodLabel?: string;
  delegateName: string;
  delegateCode?: string;
  evaluationScore?: number;
  netBadPoints?: number;
  goodPoints?: number;
  message: string;
  badPointReasons?: string[];
  sentBy: string;
  createdAt: number;
}

export type ProteinProductRequestStatus = 'pending' | 'admin_review' | 'approved' | 'compensated' | 'not_compensated' | 'rejected';

export interface ProteinProductRequest {
  id: string;
  productName: string;
  productCode: string;
  pieceCount?: number;
  shopName: string;
  customerCode?: string;
  customerAddress: string;
  images: string[];
  delegateName: string;
  delegateCode?: string;
  submittedByUsername?: string;
  status: ProteinProductRequestStatus;
  reviewedBy?: string;
  reviewedAt?: string;
  rejectionReason?: string;
  timestamp: number;
  createdAt: string;
  dateString: string;
}

export type ExpiredProductRequestStatus = 'pending' | 'admin_review' | 'approved' | 'compensated' | 'not_compensated' | 'rejected';

export interface ExpiredProductRequest {
  id: string;
  productName: string;
  productCode: string;
  categoryName?: string;
  pieceCount?: number;
  shopName: string;
  customerCode?: string;
  customerType?: 'مفرد';
  customerAddress: string;
  images: string[];
  delegateName: string;
  delegateCode?: string;
  submittedByUsername?: string;
  status: ExpiredProductRequestStatus;
  reviewedBy?: string;
  reviewedAt?: string;
  rejectionReason?: string;
  timestamp: number;
  createdAt: string;
  dateString: string;
}

export type CustomerIssueStatus = 'open' | 'jira_sent' | 'resolved';

export interface CustomerIssue {
  id: string;
  customerCode: string;
  customerName: string;
  delegateName: string;
  delegateCode?: string;
  path: string;
  customerAddress: string;
  issueNote: string;
  status: CustomerIssueStatus;
  createdBy: string;
  createdByRole: 'admin' | 'dataEntry';
  createdAt: number;
  dateString: string;
  jiraSentBy?: string;
  jiraSentAt?: number;
  resolvedBy?: string;
  resolvedAt?: number;
}

export interface InvoiceLocationExclusionEntry {
  delegateName: string;
  username?: string;
  delegateCode?: string;
  excludedAt: string;
  excludedBy?: string;
}

export type InvoiceLocationDecisionReason =
  | 'no_prior_location'
  | 'high_accuracy_update'
  | 'low_accuracy_existing_kept';

export type InvoiceLocationReviewStatus =
  | 'pending'
  | 'approved'
  | 'rejected'
  | 'superseded'
  | 'skipped_low_accuracy';

export interface InvoiceLocationHistoryRecord {
  id: string;
  customerCode: string;
  customerName: string;
  customerAddress?: string;
  routeId?: string;
  shopLocationDocId: string;
  latitude: number;
  longitude: number;
  accuracyMeters: number | null;
  timestamp: number;
  isoTime: string;
  repName: string;
  repUsername: string;
  repCode?: string;
  invoiceId: string;
  reason: InvoiceLocationDecisionReason;
  applied: boolean;
  reviewStatus?: InvoiceLocationReviewStatus;
  reviewedAt?: string;
  reviewedBy?: string;
  previousLatitude?: number | null;
  previousLongitude?: number | null;
}



