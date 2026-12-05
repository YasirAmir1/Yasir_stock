import { DiscountPromotion, ProductItem, SalesEntry } from '../types';
import { parseArabicNumber } from './numberUtils';

export const DEFAULT_RETAIL_DISCOUNT_PROMOTIONS: DiscountPromotion[] = [
  // 30010664
  { id: 'disc_seed_30010664_80_119', productCode: '30010664', productName: '', minQuantity: 80, maxQuantity: 119, discountPercent: 2, customerType: 'مفرد', isActive: true },
  { id: 'disc_seed_30010664_120_199', productCode: '30010664', productName: '', minQuantity: 120, maxQuantity: 199, discountPercent: 4, customerType: 'مفرد', isActive: true },
  { id: 'disc_seed_30010664_200_500', productCode: '30010664', productName: '', minQuantity: 200, maxQuantity: 500, discountPercent: 5, customerType: 'مفرد', isActive: true },

  // 30003574
  { id: 'disc_seed_30003574_72_95', productCode: '30003574', productName: '', minQuantity: 72, maxQuantity: 95, discountPercent: 2, customerType: 'مفرد', isActive: true },
  { id: 'disc_seed_30003574_96_143', productCode: '30003574', productName: '', minQuantity: 96, maxQuantity: 143, discountPercent: 4, customerType: 'مفرد', isActive: true },
  { id: 'disc_seed_30003574_144_500', productCode: '30003574', productName: '', minQuantity: 144, maxQuantity: 500, discountPercent: 5, customerType: 'مفرد', isActive: true },

  // 30016335
  { id: 'disc_seed_30016335_24_47', productCode: '30016335', productName: '', minQuantity: 24, maxQuantity: 47, discountPercent: 2, customerType: 'مفرد', isActive: true },
  { id: 'disc_seed_30016335_48_95', productCode: '30016335', productName: '', minQuantity: 48, maxQuantity: 95, discountPercent: 4, customerType: 'مفرد', isActive: true },
  { id: 'disc_seed_30016335_96_500', productCode: '30016335', productName: '', minQuantity: 96, maxQuantity: 500, discountPercent: 5, customerType: 'مفرد', isActive: true },

  // 30007864
  { id: 'disc_seed_30007864_36_53', productCode: '30007864', productName: '', minQuantity: 36, maxQuantity: 53, discountPercent: 2, customerType: 'مفرد', isActive: true },
  { id: 'disc_seed_30007864_54_89', productCode: '30007864', productName: '', minQuantity: 54, maxQuantity: 89, discountPercent: 4, customerType: 'مفرد', isActive: true },
  { id: 'disc_seed_30007864_90_500', productCode: '30007864', productName: '', minQuantity: 90, maxQuantity: 500, discountPercent: 5, customerType: 'مفرد', isActive: true },

  // 30016846
  { id: 'disc_seed_30016846_15_29', productCode: '30016846', productName: '', minQuantity: 15, maxQuantity: 29, discountPercent: 2, customerType: 'مفرد', isActive: true },
  { id: 'disc_seed_30016846_30_59', productCode: '30016846', productName: '', minQuantity: 30, maxQuantity: 59, discountPercent: 4, customerType: 'مفرد', isActive: true },
  { id: 'disc_seed_30016846_60_500', productCode: '30016846', productName: '', minQuantity: 60, maxQuantity: 500, discountPercent: 5, customerType: 'مفرد', isActive: true },

  // 30008029
  { id: 'disc_seed_30008029_8_11', productCode: '30008029', productName: '', minQuantity: 8, maxQuantity: 11, discountPercent: 2, customerType: 'مفرد', isActive: true },
  { id: 'disc_seed_30008029_12_19', productCode: '30008029', productName: '', minQuantity: 12, maxQuantity: 19, discountPercent: 4, customerType: 'مفرد', isActive: true },
  { id: 'disc_seed_30008029_20_500', productCode: '30008029', productName: '', minQuantity: 20, maxQuantity: 500, discountPercent: 5, customerType: 'مفرد', isActive: true },
];

