import { isReferencesSectionTitle } from '../aiWriterClient';
import { claimSentences, numericValues } from './evidenceAudit';
import type { DataArtifactBundle } from './types';

type Bundle = Pick<DataArtifactBundle, 'sampleSize' | 'provenance' | 'statsAnalysis' | 'markdownTablesBlock'>;
type IssueCode = 'coefficient_mismatch' | 'group_inference' | 'sample_mismatch' |
  'provenance_mismatch' | 'group_statistic' | 'model_fit' | 'unknown_metric';

export interface DataAudit {
  passed: boolean;
  issues: { sectionId: string; code: IssueCode; detail: string }[];
  supportedClaims: { sectionId: string; sentence: string; values: string[]; fields: string[] }[];
}

function mentions(sentence: string, label: string) {
  const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return label && new RegExp(`(?<![\\p{L}\\d_])${escaped}(?![\\p{L}\\d_])`, 'iu').test(sentence);
}

function matchesValue(actual: number | undefined, raw: string) {
  if (actual === undefined || !Number.isFinite(actual)) return false;
  const normalized = raw.replace('−', '-').replace(',', '.');
  const decimals = normalized.split('.')[1]?.length ?? 0;
  // Preserve the supplied precision; do not round 0.49 down to a reported 0.
  return Number(normalized) === actual || (decimals >= 2 && decimals <= 10 &&
    Number(normalized) === Number(actual.toFixed(decimals)));
}

// The row AND its header must match the generated table. A changed header
// could otherwise relabel B as β while leaving all row numbers untouched.
function tableRows(content: string) {
  const rows = new Map<string, string>();
  let header = '';
  for (const line of content.split(/\r?\n/).map(s => s.trim())) {
    if (!line.startsWith('|')) { header = ''; continue; }
    if (!header) header = line;
    rows.set(line, rows.has(line) && rows.get(line) !== header ? '' : header);
  }
  return rows;
}

/** Compare explicit fields only. No semantic inference from a similar number,
 * a matching N somewhere else, or an unrelated predictor's coefficient. */
export function auditDataClaims(
  sections: readonly { id: string; title: string; content: string }[],
  bundle: Bundle,
): DataAudit {
  const issues: DataAudit['issues'] = [];
  const supportedClaims: DataAudit['supportedClaims'] = [];
  const stats = bundle.statsAnalysis;
  const reg = stats?.regression;
  const tables = tableRows(bundle.markdownTablesBlock ?? '');
  const tableNotes = new Set(claimSentences(bundle.markdownTablesBlock ?? '').filter(s => /^\*?(?:Note|Ghi chú|Model fit|Độ phù hợp mô hình|Expected signs|Dấu kỳ vọng):\*?/i.test(s)));
  const known = bundle.provenance === 'uploaded_csv' || bundle.provenance === 'simulated';
  for (const section of sections) {
    if (isReferencesSectionTitle(section.title)) continue;
    const sectionId = section.id;
    const currentTables = tableRows(section.content);
    for (const sentence of claimSentences(section.content)) {
      const before = issues.length;
      const report = (code: IssueCode, reason: string) => issues.push({ sectionId, code, detail: `${reason}: ${sentence}` });
      if (bundle.provenance === 'simulated' && /primary (?:quantitative )?(?:data|survey)|real respondents|observed (?:data|observations?)|actual observations?|real[- ]world (?:data|observations?)|khảo sát sơ cấp|dữ liệu sơ cấp|dữ liệu (?:quan sát thực|thực tế)|số liệu (?:quan sát thực|thực tế)/i.test(sentence)
        && !/(?:not|không phải)(?:\s+là)?\s+(?:a\s+)?(?:primary|observed|actual|real[- ]world|khảo sát sơ cấp|dữ liệu sơ cấp|dữ liệu quan sát thực|dữ liệu thực tế|số liệu thực tế)/i.test(sentence)) {
        report('provenance_mismatch', 'Simulated observations presented as collected');
      }
      if (stats?.groupDifferences.length && /operate uniformly|(?:coefficients|slopes|effects) (?:are |were )?(?:identical|equal|uniform|the same) across|hệ số (?:giống nhau|đồng nhất) giữa/i.test(sentence)) {
        report('group_inference', 'A group mean test cannot establish equal coefficients');
      }
      const values = numericValues(sentence);
      if (!values.length) continue;
      if (known && tableNotes.has(sentence) && before === issues.length) {
        supportedClaims.push({sectionId,sentence,values,fields:['markdownTablesBlock']});
        continue;
      }
      if (known && stats && tables.get(sentence) && tables.get(sentence) === currentTables.get(sentence) && before === issues.length) {
        supportedClaims.push({ sectionId, sentence, values, fields: ['markdownTablesBlock'] });
        continue;
      }
      const predictors = reg?.coefficients.filter(c => mentions(sentence, c.code) || mentions(sentence, c.name)) ?? [];
      const groups = stats?.groupDifferences.filter(g => mentions(sentence, g.demographicCode) || mentions(sentence, g.demographicLabel)) ?? [];
      const predictor = predictors.length === 1 ? predictors[0] : undefined;
      const group = groups.length === 1 ? groups[0] : undefined;
      const fields: string[] = [];
      const metrics = /(?<![\p{L}\d_])(N|B|β|Beta|(?:Adj(?:usted)?\.?\s*)?R(?:²|\^?2)|t|F|p)\s*=\s*([+−-]?(?:\d+(?:[.,]\d+)?|[.,]\d+)\s*%?)/giu;
      for (const [, label, value] of sentence.matchAll(metrics)) {
        const metric = label.toLowerCase();
        const check = (field: string, actual: number | undefined, code: IssueCode) => {
          if (matchesValue(actual, value.trim())) fields.push(field);
          else report(code, `${field} expected ${actual ?? 'unknown'}`);
        };
        if (metric === 'n') {
          check('validN', stats?.validN ?? bundle.sampleSize, 'sample_mismatch');
        } else if (metric.includes('r')) {
          const key = metric.startsWith('adj') ? 'adjRSquare' : 'rSquare';
          check(`regression.${key}`, reg?.[key], 'model_fit');
        } else if (['b', 'beta', 'β'].includes(metric)) {
          const key = metric === 'b' ? 'b' : 'beta';
          check(`coefficients.${predictor?.code ?? '?'}.${key}`, predictor?.[key], 'coefficient_mismatch');
        } else if (group && !predictors.length) {
          const field = metric === 'p' ? 'pValue' : 'statValue';
          const validLabel = metric === 'p' || group.statLabel.toLowerCase() === metric;
          check(`groupDifferences.${group.demographicCode}.${field}`, validLabel ? group[field] : undefined, 'group_statistic');
        } else if (predictor && !groups.length && (metric === 'p' || metric === 't')) {
          check(`coefficients.${predictor.code}.${metric}`, predictor[metric], 'coefficient_mismatch');
        } else {
          report('unknown_metric', `Ambiguous ${label}`);
        }
      }
      if (known && fields.length && fields.length === values.length && !values.some(v => /%|per\s*cent|phần trăm/i.test(v)) && before === issues.length) {
        supportedClaims.push({ sectionId, sentence, values, fields });
      }
    }
  }
  return { passed: issues.length === 0, issues, supportedClaims };
}
