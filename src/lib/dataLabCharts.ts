import { FullStatsAnalysis, SurveyProject } from '../types/dataLab';
import { fmtNum, fmtP } from './statsEngine';

export interface GeneratedDataChart {
  id: string;
  fileName: string;
  caption: string;
  dataUrl: string;
  width: number;
  height: number;
}

const CHART_W = 1200;
const CHART_H = 680;

function createCanvas(): {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
} {
  const canvas = document.createElement('canvas');
  canvas.width = CHART_W;
  canvas.height = CHART_H;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Trình duyệt không hỗ trợ Canvas 2D để vẽ biểu đồ.');
  }
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, CHART_W, CHART_H);
  ctx.strokeStyle = '#E2E8F0';
  ctx.lineWidth = 2;
  ctx.strokeRect(1, 1, CHART_W - 2, CHART_H - 2);
  return { canvas, ctx };
}

function fitCanvasText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string {
  if (!text || ctx.measureText(text).width <= maxWidth) return text;
  let lo = 0;
  let hi = text.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (ctx.measureText(`${text.slice(0, mid)}…`).width <= maxWidth) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }
  return lo > 0 ? `${text.slice(0, lo).trimEnd()}…` : '…';
}

function drawChartHeader(
  ctx: CanvasRenderingContext2D,
  title: string,
  subtitle: string
): void {
  const maxHeaderW = CHART_W - 120;
  ctx.fillStyle = '#0B2559';
  ctx.fillRect(48, 36, 8, 52);

  ctx.fillStyle = '#0F172A';
  ctx.font = '700 28px "Plus Jakarta Sans", system-ui, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText(fitCanvasText(ctx, title, maxHeaderW), 72, 62);

  ctx.fillStyle = '#64748B';
  ctx.font = '500 18px "DM Sans", system-ui, sans-serif';
  ctx.fillText(fitCanvasText(ctx, subtitle, maxHeaderW), 72, 88);
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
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
  ctx.fill();
}

export type DataLabChartProject = SurveyProject & {
  likertMax?: 5 | 7;
};

