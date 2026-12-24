import type { CitationStyle } from '../../types/domain';
import type { FullStatsAnalysis, SurveyProject } from '../../types/dataLab';
import type {
  AiProviderType,
  SessionContextFile,
  SessionContextImage,
  WriterDocumentType,
  WriterOutlineSection,
  WriterSession,
} from '../../components/admin/writer/types';
import type {
  GoogleFormQuestion,
  GoogleFormResponseRow,
} from '../../components/admin/googleFormHelpers';
import type { SecondBrainCategory } from '../secondBrain/types';

export interface SecondBrainNoteMatch {
  noteId: string;
  title: string;
  vaultPath: string;
  category: SecondBrainCategory;
  score: number;
}

export type DispatchAgentRole =
  | 'chief_dispatcher'
  | 'knowledge_curator'
  | 'data_specialist'
  | 'source_hunter'
  | 'outline_architect'
  | 'academic_writer'
  | 'rubric_auditor'
  | 'integrity_humanizer'
  | 'word_formatter'
  | 'slide_architect';

export type DispatchPlaybookId =
  | 'express_format'
  | 'express_data'
  | 'surgical_revision'
  | 'integrity_shield'
  | 'slide_deck'
  | 'full_research_dag';

export type DispatchServiceCategory =
  | 'format_word'
  | 'data_survey_spss'
  | 'surgical_revision'
  | 'integrity_humanize'
  | 'slide_presentation'
  | 'academic_writing';

export type DispatchAgentStatus =
  | 'idle'
  | 'queued'
  | 'walking'
  | 'running'
  | 'waiting_user'
  | 'completed'
  | 'skipped'
  | 'error';

export type DispatchMissionStatus =
  | 'draft'
  | 'awaiting_clarification'
  | 'ready_to_dispatch'
  | 'running'
  | 'awaiting_outline_approval'
  | 'completed'
  | 'error';

export interface OfficeSeatDefinition {
  role: DispatchAgentRole;
  displayName: string;
  shortTitle: string;
  departmentName: string;
  roomCode: string;
  /** Normalized 2D SVG floorplan coordinates (viewBox 1000 x 560) */
  roomBox: { x: number; y: number; w: number; h: number };
  deskPos: { x: number; y: number };
  primaryColor: string;
  accentBg: string;
  hairColor: string;
  outfitColor: string;
  toolLabel: string;
  description: string;
}

