import JSZip from 'jszip';
import {
  ConstructDescriptiveStat,
  CorrelationCell,
  CorrelationMatrixResult,
  CronbachConstructResult,
  CronbachItemRow,
  DemographicFreqResult,
  FullStatsAnalysis,
  GroupDifferenceResult,
  ItemDescriptiveStat,
  RegressionCoefficientRow,
  RegressionResult,
  SurveyProject,
  SurveyResponseRow,
} from '../types/dataLab';

export type DataLabSourceKind = 'synthetic_sandbox' | 'real_csv';

export interface EfaFactorVarianceRow {
  factorIndex: number;
  initialEigenvalue: number;
  initialVariancePercent: number;
  initialCumulativePercent: number;
  rotatedSSLoadings?: number;
  rotatedVariancePercent?: number;
  rotatedCumulativePercent?: number;
}

export interface EfaRotatedItemRow {
  code: string;
  label: string;
  constructCode: string;
  communality: number;
  msa: number;
  loadings: number[]; // length = extractedFactorCount
  primaryFactor: number; // 1-based factor index
  primaryLoading: number;
  crossLoadingFlag: boolean;
}

export interface EfaAnalysisResult {
  scope: 'independent' | 'all';
  validN: number;
  itemCount: number;
  kmo: number;
  bartlettChiSquare: number;
  bartlettDf: number;
  bartlettPValue: number;
  extractedFactorCount: number;
  totalVarianceExplained: number;
  kmoPassed: boolean;
  bartlettPassed: boolean;
  variancePassed: boolean;
  eigenTable: EfaFactorVarianceRow[];
  rotatedMatrix: EfaRotatedItemRow[];
}

// ============================================================================
// 1. Mathematical & Probability Distribution Helpers (Student-t & F p-values)
// ============================================================================

function logGamma(z: number): number {
  const g = 7;
  const p = [
    0.99999999999980993, 676.5203681218851, -1259.1392167224028,
    771.32342877765313, -176.61502916214059, 12.507343278686905,
    -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7,
  ];
  if (z < 0.5) {
    return Math.log(Math.PI / Math.sin(Math.PI * z)) - logGamma(1 - z);
  }
  const zm1 = z - 1;
  let x = p[0];
  for (let i = 1; i < g + 2; i += 1) {
    x += p[i] / (zm1 + i);
  }
  const t = zm1 + g + 0.5;
  return (
    0.5 * Math.log(2 * Math.PI) +
    (zm1 + 0.5) * Math.log(t) -
    t +
    Math.log(x)
  );
}

function betacf(a: number, b: number, x: number): number {
  const MAXIT = 200;
  const EPS = 3e-7;
  const FPMIN = 1e-30;
  const qab = a + b;
  const qap = a + 1;
  const qam = a - 1;
  let c = 1;
  let d = 1 - (qab * x) / qap;
  if (Math.abs(d) < FPMIN) d = FPMIN;
  d = 1 / d;
  let h = d;
  for (let m = 1; m <= MAXIT; m += 1) {
    const m2 = 2 * m;
    let aa = (m * (b - m) * x) / ((qam + m2) * (a + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < FPMIN) d = FPMIN;
    c = 1 + aa / c;
    if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d;
    h *= d * c;
    aa = (-(a + m) * (qab + m) * x) / ((a + m2) * (qap + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < FPMIN) d = FPMIN;
    c = 1 + aa / c;
    if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < EPS) break;
  }
  return h;
}

function regularizedIncompleteBeta(x: number, a: number, b: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const bt = Math.exp(
    logGamma(a + b) -
      logGamma(a) -
      logGamma(b) +
      a * Math.log(x) +
      b * Math.log(1 - x)
  );
  if (x < (a + 1) / (a + b + 2)) {
    return (bt * betacf(a, b, x)) / a;
  }
  return 1 - (bt * betacf(b, a, 1 - x)) / b;
}

export function studentTTwoTailedP(tStat: number, df: number): number {
  if (!Number.isFinite(tStat) || !Number.isFinite(df) || df <= 0) return 1;
  const t2 = tStat * tStat;
  const x = df / (df + t2);
  const p = regularizedIncompleteBeta(x, df / 2, 0.5);
  return Math.max(0, Math.min(1, p));
}

export function fDistUpperTailP(fStat: number, df1: number, df2: number): number {
  if (
    !Number.isFinite(fStat) ||
    fStat <= 0 ||
    !Number.isFinite(df1) ||
    !Number.isFinite(df2) ||
    df1 <= 0 ||
    df2 <= 0
  ) {
    return 1;
  }
  const x = df2 / (df2 + df1 * fStat);
  const p = regularizedIncompleteBeta(x, df2 / 2, df1 / 2);
  return Math.max(0, Math.min(1, p));
}

function regularizedGammaP(a: number, x: number): number {
  if (x <= 0 || a <= 0) return 0;
  const gln = logGamma(a);
  if (x < a + 1) {
    let ap = a;
    let sum = 1 / a;
    let del = sum;
    for (let n = 1; n <= 200; n += 1) {
      ap += 1;
      del *= x / ap;
      sum += del;
      if (Math.abs(del) < Math.abs(sum) * 3e-8) break;
    }
    return Math.min(1, Math.max(0, sum * Math.exp(-x + a * Math.log(x) - gln)));
  }

  let b = x + 1 - a;
  let c = 1 / 1e-30;
  let d = 1 / b;
  let h = d;
  for (let i = 1; i <= 200; i += 1) {
    const an = -i * (i - a);
    b += 2;
    d = an * d + b;
    if (Math.abs(d) < 1e-30) d = 1e-30;
    c = b + an / c;
    if (Math.abs(c) < 1e-30) c = 1e-30;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < 3e-8) break;
  }
  const q = Math.exp(-x + a * Math.log(x) - gln) * h;
  return Math.min(1, Math.max(0, 1 - q));
}

export function chiSquareUpperTailP(chiSq: number, df: number): number {
  if (!Number.isFinite(chiSq) || chiSq <= 0 || !Number.isFinite(df) || df <= 0) {
    return 1;
  }
  return Math.max(0, Math.min(1, 1 - regularizedGammaP(df / 2, chiSq / 2)));
}

function calcMean(arr: number[]): number {
  if (arr.length === 0) return 0;
  return arr.reduce((a, b) => a + b, 0) / arr.length;
}

function calcSampleVariance(arr: number[], meanVal?: number): number {
  if (arr.length < 2) return 0;
  const m = meanVal ?? calcMean(arr);
  let sumSq = 0;
  for (let i = 0; i < arr.length; i += 1) {
    const d = arr[i] - m;
    sumSq += d * d;
  }
  return sumSq / (arr.length - 1);
}

function calcSkewKurt(
  arr: number[],
  meanVal: number,
  sd: number
): { skewness: number; kurtosis: number } {
  const n = arr.length;
  if (n < 4 || sd === 0) return { skewness: 0, kurtosis: 0 };
  let m3 = 0;
  let m4 = 0;
  for (let i = 0; i < n; i += 1) {
    const z = (arr[i] - meanVal) / sd;
    m3 += z * z * z;
    m4 += z * z * z * z;
  }
  const skewness = (n / ((n - 1) * (n - 2))) * m3;
  const term1 = ((n * (n + 1)) / ((n - 1) * (n - 2) * (n - 3))) * m4;
  const term2 = (3 * (n - 1) * (n - 1)) / ((n - 2) * (n - 3));
  const kurtosis = term1 - term2;
  return { skewness, kurtosis };
}

