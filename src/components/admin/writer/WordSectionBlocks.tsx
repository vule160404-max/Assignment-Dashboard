import { useEffect, useMemo, useRef, useState } from 'react';
import {
  TypingSpeedPreset,
  prefersReducedMotion,
} from '../../../lib/humanTypewriter';
import { HumanTypewriterText } from '../../shared/HumanTypewriterText';
import { TextAlignmentOption } from './types';

export type WordContentBlock =
  | { kind: 'prose'; text: string }
  | { kind: 'table'; headers: string[]; rows: string[][] };

function isPipeLine(line: string): boolean {
  const t = line.trim();
  return t.startsWith('|') && (t.match(/\|/g) || []).length >= 2;
}

function isSeparatorLine(line: string): boolean {
  const t = line.trim();
  if (!t.startsWith('|')) return false;
  const inner = t.replace(/^\|/, '').replace(/\|$/, '');
  const cells = inner.split('|').map((c) => c.trim());
  return cells.length >= 2 && cells.every((c) => /^:?-{1,}:?$/.test(c));
}

function parsePipeCells(line: string): string[] {
  const inner = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  return inner.split('|').map((c) => c.trim());
}

/**
 * Splits a section's Markdown text into an ordered sequence of `prose` and `table`
 * blocks so tables render strictly in-place as authentic Microsoft Word Grid tables
 * without ever exposing raw `| ... | --- |` Markdown pipe syntax.
 */
export function parseSectionContentBlocks(content: string): WordContentBlock[] {
  const lines = (content || '').split(/\r?\n/);
  const blocks: WordContentBlock[] = [];
  let proseBuf: string[] = [];
  let tableBuf: string[] = [];

  const flushProse = () => {
    while (proseBuf.length > 0 && !proseBuf[0].trim()) proseBuf.shift();
    while (proseBuf.length > 0 && !proseBuf[proseBuf.length - 1].trim()) {
      proseBuf.pop();
    }
    if (proseBuf.length > 0) {
      blocks.push({ kind: 'prose', text: proseBuf.join('\n') });
    }
    proseBuf = [];
  };

  const flushTable = () => {
    if (tableBuf.length === 0) return;
    const dataRows = tableBuf
      .filter((l) => !isSeparatorLine(l))
      .map(parsePipeCells)
      .filter((cells) => cells.length >= 2);
    if (dataRows.length >= 2) {
      const colCount = Math.max(...dataRows.map((r) => r.length));
      const padRow = (r: string[]) =>
        Array.from({ length: colCount }, (_, i) => r[i] ?? '');
      blocks.push({
        kind: 'table',
        headers: padRow(dataRows[0]),
        rows: dataRows.slice(1).map(padRow),
      });
    } else {
      // Never leak stray separator-only `| --- | --- |` lines into prose
      const nonSepLines = tableBuf.filter((l) => !isSeparatorLine(l));
      proseBuf.push(...nonSepLines);
    }
    tableBuf = [];
  };

  for (const line of lines) {
    if (isPipeLine(line)) {
      flushProse();
      tableBuf.push(line);
    } else {
      flushTable();
      proseBuf.push(line);
    }
  }
  flushTable();
  flushProse();

  return blocks;
}

export function hasMarkdownTableBlocks(content: string): boolean {
  if (!content || !content.includes('|')) return false;
  return parseSectionContentBlocks(content).some((b) => b.kind === 'table');
}

/**
 * Strips any incomplete trailing pipe-table fragment while AI is still streaming
 * so raw `| Col 1 | Col 2 |` syntax never flashes before the full table arrives.
 */
function stripTrailingIncompletePipeLines(content: string): string {
  const lines = (content || '').split(/\r?\n/);
  while (lines.length > 0) {
    const last = lines[lines.length - 1].trim();
    if (!last) {
      lines.pop();
      continue;
    }
    if (last.startsWith('|')) {
      // Check if this trailing run is already a complete >=2-data-row table
      let runStart = lines.length - 1;
      while (runStart > 0 && lines[runStart - 1].trim().startsWith('|')) {
        runStart -= 1;
      }
      const run = lines.slice(runStart);
      const dataRows = run.filter(
        (l) => isPipeLine(l) && !isSeparatorLine(l)
      );
      if (dataRows.length >= 2 && isPipeLine(last)) {
        // Complete table rows already formed; keep them!
        break;
      }
      // Incomplete leading header/separator line still streaming: defer it
      lines.splice(runStart);
      continue;
    }
    break;
  }
  return lines.join('\n');
}

