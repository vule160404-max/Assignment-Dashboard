import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createMissionFromInput, resolveMissionClarifications, runMissionPipeline } from '../../src/lib/dispatchRoom/orchestrator';
import { buildMissionPipeline } from '../../src/lib/dispatchRoom/workspaceOverview';
import { DeliveryDeskCard } from '../../src/components/admin/dispatchRoom/DispatchMessageCards';
import type { DispatchApi } from '../../src/lib/dispatchRoom/dispatchApi';
const command = 'humanize bài này';
const body = 'Customers at the local market described how seasonal changes affected their shopping. Several households kept a written list of prices and compared fresh produce from different vendors before deciding what to purchase for dinner.';
const input = () => createMissionFromInput({prompt: command});

test('asks for real text and accepts a pasted clarification', () => {
  const m = input();
  assert.equal(m.status, 'awaiting_clarification');
  assert.equal(m.readiness.questions[0].field, 'integrityText');
  assert.equal(resolveMissionClarifications(m, { integrityText: command }).readiness.ready, false);
  assert.equal(resolveMissionClarifications(m, { integrityText: body }).readiness.ready, true);
  assert.equal(createMissionFromInput({prompt: Array(12).fill(command).join(' ')}).readiness.ready, false);
});

test('scans pasted prose without keys and renders a downloadable local report', async () => {
  const m = createMissionFromInput({prompt: `${command}\n${body}`});
  const result = await runMissionPipeline(m, {api: {} as DispatchApi});
  assert.equal(result.status, 'completed', JSON.stringify(result.messages.slice(-2)));
  assert.equal(result.blackboard.integritySummary?.plagiarismStatus, 'not_measured');
  assert.equal(result.blackboard.exports.length, 1);
  const file = result.blackboard.exports[0];
  const report = await (await fetch(file.dataUrl)).text();
  assert.match(report, /Tương đồng.*chưa đo/i);
  const html = renderToStaticMarkup(createElement(DeliveryDeskCard, {mission: result,onOpenDataLab() {}, onOpenAiWriter() {}}));
  assert.match(html, /đoạn cần rà soát/i);
  assert.match(html, /download=/);
  const view = buildMissionPipeline(result);
  assert.deepEqual(view.steps.map(s => s.label), ['Tiếp nhận','Quét cục bộ','Kết quả']);
  assert.equal(view.completedSteps, 3);
});

test('reads attached prose and retains a writer session through the editor path', async () => {
  const m = createMissionFromInput({prompt: command, uploadedFiles: [{id: 'a',name: 'draft.txt',mimeType: 'text/plain',textContent: body,wordCount: 34}]});
  assert.equal(m.readiness.ready, true);
  const section = {id: 'sec',title: 'Findings',content: body};
  const session = {outline: [section]} as NonNullable<typeof m.blackboard.writerSession>;
  const result = await runMissionPipeline({...m, blackboard: {...m.blackboard, writerSession: session}}, {api: {} as DispatchApi});
  assert.equal(result.status, 'completed', JSON.stringify(result.messages.slice(-2)));
  assert.deepEqual(result.blackboard.writerSession?.outline, [section]);
  assert.equal(result.blackboard.integritySummary?.roundsRun, 0);
  assert.equal(result.blackboard.exports.length, 1);
});

test('rechecks legacy ready missions with no manuscript before running workers', async () => {
  const m = input();
  m.readiness = {...m.readiness, ready: true, questions: [], blockingReasons: []};
  m.status = 'ready_to_dispatch';
  const result = await runMissionPipeline(m, {api: {} as DispatchApi});
  assert.equal(result.status, 'awaiting_clarification');
  assert.equal(result.readiness.questions[0]?.field, 'integrityText');
});
