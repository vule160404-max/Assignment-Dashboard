import {
  ArrowDown,
  ArrowUp,
  Loader2,
  Play,
  Plus,
  Sparkles,
  Square,
  Trash2,
} from 'lucide-react';
import { isReferencesSectionTitle } from '../../../lib/aiWriterClient';
import { countWords } from '../../../lib/wordHumanizer';
import { CITATION_STYLES, CitationStyle } from '../../../types/domain';
import {
  SectionHeadingLevel,
  WriterOutlineSection,
  WriterSession,
} from './types';

interface WriterOutlinePanelProps {
  session: WriterSession;
  currentSectionId: string;
  totalDraftedWords: number;
  totalOutlineTargetWords: number;
  generatingOutline: boolean;
  runningAllSections: boolean;
  fullAutoRunning?: boolean;
  onSelectSection: (sectionId: string) => void;
  onChangeCitationStyle?: (style: CitationStyle) => void;
  onAiGenerateOutline: () => void;
  onWriteAllSequentially: () => void;
  onRunFullAuto?: () => void;
  onStopSequential: () => void;
  onWriteSingleSection: (sectionId: string) => void;
  onAddSection: () => void;
  onUpdateSection: (
    sectionId: string,
    patch: Partial<WriterOutlineSection>
  ) => void;
  onMoveSection: (sectionId: string, dir: -1 | 1) => void;
  onDeleteSection: (sectionId: string) => void;
}