export function renderConstructMeansChart(
  project: DataLabChartProject,
  analysis: FullStatsAnalysis,
  lang: 'en' | 'vi' = 'vi'
): GeneratedDataChart | null {
  const items = analysis.constructDescriptives;
  if (items.length === 0 || analysis.validN === 0) return null;

  const { canvas, ctx } = createCanvas();
  const observedMax = Math.max(
    0,
    ...items.map((it) => Math.max(it.max || 0, it.mean || 0))
  );
  const maxScale = Math.max(
    5,
    project.likertMax || project.likertScale || 5,
    Math.ceil(observedMax)
  );

  drawChartHeader(
    ctx,
    lang === 'en'
      ? 'Construct Means and Standard Deviations (SD)'
      : 'Điểm trung bình (Mean) & Độ lệch chuẩn (SD) các nhân tố',
    lang === 'en'
      ? `${maxScale}-point Likert Scale · Valid Sample N = ${analysis.validN}`
      : `Thang đo Likert ${maxScale} mức · Cỡ mẫu hợp lệ N = ${analysis.validN}`
  );

  const plotLeft = 100;
  const plotRight = CHART_W - 64;
  const plotTop = 140;
  const plotBottom = CHART_H - 115;
  const plotW = plotRight - plotLeft;
  const plotH = plotBottom - plotTop;

  // Horizontal grid lines
  ctx.strokeStyle = '#E2E8F0';
  ctx.lineWidth = 1.5;
  ctx.font = '600 16px "JetBrains Mono", monospace';
  ctx.fillStyle = '#64748B';
  ctx.textAlign = 'right';
  for (let tick = 0; tick <= maxScale; tick += 1) {
    const y = plotBottom - (tick / maxScale) * plotH;
    ctx.beginPath();
    ctx.moveTo(plotLeft, y);
    ctx.lineTo(plotRight, y);
    ctx.stroke();
    ctx.fillText(String(tick), plotLeft - 14, y + 6);
  }

  const slotW = plotW / items.length;
  const barW = Math.min(110, Math.max(44, slotW * 0.52));

  items.forEach((item, idx) => {
    const cx = plotLeft + slotW * idx + slotW / 2;
    const barH = Math.max(4, (item.mean / maxScale) * plotH);
    const barX = cx - barW / 2;
    const barY = plotBottom - barH;

    ctx.fillStyle = item.role === 'dependent' ? '#EA580C' : '#12489B';
    drawRoundedRect(ctx, barX, barY, barW, barH, 10);

    // Value label above bar
    ctx.fillStyle = '#0F172A';
    ctx.font = '700 18px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    ctx.fillText(`${fmtNum(item.mean, 2)}`, cx, barY - 26);
    ctx.fillStyle = '#64748B';
    ctx.font = '500 14px "JetBrains Mono", monospace';
    ctx.fillText(`(SD=${fmtNum(item.sd, 2)})`, cx, barY - 8);

    // X-axis label
    ctx.fillStyle = '#0B2559';
    ctx.font = '700 18px "Plus Jakarta Sans", system-ui, sans-serif';
    ctx.fillText(item.code, cx, plotBottom + 32);

    ctx.fillStyle = '#475569';
    ctx.font = '500 14px "DM Sans", system-ui, sans-serif';
    ctx.fillText(fitCanvasText(ctx, item.name, Math.max(80, slotW - 14)), cx, plotBottom + 56);
  });

  // Legend
  ctx.fillStyle = '#12489B';
  drawRoundedRect(ctx, plotLeft, CHART_H - 36, 16, 16, 4);
  ctx.fillStyle = '#334155';
  ctx.font = '600 14px "DM Sans", system-ui, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText(
    lang === 'en' ? 'Independent variable' : 'Biến độc lập',
    plotLeft + 24,
    CHART_H - 23
  );

  ctx.fillStyle = '#EA580C';
  drawRoundedRect(ctx, plotLeft + (lang === 'en' ? 195 : 150), CHART_H - 36, 16, 16, 4);
  ctx.fillStyle = '#334155';
  ctx.fillText(
    lang === 'en' ? 'Dependent variable' : 'Biến phụ thuộc',
    plotLeft + (lang === 'en' ? 219 : 174),
    CHART_H - 23
  );

  return {
    id: 'chart_means',
    fileName: 'Chart_Construct_Means.png',
    caption:
      lang === 'en'
        ? `Mean and standard deviation (SD) of research constructs (N = ${analysis.validN})`
        : `Giá trị trung bình (Mean) và độ lệch chuẩn (SD) của các nhân tố nghiên cứu (N = ${analysis.validN})`,
    dataUrl: canvas.toDataURL('image/png'),
    width: CHART_W,
    height: CHART_H,
  };
}

