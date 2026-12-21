/**
 * Shared client-side security helpers for XSS prevention, safe URL checks,
 * and safe arithmetic evaluation without eval/Function.
 */

export const escapeHtml = (value: unknown): string => {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
};

/**
 * Allows only safe image URL schemes (https:, http:, safe raster data:image/*, blob:, or relative paths).
 * Blocks javascript:, vbscript:, and SVG data URIs that can carry scripts.
 */
export const sanitizeImageUrl = (rawUrl: unknown): string => {
  const url = String(rawUrl ?? '').trim();
  if (!url) return '';
  if (url.startsWith('/') || url.startsWith('./') || url.startsWith('../')) {
    return url;
  }
  if (/^data:image\/(?:png|jpeg|jpg|webp|gif);base64,/i.test(url)) {
    return url;
  }
  if (/^blob:/i.test(url)) {
    return url;
  }
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
  } catch {
    // Reject malformed URLs
  }
  return '';
};

/**
 * Safe recursive-descent arithmetic expression evaluator (+, -, *, /, parentheses, decimals).
 * Rejects any unexpected character and never invokes eval or Function.
 */
export const evaluateSafeArithmetic = (rawExpression: string): number => {
  const expr = String(rawExpression ?? '').replace(/\s+/g, '');
  if (!expr) {
    throw new Error('Empty expression');
  }
  if (!/^[0-9+\-*/().]+$/.test(expr) || expr.length > 200) {
    throw new Error('Invalid characters in expression');
  }

  let pos = 0;

  const peek = () => expr[pos];
  const consume = () => expr[pos++];

  const parseExpression = (): number => {
    let value = parseTerm();
    while (peek() === '+' || peek() === '-') {
      const op = consume();
      const right = parseTerm();
      value = op === '+' ? value + right : value - right;
    }
    return value;
  };

  const parseTerm = (): number => {
    let value = parseFactor();
    while (peek() === '*' || peek() === '/') {
      const op = consume();
      const right = parseFactor();
      if (op === '/') {
        if (right === 0) throw new Error('Division by zero');
        value = value / right;
      } else {
        value = value * right;
      }
    }
    return value;
  };

  const parseFactor = (): number => {
    if (peek() === '+') {
      consume();
      return parseFactor();
    }
    if (peek() === '-') {
      consume();
      return -parseFactor();
    }
    if (peek() === '(') {
      consume();
      const value = parseExpression();
      if (consume() !== ')') {
        throw new Error('Unmatched parenthesis');
      }
      return value;
    }
    const start = pos;
    let seenDot = false;
    while (pos < expr.length) {
      const ch = expr[pos];
      if (ch >= '0' && ch <= '9') {
        pos++;
      } else if (ch === '.' && !seenDot) {
        seenDot = true;
        pos++;
      } else {
        break;
      }
    }
    if (start === pos) {
      throw new Error('Expected number');
    }
    const num = Number(expr.slice(start, pos));
    if (!Number.isFinite(num)) {
      throw new Error('Invalid number');
    }
    return num;
  };

  const result = parseExpression();
  if (pos !== expr.length || !Number.isFinite(result)) {
    throw new Error('Malformed expression');
  }
  return result;
};

const ALLOWED_IMAGE_MIMES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/gif',
]);

const ALLOWED_EXCEL_MIMES = new Set([
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-excel',
  'text/csv',
  'application/csv',
  'application/octet-stream', // Some mobile browsers omit MIME for .xlsx/.xls
]);

const ALLOWED_EXCEL_EXTS = new Set(['.xlsx', '.xls', '.csv']);
const DANGEROUS_EXTENSIONS = new Set([
  '.html', '.htm', '.svg', '.js', '.mjs', '.cjs', '.ts', '.php', '.exe', '.bat', '.cmd', '.sh', '.ps1', '.xml',
]);

export const validateUploadFile = (
  file: File | Blob,
  kind: 'image' | 'excel'
): { ok: true; contentType: string } | { ok: false; error: string } => {
  const maxBytes = kind === 'image' ? 10 * 1024 * 1024 : 20 * 1024 * 1024;
  if (!file || typeof file.size !== 'number' || file.size <= 0) {
    return { ok: false, error: 'الملف فارغ أو غير صالح.' };
  }
  if (file.size > maxBytes) {
    return {
      ok: false,
      error: kind === 'image'
        ? 'حجم الصورة يتجاوز الحد المسموح (10 ميجابايت).'
        : 'حجم الملف يتجاوز الحد المسموح (20 ميجابايت).',
    };
  }

  const fileName = 'name' in file && typeof file.name === 'string' ? file.name.trim().toLowerCase() : '';
  const dotIdx = fileName.lastIndexOf('.');
  const ext = dotIdx >= 0 ? fileName.slice(dotIdx) : '';

  if (ext && DANGEROUS_EXTENSIONS.has(ext)) {
    return { ok: false, error: 'نوع الملف غير مسموح به لأسباب أمنية.' };
  }

  const mime = String(file.type || '').toLowerCase().split(';')[0].trim();

  if (kind === 'image') {
    if (mime && !ALLOWED_IMAGE_MIMES.has(mime)) {
      return { ok: false, error: 'يُسمح فقط برفع الصور بصيغة JPG أو PNG أو WebP أو GIF.' };
    }
    if (ext && !['.jpg', '.jpeg', '.png', '.webp', '.gif'].includes(ext)) {
      return { ok: false, error: 'امتداد الصورة غير مدعوم.' };
    }
    return { ok: true, contentType: mime === 'image/jpg' ? 'image/jpeg' : (mime || 'image/jpeg') };
  }

  if (!ALLOWED_EXCEL_EXTS.has(ext)) {
    return { ok: false, error: 'يُسمح فقط بملفات Excel أو CSV (.xlsx, .xls, .csv).' };
  }
  if (mime && !ALLOWED_EXCEL_MIMES.has(mime)) {
    return { ok: false, error: 'نوع ملف الجدول غير مسموح به.' };
  }
  return {
    ok: true,
    contentType: mime || (ext === '.csv' ? 'text/csv' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'),
  };
};

