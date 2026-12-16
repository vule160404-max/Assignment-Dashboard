import { useEffect, useMemo, useRef, useState, type ClipboardEvent } from 'react';
import {
  ArrowDown,
  ArrowUp,
  BarChart3,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ClipboardPaste,
  Copy,
  CopyPlus,
  Edit3,
  FileSpreadsheet,
  Loader2,
  Plus,
  RotateCcw,
  Send,
  Sparkles,
  Table2,
  Trash2,
  UserCheck,
  X,
} from 'lucide-react';
import { copyTextToClipboard } from '../../lib/utils';
import {
  callAiChatbot,
  loadAiChatbotSettings,
  resolveEffectiveWriterConfig,
  syncServerAiKeysStatus,
} from '../../lib/aiWriterClient';
import {
  buildPieSlices,
  computeScaleStats,
  DEFAULT_FORM_QUESTIONS,
  formatAnswerDisplay,
  GOOGLE_CHART_COLORS,
  GOOGLE_FORM_THEMES,
  GoogleFormAnswerValue,
  GoogleFormQuestion,
  GoogleFormQuestionType,
  GoogleFormResponseRow,
  parseBulkSurveyTextToQuestions,
  parseJsonPayload,
  parseSingleQuestionPaste,
  QUESTION_TYPE_LABELS,
  RawAiRespondentRow,
} from './googleFormHelpers';

const GFORM_SIMULATOR_STORAGE_KEY = 'assigntrack_gform_simulator_v1';
const GFORM_SCHEMA_STORAGE_KEY = 'assigntrack_gform_schema_v1';

const DEFAULT_GFORM_TITLE =
  'Khảo sát trải nghiệm sử dụng AI hỗ trợ viết bài học thuật của sinh viên';
const DEFAULT_GFORM_DESC =
  'Biểu mẫu thu thập dữ liệu nghiên cứu khoa học (thời gian hoàn thành ~3 phút). Mọi thông tin được bảo mật.';
const DEFAULT_INTERVIEWEE_PROFILE =
  'Sinh viên đại học năm 2–4 tại Việt Nam (chuyên ngành Kinh tế, Ngôn ngữ Anh, CNTT), thường dùng ChatGPT/Gemini/Grammarly để kiểm tra ngữ pháp và lên dàn ý bài tiểu luận tiếng Anh.';

const EXTERNAL_CHATBOT_SURVEY_PROMPT = `Bạn là chuyên gia thiết kế bảng hỏi khảo sát Google Form. Hãy sắp xếp lại thứ tự logic, trau chuốt câu chữ tự nhiên và chuẩn hóa toàn bộ câu hỏi + đáp án bên dưới theo ĐÚNG cấu trúc văn bản để tôi dán trực tiếp vào công cụ nhập khảo sát.

QUY TẮC BẮT BUỘC:
1. Chia theo các phần logic (PHẦN 1: THÔNG TIN CHUNG, PHẦN 2: THÓI QUEN / TRẢI NGHIỆM, PHẦN 3: MỨC GIÁ / ĐÁNH GIÁ, PHẦN 4: CÁC YẾU TỐ ẢNH HƯỞNG & GÓP Ý).
2. Đánh số liên tục: "Câu 1. ...", "Câu 2. ...".
3. KHÔNG ghi "(Trắc nghiệm):" hay "(Hộp kiểm):" ở ĐẦU câu hỏi. Chỉ đặt nhãn loại câu hỏi ở CUỐI câu trong ngoặc đơn theo đúng 1 trong các mẫu sau:
   - (Trắc nghiệm - 1 lựa chọn)
   - (Hộp kiểm - Chọn tối đa 3 phương án)
   - (Menu thả xuống)
   - (Thang đo tuyến tính)
   - (Lưới trắc nghiệm)
   - (Đoạn văn)
   - (Trả lời ngắn)
4. Nếu là câu hỏi không bắt buộc, thêm (Không bắt buộc) ngay sau "Câu X.".
5. TUYỆT ĐỐI KHÔNG để ghi chú mục đích nghiên cứu của tác giả vào trong nội dung câu hỏi (ví dụ KHÔNG viết "(Dùng để tách 2 phân khúc)" hay "(Chứng minh khả năng tiếp cận...)"). Câu hỏi phải viết trực tiếp, lịch sự với người trả lời khảo sát.
6. Mỗi phương án trả lời viết trên 1 dòng riêng ngay dưới câu hỏi. KHÔNG đánh số 1, 2, 3 hay A, B, C ở đầu phương án.
7. Với câu hỏi (Lưới trắc nghiệm), trình bày đúng 2 mục con:
   Các hàng:
   [từng hàng trên 1 dòng]
   Các cột:
   [từng cột trên 1 dòng]
8. Chỉ trả về nguyên khối văn bản thuần (Plain Text) đúng định dạng trên để tôi copy-paste 1 lần, không giải thích dài dòng.

NỘI DUNG / ĐỀ TÀI / CÂU HỎI THÔ CỦA TÔI:
[DÁN ĐỀ TÀI HOẶC CÂU HỎI THÔ CỦA BẠN VÀO ĐÂY]`;

interface PersistedGFormSimulatorState {
  formTitle?: string;
  formDescription?: string;
  themeId?: string;
  collectEmail?: boolean;
  acceptingResponses?: boolean;
  questions?: GoogleFormQuestion[];
  intervieweeProfile?: string;
  respondentCount?: number;
  appendMode?: 'replace' | 'append';
  mainMode?: 'form' | 'responses';
  gFormTab?: 'summary' | 'question' | 'individual';
  responses?: GoogleFormResponseRow[];
}

function loadSavedGFormState(): PersistedGFormSimulatorState {
  if (typeof window === 'undefined') return {};
  try {
    const schemaRaw = window.localStorage.getItem(GFORM_SCHEMA_STORAGE_KEY);
    const legacyRaw = window.localStorage.getItem(GFORM_SIMULATOR_STORAGE_KEY);
    const schemaParsed = schemaRaw
      ? (JSON.parse(schemaRaw) as PersistedGFormSimulatorState)
      : null;
    const legacyParsed = legacyRaw
      ? (JSON.parse(legacyRaw) as PersistedGFormSimulatorState)
      : null;
    return {
      ...(legacyParsed && typeof legacyParsed === 'object' ? legacyParsed : {}),
      ...(schemaParsed && typeof schemaParsed === 'object' ? schemaParsed : {}),
    };
  } catch {
    return {};
  }
}

interface GoogleFormSimulatorPanelProps {
  onToast: (msg: string) => void;
  likertMax?: 5 | 7;
  onImportToDataLab?: (payload: {
    title: string;
    demographics?: Array<{ key: string; label: string; options: string[] }>;
    constructs: any[];
    rows: Record<string, any>[];
    likertMax: 5 | 7;
  }) => void;
}

function getScaleRange(q: GoogleFormQuestion): number[] {
  const min = q.scaleMin ?? 1;
  const max = q.scaleMax ?? 5;
  const arr: number[] = [];
  for (let n = min; n <= max; n++) arr.push(n);
  return arr;
}

function normalizeTextKey(raw: string): string {
  return raw.toLowerCase().replace(/\s+/g, ' ').trim();
}

/**
 * Produces varied, non-cloned open-ended responses when synthesizing beyond available
 * AI samples or when AI returns duplicate phrasing for different respondents.
 */
function synthesizeUniqueOpenText(
  baseText: string,
  pool: string[],
  idx: number,
  usedSet: Set<string>,
  isParagraph: boolean
): string {
  const cleanBase = baseText.trim();
  if (cleanBase && !usedSet.has(normalizeTextKey(cleanBase))) {
    usedSet.add(normalizeTextKey(cleanBase));
    return cleanBase;
  }

  const uniquePool = Array.from(new Set(pool.map((p) => p.trim()).filter(Boolean)));
  const leadIns = isParagraph
    ? [
        'Theo trải nghiệm thực tế của tôi,',
        'Ở góc độ cá nhân khi làm bài trên lớp,',
        'Từ quá trình tự học gần đây,',
        'Với khối lượng bài tập học kỳ hiện tại,',
        'Nhìn từ thói quen ôn tập của nhóm tôi,',
        'Trong các môn chuyên ngành gần đây,',
      ]
    : [
        'Cá nhân tôi thấy',
        'Thường thì',
        'Theo tôi,',
        'Điểm rõ nhất là',
        'Thực tế là',
        'Với tôi,',
      ];
  const tailInsights = isParagraph
    ? [
        'Tôi vẫn kiểm tra lại nguồn tài liệu gốc trước khi nộp để tránh sai sót.',
        'Mình ưu tiên đối chiếu thêm giáo trình trên lớp cho chắc chắn.',
        'Tuy nhiên vẫn cần rà lại cấu trúc lập luận theo đúng yêu cầu giảng viên.',
        'Nhờ vậy tiết kiệm đáng kể thời gian chỉnh lỗi câu chữ.',
        'Phần trích dẫn vẫn phải tự tra DOI và đối chiếu lại từng dòng.',
      ]
    : [
        'và dễ kiểm soát tiến độ hơn.',
        'nhất là khi gần hạn nộp bài.',
        'giúp câu văn mạch lạc hơn rõ rệt.',
        'nhưng vẫn cần đọc lại kỹ.',
      ];

  const sourceA = uniquePool[idx % Math.max(1, uniquePool.length)] || cleanBase || 'hỗ trợ rà soát ý và ngữ pháp khá nhanh';
  const sourceB =
    uniquePool[(idx * 3 + 1) % Math.max(1, uniquePool.length)] || sourceA;

  const stripLead = (s: string) =>
    s.replace(/^[A-ZÀ-Ỹ]/, (ch) => ch.toLowerCase()).replace(/[.]+$/, '');

  for (let attempt = 0; attempt < 18; attempt++) {
    const lead = leadIns[(idx + attempt * 5) % leadIns.length];
    const tail = tailInsights[(idx + attempt * 3) % tailInsights.length];
    const pick = attempt % 2 === 0 ? sourceA : sourceB;
    const candidate = isParagraph
      ? `${lead} ${stripLead(pick)}. ${tail} (#${idx + 1})`
      : `${lead} ${stripLead(pick)} ${tail} (#${idx + 1})`;
    const key = normalizeTextKey(candidate);
    if (!usedSet.has(key)) {
      usedSet.add(key);
      return candidate;
    }
  }

  const fallback = `${cleanBase || sourceA} (Ý kiến phản hồi #${idx + 1})`;
  usedSet.add(normalizeTextKey(fallback));
  return fallback;
}

