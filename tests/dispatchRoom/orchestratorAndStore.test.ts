import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createMissionFromInput,
  runMissionPipeline,
} from '../../src/lib/dispatchRoom/orchestrator';
import {
  loadLocalMissions,
  saveLocalMissions,
  sanitizeMissionForPersistence,
} from '../../src/lib/dispatchRoom/missionStore';
import { loadBuiltInStarterSecondBrainIndex } from '../../src/lib/secondBrain/starterVault';
import { DEFAULT_AI_SETTINGS } from '../../src/components/admin/writer/types';
import type { DispatchApi } from '../../src/lib/dispatchRoom/dispatchApi';
import type { CroppedVisualAsset, DispatchMission } from '../../src/lib/dispatchRoom/types';

const PNG_1PX =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

function makeMockApi(trace: string[]): DispatchApi {
  return {
    profile: DEFAULT_AI_SETTINGS.profiles.perplexity,
    researchProfile: DEFAULT_AI_SETTINGS.profiles.perplexity,
    skills: [],
    callAi: async () => 'not-json-fallback',
    researchSources: async () => {
      trace.push('source_start');
      await new Promise((r) => setTimeout(r, 25));
      trace.push('source_end');
      return '1. Parasuraman et al. (1988). SERVQUAL. https://doi.org/10.1016/s0022-4359(99)80001-0';
    },
    generateOutline: async () => {
      trace.push('outline');
      return [
        {
          id: 's1',
          order: 1,
          title: '1. Mở đầu',
          headingLevel: 'h1',
          targetWords: 400,
          guidanceNotes: 'Mở đầu',
          content: '',
          status: 'idle',
        },
        {
          id: 's2',
          order: 2,
          title: '2. Kết quả phân tích SPSS',
          headingLevel: 'h1',
          targetWords: 1200,
          guidanceNotes: 'Phân tích số liệu',
          content: '',
          status: 'idle',
        },
      ];
    },
    generateSection: async (_sess, secId) => {
      trace.push(`write_${secId}`);
      return `Nội dung chi tiết cho ${secId} với N = 120 và [FIGURE: IMG_1].`;
    },
    calibrateWordCount: async () => ({
      adjusted: false,
      beforeBodyWords: 1600,
      afterBodyWords: 1600,
    }),
    auditPaper: async () => {
      trace.push('audit');
      return { issues: [] };
    },
    patchSection: async (_sess, _id) => ({
      applied: false,
      content: '',
      fixedCount: 0,
    }),
    analyzeIntegrity: async () => ({
      overallAiPercent: 12,
      overallSimilarityPercent: 4,
      totalWords: 1600,
      sentences: [],
    }),
    buildDocx: async () => {
      trace.push('buildDocx');
      return {
        fileName: 'Final_SERVQUAL.docx',
        mimeType:
          'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        dataUrl: 'data:application/octet-stream;base64,UEsDBBQ=',
        sizeBytes: 1234,
      };
    },
    formatRawDocx: async (f) => {
      trace.push('formatRawDocx');
      return {
        fileName: `Formatted_${f.name}`,
        mimeType:
          'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        dataUrl: 'data:application/octet-stream;base64,UEsDBBQ=',
        sizeBytes: 999,
        auditNotes: ['OK'],
      };
    },
    formatPlainTextToDocx: async (_t, name) => ({
      fileName: `Formatted_${name}`,
      mimeType:
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      dataUrl: 'data:application/octet-stream;base64,UEsDBBQ=',
      sizeBytes: 888,
      auditNotes: ['OK'],
    }),
    distillNote: async () => ({
      title: 'Note',
      suggestedVaultPath: '06_Distilled_Exemplars/Note.md',
      markdownContent: '# Note',
    }),
  };
}

function fakeCropTables(): Promise<CroppedVisualAsset[]> {
  return Promise.resolve([
    {
      id: 't1',
      tag: 'IMG_1',
      fileName: 'table-1-cronbach.png',
      caption: 'Bảng 1. Cronbach Alpha',
      sourceKind: 'datalab_table_crop',
      mimeType: 'image/png',
      dataUrl: PNG_1PX,
      width: 600,
      height: 300,
      sizeBytes: 100,
    },
  ]);
}