function calcPearson(xs: number[], ys: number[]): { r: number; p: number; n: number } {
  const n = Math.min(xs.length, ys.length);
  if (n < 3) return { r: 0, p: 1, n };
  const mx = calcMean(xs);
  const my = calcMean(ys);
  let num = 0;
  let dx2 = 0;
  let dy2 = 0;
  for (let i = 0; i < n; i += 1) {
    const dx = xs[i] - mx;
    const dy = ys[i] - my;
    num += dx * dy;
    dx2 += dx * dx;
    dy2 += dy * dy;
  }
  const denom = Math.sqrt(dx2 * dy2);
  if (denom === 0) return { r: 0, p: 1, n };
  const r = Math.max(-1, Math.min(1, num / denom));
  if (Math.abs(r) >= 0.999999) return { r, p: 0, n };
  const t = r * Math.sqrt((n - 2) / (1 - r * r));
  const p = studentTTwoTailedP(t, n - 2);
  return { r, p, n };
}

/** Gauss-Jordan matrix inversion with partial pivoting */
function invertMatrix(mat: number[][]): number[][] | null {
  const n = mat.length;
  const aug: number[][] = mat.map((row, i) => [
    ...row,
    ...Array.from({ length: n }, (_, j) => (i === j ? 1 : 0)),
  ]);

  for (let col = 0; col < n; col += 1) {
    let pivotRow = col;
    let maxVal = Math.abs(aug[col][col]);
    for (let r = col + 1; r < n; r += 1) {
      if (Math.abs(aug[r][col]) > maxVal) {
        maxVal = Math.abs(aug[r][col]);
        pivotRow = r;
      }
    }
    if (maxVal < 1e-12) return null;
    if (pivotRow !== col) {
      const tmp = aug[col];
      aug[col] = aug[pivotRow];
      aug[pivotRow] = tmp;
    }
    const pivot = aug[col][col];
    for (let c = 0; c < 2 * n; c += 1) {
      aug[col][c] /= pivot;
    }
    for (let r = 0; r < n; r += 1) {
      if (r === col) continue;
      const factor = aug[r][col];
      for (let c = 0; c < 2 * n; c += 1) {
        aug[r][c] -= factor * aug[col][c];
      }
    }
  }
  return aug.map((row) => row.slice(n));
}

function fitOlsBasic(
  X: number[][], // n x k (without intercept)
  y: number[]
): {
  betas: number[]; // length k + 1 (index 0 = intercept)
  se: number[];
  rSquare: number;
  adjRSquare: number;
  stdError: number;
  ssReg: number;
  ssRes: number;
  ssTot: number;
  durbinWatson: number;
} | null {
  const n = y.length;
  const k = X[0]?.length || 0;
  if (n <= k + 2 || k === 0) return null;

  const p = k + 1;
  const design: number[][] = X.map((row) => [1, ...row]);

  // Compute XtX (p x p) and Xty (p)
  const XtX: number[][] = Array.from({ length: p }, () => Array(p).fill(0));
  const Xty: number[] = Array(p).fill(0);

  for (let i = 0; i < n; i += 1) {
    const row = design[i];
    const yi = y[i];
    for (let a = 0; a < p; a += 1) {
      Xty[a] += row[a] * yi;
      for (let b = 0; b < p; b += 1) {
        XtX[a][b] += row[a] * row[b];
      }
    }
  }

  const XtXInv = invertMatrix(XtX);
  if (!XtXInv) return null;

  const betas: number[] = Array(p).fill(0);
  for (let a = 0; a < p; a += 1) {
    let s = 0;
    for (let b = 0; b < p; b += 1) {
      s += XtXInv[a][b] * Xty[b];
    }
    betas[a] = s;
  }

  const yMean = calcMean(y);
  let ssTot = 0;
  let ssRes = 0;
  const residuals: number[] = [];
  for (let i = 0; i < n; i += 1) {
    let yHat = 0;
    for (let a = 0; a < p; a += 1) {
      yHat += design[i][a] * betas[a];
    }
    const res = y[i] - yHat;
    residuals.push(res);
    ssRes += res * res;
    const dy = y[i] - yMean;
    ssTot += dy * dy;
  }

  const ssReg = Math.max(0, ssTot - ssRes);
  const dfRes = n - p;
  const msRes = ssRes / dfRes;
  const stdError = Math.sqrt(Math.max(0, msRes));
  const rSquare = ssTot > 0 ? Math.max(0, Math.min(1, ssReg / ssTot)) : 0;
  const adjRSquare = 1 - ((1 - rSquare) * (n - 1)) / dfRes;

  const se = Array.from({ length: p }, (_, idx) =>
    Math.sqrt(Math.max(0, msRes * XtXInv[idx][idx]))
  );

  let dwNum = 0;
  for (let i = 1; i < residuals.length; i += 1) {
    const diff = residuals[i] - residuals[i - 1];
    dwNum += diff * diff;
  }
  const durbinWatson = ssRes > 0 ? dwNum / ssRes : 2.0;

  return {
    betas,
    se,
    rSquare,
    adjRSquare,
    stdError,
    ssReg,
    ssRes,
    ssTot,
    durbinWatson,
  };
}

// ============================================================================
// 2. Full SPSS-Grade Statistical Analysis Pipeline
// ============================================================================

