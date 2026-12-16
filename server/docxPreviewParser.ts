import JSZip from 'jszip';

export interface DocxPreviewRun {
  text: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  sup?: boolean;
  sub?: boolean;
  isMath?: boolean;
  color?: string;
}

export interface DocxPreviewTableCell {
  text: string;
  paragraphs: Array<{
    text: string;
    runs?: DocxPreviewRun[];
    align?: 'left' | 'center' | 'right' | 'justify';
  }>;
  colSpan?: number;
  rowSpan?: number;
  isHeader?: boolean;
  align?: 'left' | 'center' | 'right' | 'justify';
  bgColor?: string;
}

export interface DocxPreviewTableRow {
  isHeader?: boolean;
  cells: DocxPreviewTableCell[];
}

export interface DocxPreviewBlock {
  text: string;
  runs?: DocxPreviewRun[];
  kind: 'h1' | 'h2' | 'h3' | 'toc' | 'p' | 'table' | 'image' | 'equation';
  leftText?: string;
  rightText?: string;
  listMarker?: string;
  listLevel?: number;
  align?: 'left' | 'center' | 'right' | 'justify';
  bold?: boolean;
  fontSizePt?: number;
  indentLeftPx?: number;
  firstLineIndentPx?: number;
  spaceBeforePx?: number;
  spaceAfterPx?: number;
  hasBottomBorder?: boolean;
  // Table fields (kind === 'table')
  rows?: DocxPreviewTableRow[];
  borderless?: boolean;
  // Image fields (kind === 'image')
  imageDataUrl?: string;
  imageWidthPx?: number;
  imageHeightPx?: number;
  imageAlt?: string;
  imageRedacted?: boolean;
}

export interface DocxPreviewPage {
  pageNumber: number;
  blurred: boolean;
  blocks: DocxPreviewBlock[];
}

export interface DocxPreviewResult {
  fileName: string;
  defaultFontFamily: string;
  hasPageBorder: boolean;
  totalPages: number;
  totalWords: number;
  tablesCount: number;
  imagesCount: number;
  equationsCount: number;
  isLocked: boolean;
  previewLimit: number;
  hiddenPagesCount: number;
  pages: DocxPreviewPage[];
}

const MAX_EMBEDDED_IMAGE_BYTES = 1_500_000;
const MAX_TOTAL_EMBEDDED_IMAGE_BYTES = 6_000_000;

function decodeXml(s: string): string {
  return s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (m, n) => {
      const cp = Number.parseInt(n, 10);
      return Number.isFinite(cp) && cp >= 0 && cp <= 0x10ffff
        ? String.fromCodePoint(cp)
        : m;
    })
    .replace(/&#x([0-9a-fA-F]+);/gi, (m, h) => {
      const cp = Number.parseInt(h, 16);
      return Number.isFinite(cp) && cp >= 0 && cp <= 0x10ffff
        ? String.fromCodePoint(cp)
        : m;
    })
    .replace(/&amp;/g, '&');
}

/**
 * Strip balanced XML blocks for a given tag name (e.g. `mc:Fallback`, `w:del`, `w:proofErr`).
 * Nesting-safe so nested elements of the same tag never truncate early.
 */