function sanitizeCellForMarkdown(val: string): string {
  return (val || '')
    .replace(/\r?\n+/g, ' ')
    .replace(/\|/g, '/')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Serializes edited `prose` and `table` blocks cleanly back into standard Markdown
 * pipe syntax for persistence, Undo/Redo, and Word/PDF export.
 */
export function serializeSectionBlocks(blocks: WordContentBlock[]): string {
  const parts: string[] = [];
  for (const block of blocks) {
    if (block.kind === 'prose') {
      const cleaned = block.text.trim();
      if (cleaned) parts.push(cleaned);
    } else {
      const colCount = Math.max(
        block.headers.length,
        ...block.rows.map((r) => r.length)
      );
      if (colCount === 0) continue;
      const formatRow = (cells: string[]) =>
        `| ${Array.from({ length: colCount }, (_, i) =>
          sanitizeCellForMarkdown(cells[i] || '')
        ).join(' | ')} |`;
      const sepRow = `| ${Array.from({ length: colCount }, () => '---').join(' | ')} |`;
      const tableLines = [
        formatRow(block.headers),
        sepRow,
        ...block.rows.map(formatRow),
      ];
      parts.push(tableLines.join('\n'));
    }
  }
  return parts.join('\n\n');
}

function stripCellMarkdownDisplay(text: string): string {
  return (text || '')
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/__(.+?)__/g, '$1')
    .replace(/\*([^*\n]+)\*/g, '$1');
}

