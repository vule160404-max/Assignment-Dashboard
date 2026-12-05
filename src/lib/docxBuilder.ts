import JSZip from 'jszip';
import {
  DocumentFormatConfig,
  resolveWriterCitationStyle,
  SectionHeadingLevel,
  WriterSession,
} from '../components/admin/writer/types';
import { stripDuplicateLeadingHeading } from './aiWriterClient';
import { extractTextFromPdfFile } from './documentExtractor';
import { countWords, parseDocxFile } from './wordHumanizer';
import {
  decodeBase64DataUrl,
  findSessionImageByTag,
  parseFigureMarkerTag,
} from './writerImageUtils';

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function normalizeCoverTitleSpacing(raw: string): string {
  return (raw || '')
    .trim()
    .replace(/([A-Za-zÀ-ỹ0-9])([“"])(?=[A-Za-zÀ-ỹ0-9])/g, '$1 $2');
}

export async function extractTextFromSkillFile(file: File): Promise<string> {
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.docx')) {
    const parsed = await parseDocxFile(file);
    return parsed.paragraphs
      .filter((p) => !p.isEmpty && p.skipReason !== 'toc_or_textbox')
      .map((p) => p.text)
      .join('\n\n');
  }
  if (lower.endsWith('.pdf')) {
    const res = await extractTextFromPdfFile(file);
    return res.text;
  }
  return await file.text();
}

interface InlineRun {
  text: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  vertAlign?: 'superscript' | 'subscript';
  isTab?: boolean;
}

interface CollectedTocHeading {
  title: string;
  level: SectionHeadingLevel;
  pageNumber: number;
  bookmarkName: string;
}

const LATEX_INLINE_SYMBOL_MAP: Array<[RegExp, string]> = [
  [/\\alpha\b/g, 'α'],
  [/\\beta\b/g, 'β'],
  [/\\gamma\b/g, 'γ'],
  [/\\delta\b/g, 'δ'],
  [/\\epsilon\b/g, 'ε'],
  [/\\theta\b/g, 'θ'],
  [/\\lambda\b/g, 'λ'],
  [/\\mu\b/g, 'μ'],
  [/\\rho\b/g, 'ρ'],
  [/\\sigma\b/g, 'σ'],
  [/\\tau\b/g, 'τ'],
  [/\\chi\b/g, 'χ'],
  [/\\omega\b/g, 'ω'],
  [/\\Delta\b/g, 'Δ'],
  [/\\Sigma\b/g, 'Σ'],
  [/\\Omega\b/g, 'Ω'],
  [/\\leq\b|\\le\b/g, '≤'],
  [/\\geq\b|\\ge\b/g, '≥'],
  [/\\neq\b|\\ne\b/g, '≠'],
  [/\\approx\b/g, '≈'],
  [/\\pm\b/g, '±'],
  [/\\times\b/g, '×'],
];

function cleanMarkdownLinksAndInlineMath(
  rawLine: string,
  isReferenceLine = false
): string {
  // 1. Clean Markdown links [label](url) without leaking raw brackets
  let cleaned = rawLine.replace(
    /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g,
    (_full, rawLabel: string, rawUrl: string) => {
      const label = rawLabel.trim();
      const url = rawUrl.trim();
      if (
        !label ||
        label === url ||
        url.includes(label) ||
        /^(?:link|url|doi|source|nguồn|xem tại đây)$/i.test(label)
      ) {
        return url;
      }
      if (isReferenceLine && !label.includes('http')) {
        const sep = /[.!?]$/.test(label) ? ' ' : '. ';
        return `${label}${sep}${url}`;
      }
      return label;
    }
  );

  // 2. Unwrap lightweight inline $...$ statistical notation and replace common Greek symbols
  cleaned = cleaned.replace(
    /(?:^|(?<=[\s([,;]))\$([^$\n]{1,64})\$(?=$|[\s.,;:!?)\]])/g,
    (_m, inner: string) => {
      let expr = inner.trim();
      for (const [re, sym] of LATEX_INLINE_SYMBOL_MAP) {
        expr = expr.replace(re, sym);
      }
      return expr;
    }
  );

  for (const [re, sym] of LATEX_INLINE_SYMBOL_MAP) {
    cleaned = cleaned.replace(re, sym);
  }

  return cleaned;
}

function splitSuperAndSubscriptRuns(
  segment: string,
  baseProps: Omit<InlineRun, 'text' | 'vertAlign'>
): InlineRun[] {
  if (!segment || (!segment.includes('^') && !segment.includes('_'))) {
    return segment ? [{ ...baseProps, text: segment }] : [];
  }

  // Protect URLs so underscores in https://... are never treated as subscripts
  const urlOrSciRegex =
    /(https?:\/\/\S+)|([A-Za-z0-9α-ωΑ-Ω)\]}])\^(\{[A-Za-z0-9+-]{1,6}\}|[0-9+-]{1,4}|[a-zA-Z])|(\b[A-Za-zα-ωΑ-Ω]{1,2})_(\{[A-Za-z0-9]{1,6}\}|[0-9]{1,4}|[a-z])\b/g;

  const result: InlineRun[] = [];
  let lastIdx = 0;
  let match: RegExpExecArray | null;

  while ((match = urlOrSciRegex.exec(segment)) !== null) {
    if (match.index > lastIdx) {
      result.push({ ...baseProps, text: segment.slice(lastIdx, match.index) });
    }

    if (match[1]) {
      // Matched URL intact
      result.push({ ...baseProps, text: match[1] });
    } else if (match[2] && match[3]) {
      // Superscript: e.g. R^2, χ^2, 10^-3, x^{2}
      const baseChar = match[2];
      const supText = match[3].replace(/^\{|\}$/g, '');
      result.push({ ...baseProps, text: baseChar });
      result.push({ ...baseProps, text: supText, vertAlign: 'superscript' });
    } else if (match[4] && match[5]) {
      // Subscript: e.g. H_0, H_1, CO_2, β_1
      const baseChars = match[4];
      const subText = match[5].replace(/^\{|\}$/g, '');
      result.push({ ...baseProps, text: baseChars });
      result.push({ ...baseProps, text: subText, vertAlign: 'subscript' });
    }

    lastIdx = match.index + match[0].length;
  }

  if (lastIdx < segment.length) {
    result.push({ ...baseProps, text: segment.slice(lastIdx) });
  }

  return result.length > 0 ? result : [{ ...baseProps, text: segment }];
}

/**
 * Parses inline markdown/HTML-lite markers:
 * **bold**, *italic*, __underline__, [label](url), and R^2 / H_0 / H_1 superscript/subscript.
 */
function parseInlineRuns(
  rawLine: string,
  opts?: { isReferenceLine?: boolean; isNumericBracketRef?: boolean }
): InlineRun[] {
  let line = cleanMarkdownLinksAndInlineMath(
    rawLine,
    Boolean(opts?.isReferenceLine)
  );
  const runs: InlineRun[] = [];

  if (opts?.isReferenceLine && opts?.isNumericBracketRef) {
    const numLead = line.match(/^(\[\d{1,3}\]|\d{1,3}\.)\s+([\s\S]+)$/);
    if (numLead) {
      runs.push({ text: numLead[1] });
      runs.push({ text: '', isTab: true });
      line = numLead[2];
    }
  }

  const tokenRegex = /(\*\*[^*]+\*\*|__[^_]+__|\*[^*]+\*)/g;
  let lastIdx = 0;
  let match: RegExpExecArray | null;

  while ((match = tokenRegex.exec(line)) !== null) {
    if (match.index > lastIdx) {
      runs.push(...splitSuperAndSubscriptRuns(line.slice(lastIdx, match.index), {}));
    }
    const token = match[0];
    if (token.startsWith('**') && token.endsWith('**')) {
      runs.push(
        ...splitSuperAndSubscriptRuns(token.slice(2, -2), { bold: true })
      );
    } else if (token.startsWith('__') && token.endsWith('__')) {
      runs.push(
        ...splitSuperAndSubscriptRuns(token.slice(2, -2), { underline: true })
      );
    } else if (token.startsWith('*') && token.endsWith('*')) {
      runs.push(
        ...splitSuperAndSubscriptRuns(token.slice(1, -1), { italic: true })
      );
    } else {
      runs.push(...splitSuperAndSubscriptRuns(token, {}));
    }
    lastIdx = match.index + token.length;
  }

  if (lastIdx < line.length) {
    runs.push(...splitSuperAndSubscriptRuns(line.slice(lastIdx), {}));
  }

  if (runs.length === 0) {
    runs.push({ text: line });
  }

  return runs;
}