export const DEFAULT_WHOLESALE_DISCOUNT_PROMOTIONS: DiscountPromotion[] = [
  // 30010664
  { id: 'disc_ws_seed_30010664_480_639', productCode: '30010664', productName: '', minQuantity: 480, maxQuantity: 639, discountPercent: 2, customerType: 'جملة', isActive: true },
  { id: 'disc_ws_seed_30010664_640_779', productCode: '30010664', productName: '', minQuantity: 640, maxQuantity: 779, discountPercent: 4, customerType: 'جملة', isActive: true },
  { id: 'disc_ws_seed_30010664_800_1000', productCode: '30010664', productName: '', minQuantity: 800, maxQuantity: 1000, discountPercent: 5, customerType: 'جملة', isActive: true },

  // 30003574
  { id: 'disc_ws_seed_30003574_192_287', productCode: '30003574', productName: '', minQuantity: 192, maxQuantity: 287, discountPercent: 2, customerType: 'جملة', isActive: true },
  { id: 'disc_ws_seed_30003574_288_407', productCode: '30003574', productName: '', minQuantity: 288, maxQuantity: 407, discountPercent: 4, customerType: 'جملة', isActive: true },
  { id: 'disc_ws_seed_30003574_408_1000', productCode: '30003574', productName: '', minQuantity: 408, maxQuantity: 1000, discountPercent: 5, customerType: 'جملة', isActive: true },

  // 30016335
  { id: 'disc_ws_seed_30016335_96_143', productCode: '30016335', productName: '', minQuantity: 96, maxQuantity: 143, discountPercent: 2, customerType: 'جملة', isActive: true },
  { id: 'disc_ws_seed_30016335_144_239', productCode: '30016335', productName: '', minQuantity: 144, maxQuantity: 239, discountPercent: 4, customerType: 'جملة', isActive: true },
  { id: 'disc_ws_seed_30016335_240_1000', productCode: '30016335', productName: '', minQuantity: 240, maxQuantity: 1000, discountPercent: 5, customerType: 'جملة', isActive: true },

  // 30007864
  { id: 'disc_ws_seed_30007864_270_359', productCode: '30007864', productName: '', minQuantity: 270, maxQuantity: 359, discountPercent: 2, customerType: 'جملة', isActive: true },
  { id: 'disc_ws_seed_30007864_360_449', productCode: '30007864', productName: '', minQuantity: 360, maxQuantity: 449, discountPercent: 4, customerType: 'جملة', isActive: true },
  { id: 'disc_ws_seed_30007864_450_1000', productCode: '30007864', productName: '', minQuantity: 450, maxQuantity: 1000, discountPercent: 5, customerType: 'جملة', isActive: true },

  // 30016846
  { id: 'disc_ws_seed_30016846_75_149', productCode: '30016846', productName: '', minQuantity: 75, maxQuantity: 149, discountPercent: 2, customerType: 'جملة', isActive: true },
  { id: 'disc_ws_seed_30016846_150_224', productCode: '30016846', productName: '', minQuantity: 150, maxQuantity: 224, discountPercent: 4, customerType: 'جملة', isActive: true },
  { id: 'disc_ws_seed_30016846_225_1000', productCode: '30016846', productName: '', minQuantity: 225, maxQuantity: 1000, discountPercent: 5, customerType: 'جملة', isActive: true },

  // 30008029
  { id: 'disc_ws_seed_30008029_32_47', productCode: '30008029', productName: '', minQuantity: 32, maxQuantity: 47, discountPercent: 2, customerType: 'جملة', isActive: true },
  { id: 'disc_ws_seed_30008029_48_59', productCode: '30008029', productName: '', minQuantity: 48, maxQuantity: 59, discountPercent: 4, customerType: 'جملة', isActive: true },
  { id: 'disc_ws_seed_30008029_60_1000', productCode: '30008029', productName: '', minQuantity: 60, maxQuantity: 1000, discountPercent: 5, customerType: 'جملة', isActive: true },
];

