import test from 'node:test';
import assert from 'node:assert/strict';
import { argumentChecks, reviewManuscript } from '../../src/lib/dispatchRoom/manuscriptReview';
import type { WriterSession } from '../../src/components/admin/writer/types';
import type { DispatchWorkOrder } from '../../src/lib/dispatchRoom/types';
const task =
  'Explain why planning, organising, leading and controlling must work as one connected management cycle.';
const list =
  'Planning, organising, leading, and controlling must work as one connected management cycle to ensure that the company operates efficiently and effectively.';
test('a list and an isolated planning example are not a feedback cycle', () => {
  const text = list + ' A mission on the website fails to guide growth.';
  assert.equal(argumentChecks([task], text)[0]?.paragraph, text);
  assert.equal(argumentChecks([], text).length, 0);
  assert.equal(
    argumentChecks(
      [task],
      text +
        '\n\nPlanning sets service targets. Organising assigns each shift. Leading coaches staff. Controlling compares actual delays against targets and revises the next plan.',
    ).length,
    0,
  );
});
test('case credit alone cannot acknowledge course theory when the assignment requires both', () => {
  const brief = 'Case study: Bikes\nBikes Ltd sells bikes in several different cities.\n';
  const read = (rawPrompt: string, extra = '') =>
    reviewManuscript(
      { rawPrompt: brief + rawPrompt } as DispatchWorkOrder,
      {
        outline: [
          {
            title: 'Report',
            content: 'Source: Assignment brief, Case study: Bikes.\nPlanning sets targets.' + extra,
          },
        ],
      } as WriterSession,
    ).blockers.join(' ');
  const task =
    'Support your answers with management theories and examples learned in the module, and acknowledge sources.';
  assert.match(read(task), /lý thuyết/);
  assert.doesNotMatch(read('Acknowledge sources.'), /lý thuyết/);
  assert.doesNotMatch(read(task, ' (Diaz, 2020).'), /lý thuyết/);
});
import { createLiveDispatchApi } from '../../src/lib/dispatchRoom/liveDispatchApi';
import { loadAiChatbotSettings } from '../../src/lib/aiWriterClient';
import { runAcademicWriterWorker } from '../../src/lib/dispatchRoom/specialistWorkers';
const content =
  'Planning sets service targets. Organising allocates shifts. Leading coaches staff. Controlling compares results and informs the next plan.';
const prompt =
  'Support your answers with management theories and examples learned in the module, and acknowledge sources.';
const handout =
  'HR Chapters 1 and 2\nStudent concept reference\nABC123 | B. Smith\nChapter 1 Basics\n| Planning | Selecting suitable goals and actions. | Set a service target. |';
const sample = (source: string) =>
  ({
    contextFiles: [{ name: 'Handout.docx', content: source }],
    outline: [{ id: '1', title: '1. Managing performance', content }],
    batchStatus: 'completed',
  }) as WriterSession;
