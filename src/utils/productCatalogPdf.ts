import { jsPDF } from 'jspdf';
import { ProductItem } from '../types';
import { getCategoryPriorityIndex } from '../context/SalesContext';

export interface CatalogPdfProgress {
  phase: 'images' | 'pages';
  current: number;
  total: number;
}

type DrawableImage = ImageBitmap | HTMLImageElement;

// Session cache so repeat PDF exports are nearly instantaneous
const decodedImageCache = new Map<string, DrawableImage | null>();

const AVATAR_COLOR_PAIRS: Array<[string, string]> = [
  ['#f87171', '#dc2626'],
  ['#60a5fa', '#2563eb'],
  ['#4ade80', '#16a34a'],
  ['#facc15', '#ca8a04'],
  ['#c084fc', '#9333ea'],
  ['#f472b6', '#db2777'],
  ['#818cf8', '#4f46e5'],
  ['#2dd4bf', '#0d9488'],
  ['#fb923c', '#ea580c'],
  ['#22d3ee', '#0891b2'],
];

const getAvatarFallback = (name: string) => {
  const safeName = String(name || '').trim();
  const charCode = safeName.length > 0 ? safeName.charCodeAt(0) : 0;
  const initial = safeName.length > 0 ? safeName.charAt(0).toUpperCase() : '?';
  const colors = AVATAR_COLOR_PAIRS[charCode % AVATAR_COLOR_PAIRS.length];
  return { initial, colors };
};

const yieldToBrowser = (): Promise<void> =>
  new Promise((resolve) => {
    if (typeof window !== 'undefined' && 'requestAnimationFrame' in window) {
      window.requestAnimationFrame(() => setTimeout(resolve, 0));
    } else {
      setTimeout(resolve, 0);
    }
  });

const loadHtmlImage = (src: string, useCors: boolean, timeoutMs = 3500): Promise<HTMLImageElement | null> =>
  new Promise((resolve) => {
    const img = new Image();
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve(null);
      }
    }, timeoutMs);

    if (useCors && !src.startsWith('data:')) {
      img.crossOrigin = 'anonymous';
    }

    img.onload = () => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        resolve(img);
      }
    };
    img.onerror = () => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        resolve(null);
      }
    };
    img.src = src;
  });

const fetchDrawableImage = async (source: string): Promise<DrawableImage | null> => {
  const trimmed = String(source || '').trim();
  if (!trimmed) return null;

  if (decodedImageCache.has(trimmed)) {
    const cached = decodedImageCache.get(trimmed) ?? null;
    if (!cached) return null;
    // Verify ImageBitmap has not been closed
    if (typeof ImageBitmap !== 'undefined' && cached instanceof ImageBitmap) {
      if (cached.width > 0 && cached.height > 0) return cached;
      decodedImageCache.delete(trimmed);
    } else {
      return cached;
    }
  }

  let result: DrawableImage | null = null;

  if (trimmed.startsWith('data:')) {
    result = await loadHtmlImage(trimmed, false, 3000);
    decodedImageCache.set(trimmed, result);
    return result;
  }

  // 1. Fast path: CORS fetch + hardware createImageBitmap (zero DOM nodes or DataURL copies)
  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 3800);
    const res = await fetch(trimmed, { mode: 'cors', signal: controller.signal });
    clearTimeout(timeoutId);

    if (res.ok) {
      const blob = await res.blob();
      if (typeof createImageBitmap === 'function') {
        try {
          const bitmap = await createImageBitmap(blob);
          if (bitmap && bitmap.width > 0 && bitmap.height > 0) {
            decodedImageCache.set(trimmed, bitmap);
            return bitmap;
          }
        } catch {
          // Fall back to ObjectURL + HTMLImageElement below
        }
      }

      const objUrl = URL.createObjectURL(blob);
      try {
        const img = await loadHtmlImage(objUrl, false, 3000);
        if (img) {
          // Draw onto compact canvas? Wait: revoking objUrl won't invalidate already decoded HTMLImageElement in Chromium,
          // but keeping dataUrl fallback or direct canvas snapshot guarantees safety after revokeObjectURL
          const maxDim = 480;
          const nw = img.naturalWidth || maxDim;
          const nh = img.naturalHeight || maxDim;
          const scale = Math.min(1, maxDim / Math.max(nw, nh));
          const c = document.createElement('canvas');
          c.width = Math.max(1, Math.round(nw * scale));
          c.height = Math.max(1, Math.round(nh * scale));
          const cctx = c.getContext('2d');
          if (cctx) {
            cctx.fillStyle = '#ffffff';
            cctx.fillRect(0, 0, c.width, c.height);
            cctx.drawImage(img, 0, 0, c.width, c.height);
            const snap = await loadHtmlImage(c.toDataURL('image/jpeg', 0.88), false, 2000);
            decodedImageCache.set(trimmed, snap);
            return snap;
          }
        }
      } finally {
        URL.revokeObjectURL(objUrl);
      }
    }
  } catch {
    // Fall through to <img> CORS load attempt
  }

  // 2. Secondary CORS attempt via <img crossOrigin="anonymous">
  result = await loadHtmlImage(trimmed, true, 3500);
  decodedImageCache.set(trimmed, result);
  return result;
};

