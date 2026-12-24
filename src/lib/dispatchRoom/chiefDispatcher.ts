import { officeCoverage } from './officeBrain';
import type { CitationStyle } from '../../types/domain';
import type { WriterDocumentType } from '../../components/admin/writer/types';
import { retrieveSecondBrainContext, tokenizeAcademicText } from '../secondBrain/retrievalEngine';
import type { SecondBrainIndexSnapshot } from '../secondBrain/types';
import type { SecondBrainNoteMatch } from './types';
import {
  OFFICE_ROLES_ORDERED,
  OFFICE_ROSTER,
  type AgentActivityState,
  type ClarificationQuestion,
  type DataRequirementSpec,
  type DispatchAgentRole,
  type DispatchPlaybookId,
  type DispatchReadinessResult,
  type DispatchServiceCategory,
  type DispatchWorkOrder,
  type MissionBlueprint,
  type RoleTaskTicket,
} from './types';
import { isGenericCommandPrompt } from './cognitiveDispatcher';

import type { UploadedDispatchInputFile } from './types';
export type { UploadedDispatchInputFile } from './types';
import { integrityInput, integrityTextQuestion } from './integrityShield';
import { inspectIntake } from './intake';
import { separateInstructions } from './briefInterpretation';

const GENERIC_TOPIC_TOKENS = new Set([
  'viet', 'bai', 'phan', 'tich', 'tieu', 'luan', 'tieng', 'chuan', 'cac', 'nhan',
  'tac', 'dong', 'den', 'kem', 'chay', 'lieu', 'bang', 'bieu', 'chup', 'nghien',
  'cuu', 'khoa', 'hoc', 'bao', 'cao', 'essay', 'report', 'write', 'tu', 'words',
  'sinh', 'vien', 'tai', 've', 'format', 'word', 'file', 'cho', 'toi', 'anh',
]);

const FORMAT_ONLY_RE =
  /\b(format\s+word|chuẩn\s+hóa\s+(?:file\s+)?word|căn\s+lề|định\s+dạng\s+(?:file\s+)?word|sửa\s+lỗi\s+format|tạo\s+mục\s+lục\s+word|format\s+chuẩn\s+hóa)\b/i;

const INTEGRITY_ONLY_RE =
  /\b(check\s+ai|kiểm\s+tra\s+đạo\s+văn|check\s+turnitin|humanize|hạ\s+ai|giảm\s+%\s*ai|giảm\s+đạo\s+văn|hixbypass|hix\s+bypass)\b/i;

const SURGICAL_REVISION_RE =
  /\b(sửa\s+bài\s+theo\s+feedback|chấm\s+và\s+sửa|sửa\s+theo\s+nhận\s+xét|fix\s+feedback|revise\s+draft|sửa\s+lại\s+bản\s+thảo)\b/i;

const SLIDE_ONLY_RE =
  /\b(làm\s+slide|thiết\s+kế\s+slide|tạo\s+slide|bài\s+thuyết\s+trình|powerpoint|pptx|slide\s+bảo\s+vệ)\b/i;

const WRITING_INTENT_RE =
  /\b(viết\s+(?:bài|tiểu\s+luận|luận\s+văn|khóa\s+luận|báo\s+cáo|assignment|essay|report|dissertation|thesis|paper|nckh)|làm\s+bài\s+tiểu\s+luận|soạn\s+tiểu\s+luận|write\s+(?:an?\s+)?(?:essay|report|paper|assignment|dissertation|literature\s+review))\b/i;

const DATA_INTENT_RE =
  /\b(chạy\s+dữ\s+liệu|chạy\s+spss|khảo\s+sát|google\s+form|gg\s+form|cronbach|efa|hồi\s+quy|regression|bảng\s+biểu\s+thống\s+kê|xuất\s+csv|chạy\s+khảo\s+sát|anova|pearson\s+(?:correlation|tương\s+quan))\b/i;

