import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createSessionFromWorkOrder,
  runAcademicWriterWorker,
  runIntegrityHumanizerWorker,
  runKnowledgeCurator,
  runOutlineArchitectWorker,
  runRubricAuditorWorker,
  runSlideArchitectWorker,
  runSourceHunterWorker,
  runWordFormatterWorker,
} from '../../src/lib/dispatchRoom/specialistWorkers';
import { buildWorkOrderFromPromptAndFiles } from '../../src/lib/dispatchRoom/chiefDispatcher';
import { loadBuiltInStarterSecondBrainIndex } from '../../src/lib/secondBrain/starterVault';
import type { DispatchApi } from '../../src/lib/dispatchRoom/dispatchApi';
import type { DispatchBlackboard } from '../../src/lib/dispatchRoom/types';
import { DEFAULT_AI_SETTINGS } from '../../src/components/admin/writer/types';

function makeEmptyBlackboard(): DispatchBlackboard {
  return {
    uploadedFiles: [],
    contextFiles: [],
    obsidianContextBlock: '',
    matchedNotes: [],
    exports: [],
  };
}

function makeFakeApi(): DispatchApi {
  return {
    profile: DEFAULT_AI_SETTINGS.profiles.perplexity,
    researchProfile: DEFAULT_AI_SETTINGS.profiles.perplexity,
    skills: [],
    callAi: async () =>
      JSON.stringify({
        deckTitle: 'Slide Bảo vệ Nghiên cứu SERVQUAL',
        slides: [
          {
            slideNumber: 1,
            title: 'Nghiên cứu chất lượng dịch vụ SERVQUAL',
            subtitle: 'Báo cáo kết quả định lượng N = 150',
            layout: 'cover',
            bullets: ['Sinh viên thực hiện', 'Khảo sát N = 150'],
            speakerNotes: 'Chào hội đồng, tôi xin trình bày đề tài SERVQUAL.',
          },
          {
            slideNumber: 2,
            title: 'Kết quả hồi quy và bảng biểu',
            layout: 'chart_focus',
            bullets: ['Adj. R2 = 0.68', 'Tất cả 3 biến độc lập có p < 0.05'],
            speakerNotes: 'Như thể hiện tại hình IMG_1, mô hình giải thích 68% phương sai.',
            embeddedImageTag: 'IMG_1',
          },
        ],
      }),
    researchSources: async () =>
      [
        '1. Parasuraman, A., Zeithaml, V. A., & Berry, L. L. (1988). SERVQUAL: A multiple-item scale. Journal of Retailing. https://doi.org/10.1016/s0022-4359(99)80001-0',
        '2. Hair, J. F. et al. (2019). Multivariate Data Analysis. https://doi.org/10.1007/978-3-030-80519-7',
      ].join('\n'),
    generateOutline: async () => [
      {
        id: 'sec_1',
        order: 1,
        title: '1. Giới thiệu nghiên cứu',
        headingLevel: 'h1',
        targetWords: 400,
        guidanceNotes: 'Nêu bối cảnh và mục tiêu.',
        content: '',
        status: 'idle',
      },
      {
        id: 'sec_2',
        order: 2,
        title: '2. Kết quả phân tích dữ liệu SPSS',
        headingLevel: 'h1',
        targetWords: 1200,
        guidanceNotes: 'Phân tích bảng thống kê và hồi quy.',
        content: '',
        status: 'idle',
      },
      {
        id: 'sec_ref',
        order: 3,
        title: 'Tài liệu tham khảo',
        headingLevel: 'h1',
        targetWords: 0,
        guidanceNotes: 'APA 7th',
        content: '',
        status: 'idle',
      },
    ],
    generateSection: async (_session, sectionId) => {
      if (sectionId === 'sec_1') {
        return 'Nghiên cứu này đánh giá chất lượng dịch vụ theo mô hình SERVQUAL (Parasuraman et al., 1988). Bối cảnh dịch vụ hiện đại đòi hỏi đo lường chặt chẽ.';
      }
      if (sectionId === 'sec_2') {
        return 'Khảo sát thu được N = 150 phiếu hợp lệ (Hair et al., 2019). [FIGURE: IMG_1]\n\n| Biến | Mean |\n|---|---|\n| CL | 3.85 |';
      }
      return 'Parasuraman, A., Zeithaml, V. A., & Berry, L. L. (1988). SERVQUAL. Journal of Retailing.';
    },
    calibrateWordCount: async () => ({
      adjusted: false,
      beforeBodyWords: 1600,
      afterBodyWords: 1600,
    }),
    auditPaper: async (draft) => ({
      issues: draft.outline.some(row => row.content.includes('kiểm định định lượng ở phần tiếp theo')) ? [] : [
        {
          id: 'i1',
          severity: 'warning',
          category: 'structure_and_content',
          title: 'Cần nhấn mạnh kết luận hàm ý',
          detail: 'Bổ sung 1 câu nối chuyển ý.',
          sectionId: 'sec_1',
          autoFixable: true,
        },
      ],
    }),
    patchSection: async (session, sectionId) => {
      const orig = session.outline.find((s) => s.id === sectionId)?.content || '';
      return {
        applied: true,
        content: `${orig} Điều này tạo nền tảng cho kiểm định định lượng ở phần tiếp theo.`,
        fixedCount: 1,
      };
    },
    analyzeIntegrity: async () => ({
      overallAiPercent: 28,
      overallSimilarityPercent: 6,
      totalWords: 1600,
      sentences: [
        {
          paragraphIndex: 0,
          text: 'Nghiên cứu này đánh giá chất lượng dịch vụ theo mô hình SERVQUAL với quy trình chặt chẽ và hệ thống dữ liệu đa chiều trong bối cảnh chuyển đổi số hiện nay tại các doanh nghiệp Việt Nam hiện đại nhằm tối ưu hóa sự hài lòng và lòng trung thành của khách hàng mục tiêu trên thị trường dịch vụ cạnh tranh gay gắt hiện tại.',
          aiLevel: 'ai_high',
        },
        {
          paragraphIndex: 1,
          text: 'Đoạn ngắn bị đánh dấu.',
          aiLevel: 'mixed',
        },
        {
          paragraphIndex: 2,
          text: 'Đây là đoạn văn tiếp nối giải thích chi tiết các chỉ tiêu kiểm định độ tin cậy Cronbach Alpha cùng hệ số tải nhân tố và mức ý nghĩa thống kê p nhỏ hơn năm phần trăm trong mô hình hồi quy đa biến chuẩn học thuật quốc tế nhằm minh chứng giả thuyết nghiên cứu đặt ra.',
          aiLevel: 'human',
        },
      ],
    }),
    buildDocx: async (session) => ({
      fileName: `${session.title.slice(0, 20).replace(/\s+/g, '_')}.docx`,
      mimeType:
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      dataUrl: 'data:application/vnd.openxmlformats-officedocument.wordprocessingml.document;base64,UEsDBBQ=',
      sizeBytes: 1200,
    }),
    formatRawDocx: async (file) => ({
      fileName: `Formatted_${file.name}`,
      mimeType:
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      dataUrl: 'data:application/vnd.openxmlformats-officedocument.wordprocessingml.document;base64,UEsDBBQ=',
      sizeBytes: 1500,
      auditNotes: ['Đã chuẩn hóa lề A4 và mục lục tự động'],
      risContent: 'TY  - JOUR\nER  -',
      bibContent: '@article{test2024, title={Test}}',
    }),
    formatPlainTextToDocx: async (_text, fileName) => ({
      fileName: `Formatted_${fileName.replace(/\.[^.]+$/, '')}.docx`,
      mimeType:
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      dataUrl: 'data:application/vnd.openxmlformats-officedocument.wordprocessingml.document;base64,UEsDBBQ=',
      sizeBytes: 980,
      auditNotes: ['Đã chuẩn hóa văn bản thành Word A4'],
    }),
    distillNote: async () => ({
      title: 'Đúc kết SERVQUAL N=150',
      suggestedVaultPath: '06_Distilled_Exemplars/SERVQUAL_N150.md',
      markdownContent: '---\ntitle: Đúc kết SERVQUAL N=150\n---\n## Khung lý thuyết',
    }),
  };
}