function stripBalancedElements(xml: string, tagName: string): string {
  const openPrefix = `<${tagName}`;
  const closeTag = `</${tagName}>`;
  let out = '';
  let pos = 0;

  while (pos < xml.length) {
    const start = xml.indexOf(openPrefix, pos);
    if (start === -1) {
      out += xml.slice(pos);
      break;
    }
    const nextCh = xml[start + openPrefix.length];
    if (
      nextCh !== '>' &&
      nextCh !== '/' &&
      nextCh !== ' ' &&
      nextCh !== '\t' &&
      nextCh !== '\n' &&
      nextCh !== '\r'
    ) {
      out += xml.slice(pos, start + openPrefix.length);
      pos = start + openPrefix.length;
      continue;
    }

    out += xml.slice(pos, start);
    const gt = xml.indexOf('>', start);
    if (gt === -1) break;
    if (xml[gt - 1] === '/') {
      pos = gt + 1;
      continue;
    }

    let depth = 1;
    let scan = gt + 1;
    while (depth > 0 && scan < xml.length) {
      const nextOpen = xml.indexOf(openPrefix, scan);
      const nextClose = xml.indexOf(closeTag, scan);
      if (nextClose === -1) {
        scan = xml.length;
        break;
      }
      if (nextOpen !== -1 && nextOpen < nextClose) {
        const ch = xml[nextOpen + openPrefix.length];
        const openGt = xml.indexOf('>', nextOpen);
        if (
          (ch === '>' || ch === '/' || ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') &&
          openGt !== -1
        ) {
          if (xml[openGt - 1] !== '/') depth += 1;
          scan = openGt + 1;
        } else {
          scan = nextOpen + openPrefix.length;
        }
      } else {
        depth -= 1;
        scan = nextClose + closeTag.length;
      }
    }
    pos = scan;
  }

  return out;
}

/**
 * Find the matching closing tag index (exclusive end of the element) starting at `openStart`
 * where `xml[openStart] === '<'`. Handles self-closing tags and arbitrarily nested same-name tags.
 */
function findMatchingElementEnd(
  xml: string,
  openStart: number,
  tagName: string
): { openTagEnd: number; end: number; selfClosing: boolean } {
  const openTagEnd = xml.indexOf('>', openStart);
  if (openTagEnd === -1) {
    return { openTagEnd: xml.length, end: xml.length, selfClosing: true };
  }
  if (xml[openTagEnd - 1] === '/') {
    return { openTagEnd, end: openTagEnd + 1, selfClosing: true };
  }

  const openPrefix = `<${tagName}`;
  const closeTag = `</${tagName}>`;
  let depth = 1;
  let scan = openTagEnd + 1;

  while (depth > 0 && scan < xml.length) {
    const nextOpen = xml.indexOf(openPrefix, scan);
    const nextClose = xml.indexOf(closeTag, scan);
    if (nextClose === -1) {
      return { openTagEnd, end: xml.length, selfClosing: false };
    }
    if (nextOpen !== -1 && nextOpen < nextClose) {
      const ch = xml[nextOpen + openPrefix.length];
      const nextGt = xml.indexOf('>', nextOpen);
      if (
        (ch === '>' || ch === '/' || ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') &&
        nextGt !== -1
      ) {
        if (xml[nextGt - 1] !== '/') depth += 1;
        scan = nextGt + 1;
      } else {
        scan = nextOpen + openPrefix.length;
      }
    } else {
      depth -= 1;
      scan = nextClose + closeTag.length;
    }
  }
  return { openTagEnd, end: scan, selfClosing: false };
}

interface DirectElementSlice {
  tagName: string;
  xml: string;
  innerXml: string;
}

/**
 * Extracts direct child elements matching `allowedTags` (preserving document order, skipping deeper nesting).
 */
function extractDirectChildren(
  containerInnerXml: string,
  allowedTags: Set<string>
): DirectElementSlice[] {
  const result: DirectElementSlice[] = [];
  let pos = 0;
  const len = containerInnerXml.length;

  while (pos < len) {
    const lt = containerInnerXml.indexOf('<', pos);
    if (lt === -1) break;
    const nextChar = containerInnerXml[lt + 1];
    if (!nextChar || nextChar === '/' || nextChar === '!' || nextChar === '?') {
      const gt = containerInnerXml.indexOf('>', lt);
      if (gt === -1) break;
      pos = gt + 1;
      continue;
    }

    let nameEnd = lt + 1;
    while (
      nameEnd < len &&
      containerInnerXml[nameEnd] !== '>' &&
      containerInnerXml[nameEnd] !== '/' &&
      containerInnerXml[nameEnd] !== ' ' &&
      containerInnerXml[nameEnd] !== '\t' &&
      containerInnerXml[nameEnd] !== '\n' &&
      containerInnerXml[nameEnd] !== '\r'
    ) {
      nameEnd += 1;
    }
    const tagName = containerInnerXml.slice(lt + 1, nameEnd);
    const { openTagEnd, end, selfClosing } = findMatchingElementEnd(
      containerInnerXml,
      lt,
      tagName
    );
    if (allowedTags.has(tagName)) {
      const closeLen = selfClosing ? 0 : `</${tagName}>`.length;
      const innerXml = selfClosing
        ? ''
        : containerInnerXml.slice(openTagEnd + 1, Math.max(openTagEnd + 1, end - closeLen));
      result.push({
        tagName,
        xml: containerInnerXml.slice(lt, end),
        innerXml,
      });
    }
    pos = Math.max(end, lt + 1);
  }

  return result;
}

function getFirstDirectChild(
  containerInnerXml: string,
  tagName: string
): DirectElementSlice | null {
  const list = extractDirectChildren(containerInnerXml, new Set([tagName]));
  return list[0] || null;
}

/** Convert OMML (`<m:oMath>` / `<m:oMathPara>`) XML into crisp readable Unicode math text. */
function extractOmmlText(mathInnerXml: string): string {
  const walkNode = (inner: string): string => {
    const parts: string[] = [];
    let pos = 0;
    const len = inner.length;

    while (pos < len) {
      const lt = inner.indexOf('<', pos);
      if (lt === -1) break;
      const nc = inner[lt + 1];
      if (!nc || nc === '/' || nc === '!' || nc === '?') {
        const gt = inner.indexOf('>', lt);
        if (gt === -1) break;
        pos = gt + 1;
        continue;
      }
      let nameEnd = lt + 1;
      while (
        nameEnd < len &&
        !/[\s/>]/.test(inner[nameEnd])
      ) {
        nameEnd += 1;
      }
      const tag = inner.slice(lt + 1, nameEnd);
      const { openTagEnd, end, selfClosing } = findMatchingElementEnd(inner, lt, tag);
      const childInner = selfClosing
        ? ''
        : inner.slice(openTagEnd + 1, Math.max(openTagEnd + 1, end - tag.length - 3));

      if (tag === 'm:t' || tag === 'w:t') {
        parts.push(decodeXml(childInner));
      } else if (tag === 'm:f') {
        const num = getFirstDirectChild(childInner, 'm:num');
        const den = getFirstDirectChild(childInner, 'm:den');
        const numTxt = num ? walkNode(num.innerXml).trim() : '';
        const denTxt = den ? walkNode(den.innerXml).trim() : '';
        if (numTxt || denTxt) {
          parts.push(`(${numTxt})/(${denTxt})`);
        }
      } else if (tag === 'm:sSup') {
        const e = getFirstDirectChild(childInner, 'm:e');
        const sup = getFirstDirectChild(childInner, 'm:sup');
        const base = e ? walkNode(e.innerXml).trim() : '';
        const supTxt = sup ? walkNode(sup.innerXml).trim() : '';
        parts.push(supTxt ? `${base}^(${supTxt})` : base);
      } else if (tag === 'm:sSub') {
        const e = getFirstDirectChild(childInner, 'm:e');
        const sub = getFirstDirectChild(childInner, 'm:sub');
        const base = e ? walkNode(e.innerXml).trim() : '';
        const subTxt = sub ? walkNode(sub.innerXml).trim() : '';
        parts.push(subTxt ? `${base}_${subTxt}` : base);
      } else if (tag === 'm:sSubSup') {
        const e = getFirstDirectChild(childInner, 'm:e');
        const sub = getFirstDirectChild(childInner, 'm:sub');
        const sup = getFirstDirectChild(childInner, 'm:sup');
        const base = e ? walkNode(e.innerXml).trim() : '';
        const subTxt = sub ? walkNode(sub.innerXml).trim() : '';
        const supTxt = sup ? walkNode(sup.innerXml).trim() : '';
        parts.push(`${base}${subTxt ? `_${subTxt}` : ''}${supTxt ? `^(${supTxt})` : ''}`);
      } else if (tag === 'm:rad') {
        const deg = getFirstDirectChild(childInner, 'm:deg');
        const e = getFirstDirectChild(childInner, 'm:e');
        const degTxt = deg ? walkNode(deg.innerXml).trim() : '';
        const bodyTxt = e ? walkNode(e.innerXml).trim() : '';
        parts.push(degTxt ? `${degTxt}√(${bodyTxt})` : `√(${bodyTxt})`);
      } else if (tag === 'm:nary') {
        const chrMatch = childInner.match(/<m:chr\b[^>]*m:val="([^"]+)"/i);
        const sym = chrMatch ? decodeXml(chrMatch[1]) : '∑';
        const sub = getFirstDirectChild(childInner, 'm:sub');
        const sup = getFirstDirectChild(childInner, 'm:sup');
        const e = getFirstDirectChild(childInner, 'm:e');
        const subTxt = sub ? walkNode(sub.innerXml).trim() : '';
        const supTxt = sup ? walkNode(sup.innerXml).trim() : '';
        const bodyTxt = e ? walkNode(e.innerXml).trim() : '';
        parts.push(
          `${sym}${subTxt ? `_(${subTxt})` : ''}${supTxt ? `^(${supTxt})` : ''} ${bodyTxt}`.trim()
        );
      } else if (tag === 'm:d') {
        const beg = childInner.match(/<m:begChr\b[^>]*m:val="([^"]*)"/i)?.[1] ?? '(';
        const endChr = childInner.match(/<m:endChr\b[^>]*m:val="([^"]*)"/i)?.[1] ?? ')';
        const sep = childInner.match(/<m:sepChr\b[^>]*m:val="([^"]*)"/i)?.[1] ?? ', ';
        const elems = extractDirectChildren(childInner, new Set(['m:e']));
        const innerJoined = elems.map((el) => walkNode(el.innerXml).trim()).join(sep);
        parts.push(`${decodeXml(beg)}${innerJoined}${decodeXml(endChr)}`);
      } else if (
        tag !== 'm:rPr' &&
        tag !== 'w:rPr' &&
        tag !== 'm:ctrlPr' &&
        tag !== 'm:fPr' &&
        tag !== 'm:radPr' &&
        tag !== 'm:naryPr' &&
        tag !== 'm:dPr' &&
        tag !== 'm:sSupPr' &&
        tag !== 'm:sSubPr' &&
        tag !== 'm:sSubSupPr'
      ) {
        parts.push(walkNode(childInner));
      }

      pos = Math.max(end, lt + 1);
    }

    return parts.join('');
  };

  return walkNode(mathInnerXml)
    .replace(/\s+/g, ' ')
    .replace(/\(\s+/g, '(')
    .replace(/\s+\)/g, ')')
    .trim();
}

