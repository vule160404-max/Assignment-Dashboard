export type GoogleFormQuestionType =
  | 'multiple_choice'
  | 'checkboxes'
  | 'dropdown'
  | 'linear_scale'
  | 'multiple_choice_grid'
  | 'checkbox_grid'
  | 'short_answer'
  | 'paragraph'
  | 'date';

export interface GoogleFormQuestion {
  id: string;
  title: string;
  description?: string;
  type: GoogleFormQuestionType;
  required: boolean;
  options: string[];
  allowOther?: boolean;
  scaleMin?: number;
  scaleMax?: number;
  scaleMinLabel?: string;
  scaleMaxLabel?: string;
  gridRows?: string[];
  gridColumns?: string[];
}

export type GoogleFormAnswerValue =
  | string
  | string[]
  | number
  | Record<string, string | string[]>;

export interface GoogleFormResponseRow {
  id: string;
  submittedAt: string;
  respondentEmail?: string;
  respondentLabel: string;
  answers: Record<string, GoogleFormAnswerValue>;
}

export interface GoogleFormTheme {
  id: string;
  label: string;
  primary: string;
  primaryHover: string;
  bgTint: string;
}

export const GOOGLE_FORM_THEMES: GoogleFormTheme[] = [
  { id: 'purple', label: 'Tím mặc định', primary: '#673AB7', primaryHover: '#5E35B1', bgTint: '#F0EBF8' },
  { id: 'indigo', label: 'Chàm', primary: '#3F51B5', primaryHover: '#303F9F', bgTint: '#ECEEF8' },
  { id: 'blue', label: 'Xanh dương', primary: '#1A73E8', primaryHover: '#1557B0', bgTint: '#E8F0FE' },
  { id: 'teal', label: 'Xanh ngọc', primary: '#009688', primaryHover: '#00796B', bgTint: '#E0F2F1' },
  { id: 'green', label: 'Xanh lá', primary: '#0F9D58', primaryHover: '#0B8043', bgTint: '#E6F4EA' },
  { id: 'orange', label: 'Cam', primary: '#E65100', primaryHover: '#BF360C', bgTint: '#FFF3E0' },
  { id: 'red', label: 'Đỏ', primary: '#D93025', primaryHover: '#B31412', bgTint: '#FCE8E6' },
];

export const GOOGLE_CHART_COLORS = [
  '#3366CC',
  '#DC3912',
  '#FF9900',
  '#109618',
  '#990099',
  '#0099C6',
  '#DD4477',
  '#66AA00',
  '#B82E2E',
  '#316395',
];

export const QUESTION_TYPE_LABELS: Record<GoogleFormQuestionType, string> = {
  multiple_choice: 'Trắc nghiệm (1 chọn)',
  checkboxes: 'Hộp kiểm (Nhiều chọn)',
  dropdown: 'Menu thả xuống',
  linear_scale: 'Thang đo tuyến tính',
  multiple_choice_grid: 'Lưới trắc nghiệm',
  checkbox_grid: 'Lưới hộp kiểm',
  short_answer: 'Trả lời ngắn',
  paragraph: 'Đoạn văn',
  date: 'Ngày / Thời gian',
};

export const DEFAULT_FORM_QUESTIONS: GoogleFormQuestion[] = [
  {
    id: 'q1',
    title: 'Bạn đang là sinh viên năm mấy?',
    type: 'multiple_choice',
    required: true,
    options: ['Năm 1', 'Năm 2', 'Năm 3', 'Năm 4', 'Học viên Cao học'],
    allowOther: false,
  },
  {
    id: 'q2',
    title: 'Bạn thường sử dụng công cụ AI nào khi viết bài học thuật? (Chọn nhiều)',
    type: 'checkboxes',
    required: true,
    options: ['ChatGPT', 'Gemini', 'Claude', 'Grammarly', 'QuillBot'],
    allowOther: true,
  },
  {
    id: 'q3',
    title: 'Mức độ hài lòng của bạn với phản hồi ngữ pháp từ AI',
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
    title: 'Đánh giá chi tiết các khía cạnh hỗ trợ của AI',
    type: 'multiple_choice_grid',
    required: true,
    options: [],
    gridRows: ['Độ chính xác học thuật', 'Tốc độ phản hồi', 'Khả năng gợi ý trích dẫn'],
    gridColumns: ['Kém', 'Trung bình', 'Khá', 'Tốt', 'Rất tốt'],
  },
  {
    id: 'q5',
    title: 'Lợi ích lớn nhất bạn nhận được khi dùng AI sửa bài là gì?',
    type: 'short_answer',
    required: true,
    options: [],
  },
  {
    id: 'q6',
    title: 'Bạn có lo ngại nào về việc phụ thuộc quá mức hoặc sai lệch trích dẫn khi dùng AI không? Hãy chia sẻ ngắn gọn.',
    type: 'paragraph',
    required: false,
    options: [],
  },
];

