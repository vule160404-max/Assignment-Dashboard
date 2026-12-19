import type { WriterDocumentType } from '../../components/admin/writer/types';

export type SecondBrainCategory =
  | 'moc'
  | 'playbook'
  | 'framework'
  | 'method'
  | 'university'
  | 'source_pack'
  | 'exemplar';

export type SecondBrainNoteStatus = 'active' | 'draft' | 'archived';

export type SecondBrainLanguage = 'English' | 'Vietnamese' | 'Bilingual';

export interface SecondBrainChunk {
  id: string;
  noteId: string;
  heading: string;
  content: string;
  wordCount: number;
  order: number;
}

export interface SecondBrainNote {
  id: string;
  vaultPath: string;
  title: string;
  aliases: string[];
  category: SecondBrainCategory;
  docTypes: WriterDocumentType[];
  languages: SecondBrainLanguage[];
  subjects: string[];
  keywords: string[];
  tags: string[];
  universities: string[];
  citationKeys: string[];
  outgoingLinks: string[];
  priority: number;
  status: SecondBrainNoteStatus;
  wordCount: number;
  contentHash: string;
  updatedAt: string;
  chunks: SecondBrainChunk[];
}

export interface SecondBrainIndexSnapshot {
  version: 1;
  vaultName: string;
  syncedAt: string;
  noteCount: number;
  chunkCount: number;
  notes: SecondBrainNote[];
}

export interface RawVaultFileInput {
  relativePath: string;
  content: string;
  lastModified?: number;
}

export type SecondBrainSectionRole =
  | 'general'
  | 'introduction'
  | 'literature_review'
  | 'methodology'
  | 'findings_analysis'
  | 'recommendations'
  | 'conclusion';

export interface SecondBrainQuery {
  subject: string;
  topic: string;
  documentType?: WriterDocumentType;
  writingLanguage?: SecondBrainLanguage;
  instructions?: string;
  rubricNotes?: string;
  universityName?: string;
  mode: 'outline' | 'section';
  sectionTitle?: string;
  sectionGuidance?: string;
  pinnedNoteIds?: string[];
  mutedNoteIds?: string[];
  maxCharsBudget?: number;
  maxChunks?: number;
}

export interface MatchedSecondBrainChunk {
  noteId: string;
  noteTitle: string;
  vaultPath: string;
  category: SecondBrainCategory;
  chunkId: string;
  heading: string;
  content: string;
  score: number;
  matchReasons: string[];
  viaWikilinkFrom?: string;
}

export interface SecondBrainRetrievalResult {
  matchedChunks: MatchedSecondBrainChunk[];
  matchedNoteIds: string[];
  verifiedCitations: string[];
  detectedSectionRole: SecondBrainSectionRole;
  usedChars: number;
  promptBlock: string;
}
