import { deliveryReview } from './deliveryReview';
import { sourceOverlap } from './sourceOverlap';
import { reviewShortAnswer } from './shortAnswerReview';
import { shortExercise } from './shortExercises';
import { preservesCaseDraft } from './caseSegments';
import { caseConsistency, preservesRates } from './caseConsistency';
import { courseSources } from './courseSources';
import { courseLocators, courseNote, shapeCourseParagraphs } from './courseLocators';
import { missingTables, namedDepartments } from './requiredTables';
import { normalizeHeading, generateCheckedOutline, scopedInstructions, scopedKnowledge } from './writerContract';
import { preservesVoiceEvidence } from './voiceEvidence';
import { auditDataClaims } from './dataAudit';
import { supplementUploadedSourceRecords, supplementReferenceRecords, auditEvidence, summarizeEvidenceAudit, type EvidenceAudit, type EvidenceRecord } from './evidenceAudit';
import {
  ACADEMIC_FORMAT_PRESETS,
  type AcademicPresetKey,
  type SessionContextFile,
  type WriterOutlineSection,
  type WriterSession,
} from '../../components/admin/writer/types';
import {
  analyzeInTextCitations,
  isReferencesSectionTitle,
  parseAiOutlineJson,
  renumberMarkdownTablesAcrossOutline,
  type PaperAuditIssue,
} from '../aiWriterClient';
import { retrieveSecondBrainContext } from '../secondBrain/retrievalEngine';
import type { SecondBrainIndexSnapshot } from '../secondBrain/types';
import { proposedFormulaRepair, planningTableAdvice, deliveryStatus, budgetConflict, argumentChecks, assignmentText, caseOpening, reviewManuscript } from './manuscriptReview';
import { countWords, MIN_HIX_CHUNK_WORDS } from '../wordHumanizer';
import { sanitizeSurgicalReplacement } from '../surgicalRevision';
import {
  createDefaultFormatterConfig,
  type UniversityPresetId,
  type WordFormatterConfig,
} from '../wordFormatter/typesAndPresets';
import { isGenericCommandPrompt } from './cognitiveDispatcher';
import type { DispatchApi } from './dispatchApi';
import { integrityInput } from './integrityShield';
import { runLocalAiDetectorV3OnText } from './liveDispatchApi';
import { searchFreeScholarlySources } from './scholarlySearchClient';
import type {
  AuditArtifactSummary,
  DispatchBlackboard,
  DispatchWorkOrder,
  ExportArtifactItem,
  FactCitationAuditSummary,
  IntegrityArtifactSummary,
  SecondBrainNoteMatch,
  SlideDeckArtifact,
  SlideItemSpec,
  SourceArtifactBundle,
  VoiceEditorRoundMetric,
} from './types';

function toBase64Utf8(text: string): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(text, 'utf8').toString('base64');
  }
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 1) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin);
}

function makeTextExport(params: {
  id: string;
  label: string;
  fileName: string;
  mimeType: string;
  content: string;
  createdBy: ExportArtifactItem['createdBy'];
}): ExportArtifactItem {
  const utf8BomContent = params.mimeType.includes('csv')
    ? `\uFEFF${params.content}`
    : params.content;
  const b64 = toBase64Utf8(utf8BomContent);
  return {
    id: params.id,
    label: params.label,
    fileName: params.fileName,
    mimeType: params.mimeType,
    dataUrl: `data:${params.mimeType};charset=utf-8;base64,${b64}`,
    sizeBytes: new TextEncoder().encode(utf8BomContent).byteLength,
    createdBy: params.createdBy,
  };
}

function truncateAtWordBoundary(text: string, maxLen: number): string {
  const clean = (text || '').trim().replace(/\s+/g, ' ');
  if (clean.length <= maxLen) return clean;
  const sliced = clean.slice(0, maxLen);
  const lastSpace = sliced.lastIndexOf(' ');
  return lastSpace >= Math.floor(maxLen * 0.55)
    ? sliced.slice(0, lastSpace).trimEnd()
    : sliced.trimEnd();
}

function mapCitationToAcademicPreset(
  citationStyle: DispatchWorkOrder['citationStyle']
): Exclude<AcademicPresetKey, 'CUSTOM'> {
  if (citationStyle === 'Harvard') return 'HARVARD';
  if (citationStyle === 'IEEE') return 'IEEE';
  if (citationStyle === 'MLA') return 'MLA9';
  return 'APA7';
}

function mapUniversityPresetToFormatterConfig(
  order: DispatchWorkOrder
): WordFormatterConfig {
  const u = (order.universityPresetId || '').toLowerCase();
  let presetId: Exclude<UniversityPresetId, 'custom'> = 'vn_moet';
  if (order.documentType === 'vn_thesis' || u === 'neu' || u === 'ueh' || u === 'ftu' || u === 'vlu') {
    presetId = 'vn_thesis';
  } else if (u === 'rmit' || order.citationStyle === 'Harvard') {
    presetId = 'harvard';
  } else if (order.citationStyle === 'IEEE') {
    presetId = 'ieee';
  } else if (order.writingLanguage === 'English') {
    presetId = 'apa7';
  }
  const cfg = createDefaultFormatterConfig(presetId);
  cfg.language = order.writingLanguage === 'English' ? 'en' : 'vi';
  cfg.referenceStandard =
    order.citationStyle === 'Harvard'
      ? 'harvard'
      : order.citationStyle === 'IEEE'
        ? 'ieee'
        : order.writingLanguage === 'English'
          ? 'apa7'
          : 'moet_vn';
  if (order.playbookId === 'express_format' && /giữ nguyên (?:toàn bộ )?(?:nội dung|văn bản)|(?:keep|preserve) (?:all |the )?(?:text|content|wording)\b/i.test(order.rawPrompt)) {
    cfg.preserveDocumentContent = true;
  }
  return cfg;
}

export function createSessionFromWorkOrder(
  order: DispatchWorkOrder,
  blackboard: DispatchBlackboard
): WriterSession {
  const nowIso = new Date().toISOString();
  const wordCount = order.targetWordCount || 2000;
  const presetKey = mapCitationToAcademicPreset(order.citationStyle);
  const defaultOutline =
    blackboard.outlineSections && blackboard.outlineSections.length > 0
      ? blackboard.outlineSections
      : parseAiOutlineJson('', wordCount, order.citationStyle);

  const contextFiles: SessionContextFile[] = [...(blackboard.contextFiles || [])];
  for (const uf of blackboard.uploadedFiles) {
    if (!uf.textContent.trim()) continue;
    if (contextFiles.some((f) => f.name === uf.name)) continue;
    contextFiles.push({
      id: uf.id,
      name: uf.name,
      content: uf.textContent,
      wordCount: uf.wordCount,
      uploadedAt: nowIso,
    });
  }

  if (
    blackboard.dataBundle?.markdownTablesBlock?.trim() &&
    !contextFiles.some((f) => f.id === 'datalab_markdown_tables')
  ) {
    contextFiles.push({
      id: 'datalab_markdown_tables',
      name: `Editable_APA_Tables_N${blackboard.dataBundle.sampleSize}.md`,
      content: `=== EDITABLE TABLES: preserve provenance; generated rows are not observed data. ===\n\n${blackboard.dataBundle.markdownTablesBlock}`,
      wordCount: countWords(blackboard.dataBundle.markdownTablesBlock),
      uploadedAt: nowIso,
    });
  }

  if (
    blackboard.dataBundle?.apaReportText?.trim() &&
    !contextFiles.some((f) => f.id === 'datalab_apa_report')
  ) {
    contextFiles.push({
      id: 'datalab_apa_report',
      name: `KetQua_ThongKe_APA_N${blackboard.dataBundle.sampleSize}.txt`,
      content: blackboard.dataBundle.apaReportText,
      wordCount: countWords(blackboard.dataBundle.apaReportText),
      uploadedAt: nowIso,
    });
  }

  if (
    blackboard.obsidianContextBlock?.trim() &&
    !contextFiles.some((f) => f.id === 'obsidian_second_brain_pack')
  ) {
    contextFiles.push({
      id: 'obsidian_second_brain_pack',
      name: 'Obsidian_Second_Brain_Knowledge.md',
      content: blackboard.obsidianContextBlock,
      wordCount: countWords(blackboard.obsidianContextBlock),
      uploadedAt: nowIso,
    });
  }

  const bp = order.blueprint;
  const allDataImages = blackboard.dataBundle?.contextImages || [];
  const contextImages = bp?.briefConstraints?.forbidStatisticalTableScreenshots
    ? allDataImages.filter((img) => img.insertIntoPaper)
    : allDataImages;
  const lang = order.writingLanguage || 'Vietnamese';
  const cleanTitle =
    bp?.academicTitle && !isGenericCommandPrompt(bp.academicTitle)
      ? bp.academicTitle
      : !isGenericCommandPrompt(order.title)
        ? order.title
        : lang === 'Vietnamese' ? 'Bài tập' : 'Assignment';
  const cleanTopic =
    bp?.narrowedTopic && !isGenericCommandPrompt(bp.narrowedTopic)
      ? bp.narrowedTopic
      : cleanTitle;

  const { prompt, specialRules } = scopedInstructions(order);
  const instructionsParts: string[] = prompt ? [prompt] : [];
  if (bp) {
    instructionsParts.push(
      `=== CHIEF DISPATCHER EXECUTION BLUEPRINT ===`,
      `Academic Title: ${bp.academicTitle}`,
      ...(bp.chosenTopicArea ? [`Chosen Topic Area: ${bp.chosenTopicArea}`] : []),
      ...(bp.genre ? [`Genre: ${bp.genre}`] : []),
      ...(bp.methodology ? [`Method: ${bp.methodology}`] : []),
      ...(bp.audience ? [`Audience: ${bp.audience}`] : []),
      ...(bp.selectedCaseEntity ? [`Case: ${bp.selectedCaseEntity}`] : []),
      ...(bp.wordPolicy ? [`Word policy: ${JSON.stringify(bp.wordPolicy)}`] : []),
      ...(bp.researchQuestion ? [`Research question: ${bp.researchQuestion}`] : []),
      ...(bp.hypotheses?.length ? [`Hypotheses:\n${bp.hypotheses.join('\n')}`] : []),
      ...(bp.requiredFrameworks && bp.requiredFrameworks.length > 0
        ? [`MANDATORY FRAMEWORKS / MODELS TO APPLY:\n${bp.requiredFrameworks.map((f) => `- ${f}`).join('\n')}`]
        : []),
      `MANDATORY BRIEF CONSTRAINTS:\n${specialRules.map((r) => `- ${r}`).join('\n')}`
    );
    if (bp.optionalResources?.length) instructionsParts.push('Optional readings and illustrative examples in the brief are not mandatory.');
  }

  const mutedNoteIds = bp?.briefConstraints?.forbidUnsolicitedTemplates
    ? ['ex-smart-kpi-action-plan']
    : [];

  return {
    id: `ws_dispatch_${order.id}`,
    title: order.linkedOrderCode
      ? `${order.linkedOrderCode} · ${cleanTitle}`
      : cleanTitle,
    linkedOrderCode: order.linkedOrderCode || '',
    subject: bp?.courseName || order.subject || 'Học thuật',
    topic: cleanTopic,
    documentType: order.documentType,
    targetWordCount: wordCount,
    citationStyle: order.citationStyle,
    writingLanguage: lang,
    dispatchBrief: bp ? {
      genre: bp.genre, methodology: bp.methodology, audience: bp.audience,
      selectedCaseEntity: bp.selectedCaseEntity, specialRules,
      exactSections: bp.exactSections, wordPolicy: bp.wordPolicy, wordRange: bp.wordRange, sectionsPrescribed: bp.sectionsPrescribed,
    } : undefined,
    academicTone:
      lang === 'English'
        ? 'Precise, evidence-led prose suited to the requested genre and audience'
        : 'Văn phong Nghiên cứu Khoa học / Học thuật Đại học Chuẩn mực',
    instructions: instructionsParts.join('\n\n'),
    rubricNotes: [
      ...(order.extractedTasks.length > 0
        ? order.extractedTasks.map(
            (t, i) =>
              `${i + 1}. ${t.label}${t.weightPct ? ` (${t.weightPct}%)` : ''}${t.targetWords ? ` ~${t.targetWords}w` : ''}`
          )
        : []),
      ...(bp?.rubricCriteria && bp.rubricCriteria.length > 0
        ? ['--- RUBRIC CRITERIA ---', ...bp.rubricCriteria]
        : []),
    ].join('\n'),
    format: {
      ...ACADEMIC_FORMAT_PRESETS[presetKey].config,
      runningHeader: truncateAtWordBoundary(cleanTitle, 62),
    },
    outline: defaultOutline,
    contextFiles,
    ...(contextImages.length > 0 ? { contextImages } : {}),
    activeSectionId: defaultOutline[0]?.id || '',
    viewMode: 'sections',
    fullPaperOverride: '',
    batchStatus: 'idle',
    researchedSources: blackboard.sourceBundle?.formattedSourcesBlock,
    researchedSourcesTopic: blackboard.sourceBundle ? cleanTopic : undefined,
    secondBrain: {
      enabled: !bp, // Scoped vault excerpts are already attached; avoid a second unfiltered retrieval.
      pinnedNoteIds: blackboard.matchedNotes.map((m) => m.noteId),
      mutedNoteIds,
    },
    historyStack: [],
    historyIndex: -1,
    updatedAt: nowIso,
  };
}