export type RawAiRespondentRow = {
  respondentLabel?: string;
  respondentEmail?: string;
  answers?: Record<string, GoogleFormAnswerValue>;
};

function sanitizeJsonStringLiterals(input: string): string {
  let out = '';
  let inString = false;
  let escaped = false;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (escaped) {
      out += ch;
      escaped = false;
      continue;
    }
    if (ch === '\\') {
      out += ch;
      escaped = true;
      continue;
    }
    if (ch === '"') {
      inString = !inString;
      out += ch;
      continue;
    }
    if (inString) {
      if (ch === '\n') {
        out += '\\n';
        continue;
      }
      if (ch === '\r') {
        out += '\\r';
        continue;
      }
      if (ch === '\t') {
        out += '\\t';
        continue;
      }
    }
    out += ch;
  }
  return out;
}

export function repairCommonJsonIssues(text: string): string {
  const sanitized = sanitizeJsonStringLiterals(text);
  let out = '';
  let inString = false;
  let escaped = false;

  for (let i = 0; i < sanitized.length; i++) {
    const ch = sanitized[i];
    if (escaped) {
      out += ch;
      escaped = false;
      continue;
    }
    if (inString) {
      if (ch === '\\') {
        out += ch;
        escaped = true;
        continue;
      }
      if (ch === '"') {
        inString = false;
      }
      out += ch;
      continue;
    }

    if (ch === '"') {
      inString = true;
      out += ch;
      continue;
    }

    if (ch === ',') {
      let j = i + 1;
      while (j < sanitized.length && /\s/.test(sanitized[j])) {
        j++;
      }
      if (j < sanitized.length && (sanitized[j] === '}' || sanitized[j] === ']')) {
        // Drop trailing comma outside string literals
        continue;
      }
    }

    out += ch;

    if (ch === '}') {
      let j = i + 1;
      while (j < sanitized.length && /\s/.test(sanitized[j])) {
        j++;
      }
      if (j < sanitized.length && sanitized[j] === '{') {
        out += ',';
      }
    }
  }

  return out;
}

function extractBalancedObjects<T extends Record<string, unknown>>(
  text: string,
  requiredKey: string
): T[] {
  const recovered: T[] = [];
  let inString = false;
  let escaped = false;
  let depth = 0;
  let objStart = -1;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === '\\' && inString) {
      escaped = true;
      continue;
    }
    if (ch === '"') {
      inString = !inString;
      continue;
    }
    if (inString) continue;

    if (ch === '{') {
      if (depth === 0) objStart = i;
      depth++;
    } else if (ch === '}') {
      if (depth > 0) depth--;
      if (depth === 0 && objStart !== -1) {
        const candidate = text.slice(objStart, i + 1);
        objStart = -1;
        if (candidate.includes(`"${requiredKey}"`)) {
          try {
            const parsed = JSON.parse(repairCommonJsonIssues(candidate)) as T;
            if (parsed && typeof parsed === 'object' && requiredKey in parsed) {
              recovered.push(parsed);
            }
          } catch {
            // Skip broken item
          }
        }
      }
    }
  }
  return recovered;
}

