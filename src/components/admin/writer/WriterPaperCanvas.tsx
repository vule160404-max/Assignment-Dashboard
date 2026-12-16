import { ReactNode, RefObject, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  BookMarked,
  Check,
  CheckCircle2,
  ImagePlus,
  ListTree,
  Loader2,
  Maximize2,
  Minimize2,
  PencilLine,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Upload,
  Wrench,
  X,
} from 'lucide-react';
import {
  PaperAuditIssue,
  countSectionEffectiveWords,
  getSectionWordTolerance,
  isReferencesSectionTitle,
} from '../../../lib/aiWriterClient';
import {
  TYPING_SPEED_OPTIONS,
  TypingSpeedPreset,
} from '../../../lib/humanTypewriter';
import { countWords } from '../../../lib/wordHumanizer';
import { HumanTypewriterText } from '../../shared/HumanTypewriterText';
import { CoverPageSheetPreview } from './CoverPageSheetPreview';
import {
  StaticWordGridTable,
  WordSectionBlockEditor,
  WordSectionLiveTypingBlocks,
  hasMarkdownTableBlocks,
  parseSectionContentBlocks,
} from './WordSectionBlocks';
import {
  compressImageToContextItem,
  findSessionImageByTag,
  getNextImageTag,
  parseFigureMarkerTag,
} from '../../../lib/writerImageUtils';
import {
  COVER_PAGE_TEMPLATES,
  DocumentFormatConfig,
  SectionHeadingLevel,
  SessionContextImage,
  WriterOutlineSection,
  WriterSession,
} from './types';

interface TocPreviewEntry {
  key: string;
  sectionId: string;
  title: string;
  level: SectionHeadingLevel;
  pageNumber: number;
}

export interface SectionAuditVisualState {
  status: 'error' | 'fixing' | 'fixed';
  issueCount: number;
  label?: string;
}

export interface SectionTypingAnimState {
  targetText: string;
  startFrom: number;
  nonce: number;
}

export interface PaperQaBannerState {
  score: number;
  remainingErrorCount: number;
  autoFixableCount: number;
  isFixing: boolean;
  currentStepIndex: number;
  batchTotal: number;
  currentStepTitle?: string;
  onOpenAuditModal: () => void;
  onFixNextBatch?: () => void;
}

interface WriterPaperCanvasProps {
  session: WriterSession;
  currentSectionId: string;
  zoomPercent: number;
  focusPaperMode: boolean;
  containerClassName?: string;
  activeTextareaRef: RefObject<HTMLTextAreaElement | null>;
  sectionAuditStates?: Record<string, SectionAuditVisualState>;
  auditIssues?: PaperAuditIssue[];
  focusedAuditIssueId?: string | null;
  typingSpeed?: TypingSpeedPreset;
  onChangeTypingSpeed?: (speed: TypingSpeedPreset) => void;
  sectionTypingAnims?: Record<string, SectionTypingAnimState>;
  onFinishSectionTyping?: (sectionId: string) => void;
  onFixSingleIssue?: (issue: PaperAuditIssue) => void;
  qaBanner?: PaperQaBannerState | null;
  onSelectSection: (sectionId: string) => void;
  onUpdateTopic: (nextTopic: string) => void;
  onUpdateViewMode: (mode: 'sections' | 'full_paper') => void;
  onToggleFocusPaperMode: () => void;
  onUpdateFormat: (patch: Partial<DocumentFormatConfig>) => void;
  onOpenCoverPage?: () => void;
  onUpdateContextImages?: (nextImages: SessionContextImage[]) => void;
  onToast?: (msg: string) => void;
  onUpdateSection: (
    sectionId: string,
    patch: Partial<WriterOutlineSection>,
    pushHistory?: boolean
  ) => void;
}

