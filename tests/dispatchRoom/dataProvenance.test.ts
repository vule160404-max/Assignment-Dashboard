import assert from 'node:assert/strict';
import test from 'node:test';
import { auditDataClaims } from '../../src/lib/dispatchRoom/dataAudit';
import { auditEvidence } from '../../src/lib/dispatchRoom/evidenceAudit';
import { runDataSpecialist } from '../../src/lib/dispatchRoom/dataSpecialistWorker';
import { buildWorkOrderFromPromptAndFiles } from '../../src/lib/dispatchRoom/chiefDispatcher';
import type { FullStatsAnalysis } from '../../src/types/dataLab';

// Deliberately distinct numbers for raw vs standardized, across predictors,
// and for collected vs usable rows. Only the displayed MNS pair is from review.
const stats: FullStatsAnalysis = {
  validN: 248, totalRows: 250, missingRowsCount: 2, straightLinerIds: [], demographicStats: [],
  itemDescriptives: [], constructDescriptives: [], cronbachResults: [], correlationMatrix: null,
  regression: {
    n: 248, dependentCode: 'PI', dependentName: 'Purchase intention', r: 0.8, rSquare: 0.64,
    adjRSquare: 0.637, stdError: 0.4, durbinWatson: 1.98,
    anova: { ssRegression: 64, dfRegression: 2, msRegression: 32, ssResidual: 36, dfResidual: 245,
      msResidual: 36 / 245, ssTotal: 100, dfTotal: 247, fStat: 217.78, pValue: 0.00001 },
    intercept: { b: 1, se: 0.1, t: 10, p: 0.00001 },
    coefficients: [
      { code: 'PDA', name: 'Promotional Discount Appeal', b: 0.2412, beta: 0.2661, se: 0.04, t: 6.03, p: 0.0001, vif: 1.2, supported: true },
      { code: 'PR', name: 'Perceived risk', b: -0.266, beta: -0.241, se: 0.05, t: -5.32, p: 0.0001, vif: 1.2, supported: true },
    ],
  },
  groupDifferences: [{ demographicCode: 'G', demographicLabel: 'Gender', dependentCode: 'PI',
    testType: 't-test', groups: [], statLabel: 't', statValue: 0.5, dfLabel: '246', pValue: 0.618, significant: false }],
};
const bundle = { statsAnalysis: stats, sampleSize: 250, provenance: 'simulated' as const };
const sections = (content: string) => [{ id: 'q5', title: 'Implications', content }];
const audit = (content: string) => auditDataClaims(sections(content), bundle);

test('MNS: B and β must match the named predictor and preserve sign, units and rounding', () => {
  for (const sentence of ['Promotional Discount Appeal (Beta = 0.241).', 'PDA (β = -0.241).',
    'PDA (B = 0.266).', 'Perceived risk (β = 0.241).', 'PDA (Beta = 0.266%).']) {
    const result = audit(sentence);
    assert.equal(result.passed, false, sentence);
    assert.ok(result.issues.some(i => i.code === 'coefficient_mismatch' && i.sectionId === 'q5'));
  }
  for (const sentence of ['Promotional Discount Appeal (B = 0.241, β = 0.266).', 'PDA (Beta = 0,266).', 'PR (β = −.241).']) {
    assert.equal(audit(sentence).supportedClaims.length, 1, sentence);
  }
});

test('MNS: model fit distinguishes R² vs adjusted R²; sample size uses valid observations', () => {
  assert.ok(audit('N = 250.').issues.some(i => i.code === 'sample_mismatch'));
  assert.equal(audit('N = 248, R² = 0.640, adjusted R² = 0.637.').supportedClaims.length, 1);
  assert.equal(audit('Adjusted R² = 0.640.').passed, false);
  assert.equal(audit('N = 248, but N = 250.').passed, false);
});

test('MNS: a nonsignificant group mean test cannot establish equal slopes', () => {
  assert.ok(audit('The drivers therefore operate uniformly across the student sample.').issues.some(i => i.code === 'group_inference'));
  assert.equal(audit('Gender: t = 0.50, p = 0.618.').supportedClaims.length, 1);
  assert.equal(audit('Gender: F = 0.50, p = 0.618.').passed, false);
  assert.equal(audit('Gender: t = 0.50, p = 0.018.').passed, false);
  assert.equal(audit('No significant difference in mean scores was detected by gender.').passed, true);
});

