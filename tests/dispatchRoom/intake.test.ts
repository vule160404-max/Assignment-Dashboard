import test from 'node:test';
import assert from 'node:assert/strict';
import { createMissionCognitively, resolveMissionClarifications, runMissionPipeline } from '../../src/lib/dispatchRoom/orchestrator';
import type { DispatchApi } from '../../src/lib/dispatchRoom/dispatchApi';
import type { DispatchMission } from '../../src/lib/dispatchRoom/types';

const prompt = 'Làm bài assignment này';
const research = { knowledgeScope: 'confirm_web_research_and_distill' };
const fields = (m: DispatchMission) => m.readiness.questions.map(q => q.field);
// Abbreviated markers from the *text layer*; no P/M/D transcription in the initial upload.
function part(n: 1 | 2) {
  const textContent = `Unit name: Managing and Leading Change
Assignment part ${n} Brief
Programme Title: Pearson BTEC Level 5 Higher National Diploma in Business
Assignment Title: Drivers of change and impacts on organization
Submission format: Individual report in English. Harvard referencing style.
The recommended word limit is ${n === 1 ? '3000-3500' : '2000-2500'} words.
Unit Learning Outcomes
${n === 1 ? `LO1 Produce a comparative analysis of drivers of change in business.
LO2 Evaluate the impact of change on organizational behaviour.
As a manager in a selected company, write a report to the Board of Director.
(1) Review contemporary examples of organizational change
(2) An overview of the selected organization` : `LO3 Examine leadership techniques in decision-making for managing resistance.
LO4 Recommend a range of change leadership approaches to change initiatives.
Develop a change management plan for one selected company (or the company you selected in Assignment 1).
Note: If students choose the same company as in Assignment 1, they do not need to repeat the company introduction.
(1) Introduction of the Selected Company and Rationale for Change
(2) Driving and Resisting Forces for Change`}`;
  return { id: `p${n}`, name: `upload${n}.docx`, textContent, wordCount: 1321, mimeType: 'application/octet-stream', requiresImageReview: true };
}
const confirm = {
  ...research, selectedCaseEntity: 'Vinamilk', rubricConfirmed: 'confirmed',
  rubricText: 'P1 Review contemporary examples of change.\nM1 Analyse external and internal drivers.\nD1 Evaluate long-term impacts of change.',
};

test('2921: image-only criteria, unnamed company and knowledge are independent blockers', async () => {
  const m = await createMissionCognitively({ prompt, uploadedFiles: [part(1)] });
  assert.equal(m.status, 'awaiting_clarification');
  for (const key of ['rubricText', 'rubricConfirmed', 'selectedCaseEntity', 'knowledgeScope'] as const) assert.ok(fields(m).includes(key), key);
  assert.equal(m.readiness.knowledgeCoverage.sufficient, false);
  assert.equal((await runMissionPipeline(m, { api: {} as DispatchApi })).status, 'awaiting_clarification');
  for (const rubricText of ['', 'ok', 'P1 M1 D1', 'P1 Review contemporary examples.']) {
    assert.ok(fields(resolveMissionClarifications(m, { ...confirm, rubricText })).includes('rubricText'));
  }
  const unconfirmed = resolveMissionClarifications(m, { ...confirm, rubricConfirmed: '' });
  assert.equal(unconfirmed.status, 'awaiting_clarification');
  const ready = resolveMissionClarifications(m, confirm);
  assert.equal(ready.status, 'ready_to_dispatch');
  assert.equal(ready.workOrder.blueprint?.selectedCaseEntity, 'Vinamilk');
  assert.match(ready.workOrder.rawPrompt, /Vinamilk/);
  assert.ok(ready.workOrder.blueprint?.rubricCriteria?.some(c => /D1/.test(c)));
  assert.equal(ready.blackboard.uploadedFiles[0].textContent.includes('D1'), true);
  assert.equal(m.blackboard.uploadedFiles[0].textContent.includes('D1'), false);
});