export const DEFAULT_ALL_DISCOUNT_PROMOTIONS: DiscountPromotion[] = [
  ...DEFAULT_RETAIL_DISCOUNT_PROMOTIONS,
  ...DEFAULT_WHOLESALE_DISCOUNT_PROMOTIONS,
];

const normCode = (val?: string | number | null): string => {
  if (val === null || val === undefined) return '';
  return String(val).trim().replace(/\.0+$/, '').toLowerCase();
};

const normName = (val?: string | null): string => {
  if (!val) return '';
  return String(val)
    .trim()
    .toLowerCase()
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/[يى]/g, 'ي')
    .replace(/\s+/g, ' ');
};

export const isRetailPriceMode = (priceMode?: string | null, customerType?: string | null): boolean => {
  if (priceMode === 'wholesale' || priceMode === 'جملة') return false;
  if (customerType === 'جملة') return false;
  return true;
};

export const DISCOUNT_CODE_DISPLAY_ORDER: string[] = [
  '30010664',
  '30003574',
  '30016335',
  '30007864',
  '30016846',
  '30008029',
];

export const getBaghdadDateYMD = (): string => {
  try {
    return new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Baghdad' });
  } catch {
    return new Date().toISOString().split('T')[0];
  }
};

export const getDiscountEndDec29YMD = (referenceYmd?: string): string => {
  const today = (referenceYmd || getBaghdadDateYMD()).trim();
  const year = Number(today.slice(0, 4)) || new Date().getFullYear();
  const dec29 = `${year}-12-29`;
  return today <= dec29 ? dec29 : `${year + 1}-12-29`;
};

export const isDiscountDateActive = (
  promo: Pick<DiscountPromotion, 'startDate' | 'endDate'>,
  checkDateStr?: string
): boolean => {
  const dateToCheck = (checkDateStr || getBaghdadDateYMD()).trim();
  if (promo.startDate && dateToCheck < promo.startDate.trim()) return false;
  if (promo.endDate && dateToCheck > promo.endDate.trim()) return false;
  return true;
};

/**
 * Returns active discount tiers matching the given product AND invoice priceMode ('retail' | 'wholesale')
 * within the promotion's configured date window (startDate .. endDate).
 * Strictly isolates 'مفرد' to retail mode and 'جملة' to wholesale mode.
 */
export const getProductDiscountTiers = (
  promotions: DiscountPromotion[] | undefined | null,
  productCode?: string,
  productName?: string,
  priceMode: 'retail' | 'wholesale' | string = 'retail',
  dateStr?: string
): DiscountPromotion[] => {
  if (!Array.isArray(promotions) || promotions.length === 0) return [];

  const targetCustomerType: 'مفرد' | 'جملة' = isRetailPriceMode(priceMode) ? 'مفرد' : 'جملة';
  const targetCode = normCode(productCode);
  const targetName = normName(productName);

  return promotions
    .filter((promo) => {
      if (promo.isActive === false) return false;
      const promoType = promo.customerType || 'مفرد';
      if (promoType !== targetCustomerType) return false;
      if (!isDiscountDateActive(promo, dateStr)) return false;

      const pCode = normCode(promo.productCode);
      const pName = normName(promo.productName);

      if (targetCode && pCode) {
        return targetCode === pCode;
      }
      if (targetName && pName) {
        return targetName === pName;
      }
      return false;
    })
    .sort((a, b) => (Number(a.minQuantity) || 0) - (Number(b.minQuantity) || 0));
};

/**
 * Finds the matching discount tier for a product, piece quantity, and priceMode ('retail' | 'wholesale').
 */
