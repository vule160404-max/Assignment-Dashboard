import { type ReactElement, useEffect, useMemo, useRef, useState } from 'react';
import { HixTabInfo } from '../../../lib/hixBridgeClient';
import { TypingSpeedPreset } from '../../../lib/humanTypewriter';
import {
  HumanizeChunk,
  MIN_HIX_CHUNK_WORDS,
  ParsedWordDocument,
  analyzeParagraphChunkPlan,
  splitChunkOutputForSegments,
} from '../../../lib/wordHumanizer';
import { HumanTypewriterText } from '../../shared/HumanTypewriterText';
import { ChunkResult, PlaybackStatus } from './types';

interface WordPaperCanvasProps {
  wordDoc: ParsedWordDocument;
  chunks: HumanizeChunk[];
  chunkResults: Record<string, ChunkResult>;
  playbackStatus: PlaybackStatus;
  currentChunkIdx: number;
  activeChunkTabs?: Record<string, number>;
  hixTabs?: HixTabInfo[];
  refSectionIdx: number;
  excludedParaIndices: number[];
  cleanPresentationMode: boolean;
  showOverwriteTint: boolean;
  typingSpeed: TypingSpeedPreset;
  isRunning: boolean;
  completedCount: number;
  onTypingChunkComplete?: (chunkId: string) => void;
  onToggleParagraphInclusion: (paraIdx: number) => void;
  onInspectChunk: (chunkId: string) => void;
}

