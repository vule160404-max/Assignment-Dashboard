import { PDFDocument } from 'pdf-lib';
import {
  DEFAULT_COVER_PAGE_CONFIG,
  WriterSession,
} from '../components/admin/writer/types';
import {
  isReferencesSectionTitle,
  italicizeBookOrVenueInReference,
  renumberMarkdownTablesAcrossOutline,
  stripDuplicateLeadingHeading,
} from './aiWriterClient';
import {
  findSessionImageByTag,
  parseFigureMarkerTag,
} from './writerImageUtils';

function loadHtmlImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Không tải được ảnh để xuất PDF.'));
    img.src = src;
  });
}

// A4 dimensions in points (72 DPI) and 2x render canvas (144 DPI = crisp print quality)
const A4_PT_W = 595.28;
const A4_PT_H = 841.89;
const SCALE = 2;
const CANVAS_W = Math.round(A4_PT_W * SCALE); // 1191 px
const CANVAS_H = Math.round(A4_PT_H * SCALE); // 1684 px

const INLINE_BOLD_SOURCE =
  '(?<![A-Za-zÀ-ỹ0-9*])\\*\\*(?![\\s*])([^*\n]+?)(?<![\\s*])\\*\\*(?!\\*)';
const INLINE_UNDERLINE_SOURCE =
  '(?<![A-Za-zÀ-ỹ0-9_:/])(?!__(?:init|main|name|file|doc|dict|class|str|repr|len|iter|next|enter|exit|call|new|del|all|slots|version)__(?![A-Za-zÀ-ỹ0-9_]))__(?![\\s_])([^_\n]+?)(?<![\\s_])__(?![A-Za-zÀ-ỹ0-9_])';
const INLINE_ITALIC_SOURCE =
  '(?<![A-Za-zÀ-ỹ0-9*])\\*(?![\\s*])([^*\n]+?)(?<![\\s*])\\*(?![A-Za-zÀ-ỹ0-9*])';

const INLINE_BOLD_RE = new RegExp(INLINE_BOLD_SOURCE, 'g');
const INLINE_UNDERLINE_RE = new RegExp(INLINE_UNDERLINE_SOURCE, 'g');
const INLINE_ITALIC_RE = new RegExp(INLINE_ITALIC_SOURCE, 'g');
const INLINE_TOKEN_RE = new RegExp(
  `(${INLINE_BOLD_SOURCE}|${INLINE_UNDERLINE_SOURCE}|${INLINE_ITALIC_SOURCE})`,
  'g'
);

const DECIMAL_STAT_PHRASE_RE =
  /^\d+\.\d+(?:\.\d+)*\s+(?:percent(?:age)?|points?|million|billion|trillion|thousand|hundred|times|fold|level|levels|years?|months?|weeks?|days?|hours?|minutes?|seconds?|kg|mg|km|cm|mm|usd|eur|gbp|vnd|triệu|tỷ|nghìn|ngàn|phần\s+trăm|lần|năm|tháng|tuần|ngày|giờ|phút|giây|điểm|mức|per\s+cent|out\s+of|of\s+(?:the|all|total)|more|less|higher|lower|greater|fewer|respondents?|participants?|students?|firms?|companies|cases?|samples?|observations?|units?|items?|dollars?|euros?)\b/i;

