import { useMemo, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Copy,
  FileSpreadsheet,
  Loader2,
  Plus,
  Sparkles,
  Trash2,
  UserCheck,
} from 'lucide-react';
import {
  callAiChatbot,
  loadAiChatbotSettings,
  resolveEffectiveWriterConfig,
  syncServerAiKeysStatus,
} from '../../lib/aiWriterClient';

export type GoogleFormQuestionType =
  | 'multiple_choice'
  | 'checkboxes'
  | 'linear_scale'
  | 'short_answer'
  | 'paragraph';

export interface GoogleFormQuestion {
  id: string;
  title: string;
  type: GoogleFormQuestionType;
  required: boolean;
  options: string[];
  scaleMin?: number;
  scaleMax?: number;
  scaleMinLabel?: string;
  scaleMaxLabel?: string;
}

export interface GoogleFormResponseRow {
  id: string;
  submittedAt: string;
  respondentLabel: string;
  answers: Record<string, string | string[] | number>;
}

interface GoogleFormSimulatorPanelProps {
  onToast: (msg: string) => void;
}

const GOOGLE_CHART_COLORS = [
  '#3366CC',
  '#DC3912',
  '#FF9900',
  '#109618',
  '#990099',
  '#0099C6',
  '#DD4477',
  '#66AA00',
];

const DEFAULT_FORM_QUESTIONS: GoogleFormQuestion[] = [
  {
    id: 'q1',
    title: 'Bạn đang là sinh viên năm mấy?',
    type: 'multiple_choice',
    required: true,
    options: ['Năm 1', 'Năm 2', 'Năm 3', 'Năm 4', 'Học viên Cao học'],
  },
  {
    id: 'q2',
    title: 'Bạn thường sử dụng công cụ AI nào khi viết bài học thuật? (Chọn nhiều)',
    type: 'checkboxes',
    required: true,
    options: ['ChatGPT', 'Gemini', 'Claude', 'Grammarly', 'QuillBot'],
  },
  {
    id: 'q3',
    title: 'Mức độ hài lòng của bạn với phản hồi ngữ pháp từ AI (1 = Rất không hài lòng, 5 = Rất hài lòng)',
    type: 'linear_scale',
    required: true,
    options: [],
    scaleMin: 1,
    scaleMax: 5,
    scaleMinLabel: 'Rất không hài lòng',
    scaleMaxLabel: 'Rất hài lòng',
  },
  {
    id: 'q4',
    title: 'Lợi ích lớn nhất bạn nhận được khi dùng AI sửa bài là gì?',
    type: 'short_answer',
    required: true,
    options: [],
  },
  {
    id: 'q5',
    title: 'Bạn có lo ngại nào về việc phụ thuộc quá mức hoặc sai lệch trích dẫn khi dùng AI không? Hãy chia sẻ ngắn gọn.',
    type: 'paragraph',
    required: false,
    options: [],
  },
];

function parseJsonPayload(raw: string): unknown {
  const cleaned = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start !== -1 && end > start) {
      return JSON.parse(cleaned.slice(start, end + 1));
    }
    throw new Error('AI không trả về đúng cấu trúc JSON.');
  }
}

function buildPieSlices(
  items: Array<{ label: string; count: number; color: string }>
) {
  const total = items.reduce((s, i) => s + i.count, 0);
  if (total === 0) return [];
  let cumulative = 0;
  return items
    .filter((i) => i.count > 0)
    .map((item) => {
      const pct = item.count / total;
      const startAngle = cumulative * 2 * Math.PI - Math.PI / 2;
      cumulative += pct;
      const endAngle = cumulative * 2 * Math.PI - Math.PI / 2;
      const largeArc = pct > 0.5 ? 1 : 0;
      const r = 72;
      const cx = 84;
      const cy = 84;
      const x1 = cx + r * Math.cos(startAngle);
      const y1 = cy + r * Math.sin(startAngle);
      const x2 = cx + r * Math.cos(endAngle);
      const y2 = cy + r * Math.sin(endAngle);

      const d =
        pct >= 0.999
          ? `M ${cx} ${cy - r} A ${r} ${r} 0 1 1 ${cx - 0.01} ${cy - r} Z`
          : `M ${cx} ${cy} L ${x1} ${y1} A ${r} ${r} 0 ${largeArc} 1 ${x2} ${y2} Z`;

      return {
        ...item,
        pct: Math.round(pct * 1000) / 10,
        d,
      };
    });
}