const preloadAllImages = async (
  products: ProductItem[],
  onProgress?: (progress: CatalogPdfProgress) => void
): Promise<Map<string, DrawableImage | null>> => {
  const map = new Map<string, DrawableImage | null>();
  const total = products.length;
  let completed = 0;
  const concurrency = 14;
  let cursor = 0;

  const worker = async () => {
    while (cursor < products.length) {
      const idx = cursor++;
      const prod = products[idx];
      const key = prod.id || `${prod.productCode}-${idx}`;
      if (prod.imageUrl) {
        const drawable = await fetchDrawableImage(prod.imageUrl);
        map.set(key, drawable);
      } else {
        map.set(key, null);
      }
      completed += 1;
      if (completed % 4 === 0 || completed === total) {
        onProgress?.({ phase: 'images', current: completed, total });
      }
    }
  };

  await Promise.all(
    Array.from({ length: Math.min(concurrency, Math.max(1, products.length)) }, () => worker())
  );
  return map;
};

const roundedRectPath = (
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) => {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
};

const drawPackageCubeIcon = (ctx: CanvasRenderingContext2D, cx: number, cy: number, size: number) => {
  const r = size / 2;
  const dx = r * 0.866;
  const dy = r * 0.5;

  ctx.save();
  ctx.strokeStyle = '#059669';
  ctx.lineWidth = 2.4;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  // Outer hexagon
  ctx.beginPath();
  ctx.moveTo(cx, cy - r);
  ctx.lineTo(cx + dx, cy - dy);
  ctx.lineTo(cx + dx, cy + dy);
  ctx.lineTo(cx, cy + r);
  ctx.lineTo(cx - dx, cy + dy);
  ctx.lineTo(cx - dx, cy - dy);
  ctx.closePath();
  ctx.stroke();

  // Inner cube lines
  ctx.beginPath();
  ctx.moveTo(cx - dx, cy - dy);
  ctx.lineTo(cx, cy);
  ctx.lineTo(cx + dx, cy - dy);
  ctx.moveTo(cx, cy);
  ctx.lineTo(cx, cy + r);
  ctx.stroke();

  ctx.restore();
};