export function parseJsonPayload(raw: string): { responses: RawAiRespondentRow[] } {
  const cleaned = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  const candidates: string[] = [cleaned];
  const objStart = cleaned.indexOf('{');
  const objEnd = cleaned.lastIndexOf('}');
  if (objStart !== -1 && objEnd > objStart) {
    candidates.push(cleaned.slice(objStart, objEnd + 1));
  }
  const arrStart = cleaned.indexOf('[');
  const arrEnd = cleaned.lastIndexOf(']');
  if (arrStart !== -1 && arrEnd > arrStart) {
    candidates.push(cleaned.slice(arrStart, arrEnd + 1));
  }

  for (const cand of candidates) {
    for (const attempt of [cand, repairCommonJsonIssues(cand)]) {
      try {
        const parsed = JSON.parse(attempt) as
          | { responses?: RawAiRespondentRow[] }
          | RawAiRespondentRow[];
        if (Array.isArray(parsed)) {
          const valid = parsed.filter((r) => r && typeof r === 'object' && r.answers);
          if (valid.length > 0) return { responses: valid };
        } else if (parsed && Array.isArray(parsed.responses)) {
          const valid = parsed.responses.filter(
            (r) => r && typeof r === 'object' && r.answers
          );
          if (valid.length > 0) return { responses: valid };
        }
      } catch {
        // continue
      }
    }
  }

  const responsesIdx = cleaned.indexOf('"responses"');
  const sliceFromResponses =
    responsesIdx !== -1
      ? cleaned.slice(cleaned.indexOf('[', responsesIdx) + 1)
      : cleaned;
  const recovered = extractBalancedObjects<RawAiRespondentRow>(
    sliceFromResponses,
    'answers'
  );
  if (recovered.length > 0) {
    return { responses: recovered };
  }

  throw new Error('AI không trả về đúng cấu trúc JSON (vui lòng bấm chạy lại).');
}

export function parseGeneratedQuestionsJson(raw: string): GoogleFormQuestion[] {
  const cleaned = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  const candidates: string[] = [cleaned];
  const objStart = cleaned.indexOf('{');
  const objEnd = cleaned.lastIndexOf('}');
  if (objStart !== -1 && objEnd > objStart) {
    candidates.push(cleaned.slice(objStart, objEnd + 1));
  }
  const arrStart = cleaned.indexOf('[');
  const arrEnd = cleaned.lastIndexOf(']');
  if (arrStart !== -1 && arrEnd > arrStart) {
    candidates.push(cleaned.slice(arrStart, arrEnd + 1));
  }

  let rawList: Array<Partial<GoogleFormQuestion>> = [];
  for (const cand of candidates) {
    for (const attempt of [cand, repairCommonJsonIssues(cand)]) {
      try {
        const parsed = JSON.parse(attempt) as
          | { questions?: Array<Partial<GoogleFormQuestion>> }
          | Array<Partial<GoogleFormQuestion>>;
        if (Array.isArray(parsed)) {
          rawList = parsed;
          break;
        }
        if (parsed && Array.isArray(parsed.questions)) {
          rawList = parsed.questions;
          break;
        }
      } catch {
        // continue
      }
    }
    if (rawList.length > 0) break;
  }

  if (rawList.length === 0) {
    rawList = extractBalancedObjects<Partial<GoogleFormQuestion>>(cleaned, 'title');
  }

  const validTypes = new Set<GoogleFormQuestionType>([
    'multiple_choice',
    'checkboxes',
    'dropdown',
    'linear_scale',
    'multiple_choice_grid',
    'checkbox_grid',
    'short_answer',
    'paragraph',
    'date',
  ]);

  return rawList
    .filter((item) => item && typeof item.title === 'string' && item.title.trim())
    .map((item, idx) => {
      const qType: GoogleFormQuestionType =
        item.type && validTypes.has(item.type) ? item.type : 'multiple_choice';
      const rawMinVal: unknown = item.scaleMin;
      const rawMin =
        typeof rawMinVal === 'number' ||
        (typeof rawMinVal === 'string' && rawMinVal.trim() !== '')
          ? Number(rawMinVal)
          : NaN;
      const scaleMin = Number.isFinite(rawMin)
        ? Math.max(0, Math.min(1, Math.round(rawMin)))
        : 1;
      const rawMaxVal: unknown = item.scaleMax;
      const rawMax =
        typeof rawMaxVal === 'number' ||
        (typeof rawMaxVal === 'string' && rawMaxVal.trim() !== '')
          ? Number(rawMaxVal)
          : NaN;
      const scaleMax = Number.isFinite(rawMax)
        ? Math.max(2, Math.min(10, Math.round(rawMax)))
        : 5;
      return {
        id: `q_${Date.now()}_${idx + 1}`,
        title: String(item.title).trim(),
        description: item.description ? String(item.description).trim() : undefined,
        type: qType,
        required: item.required !== false,
        options: Array.isArray(item.options)
          ? item.options.map((o) => String(o).trim()).filter(Boolean)
          : [],
        allowOther: Boolean(item.allowOther),
        scaleMin: qType === 'linear_scale' ? scaleMin : undefined,
        scaleMax: qType === 'linear_scale' ? scaleMax : undefined,
        scaleMinLabel: item.scaleMinLabel ? String(item.scaleMinLabel) : undefined,
        scaleMaxLabel: item.scaleMaxLabel ? String(item.scaleMaxLabel) : undefined,
        gridRows: Array.isArray(item.gridRows)
          ? item.gridRows.map((r) => String(r).trim()).filter(Boolean)
          : undefined,
        gridColumns: Array.isArray(item.gridColumns)
          ? item.gridColumns.map((c) => String(c).trim()).filter(Boolean)
          : undefined,
      };
    });
}