export function renderRegressionBetaChart(
  analysis: FullStatsAnalysis,
  lang: 'en' | 'vi' = 'vi'
): GeneratedDataChart | null {
  const reg = analysis.regression;
  if (!reg || reg.coefficients.length === 0) return null;

  const { canvas, ctx } = createCanvas();
  const sorted = [...reg.coefficients].sort(
    (a, b) => Math.abs(b.beta) - Math.abs(a.beta)
  );

  const anovaPStr = fmtP(reg.anova.pValue);
  const anovaPLabel =
    lang === 'en'
      ? anovaPStr.startsWith('<')
        ? `p ${anovaPStr}`
        : `p = ${anovaPStr}`
      : anovaPStr.startsWith('<')
        ? `Sig. ${anovaPStr}`
        : `Sig. = ${anovaPStr}`;
  drawChartHeader(
    ctx,
    lang === 'en'
      ? `Standardized Effects (Beta) on ${reg.dependentName}`
      : `Mức độ tác động chuẩn hóa (Beta) lên ${reg.dependentName} (${reg.dependentCode})`,
    `Adjusted R² = ${fmtNum(reg.adjRSquare)} (${(reg.adjRSquare * 100).toFixed(
      1
    )}%) · F = ${fmtNum(reg.anova.fStat, 2)} (${anovaPLabel}) · N = ${reg.n}`
  );

  const plotLeft = 320;
  const plotRight = CHART_W - 150;
  const plotTop = 145;
  const plotBottom = CHART_H - 92;
  const plotW = plotRight - plotLeft;
  const plotH = plotBottom - plotTop;
  const hasNegative = sorted.some((c) => c.beta < -1e-6);
  const minVal = hasNegative
    ? Math.min(-0.2, ...sorted.map((c) => (c.beta < 0 ? c.beta * 1.2 : 0)))
    : 0;
  const maxVal = Math.max(
    0.5,
    ...sorted.map((c) => (c.beta > 0 ? c.beta * 1.18 : 0.15))
  );
  const valSpan = Math.max(0.25, maxVal - minVal);
  const valToX = (val: number) => plotLeft + ((val - minVal) / valSpan) * plotW;
  const zeroX = valToX(0);

  // Vertical grid lines
  ctx.strokeStyle = '#E2E8F0';
  ctx.lineWidth = 1.5;
  ctx.font = '600 15px "JetBrains Mono", monospace';
  ctx.fillStyle = '#64748B';
  ctx.textAlign = 'center';
  const steps = 5;
  for (let i = 0; i <= steps; i += 1) {
    const val = minVal + (valSpan / steps) * i;
    const x = valToX(val);
    ctx.beginPath();
    ctx.moveTo(x, plotTop);
    ctx.lineTo(x, plotBottom);
    ctx.stroke();
    ctx.fillText(val.toFixed(2), x, plotBottom + 28);
  }

  // Zero axis baseline when negative betas exist
  if (hasNegative) {
    ctx.strokeStyle = '#64748B';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(zeroX, plotTop);
    ctx.lineTo(zeroX, plotBottom);
    ctx.stroke();
  }

  const rowH = plotH / sorted.length;
  const barH = Math.min(54, Math.max(28, rowH * 0.54));

  sorted.forEach((coef, idx) => {
    const cy = plotTop + rowH * idx + rowH / 2;
    const barY = cy - barH / 2;
    const isNeg = coef.beta < 0;
    const rawW = (Math.abs(coef.beta) / valSpan) * plotW;
    const barW = Math.max(6, rawW);
    const barX = isNeg ? zeroX - barW : zeroX;

    // Label on left
    ctx.textAlign = 'right';
    ctx.fillStyle = '#0B2559';
    ctx.font = '700 18px "Plus Jakarta Sans", system-ui, sans-serif';
    ctx.fillText(coef.code, plotLeft - 18, cy - 2);
    ctx.fillStyle = '#475569';
    ctx.font = '500 14px "DM Sans", system-ui, sans-serif';
    const shortLabel =
      coef.name.length > 30 ? `${coef.name.slice(0, 28)}…` : coef.name;
    ctx.fillText(shortLabel, plotLeft - 18, cy + 18);

    // Distinct color for positive vs negative vs unsupported Beta
    ctx.fillStyle = !coef.supported
      ? '#94A3B8'
      : isNeg
      ? '#D97706'
      : '#0B2559';
    drawRoundedRect(ctx, barX, barY, barW, barH, 8);

    // Signed Beta + significance stars label (never stripped via Math.abs)
    const stars = coef.p < 0.01 ? '**' : coef.p < 0.05 ? '*' : '';
    const pStr = fmtP(coef.p);
    const pLabel = pStr.startsWith('<') ? `p ${pStr}` : `p = ${pStr}`;
    const labelText = `β = ${fmtNum(coef.beta, 2)}${stars} (${pLabel})`;
    ctx.textAlign = 'left';
    ctx.fillStyle = !coef.supported
      ? '#64748B'
      : isNeg
      ? '#B45309'
      : '#059669';
    ctx.font = '700 17px "JetBrains Mono", monospace';
    const labelX = isNeg ? zeroX + 14 : zeroX + barW + 14;
    ctx.fillText(labelText, labelX, cy + 6);
  });

  // Legend
  ctx.fillStyle = '#0B2559';
  drawRoundedRect(ctx, plotLeft, CHART_H - 36, 16, 16, 4);
  ctx.fillStyle = '#334155';
  ctx.font = '600 14px "DM Sans", system-ui, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText(
    lang === 'en' ? 'Positive (β > 0, p < .05)' : 'Cùng chiều (β > 0, p < .05)',
    plotLeft + 24,
    CHART_H - 23
  );

  ctx.fillStyle = '#D97706';
  drawRoundedRect(ctx, plotLeft + 245, CHART_H - 36, 16, 16, 4);
  ctx.fillStyle = '#334155';
  ctx.fillText(
    lang === 'en' ? 'Negative (β < 0, p < .05)' : 'Ngược chiều (β < 0, p < .05)',
    plotLeft + 269,
    CHART_H - 23
  );

  ctx.fillStyle = '#94A3B8';
  drawRoundedRect(ctx, plotLeft + 495, CHART_H - 36, 16, 16, 4);
  ctx.fillStyle = '#334155';
  ctx.fillText(
    lang === 'en' ? 'Not significant' : 'Không có ý nghĩa',
    plotLeft + 519,
    CHART_H - 23
  );

  return {
    id: 'chart_regression',
    fileName: 'Chart_Regression_Beta.png',
    caption:
      lang === 'en'
        ? `Standardized regression coefficients (Beta) predicting ${reg.dependentName} (Adjusted R² = ${fmtNum(
            reg.adjRSquare
          )})`
        : `Hệ số hồi quy chuẩn hóa (Beta) tác động lên ${reg.dependentName} (Adjusted R² = ${fmtNum(
            reg.adjRSquare
          )})`,
    dataUrl: canvas.toDataURL('image/png'),
    width: CHART_W,
    height: CHART_H,
  };
}

