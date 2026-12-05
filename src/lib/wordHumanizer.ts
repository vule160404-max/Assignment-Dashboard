import JSZip from 'jszip';

export type ParagraphSkipReason =
  | 'table'
  | 'formula'
  | 'toc_or_textbox'
  | 'footnote_or_field'
  | 'inline_drawing';

export interface ProtectedXmlFlags {
  inSdt?: boolean;
  inTextbox?: boolean;
  inTable?: boolean;
  hasFootnoteOrEndnote?: boolean;
  hasDrawing?: boolean;
  hasDynamicField?: boolean;
}

export interface WordParagraph {
  index: number;
  text: string;
  isHeading: boolean;
  isEmpty: boolean;
  skipReason?: ParagraphSkipReason;
  protectedFlags?: ProtectedXmlFlags;
}

export interface ParsedWordDocument {
  fileName: string;
  rawBuffer: ArrayBuffer;
  paragraphs: WordParagraph[];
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
}

export interface GlitchCheckResult {
  hasGlitch: boolean;
  reasons: string[];
  suspectTokens: string[];
}

export interface DiffPart {
  type: 'equal' | 'removed' | 'added';
  value: string;
}

const WORD_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const MATH_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/math';
export const MAX_DOCX_XML_UNCOMPRESSED_BYTES = 15 * 1024 * 1024; // 15 MB anti-Zip-Bomb ceiling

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
      const cells =
        el.getElementsByTagNameNS(WORD_NS, 'tc').length ||
        el.getElementsByTagName('w:tc').length;
      return Math.max(1, cells);
    }
    curr = curr.parentNode;
  }
  return 0;
}

function hasAncestorLocalName(pNode: Element, targetNames: Set<string>): boolean {
  let curr: Node | null = pNode.parentNode;
  while (curr && curr.nodeType === 1) {
    const el = curr as Element;
    const local = el.localName || el.nodeName.replace(/^.*:/, '');
    if (targetNames.has(local)) {
      return true;
    }
    if (local === 'body') break;
    curr = curr.parentNode;
  }
  return false;
}

function hasDescendantWordElement(pNode: Element, localNames: string[]): boolean {
  for (const name of localNames) {
    if (
      pNode.getElementsByTagNameNS(WORD_NS, name).length > 0 ||
      pNode.getElementsByTagName(`w:${name}`).length > 0
    ) {
      return true;
    }
  }
  return false;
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
  /\b(U\.S|U\.K|U\.N|E\.U|Ph\.D|M\.A|B\.A|M\.Sc|B\.Sc)\./g,
  /\b[A-Z]\./g,
];

