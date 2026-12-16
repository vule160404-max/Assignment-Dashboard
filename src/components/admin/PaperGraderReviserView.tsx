import { useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Award,
  BookOpen,
  Check,
  CheckCircle2,
  ClipboardCheck,
  Copy,
  Crosshair,
  Download,
  FileText,
  GitCompare,
  GraduationCap,
  Highlighter,
  Image as ImageIcon,
  Loader2,
  Microscope,
  Pencil,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Undo2,
  Upload,
  Wand2,
  X,
} from 'lucide-react';
import {
  analyzeInTextCitations,
  callAiChatbot,
  loadAiChatbotSettings,
  parseCitationKey,
  resolveEffectiveWriterConfig,
  syncServerAiKeysStatus,
} from '../../lib/aiWriterClient';
import { extractTextFromSkillFile } from '../../lib/docxBuilder';
import {
  DocxParagraphSpan,
  SurgicalRangePatch,
  applySurgicalPatches,
  buildDocxParagraphPatchMap,
  buildDocxTextAndParagraphSpans,
  findAnchoredSnippetRange,
  hasRangeOverlap,
  mapOriginalRangeToOutput,
  mapOutputRangeToOriginal,
  repairJsonTrailingCommas,
  sanitizeSurgicalReplacement,
} from '../../lib/surgicalRevision';
import {
  ParsedWordDocument,
  computeWordDiff,
  countWords,
  createWordDocumentFromText,
  exportPatchedDocx,
  parseDocxFile,
} from '../../lib/wordHumanizer';
import { CitationStyle } from '../../types/domain';

interface PaperGraderReviserViewProps {
  onToast: (message: string) => void;
}

type AuditMode = 'full_panel' | 'targeted_revision';
type IssueSeverity = 'high' | 'medium' | 'low';
type IssueCategory =
  | 'knowledge'
  | 'logic'
  | 'evidence'
  | 'methodology'
  | 'citation'
  | 'presentation'
  | 'academic_tone'
  | 'grammar';

interface GradedCriterion {
  name: string;
  score: number;
  maxScore: number;
  comment: string;
}

interface PanelVerdict {
  lecturerView: string;
  mastersView: string;
  phdReviewerView: string;
}

interface GradedIssue {
  id: string;
  category: IssueCategory;
  severity: IssueSeverity;
  originalSnippet: string;
  contextSentence?: string;
  reason: string;
  suggestion: string;
  matchStart: number;
  matchEnd: number;
  isManual?: boolean;
}

interface GradeReport {
  overallScore: number;
  gradeLabel: string;
  panelVerdict: PanelVerdict;
  summary: string;
  criteria: GradedCriterion[];
  issues: GradedIssue[];
}

interface AppliedChange extends SurgicalRangePatch {
  issueId: string;
  category: IssueCategory;
  reason: string;
  isManual?: boolean;
}

type ViewTab = 'highlight' | 'compare';

const CATEGORY_LABELS: Record<IssueCategory, string> = {
  knowledge: 'Sai kiến thức & Khái niệm',
  logic: 'Sai lý luận & Ngụy biện',
  evidence: 'Thiếu dẫn chứng & Số liệu',
  methodology: 'Sai Phương pháp luận',
  citation: 'Sai Trích dẫn & Nguồn',
  presentation: 'Sai Trình bày & Bố cục',
  academic_tone: 'Văn phong học thuật',
  grammar: 'Ngữ pháp & Dùng từ',
};

const SEVERITY_LABELS: Record<IssueSeverity, string> = {
  high: 'Nghiêm trọng',
  medium: 'Cần sửa',
  low: 'Tinh chỉnh',
};

const VALID_CATEGORIES = new Set<IssueCategory>([
  'knowledge',
  'logic',
  'evidence',
  'methodology',
  'citation',
  'presentation',
  'academic_tone',
  'grammar',
]);

const VALID_SEVERITIES = new Set<IssueSeverity>(['high', 'medium', 'low']);

const GRADER_SYSTEM_PROMPT = `You are an elite, ruthlessly objective 3-Tier Academic Examination & Peer-Review Panel evaluating a university/postgraduate submission:
1. Senior University Lecturer (Undergraduate / Honours Pedagogical & Rubric Compliance)
2. Master's Thesis Examiner (Theoretical Synthesis, Critical Depth & Analytical Rigor)
3. Doctoral / Q1 Journal Peer Reviewer (Methodological Validity, Logical Soundness, Epistemological Precision & Citation Integrity)

YOUR CORE MANDATE:
Examine the submitted paper sentence-by-sentence and phrase-by-phrase with zero grade inflation, zero flattery, and strict adherence to international university marking descriptors (Fail <50 | Pass 50–59 | Merit/Credit 60–69 | Distinction 70–79 | High Distinction 80–100, mapped accurately to a 100-point scale) OR the exact uploaded Rubric if provided.

YOU MUST DETECT AND HIGHLIGHT EVERY CONCRETE DEFECT ACROSS 8 ACADEMIC DIMENSIONS:
1. "knowledge" (Sai kiến thức chuyên ngành & Khái niệm):
   - Misstated theories, wrong scholars/years attached to frameworks (e.g., attributing Vygotsky's ZPD, Krashen's Monitor Model, Porter's 5 Forces, or statistical models inaccurately), fabricated facts, outdated/refuted claims stated as settled truth, wrong formulas, misread statistical indicators (p-value, beta, R², Cronbach's alpha, sample vs. population), or misapplied strategic frameworks (mixing internal SWOT strengths/weaknesses with external opportunities/threats; vague non-measurable SMART goals; misclassified PESTEL factors).
2. "logic" (Sai lý luận, Ngụy biện & Đứt gãy lập luận):
   - Logical fallacies: confusing correlation with causation, hasty generalization from tiny/single-site samples, circular reasoning, straw-man framing, false dichotomy, non-sequitur conclusions, contradictions between sections (e.g., admitting a limitation in Methodology then making sweeping universal claims in Conclusion), or purely descriptive summary disguised as critical evaluation.
3. "evidence" (Thiếu dẫn chứng, Số liệu mơ hồ & Phân tích nông):
   - Sweeping assertions ("Many researchers agree...", "Studies prove...", "Obviously...") with zero empirical citation, cherry-picked evidence ignoring counter-arguments, quoting without analyzing, or mismatch between claim and cited evidence.
4. "methodology" (Sai sót Phương pháp luận & Độ tin cậy):
   - Unjustified sampling, unaddressed self-report/selection bias, conflating perception/belief data with actual behavioral/achievement outcomes, missing validity/reliability reporting, or mismatched research design.
5. "citation" (Sai chuẩn Trích dẫn & Tài liệu tham khảo):
   - Violations of the target Citation Style (or the prompt's own citation instructions when style is "Other"): wrong "&" vs. "and" in narrative vs. parenthetical citations, improper "et al." usage, missing page numbers for direct quotes, secondary citations ("as cited in...") listed erroneously in References, anachronistic citations (older source "citing" a newer source), orphan in-text citations missing from References, uncited Reference entries, Title Case instead of Sentence case in APA/Harvard article titles, missing/fake DOIs, or misplaced punctuation around parentheses.
6. "presentation" (Sai Trình bày, Bố cục & Thể thức học thuật):
   - Broken heading hierarchy (orphan sub-heading 2.1 without 2.2), abrupt paragraph transitions, wall-of-text paragraphs (>260 words covering multiple topics) or one-sentence stub paragraphs, headings that do not match paragraph content, missing/malformed tables when requested by the prompt, or truncated/incomplete sentences.
7. "academic_tone" (Sai Văn phong học thuật & Dùng từ):
   - Colloquialisms, journalistic clichés, emotional/absolutist exaggeration ("prove 100%", "revolutionary", "huge", "very important"), anthropomorphism ("this study tries to...", "the table talks about..."), repetitive AI-like filler ("In conclusion, it is undeniably crucial in today's rapidly evolving landscape...", "delves into", "intricate tapestry"), or uncalibrated hedging/boosting.
8. "grammar" (Sai Ngữ pháp, Cú pháp, Chính tả & Thuật ngữ):
   - Subject-verb disagreement, dangling modifiers, run-on/comma-splice sentences, wrong academic collocations/prepositions, awkward word-by-word translationese, typo/spacing/quote errors (e.g., missing space before opening quotation marks).

CALIBRATION & GRANULAR HIGHLIGHTING RULES (CRITICAL):
- NEVER inflate scores to be polite. A paper with fabricated/mismatched citations, factual errors, missing requested tables, or purely descriptive prose MUST lose substantial marks.
- If an Assignment Prompt or Rubric (text, DOCX/PDF, or Image) is provided, map your grading criteria, weights, and deductions STRICTLY to every single rubric criterion and task requirement. Flag any omitted prompt requirement as a "high" severity issue.
- If Citation Style is "Other (Follow Assignment Brief)", NEVER penalize the student for not using APA if their brief specifies another style (e.g., Vancouver, Oscola, Footnotes, or custom numbering) — check internal consistency and adherence to the brief's instructions instead.
- Every item in "issues" MUST contain:
  * "originalSnippet": copied 100% CHARACTER-FOR-CHARACTER (exact spelling, casing, and punctuation) from the submitted paper so the UI can highlight the exact faulty word, phrase, citation, or sentence (from 3 characters up to 2 sentences — keep it tightly focused on the faulty span, NEVER highlight a whole 150-word paragraph if only one phrase/sentence is wrong).
  * "contextSentence": the full sentence from the paper containing "originalSnippet" (used to anchor short 1-3 word highlights to the exact right spot).
- Thoroughly scan EVERY paragraph from start to finish; return ALL genuine defects found (typically 8 to 28 issues in a full paper), without inventing artificial errors on clean scholarly sentences.

OUTPUT FORMAT (STRICT VALID JSON ONLY — NO MARKDOWN FENCES):
{
  "overallScore": 68,
  "gradeLabel": "Khá / Merit (B+)",
  "panelVerdict": {
    "lecturerView": "Nhận xét thẳng thắn của Giảng viên Đại học bằng tiếng Việt (độ bám đề, bố cục, trình bày, chuẩn trích dẫn).",
    "mastersView": "Nhận xét của Hội đồng Thạc sĩ bằng tiếng Việt (độ sâu tổng quan lý thuyết, năng lực phản biện, lập luận).",
    "phdReviewerView": "Nhận xét khắt khe của Phản biện Tiến sĩ bằng tiếng Việt (độ chặt chẽ phương pháp luận, lỗ hổng logic, độ xác thực nguồn)."
  },
  "summary": "Tóm tắt tổng quan khách quan 3–4 câu bằng tiếng Việt nêu rõ mức chất lượng thực tế và các lỗi cốt tử cần sửa ngay.",
  "criteria": [
    { "name": "Kiến thức chuyên ngành & Khung lý thuyết", "score": 17, "maxScore": 25, "comment": "Nhận xét chi tiết bằng tiếng Việt..." },
    { "name": "Lý luận phản biện & Phương pháp luận", "score": 16, "maxScore": 25, "comment": "..." },
    { "name": "Dẫn chứng, Trích dẫn & Tài liệu tham khảo", "score": 17, "maxScore": 25, "comment": "..." },
    { "name": "Trình bày, Bố cục & Văn phong học thuật", "score": 18, "maxScore": 25, "comment": "..." }
  ],
  "issues": [
    {
      "id": "iss_1",
      "category": "knowledge | logic | evidence | methodology | citation | presentation | academic_tone | grammar",
      "severity": "high | medium | low",
      "originalSnippet": "EXACT verbatim word/phrase/sentence copied from the paper",
      "contextSentence": "Exact full sentence containing originalSnippet",
      "reason": "Chỉ rõ bằng tiếng Việt: sai ở chữ nào / mệnh đề nào, vi phạm nguyên tắc học thuật/logic/kiến thức/trình bày nào.",
      "suggestion": "Hướng dẫn sửa chuẩn xác bằng tiếng Việt (nêu rõ thuật ngữ đúng, cách lập luận lại, hoặc chuẩn trích dẫn đúng)."
    }
  ]
}`;