function normalizeSectionTitleToken(raw: string): string {
  return (raw || '')
    .replace(/^[ \t]*#{1,6}[ \t]*/, '')
    .replace(/^\*\*|\*\*$/g, '')
    .replace(/^__|__$/g, '')
    .replace(/[:.\-–—\s]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/**
 * Preserves internal ## / ### sub-headings inside the canvas editor while
 * stripping ONLY a leading `# <sectionTitle>` line if it duplicates `sec.title`.
 */
function stripMatchingLeadingTitleHash(
  value: string,
  sectionTitle: string
): string {
  if (!value) return '';
  const normTitle = normalizeSectionTitleToken(sectionTitle);
  if (!normTitle) return value;

  const lines = value.split(/\r?\n/);
  const firstNonEmptyIdx = lines.findIndex((l) => l.trim().length > 0);
  if (firstNonEmptyIdx === -1) return value;

  const firstLine = lines[firstNonEmptyIdx];
  const leadingHashMatch = /^[ \t]*#[ \t]+(.+)$/.exec(firstLine);
  if (!leadingHashMatch) return value;

  if (normalizeSectionTitleToken(leadingHashMatch[1]) !== normTitle) {
    return value;
  }

  lines.splice(firstNonEmptyIdx, 1);
  if (firstNonEmptyIdx < lines.length && lines[firstNonEmptyIdx].trim() === '') {
    lines.splice(firstNonEmptyIdx, 1);
  }
  return lines.join('\n');
}

export function WriterPaperCanvas({
  session,
  currentSectionId,
  zoomPercent,
  focusPaperMode,
  containerClassName,
  activeTextareaRef,
  sectionAuditStates,
  auditIssues = [],
  focusedAuditIssueId = null,
  typingSpeed = 'natural',
  onChangeTypingSpeed,
  sectionTypingAnims,
  onFinishSectionTyping,
  onFixSingleIssue,
  qaBanner,
  onSelectSection,
  onUpdateTopic,
  onUpdateViewMode,
  onToggleFocusPaperMode,
  onUpdateFormat,
  onOpenCoverPage,
  onUpdateContextImages,
  onToast,
  onUpdateSection,
}: WriterPaperCanvasProps) {
  const { format } = session;
  const pagePaddingPx = Math.round(format.marginInch * 64);
  const [editingSectionId, setEditingSectionId] = useState<string | null>(null);
  const [activeBubbleIssueId, setActiveBubbleIssueId] = useState<string | null>(
    null
  );
  const [imagePickerSectionId, setImagePickerSectionId] = useState<string | null>(
    null
  );
  const [uploadingManualImage, setUploadingManualImage] = useState(false);
  const [manualCaptionDraft, setManualCaptionDraft] = useState('');
  const manualFileInputRef = useRef<HTMLInputElement | null>(null);
  const hideBubbleTimerRef = useRef<number | null>(null);
  const historyTimerRef = useRef<number | null>(null);
  const pendingHistoryRef = useRef<{ sectionId: string; content: string } | null>(
    null
  );

  const flushPendingHistory = () => {
    if (historyTimerRef.current !== null) {
      window.clearTimeout(historyTimerRef.current);
      historyTimerRef.current = null;
    }
    const pending = pendingHistoryRef.current;
    if (pending) {
      pendingHistoryRef.current = null;
      onUpdateSection(pending.sectionId, { content: pending.content }, true);
    }
  };

  const handleSectionContentEdit = (
    sec: WriterOutlineSection,
    rawNextContent: string
  ) => {
    const nextContent = stripMatchingLeadingTitleHash(
      rawNextContent,
      sec.title
    );
    if (
      pendingHistoryRef.current &&
      pendingHistoryRef.current.sectionId !== sec.id
    ) {
      flushPendingHistory();
    }
    if (!pendingHistoryRef.current) {
      // Capture untouched pre-edit baseline before applying first keystroke
      onUpdateSection(sec.id, { content: sec.content }, true);
    }
    onUpdateSection(sec.id, { content: nextContent }, false);
    pendingHistoryRef.current = {
      sectionId: sec.id,
      content: nextContent,
    };
    if (historyTimerRef.current !== null) {
      window.clearTimeout(historyTimerRef.current);
    }
    historyTimerRef.current = window.setTimeout(() => {
      historyTimerRef.current = null;
      const pending = pendingHistoryRef.current;
      if (pending && pending.sectionId === sec.id) {
        pendingHistoryRef.current = null;
        onUpdateSection(
          pending.sectionId,
          { content: pending.content },
          true
        );
      }
    }, 700);
  };

  useEffect(() => {
    return () => {
      if (historyTimerRef.current !== null) {
        window.clearTimeout(historyTimerRef.current);
      }
      if (hideBubbleTimerRef.current !== null) {
        window.clearTimeout(hideBubbleTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (historyTimerRef.current !== null) {
      window.clearTimeout(historyTimerRef.current);
      historyTimerRef.current = null;
    }
    pendingHistoryRef.current = null;
  }, [session.id]);

  const insertMarkerIntoSection = (
    sec: WriterOutlineSection,
    tag: string,
    atCursor?: { start: number; end: number } | null
  ) => {
    const marker = `[FIGURE: ${tag}]`;
    const prevContent = sec.content || '';
    let nextContent: string;
    if (atCursor && atCursor.start >= 0 && atCursor.start <= prevContent.length) {
      const before = prevContent.slice(0, atCursor.start).replace(/\s*$/, '');
      const after = prevContent.slice(atCursor.end).replace(/^\s*/, '');
      nextContent = [before, marker, after].filter(Boolean).join('\n\n');
    } else if (!prevContent.trim()) {
      nextContent = marker;
    } else {
      nextContent = `${prevContent.replace(/\s+$/, '')}\n\n${marker}`;
    }
    onUpdateSection(sec.id, { content: nextContent }, true);
  };

  const removeMarkerFromSection = (sec: WriterOutlineSection, tag: string) => {
    const normTag = tag.trim().toUpperCase();
    const nextLines = (sec.content || '')
      .split(/\r?\n/)
      .filter((line) => parseFigureMarkerTag(line) !== normTag);
    const cleaned = nextLines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
    onUpdateSection(sec.id, { content: cleaned }, true);
    onToast?.(`Đã gỡ ảnh [${normTag}] khỏi mục "${sec.title}".`);
  };

  const handleManualImageFiles = async (
    sec: WriterOutlineSection,
    files: File[],
    atCursor?: { start: number; end: number } | null
  ) => {
    if (!onUpdateContextImages || files.length === 0) return;
    const imageFiles = files.filter((f) => f.type.startsWith('image/'));
    if (imageFiles.length === 0) {
      onToast?.('Vui lòng chọn tệp ảnh hợp lệ (PNG, JPG, WebP).');
      return;
    }
    setUploadingManualImage(true);
    try {
      const currentImages = [...(session.contextImages || [])];
      const addedTags: string[] = [];
      for (const file of imageFiles) {
        const tag = getNextImageTag(currentImages);
        const item = await compressImageToContextItem(file, tag);
        if (manualCaptionDraft.trim() && imageFiles.length === 1) {
          item.caption = manualCaptionDraft.trim();
        }
        item.insertIntoPaper = true;
        currentImages.push(item);
        addedTags.push(tag);
      }
      onUpdateContextImages(currentImages);

      // Insert all newly uploaded image markers into the target section
      const markersBlock = addedTags.map((t) => `[FIGURE: ${t}]`).join('\n\n');
      const prevContent = sec.content || '';
      let nextContent: string;
      if (atCursor && atCursor.start >= 0 && atCursor.start <= prevContent.length) {
        const before = prevContent.slice(0, atCursor.start).replace(/\s*$/, '');
        const after = prevContent.slice(atCursor.end).replace(/^\s*/, '');
        nextContent = [before, markersBlock, after].filter(Boolean).join('\n\n');
      } else if (!prevContent.trim()) {
        nextContent = markersBlock;
      } else {
        nextContent = `${prevContent.replace(/\s+$/, '')}\n\n${markersBlock}`;
      }
      onUpdateSection(sec.id, { content: nextContent }, true);
      setManualCaptionDraft('');
      onToast?.(
        `Đã chèn ${addedTags.length} ảnh (${addedTags.join(', ')}) vào mục "${sec.title}"! Ảnh sẽ tự xuất hiện khi tải Word/PDF.`
      );
    } catch (err) {
      onToast?.(
        err instanceof Error ? err.message : 'Không thể xử lý ảnh tải lên.'
      );
    } finally {
      setUploadingManualImage(false);
      if (manualFileInputRef.current) manualFileInputRef.current.value = '';
    }
  };

  const handleUpdateImageCaption = (imageId: string, nextCaption: string) => {
    if (!onUpdateContextImages) return;
    const nextList = (session.contextImages || []).map((img) =>
      img.id === imageId ? { ...img, caption: nextCaption } : img
    );
    onUpdateContextImages(nextList);
  };

  const openBubble = (issueId: string) => {
    if (hideBubbleTimerRef.current !== null) {
      window.clearTimeout(hideBubbleTimerRef.current);
      hideBubbleTimerRef.current = null;
    }
    setActiveBubbleIssueId(issueId);
  };

  const scheduleHideBubble = () => {
    if (hideBubbleTimerRef.current !== null) {
      window.clearTimeout(hideBubbleTimerRef.current);
    }
    hideBubbleTimerRef.current = window.setTimeout(() => {
      setActiveBubbleIssueId(null);
      hideBubbleTimerRef.current = null;
    }, 220);
  };

  const prevGeneratingSecIdRef = useRef<string | null>(null);
  useEffect(() => {
    const activeGen = session.outline.find((s) => s.status === 'generating');
    const nextGenId = activeGen?.id || null;
    if (nextGenId && nextGenId !== prevGeneratingSecIdRef.current) {
      const secEl = document.querySelector<HTMLElement>(
        `[data-writer-section-id="${nextGenId}"]`
      );
      secEl?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
    prevGeneratingSecIdRef.current = nextGenId;
  }, [session.outline]);

  // When user clicks "Mở mục" / "Đến câu lỗi" on a specific audit issue, exit textarea mode and scroll directly to that exact red sentence!
  useEffect(() => {
    if (!focusedAuditIssueId) return;
    setEditingSectionId(null);
    setActiveBubbleIssueId(focusedAuditIssueId);
    const rafId = window.requestAnimationFrame(() => {
      const targetMark = document.querySelector<HTMLElement>(
        `[data-audit-issue-id="${focusedAuditIssueId}"]`
      );
      if (targetMark) {
        targetMark.scrollIntoView({ behavior: 'smooth', block: 'center' });
      } else {
        const matchedIssue = auditIssues.find(
          (i) => i.id === focusedAuditIssueId
        );
        if (matchedIssue?.sectionId) {
          const secEl = document.querySelector<HTMLElement>(
            `[data-writer-section-id="${matchedIssue.sectionId}"]`
          );
          secEl?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      }
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [focusedAuditIssueId, auditIssues]);

  /** Finds exact sentence/line character ranges for each issue inside a section's text */
  const buildHighlightedContentNodes = (
    sec: WriterOutlineSection,
    secIssues: PaperAuditIssue[]
  ): ReactNode => {
    const text = sec.content || '';
    if (!text.trim() || secIssues.length === 0) return text;

    const lowerText = text.toLowerCase();
    const isRef = isReferencesSectionTitle(sec.title);

    const expandToSentenceBounds = (
      matchStart: number,
      matchEnd: number
    ): { start: number; end: number } => {
      if (isRef) {
        // For References, highlight the entire bibliographic entry (bounded by newlines)
        const prevNl = text.lastIndexOf('\n', matchStart - 1);
        const nextNl = text.indexOf('\n', matchEnd);
        return {
          start: prevNl === -1 ? 0 : prevNl + 1,
          end: nextNl === -1 ? text.length : nextNl,
        };
      }
      // For body prose, expand to the exact sentence boundaries (., !, ?, or newline)
      let s = matchStart;
      while (s > 0 && !/[\n.!?]/.test(text[s - 1])) {
        s--;
      }
      while (s < matchStart && /\s/.test(text[s])) s++;

      let e = matchEnd;
      while (e < text.length && !/[\n.!?]/.test(text[e])) {
        e++;
      }
      if (e < text.length && /[.!?]/.test(text[e])) e++;
      return { start: s, end: Math.max(e, matchEnd) };
    };

    const ranges: Array<{ start: number; end: number; issue: PaperAuditIssue }> =
      [];

    for (const issue of secIssues) {
      const candidates: string[] = [];
      if (issue.matchSnippet?.trim()) candidates.push(issue.matchSnippet.trim());
      if (issue.badDoi?.trim()) candidates.push(issue.badDoi.trim());
      const quotedInDetail = issue.detail.match(/"([^"]{8,120})"/);
      if (quotedInDetail?.[1]) {
        candidates.push(quotedInDetail[1].replace(/^\.\.\.|\.\.\.$/g, '').trim());
      }

      let foundIdx = -1;
      let foundLen = 0;
      for (const cand of candidates) {
        if (!cand || cand.length < 4) continue;
        const idx = lowerText.indexOf(cand.toLowerCase());
        if (idx !== -1) {
          foundIdx = idx;
          foundLen = cand.length;
          break;
        }
        // Try first 40 chars if the full snippet was slightly clipped
        if (cand.length > 42) {
          const shortCand = cand.slice(0, 42).toLowerCase();
          const shortIdx = lowerText.indexOf(shortCand);
          if (shortIdx !== -1) {
            foundIdx = shortIdx;
            foundLen = shortCand.length;
            break;
          }
        }
      }

      if (foundIdx !== -1) {
        const bounds = expandToSentenceBounds(foundIdx, foundIdx + foundLen);
        ranges.push({ ...bounds, issue });
      } else {
        // Fallback: highlight last sentence for truncation/completeness, or first sentence otherwise
        const fallbackAnchor =
          issue.category === 'completeness' ? Math.max(0, text.length - 10) : 0;
        const bounds = expandToSentenceBounds(
          fallbackAnchor,
          Math.min(text.length, fallbackAnchor + 1)
        );
        ranges.push({ ...bounds, issue });
      }
    }

    // Sort ranges and avoid overlapping DOM nests
    ranges.sort((a, b) => a.start - b.start || b.end - a.end);
    const nonOverlapping: Array<{
      start: number;
      end: number;
      issues: PaperAuditIssue[];
    }> = [];
    for (const r of ranges) {
      const last = nonOverlapping[nonOverlapping.length - 1];
      if (last && r.start < last.end) {
        last.end = Math.max(last.end, r.end);
        last.issues.push(r.issue);
      } else {
        nonOverlapping.push({ start: r.start, end: r.end, issues: [r.issue] });
      }
    }

    const nodes: ReactNode[] = [];
    let cursor = 0;
    nonOverlapping.forEach((seg, idx) => {
      if (seg.start > cursor) {
        nodes.push(
          <span key={`plain_${idx}`}>{text.slice(cursor, seg.start)}</span>
        );
      }
      const primaryIssue = seg.issues[0];
      const isBubbleOpen = seg.issues.some((i) => i.id === activeBubbleIssueId);
      const isFocused = seg.issues.some((i) => i.id === focusedAuditIssueId);
      const isCritical = seg.issues.some((i) => i.severity === 'critical');

      nodes.push(
        <span
          key={`hl_${primaryIssue.id}_${idx}`}
          data-audit-issue-id={primaryIssue.id}
          onMouseEnter={() => openBubble(primaryIssue.id)}
          onMouseLeave={scheduleHideBubble}
          onClick={(e) => {
            e.stopPropagation();
            openBubble(primaryIssue.id);
          }}
          className={`relative inline rounded px-0.5 cursor-pointer transition-colors ${
            isCritical
              ? 'bg-rose-200/80 hover:bg-rose-300/85 text-rose-950 underline decoration-wavy decoration-rose-600 underline-offset-2'
              : 'bg-amber-200/80 hover:bg-amber-300/85 text-amber-950 underline decoration-wavy decoration-amber-600 underline-offset-2'
          } ${isFocused ? 'ring-2 ring-rose-500 ring-offset-1' : ''}`}
        >
          {text.slice(seg.start, seg.end)}

          {/* Floating Chat Bubble Tooltip on Hover / Click */}
          {isBubbleOpen && (
            <span
              role="tooltip"
              onMouseEnter={() => openBubble(primaryIssue.id)}
              onMouseLeave={scheduleHideBubble}
              onClick={(e) => e.stopPropagation()}
              style={{
                fontFamily: 'system-ui, -apple-system, sans-serif',
                textIndent: 0,
                textAlign: 'left',
                lineHeight: 1.4,
              }}
              className="popover-enter absolute left-0 bottom-full mb-2.5 z-40 w-[320px] sm:w-[370px] max-w-[85vw] rounded-2xl bg-white border border-rose-200 shadow-xl p-3 text-slate-800 block select-text"
            >
              <span className="flex items-center justify-between gap-2 mb-1.5">
                <span className="inline-flex items-center gap-1.5 text-[10.5px] font-bold uppercase tracking-wider text-rose-700">
                  <AlertCircle className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                  <span>
                    {seg.issues.length > 1
                      ? `${seg.issues.length} lỗi tại câu này`
                      : isCritical
                      ? 'Lỗi nghiêm trọng'
                      : 'Cảnh báo học thuật'}
                  </span>
                </span>
                <button
                  type="button"
                  onClick={() => setActiveBubbleIssueId(null)}
                  className="text-[11px] text-zinc-400 hover:text-zinc-700 font-bold px-1"
                >
                  ✕
                </button>
              </span>

              <span className="block space-y-2 max-h-44 overflow-y-auto pr-0.5">
                {seg.issues.map((iss) => (
                  <span key={iss.id} className="block space-y-0.5">
                    <span className="block text-xs font-bold text-slate-900">
                      {iss.title}
                    </span>
                    <span className="block text-[11px] text-slate-600 break-words">
                      {iss.detail}
                    </span>
                    {iss.fixHint && (
                      <span className="block text-[10.5px] text-[#12489B] font-medium">
                        Gợi ý: {iss.fixHint}
                      </span>
                    )}
                  </span>
                ))}
              </span>

              <span className="mt-2.5 pt-2 border-t border-zinc-100 flex items-center justify-end gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setActiveBubbleIssueId(null);
                    setEditingSectionId(sec.id);
                    onSelectSection(sec.id);
                  }}
                  className="btn-press inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-zinc-100 hover:bg-zinc-200 text-slate-700 text-[11px] font-semibold"
                >
                  <PencilLine className="w-3 h-3" />
                  <span>Sửa tay</span>
                </button>

                {primaryIssue.autoFixable && onFixSingleIssue && (
                  <button
                    type="button"
                    disabled={qaBanner?.isFixing}
                    onClick={() => {
                      setActiveBubbleIssueId(null);
                      onFixSingleIssue(primaryIssue);
                    }}
                    className="btn-press inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#12489B] hover:bg-[#0D387A] text-white text-[11px] font-bold shadow-2xs disabled:opacity-50"
                  >
                    <Wrench className="w-3 h-3" />
                    <span>Sửa lỗi này</span>
                  </button>
                )}
              </span>

              {/* Little speech-bubble arrow */}
              <span className="absolute left-5 top-full w-3 h-3 bg-white border-r border-b border-rose-200 rotate-45 -mt-1.5 block" />
            </span>
          )}
        </span>
      );
      cursor = seg.end;
    });
    if (cursor < text.length) {
      nodes.push(<span key="plain_tail">{text.slice(cursor)}</span>);
    }
    return nodes;
  };

  /**
   * Renders QA Audit inline highlights while preserving in-place Word Grid tables
   * so raw Markdown `| ... | --- |` syntax never appears even in audit review mode.
   */
  const renderHighlightedSectionContent = (
    sec: WriterOutlineSection,
    secIssues: PaperAuditIssue[]
  ): ReactNode => {
    if (!hasMarkdownTableBlocks(sec.content)) {
      return buildHighlightedContentNodes(sec, secIssues);
    }
    const blocks = parseSectionContentBlocks(sec.content);
    const proseIndices = blocks
      .map((b, idx) => (b.kind === 'prose' ? idx : -1))
      .filter((idx) => idx >= 0);
    const firstProseIdx = proseIndices[0] ?? -1;
    const lastProseIdx = proseIndices[proseIndices.length - 1] ?? -1;

    const issuesByBlock = new Map<number, PaperAuditIssue[]>();
    const assignIssue = (bIdx: number, issue: PaperAuditIssue) => {
      if (bIdx < 0) return;
      const list = issuesByBlock.get(bIdx) || [];
      list.push(issue);
      issuesByBlock.set(bIdx, list);
    };

    for (const issue of secIssues) {
      const candidates: string[] = [];
      if (issue.matchSnippet?.trim()) candidates.push(issue.matchSnippet.trim());
      if (issue.badDoi?.trim()) candidates.push(issue.badDoi.trim());
      const quotedInDetail = issue.detail.match(/"([^"]{8,120})"/);
      if (quotedInDetail?.[1]) {
        candidates.push(quotedInDetail[1].replace(/^\.\.\.|\.\.\.$/g, '').trim());
      }

      let matchedBlockIdx = -1;
      for (const pIdx of proseIndices) {
        const block = blocks[pIdx];
        if (block.kind !== 'prose') continue;
        const lower = block.text.toLowerCase();
        if (
          candidates.some((cand) => {
            if (!cand || cand.length < 4) return false;
            return (
              lower.includes(cand.toLowerCase()) ||
              (cand.length > 42 && lower.includes(cand.slice(0, 42).toLowerCase()))
            );
          })
        ) {
          matchedBlockIdx = pIdx;
          break;
        }
      }

      if (matchedBlockIdx >= 0) {
        assignIssue(matchedBlockIdx, issue);
      } else {
        assignIssue(
          issue.category === 'completeness' ? lastProseIdx : firstProseIdx,
          issue
        );
      }
    }

    return (
      <div className="space-y-3">
        {blocks.map((block, bIdx) => {
          if (block.kind === 'table') {
            return (
              <StaticWordGridTable
                key={`hl_tbl_${bIdx}`}
                headers={block.headers}
                rows={block.rows}
                fontFamily={format.fontFamily}
                fontSizePt={format.fontSizePt}
                zoomPercent={zoomPercent}
              />
            );
          }
          const isCaption =
            bIdx + 1 < blocks.length &&
            blocks[bIdx + 1].kind === 'table' &&
            block.text.split(/\r?\n/).filter((l) => l.trim()).length === 1 &&
            /^(?:Table|Bảng)\b/i.test(block.text.trim());
          const blockIssues = issuesByBlock.get(bIdx) || [];
          return (
            <div
              key={`hl_prose_${bIdx}`}
              className="whitespace-pre-wrap break-words"
              style={{
                textAlign: isCaption ? 'left' : format.textAlign,
                textIndent:
                  format.firstLineIndent && !isCaption ? '0.5in' : '0',
              }}
            >
              {blockIssues.length > 0
                ? buildHighlightedContentNodes(
                    { ...sec, content: block.text },
                    blockIssues
                  )
                : block.text}
            </div>
          );
        })}
      </div>
    );
  };
  const hasCoverPage = Boolean(format.coverPage?.enabled);
  const includeToc = format.includeTableOfContents ?? true;
  const tocHeadingTitle =
    session.writingLanguage === 'Vietnamese' ? 'MỤC LỤC' : 'TABLE OF CONTENTS';
  const tocPageNumber = hasCoverPage ? 2 : 1;
  const bodyStartPage = 1 + (hasCoverPage ? 1 : 0) + (includeToc ? 1 : 0);

  const tocEntries = useMemo<TocPreviewEntry[]>(() => {
    if (!includeToc) return [];
    const entries: TocPreviewEntry[] = [];
    let cumulativeWords = 0;
    const wordsPerPage = format.lineSpacing >= 2.0 ? 275 : 380;
    const decimalStatRe =
      /^\d+\.\d+(?:\.\d+)*\s+(?:percent(?:age)?|points?|million|billion|trillion|thousand|hundred|times|fold|level|levels|years?|months?|weeks?|days?|hours?|minutes?|seconds?|kg|mg|km|cm|mm|usd|eur|gbp|vnd|triệu|tỷ|nghìn|ngàn|phần\s+trăm|lần|năm|tháng|tuần|ngày|giờ|phút|giây|điểm|mức|per\s+cent|out\s+of|of\s+(?:the|all|total)|more|less|higher|lower|greater|fewer|respondents?|participants?|students?|firms?|companies|cases?|samples?|observations?|units?|items?|dollars?|euros?)\b/i;

    for (let sIdx = 0; sIdx < session.outline.length; sIdx++) {
      const sec = session.outline[sIdx];
      const isRefSec = isReferencesSectionTitle(sec.title);
      // APA 7 References starts on a fresh page
      if (
        isRefSec &&
        format.preset === 'APA7' &&
        sIdx > 0 &&
        cumulativeWords % wordsPerPage > 0
      ) {
        cumulativeWords =
          (Math.floor(cumulativeWords / wordsPerPage) + 1) * wordsPerPage;
      }

      const currentPage =
        bodyStartPage + Math.floor(cumulativeWords / wordsPerPage);
      if (sec.title.trim()) {
        entries.push({
          key: `sec_${sec.id}`,
          sectionId: sec.id,
          title: sec.title.trim(),
          level: sec.headingLevel || 'h1',
          pageNumber: currentPage,
        });
      }

      if (sec.content.trim()) {
        const lines = sec.content.split(/\r?\n/);
        for (let idx = 0; idx < lines.length; idx++) {
          const trimmed = lines[idx].trim();
          if (!trimmed) continue;
          const pageAtLine =
            bodyStartPage + Math.floor(cumulativeWords / wordsPerPage);
          const cleanLine = trimmed
            .replace(/^[ \t]*#{1,6}[ \t]*/, '')
            .replace(/\*\*(.+?)\*\*/g, '$1')
            .trim();
          const isImplicitHeading =
            !isRefSec &&
            !trimmed.startsWith('|') &&
            cleanLine.length <= 110 &&
            countWords(cleanLine) <= 14 &&
            !/[.,;?!]["'”’)\]]*$/.test(cleanLine) &&
            !decimalStatRe.test(cleanLine);

          const isExplicitH3 =
            /^#{3,6}[ \t]+/.test(trimmed) ||
            (isImplicitHeading &&
              /^\d+\.\d+\.\d+(?:\.\d+)*\s+[A-Za-zÀ-ỹ0-9]/.test(cleanLine));
          const isExplicitH2 =
            /^##[ \t]+/.test(trimmed) ||
            (isImplicitHeading &&
              /^\d+\.\d+\s+[A-Za-zÀ-ỹ0-9]/.test(cleanLine));
          const isExplicitH1 = /^#[ \t]+/.test(trimmed);

          if (isExplicitH3) {
            entries.push({
              key: `sub_${sec.id}_${idx}`,
              sectionId: sec.id,
              title: cleanLine,
              level: 'h3',
              pageNumber: pageAtLine,
            });
          } else if (isExplicitH2) {
            entries.push({
              key: `sub_${sec.id}_${idx}`,
              sectionId: sec.id,
              title: cleanLine,
              level: 'h2',
              pageNumber: pageAtLine,
            });
          } else if (isExplicitH1) {
            entries.push({
              key: `sub_${sec.id}_${idx}`,
              sectionId: sec.id,
              title: cleanLine,
              level: 'h1',
              pageNumber: pageAtLine,
            });
          }
          // Pipe table rows consume slightly more vertical space per word than plain prose
          cumulativeWords += trimmed.startsWith('|')
            ? Math.max(12, countWords(trimmed))
            : countWords(trimmed);
        }
      } else {
        cumulativeWords += sec.targetWords || 250;
      }
    }
    return entries;
  }, [
    includeToc,
    bodyStartPage,
    session.outline,
    format.lineSpacing,
    format.preset,
  ]);

  const jumpToSectionFromToc = (sectionId: string) => {
    onSelectSection(sectionId);
    window.requestAnimationFrame(() => {
      const secEl = document.querySelector<HTMLElement>(
        `[data-writer-section-id="${sectionId}"]`
      );
      secEl?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  };

  const paperWidthPx = Math.round((794 * zoomPercent) / 100);
  const paperMinHeightPx = Math.round((1123 * zoomPercent) / 100);
  const scaledPaperPaddingPx = Math.round((pagePaddingPx * zoomPercent) / 100);
  const scaledBodyFontPt = Number(
    ((format.fontSizePt * zoomPercent) / 100).toFixed(2)
  );

  return (
    <div
      className={`${
        containerClassName ||
        (focusPaperMode ? 'lg:col-span-12' : 'lg:col-span-8')
      } bg-[#F0F2F5] border border-zinc-200/80 rounded-2xl p-4 sm:p-6 overflow-x-auto`}
    >
        {/* ───── Paper Top Info Strip ───── */}
      <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onToggleFocusPaperMode}
            className="btn-press px-2.5 py-1.5 text-[11px] font-semibold bg-white border border-zinc-200 rounded-xl text-slate-700 hover:bg-zinc-50 inline-flex items-center gap-1.5 shadow-sm"
            title={focusPaperMode ? 'Hiện lại cột trái' : 'Tập trung A4'}
          >
            {focusPaperMode ? (
              <>
                <Minimize2 className="w-3.5 h-3.5 text-[#12489B]" />
                <span>Hiện cột trái</span>
              </>
            ) : (
              <>
                <Maximize2 className="w-3.5 h-3.5 text-[#12489B]" />
                <span>Focus A4</span>
              </>
            )}
          </button>

          <span className="hidden sm:inline-block px-2.5 py-1 rounded-xl bg-white border border-zinc-200 font-mono text-[10.5px] text-zinc-500 shadow-sm">
            {format.fontFamily} · {format.fontSizePt}pt · {format.lineSpacing}× · {format.marginInch}"
          </span>

          {onUpdateContextImages && session.outline.length > 0 && (
            <button
              type="button"
              onClick={() => {
                const targetId =
                  currentSectionId || session.outline[0]?.id || null;
                if (!targetId) return;
                setImagePickerSectionId((prev) =>
                  prev === targetId ? null : targetId
                );
                onSelectSection(targetId);
                window.requestAnimationFrame(() => {
                  const secEl = document.querySelector<HTMLElement>(
                    `[data-writer-section-id="${targetId}"]`
                  );
                  secEl?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                });
              }}
              className="btn-press px-2.5 py-1.5 text-[11px] font-semibold bg-blue-50 border border-blue-200/80 rounded-xl text-[#12489B] hover:bg-blue-100 inline-flex items-center gap-1.5 shadow-sm"
              title="Chèn ảnh vào mục đang chọn"
            >
              <ImagePlus className="w-3.5 h-3.5" />
              <span>Ảnh</span>
              {(session.contextImages?.length || 0) > 0 && (
                <span className="px-1.5 py-px rounded-full bg-[#12489B] text-white font-mono text-[9px] font-bold">
                  {session.contextImages?.length}
                </span>
              )}
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {onChangeTypingSpeed && (
            <select
              value={typingSpeed}
              onChange={(e) =>
                onChangeTypingSpeed(e.target.value as TypingSpeedPreset)
              }
              aria-label="Hiệu ứng chạy chữ khi AI viết bài"
              title="Chọn nhịp chạy chữ như người đánh máy khi AI viết từng mục"
              className="px-2.5 py-1.5 text-[11px] font-semibold bg-white border border-blue-200 rounded-xl text-[#0B2559] shadow-sm focus:outline-none focus:border-[#12489B]"
            >
              {TYPING_SPEED_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  Chạy chữ: {opt.shortLabel}
                </option>
              ))}
            </select>
          )}

          <div className="inline-flex rounded-xl bg-white border border-zinc-200 p-0.5 shadow-sm">
          <button
            type="button"
            onClick={() => onUpdateViewMode('sections')}
            className={`btn-press px-3 py-1.5 text-[11px] font-semibold rounded-lg ${
              session.viewMode === 'sections'
                ? 'bg-[#12489B] text-white'
                : 'text-zinc-500 hover:text-slate-900'
            }`}
          >
            Sections
          </button>
          <button
            type="button"
            onClick={() => onUpdateViewMode('full_paper')}
            className={`btn-press px-3 py-1.5 text-[11px] font-semibold rounded-lg ${
              session.viewMode === 'full_paper'
                ? 'bg-[#12489B] text-white'
                : 'text-zinc-500 hover:text-slate-900'
            }`}
          >
            Full A4
          </button>
        </div>
        </div>
      </div>

      {/* Live QA Score & Sequential Auto-Fix Walkthrough Banner */}
      {qaBanner && (
        <div
          className={`sticky top-[62px] z-30 mb-4 px-3.5 py-2.5 rounded-xl border shadow-sm backdrop-blur-md flex flex-wrap items-center justify-between gap-2.5 transition-colors ${
            qaBanner.isFixing
              ? 'bg-blue-50/95 border-blue-300 text-[#0B2559]'
              : qaBanner.remainingErrorCount > 0
              ? 'bg-rose-50/95 border-rose-300 text-rose-900'
              : 'bg-emerald-50/95 border-emerald-300 text-emerald-900'
          }`}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <span
              className={`px-2 py-1 rounded-lg font-mono text-xs font-black tabular-nums shrink-0 ${
                qaBanner.remainingErrorCount === 0
                  ? 'bg-emerald-600 text-white'
                  : qaBanner.score < 70
                  ? 'bg-rose-600 text-white'
                  : 'bg-amber-600 text-white'
              }`}
            >
              Điểm QA: {qaBanner.score}/100
            </span>

            <div className="min-w-0">
              <div className="text-xs font-bold flex items-center gap-1.5 truncate">
                {qaBanner.isFixing ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-[#12489B] shrink-0" />
                    <span className="truncate">
                      Đang sửa tuần tự ({qaBanner.currentStepIndex}/
                      {qaBanner.batchTotal}):{' '}
                      {qaBanner.currentStepTitle || 'Đang xử lý...'}
                    </span>
                  </>
                ) : qaBanner.remainingErrorCount > 0 ? (
                  <>
                    <ShieldAlert className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                    <span>
                      Đang còn {qaBanner.remainingErrorCount} lỗi cần sửa (mục
                      tô đỏ bên dưới)
                    </span>
                  </>
                ) : (
                  <>
                    <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                    <span>
                      Đã sửa sạch lỗi · Các mục tô xanh đã hoàn tất chuẩn học
                      thuật!
                    </span>
                  </>
                )}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {!qaBanner.isFixing &&
              qaBanner.autoFixableCount > 0 &&
              qaBanner.onFixNextBatch && (
                <button
                  type="button"
                  onClick={qaBanner.onFixNextBatch}
                  className="btn-press inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#12489B] hover:bg-[#0D387A] text-white text-xs font-bold shadow-2xs"
                >
                  <Wrench className="w-3.5 h-3.5" />
                  <span>
                    {qaBanner.autoFixableCount > 5
                      ? `Sửa tiếp 5 lỗi (${qaBanner.autoFixableCount} lỗi còn lại)`
                      : `Tự động sửa ${qaBanner.autoFixableCount} lỗi còn lại`}
                  </span>
                </button>
              )}
            <button
              type="button"
              onClick={qaBanner.onOpenAuditModal}
              className="btn-press px-2.5 py-1.5 rounded-lg bg-white/90 border border-zinc-200 hover:bg-white text-xs font-semibold text-slate-700"
            >
              Xem báo cáo QA
            </button>
          </div>
        </div>
      )}

      {/* Physical Multi-Page Word Print Layout Stack */}
      <div className="space-y-6">
        {/* ───── PAGE 1 (Optional): Standalone Cover Page A4 Sheet ───── */}
        {format.coverPage?.enabled && (
          <div className="mx-auto" style={{ width: `${paperWidthPx}px` }}>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5 px-1 select-none font-sans text-[11px]">
              <span className="inline-flex items-center gap-1.5 text-slate-600 font-semibold">
                <BookMarked className="w-3.5 h-3.5 text-amber-600" />
                <span>
                  Trang 1 · Trang bìa (
                  {COVER_PAGE_TEMPLATES.find(
                    (t) => t.id === format.coverPage?.templateId
                  )?.name || 'Chuẩn luận văn'}
                  )
                </span>
              </span>
              <div className="inline-flex items-center gap-3">
                {onOpenCoverPage && (
                  <button
                    type="button"
                    onClick={onOpenCoverPage}
                    className="font-semibold text-[#12489B] hover:underline"
                  >
                    Đổi mẫu / Chỉnh trang bìa
                  </button>
                )}
                <button
                  type="button"
                  onClick={() =>
                    onUpdateFormat({
                      coverPage: {
                        ...format.coverPage!,
                        enabled: false,
                      },
                    })
                  }
                  className="font-medium text-zinc-500 hover:text-slate-800"
                >
                  Ẩn trang bìa
                </button>
              </div>
            </div>

            <div
              data-writer-sheet="cover"
              className="bg-white shadow-[0_4px_24px_rgba(15,23,42,0.08)] border border-zinc-200/90 rounded-sm flex flex-col justify-center"
              style={{
                width: `${paperWidthPx}px`,
                minHeight: `${paperMinHeightPx}px`,
                padding: `${scaledPaperPaddingPx}px`,
              }}
            >
              <CoverPageSheetPreview
                cover={format.coverPage}
                topic={session.topic}
                subject={session.subject}
                targetWordCount={session.targetWordCount}
                writingLanguage={session.writingLanguage}
                fontFamily={format.fontFamily}
              />
            </div>
          </div>
        )}

        {/* ───── DEDICATED STANDALONE A4 PAGE: Table of Contents (Mục lục trang riêng chuẩn Word) ───── */}
        {includeToc && tocEntries.length > 0 && (
          <div className="mx-auto" style={{ width: `${paperWidthPx}px` }}>
            {/* Discreet page control bar OUTSIDE the printable A4 sheet */}
            <div className="flex items-center justify-between gap-2 mb-1.5 px-1 select-none font-sans text-[11px]">
              <span className="inline-flex items-center gap-1.5 text-slate-600 font-semibold">
                <ListTree className="w-3.5 h-3.5 text-[#12489B]" />
                <span>
                  Trang {tocPageNumber} · Mục lục tự động (Trang riêng chuẩn Word · Bấm vào mục để đi tới)
                </span>
              </span>
              <button
                type="button"
                onClick={() => onUpdateFormat({ includeTableOfContents: false })}
                className="font-medium text-zinc-500 hover:text-slate-800"
              >
                Ẩn mục lục
              </button>
            </div>

            <div
              data-writer-sheet="toc"
              className="bg-white shadow-[0_4px_24px_rgba(15,23,42,0.08)] border border-zinc-200/90 rounded-sm flex flex-col justify-between select-none"
              style={{
                width: `${paperWidthPx}px`,
                minHeight: `${paperMinHeightPx}px`,
                padding: `${scaledPaperPaddingPx}px`,
                fontFamily: `"${format.fontFamily}", serif`,
                fontSize: `${scaledBodyFontPt}pt`,
              }}
            >
              <div>
                {/* Subtle Running Header matching Word document header when set */}
                {format.runningHeader.trim() && (
                  <div
                    className="text-neutral-500 uppercase tracking-wider pb-3 mb-7 border-b border-neutral-100"
                    style={{
                      fontFamily: `"${format.fontFamily}", serif`,
                      fontSize: `${Number(((10 * zoomPercent) / 100).toFixed(2))}pt`,
                    }}
                  >
                    {format.runningHeader}
                  </div>
                )}

                {/* Authentic Centered Word TOC Heading */}
                <h2
                  className="text-center font-bold text-black tracking-wide uppercase"
                  style={{
                    fontFamily: `"${format.fontFamily}", serif`,
                    fontSize: `${Number(
                      (((format.fontSizePt + 2) * zoomPercent) / 100).toFixed(2)
                    )}pt`,
                    marginTop: format.runningHeader.trim() ? '0' : '4px',
                    marginBottom: `${Math.round((28 * zoomPercent) / 100)}px`,
                    lineHeight: 1.35,
                  }}
                >
                  {tocHeadingTitle}
                </h2>

                {/* Clean Hierarchical Word TOC Entries with True Baseline Dot Leaders & Matching Font Page Numbers */}
                <nav
                  aria-label={tocHeadingTitle}
                  className="w-full"
                  data-word-toc-list="true"
                >
                  {tocEntries.map((item, idx) => {
                    const isH1 = item.level === 'h1';
                    const isH2 = item.level === 'h2';
                    const isH3 = item.level === 'h3';
                    const indentPx = Math.round(
                      ((isH3 ? 48 : isH2 ? 24 : 0) * zoomPercent) / 100
                    );
                    const topGapPx =
                      idx === 0
                        ? 0
                        : Math.round(
                            ((isH1 ? 11 : isH2 ? 5 : 4) * zoomPercent) / 100
                          );
                    const entryFontPt = Number(
                      (
                        ((isH3
                          ? Math.max(10.5, format.fontSizePt - 0.5)
                          : format.fontSizePt) *
                          zoomPercent) /
                        100
                      ).toFixed(2)
                    );

                    return (
                      <button
                        key={item.key}
                        type="button"
                        onClick={() => jumpToSectionFromToc(item.sectionId)}
                        className="w-full flex items-end gap-2 text-left text-black hover:text-[#12489B] group transition-colors cursor-pointer"
                        style={{
                          paddingLeft: `${indentPx}px`,
                          marginTop: `${topGapPx}px`,
                          fontFamily: `"${format.fontFamily}", serif`,
                          fontSize: `${entryFontPt}pt`,
                          lineHeight: 1.45,
                        }}
                      >
                        <span
                          className={`max-w-[86%] group-hover:underline ${
                            isH1
                              ? 'font-bold text-black'
                              : isH3
                              ? 'font-normal italic text-neutral-800'
                              : 'font-normal text-neutral-950'
                          }`}
                        >
                          {item.title}
                        </span>
                        <span
                          aria-hidden="true"
                          className="flex-1 min-w-[20px] mb-[0.32em] text-neutral-600"
                          style={{
                            backgroundImage:
                              'radial-gradient(circle, currentColor 0.8px, transparent 0.95px)',
                            backgroundPosition: 'bottom',
                            backgroundSize: '5.5px 2px',
                            backgroundRepeat: 'repeat-x',
                            height: '2px',
                          }}
                        />
                        <span
                          className="shrink-0 font-normal text-black text-right tabular-nums pl-0.5"
                          style={{
                            fontFamily: `"${format.fontFamily}", serif`,
                          }}
                        >
                          {item.pageNumber}
                        </span>
                      </button>
                    );
                  })}
                </nav>
              </div>

              {/* Word-style Centered Page Footer on the dedicated TOC sheet */}
              {format.includePageNumbers && (
                <div
                  className="pt-8 text-center text-neutral-500"
                  style={{
                    fontFamily: `"${format.fontFamily}", serif`,
                    fontSize: `${Number(((10.5 * zoomPercent) / 100).toFixed(2))}pt`,
                  }}
                >
                  {tocPageNumber}
                </div>
              )}
            </div>
          </div>
        )}

        {/* ───── BODY CONTENT A4 SHEET (Always begins on a fresh page after Cover & TOC) ───── */}
        <div className="mx-auto" style={{ width: `${paperWidthPx}px` }}>
          {(hasCoverPage || (includeToc && tocEntries.length > 0)) && (
            <div className="flex items-center justify-between gap-2 mb-1.5 px-1 select-none font-sans text-[11px] text-slate-500">
              <span className="font-semibold">
                Trang {bodyStartPage}+ · Nội dung chính của bài viết
              </span>
              {!includeToc && (
                <button
                  type="button"
                  onClick={() => onUpdateFormat({ includeTableOfContents: true })}
                  className="font-semibold text-[#12489B] hover:underline"
                >
                  + Hiện mục lục (Trang riêng)
                </button>
              )}
            </div>
          )}

          <div
            data-writer-sheet="body"
            className="bg-white shadow-[0_4px_24px_rgba(15,23,42,0.08)] border border-zinc-200/90 rounded-sm"
            style={{
              width: `${paperWidthPx}px`,
              minHeight: `${paperMinHeightPx}px`,
              padding: `${scaledPaperPaddingPx}px`,
              fontFamily: `"${format.fontFamily}", serif`,
              fontSize: `${scaledBodyFontPt}pt`,
              lineHeight: format.lineSpacing,
              textAlign: format.textAlign,
            }}
          >
            {/* Running Header & Accurate Starting Page Number */}
            <div className="flex items-center justify-between text-[10pt] text-zinc-400 pb-4 mb-6 border-b border-zinc-100 select-none">
              <input
                type="text"
                value={format.runningHeader}
                onChange={(e) => onUpdateFormat({ runningHeader: e.target.value })}
                placeholder="TIÊU ĐỀ ĐẦU TRANG (RUNNING HEAD)..."
                className="bg-transparent border-none focus:outline-none text-zinc-500 uppercase tracking-wider flex-1 mr-4 min-w-0"
                style={{ fontFamily: `"${format.fontFamily}", serif` }}
              />
              {format.includePageNumbers && (
                <span
                  className="shrink-0 text-zinc-500"
                  style={{ fontFamily: `"${format.fontFamily}", serif` }}
                >
                  Page {bodyStartPage}
                </span>
              )}
            </div>

            {/* Paper Sections */}
        <div className="space-y-5">
          {session.outline.map((sec) => {
            const isCurrent = currentSectionId === sec.id;
            const headingFontSizePt =
              sec.headingLevel === 'h1'
                ? format.fontSizePt + 2
                : sec.headingLevel === 'h2'
                ? format.fontSizePt + 1
                : format.fontSizePt;

            const lineCount = Math.max(
              5,
              sec.content.split('\n').length +
                Math.ceil(sec.content.length / 85)
            );

            const auditVisual = sectionAuditStates?.[sec.id];
            const secAuditIssues = auditIssues.filter((iss) => {
              if (iss.sectionId === sec.id) return true;
              if (
                isReferencesSectionTitle(sec.title) &&
                (iss.category === 'doi_and_sources' ||
                  iss.category === 'citation_sync')
              ) {
                return true;
              }
              return false;
            });
            const typingAnim = sectionTypingAnims?.[sec.id];
            const isLiveTyping =
              Boolean(typingAnim) &&
              typingSpeed !== 'instant' &&
              editingSectionId !== sec.id &&
              Boolean(sec.content.trim());
            const isWaitingFirstToken =
              sec.status === 'generating' &&
              !sec.content.trim() &&
              editingSectionId !== sec.id;
            const showInlineHighlightMode =
              !isLiveTyping &&
              secAuditIssues.length > 0 &&
              Boolean(sec.content.trim()) &&
              editingSectionId !== sec.id;
            const sectionHighlightClass =
              auditVisual?.status === 'fixing'
                ? 'ring-2 ring-[#12489B] bg-blue-50/75 p-3 -mx-3 shadow-sm'
                : auditVisual?.status === 'error'
                ? 'ring-2 ring-rose-500/80 bg-rose-50/70 p-3 -mx-3'
                : auditVisual?.status === 'fixed'
                ? 'ring-2 ring-emerald-500/80 bg-emerald-50/65 p-3 -mx-3'
                : isLiveTyping || isWaitingFirstToken
                ? 'ring-1 ring-[#12489B]/40 bg-blue-50/20 p-3 -mx-3'
                : session.viewMode === 'sections'
                ? isCurrent
                  ? 'ring-1 ring-[#12489B]/35 bg-blue-50/15 p-3 -mx-3'
                  : 'hover:bg-zinc-50/80 p-3 -mx-3'
                : 'py-1';

            return (
              <div
                key={sec.id}
                data-writer-section-id={sec.id}
                onClick={() => onSelectSection(sec.id)}
                className={`rounded-lg transition-[box-shadow,background-color,border-color] duration-300 ${sectionHighlightClass}`}
              >
                {/* Live Audit Highlight Status Pill (Red Warning / Fixing / Green Fixed) */}
                {auditVisual && (
                  <div
                    className={`mb-2 px-2.5 py-1.5 rounded-lg text-[11px] font-sans font-semibold flex items-center justify-between gap-2 ${
                      auditVisual.status === 'fixing'
                        ? 'bg-blue-100/90 text-[#0B2559] border border-blue-300'
                        : auditVisual.status === 'error'
                        ? 'bg-rose-100/90 text-rose-800 border border-rose-300'
                        : 'bg-emerald-100/90 text-emerald-800 border border-emerald-300'
                    }`}
                  >
                    <span className="inline-flex items-center gap-1.5 min-w-0">
                      {auditVisual.status === 'fixing' ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-[#12489B] shrink-0" />
                      ) : auditVisual.status === 'error' ? (
                        <AlertCircle className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                      ) : (
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                      )}
                      <span className="truncate">
                        {auditVisual.status === 'fixing'
                          ? `Đang tự động sửa lỗi mục này... ${
                              auditVisual.label ? `(${auditVisual.label})` : ''
                            }`
                          : auditVisual.status === 'error'
                          ? `Cảnh báo lỗi (${auditVisual.issueCount} lỗi) · Chờ sửa${
                              auditVisual.label ? ` — ${auditVisual.label}` : ''
                            }`
                          : `Đã chỉnh sửa xong ✓${
                              auditVisual.label ? ` — ${auditVisual.label}` : ''
                            }`}
                      </span>
                    </span>
                    {secAuditIssues.length > 0 && sec.content.trim() && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setEditingSectionId((prev) =>
                            prev === sec.id ? null : sec.id
                          );
                        }}
                        className="btn-press shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white/90 border border-rose-200 hover:border-[#12489B] text-[10.5px] font-semibold text-slate-700 hover:text-[#12489B]"
                      >
                        <PencilLine className="w-3 h-3" />
                        <span>
                          {editingSectionId === sec.id
                            ? 'Xem câu tô đỏ'
                            : 'Sửa tay'}
                        </span>
                      </button>
                    )}
                  </div>
                )}
                {/* Section Heading */}
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <input
                    type="text"
                    value={sec.title}
                    onChange={(e) =>
                      onUpdateSection(sec.id, { title: e.target.value })
                    }
                    className={`w-full font-bold text-slate-900 bg-transparent focus:outline-none ${
                      sec.headingLevel === 'h1' && format.preset === 'APA7'
                        ? 'text-center'
                        : 'text-left'
                    } ${sec.headingLevel === 'h3' ? 'italic' : ''}`}
                    style={{
                      fontFamily: `"${format.fontFamily}", serif`,
                      fontSize: `${Math.round(
                        (headingFontSizePt * zoomPercent) / 100
                      )}pt`,
                    }}
                  />

                  <div className="flex items-center gap-1.5 shrink-0 select-none">
                    {onUpdateContextImages && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onSelectSection(sec.id);
                          setImagePickerSectionId((prev) =>
                            prev === sec.id ? null : sec.id
                          );
                        }}
                        className={`btn-press inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-sans text-[11px] font-semibold border transition-colors ${
                          imagePickerSectionId === sec.id
                            ? 'bg-[#12489B] text-white border-[#12489B]'
                            : 'bg-white/90 text-[#12489B] border-blue-200/80 hover:bg-blue-50'
                        }`}
                        title="Chèn ảnh thủ công vào mục này (tải ảnh, dán Ctrl+V hoặc chọn ảnh có sẵn)"
                      >
                        <ImagePlus className="w-3 h-3" />
                        <span>Chèn ảnh</span>
                      </button>
                    )}

                    {session.viewMode === 'sections' && (() => {
                      const effWords = countSectionEffectiveWords(sec.content);
                      const isRefOrUnbounded =
                        isReferencesSectionTitle(sec.title) || sec.targetWords === 0;
                      const tol = getSectionWordTolerance(sec.targetWords);
                      const inRange =
                        !isRefOrUnbounded &&
                        effWords > 0 &&
                        Math.abs(effWords - sec.targetWords) <= tol;
                      const outOfRange =
                        !isRefOrUnbounded &&
                        effWords > 0 &&
                        Math.abs(effWords - sec.targetWords) > tol;
                      return (
                        <span
                          className={`text-[11px] font-sans font-mono tabular-nums ${
                            inRange
                              ? 'text-emerald-600 font-semibold'
                              : outOfRange
                              ? 'text-amber-600 font-semibold'
                              : 'text-zinc-400'
                          }`}
                          title={
                            isRefOrUnbounded
                              ? 'Mục Tài liệu tham khảo không giới hạn số từ'
                              : `Chuẩn số từ mục này: ${sec.targetWords} ±${tol} từ`
                          }
                        >
                          {isRefOrUnbounded
                            ? `${effWords}w · Không giới hạn`
                            : `${effWords}/${sec.targetWords}w`}
                        </span>
                      );
                    })()}
                  </div>
                </div>

                {/* Inline Manual Image Inserter Drawer for this section */}
                {imagePickerSectionId === sec.id && onUpdateContextImages && (
                  <div
                    onClick={(e) => e.stopPropagation()}
                    onPaste={(e) => {
                      const items = Array.from(e.clipboardData?.items || []);
                      const pastedImages = items
                        .filter((it) => it.type.startsWith('image/'))
                        .map((it) => it.getAsFile())
                        .filter((f): f is File => Boolean(f));
                      if (pastedImages.length > 0) {
                        e.preventDefault();
                        void handleManualImageFiles(sec, pastedImages);
                      }
                    }}
                    className="mb-3 p-3.5 rounded-xl bg-[#F4F7FB] border border-blue-200/90 font-sans text-left space-y-3 shadow-2xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 text-xs font-bold text-[#0B2559]">
                        <ImagePlus className="w-4 h-4 text-[#12489B]" />
                        <span>Chèn ảnh thủ công vào mục &ldquo;{sec.title}&rdquo;</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setImagePickerSectionId(null)}
                        className="p-1 rounded-lg text-zinc-400 hover:text-slate-700 hover:bg-white"
                        title="Đóng khung chèn ảnh"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    {/* Upload new image / Paste Ctrl+V */}
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="text"
                        value={manualCaptionDraft}
                        onChange={(e) => setManualCaptionDraft(e.target.value)}
                        placeholder="Chú thích ảnh (VD: Biểu đồ kết quả hồi quy OLS) — tùy chọn..."
                        className="flex-1 min-w-[200px] px-2.5 py-1.5 text-xs rounded-lg border border-zinc-200 bg-white focus:outline-none focus:border-[#12489B]"
                      />
                      <input
                        ref={manualFileInputRef}
                        type="file"
                        accept="image/*"
                        multiple
                        className="hidden"
                        onChange={(e) => {
                          const list = Array.from(e.target.files || []);
                          void handleManualImageFiles(sec, list);
                        }}
                      />
                      <button
                        type="button"
                        disabled={uploadingManualImage}
                        onClick={() => manualFileInputRef.current?.click()}
                        className="btn-press inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#12489B] hover:bg-[#0D387A] text-white text-xs font-bold disabled:opacity-60"
                      >
                        {uploadingManualImage ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Upload className="w-3.5 h-3.5" />
                        )}
                        <span>Tải ảnh từ máy</span>
                      </button>
                    </div>

                    <p className="text-[11px] text-zinc-500">
                      Mẹo: Bạn có thể bấm <strong>Ctrl+V</strong> ngay tại khung này hoặc trực tiếp tại vị trí con trỏ trong đoạn văn để dán ảnh chụp màn hình (SPSS, Excel, biểu đồ...). Ảnh chèn vào sẽ tự xuất hiện khi xuất Word (.docx) &amp; PDF.
                    </p>

                    {/* Existing session images library */}
                    {(session.contextImages?.length || 0) > 0 && (
                      <div className="pt-2 border-t border-blue-200/70 space-y-2">
                        <div className="text-[11px] font-bold text-slate-700">
                          Hoặc chọn nhanh ảnh đã có trong phiên ({session.contextImages?.length}):
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          {(session.contextImages || []).map((img) => {
                            const alreadyInserted = sec.content
                              .split(/\r?\n/)
                              .some(
                                (line) =>
                                  parseFigureMarkerTag(line) === img.tag.toUpperCase()
                              );
                            return (
                              <div
                                key={img.id}
                                className="flex items-center gap-2.5 p-2 rounded-lg bg-white border border-zinc-200/90"
                              >
                                <img
                                  src={img.dataUrl}
                                  alt={img.caption || img.name}
                                  className="w-12 h-10 rounded object-cover border border-zinc-200 shrink-0 bg-zinc-50"
                                />
                                <div className="min-w-0 flex-1">
                                  <div className="flex items-center gap-1">
                                    <span className="px-1.5 py-0.2 rounded bg-blue-50 text-[#12489B] font-mono text-[10px] font-bold">
                                      {img.tag}
                                    </span>
                                    <span className="text-[11px] font-semibold text-slate-800 truncate">
                                      {img.caption || img.name}
                                    </span>
                                  </div>
                                  <div className="text-[10px] text-zinc-400">
                                    {img.width}×{img.height}px
                                  </div>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (alreadyInserted) {
                                      removeMarkerFromSection(sec, img.tag);
                                    } else {
                                      insertMarkerIntoSection(sec, img.tag);
                                      onToast?.(
                                        `Đã chèn [${img.tag}] vào mục "${sec.title}".`
                                      );
                                    }
                                  }}
                                  className={`btn-press shrink-0 inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold ${
                                    alreadyInserted
                                      ? 'bg-emerald-50 text-emerald-700 border border-emerald-200 hover:bg-rose-50 hover:text-rose-700 hover:border-rose-200'
                                      : 'bg-[#0B2559] text-white hover:bg-[#12489B]'
                                  }`}
                                  title={
                                    alreadyInserted
                                      ? 'Bấm để gỡ ảnh này khỏi mục hiện tại'
                                      : 'Chèn ảnh này vào mục hiện tại'
                                  }
                                >
                                  {alreadyInserted ? (
                                    <>
                                      <Check className="w-3 h-3" />
                                      <span>Đã chèn</span>
                                    </>
                                  ) : (
                                    <span>+ Chèn</span>
                                  )}
                                </button>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* Live Human-Typing Preview, Waiting Caret, Inline Red-Highlighted Sentences, OR Editable Textarea */}
                {isWaitingFirstToken ? (
                  <div
                    onClick={(e) => {
                      e.stopPropagation();
                      onSelectSection(sec.id);
                      setEditingSectionId(sec.id);
                    }}
                    className="w-full min-h-[5.5em] text-slate-600 rounded p-1.5 cursor-text"
                    style={{
                      fontFamily: `"${format.fontFamily}", serif`,
                      fontSize: `${Math.round(
                        (format.fontSizePt * zoomPercent) / 100
                      )}pt`,
                      lineHeight: format.lineSpacing,
                      textAlign: 'left',
                    }}
                  >
                    <span className="inline-flex items-center gap-1.5 font-sans text-[11px] font-semibold text-[#12489B] select-none">
                      <Loader2 className="w-3 h-3 animate-spin" />
                      <span>AI đang soạn thảo mục này...</span>
                    </span>
                    <span
                      aria-hidden="true"
                      className="human-caret human-caret-sapphire human-caret-idle ml-1"
                    />
                  </div>
                ) : isLiveTyping && typingAnim ? (
                  <div
                    onClick={(e) => {
                      e.stopPropagation();
                      onSelectSection(sec.id);
                      onFinishSectionTyping?.(sec.id);
                      setEditingSectionId(sec.id);
                    }}
                    title="Bấm vào văn bản để hiện toàn bộ ngay và chỉnh sửa trực tiếp"
                    className="relative w-full text-slate-900 rounded p-1 whitespace-pre-wrap break-words cursor-text"
                    style={{
                      fontFamily: `"${format.fontFamily}", serif`,
                      fontSize: `${Math.round(
                        (format.fontSizePt * zoomPercent) / 100
                      )}pt`,
                      lineHeight: format.lineSpacing,
                      textAlign: format.textAlign,
                      textIndent:
                        hasMarkdownTableBlocks(sec.content) ||
                        (sec.status === 'generating' && /^\s*\|/m.test(sec.content))
                          ? '0'
                          : format.firstLineIndent
                          ? '0.5in'
                          : '0',
                    }}
                  >
                    <div
                      style={{ textIndent: 0 }}
                      className="mb-1.5 flex items-center justify-between gap-2 font-sans text-[10.5px] select-none"
                    >
                      <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-blue-50 border border-blue-200/80 text-[#12489B] font-semibold">
                        <span className="w-1.5 h-1.5 rounded-full bg-[#12489B] animate-pulse" />
                        <span>Đang gõ trực tiếp lên trang A4...</span>
                      </span>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onFinishSectionTyping?.(sec.id);
                        }}
                        className="btn-press px-2 py-0.5 rounded-md bg-white border border-zinc-200 hover:border-[#12489B] text-zinc-600 hover:text-[#12489B] font-semibold"
                      >
                        Hiện hết ngay
                      </button>
                    </div>
                    {hasMarkdownTableBlocks(sec.content) ||
                    (sec.status === 'generating' && /^\s*\|/m.test(sec.content)) ? (
                      <WordSectionLiveTypingBlocks
                        key={sec.id}
                        content={sec.content}
                        speed={typingSpeed}
                        autoScroll={isCurrent || sec.status === 'generating'}
                        isStreaming={sec.status === 'generating'}
                        fontFamily={format.fontFamily}
                        fontSizePt={format.fontSizePt}
                        zoomPercent={zoomPercent}
                        lineSpacing={format.lineSpacing}
                        textAlign={format.textAlign}
                        firstLineIndent={format.firstLineIndent}
                        onComplete={() => onFinishSectionTyping?.(sec.id)}
                      />
                    ) : (
                      <HumanTypewriterText
                        text={sec.content}
                        active
                        speed={typingSpeed}
                        startFrom={typingAnim.startFrom}
                        caretTone="sapphire"
                        autoScroll={isCurrent || sec.status === 'generating'}
                        isStreaming={sec.status === 'generating'}
                        onComplete={() => onFinishSectionTyping?.(sec.id)}
                      />
                    )}
                  </div>
                ) : showInlineHighlightMode ? (
                  <div
                    onDoubleClick={() => setEditingSectionId(sec.id)}
                    className="w-full text-slate-900 rounded p-1 whitespace-pre-wrap break-words"
                    style={{
                      fontFamily: `"${format.fontFamily}", serif`,
                      fontSize: `${Math.round(
                        (format.fontSizePt * zoomPercent) / 100
                      )}pt`,
                      lineHeight: format.lineSpacing,
                      textAlign: format.textAlign,
                      textIndent: hasMarkdownTableBlocks(sec.content)
                        ? '0'
                        : format.firstLineIndent
                        ? '0.5in'
                        : '0',
                    }}
                  >
                    {renderHighlightedSectionContent(sec, secAuditIssues)}
                  </div>
                ) : hasMarkdownTableBlocks(sec.content) ? (
                  <WordSectionBlockEditor
                    content={sec.content}
                    fontFamily={format.fontFamily}
                    fontSizePt={format.fontSizePt}
                    zoomPercent={zoomPercent}
                    lineSpacing={format.lineSpacing}
                    textAlign={format.textAlign}
                    firstLineIndent={format.firstLineIndent}
                    onContentChange={(nextVal) =>
                      handleSectionContentEdit(sec, nextVal)
                    }
                    onFocusTextarea={(el) => {
                      activeTextareaRef.current = el;
                    }}
                    onBlur={() => {
                      flushPendingHistory();
                      if (editingSectionId === sec.id) {
                        setEditingSectionId(null);
                      }
                    }}
                    onPasteImage={(e) => {
                      if (!onUpdateContextImages) return;
                      const items = Array.from(e.clipboardData?.items || []);
                      const pastedImages = items
                        .filter((it) => it.type.startsWith('image/'))
                        .map((it) => it.getAsFile())
                        .filter((f): f is File => Boolean(f));
                      if (pastedImages.length > 0) {
                        e.preventDefault();
                        void handleManualImageFiles(sec, pastedImages, null);
                      }
                    }}
                  />
                ) : (
                  <textarea
                    ref={isCurrent ? activeTextareaRef : undefined}
                    rows={lineCount}
                    value={sec.content}
                    onPaste={(e) => {
                      if (!onUpdateContextImages) return;
                      const items = Array.from(e.clipboardData?.items || []);
                      const pastedImages = items
                        .filter((it) => it.type.startsWith('image/'))
                        .map((it) => it.getAsFile())
                        .filter((f): f is File => Boolean(f));
                      if (pastedImages.length > 0) {
                        e.preventDefault();
                        const target = e.currentTarget;
                        void handleManualImageFiles(sec, pastedImages, {
                          start: target.selectionStart ?? sec.content.length,
                          end: target.selectionEnd ?? sec.content.length,
                        });
                      }
                    }}
                    onBlur={() => {
                      flushPendingHistory();
                      if (editingSectionId === sec.id) {
                        setEditingSectionId(null);
                      }
                    }}
                    onChange={(e) => handleSectionContentEdit(sec, e.target.value)}
                    placeholder={`Bấm "Viết" ở mục "${sec.title}" hoặc gõ nội dung trực tiếp tại đây...`}
                    className="w-full bg-transparent text-slate-900 focus:outline-none resize-y border border-transparent focus:border-blue-200/80 rounded p-1"
                    style={{
                      fontFamily: `"${format.fontFamily}", serif`,
                      fontSize: `${Math.round(
                        (format.fontSizePt * zoomPercent) / 100
                      )}pt`,
                      lineHeight: format.lineSpacing,
                      textAlign: format.textAlign,
                      textIndent: format.firstLineIndent ? '0.5in' : '0',
                    }}
                  />
                )}

                {/* Visual Figure Preview for any [FIGURE: IMG_X] markers embedded in this section */}
                {(() => {
                  const figureTags = Array.from(
                    new Set(
                      sec.content
                        .split(/\r?\n/)
                        .map((line) => parseFigureMarkerTag(line))
                        .filter((t): t is string => Boolean(t))
                    )
                  );
                  const matchedFigures = figureTags
                    .map((tag) => findSessionImageByTag(session.contextImages, tag))
                    .filter((img): img is NonNullable<typeof img> => Boolean(img));
                  if (matchedFigures.length === 0) return null;

                  // Compute sequential document-wide starting figure number across preceding sections
                  let priorFigureCount = 0;
                  for (const prevSec of session.outline) {
                    if (prevSec.id === sec.id) break;
                    const prevTags = Array.from(
                      new Set(
                        prevSec.content
                          .split(/\r?\n/)
                          .map((line) => parseFigureMarkerTag(line))
                          .filter((t): t is string => Boolean(t))
                      )
                    );
                    priorFigureCount += prevTags.filter((tag) =>
                      Boolean(findSessionImageByTag(session.contextImages, tag))
                    ).length;
                  }

                  return (
                    <div className="mt-3 pt-3 border-t border-dashed border-zinc-200 space-y-4">
                      {matchedFigures.map((fig, figIdx) => {
                        const globalFigNum = priorFigureCount + figIdx + 1;
                        return (
                        <figure
                          key={fig.id}
                          className="group relative flex flex-col items-center gap-1.5 p-2.5 rounded-xl bg-zinc-50/70 border border-zinc-200/80"
                        >
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              removeMarkerFromSection(sec, fig.tag);
                            }}
                            title={`Gỡ ảnh [${fig.tag}] khỏi mục này`}
                            className="btn-press absolute top-2 right-2 inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white/95 border border-zinc-200 hover:border-rose-300 text-[10.5px] font-sans font-semibold text-zinc-500 hover:text-rose-600 shadow-2xs"
                          >
                            <Trash2 className="w-3 h-3" />
                            <span>Gỡ ảnh</span>
                          </button>

                          <img
                            src={fig.dataUrl}
                            alt={fig.caption || fig.name}
                            className="max-h-72 max-w-full rounded-lg border border-zinc-200 shadow-2xs object-contain bg-white"
                          />

                          <figcaption
                            className="w-full max-w-xl flex items-center justify-center gap-1.5 text-center italic text-slate-600 text-xs"
                            style={{
                              fontFamily: `"${format.fontFamily}", serif`,
                            }}
                          >
                            <span className="shrink-0 font-semibold not-italic text-slate-700">
                              {session.writingLanguage === 'Vietnamese'
                                ? `Hình ${globalFigNum}.`
                                : `Figure ${globalFigNum}.`}
                            </span>
                            {onUpdateContextImages ? (
                              <input
                                type="text"
                                value={fig.caption || ''}
                                onClick={(e) => e.stopPropagation()}
                                onChange={(e) =>
                                  handleUpdateImageCaption(fig.id, e.target.value)
                                }
                                placeholder="Nhập chú thích hình ảnh..."
                                className="flex-1 min-w-0 bg-transparent border-b border-transparent hover:border-zinc-300 focus:border-[#12489B] focus:outline-none text-center italic text-slate-700 px-1 py-0.5"
                              />
                            ) : (
                              <span>{fig.caption || fig.name}</span>
                            )}
                            <span className="not-italic font-mono text-[10px] text-zinc-400 shrink-0">
                              [{fig.tag}]
                            </span>
                          </figcaption>
                        </figure>
                        );
                      })}
                    </div>
                  );
                })()}
              </div>
            );
          })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