export function WordPaperCanvas({
  wordDoc,
  chunks,
  chunkResults,
  playbackStatus,
  currentChunkIdx,
  activeChunkTabs,
  hixTabs = [],
  refSectionIdx,
  excludedParaIndices,
  cleanPresentationMode,
  showOverwriteTint,
  typingSpeed,
  isRunning,
  completedCount,
  onTypingChunkComplete,
  onToggleParagraphInclusion,
  onInspectChunk,
}: WordPaperCanvasProps) {
  const activeSpanRef = useRef<HTMLSpanElement | null>(null);
  const completedSegsRef = useRef<{ chunkId: string; done: Set<number> }>({
    chunkId: '',
    done: new Set(),
  });
  const [skipTypingChunk, setSkipTypingChunk] = useState<{
    chunkId: string;
    nonce: number;
  }>({ chunkId: '', nonce: 0 });
  const excludedParaSet = useMemo(() => new Set(excludedParaIndices), [excludedParaIndices]);
  const activeChunk = chunks[currentChunkIdx] || null;

  const splitOutputsByChunkId = useMemo(() => {
    const map = new Map<string, string[]>();
    chunks.forEach((chk) => {
      const res = chunkResults[chk.id];
      if (res?.accepted) {
        map.set(chk.id, splitChunkOutputForSegments(chk, res.outputText));
      }
    });
    return map;
  }, [chunks, chunkResults]);

  const handleSegmentTypingComplete = (chunkId: string, segIdx: number, totalSegs: number) => {
    if (totalSegs <= 1) {
      onTypingChunkComplete?.(chunkId);
      return;
    }
    if (completedSegsRef.current.chunkId !== chunkId) {
      completedSegsRef.current = { chunkId, done: new Set() };
    }
    completedSegsRef.current.done.add(segIdx);
    if (completedSegsRef.current.done.size >= totalSegs) {
      onTypingChunkComplete?.(chunkId);
    }
  };

  const { isolatedShortParaIndices } = analyzeParagraphChunkPlan(
    wordDoc.paragraphs,
    MIN_HIX_CHUNK_WORDS,
    excludedParaSet
  );

  interface RenderedParaSlice {
    chunk: HumanizeChunk;
    segmentIdx: number;
    totalSegments: number;
    startOffset: number;
    endOffset: number;
    origText: string;
  }

  const slicesByPara = new Map<number, RenderedParaSlice[]>();
  const pushParaSlice = (paraIdx: number, slice: RenderedParaSlice) => {
    const list = slicesByPara.get(paraIdx) || [];
    list.push(slice);
    slicesByPara.set(paraIdx, list);
  };

  chunks.forEach((chk) => {
    if (chk.segments && chk.segments.length > 0) {
      chk.segments.forEach((seg, segIdx) => {
        pushParaSlice(seg.paragraphIndex, {
          chunk: chk,
          segmentIdx: segIdx,
          totalSegments: chk.segments!.length,
          startOffset: seg.startOffset,
          endOffset: seg.endOffset,
          origText: seg.origText,
        });
      });
    } else {
      pushParaSlice(chk.paragraphIndex, {
        chunk: chk,
        segmentIdx: 0,
        totalSegments: 1,
        startOffset: chk.startOffset,
        endOffset: chk.endOffset,
        origText: chk.text,
      });
    }
  });

  useEffect(() => {
    completedSegsRef.current = { chunkId: activeChunk?.id || '', done: new Set() };
    if (playbackStatus !== 'pasting') {
      setSkipTypingChunk((prev) =>
        prev.nonce === 0 ? prev : { chunkId: '', nonce: 0 }
      );
    }
  }, [playbackStatus, currentChunkIdx, activeChunk?.id]);

  const parallelActiveCount = activeChunkTabs ? Object.keys(activeChunkTabs).length : 0;

  useEffect(() => {
    if (parallelActiveCount > 1) return;
    if (
      (playbackStatus === 'highlighting' ||
        playbackStatus === 'processing_hix' ||
        playbackStatus === 'pasting') &&
      activeSpanRef.current
    ) {
      activeSpanRef.current.scrollIntoView({
        behavior: 'smooth',
        block: 'center',
      });
    }
  }, [playbackStatus, currentChunkIdx, parallelActiveCount]);

  return (
    <div className="bg-white border border-zinc-200 rounded-xl max-w-[780px] mx-auto px-6 sm:px-14 py-9 sm:py-12 shadow-[0_8px_28px_rgb(15,23,42,0.04)] space-y-5">
      <div className="pb-4 border-b border-zinc-100 flex items-center justify-between gap-4 text-xs text-zinc-400 font-mono">
        <span className="truncate">{wordDoc.fileName}</span>
        <span>Academic Word Playback</span>
      </div>

      <div className="space-y-4">
        {wordDoc.paragraphs.map((para) => {
          if (para.isEmpty) {
            return <div key={para.index} className="h-2" />;
          }

          if (para.isHeading) {
            const isRefHeading = refSectionIdx >= 0 && para.index === refSectionIdx;
            return (
              <h3
                key={para.index}
                className="text-base sm:text-lg font-bold text-slate-900 pt-2 flex items-center gap-2"
              >
                <span>{para.text}</span>
                {isRefHeading && !cleanPresentationMode && (
                  <span className="text-[11px] font-normal text-zinc-500 font-mono">
                    (Bỏ qua mặc định)
                  </span>
                )}
              </h3>
            );
          }

          const isIsolatedShort = isolatedShortParaIndices.has(para.index);
          const isExcluded =
            excludedParaSet.has(para.index) || Boolean(para.skipReason) || isIsolatedShort;
          const canTogglePara =
            !para.skipReason &&
            !para.isTocOrCaption &&
            !isIsolatedShort &&
            !cleanPresentationMode &&
            !isRunning &&
            playbackStatus !== 'review_glitch' &&
            completedCount === 0;

          const paraSlices = (slicesByPara.get(para.index) || []).sort(
            (a, b) => a.startOffset - b.startOffset
          );
          if (paraSlices.length === 0) {
            return (
              <div key={para.index} className="flex items-start gap-2.5 group">
                {canTogglePara && (
                  <input
                    type="checkbox"
                    checked={!excludedParaSet.has(para.index)}
                    onChange={() => onToggleParagraphInclusion(para.index)}
                    title="Chọn / bỏ chọn đoạn này để Humanize"
                    aria-label="Chọn đoạn văn để Humanize"
                    className="mt-1.5 w-3.5 h-3.5 accent-[#12489B] shrink-0 cursor-pointer"
                  />
                )}
                <p
                  className={`text-[15px] leading-[1.75] ${
                    isExcluded && !cleanPresentationMode
                      ? 'text-zinc-400'
                      : 'text-slate-800'
                  }`}
                >
                  {para.text}
                  {(para.skipReason || isIsolatedShort) && !cleanPresentationMode && (
                    <span className="ml-2 inline-block text-[10px] font-mono px-1.5 py-0.5 rounded bg-amber-50 text-amber-700 border border-amber-200 align-middle">
                      {para.skipReason === 'table'
                        ? 'Bảng biểu · Giữ nguyên'
                        : para.skipReason === 'formula'
                        ? 'Công thức · Giữ nguyên'
                        : `Ngắn (<${MIN_HIX_CHUNK_WORDS}w) · Cô lập · Bỏ qua`}
                    </span>
                  )}
                </p>
              </div>
            );
          }

          const nodes: ReactElement[] = [];
          let cursor = 0;

          paraSlices.forEach((slice) => {
            const chk = slice.chunk;
            if (slice.startOffset > cursor) {
              nodes.push(
                <span key={`pre_${chk.id}_${slice.segmentIdx}`}>
                  {para.text.slice(cursor, slice.startOffset)}
                </span>
              );
            }

            const isFirstSeg = slice.segmentIdx === 0;
            const isLastSeg = slice.segmentIdx === slice.totalSegments - 1;
            const parallelTabId = activeChunkTabs?.[chk.id];
            const isParallelActive =
              typeof parallelTabId === 'number' && !chunkResults[chk.id]?.accepted;
            const isCurrentActive =
              (parallelActiveCount === 0 &&
                activeChunk?.id === chk.id &&
                (playbackStatus === 'highlighting' ||
                  playbackStatus === 'processing_hix' ||
                  playbackStatus === 'review_glitch' ||
                  playbackStatus === 'pasting' ||
                  playbackStatus === 'paused')) ||
              isParallelActive;

            const doneResult = chunkResults[chk.id];
            const splitParts = doneResult?.accepted
              ? splitOutputsByChunkId.get(chk.id) || null
              : null;
            const segmentOutputText = splitParts ? (splitParts[slice.segmentIdx] ?? '') : '';

            if (isCurrentActive && playbackStatus === 'pasting' && doneResult?.accepted && !isParallelActive) {
              const isTypingAnimated = typingSpeed !== 'instant';
              const chunkSkipNonce =
                skipTypingChunk.chunkId === chk.id ? skipTypingChunk.nonce : 0;

              nodes.push(
                <span
                  key={`${chk.id}_${slice.segmentIdx}`}
                  ref={isLastSeg ? activeSpanRef : undefined}
                  onClick={() => {
                    if (isTypingAnimated) {
                      setSkipTypingChunk((prev) => ({
                        chunkId: chk.id,
                        nonce: prev.chunkId === chk.id ? prev.nonce + 1 : 1,
                      }));
                    }
                  }}
                  title={
                    isTypingAnimated
                      ? 'Đang gõ văn bản mới (bấm để hiển thị ngay toàn bộ đoạn này)'
                      : undefined
                  }
                  className={
                    cleanPresentationMode
                      ? `relative inline rounded px-0.5 text-slate-900 transition-colors ${
                          showOverwriteTint ? 'bg-emerald-50/55' : ''
                        } ${isTypingAnimated ? 'cursor-pointer' : ''}`
                      : `relative inline bg-emerald-50/95 text-slate-900 px-1 py-0.5 rounded ring-1 ring-[#16A34A]/40 transition-colors ${
                          isTypingAnimated ? 'cursor-pointer' : ''
                        }`
                  }
                >
                  {!cleanPresentationMode && isFirstSeg && (
                    <span className="inline-flex items-center gap-1 mr-1.5 px-1.5 py-0.5 text-[10px] font-mono font-semibold bg-[#16A34A] text-white rounded align-middle select-none">
                      {isTypingAnimated ? 'Đang gõ lại...' : 'Đang dán đè'}
                    </span>
                  )}
                  <HumanTypewriterText
                    text={segmentOutputText}
                    eraseFromText={isTypingAnimated ? slice.origText : undefined}
                    active={isTypingAnimated}
                    speed={typingSpeed}
                    caretTone={cleanPresentationMode ? 'ink' : 'emerald'}
                    autoScroll={isFirstSeg}
                    skipNonce={chunkSkipNonce}
                    onComplete={() =>
                      handleSegmentTypingComplete(
                        chk.id,
                        slice.segmentIdx,
                        slice.totalSegments
                      )
                    }
                  />
                </span>
              );
            } else if (
              isParallelActive ||
              (isCurrentActive &&
                (playbackStatus === 'highlighting' ||
                  playbackStatus === 'processing_hix' ||
                  playbackStatus === 'review_glitch' ||
                  playbackStatus === 'paused'))
            ) {
              let actionBadge = 'Đang tạm dừng';
              if (isParallelActive) {
                const tabIdx = hixTabs.findIndex((t) => t.tabId === parallelTabId);
                actionBadge =
                  tabIdx >= 0 ? `Tab #${tabIdx + 1} · Humanizing...` : 'Humanizing...';
              } else if (playbackStatus === 'highlighting') {
                actionBadge = 'AI đang tô đen';
              } else if (playbackStatus === 'processing_hix') {
                actionBadge = 'Humanizing...';
              } else if (playbackStatus === 'review_glitch') {
                actionBadge = 'Chờ kiểm duyệt';
              }

              const isProcessingHix = isParallelActive || playbackStatus === 'processing_hix';
              const isHighlighting = !isParallelActive && playbackStatus === 'highlighting';

              nodes.push(
                <span
                  key={`${chk.id}_${slice.segmentIdx}`}
                  ref={isFirstSeg ? activeSpanRef : undefined}
                  className={`relative inline text-slate-900 px-1 py-0.5 rounded ${
                    cleanPresentationMode
                      ? 'bg-[#D6E6FF]/85'
                      : 'bg-blue-100/95 ring-1 ring-[#12489B]/45'
                  } ${isHighlighting ? 'human-select-active' : ''} ${
                    isProcessingHix ? 'human-processing-pulse' : ''
                  }`}
                >
                  {!cleanPresentationMode && isFirstSeg && (
                    <span className="inline-flex items-center gap-1 mr-1.5 px-1.5 py-0.5 text-[10px] font-mono font-semibold bg-[#12489B] text-white rounded align-middle select-none">
                      {actionBadge}
                    </span>
                  )}
                  {doneResult?.accepted ? segmentOutputText : slice.origText}
                  {(isHighlighting || isProcessingHix) && isLastSeg && (
                    <span
                      aria-hidden="true"
                      className="human-caret human-caret-sapphire human-caret-idle"
                    />
                  )}
                </span>
              );
            } else if (doneResult?.accepted) {
              nodes.push(
                <span
                  key={`${chk.id}_${slice.segmentIdx}`}
                  role="button"
                  tabIndex={0}
                  onClick={() => onInspectChunk(chk.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      onInspectChunk(chk.id);
                    }
                  }}
                  title="Bấm để xem đối chiếu thay đổi trước/sau"
                  className={`cursor-pointer rounded px-0.5 transition-colors ${
                    showOverwriteTint
                      ? 'bg-emerald-50/85 border-b border-emerald-300 hover:bg-emerald-100/80'
                      : 'hover:bg-zinc-100'
                  }`}
                >
                  {segmentOutputText}
                </span>
              );
            } else {
              nodes.push(
                <span key={`${chk.id}_${slice.segmentIdx}`} className="text-slate-800">
                  {slice.origText}
                </span>
              );
            }

            cursor = slice.endOffset;
          });

          if (cursor < para.text.length) {
            nodes.push(
              <span key={`tail_${para.index}`} className="text-slate-500">
                {para.text.slice(cursor)}
              </span>
            );
          }

          return (
            <div key={para.index} className="flex items-start gap-2.5">
              {canTogglePara && (
                <input
                  type="checkbox"
                  checked={!isExcluded}
                  onChange={() => onToggleParagraphInclusion(para.index)}
                  title="Chọn / bỏ chọn đoạn này để Humanize"
                  aria-label="Chọn đoạn văn để Humanize"
                  className="mt-1.5 w-3.5 h-3.5 accent-[#12489B] shrink-0 cursor-pointer"
                />
              )}
              <p className="text-[15px] leading-[1.75] text-slate-900">{nodes}</p>
            </div>
          );
        })}
      </div>
    </div>
  );
}