export function buildPieSlices(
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
      const midAngle = (startAngle + endAngle) / 2;
      const largeArc = pct > 0.5 ? 1 : 0;
      const r = 74;
      const cx = 84;
      const cy = 84;
      const x1 = cx + r * Math.cos(startAngle);
      const y1 = cy + r * Math.sin(startAngle);
      const x2 = cx + r * Math.cos(endAngle);
      const y2 = cy + r * Math.sin(endAngle);
      const lx = cx + r * 0.62 * Math.cos(midAngle);
      const ly = cy + r * 0.62 * Math.sin(midAngle);
      const d =
        pct >= 0.999
          ? `M ${cx} ${cy - r} A ${r} ${r} 0 1 1 ${cx - 0.01} ${cy - r} Z`
          : `M ${cx} ${cy} L ${x1} ${y1} A ${r} ${r} 0 ${largeArc} 1 ${x2} ${y2} Z`;
      return {
        ...item,
        d,
        lx,
        ly,
        pct: Math.round(pct * 1000) / 10,
      };
    });
}

export function computeScaleStats(values: number[]) {
  if (values.length === 0) {
    return { mean: 0, median: 0, sd: 0 };
  }
  const sorted = [...values].sort((a, b) => a - b);
  const sum = sorted.reduce((a, b) => a + b, 0);
  const mean = sum / sorted.length;
  const mid = Math.floor(sorted.length / 2);
  const median =
    sorted.length % 2 !== 0 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  const denom = sorted.length > 1 ? sorted.length - 1 : 1;
  const variance =
    sorted.reduce((acc, v) => acc + Math.pow(v - mean, 2), 0) / denom;
  const sd = Math.sqrt(variance);
  return {
    mean: Math.round(mean * 100) / 100,
    median: Math.round(median * 100) / 100,
    sd: Math.round(sd * 100) / 100,
  };
}

export function formatAnswerDisplay(
  q: GoogleFormQuestion,
  ans: GoogleFormAnswerValue | undefined
): string {
  if (ans === undefined || ans === null) return '';
  if (Array.isArray(ans)) return ans.join(', ');
  if (typeof ans === 'object') {
    return (q.gridRows || Object.keys(ans))
      .map((row) => {
        const val = (ans as Record<string, string | string[]>)[row];
        if (!val) return null;
        return `${row}: ${Array.isArray(val) ? val.join(', ') : val}`;
      })
      .filter(Boolean)
      .join(' | ');
  }
  return String(ans);
}

const SECTION_HEADER_RE =
  /^(?:phần|phan|section|chương|chuong|part)\s+[0-9ivxlcdm]+\b/i;

const EXPLICIT_QUESTION_PREFIX_RE =
  /^(?:câu(?:\s+hỏi)?|cau(?:\s+hoi)?|question|q)\s*\d+\s*[.:)\-–]?\s*/i;

const NUMBERED_QUESTION_PREFIX_RE = /^\d+\s*[.)]\s+/;

const OPTION_BULLET_RE =
  /^(?:[-*•◦▪]+|\[\s?\]|\(\s?\)|[A-Ha-h][.)]|\d+[.)])\s+/;