test('attribute theory with a verifiable locator only when an actual course definition is supplied', async () => {
  const run = async (source: string) =>
    (
      await runAcademicWriterWorker(
        { rawPrompt: prompt } as DispatchWorkOrder,
        { writerSession: sample(source) } as any,
        { generateSection: async () => content, calibrateWordCount: async () => {} } as any,
      )
    ).outline[0].content;
  assert.match(await run(handout), /HR Chapters 1 and 2.*Chapter 1.*Planning/);
  assert.equal(await run(handout.split('| Planning')[0]), content);
  assert.equal(await run(handout.replace('Planning', 'Marketing')), content);
});
test('repair a wrong KPI calculation without touching prose, other cells or adding observations', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({ text: 'No change.' })));
  const api = createLiveDispatchApi(loadAiChatbotSettings(), []);
  const s = sample('');
  const table =
    'Keep.\n| KPI | Description | Why |\n|---|---|---|\n| Delivery delays | Time taken to deliver products | Measure reliability |\n| Stock-outs | Number of shortages | Lost sales |\n\nKeep this too.';
  s.outline[0].content = table;
  const result = await api.patchSection(s, '1', [
    { id: 'required_table_1', detail: 'Present the four KPIs in a concise table.' } as any,
  ]);
  assert.match(result.content, /promised|scheduled/);
  assert.equal(
    result.content.replace(/\| Delivery delays \|[^|]*/, ''),
    table.replace(/\| Delivery delays \|[^|]*/, ''),
  );
});
import { buildDispatchWritingPrompt } from '../../src/lib/dispatchRoom/writerPrompt';
test('handout examples are kept separate from the company case for planning and writing', () => {
  const session = sample(handout + '\nCase example: grew from one cafe to three locations');
  session.contextFiles.unshift({
    name: 'Brief.docx',
    content:
      'Assignment brief\nCase study: Bikes\nBikes expanded to twenty shops in a year.\nSupply delays tripled.',
  } as any);
  Object.assign(session, {
    instructions: 'Apply the supplied concepts.',
    dispatchBrief: {},
    targetWordCount: 1200,
  });
  for (const index of [undefined, 0]) {
    const { userPrompt } = buildDispatchWritingPrompt(session, index);
    assert.match(userPrompt, /Selecting suitable goals/);
    assert.match(userPrompt, /Supply delays tripled/);
    assert.doesNotMatch(userPrompt, /one cafe|Set a service target/);
  }
});
test('keep the name and ratio when correcting a combined delayed-delivery rate and formula', async () => {
  const api = createLiveDispatchApi(loadAiChatbotSettings(), []);
  const s = sample('');
  s.outline[0].content =
    '| KPI and formula | Why |\n|---|---|\n| Late delivery rate = Total delivery duration / orders | Reliability |';
  const result = await api.patchSection(s, '1', [
    { id: 'required_table_1', detail: 'Present the four KPIs in a concise table.' } as any,
  ]);
  assert.match(result.content, /Late delivery rate = .*late.*\/.*deliveries/i);
});
import { buildDeterministicBlueprint } from '../../src/lib/dispatchRoom/cognitiveDispatcher';
test('a course example cannot become a required assessment method, framework or instruction', () => {
  const prompt = 'Answer the case in English.';
  const file = (textContent: string, name: string) => ({
    id: name,
    name,
    mimeType: 'text/plain',
    wordCount: 100,
    textContent,
  });
  const brief = file(
    'Assignment brief\nCase study: Bikes\nBikes expanded to twenty shops in a year.\n1. Explain the planning problem. You must consider sales.',
    'Brief.txt',
  );
  const ref = file(
    handout +
      '\nGrowing from one café to three The founder must choose PESTEL analysis and quantitative methods.',
    'Book.txt',
  );
  const baseline = buildDeterministicBlueprint({ prompt, uploadedFiles: [brief] });
  const actual = buildDeterministicBlueprint({ prompt, uploadedFiles: [brief, ref] });
  assert.deepEqual(actual.briefConstraints.specialRules, baseline.briefConstraints.specialRules);
  assert.deepEqual(actual.requiredFrameworks, baseline.requiredFrameworks);
  assert.equal(actual.methodology, baseline.methodology);
});
test('a generic phrase must not trigger a source note', async () => {
  const source = handout.replace('Planning', 'The difference');
  const s = sample(source);
  s.outline[0].content = 'The difference between a manager and a leader matters.';
  const result = await runAcademicWriterWorker(
    { rawPrompt: prompt } as DispatchWorkOrder,
    { writerSession: s } as any,
    { generateSection: async () => s.outline[0].content } as any,
  );
  assert.doesNotMatch(result.outline[0].content, /Concept source/);
});
import { auditEvidence } from '../../src/lib/dispatchRoom/evidenceAudit';
test('plan intervals and chapter locators are not observations, but results remain checked', () => {
  const audit = (content: string) =>
    auditEvidence([{ id: 's', title: 'Analysis', content }], [], undefined, 'Propose a 90-day plan.');
  const expected = audit('');
  for (const line of [
    'Baselines use the preceding 90 days, audited by day 14; compare them with days 1-90 using identical definitions.',
    'Day 1 is programme launch.',
    'KPI table: proposed targets use the baseline period defined in Task 2.',
    'Strategic control means top management checking at day 90 whether reliability and retention justify further growth.',
    'Managers and teams should validate resources on day 14, document any revision and retain the original target for transparent comparison.',
    'The turnover KPI will indicate whether the combined approach is helping, although a 90-day change cannot establish causation by itself (Roos, n.d.-c, Chapter 6).',
    '90-day action plan: all outcomes are intended, not guaranteed.',
  ])
    assert.deepEqual(audit(line).unresolvedClaims, expected.unresolvedClaims, line);
  for (const line of [
    'At day 90 turnover remained at 32%.',
    'Complaints doubled in the first 90 days to 122.',
    'Sales fell 81% (Roos, n.d.-c, Chapter 6).',
  ])
    assert.notDeepEqual(audit(line).unresolvedClaims, expected.unresolvedClaims);
});
test('acknowledge a matching course citation with a named section and inline bibliography', () => {
  const s = sample('');
  s.outline[0].content =
    'Discuss performance (Diaz, n.d.-c, Chapter 6).\n\nReferences\n\nDiaz, J. (n.d.-c). Management. Course handout.';
  assert.doesNotMatch(
    reviewManuscript({ rawPrompt: prompt } as DispatchWorkOrder, s).blockers.join(' '),
    /lý thuyết/,
  );
});
test('distinguish an evaluated shortfall at the company from missing work or unsupported criticism', () => {
  const quote =
    'The missing balance is expert power, developed through competent coaching, and referent power, earned through listening and keeping commitments.';
  const reason =
    'Evaluates excessive legitimate authority and missing expert coaching and referent influence while preserving budget accountability.';
  assert.equal(reviewReportsGap('supported', reason, quote), false);
  assert.equal(reviewReportsGap('supported', reason, 'Authority matters.'), true);
  assert.equal(reviewReportsGap('gap', reason, quote), true);
  assert.equal(reviewReportsGap('supported', reason + ' Evidence is missing.', quote), true);
  assert.equal(
    reviewReportsGap('supported', 'The answer is missing expert coaching and referent influence.', quote),
    true,
  );
});
import { reviewReportsGap } from '../../src/lib/dispatchRoom/independentReview';
test('an explicit recommendation with a plan horizon does not assert a measured result', () => {
  const claims = (content: string) =>
    auditEvidence([{ id: 's', title: 'Plan', content }], [], undefined, 'Provide a 90-day plan.')
      .unresolvedClaims;
  assert.deepEqual(
    claims('Three practical actions for the next 90 days are recommended to improve management practices.'),
    [],
  );
  assert.ok(
    claims('Three practical actions for the next 90 days are recommended because loss was 45%.').length,
  );
});
test('retry a revision containing a copied target without accepting invented numbers', async (t) => {
  const s = sample('');
  const snippet = 'A budget makes the plan more practical and manageable.';
  s.outline[0].content = snippet;
  const api = createLiveDispatchApi(loadAiChatbotSettings(), []);
  let count = 0;
  const good = 'A budget cap limits the risk of overspending and protects service quality.';
  t.mock.method(
    globalThis,
    'fetch',
    async () =>
      new Response(
        JSON.stringify({ text: ++count === 1 ? 'A budget should limit the risk to 5% of spending.' : good }),
      ),
  );
  const result = await api.patchSection(s, '1', [
    {
      id: 'argument_1',
      matchSnippet: snippet,
      detail: '| Fiscal | 5% |\nExplain the budget decision and risk.',
    } as any,
  ]);
  assert.equal(result.content, good);
  assert.equal(count, 2);
});
import { missingTables } from '../../src/lib/dispatchRoom/requiredTables';
test('a list of departments and staff roles is not an action, even with many words', () => {
  const task = 'Write two SMART goals. Present their cascade in a table.';
  const brief = 'Five main departments: operations, purchasing, finance, HR and customer service.';
  const head = '| Goal | Department Action | Team Action |\n|---|---|---|\n';
  const row =
    '| Cut waits 10% by June | Operations, purchasing, finance, HR, and customer service | Store supervisors and managers |\n';
  const good = '| Cut waits 10% by June | Operations analyses queues weekly | Staff open tills at peaks |\n';
  const assess = (r: string) => missingTables([task], head + r + good.replace('10%', '15%'), brief);
  assert.deepEqual(assess(row), [task]);
  assert.deepEqual(assess(good), []);
  assert.deepEqual(
    assess(good.replace('Operations analyses queues weekly', 'Marketing, operations, and customer service')),
    [task],
  );
  assert.deepEqual(assess(good.replace('Staff open tills at peaks', 'Store supervisors and managers')), [
    task,
  ]);
});