function detectServiceAndPlaybook(
  prompt: string,
  files: UploadedDispatchInputFile[]
): {
  serviceCategory: DispatchServiceCategory;
  playbookId: DispatchPlaybookId;
  alsoBuildSlides: boolean;
  runIntegrityCheck: boolean;
} {
  const clean = prompt.trim();
  const hasWriting = WRITING_INTENT_RE.test(clean) ||
    /\b(?:write|draft|prepare|compose)\b[^.!?\n]{0,90}\b(?:essay|report|paper|assignment|dissertation|thesis)\b|(?:viết|làm)\s+(?:bài|báo cáo|tiểu luận)/i.test(clean) ||
    !FORMAT_ONLY_RE.test(clean) && files.some(f => !/\.csv$/i.test(f.name) && /\b(?:research report|Q1[.:][^\n]+\(\d+ marks?\))/i.test(f.textContent)) ||
    files.some(f => /\b(?:assessment|assignment)\s+(?:part\s*\d+\s+)?brief\b/i.test(f.textContent.slice(0, 1500))) && !FORMAT_ONLY_RE.test(clean);
  const hasFormat = FORMAT_ONLY_RE.test(clean);
  const hasData =
    DATA_INTENT_RE.test(separateInstructions(clean).positive) ||
    files.some((f) => /\.csv$/i.test(f.name));
  const hasIntegrity = INTEGRITY_ONLY_RE.test(clean);
  const hasRevision = SURGICAL_REVISION_RE.test(clean);
  const hasSlide = SLIDE_ONLY_RE.test(clean);

  if (hasFormat && !hasWriting && !hasData) {
    return {
      serviceCategory: 'format_word',
      playbookId: 'express_format',
      alsoBuildSlides: false,
      runIntegrityCheck: false,
    };
  }

  if (hasData && !hasWriting) {
    return {
      serviceCategory: 'data_survey_spss',
      playbookId: 'express_data',
      alsoBuildSlides: hasSlide,
      runIntegrityCheck: false,
    };
  }

  if (hasIntegrity && !hasWriting) {
    return {
      serviceCategory: 'integrity_humanize',
      playbookId: 'integrity_shield',
      alsoBuildSlides: false,
      runIntegrityCheck: true,
    };
  }

  if (hasRevision && !hasWriting) {
    return {
      serviceCategory: 'surgical_revision',
      playbookId: 'surgical_revision',
      alsoBuildSlides: false,
      runIntegrityCheck: hasIntegrity,
    };
  }

  if (hasSlide && !hasWriting) {
    return {
      serviceCategory: 'slide_presentation',
      playbookId: 'slide_deck',
      alsoBuildSlides: true,
      runIntegrityCheck: false,
    };
  }

  return {
    serviceCategory: 'academic_writing',
    playbookId: 'full_research_dag',
    alsoBuildSlides: hasSlide,
    runIntegrityCheck: hasIntegrity,
  };
}

function parseTargetWordCount(text: string): number | null {
  const normalized = text.replace(/(\d)[.,](\d{3})\b/g, '$1$2');
  const rangeMatch = normalized.match(
    /(?<![\d.])(\d{3,5})\s*(?:-|–|—|to|đến)\s*(\d{3,5})\s*-?\s*(?:từ|words?|chữ)(?![\p{L}])/iu
  );
  if (rangeMatch) {
    const a = Number.parseInt(rangeMatch[1], 10);
    const b = Number.parseInt(rangeMatch[2], 10);
    if (Number.isFinite(a) && Number.isFinite(b) && a >= 250 && b >= a && b <= 80000) {
      return Math.round((a + b) / 2);
    }
  }
  const explicitMatch =
    normalized.match(
      /(?<![\d.])(\d{3,5})\s*-?\s*(?:từ|words?|chữ)(?![\p{L}])/iu
    ) ||
    normalized.match(
      /(?:word\s*count|số\s*từ|độ\s*dài)\s*[:=]?\s*(\d{3,5})(?!\d)/iu
    );
  if (explicitMatch) {
    const val = Number.parseInt(explicitMatch[1], 10);
    if (Number.isFinite(val) && val >= 250 && val <= 80000) {
      return val;
    }
  }
  const kMatch = text.match(/(?<![\d.])(\d+(?:[.,]\d+)?)\s*k\s*(?:từ|words?)(?![\p{L}])/iu);
  if (kMatch) {
    const val = Math.round(Number.parseFloat(kMatch[1].replace(',', '.')) * 1000);
    if (Number.isFinite(val) && val >= 300 && val <= 80000) {
      return val;
    }
  }
  return null;
}

function parseWritingLanguage(
  prompt: string,
  filesText: string
): 'English' | 'Vietnamese' | 'Bilingual' | null {
  const combined = `${prompt}\n${filesText.slice(0, 2500)}`;
  if (/\b(song\s+ngữ|bilingual)\b/i.test(prompt)) {
    return 'Bilingual';
  }
  if (/\b(tiếng\s+anh|bằng\s+tiếng\s+anh|in\s+english|english\s+essay|uk\s+assignment)\b/i.test(prompt)) {
    return 'English';
  }
  if (/\b(tiếng\s+việt|bằng\s+tiếng\s+việt|in\s+vietnamese)\b/i.test(prompt)) {
    return 'Vietnamese';
  }
  // Check if uploaded brief is predominantly English academic brief
  const englishBriefMarkers =
    (combined.match(
      /\b(learning\s+outcomes|marking\s+rubric|assessment\s+brief|module\s+code|word\s+limit|harvard\s+referencing)\b/gi
    ) || []).length;
  if (englishBriefMarkers >= 2) {
    return 'English';
  }
  // Check if Vietnamese thesis/university markers explicitly exist
  if (
    /\b(khóa\s+luận|luận\s+văn|báo\s+cáo\s+thực\s+tập|nghiên\s+cứu\s+khoa\s+học|trường\s+đại\s+học)\b/i.test(
      combined
    )
  ) {
    return 'Vietnamese';
  }
  return null;
}