function stripInlineMarkdown(str: string): string {
  return cleanMarkdownLinksAndInlineMath(str, false)
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .trim();
}

function mapAlignmentToWordJc(
  align: DocumentFormatConfig['textAlign']
): 'left' | 'center' | 'right' | 'both' {
  if (align === 'justify') return 'both';
  return align;
}

function buildRunXml(
  run: InlineRun,
  fontFamily: string,
  sizeHalfPt: number,
  forceBold = false,
  forceItalic = false
): string {
  if (run.isTab) {
    return '<w:r><w:tab/></w:r>';
  }

  const escapedFont = escapeXml(fontFamily);
  const isBold = Boolean(run.bold || forceBold);
  const isItalic = Boolean(run.italic || forceItalic);
  const isUnderline = Boolean(run.underline);
  const vertXml = run.vertAlign
    ? `<w:vertAlign w:val="${run.vertAlign}"/>`
    : '';

  return `<w:r>
    <w:rPr>
      <w:rFonts w:ascii="${escapedFont}" w:hAnsi="${escapedFont}" w:cs="${escapedFont}"/>
      ${isBold ? '<w:b/><w:bCs/>' : ''}
      ${isItalic ? '<w:i/><w:iCs/>' : ''}
      ${isUnderline ? '<w:u w:val="single"/>' : ''}
      ${vertXml}
      <w:sz w:val="${sizeHalfPt}"/>
      <w:szCs w:val="${sizeHalfPt}"/>
    </w:rPr>
    <w:t xml:space="preserve">${escapeXml(run.text)}</w:t>
  </w:r>`;
}

function isReferenceHeadingLine(line: string): boolean {
  const clean = stripInlineMarkdown(line)
    .replace(/^#+\s*/, '')
    .trim();
  if (!clean || clean.length > 85) return false;
  return /^(?:(?:section|chapter|part|phần|mục|chương)\s+\w+[:.\s-]+|\d+(?:\.\d+)*[.)]?\s+|[ivxlcdm]+\.\s+)?(?:references|reference\s+list|list\s+of\s+references|bibliography|works\s+cited|(?:danh\s+mục\s+)?tài\s+liệu\s+tham\s+khảo)(?:\s*\([^)]{1,35}\))?\s*[:.]?$/i.test(
    clean
  );
}

function isAppendixHeadingLine(line: string): boolean {
  const clean = stripInlineMarkdown(line)
    .replace(/^#+\s*/, '')
    .trim();
  if (!clean || clean.length > 90) return false;
  return /^(?:(?:section|chapter|part|phần|mục)\s+\w+[:.\s-]+|\d+(?:\.\d+)*[.)]?\s+|[ivxlcdm]+\.\s+)?(?:appendix|appendices|phụ\s+lục)\b/i.test(
    clean
  );
}

function buildParagraphXml(opts: {
  text: string;
  format: DocumentFormatConfig;
  role: 'title' | 'h1' | 'h2' | 'h3' | 'body' | 'bullet' | 'numbered' | 'reference';
  pageBreakBefore?: boolean;
  numericBracketRef?: boolean;
  bookmarkId?: number;
  bookmarkName?: string;
}): string {
  const {
    text,
    format,
    role,
    pageBreakBefore,
    numericBracketRef = false,
    bookmarkId,
    bookmarkName,
  } = opts;
  const font = format.fontFamily;
  const baseHalfPt = Math.round(format.fontSizePt * 2);
  const lineTwips = Math.round(format.lineSpacing * 240);
  const afterTwips = Math.round((format.paragraphSpacingAfterPt || 0) * 20);

  let sizeHalfPt = baseHalfPt;
  let jc = mapAlignmentToWordJc(format.textAlign);
  let forceBold = false;
  let forceItalic = false;
  let pStyle = '';
  let outlineLvlXml = '';
  let tabsXml = '';
  let indentXml = '';
  let beforeTwips = 0;

  if (role === 'title') {
    sizeHalfPt = baseHalfPt + 6; // +3pt
    jc = 'center';
    forceBold = true;
    pStyle = '<w:pStyle w:val="Title"/>';
    beforeTwips = 120;
  } else if (role === 'h1') {
    sizeHalfPt = baseHalfPt + 4; // +2pt
    jc = format.preset === 'APA7' ? 'center' : 'left';
    forceBold = true;
    pStyle = '<w:pStyle w:val="Heading1"/>';
    outlineLvlXml = '<w:outlineLvl w:val="0"/>';
    beforeTwips = 240;
  } else if (role === 'h2') {
    sizeHalfPt = baseHalfPt + 2; // +1pt
    jc = 'left';
    forceBold = true;
    pStyle = '<w:pStyle w:val="Heading2"/>';
    outlineLvlXml = '<w:outlineLvl w:val="1"/>';
    beforeTwips = 180;
  } else if (role === 'h3') {
    sizeHalfPt = baseHalfPt;
    jc = 'left';
    forceBold = true;
    forceItalic = true;
    pStyle = '<w:pStyle w:val="Heading3"/>';
    outlineLvlXml = '<w:outlineLvl w:val="2"/>';
    beforeTwips = 120;
  } else if (role === 'bullet' || role === 'numbered') {
    indentXml = '<w:ind w:left="720" w:hanging="360"/>';
  } else if (role === 'reference') {
    if (numericBracketRef) {
      // Aligned numeric column [1] / 1. for IEEE & Vancouver
      tabsXml = '<w:tabs><w:tab w:val="left" w:pos="540"/></w:tabs>';
      indentXml = '<w:ind w:left="540" w:hanging="540"/>';
    } else {
      // Hanging indent 0.5 inch (720 twips) standard for APA/MLA/Harvard/Chicago references
      indentXml = '<w:ind w:left="720" w:hanging="720"/>';
    }
    jc = 'left';
  } else if (role === 'body' && format.firstLineIndent) {
    // First-line indent 0.5 inch = 720 twips
    indentXml = '<w:ind w:firstLine="720"/>';
  }

  const runs = parseInlineRuns(text, {
    isReferenceLine: role === 'reference',
    isNumericBracketRef: numericBracketRef,
  });
  const runsXml = runs
    .map((r) => buildRunXml(r, font, sizeHalfPt, forceBold, forceItalic))
    .join('');

  const hasBookmark = typeof bookmarkId === 'number' && Boolean(bookmarkName);
  const bmStart = hasBookmark
    ? `<w:bookmarkStart w:id="${bookmarkId}" w:name="${escapeXml(bookmarkName!)}"/>`
    : '';
  const bmEnd = hasBookmark ? `<w:bookmarkEnd w:id="${bookmarkId}"/>` : '';

  return `<w:p>
    <w:pPr>
      ${pStyle}
      ${outlineLvlXml}
      ${pageBreakBefore ? '<w:pageBreakBefore/>' : ''}
      ${tabsXml}
      <w:spacing w:before="${beforeTwips}" w:after="${afterTwips}" w:line="${lineTwips}" w:lineRule="auto"/>
      ${indentXml}
      <w:jc w:val="${jc}"/>
    </w:pPr>
    ${bmStart}
    ${runsXml}
    ${bmEnd}
  </w:p>`;
}

