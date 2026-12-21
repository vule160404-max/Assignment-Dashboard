import test from 'node:test';
import assert from 'node:assert/strict';
import { runDataSpecialist } from '../../src/lib/dispatchRoom/dataSpecialistWorker';
import { buildWorkOrderFromPromptAndFiles } from '../../src/lib/dispatchRoom/chiefDispatcher';
import { createMissionFromInput } from '../../src/lib/dispatchRoom/orchestrator';
import {
  buildSecondaryAnalysis,
  comparePublishedSecondaryTables,
  verifySecondaryReproducibility,
} from '../../src/lib/dispatchRoom/secondaryDataLab';
import { auditDataClaims } from '../../src/lib/dispatchRoom/dataAudit';

const CSV = [
  'country,year,gdp_growth (%),renewable_share (%),income_group',
  'A,2019,3.1,11.2,High',
  'B,2019,2.4,9.5,Low',
  'C,2020,4.8,15.0,High',
  'D,2020,3.7,12.4,Low',
  'E,2021,5.2,18.6,High',
  'F,2021,4.1,14.3,Low',
  'G,2022,6.0,21.0,High',
  'H,2022,4.9,16.8,Low',
  'I,2022,,17.0,High',
].join('\n');

async function runSecondary(overrides: {
  csv?: string;
  fileName?: string;
  prompt?: string;
  language?: 'English' | 'Vietnamese';
  secondaryData?: Parameters<typeof runDataSpecialist>[1]['secondaryData'];
} = {}) {
  const order = buildWorkOrderFromPromptAndFiles({
    prompt: overrides.prompt ?? 'Analyze the supplied secondary dataset.',
    uploadedFiles: [],
  });
  order.writingLanguage = overrides.language ?? 'Vietnamese';
  order.dataSpec = { ...order.dataSpec, mode: 'uploaded_csv', sampleSize: null };
  return runDataSpecialist(
    order,
    {
      obsidianContext: '',
      briefText: order.rawPrompt,
      uploadedCsvText: overrides.csv ?? CSV,
      uploadedCsvFileName: overrides.fileName ?? 'world_bank_secondary.csv',
      secondaryData: overrides.secondaryData,
    },
    {
      callAi: async () => {
        throw new Error('Secondary CSV must not call the AI survey designer');
      },
      cropTables: async () => [],
      renderCharts: () => [],
      persist: () => {},
    }
  );
}

test('secondary CSV uses a separate branch, records dictionary/source/exclusions and never becomes a Likert questionnaire', async () => {
  const bundle = await runSecondary();
  assert.equal(bundle.mode, 'secondary_data');
  assert.equal(bundle.provenance, 'uploaded_csv');
  assert.equal(bundle.surveyProject, undefined);
  assert.equal(bundle.statsAnalysis, undefined);
  assert.equal(bundle.questionnaireAppendixMarkdown, undefined);
  assert.equal(bundle.googleFormQuestions, undefined);
  const secondary = bundle.secondaryData;
  assert.ok(secondary, 'secondary bundle must be present');

  const outcome = secondary.dictionary.find((entry) => entry.name === 'gdp_growth (%)');
  assert.equal(outcome?.type, 'numeric');
  assert.equal(outcome?.unit, '%');
  assert.equal(outcome?.role, 'outcome');
  assert.equal(secondary.dictionary.find((entry) => entry.name === 'renewable_share (%)')?.role, 'predictor');
  assert.equal(secondary.dictionary.find((entry) => entry.name === 'income_group')?.type, 'categorical');
  assert.equal(secondary.dictionary.find((entry) => entry.name === 'income_group')?.role, 'group');
  assert.equal(secondary.dictionary.find((entry) => entry.name === 'country')?.role, 'identifier');

  assert.equal(secondary.source.kind, 'uploaded_csv');
  assert.equal(secondary.source.collectionMethodVerified, false);
  assert.match(secondary.source.description, /CSV tải lên|uploaded CSV/i);
  assert.match(secondary.source.description, /chưa được xác minh|not verified/i);

  assert.equal(secondary.statistics.inputRows, 9);
  assert.equal(secondary.statistics.analysedRows, 8);
  const gdp = secondary.statistics.descriptives.find((row) => row.variable === 'gdp_growth (%)');
  assert.equal(gdp?.n, 8);
  assert.equal(gdp?.missing, 0);
  assert.ok(secondary.statistics.regression, 'OLS should be estimated for the secondary panel');
  assert.equal(secondary.statistics.regression?.n, 8);
  assert.match(secondary.markdownTablesBlock, /Bảng S1: Từ điển biến/);
  assert.match(secondary.markdownTablesBlock, /Bảng S2: Quyết định loại mẫu/);
  assert.match(secondary.markdownTablesBlock, /Bảng S6: Hồi quy OLS/);
  assert.match(secondary.markdownTablesBlock, /Tái lập/);
  assert.doesNotMatch(secondary.markdownTablesBlock, /Cronbach|Likert|Google Form|questionnaire/i);
  assert.deepEqual(secondary.exclusions.map((decision) => decision.id), ['missing_analysis_variables']);
  assert.equal(secondary.exclusions[0].removedRows, 1);
  assert.equal(secondary.exclusions[0].remainingRows, 8);
  assert.equal(bundle.csvContent, CSV);
  assert.match(bundle.csvFileName, /secondary/i);
  assert.match(bundle.zipBase64DataUrl ?? '', /^data:application\/zip;base64,/);
  assert.equal(secondary.reproduction.matched, true);
});