function parseCitationStyle(text: string): CitationStyle {
  if (/\bharvard\b/i.test(text)) return 'Harvard';
  if (/\bieee\b/i.test(text)) return 'IEEE';
  if (/\bmla\b/i.test(text)) return 'MLA';
  return 'APA';
}

function parseUniversityPreset(text: string): string {
  if (/\b(neu|kinh\s+tế\s+quốc\s+dân)\b/i.test(text)) return 'neu';
  if (/\b(ueh|kinh\s+tế\s+tp\.?\s*hcm)\b/i.test(text)) return 'ueh';
  if (/\b(ftu|ngoại\s+thương)\b/i.test(text)) return 'ftu';
  if (/\b(vlu|văn\s+lang)\b/i.test(text)) return 'vlu';
  if (/\b(rmit)\b/i.test(text)) return 'rmit';
  return 'general_vn';
}

function parseDocumentType(text: string): WriterDocumentType {
  if (/\b(khóa\s+luận|luận\s+văn|luận\s+án|dissertation|thesis)\b/i.test(text)) {
    return 'vn_thesis';
  }
  if (/\b(báo\s+cáo\s+thực\s+tập|internship\s+report)\b/i.test(text)) {
    return 'vn_report';
  }
  if (/\b(nghiên\s+cứu\s+khoa\s+học|nckh)\b/i.test(text)) {
    return 'vn_research';
  }
  return 'essay';
}

function parseSampleSize(text: string): number | null {
  const nMatch =
    text.match(/\b[nN]\s*=\s*(\d{2,4})\b/) ||
    text.match(
      /\b(\d{2,4})\s*(?:người(?:\s+tham\s+gia|\s+khảo\s+sát)?|phiếu|mẫu|đáp\s+viên|respondents?|participants?|responses?|customers?|consumers?)\b/i
    ) ||
    text.match(/\bcỡ\s*mẫu\s*[:=]?\s*(\d{2,4})\b/i);
  if (!nMatch) return null;
  const val = Number.parseInt(nMatch[1], 10);
  return Number.isFinite(val) && val >= 10 && val <= 5000 ? val : null;
}

function parseSlideCount(text: string): number {
  const m = text.match(/\b(\d{1,2})\s*(?:slides?|trang\s+slide)\b/i);
  if (m) {
    const n = Number.parseInt(m[1], 10);
    if (n >= 5 && n <= 40) return n;
  }
  return 12;
}

function parseDataRequirement(
  prompt: string,
  files: UploadedDispatchInputFile[]
): DataRequirementSpec {
  const combined = `${prompt}\n${files.map((f) => f.textContent.slice(0, 4000)).join('\n')}`;
  const positive = separateInstructions(combined).positive;
  const hasCsv = files.some((f) => /\.csv$/i.test(f.name));
  const hasGForm = /\b(google\s+form|gg\s+form|biểu\s+mẫu\s+khảo\s+sát)\b/i.test(positive);
  const hasQuestionBlock = /(?:^|\n)\s*Câu\s+1[.:]\s+/i.test(positive);
  const hasSpss =
    /\b(spss|cronbach|efa|hồi\s+quy|regression|anova|pearson\s+(?:correlation|tương\s+quan)|likert|nhân\s+tố)\b/i.test(
      positive
    );
  const hasGenericSurvey = DATA_INTENT_RE.test(positive);

  if (!hasCsv && !hasGForm && !hasSpss && !hasGenericSurvey && !hasQuestionBlock) {
    return {
      required: false,
      mode: 'none',
      sampleSize: null,
      likertScale: 5,
      constructHints: [],
    };
  }

  let mode: DataRequirementSpec['mode'] = 'spss_quantitative';
  if (hasCsv) {
    mode = 'uploaded_csv';
  } else if ((hasGForm || hasQuestionBlock) && hasSpss) {
    mode = 'both';
  } else if (hasGForm || hasQuestionBlock) {
    mode = 'google_form';
  } else {
    mode = 'spss_quantitative';
  }

  const likertScale: 5 | 7 = /\blikert\s*7\b|\bthang\s*đo\s*7\b/i.test(combined)
    ? 7
    : 5;

  const surveyQuestionsRawText = hasQuestionBlock ? combined : undefined;

  return {
    required: true,
    mode,
    sampleSize: parseSampleSize(combined),
    likertScale,
    surveyQuestionsRawText,
    constructHints: [],
  };
}