test('Orchestrator runs Wave 2 (data_specialist || source_hunter) in parallel, pauses after outline when requested, and resumes to completion', async () => {
  const trace: string[] = [];
  const vault = loadBuiltInStarterSecondBrainIndex();
  const mission = createMissionFromInput({
    prompt:
      'Viết tiểu luận tiếng Việt 2000 từ chuẩn APA về chất lượng dịch vụ SERVQUAL kèm chạy dữ liệu khảo sát SPSS mô phỏng N = 120 để luyện tập.',
    uploadedFiles: [],
    vaultSnapshot: vault,
    pauseAfterOutline: true,
  });

  assert.equal(mission.status, 'ready_to_dispatch');
  const updates: DispatchMission[] = [];
  let sawHandoff = false;

  const paused = await runMissionPipeline(mission, {
    api: makeMockApi(trace),
    vaultSnapshot: vault,
    dataDepsOverride: {
      cropTables: async () => {
        trace.push('data_crop');
        await new Promise((r) => setTimeout(r, 25));
        return fakeCropTables();
      },
      renderCharts: () => [],
      persist: () => undefined,
    },
    onMissionUpdate: (snap) => {
      updates.push(snap);
      if (snap.activeHandoffs.length > 0) sawHandoff = true;
    },
  });

  assert.equal(paused.status, 'awaiting_outline_approval');
  assert.ok(paused.nextWaveIndex >= 3);
  assert.ok(paused.blackboard.dataBundle);
  assert.ok(paused.blackboard.sourceBundle);
  assert.ok(paused.blackboard.outlineSections && paused.blackboard.outlineSections.length === 2);
  assert.ok(sawHandoff, 'Must emit animated packet handoff between waves');
  // Wave 2 parallelism: both source_start and data_crop occurred before outline
  assert.ok(trace.indexOf('source_start') < trace.indexOf('outline'));
  assert.ok(trace.indexOf('data_crop') < trace.indexOf('outline'));
  assert.ok(!trace.includes('write_s1'), 'Must not start writing before outline approval');

  // Resume from outline checkpoint
  const completed = await runMissionPipeline(paused, {
    api: makeMockApi(trace),
    vaultSnapshot: vault,
    onMissionUpdate: (snap) => updates.push(snap),
  });

  assert.equal(completed.status, 'completed');
  assert.ok(trace.includes('write_s1'));
  assert.ok(trace.includes('audit'));
  assert.ok(trace.includes('buildDocx'));
  assert.ok(completed.blackboard.exports.some((e) => e.fileName.endsWith('.docx')));
  assert.ok(completed.blackboard.exports.some((e) => e.fileName.endsWith('.csv')));
});

test('Orchestrator runs express_format with only chief_dispatcher + word_formatter while other 8 seats stay skipped', async () => {
  const trace: string[] = [];
  const mission = createMissionFromInput({
    prompt: 'Format chuẩn hóa file Word theo chuẩn Đại học Kinh tế Quốc dân NEU',
    uploadedFiles: [
      {
        id: 'f1',
        name: 'TieuLuan.docx',
        mimeType:
          'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        textContent: 'Nội dung tiểu luận',
        wordCount: 500,
        rawBase64: 'UEsDBBQ=',
      },
    ],
  });

  const done = await runMissionPipeline(mission, {
    api: makeMockApi(trace),
    vaultSnapshot: null,
  });

  assert.equal(done.status, 'completed');
  assert.equal(done.agents.word_formatter.status, 'completed');
  assert.equal(done.agents.academic_writer.status, 'skipped');
  assert.equal(done.agents.data_specialist.status, 'skipped');
  assert.ok(done.blackboard.exports.some((e) => e.fileName === 'Formatted_TieuLuan.docx'));
});

test('missionStore sanitizes large base64 payloads and persists cleanly to storage adapter', () => {
  const mission = createMissionFromInput({
    prompt: 'Chạy SPSS hồi quy cho 100 phiếu chất lượng dịch vụ',
    uploadedFiles: [
      {
        id: 'u1',
        name: 'huge.docx',
        mimeType: 'application/octet-stream',
        textContent: 'short text',
        wordCount: 2,
        rawBase64: 'A'.repeat(200_000),
      },
    ],
  });

  const sanitized = sanitizeMissionForPersistence(mission);
  assert.equal(sanitized.blackboard.uploadedFiles[0].rawBase64, undefined);

  const mem = new Map<string, string>();
  const storage = {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => {
      mem.set(k, v);
    },
  };
  saveLocalMissions([mission], storage);
  const loaded = loadLocalMissions(storage);
  assert.equal(loaded.length, 1);
  assert.equal(loaded[0].id, mission.id);
});