export function runFullSurveyAnalysis(project: SurveyProject): FullStatsAnalysis {
  const allItemCodes = project.constructs.flatMap((c) =>
    c.items.map((it) => it.code)
  );
  const totalRows = project.rows.length;

  let missingRowsCount = 0;
  const straightLinerIds: string[] = [];
  const validRows: SurveyResponseRow[] = [];

  for (const row of project.rows) {
    const vals: number[] = [];
    let hasMissing = false;
    for (const code of allItemCodes) {
      const v = row.values[code];
      if (typeof v !== 'number' || !Number.isFinite(v)) {
        hasMissing = true;
      } else {
        vals.push(v);
      }
    }
    if (hasMissing) {
      missingRowsCount += 1;
    } else {
      validRows.push(row);
      if (vals.length >= 6) {
        const first = vals[0];
        if (vals.every((x) => x === first)) {
          straightLinerIds.push(row.id);
        }
      }
    }
  }

  // 2.1 Demographic Frequencies
  const demographicStats: DemographicFreqResult[] = project.demographics.map(
    (dq) => {
      const counts = new Map<string, number>();
      dq.options.forEach((opt) => counts.set(opt, 0));
      let total = 0;
      for (const row of project.rows) {
        const val = (row.demographics[dq.code] || '').trim();
        if (!val) continue;
        counts.set(val, (counts.get(val) || 0) + 1);
        total += 1;
      }
      const buckets = Array.from(counts.entries()).map(([option, count]) => ({
        option,
        count,
        percent: total > 0 ? (count / total) * 100 : 0,
      }));
      return {
        code: dq.code,
        label: dq.label,
        total,
        buckets,
      };
    }
  );

  // 2.2 Item Descriptives
  const itemDescriptives: ItemDescriptiveStat[] = [];
  for (const c of project.constructs) {
    for (const item of c.items) {
      const vals = project.rows
        .map((r) => r.values[item.code])
        .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
      const mean = calcMean(vals);
      const sd = Math.sqrt(calcSampleVariance(vals, mean));
      const { skewness, kurtosis } = calcSkewKurt(vals, mean, sd);
      itemDescriptives.push({
        code: item.code,
        label: item.label,
        constructCode: c.code,
        n: vals.length,
        mean,
        sd,
        min: vals.length > 0 ? Math.min(...vals) : 0,
        max: vals.length > 0 ? Math.max(...vals) : 0,
        skewness,
        kurtosis,
      });
    }
  }

  // Compute composite construct scores per valid row
  const constructVectors: Record<string, number[]> = {};
  for (const c of project.constructs) {
    constructVectors[c.code] = validRows.map((row) => {
      const vals = c.items.map((it) => row.values[it.code] as number);
      return calcMean(vals);
    });
  }

  // 2.3 Construct Descriptives
  const constructDescriptives: ConstructDescriptiveStat[] =
    project.constructs.map((c) => {
      const vec = constructVectors[c.code] || [];
      const mean = calcMean(vec);
      const sd = Math.sqrt(calcSampleVariance(vec, mean));
      const { skewness, kurtosis } = calcSkewKurt(vec, mean, sd);
      return {
        code: c.code,
        name: c.name,
        role: c.role,
        n: vec.length,
        mean,
        sd,
        min: vec.length > 0 ? Math.min(...vec) : 0,
        max: vec.length > 0 ? Math.max(...vec) : 0,
        skewness,
        kurtosis,
      };
    });

  // 2.4 Cronbach's Alpha per Construct
  const computeCronbachAlpha = (cols: number[][]): number => {
    const k = cols.length;
    const n = cols[0]?.length || 0;
    if (k < 2 || n < 3) return 0;
    let sumItemVar = 0;
    for (let j = 0; j < k; j += 1) {
      sumItemVar += calcSampleVariance(cols[j]);
    }
    const totals = Array.from({ length: n }, (_, i) => {
      let s = 0;
      for (let j = 0; j < k; j += 1) s += cols[j][i];
      return s;
    });
    const totalVar = calcSampleVariance(totals);
    if (totalVar <= 0) return 0;
    return (k / (k - 1)) * (1 - sumItemVar / totalVar);
  };

  const cronbachResults: CronbachConstructResult[] = project.constructs.map(
    (c) => {
      const cols = c.items.map((it) =>
        validRows.map((r) => r.values[it.code] as number)
      );
      const alpha = computeCronbachAlpha(cols);
      const items: CronbachItemRow[] = c.items.map((it, idx) => {
        const col = cols[idx] || [];
        const mean = calcMean(col);
        const sd = Math.sqrt(calcSampleVariance(col, mean));
        const otherCols = cols.filter((_, j) => j !== idx);
        const restSums = validRows.map((_, rowIdx) =>
          otherCols.reduce((acc, oc) => acc + oc[rowIdx], 0)
        );
        const citc =
          otherCols.length > 0 ? calcPearson(col, restSums).r : 0;
        const alphaIfDeleted =
          otherCols.length >= 2 ? computeCronbachAlpha(otherCols) : 0;
        return {
          code: it.code,
          label: it.label,
          mean,
          sd,
          correctedItemTotal: citc,
          alphaIfDeleted,
          flagged: citc < 0.3,
        };
      });
      return {
        code: c.code,
        name: c.name,
        role: c.role,
        itemCount: c.items.length,
        alpha,
        passed: alpha >= 0.6 && items.every((i) => !i.flagged),
        items,
      };
    }
  );

  // 2.5 Pearson Correlation Matrix
  let correlationMatrix: CorrelationMatrixResult | null = null;
  if (validRows.length >= 4 && project.constructs.length >= 2) {
    const constructCodes = project.constructs.map((c) => c.code);
    const constructNames: Record<string, string> = {};
    project.constructs.forEach((c) => {
      constructNames[c.code] = c.name;
    });
    const matrix: Record<string, Record<string, CorrelationCell>> = {};
    for (const cA of constructCodes) {
      matrix[cA] = {};
      for (const cB of constructCodes) {
        if (cA === cB) {
          matrix[cA][cB] = { r: 1, p: 0, n: validRows.length, stars: '' };
        } else {
          const { r, p, n } = calcPearson(
            constructVectors[cA],
            constructVectors[cB]
          );
          const stars: '' | '*' | '**' =
            p < 0.01 ? '**' : p < 0.05 ? '*' : '';
          matrix[cA][cB] = { r, p, n, stars };
        }
      }
    }
    correlationMatrix = { constructCodes, constructNames, matrix };
  }

  // 2.6 Multiple Linear Regression (OLS)
  let regression: RegressionResult | null = null;
  const depConstruct = project.constructs.find((c) => c.role === 'dependent');
  const indConstructs = project.constructs.filter(
    (c) => c.role === 'independent'
  );
  if (
    depConstruct &&
    indConstructs.length >= 1 &&
    validRows.length >= indConstructs.length + 5
  ) {
    const y = constructVectors[depConstruct.code];
    const X = validRows.map((_, rowIdx) =>
      indConstructs.map((ic) => constructVectors[ic.code][rowIdx])
    );
    const fit = fitOlsBasic(X, y);
    if (fit) {
      const n = y.length;
      const k = indConstructs.length;
      const dfReg = k;
      const dfRes = n - k - 1;
      const msReg = fit.ssReg / dfReg;
      const msRes = fit.ssRes / dfRes;
      const fStat = msRes > 0 ? msReg / msRes : 0;
      const fP = fDistUpperTailP(fStat, dfReg, dfRes);

      const ySd = Math.sqrt(calcSampleVariance(y));
      const coefficients: RegressionCoefficientRow[] = indConstructs.map(
        (ic, j) => {
          const b = fit.betas[j + 1];
          const se = fit.se[j + 1];
          const t = se > 0 ? b / se : 0;
          const p = studentTTwoTailedP(t, dfRes);
          const xVec = constructVectors[ic.code];
          const xSd = Math.sqrt(calcSampleVariance(xVec));
          const beta = ySd > 0 ? b * (xSd / ySd) : 0;

          // Compute VIF = 1 / (1 - R_j^2)
          let vif = 1;
          if (indConstructs.length >= 2) {
            const otherX = validRows.map((_, rowIdx) =>
              indConstructs
                .filter((_, idx) => idx !== j)
                .map((oc) => constructVectors[oc.code][rowIdx])
            );
            const auxFit = fitOlsBasic(otherX, xVec);
            if (auxFit && auxFit.rSquare < 0.9999) {
              vif = 1 / (1 - auxFit.rSquare);
            } else if (auxFit) {
              vif = 999;
            }
          }

          return {
            code: ic.code,
            name: ic.name,
            b,
            se,
            beta,
            t,
            p,
            vif,
            supported: p < 0.05 && b > 0,
          };
        }
      );

      const intB = fit.betas[0];
      const intSe = fit.se[0];
      const intT = intSe > 0 ? intB / intSe : 0;
      const intP = studentTTwoTailedP(intT, dfRes);

      regression = {
        dependentCode: depConstruct.code,
        dependentName: depConstruct.name,
        n,
        r: Math.sqrt(fit.rSquare),
        rSquare: fit.rSquare,
        adjRSquare: fit.adjRSquare,
        stdError: fit.stdError,
        durbinWatson: fit.durbinWatson,
        anova: {
          ssRegression: fit.ssReg,
          dfRegression: dfReg,
          msRegression: msReg,
          ssResidual: fit.ssRes,
          dfResidual: dfRes,
          msResidual: msRes,
          ssTotal: fit.ssTot,
          dfTotal: n - 1,
          fStat,
          pValue: fP,
        },
        intercept: { b: intB, se: intSe, t: intT, p: intP },
        coefficients,
      };
    }
  }

  // 2.7 Group Difference Tests (T-Test / One-Way ANOVA on Dependent Construct)
  const groupDifferences: GroupDifferenceResult[] = [];
  if (depConstruct && validRows.length >= 6) {
    const depVec = constructVectors[depConstruct.code];
    for (const dq of project.demographics) {
      const grouped = new Map<string, number[]>();
      validRows.forEach((row, idx) => {
        const g = (row.demographics[dq.code] || '').trim();
        if (!g) return;
        const arr = grouped.get(g) || [];
        arr.push(depVec[idx]);
        grouped.set(g, arr);
      });
      const validGroups = Array.from(grouped.entries()).filter(
        ([, arr]) => arr.length >= 2
      );
      if (validGroups.length < 2) continue;

      const groupSummaries = validGroups.map(([name, arr]) => {
        const m = calcMean(arr);
        const sd = Math.sqrt(calcSampleVariance(arr, m));
        return { name, n: arr.length, mean: m, sd };
      });

      if (validGroups.length === 2) {
        const g1 = validGroups[0][1];
        const g2 = validGroups[1][1];
        const m1 = calcMean(g1);
        const m2 = calcMean(g2);
        const v1 = calcSampleVariance(g1, m1);
        const v2 = calcSampleVariance(g2, m2);
        const df = g1.length + g2.length - 2;
        const pooledVar =
          ((g1.length - 1) * v1 + (g2.length - 1) * v2) / df;
        const se = Math.sqrt(pooledVar * (1 / g1.length + 1 / g2.length));
        const tVal = se > 0 ? (m1 - m2) / se : 0;
        const pVal = studentTTwoTailedP(tVal, df);
        groupDifferences.push({
          demographicCode: dq.code,
          demographicLabel: dq.label,
          dependentCode: depConstruct.code,
          testType: 't-test',
          groups: groupSummaries,
          statLabel: 't',
          statValue: tVal,
          dfLabel: String(df),
          pValue: pVal,
          significant: pVal < 0.05,
        });
      } else {
        const allVals = validGroups.flatMap(([, arr]) => arr);
        const grandMean = calcMean(allVals);
        let ssBetween = 0;
        let ssWithin = 0;
        for (const [, arr] of validGroups) {
          const gm = calcMean(arr);
          ssBetween += arr.length * (gm - grandMean) * (gm - grandMean);
          for (const v of arr) {
            ssWithin += (v - gm) * (v - gm);
          }
        }
        const df1 = validGroups.length - 1;
        const df2 = allVals.length - validGroups.length;
        const msBetween = ssBetween / df1;
        const msWithin = ssWithin / df2;
        const fVal = msWithin > 0 ? msBetween / msWithin : 0;
        const pVal = fDistUpperTailP(fVal, df1, df2);
        groupDifferences.push({
          demographicCode: dq.code,
          demographicLabel: dq.label,
          dependentCode: depConstruct.code,
          testType: 'anova',
          groups: groupSummaries,
          statLabel: 'F',
          statValue: fVal,
          dfLabel: `${df1}, ${df2}`,
          pValue: pVal,
          significant: pVal < 0.05,
        });
      }
    }
  }

  return {
    validN: validRows.length,
    totalRows,
    missingRowsCount,
    straightLinerIds,
    demographicStats,
    itemDescriptives,
    constructDescriptives,
    cronbachResults,
    correlationMatrix,
    regression,
    groupDifferences,
  };
}