const wrapTextLines = (
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number
): string[] => {
  const words = String(text || '').trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [''];

  const lines: string[] = [];
  let current = words[0];

  for (let i = 1; i < words.length; i++) {
    const next = `${current} ${words[i]}`;
    if (ctx.measureText(next).width <= maxWidth) {
      current = next;
    } else {
      lines.push(current);
      current = words[i];
      if (lines.length === maxLines - 1) {
        // Put remaining words on the last allowed line and fit with ellipsis if needed
        const rest = [current, ...words.slice(i + 1)].join(' ');
        let clipped = rest;
        while (clipped.length > 1 && ctx.measureText(clipped).width > maxWidth) {
          clipped = `${clipped.slice(0, -2)}…`;
        }
        lines.push(clipped);
        return lines;
      }
    }
  }
  lines.push(current);
  return lines;
};

const FONT_FAMILY = "'Cairo', system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Tahoma, sans-serif";
const MONO_FONT_FAMILY = "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace";

const drawCatalogCard = (
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  prod: ProductItem,
  drawableImage: DrawableImage | null
) => {
  const pad = 14;
  const innerX = x + pad;
  const innerW = w - pad * 2;

  // Card surface + subtle shadow/border
  ctx.save();
  ctx.fillStyle = '#ffffff';
  roundedRectPath(ctx, x, y, w, h, 20);
  ctx.fill();
  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 2;
  ctx.stroke();

  // 1. Top Emerald Header Bar
  const barY = y + pad;
  const barH = 44;
  ctx.fillStyle = '#ecfdf5';
  roundedRectPath(ctx, innerX, barY, innerW, barH, 11);
  ctx.fill();
  ctx.strokeStyle = '#6ee7b7';
  ctx.lineWidth = 1.8;
  ctx.stroke();

  // Cube icon on right side of header bar (RTL)
  drawPackageCubeIcon(ctx, innerX + innerW - 24, barY + barH / 2, 22);

  // Category pill on left side of header bar
  const categoryName = String(prod.categoryName || 'منتج').trim() || 'منتج';
  ctx.font = `800 17px ${FONT_FAMILY}`;
  ctx.direction = 'rtl';
  const maxPillTextW = innerW - 95;
  let pillText = categoryName;
  while (pillText.length > 1 && ctx.measureText(pillText).width > maxPillTextW) {
    pillText = `${pillText.slice(0, -2)}…`;
  }
  const pillTextW = ctx.measureText(pillText).width;
  const pillW = Math.min(innerW - 60, pillTextW + 30);
  const pillH = 29;
  const pillX = innerX + 9;
  const pillY = barY + (barH - pillH) / 2;

  ctx.fillStyle = '#ffffff';
  roundedRectPath(ctx, pillX, pillY, pillW, pillH, pillH / 2);
  ctx.fill();
  ctx.strokeStyle = '#6ee7b7';
  ctx.lineWidth = 1.6;
  ctx.stroke();

  ctx.fillStyle = '#064e3b';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(pillText, pillX + pillW / 2, pillY + pillH / 2 + 1);

  // 2. Product Code (right-aligned in cyan monospace, below header bar)
  const codeY = barY + barH + 17;
  const productCode = String(prod.productCode || '').trim();
  if (productCode) {
    ctx.save();
    ctx.direction = 'ltr';
    ctx.font = `800 18px ${MONO_FONT_FAMILY}`;
    ctx.fillStyle = '#0891b2';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.fillText(productCode, innerX + innerW - 4, codeY);
    ctx.restore();
  }

  // 3. Product Name (centered, bold orange)
  const titleTopY = codeY + 14;
  const titleBoxH = 62;
  const productName = String(prod.productName || '').trim();
  ctx.direction = 'rtl';
  ctx.fillStyle = '#f97316';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  let titleFontSize = 23;
  ctx.font = `900 ${titleFontSize}px ${FONT_FAMILY}`;
  let titleLines = wrapTextLines(ctx, productName, innerW - 10, 2);
  if (titleLines.length > 1 && ctx.measureText(productName).width > (innerW - 10) * 1.85) {
    titleFontSize = 20;
    ctx.font = `900 ${titleFontSize}px ${FONT_FAMILY}`;
    titleLines = wrapTextLines(ctx, productName, innerW - 10, 2);
  }

  const titleCenterX = x + w / 2;
  if (titleLines.length === 1) {
    ctx.fillText(titleLines[0], titleCenterX, titleTopY + titleBoxH / 2);
  } else {
    const lineGap = titleFontSize + 5;
    const startCenterY = titleTopY + titleBoxH / 2 - lineGap / 2;
    ctx.fillText(titleLines[0], titleCenterX, startCenterY);
    ctx.fillText(titleLines[1], titleCenterX, startCenterY + lineGap);
  }

  // 4. Bottom 2-Column Specs Strip (measure bottom anchor first so image frame maximizes remaining space!)
  const specsH = 82;
  const specsY = y + h - pad - specsH;

  // 5. Large Framed Product Image Box (uses full card width and generous height!)
  const imgBoxY = titleTopY + titleBoxH + 8;
  const imgBoxH = Math.max(220, specsY - imgBoxY - 12);
  const imgBoxX = innerX + 6;
  const imgBoxW = innerW - 12;

  ctx.fillStyle = '#ffffff';
  roundedRectPath(ctx, imgBoxX, imgBoxY, imgBoxW, imgBoxH, 16);
  ctx.fill();
  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 1.8;
  ctx.stroke();

  const imgPad = 8;
  const availImgW = imgBoxW - imgPad * 2;
  const availImgH = imgBoxH - imgPad * 2;

  if (drawableImage) {
    const srcW =
      drawableImage instanceof HTMLImageElement
        ? drawableImage.naturalWidth || drawableImage.width
        : drawableImage.width;
    const srcH =
      drawableImage instanceof HTMLImageElement
        ? drawableImage.naturalHeight || drawableImage.height
        : drawableImage.height;

    if (srcW > 0 && srcH > 0) {
      const scale = Math.min(availImgW / srcW, availImgH / srcH);
      const drawW = srcW * scale;
      const drawH = srcH * scale;
      const drawX = imgBoxX + (imgBoxW - drawW) / 2;
      const drawY = imgBoxY + (imgBoxH - drawH) / 2;

      ctx.save();
      roundedRectPath(ctx, imgBoxX + 4, imgBoxY + 4, imgBoxW - 8, imgBoxH - 8, 12);
      ctx.clip();
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(imgBoxX + 4, imgBoxY + 4, imgBoxW - 8, imgBoxH - 8);
      ctx.drawImage(drawableImage, drawX, drawY, drawW, drawH);
      ctx.restore();
    }
  } else {
    const avatar = getAvatarFallback(productName);
    const avX = imgBoxX + 18;
    const avY = imgBoxY + 14;
    const avW = imgBoxW - 36;
    const avH = imgBoxH - 28;
    const grad = ctx.createLinearGradient(avX, avY, avX + avW, avY + avH);
    grad.addColorStop(0, avatar.colors[0]);
    grad.addColorStop(1, avatar.colors[1]);

    ctx.fillStyle = grad;
    roundedRectPath(ctx, avX, avY, avW, avH, 14);
    ctx.fill();

    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `900 72px ${FONT_FAMILY}`;
    ctx.fillText(avatar.initial, x + w / 2, avY + avH * 0.44);

    ctx.font = `800 18px ${FONT_FAMILY}`;
    const pillBadgeW = Math.min(avW - 24, ctx.measureText(categoryName).width + 32);
    ctx.fillStyle = 'rgba(0,0,0,0.22)';
    roundedRectPath(ctx, x + w / 2 - pillBadgeW / 2, avY + avH * 0.68, pillBadgeW, 30, 15);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.fillText(categoryName, x + w / 2, avY + avH * 0.68 + 16);
  }

  // Draw Bottom 2-Column Specs Strip
  ctx.fillStyle = '#f8fafc';
  roundedRectPath(ctx, innerX, specsY, innerW, specsH, 14);
  ctx.fill();
  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 1.8;
  ctx.stroke();

  // Center vertical divider
  const midX = innerX + innerW / 2;
  ctx.beginPath();
  ctx.moveTo(midX, specsY + 10);
  ctx.lineTo(midX, specsY + specsH - 10);
  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 2;
  ctx.stroke();

  const cartonQty = Number(prod.cartonQuantity ?? prod.unitsPerCarton ?? 0) || 0;
  const pieceWeightGrams = Math.round((Number(prod.pieceWeightKg) || 0) * 1000);

  // Right Cell (RTL Column 1): العدد بالكرتون
  const rightColX = innerX + innerW * 0.75;
  ctx.direction = 'rtl';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#94a3b8';
  ctx.font = `700 16px ${FONT_FAMILY}`;
  ctx.fillText('العدد بالكرتون', rightColX, specsY + 24);

  ctx.fillStyle = '#d97706';
  ctx.font = `900 25px ${FONT_FAMILY}`;
  ctx.fillText(String(cartonQty), rightColX, specsY + 56);

  // Left Cell (RTL Column 2): وزن القطعة
  const leftColX = innerX + innerW * 0.25;
  ctx.fillStyle = '#94a3b8';
  ctx.font = `700 16px ${FONT_FAMILY}`;
  ctx.fillText('وزن القطعة', leftColX, specsY + 24);

  ctx.fillStyle = '#059669';
  ctx.font = `900 25px ${FONT_FAMILY}`;
  ctx.fillText(`${pieceWeightGrams} غ`, leftColX, specsY + 56);

  ctx.restore();
};

