import test from 'node:test';
import assert from 'node:assert/strict';
import { buildDeterministicBlueprint as build } from '../../src/lib/dispatchRoom/cognitiveDispatcher';
import { createMissionFromInput as create } from '../../src/lib/dispatchRoom/orchestrator';
import { reviewManuscript } from '../../src/lib/dispatchRoom/manuscriptReview';
import { createSessionFromWorkOrder as seed } from '../../src/lib/dispatchRoom/specialistWorkers';
const prompt = `Write approximately 2,000 words and no more than 2,500 words.
1. Explain the case. (CLO1, CLO2; 15 marks)
Define the problem.
2. Plan the response. (CLO3; 25 marks)
Present the two SMART goals and their cascade in a concise table.
Instructions
Submit individually.
Assessment criteria and numerical marking rubric
Task / outcomes
Assessment criteria and allocation
Marks
1. Context
Reasoning (7); Analysis (8).
15
2. Plan
Goal selection (13); Measures (12).
25`;
const bp = build({ prompt, uploadedFiles: [] });
test('do not mistake numeric rubric rows for more questions', () => {
  assert.deepEqual(
    bp.exactSections.filter((s) => s.targetWords).map((s) => s.markWeight),
    [15, 25],
  );
  assert.deepEqual(bp.exactSections[1].mandatoryElements, [
    'Present the two SMART goals and their cascade in a concise table.',
  ]);
});
test('allocated criteria retain source line and task even with tabular input', () => {
  for (const text of [
    prompt,
    prompt.replace(
      '1. Context\nReasoning (7); Analysis (8).\n15',
      '| 1. Context | Reasoning (7); Analysis (8). | 15 |',
    ),
  ]) {
    const plan = build({ prompt: text, uploadedFiles: [] });
    assert.equal(plan.rubricCriteria?.length, 4);
    assert.equal(plan.exactSections[0].rubricCriteria?.length, 2);
    assert.match(plan.exactSections[1].rubricCriteria?.join(' ') ?? '', /Measures/);
    assert.ok(plan.rubricLocations?.every((l) => l.line));
  }
});
test('approximate target and separate hard maximum survive review', () => {
  assert.equal(bp.targetWordCount, 2000);
  assert.equal(bp.wordRange?.max, 2500);
  assert.equal(bp.wordPolicy?.kind, 'hard');
});
import { buildMissionPipeline } from '../../src/lib/dispatchRoom/workspaceOverview';
import { createLiveDispatchApi } from '../../src/lib/dispatchRoom/liveDispatchApi';
import * as ai from '../../src/lib/aiWriterClient';
test('format progress explicitly states that the brief has not been checked', () => {
  const mission = create({ prompt: 'Format Word' });
  mission.workOrder.playbookId = 'express_format';
  assert.match(JSON.stringify(buildMissionPipeline(mission).statusChips), /Chưa đối chiếu đề/i);
});
test('a table unrelated to a quantified assignment is still a blocker after two claimed repairs', async () => {
  const { workOrder, blackboard } = create({ prompt, blueprint: bp });
  const s = seed(workOrder, blackboard);
  s.outline = bp.exactSections
    .slice(0, 2)
    .map((x, i) => ({
      ...s.outline[0],
      title: x.title,
      id: 'section' + i,
      content:
        'A discussion of the case. '.repeat(6) +
        (i ? '\n\n| City | Country |\n|---|---|\n| Paris | France |' : ''),
    }));
  const { runRubricAuditorWorker } = await import('../../src/lib/dispatchRoom/specialistWorkers');
  const { summary } = await runRubricAuditorWorker(workOrder, { ...blackboard, writerSession: s }, {
    auditPaper: async () => ({ issues: [] }),
    patchSection: async () => ({ applied: true, fixedCount: 42, content: s.outline[1].content }),
  } as any);
  assert.ok(summary.blockers?.some((x) => /SMART/.test(x)));
  assert.equal(summary.patchedCount, 0);
});
test('a combined course title and code does not bleed administrative data into the assignment title', () => {
  const plan = build({
    prompt: 'Write this assignment',
    uploadedFiles: [
      {
        id: 'f',
        name: 'question.docx',
        mimeType: 'text/plain',
        wordCount: 40,
        textContent:
          'Course Title / Course Code: Service Operations / XY101; Academic Program Type: ABC Exam Session: X\n1. Analyse utilisation (5 marks)',
      },
    ],
  });
  assert.equal(plan.academicTitle, 'Service Operations');
});
test('the real dispatch adapter sends structural repairs for revision instead of ignoring them', async (t) => {
  const { workOrder, blackboard } = create({ prompt, blueprint: bp });
  const s = seed(workOrder, blackboard);
  s.outline = [{ ...s.outline[0], id: 'a', title: 'Plan', targetWords: 200, content: 'Original argument.' }];
  const api = createLiveDispatchApi(ai.loadAiChatbotSettings(), []);
  const seen: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, opts: RequestInit) => {
    assert.equal(url, '/api/ai/generate');
    seen.push(JSON.parse(String(opts.body)).userPrompt);
    return new Response(
      JSON.stringify({
        text: 'Original argument. Two proposed targets.\n<<<CHANGE_LOG>>>\nĐã bổ sung bảng.',
      }),
    );
  });
  const fixed = await api.patchSection(s, 'a', [
    {
      id: 'required_table_a',
      category: 'completeness',
      title: 'Table',
      detail: 'Provide SMART goals.',
      sectionId: 'a',
      sectionTitle: 'Plan',
      severity: 'critical',
      autoFixable: true,
    },
  ]);
  assert.equal(seen.length, 1);
  assert.match(seen[0], /SMART/);
  assert.equal(fixed.applied, true);
});

