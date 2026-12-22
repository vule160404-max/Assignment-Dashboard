import { buildAndReadDocx } from './realDocx';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createMissionFromInput } from '../../src/lib/dispatchRoom/orchestrator';
import {
  createSessionFromWorkOrder,
  runRubricAuditorWorker,
  runWordFormatterWorker,
} from '../../src/lib/dispatchRoom/specialistWorkers';
import type { DispatchApi } from '../../src/lib/dispatchRoom/dispatchApi';
import JSZip from 'jszip';

for (const solved of [true, false]) {
  test(`Recheck the actual missing requirement after a claimed fix, resolved=${solved}`, async () => {
    const { workOrder, blackboard } = createMissionFromInput({
      prompt: 'Write a financial report comparing all three years in one section.',
    });
    let attempts = 0;
    const api = {
      auditPaper: async (session) => ({
        issues: session.outline[0]?.content.includes('Year three')
          ? []
          : [
              {
                id: 'third',
                title: 'Third year missing',
                detail: 'Compare all years',
                category: 'completeness',
                severity: 'critical',
                autoFixable: true,
                sectionId: 'finance',
              },
            ],
      }),
      patchSection: async (session) => ({
        applied: true,
        fixedCount: 1,
        content:
          session.outline[0].content +
          (++attempts === 2 && solved ? ' Year three.' : ' Still incomplete.'),
      }),
      buildDocx: buildAndReadDocx,
    } satisfies Partial<DispatchApi> as unknown as DispatchApi;
    const seed = createSessionFromWorkOrder(workOrder, blackboard);
    blackboard.writerSession = {
      ...seed,
      outline: [
        {
          ...seed.outline[0],
          id: 'finance',
          title: 'Forecast',
          content: 'Year one and year two. '.repeat(5),
        },
      ],
    };
    const result = await runRubricAuditorWorker(workOrder, blackboard, api);
    const [doc] = await runWordFormatterWorker(
      workOrder,
      { ...blackboard, writerSession: result.session, auditSummary: result.summary },
      api,
    );
    const zip = await JSZip.loadAsync(doc.dataUrl!.split(',')[1], { base64: true });
    const xml = await zip.file('word/document.xml')!.async('text');
    assert.equal(attempts, 2);
    assert.equal(result.summary.patchedCount, solved ? 1 : 0);
    assert.ok(!xml.includes('Still incomplete.'), 'a failed change must not overwrite the original prose');
    assert.equal(result.summary.reviewerFindings?.length, solved ? 0 : 1);
    assert.equal(xml.includes('Year three'), solved);
    if (!solved) assert.match(doc.label, /nháp/i);
  });
}