export const OFFICE_ROSTER: Record<DispatchAgentRole, OfficeSeatDefinition> = {
  chief_dispatcher: {
    role: 'chief_dispatcher',
    displayName: 'Minh Quân',
    shortTitle: 'Trưởng phòng Điều phối',
    departmentName: 'Phòng Điều Phối Trung Tâm',
    roomCode: 'HQ-01',
    roomBox: { x: 20, y: 20, w: 230, h: 165 },
    deskPos: { x: 135, y: 102 },
    primaryColor: '#0B2559',
    accentBg: '#EEF4FF',
    hairColor: '#1E293B',
    outfitColor: '#0B2559',
    toolLabel: 'Brief Parser & DAG Router',
    description:
      'Tiếp nhận tài liệu, bóc tách rubric, kiểm tra độ phủ tri thức Obsidian, hỏi xác nhận thông tin thiếu và phân bổ nhân sự tối ưu.',
  },
  knowledge_curator: {
    role: 'knowledge_curator',
    displayName: ' Bảo Ngọc',
    shortTitle: 'Thủ thư Obsidian',
    departmentName: 'Kho Tri Thức Second Brain',
    roomCode: 'OB-02',
    roomBox: { x: 270, y: 20, w: 225, h: 165 },
    deskPos: { x: 382, y: 102 },
    primaryColor: '#6D28D9',
    accentBg: '#F5F3FF',
    hairColor: '#3B0764',
    outfitColor: '#6D28D9',
    toolLabel: 'Obsidian Vault RAG',
    description:
      'Truy xuất khung lý thuyết, phương pháp luận, chuẩn trích dẫn từ kho Obsidian Second Brain và đúc kết bài mới về Vault.',
  },
  data_specialist: {
    role: 'data_specialist',
    displayName: 'Hoàng Bách',
    shortTitle: 'Chuyên viên Dữ liệu & SPSS',
    departmentName: 'Phòng Data Lab & Khảo Sát',
    roomCode: 'DL-03',
    roomBox: { x: 515, y: 20, w: 225, h: 165 },
    deskPos: { x: 627, y: 102 },
    primaryColor: '#0284C7',
    accentBg: '#F0F9FF',
    hairColor: '#0F172A',
    outfitColor: '#0369A1',
    toolLabel: 'Data Lab + Google Form Crop',
    description:
      'Chạy trực tiếp công cụ Google Form & SPSS Data Lab hiện có, xuất tệp CSV và cắt ảnh trực tiếp các bảng thống kê / biểu đồ.',
  },
  source_hunter: {
    role: 'source_hunter',
    displayName: 'Phương Linh',
    shortTitle: 'Chuyên viên Săn nguồn DOI',
    departmentName: 'Phòng Thẩm Định Học Liệu',
    roomCode: 'SR-04',
    roomBox: { x: 760, y: 20, w: 220, h: 165 },
    deskPos: { x: 870, y: 102 },
    primaryColor: '#0D9488',
    accentBg: '#F0FDFA',
    hairColor: '#451A03',
    outfitColor: '#0F766E',
    toolLabel: 'Perplexity + Crossref DOI',
    description:
      'Tìm kiếm và xác thực bài báo khoa học có DOI thật qua Crossref/Perplexity, lọc nguồn lệch ngành và chống bịa trích dẫn.',
  },
  outline_architect: {
    role: 'outline_architect',
    displayName: 'Gia Huy',
    shortTitle: 'Kiến trúc sư Dàn ý',
    departmentName: 'Bàn Thiết Kế Cấu Trúc',
    roomCode: 'OA-05',
    roomBox: { x: 20, y: 225, w: 230, h: 155 },
    deskPos: { x: 135, y: 302 },
    primaryColor: '#4F46E5',
    accentBg: '#EEF2FF',
    hairColor: '#1E1B4B',
    outfitColor: '#4338CA',
    toolLabel: 'Rubric Weight Mapper',
    description:
      'Chia tỷ trọng số từ theo thang điểm đề bài, gắn mã bảng biểu [FIGURE: IMG_X] và phân bổ nguồn trích dẫn vào từng chương mục.',
  },
  academic_writer: {
    role: 'academic_writer',
    displayName: 'Thảo Vy',
    shortTitle: 'Chuyên viên Chấp bút EN/VI',
    departmentName: 'Phòng Biên Tập Học Thuật',
    roomCode: 'AW-06',
    roomBox: { x: 270, y: 225, w: 225, h: 155 },
    deskPos: { x: 382, y: 302 },
    primaryColor: '#1D4ED8',
    accentBg: '#EFF6FF',
    hairColor: '#27272A',
    outfitColor: '#1E40AF',
    toolLabel: 'AI Writer Studio Engine',
    description:
      'Viết chuyên sâu từng chương mục tiếng Anh/Việt theo văn phong học thuật, khớp chính xác số liệu N/Mean/Beta/p-value từ Data Lab.',
  },
  rubric_auditor: {
    role: 'rubric_auditor',
    displayName: 'Khánh Duy',
    shortTitle: 'Thanh tra Rubric & Sửa bài',
    departmentName: 'Phòng Kiểm Định Chất Lượng',
    roomCode: 'QA-07',
    roomBox: { x: 515, y: 225, w: 225, h: 155 },
    deskPos: { x: 627, y: 302 },
    primaryColor: '#D97706',
    accentBg: '#FFFBEB',
    hairColor: '#292524',
    outfitColor: '#B45309',
    toolLabel: 'Paper Audit & Surgical Patch',
    description:
      'Đối chiếu bài viết với rubric, kiểm tra khớp 1:1 trích dẫn trong bài - danh mục tham khảo - số liệu Data Lab và vá phẫu thuật đoạn lệch.',
  },
  integrity_humanizer: {
    role: 'integrity_humanizer',
    displayName: 'Hải Đăng',
    shortTitle: 'Chuyên viên Turnitin & HIX',
    departmentName: 'Phòng Kiểm Soát AI & Đạo Văn',
    roomCode: 'IH-08',
    roomBox: { x: 760, y: 225, w: 220, h: 155 },
    deskPos: { x: 870, y: 302 },
    primaryColor: '#E11D48',
    accentBg: '#FFF1F2',
    hairColor: '#18181B',
    outfitColor: '#BE123C',
    toolLabel: 'Turnitin Scan + HIX Multi-Tab',
    description:
      'Quét tỷ lệ văn phong AI & trùng lặp nguồn mở, khoanh vùng đoạn nghi vấn và chuyển tiếp thông minh sang HIX Bypass đa luồng.',
  },
  word_formatter: {
    role: 'word_formatter',
    displayName: 'Thanh Trúc',
    shortTitle: 'Chuyên viên Chế bản Word',
    departmentName: 'Xưởng Chế Bản Tài Liệu',
    roomCode: 'WF-09',
    roomBox: { x: 185, y: 410, w: 295, h: 130 },
    deskPos: { x: 332, y: 476 },
    primaryColor: '#059669',
    accentBg: '#ECFDF5',
    hairColor: '#1C1917',
    outfitColor: '#047857',
    toolLabel: 'OpenXML Word Formatter + PDF',
    description:
      'Căn chuẩn lề A4, bìa tiểu luận/luận văn, Section Break La Mã/Ả Rập, Mục lục tự động, nhúng ảnh bảng biểu nét cao và xuất .DOCX/.PDF.',
  },
  slide_architect: {
    role: 'slide_architect',
    displayName: 'Tuấn Kiệt',
    shortTitle: 'Chuyên viên Thiết kế Slide',
    departmentName: 'Studio Thuyết Trình Bảo Vệ',
    roomCode: 'SL-10',
    roomBox: { x: 520, y: 410, w: 295, h: 130 },
    deskPos: { x: 667, y: 476 },
    primaryColor: '#7C3AED',
    accentBg: '#F5F3FF',
    hairColor: '#312E81',
    outfitColor: '#6D28D9',
    toolLabel: 'Slide Deck & Speaker Notes',
    description:
      'Chuyển hóa đề tài hoặc bài hoàn chỉnh thành bộ Slide thuyết trình bảo vệ (10–25 trang) kèm kịch bản thuyết trình và biểu đồ trực quan.',
  },
};

