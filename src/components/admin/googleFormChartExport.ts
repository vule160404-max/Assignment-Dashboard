import JSZip from 'jszip';
import {
  GOOGLE_CHART_COLORS,
  type GoogleFormQuestion,
  type GoogleFormTheme,
} from './googleFormHelpers';

export interface GoogleFormSummaryEntry {
  label: string;
  count: number;
  color: string;
}

export interface GoogleFormQuestionSummaryItem {
  question: GoogleFormQuestion;
  entries: GoogleFormSummaryEntry[];
  answeredCount: number;
  textAnswers: string[];
  scaleStats: { mean: number; median: number; sd: number } | null;
  gridMatrix: Record<string, Record<string, number>>;
}

const FONT_FAMILY = "'Roboto', 'Segoe UI', -apple-system, BlinkMacSystemFont, Arial, sans-serif";
const CARD_OUTER_WIDTH = 780;
const OUTER_PAD = 10;
const CARD_PAD_X = 28;
const CARD_PAD_Y = 24;
const EXPORT_SCALE = 3;

function wrapCanvasText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const normalized = String(text ?? '').replace(/\r\n/g, '\n').trim();
  if (!normalized) return [''];
  const paragraphs = normalized.split('\n');
  const lines: string[] = [];

  for (const para of paragraphs) {
    const words = para.trim().split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      lines.push('');
      continue;
    }
    let current = words[0];
    for (let i = 1; i < words.length; i++) {
      const candidate = `${current} ${words[i]}`;
      if (ctx.measureText(candidate).width <= maxWidth) {
        current = candidate;
      } else {
        lines.push(current);
        current = words[i];
      }
    }
    lines.push(current);
  }
  return lines.length > 0 ? lines : [''];
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.max(0, Math.min(r, w / 2, h / 2));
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
}

function computeNiceMaxTick(maxVal: number): { maxTick: number; step: number } {
  if (maxVal <= 4) return { maxTick: 4, step: 1 };
  if (maxVal <= 10) return { maxTick: Math.ceil(maxVal / 2) * 2, step: 2 };
  if (maxVal <= 25) return { maxTick: Math.ceil(maxVal / 5) * 5, step: 5 };
  if (maxVal <= 50) return { maxTick: Math.ceil(maxVal / 10) * 10, step: 10 };
  const step = Math.pow(10, Math.floor(Math.log10(maxVal))) / 2;
  const cleanStep = Math.max(10, Math.round(step));
  return {
    maxTick: Math.ceil(maxVal / cleanStep) * cleanStep,
    step: cleanStep,
  };
}

function formatPctVi(pct: number): string {
  const rounded = Math.round(pct * 10) / 10;
  return Number.isInteger(rounded) ? `${rounded}%` : `${rounded.toFixed(1).replace('.', ',')}%`;
}

function canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('Không thể xuất ảnh PNG từ biểu đồ.'));
    }, 'image/png');
  });
}

/**
 * Renders a single Google Forms "Tóm tắt" question card onto a high-DPI HTMLCanvasElement.
 */
