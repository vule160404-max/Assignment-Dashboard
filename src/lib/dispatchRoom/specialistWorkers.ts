import {
  ACADEMIC_FORMAT_PRESETS,
  type AcademicPresetKey,
  type SessionContextFile,
  type WriterOutlineSection,
  type WriterSession,
} from '../../components/admin/writer/types';
import {
  isReferencesSectionTitle,
  parseAiOutlineJson,
  renumberMarkdownTablesAcrossOutline,
  type PaperAuditIssue,
} from '../aiWriterClient';
import { retrieveSecondBrainContext } from '../secondBrain/retrievalEngine';
import type { SecondBrainIndexSnapshot } from '../secondBrain/types';
import { countWords } from '../wordHumanizer';
import {
  createDefaultFormatterConfig,
  type UniversityPresetId,
  type WordFormatterConfig,
} from '../wordFormatter/typesAndPresets';
import { isGenericCommandPrompt } from './cognitiveDispatcher';
import type { DispatchApi } from './dispatchApi';
import { searchFreeScholarlySources } from './scholarlySearchClient';
import type {
  AuditArtifactSummary,
  DispatchBlackboard,
  DispatchWorkOrder,
  ExportArtifactItem,
  IntegrityArtifactSummary,
  SecondBrainNoteMatch,
  SlideDeckArtifact,
  SlideItemSpec,
  SourceArtifactBundle,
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
      content: `=== READY-TO-USE EDITABLE STATISTICAL TABLES (COPY THESE EXACT REAL COMPUTED NUMBERS DIRECTLY INTO YOUR REPORT TABLES) ===\n\n${blackboard.dataBundle.markdownTablesBlock}`,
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
  const contextImages = bp?.briefConstraints.forbidStatisticalTableScreenshots
    ? allDataImages.filter((img) => img.insertIntoPaper)
    : allDataImages;
  const lang = order.writingLanguage || 'Vietnamese';
  const cleanTitle =
    bp?.academicTitle && !isGenericCommandPrompt(bp.academicTitle)
      ? bp.academicTitle
      : !isGenericCommandPrompt(order.title)
        ? order.title
        : 'Empirical Academic Research Report';
  const cleanTopic =
    bp?.narrowedTopic && !isGenericCommandPrompt(bp.narrowedTopic)
      ? bp.narrowedTopic
      : cleanTitle;

  const instructionsParts: string[] = [];
  if (bp) {
    instructionsParts.push(
      `=== CHIEF DISPATCHER EXECUTION BLUEPRINT ===`,
      `Academic Title: ${bp.academicTitle}`,
      ...(bp.chosenTopicArea ? [`Chosen Topic Area: ${bp.chosenTopicArea}`] : []),
      `Research Question: ${bp.researchQuestion}`,
      `Hypotheses:\n${bp.hypotheses.map((h) => `- ${h}`).join('\n')}`,
      `MANDATORY BRIEF CONSTRAINTS:\n${bp.briefConstraints.specialRules.map((r) => `- ${r}`).join('\n')}`
    );
    if (bp.delegatedTickets.academic_writer) {
      const tk = bp.delegatedTickets.academic_writer;
      instructionsParts.push(
        `DELEGATED WRITER CONTRACT:\nObjective: ${tk.objective}\nDeliverables: ${tk.deliverables.join('; ')}\nFORBIDDEN: ${tk.forbiddenPatterns.join(', ')}`
      );
    }
  } else if (order.rawPrompt.trim()) {
    instructionsParts.push(order.rawPrompt.trim());
  }

  const mutedNoteIds = bp?.briefConstraints.forbidUnsolicitedTemplates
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
    academicTone:
      lang === 'English'
        ? 'High Distinction (HD) University Scholarly Tone'
        : 'Văn phong Nghiên cứu Khoa học / Học thuật Đại học Chuẩn mực',
    instructions: instructionsParts.join('\n\n'),
    rubricNotes:
      order.extractedTasks.length > 0
        ? order.extractedTasks
            .map(
              (t, i) =>
                `${i + 1}. ${t.label}${t.weightPct ? ` (${t.weightPct}%)` : ''}${t.targetWords ? ` ~${t.targetWords}w` : ''}`
            )
            .join('\n')
        : '',
    format: {
      ...ACADEMIC_FORMAT_PRESETS[presetKey].config,
      runningHeader: cleanTitle.slice(0, 62),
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
      enabled: true,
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
  const retrieval = retrieveSecondBrainContext(vaultSnapshot, {
    subject: order.subject,
    topic: order.topic,
    documentType: order.documentType,
    writingLanguage: order.writingLanguage || undefined,
    instructions: `${order.rawPrompt}\n${filesExcerpt}`.slice(0, 4500),
    mode: 'outline',
    maxChunks: 14,
    maxCharsBudget: 12000,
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

  if (
    freeResult.papers.length === 0 &&
    !perplexityUsed &&
    obsidianCitations.length === 0
  ) {
    throw new Error(
      `Chuyên viên Săn nguồn không thu thập được nguồn học thuật nào (${
        !perplexityResult.ok ? perplexityResult.error : 'trống'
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
  const numberedLines = formattedSourcesBlock
    .split('\n')
    .filter((l) => /^\s*(?:\[\w+\]|\d+[.)]|[-•])\s+.{25,}/.test(l)).length;
  const sourceCount = Math.max(
    freeResult.papers.length + obsidianCitations.length,
    urlOrDoiMatches.length,
    numberedLines
  );

  onProgress?.(
    100,
    `Đã khóa ${sourceCount} nguồn học thuật (${freeResult.papers.length} bài báo DOI thật)`
  );
  return {
    formattedSourcesBlock,
    sourceCount,
    obsidianCitationsUsed: obsidianCitations,
    perplexityUsed,
    summaryHeadline: `${sourceCount} nguồn học thuật (${freeResult.papers.length} OpenAlex/Crossref DOI · ${obsidianCitations.length} Obsidian${perplexityUsed ? ' + Perplexity' : ''})`,
  };
}

// ============================================================================
// 3. Outline Architect (Rubric Weight Mapper + [FIGURE: IMG_X] Assignment)
// ============================================================================
export async function runOutlineArchitectWorker(
  order: DispatchWorkOrder,
  blackboard: DispatchBlackboard,
  api: DispatchApi,
  onProgress?: (pct: number, msg: string) => void
): Promise<WriterSession> {
  onProgress?.(20, 'Khởi tạo hồ sơ dàn ý & ánh xạ rubric...');
  const session = createSessionFromWorkOrder(order, blackboard);

  onProgress?.(55, 'Kiến trúc sư đang dựng khung chương mục chuẩn số từ...');
  const generated = await api.generateOutline(session);
  const outline: WriterOutlineSection[] = generated.map((sec, idx) => ({
    ...sec,
    order: idx + 1,
    content: sec.content || '',
    status: 'idle',
  }));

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
        'Full primary survey questionnaire matching every demographic and Likert item used in Data Lab.',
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
        guidanceNotes: `${curNotes}\nMANDATORY: Embed ONLY these exact real figure tags: ${tagsBlock}. Cite exact real statistics for N = ${blackboard.dataBundle?.sampleSize} from Editable_APA_Tables_N${blackboard.dataBundle?.sampleSize}.md. NEVER invent [FIGURE: ...] descriptions or write "To calculate".`.trim(),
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

  onProgress?.(90, 'Cân chỉnh tổng số từ khớp yêu cầu đề bài...');
  try {
    await api.calibrateWordCount(session, (secId, newText) => {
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

export async function runRubricAuditorWorker(
  order: DispatchWorkOrder,
  blackboard: DispatchBlackboard,
  api: DispatchApi,
  onProgress?: (pct: number, msg: string) => void
): Promise<{ session: WriterSession; summary: AuditArtifactSummary }> {
  let session =
    blackboard.writerSession || createSessionFromWorkOrder(order, blackboard);

  onProgress?.(20, 'Thanh tra trích dẫn, DOI, lỗi bảng trống (Zero-Placeholder) & cấu trúc bài...');
  const auditRes = await api.auditPaper(session);
  const issues: PaperAuditIssue[] = [...(auditRes.issues || [])];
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
        runningHeader: safeHeader.slice(0, 62),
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
          return `[FIGURE: ${replacement.tag}]\n*${replacement.caption}*`;
        }
        notes.push(`Đã xóa thẻ hình hỏng không có ảnh thật: "${full}".`);
        return '';
      });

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
    order.blueprint?.briefConstraints.requireQuestionnaireAppendix &&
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
    const validN =
      blackboard.dataBundle.statsAnalysis?.validN ??
      blackboard.dataBundle.sampleSize;
    if (!new RegExp(`\\b${validN}\\b`).test(allBodyText)) {
      notes.push(
        `Cảnh báo: Chưa thấy nêu cỡ mẫu N = ${validN} trong nội dung phân tích.`
      );
    } else {
      notes.push(`Khớp số liệu cỡ mẫu N = ${validN} giữa Data Lab và bản thảo.`);
    }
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
  }

  // Group auto-fixable issues by sectionId and apply surgical patches
  const bySection = new Map<string, PaperAuditIssue[]>();
  for (const iss of issues) {
    if (!iss.autoFixable || !iss.sectionId) continue;
    const arr = bySection.get(iss.sectionId) || [];
    arr.push(iss);
    bySection.set(iss.sectionId, arr);
  }

  let patchedCount = 0;
  const entries = Array.from(bySection.entries());
  for (let i = 0; i < entries.length; i += 1) {
    const [secId, secIssues] = entries[i];
    onProgress?.(
      50 + Math.round(((i + 1) / Math.max(1, entries.length)) * 45),
      `Vá phẫu thuật ${secIssues.length} điểm tại mục ${i + 1}/${entries.length}...`
    );
    try {
      const patch = await api.patchSection(session, secId, secIssues);
      if (patch.applied && patch.content.trim()) {
        patchedCount += patch.fixedCount || secIssues.length;
        session = {
          ...session,
          outline: session.outline.map((sec) =>
            sec.id === secId ? { ...sec, content: patch.content } : sec
          ),
        };
      }
    } catch {
      notes.push(`Giữ nguyên mục ${secId} do lỗi kết nối khi vá tự động.`);
    }
  }

  const wordCountActual = session.outline.reduce(
    (sum, s) => sum + (isReferencesSectionTitle(s.title) ? 0 : countWords(s.content)),
    0
  );
  const wordCountTarget = order.targetWordCount || session.targetWordCount || 2000;
  onProgress?.(
    100,
    `Thanh tra xong: ${issues.length} lỗi phát hiện, đã vá ${patchedCount}`
  );

  return {
    session,
    summary: {
      passed: issues.filter((i) => i.severity === 'critical').length === 0,
      totalIssuesFound: issues.length,
      patchedCount,
      wordCountActual,
      wordCountTarget,
      dataConsistencyChecked,
      notes,
    },
  };
}

// ============================================================================
// 6. Integrity & HIX Bypass Preparation Worker
// ============================================================================
export async function runIntegrityHumanizerWorker(
  order: DispatchWorkOrder,
  blackboard: DispatchBlackboard,
  api: DispatchApi,
  onProgress?: (pct: number, msg: string) => void
): Promise<IntegrityArtifactSummary> {
  onProgress?.(20, 'Tổng hợp toàn văn bản gửi máy chủ quét AI & Đạo văn...');
  let fullText = '';
  if (blackboard.writerSession && blackboard.writerSession.outline.length > 0) {
    fullText = blackboard.writerSession.outline
      .filter((s) => !isReferencesSectionTitle(s.title))
      .map((s) => `${s.title}\n${s.content}`)
      .join('\n\n');
  } else if (blackboard.uploadedFiles.length > 0) {
    fullText = blackboard.uploadedFiles.map((f) => f.textContent).join('\n\n');
  } else {
    fullText = order.rawPrompt;
  }

  const report = await api.analyzeIntegrity(fullText, order.title);
  onProgress?.(75, 'Khoanh vùng đoạn AI cao & gộp đoạn ngắn (<50 từ) chuẩn HIX...');

  // Group sentences by paragraphIndex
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

  // Merge flagged short paragraphs (< 50 words) with adjacent non-heading paragraphs
  const hixEligibleParagraphs: string[] = [];
  let flaggedParagraphCount = 0;
  for (let i = 0; i < orderedParas.length; i += 1) {
    const cur = orderedParas[i];
    if (!cur.flagged) continue;
    flaggedParagraphCount += 1;
    const wc = countWords(cur.text);
    if (wc >= 50) {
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
    plagiarismPercent: report.overallSimilarityPercent,
    flaggedParagraphCount,
    hixEligibleParagraphs,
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
      if (formatted.risContent?.trim()) {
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
      if (formatted.bibContent?.trim()) {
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
    const built = await api.buildDocx(blackboard.writerSession);
    exports.push({
      id: `exp_paper_docx_${Date.now()}`,
      label: 'Bài hoàn chỉnh (.DOCX chuẩn mục lục + ảnh bảng biểu)',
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
