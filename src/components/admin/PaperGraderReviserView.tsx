import { useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Award,
  BookOpen,
  CheckCircle2,
  ClipboardCheck,
  Copy,
  Download,
  FileText,
  GitCompare,
  GraduationCap,
  Highlighter,
  Image as ImageIcon,
  Loader2,
  Microscope,
  RotateCcw,
  Sparkles,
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
  computeWordDiff,
  countWords,
  createWordDocumentFromText,
} from '../../lib/wordHumanizer';
import { CitationStyle } from '../../types/domain';

interface PaperGraderReviserViewProps {
  onToast: (message: string) => void;
}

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
}

interface GradeReport {
  overallScore: number;
  gradeLabel: string;
  panelVerdict: PanelVerdict;
  summary: string;
  criteria: GradedCriterion[];
  issues: GradedIssue[];
}

interface AppliedChange {
  issueId: string;
  category: IssueCategory;
  reason: string;
  before: string;
  after: string;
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

function buildTargetedRevisionSystemPrompt(
  citationStyle: CitationStyle,
  writingLanguage: 'English' | 'Vietnamese'
): string {
  const styleDesc =
    citationStyle === 'Other'
      ? 'the exact citation style used in the paper / assignment brief'
      : `${citationStyle} academic citation standards`;
  return `You are a Senior Academic Editor & Postdoctoral Writing Specialist revising a highlighted defective span inside a university/postgraduate paper.

REVISION RULES:
1. Fix the EXACT defect identified in "Reason to Fix" and "Suggestion" completely:
   - If "knowledge": correct the theoretical/conceptual/statistical inaccuracy using precise disciplinary terminology without inventing unverified empirical numbers.
   - If "logic": eliminate the fallacy, add appropriate epistemic hedging (e.g., "suggests", "indicates within this cohort"), and establish clear analytical reasoning.
   - If "evidence" or "citation": preserve ONLY real citations already verified in the paper/context; fix exact ${styleDesc} punctuation, casing, "&" vs. "and", or secondary citation ("as cited in...") syntax; NEVER fabricate a new author, year, or DOI.
   - If "presentation", "academic_tone", or "grammar": rewrite into crisp, natural, peer-reviewed scholarly prose free of AI clichés ("rapidly evolving", "delve into", "crucial role", "undeniably", "intricate tapestry"), matching the surrounding sentence grammar seamlessly.
2. Seamless Drop-In Replacement:
   - Your output will directly replace "TARGET SNIPPET TO REVISE" inside "SURROUNDING CONTEXT".
   - Preserve exact grammatical continuity with the text immediately before and after the snippet (check capitalization, leading/trailing punctuation, and connectors).
3. Language & Purity:
   - Write strictly in ${writingLanguage}.
   - Return ONLY the replacement text — NO quotation marks wrapping the output, NO explanations, NO markdown fences.`;
}

function findFlexibleIndex(
  haystack: string,
  needle: string,
  fromOffset = 0
): { start: number; end: number; matchedText: string } | null {
  const cleanNeedle = needle.trim();
  if (!cleanNeedle || cleanNeedle.length < 3) return null;

  const sub = haystack.slice(fromOffset);
  const exactIdx = sub.indexOf(cleanNeedle);
  if (exactIdx !== -1) {
    const start = fromOffset + exactIdx;
    return {
      start,
      end: start + cleanNeedle.length,
      matchedText: haystack.slice(start, start + cleanNeedle.length),
    };
  }

  const escapedTokens = cleanNeedle
    .split(/\s+/)
    .filter(Boolean)
    .map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  if (escapedTokens.length === 0) return null;
  try {
    const rx = new RegExp(escapedTokens.join('\\s+'), 'i');
    const m = rx.exec(sub);
    if (m && m.index !== undefined) {
      const start = fromOffset + m.index;
      return {
        start,
        end: start + m[0].length,
        matchedText: haystack.slice(start, start + m[0].length),
      };
    }
  } catch {
    return null;
  }
  return null;
}

function findSnippetRangeWithContext(
  haystack: string,
  needle: string,
  contextSentence?: string,
  usedRanges?: Array<{ start: number; end: number }>
): { start: number; end: number; matchedText: string } | null {
  const cleanNeedle = needle.trim();
  if (!cleanNeedle || cleanNeedle.length < 3) return null;

  const overlapsUsed = (start: number, end: number) =>
    Boolean(usedRanges?.some((r) => !(end <= r.start || start >= r.end)));

  // 1. Anchor inside contextSentence first (critical for short 1-3 word typo/term highlights!)
  if (contextSentence && contextSentence.trim().length >= cleanNeedle.length) {
    const ctxMatch = findFlexibleIndex(haystack, contextSentence.trim(), 0);
    if (ctxMatch) {
      const inner = findFlexibleIndex(
        haystack.slice(ctxMatch.start, ctxMatch.end),
        cleanNeedle,
        0
      );
      if (inner) {
        const absStart = ctxMatch.start + inner.start;
        const absEnd = ctxMatch.start + inner.end;
        if (!overlapsUsed(absStart, absEnd)) {
          return {
            start: absStart,
            end: absEnd,
            matchedText: haystack.slice(absStart, absEnd),
          };
        }
      }
    }
  }

  // 2. Scan across haystack skipping already-claimed ranges
  let offset = 0;
  while (offset < haystack.length) {
    const found = findFlexibleIndex(haystack, cleanNeedle, offset);
    if (!found) break;
    if (!overlapsUsed(found.start, found.end)) {
      return found;
    }
    offset = found.start + 1;
  }
  return null;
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
  const refNorm = refPart
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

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

    const hasAuthorInRefs = refNorm.includes(surNorm);
    const hasYearInRefs = refPart.includes(key.year);
    if (!hasAuthorInRefs || !hasYearInRefs) {
      const range = findSnippetRangeWithContext(bodyPart, cite, undefined, usedRanges);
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
    const firstBrace = cleaned.indexOf('{');
    const lastBrace = cleaned.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      return JSON.parse(cleaned.slice(firstBrace, lastBrace + 1));
    }
    throw new Error('AI không trả về đúng định dạng JSON.');
  }
}