export function renderGoogleFormQuestionCardCanvas(
  summary: GoogleFormQuestionSummaryItem,
  totalResponses: number,
  theme: GoogleFormTheme,
  scale: number = EXPORT_SCALE
): HTMLCanvasElement {
  const { question, entries, answeredCount, textAnswers, gridMatrix } = summary;
  const cardW = CARD_OUTER_WIDTH - OUTER_PAD * 2;
  const innerW = cardW - CARD_PAD_X * 2;
  const denom = answeredCount > 0 ? answeredCount : Math.max(1, totalResponses);

  // Scratch canvas for exact text measurement
  const measureCanvas = document.createElement('canvas');
  const mCtx = measureCanvas.getContext('2d')!;

  mCtx.font = `400 16px ${FONT_FAMILY}`;
  const titleLines = wrapCanvasText(mCtx, question.title, innerW);
  const titleBlockH = titleLines.length * 24;
  const subtitleH = 18;
  const headerBlockH = titleBlockH + 6 + subtitleH + 20;

  // Pre-measure body height by question type
  let bodyH = 0;

  const pieLegendItems: Array<{
    entry: GoogleFormSummaryEntry;
    lines: string[];
    pctText: string;
    itemH: number;
  }> = [];

  const barItems: Array<{
    entry: GoogleFormSummaryEntry;
    lines: string[];
    pctText: string;
    rowH: number;
  }> = [];

  const wrappedTextAnswers: string[][] = [];

  if (question.type === 'multiple_choice' || question.type === 'dropdown') {
    const legendTextW = innerW - 236 - 22 - 90;
    mCtx.font = `400 13px ${FONT_FAMILY}`;
    let legendTotalH = 0;
    for (const entry of entries) {
      const lines = wrapCanvasText(mCtx, entry.label, legendTextW);
      const pct = denom > 0 ? (entry.count / denom) * 100 : 0;
      const pctText = `${entry.count} (${formatPctVi(pct)})`;
      const itemH = Math.max(20, lines.length * 19) + 10;
      pieLegendItems.push({ entry, lines, pctText, itemH });
      legendTotalH += itemH;
    }
    bodyH = Math.max(216, legendTotalH) + 8;
  } else if (question.type === 'checkboxes') {
    const labelColW = 282;
    mCtx.font = `400 12.5px ${FONT_FAMILY}`;
    let rowsH = 0;
    for (const entry of entries) {
      const lines = wrapCanvasText(mCtx, entry.label, labelColW);
      const pct = denom > 0 ? (entry.count / denom) * 100 : 0;
      const pctText = `${entry.count} (${formatPctVi(pct)})`;
      const rowH = Math.max(28, lines.length * 18) + 14;
      barItems.push({ entry, lines, pctText, rowH });
      rowsH += rowH;
    }
    bodyH = rowsH + 30; // +30 for X-axis ticks
  } else if (question.type === 'linear_scale') {
    bodyH = 210;
  } else if (
    question.type === 'multiple_choice_grid' ||
    question.type === 'checkbox_grid'
  ) {
    bodyH = 250;
  } else {
    // paragraph | short_answer | date
    mCtx.font = `400 13px ${FONT_FAMILY}`;
    if (textAnswers.length === 0) {
      bodyH = 44;
    } else {
      let stackH = 0;
      for (const ans of textAnswers) {
        const lines = wrapCanvasText(mCtx, ans, innerW - 28);
        wrappedTextAnswers.push(lines);
        stackH += lines.length * 20 + 20 + 8;
      }
      bodyH = stackH;
    }
  }

  const cardH = CARD_PAD_Y * 2 + headerBlockH + bodyH;
  const totalH = cardH + OUTER_PAD * 2;

  const canvas = document.createElement('canvas');
  canvas.width = Math.round(CARD_OUTER_WIDTH * scale);
  canvas.height = Math.round(totalH * scale);
  const ctx = canvas.getContext('2d')!;
  ctx.scale(scale, scale);

  // Outer Google Forms tint background
  ctx.fillStyle = theme.bgTint || '#F0EBF8';
  ctx.fillRect(0, 0, CARD_OUTER_WIDTH, totalH);

  // White Google Forms Card with #DADCE0 border
  const cardX = OUTER_PAD;
  const cardY = OUTER_PAD;
  drawRoundedRect(ctx, cardX, cardY, cardW, cardH, 8);
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();
  ctx.lineWidth = 1;
  ctx.strokeStyle = '#DADCE0';
  ctx.stroke();

  const contentX = cardX + CARD_PAD_X;
  let cursorY = cardY + CARD_PAD_Y;

  // Title
  ctx.font = `400 16px ${FONT_FAMILY}`;
  ctx.fillStyle = '#202124';
  ctx.textBaseline = 'top';
  ctx.textAlign = 'left';
  for (const line of titleLines) {
    ctx.fillText(line, contentX, cursorY);
    cursorY += 24;
  }

  // Answered count subtitle
  cursorY += 4;
  ctx.font = `400 12px ${FONT_FAMILY}`;
  ctx.fillStyle = '#5F6368';
  ctx.fillText(`${answeredCount} câu trả lời`, contentX, cursorY);
  cursorY += subtitleH + 18;

  // Render Chart Body
  if (question.type === 'multiple_choice' || question.type === 'dropdown') {
    const r = 98;
    const pieCenterX = contentX + 106;
    const pieCenterY = cursorY + Math.max(106, (bodyH - 8) / 2);
    const nonZero = entries.filter((e) => e.count > 0);
    const total = nonZero.reduce((acc, e) => acc + e.count, 0);

    if (total === 0) {
      ctx.beginPath();
      ctx.arc(pieCenterX, pieCenterY, r, 0, Math.PI * 2);
      ctx.fillStyle = '#F1F3F4';
      ctx.fill();
    } else if (nonZero.length === 1) {
      ctx.beginPath();
      ctx.arc(pieCenterX, pieCenterY, r, 0, Math.PI * 2);
      ctx.fillStyle = nonZero[0].color;
      ctx.fill();

      ctx.font = `600 14px ${FONT_FAMILY}`;
      ctx.fillStyle = '#FFFFFF';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('100%', pieCenterX, pieCenterY);
    } else {
      let angle = -Math.PI / 2;
      const labelPositions: Array<{ x: number; y: number; text: string }> = [];

      for (const slice of nonZero) {
        const frac = slice.count / total;
        const sweep = frac * Math.PI * 2;
        const endAngle = angle + sweep;
        const midAngle = angle + sweep / 2;

        ctx.beginPath();
        ctx.moveTo(pieCenterX, pieCenterY);
        ctx.arc(pieCenterX, pieCenterY, r, angle, endAngle);
        ctx.closePath();
        ctx.fillStyle = slice.color;
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = '#FFFFFF';
        ctx.stroke();

        const pct = frac * 100;
        if (pct >= 5.5) {
          labelPositions.push({
            x: pieCenterX + r * 0.64 * Math.cos(midAngle),
            y: pieCenterY + r * 0.64 * Math.sin(midAngle),
            text: formatPctVi(pct),
          });
        }
        angle = endAngle;
      }

      ctx.font = `600 12px ${FONT_FAMILY}`;
      ctx.fillStyle = '#FFFFFF';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (const lp of labelPositions) {
        ctx.fillText(lp.text, lp.x, lp.y);
      }
    }

    // Legend on right
    const legendX = contentX + 236;
    const legendRightX = contentX + innerW;
    let legY = cursorY + 4;

    for (const item of pieLegendItems) {
      // Dot
      ctx.beginPath();
      ctx.arc(legendX + 6, legY + 9, 6, 0, Math.PI * 2);
      ctx.fillStyle = item.entry.color;
      ctx.fill();

      // Option label lines
      ctx.font = `400 13px ${FONT_FAMILY}`;
      ctx.fillStyle = '#202124';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      item.lines.forEach((ln, lIdx) => {
        ctx.fillText(ln, legendX + 20, legY + lIdx * 19);
      });

      // Right-aligned count & percentage
      ctx.font = `500 12px ${FONT_FAMILY}`;
      ctx.fillStyle = '#5F6368';
      ctx.textAlign = 'right';
      ctx.fillText(item.pctText, legendRightX, legY + 1);

      legY += item.itemH;
    }
  } else if (question.type === 'checkboxes') {
    const labelColW = 282;
    const labelRightX = contentX + labelColW;
    const axisX = labelRightX + 14;
    const plotW = innerW - labelColW - 14;
    const maxBarW = plotW - 94;
    const maxCount = Math.max(1, ...entries.map((e) => e.count));
    const { maxTick, step } = computeNiceMaxTick(maxCount);

    const rowsTotalH = barItems.reduce((acc, b) => acc + b.rowH, 0);

    // Subtle vertical gridlines & X-axis tick labels
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.font = `400 11px ${FONT_FAMILY}`;
    for (let tick = 0; tick <= maxTick; tick += step) {
      const tx = axisX + (tick / maxTick) * maxBarW;
      ctx.beginPath();
      ctx.moveTo(tx, cursorY);
      ctx.lineTo(tx, cursorY + rowsTotalH);
      ctx.lineWidth = 1;
      ctx.strokeStyle = tick === 0 ? '#9AA0A6' : '#E8EAED';
      ctx.stroke();

      ctx.fillStyle = '#5F6368';
      ctx.fillText(String(tick), tx, cursorY + rowsTotalH + 8);
    }

    // Horizontal bottom axis line
    ctx.beginPath();
    ctx.moveTo(axisX, cursorY + rowsTotalH);
    ctx.lineTo(axisX + maxBarW, cursorY + rowsTotalH);
    ctx.lineWidth = 1;
    ctx.strokeStyle = '#DADCE0';
    ctx.stroke();

    // Draw each option row + bar
    let rowTop = cursorY;
    for (const item of barItems) {
      const centerY = rowTop + item.rowH / 2;
      const textBlockH = item.lines.length * 18;
      let lineY = centerY - textBlockH / 2;

      ctx.font = `400 12.5px ${FONT_FAMILY}`;
      ctx.fillStyle = '#202124';
      ctx.textAlign = 'right';
      ctx.textBaseline = 'top';
      for (const ln of item.lines) {
        ctx.fillText(ln, labelRightX, lineY);
        lineY += 18;
      }

      // Bar
      const barW =
        item.entry.count > 0
          ? Math.max(4, (item.entry.count / maxTick) * maxBarW)
          : 0;
      const barH = 20;
      const barY = centerY - barH / 2;
      if (barW > 0) {
        drawRoundedRect(ctx, axisX, barY, barW, barH, 2);
        ctx.fillStyle = theme.primary || '#673AB7';
        ctx.fill();
      }

      // Count (pct%) label right after bar
      ctx.font = `400 12px ${FONT_FAMILY}`;
      ctx.fillStyle = '#202124';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(item.pctText, axisX + barW + 8, centerY);

      rowTop += item.rowH;
    }
  } else if (question.type === 'linear_scale') {
    const chartH = 155;
    const baseY = cursorY + chartH;
    const maxCount = Math.max(1, ...entries.map((e) => e.count));
    const colSlotW = innerW / Math.max(1, entries.length);

    ctx.beginPath();
    ctx.moveTo(contentX, baseY);
    ctx.lineTo(contentX + innerW, baseY);
    ctx.strokeStyle = '#DADCE0';
    ctx.lineWidth = 1;
    ctx.stroke();

    entries.forEach((entry, idx) => {
      const slotCenterX = contentX + colSlotW * idx + colSlotW / 2;
      const barW = Math.min(44, colSlotW * 0.55);
      const barH =
        entry.count > 0 ? Math.max(8, (entry.count / maxCount) * (chartH - 28)) : 0;
      const pct = denom > 0 ? (entry.count / denom) * 100 : 0;

      if (barH > 0) {
        drawRoundedRect(ctx, slotCenterX - barW / 2, baseY - barH, barW, barH, 2);
        ctx.fillStyle = theme.primary || '#673AB7';
        ctx.fill();
      }

      ctx.font = `400 11px ${FONT_FAMILY}`;
      ctx.fillStyle = '#5F6368';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      ctx.fillText(
        entry.count > 0 ? `${entry.count} (${formatPctVi(pct)})` : '0',
        slotCenterX,
        baseY - barH - 4
      );

      ctx.font = `500 12px ${FONT_FAMILY}`;
      ctx.fillStyle = '#202124';
      ctx.textBaseline = 'top';
      ctx.fillText(entry.label, slotCenterX, baseY + 8);
    });
  } else if (
    question.type === 'multiple_choice_grid' ||
    question.type === 'checkbox_grid'
  ) {
    const gRows = question.gridRows || [];
    const gCols = question.gridColumns || [];
    const maxGridCount = Math.max(
      1,
      ...gRows.flatMap((r) => gCols.map((c) => gridMatrix[r]?.[c] || 0))
    );

    // Legend row
    let legX = contentX;
    let legY = cursorY;
    ctx.font = `400 11.5px ${FONT_FAMILY}`;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    gCols.forEach((col, cIdx) => {
      const w = ctx.measureText(col).width + 26;
      if (legX + w > contentX + innerW) {
        legX = contentX;
        legY += 18;
      }
      ctx.fillStyle = GOOGLE_CHART_COLORS[cIdx % GOOGLE_CHART_COLORS.length];
      ctx.fillRect(legX, legY, 10, 10);
      ctx.fillStyle = '#5F6368';
      ctx.fillText(col, legX + 14, legY + 5);
      legX += w;
    });

    const chartTop = legY + 26;
    const chartH = 148;
    const baseY = chartTop + chartH;

    ctx.beginPath();
    ctx.moveTo(contentX, baseY);
    ctx.lineTo(contentX + innerW, baseY);
    ctx.strokeStyle = '#DADCE0';
    ctx.lineWidth = 1;
    ctx.stroke();

    const groupSlotW = innerW / Math.max(1, gRows.length);
    gRows.forEach((row, rIdx) => {
      const groupLeft = contentX + rIdx * groupSlotW + 8;
      const groupW = Math.max(20, groupSlotW - 16);
      const subBarW = Math.min(18, groupW / Math.max(1, gCols.length) - 2);
      const totalClusterW = gCols.length * (subBarW + 2);
      const startX = groupLeft + (groupW - totalClusterW) / 2;

      gCols.forEach((col, cIdx) => {
        const count = gridMatrix[row]?.[col] || 0;
        const bH =
          count > 0 ? Math.max(6, (count / maxGridCount) * (chartH - 22)) : 0;
        const bx = startX + cIdx * (subBarW + 2);
        if (bH > 0) {
          ctx.fillStyle = GOOGLE_CHART_COLORS[cIdx % GOOGLE_CHART_COLORS.length];
          ctx.fillRect(bx, baseY - bH, subBarW, bH);
          ctx.font = `400 9.5px ${FONT_FAMILY}`;
          ctx.fillStyle = '#5F6368';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'bottom';
          ctx.fillText(String(count), bx + subBarW / 2, baseY - bH - 2);
        }
      });

      ctx.font = `400 11px ${FONT_FAMILY}`;
      ctx.fillStyle = '#202124';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      const rowLines = wrapCanvasText(ctx, row, groupSlotW - 8).slice(0, 2);
      rowLines.forEach((ln, lIdx) => {
        ctx.fillText(ln, contentX + rIdx * groupSlotW + groupSlotW / 2, baseY + 6 + lIdx * 14);
      });
    });
  } else {
    // paragraph | short_answer | date
    if (wrappedTextAnswers.length === 0) {
      ctx.font = `400 13px ${FONT_FAMILY}`;
      ctx.fillStyle = '#5F6368';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText('Chưa có câu trả lời văn bản.', contentX, cursorY + 6);
    } else {
      let boxY = cursorY;
      for (const lines of wrappedTextAnswers) {
        const boxH = lines.length * 20 + 20;
        drawRoundedRect(ctx, contentX, boxY, innerW, boxH, 4);
        ctx.fillStyle = '#F8F9FA';
        ctx.fill();

        ctx.font = `400 13px ${FONT_FAMILY}`;
        ctx.fillStyle = '#202124';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        lines.forEach((ln, lIdx) => {
          ctx.fillText(ln, contentX + 14, boxY + 10 + lIdx * 20);
        });
        boxY += boxH + 8;
      }
    }
  }

  return canvas;
}

