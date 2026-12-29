import React, { useMemo } from 'react';
import * as XLSX from 'xlsx';
import { Download, Info } from 'lucide-react';
import { Report11CategoryName } from './Report11Screen';
import {
  ProgressReportDelegateRow,
  UploadedProgressReportData,
} from './ProgressReportExcelSection';

export interface DailyTargetCategoryMeta {
  key: Report11CategoryName;
  enLabel: string;
  arLabel: string;
}

export interface DailyTargetDelegateMeta {
  code: string;
  delegateName: string;
  iOrderName: string;
  prevSales: Record<string, number>;
}

interface DailySalesTargetSectionProps {
  targetMonth: string;
  categories: DailyTargetCategoryMeta[];
  delegates: DailyTargetDelegateMeta[];
  companyTargets: Record<string, number>;
  uploadedReport: UploadedProgressReportData | null;
  isDarkMode: boolean;
  onNotify?: (type: 'success' | 'error' | 'info', text: string) => void;
}

const fmtInt = (n: number): string => Math.round(n || 0).toLocaleString('en-US');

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
  const remainder = targetTotal - floors.reduce((acc, v) => acc + v, 0);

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

export const DailySalesTargetSection: React.FC<DailySalesTargetSectionProps> = ({
  targetMonth,
  categories,
  delegates,
  companyTargets,
  uploadedReport,
  isDarkMode,
  onNotify,
}) => {
  // Distribute Step 1 company target for each category DIRECTLY across delegates
  // strictly proportional to each delegate's `Sales iqd` in that category from the uploaded report — ZERO remainder!
  const calc = useMemo(() => {
    const hasUploadedSales = Boolean(uploadedReport && uploadedReport.delegates.length > 0);

    const reportByCode = new Map<string, ProgressReportDelegateRow>();
    if (uploadedReport) {
      uploadedReport.delegates.forEach((r) => {
        reportByCode.set(String(r.code).trim(), r);
      });
    }

    const perDelegateDaily: Record<string, Record<string, number>> = {};
    const perDelegateSalesIqd: Record<string, Record<string, number>> = {};
    const perDelegateSalesSharePct: Record<string, Record<string, number>> = {};

    delegates.forEach((d) => {
      perDelegateDaily[d.code] = {};
      perDelegateSalesIqd[d.code] = {};
      perDelegateSalesSharePct[d.code] = {};
    });

    const dailyCompanyByCat: Record<string, number> = {};
    const distributedDailyByCat: Record<string, number> = {};
    let companyDailyGrand = 0;
    let distributedDailyGrand = 0;
    let totalReportSalesGrand = 0;

    categories.forEach((cat) => {
      // Step 1 company target per category IS the exact daily target to distribute
      const catTarget = Math.max(0, Math.round(companyTargets[cat.key] || 0));
      dailyCompanyByCat[cat.key] = catTarget;
      companyDailyGrand += catTarget;

      // Exact Sales iqd per delegate for THIS category from the uploaded progress report
      const catSalesWeights = delegates.map((d) => {
        const repRow = reportByCode.get(String(d.code).trim());
        if (repRow) {
          return Math.max(0, Number(repRow.categories?.[cat.key]?.sales || 0));
        }
        return Math.max(0, Number(d.prevSales?.[cat.key] || 0));
      });

      const totalCatSales = catSalesWeights.reduce((s, w) => s + w, 0);
      totalReportSalesGrand += totalCatSales;

      // Allocate ENTIRE company category target across delegates by their Sales iqd share — ZERO remainder
      const dailyAlloc = distributeExactInteger(catTarget, catSalesWeights);

      let catDistSum = 0;
      dailyAlloc.forEach((val, idx) => {
        const code = delegates[idx].code;
        perDelegateDaily[code][cat.key] = val;
        perDelegateSalesIqd[code][cat.key] = catSalesWeights[idx];
        perDelegateSalesSharePct[code][cat.key] =
          totalCatSales > 0 ? (catSalesWeights[idx] / totalCatSales) * 100 : 100 / Math.max(1, delegates.length);
        catDistSum += val;
      });

      distributedDailyByCat[cat.key] = catDistSum;
      distributedDailyGrand += catDistSum;
    });

    const rows = delegates.map((d) => {
      const totalDaily = categories.reduce((s, c) => s + (perDelegateDaily[d.code][c.key] || 0), 0);
      return {
        delegate: d,
        dailyByCat: perDelegateDaily[d.code],
        salesIqdByCat: perDelegateSalesIqd[d.code],
        salesSharePctByCat: perDelegateSalesSharePct[d.code],
        totalDaily,
      };
    });

    return {
      hasUploadedSales,
      rows,
      dailyCompanyByCat,
      distributedDailyByCat,
      companyDailyGrand,
      distributedDailyGrand,
      totalReportSalesGrand,
      remainder: companyDailyGrand - distributedDailyGrand,
    };
  }, [delegates, categories, companyTargets, uploadedReport]);

  const handleExportDailyExcel = () => {
    if (calc.companyDailyGrand <= 0) {
      onNotify?.('error', 'أدخل هدف الشركة الجديد أولاً لتصدير جدول التاركت اليومي.');
      return;
    }

    try {
      const titleRow = [
        `التاركت اليومي للمندوبين حسب مبيعات كل صنف (${targetMonth})`,
        '',
        ...categories.map((c) => calc.dailyCompanyByCat[c.key] || 0),
        calc.companyDailyGrand,
      ];

      const headerRow = [
        'Code',
        'iOrder Name',
        ...categories.map((c) => c.enLabel),
        'Total',
      ];

      const delegateRows = calc.rows.map((r) => [
        r.delegate.code,
        r.delegate.iOrderName || r.delegate.delegateName,
        ...categories.map((c) => r.dailyByCat[c.key] || 0),
        r.totalDaily,
      ]);

      const sumRow = [
        `مجموع التوزيع (الباقي = ${calc.remainder})`,
        '',
        ...categories.map((c) => calc.distributedDailyByCat[c.key] || 0),
        calc.distributedDailyGrand,
      ];

      const allRows = [titleRow, headerRow, ...delegateRows, sumRow];
      const ws = XLSX.utils.aoa_to_sheet(allRows);
      const lastRow = 2 + delegateRows.length;
      ws['!merges'] = [
        { s: { r: 0, c: 0 }, e: { r: 0, c: 1 } },
        { s: { r: lastRow, c: 0 }, e: { r: lastRow, c: 1 } },
      ];
      ws['!cols'] = [
        { wch: 12 },
        { wch: 28 },
        ...categories.map((c) => ({ wch: Math.max(12, c.enLabel.length + 2) })),
        { wch: 14 },
      ];

      for (let r = 0; r < allRows.length; r++) {
        if (r === 1) continue;
        for (let c = 2; c <= 2 + categories.length; c++) {
          const addr = XLSX.utils.encode_cell({ r, c });
          if (ws[addr] && typeof ws[addr].v === 'number') {
            ws[addr].t = 'n';
            ws[addr].z = '#,##0';
          }
        }
      }

      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, 'التاركت اليومي');
      XLSX.writeFile(wb, `التاركت_اليومي_${targetMonth}.xlsx`);
      onNotify?.('success', `تم تنزيل جدول التاركت اليومي (التاركت_اليومي_${targetMonth}.xlsx) بنجاح.`);
    } catch (err) {
      console.error('Export daily target excel error:', err);
      onNotify?.('error', 'تعذر تصدير ملف التاركت اليومي.');
    }
  };

  return (
    <div
      className={`rounded-xl border overflow-hidden ${
        isDarkMode ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-200'
      }`}
    >
      {/* Header Bar */}
      <div className="px-3 py-2.5 border-b border-slate-100 dark:border-slate-800 flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
        <div className="flex items-start gap-2 min-w-0">
          <span className="w-5 h-5 mt-0.5 rounded bg-teal-600 text-white text-[11px] font-mono font-black flex items-center justify-center shrink-0">
            4
          </span>
          <div className="min-w-0">
            <h2 className="font-black text-xs sm:text-sm text-slate-900 dark:text-white leading-tight">
              جدول التاركت اليومي للمندوبين حسب المبيعات الفعلية لكل صنف (بدون باقي)
            </h2>
            <p className="text-[10.5px] font-bold text-slate-500 dark:text-slate-400 mt-0.5">
              يُوزَّع كامل <b>هدف الشركة الجديد لكل صنف</b> مباشرةً على المندوبين حسب <b>مبيعات</b> كل مندوب في الصنف نفسه من تقرير المبيعات والأهداف المرفوع — الباقي ={' '}
              <b className="font-mono text-emerald-600 dark:text-emerald-400">{calc.remainder}</b>.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap shrink-0">
          <div className="px-2 py-1 rounded-lg bg-teal-50 dark:bg-teal-950/50 border border-teal-200 dark:border-teal-800 text-[10.5px] font-bold text-teal-900 dark:text-teal-200 whitespace-nowrap">
            هدف الشركة اليومي:{' '}
            <span className="font-mono tabular-nums font-black">{fmtInt(calc.companyDailyGrand)}</span>
          </div>

          <button
            type="button"
            onClick={handleExportDailyExcel}
            disabled={calc.companyDailyGrand <= 0}
            className="h-7 px-2.5 rounded-lg bg-teal-600 hover:bg-teal-500 text-white text-[11px] font-black inline-flex items-center gap-1 cursor-pointer disabled:opacity-50 whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            <span>تنزيل Excel</span>
          </button>
        </div>
      </div>

      {/* Warning if progress report not yet uploaded */}
      {!calc.hasUploadedSales && (
        <div className="px-3 py-1.5 bg-amber-50/75 dark:bg-amber-950/35 border-b border-amber-200/70 dark:border-amber-900/50 text-amber-900 dark:text-amber-200 text-[10.5px] font-bold flex items-center gap-1.5">
          <Info className="w-3.5 h-3.5 shrink-0" />
          <span>
            لم يتم رفع تقرير المبيعات والأهداف المرفوع (حتى اليوم) بعد — سيتم التوزيع الآن حسب المبيعات المسجلة إن وجدت أو بالتساوي حتى ترفع ملف التقرير.
          </span>
        </div>
      )}

      {/* Clean Daily Target Table */}
      <div className="overflow-x-auto">
        <table className="w-full text-center border-collapse text-[11px] min-w-[1220px]" dir="ltr">
          <thead>
            {/* Row 1: Exact Company Target per category from Step 1 */}
            <tr className="bg-teal-700 text-white font-mono tabular-nums font-black border-b border-black/25">
              <th
                colSpan={2}
                className="py-1.5 px-2.5 text-right font-sans text-[11px] sticky left-0 bg-teal-700 z-20"
                dir="rtl"
              >
                هدف الشركة اليومي ({targetMonth})
              </th>
              {categories.map((cat) => (
                <th
                  key={`d_top_${cat.key}`}
                  className="py-1.5 px-1.5 whitespace-nowrap border-l border-white/20"
                >
                  {fmtInt(calc.dailyCompanyByCat[cat.key] || 0)}
                </th>
              ))}
              <th className="py-1.5 px-2 whitespace-nowrap bg-teal-800 border-l border-white/25">
                {fmtInt(calc.companyDailyGrand)}
              </th>
            </tr>

            {/* Row 2: Column Headers */}
            <tr className="bg-teal-600 text-white font-black border-b border-slate-300/40">
              <th className="py-2 px-2 whitespace-nowrap sticky left-0 bg-teal-600 z-20">Code</th>
              <th className="py-2 px-2 whitespace-nowrap min-w-[175px]">iOrder Name</th>
              {categories.map((cat) => (
                <th
                  key={`d_hdr_${cat.key}`}
                  className="py-1.5 px-1.5 leading-tight border-l border-white/15 min-w-[82px]"
                >
                  <div className="text-[10.5px] font-black">{cat.enLabel}</div>
                  <div className="text-[9px] font-bold text-white/85 mt-0.5">{cat.arLabel}</div>
                </th>
              ))}
              <th className="py-2 px-2 whitespace-nowrap bg-teal-800 border-l border-white/25">
                <div>Total</div>
                <div className="text-[9px] font-bold text-white/85 mt-0.5">يومي</div>
              </th>
            </tr>
          </thead>

          <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
            {calc.rows.map((r, rIdx) => (
              <tr
                key={`d_row_${r.delegate.code}`}
                className={
                  rIdx % 2 === 0
                    ? isDarkMode
                      ? 'bg-slate-900'
                      : 'bg-white'
                    : isDarkMode
                    ? 'bg-slate-950/60'
                    : 'bg-teal-50/40'
                }
              >
                <td
                  className={`py-2 px-2 font-mono tabular-nums font-bold text-slate-700 dark:text-slate-300 sticky left-0 z-10 whitespace-nowrap ${
                    rIdx % 2 === 0
                      ? isDarkMode
                        ? 'bg-slate-900'
                        : 'bg-white'
                      : isDarkMode
                      ? 'bg-slate-950'
                      : 'bg-[#f2fbfa]'
                  }`}
                >
                  {r.delegate.code}
                </td>
                <td
                  className="py-2 px-2 font-black text-slate-900 dark:text-white whitespace-nowrap text-right"
                  dir="rtl"
                >
                  {r.delegate.iOrderName || r.delegate.delegateName}
                </td>
                {categories.map((cat) => {
                  const val = r.dailyByCat[cat.key] || 0;
                  const salesVal = r.salesIqdByCat[cat.key] || 0;
                  const sharePct = r.salesSharePctByCat[cat.key] || 0;
                  return (
                    <td
                      key={`d_cell_${r.delegate.code}_${cat.key}`}
                      className="py-2 px-1.5 font-mono tabular-nums font-black text-slate-900 dark:text-white border-l border-slate-100 dark:border-slate-800 whitespace-nowrap"
                      title={`مبيعات: ${fmtInt(salesVal)} · حصة المندوب: ${sharePct.toFixed(1)}%`}
                    >
                      {fmtInt(val)}
                    </td>
                  );
                })}
                <td className="py-2 px-2 font-mono tabular-nums font-black text-teal-700 dark:text-teal-400 bg-teal-50/70 dark:bg-teal-950/30 border-l border-slate-200 dark:border-slate-800 whitespace-nowrap">
                  {fmtInt(r.totalDaily)}
                </td>
              </tr>
            ))}

            {/* Bottom Zero-Remainder Sum Row */}
            <tr className="bg-emerald-50 dark:bg-emerald-950/40 font-mono tabular-nums font-black text-emerald-900 dark:text-emerald-200 border-t-2 border-emerald-500/50">
              <td
                colSpan={2}
                className="py-2 px-2.5 text-right font-sans text-[11px] sticky left-0 bg-emerald-50 dark:bg-emerald-950 z-10"
                dir="rtl"
              >
                مجموع التوزيع (الباقي = {calc.remainder})
              </td>
              {categories.map((cat) => {
                const diff = (calc.dailyCompanyByCat[cat.key] || 0) - (calc.distributedDailyByCat[cat.key] || 0);
                return (
                  <td
                    key={`d_sum_${cat.key}`}
                    className="py-2 px-1.5 border-l border-emerald-200/60 dark:border-emerald-900/50 whitespace-nowrap"
                    title={`الباقي: ${diff}`}
                  >
                    {fmtInt(calc.distributedDailyByCat[cat.key] || 0)}
                  </td>
                );
              })}
              <td className="py-2 px-2 bg-emerald-600 text-white border-l border-emerald-500 whitespace-nowrap">
                {fmtInt(calc.distributedDailyGrand)}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  );
};

export default DailySalesTargetSection;