export function renderDemographicChart(
  analysis: FullStatsAnalysis,
  lang: 'en' | 'vi' = 'vi'
): GeneratedDataChart | null {
  const primaryDemo =
    analysis.demographicStats.find((d) => d.buckets.length >= 3 && d.total > 0) ||
    analysis.demographicStats.find((d) => d.total > 0);
  if (!primaryDemo) return null;

  const { canvas, ctx } = createCanvas();
  drawChartHeader(
    ctx,
    lang === 'en'
      ? `Sample Distribution by ${primaryDemo.label}`
      : `Cơ cấu mẫu khảo sát theo ${primaryDemo.label}`,
    lang === 'en'
      ? `Total valid responses: n = ${primaryDemo.total}`
      : `Tổng số phản hồi hợp lệ: n = ${primaryDemo.total}`
  );

  const plotLeft = 100;
  const plotRight = CHART_W - 64;
  const plotTop = 140;
  const plotBottom = CHART_H - 105;
  const plotW = plotRight - plotLeft;
  const plotH = plotBottom - plotTop;
  const maxPct = Math.max(
    40,
    ...primaryDemo.buckets.map((b) => Math.ceil((b.percent * 1.2) / 10) * 10)
  );

  ctx.strokeStyle = '#E2E8F0';
  ctx.lineWidth = 1.5;
  ctx.font = '600 15px "JetBrains Mono", monospace';
  ctx.fillStyle = '#64748B';
  ctx.textAlign = 'right';
  for (let i = 0; i <= 4; i += 1) {
    const pct = (maxPct / 4) * i;
    const y = plotBottom - (pct / maxPct) * plotH;
    ctx.beginPath();
    ctx.moveTo(plotLeft, y);
    ctx.lineTo(plotRight, y);
    ctx.stroke();
    ctx.fillText(`${pct.toFixed(0)}%`, plotLeft - 14, y + 5);
  }

  const palette = ['#0B2559', '#12489B', '#0284C7', '#D97706', '#059669'];
  const slotW = plotW / primaryDemo.buckets.length;
  const barW = Math.min(120, Math.max(48, slotW * 0.5));

  primaryDemo.buckets.forEach((b, idx) => {
    const cx = plotLeft + slotW * idx + slotW / 2;
    const barH = Math.max(4, (b.percent / maxPct) * plotH);
    const barX = cx - barW / 2;
    const barY = plotBottom - barH;

    ctx.fillStyle = palette[idx % palette.length];
    drawRoundedRect(ctx, barX, barY, barW, barH, 10);

    ctx.fillStyle = '#0F172A';
    ctx.font = '700 18px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    ctx.fillText(`${b.percent.toFixed(1)}%`, cx, barY - 26);
    ctx.fillStyle = '#64748B';
    ctx.font = '500 14px "JetBrains Mono", monospace';
    ctx.fillText(`(n = ${b.count})`, cx, barY - 8);

    ctx.fillStyle = '#1E293B';
    ctx.font = '600 15px "DM Sans", system-ui, sans-serif';
    ctx.fillText(fitCanvasText(ctx, b.option, Math.max(84, slotW - 14)), cx, plotBottom + 36);
  });

  return {
    id: 'chart_demographic',
    fileName: `Chart_Demographic_${primaryDemo.code}.png`,
    caption:
      lang === 'en'
        ? `Sample distribution by ${primaryDemo.label} (n = ${primaryDemo.total})`
        : `Phân bố mẫu khảo sát theo ${primaryDemo.label} (n = ${primaryDemo.total})`,
    dataUrl: canvas.toDataURL('image/png'),
    width: CHART_W,
    height: CHART_H,
  };
}