export const OFFICE_ROLES_ORDERED: DispatchAgentRole[] = [
  'chief_dispatcher',
  'knowledge_curator',
  'data_specialist',
  'source_hunter',
  'outline_architect',
  'academic_writer',
  'rubric_auditor',
  'integrity_humanizer',
  'word_formatter',
  'slide_architect',
];

export interface ClarificationQuestionOption {
  value: string;
  label: string;
  recommended?: boolean;
}

export interface ClarificationQuestion {
  id: string;
  field:
    | 'writingLanguage'
    | 'targetWordCount'
    | 'citationStyle'
    | 'sampleSize'
    | 'dataMode'
    | 'knowledgeScope'
    | 'deliverableId'
    | 'selectedCaseEntity'
    | 'caseReuse'
    | 'integrityText'
    | 'rubricText'
    | 'rubricConfirmed'
    | 'dataset'
    | 'researchTopic'
    | 'universityPreset'
    | 'slideCount';
  question: string;
  reason: string;
  options: ClarificationQuestionOption[];
  allowCustomText?: boolean;
}

export interface BriefConstraints {
  /** Brief forbids screenshots from SPSS/Stata/R/Excel -> construct editable Markdown tables & embed ONLY chart PNGs */
  forbidStatisticalTableScreenshots: boolean;
  /** Require editable Markdown tables for summary stats & regression results */
  requireEditableMarkdownTables: boolean;
  /** Minimum number of meaningful chart visualizations (histogram, group bar, regression beta, etc.) */
  requiredVisualizationsCount: number;
  /** Brief asks to attach the primary survey questionnaire in the appendix */
  requireQuestionnaireAppendix: boolean;
  /** Avoid inserting unrequested templates (e.g. SMART KPI matrix) unless explicitly required */
  forbidUnsolicitedTemplates: boolean;
  /** Human-readable variable names required instead of raw codes like fl_sc */
  requireReadableVariableNames: boolean;
  /** Explicit rules quoted/synthesized from the brief */
  specialRules: string[];
}

export interface BlueprintSectionSpec {
  id: string;
  title: string;
  headingLevel: 'h1' | 'h2' | 'h3';
  markWeight?: number;
  targetWords: number;
  mandatoryElements: string[];
  rubricCriteria?: string[];
}

export interface RubricCriterionLocation {
  criterion: string;
  /** Original file name, or '__prompt__' for criteria typed in the request box. */
  fileName: string;
  /** 1-based PDF page when the source page is known. */
  page?: number;
  /** 1-based line in the extracted source text. */
  line?: number;
  /** 1-based data row and column inside a table (header row excluded). */
  table?: { row: number; column: number; header?: string };
  excerpt?: string;
  /** True only when the criterion came from the author's manual image transcript. */
  confirmedByUser?: boolean;
}

export interface BlueprintDataModelPlan {
  title: string;
  sampleSize: number;
  likertScale: 5 | 7;
  targetAdjRSquare: number;
  demographics: Array<{ code: string; label: string; options: string[] }>;
  constructs: Array<{
    code: string;
    name: string;
    role: 'independent' | 'dependent';
    items: string[];
    expectedSign?: '+' | '-';
    targetBeta?: number;
    targetSupported?: boolean;
  }>;
}

export interface RoleTaskTicket {
  role: DispatchAgentRole;
  objective: string;
  inputsRequired: string[];
  deliverables: string[];
  acceptanceCriteria: string[];
  forbiddenPatterns: string[];
}

export interface MissionBlueprint {
  genre?: 'essay' | 'report' | 'research' | 'other';
  methodology?: 'qualitative' | 'quantitative' | 'mixed' | 'unspecified';
  sectionsPrescribed?: boolean;
  needsDataset?: boolean;
  audience?: string;
  optionalResources?: string[];
  fallbackReason?: string;
  wordPolicy?: {
    kind: 'recommended' | 'hard' | 'target';
    tolerancePercent?: number;
    noOverLimitPenalty?: boolean;
    exclusions: string[];
  };
  academicTitle: string;
  courseName?: string;
  chosenTopicArea?: string;
  topicOptions?: string[];
  narrowedTopic: string;
  researchQuestion: string;
  hypotheses: string[];
  writingLanguage: 'English' | 'Vietnamese' | 'Bilingual';
  targetWordCount: number;
  wordRange?: { min: number; max: number };
  citationStyle: CitationStyle;
  requiredFrameworks?: string[];
  rubricCriteria?: string[];
  /** Original file, page/line and table cell for every rubric criterion. */
  rubricLocations?: RubricCriterionLocation[];
  selectedCaseEntity?: string;
  dataStrategy:
    | 'none'
    | 'primary_survey_spss'
    | 'google_form'
    | 'both'
    | 'uploaded_csv';
  dataModelPlan?: BlueprintDataModelPlan;
  briefConstraints: BriefConstraints;
  exactSections: BlueprintSectionSpec[];
  scholarlySearchQueries: string[];
  delegatedTickets: Partial<Record<DispatchAgentRole, RoleTaskTicket>>;
  rationaleSummary: string;
  analyzedByLlm: boolean;
}

