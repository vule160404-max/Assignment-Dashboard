import assert from 'node:assert/strict';
import test from 'node:test';
import { createMissionFromInput } from '../../src/lib/dispatchRoom/orchestrator';
import { buildDeterministicBlueprint } from '../../src/lib/dispatchRoom/cognitiveDispatcher';
import {
  createSessionFromWorkOrder,
  runRubricAuditorWorker,
  runWordFormatterWorker,
} from '../../src/lib/dispatchRoom/specialistWorkers';
import type { DispatchApi } from '../../src/lib/dispatchRoom/dispatchApi';

for (const only of [true, false]) {
  test(`Format worker respects an explicit DOCX-only request (only=${only})`, async () => {
    const { workOrder, blackboard } = createMissionFromInput({
      prompt: only ? 'Format Word. Chỉ xuất DOCX từ tệp đính kèm.' : 'Format Word',
      uploadedFiles: [
        {
          id: 'f',
          name: 'sample.docx',
          mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          wordCount: 1,
          textContent: 'Example',
          rawBase64: 'ZmlsZQ==',
        },
      ],
    });
    const api = {
      formatRawDocx: async () => ({
        fileName: 'out.docx',
        dataUrl: '',
        mimeType: 'application/octet-stream',
        sizeBytes: 1,
        risContent: 'RIS',
        bibContent: 'BIB',
        auditNotes: [],
      }),
    } as unknown as DispatchApi;
    const items = await runWordFormatterWorker(workOrder, blackboard, api);
    assert.deepEqual(
      items.map((item) => item.fileName),
      only ? ['out.docx'] : ['out.docx', 'sample_references.ris', 'sample_references.bib'],
    );
  });
}

for (const mode of ['incomplete', 'repaired', 'complete']) {
  const complete = mode === 'complete';
  test(`Audit detects a missing mandatory table in its own section (${mode})`, async () => {
    const prompt = 'Write the management report with a plan.';
    const blueprint = buildDeterministicBlueprint({ prompt, uploadedFiles: [] });
    blueprint.sectionsPrescribed = true;
    blueprint.exactSections = [
      {
        id: 'plan',
        title: 'Planning',
        headingLevel: 'h1',
        targetWords: 100,
        mandatoryElements: ['Present the two goals and their cascade in a concise table.'],
        rubricCriteria: [],
      },
      {
        id: 'kpi',
        title: 'Controls',
        headingLevel: 'h1',
        targetWords: 100,
        mandatoryElements: [
          'Present the four KPIs in a concise table showing what will be measured and why it matters.',
          'Present this as a 90-day action-plan table.',
        ],
        rubricCriteria: [],
      },
      {
        id: 'ideas',
        title: 'Recommendations',
        headingLevel: 'h1',
        targetWords: 100,
        mandatoryElements: ['Do not include a table.'],
        rubricCriteria: [],
      },
    ];
    const { workOrder, blackboard } = createMissionFromInput({ prompt, blueprint });
    const session = createSessionFromWorkOrder(workOrder, blackboard);
    const table = '| Item | Target |\n| --- | --- |\n| Time | Shorter |';
    const kpis =
      '| KPI | Measurement | Why |\n|---|---|---|\n| Time | Minutes | Speed |\n| Cost | Dollars | Budget |\n| Sales | Units | Demand |\n| Returns | Count | Quality |';
    const outline = blueprint.exactSections.map((s, i) => ({
      ...session.outline[0],
      id: 'gen' + i,
      title: s.title,
      content:
        'Managers should improve coordination. '.repeat(6) +
        '\n\n' +
        [complete ? table : '', complete ? kpis + '\n\n' + table : kpis, ''][i],
    }));
    let attempts = 0;
    const api = {
      auditPaper: async () => ({ issues: [] }),
      patchSection: async (_s: unknown, id: string) => {
        attempts++;
        return {
          applied: true,
          fixedCount: 1,
          content:
            mode === 'repaired'
              ? outline.find((s) => s.id === id)!.content + '\n\n' + table
              : 'A table will be included later.',
        };
      },
    } as unknown as DispatchApi;
    const result = await runRubricAuditorWorker(
      workOrder,
      { ...blackboard, writerSession: { ...session, outline } },
      api,
    );
    const missing = result.summary.reviewerFindings?.filter((f) => /Thiếu bảng bắt buộc/.test(f)) ?? [];
    assert.equal(attempts, complete ? 0 : mode === 'repaired' ? 2 : 4);
    assert.equal(missing.length, mode === 'incomplete' ? 2 : 0);
    if (mode === 'incomplete')
      assert.ok(missing.some((f) => f.includes('Planning')) && missing.some((f) => f.includes('Controls')));
  });
}
