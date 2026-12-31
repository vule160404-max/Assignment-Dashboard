import type {
  AiProviderProfile,
  SkillDocument,
  WriterOutlineSection,
  WriterSession,
} from '../../components/admin/writer/types';
import type { PaperAuditIssue } from '../aiWriterClient';
import type { WordFormatterConfig, WordAuditReport } from '../wordFormatter/typesAndPresets';
import type { DispatchAgentRole, RoleTokenUsage } from './types';

export interface LocalAiPlagiarismScanResult {
  aiPercent: number;
  /** Absent when the similarity engine did not run; 0 only means a measured zero. */
  plagiarismPercent?: number;
  plagiarismStatus?: 'measured' | 'not_measured' | 'error';
  flaggedParagraphs: Array<{ index: number; text: string; aiPct: number }>;
  detectorEngine: string;
}

export interface IntegrityLite {
  overallAiPercent: number;
  overallSimilarityPercent: number;
  totalWords: number;
  sentences: Array<{
    paragraphIndex: number;
    text: string;
    aiLevel: 'human' | 'mixed' | 'ai_high';
  }>;
}

export interface BuiltFile {
  fileName: string;
  mimeType: string;
  dataUrl: string;
  sizeBytes: number;
}

/**
 * Every capability the Dispatch Office delegates to the existing AssignMart tools.
 * The live implementation (dispatchApi.ts) calls the SAME functions the AI Writer
 * Studio uses; tests inject deterministic fakes.
 */
export interface DispatchApi {
  callAi(args: {
    systemPrompt: string;
    userPrompt: string;
    maxOutputTokens?: number;
    role?: DispatchAgentRole;
  }): Promise<string>;
  getRoleModelLabel?(role: DispatchAgentRole): string;
  getRoleTokenUsage?(role: DispatchAgentRole): RoleTokenUsage | undefined;
  analyzeLocalAiAndPlagiarism?(params: {
    text: string;
    isVietnamese: boolean;
    disableRemoteLookup?: boolean;
  }): Promise<LocalAiPlagiarismScanResult>;
  researchSources(session: WriterSession): Promise<string>;
  generateOutline(session: WriterSession): Promise<WriterOutlineSection[]>;
  generateSection(
    session: WriterSession,
    sectionId: string,
    onPartial?: (text: string) => void
  ): Promise<string>;
  calibrateWordCount(
    session: WriterSession,
    onAdjusted: (sectionId: string, text: string) => void
  ): Promise<{ adjusted: boolean; beforeBodyWords: number; afterBodyWords: number }>;
  auditPaper(session: WriterSession): Promise<{ issues: PaperAuditIssue[] }>;
  patchSection(
    session: WriterSession,
    sectionId: string,
    issues: PaperAuditIssue[]
  ): Promise<{ applied: boolean; content: string; fixedCount: number }>;
  analyzeIntegrity(text: string, title: string): Promise<IntegrityLite>;
  buildDocx(session: WriterSession): Promise<BuiltFile>;
  formatRawDocx(
    file: { name: string; base64: string },
    config: WordFormatterConfig
  ): Promise<BuiltFile & { auditNotes: string[]; risContent?: string; bibContent?: string; report?: WordAuditReport }>;
  formatPlainTextToDocx(
    text: string,
    fileName: string,
    config: WordFormatterConfig
  ): Promise<BuiltFile & { auditNotes: string[]; report?: WordAuditReport }>;
  distillNote(
    session: WriterSession
  ): Promise<{ title: string; suggestedVaultPath: string; markdownContent: string }>;
  /** Server vault keys present for the active provider (transparency in the UI) */
  profile: AiProviderProfile;
  researchProfile: AiProviderProfile;
  skills: SkillDocument[];
}
