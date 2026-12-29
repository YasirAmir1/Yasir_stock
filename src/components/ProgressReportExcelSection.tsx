import React from 'react';
import {
  Calendar,
  Clock,
  FileSpreadsheet,
  Trash2,
  Upload,
} from 'lucide-react';
import { Report11CategoryName } from './Report11Screen';

export interface ProgressReportCategoryCell {
  target: number;
  sales: number;
  achvPct: number;
  inc: number;
}

export interface ProgressReportDelegateRow {
  code: string;
  region: string;
  name: string;
  overall: ProgressReportCategoryCell;
  categories: Record<string, ProgressReportCategoryCell>;
}

export interface UploadedProgressReportData {
  fileName?: string;
  reportDate: string;
  workingDays: number;
  elapsedDays: number;
  remainingDays: number;
  delegates: ProgressReportDelegateRow[];
  uploadedAt: string;
}

export interface ProgressReportCategoryMeta {
  key: Report11CategoryName;
  enLabel: string;
  arLabel: string;
}

interface ProgressReportExcelSectionProps {
  report: UploadedProgressReportData | null;
  categories: ProgressReportCategoryMeta[];
  isDarkMode: boolean;
  onUploadClick: () => void;
  onClearReport?: () => void;
}

const fmtInt = (n: number): string => Math.round(n || 0).toLocaleString('en-US');

const fmtPct = (n: number): string => `${Math.round(n || 0)}%`;

const achvTextColor = (pct: number): string => {
  if (pct >= 100) return 'text-emerald-700 dark:text-emerald-400 font-black';
  if (pct >= 75) return 'text-amber-700 dark:text-amber-400 font-bold';
  return 'text-rose-700 dark:text-rose-400 font-bold';
};