test('2921: either order stops before analysis, only selected work proceeds; same-company exception is explicit', async () => {
  for (const uploadedFiles of [[part(1), part(2)], [part(2), part(1)]]) {
    let calls = 0;
    const m = await createMissionCognitively({ prompt, uploadedFiles, callAi: async () => { calls++; return '{}'; } });
    assert.equal(calls, 0);
    assert.equal(m.workOrder.blueprint, undefined);
    assert.equal(m.workOrder.targetWordCount, null);
    assert.deepEqual(fields(m), ['deliverableId']);
    assert.equal(resolveMissionClarifications(m, { ...confirm, deliverableId: 'bogus' }).status, 'awaiting_clarification');
    const p2 = resolveMissionClarifications(m, { deliverableId: 'p2' });
    assert.deepEqual(p2.blackboard.uploadedFiles.map(f => f.id), ['p2']);
    assert.ok(fields(p2).includes('caseReuse'));
    const ready = resolveMissionClarifications(p2, { ...confirm, caseReuse: 'same', rubricText: 'P5 Investigate forces for change.\nM3 Apply force field analysis.\nD2 Evaluate leadership and resistance.' });
    assert.equal(ready.status, 'ready_to_dispatch');
    assert.deepEqual(ready.workOrder.blueprint?.wordRange, { min: 2000, max: 2500 });
    assert.match(ready.workOrder.rawPrompt, /Vinamilk/);
    assert.ok(ready.workOrder.blueprint?.rubricCriteria?.some(c => /D2/.test(c)));
    assert.doesNotMatch(ready.workOrder.blueprint!.exactSections[0].title, /Introduction/i);
    assert.match(ready.workOrder.blueprint!.exactSections[0].title, /Rationale/i);
    assert.ok(ready.workOrder.blueprint?.briefConstraints.specialRules.some(r => /not repeat/i.test(r)));
    assert.ok(!ready.workOrder.blueprint?.rubricCriteria?.some(c => /LO1/.test(c)));
  }
});

test('ordinary supplementary reading is not a separate brief or proof of domain coverage', async () => {
  const source = { ...part(2), name: 'reading.txt', requiresImageReview: false, textContent: 'Change management '.repeat(500) };
  const mission = await createMissionCognitively({ prompt, uploadedFiles: [part(1), source] });
  assert.ok(!fields(mission).includes('deliverableId'));
  assert.ok(fields(mission).includes('knowledgeScope'));
});

test('word-count modifiers and negated regression do not hijack writing into express data', async () => {
  const essay = await createMissionCognitively({ prompt: 'Write a 1500-word essay in English on climate ethics. Do not use surveys, regression, hypotheses or SPSS. Use Harvard referencing.' });
  assert.equal(essay.workOrder.playbookId, 'full_research_dag');
  assert.ok(!fields(essay).includes('sampleSize'));
  assert.ok(!essay.workOrder.assignedRoster.includes('data_specialist'));
  const report = await createMissionCognitively({ prompt: 'Write a 2400 word quantitative research report on price sensitivity using SPSS regression and a primary survey of 180 customers.' });
  assert.equal(report.workOrder.playbookId, 'full_research_dag');
  assert.equal(report.workOrder.dataSpec.sampleSize, 180);
  assert.ok(!fields(report).includes('sampleSize'));
  assert.ok(fields(report).includes('dataset'));
  assert.equal(resolveMissionClarifications(report, research).status, 'awaiting_clarification');
});

test('explicit company survives reanalysis; a decorative image does not require invented criteria', async () => {
  const file = { ...part(1), textContent: 'Assignment brief. Write an English report on a selected company, 1500 words.' };
  const before = await createMissionCognitively({ prompt: 'Company: Vinamilk', uploadedFiles: [file] });
  assert.ok(!fields(before).includes('selectedCaseEntity'));
  const after = resolveMissionClarifications(before, { ...research, rubricConfirmed: 'confirmed' });
  assert.equal(after.workOrder.blueprint?.selectedCaseEntity, 'Vinamilk');
  assert.equal(after.status, 'ready_to_dispatch');
});