export interface RoleModelAssignment {
  provider: AiProviderType;
  model: string;
}

export type RoleModelRoutingMap = Partial<
  Record<DispatchAgentRole, RoleModelAssignment>
>;

export interface RecommendedRoleApiSpec {
  role: DispatchAgentRole;
  requiresLlm: boolean;
  primaryProvider: AiProviderType | 'built_in_free';
  primaryModel: string;
  alternativeLabel: string;
  why: string;
}

export const RECOMMENDED_ROLE_APIS: Record<
  DispatchAgentRole,
  RecommendedRoleApiSpec
> = {
  chief_dispatcher: {
    role: 'chief_dispatcher',
    requiresLlm: true,
    primaryProvider: 'openai',
    primaryModel: 'gpt-4.1',
    alternativeLabel: 'Anthropic claude-sonnet-4 / Gemini 2.5 Pro',
    why: 'Tư duy phân tách đề bài phức tạp, đọc ràng buộc rubric, chọn chiến lược dữ liệu & giao ticket chuẩn xác cho từng phòng ban.',
  },
  knowledge_curator: {
    role: 'knowledge_curator',
    requiresLlm: false,
    primaryProvider: 'built_in_free',
    primaryModel: 'Obsidian Local BM25 + Wikilinks',
    alternativeLabel: 'Gemini 2.5 Flash (khi đúc kết ghi chú mới về Vault)',
    why: 'Truy xuất nội bộ 0 đồng cực nhanh từ kho Obsidian; chỉ dùng LLM nhẹ khi tổng kết bài hoàn chỉnh thành ghi chú mới.',
  },
  data_specialist: {
    role: 'data_specialist',
    requiresLlm: false,
    primaryProvider: 'gemini',
    primaryModel: 'gemini-2.5-flash',
    alternativeLabel: 'OpenAI gpt-4.1-mini + StatsEngine nội bộ (Miễn phí)',
    why: 'Toán học Cronbach/Pearson/OLS/Biểu đồ PNG chạy hoàn toàn bằng StatsEngine nội bộ 100% chính xác; dùng Gemini Flash để sinh phiếu Google Form hoặc mô hình thang đo nhanh, rẻ.',
  },
  source_hunter: {
    role: 'source_hunter',
    requiresLlm: true,
    primaryProvider: 'perplexity',
    primaryModel: 'sonar-pro',
    alternativeLabel: 'Perplexity sonar-reasoning-pro + OpenAlex/Crossref DOI (miễn phí)',
    why: 'Dùng Perplexity sonar-pro săn nguồn học thuật & báo cáo mới nhất kèm DOI/URL thật, kết hợp OpenAlex + Crossref miễn phí và loại bỏ mọi nguồn không xác minh được.',
  },
  outline_architect: {
    role: 'outline_architect',
    requiresLlm: true,
    primaryProvider: 'openai',
    primaryModel: 'gpt-4.1',
    alternativeLabel: 'Anthropic claude-sonnet-4 / Gemini 2.5 Pro',
    why: 'Ánh xạ chính xác từng tiêu chí rubric (P/M/D, LO, Q1–Q5), framework bắt buộc, phân bổ số từ và nguồn trích dẫn vào khung dàn ý.',
  },
  academic_writer: {
    role: 'academic_writer',
    requiresLlm: true,
    primaryProvider: 'anthropic',
    primaryModel: 'claude-sonnet-4-20250514',
    alternativeLabel: 'OpenAI gpt-4.1 / Gemini 2.5 Pro',
    why: 'Viết từng mục một với văn phong học thuật có chính kiến, nhịp câu tự nhiên, bám sát nguồn xác minh, ghi chú Obsidian và tóm tắt các mục trước.',
  },
  rubric_auditor: {
    role: 'rubric_auditor',
    requiresLlm: true,
    primaryProvider: 'perplexity',
    primaryModel: 'sonar-pro',
    alternativeLabel: 'OpenAI gpt-4.1 / Anthropic claude-sonnet-4',
    why: 'Kiểm chứng Fact & Citation 1:1 (chặn nguồn bịa), chấm rubric, kiểm số từ (±10%) và vá phẫu thuật tối đa 2 vòng.',
  },
  integrity_humanizer: {
    role: 'integrity_humanizer',
    requiresLlm: true,
    primaryProvider: 'anthropic',
    primaryModel: 'claude-sonnet-4-20250514',
    alternativeLabel: 'OpenAI gpt-4.1 + ai-detector-v3 & browser-plagiarism-engine cục bộ',
    why: 'Đo AI cục bộ bằng ai-detector-v3 (EN/VI), sửa phẫu thuật các đoạn bị đánh dấu theo vòng lặp, đo lại điểm thật trước/sau và quét đạo văn cục bộ.',
  },
  word_formatter: {
    role: 'word_formatter',
    requiresLlm: false,
    primaryProvider: 'built_in_free',
    primaryModel: 'OpenXML Word Engine (Miễn phí 0 API)',
    alternativeLabel: 'Không cần API Key',
    why: 'Xử lý cấu trúc Word OpenXML trực tiếp (A4, Heading, Mục lục tự động, nhúng hình PNG nét cao, bảng chuẩn APA) không tốn token.',
  },
  slide_architect: {
    role: 'slide_architect',
    requiresLlm: true,
    primaryProvider: 'gemini',
    primaryModel: 'gemini-2.5-pro',
    alternativeLabel: 'OpenAI gpt-4.1 / Anthropic claude-sonnet-4',
    why: 'Tóm lược bài nghiên cứu thành bộ slide 16:9 trực quan, có biểu đồ và kịch bản thuyết trình súc tích.',
  },
};