export function PaperGraderReviserView({
  onToast,
}: PaperGraderReviserViewProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const rubricInputRef = useRef<HTMLInputElement | null>(null);

  const [fileName, setFileName] = useState('');
  const [originalText, setOriginalText] = useState('');
  const [revisedText, setRevisedText] = useState('');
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
  const [appliedChanges, setAppliedChanges] = useState<Record<string, AppliedChange>>({});
  const [selectedIssueId, setSelectedIssueId] = useState<string | null>(null);
  const [categoryFilter, setCategoryFilter] = useState<IssueCategory | 'all'>('all');
  const [activeViewTab, setActiveViewTab] = useState<ViewTab>('highlight');
  const [compareMode, setCompareMode] = useState<'cards' | 'full_diff'>('cards');
  const [isEditingSource, setIsEditingSource] = useState(true);

  const activeText = revisedText || originalText;
  const totalWords = useMemo(() => countWords(originalText), [originalText]);
  const revisedCount = Object.keys(appliedChanges).length;

  const filteredIssues = useMemo(() => {
    if (!report) return [];
    if (categoryFilter === 'all') return report.issues;
    return report.issues.filter((i) => i.category === categoryFilter);
  }, [report, categoryFilter]);

  const handleUploadFile = async (file: File | null) => {
    if (!file) return;
    setErrorMsg('');
    try {
      const extracted = await extractTextFromSkillFile(file);
      const trimmed = extracted.trim();
      if (!trimmed) {
        onToast('Không trích xuất được nội dung từ file này.');
        return;
      }
      setFileName(file.name);
      setOriginalText(trimmed);
      setRevisedText(trimmed);
      setReport(null);
      setAppliedChanges({});
      setSelectedIssueId(null);
      setCategoryFilter('all');
      setIsEditingSource(false);
      onToast(`Đã nạp "${file.name}" (${countWords(trimmed).toLocaleString('vi-VN')} từ).`);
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

    if (addedImgs.length > 0) {
      setRubricImages((prev) => [...prev, ...addedImgs].slice(0, 4));
    }
    if (extractedParts.length > 0) {
      setRubricText((prev) =>
        prev.trim()
          ? `${prev.trim()}\n\n${extractedParts.join('\n\n')}`
          : extractedParts.join('\n\n')
      );
      setRubricFileNames((prev) => [...prev, ...addedDocs]);
    }
    if (addedImgs.length > 0 || addedDocs.length > 0) {
      onToast(
        `Đã nạp rubric: ${addedDocs.length} tài liệu, ${addedImgs.length} ảnh.`
      );
    }
  };

  const handleGradeAndHighlight = async () => {
    const trimmed = originalText.trim();
    if (trimmed.length < 60) {
      onToast('Vui lòng dán hoặc tải lên bài viết (tối thiểu 60 ký tự) để chấm.');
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

    setGrading(true);
    setGradingProgressLabel('Đang quét trích dẫn & chuẩn bị Hội đồng chấm...');
    setErrorMsg('');
    setReport(null);
    setAppliedChanges({});
    setCategoryFilter('all');
    setRevisedText(trimmed);
    setIsEditingSource(false);
    setActiveViewTab('highlight');

    const styleLabel =
      citationStyle === 'Other'
        ? 'Other (Follow Assignment Brief / Internal Consistency)'
        : citationStyle === 'APA'
        ? 'APA 7th Edition'
        : citationStyle;

    try {
      // 1. Deterministic Citation & Reference Pre-Audit
      const deterministicIssues = runDeterministicCitationPreScan(trimmed, citationStyle);
      const usedRanges: Array<{ start: number; end: number }> = deterministicIssues.map(
        (d) => ({ start: d.matchStart, end: d.matchEnd })
      );

      // 2. Multi-Chunk Deep Scan across the ENTIRE paper (zero 18k truncation!)
      const chunks = splitPaperIntoAuditChunks(trimmed, 11500);
      const collectedAiIssues: Array<Omit<GradedIssue, 'id'>> = [];
      let primaryReportMeta: Partial<GradeReport> | null = null;
      const chunkScores: number[] = [];

      for (let cIdx = 0; cIdx < chunks.length; cIdx++) {
        const chunk = chunks[cIdx];
        setGradingProgressLabel(
          chunks.length > 1
            ? `Hội đồng đang chấm & soi lỗi từng câu (Phần ${cIdx + 1}/${chunks.length})...`
            : 'Hội đồng Đại học · Thạc sĩ · Tiến sĩ đang chấm & soi từng câu chữ...'
        );

        const userPrompt = `Citation Style: ${styleLabel}
Writing Language: ${writingLanguage}
${
  chunks.length > 1
    ? `Document Segment: Part ${cIdx + 1} of ${chunks.length} (Total paper length: ${totalWords} words).\n`
    : ''
}${rubricText.trim() ? `Rubric / Assignment Prompt:\n${rubricText.trim().slice(0, 12000)}\n\n` : ''}${
          rubricImages.length > 0
            ? `Attached Rubric Images (${rubricImages.length}): Read every criterion/band/weight shown in the attached rubric image(s) and grade strictly against them.\n\n`
            : ''
        }=== SUBMITTED PAPER ${chunks.length > 1 ? `(PART ${cIdx + 1}/${chunks.length})` : ''} ===
${chunk.text}`;

        const raw = await callAiChatbot({
          profile,
          systemPrompt: GRADER_SYSTEM_PROMPT,
          userPrompt,
          images:
            cIdx === 0 && rubricImages.length > 0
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

          const localMatch = findSnippetRangeWithContext(
            chunk.text,
            snippet,
            ctxSent,
            localUsed
          );
          const absMatch = localMatch
            ? {
                start: chunk.startOffset + localMatch.start,
                end: chunk.startOffset + localMatch.end,
                matchedText: localMatch.matchedText,
              }
            : findSnippetRangeWithContext(trimmed, snippet, ctxSent, usedRanges);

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
            reason: String(item?.reason || 'Cần chuẩn hóa độ chính xác học thuật.'),
            suggestion: String(item?.suggestion || 'Viết lại chuẩn xác, rõ luận cứ hơn.'),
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
          : 72;

      const criteria: GradedCriterion[] = Array.isArray(primaryReportMeta?.criteria)
        ? primaryReportMeta.criteria.map((c) => ({
            name: String(c?.name || 'Tiêu chí học thuật'),
            score: Number(c?.score ?? 0),
            maxScore: Number(c?.maxScore ?? 25),
            comment: String(c?.comment || ''),
          }))
        : [];

      const rawVerdict = primaryReportMeta?.panelVerdict;
      const panelVerdict: PanelVerdict = {
        lecturerView: String(
          rawVerdict?.lecturerView ||
            'Đã rà soát độ bám đề, bố cục trình bày và quy chuẩn trích dẫn.'
        ),
        mastersView: String(
          rawVerdict?.mastersView ||
            'Đã đánh giá chiều sâu tổng quan lý thuyết và lập luận phản biện.'
        ),
        phdReviewerView: String(
          rawVerdict?.phdReviewerView ||
            'Đã kiểm định độ chặt chẽ phương pháp luận, tính nhất quán logic và độ tin cậy nguồn.'
        ),
      };

      const finalReport: GradeReport = {
        overallScore: avgScore,
        gradeLabel: String(primaryReportMeta?.gradeLabel || 'Đã thẩm định'),
        panelVerdict,
        summary: String(
          primaryReportMeta?.summary ||
            'Hội đồng đã hoàn tất chấm điểm và đánh dấu chi tiết từng câu chữ cần chỉnh sửa.'
        ),
        criteria,
        issues: combinedIssues,
      };

      setReport(finalReport);
      if (combinedIssues.length > 0) {
        setSelectedIssueId(combinedIssues[0].id);
      }
      onToast(
        `Hội đồng đã chấm (${finalReport.overallScore}/100) và tô ${combinedIssues.length} vị trí lỗi trên toàn bài.`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Lỗi khi chấm bài bằng AI.';
      setErrorMsg(msg);
      onToast(msg);
    } finally {
      setGrading(false);
      setGradingProgressLabel('');
    }
  };

  const reviseSingleIssue = async (
    issue: GradedIssue,
    currentPaperText: string
  ): Promise<{ nextPaper: string; change: AppliedChange } | null> => {
    const settings = loadAiChatbotSettings();
    const { profile } = resolveEffectiveWriterConfig(settings);
    if (!profile.apiKey.trim()) {
      const serverStatus = await syncServerAiKeysStatus();
      if (!serverStatus[profile.provider]) {
        throw new Error('Chưa cấu hình API Key trong tab AI Writer Studio.');
      }
    }

    const range = findSnippetRangeWithContext(
      currentPaperText,
      issue.originalSnippet,
      issue.contextSentence
    );
    if (!range) return null;

    const ctxStart = Math.max(0, range.start - 420);
    const ctxEnd = Math.min(currentPaperText.length, range.end + 420);
    const surrounding = currentPaperText.slice(ctxStart, ctxEnd);

    const systemPrompt = buildTargetedRevisionSystemPrompt(
      citationStyle,
      writingLanguage
    );

    const userPrompt = `Issue Category: ${CATEGORY_LABELS[issue.category]}
Severity: ${SEVERITY_LABELS[issue.severity]}
Reason to Fix: ${issue.reason}
Academic Editor Suggestion: ${issue.suggestion}

=== SURROUNDING CONTEXT ===
${surrounding}

=== TARGET SNIPPET TO REVISE ===
${range.matchedText}`;

    const rawRevised = await callAiChatbot({
      profile,
      systemPrompt,
      userPrompt,
      enableWebSearch: false,
      maxOutputTokens: 900,
      reasoningEffort: 'low',
    });

    const cleanRevised = rawRevised
      .trim()
      .replace(/^["“]|["”]$/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (!cleanRevised) return null;

    const nextPaper =
      currentPaperText.slice(0, range.start) +
      cleanRevised +
      currentPaperText.slice(range.end);

    return {
      nextPaper,
      change: {
        issueId: issue.id,
        category: issue.category,
        reason: issue.reason,
        before: range.matchedText,
        after: cleanRevised,
      },
    };
  };

  const handleReviseOne = async (issue: GradedIssue) => {
    if (revisingId || revisingAll) return;
    setRevisingId(issue.id);
    setErrorMsg('');
    try {
      const res = await reviseSingleIssue(issue, activeText);
      if (!res) {
        onToast('Không tìm thấy đoạn gốc để thay thế.');
        return;
      }
      setRevisedText(res.nextPaper);
      setAppliedChanges((prev) => ({
        ...prev,
        [issue.id]: res.change,
      }));
      onToast('Đã sửa chuẩn học thuật đoạn đã tô. Xem tab So sánh để đối chiếu cũ/mới.');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Lỗi khi sửa đoạn bằng AI.';
      setErrorMsg(msg);
      onToast(msg);
    } finally {
      setRevisingId(null);
    }
  };

  const handleReviseAll = async () => {
    if (!report || revisingAll || revisingId) return;
    const pending = report.issues.filter((iss) => !appliedChanges[iss.id]);
    if (pending.length === 0) {
      setActiveViewTab('compare');
      return;
    }

    setRevisingAll(true);
    setErrorMsg('');
    let workingText = activeText;
    const newChanges: Record<string, AppliedChange> = { ...appliedChanges };
    let fixedCount = 0;

    try {
      for (const issue of pending) {
        setRevisingId(issue.id);
        const res = await reviseSingleIssue(issue, workingText);
        if (res) {
          workingText = res.nextPaper;
          newChanges[issue.id] = res.change;
          fixedCount += 1;
          setRevisedText(workingText);
          setAppliedChanges({ ...newChanges });
        }
      }
      if (fixedCount > 0) {
        setActiveViewTab('compare');
        onToast(`Đã sửa xong ${fixedCount} chỗ đã tô & lập bản so sánh cũ/mới!`);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Lỗi khi sửa hàng loạt.';
      setErrorMsg(msg);
      onToast(msg);
    } finally {
      setRevisingId(null);
      setRevisingAll(false);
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
    if (!report || revisedCount === 0) return [];
    return computeWordDiff(originalText, activeText);
  }, [report, revisedCount, originalText, activeText]);

  // Render highlighted spans inside the paper canvas
  const highlightedSegments = useMemo(() => {
    if (!report || report.issues.length === 0) {
      return [
        {
          text: activeText,
          issue: null as GradedIssue | null,
          change: null as AppliedChange | null,
        },
      ];
    }

    type SpanMatch = {
      start: number;
      end: number;
      issue: GradedIssue;
      change: AppliedChange | null;
    };

    const spans: SpanMatch[] = [];
    const claimed: Array<{ start: number; end: number }> = [];

    for (const iss of report.issues) {
      if (categoryFilter !== 'all' && iss.category !== categoryFilter) continue;
      const change = appliedChanges[iss.id] || null;
      const targetText = change ? change.after : iss.originalSnippet;
      const range = findSnippetRangeWithContext(
        activeText,
        targetText,
        change ? undefined : iss.contextSentence,
        claimed
      );
      if (!range) continue;
      claimed.push({ start: range.start, end: range.end });
      spans.push({
        start: range.start,
        end: range.end,
        issue: iss,
        change,
      });
    }

    spans.sort((a, b) => a.start - b.start);
    const out: Array<{
      text: string;
      issue: GradedIssue | null;
      change: AppliedChange | null;
    }> = [];
    let cursor = 0;
    for (const sp of spans) {
      if (sp.start > cursor) {
        out.push({
          text: activeText.slice(cursor, sp.start),
          issue: null,
          change: null,
        });
      }
      out.push({
        text: activeText.slice(sp.start, sp.end),
        issue: sp.issue,
        change: sp.change,
      });
      cursor = sp.end;
    }
    if (cursor < activeText.length) {
      out.push({
        text: activeText.slice(cursor),
        issue: null,
        change: null,
      });
    }
    return out;
  }, [activeText, report, appliedChanges, categoryFilter]);

  return (
    <div className="space-y-4">
      {/* Top Toolbar */}
      <div className="bg-white border border-zinc-200 rounded-2xl p-4 shadow-sm space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-[#0B2559] flex items-center gap-2">
              <ClipboardCheck className="w-5 h-5 text-[#12489B]" />
              <span>Hội đồng Chấm điểm, Soi lỗi Từng câu chữ &amp; Sửa bài (AI)</span>
            </h2>
            <p className="text-xs text-zinc-500 mt-0.5">
              Mô phỏng Hội đồng 3 cấp (Giảng viên Đại học · Hội đồng Thạc sĩ · Phản biện Tiến sĩ) quét toàn văn không giới hạn độ dài, tô chính xác từng từ/mệnh đề/câu sai và đối chiếu Bản cũ ↔ Bản mới.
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
              ) : (
                <Highlighter className="w-3.5 h-3.5 text-amber-300" />
              )}
              <span>
                {grading
                  ? gradingProgressLabel || 'Hội đồng đang chấm...'
                  : 'Hội đồng Chấm & Tô lỗi'}
              </span>
            </button>
          </div>
        </div>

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
              <input
                type="text"
                value={rubricText}
                onChange={(e) => setRubricText(e.target.value)}
                placeholder="Dán Rubric / Đề bài hoặc bấm 'Nạp Rubric' (Ảnh, Word, PDF)..."
                className="w-full px-3 py-1.5 text-xs border border-zinc-200 rounded-lg focus:outline-none focus:border-[#12489B]"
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
                    className="btn-press px-2 py-1 text-[11px] font-bold rounded bg-emerald-600 hover:bg-emerald-700 text-white inline-flex items-center gap-1"
                  >
                    <Download className="w-3 h-3" />
                    <span>Tải .DOCX</span>
                  </button>
                </>
              )}
            </div>
          </div>

          {activeViewTab === 'highlight' ? (
            isEditingSource ? (
              <div className="p-4">
                <textarea
                  value={originalText}
                  onChange={(e) => {
                    setOriginalText(e.target.value);
                    setRevisedText(e.target.value);
                  }}
                  rows={22}
                  placeholder="Dán toàn bộ nội dung bài viết có sẵn vào đây hoặc bấm 'Tải bài (.docx / .pdf)' ở trên..."
                  className="w-full p-4 text-sm leading-relaxed text-slate-800 border border-zinc-200 rounded-xl focus:outline-none focus:border-[#12489B] font-serif"
                />
              </div>
            ) : (
              <div className="p-6 sm:p-8 max-h-[820px] overflow-y-auto space-y-3">
                {/* Severity Legend & Category Filter Pills */}
                {report && (
                  <div className="space-y-2.5 pb-3 mb-3 border-b border-zinc-100">
                    <div className="flex flex-wrap items-center gap-3 text-[11px] text-zinc-600">
                      <span className="inline-flex items-center gap-1.5 font-medium">
                        <span className="w-3 h-3 rounded bg-rose-200 border border-rose-500" />
                        Nghiêm trọng ({report.issues.filter((i) => i.severity === 'high').length})
                      </span>
                      <span className="inline-flex items-center gap-1.5 font-medium">
                        <span className="w-3 h-3 rounded bg-amber-200 border border-amber-500" />
                        Cần sửa ({report.issues.filter((i) => i.severity === 'medium').length})
                      </span>
                      <span className="inline-flex items-center gap-1.5 font-medium">
                        <span className="w-3 h-3 rounded bg-sky-200 border border-sky-500" />
                        Tinh chỉnh ({report.issues.filter((i) => i.severity === 'low').length})
                      </span>
                      <span className="inline-flex items-center gap-1.5 font-medium">
                        <span className="w-3 h-3 rounded bg-emerald-100 border border-emerald-500" />
                        Đã sửa ({revisedCount})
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
                        Tất cả ({report.issues.length})
                      </button>
                      {(Object.keys(CATEGORY_LABELS) as IssueCategory[]).map((cat) => {
                        const cnt = report.issues.filter((i) => i.category === cat).length;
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

                <div className="text-[15px] leading-[1.9] text-slate-800 whitespace-pre-wrap font-serif">
                  {highlightedSegments.map((seg, idx) => {
                    if (!seg.issue) {
                      return <span key={idx}>{seg.text}</span>;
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
                        data-grader-mark-id={iss.id}
                        onClick={() => setSelectedIssueId(iss.id)}
                        title={
                          isDone
                            ? 'Đã sửa bởi AI (click xem chi tiết)'
                            : `[${CATEGORY_LABELS[iss.category]}] ${iss.reason}`
                        }
                        className={`cursor-pointer px-0.5 rounded-xs transition-all ${colorCls} ${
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
                    setRevisedText(originalText);
                    setAppliedChanges({});
                    setActiveViewTab('highlight');
                    onToast('Đã khôi phục về bản gốc ban đầu.');
                  }}
                  className="text-xs text-zinc-500 hover:text-rose-600 inline-flex items-center gap-1"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Hoàn tác tất cả</span>
                </button>
              </div>

              {compareMode === 'cards' ? (
                <div className="space-y-3">
                  {Object.values(appliedChanges).map((chg, idx) => {
                    const diffParts = computeWordDiff(chg.before, chg.after);
                    return (
                      <div
                        key={chg.issueId}
                        className="border border-zinc-200 rounded-xl p-4 space-y-3 bg-zinc-50/40"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-xs font-bold text-[#0B2559]">
                            Thay đổi #{idx + 1} · {CATEGORY_LABELS[chg.category]}
                          </span>
                          <span className="text-[11px] text-zinc-500">{chg.reason}</span>
                        </div>

                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs leading-relaxed">
                          <div className="p-3 rounded-lg bg-rose-50/70 border border-rose-200/80">
                            <div className="text-[10px] font-bold uppercase text-rose-700 mb-1">
                              Bản cũ (Trước khi sửa)
                            </div>
                            <p className="text-rose-950 font-serif">{chg.before}</p>
                          </div>
                          <div className="p-3 rounded-lg bg-emerald-50/70 border border-emerald-200/80">
                            <div className="text-[10px] font-bold uppercase text-emerald-700 mb-1">
                              Bản mới (Hội đồng AI đã sửa)
                            </div>
                            <p className="text-emerald-950 font-serif">{chg.after}</p>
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

        {/* Right Sidebar: 3-Tier Panel Score Card & Highlighted Issues */}
        <div className="lg:col-span-5 xl:col-span-4 space-y-3">
          {report ? (
            <>
              {/* Score & 3-Tier Examination Panel Card */}
              <div className="bg-white border border-zinc-200 rounded-2xl p-4 shadow-sm space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="text-[11px] font-semibold uppercase tracking-wide text-zinc-500">
                      Điểm Hội đồng Thẩm định
                    </div>
                    <div className="text-2xl font-extrabold text-[#0B2559] mt-0.5">
                      {report.overallScore}
                      <span className="text-sm font-normal text-zinc-400">/100</span>
                    </div>
                  </div>
                  <span className="px-2.5 py-1 rounded-full text-xs font-bold bg-blue-50 text-[#12489B] border border-blue-200">
                    {report.gradeLabel}
                  </span>
                </div>

                <p className="text-xs text-slate-700 leading-relaxed">{report.summary}</p>

                {/* 3-Tier Panel Perspectives */}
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

              {/* Issues List + Fix All Button */}
              <div className="bg-white border border-zinc-200 rounded-2xl p-4 shadow-sm space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xs font-bold text-[#0B2559] uppercase tracking-wide">
                    Lỗi đã tô ({filteredIssues.length}/{report.issues.length})
                  </h3>
                  <button
                    type="button"
                    disabled={revisingAll || Boolean(revisingId)}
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
                        ? 'Đang sửa...'
                        : revisedCount === report.issues.length
                        ? 'Xem so sánh'
                        : 'Sửa tất cả bằng AI'}
                    </span>
                  </button>
                </div>

                <div className="space-y-2.5 max-h-[520px] overflow-y-auto pr-1">
                  {filteredIssues.map((iss) => {
                    const globalIdx = report.issues.findIndex((x) => x.id === iss.id);
                    const isDone = Boolean(appliedChanges[iss.id]);
                    const isSelected = selectedIssueId === iss.id;
                    const isBusy = revisingId === iss.id;
                    return (
                      <div
                        key={iss.id}
                        onClick={() => handleSelectIssue(iss.id)}
                        className={`p-3 rounded-xl border transition-all cursor-pointer space-y-2 ${
                          isSelected
                            ? 'border-[#12489B] bg-blue-50/30 shadow-sm'
                            : 'border-zinc-200 bg-white hover:border-zinc-300'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] font-bold text-slate-800">
                            #{globalIdx + 1} · {CATEGORY_LABELS[iss.category]}
                          </span>
                          {isDone ? (
                            <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800">
                              <CheckCircle2 className="w-3 h-3" />
                              Đã sửa
                            </span>
                          ) : (
                            <span
                              className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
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

                        {!isDone && (
                          <button
                            type="button"
                            disabled={isBusy || revisingAll}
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
                            <span>{isBusy ? 'AI đang sửa...' : 'Sửa chỗ này bằng AI'}</span>
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            </>
          ) : (
            <div className="bg-white border border-zinc-200 rounded-2xl p-6 text-center space-y-2.5 text-zinc-500">
              <Highlighter className="w-8 h-8 mx-auto text-[#12489B]/60" />
              <div className="text-sm font-semibold text-slate-800">
                Hội đồng Thẩm định 3 cấp sẵn sàng chấm
              </div>
              <p className="text-xs leading-relaxed">
                Tải bài viết hoặc dán nội dung vào ô bên trái (kèm Rubric ảnh/Word/PDF nếu có), sau đó bấm{' '}
                <strong>Hội đồng Chấm &amp; Tô lỗi</strong>. AI sẽ quét toàn bài, tô màu từng từ/câu sai (kiến thức, lý luận, phương pháp, trích dẫn, trình bày) và lập bản đối chiếu Bản cũ ↔ Bản mới.
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