test('Knowledge Curator retrieves Obsidian context and verified citations', async () => {
  const vault = loadBuiltInStarterSecondBrainIndex();
  const order = buildWorkOrderFromPromptAndFiles({
    prompt: 'Viết tiểu luận tiếng Việt 2000 từ chuẩn APA về mô hình SERVQUAL và phân tích SPSS',
    vaultSnapshot: vault,
  });
  const bb = makeEmptyBlackboard();
  const res = await runKnowledgeCurator(order, bb, vault);
  assert.ok(res.promptBlock.length > 100);
  assert.ok(res.matchedNotes.length >= 1);
  assert.ok(res.verifiedCitations.length >= 1);
});

test('Source Hunter merges Obsidian verified citations with fixture researchSources', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({ results: [] }));
  const vault = loadBuiltInStarterSecondBrainIndex();
  const order = buildWorkOrderFromPromptAndFiles({
    prompt: 'Viết tiểu luận tiếng Việt 2000 từ chuẩn APA về SERVQUAL và SPSS',
    vaultSnapshot: vault,
  });
  const bb = makeEmptyBlackboard();
  const api = makeFakeApi();
  const kb = await runKnowledgeCurator(order, bb, vault);
  bb.obsidianContextBlock = kb.promptBlock;
  bb.matchedNotes = kb.matchedNotes;

  const src = await runSourceHunterWorker(order, bb, api, kb.verifiedCitations);
  assert.equal(src.perplexityUsed, true);
  assert.ok(src.sourceCount >= 2);
  assert.ok(src.formattedSourcesBlock.includes('Parasuraman'));
});

