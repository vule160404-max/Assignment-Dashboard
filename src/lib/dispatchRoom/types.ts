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
    | 'universityPreset'
    | 'slideCount';
  question: string;
  reason: string;
  options: ClarificationQuestionOption[];
  allowCustomText?: boolean;
}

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
}

export interface DispatchReadinessResult {
  ready: boolean;
  blockingReasons: string[];
  questions: ClarificationQuestion[];
  knowledgeCoverage: {
    hasVaultIndex: boolean;
    matchedNotesCount: number;
    topMatchScore: number;
    sufficient: boolean;
    summary: string;
  };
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

export interface DataArtifactBundle {
  mode: 'google_form' | 'spss_quantitative' | 'both';
  sampleSize: number;
  csvFileName: string;
  csvContent: string;
  apaReportText: string;
  croppedAssets: CroppedVisualAsset[];
  contextImages: SessionContextImage[];
  zipFileName?: string;
  zipBase64DataUrl?: string;
  surveyProject?: SurveyProject;
  statsAnalysis?: FullStatsAnalysis;
  googleFormQuestions?: GoogleFormQuestion[];
  googleFormResponses?: GoogleFormResponseRow[];
  summaryHeadline: string;
}

export interface SourceArtifactBundle {
  formattedSourcesBlock: string;
  sourceCount: number;
  obsidianCitationsUsed: string[];
  perplexityUsed: boolean;
  summaryHeadline: string;
}

export interface AuditArtifactSummary {
  passed: boolean;
  totalIssuesFound: number;
  patchedCount: number;
  wordCountActual: number;
  wordCountTarget: number;
  dataConsistencyChecked: boolean;
  notes: string[];
}

export interface IntegrityArtifactSummary {
  aiPercent: number;
  plagiarismPercent: number;
  flaggedParagraphCount: number;
  hixEligibleParagraphs: string[];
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

export interface DispatchBlackboard {
  uploadedFiles: Array<{
    id: string;
    name: string;
    mimeType: string;
    textContent: string;
    wordCount: number;
    /** Base64 binary for raw .docx formatting preservation */
    rawBase64?: string;
  }>;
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
