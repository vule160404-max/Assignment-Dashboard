import JSZip from 'jszip';

export interface WordParagraph {
  index: number;
  text: string;
  isHeading: boolean;
  isEmpty: boolean;
  isTocOrCaption?: boolean;
  skipReason?: 'table' | 'formula';
}

export interface ParsedWordDocument {
  fileName: string;
  rawBuffer: ArrayBuffer;
  paragraphs: WordParagraph[];
  skippedShortCount?: number;
}

export interface ChunkParagraphSegment {
  paragraphIndex: number;
  startOffset: number;
  endOffset: number;
  origText: string;
  wordCount: number;
  sentenceCount: number;
}

export interface HumanizeChunk {
  id: string;
  paragraphIndex: number;
  chunkOrder: number;
  text: string;
  wordCount: number;
  /** Exact character slice inside paragraph.text before modification */
  startOffset: number;
  endOffset: number;
  /** Populated when sentences across 2+ adjacent body paragraphs are grouped into one HIX request */
  segments?: ChunkParagraphSegment[];
}

export interface GlitchCheckResult {
  hasGlitch: boolean;
  reasons: string[];
  suspectTokens: string[];
}

export interface HixWordProximityCheck {
  origWords: number;
  outWords: number;
  deltaWords: number;
  deltaPercent: number;
  minAllowedWords: number;
  tightMaxWords: number;
  hardMaxWords: number;
  hasDuplicateSentenceBloat: boolean;
  withinTightTarget: boolean;
  withinHardCap: boolean;
  tooLong: boolean;
  tooShort: boolean;
}

export interface DiffPart {
  type: 'equal' | 'removed' | 'added';
  value: string;
}

const WORD_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const MATH_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/math';

const LATEX_MATH_CMD_RE =
  /\\(?:frac|dfrac|tfrac|sum|int|iint|iiint|oint|prod|sqrt|lim|sup|inf|max|min|infty|alpha|beta|gamma|delta|epsilon|varepsilon|zeta|eta|theta|vartheta|lambda|mu|nu|xi|pi|rho|sigma|tau|phi|varphi|chi|psi|omega|Gamma|Delta|Theta|Lambda|Sigma|Phi|Psi|Omega|partial|nabla|cdot|times|div|pm|mp|leq|geq|neq|approx|equiv|sim|propto|in|notin|subset|subseteq|supset|cup|cap|forall|exists|implies|iff|to|rightarrow|leftarrow|Rightarrow|Leftrightarrow|mathbb|mathcal|mathbf|mathrm|text|begin\{(?:equation|align|gather|multline|matrix|pmatrix|bmatrix|vmatrix|cases|array)\*?\})/;

const HEAVY_UNICODE_MATH_RE = /[∑∫∬∭∮∏√∛∜∂∇∈∉∋⊂⊃⊆⊇⊄∀∃∄⇒⇔⇐∅∩∪⊕⊗⊥∥∠]/g;
const BASIC_UNICODE_MATH_RE = /[≤≥≠≈±×÷∞∝≡∼·−]/g;

/**
 * Detects whether a text block represents a data table or mathematical formula/equation
 * that must NEVER be sent to HIX Bypass for paraphrasing.
 */
export function detectTableOrFormulaInText(text: string): 'table' | 'formula' | null {
  const trimmed = (text || '').trim();
  if (!trimmed) return null;

  // 1. Table patterns: Markdown pipe tables or multi-tab columns
  if (/\|[^|\n]+\|[^|\n]+\|/.test(trimmed) || /\t[^\t\n]+\t/.test(trimmed)) {
    return 'table';
  }

  // 2. LaTeX math delimiters or commands
  if (
    /\$\$[\s\S]+?\$\$/.test(trimmed) ||
    /\\\[[\s\S]+?\\\]/.test(trimmed) ||
    /\\\([\s\S]+?\\\)/.test(trimmed) ||
    /(?:^|[^\\])\$[^$\n]{1,120}\$/.test(trimmed) ||
    LATEX_MATH_CMD_RE.test(trimmed)
  ) {
    return 'formula';
  }

  // 3. Unicode math symbols (calculus, set theory, logic, inequalities)
  const heavyMatches = trimmed.match(HEAVY_UNICODE_MATH_RE) || [];
  if (heavyMatches.length >= 1) {
    return 'formula';
  }
  const basicMatches = trimmed.match(BASIC_UNICODE_MATH_RE) || [];
  if (basicMatches.length >= 2) {
    return 'formula';
  }

  // 4. Explicit equation expressions (e.g. f(x) = ax^2 + bx + c, y_i = \beta_0 + ...)
  if (
    /\b[A-Za-z]\s*\(\s*[A-Za-z0-9_,\s]+\s*\)\s*=/.test(trimmed) ||
    /(?:^|\s)[A-Za-z0-9_]+\s*=\s*[^\s=][^.\n]{0,80}[+\-*/^√]/.test(trimmed)
  ) {
    return 'formula';
  }

  return null;
}

function getAncestorTableCellCount(pNode: Element): number {
  let curr: Node | null = pNode.parentNode;
  while (curr && curr.nodeType === 1) {
    const el = curr as Element;
    const local = el.localName || el.nodeName.replace(/^.*:/, '');
    if (local === 'tbl') {
      return el.getElementsByTagNameNS(WORD_NS, 'tc').length ||
        el.getElementsByTagName('w:tc').length;
    }
    curr = curr.parentNode;
  }
  return 0;
}

function paragraphContainsWordMath(pNode: Element): boolean {
  if (
    pNode.getElementsByTagNameNS(MATH_NS, 'oMath').length > 0 ||
    pNode.getElementsByTagNameNS(MATH_NS, 'oMathPara').length > 0
  ) {
    return true;
  }
  return (
    pNode.getElementsByTagName('m:oMath').length > 0 ||
    pNode.getElementsByTagName('m:oMathPara').length > 0
  );
}

// Academic abbreviations whose trailing periods do NOT end a sentence
const PROTECTED_ABBR_PATTERNS: RegExp[] = [
  /\b(e\.g|i\.e|et al|etc|vs|cf|approx|est|incl|ca|viz)\./gi,
  /\b(Dr|Prof|Mr|Mrs|Ms|Sr|Jr|St|Rev|Hon|Pres|Gen|Col|Capt)\./g,
  /\b(Fig|Figs|Eq|Eqs|Tab|Tabs|Vol|No|Nos|pp|p|Ch|Sec|App|Art|Ref|Refs|Inc|Ltd|Corp|Co)\./gi,
  /\b(U\.S(?:\.A)?|U\.K|U\.N|E\.U|Ph\.D|M\.A|B\.A|M\.Sc|B\.Sc)\./gi,
  /\b[A-Z]\./g,
];

function isTocOrCaptionParagraph(normalized: string, styleVal = ''): boolean {
  const lowerStyle = styleVal.toLowerCase();
  if (lowerStyle.includes('toc') || lowerStyle.includes('caption')) {
    return true;
  }
  if (!normalized) return false;
  // TOC lines with dotted leaders & trailing page numbers
  if (/\.\.{3,}\s*\d+\s*$/.test(normalized)) {
    return true;
  }
  // Figure / Table captions (e.g. "Figure 1. ...", "Table 2: ...", "Bảng 1. ...", "Hình 2: ...")
  if (
    /^(?:figure|fig\.|table|chart|graph|bảng|hình|biểu đồ)\s+\d+(?:\.\d+)*\s*[:.\-–—]/i.test(
      normalized
    )
  ) {
    return true;
  }
  return false;
}

export function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

/**
 * Conservative word counter aligned with HIX Bypass's stricter minimum-word validator:
 * counts only whitespace-separated tokens that contain at least one alphabetic letter
 * (excluding standalone symbols like "&", "—", "-", "/", "•" and pure numbers like "(2021)"),
 * so chunks sent to hixbypass.com never trigger the "at least 50 words" rejection.
 */
export function countHixWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed
    .split(/\s+/)
    .filter((tok) => /[A-Za-z\u00C0-\u024F\u1E00-\u1EFF]/.test(tok)).length;
}

const ILLEGAL_XML_1_0_RE =
  /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g;

function getNodeLocalName(node: Element): string {
  return node.localName || node.nodeName.replace(/^.*:/, '');
}

function isInsideExcludedParagraphContainer(pNode: Element): boolean {
  let curr: Node | null = pNode.parentNode;
  while (curr && curr.nodeType === 1) {
    const local = getNodeLocalName(curr as Element);
    if (local === 'txbxContent' || local === 'Fallback') {
      return true;
    }
    curr = curr.parentNode;
  }
  return false;
}

function getExtractableParagraphNodes(xmlDoc: Document): Element[] {
  return Array.from(xmlDoc.getElementsByTagNameNS(WORD_NS, 'p')).filter(
    (pNode) => !isInsideExcludedParagraphContainer(pNode)
  );
}

function getParagraphTextNodes(pNode: Element): Element[] {
  return Array.from(pNode.getElementsByTagNameNS(WORD_NS, 't')).filter((tNode) => {
    let curr: Node | null = tNode.parentNode;
    while (curr && curr !== pNode && curr.nodeType === 1) {
      if (getNodeLocalName(curr as Element) === 'Fallback') {
        return false;
      }
      curr = curr.parentNode;
    }
    return true;
  });
}