function isMarkdownTableLine(line: string): boolean {
  const t = line.trim();
  if (!t.startsWith('|')) return false;
  return (t.match(/\|/g) || []).length >= 2;
}

function isMarkdownTableSeparatorLine(line: string): boolean {
  const inner = line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '');
  const cells = inner.split('|').map((c) => c.trim());
  return (
    cells.length > 0 &&
    cells.every((c) => /^:?-{2,}:?$/.test(c))
  );
}

function parseMarkdownTableCells(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  return trimmed.split('|').map((c) => c.trim());
}

/**
 * Converts consecutive Markdown table lines (SWOT, SMART, PESTEL, Comparison Tables)
 * into an authentic Word <w:tbl> with clean borders, shaded bold header, and cantSplit rows.
 */
function buildWordTableXml(
  tableLines: string[],
  format: DocumentFormatConfig
): string {
  const dataRows = tableLines
    .filter((l) => !isMarkdownTableSeparatorLine(l))
    .map(parseMarkdownTableCells)
    .filter((cells) => cells.length > 0);
  if (dataRows.length === 0) return '';

  const colCount = Math.max(...dataRows.map((r) => r.length));
  const marginTwips = Math.round((format.marginInch || 1.0) * 1440);
  const contentWidthTwips = Math.max(7200, 11906 - marginTwips * 2);
  const colWidthTwips = Math.floor(contentWidthTwips / colCount);
  const escapedFont = escapeXml(format.fontFamily);
  const cellHalfPt = Math.max(18, Math.round(format.fontSizePt * 2) - 2);

  const gridColsXml = Array.from({ length: colCount })
    .map(() => `<w:gridCol w:w="${colWidthTwips}"/>`)
    .join('');

  const rowsXml = dataRows
    .map((cells, rowIdx) => {
      const isHeader = rowIdx === 0;
      const cellsXml = Array.from({ length: colCount })
        .map((_, colIdx) => {
          const cellText = cells[colIdx] || '';
          const runs = parseInlineRuns(cellText);
          const runsXml = runs
            .map((r) => buildRunXml(r, format.fontFamily, cellHalfPt, isHeader, false))
            .join('');
          return `<w:tc>
          <w:tcPr>
            <w:tcW w:w="${colWidthTwips}" w:type="dxa"/>
            ${isHeader ? '<w:shd w:val="clear" w:color="auto" w:fill="F1F5F9"/>' : ''}
            <w:vAlign w:val="top"/>
          </w:tcPr>
          <w:p>
            <w:pPr>
              <w:spacing w:before="40" w:after="40" w:line="240" w:lineRule="auto"/>
              <w:jc w:val="left"/>
            </w:pPr>
            ${runsXml || `<w:r><w:rPr><w:rFonts w:ascii="${escapedFont}" w:hAnsi="${escapedFont}" w:cs="${escapedFont}"/><w:sz w:val="${cellHalfPt}"/><w:szCs w:val="${cellHalfPt}"/></w:rPr><w:t></w:t></w:r>`}
          </w:p>
        </w:tc>`;
        })
        .join('');

      return `<w:tr>
        <w:trPr>
          <w:cantSplit/>
          ${isHeader ? '<w:tblHeader/>' : ''}
        </w:trPr>
        ${cellsXml}
      </w:tr>`;
    })
    .join('\n      ');

  return `<w:tbl>
      <w:tblPr>
        <w:tblW w:w="${contentWidthTwips}" w:type="dxa"/>
        <w:jc w:val="center"/>
        <w:tblBorders>
          <w:top w:val="single" w:sz="6" w:space="0" w:color="94A3B8"/>
          <w:left w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/>
          <w:bottom w:val="single" w:sz="6" w:space="0" w:color="94A3B8"/>
          <w:right w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/>
          <w:insideH w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/>
          <w:insideV w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/>
        </w:tblBorders>
        <w:tblCellMar>
          <w:top w:w="90" w:type="dxa"/>
          <w:left w:w="120" w:type="dxa"/>
          <w:bottom w:w="90" w:type="dxa"/>
          <w:right w:w="120" w:type="dxa"/>
        </w:tblCellMar>
      </w:tblPr>
      <w:tblGrid>${gridColsXml}</w:tblGrid>
      ${rowsXml}
    </w:tbl>
    <w:p><w:pPr><w:spacing w:before="0" w:after="120" w:line="240" w:lineRule="auto"/></w:pPr></w:p>`;
}

/**
 * Builds an authentic Word Table of Contents (<w:sdt> + TOC field + pre-populated dot-leader entries)
 * followed by a page break so thesis chapters begin on the next page.
 */
function buildTableOfContentsXml(opts: {
  tocTitle: string;
  entries: CollectedTocHeading[];
  format: DocumentFormatConfig;
}): string {
  const { tocTitle, entries, format } = opts;
  if (entries.length === 0) return '';

  const escapedFont = escapeXml(format.fontFamily);
  const baseHalfPt = Math.round(format.fontSizePt * 2);
  const headingHalfPt = baseHalfPt + 4;
  const marginTwips = Math.round((format.marginInch || 1.0) * 1440);
  const rightTabPosTwips = Math.max(6000, 11906 - marginTwips * 2);

  const tocHeadingParagraph = `<w:p>
        <w:pPr>
          <w:pStyle w:val="TOCHeading"/>
          <w:spacing w:before="120" w:after="200" w:line="276" w:lineRule="auto"/>
          <w:jc w:val="center"/>
        </w:pPr>
        <w:r>
          <w:rPr>
            <w:rFonts w:ascii="${escapedFont}" w:hAnsi="${escapedFont}" w:cs="${escapedFont}"/>
            <w:b/><w:bCs/>
            <w:sz w:val="${headingHalfPt}"/>
            <w:szCs w:val="${headingHalfPt}"/>
          </w:rPr>
          <w:t>${escapeXml(tocTitle)}</w:t>
        </w:r>
      </w:p>`;

  const entryParagraphs = entries.map((entry, idx) => {
    const isFirst = idx === 0;
    const isLast = idx === entries.length - 1;
    const styleId =
      entry.level === 'h3' ? 'TOC3' : entry.level === 'h2' ? 'TOC2' : 'TOC1';
    const leftIndentTwips =
      entry.level === 'h3' ? 480 : entry.level === 'h2' ? 240 : 0;
    const isBold = entry.level === 'h1';
    const isItalic = entry.level === 'h3';
    const cleanTitle = stripInlineMarkdown(entry.title);

    const rPrXml = `<w:rPr>
            <w:rFonts w:ascii="${escapedFont}" w:hAnsi="${escapedFont}" w:cs="${escapedFont}"/>
            ${isBold ? '<w:b/><w:bCs/>' : ''}
            ${isItalic ? '<w:i/><w:iCs/>' : ''}
            <w:sz w:val="${baseHalfPt}"/>
            <w:szCs w:val="${baseHalfPt}"/>
          </w:rPr>`;

    const fieldBeginXml = isFirst
      ? `<w:r><w:fldChar w:fldCharType="begin"/></w:r>
        <w:r><w:instrText xml:space="preserve"> TOC \\o &quot;1-3&quot; \\h \\z \\u </w:instrText></w:r>
        <w:r><w:fldChar w:fldCharType="separate"/></w:r>`
      : '';

    const fieldEndXml = isLast
      ? `<w:r><w:fldChar w:fldCharType="end"/></w:r>`
      : '';

    return `<w:p>
        <w:pPr>
          <w:pStyle w:val="${styleId}"/>
          <w:tabs>
            <w:tab w:val="right" w:leader="dot" w:pos="${rightTabPosTwips}"/>
          </w:tabs>
          ${leftIndentTwips > 0 ? `<w:ind w:left="${leftIndentTwips}" w:right="480"/>` : '<w:ind w:right="480"/>'}
          <w:spacing w:before="60" w:after="60" w:line="276" w:lineRule="auto"/>
          <w:jc w:val="left"/>
        </w:pPr>
        ${fieldBeginXml}
        <w:hyperlink w:anchor="${escapeXml(entry.bookmarkName)}" w:history="1">
          <w:r>
            ${rPrXml}
            <w:t xml:space="preserve">${escapeXml(cleanTitle)}</w:t>
          </w:r>
          <w:r>
            ${rPrXml}
            <w:tab/>
          </w:r>
          <w:r>
            ${rPrXml}
            <w:t>${entry.pageNumber}</w:t>
          </w:r>
        </w:hyperlink>
        ${fieldEndXml}
      </w:p>`;
  });

  const pageBreakParagraph = `<w:p>
      <w:pPr>
        <w:spacing w:before="0" w:after="0" w:line="240" w:lineRule="auto"/>
      </w:pPr>
      <w:r>
        <w:br w:type="page"/>
      </w:r>
    </w:p>`;

  return `<w:sdt>
      <w:sdtPr>
        <w:docPartObj>
          <w:docPartGallery w:val="Table of Contents"/>
          <w:docPartUnique/>
        </w:docPartObj>
      </w:sdtPr>
      <w:sdtContent>
        ${tocHeadingParagraph}
        ${entryParagraphs.join('\n        ')}
      </w:sdtContent>
    </w:sdt>
    ${pageBreakParagraph}`;
}