test('Outline Architect + Academic Writer + Rubric Auditor + Integrity + Word Formatter + Slide Architect pipeline produces complete artifacts', async () => {
  const vault = loadBuiltInStarterSecondBrainIndex();
  const order = buildWorkOrderFromPromptAndFiles({
    prompt: 'Viết tiểu luận tiếng Việt 2000 từ chuẩn APA về mô hình SERVQUAL kèm chạy SPSS N = 150 và thiết kế 10 slide',
    vaultSnapshot: vault,
  });
  const bb = makeEmptyBlackboard();
  bb.dataBundle = {
    mode: 'spss_quantitative',
    sampleSize: 150,
    csvFileName: 'DataLab_150_phieu.csv',
    csvContent: 'CL1,HL1\n4,5',
    apaReportText: 'Mẫu hợp lệ N = 150. Adj. R2 = 0.68.',
    croppedAssets: [
      {
        id: 'crop_1',
        tag: 'IMG_1',
        fileName: 'table-1-cronbach.png',
        caption: 'Bảng 1. Cronbach Alpha',
        sourceKind: 'datalab_table_crop',
        mimeType: 'image/png',
        dataUrl: 'data:image/png;base64,iVBORw0KGgo=',
        width: 800,
        height: 400,
        sizeBytes: 120,
      },
    ],
    contextImages: [
      {
        id: 'crop_1',
        tag: 'IMG_1',
        name: 'table-1-cronbach.png',
        caption: 'Bảng 1. Cronbach Alpha',
        mimeType: 'image/png',
        dataUrl: 'data:image/png;base64,iVBORw0KGgo=',
        width: 800,
        height: 400,
        sizeBytes: 120,
        insertIntoPaper: true,
        uploadedAt: new Date().toISOString(),
      },
    ],
    summaryHeadline: 'N = 150',
  };
  const api = makeFakeApi();

  // Outline
  const sessionWithOutline = await runOutlineArchitectWorker(order, bb, api);
  bb.writerSession = sessionWithOutline;
  bb.outlineSections = sessionWithOutline.outline;
  assert.equal(sessionWithOutline.outline.length, 3);
  assert.ok(
    sessionWithOutline.outline[1].guidanceNotes.includes('[FIGURE: IMG_1]'),
    'Analysis section must receive [FIGURE: IMG_1] cue'
  );
  assert.ok(
    sessionWithOutline.contextFiles.some((f) => f.content.includes('N = 150')),
    'APA report must be attached to WriterSession contextFiles'
  );

  // Writer
  const writtenSession = await runAcademicWriterWorker(order, bb, api);
  bb.writerSession = writtenSession;
  bb.outlineSections = writtenSession.outline;
  assert.ok(writtenSession.outline.every((s) => s.content.trim().length > 0));

  // Auditor
  const auditRes = await runRubricAuditorWorker(order, bb, api);
  assert.equal(auditRes.summary.dataConsistencyChecked, true);
  assert.ok(auditRes.summary.patchedCount >= 1);
  assert.ok(
    auditRes.summary.factAudit,
    'Auditor must attach structured factAudit summary'
  );
  assert.ok(
    auditRes.session.outline[0].content.includes('kiểm định định lượng'),
    'Surgical patch must be applied to section 1'
  );
  bb.writerSession = auditRes.session;

  // Integrity
  const integrity = await runIntegrityHumanizerWorker(order, bb, api);
  assert.equal(integrity.aiPercent, 28);
  assert.equal(integrity.plagiarismPercent, 6);
  assert.ok(integrity.hixEligibleParagraphs.length >= 1);

  // Word Formatter (from written session)
  const docExports = await runWordFormatterWorker(order, bb, api);
  assert.ok(docExports.some((e) => e.fileName.endsWith('.docx')));

  // Slide Architect
  const slideRes = await runSlideArchitectWorker(order, bb, api);
  assert.equal(slideRes.deck.slides.length, 2);
  assert.ok(slideRes.deck.printableHtmlContent.includes('<!DOCTYPE html>'));
  assert.ok(slideRes.exports.some((e) => e.fileName.endsWith('.html')));
  assert.ok(slideRes.exports.some((e) => e.fileName.endsWith('.md')));
});