// ============================================================================
// 2B. Exploratory Factor Analysis (EFA: KMO, Bartlett, Eigenvalue > 1 & Varimax)
// ============================================================================

function computeLogAbsDeterminant(mat: number[][]): number {
  const n = mat.length;
  const a = mat.map((row) => [...row]);
  let logDet = 0;

  for (let col = 0; col < n; col += 1) {
    let pivotRow = col;
    let maxVal = Math.abs(a[col][col]);
    for (let r = col + 1; r < n; r += 1) {
      if (Math.abs(a[r][col]) > maxVal) {
        maxVal = Math.abs(a[r][col]);
        pivotRow = r;
      }
    }
    if (maxVal < 1e-12) {
      return -27.631; // ln(1e-12) safeguard for near-collinear correlation matrix
    }
    if (pivotRow !== col) {
      const tmp = a[col];
      a[col] = a[pivotRow];
      a[pivotRow] = tmp;
    }
    const pivot = a[col][col];
    logDet += Math.log(Math.abs(pivot));
    for (let r = col + 1; r < n; r += 1) {
      const factor = a[r][col] / pivot;
      for (let c = col; c < n; c += 1) {
        a[r][c] -= factor * a[col][c];
      }
    }
  }
  return logDet;
}

function jacobiSymmetricEigen(
  symMat: number[][]
): { eigenvalues: number[]; eigenvectors: number[][] } {
  const n = symMat.length;
  const A = symMat.map((r) => [...r]);
  const V: number[][] = Array.from({ length: n }, (_, i) =>
    Array.from({ length: n }, (__, j) => (i === j ? 1 : 0))
  );

  const maxSweeps = 80;
  for (let sweep = 0; sweep < maxSweeps; sweep += 1) {
    let maxOffDiag = 0;
    for (let p = 0; p < n - 1; p += 1) {
      for (let q = p + 1; q < n; q += 1) {
        const absVal = Math.abs(A[p][q]);
        if (absVal > maxOffDiag) maxOffDiag = absVal;
      }
    }
    if (maxOffDiag < 1e-10) break;

    for (let p = 0; p < n - 1; p += 1) {
      for (let q = p + 1; q < n; q += 1) {
        const apq = A[p][q];
        if (Math.abs(apq) < 1e-12) continue;

        const app = A[p][p];
        const aqq = A[q][q];
        const tau = (aqq - app) / (2 * apq);
        const t =
          tau >= 0
            ? 1 / (tau + Math.sqrt(1 + tau * tau))
            : -1 / (-tau + Math.sqrt(1 + tau * tau));
        const c = 1 / Math.sqrt(1 + t * t);
        const s = t * c;

        A[p][p] = app - t * apq;
        A[q][q] = aqq + t * apq;
        A[p][q] = 0;
        A[q][p] = 0;

        for (let k = 0; k < n; k += 1) {
          if (k !== p && k !== q) {
            const akp = A[k][p];
            const akq = A[k][q];
            A[k][p] = c * akp - s * akq;
            A[p][k] = A[k][p];
            A[k][q] = s * akp + c * akq;
            A[q][k] = A[k][q];
          }
          const vkp = V[k][p];
          const vkq = V[k][q];
          V[k][p] = c * vkp - s * vkq;
          V[k][q] = s * vkp + c * vkq;
        }
      }
    }
  }

  const indices = Array.from({ length: n }, (_, i) => i).sort(
    (a, b) => A[b][b] - A[a][a]
  );
  const eigenvalues = indices.map((idx) => Math.max(0, A[idx][idx]));
  // eigenvectors[rowItem][factorIdx]
  const eigenvectors = Array.from({ length: n }, (_, r) =>
    indices.map((colIdx) => V[r][colIdx])
  );

  return { eigenvalues, eigenvectors };
}

function varimaxRotateWithKaiser(unrotated: number[][]): number[][] {
  const p = unrotated.length;
  const m = unrotated[0]?.length || 0;
  if (p === 0 || m <= 1) {
    return unrotated.map((row) => [...row]);
  }

  // 1. Kaiser row normalization by square root of communalities
  const h = unrotated.map((row) => {
    const sumSq = row.reduce((acc, v) => acc + v * v, 0);
    return Math.sqrt(Math.max(1e-12, sumSq));
  });

  const L = unrotated.map((row, i) => row.map((v) => v / h[i]));

  // 2. Iterative orthogonal planar rotations maximizing Varimax variance
  const maxIter = 60;
  for (let iter = 0; iter < maxIter; iter += 1) {
    let maxAngle = 0;
    for (let a = 0; a < m - 1; a += 1) {
      for (let b = a + 1; b < m; b += 1) {
        let sumU = 0;
        let sumV = 0;
        let sumC = 0;
        let sumD = 0;

        for (let i = 0; i < p; i += 1) {
          const x = L[i][a];
          const y = L[i][b];
          const u = x * x - y * y;
          const v = 2 * x * y;
          sumU += u;
          sumV += v;
          sumC += u * u - v * v;
          sumD += 2 * u * v;
        }

        const num = sumD - (2 * sumU * sumV) / p;
        const den = sumC - (sumU * sumU - sumV * sumV) / p;
        const phi = 0.25 * Math.atan2(num, den);
        if (Math.abs(phi) > maxAngle) {
          maxAngle = Math.abs(phi);
        }
        if (Math.abs(phi) < 1e-8) continue;

        const cosP = Math.cos(phi);
        const sinP = Math.sin(phi);
        for (let i = 0; i < p; i += 1) {
          const x = L[i][a];
          const y = L[i][b];
          L[i][a] = cosP * x + sinP * y;
          L[i][b] = -sinP * x + cosP * y;
        }
      }
    }
    if (maxAngle < 1e-7) break;
  }

  // 3. De-normalize rows & orient column signs positively (SPSS convention)
  const rotated = L.map((row, i) => row.map((v) => v * h[i]));
  for (let col = 0; col < m; col += 1) {
    let colSum = 0;
    for (let i = 0; i < p; i += 1) {
      colSum += rotated[i][col];
    }
    if (colSum < 0) {
      for (let i = 0; i < p; i += 1) {
        rotated[i][col] = -rotated[i][col];
      }
    }
  }

  // 4. Order rotated components by descending Rotated Sum of Squared Loadings
  const ssByCol = Array.from({ length: m }, (_, col) =>
    rotated.reduce((acc, row) => acc + row[col] * row[col], 0)
  );
  const colOrder = Array.from({ length: m }, (_, idx) => idx).sort(
    (a, b) => ssByCol[b] - ssByCol[a]
  );

  return rotated.map((row) => colOrder.map((cIdx) => row[cIdx]));
}