export async function renderGoogleFormQuestionCardPngBlob(
  summary: GoogleFormQuestionSummaryItem,
  totalResponses: number,
  theme: GoogleFormTheme
): Promise<Blob> {
  const canvas = renderGoogleFormQuestionCardCanvas(
    summary,
    totalResponses,
    theme,
    EXPORT_SCALE
  );
  return canvasToPngBlob(canvas);
}

/**
 * Renders the top Google Forms Responses Header Card ("35 câu trả lời" + Form Title + Tabs).
 */
function renderGoogleFormHeaderCardCanvas(
  formTitle: string,
  totalResponses: number,
  theme: GoogleFormTheme,
  scale: number
): HTMLCanvasElement {
  const cardW = CARD_OUTER_WIDTH - OUTER_PAD * 2;
  const innerW = cardW - CARD_PAD_X * 2;

  const measureCanvas = document.createElement('canvas');
  const mCtx = measureCanvas.getContext('2d')!;
  mCtx.font = `400 13px ${FONT_FAMILY}`;
  const titleLines = wrapCanvasText(mCtx, formTitle, innerW);
  const cardH = 10 + 22 + 30 + titleLines.length * 19 + 48;
  const totalH = cardH + OUTER_PAD * 2;

  const canvas = document.createElement('canvas');
  canvas.width = Math.round(CARD_OUTER_WIDTH * scale);
  canvas.height = Math.round(totalH * scale);
  const ctx = canvas.getContext('2d')!;
  ctx.scale(scale, scale);

  ctx.fillStyle = theme.bgTint || '#F0EBF8';
  ctx.fillRect(0, 0, CARD_OUTER_WIDTH, totalH);

  const cardX = OUTER_PAD;
  const cardY = OUTER_PAD;
  ctx.save();
  drawRoundedRect(ctx, cardX, cardY, cardW, cardH, 8);
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();
  ctx.clip();

  // Top theme bar
  ctx.fillStyle = theme.primary || '#673AB7';
  ctx.fillRect(cardX, cardY, cardW, 10);
  ctx.restore();

  drawRoundedRect(ctx, cardX, cardY, cardW, cardH, 8);
  ctx.lineWidth = 1;
  ctx.strokeStyle = '#DADCE0';
  ctx.stroke();

  const contentX = cardX + CARD_PAD_X;
  let y = cardY + 26;

  ctx.font = `400 24px ${FONT_FAMILY}`;
  ctx.fillStyle = '#202124';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText(`${totalResponses} câu trả lời`, contentX, y);

  // "Chấp nhận phản hồi" toggle visual on right
  const toggleRight = cardX + cardW - CARD_PAD_X;
  ctx.fillStyle = theme.primary || '#673AB7';
  drawRoundedRect(ctx, toggleRight - 34, y + 4, 34, 18, 9);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(toggleRight - 9, y + 13, 6.5, 0, Math.PI * 2);
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();
  ctx.font = `400 12px ${FONT_FAMILY}`;
  ctx.fillStyle = '#5F6368';
  ctx.textAlign = 'right';
  ctx.fillText('Chấp nhận phản hồi', toggleRight - 42, y + 6);

  y += 32;
  ctx.font = `400 13px ${FONT_FAMILY}`;
  ctx.fillStyle = '#5F6368';
  ctx.textAlign = 'left';
  for (const ln of titleLines) {
    ctx.fillText(ln, contentX, y);
    y += 19;
  }

  // Tabs divider
  const tabTop = cardY + cardH - 40;
  ctx.beginPath();
  ctx.moveTo(cardX, tabTop);
  ctx.lineTo(cardX + cardW, tabTop);
  ctx.strokeStyle = '#DADCE0';
  ctx.lineWidth = 1;
  ctx.stroke();

  const tabs = ['Tóm tắt', 'Câu hỏi', 'Cá nhân'];
  const tabCenters = [cardX + cardW * 0.28, cardX + cardW * 0.5, cardX + cardW * 0.72];
  tabs.forEach((label, idx) => {
    const active = idx === 0;
    ctx.font = `${active ? 600 : 500} 13px ${FONT_FAMILY}`;
    ctx.fillStyle = active ? theme.primary || '#673AB7' : '#5F6368';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, tabCenters[idx], tabTop + 20);
    if (active) {
      ctx.fillStyle = theme.primary || '#673AB7';
      ctx.fillRect(tabCenters[idx] - 36, cardY + cardH - 3, 72, 3);
    }
  });

  return canvas;
}