// ============================================================================
// 1. Knowledge Curator (Obsidian Second Brain RAG)
// ============================================================================
export async function runKnowledgeCurator(
  order: DispatchWorkOrder,
  blackboard: DispatchBlackboard,
  vaultSnapshot: SecondBrainIndexSnapshot | null,
  onProgress?: (pct: number, msg: string) => void
): Promise<{
  promptBlock: string;
  matchedNotes: SecondBrainNoteMatch[];
  verifiedCitations: string[];
}> {
  onProgress?.(20, 'Quét kho tri thức Obsidian Second Brain...');
  const filesExcerpt = blackboard.uploadedFiles
    .map((f) => f.textContent.slice(0, 1500))
    .join('\n');
  const retrieval = retrieveSecondBrainContext(scopedKnowledge(order, vaultSnapshot), {
    subject: order.subject,
    topic: order.topic,
    documentType: order.documentType,
    writingLanguage: order.writingLanguage || undefined,
    instructions: `${order.rawPrompt}\n${filesExcerpt}`.slice(0, 4500),
    mode: 'outline',
    maxChunks: 6,
    maxCharsBudget: 3600,
  });

  const matchedMap = new Map<string, SecondBrainNoteMatch>();
  for (const ch of retrieval.matchedChunks) {
    const prev = matchedMap.get(ch.noteId);
    if (!prev || ch.score > prev.score) {
      matchedMap.set(ch.noteId, {
        noteId: ch.noteId,
        title: ch.noteTitle,
        vaultPath: ch.vaultPath,
        category: ch.category,
        score: ch.score,
      });
    }
  }
  const matchedNotes = Array.from(matchedMap.values()).sort(
    (a, b) => b.score - a.score
  );
  onProgress?.(
    100,
    `Đã nạp ${matchedNotes.length} ghi chú Obsidian & ${retrieval.verifiedCitations.length} trích dẫn xác thực`
  );
  return {
    promptBlock: retrieval.promptBlock,
    matchedNotes,
    verifiedCitations: retrieval.verifiedCitations,
  };
}

// ============================================================================
// 2. Source Hunter (Obsidian Verified Citations + Perplexity / Crossref)
// ============================================================================
export async function runSourceHunterWorker(
  order: DispatchWorkOrder,
  blackboard: DispatchBlackboard,
  api: DispatchApi,
  obsidianCitations: string[] = [],
  onProgress?: (pct: number, msg: string) => void
): Promise<SourceArtifactBundle> {
  onProgress?.(15, 'Truy vấn song song Crossref + OpenAlex (miễn phí) & Perplexity...');
  const tempSession = createSessionFromWorkOrder(order, blackboard);
  const queries =
    order.blueprint?.scholarlySearchQueries &&
    order.blueprint.scholarlySearchQueries.length > 0
      ? order.blueprint.scholarlySearchQueries
      : [tempSession.topic];

  // 1. Run FREE OpenAlex + Crossref search AND Perplexity research in parallel!
  const [freeResult, perplexityResult] = await Promise.all([
    searchFreeScholarlySources({
      queries,
      citationStyle: order.citationStyle,
      maxResults: 14,
    }).catch(() => ({ papers: [], formattedDossier: '' })),
    api
      .researchSources(tempSession)
      .then((text) => ({ ok: true as const, text: text || '' }))
      .catch((err) => ({
        ok: false as const,
        text: '',
        error: err instanceof Error ? err.message : 'Lỗi Perplexity',
      })),
  ]);

  const liveDossier = perplexityResult.ok ? perplexityResult.text : '';
  const perplexityUsed = liveDossier.trim().length > 0;
  const perplexityError = !perplexityResult.ok
    ? perplexityResult.error
    : undefined;

  if (
    freeResult.papers.length === 0 &&
    !perplexityUsed &&
    obsidianCitations.length === 0
  ) {
    throw new Error(
      `Chuyên viên Săn nguồn không thu thập được nguồn học thuật nào (${
        perplexityError || 'trống'
      }).`
    );
  }

  const blocks: string[] = [];
  if (freeResult.formattedDossier.trim()) {
    blocks.push(
      `=== VERIFIED PEER-REVIEWED JOURNAL SOURCES (OPENALEX + CROSSREF DOI — ${freeResult.papers.length} PAPERS) ===\n` +
        freeResult.formattedDossier.trim()
    );
  }
  if (liveDossier.trim()) {
    blocks.push(
      '=== LIVE WEB & SCHOLARLY DOSSIER (PERPLEXITY) ===\n' +
        liveDossier.trim()
    );
  }
  if (obsidianCitations.length > 0) {
    blocks.push(
      '=== VERIFIED CITATIONS FROM OBSIDIAN SECOND BRAIN ===\n' +
        obsidianCitations.map((c, i) => `[OB${i + 1}] ${c}`).join('\n')
    );
  }

  const formattedSourcesBlock = blocks.join('\n\n');
  const urlOrDoiMatches =
    formattedSourcesBlock.match(
      /https?:\/\/[^\s)]+|10\.\d{4,9}\/[-._;()/:A-Za-z0-9]+/g
    ) || [];
  const verifiedUrlCount = new Set(
    urlOrDoiMatches.map((u) => u.toLowerCase().replace(/[.,;]+$/, ''))
  ).size;
  const numberedLines = formattedSourcesBlock
    .split('\n')
    .filter((l) => /^\s*(?:\[\w+\]|\d+[.)]|[-•])\s+.{25,}/.test(l)).length;
  const sourceCount = Math.max(
    freeResult.papers.length + obsidianCitations.length,
    verifiedUrlCount,
    numberedLines
  );

  const perpLabel = perplexityUsed
    ? ` + Perplexity (${api.getRoleModelLabel?.('source_hunter') || api.researchProfile.model})`
    : perplexityError
      ? ` (Cảnh báo Perplexity lỗi: ${perplexityError.slice(0, 80)})`
      : '';

  onProgress?.(
    100,
    `Đã khóa ${sourceCount} nguồn (${verifiedUrlCount} DOI/URL xác minh)${perplexityError ? ' — Perplexity gặp lỗi' : ''}`
  );
  const records: EvidenceRecord[] = freeResult.papers.map((paper) => ({
    id: paper.doi || paper.id,
    authors: paper.authors,
    year: paper.year,
    title: paper.title,
    ...(paper.abstractSnippet ? { abstractSnippet: paper.abstractSnippet } : {}),
  }));
  return {
    formattedSourcesBlock,
    sourceCount,
    verifiedUrlCount,
    obsidianCitationsUsed: obsidianCitations,
    perplexityUsed,
    perplexityModel: perplexityUsed
      ? api.getRoleModelLabel?.('source_hunter') || api.researchProfile.model
      : undefined,
    perplexityError,
    records,
    summaryHeadline: `${sourceCount} nguồn học thuật (${verifiedUrlCount} DOI/URL · ${freeResult.papers.length} OpenAlex/Crossref · ${obsidianCitations.length} Obsidian${perpLabel})`,
  };
}

// ============================================================================
// 3. Outline Architect (Rubric Weight Mapper + [FIGURE: IMG_X] Assignment)
// ============================================================================
export async function runOutlineArchitectWorker(
  order: DispatchWorkOrder,
  blackboard: DispatchBlackboard,
  api: Pick<DispatchApi, 'generateOutline'>,
  onProgress?: (pct: number, msg: string) => void
): Promise<WriterSession> {
  onProgress?.(20, 'Khởi tạo hồ sơ dàn ý & ánh xạ rubric...');
  const session = createSessionFromWorkOrder(order, blackboard);

  onProgress?.(55, 'Kiến trúc sư đang dựng khung chương mục chuẩn số từ...');
  const outline = await generateCheckedOutline(session, order.blueprint, input => api.generateOutline(input));

  // Ensure Appendix A exists if BriefConstraints requires primary survey questionnaire
  const needsAppendix = Boolean(
    order.blueprint?.briefConstraints.requireQuestionnaireAppendix &&
      blackboard.dataBundle?.questionnaireAppendixMarkdown
  );
  if (
    needsAppendix &&
    !outline.some((s) => /appendix|phụ\s+lục/i.test(s.title))
  ) {
    outline.push({
      id: 'sec_appendix_a',
      order: outline.length + 1,
      title:
        order.writingLanguage === 'English'
          ? 'Appendix A: Survey Instrument (Questionnaire)'
          : 'Phụ lục A: Bảng hỏi khảo sát',
      headingLevel: 'h1',
      targetWords: 0,
      guidanceNotes:
        'Attach the actual questionnaire matching the data source.',
      content: '',
      status: 'idle',
    });
  }

  // Inject ONLY paper-eligible [FIGURE: IMG_X] placement cues into Data/Results sections
  const images = session.contextImages || [];
  if (images.length > 0 && outline.length > 0) {
    const dataSecIdx = outline.findIndex(
      (s) =>
        !isReferencesSectionTitle(s.title) &&
        !/appendix|phụ\s+lục/i.test(s.title) &&
        /(data\s+collection|summary\s+statistics|visualization|dữ\s+liệu|thống\s+kê\s+mô\s+tả)/i.test(
          `${s.title} ${s.guidanceNotes}`
        )
    );
    const analysisIdx = outline.findIndex(
      (s) =>
        !isReferencesSectionTitle(s.title) &&
        !/appendix|phụ\s+lục/i.test(s.title) &&
        /(kết\s+quả|phân\s+tích|dữ\s+liệu|thống\s+kê|khảo\s+sát|spss|findings|results|estimation|analysis|data|empirical)/i.test(
          `${s.title} ${s.guidanceNotes}`
        )
    );
    const bodyIndices = outline
      .map((s, idx) => ({ s, idx }))
      .filter(
        (x) =>
          !isReferencesSectionTitle(x.s.title) &&
          !/appendix|phụ\s+lục/i.test(x.s.title)
      );
    const targetIdx =
      dataSecIdx >= 0
        ? dataSecIdx
        : analysisIdx >= 0
          ? analysisIdx
          : bodyIndices.length > 1
            ? bodyIndices[Math.floor(bodyIndices.length / 2)].idx
            : 0;

    const tagsBlock = images
      .map((img) => `[FIGURE: ${img.tag}] (${img.caption})`)
      .join('; ');
    const curNotes = outline[targetIdx].guidanceNotes || '';
    if (!curNotes.includes('[FIGURE:')) {
      outline[targetIdx] = {
        ...outline[targetIdx],
        guidanceNotes: `${curNotes}\nMANDATORY: Place each supplied figure tag ALONE on its own line (never inline inside a sentence): ${tagsBlock}. In prose, refer to them sequentially as "Figure 1", "Figure 2" (NOT "Figure IMG_1"). Preserve data provenance and use the supplied values for N = ${blackboard.dataBundle?.sampleSize} from Editable_APA_Tables_N${blackboard.dataBundle?.sampleSize}.md. NEVER invent [FIGURE: ...] descriptions or write "To calculate".`.trim(),
      };
    }
  }

  const nextSession: WriterSession = {
    ...session,
    outline,
    activeSectionId: outline[0]?.id || '',
    updatedAt: new Date().toISOString(),
  };

  onProgress?.(100, `Đã chốt dàn ý ${outline.length} mục`);
  return nextSession;
}