export function runExploratoryFactorAnalysis(
  project: SurveyProject,
  scope: 'independent' | 'all' = 'independent'
): EfaAnalysisResult | null {
  const targetConstructs =
    scope === 'independent'
      ? project.constructs.filter((c) => c.role === 'independent')
      : project.constructs;
  const effectiveConstructs =
    targetConstructs.length > 0 ? targetConstructs : project.constructs;

  const itemsMeta = effectiveConstructs.flatMap((c) =>
    c.items.map((it) => ({
      code: it.code,
      label: it.label,
      constructCode: c.code,
    }))
  );

  const p = itemsMeta.length;
  if (p < 2) return null;

  const allCodes = project.constructs.flatMap((c) =>
    c.items.map((it) => it.code)
  );
  const validRows = project.rows.filter((row) =>
    allCodes.every(
      (code) =>
        typeof row.values[code] === 'number' && Number.isFinite(row.values[code])
    )
  );
  const n = validRows.length;
  if (n < p + 2 || n < 6) return null;

  const cols: number[][] = itemsMeta.map((it) =>
    validRows.map((r) => r.values[it.code] as number)
  );

  // 1. Correlation matrix R (p x p)
  const R: number[][] = Array.from({ length: p }, () => Array(p).fill(0));
  for (let i = 0; i < p; i += 1) {
    R[i][i] = 1;
    for (let j = i + 1; j < p; j += 1) {
      const rVal = calcPearson(cols[i], cols[j]).r;
      R[i][j] = rVal;
      R[j][i] = rVal;
    }
  }

  // Regularized copy if R is near-singular so R^-1 and log|det(R)| stay numerically stable
  let RInv = invertMatrix(R);
  let workingR = R;
  if (!RInv) {
    workingR = R.map((row, i) =>
      row.map((val, j) => (i === j ? val + 1e-4 : val * 0.9999))
    );
    RInv = invertMatrix(workingR);
  }
  if (!RInv) return null;

  // 2. KMO & individual item MSA
  let sumR2Total = 0;
  let sumPartial2Total = 0;
  const msaByItem: number[] = Array(p).fill(0.5);

  for (let i = 0; i < p; i += 1) {
    let itemR2 = 0;
    let itemA2 = 0;
    for (let j = 0; j < p; j += 1) {
      if (i === j) continue;
      const r2 = R[i][j] * R[i][j];
      const denom = Math.sqrt(Math.max(1e-12, RInv[i][i] * RInv[j][j]));
      const aij = -RInv[i][j] / denom;
      const a2 = aij * aij;
      itemR2 += r2;
      itemA2 += a2;
      sumR2Total += r2;
      sumPartial2Total += a2;
    }
    msaByItem[i] =
      itemR2 + itemA2 > 0 ? Math.max(0, Math.min(1, itemR2 / (itemR2 + itemA2))) : 0.5;
  }

  const kmo =
    sumR2Total + sumPartial2Total > 0
      ? Math.max(0, Math.min(1, sumR2Total / (sumR2Total + sumPartial2Total)))
      : 0;

  // 3. Bartlett's Test of Sphericity
  const logDetR = computeLogAbsDeterminant(workingR);
  const bartlettChiSquare = Math.max(
    0,
    -(n - 1 - (2 * p + 5) / 6) * Math.min(0, logDetR)
  );
  const bartlettDf = (p * (p - 1)) / 2;
  const bartlettPValue = chiSquareUpperTailP(bartlettChiSquare, bartlettDf);

  // 4. PCA Extraction (Eigenvalue > 1.0 Kaiser Criterion) + Varimax Rotation
  const { eigenvalues, eigenvectors } = jacobiSymmetricEigen(R);
  let extractedCount = eigenvalues.filter((ev) => ev > 1.0).length;
  if (extractedCount < 1) extractedCount = 1;

  const unrotatedLoadings: number[][] = Array.from({ length: p }, (_, i) =>
    Array.from({ length: extractedCount }, (__, k) =>
      eigenvectors[i][k] * Math.sqrt(Math.max(0, eigenvalues[k]))
    )
  );

  const rotatedLoadings = varimaxRotateWithKaiser(unrotatedLoadings);

  const rotatedSS = Array.from({ length: extractedCount }, (_, k) =>
    rotatedLoadings.reduce((acc, row) => acc + row[k] * row[k], 0)
  );

  const eigenTable: EfaFactorVarianceRow[] = [];
  let initCum = 0;
  let rotCum = 0;

  for (let k = 0; k < p; k += 1) {
    const initVarPct = (eigenvalues[k] / p) * 100;
    initCum += initVarPct;

    if (k < extractedCount) {
      const rotVarPct = (rotatedSS[k] / p) * 100;
      rotCum += rotVarPct;
      eigenTable.push({
        factorIndex: k + 1,
        initialEigenvalue: eigenvalues[k],
        initialVariancePercent: initVarPct,
        initialCumulativePercent: initCum,
        rotatedSSLoadings: rotatedSS[k],
        rotatedVariancePercent: rotVarPct,
        rotatedCumulativePercent: rotCum,
      });
    } else {
      eigenTable.push({
        factorIndex: k + 1,
        initialEigenvalue: eigenvalues[k],
        initialVariancePercent: initVarPct,
        initialCumulativePercent: initCum,
      });
    }
  }

  const totalVarianceExplained =
    extractedCount > 0
      ? eigenTable[extractedCount - 1]?.rotatedCumulativePercent ??
        eigenTable[extractedCount - 1]?.initialCumulativePercent ??
        0
      : 0;

  const rotatedMatrixUnsorted: EfaRotatedItemRow[] = itemsMeta.map((meta, idx) => {
    const rowLoadings = rotatedLoadings[idx];
    const communality = rowLoadings.reduce((acc, v) => acc + v * v, 0);

    let bestFactor = 1;
    let bestAbs = -1;
    let secondBestAbs = -1;
    rowLoadings.forEach((val, fIdx) => {
      const absV = Math.abs(val);
      if (absV > bestAbs) {
        secondBestAbs = bestAbs;
        bestAbs = absV;
        bestFactor = fIdx + 1;
      } else if (absV > secondBestAbs) {
        secondBestAbs = absV;
      }
    });

    const crossLoadingFlag =
      extractedCount >= 2 &&
      secondBestAbs >= 0.35 &&
      bestAbs - secondBestAbs < 0.2;

    return {
      code: meta.code,
      label: meta.label,
      constructCode: meta.constructCode,
      communality,
      msa: msaByItem[idx],
      loadings: rowLoadings,
      primaryFactor: bestFactor,
      primaryLoading: rowLoadings[bestFactor - 1] ?? 0,
      crossLoadingFlag,
    };
  });

  // Sort rotated matrix cleanly by primary factor (1..m) and descending |loading| like SPSS
  const rotatedMatrix = [...rotatedMatrixUnsorted].sort((a, b) => {
    if (a.primaryFactor !== b.primaryFactor) {
      return a.primaryFactor - b.primaryFactor;
    }
    return Math.abs(b.primaryLoading) - Math.abs(a.primaryLoading);
  });

  return {
    scope,
    validN: n,
    itemCount: p,
    kmo,
    bartlettChiSquare,
    bartlettDf,
    bartlettPValue,
    extractedFactorCount: extractedCount,
    totalVarianceExplained,
    kmoPassed: kmo >= 0.5,
    bartlettPassed: bartlettPValue < 0.05,
    variancePassed: totalVarianceExplained >= 50,
    eigenTable,
    rotatedMatrix,
  };
}

