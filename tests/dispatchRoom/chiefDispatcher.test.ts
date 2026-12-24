import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyClarificationAnswers,
  buildWorkOrderFromPromptAndFiles,
  createInitialAgentStates,
  evaluateDispatchReadiness,
} from '../../src/lib/dispatchRoom/chiefDispatcher';
import type { SecondBrainIndexSnapshot } from '../../src/lib/secondBrain/types';
import { loadBuiltInStarterSecondBrainIndex } from '../../src/lib/secondBrain/starterVault';

function buildMockVaultSnapshot(): SecondBrainIndexSnapshot {
  return loadBuiltInStarterSecondBrainIndex();
}

test('Chief Dispatcher routes standalone Word formatting task to 1 specialist (express_format) without unnecessary bloat', () => {
  const vault = buildMockVaultSnapshot();
  const order = buildWorkOrderFromPromptAndFiles({
    prompt: 'Format chuẩn hóa file Word tiểu luận này theo chuẩn Đại học Kinh tế Quốc dân (NEU) giúp anh.',
    uploadedFiles: [
      {
        id: 'f1',
        name: 'Bai_Tieu_Luan_Tho.docx',
        mimeType:
          'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        textContent: 'TRƯỜNG ĐẠI HỌC KINH TẾ QUỐC DÂN\nLỜI MỞ ĐẦU\nNội dung bài tiểu luận...',
        wordCount: 1850,
        rawBase64: 'UEsDBBQAAAAIA==',
      },
    ],
    vaultSnapshot: vault,
  });

  assert.equal(order.playbookId, 'express_format');
  assert.equal(order.serviceCategory, 'format_word');
  assert.deepEqual(order.assignedRoster, ['chief_dispatcher', 'word_formatter']);

  const readiness = evaluateDispatchReadiness(order, vault);
  assert.equal(readiness.ready, true);
  assert.equal(readiness.questions.length, 0);
});

test('Chief Dispatcher routes standalone Google Form / SPSS survey request to express_data', () => {
  const vault = buildMockVaultSnapshot();
  const order = buildWorkOrderFromPromptAndFiles({
    prompt:
      'Chạy khảo sát Google Form và xuất bảng biểu + CSV cho 45 người tham gia về nhu cầu mua cà phê đặc sản tại TP.HCM.',
    uploadedFiles: [],
    vaultSnapshot: vault,
  });

  assert.equal(order.playbookId, 'express_data');
  assert.equal(order.dataSpec.required, true);
  assert.equal(order.dataSpec.sampleSize, 45);
  assert.ok(order.assignedRoster.includes('data_specialist'));
  assert.ok(!order.assignedRoster.includes('academic_writer'));

  const readiness = evaluateDispatchReadiness(order, vault);
  assert.equal(readiness.ready, true);
});

test('Chief Dispatcher pauses at Clarification Gate when writing task lacks word count or Second Brain coverage', () => {
  const vault = buildMockVaultSnapshot();
  const order = buildWorkOrderFromPromptAndFiles({
    prompt:
      'Viết bài phân tích cấu trúc tinh thể vật liệu perovskite cho pin năng lượng mặt trời.',
    uploadedFiles: [],
    vaultSnapshot: vault,
  });

  assert.equal(order.playbookId, 'full_research_dag');
  assert.equal(order.targetWordCount, null);

  const readiness = evaluateDispatchReadiness(order, vault);
  assert.equal(readiness.ready, false);
  const fieldsAsked = readiness.questions.map((q) => q.field);
  assert.ok(
    fieldsAsked.includes('targetWordCount'),
    'Must ask for missing targetWordCount'
  );
  assert.ok(
    fieldsAsked.includes('knowledgeScope'),
    'Must warn & ask confirmation when Obsidian vault + uploaded files have no matching domain knowledge'
  );
});