const GRID_ROWS_HEADER_RE =
  /^(?:các\s+hàng|hàng|rows?)(?:\s*\([^)]*\))?\s*:?\s*$/i;

const GRID_COLS_HEADER_RE =
  /^(?:các\s+cột|cột|columns?|cols?)(?:\s*\([^)]*\))?\s*:?\s*$/i;

const OTHER_OPTION_RE =
  /^(?:mục\s+)?(?:khác|other)(?:\s*\((?:ghi\s+rõ|nêu\s+rõ|vui\s+lòng\s+ghi\s+rõ|specify)[^)]*\))?\s*:?\s*\.{0,3}$/i;

function stripOptionBullet(line: string): string {
  return line.replace(OPTION_BULLET_RE, '').trim();
}

function detectQuestionTypeAndCleanTitle(rawTitleLine: string): {
  title: string;
  type: GoogleFormQuestionType | null;
  required: boolean;
  scaleMin?: number;
  scaleMax?: number;
} {
  let title = rawTitleLine.trim();
  title = title.replace(EXPLICIT_QUESTION_PREFIX_RE, '').trim();
  title = title.replace(NUMBERED_QUESTION_PREFIX_RE, '').trim();

  let required = true;
  if (/\((?:không\s+bắt\s+buộc|optional)\)/i.test(title)) {
    required = false;
    title = title.replace(/\((?:không\s+bắt\s+buộc|optional)\)\s*/gi, '').trim();
  }

  let detectedType: GoogleFormQuestionType | null = null;
  const lower = title.toLowerCase();
  const parenChunks = Array.from(title.matchAll(/[(\[]([^)\]]+)[)\]]/g))
    .map((m) => m[1].toLowerCase())
    .join(' | ');

  // Detect optional scale bounds e.g. "(1-7)", "(0-10)", "thang 1–7"
  let scaleMin: number | undefined;
  let scaleMax: number | undefined;
  const scaleRangeMatch =
    parenChunks.match(/\b([01])\s*[-–—]\s*(10|[3-9])\b/) ||
    lower.match(/(?:thang(?:\s+đo)?|likert|scale)\s*(?:từ\s*)?([01])\s*(?:[-–—]|đến|to)\s*(10|[3-9])\b/i);
  if (scaleRangeMatch) {
    scaleMin = Number(scaleRangeMatch[1]);
    scaleMax = Number(scaleRangeMatch[2]);
  }

  if (
    parenChunks.includes('lưới hộp kiểm') ||
    parenChunks.includes('checkbox grid') ||
    lower.includes('lưới hộp kiểm') ||
    lower.includes('checkbox grid')
  ) {
    detectedType = 'checkbox_grid';
  } else if (
    parenChunks.includes('lưới trắc nghiệm') ||
    parenChunks.includes('multiple choice grid') ||
    lower.includes('lưới trắc nghiệm') ||
    lower.includes('multiple choice grid')
  ) {
    detectedType = 'multiple_choice_grid';
  } else if (
    parenChunks.includes('hộp kiểm') ||
    parenChunks.includes('checkbox') ||
    lower.includes('chọn nhiều') ||
    lower.includes('chọn tối đa')
  ) {
    detectedType = 'checkboxes';
  } else if (
    parenChunks.includes('menu thả xuống') ||
    parenChunks.includes('dropdown')
  ) {
    detectedType = 'dropdown';
  } else if (
    parenChunks.includes('thang đo') ||
    parenChunks.includes('linear scale') ||
    parenChunks.includes('likert') ||
    scaleRangeMatch !== null
  ) {
    detectedType = 'linear_scale';
  } else if (
    parenChunks.includes('đoạn văn') ||
    parenChunks.includes('paragraph') ||
    parenChunks.includes('tự luận')
  ) {
    detectedType = 'paragraph';
  } else if (
    parenChunks.includes('trả lời ngắn') ||
    parenChunks.includes('short answer')
  ) {
    detectedType = 'short_answer';
  } else if (/\((?:ngày|date|thời gian)\)/i.test(lower)) {
    detectedType = 'date';
  } else if (
    parenChunks.includes('trắc nghiệm') ||
    parenChunks.includes('multiple choice') ||
    parenChunks.includes('1 lựa chọn') ||
    parenChunks.includes('một lựa chọn')
  ) {
    detectedType = 'multiple_choice';
  }

  // Strip pure type-hint parentheticals at the start (e.g. "(Trắc nghiệm): ...") or end
  title = title
    .replace(
      /^\((?:trắc\s+nghiệm(?:\s*[-–]\s*1\s*lựa\s*chọn)?|multiple\s+choice|hộp\s+kiểm|checkbox(?:es)?|lưới\s+trắc\s+nghiệm|lưới\s+hộp\s+kiểm|đoạn\s+văn|trả\s+lời\s+ngắn|menu\s+thả\s+xuống|thang\s+đo(?:\s+tuyến\s+tính)?(?:\s*[01]\s*[-–—]\s*(?:10|[3-9]))?)\)\s*:?\s*/i,
      ''
    )
    .replace(
      /\s*\((?:trắc\s+nghiệm(?:\s*[-–]\s*1\s*lựa\s*chọn)?|multiple\s+choice|đoạn\s+văn|paragraph|trả\s+lời\s+ngắn|short\s+answer|menu\s+thả\s+xuống|dropdown|thang\s+đo(?:\s+tuyến\s+tính)?(?:\s*[01]\s*[-–—]\s*(?:10|[3-9]))?|likert(?:\s*[01]\s*[-–—]\s*(?:10|[3-9]))?|[01]\s*[-–—]\s*(?:10|[3-9])|ngày(?:\s*\/\s*thời\s+gian)?|chọn\s+loại\s+câu\s+hỏi:[^)]+)\)\s*$/i,
      ''
    )
    .replace(/\s*\(Hộp\s+kiểm\s*[-–]\s*(Chọn\s+[^)]+)\)/i, ' ($1)')
    .replace(/\s*\(Hộp\s+kiểm\)\s*$/i, '')
    .trim();

  return { title, type: detectedType, required, scaleMin, scaleMax };
}