// ============================================================================
// 3. Synthetic Correlated Survey Dataset Generator (Demo / Testing Sandbox)
// ============================================================================

function randomNormal(): number {
  let u = 0;
  let v = 0;
  while (u === 0) u = Math.random();
  while (v === 0) v = Math.random();
  return Math.sqrt(-2.0 * Math.log(u)) * Math.cos(2.0 * Math.PI * v);
}

function clampLikert(val: number, scale: 5 | 7): number {
  return Math.max(1, Math.min(scale, Math.round(val)));
}

export function generateSyntheticDataset(
  project: SurveyProject,
  sampleSize: number
): SurveyResponseRow[] {
  const n = Math.max(30, Math.min(1500, Math.round(sampleSize)));
  const scale = project.likertScale;
  const defaultCenter = scale === 7 ? 4.95 : 3.78;
  const targetAdjR2 = Math.max(
    0.35,
    Math.min(0.86, project.targetAdjRSquare ?? 0.66)
  );

  const indConstructs = project.constructs.filter(
    (c) => c.role === 'independent'
  );
  const depConstructs = project.constructs.filter(
    (c) => c.role === 'dependent'
  );

  // Goal-Seek structural weights & target means per independent construct
  const indSpecs = indConstructs.map((ic, idx) => {
    const supported = ic.targetSupported !== false;
    const defaultBeta = Math.max(0.14, 0.38 - idx * 0.06);
    const betaWeight = supported
      ? Math.max(0.1, Math.min(0.65, ic.targetBeta ?? defaultBeta))
      : 0.0;
    const meanCenter =
      ic.targetMean ??
      Math.max(
        scale === 7 ? 3.6 : 2.9,
        Math.min(
          scale === 7 ? 6.1 : 4.4,
          defaultCenter - idx * 0.07
        )
      );
    return {
      code: ic.code,
      supported,
      betaWeight,
      meanCenter,
    };
  });

  // Calibrate noise variance so discrete Likert OLS regression hits targetAdjR2 closely
  const sumBetaSq = indSpecs.reduce(
    (acc, s) => acc + (s.supported ? s.betaWeight * s.betaWeight : 0),
    0
  );
  const effectiveSignalVar = Math.max(0.08, sumBetaSq * 1.22);
  // Higher discrete rounding attenuation compensation (0.68 factor)
  const desiredLatentR2 = Math.min(0.93, Math.max(0.42, targetAdjR2 / 0.82));
  const residualNoiseSd = Math.sqrt(
    Math.max(
      0.04,
      (effectiveSignalVar * (1 - desiredLatentR2)) /
        Math.max(0.12, desiredLatentR2)
    )
  );

  const allItemCodes = project.constructs.flatMap((c) =>
    c.items.map((it) => it.code)
  );

  const rows: SurveyResponseRow[] = [];
  const baseTime = Date.now() - n * 60_000;

  for (let i = 0; i < n; i += 1) {
    const demographics: Record<string, string> = {};
    for (const dq of project.demographics) {
      if (dq.options.length === 0) continue;
      const r = Math.random();
      const idx = Math.min(
        dq.options.length - 1,
        Math.floor(Math.pow(r, 0.85) * dq.options.length)
      );
      demographics[dq.code] = dq.options[idx];
    }

    // Standard normal latent factors Z_k for each IV (mild shared factor ONLY among supported IVs so VIF stays low ~ 1.2 - 1.7)
    const latentZ: Record<string, number> = {};
    const latentScores: Record<string, number> = {};
    const sharedEnv = randomNormal() * 0.28;

    indSpecs.forEach((spec) => {
      const z = spec.supported
        ? sharedEnv * 0.45 + randomNormal() * 0.89
        : randomNormal(); // completely orthogonal for rejected hypothesis (Sig. > 0.05)
      latentZ[spec.code] = z;
      latentScores[spec.code] = spec.meanCenter + z * 0.76;
    });

    for (const dc of depConstructs) {
      const dcCenter = dc.targetMean ?? defaultCenter;
      let yZ = 0;
      indSpecs.forEach((spec) => {
        if (spec.supported) {
          yZ += spec.betaWeight * latentZ[spec.code];
        }
      });
      yZ += randomNormal() * residualNoiseSd;
      // Normalize yZ so dependent construct SD is realistic (~0.72 on Likert 5)
      const totalStd = Math.sqrt(effectiveSignalVar + residualNoiseSd * residualNoiseSd);
      const normalizedYz = totalStd > 0 ? yZ / totalStd : yZ;
      latentScores[dc.code] = dcCenter + normalizedYz * 0.76;
    }

    const values: Record<string, number | null> = {};
    for (const c of project.constructs) {
      const latent = latentScores[c.code] ?? defaultCenter;
      c.items.forEach((item, itemIdx) => {
        // High reliability item loading (Cronbach's Alpha ~ 0.78 - 0.90) with slight item offset so not all items are identical
        const itemOffset = (itemIdx - (c.items.length - 1) / 2) * 0.08;
        const score = latent + itemOffset + randomNormal() * 0.41;
        values[item.code] = clampLikert(score, scale);
      });
    }

    // Prevent accidental straight-liner row (all items having identical integer)
    if (allItemCodes.length >= 4) {
      const firstVal = values[allItemCodes[0]];
      const isFlat = allItemCodes.every((code) => values[code] === firstVal);
      if (isFlat && typeof firstVal === 'number') {
        const tweakCode = allItemCodes[allItemCodes.length - 1];
        values[tweakCode] = firstVal < scale ? firstVal + 1 : firstVal - 1;
      }
    }

    rows.push({
      id: `resp_${i + 1}_${Math.random().toString(36).slice(2, 6)}`,
      createdAt: new Date(baseTime + i * 60_000).toISOString(),
      demographics,
      values,
    });
  }

  return rows;
}

// ============================================================================
// 4. CSV Import / Export & APA Report Summary Builder
// ============================================================================

export function exportSurveyProjectToCsv(project: SurveyProject): string {
  const demoCodes = project.demographics.map((d) => d.code);
  const itemCodes = project.constructs.flatMap((c) =>
    c.items.map((it) => it.code)
  );
  const headers = ['RespondentID', ...demoCodes, ...itemCodes];
  const esc = (v: unknown) => {
    const s = v === null || v === undefined ? '' : String(v);
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [headers.map(esc).join(',')];
  project.rows.forEach((row, idx) => {
    const cols = [
      `R${String(idx + 1).padStart(3, '0')}`,
      ...demoCodes.map((c) => row.demographics[c] || ''),
      ...itemCodes.map((c) =>
        row.values[c] === null || row.values[c] === undefined
          ? ''
          : row.values[c]
      ),
    ];
    lines.push(cols.map(esc).join(','));
  });
  return '\uFEFF' + lines.join('\r\n');
}

export function parseCsvIntoSurveyRows(
  csvText: string,
  project: SurveyProject
): { rows: SurveyResponseRow[]; matchedColumns: number } {
  const cleanLines = csvText
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (cleanLines.length < 2) {
    throw new Error('File CSV cần có ít nhất 1 dòng tiêu đề và 1 dòng dữ liệu.');
  }

  const splitCsvLine = (line: string): string[] => {
    const out: string[] = [];
    let cur = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          cur += '"';
          i += 1;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === ',' && !inQuotes) {
        out.push(cur.trim());
        cur = '';
      } else {
        cur += ch;
      }
    }
    out.push(cur.trim());
    return out;
  };

  const headers = splitCsvLine(cleanLines[0]);
  const headerIndexMap = new Map<string, number>();
  headers.forEach((h, idx) => headerIndexMap.set(h.toLowerCase(), idx));

  const demoCodes = project.demographics.map((d) => d.code);
  const itemCodes = project.constructs.flatMap((c) =>
    c.items.map((it) => it.code)
  );
  let matchedColumns = 0;
  [...demoCodes, ...itemCodes].forEach((code) => {
    if (headerIndexMap.has(code.toLowerCase())) matchedColumns += 1;
  });

  const rows: SurveyResponseRow[] = [];
  for (let r = 1; r < cleanLines.length; r += 1) {
    const cells = splitCsvLine(cleanLines[r]);
    const demographics: Record<string, string> = {};
    for (const code of demoCodes) {
      const idx = headerIndexMap.get(code.toLowerCase());
      demographics[code] = idx !== undefined ? cells[idx] || '' : '';
    }
    const values: Record<string, number | null> = {};
    for (const code of itemCodes) {
      const idx = headerIndexMap.get(code.toLowerCase());
      if (idx === undefined) {
        values[code] = null;
      } else {
        const num = Number(cells[idx]);
        values[code] = Number.isFinite(num) ? num : null;
      }
    }
    rows.push({
      id: `csv_${Date.now()}_${r}`,
      createdAt: new Date().toISOString(),
      demographics,
      values,
    });
  }

  return { rows, matchedColumns };
}

