import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_AI_SETTINGS, type WriterSession } from '../../src/components/admin/writer/types';
import { createLiveDispatchApi } from '../../src/lib/dispatchRoom/liveDispatchApi';
import { createSessionFromWorkOrder } from '../../src/lib/dispatchRoom/specialistWorkers';
import { buildWorkOrderFromPromptAndFiles } from '../../src/lib/dispatchRoom/chiefDispatcher';

function session(language: WriterSession['writingLanguage'] = 'English'): WriterSession {
  const base = createSessionFromWorkOrder(buildWorkOrderFromPromptAndFiles({ prompt: 'Write a report' }), {
    contextFiles: [], uploadedFiles: [], matchedNotes: [], obsidianContextBlock: '', exports: [],
  });
  return {
    ...base, topic: 'Fleet renewal', writingLanguage: language, targetWordCount: 1000,
    instructions: 'Evaluate risks in the regional network.', citationStyle: 'Harvard',
    rubricNotes: 'P1 Identify operational risks.\nD2 Justify alternate approaches.',
    dispatchBrief: { genre: 'report', methodology: 'qualitative', selectedCaseEntity: 'Orchard Transit', audience: 'Regional directors',
      specialRules: ['Do not repeat the company history.'],
      wordPolicy: { kind: 'recommended', exclusions: ['tables'], noOverLimitPenalty: true, tolerancePercent: 10 },
      exactSections: [{ title: 'Options', targetWords: 110, mandatoryElements: ['Explain thematic coding'], rubricCriteria: ['D2 Justify alternate approaches.'] }],
    },
    contextFiles: [{ id: 'brief', name: 'Brief.txt', content: 'Case: overnight routes only.\nP1 Identify operational risks.\nD2 Justify alternate approaches.', wordCount: 11, uploadedAt: '' }],
    researchedSources: 'Lin (2023). Local evidence on bus access.',
    outline: [
      { id: 'a', title: 'Decision', order: 1, headingLevel: 'h1', targetWords: 890, status: 'completed', guidanceNotes: 'P1 Identify operational risks.',
        content: 'Fleet availability improved by 7% (Lin, 2023). ' + 'There was a clear improvement. '.repeat(180) + 'This association cannot establish causation.' },
      { id: 'b', title: 'Options', order: 2, headingLevel: 'h1', targetWords: 110, status: 'idle', guidanceNotes: 'D2 Justify alternate approaches. Explain thematic coding.', content: '' },
      { id: 'c', title: 'Next', order: 3, headingLevel: 'h1', targetWords: 0, status: 'idle', guidanceNotes: '', content: 'Unapproved future argument.' },
    ],
  };
}

const unrelated = /\bOLS\b|hypothes(?:is|es) table|SMART|KPI|10–15|22–32|HARD WORD COUNT|anti-ai/i;
function capture(t: import('node:test').TestContext, text = 'The interviews describe late buses but do not measure network reliability. '.repeat(10)) {
  const requests: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    assert.equal(url, '/api/ai/generate');
    const body = JSON.parse(String(init.body));
    requests.push(`${body.systemPrompt}\n${body.userPrompt}`);
    return Response.json({ text });
  });
  return { requests, api: createLiveDispatchApi(DEFAULT_AI_SETTINGS, []) };
}

for (const language of ['English', 'Vietnamese', 'Bilingual'] as const) {
  test(`actual Dispatch writer request preserves ${language} case, rubric, scope and limitations`, async t => {
    const { api, requests } = capture(t);
    await api.generateSection(session(language), 'b');
    const payload = requests[0];
    for (const marker of [language, 'Orchard Transit', 'Regional directors', 'qualitative', 'report', 'Do not repeat the company history', 'D2 Justify', 'thematic coding', '7% (Lin, 2023)', 'cannot establish causation', 'overnight routes only', 'Local evidence on bus access', 'recommended']) {
      assert.ok(payload.includes(marker), marker);
    }
    assert.doesNotMatch(payload, unrelated);
    assert.doesNotMatch(payload, /P1 Identify|Unapproved future/);
    if (language === 'Bilingual') assert.match(payload, /both English and Vietnamese/i);
    assert.equal(requests.length, 1);
  });
}

test('quantitative does not prescribe a model, but explicit method survives', async t => {
  const { api, requests } = capture(t);
  const s = session();
  s.dispatchBrief!.methodology = 'quantitative';
  s.outline[1].guidanceNotes = 'Compare medians of each route.';
  await api.generateSection(s, 'b');
  assert.match(requests[0], /Compare medians/);
  assert.doesNotMatch(requests[0], unrelated);
  s.outline[1].guidanceNotes = 'Use OLS with clustered errors.';
  await api.generateSection(s, 'b');
  assert.match(requests.at(-1)!, /OLS with clustered errors/);
});

test('outline receives required headings without template invention and rejects malformed output', async t => {
  const { api, requests } = capture(t, 'not valid JSON');
  await assert.rejects(api.generateOutline(session()), /outline|dàn ý/i);
  assert.match(requests[0], /Orchard Transit/);
  assert.match(requests[0], /Explain thematic coding/);
  assert.doesNotMatch(requests[0], unrelated);
});

test('recommended assignment budget does not cause a hard rewrite', async t => {
  const { api, requests } = capture(t);
  const res = await api.calibrateWordCount(session(), () => assert.fail('Unexpected rewrite'));
  assert.equal(res.adjusted, false);
  assert.equal(requests.length, 0);
});

test('a maximum-only assignment does not force a short compliant chapter to expand', async t => {
  const { api, requests } = capture(t);
  const s = session();
  s.instructions += '\nP1 Identify operational risks.\nD2 Justify alternate approaches.';
  s.dispatchBrief!.wordRange = { min: 0, max: 2000 };
  s.dispatchBrief!.wordPolicy = { kind: 'hard', exclusions: [] };
  s.outline[0].targetWords = 1600;
  await api.generateSection(s, 'b');
  assert.match(requests[0], /at most 2000/);
  assert.doesNotMatch(requests[0], /P1 Identify/);
  await api.calibrateWordCount(s, () => assert.fail('Maximum-only policy should not trigger an expansion'));
  assert.equal(requests.length, 1);
});
