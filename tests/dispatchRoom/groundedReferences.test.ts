import { reviewManuscript } from '../../src/lib/dispatchRoom/manuscriptReview';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createMissionFromInput } from '../../src/lib/dispatchRoom/orchestrator';
import {
  createSessionFromWorkOrder,
  runAcademicWriterWorker,
} from '../../src/lib/dispatchRoom/specialistWorkers';
import type { DispatchApi } from '../../src/lib/dispatchRoom/dispatchApi';
import { buildAndReadDocx } from './realDocx';
import JSZip from 'jszip';
test('never generate an unsupported bibliography when the writing job has no sources', async () => {
  const { workOrder, blackboard } = createMissionFromInput({
    prompt: 'Write an analysis with references.',
  });
  const s = createSessionFromWorkOrder(workOrder, blackboard);
  s.outline = ['Analysis', 'References'].map((title, i) => ({
    ...s.outline[0],
    id: 'x' + i,
    title,
    content: '',
    targetWords: i ? 0 : 180,
    status: 'idle',
  }));
  blackboard.writerSession = s;
  const calls: string[] = [];
  const api = {
    generateSection: async (_s: unknown, id: string) => {
      calls.push(id);
      return id === 'x1'
        ? 'Fabricated, X. (2021). Imaginary article. Unknown Press.'
        : 'We lack sufficient evidence to evaluate the proposition.';
    },
  } as unknown as DispatchApi;
  const output = await runAcademicWriterWorker(workOrder, blackboard, api);
  assert.deepEqual(calls, ['x0']);
  assert.ok(output.outline.every((row) => row.content.trim()));
  assert.ok(reviewManuscript(workOrder, output).blockers.some((v) => /tài liệu tham khảo/i.test(v)));
  assert.ok(
    !reviewManuscript(
      { ...workOrder, rawPrompt: 'Write an analysis without references.' },
      output,
    ).blockers.some((v) => /tài liệu tham khảo/i.test(v)),
  );
  assert.ok(
    !reviewManuscript({ ...workOrder, rawPrompt: 'Write a short summary.' }, output).blockers.some((v) =>
      /tài liệu tham khảo/i.test(v),
    ),
  );
  const doc = await buildAndReadDocx(output);
  const zip = await JSZip.loadAsync(Buffer.from(doc.dataUrl.split(',')[1], 'base64'));
  assert.doesNotMatch(
    await zip.file('word/document.xml')!.async('text'),
    /Fabricated|Imaginary article/,
  );
});

test('retain existing reference text when resuming without a new search', async () => {
  const { workOrder, blackboard } = createMissionFromInput({
    prompt: 'Write an analysis with references.',
  });
  const s = createSessionFromWorkOrder(workOrder, blackboard);
  const existing = 'Author. (1990). A book provided by the user.';
  s.outline = ['Analysis', 'References'].map((title, i) => ({
    ...s.outline[0],
    id: String(i),
    title,
    content: i ? existing : '',
    status: 'idle',
    targetWords: i ? 0 : 80,
  }));
  blackboard.writerSession = s;
  const api = {
    generateSection: async () => 'A short response to the question.',
  } as unknown as DispatchApi;
  const result = await runAcademicWriterWorker(workOrder, blackboard, api);
  assert.equal(result.outline[1].content, existing);
  assert.ok(!reviewManuscript(workOrder, result).blockers.some((x) => /tài liệu tham khảo/i.test(x)));
});
