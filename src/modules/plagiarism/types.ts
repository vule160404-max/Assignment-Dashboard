import type {
  PdfAiSpan,
  PdfSimilaritySpan,
  RichDocBlock,
} from './turnitin-pdf-builder.js';

export interface MicroserviceTopSource {
  id?: number;
  name: string;
  category: string;
  pct: number;
  matched_words?: number;
  url?: string;
}

export interface MicroserviceCategory {
  label: string;
  pct: number;
}

export interface MicroserviceMatchGroup {
  name?: string;
  label?: string;
  code?: string;
  pct: number;
  count?: number;
  matched_words?: number;
}

export interface MicroserviceIntegrityFlag {
  flag_type: string;
  severity: string;
  count: number;
  description: string;
  page_count?: number;
  suspect_chars?: number;
}

export interface AnnotatedTextSegment {
  text: string;
  highlight: 'none' | 'ai_only' | 'ai_revised' | 'similarity' | 'both';
  sourceIdx?: number;
}

export interface PlagiarismCheckPublicDto {
  mode: 'GUEST_500_PREVIEW' | 'QUOTA_EXHAUSTED_500_PREVIEW' | 'AUTHENTICATED_FULL_REPORT';
  engineMode: 'BROWSER_OPEN_SOURCE';
  queriedProviders: string[];
  candidateSourcesEvaluated: number;
  submissionId: string;
  submissionDate: string;
  downloadDate: string;
  originalFilename: string;
  totalWords: number;
  analyzedWords: number;
  wordLimit: number | null;
  isTruncatedTo500: boolean;
  hiddenWordCount: number;
  visibleTextPreview: string;
  blurredOverflowText: string;
  annotatedSegments: AnnotatedTextSegment[];
  overallSimilarityPct: number;
  matchedWords: number;
  humanPct: number;
  aiBlockedForVietnameseFile: boolean;
  aiBlockedReason: string | null;
  aiDetection: {
    detectedPct: number | null;
    aiOnlyPct: number;
    aiRevisedPct: number;
    flaggedSpans: number;
    belowThreshold: boolean;
    usedNeuralModel?: boolean;
    neuralModelId?: string | null;
  };
  topSources: MicroserviceTopSource[];
  hiddenSourcesCount: number;
  categories: MicroserviceCategory[];
  matchGroups: MicroserviceMatchGroup[];
  integrityFlags: MicroserviceIntegrityFlag[];
  canDownloadPdfs: boolean;
  reportId?: string | null;
  similarityPdfViewUrl?: string | null;
  similarityPdfDownloadUrl?: string | null;
  aiPdfViewUrl?: string | null;
  aiPdfDownloadUrl?: string | null;
  remainingFreeFullChecks?: number;
  fileSizeBytes?: number;
  aiQualifyingWords?: number;
  aiLowScoreMasked?: boolean;
  pdfBlocks?: RichDocBlock[];
  pdfSimSpans?: PdfSimilaritySpan[];
  pdfAiSpans?: PdfAiSpan[];
}
