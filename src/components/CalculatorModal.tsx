import React, { useState } from 'react';
import {
  Calculator as CalcIcon,
  Delete,
  RefreshCw,
  Copy,
  Check,
  X,
} from 'lucide-react';
import { useSales } from '../context/SalesContext';
import { parseArabicDigits } from '../utils/numberUtils';
import { evaluateSafeArithmetic } from '../utils/securityUtils';

interface CalculatorModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const CalculatorModal: React.FC<CalculatorModalProps> = ({ isOpen, onClose }) => {
  const { isDarkMode } = useSales();

  // Calculator State
  const [display, setDisplay] = useState('0');
  const [expression, setExpression] = useState('');
  const [isCalculated, setIsCalculated] = useState(false);
  const [copied, setCopied] = useState(false);

  if (!isOpen) return null;

  const handleNum = (rawNum: string) => {
    const num = parseArabicDigits(rawNum);
    if (isCalculated) {
      setDisplay(num);
      setExpression('');
      setIsCalculated(false);
    } else {
      if (display === '0') {
        setDisplay(num);
      } else {
        setDisplay(display + num);
      }
    }
  };

  const handleOp = (op: string) => {
    setIsCalculated(false);
    const lastChar = display.slice(-1);
    if (['+', '-', '×', '÷'].includes(lastChar)) {
      setDisplay(display.slice(0, -1) + op);
    } else {
      setDisplay(display + op);
    }
  };

  const handleClear = () => {
    setDisplay('0');
    setExpression('');
    setIsCalculated(false);
  };

  const handleDelete = () => {
    if (isCalculated) {
      handleClear();
      return;
    }
    if (display.length <= 1) {
      setDisplay('0');
    } else {
      setDisplay(display.slice(0, -1));
    }
  };

  const handleDot = () => {
    if (isCalculated) {
      setDisplay('0.');
      setExpression('');
      setIsCalculated(false);
      return;
    }
    const parts = display.split(/[+\-×÷]/);
    const lastPart = parts[parts.length - 1];
    if (!lastPart.includes('.')) {
      setDisplay(display + '.');
    }
  };

  const handleCalculate = () => {
    try {
      const sanitized = parseArabicDigits(display).replace(/×/g, '*').replace(/÷/g, '/');
      const result = evaluateSafeArithmetic(sanitized);
      if (Number.isFinite(result)) {
        const rounded = Math.round(result * 10000) / 10000;
        setExpression(display + ' =');
        setDisplay(String(rounded));
        setIsCalculated(true);
      }
    } catch {
      setExpression('خطأ في العملية');
    }
  };