const TARGETED_REVISION_SCAN_PROMPT = `You are a Surgical Academic Revision Specialist operating in STRICT SCOPE-LOCKED REVISION MODE.

YOUR CORE MANDATE (NON-NEGOTIABLE):
The user has provided specific revision instructions / feedback ("USER'S STRICT REVISION SCOPE").
1. Flag ONLY the exact words, phrases, citations, or sentences that DIRECTLY need to be edited to fulfill the user's explicit revision instructions.
2. DO NOT flag, nitpick, rephrase, or touch ANY paragraph, section, or sentence that is outside the user's stated scope — even if you think it could be improved stylistically. Zero collateral edits!
3. Keep every "originalSnippet" as tightly scoped as possible (the minimal faulty phrase or 1-2 sentences, copied 100% CHARACTER-FOR-CHARACTER from the paper) and provide "contextSentence" (the exact full sentence containing originalSnippet) so the patch engine locks to the exact right occurrence.
4. If a chunk contains NO span matching the user's revision scope, return "issues": []. NEVER invent issues in unrelated chunks.

OUTPUT FORMAT (STRICT VALID JSON ONLY — NO MARKDOWN FENCES):
{
  "overallScore": 78,
  "gradeLabel": "Chế độ Sửa cục bộ (Scope-Locked)",
  "panelVerdict": {
    "lecturerView": "Tóm tắt ngắn bằng tiếng Việt các vị trí đúng theo yêu cầu sửa của bạn trong bài.",
    "mastersView": "Xác nhận phạm vi giữ nguyên các phần không liên quan để không làm xáo trộn lập luận gốc.",
    "phdReviewerView": "Lưu ý chuyên môn nhỏ (nếu có) để đảm bảo các chỗ sửa cục bộ khớp mượt với ngữ cảnh xung quanh."
  },
  "summary": "Tóm tắt ngắn 2–3 câu bằng tiếng Việt nêu rõ đúng các vị trí sẽ sửa và xác nhận phần còn lại của bài được giữ nguyên 100%.",
  "criteria": [],
  "issues": [
    {
      "id": "iss_1",
      "category": "knowledge | logic | evidence | methodology | citation | presentation | academic_tone | grammar",
      "severity": "high | medium | low",
      "originalSnippet": "EXACT verbatim word/phrase/sentence copied from the paper",
      "contextSentence": "Exact full sentence containing originalSnippet",
      "reason": "Giải thích ngắn gọn bằng tiếng Việt vì sao đúng đoạn này khớp với yêu cầu sửa.",
      "suggestion": "Hướng dẫn sửa cục bộ chuẩn xác bằng tiếng Việt (chỉ sửa đúng lỗi này, giữ nguyên phần còn lại)."
    }
  ]
}`;

function buildTargetedRevisionSystemPrompt(
  citationStyle: CitationStyle,
  writingLanguage: 'English' | 'Vietnamese'
): string {
  const styleDesc =
    citationStyle === 'Other'
      ? 'the exact citation style used in the paper / assignment brief'
      : `${citationStyle} academic citation standards`;
  return `You are a Surgical Academic Copy-Editor performing a STRICTLY LOCALIZED drop-in replacement inside a university/postgraduate paper.

NON-NEGOTIABLE SURGICAL ISOLATION RULES:
1. Inside "SURROUNDING CONTEXT", the ONLY text you are allowed to replace is enclosed strictly between <<<REVISE_START>>> and <<<REVISE_END>>>.
2. NEVER repeat, copy, paraphrase, or alter ANY word, punctuation mark, or sentence that appears BEFORE <<<REVISE_START>>> or AFTER <<<REVISE_END>>>.
3. NEVER expand a narrow fix (word/phrase/single sentence) into a multi-sentence rewrite or add unrequested commentary. Keep length closely proportional to the defect being fixed.
4. Fix the EXACT defect identified in "Reason to Fix" and "Suggestion" completely:
   - If "knowledge": correct the theoretical/conceptual/statistical inaccuracy using precise disciplinary terminology without inventing unverified empirical numbers.
   - If "logic": eliminate the fallacy, add appropriate epistemic hedging (e.g., "suggests", "indicates within this cohort"), and establish clear analytical reasoning.
   - If "evidence" or "citation": preserve ONLY real citations already verified in the paper/context; fix exact ${styleDesc} punctuation, casing, "&" vs. "and", or secondary citation ("as cited in...") syntax; NEVER fabricate a new author, year, or DOI.
   - If "presentation", "academic_tone", or "grammar": rewrite into crisp, natural, peer-reviewed scholarly prose free of AI clichés ("rapidly evolving", "delve into", "crucial role", "undeniably", "intricate tapestry"), matching the surrounding sentence grammar seamlessly.
5. Seamless Drop-In Continuity:
   - Your output will be spliced verbatim in place of <<<REVISE_START>>>...<<<REVISE_END>>>.
   - Preserve exact capitalization, leading/trailing punctuation, and grammatical flow with the immediately preceding and following text.
6. Language & Purity:
   - Write strictly in ${writingLanguage}.
   - Return ONLY the exact replacement string — NO <<<REVISE_START>>>/<<<REVISE_END>>> tags, NO wrapping quotation marks (unless the original snippet itself was quoted), NO explanations, NO markdown fences.`;
}

function splitPaperIntoAuditChunks(
  fullText: string,
  maxChunkChars = 11500
): Array<{ text: string; startOffset: number }> {
  if (fullText.length <= maxChunkChars) {
    return [{ text: fullText, startOffset: 0 }];
  }
  const chunks: Array<{ text: string; startOffset: number }> = [];
  let cursor = 0;
  while (cursor < fullText.length) {
    if (fullText.length - cursor <= maxChunkChars) {
      chunks.push({ text: fullText.slice(cursor), startOffset: cursor });
      break;
    }
    let splitAt = fullText.lastIndexOf('\n\n', cursor + maxChunkChars);
    if (splitAt <= cursor + 2500) {
      splitAt = fullText.lastIndexOf('\n', cursor + maxChunkChars);
    }
    if (splitAt <= cursor + 2500) {
      splitAt = cursor + maxChunkChars;
    }
    chunks.push({
      text: fullText.slice(cursor, splitAt),
      startOffset: cursor,
    });
    cursor = splitAt;
  }
  return chunks;
}

/**
 * Deterministic cross-check between in-text citations and References list
 * to guarantee 100% detection of orphan citations & leaked secondary citations.
 */
function runDeterministicCitationPreScan(
  fullText: string,
  citationStyle: CitationStyle
): Array<Omit<GradedIssue, 'id'>> {
  if (citationStyle === 'IEEE') return [];
  const refHeaderRx =
    /(?:^|\n)\s*(?:\d+(?:\.\d+)*\.?\s*)?(?:References|Bibliography|Works Cited|Reference List|Tài liệu tham khảo|Danh mục tài liệu tham khảo)\s*(?:\n|$)/i;
  const m = refHeaderRx.exec(fullText);
  if (!m || m.index === undefined) return [];

  const bodyPart = fullText.slice(0, m.index);
  const refPart = fullText.slice(m.index + m[0].length);
  if (refPart.trim().length < 25) return [];

  const analysis = analyzeInTextCitations(bodyPart);
  const refEntries = refPart
    .split(/\n+/)
    .map((line) => line.trim())
    .filter((line) => line.length >= 12)
    .map((line) => ({
      raw: line,
      norm: line
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase(),
    }));

  const preIssues: Array<Omit<GradedIssue, 'id'>> = [];
  const usedRanges: Array<{ start: number; end: number }> = [];

  for (const cite of analysis.primaryCitations) {
    const key = parseCitationKey(cite);
    if (!key) continue;
    const surNorm = key.firstSurname
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase();
    if (surNorm.length < 2) continue;

    // Require author surname AND publication year on the SAME reference entry
    const matchedEntry = refEntries.some(
      (entry) => entry.norm.includes(surNorm) && entry.raw.includes(key.year)
    );
    if (!matchedEntry) {
      const range = findAnchoredSnippetRange(bodyPart, cite, { usedRanges });
      if (range) {
        usedRanges.push({ start: range.start, end: range.end });
        preIssues.push({
          category: 'citation',
          severity: 'high',
          originalSnippet: range.matchedText,
          reason: `Trích dẫn mồ côi (Orphan Citation): "${cite}" xuất hiện trong thân bài nhưng KHÔNG có mục tương ứng trong phần Tài liệu tham khảo (References).`,
          suggestion: `Bổ sung đầy đủ thông tin xuất bản của ${key.firstSurname} (${key.year}) vào danh mục References hoặc kiểm tra lại tên tác giả/năm xuất bản.`,
          matchStart: range.start,
          matchEnd: range.end,
        });
      }
    }
  }

  return preIssues.slice(0, 8);
}

function parseJsonFromAi(raw: string): unknown {
  const cleaned = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    try {
      return JSON.parse(repairJsonTrailingCommas(cleaned));
    } catch {
      const firstBrace = cleaned.indexOf('{');
      const lastBrace = cleaned.lastIndexOf('}');
      if (firstBrace !== -1 && lastBrace > firstBrace) {
        return JSON.parse(
          repairJsonTrailingCommas(cleaned.slice(firstBrace, lastBrace + 1))
        );
      }
      throw new Error('AI không trả về đúng định dạng JSON.');
    }
  }
}

