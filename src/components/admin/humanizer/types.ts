import { HixBypassMode } from '../../../lib/hixBridgeClient';
import { TypingSpeedPreset } from '../../../lib/humanTypewriter';
import {
  GlitchCheckResult,
  HumanizeChunk,
  ParsedWordDocument,
  buildSentenceBoundaryChunks,
  splitChunkOutputForSegments,
  MIN_HIX_CHUNK_WORDS,
} from '../../../lib/wordHumanizer';

export type PlaybackStatus =
  | 'idle'
  | 'ready'
  | 'highlighting'
  | 'processing_hix'
  | 'review_glitch'
  | 'pasting'
  | 'paused'
  | 'completed';

export interface ChunkResult {
  outputText: string;
  accepted: boolean;
}

export interface GlitchReviewPayload {
  chunk: HumanizeChunk;
  rawOutput: string;
  editedOutput: string;
  check: GlitchCheckResult;
}

export interface HumanizerSession {
  sessionId: string;
  wordDoc: ParsedWordDocument;
  docFingerprint: string;
  isPastedDoc: boolean;
  pastedSourceText: string;
  excludedParaIndices: number[];
  refSectionIdx: number;
  protectedTermsInput: string;
  restoredFromCheckpoint: boolean;
  chunkResults: Record<string, ChunkResult>;
  maxWordsPerChunk: number;
  hixMode: HixBypassMode;
  selectedOrderCode: string;
  /** Explicit Chrome tabId chosen by user, or undefined for automatic idle-tab assignment */
  preferredTabId?: number;
  /** Chrome tabId currently bound/last used by this session */
  assignedTabId?: number;
  /** Enable splitting 1 long article's chunks concurrently across all idle HIX Bypass tabs */
  multiTabEnabled: boolean;
  /** Max concurrent HIX tabs for this article (0 = use all idle HIX tabs) */
  maxParallelTabs: number;
  /** All Chrome tabIds currently executing chunks for this session */
  activeTabIds: number[];
  /** Currently active chunk IDs mapped to the Chrome tabId executing each chunk */
  activeChunkTabs: Record<string, number>;
  playbackStatus: PlaybackStatus;
  currentChunkIdx: number;
  playbackError: string;
  hixStepText: string;
  glitchReview: GlitchReviewPayload | null;
  inspectChunkId: string | null;
  showOverwriteTint: boolean;
  typingSpeed: TypingSpeedPreset;
}

export interface SavedHumanizeCheckpoint {
  fingerprint: string;
  fileName: string;
  maxWordsPerChunk: number;
  hixMode: HixBypassMode;
  protectedTermsInput: string;
  excludedParagraphIndices: number[];
  chunkResults: Record<string, ChunkResult>;
  pastedPlainText?: string;
  updatedAt: string;
}

const CHECKPOINT_STORAGE_KEY = 'assigntrack_hix_checkpoints_v1';
let inMemoryCheckpoints: Record<string, SavedHumanizeCheckpoint> = {};

export function readCheckpoints(): Record<string, SavedHumanizeCheckpoint> {
  try {
    window.localStorage.removeItem(CHECKPOINT_STORAGE_KEY);
  } catch {
    // ignore
  }
  return { ...inMemoryCheckpoints };
}

export function writeCheckpoint(entry: SavedHumanizeCheckpoint): void {
  const all = { ...inMemoryCheckpoints, [entry.fingerprint]: entry };
  const sorted = Object.values(all)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, 8);
  const trimmed: Record<string, SavedHumanizeCheckpoint> = {};
  sorted.forEach((item) => {
    trimmed[item.fingerprint] = item;
  });
  inMemoryCheckpoints = trimmed;
}

export function removeCheckpoint(fingerprint: string): void {
  if (!inMemoryCheckpoints[fingerprint]) return;
  const next = { ...inMemoryCheckpoints };
  delete next[fingerprint];
  inMemoryCheckpoints = next;
}

export function clearAllCheckpoints(): void {
  inMemoryCheckpoints = {};
  try {
    window.localStorage.removeItem(CHECKPOINT_STORAGE_KEY);
  } catch {
    // Ignore
  }
}

export function computeSessionChunks(session: HumanizerSession): HumanizeChunk[] {
  return buildSentenceBoundaryChunks(
    session.wordDoc.paragraphs,
    session.maxWordsPerChunk,
    MIN_HIX_CHUNK_WORDS,
    new Set(session.excludedParaIndices)
  );
}

export function rebuildParagraphTextsForSession(
  wordDoc: ParsedWordDocument,
  chunks: HumanizeChunk[],
  chunkResults: Record<string, ChunkResult>
): Record<number, string> {
  const map: Record<number, string> = {};
  interface ParaSliceRef {
    chunk: HumanizeChunk;
    segmentIdx: number;
    startOffset: number;
    endOffset: number;
  }
  const slicesByPara = new Map<number, ParaSliceRef[]>();

  const pushSlice = (paraIdx: number, ref: ParaSliceRef) => {
    const list = slicesByPara.get(paraIdx) || [];
    list.push(ref);
    slicesByPara.set(paraIdx, list);
  };

  chunks.forEach((c) => {
    if (c.segments && c.segments.length > 0) {
      c.segments.forEach((seg, segIdx) => {
        pushSlice(seg.paragraphIndex, {
          chunk: c,
          segmentIdx: segIdx,
          startOffset: seg.startOffset,
          endOffset: seg.endOffset,
        });
      });
    } else {
      pushSlice(c.paragraphIndex, {
        chunk: c,
        segmentIdx: 0,
        startOffset: c.startOffset,
        endOffset: c.endOffset,
      });
    }
  });

  for (const para of wordDoc.paragraphs) {
    const paraSlices = slicesByPara.get(para.index);
    if (!paraSlices || paraSlices.length === 0) continue;

    paraSlices.sort((a, b) => a.startOffset - b.startOffset);

    let rebuilt = '';
    let cursor = 0;
    let anyReplaced = false;

    for (const slice of paraSlices) {
      if (slice.startOffset > cursor) {
        rebuilt += para.text.slice(cursor, slice.startOffset);
      }
      const res = chunkResults[slice.chunk.id];
      if (res?.accepted) {
        const parts = splitChunkOutputForSegments(slice.chunk, res.outputText);
        rebuilt += parts[slice.segmentIdx] ?? '';
        anyReplaced = true;
      } else {
        rebuilt += para.text.slice(slice.startOffset, slice.endOffset);
      }
      cursor = slice.endOffset;
    }

    if (cursor < para.text.length) {
      rebuilt += para.text.slice(cursor);
    }

    if (anyReplaced) {
      map[para.index] = rebuilt;
    }
  }

  return map;
}

export function isSessionRunning(status: PlaybackStatus): boolean {
  return (
    status === 'highlighting' ||
    status === 'processing_hix' ||
    status === 'pasting'
  );
}
