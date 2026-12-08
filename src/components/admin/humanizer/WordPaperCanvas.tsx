import { type ReactElement, useEffect, useRef, useState } from 'react';
import { TypingSpeedPreset } from '../../../lib/humanTypewriter';
import {
  HumanizeChunk,
  MIN_HIX_CHUNK_WORDS,
  ParsedWordDocument,
  countHixWords,
} from '../../../lib/wordHumanizer';
import { HumanTypewriterText } from '../../shared/HumanTypewriterText';
import { ChunkResult, PlaybackStatus } from './types';

interface WordPaperCanvasProps {
  wordDoc: ParsedWordDocument;
  chunks: HumanizeChunk[];
  chunkResults: Record<string, ChunkResult>;
  playbackStatus: PlaybackStatus;
  currentChunkIdx: number;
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
  const [skipTypingChunk, setSkipTypingChunk] = useState<{
    chunkId: string;
    nonce: number;
  }>({ chunkId: '', nonce: 0 });
  const excludedParaSet = new Set(excludedParaIndices);
  const activeChunk = chunks[currentChunkIdx] || null;

  useEffect(() => {
    if (playbackStatus !== 'pasting') {
      setSkipTypingChunk((prev) =>
        prev.nonce === 0 ? prev : { chunkId: '', nonce: 0 }
      );
    }
  }, [playbackStatus, currentChunkIdx]);

  useEffect(() => {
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
  }, [playbackStatus, currentChunkIdx]);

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

          const isExcluded = excludedParaSet.has(para.index) || Boolean(para.skipReason);
          const canTogglePara =
            !para.skipReason &&
            !cleanPresentationMode &&
            !isRunning &&
            playbackStatus !== 'review_glitch' &&
            completedCount === 0 &&
            countHixWords(para.text) >= MIN_HIX_CHUNK_WORDS;

          const paraChunks = chunks.filter((c) => c.paragraphIndex === para.index);
          if (paraChunks.length === 0) {
            return (
              <div key={para.index} className="flex items-start gap-2.5 group">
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
                <p
                  className={`text-[15px] leading-[1.75] ${
                    isExcluded && !cleanPresentationMode
                      ? 'text-zinc-400'
                      : 'text-slate-800'
                  }`}
                >
                  {para.text}
                  {para.skipReason && !cleanPresentationMode && (
                    <span className="ml-2 inline-block text-[10px] font-mono px-1.5 py-0.5 rounded bg-amber-50 text-amber-700 border border-amber-200 align-middle">
                      {para.skipReason === 'table'
                        ? 'Bảng biểu · Giữ nguyên'
                        : 'Công thức · Giữ nguyên'}
                    </span>
                  )}
                </p>
              </div>
            );
          }

          const nodes: ReactElement[] = [];
          let cursor = 0;

          paraChunks.forEach((chk) => {
            if (chk.startOffset > cursor) {
              nodes.push(
                <span key={`pre_${chk.id}`}>
                  {para.text.slice(cursor, chk.startOffset)}
                </span>
              );
            }

            const isCurrentActive =
              activeChunk?.id === chk.id &&
              (playbackStatus === 'highlighting' ||
                playbackStatus === 'processing_hix' ||
                playbackStatus === 'review_glitch' ||
                playbackStatus === 'pasting' ||
                playbackStatus === 'paused');

            const doneResult = chunkResults[chk.id];

            if (isCurrentActive && playbackStatus === 'pasting' && doneResult?.accepted) {
              const isTypingAnimated = typingSpeed !== 'instant';
              const chunkSkipNonce =
                skipTypingChunk.chunkId === chk.id ? skipTypingChunk.nonce : 0;

              nodes.push(
                <span
                  key={chk.id}
                  ref={activeSpanRef}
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
                  {!cleanPresentationMode && (
                    <span className="inline-flex items-center gap-1 mr-1.5 px-1.5 py-0.5 text-[10px] font-mono font-semibold bg-[#16A34A] text-white rounded align-middle select-none">
                      {isTypingAnimated ? 'Đang gõ lại...' : 'Đang dán đè'}
                    </span>
                  )}
                  <HumanTypewriterText
                    text={doneResult.outputText}
                    eraseFromText={isTypingAnimated ? chk.text : undefined}
                    active={isTypingAnimated}
                    speed={typingSpeed}
                    caretTone={cleanPresentationMode ? 'ink' : 'emerald'}
                    autoScroll
                    skipNonce={chunkSkipNonce}
                    onComplete={() => onTypingChunkComplete?.(chk.id)}
                  />
                </span>
              );
            } else if (
              isCurrentActive &&
              (playbackStatus === 'highlighting' ||
                playbackStatus === 'processing_hix' ||
                playbackStatus === 'review_glitch' ||
                playbackStatus === 'paused')
            ) {
              let actionBadge = 'Đang tạm dừng';
              if (playbackStatus === 'highlighting') {
                actionBadge = 'AI đang tô đen';
              } else if (playbackStatus === 'processing_hix') {
                actionBadge = 'Humanizing...';
              } else if (playbackStatus === 'review_glitch') {
                actionBadge = 'Chờ kiểm duyệt';
              }

              const isProcessingHix = playbackStatus === 'processing_hix';
              const isHighlighting = playbackStatus === 'highlighting';

              nodes.push(
                <span
                  key={chk.id}
                  ref={activeSpanRef}
                  className={`relative inline text-slate-900 px-1 py-0.5 rounded ${
                    cleanPresentationMode
                      ? 'bg-[#D6E6FF]/85'
                      : 'bg-blue-100/95 ring-1 ring-[#12489B]/45'
                  } ${isHighlighting ? 'human-select-active' : ''} ${
                    isProcessingHix ? 'human-processing-pulse' : ''
                  }`}
                >
                  {!cleanPresentationMode && (
                    <span className="inline-flex items-center gap-1 mr-1.5 px-1.5 py-0.5 text-[10px] font-mono font-semibold bg-[#12489B] text-white rounded align-middle select-none">
                      {actionBadge}
                    </span>
                  )}
                  {doneResult?.accepted ? doneResult.outputText : chk.text}
                  {(isHighlighting || isProcessingHix) && (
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
                  key={chk.id}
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
                  {doneResult.outputText}
                </span>
              );
            } else {
              nodes.push(
                <span key={chk.id} className="text-slate-800">
                  {chk.text}
                </span>
              );
            }

            cursor = chk.endOffset;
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