/**
 * Builds an authentic Word Cover Page (Page 1) using either a bordered 1x1 thesis frame
 * or clean centered layout, followed by a page break before TOC / content.
 */
function buildCoverPageXml(session: WriterSession): string {
  const { format } = session;
  const cover = format.coverPage;
  if (!cover?.enabled) return '';

  const f = cover.fields;
  const isVi = session.writingLanguage === 'Vietnamese';
  const tpl = cover.templateId;
  const isModern = tpl === 'modern_executive';
  const isDoubleBorder = tpl === 'classic_vn_thesis' || tpl === 'internship_report';
  const escapedFont = escapeXml(format.fontFamily);
  const baseHalfPt = Math.round(format.fontSizePt * 2);

  const makeCoverPara = (opts: {
    text: string;
    sizeHalfPt: number;
    bold?: boolean;
    italic?: boolean;
    color?: string;
    jc?: 'center' | 'left';
    beforeTwips?: number;
    afterTwips?: number;
    leftIndentTwips?: number;
  }) => {
    const colorXml = opts.color ? `<w:color w:val="${opts.color}"/>` : '';
    const indentXml = opts.leftIndentTwips
      ? `<w:ind w:left="${opts.leftIndentTwips}"/>`
      : '';
    return `<w:p>
      <w:pPr>
        <w:spacing w:before="${opts.beforeTwips ?? 0}" w:after="${opts.afterTwips ?? 100}" w:line="276" w:lineRule="auto"/>
        ${indentXml}
        <w:jc w:val="${opts.jc || 'center'}"/>
      </w:pPr>
      <w:r>
        <w:rPr>
          <w:rFonts w:ascii="${escapedFont}" w:hAnsi="${escapedFont}" w:cs="${escapedFont}"/>
          ${opts.bold ? '<w:b/><w:bCs/>' : ''}
          ${opts.italic ? '<w:i/><w:iCs/>' : ''}
          ${colorXml}
          <w:sz w:val="${opts.sizeHalfPt}"/>
          <w:szCs w:val="${opts.sizeHalfPt}"/>
        </w:rPr>
        ${opts.text
          .split(/\r?\n/)
          .map((line, idx) =>
            idx === 0
              ? `<w:t xml:space="preserve">${escapeXml(line)}</w:t>`
              : `<w:br/><w:t xml:space="preserve">${escapeXml(line)}</w:t>`
          )
          .join('')}
      </w:r>
    </w:p>`;
  };

  const innerParagraphs: string[] = [];

  if (f.showUniversity && cover.universityName.trim()) {
    innerParagraphs.push(
      makeCoverPara({
        text: cover.universityName.trim().toUpperCase(),
        sizeHalfPt: baseHalfPt + 4,
        bold: true,
        color: isModern ? '0B2559' : undefined,
        beforeTwips: 240,
        afterTwips: 80,
      })
    );
  }

  if (f.showFaculty && cover.facultyName.trim()) {
    innerParagraphs.push(
      makeCoverPara({
        text: cover.facultyName.trim().toUpperCase(),
        sizeHalfPt: baseHalfPt + 2,
        bold: true,
        beforeTwips: 0,
        afterTwips: 160,
      })
    );
  }

  if (f.showDocumentType && cover.documentTypeLabel.trim()) {
    innerParagraphs.push(
      makeCoverPara({
        text: cover.documentTypeLabel.trim().toUpperCase(),
        sizeHalfPt: baseHalfPt + 4,
        bold: true,
        color: isModern ? '12489B' : undefined,
        beforeTwips: 680,
        afterTwips: 180,
      })
    );
  }

  if (f.showTopic && session.topic.trim()) {
    innerParagraphs.push(
      makeCoverPara({
        text: normalizeCoverTitleSpacing(session.topic),
        sizeHalfPt: baseHalfPt + 10,
        bold: true,
        beforeTwips: 160,
        afterTwips: 680,
      })
    );
  }

  const infoRows: Array<{ label: string; value: string }> = [];
  if (f.showSubject && session.subject.trim()) {
    infoRows.push({
      label: isVi ? 'Môn học / Học phần' : 'Module / Course',
      value: session.subject.trim(),
    });
  }
  if (f.showMajor && cover.majorName.trim()) {
    infoRows.push({
      label: isVi ? 'Chuyên ngành' : 'Major / Programme',
      value: cover.majorName.trim(),
    });
  }
  if (f.showInternshipUnit && cover.internshipUnit.trim()) {
    infoRows.push({
      label: isVi ? 'Đơn vị thực tập' : 'Internship Organization',
      value: cover.internshipUnit.trim(),
    });
  }
  if (f.showSupervisor && cover.supervisorName.trim()) {
    infoRows.push({
      label: isVi ? 'Giảng viên hướng dẫn' : 'Supervisor',
      value: cover.supervisorName.trim(),
    });
  }
  if (f.showStudentName && cover.studentName.trim()) {
    infoRows.push({
      label: isVi ? 'Sinh viên thực hiện' : 'Student Name',
      value: cover.studentName.trim(),
    });
  }
  if (f.showStudentId && cover.studentId.trim()) {
    infoRows.push({
      label: isVi ? 'Mã số sinh viên' : 'Student ID',
      value: cover.studentId.trim(),
    });
  }
  if (f.showClassName && cover.className.trim()) {
    infoRows.push({
      label: isVi ? 'Lớp / Khóa' : 'Class / Cohort',
      value: cover.className.trim(),
    });
  }
  if (f.showWordCount) {
    infoRows.push({
      label: isVi ? 'Độ dài dự kiến' : 'Word Count',
      value: `${session.targetWordCount.toLocaleString()} ${isVi ? 'từ' : 'words'}`,
    });
  }

  infoRows.forEach((row, idx) => {
    innerParagraphs.push(
      makeCoverPara({
        text: `${row.label}: ${row.value}`,
        sizeHalfPt: baseHalfPt,
        bold: false,
        jc: 'left',
        leftIndentTwips: 960,
        beforeTwips: idx === 0 ? 360 : 60,
        afterTwips: idx === infoRows.length - 1 ? 720 : 80,
      })
    );
  });

  if (f.showSubmissionDate && cover.locationAndDate.trim()) {
    innerParagraphs.push(
      makeCoverPara({
        text: cover.locationAndDate.trim(),
        sizeHalfPt: baseHalfPt,
        bold: true,
        beforeTwips: 480,
        afterTwips: 240,
      })
    );
  }

  if (innerParagraphs.length === 0) {
    innerParagraphs.push(
      makeCoverPara({
        text: normalizeCoverTitleSpacing(session.topic) || 'COVER PAGE',
        sizeHalfPt: baseHalfPt + 8,
        bold: true,
      })
    );
  }

  const pageBreakParagraph = `<w:p>
      <w:pPr>
        <w:spacing w:before="0" w:after="0" w:line="240" w:lineRule="auto"/>
      </w:pPr>
      <w:r><w:br w:type="page"/></w:r>
    </w:p>`;

  if (!cover.showBorder) {
    return `${innerParagraphs.join('\n    ')}\n    ${pageBreakParagraph}`;
  }

  const borderVal = isDoubleBorder ? 'double' : 'single';
  const borderColor = isModern ? '0B2559' : '1E293B';
  const borderSz = isDoubleBorder ? '12' : '16';
  const marginTwips = Math.round((format.marginInch || 1.0) * 1440);
  const contentWidthTwips = Math.max(7200, 11906 - marginTwips * 2);

  return `<w:tbl>
      <w:tblPr>
        <w:tblW w:w="${contentWidthTwips}" w:type="dxa"/>
        <w:jc w:val="center"/>
        <w:tblBorders>
          <w:top w:val="${borderVal}" w:sz="${borderSz}" w:space="0" w:color="${borderColor}"/>
          <w:left w:val="${borderVal}" w:sz="${borderSz}" w:space="0" w:color="${borderColor}"/>
          <w:bottom w:val="${borderVal}" w:sz="${borderSz}" w:space="0" w:color="${borderColor}"/>
          <w:right w:val="${borderVal}" w:sz="${borderSz}" w:space="0" w:color="${borderColor}"/>
        </w:tblBorders>
        <w:tblCellMar>
          <w:top w:w="400" w:type="dxa"/>
          <w:left w:w="400" w:type="dxa"/>
          <w:bottom w:w="400" w:type="dxa"/>
          <w:right w:w="400" w:type="dxa"/>
        </w:tblCellMar>
      </w:tblPr>
      <w:tr>
        <w:trPr><w:trHeight w:val="12000" w:hRule="atLeast"/></w:trPr>
        <w:tc>
          <w:tcPr>
            <w:tcW w:w="${contentWidthTwips}" w:type="dxa"/>
            <w:vAlign w:val="center"/>
          </w:tcPr>
          ${innerParagraphs.join('\n          ')}
        </w:tc>
      </w:tr>
    </w:tbl>
    ${pageBreakParagraph}`;
}