export interface DataRequirementSpec {
  required: boolean;
  mode: 'none' | 'google_form' | 'spss_quantitative' | 'both' | 'uploaded_csv';
  sampleSize: number | null;
  likertScale: 5 | 7;
  surveyQuestionsRawText?: string;
  constructHints: string[];
  targetAdjRSquare?: number;
}

export interface DispatchWorkOrder {
  intakeQuestions?: ClarificationQuestion[];
  selectedCaseEntity?: string;
  caseReuse?: 'same' | 'different';
  id: string;
  title: string;
  topic: string;
  subject: string;
  linkedOrderCode: string;
  serviceCategory: DispatchServiceCategory;
  playbookId: DispatchPlaybookId;
  documentType: WriterDocumentType;
  writingLanguage: 'English' | 'Vietnamese' | 'Bilingual' | null;
  targetWordCount: number | null;
  citationStyle: CitationStyle;
  universityPresetId: string;
  slideCount: number;
  pauseAfterOutline: boolean;
  runIntegrityCheck: boolean;
  alsoBuildSlides: boolean;
  rawPrompt: string;
  extractedTasks: Array<{
    label: string;
    weightPct?: number;
    targetWords?: number;
  }>;
  dataSpec: DataRequirementSpec;
  assignedRoster: DispatchAgentRole[];
  estimatedWaves: DispatchAgentRole[][];
  knowledgeMatches: SecondBrainNoteMatch[];
  knowledgeCoverageScore: number;
  knowledgeConfirmedByUser: boolean;
  /** Structured cognitive decomposition created by Chief Dispatcher */
  blueprint?: MissionBlueprint;
}

export interface DispatchReadinessResult {
  ready: boolean;
  blockingReasons: string[];
  questions: ClarificationQuestion[];
  knowledgeCoverage: {
    hasVaultIndex: boolean;
    matchedNotesCount: number;
    officeSummary?: string;
    topMatchScore: number;
    sufficient: boolean;
    summary: string;
  };
}

export interface RoleTokenUsage {
  provider: string;
  model: string;
  callsCount: number;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
}

export interface AgentActivityState {
  role: DispatchAgentRole;
  status: DispatchAgentStatus;
  progressPct: number;
  speechBubble: string;
  lastActionSummary: string;
  startedAt?: string;
  completedAt?: string;
  durationMs?: number;
  errorMsg?: string;
  logs: string[];
  artifactCount: number;
  /** Delegated task contract from Chief Dispatcher */
  assignedTicket?: RoleTaskTicket;
  /** Active provider/model serving this employee */
  assignedModelLabel?: string;
  /** Real token usage telemetry collected during execution */
  tokenUsage?: RoleTokenUsage;
}

export interface DispatchPacketHandoff {
  id: string;
  fromRole: DispatchAgentRole;
  toRole: DispatchAgentRole;
  label: string;
  createdAt: string;
}

export interface CroppedVisualAsset {
  id: string;
  tag: string;
  fileName: string;
  caption: string;
  sourceKind:
    | 'datalab_table_crop'
    | 'datalab_chart'
    | 'google_form_card_crop';
  mimeType: 'image/png';
  dataUrl: string;
  width: number;
  height: number;
  sizeBytes: number;
}

export type SecondaryVariableType = 'numeric' | 'categorical' | 'date' | 'identifier';

export interface SecondaryVariableDefinition {
  name: string;
  label: string;
  type: SecondaryVariableType;
  role: 'outcome' | 'predictor' | 'group' | 'identifier' | 'descriptive';
  unit?: string;
  description?: string;
}

export interface SecondaryDataSource {
  kind: 'uploaded_csv' | 'simulated' | 'unknown';
  fileName: string;
  description: string;
  /** The system can never verify how a supplied dataset was collected. */
  collectionMethodVerified: false;
  citation?: string;
}

export interface SecondaryExclusionRule {
  id: string;
  column?: string;
  op: 'eq' | 'neq' | 'lt' | 'lte' | 'gt' | 'gte' | 'in' | 'notIn' | 'missing' | 'notMissing';
  value?: string | number | Array<string | number>;
  rationale: string;
}