export function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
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

  // SEC-11: Pre-check uncompressed byte size of word/document.xml before UTF-16 string decode to block Zip Bombs
  const internalZipMeta = (
    docEntry as unknown as { _data?: { uncompressedSize?: number } }
  )._data;
  if (
    internalZipMeta &&
    typeof internalZipMeta.uncompressedSize === 'number' &&
    internalZipMeta.uncompressedSize > MAX_DOCX_XML_UNCOMPRESSED_BYTES
  ) {
    throw new Error(
      'Tệp .docx có dữ liệu XML giải nén vượt quá giới hạn an toàn 15 MB (chặn nguy cơ Zip Bomb).'
    );
  }

  const xmlBytes = await docEntry.async('uint8array');
  if (xmlBytes.byteLength > MAX_DOCX_XML_UNCOMPRESSED_BYTES) {
    throw new Error(
      'Tệp .docx có dữ liệu XML giải nén vượt quá giới hạn an toàn 15 MB (chặn nguy cơ Zip Bomb).'
    );
  }

  const xmlText = new TextDecoder('utf-8').decode(xmlBytes);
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

  const sdtAncestors = new Set(['sdt', 'sdtContent']);
  const txbxAncestors = new Set(['txbxContent']);

  const pNodes = Array.from(xmlDoc.getElementsByTagNameNS(WORD_NS, 'p'));
  const paragraphs: WordParagraph[] = pNodes.map((pNode, index) => {
    const pStyleNode = pNode.getElementsByTagNameNS(WORD_NS, 'pStyle')[0];
    const styleVal = (
      pStyleNode?.getAttribute('w:val') ||
      pStyleNode?.getAttribute('val') ||
      ''
    ).toLowerCase();

    const tNodes = Array.from(pNode.getElementsByTagNameNS(WORD_NS, 't'));
    const rawText = tNodes.map((t) => t.textContent || '').join('');
    const normalized = rawText.replace(/\u00A0/g, ' ').replace(/\s+/g, ' ').trim();

    const looksLikeHeadingStyle =
      styleVal.includes('heading') ||
      styleVal.includes('title') ||
      styleVal.includes('subtitle');
    const looksLikeShortTitle =
      normalized.length > 0 &&
      normalized.length <= 95 &&
      !normalized.endsWith('.') &&
      !normalized.endsWith('."') &&
      !normalized.endsWith('.)') &&
      !normalized.endsWith('.”') &&
      countWords(normalized) <= 14;

    const inSdt = hasAncestorLocalName(pNode, sdtAncestors);
    const inTextbox = hasAncestorLocalName(pNode, txbxAncestors);
    const tableCellCount = getAncestorTableCellCount(pNode);
    const inTable = tableCellCount >= 1;
    const hasOmmlMath = paragraphContainsWordMath(pNode);
    const hasFootnoteOrEndnote = hasDescendantWordElement(pNode, [
      'footnoteReference',
      'endnoteReference',
    ]);
    const hasDrawing = hasDescendantWordElement(pNode, ['drawing', 'pict']);
    const hasDynamicField = hasDescendantWordElement(pNode, [
      'fldChar',
      'fldSimple',
    ]);
    const textSkipReason = detectTableOrFormulaInText(normalized);

    const skipReason: WordParagraph['skipReason'] =
      inSdt || inTextbox
        ? 'toc_or_textbox'
        : inTable
        ? 'table'
        : hasOmmlMath
        ? 'formula'
        : hasFootnoteOrEndnote || hasDynamicField
        ? 'footnote_or_field'
        : hasDrawing
        ? 'inline_drawing'
        : textSkipReason || undefined;

    const hasAnyProtectedFlag =
      inSdt ||
      inTextbox ||
      inTable ||
      hasFootnoteOrEndnote ||
      hasDrawing ||
      hasDynamicField;

    return {
      index,
      text: normalized,
      isHeading:
        Boolean(normalized) &&
        !inSdt &&
        !inTextbox &&
        (looksLikeHeadingStyle || looksLikeShortTitle),
      isEmpty: normalized.length === 0,
      ...(skipReason ? { skipReason } : {}),
      ...(hasAnyProtectedFlag
        ? {
            protectedFlags: {
              ...(inSdt ? { inSdt: true } : {}),
              ...(inTextbox ? { inTextbox: true } : {}),
              ...(inTable ? { inTable: true } : {}),
              ...(hasFootnoteOrEndnote ? { hasFootnoteOrEndnote: true } : {}),
              ...(hasDrawing ? { hasDrawing: true } : {}),
              ...(hasDynamicField ? { hasDynamicField: true } : {}),
            },
          }
        : {}),
    };
  });

  return {
    fileName: file.name,
    rawBuffer,
    paragraphs,
  };
}

function escapeXml(str: string): string {
  return str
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
    return {
      index,
      text: line,
      isHeading:
        line.length <= 95 &&
        !line.endsWith('.') &&
        !line.endsWith('."') &&
        !line.endsWith('.)') &&
        countWords(line) <= 14,
      isEmpty: false,
      ...(skipReason ? { skipReason } : {}),
    };
  });

  const safeTitle = title.trim().replace(/[^a-zA-Z0-9_-]+/g, '_') || 'assignment';
  return {
    fileName: safeTitle.endsWith('.docx') ? safeTitle : `${safeTitle}.docx`,
    rawBuffer,
    paragraphs,
  };
}

