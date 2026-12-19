import React, { useState, useMemo, useRef, useEffect } from 'react';
import { doc, setDoc } from 'firebase/firestore';
import {
  Camera,
  ImagePlus,
  Loader2,
  MapPin,
  CalendarX2,
  Save,
  Store,
  Trash2,
  X,
  AlertTriangle,
  Barcode,
  Package,
  Check,
  ChevronDown,
  Hash,
} from 'lucide-react';
import { db } from '../lib/firebase';
import { cleanFirestoreData } from '../lib/firestoreUtils';
import { uploadNewCustomerMediaToStorage } from '../lib/supabaseService';
import { ExpiredProductRequest, RouteItem, UserAccount } from '../types';
import { useSales } from '../context/SalesContext';
import { parseArabicDigits } from '../utils/numberUtils';

interface ExpiredProductRequestModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentUser: UserAccount | null;
  effectiveDelegateCode?: string;
  routes: RouteItem[];
  isDarkMode: boolean;
  onSuccess?: (record: ExpiredProductRequest) => void;
}

interface SuggestedProductOption {
  name: string;
  code: string;
  categoryName: string;
}

const compressImageFile = (
  file: File
): Promise<{ dataUrl: string; blob: Blob }> => {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (ev) => {
      const img = new Image();
      img.onload = () => {
        const maxDim = 700;
        let width = img.width;
        let height = img.height;

        if (width > height && width > maxDim) {
          height = Math.round((height * maxDim) / width);
          width = maxDim;
        } else if (height >= width && height > maxDim) {
          width = Math.round((width * maxDim) / height);
          height = maxDim;
        }

        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          const fallbackUrl = ev.target?.result as string;
          resolve({ dataUrl: fallbackUrl, blob: file });
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.65);
        canvas.toBlob(
          (b) => {
            resolve({ dataUrl, blob: b || file });
          },
          'image/jpeg',
          0.65
        );
      };
      img.onerror = () => reject(new Error('تعذر تحميل الصورة'));
      img.src = ev.target?.result as string;
    };
    reader.onerror = () => reject(new Error('تعذر قراءة ملف الصورة'));
    reader.readAsDataURL(file);
  });
};

const normalizeStr = (val?: string | null): string =>
  String(val || '')
    .trim()
    .toLowerCase()
    .replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d).toString())
    .replace(/[۰-۹]/g, (d) => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d).toString())
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/[يىی]/g, 'ي')
    .replace(/[كک]/g, 'ك')
    .replace(/[\u064B-\u065F\u0670ـ]/g, '')
    .replace(/\s+/g, ' ');

const normalizeForLookup = (val?: string | null): string =>
  normalizeStr(val)
    .replace(/[-_()/.,،:+]+/g, ' ')
    .replace(/([a-z\u0600-\u06FF])(\d)/g, '$1 $2')
    .replace(/(\d)([a-z\u0600-\u06FF])/g, '$1 $2')
    .replace(/\bجرام\b/g, 'غرام')
    .replace(/\bغم\b/g, 'غرام')
    .replace(/\bغ\b/g, 'غرام')
    .replace(/\b(كيلوغرام|كيلوجرام|كجم)\b/g, 'كيلو')
    .replace(/\bسي سي\b/g, 'مل')
    .replace(/\s+/g, ' ')
    .trim();

const isWholesaleCustomerType = (customerType?: string | null): boolean => {
  const n = normalizeStr(customerType);
  return n === 'جمله' || n.includes('جمله');
};

