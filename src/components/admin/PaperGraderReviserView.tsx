import { useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ClipboardCheck,
  Copy,
  Download,
  FileText,
  GitCompare,
  Highlighter,
  Image as ImageIcon,
  Loader2,
  RotateCcw,
  Sparkles,
  Upload,
  Wand2,
  X,
} from 'lucide-react';
import {
  callAiChatbot,
  loadAiChatbotSettings,
  resolveEffectiveWriterConfig,
  syncServerAiKeysStatus,
} from '../../lib/aiWriterClient';
import { extractTextFromSkillFile } from '../../lib/docxBuilder';
import {
  computeWordDiff,
  countWords,
  createWordDocumentFromText,
} from '../../lib/wordHumanizer';

interface PaperGraderReviserViewProps {
  onToast: (message: string) => void;
}

type IssueSeverity = 'high' | 'medium' | 'low';
type IssueCategory =
  | 'logic'
  | 'citation'
  | 'grammar'
  | 'academic_tone'
  | 'structure'
  | 'evidence';

interface GradedCriterion {
  name: string;
  score: number;
  maxScore: number;
  comment: string;
}

interface GradedIssue {
  id: string;
  category: IssueCategory;
  severity: IssueSeverity;
  originalSnippet: string;
  reason: string;
  suggestion: string;
}

interface GradeReport {
  overallScore: number;
  gradeLabel: string;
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
  logic: 'Lập luận & Logic',
  citation: 'Trích dẫn & Nguồn',
  grammar: 'Ngữ pháp & Câu chữ',
  academic_tone: 'Văn phong học thuật',
  structure: 'Cấu trúc & Mạch văn',
  evidence: 'Dẫn chứng & Phân tích',
};

const SEVERITY_LABELS: Record<IssueSeverity, string> = {
  high: 'Nặng',
  medium: 'Trung bình',
  low: 'Nhẹ',
};

