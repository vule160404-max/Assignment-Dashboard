import { preservesVoiceEvidence } from '../../src/lib/dispatchRoom/voiceEvidence';
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildWorkOrderFromPromptAndFiles } from '../../src/lib/dispatchRoom/chiefDispatcher';
import { buildDeterministicBlueprint } from '../../src/lib/dispatchRoom/cognitiveDispatcher';
import { loadBuiltInStarterSecondBrainIndex } from '../../src/lib/secondBrain/starterVault';
import { runAcademicWriterWorker, runOutlineArchitectWorker, runKnowledgeCurator } from '../../src/lib/dispatchRoom/specialistWorkers';
import type { DispatchApi } from '../../src/lib/dispatchRoom/dispatchApi';
import type { DispatchBlackboard, MissionBlueprint } from '../../src/lib/dispatchRoom/types';

// Test the actual handoff to generateSection. The outline provider returns the
// right titles but no rubric or instructions and uses its own section IDs.
async function handoff(methodology: MissionBlueprint['methodology'], method: string) {
  const quantitative = methodology === 'quantitative';
  const report = methodology === 'unspecified';
  const blueprint: MissionBlueprint = {
    genre: report ? 'report' : 'research', methodology,
    academicTitle: 'Leadership during a merger', narrowedTopic: 'Merger decisions',
    audience: 'Regional directors', selectedCaseEntity: 'Orchard Transit',
    researchQuestion: '', hypotheses: [], writingLanguage: 'English',
    targetWordCount: 1000, citationStyle: 'Harvard',
    rubricCriteria: ['P1 Identify operational risks', 'D2 Justify the evidence strategy'],
    dataStrategy: quantitative ? 'uploaded_csv' : 'none',
    briefConstraints: {
      forbidStatisticalTableScreenshots: false, requireEditableMarkdownTables: false,
      requiredVisualizationsCount: 0, requireQuestionnaireAppendix: false,
      forbidUnsolicitedTemplates: true, requireReadableVariableNames: false,
      specialRules: ['Do not repeat the company history.'],
    },
    exactSections: [
      { id: 'intro', title: 'Introduction', headingLevel: 'h1', targetWords: 250,
        mandatoryElements: ['Identify two delivery risks'], rubricCriteria: ['P1 Identify operational risks'] },
      { id: 'method', title: 'Methodology', headingLevel: 'h1', targetWords: 750,
        mandatoryElements: [method], rubricCriteria: ['D2 Justify the evidence strategy'] },
    ],
    scholarlySearchQueries: [], delegatedTickets: {}, rationaleSummary: '', analyzedByLlm: false,
  };
  const order = buildWorkOrderFromPromptAndFiles({ prompt: 'Write the merger report', blueprint });
  const board: DispatchBlackboard = {
    uploadedFiles: [], contextFiles: [], obsidianContextBlock: '', matchedNotes: [], exports: [],
  };
  const received = new Map<string, { guidance: string; instructions: string }>();
  const api: Pick<DispatchApi, 'generateOutline' | 'generateSection' | 'calibrateWordCount'> = {
    generateOutline: async () => blueprint.exactSections.map((section, i) => ({
      id: `generated_${i}`, title: section.title, order: i + 1, targetWords: section.targetWords,
      headingLevel: section.headingLevel, status: 'idle' as const, guidanceNotes: '', content: '',
    })),
    generateSection: async (session, id) => {
      const section = session.outline.find(item => item.id === id)!;
      received.set(section.title, { guidance: section.guidanceNotes || '', instructions: session.instructions });
      return 'Draft text.';
    },
    calibrateWordCount: async () => ({ adjusted: false, beforeBodyWords: 4, afterBodyWords: 4 }),
  };
  board.writerSession = await runOutlineArchitectWorker(order, board, api as DispatchApi);
  board.outlineSections = board.writerSession.outline;
  await runAcademicWriterWorker(order, board, api as DispatchApi);
  assert.ok(received.has('Introduction') && received.has('Methodology'));
  return { intro: received.get('Introduction')!, methods: received.get('Methodology')! };
}

const unrelatedStats = /hypothes(?:is|es) table|\bOLS\b|standardized beta|demographic item count/i;