test('Word Formatter handles express_format directly on raw uploaded .docx and emits DOCX + RIS + BIB', async () => {
  const order = buildWorkOrderFromPromptAndFiles({
    prompt: 'Format chuẩn hóa file Word theo chuẩn Đại học Kinh tế Quốc dân NEU',
    uploadedFiles: [
      {
        id: 'u1',
        name: 'Bai_Luan_Tho.docx',
        mimeType:
          'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        textContent: 'Nội dung thô cần format chuẩn NEU...',
        wordCount: 800,
        rawBase64: 'UEsDBBQ=',
      },
    ],
  });
  const bb = makeEmptyBlackboard();
  bb.uploadedFiles = [
    {
      id: 'u1',
      name: 'Bai_Luan_Tho.docx',
      mimeType:
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      textContent: 'Nội dung thô cần format chuẩn NEU...',
      wordCount: 800,
      rawBase64: 'UEsDBBQ=',
    },
  ];
  const api = makeFakeApi();
  const exports = await runWordFormatterWorker(order, bb, api);
  assert.ok(exports.some((e) => e.fileName === 'Formatted_Bai_Luan_Tho.docx'));
  assert.ok(exports.some((e) => e.fileName.endsWith('.ris')));
  assert.ok(exports.some((e) => e.fileName.endsWith('.bib')));

  // Smoke-check createSessionFromWorkOrder preserves language & citation
  const sess = createSessionFromWorkOrder(order, bb);
  assert.equal(sess.citationStyle, 'APA');
});