export const findMatchingDiscountPromotion = (
  promotions: DiscountPromotion[] | undefined | null,
  productCode?: string,
  productName?: string,
  totalPieces: number = 0,
  priceMode: 'retail' | 'wholesale' | string = 'retail',
  dateStr?: string
): DiscountPromotion | null => {
  if (totalPieces <= 0) return null;
  const tiers = getProductDiscountTiers(promotions, productCode, productName, priceMode, dateStr);
  if (tiers.length === 0) return null;

  const matching = tiers.filter((tier) => {
    const minQ = Number(tier.minQuantity) || 0;
    const maxQ = Number(tier.maxQuantity) || 0;
    return totalPieces >= minQ && (maxQ <= 0 || totalPieces <= maxQ);
  });

  if (matching.length === 0) return null;
  return matching.reduce((best, cur) =>
    (Number(cur.discountPercent) || 0) > (Number(best.discountPercent) || 0) ? cur : best
  );
};

export const calculateDiscountedPiecePrice = (
  basePrice: number,
  discountPercent: number = 0
): number => {
  const safeBase = Number(basePrice) || 0;
  const safePct = Number(discountPercent) || 0;
  if (safeBase <= 0 || safePct <= 0) return safeBase;
  const discounted = safeBase * (1 - safePct / 100);
  return Math.max(0, Number(discounted.toFixed(2)));
};

export interface EffectivePriceInfo {
  baseUnitPrice: number;
  effectiveUnitPrice: number;
  discountPercent: number;
  isWholesale: boolean;
}

/**
 * Resolves the effective unit price for a saved or draft sales entry.
 * Honors saved discount snapshots (discountedUnitPrice / discountPercent) for both retail and wholesale entries.
 */
export const getEffectiveEntryPriceInfo = (
  entry: Partial<SalesEntry> & { productName: string; isGift?: boolean; priceMode?: 'retail' | 'wholesale'; customerType?: string },
  prod?: Pick<ProductItem, 'retailPrice' | 'wholesalePrice'> | null,
  fallbackPriceMode?: 'retail' | 'wholesale'
): EffectivePriceInfo => {
  const isWholesale = !isRetailPriceMode(entry.priceMode || fallbackPriceMode, entry.customerType);

  if (entry.isGift) {
    return { baseUnitPrice: 0, effectiveUnitPrice: 0, discountPercent: 0, isWholesale };
  }

  let baseUnitPrice = 0;
  if (prod) {
    const ws = typeof prod.wholesalePrice === 'string' ? parseArabicNumber(prod.wholesalePrice) : Number(prod.wholesalePrice) || 0;
    const rt = typeof prod.retailPrice === 'string' ? parseArabicNumber(prod.retailPrice) : Number(prod.retailPrice) || 0;
    baseUnitPrice = isWholesale ? (ws > 0 ? ws : rt) : (rt > 0 ? rt : ws);
  } else if (entry.originalUnitPrice && Number(entry.originalUnitPrice) > 0) {
    baseUnitPrice = Number(entry.originalUnitPrice);
  }

  const pct = Number(entry.discountPercent) || 0;
  if (pct > 0) {
    const discounted =
      entry.discountedUnitPrice !== undefined &&
      entry.discountedUnitPrice !== null &&
      Number(entry.discountedUnitPrice) > 0
        ? Number(entry.discountedUnitPrice)
        : calculateDiscountedPiecePrice(baseUnitPrice, pct);
    return {
      baseUnitPrice: entry.originalUnitPrice && Number(entry.originalUnitPrice) > 0 ? Number(entry.originalUnitPrice) : baseUnitPrice,
      effectiveUnitPrice: discounted,
      discountPercent: pct,
      isWholesale,
    };
  }

  return {
    baseUnitPrice,
    effectiveUnitPrice: baseUnitPrice,
    discountPercent: 0,
    isWholesale,
  };
};

export const getEffectiveEntryUnitPrice = (
  entry: Partial<SalesEntry> & { productName: string; isGift?: boolean; priceMode?: 'retail' | 'wholesale'; customerType?: string },
  prod?: Pick<ProductItem, 'retailPrice' | 'wholesalePrice'> | null,
  fallbackPriceMode?: 'retail' | 'wholesale'
): number => {
  return getEffectiveEntryPriceInfo(entry, prod, fallbackPriceMode).effectiveUnitPrice;
};