test('same input reproduces the published tables within the published rounding tolerance', async () => {
  const bundle = await runSecondary();
  const secondary = bundle.secondaryData!;
  const again = buildSecondaryAnalysis(CSV, {
    language: 'vi',
    source: { fileName: 'world_bank_secondary.csv' },
  });
  assert.equal(again.fingerprint, secondary.fingerprint);
  assert.equal(again.markdownTablesBlock, secondary.markdownTablesBlock);
  const verified = verifySecondaryReproducibility(secondary);
  assert.equal(verified.matched, true);
  assert.ok(verified.checkedValues > 20);

  const threeDecimal = secondary.markdownTablesBlock.match(/-?\d+\.\d{3}/)?.[0];
  assert.ok(threeDecimal, 'expected a 3-decimal published table value');
  const roundedTables = secondary.markdownTablesBlock.replace(threeDecimal, Number(threeDecimal).toFixed(2));
  const withinRounding = comparePublishedSecondaryTables(roundedTables, secondary.markdownTablesBlock);
  assert.equal(withinRounding.matched, true, 'rounding a published value to fewer decimals must stay within tolerance');
  assert.equal(verifySecondaryReproducibility(secondary, roundedTables).matched, true);

  const wrongValue = (Number(threeDecimal) + 0.01).toFixed(3);
  const wrongTables = secondary.markdownTablesBlock.replace(threeDecimal, wrongValue);
  const mismatch = comparePublishedSecondaryTables(wrongTables, secondary.markdownTablesBlock);
  assert.equal(mismatch.matched, false);
  assert.ok(mismatch.mismatches.length > 0);
  assert.equal(verifySecondaryReproducibility(secondary, wrongTables).matched, false);
});