export interface SecondaryExclusionDecision {
  id: string;
  rule: string;
  rationale: string;
  removedRows: number;
  remainingRows: number;
}

export interface SecondaryAnalysisPlan {
  outcome?: string;
  predictors: string[];
  group?: string;
  method: 'descriptive' | 'correlation' | 'group_comparison' | 'ols';
}

export interface SecondaryDescriptiveRow {
  variable: string;
  unit?: string;
  n: number;
  missing: number;
  mean: number;
  sd: number;
  min: number;
  median: number;
  max: number;
}

export interface SecondaryCorrelationRow {
  a: string;
  b: string;
  n: number;
  r: number;
}

export interface SecondaryGroupRow {
  group: string;
  n: number;
  mean: number;
  sd: number;
}

export interface SecondaryOlsTerm {
  term: string;
  b: number;
  se: number;
  t: number;
  p: number;
  beta?: number;
}

export interface SecondaryOlsResult {
  outcome: string;
  n: number;
  rSquare: number;
  adjRSquare: number;
  terms: SecondaryOlsTerm[];
}

export interface SecondaryStatistics {
  inputRows: number;
  analysedRows: number;
  descriptives: SecondaryDescriptiveRow[];
  correlations: SecondaryCorrelationRow[];
  groupComparison?: {
    group: string;
    outcome: string;
    rows: SecondaryGroupRow[];
  };
  regression?: SecondaryOlsResult;
}

export interface SecondaryReproductionResult {
  matched: boolean;
  checkedValues: number;
  mismatches: string[];
  toleranceNote: string;
}

export interface SecondaryDataBundle {
  kind: 'secondary';
  language: 'vi' | 'en';
  /** Normalized raw CSV retained so the same input can be re-analysed. */
  rawCsv: string;
  fingerprint: string;
  source: SecondaryDataSource;
  dictionary: SecondaryVariableDefinition[];
  exclusionRules: SecondaryExclusionRule[];
  exclusions: SecondaryExclusionDecision[];
  plan: SecondaryAnalysisPlan;
  statistics: SecondaryStatistics;
  markdownTablesBlock: string;
  apaReportText: string;
  reproduction: SecondaryReproductionResult;
}

export interface SecondaryAnalysisOptions {
  language?: 'vi' | 'en';
  source?: {
    kind?: 'uploaded_csv' | 'simulated' | 'unknown';
    fileName?: string;
    description?: string;
    citation?: string;
  };
  /** Per-variable overrides, matched by column name (case-insensitive). */
  variableOverrides?: Array<Partial<SecondaryVariableDefinition> & { name: string }>;
  exclusionRules?: SecondaryExclusionRule[];
  plan?: Partial<SecondaryAnalysisPlan>;
}

export interface DataArtifactBundle {
  provenance?: 'simulated' | 'uploaded_csv' | 'unknown';
  mode: 'google_form' | 'spss_quantitative' | 'both' | 'secondary_data';
  sampleSize: number;
  csvFileName: string;
  csvContent: string;
  apaReportText: string;
  /** Ready-to-embed editable APA Markdown tables (Variable Desc, Summary Stats N/Mean/SD/Min/Max, Pearson, OLS Regression) */
  markdownTablesBlock?: string;
  /** Ready-to-embed Appendix A: Survey Instrument (Questionnaire) */
  questionnaireAppendixMarkdown?: string;
  croppedAssets: CroppedVisualAsset[];
  contextImages: SessionContextImage[];
  zipFileName?: string;
  zipBase64DataUrl?: string;
  surveyProject?: SurveyProject;
  statsAnalysis?: FullStatsAnalysis;
  googleFormQuestions?: GoogleFormQuestion[];
  googleFormResponses?: GoogleFormResponseRow[];
  /** Separate analysis branch for uploaded secondary/tabular data (never forced into a Likert survey). */
  secondaryData?: SecondaryDataBundle;
  summaryHeadline: string;
}

/** How directly a claim is backed. A DOI or title only confirms bibliographic identity. */
export type ClaimEvidenceLevel =
  | 'supporting_excerpt'
  | 'full_text'
  | 'abstract'
  | 'metadata'
  | 'conflicting_sources'
  | 'inference'
  | 'assignment'
  | 'calculation'
  | 'local_data'
  | 'none';

export interface ClaimLedgerEntry {
  id: string;
  sectionId: string;
  sentence: string;
  kind: 'numeric' | 'qualitative';
  status: 'supported' | 'inference' | 'conflict_acknowledged' | 'unresolved';
  evidenceLevel: ClaimEvidenceLevel;
  citations: string[];
  recordIds: string[];
  excerpt?: string;
  inferenceMarker?: string;
  reason?: string;
}

export interface EvidenceRecord {
  id: string;
  authors: string[];
  year: number | string;
  title: string;
  abstractSnippet?: string;
  /** Quoted supporting passages taken from the full text. */
  evidenceExcerpts?: string[];
  /** Complete source text when it was actually supplied, never inferred from metadata. */
  fullText?: string;
  /** IDs of records whose findings contradict this record. */
  conflictsWith?: string[];
}