export function PaperGraderReviserView({
  onToast,
}: PaperGraderReviserViewProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const rubricInputRef = useRef<HTMLInputElement | null>(null);
  const paperCanvasRef = useRef<HTMLDivElement | null>(null);

  const [auditMode, setAuditMode] = useState<AuditMode>('full_panel');
  const [revisionScopeNotes, setRevisionScopeNotes] = useState('');

  const [fileName, setFileName] = useState('');
  const [originalText, setOriginalText] = useState('');
  const [parsedDocx, setParsedDocx] = useState<ParsedWordDocument | null>(null);
  const [docxSpans, setDocxSpans] = useState<DocxParagraphSpan[]>([]);

  const [rubricText, setRubricText] = useState('');
  const [rubricFileNames, setRubricFileNames] = useState<string[]>([]);
  const [rubricImages, setRubricImages] = useState<
    Array<{ name: string; dataUrl: string; mimeType: string }>
  >([]);
  const [citationStyle, setCitationStyle] = useState<CitationStyle>('APA');
  const [writingLanguage, setWritingLanguage] = useState<'English' | 'Vietnamese'>('English');

  const [grading, setGrading] = useState(false);
  const [gradingProgressLabel, setGradingProgressLabel] = useState('');
  const [revisingId, setRevisingId] = useState<string | null>(null);
  const [revisingAll, setRevisingAll] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const [report, setReport] = useState<GradeReport | null>(null);
  const [manualIssues, setManualIssues] = useState<GradedIssue[]>([]);
  const [appliedChanges, setAppliedChanges] = useState<Record<string, AppliedChange>>({});
  const [selectedBatchIds, setSelectedBatchIds] = useState<Record<string, boolean>>({});
  const [selectedIssueId, setSelectedIssueId] = useState<string | null>(null);
  const [categoryFilter, setCategoryFilter] = useState<IssueCategory | 'all'>('all');
  const [activeViewTab, setActiveViewTab] = useState<ViewTab>('highlight');
  const [compareMode, setCompareMode] = useState<'cards' | 'full_diff'>('cards');
  const [isEditingSource, setIsEditingSource] = useState(true);

  // Manual inline adjustment of an applied patch
  const [editingChangeId, setEditingChangeId] = useState<string | null>(null);
  const [editingChangeDraft, setEditingChangeDraft] = useState('');

  // Mouse-highlighted surgical edit on untouched text
  const [manualSelection, setManualSelection] = useState<{
    origStart: number;
    origEnd: number;
    text: string;
  } | null>(null);
  const [manualInstruction, setManualInstruction] = useState('');
  const [revisingSelection, setRevisingSelection] = useState(false);

  // Deterministic immutable-baseline reconstruction: EVERY character outside appliedChanges is 100% untouched
  const surgicalResult = useMemo(
    () => applySurgicalPatches(originalText, Object.values(appliedChanges)),
    [originalText, appliedChanges]
  );
  const activeText = surgicalResult.text;
  const appliedRanges = surgicalResult.appliedRanges;
  const preservationStats = surgicalResult.stats;

  const totalWords = useMemo(() => countWords(originalText), [originalText]);
  const revisedCount = Object.keys(appliedChanges).length;

  const allIssues = useMemo(() => {
    const merged = [...(report?.issues || []), ...manualIssues];
    return merged.sort((a, b) => a.matchStart - b.matchStart);
  }, [report, manualIssues]);

  const filteredIssues = useMemo(() => {
    if (categoryFilter === 'all') return allIssues;
    return allIssues.filter((i) => i.category === categoryFilter);
  }, [allIssues, categoryFilter]);

  const selectedPendingIssues = useMemo(
    () =>
      allIssues.filter(
        (iss) => !appliedChanges[iss.id] && (selectedBatchIds[iss.id] ?? true)
      ),
    [allIssues, appliedChanges, selectedBatchIds]
  );

  const handleUploadFile = async (file: File | null) => {
    if (!file) return;
    setErrorMsg('');
    try {
      const isDocx = /\.docx$/i.test(file.name);
      let nextText = '';
      let nextDocx: ParsedWordDocument | null = null;
      let nextSpans: DocxParagraphSpan[] = [];

      if (isDocx) {
        const parsed = await parseDocxFile(file);
        const built = buildDocxTextAndParagraphSpans(parsed);
        if (built.fullText.trim()) {
          nextText = built.fullText;
          nextDocx = parsed;
          nextSpans = built.spans;
        }
      } else {
        const extracted = await extractTextFromSkillFile(file);
        nextText = extracted.trim();
      }

      if (!nextText) {
        onToast('Không trích xuất được nội dung từ file này.');
        return;
      }

      setFileName(file.name);
      setOriginalText(nextText);
      setParsedDocx(nextDocx);
      setDocxSpans(nextSpans);
      setReport(null);
      setManualIssues([]);
      setAppliedChanges({});
      setSelectedBatchIds({});
      setSelectedIssueId(null);
      setManualSelection(null);
      setEditingChangeId(null);
      setCategoryFilter('all');
      setIsEditingSource(false);
      setActiveViewTab('highlight');
      onToast(
        nextDocx
          ? `Đã nạp "${file.name}" (${countWords(nextText).toLocaleString('vi-VN')} từ · Giữ nguyên 100% cấu trúc .docx gốc khi xuất).`
          : `Đã nạp "${file.name}" (${countWords(nextText).toLocaleString('vi-VN')} từ).`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Không thể đọc file.';
      setErrorMsg(msg);
      onToast(msg);
    }
  };

  const handleUploadRubricFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setErrorMsg('');
    const addedDocs: string[] = [];
    const addedImgs: Array<{ name: string; dataUrl: string; mimeType: string }> = [];
    const extractedParts: string[] = [];

    for (const file of Array.from(files)) {
      const isImage =
        file.type.startsWith('image/') ||
        /\.(png|jpe?g|webp|gif)$/i.test(file.name);
      if (isImage) {
        try {
          const dataUrl = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result || ''));
            reader.onerror = () => reject(new Error(`Không thể đọc ảnh ${file.name}`));
            reader.readAsDataURL(file);
          });
          if (dataUrl) {
            addedImgs.push({
              name: file.name,
              dataUrl,
              mimeType: file.type || 'image/png',
            });
          }
        } catch (err) {
          onToast(
            err instanceof Error ? err.message : `Không thể đọc ảnh "${file.name}".`
          );
        }
      } else {
        try {
          const extracted = (await extractTextFromSkillFile(file)).trim();
          if (extracted) {
            extractedParts.push(`[${file.name}]\n${extracted}`);
            addedDocs.push(file.name);
          }
        } catch (err) {
          onToast(
            err instanceof Error
              ? err.message
              : `Không thể đọc file rubric "${file.name}".`
          );
        }
      }
    }

    let droppedImgCount = 0;
    if (addedImgs.length > 0) {
      const remainingSlots = Math.max(0, 4 - rubricImages.length);
      const acceptedImgs = addedImgs.slice(0, remainingSlots);
      droppedImgCount = addedImgs.length - acceptedImgs.length;
      if (acceptedImgs.length > 0) {
        setRubricImages((prev) => [...prev, ...acceptedImgs].slice(0, 4));
      }
    }
    if (extractedParts.length > 0) {
      setRubricText((prev) =>
        prev.trim()
          ? `${prev.trim()}\n\n${extractedParts.join('\n\n')}`
          : extractedParts.join('\n\n')
      );
      setRubricFileNames((prev) => [...prev, ...addedDocs]);
    }
    if (droppedImgCount > 0) {
      onToast(`Chỉ hỗ trợ tối đa 4 ảnh Rubric (đã bỏ qua ${droppedImgCount} ảnh vượt giới hạn).`);
    } else if (addedImgs.length > 0 || addedDocs.length > 0) {
      onToast(
        `Đã nạp rubric: ${addedDocs.length} tài liệu, ${addedImgs.length} ảnh.`
      );
    }
  };

  const handleGradeAndHighlight = async () => {
    const trimmed = originalText.trim();
    if (trimmed.length < 60) {
      onToast('Vui lòng dán hoặc tải lên bài viết (tối thiểu 60 ký tự) để quét.');
      return;
    }

    const isTargetedMode = auditMode === 'targeted_revision';
    if (isTargetedMode && revisionScopeNotes.trim().length < 5) {
      onToast(
        'Hãy nhập yêu cầu sửa cụ thể (hoặc bôi đen trực tiếp trên bài để sửa cục bộ đúng đoạn cần sửa).'
      );
      return;
    }

    const settings = loadAiChatbotSettings();
    const { profile } = resolveEffectiveWriterConfig(settings);
    if (!profile.apiKey.trim()) {
      const serverStatus = await syncServerAiKeysStatus();
      if (!serverStatus[profile.provider]) {
        setErrorMsg('Chưa cấu hình API Key trong tab AI Writer Studio → Cài đặt API.');
        onToast('Chưa cấu hình API Key cho AI.');
        return;
      }
    }

    // Keep baseline offsets 100% aligned with `originalText` WITHOUT wiping parsedDocx on whitespace
    const scanText = originalText;

    setGrading(true);
    setGradingProgressLabel(
      isTargetedMode
        ? 'Đang khoanh vùng chính xác các vị trí khớp yêu cầu sửa...'
        : 'Đang quét trích dẫn & chuẩn bị Hội đồng chấm...'
    );
    setErrorMsg('');
    setReport(null);
    setManualIssues([]);
    setAppliedChanges({});
    setSelectedBatchIds({});
    setManualSelection(null);
    setEditingChangeId(null);
    setCategoryFilter('all');
    setIsEditingSource(false);
    setActiveViewTab('highlight');

    const styleLabel =
      citationStyle === 'Other'
        ? 'Other (Follow Assignment Brief / Internal Consistency)'
        : citationStyle === 'APA'
        ? 'APA 7th Edition'
        : citationStyle;

    try {
      // 1. Deterministic Citation Pre-Audit (in targeted mode, ONLY run if user explicitly asked about citations)
      const wantsCitationCheck =
        !isTargetedMode ||
        /citation|trích dẫn|reference|tài liệu tham khảo|apa|harvard|ieee|mla|chicago|doi|nguồn/i.test(
          revisionScopeNotes
        );
      const deterministicIssues = wantsCitationCheck
        ? runDeterministicCitationPreScan(scanText, citationStyle)
        : [];
      const usedRanges: Array<{ start: number; end: number }> = deterministicIssues.map(
        (d) => ({ start: d.matchStart, end: d.matchEnd })
      );

      // 2. Multi-Chunk Deep Scan across the ENTIRE paper (zero 18k truncation!)
      const chunks = splitPaperIntoAuditChunks(scanText, 11500);
      const collectedAiIssues: Array<Omit<GradedIssue, 'id'>> = [];
      let primaryReportMeta: Partial<GradeReport> | null = null;
      const chunkScores: number[] = [];
      const chunkSummaries: string[] = [];
      const criteriaAccumulator = new Map<
        string,
        { name: string; scoreSum: number; maxScore: number; count: number; comments: string[] }
      >();

      for (let cIdx = 0; cIdx < chunks.length; cIdx++) {
        const chunk = chunks[cIdx];
        setGradingProgressLabel(
          isTargetedMode
            ? chunks.length > 1
              ? `Đang dò đúng chỗ cần sửa theo yêu cầu (Phần ${cIdx + 1}/${chunks.length})...`
              : 'Đang khoanh vùng đúng các chỗ cần sửa (giữ nguyên phần còn lại)...'
            : chunks.length > 1
            ? `Hội đồng đang chấm & soi lỗi từng câu (Phần ${cIdx + 1}/${chunks.length})...`
            : 'Hội đồng Đại học · Thạc sĩ · Tiến sĩ đang chấm & soi từng câu chữ...'
        );

        const userPrompt = `Citation Style: ${styleLabel}
Writing Language: ${writingLanguage}
${
  isTargetedMode
    ? `USER'S STRICT REVISION SCOPE (ONLY flag spans directly matching this request — ignore everything else):\n${revisionScopeNotes.trim()}\n\n`
    : ''
}${
  chunks.length > 1
    ? `Document Segment: Part ${cIdx + 1} of ${chunks.length} (Total paper length: ${totalWords} words).\n`
    : ''
}${rubricText.trim() ? `Rubric / Assignment Prompt:\n${rubricText.trim().slice(0, 12000)}\n\n` : ''}${
          rubricImages.length > 0
            ? `Attached Rubric Images (${rubricImages.length}): Read every criterion/band/weight shown in the attached rubric image(s).\n\n`
            : ''
        }=== SUBMITTED PAPER ${chunks.length > 1 ? `(PART ${cIdx + 1}/${chunks.length})` : ''} ===
${chunk.text}`;

        const raw = await callAiChatbot({
          profile,
          systemPrompt: isTargetedMode
            ? TARGETED_REVISION_SCAN_PROMPT
            : GRADER_SYSTEM_PROMPT,
          userPrompt,
          images:
            rubricImages.length > 0
              ? rubricImages.map((img, i) => ({
                  dataUrl: img.dataUrl,
                  mimeType: img.mimeType,
                  label: `Rubric ${i + 1}: ${img.name}`,
                }))
              : undefined,
          enableWebSearch: false,
          maxOutputTokens: 4800,
          reasoningEffort: 'medium',
        });

        const parsed = parseJsonFromAi(raw) as Partial<GradeReport> & {
          issues?: Array<{
            category?: string;
            severity?: string;
            originalSnippet?: string;
            contextSentence?: string;
            reason?: string;
            suggestion?: string;
          }>;
        };

        if (typeof parsed.overallScore === 'number' && Number.isFinite(parsed.overallScore)) {
          chunkScores.push(Math.max(0, Math.min(100, parsed.overallScore)));
        }
        if (parsed.summary && String(parsed.summary).trim()) {
          chunkSummaries.push(String(parsed.summary).trim());
        }
        if (Array.isArray(parsed.criteria)) {
          for (const c of parsed.criteria) {
            const cName = String(c?.name || 'Tiêu chí học thuật').trim();
            const cKey = cName.toLowerCase();
            const existing = criteriaAccumulator.get(cKey) || {
              name: cName,
              scoreSum: 0,
              maxScore: Number(c?.maxScore ?? 25),
              count: 0,
              comments: [],
            };
            existing.scoreSum += Number(c?.score ?? 0);
            existing.count += 1;
            const cmt = String(c?.comment || '').trim();
            if (cmt && !existing.comments.includes(cmt)) {
              existing.comments.push(cmt);
            }
            criteriaAccumulator.set(cKey, existing);
          }
        }
        if (!primaryReportMeta) {
          primaryReportMeta = parsed;
        }

        const rawIssues = Array.isArray(parsed.issues) ? parsed.issues : [];
        for (const item of rawIssues) {
          const snippet = String(item?.originalSnippet || '').trim();
          const ctxSent = item?.contextSentence ? String(item.contextSentence).trim() : undefined;
          // Search inside this chunk first so identical short phrases in later sections don't collide
          const localUsed = usedRanges
            .filter((r) => r.end > chunk.startOffset && r.start < chunk.startOffset + chunk.text.length)
            .map((r) => ({
              start: Math.max(0, r.start - chunk.startOffset),
              end: Math.min(chunk.text.length, r.end - chunk.startOffset),
            }));

          const localMatch = findAnchoredSnippetRange(chunk.text, snippet, {
            contextSentence: ctxSent,
            usedRanges: localUsed,
          });
          const absMatch = localMatch
            ? {
                start: chunk.startOffset + localMatch.start,
                end: chunk.startOffset + localMatch.end,
                matchedText: localMatch.matchedText,
              }
            : findAnchoredSnippetRange(scanText, snippet, {
                contextSentence: ctxSent,
                anchorStart: chunk.startOffset,
                usedRanges,
              });

          if (!absMatch) continue;
          usedRanges.push({ start: absMatch.start, end: absMatch.end });

          const rawCat = String(item?.category || '').toLowerCase() as IssueCategory;
          const cat: IssueCategory = VALID_CATEGORIES.has(rawCat)
            ? rawCat
            : rawCat === ('structure' as string)
            ? 'presentation'
            : 'academic_tone';
          const rawSev = String(item?.severity || '').toLowerCase() as IssueSeverity;
          const sev: IssueSeverity = VALID_SEVERITIES.has(rawSev) ? rawSev : 'medium';

          collectedAiIssues.push({
            category: cat,
            severity: sev,
            originalSnippet: absMatch.matchedText,
            contextSentence: ctxSent,
            reason: String(item?.reason || 'Cần chỉnh sửa theo yêu cầu học thuật.'),
            suggestion: String(item?.suggestion || 'Chỉnh sửa cục bộ đúng trọng tâm, giữ nguyên ngữ cảnh xung quanh.'),
            matchStart: absMatch.start,
            matchEnd: absMatch.end,
          });
        }
      }

      const combinedIssues: GradedIssue[] = [
        ...deterministicIssues,
        ...collectedAiIssues,
      ]
        .sort((a, b) => a.matchStart - b.matchStart)
        .map((iss, idx) => ({
          ...iss,
          id: `iss_${idx + 1}`,
        }));

      const avgScore =
        chunkScores.length > 0
          ? Math.round(chunkScores.reduce((a, b) => a + b, 0) / chunkScores.length)
          : isTargetedMode
          ? 80
          : 72;

      const criteria: GradedCriterion[] =
        criteriaAccumulator.size > 0
          ? Array.from(criteriaAccumulator.values()).map((c) => ({
              name: c.name,
              score: Math.round((c.scoreSum / Math.max(1, c.count)) * 10) / 10,
              maxScore: c.maxScore,
              comment: c.comments.slice(0, 2).join(' '),
            }))
          : [];

      const rawVerdict = primaryReportMeta?.panelVerdict;
      const panelVerdict: PanelVerdict = {
        lecturerView: String(
          rawVerdict?.lecturerView ||
            (isTargetedMode
              ? 'Đã khoanh vùng đúng các vị trí khớp yêu cầu chỉnh sửa.'
              : 'Đã rà soát độ bám đề, bố cục trình bày và quy chuẩn trích dẫn.')
        ),
        mastersView: String(
          rawVerdict?.mastersView ||
            (isTargetedMode
              ? 'Toàn bộ các đoạn không liên quan được khóa nguyên trạng.'
              : 'Đã đánh giá chiều sâu tổng quan lý thuyết và lập luận phản biện.')
        ),
        phdReviewerView: String(
          rawVerdict?.phdReviewerView ||
            (isTargetedMode
              ? 'Các bản vá cục bộ sẽ khớp mượt ngữ pháp với ngữ cảnh liền kề.'
              : 'Đã kiểm định độ chặt chẽ phương pháp luận, tính nhất quán logic và độ tin cậy nguồn.')
        ),
      };

      const mergedSummary =
        chunkSummaries.length > 1
          ? Array.from(new Set(chunkSummaries)).slice(0, 2).join(' ')
          : chunkSummaries[0] ||
            (isTargetedMode
              ? `Đã tìm thấy ${combinedIssues.length} vị trí đúng theo yêu cầu sửa; toàn bộ các phần khác được giữ nguyên 100%.`
              : 'Hội đồng đã hoàn tất chấm điểm và đánh dấu chi tiết từng câu chữ cần chỉnh sửa.');

      const finalReport: GradeReport & { auditMode?: AuditMode } = {
        overallScore: avgScore,
        gradeLabel: String(
          primaryReportMeta?.gradeLabel ||
            (isTargetedMode ? 'Chế độ Sửa cục bộ' : 'Đã thẩm định')
        ),
        panelVerdict,
        summary: mergedSummary,
        criteria,
        issues: combinedIssues,
        auditMode,
      };

      const initialChecks: Record<string, boolean> = {};
      for (const iss of combinedIssues) {
        initialChecks[iss.id] = true;
      }

      setReport(finalReport);
      setSelectedBatchIds(initialChecks);
      if (combinedIssues.length > 0) {
        setSelectedIssueId(combinedIssues[0].id);
      }
      onToast(
        isTargetedMode
          ? `Đã khoanh vùng ${combinedIssues.length} vị trí đúng yêu cầu sửa (các phần khác giữ nguyên 100%).`
          : `Hội đồng đã chấm (${finalReport.overallScore}/100) và tô ${combinedIssues.length} vị trí lỗi trên toàn bài.`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Lỗi khi quét bài bằng AI.';
      setErrorMsg(msg);
      onToast(msg);
    } finally {
      setGrading(false);
      setGradingProgressLabel('');
    }
  };

  /**
   * Surgically revises ONLY `[issue.matchStart, issue.matchEnd]` anchored on immutable `originalText`.
   * Guarantees zero offset drift, blocks overlapping mutations, strips context bleed, and guards against over-expansion.
   */
  const reviseSingleIssue = async (
    issue: GradedIssue,
    existingChanges: Record<string, AppliedChange>
  ): Promise<AppliedChange> => {
    const settings = loadAiChatbotSettings();
    const { profile } = resolveEffectiveWriterConfig(settings);
    if (!profile.apiKey.trim()) {
      const serverStatus = await syncServerAiKeysStatus();
      if (!serverStatus[profile.provider]) {
        throw new Error('Chưa cấu hình API Key trong tab AI Writer Studio.');
      }
    }

    const origStart = issue.matchStart;
    const origEnd = issue.matchEnd;
    if (
      !Number.isFinite(origStart) ||
      !Number.isFinite(origEnd) ||
      origStart < 0 ||
      origEnd <= origStart ||
      origEnd > originalText.length
    ) {
      throw new Error('Không xác định được vị trí gốc hợp lệ để thay thế cục bộ.');
    }

    const otherChanges = Object.values(existingChanges).filter(
      (c) => c.issueId !== issue.id
    );
    if (hasRangeOverlap(origStart, origEnd, otherChanges)) {
      throw new Error(
        'Vị trí này đang giao với một đoạn đã sửa khác. Hãy hoàn tác đoạn đó trước nếu muốn sửa lại.'
      );
    }

    const origSnippet = originalText.slice(origStart, origEnd);
    const textBefore = originalText.slice(Math.max(0, origStart - 420), origStart);
    const textAfter = originalText.slice(
      origEnd,
      Math.min(originalText.length, origEnd + 420)
    );

    const systemPrompt = buildTargetedRevisionSystemPrompt(
      citationStyle,
      writingLanguage
    );

    const userPrompt = `Issue Category: ${CATEGORY_LABELS[issue.category]}
Severity: ${SEVERITY_LABELS[issue.severity]}
Reason to Fix: ${issue.reason}
Revision Instruction: ${issue.suggestion}

=== SURROUNDING CONTEXT (READ-ONLY — NEVER REPEAT TEXT OUTSIDE <<<REVISE_START>>>...<<<REVISE_END>>>) ===
${textBefore}<<<REVISE_START>>>${origSnippet}<<<REVISE_END>>>${textAfter}

=== TARGET SNIPPET INSIDE <<<REVISE_START>>>...<<<REVISE_END>>> ===
${origSnippet}`;

    const rawRevised = await callAiChatbot({
      profile,
      systemPrompt,
      userPrompt,
      enableWebSearch: false,
      maxOutputTokens: Math.min(1400, Math.max(450, Math.round(origSnippet.length * 2.5))),
      reasoningEffort: 'low',
    });

    const sanitized = sanitizeSurgicalReplacement(
      rawRevised,
      origSnippet,
      textBefore,
      textAfter
    );
    if (sanitized.rejectedReason || !sanitized.text) {
      throw new Error(
        sanitized.rejectedReason || 'AI không trả về bản sửa cục bộ hợp lệ.'
      );
    }

    return {
      id: issue.id,
      issueId: issue.id,
      origStart,
      origEnd,
      category: issue.category,
      reason: issue.reason,
      before: origSnippet,
      after: sanitized.text,
      isManual: issue.isManual,
    };
  };

  const handleReviseOne = async (issue: GradedIssue) => {
    if (revisingId || revisingAll || revisingSelection) return;
    setRevisingId(issue.id);
    setErrorMsg('');
    try {
      const change = await reviseSingleIssue(issue, appliedChanges);
      setAppliedChanges((prev) => ({
        ...prev,
        [issue.id]: change,
      }));
      onToast('Đã vá cục bộ đúng chỗ đã tô — các phần còn lại giữ nguyên 100%.');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Lỗi khi sửa đoạn bằng AI.';
      setErrorMsg(msg);
      onToast(msg);
    } finally {
      setRevisingId(null);
    }
  };

  const handleReviseAll = async () => {
    if (revisingAll || revisingId || revisingSelection) return;
    if (selectedPendingIssues.length === 0) {
      if (revisedCount > 0) {
        setActiveViewTab('compare');
      } else {
        onToast('Hãy tích chọn ít nhất 1 lỗi cần sửa.');
      }
      return;
    }

    setRevisingAll(true);
    setErrorMsg('');
    const workingChanges: Record<string, AppliedChange> = { ...appliedChanges };
    let fixedCount = 0;
    let skippedOverlapCount = 0;
    let failedCount = 0;
    let lastError = '';

    try {
      for (const issue of selectedPendingIssues) {
        if (
          hasRangeOverlap(
            issue.matchStart,
            issue.matchEnd,
            Object.values(workingChanges)
          )
        ) {
          skippedOverlapCount += 1;
          continue;
        }
        setRevisingId(issue.id);
        try {
          const change = await reviseSingleIssue(issue, workingChanges);
          workingChanges[issue.id] = change;
          fixedCount += 1;
          setAppliedChanges({ ...workingChanges });
        } catch (singleErr) {
          failedCount += 1;
          lastError =
            singleErr instanceof Error ? singleErr.message : 'Lỗi sửa cục bộ';
        }
      }
      if (fixedCount > 0) {
        setActiveViewTab('compare');
        const notes: string[] = [];
        if (skippedOverlapCount > 0) {
          notes.push(`bỏ qua ${skippedOverlapCount} vùng trùng`);
        }
        if (failedCount > 0) {
          notes.push(`${failedCount} lỗi tạm thời chưa sửa được`);
        }
        onToast(
          `Đã sửa cục bộ ${fixedCount} vị trí đã chọn${
            notes.length > 0 ? ` (${notes.join(', ')})` : ''
          } — toàn bộ phần còn lại giữ nguyên 100%!`
        );
      } else if (failedCount > 0) {
        setErrorMsg(lastError || 'Không thể sửa các lỗi đã chọn.');
        onToast(lastError || 'Lỗi khi sửa hàng loạt.');
      }
    } finally {
      setRevisingId(null);
      setRevisingAll(false);
    }
  };

  const handleUndoChange = (issueId: string) => {
    const existing = appliedChanges[issueId];
    if (!existing) return;
    setAppliedChanges((prev) => {
      const next = { ...prev };
      delete next[issueId];
      return next;
    });
    if (existing.isManual) {
      setManualIssues((prev) => prev.filter((m) => m.id !== issueId));
    }
    if (editingChangeId === issueId) {
      setEditingChangeId(null);
      setEditingChangeDraft('');
    }
    onToast('Đã hoàn tác đúng vị trí này về nguyên văn ban đầu.');
  };

  const handleStartEditChange = (chg: AppliedChange) => {
    setEditingChangeId(chg.issueId);
    setEditingChangeDraft(chg.after);
  };

  const handleSaveManualEdit = (issueId: string) => {
    const trimmed = editingChangeDraft.trim();
    if (!trimmed) {
      onToast('Nội dung thay thế không được để trống.');
      return;
    }
    setAppliedChanges((prev) => {
      const target = prev[issueId];
      if (!target) return prev;
      const boundarySource = target.before || target.after;
      const leadSpace = /^\s+/.exec(boundarySource)?.[0] || '';
      const trailSpace = /\s+$/.exec(boundarySource)?.[0] || '';
      return {
        ...prev,
        [issueId]: {
          ...target,
          after: `${leadSpace}${trimmed}${trailSpace}`,
        },
      };
    });
    setEditingChangeId(null);
    setEditingChangeDraft('');
    onToast('Đã lưu bản chỉnh tay cục bộ cho vị trí này.');
  };

  const handleDocumentMouseUp = () => {
    if (isEditingSource || activeViewTab !== 'highlight' || !paperCanvasRef.current) {
      return;
    }
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
      return;
    }
    const range = sel.getRangeAt(0);
    if (!paperCanvasRef.current.contains(range.commonAncestorContainer)) {
      return;
    }

    const findSegEl = (node: Node | null): HTMLElement | null => {
      const el =
        node?.nodeType === Node.ELEMENT_NODE
          ? (node as HTMLElement)
          : node?.parentElement || null;
      return el?.closest<HTMLElement>('[data-seg-out-start]') || null;
    };

    const startEl = findSegEl(range.startContainer);
    const endEl = findSegEl(range.endContainer);
    if (!startEl || !endEl) return;
    if (
      !startEl.contains(range.startContainer) ||
      !endEl.contains(range.endContainer)
    ) {
      return;
    }

    const startBase = Number(startEl.dataset.segOutStart);
    const endBase = Number(endEl.dataset.segOutStart);
    if (!Number.isFinite(startBase) || !Number.isFinite(endBase)) return;

    const computeSegCharOffset = (
      segEl: HTMLElement,
      container: Node,
      offset: number
    ): number => {
      const preRange = document.createRange();
      preRange.setStart(segEl, 0);
      preRange.setEnd(container, offset);
      return preRange.toString().length;
    };

    const selOutStart =
      startBase +
      computeSegCharOffset(startEl, range.startContainer, range.startOffset);
    const selOutEnd =
      endBase +
      computeSegCharOffset(endEl, range.endContainer, range.endOffset);
    if (selOutEnd - selOutStart < 3) return;

    const mapped = mapOutputRangeToOriginal(selOutStart, selOutEnd, appliedRanges);
    if (!mapped) {
      setManualSelection(null);
      onToast(
        'Đoạn vừa bôi đen giao với vùng đã sửa. Hãy hoàn tác vùng đó trước hoặc chọn đoạn chưa sửa.'
      );
      return;
    }

    const slice = originalText.slice(mapped.origStart, mapped.origEnd);
    if (!slice.trim()) return;

    // Trim leading/trailing whitespace inside the highlighted bounds so replacement boundaries stay crisp
    const leadWs = /^\s+/.exec(slice)?.[0].length || 0;
    const trailWs = /\s+$/.exec(slice)?.[0].length || 0;
    const tightStart = mapped.origStart + leadWs;
    const tightEnd = mapped.origEnd - trailWs;
    if (tightEnd - tightStart < 2) return;

    setManualSelection({
      origStart: tightStart,
      origEnd: tightEnd,
      text: originalText.slice(tightStart, tightEnd),
    });
  };

  const handleReviseManualSelection = async () => {
    if (!manualSelection || revisingSelection || revisingId || revisingAll) return;
    const instruction = manualInstruction.trim();
    if (instruction.length < 3) {
      onToast('Vui lòng nhập yêu cầu sửa ngắn gọn cho đoạn vừa bôi đen.');
      return;
    }

    setRevisingSelection(true);
    setErrorMsg('');
    try {
      const newIssueId = `manual_${Date.now()}`;
      const manualIssue: GradedIssue = {
        id: newIssueId,
        category: 'academic_tone',
        severity: 'medium',
        originalSnippet: manualSelection.text,
        reason: `Sửa cục bộ theo yêu cầu trực tiếp: ${instruction}`,
        suggestion: instruction,
        matchStart: manualSelection.origStart,
        matchEnd: manualSelection.origEnd,
        isManual: true,
      };

      const change = await reviseSingleIssue(manualIssue, appliedChanges);
      setManualIssues((prev) => [...prev, manualIssue]);
      setAppliedChanges((prev) => ({
        ...prev,
        [newIssueId]: change,
      }));
      setSelectedIssueId(newIssueId);
      setManualSelection(null);
      setManualInstruction('');
      window.getSelection()?.removeAllRanges();
      onToast(
        'Đã sửa cục bộ đúng đoạn vừa bôi đen — toàn bộ các đoạn khác giữ nguyên 100%!'
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Lỗi khi sửa đoạn bôi đen.';
      setErrorMsg(msg);
      onToast(msg);
    } finally {
      setRevisingSelection(false);
    }
  };

  const handleSelectIssue = (issueId: string) => {
    setSelectedIssueId(issueId);
    if (activeViewTab !== 'highlight') {
      setActiveViewTab('highlight');
    }
    window.requestAnimationFrame(() => {
      const el = document.querySelector<HTMLElement>(
        `[data-grader-mark-id="${issueId}"]`
      );
      el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
  };

  const handleDownloadRevisedDocx = async () => {
    if (!activeText.trim()) return;
    try {
      const baseName = fileName
        ? fileName.replace(/\.[^.]+$/, '') + '_Revised'
        : 'Revised_Paper';

      if (parsedDocx && docxSpans.length > 0) {
        const { updatedParagraphs, touchedCount, skippedProtectedCount } =
          buildDocxParagraphPatchMap(
            originalText,
            docxSpans,
            Object.values(appliedChanges)
          );
        const blob = await exportPatchedDocx(parsedDocx, updatedParagraphs);
        const outName = `${baseName}.docx`;
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = outName;
        a.click();
        URL.revokeObjectURL(url);
        onToast(
          `Đã xuất "${outName}" — chỉ vá ${touchedCount}/${docxSpans.length} đoạn thay đổi, giữ nguyên 100% định dạng Word gốc${
            skippedProtectedCount > 0
              ? ` (bảo vệ ${skippedProtectedCount} vùng bảng/công thức)`
              : ''
          }.`
        );
        return;
      }

      const doc = await createWordDocumentFromText(baseName, activeText);
      const blob = new Blob([doc.rawBuffer], {
        type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = doc.fileName;
      a.click();
      URL.revokeObjectURL(url);
      onToast(`Đã tải xuống "${doc.fileName}".`);
    } catch {
      onToast('Không thể xuất file .docx.');
    }
  };

  const fullWordDiff = useMemo(() => {
    if (revisedCount === 0) return [];
    return computeWordDiff(originalText, activeText);
  }, [revisedCount, originalText, activeText]);

  // Render highlighted spans inside the paper canvas using EXACT deterministic offsets (zero indexOf drift!)
  const highlightedSegments = useMemo(() => {
    if (!activeText) {
      return [] as Array<{
        text: string;
        outStart: number;
        outEnd: number;
        issue: GradedIssue | null;
        change: AppliedChange | null;
      }>;
    }

    if (allIssues.length === 0) {
      return [
        {
          text: activeText,
          outStart: 0,
          outEnd: activeText.length,
          issue: null as GradedIssue | null,
          change: null as AppliedChange | null,
        },
      ];
    }

    const appliedRangeById = new Map(appliedRanges.map((r) => [r.id, r]));

    type SpanMatch = {
      start: number;
      end: number;
      issue: GradedIssue;
      change: AppliedChange | null;
    };

    const spans: SpanMatch[] = [];
    for (const iss of filteredIssues) {
      const change = appliedChanges[iss.id] || null;
      if (change) {
        const ar = appliedRangeById.get(iss.id);
        if (ar) {
          spans.push({
            start: ar.outStart,
            end: ar.outEnd,
            issue: iss,
            change,
          });
        }
      } else {
        const mapped = mapOriginalRangeToOutput(
          iss.matchStart,
          iss.matchEnd,
          appliedRanges
        );
        if (mapped && mapped.end <= activeText.length) {
          spans.push({
            start: mapped.start,
            end: mapped.end,
            issue: iss,
            change: null,
          });
        }
      }
    }

    spans.sort((a, b) => a.start - b.start || a.end - b.end);

    const out: Array<{
      text: string;
      outStart: number;
      outEnd: number;
      issue: GradedIssue | null;
      change: AppliedChange | null;
    }> = [];
    let cursor = 0;
    for (const sp of spans) {
      if (sp.start < cursor) continue;
      if (sp.start > cursor) {
        out.push({
          text: activeText.slice(cursor, sp.start),
          outStart: cursor,
          outEnd: sp.start,
          issue: null,
          change: null,
        });
      }
      out.push({
        text: activeText.slice(sp.start, sp.end),
        outStart: sp.start,
        outEnd: sp.end,
        issue: sp.issue,
        change: sp.change,
      });
      cursor = sp.end;
    }
    if (cursor < activeText.length) {
      out.push({
        text: activeText.slice(cursor),
        outStart: cursor,
        outEnd: activeText.length,
        issue: null,
        change: null,
      });
    }
    return out;
  }, [activeText, allIssues.length, filteredIssues, appliedChanges, appliedRanges]);

  return (
    <div className="space-y-4">
      {/* Top Toolbar */}
      <div className="bg-white border border-zinc-200 rounded-2xl p-4 shadow-sm space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-[#0B2559] flex items-center gap-2">
              <ClipboardCheck className="w-5 h-5 text-[#12489B]" />
              <span>Hội đồng Chấm điểm, Soi lỗi Từng câu chữ &amp; Sửa bài Cục bộ (AI)</span>
            </h2>
            <p className="text-xs text-zinc-500 mt-0.5">
              Cơ chế vá cục bộ (Surgical Patch): chỉ thay đúng từ/câu được chọn, giữ nguyên 100% các đoạn còn lại và bảo toàn định dạng Word gốc (.docx).
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept=".docx,.pdf,.txt,.md"
              className="hidden"
              onChange={(e) => {
                void handleUploadFile(e.target.files?.[0] || null);
                e.currentTarget.value = '';
              }}
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="btn-press px-3 py-1.5 text-xs font-semibold rounded-lg border border-zinc-200 bg-white hover:bg-zinc-50 text-slate-700 inline-flex items-center gap-1.5"
            >
              <Upload className="w-3.5 h-3.5 text-[#12489B]" />
              <span>Tải bài (.docx / .pdf)</span>
            </button>

            <button
              type="button"
              onClick={() => setIsEditingSource((v) => !v)}
              className="btn-press px-3 py-1.5 text-xs font-medium rounded-lg border border-zinc-200 bg-white hover:bg-zinc-50 text-slate-700 inline-flex items-center gap-1.5"
            >
              <FileText className="w-3.5 h-3.5" />
              <span>{isEditingSource ? 'Xem bản tô lỗi' : 'Sửa / Dán bài gốc'}</span>
            </button>

            <button
              type="button"
              disabled={grading || originalText.trim().length < 60}
              onClick={() => void handleGradeAndHighlight()}
              className="btn-press px-3.5 py-1.5 text-xs font-bold rounded-lg bg-[#12489B] hover:bg-[#0B2559] text-white disabled:opacity-40 inline-flex items-center gap-1.5 shadow-sm"
            >
              {grading ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : auditMode === 'targeted_revision' ? (
                <Crosshair className="w-3.5 h-3.5 text-amber-300" />
              ) : (
                <Highlighter className="w-3.5 h-3.5 text-amber-300" />
              )}
              <span>
                {grading
                  ? gradingProgressLabel || 'Đang xử lý...'
                  : auditMode === 'targeted_revision'
                  ? 'Khoanh vùng đúng chỗ cần sửa'
                  : 'Hội đồng Chấm & Tô lỗi'}
              </span>
            </button>
          </div>
        </div>

        {/* Mode Switcher: Full 3-Tier Audit vs Scope-Locked Surgical Revision */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-zinc-100">
          <div className="inline-flex items-center p-1 rounded-xl bg-zinc-100 border border-zinc-200/80 gap-1">
            <button
              type="button"
              onClick={() => setAuditMode('full_panel')}
              className={`btn-press px-3 py-1.5 text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 transition-colors ${
                auditMode === 'full_panel'
                  ? 'bg-white text-[#0B2559] shadow-xs border border-zinc-200/80'
                  : 'text-zinc-600 hover:text-slate-900'
              }`}
            >
              <Highlighter className="w-3.5 h-3.5 text-[#12489B]" />
              <span>Chấm &amp; Soi toàn bài (3 cấp)</span>
            </button>
            <button
              type="button"
              onClick={() => setAuditMode('targeted_revision')}
              className={`btn-press px-3 py-1.5 text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 transition-colors ${
                auditMode === 'targeted_revision'
                  ? 'bg-[#0B2559] text-white shadow-xs'
                  : 'text-zinc-600 hover:text-slate-900'
              }`}
            >
              <Crosshair className="w-3.5 h-3.5 text-emerald-400" />
              <span>Chế độ Sửa cục bộ (Chỉ sửa đúng yêu cầu)</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-[11px]">
            {parsedDocx && (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 font-semibold">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
                <span>Giữ nguyên định dạng Word gốc (.docx XML)</span>
              </span>
            )}
            {revisedCount > 0 && (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-blue-50 border border-blue-200 text-[#0B2559] font-semibold">
                <ShieldCheck className="w-3.5 h-3.5 text-[#12489B]" />
                <span>
                  Chỉ sửa {preservationStats.patchCount} vị trí · Giữ nguyên{' '}
                  {preservationStats.untouchedPercent}% văn bản gốc (
                  {preservationStats.untouchedParagraphs}/{preservationStats.totalParagraphs} đoạn không bị đụng tới)
                </span>
              </span>
            )}
          </div>
        </div>

        {/* Focused Scope Box for Targeted Revision Mode */}
        {auditMode === 'targeted_revision' && (
          <div className="p-3 rounded-xl bg-blue-50/50 border border-blue-200/80 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="text-xs font-bold text-[#0B2559] flex items-center gap-1.5">
                <Crosshair className="w-3.5 h-3.5 text-[#12489B]" />
                <span>Yêu cầu sửa cụ thể (AI CHỈ khoanh vùng &amp; sửa đúng nội dung dưới đây, bỏ qua mọi phần khác)</span>
              </label>
              <span className="text-[11px] text-zinc-500">
                Hoặc bôi đen trực tiếp bất kỳ câu nào trên bài để sửa ngay lập tức
              </span>
            </div>
            <textarea
              value={revisionScopeNotes}
              onChange={(e) => setRevisionScopeNotes(e.target.value)}
              rows={2}
              placeholder="Ví dụ: Chỉ sửa các lỗi trích dẫn APA ở phần Literature Review, chỉnh lại câu kết luận bớt khẳng định tuyệt đối, tuyệt đối giữ nguyên phần Methodology và số liệu bảng..."
              className="w-full px-3 py-2 text-xs leading-relaxed bg-white border border-blue-200 rounded-lg focus:outline-none focus:border-[#12489B]"
            />
          </div>
        )}

        {/* Settings Strip */}
        <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 pt-2 border-t border-zinc-100 items-start">
          <div className="md:col-span-6 space-y-1.5">
            <div className="flex items-center gap-1.5">
              <input
                ref={rubricInputRef}
                type="file"
                multiple
                accept=".png,.jpg,.jpeg,.webp,.docx,.pdf,.txt,.md"
                className="hidden"
                onChange={(e) => {
                  void handleUploadRubricFiles(e.target.files);
                  e.currentTarget.value = '';
                }}
              />
              <textarea
                rows={2}
                value={rubricText}
                onChange={(e) => setRubricText(e.target.value)}
                placeholder="Dán Rubric / Đề bài hoặc bấm 'Nạp Rubric' (Ảnh, Word, PDF)..."
                className="w-full px-3 py-1.5 text-xs border border-zinc-200 rounded-lg focus:outline-none focus:border-[#12489B] resize-y"
              />
              <button
                type="button"
                onClick={() => rubricInputRef.current?.click()}
                title="Tải Rubric từ Ảnh (.png/.jpg), Word (.docx) hoặc PDF (.pdf)"
                className="btn-press px-2.5 py-1.5 text-xs font-semibold rounded-lg border border-blue-200 bg-blue-50/70 hover:bg-blue-100/80 text-[#12489B] inline-flex items-center gap-1.5 shrink-0 whitespace-nowrap"
              >
                <ImageIcon className="w-3.5 h-3.5" />
                <span>Nạp Rubric (Ảnh/Word/PDF)</span>
              </button>
            </div>

            {(rubricImages.length > 0 || rubricFileNames.length > 0) && (
              <div className="flex flex-wrap items-center gap-1.5">
                {rubricFileNames.map((rName, idx) => (
                  <span
                    key={`${rName}-${idx}`}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-zinc-100 border border-zinc-200 text-[11px] text-slate-700"
                  >
                    <FileText className="w-3 h-3 text-[#12489B]" />
                    <span className="max-w-[140px] truncate">{rName}</span>
                    <button
                      type="button"
                      onClick={() => {
                        setRubricFileNames((prev) => prev.filter((_, i) => i !== idx));
                        setRubricText((prev) => {
                          const marker = `[${rName}]\n`;
                          const start = prev.indexOf(marker);
                          if (start === -1) return prev;
                          const nextSection = prev.indexOf('\n\n[', start + marker.length);
                          const before = prev.slice(0, start).trimEnd();
                          const after =
                            nextSection === -1 ? '' : prev.slice(nextSection + 2).trimStart();
                          return [before, after].filter(Boolean).join('\n\n');
                        });
                      }}
                      className="text-zinc-400 hover:text-rose-600"
                      title="Xoá"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </span>
                ))}
                {rubricImages.map((img, idx) => (
                  <span
                    key={`${img.name}-${idx}`}
                    className="inline-flex items-center gap-1.5 px-1.5 py-0.5 rounded-md bg-blue-50 border border-blue-200 text-[11px] text-[#0B2559]"
                  >
                    <img
                      src={img.dataUrl}
                      alt={img.name}
                      className="w-4 h-4 rounded object-cover border border-blue-200"
                    />
                    <span className="max-w-[120px] truncate">{img.name}</span>
                    <button
                      type="button"
                      onClick={() =>
                        setRubricImages((prev) => prev.filter((_, i) => i !== idx))
                      }
                      className="text-zinc-400 hover:text-rose-600"
                      title="Xoá ảnh rubric"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </span>
                ))}
              </div>
            )}
          </div>

          <div className="md:col-span-3 flex items-center gap-2">
            <span className="text-[11px] font-semibold text-zinc-500 whitespace-nowrap">
              Trích dẫn:
            </span>
            <select
              value={citationStyle}
              onChange={(e) => setCitationStyle(e.target.value as CitationStyle)}
              className="w-full px-2.5 py-1.5 text-xs border border-zinc-200 rounded-lg bg-white"
            >
              <option value="APA">APA 7th</option>
              <option value="Harvard">Harvard</option>
              <option value="IEEE">IEEE</option>
              <option value="MLA">MLA 9th</option>
              <option value="Chicago">Chicago</option>
              <option value="Other">Other (Theo đề bài)</option>
            </select>
          </div>
          <div className="md:col-span-3 flex items-center gap-2">
            <span className="text-[11px] font-semibold text-zinc-500 whitespace-nowrap">
              Ngôn ngữ:
            </span>
            <select
              value={writingLanguage}
              onChange={(e) =>
                setWritingLanguage(e.target.value as 'English' | 'Vietnamese')
              }
              className="w-full px-2.5 py-1.5 text-xs border border-zinc-200 rounded-lg bg-white"
            >
              <option value="English">English</option>
              <option value="Vietnamese">Tiếng Việt</option>
            </select>
          </div>
        </div>

        {errorMsg && (
          <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}
      </div>

      {/* Main Split Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* Left/Center: Document Canvas or Comparison View */}
        <div className="lg:col-span-7 xl:col-span-8 bg-white border border-zinc-200 rounded-2xl shadow-sm overflow-hidden">
          <div className="px-4 py-2.5 bg-zinc-50/80 border-b border-zinc-200 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setActiveViewTab('highlight')}
                className={`px-3 py-1.5 text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 ${
                  activeViewTab === 'highlight'
                    ? 'bg-[#0B2559] text-white'
                    : 'text-zinc-600 hover:bg-zinc-200/60'
                }`}
              >
                <Highlighter className="w-3.5 h-3.5" />
                <span>Bài viết &amp; Phần tô lỗi</span>
              </button>

              <button
                type="button"
                disabled={revisedCount === 0}
                onClick={() => setActiveViewTab('compare')}
                className={`px-3 py-1.5 text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 disabled:opacity-40 ${
                  activeViewTab === 'compare'
                    ? 'bg-[#0B2559] text-white'
                    : 'text-zinc-600 hover:bg-zinc-200/60'
                }`}
              >
                <GitCompare className="w-3.5 h-3.5" />
                <span>So sánh Bản cũ &amp; Bản mới ({revisedCount})</span>
              </button>
            </div>

            <div className="flex items-center gap-2 text-xs text-zinc-500">
              {fileName && <span className="font-mono truncate max-w-[160px]">{fileName}</span>}
              <span className="font-mono">{totalWords.toLocaleString('vi-VN')} từ</span>
              {revisedCount > 0 && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard.writeText(activeText);
                      onToast('Đã copy toàn bộ bản mới!');
                    }}
                    className="btn-press px-2 py-1 text-[11px] font-medium rounded border border-zinc-200 bg-white hover:bg-zinc-100 text-slate-700 inline-flex items-center gap-1"
                  >
                    <Copy className="w-3 h-3" />
                    <span>Copy bản mới</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDownloadRevisedDocx()}
                    title={
                      parsedDocx
                        ? 'Xuất .docx bằng cơ chế vá XML trực tiếp — giữ nguyên 100% bảng, hình, font, header/footer gốc'
                        : 'Xuất file .docx từ văn bản đã sửa'
                    }
                    className="btn-press px-2 py-1 text-[11px] font-bold rounded bg-emerald-600 hover:bg-emerald-700 text-white inline-flex items-center gap-1"
                  >
                    <Download className="w-3 h-3" />
                    <span>{parsedDocx ? 'Tải .DOCX (Giữ định dạng)' : 'Tải .DOCX'}</span>
                  </button>
                </>
              )}
            </div>
          </div>

          {activeViewTab === 'highlight' ? (
            isEditingSource ? (
              <div className="p-4 space-y-2">
                {parsedDocx && (
                  <div className="px-3 py-1.5 rounded-lg bg-amber-50 border border-amber-200 text-[11px] text-amber-800">
                    Lưu ý: Nếu bạn chỉnh trực tiếp trong ô văn bản thô bên dưới, liên kết bảo toàn XML của file Word gốc (.docx) sẽ được đặt lại. Để giữ 100% định dạng Word gốc, hãy chuyển sang tab <strong>Xem bản tô lỗi</strong> và bôi đen chọn đoạn cần sửa.
                  </div>
                )}
                <textarea
                  value={originalText}
                  onChange={(e) => {
                    setOriginalText(e.target.value);
                    if (parsedDocx) {
                      setParsedDocx(null);
                      setDocxSpans([]);
                    }
                    if (report || manualIssues.length > 0 || revisedCount > 0) {
                      setReport(null);
                      setManualIssues([]);
                      setAppliedChanges({});
                      setSelectedBatchIds({});
                      setManualSelection(null);
                    }
                  }}
                  rows={22}
                  placeholder="Dán toàn bộ nội dung bài viết có sẵn vào đây hoặc bấm 'Tải bài (.docx / .pdf)' ở trên..."
                  className="w-full p-4 text-sm leading-relaxed text-slate-800 border border-zinc-200 rounded-xl focus:outline-none focus:border-[#12489B] font-serif"
                />
              </div>
            ) : (
              <div className="p-6 sm:p-8 max-h-[820px] overflow-y-auto space-y-3">
                {/* Interactive Mouse-Selection Surgical Edit Bar */}
                {manualSelection ? (
                  <div className="sticky top-0 z-10 p-3 rounded-xl bg-[#0B2559] text-white shadow-md space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="space-y-0.5 min-w-0">
                        <div className="text-[11px] font-bold text-emerald-300 flex items-center gap-1.5">
                          <Crosshair className="w-3.5 h-3.5" />
                          <span>Sửa cục bộ đúng đoạn đang bôi đen ({countWords(manualSelection.text)} từ)</span>
                        </div>
                        <p className="text-[11px] text-blue-100 italic line-clamp-2 font-serif">
                          “{manualSelection.text}”
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setManualSelection(null);
                          setManualInstruction('');
                        }}
                        className="text-blue-200 hover:text-white p-0.5"
                        title="Đóng"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        value={manualInstruction}
                        onChange={(e) => setManualInstruction(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && manualInstruction.trim() && !revisingSelection) {
                            void handleReviseManualSelection();
                          }
                        }}
                        placeholder="Nhập yêu cầu sửa đúng đoạn này (VD: Viết trang trọng hơn / Sửa lỗi APA / Bớt khẳng định tuyệt đối)..."
                        className="flex-1 px-2.5 py-1.5 text-xs bg-white text-slate-900 rounded-lg focus:outline-none"
                      />
                      <button
                        type="button"
                        disabled={revisingSelection || manualInstruction.trim().length < 3}
                        onClick={() => void handleReviseManualSelection()}
                        className="btn-press px-3 py-1.5 text-xs font-bold rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 disabled:opacity-40 inline-flex items-center gap-1.5 shrink-0"
                      >
                        {revisingSelection ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Wand2 className="w-3.5 h-3.5" />
                        )}
                        <span>{revisingSelection ? 'Đang vá...' : 'Sửa đúng đoạn này'}</span>
                      </button>
                    </div>
                  </div>
                ) : (
                  activeText.length > 0 && (
                    <div className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-slate-50 border border-slate-200/80 text-[11px] text-slate-600">
                      <Crosshair className="w-3.5 h-3.5 text-[#12489B] shrink-0" />
                      <span>
                        <strong>Mẹo sửa cục bộ:</strong> Kéo chuột bôi đen bất kỳ từ/câu nào bên dưới để yêu cầu AI vá đúng chỗ đó mà không làm ảnh hưởng các phần khác.
                      </span>
                    </div>
                  )
                )}

                {/* Severity Legend & Category Filter Pills */}
                {allIssues.length > 0 && (
                  <div className="space-y-2.5 pb-3 mb-3 border-b border-zinc-100">
                    <div className="flex flex-wrap items-center gap-3 text-[11px] text-zinc-600">
                      <span className="inline-flex items-center gap-1.5 font-medium">
                        <span className="w-3 h-3 rounded bg-rose-200 border border-rose-500" />
                        Nghiêm trọng ({allIssues.filter((i) => i.severity === 'high').length})
                      </span>
                      <span className="inline-flex items-center gap-1.5 font-medium">
                        <span className="w-3 h-3 rounded bg-amber-200 border border-amber-500" />
                        Cần sửa ({allIssues.filter((i) => i.severity === 'medium').length})
                      </span>
                      <span className="inline-flex items-center gap-1.5 font-medium">
                        <span className="w-3 h-3 rounded bg-sky-200 border border-sky-500" />
                        Tinh chỉnh ({allIssues.filter((i) => i.severity === 'low').length})
                      </span>
                      <span className="inline-flex items-center gap-1.5 font-medium">
                        <span className="w-3 h-3 rounded bg-emerald-100 border border-emerald-500" />
                        Đã vá cục bộ ({revisedCount})
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setCategoryFilter('all')}
                        className={`px-2 py-0.5 rounded-full text-[10.5px] font-semibold border transition-colors ${
                          categoryFilter === 'all'
                            ? 'bg-[#0B2559] text-white border-[#0B2559]'
                            : 'bg-zinc-50 text-zinc-600 border-zinc-200 hover:bg-zinc-100'
                        }`}
                      >
                        Tất cả ({allIssues.length})
                      </button>
                      {(Object.keys(CATEGORY_LABELS) as IssueCategory[]).map((cat) => {
                        const cnt = allIssues.filter((i) => i.category === cat).length;
                        if (cnt === 0) return null;
                        return (
                          <button
                            key={cat}
                            type="button"
                            onClick={() => setCategoryFilter(cat)}
                            className={`px-2 py-0.5 rounded-full text-[10.5px] font-semibold border transition-colors ${
                              categoryFilter === cat
                                ? 'bg-[#12489B] text-white border-[#12489B]'
                                : 'bg-white text-zinc-600 border-zinc-200 hover:bg-zinc-50'
                            }`}
                          >
                            {CATEGORY_LABELS[cat]} ({cnt})
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                <div
                  ref={paperCanvasRef}
                  onMouseUp={handleDocumentMouseUp}
                  className="text-[15px] leading-[1.9] text-slate-800 whitespace-pre-wrap font-serif"
                >
                  {highlightedSegments.map((seg, idx) => {
                    if (!seg.issue) {
                      return (
                        <span key={idx} data-seg-out-start={seg.outStart}>
                          {seg.text}
                        </span>
                      );
                    }
                    const iss = seg.issue;
                    const isSelected = selectedIssueId === iss.id;
                    const isDone = Boolean(seg.change);
                    const colorCls = isDone
                      ? 'bg-emerald-100/90 border-b-2 border-emerald-500 text-emerald-950'
                      : iss.severity === 'high'
                      ? 'bg-rose-200/85 border-b-2 border-rose-600 text-rose-950'
                      : iss.severity === 'medium'
                      ? 'bg-amber-200/85 border-b-2 border-amber-500 text-amber-950'
                      : 'bg-sky-200/80 border-b-2 border-sky-500 text-sky-950';

                    return (
                      <mark
                        key={idx}
                        data-seg-out-start={seg.outStart}
                        data-grader-mark-id={iss.id}
                        onClick={() => setSelectedIssueId(iss.id)}
                        title={
                          isDone
                            ? 'Đã vá cục bộ (click xem chi tiết hoặc hoàn tác)'
                            : `[${CATEGORY_LABELS[iss.category]}] ${iss.reason}`
                        }
                        className={`cursor-pointer px-0.5 rounded-xs transition-colors ${colorCls} ${
                          isSelected ? 'ring-2 ring-[#0B2559] ring-offset-1' : ''
                        }`}
                      >
                        {seg.text}
                      </mark>
                    );
                  })}
                </div>
              </div>
            )
          ) : (
            /* Comparison View: Before vs After */
            <div className="p-5 space-y-4 max-h-[820px] overflow-y-auto">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-zinc-100">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setCompareMode('cards')}
                    className={`px-3 py-1 text-xs font-semibold rounded-md ${
                      compareMode === 'cards'
                        ? 'bg-blue-50 text-[#12489B] border border-blue-200'
                        : 'text-zinc-600 hover:bg-zinc-100'
                    }`}
                  >
                    Chi tiết từng chỗ đã sửa ({revisedCount})
                  </button>
                  <button
                    type="button"
                    onClick={() => setCompareMode('full_diff')}
                    className={`px-3 py-1 text-xs font-semibold rounded-md ${
                      compareMode === 'full_diff'
                        ? 'bg-blue-50 text-[#12489B] border border-blue-200'
                        : 'text-zinc-600 hover:bg-zinc-100'
                    }`}
                  >
                    So sánh toàn văn (Inline Diff)
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setAppliedChanges({});
                    setManualIssues([]);
                    setEditingChangeId(null);
                    setActiveViewTab('highlight');
                    onToast('Đã khôi phục toàn bộ về nguyên văn ban đầu.');
                  }}
                  className="text-xs text-zinc-500 hover:text-rose-600 inline-flex items-center gap-1"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Hoàn tác tất cả</span>
                </button>
              </div>

              {compareMode === 'cards' ? (
                <div className="space-y-3">
                  {Object.values(appliedChanges)
                    .sort((a, b) => a.origStart - b.origStart)
                    .map((chg, idx) => {
                      const diffParts = computeWordDiff(chg.before, chg.after);
                      const isEditingThis = editingChangeId === chg.issueId;
                      return (
                        <div
                          key={chg.issueId}
                          className="border border-zinc-200 rounded-xl p-4 space-y-3 bg-zinc-50/40"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div>
                              <span className="text-xs font-bold text-[#0B2559]">
                                Thay đổi #{idx + 1} ·{' '}
                                {chg.isManual
                                  ? 'Bôi đen sửa cục bộ'
                                  : CATEGORY_LABELS[chg.category]}
                              </span>
                              <p className="text-[11px] text-zinc-500 mt-0.5">{chg.reason}</p>
                            </div>
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() =>
                                  isEditingThis
                                    ? setEditingChangeId(null)
                                    : handleStartEditChange(chg)
                                }
                                className="btn-press px-2 py-1 text-[11px] font-semibold rounded-md border border-zinc-200 bg-white hover:bg-zinc-100 text-slate-700 inline-flex items-center gap-1"
                              >
                                <Pencil className="w-3 h-3 text-[#12489B]" />
                                <span>{isEditingThis ? 'Hủy sửa tay' : 'Chỉnh tay'}</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => handleUndoChange(chg.issueId)}
                                className="btn-press px-2 py-1 text-[11px] font-semibold rounded-md border border-rose-200 bg-rose-50/70 hover:bg-rose-100 text-rose-700 inline-flex items-center gap-1"
                              >
                                <Undo2 className="w-3 h-3" />
                                <span>Hoàn tác chỗ này</span>
                              </button>
                            </div>
                          </div>

                          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs leading-relaxed">
                            <div className="p-3 rounded-lg bg-rose-50/70 border border-rose-200/80">
                              <div className="text-[10px] font-bold uppercase text-rose-700 mb-1">
                                Bản cũ (Nguyên văn trước khi sửa)
                              </div>
                              <p className="text-rose-950 font-serif">{chg.before}</p>
                            </div>
                            <div className="p-3 rounded-lg bg-emerald-50/70 border border-emerald-200/80">
                              <div className="text-[10px] font-bold uppercase text-emerald-700 mb-1">
                                Bản mới (Đã vá cục bộ)
                              </div>
                              {isEditingThis ? (
                                <div className="space-y-2">
                                  <textarea
                                    value={editingChangeDraft}
                                    onChange={(e) => setEditingChangeDraft(e.target.value)}
                                    rows={3}
                                    className="w-full p-2 text-xs font-serif bg-white border border-emerald-300 rounded-lg focus:outline-none focus:border-[#12489B]"
                                  />
                                  <button
                                    type="button"
                                    onClick={() => handleSaveManualEdit(chg.issueId)}
                                    className="btn-press px-2.5 py-1 text-[11px] font-bold rounded-md bg-emerald-600 hover:bg-emerald-700 text-white inline-flex items-center gap-1"
                                  >
                                    <Check className="w-3 h-3" />
                                    <span>Lưu bản chỉnh tay</span>
                                  </button>
                                </div>
                              ) : (
                                <p className="text-emerald-950 font-serif">{chg.after}</p>
                              )}
                            </div>
                          </div>

                          <div className="p-2.5 rounded-lg bg-white border border-zinc-200 text-xs leading-relaxed font-serif">
                            <span className="text-[10px] font-sans font-bold uppercase text-zinc-400 mr-2">
                              Diff từng từ:
                            </span>
                            {diffParts.map((part, pIdx) => {
                              if (part.type === 'removed') {
                                return (
                                  <del
                                    key={pIdx}
                                    className="bg-rose-100 text-rose-800 line-through px-0.5 rounded mx-0.5"
                                  >
                                    {part.value}
                                  </del>
                                );
                              }
                              if (part.type === 'added') {
                                return (
                                  <ins
                                    key={pIdx}
                                    className="bg-emerald-100 text-emerald-900 no-underline font-semibold px-0.5 rounded mx-0.5"
                                  >
                                    {part.value}
                                  </ins>
                                );
                              }
                              return <span key={pIdx}>{part.value}</span>;
                            })}
                          </div>
                        </div>
                      );
                    })}
                </div>
              ) : (
                <div className="p-4 rounded-xl border border-zinc-200 bg-white text-[15px] leading-[1.85] whitespace-pre-wrap font-serif">
                  {fullWordDiff.map((part, idx) => {
                    if (part.type === 'removed') {
                      return (
                        <del
                          key={idx}
                          className="bg-rose-100 text-rose-800 line-through px-0.5 rounded"
                        >
                          {part.value}
                        </del>
                      );
                    }
                    if (part.type === 'added') {
                      return (
                        <ins
                          key={idx}
                          className="bg-emerald-100 text-emerald-900 no-underline font-semibold px-0.5 rounded"
                        >
                          {part.value}
                        </ins>
                      );
                    }
                    return <span key={idx}>{part.value}</span>;
                  })}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Right Sidebar: 3-Tier Panel Score Card & Surgical Issues List */}
        <div className="lg:col-span-5 xl:col-span-4 space-y-3">
          {report && (() => {
            const reportMode = (report as GradeReport & { auditMode?: AuditMode }).auditMode ?? auditMode;
            return (
            <div className="bg-white border border-zinc-200 rounded-2xl p-4 shadow-sm space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="text-[11px] font-semibold uppercase tracking-wide text-zinc-500">
                    {reportMode === 'targeted_revision'
                      ? 'Phạm vi Sửa cục bộ'
                      : 'Điểm Hội đồng Thẩm định'}
                  </div>
                  {reportMode === 'full_panel' ? (
                    <div className="text-2xl font-extrabold text-[#0B2559] mt-0.5">
                      {report.overallScore}
                      <span className="text-sm font-normal text-zinc-400">/100</span>
                    </div>
                  ) : (
                    <div className="text-sm font-bold text-[#0B2559] mt-0.5">
                      {report.issues.length} vị trí khớp yêu cầu
                    </div>
                  )}
                </div>
                <span className="px-2.5 py-1 rounded-full text-xs font-bold bg-blue-50 text-[#12489B] border border-blue-200">
                  {report.gradeLabel}
                </span>
              </div>

              <p className="text-xs text-slate-700 leading-relaxed">{report.summary}</p>

              {reportMode === 'full_panel' && (
                <div className="space-y-2 pt-2 border-t border-zinc-100">
                  <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200/80 space-y-1">
                    <div className="flex items-center gap-1.5 text-[11px] font-bold text-[#0B2559]">
                      <BookOpen className="w-3.5 h-3.5 text-[#12489B]" />
                      <span>Giảng viên Đại học (Độ bám đề &amp; Trình bày)</span>
                    </div>
                    <p className="text-[11px] text-zinc-600 leading-relaxed">
                      {report.panelVerdict.lecturerView}
                    </p>
                  </div>

                  <div className="p-2.5 rounded-xl bg-blue-50/40 border border-blue-200/70 space-y-1">
                    <div className="flex items-center gap-1.5 text-[11px] font-bold text-[#0B2559]">
                      <GraduationCap className="w-3.5 h-3.5 text-[#12489B]" />
                      <span>Hội đồng Thạc sĩ (Khung lý thuyết &amp; Phản biện)</span>
                    </div>
                    <p className="text-[11px] text-zinc-600 leading-relaxed">
                      {report.panelVerdict.mastersView}
                    </p>
                  </div>

                  <div className="p-2.5 rounded-xl bg-amber-50/40 border border-amber-200/70 space-y-1">
                    <div className="flex items-center gap-1.5 text-[11px] font-bold text-amber-950">
                      <Microscope className="w-3.5 h-3.5 text-amber-700" />
                      <span>Phản biện Tiến sĩ (Phương pháp luận &amp; Logic)</span>
                    </div>
                    <p className="text-[11px] text-zinc-600 leading-relaxed">
                      {report.panelVerdict.phdReviewerView}
                    </p>
                  </div>
                </div>
              )}

              {report.criteria.length > 0 && (
                <div className="space-y-2 pt-2 border-t border-zinc-100">
                  <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-zinc-500">
                    <Award className="w-3.5 h-3.5 text-[#12489B]" />
                    <span>Bảng điểm thành phần</span>
                  </div>
                  {report.criteria.map((c, idx) => (
                    <div key={idx} className="space-y-0.5">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-semibold text-slate-700">{c.name}</span>
                        <span className="font-mono font-bold text-[#12489B]">
                          {c.score}/{c.maxScore}
                        </span>
                      </div>
                      <p className="text-[11px] text-zinc-500 leading-snug">{c.comment}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>
            );
          })()}

          {allIssues.length > 0 ? (
            /* Issues List + Selective Batch Fix Button */
            <div className="bg-white border border-zinc-200 rounded-2xl p-4 shadow-sm space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-xs font-bold text-[#0B2559] uppercase tracking-wide">
                    Vị trí cần sửa ({filteredIssues.length}/{allIssues.length})
                  </h3>
                  <div className="flex items-center gap-2 mt-0.5 text-[10.5px]">
                    <button
                      type="button"
                      onClick={() => {
                        const next: Record<string, boolean> = {};
                        for (const iss of allIssues) next[iss.id] = true;
                        setSelectedBatchIds(next);
                      }}
                      className="text-[#12489B] hover:underline font-medium"
                    >
                      Chọn tất cả
                    </button>
                    <span className="text-zinc-300">·</span>
                    <button
                      type="button"
                      onClick={() => {
                        const next: Record<string, boolean> = {};
                        for (const iss of allIssues) next[iss.id] = false;
                        setSelectedBatchIds(next);
                      }}
                      className="text-zinc-500 hover:underline font-medium"
                    >
                      Bỏ chọn tất cả
                    </button>
                  </div>
                </div>

                <button
                  type="button"
                  disabled={revisingAll || Boolean(revisingId) || revisingSelection}
                  onClick={() => void handleReviseAll()}
                  className="btn-press px-2.5 py-1.5 text-[11px] font-bold rounded-lg bg-[#0B2559] hover:bg-[#12489B] text-white disabled:opacity-40 inline-flex items-center gap-1.5"
                >
                  {revisingAll ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : (
                    <Sparkles className="w-3 h-3 text-amber-300" />
                  )}
                  <span>
                    {revisingAll
                      ? 'Đang vá...'
                      : selectedPendingIssues.length === 0 && revisedCount > 0
                      ? 'Xem so sánh'
                      : `Sửa các lỗi đã chọn (${selectedPendingIssues.length})`}
                  </span>
                </button>
              </div>

              <div className="space-y-2.5 max-h-[540px] overflow-y-auto pr-1">
                {filteredIssues.map((iss) => {
                  const globalIdx = allIssues.findIndex((x) => x.id === iss.id);
                  const applied = appliedChanges[iss.id];
                  const isDone = Boolean(applied);
                  const isSelected = selectedIssueId === iss.id;
                  const isBusy = revisingId === iss.id;
                  const isChecked = selectedBatchIds[iss.id] ?? true;

                  return (
                    <div
                      key={iss.id}
                      onClick={() => handleSelectIssue(iss.id)}
                      className={`p-3 rounded-xl border transition-colors cursor-pointer space-y-2 ${
                        isSelected
                          ? 'border-[#12489B] bg-blue-50/30 shadow-sm'
                          : 'border-zinc-200 bg-white hover:border-zinc-300'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          {!isDone && (
                            <input
                              type="checkbox"
                              checked={isChecked}
                              onClick={(e) => e.stopPropagation()}
                              onChange={(e) => {
                                setSelectedBatchIds((prev) => ({
                                  ...prev,
                                  [iss.id]: e.target.checked,
                                }));
                              }}
                              title="Tích chọn để đưa vào đợt sửa cục bộ"
                              className="w-3.5 h-3.5 accent-[#12489B] rounded cursor-pointer shrink-0"
                            />
                          )}
                          <span className="text-[11px] font-bold text-slate-800 truncate">
                            #{globalIdx + 1} ·{' '}
                            {iss.isManual
                              ? 'Bôi đen sửa cục bộ'
                              : CATEGORY_LABELS[iss.category]}
                          </span>
                        </div>
                        {isDone ? (
                          <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 shrink-0">
                            <CheckCircle2 className="w-3 h-3" />
                            Đã vá
                          </span>
                        ) : (
                          <span
                            className={`text-[10px] font-bold px-2 py-0.5 rounded-full shrink-0 ${
                              iss.severity === 'high'
                                ? 'bg-rose-100 text-rose-700'
                                : iss.severity === 'medium'
                                ? 'bg-amber-100 text-amber-800'
                                : 'bg-sky-100 text-sky-700'
                            }`}
                          >
                            {SEVERITY_LABELS[iss.severity]}
                          </span>
                        )}
                      </div>

                      <p className="text-[11px] italic text-zinc-700 line-clamp-3 bg-zinc-50 px-2 py-1 rounded border border-zinc-100 font-serif">
                        “{iss.originalSnippet}”
                      </p>
                      <p className="text-xs text-slate-700 leading-snug">{iss.reason}</p>
                      <p className="text-[11px] text-[#12489B] leading-snug">
                        <strong>Hướng sửa:</strong> {iss.suggestion}
                      </p>

                      {isDone && applied ? (
                        <div
                          className="space-y-1.5 pt-1 border-t border-zinc-100"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <p className="text-[11px] text-emerald-900 bg-emerald-50/80 border border-emerald-200/80 px-2 py-1 rounded font-serif line-clamp-3">
                            <strong>Bản mới:</strong> “{applied.after}”
                          </p>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                handleStartEditChange(applied);
                                setActiveViewTab('compare');
                                setCompareMode('cards');
                              }}
                              className="btn-press flex-1 py-1 text-[11px] font-semibold rounded-lg border border-zinc-200 bg-white hover:bg-zinc-50 text-slate-700 inline-flex items-center justify-center gap-1"
                            >
                              <Pencil className="w-3 h-3 text-[#12489B]" />
                              <span>Chỉnh tay</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleUndoChange(iss.id)}
                              className="btn-press flex-1 py-1 text-[11px] font-semibold rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 inline-flex items-center justify-center gap-1"
                            >
                              <Undo2 className="w-3 h-3" />
                              <span>Hoàn tác chỗ này</span>
                            </button>
                          </div>
                        </div>
                      ) : (
                        <button
                          type="button"
                          disabled={isBusy || revisingAll || revisingSelection}
                          onClick={(e) => {
                            e.stopPropagation();
                            void handleReviseOne(iss);
                          }}
                          className="btn-press w-full py-1.5 text-[11px] font-bold rounded-lg bg-[#12489B] hover:bg-[#0B2559] text-white disabled:opacity-40 inline-flex items-center justify-center gap-1.5"
                        >
                          {isBusy ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <Wand2 className="w-3 h-3" />
                          )}
                          <span>{isBusy ? 'AI đang vá cục bộ...' : 'Sửa đúng chỗ này bằng AI'}</span>
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          ) : (
            <div className="bg-white border border-zinc-200 rounded-2xl p-6 text-center space-y-2.5 text-zinc-500">
              <ShieldCheck className="w-8 h-8 mx-auto text-[#12489B]/70" />
              <div className="text-sm font-semibold text-slate-800">
                {auditMode === 'targeted_revision'
                  ? 'Chế độ Sửa cục bộ (Giữ nguyên 100% phần khác)'
                  : 'Hội đồng Thẩm định 3 cấp sẵn sàng chấm & sửa cục bộ'}
              </div>
              <p className="text-xs leading-relaxed">
                Tải file Word (.docx) hoặc dán bài viết vào bên trái. Bạn có thể{' '}
                <strong>bôi đen trực tiếp từng câu cần sửa</strong>, nhập yêu cầu ở{' '}
                <strong>Chế độ Sửa cục bộ</strong>, hoặc bấm{' '}
                <strong>Hội đồng Chấm &amp; Tô lỗi</strong> rồi tích chọn đúng lỗi muốn sửa. Mọi phần còn lại và định dạng Word gốc đều được bảo toàn nguyên vẹn.
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