function selectMajorityBodyRunRPr(
  pNode: Element,
  serializer: XMLSerializer
): Node | null {
  const runs = Array.from(pNode.getElementsByTagNameNS(WORD_NS, 'r'));
  if (runs.length === 0) return null;

  const styleStats = new Map<
    string,
    { charCount: number; rPrTemplate: Element | null }
  >();

  for (const run of runs) {
    if (
      hasDescendantWordElement(run, [
        'footnoteReference',
        'endnoteReference',
        'drawing',
        'pict',
        'fldChar',
        'instrText',
        'commentReference',
      ])
    ) {
      continue;
    }

    const rPr = run.getElementsByTagNameNS(WORD_NS, 'rPr')[0] || null;
    if (rPr) {
      const rStyle = rPr.getElementsByTagNameNS(WORD_NS, 'rStyle')[0];
      const rStyleVal = (
        rStyle?.getAttribute('w:val') ||
        rStyle?.getAttribute('val') ||
        ''
      ).toLowerCase();
      const vertAlign = rPr.getElementsByTagNameNS(WORD_NS, 'vertAlign')[0];
      const vertVal = (
        vertAlign?.getAttribute('w:val') ||
        vertAlign?.getAttribute('val') ||
        ''
      ).toLowerCase();
      if (rStyleVal.includes('footnote') || rStyleVal.includes('endnote') || vertVal === 'superscript') {
        continue;
      }
    }

    const tNodes = Array.from(run.getElementsByTagNameNS(WORD_NS, 't'));
    const charLen = tNodes.reduce((s, t) => s + (t.textContent || '').length, 0);
    if (charLen <= 0) continue;

    const key = rPr ? serializer.serializeToString(rPr) : '__DEFAULT_BODY_RUN__';
    const existing = styleStats.get(key);
    if (existing) {
      existing.charCount += charLen;
    } else {
      styleStats.set(key, { charCount: charLen, rPrTemplate: rPr });
    }
  }

  let bestEntry: { charCount: number; rPrTemplate: Element | null } | null = null;
  for (const entry of styleStats.values()) {
    if (!bestEntry || entry.charCount > bestEntry.charCount) {
      bestEntry = entry;
    }
  }

  if (bestEntry) {
    return bestEntry.rPrTemplate ? bestEntry.rPrTemplate.cloneNode(true) : null;
  }

  const fallbackRPr = runs[0]?.getElementsByTagNameNS(WORD_NS, 'rPr')[0] || null;
  return fallbackRPr ? fallbackRPr.cloneNode(true) : null;
}

function removeCommentAnnotationsFromDocumentXml(xmlDoc: Document): void {
  const commentLocalNames = [
    'commentRangeStart',
    'commentRangeEnd',
    'commentReference',
  ];
  for (const localName of commentLocalNames) {
    const nodes = [
      ...Array.from(xmlDoc.getElementsByTagNameNS(WORD_NS, localName)),
      ...Array.from(xmlDoc.getElementsByTagName(`w:${localName}`)),
    ];
    for (const node of nodes) {
      const parent = node.parentNode;
      if (!parent) continue;
      parent.removeChild(node);
      if (
        parent.nodeType === 1 &&
        ((parent as Element).localName === 'r' ||
          (parent as Element).nodeName === 'w:r')
      ) {
        const remainingChildren = Array.from(parent.childNodes).filter(
          (c) =>
            c.nodeType === 1 &&
            (c as Element).localName !== 'rPr' &&
            (c as Element).nodeName !== 'w:rPr'
        );
        if (remainingChildren.length === 0 && parent.parentNode) {
          parent.parentNode.removeChild(parent);
        }
      }
    }
  }
}