export interface SourceArtifactBundle {
  formattedSourcesBlock: string;
  sourceCount: number;
  verifiedUrlCount?: number;
  obsidianCitationsUsed: string[];
  perplexityUsed: boolean;
  perplexityModel?: string;
  perplexityError?: string;
  summaryHeadline: string;
  /** Structured bibliographic records used for citation alignment. */
  records?: EvidenceRecord[];
}

export interface FactCitationAuditSummary {
  totalInTextCitations: number;
  verifiedCitations: number;
  unverifiedCitations: string[];
  rewrittenSections: string[];
  passed: boolean;
  /** 'unknown' means no structured records were supplied; never treated as verified. */
  status?: 'unknown' | 'verified' | 'unresolved';
  claimStatus?: 'not_assessed' | 'excerpt_match' | 'content_match' | 'unresolved';
  unresolvedClaimCount?: number;
  unresolvedQualitativeClaimCount?: number;
  supportedClaimCount?: number;
  recordsAvailable?: number;
  /** Claim-source ledger, capped for local persistence. */
  claimLedger?: ClaimLedgerEntry[];
}

export interface ManuscriptReview {
  sections: Array<{
    title: string; words: number; target: number; marks?: number; missing: boolean;
    requirements: string[]; criteria: string[];
  }>;
  unassigned: string[];
}

export interface AuditArtifactSummary {
  courseSources?: import('./courseSources').CourseSource[];
  review?: ManuscriptReview;
  blockers?: string[];
  reviewerFindings?: string[];
  passed: boolean;
  totalIssuesFound: number;
  patchedCount: number;
  wordCountActual: number;
  wordCountTarget: number;
  wordCountInRange?: boolean;
  dataConsistencyChecked: boolean;
  factAudit?: FactCitationAuditSummary;
  notes: string[];
}

export interface VoiceEditorRoundMetric {
  round: number;
  aiBeforePct: number;
  aiAfterPct: number;
  flaggedParagraphs: number;
  rewrittenParagraphs: number;
}

export interface IntegrityArtifactSummary {
  reviewParagraphs?: string[];
  aiPercent: number;
  aiBeforePct?: number;
  aiAfterPct?: number;
  /** Absent when similarity was never measured; 0 means a measured zero. */
  plagiarismPercent?: number;
  plagiarismStatus?: 'measured' | 'not_measured' | 'error';
  flaggedParagraphCount: number;
  hixEligibleParagraphs: string[];
  roundsRun?: number;
  maxRounds?: number;
  passed?: boolean;
  roundHistory?: VoiceEditorRoundMetric[];
  detectorEngine?: string;
  summaryHeadline: string;
}

export interface SlideItemSpec {
  slideNumber: number;
  title: string;
  subtitle?: string;
  layout: 'cover' | 'agenda' | 'two_column' | 'chart_focus' | 'key_findings' | 'closing';
  bullets: string[];
  speakerNotes: string;
  embeddedImageTag?: string;
}

export interface SlideDeckArtifact {
  deckTitle: string;
  slides: SlideItemSpec[];
  markdownContent: string;
  printableHtmlContent: string;
}

export interface ExportArtifactItem {
  id: string;
  label: string;
  fileName: string;
  mimeType: string;
  /** data:... URL or blob URL generated on client */
  dataUrl: string;
  sizeBytes: number;
  createdBy: DispatchAgentRole;
}

export interface UploadedDispatchInputFile {
  id: string;
  name: string;
  mimeType: string;
  textContent: string;
  wordCount: number;
  /** Base64 binary for raw .docx formatting preservation */
  rawBase64?: string;
  /** 1-based starting line of each non-empty PDF page in textContent. */
  pageStarts?: Array<{ page: number; line: number }>;
  requiresImageReview?: boolean;
  rubricConfirmed?: boolean;
  selectedCaseEntity?: string;
  caseReuse?: 'same' | 'different';
}

export type ReviewSeverity = 'critical' | 'major' | 'minor';
export type ReviewVerification = 'deterministic' | 'independent_rereview';
export type ReviewFindingStatus = 'open' | 'closed' | 'dismissed_by_author';
export type ReviewFindingRule =
  | 'missing_section'
  | 'thin_section'
  | 'word_count'
  | 'unresolved_claim'
  | 'data_mismatch'
  | 'unassigned_criterion';

export interface ReviewLocation {
  sectionId: string;
  sectionTitle: string;
  /** 1-based paragraph inside section.content, separated by blank lines. */
  paragraphIndex?: number;
  quote?: string;
}

export interface ReviewFinding {
  id: string;
  criterion: string;
  criterionCode?: string;
  severity: ReviewSeverity;
  location: ReviewLocation;
  problem: string;
  whyItLosesMarks: string;
  fixInstruction: string;
  closureCondition: string;
  owner: string;
  requiresAuthorApproval: boolean;
  verification: ReviewVerification;
  rule?: ReviewFindingRule;
  ruleTarget?: string;
  dedupeKey: string;
  status: ReviewFindingStatus;
  beforeText?: string;
  createdAt: string;
  closedInVersionId?: string;
  closedEvidence?: string;
  closedAt?: string;
}