export async function exportAllGoogleFormChartsZip(params: {
  formTitle: string;
  totalResponses: number;
  summaries: GoogleFormQuestionSummaryItem[];
  theme: GoogleFormTheme;
  csvContent: string;
}): Promise<Blob> {
  const { formTitle, totalResponses, summaries, theme, csvContent } = params;
  const zip = new JSZip();

  const cardCanvases: HTMLCanvasElement[] = [];

  for (let i = 0; i < summaries.length; i++) {
    const canvas = renderGoogleFormQuestionCardCanvas(
      summaries[i],
      totalResponses,
      theme,
      EXPORT_SCALE
    );
    cardCanvases.push(canvas);
    const pngBlob = await canvasToPngBlob(canvas);
    const numStr = String(i + 1).padStart(2, '0');
    zip.file(`Cau_${numStr}.png`, pngBlob);
  }

  // Also render header card + combined overview PNG (safely clamped under 15000px canvas height)
  const headerCanvas = renderGoogleFormHeaderCardCanvas(
    formTitle,
    totalResponses,
    theme,
    EXPORT_SCALE
  );
  const headerBlob = await canvasToPngBlob(headerCanvas);
  zip.file('00_Header_Tong_quan.png', headerBlob);

  const rawCombinedH =
    headerCanvas.height + cardCanvases.reduce((acc, c) => acc + c.height, 0);
  const safeRatio = rawCombinedH > 14000 ? 14000 / rawCombinedH : 1;
  const combinedCanvas = document.createElement('canvas');
  combinedCanvas.width = Math.round(headerCanvas.width * safeRatio);
  combinedCanvas.height = Math.round(rawCombinedH * safeRatio);
  const cCtx = combinedCanvas.getContext('2d')!;
  cCtx.fillStyle = theme.bgTint || '#F0EBF8';
  cCtx.fillRect(0, 0, combinedCanvas.width, combinedCanvas.height);

  let dy = 0;
  for (const srcCanvas of [headerCanvas, ...cardCanvases]) {
    const dh = Math.round(srcCanvas.height * safeRatio);
    cCtx.drawImage(srcCanvas, 0, dy, combinedCanvas.width, dh);
    dy += dh;
  }
  const overviewBlob = await canvasToPngBlob(combinedCanvas);
  zip.file(`00_Tong_hop_${summaries.length}_bieu_do_${totalResponses}_phan_hoi.png`, overviewBlob);

  // Include UTF-8 BOM CSV dataset inside the ZIP as well
  zip.file(`GoogleForm_Responses_${totalResponses}.csv`, '\uFEFF' + csvContent);

  return zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
}
