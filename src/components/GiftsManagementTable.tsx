import React, { useState, useMemo } from 'react';
import { GiftPromotion, DiscountPromotion, ProductItem } from '../types';
import { 
  Gift, 
  Plus, 
  Edit3, 
  Trash2, 
  Calendar, 
  Check, 
  X, 
  ChevronDown, 
  ChevronUp, 
  Sparkles,
  Info,
  Percent,
  Tag
} from 'lucide-react';
import { showConfirm } from '../utils/dialogService';
import { DISCOUNT_CODE_DISPLAY_ORDER, getBaghdadDateYMD, getDiscountEndDec29YMD } from '../utils/discountUtils';

interface GiftsManagementTableProps {
  giftPromotions: GiftPromotion[];
  discountPromotions?: DiscountPromotion[];
  productsList: ProductItem[];
  isAdmin: boolean;
  isDarkMode: boolean;
  onAddGift: (gift: Omit<GiftPromotion, 'id' | 'createdAt'>) => Promise<void>;
  onUpdateGift: (id: string, gift: Partial<GiftPromotion>) => Promise<void>;
  onDeleteGift: (id: string) => Promise<void>;
  onAddDiscount?: (discount: Omit<DiscountPromotion, 'id' | 'createdAt'>) => Promise<void>;
  onUpdateDiscount?: (id: string, discount: Partial<DiscountPromotion>) => Promise<void>;
  onDeleteDiscount?: (id: string) => Promise<void>;
  onBulkUpdateDiscountDates?: (customerType: 'الكل' | 'مفرد' | 'جملة', startDate: string, endDate: string) => Promise<void>;
  splitHeaderMode?: boolean;
}

