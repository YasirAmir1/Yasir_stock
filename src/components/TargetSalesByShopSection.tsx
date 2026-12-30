import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  writeBatch,
} from 'firebase/firestore';
import html2canvas from 'html2canvas-pro';
import {
  AlertTriangle,
  ArrowUpDown,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  FileSpreadsheet,
  Filter,
  Info,
  Layers,
  Loader2,
  RefreshCw,
  Search,
  Store,
  Trash2,
  Upload,
  Users,
  X,
} from 'lucide-react';
import { useSales } from '../context/SalesContext';
import { auth, db } from '../lib/firebase';
import { formatWithCommas } from '../utils/numberUtils';
import {
  FORECAST_FIELD_META,
  autoDetectColumnMapping,
  buildForecastImportChunks,
  buildForecastMetadataDoc,
  formatForecastQty,
  formatForecastWeight,
  parseForecastChunks,
  parseForecastSheet,
  readForecastWorkbookFromBuffer,
  verifySubtotals,
  type ForecastColumnMapping,
  type ForecastFieldKey,
  type ForecastGrandTotalRow,
  type ForecastImportMetadataDoc,
  type ForecastRawWorkbook,
  type ForecastRow,
  type ForecastSubtotalRow,
} from '../utils/forecastImport';
import {
  analyzeTargetSalesRows,
  getBaghdadDateParts,
  TARGET_REPORT_CATEGORIES,
} from '../utils/targetSalesAnalysis';

const PRIMARY_ADMIN_EMAIL = 'yasiramirit@gmail.com';
const COLLECTION_NAME = 'target_sales_imports';
const IMPORT_DOC_ID = 'current';
const CHUNKS_SUBCOLLECTION = 'chunks';
const FALLBACK_COLLECTION_NAME = 'report_snapshots';
const FALLBACK_META_DOC_ID = 'target_sales_import_current';
const FALLBACK_CHUNK_PREFIX = 'target_sales_import_chunk_';

const isPermissionDeniedError = (err: unknown): boolean => {
  const code = (err as { code?: string })?.code;
  const msg = String((err as Error)?.message || '').toLowerCase();
  return code === 'permission-denied' || msg.includes('missing or insufficient permissions');
};

enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
}

interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string;
    email?: string | null;
    emailVerified?: boolean;
  };
}

function logTargetSalesFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): FirestoreErrorInfo {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    operationType,
    path,
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
    },
  };
  console.error('TargetSales Firestore Error:', JSON.stringify(errInfo));
  return errInfo;
}

const formatIqd = (value: number): string => `${formatWithCommas(Math.round(Number(value) || 0))} د.ع`;

interface TargetSalesByShopSectionProps {
  isDarkMode: boolean;
  isStrictAdmin: boolean;
  onNotify?: (message: string, type?: 'success' | 'info' | 'error') => void;
}