test('writer receives selected case, intended audience and no-repeat instruction', async () => {
  const { intro, methods } = await handoff('unspecified', 'Compare options against delivery risks');
  for (const section of [intro, methods]) {
    const contract = `${section.instructions}\n${section.guidance}`;
    assert.match(contract, /Orchard Transit/);
    assert.match(contract, /Regional directors/);
    assert.match(contract, /Do not repeat the company history/);
  }
});

test('writer guidance keeps mandatory elements and rubric in their assigned sections', async () => {
  const { intro, methods } = await handoff('unspecified', 'Compare options against delivery risks');
  assert.match(intro.guidance, /P1 Identify operational risks/);
  assert.doesNotMatch(intro.guidance, /D2 Justify/);
  assert.match(intro.guidance, /Identify two delivery risks/);
  assert.match(methods.guidance, /D2 Justify the evidence strategy/);
  assert.doesNotMatch(methods.guidance, /P1 Identify/);
  assert.match(methods.guidance, /Compare options against delivery risks/);
});

test('management report does not inherit research hypotheses or OLS requirements', async () => {
  const { intro, methods } = await handoff('unspecified', 'Compare options against delivery risks');
  assert.doesNotMatch(`${intro.guidance}\n${methods.guidance}`, unrelatedStats);
});

test('qualitative methodology retains thematic coding without regression', async () => {
  const { intro, methods } = await handoff('qualitative', 'Explain thematic coding of interview transcripts');
  assert.doesNotMatch(`${intro.guidance}\n${methods.guidance}`, unrelatedStats);
  assert.match(methods.guidance, /thematic coding/);
});

test('uploaded quantitative plan requests medians only, not an assumed regression', async () => {
  const { intro, methods } = await handoff('quantitative', 'Compare monthly medians from the supplied CSV');
  assert.doesNotMatch(`${intro.guidance}\n${methods.guidance}`, unrelatedStats);
  assert.match(methods.guidance, /monthly medians/);
});

test('explicit OLS request survives without fabricated controls, hypotheses or demographic assumptions', async () => {
  const { intro, methods } = await handoff('quantitative', 'Fit OLS using delivery time and route length');
  assert.match(methods.guidance, /OLS using delivery time and route length/);
  assert.doesNotMatch(methods.guidance, /demographics are robustness checks|expected signs linked to hypotheses/i);
  assert.doesNotMatch(intro.guidance, unrelatedStats);
});

const emptyBoard = (): DispatchBlackboard => ({
  uploadedFiles: [], contextFiles: [], obsidianContextBlock: '', matchedNotes: [], exports: [],
});
const plan = (prompt: string) => buildWorkOrderFromPromptAndFiles({ prompt,
  blueprint: buildDeterministicBlueprint({prompt, uploadedFiles: []}),
});
const row = (id: string, title: string, guidanceNotes = '') => ({
  id, title, targetWords: 450, headingLevel: 'h1' as const, guidanceNotes, order: 1, content: '', status: 'idle' as const,
});
const scoped = plan('Write a qualitative report in English. No survey.\nQ1: Context\nQ2: Decisions\n- Assess route delays');
for (const [defect, rows] of [
  ['empty', []], ['missing', [row('one', 'Context')]],
  ['duplicate ID', [row('one', 'Context'), row('one', 'Decisions')]],
  ['contradictory titles', [row('sec_q1', 'Decisions'), row('sec_q2', 'Context')]],
  ['unknown heading', [row('one', 'Context'), row('two', 'Regression model')]],
] as const) test(`outline rejects ${defect} after one retry`, async () => {
  let calls = 0;
  const api = { generateOutline: async () => { calls++; return [...rows]; } } satisfies Pick<DispatchApi, 'generateOutline'>;
  await assert.rejects(runOutlineArchitectWorker(scoped, emptyBoard(), api), /dàn ý|outline/i);
  assert.equal(calls, 2);
});

test('outline retries once, keeps grounded argument plan, strips unsupported analysis and restores budgets', async () => {
  let calls = 0;
  const api = { generateOutline: async () => ++calls === 1 ? [] : [
    row('two', 'Decisions', 'Compare route delays against delivery records. Fit OLS and report standardized beta.'),
    row('one', 'Context'),
  ] } satisfies Pick<DispatchApi, 'generateOutline'>;
  const session = await runOutlineArchitectWorker(scoped, emptyBoard(), api);
  assert.equal(calls, 2);
  assert.equal(session.outline[0].id, 'one');
  assert.equal(session.outline[1].id, 'two');
  assert.match(session.outline[1].guidanceNotes, /Compare route delays/);
  assert.doesNotMatch(session.outline[1].guidanceNotes, /OLS|beta/i);
  assert.equal(session.outline.reduce((n,s) => n + s.targetWords, 0), 2000);
  assert.equal(session.outline.at(-1)?.title, 'References');
  assert.match(session.instructions, /No survey/);
});

