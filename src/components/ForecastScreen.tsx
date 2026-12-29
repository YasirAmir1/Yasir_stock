import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  writeBatch,
  deleteDoc,
} from 'firebase/firestore';
import * as XLSX from 'xlsx';
import {
  Upload,
  Download,
  FileSpreadsheet,
  Calendar,
  Filter,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Trash2,
  RefreshCw,
  Package,
  Users,
  X,
  Info,
} from 'lucide-react';
import { useSales } from '../context/SalesContext';
import { db } from '../lib/firebase';
import {
  FORECAST_FIELD_META,
  autoDetectColumnMapping,
  buildForecastImportChunks,
  buildForecastMetadataDoc,
  enrichForecastRows,
  filterEnrichedForecastRows,
  formatForecastAmount,
  formatForecastQty,
  formatForecastWeight,
  getMaterialKey,
  groupForecastByMaterial,
  parseForecastChunks,
  parseForecastSheet,
  readForecastWorkbookFromBuffer,
  summarizeForecastProductsByChannel,
  verifySubtotals,
  type ForecastColumnMapping,
  type ForecastFieldKey,
  type ForecastGrandTotalRow,
  type ForecastImportMetadataDoc,
  type ForecastRawWorkbook,
  type ForecastRow,
  type ForecastSubtotalRow,
  type RouteMatchMethod,
} from '../utils/forecastImport';

const PRIMARY_ADMIN_EMAIL = 'yasiramirit@gmail.com';
const IMPORT_DOC_ID = 'current';
const COLLECTION_NAME = 'forecast_imports';
const CHUNKS_SUBCOLLECTION = 'chunks';
const FALLBACK_COLLECTION_NAME = 'report_snapshots';
const FALLBACK_META_DOC_ID = 'forecast_import_current';
const FALLBACK_CHUNK_PREFIX = 'forecast_import_chunk_';
const FORECAST_TABLE_PAGE_SIZE = 15;

const isPermissionDeniedError = (err: unknown): boolean => {
  const code = (err as { code?: string })?.code;
  const msg = String((err as Error)?.message || '').toLowerCase();
  return code === 'permission-denied' || msg.includes('missing or insufficient permissions');
};

const ROUTE_METHOD_LABEL: Record<RouteMatchMethod, string> = {
  id: 'كود العميل',
  phone: 'رقم الهاتف',
  name: 'الاسم',
  none: 'غير مطابق',
};

const ROUTE_METHOD_CLASS = (method: RouteMatchMethod, isDark: boolean): string => {
  if (method === 'id') {
    return isDark
      ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
      : 'bg-emerald-50 text-emerald-700 border border-emerald-200';
  }
  if (method === 'phone') {
    return isDark
      ? 'bg-sky-500/15 text-sky-300 border border-sky-500/30'
      : 'bg-sky-50 text-sky-700 border border-sky-200';
  }
  if (method === 'name') {
    return isDark
      ? 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
      : 'bg-amber-50 text-amber-700 border border-amber-200';
  }
  return isDark
    ? 'bg-rose-500/15 text-rose-300 border border-rose-500/30'
    : 'bg-rose-50 text-rose-700 border border-rose-200';
};