export function GoogleFormSimulatorPanel({
  onToast,
  likertMax = 5,
  onImportToDataLab,
}: GoogleFormSimulatorPanelProps) {
  const initialSaved = useMemo(() => loadSavedGFormState(), []);

  const [formTitle, setFormTitle] = useState(
    initialSaved.formTitle || DEFAULT_GFORM_TITLE
  );
  const [formDescription, setFormDescription] = useState(
    initialSaved.formDescription ?? DEFAULT_GFORM_DESC
  );
  const [themeId, setThemeId] = useState<string>(initialSaved.themeId || 'purple');
  const [collectEmail, setCollectEmail] = useState<boolean>(
    Boolean(initialSaved.collectEmail)
  );
  const [acceptingResponses, setAcceptingResponses] = useState<boolean>(
    initialSaved.acceptingResponses !== false
  );
  const [questions, setQuestions] = useState<GoogleFormQuestion[]>(
    Array.isArray(initialSaved.questions) && initialSaved.questions.length > 0
      ? initialSaved.questions
      : DEFAULT_FORM_QUESTIONS
  );
  const [editingQuestionId, setEditingQuestionId] = useState<string | null>(null);
  const [editOptionsRaw, setEditOptionsRaw] = useState('');
  const [editRowsRaw, setEditRowsRaw] = useState('');
  const [editColsRaw, setEditColsRaw] = useState('');
  const [confirmAction, setConfirmAction] = useState<'reset_form' | 'clear_responses' | null>(null);
  const quotaWarnedRef = useRef(false);

  const openInlineEditor = (q: GoogleFormQuestion) => {
    if (editingQuestionId === q.id) {
      setEditingQuestionId(null);
      return;
    }
    setEditingQuestionId(q.id);
    setEditOptionsRaw((q.options || []).join('\n'));
    setEditRowsRaw((q.gridRows || []).join('\n'));
    setEditColsRaw((q.gridColumns || []).join('\n'));
  };

  // Add new question state
  const [newQTitle, setNewQTitle] = useState('');
  const [newQType, setNewQType] = useState<GoogleFormQuestionType>('multiple_choice');
  const [newQOptionsRaw, setNewQOptionsRaw] = useState(
    'Hoàn toàn đồng ý\nĐồng ý\nTrung lập\nKhông đồng ý'
  );
  const [newQRowsRaw, setNewQRowsRaw] = useState('Tiêu chí 1\nTiêu chí 2\nTiêu chí 3');
  const [newQColsRaw, setNewQColsRaw] = useState('Kém\nTrung bình\nKhá\nTốt\nRất tốt');

  // Quick Bulk Paste
  const [showBulkPaste, setShowBulkPaste] = useState(true);
  const [bulkPasteText, setBulkPasteText] = useState('');
  const [copiedExternalPrompt, setCopiedExternalPrompt] = useState(false);
  const bulkParsedQuestions = useMemo(
    () => parseBulkSurveyTextToQuestions(bulkPasteText),
    [bulkPasteText]
  );

  // AI Interviewee Simulation
  const [intervieweeProfile, setIntervieweeProfile] = useState(
    initialSaved.intervieweeProfile || DEFAULT_INTERVIEWEE_PROFILE
  );
  const [respondentCount, setRespondentCount] = useState<number>(
    Number.isFinite(initialSaved.respondentCount)
      ? Number(initialSaved.respondentCount)
      : 15
  );
  const [appendMode, setAppendMode] = useState<'replace' | 'append'>(
    initialSaved.appendMode === 'append' ? 'append' : 'replace'
  );
  const [running, setRunning] = useState(false);
  const [progressLabel, setProgressLabel] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  // Responses & Authentic Google Forms UI Navigation
  const [responses, setResponses] = useState<GoogleFormResponseRow[]>(
    Array.isArray(initialSaved.responses) ? initialSaved.responses : []
  );
  const [mainMode, setMainMode] = useState<'form' | 'responses'>(
    initialSaved.mainMode === 'responses' ? 'responses' : 'form'
  );
  const [gFormTab, setGFormTab] = useState<'summary' | 'question' | 'individual'>(
    initialSaved.gFormTab === 'question' || initialSaved.gFormTab === 'individual'
      ? initialSaved.gFormTab
      : 'summary'
  );
  const [selectedQuestionIdx, setSelectedQuestionIdx] = useState(0);
  const [individualIdx, setIndividualIdx] = useState(0);
  const [showSheetsModal, setShowSheetsModal] = useState(false);

  // Interactive Live Fillable Form State
  const [draftEmail, setDraftEmail] = useState('');
  const [draftAnswers, setDraftAnswers] = useState<Record<string, GoogleFormAnswerValue>>({});
  const [draftOtherText, setDraftOtherText] = useState<Record<string, string>>({});
  const [submittedConfirmation, setSubmittedConfirmation] = useState(false);

  // Persist lightweight Form Schema & Questions IMMEDIATELY so page reload NEVER loses questions
  useEffect(() => {
    try {
      const schemaSnapshot: PersistedGFormSimulatorState = {
        formTitle,
        formDescription,
        themeId,
        collectEmail,
        acceptingResponses,
        questions,
        intervieweeProfile,
        respondentCount,
        appendMode,
        mainMode,
        gFormTab,
      };
      window.localStorage.setItem(
        GFORM_SCHEMA_STORAGE_KEY,
        JSON.stringify(schemaSnapshot)
      );
    } catch {
      // Ignore quota errors
    }
  }, [
    formTitle,
    formDescription,
    themeId,
    collectEmail,
    acceptingResponses,
    questions,
    intervieweeProfile,
    respondentCount,
    appendMode,
    mainMode,
    gFormTab,
  ]);

  // Clamp navigation indices when questions or responses shrink
  useEffect(() => {
    setSelectedQuestionIdx((i) =>
      questions.length === 0 ? 0 : Math.min(i, questions.length - 1)
    );
  }, [questions.length]);

  useEffect(() => {
    setIndividualIdx((i) =>
      responses.length === 0 ? 0 : Math.min(i, responses.length - 1)
    );
  }, [responses.length]);

  useEffect(() => {
    if (!showSheetsModal && !confirmAction) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (confirmAction) setConfirmAction(null);
      else if (showSheetsModal) setShowSheetsModal(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showSheetsModal, confirmAction]);

  // Persist responses separately so large 100+ response sets can never block saving questions
  useEffect(() => {
    const timer = window.setTimeout(() => {
      try {
        window.localStorage.setItem(
          GFORM_SIMULATOR_STORAGE_KEY,
          JSON.stringify({ responses })
        );
      } catch {
        if (!quotaWarnedRef.current) {
          quotaWarnedRef.current = true;
          onToast('Bộ nhớ trình duyệt đã đầy — hãy xuất .CSV để tránh mất dữ liệu phản hồi khi tải lại trang.');
        }
      }
    }, 200);
    return () => window.clearTimeout(timer);
  }, [responses, onToast]);

  const handleResetForm = () => {
    setFormTitle(DEFAULT_GFORM_TITLE);
    setFormDescription(DEFAULT_GFORM_DESC);
    setThemeId('purple');
    setCollectEmail(false);
    setAcceptingResponses(true);
    setQuestions(DEFAULT_FORM_QUESTIONS);
    setIntervieweeProfile(DEFAULT_INTERVIEWEE_PROFILE);
    setRespondentCount(15);
    setAppendMode('replace');
    setResponses([]);
    setDraftAnswers({});
    setDraftOtherText({});
    setDraftEmail('');
    setSubmittedConfirmation(false);
    setMainMode('form');
    setEditingQuestionId(null);
    setErrorMsg('');
    try {
      window.localStorage.removeItem(GFORM_SIMULATOR_STORAGE_KEY);
      window.localStorage.removeItem(GFORM_SCHEMA_STORAGE_KEY);
    } catch {
      // Ignore
    }
    onToast('Đã làm mới Google Form về cấu hình mặc định.');
  };

  const activeTheme = useMemo(
    () => GOOGLE_FORM_THEMES.find((t) => t.id === themeId) || GOOGLE_FORM_THEMES[0],
    [themeId]
  );

  const ensureAiConfigured = async () => {
    const settings = loadAiChatbotSettings();
    const { profile } = resolveEffectiveWriterConfig(settings);
    if (!profile.apiKey.trim()) {
      const serverStatus = await syncServerAiKeysStatus();
      if (!serverStatus[profile.provider]) {
        const msg = 'Chưa cấu hình API Key trong tab AI Writer Studio.';
        setErrorMsg(msg);
        onToast(msg);
        return null;
      }
    }
    return profile;
  };

  const handleAddQuestion = () => {
    const title = newQTitle.trim();
    if (!title) {
      onToast('Vui lòng nhập nội dung câu hỏi.');
      return;
    }
    const parsedOptions = newQOptionsRaw
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);
    const parsedRows = newQRowsRaw
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);
    const parsedCols = newQColsRaw
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);

    const needsOpts =
      newQType === 'multiple_choice' ||
      newQType === 'checkboxes' ||
      newQType === 'dropdown';
    const needsGrid =
      newQType === 'multiple_choice_grid' || newQType === 'checkbox_grid';

    const q: GoogleFormQuestion = {
      id: `q_${Date.now()}`,
      title,
      type: newQType,
      required: true,
      options: needsOpts
        ? parsedOptions.length > 0
          ? parsedOptions
          : ['Lựa chọn 1', 'Lựa chọn 2']
        : [],
      allowOther: false,
      scaleMin: newQType === 'linear_scale' ? 1 : undefined,
      scaleMax: newQType === 'linear_scale' ? 5 : undefined,
      scaleMinLabel: newQType === 'linear_scale' ? 'Hoàn toàn không đồng ý' : undefined,
      scaleMaxLabel: newQType === 'linear_scale' ? 'Hoàn toàn đồng ý' : undefined,
      gridRows: needsGrid
        ? parsedRows.length > 0
          ? parsedRows
          : ['Tiêu chí 1', 'Tiêu chí 2']
        : undefined,
      gridColumns: needsGrid
        ? parsedCols.length > 0
          ? parsedCols
          : ['Kém', 'Trung bình', 'Khá', 'Tốt', 'Rất tốt']
        : undefined,
    };

    setQuestions((prev) => [...prev, q]);
    setNewQTitle('');
    onToast('Đã thêm câu hỏi vào Google Form.');
  };

  const handleSmartTitlePaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const pasted = e.clipboardData.getData('text');
    if (!pasted || !pasted.includes('\n')) return;
    const parsed = parseSingleQuestionPaste(pasted);
    if (!parsed) return;
    e.preventDefault();
    setNewQTitle(parsed.title);
    setNewQType(parsed.type);
    if (parsed.optionsRaw) setNewQOptionsRaw(parsed.optionsRaw);
    if (parsed.rowsRaw) setNewQRowsRaw(parsed.rowsRaw);
    if (parsed.colsRaw) setNewQColsRaw(parsed.colsRaw);
    onToast('Đã tự tách câu hỏi & các lựa chọn trả lời từ nội dung dán!');
  };

  const handleApplyBulkPaste = (mode: 'append' | 'replace') => {
    if (bulkParsedQuestions.length === 0) {
      onToast('Chưa nhận diện được câu hỏi nào từ văn bản đã dán.');
      return;
    }
    if (mode === 'replace') {
      setQuestions(bulkParsedQuestions);
      setResponses([]);
      setEditingQuestionId(null);
      onToast(`Đã thay thế bằng ${bulkParsedQuestions.length} câu hỏi từ văn bản dán.`);
    } else {
      setQuestions((prev) => [...prev, ...bulkParsedQuestions]);
      onToast(`Đã thêm ${bulkParsedQuestions.length} câu hỏi vào cuối danh sách.`);
    }
    setBulkPasteText('');
    setShowBulkPaste(false);
  };

  const handleUpdateQuestion = (id: string, patch: Partial<GoogleFormQuestion>) => {
    setQuestions((prev) => prev.map((q) => (q.id === id ? { ...q, ...patch } : q)));
  };

  const handleMoveQuestion = (idx: number, dir: -1 | 1) => {
    const nextIdx = idx + dir;
    if (nextIdx < 0 || nextIdx >= questions.length) return;
    setQuestions((prev) => {
      const copy = [...prev];
      const [item] = copy.splice(idx, 1);
      copy.splice(nextIdx, 0, item);
      return copy;
    });
  };

  const handleDuplicateQuestion = (q: GoogleFormQuestion, idx: number) => {
    const clone: GoogleFormQuestion = {
      ...q,
      id: `q_${Date.now()}`,
      title: `${q.title} (Bản sao)`,
      options: [...q.options],
      gridRows: q.gridRows ? [...q.gridRows] : undefined,
      gridColumns: q.gridColumns ? [...q.gridColumns] : undefined,
    };
    setQuestions((prev) => {
      const copy = [...prev];
      copy.splice(idx + 1, 0, clone);
      return copy;
    });
    onToast('Đã nhân bản câu hỏi.');
  };

  const handleRemoveQuestion = (id: string) => {
    setQuestions((prev) => prev.filter((q) => q.id !== id));
    if (editingQuestionId === id) setEditingQuestionId(null);
  };

  const handleCopyExternalPrompt = async () => {
    const ok = await copyTextToClipboard(EXTERNAL_CHATBOT_SURVEY_PROMPT);
    if (ok) {
      setCopiedExternalPrompt(true);
      onToast('Đã copy Prompt chuẩn! Hãy dán vào ChatGPT / Gemini / Claude bên ngoài rồi copy kết quả dán vào ô bên dưới.');
      window.setTimeout(() => setCopiedExternalPrompt(false), 2500);
    } else {
      onToast('Không thể copy tự động. Vui lòng thử lại.');
    }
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

    const profile = await ensureAiConfigured();
    if (!profile) return;

    setRunning(true);
    setErrorMsg('');
    setProgressLabel('Đang chuẩn bị kịch bản phỏng vấn...');

    const CHUNK_SIZE = respondentCount > 20 ? 25 : Math.min(10, Math.max(1, respondentCount));
    const maxAiChunks = 4;
    const targetTotalAiRows = Math.min(CHUNK_SIZE * maxAiChunks, Math.max(1, respondentCount));
    const questionSpec = questions.map((q, idx) => ({
      index: idx + 1,
      id: q.id,
      title: q.title,
      type: q.type,
      options: q.options,
      allowOther: q.allowOther,
      scaleRange: q.type === 'linear_scale' ? [q.scaleMin ?? 1, q.scaleMax ?? 5] : undefined,
      gridRows: q.gridRows,
      gridColumns: q.gridColumns,
    }));

    const buildPromptsForBatch = (batchCount: number, offset: number) => {
      const systemPrompt = `You are role-playing as real survey interviewees/respondents completing a Google Form.
Strict rules:
1. Adopt the exact demographic, mindset, vocabulary, and realistic opinions of the target interviewee profile.
2. Generate ${batchCount} distinct, realistic individual respondents (#${offset + 1} to #${offset + batchCount}, with natural variance—do NOT give identical robotic answers or repeat open-ended wording).
3. Answer formats by question type:
   - "multiple_choice" / "dropdown": ONE exact string from "options" (or "Khác: <short text>" rarely if allowOther is true).
   - "checkboxes": array of 1–3 exact strings from "options".
   - "linear_scale": integer between scaleRange[0] and scaleRange[1].
   - "multiple_choice_grid": object mapping EVERY row in "gridRows" to ONE exact column string from "gridColumns".
   - "checkbox_grid": object mapping EVERY row in "gridRows" to an array of 1–2 exact column strings from "gridColumns".
   - "short_answer": 1 concise natural sentence/phrase unique to this respondent.
   - "paragraph": 2–3 natural sentences with authentic human nuance unique to this respondent.
   - "date": "YYYY-MM-DD" realistic date.
4. JSON SAFETY: Return ONLY valid RFC-8259 JSON (no markdown fences, no trailing commas, no comments). Inside string values, NEVER use raw unescaped double quotes " (use single quotes ' instead) and NEVER put raw line breaks.
{
  "responses": [
    {
      "respondentLabel": "Người trả lời #${offset + 1} (VD: SV Năm 3 - NNA)",${
        collectEmail ? '\n      "respondentEmail": "example@gmail.com",' : ''
      }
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

NUMBER OF RESPONDENTS IN THIS BATCH: ${batchCount} (Starting at #${offset + 1})

QUESTIONS (answer every question id):
${JSON.stringify(questionSpec, null, 2)}`;

      return { systemPrompt, userPrompt };
    };

    try {
      const aiRows: RawAiRespondentRow[] = [];
      const totalBatches = Math.ceil(targetTotalAiRows / CHUNK_SIZE);

      for (let offset = 0; offset < targetTotalAiRows; offset += CHUNK_SIZE) {
        const batchIdx = Math.floor(offset / CHUNK_SIZE) + 1;
        const batchCount = Math.min(CHUNK_SIZE, targetTotalAiRows - offset);
        setProgressLabel(
          `Đang sinh đợt ${batchIdx}/${totalBatches} (${aiRows.length}/${targetTotalAiRows} phiếu)...`
        );

        const { systemPrompt, userPrompt } = buildPromptsForBatch(batchCount, offset);
        let batchParsed: RawAiRespondentRow[] = [];
        let lastBatchErr: unknown = null;

        for (let attempt = 0; attempt < 2; attempt++) {
          try {
            const raw = await callAiChatbot({
              profile,
              systemPrompt,
              userPrompt,
              enableWebSearch: false,
              maxOutputTokens: batchCount > 12 ? 7500 : 4500,
              reasoningEffort: 'low',
            });
            const parsed = parseJsonPayload(raw);
            if (parsed.responses.length > 0) {
              batchParsed = parsed.responses;
              break;
            }
          } catch (batchErr) {
            lastBatchErr = batchErr;
          }
        }

        if (batchParsed.length > 0) {
          aiRows.push(...batchParsed);
        } else if (aiRows.length === 0 && lastBatchErr) {
          throw lastBatchErr;
        }
      }

      if (aiRows.length === 0) {
        throw new Error('AI không trả về dữ liệu phiếu trả lời nào.');
      }

      const now = Date.now();
      const baseIndex = appendMode === 'append' ? responses.length : 0;
      const normalizedRows: GoogleFormResponseRow[] = [];

      // Collect non-empty open-ended pools and track used texts per question so NO verbatim cloning occurs
      const openEndedPoolByQId = new Map<string, string[]>();
      const usedOpenTextsByQId = new Map<string, Set<string>>();
      for (const q of questions) {
        if (q.type === 'short_answer' || q.type === 'paragraph') {
          const pool = aiRows
            .map((r) => {
              const v = r?.answers?.[q.id];
              return typeof v === 'string' ? v.trim() : '';
            })
            .filter(Boolean);
          openEndedPoolByQId.set(q.id, pool);
          usedOpenTextsByQId.set(q.id, new Set());
        }
      }
      const usedLabels = new Set<string>(responses.map((r) => r.respondentLabel));

      for (let i = 0; i < respondentCount; i++) {
        const directSrc = i < aiRows.length ? aiRows[i] : undefined;
        const fallbackSrc = aiRows[i % aiRows.length];
        const cleanAnswers: Record<string, GoogleFormAnswerValue> = {};

        for (const q of questions) {
          const val = directSrc ? directSrc.answers?.[q.id] : fallbackSrc?.answers?.[q.id];
          if (q.type === 'multiple_choice' || q.type === 'dropdown') {
            const strVal = typeof val === 'string' ? val.trim() : '';
            const opts = q.options;
            let matched =
              strVal &&
              (opts.includes(strVal) ||
                (q.allowOther && strVal.toLowerCase().startsWith('khác:')))
                ? strVal
                : opts[(i + q.title.length) % Math.max(1, opts.length)] || '';
            if (!directSrc && opts.length > 1 && i % 2 === 1) {
              matched = opts[(opts.indexOf(matched) + (i % (opts.length - 1)) + 1) % opts.length];
            }
            cleanAnswers[q.id] = matched;
          } else if (q.type === 'checkboxes') {
            const arr = Array.isArray(val)
              ? val
                  .map(String)
                  .filter(
                    (x) =>
                      q.options.includes(x) ||
                      (q.allowOther && x.toLowerCase().startsWith('khác:'))
                  )
              : [];
            if (!directSrc && q.options.length >= 2) {
              const rotated = [
                q.options[i % q.options.length],
                q.options[(i + 1 + (i % 2)) % q.options.length],
              ];
              cleanAnswers[q.id] = Array.from(new Set(rotated));
            } else {
              cleanAnswers[q.id] = arr.length > 0 ? arr : q.options.slice(0, 1);
            }
          } else if (q.type === 'linear_scale') {
            const min = q.scaleMin ?? 1;
            const max = q.scaleMax ?? 5;
            const num = Number(val);
            let clamped = Number.isFinite(num)
              ? Math.max(min, Math.min(max, Math.round(num)))
              : Math.round((min + max) / 2);
            if (!directSrc && i % 2 === 0) {
              clamped = Math.max(min, Math.min(max, clamped + ((i % 3) - 1)));
            }
            cleanAnswers[q.id] = clamped;
          } else if (q.type === 'multiple_choice_grid') {
            const rows = q.gridRows || [];
            const cols = q.gridColumns || [];
            const obj: Record<string, string> = {};
            const srcObj =
              val && typeof val === 'object' && !Array.isArray(val)
                ? (val as Record<string, unknown>)
                : {};
            rows.forEach((r, rIdx) => {
              const rawCell = typeof srcObj[r] === 'string' ? String(srcObj[r]) : '';
              let chosen = cols.includes(rawCell)
                ? rawCell
                : cols[(i + rIdx) % Math.max(1, cols.length)] || '';
              if (!directSrc && cols.length > 2 && (i + rIdx) % 3 === 0) {
                const curIdx = Math.max(0, cols.indexOf(chosen));
                const shift = (i + rIdx) % 2 === 0 ? 1 : -1;
                chosen = cols[Math.max(0, Math.min(cols.length - 1, curIdx + shift))];
              }
              obj[r] = chosen;
            });
            cleanAnswers[q.id] = obj;
          } else if (q.type === 'checkbox_grid') {
            const rows = q.gridRows || [];
            const cols = q.gridColumns || [];
            const obj: Record<string, string[]> = {};
            const srcObj =
              val && typeof val === 'object' && !Array.isArray(val)
                ? (val as Record<string, unknown>)
                : {};
            rows.forEach((r, rIdx) => {
              const rawArr = Array.isArray(srcObj[r])
                ? (srcObj[r] as unknown[]).map(String).filter((c) => cols.includes(c))
                : [];
              obj[r] =
                rawArr.length > 0 && directSrc
                  ? rawArr
                  : cols.length > 0
                  ? [cols[(i + rIdx) % cols.length]]
                  : [];
            });
            cleanAnswers[q.id] = obj;
          } else if (q.type === 'date') {
            const strVal = typeof val === 'string' ? val.trim() : '';
            cleanAnswers[q.id] =
              directSrc && /^\d{4}-\d{2}-\d{2}$/.test(strVal)
                ? strVal
                : new Date(now - i * 86400000).toISOString().slice(0, 10);
          } else {
            const rawStr =
              typeof val === 'string' && val.trim() ? val.trim() : String(val ?? '');
            const pool = openEndedPoolByQId.get(q.id) || [];
            const usedSet = usedOpenTextsByQId.get(q.id) || new Set<string>();
            cleanAnswers[q.id] = synthesizeUniqueOpenText(
              rawStr,
              pool,
              baseIndex + i,
              usedSet,
              q.type === 'paragraph'
            );
          }
        }

        const respNum = baseIndex + i + 1;
        const rawAiLabel = directSrc?.respondentLabel?.trim() || '';
        let respondentLabel = `Người trả lời #${respNum}`;
        if (rawAiLabel && !usedLabels.has(rawAiLabel)) {
          respondentLabel = rawAiLabel.startsWith('Người trả lời')
            ? rawAiLabel
            : `Người trả lời #${respNum} · ${rawAiLabel}`;
        }
        while (usedLabels.has(respondentLabel)) {
          respondentLabel = `Người trả lời #${respNum}_${Math.random().toString(36).slice(2, 5)}`;
        }
        usedLabels.add(respondentLabel);

        const ts = new Date(now - (respondentCount - i) * 185000);
        normalizedRows.push({
          id: `resp_${Date.now()}_${respNum}`,
          submittedAt: ts.toLocaleString('vi-VN'),
          respondentEmail: collectEmail
            ? directSrc?.respondentEmail && i < aiRows.length
              ? directSrc.respondentEmail
              : `nguoitraloi${respNum}@gmail.com`
            : undefined,
          respondentLabel,
          answers: cleanAnswers,
        });
      }

      setResponses((prev) =>
        appendMode === 'append' ? [...prev, ...normalizedRows] : normalizedRows
      );
      setIndividualIdx(0);
      setSelectedQuestionIdx(0);
      setMainMode('responses');
      setGFormTab('summary');
      onToast(
        `Đã sinh ${normalizedRows.length} phiếu trả lời chuẩn Google Form!`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Lỗi khi tạo dữ liệu Google Form.';
      setErrorMsg(msg);
      onToast(msg);
    } finally {
      setRunning(false);
      setProgressLabel('');
    }
  };

  const handleSubmitManualForm = () => {
    if (!acceptingResponses) {
      onToast('Biểu mẫu hiện đang tắt chế độ Chấp nhận phản hồi.');
      return;
    }
    if (collectEmail && !draftEmail.trim()) {
      onToast('Vui lòng nhập địa chỉ email của bạn.');
      return;
    }
    for (const q of questions) {
      if (!q.required) continue;
      const ans = draftAnswers[q.id];
      const missing =
        ans === undefined ||
        ans === null ||
        (typeof ans === 'string' && !ans.trim()) ||
        (Array.isArray(ans) && ans.length === 0) ||
        (typeof ans === 'object' &&
          !Array.isArray(ans) &&
          (q.gridRows || []).some((r) => {
            const cell = (ans as Record<string, string | string[]>)[r];
            return !cell || (Array.isArray(cell) && cell.length === 0);
          }));
      if (missing) {
        onToast(`Vui lòng trả lời câu hỏi bắt buộc: "${q.title}"`);
        return;
      }
    }

    const finalAnswers: Record<string, GoogleFormAnswerValue> = {};
    for (const q of questions) {
      const val = draftAnswers[q.id];
      if (
        (q.type === 'multiple_choice' || q.type === 'dropdown') &&
        val === '__OTHER__'
      ) {
        finalAnswers[q.id] = `Khác: ${draftOtherText[q.id]?.trim() || 'Ý kiến khác'}`;
      } else if (q.type === 'checkboxes' && Array.isArray(val)) {
        finalAnswers[q.id] = val.map((item) =>
          item === '__OTHER__'
            ? `Khác: ${draftOtherText[q.id]?.trim() || 'Ý kiến khác'}`
            : item
        );
      } else if (val !== undefined) {
        finalAnswers[q.id] = val;
      }
    }

    const newRow: GoogleFormResponseRow = {
      id: `resp_manual_${Date.now()}`,
      submittedAt: new Date().toLocaleString('vi-VN'),
      respondentEmail: collectEmail ? draftEmail.trim() : undefined,
      respondentLabel: `Phản hồi thủ công #${responses.length + 1}`,
      answers: finalAnswers,
    };

    setResponses((prev) => [...prev, newRow]);
    setDraftAnswers({});
    setDraftOtherText({});
    setDraftEmail('');
    setSubmittedConfirmation(true);
    onToast('Đã ghi nhận phản hồi mới vào Google Form!');
  };

  const buildSpreadsheetMatrix = () => {
    const headers = [
      'Dấu thời gian',
      ...(collectEmail ? ['Địa chỉ email'] : []),
      'Đối tượng',
      ...questions.map((q) => q.title),
    ];
    const rows = responses.map((r) => [
      r.submittedAt,
      ...(collectEmail ? [r.respondentEmail || ''] : []),
      r.respondentLabel,
      ...questions.map((q) => formatAnswerDisplay(q, r.answers[q.id])),
    ]);
    return { headers, rows };
  };

  const handlePushGformToDataLab = () => {
    if (!onImportToDataLab) return;
    if (responses.length === 0) {
      onToast('Chưa có phản hồi nào để đẩy sang SPSS Data Lab.');
      return;
    }

    const quantQuestions = questions.filter(
      (q) => q.type === 'linear_scale' || q.type === 'multiple_choice_grid'
    );
    if (quantQuestions.length === 0) {
      onToast(
        'Biểu mẫu cần ít nhất 1 câu hỏi Thang đo tuyến tính hoặc Lưới trắc nghiệm để phân tích SPSS.'
      );
      return;
    }

    let maxDetectedScale = likertMax;
    const constructs: Array<{
      id: string;
      code: string;
      name: string;
      role: 'independent' | 'dependent';
      items: Array<{ code: string; label: string }>;
    }> = [];

    const itemConverters: Array<{
      itemCode: string;
      extract: (resp: GoogleFormResponseRow) => number | null;
    }> = [];

    quantQuestions.forEach((q, qIdx) => {
      const isLastConstruct =
        quantQuestions.length >= 2 && qIdx === quantQuestions.length - 1;
      const role: 'independent' | 'dependent' = isLastConstruct
        ? 'dependent'
        : 'independent';
      const code = isLastConstruct ? 'DV' : `F${qIdx + 1}`;

      if (q.type === 'linear_scale') {
        const sMax = q.scaleMax ?? 5;
        if (sMax >= 6) maxDetectedScale = 7;
        const itemCode = `${code}1`;
        const cleanTitle = q.title.trim();
        constructs.push({
          id: `gf_${q.id}`,
          code,
          name: cleanTitle.slice(0, 64) || code,
          role,
          items: [{ code: itemCode, label: cleanTitle || code }],
        });
        itemConverters.push({
          itemCode,
          extract: (resp) => {
            const raw = resp.answers[q.id];
            const num = typeof raw === 'number' ? raw : Number(raw);
            return Number.isFinite(num) ? num : null;
          },
        });
      } else {
        const gRows = q.gridRows || [];
        const gCols = q.gridColumns || [];
        if (gCols.length >= 6) maxDetectedScale = 7;
        const items = gRows.map((rowLabel, rIdx) => {
          const itemCode = `${code}${rIdx + 1}`;
          itemConverters.push({
            itemCode,
            extract: (resp) => {
              const gridAns = resp.answers[q.id];
              if (!gridAns || typeof gridAns !== 'object' || Array.isArray(gridAns)) {
                return null;
              }
              const colStr = (gridAns as Record<string, string | string[]>)[rowLabel];
              if (typeof colStr !== 'string') return null;
              const colIdx = gCols.indexOf(colStr);
              if (colIdx !== -1) return colIdx + 1;
              const parsed = Number(colStr);
              return Number.isFinite(parsed) ? parsed : null;
            },
          });
          return { code: itemCode, label: rowLabel };
        });
        if (items.length > 0) {
          constructs.push({
            id: `gf_${q.id}`,
            code,
            name: q.title.slice(0, 64),
            role,
            items,
          });
        }
      }
    });

    if (constructs.length === 0) {
      onToast('Không tìm thấy biến quan sát hợp lệ để đẩy sang Data Lab.');
      return;
    }

    const demoQuestions = questions.filter(
      (q) => q.type === 'multiple_choice' || q.type === 'dropdown'
    );

    const demographicsSchema: Array<{
      key: string;
      label: string;
      options: string[];
    }> = demoQuestions.map((dq, idx) => {
      const key = `Q${idx + 1}`;
      const seenOpts = new Set<string>(
        (dq.options || []).map((o) => o.trim()).filter(Boolean)
      );
      for (const resp of responses) {
        const val = resp.answers[dq.id];
        if (typeof val === 'string' && val.trim()) {
          seenOpts.add(val.trim());
        }
      }
      return {
        key,
        label: dq.title.trim().slice(0, 64) || key,
        options: Array.from(seenOpts),
      };
    });

    const rows = responses.map((resp) => {
      const values: Record<string, number | null> = {};
      for (const conv of itemConverters) {
        values[conv.itemCode] = conv.extract(resp);
      }
      const demographics: Record<string, string> = {};
      demoQuestions.forEach((dq, idx) => {
        const val = resp.answers[dq.id];
        if (typeof val === 'string' && val.trim()) {
          demographics[`Q${idx + 1}`] = val.trim();
        }
      });
      return {
        id: resp.id,
        createdAt: new Date().toISOString(),
        demographics,
        values,
      };
    });

    onImportToDataLab({
      title: formTitle.trim() || 'Khảo sát Google Form',
      demographics: demographicsSchema,
      constructs,
      rows,
      likertMax: maxDetectedScale >= 6 ? 7 : 5,
    });
  };

  const handleExportGoogleSheetsCsv = () => {
    if (responses.length === 0) return;
    const escapeCsv = (v: string) => `"${v.replace(/"/g, '""')}"`;
    const { headers, rows } = buildSpreadsheetMatrix();
    const csvLines = [
      headers.map(escapeCsv).join(','),
      ...rows.map((r) => r.map(escapeCsv).join(',')),
    ];

    const blob = new Blob(['\uFEFF' + csvLines.join('\n')], {
      type: 'text/csv;charset=utf-8;',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `GoogleForm_Responses_${responses.length}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(() => URL.revokeObjectURL(url), 1500);
    onToast('Đã tải xuống file .CSV chuẩn Google Sheets!');
  };

  const handleCopyTsvForSheets = async () => {
    if (responses.length === 0) return;
    const { headers, rows } = buildSpreadsheetMatrix();
    const cleanCell = (v: string) => v.replace(/\t|\r?\n/g, ' ');
    const tsv = [
      headers.map(cleanCell).join('\t'),
      ...rows.map((r) => r.map(cleanCell).join('\t')),
    ].join('\n');
    const ok = await copyTextToClipboard(tsv);
    onToast(
      ok
        ? 'Đã copy bảng dữ liệu (TSV) — dán Ctrl+V thẳng vào Google Sheets!'
        : 'Không thể sao chép bảng dữ liệu vào clipboard.'
    );
  };

  const activeQuestion = questions[selectedQuestionIdx] || questions[0];
  const activeIndividual = responses[individualIdx] || responses[0];

  const questionSummaries = useMemo(() => {
    return questions.map((q) => {
      const counts = new Map<string, number>();
      if (q.type === 'multiple_choice' || q.type === 'checkboxes' || q.type === 'dropdown') {
        q.options.forEach((opt) => counts.set(opt, 0));
      } else if (q.type === 'linear_scale') {
        getScaleRange(q).forEach((k) => counts.set(String(k), 0));
      }

      const textAnswers: string[] = [];
      const scaleValues: number[] = [];
      const gridMatrix: Record<string, Record<string, number>> = {};

      if (q.type === 'multiple_choice_grid' || q.type === 'checkbox_grid') {
        (q.gridRows || []).forEach((r) => {
          gridMatrix[r] = {};
          (q.gridColumns || []).forEach((c) => {
            gridMatrix[r][c] = 0;
          });
        });
      }

      let answeredCount = 0;

      for (const r of responses) {
        const ans = r.answers[q.id];
        if (q.type === 'checkboxes' && Array.isArray(ans)) {
          if (ans.length > 0) answeredCount += 1;
          ans.forEach((a) => counts.set(a, (counts.get(a) || 0) + 1));
        } else if (
          q.type === 'multiple_choice' ||
          q.type === 'dropdown' ||
          q.type === 'linear_scale'
        ) {
          const key = String(ans ?? '').trim();
          if (key) {
            answeredCount += 1;
            counts.set(key, (counts.get(key) || 0) + 1);
          }
          if (q.type === 'linear_scale') {
            const num = Number(ans);
            if (Number.isFinite(num)) scaleValues.push(num);
          }
        } else if (
          (q.type === 'multiple_choice_grid' || q.type === 'checkbox_grid') &&
          ans &&
          typeof ans === 'object' &&
          !Array.isArray(ans)
        ) {
          const ansObj = ans as Record<string, string | string[]>;
          let rowHasAny = false;
          (q.gridRows || []).forEach((row) => {
            const cell = ansObj[row];
            if (Array.isArray(cell)) {
              if (cell.length > 0) rowHasAny = true;
              cell.forEach((c) => {
                if (gridMatrix[row]) gridMatrix[row][c] = (gridMatrix[row][c] || 0) + 1;
              });
            } else if (typeof cell === 'string' && cell) {
              rowHasAny = true;
              if (gridMatrix[row]) gridMatrix[row][cell] = (gridMatrix[row][cell] || 0) + 1;
            }
          });
          if (rowHasAny) answeredCount += 1;
        } else {
          const txt = formatAnswerDisplay(q, ans).trim();
          if (txt) {
            answeredCount += 1;
            textAnswers.push(txt);
          }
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
        answeredCount,
        textAnswers,
        scaleStats: q.type === 'linear_scale' ? computeScaleStats(scaleValues) : null,
        gridMatrix,
      };
    });
  }, [questions, responses]);

  // Grouped identical answers for the "Câu hỏi" tab (authentic Google Forms feature)
  const groupedActiveQuestionAnswers = useMemo(() => {
    if (!activeQuestion) return [];
    const map = new Map<string, { display: string; count: number; respondents: string[] }>();
    for (const r of responses) {
      const display = formatAnswerDisplay(activeQuestion, r.answers[activeQuestion.id]) || '(Trống)';
      const existing = map.get(display);
      if (existing) {
        existing.count += 1;
        existing.respondents.push(r.respondentLabel);
      } else {
        map.set(display, {
          display,
          count: 1,
          respondents: [r.respondentLabel],
        });
      }
    }
    return Array.from(map.values()).sort((a, b) => b.count - a.count);
  }, [activeQuestion, responses]);

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
      {/* LEFT: Full Google Form Builder & AI Persona Runner */}
      <div className="lg:col-span-5 bg-white border border-zinc-200 rounded-2xl p-4 shadow-sm space-y-4">
        <div className="flex items-center justify-between gap-2 pb-2 border-b border-zinc-100">
          <h3 className="text-sm font-bold text-[#0B2559] flex items-center gap-2">
            <UserCheck className="w-4 h-4" style={{ color: activeTheme.primary }} />
            <span>Thiết kế Form &amp; Đối tượng Phỏng vấn</span>
          </h3>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setConfirmAction('reset_form')}
              title="Đưa biểu mẫu và phản hồi về mặc định"
              className="btn-press inline-flex items-center gap-1 text-[11px] font-semibold px-2.5 py-1 rounded-full bg-zinc-100 hover:bg-zinc-200 text-slate-700 border border-zinc-200"
            >
              <RotateCcw className="w-3 h-3" />
              <span>Làm mới form</span>
            </button>
            <button
              type="button"
              onClick={() => void handleCopyExternalPrompt()}
              className="btn-press inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-1 rounded-full bg-purple-50 hover:bg-purple-100 text-[#673AB7] border border-purple-200"
            >
              {copiedExternalPrompt ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
              <span>{copiedExternalPrompt ? 'Đã copy Prompt!' : 'Copy Prompt chuẩn'}</span>
            </button>
          </div>
        </div>

        {/* Form Title, Desc, Theme & Collect Email */}
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <label className="text-[11px] font-semibold text-zinc-600">
              Tiêu đề &amp; Giao diện Google Form
            </label>
            <div className="flex items-center gap-1">
              {GOOGLE_FORM_THEMES.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  title={t.label}
                  onClick={() => setThemeId(t.id)}
                  className={`w-4 h-4 rounded-full transition-transform ${
                    themeId === t.id ? 'ring-2 ring-offset-1 ring-slate-700 scale-110' : ''
                  }`}
                  style={{ backgroundColor: t.primary }}
                />
              ))}
            </div>
          </div>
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
          <label className="inline-flex items-center gap-2 text-[11px] text-zinc-700 cursor-pointer select-none pt-0.5">
            <input
              type="checkbox"
              checked={collectEmail}
              onChange={(e) => setCollectEmail(e.target.checked)}
              className="rounded border-zinc-300"
            />
            <span>Thu thập địa chỉ email người trả lời</span>
          </label>
        </div>

        {/* Target Interviewee Profile */}
        <div
          className="p-3 rounded-xl border space-y-2"
          style={{
            backgroundColor: `${activeTheme.bgTint}99`,
            borderColor: `${activeTheme.primary}33`,
          }}
        >
          <label className="block text-xs font-bold text-slate-900">
            Đối tượng phỏng vấn (AI nhập vai)
          </label>
          <textarea
            value={intervieweeProfile}
            onChange={(e) => setIntervieweeProfile(e.target.value)}
            rows={3}
            placeholder="VD: Nhân viên văn phòng 25–35 tuổi tại Hà Nội, thu nhập 15–25 triệu, thường mua sắm trên Shopee..."
            className="w-full px-3 py-2 text-xs bg-white border border-zinc-200 rounded-lg focus:outline-none"
          />
          <div className="grid grid-cols-2 gap-2 text-xs">
            <div>
              <span className="block text-[10.5px] font-semibold text-zinc-600 mb-1">
                Số phiếu cần sinh:
              </span>
              <select
                value={respondentCount}
                onChange={(e) => setRespondentCount(Number(e.target.value))}
                className="w-full px-2.5 py-1.5 rounded-lg border border-zinc-200 bg-white font-semibold text-slate-800"
              >
                <option value={1}>1 người (Phỏng vấn đơn)</option>
                <option value={5}>5 người</option>
                <option value={10}>10 người</option>
                <option value={15}>15 người</option>
                <option value={20}>20 người</option>
                <option value={30}>30 người</option>
                <option value={50}>50 người</option>
                <option value={100}>100 người</option>
              </select>
            </div>
            <div>
              <span className="block text-[10.5px] font-semibold text-zinc-600 mb-1">
                Chế độ dữ liệu:
              </span>
              <select
                value={appendMode}
                onChange={(e) => setAppendMode(e.target.value as 'replace' | 'append')}
                className="w-full px-2.5 py-1.5 rounded-lg border border-zinc-200 bg-white font-semibold text-slate-800"
              >
                <option value="replace">Tạo mới (Thay thế)</option>
                <option value="append">Cộng dồn thêm phiếu</option>
              </select>
            </div>
          </div>
        </div>

        {/* Questions List with Full Inline Editor */}
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <span className="text-xs font-bold text-slate-700">
              Danh sách câu hỏi ({questions.length})
            </span>
            <div className="flex items-center gap-1.5 flex-wrap">
              <button
                type="button"
                onClick={() => setShowBulkPaste((v) => !v)}
                className={`btn-press inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors ${
                  showBulkPaste
                    ? 'bg-purple-600 text-white border-purple-600'
                    : 'bg-purple-50 text-purple-700 border-purple-200 hover:bg-purple-100'
                }`}
              >
                <ClipboardPaste className="w-3 h-3" />
                <span>Dán nhanh bộ câu hỏi</span>
              </button>
              <span className="text-[10.5px] text-zinc-500">
                Bấm bút để sửa
              </span>
            </div>
          </div>

          {showBulkPaste && (
            <div className="p-3 rounded-xl border border-purple-200 bg-purple-50/40 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="text-[11px] font-bold text-purple-900">
                  Dán hàng loạt câu hỏi &amp; đáp án (Word / Docs / ChatGPT)
                </div>
                <button
                  type="button"
                  onClick={() => setShowBulkPaste(false)}
                  className="text-zinc-400 hover:text-zinc-700 p-0.5"
                  title="Đóng"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              <p className="text-[10.5px] text-zinc-600 leading-relaxed">
                Dán nguyên văn bộ câu hỏi dạng <code className="bg-white px-1 rounded border border-purple-100">Câu 1. ...</code> kèm các dòng đáp án bên dưới (tự nhận diện Trắc nghiệm, Hộp kiểm, Lưới trắc nghiệm, Đoạn văn, Hàng/Cột).
              </p>
              <textarea
                value={bulkPasteText}
                onChange={(e) => setBulkPasteText(e.target.value)}
                rows={7}
                placeholder={'Ví dụ:\nCâu 1. Giới tính của bạn? (Trắc nghiệm - 1 lựa chọn)\nNam\nNữ\nKhác\n\nCâu 2. Yếu tố bạn quan tâm? (Hộp kiểm - Chọn tối đa 3)\n- Giá cả\n- Chất lượng\n- Vị trí'}
                className="w-full px-2.5 py-2 text-[11px] bg-white border border-purple-200 rounded-lg focus:outline-none focus:border-purple-400 font-mono leading-relaxed"
              />
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className="text-[11px] font-semibold text-purple-800">
                  {bulkPasteText.trim()
                    ? bulkParsedQuestions.length > 0
                      ? `Đã nhận diện ${bulkParsedQuestions.length} câu hỏi`
                      : 'Chưa nhận diện được câu hỏi'
                    : 'Sẵn sàng dán nội dung'}
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={bulkParsedQuestions.length === 0}
                    onClick={() => handleApplyBulkPaste('append')}
                    className="btn-press px-2.5 py-1.5 text-[11px] font-bold rounded-lg bg-slate-800 hover:bg-slate-900 text-white disabled:opacity-40"
                  >
                    + Thêm vào cuối
                  </button>
                  <button
                    type="button"
                    disabled={bulkParsedQuestions.length === 0}
                    onClick={() => handleApplyBulkPaste('replace')}
                    className="btn-press px-2.5 py-1.5 text-[11px] font-bold rounded-lg bg-purple-600 hover:bg-purple-700 text-white disabled:opacity-40"
                  >
                    Thay thế toàn bộ
                  </button>
                </div>
              </div>
            </div>
          )}
          <div className="space-y-1.5 max-h-[300px] overflow-y-auto pr-1">
            {questions.map((q, idx) => {
              const isEditing = editingQuestionId === q.id;
              return (
                <div
                  key={q.id}
                  className={`rounded-xl border text-xs transition-colors ${
                    isEditing
                      ? 'border-purple-300 bg-purple-50/30 p-3 space-y-2'
                      : 'border-zinc-200 bg-zinc-50/50 p-2.5'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="font-semibold text-slate-800 leading-snug">
                        {idx + 1}. {q.title}
                        {q.required && <span className="text-rose-600 ml-1">*</span>}
                      </div>
                      <div className="text-[10.5px] text-zinc-500 mt-0.5">
                        {QUESTION_TYPE_LABELS[q.type]}
                        {(q.type === 'multiple_choice' ||
                          q.type === 'checkboxes' ||
                          q.type === 'dropdown') &&
                          ` · ${q.options.length} lựa chọn${q.allowOther ? ' + Khác' : ''}`}
                        {q.type === 'linear_scale' &&
                          ` · ${q.scaleMin ?? 1}–${q.scaleMax ?? 5}`}
                        {(q.type === 'multiple_choice_grid' ||
                          q.type === 'checkbox_grid') &&
                          ` · ${q.gridRows?.length || 0} hàng × ${q.gridColumns?.length || 0} cột`}
                      </div>
                    </div>
                    <div className="flex items-center gap-0.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleMoveQuestion(idx, -1)}
                        disabled={idx === 0}
                        className="p-1 text-zinc-400 hover:text-slate-700 disabled:opacity-30"
                        title="Lên"
                      >
                        <ArrowUp className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleMoveQuestion(idx, 1)}
                        disabled={idx === questions.length - 1}
                        className="p-1 text-zinc-400 hover:text-slate-700 disabled:opacity-30"
                        title="Xuống"
                      >
                        <ArrowDown className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => openInlineEditor(q)}
                        className={`p-1 rounded ${
                          isEditing ? 'bg-purple-100' : 'text-zinc-500 hover:text-slate-900'
                        }`}
                        style={isEditing ? { color: activeTheme.primary } : undefined}
                        title="Sửa câu hỏi"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDuplicateQuestion(q, idx)}
                        className="p-1 text-zinc-400 hover:text-slate-700"
                        title="Nhân bản"
                      >
                        <CopyPlus className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleRemoveQuestion(q.id)}
                        className="p-1 text-zinc-400 hover:text-rose-600"
                        title="Xoá câu hỏi"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {isEditing && (
                    <div className="pt-2 border-t border-purple-200/70 space-y-2">
                      <input
                        type="text"
                        value={q.title}
                        onChange={(e) => handleUpdateQuestion(q.id, { title: e.target.value })}
                        className="w-full px-2.5 py-1.5 text-xs bg-white border border-zinc-200 rounded-lg font-medium"
                        placeholder="Tiêu đề câu hỏi..."
                      />
                      <div className="flex items-center justify-between gap-2">
                        <select
                          value={q.type}
                          onChange={(e) => {
                            const nextType = e.target.value as GoogleFormQuestionType;
                            handleUpdateQuestion(q.id, {
                              type: nextType,
                              options:
                                q.options.length > 0
                                  ? q.options
                                  : ['Lựa chọn 1', 'Lựa chọn 2'],
                              scaleMin: nextType === 'linear_scale' ? q.scaleMin ?? 1 : q.scaleMin,
                              scaleMax: nextType === 'linear_scale' ? q.scaleMax ?? 5 : q.scaleMax,
                              gridRows:
                                nextType === 'multiple_choice_grid' || nextType === 'checkbox_grid'
                                  ? q.gridRows?.length
                                    ? q.gridRows
                                    : ['Tiêu chí 1', 'Tiêu chí 2']
                                  : q.gridRows,
                              gridColumns:
                                nextType === 'multiple_choice_grid' || nextType === 'checkbox_grid'
                                  ? q.gridColumns?.length
                                    ? q.gridColumns
                                    : ['Kém', 'Trung bình', 'Khá', 'Tốt', 'Rất tốt']
                                  : q.gridColumns,
                            });
                          }}
                          className="flex-1 px-2 py-1 text-[11px] bg-white border border-zinc-200 rounded-lg"
                        >
                          {Object.entries(QUESTION_TYPE_LABELS).map(([k, lbl]) => (
                            <option key={k} value={k}>
                              {lbl}
                            </option>
                          ))}
                        </select>
                        <label className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-700">
                          <input
                            type="checkbox"
                            checked={q.required}
                            onChange={(e) =>
                              handleUpdateQuestion(q.id, { required: e.target.checked })
                            }
                          />
                          <span>Bắt buộc</span>
                        </label>
                      </div>

                      {(q.type === 'multiple_choice' ||
                        q.type === 'checkboxes' ||
                        q.type === 'dropdown') && (
                        <div className="space-y-1.5">
                          <textarea
                            rows={3}
                            value={editOptionsRaw}
                            onChange={(e) => {
                              const raw = e.target.value;
                              setEditOptionsRaw(raw);
                              const cleaned = raw
                                .split('\n')
                                .map((s) => s.trim())
                                .filter(Boolean);
                              if (cleaned.length > 0) {
                                handleUpdateQuestion(q.id, { options: cleaned });
                              }
                            }}
                            onBlur={() => {
                              const cleaned = editOptionsRaw
                                .split('\n')
                                .map((s) => s.trim())
                                .filter(Boolean);
                              const safe = cleaned.length > 0 ? cleaned : ['Lựa chọn 1'];
                              setEditOptionsRaw(safe.join('\n'));
                              handleUpdateQuestion(q.id, { options: safe });
                            }}
                            placeholder="Mỗi lựa chọn 1 dòng..."
                            className="w-full px-2.5 py-1.5 text-[11px] bg-white border border-zinc-200 rounded-lg"
                          />
                          {q.type !== 'dropdown' && (
                            <label className="inline-flex items-center gap-1.5 text-[11px] text-zinc-600">
                              <input
                                type="checkbox"
                                checked={Boolean(q.allowOther)}
                                onChange={(e) =>
                                  handleUpdateQuestion(q.id, { allowOther: e.target.checked })
                                }
                              />
                              <span>Thêm tùy chọn &quot;Mục khác...&quot;</span>
                            </label>
                          )}
                        </div>
                      )}

                      {q.type === 'linear_scale' && (
                        <div className="grid grid-cols-2 gap-2">
                          <div className="flex items-center gap-1.5">
                            <span className="text-[10.5px] text-zinc-500">Từ:</span>
                            <select
                              value={q.scaleMin ?? 1}
                              onChange={(e) =>
                                handleUpdateQuestion(q.id, { scaleMin: Number(e.target.value) })
                              }
                              className="px-2 py-1 text-[11px] bg-white border border-zinc-200 rounded"
                            >
                              <option value={0}>0</option>
                              <option value={1}>1</option>
                            </select>
                            <span className="text-[10.5px] text-zinc-500">đến:</span>
                            <select
                              value={q.scaleMax ?? 5}
                              onChange={(e) =>
                                handleUpdateQuestion(q.id, { scaleMax: Number(e.target.value) })
                              }
                              className="px-2 py-1 text-[11px] bg-white border border-zinc-200 rounded"
                            >
                              {[3, 4, 5, 6, 7, 8, 9, 10].map((v) => (
                                <option key={v} value={v}>
                                  {v}
                                </option>
                              ))}
                            </select>
                          </div>
                          <div className="flex gap-1">
                            <input
                              type="text"
                              value={q.scaleMinLabel || ''}
                              onChange={(e) =>
                                handleUpdateQuestion(q.id, { scaleMinLabel: e.target.value })
                              }
                              placeholder="Nhãn min"
                              className="w-1/2 px-2 py-1 text-[10.5px] bg-white border border-zinc-200 rounded"
                            />
                            <input
                              type="text"
                              value={q.scaleMaxLabel || ''}
                              onChange={(e) =>
                                handleUpdateQuestion(q.id, { scaleMaxLabel: e.target.value })
                              }
                              placeholder="Nhãn max"
                              className="w-1/2 px-2 py-1 text-[10.5px] bg-white border border-zinc-200 rounded"
                            />
                          </div>
                        </div>
                      )}

                      {(q.type === 'multiple_choice_grid' || q.type === 'checkbox_grid') && (
                        <div className="grid grid-cols-2 gap-2">
                          <div>
                            <span className="block text-[10px] font-semibold text-zinc-500 mb-1">
                              Các hàng (mỗi hàng 1 dòng)
                            </span>
                            <textarea
                              rows={3}
                              value={editRowsRaw}
                              onChange={(e) => {
                                const raw = e.target.value;
                                setEditRowsRaw(raw);
                                const cleaned = raw
                                  .split('\n')
                                  .map((s) => s.trim())
                                  .filter(Boolean);
                                if (cleaned.length > 0) {
                                  handleUpdateQuestion(q.id, { gridRows: cleaned });
                                }
                              }}
                              onBlur={() => {
                                const cleaned = editRowsRaw
                                  .split('\n')
                                  .map((s) => s.trim())
                                  .filter(Boolean);
                                const safe = cleaned.length > 0 ? cleaned : ['Tiêu chí 1'];
                                setEditRowsRaw(safe.join('\n'));
                                handleUpdateQuestion(q.id, { gridRows: safe });
                              }}
                              className="w-full px-2 py-1 text-[11px] bg-white border border-zinc-200 rounded"
                            />
                          </div>
                          <div>
                            <span className="block text-[10px] font-semibold text-zinc-500 mb-1">
                              Các cột (mỗi cột 1 dòng)
                            </span>
                            <textarea
                              rows={3}
                              value={editColsRaw}
                              onChange={(e) => {
                                const raw = e.target.value;
                                setEditColsRaw(raw);
                                const cleaned = raw
                                  .split('\n')
                                  .map((s) => s.trim())
                                  .filter(Boolean);
                                if (cleaned.length > 0) {
                                  handleUpdateQuestion(q.id, { gridColumns: cleaned });
                                }
                              }}
                              onBlur={() => {
                                const cleaned = editColsRaw
                                  .split('\n')
                                  .map((s) => s.trim())
                                  .filter(Boolean);
                                const safe = cleaned.length > 0 ? cleaned : ['Mức 1'];
                                setEditColsRaw(safe.join('\n'));
                                handleUpdateQuestion(q.id, { gridColumns: safe });
                              }}
                              className="w-full px-2 py-1 text-[11px] bg-white border border-zinc-200 rounded"
                            />
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* Add Question Box */}
        <div className="p-3 rounded-xl border border-zinc-200 bg-zinc-50/70 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-bold text-slate-700">+ Thêm từng câu hỏi</span>
            <span className="text-[10px] text-zinc-500">
              Mẹo: Dán cả câu hỏi + đáp án vào ô dưới để tự tách
            </span>
          </div>
          <textarea
            rows={2}
            value={newQTitle}
            onChange={(e) => setNewQTitle(e.target.value)}
            onPaste={handleSmartTitlePaste}
            placeholder="Nhập hoặc dán câu hỏi (có thể dán kèm các dòng đáp án bên dưới)..."
            className="w-full px-2.5 py-1.5 text-xs bg-white border border-zinc-200 rounded-lg resize-y"
          />
          <div className="flex items-center gap-2">
            <select
              value={newQType}
              onChange={(e) => setNewQType(e.target.value as GoogleFormQuestionType)}
              className="flex-1 px-2.5 py-1.5 text-xs bg-white border border-zinc-200 rounded-lg"
            >
              {Object.entries(QUESTION_TYPE_LABELS).map(([k, lbl]) => (
                <option key={k} value={k}>
                  {lbl}
                </option>
              ))}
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
          {(newQType === 'multiple_choice' ||
            newQType === 'checkboxes' ||
            newQType === 'dropdown') && (
            <textarea
              value={newQOptionsRaw}
              onChange={(e) => setNewQOptionsRaw(e.target.value)}
              rows={2}
              placeholder="Mỗi lựa chọn 1 dòng..."
              className="w-full px-2.5 py-1.5 text-[11px] bg-white border border-zinc-200 rounded-lg"
            />
          )}
          {(newQType === 'multiple_choice_grid' || newQType === 'checkbox_grid') && (
            <div className="grid grid-cols-2 gap-2">
              <textarea
                value={newQRowsRaw}
                onChange={(e) => setNewQRowsRaw(e.target.value)}
                rows={2}
                placeholder="Các hàng (mỗi dòng 1 mục)..."
                className="w-full px-2 py-1 text-[11px] bg-white border border-zinc-200 rounded-lg"
              />
              <textarea
                value={newQColsRaw}
                onChange={(e) => setNewQColsRaw(e.target.value)}
                rows={2}
                placeholder="Các cột (mỗi dòng 1 mức)..."
                className="w-full px-2 py-1 text-[11px] bg-white border border-zinc-200 rounded-lg"
              />
            </div>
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
          style={{ backgroundColor: activeTheme.primary }}
          className="btn-press w-full py-2.5 px-4 rounded-xl text-white font-bold text-xs shadow-sm disabled:opacity-40 inline-flex items-center justify-center gap-2 hover:opacity-95"
        >
          {running ? (
            <Loader2 className="w-4 h-4 animate-spin" />
          ) : (
            <Sparkles className="w-4 h-4 text-amber-300" />
          )}
          <span>
            {running
              ? progressLabel || 'AI đang nhập vai & điền Google Form...'
              : `Chạy AI Trả lời (${respondentCount} phiếu Google Form)`}
          </span>
        </button>
      </div>

      {/* RIGHT: Authentic Google Forms UI (Live Form + Responses) */}
      <div
        className="lg:col-span-7 rounded-2xl border border-[#DADCE0] p-4 sm:p-6 min-h-[700px] transition-colors"
        style={{ backgroundColor: activeTheme.bgTint }}
      >
        <div className="max-w-[700px] mx-auto space-y-3">
          {/* Authentic Google Forms Top Navigation Bar */}
          <div className="bg-white rounded-lg border border-[#DADCE0] px-4 pt-2 flex flex-wrap items-center justify-between gap-2 shadow-2xs">
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => {
                  setMainMode('form');
                  setSubmittedConfirmation(false);
                }}
                className={`px-4 py-2.5 text-[13px] font-medium border-b-[3px] transition-colors ${
                  mainMode === 'form' ? 'font-semibold' : 'border-transparent text-[#5F6368] hover:text-[#202124]'
                }`}
                style={
                  mainMode === 'form'
                    ? { borderColor: activeTheme.primary, color: activeTheme.primary }
                    : undefined
                }
              >
                Biểu mẫu (Tự điền)
              </button>
              <button
                type="button"
                onClick={() => setMainMode('responses')}
                className={`px-4 py-2.5 text-[13px] font-medium border-b-[3px] inline-flex items-center gap-1.5 transition-colors ${
                  mainMode === 'responses' ? 'font-semibold' : 'border-transparent text-[#5F6368] hover:text-[#202124]'
                }`}
                style={
                  mainMode === 'responses'
                    ? { borderColor: activeTheme.primary, color: activeTheme.primary }
                    : undefined
                }
              >
                <span>Câu trả lời</span>
                <span
                  className="px-1.5 py-0.2 rounded-full text-[11px] font-mono text-white"
                  style={{
                    backgroundColor:
                      responses.length > 0 ? activeTheme.primary : '#9AA0A6',
                  }}
                >
                  {responses.length}
                </span>
              </button>
            </div>

            {responses.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 pb-1.5 sm:pb-0">
                {onImportToDataLab && (
                  <button
                    type="button"
                    onClick={handlePushGformToDataLab}
                    className="btn-press inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#12489B] hover:bg-[#0B2559] text-xs font-bold text-white shadow-2xs"
                    title="Chuyển các câu thang đo/lưới sang bảng phân tích SPSS (Data Lab)"
                  >
                    <BarChart3 className="w-3.5 h-3.5" />
                    <span>Đẩy sang Phân tích SPSS (Data Lab)</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setShowSheetsModal(true)}
                  className="btn-press inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[#DADCE0] hover:bg-[#F8F9FA] text-xs font-medium text-[#137333]"
                  title="Xem bảng Google Sheets"
                >
                  <Table2 className="w-3.5 h-3.5 text-[#0F9D58]" />
                  <span>Trang tính</span>
                </button>
                <button
                  type="button"
                  onClick={handleExportGoogleSheetsCsv}
                  className="btn-press inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[#DADCE0] hover:bg-[#F8F9FA] text-xs font-medium text-[#137333]"
                  title="Tải file .CSV"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5 text-[#0F9D58]" />
                  <span>.CSV</span>
                </button>
              </div>
            )}
          </div>

          {/* MODE 1: AUTHENTIC FILLABLE GOOGLE FORM */}
          {mainMode === 'form' ? (
            <div className="space-y-3">
              {/* Form Header Card */}
              <div className="bg-white rounded-lg border border-[#DADCE0] overflow-hidden shadow-2xs">
                <div className="h-2.5" style={{ backgroundColor: activeTheme.primary }} />
                <div className="p-5 sm:p-6 space-y-2">
                  <h2 className="text-[22px] font-normal text-[#202124] leading-snug">
                    {formTitle}
                  </h2>
                  {formDescription && (
                    <p className="text-[13px] text-[#5F6368] leading-relaxed">
                      {formDescription}
                    </p>
                  )}
                  <div className="pt-2 border-t border-[#DADCE0]/60 text-xs text-[#D93025]">
                    * Biểu thị câu hỏi bắt buộc
                  </div>
                </div>
              </div>

              {!acceptingResponses ? (
                <div className="bg-white rounded-lg border border-[#DADCE0] p-6 text-center space-y-2">
                  <div className="text-base font-medium text-[#202124]">
                    Biểu mẫu này không còn chấp nhận phản hồi nữa
                  </div>
                  <p className="text-xs text-[#5F6368]">
                    Hãy bật lại nút &quot;Chấp nhận phản hồi&quot; trong tab Câu trả lời nếu muốn tiếp tục thu thập.
                  </p>
                </div>
              ) : submittedConfirmation ? (
                <div className="bg-white rounded-lg border border-[#DADCE0] overflow-hidden shadow-2xs">
                  <div className="h-2.5" style={{ backgroundColor: activeTheme.primary }} />
                  <div className="p-6 space-y-3">
                    <div className="text-[20px] font-normal text-[#202124]">
                      {formTitle}
                    </div>
                    <p className="text-[13px] text-[#202124]">
                      Câu trả lời của bạn đã được ghi lại.
                    </p>
                    <div className="flex items-center gap-4 pt-2">
                      <button
                        type="button"
                        onClick={() => setSubmittedConfirmation(false)}
                        className="text-xs font-medium underline"
                        style={{ color: activeTheme.primary }}
                      >
                        Gửi ý kiến phản hồi khác
                      </button>
                      <button
                        type="button"
                        onClick={() => setMainMode('responses')}
                        className="text-xs font-medium text-[#1A73E8] underline"
                      >
                        Xem kết quả ({responses.length} câu trả lời)
                      </button>
                    </div>
                  </div>
                </div>
              ) : (
                <>
                  {collectEmail && (
                    <div className="bg-white rounded-lg border border-[#DADCE0] p-5 space-y-2">
                      <label className="block text-[15px] text-[#202124]">
                        Email <span className="text-[#D93025]">*</span>
                      </label>
                      <input
                        type="email"
                        value={draftEmail}
                        onChange={(e) => setDraftEmail(e.target.value)}
                        placeholder="Email của bạn"
                        className="w-full max-w-[340px] border-b border-[#DADCE0] focus:border-[#673AB7] py-1.5 text-sm text-[#202124] focus:outline-none"
                      />
                    </div>
                  )}

                  {questions.map((q) => {
                    const val = draftAnswers[q.id];
                    return (
                      <div
                        key={q.id}
                        className="bg-white rounded-lg border border-[#DADCE0] p-5 space-y-3"
                      >
                        <div className="text-[15px] font-normal text-[#202124]">
                          {q.title}
                          {q.required && <span className="text-[#D93025] ml-1">*</span>}
                        </div>

                        {q.type === 'multiple_choice' && (
                          <div className="space-y-2">
                            {q.options.map((opt, oIdx) => (
                              <label
                                key={`${opt}_${oIdx}`}
                                className="flex items-center gap-3 text-[13px] text-[#202124] cursor-pointer"
                              >
                                <input
                                  type="radio"
                                  name={`fill_${q.id}`}
                                  checked={val === opt}
                                  onChange={() =>
                                    setDraftAnswers((p) => ({ ...p, [q.id]: opt }))
                                  }
                                  style={{ accentColor: activeTheme.primary }}
                                  className="w-4 h-4"
                                />
                                <span>{opt}</span>
                              </label>
                            ))}
                            {q.allowOther && (
                              <label className="flex items-center gap-3 text-[13px] text-[#202124] cursor-pointer">
                                <input
                                  type="radio"
                                  name={`fill_${q.id}`}
                                  checked={val === '__OTHER__'}
                                  onChange={() =>
                                    setDraftAnswers((p) => ({ ...p, [q.id]: '__OTHER__' }))
                                  }
                                  style={{ accentColor: activeTheme.primary }}
                                  className="w-4 h-4"
                                />
                                <span>Mục khác:</span>
                                <input
                                  type="text"
                                  value={draftOtherText[q.id] || ''}
                                  onFocus={() =>
                                    setDraftAnswers((p) => ({ ...p, [q.id]: '__OTHER__' }))
                                  }
                                  onChange={(e) =>
                                    setDraftOtherText((p) => ({ ...p, [q.id]: e.target.value }))
                                  }
                                  className="flex-1 border-b border-[#DADCE0] focus:border-slate-700 py-0.5 text-xs focus:outline-none"
                                />
                              </label>
                            )}
                          </div>
                        )}

                        {q.type === 'checkboxes' && (
                          <div className="space-y-2">
                            {q.options.map((opt, oIdx) => {
                              const arr = Array.isArray(val) ? val : [];
                              const checked = arr.includes(opt);
                              return (
                                <label
                                  key={`${opt}_${oIdx}`}
                                  className="flex items-center gap-3 text-[13px] text-[#202124] cursor-pointer"
                                >
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={(e) => {
                                      const next = e.target.checked
                                        ? [...arr, opt]
                                        : arr.filter((x) => x !== opt);
                                      setDraftAnswers((p) => ({ ...p, [q.id]: next }));
                                    }}
                                    style={{ accentColor: activeTheme.primary }}
                                    className="w-4 h-4"
                                  />
                                  <span>{opt}</span>
                                </label>
                              );
                            })}
                            {q.allowOther && (
                              <label className="flex items-center gap-3 text-[13px] text-[#202124] cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={Array.isArray(val) && val.includes('__OTHER__')}
                                  onChange={(e) => {
                                    const arr = Array.isArray(val) ? val : [];
                                    const next = e.target.checked
                                      ? [...arr, '__OTHER__']
                                      : arr.filter((x) => x !== '__OTHER__');
                                    setDraftAnswers((p) => ({ ...p, [q.id]: next }));
                                  }}
                                  style={{ accentColor: activeTheme.primary }}
                                  className="w-4 h-4"
                                />
                                <span>Mục khác:</span>
                                <input
                                  type="text"
                                  value={draftOtherText[q.id] || ''}
                                  onFocus={() => {
                                    setDraftAnswers((p) => {
                                      const arr = Array.isArray(p[q.id]) ? (p[q.id] as string[]) : [];
                                      return arr.includes('__OTHER__')
                                        ? p
                                        : { ...p, [q.id]: [...arr, '__OTHER__'] };
                                    });
                                  }}
                                  onChange={(e) =>
                                    setDraftOtherText((p) => ({ ...p, [q.id]: e.target.value }))
                                  }
                                  className="flex-1 border-b border-[#DADCE0] focus:border-slate-700 py-0.5 text-xs focus:outline-none"
                                />
                              </label>
                            )}
                          </div>
                        )}

                        {q.type === 'dropdown' && (
                          <div className="relative max-w-[260px]">
                            <select
                              value={typeof val === 'string' ? val : ''}
                              onChange={(e) =>
                                setDraftAnswers((p) => ({ ...p, [q.id]: e.target.value }))
                              }
                              className="w-full appearance-none px-3 py-2 pr-8 text-[13px] text-[#202124] bg-white border border-[#DADCE0] rounded focus:outline-none focus:border-[#673AB7]"
                            >
                              <option value="">Chọn</option>
                              {q.options.map((opt) => (
                                <option key={opt} value={opt}>
                                  {opt}
                                </option>
                              ))}
                            </select>
                            <ChevronDown className="w-4 h-4 text-[#5F6368] absolute right-2.5 top-2.5 pointer-events-none" />
                          </div>
                        )}

                        {q.type === 'linear_scale' && (
                          <div className="flex items-center justify-between gap-2 pt-2 text-xs text-[#5F6368] overflow-x-auto">
                            <span className="shrink-0">{q.scaleMinLabel || q.scaleMin || 1}</span>
                            <div className="flex items-center gap-3 sm:gap-4">
                              {getScaleRange(q).map((n) => (
                                <label
                                  key={n}
                                  className="flex flex-col items-center gap-1.5 cursor-pointer"
                                >
                                  <span>{n}</span>
                                  <input
                                    type="radio"
                                    name={`fill_${q.id}`}
                                    checked={Number(val) === n}
                                    onChange={() =>
                                      setDraftAnswers((p) => ({ ...p, [q.id]: n }))
                                    }
                                    style={{ accentColor: activeTheme.primary }}
                                    className="w-4 h-4"
                                  />
                                </label>
                              ))}
                            </div>
                            <span className="shrink-0">{q.scaleMaxLabel || q.scaleMax || 5}</span>
                          </div>
                        )}

                        {(q.type === 'multiple_choice_grid' || q.type === 'checkbox_grid') && (
                          <div className="overflow-x-auto pt-1">
                            <table className="w-full text-xs border-collapse">
                              <thead>
                                <tr>
                                  <th className="p-2 text-left" />
                                  {(q.gridColumns || []).map((col, cIdx) => (
                                    <th
                                      key={`${col}_${cIdx}`}
                                      className="p-2 text-center font-normal text-[#202124]"
                                    >
                                      {col}
                                    </th>
                                  ))}
                                </tr>
                              </thead>
                              <tbody>
                                {(q.gridRows || []).map((row, rIdx) => {
                                  const rowObj =
                                    val && typeof val === 'object' && !Array.isArray(val)
                                      ? (val as Record<string, string | string[]>)
                                      : {};
                                  const rowVal = rowObj[row];
                                  return (
                                    <tr key={`${row}_${rIdx}`} className="bg-[#F8F9FA] border-b-4 border-white">
                                      <td className="p-2.5 text-[#202124] font-normal">
                                        {row}
                                      </td>
                                      {(q.gridColumns || []).map((col, cIdx) => (
                                        <td key={`${col}_${cIdx}`} className="p-2 text-center">
                                          {q.type === 'multiple_choice_grid' ? (
                                            <input
                                              type="radio"
                                              name={`fill_${q.id}_${row}`}
                                              checked={rowVal === col}
                                              onChange={() =>
                                                setDraftAnswers((p) => ({
                                                  ...p,
                                                  [q.id]: { ...rowObj, [row]: col },
                                                }))
                                              }
                                              style={{ accentColor: activeTheme.primary }}
                                              className="w-4 h-4"
                                            />
                                          ) : (
                                            <input
                                              type="checkbox"
                                              checked={Array.isArray(rowVal) && rowVal.includes(col)}
                                              onChange={(e) => {
                                                const cur = Array.isArray(rowVal) ? rowVal : [];
                                                const next = e.target.checked
                                                  ? [...cur, col]
                                                  : cur.filter((x) => x !== col);
                                                setDraftAnswers((p) => ({
                                                  ...p,
                                                  [q.id]: { ...rowObj, [row]: next },
                                                }));
                                              }}
                                              style={{ accentColor: activeTheme.primary }}
                                              className="w-4 h-4"
                                            />
                                          )}
                                        </td>
                                      ))}
                                    </tr>
                                  );
                                })}
                              </tbody>
                            </table>
                          </div>
                        )}

                        {q.type === 'short_answer' && (
                          <input
                            type="text"
                            value={typeof val === 'string' ? val : ''}
                            onChange={(e) =>
                              setDraftAnswers((p) => ({ ...p, [q.id]: e.target.value }))
                            }
                            placeholder="Câu trả lời của bạn"
                            className="w-full max-w-[360px] border-b border-[#DADCE0] focus:border-[#673AB7] py-1.5 text-[13px] text-[#202124] focus:outline-none"
                          />
                        )}

                        {q.type === 'paragraph' && (
                          <textarea
                            rows={2}
                            value={typeof val === 'string' ? val : ''}
                            onChange={(e) =>
                              setDraftAnswers((p) => ({ ...p, [q.id]: e.target.value }))
                            }
                            placeholder="Câu trả lời của bạn"
                            className="w-full border-b border-[#DADCE0] focus:border-[#673AB7] py-1.5 text-[13px] text-[#202124] focus:outline-none resize-y"
                          />
                        )}

                        {q.type === 'date' && (
                          <input
                            type="date"
                            value={typeof val === 'string' ? val : ''}
                            onChange={(e) =>
                              setDraftAnswers((p) => ({ ...p, [q.id]: e.target.value }))
                            }
                            className="px-2.5 py-1.5 text-xs border border-[#DADCE0] rounded text-[#202124]"
                          />
                        )}
                      </div>
                    );
                  })}

                  <div className="flex items-center justify-between pt-1">
                    <button
                      type="button"
                      onClick={handleSubmitManualForm}
                      style={{ backgroundColor: activeTheme.primary }}
                      className="btn-press px-6 py-2 rounded text-white text-[13px] font-medium inline-flex items-center gap-1.5 shadow-2xs hover:opacity-95"
                    >
                      <Send className="w-3.5 h-3.5" />
                      <span>Gửi</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setDraftAnswers({});
                        setDraftOtherText({});
                        setDraftEmail('');
                      }}
                      className="text-xs font-medium hover:underline"
                      style={{ color: activeTheme.primary }}
                    >
                      Xóa hết câu trả lời
                    </button>
                  </div>
                </>
              )}
            </div>
          ) : (
            /* MODE 2: AUTHENTIC GOOGLE FORMS RESPONSES VIEW */
            <>
              <div className="bg-white rounded-lg border border-[#DADCE0] overflow-hidden shadow-2xs">
                <div className="h-2.5" style={{ backgroundColor: activeTheme.primary }} />
                <div className="p-5 sm:p-6 space-y-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="text-[22px] font-normal text-[#202124] leading-tight">
                        {responses.length} câu trả lời
                      </div>
                      <p className="text-xs text-[#5F6368] mt-1">{formTitle}</p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2.5">
                      <label className="inline-flex items-center gap-2 text-xs text-[#5F6368] cursor-pointer select-none mr-1">
                        <span>Chấp nhận phản hồi</span>
                        <button
                          type="button"
                          role="switch"
                          aria-checked={acceptingResponses}
                          onClick={() => setAcceptingResponses((v) => !v)}
                          className="relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors focus:outline-none"
                          style={{
                            backgroundColor: acceptingResponses
                              ? activeTheme.primary
                              : '#BDC1C6',
                          }}
                        >
                          <span
                            className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition-transform ${
                              acceptingResponses ? 'translate-x-[18px]' : 'translate-x-1'
                            }`}
                          />
                        </button>
                      </label>

                      {responses.length > 0 && (
                        <>
                          <button
                            type="button"
                            onClick={() => setShowSheetsModal(true)}
                            className="btn-press inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded border border-[#DADCE0] hover:bg-[#F8F9FA] text-xs font-medium text-[#202124]"
                            title="Xem trong Trang tính (Google Sheets)"
                          >
                            <FileSpreadsheet className="w-3.5 h-3.5 text-[#0F9D58]" />
                            <span>Xem trong Trang tính</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleCopyTsvForSheets()}
                            className="btn-press inline-flex items-center gap-1 px-2.5 py-1.5 rounded border border-[#DADCE0] hover:bg-[#F8F9FA] text-xs text-[#5F6368]"
                            title="Copy dán thẳng vào Google Sheets"
                          >
                            <Copy className="w-3.5 h-3.5" />
                            <span>Copy</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmAction('clear_responses')}
                            className="btn-press inline-flex items-center gap-1 px-2 py-1.5 rounded border border-[#DADCE0] hover:bg-rose-50 text-xs text-rose-600"
                            title="Xóa tất cả câu trả lời"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </>
                      )}
                    </div>
                  </div>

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
                                ? 'font-semibold'
                                : 'border-transparent text-[#5F6368] hover:text-[#202124]'
                            }`}
                            style={
                              active
                                ? { borderColor: activeTheme.primary, color: activeTheme.primary }
                                : undefined
                            }
                          >
                            {tab.label}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>

              {responses.length === 0 ? (
                <div className="bg-white rounded-lg border border-[#DADCE0] p-8 text-center space-y-2">
                  <div className="text-sm font-medium text-[#202124]">
                    Chưa có câu trả lời nào
                  </div>
                  <p className="text-xs text-[#5F6368]">
                    Hãy bấm &quot;Chạy AI Trả lời&quot; ở cột bên trái hoặc chuyển sang tab &quot;Biểu mẫu (Tự điền)&quot; để tự điền phiếu.
                  </p>
                </div>
              ) : gFormTab === 'summary' ? (
                /* GOOGLE FORMS SUMMARY VIEW */
                <div className="space-y-3">
                  {questionSummaries.map((sum) => {
                    const { question, entries, answeredCount, textAnswers, gridMatrix } = sum;
                    const maxBarCount = Math.max(1, ...entries.map((e) => e.count));
                    const denom = answeredCount > 0 ? answeredCount : responses.length;

                    return (
                      <div
                        key={question.id}
                        className="bg-white rounded-lg border border-[#DADCE0] p-5 sm:p-6 space-y-4 overflow-hidden"
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0 flex-1">
                            <div className="text-[15px] font-normal text-[#202124] break-words leading-snug">
                              {question.title}
                            </div>
                            <div className="text-xs text-[#5F6368] mt-1">
                              {answeredCount} câu trả lời
                            </div>
                          </div>
                          {(question.type === 'multiple_choice' ||
                            question.type === 'dropdown' ||
                            question.type === 'checkboxes' ||
                            question.type === 'linear_scale' ||
                            question.type === 'multiple_choice_grid' ||
                            question.type === 'checkbox_grid') && (
                            <button
                              type="button"
                              onClick={() => void handleCopyTsvForSheets()}
                              title="Sao chép biểu đồ / số liệu"
                              className="shrink-0 inline-flex items-center gap-1.5 px-2.5 py-1 rounded hover:bg-[#F1F3F4] text-xs font-medium text-[#5F6368] transition-colors"
                            >
                              <Copy className="w-3.5 h-3.5" />
                              <span className="hidden sm:inline">Sao chép</span>
                            </button>
                          )}
                        </div>

                        {(question.type === 'multiple_choice' ||
                          question.type === 'dropdown') && (
                          <div className="flex flex-col sm:flex-row items-center sm:items-start gap-6 pt-1">
                            <svg
                              viewBox="0 0 168 168"
                              className="w-[172px] h-[172px] shrink-0"
                            >
                              {buildPieSlices(entries).map((slice, sIdx) => (
                                <g key={`${slice.label}_${sIdx}`}>
                                  <path
                                    d={slice.d}
                                    fill={slice.color}
                                    stroke="#ffffff"
                                    strokeWidth="1.5"
                                  >
                                    <title>
                                      {slice.label}: {slice.count} ({slice.pct}%)
                                    </title>
                                  </path>
                                  {slice.pct >= 6 && (
                                    <text
                                      x={slice.lx}
                                      y={slice.ly}
                                      textAnchor="middle"
                                      dominantBaseline="central"
                                      fill="#ffffff"
                                      fontSize="9.5"
                                      fontWeight="600"
                                    >
                                      {slice.pct}%
                                    </text>
                                  )}
                                </g>
                              ))}
                            </svg>
                            {/* Authentic Google Forms Legend: wrapped full labels with counts & % */}
                            <div className="flex-1 min-w-0 w-full space-y-2.5 pt-1">
                              {entries.map((e, eIdx) => {
                                const pct =
                                  denom > 0
                                    ? Math.round((e.count / denom) * 1000) / 10
                                    : 0;
                                return (
                                  <div
                                    key={`${e.label}_${eIdx}`}
                                    className="flex items-start justify-between gap-2.5 text-[12.5px] text-[#202124] leading-snug"
                                    title={`${e.label}: ${e.count} câu trả lời (${pct}%)`}
                                  >
                                    <div className="flex items-start gap-2.5 min-w-0 flex-1">
                                      <span
                                        className="w-3 h-3 rounded-full shrink-0 mt-0.5"
                                        style={{ backgroundColor: e.color }}
                                      />
                                      <span className="min-w-0 flex-1 break-words">
                                        {e.label}
                                      </span>
                                    </div>
                                    <span className="shrink-0 whitespace-nowrap font-mono text-[11px] text-[#5F6368] tabular-nums">
                                      {e.count} ({pct}%)
                                    </span>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        )}

                        {question.type === 'checkboxes' && (
                          /* Authentic Google Forms Horizontal Bar Chart: wrapped label left, bar + single-line count right */
                          <div className="space-y-3 pt-1">
                            {entries.map((e, eIdx) => {
                              const pct =
                                denom > 0
                                  ? Math.round((e.count / denom) * 1000) / 10
                                  : 0;
                              const widthPct = Math.round((e.count / maxBarCount) * 100);
                              return (
                                <div
                                  key={`${e.label}_${eIdx}`}
                                  className="grid grid-cols-1 sm:grid-cols-[minmax(0,44%)_minmax(0,1fr)] items-center gap-1.5 sm:gap-3"
                                >
                                  <div className="text-[12px] text-[#202124] leading-snug break-words sm:text-right">
                                    {e.label}
                                  </div>
                                  <div className="flex items-center gap-2.5 min-w-0">
                                    <div className="flex-1 min-w-0 h-5 bg-[#F1F3F4] rounded-xs overflow-hidden">
                                      <div
                                        className="h-full transition-[width] duration-300"
                                        style={{
                                          width: `${Math.max(e.count > 0 ? 3 : 0, widthPct)}%`,
                                          backgroundColor: activeTheme.primary,
                                        }}
                                      />
                                    </div>
                                    <span className="shrink-0 whitespace-nowrap text-[11.5px] text-[#202124] tabular-nums min-w-[68px] text-right">
                                      {e.count} ({pct}%)
                                    </span>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        )}

                        {question.type === 'linear_scale' && (
                          /* Authentic Google Forms Vertical Column Chart */
                          <div className="pt-2">
                            <div className="flex items-end justify-around gap-2 h-[150px] border-b border-[#DADCE0] px-2 pb-1">
                              {entries.map((e, eIdx) => {
                                const heightPct = Math.round((e.count / maxBarCount) * 100);
                                const pct =
                                  denom > 0
                                    ? Math.round((e.count / denom) * 1000) / 10
                                    : 0;
                                return (
                                  <div
                                    key={`${e.label}_${eIdx}`}
                                    className="flex-1 min-w-0 flex flex-col items-center justify-end h-full gap-1"
                                  >
                                    <span className="text-[10.5px] text-[#5F6368] whitespace-nowrap tabular-nums">
                                      {e.count > 0 ? `${e.count} (${pct}%)` : '0'}
                                    </span>
                                    <div
                                      className="w-full max-w-[44px] rounded-t-xs transition-[height] duration-300"
                                      style={{
                                        height: `${Math.max(e.count > 0 ? 8 : 2, heightPct)}%`,
                                        backgroundColor: activeTheme.primary,
                                      }}
                                    />
                                  </div>
                                );
                              })}
                            </div>
                            <div className="flex items-center justify-around gap-2 pt-1.5 px-2 text-xs text-[#202124]">
                              {entries.map((e) => (
                                <div key={e.label} className="flex-1 text-center font-medium">
                                  {e.label}
                                </div>
                              ))}
                            </div>
                          </div>
                        )}

                        {(question.type === 'multiple_choice_grid' ||
                          question.type === 'checkbox_grid') && (() => {
                          const gRows = question.gridRows || [];
                          const gCols = question.gridColumns || [];
                          const maxGridCount = Math.max(
                            1,
                            ...gRows.flatMap((r) =>
                              gCols.map((c) => gridMatrix[r]?.[c] || 0)
                            )
                          );
                          return (
                            /* Authentic Google Forms Grouped Vertical Column Chart for Grids */
                            <div className="space-y-3 pt-1">
                              <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11.5px] text-[#5F6368]">
                                {gCols.map((col, cIdx) => (
                                  <span
                                    key={col}
                                    className="inline-flex items-center gap-1.5 min-w-0"
                                  >
                                    <span
                                      className="w-2.5 h-2.5 rounded-xs shrink-0"
                                      style={{
                                        backgroundColor:
                                          GOOGLE_CHART_COLORS[
                                            cIdx % GOOGLE_CHART_COLORS.length
                                          ],
                                      }}
                                    />
                                    <span className="break-words">{col}</span>
                                  </span>
                                ))}
                              </div>

                              <div className="overflow-x-auto pb-1">
                                <div
                                  className="min-w-full"
                                  style={{
                                    minWidth: gRows.length > 4 ? `${gRows.length * 108}px` : '100%',
                                  }}
                                >
                                  <div className="flex items-end justify-around gap-3 h-[160px] border-b border-[#DADCE0] px-2 pt-4">
                                    {gRows.map((row) => {
                                      const rowCounts = gridMatrix[row] || {};
                                      return (
                                        <div
                                          key={row}
                                          className="flex-1 min-w-0 flex items-end justify-center gap-1 h-full"
                                        >
                                          {gCols.map((col, cIdx) => {
                                            const cCount = rowCounts[col] || 0;
                                            const hPct = Math.round(
                                              (cCount / maxGridCount) * 100
                                            );
                                            const pct =
                                              responses.length > 0
                                                ? Math.round(
                                                    (cCount / responses.length) * 1000
                                                  ) / 10
                                                : 0;
                                            return (
                                              <div
                                                key={col}
                                                className="flex-1 max-w-[20px] min-w-[6px] h-full flex flex-col justify-end items-center"
                                                title={`${row} · ${col}: ${cCount} (${pct}%)`}
                                              >
                                                {cCount > 0 && (
                                                  <span className="text-[9.5px] text-[#5F6368] tabular-nums mb-0.5 leading-none">
                                                    {cCount}
                                                  </span>
                                                )}
                                                <div
                                                  className="w-full rounded-t-[2px] transition-[height] duration-300"
                                                  style={{
                                                    height: `${
                                                      cCount > 0 ? Math.max(6, hPct) : 0
                                                    }%`,
                                                    backgroundColor:
                                                      GOOGLE_CHART_COLORS[
                                                        cIdx % GOOGLE_CHART_COLORS.length
                                                      ],
                                                  }}
                                                />
                                              </div>
                                            );
                                          })}
                                        </div>
                                      );
                                    })}
                                  </div>
                                  <div className="flex items-start justify-around gap-3 pt-2 px-2">
                                    {gRows.map((row) => (
                                      <div
                                        key={row}
                                        className="flex-1 min-w-0 text-center text-[11px] text-[#202124] leading-snug break-words"
                                      >
                                        {row}
                                      </div>
                                    ))}
                                  </div>
                                </div>
                              </div>
                            </div>
                          );
                        })()}

                        {(question.type === 'short_answer' ||
                          question.type === 'paragraph' ||
                          question.type === 'date') && (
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
                /* GOOGLE FORMS QUESTION TAB (WITH GROUPED IDENTICAL ANSWERS) */
                <div className="space-y-3">
                  <div className="bg-white rounded-lg border border-[#DADCE0] p-4 flex items-center justify-between gap-2">
                    <button
                      type="button"
                      disabled={selectedQuestionIdx <= 0}
                      onClick={() => setSelectedQuestionIdx((i) => Math.max(0, i - 1))}
                      className="p-1.5 rounded hover:bg-[#F1F3F4] disabled:opacity-30"
                    >
                      <ChevronLeft className="w-4 h-4" />
                    </button>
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
                    <button
                      type="button"
                      disabled={selectedQuestionIdx >= questions.length - 1}
                      onClick={() =>
                        setSelectedQuestionIdx((i) =>
                          Math.min(questions.length - 1, i + 1)
                        )
                      }
                      className="p-1.5 rounded hover:bg-[#F1F3F4] disabled:opacity-30"
                    >
                      <ChevronRight className="w-4 h-4" />
                    </button>
                  </div>

                  {activeQuestion && (
                    <div className="space-y-2">
                      {groupedActiveQuestionAnswers.map((grp, gIdx) => (
                        <div
                          key={gIdx}
                          className="bg-white rounded-lg border border-[#DADCE0] p-4 flex items-start justify-between gap-3"
                        >
                          <div className="space-y-1 min-w-0">
                            <div className="text-sm text-[#202124] break-words">
                              {grp.display}
                            </div>
                            <div className="text-[11px] text-[#5F6368] truncate">
                              {grp.respondents.slice(0, 3).join(', ')}
                              {grp.respondents.length > 3
                                ? ` +${grp.respondents.length - 3} người khác`
                                : ''}
                            </div>
                          </div>
                          <span className="px-2.5 py-0.5 rounded-full bg-[#F1F3F4] text-xs font-medium text-[#202124] shrink-0">
                            {grp.count} câu trả lời
                          </span>
                        </div>
                      ))}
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
                      <div className="flex items-center gap-2">
                        <span className="text-xs text-[#5F6368]">
                          {activeIndividual.respondentLabel}
                          {activeIndividual.respondentEmail
                            ? ` (${activeIndividual.respondentEmail})`
                            : ''}{' '}
                          · {activeIndividual.submittedAt}
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            const targetId = activeIndividual.id;
                            setResponses((prev) => prev.filter((r) => r.id !== targetId));
                            setIndividualIdx((i) => Math.max(0, i - 1));
                            onToast('Đã xóa phản hồi cá nhân này.');
                          }}
                          className="p-1 text-zinc-400 hover:text-rose-600 rounded"
                          title="Xóa phản hồi này"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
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

                          {(q.type === 'multiple_choice' || q.type === 'dropdown') && (
                            <div className="space-y-2">
                              {q.options.map((opt, oIdx) => {
                                const checked = ans === opt;
                                return (
                                  <div
                                    key={`${opt}_${oIdx}`}
                                    className="flex items-center gap-3 text-[13px] text-[#202124]"
                                  >
                                    <span
                                      className="w-4 h-4 rounded-full border-2 flex items-center justify-center"
                                      style={{
                                        borderColor: checked ? activeTheme.primary : '#5F6368',
                                      }}
                                    >
                                      {checked && (
                                        <span
                                          className="w-2 h-2 rounded-full"
                                          style={{ backgroundColor: activeTheme.primary }}
                                        />
                                      )}
                                    </span>
                                    <span className={checked ? 'font-medium' : 'text-[#5F6368]'}>
                                      {opt}
                                    </span>
                                  </div>
                                );
                              })}
                              {typeof ans === 'string' && !q.options.includes(ans) && ans && (
                                <div
                                  className="flex items-center gap-2 text-[13px] font-medium"
                                  style={{ color: activeTheme.primary }}
                                >
                                  <Check className="w-4 h-4" />
                                  <span>{ans}</span>
                                </div>
                              )}
                            </div>
                          )}

                          {q.type === 'checkboxes' && (
                            <div className="space-y-2">
                              {q.options.map((opt, oIdx) => {
                                const checked = Array.isArray(ans) && ans.includes(opt);
                                return (
                                  <div
                                    key={`${opt}_${oIdx}`}
                                    className="flex items-center gap-3 text-[13px] text-[#202124]"
                                  >
                                    <span
                                      className={`w-4 h-4 rounded-xs border-2 flex items-center justify-center text-[10px] font-bold ${
                                        checked ? 'text-white' : 'border-[#5F6368]'
                                      }`}
                                      style={
                                        checked
                                          ? {
                                              borderColor: activeTheme.primary,
                                              backgroundColor: activeTheme.primary,
                                            }
                                          : undefined
                                      }
                                    >
                                      {checked ? '✓' : ''}
                                    </span>
                                    <span className={checked ? 'font-medium' : 'text-[#5F6368]'}>
                                      {opt}
                                    </span>
                                  </div>
                                );
                              })}
                              {Array.isArray(ans) &&
                                ans
                                  .filter((x) => !q.options.includes(x) && Boolean(x))
                                  .map((customAns, cIdx) => (
                                    <div
                                      key={`other_${cIdx}`}
                                      className="flex items-center gap-2 text-[13px] font-medium"
                                      style={{ color: activeTheme.primary }}
                                    >
                                      <Check className="w-4 h-4" />
                                      <span>{customAns}</span>
                                    </div>
                                  ))}
                            </div>
                          )}

                          {q.type === 'linear_scale' && (
                            <div className="flex items-center justify-between gap-2 pt-1 text-xs text-[#5F6368]">
                              <span>{q.scaleMinLabel || q.scaleMin || 1}</span>
                              <div className="flex items-center gap-4">
                                {getScaleRange(q).map((n) => {
                                  const checked = Number(ans) === n;
                                  return (
                                    <div key={n} className="flex flex-col items-center gap-1">
                                      <span>{n}</span>
                                      <span
                                        className="w-4 h-4 rounded-full border-2 flex items-center justify-center"
                                        style={{
                                          borderColor: checked ? activeTheme.primary : '#5F6368',
                                        }}
                                      >
                                        {checked && (
                                          <span
                                            className="w-2 h-2 rounded-full"
                                            style={{ backgroundColor: activeTheme.primary }}
                                          />
                                        )}
                                      </span>
                                    </div>
                                  );
                                })}
                              </div>
                              <span>{q.scaleMaxLabel || q.scaleMax || 5}</span>
                            </div>
                          )}

                          {(q.type === 'multiple_choice_grid' ||
                            q.type === 'checkbox_grid') && (
                            <div className="overflow-x-auto">
                              <table className="w-full text-xs border-collapse">
                                <thead>
                                  <tr>
                                    <th className="p-1.5 text-left" />
                                    {(q.gridColumns || []).map((col, cIdx) => (
                                      <th
                                        key={`${col}_${cIdx}`}
                                        className="p-1.5 text-center font-normal text-[#5F6368]"
                                      >
                                        {col}
                                      </th>
                                    ))}
                                  </tr>
                                </thead>
                                <tbody>
                                  {(q.gridRows || []).map((row, rIdx) => {
                                    const rowObj =
                                      ans && typeof ans === 'object' && !Array.isArray(ans)
                                        ? (ans as Record<string, string | string[]>)
                                        : {};
                                    const rowVal = rowObj[row];
                                    return (
                                      <tr key={`${row}_${rIdx}`} className="bg-[#F8F9FA] border-b-2 border-white">
                                        <td className="p-2 text-[#202124]">{row}</td>
                                        {(q.gridColumns || []).map((col, cIdx) => {
                                          const checked = Array.isArray(rowVal)
                                            ? rowVal.includes(col)
                                            : rowVal === col;
                                          return (
                                            <td key={`${col}_${cIdx}`} className="p-2 text-center">
                                              <span
                                                className={`inline-flex w-3.5 h-3.5 items-center justify-center border-2 ${
                                                  q.type === 'multiple_choice_grid'
                                                    ? 'rounded-full'
                                                    : 'rounded-xs'
                                                } ${checked ? 'text-white' : 'border-[#9AA0A6]'}`}
                                                style={
                                                  checked
                                                    ? {
                                                        borderColor: activeTheme.primary,
                                                        backgroundColor: activeTheme.primary,
                                                      }
                                                    : undefined
                                                }
                                              >
                                                {checked ? '✓' : ''}
                                              </span>
                                            </td>
                                          );
                                        })}
                                      </tr>
                                    );
                                  })}
                                </tbody>
                              </table>
                            </div>
                          )}

                          {(q.type === 'short_answer' ||
                            q.type === 'paragraph' ||
                            q.type === 'date') && (
                            <div className="bg-[#F8F9FA] rounded px-3 py-2 text-[13px] text-[#202124]">
                              {String(ans ?? '')}
                            </div>
                          )}
                        </div>
                      );
                    })}
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {/* IN-APP GOOGLE SHEETS PREVIEW MODAL */}
      {showSheetsModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Xem trước Google Sheets"
          onClick={() => setShowSheetsModal(false)}
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-2xl border border-zinc-200 shadow-xl w-full max-w-6xl max-h-[88vh] flex flex-col overflow-hidden"
          >
            <div className="px-4 py-3 bg-[#F8F9FA] border-b border-zinc-200 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <FileSpreadsheet className="w-5 h-5 text-[#0F9D58]" />
                <div>
                  <div className="text-sm font-bold text-[#202124]">
                    {formTitle} (Câu trả lời) — Google Sheets Preview
                  </div>
                  <div className="text-[11px] text-[#5F6368]">
                    {responses.length} dòng × {questions.length + (collectEmail ? 3 : 2)} cột
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleCopyTsvForSheets()}
                  className="btn-press px-3 py-1.5 rounded-lg border border-zinc-200 bg-white hover:bg-zinc-50 text-xs font-semibold text-slate-700 inline-flex items-center gap-1.5"
                >
                  <Copy className="w-3.5 h-3.5" />
                  <span>Copy dán Sheets</span>
                </button>
                <button
                  type="button"
                  onClick={handleExportGoogleSheetsCsv}
                  className="btn-press px-3 py-1.5 rounded-lg bg-[#0F9D58] hover:bg-[#0B8043] text-white text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5" />
                  <span>Tải .CSV</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowSheetsModal(false)}
                  className="p-1.5 rounded-lg text-zinc-500 hover:bg-zinc-200"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-auto">
              <table className="w-full text-xs border-collapse">
                <thead className="bg-[#F1F3F4] sticky top-0 z-10">
                  <tr>
                    <th className="border border-zinc-300 px-2.5 py-2 text-center font-mono text-zinc-500 w-10">
                      #
                    </th>
                    {buildSpreadsheetMatrix().headers.map((h, i) => (
                      <th
                        key={i}
                        className="border border-zinc-300 px-3 py-2 text-left font-semibold text-[#202124] min-w-[160px] max-w-[260px]"
                      >
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {buildSpreadsheetMatrix().rows.map((row, rIdx) => (
                    <tr key={rIdx} className="hover:bg-emerald-50/30">
                      <td className="border border-zinc-200 px-2 py-1.5 text-center font-mono text-zinc-400 bg-[#F8F9FA]">
                        {rIdx + 1}
                      </td>
                      {row.map((cell, cIdx) => (
                        <td
                          key={cIdx}
                          className="border border-zinc-200 px-3 py-1.5 text-[#202124] align-top"
                        >
                          {cell}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* CONFIRM DESTRUCTIVE ACTION MODAL */}
      {confirmAction && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Xác nhận thao tác"
          onClick={() => setConfirmAction(null)}
          className="fixed inset-0 z-[60] bg-slate-950/50 backdrop-blur-[2px] flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-2xl border border-zinc-200 shadow-2xl w-full max-w-sm p-5 space-y-4"
          >
            <div className="space-y-1">
              <h4 className="text-sm font-bold text-slate-900">
                {confirmAction === 'reset_form'
                  ? 'Làm mới toàn bộ Google Form?'
                  : `Xóa toàn bộ ${responses.length} câu trả lời?`}
              </h4>
              <p className="text-xs text-zinc-600 leading-relaxed">
                {confirmAction === 'reset_form'
                  ? 'Bộ câu hỏi hiện tại và toàn bộ phiếu phản hồi sẽ được đặt lại về mẫu mặc định.'
                  : 'Toàn bộ phiếu phản hồi đã thu thập sẽ bị xóa khỏi trình duyệt. Bạn có thể xuất .CSV trước nếu cần lưu lại.'}
              </p>
            </div>
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-zinc-100">
              <button
                type="button"
                onClick={() => setConfirmAction(null)}
                className="btn-press px-3.5 py-1.5 text-xs font-semibold text-slate-700 bg-zinc-100 hover:bg-zinc-200 rounded-lg"
              >
                Hủy
              </button>
              <button
                type="button"
                onClick={() => {
                  const action = confirmAction;
                  setConfirmAction(null);
                  if (action === 'reset_form') {
                    handleResetForm();
                  } else {
                    setResponses([]);
                    onToast('Đã xóa tất cả câu trả lời.');
                  }
                }}
                className="btn-press px-3.5 py-1.5 text-xs font-bold text-white bg-rose-600 hover:bg-rose-700 rounded-lg"
              >
                {confirmAction === 'reset_form' ? 'Xác nhận làm mới' : 'Xác nhận xóa hết'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