// ============================================================================
// 4. Academic Writer (Full Context, High-Quality Section-by-Section Writing)
// ============================================================================
export async function runAcademicWriterWorker(
  order: DispatchWorkOrder,
  blackboard: DispatchBlackboard,
  api: DispatchApi,
  onProgress?: (pct: number, msg: string) => void
): Promise<WriterSession> {
  let session: WriterSession =
    blackboard.writerSession || createSessionFromWorkOrder(order, blackboard);
  if (blackboard.outlineSections && blackboard.outlineSections.length > 0) {
    session = { ...session, outline: blackboard.outlineSections };
  }

  const total = session.outline.length;
  for (let i = 0; i < total; i += 1) {
    const sec = session.outline[i];
    const basePct = Math.round((i / Math.max(1, total)) * 85);
    onProgress?.(
      basePct,
      `Đang viết (${i + 1}/${total}): ${sec.title.slice(0, 48)}`
    );

    // A missing source bundle cannot support model-generated bibliographic entries.
    // Preserve any reference text supplied in a resumed manuscript.
    if (isReferencesSectionTitle(sec.title) && !session.researchedSources?.trim() && !blackboard.sourceBundle?.records?.length) {
      onProgress?.(basePct, 'Chưa có nguồn để lập danh mục tài liệu tham khảo.');
      continue;
    }
    const isQuestionnaireAppendix =
      /appendix|phụ\s+lục/i.test(sec.title) &&
      Boolean(blackboard.dataBundle?.questionnaireAppendixMarkdown);

    const text = isQuestionnaireAppendix
      ? blackboard.dataBundle!.questionnaireAppendixMarkdown!
      : await api.generateSection(session, sec.id);
    const updatedOutline = session.outline.map((item) =>
      item.id === sec.id
        ? { ...item, content: text, status: 'completed' as const }
        : item
    );
    const { outline: numberedOutline } =
      renumberMarkdownTablesAcrossOutline(updatedOutline);
    session = {
      ...session,
      outline: numberedOutline,
      activeSectionId: sec.id,
      updatedAt: new Date().toISOString(),
    };
  }

  // Do not send an empty bibliography through calibration or export.
  session = {
    ...session,
    outline: session.outline.filter(s => !isReferencesSectionTitle(s.title) || s.content.trim()),
  };

  onProgress?.(90, 'Cân chỉnh tổng số từ khớp yêu cầu đề bài...');
  try {
    const protectCase = !!caseOpening(assignmentText(order,session));
    await api.calibrateWordCount(session, (secId, newText) => {
      const original = session.outline.find(s=>s.id===secId)?.content;
      if(protectCase && original && !preservesCaseDraft(original,newText))return;
      const updated = session.outline.map((item) =>
        item.id === secId
          ? { ...item, content: newText, status: 'completed' as const }
          : item
      );
      session = {
        ...session,
        outline: renumberMarkdownTablesAcrossOutline(updated).outline,
      };
    });
  } catch {
    // Non-fatal: keep full written sections intact
  }

  // Credit a literal extract only. No external authority is inferred from the case.
  const brief = assignmentText(order,session);
  const intro = caseOpening(brief);
  const first = session.outline[0];
  if (intro && first?.content.split(/\r?\n/)[0] === intro.facts && /acknowledge sources/i.test(brief)) {
    const credit = `Source: Assignment brief, ${intro.heading}`;
    const tail = first.content.slice(intro.facts.length);
    const content = `“${intro.facts}”` + (tail.includes(credit) ? '' : `\n\n${credit}.`) + tail;
    session = {...session,outline:[{...first,content},...session.outline.slice(1)]};
  }
  if (session.writingLanguage !== 'Vietnamese' && /acknowledge sources/i.test(brief) && /theories.*module/i.test(brief)) {
    const entries=courseLocators(session);
    session={...session,outline:session.outline.map(section=>{
      if(isReferencesSectionTitle(section.title) || /Concept source:|\([^()]*, (?:n\.d\.|\d{4})/.test(section.content))return section;
      const allowChoice = /apply one leadership approach from class,? such as/i.test(section.guidanceNotes ?? '');
      section = {...section,content:shapeCourseParagraphs(section.content,entries,allowChoice)};
      const locator=courseNote(section.content,entries);
      return locator?{...section,content:`${section.content}\n\n${locator}`}:section;
    })};
  }
  if (session.outline.length===1 && !session.contextFiles?.length && !blackboard.uploadedFiles?.length && !blackboard.dataBundle && !session.researchedSources?.trim() && session.targetWordCount<=150) {
    const solution=shortExercise(order.rawPrompt);
    if (solution) session={...session, outline:[{...session.outline[0],content:solution}]};
  }
  session = await reviewShortAnswer(order.rawPrompt, session, blackboard, api);
  const actualWords = session.outline.reduce(
    (sum, s) => sum + (isReferencesSectionTitle(s.title) ? 0 : countWords(s.content)),
    0
  );
  onProgress?.(100, `Hoàn tất bản thảo (${actualWords.toLocaleString('vi-VN')} từ)`);
  return {
    ...session,
    batchStatus: 'completed',
    updatedAt: new Date().toISOString(),
  };
}

// ============================================================================
// 5. Rubric & Data Consistency Auditor + Surgical Patcher
// ============================================================================
const FORBIDDEN_PLACEHOLDER_RE =
  /\b(to calculate|not estimated|not available|dataset was not supplied|no compiled dataset was provided|cannot establish whether|remains unanswered|pending data compilation|tbd|\[insert\s+(?:table|figure|data)[^\]]*\])\b/i;