export const ForecastScreen: React.FC = () => {
  const { currentUser, productsList, routes, isDarkMode, addToast } = useSales();

  const notify = useCallback(
    (message: string, type: 'success' | 'info' | 'reminder' = 'info') => {
      addToast({
        title: type === 'success' ? 'تم بنجاح' : type === 'reminder' ? 'تنبيه' : 'معلومة',
        message,
        type,
      });
    },
    [addToast]
  );

  const isDataEntry = Boolean(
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
      currentUser?.email === PRIMARY_ADMIN_EMAIL) &&
      !isDataEntry
  );


  // Persisted forecast data loaded from Firestore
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
  const [dateMode, setDateMode] = useState<'all' | 'single' | 'range'>('all');
  const [singleDate, setSingleDate] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [delegateFilter, setDelegateFilter] = useState('');
  const [materialFilter, setMaterialFilter] = useState('');

  // Collapsible UI sections & pagination
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({});
  const [allExpanded, setAllExpanded] = useState(true);
  const [visibleRowsLimit, setVisibleRowsLimit] = useState<number>(FORECAST_TABLE_PAGE_SIZE);
  const [showSubtotalDetails, setShowSubtotalDetails] = useState(true);
  const [showMissingProducts, setShowMissingProducts] = useState(true);
  const [showUnmatchedShops, setShowUnmatchedShops] = useState(true);
  const [showChannelSummaryTable, setShowChannelSummaryTable] = useState(true);
  const [channelTableSearch, setChannelTableSearch] = useState('');
  const [channelVisibleLimit, setChannelVisibleLimit] = useState<number>(FORECAST_TABLE_PAGE_SIZE);
  const [channelAverageDaysInput, setChannelAverageDaysInput] = useState<string>(() => {
    try {
      const saved = localStorage.getItem('forecast_channel_avg_days_v2');
      const parsed = saved ? Number.parseInt(saved, 10) : NaN;
      return Number.isFinite(parsed) && parsed > 0 ? String(parsed) : '7';
    } catch {
      return '7';
    }
  });

  const safeChannelAverageDays = useMemo(() => {
    const parsed = Number.parseInt(channelAverageDaysInput, 10);
    if (!Number.isFinite(parsed) || parsed <= 0) return 7;
    return Math.min(3650, parsed);
  }, [channelAverageDaysInput]);

  const applyLoadedForecast = useCallback(
    (metaData: ForecastImportMetadataDoc, loadedRows: ForecastRow[]) => {
      let parsedSubtotals: ForecastSubtotalRow[] = [];
      if (metaData.subtotalsJson) {
        try {
          const s = JSON.parse(metaData.subtotalsJson);
          if (Array.isArray(s)) parsedSubtotals = s;
        } catch {
          parsedSubtotals = [];
        }
      }

      let parsedGrandTotal: ForecastGrandTotalRow | null = null;
      if (metaData.grandTotalJson) {
        try {
          const g = JSON.parse(metaData.grandTotalJson);
          if (g && typeof g === 'object') parsedGrandTotal = g;
        } catch {
          parsedGrandTotal = null;
        }
      }

      setMetadata(metaData);
      setRows(loadedRows);
      setSubtotals(parsedSubtotals);
      setGrandTotal(parsedGrandTotal);

      if (metaData.minDate && metaData.maxDate) {
        setStartDate((prev) => prev || metaData.minDate || '');
        setEndDate((prev) => prev || metaData.maxDate || '');
        setSingleDate((prev) => prev || metaData.maxDate || '');
      }
    },
    []
  );

  // Load saved forecast from Firestore for app Admin (with report_snapshots fallback if needed)
  const loadSavedForecast = useCallback(async () => {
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
        chunkSnaps.filter((s) => s.exists()).map((s) => s.data())
      );
      applyLoadedForecast(fbMeta, loadedRows);
      return true;
    };

    try {
      let loaded = false;
      try {
        const metaRef = doc(db, COLLECTION_NAME, IMPORT_DOC_ID);
        const metaSnap = await getDoc(metaRef);
        if (metaSnap.exists()) {
          const metaData = metaSnap.data() as ForecastImportMetadataDoc;
          const chunksSnap = await getDocs(
            collection(db, COLLECTION_NAME, IMPORT_DOC_ID, CHUNKS_SUBCOLLECTION)
          );
          const loadedRows = parseForecastChunks(chunksSnap.docs.map((d) => d.data()));
          applyLoadedForecast(metaData, loadedRows);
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
      const message = err instanceof Error ? err.message : 'تعذر تحميل بيانات الفوركاست من قاعدة البيانات.';
      setDataError(message);
    } finally {
      setLoadingData(false);
    }
  }, [isStrictAdmin, applyLoadedForecast]);

  useEffect(() => {
    if (isStrictAdmin) {
      void loadSavedForecast();
    }
  }, [isStrictAdmin, loadSavedForecast]);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!/\.xlsx?$/i.test(file.name)) {
      notify('يرجى اختيار ملف إكسل بصيغة .xlsx أو .xls فقط.', 'reminder');
      return;
    }

    try {
      const buffer = await file.arrayBuffer();
      rawBufferRef.current = buffer;
      const workbook = readForecastWorkbookFromBuffer(buffer, file.name);
      setRawWorkbook(workbook);
      setHeaderRowIndex(workbook.suggestedHeaderRowIndex);
      setColumnMapping(workbook.suggestedMapping);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'تعذر قراءة ملف الإكسل.';
      notify(msg, 'reminder');
    }
  };

  const handleSheetChange = (sheetName: string) => {
    if (!rawBufferRef.current || !rawWorkbook) return;
    try {
      const next = readForecastWorkbookFromBuffer(
        rawBufferRef.current,
        rawWorkbook.fileName,
        sheetName
      );
      setRawWorkbook(next);
      setHeaderRowIndex(next.suggestedHeaderRowIndex);
      setColumnMapping(next.suggestedMapping);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'تعذر قراءة ورقة العمل.';
      notify(msg, 'reminder');
    }
  };

  const handleHeaderRowChange = (newIdx: number) => {
    if (!rawWorkbook) return;
    const clamped = Math.max(0, Math.min(rawWorkbook.rows.length - 1, newIdx));
    setHeaderRowIndex(clamped);
    setColumnMapping(autoDetectColumnMapping(rawWorkbook.rows[clamped] || []));
  };

  const updateMappingField = (key: ForecastFieldKey, colIndex: number) => {
    setColumnMapping((prev) => ({ ...prev, [key]: colIndex }));
  };

  const missingRequiredFields = useMemo(
    () =>
      FORECAST_FIELD_META.filter((f) => f.required && columnMapping[f.key] < 0).map(
        (f) => f.labelAr
      ),
    [columnMapping]
  );

  // Live preview parsing while upload modal is open
  const previewParse = useMemo(() => {
    if (!rawWorkbook || missingRequiredFields.length > 0) return null;
    return parseForecastSheet(rawWorkbook.rows, headerRowIndex, columnMapping);
  }, [rawWorkbook, headerRowIndex, columnMapping, missingRequiredFields.length]);

  const previewVerification = useMemo(() => {
    if (!previewParse) return null;
    return verifySubtotals(previewParse.rows, previewParse.subtotals, previewParse.grandTotal);
  }, [previewParse]);

  const handleConfirmImport = async () => {
    if (!rawWorkbook || !previewParse || !isStrictAdmin) return;
    if (missingRequiredFields.length > 0) {
      notify('يرجى ربط جميع الأعمدة المطلوبة قبل الاستيراد.', 'reminder');
      return;
    }
    if (previewParse.rows.length === 0) {
      notify('لم يتم العثور على صفوف مبيعات صالحة للاستيراد.', 'reminder');
      return;
    }

    setSavingData(true);
    setDataError('');
    try {
      const uploadedAt = new Date().toISOString();
      const ownerUid = (currentUser?.username || 'admin').trim().slice(0, 128) || 'admin';
      const ownerEmail = (currentUser?.email || PRIMARY_ADMIN_EMAIL).trim().slice(0, 240);
      const chunks = buildForecastImportChunks(previewParse.rows, ownerUid, uploadedAt);
      const metaDoc = buildForecastMetadataDoc({
        fileName: rawWorkbook.fileName,
        ownerUid,
        ownerEmail,
        uploadedAt,
        rows: previewParse.rows,
        chunkCount: chunks.length,
        subtotals: previewParse.subtotals,
        grandTotal: previewParse.grandTotal,
        minDate: previewParse.minDate,
        maxDate: previewParse.maxDate,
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
        const existingChunksSnap = await getDocs(
          collection(db, COLLECTION_NAME, IMPORT_DOC_ID, CHUNKS_SUBCOLLECTION)
        );
        const newChunkIds = new Set(chunks.map((c) => `chunk_${c.index}`));
        const metaRef = doc(db, COLLECTION_NAME, IMPORT_DOC_ID);

        // Write parent + chunks atomically in batches (<= 400 ops each)
        const firstBatch = writeBatch(db);
        firstBatch.set(metaRef, metaDoc);
        const firstWave = chunks.slice(0, 350);
        for (const ch of firstWave) {
          const chRef = doc(db, COLLECTION_NAME, IMPORT_DOC_ID, CHUNKS_SUBCOLLECTION, `chunk_${ch.index}`);
          firstBatch.set(chRef, ch);
        }
        await firstBatch.commit();

        if (chunks.length > 350) {
          for (let offset = 350; offset < chunks.length; offset += 400) {
            const nextBatch = writeBatch(db);
            for (const ch of chunks.slice(offset, offset + 400)) {
              const chRef = doc(
                db,
                COLLECTION_NAME,
                IMPORT_DOC_ID,
                CHUNKS_SUBCOLLECTION,
                `chunk_${ch.index}`
              );
              nextBatch.set(chRef, ch);
            }
            await nextBatch.commit();
          }
        }

        // Delete any stale extra chunks from a previous larger import
        const staleDocs = existingChunksSnap.docs.filter((d) => !newChunkIds.has(d.id));
        for (let i = 0; i < staleDocs.length; i += 400) {
          const delBatch = writeBatch(db);
          for (const stale of staleDocs.slice(i, i + 400)) {
            delBatch.delete(stale.ref);
          }
          await delBatch.commit();
        }
      } catch (primaryErr) {
        if (!isPermissionDeniedError(primaryErr)) {
          throw primaryErr;
        }
        await saveToFallbackStore();
      }

      setMetadata(metaDoc);
      setRows(previewParse.rows);
      setSubtotals(previewParse.subtotals);
      setGrandTotal(previewParse.grandTotal);
      setRawWorkbook(null);
      rawBufferRef.current = null;
      setDateMode('all');
      setSingleDate(previewParse.maxDate || '');
      setStartDate(previewParse.minDate || '');
      setEndDate(previewParse.maxDate || '');
      setDelegateFilter('');
      setMaterialFilter('');
      setExpandedGroups({});
      setAllExpanded(true);

      notify(`تم استيراد ${previewParse.rows.length.toLocaleString('en-US')} سجل بنجاح.`, 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'فشل حفظ ملف الفوركاست في قاعدة البيانات.';
      setDataError(msg);
      notify(msg, 'reminder');
    } finally {
      setSavingData(false);
    }
  };

  const handleDeleteSavedForecast = async () => {
    if (!isStrictAdmin) return;
    setDeletingData(true);
    setDataError('');
    try {
      try {
        const chunksSnap = await getDocs(
          collection(db, COLLECTION_NAME, IMPORT_DOC_ID, CHUNKS_SUBCOLLECTION)
        );
        for (let i = 0; i < chunksSnap.docs.length; i += 400) {
          const delBatch = writeBatch(db);
          for (const ch of chunksSnap.docs.slice(i, i + 400)) {
            delBatch.delete(ch.ref);
          }
          await delBatch.commit();
        }
        await deleteDoc(doc(db, COLLECTION_NAME, IMPORT_DOC_ID));
      } catch (primaryErr) {
        if (!isPermissionDeniedError(primaryErr)) {
          throw primaryErr;
        }
      }

      // Clean up fallback store docs if any exist
      try {
        const fbMetaSnap = await getDoc(doc(db, FALLBACK_COLLECTION_NAME, FALLBACK_META_DOC_ID));
        if (fbMetaSnap.exists()) {
          const fbMeta = fbMetaSnap.data() as ForecastImportMetadataDoc;
          const count = Math.max(0, Number(fbMeta?.chunkCount || 0));
          for (let i = 0; i < count; i += 400) {
            const delBatch = writeBatch(db);
            const end = Math.min(count, i + 400);
            for (let idx = i; idx < end; idx++) {
              delBatch.delete(doc(db, FALLBACK_COLLECTION_NAME, `${FALLBACK_CHUNK_PREFIX}${idx}`));
            }
            await delBatch.commit();
          }
          await deleteDoc(doc(db, FALLBACK_COLLECTION_NAME, FALLBACK_META_DOC_ID));
        }
      } catch {
        // Ignore cleanup failure if fallback wasn't used
      }

      setMetadata(null);
      setRows([]);
      setSubtotals([]);
      setGrandTotal(null);
      setConfirmDeleteOpen(false);
      setDateMode('all');
      setDelegateFilter('');
      setMaterialFilter('');
      notify('تم حذف بيانات الفوركاست المحفوظة.', 'info');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'فشل حذف بيانات الفوركاست.';
      setDataError(msg);
      notify(msg, 'reminder');
    } finally {
      setDeletingData(false);
    }
  };

  // Enrich all imported rows with Products & Routes matching
  const enrichedAllRows = useMemo(
    () => enrichForecastRows(rows, productsList, routes),
    [rows, productsList, routes]
  );

  // Full-file subtotal verification (against ALL imported rows)
  const subtotalVerification = useMemo(
    () => verifySubtotals(rows, subtotals, grandTotal),
    [rows, subtotals, grandTotal]
  );

  // Filter options derived from date-filtered rows (or all rows)
  const dateFilteredRows = useMemo(
    () =>
      filterEnrichedForecastRows(enrichedAllRows, {
        dateMode,
        singleDate,
        startDate,
        endDate,
      }),
    [enrichedAllRows, dateMode, singleDate, startDate, endDate]
  );

  const availableDelegates = useMemo(() => {
    const set = new Set<string>();
    let hasUnmatched = false;
    for (const r of dateFilteredRows) {
      if (r.routeMatch.matched) set.add(r.routeMatch.delegateName);
      else hasUnmatched = true;
    }
    return {
      list: Array.from(set).sort((a, b) => a.localeCompare(b, 'ar')),
      hasUnmatched,
    };
  }, [dateFilteredRows]);

  const availableMaterials = useMemo(() => {
    const map = new Map<string, { key: string; code: string; label: string }>();
    for (const r of dateFilteredRows) {
      const key = getMaterialKey(r);
      if (!map.has(key)) {
        map.set(key, {
          key,
          code: r.materialCode,
          label: r.materialDescription || r.materialCode,
        });
      }
    }
    return Array.from(map.values()).sort((a, b) => a.label.localeCompare(b.label, 'ar'));
  }, [dateFilteredRows]);

  const filteredRows = useMemo(
    () =>
      filterEnrichedForecastRows(dateFilteredRows, {
        dateMode: 'all',
        delegateFilter,
        materialFilter,
      }),
    [dateFilteredRows, delegateFilter, materialFilter]
  );

  const { groups, totals, unmatchedShops, missingProducts } = useMemo(
    () => groupForecastByMaterial(filteredRows),
    [filteredRows]
  );

  const productChannelSummary = useMemo(
    () => summarizeForecastProductsByChannel(filteredRows),
    [filteredRows]
  );

  const filteredChannelSummaryRows = useMemo(() => {
    const q = channelTableSearch.trim().toLowerCase();
    if (!q) return productChannelSummary.rows;
    return productChannelSummary.rows.filter(
      (item) =>
        item.materialDescription.toLowerCase().includes(q) ||
        item.materialCode.toLowerCase().includes(q)
    );
  }, [productChannelSummary.rows, channelTableSearch]);

  const visibleChannelSummaryRows = useMemo(
    () => filteredChannelSummaryRows.slice(0, channelVisibleLimit),
    [filteredChannelSummaryRows, channelVisibleLimit]
  );

  const channelFilteredTotals = useMemo(() => {
    let retailCartons = 0;
    let wholesaleCartons = 0;
    let totalCartons = 0;
    let retailWeightKg = 0;
    let wholesaleWeightKg = 0;

    for (const item of filteredChannelSummaryRows) {
      retailWeightKg += item.retailWeightKg;
      wholesaleWeightKg += item.wholesaleWeightKg;
      if (item.unitsPerCarton && item.unitsPerCarton > 0) {
        retailCartons += item.retailQuantity / item.unitsPerCarton;
        wholesaleCartons += item.wholesaleQuantity / item.unitsPerCarton;
        totalCartons += item.totalQuantity / item.unitsPerCarton;
      }
    }

    const avgRetailDailyCartons = retailCartons / safeChannelAverageDays;
    const avgWholesaleDailyCartons = wholesaleCartons / safeChannelAverageDays;
    const avgDailyCartons = totalCartons / safeChannelAverageDays;

    return {
      retailCartons: Math.round(retailCartons * 1000) / 1000,
      wholesaleCartons: Math.round(wholesaleCartons * 1000) / 1000,
      totalCartons: Math.round(totalCartons * 1000) / 1000,
      avgRetailDailyCartons: Math.round(avgRetailDailyCartons * 1000) / 1000,
      avgWholesaleDailyCartons: Math.round(avgWholesaleDailyCartons * 1000) / 1000,
      avgDailyCartons: Math.round(avgDailyCartons * 1000) / 1000,
      retailWeightKg: Math.round(retailWeightKg * 1000) / 1000,
      wholesaleWeightKg: Math.round(wholesaleWeightKg * 1000) / 1000,
    };
  }, [filteredChannelSummaryRows, safeChannelAverageDays]);

  const handleExportChannelSummaryExcel = useCallback(() => {
    if (filteredChannelSummaryRows.length === 0) {
      notify('لا توجد بيانات لتصديرها إلى ملف إكسل.', 'reminder');
      return;
    }

    const formatExcelCartonCell = (
      qty: number,
      unitsPerCarton: number | null
    ): number | string => {
      if (qty === 0) return 0;
      if (unitsPerCarton && unitsPerCarton > 0) {
        return Math.round((qty / unitsPerCarton) * 1000) / 1000;
      }
      return `${formatForecastQty(qty)} قطعة (غير محدد الكارتون)`;
    };

    const formatExcelAvgCartonCell = (
      qty: number,
      unitsPerCarton: number | null
    ): number | string => {
      if (qty === 0) return 0;
      if (unitsPerCarton && unitsPerCarton > 0) {
        return Math.round(((qty / unitsPerCarton) / safeChannelAverageDays) * 1000) / 1000;
      }
      return 'غير محدد الكارتون';
    };

    const aoa: Array<Array<string | number>> = [
      [
        'كود المنتج',
        'اسم المنتج',
        'مبيعات المفرد (كارتون)',
        'مبيعات الجملة (كارتون)',
        `معدل مبيعات المفرد (${safeChannelAverageDays} يوم)`,
        `معدل مبيعات الجملة (${safeChannelAverageDays} يوم)`,
        `معدل إجمالي الكراتين (${safeChannelAverageDays} يوم)`,
      ],
      ...filteredChannelSummaryRows.map((item) => [
        item.materialCode || '—',
        item.materialDescription || '—',
        formatExcelCartonCell(item.retailQuantity, item.unitsPerCarton),
        formatExcelCartonCell(item.wholesaleQuantity, item.unitsPerCarton),
        formatExcelAvgCartonCell(item.retailQuantity, item.unitsPerCarton),
        formatExcelAvgCartonCell(item.wholesaleQuantity, item.unitsPerCarton),
        formatExcelAvgCartonCell(item.totalQuantity, item.unitsPerCarton),
      ]),
      [
        '',
        `الإجمالي (${filteredChannelSummaryRows.length} منتج)`,
        channelFilteredTotals.retailCartons,
        channelFilteredTotals.wholesaleCartons,
        channelFilteredTotals.avgRetailDailyCartons,
        channelFilteredTotals.avgWholesaleDailyCartons,
        channelFilteredTotals.avgDailyCartons,
      ],
    ];

    const ws = XLSX.utils.aoa_to_sheet(aoa);
    ws['!cols'] = [
      { wch: 16 },
      { wch: 44 },
      { wch: 24 },
      { wch: 24 },
      { wch: 28 },
      { wch: 28 },
      { wch: 28 },
    ];
    ws['!views'] = [{ rightToLeft: true }];

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'مبيعات_مفرد_وجملة');

    const dateTag =
      dateMode === 'single' && singleDate
        ? singleDate
        : dateMode === 'range' && (startDate || endDate)
        ? `${startDate || 'start'}_${endDate || 'end'}`
        : metadata?.maxDate || new Date().toISOString().slice(0, 10);

    XLSX.writeFile(wb, `مبيعات_المنتجات_مفرد_وجملة_${dateTag}.xlsx`);
    notify('تم تصدير جدول مبيعات المفرد والجملة (بالكارتون) إلى ملف Excel بنجاح.', 'success');
  }, [
    filteredChannelSummaryRows,
    channelFilteredTotals,
    safeChannelAverageDays,
    dateMode,
    singleDate,
    startDate,
    endDate,
    metadata?.maxDate,
    notify,
  ]);

  const isGroupExpanded = useCallback(
    (key: string): boolean => {
      if (key in expandedGroups) return expandedGroups[key];
      return allExpanded;
    },
    [expandedGroups, allExpanded]
  );

  useEffect(() => {
    setVisibleRowsLimit(FORECAST_TABLE_PAGE_SIZE);
    setChannelVisibleLimit(FORECAST_TABLE_PAGE_SIZE);
  }, [dateMode, singleDate, startDate, endDate, delegateFilter, materialFilter, rows]);

  useEffect(() => {
    setChannelVisibleLimit(FORECAST_TABLE_PAGE_SIZE);
  }, [channelTableSearch]);

  const paginatedTable = useMemo(() => {
    const visibleGroups: Array<{
      group: (typeof groups)[number];
      expanded: boolean;
      visibleRows: (typeof groups)[number]['rows'];
    }> = [];

    let remaining = visibleRowsLimit;
    let totalVisibleSlots = 0;
    let shownSlots = 0;

    for (const group of groups) {
      const expanded = isGroupExpanded(group.key);
      const groupSlots = expanded ? Math.max(1, group.rows.length) : 1;
      totalVisibleSlots += groupSlots;

      if (remaining <= 0) continue;

      if (expanded) {
        const sliceCount = Math.min(group.rows.length, remaining);
        visibleGroups.push({
          group,
          expanded: true,
          visibleRows: group.rows.slice(0, sliceCount),
        });
        const used = Math.max(1, sliceCount);
        remaining -= used;
        shownSlots += used;
      } else {
        visibleGroups.push({
          group,
          expanded: false,
          visibleRows: [],
        });
        remaining -= 1;
        shownSlots += 1;
      }
    }

    return {
      visibleGroups,
      totalVisibleSlots,
      shownSlots,
      remainingSlots: Math.max(0, totalVisibleSlots - shownSlots),
    };
  }, [groups, isGroupExpanded, visibleRowsLimit]);

  const toggleGroup = (key: string) => {
    setExpandedGroups((prev) => ({ ...prev, [key]: !isGroupExpanded(key) }));
  };

  const toggleAllGroups = () => {
    const next = !allExpanded;
    setAllExpanded(next);
    setExpandedGroups({});
  };

  const resetFilters = () => {
    setDateMode('all');
    setDelegateFilter('');
    setMaterialFilter('');
  };

  const hasActiveFilters =
    dateMode !== 'all' || delegateFilter !== '' || materialFilter !== '';

  const headerOptions = useMemo(() => {
    if (!rawWorkbook) return [];
    const headerRow = rawWorkbook.rows[headerRowIndex] || [];
    const maxCols = Math.max(
      headerRow.length,
      ...rawWorkbook.rows.slice(headerRowIndex, headerRowIndex + 10).map((r) => r.length),
      0
    );
    return Array.from({ length: maxCols }, (_, idx) => {
      const colLetter = String.fromCharCode(65 + (idx % 26));
      const prefix =
        idx >= 26 ? String.fromCharCode(64 + Math.floor(idx / 26)) + colLetter : colLetter;
      const rawTitle = String(headerRow[idx] ?? '').trim();
      return {
        index: idx,
        label: rawTitle ? `${prefix}: ${rawTitle}` : `عمود ${prefix}`,
      };
    });
  }, [rawWorkbook, headerRowIndex]);

  if (!isStrictAdmin) {
    return null;
  }

  // Tailwind theme tokens matching app style
  const cardCls = isDarkMode
    ? 'bg-slate-900 border border-slate-800 text-slate-100'
    : 'bg-white border border-slate-200 text-slate-900';
  const mutedText = isDarkMode ? 'text-slate-400' : 'text-slate-500';
  const inputCls = isDarkMode
    ? 'bg-slate-950 border border-slate-700 text-slate-100 focus:border-emerald-500'
    : 'bg-white border border-slate-300 text-slate-900 focus:border-emerald-600';
  const subtleBg = isDarkMode ? 'bg-slate-800/60' : 'bg-slate-50';
  const borderCls = isDarkMode ? 'border-slate-800' : 'border-slate-200';

  // -------------------------------------------------------------------------
  // Main Authenticated Admin View
  // -------------------------------------------------------------------------
  return (
    <div className="max-w-7xl mx-auto px-3 sm:px-5 py-4 pb-24 space-y-4" dir="rtl">
      {/* Hidden file input */}
      <input
        ref={fileInputRef}
        type="file"
        accept=".xlsx,.xls"
        onChange={handleFileChange}
        className="hidden"
      />

      {/* Page Header */}
      <div className={`${cardCls} rounded-2xl p-4 sm:p-5 shadow-sm`}>
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="w-11 h-11 rounded-xl bg-emerald-600 text-white flex items-center justify-center shrink-0">
              <FileSpreadsheet className="w-6 h-6" />
            </div>
            <div>
              <h1 className="text-lg sm:text-xl font-bold">فوركاست المبيعات</h1>
              <p className={`text-xs mt-0.5 ${mutedText}`}>
                رفع تقرير الإكسل ومطابقته مع المنتجات وخطوط السير مع التحقق من المجاميع الفرعية.
              </p>
              {metadata && (
                <div className={`flex flex-wrap items-center gap-x-3 gap-y-1 mt-2 text-[11px] ${mutedText}`}>
                  <span>الملف: <strong className={isDarkMode ? 'text-slate-200' : 'text-slate-700'}>{metadata.fileName}</strong></span>
                  <span>عدد السجلات: <strong>{metadata.rowCount.toLocaleString('en-US')}</strong></span>
                  {metadata.minDate && metadata.maxDate && (
                    <span>النطاق: <strong dir="ltr">{metadata.minDate} → {metadata.maxDate}</strong></span>
                  )}
                </div>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={savingData}
              className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-sm font-semibold flex items-center gap-2 transition"
            >
              <Upload className="w-4 h-4" />
              <span>{metadata ? 'رفع ملف إكسل جديد' : 'رفع ملف إكسل (.xlsx)'}</span>
            </button>

            {metadata && !confirmDeleteOpen && (
              <button
                type="button"
                onClick={() => setConfirmDeleteOpen(true)}
                disabled={deletingData}
                className={`px-3 py-2 rounded-xl text-xs font-medium border flex items-center gap-1.5 transition ${
                  isDarkMode
                    ? 'border-rose-500/30 text-rose-300 hover:bg-rose-500/10'
                    : 'border-rose-200 text-rose-600 hover:bg-rose-50'
                }`}
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>حذف البيانات</span>
              </button>
            )}

            {confirmDeleteOpen && (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleDeleteSavedForecast}
                  disabled={deletingData}
                  className="px-3 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold flex items-center gap-1"
                >
                  {deletingData ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : null}
                  <span>تأكيد الحذف</span>
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDeleteOpen(false)}
                  className={`px-2.5 py-2 rounded-xl border text-xs ${borderCls} ${mutedText}`}
                >
                  إلغاء
                </button>
              </div>
            )}

          </div>
        </div>

        {dataError && (
          <div
            className={`mt-3 rounded-xl p-3 text-xs border flex items-center gap-2 ${
              isDarkMode
                ? 'bg-rose-500/10 border-rose-500/30 text-rose-200'
                : 'bg-rose-50 border-rose-200 text-rose-700'
            }`}
          >
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{dataError}</span>
          </div>
        )}
      </div>

      {/* Filters Bar (Date Picker + Rep + Item) */}
      {rows.length > 0 && (
        <div className={`${cardCls} rounded-2xl p-4 shadow-sm space-y-3`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-semibold">
              <Calendar className="w-4 h-4 text-emerald-500" />
              <span>التصفية حسب التاريخ والمندوب والصنف</span>
            </div>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={resetFilters}
                className="text-xs font-medium text-emerald-600 hover:underline flex items-center gap-1"
              >
                <X className="w-3.5 h-3.5" />
                <span>إعادة ضبط الفلاتر</span>
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
            {/* Date Mode */}
            <div>
              <label className={`block text-[11px] font-medium mb-1 ${mutedText}`}>
                نطاق التاريخ (Posting Date)
              </label>
              <div className={`grid grid-cols-3 rounded-xl p-1 ${subtleBg} border ${borderCls}`}>
                {(
                  [
                    { id: 'all', label: 'الكل' },
                    { id: 'single', label: 'يوم واحد' },
                    { id: 'range', label: 'فترة' },
                  ] as const
                ).map((mode) => (
                  <button
                    key={mode.id}
                    type="button"
                    onClick={() => setDateMode(mode.id)}
                    className={`py-1.5 rounded-lg text-xs font-semibold transition ${
                      dateMode === mode.id
                        ? 'bg-emerald-600 text-white shadow-sm'
                        : mutedText
                    }`}
                  >
                    {mode.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Date Inputs */}
            <div>
              {dateMode === 'single' ? (
                <>
                  <label className={`block text-[11px] font-medium mb-1 ${mutedText}`}>
                    اختر اليوم
                  </label>
                  <input
                    type="date"
                    dir="ltr"
                    value={singleDate}
                    onChange={(e) => setSingleDate(e.target.value)}
                    className={`w-full px-3 py-2 rounded-xl text-xs outline-none ${inputCls}`}
                  />
                </>
              ) : dateMode === 'range' ? (
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className={`block text-[11px] font-medium mb-1 ${mutedText}`}>
                      من تاريخ
                    </label>
                    <input
                      type="date"
                      dir="ltr"
                      value={startDate}
                      onChange={(e) => setStartDate(e.target.value)}
                      className={`w-full px-2.5 py-2 rounded-xl text-xs outline-none ${inputCls}`}
                    />
                  </div>
                  <div>
                    <label className={`block text-[11px] font-medium mb-1 ${mutedText}`}>
                      إلى تاريخ
                    </label>
                    <input
                      type="date"
                      dir="ltr"
                      value={endDate}
                      onChange={(e) => setEndDate(e.target.value)}
                      className={`w-full px-2.5 py-2 rounded-xl text-xs outline-none ${inputCls}`}
                    />
                  </div>
                </div>
              ) : (
                <>
                  <label className={`block text-[11px] font-medium mb-1 ${mutedText}`}>
                    الفترة المعروضة
                  </label>
                  <div className={`px-3 py-2 rounded-xl text-xs border ${borderCls} ${subtleBg} ${mutedText}`}>
                    {metadata?.minDate && metadata?.maxDate
                      ? `${metadata.minDate} إلى ${metadata.maxDate}`
                      : 'جميع التواريخ المتوفرة'}
                  </div>
                </>
              )}
            </div>

            {/* Rep Filter */}
            <div>
              <label className={`block text-[11px] font-medium mb-1 ${mutedText}`}>
                تصفية حسب المندوب
              </label>
              <div className="relative">
                <Filter className={`w-3.5 h-3.5 absolute right-3 top-1/2 -translate-y-1/2 ${mutedText}`} />
                <select
                  value={delegateFilter}
                  onChange={(e) => setDelegateFilter(e.target.value)}
                  className={`w-full pr-8 pl-3 py-2 rounded-xl text-xs outline-none ${inputCls}`}
                >
                  <option value="">كل المندوبين</option>
                  {availableDelegates.list.map((rep) => (
                    <option key={rep} value={rep}>
                      {rep}
                    </option>
                  ))}
                  {availableDelegates.hasUnmatched && (
                    <option value="__unmatched__">غير المطابقين فقط</option>
                  )}
                </select>
              </div>
            </div>

            {/* Material Filter */}
            <div>
              <label className={`block text-[11px] font-medium mb-1 ${mutedText}`}>
                تصفية حسب الصنف (Material)
              </label>
              <div className="relative">
                <Package className={`w-3.5 h-3.5 absolute right-3 top-1/2 -translate-y-1/2 ${mutedText}`} />
                <select
                  value={materialFilter}
                  onChange={(e) => setMaterialFilter(e.target.value)}
                  className={`w-full pr-8 pl-3 py-2 rounded-xl text-xs outline-none ${inputCls}`}
                >
                  <option value="">كل الأصناف</option>
                  {availableMaterials.map((m) => (
                    <option key={m.key} value={m.key}>
                      {m.code ? `${m.code} — ${m.label}` : m.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Summary KPIs */}
      {rows.length > 0 && (
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
          <div className={`${cardCls} rounded-2xl p-3.5 shadow-sm`}>
            <p className={`text-[11px] ${mutedText}`}>إجمالي المبلغ</p>
            <p className="text-lg font-bold mt-1 text-emerald-600 dark:text-emerald-400">
              {formatForecastAmount(totals.amount)} <span className="text-xs font-medium">د.ع</span>
            </p>
          </div>
          <div className={`${cardCls} rounded-2xl p-3.5 shadow-sm`}>
            <p className={`text-[11px] ${mutedText}`}>إجمالي الوزن المباع</p>
            <p className="text-lg font-bold mt-1">
              {formatForecastWeight(totals.netWeight)} <span className="text-xs font-medium">كغم</span>
            </p>
          </div>
          <div className={`${cardCls} rounded-2xl p-3.5 shadow-sm`}>
            <p className={`text-[11px] ${mutedText}`}>إجمالي الكمية</p>
            <p className="text-lg font-bold mt-1">
              {formatForecastQty(totals.quantity)} <span className="text-xs font-medium">قطعة</span>
            </p>
          </div>
          <div className={`${cardCls} rounded-2xl p-3.5 shadow-sm`}>
            <p className={`text-[11px] ${mutedText}`}>عدد الأصناف / السجلات</p>
            <p className="text-lg font-bold mt-1">
              {groups.length} <span className={`text-xs font-normal ${mutedText}`}>/ {filteredRows.length} سجل</span>
            </p>
          </div>
          <div className={`${cardCls} rounded-2xl p-3.5 shadow-sm col-span-2 lg:col-span-1`}>
            <p className={`text-[11px] ${mutedText}`}>التنبيهات النشطة</p>
            <p
              className={`text-lg font-bold mt-1 ${
                subtotalVerification.mismatches.length +
                  missingProducts.length +
                  unmatchedShops.length >
                0
                  ? 'text-amber-500'
                  : 'text-emerald-500'
              }`}
            >
              {subtotalVerification.mismatches.length +
                missingProducts.length +
                unmatchedShops.length}
            </p>
          </div>
        </div>
      )}

      {/* Subtotal Verification Status / Warning */}
      {rows.length > 0 && subtotalVerification.items.length > 0 && (
        <div
          className={`rounded-2xl border overflow-hidden ${
            subtotalVerification.mismatches.length > 0
              ? isDarkMode
                ? 'bg-rose-950/30 border-rose-500/40'
                : 'bg-rose-50 border-rose-200'
              : isDarkMode
              ? 'bg-emerald-950/25 border-emerald-500/30'
              : 'bg-emerald-50 border-emerald-200'
          }`}
        >
          <button
            type="button"
            onClick={() => setShowSubtotalDetails((v) => !v)}
            className="w-full px-4 py-3 flex items-center justify-between text-right"
          >
            <div className="flex items-center gap-2">
              {subtotalVerification.mismatches.length > 0 ? (
                <AlertTriangle className="w-5 h-5 text-rose-500 shrink-0" />
              ) : (
                <CheckCircle2 className="w-5 h-5 text-emerald-500 shrink-0" />
              )}
              <div>
                <p className="text-sm font-bold">
                  {subtotalVerification.mismatches.length > 0
                    ? `تحذير: يوجد اختلاف في ${subtotalVerification.mismatches.length} من المجاميع الفرعية / الإجمالي الكلي للملف`
                    : `تم التحقق من المجاميع الفرعية للملف بالكامل (${subtotalVerification.matchedCount} متطابق)`}
                </p>
                <p className={`text-[11px] ${mutedText}`}>
                  الصفوف الصفراء للمجاميع الفرعية تم تجاهلها من الحسابات واستُخدمت فقط للتحقق من دقة الإجماليات.
                </p>
              </div>
            </div>
            {showSubtotalDetails ? (
              <ChevronUp className="w-4 h-4 shrink-0" />
            ) : (
              <ChevronDown className="w-4 h-4 shrink-0" />
            )}
          </button>

          {showSubtotalDetails && subtotalVerification.mismatches.length > 0 && (
            <div className={`px-4 pb-4 overflow-x-auto border-t ${isDarkMode ? 'border-rose-500/20' : 'border-rose-200'}`}>
              <table className="w-full text-xs mt-3 min-w-[640px]">
                <thead>
                  <tr className={`border-b ${isDarkMode ? 'border-rose-500/20' : 'border-rose-200'} ${mutedText}`}>
                    <th className="py-2 px-2 text-right font-semibold">الصف / البيان</th>
                    <th className="py-2 px-2 text-center font-semibold">الكمية (الملف / المحسوب)</th>
                    <th className="py-2 px-2 text-center font-semibold">المبلغ (الملف / المحسوب)</th>
                    <th className="py-2 px-2 text-center font-semibold">الوزن كغم (الملف / المحسوب)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-rose-500/15">
                  {subtotalVerification.mismatches.map((m) => (
                    <tr key={`${m.kind}-${m.rowNumber}`}>
                      <td className="py-2 px-2">
                        <span className="font-semibold">{m.label}</span>
                        <span className={`block text-[10px] ${mutedText}`}>
                          صف {m.rowNumber} ({m.kind === 'grand_total' ? 'إجمالي كلي' : 'مجموع فرعي'})
                        </span>
                      </td>
                      <td className="py-2 px-2 text-center">
                        <div>{formatForecastQty(m.expectedQuantity)} / {formatForecastQty(m.actualQuantity)}</div>
                        {Math.abs(m.diffQuantity) > 0.01 && (
                          <span className="text-[10px] text-rose-500 font-semibold">
                            فرق: {m.diffQuantity > 0 ? '+' : ''}{formatForecastQty(m.diffQuantity)}
                          </span>
                        )}
                      </td>
                      <td className="py-2 px-2 text-center">
                        <div>{formatForecastAmount(m.expectedAmount)} / {formatForecastAmount(m.actualAmount)}</div>
                        {Math.abs(m.diffAmount) > 0.01 && (
                          <span className="text-[10px] text-rose-500 font-semibold">
                            فرق: {m.diffAmount > 0 ? '+' : ''}{formatForecastAmount(m.diffAmount)}
                          </span>
                        )}
                      </td>
                      <td className="py-2 px-2 text-center">
                        <div>{formatForecastWeight(m.expectedWeight)} / {formatForecastWeight(m.actualWeight)}</div>
                        {Math.abs(m.diffWeight) > 0.01 && (
                          <span className="text-[10px] text-rose-500 font-semibold">
                            فرق: {m.diffWeight > 0 ? '+' : ''}{formatForecastWeight(m.diffWeight)}
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Missing Products Warning Section */}
      {missingProducts.length > 0 && (
        <div
          className={`rounded-2xl border overflow-hidden ${
            isDarkMode ? 'bg-amber-950/25 border-amber-500/35' : 'bg-amber-50 border-amber-200'
          }`}
        >
          <button
            type="button"
            onClick={() => setShowMissingProducts((v) => !v)}
            className="w-full px-4 py-3 flex items-center justify-between text-right"
          >
            <div className="flex items-center gap-2">
              <Package className="w-5 h-5 text-amber-500 shrink-0" />
              <div>
                <p className="text-sm font-bold">
                  أصناف غير موجودة في صفحة المنتجات أو ناقصة البيانات ({missingProducts.length})
                </p>
                <p className={`text-[11px] ${mutedText}`}>
                  لا يتم عرض الصفر بدلاً عن البيانات المفقودة — يرجى إضافتها أو استكمال الوزن وعدد القطع بالكارتون في صفحة المنتجات.
                </p>
              </div>
            </div>
            {showMissingProducts ? (
              <ChevronUp className="w-4 h-4 shrink-0" />
            ) : (
              <ChevronDown className="w-4 h-4 shrink-0" />
            )}
          </button>

          {showMissingProducts && (
            <div className={`px-4 pb-4 overflow-x-auto border-t ${isDarkMode ? 'border-amber-500/20' : 'border-amber-200'}`}>
              <table className="w-full text-xs mt-3 min-w-[560px]">
                <thead>
                  <tr className={`border-b ${isDarkMode ? 'border-amber-500/20' : 'border-amber-200'} ${mutedText}`}>
                    <th className="py-2 px-2 text-right font-semibold">كود المادة</th>
                    <th className="py-2 px-2 text-right font-semibold">وصف المادة</th>
                    <th className="py-2 px-2 text-center font-semibold">الحالة</th>
                    <th className="py-2 px-2 text-center font-semibold">الكمية</th>
                    <th className="py-2 px-2 text-left font-semibold">المبلغ</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-amber-500/15">
                  {missingProducts.map((mp) => (
                    <tr key={mp.key}>
                      <td className="py-2 px-2 font-mono" dir="ltr">{mp.materialCode || '—'}</td>
                      <td className="py-2 px-2 font-medium">{mp.materialDescription}</td>
                      <td className="py-2 px-2 text-center">
                        <span className="inline-block px-2 py-0.5 rounded-lg text-[10px] font-semibold bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30">
                          {mp.reason === 'missing'
                            ? 'غير موجود في المنتجات'
                            : 'ناقص الوزن أو عدد القطع/كارتون'}
                        </span>
                      </td>
                      <td className="py-2 px-2 text-center">{formatForecastQty(mp.totalQuantity)}</td>
                      <td className="py-2 px-2 text-left font-semibold">{formatForecastAmount(mp.totalAmount)} د.ع</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Unmatched Shops Warning Section */}
      {unmatchedShops.length > 0 && (
        <div
          className={`rounded-2xl border overflow-hidden ${
            isDarkMode ? 'bg-rose-950/25 border-rose-500/35' : 'bg-rose-50 border-rose-200'
          }`}
        >
          <button
            type="button"
            onClick={() => setShowUnmatchedShops((v) => !v)}
            className="w-full px-4 py-3 flex items-center justify-between text-right"
          >
            <div className="flex items-center gap-2">
              <Users className="w-5 h-5 text-rose-500 shrink-0" />
              <div>
                <p className="text-sm font-bold">
                  محلات غير مطابقة مع خطوط السير ({unmatchedShops.length})
                </p>
                <p className={`text-[11px] ${mutedText}`}>
                  لم يتم التخمين أو إسناد هذه المحلات لأي مندوب تلقائياً — تظهر هنا للمراجعة اليدوية.
                </p>
              </div>
            </div>
            {showUnmatchedShops ? (
              <ChevronUp className="w-4 h-4 shrink-0" />
            ) : (
              <ChevronDown className="w-4 h-4 shrink-0" />
            )}
          </button>

          {showUnmatchedShops && (
            <div className={`px-4 pb-4 overflow-x-auto border-t ${isDarkMode ? 'border-rose-500/20' : 'border-rose-200'}`}>
              <table className="w-full text-xs mt-3 min-w-[680px]">
                <thead>
                  <tr className={`border-b ${isDarkMode ? 'border-rose-500/20' : 'border-rose-200'} ${mutedText}`}>
                    <th className="py-2 px-2 text-right font-semibold">كود العميل</th>
                    <th className="py-2 px-2 text-right font-semibold">اسم المحل</th>
                    <th className="py-2 px-2 text-center font-semibold">الهاتف المستخرج</th>
                    <th className="py-2 px-2 text-center font-semibold">السبب</th>
                    <th className="py-2 px-2 text-center font-semibold">السجلات</th>
                    <th className="py-2 px-2 text-left font-semibold">المبلغ / الوزن</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-rose-500/15">
                  {unmatchedShops.map((shop) => (
                    <tr key={shop.key}>
                      <td className="py-2 px-2 font-mono" dir="ltr">{shop.customerCode || '—'}</td>
                      <td className="py-2 px-2">
                        <div className="font-semibold">{shop.shopDisplayName}</div>
                        <div className={`text-[10px] ${mutedText}`}>{shop.customerName}</div>
                      </td>
                      <td className="py-2 px-2 text-center font-mono" dir="ltr">
                        {shop.extractedPhones.length > 0 ? shop.extractedPhones.join('، ') : '—'}
                      </td>
                      <td className="py-2 px-2 text-center">
                        <span className="inline-block px-2 py-0.5 rounded-lg text-[10px] font-semibold bg-rose-500/15 text-rose-700 dark:text-rose-300 border border-rose-500/30">
                          {shop.ambiguousReason
                            ? `${shop.ambiguousReason} (${shop.ambiguousDelegates?.join('، ') || ''})`
                            : 'غير موجود في خطوط السير'}
                        </span>
                      </td>
                      <td className="py-2 px-2 text-center">{shop.rowCount}</td>
                      <td className="py-2 px-2 text-left">
                        <div className="font-semibold">{formatForecastAmount(shop.totalAmount)} د.ع</div>
                        <div className={`text-[10px] ${mutedText}`}>{formatForecastWeight(shop.totalNetWeight)} كغم</div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Product Sales Breakdown Table: Retail (مفرد) vs Wholesale (جملة) */}
      {!loadingData && rows.length > 0 && productChannelSummary.rows.length > 0 && (
        <div className={`${cardCls} rounded-2xl shadow-sm overflow-hidden`}>
          <div className={`px-4 py-3 border-b ${borderCls} flex flex-wrap items-center justify-between gap-2`}>
            <button
              type="button"
              onClick={() => setShowChannelSummaryTable((v) => !v)}
              className="flex items-center gap-2 text-right"
            >
              <Package className="w-4 h-4 text-emerald-500 shrink-0" />
              <div>
                <h2 className="text-sm font-bold">
                  جدول مبيعات المنتجات حسب نوع الزبون (مفرد / جملة)
                </h2>
                <p className={`text-[11px] ${mutedText}`}>
                  عدد الكارتونات المباعة لكل منتج وبجانبها الوزن بين قوسين ({productChannelSummary.rows.length} منتج)
                </p>
              </div>
              {showChannelSummaryTable ? (
                <ChevronUp className={`w-4 h-4 shrink-0 ${mutedText}`} />
              ) : (
                <ChevronDown className={`w-4 h-4 shrink-0 ${mutedText}`} />
              )}
            </button>

            <div className="flex flex-wrap items-center gap-2">
              <label
                className={`flex items-center gap-1.5 px-2.5 py-1 rounded-xl text-xs border ${borderCls} ${subtleBg}`}
                title="تحديد عدد الأيام لحساب معدل المبيعات اليومي بالكارتون لكل منتج"
              >
                <span className={`font-semibold whitespace-nowrap ${mutedText}`}>
                  مدة المعدل (يوم):
                </span>
                <input
                  type="number"
                  min={1}
                  max={3650}
                  step={1}
                  value={channelAverageDaysInput}
                  onChange={(e) => {
                    const val = e.target.value;
                    setChannelAverageDaysInput(val);
                    const parsed = Number.parseInt(val, 10);
                    if (Number.isFinite(parsed) && parsed > 0) {
                      const clamped = Math.min(3650, parsed);
                      try {
                        localStorage.setItem('forecast_channel_avg_days_v2', String(clamped));
                      } catch {
                        // ignore storage errors
                      }
                    }
                  }}
                  onBlur={() => {
                    const normalized = String(safeChannelAverageDays);
                    setChannelAverageDaysInput(normalized);
                    try {
                      localStorage.setItem('forecast_channel_avg_days_v2', normalized);
                    } catch {
                      // ignore storage errors
                    }
                  }}
                  className={`w-16 px-1.5 py-0.5 rounded-lg text-center font-bold outline-none ${inputCls}`}
                  dir="ltr"
                />
              </label>

              {showChannelSummaryTable && (
                <input
                  type="text"
                  value={channelTableSearch}
                  onChange={(e) => setChannelTableSearch(e.target.value)}
                  placeholder="بحث باسم المنتج أو الكود..."
                  className={`px-3 py-1.5 rounded-xl text-xs outline-none w-52 ${inputCls}`}
                />
              )}
              <button
                type="button"
                onClick={handleExportChannelSummaryExcel}
                disabled={filteredChannelSummaryRows.length === 0}
                className="px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold flex items-center gap-1.5 shadow-sm transition"
              >
                <Download className="w-3.5 h-3.5" />
                <span>تحميل Excel</span>
              </button>
            </div>
          </div>

          {showChannelSummaryTable && (
            <>
              <div className="overflow-x-auto">
                <table className="w-full text-xs min-w-[1160px]">
                  <thead className={subtleBg}>
                    <tr className={`border-b ${borderCls} ${mutedText}`}>
                      <th className="py-2.5 px-3 text-center font-semibold w-10">#</th>
                      <th className="py-2.5 px-3 text-right font-semibold">كود المنتج</th>
                      <th className="py-2.5 px-3 text-right font-semibold">اسم المنتج</th>
                      <th className="py-2.5 px-3 text-center font-semibold text-emerald-700 dark:text-emerald-300">
                        مبيعات المفرد (كارتون)
                      </th>
                      <th className="py-2.5 px-3 text-center font-semibold text-sky-700 dark:text-sky-300">
                        مبيعات الجملة (كارتون)
                      </th>
                      <th className="py-2.5 px-3 text-center font-semibold text-teal-700 dark:text-teal-300">
                        معدل مبيعات المفرد ({safeChannelAverageDays} يوم)
                      </th>
                      <th className="py-2.5 px-3 text-center font-semibold text-blue-700 dark:text-blue-300">
                        معدل مبيعات الجملة ({safeChannelAverageDays} يوم)
                      </th>
                      <th className="py-2.5 px-3 text-center font-semibold text-indigo-700 dark:text-indigo-300">
                        معدل إجمالي الكراتين ({safeChannelAverageDays} يوم)
                      </th>
                    </tr>
                  </thead>

                  <tbody className={`divide-y ${borderCls}`}>
                    {visibleChannelSummaryRows.length === 0 ? (
                      <tr>
                        <td colSpan={8} className={`py-6 text-center text-xs ${mutedText}`}>
                          لا توجد منتجات مطابقة لبحثك.
                        </td>
                      </tr>
                    ) : (
                      visibleChannelSummaryRows.map((item, idx) => {
                        const retailCartonText =
                          item.retailCartons !== null
                            ? item.retailCartons.formatted
                            : item.retailQuantity > 0
                            ? `${formatForecastQty(item.retailQuantity)} قطعة`
                            : '0 كارتون';
                        const wholesaleCartonText =
                          item.wholesaleCartons !== null
                            ? item.wholesaleCartons.formatted
                            : item.wholesaleQuantity > 0
                            ? `${formatForecastQty(item.wholesaleQuantity)} قطعة`
                            : '0 كارتون';
                        const hasCartonUnit =
                          item.unitsPerCarton !== null && item.unitsPerCarton > 0;
                        const avgRetailDailyCartons = hasCartonUnit
                          ? Math.round(
                              ((item.retailQuantity / item.unitsPerCarton!) /
                                safeChannelAverageDays) *
                                1000
                            ) / 1000
                          : null;
                        const avgWholesaleDailyCartons = hasCartonUnit
                          ? Math.round(
                              ((item.wholesaleQuantity / item.unitsPerCarton!) /
                                safeChannelAverageDays) *
                                1000
                            ) / 1000
                          : null;
                        const avgDailyCartons = hasCartonUnit
                          ? Math.round(
                              ((item.totalQuantity / item.unitsPerCarton!) /
                                safeChannelAverageDays) *
                                1000
                            ) / 1000
                          : null;

                        return (
                          <tr
                            key={item.key}
                            className={isDarkMode ? 'hover:bg-slate-800/40' : 'hover:bg-slate-50'}
                          >
                            <td className={`py-2.5 px-3 text-center ${mutedText}`}>{idx + 1}</td>
                            <td className="py-2.5 px-3 font-mono text-[11px]" dir="ltr">
                              {item.materialCode || '—'}
                            </td>
                            <td className="py-2.5 px-3 font-semibold">
                              <div>{item.materialDescription}</div>
                              {item.unitsPerCarton !== null && (
                                <span className={`text-[10px] font-normal ${mutedText}`}>
                                  ({item.unitsPerCarton} قطعة/كارتون)
                                </span>
                              )}
                            </td>
                            <td className="py-2.5 px-3 text-center">
                              <span
                                className={`font-bold ${
                                  item.retailCartons === null && item.retailQuantity > 0
                                    ? 'text-amber-500'
                                    : item.retailQuantity > 0 || item.retailWeightKg > 0
                                    ? 'text-emerald-600 dark:text-emerald-400'
                                    : mutedText
                                }`}
                              >
                                {retailCartonText}
                              </span>{' '}
                              <span className={`text-[10px] font-normal ${mutedText}`}>
                                ({formatForecastWeight(item.retailWeightKg)} كغم)
                              </span>
                            </td>
                            <td className="py-2.5 px-3 text-center">
                              <span
                                className={`font-bold ${
                                  item.wholesaleCartons === null && item.wholesaleQuantity > 0
                                    ? 'text-amber-500'
                                    : item.wholesaleQuantity > 0 || item.wholesaleWeightKg > 0
                                    ? 'text-sky-600 dark:text-sky-400'
                                    : mutedText
                                }`}
                              >
                                {wholesaleCartonText}
                              </span>{' '}
                              <span className={`text-[10px] font-normal ${mutedText}`}>
                                ({formatForecastWeight(item.wholesaleWeightKg)} كغم)
                              </span>
                            </td>
                            <td className="py-2.5 px-3 text-center">
                              {avgRetailDailyCartons !== null ? (
                                <span
                                  className={`font-bold ${
                                    avgRetailDailyCartons > 0
                                      ? 'text-teal-600 dark:text-teal-400'
                                      : mutedText
                                  }`}
                                >
                                  {formatForecastQty(avgRetailDailyCartons)} كارتون/يوم
                                </span>
                              ) : item.retailQuantity > 0 ? (
                                <span className="font-semibold text-amber-500">
                                  غير محدد الكارتون
                                </span>
                              ) : (
                                <span className={mutedText}>0 كارتون/يوم</span>
                              )}
                            </td>
                            <td className="py-2.5 px-3 text-center">
                              {avgWholesaleDailyCartons !== null ? (
                                <span
                                  className={`font-bold ${
                                    avgWholesaleDailyCartons > 0
                                      ? 'text-blue-600 dark:text-blue-400'
                                      : mutedText
                                  }`}
                                >
                                  {formatForecastQty(avgWholesaleDailyCartons)} كارتون/يوم
                                </span>
                              ) : item.wholesaleQuantity > 0 ? (
                                <span className="font-semibold text-amber-500">
                                  غير محدد الكارتون
                                </span>
                              ) : (
                                <span className={mutedText}>0 كارتون/يوم</span>
                              )}
                            </td>
                            <td className="py-2.5 px-3 text-center">
                              {avgDailyCartons !== null ? (
                                <span
                                  className={`font-bold ${
                                    avgDailyCartons > 0
                                      ? 'text-indigo-600 dark:text-indigo-400'
                                      : mutedText
                                  }`}
                                >
                                  {formatForecastQty(avgDailyCartons)} كارتون/يوم
                                </span>
                              ) : item.totalQuantity > 0 ? (
                                <span className="font-semibold text-amber-500">
                                  غير محدد الكارتون
                                </span>
                              ) : (
                                <span className={mutedText}>0 كارتون/يوم</span>
                              )}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>

                  <tfoot>
                    <tr
                      className={`font-bold border-t-2 ${
                        isDarkMode
                          ? 'bg-slate-800/80 border-slate-700 text-slate-100'
                          : 'bg-slate-100 border-slate-300 text-slate-900'
                      }`}
                    >
                      <td colSpan={3} className="py-2.5 px-3 text-xs">
                        الإجمالي ({filteredChannelSummaryRows.length} منتج)
                      </td>
                      <td className="py-2.5 px-3 text-center text-emerald-600 dark:text-emerald-400">
                        <span>{formatForecastQty(channelFilteredTotals.retailCartons)} كارتون</span>{' '}
                        <span className={`text-[10px] font-normal ${mutedText}`}>
                          ({formatForecastWeight(channelFilteredTotals.retailWeightKg)} كغم)
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-center text-sky-600 dark:text-sky-400">
                        <span>{formatForecastQty(channelFilteredTotals.wholesaleCartons)} كارتون</span>{' '}
                        <span className={`text-[10px] font-normal ${mutedText}`}>
                          ({formatForecastWeight(channelFilteredTotals.wholesaleWeightKg)} كغم)
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-center text-teal-600 dark:text-teal-400">
                        <span>{formatForecastQty(channelFilteredTotals.avgRetailDailyCartons)} كارتون/يوم</span>
                      </td>
                      <td className="py-2.5 px-3 text-center text-blue-600 dark:text-blue-400">
                        <span>{formatForecastQty(channelFilteredTotals.avgWholesaleDailyCartons)} كارتون/يوم</span>
                      </td>
                      <td className="py-2.5 px-3 text-center text-indigo-600 dark:text-indigo-400">
                        <span>{formatForecastQty(channelFilteredTotals.avgDailyCartons)} كارتون/يوم</span>
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>

              {productChannelSummary.totals.unclassifiedWeightKg > 0 && (
                <div
                  className={`px-4 py-2 text-[11px] border-t ${borderCls} ${
                    isDarkMode
                      ? 'bg-amber-950/20 text-amber-300'
                      : 'bg-amber-50 text-amber-800'
                  }`}
                >
                  ملاحظة: توجد مبيعات بوزن{' '}
                  <strong>{formatForecastWeight(productChannelSummary.totals.unclassifiedWeightKg)} كغم</strong>{' '}
                  لمحلات غير مصنّفة أو غير مطابقة في صفحة المسارات، لذا لم تُحتسب ضمن المفرد أو الجملة.
                </div>
              )}

              {filteredChannelSummaryRows.length > visibleChannelSummaryRows.length && (
                <div
                  className={`px-4 py-3 border-t ${borderCls} ${subtleBg} flex flex-wrap items-center justify-between gap-3`}
                >
                  <span className={`text-xs ${mutedText}`}>
                    يتم عرض <strong>{visibleChannelSummaryRows.length.toLocaleString('en-US')}</strong> من أصل{' '}
                    <strong>{filteredChannelSummaryRows.length.toLocaleString('en-US')}</strong> منتج
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        setChannelVisibleLimit((prev) => prev + FORECAST_TABLE_PAGE_SIZE)
                      }
                      className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1.5 shadow-sm transition"
                    >
                      <ChevronDown className="w-4 h-4" />
                      <span>
                        المزيد (
                        {Math.min(
                          FORECAST_TABLE_PAGE_SIZE,
                          filteredChannelSummaryRows.length - visibleChannelSummaryRows.length
                        )}{' '}
                        منتج إضافي)
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setChannelVisibleLimit(filteredChannelSummaryRows.length)}
                      className={`px-3 py-2 rounded-xl border text-xs font-medium ${borderCls} ${mutedText} hover:opacity-80`}
                    >
                      عرض الكل
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* Main Grouped Table */}
      {loadingData ? (
        <div className={`${cardCls} rounded-2xl p-10 flex flex-col items-center gap-3 shadow-sm`}>
          <RefreshCw className="w-7 h-7 animate-spin text-emerald-500" />
          <p className={`text-sm ${mutedText}`}>جاري تحميل بيانات الفوركاست...</p>
        </div>
      ) : rows.length === 0 ? (
        <div className={`${cardCls} rounded-2xl p-10 flex flex-col items-center text-center gap-3 shadow-sm`}>
          <div className="w-14 h-14 rounded-2xl bg-emerald-500/10 text-emerald-500 flex items-center justify-center">
            <FileSpreadsheet className="w-7 h-7" />
          </div>
          <h2 className="text-base font-bold">لا توجد بيانات فوركاست محفوظة حالياً</h2>
          <p className={`text-xs max-w-md ${mutedText}`}>
            اضغط على زر رفع ملف إكسل (.xlsx) لمعاينة الأعمدة وربطها قبل الاستيراد وعرض التوزيع حسب الصنف والمندوب والمحل.
          </p>
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="mt-2 px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold flex items-center gap-2 transition"
          >
            <Upload className="w-4 h-4" />
            <span>اختيار ملف إكسل</span>
          </button>
        </div>
      ) : groups.length === 0 ? (
        <div className={`${cardCls} rounded-2xl p-8 text-center shadow-sm`}>
          <p className={`text-sm font-medium ${mutedText}`}>
            لا توجد نتائج مطابقة للفلاتر المحددة.
          </p>
        </div>
      ) : (
        <div className={`${cardCls} rounded-2xl shadow-sm overflow-hidden`}>
          <div className={`px-4 py-3 border-b ${borderCls} flex flex-wrap items-center justify-between gap-2`}>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-bold">جدول المبيعات المجمّع حسب الصنف (Material)</h2>
              <span className={`text-xs ${mutedText}`}>
                ({groups.length} صنف · عرض {paginatedTable.shownSlots.toLocaleString('en-US')} من{' '}
                {paginatedTable.totalVisibleSlots.toLocaleString('en-US')} سطر)
              </span>
            </div>
            <button
              type="button"
              onClick={toggleAllGroups}
              className={`px-3 py-1 rounded-lg text-xs font-medium border ${borderCls} ${mutedText} hover:opacity-80`}
            >
              {allExpanded ? 'طي الكل' : 'توسيع الكل'}
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs min-w-[780px]">
              <thead className={subtleBg}>
                <tr className={`border-b ${borderCls} ${mutedText}`}>
                  <th className="py-2.5 px-3 text-right font-semibold">المندوب / المحل</th>
                  <th className="py-2.5 px-3 text-center font-semibold">طريقة المطابقة</th>
                  <th className="py-2.5 px-3 text-center font-semibold">التاريخ</th>
                  <th className="py-2.5 px-3 text-center font-semibold">الكمية</th>
                  <th className="py-2.5 px-3 text-left font-semibold">المبلغ / الوزن المباع</th>
                </tr>
              </thead>

              <tbody>
                {paginatedTable.visibleGroups.map(({ group, expanded, visibleRows }) => {
                  const pm = group.productMatch;
                  return (
                    <React.Fragment key={group.key}>
                      {/* Group Header Row (Material) */}
                      <tr
                        onClick={() => toggleGroup(group.key)}
                        className={`cursor-pointer border-b ${borderCls} transition ${
                          isDarkMode
                            ? 'bg-slate-800/80 hover:bg-slate-800'
                            : 'bg-slate-100/90 hover:bg-slate-100'
                        }`}
                      >
                        <td colSpan={3} className="py-3 px-3">
                          <div className="flex items-start gap-2">
                            {expanded ? (
                              <ChevronUp className="w-4 h-4 mt-0.5 text-emerald-500 shrink-0" />
                            ) : (
                              <ChevronDown className="w-4 h-4 mt-0.5 text-emerald-500 shrink-0" />
                            )}
                            <div className="space-y-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-bold text-sm">{group.materialDescription}</span>
                                {group.materialCode && (
                                  <span
                                    dir="ltr"
                                    className={`text-[11px] font-mono px-1.5 py-0.5 rounded ${
                                      isDarkMode ? 'bg-slate-900 text-slate-300' : 'bg-white text-slate-600'
                                    } border ${borderCls}`}
                                  >
                                    {group.materialCode}
                                  </span>
                                )}
                              </div>

                              {/* Small text: item weight + cartons sold OR missing product warning */}
                              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px]">
                                {!pm.matched ? (
                                  <span className="inline-flex items-center gap-1 text-amber-600 dark:text-amber-400 font-semibold">
                                    <AlertTriangle className="w-3 h-3" />
                                    غير موجود في صفحة المنتجات
                                  </span>
                                ) : (
                                  <>
                                    <span className={mutedText}>
                                      وزن القطعة:{' '}
                                      {pm.pieceWeightKg !== null ? (
                                        <strong className={isDarkMode ? 'text-slate-200' : 'text-slate-700'}>
                                          {formatForecastWeight(pm.pieceWeightKg)} كغم
                                        </strong>
                                      ) : (
                                        <span className="text-amber-500 font-semibold">غير محدد</span>
                                      )}
                                    </span>
                                    <span className={mutedText}>
                                      الكارتونات المباعة:{' '}
                                      {group.cartonsBreakdown ? (
                                        <strong className="text-emerald-600 dark:text-emerald-400">
                                          {group.cartonsBreakdown.formatted}
                                        </strong>
                                      ) : (
                                        <span className="text-amber-500 font-semibold">
                                          عدد القطع بالكارتون غير محدد
                                        </span>
                                      )}
                                    </span>
                                    {pm.unitsPerCarton !== null && (
                                      <span className={`text-[10px] ${mutedText}`}>
                                        ({pm.unitsPerCarton} قطعة/كارتون)
                                      </span>
                                    )}
                                  </>
                                )}
                                <span className={`text-[10px] ${mutedText}`}>
                                  · {group.shopCount} محل · {group.repCount} مندوب
                                </span>
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="py-3 px-3 text-center font-bold">
                          {formatForecastQty(group.totalQuantity)}{' '}
                          <span className={`text-[10px] font-normal ${mutedText}`}>{group.uom || 'PC'}</span>
                        </td>
                        <td className="py-3 px-3 text-left">
                          <div className="font-bold text-emerald-600 dark:text-emerald-400">
                            {formatForecastAmount(group.totalAmount)} د.ع
                          </div>
                          <div className={`text-[11px] font-medium ${mutedText}`}>
                            {formatForecastWeight(group.totalNetWeight)} كغم
                          </div>
                        </td>
                      </tr>

                      {/* Detail Rows (Rep & Shop under the Material) */}
                      {expanded &&
                        visibleRows.map((row, idx) => (
                          <tr
                            key={`${group.key}-${row.rowNumber}-${idx}`}
                            className={`border-b ${borderCls} ${
                              isDarkMode ? 'hover:bg-slate-800/40' : 'hover:bg-slate-50'
                            }`}
                          >
                            <td className="py-2.5 pr-8 pl-3">
                              <div className="flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-2">
                                <span
                                  className={`font-semibold ${
                                    row.routeMatch.matched
                                      ? isDarkMode
                                        ? 'text-slate-100'
                                        : 'text-slate-800'
                                      : 'text-rose-500'
                                  }`}
                                >
                                  {row.routeMatch.matched
                                    ? row.routeMatch.delegateName
                                    : 'بدون مندوب (غير مطابق)'}
                                </span>
                                <span className={`hidden sm:inline ${mutedText}`}>—</span>
                                <span className="font-medium">{row.shopDisplayName}</span>
                              </div>
                              <div className={`flex flex-wrap items-center gap-x-2 text-[10px] mt-0.5 ${mutedText}`}>
                                <span dir="ltr" className="font-mono">
                                  #{row.customerCode || '—'}
                                </span>
                                {row.extractedPhones.length > 0 && (
                                  <span dir="ltr" className="font-mono">
                                    {row.extractedPhones[0]}
                                  </span>
                                )}
                                {row.routeMatch.ambiguousReason && (
                                  <span className="text-rose-500 font-medium">
                                    ({row.routeMatch.ambiguousReason})
                                  </span>
                                )}
                              </div>
                            </td>
                            <td className="py-2.5 px-3 text-center">
                              <span
                                className={`inline-block px-2 py-0.5 rounded-lg text-[10px] font-semibold ${ROUTE_METHOD_CLASS(
                                  row.routeMatch.matchMethod,
                                  isDarkMode
                                )}`}
                              >
                                {ROUTE_METHOD_LABEL[row.routeMatch.matchMethod]}
                              </span>
                            </td>
                            <td className={`py-2.5 px-3 text-center font-mono text-[11px] ${mutedText}`} dir="ltr">
                              {row.postingDate || '—'}
                            </td>
                            <td className="py-2.5 px-3 text-center font-medium">
                              {formatForecastQty(row.quantity)}{' '}
                              <span className={`text-[10px] ${mutedText}`}>{row.uom || 'PC'}</span>
                            </td>
                            <td className="py-2.5 px-3 text-left">
                              <div className="font-semibold">
                                {formatForecastAmount(row.amount)} د.ع
                              </div>
                              <div className={`text-[10px] ${mutedText}`}>
                                {formatForecastWeight(row.netWeight)} كغم
                              </div>
                            </td>
                          </tr>
                        ))}
                    </React.Fragment>
                  );
                })}
              </tbody>

              {/* Grand Total Footer Row */}
              <tfoot>
                <tr
                  className={`font-bold border-t-2 ${
                    isDarkMode
                      ? 'bg-emerald-950/40 border-emerald-500/40 text-emerald-200'
                      : 'bg-emerald-50 border-emerald-300 text-emerald-900'
                  }`}
                >
                  <td colSpan={3} className="py-3 px-3 text-sm">
                    الإجمالي الكلي ({filteredRows.length} سجل · {groups.length} صنف)
                  </td>
                  <td className="py-3 px-3 text-center text-sm">
                    {formatForecastQty(totals.quantity)} قطعة
                  </td>
                  <td className="py-3 px-3 text-left">
                    <div className="text-sm">{formatForecastAmount(totals.amount)} د.ع</div>
                    <div className="text-[11px] font-semibold opacity-85">
                      {formatForecastWeight(totals.netWeight)} كغم
                    </div>
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>

          {paginatedTable.remainingSlots > 0 && (
            <div
              className={`px-4 py-3 border-t ${borderCls} ${subtleBg} flex flex-wrap items-center justify-between gap-3`}
            >
              <span className={`text-xs ${mutedText}`}>
                يتم عرض <strong>{paginatedTable.shownSlots.toLocaleString('en-US')}</strong> من أصل{' '}
                <strong>{paginatedTable.totalVisibleSlots.toLocaleString('en-US')}</strong> سطر
              </span>
              <button
                type="button"
                onClick={() => setVisibleRowsLimit((prev) => prev + FORECAST_TABLE_PAGE_SIZE)}
                className="px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-2 shadow-sm transition"
              >
                <ChevronDown className="w-4 h-4" />
                <span>
                  المزيد ({Math.min(FORECAST_TABLE_PAGE_SIZE, paginatedTable.remainingSlots)} سطر إضافي)
                </span>
              </button>
            </div>
          )}
        </div>
      )}

      {/* Upload Preview & Column Mapping Modal */}
      {rawWorkbook && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5"
          dir="rtl"
        >
          <div
            className={`${cardCls} rounded-2xl w-full max-w-5xl max-h-[92vh] flex flex-col shadow-2xl overflow-hidden`}
          >
            {/* Modal Header */}
            <div className={`px-5 py-4 border-b ${borderCls} flex items-center justify-between`}>
              <div>
                <h2 className="text-base font-bold">معاينة الملف وربط الأعمدة قبل الاستيراد</h2>
                <p className={`text-xs mt-0.5 ${mutedText}`}>
                  الملف: <strong>{rawWorkbook.fileName}</strong>
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setRawWorkbook(null);
                  rawBufferRef.current = null;
                }}
                className={`p-2 rounded-xl hover:opacity-75 ${mutedText}`}
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Modal Body */}
            <div className="p-5 overflow-y-auto space-y-4 flex-1">
              {/* Sheet & Header Row Selectors */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {rawWorkbook.sheetNames.length > 1 && (
                  <div>
                    <label className={`block text-[11px] font-medium mb-1 ${mutedText}`}>
                      ورقة العمل
                    </label>
                    <select
                      value={rawWorkbook.sheetName}
                      onChange={(e) => handleSheetChange(e.target.value)}
                      className={`w-full px-3 py-2 rounded-xl text-xs outline-none ${inputCls}`}
                    >
                      {rawWorkbook.sheetNames.map((name) => (
                        <option key={name} value={name}>
                          {name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div>
                  <label className={`block text-[11px] font-medium mb-1 ${mutedText}`}>
                    رقم صف العناوين (Header Row)
                  </label>
                  <select
                    value={headerRowIndex}
                    onChange={(e) => handleHeaderRowChange(Number(e.target.value))}
                    className={`w-full px-3 py-2 rounded-xl text-xs outline-none ${inputCls}`}
                  >
                    {Array.from({ length: Math.min(rawWorkbook.rows.length, 15) }, (_, idx) => (
                      <option key={idx} value={idx}>
                        صف {idx + 1}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Column Mapping Grid */}
              <div>
                <h3 className="text-xs font-bold mb-2">ربط الأعمدة المطلوبة (9 أعمدة)</h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                  {FORECAST_FIELD_META.map((field) => (
                    <div key={field.key} className={`rounded-xl p-2.5 border ${borderCls} ${subtleBg}`}>
                      <label className="block text-[11px] font-semibold mb-1">
                        {field.labelAr}
                        {field.required && <span className="text-rose-500 mr-1">*</span>}
                      </label>
                      <select
                        value={columnMapping[field.key]}
                        onChange={(e) => updateMappingField(field.key, Number(e.target.value))}
                        className={`w-full px-2.5 py-1.5 rounded-lg text-xs outline-none ${inputCls}`}
                      >
                        <option value={-1}>— غير محدد —</option>
                        {headerOptions.map((opt) => (
                          <option key={opt.index} value={opt.index}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  ))}
                </div>
              </div>

              {/* Live Parse Summary */}
              {missingRequiredFields.length > 0 ? (
                <div
                  className={`rounded-xl p-3 text-xs border flex items-start gap-2 ${
                    isDarkMode
                      ? 'bg-amber-500/10 border-amber-500/30 text-amber-200'
                      : 'bg-amber-50 border-amber-200 text-amber-800'
                  }`}
                >
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>يرجى ربط الأعمدة المطلوبة التالية: {missingRequiredFields.join('، ')}</span>
                </div>
              ) : previewParse ? (
                <div className={`rounded-xl p-3.5 border ${borderCls} ${subtleBg} space-y-2`}>
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
                    <span className="flex items-center gap-1 font-semibold text-emerald-600 dark:text-emerald-400">
                      <Info className="w-3.5 h-3.5" />
                      صفوف صالحة: {previewParse.rows.length}
                    </span>
                    <span className={mutedText}>
                      مجاميع فرعية تم تجاوزها للتحقق: <strong>{previewParse.subtotals.length}</strong>
                    </span>
                    <span className={mutedText}>
                      إجمالي كلي تم تجاوزه: <strong>{previewParse.grandTotal ? 'نعم' : 'لا'}</strong>
                    </span>
                    <span className={mutedText}>
                      صفوف فارغة: <strong>{previewParse.skippedEmptyCount}</strong>
                    </span>
                    {previewParse.invalidDateCount > 0 && (
                      <span className="text-amber-500 font-semibold">
                        تواريخ غير صالحة: {previewParse.invalidDateCount}
                      </span>
                    )}
                  </div>

                  {previewVerification && previewVerification.items.length > 0 && (
                    <div
                      className={`text-xs font-medium ${
                        previewVerification.mismatches.length > 0
                          ? 'text-rose-500'
                          : 'text-emerald-600 dark:text-emerald-400'
                      }`}
                    >
                      {previewVerification.mismatches.length > 0
                        ? `تحذير: يوجد عدم تطابق في ${previewVerification.mismatches.length} مجموع فرعي/كلي مقارنة بمجاميع الملف.`
                        : `تم التحقق: جميع المجاميع الفرعية (${previewVerification.matchedCount}) مطابقة تماماً.`}
                    </div>
                  )}
                </div>
              ) : null}

              {/* Raw Preview Table (first 10 rows after header) */}
              <div>
                <h3 className="text-xs font-bold mb-2">معاينة أول 10 صفوف من الملف</h3>
                <div className={`overflow-x-auto rounded-xl border ${borderCls}`}>
                  <table className="w-full text-[11px] min-w-[680px]">
                    <thead className={subtleBg}>
                      <tr className={`border-b ${borderCls}`}>
                        <th className="py-2 px-2 text-center font-semibold w-10">#</th>
                        {headerOptions.slice(0, 12).map((opt) => (
                          <th key={opt.index} className="py-2 px-2 text-right font-semibold whitespace-nowrap">
                            {opt.label}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className={`divide-y ${borderCls}`}>
                      {rawWorkbook.rows
                        .slice(headerRowIndex + 1, headerRowIndex + 11)
                        .map((r, idx) => (
                          <tr key={idx}>
                            <td className={`py-1.5 px-2 text-center ${mutedText}`}>
                              {headerRowIndex + idx + 2}
                            </td>
                            {headerOptions.slice(0, 12).map((opt) => (
                              <td
                                key={opt.index}
                                className="py-1.5 px-2 whitespace-nowrap max-w-[200px] truncate"
                              >
                                {String(r[opt.index] ?? '')}
                              </td>
                            ))}
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>

            {/* Modal Footer */}
            <div className={`px-5 py-3.5 border-t ${borderCls} flex items-center justify-end gap-2`}>
              <button
                type="button"
                onClick={() => {
                  setRawWorkbook(null);
                  rawBufferRef.current = null;
                }}
                className={`px-4 py-2 rounded-xl border text-xs font-medium ${borderCls} ${mutedText}`}
              >
                إلغاء
              </button>
              <button
                type="button"
                onClick={handleConfirmImport}
                disabled={
                  savingData ||
                  missingRequiredFields.length > 0 ||
                  !previewParse ||
                  previewParse.rows.length === 0
                }
                className="px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-2 transition"
              >
                {savingData ? <RefreshCw className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
                <span>تأكيد الاستيراد والحفظ</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default ForecastScreen;