interface NumberingLevelDef {
  numFmt: string;
  lvlText: string;
  start: number;
}

function parseNumberingDefinitions(
  numberingXml: string
): Map<string, Map<number, NumberingLevelDef>> {
  const numIdToLevels = new Map<string, Map<number, NumberingLevelDef>>();
  if (!numberingXml) return numIdToLevels;

  const abstractMap = new Map<string, Map<number, NumberingLevelDef>>();
  const abstractRx = /<w:abstractNum\b[^>]*w:abstractNumId="(\d+)"[^>]*>([\s\S]*?)<\/w:abstractNum>/g;
  let am: RegExpExecArray | null;
  while ((am = abstractRx.exec(numberingXml)) !== null) {
    const absId = am[1];
    const body = am[2];
    const lvls = new Map<number, NumberingLevelDef>();
    const lvlRx = /<w:lvl\b[^>]*w:ilvl="(\d+)"[^>]*>([\s\S]*?)<\/w:lvl>/g;
    let lm: RegExpExecArray | null;
    while ((lm = lvlRx.exec(body)) !== null) {
      const ilvl = Number.parseInt(lm[1], 10);
      const lBody = lm[2];
      const numFmt = lBody.match(/<w:numFmt\b[^>]*w:val="([^"]+)"/i)?.[1] || 'bullet';
      const lvlText = decodeXml(
        lBody.match(/<w:lvlText\b[^>]*w:val="([^"]*)"/i)?.[1] || '•'
      );
      const start = Number.parseInt(
        lBody.match(/<w:start\b[^>]*w:val="(\d+)"/i)?.[1] || '1',
        10
      );
      lvls.set(ilvl, {
        numFmt,
        lvlText,
        start: Number.isFinite(start) ? start : 1,
      });
    }
    abstractMap.set(absId, lvls);
  }

  const numRx = /<w:num\b[^>]*w:numId="(\d+)"[^>]*>([\s\S]*?)<\/w:num>/g;
  let nm: RegExpExecArray | null;
  while ((nm = numRx.exec(numberingXml)) !== null) {
    const numId = nm[1];
    const absRef = nm[2].match(/<w:abstractNumId\b[^>]*w:val="(\d+)"/i)?.[1];
    if (absRef && abstractMap.has(absRef)) {
      numIdToLevels.set(numId, abstractMap.get(absRef)!);
    }
  }

  return numIdToLevels;
}

function toRoman(n: number, upper: boolean): string {
  const vals: Array<[number, string]> = [
    [1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'],
    [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'],
    [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i'],
  ];
  let rem = Math.max(1, n);
  let out = '';
  for (const [v, s] of vals) {
    while (rem >= v) {
      out += s;
      rem -= v;
    }
  }
  return upper ? out.toUpperCase() : out;
}

function formatListNumber(val: number, numFmt: string): string {
  if (numFmt === 'lowerLetter') {
    return String.fromCharCode(97 + ((Math.max(1, val) - 1) % 26));
  }
  if (numFmt === 'upperLetter') {
    return String.fromCharCode(65 + ((Math.max(1, val) - 1) % 26));
  }
  if (numFmt === 'lowerRoman') return toRoman(val, false);
  if (numFmt === 'upperRoman') return toRoman(val, true);
  return String(val);
}

function parseRelationships(relsXml: string): Map<string, string> {
  const map = new Map<string, string>();
  if (!relsXml) return map;
  const rx = /<Relationship\b([^>]+)\/?>/g;
  let m: RegExpExecArray | null;
  while ((m = rx.exec(relsXml)) !== null) {
    const attrs = m[1];
    const id = attrs.match(/\bId="([^"]+)"/)?.[1];
    const target = attrs.match(/\bTarget="([^"]+)"/)?.[1];
    const mode = attrs.match(/\bTargetMode="([^"]+)"/)?.[1];
    if (id && target && mode !== 'External') {
      map.set(id, target);
    }
  }
  return map;
}

function mimeFromMediaPath(mediaPath: string): string | null {
  const lower = mediaPath.toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.svg')) return 'image/svg+xml';
  if (lower.endsWith('.bmp')) return 'image/bmp';
  return null;
}

function maskLockedText(input: string): string {
  const glyphs = 'aeiounrstlcdmpbg';
  let idx = 0;
  return input.replace(/[A-Za-zÀ-ỹ0-9]/g, (ch) => {
    idx += 1;
    const rep = glyphs[(idx * 7 + ch.charCodeAt(0)) % glyphs.length];
    return ch === ch.toUpperCase() && ch !== ch.toLowerCase()
      ? rep.toUpperCase()
      : rep;
  });
}

function parseStyleMap(stylesXml: string): Map<string, { name: string; outlineLvl?: number; bold?: boolean }> {
  const map = new Map<string, { name: string; outlineLvl?: number; bold?: boolean }>();
  if (!stylesXml) return map;
  const rx = /<w:style\b[^>]*w:styleId="([^"]+)"[^>]*>([\s\S]*?)<\/w:style>/g;
  let m: RegExpExecArray | null;
  while ((m = rx.exec(stylesXml)) !== null) {
    const id = m[1].toLowerCase();
    const body = m[2];
    const name = (body.match(/<w:name\b[^>]*w:val="([^"]+)"/i)?.[1] || '').toLowerCase();
    const outlineMatch = body.match(/<w:outlineLvl\b[^>]*w:val="(\d+)"/i);
    const outlineLvl = outlineMatch ? Number.parseInt(outlineMatch[1], 10) : undefined;
    const bold = /<w:b(?:\s|\/|>)/i.test(body) && !/<w:b\s+w:val="0"/i.test(body);
    map.set(id, { name, outlineLvl, bold });
  }
  return map;
}