export type ReviewCriterionKind = 'official' | 'internal_question';
export type ReviewCriterionStatus = 'missing_section' | 'located' | 'not_assessed';

export interface ReviewCriterionRow {
  code?: string;
  criterion: string;
  weight?: string;
  origin?: string;
  sectionId?: string;
  sectionTitle?: string;
  locationLabel: string;
  excerpts?: string[];
  evidence: string;
  gap: string;
  owner: string;
  closureCondition: string;
  hasSection: boolean;
  /** Never inferred from a heading or word count. Official assessment is separate. */
  academicallyMet: 'not_assessed';
  status: ReviewCriterionStatus;
  kind: ReviewCriterionKind;
}

export type ManuscriptVersionSource =
  | 'writer_draft'
  | 'auditor_patch'
  | 'voice_editor'
  | 'author_revision'
  | 'ai_revision';

export interface ManuscriptChapter {
  sectionId: string;
  title: string;
  content: string;
  paragraphs: string[];
}

export interface ManuscriptVersion {
  id: string;
  /** 1-based order in a mission. */
  index: number;
  createdAt: string;
  source: ManuscriptVersionSource;
  label: string;
  fingerprint: string;
  wordCount: number;
  chapters: ManuscriptChapter[];
}

export type SignificantChangeKind = 'number' | 'source' | 'hypothesis' | 'certainty';

export interface ManuscriptDiffEntry {
  sectionId: string;
  sectionTitle: string;
  paragraphIndex?: number;
  before: string;
  after: string;
  change: 'changed' | 'added' | 'removed';
  significantChanges: SignificantChangeKind[];
  significant: boolean;
}

export interface ManuscriptDiff {
  beforeVersionId: string;
  afterVersionId: string;
  entries: ManuscriptDiffEntry[];
  significant: boolean;
}

export interface ReviewApproval {
  approvedBy: 'author';
  versionId: string;
  findingId: string;
  approvedAt: string;
  kinds?: SignificantChangeKind[];
}

export interface PendingRevision {
  id?: string;
  findingId: string;
  baseVersionId: string;
  proposedText: string;
  paragraphIndex: number;
  sectionId: string;
  significantChanges: SignificantChangeKind[];
  createdAt: string;
  requiresAuthorApproval?: boolean;
}

export interface ReviewBudgetState {
  roundsUsed: number;
  maxRounds: number;
  exhausted: boolean;
}

export interface IndependentReviewRecord {
  id: string;
  versionId: string;
  round: number;
  createdAt: string;
  reviewer: 'deterministic' | 'ai_assisted';
  coverageComplete?: boolean;
  hasOfficialRubric: boolean;
  rubricNotice: string;
  criteriaMatrix: ReviewCriterionRow[];
  findings: ReviewFinding[];
  notes: string[];
  openCritical: number;
  openMajor: number;
  openMinor: number;
  closedCount: number;
  bestVersionId?: string;
  bestVersionReason?: string;
  budget: ReviewBudgetState;
}

export interface DispatchBlackboard {
  uploadedFiles: UploadedDispatchInputFile[];
  contextFiles: SessionContextFile[];
  obsidianContextBlock: string;
  matchedNotes: SecondBrainNoteMatch[];
  dataBundle?: DataArtifactBundle;
  sourceBundle?: SourceArtifactBundle;
  writerSession?: WriterSession;
  outlineSections?: WriterOutlineSection[];
  auditSummary?: AuditArtifactSummary;
  integritySummary?: IntegrityArtifactSummary;
  slideDeck?: SlideDeckArtifact;
  exports: ExportArtifactItem[];
  manuscriptVersions?: ManuscriptVersion[];
  independentReview?: IndependentReviewRecord;
  reviewRounds?: IndependentReviewRecord[];
  reviewApprovals?: ReviewApproval[];
  pendingRevisions?: PendingRevision[];
  reviewBudget?: ReviewBudgetState;
  distilledObsidianNote?: {
    title: string;
    folder: string;
    relativePath: string;
    markdown: string;
    savedToLocalVault: boolean;
  };
}

export interface DispatchChatMessage {
  id: string;
  sender: 'user' | DispatchAgentRole;
  createdAt: string;
  text: string;
  cardType?:
    | 'clarification_gate'
    | 'work_order_plan'
    | 'outline_checkpoint'
    | 'wave_handoff'
    | 'delivery_desk'
    | 'api_key_notice';
}

export interface DispatchMission {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  status: DispatchMissionStatus;
  workOrder: DispatchWorkOrder;
  readiness: DispatchReadinessResult;
  agents: Record<DispatchAgentRole, AgentActivityState>;
  activeHandoffs: DispatchPacketHandoff[];
  blackboard: DispatchBlackboard;
  messages: DispatchChatMessage[];
  /** Index into workOrder.estimatedWaves of the next wave to execute (resume cursor) */
  nextWaveIndex: number;
  configuredProviders?: Partial<Record<AiProviderType, boolean>>;
}