function buildQuestionFromLines(
  lines: string[],
  idxSeed: number
): GoogleFormQuestion | null {
  if (lines.length === 0) return null;
  const {
    title,
    type: hintedType,
    required,
    scaleMin,
    scaleMax,
  } = detectQuestionTypeAndCleanTitle(lines[0]);
  if (!title) return null;

  const bodyLines = lines.slice(1);
  const gridRows: string[] = [];
  const gridCols: string[] = [];
  const rawOptions: string[] = [];
  let gridSection: 'none' | 'rows' | 'cols' = 'none';

  for (const rawLine of bodyLines) {
    const line = rawLine.trim();
    if (!line) continue;
    if (GRID_ROWS_HEADER_RE.test(line)) {
      gridSection = 'rows';
      continue;
    }
    if (GRID_COLS_HEADER_RE.test(line)) {
      gridSection = 'cols';
      continue;
    }
    const cleaned = stripOptionBullet(line);
    if (!cleaned) continue;

    if (gridSection === 'rows') {
      gridRows.push(cleaned);
    } else if (gridSection === 'cols') {
      gridCols.push(cleaned);
    } else {
      rawOptions.push(cleaned);
    }
  }

  let allowOther = false;
  const options: string[] = [];
  for (const opt of rawOptions) {
    if (OTHER_OPTION_RE.test(opt)) {
      allowOther = true;
    } else {
      options.push(opt);
    }
  }

  let resolvedType: GoogleFormQuestionType =
    hintedType ||
    (gridRows.length > 0 || gridCols.length > 0
      ? 'multiple_choice_grid'
      : options.length > 0 || allowOther
      ? 'multiple_choice'
      : 'paragraph');

  if (
    (resolvedType === 'multiple_choice' ||
      resolvedType === 'checkboxes' ||
      resolvedType === 'dropdown') &&
    options.length === 0 &&
    !allowOther &&
    !hintedType
  ) {
    resolvedType = 'short_answer';
  }

  const isChoice =
    resolvedType === 'multiple_choice' ||
    resolvedType === 'checkboxes' ||
    resolvedType === 'dropdown';
  const isGrid =
    resolvedType === 'multiple_choice_grid' ||
    resolvedType === 'checkbox_grid';

  return {
    id: `q_paste_${Date.now()}_${idxSeed}`,
    title,
    type: resolvedType,
    required,
    options: isChoice
      ? options.length > 0
        ? options
        : ['Lựa chọn 1', 'Lựa chọn 2']
      : [],
    allowOther: resolvedType === 'multiple_choice' || resolvedType === 'checkboxes' ? allowOther : false,
    scaleMin: resolvedType === 'linear_scale' ? (scaleMin ?? 1) : undefined,
    scaleMax: resolvedType === 'linear_scale' ? (scaleMax ?? 5) : undefined,
    scaleMinLabel:
      resolvedType === 'linear_scale' ? 'Hoàn toàn không đồng ý' : undefined,
    scaleMaxLabel:
      resolvedType === 'linear_scale' ? 'Hoàn toàn đồng ý' : undefined,
    gridRows: isGrid
      ? gridRows.length > 0
        ? gridRows
        : ['Tiêu chí 1', 'Tiêu chí 2']
      : undefined,
    gridColumns: isGrid
      ? gridCols.length > 0
        ? gridCols
        : ['Kém', 'Trung bình', 'Khá', 'Tốt', 'Rất tốt']
      : undefined,
  };
}