export const TargetSalesByShopSection: React.FC<TargetSalesByShopSectionProps> = ({
  isDarkMode,
  isStrictAdmin,
  onNotify,
}) => {
  const { currentUser, productsList, routes, addToast } = useSales();

  const notify = useCallback(
    (message: string, type: 'success' | 'info' | 'error' = 'info') => {
      if (onNotify) {
        onNotify(message, type);
        return;
      }
      addToast({
        title: type === 'success' ? 'تم بنجاح' : type === 'error' ? 'خطأ' : 'تنبيه',
        message,
        type: type === 'error' ? 'reminder' : type,
      });
    },
    [onNotify, addToast]
  );

  // Saved data state
  const [loadingData, setLoadingData] = useState(false);
  const [savingData, setSavingData] = useState(false);
  const [deletingData, setDeletingData] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [dataError, setDataError] = useState('');

  const [metadata, setMetadata] = useState<ForecastImportMetadataDoc | null>(null);
  const [rows, setRows] = useState<ForecastRow[]>([]);
  const [subtotals, setSubtotals] = useState<ForecastSubtotalRow[]>([]);
  const [grandTotal, setGrandTotal] = useState<ForecastGrandTotalRow | null>(null);

  // Upload & preview/mapping state
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const rawBufferRef = useRef<ArrayBuffer | null>(null);
  const [rawWorkbook, setRawWorkbook] = useState<ForecastRawWorkbook | null>(null);
  const [headerRowIndex, setHeaderRowIndex] = useState(0);
  const [columnMapping, setColumnMapping] = useState<ForecastColumnMapping>({
    customerCode: -1,
    customerName: -1,
    materialCode: -1,
    materialDescription: -1,
    quantity: -1,
    uom: -1,
    amount: -1,
    postingDate: -1,
    netWeight: -1,
  });

  // Filters
  const [repFilter, setRepFilter] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');

  // Table view, search, sort & pagination state
  const [showUnmatchedPanel, setShowUnmatchedPanel] = useState(true);
  const [showUncategorizedPanel, setShowUncategorizedPanel] = useState(true);
  const [shopTableMode, setShopTableMode] = useState<'by_shop' | 'by_category'>('by_shop');
  const [shopSearch, setShopSearch] = useState('');
  const [shopSortKey, setShopSortKey] = useState<'amount' | 'weight' | 'avgAmount' | 'avgWeight' | 'rows'>('amount');
  const [shopSortDir, setShopSortDir] = useState<'desc' | 'asc'>('desc');
  const [shopVisibleLimit, setShopVisibleLimit] = useState<number>(50);
  const [exportingTable, setExportingTable] = useState<'reps' | 'categories' | null>(null);
  const repsTableRef = useRef<HTMLDivElement | null>(null);
  const categoriesTableRef = useRef<HTMLDivElement | null>(null);
  const shopsTableRef = useRef<HTMLDivElement | null>(null);
  const repsCaptureTableRef = useRef<HTMLTableElement | null>(null);
  const categoriesCaptureTableRef = useRef<HTMLTableElement | null>(null);

  const applyLoadedData = useCallback(
    (metaData: ForecastImportMetadataDoc, loadedRows: ForecastRow[]) => {
      let parsedSubtotals: ForecastSubtotalRow[] = [];
      if (metaData.subtotalsJson) {
        try {
          const parsed = JSON.parse(metaData.subtotalsJson);
          if (Array.isArray(parsed)) parsedSubtotals = parsed;
        } catch {
          parsedSubtotals = [];
        }
      }
      let parsedGrandTotal: ForecastGrandTotalRow | null = null;
      if (metaData.grandTotalJson) {
        try {
          const parsed = JSON.parse(metaData.grandTotalJson);
          if (parsed && typeof parsed === 'object') parsedGrandTotal = parsed;
        } catch {
          parsedGrandTotal = null;
        }
      }
      setMetadata(metaData);
      setRows(loadedRows);
      setSubtotals(parsedSubtotals);
      setGrandTotal(parsedGrandTotal);
    },
    []
  );

  const loadSavedImport = useCallback(async () => {
    if (!isStrictAdmin) return;
    setLoadingData(true);
    setDataError('');

    const loadFromFallback = async (): Promise<boolean> => {
      const fbMetaSnap = await getDoc(doc(db, FALLBACK_COLLECTION_NAME, FALLBACK_META_DOC_ID));
      if (!fbMetaSnap.exists()) return false;
      const fbMeta = fbMetaSnap.data() as ForecastImportMetadataDoc;
      const count = Math.max(0, Number(fbMeta.chunkCount || 0));
      const chunkSnaps = await Promise.all(
        Array.from({ length: count }, (_, idx) =>
          getDoc(doc(db, FALLBACK_COLLECTION_NAME, `${FALLBACK_CHUNK_PREFIX}${idx}`))
        )
      );
      const loadedRows = parseForecastChunks(
        chunkSnaps.filter((s) => s.exists()).map((s) => s.data() as { index?: number; payloadJson?: string })
      );
      applyLoadedData(fbMeta, loadedRows);
      return true;
    };

    try {
      let loaded = false;
      try {
        const metaRef = doc(db, COLLECTION_NAME, IMPORT_DOC_ID);
        const metaSnap = await getDoc(metaRef);
        if (metaSnap.exists()) {
          const metaData = metaSnap.data() as ForecastImportMetadataDoc;
          const chunksRef = collection(db, COLLECTION_NAME, IMPORT_DOC_ID, CHUNKS_SUBCOLLECTION);
          const chunksSnap = await getDocs(chunksRef);
          const chunkDocs = chunksSnap.docs.map((d) => d.data() as { index?: number; payloadJson?: string });
          const loadedRows = parseForecastChunks(chunkDocs);
          applyLoadedData(metaData, loadedRows);
          loaded = true;
        }
      } catch (primaryErr) {
        if (!isPermissionDeniedError(primaryErr)) {
          throw primaryErr;
        }
      }

      if (!loaded) {
        loaded = await loadFromFallback();
      }

      if (!loaded) {
        setMetadata(null);
        setRows([]);
        setSubtotals([]);
        setGrandTotal(null);
      }
    } catch (err) {
      logTargetSalesFirestoreError(err, OperationType.GET, `${COLLECTION_NAME}/${IMPORT_DOC_ID}`);
      setDataError('تعذر تحميل البيانات المحفوظة من قاعدة البيانات.');
    } finally {
      setLoadingData(false);
    }
  }, [isStrictAdmin, applyLoadedData]);

  useEffect(() => {
    if (isStrictAdmin) {
      void loadSavedImport();
    }
  }, [isStrictAdmin, loadSavedImport]);

  // Excel upload & column mapping handlers (reusing Forecast parser)
  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    if (!/\.(xlsx|xls)$/i.test(file.name)) {
      notify('يرجى اختيار ملف إكسل بصيغة .xlsx أو .xls فقط.', 'error');
      return;
    }

    try {
      const buffer = await file.arrayBuffer();
      rawBufferRef.current = buffer;
      const wb = readForecastWorkbookFromBuffer(buffer, file.name);
      setRawWorkbook(wb);
      setHeaderRowIndex(wb.suggestedHeaderRowIndex);
      setColumnMapping(wb.suggestedMapping);
      setDataError('');
    } catch (err) {
      console.error('Excel read error:', err);
      notify('تعذر قراءة ملف الإكسل. تأكد من سلامة الملف.', 'error');
    }
  };

  const handleSheetChange = (sheetName: string) => {
    if (!rawBufferRef.current || !rawWorkbook) return;
    try {
      const wb = readForecastWorkbookFromBuffer(rawBufferRef.current, rawWorkbook.fileName, sheetName);
      setRawWorkbook(wb);
      setHeaderRowIndex(wb.suggestedHeaderRowIndex);
      setColumnMapping(wb.suggestedMapping);
    } catch {
      notify('تعذر تبديل ورقة العمل.', 'error');
    }
  };

  const handleHeaderRowChange = (newIdx: number) => {
    setHeaderRowIndex(newIdx);
    if (!rawWorkbook) return;
    const headerRow = rawWorkbook.rows[newIdx] || [];
    setColumnMapping(autoDetectColumnMapping(headerRow));
  };

  const previewParse = useMemo(() => {
    if (!rawWorkbook) return null;
    const parsed = parseForecastSheet(rawWorkbook.rows, headerRowIndex, columnMapping);
    const verification = verifySubtotals(parsed.rows, parsed.subtotals, parsed.grandTotal);
    return { parsed, verification };
  }, [rawWorkbook, headerRowIndex, columnMapping]);

  const missingRequiredFields = useMemo(() => {
    return FORECAST_FIELD_META.filter((f) => f.required && columnMapping[f.key] < 0);
  }, [columnMapping]);

  const handleConfirmImport = async () => {
    if (!rawWorkbook || !previewParse || !isStrictAdmin) return;
    if (missingRequiredFields.length > 0) {
      notify('يرجى ربط جميع الأعمدة الإلزامية قبل الحفظ.', 'error');
      return;
    }
    if (previewParse.parsed.rows.length === 0) {
      notify('لا توجد صفوف صالحة للاستيراد بعد استبعاد صفوف المجموع والفارغة.', 'error');
      return;
    }

    setSavingData(true);
    setDataError('');
    try {
      const ownerUid = (currentUser?.username || 'admin').trim().slice(0, 128) || 'admin';
      const ownerEmail = (currentUser?.email || PRIMARY_ADMIN_EMAIL).trim().slice(0, 240);
      const nowIso = new Date().toISOString();

      const chunks = buildForecastImportChunks(previewParse.parsed.rows, ownerUid, nowIso);
      const metaDoc = buildForecastMetadataDoc({
        fileName: rawWorkbook.fileName,
        ownerUid,
        ownerEmail,
        uploadedAt: nowIso,
        rows: previewParse.parsed.rows,
        chunkCount: chunks.length,
        subtotals: previewParse.parsed.subtotals,
        grandTotal: previewParse.parsed.grandTotal,
        minDate: previewParse.parsed.minDate,
        maxDate: previewParse.parsed.maxDate,
      });

      const saveToFallbackStore = async () => {
        const prevMetaSnap = await getDoc(doc(db, FALLBACK_COLLECTION_NAME, FALLBACK_META_DOC_ID));
        const prevChunkCount = prevMetaSnap.exists()
          ? Math.max(0, Number((prevMetaSnap.data() as ForecastImportMetadataDoc)?.chunkCount || 0))
          : 0;

        const firstBatch = writeBatch(db);
        firstBatch.set(doc(db, FALLBACK_COLLECTION_NAME, FALLBACK_META_DOC_ID), metaDoc);
        for (const ch of chunks.slice(0, 350)) {
          firstBatch.set(
            doc(db, FALLBACK_COLLECTION_NAME, `${FALLBACK_CHUNK_PREFIX}${ch.index}`),
            ch
          );
        }
        await firstBatch.commit();

        for (let offset = 350; offset < chunks.length; offset += 400) {
          const nextBatch = writeBatch(db);
          for (const ch of chunks.slice(offset, offset + 400)) {
            nextBatch.set(
              doc(db, FALLBACK_COLLECTION_NAME, `${FALLBACK_CHUNK_PREFIX}${ch.index}`),
              ch
            );
          }
          await nextBatch.commit();
        }

        if (prevChunkCount > chunks.length) {
          for (let i = chunks.length; i < prevChunkCount; i += 400) {
            const delBatch = writeBatch(db);
            const end = Math.min(prevChunkCount, i + 400);
            for (let idx = i; idx < end; idx++) {
              delBatch.delete(doc(db, FALLBACK_COLLECTION_NAME, `${FALLBACK_CHUNK_PREFIX}${idx}`));
            }
            await delBatch.commit();
          }
        }
      };

      try {
        const metaRef = doc(db, COLLECTION_NAME, IMPORT_DOC_ID);
        const chunksColRef = collection(db, COLLECTION_NAME, IMPORT_DOC_ID, CHUNKS_SUBCOLLECTION);

        const oldChunksSnap = await getDocs(chunksColRef);
        const firstBatch = writeBatch(db);
        firstBatch.set(metaRef, metaDoc);
        for (const chunk of chunks.slice(0, 350)) {
          const chunkRef = doc(chunksColRef, `chunk_${String(chunk.index).padStart(4, '0')}`);
          firstBatch.set(chunkRef, chunk);
        }
        await firstBatch.commit();

        for (let offset = 350; offset < chunks.length; offset += 400) {
          const nextBatch = writeBatch(db);
          for (const chunk of chunks.slice(offset, offset + 400)) {
            const chunkRef = doc(chunksColRef, `chunk_${String(chunk.index).padStart(4, '0')}`);
            nextBatch.set(chunkRef, chunk);
          }
          await nextBatch.commit();
        }

        const newChunkIds = new Set(chunks.map((c) => `chunk_${String(c.index).padStart(4, '0')}`));
        const staleDocs = oldChunksSnap.docs.filter((d) => !newChunkIds.has(d.id));
        for (let i = 0; i < staleDocs.length; i += 400) {
          const delBatch = writeBatch(db);
          staleDocs.slice(i, i + 400).forEach((d) => delBatch.delete(d.ref));
          await delBatch.commit();
        }
      } catch (primaryErr) {
        if (!isPermissionDeniedError(primaryErr)) {
          throw primaryErr;
        }
        await saveToFallbackStore();
      }

      applyLoadedData(metaDoc, previewParse.parsed.rows);
      setRawWorkbook(null);
      rawBufferRef.current = null;
      notify(`تم استيراد وحفظ ${previewParse.parsed.rows.length} صفاً بنجاح.`, 'success');
    } catch (err) {
      logTargetSalesFirestoreError(err, OperationType.CREATE, `${COLLECTION_NAME}/${IMPORT_DOC_ID}`);
      setDataError('حدث خطأ أثناء حفظ البيانات في قاعدة البيانات.');
      notify('تعذر حفظ البيانات في قاعدة البيانات.', 'error');
    } finally {
      setSavingData(false);
    }
  };

  const handleDeleteImport = async () => {
    if (!isStrictAdmin) return;
    setDeletingData(true);
    try {
      const deleteFromFallbackStore = async () => {
        const fbMetaSnap = await getDoc(doc(db, FALLBACK_COLLECTION_NAME, FALLBACK_META_DOC_ID));
        const count = fbMetaSnap.exists()
          ? Math.max(0, Number((fbMetaSnap.data() as ForecastImportMetadataDoc)?.chunkCount || 0))
          : 0;
        for (let i = 0; i < count; i += 400) {
          const delBatch = writeBatch(db);
          const end = Math.min(count, i + 400);
          for (let idx = i; idx < end; idx++) {
            delBatch.delete(doc(db, FALLBACK_COLLECTION_NAME, `${FALLBACK_CHUNK_PREFIX}${idx}`));
          }
          await delBatch.commit();
        }
        await deleteDoc(doc(db, FALLBACK_COLLECTION_NAME, FALLBACK_META_DOC_ID));
      };

      try {
        const chunksColRef = collection(db, COLLECTION_NAME, IMPORT_DOC_ID, CHUNKS_SUBCOLLECTION);
        const chunksSnap = await getDocs(chunksColRef);
        for (let i = 0; i < chunksSnap.docs.length; i += 400) {
          const batch = writeBatch(db);
          chunksSnap.docs.slice(i, i + 400).forEach((d) => batch.delete(d.ref));
          await batch.commit();
        }
        await deleteDoc(doc(db, COLLECTION_NAME, IMPORT_DOC_ID));
      } catch (primaryErr) {
        if (!isPermissionDeniedError(primaryErr)) {
          throw primaryErr;
        }
      }

      try {
        await deleteFromFallbackStore();
      } catch {
        // ignore missing fallback docs
      }

      setMetadata(null);
      setRows([]);
      setSubtotals([]);
      setGrandTotal(null);
      setConfirmDeleteOpen(false);
      notify('تم حذف ملف المبيعات المحفوظ بنجاح.', 'success');
    } catch (err) {
      logTargetSalesFirestoreError(err, OperationType.DELETE, `${COLLECTION_NAME}/${IMPORT_DOC_ID}`);
      notify('تعذر حذف البيانات المحفوظة.', 'error');
    } finally {
      setDeletingData(false);
    }
  };

  // Single-pass analysis for the active date range so all 3 tables stay 100% consistent
  const baseAnalysis = useMemo(() => {
    return analyzeTargetSalesRows({
      rows,
      productsList,
      routes,
      startDate,
      endDate,
    });
  }, [rows, productsList, routes, startDate, endDate]);

  // Filtered analysis for KPIs & Table 3 when rep or category is selected
  const analysis = useMemo(() => {
    if (!repFilter && !categoryFilter) return baseAnalysis;
    return analyzeTargetSalesRows({
      rows,
      productsList,
      routes,
      repFilter,
      categoryFilter,
      startDate,
      endDate,
    });
  }, [rows, productsList, routes, repFilter, categoryFilter, startDate, endDate, baseAnalysis]);

  // Table 1: Reps summary (respects optional category filter & date range, keeps all reps visible to click/switch)
  const repsTableData = useMemo(() => {
    const sourceReps = baseAnalysis.repGroups;
    const list = sourceReps
      .map((rep) => {
        if (!categoryFilter) {
          return {
            delegateName: rep.delegateName,
            categoryCount: rep.categoryCount,
            shopCount: rep.shopCount,
            rowCount: rep.rowCount,
            totalWeightKg: rep.totalWeightKg,
            totalAmount: rep.totalAmount,
            avgCurrentMonthAmount: rep.avgCurrentMonthAmount,
            avgCurrentMonthWeightKg: rep.avgCurrentMonthWeightKg,
          };
        }
        const matchingCat = rep.categories.find((c) => c.categoryName === categoryFilter);
        if (!matchingCat) return null;
        return {
          delegateName: rep.delegateName,
          categoryCount: 1,
          shopCount: matchingCat.shopCount,
          rowCount: matchingCat.rowCount,
          totalWeightKg: matchingCat.totalWeightKg,
          totalAmount: matchingCat.totalAmount,
          avgCurrentMonthAmount: matchingCat.avgCurrentMonthAmount,
          avgCurrentMonthWeightKg: matchingCat.avgCurrentMonthWeightKg,
        };
      })
      .filter((r): r is NonNullable<typeof r> => r !== null)
      .sort((a, b) => {
        const diff = (Number(b.totalAmount) || 0) - (Number(a.totalAmount) || 0);
        if (diff !== 0) return diff;
        return a.delegateName.localeCompare(b.delegateName, 'ar');
      });

    const totals = list.reduce(
      (acc, r) => ({
        shopCount: acc.shopCount + r.shopCount,
        rowCount: acc.rowCount + r.rowCount,
        totalWeightKg: acc.totalWeightKg + r.totalWeightKg,
        totalAmount: acc.totalAmount + r.totalAmount,
        avgCurrentMonthAmount: acc.avgCurrentMonthAmount + r.avgCurrentMonthAmount,
        avgCurrentMonthWeightKg: acc.avgCurrentMonthWeightKg + r.avgCurrentMonthWeightKg,
      }),
      {
        shopCount: 0,
        rowCount: 0,
        totalWeightKg: 0,
        totalAmount: 0,
        avgCurrentMonthAmount: 0,
        avgCurrentMonthWeightKg: 0,
      }
    );
    return { rows: list, totals };
  }, [baseAnalysis.repGroups, categoryFilter]);

  // Table 2: Categories summary (scoped to selected rep if set, keeps all categories visible to click/switch)
  const categoriesTableData = useMemo(() => {
    const orderMap = new Map<string, number>(TARGET_REPORT_CATEGORIES.map((c, idx) => [c, idx]));
    const sourceReps = repFilter
      ? baseAnalysis.repGroups.filter((r) => r.delegateName === repFilter)
      : baseAnalysis.repGroups;

    const map = new Map<
      string,
      {
        categoryName: string;
        shops: Set<string>;
        rowCount: number;
        totalWeightKg: number;
        totalAmount: number;
        avgCurrentMonthAmount: number;
        avgCurrentMonthWeightKg: number;
      }
    >();

    for (const rep of sourceReps) {
      for (const cat of rep.categories) {
        let entry = map.get(cat.categoryName);
        if (!entry) {
          entry = {
            categoryName: cat.categoryName,
            shops: new Set<string>(),
            rowCount: 0,
            totalWeightKg: 0,
            totalAmount: 0,
            avgCurrentMonthAmount: 0,
            avgCurrentMonthWeightKg: 0,
          };
          map.set(cat.categoryName, entry);
        }
        entry.rowCount += cat.rowCount;
        entry.totalWeightKg += cat.totalWeightKg;
        entry.totalAmount += cat.totalAmount;
        entry.avgCurrentMonthAmount += cat.avgCurrentMonthAmount;
        entry.avgCurrentMonthWeightKg += cat.avgCurrentMonthWeightKg;
        for (const s of cat.shops) entry.shops.add(s.customerCode);
      }
    }

    const list = Array.from(map.values())
      .map((c) => ({
        categoryName: c.categoryName,
        shopCount: c.shops.size,
        rowCount: c.rowCount,
        totalWeightKg: c.totalWeightKg,
        totalAmount: c.totalAmount,
        avgCurrentMonthAmount: c.avgCurrentMonthAmount,
        avgCurrentMonthWeightKg: c.avgCurrentMonthWeightKg,
      }))
      .sort((a, b) => {
        const diff = (Number(b.totalAmount) || 0) - (Number(a.totalAmount) || 0);
        if (diff !== 0) return diff;
        const oa = orderMap.get(a.categoryName) ?? 999;
        const ob = orderMap.get(b.categoryName) ?? 999;
        if (oa !== ob) return oa - ob;
        return a.categoryName.localeCompare(b.categoryName, 'ar');
      });

    const totals = list.reduce(
      (acc, c) => ({
        rowCount: acc.rowCount + c.rowCount,
        totalWeightKg: acc.totalWeightKg + c.totalWeightKg,
        totalAmount: acc.totalAmount + c.totalAmount,
        avgCurrentMonthAmount: acc.avgCurrentMonthAmount + c.avgCurrentMonthAmount,
        avgCurrentMonthWeightKg: acc.avgCurrentMonthWeightKg + c.avgCurrentMonthWeightKg,
      }),
      {
        rowCount: 0,
        totalWeightKg: 0,
        totalAmount: 0,
        avgCurrentMonthAmount: 0,
        avgCurrentMonthWeightKg: 0,
      }
    );
    return { rows: list, totals };
  }, [baseAnalysis.repGroups, repFilter]);

  // Table 3: Detailed shops rows (either 1 row per customerCode or flat Rep -> Category -> Shop)
  const shopDetailedRows = useMemo(() => {
    const q = shopSearch.trim().toLowerCase();

    const matchesSearch = (parts: string[]) => {
      if (!q) return true;
      return parts.some((p) => p.toLowerCase().includes(q));
    };

    const getSortVal = (r: {
      totalAmount: number;
      totalWeightKg: number;
      avgCurrentMonthAmount: number;
      avgCurrentMonthWeightKg: number;
      rowCount: number;
    }) => {
      switch (shopSortKey) {
        case 'weight':
          return r.totalWeightKg;
        case 'avgWeight':
          return r.avgCurrentMonthWeightKg;
        case 'avgAmount':
          return r.avgCurrentMonthAmount;
        case 'rows':
          return r.rowCount;
        default:
          return r.totalAmount;
      }
    };

    const sign = shopSortDir === 'desc' ? -1 : 1;

    if (shopTableMode === 'by_shop') {
      const filtered = analysis.shopTotals.filter((s) =>
        matchesSearch([s.customerCode, s.customerName, s.delegateName])
      );
      filtered.sort((a, b) => (getSortVal(a) - getSortVal(b)) * sign);
      const totals = filtered.reduce(
        (acc, s) => ({
          rowCount: acc.rowCount + s.rowCount,
          totalWeightKg: acc.totalWeightKg + s.totalWeightKg,
          totalAmount: acc.totalAmount + s.totalAmount,
          avgCurrentMonthAmount: acc.avgCurrentMonthAmount + s.avgCurrentMonthAmount,
          avgCurrentMonthWeightKg: acc.avgCurrentMonthWeightKg + s.avgCurrentMonthWeightKg,
        }),
        {
          rowCount: 0,
          totalWeightKg: 0,
          totalAmount: 0,
          avgCurrentMonthAmount: 0,
          avgCurrentMonthWeightKg: 0,
        }
      );
      return { mode: 'by_shop' as const, items: filtered, flatItems: [], totals };
    }

    const flat: Array<{
      key: string;
      delegateName: string;
      categoryName: string;
      customerCode: string;
      shopDisplayName: string;
      rowCount: number;
      totalWeightKg: number;
      totalAmount: number;
      avgCurrentMonthAmount: number;
      avgCurrentMonthWeightKg: number;
    }> = [];

    for (const rep of analysis.repGroups) {
      for (const cat of rep.categories) {
        for (const s of cat.shops) {
          if (
            matchesSearch([s.customerCode, s.shopDisplayName, rep.delegateName, cat.categoryName])
          ) {
            flat.push({
              key: `${rep.delegateName}|||${cat.categoryName}|||${s.customerCode}`,
              delegateName: rep.delegateName,
              categoryName: cat.categoryName,
              customerCode: s.customerCode,
              shopDisplayName: s.shopDisplayName,
              rowCount: s.rowCount,
              totalWeightKg: s.totalWeightKg,
              totalAmount: s.totalAmount,
              avgCurrentMonthAmount: s.avgCurrentMonthAmount,
              avgCurrentMonthWeightKg: s.avgCurrentMonthWeightKg,
            });
          }
        }
      }
    }

    flat.sort((a, b) => (getSortVal(a) - getSortVal(b)) * sign);
    const totals = flat.reduce(
      (acc, s) => ({
        rowCount: acc.rowCount + s.rowCount,
        totalWeightKg: acc.totalWeightKg + s.totalWeightKg,
        totalAmount: acc.totalAmount + s.totalAmount,
        avgCurrentMonthAmount: acc.avgCurrentMonthAmount + s.avgCurrentMonthAmount,
        avgCurrentMonthWeightKg: acc.avgCurrentMonthWeightKg + s.avgCurrentMonthWeightKg,
      }),
      {
        rowCount: 0,
        totalWeightKg: 0,
        totalAmount: 0,
        avgCurrentMonthAmount: 0,
        avgCurrentMonthWeightKg: 0,
      }
    );
    return { mode: 'by_category' as const, items: [], flatItems: flat, totals };
  }, [analysis, shopTableMode, shopSearch, shopSortKey, shopSortDir]);

  const toggleShopSort = (key: 'amount' | 'weight' | 'avgAmount' | 'avgWeight' | 'rows') => {
    if (shopSortKey === key) {
      setShopSortDir((prev) => (prev === 'desc' ? 'asc' : 'desc'));
    } else {
      setShopSortKey(key);
      setShopSortDir('desc');
    }
  };

  const baghdadNowInfo = useMemo(() => getBaghdadDateParts(), []);

  const savedVerification = useMemo(() => {
    if (rows.length === 0 || (subtotals.length === 0 && !grandTotal)) return null;
    return verifySubtotals(rows, subtotals, grandTotal);
  }, [rows, subtotals, grandTotal]);

  const headerOptions = useMemo(() => {
    if (!rawWorkbook) return [];
    const headerRow = rawWorkbook.rows[headerRowIndex] || [];
    const maxCols = Math.max(headerRow.length, 1);
    return Array.from({ length: maxCols }, (_, idx) => {
      const title = String(headerRow[idx] ?? '').trim();
      const letter = String.fromCharCode(65 + (idx % 26)) + (idx >= 26 ? Math.floor(idx / 26) : '');
      return { idx, label: title ? `${letter}: ${title}` : `عمود ${letter}` };
    });
  }, [rawWorkbook, headerRowIndex]);

  const handleExportTableAsImage = useCallback(
    async (target: 'reps' | 'categories') => {
      const tableEl =
        target === 'reps' ? repsCaptureTableRef.current : categoriesCaptureTableRef.current;
      if (!tableEl) {
        notify('لا توجد بيانات جدول متاحة للتصدير حالياً.', 'error');
        return;
      }

      setExportingTable(target);
      let wrapper: HTMLDivElement | null = null;
      try {
        const title =
          target === 'reps' ? 'جدول ملخص المندوبين' : 'جدول ملخص الأصناف';
        const subtitleParts: string[] = [];
        if (target === 'reps') {
          subtitleParts.push(`${repsTableData.rows.length} مندوب`);
          if (categoryFilter) subtitleParts.push(`الصنف: ${categoryFilter}`);
        } else {
          subtitleParts.push(`${categoriesTableData.rows.length} صنف`);
          subtitleParts.push(repFilter ? `المندوب: ${repFilter}` : 'جميع المندوبين');
        }
        if (startDate || endDate) {
          subtitleParts.push(`الفترة: ${startDate || '—'} إلى ${endDate || '—'}`);
        }

        wrapper = document.createElement('div');
        wrapper.setAttribute('dir', 'rtl');
        wrapper.style.position = 'fixed';
        wrapper.style.left = '-99999px';
        wrapper.style.top = '0';
        wrapper.style.backgroundColor = '#ffffff';
        wrapper.style.color = '#0f172a';
        wrapper.style.padding = '24px';
        wrapper.style.width = '1120px';
        wrapper.style.fontFamily = 'inherit';
        wrapper.style.boxSizing = 'border-box';

        const header = document.createElement('div');
        header.style.display = 'flex';
        header.style.alignItems = 'flex-start';
        header.style.justifyContent = 'space-between';
        header.style.gap = '16px';
        header.style.paddingBottom = '14px';
        header.style.marginBottom = '14px';
        header.style.borderBottom = '2px solid #0f172a';

        const leftTitle = document.createElement('div');
        const h1 = document.createElement('div');
        h1.textContent = title;
        h1.style.fontSize = '20px';
        h1.style.fontWeight = '800';
        h1.style.color = '#0f172a';
        h1.style.marginBottom = '4px';

        const sub = document.createElement('div');
        sub.textContent = subtitleParts.join(' · ');
        sub.style.fontSize = '12px';
        sub.style.fontWeight = '600';
        sub.style.color = '#475569';
        leftTitle.appendChild(h1);
        leftTitle.appendChild(sub);

        const rightMeta = document.createElement('div');
        rightMeta.style.textAlign = 'left';
        const dLine = document.createElement('div');
        dLine.textContent = `تاريخ التقرير: ${baghdadNowInfo.dateString}`;
        dLine.style.fontSize = '12px';
        dLine.style.fontWeight = '700';
        dLine.style.color = '#0f172a';
        const fLine = document.createElement('div');
        fLine.textContent = `معدل الشهر محسوب على ${baghdadNowInfo.dayOfMonth} يوم (${baghdadNowInfo.monthPrefix})`;
        fLine.style.fontSize = '11px';
        fLine.style.color = '#64748b';
        fLine.style.marginTop = '3px';
        rightMeta.appendChild(dLine);
        rightMeta.appendChild(fLine);

        header.appendChild(leftTitle);
        header.appendChild(rightMeta);
        wrapper.appendChild(header);

        const tableBox = document.createElement('div');
        tableBox.style.border = '1px solid #cbd5e1';
        tableBox.style.borderRadius = '10px';
        tableBox.style.overflow = 'hidden';

        const clone = tableEl.cloneNode(true) as HTMLTableElement;
        clone.style.width = '100%';
        clone.style.minWidth = '100%';
        clone.style.borderCollapse = 'collapse';
        clone.style.fontSize = '12px';
        clone.style.backgroundColor = '#ffffff';
        clone.style.color = '#0f172a';

        // Strip dark-mode / interactive highlight markers & enforce print-ready light executive palette
        clone.querySelectorAll('[data-export-hide="true"]').forEach((el) => el.remove());

        clone.querySelectorAll('thead tr').forEach((tr) => {
          const el = tr as HTMLElement;
          el.style.backgroundColor = '#0f172a';
          el.style.color = '#ffffff';
        });
        clone.querySelectorAll('thead th').forEach((th) => {
          const el = th as HTMLElement;
          el.style.color = '#ffffff';
          el.style.borderColor = '#334155';
          el.style.padding = '10px 10px';
          el.style.fontWeight = '700';
          el.style.whiteSpace = 'nowrap';
        });
        clone.querySelectorAll('tbody tr').forEach((tr, idx) => {
          const el = tr as HTMLElement;
          el.style.backgroundColor = idx % 2 === 0 ? '#ffffff' : '#f8fafc';
          el.style.color = '#0f172a';
        });
        clone.querySelectorAll('tbody td').forEach((td) => {
          const el = td as HTMLElement;
          el.style.borderTop = '1px solid #e2e8f0';
          el.style.padding = '9px 10px';
          if (el.dataset.colGroup === 'weight') {
            el.style.backgroundColor = '#f1f5f9';
            el.style.color = '#0f172a';
          } else if (el.dataset.colGroup === 'amount') {
            el.style.backgroundColor = '#ecfdf5';
            el.style.color = '#065f46';
          } else if (el.dataset.colGroup === 'muted') {
            el.style.color = '#475569';
          } else {
            el.style.color = '#0f172a';
          }
        });
        clone.querySelectorAll('tfoot tr').forEach((tr) => {
          const el = tr as HTMLElement;
          el.style.backgroundColor = '#e2e8f0';
          el.style.color = '#0f172a';
          el.style.borderTop = '2px solid #0f172a';
        });
        clone.querySelectorAll('tfoot td').forEach((td) => {
          const el = td as HTMLElement;
          el.style.padding = '10px 10px';
          el.style.fontWeight = '800';
          if (el.dataset.colGroup === 'amount') {
            el.style.backgroundColor = '#d1fae5';
            el.style.color = '#064e3b';
          } else {
            el.style.color = '#0f172a';
          }
        });

        tableBox.appendChild(clone);
        wrapper.appendChild(tableBox);
        document.body.appendChild(wrapper);

        const canvas = await html2canvas(wrapper, {
          scale: 2,
          useCORS: true,
          backgroundColor: '#ffffff',
          logging: false,
        });

        const blob = await new Promise<Blob | null>((resolve) =>
          canvas.toBlob((b) => resolve(b), 'image/png')
        );
        if (!blob) throw new Error('failed_to_encode_png');

        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = `${target === 'reps' ? 'ملخص_المندوبين' : 'ملخص_الأصناف'}_${baghdadNowInfo.dateString}.png`;
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1500);

        notify(`تم تحميل صورة ${title} بنجاح.`, 'success');
      } catch (err) {
        console.error('Export table image error:', err);
        notify('تعذر تصدير صورة الجدول. يرجى المحاولة مجدداً.', 'error');
      } finally {
        if (wrapper && wrapper.parentNode) wrapper.parentNode.removeChild(wrapper);
        setExportingTable(null);
      }
    },
    [
      repsTableData.rows.length,
      categoriesTableData.rows.length,
      repFilter,
      categoryFilter,
      startDate,
      endDate,
      baghdadNowInfo.dateString,
      baghdadNowInfo.dayOfMonth,
      baghdadNowInfo.monthPrefix,
      notify,
    ]
  );

  // Hard UI guard: never render anything for non-admins
  if (!isStrictAdmin) {
    return null;
  }

  const cardCls = isDarkMode
    ? 'bg-slate-900 border border-slate-800 text-slate-100'
    : 'bg-white border border-slate-200 text-slate-900';
  const mutedText = isDarkMode ? 'text-slate-400' : 'text-slate-500';
  const subtleBg = isDarkMode ? 'bg-slate-800/50' : 'bg-slate-50';
  const borderCls = isDarkMode ? 'border-slate-800' : 'border-slate-200';
  const inputCls = isDarkMode
    ? 'bg-slate-950 border border-slate-700 text-slate-100 focus:border-indigo-500'
    : 'bg-white border border-slate-300 text-slate-900 focus:border-indigo-600';

  const scrollToRef = (ref: React.RefObject<HTMLDivElement | null>) => {
    ref.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };


  return (
    <section className="space-y-4 pb-10" dir="rtl">
      {/* Section Header */}
      <div className={`${cardCls} rounded-xl p-4 flex flex-wrap items-center justify-between gap-3`}>
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-indigo-500/15 text-indigo-600 dark:text-indigo-300 flex items-center justify-center shrink-0">
            <FileSpreadsheet className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-sm sm:text-base font-black flex items-center gap-2 flex-wrap">
              <span>تحليل مبيعات المحلات والأصناف (خاص بالأدمن)</span>
            </h2>
            <p className={`text-[11px] sm:text-xs mt-0.5 ${mutedText}`}>
              رفع ملف مبيعات Excel ومطابقة أكواد العملاء مع المسارات والأصناف من صفحة المنتجات، وتجميع حسب المندوب ← الصنف ← المحل.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={fileInputRef}
            type="file"
            accept=".xlsx,.xls"
            onChange={handleFileChange}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={savingData}
            className="px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-black flex items-center gap-1.5 shadow-sm transition cursor-pointer"
          >
            <Upload className="w-4 h-4" />
            <span>رفع ملف Excel (.xlsx)</span>
          </button>
          <button
            type="button"
            onClick={() => void loadSavedImport()}
            disabled={loadingData}
            className={`px-3 py-2 rounded-xl text-xs font-bold border flex items-center gap-1.5 cursor-pointer ${borderCls} ${subtleBg}`}
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingData ? 'animate-spin' : ''}`} />
            <span>تحديث</span>
          </button>
          {metadata && !confirmDeleteOpen && (
            <button
              type="button"
              onClick={() => setConfirmDeleteOpen(true)}
              disabled={deletingData}
              className="px-3 py-2 rounded-xl text-xs font-bold border border-rose-300 dark:border-rose-500/40 text-rose-600 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-500/10 flex items-center gap-1.5 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>حذف الملف</span>
            </button>
          )}
          {confirmDeleteOpen && (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => void handleDeleteImport()}
                disabled={deletingData}
                className="px-3 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-black flex items-center gap-1 cursor-pointer"
              >
                {deletingData && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>تأكيد الحذف</span>
              </button>
              <button
                type="button"
                onClick={() => setConfirmDeleteOpen(false)}
                className={`px-2.5 py-2 rounded-xl border text-xs font-bold cursor-pointer ${borderCls}`}
              >
                إلغاء
              </button>
            </div>
          )}
        </div>
      </div>

      <>
          {dataError && (
            <div className="rounded-xl border border-rose-300 dark:border-rose-500/40 bg-rose-50 dark:bg-rose-950/30 p-3 text-xs font-bold text-rose-700 dark:text-rose-300 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{dataError}</span>
            </div>
          )}

          {/* Excel Upload Preview & Column Mapping */}
          {rawWorkbook && previewParse && (
            <div className={`${cardCls} rounded-2xl p-4 shadow-md border-2 border-indigo-500/40 space-y-4`}>
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200 dark:border-slate-800">
                <div>
                  <h3 className="text-sm font-black">معاينة الملف وربط الأعمدة قبل الاستيراد</h3>
                  <p className={`text-[11px] ${mutedText}`}>
                    الملف: <strong dir="ltr">{rawWorkbook.fileName}</strong> • عدد الصفوف الخام: {rawWorkbook.rows.length}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setRawWorkbook(null);
                    rawBufferRef.current = null;
                  }}
                  className={`p-1.5 rounded-lg border cursor-pointer ${borderCls}`}
                  title="إلغاء المعاينة"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
                {rawWorkbook.sheetNames.length > 1 && (
                  <label className="space-y-1">
                    <span className="font-bold">ورقة العمل (Sheet)</span>
                    <select
                      value={rawWorkbook.sheetName}
                      onChange={(e) => handleSheetChange(e.target.value)}
                      className={`w-full px-2.5 py-1.5 rounded-xl outline-none ${inputCls}`}
                    >
                      {rawWorkbook.sheetNames.map((name) => (
                        <option key={name} value={name}>
                          {name}
                        </option>
                      ))}
                    </select>
                  </label>
                )}

                <label className="space-y-1">
                  <span className="font-bold">صف العناوين (Header Row)</span>
                  <select
                    value={headerRowIndex}
                    onChange={(e) => handleHeaderRowChange(Number(e.target.value))}
                    className={`w-full px-2.5 py-1.5 rounded-xl outline-none ${inputCls}`}
                  >
                    {Array.from({ length: Math.min(rawWorkbook.rows.length, 15) }, (_, idx) => (
                      <option key={idx} value={idx}>
                        الصف {idx + 1}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              {/* Column mapping dropdowns */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 text-xs">
                {FORECAST_FIELD_META.map((field) => {
                  const selected = columnMapping[field.key];
                  const isMissing = field.required && selected < 0;
                  return (
                    <label key={field.key} className="space-y-1">
                      <span className="font-bold flex items-center gap-1">
                        <span>{field.labelAr}</span>
                        {field.required && <span className="text-rose-500">*</span>}
                      </span>
                      <select
                        value={selected}
                        onChange={(e) =>
                          setColumnMapping((prev) => ({
                            ...prev,
                            [field.key as ForecastFieldKey]: Number(e.target.value),
                          }))
                        }
                        className={`w-full px-2.5 py-1.5 rounded-xl outline-none ${inputCls} ${
                          isMissing ? 'border-rose-500' : ''
                        }`}
                      >
                        <option value={-1}>— غير مربوط —</option>
                        {headerOptions.map((opt) => (
                          <option key={opt.idx} value={opt.idx}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </label>
                  );
                })}
              </div>

              {/* Parse summary badges */}
              <div className="flex flex-wrap items-center gap-2 text-[11px] font-bold">
                <span className="px-2.5 py-1 rounded-lg bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
                  صفوف صالحة: {previewParse.parsed.rows.length}
                </span>
                <span className="px-2.5 py-1 rounded-lg bg-amber-500/15 text-amber-700 dark:text-amber-300">
                  صفوف مجموع فرعي مستبعدة (صفراء): {previewParse.parsed.subtotals.length}
                </span>
                {previewParse.parsed.grandTotal && (
                  <span className="px-2.5 py-1 rounded-lg bg-sky-500/15 text-sky-700 dark:text-sky-300">
                    تم استبعاد صف الإجمالي الكلي
                  </span>
                )}
                <span className={`px-2.5 py-1 rounded-lg ${subtleBg} ${mutedText}`}>
                  صفوف فارغة متجاهلة: {previewParse.parsed.skippedEmptyCount}
                </span>
                {previewParse.parsed.invalidDateCount > 0 && (
                  <span className="px-2.5 py-1 rounded-lg bg-rose-500/15 text-rose-700 dark:text-rose-300">
                    تواريخ غير صالحة: {previewParse.parsed.invalidDateCount}
                  </span>
                )}
                {previewParse.verification.items.length > 0 && (
                  <span
                    className={`px-2.5 py-1 rounded-lg ${
                      previewParse.verification.mismatches.length === 0
                        ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                        : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                    }`}
                  >
                    مطابقة المجاميع الفرعية: {previewParse.verification.matchedCount} /{' '}
                    {previewParse.verification.items.length}
                  </span>
                )}
              </div>

              {/* First 8 parsed preview rows */}
              {previewParse.parsed.rows.length > 0 && (
                <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
                  <table className="w-full text-[11px] min-w-[780px] border-collapse">
                    <thead className={subtleBg}>
                      <tr className={`border-b ${borderCls}`}>
                        <th className="py-1.5 px-2 text-center">صف</th>
                        <th className="py-1.5 px-2 text-right">كود العميل</th>
                        <th className="py-1.5 px-2 text-right">اسم العميل</th>
                        <th className="py-1.5 px-2 text-right">كود المادة</th>
                        <th className="py-1.5 px-2 text-right">الوصف</th>
                        <th className="py-1.5 px-2 text-center">الكمية</th>
                        <th className="py-1.5 px-2 text-center">الوحدة</th>
                        <th className="py-1.5 px-2 text-center">المبلغ (د.ع)</th>
                        <th className="py-1.5 px-2 text-center">التاريخ</th>
                        <th className="py-1.5 px-2 text-center">الوزن (كغم)</th>
                      </tr>
                    </thead>
                    <tbody className={`divide-y ${borderCls}`}>
                      {previewParse.parsed.rows.slice(0, 8).map((r) => (
                        <tr key={r.rowNumber}>
                          <td className={`py-1.5 px-2 text-center ${mutedText}`}>{r.rowNumber}</td>
                          <td className="py-1.5 px-2 font-mono" dir="ltr">
                            {r.customerCode || '—'}
                          </td>
                          <td className="py-1.5 px-2 max-w-[180px] truncate">{r.customerName}</td>
                          <td className="py-1.5 px-2 font-mono" dir="ltr">
                            {r.materialCode || '—'}
                          </td>
                          <td className="py-1.5 px-2 max-w-[200px] truncate">{r.materialDescription}</td>
                          <td className="py-1.5 px-2 text-center tabular-nums">
                            {formatForecastQty(r.quantity)}
                          </td>
                          <td className="py-1.5 px-2 text-center">{r.uom || '—'}</td>
                          <td className="py-1.5 px-2 text-center tabular-nums font-bold">
                            {formatIqd(r.amount)}
                          </td>
                          <td className="py-1.5 px-2 text-center font-mono" dir="ltr">
                            {r.postingDate || 'غير صالح'}
                          </td>
                          <td className="py-1.5 px-2 text-center tabular-nums">
                            {formatForecastWeight(r.netWeight)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setRawWorkbook(null);
                    rawBufferRef.current = null;
                  }}
                  className={`px-3.5 py-2 rounded-xl border text-xs font-bold cursor-pointer ${borderCls}`}
                >
                  إلغاء
                </button>
                <button
                  type="button"
                  onClick={() => void handleConfirmImport()}
                  disabled={savingData || missingRequiredFields.length > 0 || previewParse.parsed.rows.length === 0}
                  className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-black flex items-center gap-1.5 shadow-sm cursor-pointer"
                >
                  {savingData ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <CheckCircle2 className="w-4 h-4" />
                  )}
                  <span>تأكيد الاستيراد والحفظ ({previewParse.parsed.rows.length} صف)</span>
                </button>
              </div>
            </div>
          )}

          {/* Formula & Metadata Banner */}
          <div className={`rounded-2xl border p-3.5 text-xs flex flex-wrap items-center justify-between gap-2 ${
            isDarkMode
              ? 'bg-indigo-950/25 border-indigo-500/30 text-indigo-200'
              : 'bg-indigo-50 border-indigo-200 text-indigo-950'
          }`}>
            <div className="flex items-start gap-2">
              <Info className="w-4 h-4 text-indigo-500 shrink-0 mt-0.5" />
              <div className="space-y-0.5">
                <div className="font-black">
                  معادلة «معدل مبيعات الشهر الحالي» (بتوقيت بغداد Asia/Baghdad):
                </div>
                <div className="text-[11px]">
                  مجموع مبيعات الشهر الحالي ({baghdadNowInfo.monthPrefix}) ÷ عدد الأيام المنقضية من الشهر (
                  <strong>{baghdadNowInfo.dayOfMonth} يوم</strong> حتى تاريخ {baghdadNowInfo.dateString}).
                </div>
              </div>
            </div>
            {metadata && (
              <div className="text-[11px] font-bold flex flex-wrap items-center gap-2">
                <span className="px-2 py-0.5 rounded-lg bg-white/70 dark:bg-slate-900/70">
                  الملف: <span dir="ltr">{metadata.fileName}</span>
                </span>
                <span className="px-2 py-0.5 rounded-lg bg-white/70 dark:bg-slate-900/70">
                  الصفوف: {rows.length}
                </span>
                {metadata.minDate && metadata.maxDate && (
                  <span className="px-2 py-0.5 rounded-lg bg-white/70 dark:bg-slate-900/70" dir="ltr">
                    {metadata.minDate} → {metadata.maxDate}
                  </span>
                )}
                {savedVerification && savedVerification.items.length > 0 && (
                  <span className="px-2 py-0.5 rounded-lg bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
                    تم التحقق من {savedVerification.matchedCount}/{savedVerification.items.length} مجموع فرعي
                  </span>
                )}
              </div>
            )}
          </div>

          {loadingData ? (
            <div className={`${cardCls} rounded-2xl p-8 text-center text-xs font-bold flex items-center justify-center gap-2`}>
              <Loader2 className="w-4 h-4 animate-spin text-indigo-500" />
              <span>جاري تحميل بيانات مبيعات المحلات...</span>
            </div>
          ) : rows.length === 0 ? (
            <div className={`${cardCls} rounded-2xl p-8 text-center space-y-2`}>
              <FileSpreadsheet className="w-8 h-8 mx-auto text-slate-400" />
              <div className="text-sm font-black">لا يوجد ملف مبيعات مستورد حالياً</div>
              <p className={`text-xs ${mutedText}`}>
                اضغط على زر «رفع ملف Excel (.xlsx)» لمعاينة الأعمدة واستيراد بيانات المبيعات وتوزيعها حسب المندوب والصنف والمحل.
              </p>
            </div>
          ) : (
            <>
              {/* Filters + Quick Table Jump */}
              <div className={`${cardCls} rounded-xl p-4 space-y-3`}>
                <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-100 dark:border-slate-800">
                  <div className="flex items-center gap-1.5 text-xs font-bold">
                    <Filter className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
                    <span>تصفية النتائج</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800/80 text-[11px] font-semibold">
                    <button
                      type="button"
                      onClick={() => scrollToRef(repsTableRef)}
                      className="px-2.5 py-1 rounded-md hover:bg-white dark:hover:bg-slate-700 transition-colors cursor-pointer whitespace-nowrap"
                    >
                      1. المندوبون ({repsTableData.rows.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => scrollToRef(categoriesTableRef)}
                      className="px-2.5 py-1 rounded-md hover:bg-white dark:hover:bg-slate-700 transition-colors cursor-pointer whitespace-nowrap"
                    >
                      2. الأصناف ({categoriesTableData.rows.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => scrollToRef(shopsTableRef)}
                      className="px-2.5 py-1 rounded-md hover:bg-white dark:hover:bg-slate-700 transition-colors cursor-pointer whitespace-nowrap"
                    >
                      3. المحلات ({shopTableMode === 'by_shop' ? shopDetailedRows.items.length : shopDetailedRows.flatItems.length})
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
                  <label className="space-y-1">
                    <span className={`font-bold ${mutedText}`}>المندوب</span>
                    <select
                      value={repFilter}
                      onChange={(e) => setRepFilter(e.target.value)}
                      className={`w-full px-2.5 py-1.5 rounded-xl outline-none ${inputCls}`}
                    >
                      <option value="">جميع المندوبين ({analysis.availableReps.length})</option>
                      {analysis.availableReps.map((rep) => (
                        <option key={rep} value={rep}>
                          {rep}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="space-y-1">
                    <span className={`font-bold ${mutedText}`}>الصنف (Category)</span>
                    <select
                      value={categoryFilter}
                      onChange={(e) => setCategoryFilter(e.target.value)}
                      className={`w-full px-2.5 py-1.5 rounded-xl outline-none ${inputCls}`}
                    >
                      <option value="">جميع الأصناف ({analysis.availableCategories.length})</option>
                      {analysis.availableCategories.map((cat) => (
                        <option key={cat} value={cat}>
                          {cat}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="space-y-1">
                    <span className={`font-bold ${mutedText}`}>من تاريخ (اختياري)</span>
                    <input
                      type="date"
                      value={startDate}
                      onChange={(e) => setStartDate(e.target.value)}
                      className={`w-full px-2.5 py-1.5 rounded-xl outline-none ${inputCls}`}
                    />
                  </label>

                  <label className="space-y-1">
                    <span className={`font-bold ${mutedText}`}>إلى تاريخ (اختياري)</span>
                    <div className="flex items-center gap-1.5">
                      <input
                        type="date"
                        value={endDate}
                        onChange={(e) => setEndDate(e.target.value)}
                        className={`w-full px-2.5 py-1.5 rounded-xl outline-none ${inputCls}`}
                      />
                      {(startDate || endDate || repFilter || categoryFilter) && (
                        <button
                          type="button"
                          onClick={() => {
                            setStartDate('');
                            setEndDate('');
                            setRepFilter('');
                            setCategoryFilter('');
                          }}
                          className={`px-2 py-1.5 rounded-xl border text-[11px] font-bold shrink-0 cursor-pointer ${borderCls}`}
                          title="مسح الفلاتر"
                        >
                          مسح
                        </button>
                      )}
                    </div>
                  </label>
                </div>
              </div>

              {/* Flat Single-Elevation KPI Strip */}
              <div className={`${cardCls} rounded-xl grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x lg:divide-x-reverse ${borderCls}`}>
                <div className="p-4">
                  <div className={`text-[11px] font-medium ${mutedText}`}>المندوبون · المحلات</div>
                  <div className="text-base sm:text-lg font-bold mt-1 tabular-nums text-slate-900 dark:text-slate-100">
                    {analysis.grandTotals.repCount} مندوب · {analysis.grandTotals.shopCount} محل
                  </div>
                  <div className={`text-[11px] mt-0.5 tabular-nums ${mutedText}`}>
                    {formatWithCommas(analysis.grandTotals.rowCount)} سطر مطابق
                  </div>
                </div>
                <div className="p-4">
                  <div className={`text-[11px] font-medium ${mutedText}`}>إجمالي الوزن المباع</div>
                  <div className="text-base sm:text-lg font-bold mt-1 tabular-nums text-slate-900 dark:text-slate-100">
                    {formatForecastWeight(analysis.grandTotals.totalWeightKg)} <span className={`text-xs font-normal ${mutedText}`}>كغم</span>
                  </div>
                </div>
                <div className="p-4 bg-emerald-50/40 dark:bg-emerald-950/15">
                  <div className="text-[11px] font-medium text-emerald-800/80 dark:text-emerald-300/80">إجمالي المبلغ (د.ع)</div>
                  <div className="text-base sm:text-lg font-bold mt-1 text-emerald-800 dark:text-emerald-300 tabular-nums">
                    {formatIqd(analysis.grandTotals.totalAmount)}
                  </div>
                </div>
                <div className="p-4">
                  <div className={`text-[11px] font-medium ${mutedText}`}>معدل مبيعات الشهر الحالي</div>
                  <div className="text-base sm:text-lg font-bold mt-1 text-emerald-700 dark:text-emerald-400 tabular-nums">
                    {formatIqd(analysis.grandTotals.avgCurrentMonthAmount)}
                  </div>
                  <div className={`text-[11px] mt-0.5 tabular-nums ${mutedText}`}>
                    {formatForecastWeight(analysis.grandTotals.avgCurrentMonthWeightKg)} كغم/يوم
                  </div>
                </div>
              </div>

              {/* Warning 1: Unmatched customer codes (no guessing) */}
              {analysis.unmatchedCustomers.length > 0 && (
                <div className="rounded-2xl border-2 border-rose-300 dark:border-rose-500/40 bg-rose-50/70 dark:bg-rose-950/20 overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setShowUnmatchedPanel((v) => !v)}
                    className="w-full px-4 py-3 flex items-center justify-between gap-2 text-right cursor-pointer"
                  >
                    <div className="flex items-center gap-2">
                      <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
                      <div>
                        <h3 className="text-xs sm:text-sm font-black text-rose-800 dark:text-rose-200">
                          تحذير: أكواد عملاء بدون مندوب مطابق في صفحة المسارات ({analysis.unmatchedCustomers.length} عميل)
                        </h3>
                        <p className="text-[11px] text-rose-700/80 dark:text-rose-300/80">
                          لم يتم التخمين بالاسم أو الهاتف — هذه الأكواد مستبعدة من مجاميع المندوبين حتى يتم ربطها بكود العميل الصحيح في المسارات.
                        </p>
                      </div>
                    </div>
                    {showUnmatchedPanel ? <ChevronUp className="w-4 h-4 text-rose-500" /> : <ChevronDown className="w-4 h-4 text-rose-500" />}
                  </button>
                  {showUnmatchedPanel && (
                    <div className="overflow-x-auto border-t border-rose-200 dark:border-rose-800/60">
                      <table className="w-full text-[11px] sm:text-xs min-w-[680px] border-collapse">
                        <thead className="bg-rose-100/70 dark:bg-rose-950/60 text-rose-900 dark:text-rose-200">
                          <tr>
                            <th className="py-2 px-3 text-right">كود العميل</th>
                            <th className="py-2 px-3 text-right">اسم العميل في الملف</th>
                            <th className="py-2 px-3 text-center">السبب</th>
                            <th className="py-2 px-3 text-center">الصفوف</th>
                            <th className="py-2 px-3 text-center">الوزن (كغم)</th>
                            <th className="py-2 px-3 text-center">المبلغ (د.ع)</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-rose-200/70 dark:divide-rose-900/50 bg-white/80 dark:bg-slate-900/60">
                          {analysis.unmatchedCustomers.map((u) => (
                            <tr key={u.customerCode}>
                              <td className="py-2 px-3 font-mono font-bold" dir="ltr">{u.customerCode}</td>
                              <td className="py-2 px-3 font-semibold">{u.customerName}</td>
                              <td className="py-2 px-3 text-center">
                                <span className="text-[10px] font-bold px-2 py-0.5 rounded-lg bg-rose-500/15 text-rose-700 dark:text-rose-300">
                                  {u.warningReason}
                                  {u.ambiguousDelegates ? ` (${u.ambiguousDelegates.join('، ')})` : ''}
                                </span>
                              </td>
                              <td className="py-2 px-3 text-center tabular-nums">{u.rowCount}</td>
                              <td className="py-2 px-3 text-center tabular-nums font-bold">
                                {formatForecastWeight(u.totalWeightKg)} كغم
                              </td>
                              <td className="py-2 px-3 text-center tabular-nums font-bold text-rose-700 dark:text-rose-300">
                                {formatIqd(u.totalAmount)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}

              {/* Warning 2: Items with no category */}
              {analysis.uncategorizedItems.length > 0 && (
                <div className="rounded-2xl border-2 border-amber-300 dark:border-amber-500/40 bg-amber-50/70 dark:bg-amber-950/20 overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setShowUncategorizedPanel((v) => !v)}
                    className="w-full px-4 py-3 flex items-center justify-between gap-2 text-right cursor-pointer"
                  >
                    <div className="flex items-center gap-2">
                      <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                      <div>
                        <h3 className="text-xs sm:text-sm font-black text-amber-900 dark:text-amber-200">
                          تحذير: مواد بدون تصنيف (صنف) مطابق في صفحة المنتجات ({analysis.uncategorizedItems.length} مادة)
                        </h3>
                        <p className="text-[11px] text-amber-800/80 dark:text-amber-300/80">
                          يتم أخذ الأصناف مباشرةً من صفحة المنتجات حسب كود المادة (ثم الوصف). المواد التالية لم يُعثر لها على صنف وتم عرضها كتحذير ولم تُحسب صفراً.
                        </p>
                      </div>
                    </div>
                    {showUncategorizedPanel ? <ChevronUp className="w-4 h-4 text-amber-500" /> : <ChevronDown className="w-4 h-4 text-amber-500" />}
                  </button>
                  {showUncategorizedPanel && (
                    <div className="overflow-x-auto border-t border-amber-200 dark:border-amber-800/60">
                      <table className="w-full text-[11px] sm:text-xs min-w-[680px] border-collapse">
                        <thead className="bg-amber-100/70 dark:bg-amber-950/60 text-amber-900 dark:text-amber-200">
                          <tr>
                            <th className="py-2 px-3 text-right">كود المادة</th>
                            <th className="py-2 px-3 text-right">وصف المادة</th>
                            <th className="py-2 px-3 text-center">السبب</th>
                            <th className="py-2 px-3 text-center">الصفوف</th>
                            <th className="py-2 px-3 text-center">الوزن (كغم)</th>
                            <th className="py-2 px-3 text-center">المبلغ (د.ع)</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-amber-200/70 dark:divide-amber-900/50 bg-white/80 dark:bg-slate-900/60">
                          {analysis.uncategorizedItems.map((u) => (
                            <tr key={u.key}>
                              <td className="py-2 px-3 font-mono font-bold" dir="ltr">{u.materialCode}</td>
                              <td className="py-2 px-3 font-semibold">{u.materialDescription}</td>
                              <td className="py-2 px-3 text-center">
                                <span className="text-[10px] font-bold px-2 py-0.5 rounded-lg bg-amber-500/15 text-amber-800 dark:text-amber-300">
                                  {u.warningReason}
                                </span>
                              </td>
                              <td className="py-2 px-3 text-center tabular-nums">{u.rowCount}</td>
                              <td className="py-2 px-3 text-center tabular-nums font-bold">
                                {formatForecastWeight(u.totalWeightKg)} كغم
                              </td>
                              <td className="py-2 px-3 text-center tabular-nums font-bold text-amber-800 dark:text-amber-300">
                                {formatIqd(u.totalAmount)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}

              {/* ============================================================
                  TABLE 1: ملخص المندوبين (Reps Summary Table)
                 ============================================================ */}
              <div ref={repsTableRef} className={`${cardCls} rounded-xl overflow-hidden scroll-mt-20`}>
                <div className="px-4 py-3 flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900">
                  <div className="flex items-center gap-2.5">
                    <div className="w-8 h-8 rounded-lg bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 flex items-center justify-center shrink-0">
                      <Users className="w-4 h-4" />
                    </div>
                    <div>
                      <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                        1. جدول ملخص المندوبين
                      </h3>
                      <p className={`text-[11px] ${mutedText}`}>
                        اضغط على أي مندوب لتصفية جدولي الأصناف والمحلات · {repsTableData.rows.length} مندوب · مرتب من الأعلى مبيعاً بالدينار
                        {categoryFilter ? ` · الصنف: ${categoryFilter}` : ''}
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {repFilter && (
                      <button
                        type="button"
                        onClick={() => {
                          setRepFilter('');
                          setShopVisibleLimit(50);
                        }}
                        className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold cursor-pointer ${borderCls} bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700`}
                      >
                        عرض كل المندوبين
                      </button>
                    )}
                    {repsTableData.rows.length > 0 && (
                      <button
                        type="button"
                        onClick={() => void handleExportTableAsImage('reps')}
                        disabled={exportingTable !== null}
                        className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-slate-100 dark:hover:bg-white text-white dark:text-slate-900 text-[11px] font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50 transition-colors whitespace-nowrap"
                      >
                        {exportingTable === 'reps' ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Download className="w-3.5 h-3.5" />
                        )}
                        <span>تحميل صورة</span>
                      </button>
                    )}
                  </div>
                </div>

                {repsTableData.rows.length === 0 ? (
                  <div className={`p-6 text-center text-xs font-medium ${mutedText}`}>
                    لا توجد بيانات مندوبين مطابقة للفلاتر الحالية.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table
                      ref={repsCaptureTableRef}
                      className="w-full text-xs min-w-[780px] border-collapse"
                    >
                      <thead>
                        <tr className="bg-slate-900 dark:bg-slate-800 text-white border-b border-slate-700">
                          <th className="py-2.5 px-3 text-center w-10 font-bold">#</th>
                          <th className="py-2.5 px-3 text-right font-bold">المندوب</th>
                          <th className="py-2.5 px-3 text-center font-bold">الأصناف</th>
                          <th className="py-2.5 px-3 text-center font-bold">المحلات</th>
                          <th className="py-2.5 px-3 text-center font-bold border-r border-slate-700 bg-slate-800/80 dark:bg-slate-800">
                            إجمالي الوزن (كغم)
                          </th>
                          <th className="py-2.5 px-3 text-center font-bold bg-slate-800/80 dark:bg-slate-800">
                            معدل الوزن (كغم/يوم)
                          </th>
                          <th className="py-2.5 px-3 text-center font-bold border-r border-slate-700 bg-emerald-950/70 dark:bg-emerald-950/60">
                            إجمالي المبلغ (د.ع)
                          </th>
                          <th className="py-2.5 px-3 text-center font-bold bg-emerald-950/70 dark:bg-emerald-950/60">
                            معدل المبيعات (د.ع/يوم)
                          </th>
                        </tr>
                      </thead>
                      <tbody className={`divide-y ${borderCls}`}>
                        {repsTableData.rows.map((rep, idx) => {
                          const active = repFilter === rep.delegateName;
                          const rowBg = active
                            ? 'bg-emerald-100/75 dark:bg-emerald-900/40'
                            : idx % 2 === 0
                            ? 'bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                            : 'bg-slate-50/70 dark:bg-slate-800/25 hover:bg-slate-100/70 dark:hover:bg-slate-800/50';
                          return (
                            <tr
                              key={rep.delegateName}
                              onClick={() => {
                                setRepFilter((prev) =>
                                  prev === rep.delegateName ? '' : rep.delegateName
                                );
                                setShopVisibleLimit(50);
                              }}
                              className={`cursor-pointer transition-colors ${rowBg}`}
                            >
                              <td data-col-group="muted" className={`py-2.5 px-3 text-center tabular-nums ${mutedText}`}>
                                {idx + 1}
                              </td>
                              <td className="py-2.5 px-3 font-bold whitespace-nowrap text-slate-900 dark:text-slate-100">
                                {rep.delegateName}
                                {active && (
                                  <span
                                    data-export-hide="true"
                                    className="mr-2 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300"
                                  >
                                    (محدد)
                                  </span>
                                )}
                              </td>
                              <td data-col-group="muted" className="py-2.5 px-3 text-center tabular-nums text-slate-700 dark:text-slate-300">
                                {rep.categoryCount}
                              </td>
                              <td data-col-group="muted" className="py-2.5 px-3 text-center tabular-nums text-slate-700 dark:text-slate-300">
                                {rep.shopCount}
                              </td>
                              <td
                                data-col-group="weight"
                                className={`py-2.5 px-3 text-center font-semibold tabular-nums whitespace-nowrap border-r ${borderCls} ${
                                  active ? '' : 'bg-slate-50/80 dark:bg-slate-800/25'
                                } text-slate-900 dark:text-slate-100`}
                              >
                                {formatForecastWeight(rep.totalWeightKg)}
                              </td>
                              <td
                                data-col-group="weight"
                                className={`py-2.5 px-3 text-center font-semibold tabular-nums whitespace-nowrap ${
                                  active ? '' : 'bg-slate-50/80 dark:bg-slate-800/25'
                                } text-slate-600 dark:text-slate-300`}
                              >
                                {formatForecastWeight(rep.avgCurrentMonthWeightKg)}
                              </td>
                              <td
                                data-col-group="amount"
                                className={`py-2.5 px-3 text-center font-bold tabular-nums whitespace-nowrap border-r ${borderCls} ${
                                  active ? '' : 'bg-emerald-50/45 dark:bg-emerald-950/20'
                                } text-emerald-800 dark:text-emerald-300`}
                              >
                                {formatIqd(rep.totalAmount)}
                              </td>
                              <td
                                data-col-group="amount"
                                className={`py-2.5 px-3 text-center font-semibold tabular-nums whitespace-nowrap ${
                                  active ? '' : 'bg-emerald-50/45 dark:bg-emerald-950/20'
                                } text-emerald-700 dark:text-emerald-400`}
                              >
                                {formatIqd(rep.avgCurrentMonthAmount)}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                      <tfoot>
                        <tr className="font-bold border-t-2 border-slate-300 dark:border-slate-600 bg-slate-100 dark:bg-slate-800/90 text-slate-900 dark:text-white">
                          <td colSpan={3} className="py-2.5 px-3">
                            الإجمالي ({repsTableData.rows.length} مندوب)
                          </td>
                          <td className="py-2.5 px-3 text-center tabular-nums">
                            {repsTableData.totals.shopCount}
                          </td>
                          <td className={`py-2.5 px-3 text-center tabular-nums whitespace-nowrap border-r border-slate-300 dark:border-slate-600`}>
                            {formatForecastWeight(repsTableData.totals.totalWeightKg)}
                          </td>
                          <td className="py-2.5 px-3 text-center tabular-nums whitespace-nowrap text-slate-700 dark:text-slate-200">
                            {formatForecastWeight(repsTableData.totals.avgCurrentMonthWeightKg)}
                          </td>
                          <td
                            data-col-group="amount"
                            className="py-2.5 px-3 text-center tabular-nums whitespace-nowrap border-r border-slate-300 dark:border-slate-600 bg-emerald-100/75 dark:bg-emerald-950/50 text-emerald-900 dark:text-emerald-200"
                          >
                            {formatIqd(repsTableData.totals.totalAmount)}
                          </td>
                          <td
                            data-col-group="amount"
                            className="py-2.5 px-3 text-center tabular-nums whitespace-nowrap bg-emerald-100/75 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-300"
                          >
                            {formatIqd(repsTableData.totals.avgCurrentMonthAmount)}
                          </td>
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                )}
              </div>

              {/* ============================================================
                  TABLE 2: ملخص الأصناف (Categories Summary Table)
                 ============================================================ */}
              <div ref={categoriesTableRef} className={`${cardCls} rounded-xl overflow-hidden scroll-mt-20`}>
                <div className="px-4 py-3 flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900">
                  <div className="flex items-center gap-2.5">
                    <div className="w-8 h-8 rounded-lg bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 flex items-center justify-center shrink-0">
                      <Layers className="w-4 h-4" />
                    </div>
                    <div>
                      <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                        2. جدول ملخص الأصناف
                      </h3>
                      <p className={`text-[11px] ${mutedText}`}>
                        اضغط على أي صنف لتصفية جدول المحلات · {categoriesTableData.rows.length} صنف · مرتب من الأعلى مبيعاً بالدينار
                        {repFilter ? ` · للمندوب: ${repFilter}` : ' · لجميع المندوبين'}
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {categoryFilter && (
                      <button
                        type="button"
                        onClick={() => {
                          setCategoryFilter('');
                          setShopVisibleLimit(50);
                        }}
                        className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold cursor-pointer ${borderCls} bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700`}
                      >
                        عرض كل الأصناف
                      </button>
                    )}
                    {categoriesTableData.rows.length > 0 && (
                      <button
                        type="button"
                        onClick={() => void handleExportTableAsImage('categories')}
                        disabled={exportingTable !== null}
                        className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-slate-100 dark:hover:bg-white text-white dark:text-slate-900 text-[11px] font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50 transition-colors whitespace-nowrap"
                      >
                        {exportingTable === 'categories' ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Download className="w-3.5 h-3.5" />
                        )}
                        <span>تحميل صورة</span>
                      </button>
                    )}
                  </div>
                </div>

                {categoriesTableData.rows.length === 0 ? (
                  <div className={`p-6 text-center text-xs font-medium ${mutedText}`}>
                    لا توجد أصناف مطابقة للفلاتر الحالية.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table
                      ref={categoriesCaptureTableRef}
                      className="w-full text-xs min-w-[780px] border-collapse"
                    >
                      <thead>
                        <tr className="bg-slate-900 dark:bg-slate-800 text-white border-b border-slate-700">
                          <th className="py-2.5 px-3 text-center w-10 font-bold">#</th>
                          <th className="py-2.5 px-3 text-right font-bold">الصنف</th>
                          <th className="py-2.5 px-3 text-center font-bold">المحلات</th>
                          <th className="py-2.5 px-3 text-center font-bold">السطور</th>
                          <th className="py-2.5 px-3 text-center font-bold border-r border-slate-700 bg-slate-800/80 dark:bg-slate-800">
                            إجمالي الوزن (كغم)
                          </th>
                          <th className="py-2.5 px-3 text-center font-bold bg-slate-800/80 dark:bg-slate-800">
                            معدل الوزن (كغم/يوم)
                          </th>
                          <th className="py-2.5 px-3 text-center font-bold border-r border-slate-700 bg-emerald-950/70 dark:bg-emerald-950/60">
                            إجمالي المبلغ (د.ع)
                          </th>
                          <th className="py-2.5 px-3 text-center font-bold bg-emerald-950/70 dark:bg-emerald-950/60">
                            معدل المبيعات (د.ع/يوم)
                          </th>
                        </tr>
                      </thead>
                      <tbody className={`divide-y ${borderCls}`}>
                        {categoriesTableData.rows.map((cat, idx) => {
                          const active = categoryFilter === cat.categoryName;
                          const rowBg = active
                            ? 'bg-emerald-100/75 dark:bg-emerald-900/40'
                            : idx % 2 === 0
                            ? 'bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                            : 'bg-slate-50/70 dark:bg-slate-800/25 hover:bg-slate-100/70 dark:hover:bg-slate-800/50';
                          return (
                            <tr
                              key={cat.categoryName}
                              onClick={() => {
                                setCategoryFilter((prev) =>
                                  prev === cat.categoryName ? '' : cat.categoryName
                                );
                                setShopVisibleLimit(50);
                              }}
                              className={`cursor-pointer transition-colors ${rowBg}`}
                            >
                              <td data-col-group="muted" className={`py-2.5 px-3 text-center tabular-nums ${mutedText}`}>
                                {idx + 1}
                              </td>
                              <td className="py-2.5 px-3 font-bold whitespace-nowrap text-slate-900 dark:text-slate-100">
                                {cat.categoryName}
                                {active && (
                                  <span
                                    data-export-hide="true"
                                    className="mr-2 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300"
                                  >
                                    (محدد)
                                  </span>
                                )}
                              </td>
                              <td data-col-group="muted" className="py-2.5 px-3 text-center tabular-nums text-slate-700 dark:text-slate-300">
                                {cat.shopCount}
                              </td>
                              <td data-col-group="muted" className="py-2.5 px-3 text-center tabular-nums text-slate-600 dark:text-slate-400">
                                {formatWithCommas(cat.rowCount)}
                              </td>
                              <td
                                data-col-group="weight"
                                className={`py-2.5 px-3 text-center font-semibold tabular-nums whitespace-nowrap border-r ${borderCls} ${
                                  active ? '' : 'bg-slate-50/80 dark:bg-slate-800/25'
                                } text-slate-900 dark:text-slate-100`}
                              >
                                {formatForecastWeight(cat.totalWeightKg)}
                              </td>
                              <td
                                data-col-group="weight"
                                className={`py-2.5 px-3 text-center font-semibold tabular-nums whitespace-nowrap ${
                                  active ? '' : 'bg-slate-50/80 dark:bg-slate-800/25'
                                } text-slate-600 dark:text-slate-300`}
                              >
                                {formatForecastWeight(cat.avgCurrentMonthWeightKg)}
                              </td>
                              <td
                                data-col-group="amount"
                                className={`py-2.5 px-3 text-center font-bold tabular-nums whitespace-nowrap border-r ${borderCls} ${
                                  active ? '' : 'bg-emerald-50/45 dark:bg-emerald-950/20'
                                } text-emerald-800 dark:text-emerald-300`}
                              >
                                {formatIqd(cat.totalAmount)}
                              </td>
                              <td
                                data-col-group="amount"
                                className={`py-2.5 px-3 text-center font-semibold tabular-nums whitespace-nowrap ${
                                  active ? '' : 'bg-emerald-50/45 dark:bg-emerald-950/20'
                                } text-emerald-700 dark:text-emerald-400`}
                              >
                                {formatIqd(cat.avgCurrentMonthAmount)}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                      <tfoot>
                        <tr className="font-bold border-t-2 border-slate-300 dark:border-slate-600 bg-slate-100 dark:bg-slate-800/90 text-slate-900 dark:text-white">
                          <td colSpan={3} className="py-2.5 px-3">
                            إجمالي الأصناف ({categoriesTableData.rows.length} صنف)
                          </td>
                          <td className="py-2.5 px-3 text-center tabular-nums">
                            {formatWithCommas(categoriesTableData.totals.rowCount)}
                          </td>
                          <td className="py-2.5 px-3 text-center tabular-nums whitespace-nowrap border-r border-slate-300 dark:border-slate-600">
                            {formatForecastWeight(categoriesTableData.totals.totalWeightKg)}
                          </td>
                          <td className="py-2.5 px-3 text-center tabular-nums whitespace-nowrap text-slate-700 dark:text-slate-200">
                            {formatForecastWeight(categoriesTableData.totals.avgCurrentMonthWeightKg)}
                          </td>
                          <td
                            data-col-group="amount"
                            className="py-2.5 px-3 text-center tabular-nums whitespace-nowrap border-r border-slate-300 dark:border-slate-600 bg-emerald-100/75 dark:bg-emerald-950/50 text-emerald-900 dark:text-emerald-200"
                          >
                            {formatIqd(categoriesTableData.totals.totalAmount)}
                          </td>
                          <td
                            data-col-group="amount"
                            className="py-2.5 px-3 text-center tabular-nums whitespace-nowrap bg-emerald-100/75 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-300"
                          >
                            {formatIqd(categoriesTableData.totals.avgCurrentMonthAmount)}
                          </td>
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                )}
              </div>

              {/* ============================================================
                  TABLE 3: جدول المحلات (Shops Summary & Per-Category Breakdown)
                 ============================================================ */}
              <div ref={shopsTableRef} className={`${cardCls} rounded-xl overflow-hidden scroll-mt-20`}>
                <div className="px-4 py-3 flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900">
                  <div className="flex items-center gap-2.5">
                    <div className="w-8 h-8 rounded-lg bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 flex items-center justify-center shrink-0">
                      <Store className="w-4 h-4" />
                    </div>
                    <div>
                      <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                        3. جدول مبيعات المحلات
                      </h3>
                      <p className={`text-[11px] ${mutedText}`}>
                        {repFilter ? `المندوب: ${repFilter}` : 'كل المندوبين'} ·{' '}
                        {categoryFilter ? `الصنف: ${categoryFilter}` : 'كل الأصناف'} ·{' '}
                        {shopTableMode === 'by_shop'
                          ? `${shopDetailedRows.items.length} محل`
                          : `${shopDetailedRows.flatItems.length} سطر (محل × صنف)`}
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <div className="flex items-center p-1 rounded-lg bg-slate-200/70 dark:bg-slate-800 text-[11px] font-semibold">
                      <button
                        type="button"
                        onClick={() => {
                          setShopTableMode('by_shop');
                          setShopVisibleLimit(50);
                        }}
                        className={`px-2.5 py-1 rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                          shopTableMode === 'by_shop'
                            ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 shadow-xs'
                            : mutedText
                        }`}
                      >
                        ملخص لكل محل
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setShopTableMode('by_category');
                          setShopVisibleLimit(50);
                        }}
                        className={`px-2.5 py-1 rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                          shopTableMode === 'by_category'
                            ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 shadow-xs'
                            : mutedText
                        }`}
                      >
                        مفصل حسب الصنف
                      </button>
                    </div>

                    <div className="relative min-w-[200px] sm:min-w-[240px]">
                      <Search className={`w-3.5 h-3.5 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none ${mutedText}`} />
                      <input
                        type="text"
                        value={shopSearch}
                        onChange={(e) => {
                          setShopSearch(e.target.value);
                          setShopVisibleLimit(50);
                        }}
                        placeholder="بحث بكود العميل أو اسم المحل..."
                        className={`w-full pr-8 pl-2.5 py-1.5 rounded-lg text-xs outline-none ${inputCls}`}
                      />
                    </div>
                  </div>
                </div>

                {(shopTableMode === 'by_shop'
                  ? shopDetailedRows.items.length === 0
                  : shopDetailedRows.flatItems.length === 0) ? (
                  <div className={`p-6 text-center text-xs font-medium ${mutedText}`}>
                    لا توجد محلات مطابقة للبحث أو الفلاتر الحالية.
                  </div>
                ) : (
                  <>
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs min-w-[900px] border-collapse">
                        <thead>
                          <tr className="bg-slate-900 dark:bg-slate-800 text-white border-b border-slate-700">
                            <th className="py-2.5 px-3 text-center w-10 font-bold">#</th>
                            <th className="py-2.5 px-3 text-right font-bold">كود العميل</th>
                            <th className="py-2.5 px-3 text-right font-bold">اسم المحل</th>
                            <th className="py-2.5 px-3 text-right font-bold">المندوب</th>
                            {shopTableMode === 'by_category' && (
                              <th className="py-2.5 px-3 text-right font-bold">الصنف</th>
                            )}
                            <th className="py-2.5 px-3 text-center font-bold">
                              <button
                                type="button"
                                onClick={() => toggleShopSort('rows')}
                                className="inline-flex items-center gap-1 cursor-pointer hover:text-slate-200"
                              >
                                <span>السطور</span>
                                <ArrowUpDown className="w-3 h-3 opacity-80" />
                              </button>
                            </th>
                            <th className="py-2.5 px-3 text-center font-bold border-r border-slate-700 bg-slate-800/80 dark:bg-slate-800">
                              <button
                                type="button"
                                onClick={() => toggleShopSort('weight')}
                                className="inline-flex items-center gap-1 cursor-pointer hover:text-slate-200"
                              >
                                <span>إجمالي الوزن (كغم)</span>
                                <ArrowUpDown className="w-3 h-3 opacity-80" />
                              </button>
                            </th>
                            <th className="py-2.5 px-3 text-center font-bold bg-slate-800/80 dark:bg-slate-800">
                              <button
                                type="button"
                                onClick={() => toggleShopSort('avgWeight')}
                                className="inline-flex items-center gap-1 cursor-pointer hover:text-slate-200"
                              >
                                <span>معدل الوزن (كغم/يوم)</span>
                                <ArrowUpDown className="w-3 h-3 opacity-80" />
                              </button>
                            </th>
                            <th className="py-2.5 px-3 text-center font-bold border-r border-slate-700 bg-emerald-950/70 dark:bg-emerald-950/60">
                              <button
                                type="button"
                                onClick={() => toggleShopSort('amount')}
                                className="inline-flex items-center gap-1 cursor-pointer hover:text-emerald-200"
                              >
                                <span>إجمالي المبلغ (د.ع)</span>
                                <ArrowUpDown className="w-3 h-3 opacity-80" />
                              </button>
                            </th>
                            <th className="py-2.5 px-3 text-center font-bold bg-emerald-950/70 dark:bg-emerald-950/60">
                              <button
                                type="button"
                                onClick={() => toggleShopSort('avgAmount')}
                                className="inline-flex items-center gap-1 cursor-pointer hover:text-emerald-200"
                              >
                                <span>معدل المبيعات (د.ع/يوم)</span>
                                <ArrowUpDown className="w-3 h-3 opacity-80" />
                              </button>
                            </th>
                          </tr>
                        </thead>
                        <tbody className={`divide-y ${borderCls}`}>
                          {shopTableMode === 'by_shop'
                            ? shopDetailedRows.items.slice(0, shopVisibleLimit).map((s, idx) => (
                                <tr
                                  key={s.customerCode}
                                  className={
                                    idx % 2 === 0
                                      ? 'bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                                      : 'bg-slate-50/70 dark:bg-slate-800/25 hover:bg-slate-100/70 dark:hover:bg-slate-800/50'
                                  }
                                >
                                  <td className={`py-2 px-3 text-center tabular-nums ${mutedText}`}>
                                    {idx + 1}
                                  </td>
                                  <td className="py-2 px-3 font-mono text-[11px] text-slate-700 dark:text-slate-300" dir="ltr">
                                    {s.customerCode}
                                  </td>
                                  <td className="py-2 px-3 font-semibold text-slate-900 dark:text-slate-100">
                                    {s.customerName}
                                  </td>
                                  <td className="py-2 px-3 whitespace-nowrap text-slate-700 dark:text-slate-300">
                                    {s.delegateName}
                                  </td>
                                  <td className={`py-2 px-3 text-center tabular-nums ${mutedText}`}>
                                    {s.rowCount}
                                  </td>
                                  <td className={`py-2 px-3 text-center font-semibold tabular-nums whitespace-nowrap border-r ${borderCls} bg-slate-50/80 dark:bg-slate-800/25 text-slate-900 dark:text-slate-100`}>
                                    {formatForecastWeight(s.totalWeightKg)}
                                  </td>
                                  <td className="py-2 px-3 text-center font-semibold tabular-nums whitespace-nowrap bg-slate-50/80 dark:bg-slate-800/25 text-slate-600 dark:text-slate-300">
                                    {formatForecastWeight(s.avgCurrentMonthWeightKg)}
                                  </td>
                                  <td className={`py-2 px-3 text-center font-bold tabular-nums whitespace-nowrap border-r ${borderCls} bg-emerald-50/45 dark:bg-emerald-950/20 text-emerald-800 dark:text-emerald-300`}>
                                    {formatIqd(s.totalAmount)}
                                  </td>
                                  <td className="py-2 px-3 text-center font-semibold tabular-nums whitespace-nowrap bg-emerald-50/45 dark:bg-emerald-950/20 text-emerald-700 dark:text-emerald-400">
                                    {formatIqd(s.avgCurrentMonthAmount)}
                                  </td>
                                </tr>
                              ))
                            : shopDetailedRows.flatItems.slice(0, shopVisibleLimit).map((s, idx) => (
                                <tr
                                  key={s.key}
                                  className={
                                    idx % 2 === 0
                                      ? 'bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                                      : 'bg-slate-50/70 dark:bg-slate-800/25 hover:bg-slate-100/70 dark:hover:bg-slate-800/50'
                                  }
                                >
                                  <td className={`py-2 px-3 text-center tabular-nums ${mutedText}`}>
                                    {idx + 1}
                                  </td>
                                  <td className="py-2 px-3 font-mono text-[11px] text-slate-700 dark:text-slate-300" dir="ltr">
                                    {s.customerCode}
                                  </td>
                                  <td className="py-2 px-3 font-semibold text-slate-900 dark:text-slate-100">
                                    {s.shopDisplayName}
                                  </td>
                                  <td className="py-2 px-3 whitespace-nowrap text-slate-700 dark:text-slate-300">
                                    {s.delegateName}
                                  </td>
                                  <td className="py-2 px-3 whitespace-nowrap font-medium text-slate-700 dark:text-slate-200">
                                    {s.categoryName}
                                  </td>
                                  <td className={`py-2 px-3 text-center tabular-nums ${mutedText}`}>
                                    {s.rowCount}
                                  </td>
                                  <td className={`py-2 px-3 text-center font-semibold tabular-nums whitespace-nowrap border-r ${borderCls} bg-slate-50/80 dark:bg-slate-800/25 text-slate-900 dark:text-slate-100`}>
                                    {formatForecastWeight(s.totalWeightKg)}
                                  </td>
                                  <td className="py-2 px-3 text-center font-semibold tabular-nums whitespace-nowrap bg-slate-50/80 dark:bg-slate-800/25 text-slate-600 dark:text-slate-300">
                                    {formatForecastWeight(s.avgCurrentMonthWeightKg)}
                                  </td>
                                  <td className={`py-2 px-3 text-center font-bold tabular-nums whitespace-nowrap border-r ${borderCls} bg-emerald-50/45 dark:bg-emerald-950/20 text-emerald-800 dark:text-emerald-300`}>
                                    {formatIqd(s.totalAmount)}
                                  </td>
                                  <td className="py-2 px-3 text-center font-semibold tabular-nums whitespace-nowrap bg-emerald-50/45 dark:bg-emerald-950/20 text-emerald-700 dark:text-emerald-400">
                                    {formatIqd(s.avgCurrentMonthAmount)}
                                  </td>
                                </tr>
                              ))}
                        </tbody>
                        <tfoot>
                          <tr className="font-bold border-t-2 border-slate-300 dark:border-slate-600 bg-slate-100 dark:bg-slate-800/90 text-slate-900 dark:text-white">
                            <td
                              colSpan={shopTableMode === 'by_category' ? 5 : 4}
                              className="py-2.5 px-3"
                            >
                              إجمالي النتائج المعروضة والمصفّاة (
                              {shopTableMode === 'by_shop'
                                ? `${shopDetailedRows.items.length} محل`
                                : `${shopDetailedRows.flatItems.length} سطر`}
                              )
                            </td>
                            <td className="py-2.5 px-3 text-center tabular-nums">
                              {formatWithCommas(shopDetailedRows.totals.rowCount)}
                            </td>
                            <td className="py-2.5 px-3 text-center tabular-nums whitespace-nowrap border-r border-slate-300 dark:border-slate-600">
                              {formatForecastWeight(shopDetailedRows.totals.totalWeightKg)}
                            </td>
                            <td className="py-2.5 px-3 text-center tabular-nums whitespace-nowrap text-slate-700 dark:text-slate-200">
                              {formatForecastWeight(shopDetailedRows.totals.avgCurrentMonthWeightKg)}
                            </td>
                            <td className="py-2.5 px-3 text-center tabular-nums whitespace-nowrap border-r border-slate-300 dark:border-slate-600 bg-emerald-100/75 dark:bg-emerald-950/50 text-emerald-900 dark:text-emerald-200">
                              {formatIqd(shopDetailedRows.totals.totalAmount)}
                            </td>
                            <td className="py-2.5 px-3 text-center tabular-nums whitespace-nowrap bg-emerald-100/75 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-300">
                              {formatIqd(shopDetailedRows.totals.avgCurrentMonthAmount)}
                            </td>
                          </tr>
                        </tfoot>
                      </table>
                    </div>

                    {/* Pagination Controls */}
                    {(() => {
                      const totalCount =
                        shopTableMode === 'by_shop'
                          ? shopDetailedRows.items.length
                          : shopDetailedRows.flatItems.length;
                      if (totalCount <= 50) return null;
                      return (
                        <div className={`px-4 py-2.5 border-t ${borderCls} flex flex-wrap items-center justify-between gap-2 text-[11px]`}>
                          <span className={mutedText}>
                            يتم عرض {Math.min(shopVisibleLimit, totalCount)} من أصل {totalCount}
                          </span>
                          <div className="flex items-center gap-2 font-semibold">
                            {shopVisibleLimit < totalCount && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => setShopVisibleLimit((v) => v + 50)}
                                  className={`px-3 py-1 rounded-lg border cursor-pointer ${borderCls} ${subtleBg}`}
                                >
                                  عرض +50
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setShopVisibleLimit(totalCount)}
                                  className="px-3 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white cursor-pointer"
                                >
                                  عرض الكل ({totalCount})
                                </button>
                              </>
                            )}
                            {shopVisibleLimit > 50 && (
                              <button
                                type="button"
                                onClick={() => setShopVisibleLimit(50)}
                                className={`px-3 py-1 rounded-lg border cursor-pointer ${borderCls}`}
                              >
                                طي إلى 50
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })()}
                  </>
                )}
              </div>
            </>
          )}
      </>
    </section>
  );
};

export default TargetSalesByShopSection;