function parseExtractedTasks(
  combinedText: string,
  totalWords: number | null
): Array<{ label: string; weightPct?: number; targetWords?: number }> {
  const tasks: Array<{ label: string; weightPct?: number; targetWords?: number }> = [];
  const regex =
    /(?:^|\n)\s*((?:Task|Part|Question|Section|Phần|Câu|Mục)\s+\d+[^:\n]{0,70})(?:[:\-–]\s*([^\n]{0,90}))?/gi;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(combinedText)) !== null && tasks.length < 10) {
    const rawHeader = `${match[1]} ${match[2] || ''}`.trim();
    const pctMatch = rawHeader.match(/(\d{1,3})\s*%/);
    const weightPct = pctMatch ? Number.parseInt(pctMatch[1], 10) : undefined;
    const targetWords =
      weightPct && totalWords
        ? Math.round((totalWords * weightPct) / 100)
        : undefined;
    tasks.push({
      label: rawHeader.slice(0, 110),
      weightPct,
      targetWords,
    });
  }
  return tasks;
}

function extractCleanTopicHeadline(
  prompt: string,
  files: UploadedDispatchInputFile[]
): string {
  const cleaned = prompt
    .replace(/^\/?(?:goal|w)\b/i, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (cleaned.length >= 12) {
    return cleaned.slice(0, 180);
  }
  if (files.length > 0) {
    return files[0].name.replace(/\.[a-z0-9]+$/i, '');
  }
  return 'Nhiệm vụ học thuật mới';
}

export function computeRosterAndWaves(order: {
  playbookId: DispatchPlaybookId;
  dataSpec: DataRequirementSpec;
  runIntegrityCheck: boolean;
  alsoBuildSlides: boolean;
}): {
  assignedRoster: DispatchAgentRole[];
  estimatedWaves: DispatchAgentRole[][];
} {
  switch (order.playbookId) {
    case 'express_format':
      return {
        assignedRoster: ['chief_dispatcher', 'word_formatter'],
        estimatedWaves: [['chief_dispatcher'], ['word_formatter']],
      };
    case 'express_data': {
      const waves: DispatchAgentRole[][] = [
        ['chief_dispatcher'],
        ['data_specialist'],
      ];
      const roster: DispatchAgentRole[] = ['chief_dispatcher', 'data_specialist'];
      if (order.alsoBuildSlides) {
        roster.push('slide_architect');
        waves.push(['slide_architect']);
      }
      return { assignedRoster: roster, estimatedWaves: waves };
    }
    case 'integrity_shield':
      return {
        assignedRoster: ['chief_dispatcher', 'integrity_humanizer'],
        estimatedWaves: [['chief_dispatcher'], ['integrity_humanizer']],
      };
    case 'surgical_revision': {
      const waves: DispatchAgentRole[][] = [
        ['chief_dispatcher'],
        ['knowledge_curator'],
        ['rubric_auditor'],
      ];
      if (order.runIntegrityCheck) waves.push(['integrity_humanizer']);
      waves.push(['word_formatter']);
      return { assignedRoster: waves.flat(), estimatedWaves: waves };
    }
    case 'slide_deck':
      return {
        assignedRoster: [
          'chief_dispatcher',
          'knowledge_curator',
          'slide_architect',
        ],
        estimatedWaves: [
          ['chief_dispatcher'],
          ['knowledge_curator'],
          ['slide_architect'],
        ],
      };
    case 'full_research_dag':
    default: {
      const wave2: DispatchAgentRole[] = order.dataSpec.required
        ? ['data_specialist', 'source_hunter']
        : ['source_hunter'];
      const postWave: DispatchAgentRole[] = ['word_formatter'];
      if (order.alsoBuildSlides) postWave.push('slide_architect');

      // Voice Editor & Local AI/Plagiarism Gate (integrity_humanizer) ALWAYS runs
      // right after Rubric & Fact Auditor and BEFORE Word Formatter exports final .DOCX.
      const waves: DispatchAgentRole[][] = [
        ['chief_dispatcher', 'knowledge_curator'],
        wave2,
        ['outline_architect'],
        ['academic_writer'],
        ['rubric_auditor'],
        ['integrity_humanizer'],
        postWave,
      ];
      return {
        assignedRoster: Array.from(new Set(waves.flat())),
        estimatedWaves: waves,
      };
    }
  }
}

const buildCleanRosterAndWaves = computeRosterAndWaves;

export function buildWorkOrderFromPromptAndFiles(params: {
  prompt: string;
  uploadedFiles?: UploadedDispatchInputFile[];
  linkedOrderCode?: string;
  vaultSnapshot?: SecondBrainIndexSnapshot | null;
  pauseAfterOutline?: boolean;
  blueprint?: MissionBlueprint;
}): DispatchWorkOrder {
  const intake = inspectIntake(params.prompt, params.uploadedFiles || []);
  const files = intake.ambiguous ? [] : params.uploadedFiles || [];
  const filesCombinedText = files.map((f) => f.textContent).join('\n\n');
  const combinedText = `${params.prompt}\n\n${filesCombinedText}`;
  const bp = intake.ambiguous ? undefined : params.blueprint && intake.selectedCaseEntity
    ? { ...params.blueprint, selectedCaseEntity: intake.selectedCaseEntity }
    : params.blueprint;
  const intakeQuestions = intake.questions;
  if (bp?.topicOptions?.length && !bp.chosenTopicArea && (bp.needsDataset || bp.dataStrategy === 'uploaded_csv')) {
    intakeQuestions.push({ id: 'q_research_topic', field: 'researchTopic', options: [], allowCustomText: true,
      question: 'Bạn chọn đề tài và biến kết quả nào?', reason: bp.topicOptions.join(' · ') });
  }
  if (bp?.needsDataset) {
    intakeQuestions.push({
      id: 'q_dataset', field: 'dataset', options: [],
      question: 'Chưa có dữ liệu cho phần phân tích định lượng.',
      reason: 'Có thể xem kế hoạch trước khi có dữ liệu. Để tiếp tục, đính kèm CSV đã ẩn danh có tiêu đề cột và dữ liệu thực. Data Lab hiện hỗ trợ mã biến khảo sát; không tự tạo số liệu.',
    });
  }

  const {
    serviceCategory,
    playbookId,
    alsoBuildSlides,
    runIntegrityCheck,
  } = detectServiceAndPlaybook(params.prompt, files);

  const fallbackTopic =
    isGenericCommandPrompt(params.prompt) && files.length > 0
      ? files[0].name.replace(/\.[a-z0-9]+$/i, '').replace(/[_-]+/g, ' ')
      : extractCleanTopicHeadline(params.prompt, files);
  const topic = bp?.academicTitle || fallbackTopic;
  const targetWordCount = bp?.targetWordCount ?? parseTargetWordCount(combinedText);
  const writingLanguage =
    bp?.writingLanguage ?? parseWritingLanguage(params.prompt, filesCombinedText);
  const citationStyle = bp?.citationStyle ?? parseCitationStyle(combinedText);
  const universityPresetId = parseUniversityPreset(combinedText);
  const documentType = parseDocumentType(combinedText);
  const slideCount = parseSlideCount(combinedText);

  let dataSpec = parseDataRequirement(params.prompt, files);
  if (bp && bp.dataStrategy === 'none') {
    dataSpec = {
      ...dataSpec,
      required: false,
      mode: 'none',
      sampleSize: null,
    };
  } else if (bp && bp.dataStrategy !== 'none') {
    const mappedMode: DataRequirementSpec['mode'] =
      bp.dataStrategy === 'primary_survey_spss'
        ? 'spss_quantitative'
        : bp.dataStrategy;
    dataSpec = {
      ...dataSpec,
      required: true,
      mode: mappedMode,
      sampleSize: parseSampleSize(params.prompt) ?? bp.dataModelPlan?.sampleSize ?? dataSpec.sampleSize,
      likertScale: bp.dataModelPlan?.likertScale ?? dataSpec.likertScale,
      targetAdjRSquare: bp.dataModelPlan?.targetAdjRSquare,
      constructHints:
        bp.dataModelPlan?.constructs.map((c) => `${c.code}: ${c.name}`) ||
        dataSpec.constructHints,
    };
  }

  const extractedTasks =
    bp && bp.exactSections.length > 0
      ? bp.exactSections
          .filter((s) => s.targetWords > 0)
          .map((s) => ({
            label: s.title,
            weightPct: s.markWeight,
            targetWords: s.targetWords,
          }))
      : parseExtractedTasks(combinedText, targetWordCount);

  const topicProbe = bp?.narrowedTopic || params.prompt;
  const retrieval = retrieveSecondBrainContext(params.vaultSnapshot || null, {
    topic,
    subject: bp?.courseName || '',
    documentType,
    instructions: `${topicProbe}\n${combinedText.slice(0, 2800)}`,
    mode: 'outline',
    maxChunks: 12,
    maxCharsBudget: 9000,
  });
  const noteIndex = new Map(
    (params.vaultSnapshot?.notes || []).map((n) => [n.id, n])
  );
  const matchedByNote = new Map<string, SecondBrainNoteMatch>();
  for (const ch of retrieval.matchedChunks) {
    const prev = matchedByNote.get(ch.noteId);
    if (!prev || ch.score > prev.score) {
      matchedByNote.set(ch.noteId, {
        noteId: ch.noteId,
        title: ch.noteTitle,
        vaultPath: ch.vaultPath,
        category: ch.category,
        score: ch.score,
      });
    }
  }
  const topicTokens = Array.from(
    new Set(
      tokenizeAcademicText(topicProbe).filter(
        (t) => t.length >= 4 && !GENERIC_TOPIC_TOKENS.has(t)
      )
    )
  );
  const knowledgeMatches = Array.from(matchedByNote.values())
    .filter((m) => {
      const note = noteIndex.get(m.noteId);
      const cat = note?.category || m.category;
      if (cat === 'moc' || cat === 'playbook' || cat === 'university') return false;
      if (
        bp?.briefConstraints.forbidUnsolicitedTemplates &&
        cat === 'exemplar' &&
        /smart|kpi/i.test(note?.id || m.noteId)
      ) {
        return false;
      }
      if (!note || note.vaultPath.startsWith('07_AssignMart_Office/')) return false;
      const meta = new Set(
        tokenizeAcademicText(
          [
            note.title,
            ...note.aliases,
            ...note.keywords,
            ...note.subjects,
            ...note.tags,
          ].join(' ')
        )
      );
      const hits = topicTokens.filter((t) => meta.has(t)).length;
      const need = topicTokens.length >= 3 ? 2 : 1;
      return hits >= need && hits / Math.max(1, topicTokens.length) >= 0.34;
    })
    .sort((a, b) => b.score - a.score);
  const topScore = knowledgeMatches.length > 0 ? knowledgeMatches[0].score : 0;

  const { assignedRoster, estimatedWaves } = buildCleanRosterAndWaves({
    playbookId,
    dataSpec,
    runIntegrityCheck,
    alsoBuildSlides,
  });

  return {
    id: `wo_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    title: intake.ambiguous ? 'Chọn đề cần xử lý' : bp?.academicTitle || topic.slice(0, 140),
    topic,
    subject:
      bp?.courseName ||
      knowledgeMatches[0]?.title ||
      (documentType === 'vn_thesis' ? 'Khóa luận / Luận văn' : 'Học thuật'),
    linkedOrderCode: (params.linkedOrderCode || '').trim(),
    serviceCategory,
    playbookId,
    documentType,
    writingLanguage,
    targetWordCount,
    citationStyle,
    universityPresetId,
    slideCount,
    pauseAfterOutline: Boolean(params.pauseAfterOutline),
    runIntegrityCheck,
    alsoBuildSlides,
    rawPrompt: params.prompt,
    intakeQuestions: playbookId === 'integrity_shield' ? (integrityInput(params.prompt, files) ? [] : [integrityTextQuestion]) : playbookId === 'express_format' ? [] : intakeQuestions,
    selectedCaseEntity: intake.selectedCaseEntity,
    caseReuse: intake.caseReuse,
    extractedTasks,
    dataSpec,
    assignedRoster,
    estimatedWaves,
    knowledgeMatches,
    knowledgeCoverageScore: topScore,
    knowledgeConfirmedByUser: false,
    ...(bp ? { blueprint: bp } : {}),
  };
}

export function evaluateDispatchReadiness(
  order: DispatchWorkOrder,
  vaultSnapshot?: SecondBrainIndexSnapshot | null,
  _uploadedContextWordCount = 0
): DispatchReadinessResult {
  const questions = [...(order.intakeQuestions || [])];
  const blockingReasons = questions.map(q => q.question);

  const hasVaultIndex = Boolean(
    vaultSnapshot && Array.isArray(vaultSnapshot.notes) && vaultSnapshot.notes.length > 0
  );
  const matchedNotesCount = order.knowledgeMatches.length;
  const topMatchScore = order.knowledgeCoverageScore;
  const knowledgeSufficient =
    matchedNotesCount > 0 ||
    order.knowledgeConfirmedByUser ||
    order.playbookId === 'express_format' ||
    order.playbookId === 'express_data' ||
    order.playbookId === 'integrity_shield';

  const officeSummary = officeCoverage(vaultSnapshot, order.assignedRoster,
    [order.rawPrompt, ...order.extractedTasks.map(task => task.label)]);
  const knowledgeSummary =
    matchedNotesCount > 0
      ? `Đã kết nối ${matchedNotesCount} ghi chú học thuật liên quan từ Obsidian Second Brain (điểm khớp cao nhất: ${topMatchScore}).`
      : order.knowledgeConfirmedByUser
        ? 'Đã được phép tìm nguồn bên ngoài. Chưa xác minh nguồn.'
        : 'Chưa tìm thấy ghi chú chuyên ngành phù hợp. Độ dài của đề không chứng minh có đủ học liệu.';

  if (questions.some(q => q.field === 'deliverableId')) {
    return { ready: false, questions, blockingReasons,
      knowledgeCoverage: { hasVaultIndex, matchedNotesCount, topMatchScore, sufficient: false, summary: 'Chọn một đề trước khi kiểm tra học liệu.' } };
  }

  if (order.playbookId === 'express_data') {
    if (
      order.dataSpec.mode !== 'uploaded_csv' &&
      (!order.dataSpec.sampleSize || order.dataSpec.sampleSize < 10)
    ) {
      blockingReasons.push('Chưa xác định cỡ mẫu khảo sát (N).');
      questions.push({
        id: 'q_sample_size',
        field: 'sampleSize',
        question: 'Bạn muốn chạy bộ dữ liệu khảo sát với cỡ mẫu (N) bao nhiêu phiếu?',
        reason: 'Chuyên viên Data Lab cần số lượng mẫu chính xác để chạy bảng tần số, Cronbach Alpha và cắt biểu đồ.',
        options: [
          { value: '35', label: 'N = 35 phiếu (Khảo sát tiểu luận / môn học nhỏ)', recommended: true },
          { value: '150', label: 'N = 150 phiếu (Chuẩn bài tập lớn / NCKH)' },
          { value: '250', label: 'N = 250 phiếu (Chuẩn Khóa luận / Luận văn EFA + Hồi quy)' },
        ],
        allowCustomText: true,
      });
    }
  }

  if (order.playbookId === 'full_research_dag') {
    if (!order.writingLanguage) {
      blockingReasons.push('Chưa xác định ngôn ngữ viết bài (Tiếng Việt / Tiếng Anh).');
      questions.push({
        id: 'q_language',
        field: 'writingLanguage',
        question: 'Bài này cần chấp bút bằng ngôn ngữ nào?',
        reason: 'Đảm bảo toàn bộ dàn ý, thuật ngữ học thuật và danh mục trích dẫn đồng nhất ngay từ đầu.',
        options: [
          { value: 'Vietnamese', label: 'Tiếng Việt học thuật', recommended: true },
          { value: 'English', label: 'English (Academic UK/US)' },
          { value: 'Bilingual', label: 'Song ngữ Anh - Việt' },
        ],
      });
    }

    if (!order.targetWordCount) {
      blockingReasons.push('Chưa xác định tổng số từ mục tiêu (Word Count).');
      questions.push({
        id: 'q_word_count',
        field: 'targetWordCount',
        question: 'Tổng số từ mục tiêu (Word Count) của bài là bao nhiêu?',
        reason: 'Kiến trúc sư Dàn ý cần con số chính xác để phân bổ tỷ trọng từ cho từng chương mục khớp rubric.',
        options: [
          { value: '2000', label: '2.000 từ (Essay / Tiểu luận tiêu chuẩn)', recommended: true },
          { value: '3000', label: '3.000 từ (Bài tập lớn / Report chuyên sâu)' },
          { value: '5000', label: '5.000 từ (Đề tài NCKH / Tiểu luận dài)' },
          { value: '10000', label: '10.000 từ (Khóa luận / Dissertation)' },
        ],
        allowCustomText: true,
      });
    }

    if (
      !questions.some(q => q.field === 'dataset') &&
      order.dataSpec.required &&
      order.dataSpec.mode !== 'uploaded_csv' &&
      (!order.dataSpec.sampleSize || order.dataSpec.sampleSize < 10)
    ) {
      blockingReasons.push('Đề bài có chạy dữ liệu thực nghiệm nhưng chưa rõ cỡ mẫu (N).');
      questions.push({
        id: 'q_sample_size',
        field: 'sampleSize',
        question: 'Phần chạy dữ liệu khảo sát / SPSS cần cỡ mẫu (N) bao nhiêu người?',
        reason: 'Để số liệu trên bảng biểu cắt từ Data Lab khớp tuyệt đối 100% với lời văn phân tích trong bài.',
        options: [
          { value: '150', label: 'N = 150 phiếu (Phổ biến cho bài định lượng SPSS)', recommended: true },
          { value: '220', label: 'N = 220 phiếu (Độ tin cậy cao cho EFA & Hồi quy)' },
          { value: '45', label: 'N = 45 phiếu (Khảo sát Google Form môn học)' },
        ],
        allowCustomText: true,
      });
    }

    if (!knowledgeSufficient) {
      blockingReasons.push(
        'Kho tri thức Obsidian Second Brain chưa có ghi chú chuyên ngành trực tiếp cho đề tài này.'
      );
      questions.push({
        id: 'q_knowledge_scope',
        field: 'knowledgeScope',
        question:
          'Kho Obsidian Second Brain hiện chưa có ghi chú chuyên sâu về mảng đề tài này. Bạn muốn Trưởng phòng xử lý thế nào?',
        reason:
          'Tuân thủ nguyên tắc không viết bừa khi thiếu tri thức nền: cần bạn xác nhận nguồn học liệu trước khi điều phối.',
        options: [
          {
            value: 'confirm_web_research_and_distill',
            label:
              'Xác nhận: Cho phép chuyên viên Săn nguồn tìm bài báo DOI thực tế (Crossref/Perplexity) để làm & tự lưu kiến thức mới vào Obsidian',
            recommended: true,
          },
          {
            value: 'wait_upload_materials',
            label:
              'Tạm dừng: Để tôi tải thêm slide bài giảng / tài liệu môn học hoặc đồng bộ thêm ghi chú Obsidian trước',
          },
        ],
      });
    }
  }

  return {
    ready: questions.length === 0,
    blockingReasons,
    questions,
    knowledgeCoverage: {
      hasVaultIndex,
      matchedNotesCount,
      topMatchScore,
      sufficient: knowledgeSufficient,
      officeSummary,
      summary: `${knowledgeSummary} ${officeSummary}.`,
    },
  };
}

export function applyClarificationAnswers(
  order: DispatchWorkOrder,
  answers: Partial<
    Record<ClarificationQuestion['field'], string>
  >
): DispatchWorkOrder {
  const next: DispatchWorkOrder = {
    ...order,
    dataSpec: { ...order.dataSpec },
  };

  if (answers.writingLanguage) {
    const lang = answers.writingLanguage.trim();
    if (lang === 'English' || lang === 'Vietnamese' || lang === 'Bilingual') {
      next.writingLanguage = lang;
    }
  }

  if (answers.targetWordCount) {
    const parsed = Number.parseInt(
      answers.targetWordCount.replace(/[^\d]/g, ''),
      10
    );
    if (Number.isFinite(parsed) && parsed >= 250 && parsed <= 80000) {
      next.targetWordCount = parsed;
    }
  }

  if (answers.citationStyle) {
    const st = answers.citationStyle.trim();
    if (st === 'APA' || st === 'Harvard' || st === 'IEEE' || st === 'MLA') {
      next.citationStyle = st;
    }
  }

  if (answers.sampleSize) {
    const parsedN = Number.parseInt(
      answers.sampleSize.replace(/[^\d]/g, ''),
      10
    );
    if (Number.isFinite(parsedN) && parsedN >= 10 && parsedN <= 5000) {
      next.dataSpec.required = true;
      next.dataSpec.sampleSize = parsedN;
    }
  }

  if (answers.dataMode) {
    const mode = answers.dataMode.trim();
    if (
      mode === 'none' ||
      mode === 'google_form' ||
      mode === 'spss_quantitative' ||
      mode === 'both'
    ) {
      next.dataSpec.mode = mode;
      next.dataSpec.required = mode !== 'none';
    }
  }

  if (answers.universityPreset) {
    next.universityPresetId = answers.universityPreset.trim();
  }

  if (answers.slideCount) {
    const sc = Number.parseInt(answers.slideCount.replace(/[^\d]/g, ''), 10);
    if (Number.isFinite(sc) && sc >= 5 && sc <= 40) {
      next.slideCount = sc;
    }
  }

  if (
    answers.knowledgeScope === 'confirm_web_research_and_distill'
  ) {
    next.knowledgeConfirmedByUser = true;
  }

  const rebuilt = buildCleanRosterAndWaves({
    playbookId: next.playbookId,
    dataSpec: next.dataSpec,
    runIntegrityCheck: next.runIntegrityCheck,
    alsoBuildSlides: next.alsoBuildSlides,
  });
  next.assignedRoster = rebuilt.assignedRoster;
  next.estimatedWaves = rebuilt.estimatedWaves;

  return next;
}

export function createInitialAgentStates(
  assignedRoster: DispatchAgentRole[],
  delegatedTickets?: Partial<Record<DispatchAgentRole, RoleTaskTicket>>
): Record<DispatchAgentRole, AgentActivityState> {
  const assignedSet = new Set(assignedRoster);
  const record = {} as Record<DispatchAgentRole, AgentActivityState>;

  for (const role of OFFICE_ROLES_ORDERED) {
    const seat = OFFICE_ROSTER[role];
    const isAssigned = assignedSet.has(role);
    const ticket = delegatedTickets?.[role];
    record[role] = {
      role,
      status: isAssigned ? 'idle' : 'skipped',
      progressPct: 0,
      speechBubble: isAssigned
        ? ticket
          ? ticket.objective.slice(0, 60)
          : `Sẵn sàng tại ${seat.roomCode}`
        : 'Không cần điều động cho đơn này',
      lastActionSummary: isAssigned
        ? ticket
          ? `Đã nhận phiếu việc: ${ticket.objective.slice(0, 80)}`
          : 'Đang trực tại bàn làm việc'
        : 'Nghỉ trực (Tối ưu nhân sự)',
      logs: [],
      artifactCount: 0,
      ...(ticket ? { assignedTicket: ticket } : {}),
    };
  }
  return record;
}