async function scrubDocxIdentityAndComments(zip: JSZip): Promise<void> {
  // 1. Delete comments & people author tracking files
  const sensitiveParts = [
    'word/comments.xml',
    'word/commentsExtended.xml',
    'word/commentsIds.xml',
    'word/commentsExtensible.xml',
    'word/people.xml',
  ];
  for (const part of sensitiveParts) {
    zip.remove(part);
  }

  // 2. Clean word/_rels/document.xml.rels references to comments & people
  const docRelsEntry = zip.file('word/_rels/document.xml.rels');
  if (docRelsEntry) {
    const relsXml = await docRelsEntry.async('string');
    const cleanedRels = relsXml.replace(
      /<Relationship\b[^>]*(?:Target="[^"]*(?:comments|people)[^"]*"|Type="[^"]*(?:comments|people)[^"]*")[^>]*\/>/gi,
      ''
    );
    zip.file('word/_rels/document.xml.rels', cleanedRels);
  }

  // 3. Overwrite docProps/core.xml with anonymized "Microsoft Office User"
  const nowIso = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
  let createdIso = nowIso;
  let preservedTitle = '';
  const coreEntry = zip.file('docProps/core.xml');
  if (coreEntry) {
    const rawCore = await coreEntry.async('string');
    const createdMatch = rawCore.match(
      /<dcterms:created[^>]*>([^<]+)<\/dcterms:created>/i
    );
    if (createdMatch?.[1]) {
      createdIso = createdMatch[1].trim();
    }
    const titleMatch = rawCore.match(/<dc:title[^>]*>([\s\S]*?)<\/dc:title>/i);
    if (titleMatch?.[1]) {
      preservedTitle = titleMatch[1].trim();
    }
  }

  const cleanCoreXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:dcmitype="http://purl.org/dc/dcmitype/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
  <dc:title>${preservedTitle}</dc:title>
  <dc:subject></dc:subject>
  <dc:creator>Microsoft Office User</dc:creator>
  <cp:keywords></cp:keywords>
  <dc:description></dc:description>
  <cp:lastModifiedBy>Microsoft Office User</cp:lastModifiedBy>
  <cp:revision>2</cp:revision>
  <dcterms:created xsi:type="dcterms:W3CDTF">${escapeXml(createdIso)}</dcterms:created>
  <dcterms:modified xsi:type="dcterms:W3CDTF">${escapeXml(nowIso)}</dcterms:modified>
</cp:coreProperties>`;
  zip.file('docProps/core.xml', cleanCoreXml);

  // Ensure [Content_Types].xml removes deleted comment/people overrides and declares core.xml
  const contentTypesEntry = zip.file('[Content_Types].xml');
  if (contentTypesEntry) {
    let ctXml = await contentTypesEntry.async('string');
    ctXml = ctXml.replace(
      /<Override\b[^>]*PartName="\/word\/(?:comments|people)[^"]*"[^>]*\/>/gi,
      ''
    );
    if (!/PartName="\/docProps\/core\.xml"/i.test(ctXml)) {
      ctXml = ctXml.replace(
        /<\/Types>/i,
        '  <Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>\n</Types>'
      );
    }
    zip.file('[Content_Types].xml', ctXml);
  }

  // Ensure _rels/.rels links docProps/core.xml so Word reads the anonymized author
  const rootRelsEntry = zip.file('_rels/.rels');
  if (rootRelsEntry) {
    let rootRels = await rootRelsEntry.async('string');
    if (!/metadata\/core-properties/i.test(rootRels)) {
      rootRels = rootRels.replace(
        /<\/Relationships>/i,
        '  <Relationship Id="rIdCorePropsClean" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>\n</Relationships>'
      );
      zip.file('_rels/.rels', rootRels);
    }
  }

  // 4. Scrub personal Company / Manager / HyperlinkBase from docProps/app.xml
  const appEntry = zip.file('docProps/app.xml');
  if (appEntry) {
    let appXml = await appEntry.async('string');
    appXml = appXml
      .replace(/<Company\b[^>]*>[\s\S]*?<\/Company>/gi, '<Company></Company>')
      .replace(/<Manager\b[^>]*>[\s\S]*?<\/Manager>/gi, '<Manager></Manager>')
      .replace(
        /<HyperlinkBase\b[^>]*>[\s\S]*?<\/HyperlinkBase>/gi,
        '<HyperlinkBase></HyperlinkBase>'
      );
    zip.file('docProps/app.xml', appXml);
  }
}

/**
 * Patch modified paragraphs directly back into the original .docx word/document.xml
 * preserving paragraph styles (<w:pPr>), Majority Body Run Style (<w:rPr>),
 * leading bookmarks/drawings, and scrubbing author metadata (SEC-07).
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

  const xmlBytes = await docEntry.async('uint8array');
  if (xmlBytes.byteLength > MAX_DOCX_XML_UNCOMPRESSED_BYTES) {
    throw new Error(
      'Tệp .docx vượt quá giới hạn an toàn XML 15 MB khi xuất file.'
    );
  }
  const xmlText = new TextDecoder('utf-8').decode(xmlBytes);
  const parser = new DOMParser();
  const xmlDoc = parser.parseFromString(xmlText, 'application/xml');
  const serializer = new XMLSerializer();

  // SEC-07: Remove any comment markers inside document.xml before serializing
  removeCommentAnnotationsFromDocumentXml(xmlDoc);

  const pNodes = Array.from(xmlDoc.getElementsByTagNameNS(WORD_NS, 'p'));

  for (const [idxStr, nextText] of Object.entries(updatedParagraphs)) {
    const idx = Number(idxStr);
    const pNode = pNodes[idx];
    if (!pNode) continue;

    // F3.4: Select Majority Body Run Style instead of firstRun's rPr
    const majorityRPr = selectMajorityBodyRunRPr(pNode, serializer);

    // Preserve <w:pPr>, leading/trailing bookmarks, and anchored <w:drawing>/<w:pict>/<w:footnoteReference>
    const leadingPreservedNodes: Node[] = [];
    const trailingPreservedNodes: Node[] = [];
    let seenTextBearingNode = false;

    const existingChildren = Array.from(pNode.childNodes);
    for (const child of existingChildren) {
      if (child.nodeType !== 1) {
        pNode.removeChild(child);
        continue;
      }
      const el = child as Element;
      const local = el.localName || el.nodeName.replace(/^.*:/, '');

      if (local === 'pPr') {
        continue;
      }

      if (local === 'bookmarkStart' || local === 'bookmarkEnd') {
        if (!seenTextBearingNode) {
          leadingPreservedNodes.push(el.cloneNode(true));
        } else {
          trailingPreservedNodes.push(el.cloneNode(true));
        }
        pNode.removeChild(child);
        continue;
      }

      if (local === 'drawing' || local === 'pict') {
        if (!seenTextBearingNode) {
          leadingPreservedNodes.push(el.cloneNode(true));
        } else {
          trailingPreservedNodes.push(el.cloneNode(true));
        }
        pNode.removeChild(child);
        continue;
      }

      if (
        local === 'r' &&
        hasDescendantWordElement(el, [
          'drawing',
          'pict',
          'footnoteReference',
          'endnoteReference',
        ])
      ) {
        const clonedSpecialRun = el.cloneNode(true) as Element;
        for (const tNode of Array.from(
          clonedSpecialRun.getElementsByTagNameNS(WORD_NS, 't')
        )) {
          tNode.parentNode?.removeChild(tNode);
        }
        if (!seenTextBearingNode) {
          leadingPreservedNodes.push(clonedSpecialRun);
        } else {
          trailingPreservedNodes.push(clonedSpecialRun);
        }
        pNode.removeChild(child);
        continue;
      }

      seenTextBearingNode = true;
      pNode.removeChild(child);
    }

    for (const node of leadingPreservedNodes) {
      pNode.appendChild(node);
    }

    const newRun = xmlDoc.createElementNS(WORD_NS, 'w:r');
    if (majorityRPr) {
      newRun.appendChild(majorityRPr);
    }
    const newT = xmlDoc.createElementNS(WORD_NS, 'w:t');
    newT.setAttribute('xml:space', 'preserve');
    newT.textContent = nextText;
    newRun.appendChild(newT);
    pNode.appendChild(newRun);

    for (const node of trailingPreservedNodes) {
      pNode.appendChild(node);
    }
  }

  const updatedXml = serializer.serializeToString(xmlDoc);
  zip.file('word/document.xml', updatedXml);

  // SEC-07: Anonymize docProps/core.xml, clean docProps/app.xml, and delete comments/people XML
  await scrubDocxIdentityAndComments(zip);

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

export const MIN_HIX_CHUNK_WORDS = 50;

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
 * Group complete terminal-period sentences into chunks between `minWordsPerChunk` (50) and `maxWordsPerChunk`.
 * NEVER splits a sentence mid-way, NEVER includes sentences without a terminal period `.`,
 * and rebalances trailing sentences so HIX Bypass's 50-word minimum requirement is respected.
 */
export function buildSentenceBoundaryChunks(
  paragraphs: WordParagraph[],
  maxWordsPerChunk: number,
  minWordsPerChunk: number = MIN_HIX_CHUNK_WORDS,
  excludedParagraphIndices?: Set<number>
): HumanizeChunk[] {
  const effectiveMax = Math.max(minWordsPerChunk, maxWordsPerChunk);
  const chunks: HumanizeChunk[] = [];
  let globalOrder = 0;

  for (const para of paragraphs) {
    if (para.isEmpty || para.isHeading || para.skipReason) continue;
    if (excludedParagraphIndices && excludedParagraphIndices.has(para.index)) continue;

    const sentences = splitParagraphIntoTerminalPeriodSentences(para.text).filter(
      (s) => s.endsWithPeriod && countWords(s.text) >= 3
    );
    if (sentences.length === 0) continue;

    const rawGroups: SentenceSpan[][] = [];
    let currentGroup: SentenceSpan[] = [];
    let currentWords = 0;

    const flushCurrent = () => {
      if (currentGroup.length === 0) return;
      rawGroups.push(currentGroup);
      currentGroup = [];
      currentWords = 0;
    };

    for (const sent of sentences) {
      const w = countWords(sent.text);
      if (currentGroup.length > 0 && currentWords + w > effectiveMax) {
        flushCurrent();
      }
      currentGroup.push(sent);
      currentWords += w;
      if (w >= effectiveMax) {
        flushCurrent();
      }
    }
    flushCurrent();

    const groupWordCount = (grp: SentenceSpan[]): number =>
      grp.reduce((sum, s) => sum + countWords(s.text), 0);

    // Rebalance trailing chunk if it fell below 50 words by shifting whole sentences from previous chunk
    if (rawGroups.length >= 2) {
      const lastIdx = rawGroups.length - 1;
      const lastGrp = rawGroups[lastIdx];
      const prevGrp = rawGroups[lastIdx - 1];

      while (
        groupWordCount(lastGrp) < minWordsPerChunk &&
        prevGrp.length >= 2
      ) {
        const candidate = prevGrp[prevGrp.length - 1];
        const candidateWords = countWords(candidate.text);
        const nextPrevWords = groupWordCount(prevGrp) - candidateWords;
        const nextLastWords = groupWordCount(lastGrp) + candidateWords;
        if (nextPrevWords >= minWordsPerChunk && nextLastWords <= effectiveMax) {
          prevGrp.pop();
          lastGrp.unshift(candidate);
        } else {
          break;
        }
      }

      // If tail is still < 50 words, merge with previous chunk if combined size fits within limit
      if (
        groupWordCount(lastGrp) < minWordsPerChunk &&
        groupWordCount(prevGrp) + groupWordCount(lastGrp) <= Math.max(effectiveMax, 125)
      ) {
        prevGrp.push(...lastGrp);
        rawGroups.pop();
      }
    }

    for (const grp of rawGroups) {
      if (grp.length === 0) continue;
      const first = grp[0];
      const last = grp[grp.length - 1];
      const joined = para.text.slice(first.startOffset, last.endOffset).trim();
      const wc = countWords(joined);

      // Strictly respect HIX Bypass minimum 50-word requirement
      if (wc < minWordsPerChunk) {
        continue;
      }

      globalOrder += 1;
      chunks.push({
        id: `chk_${para.index}_${globalOrder}`,
        paragraphIndex: para.index,
        chunkOrder: globalOrder,
        text: joined,
        wordCount: wc,
        startOffset: first.startOffset,
        endOffset: last.endOffset,
      });
    }
  }

  return chunks;
}

// Common valid English words containing digits or long consonant sequences to whitelist
const ALPHANUM_WHITELIST = /^(covid-?19|co2|h2o|b2b|b2c|c2c|web3|5g|4g|4k|3d|2d|q[1-4]|iso\d+|m\d+|p\d+|\d+(st|nd|rd|th))$/i;

const UI_LEAK_PATTERNS = [
  'hix bypass',
  'humanize more',
  'words remaining',
  'upgrade your plan',
  'paste your text here',
  'detect ai',
  'try for free',
];

function normalizeNumericValue(raw: string): string {
  // Normalize decimal comma vs dot (e.g. "77,2%" and "77.2%" -> "77.2%") and strip thousand separators
  return raw
    .trim()
    .replace(/(\d),(\d{1,2})(?!\d)/g, '$1.$2')
    .replace(/,/g, '')
    .replace(/\s+/g, '');
}

/**
 * Careful corrupted-output, gibberish & citation/number guard for HIX Bypass responses.
 * Designed to avoid false positives on intentional humanizer grammar tweaks,
 * while catching actual garbled character strings, encoding glitches, stuck loops,
 * accidental UI text leakage, abrupt truncation, and dropped citations/statistics/protected terms.
 */
export function detectHixGlitch(
  originalText: string,
  outputText: string,
  protectedTerms: string[] = []
): GlitchCheckResult {
  const reasons: string[] = [];
  const suspectTokens: string[] = [];
  const trimmedOut = outputText.trim();
  const origWords = countWords(originalText);
  const outWords = countWords(trimmedOut);

  if (!trimmedOut) {
    return {
      hasGlitch: true,
      reasons: ['HIX Bypass trả về đoạn văn bản trống.'],
      suspectTokens: [],
    };
  }

  // 1. Check severe truncation or missing terminal period
  if (origWords >= 12 && outWords < Math.max(4, Math.floor(origWords * 0.35))) {
    reasons.push(
      `Văn bản trả về bị cụt bất thường (${outWords} từ so với ${origWords} từ gốc).`
    );
  } else if (origWords >= 8 && outWords > origWords * 2.4) {
    reasons.push(
      `Văn bản trả về bị phình lặp bất thường (${outWords} từ so với ${origWords} từ gốc).`
    );
  }

  const origEndedWithPeriod = /\.(?:["'”’)\]]*)$/.test(originalText.trim());
  const outEndedProperly = /[.!?](?:["'”’)\]]*)$/.test(trimmedOut);
  if (origEndedWithPeriod && !outEndedProperly) {
    reasons.push('Đoạn văn mới bị mất dấu kết thúc câu (.) ở cuối đoạn.');
  }

  // 2. Mojibake / Unicode replacement / HTML tags / stray symbol garbage
  if (/[\uFFFD\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(trimmedOut) || /Ã©|Ã¨|â€™|â€œ|â€/.test(trimmedOut)) {
    reasons.push('Phát hiện lỗi mã hóa ký tự (mojibake / ký tự không hợp lệ).');
  }

  const strayHtmlOrSymbols = trimmedOut.match(/<\/?[a-z]+[^>]*>|[@#$%^*~`|\\]{2,}/gi);
  if (strayHtmlOrSymbols && strayHtmlOrSymbols.length > 0) {
    reasons.push(`Phát hiện chuỗi ký tự đặc biệt bất thường: "${strayHtmlOrSymbols[0]}".`);
    suspectTokens.push(...strayHtmlOrSymbols.slice(0, 3));
  }

  // 3. Accidental HIX Bypass UI text leakage
  const lowerOut = trimmedOut.toLowerCase();
  const leakedUi = UI_LEAK_PATTERNS.find((pat) => lowerOut.includes(pat));
  if (leakedUi && !originalText.toLowerCase().includes(leakedUi)) {
    reasons.push(`Đoạn trả về lẫn chữ giao diện web ("${leakedUi}").`);
    suspectTokens.push(leakedUi);
  }

  // 4. Token-level scan: impossible alphanumeric mashups, triple-letter spam, or unpronounceable consonant smash
  const rawTokens = trimmedOut.split(/\s+/);
  for (const rawTok of rawTokens) {
    const cleanTok = rawTok.replace(/^[("'“‘[\]]+|[.,;:!?)"'”’\]\-]+$/g, '');
    if (!cleanTok || cleanTok.length < 3) continue;
    if (/^https?:\/\//i.test(cleanTok)) continue;

    // Mixed letters + numbers inside a regular prose word (e.g. "resea4ch", "examp1e")
    if (
      /[a-z]/i.test(cleanTok) &&
      /\d/.test(cleanTok) &&
      !ALPHANUM_WHITELIST.test(cleanTok) &&
      !/^\d+(?:[a-z]{1,2})?$/i.test(cleanTok) &&
      !/^[A-Z0-9-]+$/.test(cleanTok) // allow uppercase codes like ISO-9001 or IDs
    ) {
      reasons.push(`Từ bị dính chữ và số bất thường: "${cleanTok}".`);
      suspectTokens.push(cleanTok);
    }

    // 3+ identical consecutive letters inside a normal word (e.g. "thhhhe", "soooo")
    if (/([a-zA-Z])\1\1/.test(cleanTok) && !/^(xii+|viii+|iii+)$/i.test(cleanTok)) {
      reasons.push(`Từ có ký tự lặp lỗi: "${cleanTok}".`);
      suspectTokens.push(cleanTok);
    }

    // 6+ consecutive consonants inside a lowercase word (keyboard smash / corrupted generation)
    if (
      cleanTok === cleanTok.toLowerCase() &&
      /[bcdfghjklmnpqrstvwxz]{6,}/.test(cleanTok)
    ) {
      reasons.push(`Chuỗi phụ âm vô nghĩa nghi sinh lỗi: "${cleanTok}".`);
      suspectTokens.push(cleanTok);
    }
  }

  // 5. Stuck-loop word / phrase repetition (e.g. "the the", "in order to in order to")
  const immediateDupMatch = trimmedOut.match(
    /\b(the|and|is|are|was|were|to|of|in|on|for|with|that|this|a|an)\s+\1\b/i
  );
  if (immediateDupMatch) {
    reasons.push(`Phát hiện từ bị lặp kẹt liền kề: "${immediateDupMatch[0]}".`);
    suspectTokens.push(immediateDupMatch[0]);
  }

  const wordsLower = rawTokens.map((w) => w.toLowerCase().replace(/[.,;:!?]/g, ''));
  for (let i = 0; i <= wordsLower.length - 6; i++) {
    const trigramA = `${wordsLower[i]} ${wordsLower[i + 1]} ${wordsLower[i + 2]}`;
    const trigramB = `${wordsLower[i + 3]} ${wordsLower[i + 4]} ${wordsLower[i + 5]}`;
    if (trigramA === trigramB && trigramA.trim().length > 6) {
      reasons.push(`Phát hiện cụm từ bị lặp kẹt: "${trigramA}".`);
      suspectTokens.push(trigramA);
      break;
    }
  }

  // 6. Citation, Statistic/Number & Custom Protected Term Guard
  // 6a. Percentages, decimals, 4-digit years, and bracketed numbers (e.g. 77.2%, 2023, [12])
  const origMetricMatches = originalText.match(
    /(?:\d{1,3}(?:[.,]\d{3})+|\d+)(?:[.,]\d+)?%|\b(?:19|20)\d{2}[a-z]?\b|\[\d+(?:[,\s–-]+\d+)*\]/g
  );
  if (origMetricMatches && origMetricMatches.length > 0) {
    const outMetricMatches =
      trimmedOut.match(
        /(?:\d{1,3}(?:[.,]\d{3})+|\d+)(?:[.,]\d+)?%|\b(?:19|20)\d{2}[a-z]?\b|\[\d+(?:[,\s–-]+\d+)*\]/g
      ) || [];
    const normalizedOutSet = new Set(outMetricMatches.map(normalizeNumericValue));
    const droppedMetrics: string[] = [];

    for (const metric of origMetricMatches) {
      const norm = normalizeNumericValue(metric);
      if (!normalizedOutSet.has(norm) && !trimmedOut.includes(metric)) {
        droppedMetrics.push(metric);
      }
    }

    if (droppedMetrics.length > 0) {
      const uniqueDropped = Array.from(new Set(droppedMetrics)).slice(0, 4);
      reasons.push(
        `Số liệu, năm trích dẫn hoặc ký hiệu bị mất/thay đổi so với bản gốc: ${uniqueDropped.join(', ')}.`
      );
      suspectTokens.push(...uniqueDropped);
    }
  }

  // 6b. In-text parenthetical citations like (Smith, 2023) or (Nguyen & Tran, 2021)
  const parentheticalCitationRe = /\(([A-Z][A-Za-zÀ-ỹ'\-]+(?:\s+(?:&|and|et al\.?)\s+[A-Z][A-Za-zÀ-ỹ'\-]+)*,?\s*(?:19|20)\d{2}[a-z]?)\)/g;
  let citMatch: RegExpExecArray | null;
  while ((citMatch = parentheticalCitationRe.exec(originalText)) !== null) {
    const fullCit = citMatch[0];
    const leadAuthorMatch = citMatch[1].match(/^([A-Z][A-Za-zÀ-ỹ'\-]+)/);
    const yearMatch = citMatch[1].match(/(?:19|20)\d{2}[a-z]?/);
    const hasAuthor = leadAuthorMatch ? trimmedOut.includes(leadAuthorMatch[1]) : true;
    const hasYear = yearMatch ? trimmedOut.includes(yearMatch[0]) : true;
    if (!hasAuthor || !hasYear) {
      reasons.push(`Trích dẫn học thuật bị sai lệch hoặc biến mất: "${fullCit}".`);
      suspectTokens.push(leadAuthorMatch?.[1] || fullCit);
    }
  }

  // 6c. User-configured protected terms
  for (const rawTerm of protectedTerms) {
    const term = rawTerm.trim();
    if (term.length < 2) continue;
    if (
      originalText.toLowerCase().includes(term.toLowerCase()) &&
      !lowerOut.includes(term.toLowerCase())
    ) {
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
