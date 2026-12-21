import test from 'node:test';
import assert from 'node:assert/strict';
import { createMissionFromInput, resolveMissionClarifications } from '../../src/lib/dispatchRoom/orchestrator';
import { buildDeterministicBlueprint } from '../../src/lib/dispatchRoom/cognitiveDispatcher';
import { loadLocalMissions, saveLocalMissions } from '../../src/lib/dispatchRoom/missionStore';
import type { DispatchMission } from '../../src/lib/dispatchRoom/types';

function legacy() {
  const prompt = 'Write a 300-word English essay comparing formative and summative assessment in university education. Conceptual essay only; no empirical data, statistics, surveys, SPSS, tables or figures.';
  const mission = createMissionFromInput({ prompt: 'Write an English essay of 300 words using survey results and SPSS.' });
  mission.workOrder.rawPrompt = prompt;
  mission.workOrder.blueprint = buildDeterministicBlueprint({ prompt, uploadedFiles: [] });
  assert.ok(mission.readiness.questions.some(q => q.field === 'sampleSize'));
  return mission;
}
function restore(m: DispatchMission) {
  let value = '';
  const storage = { getItem: () => value, setItem: (_: string, v: string) => { value = v; } };
  saveLocalMissions([m], storage);
  return loadLocalMissions(storage)[0];
}

test('restore stale pre-dispatch gate once without accepting a sample or authorizing research', () => {
  const old = legacy();
  const m = restore(old);
  assert.deepEqual(m.readiness.questions.map(q => q.field), ['knowledgeScope']);
  assert.equal(m.id, old.id);
  assert.equal(m.workOrder.id, old.workOrder.id);
  assert.equal(m.workOrder.dataSpec.mode, 'none');
  assert.ok(!m.workOrder.estimatedWaves.flat().includes('data_specialist'));
  assert.equal(m.status, 'awaiting_clarification');
  assert.equal(m.messages.at(-1)?.cardType, 'clarification_gate');
  assert.deepEqual(restore(m), m);
  const ready = resolveMissionClarifications(m, { knowledgeScope: 'confirm_web_research_and_distill' });
  assert.equal(ready.status, 'ready_to_dispatch');
  assert.equal(ready.workOrder.dataSpec.required, false);
});
test('restore keeps prior research approval and never starts a run', () => {
  const m = legacy();
  m.workOrder.knowledgeConfirmedByUser = true;
  const next = restore(m);
  assert.equal(next.status, 'ready_to_dispatch');
  assert.equal(next.messages.at(-1)?.cardType, 'work_order_plan');
  assert.equal(next.nextWaveIndex, 0);
});
test('real surveys, attached briefs and already started missions are not rewritten', () => {
  for (const mode of ['survey', 'file', 'started']) {
    const m = legacy();
    if (mode === 'survey') m.workOrder.rawPrompt = 'Conduct a survey using SPSS. No regression.';
    if (mode === 'file') m.blackboard.uploadedFiles.push({id:'1',name:'brief.txt',mimeType:'text/plain',textContent:'Run SPSS',wordCount:2});
    if (mode === 'started') m.nextWaveIndex = 1;
    assert.equal(restore(m).workOrder.dataSpec.required, true);
  }
});

test('restore legacy 2000-word fallback to explicit 300-word budget across tickets and sections', () => {
  const prompt = 'Write a 300-word English critical comparison of formative and summative assessment in university education. Conceptual essay only; no empirical data, statistics, surveys, SPSS, tables or figures.';
  const blueprint = buildDeterministicBlueprint({prompt: prompt.replace('300-word', '2000-word'), uploadedFiles: []});
  delete blueprint.wordPolicy;
  const m = resolveMissionClarifications(createMissionFromInput({prompt, blueprint}), {knowledgeScope:'confirm_web_research_and_distill'});
  const next = restore(m);
  assert.equal(next.workOrder.targetWordCount, 300);
  assert.equal(next.workOrder.blueprint?.targetWordCount, 300);
  assert.equal(next.workOrder.blueprint?.exactSections.reduce((n,s) => n+s.targetWords,0), 300);
  assert.match(next.workOrder.blueprint!.delegatedTickets.outline_architect!.objective, /300 body words/);
  assert.equal(next.workOrder.knowledgeConfirmedByUser, true);
  assert.equal(next.status, 'ready_to_dispatch');
  assert.equal(next.id, m.id);
  assert.deepEqual(restore(next), JSON.parse(JSON.stringify(next)));
  assert.equal(restore({...m,nextWaveIndex:1}).workOrder.targetWordCount, 2000);
  assert.equal(restore({...m,workOrder:{...m.workOrder,targetWordCount:800}}).workOrder.targetWordCount, 800);
});
test('direct intake recognizes hyphenated English lengths', () => {
  assert.equal(createMissionFromInput({prompt:'Write a 300-word English essay.'}).workOrder.targetWordCount, 300);
});