/**
 * Renders a distribution histogram of the dependent variable's composite mean scores
 * with a vertical dashed Mean reference line (ideal for Q2 summary visualizations).
 */
export function renderDependentHistogramChart(
  project: DataLabChartProject,
  analysis: FullStatsAnalysis,
  lang: 'en' | 'vi' = 'vi'
): GeneratedDataChart | null {
  const dep = project.constructs.find((c) => c.role === 'dependent');
  if (!dep || dep.items.length === 0 || project.rows.length < 10) return null;

  const scores: number[] = [];
  for (const row of project.rows) {
    const vals = dep.items
      .map((it) => row.values[it.code])
      .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
    if (vals.length === dep.items.length) {
      scores.push(vals.reduce((a, b) => a + b, 0) / vals.length);
    }
  }
  if (scores.length < 10) return null;

  const maxScale = project.likertMax || project.likertScale || 5;
  const binCount = maxScale === 7 ? 12 : 8;
  const binWidth = (maxScale - 1) / binCount;
  const counts = new Array<number>(binCount).fill(0);
  for (const s of scores) {
    const idx = Math.min(binCount - 1, Math.max(0, Math.floor((s - 1) / binWidth)));
    counts[idx] += 1;
  }
  const maxCount = Math.max(5, ...counts);
  const depDesc = analysis.constructDescriptives.find((d) => d.code === dep.code);
  const meanVal =
    depDesc?.mean ?? scores.reduce((a, b) => a + b, 0) / scores.length;
  const sdVal = depDesc?.sd ?? 0;

  const { canvas, ctx } = createCanvas();
  drawChartHeader(
    ctx,
    lang === 'en'
      ? `Distribution of ${dep.name} Scores (Histogram)`
      : `Phân phối điểm ${dep.name} (Biểu đồ Histogram)`,
    lang === 'en'
      ? `N = ${scores.length} · Mean = ${fmtNum(meanVal, 2)} · SD = ${fmtNum(sdVal, 2)} · Scale 1–${maxScale}`
      : `N = ${scores.length} · Trung bình = ${fmtNum(meanVal, 2)} · Độ lệch chuẩn = ${fmtNum(sdVal, 2)} · Thang Likert 1–${maxScale}`
  );

  const plotLeft = 100;
  const plotRight = CHART_W - 64;
  const plotTop = 140;
  const plotBottom = CHART_H - 105;
  const plotW = plotRight - plotLeft;
  const plotH = plotBottom - plotTop;
  const yCeiling = Math.ceil((maxCount * 1.18) / 5) * 5;

  // Horizontal grid lines
  ctx.strokeStyle = '#E2E8F0';
  ctx.lineWidth = 1.5;
  ctx.font = '600 15px "JetBrains Mono", monospace';
  ctx.fillStyle = '#64748B';
  ctx.textAlign = 'right';
  for (let i = 0; i <= 5; i += 1) {
    const val = (yCeiling / 5) * i;
    const y = plotBottom - (val / yCeiling) * plotH;
    ctx.beginPath();
    ctx.moveTo(plotLeft, y);
    ctx.lineTo(plotRight, y);
    ctx.stroke();
    ctx.fillText(String(Math.round(val)), plotLeft - 14, y + 5);
  }

  const slotW = plotW / binCount;
  const barW = Math.max(24, slotW - 10);

  counts.forEach((cnt, idx) => {
    const lo = 1 + idx * binWidth;
    const hi = lo + binWidth;
    const bx = plotLeft + idx * slotW + (slotW - barW) / 2;
    const bh = Math.max(2, (cnt / yCeiling) * plotH);
    const by = plotBottom - bh;

    ctx.fillStyle = '#12489B';
    drawRoundedRect(ctx, bx, by, barW, bh, 6);

    if (cnt > 0) {
      ctx.fillStyle = '#0F172A';
      ctx.font = '700 15px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.fillText(String(cnt), bx + barW / 2, by - 10);
    }

    ctx.fillStyle = '#475569';
    ctx.font = '600 13px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    ctx.fillText(`${lo.toFixed(1)}–${hi.toFixed(1)}`, bx + barW / 2, plotBottom + 28);
  });

  // Mean dashed reference line
  const meanX = plotLeft + ((meanVal - 1) / (maxScale - 1)) * plotW;
  ctx.save();
  ctx.strokeStyle = '#EA580C';
  ctx.lineWidth = 3;
  ctx.setLineDash([8, 6]);
  ctx.beginPath();
  ctx.moveTo(meanX, plotTop);
  ctx.lineTo(meanX, plotBottom);
  ctx.stroke();
  ctx.restore();

  ctx.fillStyle = '#EA580C';
  ctx.font = '700 16px "JetBrains Mono", monospace';
  ctx.textAlign = meanX > plotRight - 180 ? 'right' : 'left';
  ctx.fillText(
    `Mean = ${fmtNum(meanVal, 2)}`,
    meanX + (meanX > plotRight - 180 ? -10 : 10),
    plotTop + 22
  );

  return {
    id: 'chart_dep_histogram',
    fileName: `Chart_Histogram_${dep.code}.png`,
    caption:
      lang === 'en'
        ? `Distribution of ${dep.name} composite scores (N = ${scores.length}, Mean = ${fmtNum(meanVal, 2)}, SD = ${fmtNum(sdVal, 2)})`
        : `Biểu đồ phân phối điểm tổng hợp ${dep.name} (N = ${scores.length}, Mean = ${fmtNum(meanVal, 2)}, SD = ${fmtNum(sdVal, 2)})`,
    dataUrl: canvas.toDataURL('image/png'),
    width: CHART_W,
    height: CHART_H,
  };
}