export const GiftsManagementTable: React.FC<GiftsManagementTableProps> = ({
  giftPromotions,
  discountPromotions = [],
  productsList,
  isAdmin,
  isDarkMode,
  onAddGift,
  onUpdateGift,
  onDeleteGift,
  onAddDiscount,
  onUpdateDiscount,
  onDeleteDiscount,
  onBulkUpdateDiscountDates,
  splitHeaderMode = false
}) => {
  const todayStr = getBaghdadDateYMD();
  const defaultDiscountEndStr = getDiscountEndDec29YMD(todayStr);
  const nextMonthStr = (() => {
    const startMs = new Date(`${todayStr}T12:00:00Z`).getTime();
    return new Date((isNaN(startMs) ? Date.now() : startMs) + 30 * 24 * 60 * 60 * 1000)
      .toISOString()
      .split('T')[0];
  })();

  const [isExpanded, setIsExpanded] = useState(false);
  const [activePromoTab, setActivePromoTab] = useState<'discounts' | 'gifts'>('discounts');
  const [discountTypeFilter, setDiscountTypeFilter] = useState<'الكل' | 'مفرد' | 'جملة'>('الكل');
  const [isEditMode, setIsEditMode] = useState(false);
  const [showAddModal, setShowAddModal] = useState(false);
  const [editingGift, setEditingGift] = useState<GiftPromotion | null>(null);

  // Discount Modal State (نسب التخفيض % للمفرد والجملة - محددة من قبل الأدمن فقط)
  const [showDiscountModal, setShowDiscountModal] = useState(false);
  const [editingDiscount, setEditingDiscount] = useState<DiscountPromotion | null>(null);
  const [discProductCode, setDiscProductCode] = useState('');
  const [discProductName, setDiscProductName] = useState('');
  const [discMinQty, setDiscMinQty] = useState<number | string>(80);
  const [discMaxQty, setDiscMaxQty] = useState<number | string>(119);
  const [discPercent, setDiscPercent] = useState<number | string>(2);
  const [discCustomerType, setDiscCustomerType] = useState<'مفرد' | 'جملة'>('مفرد');
  const [discStartDate, setDiscStartDate] = useState(todayStr);
  const [discEndDate, setDiscEndDate] = useState(defaultDiscountEndStr);
  const [discNotes, setDiscNotes] = useState('');
  const [discFormError, setDiscFormError] = useState<string | null>(null);

  // Bulk date update bar state (Admin only)
  const [bulkTargetType, setBulkTargetType] = useState<'جملة' | 'مفرد' | 'الكل'>('جملة');
  const [bulkStartDate, setBulkStartDate] = useState(todayStr);
  const [bulkEndDate, setBulkEndDate] = useState(defaultDiscountEndStr);
  const [isApplyingBulkDates, setIsApplyingBulkDates] = useState(false);

  // Form State
  const [selectedProductCode, setSelectedProductCode] = useState('');
  const [selectedProductName, setSelectedProductName] = useState('');
  const [selectedGiftProductCode, setSelectedGiftProductCode] = useState('');
  const [selectedGiftProductName, setSelectedGiftProductName] = useState('');
  const [conditionUnit, setConditionUnit] = useState<'piece' | 'carton'>('piece');
  const [conditionQuantity, setConditionQuantity] = useState<number | string>(15);
  const [requirementCondition, setRequirementCondition] = useState('كل 15 قطعة هدية 1 قطعة');
  const [giftQuantityPieces, setGiftQuantityPieces] = useState<number | string>(1);
  const [customerTypeCondition, setCustomerTypeCondition] = useState<'الكل' | 'مفرد' | 'جملة'>('الكل');
  const [startDate, setStartDate] = useState(todayStr);
  const [endDate, setEndDate] = useState(nextMonthStr);
  const [notes, setNotes] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  const retailDiscountCount = useMemo(
    () => discountPromotions.filter((d) => (d.customerType || 'مفرد') === 'مفرد').length,
    [discountPromotions]
  );
  const wholesaleDiscountCount = useMemo(
    () => discountPromotions.filter((d) => d.customerType === 'جملة').length,
    [discountPromotions]
  );

  const sortedDiscounts = useMemo(() => {
    const getCodeOrderRank = (code?: string) => {
      const cleaned = String(code || '').trim().replace(/\.0+$/, '');
      const idx = DISCOUNT_CODE_DISPLAY_ORDER.indexOf(cleaned);
      return idx >= 0 ? idx : 9999;
    };
    const filtered = discountPromotions.filter((d) => {
      const cType = d.customerType === 'جملة' ? 'جملة' : 'مفرد';
      if (discountTypeFilter === 'الكل') return true;
      return cType === discountTypeFilter;
    });
    return filtered.sort((a, b) => {
      const rankA = getCodeOrderRank(a.productCode);
      const rankB = getCodeOrderRank(b.productCode);
      if (rankA !== rankB) return rankA - rankB;
      const codeCmp = String(a.productCode || '').localeCompare(String(b.productCode || ''), undefined, { numeric: true });
      if (codeCmp !== 0) return codeCmp;
      const typeA = a.customerType === 'جملة' ? 1 : 0;
      const typeB = b.customerType === 'جملة' ? 1 : 0;
      if (typeA !== typeB) return typeA - typeB;
      return (Number(a.minQuantity) || 0) - (Number(b.minQuantity) || 0);
    });
  }, [discountPromotions, discountTypeFilter]);

  const getDiscountStatusInfo = (disc: DiscountPromotion) => {
    if (disc.isActive === false) {
      return { state: 'paused' as const, label: 'معطل ⏸️', isEffectiveActive: false };
    }
    if (disc.startDate && todayStr < disc.startDate) {
      return { state: 'upcoming' as const, label: 'قادم ⏳', isEffectiveActive: false };
    }
    if (disc.endDate && todayStr > disc.endDate) {
      return { state: 'expired' as const, label: 'منتهي ❌', isEffectiveActive: false };
    }
    return { state: 'active' as const, label: 'سارٍ ✅', isEffectiveActive: true };
  };

  const resolveProductNameForCode = (code?: string, savedName?: string) => {
    const c = String(code || '').trim().replace(/\.0+$/, '').toLowerCase();
    if (c) {
      const found = productsList.find(
        p => String(p.productCode || '').trim().replace(/\.0+$/, '').toLowerCase() === c
      );
      if (found?.productName) return found.productName;
    }
    return savedName || '';
  };

  const handleDiscProductSelect = (code: string) => {
    setDiscProductCode(code);
    const prod = productsList.find(p => String(p.productCode || '').trim() === String(code).trim());
    if (prod) {
      setDiscProductName(prod.productName);
    }
  };

  const handleOpenAddDiscount = () => {
    if (!isAdmin) return;
    setEditingDiscount(null);
    const firstProd = productsList[0];
    setDiscProductCode(firstProd?.productCode || '');
    setDiscProductName(firstProd?.productName || '');
    setDiscMinQty(1);
    setDiscMaxQty(500);
    setDiscPercent(2);
    setDiscCustomerType(discountTypeFilter === 'جملة' ? 'جملة' : 'مفرد');
    setDiscStartDate(todayStr);
    setDiscEndDate(defaultDiscountEndStr);
    setDiscNotes('');
    setDiscFormError(null);
    setShowDiscountModal(true);
  };

  const handleOpenEditDiscount = (disc: DiscountPromotion) => {
    if (!isAdmin) return;
    setEditingDiscount(disc);
    setDiscProductCode(disc.productCode || '');
    setDiscProductName(resolveProductNameForCode(disc.productCode, disc.productName));
    setDiscMinQty(disc.minQuantity);
    setDiscMaxQty(disc.maxQuantity);
    setDiscPercent(disc.discountPercent);
    setDiscCustomerType(disc.customerType === 'جملة' ? 'جملة' : 'مفرد');
    setDiscStartDate(disc.startDate || todayStr);
    setDiscEndDate(disc.endDate || defaultDiscountEndStr);
    setDiscNotes(disc.notes || '');
    setDiscFormError(null);
    setShowDiscountModal(true);
  };

  const handleSubmitDiscount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin) return;
    setDiscFormError(null);

    const codeTrimmed = discProductCode.trim();
    const minQ = Number(discMinQty);
    const maxQ = Number(discMaxQty);
    const pct = Number(discPercent);

    if (!codeTrimmed && !discProductName.trim()) {
      setDiscFormError('يرجى تحديد كود المنتج أو اختيار المنتج');
      return;
    }
    if (isNaN(minQ) || minQ <= 0) {
      setDiscFormError('العدد المطلوب (من) يجب أن يكون أكبر من 0');
      return;
    }
    if (isNaN(maxQ) || maxQ < minQ) {
      setDiscFormError('العدد المطلوب (إلى) يجب أن يكون أكبر من أو يساوي (من)');
      return;
    }
    if (isNaN(pct) || pct <= 0 || pct >= 100) {
      setDiscFormError('نسبة التخفيض يجب أن تكون بين 0.1% و 99%');
      return;
    }
    if (!discStartDate || !discEndDate) {
      setDiscFormError('يرجى تحديد تاريخ بداية ونهاية العرض');
      return;
    }
    if (discEndDate < discStartDate) {
      setDiscFormError('تاريخ نهاية العرض يجب أن يكون بعد أو مساوياً لتاريخ البداية');
      return;
    }

    const resolvedName = resolveProductNameForCode(codeTrimmed, discProductName.trim());

    if (editingDiscount && onUpdateDiscount) {
      await onUpdateDiscount(editingDiscount.id, {
        productCode: codeTrimmed,
        productName: resolvedName,
        minQuantity: minQ,
        maxQuantity: maxQ,
        discountPercent: pct,
        customerType: discCustomerType,
        startDate: discStartDate,
        endDate: discEndDate,
        notes: discNotes.trim(),
      });
    } else if (onAddDiscount) {
      await onAddDiscount({
        productCode: codeTrimmed,
        productName: resolvedName,
        minQuantity: minQ,
        maxQuantity: maxQ,
        discountPercent: pct,
        customerType: discCustomerType,
        startDate: discStartDate,
        endDate: discEndDate,
        isActive: true,
        notes: discNotes.trim(),
      });
    }

    setShowDiscountModal(false);
  };

  const handleToggleDiscountStatus = async (disc: DiscountPromotion) => {
    if (!isAdmin || !onUpdateDiscount) return;
    const isCurrentlyActive = disc.isActive !== false;
    if (isCurrentlyActive) {
      await onUpdateDiscount(disc.id, { isActive: false });
    } else {
      const isExpired = Boolean(disc.endDate && disc.endDate < todayStr);
      const isFuture = Boolean(disc.startDate && disc.startDate > todayStr);
      const patch: Partial<DiscountPromotion> = { isActive: true };
      if (isExpired || !disc.endDate) patch.endDate = defaultDiscountEndStr;
      if (isFuture || !disc.startDate) patch.startDate = todayStr;
      await onUpdateDiscount(disc.id, patch);
    }
  };

  const handleApplyBulkDates = async () => {
    if (!isAdmin || !onBulkUpdateDiscountDates || !bulkStartDate || !bulkEndDate) return;
    if (bulkEndDate < bulkStartDate) return;
    setIsApplyingBulkDates(true);
    try {
      await onBulkUpdateDiscountDates(bulkTargetType, bulkStartDate, bulkEndDate);
    } finally {
      setIsApplyingBulkDates(false);
    }
  };

  const handleProductSelect = (code: string) => {
    setSelectedProductCode(code);
    const prod = productsList.find(p => String(p.productCode || '').trim() === String(code).trim());
    if (prod) {
      setSelectedProductName(prod.productName);
      // If gift product is not set or was matching original, update gift product as well by default
      if (!selectedGiftProductName || selectedGiftProductName === selectedProductName) {
        setSelectedGiftProductCode(prod.productCode || '');
        setSelectedGiftProductName(prod.productName);
      }
      if (!requirementCondition || requirementCondition === 'كل 15 قطعة هدية 1 قطعة') {
        const unitName = conditionUnit === 'carton' ? 'كارتون' : 'قطعة';
        const giftName = selectedGiftProductName || prod.productName;
        setRequirementCondition(`كل ${conditionQuantity} ${unitName} هدية ${giftQuantityPieces} قطعة من (${giftName})`);
      }
    }
  };

  const handleGiftProductSelect = (code: string) => {
    setSelectedGiftProductCode(code);
    const prod = productsList.find(p => String(p.productCode || '').trim() === String(code).trim());
    if (prod) {
      setSelectedGiftProductName(prod.productName);
      const unitName = conditionUnit === 'carton' ? 'كارتون' : 'قطعة';
      setRequirementCondition(`كل ${conditionQuantity} ${unitName} هدية ${giftQuantityPieces} قطعة من (${prod.productName})`);
    }
  };

  const handleConditionChange = (qty: number | string, unit: 'piece' | 'carton', giftQty: number | string) => {
    setConditionQuantity(qty);
    setConditionUnit(unit);
    setGiftQuantityPieces(giftQty);
    const unitName = unit === 'carton' ? 'كارتون' : 'قطعة';
    const giftName = selectedGiftProductName || selectedProductName || 'المنتج الهدية';
    setRequirementCondition(`كل ${qty || 0} ${unitName} هدية ${giftQty || 0} قطعة من (${giftName})`);
  };

  const handleOpenAdd = () => {
    setEditingGift(null);
    const firstProd = productsList[0];
    if (firstProd) {
      setSelectedProductCode(firstProd.productCode || '');
      setSelectedProductName(firstProd.productName);
      setSelectedGiftProductCode(firstProd.productCode || '');
      setSelectedGiftProductName(firstProd.productName);
    } else {
      setSelectedProductCode('');
      setSelectedProductName('');
      setSelectedGiftProductCode('');
      setSelectedGiftProductName('');
    }
    setConditionUnit('piece');
    setConditionQuantity(15);
    setGiftQuantityPieces(1);
    setCustomerTypeCondition('الكل');
    setRequirementCondition('كل 15 قطعة هدية 1 قطعة');
    setStartDate(todayStr);
    setEndDate(nextMonthStr);
    setNotes('');
    setFormError(null);
    setShowAddModal(true);
  };

  const handleOpenEdit = (gift: GiftPromotion) => {
    setEditingGift(gift);
    setSelectedProductCode(gift.productCode);
    setSelectedProductName(gift.productName);
    setSelectedGiftProductCode(gift.giftProductCode || gift.productCode);
    setSelectedGiftProductName(gift.giftProductName || gift.productName);
    setConditionUnit(gift.conditionUnit || 'piece');
    setConditionQuantity(gift.conditionQuantity);
    setGiftQuantityPieces(gift.giftQuantityPieces);
    setCustomerTypeCondition(gift.customerType || 'الكل');
    setRequirementCondition(gift.requirementCondition);
    setStartDate(gift.startDate);
    setEndDate(gift.endDate);
    setNotes(gift.notes || '');
    setFormError(null);
    setShowAddModal(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    const cQty = Number(conditionQuantity);
    const gQty = Number(giftQuantityPieces);

    if (!selectedProductName.trim()) {
      setFormError('يرجى اختيار المنتج المطلوب أو كتابة اسمه');
      return;
    }
    const finalGiftName = selectedGiftProductName.trim() || selectedProductName.trim();
    const finalGiftCode = selectedGiftProductCode.trim() || selectedProductCode.trim();

    if (isNaN(cQty) || cQty <= 0) {
      setFormError('الكمية المشروطة يجب أن تكون أكبر من 0');
      return;
    }
    if (isNaN(gQty) || gQty <= 0) {
      setFormError('كمية الهدية بالقطع يجب أن تكون أكبر من 0');
      return;
    }
    if (!startDate || !endDate) {
      setFormError('يرجى تحديد تاريخ البدء والانتهاء');
      return;
    }

    if (editingGift) {
      await onUpdateGift(editingGift.id, {
        productCode: selectedProductCode,
        productName: selectedProductName,
        giftProductCode: finalGiftCode,
        giftProductName: finalGiftName,
        conditionUnit,
        conditionQuantity: cQty,
        giftQuantityPieces: gQty,
        customerType: customerTypeCondition,
        requirementCondition: requirementCondition.trim() || `كل ${cQty} ${conditionUnit === 'carton' ? 'كارتون' : 'قطعة'} هدية ${gQty} قطعة من (${finalGiftName})`,
        startDate,
        endDate,
        notes: notes.trim()
      });
    } else {
      await onAddGift({
        productCode: selectedProductCode,
        productName: selectedProductName,
        giftProductCode: finalGiftCode,
        giftProductName: finalGiftName,
        conditionUnit,
        conditionQuantity: cQty,
        giftQuantityPieces: gQty,
        customerType: customerTypeCondition,
        requirementCondition: requirementCondition.trim() || `كل ${cQty} ${conditionUnit === 'carton' ? 'كارتون' : 'قطعة'} هدية ${gQty} قطعة من (${finalGiftName})`,
        startDate,
        endDate,
        notes: notes.trim()
      });
    }

    setShowAddModal(false);
  };

  const handleQuickAdjustGiftPieces = async (gift: GiftPromotion, delta: number) => {
    const newQty = Math.max(1, (gift.giftQuantityPieces || 1) + delta);
    const unitName = (gift.conditionUnit || 'piece') === 'carton' ? 'كارتون' : 'قطعة';
    await onUpdateGift(gift.id, {
      giftQuantityPieces: newQty,
      requirementCondition: `كل ${gift.conditionQuantity} ${unitName} هدية ${newQty} قطعة`
    });
  };

  const handleQuickAdjustConditionQty = async (gift: GiftPromotion, delta: number) => {
    const newQty = Math.max(1, (gift.conditionQuantity || 1) + delta);
    const unitName = (gift.conditionUnit || 'piece') === 'carton' ? 'كارتون' : 'قطعة';
    await onUpdateGift(gift.id, {
      conditionQuantity: newQty,
      requirementCondition: `كل ${newQty} ${unitName} هدية ${gift.giftQuantityPieces} قطعة`
    });
  };

  const handleToggleStatus = async (gift: GiftPromotion) => {
    const isCurrentlyActive = gift.isActive !== false;
    const today = new Date().toISOString().split('T')[0];
    const nextMonth = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString().split('T')[0];

    if (isCurrentlyActive) {
      await onUpdateGift(gift.id, { isActive: false });
    } else {
      const isExpired = Boolean(gift.endDate && gift.endDate < today);
      const isFuture = Boolean(gift.startDate && gift.startDate > today);
      const patch: Partial<GiftPromotion> = { isActive: true };
      if (isExpired || !gift.endDate) {
        patch.endDate = nextMonth;
      }
      if (isFuture || !gift.startDate) {
        patch.startDate = today;
      }
      await onUpdateGift(gift.id, patch);
    }
  };

  const isRepCompactSplit = splitHeaderMode && !isAdmin;

  const headerBanner = (
    <div
      onClick={() => setIsExpanded(!isExpanded)}
      className={`${
        isRepCompactSplit
          ? 'px-2 py-1.5 sm:px-3 sm:py-2.5 flex flex-row sm:flex-col items-center sm:items-stretch justify-between gap-1.5 sm:gap-2 h-full'
          : splitHeaderMode
          ? 'px-3 py-2.5 flex flex-col justify-between gap-2 h-full'
          : 'px-3 py-2.5 sm:px-4 sm:py-3 flex items-center justify-between gap-2'
      } cursor-pointer select-none transition-colors ${!splitHeaderMode && isExpanded ? 'border-b' : ''} ${
        isDarkMode
          ? 'bg-amber-950/35 hover:bg-amber-950/55 border-amber-800/40 text-amber-200'
          : 'bg-gradient-to-r from-amber-50 via-amber-100/60 to-amber-50 hover:bg-amber-100/80 border-amber-200 text-amber-950'
      }`}
    >
      <div className="flex items-center justify-between gap-1.5 sm:gap-2 min-w-0 flex-1 sm:flex-initial">
        <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
          <div className={`${isRepCompactSplit ? 'w-6 h-6 sm:w-8 sm:h-8 rounded-md sm:rounded-lg' : 'w-8 h-8 rounded-lg'} bg-amber-500/20 text-amber-600 dark:text-amber-400 flex items-center justify-center border border-amber-500/30 shrink-0`}>
            <Gift className={isRepCompactSplit ? 'w-3.5 h-3.5 sm:w-4 sm:h-4' : 'w-4 h-4'} />
          </div>
          <div className="min-w-0">
            <h3 className={`${isRepCompactSplit ? 'text-[10.5px] sm:text-[13px]' : 'text-xs sm:text-[13px]'} font-black tracking-tight leading-tight truncate flex items-center gap-1`}>
              <span className={isRepCompactSplit ? 'sm:hidden' : 'hidden'}>العروض</span>
              <span className={isRepCompactSplit ? 'hidden sm:inline' : ''}>العروض والهدايا والتخفيضات</span>
              {isRepCompactSplit && (
                <span className="sm:hidden px-1 py-0.2 rounded-full text-[9px] font-black bg-amber-500 text-white tabular-nums shrink-0">
                  {giftPromotions.length + discountPromotions.length}
                </span>
              )}
            </h3>
            <p className={`${isRepCompactSplit ? 'hidden sm:block' : ''} text-[10px] font-bold text-amber-700/80 dark:text-amber-300/80 tabular-nums leading-tight mt-0.5`}>
              {discountPromotions.length} تخفيضات % · {giftPromotions.length} هدايا
            </p>
          </div>
        </div>

        {isRepCompactSplit && (
          <span className="sm:hidden inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-amber-500/15 border border-amber-500/30 text-amber-800 dark:text-amber-300 font-black text-[9.5px] shrink-0 whitespace-nowrap">
            <span>{isExpanded ? 'طي' : 'عرض'}</span>
            {isExpanded ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
          </span>
        )}

        {!splitHeaderMode && (
          <div className="flex items-center gap-1.5 shrink-0" onClick={e => e.stopPropagation()}>
            {isAdmin && (
              <button
                type="button"
                onClick={() => (activePromoTab === 'discounts' && onAddDiscount ? handleOpenAddDiscount() : handleOpenAdd())}
                className="px-2.5 py-1.5 sm:px-3.5 sm:py-1.5 bg-amber-600 hover:bg-amber-500 active:scale-95 text-white font-black text-[10px] sm:text-xs rounded-lg sm:rounded-xl flex items-center gap-1 shadow-sm transition-all cursor-pointer shrink-0 whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{activePromoTab === 'discounts' ? 'إضافة تخفيض %' : 'إضافة هدية'}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setIsExpanded(!isExpanded)}
              className="flex items-center gap-1 px-2.5 py-1.5 sm:px-3 sm:py-1.5 rounded-lg sm:rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 text-amber-800 dark:text-amber-300 font-bold text-[10.5px] sm:text-xs transition-all cursor-pointer shrink-0 shadow-xs active:scale-95 whitespace-nowrap"
              title={isExpanded ? 'طي الجدول' : 'توسيع الجدول'}
            >
              <span className="font-black">{isExpanded ? 'طي' : 'عرض'}</span>
              {isExpanded ? <ChevronUp className="w-3.5 h-3.5 sm:w-4 sm:h-4" /> : <ChevronDown className="w-3.5 h-3.5 sm:w-4 sm:h-4" />}
            </button>
          </div>
        )}
      </div>

      {splitHeaderMode && (
        <div
          className={`${isRepCompactSplit ? 'hidden sm:flex' : 'flex'} items-center gap-1.5 shrink-0`}
          onClick={e => e.stopPropagation()}
        >
          {isAdmin && (
            <button
              type="button"
              onClick={() => (activePromoTab === 'discounts' && onAddDiscount ? handleOpenAddDiscount() : handleOpenAdd())}
              className="flex-1 sm:flex-initial px-2.5 py-1.5 bg-amber-600 hover:bg-amber-500 active:scale-95 text-white font-black text-[10.5px] rounded-lg flex items-center justify-center gap-1 shadow-xs transition-all cursor-pointer whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>إضافة عرض</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setIsExpanded(!isExpanded)}
            className="flex-1 sm:flex-initial flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 text-amber-800 dark:text-amber-300 font-bold text-[10.5px] transition-all cursor-pointer whitespace-nowrap shrink-0 active:scale-95"
            title={isExpanded ? 'طي الجدول' : 'توسيع الجدول'}
          >
            <span className="font-black">
              {isExpanded ? 'طي العروض' : 'عرض العروض'}
            </span>
            {isExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          </button>
        </div>
      )}
    </div>
  );

  const collapsibleBody = isExpanded ? (
    <div className="p-3 sm:p-4 space-y-3">
      {/* Switcher Tabs: Percentage Quantity Discounts (Retail Only) vs Gift Promotions */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-200 dark:border-slate-800">
        <div className="flex items-center gap-1.5 flex-wrap">
          <button
            type="button"
            onClick={() => setActivePromoTab('discounts')}
            className={`px-3 py-1.5 rounded-xl text-xs font-black flex items-center gap-1.5 transition-all cursor-pointer border ${
              activePromoTab === 'discounts'
                ? 'bg-emerald-600 text-white border-emerald-600 shadow-sm'
                : isDarkMode
                ? 'bg-slate-800 text-slate-300 border-slate-700 hover:bg-slate-700'
                : 'bg-slate-100 text-slate-700 border-slate-200 hover:bg-slate-200'
            }`}
          >
            <Percent className="w-3.5 h-3.5 shrink-0" />
            <span>عروض تخفيضات الأسعار % (مفرد / جملة)</span>
            <span className={`px-1.5 py-0.2 rounded-full text-[10px] font-black tabular-nums ${
              activePromoTab === 'discounts' ? 'bg-white/20 text-white' : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
            }`}>
              {discountPromotions.length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setActivePromoTab('gifts')}
            className={`px-3 py-1.5 rounded-xl text-xs font-black flex items-center gap-1.5 transition-all cursor-pointer border ${
              activePromoTab === 'gifts'
                ? 'bg-amber-600 text-white border-amber-600 shadow-sm'
                : isDarkMode
                ? 'bg-slate-800 text-slate-300 border-slate-700 hover:bg-slate-700'
                : 'bg-slate-100 text-slate-700 border-slate-200 hover:bg-slate-200'
            }`}
          >
            <Gift className="w-3.5 h-3.5 shrink-0" />
            <span>عروض الهدايا الترويجية</span>
            <span className={`px-1.5 py-0.2 rounded-full text-[10px] font-black tabular-nums ${
              activePromoTab === 'gifts' ? 'bg-white/20 text-white' : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
            }`}>
              {giftPromotions.length}
            </span>
          </button>
        </div>

        {isAdmin && (
          <div className="flex items-center gap-1.5 flex-wrap">
            <button
              type="button"
              onClick={() => setIsEditMode((prev) => !prev)}
              className={`px-3 py-1.5 rounded-xl text-xs font-black flex items-center gap-1 shadow-xs cursor-pointer active:scale-95 transition-all border ${
                isEditMode
                  ? 'bg-amber-500 text-slate-950 border-amber-500 ring-2 ring-amber-400/50'
                  : isDarkMode
                  ? 'bg-slate-800 hover:bg-slate-700 text-amber-300 border-amber-500/40'
                  : 'bg-amber-50 hover:bg-amber-100 text-amber-800 border-amber-300'
              }`}
              title={isEditMode ? 'إنهاء وضع التعديل' : 'تفعيل وضع تعديل العروض (للأدمن فقط)'}
            >
              <Edit3 className="w-3.5 h-3.5 shrink-0" />
              <span>{isEditMode ? 'إيقاف التعديل' : 'تعديل العروض'}</span>
            </button>
            {activePromoTab === 'discounts' && onAddDiscount && (
              <button
                type="button"
                onClick={handleOpenAddDiscount}
                className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-black flex items-center gap-1 shadow-xs cursor-pointer active:scale-95 transition-all"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>إضافة تخفيض %</span>
              </button>
            )}
            {activePromoTab === 'gifts' && (
              <button
                type="button"
                onClick={handleOpenAdd}
                className="px-3 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-500 text-white text-xs font-black flex items-center gap-1 shadow-xs cursor-pointer active:scale-95 transition-all"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>إضافة هدية</span>
              </button>
            )}
          </div>
        )}
      </div>

      {isAdmin && isEditMode && (
        <div
          className={`px-3 py-2 rounded-xl border text-[11px] font-black flex items-center justify-between gap-2 ${
            isDarkMode
              ? 'bg-amber-950/50 border-amber-600/60 text-amber-200'
              : 'bg-amber-50 border-amber-300 text-amber-900'
          }`}
        >
          <span className="flex items-center gap-1.5">
            <Edit3 className="w-3.5 h-3.5 shrink-0" />
            <span>
              وضع التعديل مفعّل (للأدمن فقط): اضغط على أي عرض أو زر «تعديل» لتعديل بياناته مباشرة.
            </span>
          </span>
          <button
            type="button"
            onClick={() => setIsEditMode(false)}
            className="text-[10px] underline cursor-pointer shrink-0"
          >
            إغلاق
          </button>
        </div>
      )}

      {activePromoTab === 'discounts' ? (
        <div className="space-y-3">
          <div className={`p-2.5 rounded-xl border text-[11px] font-bold flex items-center gap-2 ${
            isDarkMode
              ? 'bg-emerald-950/30 border-emerald-800/50 text-emerald-200'
              : 'bg-emerald-50 border-emerald-200 text-emerald-900'
          }`}>
            <Tag className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
            <span>
              تُطبّق هذه التخفيضات كنسبة مئوية من سعر القطعة عند طلب الكمية المحددة (محددة من قبل الأدمن فقط، ولا تُحسب كهدايا): عروض <strong>المفرد</strong> لفواتير المفرد فقط، وعروض <strong>الجملة</strong> لفواتير الجملة فقط خلال فترة التاريخ المحددة.
            </span>
          </div>

          {/* Filter Pills + Admin Bulk Date Control Bar */}
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-2">
            <div className="flex items-center gap-1.5 flex-wrap">
              <button
                type="button"
                onClick={() => setDiscountTypeFilter('الكل')}
                className={`px-3 py-1 rounded-lg text-[11px] font-black border transition-all cursor-pointer ${
                  discountTypeFilter === 'الكل'
                    ? 'bg-slate-800 text-white border-slate-800 dark:bg-emerald-600 dark:border-emerald-600'
                    : isDarkMode
                    ? 'bg-slate-800/70 text-slate-300 border-slate-700 hover:bg-slate-700'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                }`}
              >
                الكل ({discountPromotions.length})
              </button>
              <button
                type="button"
                onClick={() => setDiscountTypeFilter('مفرد')}
                className={`px-3 py-1 rounded-lg text-[11px] font-black border transition-all cursor-pointer ${
                  discountTypeFilter === 'مفرد'
                    ? 'bg-blue-600 text-white border-blue-600 shadow-2xs'
                    : isDarkMode
                    ? 'bg-slate-800/70 text-blue-300 border-slate-700 hover:bg-slate-700'
                    : 'bg-blue-50/70 text-blue-800 border-blue-200 hover:bg-blue-100'
                }`}
              >
                مفرد فقط ({retailDiscountCount})
              </button>
              <button
                type="button"
                onClick={() => setDiscountTypeFilter('جملة')}
                className={`px-3 py-1 rounded-lg text-[11px] font-black border transition-all cursor-pointer ${
                  discountTypeFilter === 'جملة'
                    ? 'bg-purple-600 text-white border-purple-600 shadow-2xs'
                    : isDarkMode
                    ? 'bg-slate-800/70 text-purple-300 border-slate-700 hover:bg-slate-700'
                    : 'bg-purple-50/70 text-purple-800 border-purple-200 hover:bg-purple-100'
                }`}
              >
                جملة فقط ({wholesaleDiscountCount})
              </button>
            </div>

            {isAdmin && onBulkUpdateDiscountDates && (
              <div
                className={`p-2 rounded-xl border flex flex-wrap items-center gap-1.5 text-[11px] font-bold ${
                  isDarkMode
                    ? 'bg-slate-800/70 border-purple-700/40 text-slate-200'
                    : 'bg-purple-50/60 border-purple-200 text-slate-800'
                }`}
              >
                <span className="flex items-center gap-1 font-black text-purple-700 dark:text-purple-300 shrink-0">
                  <Calendar className="w-3.5 h-3.5" />
                  <span>تحديد فترة العرض:</span>
                </span>
                <select
                  value={bulkTargetType}
                  onChange={(e) => setBulkTargetType(e.target.value as 'جملة' | 'مفرد' | 'الكل')}
                  className={`px-2 py-1 rounded-lg border text-[11px] font-black focus:outline-none ${
                    isDarkMode ? 'bg-slate-900 border-slate-700 text-white' : 'bg-white border-slate-300 text-slate-900'
                  }`}
                >
                  <option value="جملة">عروض الجملة</option>
                  <option value="مفرد">عروض المفرد</option>
                  <option value="الكل">جميع العروض</option>
                </select>
                <div className="flex items-center gap-1">
                  <span className="text-[10px] text-slate-500 dark:text-slate-400">من:</span>
                  <input
                    type="date"
                    value={bulkStartDate}
                    onChange={(e) => setBulkStartDate(e.target.value)}
                    className={`px-1.5 py-0.5 rounded-lg border text-[10.5px] font-mono font-bold ${
                      isDarkMode ? 'bg-slate-900 border-slate-700 text-white' : 'bg-white border-slate-300 text-slate-900'
                    }`}
                  />
                </div>
                <div className="flex items-center gap-1">
                  <span className="text-[10px] text-slate-500 dark:text-slate-400">إلى:</span>
                  <input
                    type="date"
                    value={bulkEndDate}
                    onChange={(e) => setBulkEndDate(e.target.value)}
                    className={`px-1.5 py-0.5 rounded-lg border text-[10.5px] font-mono font-bold ${
                      isDarkMode ? 'bg-slate-900 border-slate-700 text-white' : 'bg-white border-slate-300 text-slate-900'
                    }`}
                  />
                </div>
                <button
                  type="button"
                  disabled={isApplyingBulkDates || !bulkStartDate || !bulkEndDate || bulkEndDate < bulkStartDate}
                  onClick={handleApplyBulkDates}
                  className="px-2.5 py-1 rounded-lg bg-purple-600 hover:bg-purple-500 disabled:opacity-50 text-white text-[10.5px] font-black cursor-pointer transition-all active:scale-95"
                >
                  {isApplyingBulkDates ? 'جارٍ الحفظ...' : 'تطبيق التاريخ'}
                </button>
              </div>
            )}
          </div>

          {sortedDiscounts.length === 0 ? (
            <div className="py-8 text-center flex flex-col items-center justify-center">
              <Percent className="w-12 h-12 text-slate-300 dark:text-slate-600 mb-2" />
              <p className="text-sm font-bold text-slate-500 dark:text-slate-400">
                لا توجد عروض تخفيض أسعار مسجلة حالياً في هذا التصنيف
              </p>
              {isAdmin && onAddDiscount && (
                <button
                  type="button"
                  onClick={handleOpenAddDiscount}
                  className="mt-3 px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white font-black text-xs rounded-xl shadow-sm cursor-pointer"
                >
                  + أضف أول عرض تخفيض الآن
                </button>
              )}
            </div>
          ) : (
            <>
              {/* Mobile Cards for Discounts */}
              <div className="grid grid-cols-1 gap-2.5 sm:hidden">
                {sortedDiscounts.map((disc) => {
                  const pName = resolveProductNameForCode(disc.productCode, disc.productName);
                  const isWholesaleDisc = disc.customerType === 'جملة';
                  const statusInfo = getDiscountStatusInfo(disc);
                  return (
                    <div
                      key={disc.id}
                      onClick={() => {
                        if (isAdmin && isEditMode) handleOpenEditDiscount(disc);
                      }}
                      className={`p-3 rounded-xl border space-y-2 shadow-2xs transition-all ${
                        isAdmin && isEditMode ? 'cursor-pointer ring-1 ring-amber-400/70 hover:ring-2 hover:ring-amber-500' : ''
                      } ${
                        isDarkMode
                          ? (statusInfo.isEffectiveActive
                              ? (isWholesaleDisc ? 'bg-slate-800/80 border-purple-700/40 text-white' : 'bg-slate-800/80 border-emerald-700/40 text-white')
                              : 'bg-slate-950/60 border-slate-800 text-slate-400 opacity-75')
                          : (statusInfo.isEffectiveActive
                              ? (isWholesaleDisc ? 'bg-white border-purple-200 text-slate-900' : 'bg-white border-emerald-200 text-slate-900')
                              : 'bg-slate-50 border-slate-200 text-slate-500 opacity-75')
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="px-2 py-0.5 rounded font-mono text-[10px] font-black bg-cyan-500/15 text-cyan-700 dark:text-cyan-300 border border-cyan-500/25">
                              {disc.productCode}
                            </span>
                            <span className={`px-2 py-0.5 rounded text-[10px] font-black border ${
                              isWholesaleDisc
                                ? 'bg-purple-100 text-purple-800 dark:bg-purple-950 dark:text-purple-300 border-purple-300 dark:border-purple-700'
                                : 'bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300 border-blue-200 dark:border-blue-800'
                            }`}>
                              {isWholesaleDisc ? 'جملة فقط' : 'مفرد فقط'}
                            </span>
                            <span className={`px-2 py-0.5 rounded text-[10px] font-black text-white ${
                              isWholesaleDisc ? 'bg-purple-600' : 'bg-emerald-600'
                            }`}>
                              تخفيض {disc.discountPercent}%
                            </span>
                          </div>
                          {pName && (
                            <div className="font-black text-xs mt-1 text-slate-800 dark:text-slate-100">
                              {pName}
                            </div>
                          )}
                        </div>
                        <button
                          type="button"
                          disabled={!isAdmin}
                          onClick={() => isAdmin && handleToggleDiscountStatus(disc)}
                          className={`shrink-0 px-2 py-0.5 rounded-md text-[9.5px] font-black border ${
                            statusInfo.state === 'active'
                              ? 'bg-emerald-100 text-emerald-800 border-emerald-300 dark:bg-emerald-950 dark:text-emerald-300 dark:border-emerald-700'
                              : statusInfo.state === 'upcoming'
                              ? 'bg-blue-100 text-blue-800 border-blue-300 dark:bg-blue-950 dark:text-blue-300 dark:border-blue-700'
                              : statusInfo.state === 'expired'
                              ? 'bg-amber-100 text-amber-800 border-amber-300 dark:bg-amber-950 dark:text-amber-300 dark:border-amber-700'
                              : 'bg-rose-100 text-rose-800 border-rose-300 dark:bg-rose-950 dark:text-rose-300 dark:border-rose-700'
                          }`}
                        >
                          {statusInfo.label}
                        </button>
                      </div>

                      <div className={`p-2 rounded-lg border text-xs font-bold flex items-center justify-between ${
                        isDarkMode ? 'bg-slate-900/60 border-slate-700' : 'bg-slate-50 border-slate-200'
                      }`}>
                        <span>العدد المطلوب:</span>
                        <span className={`font-black ${isWholesaleDisc ? 'text-purple-700 dark:text-purple-400' : 'text-emerald-700 dark:text-emerald-400'}`}>
                          من {disc.minQuantity} قطعة إلى {disc.maxQuantity} قطعة
                        </span>
                      </div>

                      {(disc.startDate || disc.endDate) && (
                        <div className="flex items-center justify-between text-[10px] font-bold text-slate-500 dark:text-slate-400 px-1">
                          <span className="flex items-center gap-1">
                            <Calendar className="w-3 h-3" />
                            <span>من: <span className="font-mono">{disc.startDate || '—'}</span></span>
                          </span>
                          <span>إلى: <span className="font-mono">{disc.endDate || '—'}</span></span>
                        </div>
                      )}

                      {isAdmin && (
                        <div className="flex items-center justify-end gap-1.5 pt-1">
                          <button
                            type="button"
                            onClick={() => handleOpenEditDiscount(disc)}
                            className="px-2.5 py-1 rounded-lg bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-200 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                          >
                            <Edit3 className="w-3 h-3" />
                            <span>تعديل</span>
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              if (!onDeleteDiscount) return;
                              const confirmed = await showConfirm(`هل أنت متأكد من حذف عرض التخفيض للمنتج (${disc.productCode})؟`, { title: 'تنبيه' });
                              if (confirmed) onDeleteDiscount(disc.id);
                            }}
                            className="px-2.5 py-1 rounded-lg bg-red-100 text-red-700 dark:bg-red-900/50 dark:text-red-300 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" />
                            <span>حذف</span>
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Desktop Table for Discounts matching image layout */}
              <div className="overflow-x-auto hidden sm:block">
                <table className="w-full text-center text-xs border-collapse border border-slate-200 dark:border-slate-700 rounded-xl overflow-hidden">
                  <thead>
                    <tr className={`border-b text-[11px] font-black whitespace-nowrap ${
                      isDarkMode ? 'bg-slate-800 text-slate-100 border-slate-700' : 'bg-orange-100/90 text-slate-900 border-orange-200'
                    }`}>
                      <th rowSpan={2} className="py-2 px-3 border border-slate-300/70 dark:border-slate-700">كود المنتج</th>
                      <th rowSpan={2} className="py-2 px-3 border border-slate-300/70 dark:border-slate-700 text-right">اسم المنتج</th>
                      <th colSpan={2} className="py-1.5 px-3 border border-slate-300/70 dark:border-slate-700">العدد المطلوب</th>
                      <th rowSpan={2} className="py-2 px-3 border border-slate-300/70 dark:border-slate-700">نسبة التخفيض</th>
                      <th rowSpan={2} className="py-2 px-3 border border-slate-300/70 dark:border-slate-700">النوع</th>
                      <th rowSpan={2} className="py-2 px-3 border border-slate-300/70 dark:border-slate-700">فترة العرض (من — إلى)</th>
                      <th rowSpan={2} className="py-2 px-3 border border-slate-300/70 dark:border-slate-700">الحالة</th>
                      {isAdmin && (
                        <th
                          rowSpan={2}
                          className={`py-2 px-3 border border-slate-300/70 dark:border-slate-700 sticky left-0 z-10 ${
                            isDarkMode ? 'bg-slate-800' : 'bg-orange-100'
                          }`}
                        >
                          الإجراءات
                        </th>
                      )}
                    </tr>
                    <tr className={`border-b text-[11px] font-black whitespace-nowrap ${
                      isDarkMode ? 'bg-slate-800/80 text-slate-200 border-slate-700' : 'bg-orange-100/70 text-slate-800 border-orange-200'
                    }`}>
                      <th className="py-1.5 px-3 border border-slate-300/70 dark:border-slate-700">من</th>
                      <th className="py-1.5 px-3 border border-slate-300/70 dark:border-slate-700">إلى</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800 font-bold">
                    {sortedDiscounts.map((disc) => {
                      const pName = resolveProductNameForCode(disc.productCode, disc.productName);
                      const isWholesaleDisc = disc.customerType === 'جملة';
                      const statusInfo = getDiscountStatusInfo(disc);
                      return (
                        <tr
                          key={disc.id}
                          onClick={() => {
                            if (isAdmin && isEditMode) handleOpenEditDiscount(disc);
                          }}
                          className={`transition-colors ${
                            isAdmin && isEditMode ? 'cursor-pointer ring-1 ring-inset ring-amber-400/60' : ''
                          } ${
                            isDarkMode
                              ? (statusInfo.isEffectiveActive ? 'hover:bg-slate-800/75 bg-slate-900/40' : 'bg-slate-950/40 opacity-65')
                              : (statusInfo.isEffectiveActive ? (isWholesaleDisc ? 'hover:bg-purple-50/40 bg-white' : 'hover:bg-emerald-50/40 bg-white') : 'bg-slate-50 opacity-65')
                          }`}
                        >
                          <td className="py-2 px-3 border border-slate-200 dark:border-slate-800 font-mono font-black text-cyan-700 dark:text-cyan-400">
                            {disc.productCode}
                          </td>
                          <td className="py-2 px-3 border border-slate-200 dark:border-slate-800 text-right font-black text-slate-900 dark:text-slate-100">
                            {pName || <span className="text-slate-400 font-normal">—</span>}
                          </td>
                          <td className="py-2 px-3 border border-slate-200 dark:border-slate-800 font-black tabular-nums">
                            {disc.minQuantity} قطعة
                          </td>
                          <td className="py-2 px-3 border border-slate-200 dark:border-slate-800 font-black tabular-nums">
                            {disc.maxQuantity} قطعة
                          </td>
                          <td className="py-2 px-3 border border-slate-200 dark:border-slate-800">
                            <span className={`inline-flex items-center justify-center px-2.5 py-0.5 rounded-lg text-white font-black text-xs tabular-nums shadow-2xs ${
                              isWholesaleDisc ? 'bg-purple-600' : 'bg-emerald-600'
                            }`}>
                              {disc.discountPercent}%
                            </span>
                          </td>
                          <td className="py-2 px-3 border border-slate-200 dark:border-slate-800">
                            <span className={`inline-flex items-center justify-center px-2.5 py-0.5 rounded-md text-[10.5px] font-black border ${
                              isWholesaleDisc
                                ? 'bg-purple-50 text-purple-700 border-purple-200 dark:bg-purple-950/70 dark:text-purple-300 dark:border-purple-800'
                                : 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/70 dark:text-blue-300 dark:border-blue-800'
                            }`}>
                              {isWholesaleDisc ? 'جملة' : 'مفرد'}
                            </span>
                          </td>
                          <td className="py-2 px-2.5 border border-slate-200 dark:border-slate-800 font-mono text-[10.5px] whitespace-nowrap text-slate-600 dark:text-slate-300">
                            {disc.startDate || disc.endDate ? (
                              <div className="flex flex-col items-center leading-tight">
                                <span>من: {disc.startDate || '—'}</span>
                                <span>إلى: {disc.endDate || '—'}</span>
                              </div>
                            ) : (
                              <span className="text-slate-400">مفتوح</span>
                            )}
                          </td>
                          <td className="py-2 px-3 border border-slate-200 dark:border-slate-800">
                            <button
                              type="button"
                              disabled={!isAdmin}
                              onClick={() => isAdmin && handleToggleDiscountStatus(disc)}
                              className={isAdmin ? 'cursor-pointer hover:opacity-85 active:scale-95 transition-all' : 'cursor-default'}
                            >
                              {statusInfo.state === 'active' ? (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10.5px] font-black bg-emerald-50 text-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                                  <Check className="w-3 h-3" />
                                  <span>سارٍ</span>
                                </span>
                              ) : statusInfo.state === 'upcoming' ? (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10.5px] font-black bg-blue-50 text-blue-700 dark:bg-blue-950/70 dark:text-blue-300 border border-blue-200 dark:border-blue-800">
                                  <span>قادم ⏳</span>
                                </span>
                              ) : statusInfo.state === 'expired' ? (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10.5px] font-black bg-amber-50 text-amber-700 dark:bg-amber-950/70 dark:text-amber-300 border border-amber-200 dark:border-amber-800">
                                  <span>منتهي ❌</span>
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10.5px] font-black bg-rose-50 text-rose-700 dark:bg-rose-950/70 dark:text-rose-300 border border-rose-200 dark:border-rose-800">
                                  <span>معطل</span>
                                </span>
                              )}
                            </button>
                          </td>
                          {isAdmin && (
                            <td
                              onClick={(e) => e.stopPropagation()}
                              className={`py-2 px-2.5 border border-slate-200 dark:border-slate-800 sticky left-0 z-10 whitespace-nowrap ${
                                isDarkMode ? 'bg-slate-900' : 'bg-white'
                              }`}
                            >
                              <div className="inline-flex items-center justify-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => handleOpenEditDiscount(disc)}
                                  className="px-2 py-1 rounded-lg bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-200 hover:bg-amber-200 transition-colors inline-flex items-center gap-1 text-[11px] font-black cursor-pointer"
                                  title="تعديل نسبة التخفيض والتاريخ"
                                >
                                  <Edit3 className="w-3.5 h-3.5 shrink-0" />
                                  <span>تعديل</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleToggleDiscountStatus(disc)}
                                  className={`w-7 h-7 rounded-lg transition-colors flex items-center justify-center cursor-pointer ${
                                    disc.isActive !== false
                                      ? 'bg-purple-100 text-purple-800 dark:bg-purple-900/50 dark:text-purple-200 hover:bg-purple-200'
                                      : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-200 hover:bg-emerald-200'
                                  }`}
                                  title={disc.isActive !== false ? 'تعطيل العرض' : 'تفعيل العرض'}
                                >
                                  {disc.isActive !== false ? <X className="w-3.5 h-3.5" /> : <Check className="w-3.5 h-3.5" />}
                                </button>
                                <button
                                  type="button"
                                  onClick={async () => {
                                    if (!onDeleteDiscount) return;
                                    const confirmed = await showConfirm(`هل أنت متأكد من حذف عرض التخفيض للمنتج (${disc.productCode})؟`, { title: 'تنبيه' });
                                    if (confirmed) onDeleteDiscount(disc.id);
                                  }}
                                  className="w-7 h-7 rounded-lg bg-red-100 text-red-700 dark:bg-red-900/50 dark:text-red-300 hover:bg-red-200 transition-colors flex items-center justify-center cursor-pointer"
                                  title="حذف عرض التخفيض"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      ) : (
        <div>
          {giftPromotions.length === 0 ? (
            <div className="py-8 text-center flex flex-col items-center justify-center">
              <Gift className="w-12 h-12 text-slate-300 dark:text-slate-600 mb-2" />
              <p className="text-sm font-bold text-slate-500 dark:text-slate-400">
                لا توجد عروض هدايا مسجلة حالياً
              </p>
              {isAdmin && (
                <button
                  type="button"
                  onClick={handleOpenAdd}
                  className="mt-3 px-4 py-2 bg-amber-600 hover:bg-amber-500 text-white font-black text-xs rounded-xl shadow-sm cursor-pointer"
                >
                  + أضف أول عرض هدية الآن
                </button>
              )}
            </div>
          ) : (
            <div>
              {/* Mobile Card Grid View */}
              <div className="grid grid-cols-1 gap-3 sm:hidden">
                {giftPromotions.map((gift) => {
                  const today = new Date().toISOString().split('T')[0];
                  const isManuallyActive = gift.isActive !== false;
                  const isActive = isManuallyActive && (today >= gift.startDate && today <= gift.endDate);
                  const isUpcoming = isManuallyActive && (today < gift.startDate);
                  const isExpired = isManuallyActive && (today > gift.endDate);
                  const isPaused = !isManuallyActive;
                  const giftProdName = gift.giftProductName || gift.productName;
                  const isDifferentGift = Boolean(gift.giftProductName && gift.giftProductName !== gift.productName);

                  return (
                    <div 
                      key={gift.id}
                      onClick={() => {
                        if (isAdmin && isEditMode) handleOpenEdit(gift);
                      }}
                      className={`p-3.5 rounded-2xl border space-y-3 shadow-sm transition-all ${
                        isAdmin && isEditMode ? 'cursor-pointer ring-1 ring-amber-400/70 hover:ring-2 hover:ring-amber-500' : ''
                      } ${
                        isDarkMode 
                          ? (isActive ? 'bg-slate-800/80 border-amber-600/30 text-white' : 'bg-slate-950/60 border-slate-800 text-slate-400 opacity-75') 
                          : (isActive ? 'bg-white border-amber-300 text-slate-900' : 'bg-slate-50 border-slate-200 text-slate-600 opacity-75')
                      }`}
                    >
                      {/* Top Row: Product Name & Code */}
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap mb-1">
                            {gift.productCode && (
                              <span className="px-2 py-0.5 rounded font-mono text-[9px] font-black bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/20">
                                {gift.productCode}
                              </span>
                            )}
                            <span className={`px-2 py-0.5 rounded text-[9px] font-black border ${
                              gift.customerType === 'مفرد'
                                ? 'bg-blue-100 text-blue-800 border-blue-300 dark:bg-blue-950 dark:text-blue-300 dark:border-blue-700'
                                : gift.customerType === 'جملة'
                                ? 'bg-purple-100 text-purple-800 border-purple-300 dark:bg-purple-950 dark:text-purple-300 dark:border-purple-700'
                                : 'bg-emerald-100 text-emerald-800 border-emerald-300 dark:bg-emerald-950 dark:text-emerald-300 dark:border-emerald-700'
                            }`}>
                              {gift.customerType === 'مفرد' ? 'مفرد فقط' : gift.customerType === 'جملة' ? 'جملة فقط' : 'الكل'}
                            </span>
                          </div>
                          <h4 className="font-black text-sm flex items-center gap-1.5">
                            <Sparkles className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                            <span>المشتري: {gift.productName}</span>
                          </h4>
                        </div>

                        {/* Status Badge (Clickable for Admin to toggle active/paused) */}
                        <div className="shrink-0">
                          <button
                            type="button"
                            disabled={!isAdmin}
                            onClick={() => isAdmin && handleToggleStatus(gift)}
                            className={isAdmin ? 'cursor-pointer hover:opacity-80 active:scale-95 transition-all' : 'cursor-default'}
                            title={isAdmin ? (isPaused ? 'اضغط لتفعيل الهدية' : 'اضغط لتعطيل الهدية') : undefined}
                          >
                            {isPaused ? (
                              <span className="px-2 py-0.5 rounded-md text-[9px] font-black bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300 border border-rose-300">
                                معطل ⏸️
                              </span>
                            ) : isActive ? (
                              <span className="px-2 py-0.5 rounded-md text-[9px] font-black bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300 border border-emerald-300">
                                سارٍ ✅
                              </span>
                            ) : isUpcoming ? (
                              <span className="px-2 py-0.5 rounded-md text-[9px] font-black bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300 border border-blue-300">
                                قادم ⏳
                              </span>
                            ) : (
                              <span className="px-2 py-0.5 rounded-md text-[9px] font-black bg-slate-200 text-slate-600 dark:bg-slate-800 dark:text-slate-400 border border-slate-300">
                                منتهي ⌛
                              </span>
                            )}
                          </button>
                        </div>
                      </div>

                      {/* Gift Product Info Box */}
                      <div className="p-2.5 rounded-xl border bg-amber-500/10 border-amber-500/30 text-amber-900 dark:text-amber-200 space-y-1">
                        <div className="flex items-center gap-1.5 font-black text-xs">
                          <Gift className="w-4 h-4 text-amber-500 shrink-0" />
                          <span>الهدية المجانية: {giftProdName}</span>
                          {gift.giftProductCode && (
                            <span className="px-1.5 py-0.5 rounded text-[9px] font-mono bg-amber-500/20">
                              ({gift.giftProductCode})
                            </span>
                          )}
                        </div>
                        {isDifferentGift && (
                          <span className="text-[10px] text-amber-700 dark:text-amber-400 block font-semibold">
                            *(منتج هدية مختلف عن المنتج الأصلي المشتري)*
                          </span>
                        )}
                      </div>

                      {/* Requirement Condition */}
                      <div className={`p-2.5 rounded-xl border flex flex-col gap-1.5 ${
                        isDarkMode ? 'bg-slate-900/60 border-slate-700' : 'bg-slate-50 border-slate-200'
                      }`}>
                        <div className="text-xs font-black text-slate-700 dark:text-slate-300 flex items-center justify-between">
                          <span>الشرط: {gift.requirementCondition}</span>
                        </div>
                        <div className="flex items-center justify-between gap-2 text-[11px] font-bold pt-1 border-t border-slate-200/60 dark:border-slate-800 flex-wrap">
                          <div className="inline-flex items-center gap-1">
                            {isAdmin && (
                              <button
                                type="button"
                                onClick={() => handleQuickAdjustConditionQty(gift, -1)}
                                className="w-5 h-5 rounded bg-slate-200 dark:bg-slate-700 text-slate-800 dark:text-white font-black text-xs hover:bg-slate-300 transition-colors flex items-center justify-center cursor-pointer"
                                title="إنقاص الكمية المشروطة"
                              >
                                -
                              </button>
                            )}
                            <span className="text-slate-600 dark:text-slate-300 tabular-nums">
                              الشرط: {gift.conditionQuantity} {gift.conditionUnit === 'carton' ? 'كارتون' : 'قطعة'}
                            </span>
                            {isAdmin && (
                              <button
                                type="button"
                                onClick={() => handleQuickAdjustConditionQty(gift, 1)}
                                className="w-5 h-5 rounded bg-slate-200 dark:bg-slate-700 text-slate-800 dark:text-white font-black text-xs hover:bg-slate-300 transition-colors flex items-center justify-center cursor-pointer"
                                title="زيادة الكمية المشروطة"
                              >
                                +
                              </button>
                            )}
                          </div>

                          <div className="inline-flex items-center gap-1">
                            {isAdmin && (
                              <button
                                type="button"
                                onClick={() => handleQuickAdjustGiftPieces(gift, -1)}
                                className="w-5 h-5 rounded bg-amber-200 dark:bg-amber-800 text-amber-900 dark:text-amber-100 font-black text-xs hover:bg-amber-300 transition-colors flex items-center justify-center cursor-pointer"
                                title="إنقاص كمية الهدية"
                              >
                                -
                              </button>
                            )}
                            <span className="px-2 py-0.5 rounded-lg bg-amber-500 text-white font-black text-xs shadow-xs tabular-nums">
                              🎁 {gift.giftQuantityPieces} قطعة
                            </span>
                            {isAdmin && (
                              <button
                                type="button"
                                onClick={() => handleQuickAdjustGiftPieces(gift, 1)}
                                className="w-5 h-5 rounded bg-amber-200 dark:bg-amber-800 text-amber-900 dark:text-amber-100 font-black text-xs hover:bg-amber-300 transition-colors flex items-center justify-center cursor-pointer"
                                title="زيادة كمية الهدية"
                              >
                                +
                              </button>
                            )}
                          </div>
                        </div>
                      </div>

                      {/* Dates and Actions */}
                      <div className="flex items-center justify-between pt-1 text-[10px] font-mono text-slate-500 dark:text-slate-400">
                        <span>من: {gift.startDate} إلى: {gift.endDate}</span>

                        {isAdmin && (
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleOpenEdit(gift)}
                              className="px-2 py-1 rounded-lg bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-200 font-bold flex items-center gap-1 cursor-pointer"
                            >
                              <Edit3 className="w-3 h-3" />
                              <span>تعديل</span>
                            </button>
                            <button
                              type="button"
                              onClick={async () => {
                                const confirmed = await showConfirm(`هل أنت متأكد من حذف عرض الهدية للمنتج (${gift.productName})؟`, { title: 'تنبيه' });
                                if (confirmed) {
                                  onDeleteGift(gift.id);
                                }
                              }}
                              className="px-2 py-1 rounded-lg bg-red-100 text-red-700 dark:bg-red-900/50 dark:text-red-300 font-bold flex items-center gap-1 cursor-pointer"
                            >
                              <Trash2 className="w-3 h-3" />
                              <span>حذف</span>
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Desktop Table View */}
              <div className="overflow-x-auto hidden sm:block">
                <table className="w-full text-right text-xs border-collapse">
                  <thead>
                    <tr className={`border-b text-[11px] font-black whitespace-nowrap ${
                      isDarkMode ? 'bg-slate-800/70 text-slate-200 border-slate-700' : 'bg-slate-100/90 text-slate-700 border-slate-200'
                    }`}>
                      <th className="py-2.5 px-3">المنتج المطلوب شراؤه</th>
                      <th className="py-2.5 px-3">المنتج المقدم كهدية</th>
                      <th className="py-2.5 px-3">الشرط المراد تحقيقه</th>
                      <th className="py-2.5 px-2.5 text-center">نوع الزبون</th>
                      <th className="py-2.5 px-2.5 text-center">الكمية المشروطة</th>
                      <th className="py-2.5 px-2.5 text-center">كمية الهدية (بالقطع)</th>
                      <th className="py-2.5 px-3">تاريخ التنفيذ</th>
                      <th className="py-2.5 px-2.5 text-center">الحالة</th>
                      {isAdmin && (
                        <th
                          className={`py-2.5 px-2.5 text-center sticky left-0 z-10 ${
                            isDarkMode ? 'bg-slate-800' : 'bg-slate-100'
                          }`}
                        >
                          الإجراءات
                        </th>
                      )}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800 font-semibold">
                    {giftPromotions.map((gift) => {
                      const today = new Date().toISOString().split('T')[0];
                      const isManuallyActive = gift.isActive !== false;
                      const isActive = isManuallyActive && (today >= gift.startDate && today <= gift.endDate);
                      const isUpcoming = isManuallyActive && (today < gift.startDate);
                      const isExpired = isManuallyActive && (today > gift.endDate);
                      const isPaused = !isManuallyActive;
                      const giftName = gift.giftProductName || gift.productName;
                      const giftCode = gift.giftProductCode || gift.productCode;

                      return (
                        <tr 
                          key={gift.id} 
                          onClick={() => {
                            if (isAdmin && isEditMode) handleOpenEdit(gift);
                          }}
                          className={`transition-colors ${
                            isAdmin && isEditMode ? 'cursor-pointer ring-1 ring-inset ring-amber-400/60' : ''
                          } ${
                            isDarkMode 
                              ? (isActive ? 'hover:bg-slate-800/75 bg-slate-900/40' : 'bg-slate-950/40 opacity-70') 
                              : (isActive ? 'hover:bg-amber-50/50 bg-white' : 'bg-slate-50 opacity-70')
                          }`}
                        >
                          {/* المنتج المطلوب شراؤه */}
                          <td className="py-2.5 px-3 align-middle">
                            <div className="flex flex-col gap-0.5 min-w-[140px]">
                              <span className="font-black text-slate-900 dark:text-slate-100 text-xs flex items-center gap-1 leading-snug">
                                <Sparkles className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                                <span>{gift.productName}</span>
                              </span>
                              {gift.productCode && (
                                <span className="text-[10px] font-mono tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap">
                                  كود: {gift.productCode}
                                </span>
                              )}
                            </div>
                          </td>

                          {/* المنتج المقدم كهدية */}
                          <td className="py-2.5 px-3 align-middle">
                            <div className="flex flex-col gap-0.5 min-w-[140px]">
                              <span className="font-black text-amber-600 dark:text-amber-400 text-xs flex items-center gap-1 leading-snug">
                                <Gift className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                                <span>{giftName}</span>
                              </span>
                              {giftCode && (
                                <span className="text-[10px] font-mono tabular-nums text-amber-700/80 dark:text-amber-300/80 whitespace-nowrap">
                                  كود: {giftCode}
                                </span>
                              )}
                            </div>
                          </td>

                          {/* الشرط المراد تحقيقه */}
                          <td className="py-2.5 px-3 align-middle font-bold text-amber-700 dark:text-amber-400 whitespace-nowrap">
                            {gift.requirementCondition}
                          </td>

                          {/* نوع الزبون */}
                          <td className="py-2.5 px-2.5 text-center align-middle whitespace-nowrap">
                            <span className={`inline-flex items-center justify-center px-2.5 py-1 rounded-md text-[10.5px] font-black border whitespace-nowrap ${
                              gift.customerType === 'مفرد'
                                ? 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/70 dark:text-blue-300 dark:border-blue-800'
                                : gift.customerType === 'جملة'
                                ? 'bg-purple-50 text-purple-700 border-purple-200 dark:bg-purple-950/70 dark:text-purple-300 dark:border-purple-800'
                                : 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/70 dark:text-emerald-300 dark:border-emerald-800'
                            }`}>
                              {gift.customerType === 'مفرد' ? 'مفرد' : gift.customerType === 'جملة' ? 'جملة' : 'الكل'}
                            </span>
                          </td>

                          {/* الكمية المشروطة */}
                          <td className="py-2.5 px-2.5 text-center align-middle whitespace-nowrap">
                            <div className="inline-flex items-center gap-1 whitespace-nowrap">
                              {isAdmin && (
                                <button
                                  type="button"
                                  onClick={() => handleQuickAdjustConditionQty(gift, -1)}
                                  className="w-6 h-6 rounded-md bg-slate-200 dark:bg-slate-700 text-slate-800 dark:text-white font-black text-xs hover:bg-slate-300 dark:hover:bg-slate-600 transition-colors flex items-center justify-center cursor-pointer shrink-0"
                                  title="إنقاص الكمية المشروطة"
                                >
                                  -
                                </button>
                              )}
                              <span className="inline-flex items-center justify-center px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100 font-black text-[11px] tabular-nums whitespace-nowrap min-w-[72px]">
                                {gift.conditionQuantity} {gift.conditionUnit === 'carton' ? 'كارتون' : 'قطعة'}
                              </span>
                              {isAdmin && (
                                <button
                                  type="button"
                                  onClick={() => handleQuickAdjustConditionQty(gift, 1)}
                                  className="w-6 h-6 rounded-md bg-slate-200 dark:bg-slate-700 text-slate-800 dark:text-white font-black text-xs hover:bg-slate-300 dark:hover:bg-slate-600 transition-colors flex items-center justify-center cursor-pointer shrink-0"
                                  title="زيادة الكمية المشروطة"
                                >
                                  +
                                </button>
                              )}
                            </div>
                          </td>

                          {/* كمية الهدية بالقطع */}
                          <td className="py-2.5 px-2.5 text-center align-middle whitespace-nowrap">
                            <div className="inline-flex items-center gap-1 whitespace-nowrap">
                              {isAdmin && (
                                <button
                                  type="button"
                                  onClick={() => handleQuickAdjustGiftPieces(gift, -1)}
                                  className="w-6 h-6 rounded-md bg-amber-100 dark:bg-amber-900/60 text-amber-900 dark:text-amber-100 font-black text-xs hover:bg-amber-200 dark:hover:bg-amber-800 transition-colors flex items-center justify-center cursor-pointer shrink-0"
                                  title="إنقاص كمية الهدية"
                                >
                                  -
                                </button>
                              )}
                              <span className="inline-flex items-center justify-center gap-1 px-2.5 py-1 rounded-lg bg-amber-500 text-white font-black text-[11px] tabular-nums shadow-xs whitespace-nowrap min-w-[74px]">
                                <Gift className="w-3 h-3 shrink-0" />
                                <span>{gift.giftQuantityPieces} قطعة</span>
                              </span>
                              {isAdmin && (
                                <button
                                  type="button"
                                  onClick={() => handleQuickAdjustGiftPieces(gift, 1)}
                                  className="w-6 h-6 rounded-md bg-amber-100 dark:bg-amber-900/60 text-amber-900 dark:text-amber-100 font-black text-xs hover:bg-amber-200 dark:hover:bg-amber-800 transition-colors flex items-center justify-center cursor-pointer shrink-0"
                                  title="زيادة كمية الهدية"
                                >
                                  +
                                </button>
                              )}
                            </div>
                          </td>

                          {/* التواريخ */}
                          <td className="py-2.5 px-3 align-middle font-mono text-[10.5px] tabular-nums whitespace-nowrap text-slate-600 dark:text-slate-400">
                            <div className="flex items-center gap-1">
                              <span className="font-sans font-bold text-slate-400">من:</span>
                              <span dir="ltr">{gift.startDate}</span>
                            </div>
                            <div className="flex items-center gap-1 mt-0.5">
                              <span className="font-sans font-bold text-slate-400">إلى:</span>
                              <span dir="ltr">{gift.endDate}</span>
                            </div>
                          </td>

                          {/* الحالة */}
                          <td className="py-2.5 px-2.5 text-center align-middle whitespace-nowrap">
                            <button
                              type="button"
                              disabled={!isAdmin}
                              onClick={() => isAdmin && handleToggleStatus(gift)}
                              className={`inline-flex items-center justify-center whitespace-nowrap ${isAdmin ? 'cursor-pointer hover:opacity-85 active:scale-95 transition-all' : 'cursor-default'}`}
                              title={isAdmin ? (isPaused ? "اضغط لتفعيل الهدية (لتصبح نشط وسارٍ)" : "اضغط لتعطيل الهدية") : undefined}
                            >
                              {isPaused && (
                                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[10.5px] font-black bg-rose-50 text-rose-700 dark:bg-rose-950/70 dark:text-rose-300 border border-rose-200 dark:border-rose-800 whitespace-nowrap">
                                  <span>معطل</span>
                                </span>
                              )}
                              {!isPaused && isActive && (
                                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[10.5px] font-black bg-emerald-50 text-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 shadow-2xs whitespace-nowrap">
                                  <Check className="w-3 h-3 shrink-0" />
                                  <span>سارٍ</span>
                                </span>
                              )}
                              {!isPaused && isUpcoming && (
                                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[10.5px] font-black bg-blue-50 text-blue-700 dark:bg-blue-950/70 dark:text-blue-300 border border-blue-200 dark:border-blue-800 whitespace-nowrap">
                                  <Calendar className="w-3 h-3 shrink-0" />
                                  <span>قادم</span>
                                </span>
                              )}
                              {!isPaused && isExpired && (
                                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[10.5px] font-black bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400 border border-slate-200 dark:border-slate-700 whitespace-nowrap">
                                  <span>منتهي</span>
                                </span>
                              )}
                            </button>
                          </td>

                          {/* الإجراءات (أدمن) */}
                          {isAdmin && (
                            <td
                              onClick={(e) => e.stopPropagation()}
                              className={`py-2.5 px-2.5 text-center align-middle whitespace-nowrap sticky left-0 z-10 ${
                                isDarkMode ? 'bg-slate-900' : 'bg-white'
                              }`}
                            >
                              <div className="inline-flex items-center justify-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => handleOpenEdit(gift)}
                                  className="px-2 py-1 rounded-lg bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-200 hover:bg-amber-200 transition-colors inline-flex items-center gap-1 text-[11px] font-black cursor-pointer shrink-0"
                                  title="تعديل عرض الهدية"
                                >
                                  <Edit3 className="w-3.5 h-3.5 shrink-0" />
                                  <span>تعديل</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleToggleStatus(gift)}
                                  className={`w-7 h-7 rounded-lg transition-colors flex items-center justify-center cursor-pointer shrink-0 ${
                                    gift.isActive === false
                                      ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-200 hover:bg-emerald-200'
                                      : 'bg-purple-100 text-purple-800 dark:bg-purple-900/50 dark:text-purple-200 hover:bg-purple-200'
                                  }`}
                                  title={gift.isActive === false ? 'تفعيل الهدية' : 'تعطيل الهدية'}
                                >
                                  {gift.isActive === false ? <Check className="w-3.5 h-3.5" /> : <X className="w-3.5 h-3.5" />}
                                </button>
                                <button
                                  type="button"
                                  onClick={async () => {
                                    const confirmed = await showConfirm(`هل أنت متأكد من حذف عرض الهدية للمنتج (${gift.productName})؟`, { title: 'تنبيه' });
                                    if (confirmed) {
                                      onDeleteGift(gift.id);
                                    }
                                  }}
                                  className="w-7 h-7 rounded-lg bg-red-100 text-red-700 dark:bg-red-900/50 dark:text-red-300 hover:bg-red-200 transition-colors flex items-center justify-center cursor-pointer shrink-0"
                                  title="حذف عرض الهدية"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  ) : null;

  const modalContent = showAddModal ? (
        <div
          onClick={() => setShowAddModal(false)}
          className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-[150] p-4 animate-in fade-in duration-200"
        >
          <div 
            onClick={e => e.stopPropagation()}
            className={`w-full max-w-lg rounded-2xl p-5 sm:p-6 shadow-2xl border text-right space-y-4 max-h-[90vh] overflow-y-auto ${
              isDarkMode ? 'bg-slate-900 border-slate-700 text-white' : 'bg-white border-slate-200 text-slate-900'
            }`}
          >
            <div className="flex items-center justify-between border-b pb-3 border-slate-200 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <div className="p-2 bg-amber-500/20 text-amber-500 rounded-xl">
                  <Gift className="w-5 h-5" />
                </div>
                <h3 className="text-base sm:text-lg font-black text-amber-600 dark:text-amber-400">
                  {editingGift ? 'تعديل عرض الهدية' : 'إضافة عرض هدية ترويجي جديد'}
                </h3>
              </div>
              <button 
                type="button" 
                onClick={() => setShowAddModal(false)}
                className="text-slate-400 hover:text-slate-600 dark:hover:text-white p-1 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {formError && (
              <div className="p-3 bg-red-100 dark:bg-red-900/40 border border-red-300 dark:border-red-700 text-red-700 dark:text-red-300 text-xs font-bold rounded-xl flex items-center gap-2">
                <Info className="w-4 h-4 shrink-0" />
                <span>{formError}</span>
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-3.5 text-xs font-bold">
              {/* 1. Main Purchased Product */}
              <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 space-y-2">
                <label className="block font-black text-amber-700 dark:text-amber-400 text-xs">
                  🛒 المنتج المطلوب شراؤه (المشمول بعرض المبيعات)
                </label>
                <select
                  value={selectedProductCode}
                  onChange={(e) => handleProductSelect(e.target.value)}
                  className={`w-full p-2.5 rounded-xl border text-xs font-bold focus:outline-none focus:ring-2 focus:ring-amber-500 ${
                    isDarkMode ? 'bg-slate-800 border-slate-700 text-white' : 'bg-white border-slate-300 text-slate-900'
                  }`}
                >
                  <option value="">-- اختر المنتج من الكتالوج --</option>
                  {productsList.map((p) => (
                    <option key={p.id} value={p.productCode}>
                      {p.productName} ({p.productCode})
                    </option>
                  ))}
                </select>

                <div className="grid grid-cols-2 gap-2 pt-1">
                  <div>
                    <label className="block mb-1 text-[11px] text-slate-600 dark:text-slate-400">اسم المنتج المشتري</label>
                    <input
                      type="text"
                      value={selectedProductName}
                      onChange={(e) => setSelectedProductName(e.target.value)}
                      placeholder="اسم المنتج..."
                      className={`w-full p-2 rounded-xl border text-xs font-bold focus:outline-none focus:ring-2 focus:ring-amber-500 ${
                        isDarkMode ? 'bg-slate-800 border-slate-700 text-white' : 'bg-white border-slate-300 text-slate-900'
                      }`}
                    />
                  </div>
                  <div>
                    <label className="block mb-1 text-[11px] text-slate-600 dark:text-slate-400">كود المنتج المشتري</label>
                    <input
                      type="text"
                      value={selectedProductCode}
                      onChange={(e) => setSelectedProductCode(e.target.value)}
                      placeholder="كود المنتج..."
                      className={`w-full p-2 rounded-xl border text-xs font-bold focus:outline-none focus:ring-2 focus:ring-amber-500 ${
                        isDarkMode ? 'bg-slate-800 border-slate-700 text-white' : 'bg-white border-slate-300 text-slate-900'
                      }`}
                    />
                  </div>
                </div>
              </div>

              {/* 2. Gift Product Selection */}
              <div className="p-3 rounded-xl border border-amber-300 dark:border-amber-700/60 bg-amber-50/50 dark:bg-amber-950/20 space-y-2">
                <label className="block font-black text-amber-800 dark:text-amber-300 text-xs flex items-center gap-1">
                  <Gift className="w-4 h-4 text-amber-500" />
                  <span>🎁 المنتج المقدم كهدية (يمكن اختياره كمنتج مختلف أو نفس المنتج الأصلي)</span>
                </label>
                <select
                  value={selectedGiftProductCode}
                  onChange={(e) => handleGiftProductSelect(e.target.value)}
                  className={`w-full p-2.5 rounded-xl border text-xs font-bold focus:outline-none focus:ring-2 focus:ring-amber-500 ${
                    isDarkMode ? 'bg-slate-800 border-slate-700 text-white' : 'bg-white border-slate-300 text-slate-900'
                  }`}
                >
                  <option value="">-- اختر المنتج الهدية من الكتالوج --</option>
                  {productsList.map((p) => (
                    <option key={p.id} value={p.productCode}>
                      {p.productName} ({p.productCode})
                    </option>
                  ))}
                </select>

                <div className="grid grid-cols-2 gap-2 pt-1">
                  <div>
                    <label className="block mb-1 text-[11px] text-slate-600 dark:text-slate-400">اسم المنتج الهدية</label>
                    <input
                      type="text"
                      value={selectedGiftProductName}
                      onChange={(e) => setSelectedGiftProductName(e.target.value)}
                      placeholder="اسم المنتج الهدية..."
                      className={`w-full p-2 rounded-xl border text-xs font-bold focus:outline-none focus:ring-2 focus:ring-amber-500 ${
                        isDarkMode ? 'bg-slate-800 border-slate-700 text-white' : 'bg-white border-slate-300 text-slate-900'
                      }`}
                    />
                  </div>
                  <div>
                    <label className="block mb-1 text-[11px] text-slate-600 dark:text-slate-400">كود المنتج الهدية</label>
                    <input
                      type="text"
                      value={selectedGiftProductCode}
                      onChange={(e) => setSelectedGiftProductCode(e.target.value)}
                      placeholder="كود المنتج الهدية..."
                      className={`w-full p-2 rounded-xl border text-xs font-bold focus:outline-none focus:ring-2 focus:ring-amber-500 ${
                        isDarkMode ? 'bg-slate-800 border-slate-700 text-white' : 'bg-white border-slate-300 text-slate-900'
                      }`}
                    />
                  </div>
                </div>
              </div>

              {/* Requirement / Condition */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <div>
                  <label className="block mb-1 text-slate-700 dark:text-slate-300">
                    الكمية المشروطة
                  </label>
                  <input
                    type="number"
                    min="1"
                    value={conditionQuantity}
                    onChange={(e) => handleConditionChange(e.target.value, conditionUnit, giftQuantityPieces)}
                    className={`w-full p-2 rounded-xl border text-xs font-bold focus:outline-none focus:ring-2 focus:ring-amber-500 ${
                      isDarkMode ? 'bg-slate-800 border-slate-700 text-white' : 'bg-slate-50 border-slate-300 text-slate-900'
                    }`}
                  />
                </div>

                <div>
                  <label className="block mb-1 text-slate-700 dark:text-slate-300">
                    الوحدة (قطعة / كارتون)
                  </label>
                  <select
                    value={conditionUnit}
                    onChange={(e) => handleConditionChange(conditionQuantity, e.target.value as 'piece' | 'carton', giftQuantityPieces)}
                    className={`w-full p-2 rounded-xl border text-xs font-bold focus:outline-none focus:ring-2 focus:ring-amber-500 ${
                      isDarkMode ? 'bg-slate-800 border-slate-700 text-white' : 'bg-slate-50 border-slate-300 text-slate-900'
                    }`}
                  >
                    <option value="piece">قطعة (Piece)</option>
                    <option value="carton">كارتون (Carton)</option>
                  </select>
                </div>

                <div>
                  <label className="block mb-1 text-slate-700 dark:text-slate-300">
                    كمية الهدية (بالقطع)
                  </label>
                  <input
                    type="number"
                    min="1"
                    value={giftQuantityPieces}
                    onChange={(e) => handleConditionChange(conditionQuantity, conditionUnit, e.target.value)}
                    className={`w-full p-2 rounded-xl border text-xs font-black text-amber-600 focus:outline-none focus:ring-2 focus:ring-amber-500 ${
                      isDarkMode ? 'bg-slate-800 border-slate-700' : 'bg-slate-50 border-slate-300'
                    }`}
                  />
                </div>
              </div>

              {/* Customer Type Condition: مفرد / جملة / الكل */}
              <div>
                <label className="block mb-1 text-slate-700 dark:text-slate-300">
                  نوع الزبون المشمول بالهدية (مفرد / جملة / الكل)
                </label>
                <div className="grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() => setCustomerTypeCondition('الكل')}
                    className={`py-2 px-2.5 rounded-xl border text-xs font-black transition-all cursor-pointer ${
                      customerTypeCondition === 'الكل'
                        ? 'bg-emerald-600 text-white border-emerald-600 shadow-sm'
                        : isDarkMode ? 'bg-slate-800 text-slate-300 border-slate-700 hover:bg-slate-700' : 'bg-slate-100 text-slate-700 border-slate-300 hover:bg-slate-200'
                    }`}
                  >
                    الكل (مفرد وجملة)
                  </button>
                  <button
                    type="button"
                    onClick={() => setCustomerTypeCondition('مفرد')}
                    className={`py-2 px-2.5 rounded-xl border text-xs font-black transition-all cursor-pointer ${
                      customerTypeCondition === 'مفرد'
                        ? 'bg-blue-600 text-white border-blue-600 shadow-sm'
                        : isDarkMode ? 'bg-slate-800 text-slate-300 border-slate-700 hover:bg-slate-700' : 'bg-slate-100 text-slate-700 border-slate-300 hover:bg-slate-200'
                    }`}
                  >
                    مفرد فقط
                  </button>
                  <button
                    type="button"
                    onClick={() => setCustomerTypeCondition('جملة')}
                    className={`py-2 px-2.5 rounded-xl border text-xs font-black transition-all cursor-pointer ${
                      customerTypeCondition === 'جملة'
                        ? 'bg-purple-600 text-white border-purple-600 shadow-sm'
                        : isDarkMode ? 'bg-slate-800 text-slate-300 border-slate-700 hover:bg-slate-700' : 'bg-slate-100 text-slate-700 border-slate-300 hover:bg-slate-200'
                    }`}
                  >
                    جملة فقط
                  </button>
                </div>
              </div>

              {/* Requirement Condition Text */}
              <div>
                <label className="block mb-1 text-slate-700 dark:text-slate-300">
                  صيغة الشرط التوضيحي (الشرط المراد تحقيقه)
                </label>
                <input
                  type="text"
                  value={requirementCondition}
                  onChange={(e) => setRequirementCondition(e.target.value)}
                  placeholder="مثال: كل 15 قطعة هدية 1 قطعة أو كل 1 كارتون هدية 2 قطعة"
                  className={`w-full p-2 rounded-xl border text-xs font-bold focus:outline-none focus:ring-2 focus:ring-amber-500 ${
                    isDarkMode ? 'bg-slate-800 border-slate-700 text-white' : 'bg-slate-50 border-slate-300 text-slate-900'
                  }`}
                />
              </div>

              {/* Dates */}
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block mb-1 text-slate-700 dark:text-slate-300 flex items-center gap-1">
                    <Calendar className="w-3.5 h-3.5" />
                    <span>تاريخ بدء التنفيذ</span>
                  </label>
                  <input
                    type="date"
                    value={startDate}
                    onChange={(e) => setStartDate(e.target.value)}
                    className={`w-full p-2 rounded-xl border text-xs font-mono font-bold focus:outline-none focus:ring-2 focus:ring-amber-500 ${
                      isDarkMode ? 'bg-slate-800 border-slate-700 text-white' : 'bg-slate-50 border-slate-300 text-slate-900'
                    }`}
                  />
                </div>

                <div>
                  <label className="block mb-1 text-slate-700 dark:text-slate-300 flex items-center gap-1">
                    <Calendar className="w-3.5 h-3.5" />
                    <span>تاريخ انتهاء التنفيذ</span>
                  </label>
                  <input
                    type="date"
                    value={endDate}
                    onChange={(e) => setEndDate(e.target.value)}
                    className={`w-full p-2 rounded-xl border text-xs font-mono font-bold focus:outline-none focus:ring-2 focus:ring-amber-500 ${
                      isDarkMode ? 'bg-slate-800 border-slate-700 text-white' : 'bg-slate-50 border-slate-300 text-slate-900'
                    }`}
                  />
                </div>
              </div>

              {/* Optional Notes */}
              <div>
                <label className="block mb-1 text-slate-700 dark:text-slate-300">ملاحظات العرض (اختياري)</label>
                <input
                  type="text"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="ملاحظات توضيحية..."
                  className={`w-full p-2 rounded-xl border text-xs font-bold focus:outline-none focus:ring-2 focus:ring-amber-500 ${
                    isDarkMode ? 'bg-slate-800 border-slate-700 text-white' : 'bg-slate-50 border-slate-300 text-slate-900'
                  }`}
                />
              </div>

              {/* Buttons */}
              <div className="flex gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setShowAddModal(false)}
                  className={`flex-1 py-2.5 rounded-xl font-bold ${
                    isDarkMode ? 'bg-slate-800 hover:bg-slate-700 text-slate-300' : 'bg-slate-200 hover:bg-slate-300 text-slate-700'
                  }`}
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  className="flex-1 py-2.5 rounded-xl font-black bg-amber-600 hover:bg-amber-500 text-white shadow-lg transition-all active:scale-95 flex items-center justify-center gap-1.5"
                >
                  <Check className="w-4 h-4" />
                  <span>{editingGift ? 'حفظ التعديلات' : 'إضافة العرض الآن'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
  ) : null;

  const discountModalContent = showDiscountModal && isAdmin ? (
    <div
      onClick={() => setShowDiscountModal(false)}
      className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-[150] p-4 animate-in fade-in duration-200"
    >
      <div
        onClick={e => e.stopPropagation()}
        className={`w-full max-w-md rounded-2xl p-5 sm:p-6 shadow-2xl border text-right space-y-4 max-h-[90vh] overflow-y-auto ${
          isDarkMode ? 'bg-slate-900 border-slate-700 text-white' : 'bg-white border-slate-200 text-slate-900'
        }`}
      >
        <div className="flex items-center justify-between border-b pb-3 border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-2">
            <div className={`p-2 rounded-xl ${
              discCustomerType === 'جملة' ? 'bg-purple-500/20 text-purple-500' : 'bg-emerald-500/20 text-emerald-500'
            }`}>
              <Percent className="w-5 h-5" />
            </div>
            <h3 className={`text-base sm:text-lg font-black ${
              discCustomerType === 'جملة' ? 'text-purple-600 dark:text-purple-400' : 'text-emerald-600 dark:text-emerald-400'
            }`}>
              {editingDiscount ? 'تعديل عرض التخفيض (%)' : 'إضافة عرض تخفيض سعر (%)'}
            </h3>
          </div>
          <button
            type="button"
            onClick={() => setShowDiscountModal(false)}
            className="text-slate-400 hover:text-slate-600 dark:hover:text-white p-1 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {discFormError && (
          <div className="p-3 bg-red-100 dark:bg-red-900/40 border border-red-300 dark:border-red-700 text-red-700 dark:text-red-300 text-xs font-bold rounded-xl flex items-center gap-2">
            <Info className="w-4 h-4 shrink-0" />
            <span>{discFormError}</span>
          </div>
        )}

        <form onSubmit={handleSubmitDiscount} className="space-y-3.5 text-xs font-bold">
          {/* Customer Type Selector: مفرد فقط / جملة فقط */}
          <div>
            <label className="block mb-1 text-slate-700 dark:text-slate-300">
              نوع الفاتورة المشمولة بالعرض (محددة من قبل الأدمن فقط)
            </label>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setDiscCustomerType('مفرد')}
                className={`py-2 px-3 rounded-xl border text-xs font-black transition-all cursor-pointer ${
                  discCustomerType === 'مفرد'
                    ? 'bg-blue-600 text-white border-blue-600 shadow-sm'
                    : isDarkMode ? 'bg-slate-800 text-slate-300 border-slate-700 hover:bg-slate-700' : 'bg-slate-100 text-slate-700 border-slate-300 hover:bg-slate-200'
                }`}
              >
                مفرد فقط
              </button>
              <button
                type="button"
                onClick={() => setDiscCustomerType('جملة')}
                className={`py-2 px-3 rounded-xl border text-xs font-black transition-all cursor-pointer ${
                  discCustomerType === 'جملة'
                    ? 'bg-purple-600 text-white border-purple-600 shadow-sm'
                    : isDarkMode ? 'bg-slate-800 text-slate-300 border-slate-700 hover:bg-slate-700' : 'bg-slate-100 text-slate-700 border-slate-300 hover:bg-slate-200'
                }`}
              >
                جملة فقط
              </button>
            </div>
          </div>

          <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 space-y-2">
            <label className="block font-black text-emerald-700 dark:text-emerald-400 text-xs">
              اختيار المنتج من القائمة (أو إدخال الكود مباشرة)
            </label>
            <select
              value={discProductCode}
              onChange={(e) => handleDiscProductSelect(e.target.value)}
              className={`w-full p-2.5 rounded-xl border text-xs font-bold focus:outline-none focus:ring-2 focus:ring-emerald-500 ${
                isDarkMode ? 'bg-slate-800 border-slate-700 text-white' : 'bg-white border-slate-300 text-slate-900'
              }`}
            >
              <option value="">-- اختر المنتج من الكتالوج --</option>
              {productsList.map((p) => (
                <option key={p.id} value={p.productCode}>
                  {p.productName} ({p.productCode})
                </option>
              ))}
            </select>

            <div className="grid grid-cols-2 gap-2 pt-1">
              <div>
                <label className="block mb-1 text-[11px] text-slate-600 dark:text-slate-400">كود المنتج</label>
                <input
                  type="text"
                  value={discProductCode}
                  onChange={(e) => setDiscProductCode(e.target.value)}
                  placeholder="مثال: 30010664"
                  className={`w-full p-2 rounded-xl border text-xs font-mono font-bold focus:outline-none focus:ring-2 focus:ring-emerald-500 ${
                    isDarkMode ? 'bg-slate-800 border-slate-700 text-white' : 'bg-white border-slate-300 text-slate-900'
                  }`}
                />
              </div>
              <div>
                <label className="block mb-1 text-[11px] text-slate-600 dark:text-slate-400">اسم المنتج</label>
                <input
                  type="text"
                  value={discProductName}
                  onChange={(e) => setDiscProductName(e.target.value)}
                  placeholder="اسم المنتج..."
                  className={`w-full p-2 rounded-xl border text-xs font-bold focus:outline-none focus:ring-2 focus:ring-emerald-500 ${
                    isDarkMode ? 'bg-slate-800 border-slate-700 text-white' : 'bg-white border-slate-300 text-slate-900'
                  }`}
                />
              </div>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2">
            <div>
              <label className="block mb-1 text-slate-700 dark:text-slate-300">من (قطعة)</label>
              <input
                type="number"
                min="1"
                value={discMinQty}
                onChange={(e) => setDiscMinQty(e.target.value)}
                className={`w-full p-2 rounded-xl border text-xs font-black text-center focus:outline-none focus:ring-2 focus:ring-emerald-500 ${
                  isDarkMode ? 'bg-slate-800 border-slate-700 text-white' : 'bg-slate-50 border-slate-300 text-slate-900'
                }`}
              />
            </div>

            <div>
              <label className="block mb-1 text-slate-700 dark:text-slate-300">إلى (قطعة)</label>
              <input
                type="number"
                min="1"
                value={discMaxQty}
                onChange={(e) => setDiscMaxQty(e.target.value)}
                className={`w-full p-2 rounded-xl border text-xs font-black text-center focus:outline-none focus:ring-2 focus:ring-emerald-500 ${
                  isDarkMode ? 'bg-slate-800 border-slate-700 text-white' : 'bg-slate-50 border-slate-300 text-slate-900'
                }`}
              />
            </div>

            <div>
              <label className="block mb-1 text-slate-700 dark:text-slate-300">نسبة التخفيض %</label>
              <input
                type="number"
                step="0.1"
                min="0.1"
                max="99"
                value={discPercent}
                onChange={(e) => setDiscPercent(e.target.value)}
                className={`w-full p-2 rounded-xl border text-xs font-black text-center text-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-500 ${
                  isDarkMode ? 'bg-slate-800 border-slate-700' : 'bg-slate-50 border-slate-300'
                }`}
              />
            </div>
          </div>

          {/* Start & End Dates */}
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block mb-1 text-slate-700 dark:text-slate-300 flex items-center gap-1">
                <Calendar className="w-3.5 h-3.5" />
                <span>تاريخ بداية العرض</span>
              </label>
              <input
                type="date"
                value={discStartDate}
                onChange={(e) => setDiscStartDate(e.target.value)}
                className={`w-full p-2 rounded-xl border text-xs font-mono font-bold focus:outline-none focus:ring-2 focus:ring-emerald-500 ${
                  isDarkMode ? 'bg-slate-800 border-slate-700 text-white' : 'bg-slate-50 border-slate-300 text-slate-900'
                }`}
              />
            </div>

            <div>
              <label className="block mb-1 text-slate-700 dark:text-slate-300 flex items-center gap-1">
                <Calendar className="w-3.5 h-3.5" />
                <span>تاريخ نهاية العرض</span>
              </label>
              <input
                type="date"
                value={discEndDate}
                onChange={(e) => setDiscEndDate(e.target.value)}
                className={`w-full p-2 rounded-xl border text-xs font-mono font-bold focus:outline-none focus:ring-2 focus:ring-emerald-500 ${
                  isDarkMode ? 'bg-slate-800 border-slate-700 text-white' : 'bg-slate-50 border-slate-300 text-slate-900'
                }`}
              />
            </div>
          </div>

          <div className={`p-2.5 rounded-xl border text-[11px] font-black text-center ${
            discCustomerType === 'جملة'
              ? 'bg-purple-50/70 dark:bg-purple-950/30 border-purple-200 dark:border-purple-800 text-purple-900 dark:text-purple-200'
              : 'bg-blue-50/70 dark:bg-blue-950/30 border-blue-200 dark:border-blue-800 text-blue-900 dark:text-blue-200'
          }`}>
            {discCustomerType === 'جملة'
              ? 'النوع: جملة فقط (يُطبّق التخفيض على سعر القطعة الواحدة في فواتير الجملة فقط)'
              : 'النوع: مفرد فقط (يُطبّق التخفيض على سعر القطعة الواحدة في فواتير المفرد فقط)'}
          </div>

          <div>
            <label className="block mb-1 text-slate-700 dark:text-slate-300">ملاحظات (اختياري)</label>
            <input
              type="text"
              value={discNotes}
              onChange={(e) => setDiscNotes(e.target.value)}
              placeholder="ملاحظات إضافية..."
              className={`w-full p-2 rounded-xl border text-xs font-bold focus:outline-none focus:ring-2 focus:ring-emerald-500 ${
                isDarkMode ? 'bg-slate-800 border-slate-700 text-white' : 'bg-slate-50 border-slate-300 text-slate-900'
              }`}
            />
          </div>

          <div className="flex gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setShowDiscountModal(false)}
              className={`flex-1 py-2.5 rounded-xl font-bold ${
                isDarkMode ? 'bg-slate-800 hover:bg-slate-700 text-slate-300' : 'bg-slate-200 hover:bg-slate-300 text-slate-700'
              }`}
            >
              إلغاء
            </button>
            <button
              type="submit"
              className={`flex-1 py-2.5 rounded-xl font-black text-white shadow-lg transition-all active:scale-95 flex items-center justify-center gap-1.5 ${
                discCustomerType === 'جملة' ? 'bg-purple-600 hover:bg-purple-500' : 'bg-emerald-600 hover:bg-emerald-500'
              }`}
            >
              <Check className="w-4 h-4" />
              <span>{editingDiscount ? 'حفظ التعديلات' : 'إضافة التخفيض'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  ) : null;

  if (splitHeaderMode) {
    return (
      <>
        <div
          className={`${isRepCompactSplit ? 'col-span-1 rounded-xl sm:rounded-2xl' : 'col-span-2 lg:col-span-1 rounded-2xl'} w-full h-full border shadow-sm overflow-hidden transition-all duration-300 ${
            isDarkMode
              ? 'bg-slate-900 border-amber-700/40'
              : 'bg-white border-amber-300'
          }`}
        >
          {headerBanner}
        </div>
        {collapsibleBody && (
          <div
            className={`order-last col-span-full w-full rounded-2xl border shadow-lg overflow-hidden transition-all duration-300 ${
              isDarkMode
                ? 'bg-slate-900 border-amber-600/30 shadow-amber-950/20'
                : 'bg-white border-amber-300 shadow-amber-500/10'
            }`}
          >
            {collapsibleBody}
          </div>
        )}
        {modalContent}
        {discountModalContent}
      </>
    );
  }

  return (
    <div className={`w-full rounded-2xl border shadow-lg overflow-hidden transition-all duration-300 ${
      isDarkMode 
        ? 'bg-slate-900 border-amber-600/30 shadow-amber-950/20' 
        : 'bg-white border-amber-300 shadow-amber-500/10'
    }`}>
      {headerBanner}
      {collapsibleBody}
      {modalContent}
      {discountModalContent}
    </div>
  );
};