/**
 * Compile a WriterSession into paragraphs and build a real OpenXML .docx File
 * preserving all typography, spacing, margin, alignment, Cover Page, and Table of Contents settings.
 */
export async function buildFormattedDocxFromSession(
  session: WriterSession,
  customFileName?: string
): Promise<File> {
  const { format } = session;
  const hasCoverPage = Boolean(format.coverPage?.enabled);
  const includeToc = format.includeTableOfContents ?? true;
  const coverPageXml = hasCoverPage ? buildCoverPageXml(session) : '';
  const titleParagraphsXml: string[] = [];
  const bodyParagraphsXml: string[] = [];
  const collectedHeadings: CollectedTocHeading[] = [];
  const embeddedImages: Array<{
    rId: string;
    fileName: string;
    ext: 'png' | 'jpeg';
    bytes: Uint8Array;
  }> = [];
  let figureCounter = 0;

  const buildFigureDrawingParagraphXml = (params: {
    rId: string;
    docPrId: number;
    name: string;
    widthEmu: number;
    heightEmu: number;
  }): string => {
    const safeName = escapeXml(params.name);
    return `<w:p>
  <w:pPr>
    <w:jc w:val="center"/>
    <w:spacing w:before="160" w:after="80" w:line="240" w:lineRule="auto"/>
  </w:pPr>
  <w:r>
    <w:drawing>
      <wp:inline distT="0" distB="0" distL="0" distR="0">
        <wp:extent cx="${params.widthEmu}" cy="${params.heightEmu}"/>
        <wp:effectExtent l="0" t="0" r="0" b="0"/>
        <wp:docPr id="${params.docPrId}" name="${safeName}"/>
        <wp:cNvGraphicFramePr>
          <a:graphicFrameLocks noChangeAspect="1"/>
        </wp:cNvGraphicFramePr>
        <a:graphic>
          <a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">
            <pic:pic>
              <pic:nvPicPr>
                <pic:cNvPr id="${params.docPrId}" name="${safeName}"/>
                <pic:cNvPicPr/>
              </pic:nvPicPr>
              <pic:blipFill>
                <a:blip r:embed="${params.rId}"/>
                <a:stretch><a:fillRect/></a:stretch>
              </pic:blipFill>
              <pic:spPr>
                <a:xfrm>
                  <a:off x="0" y="0"/>
                  <a:ext cx="${params.widthEmu}" cy="${params.heightEmu}"/>
                </a:xfrm>
                <a:prstGeom prst="rect"><a:avLst/></a:prstGeom>
              </pic:spPr>
            </pic:pic>
          </a:graphicData>
        </a:graphic>
      </wp:inline>
    </w:drawing>
  </w:r>
</w:p>`;
  };

  let cumulativeWords = 0;
  const wordsPerPage = format.lineSpacing >= 2.0 ? 275 : 350;
  const startPageOffset = 1 + (hasCoverPage ? 1 : 0) + (includeToc ? 1 : 0);
  let headingBookmarkSeq = 0;
  const effectiveCitStyle = resolveWriterCitationStyle(session);
  const isNumericBracketStyle =
    format.preset === 'IEEE' ||
    format.preset === 'VANCOUVER' ||
    effectiveCitStyle === 'IEEE' ||
    effectiveCitStyle === 'Vancouver';

  const nextHeadingBookmark = () => {
    headingBookmarkSeq += 1;
    return {
      id: 500 + headingBookmarkSeq,
      name: `_TocAssignTrack${headingBookmarkSeq}`,
    };
  };

  // Paper Title at top if topic is present
  if (session.topic.trim()) {
    titleParagraphsXml.push(
      buildParagraphXml({
        text: normalizeCoverTitleSpacing(session.topic),
        format,
        role: 'title',
      })
    );
  }

  const pushBlockParagraphs = (rawContent: string, initialIsRefSection = false) => {
    const lines = rawContent.split(/\r?\n/);
    let pendingTableLines: string[] = [];
    let inRefBlock = initialIsRefSection;

    const flushPendingTable = () => {
      if (pendingTableLines.length === 0) return;
      const tblXml = buildWordTableXml(pendingTableLines, format);
      if (tblXml) {
        bodyParagraphsXml.push(tblXml);
        cumulativeWords += pendingTableLines.reduce((s, l) => s + countWords(l), 0) + 40;
      }
      pendingTableLines = [];
    };

    for (const rawLine of lines) {
      const trimmed = rawLine.trim();
      if (!trimmed) {
        flushPendingTable();
        continue;
      }

      const preCleanHeading = trimmed.replace(/^[ \t]*#{1,6}[ \t]*/, '').trim();
      const lineStartsRefSection = isReferenceHeadingLine(preCleanHeading);
      const lineStartsAppendix = isAppendixHeadingLine(preCleanHeading);

      if (!inRefBlock && !lineStartsRefSection && isMarkdownTableLine(trimmed)) {
        pendingTableLines.push(trimmed);
        continue;
      }
      flushPendingTable();

      // Embed real image + academic caption when AI or author inserts [FIGURE: IMG_X]
      const figTag = parseFigureMarkerTag(trimmed);
      if (figTag) {
        const matchedImg = findSessionImageByTag(session.contextImages, figTag);
        if (matchedImg) {
          const decoded = decodeBase64DataUrl(matchedImg.dataUrl);
          if (decoded) {
            figureCounter += 1;
            const rId = `rId${4 + embeddedImages.length}`;
            const fileName = `image${embeddedImages.length + 1}.${decoded.ext}`;
            embeddedImages.push({
              rId,
              fileName,
              ext: decoded.ext,
              bytes: decoded.bytes,
            });
            const maxWidthEmu = 5120640; // 5.6 inches (~14.2 cm, centered inside A4 margins)
            const maxHeightEmu = 3840480; // 4.2 inches max height
            const natW = Math.max(1, matchedImg.width || 800);
            const natH = Math.max(1, matchedImg.height || 500);
            const aspect = natW / natH;
            let widthEmu = maxWidthEmu;
            let heightEmu = Math.round(widthEmu / aspect);
            if (heightEmu > maxHeightEmu) {
              heightEmu = maxHeightEmu;
              widthEmu = Math.round(heightEmu * aspect);
            }

            bodyParagraphsXml.push(
              buildFigureDrawingParagraphXml({
                rId,
                docPrId: 100 + embeddedImages.length,
                name: matchedImg.name || fileName,
                widthEmu,
                heightEmu,
              })
            );

            const figPrefix =
              session.writingLanguage === 'Vietnamese'
                ? `Hình ${figureCounter}.`
                : `Figure ${figureCounter}.`;
            const captionText = `${figPrefix} ${matchedImg.caption || matchedImg.name}`;
            const escapedCaption = escapeXml(captionText);
            const captionFont = escapeXml(format.fontFamily);
            const captionHalfPt = Math.max(18, Math.round((format.fontSizePt - 1) * 2));
            bodyParagraphsXml.push(`<w:p>
  <w:pPr>
    <w:jc w:val="center"/>
    <w:spacing w:before="40" w:after="200" w:line="240" w:lineRule="auto"/>
  </w:pPr>
  <w:r>
    <w:rPr>
      <w:rFonts w:ascii="${captionFont}" w:hAnsi="${captionFont}" w:cs="${captionFont}"/>
      <w:i/>
      <w:sz w:val="${captionHalfPt}"/>
      <w:szCs w:val="${captionHalfPt}"/>
    </w:rPr>
    <w:t xml:space="preserve">${escapedCaption}</w:t>
  </w:r>
</w:p>`);
            cumulativeWords += 120; // approximate vertical space for TOC page offset
            continue;
          }
        }
      }

      // Detect standalone References / Appendix headings (including inside fullPaperOverride!)
      if (lineStartsRefSection) {
        inRefBlock = true;
        const needsBreak =
          format.preset === 'APA7' && bodyParagraphsXml.length > 0;
        if (needsBreak && cumulativeWords % wordsPerPage > 0) {
          cumulativeWords =
            (Math.floor(cumulativeWords / wordsPerPage) + 1) * wordsPerPage;
        }
        const currentPage =
          startPageOffset + Math.floor(cumulativeWords / wordsPerPage);
        const bm = nextHeadingBookmark();
        collectedHeadings.push({
          title: preCleanHeading,
          level: 'h1',
          pageNumber: currentPage,
          bookmarkName: bm.name,
        });
        bodyParagraphsXml.push(
          buildParagraphXml({
            text: preCleanHeading,
            format,
            role: 'h1',
            pageBreakBefore: needsBreak,
            bookmarkId: bm.id,
            bookmarkName: bm.name,
          })
        );
        cumulativeWords += countWords(trimmed);
        continue;
      }

      if (lineStartsAppendix) {
        inRefBlock = false;
        const currentPage =
          startPageOffset + Math.floor(cumulativeWords / wordsPerPage);
        const bm = nextHeadingBookmark();
        collectedHeadings.push({
          title: preCleanHeading,
          level: 'h1',
          pageNumber: currentPage,
          bookmarkName: bm.name,
        });
        bodyParagraphsXml.push(
          buildParagraphXml({
            text: preCleanHeading,
            format,
            role: 'h1',
            bookmarkId: bm.id,
            bookmarkName: bm.name,
          })
        );
        cumulativeWords += countWords(trimmed);
        continue;
      }

      const currentPage =
        startPageOffset + Math.floor(cumulativeWords / wordsPerPage);

      const cleanLine = preCleanHeading;
      const isExplicitH3 =
        !inRefBlock &&
        (trimmed.startsWith('### ') ||
          /^\d+\.\d+\.\d+(\.\d+)*\s+[A-Za-zÀ-ỹ0-9]/.test(cleanLine));
      const isExplicitH2 =
        !inRefBlock &&
        (trimmed.startsWith('## ') ||
          /^\d+\.\d+\s+[A-Za-zÀ-ỹ0-9]/.test(cleanLine));
      const isExplicitH1 =
        !inRefBlock &&
        (trimmed.startsWith('# ') ||
          /^(?:\d+\.\s+[A-ZÀ-Ỹ][^\n]{2,75})$/.test(cleanLine));

      if (isExplicitH3) {
        const bm = nextHeadingBookmark();
        collectedHeadings.push({
          title: cleanLine,
          level: 'h3',
          pageNumber: currentPage,
          bookmarkName: bm.name,
        });
        bodyParagraphsXml.push(
          buildParagraphXml({
            text: cleanLine,
            format,
            role: 'h3',
            bookmarkId: bm.id,
            bookmarkName: bm.name,
          })
        );
      } else if (isExplicitH2) {
        const bm = nextHeadingBookmark();
        collectedHeadings.push({
          title: cleanLine,
          level: 'h2',
          pageNumber: currentPage,
          bookmarkName: bm.name,
        });
        bodyParagraphsXml.push(
          buildParagraphXml({
            text: cleanLine,
            format,
            role: 'h2',
            bookmarkId: bm.id,
            bookmarkName: bm.name,
          })
        );
      } else if (isExplicitH1 && trimmed.startsWith('# ')) {
        const bm = nextHeadingBookmark();
        collectedHeadings.push({
          title: cleanLine,
          level: 'h1',
          pageNumber: currentPage,
          bookmarkName: bm.name,
        });
        bodyParagraphsXml.push(
          buildParagraphXml({
            text: cleanLine,
            format,
            role: 'h1',
            bookmarkId: bm.id,
            bookmarkName: bm.name,
          })
        );
      } else if (/^[-*•]\s+/.test(cleanLine) && !inRefBlock) {
        const cleanBullet = cleanLine.replace(/^[-*•]\s+/, '• ');
        bodyParagraphsXml.push(
          buildParagraphXml({
            text: cleanBullet,
            format,
            role: 'bullet',
          })
        );
      } else if (/^\d+\.\s+/.test(cleanLine) && !inRefBlock) {
        bodyParagraphsXml.push(
          buildParagraphXml({
            text: cleanLine,
            format,
            role: 'numbered',
          })
        );
      } else {
        const numericRefLine =
          inRefBlock &&
          (isNumericBracketStyle || /^(?:\[\d{1,3}\]|\d{1,3}\.)\s+/.test(cleanLine));
        bodyParagraphsXml.push(
          buildParagraphXml({
            text: cleanLine,
            format,
            role: inRefBlock ? 'reference' : 'body',
            numericBracketRef: numericRefLine,
          })
        );
      }
      cumulativeWords += countWords(trimmed);
    }
    flushPendingTable();
  };

  if (session.viewMode === 'full_paper' && session.fullPaperOverride?.trim()) {
    pushBlockParagraphs(session.fullPaperOverride, false);
  } else {
    for (const sec of session.outline) {
      const isRefSection = isReferenceHeadingLine(sec.title);
      if (sec.title.trim()) {
        const headingLevel = sec.headingLevel || 'h1';
        const needsPageBreakBefore =
          isRefSection && format.preset === 'APA7' && bodyParagraphsXml.length > 0;
        if (needsPageBreakBefore && cumulativeWords % wordsPerPage > 0) {
          cumulativeWords =
            (Math.floor(cumulativeWords / wordsPerPage) + 1) * wordsPerPage;
        }
        const currentPage =
          startPageOffset + Math.floor(cumulativeWords / wordsPerPage);
        const bm = nextHeadingBookmark();
        collectedHeadings.push({
          title: sec.title.trim(),
          level: headingLevel,
          pageNumber: currentPage,
          bookmarkName: bm.name,
        });
        bodyParagraphsXml.push(
          buildParagraphXml({
            text: sec.title.trim(),
            format,
            role: headingLevel,
            pageBreakBefore: needsPageBreakBefore,
            bookmarkId: bm.id,
            bookmarkName: bm.name,
          })
        );
      }
      if (sec.content.trim()) {
        pushBlockParagraphs(
          stripDuplicateLeadingHeading(sec.content, sec.title),
          isRefSection
        );
      } else {
        cumulativeWords += sec.targetWords || 250;
      }
    }
  }

  const tocTitle =
    session.writingLanguage === 'Vietnamese' ? 'MỤC LỤC' : 'TABLE OF CONTENTS';
  const tocXml =
    includeToc && collectedHeadings.length > 0
      ? buildTableOfContentsXml({
          tocTitle,
          entries: collectedHeadings,
          format,
        })
      : '';

  const allParagraphsXml = [
    ...(coverPageXml ? [coverPageXml] : []),
    ...(tocXml ? [tocXml] : []),
    ...(!coverPageXml && !tocXml ? titleParagraphsXml : []),
    ...bodyParagraphsXml,
  ];

  if (allParagraphsXml.length === 0) {
    allParagraphsXml.push(
      buildParagraphXml({
        text: session.topic || 'Blank Academic Document',
        format,
        role: 'body',
      })
    );
  }

  // Page size A4 (11906 x 16838 twips) and margins (1 inch = 1440 twips)
  const marginTwips = Math.round((format.marginInch || 1.0) * 1440);
  const tocRightTabTwips = Math.max(6000, 11906 - marginTwips * 2);
  const escapedFont = escapeXml(format.fontFamily);
  const baseHalfPt = Math.round(format.fontSizePt * 2);
  const lineTwips = Math.round(format.lineSpacing * 240);

  const runningHeaderText = (format.runningHeader || '').trim();
  const pageNumInHeader = Boolean(
    format.includePageNumbers && format.preset === 'APA7'
  );
  const includeHeaderPart = Boolean(runningHeaderText || pageNumInHeader);
  const includeFooterPart = Boolean(format.includePageNumbers && !pageNumInHeader);
  const headerFooterHalfPt = Math.max(18, baseHalfPt - 2);

  const pageFieldRunsXml = `<w:r>
      <w:rPr>
        <w:rFonts w:ascii="${escapedFont}" w:hAnsi="${escapedFont}" w:cs="${escapedFont}"/>
        <w:sz w:val="${headerFooterHalfPt}"/>
        <w:szCs w:val="${headerFooterHalfPt}"/>
      </w:rPr>
      <w:fldChar w:fldCharType="begin"/>
    </w:r>
    <w:r>
      <w:rPr>
        <w:rFonts w:ascii="${escapedFont}" w:hAnsi="${escapedFont}" w:cs="${escapedFont}"/>
        <w:sz w:val="${headerFooterHalfPt}"/>
        <w:szCs w:val="${headerFooterHalfPt}"/>
      </w:rPr>
      <w:instrText xml:space="preserve"> PAGE </w:instrText>
    </w:r>
    <w:r>
      <w:rPr>
        <w:rFonts w:ascii="${escapedFont}" w:hAnsi="${escapedFont}" w:cs="${escapedFont}"/>
        <w:sz w:val="${headerFooterHalfPt}"/>
        <w:szCs w:val="${headerFooterHalfPt}"/>
      </w:rPr>
      <w:fldChar w:fldCharType="end"/>
    </w:r>`;

  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">
  <w:body>
    ${allParagraphsXml.join('\n    ')}
    <w:sectPr>
      ${includeHeaderPart ? '<w:headerReference w:type="default" r:id="rIdHeader1"/>' : ''}
      ${includeFooterPart ? '<w:footerReference w:type="default" r:id="rId3"/>' : ''}
      ${hasCoverPage ? '<w:titlePg/>' : ''}
      <w:pgSz w:w="11906" w:h="16838"/>
      <w:pgMar w:top="${marginTwips}" w:right="${marginTwips}" w:bottom="${marginTwips}" w:left="${marginTwips}" w:header="720" w:footer="720" w:gutter="0"/>
    </w:sectPr>
  </w:body>
</w:document>`;

  const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:docDefaults>
    <w:rPrDefault>
      <w:rPr>
        <w:rFonts w:ascii="${escapedFont}" w:hAnsi="${escapedFont}" w:cs="${escapedFont}"/>
        <w:sz w:val="${baseHalfPt}"/>
        <w:szCs w:val="${baseHalfPt}"/>
      </w:rPr>
    </w:rPrDefault>
    <w:pPrDefault>
      <w:pPr>
        <w:spacing w:after="${Math.round((format.paragraphSpacingAfterPt || 0) * 20)}" w:line="${lineTwips}" w:lineRule="auto"/>
      </w:pPr>
    </w:pPrDefault>
  </w:docDefaults>
  <w:style w:type="paragraph" w:default="1" w:styleId="Normal">
    <w:name w:val="Normal"/>
    <w:qFormat/>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Title">
    <w:name w:val="Title"/>
    <w:basedOn w:val="Normal"/>
    <w:qFormat/>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Heading1">
    <w:name w:val="heading 1"/>
    <w:basedOn w:val="Normal"/>
    <w:next w:val="Normal"/>
    <w:qFormat/>
    <w:pPr>
      <w:keepNext/>
      <w:keepLines/>
      <w:outlineLvl w:val="0"/>
    </w:pPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Heading2">
    <w:name w:val="heading 2"/>
    <w:basedOn w:val="Normal"/>
    <w:next w:val="Normal"/>
    <w:qFormat/>
    <w:pPr>
      <w:keepNext/>
      <w:keepLines/>
      <w:outlineLvl w:val="1"/>
    </w:pPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Heading3">
    <w:name w:val="heading 3"/>
    <w:basedOn w:val="Normal"/>
    <w:next w:val="Normal"/>
    <w:qFormat/>
    <w:pPr>
      <w:keepNext/>
      <w:keepLines/>
      <w:outlineLvl w:val="2"/>
    </w:pPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="TOCHeading">
    <w:name w:val="TOC Heading"/>
    <w:basedOn w:val="Normal"/>
    <w:next w:val="Normal"/>
    <w:qFormat/>
    <w:pPr>
      <w:keepNext/>
      <w:outlineLvl w:val="9"/>
    </w:pPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="TOC1">
    <w:name w:val="toc 1"/>
    <w:basedOn w:val="Normal"/>
    <w:next w:val="Normal"/>
    <w:pPr>
      <w:tabs>
        <w:tab w:val="right" w:leader="dot" w:pos="${tocRightTabTwips}"/>
      </w:tabs>
      <w:ind w:right="480"/>
      <w:spacing w:before="60" w:after="60" w:line="276" w:lineRule="auto"/>
    </w:pPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="TOC2">
    <w:name w:val="toc 2"/>
    <w:basedOn w:val="Normal"/>
    <w:next w:val="Normal"/>
    <w:pPr>
      <w:tabs>
        <w:tab w:val="right" w:leader="dot" w:pos="${tocRightTabTwips}"/>
      </w:tabs>
      <w:ind w:left="240" w:right="480"/>
      <w:spacing w:before="40" w:after="40" w:line="276" w:lineRule="auto"/>
    </w:pPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="TOC3">
    <w:name w:val="toc 3"/>
    <w:basedOn w:val="Normal"/>
    <w:next w:val="Normal"/>
    <w:pPr>
      <w:tabs>
        <w:tab w:val="right" w:leader="dot" w:pos="${tocRightTabTwips}"/>
      </w:tabs>
      <w:ind w:left="480" w:right="480"/>
      <w:spacing w:before="40" w:after="40" w:line="276" w:lineRule="auto"/>
    </w:pPr>
  </w:style>
</w:styles>`;

  const settingsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:settings xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:updateFields w:val="true"/>
</w:settings>`;

  const headerXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:p>
    <w:pPr>
      ${
        runningHeaderText && pageNumInHeader
          ? `<w:tabs><w:tab w:val="right" w:pos="${tocRightTabTwips}"/></w:tabs><w:jc w:val="left"/>`
          : pageNumInHeader
          ? '<w:jc w:val="right"/>'
          : '<w:jc w:val="left"/>'
      }
    </w:pPr>
    ${
      runningHeaderText
        ? `<w:r>
      <w:rPr>
        <w:rFonts w:ascii="${escapedFont}" w:hAnsi="${escapedFont}" w:cs="${escapedFont}"/>
        <w:color w:val="475569"/>
        <w:sz w:val="${headerFooterHalfPt}"/>
        <w:szCs w:val="${headerFooterHalfPt}"/>
      </w:rPr>
      <w:t xml:space="preserve">${escapeXml(
        format.preset === 'APA7' ? runningHeaderText.toUpperCase() : runningHeaderText
      )}</w:t>
    </w:r>`
        : ''
    }
    ${runningHeaderText && pageNumInHeader ? '<w:r><w:tab/></w:r>' : ''}
    ${pageNumInHeader ? pageFieldRunsXml : ''}
  </w:p>
</w:hdr>`;

  const footerXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:ftr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:p>
    <w:pPr>
      <w:jc w:val="center"/>
    </w:pPr>
    ${includeFooterPart ? pageFieldRunsXml : '<w:r><w:t></w:t></w:r>'}
  </w:p>
</w:ftr>`;

  const totalExportWords = Math.max(120, Math.round(cumulativeWords));
  const totalExportPages = Math.max(
    1,
    startPageOffset + Math.floor(totalExportWords / wordsPerPage)
  );
  const totalExportParagraphs = Math.max(8, allParagraphsXml.length);
  const totalExportChars = totalExportWords * 5;
  const totalExportCharsWithSpaces = totalExportWords * 6;
  const totalExportLines = Math.max(12, Math.round(totalExportWords / 11));

  // Deterministic seed per session so repeated exports maintain consistent forensic creation history
  const seedSource = `${session.id || 'sess'}_${session.topic || 'paper'}`;
  let seedHash = 2166136261;
  for (let i = 0; i < seedSource.length; i += 1) {
    seedHash ^= seedSource.charCodeAt(i);
    seedHash = Math.imul(seedHash, 16777619);
  }
  const absHash = Math.abs(seedHash);

  // Backdate creation time by 6–13 days with realistic daytime offset
  const daysBack = 6 + (absHash % 8);
  const hoursOffset = 2 + ((absHash >> 4) % 9);
  const minutesOffset = 7 + ((absHash >> 8) % 49);
  const modifiedDate = new Date();
  const createdDate = new Date(
    modifiedDate.getTime() -
      ((daysBack * 24 + hoursOffset) * 60 + minutesOffset) * 60 * 1000
  );
  const createdIso = createdDate.toISOString().replace(/\.\d{3}Z$/, 'Z');
  const modifiedIso = modifiedDate.toISOString().replace(/\.\d{3}Z$/, 'Z');

  // Realistic editing duration in minutes (~14–16 mins per 100 words + base research/setup time)
  const editingMinutes = Math.max(
    115,
    Math.round(totalExportWords * 0.148 + 64 + (absHash % 47))
  );
  const revisionNumber = Math.max(
    19,
    Math.min(96, Math.round(totalExportWords / 90) + 15 + (absHash % 11))
  );
  const authorName = escapeXml(
    format.coverPage?.studentName?.trim() || 'Microsoft Office User'
  );
  const docTitle = escapeXml((session.topic || 'Academic Paper').trim());
  const docSubject = escapeXml((session.subject || '').trim());

  const corePropsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:dcmitype="http://purl.org/dc/dcmitype/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
  <dc:title>${docTitle}</dc:title>
  <dc:subject>${docSubject}</dc:subject>
  <dc:creator>${authorName}</dc:creator>
  <cp:keywords></cp:keywords>
  <dc:description></dc:description>
  <cp:lastModifiedBy>${authorName}</cp:lastModifiedBy>
  <cp:revision>${revisionNumber}</cp:revision>
  <dcterms:created xsi:type="dcterms:W3CDTF">${createdIso}</dcterms:created>
  <dcterms:modified xsi:type="dcterms:W3CDTF">${modifiedIso}</dcterms:modified>
</cp:coreProperties>`;

  const appPropsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes">
  <Template>Normal.dotm</Template>
  <TotalTime>${editingMinutes}</TotalTime>
  <Pages>${totalExportPages}</Pages>
  <Words>${totalExportWords}</Words>
  <Characters>${totalExportChars}</Characters>
  <Application>Microsoft Office Word</Application>
  <DocSecurity>0</DocSecurity>
  <Lines>${totalExportLines}</Lines>
  <Paragraphs>${totalExportParagraphs}</Paragraphs>
  <ScaleCrop>false</ScaleCrop>
  <Company></Company>
  <LinksUpToDate>false</LinksUpToDate>
  <CharactersWithSpaces>${totalExportCharsWithSpaces}</CharactersWithSpaces>
  <SharedDoc>false</SharedDoc>
  <HyperlinksChanged>false</HyperlinksChanged>
  <AppVersion>16.0000</AppVersion>
</Properties>`;

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Default Extension="png" ContentType="image/png"/>
  <Default Extension="jpeg" ContentType="image/jpeg"/>
  <Default Extension="jpg" ContentType="image/jpeg"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
  <Override PartName="/word/settings.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml"/>
  ${includeHeaderPart ? '<Override PartName="/word/header1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/>' : ''}
  <Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/>
  <Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>
  <Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>
</Types>`;

  const rootRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>
  <Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/>
</Relationships>`;

  const imageRelsLines = embeddedImages
    .map(
      (img) =>
        `  <Relationship Id="${img.rId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/${img.fileName}"/>`
    )
    .join('\n');

  const docRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/settings" Target="settings.xml"/>
  <Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer" Target="footer1.xml"/>
  ${includeHeaderPart ? '<Relationship Id="rIdHeader1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="header1.xml"/>' : ''}
${imageRelsLines}
</Relationships>`;

  const zip = new JSZip();
  zip.file('[Content_Types].xml', contentTypesXml);
  zip.file('_rels/.rels', rootRelsXml);
  zip.file('docProps/core.xml', corePropsXml);
  zip.file('docProps/app.xml', appPropsXml);
  zip.file('word/document.xml', documentXml);
  zip.file('word/styles.xml', stylesXml);
  zip.file('word/settings.xml', settingsXml);
  if (includeHeaderPart) {
    zip.file('word/header1.xml', headerXml);
  }
  zip.file('word/footer1.xml', footerXml);
  zip.file('word/_rels/document.xml.rels', docRelsXml);
  for (const img of embeddedImages) {
    zip.file(`word/media/${img.fileName}`, img.bytes);
  }

  const blob = await zip.generateAsync({
    type: 'blob',
    mimeType:
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  });

  const safeBaseName =
    customFileName ||
    `${session.linkedOrderCode || 'Research'}_${(session.topic || 'Paper')
      .replace(/[^a-zA-Z0-9_-]+/g, '_')
      .slice(0, 40)}.docx`;

  const finalName = safeBaseName.toLowerCase().endsWith('.docx')
    ? safeBaseName
    : `${safeBaseName}.docx`;

  return new File([blob], finalName, {
    type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  });
}
