import JSZip from 'jszip';
import * as pdfjsLib from 'pdfjs-dist';
import {
  DocumentFormatConfig,
  SectionHeadingLevel,
  WriterSession,
} from '../components/admin/writer/types';
import {
  isReferencesSectionTitle,
  italicizeBookOrVenueInReference,
  renumberMarkdownTablesAcrossOutline,
  stripDuplicateLeadingHeading,
} from './aiWriterClient';
import { countWords, parseDocxFile } from './wordHumanizer';
import {
  decodeBase64DataUrl,
  findSessionImageByTag,
  parseFigureMarkerTag,
} from './writerImageUtils';

const ILLEGAL_XML_1_0_RE =
  /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g;

function escapeXml(str: string): string {
  return (str || '')
    .replace(ILLEGAL_XML_1_0_RE, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function normalizeCoverTitleSpacing(raw: string): string {
  return (raw || '')
    .replace(ILLEGAL_XML_1_0_RE, '')
    .trim()
    .replace(/([A-Za-zÀ-ỹ0-9])([“"])(?=[A-Za-zÀ-ỹ0-9])/g, '$1 $2');
}

export interface ExtractedPdfPage {
  page: number;
  text: string;
  imageCount: number;
}

export interface ExtractedPdfDocument {
  pages: ExtractedPdfPage[];
  textContent: string;
}

function ensurePdfWorker() {
  if (!pdfjsLib.GlobalWorkerOptions.workerSrc) {
    pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
      'pdfjs-dist/build/pdf.worker.min.mjs',
      import.meta.url
    ).toString();
  }
}

/** Read page text and count embedded image draws without sending any image bytes to a model. */
export async function extractPdfDocument(file: File): Promise<ExtractedPdfDocument> {
  ensurePdfWorker();
  const buffer = await file.arrayBuffer();
  const loadingTask = pdfjsLib.getDocument({ data: buffer });
  const pdf = await loadingTask.promise;
  try {
    const imageOps = new Set<number>(
      Object.entries(pdfjsLib.OPS)
        .filter(([name, value]) => /image/i.test(name) && typeof value === 'number')
        .map(([, value]) => value as number)
    );
    const pages: ExtractedPdfPage[] = [];
    for (let p = 1; p <= pdf.numPages; p++) {
      const page = await pdf.getPage(p);
      const textContent = await page.getTextContent();
      let currentLine = '';
      const lines: string[] = [];
      for (const item of textContent.items) {
        if (!('str' in item)) continue;
        const text = item.str;
        currentLine += text;
        if ('hasEOL' in item && item.hasEOL) {
          if (currentLine.trim()) lines.push(currentLine.trim());
          currentLine = '';
        } else if (text && !text.endsWith(' ')) {
          currentLine += ' ';
        }
      }
      if (currentLine.trim()) lines.push(currentLine.trim());
      let imageCount = 0;
      try {
        const operators = await page.getOperatorList();
        imageCount = operators.fnArray.filter((fn: number) => imageOps.has(fn)).length;
      } catch {
        // Text still travels; a failed operator list must not silently clear image review.
        imageCount = 1;
      }
      pages.push({ page: p, text: lines.join('\n').trim(), imageCount });
    }
    const textContent = pages.map(page => page.text).filter(Boolean).join('\n\n').trim();
    return { pages, textContent };
  } finally {
    await loadingTask.destroy();
  }
}

async function extractTextFromPdfFile(file: File): Promise<string> {
  const { textContent } = await extractPdfDocument(file);
  if (!textContent) {
    throw new Error(
      `Không đọc được chữ từ file PDF "${file.name}" (có thể file chỉ chứa ảnh scan).`
    );
  }
  return textContent;
}

const DOCX_WORD_NS =
  'http://schemas.openxmlformats.org/wordprocessingml/2006/main';

function getXmlLocalName(node: Node): string {
  const el = node as Element;
  return el.localName || node.nodeName.replace(/^.*:/, '');
}

function extractWordParagraphText(pNode: Element): string {
  const parts: string[] = [];
  const walk = (node: Node) => {
    if (node.nodeType !== 1) return;
    const el = node as Element;
    const local = getXmlLocalName(el);
    if (
      local === 'Fallback' ||
      local === 'instrText' ||
      local === 'delText'
    ) {
      return;
    }
    if (local === 't') {
      parts.push(el.textContent || '');
      return;
    }
    if (local === 'tab' || local === 'br' || local === 'cr') {
      parts.push(' ');
      return;
    }
    for (let i = 0; i < el.childNodes.length; i += 1) {
      walk(el.childNodes[i]);
    }
  };
  walk(pNode);
  return parts
    .join('')
    .replace(/\u00A0/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractWordTableCellParagraphs(tcNode: Element): string[] {
  const cellSegments: string[] = [];
  const collectFromContainer = (container: Element) => {
    for (let i = 0; i < container.childNodes.length; i += 1) {
      const child = container.childNodes[i];
      if (child.nodeType !== 1) continue;
      const el = child as Element;
      const local = getXmlLocalName(el);
      if (local === 'Fallback') continue;
      if (local === 'p') {
        const txt = extractWordParagraphText(el);
        if (txt) cellSegments.push(txt);
      } else if (local === 'tbl') {
        const nested = extractWordTableMarkdown(el);
        if (nested) {
          cellSegments.push(nested);
        }
      } else if (local === 'sdt') {
        for (let j = 0; j < el.childNodes.length; j += 1) {
          const sdtChild = el.childNodes[j];
          if (
            sdtChild.nodeType === 1 &&
            getXmlLocalName(sdtChild) === 'sdtContent'
          ) {
            collectFromContainer(sdtChild as Element);
          }
        }
      }
    }
  };
  collectFromContainer(tcNode);
  return cellSegments;
}

function extractWordTableCellText(tcNode: Element): string {
  const cellSegments = extractWordTableCellParagraphs(tcNode).map((seg) =>
    seg.replace(/\n+/g, '; ')
  );
  let merged = '';
  for (const seg of cellSegments) {
    if (!merged) {
      merged = seg;
    } else if (/[.!?:;,)]$/.test(merged)) {
      merged += ` ${seg}`;
    } else {
      merged += `; ${seg}`;
    }
  }
  return merged
    .replace(/\|/g, '/')
    .replace(/\u00A0/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractWordTableMarkdown(tblNode: Element): string {
  const rowLines: string[] = [];
  for (let i = 0; i < tblNode.childNodes.length; i += 1) {
    const trCandidate = tblNode.childNodes[i];
    if (trCandidate.nodeType !== 1 || getXmlLocalName(trCandidate) !== 'tr') {
      continue;
    }
    const trEl = trCandidate as Element;
    const tcNodes: Element[] = [];
    for (let j = 0; j < trEl.childNodes.length; j += 1) {
      const tcCandidate = trEl.childNodes[j];
      if (tcCandidate.nodeType !== 1 || getXmlLocalName(tcCandidate) !== 'tc') {
        continue;
      }
      tcNodes.push(tcCandidate as Element);
    }
    if (tcNodes.length === 1) {
      // Single-column layout box row (common in university Assignment Brief Word templates):
      // preserve individual paragraphs/bullets/references on separate lines instead of flattening into one pipe cell.
      const paras = extractWordTableCellParagraphs(tcNodes[0]);
      if (paras.length > 0) {
        rowLines.push(paras.join('\n'));
      }
      continue;
    }
    const cells: string[] = [];
    for (const tc of tcNodes) {
      cells.push(extractWordTableCellText(tc));
      // Keep criteria after a merged cell aligned with the original heading.
      const props = Array.from(tc.childNodes).find(n => getXmlLocalName(n) === 'tcPr');
      const span = props && Array.from(props.childNodes).find(n => getXmlLocalName(n) === 'gridSpan');
      if (!span) continue;
      const width = Number(Array.from((span as Element).attributes).find(a => a.localName === 'val')?.value);
      if (Number.isInteger(width) && width > 1 && width <= 63) {
        cells.push(...Array<string>(width - 1).fill(''));
      }
    }
    if (cells.length > 0 && cells.some((c) => c.length > 0)) {
      rowLines.push(`| ${cells.join(' | ')} |`);
    }
  }
  return rowLines.join('\n');
}

export async function readDocxBody(file: File) {
  if (typeof DOMParser === 'undefined') {
    throw new Error('DOMParser unavailable');
  }
  const rawBuffer = await file.arrayBuffer();
  const zip = await JSZip.loadAsync(rawBuffer);
  const docEntry = zip.file('word/document.xml');
  if (!docEntry) {
    throw new Error('Missing word/document.xml');
  }
  const xmlText = await docEntry.async('string');
  const parser = new DOMParser();
  const xmlDoc = parser.parseFromString(xmlText, 'application/xml');
  if (xmlDoc.getElementsByTagName('parsererror').length) {
    throw new Error('XML parse error');
  }
  const body =
    xmlDoc.getElementsByTagNameNS(DOCX_WORD_NS, 'body')[0] ||
    xmlDoc.getElementsByTagName('w:body')[0];
  if (!body) {
    throw new Error('Missing w:body');
  }

  const blocks: string[] = [];
  const collectBodyChildren = (container: Element) => {
    for (let i = 0; i < container.childNodes.length; i += 1) {
      const child = container.childNodes[i];
      if (child.nodeType !== 1) continue;
      const el = child as Element;
      const local = getXmlLocalName(el);
      if (local === 'Fallback') continue;
      if (local === 'p') {
        const text = extractWordParagraphText(el);
        if (text) blocks.push(text);
      } else if (local === 'tbl') {
        const tableMd = extractWordTableMarkdown(el);
        if (tableMd) blocks.push(tableMd);
      } else if (local === 'sdt') {
        for (let j = 0; j < el.childNodes.length; j += 1) {
          const sdtChild = el.childNodes[j];
          if (
            sdtChild.nodeType === 1 &&
            getXmlLocalName(sdtChild) === 'sdtContent'
          ) {
            collectBodyChildren(sdtChild as Element);
          }
        }
      }
    }
  };
  collectBodyChildren(body);
  return { zip, body, textContent: blocks.join('\n\n').trim() };
}

export async function extractTextFromSkillFile(file: File): Promise<string> {
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.docx')) {
    try {
      const { textContent: structured } = await readDocxBody(file);
      if (structured) return structured;
    } catch {
      // Fallback to flat paragraph parser if DOMParser or XML inspection fails
    }
    const parsed = await parseDocxFile(file);
    return parsed.paragraphs
      .filter((p) => !p.isEmpty)
      .map((p) => p.text)
      .join('\n\n');
  }
  if (lower.endsWith('.pdf')) {
    return await extractTextFromPdfFile(file);
  }
  return await file.text();
}

interface InlineRun {
  align?: 'subscript' | 'superscript';
  text: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
}

interface CollectedTocHeading {
  title: string;
  level: SectionHeadingLevel;
  pageNumber: number;
}

const INLINE_BOLD_SOURCE =
  '(?<![A-Za-zÀ-ỹ0-9*])\\*\\*(?![\\s*])([^*\n]+?)(?<![\\s*])\\*\\*(?!\\*)';
const INLINE_UNDERLINE_SOURCE =
  '(?<![A-Za-zÀ-ỹ0-9_:/])(?!__(?:init|main|name|file|doc|dict|class|str|repr|len|iter|next|enter|exit|call|new|del|all|slots|version)__(?![A-Za-zÀ-ỹ0-9_]))__(?![\\s_])([^_\n]+?)(?<![\\s_])__(?![A-Za-zÀ-ỹ0-9_])';
const INLINE_ITALIC_SOURCE =
  '(?<![A-Za-zÀ-ỹ0-9*)])\\*(?![\\s*])([^*\n]+?)(?<![\\s*])\\*(?![A-Za-zÀ-ỹ0-9*(])';

const INLINE_BOLD_RE = new RegExp(INLINE_BOLD_SOURCE, 'g');
const INLINE_UNDERLINE_RE = new RegExp(INLINE_UNDERLINE_SOURCE, 'g');
const INLINE_ITALIC_RE = new RegExp(INLINE_ITALIC_SOURCE, 'g');
const INLINE_TOKEN_RE = new RegExp(
  `(${INLINE_BOLD_SOURCE}|${INLINE_UNDERLINE_SOURCE}|${INLINE_ITALIC_SOURCE})`,
  'g'
);

/**
 * Parses inline markdown/HTML-lite markers:
 * **bold**, *italic*, __underline__
 */
function parseInlineRuns(line: string): InlineRun[] {
  const runs: InlineRun[] = [];
  INLINE_TOKEN_RE.lastIndex = 0;
  let lastIdx = 0;
  let match: RegExpExecArray | null;

  while ((match = INLINE_TOKEN_RE.exec(line)) !== null) {
    if (match.index > lastIdx) {
      runs.push({ text: line.slice(lastIdx, match.index) });
    }
    const token = match[0];
    if (token.startsWith('**') && token.endsWith('**')) {
      runs.push({ text: token.slice(2, -2), bold: true });
    } else if (token.startsWith('__') && token.endsWith('__')) {
      runs.push({ text: token.slice(2, -2), underline: true });
    } else if (token.startsWith('*') && token.endsWith('*')) {
      runs.push({ text: token.slice(1, -1), italic: true });
    } else {
      runs.push({ text: token });
    }
    lastIdx = match.index + token.length;
  }

  if (lastIdx < line.length) {
    runs.push({ text: line.slice(lastIdx) });
  }

  if (runs.length === 0) {
    runs.push({ text: line });
  }

  return runs.flatMap(renderSimpleMath);
}

// Limit conversion to self-contained math. Leave currency and unknown TeX intact.
function renderSimpleMath(run: InlineRun): InlineRun[] {
  const parts: InlineRun[] = [];
  let cursor = 0;
  // Leave the closing dollar available as a possible opening delimiter when a
  // candidate is rejected. A prefix on another price cannot close a formula.
  const formula = /(?<![\\$])\$([^$\r\n]{1,300})(?=\$(?![$\d]|\.\d))/g;
  for (const m of run.text.matchAll(formula)) {
    if (m.index! < cursor) continue;
    const expression = m[1].trim().replace(/\\times\b/g, '×').replace(/\\cdot\b/g, '·');
    if (!/[=_^×·]/.test(expression) || !/^[A-Za-z0-9+*/().= ×·-]+(?:[_^](?:\{[a-zA-Z0-9]+\}|[a-zA-Z0-9])[A-Za-z0-9+*/().= ×·-]*)*$/.test(expression)) continue;
    if (cursor < m.index!) parts.push({...run,text:run.text.slice(cursor,m.index)});
    let start=0;
    for (const token of expression.matchAll(/([_^])(?:\{([a-zA-Z0-9]+)\}|([a-zA-Z0-9]))/g)) {
      if(start<token.index!)parts.push({...run,text:expression.slice(start,token.index)});
      parts.push({...run,text:token[2]??token[3],align:token[1]==='_'?'subscript':'superscript'});
      start=token.index!+token[0].length;
    }
    if(start<expression.length)parts.push({...run,text:expression.slice(start)});
    cursor=m.index!+m[0].length+1;
  }
  if(!cursor)return [run];
  if(cursor<run.text.length)parts.push({...run,text:run.text.slice(cursor)});
  return parts;
}

function stripInlineMarkdown(str: string): string {
  return str
    .replace(INLINE_BOLD_RE, '$1')
    .replace(INLINE_UNDERLINE_RE, '$1')
    .replace(INLINE_ITALIC_RE, '$1')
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
  const escapedFont = escapeXml(fontFamily);
  const isBold = Boolean(run.bold || forceBold);
  const isItalic = Boolean(run.italic || forceItalic);
  const isUnderline = Boolean(run.underline);

  return `<w:r>
    <w:rPr>
      <w:rFonts w:ascii="${escapedFont}" w:hAnsi="${escapedFont}" w:cs="${escapedFont}"/>
      ${isBold ? '<w:b/><w:bCs/>' : ''}
      ${isItalic ? '<w:i/><w:iCs/>' : ''}
      ${isUnderline ? '<w:u w:val="single"/>' : ''}
      <w:sz w:val="${sizeHalfPt}"/>
      <w:szCs w:val="${sizeHalfPt}"/>
      ${run.align ? `<w:vertAlign w:val="${run.align}"/>` : ''}
    </w:rPr>
    <w:t xml:space="preserve">${escapeXml(run.text)}</w:t>
  </w:r>`;
}

function buildParagraphXml(opts: {
  text: string;
  format: DocumentFormatConfig;
  role: 'title' | 'h1' | 'h2' | 'h3' | 'body' | 'bullet' | 'numbered' | 'reference';
  pageBreakBefore?: boolean;
  keepNext?: boolean;
}): string {
  const { text, format, role, pageBreakBefore, keepNext } = opts;
  const shouldKeepNext =
    Boolean(keepNext) || role === 'h1' || role === 'h2' || role === 'h3';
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
    // Hanging indent 0.5 inch (720 twips) standard for APA/MLA/Harvard references; always left-aligned so long DOIs don't stretch
    indentXml = '<w:ind w:left="720" w:hanging="720"/>';
    jc = 'left';
  } else if (role === 'body' && format.firstLineIndent) {
    // First-line indent 0.5 inch = 720 twips
    indentXml = '<w:ind w:firstLine="720"/>';
  }

  const runs = parseInlineRuns(text);
  const runsXml = runs
    .map((r) => buildRunXml(r, font, sizeHalfPt, forceBold, forceItalic))
    .join('');

  return `<w:p>
    <w:pPr>
      ${pStyle}
      ${outlineLvlXml}
      ${shouldKeepNext ? '<w:keepNext/>' : ''}
      ${pageBreakBefore ? '<w:pageBreakBefore/>' : ''}
      <w:spacing w:before="${beforeTwips}" w:after="${afterTwips}" w:line="${lineTwips}" w:lineRule="auto"/>
      ${indentXml}
      <w:jc w:val="${jc}"/>
    </w:pPr>
    ${runsXml}
  </w:p>`;
}

function isMarkdownTableLine(line: string): boolean {
  const t = line.trim();
  if (!t.startsWith('|')) return false;
  return (t.match(/\|/g) || []).length >= 2;
}

function isMarkdownTableSeparatorLine(line: string): boolean {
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

const DECIMAL_STAT_PHRASE_RE =
  /^\d+\.\d+(?:\.\d+)*\s+(?:percent(?:age)?|points?|million|billion|trillion|thousand|hundred|times|fold|level|levels|years?|months?|weeks?|days?|hours?|minutes?|seconds?|kg|mg|km|cm|mm|usd|eur|gbp|vnd|triệu|tỷ|nghìn|ngàn|phần\s+trăm|lần|năm|tháng|tuần|ngày|giờ|phút|giây|điểm|mức|per\s+cent|out\s+of|of\s+(?:the|all|total)|more|less|higher|lower|greater|fewer|respondents?|participants?|students?|firms?|companies|cases?|samples?|observations?|units?|items?|dollars?|euros?)\b/i;

function parseMarkdownTableCells(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  return trimmed.split('|').map((c) => c.trim());
}

/**
 * Converts consecutive Markdown table lines (SWOT, SMART, PESTEL, Comparison Tables)
 * into a classic Microsoft Word "Table Grid" <w:tbl> (uniform crisp black gridlines,
 * clean white cells, bold header row, and cantSplit rows).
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
  // Reserve space for every column. Give longer text more room, with a cap for outliers.
  const weights = Array.from({ length: colCount }, (_, column) => {
    const longest = dataRows.reduce((max, row) => Math.max(max, row[column]?.length ?? 0), 0);
    return Math.sqrt(Math.max(16, Math.min(196, longest)));
  });
  const total = weights.reduce((sum, w) => sum + w, 0);
  const widths = weights.map(w => Math.floor(contentWidthTwips * (0.52 / colCount + 0.48 * w / total)));
  widths[widths.length - 1] += contentWidthTwips - widths.reduce((sum, w) => sum + w, 0);
  const escapedFont = escapeXml(format.fontFamily);
  const cellHalfPt = Math.max(18, Math.round(format.fontSizePt * 2) - 2);

  const gridColsXml = Array.from({ length: colCount })
    .map((_, i) => `<w:gridCol w:w="${widths[i]}"/>`)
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
            <w:tcW w:w="${widths[colIdx]}" w:type="dxa"/>
            <w:vAlign w:val="top"/>
          </w:tcPr>
          <w:p>
            <w:pPr>
              ${isHeader ? '<w:keepNext/>' : ''}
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
          <w:top w:val="single" w:sz="4" w:space="0" w:color="000000"/>
          <w:left w:val="single" w:sz="4" w:space="0" w:color="000000"/>
          <w:bottom w:val="single" w:sz="4" w:space="0" w:color="000000"/>
          <w:right w:val="single" w:sz="4" w:space="0" w:color="000000"/>
          <w:insideH w:val="single" w:sz="4" w:space="0" w:color="000000"/>
          <w:insideV w:val="single" w:sz="4" w:space="0" w:color="000000"/>
        </w:tblBorders>
        <w:tblCellMar>
          <w:top w:w="80" w:type="dxa"/>
          <w:left w:w="115" w:type="dxa"/>
          <w:bottom w:w="80" w:type="dxa"/>
          <w:right w:w="115" w:type="dxa"/>
        </w:tblCellMar>
      </w:tblPr>
      <w:tblGrid>${gridColsXml}</w:tblGrid>
      ${rowsXml}
    </w:tbl>
    <w:p><w:pPr><w:spacing w:before="0" w:after="120" w:line="240" w:lineRule="auto"/></w:pPr></w:p>`;
}

/**
 * Builds an authentic Microsoft Word Table of Contents (<w:sdt> + TOC field + pre-populated dot-leader entries)
 * designed to occupy its own standalone page with classic Word typography:
 * - Centered bold black heading with generous bottom breathing room
 * - Clean H1 (bold) / H2 (indented 0.25") / H3 (indented 0.5", italic) hierarchy
 * - Crisp non-bold dot leaders and regular right-aligned page numbers in the document font
 * - Right margin hanging guard (540 twips) so wrapped long headings never collide with page numbers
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
  const h3HalfPt = Math.max(20, baseHalfPt - 1);
  const headingHalfPt = baseHalfPt + 4;
  const marginTwips = Math.round((format.marginInch || 1.0) * 1440);
  const rightTabPosTwips = Math.max(6000, 11906 - marginTwips * 2);

  const tocHeadingParagraph = `<w:p>
        <w:pPr>
          <w:pStyle w:val="TOCHeading"/>
          <w:spacing w:before="0" w:after="320" w:line="276" w:lineRule="auto"/>
          <w:jc w:val="center"/>
        </w:pPr>
        <w:r>
          <w:rPr>
            <w:rFonts w:ascii="${escapedFont}" w:hAnsi="${escapedFont}" w:cs="${escapedFont}"/>
            <w:b/><w:bCs/>
            <w:color w:val="000000"/>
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
      entry.level === 'h3' ? 720 : entry.level === 'h2' ? 360 : 0;
    const isBold = entry.level === 'h1';
    const isItalic = entry.level === 'h3';
    const entryHalfPt = entry.level === 'h3' ? h3HalfPt : baseHalfPt;
    const beforeTwips =
      idx === 0 ? 0 : entry.level === 'h1' ? 140 : entry.level === 'h2' ? 50 : 30;
    const afterTwips = entry.level === 'h1' ? 60 : 40;
    const cleanTitle = stripInlineMarkdown(entry.title);

    const titleRPrXml = `<w:rPr>
            <w:rFonts w:ascii="${escapedFont}" w:hAnsi="${escapedFont}" w:cs="${escapedFont}"/>
            ${isBold ? '<w:b/><w:bCs/>' : ''}
            ${isItalic ? '<w:i/><w:iCs/>' : ''}
            <w:color w:val="000000"/>
            <w:sz w:val="${entryHalfPt}"/>
            <w:szCs w:val="${entryHalfPt}"/>
          </w:rPr>`;

    // Keep dot leader and page number crisp regular weight (never clunky bold dots)
    const leaderAndPageRPrXml = `<w:rPr>
            <w:rFonts w:ascii="${escapedFont}" w:hAnsi="${escapedFont}" w:cs="${escapedFont}"/>
            <w:color w:val="000000"/>
            <w:sz w:val="${entryHalfPt}"/>
            <w:szCs w:val="${entryHalfPt}"/>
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
          ${leftIndentTwips > 0 ? `<w:ind w:left="${leftIndentTwips}" w:right="540"/>` : '<w:ind w:right="540"/>'}
          <w:spacing w:before="${beforeTwips}" w:after="${afterTwips}" w:line="276" w:lineRule="auto"/>
          <w:jc w:val="left"/>
        </w:pPr>
        ${fieldBeginXml}
        <w:r>
          ${titleRPrXml}
          <w:t xml:space="preserve">${escapeXml(cleanTitle)}</w:t>
        </w:r>
        <w:r>
          ${leaderAndPageRPrXml}
          <w:tab/>
        </w:r>
        <w:r>
          ${leaderAndPageRPrXml}
          <w:t>${entry.pageNumber}</w:t>
        </w:r>
        ${fieldEndXml}
      </w:p>`;
  });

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
    </w:sdt>`;
}

/**
 * Guarantees the first block immediately after a standalone TOC begins at the exact top
 * of the next page (using <w:pageBreakBefore/> on the first <w:p> to avoid accidental
 * blank lines or blank pages even when the TOC fills a full page or is updated in Word).
 */
function ensureStandalonePageBreakBeforeBody(postTocBlocks: string[]): string[] {
  if (postTocBlocks.length === 0) return postTocBlocks;
  const first = postTocBlocks[0];
  if (first.includes('<w:pageBreakBefore/>')) return postTocBlocks;
  if (first.includes('<w:pPr>')) {
    return [
      first.replace('<w:pPr>', '<w:pPr>\n      <w:pageBreakBefore/>'),
      ...postTocBlocks.slice(1),
    ];
  }
  const fallbackBreak = `<w:p>
      <w:pPr><w:spacing w:before="0" w:after="0" w:line="240" w:lineRule="auto"/></w:pPr>
      <w:r><w:br w:type="page"/></w:r>
    </w:p>`;
  return [fallbackBreak, ...postTocBlocks];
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
    ext: 'png' | 'jpeg' | 'webp';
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
  const wordsPerPage = format.lineSpacing >= 2.0 ? 275 : 380;
  const startPageOffset = 1 + (hasCoverPage ? 1 : 0) + (includeToc ? 1 : 0);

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

  const pushBlockParagraphs = (rawContent: string, isRefSection = false) => {
    const lines = rawContent.split(/\r?\n/);
    let pendingTableLines: string[] = [];
    let activeRefSection = isRefSection;

    const flushPendingTable = () => {
      if (pendingTableLines.length === 0) return;
      const tblXml =
        pendingTableLines.length >= 2
          ? buildWordTableXml(pendingTableLines, format)
          : '';
      if (tblXml) {
        bodyParagraphsXml.push(tblXml);
        cumulativeWords +=
          pendingTableLines.reduce((s, l) => s + countWords(l), 0) + 40;
      } else {
        for (const rawPipeLine of pendingTableLines) {
          bodyParagraphsXml.push(
            buildParagraphXml({
              text: rawPipeLine,
              format,
              role: activeRefSection ? 'reference' : 'body',
            })
          );
          cumulativeWords += countWords(rawPipeLine);
        }
      }
      pendingTableLines = [];
    };

    for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
      const rawLine = lines[lineIdx];
      const trimmed = rawLine.trim();
      if (!trimmed) {
        flushPendingTable();
        continue;
      }

      if (!activeRefSection && isMarkdownTableLine(trimmed)) {
        pendingTableLines.push(trimmed);
        continue;
      }
      flushPendingTable();

      // Look ahead to the next non-empty line: if it starts a Markdown pipe table,
      // set <w:keepNext/> so table captions ("Table 2: ...") NEVER orphan at page bottom!
      let nextNonEmptyLine = '';
      for (let lookIdx = lineIdx + 1; lookIdx < lines.length; lookIdx++) {
        const cand = lines[lookIdx].trim();
        if (cand) {
          nextNonEmptyLine = cand;
          break;
        }
      }
      const followedByTable =
        !activeRefSection && Boolean(nextNonEmptyLine) && isMarkdownTableLine(nextNonEmptyLine);

      // Embed real image + academic caption when AI or author inserts [FIGURE: IMG_X]
      const figTag = parseFigureMarkerTag(trimmed);
      if (figTag) {
        const matchedImg = findSessionImageByTag(session.contextImages, figTag);
        if (!matchedImg) {
          // Drop orphan [FIGURE: IMG_X] tags when no matching image exists in session
          continue;
        }
        {
          const decoded = decodeBase64DataUrl(matchedImg.dataUrl);
          if (decoded) {
            figureCounter += 1;
            const firstImageRidNum = format.runningHeader?.trim() ? 5 : 4;
            const rId = `rId${firstImageRidNum + embeddedImages.length}`;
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

          // Graceful italic caption fallback when image format is unsupported (e.g. SVG) or decode fails
          figureCounter += 1;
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
    <w:spacing w:before="80" w:after="160" w:line="240" w:lineRule="auto"/>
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
          cumulativeWords += 12;
          continue;
        }
      }

      const currentPage =
        startPageOffset + Math.floor(cumulativeWords / wordsPerPage);

      // Use the same inline boundaries for outline detection and body text.
      // Asterisks between factors belong to the expression, even across sentences.
      const unheaded = trimmed.replace(/^[ \t]*#{1,6}[ \t]*/, '').trim();
      const cleanLine = stripInlineMarkdown(unheaded);
      const hasMarkdownH3 = /^#{3,6}[ \t]+/.test(trimmed);
      const hasMarkdownH2 = /^##[ \t]+/.test(trimmed);
      const hasMarkdownH1 = /^#[ \t]+/.test(trimmed);
      const isImplicitHeadingCandidate =
        !activeRefSection &&
        cleanLine.length <= 110 &&
        countWords(cleanLine) <= 14 &&
        !/[.,;?!]["'”’)\]]*$/.test(cleanLine) &&
        !DECIMAL_STAT_PHRASE_RE.test(cleanLine);
      const isExplicitH3 =
        hasMarkdownH3 ||
        (isImplicitHeadingCandidate &&
          /^\d+\.\d+\.\d+(?:\.\d+)*\s+[A-Za-zÀ-ỹ0-9]/.test(cleanLine));
      const isExplicitH2 =
        hasMarkdownH2 ||
        (isImplicitHeadingCandidate &&
          /^\d+\.\d+\s+[A-Za-zÀ-ỹ0-9]/.test(cleanLine));
      const isExplicitH1 =
        hasMarkdownH1 ||
        (!isRefSection &&
          cleanLine.length <= 65 &&
          countWords(cleanLine) <= 6 &&
          !/[.,;?!]$/.test(cleanLine) &&
          isReferencesSectionTitle(cleanLine));

      if (!isRefSection) {
        if (
          (isExplicitH1 || isExplicitH2 || isExplicitH3) &&
          isReferencesSectionTitle(cleanLine)
        ) {
          activeRefSection = true;
        } else if (isExplicitH1) {
          activeRefSection = false;
        }
      }

      if (isExplicitH3) {
        collectedHeadings.push({
          title: cleanLine,
          level: 'h3',
          pageNumber: currentPage,
        });
        bodyParagraphsXml.push(
          buildParagraphXml({
            text: cleanLine,
            format,
            role: 'h3',
          })
        );
      } else if (isExplicitH2) {
        collectedHeadings.push({
          title: cleanLine,
          level: 'h2',
          pageNumber: currentPage,
        });
        bodyParagraphsXml.push(
          buildParagraphXml({
            text: cleanLine,
            format,
            role: 'h2',
          })
        );
      } else if (isExplicitH1) {
        const needsRefBreak =
          activeRefSection &&
          format.preset === 'APA7' &&
          bodyParagraphsXml.length > 0;
        collectedHeadings.push({
          title: cleanLine,
          level: 'h1',
          pageNumber: currentPage,
        });
        bodyParagraphsXml.push(
          buildParagraphXml({
            text: cleanLine,
            format,
            role: 'h1',
            pageBreakBefore: needsRefBreak,
          })
        );
      } else if (/^[-*•]\s+/.test(cleanLine)) {
        const cleanBullet = cleanLine.replace(/^[-*•]\s+/, '• ');
        bodyParagraphsXml.push(
          buildParagraphXml({
            text: cleanBullet,
            format,
            role: 'bullet',
          })
        );
      } else if (/^\d+\.\s+/.test(cleanLine) && !activeRefSection) {
        bodyParagraphsXml.push(
          buildParagraphXml({
            text: cleanLine,
            format,
            role: 'numbered',
          })
        );
      } else {
        const displayLine = activeRefSection
          ? italicizeBookOrVenueInReference(cleanLine)
          : unheaded;
        bodyParagraphsXml.push(
          buildParagraphXml({
            text: displayLine,
            format,
            role: activeRefSection ? 'reference' : 'body',
            keepNext: followedByTable,
          })
        );
      }
      cumulativeWords += countWords(trimmed);
    }
    flushPendingTable();
  };

  if (session.viewMode === 'full_paper' && session.fullPaperOverride?.trim()) {
    const { outline: renumSingle } = renumberMarkdownTablesAcrossOutline([
      {
        id: 'full_override',
        order: 1,
        title: session.topic || 'Full Paper',
        headingLevel: 'h1',
        targetWords: session.targetWordCount,
        guidanceNotes: '',
        content: session.fullPaperOverride,
        status: 'completed',
      },
    ]);
    pushBlockParagraphs(renumSingle[0]?.content || session.fullPaperOverride);
  } else {
    const { outline: normalizedOutline } = renumberMarkdownTablesAcrossOutline(
      session.outline
    );
    for (const sec of normalizedOutline) {
      const isRefSection = isReferencesSectionTitle(sec.title);
      if (sec.title.trim()) {
        const headingLevel = sec.headingLevel || 'h1';
        const needsPageBreakBefore =
          isRefSection &&
          (format.preset === 'APA7' ||
            session.citationStyle === 'APA' ||
            session.citationStyle === 'Harvard') &&
          bodyParagraphsXml.length > 0;
        if (needsPageBreakBefore && cumulativeWords % wordsPerPage > 0) {
          cumulativeWords =
            (Math.floor(cumulativeWords / wordsPerPage) + 1) * wordsPerPage;
        }
        const currentPage =
          startPageOffset + Math.floor(cumulativeWords / wordsPerPage);
        collectedHeadings.push({
          title: sec.title.trim(),
          level: headingLevel,
          pageNumber: currentPage,
        });
        bodyParagraphsXml.push(
          buildParagraphXml({
            text: sec.title.trim(),
            format,
            role: headingLevel,
            pageBreakBefore: needsPageBreakBefore,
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

  // Word needs a paragraph after a final table. Keep it from becoming a blank page.
  const last = bodyParagraphsXml.length - 1;
  if (last >= 0 && bodyParagraphsXml[last].includes('</w:tbl>')) {
    bodyParagraphsXml[last] = bodyParagraphsXml[last].replace(
      /w:after="120" w:line="240" w:lineRule="auto"(?=\/><\/w:pPr><\/w:p>\s*$)/,
      'w:after="0" w:line="20" w:lineRule="exact"',
    );
  }

  const postTocBodyBlocks = [
    ...(!coverPageXml ? titleParagraphsXml : []),
    ...bodyParagraphsXml,
  ];
  const finalPostTocBlocks = tocXml
    ? ensureStandalonePageBreakBeforeBody(postTocBodyBlocks)
    : postTocBodyBlocks;

  const allParagraphsXml = [
    ...(coverPageXml ? [coverPageXml] : []),
    ...(tocXml ? [tocXml] : []),
    ...finalPostTocBlocks,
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
  const hasRunningHeader = runningHeaderText.length > 0;

  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">
  <w:body>
    ${allParagraphsXml.join('\n    ')}
    <w:sectPr>
      ${hasRunningHeader ? '<w:headerReference w:type="default" r:id="rId4"/>' : ''}
      ${format.includePageNumbers ? '<w:footerReference w:type="default" r:id="rId3"/>' : ''}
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
      <w:ind w:right="540"/>
      <w:spacing w:before="140" w:after="60" w:line="276" w:lineRule="auto"/>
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
      <w:ind w:left="360" w:right="540"/>
      <w:spacing w:before="50" w:after="40" w:line="276" w:lineRule="auto"/>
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
      <w:ind w:left="720" w:right="540"/>
      <w:spacing w:before="30" w:after="40" w:line="276" w:lineRule="auto"/>
    </w:pPr>
  </w:style>
</w:styles>`;

  const settingsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:settings xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  ${tocXml ? '<w:updateFields w:val="true"/>' : ''}
</w:settings>`;

  const headerXml = hasRunningHeader
    ? `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:p>
    <w:pPr>
      <w:jc w:val="right"/>
    </w:pPr>
    <w:r>
      <w:rPr>
        <w:rFonts w:ascii="${escapedFont}" w:hAnsi="${escapedFont}" w:cs="${escapedFont}"/>
        <w:color w:val="595959"/>
        <w:sz w:val="${Math.max(18, baseHalfPt - 4)}"/>
        <w:szCs w:val="${Math.max(18, baseHalfPt - 4)}"/>
      </w:rPr>
      <w:t xml:space="preserve">${escapeXml(runningHeaderText)}</w:t>
    </w:r>
  </w:p>
</w:hdr>`
    : '';

  const footerXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:ftr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:p>
    <w:pPr>
      <w:jc w:val="center"/>
    </w:pPr>
    <w:r>
      <w:rPr>
        <w:rFonts w:ascii="${escapedFont}" w:hAnsi="${escapedFont}" w:cs="${escapedFont}"/>
        <w:sz w:val="${Math.max(18, baseHalfPt - 2)}"/>
        <w:szCs w:val="${Math.max(18, baseHalfPt - 2)}"/>
      </w:rPr>
      <w:fldChar w:fldCharType="begin"/>
    </w:r>
    <w:r>
      <w:rPr>
        <w:rFonts w:ascii="${escapedFont}" w:hAnsi="${escapedFont}" w:cs="${escapedFont}"/>
        <w:sz w:val="${Math.max(18, baseHalfPt - 2)}"/>
        <w:szCs w:val="${Math.max(18, baseHalfPt - 2)}"/>
      </w:rPr>
      <w:instrText xml:space="preserve"> PAGE </w:instrText>
    </w:r>
    <w:r>
      <w:rPr>
        <w:rFonts w:ascii="${escapedFont}" w:hAnsi="${escapedFont}" w:cs="${escapedFont}"/>
        <w:sz w:val="${Math.max(18, baseHalfPt - 2)}"/>
        <w:szCs w:val="${Math.max(18, baseHalfPt - 2)}"/>
      </w:rPr>
      <w:fldChar w:fldCharType="separate"/>
    </w:r>
    <w:r>
      <w:rPr>
        <w:rFonts w:ascii="${escapedFont}" w:hAnsi="${escapedFont}" w:cs="${escapedFont}"/>
        <w:sz w:val="${Math.max(18, baseHalfPt - 2)}"/>
        <w:szCs w:val="${Math.max(18, baseHalfPt - 2)}"/>
      </w:rPr>
      <w:t>1</w:t>
    </w:r>
    <w:r>
      <w:rPr>
        <w:rFonts w:ascii="${escapedFont}" w:hAnsi="${escapedFont}" w:cs="${escapedFont}"/>
        <w:sz w:val="${Math.max(18, baseHalfPt - 2)}"/>
        <w:szCs w:val="${Math.max(18, baseHalfPt - 2)}"/>
      </w:rPr>
      <w:fldChar w:fldCharType="end"/>
    </w:r>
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
  <Default Extension="webp" ContentType="image/webp"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
  <Override PartName="/word/settings.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml"/>
  <Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/>
  ${hasRunningHeader ? '<Override PartName="/word/header1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/>' : ''}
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
${hasRunningHeader ? '  <Relationship Id="rId4" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="header1.xml"/>\n' : ''}${imageRelsLines}
</Relationships>`;

  const zip = new JSZip();
  zip.file('[Content_Types].xml', contentTypesXml);
  zip.file('_rels/.rels', rootRelsXml);
  zip.file('docProps/core.xml', corePropsXml);
  zip.file('docProps/app.xml', appPropsXml);
  zip.file('word/document.xml', documentXml);
  zip.file('word/styles.xml', stylesXml);
  zip.file('word/settings.xml', settingsXml);
  zip.file('word/footer1.xml', footerXml);
  if (hasRunningHeader) {
    zip.file('word/header1.xml', headerXml);
  }
  zip.file('word/_rels/document.xml.rels', docRelsXml);
  for (const img of embeddedImages) {
    zip.file(`word/media/${img.fileName}`, img.bytes);
  }

  const blob = await zip.generateAsync({
    type: 'blob',
    mimeType:
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  });

  const normalizedTopicSlug = (session.topic || 'Paper')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48);

  const safeBaseName =
    customFileName ||
    `${session.linkedOrderCode || 'Research'}_${normalizedTopicSlug || 'Paper'}.docx`;

  const finalName = safeBaseName.toLowerCase().endsWith('.docx')
    ? safeBaseName
    : `${safeBaseName}.docx`;

  return new File([blob], finalName, {
    type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  });
}