export function fmtNum(val: number, digits = 3): string {
  if (!Number.isFinite(val)) return '-';
  return val.toFixed(digits);
}

export function fmtP(p: number): string {
  if (!Number.isFinite(p)) return '-';
  if (p < 0.001) return '< .001';
  return p.toFixed(3);
}

export function buildApaStatsReportText(
  project: SurveyProject,
  analysis: FullStatsAnalysis,
  options?: {
    efa?: EfaAnalysisResult | null;
    dataSourceKind?: DataLabSourceKind;
    orderCode?: string;
    csvFileName?: string;
  }
): string {
  const sourceBadge =
    options?.dataSourceKind === 'real_csv'
      ? `[DỮ LIỆU CSV THỰC TẾ${options.csvFileName ? `: ${options.csvFileName}` : ''}]`
      : '[DỮ LIỆU MÔ PHỎNG KIỂM THỬ]';
  const efa =
    options?.efa !== undefined
      ? options.efa
      : runExploratoryFactorAnalysis(project, 'independent');

  const lines: string[] = [
    `=== BÁO CÁO KẾT QUẢ PHÂN TÍCH DỮ LIỆU KHẢO SÁT (DATA LAB) ===`,
    `Nguồn dữ liệu: ${sourceBadge}${options?.orderCode ? ` | Mã đơn: #${options.orderCode}` : ''}`,
    `Tên khảo sát: ${project.title}`,
    `Thang đo Likert: ${project.likertScale} mức | Tổng phản hồi: ${analysis.totalRows} | Mẫu hợp lệ (N): ${analysis.validN}`,
    '',
    '1. THỐNG KÊ MÔ TẢ NHÂN KHẨU HỌC (DEMOGRAPHIC PROFILE):',
  ];

  for (const d of analysis.demographicStats) {
    lines.push(
      `- ${d.label} (n = ${d.total}): ` +
        d.buckets
          .map((b) => `${b.option}: ${b.count} (${b.percent.toFixed(1)}%)`)
          .join('; ')
    );
  }

  lines.push('', '2. ĐỘ TIN CẬY THANG ĐO (CRONBACH ALPHA) & ĐIỂM TRUNG BÌNH NHÂN TỐ:');
  for (const cr of analysis.cronbachResults) {
    const desc = analysis.constructDescriptives.find((d) => d.code === cr.code);
    lines.push(
      `- ${cr.code} (${cr.name}, ${cr.role === 'dependent' ? 'Biến phụ thuộc' : 'Biến độc lập'}): ` +
        `${cr.itemCount} biến quan sát | Cronbach's Alpha = ${fmtNum(cr.alpha)} (${
          cr.passed ? 'ĐẠT' : 'CẦN XEM LẠI'
        }) | Mean = ${fmtNum(desc?.mean || 0, 2)}, SD = ${fmtNum(desc?.sd || 0, 2)}`
    );
    for (const it of cr.items) {
      lines.push(
        `    * ${it.code}: Mean = ${fmtNum(it.mean, 2)}, SD = ${fmtNum(
          it.sd,
          2
        )}, Corrected Item-Total r = ${fmtNum(
          it.correctedItemTotal
        )}, Alpha if Deleted = ${fmtNum(it.alphaIfDeleted)}`
      );
    }
  }

  if (efa) {
    lines.push(
      '',
      `3. PHÂN TÍCH NHÂN TỐ KHÁM PHÁ EFA (PCA + XOAY VARIMAX, PHẠM VI: ${
        efa.scope === 'independent' ? 'BIẾN ĐỘC LẬP' : 'TOÀN BỘ BIẾN'
      }):`,
      `- Hệ số KMO = ${fmtNum(efa.kmo)} (${
        efa.kmoPassed ? 'Đạt chuẩn 0.50 <= KMO <= 1.00' : 'Chưa đạt < 0.50'
      }) | Kiểm định Bartlett: Chi-Square(${efa.bartlettDf}) = ${fmtNum(
        efa.bartlettChiSquare,
        2
      )}, Sig. = ${fmtP(efa.bartlettPValue)}`,
      `- Số nhân tố trích tại Eigenvalue > 1.0: ${
        efa.extractedFactorCount
      } nhân tố | Tổng phương sai trích (Total Variance Explained) = ${fmtNum(
        efa.totalVarianceExplained,
        2
      )}% (${efa.variancePassed ? 'Đạt >= 50%' : 'Dưới 50%'})`
    );
    for (const row of efa.eigenTable.slice(0, efa.extractedFactorCount)) {
      lines.push(
        `    * Nhân tố F${row.factorIndex}: Initial Eigenvalue = ${fmtNum(
          row.initialEigenvalue
        )} (${fmtNum(row.initialVariancePercent, 2)}%), Rotated SS Loadings = ${fmtNum(
          row.rotatedSSLoadings || 0
        )} (Tích lũy xoay: ${fmtNum(row.rotatedCumulativePercent || 0, 2)}%)`
      );
    }
    lines.push('- Ma trận xoay nhân tố (Rotated Component Matrix - Varimax):');
    for (const item of efa.rotatedMatrix) {
      const loadingCols = item.loadings
        .map((v, idx) => `F${idx + 1}=${Math.abs(v) >= 0.3 ? fmtNum(v) : '<.30'}`)
        .join(', ');
      lines.push(
        `    * ${item.code} (${item.constructCode}): Communality = ${fmtNum(
          item.communality
        )} | ${loadingCols} => Hội tụ vào F${item.primaryFactor} (${fmtNum(
          item.primaryLoading
        )})`
      );
    }
  }

  if (analysis.correlationMatrix) {
    lines.push('', '4. MA TRẬN TƯƠNG QUAN PEARSON (r, Sig.):');
    const codes = analysis.correlationMatrix.constructCodes;
    for (const cA of codes) {
      const rowPairs = codes
        .map((cB) => {
          const cell = analysis.correlationMatrix!.matrix[cA][cB];
          return `${cB}: r=${fmtNum(cell.r)}${cell.stars} (p=${fmtP(cell.p)})`;
        })
        .join(' | ');
      lines.push(`- ${cA}: ${rowPairs}`);
    }
  }

  if (analysis.regression) {
    const reg = analysis.regression;
    lines.push(
      '',
      `5. PHÂN TÍCH HỒI QUY TUYẾN TÍNH ĐA BIẾN (Biến phụ thuộc: ${reg.dependentCode} - ${reg.dependentName}, N = ${reg.n}):`,
      `- Model Summary: R = ${fmtNum(reg.r)}, R² = ${fmtNum(
        reg.rSquare
      )}, Adjusted R² = ${fmtNum(reg.adjRSquare)} (mô hình giải thích ${(
        reg.adjRSquare * 100
      ).toFixed(1)}% biến thiên), Std. Error = ${fmtNum(
        reg.stdError
      )}, Durbin-Watson = ${fmtNum(reg.durbinWatson, 2)}`,
      `- ANOVA: F(${reg.anova.dfRegression}, ${reg.anova.dfResidual}) = ${fmtNum(
        reg.anova.fStat,
        2
      )}, Sig. = ${fmtP(reg.anova.pValue)}`,
      `- Hệ số hồi quy (Coefficients):`
    );
    for (const coef of reg.coefficients) {
      lines.push(
        `    * ${coef.code} (${coef.name}): B = ${fmtNum(
          coef.b
        )}, SE = ${fmtNum(coef.se)}, Beta chuẩn hóa = ${fmtNum(
          coef.beta
        )}, t = ${fmtNum(coef.t, 2)}, Sig. = ${fmtP(coef.p)}, VIF = ${fmtNum(
          coef.vif,
          2
        )} => ${coef.supported ? 'CHẤP NHẬN GIẢ THUYẾT (p < 0.05)' : 'BÁC BỎ GIẢ THUYẾT'}`
      );
    }
  }

  if (analysis.groupDifferences.length > 0) {
    lines.push('', '6. KIỂM ĐỊNH KHÁC BIỆT THEO NHÂN KHẨU HỌC (T-TEST / ONE-WAY ANOVA):');
    for (const gd of analysis.groupDifferences) {
      lines.push(
        `- ${gd.demographicLabel} (${gd.testType.toUpperCase()}): ${gd.statLabel}(${
          gd.dfLabel
        }) = ${fmtNum(gd.statValue, 2)}, Sig. = ${fmtP(gd.pValue)} => ${
          gd.significant
            ? 'Có sự khác biệt có ý nghĩa thống kê (p < 0.05)'
            : 'Không có sự khác biệt có ý nghĩa thống kê (p >= 0.05)'
        }`
      );
    }
  }

  return lines.join('\n');
}