export function WriterOutlinePanel({
  session,
  currentSectionId,
  totalDraftedWords,
  totalOutlineTargetWords,
  generatingOutline,
  runningAllSections,
  fullAutoRunning = false,
  onSelectSection,
  onChangeCitationStyle,
  onAiGenerateOutline,
  onWriteAllSequentially,
  onRunFullAuto,
  onStopSequential,
  onWriteSingleSection,
  onAddSection,
  onUpdateSection,
  onMoveSection,
  onDeleteSection,
}: WriterOutlinePanelProps) {
  const progressRatio = Math.min(
    1,
    session.targetWordCount > 0
      ? totalDraftedWords / session.targetWordCount
      : 0
  );
  const progressPct = Math.round(progressRatio * 100);

  return (
    <div className="tab-panel-enter flex flex-col">
      {/* ───── Action Strip (visible stop button whenever writing/outlining is active) ───── */}
      {(!fullAutoRunning || runningAllSections || generatingOutline) && (
        <div className="px-4 py-3 bg-white border-b border-zinc-100 flex flex-wrap items-center justify-between gap-2">
          {generatingOutline || runningAllSections ? (
            <div className="w-full flex flex-wrap items-center justify-between gap-2 text-[11.5px] font-semibold text-[#12489B]">
              <div className="flex items-center gap-2 min-w-0">
                <span className="w-2 h-2 rounded-full bg-[#12489B] animate-pulse shrink-0" />
                <span className="truncate">
                  {generatingOutline ? 'Đang lập dàn ý...' : 'Đang viết tuần tự...'}
                </span>
              </div>
              <button
                type="button"
                onClick={onStopSequential}
                className="btn-press shrink-0 px-2.5 py-1 text-[11px] font-bold bg-rose-600 hover:bg-rose-700 text-white rounded-lg inline-flex items-center gap-1 shadow-2xs transition-colors"
              >
                <Square className="w-3 h-3 fill-current" />
                <span>Dừng viết</span>
              </button>
            </div>
          ) : (
            <>
              <button
                type="button"
                onClick={onAiGenerateOutline}
                className="btn-press px-3 py-2 text-[11.5px] font-bold bg-white border border-blue-200 text-[#12489B] hover:bg-blue-50 rounded-xl inline-flex items-center gap-1.5 transition-colors"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>Lập dàn ý</span>
              </button>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={onWriteAllSequentially}
                  className="btn-press px-3 py-2 text-[11.5px] font-bold bg-[#12489B] text-white hover:bg-[#0B2559] rounded-xl inline-flex items-center gap-1.5 shadow-sm"
                >
                  <Play className="w-3 h-3" />
                  <span>Viết tuần tự</span>
                </button>
                {onRunFullAuto && (
                  <button
                    type="button"
                    onClick={onRunFullAuto}
                    title="Full Auto"
                    className="btn-press px-2.5 py-2 text-[11.5px] font-bold bg-slate-100 text-slate-700 hover:bg-slate-200 rounded-xl inline-flex items-center gap-1 shadow-sm"
                  >
                    <Sparkles className="w-3 h-3" />
                    <span>Tự động</span>
                  </button>
                )}
              </div>
            </>
          )}
        </div>
      )}

      {/* ───── Progress bar + Citation Style ───── */}
      <div className="px-3 py-2 bg-[#FAFBFC] border-b border-zinc-100 space-y-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-zinc-500">
          <span>
            <strong className="font-mono text-slate-800 tabular-nums">
              {totalDraftedWords.toLocaleString('vi-VN')}
            </strong>{' '}
            / {session.targetWordCount.toLocaleString('vi-VN')} từ
          </span>
          <div className="flex items-center gap-1.5">
            {onChangeCitationStyle && (
              <select
                aria-label="Chuẩn trích dẫn"
                value={session.citationStyle}
                onChange={(e) => onChangeCitationStyle(e.target.value as CitationStyle)}
                className="px-1.5 py-0.5 text-[10.5px] font-bold bg-blue-50 text-[#12489B] border border-blue-200 rounded-md focus:outline-none focus:border-[#12489B]"
              >
                {CITATION_STYLES.map((st) => (
                  <option key={st} value={st}>
                    {st === 'APA'
                      ? 'APA 7th'
                      : st === 'Other'
                      ? 'Other (Theo đề bài)'
                      : st}
                  </option>
                ))}
              </select>
            )}
            <span className="font-mono text-[10px] tabular-nums bg-white px-1.5 py-0.5 rounded-md border border-zinc-200">
              {progressPct}%
            </span>
          </div>
        </div>
        <div className="h-1.5 bg-zinc-200/80 rounded-full overflow-hidden">
          <div
            className="progress-fill h-full w-full rounded-full"
            style={{
              transform: `scaleX(${progressRatio})`,
              background: progressPct >= 90 ? '#16a34a' : '#12489B',
            }}
          />
        </div>
      </div>

      {/* ───── Outline Cards (Full-Height Spacious Layout, Zero Nested Scroll Clip) ───── */}
      <div className="p-3.5 space-y-2.5 pb-6">
        {session.outline.map((sec, idx) => {
          const isSelected = currentSectionId === sec.id;
          const actualWords = countWords(sec.content);
          const isGenerating = sec.status === 'generating';
          const isRefSection = isReferencesSectionTitle(sec.title) || sec.targetWords === 0;

          return (
            <div
              key={sec.id}
              onClick={() => onSelectSection(sec.id)}
              className={`rounded-xl border p-3 cursor-pointer transition-colors duration-150 ${
                isSelected
                  ? 'border-[#12489B]/50 bg-blue-50/35 ring-1 ring-blue-500/15 shadow-2xs'
                  : 'border-zinc-200/90 bg-white hover:border-zinc-300'
              }`}
            >
              {/* Header row */}
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0 flex-1 pt-0.5">
                  <span
                    className={`w-2 h-2 rounded-full shrink-0 ${
                      isGenerating
                        ? 'bg-amber-500 animate-pulse'
                        : actualWords > 0
                        ? 'bg-emerald-500'
                        : 'bg-zinc-300'
                    }`}
                  />
                  <span className="text-[12.5px] font-semibold text-slate-800 leading-snug break-words">
                    {sec.title}
                  </span>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <span className="text-[11px] font-mono text-zinc-500 tabular-nums">
                    {isRefSection
                      ? `${actualWords} từ`
                      : `${actualWords}/${sec.targetWords} từ`}
                  </span>

                  <button
                    type="button"
                    disabled={isGenerating || runningAllSections}
                    onClick={(e) => { e.stopPropagation(); onWriteSingleSection(sec.id); }}
                    className={`btn-press px-2.5 py-1 text-[11px] font-bold rounded-lg inline-flex items-center gap-1 transition-colors ${
                      actualWords > 0
                        ? 'bg-white border border-zinc-200 text-[#12489B] hover:bg-blue-50'
                        : 'bg-[#12489B] text-white hover:bg-[#0B2559]'
                    } disabled:opacity-50`}
                  >
                    {isGenerating ? (
                      <><Loader2 className="w-3 h-3 animate-spin" /><span>...</span></>
                    ) : (
                      <><Sparkles className="w-3 h-3" /><span>{actualWords > 0 ? 'Lại' : 'Viết'}</span></>
                    )}
                  </button>
                </div>
              </div>

              {/* Expanded controls */}
              {isSelected && (
                <div
                  className="popover-enter mt-2.5 pt-2.5 border-t border-blue-100/80 space-y-2"
                  onClick={(e) => e.stopPropagation()}
                >
                  <div>
                    <label className="block text-[10px] font-bold uppercase tracking-wide text-zinc-500 mb-1">
                      Tiêu đề mục
                    </label>
                    <input
                      type="text"
                      value={sec.title}
                      onChange={(e) => onUpdateSection(sec.id, { title: e.target.value })}
                      className="w-full px-2.5 py-1.5 text-[12.5px] font-bold text-slate-900 bg-white border border-blue-200 rounded-lg focus:outline-none focus:border-[#12489B]"
                    />
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="inline-flex flex-wrap items-center gap-2">
                      <select
                        aria-label="Level"
                        value={sec.headingLevel}
                        onChange={(e) => onUpdateSection(sec.id, { headingLevel: e.target.value as SectionHeadingLevel })}
                        className="px-2 py-1 text-[11px] font-mono font-semibold bg-white border border-zinc-200 rounded-lg text-zinc-700"
                      >
                        <option value="h1">H1 · Chương</option>
                        <option value="h2">H2 · Tiểu mục</option>
                        <option value="h3">H3 · Mục con</option>
                      </select>

                      {isRefSection ? (
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 rounded-lg">
                          ∞ từ
                        </span>
                      ) : (
                        <label className="inline-flex items-center gap-1.5 text-[11px] text-zinc-600">
                          <input
                            type="number"
                            min={50} max={10000} step={50}
                            value={sec.targetWords}
                            onChange={(e) => onUpdateSection(sec.id, { targetWords: Math.max(50, Number(e.target.value) || 200) })}
                            className="w-20 px-2 py-1 text-[11px] font-mono text-right bg-white border border-zinc-200 rounded-lg tabular-nums"
                          />
                          <span>từ</span>
                        </label>
                      )}
                    </div>

                    <div className="inline-flex items-center gap-1">
                      <button type="button" onClick={() => onMoveSection(sec.id, -1)} disabled={idx === 0} className="btn-press p-1.5 text-zinc-500 hover:text-slate-900 hover:bg-white rounded-md disabled:opacity-30" title="Lên">
                        <ArrowUp className="w-3.5 h-3.5" />
                      </button>
                      <button type="button" onClick={() => onMoveSection(sec.id, 1)} disabled={idx === session.outline.length - 1} className="btn-press p-1.5 text-zinc-500 hover:text-slate-900 hover:bg-white rounded-md disabled:opacity-30" title="Xuống">
                        <ArrowDown className="w-3.5 h-3.5" />
                      </button>
                      <button type="button" onClick={() => onDeleteSection(sec.id)} disabled={session.outline.length <= 1} className="btn-press p-1.5 text-zinc-500 hover:text-rose-600 hover:bg-white rounded-md disabled:opacity-30" title="Xóa">
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  <div>
                    <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
                      <label className="block text-[10px] font-bold uppercase tracking-wide text-zinc-500">
                        Hướng dẫn &amp; Luận điểm mục này
                      </label>
                      {!isRefSection && (
                        <button
                          type="button"
                          onClick={() => {
                            const tag =
                              '[REQUIRED TABLE: Lập bảng Markdown chuyên sâu phù hợp với nội dung mục này]';
                            if ((sec.guidanceNotes || '').includes('[REQUIRED TABLE')) return;
                            const nextNotes = sec.guidanceNotes?.trim()
                              ? `${sec.guidanceNotes.trim()}\n${tag}`
                              : tag;
                            onUpdateSection(sec.id, { guidanceNotes: nextNotes });
                          }}
                          className="text-[10px] font-bold text-[#12489B] hover:text-[#0B2559] bg-blue-50 hover:bg-blue-100 border border-blue-200 px-2 py-0.5 rounded-md transition-colors"
                          title="Bắt buộc AI sinh bảng Markdown thực tế cho mục này"
                        >
                          + Yêu cầu bảng
                        </button>
                      )}
                    </div>
                    <textarea
                      rows={4}
                      value={sec.guidanceNotes}
                      onChange={(e) => onUpdateSection(sec.id, { guidanceNotes: e.target.value })}
                      placeholder="Ghi chú luận điểm, khung SWOT/PESTEL/SMART, trích dẫn..."
                      className="w-full px-2.5 py-2 text-xs leading-relaxed text-zinc-700 bg-white border border-zinc-200 rounded-lg focus:outline-none focus:border-[#12489B] resize-y min-h-[96px]"
                    />
                  </div>
                </div>
              )}

              {sec.errorMsg && (
                <p className="text-[11px] text-rose-600 mt-1.5">{sec.errorMsg}</p>
              )}
            </div>
          );
        })}

        <button
          type="button"
          onClick={onAddSection}
          className="btn-press w-full py-2.5 text-[11.5px] font-semibold text-[#12489B] bg-blue-50/40 hover:bg-blue-100/50 border border-dashed border-blue-300 rounded-xl inline-flex items-center justify-center gap-1.5"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>Thêm mục</span>
        </button>
      </div>
    </div>
  );
}