export async function buildDocxPreviewPayload(params: {
  fileBuffer: Buffer;
  fileName: string;
  isLockedForViewer: boolean;
  rawPreviewLimit: number;
}): Promise<DocxPreviewResult> {
  const { fileBuffer, fileName, isLockedForViewer, rawPreviewLimit } = params;

  const zip = await JSZip.loadAsync(fileBuffer);
  const entryNames = Object.keys(zip.files);
  if (entryNames.length > 500) {
    throw new Error('Tệp Word (.docx) vượt quá giới hạn an toàn cấu trúc ZIP.');
  }
  if (zip.file('word/vbaProject.bin')) {
    throw new Error('Tệp Word chứa Macro VBA không được phép xem trước.');
  }
  const docXmlFile = zip.file('word/document.xml');
  if (!docXmlFile) {
    throw new Error('Tệp Word (.docx) không hợp lệ.');
  }

  const rawXml = await docXmlFile.async('string');
  const stylesXml = (await zip.file('word/styles.xml')?.async('string')) || '';
  const numberingXml = (await zip.file('word/numbering.xml')?.async('string')) || '';
  const relsXml = (await zip.file('word/_rels/document.xml.rels')?.async('string')) || '';

  const styleMap = parseStyleMap(stylesXml);
  const numDefs = parseNumberingDefinitions(numberingXml);
  const relsMap = parseRelationships(relsXml);

  const fontMatch =
    stylesXml.match(/<w:rFonts\b[^>]*w:ascii="([^"]+)"/i) ||
    rawXml.match(/<w:rFonts\b[^>]*w:ascii="([^"]+)"/i);
  const defaultFontFamily = fontMatch?.[1] || 'Times New Roman';
  const hasPageBorder = /<w:pgBorders\b/i.test(rawXml);

  // Strip Fallback & deleted tracked changes so shapes/textboxes never duplicate and deleted text never ghosts
  const cleanedXml = stripBalancedElements(
    stripBalancedElements(rawXml, 'mc:Fallback'),
    'w:del'
  );

  // Extract <w:body> inner XML cleanly
  const bodyOpenIdx = cleanedXml.indexOf('<w:body');
  let bodyInnerXml = cleanedXml;
  if (bodyOpenIdx !== -1) {
    const { openTagEnd, end, selfClosing } = findMatchingElementEnd(
      cleanedXml,
      bodyOpenIdx,
      'w:body'
    );
    if (!selfClosing) {
      bodyInnerXml = cleanedXml.slice(openTagEnd + 1, Math.max(openTagEnd + 1, end - '</w:body>'.length));
    }
  }

  // Resolve embedded image bytes lazily with size budget
  let totalEmbeddedImageBytes = 0;
  const imageCache = new Map<
    string,
    { dataUrl?: string; alt?: string; unsupported?: boolean }
  >();

  const loadEmbeddedImage = async (
    rId: string
  ): Promise<{ dataUrl?: string; alt?: string; unsupported?: boolean }> => {
    if (imageCache.has(rId)) return imageCache.get(rId)!;
    const rawTarget = relsMap.get(rId);
    if (!rawTarget) {
      const miss = { unsupported: true };
      imageCache.set(rId, miss);
      return miss;
    }
    const normTarget = rawTarget
      .replace(/^\/+/, '')
      .replace(/^\.\.\//, '')
      .replace(/^word\//i, '');
    const zipEntry = zip.file(`word/${normTarget}`) || zip.file(normTarget);
    if (!zipEntry) {
      const miss = { unsupported: true };
      imageCache.set(rId, miss);
      return miss;
    }
    const mime = mimeFromMediaPath(normTarget);
    if (!mime) {
      const unsupported = { unsupported: true, alt: normTarget.split('/').pop() };
      imageCache.set(rId, unsupported);
      return unsupported;
    }
    const bytes = await zipEntry.async('nodebuffer');
    if (
      bytes.length > MAX_EMBEDDED_IMAGE_BYTES ||
      totalEmbeddedImageBytes + bytes.length > MAX_TOTAL_EMBEDDED_IMAGE_BYTES
    ) {
      const capped = { unsupported: true, alt: normTarget.split('/').pop() };
      imageCache.set(rId, capped);
      return capped;
    }
    totalEmbeddedImageBytes += bytes.length;
    const loaded = {
      dataUrl: `data:${mime};base64,${bytes.toString('base64')}`,
      alt: normTarget.split('/').pop(),
    };
    imageCache.set(rId, loaded);
    return loaded;
  };

  // Numbering counters per numId -> level -> count
  const listCounters = new Map<string, number[]>();
  const nextListMarker = (numId: string, ilvl: number): string => {
    const levels = numDefs.get(numId);
    const def = levels?.get(ilvl);
    if (!def || def.numFmt === 'bullet') {
      return ilvl === 0 ? '•' : ilvl === 1 ? '◦' : '▪';
    }
    if (def.numFmt === 'none') return '';
    let arr = listCounters.get(numId);
    if (!arr) {
      arr = [0, 0, 0, 0, 0, 0, 0, 0, 0];
      listCounters.set(numId, arr);
    }
    arr[ilvl] = arr[ilvl] === 0 ? def.start : arr[ilvl] + 1;
    // Reset deeper levels
    for (let l = ilvl + 1; l < arr.length; l++) arr[l] = 0;

    let marker = def.lvlText || `%${ilvl + 1}.`;
    marker = marker.replace(/%(\d+)/g, (_m, lvlOneBased) => {
      const idx = Number.parseInt(lvlOneBased, 10) - 1;
      const lvlDef = levels?.get(idx);
      const count = arr![idx] || lvlDef?.start || 1;
      return formatListNumber(count, lvlDef?.numFmt || 'decimal');
    });
    return marker.trim() || `${arr[ilvl]}.`;
  };

  interface ExtractedImageRef {
    rId: string;
    widthPx?: number;
    heightPx?: number;
    alt?: string;
  }

  interface ParsedParagraphData {
    text: string;
    runs: DocxPreviewRun[];
    align: 'left' | 'center' | 'right' | 'justify';
    kind: 'h1' | 'h2' | 'h3' | 'toc' | 'p' | 'equation';
    leftText?: string;
    rightText?: string;
    listMarker?: string;
    listLevel?: number;
    bold: boolean;
    fontSizePt?: number;
    indentLeftPx: number;
    firstLineIndentPx: number;
    spaceBeforePx: number;
    spaceAfterPx: number;
    hasBottomBorder: boolean;
    pageBreakBefore: boolean;
    pageBreakAfter: boolean;
    hasLastRenderedPageBreak: boolean;
    images: ExtractedImageRef[];
    textboxParagraphsXml: string[];
    equationsCount: number;
  }

  /**
   * Parses a single `<w:p>` inner XML preserving runs, soft breaks, tabs, OMML equations,
   * images, hyperlinks, formatting, list markers, and section/page breaks.
   */
  const parseParagraph = (
    pInnerXml: string,
    opts?: { insideTable?: boolean }
  ): ParsedParagraphData => {
    const pPrNode = getFirstDirectChild(pInnerXml, 'w:pPr');
    const pPr = pPrNode?.innerXml || '';

    const styleVal = (
      pPr.match(/<w:pStyle\b[^>]*w:val="([^"]+)"/i)?.[1] || ''
    ).toLowerCase();
    const styleDef = styleMap.get(styleVal);
    const rawAlign = (
      pPr.match(/<w:jc\b[^>]*w:val="([^"]+)"/i)?.[1] || ''
    ).toLowerCase();
    const align: ParsedParagraphData['align'] =
      rawAlign === 'center'
        ? 'center'
        : rawAlign === 'right' || rawAlign === 'end'
        ? 'right'
        : rawAlign === 'both' || rawAlign === 'justify'
        ? 'justify'
        : 'left';

    const indMatch = pPr.match(/<w:ind\b[^>]*>/i)?.[0] || '';
    const indLeftTwips = Number(indMatch.match(/w:left="(\d+)"/i)?.[1] || 0);
    const indFirstTwips = Number(indMatch.match(/w:firstLine="(\d+)"/i)?.[1] || 0);
    const indentLeftPx =
      indLeftTwips > 0 ? Math.min(72, Math.round(indLeftTwips / 15)) : 0;
    const firstLineIndentPx =
      indFirstTwips > 0 ? Math.min(48, Math.round(indFirstTwips / 15)) : 0;

    const spacingMatch = pPr.match(/<w:spacing\b[^>]*>/i)?.[0] || '';
    const beforeTwips = Number(spacingMatch.match(/w:before="(\d+)"/i)?.[1] || 0);
    const afterTwips = Number(spacingMatch.match(/w:after="(\d+)"/i)?.[1] || 0);
    const spaceBeforePx =
      beforeTwips > 0 ? Math.min(28, Math.round(beforeTwips / 20)) : 0;
    const spaceAfterPx =
      afterTwips > 0 ? Math.min(24, Math.round(afterTwips / 20)) : 0;
    const hasBottomBorder = /<w:bottom\b/i.test(pPr);

    // List numbering (<w:numPr>)
    let listMarker: string | undefined;
    let listLevel: number | undefined;
    const numPrMatch = pPr.match(/<w:numPr\b[^>]*>([\s\S]*?)<\/w:numPr>/i);
    if (numPrMatch) {
      const numId = numPrMatch[1].match(/<w:numId\b[^>]*w:val="(\d+)"/i)?.[1];
      const ilvl = Number.parseInt(
        numPrMatch[1].match(/<w:ilvl\b[^>]*w:val="(\d+)"/i)?.[1] || '0',
        10
      );
      if (numId && numId !== '0') {
        listLevel = Number.isFinite(ilvl) ? ilvl : 0;
        listMarker = nextListMarker(numId, listLevel);
      }
    }

    // Section break inside <w:pPr><w:sectPr> (ends current section -> page break AFTER paragraph unless continuous)
    const sectPrMatch = pPr.match(/<w:sectPr\b[^>]*>([\s\S]*?)<\/w:sectPr>/i);
    const isContinuousSect =
      sectPrMatch && /<w:type\b[^>]*w:val="continuous"/i.test(sectPrMatch[1]);
    const pageBreakAfter = Boolean(sectPrMatch && !isContinuousSect);

    let pageBreakBefore = /<w:pageBreakBefore\b/i.test(pPr);
    let hasLastRenderedPageBreak = false;

    const runs: DocxPreviewRun[] = [];
    const images: ExtractedImageRef[] = [];
    const textboxParagraphsXml: string[] = [];
    let hasTab = false;
    let hasMathPara = false;
    let equationsCount = 0;
    const leftParts: string[] = [];
    const rightParts: string[] = [];
    let maxRunSizeHalfPt = 0;
    let allBold = true;
    let hasTextRun = false;

    const pushRun = (run: DocxPreviewRun) => {
      if (!run.text) return;
      hasTextRun = true;
      if (!run.bold && run.text.trim()) allBold = false;
      if (hasTab) rightParts.push(run.text);
      else leftParts.push(run.text);
      runs.push(run);
    };

    const parseRunElement = (rInnerXml: string) => {
      const rPr = getFirstDirectChild(rInnerXml, 'w:rPr')?.innerXml || '';
      const rBold =
        (/<w:b(?:\s|\/|>)/i.test(rPr) && !/<w:b\b[^>]*w:val="(?:0|false)"/i.test(rPr)) ||
        Boolean(styleDef?.bold && !/<w:b\b[^>]*w:val="(?:0|false)"/i.test(rPr));
      const rItalic =
        /<w:i(?:\s|\/|>)/i.test(rPr) && !/<w:i\b[^>]*w:val="(?:0|false)"/i.test(rPr);
      const rUnderline =
        /<w:u\b/i.test(rPr) && !/<w:u\b[^>]*w:val="none"/i.test(rPr);
      const rStrike =
        /<w:strike(?:\s|\/|>)/i.test(rPr) &&
        !/<w:strike\b[^>]*w:val="(?:0|false)"/i.test(rPr);
      const vertAlign = rPr.match(/<w:vertAlign\b[^>]*w:val="([^"]+)"/i)?.[1]?.toLowerCase();
      const rSup = vertAlign === 'superscript';
      const rSub = vertAlign === 'subscript';
      const rColorRaw = rPr.match(/<w:color\b[^>]*w:val="([0-9a-fA-F]{6})"/i)?.[1];
      const rColor =
        rColorRaw && rColorRaw.toLowerCase() !== '000000'
          ? `#${rColorRaw}`
          : undefined;
      const szVal = Number(rPr.match(/<w:sz\b[^>]*w:val="(\d+)"/i)?.[1] || 0);
      if (szVal > maxRunSizeHalfPt) maxRunSizeHalfPt = szVal;

      // Walk direct children of <w:r> in exact order so <w:t>, <w:tab/>, <w:br/>, <w:drawing> stay ordered
      const runChildren = extractDirectChildren(
        rInnerXml,
        new Set([
          'w:t',
          'w:tab',
          'w:br',
          'w:cr',
          'w:lastRenderedPageBreak',
          'w:drawing',
          'w:pict',
          'mc:AlternateContent',
        ])
      );

      let buf = '';
      const flushBuf = () => {
        if (!buf) return;
        pushRun({
          text: buf,
          bold: rBold || undefined,
          italic: rItalic || undefined,
          underline: rUnderline || undefined,
          strike: rStrike || undefined,
          sup: rSup || undefined,
          sub: rSub || undefined,
          color: rColor,
        });
        buf = '';
      };

      for (const ch of runChildren) {
        if (ch.tagName === 'w:t') {
          buf += decodeXml(ch.innerXml);
        } else if (ch.tagName === 'w:tab') {
          flushBuf();
          hasTab = true;
          // Emit clean visual spacing for non-TOC tabs so adjacent words never jam together
          runs.push({ text: '   ' });
        } else if (ch.tagName === 'w:br' || ch.tagName === 'w:cr') {
          if (/<w:br\b[^>]*w:type="page"/i.test(ch.xml)) {
            pageBreakBefore = true;
          } else {
            buf += '\n';
          }
        } else if (ch.tagName === 'w:lastRenderedPageBreak') {
          hasLastRenderedPageBreak = true;
        } else if (
          ch.tagName === 'w:drawing' ||
          ch.tagName === 'w:pict' ||
          ch.tagName === 'mc:AlternateContent'
        ) {
          flushBuf();
          // Extract embedded images (<a:blip r:embed="..."/> or <v:imagedata r:id="..."/>)
          const blipRx = /<a:blip\b[^>]*r:embed="([^"]+)"/gi;
          let bm: RegExpExecArray | null;
          const seenRids = new Set<string>();
          const extMatch = ch.xml.match(/<wp:extent\b[^>]*cx="(\d+)"[^>]*cy="(\d+)"/i);
          const widthPx = extMatch
            ? Math.max(48, Math.min(720, Math.round(Number(extMatch[1]) / 9525)))
            : undefined;
          const heightPx = extMatch
            ? Math.max(32, Math.min(900, Math.round(Number(extMatch[2]) / 9525)))
            : undefined;
          const altMatch = ch.xml.match(/<wp:docPr\b[^>]*descr="([^"]*)"/i);
          const alt = altMatch?.[1] ? decodeXml(altMatch[1]) : undefined;

          while ((bm = blipRx.exec(ch.xml)) !== null) {
            if (!seenRids.has(bm[1])) {
              seenRids.add(bm[1]);
              images.push({ rId: bm[1], widthPx, heightPx, alt });
            }
          }
          const vmlRx = /<v:imagedata\b[^>]*r:id="([^"]+)"/gi;
          let vm: RegExpExecArray | null;
          while ((vm = vmlRx.exec(ch.xml)) !== null) {
            if (!seenRids.has(vm[1])) {
              seenRids.add(vm[1]);
              images.push({ rId: vm[1], widthPx, heightPx, alt });
            }
          }

          // Extract any textbox inner paragraphs (<w:txbxContent>) cleanly without breaking outer <w:p>
          const txbxIdx = ch.xml.indexOf('<w:txbxContent');
          if (txbxIdx !== -1) {
            const { openTagEnd: tbOpen, end: tbEnd, selfClosing: tbSelf } =
              findMatchingElementEnd(ch.xml, txbxIdx, 'w:txbxContent');
            if (!tbSelf) {
              const tbInner = ch.xml.slice(
                tbOpen + 1,
                Math.max(tbOpen + 1, tbEnd - '</w:txbxContent>'.length)
              );
              const tbParas = extractDirectChildren(tbInner, new Set(['w:p']));
              for (const tp of tbParas) {
                textboxParagraphsXml.push(tp.innerXml);
              }
            }
          }
        }
      }
      flushBuf();
    };

    const walkParagraphChildren = (inner: string) => {
      const children = extractDirectChildren(
        inner,
        new Set([
          'w:r',
          'w:hyperlink',
          'w:ins',
          'w:smartTag',
          'w:sdt',
          'mc:AlternateContent',
          'mc:Choice',
          'm:oMath',
          'm:oMathPara',
        ])
      );

      for (const ch of children) {
        if (ch.tagName === 'w:r') {
          parseRunElement(ch.innerXml);
        } else if (
          ch.tagName === 'w:hyperlink' ||
          ch.tagName === 'w:ins' ||
          ch.tagName === 'w:smartTag' ||
          ch.tagName === 'mc:AlternateContent' ||
          ch.tagName === 'mc:Choice'
        ) {
          walkParagraphChildren(ch.innerXml);
        } else if (ch.tagName === 'w:sdt') {
          const sdtContent = getFirstDirectChild(ch.innerXml, 'w:sdtContent');
          if (sdtContent) walkParagraphChildren(sdtContent.innerXml);
        } else if (ch.tagName === 'm:oMath') {
          const mathTxt = extractOmmlText(ch.innerXml);
          if (mathTxt) {
            equationsCount += 1;
            pushRun({ text: mathTxt, italic: true, isMath: true });
          }
        } else if (ch.tagName === 'm:oMathPara') {
          hasMathPara = true;
          const mathTxt = extractOmmlText(ch.innerXml);
          if (mathTxt) {
            equationsCount += 1;
            pushRun({ text: mathTxt, italic: true, isMath: true });
          }
        }
      }
    };

    walkParagraphChildren(pInnerXml);

    const rawText = runs
      .map((r) => r.text)
      .join('')
      .replace(/[ \t]+/g, ' ')
      .replace(/ *\n */g, '\n')
      .trim();

    const leftText = leftParts.join('').replace(/\s+/g, ' ').trim();
    const rightText = rightParts.join('').replace(/\s+/g, ' ').trim();
    const isTocRow =
      !opts?.insideTable &&
      hasTab &&
      Boolean(leftText) &&
      Boolean(rightText) &&
      /^(?:\d{1,3}|[ivxlcdm]{1,6})$/i.test(rightText);

    const styleName = styleDef?.name || '';
    const outlineLvl = styleDef?.outlineLvl;

    let kind: ParsedParagraphData['kind'] = 'p';
    if (isTocRow) {
      kind = 'toc';
    } else if (
      hasMathPara &&
      runs.every((r) => r.isMath || !r.text.trim())
    ) {
      kind = 'equation';
    } else if (
      styleVal.includes('heading1') ||
      styleName === 'heading 1' ||
      styleVal === 'title' ||
      styleVal === '1' ||
      outlineLvl === 0
    ) {
      kind = 'h1';
    } else if (
      styleVal.includes('heading2') ||
      styleName === 'heading 2' ||
      styleVal === '2' ||
      outlineLvl === 1
    ) {
      kind = 'h2';
    } else if (
      styleVal.includes('heading3') ||
      styleName === 'heading 3' ||
      styleVal === '3' ||
      outlineLvl === 2
    ) {
      kind = 'h3';
    }

    const fontSizePt =
      maxRunSizeHalfPt > 0 ? Math.round(maxRunSizeHalfPt / 2) : undefined;

    return {
      text: rawText,
      runs,
      align: kind === 'equation' ? 'center' : align,
      kind,
      leftText: isTocRow ? leftText : undefined,
      rightText: isTocRow ? rightText : undefined,
      listMarker: isTocRow ? undefined : listMarker,
      listLevel: isTocRow ? undefined : listLevel,
      bold: hasTextRun && allBold,
      fontSizePt,
      indentLeftPx,
      firstLineIndentPx,
      spaceBeforePx,
      spaceAfterPx,
      hasBottomBorder,
      pageBreakBefore,
      pageBreakAfter,
      hasLastRenderedPageBreak,
      images,
      textboxParagraphsXml,
      equationsCount,
    };
  };

  /** Parse `<w:tbl>` cleanly into structured rows & cells with colSpan, rowSpan, shading, and alignment. */
  const parseTable = (
    tblInnerXml: string
  ): {
    block: DocxPreviewBlock;
    words: number;
    equations: number;
    embeddedImageRefs: ExtractedImageRef[];
  } | null => {
    const tblPr = getFirstDirectChild(tblInnerXml, 'w:tblPr')?.innerXml || '';
    const tblBordersXml =
      tblPr.match(/<w:tblBorders\b[^>]*>([\s\S]*?)<\/w:tblBorders>/i)?.[1] || '';
    const borderVals = Array.from(
      tblBordersXml.matchAll(/w:val="([^"]+)"/gi),
      (m) => m[1].toLowerCase()
    );
    const tblAllBordersNone =
      borderVals.length >= 4 &&
      borderVals.every((v) => v === 'none' || v === 'nil');

    const trSlices = extractDirectChildren(tblInnerXml, new Set(['w:tr']));
    if (trSlices.length === 0) return null;

    interface WorkingCell extends DocxPreviewTableCell {
      vMergeState?: 'restart' | 'continue';
      colStart: number;
      colSpanNum: number;
      hasBorderOrShade: boolean;
    }

    const workingRows: Array<{ isHeader: boolean; cells: WorkingCell[] }> = [];
    let totalTableWords = 0;
    let totalTableEquations = 0;
    const embeddedImageRefs: ExtractedImageRef[] = [];
    let anyVisibleCellBorderOrShade = false;

    for (let rIdx = 0; rIdx < trSlices.length; rIdx++) {
      const trInner = trSlices[rIdx].innerXml;
      const trPr = getFirstDirectChild(trInner, 'w:trPr')?.innerXml || '';
      const explicitTblHeader = /<w:tblHeader(?:\s|\/|>)/i.test(trPr);

      const tcSlices = extractDirectChildren(trInner, new Set(['w:tc']));
      const rowCells: WorkingCell[] = [];
      let colCursor = 0;

      for (const tc of tcSlices) {
        const tcPr = getFirstDirectChild(tc.innerXml, 'w:tcPr')?.innerXml || '';
        const gridSpanMatch = tcPr.match(/<w:gridSpan\b[^>]*w:val="(\d+)"/i);
        const colSpanNum = Math.max(
          1,
          gridSpanMatch ? Number.parseInt(gridSpanMatch[1], 10) : 1
        );

        let vMergeState: 'restart' | 'continue' | undefined;
        const vMergeMatch = tcPr.match(/<w:vMerge\b([^>]*)\/?>/i);
        if (vMergeMatch) {
          vMergeState = /w:val="restart"/i.test(vMergeMatch[1])
            ? 'restart'
            : 'continue';
        }

        const shdFill = tcPr
          .match(/<w:shd\b[^>]*w:fill="([0-9a-fA-F]{6})"/i)?.[1]
          ?.toUpperCase();
        const bgColor =
          shdFill && shdFill !== 'FFFFFF' && shdFill !== '000000'
            ? `#${shdFill}`
            : undefined;

        const tcBorders =
          tcPr.match(/<w:tcBorders\b[^>]*>([\s\S]*?)<\/w:tcBorders>/i)?.[1] || '';
        const hasVisibleTcBorder =
          tcBorders.length > 0 &&
          /<w:(?:top|bottom|left|right)\b[^>]*w:val="(?!none|nil)[^"]+"/i.test(
            tcBorders
          );
        const hasBorderOrShade = Boolean(bgColor || hasVisibleTcBorder);
        if (hasBorderOrShade) anyVisibleCellBorderOrShade = true;

        // Parse paragraphs (and flatten any rare nested sub-table text safely) inside this cell
        const cellChildren = extractDirectChildren(
          tc.innerXml,
          new Set(['w:p', 'w:tbl', 'w:sdt'])
        );
        const cellParas: DocxPreviewTableCell['paragraphs'] = [];
        let cellAlign: DocxPreviewTableCell['align'] = 'left';
        let cellAllBold = true;
        let cellHasText = false;

        const collectCellNodes = (nodes: DirectElementSlice[]) => {
          for (const node of nodes) {
            if (node.tagName === 'w:p') {
              const p = parseParagraph(node.innerXml, { insideTable: true });
              totalTableEquations += p.equationsCount;
              for (const im of p.images) embeddedImageRefs.push(im);
              if (p.text) {
                const displayLine = p.listMarker ? `${p.listMarker} ${p.text}` : p.text;
                if (!cellHasText) cellAlign = p.align;
                cellHasText = true;
                if (!p.bold) cellAllBold = false;
                const mergedRuns = p.listMarker
                  ? [{ text: `${p.listMarker} ` }, ...p.runs]
                  : p.runs;
                cellParas.push({
                  text: displayLine,
                  runs: mergedRuns.length > 0 ? mergedRuns : undefined,
                  align: p.align,
                });
              }
            } else if (node.tagName === 'w:sdt') {
              const sdtC = getFirstDirectChild(node.innerXml, 'w:sdtContent');
              if (sdtC) {
                collectCellNodes(
                  extractDirectChildren(sdtC.innerXml, new Set(['w:p', 'w:tbl', 'w:sdt']))
                );
              }
            } else if (node.tagName === 'w:tbl') {
              // Flatten nested table inside cell cleanly as lines
              const nestedRows = extractDirectChildren(node.innerXml, new Set(['w:tr']));
              for (const nr of nestedRows) {
                const nCells = extractDirectChildren(nr.innerXml, new Set(['w:tc']));
                const rowTxt = nCells
                  .map((nc) =>
                    extractDirectChildren(nc.innerXml, new Set(['w:p']))
                      .map((np) => parseParagraph(np.innerXml, { insideTable: true }).text)
                      .filter(Boolean)
                      .join(' ')
                  )
                  .filter(Boolean)
                  .join(' | ');
                if (rowTxt) {
                  cellHasText = true;
                  cellAllBold = false;
                  cellParas.push({ text: rowTxt, align: 'left' });
                }
              }
            }
          }
        };

        collectCellNodes(cellChildren);
        const joinedText = cellParas.map((cp) => cp.text).join('\n').trim();
        totalTableWords += joinedText.split(/\s+/).filter(Boolean).length;

        rowCells.push({
          text: joinedText,
          paragraphs: cellParas,
          colSpan: colSpanNum > 1 ? colSpanNum : undefined,
          rowSpan: undefined,
          isHeader: explicitTblHeader || (rIdx === 0 && cellHasText && cellAllBold),
          align: cellAlign,
          bgColor,
          vMergeState,
          colStart: colCursor,
          colSpanNum,
          hasBorderOrShade,
        });
        colCursor += colSpanNum;
      }

      const rowIsHeader =
        explicitTblHeader ||
        (rIdx === 0 &&
          rowCells.length > 0 &&
          rowCells.some((c) => c.text.length > 0) &&
          rowCells.every((c) => !c.text || c.isHeader || Boolean(c.bgColor)));

      workingRows.push({ isHeader: rowIsHeader, cells: rowCells });
    }

    // Resolve vertical merges (vMerge) into real HTML rowSpan and drop continuation cells
    const activeVAnchorByCol = new Map<number, DocxPreviewTableCell>();
    const finalRows: DocxPreviewTableRow[] = [];

    for (const wRow of workingRows) {
      const keptCells: DocxPreviewTableCell[] = [];
      for (const cell of wRow.cells) {
        if (cell.vMergeState === 'continue') {
          const anchor = activeVAnchorByCol.get(cell.colStart);
          if (anchor) {
            anchor.rowSpan = (anchor.rowSpan || 1) + 1;
            if (cell.text) {
              anchor.text = anchor.text ? `${anchor.text}\n${cell.text}` : cell.text;
              anchor.paragraphs.push(...cell.paragraphs);
            }
            continue;
          }
        }

        const outCell: DocxPreviewTableCell = {
          text: cell.text,
          paragraphs: [...cell.paragraphs],
          colSpan: cell.colSpan,
          rowSpan: undefined,
          isHeader: cell.isHeader || wRow.isHeader || undefined,
          align: cell.align,
          bgColor: cell.bgColor,
        };

        if (cell.vMergeState === 'restart') {
          activeVAnchorByCol.set(cell.colStart, outCell);
        } else {
          activeVAnchorByCol.delete(cell.colStart);
        }

        keptCells.push(outCell);
      }

      if (keptCells.length > 0) {
        finalRows.push({
          isHeader: wRow.isHeader || undefined,
          cells: keptCells,
        });
      }
    }

    if (finalRows.length === 0) return null;

    const borderless = tblAllBordersNone && !anyVisibleCellBorderOrShade;
    const summaryText = finalRows
      .map((r) => r.cells.map((c) => c.text).join(' | '))
      .join('\n');

    return {
      block: {
        kind: 'table',
        text: summaryText,
        rows: finalRows,
        borderless: borderless || undefined,
      },
      words: totalTableWords,
      equations: totalTableEquations,
      embeddedImageRefs,
    };
  };

  // Walk top-level <w:body> elements in exact document order (unwrapping <w:sdt>)
  const pages: DocxPreviewBlock[][] = [[]];
  let currentPageWeight = 0;
  let totalWords = 0;
  let tablesCount = 0;
  let imagesCount = 0;
  let equationsCount = 0;

  const pushNewPageIfNonEmpty = () => {
    if (pages[pages.length - 1].length > 0) {
      pages.push([]);
      currentPageWeight = 0;
    }
  };

  const emitImages = async (imgRefs: ExtractedImageRef[]) => {
    for (const imgRef of imgRefs) {
      const loaded = await loadEmbeddedImage(imgRef.rId);
      imagesCount += 1;
      if (currentPageWeight + 120 > 440 && pages[pages.length - 1].length > 0) {
        pages.push([]);
        currentPageWeight = 0;
      }
      pages[pages.length - 1].push({
        kind: 'image',
        text: loaded.alt || imgRef.alt || 'Hình ảnh nhúng trong tài liệu',
        align: 'center',
        imageDataUrl: loaded.dataUrl,
        imageWidthPx: imgRef.widthPx,
        imageHeightPx: imgRef.heightPx,
        imageAlt: imgRef.alt || loaded.alt || 'Hình ảnh minh họa',
        imageRedacted: loaded.unsupported || undefined,
      });
      currentPageWeight += 120;
    }
  };

  const processBodyNodes = async (nodes: DirectElementSlice[]) => {
    for (const node of nodes) {
      if (node.tagName === 'mc:AlternateContent' || node.tagName === 'mc:Choice') {
        const innerNodes = extractDirectChildren(
          node.innerXml,
          new Set(['w:p', 'w:tbl', 'w:sdt', 'mc:AlternateContent', 'mc:Choice'])
        );
        await processBodyNodes(innerNodes);
        continue;
      }

      if (node.tagName === 'w:sdt') {
        const sdtContent = getFirstDirectChild(node.innerXml, 'w:sdtContent');
        if (sdtContent) {
          const innerNodes = extractDirectChildren(
            sdtContent.innerXml,
            new Set(['w:p', 'w:tbl', 'w:sdt', 'mc:AlternateContent', 'mc:Choice'])
          );
          await processBodyNodes(innerNodes);
        }
        continue;
      }

      if (node.tagName === 'w:tbl') {
        const parsedTable = parseTable(node.innerXml);
        if (!parsedTable) continue;
        tablesCount += 1;
        totalWords += parsedTable.words;
        equationsCount += parsedTable.equations;

        const rowCount = parsedTable.block.rows?.length || 1;
        const tableWeight = Math.min(340, rowCount * 22 + parsedTable.words);
        if (
          currentPageWeight + tableWeight > 430 &&
          pages[pages.length - 1].length > 0
        ) {
          pages.push([]);
          currentPageWeight = 0;
        }
        pages[pages.length - 1].push(parsedTable.block);
        currentPageWeight += tableWeight;

        if (parsedTable.embeddedImageRefs.length > 0) {
          await emitImages(parsedTable.embeddedImageRefs);
        }
        continue;
      }

      if (node.tagName === 'w:p') {
        const p = parseParagraph(node.innerXml);
        equationsCount += p.equationsCount;

        if (p.pageBreakBefore || (p.hasLastRenderedPageBreak && currentPageWeight >= 180)) {
          pushNewPageIfNonEmpty();
        }

        if (p.images.length > 0) {
          await emitImages(p.images);
        }

        if (p.text || p.hasBottomBorder) {
          const words = p.text ? p.text.split(/\s+/).filter(Boolean).length : 0;
          totalWords += words;

          if (
            currentPageWeight + words > 390 &&
            pages[pages.length - 1].length > 0
          ) {
            pages.push([]);
            currentPageWeight = 0;
          }

          pages[pages.length - 1].push({
            text: p.text,
            runs: p.runs.length > 0 ? p.runs : undefined,
            kind: p.kind,
            leftText: p.leftText,
            rightText: p.rightText,
            listMarker: p.listMarker,
            listLevel: p.listLevel,
            align: p.align,
            bold: p.bold,
            fontSizePt: p.fontSizePt,
            indentLeftPx: p.indentLeftPx || undefined,
            firstLineIndentPx: p.firstLineIndentPx || undefined,
            spaceBeforePx: p.spaceBeforePx || undefined,
            spaceAfterPx: p.spaceAfterPx || undefined,
            hasBottomBorder: p.hasBottomBorder || undefined,
          });
          currentPageWeight += Math.max(words, p.kind === 'equation' ? 28 : 8);
        }

        // Emit any textbox paragraphs embedded inside drawing shapes cleanly
        for (const tbInner of p.textboxParagraphsXml) {
          const tbP = parseParagraph(tbInner);
          if (!tbP.text) continue;
          const tbWords = tbP.text.split(/\s+/).filter(Boolean).length;
          totalWords += tbWords;
          pages[pages.length - 1].push({
            text: tbP.text,
            runs: tbP.runs.length > 0 ? tbP.runs : undefined,
            kind: tbP.kind,
            align: tbP.align,
            bold: tbP.bold,
            fontSizePt: tbP.fontSizePt,
          });
          currentPageWeight += Math.max(tbWords, 8);
        }

        if (p.pageBreakAfter) {
          pushNewPageIfNonEmpty();
        }
      }
    }
  };

  const topNodes = extractDirectChildren(
    bodyInnerXml,
    new Set(['w:p', 'w:tbl', 'w:sdt', 'mc:AlternateContent', 'mc:Choice'])
  );
  await processBodyNodes(topNodes);

  const nonEmptyPages = pages.filter((pg) => pg.length > 0);
  const totalPages = nonEmptyPages.length;
  const clearPageLimit =
    totalPages === 0
      ? 0
      : isLockedForViewer
        ? rawPreviewLimit >= 999
          ? totalPages
          : Math.min(totalPages, rawPreviewLimit)
        : totalPages;
  const hiddenPagesCount = Math.max(0, totalPages - clearPageLimit);

  const maskBlockForLockedPage = (b: DocxPreviewBlock): DocxPreviewBlock => {
    if (b.kind === 'image') {
      return {
        ...b,
        text: 'Hình ảnh đang được bảo vệ',
        imageDataUrl: undefined,
        imageRedacted: true,
      };
    }
    if (b.kind === 'table' && b.rows) {
      return {
        ...b,
        text: maskLockedText(b.text),
        rows: b.rows.map((r) => ({
          ...r,
          cells: r.cells.map((c) => ({
            ...c,
            text: maskLockedText(c.text),
            paragraphs: c.paragraphs.map((cp) => ({
              ...cp,
              text: maskLockedText(cp.text),
              runs: cp.runs
                ? cp.runs.map((run) => ({ ...run, text: maskLockedText(run.text) }))
                : undefined,
            })),
          })),
        })),
      };
    }
    return {
      ...b,
      text: maskLockedText(b.text),
      leftText: b.leftText ? maskLockedText(b.leftText) : undefined,
      rightText: b.rightText,
      runs: b.runs
        ? b.runs.map((r) => ({ ...r, text: maskLockedText(r.text) }))
        : undefined,
    };
  };

  const responsePages: DocxPreviewPage[] = nonEmptyPages.map((pg, pageIdx) => {
    const blurred = isLockedForViewer && pageIdx >= clearPageLimit;
    if (!blurred) {
      return { pageNumber: pageIdx + 1, blurred: false, blocks: pg };
    }
    return {
      pageNumber: pageIdx + 1,
      blurred: true,
      blocks: pg.map(maskBlockForLockedPage),
    };
  });

  return {
    fileName,
    defaultFontFamily,
    hasPageBorder,
    totalPages,
    totalWords,
    tablesCount,
    imagesCount,
    equationsCount,
    isLocked: isLockedForViewer,
    previewLimit: clearPageLimit,
    hiddenPagesCount,
    pages: responsePages,
  };
}