function escapeDocxText(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * Exports the complete SPSS/APA Statistical Analysis (including Cronbach's Alpha,
 * EFA KMO/Bartlett & Varimax Rotated Matrix, Pearson, and Regression) as a clean .docx file.
 */
export async function buildDataLabDocxBlob(
  project: SurveyProject,
  analysis: FullStatsAnalysis,
  options?: {
    efa?: EfaAnalysisResult | null;
    dataSourceKind?: DataLabSourceKind;
    orderCode?: string;
    csvFileName?: string;
  }
): Promise<Blob> {
  const reportText = buildApaStatsReportText(project, analysis, options);
  const lines = reportText.split(/\r?\n/);

  const pXml = lines
    .map((line) => {
      const trimmed = line.trim();
      if (!trimmed) {
        return '<w:p><w:pPr><w:spacing w:before="0" w:after="60"/></w:pPr></w:p>';
      }
      const isHeading =
        trimmed.startsWith('===') || /^\d+\.\s+[A-ZÀ-Ỹ]/.test(trimmed);
      const isSubBullet = trimmed.startsWith('*') || trimmed.startsWith('-');
      return `<w:p>
        <w:pPr>
          <w:spacing w:before="${isHeading ? 160 : 40}" w:after="60" w:line="276" w:lineRule="auto"/>
          ${isSubBullet ? '<w:ind w:left="360"/>' : ''}
        </w:pPr>
        <w:r>
          <w:rPr>
            <w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:cs="Times New Roman"/>
            ${isHeading ? '<w:b/><w:bCs/>' : ''}
            <w:sz w:val="${isHeading ? 26 : 24}"/>
            <w:szCs w:val="${isHeading ? 26 : 24}"/>
          </w:rPr>
          <w:t xml:space="preserve">${escapeDocxText(trimmed)}</w:t>
        </w:r>
      </w:p>`;
    })
    .join('\n');

  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    ${pXml}
    <w:sectPr>
      <w:pgSz w:w="11906" w:h="16838"/>
      <w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/>
    </w:sectPr>
  </w:body>
</w:document>`;

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`;

  const relsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;

  const zip = new JSZip();
  zip.file('[Content_Types].xml', contentTypesXml);
  zip.file('_rels/.rels', relsXml);
  zip.file('word/document.xml', documentXml);

  return zip.generateAsync({
    type: 'blob',
    mimeType:
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  });
}

// ============================================================================
// 5. Built-in Academic Research Templates
// ============================================================================

export function createDefaultSurveyProject(): SurveyProject {
  const project: SurveyProject = {
    id: `proj_${Date.now()}`,
    title: 'Các nhân tố ảnh hưởng đến Sự hài lòng và Ý định sử dụng dịch vụ số',
    description:
      'Mô hình 3 biến độc lập (CL, GC, DT) tác động lên biến phụ thuộc (HL) · chuẩn luận văn Kinh tế / Quản trị / Marketing.',
    likertScale: 5,
    demographics: [
      {
        id: 'dq_gender',
        code: 'GioiTinh',
        label: 'Giới tính',
        options: ['Nam', 'Nữ'],
      },
      {
        id: 'dq_age',
        code: 'DoTuoi',
        label: 'Độ tuổi',
        options: ['18-22 tuổi', '23-30 tuổi', '31-40 tuổi', 'Trên 40 tuổi'],
      },
      {
        id: 'dq_income',
        code: 'ThuNhap',
        label: 'Thu nhập / Chi tiêu tháng',
        options: ['Dưới 5 triệu', '5-10 triệu', '10-20 triệu', 'Trên 20 triệu'],
      },
    ],
    constructs: [
      {
        id: 'c_cl',
        code: 'CL',
        name: 'Chất lượng dịch vụ',
        role: 'independent',
        items: [
          { code: 'CL1', label: 'Giao diện dịch vụ dễ thao tác và rõ ràng' },
          { code: 'CL2', label: 'Tốc độ xử lý yêu cầu nhanh và ổn định' },
          { code: 'CL3', label: 'Thông tin cung cấp chính xác và đáng tin cậy' },
          { code: 'CL4', label: 'Đội ngũ hỗ trợ phản hồi kịp thời khi có sự cố' },
        ],
      },
      {
        id: 'c_gc',
        code: 'GC',
        name: 'Giá trị cảm nhận & Chi phí',
        role: 'independent',
        items: [
          { code: 'GC1', label: 'Mức chi phí hợp lý so với chất lượng nhận được' },
          { code: 'GC2', label: 'Chính sách giá minh bạch, không phát sinh ẩn' },
          { code: 'GC3', label: 'Chương trình ưu đãi hấp dẫn và thiết thực' },
        ],
      },
      {
        id: 'c_dt',
        code: 'DT',
        name: 'Niềm tin & Bảo mật',
        role: 'independent',
        items: [
          { code: 'DT1', label: 'Tôi yên tâm về khả năng bảo mật thông tin cá nhân' },
          { code: 'DT2', label: 'Thương hiệu có uy tín và cam kết rõ ràng' },
          { code: 'DT3', label: 'Quy trình thanh toán an toàn và minh bạch' },
        ],
      },
      {
        id: 'c_hl',
        code: 'HL',
        name: 'Sự hài lòng chung',
        role: 'dependent',
        items: [
          { code: 'HL1', label: 'Tôi hài lòng với trải nghiệm tổng thể khi sử dụng' },
          { code: 'HL2', label: 'Dịch vụ đáp ứng tốt kỳ vọng ban đầu của tôi' },
          { code: 'HL3', label: 'Tôi sẵn sàng giới thiệu dịch vụ cho bạn bè' },
        ],
      },
    ],
    rows: [],
    updatedAt: new Date().toISOString(),
  };

  project.rows = generateSyntheticDataset(project, 180);
  return project;
}
