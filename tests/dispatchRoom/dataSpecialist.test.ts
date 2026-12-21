import test from 'node:test';
import assert from 'node:assert/strict';
import { runDataSpecialist } from '../../src/lib/dispatchRoom/dataSpecialistWorker';
import { buildWorkOrderFromPromptAndFiles } from '../../src/lib/dispatchRoom/chiefDispatcher';
import type { CroppedVisualAsset } from '../../src/lib/dispatchRoom/types';

const PNG_1PX =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

function fakeCrop(prefix: string): CroppedVisualAsset[] {
  return [1, 2].map((n) => ({
    id: `${prefix}_${n}`,
    tag: `IMG_${n}`,
    fileName: `${prefix}_${n}.png`,
    caption: `${prefix} ${n}`,
    sourceKind: 'datalab_table_crop' as const,
    mimeType: 'image/png' as const,
    dataUrl: PNG_1PX,
    width: 10,
    height: 10,
    sizeBytes: 70,
  }));
}

const SURVEY_TEXT = `Câu 1. Anh/Chị đồng ý tham gia khảo sát? (Trắc nghiệm - 1 lựa chọn)
Tôi đồng ý

Câu 2. Anh/Chị thuộc nhóm nào? (Trắc nghiệm - 1 lựa chọn)
Cá nhân
Doanh nghiệp

Câu 3. Công cụ nào anh/chị dùng? (Hộp kiểm - Chọn tối đa 2 phương án)
Canva
Photoshop
Illustrator`;

test('Data Specialist drives real Google Form pipeline: parse -> simulate N -> CSV -> cropped cards', async () => {
  const store = new Map<string, string>();
  let aiCalls = 0;
  const order = buildWorkOrderFromPromptAndFiles({
    prompt: `Chạy khảo sát Google Form mô phỏng 12 người tham gia để luyện tập.\n${SURVEY_TEXT}`,
    uploadedFiles: [],
  });
  assert.equal(order.dataSpec.mode, 'google_form');
  assert.equal(order.dataSpec.sampleSize, 12);

  const bundle = await runDataSpecialist(
    order,
    { obsidianContext: '', briefText: order.rawPrompt },
    {
      callAi: async ({ userPrompt }) => {
        aiCalls += 1;
        const m = userPrompt.match(/EXACTLY (\d+) DISTINCT/);
        const n = Number(m?.[1] || 1);
        const responses = Array.from({ length: n }, (_, i) => ({
          personaTag: `Persona ${i}`,
          answers: Object.fromEntries(
            (userPrompt.match(/"id": "([^"]+)"/g) || []).map((s, qi) => {
              const id = s.replace(/"id": "|"/g, '');
              return [id, qi === 2 ? [0, 1] : i % 2];
            })
          ),
        }));
        return JSON.stringify({ responses });
      },
      renderFormCards: async (summaries) =>
        summaries.map((s, i) => ({
          id: `gf_${i}`,
          tag: `IMG_${i + 1}`,
          fileName: `Cau_${String(i + 1).padStart(2, '0')}.png`,
          caption: s.question.title,
          sourceKind: 'google_form_card_crop' as const,
          mimeType: 'image/png' as const,
          dataUrl: PNG_1PX,
          width: 10,
          height: 10,
          sizeBytes: 70,
        })),
      persist: (k, v) => store.set(k, v),
    }
  );

  assert.equal(bundle.mode, 'google_form');
  assert.equal(bundle.sampleSize, 12);
  assert.equal(bundle.googleFormResponses?.length, 12);
  assert.ok(aiCalls >= 2, 'N=12 with chunk 8 needs >=2 AI batches');
  assert.equal(bundle.croppedAssets.length, 3);
  assert.equal(bundle.contextImages.length, 3);
  assert.equal(bundle.contextImages[0].tag, 'IMG_1');
  assert.ok(bundle.csvContent.split('\n').length === 13, 'header + 12 rows');
  assert.ok(store.has('assigntrack_gform_schema_v1'));
  assert.ok(store.has('assigntrack_gform_simulator_v1'));
  // checkboxes max-selection honoured
  for (const r of bundle.googleFormResponses!) {
    const q3 = bundle.googleFormQuestions![2];
    const v = r.answers[q3.id] as string[];
    assert.ok(Array.isArray(v) && v.length >= 1 && v.length <= 2);
  }
});

test('Data Specialist drives real SPSS pipeline: design -> synthetic N -> stats -> CSV/APA -> cropped tables, persists project', async () => {
  const store = new Map<string, string>();
  const order = buildWorkOrderFromPromptAndFiles({
    prompt:
      'Chạy SPSS hồi quy mô phỏng cho 120 phiếu về chất lượng dịch vụ và sự hài lòng khách hàng để luyện tập.',
    uploadedFiles: [],
  });
  assert.equal(order.dataSpec.sampleSize, 120);

  const bundle = await runDataSpecialist(
    order,
    { obsidianContext: '', briefText: order.rawPrompt },
    {
      // AI design fails -> deterministic fallback model must still run end-to-end
      callAi: async () => 'not json',
      cropTables: async () => fakeCrop('table'),
      persist: (k, v) => store.set(k, v),
    }
  );

  assert.equal(bundle.mode, 'spss_quantitative');
  assert.equal(bundle.sampleSize, 120);
  assert.ok(bundle.statsAnalysis && bundle.statsAnalysis.validN > 100);
  assert.ok(bundle.statsAnalysis!.regression, 'regression must be computed');
  assert.ok(bundle.apaReportText.length > 200);
  assert.ok(bundle.csvContent.length > 500);
  assert.equal(bundle.croppedAssets.length, 2);
  assert.ok(store.has('assigntrack_data_lab_project_v1'));
  const saved = JSON.parse(store.get('assigntrack_data_lab_project_v1')!);
  assert.equal(saved.rows.length, 120);
});
