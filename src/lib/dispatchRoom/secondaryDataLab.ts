import type {
  SecondaryAnalysisOptions,
  SecondaryAnalysisPlan,
  SecondaryDataBundle,
  SecondaryDataSource,
  SecondaryDescriptiveRow,
  SecondaryExclusionDecision,
  SecondaryExclusionRule,
  SecondaryGroupRow,
  SecondaryOlsResult,
  SecondaryReproductionResult,
  SecondaryStatistics,
  SecondaryVariableDefinition,
  SecondaryVariableType,
} from './types';

type Language = 'vi' | 'en';

interface ParsedTable {
  headers: string[];
  rows: string[][];
}

const IDENTIFIER_NAME = /^(?:id|stt|no|code|iso(?:\d+)?|country(?:_?code)?|nation|entity|firm(?:_?id)?|company(?:_?id)?|year|date|time|name|respondent(?:_?id)?)$/i;
const MISSING_CELL = /^(?:na|n\/a|null|none|nan|-|—|\.)$/i;

export function parseSecondaryNumber(raw: string): number | null {
  const s = (raw ?? '').trim();
  if (!s || MISSING_CELL.test(s)) return null;
  let cleaned = s.replace(/%$/, '').trim();
  if (/^[+-]?\d{1,3}(?:,\d{3})+(?:\.\d+)?$/.test(cleaned)) cleaned = cleaned.replace(/,/g, '');
  else if (/^[+-]?\d+,\d+$/.test(cleaned)) cleaned = cleaned.replace(',', '.');
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

function isMissingCell(raw: string | undefined): boolean {
  if (raw === undefined) return true;
  const s = raw.trim();
  return !s || MISSING_CELL.test(s);
}

/** RFC-4180 CSV/TSV parser with ',' / ';' / tab delimiter detection. */
export function parseDelimitedTable(csvText: string): ParsedTable {
  const cleaned = csvText.replace(/^\uFEFF/, '');
  const firstLineEnd = cleaned.search(/\r?\n/);
  const headerProbe = firstLineEnd >= 0 ? cleaned.slice(0, firstLineEnd) : cleaned;
  let comma = 0;
  let semi = 0;
  let tab = 0;
  let quoted = false;
  for (const ch of headerProbe) {
    if (ch === '"') quoted = !quoted;
    else if (!quoted) {
      if (ch === ',') comma += 1;
      else if (ch === ';') semi += 1;
      else if (ch === '\t') tab += 1;
    }
  }
  const delimiter = tab > comma && tab > semi ? '\t' : semi > comma ? ';' : ',';

  const matrix: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;
  for (let i = 0; i < cleaned.length; i += 1) {
    const ch = cleaned[i];
    if (inQuotes) {
      if (ch === '"') {
        if (cleaned[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(cell.trim());
      cell = '';
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && cleaned[i + 1] === '\n') i += 1;
      row.push(cell.trim());
      if (row.some((value) => value.length > 0)) matrix.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  row.push(cell.trim());
  if (row.some((value) => value.length > 0)) matrix.push(row);

  if (matrix.length < 2) {
    throw new Error('File CSV cần có ít nhất 1 dòng tiêu đề và 1 dòng dữ liệu.');
  }
  const seen = new Set<string>();
  const headers = matrix[0].map((header, i) => {
    const name = header.trim() || `column_${i + 1}`;
    const key = name.toLowerCase();
    if (seen.has(key)) throw new Error(`Tiêu đề cột bị trùng: "${name}".`);
    seen.add(key);
    return name;
  });
  const rows = matrix.slice(1).map((cells) => headers.map((_, i) => (cells[i] ?? '').trim()));
  return { headers, rows };
}

/** Deterministic, non-cryptographic fingerprint of the normalized CSV input. */
export function fingerprintCsv(csvText: string): string {
  const normalized = csvText.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const fnv = (text: string, seed: number): string => {
    let hash = seed >>> 0;
    for (let i = 0; i < text.length; i += 1) {
      hash ^= text.charCodeAt(i);
      hash = Math.imul(hash, 0x01000193) >>> 0;
    }
    return hash.toString(16).padStart(8, '0');
  };
  return fnv(normalized, 0x811c9dc5) + fnv(`${normalized}#secondary`, 0x9e3779b9);
}

function splitHeader(header: string): { label: string; unit?: string } {
  const match = header.match(/^(.*?)\s*[([（]([^)\]）]{1,16})[)\]）]\s*$/u);
  if (match && match[1].trim()) return { label: match[1].trim(), unit: match[2].trim() };
  return { label: header.trim() };
}

function headerIndex(headers: string[]): Map<string, number> {
  const map = new Map<string, number>();
  headers.forEach((header, i) => map.set(header.toLowerCase(), i));
  return map;
}

function resolveColumn(headers: string[], name: string): string {
  const index = headerIndex(headers);
  const found = index.get(name.trim().toLowerCase());
  if (found === undefined) throw new Error(`Không tìm thấy cột "${name}" trong CSV.`);
  return headers[found];
}

function inferDictionary(
  table: ParsedTable,
  overrides: NonNullable<SecondaryAnalysisOptions['variableOverrides']>
): SecondaryVariableDefinition[] {
  const overrideMap = new Map<string, Partial<SecondaryVariableDefinition>>();
  for (const override of overrides) {
    if (!override?.name) continue;
    overrideMap.set(override.name.trim().toLowerCase(), override);
  }
  const knownHeaders = new Set(table.headers.map((h) => h.toLowerCase()));
  for (const key of overrideMap.keys()) {
    if (!knownHeaders.has(key)) throw new Error(`Biến ghi đè "${key}" không có trong CSV.`);
  }
  return table.headers.map((name, col) => {
    const { label, unit } = splitHeader(name);
    const values = table.rows.map((row) => row[col]);
    const nonMissing = values.filter((value) => !isMissingCell(value));
    const numeric = nonMissing.filter((value) => parseSecondaryNumber(value) !== null).length;
    const isoDate = nonMissing.filter((value) => /^\d{4}-\d{2}-\d{2}/.test(value.trim())).length;
    const identifier = IDENTIFIER_NAME.test(name) || IDENTIFIER_NAME.test(label);
    let type: SecondaryVariableType = 'categorical';
    if (identifier) type = 'identifier';
    else if (nonMissing.length > 0 && numeric / nonMissing.length >= 0.8) type = 'numeric';
    else if (nonMissing.length > 0 && isoDate / nonMissing.length >= 0.8) type = 'date';
    const override = overrideMap.get(name.toLowerCase());
    const merged: SecondaryVariableDefinition = {
      name,
      label: override?.label?.trim() || label,
      type: override?.type ?? type,
      role: 'descriptive',
      ...(override?.unit ?? unit ? { unit: override?.unit ?? unit } : {}),
      ...(override?.description?.trim() ? { description: override.description.trim() } : {}),
    };
    return merged;
  });
}

function uniqueStrings(values: Array<string | undefined>): string[] {
  const out: string[] = [];
  for (const value of values) {
    if (value && !out.includes(value)) out.push(value);
  }
  return out;
}

function resolvePlan(
  table: ParsedTable,
  dictionary: SecondaryVariableDefinition[],
  requested: SecondaryAnalysisOptions['plan']
): { plan: SecondaryAnalysisPlan; explicitMethod: boolean } {
  const byName = new Map(dictionary.map((entry) => [entry.name, entry]));
  const nonIdentifierNumeric = dictionary.filter(
    (entry) => entry.type === 'numeric' && entry.role !== 'identifier' &&
      !IDENTIFIER_NAME.test(entry.name) && !IDENTIFIER_NAME.test(entry.label)
  );
  const autoOutcome = nonIdentifierNumeric[0]?.name;
  const autoPredictors = nonIdentifierNumeric.slice(1).map((entry) => entry.name);

  let outcome = autoOutcome;
  if (requested?.outcome !== undefined) {
    outcome = resolveColumn(table.headers, requested.outcome);
    if (byName.get(outcome)?.type !== 'numeric') {
      throw new Error(`Biến kết quả "${outcome}" phải là biến định lượng.`);
    }
  }
  let predictors = autoPredictors.filter((name) => name !== outcome);
  if (requested?.predictors !== undefined) {
    if (!Array.isArray(requested.predictors)) throw new Error('Danh sách biến dự báo phải là mảng.');
    predictors = uniqueStrings(requested.predictors.map((name) => resolveColumn(table.headers, name)))
      .filter((name) => name !== outcome);
    for (const name of predictors) {
      if (byName.get(name)?.type !== 'numeric') {
        throw new Error(`Biến dự báo "${name}" phải là biến định lượng.`);
      }
    }
  }
  if (predictors.includes(outcome ?? '')) predictors = predictors.filter((name) => name !== outcome);

  let group: string | undefined;
  if (requested?.group !== undefined) {
    group = resolveColumn(table.headers, requested.group);
  } else {
    const candidate = dictionary.find((entry) => {
      if (entry.type !== 'categorical' || IDENTIFIER_NAME.test(entry.name) || IDENTIFIER_NAME.test(entry.label)) return false;
      const idx = table.headers.indexOf(entry.name);
      const distinct = new Set(table.rows.map((row) => row[idx].trim()).filter((value) => !isMissingCell(value)));
      return distinct.size >= 2 && distinct.size <= 8;
    });
    group = candidate?.name;
  }
  if (group && (group === outcome || predictors.includes(group))) {
    throw new Error(`Biến nhóm "${group}" không thể đồng thời là biến kết quả hoặc dự báo.`);
  }

  const methodExplicit = Boolean(requested?.method);
  const method = requested?.method ?? (predictors.length
    ? 'ols'
    : group && outcome
      ? 'group_comparison'
      : 'descriptive');
  const allowed = new Set<SecondaryAnalysisPlan['method']>(['descriptive', 'correlation', 'group_comparison', 'ols']);
  if (!allowed.has(method)) throw new Error(`Phương pháp phân tích không hỗ trợ: ${String(method)}.`);

  if (method === 'ols' && (!outcome || predictors.length === 0)) {
    throw new Error('Phương pháp OLS cần biến kết quả và ít nhất một biến dự báo định lượng.');
  }
  if (method === 'correlation' && uniqueStrings([outcome, ...predictors]).length < 2) {
    throw new Error('Tương quan Pearson cần ít nhất 2 biến định lượng.');
  }
  if (method === 'group_comparison' && (!outcome || !group)) {
    throw new Error('So sánh nhóm cần biến kết quả định lượng và biến nhóm.');
  }

  return {
    plan: { outcome, predictors, ...(group ? { group } : {}), method },
    explicitMethod: methodExplicit,
  };
}

function applyRoles(
  dictionary: SecondaryVariableDefinition[],
  plan: SecondaryAnalysisPlan
): SecondaryVariableDefinition[] {
  return dictionary.map((entry) => {
    let role: SecondaryVariableDefinition['role'] = entry.role;
    if (entry.type === 'identifier') role = 'identifier';
    else if (entry.name === plan.outcome) role = 'outcome';
    else if (plan.predictors.includes(entry.name)) role = 'predictor';
    else if (entry.name === plan.group) role = 'group';
    else if (role === 'identifier') role = 'descriptive';
    return { ...entry, role };
  });
}

function describeRule(rule: SecondaryExclusionRule, language: Language): string {
  const column = rule.column ?? '';
  const value = Array.isArray(rule.value) ? rule.value.join(', ') : rule.value === undefined ? '' : String(rule.value);
  const ops: Record<SecondaryExclusionRule['op'], string> = language === 'en'
    ? {
        eq: 'equals', neq: 'does not equal', lt: 'is less than', lte: 'is less than or equal to',
        gt: 'is greater than', gte: 'is greater than or equal to', in: 'is one of',
        notIn: 'is not one of', missing: 'is missing', notMissing: 'is present',
      }
    : {
        eq: 'bằng', neq: 'khác', lt: 'nhỏ hơn', lte: 'nhỏ hơn hoặc bằng',
        gt: 'lớn hơn', gte: 'lớn hơn hoặc bằng', in: 'thuộc',
        notIn: 'không thuộc', missing: 'thiếu dữ liệu', notMissing: 'có dữ liệu',
      };
  const suffix = rule.op === 'missing' || rule.op === 'notMissing' ? '' : ` ${value}`;
  return `${column} ${ops[rule.op]}${suffix}`.trim();
}

function applyExclusionRules(
  table: ParsedTable,
  dictionary: SecondaryVariableDefinition[],
  rules: SecondaryExclusionRule[],
  plan: SecondaryAnalysisPlan,
  language: Language
): { rows: string[][]; decisions: SecondaryExclusionDecision[] } {
  const index = headerIndex(table.headers);
  const byName = new Map(dictionary.map((entry) => [entry.name, entry]));
  const seenIds = new Set<string>();
  let remaining = table.rows;
  const decisions: SecondaryExclusionDecision[] = [];

  for (const rule of rules) {
    const id = (rule.id ?? '').trim();
    if (!id) throw new Error('Quy tắc loại mẫu phải có mã (id).');
    if (seenIds.has(id)) throw new Error(`Mã quy tắc loại mẫu bị trùng: "${id}".`);
    seenIds.add(id);
    if (!rule.rationale?.trim()) throw new Error(`Quy tắc loại mẫu "${id}" phải nêu lý do.`);
    const column = rule.column ? resolveColumn(table.headers, rule.column) : undefined;
    if (rule.op !== 'missing' && rule.op !== 'notMissing') {
      if (!column) throw new Error(`Quy tắc loại mẫu "${id}" cần tên cột.`);
      if (rule.value === undefined) throw new Error(`Quy tắc loại mẫu "${id}" cần giá trị so sánh.`);
    }
    const colIdx = column ? index.get(column.toLowerCase())! : -1;
    const before = remaining.length;
    remaining = remaining.filter((row) => {
      if (rule.op === 'missing') return !isMissingCell(row[colIdx]);
      if (rule.op === 'notMissing') return isMissingCell(row[colIdx]);
      const cell = row[colIdx] ?? '';
      if (rule.op === 'lt' || rule.op === 'lte' || rule.op === 'gt' || rule.op === 'gte') {
        const actual = parseSecondaryNumber(cell);
        const target = typeof rule.value === 'number' ? rule.value : parseSecondaryNumber(String(rule.value));
        if (actual === null || target === null) {
          throw new Error(`Quy tắc loại mẫu "${id}" cần giá trị số ở cột "${column}".`);
        }
        if (rule.op === 'lt') return !(actual < target);
        if (rule.op === 'lte') return !(actual <= target);
        if (rule.op === 'gt') return !(actual > target);
        return !(actual >= target);
      }
      if (rule.op === 'in' || rule.op === 'notIn') {
        if (!Array.isArray(rule.value)) throw new Error(`Quy tắc loại mẫu "${id}" cần danh sách giá trị.`);
        const list = rule.value.map((value) => String(value).trim().toLowerCase());
        const included = list.includes(cell.trim().toLowerCase());
        return rule.op === 'in' ? !included : included;
      }
      const target = String(rule.value).trim().toLowerCase();
      const same = cell.trim().toLowerCase() === target;
      return rule.op === 'eq' ? !same : same;
    });
    if (remaining.length === 0) {
      throw new Error(`Quy tắc loại mẫu "${id}" đã loại toàn bộ ${before} dòng còn lại.`);
    }
    decisions.push({
      id,
      rule: describeRule(rule, language),
      rationale: rule.rationale.trim(),
      removedRows: before - remaining.length,
      remainingRows: remaining.length,
    });
  }

  // Listwise exclusion for missing/invalid analysis variables is always explicit in the log.
  const planned = uniqueStrings([plan.outcome, ...plan.predictors, plan.group]);
  const numericDescriptive = dictionary
    .filter((entry) => entry.type === 'numeric' && entry.role !== 'identifier' &&
      !IDENTIFIER_NAME.test(entry.name) && !IDENTIFIER_NAME.test(entry.label))
    .map((entry) => entry.name);
  const required = planned.length > 0
    ? planned
    : numericDescriptive.length > 0
      ? numericDescriptive
      : dictionary.filter((entry) => entry.type === 'numeric').map((entry) => entry.name);
  const requiredIndexed = required.map((name) => ({
    name,
    idx: index.get(name.toLowerCase())!,
    numeric: byName.get(name)?.type === 'numeric',
  }));
  const beforeAuto = remaining.length;
  remaining = remaining.filter((row) =>
    requiredIndexed.every(({ idx, numeric }) =>
      numeric ? parseSecondaryNumber(row[idx] ?? '') !== null : !isMissingCell(row[idx])
    )
  );
  if (remaining.length === 0 && beforeAuto > 0) {
    throw new Error('Loại danh sách các dòng thiếu giá trị ở biến phân tích đã loại toàn bộ quan sát.');
  }
  decisions.push({
    id: 'missing_analysis_variables',
    rule: language === 'en'
      ? `Listwise exclusion: missing or invalid values in analysis variables (${required.join(', ')})`
      : `Loại danh sách: thiếu hoặc không hợp lệ ở biến phân tích (${required.join(', ')})`,
    rationale: language === 'en'
      ? 'Missing values in analysis variables would make table samples inconsistent; excluded listwise and recorded before estimation.'
      : 'Thiếu giá trị ở biến phân tích sẽ làm lệch mẫu giữa các bảng; loại nhất quán theo danh sách và ghi lại trước khi ước lượng.',
    removedRows: beforeAuto - remaining.length,
    remainingRows: remaining.length,
  });
  if (remaining.length < 3) {
    throw new Error(`Quá ít quan sát hợp lệ sau khi loại mẫu (còn ${remaining.length}); cần ít nhất 3 dòng.`);
  }
  return { rows: remaining, decisions };
}

function mean(values: number[]): number {
  return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0;
}

function sampleSd(values: number[]): number {
  if (values.length < 2) return 0;
  const avg = mean(values);
  const variance = values.reduce((sum, value) => sum + (value - avg) ** 2, 0) / (values.length - 1);
  return Math.sqrt(Math.max(0, variance));
}

function median(values: number[]): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function descriptiveRow(entry: SecondaryVariableDefinition, values: number[], remainingRows: number): SecondaryDescriptiveRow {
  return {
    variable: entry.name,
    ...(entry.unit ? { unit: entry.unit } : {}),
    n: values.length,
    missing: remainingRows - values.length,
    mean: mean(values),
    sd: sampleSd(values),
    min: values.length ? Math.min(...values) : 0,
    median: median(values),
    max: values.length ? Math.max(...values) : 0,
  };
}

function pearson(a: number[], b: number[]): number | null {
  if (a.length < 3 || a.length !== b.length) return null;
  const ma = mean(a);
  const mb = mean(b);
  let num = 0;
  let da = 0;
  let db = 0;
  for (let i = 0; i < a.length; i += 1) {
    const x = a[i] - ma;
    const y = b[i] - mb;
    num += x * y;
    da += x * x;
    db += y * y;
  }
  if (da <= 0 || db <= 0) return null;
  return num / Math.sqrt(da * db);
}

function invertMatrix(matrix: number[][]): number[][] | null {
  const n = matrix.length;
  const aug = matrix.map((row, i) => [...row, ...Array.from({ length: n }, (_, j) => (i === j ? 1 : 0))]);
  for (let col = 0; col < n; col += 1) {
    let pivot = col;
    for (let r = col + 1; r < n; r += 1) {
      if (Math.abs(aug[r][col]) > Math.abs(aug[pivot][col])) pivot = r;
    }
    if (Math.abs(aug[pivot][col]) < 1e-11) return null;
    if (pivot !== col) [aug[col], aug[pivot]] = [aug[pivot], aug[col]];
    const div = aug[col][col];
    for (let j = 0; j < 2 * n; j += 1) aug[col][j] /= div;
    for (let r = 0; r < n; r += 1) {
      if (r === col) continue;
      const factor = aug[r][col];
      if (factor === 0) continue;
      for (let j = 0; j < 2 * n; j += 1) aug[r][j] -= factor * aug[col][j];
    }
  }
  return aug.map((row) => row.slice(n));
}

function logGamma(x: number): number {
  const cof = [
    76.18009172947146, -86.50532032941677, 24.01409824083091,
    -1.231739572450155, 0.1208650973866179e-2, -0.5395239384953e-5,
  ];
  let y = x;
  let tmp = x + 5.5;
  tmp -= (x + 0.5) * Math.log(tmp);
  let ser = 1.000000000190015;
  for (const c of cof) {
    y += 1;
    ser += c / y;
  }
  return -tmp + Math.log((2.5066282746310005 * ser) / x);
}

function betaContinuedFraction(a: number, b: number, x: number): number {
  const maxIterations = 200;
  const eps = 3e-14;
  const fpMin = 1e-300;
  const qab = a + b;
  const qap = a + 1;
  const qam = a - 1;
  let c = 1;
  let d = 1 - (qab * x) / qap;
  if (Math.abs(d) < fpMin) d = fpMin;
  d = 1 / d;
  let h = d;
  for (let m = 1; m <= maxIterations; m += 1) {
    const m2 = 2 * m;
    let aa = (m * (b - m) * x) / ((qam + m2) * (a + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < fpMin) d = fpMin;
    c = 1 + aa / c;
    if (Math.abs(c) < fpMin) c = fpMin;
    d = 1 / d;
    h *= d * c;
    aa = (-(a + m) * (qab + m) * x) / ((a + m2) * (qap + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < fpMin) d = fpMin;
    c = 1 + aa / c;
    if (Math.abs(c) < fpMin) c = fpMin;
    d = 1 / d;
    const delta = d * c;
    h *= delta;
    if (Math.abs(delta - 1) < eps) break;
  }
  return h;
}

function regularizedIncompleteBeta(a: number, b: number, x: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const bt = Math.exp(logGamma(a + b) - logGamma(a) - logGamma(b) + a * Math.log(x) + b * Math.log(1 - x));
  if (x < (a + 1) / (a + b + 2)) return (bt * betaContinuedFraction(a, b, x)) / a;
  return 1 - (bt * betaContinuedFraction(b, a, 1 - x)) / b;
}

function studentTTwoTailed(t: number, df: number): number {
  if (!Number.isFinite(t) || df <= 0) return 1;
  const x = df / (df + t * t);
  return Math.min(1, Math.max(0, regularizedIncompleteBeta(df / 2, 0.5, x)));
}

function computeOls(
  rows: string[][],
  index: Map<string, number>,
  outcome: string,
  predictors: string[],
  language: Language
): SecondaryOlsResult | null {
  const n = rows.length;
  const p = predictors.length + 1;
  if (n <= p) return null;
  const y = rows.map((row) => parseSecondaryNumber(row[index.get(outcome.toLowerCase())!])!);
  const xCols = predictors.map((name) => rows.map((row) => parseSecondaryNumber(row[index.get(name.toLowerCase())!])!));
  const design = rows.map((_, i) => [1, ...xCols.map((col) => col[i])]);
  const xtx = Array.from({ length: p }, (_, i) =>
    Array.from({ length: p }, (_, j) => design.reduce((sum, row) => sum + row[i] * row[j], 0))
  );
  const inverse = invertMatrix(xtx);
  if (!inverse) return null;
  const xty = Array.from({ length: p }, (_, j) => design.reduce((sum, row, i) => sum + row[j] * y[i], 0));
  const beta = inverse.map((row) => row.reduce((sum, value, j) => sum + value * xty[j], 0));
  const fitted = design.map((row) => row.reduce((sum, value, j) => sum + value * beta[j], 0));
  const residuals = y.map((value, i) => value - fitted[i]);
  const sse = residuals.reduce((sum, value) => sum + value * value, 0);
  const meanY = mean(y);
  const sst = y.reduce((sum, value) => sum + (value - meanY) ** 2, 0);
  const rSquare = sst > 0 ? 1 - sse / sst : 0;
  const adjRSquare = n > p ? 1 - ((1 - rSquare) * (n - 1)) / (n - p) : rSquare;
  const mse = sse / (n - p);
  const sdY = sampleSd(y);
  const constantTerm = language === 'en' ? '(Constant)' : '(Hằng số)';
  const terms = [
    {
      term: constantTerm,
      b: beta[0],
      se: Math.sqrt(Math.max(0, inverse[0][0] * mse)),
      t: 0,
      p: 1,
    },
    ...predictors.map((name, j) => {
      const col = j + 1;
      const b = beta[col];
      const se = Math.sqrt(Math.max(0, inverse[col][col] * mse));
      const sdX = sampleSd(xCols[j]);
      return {
        term: name,
        b,
        se,
        t: 0,
        p: 1,
        ...(sdY > 0 ? { beta: (b * sdX) / sdY } : {}),
      };
    }),
  ];
  for (const term of terms) {
    if (term.se > 1e-12) {
      term.t = term.b / term.se;
      term.p = studentTTwoTailed(term.t, n - p);
    } else {
      term.t = 0;
      term.p = Math.abs(term.b) > 1e-12 ? 0 : 1;
    }
  }
  return { outcome, n, rSquare, adjRSquare, terms };
}

function fmt(value: number, digits: number): string {
  if (!Number.isFinite(value)) return '—';
  const fixed = value.toFixed(digits);
  return /^-0(?:\.0+)?$/.test(fixed) ? fixed.replace('-', '') : fixed;
}

function fmtP(value: number): string {
  if (!Number.isFinite(value)) return '—';
  return value < 0.001 ? '< .001' : value.toFixed(3);
}

function mdCell(value: string): string {
  return value.replace(/\|/g, '\\|').replace(/\s+/g, ' ').trim() || '—';
}

function sourceNote(source: SecondaryDataSource, language: Language): string {
  return language === 'en'
    ? `> Data source: ${source.description}${source.citation ? ` Citation: ${source.citation}` : ''}`
    : `> Nguồn dữ liệu: ${source.description}${source.citation ? ` Trích dẫn: ${source.citation}` : ''}`;
}

function buildTables(input: {
  language: Language;
  source: SecondaryDataSource;
  dictionary: SecondaryVariableDefinition[];
  decisions: SecondaryExclusionDecision[];
  statistics: SecondaryStatistics;
  plan: SecondaryAnalysisPlan;
  fingerprint: string;
}): string {
  const { language, source, dictionary, decisions, statistics, plan, fingerprint } = input;
  const en = language === 'en';
  const typeLabels: Record<SecondaryVariableDefinition['type'], string> = en
    ? { numeric: 'Numeric', categorical: 'Categorical', date: 'Date', identifier: 'Identifier' }
    : { numeric: 'Định lượng', categorical: 'Phân loại', date: 'Ngày', identifier: 'Định danh' };
  const roleLabels: Record<SecondaryVariableDefinition['role'], string> = en
    ? { outcome: 'Outcome', predictor: 'Predictor', group: 'Group', identifier: 'Identifier', descriptive: 'Descriptive' }
    : { outcome: 'Kết quả', predictor: 'Dự báo', group: 'Nhóm', identifier: 'Định danh', descriptive: 'Mô tả' };
  const blocks: string[] = [sourceNote(source, language)];

  blocks.push(
    [
      en ? '### Table S1: Variable Dictionary' : '### Bảng S1: Từ điển biến',
      en
        ? '| Variable | Label | Type | Unit | Role | Description |'
        : '| Biến | Nhãn | Loại | Đơn vị | Vai trò | Mô tả |',
      '|---|---|---|---|---|---|',
      ...dictionary.map((entry) => `| ${mdCell(entry.name)} | ${mdCell(entry.label)} | ${typeLabels[entry.type]} | ${mdCell(entry.unit ?? '—')} | ${roleLabels[entry.role]} | ${mdCell(entry.description ?? '—')} |`),
    ].join('\n')
  );

  blocks.push(
    [
      en ? '### Table S2: Sample Exclusion Decisions' : '### Bảng S2: Quyết định loại mẫu',
      en
        ? '| ID | Rule | Rationale | Rows removed | Rows remaining |'
        : '| Mã | Quy tắc | Lý do | Số dòng loại | Số dòng còn lại |',
      '|---|---|---|---:|---:|',
      ...decisions.map((decision) =>
        `| ${mdCell(decision.id)} | ${mdCell(decision.rule)} | ${mdCell(decision.rationale)} | ${decision.removedRows} | ${decision.remainingRows} |`
      ),
      '',
      en
        ? `*Sample flow:* ${statistics.inputRows} input rows → ${statistics.analysedRows} analysed rows.`
        : `*Dòng mẫu:* ${statistics.inputRows} dòng đầu vào → ${statistics.analysedRows} dòng phân tích.`,
    ].join('\n')
  );

  if (statistics.descriptives.length) {
    blocks.push(
      [
        en ? '### Table S3: Descriptive Statistics' : '### Bảng S3: Thống kê mô tả',
        en
          ? '| Variable | Unit | Valid N | Missing | Mean | SD | Min | Median | Max |'
          : '| Biến | Đơn vị | N hợp lệ | Thiếu | Trung bình | Độ lệch chuẩn | Nhỏ nhất | Trung vị | Lớn nhất |',
        '|---|---|---:|---:|---:|---:|---:|---:|---:|',
        ...statistics.descriptives.map((row) =>
          `| ${mdCell(row.variable)} | ${mdCell(row.unit ?? '—')} | ${row.n} | ${row.missing} | ${fmt(row.mean, 2)} | ${fmt(row.sd, 2)} | ${fmt(row.min, 2)} | ${fmt(row.median, 2)} | ${fmt(row.max, 2)} |`
        ),
      ].join('\n')
    );
  }

  if (statistics.correlations.length) {
    blocks.push(
      [
        en ? '### Table S4: Pearson Correlations' : '### Bảng S4: Tương quan Pearson',
        en ? '| Variable A | Variable B | N | r |' : '| Biến A | Biến B | N | r |',
        '|---|---|---:|---:|',
        ...statistics.correlations.map((row) =>
          `| ${mdCell(row.a)} | ${mdCell(row.b)} | ${row.n} | ${fmt(row.r, 3)} |`
        ),
      ].join('\n')
    );
  }

  if (statistics.groupComparison) {
    const group = statistics.groupComparison;
    blocks.push(
      [
        en
          ? `### Table S5: Group Comparison — ${group.outcome} by ${group.group}`
          : `### Bảng S5: So sánh nhóm — ${group.outcome} theo ${group.group}`,
        en ? '| Group | N | Mean | SD |' : '| Nhóm | N | Trung bình | Độ lệch chuẩn |',
        '|---|---:|---:|---:|',
        ...group.rows.map((row) =>
          `| ${mdCell(row.group)} | ${row.n} | ${fmt(row.mean, 2)} | ${fmt(row.sd, 2)} |`
        ),
      ].join('\n')
    );
  }

  if (statistics.regression) {
    const reg = statistics.regression;
    blocks.push(
      [
        en
          ? `### Table S6: OLS Regression — Dependent Variable: ${reg.outcome}`
          : `### Bảng S6: Hồi quy OLS — Biến phụ thuộc: ${reg.outcome}`,
        en
          ? '| Term | B | Std. Error | t | p | Standardized Beta |'
          : '| Hạng | B | Sai số chuẩn | t | p | Beta chuẩn hóa |',
        '|---|---:|---:|---:|---:|---:|',
        ...reg.terms.map((term) =>
          `| ${mdCell(term.term)} | ${fmt(term.b, 3)} | ${fmt(term.se, 3)} | ${fmt(term.t, 2)} | ${fmtP(term.p)} | ${term.beta === undefined ? '—' : fmt(term.beta, 3)} |`
        ),
        '',
        en
          ? `*Model:* N = ${reg.n}, R² = ${fmt(reg.rSquare, 3)}, Adjusted R² = ${fmt(reg.adjRSquare, 3)}.`
          : `*Mô hình:* N = ${reg.n}, R² = ${fmt(reg.rSquare, 3)}, Adjusted R² = ${fmt(reg.adjRSquare, 3)}.`,
      ].join('\n')
    );
  }

  blocks.push(
    en
      ? `### Reproducibility\n*Analysis plan:* ${plan.method}${plan.outcome ? `; outcome: ${plan.outcome}` : ''}${plan.predictors.length ? `; predictors: ${plan.predictors.join(', ')}` : ''}${plan.group ? `; group: ${plan.group}` : ''}.\n*CSV fingerprint:* \`${fingerprint}\`. Deterministic re-run from the same raw CSV, exclusion rules and analysis plan must reproduce every table within the published rounding tolerance.`
      : `### Tái lập\n*Kế hoạch phân tích:* ${plan.method}${plan.outcome ? `; biến kết quả: ${plan.outcome}` : ''}${plan.predictors.length ? `; biến dự báo: ${plan.predictors.join(', ')}` : ''}${plan.group ? `; biến nhóm: ${plan.group}` : ''}.\n*Dấu vân tay CSV:* \`${fingerprint}\`. Chạy lại tất định từ đúng CSV gốc, quy tắc loại mẫu và kế hoạch phân tích phải tái tạo mọi bảng trong sai số làm tròn đã công bố.`
  );
  return blocks.join('\n\n');
}

interface MarkdownTableBlock {
  heading: string;
  header: string[];
  rows: string[][];
}

function parseMarkdownTables(markdown: string): MarkdownTableBlock[] {
  const lines = markdown.split(/\r?\n/);
  const tables: MarkdownTableBlock[] = [];
  let heading = '';
  let i = 0;
  const splitCells = (line: string) => line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((cell) => cell.trim());
  while (i < lines.length) {
    const line = lines[i].trim();
    if (/^#{1,6}\s+/.test(line)) heading = line.replace(/^#{1,6}\s+/, '').trim();
    if (line.startsWith('|')) {
      const block: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('|')) {
        block.push(lines[i].trim());
        i += 1;
      }
      if (block.length >= 2 && /^\|?\s*:?-{2,}/.test(block[1])) {
        tables.push({ heading, header: splitCells(block[0]), rows: block.slice(2).map(splitCells) });
      }
      continue;
    }
    i += 1;
  }
  return tables;
}

const NUMERIC_CELL = /^[+-]?(?:\d+\.?\d*|\.\d+)$/;

function roundingTolerance(publishedCell: string): number {
  const dot = publishedCell.indexOf('.');
  if (dot < 0) return 1e-9;
  return 0.5 * 10 ** -(publishedCell.length - dot - 1) + 1e-9;
}

export function comparePublishedSecondaryTables(
  publishedMarkdown: string,
  recomputedMarkdown: string
): SecondaryReproductionResult {
  const en = /^###\s+Table\s+S\d/m.test(publishedMarkdown);
  const toleranceNote = en
    ? 'Rounding tolerance: half a unit in the last published decimal place; integers must match exactly.'
    : 'Sai số làm tròn: nửa đơn vị ở chữ số thập phân cuối cùng đã công bố; số nguyên phải khớp chính xác.';
  const published = parseMarkdownTables(publishedMarkdown);
  const recomputed = parseMarkdownTables(recomputedMarkdown);
  const mismatches: string[] = [];
  let checkedValues = 0;
  if (!published.length) {
    return {
      matched: false,
      checkedValues: 0,
      mismatches: [en ? 'No published tables found to verify.' : 'Không tìm thấy bảng đã công bố để đối chiếu.'],
      toleranceNote,
    };
  }
  const byHeading = new Map(recomputed.map((table) => [table.heading, table]));
  for (const table of published) {
    const target = byHeading.get(table.heading);
    if (!target) {
      mismatches.push(en ? `Missing recomputed table: ${table.heading}` : `Thiếu bảng tái tạo: ${table.heading}`);
      continue;
    }
    if (table.header.join('|') !== target.header.join('|')) {
      mismatches.push(en ? `Header differs in ${table.heading}` : `Tiêu đề cột khác ở ${table.heading}`);
      continue;
    }
    if (table.rows.length !== target.rows.length) {
      mismatches.push(en ? `Row count differs in ${table.heading}` : `Số dòng khác ở ${table.heading}`);
      continue;
    }
    for (let r = 0; r < table.rows.length; r += 1) {
      const row = table.rows[r];
      const other = target.rows[r];
      if (row.length !== other.length) {
        mismatches.push(en ? `Column count differs in ${table.heading} row ${r + 1}` : `Số cột khác ở ${table.heading} dòng ${r + 1}`);
        continue;
      }
      for (let c = 0; c < row.length; c += 1) {
        checkedValues += 1;
        const publishedCell = row[c];
        const recomputedCell = other[c];
        const publishedNumeric = NUMERIC_CELL.test(publishedCell);
        const recomputedNumeric = NUMERIC_CELL.test(recomputedCell);
        if (publishedNumeric && recomputedNumeric) {
          const tolerance = roundingTolerance(publishedCell);
          if (Math.abs(Number(publishedCell) - Number(recomputedCell)) > tolerance) {
            mismatches.push(
              `${table.heading} r${r + 1}c${c + 1}: ${en ? 'published' : 'công bố'} ${publishedCell} ≠ ${en ? 'recomputed' : 'tái tạo'} ${recomputedCell}`
            );
          }
        } else if (publishedCell !== recomputedCell) {
          mismatches.push(`${table.heading} r${r + 1}c${c + 1}: ${publishedCell} ≠ ${recomputedCell}`);
        }
      }
    }
  }
  return {
    matched: mismatches.length === 0,
    checkedValues,
    mismatches: mismatches.slice(0, 12),
    toleranceNote,
  };
}

function executeSecondaryPlan(input: {
  table: ParsedTable;
  dictionary: SecondaryVariableDefinition[];
  plan: SecondaryAnalysisPlan;
  exclusionRules: SecondaryExclusionRule[];
  source: SecondaryDataSource;
  language: Language;
  explicitMethod: boolean;
  fingerprint: string;
}): {
  plan: SecondaryAnalysisPlan;
  exclusions: SecondaryExclusionDecision[];
  statistics: SecondaryStatistics;
  markdownTablesBlock: string;
  apaReportText: string;
  reproduction: SecondaryReproductionResult;
} {
  const { table, dictionary, source, language, fingerprint } = input;
  let plan = { ...input.plan };
  const filtered = applyExclusionRules(table, dictionary, input.exclusionRules, plan, language);
  const rows = filtered.rows;
  const index = headerIndex(table.headers);
  const byName = new Map(dictionary.map((entry) => [entry.name, entry]));
  const numericColumn = (name: string) => rows.map((row) => parseSecondaryNumber(row[index.get(name.toLowerCase())!])).filter((v): v is number => v !== null);

  const analysisVars = uniqueStrings([plan.outcome, ...plan.predictors]);
  if (plan.method === 'ols' && rows.length <= plan.predictors.length + 1) {
    if (input.explicitMethod) {
      throw new Error(`Cần nhiều hơn ${plan.predictors.length + 1} quan sát hợp lệ để ước lượng OLS; hiện còn ${rows.length}.`);
    }
    plan = { ...plan, method: analysisVars.length >= 2 ? 'correlation' : 'descriptive' };
  }

  const descriptiveVars = analysisVars.length > 0
    ? analysisVars
    : dictionary
        .filter((entry) => entry.type === 'numeric' && entry.role !== 'identifier' &&
          !IDENTIFIER_NAME.test(entry.name) && !IDENTIFIER_NAME.test(entry.label))
        .map((entry) => entry.name);
  const descriptiveSource = descriptiveVars.length > 0
    ? descriptiveVars
    : dictionary.filter((entry) => entry.type === 'numeric').map((entry) => entry.name);
  if (descriptiveSource.length === 0) {
    throw new Error('CSV thứ cấp cần ít nhất một biến định lượng để phân tích.');
  }
  const descriptives = descriptiveSource.map((name) =>
    descriptiveRow(byName.get(name)!, numericColumn(name), rows.length)
  );
  const orderedDescriptives = descriptives.sort((a, b) => descriptiveSource.indexOf(a.variable) - descriptiveSource.indexOf(b.variable));

  const correlations = plan.method === 'correlation' || plan.method === 'ols'
    ? (() => {
        const vars = analysisVars.length >= 2 ? analysisVars : descriptiveSource;
        const out: SecondaryStatistics['correlations'] = [];
        for (let i = 0; i < vars.length; i += 1) {
          for (let j = i + 1; j < vars.length; j += 1) {
            const a = numericColumn(vars[i]);
            const b = numericColumn(vars[j]);
            const n = Math.min(a.length, b.length);
            const r = pearson(a.slice(0, n), b.slice(0, n));
            if (r !== null) out.push({ a: vars[i], b: vars[j], n, r });
          }
        }
        return out;
      })()
    : [];

  let groupComparison: SecondaryStatistics['groupComparison'];
  if (plan.group && plan.outcome) {
    const groupIdx = index.get(plan.group.toLowerCase())!;
    const outcomeIdx = index.get(plan.outcome.toLowerCase())!;
    const grouped = new Map<string, number[]>();
    for (const row of rows) {
      const key = row[groupIdx].trim() || (language === 'en' ? '(missing)' : '(thiếu)');
      const value = parseSecondaryNumber(row[outcomeIdx]);
      if (value === null) continue;
      const list = grouped.get(key) ?? [];
      list.push(value);
      grouped.set(key, list);
    }
    const groupRows: SecondaryGroupRow[] = [...grouped.entries()]
      .map(([group, values]) => ({ group, n: values.length, mean: mean(values), sd: sampleSd(values) }))
      .sort((a, b) => b.n - a.n || a.group.localeCompare(b.group));
    if (groupRows.length >= 2) {
      groupComparison = { group: plan.group, outcome: plan.outcome, rows: groupRows };
    }
  }

  let regression: SecondaryStatistics['regression'];
  if (plan.method === 'ols' && plan.outcome && plan.predictors.length > 0) {
    const computed = computeOls(rows, index, plan.outcome, plan.predictors, language);
    if (computed) regression = computed;
    else if (input.explicitMethod) throw new Error('Không ước lượng được OLS: ma trận thiết kế suy biến hoặc thiếu quan sát.');
    else plan = { ...plan, method: analysisVars.length >= 2 ? 'correlation' : 'descriptive' };
  }

  const statistics: SecondaryStatistics = {
    inputRows: table.rows.length,
    analysedRows: rows.length,
    descriptives: orderedDescriptives,
    correlations,
    ...(groupComparison ? { groupComparison } : {}),
    ...(regression ? { regression } : {}),
  };
  const markdownTablesBlock = buildTables({
    language,
    source,
    dictionary,
    decisions: filtered.decisions,
    statistics,
    plan,
    fingerprint,
  });
  const reproduction = comparePublishedSecondaryTables(markdownTablesBlock, markdownTablesBlock);
  const reportLines = language === 'en'
    ? [
        '=== SECONDARY / TABULAR DATA ANALYSIS REPORT ===',
        sourceNote(source, language).replace(/^> /, ''),
        `CSV fingerprint: ${fingerprint}`,
        `Input rows: ${statistics.inputRows} | Analysed rows: ${statistics.analysedRows}`,
        `Analysis plan: ${plan.method}${plan.outcome ? ` | outcome: ${plan.outcome}` : ''}${plan.predictors.length ? ` | predictors: ${plan.predictors.join(', ')}` : ''}${plan.group ? ` | group: ${plan.group}` : ''}`,
        '',
        'Sample exclusion decisions:',
        ...filtered.decisions.map((decision) => `- [${decision.id}] ${decision.rule} (${decision.rationale}): -${decision.removedRows}, remain ${decision.remainingRows}`),
        '',
        markdownTablesBlock,
      ]
    : [
        '=== BÁO CÁO PHÂN TÍCH DỮ LIỆU THỨ CẤP / DẠNG BẢNG ===',
        sourceNote(source, language).replace(/^> /, ''),
        `Dấu vân tay CSV: ${fingerprint}`,
        `Dòng đầu vào: ${statistics.inputRows} | Dòng phân tích: ${statistics.analysedRows}`,
        `Kế hoạch phân tích: ${plan.method}${plan.outcome ? ` | biến kết quả: ${plan.outcome}` : ''}${plan.predictors.length ? ` | biến dự báo: ${plan.predictors.join(', ')}` : ''}${plan.group ? ` | biến nhóm: ${plan.group}` : ''}`,
        '',
        'Quyết định loại mẫu:',
        ...filtered.decisions.map((decision) => `- [${decision.id}] ${decision.rule} (${decision.rationale}): -${decision.removedRows}, còn ${decision.remainingRows}`),
        '',
        markdownTablesBlock,
      ];
  return {
    plan,
    exclusions: filtered.decisions,
    statistics,
    markdownTablesBlock,
    apaReportText: reportLines.join('\n'),
    reproduction,
  };
}

/** Separate analysis branch for secondary/tabular CSV data. Never builds a Likert questionnaire. */
export function buildSecondaryAnalysis(
  csvText: string,
  options: SecondaryAnalysisOptions = {}
): SecondaryDataBundle {
  const language: Language = options.language ?? 'vi';
  const table = parseDelimitedTable(csvText);
  const inferred = inferDictionary(table, options.variableOverrides ?? []);
  const { plan: rawPlan, explicitMethod } = resolvePlan(table, inferred, options.plan);
  const dictionary = applyRoles(inferred, rawPlan);
  const fileName = options.source?.fileName?.trim() || 'uploaded.csv';
  const kind = options.source?.kind ?? 'uploaded_csv';
  const defaultDescription = language === 'en'
    ? kind === 'simulated'
      ? `Simulated data from "${fileName}" — values are not real observations.`
      : kind === 'uploaded_csv'
        ? `Uploaded CSV "${fileName}" — collection method not verified; not primary observation evidence.`
        : `Unnamed secondary source "${fileName}" — values are unverified.`
    : kind === 'simulated'
      ? `Dữ liệu mô phỏng (simulated) từ tệp "${fileName}" — các giá trị không phải quan sát thực tế.`
      : kind === 'uploaded_csv'
        ? `CSV tải lên "${fileName}" — phương thức thu thập chưa được xác minh; không phải bằng chứng quan sát sơ cấp.`
        : `Nguồn thứ cấp chưa xác định "${fileName}" — mọi giá trị là chưa kiểm chứng.`;
  const source: SecondaryDataSource = {
    kind,
    fileName,
    description: options.source?.description?.trim() || defaultDescription,
    collectionMethodVerified: false,
    ...(options.source?.citation?.trim() ? { citation: options.source.citation.trim() } : {}),
  };
  const rawCsv = csvText.replace(/^\uFEFF/, '');
  const fingerprint = fingerprintCsv(rawCsv);
  const exclusionRules = options.exclusionRules ?? [];
  const executed = executeSecondaryPlan({
    table,
    dictionary,
    plan: rawPlan,
    exclusionRules,
    source,
    language,
    explicitMethod,
    fingerprint,
  });
  return {
    kind: 'secondary',
    language,
    rawCsv,
    fingerprint,
    source,
    dictionary,
    exclusionRules,
    exclusions: executed.exclusions,
    plan: executed.plan,
    statistics: executed.statistics,
    markdownTablesBlock: executed.markdownTablesBlock,
    apaReportText: executed.apaReportText,
    reproduction: executed.reproduction,
  };
}

/** Re-run the stored CSV with its saved dictionary, exclusion rules and plan, then compare tables. */
export function verifySecondaryReproducibility(
  bundle: SecondaryDataBundle,
  publishedTables?: string
): SecondaryReproductionResult {
  try {
    const table = parseDelimitedTable(bundle.rawCsv);
    const fingerprint = fingerprintCsv(bundle.rawCsv);
    const executed = executeSecondaryPlan({
      table,
      dictionary: bundle.dictionary,
      plan: bundle.plan,
      exclusionRules: bundle.exclusionRules,
      source: bundle.source,
      language: bundle.language,
      explicitMethod: true,
      fingerprint,
    });
    const published = publishedTables ?? bundle.markdownTablesBlock;
    const compared = comparePublishedSecondaryTables(published, executed.markdownTablesBlock);
    const mismatches = [
      ...(fingerprint === bundle.fingerprint ? [] : ['CSV fingerprint không khớp với dữ liệu đã lưu']),
      ...(executed.plan.method === bundle.plan.method ? [] : [`Phương pháp tái tạo khác: ${executed.plan.method} ≠ ${bundle.plan.method}`]),
      ...compared.mismatches,
    ];
    return { ...compared, mismatches: mismatches.slice(0, 12), matched: mismatches.length === 0 };
  } catch (error) {
    return {
      matched: false,
      checkedValues: 0,
      mismatches: [error instanceof Error ? error.message : 'Không thể chạy lại phân tích'],
      toleranceNote: 'Không kiểm tra được sai số làm tròn do lỗi tái lập.',
    };
  }
}
