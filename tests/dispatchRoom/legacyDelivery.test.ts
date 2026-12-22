import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createMissionFromInput } from '../../src/lib/dispatchRoom/orchestrator';
import { buildDeterministicBlueprint } from '../../src/lib/dispatchRoom/cognitiveDispatcher';
import { ClarificationGateCard, DeliveryDeskCard } from '../../src/components/admin/dispatchRoom/DispatchMessageCards';

test('restored research with stripped Word bytes offers a fresh export from saved manuscript', () => {
  const mission = createMissionFromInput({prompt: 'Write a research paper on online purchasing behavior'});
  mission.workOrder.playbookId = 'full_research_dag';
  mission.status = 'completed';
  const board = mission.blackboard;
  board.writerSession = {outline: [{id: 'introduction', title: 'Introduction', content: 'Final edited content'}]} as NonNullable<typeof board.writerSession>;
  board.exports = [{id:'word', fileName:'Research.docx', label:'Word', createdBy:'word_formatter', mimeType:'application/vnd.openxmlformats-officedocument.wordprocessingml.document', sizeBytes:378446, dataUrl:''}];
  const render = () => renderToStaticMarkup(createElement(DeliveryDeskCard, {mission, onOpenDataLab() {}, onOpenAiWriter() {}}));
  assert.match(render(), /Xuất lại Word/);
  board.writerSession = undefined;
  assert.doesNotMatch(render(), /Xuất lại Word/);
});

test('dataset gate exposes original rubric evidence before data selection', () => {
  const mission = createMissionFromInput({prompt:'Research methodology'});
  mission.workOrder.blueprint = {
    ...buildDeterministicBlueprint({prompt:'Research methodology', uploadedFiles:[]}),
    rubricCriteria: ['Q1. Introduction'],
    rubricLocations: [{criterion:'Q1. Introduction', fileName:'MNS1052.pdf', line:12, page:2}],
  };
  mission.readiness.questions = [{id:'data',question:'CSV',field:'dataset',reason:'Upload',options:[]}];
  const html = renderToStaticMarkup(createElement(ClarificationGateCard, {mission, onSubmitAnswers() {}}));
  assert.match(html, /MNS1052.pdf/);
  assert.match(html, /Q1. Introduction/);
});

test('saved integrity report distinguishes uploaded documents from the short prompt', () => {
  const mission = createMissionFromInput({prompt:'humanize bài này'});
  mission.blackboard.uploadedFiles = [{id:'lotus',name:'LotusFresh.docx',wordCount:1500,textContent:'... ',mimeType:'application/vnd.openxmlformats-officedocument.wordprocessingml.document'}];
  mission.blackboard.integritySummary = {aiPercent:50,plagiarismStatus:'not_measured',hixEligibleParagraphs:[], flaggedParagraphCount:2,summaryHeadline:'Local scan'};
  const html = renderToStaticMarkup(createElement(DeliveryDeskCard, {mission,onOpenDataLab() {},onOpenAiWriter() {}}));
  assert.match(html, /LotusFresh.docx/);
});

test('a legacy plan with scored questions but no separate rubric identifies the source lines before CSV', () => {
  const mission = createMissionFromInput({prompt:'Research methodology'});
  const heading = 'Q1. Introduction: Topic Importance, Research Question, and Literature Review';
  const pdf = {id:'exam', name:'MNS1052.pdf', mimeType:'application/pdf', wordCount:30,
    textContent:`Research methodology\n${heading} (2 marks)\nQ2. Data Collection (2 marks)\nQ3. Methodology (2 marks)\nQ4. Results (2 marks)\nQ5. Policy Implications and Conclusion (2 marks)`};
  mission.blackboard.uploadedFiles = [pdf];
  const blueprint = buildDeterministicBlueprint({prompt:'', uploadedFiles:[pdf]});
  blueprint.rubricCriteria = [];
  blueprint.rubricLocations = [];
  mission.workOrder.blueprint = blueprint;
  const html = renderToStaticMarkup(createElement(ClarificationGateCard, {mission,onSubmitAnswers() {}}));
  assert.match(html, /MNS1052.pdf/);
  assert.match(html, /dòng 2/);
  assert.match(html, /Q5. Policy Implications/);
  assert.deepEqual(blueprint.rubricCriteria, []);
});