test('local numerical support cannot clear unrelated percentages, stale edits or ambiguous coefficients', () => {
  const records = [{ id: 's', title: 'Study', authors: ['Smith'], year: 2020 }];
  const text = sections('Context (Smith, 2020). PDA (β = 0.266).');
  const data = auditDataClaims(text, bundle);
  assert.equal(auditEvidence(text, records, data).passed, true);
  for (const sentence of ['PDA (β = 0.267).', 'PDA (β = 0.266) improved sales by 87%.', 'Beta = 0.266.', 'PDA and PR: Beta = 0.266.']) {
    const changed = sections(`Context (Smith, 2020). ${sentence}`);
    assert.equal(auditEvidence(changed, records, data).passed, false, sentence);
    assert.equal(auditEvidence(changed, records, auditDataClaims(changed, bundle)).passed, false, sentence);
  }
});

test('simulated data cannot be described as primary survey evidence in English or Vietnamese', () => {
  for (const sentence of ['Primary survey (N = 248).', 'Khảo sát sơ cấp (N = 248).']) {
    assert.ok(audit(sentence).issues.some(i => i.code === 'provenance_mismatch'));
  }
  assert.equal(audit('Simulated responses (N = 248).').passed, true);
});

test('computed table values require unchanged headers; duplicate rows cannot borrow another header', () => {
  const header = '| Predictor | B | Beta |';
  const row = '| PDA | 0.241 | 0.266 |';
  const markdownTablesBlock = `${header}\n|---|---|---|\n${row}`;
  const changed = markdownTablesBlock.replace(header, '| Predictor | Beta | B |');
  const auditTable = (text: string) => auditDataClaims(sections(text), { ...bundle, markdownTablesBlock });
  assert.equal(auditTable(markdownTablesBlock).supportedClaims.length, 1);
  assert.equal(auditTable(changed).supportedClaims.length, 0);
  assert.equal(auditTable(`${changed}\n\n${markdownTablesBlock}`).supportedClaims.length, 0);
  assert.equal(audit('PDA (β = 0.266 percent).').supportedClaims.length, 0);
});

test('SPSS, Google Forms and combined mode require explicit simulation consent before any work', async () => {
  for (const prompt of ['Analyze a primary survey of 80 people.', 'Do not simulate a survey.',
    'Không dùng dữ liệu mô phỏng.', 'Compare synthetic and real data.', 'Discuss a simulation model.',
    'Can we simulate a survey?', 'Generate synthetic data only if no CSV is available. Real respondents required.']) {
    for (const mode of ['spss_quantitative', 'google_form', 'both'] as const) {
      const order = buildWorkOrderFromPromptAndFiles({ prompt });
      order.dataSpec = { ...order.dataSpec, mode, sampleSize: 80 };
      let called = false;
      await assert.rejects(runDataSpecialist(order, { obsidianContext: '', briefText: 'Simulate a survey' }, {
        callAi: async () => { called = true; return ''; }, persist: () => {},
      }), /mô phỏng|simulation/i);
      assert.equal(called, false);
    }
  }
});

async function generate(language: 'English' | 'Vietnamese', uploadedCsvText?: string) {
  const order = buildWorkOrderFromPromptAndFiles({ prompt: uploadedCsvText ? 'Analyze supplied CSV' : 'Simulate a survey with N = 80 for practice.' });
  order.writingLanguage = language;
  order.dataSpec = { ...order.dataSpec, mode: uploadedCsvText ? 'uploaded_csv' : 'spss_quantitative', sampleSize: 80 };
  return runDataSpecialist(order, { obsidianContext: '', briefText: order.rawPrompt, uploadedCsvText }, {
    callAi: async () => 'not json', cropTables: async () => [], renderCharts: () => [], persist: () => {},
  });
}

test('actual generated EN/VI reports retain simulation labels and exported filenames', async () => {
  for (const language of ['English', 'Vietnamese'] as const) {
    const generated = await generate(language);
    assert.equal(Reflect.get(generated, 'provenance'), 'simulated');
    assert.doesNotMatch(generated.markdownTablesBlock!, /primary survey|khảo sát sơ cấp/i);
    for (const output of [generated.markdownTablesBlock!, generated.apaReportText, generated.summaryHeadline,
      generated.csvFileName, generated.zipFileName!]) assert.match(output, /simulat|synthetic|mô phỏng/i);
  }
});

test('uploaded CSV is an input channel, not proof of primary collection', async () => {
  const csv = (await generate('English')).csvContent;
  const imported = await generate('English', csv);
  assert.equal(Reflect.get(imported, 'provenance'), 'uploaded_csv');
  assert.match(imported.markdownTablesBlock!, /uploaded CSV/i);
  assert.doesNotMatch(imported.markdownTablesBlock!, /primary survey/i);
});