/**
 * Parses pasted questionnaire text (e.g. from Word, Docs, ChatGPT) into structured GoogleFormQuestion items.
 * Supports "Câu X.", "1.", grid rows/cols, type hints, and blank-line-separated blocks.
 */
export function parseBulkSurveyTextToQuestions(
  rawText: string
): GoogleFormQuestion[] {
  const normalized = rawText.replace(/\r\n/g, '\n').trim();
  if (!normalized) return [];

  const rawLines = normalized.split('\n');
  const hasKeywordQuestions = rawLines.some((line) =>
    EXPLICIT_QUESTION_PREFIX_RE.test(line.trim())
  );
  const hasNumberedQuestions =
    !hasKeywordQuestions &&
    rawLines.some((line) => NUMBERED_QUESTION_PREFIX_RE.test(line.trim()));
  const hasExplicitQuestions = hasKeywordQuestions || hasNumberedQuestions;

  const blocks: string[][] = [];
  let currentBlock: string[] = [];

  for (const rawLine of rawLines) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      if (!hasExplicitQuestions && currentBlock.length > 0) {
        blocks.push(currentBlock);
        currentBlock = [];
      }
      continue;
    }

    if (SECTION_HEADER_RE.test(trimmed) || /^[-_=]{3,}$/.test(trimmed)) {
      if (currentBlock.length > 0) {
        blocks.push(currentBlock);
        currentBlock = [];
      }
      continue;
    }

    const startsNewQuestion = hasKeywordQuestions
      ? EXPLICIT_QUESTION_PREFIX_RE.test(trimmed)
      : NUMBERED_QUESTION_PREFIX_RE.test(trimmed);

    if (hasExplicitQuestions && startsNewQuestion) {
      if (currentBlock.length > 0) {
        blocks.push(currentBlock);
      }
      currentBlock = [trimmed];
      continue;
    }

    // Ignore document preamble lines appearing before the first explicit question
    if (hasExplicitQuestions && currentBlock.length === 0) {
      continue;
    }

    currentBlock.push(trimmed);
  }

  if (currentBlock.length > 0) {
    blocks.push(currentBlock);
  }

  const parsed: GoogleFormQuestion[] = [];
  blocks.forEach((block, idx) => {
    const q = buildQuestionFromLines(block, idx + 1);
    if (q) parsed.push(q);
  });
  return parsed;
}

/**
 * Parses a single pasted question + answers block for the "+ Thêm câu hỏi mới" quick box.
 */
export function parseSingleQuestionPaste(rawText: string): {
  title: string;
  type: GoogleFormQuestionType;
  optionsRaw: string;
  rowsRaw: string;
  colsRaw: string;
} | null {
  const lines = rawText
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length < 2) return null;

  const q = buildQuestionFromLines(lines, 1);
  if (!q) return null;

  return {
    title: q.title,
    type: q.type,
    optionsRaw: q.options.join('\n'),
    rowsRaw: (q.gridRows || []).join('\n'),
    colsRaw: (q.gridColumns || []).join('\n'),
  };
}