function isImplicitNumericSubHeading(para: string, isRefSec: boolean): boolean {
  if (isRefSec) return false;
  if (!/^\d+\.\d+(?:\.\d+)*\.?\s+[A-Za-zÀ-ỹ0-9]/.test(para)) return false;
  if (para.length > 110) return false;
  const wordCount = para.split(/\s+/).filter(Boolean).length;
  if (wordCount > 14) return false;
  if (/[.,;?!]["'”’)\]]*$/.test(para)) return false;
  if (DECIMAL_STAT_PHRASE_RE.test(para)) return false;
  return true;
}

function stripMarkdown(raw: string): string {
  return raw
    .replace(/^[ \t]*#{1,6}[ \t]*/, '')
    .replace(INLINE_BOLD_RE, '$1')
    .replace(INLINE_UNDERLINE_RE, '$1')
    .replace(INLINE_ITALIC_RE, '$1')
    .trim();
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatInlineHtmlCell(raw: string): string {
  const input = raw.trim();
  if (!input) return '';
  INLINE_TOKEN_RE.lastIndex = 0;
  let out = '';
  let lastIdx = 0;
  let match: RegExpExecArray | null;

  while ((match = INLINE_TOKEN_RE.exec(input)) !== null) {
    if (match.index > lastIdx) {
      out += escapeHtml(input.slice(lastIdx, match.index));
    }
    const token = match[0];
    if (token.startsWith('**') && token.endsWith('**')) {
      out += `<strong>${escapeHtml(token.slice(2, -2))}</strong>`;
    } else if (token.startsWith('__') && token.endsWith('__')) {
      out += `<u>${escapeHtml(token.slice(2, -2))}</u>`;
    } else if (token.startsWith('*') && token.endsWith('*')) {
      out += `<em>${escapeHtml(token.slice(1, -1))}</em>`;
    } else {
      out += escapeHtml(token);
    }
    lastIdx = match.index + token.length;
  }

  if (lastIdx < input.length) {
    out += escapeHtml(input.slice(lastIdx));
  }
  return out;
}

function isPipeTableRowLine(line: string): boolean {
  const t = line.trim();
  if (!t.includes('|')) return false;
  if (t.startsWith('|')) {
    return (t.match(/\|/g) || []).length >= 2;
  }
  return /^[^|\n]+(?:\|[^|\n]+)+$/.test(t);
}

function isPipeTableSeparatorLine(line: string): boolean {
  const t = line.trim();
  const hasOuterPipes = t.startsWith('|') && t.endsWith('|');
  const inner = t.replace(/^\|/, '').replace(/\|$/, '');
  const cells = inner.split('|').map((c) => c.trim());
  if (cells.length === 0) return false;
  if (hasOuterPipes && cells.length >= 2) {
    return cells.every((c) => /^:?-{1,}:?$/.test(c));
  }
  return cells.every((c) => /^:?-{2,}:?$/.test(c));
}

function parsePipeCells(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  return trimmed.split('|').map((c) => c.trim());
}

function parsePipeAlignments(
  separatorLine: string | undefined,
  colCount: number
): Array<'left' | 'center' | 'right'> {
  if (!separatorLine) {
    return Array.from({ length: colCount }, () => 'left');
  }
  const cells = parsePipeCells(separatorLine);
  return Array.from({ length: colCount }, (_, idx) => {
    const spec = (cells[idx] || '').trim();
    if (spec.startsWith(':') && spec.endsWith(':')) return 'center';
    if (spec.endsWith(':')) return 'right';
    return 'left';
  });
}

interface ParsedMarkdownTable {
  headers: string[];
  rows: string[][];
  alignments: Array<'left' | 'center' | 'right'>;
}

function parseMarkdownTableBlock(tableLines: string[]): ParsedMarkdownTable | null {
  if (tableLines.length < 2) return null;
  const sepIdx = tableLines.findIndex((l) => isPipeTableSeparatorLine(l));
  const hasValidSeparator = sepIdx >= 1;
  if (!hasValidSeparator && !tableLines.every((l) => l.trim().startsWith('|'))) {
    return null;
  }

  const dataRows = tableLines
    .filter((l) => !isPipeTableSeparatorLine(l))
    .map(parsePipeCells)
    .filter((cells) => cells.length > 0);
  if (dataRows.length === 0) return null;

  const colCount = Math.max(...dataRows.map((r) => r.length));
  const alignments = parsePipeAlignments(
    sepIdx >= 0 ? tableLines[sepIdx] : undefined,
    colCount
  );
  const normalizeRow = (row: string[]) =>
    Array.from({ length: colCount }, (_, idx) => (row[idx] || '').trim());

  return {
    headers: normalizeRow(dataRows[0]),
    rows: dataRows.slice(1).map(normalizeRow),
    alignments,
  };
}

/**
 * Pure helper converting Markdown pipe tables (`| Header 1 | Header 2 |` + `| --- | --- |`)
 * into styled HTML `<table><thead>...</thead><tbody>...</tbody></table>` blocks while
 * leaving surrounding prose lines intact.
 */
export function convertMarkdownTablesToHtml(markdown: string): string {
  const lines = (markdown || '').split(/\r?\n/);
  const out: string[] = [];
  let tableBuf: string[] = [];

  const flushTable = () => {
    if (tableBuf.length === 0) return;
    const parsed = parseMarkdownTableBlock(tableBuf);
    if (!parsed) {
      out.push(...tableBuf);
      tableBuf = [];
      return;
    }

    const thCells = parsed.headers
      .map((cell, idx) => {
        const align = parsed.alignments[idx] || 'left';
        return `<th style="padding:6px 10px;border:1px solid #111827;background:#ffffff;font-weight:700;color:#000000;text-align:${align};vertical-align:top;">${formatInlineHtmlCell(
          stripMarkdown(cell)
        )}</th>`;
      })
      .join('');

    const bodyRowsHtml = parsed.rows
      .map((row) => {
        const tdCells = row
          .map((cell, idx) => {
            const align = parsed.alignments[idx] || 'left';
            return `<td style="padding:6px 10px;border:1px solid #111827;background:#ffffff;color:#000000;text-align:${align};vertical-align:top;line-height:1.45;">${formatInlineHtmlCell(
              cell
            )}</td>`;
          })
          .join('');
        return `<tr>${tdCells}</tr>`;
      })
      .join('');

    out.push(
      `<table style="width:100%;border-collapse:collapse;margin:12px 0;font-size:0.92em;background:#ffffff;"><thead><tr>${thCells}</tr></thead><tbody>${bodyRowsHtml}</tbody></table>`
    );
    tableBuf = [];
  };

  for (const line of lines) {
    if (isPipeTableRowLine(line)) {
      tableBuf.push(line);
    } else {
      flushTable();
      out.push(line);
    }
  }
  flushTable();

  return out.join('\n');
}

type PdfContentBlock =
  | { kind: 'table'; table: ParsedMarkdownTable }
  | { kind: 'line'; text: string; rawText?: string; headingLevel?: 1 | 2 | 3 };

function parseBodyBlocksForPdf(cleanBody: string): PdfContentBlock[] {
  const lines = (cleanBody || '').split(/\r?\n/);
  const blocks: PdfContentBlock[] = [];
  let tableBuf: string[] = [];

  const flushTable = () => {
    if (tableBuf.length === 0) return;
    const parsed = parseMarkdownTableBlock(tableBuf);
    if (parsed) {
      blocks.push({ kind: 'table', table: parsed });
    } else {
      for (const tl of tableBuf) {
        const clean = stripMarkdown(tl);
        if (clean) blocks.push({ kind: 'line', text: clean, rawText: tl.trim() });
      }
    }
    tableBuf = [];
  };

  for (const line of lines) {
    if (isPipeTableRowLine(line)) {
      tableBuf.push(line);
    } else {
      flushTable();
      const trimmed = line.trim();
      const hashMatch = trimmed.match(/^(#{1,6})[ \t]+(.+)$/);
      if (hashMatch) {
        const clean = stripMarkdown(hashMatch[2]);
        if (clean) {
          const level = Math.min(3, hashMatch[1].length) as 1 | 2 | 3;
          blocks.push({ kind: 'line', text: clean, headingLevel: level });
        }
      } else {
        const clean = stripMarkdown(line);
        if (clean) blocks.push({ kind: 'line', text: clean, rawText: trimmed });
      }
    }
  }
  flushTable();

  return blocks;
}

interface PdfStyledWord {
  text: string;
  italic: boolean;
  bold: boolean;
}

function tokenizeInlineStyledWords(rawText: string): PdfStyledWord[] {
  const cleaned = (rawText || '')
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .trim();
  if (!cleaned) return [];
  const tokenRx = /(\*\*[^*]+\*\*|__[^_]+__|\*[^*\n]+\*)/g;
  const words: PdfStyledWord[] = [];
  let lastIdx = 0;
  let m: RegExpExecArray | null;
  const pushSegment = (seg: string, bold: boolean, italic: boolean) => {
    for (const w of seg.split(/\s+/).filter(Boolean)) {
      words.push({ text: w, bold, italic });
    }
  };
  while ((m = tokenRx.exec(cleaned)) !== null) {
    if (m.index > lastIdx) {
      pushSegment(cleaned.slice(lastIdx, m.index), false, false);
    }
    const tok = m[0];
    if (tok.startsWith('**') && tok.endsWith('**')) {
      pushSegment(tok.slice(2, -2), true, false);
    } else if (tok.startsWith('__') && tok.endsWith('__')) {
      pushSegment(tok.slice(2, -2), false, false);
    } else if (tok.startsWith('*') && tok.endsWith('*')) {
      pushSegment(tok.slice(1, -1), false, true);
    }
    lastIdx = m.index + tok.length;
  }
  if (lastIdx < cleaned.length) {
    pushSegment(cleaned.slice(lastIdx), false, false);
  }
  return words;
}

function breakOversizedToken(
  ctx: CanvasRenderingContext2D,
  token: string,
  maxWidth: number
): string[] {
  if (!token || maxWidth <= 20 || ctx.measureText(token).width <= maxWidth) {
    return [token];
  }
  const chunks: string[] = [];
  let rest = token;
  while (rest.length > 0 && ctx.measureText(rest).width > maxWidth) {
    let fit = 1;
    let lo = 1;
    let hi = rest.length;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (ctx.measureText(rest.slice(0, mid)).width <= maxWidth) {
        fit = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    // Prefer breaking right after a URL slash, hyphen, or underscore within the last 30% of fit
    let cut = Math.max(1, fit);
    if (cut > 6) {
      const minBreak = Math.floor(cut * 0.65);
      for (let i = cut; i >= minBreak; i--) {
        if ('/-_?&=.'.includes(rest[i - 1])) {
          cut = i;
          break;
        }
      }
    }
    chunks.push(rest.slice(0, cut));
    rest = rest.slice(cut);
  }
  if (rest) chunks.push(rest);
  return chunks;
}

function wrapStyledWords(
  ctx: CanvasRenderingContext2D,
  words: PdfStyledWord[],
  maxWidth: number,
  baseFontPx: number,
  fontStack: string,
  firstLineIndentPx = 0
): PdfStyledWord[][] {
  if (words.length === 0) return [];
  const lines: PdfStyledWord[][] = [];
  let currentLine: PdfStyledWord[] = [];
  let currentW = 0;

  const setFontFor = (w: PdfStyledWord) => {
    ctx.font = `${w.italic ? 'italic ' : ''}${w.bold ? '700' : '400'} ${baseFontPx}px ${fontStack}`;
  };

  const measureWord = (w: PdfStyledWord, withLeadingSpace: boolean) => {
    setFontFor(w);
    return ctx.measureText(withLeadingSpace ? ` ${w.text}` : w.text).width;
  };

  for (const w of words) {
    setFontFor(w);
    const pieces = breakOversizedToken(ctx, w.text, maxWidth);
    for (const pieceText of pieces) {
      const pieceWord: PdfStyledWord = {
        text: pieceText,
        bold: w.bold,
        italic: w.italic,
      };
      const limit = lines.length === 0 ? maxWidth - firstLineIndentPx : maxWidth;
      const addW = measureWord(pieceWord, currentLine.length > 0);
      if (currentLine.length === 0 || currentW + addW <= limit) {
        currentLine.push(pieceWord);
        currentW += addW;
      } else {
        lines.push(currentLine);
        currentLine = [pieceWord];
        currentW = measureWord(pieceWord, false);
      }
    }
  }
  if (currentLine.length > 0) lines.push(currentLine);
  return lines;
}

function wrapTextLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  firstLineIndentPx = 0
): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const lines: string[] = [];
  let current = '';

  for (const rawWord of words) {
    const pieces = breakOversizedToken(ctx, rawWord, maxWidth);
    for (const word of pieces) {
      const lineLimit =
        lines.length === 0 ? maxWidth - firstLineIndentPx : maxWidth;
      const candidate = current ? `${current} ${word}` : word;
      if (ctx.measureText(candidate).width <= lineLimit || !current) {
        current = candidate;
      } else {
        lines.push(current);
        current = word;
      }
    }
  }
  if (current) lines.push(current);
  return lines;
}

function createBlankPageCanvas(): {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
} {
  const canvas = document.createElement('canvas');
  canvas.width = CANVAS_W;
  canvas.height = CANVAS_H;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Trình duyệt không hỗ trợ Canvas để tạo tệp PDF.');
  }
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);
  ctx.fillStyle = '#0F172A';
  ctx.textBaseline = 'top';
  return { canvas, ctx };
}

function drawJustifiedLine(
  ctx: CanvasRenderingContext2D,
  line: string,
  x: number,
  y: number,
  targetWidth: number,
  isLastLine: boolean
): void {
  const words = line.split(' ').filter(Boolean);
  if (isLastLine || words.length <= 1) {
    ctx.fillText(line, x, y);
    return;
  }
  const wordsWidth = words.reduce((acc, w) => acc + ctx.measureText(w).width, 0);
  const gap = (targetWidth - wordsWidth) / (words.length - 1);
  if (gap <= 0 || gap > 36) {
    ctx.fillText(line, x, y);
    return;
  }
  let cursorX = x;
  for (let i = 0; i < words.length; i++) {
    ctx.fillText(words[i], cursorX, y);
    cursorX += ctx.measureText(words[i]).width + gap;
  }
}

export async function exportWriterSessionToPdf(
  session: WriterSession
): Promise<string> {
  const fmt = session.format;
  const isVi = session.writingLanguage === 'Vietnamese';
  const cover = fmt.coverPage?.enabled
    ? { ...DEFAULT_COVER_PAGE_CONFIG, ...fmt.coverPage }
    : null;
  const includeToc = fmt.includeTableOfContents ?? true;

  const fontStack = `"${fmt.fontFamily}", "Times New Roman", Arial, sans-serif`;
  const marginPx = Math.round((fmt.marginInch || 1) * 72 * SCALE); // 1in = 144px at 2x
  const contentW = CANVAS_W - marginPx * 2;
  const topY = marginPx;
  const bottomLimitY = CANVAS_H - marginPx - 28;
  const baseFontPx = Math.round((fmt.fontSizePt || 12) * (96 / 72) * SCALE * 0.78);
  const lineHeightPx = Math.round(baseFontPx * (fmt.lineSpacing || 1.5));
  const paraGapPx = Math.round(((fmt.paragraphSpacingAfterPt || 6) + 4) * SCALE * 0.85);
  const firstLineIndentPx = fmt.firstLineIndent ? Math.round(36 * SCALE) : 0;

  const isFullPaperMode =
    session.viewMode === 'full_paper' &&
    Boolean(session.fullPaperOverride?.trim());

  const totalWords = isFullPaperMode
    ? (session.fullPaperOverride || '')
        .trim()
        .split(/\s+/)
        .filter(Boolean).length
    : session.outline.reduce((sum, sec) => {
        const w = sec.content.trim() ? sec.content.trim().split(/\s+/).length : 0;
        return sum + w;
      }, 0);

  const pageCanvases: HTMLCanvasElement[] = [];

  // --- 1. COVER PAGE ---
  if (cover) {
    const { canvas, ctx } = createBlankPageCanvas();
    const f = cover.fields;
    const isModern = cover.templateId === 'modern_executive';

    if (cover.showBorder) {
      ctx.strokeStyle = '#0B2559';
      ctx.lineWidth = 4;
      ctx.strokeRect(marginPx - 24, marginPx - 24, contentW + 48, CANVAS_H - marginPx * 2 + 48);
      ctx.lineWidth = 1.5;
      ctx.strokeRect(marginPx - 14, marginPx - 14, contentW + 28, CANVAS_H - marginPx * 2 + 28);
    } else if (isModern) {
      ctx.fillStyle = '#0B2559';
      ctx.fillRect(marginPx, marginPx, contentW, 10);
      ctx.fillStyle = '#D97706';
      ctx.fillRect(marginPx, CANVAS_H - marginPx - 6, contentW, 6);
    }

    // Top zone
    let cy = marginPx + 36;
    ctx.textAlign = 'center';
    if (f.showUniversity && cover.universityName.trim()) {
      ctx.fillStyle = '#0F172A';
      ctx.font = `700 ${Math.round(13.5 * SCALE)}px ${fontStack}`;
      for (const l of wrapTextLines(ctx, cover.universityName.trim().toUpperCase(), contentW - 40)) {
        ctx.fillText(l, CANVAS_W / 2, cy);
        cy += Math.round(20 * SCALE);
      }
    }
    if (f.showFaculty && cover.facultyName.trim()) {
      ctx.fillStyle = '#334155';
      ctx.font = `600 ${Math.round(12 * SCALE)}px ${fontStack}`;
      for (const l of wrapTextLines(ctx, cover.facultyName.trim().toUpperCase(), contentW - 40)) {
        ctx.fillText(l, CANVAS_W / 2, cy);
        cy += Math.round(18 * SCALE);
      }
    }
    if (f.showDocumentType && cover.documentTypeLabel.trim()) {
      cy += Math.round(36 * SCALE);
      ctx.fillStyle = '#0B2559';
      ctx.font = `700 ${Math.round(13.5 * SCALE)}px ${fontStack}`;
      ctx.fillText(cover.documentTypeLabel.trim().toUpperCase(), CANVAS_W / 2, cy);
    }

    // Middle zone: Topic + Metadata
    let midY = Math.round(CANVAS_H * 0.34);
    if (f.showTopic) {
      ctx.fillStyle = '#0F172A';
      ctx.font = `700 ${Math.round(17.5 * SCALE)}px ${fontStack}`;
      const topicText = (session.topic || session.title || 'ACADEMIC PAPER')
        .trim()
        .replace(/([A-Za-zÀ-ỹ0-9])([“"])(?=[A-Za-zÀ-ỹ0-9])/g, '$1 $2');
      const rawTopicParagraphs = topicText.split(/\r?\n/);
      for (const para of rawTopicParagraphs) {
        const trimmedPara = para.trim();
        if (!trimmedPara) {
          midY += Math.round(14 * SCALE);
          continue;
        }
        const wrapped = wrapTextLines(ctx, trimmedPara, contentW - 60);
        for (const l of wrapped) {
          ctx.fillText(l, CANVAS_W / 2, midY);
          midY += Math.round(25 * SCALE);
        }
      }
    }

    const metaRows: Array<{ label: string; value: string }> = [];
    if (f.showSubject && session.subject.trim()) {
      metaRows.push({
        label: isVi ? 'Môn học / Học phần:' : 'Module / Course:',
        value: session.subject.trim(),
      });
    }
    if (f.showMajor && cover.majorName.trim()) {
      metaRows.push({
        label: isVi ? 'Chuyên ngành:' : 'Programme / Major:',
        value: cover.majorName.trim(),
      });
    }
    if (f.showSupervisor && cover.supervisorName.trim()) {
      metaRows.push({
        label: isVi ? 'Giảng viên hướng dẫn:' : 'Supervisor:',
        value: cover.supervisorName.trim(),
      });
    }
    if (f.showInternshipUnit && cover.internshipUnit.trim()) {
      metaRows.push({
        label: isVi ? 'Đơn vị thực tập:' : 'Host Organization:',
        value: cover.internshipUnit.trim(),
      });
    }
    if (f.showStudentName && cover.studentName.trim()) {
      metaRows.push({
        label: isVi ? 'Sinh viên thực hiện:' : 'Student Name:',
        value: cover.studentName.trim(),
      });
    }
    if (f.showStudentId && cover.studentId.trim()) {
      metaRows.push({
        label: isVi ? 'Mã số sinh viên:' : 'Student ID:',
        value: cover.studentId.trim(),
      });
    }
    if (f.showClassName && cover.className.trim()) {
      metaRows.push({
        label: isVi ? 'Lớp / Khóa:' : 'Class / Cohort:',
        value: cover.className.trim(),
      });
    }
    if (f.showWordCount && totalWords > 0) {
      metaRows.push({
        label: isVi ? 'Tổng số từ:' : 'Word Count:',
        value: `${totalWords.toLocaleString('en-US')} ${isVi ? 'từ' : 'words'}`,
      });
    }

    if (metaRows.length > 0) {
      let metaY = Math.max(midY + Math.round(44 * SCALE), Math.round(CANVAS_H * 0.54));
      const boxLeft = marginPx + 64;
      const labelW = 240;
      const valueMaxW = contentW - 128 - labelW;
      ctx.textAlign = 'left';
      const metaFontPx = Math.round(11.5 * SCALE);
      const metaLineH = Math.round(18 * SCALE);

      for (const row of metaRows) {
        ctx.fillStyle = '#334155';
        ctx.font = `700 ${metaFontPx}px ${fontStack}`;
        ctx.fillText(row.label, boxLeft, metaY);

        ctx.fillStyle = '#0F172A';
        ctx.font = `400 ${metaFontPx}px ${fontStack}`;
        const valLines = wrapTextLines(ctx, row.value, valueMaxW);
        for (let i = 0; i < valLines.length; i++) {
          ctx.fillText(valLines[i], boxLeft + labelW, metaY + i * metaLineH);
        }
        metaY += Math.max(1, valLines.length) * metaLineH + Math.round(6 * SCALE);
      }
    }

    // Bottom zone: Location & Date
    if (f.showSubmissionDate && cover.locationAndDate.trim()) {
      ctx.textAlign = 'center';
      ctx.fillStyle = '#0F172A';
      ctx.font = `700 ${Math.round(12 * SCALE)}px ${fontStack}`;
      ctx.fillText(
        cover.locationAndDate.trim(),
        CANVAS_W / 2,
        CANVAS_H - marginPx - Math.round(34 * SCALE)
      );
    }

    pageCanvases.push(canvas);
  }

  // --- 2. RENDER BODY PAGES FIRST SO WE KNOW EXACT PAGE NUMBERS FOR TABLE OF CONTENTS ---
  const bodyCanvases: HTMLCanvasElement[] = [];
  const tocEntries: Array<{
    title: string;
    level: 1 | 2 | 3;
    bodyPageIndex: number;
  }> = [];

  let current = createBlankPageCanvas();
  let cursorY = topY;

  const commitBodyPage = () => {
    bodyCanvases.push(current.canvas);
    current = createBlankPageCanvas();
    cursorY = topY;
  };

  const ensureSpace = (neededPx: number) => {
    if (cursorY + neededPx > bottomLimitY && cursorY > topY) {
      commitBodyPage();
    }
  };

  let pdfFigureCounter = 0;

  const computePdfTableLayout = (table: ParsedMarkdownTable) => {
    const colCount = Math.max(1, table.headers.length);
    const tableFontPx = Math.max(18, Math.round(baseFontPx * 0.88));
    const cellLineH = Math.round(tableFontPx * 1.35);
    const cellPadX = Math.round(8 * SCALE);
    const cellPadY = Math.round(6 * SCALE);

    current.ctx.font = `700 ${tableFontPx}px ${fontStack}`;
    const colWeights = Array.from({ length: colCount }, (_, cIdx) => {
      const allCells = [
        stripMarkdown(table.headers[cIdx] || ''),
        ...table.rows.map((r) => stripMarkdown(r[cIdx] || '')),
      ];
      const maxLen = Math.max(8, ...allCells.map((txt) => Math.min(48, txt.length)));
      return Math.sqrt(maxLen);
    });
    const totalWeight = colWeights.reduce((a, b) => a + b, 0) || colCount;
    const minColW = Math.min(Math.round(70 * SCALE), Math.floor(contentW / colCount));
    const rawWidths = colWeights.map((w) =>
      Math.max(minColW, Math.floor((w / totalWeight) * contentW))
    );
    const widthSum = rawWidths.reduce((a, b) => a + b, 0);
    const colWidths = rawWidths.map((w, idx) =>
      idx === colCount - 1
        ? Math.max(
            40,
            contentW -
              rawWidths
                .slice(0, -1)
                .reduce((a, b) => a + Math.round((b / widthSum) * contentW), 0)
          )
        : Math.round((w / widthSum) * contentW)
    );

    const layoutRow = (cells: string[], bold: boolean) => {
      current.ctx.font = `${bold ? '700' : '400'} ${tableFontPx}px ${fontStack}`;
      const wrappedCells = cells.map((cell, cIdx) => {
        const clean = stripMarkdown(cell);
        const availW = Math.max(24, colWidths[cIdx] - cellPadX * 2);
        return clean ? wrapTextLines(current.ctx, clean, availW) : [];
      });
      const maxLines = Math.max(1, ...wrappedCells.map((lines) => lines.length));
      const height = maxLines * cellLineH + cellPadY * 2;
      return { wrappedCells, height };
    };

    return { colCount, tableFontPx, cellLineH, cellPadX, cellPadY, colWidths, layoutRow };
  };

  const estimatePdfTableLeadHeight = (table: ParsedMarkdownTable): number => {
    const { layoutRow } = computePdfTableLayout(table);
    const headerH = layoutRow(table.headers, true).height;
    const firstRowH =
      table.rows.length > 0 ? layoutRow(table.rows[0], false).height : 0;
    return Math.round(4 * SCALE) + headerH + firstRowH;
  };

  const drawPdfTable = (table: ParsedMarkdownTable) => {
    const { colCount, tableFontPx, cellLineH, cellPadX, cellPadY, colWidths, layoutRow } =
      computePdfTableLayout(table);

    const drawRow = (cells: string[], isHeader: boolean) => {
      const { wrappedCells, height } = layoutRow(cells, isHeader);
      if (cursorY + height > bottomLimitY && cursorY > topY) {
        commitBodyPage();
        if (!isHeader) {
          // Repeat table header on continued page
          drawRow(table.headers, true);
        }
      }

      // Classic Microsoft Word "Table Grid": pure white cells with crisp black 1px gridlines
      let cellX = marginPx;
      for (let cIdx = 0; cIdx < colCount; cIdx++) {
        const cw = colWidths[cIdx];
        current.ctx.fillStyle = '#FFFFFF';
        current.ctx.fillRect(cellX, cursorY, cw, height);

        current.ctx.strokeStyle = '#111827';
        current.ctx.lineWidth = 1;
        current.ctx.strokeRect(cellX, cursorY, cw, height);

        current.ctx.fillStyle = '#000000';
        current.ctx.font = `${isHeader ? '700' : '400'} ${tableFontPx}px ${fontStack}`;
        const align = table.alignments[cIdx] || 'left';
        current.ctx.textAlign = align;

        const lines = wrappedCells[cIdx];
        let lineY = cursorY + cellPadY;
        for (const ln of lines) {
          const textX =
            align === 'center'
              ? cellX + cw / 2
              : align === 'right'
              ? cellX + cw - cellPadX
              : cellX + cellPadX;
          current.ctx.fillText(ln, textX, lineY);
          lineY += cellLineH;
        }
        cellX += cw;
      }
      current.ctx.textAlign = 'left';
      cursorY += height;
    };

    cursorY += Math.round(4 * SCALE);
    drawRow(table.headers, true);
    for (let rIdx = 0; rIdx < table.rows.length; rIdx++) {
      drawRow(table.rows[rIdx], false);
    }
    cursorY += paraGapPx;
  };

  const drawHeading = (title: string, level: 1 | 2 | 3) => {
    const headingFontPx =
      level === 1
        ? Math.round(baseFontPx * 1.25)
        : level === 2
        ? Math.round(baseFontPx * 1.12)
        : baseFontPx;
    const headingLineH = Math.round(headingFontPx * 1.35);

    current.ctx.font = `700 ${headingFontPx}px ${fontStack}`;
    current.ctx.fillStyle = '#0F172A';
    current.ctx.textAlign = 'left';

    const hLines = wrapTextLines(current.ctx, title, contentW);
    ensureSpace(hLines.length * headingLineH + lineHeightPx * 2);

    // Re-apply font & color after potential page break in ensureSpace
    current.ctx.font = `700 ${headingFontPx}px ${fontStack}`;
    current.ctx.fillStyle = '#0F172A';
    current.ctx.textAlign = 'left';

    tocEntries.push({
      title,
      level,
      bodyPageIndex: bodyCanvases.length,
    });

    if (cursorY > topY) {
      cursorY += Math.round((level === 1 ? 10 : 6) * SCALE);
    }
    for (const hl of hLines) {
      current.ctx.fillText(hl, marginPx, cursorY);
      cursorY += headingLineH;
    }
    cursorY += Math.round((level === 1 ? 6 : 4) * SCALE);
  };

  const renderBodyBlocks = async (
    bodyBlocks: PdfContentBlock[],
    initialIsRefSec: boolean,
    allowDynamicRefSection: boolean
  ) => {
    let activeRefSec = initialIsRefSec;

    for (let bi = 0; bi < bodyBlocks.length; bi++) {
      const block = bodyBlocks[bi];
      if (block.kind === 'table') {
        drawPdfTable(block.table);
        continue;
      }

      const nextBlock = bi + 1 < bodyBlocks.length ? bodyBlocks[bi + 1] : null;
      const followedByTable = nextBlock?.kind === 'table' ? nextBlock.table : null;

      const para = block.text;
      const figTag = parseFigureMarkerTag(para);
      if (figTag) {
        const matchedImg = findSessionImageByTag(session.contextImages, figTag);
        if (!matchedImg) {
          continue;
        }
        {
          pdfFigureCounter += 1;
          const figPrefix =
            session.writingLanguage === 'Vietnamese'
              ? `Hình ${pdfFigureCounter}.`
              : `Figure ${pdfFigureCounter}.`;
          const captionStr = `${figPrefix} ${matchedImg.caption || matchedImg.name}`;
          const captionFontPx = Math.max(18, Math.round(baseFontPx * 0.9));

          try {
            const loaded = await loadHtmlImage(matchedImg.dataUrl);
            const maxDrawW = Math.round(contentW * 0.88);
            const maxDrawH = Math.round(330 * SCALE);
            const natW = Math.max(1, loaded.naturalWidth || matchedImg.width || 800);
            const natH = Math.max(1, loaded.naturalHeight || matchedImg.height || 500);
            const ratio = Math.min(maxDrawW / natW, maxDrawH / natH, 1);
            const drawW = Math.round(natW * ratio);
            const drawH = Math.round(natH * ratio);
            const captionBlockH = Math.round(34 * SCALE);

            ensureSpace(drawH + captionBlockH + Math.round(16 * SCALE));
            cursorY += Math.round(8 * SCALE);
            const drawX = Math.round((CANVAS_W - drawW) / 2);
            current.ctx.drawImage(loaded, drawX, cursorY, drawW, drawH);
            current.ctx.strokeStyle = '#E2E8F0';
            current.ctx.lineWidth = 1;
            current.ctx.strokeRect(drawX, cursorY, drawW, drawH);
            cursorY += drawH + Math.round(16 * SCALE);
          } catch {
            ensureSpace(Math.round(40 * SCALE));
            cursorY += Math.round(6 * SCALE);
          }

          current.ctx.font = `italic ${captionFontPx}px ${fontStack}`;
          current.ctx.fillStyle = '#334155';
          current.ctx.textAlign = 'center';
          const capLines = wrapTextLines(current.ctx, captionStr, contentW);
          for (const cl of capLines) {
            current.ctx.fillText(cl, CANVAS_W / 2, cursorY);
            cursorY += Math.round(captionFontPx * 1.35);
          }
          current.ctx.textAlign = 'left';
          cursorY += paraGapPx;
          continue;
        }
      }

      if (block.headingLevel) {
        if (allowDynamicRefSection) {
          if (isReferencesSectionTitle(para)) {
            activeRefSec = true;
          } else if (block.headingLevel === 1) {
            activeRefSec = false;
          }
        }
        drawHeading(para, block.headingLevel);
        continue;
      }

      if (
        allowDynamicRefSection &&
        para.length <= 65 &&
        para.split(/\s+/).filter(Boolean).length <= 6 &&
        !/[.,;?!]$/.test(para) &&
        isReferencesSectionTitle(para)
      ) {
        activeRefSec = true;
        drawHeading(para, 1);
        continue;
      }

      if (isImplicitNumericSubHeading(para, activeRefSec)) {
        drawHeading(para, 2);
        continue;
      }

      current.ctx.font = `400 ${baseFontPx}px ${fontStack}`;
      current.ctx.fillStyle = '#0F172A';
      current.ctx.textAlign = 'left';

      const hangIndent = activeRefSec ? Math.round(32 * SCALE) : 0;
      const indent0 = activeRefSec ? 0 : firstLineIndentPx;

      // Render References with authentic *italic* book/journal titles (no raw * stripped)
      if (activeRefSec) {
        const styledSource = italicizeBookOrVenueInReference(
          block.rawText || para
        );
        const styledWords = tokenizeInlineStyledWords(styledSource);
        const styledLines = wrapStyledWords(
          current.ctx,
          styledWords,
          contentW - hangIndent,
          baseFontPx,
          fontStack,
          0
        );
        for (let li = 0; li < styledLines.length; li++) {
          ensureSpace(lineHeightPx);
          current.ctx.fillStyle = '#0F172A';
          current.ctx.textAlign = 'left';
          let drawX = marginPx + (li === 0 ? 0 : hangIndent);
          const lineWords = styledLines[li];
          for (let wi = 0; wi < lineWords.length; wi++) {
            const w = lineWords[wi];
            const piece = wi === 0 ? w.text : ` ${w.text}`;
            current.ctx.font = `${w.italic ? 'italic ' : ''}${w.bold ? '700' : '400'} ${baseFontPx}px ${fontStack}`;
            current.ctx.fillText(piece, drawX, cursorY);
            drawX += current.ctx.measureText(piece).width;
          }
          cursorY += lineHeightPx;
        }
        cursorY += paraGapPx;
        continue;
      }

      const hasInlineStyle = Boolean(
        block.rawText && /(\*\*[^*]+\*\*|\*[^*\n]+\*)/.test(block.rawText)
      );

      if (hasInlineStyle && block.rawText) {
        const styledWords = tokenizeInlineStyledWords(block.rawText);
        const styledLines = wrapStyledWords(
          current.ctx,
          styledWords,
          contentW,
          baseFontPx,
          fontStack,
          indent0
        );

        if (followedByTable) {
          const captionTotalH = styledLines.length * lineHeightPx + paraGapPx;
          const tableLeadH = estimatePdfTableLeadHeight(followedByTable);
          ensureSpace(captionTotalH + tableLeadH);
        }

        for (let li = 0; li < styledLines.length; li++) {
          ensureSpace(lineHeightPx);
          current.ctx.fillStyle = '#0F172A';
          current.ctx.textAlign = 'left';
          const lineWords = styledLines[li];
          const xStart = marginPx + (li === 0 ? indent0 : 0);
          const availW = contentW - (li === 0 ? indent0 : 0);
          const isLastLine = li === styledLines.length - 1;

          let extraGap = 0;
          if (
            fmt.textAlign === 'justify' &&
            !followedByTable &&
            !isLastLine &&
            lineWords.length > 1
          ) {
            let naturalW = 0;
            for (let wi = 0; wi < lineWords.length; wi++) {
              const w = lineWords[wi];
              current.ctx.font = `${w.italic ? 'italic ' : ''}${w.bold ? '700' : '400'} ${baseFontPx}px ${fontStack}`;
              naturalW += current.ctx.measureText(
                wi === 0 ? w.text : ` ${w.text}`
              ).width;
            }
            const computed = (availW - naturalW) / (lineWords.length - 1);
            if (computed > 0 && computed <= 28) {
              extraGap = computed;
            }
          }

          let drawX = xStart;
          for (let wi = 0; wi < lineWords.length; wi++) {
            const w = lineWords[wi];
            const piece = wi === 0 ? w.text : ` ${w.text}`;
            current.ctx.font = `${w.italic ? 'italic ' : ''}${w.bold ? '700' : '400'} ${baseFontPx}px ${fontStack}`;
            current.ctx.fillText(piece, drawX, cursorY);
            drawX += current.ctx.measureText(piece).width + extraGap;
          }
          cursorY += lineHeightPx;
        }
        cursorY += paraGapPx;
        continue;
      }

      const pLines = wrapTextLines(
        current.ctx,
        para,
        contentW,
        indent0
      );

      // Keep table captions ("Table 2: ...") glued to the table header + row 1 on the SAME page!
      if (followedByTable) {
        const captionTotalH = pLines.length * lineHeightPx + paraGapPx;
        const tableLeadH = estimatePdfTableLeadHeight(followedByTable);
        ensureSpace(captionTotalH + tableLeadH);
      }

      for (let li = 0; li < pLines.length; li++) {
        ensureSpace(lineHeightPx);
        // Re-apply font & color after potential page break
        current.ctx.font = `400 ${baseFontPx}px ${fontStack}`;
        current.ctx.fillStyle = '#0F172A';
        current.ctx.textAlign = 'left';
        const line = pLines[li];
        const x = marginPx + (li === 0 ? indent0 : 0);
        const availW = contentW - (li === 0 ? indent0 : 0);

        if (fmt.textAlign === 'justify' && !followedByTable) {
          drawJustifiedLine(
            current.ctx,
            line,
            x,
            cursorY,
            availW,
            li === pLines.length - 1
          );
        } else {
          current.ctx.fillText(line, x, cursorY);
        }
        cursorY += lineHeightPx;
      }
      cursorY += paraGapPx;
    }
  };

  if (isFullPaperMode) {
    const { outline: renumSingle } = renumberMarkdownTablesAcrossOutline([
      {
        id: 'full_pdf_override',
        order: 1,
        title: session.topic || 'Full Paper',
        headingLevel: 'h1',
        targetWords: session.targetWordCount,
        guidanceNotes: '',
        content: session.fullPaperOverride || '',
        status: 'completed',
      },
    ]);
    const fullBlocks = parseBodyBlocksForPdf(
      renumSingle[0]?.content || session.fullPaperOverride || ''
    );
    await renderBodyBlocks(fullBlocks, false, true);
  } else {
    const { outline: normalizedOutline } = renumberMarkdownTablesAcrossOutline(
      session.outline
    );
    for (const sec of normalizedOutline) {
      const cleanSecTitle = stripMarkdown(sec.title);
      const isRefSec = isReferencesSectionTitle(cleanSecTitle);
      const secLevel: 1 | 2 | 3 =
        sec.headingLevel === 'h1' ? 1 : sec.headingLevel === 'h2' ? 2 : 3;

      drawHeading(cleanSecTitle, secLevel);

      const cleanBody = stripDuplicateLeadingHeading(
        sec.content || '',
        sec.title || ''
      );
      const bodyBlocks = parseBodyBlocksForPdf(cleanBody);
      await renderBodyBlocks(bodyBlocks, isRefSec, false);
    }
  }

  if (cursorY > topY || bodyCanvases.length === 0) {
    bodyCanvases.push(current.canvas);
  }

  // --- 3. BUILD STANDALONE TABLE OF CONTENTS PAGE(S) WITH EXACT REAL PAGE NUMBERS ---
  const tocCanvases: HTMLCanvasElement[] = [];
  if (includeToc && tocEntries.length > 0) {
    const tocHeadingFontPx = Math.round((fmt.fontSizePt + 2) * SCALE);
    const tocFontPx = Math.round(fmt.fontSizePt * SCALE);
    const tocH3FontPx = Math.round(Math.max(10.5, fmt.fontSizePt - 0.5) * SCALE);
    const tocLineH = Math.round(tocFontPx * 1.45);
    const headingBottomGap = Math.round(36 * SCALE);
    const pageNumReservePx = Math.round(56 * SCALE);

    // Pass 1: Measure wrapped lines & exact standalone TOC page count so bodyPageOffset is 100% exact
    const measurePage = createBlankPageCanvas();
    interface MeasuredTocRow {
      item: { title: string; level: 1 | 2 | 3; bodyPageIndex: number };
      indent: number;
      fontSpec: string;
      fontPx: number;
      lines: string[];
      topGap: number;
      blockH: number;
    }

    const measuredRows: MeasuredTocRow[] = tocEntries.map((item, idx) => {
      const indent =
        item.level === 3
          ? Math.round(48 * SCALE)
          : item.level === 2
          ? Math.round(24 * SCALE)
          : 0;
      const fontPx = item.level === 3 ? tocH3FontPx : tocFontPx;
      const fontSpec =
        item.level === 1
          ? `700 ${fontPx}px ${fontStack}`
          : item.level === 3
          ? `italic 400 ${fontPx}px ${fontStack}`
          : `400 ${fontPx}px ${fontStack}`;
      measurePage.ctx.font = fontSpec;
      const maxTitleW = Math.max(120, contentW - indent - pageNumReservePx);
      const lines = wrapTextLines(measurePage.ctx, item.title, maxTitleW);
      const topGap =
        idx === 0
          ? 0
          : Math.round((item.level === 1 ? 10 : item.level === 2 ? 4 : 3) * SCALE);
      const blockH = topGap + lines.length * tocLineH;
      return { item, indent, fontSpec, fontPx, lines, topGap, blockH };
    });

    let simulatedTocPages = 1;
    let simY = topY + headingBottomGap;
    for (let rIdx = 0; rIdx < measuredRows.length; rIdx++) {
      const row = measuredRows[rIdx];
      const isPageStart =
        (simulatedTocPages === 1 && rIdx === 0) ||
        (simulatedTocPages > 1 && simY === topY);
      const effTopGap = isPageStart ? 0 : row.topGap;
      const neededH = effTopGap + row.lines.length * tocLineH;
      if (simY + neededH > bottomLimitY && !isPageStart) {
        simulatedTocPages += 1;
        simY = topY + row.lines.length * tocLineH;
      } else {
        simY += neededH;
      }
    }

    const bodyPageOffset = (cover ? 1 : 0) + simulatedTocPages + 1;

    // Pass 2: Draw authentic Word standalone TOC page(s)
    let tocPage = createBlankPageCanvas();
    let ty = topY;

    tocPage.ctx.textAlign = 'center';
    tocPage.ctx.fillStyle = '#000000';
    tocPage.ctx.font = `700 ${tocHeadingFontPx}px ${fontStack}`;
    tocPage.ctx.fillText(
      isVi ? 'MỤC LỤC' : 'TABLE OF CONTENTS',
      CANVAS_W / 2,
      ty
    );
    ty += headingBottomGap;

    for (let rIdx = 0; rIdx < measuredRows.length; rIdx++) {
      const row = measuredRows[rIdx];
      const isPageStart =
        (tocCanvases.length === 0 && rIdx === 0) ||
        (tocCanvases.length > 0 && ty === topY);
      const effTopGap = isPageStart ? 0 : row.topGap;
      const neededH = effTopGap + row.lines.length * tocLineH;
      if (ty + neededH > bottomLimitY && !isPageStart) {
        tocCanvases.push(tocPage.canvas);
        tocPage = createBlankPageCanvas();
        ty = topY;
      } else {
        ty += effTopGap;
      }

      const titleX = marginPx + row.indent;
      tocPage.ctx.font = row.fontSpec;
      tocPage.ctx.fillStyle = '#000000';
      tocPage.ctx.textAlign = 'left';

      for (let li = 0; li < row.lines.length; li++) {
        tocPage.ctx.fillText(row.lines[li], titleX, ty + li * tocLineH);
      }

      const lastLineIdx = row.lines.length - 1;
      const lastLineY = ty + lastLineIdx * tocLineH;
      const lastLineTextW = tocPage.ctx.measureText(
        row.lines[lastLineIdx] || ''
      ).width;

      // Crisp regular-weight right-aligned page number in the exact same document font
      const pageNumStr = String(bodyPageOffset + row.item.bodyPageIndex);
      const regularFontSpec = `400 ${row.fontPx}px ${fontStack}`;
      tocPage.ctx.font = regularFontSpec;
      tocPage.ctx.fillStyle = '#000000';
      const pageNumW = tocPage.ctx.measureText(pageNumStr).width;
      const pageNumX = CANVAS_W - marginPx - pageNumW;
      tocPage.ctx.fillText(pageNumStr, pageNumX, lastLineY);

      // Authentic baseline Word dot leaders spanning from end of final title line to page number
      const dotsStartX = titleX + lastLineTextW + Math.round(8 * SCALE);
      const dotsEndX = pageNumX - Math.round(8 * SCALE);
      if (dotsEndX > dotsStartX + Math.round(8 * SCALE)) {
        const dotStep = Math.round(6 * SCALE);
        const dotRadius = Math.max(1, Math.round(0.95 * SCALE));
        const dotBaselineY = lastLineY + Math.round(row.fontPx * 0.78);
        tocPage.ctx.fillStyle = '#404040';
        for (let dx = dotsStartX; dx <= dotsEndX; dx += dotStep) {
          tocPage.ctx.beginPath();
          tocPage.ctx.arc(dx, dotBaselineY, dotRadius, 0, Math.PI * 2);
          tocPage.ctx.fill();
        }
      }

      ty += row.lines.length * tocLineH;
    }

    tocCanvases.push(tocPage.canvas);
  }

  // Assemble all pages & stamp clean centered page numbers on non-cover pages
  const allCanvases = [...pageCanvases, ...tocCanvases, ...bodyCanvases];
  if (fmt.includePageNumbers !== false) {
    for (let idx = 0; idx < allCanvases.length; idx++) {
      if (cover && idx === 0) continue; // No page number on cover page
      const ctx = allCanvases[idx].getContext('2d');
      if (!ctx) continue;
      ctx.textAlign = 'center';
      ctx.fillStyle = '#64748B';
      ctx.font = `400 ${Math.round(10 * SCALE)}px ${fontStack}`;
      ctx.fillText(
        String(idx + 1),
        CANVAS_W / 2,
        CANVAS_H - Math.round(marginPx * 0.55)
      );
    }
  }

  // --- 4. PACK INTO A REAL .PDF FILE VIA PDF-LIB & DOWNLOAD DIRECTLY ---
  const pdfDoc = await PDFDocument.create();
  pdfDoc.setTitle(
    (session.topic || session.title || 'Academic Paper')
      .trim()
      .replace(/([A-Za-zÀ-ỹ0-9])([“"])(?=[A-Za-zÀ-ỹ0-9])/g, '$1 $2')
  );
  pdfDoc.setCreator('AssignMart Academic Studio');

  for (const pageCanvas of allCanvases) {
    const jpegDataUrl = pageCanvas.toDataURL('image/jpeg', 0.92);
    const base64 = jpegDataUrl.split(',')[1];
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    const embeddedImg = await pdfDoc.embedJpg(bytes);
    const pdfPage = pdfDoc.addPage([A4_PT_W, A4_PT_H]);
    pdfPage.drawImage(embeddedImg, {
      x: 0,
      y: 0,
      width: A4_PT_W,
      height: A4_PT_H,
    });
  }

  const pdfBytes = await pdfDoc.save();
  const blob = new Blob([new Uint8Array(pdfBytes)], { type: 'application/pdf' });
  const safeBaseName = (
    session.linkedOrderCode
      ? `${session.linkedOrderCode}_${session.topic || session.title}`
      : session.topic || session.title || 'AssignMart_Paper'
  )
    .replace(/[^a-zA-Z0-9À-ỹ_\- ]/g, '')
    .trim()
    .replace(/\s+/g, '_')
    .slice(0, 64);
  const fileName = `${safeBaseName || 'AssignMart_Paper'}.pdf`;

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 3000);

  return fileName;
}