export const ExpiredProductRequestModal: React.FC<ExpiredProductRequestModalProps> = ({
  isOpen,
  onClose,
  currentUser,
  effectiveDelegateCode,
  routes,
  isDarkMode,
  onSuccess,
}) => {
  const { productsList = [] } = useSales();
  const currentDelegateName = currentUser?.name || currentUser?.delegateName || '';
  const isPrivilegedNonDelegate = Boolean(
    currentUser &&
      (currentUser.isAdmin || currentUser.role === 'admin' || currentUser.role === 'dataEntry') &&
      currentUser.role !== 'delegate'
  );

  // Lookup real productCode & categoryName from Products page (productsList) by product name
  const findProductFromCatalog = useMemo(() => {
    const exactMap = new Map<string, { code: string; categoryName: string }>();
    const lookupMap = new Map<string, { code: string; categoryName: string }>();
    const catalogTokens: { code: string; categoryName: string; tokens: Set<string> }[] = [];

    productsList.forEach((p) => {
      const code = String(p.productCode || '').trim();
      const categoryName = String(p.categoryName || '').trim();
      if (!p.productName) return;
      const exactKey = normalizeStr(p.productName);
      const lookupKey = normalizeForLookup(p.productName);
      if (exactKey && (!exactMap.has(exactKey) || (!exactMap.get(exactKey)?.code && code))) {
        exactMap.set(exactKey, { code, categoryName });
      }
      if (lookupKey && (!lookupMap.has(lookupKey) || (!lookupMap.get(lookupKey)?.code && code))) {
        lookupMap.set(lookupKey, { code, categoryName });
      }
      if (code) {
        const tokens = new Set(lookupKey.split(' ').filter((t) => t.length >= 2));
        if (tokens.size >= 2) {
          catalogTokens.push({ code, categoryName, tokens });
        }
      }
    });

    return (name?: string | null): { code: string; categoryName: string } => {
      if (!name) return { code: '', categoryName: '' };
      const exactKey = normalizeStr(name);
      if (exactKey && exactMap.has(exactKey)) return exactMap.get(exactKey)!;
      const lookupKey = normalizeForLookup(name);
      if (lookupKey && lookupMap.has(lookupKey)) return lookupMap.get(lookupKey)!;

      const queryTokens = lookupKey.split(' ').filter((t) => t.length >= 2);
      if (queryTokens.length >= 2) {
        let best: { code: string; categoryName: string } = { code: '', categoryName: '' };
        let bestScore = 0;
        for (const item of catalogTokens) {
          let overlap = 0;
          for (const qt of queryTokens) {
            if (item.tokens.has(qt)) overlap++;
          }
          const minSize = Math.min(queryTokens.length, item.tokens.size);
          if (overlap === minSize && minSize >= 2) {
            const score = overlap / Math.max(queryTokens.length, item.tokens.size);
            if (score > bestScore && score >= 0.7) {
              bestScore = score;
              best = { code: item.code, categoryName: item.categoryName };
            }
          }
        }
        if (best.code) return best;
      }
      return { code: '', categoryName: '' };
    };
  }, [productsList]);

  // ALL products from Products page (productsList) without category restriction
  const allProductsOptions = useMemo<SuggestedProductOption[]>(() => {
    const map = new Map<string, SuggestedProductOption>();

    productsList.forEach((p) => {
      if (!p.productName) return;
      const key = normalizeForLookup(p.productName);
      if (!key) return;
      const existing = map.get(key);
      const code = String(p.productCode || '').trim();
      const categoryName = String(p.categoryName || '').trim();
      if (!existing || (!existing.code && code)) {
        map.set(key, {
          name: p.productName.trim(),
          code,
          categoryName: categoryName || existing?.categoryName || '',
        });
      }
    });

    return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name, 'ar'));
  }, [productsList]);

  // Delegate's own routes (split into retail only + track wholesale names to block submission)
  const { delegateRetailShops, delegateWholesaleNamesNorm } = useMemo(() => {
    const myNameNorm = normalizeStr(currentDelegateName);
    const myCodeNorm = normalizeStr(effectiveDelegateCode || currentUser?.delegateCode);
    const myUserNorm = normalizeStr(currentUser?.username);

    const matched = routes.filter((r) => {
      const rDelNorm = normalizeStr(r.delegateName);
      const rCodeNorm = normalizeStr(r.delegateCode);
      if (myCodeNorm && rCodeNorm && rCodeNorm === myCodeNorm) return true;
      if (
        myNameNorm &&
        rDelNorm &&
        (rDelNorm === myNameNorm || rDelNorm.includes(myNameNorm) || myNameNorm.includes(rDelNorm))
      ) {
        return true;
      }
      if (myUserNorm && rDelNorm && rDelNorm.includes(myUserNorm)) return true;
      return false;
    });

    const sourceRoutes =
      matched.length > 0 ? matched : isPrivilegedNonDelegate ? routes : [];

    const shopMap = new Map<string, { shopName: string; address: string; customerCode: string }>();
    const retailNormSet = new Set<string>();
    const wholesaleNormSet = new Set<string>();

    sourceRoutes.forEach((r) => {
      const cleanShop = (r.customerName || '').trim();
      if (!cleanShop) return;
      const baseKey = normalizeStr(cleanShop);

      if (isWholesaleCustomerType(r.customerType)) {
        wholesaleNormSet.add(baseKey);
        return;
      }

      retailNormSet.add(baseKey);
      const cleanAddress = (r.customerAddress || '').trim();
      const cleanCode = String(r.customerCode || '').trim();
      const existing = shopMap.get(baseKey);
      if (!existing) {
        shopMap.set(baseKey, {
          shopName: cleanShop,
          address: cleanAddress,
          customerCode: cleanCode,
        });
      } else {
        if (!existing.customerCode && cleanCode) {
          existing.customerCode = cleanCode;
        }
        if (!existing.address && cleanAddress) {
          existing.address = cleanAddress;
        }
        if (
          cleanCode &&
          existing.customerCode &&
          normalizeStr(cleanCode) !== normalizeStr(existing.customerCode)
        ) {
          const variantKey = `${baseKey}__${normalizeStr(cleanCode)}`;
          if (!shopMap.has(variantKey)) {
            shopMap.set(variantKey, {
              shopName: cleanShop,
              address: cleanAddress,
              customerCode: cleanCode,
            });
          }
        }
      }
    });

    // Only flag wholesale if the shop is strictly wholesale (not also listed as retail)
    retailNormSet.forEach((k) => wholesaleNormSet.delete(k));

    return {
      delegateRetailShops: Array.from(shopMap.values()).sort((a, b) =>
        a.shopName.localeCompare(b.shopName, 'ar')
      ),
      delegateWholesaleNamesNorm: wholesaleNormSet,
    };
  }, [routes, currentDelegateName, effectiveDelegateCode, currentUser, isPrivilegedNonDelegate]);

  const [productNameInput, setProductNameInput] = useState('');
  const [productCodeInput, setProductCodeInput] = useState('');
  const [productCategoryInput, setProductCategoryInput] = useState('');
  const [pieceCountInput, setPieceCountInput] = useState('');
  const [showProductDropdown, setShowProductDropdown] = useState(false);

  const [shopNameInput, setShopNameInput] = useState('');
  const [customerCodeInput, setCustomerCodeInput] = useState('');
  const [customerAddressInput, setCustomerAddressInput] = useState('');
  const [showShopDropdown, setShowShopDropdown] = useState(false);

  const [images, setImages] = useState<string[]>(['', '', '', '']);
  const [uploadingIndex, setUploadingIndex] = useState<number | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const productDropdownRef = useRef<HTMLDivElement>(null);
  const shopDropdownRef = useRef<HTMLDivElement>(null);

  const fileInputRefs = [
    useRef<HTMLInputElement>(null),
    useRef<HTMLInputElement>(null),
    useRef<HTMLInputElement>(null),
    useRef<HTMLInputElement>(null),
  ];
  const camInputRefs = [
    useRef<HTMLInputElement>(null),
    useRef<HTMLInputElement>(null),
    useRef<HTMLInputElement>(null),
    useRef<HTMLInputElement>(null),
  ];

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (productDropdownRef.current && !productDropdownRef.current.contains(e.target as Node)) {
        setShowProductDropdown(false);
      }
      if (shopDropdownRef.current && !shopDropdownRef.current.contains(e.target as Node)) {
        setShowShopDropdown(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  // Auto-sync product code from Products catalog whenever selected product name or catalog updates
  useEffect(() => {
    if (!isOpen || !productNameInput.trim() || productCodeInput.trim()) return;
    const found = findProductFromCatalog(productNameInput);
    if (found.code) {
      setProductCodeInput(found.code);
    }
    if (found.categoryName && !productCategoryInput) {
      setProductCategoryInput(found.categoryName);
    }
  }, [isOpen, productNameInput, productCodeInput, productCategoryInput, findProductFromCatalog]);

  // Auto-sync customer code from retail delegate routes whenever customer name matches
  useEffect(() => {
    if (!isOpen || !shopNameInput.trim() || customerCodeInput.trim()) return;
    const shopNorm = normalizeStr(shopNameInput);
    const exactShop = delegateRetailShops.find((s) => normalizeStr(s.shopName) === shopNorm);
    if (exactShop?.customerCode) {
      setCustomerCodeInput(exactShop.customerCode);
    }
  }, [isOpen, shopNameInput, customerCodeInput, delegateRetailShops]);

  const filteredProductOptions = useMemo(() => {
    const q = normalizeStr(productNameInput);
    const qLookup = normalizeForLookup(productNameInput);
    if (!q) return allProductsOptions.slice(0, 40);
    return allProductsOptions
      .filter(
        (p) =>
          normalizeStr(p.name).includes(q) ||
          normalizeForLookup(p.name).includes(qLookup) ||
          normalizeStr(p.code).includes(q) ||
          normalizeStr(p.categoryName).includes(q)
      )
      .slice(0, 40);
  }, [allProductsOptions, productNameInput]);

  const filteredShopOptions = useMemo(() => {
    const q = normalizeStr(shopNameInput);
    if (!q) return delegateRetailShops.slice(0, 40);
    return delegateRetailShops
      .filter(
        (s) =>
          normalizeStr(s.shopName).includes(q) ||
          normalizeStr(s.address).includes(q) ||
          normalizeStr(s.customerCode).includes(q)
      )
      .slice(0, 40);
  }, [delegateRetailShops, shopNameInput]);

  if (!isOpen) return null;

  const handleProductInputChange = (val: string) => {
    setProductNameInput(val);
    setShowProductDropdown(true);
    const valLookup = normalizeForLookup(val);
    const catalogMatch = findProductFromCatalog(val);
    const exactOption = allProductsOptions.find(
      (p) => normalizeForLookup(p.name) === valLookup
    );
    if (catalogMatch.code) {
      setProductCodeInput(catalogMatch.code);
      setProductCategoryInput(catalogMatch.categoryName || exactOption?.categoryName || '');
    } else if (exactOption) {
      setProductCodeInput(exactOption.code || '');
      setProductCategoryInput(exactOption.categoryName || '');
    } else {
      setProductCodeInput('');
      setProductCategoryInput('');
    }
  };

  const handlePickProductOption = (opt: SuggestedProductOption) => {
    setProductNameInput(opt.name);
    const catalogMatch = findProductFromCatalog(opt.name);
    setProductCodeInput(catalogMatch.code || opt.code || '');
    setProductCategoryInput(catalogMatch.categoryName || opt.categoryName || '');
    setShowProductDropdown(false);
    setFormError(null);
  };

  const handleShopInputChange = (val: string) => {
    setShopNameInput(val);
    setShowShopDropdown(true);
    const valNorm = normalizeStr(val);
    const exact = delegateRetailShops.find((r) => normalizeStr(r.shopName) === valNorm);
    if (exact) {
      setCustomerCodeInput(exact.customerCode || '');
      setCustomerAddressInput(exact.address || '');
    } else {
      setCustomerCodeInput('');
    }
  };

  const handlePickShopOption = (shop: { shopName: string; address: string; customerCode: string }) => {
    setShopNameInput(shop.shopName);
    setCustomerCodeInput(shop.customerCode || '');
    setCustomerAddressInput(shop.address || '');
    setShowShopDropdown(false);
    setFormError(null);
  };

  const handleImagePick = async (fileList: FileList | null, index: number) => {
    if (!fileList || fileList.length === 0) return;
    const file = fileList[0];
    if (!file.type.startsWith('image/')) {
      setFormError('يرجى اختيار ملف صورة صالح.');
      return;
    }
    setUploadingIndex(index);
    setFormError(null);
    try {
      const { dataUrl, blob } = await compressImageFile(file);
      let finalUrl = dataUrl;
      try {
        const upRes = await uploadNewCustomerMediaToStorage(blob, `expired_req_${index}`);
        if (upRes.success && upRes.publicUrl) {
          finalUrl = upRes.publicUrl;
        }
      } catch {
        // Fallback to compressed base64 dataUrl
      }

      setImages((prev) => {
        const next = [...prev];
        next[index] = finalUrl;
        return next;
      });
    } catch {
      setFormError('حدث خطأ أثناء معالجة الصورة.');
    } finally {
      setUploadingIndex(null);
      if (fileInputRefs[index].current) fileInputRefs[index].current!.value = '';
      if (camInputRefs[index].current) camInputRefs[index].current!.value = '';
    }
  };

  const resetAndClose = () => {
    setProductNameInput('');
    setProductCodeInput('');
    setProductCategoryInput('');
    setPieceCountInput('');
    setShopNameInput('');
    setCustomerCodeInput('');
    setCustomerAddressInput('');
    setImages(['', '', '', '']);
    setFormError(null);
    onClose();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (!productNameInput.trim()) {
      setFormError('يرجى اختيار أو كتابة اسم المنتج الاكسباير.');
      return;
    }

    const catalogMatch = findProductFromCatalog(productNameInput.trim());
    const finalCode = productCodeInput.trim() || catalogMatch.code || '';
    const finalCategory = productCategoryInput.trim() || catalogMatch.categoryName || '';

    const normalizedPieceStr = parseArabicDigits(pieceCountInput).replace(/[^\d.]/g, '').trim();
    const parsedPieceCount = normalizedPieceStr ? Number(normalizedPieceStr) : 0;
    if (!Number.isFinite(parsedPieceCount) || parsedPieceCount <= 0) {
      setFormError('يرجى إدخال عدد قطع المنتج بشكل صحيح (أكبر من 0).');
      return;
    }

    const trimmedShop = shopNameInput.trim();
    if (!trimmedShop) {
      setFormError('يرجى اختيار اسم زبون مفرد من مساراتك.');
      return;
    }

    const shopNorm = normalizeStr(trimmedShop);
    if (delegateWholesaleNamesNorm.has(shopNorm)) {
      setFormError('عذراً، إرسال منتجات الاكسباير مسموح للزبائن المفرد فقط ولا يشمل زبائن الجملة.');
      return;
    }

    const matchedShop = delegateRetailShops.find(
      (s) => normalizeStr(s.shopName) === shopNorm
    );

    if (!isPrivilegedNonDelegate && !matchedShop) {
      setFormError('يرجى اختيار زبون مفرد من قائمة مساراتك فقط.');
      return;
    }

    if (!customerAddressInput.trim()) {
      setFormError('يرجى إدخال عنوان الزبون.');
      return;
    }

    const validImages = images.filter((img) => Boolean(img));
    if (validImages.length < 4) {
      setFormError('يرجى إرفاق جميع الصور الـ 4 للمنتج (بما في ذلك الصورة القريبة وتاريخ الاكسباير).');
      return;
    }

    setIsSubmitting(true);
    try {
      const now = new Date();
      const id = `exp_${now.getTime()}_${Math.random().toString(36).slice(2, 7)}`;
      const finalCustomerCode = customerCodeInput.trim() || matchedShop?.customerCode || '';

      const record: ExpiredProductRequest = {
        id,
        productName: productNameInput.trim(),
        productCode: finalCode,
        categoryName: finalCategory || undefined,
        pieceCount: Math.round(parsedPieceCount),
        shopName: trimmedShop,
        customerCode: finalCustomerCode,
        customerType: 'مفرد',
        customerAddress: customerAddressInput.trim(),
        images: validImages,
        delegateName: currentDelegateName || 'مندوب',
        delegateCode: effectiveDelegateCode || currentUser?.delegateCode || '',
        submittedByUsername: currentUser?.username || '',
        status: 'pending',
        timestamp: now.getTime(),
        createdAt: now.toISOString(),
        dateString: now.toISOString().split('T')[0],
      };

      await setDoc(doc(db, 'expired_product_requests', id), cleanFirestoreData(record));
      onSuccess?.(record);
      resetAndClose();
    } catch (err) {
      console.error('Error submitting expired product request:', err);
      setFormError('حدث خطأ أثناء حفظ طلب الاكسباير، يرجى المحاولة مرة أخرى.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const imageLabels = [
    '1. صورة عامة *',
    '2. صورة قريبة *',
    '3. توضيح الاكسباير *',
    '4. صورة إضافية *',
  ];

  const attachedCount = images.filter(Boolean).length;

  return (
    <div
      className="fixed inset-0 z-[95] flex items-center justify-center p-2 sm:p-3 bg-black/75 backdrop-blur-sm animate-in fade-in duration-200"
      onClick={() => {
        if (!isSubmitting) resetAndClose();
      }}
      dir="rtl"
    >
      <div
        className={`w-full max-w-2xl max-h-[96vh] overflow-y-auto rounded-2xl sm:rounded-3xl p-2.5 sm:p-3.5 shadow-2xl border text-right space-y-2 animate-in zoom-in-95 duration-200 ${
          isDarkMode
            ? 'bg-slate-900 border-slate-700 text-slate-100'
            : 'bg-white border-slate-200 text-slate-900'
        }`}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between pb-1.5 border-b border-slate-200 dark:border-slate-700/80">
          <div className="flex items-center gap-2 min-w-0">
            <div className="p-1.5 rounded-xl bg-rose-600 text-white shadow-sm shadow-rose-600/30 shrink-0">
              <CalendarX2 className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 className="font-black text-[13px] sm:text-sm text-slate-900 dark:text-white leading-tight truncate">
                طلب تعويض اكسباير (زبائن المفرد فقط)
              </h3>
              <p className="text-[10px] font-bold text-slate-600 dark:text-slate-300 truncate">
                المندوب: {currentDelegateName || '-'} • جميع المنتجات متاحة • 4 صور توضح المنتج والاكسباير
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={isSubmitting}
            onClick={resetAndClose}
            className="p-1 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-200 border border-slate-200 dark:border-slate-600 cursor-pointer transition-colors shrink-0"
            title="إغلاق"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Notice banner */}
        <div className="px-2.5 py-1.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-800 dark:text-rose-200 text-[10.5px] font-bold space-y-0.5 leading-snug">
          <div className="flex items-center gap-1.5">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
            <span>مخصص لإرسال أي منتج اكسباير لدى الزبائن المفرد فقط (لا يشمل زبائن الجملة).</span>
          </div>
          <p className="text-[10px] font-black text-rose-700 dark:text-rose-300 pr-5">
            غير مشمولة في الاكسباير: قشطة، جبن، دوغ، لبن، جبن ويلي، حليب بطل، حليب باكيت.
          </p>
        </div>

        {formError && (
          <div className="px-2.5 py-1.5 rounded-xl bg-rose-500/15 border border-rose-500/50 text-rose-700 dark:text-rose-200 text-[10.5px] font-black flex items-center gap-1.5">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
            <span>{formError}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-2">
          {/* 1, 2 & 3. Product Name + Product Code + Piece Count */}
          <div className="grid grid-cols-12 gap-2 items-start">
            {/* Product Name Autocomplete (All products) */}
            <div className="col-span-12 sm:col-span-6 space-y-1 relative" ref={productDropdownRef}>
              <label className="text-[11px] font-black flex items-center justify-between gap-1 text-slate-800 dark:text-slate-100">
                <span className="flex items-center gap-1 truncate">
                  <Package className="w-3 h-3 text-rose-600 dark:text-rose-400 shrink-0" />
                  <span className="truncate">اسم المنتج (جميع الأصناف) *</span>
                </span>
                <span className="text-[9.5px] font-bold text-rose-700 dark:text-rose-300 shrink-0">
                  {allProductsOptions.length} صنف
                </span>
              </label>

              <div className="relative">
                <input
                  type="text"
                  required
                  value={productNameInput}
                  onFocus={() => setShowProductDropdown(true)}
                  onChange={(e) => handleProductInputChange(e.target.value)}
                  placeholder="ابحث واختر أي منتج..."
                  className={`w-full pl-7 pr-2.5 py-1.5 sm:py-2 rounded-xl border text-xs font-bold outline-none focus:ring-2 focus:ring-rose-500 ${
                    isDarkMode
                      ? 'bg-slate-800 border-slate-600 text-white placeholder-slate-400'
                      : 'bg-slate-50 border-slate-300 text-slate-900 placeholder-slate-400'
                  }`}
                />
                <button
                  type="button"
                  onClick={() => setShowProductDropdown((prev) => !prev)}
                  className="absolute left-1.5 top-1/2 -translate-y-1/2 p-0.5 rounded-lg text-slate-500 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-700 cursor-pointer"
                  tabIndex={-1}
                >
                  <ChevronDown className="w-3.5 h-3.5" />
                </button>
              </div>

              {showProductDropdown && (
                <div
                  className={`absolute z-30 left-0 right-0 mt-1 max-h-48 overflow-y-auto rounded-xl border shadow-xl divide-y ${
                    isDarkMode
                      ? 'bg-slate-800 border-slate-600 divide-slate-700/80'
                      : 'bg-white border-slate-200 divide-slate-100'
                  }`}
                >
                  {filteredProductOptions.length === 0 ? (
                    <div className="px-3 py-2.5 text-[11px] font-bold text-slate-500 dark:text-slate-300 text-center">
                      لا يوجد منتج مطابق في قائمة المنتجات
                    </div>
                  ) : (
                    filteredProductOptions.map((opt) => {
                      const isSelected = normalizeStr(productNameInput) === normalizeStr(opt.name);
                      return (
                        <button
                          key={`${opt.code}_${opt.name}`}
                          type="button"
                          onClick={() => handlePickProductOption(opt)}
                          className={`w-full px-2.5 py-1.5 text-right flex items-center justify-between gap-2 text-[11px] transition-colors cursor-pointer ${
                            isSelected
                              ? isDarkMode
                                ? 'bg-rose-900/60 text-rose-200 font-black'
                                : 'bg-rose-50 text-rose-900 font-black'
                              : isDarkMode
                              ? 'text-slate-100 hover:bg-slate-700/80 font-bold'
                              : 'text-slate-800 hover:bg-slate-50 font-bold'
                          }`}
                        >
                          <div className="flex items-center gap-1 min-w-0">
                            {isSelected && <Check className="w-3 h-3 text-rose-500 shrink-0" />}
                            <span className="truncate">{opt.name}</span>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            {opt.categoryName && (
                              <span className="px-1.5 py-0.5 rounded text-[9px] font-black bg-rose-500/15 text-rose-800 dark:text-rose-200 border border-rose-500/25 max-w-[90px] truncate">
                                {opt.categoryName}
                              </span>
                            )}
                            <span className="font-mono text-[9.5px] text-slate-500 dark:text-slate-300">
                              {opt.code || 'بدون كود'}
                            </span>
                          </div>
                        </button>
                      );
                    })
                  )}
                </div>
              )}
            </div>

            {/* Product Code */}
            <div className="col-span-6 sm:col-span-3 space-y-1">
              <label className="text-[11px] font-black flex items-center gap-1 text-slate-800 dark:text-slate-100">
                <Barcode className="w-3 h-3 text-rose-600 dark:text-rose-400 shrink-0" />
                <span>كود المنتج</span>
              </label>
              <input
                type="text"
                dir="ltr"
                value={productCodeInput}
                onChange={(e) => setProductCodeInput(e.target.value)}
                placeholder="من المنتجات..."
                className={`w-full px-2 py-1.5 sm:py-2 rounded-xl border text-xs font-mono font-bold text-center outline-none focus:ring-2 focus:ring-rose-500 ${
                  isDarkMode
                    ? 'bg-slate-800 border-slate-600 text-rose-300 placeholder-slate-400'
                    : 'bg-rose-50/70 border-rose-300 text-rose-900 placeholder-slate-400'
                }`}
              />
            </div>

            {/* Piece Count */}
            <div className="col-span-6 sm:col-span-3 space-y-1">
              <label className="text-[11px] font-black flex items-center gap-1 text-slate-800 dark:text-slate-100">
                <Hash className="w-3 h-3 text-rose-600 dark:text-rose-400 shrink-0" />
                <span>عدد القطع *</span>
              </label>
              <div className="relative">
                <input
                  type="text"
                  inputMode="numeric"
                  required
                  dir="ltr"
                  value={pieceCountInput}
                  onChange={(e) => {
                    const raw = parseArabicDigits(e.target.value).replace(/[^\d]/g, '');
                    setPieceCountInput(raw);
                  }}
                  placeholder="العدد"
                  className={`w-full pl-12 pr-2 py-1.5 sm:py-2 rounded-xl border text-xs font-mono font-black text-center outline-none focus:ring-2 focus:ring-rose-500 ${
                    isDarkMode
                      ? 'bg-slate-800 border-slate-600 text-white placeholder-slate-400'
                      : 'bg-slate-50 border-slate-300 text-slate-900 placeholder-slate-400'
                  }`}
                />
                <span
                  className={`absolute left-1.5 top-1/2 -translate-y-1/2 px-1.5 py-0.5 rounded text-[9px] font-black border ${
                    isDarkMode
                      ? 'bg-rose-950/80 border-rose-600/60 text-rose-200'
                      : 'bg-rose-50 border-rose-200 text-rose-800'
                  }`}
                >
                  قطعة
                </span>
              </div>
            </div>
          </div>

          {/* 4, 5 & 6. Customer/Shop Name (Retail Only) + Customer Code + Customer Address */}
          <div className="grid grid-cols-12 gap-2 items-start">
            {/* Customer / Shop Name (Retail / مفرد only) */}
            <div className="col-span-7 sm:col-span-5 space-y-1 relative" ref={shopDropdownRef}>
              <label className="text-[11px] font-black flex items-center justify-between gap-1 text-slate-800 dark:text-slate-100">
                <span className="flex items-center gap-1 truncate">
                  <Store className="w-3 h-3 text-rose-600 dark:text-rose-400 shrink-0" />
                  <span className="truncate">اسم الزبون (مفرد فقط) *</span>
                </span>
                <span className="text-[9.5px] font-bold text-slate-500 dark:text-slate-300 shrink-0">
                  {delegateRetailShops.length}
                </span>
              </label>
              <div className="relative">
                <input
                  type="text"
                  required
                  value={shopNameInput}
                  onFocus={() => setShowShopDropdown(true)}
                  onChange={(e) => handleShopInputChange(e.target.value)}
                  placeholder="اختر زبون مفرد من مساراتك..."
                  className={`w-full pl-7 pr-2.5 py-1.5 sm:py-2 rounded-xl border text-xs font-bold outline-none focus:ring-2 focus:ring-rose-500 ${
                    isDarkMode
                      ? 'bg-slate-800 border-slate-600 text-white placeholder-slate-400'
                      : 'bg-slate-50 border-slate-300 text-slate-900 placeholder-slate-400'
                  }`}
                />
                <button
                  type="button"
                  onClick={() => setShowShopDropdown((prev) => !prev)}
                  className="absolute left-1.5 top-1/2 -translate-y-1/2 p-0.5 rounded-lg text-slate-500 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-700 cursor-pointer"
                  tabIndex={-1}
                >
                  <ChevronDown className="w-3.5 h-3.5" />
                </button>
              </div>

              {showShopDropdown && (
                <div
                  className={`absolute z-30 right-0 min-w-[240px] sm:min-w-0 sm:left-0 mt-1 max-h-44 overflow-y-auto rounded-xl border shadow-xl divide-y ${
                    isDarkMode
                      ? 'bg-slate-800 border-slate-600 divide-slate-700/80'
                      : 'bg-white border-slate-200 divide-slate-100'
                  }`}
                >
                  {filteredShopOptions.length === 0 ? (
                    <div className="px-3 py-2.5 text-[11px] font-bold text-slate-500 dark:text-slate-300 text-center">
                      لا يوجد زبائن مفرد مطابقون ضمن مساراتك
                    </div>
                  ) : (
                    filteredShopOptions.map((shop) => {
                      const isSelected = normalizeStr(shopNameInput) === normalizeStr(shop.shopName);
                      return (
                        <button
                          key={`${shop.shopName}_${shop.customerCode}`}
                          type="button"
                          onClick={() => handlePickShopOption(shop)}
                          className={`w-full px-2.5 py-1.5 text-right flex flex-col gap-0.5 text-[11px] transition-colors cursor-pointer ${
                            isSelected
                              ? isDarkMode
                                ? 'bg-rose-900/60 text-rose-200 font-black'
                                : 'bg-rose-50 text-rose-900 font-black'
                              : isDarkMode
                              ? 'text-slate-100 hover:bg-slate-700/80 font-bold'
                              : 'text-slate-800 hover:bg-slate-50 font-bold'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="truncate">{shop.shopName}</span>
                            <div className="flex items-center gap-1 shrink-0">
                              <span className="px-1 py-0.5 rounded text-[8.5px] font-black bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
                                مفرد
                              </span>
                              {shop.customerCode && (
                                <span className="font-mono text-[9.5px] text-rose-600 dark:text-rose-300">
                                  {shop.customerCode}
                                </span>
                              )}
                            </div>
                          </div>
                          {shop.address && (
                            <span className="text-[9.5px] text-slate-500 dark:text-slate-300 truncate">
                              {shop.address}
                            </span>
                          )}
                        </button>
                      );
                    })
                  )}
                </div>
              )}
            </div>

            {/* Customer Code */}
            <div className="col-span-5 sm:col-span-3 space-y-1">
              <label className="text-[11px] font-black flex items-center gap-1 text-slate-800 dark:text-slate-100">
                <Barcode className="w-3 h-3 text-rose-600 dark:text-rose-400 shrink-0" />
                <span className="truncate">كود الزبون</span>
              </label>
              <input
                type="text"
                dir="ltr"
                value={customerCodeInput}
                onChange={(e) => setCustomerCodeInput(e.target.value)}
                placeholder="من المسارات..."
                className={`w-full px-2 py-1.5 sm:py-2 rounded-xl border text-xs font-mono font-bold text-center outline-none focus:ring-2 focus:ring-rose-500 ${
                  isDarkMode
                    ? 'bg-slate-800 border-slate-600 text-rose-300 placeholder-slate-400'
                    : 'bg-rose-50/70 border-rose-300 text-rose-900 placeholder-slate-400'
                }`}
              />
            </div>

            {/* Customer Address */}
            <div className="col-span-12 sm:col-span-4 space-y-1">
              <label className="text-[11px] font-black flex items-center gap-1 text-slate-800 dark:text-slate-100">
                <MapPin className="w-3 h-3 text-rose-600 dark:text-rose-400 shrink-0" />
                <span>عنوان الزبون *</span>
              </label>
              <input
                type="text"
                required
                value={customerAddressInput}
                onChange={(e) => setCustomerAddressInput(e.target.value)}
                placeholder="يُدرج تلقائياً..."
                className={`w-full px-2.5 py-1.5 sm:py-2 rounded-xl border text-xs font-bold outline-none focus:ring-2 focus:ring-rose-500 ${
                  isDarkMode
                    ? 'bg-slate-800 border-slate-600 text-white placeholder-slate-400'
                    : 'bg-slate-50 border-slate-300 text-slate-900 placeholder-slate-400'
                }`}
              />
            </div>
          </div>

          {/* 7. Product Images (4 required images including close-up & expiry - Compact 1-Row Grid) */}
          <div className="space-y-1">
            <div className="flex items-center justify-between gap-2">
              <label className="text-[10.5px] sm:text-[11px] font-black flex items-center gap-1 text-slate-800 dark:text-slate-100 truncate">
                <Camera className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400 shrink-0" />
                <span className="truncate">4 صور للمنتج (تتضمن صورة قريبة والاكسباير) *</span>
              </label>
              <span
                className={`px-1.5 py-0.5 rounded-md text-[9.5px] font-black border shrink-0 ${
                  attachedCount === 4
                    ? 'bg-emerald-500/20 text-emerald-700 dark:text-emerald-200 border-emerald-500/40'
                    : 'bg-amber-500/15 text-amber-800 dark:text-amber-200 border-amber-500/40'
                }`}
              >
                {attachedCount} / 4
              </span>
            </div>

            <div className="grid grid-cols-4 gap-1 sm:gap-1.5">
              {images.map((imgUrl, idx) => {
                const isUploadingThis = uploadingIndex === idx;
                const shortLabels = ['1. عامة', '2. قريبة', '3. اكسباير', '4. إضافية'];
                return (
                  <div
                    key={`exp-img-slot-${idx}`}
                    title={imageLabels[idx]}
                    className={`p-1 sm:p-1.5 rounded-xl border flex flex-col justify-between gap-1 ${
                      imgUrl
                        ? isDarkMode
                          ? 'bg-rose-950/25 border-rose-500/50'
                          : 'bg-rose-50/50 border-rose-300'
                        : isDarkMode
                        ? 'bg-slate-800/90 border-slate-600/80'
                        : 'bg-slate-50 border-slate-200'
                    }`}
                  >
                    <div className="flex items-center justify-center gap-0.5">
                      <span className="text-[9px] sm:text-[10px] font-black text-slate-800 dark:text-slate-100 truncate text-center">
                        {shortLabels[idx]}
                      </span>
                    </div>

                    {imgUrl ? (
                      <div className="relative rounded-lg overflow-hidden border border-rose-500/40 h-12 sm:h-14 bg-black/20">
                        <img
                          src={imgUrl}
                          alt={`صورة ${idx + 1}`}
                          className="w-full h-full object-cover"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            setImages((prev) => {
                              const next = [...prev];
                              next[idx] = '';
                              return next;
                            });
                          }}
                          className="absolute top-0.5 left-0.5 w-4 h-4 rounded-md bg-rose-600 hover:bg-rose-500 text-white flex items-center justify-center shadow cursor-pointer"
                          title="حذف الصورة"
                        >
                          <Trash2 className="w-2.5 h-2.5" />
                        </button>
                        <span className="absolute bottom-0.5 right-0.5 px-1 py-0.2 rounded bg-emerald-600 text-white text-[8px] font-black shadow leading-tight">
                          ✓
                        </span>
                      </div>
                    ) : (
                      <div className="flex flex-col gap-1">
                        <button
                          type="button"
                          disabled={uploadingIndex !== null}
                          onClick={() => camInputRefs[idx].current?.click()}
                          className="w-full py-1 px-1 rounded-lg bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white font-black text-[9px] sm:text-[10px] flex items-center justify-center gap-0.5 cursor-pointer transition-colors"
                        >
                          {isUploadingThis ? (
                            <Loader2 className="w-2.5 h-2.5 animate-spin shrink-0" />
                          ) : (
                            <Camera className="w-2.5 h-2.5 shrink-0" />
                          )}
                          <span>كاميرا</span>
                        </button>
                        <button
                          type="button"
                          disabled={uploadingIndex !== null}
                          onClick={() => fileInputRefs[idx].current?.click()}
                          className={`w-full py-1 px-1 rounded-lg border font-black text-[9px] sm:text-[10px] flex items-center justify-center gap-0.5 cursor-pointer transition-colors ${
                            isDarkMode
                              ? 'bg-slate-700 border-slate-500 text-slate-100 hover:bg-slate-600'
                              : 'bg-white border-slate-300 text-slate-800 hover:bg-slate-100'
                          }`}
                        >
                          {isUploadingThis ? (
                            <Loader2 className="w-2.5 h-2.5 animate-spin shrink-0" />
                          ) : (
                            <ImagePlus className="w-2.5 h-2.5 shrink-0" />
                          )}
                          <span>المعرض</span>
                        </button>
                      </div>
                    )}

                    <input
                      ref={camInputRefs[idx]}
                      type="file"
                      accept="image/*"
                      capture="environment"
                      className="hidden"
                      onChange={(e) => handleImagePick(e.target.files, idx)}
                    />
                    <input
                      ref={fileInputRefs[idx]}
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(e) => handleImagePick(e.target.files, idx)}
                    />
                  </div>
                );
              })}
            </div>
          </div>

          {/* Footer Buttons */}
          <div className="flex items-center gap-2 pt-2 border-t border-slate-200 dark:border-slate-700">
            <button
              type="button"
              disabled={isSubmitting}
              onClick={resetAndClose}
              className={`px-3.5 py-2 rounded-xl font-bold text-xs border cursor-pointer ${
                isDarkMode
                  ? 'bg-slate-800 hover:bg-slate-700 border-slate-600 text-slate-100'
                  : 'bg-slate-100 hover:bg-slate-200 border-slate-300 text-slate-800'
              }`}
            >
              إلغاء
            </button>
            <button
              type="submit"
              disabled={isSubmitting || uploadingIndex !== null}
              className="flex-1 py-2 px-4 rounded-xl bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white font-black text-xs sm:text-sm shadow-md shadow-rose-600/30 flex items-center justify-center gap-1.5 cursor-pointer transition-all"
            >
              {isSubmitting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>جاري إرسال طلب الاكسباير...</span>
                </>
              ) : (
                <>
                  <Save className="w-4 h-4" />
                  <span>إرسال طلب الاكسباير ({attachedCount}/4 صور)</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

export default ExpiredProductRequestModal;