  const handleCopy = () => {
    navigator.clipboard.writeText(display);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div
      dir="rtl"
      className="fixed inset-0 z-[100] flex items-center justify-center p-3 sm:p-4 bg-slate-950/75 backdrop-blur-sm animate-in fade-in duration-150 overflow-y-auto"
      onClick={onClose}
    >
      <div
        className={`w-full max-w-[92vw] sm:max-w-[345px] max-h-[92dvh] my-auto flex flex-col rounded-3xl border shadow-2xl overflow-hidden transition-colors ${
          isDarkMode
            ? 'bg-slate-900 border-slate-700/90 text-white'
            : 'bg-slate-50 border-slate-200/90 text-slate-900'
        }`}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div
          className={`px-4 py-3 border-b flex items-center justify-between shrink-0 ${
            isDarkMode
              ? 'bg-slate-900 border-slate-800'
              : 'bg-white border-slate-200/80'
          }`}
        >
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-emerald-600 text-white flex items-center justify-center shadow-xs shrink-0">
              <CalcIcon className="w-4 h-4" />
            </div>
            <h3 className="font-black text-sm sm:text-base text-slate-900 dark:text-white tracking-tight">
              الحاسبة السريعة
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className={`w-8 h-8 rounded-xl flex items-center justify-center transition-colors cursor-pointer ${
              isDarkMode
                ? 'bg-slate-800 hover:bg-slate-700 text-slate-400 hover:text-white'
                : 'bg-slate-100 hover:bg-slate-200 text-slate-500 hover:text-slate-900'
            }`}
            title="إغلاق"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-3.5 sm:p-4 space-y-3 overflow-y-auto">
          {/* Display Screen */}
          <div
            className={`px-4 py-3 rounded-2xl border flex flex-col justify-between min-h-[78px] font-mono shadow-inner shrink-0 ${
              isDarkMode
                ? 'bg-slate-950 border-slate-800'
                : 'bg-slate-900 border-slate-800'
            }`}
          >
            <div
              dir="ltr"
              className="text-xs text-slate-400 h-4 overflow-hidden text-ellipsis whitespace-nowrap text-left w-full tabular-nums"
            >
              {expression || '\u00A0'}
            </div>
            <div
              dir="ltr"
              className={`text-2xl sm:text-3xl font-black tracking-tight break-all text-left w-full tabular-nums transition-colors ${
                isCalculated ? 'text-emerald-400' : 'text-white'
              }`}
            >
              {display}
            </div>
          </div>

          {/* Quick Actions Bar - Unified 3-column symmetric row */}
          <div className="grid grid-cols-3 gap-1.5 text-[11px] sm:text-xs font-black shrink-0">
            <button
              type="button"
              onClick={handleCopy}
              className={`py-2 px-2 rounded-xl border flex items-center justify-center gap-1 transition-all cursor-pointer active:scale-95 ${
                copied
                  ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
                  : isDarkMode
                  ? 'bg-emerald-950/60 hover:bg-emerald-900/70 text-emerald-300 border-emerald-800/70'
                  : 'bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border-emerald-200'
              }`}
            >
              {copied ? <Check className="w-3.5 h-3.5 shrink-0" /> : <Copy className="w-3.5 h-3.5 shrink-0" />}
              <span className="truncate">{copied ? 'تم النسخ' : 'نسخ الناتج'}</span>
            </button>

            <button
              type="button"
              onClick={handleDelete}
              className={`py-2 px-2 rounded-xl border flex items-center justify-center gap-1 transition-all cursor-pointer active:scale-95 ${
                isDarkMode
                  ? 'bg-slate-800 hover:bg-slate-700 text-amber-300 border-slate-700'
                  : 'bg-white hover:bg-slate-100 text-slate-700 border-slate-200 shadow-2xs'
              }`}
              title="مسح آخر رقم"
            >
              <Delete className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
              <span>تراجع</span>
            </button>

            <button
              type="button"
              onClick={handleClear}
              className={`py-2 px-2 rounded-xl border flex items-center justify-center gap-1 transition-all cursor-pointer active:scale-95 ${
                isDarkMode
                  ? 'bg-slate-800 hover:bg-slate-700 text-rose-300 border-slate-700'
                  : 'bg-white hover:bg-rose-50 text-rose-600 border-slate-200 shadow-2xs'
              }`}
              title="تصفير الحاسبة"
            >
              <RefreshCw className="w-3.5 h-3.5 shrink-0" />
              <span>تصفير</span>
            </button>
          </div>

          {/* Keypad Grid (Exact fixed number positions preserved) */}
          <div dir="rtl" className="grid grid-cols-4 gap-2 text-lg sm:text-xl font-black font-mono tabular-nums shrink-0">
            {/* Top Operators Row: C, ÷, ×, - */}
            <button
              type="button"
              onClick={handleClear}
              className={`h-12 sm:h-13 rounded-2xl border active:scale-95 transition-all font-black cursor-pointer ${
                isDarkMode
                  ? 'bg-rose-950/60 hover:bg-rose-900/70 text-rose-300 border-rose-800/70'
                  : 'bg-rose-50 hover:bg-rose-100 text-rose-600 border-rose-200/90 shadow-2xs'
              }`}
              title="تصفير الكل"
            >
              C
            </button>
            <button
              type="button"
              onClick={() => handleOp('÷')}
              className={`h-12 sm:h-13 rounded-2xl border active:scale-95 transition-all text-xl font-black cursor-pointer ${
                isDarkMode
                  ? 'bg-slate-800/95 hover:bg-slate-700 text-emerald-400 border-emerald-500/25'
                  : 'bg-emerald-50/90 hover:bg-emerald-100 text-emerald-700 border-emerald-200/90 shadow-2xs'
              }`}
              title="قسمة"
            >
              ÷
            </button>
            <button
              type="button"
              onClick={() => handleOp('×')}
              className={`h-12 sm:h-13 rounded-2xl border active:scale-95 transition-all text-xl font-black cursor-pointer ${
                isDarkMode
                  ? 'bg-slate-800/95 hover:bg-slate-700 text-emerald-400 border-emerald-500/25'
                  : 'bg-emerald-50/90 hover:bg-emerald-100 text-emerald-700 border-emerald-200/90 shadow-2xs'
              }`}
              title="ضرب"
            >
              ×
            </button>
            <button
              type="button"
              onClick={() => handleOp('-')}
              className={`h-12 sm:h-13 rounded-2xl border active:scale-95 transition-all text-xl font-black cursor-pointer ${
                isDarkMode
                  ? 'bg-slate-800/95 hover:bg-slate-700 text-emerald-400 border-emerald-500/25'
                  : 'bg-emerald-50/90 hover:bg-emerald-100 text-emerald-700 border-emerald-200/90 shadow-2xs'
              }`}
              title="طرح"
            >
              -
            </button>

            {/* Row 1: 9, 8, 7, + */}
            <button
              type="button"
              onClick={() => handleNum('9')}
              className={`h-12 sm:h-13 rounded-2xl border active:scale-95 transition-all font-black cursor-pointer ${
                isDarkMode
                  ? 'bg-slate-800 hover:bg-slate-700 border-slate-700/80 text-white shadow-xs'
                  : 'bg-white hover:bg-slate-100 border-slate-200/90 text-slate-900 shadow-xs'
              }`}
            >
              9
            </button>
            <button
              type="button"
              onClick={() => handleNum('8')}
              className={`h-12 sm:h-13 rounded-2xl border active:scale-95 transition-all font-black cursor-pointer ${
                isDarkMode
                  ? 'bg-slate-800 hover:bg-slate-700 border-slate-700/80 text-white shadow-xs'
                  : 'bg-white hover:bg-slate-100 border-slate-200/90 text-slate-900 shadow-xs'
              }`}
            >
              8
            </button>
            <button
              type="button"
              onClick={() => handleNum('7')}
              className={`h-12 sm:h-13 rounded-2xl border active:scale-95 transition-all font-black cursor-pointer ${
                isDarkMode
                  ? 'bg-slate-800 hover:bg-slate-700 border-slate-700/80 text-white shadow-xs'
                  : 'bg-white hover:bg-slate-100 border-slate-200/90 text-slate-900 shadow-xs'
              }`}
            >
              7
            </button>
            <button
              type="button"
              onClick={() => handleOp('+')}
              className={`row-span-2 rounded-2xl border active:scale-95 transition-all text-xl flex items-center justify-center font-black cursor-pointer ${
                isDarkMode
                  ? 'bg-slate-800/95 hover:bg-slate-700 text-emerald-400 border-emerald-500/25'
                  : 'bg-emerald-50/90 hover:bg-emerald-100 text-emerald-700 border-emerald-200/90 shadow-2xs'
              }`}
              title="جمع"
            >
              +
            </button>

            {/* Row 2: 6, 5, 4 */}
            <button
              type="button"
              onClick={() => handleNum('6')}
              className={`h-12 sm:h-13 rounded-2xl border active:scale-95 transition-all font-black cursor-pointer ${
                isDarkMode
                  ? 'bg-slate-800 hover:bg-slate-700 border-slate-700/80 text-white shadow-xs'
                  : 'bg-white hover:bg-slate-100 border-slate-200/90 text-slate-900 shadow-xs'
              }`}
            >
              6
            </button>
            <button
              type="button"
              onClick={() => handleNum('5')}
              className={`h-12 sm:h-13 rounded-2xl border active:scale-95 transition-all font-black cursor-pointer ${
                isDarkMode
                  ? 'bg-slate-800 hover:bg-slate-700 border-slate-700/80 text-white shadow-xs'
                  : 'bg-white hover:bg-slate-100 border-slate-200/90 text-slate-900 shadow-xs'
              }`}
            >
              5
            </button>
            <button
              type="button"
              onClick={() => handleNum('4')}
              className={`h-12 sm:h-13 rounded-2xl border active:scale-95 transition-all font-black cursor-pointer ${
                isDarkMode
                  ? 'bg-slate-800 hover:bg-slate-700 border-slate-700/80 text-white shadow-xs'
                  : 'bg-white hover:bg-slate-100 border-slate-200/90 text-slate-900 shadow-xs'
              }`}
            >
              4
            </button>

            {/* Row 3: 3, 2, 1, = */}
            <button
              type="button"
              onClick={() => handleNum('3')}
              className={`h-12 sm:h-13 rounded-2xl border active:scale-95 transition-all font-black cursor-pointer ${
                isDarkMode
                  ? 'bg-slate-800 hover:bg-slate-700 border-slate-700/80 text-white shadow-xs'
                  : 'bg-white hover:bg-slate-100 border-slate-200/90 text-slate-900 shadow-xs'
              }`}
            >
              3
            </button>
            <button
              type="button"
              onClick={() => handleNum('2')}
              className={`h-12 sm:h-13 rounded-2xl border active:scale-95 transition-all font-black cursor-pointer ${
                isDarkMode
                  ? 'bg-slate-800 hover:bg-slate-700 border-slate-700/80 text-white shadow-xs'
                  : 'bg-white hover:bg-slate-100 border-slate-200/90 text-slate-900 shadow-xs'
              }`}
            >
              2
            </button>
            <button
              type="button"
              onClick={() => handleNum('1')}
              className={`h-12 sm:h-13 rounded-2xl border active:scale-95 transition-all font-black cursor-pointer ${
                isDarkMode
                  ? 'bg-slate-800 hover:bg-slate-700 border-slate-700/80 text-white shadow-xs'
                  : 'bg-white hover:bg-slate-100 border-slate-200/90 text-slate-900 shadow-xs'
              }`}
            >
              1
            </button>
            <button
              type="button"
              onClick={handleCalculate}
              className="row-span-2 rounded-2xl border bg-emerald-600 hover:bg-emerald-500 active:scale-95 text-white border-emerald-700 shadow-md shadow-emerald-600/20 transition-all text-2xl flex items-center justify-center font-black cursor-pointer"
              title="النتيجة"
            >
              =
            </button>

            {/* Row 4: 0 (2 cols), . */}
            <button
              type="button"
              onClick={() => handleNum('0')}
              className={`col-span-2 h-12 sm:h-13 rounded-2xl border active:scale-95 transition-all font-black cursor-pointer ${
                isDarkMode
                  ? 'bg-slate-800 hover:bg-slate-700 border-slate-700/80 text-white shadow-xs'
                  : 'bg-white hover:bg-slate-100 border-slate-200/90 text-slate-900 shadow-xs'
              }`}
            >
              0
            </button>
            <button
              type="button"
              onClick={handleDot}
              className={`h-12 sm:h-13 rounded-2xl border active:scale-95 transition-all font-black cursor-pointer ${
                isDarkMode
                  ? 'bg-slate-800 hover:bg-slate-700 border-slate-700/80 text-white shadow-xs'
                  : 'bg-white hover:bg-slate-100 border-slate-200/90 text-slate-900 shadow-xs'
              }`}
            >
              .
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default CalculatorModal;