test('Chief Dispatcher builds full multi-wave squad when brief has SERVQUAL knowledge, word count, language, and SPSS data requirement, and applyClarificationAnswers unlocks gate', () => {
  const vault = buildMockVaultSnapshot();
  const initialOrder = buildWorkOrderFromPromptAndFiles({
    prompt:
      'Viết tiểu luận tiếng Việt 2500 từ chuẩn APA về các nhân tố chất lượng dịch vụ SERVQUAL tác động đến sự hài lòng khách hàng kèm chạy dữ liệu khảo sát SPSS và chụp bảng biểu.',
    uploadedFiles: [],
    vaultSnapshot: vault,
  });

  assert.equal(initialOrder.playbookId, 'full_research_dag');
  assert.equal(initialOrder.writingLanguage, 'Vietnamese');
  assert.equal(initialOrder.targetWordCount, 2500);
  assert.equal(initialOrder.dataSpec.required, true);
  assert.equal(initialOrder.dataSpec.sampleSize, null);
  assert.ok(initialOrder.knowledgeMatches.length >= 1);

  // Should ask for sampleSize since SPSS survey was requested without N
  const initialReadiness = evaluateDispatchReadiness(initialOrder, vault);
  assert.equal(initialReadiness.ready, false);
  assert.ok(initialReadiness.questions.some((q) => q.field === 'sampleSize'));

  // User answers N = 150
  const updatedOrder = applyClarificationAnswers(initialOrder, {
    sampleSize: '150',
  });
  assert.equal(updatedOrder.dataSpec.sampleSize, 150);

  const finalReadiness = evaluateDispatchReadiness(updatedOrder, vault);
  assert.equal(finalReadiness.ready, true);
  assert.ok(updatedOrder.assignedRoster.includes('knowledge_curator'));
  assert.ok(updatedOrder.assignedRoster.includes('data_specialist'));
  assert.ok(updatedOrder.assignedRoster.includes('source_hunter'));
  assert.ok(updatedOrder.assignedRoster.includes('outline_architect'));
  assert.ok(updatedOrder.assignedRoster.includes('academic_writer'));
  assert.ok(updatedOrder.assignedRoster.includes('rubric_auditor'));
  assert.ok(updatedOrder.assignedRoster.includes('word_formatter'));

  // Wave 2 runs data_specialist and source_hunter in parallel
  const parallelWave = updatedOrder.estimatedWaves.find(
    (w) => w.includes('data_specialist') && w.includes('source_hunter')
  );
  assert.ok(parallelWave, 'data_specialist and source_hunter must share a parallel wave');

  const states = createInitialAgentStates(updatedOrder.assignedRoster);
  assert.equal(states.chief_dispatcher.status, 'idle');
  assert.equal(states.slide_architect.status, 'skipped');
});

test('conceptual essay with no empirical data skips sample size', () => {
  const vault = buildMockVaultSnapshot();
  const prompt = 'Write a 300-word English conceptual essay comparing formative and summative assessment in university education. No survey, no empirical data and no statistical analysis or SPSS.';
  const order = buildWorkOrderFromPromptAndFiles({ prompt, uploadedFiles: [], vaultSnapshot: vault });
  assert.equal(order.dataSpec.required, false);
  assert.equal(order.dataSpec.mode, 'none');
  assert.ok(!order.assignedRoster.includes('data_specialist'));
  assert.ok(!evaluateDispatchReadiness(order, vault).questions.some(q => q.field === 'sampleSize'));
});

test('affirmative survey in a writing brief asks for sample size', () => {
  const vault = buildMockVaultSnapshot();
  const order = buildWorkOrderFromPromptAndFiles({ prompt: 'Write a 300-word English report based on a new survey of university students and analyse results with SPSS.', uploadedFiles: [], vaultSnapshot: vault });
  assert.equal(order.dataSpec.required, true);
  assert.ok(evaluateDispatchReadiness(order, vault).questions.some(q => q.field === 'sampleSize'));
});

import {buildSecondBrainIndex} from '../../src/lib/secondBrain/markdownVaultParser';
test('intake distinguishes active office guidance from subject evidence',()=>{
 const vault=buildSecondBrainIndex(['academic_writer-work','method-management','method-leadership'].map(id=>({relativePath:`07_AssignMart_Office/${id}.md`,content:`---\nid: am-${id}\ncategory: method\nstatus: active\n---\nExplain management with evidence from the case study.`})),'test');
 const order=buildWorkOrderFromPromptAndFiles({prompt:'Explain management in a 2000 word English essay.',vaultSnapshot:vault});
 const ready=evaluateDispatchReadiness(order,vault);
 assert.match(ready.knowledgeCoverage.summary,/1 thẻ vai trò.*1 thẻ phương pháp/);
 assert.equal(ready.knowledgeCoverage.matchedNotesCount,0);
 assert.ok(ready.questions.some(q=>q.field==='knowledgeScope'));
});