test('unconstrained essay can use original headings without importing empirical templates', async () => {
  const order = plan('Write an English essay on poetic memory. Do not use SPSS.');
  const board = emptyBoard();
  const knowledge = await runKnowledgeCurator(order, board, loadBuiltInStarterSecondBrainIndex());
  assert.doesNotMatch(knowledge.promptBlock, /Cronbach|KPI|OLS|Likert/i);
  const api = { generateOutline: async () => [row('a', 'Memory in verse'), row('b', 'The closing stanza')] } satisfies Pick<DispatchApi, 'generateOutline'>;
  const session = await runOutlineArchitectWorker(order, board, api);
  assert.equal(session.outline[0].title, 'Memory in verse');
  assert.equal(session.dispatchBrief?.genre, 'essay');
});

test('voice edits cannot add, remove or mutate evidence or strengthen qualifications', () => {
  const source = 'Smith (2020) found that 18% of managers may benefit, but this does not establish causality (Lee, 2019).';
  for (const revision of [source.replace('18%', '18'), source.replace('18%', '19%'), source.replace('Smith', 'Brown'), source.replace('Lee', 'Jones'), source.replace('may ', ''), source.replace('not ', ''), source + ' The effect was 9%.']) {
    assert.equal(preservesVoiceEvidence(source, revision), false);
  }
  assert.equal(preservesVoiceEvidence(source, source.replace('found that', 'reported that')), true);
  assert.equal(preservesVoiceEvidence('Kết quả có thể phản ánh sai lệch [2].', 'Kết quả phản ánh sai lệch [2].'), false);
});

test('invalid outline JSON is retryable, transport errors propagate without resubmission', async () => {
  let calls = 0;
  const recovered = await runOutlineArchitectWorker(scoped, emptyBoard(), { generateOutline: async () => {
    if (++calls === 1) throw new Error('Dàn ý thiếu hoặc không đúng định dạng JSON.');
    return [row('one', 'Context'), row('two', 'Decisions')];
  } });
  assert.equal(recovered.outline.length, 3);
  assert.equal(calls, 2);
  calls = 0;
  await assert.rejects(runOutlineArchitectWorker(scoped, emptyBoard(), { generateOutline: async () => {
    calls++; throw new Error('network unavailable');
  } }), /network unavailable/);
  assert.equal(calls, 1);
});

test('assigned codes from pasted prompt stay out of unrelated section instructions', async () => {
  const order = plan('Write an English report.\nQ1: Introduction\nQ2: Analysis\n- Compare routes [D2]\nD2 Compare routes and limitations');
  const session = await runOutlineArchitectWorker(order, emptyBoard(), {generateOutline: async () => [row('a','Introduction'), row('b','Analysis')]});
  assert.doesNotMatch(session.instructions, /D2/);
  assert.match(session.outline[1].guidanceNotes, /D2: Compare routes/);
});

test('free headings preserve every criterion, requiring explicit assignment if ambiguous', async () => {
  const order = plan('Write a 1500 word essay on migration and displacement.\nP1 Compare refugee policy with economic migration.\nD1 Critically assess the policy constraints.');
  const one = await runOutlineArchitectWorker(order, emptyBoard(), {generateOutline: async () => [row('a','Migration and displacement')]});
  assert.match(one.outline[0].guidanceNotes, /P1: Compare/);
  assert.match(one.outline[0].guidanceNotes, /D1: Critically/);
  const two = await runOutlineArchitectWorker(order, emptyBoard(), {generateOutline: async () => [row('a','Migration','P1'), row('b','Displacement','D1')]});
  assert.match(two.outline[0].guidanceNotes, /P1: Compare/);
  assert.doesNotMatch(two.outline[0].guidanceNotes, /D1/);
  assert.match(two.outline[1].guidanceNotes, /D1: Critically/);
  await assert.rejects(runOutlineArchitectWorker(order, emptyBoard(), {generateOutline: async () => [row('a','Migration'), row('b','Displacement')]}), /P1/);
});