function AutoGrowWordTextarea({
  value,
  onChange,
  onFocus,
  onBlur,
  onPaste,
  className,
  style,
  ariaLabel,
}: {
  value: string;
  onChange: (nextVal: string) => void;
  onFocus?: (el: HTMLTextAreaElement) => void;
  onBlur?: () => void;
  onPaste?: (e: React.ClipboardEvent<HTMLTextAreaElement>) => void;
  className?: string;
  style?: React.CSSProperties;
  ariaLabel?: string;
}) {
  const ref = useRef<HTMLTextAreaElement | null>(null);

  const syncHeight = () => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.max(22, el.scrollHeight)}px`;
  };

  useEffect(() => {
    syncHeight();
  }, [value, style?.fontSize, style?.fontFamily, style?.lineHeight]);

  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => syncHeight());
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  return (
    <textarea
      ref={ref}
      rows={1}
      aria-label={ariaLabel}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      onFocus={(e) => onFocus?.(e.currentTarget)}
      onBlur={onBlur}
      onPaste={onPaste}
      className={className}
      style={{ ...style, overflow: 'hidden' }}
    />
  );
}

interface WordSectionBlockEditorProps {
  content: string;
  fontFamily: string;
  fontSizePt: number;
  zoomPercent: number;
  lineSpacing: number;
  textAlign: TextAlignmentOption;
  firstLineIndent: boolean;
  onContentChange: (nextContent: string) => void;
  onFocusTextarea?: (el: HTMLTextAreaElement) => void;
  onBlur?: () => void;
  onPasteImage?: (e: React.ClipboardEvent<HTMLTextAreaElement>) => void;
}

/**
 * In-place Microsoft Word A4 section editor for sections containing tables:
 * - Renders prose paragraphs cleanly without ever exposing raw `| ... | --- |` text
 * - Renders every table right in its true document position as a classic square-corner
 *   Microsoft Word "Table Grid" (crisp dark borders, pure white cells, bold header row)
 *   with direct cell-by-cell editing!
 */
export function WordSectionBlockEditor({
  content,
  fontFamily,
  fontSizePt,
  zoomPercent,
  lineSpacing,
  textAlign,
  firstLineIndent,
  onContentChange,
  onFocusTextarea,
  onBlur,
  onPasteImage,
}: WordSectionBlockEditorProps) {
  const [localBlocks, setLocalBlocks] = useState<WordContentBlock[]>(() =>
    parseSectionContentBlocks(content)
  );
  const lastSerializedRef = useRef<string>(content);

  // Sync external changes (Undo/Redo, AI rewrite, QA fix, section switch) without
  // clobbering active typing state (e.g., trailing newline or temporarily cleared prose).
  useEffect(() => {
    if (content !== lastSerializedRef.current) {
      lastSerializedRef.current = content;
      setLocalBlocks(parseSectionContentBlocks(content));
    }
  }, [content]);

  const scaledBodyPt = Number(((fontSizePt * zoomPercent) / 100).toFixed(2));
  const scaledTablePt = Number(
    ((Math.max(9.5, fontSizePt - 1) * zoomPercent) / 100).toFixed(2)
  );

  const commitBlocks = (nextBlocks: WordContentBlock[]) => {
    setLocalBlocks(nextBlocks);
    const serialized = serializeSectionBlocks(nextBlocks);
    lastSerializedRef.current = serialized;
    onContentChange(serialized);
  };

  const updateProseBlock = (blockIdx: number, nextText: string) => {
    const updated = localBlocks.map((b, idx) =>
      idx === blockIdx && b.kind === 'prose' ? { ...b, text: nextText } : b
    );
    commitBlocks(updated);
  };

  const updateTableCell = (
    blockIdx: number,
    isHeader: boolean,
    rowIdx: number,
    colIdx: number,
    nextVal: string
  ) => {
    const updated = localBlocks.map((b, idx) => {
      if (idx !== blockIdx || b.kind !== 'table') return b;
      if (isHeader) {
        const nextHeaders = [...b.headers];
        nextHeaders[colIdx] = nextVal;
        return { ...b, headers: nextHeaders };
      }
      const nextRows = b.rows.map((r, rI) => {
        if (rI !== rowIdx) return r;
        const copy = [...r];
        copy[colIdx] = nextVal;
        return copy;
      });
      return { ...b, rows: nextRows };
    });
    commitBlocks(updated);
  };

  const handleFieldBlur = () => {
    const normalized = parseSectionContentBlocks(lastSerializedRef.current);
    setLocalBlocks(normalized);
    onBlur?.();
  };

  return (
    <div className="space-y-3" data-word-block-editor="true">
      {localBlocks.map((block, bIdx) => {
        if (block.kind === 'prose') {
          const isTableCaptionOnly =
            bIdx + 1 < localBlocks.length &&
            localBlocks[bIdx + 1].kind === 'table' &&
            block.text.split(/\r?\n/).filter((l) => l.trim()).length === 1 &&
            /^(?:Table|Bảng)\b/i.test(block.text.trim());
          return (
            <AutoGrowWordTextarea
              key={`prose_${bIdx}`}
              ariaLabel={`Đoạn văn ${bIdx + 1}`}
              value={block.text}
              onChange={(nextVal) => updateProseBlock(bIdx, nextVal)}
              onFocus={onFocusTextarea}
              onBlur={handleFieldBlur}
              onPaste={onPasteImage}
              className="block w-full bg-transparent text-slate-900 focus:outline-none resize-none border border-transparent focus:border-blue-200/80 rounded p-0.5"
              style={{
                fontFamily: `"${fontFamily}", serif`,
                fontSize: `${scaledBodyPt}pt`,
                lineHeight: lineSpacing,
                textAlign: isTableCaptionOnly ? 'left' : textAlign,
                textIndent:
                  firstLineIndent && !isTableCaptionOnly ? '0.5in' : '0',
              }}
            />
          );
        }

        // Classic Microsoft Word "Table Grid": square corners, uniform crisp black gridlines,
        // clean pure-white cells, bold header row, matching document typography.
        return (
          <div
            key={`tbl_${bIdx}`}
            className="my-2 overflow-x-auto"
            data-word-grid-table="true"
          >
            <table
              className="w-full border-collapse bg-white text-black"
              style={{
                fontFamily: `"${fontFamily}", serif`,
                fontSize: `${scaledTablePt}pt`,
                lineHeight: 1.4,
                textAlign: 'left',
                textIndent: 0,
              }}
            >
              <thead>
                <tr>
                  {block.headers.map((headCell, cIdx) => (
                    <th
                      key={cIdx}
                      className="border border-neutral-900 bg-white px-2.5 py-1.5 font-bold text-black align-top text-left"
                    >
                      <AutoGrowWordTextarea
                        ariaLabel={`Tiêu đề cột ${cIdx + 1}`}
                        value={stripCellMarkdownDisplay(headCell)}
                        onChange={(val) =>
                          updateTableCell(bIdx, true, -1, cIdx, val)
                        }
                        onBlur={handleFieldBlur}
                        className="block w-full bg-transparent font-bold text-black focus:outline-none resize-none p-0"
                        style={{
                          fontFamily: `"${fontFamily}", serif`,
                          fontSize: `${scaledTablePt}pt`,
                          lineHeight: 1.4,
                          textAlign: 'left',
                          textIndent: 0,
                        }}
                      />
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {block.rows.map((row, rIdx) => (
                  <tr key={rIdx}>
                    {block.headers.map((_, cIdx) => (
                      <td
                        key={cIdx}
                        className="border border-neutral-900 bg-white px-2.5 py-1.5 text-neutral-950 align-top text-left"
                      >
                        <AutoGrowWordTextarea
                          ariaLabel={`Ô bảng hàng ${rIdx + 1} cột ${cIdx + 1}`}
                          value={stripCellMarkdownDisplay(row[cIdx] || '')}
                          onChange={(val) =>
                            updateTableCell(bIdx, false, rIdx, cIdx, val)
                          }
                          onBlur={handleFieldBlur}
                          className="block w-full bg-transparent text-neutral-950 focus:outline-none resize-none p-0"
                          style={{
                            fontFamily: `"${fontFamily}", serif`,
                            fontSize: `${scaledTablePt}pt`,
                            lineHeight: 1.4,
                            textAlign: 'left',
                            textIndent: 0,
                          }}
                        />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
      })}
    </div>
  );
}

/**
 * Static classic Microsoft Word "Table Grid" renderer
 * (used inside QA Audit red-highlight mode so tables never revert to raw `| --- |` pipes).
 */
export function StaticWordGridTable({
  headers,
  rows,
  fontFamily,
  fontSizePt,
  zoomPercent,
}: {
  headers: string[];
  rows: string[][];
  fontFamily: string;
  fontSizePt: number;
  zoomPercent: number;
}) {
  const scaledTablePt = Number(
    ((Math.max(9.5, fontSizePt - 1) * zoomPercent) / 100).toFixed(2)
  );
  return (
    <div className="my-2.5 overflow-x-auto" data-word-grid-table="true">
      <table
        className="w-full border-collapse bg-white text-black"
        style={{
          fontFamily: `"${fontFamily}", serif`,
          fontSize: `${scaledTablePt}pt`,
          lineHeight: 1.4,
          textAlign: 'left',
          textIndent: 0,
        }}
      >
        <thead>
          <tr>
            {headers.map((cell, cIdx) => (
              <th
                key={cIdx}
                className="border border-neutral-900 bg-white px-2.5 py-1.5 font-bold text-black align-top text-left"
              >
                {stripCellMarkdownDisplay(cell)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, rIdx) => (
            <tr key={rIdx}>
              {headers.map((_, cIdx) => (
                <td
                  key={cIdx}
                  className="border border-neutral-900 bg-white px-2.5 py-1.5 text-neutral-950 align-top text-left"
                >
                  {stripCellMarkdownDisplay(row[cIdx] || '')}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

interface WordSectionLiveTypingBlocksProps {
  content: string;
  speed: TypingSpeedPreset;
  autoScroll: boolean;
  isStreaming: boolean;
  fontFamily: string;
  fontSizePt: number;
  zoomPercent: number;
  lineSpacing: number;
  textAlign: TextAlignmentOption;
  firstLineIndent: boolean;
  onComplete: () => void;
}

/**
 * Live human-typing block sequence for sections that contain Markdown tables:
 * Types prose paragraphs character-by-character and reveals authentic Word Grid tables
 * row-by-row with ZERO raw `| ... | --- |` pipe syntax ever shown on screen!
 */
export function WordSectionLiveTypingBlocks({
  content,
  speed,
  autoScroll,
  isStreaming,
  fontFamily,
  fontSizePt,
  zoomPercent,
  lineSpacing,
  textAlign,
  firstLineIndent,
  onComplete,
}: WordSectionLiveTypingBlocksProps) {
  const safeContent = useMemo(
    () => (isStreaming ? stripTrailingIncompletePipeLines(content) : content),
    [content, isStreaming]
  );
  const blocks = useMemo(
    () => parseSectionContentBlocks(safeContent),
    [safeContent]
  );
  const [activeBlockIdx, setActiveBlockIdx] = useState(0);
  const [visibleTableRows, setVisibleTableRows] = useState(0);
  const lastTableBlockIdxRef = useRef(-1);
  const shownRowsRef = useRef(0);
  const completedRef = useRef(false);
  const onCompleteRef = useRef(onComplete);
  onCompleteRef.current = onComplete;

  const scaledBodyPt = Number(((fontSizePt * zoomPercent) / 100).toFixed(2));
  const scaledTablePt = Number(
    ((Math.max(9.5, fontSizePt - 1) * zoomPercent) / 100).toFixed(2)
  );

  // Reveal active table block smoothly row-by-row without resetting on streaming updates
  useEffect(() => {
    const curBlock = blocks[activeBlockIdx];
    if (!curBlock) {
      if (!isStreaming && !completedRef.current) {
        completedRef.current = true;
        onCompleteRef.current();
      }
      return;
    }
    if (curBlock.kind !== 'table') return;

    const totalRows = curBlock.rows.length;
    const isNewTableBlock = lastTableBlockIdxRef.current !== activeBlockIdx;
    if (isNewTableBlock) {
      lastTableBlockIdxRef.current = activeBlockIdx;
      shownRowsRef.current = 0;
      setVisibleTableRows(0);
    }

    const canAdvancePastTable =
      !isStreaming || activeBlockIdx < blocks.length - 1;

    if (speed === 'instant' || prefersReducedMotion()) {
      shownRowsRef.current = totalRows;
      setVisibleTableRows(totalRows);
      if (canAdvancePastTable) {
        setActiveBlockIdx((i) => i + 1);
      }
      return;
    }

    const rowStepMs = speed === 'cinematic' ? 380 : speed === 'fast' ? 130 : 240;
    let shown = Math.min(shownRowsRef.current, totalRows);
    let advanceTimer: number | null = null;

    if (shown >= totalRows) {
      setVisibleTableRows(totalRows);
      if (canAdvancePastTable) {
        advanceTimer = window.setTimeout(() => {
          setActiveBlockIdx((i) => i + 1);
        }, Math.round(rowStepMs * 0.65));
      }
      return () => {
        if (advanceTimer !== null) window.clearTimeout(advanceTimer);
      };
    }

    const timer = window.setInterval(() => {
      shown += 1;
      shownRowsRef.current = shown;
      setVisibleTableRows(shown);
      if (shown >= totalRows) {
        window.clearInterval(timer);
        if (canAdvancePastTable) {
          advanceTimer = window.setTimeout(() => {
            setActiveBlockIdx((i) => i + 1);
          }, Math.round(rowStepMs * 0.65));
        }
      }
    }, rowStepMs);

    return () => {
      window.clearInterval(timer);
      if (advanceTimer !== null) window.clearTimeout(advanceTimer);
    };
  }, [activeBlockIdx, blocks, speed, isStreaming]);

  const advanceBlock = (idx: number) => {
    if (idx + 1 >= blocks.length) {
      if (!isStreaming && !completedRef.current) {
        completedRef.current = true;
        onCompleteRef.current();
      } else {
        setActiveBlockIdx(idx + 1);
      }
    } else {
      setActiveBlockIdx(idx + 1);
    }
  };

  return (
    <div className="space-y-3" data-word-live-typing="true">
      {blocks.map((block, bIdx) => {
        if (bIdx > activeBlockIdx) return null;

        if (block.kind === 'prose') {
          const isCurrent = bIdx === activeBlockIdx;
          const isCaption =
            bIdx + 1 < blocks.length &&
            blocks[bIdx + 1].kind === 'table' &&
            block.text.split(/\r?\n/).filter((l) => l.trim()).length === 1 &&
            /^(?:Table|Bảng)\b/i.test(block.text.trim());

          return (
            <div
              key={`live_prose_${bIdx}`}
              className="whitespace-pre-wrap break-words text-slate-900"
              style={{
                fontFamily: `"${fontFamily}", serif`,
                fontSize: `${scaledBodyPt}pt`,
                lineHeight: lineSpacing,
                textAlign: isCaption ? 'left' : textAlign,
                textIndent: firstLineIndent && !isCaption ? '0.5in' : '0',
              }}
            >
              {isCurrent ? (
                <HumanTypewriterText
                  text={block.text}
                  active
                  speed={speed}
                  caretTone="sapphire"
                  autoScroll={autoScroll}
                  isStreaming={isStreaming && bIdx === blocks.length - 1}
                  onComplete={() => advanceBlock(bIdx)}
                />
              ) : (
                block.text
              )}
            </div>
          );
        }

        const isCurrentTable = bIdx === activeBlockIdx;
        const shownRows = isCurrentTable
          ? block.rows.slice(0, visibleTableRows)
          : block.rows;

        return (
          <div
            key={`live_tbl_${bIdx}`}
            className="my-2 overflow-x-auto"
            data-word-grid-table="true"
          >
            <table
              className="w-full border-collapse bg-white text-black"
              style={{
                fontFamily: `"${fontFamily}", serif`,
                fontSize: `${scaledTablePt}pt`,
                lineHeight: 1.4,
                textAlign: 'left',
                textIndent: 0,
              }}
            >
              <thead>
                <tr>
                  {block.headers.map((cell, cIdx) => (
                    <th
                      key={cIdx}
                      className="border border-neutral-900 bg-white px-2.5 py-1.5 font-bold text-black align-top text-left"
                    >
                      {stripCellMarkdownDisplay(cell)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {shownRows.map((row, rIdx) => (
                  <tr key={rIdx}>
                    {block.headers.map((_, cIdx) => (
                      <td
                        key={cIdx}
                        className="border border-neutral-900 bg-white px-2.5 py-1.5 text-neutral-950 align-top text-left"
                      >
                        {stripCellMarkdownDisplay(row[cIdx] || '')}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
      })}
    </div>
  );
}