function extractParagraphTextWithWhitespace(pNode: Element): string {
  const parts: string[] = [];
  const walk = (node: Node) => {
    if (node.nodeType !== 1) return;
    const el = node as Element;
    const local = getNodeLocalName(el);
    if (local === 'Fallback' || local === 'txbxContent' || local === 'instrText') {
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
  return parts.join('');
}

function elementHasDrawingPayload(el: Element): boolean {
  const local = getNodeLocalName(el);
  if (
    local === 'drawing' ||
    local === 'pict' ||
    local === 'AlternateContent' ||
    local === 'footnoteReference' ||
    local === 'endnoteReference' ||
    local === 'commentReference'
  ) {
    return true;
  }
  const descendants = el.getElementsByTagName('*');
  for (let i = 0; i < descendants.length; i += 1) {
    const dLocal = getNodeLocalName(descendants[i]);
    if (
      dLocal === 'drawing' ||
      dLocal === 'pict' ||
      dLocal === 'AlternateContent' ||
      dLocal === 'footnoteReference' ||
      dLocal === 'endnoteReference' ||
      dLocal === 'commentReference'
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Parse an uploaded .docx Word file using JSZip + XML DOMParser.
 */
export async function parseDocxFile(file: File): Promise<ParsedWordDocument> {
  const rawBuffer = await file.arrayBuffer();
  const zip = await JSZip.loadAsync(rawBuffer);
  const docEntry = zip.file('word/document.xml');
  if (!docEntry) {
    throw new Error('Tệp .docx không hợp lệ (thiếu word/document.xml).');
  }

  const xmlText = await docEntry.async('string');
  const parser = new DOMParser();
  const xmlDoc = parser.parseFromString(xmlText, 'application/xml');
  const parseErr = xmlDoc.querySelector('parsererror');
  if (parseErr) {
    throw new Error('Không thể đọc cấu trúc XML của file Word này.');
  }

  const body =
    xmlDoc.getElementsByTagNameNS(WORD_NS, 'body')[0] ||
    xmlDoc.getElementsByTagName('w:body')[0];
  if (!body) {
    throw new Error('Không tìm thấy phần thân văn bản trong file Word.');
  }

  const pNodes = getExtractableParagraphNodes(xmlDoc);
  const paragraphs: WordParagraph[] = pNodes.map((pNode, index) => {
    const pStyleNode = pNode.getElementsByTagNameNS(WORD_NS, 'pStyle')[0];
    const styleVal = (pStyleNode?.getAttribute('w:val') || pStyleNode?.getAttribute('val') || '').toLowerCase();

    const rawText = extractParagraphTextWithWhitespace(pNode);
    const normalized = rawText.replace(/\u00A0/g, ' ').replace(/\s+/g, ' ').trim();

    const looksLikeHeadingStyle =
      styleVal.includes('heading') || styleVal.includes('title') || styleVal.includes('subtitle');
    const looksLikeShortTitle =
      normalized.length > 0 &&
      normalized.length <= 95 &&
      !/[.?!][”"')\]\s]*$/.test(normalized) &&
      countWords(normalized) <= 14;

    const tableCellCount = getAncestorTableCellCount(pNode);
    const hasOmmlMath = paragraphContainsWordMath(pNode);
    const textSkipReason = detectTableOrFormulaInText(normalized);
    const skipReason: WordParagraph['skipReason'] =
      tableCellCount > 1
        ? 'table'
        : hasOmmlMath
        ? 'formula'
        : textSkipReason || undefined;
    const isTocOrCaption = isTocOrCaptionParagraph(normalized, styleVal);

    return {
      index,
      text: normalized,
      isHeading: Boolean(normalized) && (looksLikeHeadingStyle || looksLikeShortTitle),
      isEmpty: normalized.length === 0,
      ...(isTocOrCaption ? { isTocOrCaption: true } : {}),
      ...(skipReason ? { skipReason } : {}),
    };
  });

  const refIdx = detectReferenceSectionStartIndex(paragraphs);
  const excludedForRef = new Set<number>();
  if (refIdx >= 0) {
    paragraphs.forEach((p) => {
      if (p.index >= refIdx) excludedForRef.add(p.index);
    });
  }
  const skippedShortCount = analyzeParagraphChunkPlan(
    paragraphs,
    MIN_HUMANIZE_WORDS,
    excludedForRef
  ).isolatedShortParaIndices.size;

  return {
    fileName: file.name,
    rawBuffer,
    paragraphs,
    skippedShortCount,
  };
}

function escapeXml(str: string): string {
  return (str || '')
    .replace(ILLEGAL_XML_1_0_RE, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * Create a clean minimal .docx document from plain text paragraphs if the user pastes text directly.
 */
export async function createWordDocumentFromText(
  title: string,
  rawText: string
): Promise<ParsedWordDocument> {
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  const paragraphsXml = lines
    .map(
      (line) =>
        `<w:p><w:r><w:t xml:space="preserve">${escapeXml(line)}</w:t></w:r></w:p>`
    )
    .join('');

  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    ${paragraphsXml}
    <w:sectPr/>
  </w:body>
</w:document>`;

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`;

  const relsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;

  const zip = new JSZip();
  zip.file('[Content_Types].xml', contentTypesXml);
  zip.file('_rels/.rels', relsXml);
  zip.file('word/document.xml', documentXml);

  const rawBuffer = await zip.generateAsync({ type: 'arraybuffer' });
  const paragraphs: WordParagraph[] = lines.map((line, index) => {
    const skipReason = detectTableOrFormulaInText(line) || undefined;
    const isTocOrCaption = isTocOrCaptionParagraph(line);
    return {
      index,
      text: line,
      isHeading:
        line.length <= 95 &&
        !/[.?!][”"')\]\s]*$/.test(line) &&
        countWords(line) <= 14,
      isEmpty: false,
      ...(isTocOrCaption ? { isTocOrCaption: true } : {}),
      ...(skipReason ? { skipReason } : {}),
    };
  });

  const refIdx = detectReferenceSectionStartIndex(paragraphs);
  const excludedForRef = new Set<number>();
  if (refIdx >= 0) {
    paragraphs.forEach((p) => {
      if (p.index >= refIdx) excludedForRef.add(p.index);
    });
  }
  const skippedShortCount = analyzeParagraphChunkPlan(
    paragraphs,
    MIN_HUMANIZE_WORDS,
    excludedForRef
  ).isolatedShortParaIndices.size;

  const safeTitle = title.trim().replace(/[^a-zA-Z0-9_-]+/g, '_') || 'assignment';
  return {
    fileName: safeTitle.endsWith('.docx') ? safeTitle : `${safeTitle}.docx`,
    rawBuffer,
    paragraphs,
    skippedShortCount,
  };
}

/**
 * Patch modified paragraphs directly back into the original .docx word/document.xml
 * preserving <w:pPr>, <w:bookmarkStart>, <w:bookmarkEnd>, and the dominant run's <w:rPr>
 * (selected by largest character count so short bold lead-ins don't restyle whole paragraphs).
 */
export async function exportPatchedDocx(
  docData: ParsedWordDocument,
  updatedParagraphs: Record<number, string>
): Promise<Blob> {
  const zip = await JSZip.loadAsync(docData.rawBuffer);
  const docEntry = zip.file('word/document.xml');
  if (!docEntry) {
    throw new Error('Không tìm thấy word/document.xml để xuất file Word.');
  }

  const xmlText = await docEntry.async('string');
  const parser = new DOMParser();
  const xmlDoc = parser.parseFromString(xmlText, 'application/xml');
  const pNodes = getExtractableParagraphNodes(xmlDoc);
  const preservedLocalNames = new Set([
    'pPr',
    'bookmarkStart',
    'bookmarkEnd',
    'commentRangeStart',
    'commentRangeEnd',
    'commentReference',
    'AlternateContent',
  ]);

  for (const [idxStr, nextText] of Object.entries(updatedParagraphs)) {
    const idx = Number(idxStr);
    const pNode = pNodes[idx];
    if (!pNode) continue;

    const sanitizedNextText = (nextText ?? '').replace(ILLEGAL_XML_1_0_RE, '');

    // Pick dominant <w:r> by largest character count (excluding drawing-only/Fallback runs)
    const runNodes = Array.from(pNode.getElementsByTagNameNS(WORD_NS, 'r'));
    let dominantRun: Element | null = null;
    let maxRunChars = -1;
    for (const runEl of runNodes) {
      let inExcluded = false;
      let curr: Node | null = runEl.parentNode;
      while (curr && curr !== pNode && curr.nodeType === 1) {
        const l = getNodeLocalName(curr as Element);
        if (l === 'Fallback' || l === 'txbxContent') {
          inExcluded = true;
          break;
        }
        curr = curr.parentNode;
      }
      if (inExcluded) continue;

      const tNodes = getParagraphTextNodes(runEl);
      const charCount = tNodes.reduce(
        (sum, tEl) => sum + (tEl.textContent || '').length,
        0
      );
      if (charCount > maxRunChars) {
        maxRunChars = charCount;
        dominantRun = runEl;
      }
    }
    const dominantRPr = dominantRun
      ? dominantRun.getElementsByTagNameNS(WORD_NS, 'rPr')[0] || null
      : null;

    const createTextRun = (textValue: string): Element => {
      const newRun = xmlDoc.createElementNS(WORD_NS, 'w:r');
      if (dominantRPr) {
        newRun.appendChild(dominantRPr.cloneNode(true));
      }
      const newT = xmlDoc.createElementNS(WORD_NS, 'w:t');
      newT.setAttribute('xml:space', 'preserve');
      newT.textContent = textValue;
      newRun.appendChild(newT);
      return newRun;
    };

    const stripNonDrawingTextChildren = (container: Element) => {
      const toDrop: Node[] = [];
      for (let i = 0; i < container.childNodes.length; i += 1) {
        const ch = container.childNodes[i];
        if (ch.nodeType !== 1) continue;
        const chEl = ch as Element;
        const chLocal = getNodeLocalName(chEl);
        if (chLocal === 't') {
          toDrop.push(ch);
        } else if (chLocal === 'r') {
          if (elementHasDrawingPayload(chEl)) {
            stripNonDrawingTextChildren(chEl);
          } else {
            toDrop.push(ch);
          }
        }
      }
      toDrop.forEach((n) => container.removeChild(n));
    };

    // Keep <w:pPr>, <w:bookmarkStart>, <w:bookmarkEnd>, <mc:AlternateContent>,
    // any <w:r> containing <w:drawing>/<w:pict>/<mc:AlternateContent>, and <w:hyperlink> wrappers.
    const childrenToRemove: Node[] = [];
    const hyperlinks: Element[] = [];
    let hadNonHyperlinkText = false;

    for (let i = 0; i < pNode.childNodes.length; i += 1) {
      const child = pNode.childNodes[i];
      if (child.nodeType !== 1) continue;
      const el = child as Element;
      const local = getNodeLocalName(el);
      if (preservedLocalNames.has(local)) {
        continue;
      }
      if (local === 'hyperlink') {
        hyperlinks.push(el);
        continue;
      }
      if (local === 'r' && elementHasDrawingPayload(el)) {
        stripNonDrawingTextChildren(el);
        continue;
      }
      if (
        local === 'r' &&
        getParagraphTextNodes(el).some((t) => (t.textContent || '').length > 0)
      ) {
        hadNonHyperlinkText = true;
      }
      childrenToRemove.push(child);
    }
    childrenToRemove.forEach((child) => pNode.removeChild(child));

    // Find the first direct <w:bookmarkEnd> so appended runs stay wrapped cleanly
    let firstBookmarkEnd: Node | null = null;
    for (let i = 0; i < pNode.childNodes.length; i += 1) {
      const child = pNode.childNodes[i];
      if (child.nodeType === 1 && getNodeLocalName(child as Element) === 'bookmarkEnd') {
        firstBookmarkEnd = child;
        break;
      }
    }

    const insertRunBeforeTail = (runEl: Element) => {
      if (firstBookmarkEnd && firstBookmarkEnd.parentNode === pNode) {
        pNode.insertBefore(runEl, firstBookmarkEnd);
      } else {
        pNode.appendChild(runEl);
      }
    };

    if (sanitizedNextText === '') {
      // Explicitly emptied paragraph: keep drawings inside hyperlinks if any, otherwise drop text-only hyperlinks
      for (const hl of hyperlinks) {
        if (elementHasDrawingPayload(hl)) {
          stripNonDrawingTextChildren(hl);
        } else if (hl.parentNode === pNode) {
          pNode.removeChild(hl);
        }
      }
      continue;
    }

    if (hyperlinks.length === 1 && !hadNonHyperlinkText) {
      const hl = hyperlinks[0];
      const hlText = getParagraphTextNodes(hl)
        .map((t) => t.textContent || '')
        .join('');
      if (!hlText || sanitizedNextText.indexOf(hlText) === -1) {
        const hlRuns = Array.from(hl.getElementsByTagNameNS(WORD_NS, 'r'));
        const firstTextRun = hlRuns.find((r) => !elementHasDrawingPayload(r));
        const rPrClone = firstTextRun
          ?.getElementsByTagNameNS(WORD_NS, 'rPr')[0]
          ?.cloneNode(true);
        stripNonDrawingTextChildren(hl);
        const updatedRun = xmlDoc.createElementNS(WORD_NS, 'w:r');
        if (rPrClone) {
          updatedRun.appendChild(rPrClone);
        } else if (dominantRPr) {
          updatedRun.appendChild(dominantRPr.cloneNode(true));
        }
        const newT = xmlDoc.createElementNS(WORD_NS, 'w:t');
        newT.setAttribute('xml:space', 'preserve');
        newT.textContent = sanitizedNextText;
        updatedRun.appendChild(newT);
        hl.appendChild(updatedRun);
        continue;
      }
    }

    let cursor = 0;
    for (const hl of hyperlinks) {
      const hlText = getParagraphTextNodes(hl)
        .map((t) => t.textContent || '')
        .join('');
      const matchIdx = hlText ? sanitizedNextText.indexOf(hlText, cursor) : -1;
      if (matchIdx !== -1) {
        if (matchIdx > cursor) {
          pNode.insertBefore(
            createTextRun(sanitizedNextText.slice(cursor, matchIdx)),
            hl
          );
        }
        cursor = matchIdx + hlText.length;
      } else if (elementHasDrawingPayload(hl)) {
        stripNonDrawingTextChildren(hl);
      } else if (hl.parentNode === pNode) {
        pNode.removeChild(hl);
      }
    }

    if (cursor < sanitizedNextText.length) {
      insertRunBeforeTail(createTextRun(sanitizedNextText.slice(cursor)));
    }
  }

  const serializer = new XMLSerializer();
  const updatedXml = serializer.serializeToString(xmlDoc);
  zip.file('word/document.xml', updatedXml);

  return zip.generateAsync({
    type: 'blob',
    mimeType:
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  });
}

interface SentenceSpan {
  text: string;
  startOffset: number;
  endOffset: number;
  endsWithPeriod: boolean;
}

/**
 * STRICT TERMINAL-PERIOD SENTENCE SPLITTER:
 * Never splits mid-sentence, never breaks decimals (3.14) or academic abbreviations (e.g., et al., Dr.),
 * and only marks a sentence complete when it terminates cleanly with a period (`.`, `."`, `.)`, `.”`).
 */
export function splitParagraphIntoTerminalPeriodSentences(paragraphText: string): SentenceSpan[] {
  const text = paragraphText;
  if (!text.trim()) return [];

  // Mask periods that should NOT split sentences using same-length placeholder `\uE000`
  const chars = text.split('');
  const maskPeriodAt = (idx: number) => {
    if (chars[idx] === '.') {
      chars[idx] = '\uE000';
    }
  };

  // 1. Protect ellipses (...)
  for (let i = 0; i < text.length - 1; i++) {
    if (text[i] === '.' && text[i + 1] === '.') {
      maskPeriodAt(i);
      maskPeriodAt(i + 1);
    }
  }

  // 2. Protect decimal numbers / versions (e.g. 3.14, 0.05, v2.1)
  for (let i = 1; i < text.length - 1; i++) {
    if (text[i] === '.' && /\d/.test(text[i - 1]) && /\d/.test(text[i + 1])) {
      maskPeriodAt(i);
    }
  }

  // 3. Protect URLs / domains (e.g. hixbypass.com)
  const urlRe = /\b[a-zA-Z0-9-]+\.[a-zA-Z]{2,}(?:\.[a-zA-Z]{2,})?\b/g;
  let match: RegExpExecArray | null;
  while ((match = urlRe.exec(text)) !== null) {
    for (let k = match.index; k < match.index + match[0].length; k++) {
      if (text[k] === '.') maskPeriodAt(k);
    }
  }

  // 4. Protect academic abbreviations
  for (const abbrRe of PROTECTED_ABBR_PATTERNS) {
    abbrRe.lastIndex = 0;
    while ((match = abbrRe.exec(text)) !== null) {
      for (let k = match.index; k < match.index + match[0].length; k++) {
        if (text[k] === '.') maskPeriodAt(k);
      }
    }
  }

  const masked = chars.join('');
  const sentences: SentenceSpan[] = [];
  // Sentence terminates ONLY at a real period `.` (optionally followed by closing quote/paren/bracket)
  // followed by whitespace + sentence start or end-of-paragraph.
  // Masked periods (\uE000 from abbreviations/decimals/URLs) remain inside the sentence span.
  const boundaryRe = /([\s\S]*?\.(?:["'”’)\]]*))(?=\s+|$)/g;

  let cursor = 0;
  while ((match = boundaryRe.exec(masked)) !== null) {
    const rawSegmentMasked = match[1];
    const startOffset = match.index;
    const endOffset = startOffset + rawSegmentMasked.length;
    const originalSlice = text.slice(startOffset, endOffset).trim();

    // Trim leading spaces offset accurately
    const leadingSpaces = text.slice(startOffset, endOffset).search(/\S/);
    const cleanStart = leadingSpaces >= 0 ? startOffset + leadingSpaces : startOffset;

    if (originalSlice.length > 0) {
      sentences.push({
        text: originalSlice,
        startOffset: cleanStart,
        endOffset,
        endsWithPeriod: /\.(?:["'”’)\]]*)$/.test(originalSlice),
      });
    }
    cursor = endOffset;
  }

  // Any trailing text that does NOT end with a period `.` stays untouched and is NEVER sent to HIX Bypass
  if (cursor < text.length) {
    const tail = text.slice(cursor).trim();
    if (tail.length > 0) {
      const leadingSpaces = text.slice(cursor).search(/\S/);
      const cleanStart = leadingSpaces >= 0 ? cursor + leadingSpaces : cursor;
      sentences.push({
        text: tail,
        startOffset: cleanStart,
        endOffset: text.length,
        endsWithPeriod: false,
      });
    }
  }

  return sentences;
}

/**
 * Extracts abbreviation-safe terminal-period complete sentences from a paragraph.
 */
export function extractCompleteSentences(paragraphText: string): string[] {
  return splitParagraphIntoTerminalPeriodSentences(paragraphText)
    .filter((s) => s.endsWithPeriod)
    .map((s) => s.text);
}

// HIX Bypass enforces a 50-word minimum per submission. Keep the floor at 50 real words
// so 50–54 word academic paragraphs pass directly, while <50w paragraphs are automatically
// merged with an adjacent body paragraph unless isolated between headings/boundaries.
export const MIN_HIX_CHUNK_WORDS = 50;
export const MIN_HUMANIZE_WORDS = MIN_HIX_CHUNK_WORDS;

const REFERENCE_SECTION_HEADING_RE =
  /^(?:\d+(?:\.\d+)*\.?\s+)?(references|bibliography|works cited|reference list|list of references|appendix(?:\s+[a-z0-9]+)?|appendices|tài liệu tham khảo|phụ lục)\s*[:.]?$/i;

/**
 * Finds the paragraph index where the References / Bibliography / Appendix section starts,
 * or -1 if none is detected.
 */
export function detectReferenceSectionStartIndex(paragraphs: WordParagraph[]): number {
  for (const para of paragraphs) {
    if (para.isEmpty) continue;
    const trimmed = para.text.trim();
    if (trimmed.length <= 65 && REFERENCE_SECTION_HEADING_RE.test(trimmed)) {
      return para.index;
    }
  }
  return -1;
}

/**
 * Deterministic lightweight fingerprint for localStorage checkpoint matching.
 */
export function computeDocFingerprint(doc: ParsedWordDocument): string {
  const nonEmpty = doc.paragraphs.filter((p) => !p.isEmpty);
  const sample = nonEmpty
    .slice(0, 4)
    .map((p) => p.text.slice(0, 60))
    .join('|') + '||' + (nonEmpty[nonEmpty.length - 1]?.text.slice(0, 60) || '');
  let hash = 2166136261;
  for (let i = 0; i < sample.length; i++) {
    hash ^= sample.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const totalWords = nonEmpty.reduce((s, p) => s + countWords(p.text), 0);
  return `${doc.fileName}__${nonEmpty.length}__${totalWords}__${(hash >>> 0).toString(16)}`;
}

/**
 * Exact optimal DP partition of sentences into `k` contiguous chunks where EVERY chunk
 * stays within `[minWords, maxWords]`, maximizing the smallest chunk word count (and
 * minimizing chunk-size imbalance) so paragraphs split evenly instead of leaving tiny tails.
 */
function findBalancedSentencePartition(
  sentenceWords: number[],
  minWords: number,
  maxWords: number
): Array<[number, number]> | null {
  const n = sentenceWords.length;
  if (n === 0 || n > 80) return null;

  const pref = new Array<number>(n + 1).fill(0);
  for (let i = 0; i < n; i += 1) {
    pref[i + 1] = pref[i] + sentenceWords[i];
  }
  const total = pref[n];
  if (total < minWords) return null;
  if (total <= maxWords) return [[0, n]];

  const minK = Math.max(2, Math.ceil(total / maxWords));
  const maxK = Math.min(n, Math.floor(total / Math.max(1, minWords)));
  if (minK > maxK) return null;

  let bestRanges: Array<[number, number]> | null = null;
  let bestMinChunk = -1;
  let bestSpread = Number.POSITIVE_INFINITY;

  for (let k = minK; k <= maxK; k += 1) {
    // dpMin[g][i] = maximum possible smallest-chunk size when partitioning sentences[0..i) into g groups
    const dpMin: number[][] = Array.from({ length: k + 1 }, () =>
      new Array<number>(n + 1).fill(-1)
    );
    const dpMax: number[][] = Array.from({ length: k + 1 }, () =>
      new Array<number>(n + 1).fill(Number.POSITIVE_INFINITY)
    );
    const parent: number[][] = Array.from({ length: k + 1 }, () =>
      new Array<number>(n + 1).fill(-1)
    );

    dpMin[0][0] = Number.POSITIVE_INFINITY;
    dpMax[0][0] = 0;

    for (let g = 1; g <= k; g += 1) {
      for (let i = g; i <= n - (k - g); i += 1) {
        let bestCurMin = -1;
        let bestCurMax = Number.POSITIVE_INFINITY;
        let bestPrev = -1;

        for (let p = g - 1; p < i; p += 1) {
          if (dpMin[g - 1][p] < 0) continue;
          const segW = pref[i] - pref[p];
          const isSingleGiant = i - p === 1 && segW > maxWords;
          if (segW < minWords || (segW > maxWords && !isSingleGiant)) {
            continue;
          }
          const candMin = Math.min(dpMin[g - 1][p], segW);
          const candMax = Math.max(dpMax[g - 1][p], segW);
          const candSpread = candMax - candMin;
          const bestCurSpread = bestCurMax - bestCurMin;

          if (
            candMin > bestCurMin ||
            (candMin === bestCurMin && candSpread < bestCurSpread)
          ) {
            bestCurMin = candMin;
            bestCurMax = candMax;
            bestPrev = p;
          }
        }

        if (bestPrev >= 0) {
          dpMin[g][i] = bestCurMin;
          dpMax[g][i] = bestCurMax;
          parent[g][i] = bestPrev;
        }
      }
    }

    if (dpMin[k][n] >= minWords) {
      const spread = dpMax[k][n] - dpMin[k][n];
      if (
        dpMin[k][n] > bestMinChunk ||
        (dpMin[k][n] === bestMinChunk && spread < bestSpread)
      ) {
        bestMinChunk = dpMin[k][n];
        bestSpread = spread;
        const ranges: Array<[number, number]> = [];
        let cur = n;
        for (let g = k; g >= 1; g -= 1) {
          const prev = parent[g][cur];
          ranges.push([prev, cur]);
          cur = prev;
        }
        ranges.reverse();
        bestRanges = ranges;
      }
      // Once we have a clean minimum-count partition comfortably above minWords, prefer fewer HIX calls
      if (bestRanges && bestMinChunk >= minWords + 4) {
        break;
      }
    }
  }

  return bestRanges;
}

interface EligibleBodyPara {
  para: WordParagraph;
  sentences: SentenceSpan[];
  sentenceHixWords: number[];
  totalHixWords: number;
}

interface UnitSentenceItem {
  paragraphIndex: number;
  span: SentenceSpan;
  hixWords: number;
}

export interface ParagraphChunkPlan {
  /** Contiguous units of eligible body paragraphs that meet `minWordsPerChunk` */
  units: EligibleBodyPara[][];
  /** Short (<minWords) body paragraphs isolated between headings / non-prose boundaries */
  isolatedShortParaIndices: Set<number>;
}

/**
 * Groups consecutive eligible body paragraphs into contiguous prose runs (ignoring blank
 * spacer lines, breaking at headings, tables, formulas, TOC/captions, or excluded sections).
 * Any `< minWords` short paragraph merges forward with the following body paragraph first,
 * or backward into the preceding body paragraph if followed by a heading/boundary. Only a
 * `< minWords` paragraph isolated between two boundaries is skipped.
 */
export function analyzeParagraphChunkPlan(
  paragraphs: WordParagraph[],
  minWordsPerChunk: number = MIN_HIX_CHUNK_WORDS,
  excludedParagraphIndices?: Set<number>
): ParagraphChunkPlan {
  const runs: EligibleBodyPara[][] = [];
  let currentRun: EligibleBodyPara[] = [];

  const flushRun = () => {
    if (currentRun.length > 0) {
      runs.push(currentRun);
      currentRun = [];
    }
  };

  for (const para of paragraphs) {
    if (para.isEmpty) continue;

    if (
      para.isHeading ||
      para.skipReason ||
      para.isTocOrCaption ||
      excludedParagraphIndices?.has(para.index)
    ) {
      flushRun();
      continue;
    }

    const sentences = splitParagraphIntoTerminalPeriodSentences(para.text).filter(
      (s) => s.endsWithPeriod && countWords(s.text) >= 3
    );
    if (sentences.length === 0) {
      flushRun();
      continue;
    }

    const sentenceHixWords = sentences.map((s) => countHixWords(s.text));
    const totalHixWords = sentenceHixWords.reduce((sum, w) => sum + w, 0);
    if (totalHixWords <= 0) {
      flushRun();
      continue;
    }

    currentRun.push({
      para,
      sentences,
      sentenceHixWords,
      totalHixWords,
    });
  }
  flushRun();

  const units: EligibleBodyPara[][] = [];
  const isolatedShortParaIndices = new Set<number>();

  for (const run of runs) {
    const runUnits: EligibleBodyPara[][] = [];
    let i = 0;

    while (i < run.length) {
      const grp: EligibleBodyPara[] = [run[i]];
      let grpHix = run[i].totalHixWords;

      // Prefer merging a short paragraph forward with the following body paragraph(s)
      while (grpHix < minWordsPerChunk && i + 1 < run.length) {
        i += 1;
        grp.push(run[i]);
        grpHix += run[i].totalHixWords;
      }

      if (grpHix >= minWordsPerChunk) {
        runUnits.push(grp);
      } else if (runUnits.length > 0) {
        // Followed by a heading/boundary, so attach trailing short paragraph(s) to the preceding unit
        runUnits[runUnits.length - 1].push(...grp);
      } else {
        // Isolated between two boundaries and total run < minWords
        grp.forEach((item) => isolatedShortParaIndices.add(item.para.index));
      }

      i += 1;
    }

    units.push(...runUnits);
  }

  return { units, isolatedShortParaIndices };
}

/**
 * Group complete terminal-period sentences into balanced chunks between `minWordsPerChunk` (50)
 * and `maxWordsPerChunk`. NEVER splits a sentence mid-way, NEVER includes sentences without
 * a terminal period `.`, merges adjacent short (<50w) body paragraphs with their neighbor
 * unless isolated between headings, and partitions evenly so HIX Bypass's 50-word floor
 * is always cleared with zero tiny trailing fragments.
 */
export function buildSentenceBoundaryChunks(
  paragraphs: WordParagraph[],
  maxWordsPerChunk: number,
  minWordsPerChunk: number = MIN_HIX_CHUNK_WORDS,
  excludedParagraphIndices?: Set<number>
): HumanizeChunk[] {
  const effectiveMax = Math.max(minWordsPerChunk, maxWordsPerChunk);
  const mergeCap =
    effectiveMax <= 125
      ? Math.max(effectiveMax, 125)
      : Math.max(effectiveMax + Math.min(35, Math.floor(minWordsPerChunk * 0.65)), effectiveMax);
  const chunks: HumanizeChunk[] = [];
  let globalOrder = 0;

  const { units } = analyzeParagraphChunkPlan(
    paragraphs,
    minWordsPerChunk,
    excludedParagraphIndices
  );

  for (const unit of units) {
    const unitSentences: UnitSentenceItem[] = [];
    for (const item of unit) {
      item.sentences.forEach((span, sIdx) => {
        unitSentences.push({
          paragraphIndex: item.para.index,
          span,
          hixWords: item.sentenceHixWords[sIdx],
        });
      });
    }
    if (unitSentences.length === 0) continue;

    const unitSentenceHixWords = unitSentences.map((s) => s.hixWords);
    const totalUnitHixWords = unitSentenceHixWords.reduce((sum, w) => sum + w, 0);
    if (totalUnitHixWords < minWordsPerChunk) continue;

    const groupWordCount = (grp: UnitSentenceItem[]): number =>
      grp.reduce((sum, s) => sum + s.hixWords, 0);

    let rawGroups: UnitSentenceItem[][] = [];

    if (totalUnitHixWords <= effectiveMax) {
      rawGroups = [unitSentences];
    } else {
      // 1. Optimal balanced DP split within [minWordsPerChunk, effectiveMax]
      const balanced =
        findBalancedSentencePartition(unitSentenceHixWords, minWordsPerChunk, effectiveMax) ||
        (totalUnitHixWords <= mergeCap
          ? ([[0, unitSentences.length]] as Array<[number, number]>)
          : findBalancedSentencePartition(unitSentenceHixWords, minWordsPerChunk, mergeCap));

      if (balanced) {
        rawGroups = balanced.map(([start, end]) => unitSentences.slice(start, end));
      } else {
        // 2. Fallback balanced-target greedy + bidirectional rebalancer
        const estimatedChunks = Math.max(1, Math.ceil(totalUnitHixWords / effectiveMax));
        const softTarget = Math.min(
          effectiveMax,
          Math.max(minWordsPerChunk, Math.ceil(totalUnitHixWords / estimatedChunks))
        );
        let currentGroup: UnitSentenceItem[] = [];
        let currentWords = 0;

        const flushCurrent = () => {
          if (currentGroup.length === 0) return;
          rawGroups.push(currentGroup);
          currentGroup = [];
          currentWords = 0;
        };

        for (let sIdx = 0; sIdx < unitSentences.length; sIdx += 1) {
          const sent = unitSentences[sIdx];
          const w = sent.hixWords;
          if (
            currentGroup.length > 0 &&
            (currentWords + w > effectiveMax ||
              (currentWords >= minWordsPerChunk && currentWords + w > softTarget))
          ) {
            flushCurrent();
          }
          currentGroup.push(sent);
          currentWords += w;
          if (w >= effectiveMax) {
            flushCurrent();
          }
        }
        flushCurrent();

        // Rebalance any under-minimum groups (preferring mergeCap first, then unconditional merge within unit)
        let idx = 0;
        while (idx < rawGroups.length && rawGroups.length >= 2) {
          const grp = rawGroups[idx];
          if (groupWordCount(grp) >= minWordsPerChunk) {
            idx += 1;
            continue;
          }

          const isLast = idx === rawGroups.length - 1;

          if (!isLast) {
            const nextGrp = rawGroups[idx + 1];
            if (nextGrp.length >= 2) {
              const cand = nextGrp[0];
              const candW = cand.hixWords;
              if (
                groupWordCount(nextGrp) - candW >= minWordsPerChunk &&
                groupWordCount(grp) + candW <= effectiveMax
              ) {
                nextGrp.shift();
                grp.push(cand);
                continue;
              }
            }

            const prevGrp = idx > 0 ? rawGroups[idx - 1] : null;
            const canMergePrev =
              prevGrp !== null &&
              groupWordCount(prevGrp) + groupWordCount(grp) <= mergeCap;
            const canMergeNext =
              groupWordCount(grp) + groupWordCount(nextGrp) <= mergeCap;

            if (
              canMergePrev &&
              (!canMergeNext || groupWordCount(prevGrp!) <= groupWordCount(nextGrp))
            ) {
              prevGrp!.push(...grp);
              rawGroups.splice(idx, 1);
              idx = Math.max(0, idx - 1);
              continue;
            }
            if (canMergeNext) {
              grp.push(...nextGrp);
              rawGroups.splice(idx + 1, 1);
              continue;
            }

            // Force merge into smaller neighbor so no sentence inside an eligible unit is ever dropped
            if (prevGrp && groupWordCount(prevGrp) <= groupWordCount(nextGrp)) {
              prevGrp.push(...grp);
              rawGroups.splice(idx, 1);
              idx = Math.max(0, idx - 1);
            } else {
              grp.push(...nextGrp);
              rawGroups.splice(idx + 1, 1);
            }
            continue;
          } else {
            const prevGrp = rawGroups[idx - 1];
            while (
              groupWordCount(grp) < minWordsPerChunk &&
              prevGrp.length >= 2
            ) {
              const candidate = prevGrp[prevGrp.length - 1];
              const candidateWords = candidate.hixWords;
              const nextPrevWords = groupWordCount(prevGrp) - candidateWords;
              const nextLastWords = groupWordCount(grp) + candidateWords;
              if (nextPrevWords >= minWordsPerChunk && nextLastWords <= effectiveMax) {
                prevGrp.pop();
                grp.unshift(candidate);
              } else {
                break;
              }
            }

            if (groupWordCount(grp) < minWordsPerChunk) {
              const combined = [...prevGrp, ...grp];
              const combinedWords = groupWordCount(combined);
              const hardCeiling = Math.max(effectiveMax + 60, Math.round(effectiveMax * 1.25));
              if (combinedWords <= hardCeiling || combined.length < 2) {
                prevGrp.push(...grp);
                rawGroups.pop();
                idx = Math.max(0, rawGroups.length - 1);
                continue;
              }
              // Balanced split when merging would exceed maxWordsPerChunk ceiling
              const halfTarget = Math.floor(combinedWords / 2);
              let splitAt = 1;
              let acc = 0;
              for (let sIdx = 0; sIdx < combined.length - 1; sIdx += 1) {
                acc += combined[sIdx].hixWords;
                if (acc >= minWordsPerChunk && combinedWords - acc >= minWordsPerChunk) {
                  splitAt = sIdx + 1;
                  if (acc >= halfTarget) break;
                }
              }
              rawGroups[idx - 1] = combined.slice(0, splitAt);
              rawGroups[idx] = combined.slice(splitAt);
            }
          }

          idx += 1;
        }
      }
    }

    const paraByIdx = new Map<number, WordParagraph>();
    unit.forEach((item) => paraByIdx.set(item.para.index, item.para));

    for (const grp of rawGroups) {
      if (grp.length === 0) continue;

      const segments: ChunkParagraphSegment[] = [];
      let segStart = 0;
      while (segStart < grp.length) {
        const targetParaIdx = grp[segStart].paragraphIndex;
        let segEnd = segStart;
        while (segEnd + 1 < grp.length && grp[segEnd + 1].paragraphIndex === targetParaIdx) {
          segEnd += 1;
        }
        const paraObj = paraByIdx.get(targetParaIdx)!;
        const firstSpan = grp[segStart].span;
        const lastSpan = grp[segEnd].span;
        const origText = paraObj.text.slice(firstSpan.startOffset, lastSpan.endOffset).trim();
        segments.push({
          paragraphIndex: targetParaIdx,
          startOffset: firstSpan.startOffset,
          endOffset: lastSpan.endOffset,
          origText,
          wordCount: countWords(origText),
          sentenceCount: segEnd - segStart + 1,
        });
        segStart = segEnd + 1;
      }

      const joined = segments.map((seg) => seg.origText).join('\n\n');
      const hixWc = countHixWords(joined);
      const displayWc = countWords(joined);

      if (hixWc < minWordsPerChunk || segments.length === 0) {
        continue;
      }

      const leadSeg = segments[0];
      globalOrder += 1;
      chunks.push({
        id: `chk_${leadSeg.paragraphIndex}_${globalOrder}`,
        paragraphIndex: leadSeg.paragraphIndex,
        chunkOrder: globalOrder,
        text: joined,
        wordCount: displayWc,
        startOffset: leadSeg.startOffset,
        endOffset: leadSeg.endOffset,
        ...(segments.length > 1 ? { segments } : {}),
      });
    }
  }

  return chunks;
}

/**
 * Splits a HIX Bypass response back into per-paragraph output segments when a chunk merged
 * 2+ adjacent body paragraphs. Uses exact newline blocks when preserved, otherwise partitions
 * at complete sentence boundaries matching the original paragraph word & sentence proportions.
 */
export function splitChunkOutputForSegments(
  chunk: HumanizeChunk,
  outputText: string
): string[] {
  const segments = chunk.segments;
  if (!segments || segments.length <= 1) {
    return [outputText];
  }

  const trimmed = (outputText || '').trim();
  const k = segments.length;
  if (!trimmed) {
    return segments.map(() => '');
  }

  // 1. Exact paragraph block match when newline breaks are preserved
  const paraBlocks = trimmed
    .split(/\r?\n+/)
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  if (paraBlocks.length === k) {
    return paraBlocks;
  }

  // 2. Partition complete sentences proportionally (never mid-sentence)
  const outSents = splitParagraphIntoTerminalPeriodSentences(trimmed)
    .map((s) => s.text.trim())
    .filter(Boolean);

  const totalOrigWords = Math.max(
    1,
    segments.reduce((s, seg) => s + seg.wordCount, 0)
  );
  const totalOrigSents = Math.max(
    1,
    segments.reduce((s, seg) => s + seg.sentenceCount, 0)
  );

  // If HIX returned fewer sentences than paragraphs, fall back to semicolon/comma clause split or proportional word split
  if (outSents.length < k) {
    const words = trimmed.split(/\s+/).filter(Boolean);
    const out: string[] = [];
    let wCursor = 0;
    for (let idx = 0; idx < k; idx += 1) {
      if (idx === k - 1) {
        out.push(words.slice(wCursor).join(' '));
      } else {
        const targetCount = Math.max(
          1,
          Math.round((segments[idx].wordCount / totalOrigWords) * words.length)
        );
        const endW = Math.min(words.length - (k - 1 - idx), wCursor + targetCount);
        out.push(words.slice(wCursor, endW).join(' '));
        wCursor = endW;
      }
    }
    return out;
  }

  const m = outSents.length;
  const sentWords = outSents.map((s) => countWords(s));
  const totalOutWords = Math.max(
    1,
    sentWords.reduce((s, w) => s + w, 0)
  );

  const outWordPref = new Array<number>(m + 1).fill(0);
  for (let i = 0; i < m; i += 1) {
    outWordPref[i + 1] = outWordPref[i] + sentWords[i];
  }

  const origWordCumRatio: number[] = [];
  const origSentCumRatio: number[] = [];
  let accW = 0;
  let accS = 0;
  for (let idx = 0; idx < k; idx += 1) {
    accW += segments[idx].wordCount;
    accS += segments[idx].sentenceCount;
    origWordCumRatio.push(accW / totalOrigWords);
    origSentCumRatio.push(accS / totalOrigSents);
  }

  // Dynamic programming over cut positions: O(k * m^2) instead of exponential backtracking
  const INF = Number.POSITIVE_INFINITY;
  const dp: number[][] = Array.from({ length: k + 1 }, () =>
    new Array<number>(m + 1).fill(INF)
  );
  const parent: number[][] = Array.from({ length: k + 1 }, () =>
    new Array<number>(m + 1).fill(-1)
  );
  dp[0][0] = 0;

  for (let segIdx = 0; segIdx < k; segIdx += 1) {
    const isLast = segIdx === k - 1;
    const targetWR = origWordCumRatio[segIdx];
    const targetSR = origSentCumRatio[segIdx];
    const minPrev = segIdx;
    const maxPrev = m - (k - segIdx);

    for (let prevCut = minPrev; prevCut <= maxPrev; prevCut += 1) {
      const baseCost = dp[segIdx][prevCut];
      if (!Number.isFinite(baseCost)) continue;

      if (isLast) {
        if (baseCost < dp[k][m]) {
          dp[k][m] = baseCost;
          parent[k][m] = prevCut;
        }
      } else {
        const minNext = prevCut + 1;
        const maxNext = m - (k - 1 - segIdx);
        for (let nextCut = minNext; nextCut <= maxNext; nextCut += 1) {
          const actualWR = outWordPref[nextCut] / totalOutWords;
          const actualSR = nextCut / m;
          const stepCost =
            Math.abs(actualWR - targetWR) + 0.18 * Math.abs(actualSR - targetSR);
          const candidateCost = baseCost + stepCost;
          if (candidateCost < dp[segIdx + 1][nextCut]) {
            dp[segIdx + 1][nextCut] = candidateCost;
            parent[segIdx + 1][nextCut] = prevCut;
          }
        }
      }
    }
  }

  const chosen = new Array<number>(k + 1).fill(0);
  chosen[k] = m;
  let pos = m;
  for (let segIdx = k; segIdx >= 1; segIdx -= 1) {
    const prev = parent[segIdx][pos];
    chosen[segIdx - 1] = prev >= 0 ? prev : Math.max(0, segIdx - 1);
    pos = chosen[segIdx - 1];
  }

  const parts: string[] = [];
  for (let segIdx = 0; segIdx < k; segIdx += 1) {
    parts.push(outSents.slice(chosen[segIdx], chosen[segIdx + 1]).join(' ').trim());
  }
  return parts;
}

// Common valid English words and tech/model identifiers containing digits to whitelist
const ALPHANUM_WHITELIST =
  /^(covid-?19|co2|h2o|n2o|o2|b2b|b2c|c2c|g2b|p2p|web[23]|5g|4g|6g|4k|8k|3d|2d|4d|gpt-?\d+(?:\.\d+)?[a-z]*(?:-[a-z0-9]+)*|llama-?\d+(?:\.\d+)?[a-z]*|claude-?\d+(?:\.\d+)?[a-z]*|gemini-?\d+(?:\.\d+)?[a-z]*|qwen-?\d+(?:\.\d+)?[a-z]*|ipv[46]|html5|css3|es\d+|mp[34]|q[1-4]|iso-?\d+|m\d+|p\d+|\d+(st|nd|rd|th))$/i;

const UI_LEAK_PATTERNS = [
  'hix bypass',
  'humanize more',
  'words remaining',
  'upgrade your plan',
  'paste your text here',
  'detect ai',
  'try for free',
];

const SMALL_NUMBER_WORDS: Record<string, number> = {
  zero: 0,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
  first: 1,
  second: 2,
  third: 3,
  fourth: 4,
  fifth: 5,
  sixth: 6,
  seventh: 7,
  eighth: 8,
  ninth: 9,
  tenth: 10,
};

const TENS_NUMBER_WORDS: Record<string, number> = {
  twenty: 20,
  thirty: 30,
  forty: 40,
  fifty: 50,
  sixty: 60,
  seventy: 70,
  eighty: 80,
  ninety: 90,
};

function foldDiacriticsForMatch(str: string): string {
  return (str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .replace(/[łŁ]/g, 'l')
    .replace(/[øØ]/g, 'o')
    .replace(/[ß]/g, 'ss')
    .replace(/[æÆ]/g, 'ae')
    .replace(/[œŒ]/g, 'oe')
    .toLowerCase();
}

function normalizeProtectedTermForMatch(str: string): string {
  return foldDiacriticsForMatch(str)
    .replace(/['’`‘]/g, "'")
    .replace(/[-–—_/]+/g, ' ')
    .replace(/\borganis(ation|ational|e|ed|ing|es)\b/g, 'organiz$1')
    .replace(/\b(behavi|col|fav|hon|lab|neighb|rum)our/g, '$1or')
    .replace(/\b(cent|fib|lit|met|theat)re\b/g, '$1er')
    .replace(/\banalys(e|ed|ing)\b/g, 'analyz$1')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeDecimalDigits(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/(\d),(\d{1,2})(?!\d)/g, '$1.$2')
    .replace(/,/g, '')
    .replace(/\s+/g, '');
  if (cleaned.startsWith('.')) return `0${cleaned}`;
  // Strip insignificant trailing ".0" / ".00" so "10%" and "10.0 percent" match
  if (/^\d+\.\d+$/.test(cleaned)) {
    return String(Number(cleaned));
  }
  return cleaned;
}

function parseSpokenEnglishNumberPhrase(phrase: string): number | null {
  const tokens = phrase
    .toLowerCase()
    .replace(/[-–]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter((t) => t && t !== 'and');
  if (tokens.length === 0) return null;

  if (tokens.length === 1) {
    const t = tokens[0];
    if (t in SMALL_NUMBER_WORDS) return SMALL_NUMBER_WORDS[t];
    if (t in TENS_NUMBER_WORDS) return TENS_NUMBER_WORDS[t];
    if (t === 'hundred') return 100;
    if (t === 'thousand') return 1000;
    return null;
  }

  if (tokens.length === 2) {
    const [a, b] = tokens;
    if (a in TENS_NUMBER_WORDS && b in SMALL_NUMBER_WORDS && SMALL_NUMBER_WORDS[b] < 10) {
      return TENS_NUMBER_WORDS[a] + SMALL_NUMBER_WORDS[b];
    }
    const multA = a === 'a' || a === 'one' ? 1 : SMALL_NUMBER_WORDS[a] ?? TENS_NUMBER_WORDS[a];
    if (multA !== undefined) {
      if (b === 'hundred') return multA * 100;
      if (b === 'thousand') return multA * 1000;
      if (b === 'million') return multA * 1_000_000;
      if (b === 'billion') return multA * 1_000_000_000;
    }
  }

  if (tokens.length === 3) {
    const [a, b, c] = tokens;
    if (a in TENS_NUMBER_WORDS && b in SMALL_NUMBER_WORDS && SMALL_NUMBER_WORDS[b] < 10) {
      const base = TENS_NUMBER_WORDS[a] + SMALL_NUMBER_WORDS[b];
      if (c === 'hundred') return base * 100;
      if (c === 'thousand') return base * 1000;
    }
  }

  return null;
}

/**
 * Extracts canonical semantic numeric & percentage keys from text so equivalent HIX paraphrases
 * such as "20%" <-> "20 percent" <-> "20 per cent" <-> "twenty percent" <-> "20-percent",
 * "1,000" <-> "1000" <-> "one thousand", "4" <-> "four", and "2021a" <-> "2021" match cleanly.
 */
function extractCanonicalNumericSemantics(text: string): Set<string> {
  const set = new Set<string>();
  if (!text) return set;

  const registerNum = (numStr: string, isPercent: boolean) => {
    const norm = normalizeDecimalDigits(numStr);
    if (!norm) return;
    set.add(norm);
    if (isPercent) {
      set.add(`${norm}%`);
    }
  };

  // 1. Digit numbers optionally followed by %, percent, per cent, percentage, phần trăm, or thousand/million/billion
  const digitUnitRe =
    /(?:^|[^\w.])((?:\d{1,3}(?:[.,]\d{3})+|\d+)(?:[.,]\d+)?)\s*(%|[-–]?\s*(?:per\s*cent(?:age)?|phần\s+trăm|thousand|million|billion))?/gi;
  let m: RegExpExecArray | null;
  while ((m = digitUnitRe.exec(text)) !== null) {
    const rawNum = m[1];
    const rawUnit = (m[2] || '').toLowerCase().replace(/^[-–]\s*/, '').trim();
    const isPct =
      rawUnit === '%' ||
      rawUnit.startsWith('percent') ||
      rawUnit.startsWith('per cent') ||
      rawUnit.startsWith('phần trăm');
    if (rawUnit === 'thousand' || rawUnit === 'million' || rawUnit === 'billion') {
      const baseVal = Number(normalizeDecimalDigits(rawNum));
      if (Number.isFinite(baseVal)) {
        const mult =
          rawUnit === 'thousand' ? 1_000 : rawUnit === 'million' ? 1_000_000 : 1_000_000_000;
        registerNum(String(baseVal * mult), false);
      }
    }
    registerNum(rawNum, isPct);
  }

  // 2. 4-digit years with optional letter suffix (e.g. 2021a -> registers both "2021a" and "2021")
  const yearRe = /\b((?:19|20)\d{2})([a-z])?\b/gi;
  while ((m = yearRe.exec(text)) !== null) {
    set.add(m[1]);
    if (m[2]) {
      set.add(`${m[1]}${m[2].toLowerCase()}`);
    }
  }

  // 3. Bracketed citation numbers: [12], [1, 2], [1–3] -> registers "[12]" and individual "[1]", "[2]", "[3]"
  const bracketRe = /\[(\d+(?:[,\s–-]+\d+)*)\]/g;
  while ((m = bracketRe.exec(text)) !== null) {
    const inner = m[1].trim();
    set.add(`[${inner.replace(/\s+/g, '')}]`);
    const rangeMatch = inner.match(/^(\d+)\s*[–-]\s*(\d+)$/);
    if (rangeMatch) {
      const lo = Number(rangeMatch[1]);
      const hi = Number(rangeMatch[2]);
      if (hi >= lo && hi - lo <= 20) {
        for (let k = lo; k <= hi; k += 1) {
          set.add(`[${k}]`);
          set.add(String(k));
        }
      }
    }
    for (const numPart of inner.split(/[,\s–-]+/).filter(Boolean)) {
      set.add(`[${numPart}]`);
      set.add(numPart);
    }
  }

  // 4. Written-out English number words (e.g. "twenty percent", "four stores", "twenty-two", "ninety-day", "one thousand")
  const wordNumPattern =
    '\\b((?:a|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth)(?:[\\s\\-–]+(?:one|two|three|four|five|six|seven|eight|nine|hundred|thousand|million|billion)){0,2})([\\s\\-–]+(?:per\\s*cent(?:age)?))?\\b';
  const wordNumRe = new RegExp(wordNumPattern, 'gi');
  while ((m = wordNumRe.exec(text)) !== null) {
    const phrase = m[1];
    if (/^(?:a|one)$/i.test(phrase.trim()) && !m[2]) {
      // still register "1" when "one" is used explicitly; ignore bare indefinite article "a"
      if (/^one$/i.test(phrase.trim())) registerNum('1', false);
      continue;
    }
    const parsedVal = parseSpokenEnglishNumberPhrase(phrase);
    if (parsedVal !== null) {
      const isPct = Boolean(m[2]);
      registerNum(String(parsedVal), isPct);
    }
  }

  return set;
}

function isBenignAlphanumericToken(cleanTok: string, originalLower: string): boolean {
  const low = cleanTok.toLowerCase();
  if (originalLower.includes(low)) return true;
  if (ALPHANUM_WHITELIST.test(cleanTok)) return true;
  if (/^\d+(?:[.,]\d+)?(?:[a-z]{1,2}|%)?$/i.test(cleanTok)) return true;
  if (/^(?:19|20)\d{2}s$/i.test(cleanTok)) return true; // decades like 1990s, 2020s
  if (/^[A-Z0-9._/-]+$/.test(cleanTok)) return true; // uppercase codes: ISO-9001, COVID-19, B2B, CLO1
  if (/^[a-z]{1,4}\d{1,4}[a-z]?$/i.test(cleanTok)) return true; // short identifiers: clo1, h1a, x5, g20, sdg8, mp4

  // Hyphenated, slashed, or dotted compounds such as "90-day", "45-minute", "420-person",
  // "20-percent", "pre-2020", "tier-1", "phase-2", "sars-cov-2", "industry-4.0", "pm2.5", "1-to-1"
  if (/[-–/.]/.test(cleanTok)) {
    const parts = cleanTok.split(/[-–/]+/).filter(Boolean);
    if (
      parts.length >= 2 &&
      parts.every(
        (seg) =>
          /^\d+(?:\.\d+)?(?:st|nd|rd|th|s|h|d|g|k|m|b|%)?$/i.test(seg) ||
          /^[A-Za-zÀ-ỹ]+(?:'[A-Za-z]+)?$/.test(seg) ||
          ALPHANUM_WHITELIST.test(seg) ||
          /^[a-z]{1,3}\d{1,3}$/i.test(seg)
      )
    ) {
      return true;
    }
  }

  return false;
}

function detectAdjacentDuplicateSentenceBloat(text: string): boolean {
  const sents = splitParagraphIntoTerminalPeriodSentences(text)
    .map((s) => s.text.trim())
    .filter((s) => countWords(s) >= 10);
  if (sents.length < 2) return false;

  const stop = new Set([
    'the',
    'and',
    'for',
    'that',
    'this',
    'with',
    'from',
    'are',
    'was',
    'were',
    'have',
    'has',
    'had',
    'not',
    'but',
    'they',
    'their',
    'them',
    'into',
    'more',
    'than',
    'when',
    'where',
    'which',
    'while',
    'also',
    'can',
    'will',
    'would',
    'should',
    'could',
  ]);
  const contentSet = (s: string): Set<string> => {
    const toks = foldDiacriticsForMatch(s)
      .split(/[^a-z0-9]+/)
      .filter((w) => w.length >= 4 && !stop.has(w))
      .map((w) => (w.length >= 7 ? w.slice(0, 6) : w));
    return new Set(toks);
  };
  const extractCitKey = (s: string): string => {
    const m = s.match(/\(([^()]*\b(?:19|20)\d{2}[a-z]?)\)/);
    return m ? foldDiacriticsForMatch(m[1]).replace(/\s+/g, '') : '';
  };

  for (let i = 0; i < sents.length - 1; i += 1) {
    const setA = contentSet(sents[i]);
    const setB = contentSet(sents[i + 1]);
    if (setA.size < 5 || setB.size < 5) continue;
    let inter = 0;
    for (const w of setA) {
      if (setB.has(w)) inter += 1;
    }
    const minSize = Math.min(setA.size, setB.size);
    const citA = extractCitKey(sents[i]);
    const citB = extractCitKey(sents[i + 1]);
    const sameCitation = Boolean(citA && citA === citB);
    const threshold = sameCitation ? 0.48 : 0.62;
    if (inter / minSize >= threshold) {
      return true;
    }
  }
  return false;
}

/**
 * Reports word-count statistics comparing original chunk and HIX Bypass output.
 * No word-count restriction is enforced on HIX Bypass output so humanization runs freely.
 */
export function evaluateHixWordCountProximity(
  originalText: string,
  outputText: string
): HixWordProximityCheck {
  const origWords = countWords(originalText);
  const outWords = countWords(outputText);
  const deltaWords = outWords - origWords;
  const deltaPercent =
    origWords > 0 ? Math.round((deltaWords / origWords) * 100) : 0;
  const hasDuplicateSentenceBloat = detectAdjacentDuplicateSentenceBloat(outputText);

  return {
    origWords,
    outWords,
    deltaWords,
    deltaPercent,
    minAllowedWords: 0,
    tightMaxWords: Number.POSITIVE_INFINITY,
    hardMaxWords: Number.POSITIVE_INFINITY,
    hasDuplicateSentenceBloat,
    withinTightTarget: true,
    withinHardCap: true,
    tooLong: false,
    tooShort: false,
  };
}

/**
 * Careful corrupted-output, gibberish & citation/number guard for HIX Bypass responses.
 * Does NOT impose word-count limits on HIX Bypass output; only catches empty responses,
 * missing terminal period, garbled character strings/encoding glitches, stuck loops,
 * accidental UI text leakage, and dropped citations/statistics/protected terms.
 */
export function detectHixGlitch(
  originalText: string,
  outputText: string,
  protectedTerms: string[] = []
): GlitchCheckResult {
  const reasons: string[] = [];
  const suspectTokens: string[] = [];
  const trimmedOut = outputText.trim();

  if (!trimmedOut) {
    return {
      hasGlitch: true,
      reasons: ['HIX Bypass trả về đoạn văn bản trống.'],
      suspectTokens: [],
    };
  }

  // 1. Ensure paragraph retains a terminal sentence mark if the original ended with one
  const origEndedWithPeriod = /\.(?:["'”’)\]]*)$/.test(originalText.trim());
  const outEndedProperly = /[.!?](?:["'”’)\]]*)$/.test(trimmedOut);
  if (origEndedWithPeriod && !outEndedProperly) {
    reasons.push('Đoạn văn mới bị mất dấu kết thúc câu (.) ở cuối đoạn.');
  }

  // 2. Mojibake / Unicode replacement / HTML tags / stray symbol garbage (ignore symbols already present in original)
  if (
    /[\uFFFD\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(trimmedOut) ||
    /Ã©|Ã¨|â€™|â€œ|â€/.test(trimmedOut)
  ) {
    reasons.push('Phát hiện lỗi mã hóa ký tự (mojibake / ký tự không hợp lệ).');
  }

  const strayHtmlOrSymbols = (
    trimmedOut.match(/<\/?[a-z]+[^>]*>|[@#$%^*~`|\\]{2,}/gi) || []
  ).filter((sym) => !originalText.includes(sym));
  if (strayHtmlOrSymbols.length > 0) {
    reasons.push(`Phát hiện chuỗi ký tự đặc biệt bất thường: "${strayHtmlOrSymbols[0]}".`);
    suspectTokens.push(...strayHtmlOrSymbols.slice(0, 3));
  }

  // 3. Accidental HIX Bypass UI text leakage
  const lowerOrig = originalText.toLowerCase();
  const lowerOut = trimmedOut.toLowerCase();
  const leakedUi = UI_LEAK_PATTERNS.find((pat) => lowerOut.includes(pat));
  if (leakedUi && !lowerOrig.includes(leakedUi)) {
    reasons.push(`Đoạn trả về lẫn chữ giao diện web ("${leakedUi}").`);
    suspectTokens.push(leakedUi);
  }

  // 4. Token-level scan: impossible mid-word alphanumeric mashups, triple-letter spam, or unpronounceable consonant smash
  const rawTokens = trimmedOut.split(/\s+/);
  for (const rawTok of rawTokens) {
    const cleanTok = rawTok.replace(/^[("'“‘[\]]+|[.,;:!?)"'”’\]\-]+$/g, '');
    if (!cleanTok || cleanTok.length < 3) continue;
    if (/^https?:\/\//i.test(cleanTok)) continue;

    // Mixed letters + numbers inside a regular prose word (e.g. "resea4ch", "examp1e")
    // Excludes valid compounds like "90-day", "45-minute", "420-person", "20-percent", "pre-2020", "clo1", "x5", "1990s"
    if (
      /[a-z]/i.test(cleanTok) &&
      /\d/.test(cleanTok) &&
      !isBenignAlphanumericToken(cleanTok, lowerOrig)
    ) {
      reasons.push(`Từ bị dính chữ và số bất thường: "${cleanTok}".`);
      suspectTokens.push(cleanTok);
    }

    // 3+ identical consecutive letters inside a normal word (e.g. "thhhhe", "soooo")
    if (
      /([a-zA-Z])\1\1/.test(cleanTok) &&
      !/^(?:x{0,3}i{3}|v?i{3})$/i.test(cleanTok) &&
      !lowerOrig.includes(cleanTok.toLowerCase())
    ) {
      reasons.push(`Từ có ký tự lặp lỗi: "${cleanTok}".`);
      suspectTokens.push(cleanTok);
    }

    // 7+ consecutive consonants (treating y/Y as a vowel) inside a lowercase word (keyboard smash / corrupted generation)
    if (
      cleanTok === cleanTok.toLowerCase() &&
      /[bcdfghjklmnpqrstvwxz]{7,}/.test(cleanTok) &&
      !lowerOrig.includes(cleanTok)
    ) {
      reasons.push(`Chuỗi phụ âm vô nghĩa nghi sinh lỗi: "${cleanTok}".`);
      suspectTokens.push(cleanTok);
    }
  }

  // 5. Stuck-loop word / phrase repetition (e.g. "the the", "in order to in order to")
  // Note: "that that" and "had had" are valid English grammar ("indicates that that assumption...") and are NOT flagged
  const immediateDupMatch = trimmedOut.match(
    /\b(the|and|is|are|was|were|to|of|in|on|for|with|this|a|an)\s+\1\b/i
  );
  if (immediateDupMatch && !lowerOrig.includes(immediateDupMatch[0].toLowerCase())) {
    reasons.push(`Phát hiện từ bị lặp kẹt liền kề: "${immediateDupMatch[0]}".`);
    suspectTokens.push(immediateDupMatch[0]);
  }

  const wordsLower = rawTokens.map((w) => w.toLowerCase().replace(/[.,;:!?()"'”’[\]]/g, ''));
  for (let i = 0; i <= wordsLower.length - 6; i++) {
    // Do not flag trigrams separated by sentence/clause-ending punctuation
    const hasInternalClauseStop = rawTokens
      .slice(i, i + 5)
      .some((tok) => /[.!?;:]["'”’)\]]*$/.test(tok));
    if (hasInternalClauseStop) continue;
    const trigramA = `${wordsLower[i]} ${wordsLower[i + 1]} ${wordsLower[i + 2]}`;
    const trigramB = `${wordsLower[i + 3]} ${wordsLower[i + 4]} ${wordsLower[i + 5]}`;
    if (
      trigramA === trigramB &&
      trigramA.trim().length > 6 &&
      !lowerOrig.includes(`${trigramA} ${trigramB}`)
    ) {
      reasons.push(`Phát hiện cụm từ bị lặp kẹt: "${trigramA}".`);
      suspectTokens.push(trigramA);
      break;
    }
  }

  // 6. Citation, Statistic/Number & Custom Protected Term Guard (Equivalence-Aware)
  // 6a. Percentages ("20%" === "20 percent" === "20 per cent" === "twenty percent"),
  //     spoken/formatted numbers ("1,000" === "1000" === "one thousand"), 4-digit years ("2021a" === "2021"),
  //     and bracketed citations ("[1, 2]" === "[1], [2]" === "[1–2]")
  const outSemantics = extractCanonicalNumericSemantics(trimmedOut);
  const droppedMetrics: string[] = [];

  // Check percentages in original (both "20%" and "20 percent" / "20 per cent")
  const origPctRe =
    /(?:^|[^\w.])((?:\d{1,3}(?:[.,]\d{3})+|\d+)(?:[.,]\d+)?)\s*(%|[-–]?\s*per\s*cent(?:age)?|[-–]?\s*phần\s+trăm)(?=$|[^\w])/gi;
  let pm: RegExpExecArray | null;
  while ((pm = origPctRe.exec(originalText)) !== null) {
    const normNum = normalizeDecimalDigits(pm[1]);
    const displayTok = `${pm[1]}${pm[2].trim() === '%' ? '%' : ` ${pm[2].trim()}`}`;
    // Accept either canonical "X%" ("20%", "20 percent", "twenty percent") OR exact numeric value when context keeps "percentage/rate/share"
    const hasPctForm = outSemantics.has(`${normNum}%`);
    const hasNumWithPctContext =
      outSemantics.has(normNum) &&
      /\b(?:per\s*cent(?:age)?|phần\s+trăm|rate|share|proportion|discount|margin|variance)\b|%/i.test(
        trimmedOut
      );
    if (!hasPctForm && !hasNumWithPctContext) {
      droppedMetrics.push(displayTok);
    }
  }

  // Check 4-digit years (accept base 4-digit year even if letter suffix 2021a -> 2021 changes)
  const origYearRe = /\b((?:19|20)\d{2})[a-z]?\b/g;
  while ((pm = origYearRe.exec(originalText)) !== null) {
    const baseYear = pm[1];
    if (!outSemantics.has(baseYear) && !trimmedOut.includes(baseYear)) {
      droppedMetrics.push(pm[0]);
    }
  }

  // Check bracketed reference numbers like [12] or [1, 2]
  const origBracketRe = /\[(\d+(?:[,\s–-]+\d+)*)\]/g;
  while ((pm = origBracketRe.exec(originalText)) !== null) {
    const fullBr = pm[0];
    const innerNums = pm[1].split(/[,\s–-]+/).filter((n) => /^\d+$/.test(n));
    const allPresent =
      outSemantics.has(`[${pm[1].replace(/\s+/g, '')}]`) ||
      (innerNums.length > 0 && innerNums.every((n) => outSemantics.has(`[${n}]`)));
    if (!allPresent && !trimmedOut.includes(fullBr)) {
      droppedMetrics.push(fullBr);
    }
  }

  if (droppedMetrics.length > 0) {
    const uniqueDropped = Array.from(new Set(droppedMetrics)).slice(0, 4);
    reasons.push(
      `Số liệu, năm trích dẫn hoặc ký hiệu bị mất/thay đổi so với bản gốc: ${uniqueDropped.join(', ')}.`
    );
    suspectTokens.push(...uniqueDropped);
  }

  // 6b. In-text parenthetical citations: supports multi-citations "(Kinicki & Soignet, 2021; Robbins & Coulter, 2016)",
  //     prefixes "(e.g., Smith, 2023)", "&" <-> "and", narrative conversion "Kinicki and Soignet (2021)",
  //     and diacritic folding ("Ładysz" <-> "Ladysz", "Müller" <-> "Muller", "Nguyễn" <-> "Nguyen")
  const foldedOut = foldDiacriticsForMatch(trimmedOut);
  const parenGroupRe = /\(([^()]{4,180})\)/g;
  let grpMatch: RegExpExecArray | null;
  while ((grpMatch = parenGroupRe.exec(originalText)) !== null) {
    const clauses = grpMatch[1].split(';').map((c) => c.trim()).filter(Boolean);
    for (const clause of clauses) {
      const strippedClause = clause
        .replace(/^(?:e\.g\.|i\.e\.|see(?:\s+also)?|cf\.|cited\s+in|as\s+cited\s+in)\s*,?\s*/i, '')
        .trim();
      const singleCiteMatch = strippedClause.match(
        /^([\p{Lu}][\p{L}'’`\-]+(?:\s+(?:&|and|và|et\s+al\.?|\p{Lu}[\p{L}'’`\-]+))*)\s*,\s*((?:19|20)\d{2})[a-z]?(?:\s*,\s*pp?\.\s*\d+(?:[–-]\d+)?)?$/u
      );
      if (!singleCiteMatch) continue;
      const authorBlock = singleCiteMatch[1].trim();
      const baseYear = singleCiteMatch[2];
      const leadSurnameMatch = authorBlock.match(/^([\p{Lu}][\p{L}'’`\-]+)/u);
      const leadSurname = leadSurnameMatch ? leadSurnameMatch[1] : '';
      if (!leadSurname || leadSurname.length < 2) continue;

      const foldedSurname = foldDiacriticsForMatch(leadSurname).replace(/['’`]/g, '');
      const foldedOutNoApos = foldedOut.replace(/['’`]/g, '');
      const hasAuthor =
        trimmedOut.includes(leadSurname) || foldedOutNoApos.includes(foldedSurname);
      const hasYear = outSemantics.has(baseYear) || trimmedOut.includes(baseYear);
      if (!hasAuthor || !hasYear) {
        reasons.push(
          `Trích dẫn học thuật bị sai lệch hoặc biến mất: "(${strippedClause})".`
        );
        suspectTokens.push(leadSurname);
      }
    }
  }

  // 6c. User-configured protected terms (tolerant to hyphen/space, straight/curly apostrophe, and UK/US spelling)
  const normOrigForTerms = normalizeProtectedTermForMatch(originalText);
  const normOutForTerms = normalizeProtectedTermForMatch(trimmedOut);
  for (const rawTerm of protectedTerms) {
    const term = rawTerm.trim();
    if (term.length < 2) continue;
    const normTerm = normalizeProtectedTermForMatch(term);
    if (!normTerm) continue;
    if (normOrigForTerms.includes(normTerm) && !normOutForTerms.includes(normTerm)) {
      reasons.push(`Thuật ngữ cần giữ nguyên đã bị đổi/mất: "${term}".`);
      suspectTokens.push(term);
    }
  }

  return {
    hasGlitch: reasons.length > 0,
    reasons: Array.from(new Set(reasons)),
    suspectTokens: Array.from(new Set(suspectTokens)),
  };
}

/**
 * Simple word-level LCS diff for inspecting original vs HIX Bypass output.
 */
export function computeWordDiff(oldText: string, newText: string): DiffPart[] {
  const a = oldText.trim().split(/\s+/).filter(Boolean);
  const b = newText.trim().split(/\s+/).filter(Boolean);
  const m = a.length;
  const n = b.length;

  // Fallback for very long spans to keep UI instant
  if (m * n > 90000) {
    return [
      { type: 'removed', value: oldText },
      { type: 'added', value: newText },
    ];
  }

  const dp: number[][] = Array.from({ length: m + 1 }, () =>
    new Array<number>(n + 1).fill(0)
  );
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      if (a[i] === b[j]) {
        dp[i][j] = dp[i + 1][j + 1] + 1;
      } else {
        dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
  }

  const parts: DiffPart[] = [];
  let i = 0;
  let j = 0;
  const pushPart = (type: DiffPart['type'], word: string) => {
    const prev = parts[parts.length - 1];
    if (prev && prev.type === type) {
      prev.value = `${prev.value} ${word}`;
    } else {
      parts.push({ type, value: word });
    }
  };

  while (i < m && j < n) {
    if (a[i] === b[j]) {
      pushPart('equal', a[i]);
      i += 1;
      j += 1;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      pushPart('removed', a[i]);
      i += 1;
    } else {
      pushPart('added', b[j]);
      j += 1;
    }
  }
  while (i < m) {
    pushPart('removed', a[i]);
    i += 1;
  }
  while (j < n) {
    pushPart('added', b[j]);
    j += 1;
  }

  return parts;
}