/**
 * Renders a group mean comparison bar chart (Mean dependent variable by demographic
 * or top-predictor quartile group) for Q2 exploratory visualization.
 */
export function renderGroupComparisonBarChart(
  project: DataLabChartProject,
  analysis: FullStatsAnalysis,
  lang: 'en' | 'vi' = 'vi'
): GeneratedDataChart | null {
  const dep = project.constructs.find((c) => c.role === 'dependent');
  if (!dep) return null;

  const gd =
    analysis.groupDifferences.find((g) => g.groups.length >= 2) || null;
  if (!gd) return null;

  const maxScale = project.likertMax || project.likertScale || 5;
  const { canvas, ctx } = createCanvas();
  drawChartHeader(
    ctx,
    lang === 'en'
      ? `Mean ${dep.name} by ${gd.demographicLabel}`
      : `Điểm trung bình ${dep.name} theo nhóm ${gd.demographicLabel}`,
    lang === 'en'
      ? `${gd.testType.toUpperCase()} (${gd.statLabel} = ${fmtNum(gd.statValue, 2)}, p = ${fmtP(gd.pValue)}) · N = ${analysis.validN}`
      : `Kiểm định ${gd.testType.toUpperCase()} (${gd.statLabel} = ${fmtNum(gd.statValue, 2)}, Sig. = ${fmtP(gd.pValue)}) · N = ${analysis.validN}`
  );

  const plotLeft = 100;
  const plotRight = CHART_W - 64;
  const plotTop = 140;
  const plotBottom = CHART_H - 110;
  const plotW = plotRight - plotLeft;
  const plotH = plotBottom - plotTop;

  ctx.strokeStyle = '#E2E8F0';
  ctx.lineWidth = 1.5;
  ctx.font = '600 15px "JetBrains Mono", monospace';
  ctx.fillStyle = '#64748B';
  ctx.textAlign = 'right';
  for (let tick = 0; tick <= maxScale; tick += 1) {
    const y = plotBottom - (tick / maxScale) * plotH;
    ctx.beginPath();
    ctx.moveTo(plotLeft, y);
    ctx.lineTo(plotRight, y);
    ctx.stroke();
    ctx.fillText(String(tick), plotLeft - 14, y + 5);
  }

  const palette = ['#0B2559', '#12489B', '#0284C7', '#0D9488', '#D97706'];
  const slotW = plotW / gd.groups.length;
  const barW = Math.min(125, Math.max(50, slotW * 0.5));

  gd.groups.forEach((grp, idx) => {
    const cx = plotLeft + idx * slotW + slotW / 2;
    const bh = Math.max(4, (grp.mean / maxScale) * plotH);
    const bx = cx - barW / 2;
    const by = plotBottom - bh;

    ctx.fillStyle = palette[idx % palette.length];
    drawRoundedRect(ctx, bx, by, barW, bh, 10);

    ctx.fillStyle = '#0F172A';
    ctx.font = '700 18px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    ctx.fillText(fmtNum(grp.mean, 2), cx, by - 26);

    ctx.fillStyle = '#64748B';
    ctx.font = '500 14px "JetBrains Mono", monospace';
    ctx.fillText(`n=${grp.n}, SD=${fmtNum(grp.sd, 2)}`, cx, by - 8);

    ctx.fillStyle = '#1E293B';
    ctx.font = '600 15px "DM Sans", system-ui, sans-serif';
    ctx.fillText(fitCanvasText(ctx, grp.name, Math.max(90, slotW - 16)), cx, plotBottom + 36);
  });

  return {
    id: 'chart_group_comparison',
    fileName: `Chart_GroupComparison_${gd.demographicCode}.png`,
    caption:
      lang === 'en'
        ? `Mean ${dep.name} across ${gd.demographicLabel} groups (N = ${analysis.validN})`
        : `So sánh điểm trung bình ${dep.name} theo ${gd.demographicLabel} (N = ${analysis.validN})`,
    dataUrl: canvas.toDataURL('image/png'),
    width: CHART_W,
    height: CHART_H,
  };
}