// Validate explicit table instructions against their assigned section, including after patching.
function sectionContractIssues(order: DispatchWorkOrder, session: WriterSession): PaperAuditIssue[] {
  const bp = order.blueprint;
  const issues: PaperAuditIssue[] = [];
  for (const ref of courseSources(session)) {
    if (ref.status === 'located') continue;
    issues.push({
      id: `course_${ref.sectionId}_${ref.chapter}_${ref.term}`, category: 'citation_sync', severity: 'critical',
      title: `Kiểm tra lại nguồn học phần cho ${ref.term}`,
      detail: `Check ${ref.title}, Chapter ${ref.chapter}, ${ref.term} against the uploaded handout (${ref.status}). Do not invent definitions.`,
      sectionId: ref.sectionId, autoFixable: ref.status !== 'ambiguous',
    });
  }
  for (const row of session.outline) {
    const detail = budgetConflict(order.rawPrompt, row.content);
    if (detail) issues.push({
      id: `calculation_${row.id}`, category: 'completeness', severity: 'critical',
      title: 'Mâu thuẫn số tiền còn lại', detail, sectionId: row.id, sectionTitle: row.title, autoFixable: true,
    });
  }
  const brief = assignmentText(order, session);
  for (const row of session.outline) {
    if (isReferencesSectionTitle(row.title) || !row.content || !row.content.includes('|')) continue;
    if (proposedFormulaRepair(row.content, brief) === row.content) continue;
    issues.push({
      id: `proposed_formula_${row.id}`, category: 'completeness', severity: 'critical',
      title: 'KPI hoặc kế hoạch đề xuất thiếu cách đo trong kỳ',
      detail: 'Define the period and eligible population for proposed indicators.' +
        (/\b(?:next 90 days|90[- ]day (?:action|management|improvement|plan))\b/i.test(brief) ? ' Include a checkpoint for the next 90 days.' : ''),
      sectionId: row.id, sectionTitle: row.title, autoFixable: true,
    });
  }
  issues.push(...caseConsistency(session.outline.filter(s => !isReferencesSectionTitle(s.title)), brief));
  if (/\bno (?:survey |response |questionnaire )?data (?:have been |has been |were )?collected\b/i.test(brief) &&
      /\b(?:questionnaire|respondents|surveys?|responses)\b/i.test(brief) && /\b(?:validat\w*|collection plan)\b/i.test(brief)) {
    const parts=session.outline.filter(p=>!isReferencesSectionTitle(p.title));
    const text=parts.map(p=>p.content).join('\n');
    const missing=[];
    if (!/\b(?:no (?:survey |response )?data (?:have been |were )?collected|data (?:have |has )?not (?:yet )?been collected|no responses (?:yet|received))\b/i.test(text)) missing.push('acknowledge that data have not been collected');
    if (!/\b(?:cannot|cannot yet|unable to|premature to)\b[^.\n]{0,80}\b(?:conclusions?|results?|findings?|estimates?)\b/i.test(text) || /\b(?:survey|analysis|results|respondents|participants) (?:showed|revealed|confirmed|demonstrated|reported|agreed)\b/i.test(text)) missing.push('withhold empirical findings and remove invented results');
    const consentRequired = /\bconsent\w*/i.test(brief);
    const uniqueRequired = /\bunique\b/i.test(brief);
    const omitted = /\b(?:ignore|omit|skip|without|do not|don't|fail to)\b[^.\n]{0,30}\bconsent\b/i;
    const accepted = /\b(?:obtain|request|check|verify|confirm|record|require|ensure)\s+(?:each participant's |informed |explicit |written )*consent\b/i;
    if (consentRequired && (!accepted.test(text) || omitted.test(text))) missing.push('check consent');
    const duplicates = /\b(?:(?:remove|exclude|reject|flag|detect|screen for|filter out|check for) duplicate(?:s| submissions| entries| responses)|deduplication checks?|deduplicate (?:entries|responses|submissions))\b/i;
    const retained = /\b(?:keep|include|ignore|retain|skip|without|do not|don't)\b[^.\n]{0,30}\b(?:duplicates?|deduplicat\w+)\b/i;
    if (uniqueRequired && (!duplicates.test(text) || retained.test(text))) missing.push('exclude duplicates');
    const target = brief.match(/\b(?:target|require|collect)\s+(\d+)\s+valid\b/i)?.[1];
    if (target && !new RegExp(`\\b(?:until|once|after|at least) (?:at least )?${target} valid (?:unique )?(?:consenting )?responses\\b`, 'i').test(text)) missing.push(`wait for ${target} valid responses before analysis`);
    const row=parts.find(p=>/method|survey|validation|collection/i.test(p.title))??parts[0];
    if (row && missing.length) issues.push({id:`survey_plan_${row.id}`,category:'completeness',severity:'critical',title:'Kế hoạch khảo sát thiếu điều kiện thu thập hoặc kết luận khi chưa có dữ liệu',detail:missing.join('. '),sectionId:row.id,sectionTitle:row.title,autoFixable:parts.length===1});
  }
  if (!bp?.sectionsPrescribed) return issues;
  for (const spec of bp.exactSections) {
    const row = session.outline.find(item => normalizeHeading(item.title) === normalizeHeading(spec.title));
    if (!row) continue;
    for (const check of argumentChecks([...(spec.mandatoryElements ?? []), ...(spec.rubricCriteria ?? [])],row.content, session.outline.slice(0, session.outline.indexOf(row)).map(other=>other.content).join('\n'))) {
      issues.push({id:`argument_${row.id}_${row.content.indexOf(check.paragraph)}`,category:'structure_and_content',severity:'critical',
        title:check.problem,detail:check.instruction,matchSnippet:check.paragraph,sectionId:row.id,sectionTitle:row.title,autoFixable:!/^\s*\|/.test(check.paragraph)});
    }
    const brief = assignmentText(order,session);
    const departments = namedDepartments(brief);
    const instructions = missingTables(spec.mandatoryElements ?? [],row.content,brief);
    // A repaired table must keep its identity across re-audits, even if a
    // different table in the section still fails. Use the original brief order.
    for (const task of instructions) issues.push({
      id: `required_table_${row.id}_${spec.mandatoryElements?.indexOf(task)}`, category: 'completeness', severity: 'critical',
      title: `Thiếu bảng bắt buộc hoặc bảng chưa đáp ứng đề`,
      detail: task + (departments.length ? ` Named departments: ${departments.join(', ')}.` : ''), sectionId: row.id, sectionTitle: row.title, autoFixable: true,
    });
  }
  return issues;
}

export async function runRubricAuditorWorker(
  order: DispatchWorkOrder,
  blackboard: DispatchBlackboard,
  api: Pick<DispatchApi,'auditPaper'|'patchSection'>,
  onProgress?: (pct: number, msg: string) => void
): Promise<{ session: WriterSession; summary: AuditArtifactSummary; records: EvidenceRecord[] }> {
  let session =
    blackboard.writerSession || createSessionFromWorkOrder(order, blackboard);

  onProgress?.(20, 'Thanh tra trích dẫn, DOI, lỗi bảng trống (Zero-Placeholder) & cấu trúc bài...');
  const auditRes = await api.auditPaper(session);
  const issues: PaperAuditIssue[] = [...(auditRes.issues || []), ...sectionContractIssues(order, session)];
  const notes: string[] = [];

  // 1. Running Header & Title Guard (NEVER ship "Làm bài assignment này")
  if (isGenericCommandPrompt(session.format.runningHeader)) {
    const safeHeader =
      order.blueprint?.academicTitle ||
      (!isGenericCommandPrompt(order.title) ? order.title : 'Empirical Research Report');
    session = {
      ...session,
      title: isGenericCommandPrompt(session.title) ? safeHeader : session.title,
      format: {
        ...session.format,
        runningHeader: truncateAtWordBoundary(safeHeader, 62),
      },
    };
    notes.push(`Đã chuẩn hóa tiêu đề & Running Header thành "${safeHeader.slice(0, 50)}".`);
  }

  // 2. Broken [FIGURE: ...] Tag Repair & Zero-Placeholder Detection
  const validPaperImages = session.contextImages || [];
  const validTagSet = new Set(validPaperImages.map((img) => img.tag.toUpperCase()));
  let figCursor = 0;

  session = {
    ...session,
    outline: session.outline.map((sec) => {
      if (isReferencesSectionTitle(sec.title) || /appendix|phụ\s+lục/i.test(sec.title)) {
        return sec;
      }
      let content = sec.content || '';

      // Repair any invented [FIGURE: Revenue-growth histogram] tags to real [FIGURE: IMG_X]
      content = content.replace(/\[FIGURE:\s*([^\]]+)\]/gi, (full, inner: string) => {
        const cleanTag = inner.trim().toUpperCase();
        if (validTagSet.has(cleanTag)) return `[FIGURE: ${cleanTag}]`;
        if (validPaperImages.length > 0) {
          const replacement =
            validPaperImages[figCursor % validPaperImages.length];
          figCursor += 1;
          notes.push(
            `Đã sửa thẻ hình lỗi "${full}" thành ảnh thật [FIGURE: ${replacement.tag}].`
          );
          return `\n\n[FIGURE: ${replacement.tag}]\n*${replacement.caption}*\n\n`;
        }
        notes.push(`Đã xóa thẻ hình hỏng không có ảnh thật: "${full}".`);
        return '';
      });

      // Normalize any INLINE [FIGURE: IMG_X] onto its own standalone line so docxBuilder renders the PNG!
      if (/[^\n]\[FIGURE:\s*IMG_[A-Z0-9_]+\]|\[FIGURE:\s*IMG_[A-Z0-9_]+\][^\n]/i.test(content)) {
        const beforeNorm = content;
        content = content
          .replace(/([^\n \t])[ \t]*(\[FIGURE:\s*IMG_[A-Z0-9_]+\])/gi, '$1\n\n$2')
          .replace(/(\[FIGURE:\s*IMG_[A-Z0-9_]+\])[ \t]*([^\n \t])/gi, '$1\n\n$2');
        if (content !== beforeNorm) {
          notes.push(
            `Đã tách thẻ [FIGURE: IMG_X] đứng riêng một dòng trong "${sec.title}" để Word render ảnh đầy đủ.`
          );
        }
      }

      // Clean stray Markdown backslash escapes in table notes (e.g. "\ p < .05, \\* p < .01" or "\*")
      content = content
        .replace(/\*Note:\*\s*\\?\*?\s*p\s*<\s*\.?0?5\s*,\s*\\{1,2}\*\s*p\s*<\s*\.?0?1/gi, '*Note:* p < .05 (*), p < .01 (**)')
        .replace(/\*Ghi chú:\*\s*\\?\*?\s*p\s*<\s*0?[.,]?0?5\s*,\s*\\{1,2}\*\s*p\s*<\s*0?[.,]?0?1/gi, '*Ghi chú:* p < 0.05 (*), p < 0.01 (**)');

      // Fix demographic item count mismatch (e.g. "four demographic items" when actual count is 3)
      const actualDemoCount = blackboard.dataBundle?.surveyProject?.demographics.length;
      if (actualDemoCount && actualDemoCount > 0) {
        const numWords: Record<number, string> = {
          1: 'one', 2: 'two', 3: 'three', 4: 'four', 5: 'five', 6: 'six',
        };
        const wordRe = /\b(two|three|four|five|six|2|3|4|5|6)\s+demographic\s+items\b/gi;
        content = content.replace(wordRe, (m, countWord: string) => {
          const parsed = Number.parseInt(countWord, 10) ||
            Object.entries(numWords).find(([, w]) => w === countWord.toLowerCase())?.[0];
          if (parsed && Number(parsed) !== actualDemoCount) {
            notes.push(
              `Đã sửa "${m}" thành "${numWords[actualDemoCount] || actualDemoCount} demographic items" khớp Appendix A.`
            );
            return `${numWords[actualDemoCount] || actualDemoCount} demographic items`;
          }
          return m;
        });
      }

      // Guard against confusing unstandardized B with standardized Beta in prose (e.g. "Beta = 0.241" -> "Beta = 0.266")
      const regCoefs = blackboard.dataBundle?.statsAnalysis?.regression?.coefficients || [];
      for (const coef of regCoefs) {
        if (Math.abs(coef.b - coef.beta) < 0.015) continue;
        const bStr = coef.b.toFixed(3);
        const betaStr = coef.beta.toFixed(3);
        const escapedName = coef.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const wrongBetaRe = new RegExp(
          `(${escapedName}[^.\\n]{0,35}?\\bBeta\\s*=\\s*)${bStr.replace('.', '\\.')}\\b`,
          'gi'
        );
        if (wrongBetaRe.test(content)) {
          content = content.replace(wrongBetaRe, `$1${betaStr}`);
          notes.push(
            `Đã sửa lỗi nhầm B/Beta cho "${coef.name}": Beta = ${bStr} → Beta = ${betaStr}.`
          );
        }
      }

      // Flag any forbidden incomplete placeholder text ("To calculate", "Not estimated", etc.)
      const phMatch = content.match(FORBIDDEN_PLACEHOLDER_RE);
      if (phMatch) {
        issues.push({
          id: `zero_placeholder_${sec.id}`,
          severity: 'critical',
          category: 'completeness',
          title: `Phát hiện bảng trống / placeholder cấm ("${phMatch[0]}")`,
          detail: `Mục "${sec.title}" chứa nội dung chưa tính toán ("${phMatch[0]}"). BẮT BUỘC thay thế toàn bộ bằng số liệu thực từ Data Lab (N = ${blackboard.dataBundle?.sampleSize || 'N/A'}) và bảng Markdown APA đầy đủ.`,
          sectionId: sec.id,
          sectionTitle: sec.title,
          autoFixable: true,
          fixHint: blackboard.dataBundle?.markdownTablesBlock
            ? `Use the exact real computed statistics and editable Markdown tables from Editable_APA_Tables_N${blackboard.dataBundle.sampleSize}.md. NEVER output "To calculate", "Not estimated", or "Not available".`
            : 'Replace every placeholder with concrete, evidence-grounded analysis.',
          matchSnippet: phMatch[0],
        });
        notes.push(
          `Chặn lỗi nghiêm trọng tại "${sec.title}": phát hiện placeholder "${phMatch[0]}" — kích hoạt vá phẫu thuật bằng số liệu Data Lab thật.`
        );
      }

      return { ...sec, content };
    }),
  };

  // 3. Ensure Appendix A Questionnaire exists if required by BriefConstraints
  if (
    order.blueprint?.briefConstraints?.requireQuestionnaireAppendix &&
    blackboard.dataBundle?.questionnaireAppendixMarkdown &&
    !session.outline.some((s) => /appendix|phụ\s+lục/i.test(s.title))
  ) {
    session = {
      ...session,
      outline: [
        ...session.outline,
        {
          id: 'sec_appendix_a',
          order: session.outline.length + 1,
          title:
            order.writingLanguage === 'English'
              ? 'Appendix A: Survey Instrument (Questionnaire)'
              : 'Phụ lục A: Bảng hỏi khảo sát',
          headingLevel: 'h1',
          targetWords: 0,
          guidanceNotes: 'Auto-attached primary survey questionnaire from Data Lab.',
          content: blackboard.dataBundle.questionnaireAppendixMarkdown,
          status: 'completed',
        },
      ],
    };
    notes.push('Đã tự động gắn Phụ lục A (Bảng hỏi khảo sát đầy đủ) đúng yêu cầu đề bài.');
  }

  // 4. Deterministic Data-to-Prose consistency verification
  let dataConsistencyChecked = false;
  if (blackboard.dataBundle) {
    dataConsistencyChecked = true;
    const allBodyText = session.outline
      .filter((s) => !isReferencesSectionTitle(s.title) && !/appendix|phụ\s+lục/i.test(s.title))
      .map((s) => s.content)
      .join('\n\n');
    const missingTags = validPaperImages
      .filter((img) => !allBodyText.includes(`[FIGURE: ${img.tag}]`))
      .map((img) => img.tag);
    if (missingTags.length > 0) {
      notes.push(
        `Tự bổ sung chú thích tham chiếu biểu đồ thật chưa được nhúng: ${missingTags.join(', ')}.`
      );
      const targetIdx = session.outline.findIndex(
        (s) =>
          !isReferencesSectionTitle(s.title) &&
          !/appendix|phụ\s+lục/i.test(s.title) &&
          /(data\s+collection|visualization|kết\s+quả|phân\s+tích|dữ\s+liệu|khảo\s+sát|results|findings|analysis)/i.test(
            s.title
          )
      );
      const idx = targetIdx >= 0 ? targetIdx : Math.max(0, session.outline.length - 2);
      if (session.outline[idx]) {
        const appendedTags = missingTags
          .map((tag) => {
            const img = validPaperImages.find((x) => x.tag === tag);
            return `\n\n[FIGURE: ${tag}]\n*${img?.caption || tag}*`;
          })
          .join('');
        session = {
          ...session,
          outline: session.outline.map((sec, i) =>
            i === idx ? { ...sec, content: `${sec.content}${appendedTags}` } : sec
          ),
        };
      }
    } else if (validPaperImages.length > 0) {
      notes.push(
        `100% biểu đồ PNG (${validPaperImages.length} hình) đã được gắn thẻ [FIGURE: IMG_X] khớp trong bài.`
      );
    }

    // Rewrite raw prose references "Figure IMG_4" / "Hình IMG_1" to sequential "Figure 1" / "Figure 2"
    const tagToFigureNum = new Map<string, number>();
    let seqNum = 0;
    for (const sec of session.outline) {
      if (isReferencesSectionTitle(sec.title) || /appendix|phụ\s+lục/i.test(sec.title)) continue;
      const re = /^\[FIGURE:\s*(IMG_[A-Z0-9_]+)\s*\]$/gim;
      let m: RegExpExecArray | null;
      while ((m = re.exec(sec.content || '')) !== null) {
        const tag = m[1].toUpperCase();
        if (validTagSet.has(tag) && !tagToFigureNum.has(tag)) {
          seqNum += 1;
          tagToFigureNum.set(tag, seqNum);
        }
      }
    }
    if (tagToFigureNum.size > 0) {
      const figWord = order.writingLanguage === 'Vietnamese' ? 'Hình' : 'Figure';
      let rewroteRefs = 0;
      session = {
        ...session,
        outline: session.outline.map((sec) => {
          if (isReferencesSectionTitle(sec.title) || /appendix|phụ\s+lục/i.test(sec.title)) return sec;
          const updated = (sec.content || '').replace(
            /\b(Figure|Hình)\s+(IMG_[A-Z0-9_]+)\b/gi,
            (full, _kw: string, rawTag: string) => {
              const num = tagToFigureNum.get(rawTag.toUpperCase());
              if (!num) return full;
              rewroteRefs += 1;
              return `${figWord} ${num}`;
            }
          );
          return updated === sec.content ? sec : { ...sec, content: updated };
        }),
      };
      if (rewroteRefs > 0) {
        notes.push(
          `Đã chuẩn hóa ${rewroteRefs} tham chiếu hình thô (Figure IMG_X) sang số thứ tự chuẩn (${figWord} 1..${seqNum}).`
        );
      }
    }
  }

  // 5. Fact, Citation & Claim Gate — record-level identity plus excerpt support.
  // Every check is recomputed from the current text; no earlier verdict is reused.
  const rewrittenSections: string[] = [];
  const initialRecords = supplementUploadedSourceRecords(blackboard.uploadedFiles ?? [], blackboard.sourceBundle?.records ?? []);
  const evidenceRecords = typeof window !== 'undefined' && auditEvidence(session.outline, initialRecords).unverifiedCitations.length
    ? await supplementReferenceRecords(session.outline, initialRecords)
    : initialRecords;
  let dataAudit = blackboard.dataBundle
    ? auditDataClaims(session.outline, blackboard.dataBundle)
    : undefined;
  const isBodySection = (s: { title: string }) =>
    !isReferencesSectionTitle(s.title) && !/appendix|phụ\s+lục/i.test(s.title);

  const evidenceIssuesFrom = (audit: EvidenceAudit): PaperAuditIssue[] => {
    const out: PaperAuditIssue[] = [];
    const missingBySection = new Map<string, string[]>();
    for (const c of audit.citations) {
      if (c.recordId) continue;
      const arr = missingBySection.get(c.sectionId) ?? [];
      arr.push(c.citation);
      missingBySection.set(c.sectionId, arr);
    }
    for (const [sectionId, cites] of missingBySection) {
      const section = session.outline.find((s) => s.id === sectionId);
      out.push({
        id: `fact_unverified_cite_${sectionId}`,
        severity: 'critical',
        category: 'citation_sync',
        title: `Phát hiện ${cites.length} trích dẫn chưa khớp nguồn xác minh`,
        detail: `Mục "${section?.title ?? sectionId}" chứa trích dẫn không khớp một bản ghi nguồn nào (tác giả + năm + số tác giả): ${cites.join(', ')}. BẮT BUỘC thay bằng nguồn đã xác minh hoặc xóa bỏ.`,
        sectionId,
        sectionTitle: section?.title,
        autoFixable: true,
        fixHint: `Remove or replace unverified citations (${cites.join(', ')}) strictly with authors and years from the verified source dossier.`,
        matchSnippet: cites[0],
      });
    }
    const claimsBySection = new Map<string, EvidenceAudit['unresolvedClaims']>();
    for (const c of audit.unresolvedClaims) {
      const arr = claimsBySection.get(c.sectionId) ?? [];
      arr.push(c);
      claimsBySection.set(c.sectionId, arr);
    }
    for (const [sectionId, list] of claimsBySection) {
      const section = session.outline.find((s) => s.id === sectionId);
      out.push({
        id: `claim_unverified_${sectionId}`,
        severity: 'critical',
        category: 'completeness',
        title: `Phát hiện ${list.length} câu chứa số liệu chưa có đoạn nguồn hỗ trợ`,
        detail: `Mục "${section?.title ?? sectionId}" nêu số liệu nhưng không bản ghi nguồn nào kèm đoạn trích khớp nguyên văn: ${list.map((c) => c.sentence).join(' | ')}.`,
        sectionId,
        sectionTitle: section?.title,
        autoFixable: true,
        fixHint:
          'Either cite a verified record whose supplied excerpt contains this exact statement, or delete the number and state the qualitative finding without a figure.',
        matchSnippet: list[0].sentence,
      });
    }
    const qualitativeBySection = new Map<string, EvidenceAudit['unresolvedQualitativeClaims']>();
    for (const c of audit.unresolvedQualitativeClaims) {
      const arr = qualitativeBySection.get(c.sectionId) ?? [];
      arr.push(c);
      qualitativeBySection.set(c.sectionId, arr);
    }
    for (const [sectionId, list] of qualitativeBySection) {
      const section = session.outline.find((s) => s.id === sectionId);
      out.push({
        id: `claim_qualitative_${sectionId}`,
        severity: 'critical',
        category: 'completeness',
        title: `Phát hiện ${list.length} câu định tính trọng yếu chưa có bằng chứng nội dung hoặc chưa ghi rõ là suy luận`,
        detail: `Mục "${section?.title ?? sectionId}" nêu nhận định định tính nhưng nguồn được trích chỉ khớp metadata/DOI, không khớp nội dung/đối tượng nghiên cứu, hoặc các nguồn mâu thuẫn chưa được nêu rõ: ${list
          .map((c) => `"${c.sentence}"${c.reason ? ` (${c.reason})` : ''}`)
          .join(' | ')}.`,
        sectionId,
        sectionTitle: section?.title,
        autoFixable: true,
        fixHint:
          'Ground each key qualitative claim in a content excerpt (abstract, full text or supplied supporting excerpt) from the cited source that actually discusses this research object; or rewrite it explicitly as the author\'s inference (e.g. "This suggests that ..." / "Có thể suy luận rằng ..."), or remove the unsupported assertion.',
        matchSnippet: list[0].sentence,
      });
    }
    return out;
  };

  let evidence = auditEvidence(session.outline, evidenceRecords, dataAudit, assignmentText(order,session));
  issues.push(...evidenceIssuesFrom(evidence));
  if (!evidenceRecords.length) {
    notes.push(
      'Chưa có bản ghi nguồn có cấu trúc (records): không thể đối chiếu trích dẫn, mọi trích dẫn chỉ được ghi "chưa xác minh".'
    );
  } else if (evidence.status === 'unknown') {
    notes.push(
      `Có ${evidenceRecords.length} bản ghi nguồn nhưng bài chưa có trích dẫn trong văn bản để đối chiếu (trạng thái: chưa đánh giá).`
    );
  }

  const initialCount = issues.length;
  let patchedCount = 0;

  // When both passes are reserved for a table, still attempt independent
  // prose fixes once. Keep an unresolved table intact and its blocker open.
  const deferredProse = new Set<string>();
  for (let round = 0; round < 3; round++) {
    if (round === 2 && !deferredProse.size) break;
    const bySection = new Map<string, PaperAuditIssue[]>();
    for (const iss of issues) {
      if (round && iss.severity !== 'critical') continue;
      if (!iss.autoFixable || !iss.sectionId) continue;
      if (round === 2 && (!deferredProse.has(iss.sectionId) ||
          !iss.id.startsWith('argument_') || !iss.matchSnippet)) continue;
      const arr = bySection.get(iss.sectionId) || [];
      arr.push(iss);
      bySection.set(iss.sectionId, arr);
    }

    if (!bySection.size) break;
    const entries = Array.from(bySection.entries());
    for (let i = 0; i < entries.length; i += 1) {
      const [secId, secIssues] = entries[i];
      onProgress?.(
        50 + Math.round(((i + 1) / Math.max(1, entries.length)) * 45),
        `Vá phẫu thuật ${secIssues.length} điểm tại mục ${i + 1}/${entries.length}...`
      );
      try {
        if (round === 1 && secIssues.some(i => i.id.startsWith('required_table_')) &&
            secIssues.some(i => i.id.startsWith('argument_') && i.matchSnippet)) deferredProse.add(secId);
        const patch = await api.patchSection(session, secId, secIssues);
        if (patch.applied && patch.content.trim()) {
          // A search hit alone is not permission to substitute a different work.
          const source = session.outline.find(s => s.id === secId);
          if (!source || patch.content.trim() === source.content.trim()) continue;
          const assignment = [assignmentText(order, session),...session.contextFiles.map(file=>file.content)].join('\n');
          if (/\bCase study:/i.test(assignment)) {
            const unsupported = patch.content.match(/\b(?:recent|past|documented|previous) incident\b[^.!?]*/gi) ?? [];
            if (unsupported.some(claim => !assignment.includes(claim) && !source.content.includes(claim))) {
              notes.push(`Giữ lại ${source.title} vì bản sửa thêm sự kiện chưa có bằng chứng trong đề.`);
              continue;
            }
          }
          if (round === 2) {
            const tableLines = (text: string) => text.split(/\r?\n/).filter(line => /^\s*\|/.test(line)).join('\n');
            if (tableLines(source.content) !== tableLines(patch.content)) continue;
          }
          if (secIssues.some(issue => /^(required_table_|calculation_)/.test(issue.id))) {
            const next = { ...source, content: patch.content };
            const previous = auditEvidence([source], evidenceRecords).citations;
            const updated = auditEvidence([next], evidenceRecords).citations;
            if (previous.some(c => !updated.some(u => u.citation === c.citation))) continue;
          }
          const bibliography = session.outline.filter(s => isReferencesSectionTitle(s.title));
          if (source && isBodySection(source) && bibliography.length) {
            const before = auditEvidence([source], evidenceRecords).citations;
            const after = auditEvidence([{ ...source, content: patch.content }], evidenceRecords).citations;
            const normalize = (text: string) => text.normalize('NFC').toLowerCase().replace(/[^\p{L}\d]+/gu, ' ').trim();
            const lines = bibliography.flatMap(s => s.content.split(/\r?\n/).map(normalize));
            const unsafe = after.some(c => {
              if (before.some(b => b.citation === c.citation)) return false;
              const record = evidenceRecords.find(r => r.id === c.recordId);
              return !record || !lines.some(line => line.includes(normalize(record.title)) &&
                line.split(' ').includes(String(record.year)));
            });
            if (unsafe || (before.length && !after.length)) {
              notes.push(`Giữ nguyên mục ${secId}: bản vá xóa trích dẫn hoặc thay bằng nguồn chưa đối chiếu được với danh mục tài liệu.`);
              continue;
            }
          }
          // Recheck the candidate before it replaces the working copy. A model's
          // change log and its reported fix count are not evidence of a repair.
          const candidate = {
            ...session,
            outline: session.outline.map(sec => sec.id === secId ? { ...sec, content: patch.content } : sec),
          };
          if (secIssues.some(i => i.id.startsWith('argument_rate_')) && !preservesRates(source, { ...source, content: patch.content })) continue;
          const priorSources = courseSources(session).filter(ref=>ref.sectionId===secId);
          if (priorSources.length) {
            // Consume each occurrence once. Preserve verified citations first, then
            // allow an unresolved citation to stay unchanged or become verified.
            const revised = courseSources(candidate).filter(ref => ref.sectionId === secId);
            priorSources.sort((a,b) => Number(b.status === 'located') - Number(a.status === 'located'));
            const lost = priorSources.some(ref => {
              let i = revised.findIndex(r => r.term === ref.term && r.title === ref.title &&
                r.chapter === ref.chapter && r.status === ref.status);
              if (i < 0 && ref.status !== 'located') {
                i = revised.findIndex(r => r.term === ref.term && r.status === 'located');
              }
              if (i < 0) return true;
              revised.splice(i, 1);
              return false;
            });
            if (lost || revised.some(r => r.status !== 'located')) {
              notes.push(`Giữ lại ${source.title} vì bản sửa làm mất hoặc chưa khớp nguồn học phần.`);
              continue;
            }
          }
          const checked = await api.auditPaper(candidate);
          const candidateData = blackboard.dataBundle ? auditDataClaims(candidate.outline, blackboard.dataBundle) : undefined;
          const findings = [
            ...(checked.issues ?? []),
            ...sectionContractIssues(order, candidate),
            ...evidenceIssuesFrom(auditEvidence(candidate.outline, evidenceRecords, candidateData, assignmentText(order,candidate))),
          ];
          const matches = (a: PaperAuditIssue, b: PaperAuditIssue) => a.sectionId === b.sectionId &&
            (a.id === b.id || (!a.id.startsWith('required_table_') && !b.id.startsWith('required_table_') && a.category === b.category && a.title === b.title));
          const improved = secIssues.some(old => !findings.some(issue => matches(old, issue)));
          const regression = findings.some(issue => issue.severity === 'critical' &&
            !issues.some(old => old.severity === 'critical' && matches(old, issue)));
          const invalidData = candidateData?.issues.some(issue => issue.sectionId === secId);
          if (!improved || regression || invalidData || (isBodySection(source) && FORBIDDEN_PLACEHOLDER_RE.test(patch.content))) {
            notes.push(`Giữ nguyên mục ${source.title} sau lần sửa ${round + 1} vì chưa xác nhận được cải thiện an toàn.`);
            continue;
          }
          patchedCount += 1;

          if (secIssues.some((si) => si.id.startsWith('fact_unverified_cite_'))) {
            rewrittenSections.push(secId);
          }
          session = candidate;
        }
      } catch {
        notes.push(`Giữ nguyên mục ${secId} do lỗi kết nối khi vá tự động.`);
      }
    }
    const current = await api.auditPaper(session);
    const remaining = [...(current.issues ?? []), ...sectionContractIssues(order, session)];
    for (const section of session.outline) {
      if (!FORBIDDEN_PLACEHOLDER_RE.test(section.content) || !isBodySection(section)) continue;
      remaining.push({ id: 'zero_placeholder_' + section.id, category: 'completeness',
        title: 'Còn nội dung chưa tính toán', detail: section.title, sectionId: section.id,
        severity: 'critical', autoFixable: true });
    }
    dataAudit = blackboard.dataBundle ? auditDataClaims(session.outline, blackboard.dataBundle) : undefined;
    evidence = auditEvidence(session.outline, evidenceRecords, dataAudit, assignmentText(order,session));
    remaining.push(...evidenceIssuesFrom(evidence));

    issues.splice(0, issues.length, ...remaining);
  }

  if (blackboard.dataBundle) {
    const validN = blackboard.dataBundle.statsAnalysis?.validN ?? blackboard.dataBundle.sampleSize;
    const body = session.outline
      .filter((s) => !isReferencesSectionTitle(s.title) && !/appendix|phụ\s+lục/i.test(s.title))
      .map((s) => s.content).join('\n\n');
    notes.push(new RegExp(`\\b${validN}\\b`).test(body)
      ? `Khớp số liệu cỡ mẫu N = ${validN} giữa Data Lab và bản thảo.`
      : `Cảnh báo: Chưa thấy nêu cỡ mẫu N = ${validN} trong nội dung phân tích.`);
  }

  // Advisory only. Match the revised text and never send snippets for automatic patching.
  for (const section of session.outline.filter(isBodySection)) {
    const comparison = deliveryReview(session.instructions || '', section.content || '');
    if (comparison) notes.push(`${section.title} — ${comparison}`);
  }
  const handouts = (blackboard.uploadedFiles ?? []).filter(file =>
    /handout|lecture|chapter|học liệu|giáo trình|bài giảng/i.test(file.name) &&
    !/assignment|brief|solution|draft|answer/i.test(file.name) && file.textContent);
  for (const hit of sourceOverlap(session.outline.filter(isBodySection), handouts)) {
    notes.push(`${hit.title} — ${hit.sectionTitle} — ${hit.detail} “${hit.matchSnippet}”`);
  }

  // Deterministic data-to-prose mismatches are blocking: a coefficient or sample size that
  // disagrees with the generated tables cannot be shipped as a verified result.
  for (const issue of dataAudit?.issues ?? []) {
    issues.push({
      id: `data_${issue.code}_${issue.sectionId}_${issues.length}`,
      severity: 'critical',
      category: 'completeness',
      title: `Số liệu trong bài không khớp bảng đã tạo (${issue.code})`,
      detail: issue.detail,
      sectionId: issue.sectionId,
      sectionTitle: session.outline.find((s) => s.id === issue.sectionId)?.title,
      autoFixable: false,
    });
  }

  const factAudit: FactCitationAuditSummary = summarizeEvidenceAudit(evidence, evidenceRecords.length, rewrittenSections);
  const { review, wordCountActual, wordCountTarget, wordCountInRange, blockers, advisory } = reviewManuscript(order, session);
  if (advisory) notes.push(advisory);
  for (const section of session.outline.filter(isBodySection)) notes.push(...planningTableAdvice(section.content));
  const courseRefs = courseSources(session);
  if (courseRefs.length) notes.push(`Tìm được ${courseRefs.filter(ref=>ref.status==='located').length}/${courseRefs.length} vị trí khái niệm trong học liệu. Cần kiểm tra riêng cách áp dụng và thông tin xuất bản.`);
  // Ask for a justification when a short proof asserts sufficiency from necessity alone.
  if (session.writingLanguage === 'English' && session.outline.length === 1 && wordCountTarget <= 150 &&
      /\b(?:is necessary (?:to|for)|only if)\b/i.test(order.rawPrompt) &&
      !/\b(?:is sufficient|necessary and sufficient|if and only if|suffices)\b/i.test(order.rawPrompt)) {
    const claim = session.outline[0].content.replace(/\*/g, '').split(/[.?!]\s+/).find(sentence =>
      /\b(?:is|are) (?:guaranteed|certain|assured)\b/i.test(sentence) &&
      /\b(?:because|since|therefore|thus|hence)\b/i.test(sentence) &&
      !/\b(?:not|never|cannot|whether|incorrect|false)\b/i.test(sentence));
    if (claim) blockers.push(`Kiểm tra điều kiện cần và đủ. Nêu căn cứ bảo đảm kết luận hoặc ghi chưa đủ dữ kiện. Đoạn cần xem lại “${claim.slice(0,220)}”.`);
  }
  const structuralCount = blockers.filter(message => !message.includes(' · Thiếu bảng bắt buộc')).length;
  const unresolvedCritical = issues.filter(
    (i) => i.severity === 'critical'
  );
  const factPassed = factAudit.passed;
  const reviewerFindings = unresolvedCritical.map(issue =>
    [issue.sectionTitle, issue.title, issue.detail].filter(Boolean).join(' · '));
  blockers.push(...reviewerFindings.filter(f => !blockers.includes(f)));
  const passed = blockers.length === 0 && factPassed;

  const unresolvedTotal = evidence.unresolvedClaims.length + evidence.unresolvedQualitativeClaims.length;
  onProgress?.(
    100,
    `Thanh tra xong: ${issues.length + structuralCount} lỗi phát hiện, đã áp dụng ${patchedCount} chỉnh sửa${
      !factPassed
        ? ` (còn ${evidence.unverifiedCitations.length} trích dẫn / ${unresolvedTotal} câu số liệu hoặc định tính chưa có nguồn)`
        : ''
    }`
  );

  return {
    session,
    records: evidenceRecords,
    summary: {
      passed,
      blockers, review, reviewerFindings,
      totalIssuesFound: Math.max(initialCount, issues.length) + structuralCount,
      patchedCount,
      wordCountActual,
      wordCountTarget,
      wordCountInRange,
      dataConsistencyChecked,
      factAudit,
      ...(courseRefs.length && {courseSources: courseRefs}),
      notes,
    },
  };
}

// ============================================================================
// 6. Voice Editor & Integrity Gate (ai-detector-v3 + Surgical Rewrite Loop + Plagiarism)
// ============================================================================
const VOICE_EDITOR_MAX_ROUNDS = 2;
const VOICE_EDITOR_AI_TARGET_PCT = 20;

export interface IntegrityWorkerResult extends IntegrityArtifactSummary {
  /** Revised WriterSession after surgical Voice Editor humanization rounds (when applicable) */
  updatedSession?: WriterSession;
}

function buildBodyTextFromSession(session: WriterSession): string {
  return session.outline
    .filter((s) => !isReferencesSectionTitle(s.title) && !/appendix|phụ\s+lục/i.test(s.title))
    .map((s) => `${s.title}\n${s.content}`)
    .join('\n\n');
}

function buildVoiceRewriteSystemPrompt(isVietnamese: boolean): string {
  return isVietnamese
    ? `Biên tập duy nhất đoạn được đánh dấu để làm rõ lập luận, bằng chứng và giới hạn. Giữ nguyên ngôn ngữ, số liệu, thuật ngữ, tên riêng, trích dẫn và mức độ chắc chắn. Không bổ sung ví dụ hoặc nhận định. Chỉ trả về đoạn đã sửa; nếu không thể giữ nghĩa thì trả nguyên văn.`
    : `Edit only the marked paragraph for clarity and logical continuity. Preserve its language, evidence, qualifications, named entities, terminology, numbers and citations verbatim. Distinguish interpretation from observation. Add no examples or claims. Return only the revised paragraph, or the original if meaning cannot be preserved.`;
}

export async function runVoiceEditorHumanizationPass(
  order: DispatchWorkOrder,
  blackboard: DispatchBlackboard,
  api: DispatchApi,
  onProgress?: (pct: number, msg: string) => void,
  options?: { disableRemoteLookup?: boolean; maxRounds?: number; aiTargetPct?: number }
): Promise<IntegrityWorkerResult> {
  const isVi = order.writingLanguage === 'Vietnamese';
  const maxRounds = Math.min(options?.maxRounds ?? VOICE_EDITOR_MAX_ROUNDS, VOICE_EDITOR_MAX_ROUNDS);
  const aiTargetPct = options?.aiTargetPct ?? VOICE_EDITOR_AI_TARGET_PCT;

  let workingSession = blackboard.writerSession
    ? {
        ...blackboard.writerSession,
        outline: blackboard.writerSession.outline.map((s) => ({ ...s })),
      }
    : undefined;

  const getFullText = () =>
    workingSession && workingSession.outline.length > 0
      ? buildBodyTextFromSession(workingSession)
      : blackboard.uploadedFiles.length > 0
        ? blackboard.uploadedFiles.map((f) => f.textContent).join('\n\n')
        : order.rawPrompt;

  const measureText = async (text: string, includePlagiarism: boolean) => {
    if (includePlagiarism && api.analyzeLocalAiAndPlagiarism) {
      return api.analyzeLocalAiAndPlagiarism({
        text,
        isVietnamese: isVi,
        disableRemoteLookup: options?.disableRemoteLookup,
      });
    }
    return runLocalAiDetectorV3OnText({ text, isVietnamese: isVi });
  };

  onProgress?.(15, 'Đo điểm AI nền cục bộ bằng ai-detector-v3 (EN/VI)...');
  const initialScan = await measureText(getFullText(), false);
  const aiBeforePct = initialScan.aiPercent;
  let currentScan = initialScan;
  const roundHistory: VoiceEditorRoundMetric[] = [];

  // Surgical humanization loop: rewrite ONLY flagged paragraphs and re-measure with ai-detector-v3
  if (workingSession && currentScan.aiPercent > aiTargetPct && currentScan.flaggedParagraphs.length > 0) {
    const sysPrompt = buildVoiceRewriteSystemPrompt(isVi);
    for (let round = 1; round <= maxRounds; round += 1) {
      if (currentScan.aiPercent <= aiTargetPct || currentScan.flaggedParagraphs.length === 0) {
        break;
      }
      const roundBefore = currentScan.aiPercent;
      const targets = currentScan.flaggedParagraphs.slice(0, 6);
      onProgress?.(
        20 + round * 25,
        `Voice Editor vòng ${round}/${maxRounds}: sửa phẫu thuật ${targets.length} đoạn AI (${roundBefore}%)...`
      );

      let rewrittenCount = 0;
      for (const flagged of targets) {
        // Locate exact paragraph inside workingSession.outline
        let matchedSecIdx = -1;
        let matchedParaIdx = -1;
        for (let sIdx = 0; sIdx < workingSession.outline.length; sIdx += 1) {
          const sec = workingSession.outline[sIdx];
          if (isReferencesSectionTitle(sec.title) || /appendix|phụ\s+lục/i.test(sec.title)) continue;
          const paras = sec.content.split(/\n{2,}/);
          const pIdx = paras.findIndex(
            (p) => p.trim() === flagged.text.trim()
          );
          if (pIdx >= 0 && !paras[pIdx].trim().startsWith('|') && !/^\[FIGURE:/i.test(paras[pIdx].trim())) {
            matchedSecIdx = sIdx;
            matchedParaIdx = pIdx;
            break;
          }
        }
        if (matchedSecIdx === -1) continue;

        const sec = workingSession.outline[matchedSecIdx];
        const paras = sec.content.split(/\n{2,}/);
        const origPara = paras[matchedParaIdx];
        const prevPara = matchedParaIdx > 0 ? paras[matchedParaIdx - 1] : workingSession.outline[matchedSecIdx - 1]?.content.split(/\n{2,}/).at(-1) ?? '';
        const nextPara = matchedParaIdx + 1 < paras.length ? paras[matchedParaIdx + 1] : workingSession.outline[matchedSecIdx + 1]?.content.split(/\n{2,}/)[0] ?? '';
        try {
          const rawRewrite = await api.callAi({
            role: 'integrity_humanizer',
            systemPrompt: sysPrompt,
            userPrompt: `Section: ${sec.title}\nPrevious (context only): ${prevPara}\n<target>${origPara}</target>\nNext (context only): ${nextPara}`,
            maxOutputTokens: Math.max(400, countWords(origPara) * 3),
          });
          const sanitized = sanitizeSurgicalReplacement(
            rawRewrite || '',
            origPara,
            prevPara,
            nextPara
          );
          const cleaned = sanitized.rejectedReason ? '' : sanitized.text;
          if (
            cleaned.trim().length >= Math.max(40, origPara.length * 0.55) &&
            cleaned.trim() !== origPara.trim() &&
            preservesVoiceEvidence(origPara, cleaned)
          ) {
            paras[matchedParaIdx] = cleaned.trim();
            workingSession.outline[matchedSecIdx] = {
              ...sec,
              content: paras.join('\n\n'),
            };
            rewrittenCount += 1;
          }
        } catch {
          // Keep original paragraph if LLM call fails for this paragraph
        }
      }

      if (rewrittenCount === 0) {
        roundHistory.push({
          round,
          aiBeforePct: roundBefore,
          aiAfterPct: roundBefore,
          flaggedParagraphs: targets.length,
          rewrittenParagraphs: 0,
        });
        break;
      }

      currentScan = await measureText(getFullText(), false);
      roundHistory.push({
        round,
        aiBeforePct: roundBefore,
        aiAfterPct: currentScan.aiPercent,
        flaggedParagraphs: targets.length,
        rewrittenParagraphs: rewrittenCount,
      });
    }
  }

  onProgress?.(85, 'Quét đạo văn cục bộ (browser-plagiarism-engine) & kiểm tra ngưỡng cuối...');
  const finalScan = await measureText(getFullText(), true);
  const aiAfterPct = finalScan.aiPercent;
  const plagiarismPercent = finalScan.plagiarismPercent;
  const plagiarismStatus =
    finalScan.plagiarismStatus ?? (plagiarismPercent === undefined ? 'not_measured' : 'measured');
  const plagiarismLabel =
    plagiarismStatus === 'measured'
      ? `Đạo văn: ${plagiarismPercent}%`
      : plagiarismStatus === 'error'
        ? 'Đạo văn: lỗi quét (chưa đo)'
        : 'Đạo văn: chưa đo';
  const hixEligibleParagraphs = finalScan.flaggedParagraphs
    .filter((p) => countWords(p.text) >= MIN_HIX_CHUNK_WORDS)
    .map((p) => p.text);
  const passed = aiAfterPct <= aiTargetPct;

  const summaryHeadline =
    roundHistory.length > 0
      ? `AI (ai-detector-v3): ${aiBeforePct}% → ${aiAfterPct}% (${roundHistory.length} vòng sửa) · ${plagiarismLabel} · ${passed ? 'ĐẠT' : `CHƯA ĐẠT ngưỡng ≤${aiTargetPct}% (${hixEligibleParagraphs.length} đoạn chờ HIX)`}`
      : `AI (ai-detector-v3): ${aiAfterPct}% · ${plagiarismLabel} · ${passed ? 'ĐẠT' : `CHƯA ĐẠT ngưỡng ≤${aiTargetPct}% (${hixEligibleParagraphs.length} đoạn sẵn sàng HIX)`}`;

  onProgress?.(100, summaryHeadline);
  return {
    aiPercent: aiAfterPct,
    aiBeforePct,
    aiAfterPct,
    ...(plagiarismPercent === undefined ? {} : { plagiarismPercent }),
    plagiarismStatus,
    reviewParagraphs: finalScan.flaggedParagraphs.map(p => p.text),
    flaggedParagraphCount: finalScan.flaggedParagraphs.length,
    hixEligibleParagraphs,
    roundsRun: roundHistory.length,
    maxRounds,
    passed,
    roundHistory,
    detectorEngine: finalScan.detectorEngine,
    summaryHeadline,
    updatedSession: workingSession,
  };
}

export async function runIntegrityHumanizerWorker(
  order: DispatchWorkOrder,
  blackboard: DispatchBlackboard,
  api: DispatchApi,
  onProgress?: (pct: number, msg: string) => void
): Promise<IntegrityWorkerResult> {
  if (order.playbookId === 'integrity_shield' && !blackboard.writerSession) {
    const text = integrityInput(order.rawPrompt, blackboard.uploadedFiles, blackboard.writerSession);
    if (!text) throw new Error('Cần ít nhất 30 từ nội dung gốc để quét.');
    const params = {text, isVietnamese: order.writingLanguage === 'Vietnamese', disableRemoteLookup: true};
    const scan = await (api.analyzeLocalAiAndPlagiarism?.(params) ?? runLocalAiDetectorV3OnText(params));
    const paragraphs = scan.flaggedParagraphs.map(p => p.text);
    return {aiPercent: scan.aiPercent, aiBeforePct: scan.aiPercent, aiAfterPct: scan.aiPercent, plagiarismPercent: scan.plagiarismPercent, plagiarismStatus: scan.plagiarismStatus, detectorEngine: scan.detectorEngine, roundsRun: 0, flaggedParagraphCount: paragraphs.length,
      reviewParagraphs: paragraphs, hixEligibleParagraphs: [], summaryHeadline: 'Đã quét văn bản gốc bằng bộ dò cục bộ.'};
  }
  // Prefer local ai-detector-v3 + surgical Voice Editor + browser-plagiarism-engine whenever available
  if (api.analyzeLocalAiAndPlagiarism || order.playbookId === 'integrity_shield') {
    return runVoiceEditorHumanizationPass(order, blackboard, api, onProgress);
  }

  onProgress?.(20, 'Tổng hợp toàn văn bản gửi máy chủ quét AI & Đạo văn...');
  let fullText = '';
  if (blackboard.writerSession && blackboard.writerSession.outline.length > 0) {
    fullText = buildBodyTextFromSession(blackboard.writerSession);
  } else if (blackboard.uploadedFiles.length > 0) {
    fullText = blackboard.uploadedFiles.map((f) => f.textContent).join('\n\n');
  } else {
    fullText = order.rawPrompt;
  }

  const report = await api.analyzeIntegrity(fullText, order.title);
  onProgress?.(75, 'Khoanh vùng đoạn AI cao & gộp đoạn ngắn (<50 từ) chuẩn HIX...');

  const paraMap = new Map<number, { text: string; flagged: boolean }>();
  for (const s of report.sentences || []) {
    const prev = paraMap.get(s.paragraphIndex);
    const flagged = s.aiLevel === 'ai_high' || s.aiLevel === 'mixed';
    if (prev) {
      prev.text = `${prev.text} ${s.text}`.trim();
      prev.flagged = prev.flagged || flagged;
    } else {
      paraMap.set(s.paragraphIndex, { text: s.text.trim(), flagged });
    }
  }

  const orderedParas = Array.from(paraMap.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([, v]) => v);

  const hixEligibleParagraphs: string[] = [];
  let flaggedParagraphCount = 0;
  for (let i = 0; i < orderedParas.length; i += 1) {
    const cur = orderedParas[i];
    if (!cur.flagged) continue;
    flaggedParagraphCount += 1;
    const wc = countWords(cur.text);
    if (wc >= MIN_HIX_CHUNK_WORDS) {
      hixEligibleParagraphs.push(cur.text);
    } else {
      const next = orderedParas[i + 1];
      const prev = orderedParas[i - 1];
      const isHeadingLike = (t: string) =>
        countWords(t) <= 12 && !/[.!?]$/.test(t.trim());
      if (next && !isHeadingLike(next.text)) {
        hixEligibleParagraphs.push(`${cur.text}\n\n${next.text}`);
      } else if (prev && !isHeadingLike(prev.text)) {
        hixEligibleParagraphs.push(`${prev.text}\n\n${cur.text}`);
      }
    }
  }

  const summaryHeadline = `AI: ${report.overallAiPercent}% · Đạo văn nguồn mở: ${report.overallSimilarityPercent}% · ${hixEligibleParagraphs.length} đoạn sẵn sàng đẩy HIX`;
  onProgress?.(100, summaryHeadline);
  return {
    aiPercent: report.overallAiPercent,
    aiBeforePct: report.overallAiPercent,
    aiAfterPct: report.overallAiPercent,
    plagiarismPercent: report.overallSimilarityPercent,
    plagiarismStatus: 'measured',
    flaggedParagraphCount,
    hixEligibleParagraphs,
    roundsRun: 0,
    maxRounds: VOICE_EDITOR_MAX_ROUNDS,
    passed: report.overallAiPercent <= VOICE_EDITOR_AI_TARGET_PCT,
    detectorEngine: 'server-check-analyze',
    summaryHeadline,
  };
}

// ============================================================================
// 7. Word Formatter & Publication Worker
// ============================================================================
export async function runWordFormatterWorker(
  order: DispatchWorkOrder,
  blackboard: DispatchBlackboard,
  api: DispatchApi,
  onProgress?: (pct: number, msg: string) => void
): Promise<ExportArtifactItem[]> {
  const exports: ExportArtifactItem[] = [];
  const fmtConfig = mapUniversityPresetToFormatterConfig(order);

  // Case A: Express standalone Word Formatting on an uploaded .docx or raw text
  if (order.playbookId === 'express_format') {
    const rawDocx = blackboard.uploadedFiles.find(
      (f) => /\.docx$/i.test(f.name) && f.rawBase64
    );
    if (rawDocx && rawDocx.rawBase64) {
      onProgress?.(35, `Chuẩn hóa OpenXML cho "${rawDocx.name}"...`);
      const formatted = await api.formatRawDocx(
        { name: rawDocx.name, base64: rawDocx.rawBase64 },
        fmtConfig
      );
      exports.push({
        id: `exp_fmt_docx_${Date.now()}`,
        label: `Word đã chuẩn hóa (${fmtConfig.presetId.toUpperCase()})`,
        fileName: formatted.fileName,
        mimeType: formatted.mimeType,
        dataUrl: formatted.dataUrl,
        sizeBytes: formatted.sizeBytes,
        createdBy: 'word_formatter',
      });
      const docxOnly = /(?:chỉ\s+xuất\s+\.?docx\b|\bdocx\s+only\b|\bonly\s+export\s+docx\b)/i.test(order.rawPrompt);
      if (!docxOnly && formatted.risContent?.trim()) {
        exports.push(
          makeTextExport({
            id: `exp_ris_${Date.now()}`,
            label: 'Danh mục trích dẫn EndNote/Zotero (.RIS)',
            fileName: `${rawDocx.name.replace(/\.docx$/i, '')}_references.ris`,
            mimeType: 'application/x-research-info-systems',
            content: formatted.risContent,
            createdBy: 'word_formatter',
          })
        );
      }
      if (!docxOnly && formatted.bibContent?.trim()) {
        exports.push(
          makeTextExport({
            id: `exp_bib_${Date.now()}`,
            label: 'Danh mục trích dẫn BibTeX (.BIB)',
            fileName: `${rawDocx.name.replace(/\.docx$/i, '')}_references.bib`,
            mimeType: 'application/x-bibtex',
            content: formatted.bibContent,
            createdBy: 'word_formatter',
          })
        );
      }
      onProgress?.(100, `Đã xuất ${exports.length} tệp chuẩn hóa`);
      return exports;
    }

    // Restored DOCX text may be a truncated preview without tables or formatting.
    if (blackboard.uploadedFiles.some(f => /\.docx$/i.test(f.name) && !f.rawBase64)) {
      throw new Error('Không còn dữ liệu Word đầy đủ. Hãy đính kèm lại tệp DOCX gốc.');
    }
    const plainText =
      blackboard.uploadedFiles.map((f) => f.textContent).join('\n\n').trim() ||
      order.rawPrompt;
    onProgress?.(40, 'Đóng gói văn bản thành file Word chuẩn học thuật...');
    const built = await api.formatPlainTextToDocx(
      plainText,
      `${order.title.slice(0, 40).replace(/[^\p{L}\p{N}_-]+/gu, '_') || 'Tai_lieu'}.docx`,
      fmtConfig
    );
    exports.push({
      id: `exp_fmt_txt_docx_${Date.now()}`,
      label: `File Word chuẩn hóa (${fmtConfig.presetId.toUpperCase()})`,
      fileName: built.fileName,
      mimeType: built.mimeType,
      dataUrl: built.dataUrl,
      sizeBytes: built.sizeBytes,
      createdBy: 'word_formatter',
    });
    onProgress?.(100, `Đã xuất ${built.fileName}`);
    return exports;
  }

  // Case B: Export completed WriterSession to publication-ready .DOCX (with embedded IMG_X PNGs)
  if (blackboard.writerSession) {
    onProgress?.(40, 'Xuất bản file Word .DOCX chuẩn mục lục & nhúng ảnh bảng biểu...');
    const checked = deliveryStatus({workOrder: order, blackboard}).state === 'technical';
    const built = await api.buildDocx(blackboard.writerSession);
    exports.push({
      id: `exp_paper_docx_${Date.now()}`,
      label: checked ? 'Đã đối chiếu tiêu chí (.DOCX)' : 'Bản nháp (.DOCX)',
      fileName: built.fileName,
      mimeType: built.mimeType,
      dataUrl: built.dataUrl,
      sizeBytes: built.sizeBytes,
      createdBy: 'word_formatter',
    });
    onProgress?.(100, `Đã xuất bản ${built.fileName}`);
    return exports;
  }

  onProgress?.(100, 'Không có bản thảo để chế bản');
  return exports;
}

// ============================================================================
// 8. Slide Architect (Structured Presentation Deck + Printable 16:9 HTML + MD)
// ============================================================================
function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildPrintableSlideDeckHtml(
  deckTitle: string,
  slides: SlideItemSpec[],
  blackboard: DispatchBlackboard
): string {
  const imageMap = new Map<string, { dataUrl: string; caption: string }>();
  for (const img of blackboard.dataBundle?.croppedAssets || []) {
    imageMap.set(img.tag, { dataUrl: img.dataUrl, caption: img.caption });
  }

  const sectionsHtml = slides
    .map((sl) => {
      const img = sl.embeddedImageTag ? imageMap.get(sl.embeddedImageTag) : undefined;
      const bulletsHtml = sl.bullets
        .map((b) => `<li>${escapeHtml(b)}</li>`)
        .join('');
      return `<section class="slide slide-${escapeHtml(sl.layout)}">
  <div class="slide-header">
    <span class="slide-badge">Slide ${sl.slideNumber} / ${slides.length}</span>
    <span class="brand">AssignMart Academic Studio</span>
  </div>
  <h2>${escapeHtml(sl.title)}</h2>
  ${sl.subtitle ? `<p class="subtitle">${escapeHtml(sl.subtitle)}</p>` : ''}
  <div class="slide-body ${img ? 'has-img' : ''}">
    <ul>${bulletsHtml}</ul>
    ${
      img
        ? `<figure class="slide-figure"><img src="${img.dataUrl}" alt="${escapeHtml(img.caption)}" /><figcaption>${escapeHtml(img.caption)}</figcaption></figure>`
        : ''
    }
  </div>
  <footer class="notes"><strong>Ghi chú thuyết trình:</strong> ${escapeHtml(sl.speakerNotes)}</footer>
</section>`;
    })
    .join('\n');

  return `<!DOCTYPE html>
<html lang="vi">
<head>
<meta charset="UTF-8" />
<title>${escapeHtml(deckTitle)}</title>
<style>
  @page { size: 13.333in 7.5in; margin: 0; }
  body { margin: 0; font-family: 'Segoe UI', Roboto, Arial, sans-serif; background: #0f172a; color: #0f172a; }
  .slide { width: 1280px; min-height: 720px; margin: 24px auto; background: #ffffff; border-radius: 16px; padding: 48px 56px; box-sizing: border-box; display: flex; flex-direction: column; justify-content: space-between; page-break-after: always; box-shadow: 0 20px 50px rgba(2,6,23,0.35); border-top: 10px solid #0B2559; }
  .slide-cover { background: linear-gradient(135deg, #071A42 0%, #0B2559 55%, #12489B 100%); color: #ffffff; border-top-color: #F59E0B; }
  .slide-cover h2 { color: #ffffff; font-size: 44px; margin: 24px 0 12px; }
  .slide-cover .subtitle { color: #cbd5e1; font-size: 22px; }
  .slide-cover li { color: #e2e8f0; }
  .slide-cover .notes { background: rgba(255,255,255,0.08); color: #e2e8f0; border-color: rgba(255,255,255,0.18); }
  .slide-header { display: flex; justify-content: space-between; align-items: center; font-size: 13px; text-transform: uppercase; letter-spacing: 0.08em; opacity: 0.75; }
  h2 { font-size: 32px; color: #0B2559; margin: 16px 0 8px; }
  .subtitle { font-size: 18px; color: #475569; margin: 0 0 18px; }
  .slide-body { flex: 1; display: grid; grid-template-columns: 1fr; gap: 28px; align-items: center; }
  .slide-body.has-img { grid-template-columns: 1fr 1.15fr; }
  ul { font-size: 20px; line-height: 1.65; padding-left: 24px; margin: 0; }
  li { margin-bottom: 10px; }
  .slide-figure { margin: 0; text-align: center; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 12px; padding: 12px; }
  .slide-figure img { max-width: 100%; max-height: 400px; object-fit: contain; border-radius: 6px; }
  .slide-figure figcaption { font-size: 13px; color: #475569; margin-top: 8px; }
  .notes { font-size: 14px; background: #f1f5f9; border-left: 4px solid #12489B; padding: 10px 14px; border-radius: 6px; color: #334155; }
  @media print { body { background: #ffffff; } .slide { margin: 0; border-radius: 0; box-shadow: none; } }
</style>
</head>
<body>
${sectionsHtml}
</body>
</html>`;
}

export async function runSlideArchitectWorker(
  order: DispatchWorkOrder,
  blackboard: DispatchBlackboard,
  api: DispatchApi,
  onProgress?: (pct: number, msg: string) => void
): Promise<{ deck: SlideDeckArtifact; exports: ExportArtifactItem[] }> {
  onProgress?.(20, `Đang thiết kế bộ ${order.slideCount} slide thuyết trình...`);
  const paperSummary = blackboard.writerSession
    ? blackboard.writerSession.outline
        .map((s) => `## ${s.title}\n${s.content.slice(0, 700)}`)
        .join('\n\n')
        .slice(0, 9000)
    : blackboard.uploadedFiles
        .map((f) => f.textContent.slice(0, 3000))
        .join('\n\n')
        .slice(0, 8000);
  const availableImages = (blackboard.dataBundle?.croppedAssets || []).map(
    (a) => `${a.tag}: ${a.caption}`
  );

  let deckTitle = `Thuyết trình: ${order.title}`;
  let slides: SlideItemSpec[] = [];

  try {
    const raw = await api.callAi({
      role: 'slide_architect',
      systemPrompt:
        'Bạn là chuyên gia thiết kế Slide thuyết trình bảo vệ luận văn/đề tài. Chỉ trả về JSON hợp lệ không markdown.',
      userPrompt: `Tạo bộ ${order.slideCount} slide thuyết trình cho đề tài "${order.topic}" (ngôn ngữ: ${order.writingLanguage || 'Vietnamese'}).
Tóm tắt nội dung bài:
${paperSummary || order.rawPrompt}
${availableImages.length > 0 ? `\nCác ảnh bảng biểu có thể gắn vào embeddedImageTag:\n${availableImages.join('\n')}` : ''}
Trả về JSON: {"deckTitle":"...","slides":[{"slideNumber":1,"title":"...","subtitle":"...","layout":"cover|agenda|two_column|chart_focus|key_findings|closing","bullets":["ý 1","ý 2","ý 3"],"speakerNotes":"kịch bản nói 2-3 câu","embeddedImageTag":"IMG_1 (tùy chọn)"}]}`,
      maxOutputTokens: 4500,
    });
    const cleaned = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '');
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start >= 0 && end > start) {
      const parsed = JSON.parse(cleaned.slice(start, end + 1)) as {
        deckTitle?: string;
        slides?: SlideItemSpec[];
      };
      if (parsed.deckTitle) deckTitle = parsed.deckTitle;
      if (Array.isArray(parsed.slides) && parsed.slides.length > 0) {
        slides = parsed.slides.map((sl, i) => ({
          slideNumber: i + 1,
          title: String(sl.title || `Slide ${i + 1}`),
          subtitle: sl.subtitle ? String(sl.subtitle) : undefined,
          layout: sl.layout || (i === 0 ? 'cover' : 'key_findings'),
          bullets: Array.isArray(sl.bullets)
            ? sl.bullets.map((b) => String(b)).filter(Boolean)
            : [],
          speakerNotes: String(sl.speakerNotes || ''),
          embeddedImageTag: sl.embeddedImageTag ? String(sl.embeddedImageTag) : undefined,
        }));
      }
    }
  } catch {
    // Fallback deterministic slide outline built from session sections
  }

  if (slides.length === 0) {
    const sections = blackboard.writerSession?.outline || [];
    slides = [
      {
        slideNumber: 1,
        title: order.title,
        subtitle: `Báo cáo học thuật · ${order.subject}`,
        layout: 'cover',
        bullets: [
          `Ngôn ngữ: ${order.writingLanguage || 'Vietnamese'}`,
          `Chuẩn trích dẫn: ${order.citationStyle}`,
        ],
        speakerNotes: `Kính chào thầy cô, tôi xin trình bày đề tài ${order.title}.`,
      },
      ...sections.slice(0, 10).map((sec, idx) => ({
        slideNumber: idx + 2,
        title: sec.title,
        layout: (idx === 1 && availableImages.length > 0
          ? 'chart_focus'
          : 'key_findings') as SlideItemSpec['layout'],
        bullets: sec.content
          ? sec.content
              .split(/(?<=[.!?])\s+/)
              .filter((s) => s.trim().length > 20)
              .slice(0, 4)
          : [sec.guidanceNotes || 'Nội dung trọng tâm của phần này'],
        speakerNotes: `Trình bày nội dung chính của mục ${sec.title}.`,
        embeddedImageTag:
          idx === 1 && availableImages.length > 0
            ? blackboard.dataBundle?.croppedAssets[0]?.tag
            : undefined,
      })),
    ];
  }

  const markdownContent = [
    `# ${deckTitle}`,
    '',
    ...slides.flatMap((sl) => [
      `## Slide ${sl.slideNumber}: ${sl.title}`,
      ...(sl.subtitle ? [`*${sl.subtitle}*`] : []),
      ...sl.bullets.map((b) => `- ${b}`),
      ...(sl.embeddedImageTag ? [`\n[FIGURE: ${sl.embeddedImageTag}]`] : []),
      `\n> **Speaker Notes:** ${sl.speakerNotes}`,
      '\n---\n',
    ]),
  ].join('\n');

  const printableHtmlContent = buildPrintableSlideDeckHtml(
    deckTitle,
    slides,
    blackboard
  );

  const safeSlug =
    order.title
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^A-Za-z0-9]+/g, '_')
      .slice(0, 36) || 'Slide_Deck';

  const exports: ExportArtifactItem[] = [
    makeTextExport({
      id: `exp_slide_html_${Date.now()}`,
      label: `Bộ Slide trình chiếu / In PDF 16:9 (${slides.length} trang .HTML)`,
      fileName: `${safeSlug}_Slides.html`,
      mimeType: 'text/html',
      content: printableHtmlContent,
      createdBy: 'slide_architect',
    }),
    makeTextExport({
      id: `exp_slide_md_${Date.now()}`,
      label: `Kịch bản Slide & Speaker Notes (${slides.length} trang .MD)`,
      fileName: `${safeSlug}_Slides.md`,
      mimeType: 'text/markdown',
      content: markdownContent,
      createdBy: 'slide_architect',
    }),
  ];

  onProgress?.(100, `Hoàn tất bộ ${slides.length} slide + kịch bản thuyết trình`);
  return {
    deck: {
      deckTitle,
      slides,
      markdownContent,
      printableHtmlContent,
    },
    exports,
  };
}