export const exportAllProductsCatalogPdf = async (
  productsList: ProductItem[],
  onProgress?: (progress: CatalogPdfProgress) => void
): Promise<number> => {
  // Export ALL products in catalog regardless of availability or stock count
  const sortedCatalog = [...productsList].sort((a, b) => {
    const prioA = getCategoryPriorityIndex(a.categoryName);
    const prioB = getCategoryPriorityIndex(b.categoryName);
    if (prioA !== prioB) return prioA - prioB;
    return (a.productName || '').localeCompare(b.productName || '', 'ar');
  });

  if (sortedCatalog.length === 0) {
    return 0;
  }

  if (typeof document !== 'undefined' && document.fonts?.ready) {
    await Promise.race([
      document.fonts.ready,
      new Promise((resolve) => setTimeout(resolve, 400)),
    ]);
  }

  const imageMap = await preloadAllImages(sortedCatalog, onProgress);

  // A4 2x high-resolution canvas dimensions (794 x 1123 @ 2x)
  const PAGE_W = 1588;
  const PAGE_H = 2246;
  const PAD_X = 30;
  const PAD_TOP = 24;
  const GRID_TOP = 94;
  const FOOTER_TOP = PAGE_H - 54;
  const GRID_H = FOOTER_TOP - GRID_TOP - 14;
  const COLS = 3;
  const ROWS = 3;
  const GAP_X = 18;
  const GAP_Y = 18;
  const CARD_W = (PAGE_W - PAD_X * 2 - GAP_X * (COLS - 1)) / COLS;
  const CARD_H = (GRID_H - GAP_Y * (ROWS - 1)) / ROWS;

  const canvas = document.createElement('canvas');
  canvas.width = PAGE_W;
  canvas.height = PAGE_H;
  canvas.dir = 'rtl';
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) {
    throw new Error('Could not initialize 2D canvas for PDF catalog export');
  }

  const cardsPerPage = COLS * ROWS; // 9 cards per A4 page
  const totalPages = Math.ceil(sortedCatalog.length / cardsPerPage);
  const pdf = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
    compress: true,
  });

  const exportDateStr = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Baghdad' });

  for (let pageIndex = 0; pageIndex < totalPages; pageIndex++) {
    onProgress?.({ phase: 'pages', current: pageIndex + 1, total: totalPages });

    // Background
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(0, 0, PAGE_W, PAGE_H);

    // Page Top Header
    ctx.save();
    ctx.direction = 'rtl';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#064e3b';
    ctx.font = `900 28px ${FONT_FAMILY}`;
    ctx.textAlign = 'right';
    const headerTitle = 'كتلوك المنتجات الشامل';
    ctx.fillText(headerTitle, PAGE_W - PAD_X, PAD_TOP + 24);
    const titleWidth = ctx.measureText(headerTitle).width;

    // Count pill next to header title
    const countLabel = `إجمالي الأصناف: ${sortedCatalog.length}`;
    ctx.font = `800 18px ${FONT_FAMILY}`;
    const pillW = ctx.measureText(countLabel).width + 32;
    const pillH = 34;
    const pillX = PAGE_W - PAD_X - titleWidth - 18 - pillW;
    const pillY = PAD_TOP + 7;
    ctx.fillStyle = '#ecfdf5';
    roundedRectPath(ctx, pillX, pillY, pillW, pillH, pillH / 2);
    ctx.fill();
    ctx.strokeStyle = '#6ee7b7';
    ctx.lineWidth = 1.8;
    ctx.stroke();
    ctx.fillStyle = '#047857';
    ctx.textAlign = 'center';
    ctx.fillText(countLabel, pillX + pillW / 2, pillY + pillH / 2 + 1);

    // Date on left
    ctx.direction = 'ltr';
    ctx.fillStyle = '#64748b';
    ctx.font = `700 19px ${MONO_FONT_FAMILY}`;
    ctx.textAlign = 'left';
    ctx.fillText(exportDateStr, PAD_X, PAD_TOP + 25);

    // Header bottom accent border
    ctx.fillStyle = '#10b981';
    ctx.fillRect(PAD_X, GRID_TOP - 14, PAGE_W - PAD_X * 2, 3);
    ctx.restore();

    // Draw up to 9 cards in 3x3 RTL grid
    const startIdx = pageIndex * cardsPerPage;
    const pageItems = sortedCatalog.slice(startIdx, startIdx + cardsPerPage);
    for (let i = 0; i < pageItems.length; i++) {
      const prod = pageItems[i];
      const col = i % COLS;
      const row = Math.floor(i / COLS);
      // RTL: col 0 is rightmost, col 2 is leftmost
      const cardX = PAGE_W - PAD_X - CARD_W - col * (CARD_W + GAP_X);
      const cardY = GRID_TOP + row * (CARD_H + GAP_Y);
      const key = prod.id || `${prod.productCode}-${startIdx + i}`;
      drawCatalogCard(ctx, cardX, cardY, CARD_W, CARD_H, prod, imageMap.get(key) ?? null);
    }

    // Page Footer
    ctx.save();
    ctx.fillStyle = '#e2e8f0';
    ctx.fillRect(PAD_X, FOOTER_TOP, PAGE_W - PAD_X * 2, 2);
    ctx.direction = 'rtl';
    ctx.fillStyle = '#64748b';
    ctx.font = `700 18px ${FONT_FAMILY}`;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'right';
    ctx.fillText('كتلوك الأصناف', PAGE_W - PAD_X, FOOTER_TOP + 22);
    ctx.textAlign = 'left';
    ctx.fillText(`صفحة ${pageIndex + 1} من ${totalPages}`, PAD_X, FOOTER_TOP + 22);
    ctx.restore();

    const imgData = canvas.toDataURL('image/jpeg', 0.88);
    if (pageIndex > 0) {
      pdf.addPage();
    }
    pdf.addImage(imgData, 'JPEG', 0, 0, 210, 297, undefined, 'FAST');

    if (pageIndex % 2 === 1 && pageIndex < totalPages - 1) {
      await yieldToBrowser();
    }
  }

  pdf.save(`كتلوك_المنتجات_${exportDateStr}.pdf`);
  return sortedCatalog.length;
};