import { buildReviewMatrix } from '../../src/lib/dispatchRoom/independentReview';
import { buildAndReadDocx } from './realDocx';
import JSZip from 'jszip';
test('re-evaluate structural evidence on the final edited content and read back an actual DOCX', async () => {
  const { workOrder, blackboard } = create({ prompt, blueprint: bp });
  const s = seed(workOrder, blackboard);
  s.outline = bp.exactSections
    .slice(0, 2)
    .map((x, i) => ({
      ...s.outline[0],
      title: x.title,
      id: 'section' + i,
      content: 'The reasoning rests on a proposed goal selection for improving resource allocation. '.repeat(
        5,
      ),
    }));
  const review = () => reviewManuscript(workOrder, s).blockers.some((msg) => msg.includes('SMART'));
  const body = s.outline[1].content;
  assert.equal(review(), true);
  s.outline[1].content +=
    '\n\n| Top goal | Department | Team | Deadline |\n|---|---|---|---|\n| Cut waste by 10% | Purchasing | Daily counts | Week 5 |\n| Cut delays by 20% | Delivery | Route review | Week 6 |';
  assert.equal(review(), false);
  const doc = await buildAndReadDocx(s);
  const zip = await JSZip.loadAsync(Buffer.from(doc.dataUrl.split(',')[1], 'base64'));
  const xml = await zip.file('word/document.xml')!.async('string');
  assert.match(xml, /<w:tbl>/);
  assert.match(xml, /Route review/);
  s.outline[1].content = body;
  assert.equal(review(), true);
});
test('allocated points appear with the matching criterion in independent review', () => {
  const { workOrder, blackboard } = create({ prompt, blueprint: bp });
  const s = seed(workOrder, blackboard);
  assert.deepEqual(
    buildReviewMatrix(workOrder, s).map((row) => row.weight),
    ['7 điểm', '8 điểm', '13 điểm', '12 điểm'],
  );
});

test('terminal table reserves a one-point paragraph and allocates more room for long text', async () => {
  const { workOrder, blackboard } = create({prompt, blueprint: bp});
  const s = seed(workOrder, blackboard);
  s.outline = [{...s.outline[0], title:'Plan', content:'| Task | Responsibility | Owner | Timing | Indicator | Outcome |\n|---|---|---|---|---|---|\n| Audit | Fiscal | Finance | Today | Cost | '+ 'Pause if projected spending exceeds the approved limit. '.repeat(6)+'|'}];
  const doc=await buildAndReadDocx(s);
  const zip=await JSZip.loadAsync(Buffer.from(doc.dataUrl.split(',')[1], 'base64'));
  const xml=await zip.file('word/document.xml')!.async('string');
  const widths=Array.from(xml.matchAll(/<w:gridCol w:w="(\d+)"/g), m=>Number(m[1]));
  assert.equal(widths.length,6);
  assert.ok(widths[5]>=1.5*widths[3]);
  assert.equal(widths.reduce((a,b)=>a+b,0),Number(xml.match(/<w:tblW w:w="(\d+)"/)![1]));
  for (const row of xml.matchAll(/<w:tr>[\s\S]*?<\/w:tr>/g)) assert.deepEqual(Array.from(row[0].matchAll(/<w:tcW w:w="(\d+)"/g),m=>Number(m[1])),widths);
  assert.match(xml.slice(xml.lastIndexOf('</w:tbl>')), /w:after="0" w:line="20" w:lineRule="exact"/);
});

test('export preserves adjacent multiplication operators and genuine emphasis',async()=>{
 const {workOrder,blackboard}=create({prompt,blueprint:bp});
 const s=seed(workOrder,blackboard);
 const math='The probability is (2/5)*(3/10) = 0.12. The sample size is 2*3 = 6.';
 s.outline=[{...s.outline[0],title:'Calculation',content:math+'\nThe checks are *independent* and **required**.\nTwo products are (2)*(3) and (4)*(5).'}];
 const doc=await buildAndReadDocx(s);
 const zip=await JSZip.loadAsync(Buffer.from(doc.dataUrl.split(',')[1],'base64'));
 const xml=await zip.file('word/document.xml')!.async('string');
 const text=[...xml.matchAll(/<w:t(?: [^>]*)?>(.*?)<\/w:t>/gs)].map(m=>m[1]).join('');
 assert.ok(text.includes(math),text.slice(-450));
 assert.ok(text.includes('Two products are (2)*(3) and (4)*(5).'));
 assert.ok(text.includes('The checks are independent and required.'));
});