function findSnippetRange(
  haystack: string,
  needle: string
): { start: number; end: number; matchedText: string } | null {
  const cleanNeedle = needle.trim();
  if (!cleanNeedle || cleanNeedle.length < 8) return null;

  const exactIdx = haystack.indexOf(cleanNeedle);
  if (exactIdx !== -1) {
    return {
      start: exactIdx,
      end: exactIdx + cleanNeedle.length,
      matchedText: haystack.slice(exactIdx, exactIdx + cleanNeedle.length),
    };
  }

  // Fallback: whitespace-flexible regex match
  const escapedTokens = cleanNeedle
    .split(/\s+/)
    .filter(Boolean)
    .map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  if (escapedTokens.length === 0) return null;
  try {
    const rx = new RegExp(escapedTokens.join('\\s+'), 'i');
    const m = rx.exec(haystack);
    if (m && m.index !== undefined) {
      return {
        start: m.index,
        end: m.index + m[0].length,
        matchedText: m[0],
      };
    }
  } catch {
    return null;
  }
  return null;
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
  const [citationStyle, setCitationStyle] = useState<'APA' | 'Harvard' | 'MLA' | 'Chicago'>('APA');
  const [writingLanguage, setWritingLanguage] = useState<'English' | 'Vietnamese'>('English');

  const [grading, setGrading] = useState(false);
  const [revisingId, setRevisingId] = useState<string | null>(null);
  const [revisingAll, setRevisingAll] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const [report, setReport] = useState<GradeReport | null>(null);
  const [appliedChanges, setAppliedChanges] = useState<Record<string, AppliedChange>>({});
  const [selectedIssueId, setSelectedIssueId] = useState<string | null>(null);
  const [activeViewTab, setActiveViewTab] = useState<ViewTab>('highlight');
  const [compareMode, setCompareMode] = useState<'cards' | 'full_diff'>('cards');
  const [isEditingSource, setIsEditingSource] = useState(true);

  const activeText = revisedText || originalText;
  const totalWords = useMemo(() => countWords(originalText), [originalText]);
  const revisedCount = Object.keys(appliedChanges).length;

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
    setErrorMsg('');
    setReport(null);
    setAppliedChanges({});
    setRevisedText(trimmed);
    setIsEditingSource(false);
    setActiveViewTab('highlight');

    const truncatedPaper =
      trimmed.length > 18000
        ? `${trimmed.slice(0, 18000)}\n\n[...Phần cuối bài được rút gọn để chấm...]`
        : trimmed;

    const systemPrompt = `You are a strict Academic Paper Grader & Editor.
Evaluate the submitted academic paper and MUST identify concrete, verbatim text spans that need revision.
Return ONLY valid JSON matching this exact structure (no markdown fences, no commentary):
{
  "overallScore": 78,
  "gradeLabel": "Khá (Merit)",
  "summary": "2-3 câu nhận xét tổng quan bằng tiếng Việt về điểm mạnh và điểm cần sửa.",
  "criteria": [
    { "name": "Lập luận & Cấu trúc", "score": 20, "maxScore": 25, "comment": "Nhận xét ngắn bằng tiếng Việt" },
    { "name": "Phương pháp & Dẫn chứng", "score": 19, "maxScore": 25, "comment": "Nhận xét ngắn" },
    { "name": "Trích dẫn & Tài liệu tham khảo", "score": 19, "maxScore": 25, "comment": "Nhận xét ngắn" },
    { "name": "Ngôn ngữ & Văn phong học thuật", "score": 20, "maxScore": 25, "comment": "Nhận xét ngắn" }
  ],
  "issues": [
    {
      "id": "iss_1",
      "category": "logic | citation | grammar | academic_tone | structure | evidence",
      "severity": "high | medium | low",
      "originalSnippet": "EXACT verbatim substring copied word-for-word from the paper (10-45 words) so the UI can highlight it.",
      "reason": "Giải thích ngắn bằng tiếng Việt vì sao đoạn này cần sửa.",
      "suggestion": "Hướng dẫn cụ thể cần sửa thành gì."
    }
  ]
}
CRITICAL RULES:
- "issues" MUST contain 5 to 12 concrete items.
- Every "originalSnippet" MUST be copied VERBATIM (100% exact spelling and punctuation) from the paper so it can be highlighted directly in the text.
- Do NOT invent issues on headings or References unless there is an actual error.
- Respond in Vietnamese for summary, criteria comments, reason, and suggestion.`;

    const userPrompt = `Citation Style: ${citationStyle}
Writing Language: ${writingLanguage}
${rubricText.trim() ? `Rubric / Assignment Prompt:\n${rubricText.trim().slice(0, 8000)}\n\n` : ''}${
      rubricImages.length > 0
        ? `Attached Rubric Images (${rubricImages.length}): Read every criterion/band/weight shown in the attached rubric image(s) and grade strictly against them.\n\n`
        : ''
    }=== SUBMITTED PAPER ===
${truncatedPaper}`;

    try {
      const raw = await callAiChatbot({
        profile,
        systemPrompt,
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
        maxOutputTokens: 3200,
        reasoningEffort: 'medium',
      });

      const parsed = parseJsonFromAi(raw) as Partial<GradeReport>;
      const rawIssues = Array.isArray(parsed.issues) ? parsed.issues : [];

      const validCategories = new Set<IssueCategory>([
        'logic',
        'citation',
        'grammar',
        'academic_tone',
        'structure',
        'evidence',
      ]);
      const validSeverities = new Set<IssueSeverity>(['high', 'medium', 'low']);

      const normalizedIssues: GradedIssue[] = rawIssues
        .map((item, idx) => {
          const snippet = String(item?.originalSnippet || '').trim();
          const match = findSnippetRange(trimmed, snippet);
          if (!match) return null;
          const cat = validCategories.has(item.category as IssueCategory)
            ? (item.category as IssueCategory)
            : 'academic_tone';
          const sev = validSeverities.has(item.severity as IssueSeverity)
            ? (item.severity as IssueSeverity)
            : 'medium';
          return {
            id: String(item?.id || `iss_${idx + 1}`),
            category: cat,
            severity: sev,
            originalSnippet: match.matchedText,
            reason: String(item?.reason || 'Cần cải thiện độ chính xác học thuật.'),
            suggestion: String(item?.suggestion || 'Viết lại rõ ràng và học thuật hơn.'),
          };
        })
        .filter((x): x is GradedIssue => x !== null);

      const criteria: GradedCriterion[] = Array.isArray(parsed.criteria)
        ? parsed.criteria.map((c) => ({
            name: String(c?.name || 'Tiêu chí'),
            score: Number(c?.score ?? 0),
            maxScore: Number(c?.maxScore ?? 25),
            comment: String(c?.comment || ''),
          }))
        : [];

      const finalReport: GradeReport = {
        overallScore: Math.max(0, Math.min(100, Number(parsed.overallScore ?? 75))),
        gradeLabel: String(parsed.gradeLabel || 'Đạt chuẩn'),
        summary: String(parsed.summary || 'Đã hoàn tất chấm điểm và đánh dấu các đoạn cần sửa.'),
        criteria,
        issues: normalizedIssues,
      };

      setReport(finalReport);
      if (normalizedIssues.length > 0) {
        setSelectedIssueId(normalizedIssues[0].id);
      }
      onToast(
        `Đã chấm xong (${finalReport.overallScore}/100) và tô ${normalizedIssues.length} phần cần sửa.`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Lỗi khi chấm bài bằng AI.';
      setErrorMsg(msg);
      onToast(msg);
    } finally {
      setGrading(false);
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

    const range = findSnippetRange(currentPaperText, issue.originalSnippet);
    if (!range) return null;

    const ctxStart = Math.max(0, range.start - 350);
    const ctxEnd = Math.min(currentPaperText.length, range.end + 350);
    const surrounding = currentPaperText.slice(ctxStart, ctxEnd);

    const systemPrompt = `You are a strict Academic Editor.
Revise ONLY the highlighted target snippet to fix the identified issue, keeping the exact meaning, ${citationStyle} citations, and surrounding sentence flow intact.
Return ONLY the revised replacement text (no quotes, no markdown, no explanation, no prefix).
Language: ${writingLanguage}.`;

    const userPrompt = `Issue Category: ${CATEGORY_LABELS[issue.category]}
Reason to Fix: ${issue.reason}
Suggestion: ${issue.suggestion}

=== SURROUNDING CONTEXT ===
${surrounding}

=== TARGET SNIPPET TO REVISE ===
${range.matchedText}`;

    const rawRevised = await callAiChatbot({
      profile,
      systemPrompt,
      userPrompt,
      enableWebSearch: false,
      maxOutputTokens: 700,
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
      onToast('Đã sửa đoạn đã tô. Xem tab So sánh để đối chiếu bản cũ & bản mới.');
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
        onToast(`Đã sửa xong ${fixedCount} chỗ đã tô & tạo bản so sánh cũ/mới!`);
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
      return [{ text: activeText, issue: null as GradedIssue | null, change: null as AppliedChange | null }];
    }

    type SpanMatch = {
      start: number;
      end: number;
      issue: GradedIssue;
      change: AppliedChange | null;
    };

    const spans: SpanMatch[] = [];
    for (const iss of report.issues) {
      const change = appliedChanges[iss.id] || null;
      const targetText = change ? change.after : iss.originalSnippet;
      const range = findSnippetRange(activeText, targetText);
      if (!range) continue;
      // Avoid overlapping highlights
      const overlaps = spans.some(
        (s) => !(range.end <= s.start || range.start >= s.end)
      );
      if (!overlaps) {
        spans.push({
          start: range.start,
          end: range.end,
          issue: iss,
          change,
        });
      }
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
  }, [activeText, report, appliedChanges]);

  return (
    <div className="space-y-4">
      {/* Top Toolbar */}
      <div className="bg-white border border-zinc-200 rounded-2xl p-4 shadow-sm space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-[#0B2559] flex items-center gap-2">
              <ClipboardCheck className="w-5 h-5 text-[#12489B]" />
              <span>Chấm điểm, Tô lỗi &amp; Sửa bài có sẵn (AI)</span>
            </h2>
            <p className="text-xs text-zinc-500 mt-0.5">
              Nạp file Word/PDF hoặc dán bài viết → AI chấm điểm &amp; tô màu bắt buộc các đoạn cần sửa → Sửa trực tiếp &amp; so sánh Bản cũ / Bản mới.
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
              <span>Tải file (.docx / .pdf)</span>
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
              <span>{grading ? 'AI đang chấm & tô lỗi...' : 'Chấm & Tô phần cần sửa'}</span>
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
              onChange={(e) =>
                setCitationStyle(e.target.value as 'APA' | 'Harvard' | 'MLA' | 'Chicago')
              }
              className="w-full px-2.5 py-1.5 text-xs border border-zinc-200 rounded-lg bg-white"
            >
              <option value="APA">APA 7th</option>
              <option value="Harvard">Harvard</option>
              <option value="MLA">MLA</option>
              <option value="Chicago">Chicago</option>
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
        <div className="lg:col-span-8 bg-white border border-zinc-200 rounded-2xl shadow-sm overflow-hidden">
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
                  rows={20}
                  placeholder="Dán toàn bộ nội dung bài viết có sẵn vào đây hoặc bấm 'Tải file (.docx / .pdf)' ở trên..."
                  className="w-full p-4 text-sm leading-relaxed text-slate-800 border border-zinc-200 rounded-xl focus:outline-none focus:border-[#12489B] font-serif"
                />
              </div>
            ) : (
              <div className="p-6 sm:p-8 max-h-[760px] overflow-y-auto space-y-3">
                {/* Legend */}
                {report && (
                  <div className="flex flex-wrap items-center gap-3 pb-3 mb-3 border-b border-zinc-100 text-[11px] text-zinc-600">
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-3 h-3 rounded bg-rose-200 border border-rose-500" />
                      Lỗi nặng ({report.issues.filter((i) => i.severity === 'high').length})
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-3 h-3 rounded bg-amber-200 border border-amber-500" />
                      Cần nâng cấp ({report.issues.filter((i) => i.severity === 'medium').length})
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-3 h-3 rounded bg-sky-200 border border-sky-500" />
                      Tinh chỉnh nhẹ ({report.issues.filter((i) => i.severity === 'low').length})
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-3 h-3 rounded bg-emerald-100 border border-emerald-500" />
                      Đã sửa ({revisedCount})
                    </span>
                  </div>
                )}

                <div className="text-[15px] leading-[1.85] text-slate-800 whitespace-pre-wrap font-serif">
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
                      ? 'bg-rose-200/80 border-b-2 border-rose-500 text-rose-950'
                      : iss.severity === 'medium'
                      ? 'bg-amber-200/80 border-b-2 border-amber-500 text-amber-950'
                      : 'bg-sky-200/80 border-b-2 border-sky-500 text-sky-950';

                    return (
                      <mark
                        key={idx}
                        onClick={() => setSelectedIssueId(iss.id)}
                        title={
                          isDone
                            ? 'Đã sửa bởi AI (click xem chi tiết)'
                            : `${CATEGORY_LABELS[iss.category]}: ${iss.reason}`
                        }
                        className={`cursor-pointer px-0.5 rounded-sm transition-all ${colorCls} ${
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
            <div className="p-5 space-y-4 max-h-[760px] overflow-y-auto">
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
                        <div className="flex items-center justify-between gap-2">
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
                              Bản mới (AI đã sửa)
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

        {/* Right Sidebar: Score Card & Highlighted Issues */}
        <div className="lg:col-span-4 space-y-3">
          {report ? (
            <>
              {/* Score Card */}
              <div className="bg-white border border-zinc-200 rounded-2xl p-4 shadow-sm space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="text-[11px] font-semibold uppercase tracking-wide text-zinc-500">
                      Điểm đánh giá AI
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

                <p className="text-xs text-zinc-600 leading-relaxed">{report.summary}</p>

                {report.criteria.length > 0 && (
                  <div className="space-y-2 pt-2 border-t border-zinc-100">
                    {report.criteria.map((c, idx) => (
                      <div key={idx} className="space-y-0.5">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-semibold text-slate-700">{c.name}</span>
                          <span className="font-mono font-bold text-[#12489B]">
                            {c.score}/{c.maxScore}
                          </span>
                        </div>
                        <p className="text-[11px] text-zinc-500">{c.comment}</p>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Issues List + Fix All Button */}
              <div className="bg-white border border-zinc-200 rounded-2xl p-4 shadow-sm space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xs font-bold text-[#0B2559] uppercase tracking-wide">
                    Các phần đã tô ({report.issues.length})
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

                <div className="space-y-2.5 max-h-[460px] overflow-y-auto pr-1">
                  {report.issues.map((iss, idx) => {
                    const isDone = Boolean(appliedChanges[iss.id]);
                    const isSelected = selectedIssueId === iss.id;
                    const isBusy = revisingId === iss.id;
                    return (
                      <div
                        key={iss.id}
                        onClick={() => setSelectedIssueId(iss.id)}
                        className={`p-3 rounded-xl border transition-all cursor-pointer space-y-2 ${
                          isSelected
                            ? 'border-[#12489B] bg-blue-50/30 shadow-sm'
                            : 'border-zinc-200 bg-white hover:border-zinc-300'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] font-bold text-slate-800">
                            #{idx + 1} · {CATEGORY_LABELS[iss.category]}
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

                        <p className="text-[11px] italic text-zinc-600 line-clamp-2 bg-zinc-50 px-2 py-1 rounded border border-zinc-100">
                          “{iss.originalSnippet}”
                        </p>
                        <p className="text-xs text-slate-700 leading-snug">{iss.reason}</p>
                        <p className="text-[11px] text-[#12489B] leading-snug">
                          <strong>Gợi ý:</strong> {iss.suggestion}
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
                Chưa có kết quả chấm &amp; tô lỗi
              </div>
              <p className="text-xs leading-relaxed">
                Hãy tải file bài viết hoặc dán nội dung vào ô bên trái, sau đó bấm{' '}
                <strong>Chấm &amp; Tô phần cần sửa</strong>. AI sẽ chấm thang 100, tô màu các đoạn cần sửa trực tiếp trên bài và tạo bản so sánh trước/sau khi sửa.
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