export const ProgressReportExcelSection: React.FC<ProgressReportExcelSectionProps> = ({
  report,
  categories,
  isDarkMode,
  onUploadClick,
  onClearReport,
}) => {
  // Compute column totals across all delegates
  const totals = React.useMemo(() => {
    const emptyCell = (): ProgressReportCategoryCell => ({ target: 0, sales: 0, achvPct: 0, inc: 0 });
    const overall = emptyCell();
    const byCat: Record<string, ProgressReportCategoryCell> = {};
    categories.forEach((c) => {
      byCat[c.key] = emptyCell();
    });

    if (report) {
      report.delegates.forEach((row) => {
        overall.target += row.overall?.target || 0;
        overall.sales += row.overall?.sales || 0;
        overall.inc += row.overall?.inc || 0;
        categories.forEach((c) => {
          const cell = row.categories?.[c.key];
          if (!cell) return;
          byCat[c.key].target += cell.target || 0;
          byCat[c.key].sales += cell.sales || 0;
          byCat[c.key].inc += cell.inc || 0;
        });
      });

      overall.achvPct = overall.target > 0 ? (overall.sales / overall.target) * 100 : 0;
      categories.forEach((c) => {
        const t = byCat[c.key];
        t.achvPct = t.target > 0 ? (t.sales / t.target) * 100 : 0;
      });
    }

    return { overall, byCat };
  }, [report, categories]);

  return (
    <div
      className={`rounded-xl border overflow-hidden ${
        isDarkMode ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-200'
      }`}
    >
      {/* Header Bar */}
      <div className="px-3 py-2.5 border-b border-slate-100 dark:border-slate-800 flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
        <div className="flex items-start gap-2 min-w-0">
          <span className="w-5 h-5 mt-0.5 rounded bg-indigo-700 text-white text-[11px] font-mono font-black flex items-center justify-center shrink-0">
            3
          </span>
          <div className="min-w-0">
            <h2 className="font-black text-xs sm:text-sm text-slate-900 dark:text-white leading-tight">
              تقرير المبيعات والأهداف المرفوع (حتى اليوم) — مرجع توزيع التاركت الجديد
            </h2>
            <p className="text-[10.5px] font-bold text-slate-500 dark:text-slate-400 mt-0.5">
              ارفع ملف إكسل الشركة الذي يحتوي على تاركت ومبيعات و % وحوافز لكل صنف، ليتم عرضه هنا واعتماد مبيعاته تلقائياً في توزيع التاركت الجديد أعلاه.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 flex-wrap shrink-0">
          {report && (
            <div className="flex items-center gap-2 px-2.5 py-1 rounded-lg bg-indigo-50 dark:bg-indigo-950/50 border border-indigo-200 dark:border-indigo-800 text-[10.5px] font-bold text-indigo-900 dark:text-indigo-200">
              {report.reportDate && (
                <span className="inline-flex items-center gap-1">
                  <Calendar className="w-3 h-3 text-indigo-600 dark:text-indigo-400" />
                  <span className="font-mono tabular-nums" dir="ltr">{report.reportDate}</span>
                </span>
              )}
              {report.workingDays > 0 && (
                <span className="inline-flex items-center gap-1 border-r border-indigo-200 dark:border-indigo-800 pr-2">
                  <Clock className="w-3 h-3 text-indigo-600 dark:text-indigo-400" />
                  <span>
                    عمل: <b className="font-mono tabular-nums">{report.workingDays}</b> · منقضي:{' '}
                    <b className="font-mono tabular-nums">{report.elapsedDays}</b> · متبقي:{' '}
                    <b className="font-mono tabular-nums">{report.remainingDays}</b>
                  </span>
                </span>
              )}
            </div>
          )}

          <button
            type="button"
            onClick={onUploadClick}
            className="h-7 px-2.5 rounded-lg bg-indigo-700 hover:bg-indigo-600 text-white text-[11px] font-black inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>{report ? 'تحديث ملف التقرير' : 'رفع تقرير المبيعات والأهداف'}</span>
          </button>

          {report && onClearReport && (
            <button
              type="button"
              onClick={onClearReport}
              title="مسح التقرير المرفوع"
              className="h-7 px-2 rounded-lg border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer hover:bg-rose-100 dark:hover:bg-rose-900/50"
            >
              <Trash2 className="w-3 h-3" />
              <span>مسح</span>
            </button>
          )}
        </div>
      </div>

      {/* Empty State */}
      {!report || report.delegates.length === 0 ? (
        <div className="p-6 flex flex-col items-center justify-center text-center gap-2">
          <div className="w-10 h-10 rounded-xl bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 flex items-center justify-center">
            <FileSpreadsheet className="w-5 h-5" />
          </div>
          <p className="text-xs font-black text-slate-700 dark:text-slate-200">
            لم يتم رفع تقرير المبيعات والأهداف (حتى اليوم) بعد
          </p>
          <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400 max-w-md leading-relaxed">
            عند رفع ملف الإكسل (الذي يضم أعمدة Code، Region، Name، ثم IQD والأصناف الـ 15 بأعمدتها الأربعة: تاركت، مبيعات، %، حوافز) سيتم عرضه كاملاً هنا وتُستخدم مبيعاته تلقائياً لتقسيم التاركت الجديد لكل مندوب ولكل صنف.
          </p>
          <button
            type="button"
            onClick={onUploadClick}
            className="mt-1 h-8 px-3.5 rounded-lg bg-indigo-700 hover:bg-indigo-600 text-white text-[11.5px] font-black inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>اختيار ملف Excel ورفعه</span>
          </button>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-center border-collapse text-[10px] min-w-[2600px]" dir="ltr">
            <thead>
              {/* Group Header Row matching image_2629abca.png */}
              <tr className="text-white font-black">
                <th
                  colSpan={3}
                  className="py-1.5 px-2 sticky left-0 z-20 bg-[#1e3a5f] border border-slate-300/30 text-[10.5px]"
                >
                  {report.reportDate ? `Report Date: ${report.reportDate}` : 'من هنا التغيير'}
                </th>
                <th
                  colSpan={4}
                  className="py-1.5 px-1.5 bg-[#0f5e6e] border border-white/25 text-[10.5px] whitespace-nowrap"
                >
                  IQD (الإجمالي)
                </th>
                {categories.map((cat, idx) => (
                  <th
                    key={`prg_grp_${cat.key}`}
                    colSpan={4}
                    className={`py-1.5 px-1.5 border border-white/25 text-[10.5px] whitespace-nowrap ${
                      idx % 2 === 0 ? 'bg-[#007a6e]' : 'bg-[#0b5c7d]'
                    }`}
                  >
                    {cat.enLabel}
                  </th>
                ))}
              </tr>

              {/* Sub-Header Row */}
              <tr className="bg-[#1b4965] text-white font-bold text-[9.5px]">
                <th className="py-1.5 px-1.5 sticky left-0 z-20 bg-[#1b4965] border border-white/20 whitespace-nowrap">
                  Code
                </th>
                <th className="py-1.5 px-1.5 border border-white/20 whitespace-nowrap">Region</th>
                <th className="py-1.5 px-2 border border-white/20 whitespace-nowrap min-w-[155px]">
                  Name
                </th>

                {/* IQD Overall Sub-Columns */}
                <th className="py-1.5 px-1 border border-white/20 whitespace-nowrap bg-[#13697a]">تاركت</th>
                <th className="py-1.5 px-1 border border-white/20 whitespace-nowrap bg-[#13697a]">مبيعات</th>
                <th className="py-1.5 px-1 border border-white/20 whitespace-nowrap bg-[#13697a]">%</th>
                <th className="py-1.5 px-1 border border-white/20 whitespace-nowrap bg-[#8c1d40] text-rose-100">حوافز</th>

                {/* 15 Category Sub-Columns */}
                {categories.map((cat, idx) => (
                  <React.Fragment key={`prg_sub_${cat.key}`}>
                    <th
                      className={`py-1.5 px-1 border border-white/20 whitespace-nowrap ${
                        idx % 2 === 0 ? 'bg-[#00897b]' : 'bg-[#0e6b91]'
                      }`}
                    >
                      تاركت
                    </th>
                    <th
                      className={`py-1.5 px-1 border border-white/20 whitespace-nowrap ${
                        idx % 2 === 0 ? 'bg-[#00897b]' : 'bg-[#0e6b91]'
                      }`}
                    >
                      مبيعات
                    </th>
                    <th
                      className={`py-1.5 px-1 border border-white/20 whitespace-nowrap ${
                        idx % 2 === 0 ? 'bg-[#00897b]' : 'bg-[#0e6b91]'
                      }`}
                    >
                      %
                    </th>
                    <th className="py-1.5 px-1 border border-white/20 whitespace-nowrap bg-[#8c1d40] text-rose-100">
                      حوافز
                    </th>
                  </React.Fragment>
                ))}
              </tr>
            </thead>

            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {report.delegates.map((row, rIdx) => (
                <tr
                  key={`prg_row_${row.code}`}
                  className={
                    rIdx % 2 === 0
                      ? isDarkMode
                        ? 'bg-slate-900'
                        : 'bg-[#fff7f0]'
                      : isDarkMode
                      ? 'bg-slate-950/60'
                      : 'bg-white'
                  }
                >
                  <td
                    className={`py-1.5 px-1.5 font-mono tabular-nums font-bold text-slate-700 dark:text-slate-200 sticky left-0 z-10 border-r border-slate-200 dark:border-slate-700 whitespace-nowrap ${
                      rIdx % 2 === 0
                        ? isDarkMode
                          ? 'bg-slate-900'
                          : 'bg-[#fff7f0]'
                        : isDarkMode
                        ? 'bg-slate-950'
                        : 'bg-white'
                    }`}
                  >
                    {row.code}
                  </td>
                  <td className="py-1.5 px-1.5 font-bold text-slate-600 dark:text-slate-300 border-r border-slate-200/70 dark:border-slate-800 whitespace-nowrap">
                    {row.region || 'Tikrit'}
                  </td>
                  <td
                    className="py-1.5 px-2 font-black text-slate-900 dark:text-white border-r border-slate-300 dark:border-slate-700 whitespace-nowrap text-right"
                    dir="rtl"
                  >
                    {row.name}
                  </td>

                  {/* Overall IQD */}
                  <td className="py-1.5 px-1 font-mono tabular-nums font-bold text-slate-700 dark:text-slate-200 border-r border-slate-100 dark:border-slate-800 whitespace-nowrap">
                    {fmtInt(row.overall.target)}
                  </td>
                  <td className="py-1.5 px-1 font-mono tabular-nums font-black text-slate-900 dark:text-white border-r border-slate-100 dark:border-slate-800 whitespace-nowrap">
                    {fmtInt(row.overall.sales)}
                  </td>
                  <td className={`py-1.5 px-1 font-mono tabular-nums border-r border-slate-100 dark:border-slate-800 whitespace-nowrap ${achvTextColor(row.overall.achvPct)}`}>
                    {fmtPct(row.overall.achvPct)}
                  </td>
                  <td className="py-1.5 px-1 font-mono tabular-nums font-bold text-slate-600 dark:text-slate-300 border-r border-slate-300 dark:border-slate-700 whitespace-nowrap">
                    {fmtInt(row.overall.inc)}
                  </td>

                  {/* 15 Categories */}
                  {categories.map((cat) => {
                    const cell = row.categories?.[cat.key] || { target: 0, sales: 0, achvPct: 0, inc: 0 };
                    return (
                      <React.Fragment key={`prg_c_${row.code}_${cat.key}`}>
                        <td className="py-1.5 px-1 font-mono tabular-nums font-bold text-slate-700 dark:text-slate-300 border-r border-slate-100 dark:border-slate-800 whitespace-nowrap">
                          {fmtInt(cell.target)}
                        </td>
                        <td className="py-1.5 px-1 font-mono tabular-nums font-black text-slate-900 dark:text-white border-r border-slate-100 dark:border-slate-800 whitespace-nowrap">
                          {fmtInt(cell.sales)}
                        </td>
                        <td
                          className={`py-1.5 px-1 font-mono tabular-nums border-r border-slate-100 dark:border-slate-800 whitespace-nowrap ${
                            cell.target > 0 ? achvTextColor(cell.achvPct) : 'text-slate-300 dark:text-slate-600'
                          }`}
                        >
                          {cell.target > 0 ? fmtPct(cell.achvPct) : '—'}
                        </td>
                        <td className="py-1.5 px-1 font-mono tabular-nums font-bold text-slate-500 dark:text-slate-400 border-r border-slate-300/80 dark:border-slate-700 whitespace-nowrap">
                          {fmtInt(cell.inc)}
                        </td>
                      </React.Fragment>
                    );
                  })}
                </tr>
              ))}

              {/* Summary / Supervisor Total Row */}
              <tr className="bg-[#0b5c7d] text-white font-mono tabular-nums font-black border-t-2 border-slate-900/20">
                <td
                  colSpan={3}
                  className="py-2 px-2 text-right font-sans text-[10.5px] sticky left-0 z-10 bg-[#0b5c7d] border-r border-white/25 whitespace-nowrap"
                  dir="rtl"
                >
                  المجموع الكلي ({report.delegates.length} مندوب)
                </td>
                <td className="py-2 px-1 border-r border-white/20 whitespace-nowrap">
                  {fmtInt(totals.overall.target)}
                </td>
                <td className="py-2 px-1 border-r border-white/20 whitespace-nowrap">
                  {fmtInt(totals.overall.sales)}
                </td>
                <td className="py-2 px-1 border-r border-white/20 whitespace-nowrap">
                  {fmtPct(totals.overall.achvPct)}
                </td>
                <td className="py-2 px-1 border-r border-white/30 whitespace-nowrap">
                  {fmtInt(totals.overall.inc)}
                </td>

                {categories.map((cat) => {
                  const t = totals.byCat[cat.key] || { target: 0, sales: 0, achvPct: 0, inc: 0 };
                  return (
                    <React.Fragment key={`prg_tot_${cat.key}`}>
                      <td className="py-2 px-1 border-r border-white/15 whitespace-nowrap">
                        {fmtInt(t.target)}
                      </td>
                      <td className="py-2 px-1 border-r border-white/15 whitespace-nowrap">
                        {fmtInt(t.sales)}
                      </td>
                      <td className="py-2 px-1 border-r border-white/15 whitespace-nowrap">
                        {t.target > 0 ? fmtPct(t.achvPct) : '—'}
                      </td>
                      <td className="py-2 px-1 border-r border-white/30 whitespace-nowrap">
                        {fmtInt(t.inc)}
                      </td>
                    </React.Fragment>
                  );
                })}
              </tr>
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};

export default ProgressReportExcelSection;