export function GoogleFormSimulatorPanel({
  onToast,
}: GoogleFormSimulatorPanelProps) {
  const [formTitle, setFormTitle] = useState(
    'Khảo sát Nhận thức & Thực tế Sử dụng AI trong Viết Học thuật'
  );
  const [formDescription, setFormDescription] = useState(
    'Phiếu khảo sát phục vụ nghiên cứu khoa học. Mọi thông tin trả lời được bảo mật và chỉ dùng cho mục đích học thuật.'
  );
  const [intervieweeProfile, setIntervieweeProfile] = useState(
    'Sinh viên đại học năm 3–4 ngành Ngôn ngữ Anh tại Việt Nam (20–22 tuổi), thường xuyên dùng ChatGPT/AI để hỗ trợ viết luận tiếng Anh nhưng vẫn lo ngại về đạo văn và lỗi trích dẫn.'
  );
  const [respondentCount, setRespondentCount] = useState(15);
  const [questions, setQuestions] = useState<GoogleFormQuestion[]>(
    DEFAULT_FORM_QUESTIONS
  );

  const [newQTitle, setNewQTitle] = useState('');
  const [newQType, setNewQType] =
    useState<GoogleFormQuestionType>('multiple_choice');
  const [newQOptionsRaw, setNewQOptionsRaw] = useState(
    'Hoàn toàn không đồng ý\nKhông đồng ý\nTrung lập\nĐồng ý\nHoàn toàn đồng ý'
  );

  const [running, setRunning] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [responses, setResponses] = useState<GoogleFormResponseRow[]>([]);
  const [gFormTab, setGFormTab] = useState<'summary' | 'question' | 'individual'>(
    'summary'
  );
  const [selectedQuestionIdx, setSelectedQuestionIdx] = useState(0);
  const [individualIdx, setIndividualIdx] = useState(0);

  const handleAddQuestion = () => {
    const title = newQTitle.trim();
    if (!title) {
      onToast('Vui lòng nhập nội dung câu hỏi.');
      return;
    }
    const parsedOptions = newQOptionsRaw
      .split(/\r?\n|,/)
      .map((s) => s.trim())
      .filter(Boolean);

    if (
      (newQType === 'multiple_choice' || newQType === 'checkboxes') &&
      parsedOptions.length < 2
    ) {
      onToast('Câu hỏi trắc nghiệm / hộp kiểm cần ít nhất 2 lựa chọn.');
      return;
    }

    const q: GoogleFormQuestion = {
      id: `q_${Date.now().toString(36)}`,
      title,
      type: newQType,
      required: true,
      options:
        newQType === 'multiple_choice' || newQType === 'checkboxes'
          ? parsedOptions
          : [],
      scaleMin: newQType === 'linear_scale' ? 1 : undefined,
      scaleMax: newQType === 'linear_scale' ? 5 : undefined,
      scaleMinLabel: newQType === 'linear_scale' ? 'Hoàn toàn không đồng ý' : undefined,
      scaleMaxLabel: newQType === 'linear_scale' ? 'Hoàn toàn đồng ý' : undefined,
    };

    setQuestions((prev) => [...prev, q]);
    setNewQTitle('');
    onToast('Đã thêm câu hỏi vào Google Form.');
  };

  const handleRemoveQuestion = (id: string) => {
    setQuestions((prev) => prev.filter((q) => q.id !== id));
  };

  const handleRunAiInterview = async () => {
    if (questions.length === 0) {
      onToast('Vui lòng thêm ít nhất 1 câu hỏi trước khi chạy.');
      return;
    }
    if (!intervieweeProfile.trim()) {
      onToast('Vui lòng nhập mô tả Đối tượng phỏng vấn.');
      return;
    }

    const settings = loadAiChatbotSettings();
    const { profile } = resolveEffectiveWriterConfig(settings);
    if (!profile.apiKey.trim()) {
      const serverStatus = await syncServerAiKeysStatus();
      if (!serverStatus[profile.provider]) {
        setErrorMsg('Chưa cấu hình API Key trong tab AI Writer Studio.');
        onToast('Chưa cấu hình API Key cho AI.');
        return;
      }
    }

    setRunning(true);
    setErrorMsg('');

    const targetBatch = Math.min(30, Math.max(1, respondentCount));
    const questionSpec = questions.map((q, idx) => ({
      index: idx + 1,
      id: q.id,
      title: q.title,
      type: q.type,
      options: q.options,
      scaleRange: q.type === 'linear_scale' ? [q.scaleMin || 1, q.scaleMax || 5] : undefined,
    }));

    const systemPrompt = `You are role-playing as real survey interviewees/respondents completing a Google Form.
Strict rules:
1. Adopt the exact demographic, mindset, vocabulary, and realistic opinions of the target interviewee profile.
2. Generate ${targetBatch} distinct, realistic individual respondents (with natural variance—do NOT give identical robotic answers).
3. For "multiple_choice", answer MUST be ONE exact string from the question's "options" array.
4. For "checkboxes", answer MUST be an array of 1–3 exact strings from the question's "options" array.
5. For "linear_scale", answer MUST be an integer between scaleRange[0] and scaleRange[1].
6. For "short_answer", write 1 natural concise sentence/phrase in the respondent's authentic voice.
7. For "paragraph", write 2–4 natural, realistic sentences reflecting real human nuance.
8. Return ONLY valid JSON (no markdown fences):
{
  "responses": [
    {
      "respondentLabel": "Người trả lời #1 (VD: SV Năm 3 - NNA)",
      "answers": {
        "<question_id>": "..."
      }
    }
  ]
}`;

    const userPrompt = `Form Title: ${formTitle}
Form Description: ${formDescription}

TARGET INTERVIEWEE PROFILE:
${intervieweeProfile}

NUMBER OF RESPONDENTS TO SIMULATE: ${targetBatch}

QUESTIONS (answer every question id):
${JSON.stringify(questionSpec, null, 2)}`;

    try {
      const raw = await callAiChatbot({
        profile,
        systemPrompt,
        userPrompt,
        enableWebSearch: false,
        maxOutputTokens: 4000,
        reasoningEffort: 'low',
      });

      const parsed = parseJsonPayload(raw) as {
        responses?: Array<{
          respondentLabel?: string;
          answers?: Record<string, string | string[] | number>;
        }>;
      };

      const aiRows = Array.isArray(parsed.responses) ? parsed.responses : [];
      if (aiRows.length === 0) {
        throw new Error('AI không trả về dữ liệu phiếu trả lời nào.');
      }

      const now = Date.now();
      const normalizedRows: GoogleFormResponseRow[] = [];

      // Normalize AI rows and expand with realistic slight variations if user requested >30 rows
      for (let i = 0; i < respondentCount; i++) {
        const src = aiRows[i % aiRows.length];
        const cleanAnswers: Record<string, string | string[] | number> = {};
        for (const q of questions) {
          const val = src?.answers?.[q.id];
          if (q.type === 'multiple_choice') {
            const matched =
              typeof val === 'string' && q.options.includes(val)
                ? val
                : q.options[(i + q.title.length) % Math.max(1, q.options.length)] || '';
            cleanAnswers[q.id] = matched;
          } else if (q.type === 'checkboxes') {
            const arr = Array.isArray(val)
              ? val.filter((x) => q.options.includes(String(x))).map(String)
              : [];
            cleanAnswers[q.id] =
              arr.length > 0 ? arr : q.options.slice(0, 1);
          } else if (q.type === 'linear_scale') {
            const min = q.scaleMin || 1;
            const max = q.scaleMax || 5;
            const num = Number(val);
            let clamped = Number.isFinite(num)
              ? Math.max(min, Math.min(max, Math.round(num)))
              : Math.round((min + max) / 2);
            if (i >= aiRows.length && i % 3 === 0) {
              clamped = Math.max(min, Math.min(max, clamped + (i % 2 === 0 ? 1 : -1)));
            }
            cleanAnswers[q.id] = clamped;
          } else {
            cleanAnswers[q.id] =
              typeof val === 'string' && val.trim()
                ? val.trim()
                : String(val ?? '');
          }
        }

        const ts = new Date(now - (respondentCount - i) * 185000);
        normalizedRows.push({
          id: `resp_${i + 1}`,
          submittedAt: ts.toLocaleString('vi-VN'),
          respondentLabel:
            src?.respondentLabel || `Đối tượng phỏng vấn #${i + 1}`,
          answers: cleanAnswers,
        });
      }

      setResponses(normalizedRows);
      setIndividualIdx(0);
      setSelectedQuestionIdx(0);
      setGFormTab('summary');
      onToast(
        `Đã sinh ${normalizedRows.length} phiếu trả lời chuẩn Google Form theo đối tượng phỏng vấn!`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Lỗi khi tạo dữ liệu Google Form.';
      setErrorMsg(msg);
      onToast(msg);
    } finally {
      setRunning(false);
    }
  };

  const handleExportGoogleSheetsCsv = () => {
    if (responses.length === 0) return;
    const escapeCsv = (v: string) => `"${v.replace(/"/g, '""')}"`;
    const headers = [
      'Dấu thời gian',
      'Đối tượng',
      ...questions.map((q) => q.title),
    ];
    const csvLines = [headers.map(escapeCsv).join(',')];

    for (const r of responses) {
      const rowCols = [
        r.submittedAt,
        r.respondentLabel,
        ...questions.map((q) => {
          const ans = r.answers[q.id];
          if (Array.isArray(ans)) return ans.join('; ');
          return String(ans ?? '');
        }),
      ];
      csvLines.push(rowCols.map(escapeCsv).join(','));
    }

    const blob = new Blob(['\uFEFF' + csvLines.join('\n')], {
      type: 'text/csv;charset=utf-8;',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `GoogleForm_Responses_${responses.length}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    onToast('Đã tải xuống file .CSV chuẩn Google Sheets!');
  };

  const activeQuestion = questions[selectedQuestionIdx] || questions[0];
  const activeIndividual = responses[individualIdx] || responses[0];

  const questionSummaries = useMemo(() => {
    return questions.map((q) => {
      const counts = new Map<string, number>();
      if (q.type === 'multiple_choice' || q.type === 'checkboxes') {
        q.options.forEach((opt) => counts.set(opt, 0));
      } else if (q.type === 'linear_scale') {
        const min = q.scaleMin || 1;
        const max = q.scaleMax || 5;
        for (let k = min; k <= max; k++) counts.set(String(k), 0);
      }

      const textAnswers: string[] = [];
      for (const r of responses) {
        const ans = r.answers[q.id];
        if (q.type === 'checkboxes' && Array.isArray(ans)) {
          ans.forEach((a) => counts.set(a, (counts.get(a) || 0) + 1));
        } else if (q.type === 'multiple_choice' || q.type === 'linear_scale') {
          const key = String(ans ?? '');
          if (key) counts.set(key, (counts.get(key) || 0) + 1);
        } else if (typeof ans === 'string' && ans.trim()) {
          textAnswers.push(ans.trim());
        }
      }

      const entries = Array.from(counts.entries()).map(([label, count], idx) => ({
        label,
        count,
        color: GOOGLE_CHART_COLORS[idx % GOOGLE_CHART_COLORS.length],
      }));

      return {
        question: q,
        entries,
        textAnswers,
      };
    });
  }, [questions, responses]);

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
      {/* LEFT: Form Builder & Interviewee Persona */}
      <div className="lg:col-span-5 bg-white border border-zinc-200 rounded-2xl p-4 shadow-sm space-y-4">
        <div className="flex items-center justify-between gap-2 pb-2 border-b border-zinc-100">
          <h3 className="text-sm font-bold text-[#0B2559] flex items-center gap-2">
            <UserCheck className="w-4 h-4 text-[#673AB7]" />
            <span>Thiết lập Câu hỏi &amp; Đối tượng Phỏng vấn</span>
          </h3>
          <span className="text-[11px] font-mono px-2 py-0.5 rounded-full bg-purple-50 text-[#673AB7] font-semibold">
            Google Form AI
          </span>
        </div>

        {/* Form Title & Desc */}
        <div className="space-y-2">
          <label className="block text-[11px] font-semibold text-zinc-600">
            Tiêu đề biểu mẫu (Google Form Title)
          </label>
          <input
            type="text"
            value={formTitle}
            onChange={(e) => setFormTitle(e.target.value)}
            className="w-full px-3 py-1.5 text-xs font-semibold border border-zinc-200 rounded-lg focus:outline-none focus:border-[#673AB7]"
          />
          <input
            type="text"
            value={formDescription}
            onChange={(e) => setFormDescription(e.target.value)}
            placeholder="Mô tả biểu mẫu..."
            className="w-full px-3 py-1.5 text-xs text-zinc-600 border border-zinc-200 rounded-lg focus:outline-none focus:border-[#673AB7]"
          />
        </div>

        {/* Target Interviewee Profile */}
        <div className="p-3 rounded-xl bg-purple-50/60 border border-purple-200/80 space-y-2">
          <label className="block text-xs font-bold text-[#4A148C]">
            Đối tượng phỏng vấn (AI sẽ nhập vai đối tượng này)
          </label>
          <textarea
            value={intervieweeProfile}
            onChange={(e) => setIntervieweeProfile(e.target.value)}
            rows={3}
            placeholder="VD: Nhân viên văn phòng 25–35 tuổi tại Hà Nội, thu nhập 15–25 triệu, thường mua sắm trên Shopee..."
            className="w-full px-3 py-2 text-xs bg-white border border-purple-200 rounded-lg focus:outline-none focus:border-[#673AB7]"
          />
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-[#4A148C]">Số phiếu trả lời:</span>
            <select
              value={respondentCount}
              onChange={(e) => setRespondentCount(Number(e.target.value))}
              className="px-2.5 py-1 rounded-lg border border-purple-200 bg-white font-semibold text-[#4A148C]"
            >
              <option value={1}>1 người (Phỏng vấn đơn)</option>
              <option value={5}>5 người</option>
              <option value={15}>15 người</option>
              <option value={30}>30 người</option>
              <option value={50}>50 người</option>
              <option value={100}>100 người</option>
            </select>
          </div>
        </div>

        {/* Questions List */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-slate-700">
              Danh sách câu hỏi ({questions.length})
            </span>
          </div>
          <div className="space-y-1.5 max-h-[220px] overflow-y-auto pr-1">
            {questions.map((q, idx) => (
              <div
                key={q.id}
                className="flex items-start justify-between gap-2 p-2.5 rounded-xl border border-zinc-200 bg-zinc-50/50 text-xs"
              >
                <div className="min-w-0">
                  <div className="font-semibold text-slate-800 truncate">
                    {idx + 1}. {q.title}
                  </div>
                  <div className="text-[10.5px] text-zinc-500 mt-0.5">
                    {q.type === 'multiple_choice'
                      ? `Trắc nghiệm (${q.options.length} lựa chọn)`
                      : q.type === 'checkboxes'
                      ? `Hộp kiểm (${q.options.length} lựa chọn)`
                      : q.type === 'linear_scale'
                      ? `Thang đo ${q.scaleMin || 1}–${q.scaleMax || 5}`
                      : q.type === 'short_answer'
                      ? 'Trả lời ngắn'
                      : 'Đoạn văn'}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => handleRemoveQuestion(q.id)}
                  className="text-zinc-400 hover:text-rose-600 p-1 shrink-0"
                  title="Xoá câu hỏi"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        </div>

        {/* Add Question Box */}
        <div className="p-3 rounded-xl border border-zinc-200 bg-zinc-50/70 space-y-2">
          <div className="text-[11px] font-bold text-slate-700">+ Thêm câu hỏi mới</div>
          <input
            type="text"
            value={newQTitle}
            onChange={(e) => setNewQTitle(e.target.value)}
            placeholder="Nhập nội dung câu hỏi..."
            className="w-full px-2.5 py-1.5 text-xs bg-white border border-zinc-200 rounded-lg"
          />
          <div className="flex items-center gap-2">
            <select
              value={newQType}
              onChange={(e) =>
                setNewQType(e.target.value as GoogleFormQuestionType)
              }
              className="flex-1 px-2.5 py-1.5 text-xs bg-white border border-zinc-200 rounded-lg"
            >
              <option value="multiple_choice">Trắc nghiệm (1 chọn)</option>
              <option value="checkboxes">Hộp kiểm (Nhiều chọn)</option>
              <option value="linear_scale">Thang đo tuyến tính (1–5)</option>
              <option value="short_answer">Trả lời ngắn</option>
              <option value="paragraph">Đoạn văn (Mở)</option>
            </select>
            <button
              type="button"
              onClick={handleAddQuestion}
              className="btn-press px-3 py-1.5 text-xs font-bold rounded-lg bg-slate-800 hover:bg-slate-900 text-white inline-flex items-center gap-1"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Thêm</span>
            </button>
          </div>
          {(newQType === 'multiple_choice' || newQType === 'checkboxes') && (
            <textarea
              value={newQOptionsRaw}
              onChange={(e) => setNewQOptionsRaw(e.target.value)}
              rows={3}
              placeholder="Mỗi lựa chọn 1 dòng..."
              className="w-full px-2.5 py-1.5 text-[11px] bg-white border border-zinc-200 rounded-lg"
            />
          )}
        </div>

        {errorMsg && (
          <div className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">
            {errorMsg}
          </div>
        )}

        <button
          type="button"
          disabled={running || questions.length === 0}
          onClick={() => void handleRunAiInterview()}
          className="btn-press w-full py-2.5 px-4 rounded-xl bg-[#673AB7] hover:bg-[#5E35B1] text-white font-bold text-xs shadow-sm disabled:opacity-40 inline-flex items-center justify-center gap-2"
        >
          {running ? (
            <Loader2 className="w-4 h-4 animate-spin" />
          ) : (
            <Sparkles className="w-4 h-4 text-amber-300" />
          )}
          <span>
            {running
              ? 'AI đang nhập vai & điền Google Form...'
              : `Chạy AI Trả lời (${respondentCount} phiếu Google Form)`}
          </span>
        </button>
      </div>

      {/* RIGHT: Authentic Google Forms UI */}
      <div className="lg:col-span-7 rounded-2xl bg-[#F0EBF8] border border-[#DADCE0] p-4 sm:p-6 min-h-[680px]">
        <div className="max-w-[680px] mx-auto space-y-3">
          {/* Google Forms Header Card with Purple Top Stripe */}
          <div className="bg-white rounded-lg border border-[#DADCE0] overflow-hidden shadow-2xs">
            <div className="h-2.5 bg-[#673AB7]" />
            <div className="p-5 sm:p-6 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="text-[22px] font-normal text-[#202124] leading-tight">
                    {responses.length > 0
                      ? `${responses.length} câu trả lời`
                      : formTitle}
                  </div>
                  <p className="text-xs text-[#5F6368] mt-1">
                    {responses.length > 0 ? formTitle : formDescription}
                  </p>
                </div>

                {responses.length > 0 && (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleExportGoogleSheetsCsv}
                      className="btn-press inline-flex items-center gap-1.5 px-3 py-1.5 rounded border border-[#DADCE0] hover:bg-[#F8F9FA] text-xs font-medium text-[#137333]"
                    >
                      <FileSpreadsheet className="w-4 h-4 text-[#0F9D58]" />
                      <span>Xuất trang tính (.CSV)</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const summaryText = questionSummaries
                          .map((s, idx) => {
                            if (s.textAnswers.length > 0) {
                              return `${idx + 1}. ${s.question.title}\n${s.textAnswers
                                .map((t) => `- ${t}`)
                                .join('\n')}`;
                            }
                            const tot = s.entries.reduce((a, b) => a + b.count, 0) || 1;
                            return `${idx + 1}. ${s.question.title}\n${s.entries
                              .map(
                                (e) =>
                                  `- ${e.label}: ${e.count} (${Math.round(
                                    (e.count / tot) * 1000
                                  ) / 10}%)`
                              )
                              .join('\n')}`;
                          })
                          .join('\n\n');
                        void navigator.clipboard.writeText(summaryText);
                        onToast('Đã copy toàn bộ tóm tắt kết quả Google Form!');
                      }}
                      className="btn-press inline-flex items-center gap-1 px-2.5 py-1.5 rounded border border-[#DADCE0] hover:bg-[#F8F9FA] text-xs text-[#5F6368]"
                      title="Copy tóm tắt"
                    >
                      <Copy className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
              </div>

              {/* Google Forms 3-Tab Switcher */}
              {responses.length > 0 && (
                <div className="flex items-center justify-center border-t border-[#DADCE0] -mx-6 -mb-6 pt-1">
                  {[
                    { key: 'summary' as const, label: 'Tóm tắt' },
                    { key: 'question' as const, label: 'Câu hỏi' },
                    { key: 'individual' as const, label: 'Cá nhân' },
                  ].map((tab) => {
                    const active = gFormTab === tab.key;
                    return (
                      <button
                        key={tab.key}
                        type="button"
                        onClick={() => setGFormTab(tab.key)}
                        className={`px-6 py-3 text-[13px] font-medium border-b-[3px] transition-colors ${
                          active
                            ? 'border-[#673AB7] text-[#673AB7]'
                            : 'border-transparent text-[#5F6368] hover:text-[#202124]'
                        }`}
                      >
                        {tab.label}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* Empty / Preview State before running */}
          {responses.length === 0 ? (
            <div className="space-y-3">
              {questions.map((q) => (
                <div
                  key={q.id}
                  className="bg-white rounded-lg border border-[#DADCE0] p-5 space-y-3"
                >
                  <div className="text-[15px] font-normal text-[#202124]">
                    {q.title}
                    {q.required && <span className="text-[#D93025] ml-1">*</span>}
                  </div>
                  {(q.type === 'multiple_choice' || q.type === 'checkboxes') && (
                    <div className="space-y-2">
                      {q.options.map((opt) => (
                        <div
                          key={opt}
                          className="flex items-center gap-3 text-[13px] text-[#202124]"
                        >
                          <span
                            className={`w-4 h-4 border-2 border-[#5F6368] inline-block ${
                              q.type === 'multiple_choice' ? 'rounded-full' : 'rounded-xs'
                            }`}
                          />
                          <span>{opt}</span>
                        </div>
                      ))}
                    </div>
                  )}
                  {q.type === 'linear_scale' && (
                    <div className="flex items-center justify-between gap-2 pt-2 text-xs text-[#5F6368]">
                      <span>{q.scaleMinLabel || q.scaleMin || 1}</span>
                      <div className="flex items-center gap-4">
                        {[1, 2, 3, 4, 5].map((n) => (
                          <div key={n} className="flex flex-col items-center gap-1">
                            <span>{n}</span>
                            <span className="w-4 h-4 rounded-full border-2 border-[#5F6368] inline-block" />
                          </div>
                        ))}
                      </div>
                      <span>{q.scaleMaxLabel || q.scaleMax || 5}</span>
                    </div>
                  )}
                  {(q.type === 'short_answer' || q.type === 'paragraph') && (
                    <div className="border-b border-dotted border-[#DADCE0] pb-1.5 text-xs text-[#80868B]">
                      Câu trả lời của bạn
                    </div>
                  )}
                </div>
              ))}
            </div>
          ) : gFormTab === 'summary' ? (
            /* GOOGLE FORMS SUMMARY VIEW */
            <div className="space-y-3">
              {questionSummaries.map((sum) => {
                const { question, entries, textAnswers } = sum;
                const total = entries.reduce((a, b) => a + b.count, 0);
                const maxBarCount = Math.max(1, ...entries.map((e) => e.count));

                return (
                  <div
                    key={question.id}
                    className="bg-white rounded-lg border border-[#DADCE0] p-5 sm:p-6 space-y-4"
                  >
                    <div>
                      <div className="text-[15px] font-normal text-[#202124]">
                        {question.title}
                      </div>
                      <div className="text-xs text-[#5F6368] mt-0.5">
                        {responses.length} câu trả lời
                      </div>
                    </div>

                    {question.type === 'multiple_choice' && (
                      <div className="flex flex-col sm:flex-row items-center gap-6 pt-1">
                        <svg
                          viewBox="0 0 168 168"
                          className="w-[168px] h-[168px] shrink-0"
                        >
                          {buildPieSlices(entries).map((slice) => (
                            <path
                              key={slice.label}
                              d={slice.d}
                              fill={slice.color}
                              stroke="#ffffff"
                              strokeWidth="1.5"
                            >
                              <title>
                                {slice.label}: {slice.count} ({slice.pct}%)
                              </title>
                            </path>
                          ))}
                        </svg>
                        <div className="flex-1 space-y-1.5 w-full">
                          {entries.map((e) => {
                            const pct = total > 0 ? Math.round((e.count / total) * 1000) / 10 : 0;
                            return (
                              <div
                                key={e.label}
                                className="flex items-center justify-between gap-2 text-xs text-[#202124]"
                              >
                                <div className="flex items-center gap-2 min-w-0">
                                  <span
                                    className="w-2.5 h-2.5 rounded-full shrink-0"
                                    style={{ backgroundColor: e.color }}
                                  />
                                  <span className="truncate">{e.label}</span>
                                </div>
                                <span className="font-mono text-[11px] text-[#5F6368] shrink-0">
                                  {e.count} ({pct}%)
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {(question.type === 'checkboxes' ||
                      question.type === 'linear_scale') && (
                      <div className="space-y-2.5 pt-1">
                        {entries.map((e) => {
                          const pct =
                            responses.length > 0
                              ? Math.round((e.count / responses.length) * 1000) / 10
                              : 0;
                          const widthPct = Math.round((e.count / maxBarCount) * 100);
                          return (
                            <div key={e.label} className="space-y-1">
                              <div className="flex items-center justify-between text-xs text-[#202124]">
                                <span>{e.label}</span>
                                <span className="font-mono text-[11px] text-[#5F6368]">
                                  {e.count} ({pct}%)
                                </span>
                              </div>
                              <div className="h-5 w-full bg-[#F1F3F4] rounded-xs overflow-hidden">
                                <div
                                  className="h-full bg-[#673AB7] transition-all"
                                  style={{ width: `${widthPct}%` }}
                                />
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {(question.type === 'short_answer' ||
                      question.type === 'paragraph') && (
                      <div className="space-y-1.5 max-h-[240px] overflow-y-auto pr-1">
                        {textAnswers.map((txt, idx) => (
                          <div
                            key={idx}
                            className="bg-[#F8F9FA] rounded px-3 py-2 text-[13px] text-[#202124] leading-relaxed"
                          >
                            {txt}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          ) : gFormTab === 'question' ? (
            /* GOOGLE FORMS QUESTION TAB */
            <div className="space-y-3">
              <div className="bg-white rounded-lg border border-[#DADCE0] p-4 flex items-center justify-between gap-3">
                <select
                  value={selectedQuestionIdx}
                  onChange={(e) => setSelectedQuestionIdx(Number(e.target.value))}
                  className="flex-1 text-sm text-[#202124] border border-[#DADCE0] rounded px-3 py-1.5 bg-white"
                >
                  {questions.map((q, idx) => (
                    <option key={q.id} value={idx}>
                      {idx + 1}. {q.title}
                    </option>
                  ))}
                </select>
              </div>

              {activeQuestion && (
                <div className="space-y-2">
                  {responses.map((r) => {
                    const ans = r.answers[activeQuestion.id];
                    const display = Array.isArray(ans)
                      ? ans.join(', ')
                      : String(ans ?? '');
                    return (
                      <div
                        key={r.id}
                        className="bg-white rounded-lg border border-[#DADCE0] p-4 space-y-1"
                      >
                        <div className="text-[11px] text-[#5F6368] flex items-center justify-between">
                          <span>{r.respondentLabel}</span>
                          <span>{r.submittedAt}</span>
                        </div>
                        <div className="text-sm text-[#202124]">{display}</div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          ) : (
            /* GOOGLE FORMS INDIVIDUAL TAB */
            <div className="space-y-3">
              <div className="bg-white rounded-lg border border-[#DADCE0] px-5 py-3 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-sm text-[#202124]">
                  <button
                    type="button"
                    disabled={individualIdx <= 0}
                    onClick={() => setIndividualIdx((i) => Math.max(0, i - 1))}
                    className="p-1 rounded hover:bg-[#F1F3F4] disabled:opacity-30"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <span className="font-mono text-xs">
                    {individualIdx + 1} trong số {responses.length}
                  </span>
                  <button
                    type="button"
                    disabled={individualIdx >= responses.length - 1}
                    onClick={() =>
                      setIndividualIdx((i) =>
                        Math.min(responses.length - 1, i + 1)
                      )
                    }
                    className="p-1 rounded hover:bg-[#F1F3F4] disabled:opacity-30"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
                {activeIndividual && (
                  <span className="text-xs text-[#5F6368]">
                    {activeIndividual.respondentLabel} · {activeIndividual.submittedAt}
                  </span>
                )}
              </div>

              {activeIndividual &&
                questions.map((q) => {
                  const ans = activeIndividual.answers[q.id];
                  return (
                    <div
                      key={q.id}
                      className="bg-white rounded-lg border border-[#DADCE0] p-5 space-y-2.5"
                    >
                      <div className="text-[15px] text-[#202124]">
                        {q.title}
                        {q.required && <span className="text-[#D93025] ml-1">*</span>}
                      </div>

                      {q.type === 'multiple_choice' && (
                        <div className="space-y-2">
                          {q.options.map((opt) => {
                            const checked = ans === opt;
                            return (
                              <div
                                key={opt}
                                className="flex items-center gap-3 text-[13px] text-[#202124]"
                              >
                                <span
                                  className={`w-4 h-4 rounded-full border-2 flex items-center justify-center ${
                                    checked ? 'border-[#673AB7]' : 'border-[#5F6368]'
                                  }`}
                                >
                                  {checked && (
                                    <span className="w-2 h-2 rounded-full bg-[#673AB7]" />
                                  )}
                                </span>
                                <span className={checked ? 'font-medium' : 'text-[#5F6368]'}>
                                  {opt}
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      )}

                      {q.type === 'checkboxes' && (
                        <div className="space-y-2">
                          {q.options.map((opt) => {
                            const checked = Array.isArray(ans) && ans.includes(opt);
                            return (
                              <div
                                key={opt}
                                className="flex items-center gap-3 text-[13px] text-[#202124]"
                              >
                                <span
                                  className={`w-4 h-4 rounded-xs border-2 flex items-center justify-center text-[10px] font-bold ${
                                    checked
                                      ? 'border-[#673AB7] bg-[#673AB7] text-white'
                                      : 'border-[#5F6368]'
                                  }`}
                                >
                                  {checked ? '✓' : ''}
                                </span>
                                <span className={checked ? 'font-medium' : 'text-[#5F6368]'}>
                                  {opt}
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      )}

                      {q.type === 'linear_scale' && (
                        <div className="flex items-center justify-between gap-2 pt-1 text-xs text-[#5F6368]">
                          <span>{q.scaleMinLabel || q.scaleMin || 1}</span>
                          <div className="flex items-center gap-4">
                            {[1, 2, 3, 4, 5].map((n) => {
                              const checked = Number(ans) === n;
                              return (
                                <div key={n} className="flex flex-col items-center gap-1">
                                  <span>{n}</span>
                                  <span
                                    className={`w-4 h-4 rounded-full border-2 flex items-center justify-center ${
                                      checked ? 'border-[#673AB7]' : 'border-[#5F6368]'
                                    }`}
                                  >
                                    {checked && (
                                      <span className="w-2 h-2 rounded-full bg-[#673AB7]" />
                                    )}
                                  </span>
                                </div>
                              );
                            })}
                          </div>
                          <span>{q.scaleMaxLabel || q.scaleMax || 5}</span>
                        </div>
                      )}

                      {(q.type === 'short_answer' || q.type === 'paragraph') && (
                        <div className="bg-[#F8F9FA] rounded px-3 py-2 text-[13px] text-[#202124]">
                          {String(ans ?? '')}
                        </div>
                      )}
                    </div>
                  );
                })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