test('explicit exclusion rules are recorded with rationale before analysis and require reasons', async () => {
  const csvWithPrePeriod = `${CSV}\nJ,2018,2.0,8.0,Low`;
  const secondary = buildSecondaryAnalysis(csvWithPrePeriod, {
    language: 'vi',
    source: { fileName: 'panel.csv' },
    exclusionRules: [
      { id: 'drop_pre2020', column: 'year', op: 'lt', value: 2020, rationale: 'Loại giai đoạn trước 2020 theo thiết kế nghiên cứu' },
    ],
  });
  assert.deepEqual(secondary.exclusions.map((decision) => decision.id), ['drop_pre2020', 'missing_analysis_variables']);
  assert.equal(secondary.exclusions[0].removedRows, 3);
  assert.equal(secondary.exclusions[0].remainingRows, 7);
  assert.equal(secondary.exclusions[1].removedRows, 1);
  assert.equal(secondary.exclusions[1].remainingRows, 6);
  assert.equal(secondary.statistics.inputRows, 10);
  assert.equal(secondary.statistics.analysedRows, 6);
  assert.equal(
    secondary.exclusions.reduce((sum, decision) => sum + decision.removedRows, 0),
    secondary.statistics.inputRows - secondary.statistics.analysedRows
  );
  assert.match(secondary.markdownTablesBlock, /drop_pre2020/);
  assert.match(secondary.markdownTablesBlock, /Loại giai đoạn trước 2020 theo thiết kế nghiên cứu/);
  assert.equal(secondary.exclusionRules.length, 1);

  assert.throws(
    () => buildSecondaryAnalysis(CSV, {
      exclusionRules: [{ id: 'no_reason', column: 'year', op: 'lt', value: 2020, rationale: '   ' }],
    }),
    /nêu lý do/
  );
  assert.throws(
    () => buildSecondaryAnalysis(CSV, {
      exclusionRules: [{ id: 'bad_numeric', column: 'country', op: 'gt', value: 3, rationale: 'Sai kiểu dữ liệu' }],
    }),
    /giá trị số/
  );
});

test('simulated secondary data is labelled simulated and cannot be reported as observed data', async () => {
  const built = buildSecondaryAnalysis(CSV, {
    language: 'vi',
    source: { kind: 'simulated', fileName: 'synthetic_panel.csv' },
  });
  assert.equal(built.source.kind, 'simulated');
  assert.match(built.source.description, /mô phỏng|simulated/i);
  assert.match(built.source.description, /không phải quan sát thực|not real observations/i);
  assert.match(built.markdownTablesBlock, /mô phỏng|simulated/i);
  assert.doesNotMatch(built.markdownTablesBlock, /primary survey|khảo sát sơ cấp/i);

  const bundle = await runSecondary({ fileName: 'synthetic_world_bank.csv' });
  assert.equal(bundle.provenance, 'simulated');
  assert.equal(bundle.secondaryData?.source.kind, 'simulated');
  assert.match(bundle.summaryHeadline, /mô phỏng|simulated/i);
  assert.match(bundle.markdownTablesBlock ?? '', /mô phỏng|simulated/i);

  const sections = (content: string) => [{ id: 'a', title: 'Results', content }];
  const claimedObserved = auditDataClaims(
    sections('Observed data show that renewable share rises with GDP growth (N = 8).'),
    bundle
  );
  assert.ok(claimedObserved.issues.some((issue) => issue.code === 'provenance_mismatch'));
  assert.equal(claimedObserved.passed, false);
  const labelled = auditDataClaims(sections('Simulated data (N = 8).'), bundle);
  assert.equal(labelled.issues.some((issue) => issue.code === 'provenance_mismatch'), false);
  assert.equal(labelled.passed, true);
});

test('rendered delivery card shows secondary dictionary, source, exclusions and reproducibility', async () => {
  const { createElement } = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { DeliveryDeskCard } = await import('../../src/components/admin/dispatchRoom/DispatchMessageCards');
  const bundle = await runSecondary();
  const mission = createMissionFromInput({ prompt: 'Analyze secondary data', uploadedFiles: [] });
  mission.workOrder.playbookId = 'full_research_dag';
  mission.blackboard.dataBundle = bundle;
  mission.blackboard.auditSummary = {
    passed: true, totalIssuesFound: 0, patchedCount: 0, wordCountActual: 40, wordCountTarget: 40,
    dataConsistencyChecked: false, notes: [], blockers: [],
  };
  const html = renderToStaticMarkup(createElement(DeliveryDeskCard, { mission, onOpenAiWriter: () => {}, onOpenDataLab: () => {} }));
  assert.match(html, /Từ điển biến/);
  assert.match(html, /Quyết định loại mẫu/);
  assert.match(html, /Tái lập/);
  assert.match(html, /Nguồn:/);
  assert.match(html, /gdp_growth/);
  assert.match(html, /Chạy lại từ CSV gốc/);
});
