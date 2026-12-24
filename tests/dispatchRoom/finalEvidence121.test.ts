import assert from 'node:assert/strict';
import test from 'node:test';
import { createMissionFromInput, runMissionPipeline } from '../../src/lib/dispatchRoom/orchestrator';
import { createSessionFromWorkOrder } from '../../src/lib/dispatchRoom/specialistWorkers';
import { courseSources } from '../../src/lib/dispatchRoom/courseSources';
import { caseConsistency } from '../../src/lib/dispatchRoom/caseConsistency';
import type { DispatchApi } from '../../src/lib/dispatchRoom/dispatchApi';

const prose = "In today's fast-paced digital landscape, it is undeniable that organizational change plays a pivotal role in ensuring long-term sustainability and competitive advantage across global enterprises. Moreover, leadership approaches serve as a testament to the multifaceted nature of transformation, thereby fostering a comprehensive framework for operational excellence.";
const locator = 'Concept source: Management Chapter 1, Chapter 1, Leadership.';
const brief = 'Write a 60-word English report.\nCase study: Orchard growers harvest apples.\nTasks: Discuss management.';

async function edited(kind: 'course' | 'case' | 'clean') {
  const mission = createMissionFromInput({ prompt: brief });
  mission.status = 'ready_to_dispatch';
  mission.readiness = { ...mission.readiness, ready: true, blockingReasons: [], questions: [] };
  mission.workOrder.estimatedWaves = [['integrity_humanizer']];
  const session = createSessionFromWorkOrder(mission.workOrder, mission.blackboard);
  session.contextFiles = [{ id: 'handout', wordCount: 14, uploadedAt: '2026-12-21T10:00:00.000Z', name: 'handout.txt', content: 'Management Chapter 1\nStudent concept reference\nChapter 1\n| Leadership | Guiding teams toward shared goals. |' }];
  const original = prose + ' ' + locator;
  session.outline = [{ id: 'body', order: 1, title: 'Discussion', headingLevel: 'h1', targetWords: 60, guidanceNotes: '', content: 'Managers should coordinate work.\n\n' + original, status: 'completed' }];
  mission.blackboard.writerSession = session;
  mission.blackboard.auditSummary = { passed: true, blockers: [], reviewerFindings: [], totalIssuesFound: 0, patchedCount: 0, wordCountActual: 60, wordCountTarget: 60, wordCountInRange: true, dataConsistencyChecked: false, notes: [], courseSources: courseSources(session) };
  assert.equal(mission.blackboard.auditSummary.courseSources![0].status, 'located');
  let calls = 0;
  const api = {
    callAi: async () => { calls++; return original.replace("In today's fast-paced digital landscape", 'Across busy regional teams').replace(locator, kind === 'course' ? locator.replace('Leadership.', 'Teamwork.') : locator) + (kind === 'case' ? '\nThe case states that submarine engineers manufacture titanium turbines.' : ''); },
    analyzeLocalAiAndPlagiarism: async () => ({ aiPercent: 10, flaggedParagraphs: [], plagiarismStatus: 'not_measured' }),
  } as unknown as DispatchApi;
  const result = await runMissionPipeline(mission, { api });
  assert.ok(calls > 0, 'The real local detector must trigger an actual voice rewrite');
  assert.notEqual(result.blackboard.writerSession!.outline[0].content, session.outline[0].content);
  return result;
}

test('Final course evidence is recomputed after a voice rewrite', async () => {
  const result = await edited('course');
  const actual = courseSources(result.blackboard.writerSession!);
  assert.equal(actual[0].status, 'missing');
  assert.deepEqual(result.blackboard.auditSummary!.courseSources, actual);
  assert.equal(result.blackboard.auditSummary!.passed, false);
});

test('Final voice rewrite is checked against case facts', async () => {
  const result = await edited('case');
  const issues = caseConsistency(result.blackboard.writerSession!.outline, brief);
  assert.equal(issues.length, 1);
  assert.ok(result.blackboard.auditSummary!.blockers!.some(b => b.includes(issues[0].title)));
  assert.equal(result.blackboard.auditSummary!.passed, false);
});


test('A clean voice edit retains valid course evidence', async () => {
  const result = await edited('clean');
  assert.deepEqual(result.blackboard.auditSummary!.courseSources, courseSources(result.blackboard.writerSession!));
  assert.equal(result.blackboard.auditSummary!.courseSources![0].status, 'located');
  assert.ok(!result.blackboard.auditSummary!.blockers!.some(b => b.startsWith('Course source')));
});
import { preservesDecision } from '../../src/lib/dispatchRoom/liveDispatchApi';
test('reject a fluent rewrite that deletes the actual expansion stop rule',()=>{
 const original='Top management would stop or limit expansion if service gains conflicted with workload or budget evidence. Supervisors would replace duties.';
 assert.equal(preservesDecision(original,'Finance will manage the budget and review workload before expansion.'),false);
 assert.equal(preservesDecision(original,'Management should pause expansion if workload or budget results deteriorate.'),true);
 assert.equal(preservesDecision(original,'Management should pause expansion if budget results deteriorate.'),false);
});
