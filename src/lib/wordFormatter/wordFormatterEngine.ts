import {repair} from './layoutRepair';
import { inspectTables } from './tableFit';
import JSZip from 'jszip';
import { countWords } from '../wordHumanizer';
import { WordFormatterConfig, WordAuditReport, FormattedWordOutput, DetectedOutlineItem, createDefaultFormatterConfig } from './typesAndPresets';
import { detectDocumentCategoryAndUni } from './vnUniversities';
import { XmlElement, XmlNode, el, txt, escXml, parseXml, serializeXml, findChild, findAll, getParagraphPlainText, hasLiveFieldCode } from './xmlAst';
import { ParsedReference, parseReferenceLines, formatAndSortReferences, exportReferencesToRis, exportReferencesToBibtex, buildWordSourcesCustomXml, buildZoteroBiblWrapperNodes } from './referenceFormatter';

const NS = { w: 'http://schemas.openxmlformats.org/wordprocessingml/2006/main', r: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships', m: 'http://schemas.openxmlformats.org/officeDocument/2006/math', wp: 'http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing', a: 'http://schemas.openxmlformats.org/drawingml/2006/main', pic: 'http://schemas.openxmlformats.org/drawingml/2006/picture' };
const COVER_KW_RE = /\b(TRƯỜNG ĐẠI HỌC|HỌC VIỆN|BỘ GIÁO DỤC|TIỂU LUẬN|KHÓA LUẬN|BÁO CÁO|LUẬN VĂN|ASSIGNMENT|SINH VIÊN|MÃ SINH VIÊN|MSSV|LỚP HÀNH CHÍNH|LỚP\s*:|GIẢNG VIÊN|STUDENT ID|HÀ NỘI|TP\.?\s*HCM|THÀNH PHỐ|THÁNG\s+\d+\s+NĂM|ĐỀ TÀI|MÔN HỌC|KHOA\s+\S)\b/i;
const FRONT_H1_RE = /^(?:LỜI CẢM ƠN|LỜI CAM ĐOAN|NHẬN XÉT|TÓM TẮT|ABSTRACT|ACKNOWLEDGEMENTS?|DECLARATION|DANH MỤC.*VIẾT TẮT|LIST OF ABBREVIATIONS)\b/i;
const BODY_H1_NAMED_RE = /^(?:LỜI MỞ ĐẦU|MỞ ĐẦU|ĐẶT VẤN ĐỀ|INTRODUCTION|KẾT LUẬN|CONCLUSION|TÀI LIỆU THAM KHẢO|DANH MỤC TÀI LIỆU THAM KHẢO|REFERENCES|BIBLIOGRAPHY|PHỤ LỤC|APPENDIX)\b/i;
const CHAPTER_H1_RE = /^(?:CHƯƠNG|CHAPTER|PHẦN|PART)\s+(?:[IVXLCDM]+|\d+)\b/i;
const TOP_NUM_H1_RE = /^(?:\d+|[IVXLCDM]+)\.\s+\S/;
const H2_RE = /^\d+\.\d+\.?\s+\S/;
const H3_RE = /^\d+\.\d+\.\d+(?:\.\d+)*\.?\s+\S/;
const DECIMAL_STAT_RE = /^\d+\.\d+\s+(?:%|phần trăm|percent|million|billion|triệu|tỷ|nghìn|thousand|người|students|cases|kg|km|cm|mm|m|g|usd|vnd|đồng)\b/i;
const REF_HEADING_RE = /^(?:(?:\d+|[IVXLCDM]+)\.\s+)?(?:TÀI LIỆU THAM KHẢO|DANH MỤC TÀI LIỆU THAM KHẢO|REFERENCES|BIBLIOGRAPHY)\b/i;
const STALE_TOC_RE = /^(?:MỤC LỤC|TABLE OF CONTENTS|DANH MỤC BẢNG(?:\s+BIỂU)?|LIST OF TABLES|DANH MỤC HÌNH(?:\s+ẢNH)?|LIST OF FIGURES)\s*$/i;
const DOTTED_TOC_RE = /(?:\.{2,}|…+)\s*(?:[ivxlcdm]+|\d+)\s*$/i;
const PIPE_ROW_RE = /^\|.+\|$/;
const PIPE_SEP_RE = /^\|[\s:-]+(?:\|[\s:-]+)+\|?$/;
const TABLE_CAP_RE = /^(?:Bảng|Table)\s+\d+(?:[.:]\d+)*\s*[:.\-–—]?\s*/i;
const FIG_CAP_RE = /^(?:Hình|Figure|Fig\.?)\s+\d+(?:[.:]\d+)*\s*[:.\-–—]?\s*/i;
// Avoid matching snake_case identifiers or URLs (e.g. user_id, COVID_19); only match LaTeX delimiters, \cmd, ^exp, or _{braced}
const LATEX_SEG_RE = /(\$\$[^$]+\$\$|\$[^$\n]{1,160}\$|\\frac\{[^}]+\}\{[^}]+\}|(?:^|[\s(=+\-*/])(?:[A-Za-z0-9)]\^(?:\{[^}]+\}|[A-Za-z0-9])|[A-Za-z)]_\{[^}]+\})|\\(?:alpha|beta|gamma|delta|Delta|Sigma|sum|leq|geq|neq|times|pm|approx)\b)/g;
const GREEK_MAP: Record<string, string> = { alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ε', zeta: 'ζ', eta: 'η', theta: 'θ', lambda: 'λ', mu: 'μ', nu: 'ν', xi: 'ξ', pi: 'π', rho: 'ρ', sigma: 'σ', tau: 'τ', phi: 'φ', chi: 'χ', psi: 'ψ', omega: 'ω', Gamma: 'Γ', Delta: 'Δ', Theta: 'Θ', Lambda: 'Λ', Sigma: 'Σ', Phi: 'Φ', Psi: 'Ψ', Omega: 'Ω', sum: '∑', prod: '∏', int: '∫', infty: '∞', partial: '∂', nabla: '∇', leq: '≤', geq: '≥', neq: '≠', times: '×', div: '÷', pm: '±', mp: '∓', approx: '≈', cdot: '·', equiv: '≡', propto: '∝', in: '∈', notin: '∉', subset: '⊂', subseteq: '⊆', cup: '∪', cap: '∩', forall: '∀', exists: '∃', to: '→', rightarrow: '→', leftarrow: '←', Rightarrow: '⇒', Leftrightarrow: '⇔' };
const PPR_ORDER = ['w:pStyle', 'w:keepNext', 'w:keepLines', 'w:pageBreakBefore', 'w:widowControl', 'w:tabs', 'w:shd', 'w:spacing', 'w:ind', 'w:jc', 'w:outlineLvl', 'w:sectPr'];

const cmToTwips = (cm: number) => Math.round(cm * 566.9291);
const isEl = (n: XmlNode): n is XmlElement => n.kind === 'el';
const isMediaPara = (p: XmlElement) => findAll(p, 'w:drawing').length > 0 || findAll(p, 'w:pict').length > 0;
const isProtectedPara = (p: XmlElement) => isMediaPara(p) || findAll(p, 'w:object').length > 0 || findAll(p, 'm:oMath').length > 0 || findAll(p, 'm:oMathPara').length > 0;
const isCoverTbl = (n: XmlElement) => n.tag === 'w:tbl' && findAll(n, 'w:tr').length === 1 && findAll(findAll(n, 'w:tr')[0], 'w:tc').length === 1;

type Metrics = ReturnType<typeof computeMetrics>;
function computeMetrics(cfg: WordFormatterConfig) {
  const paperW = cfg.paperSize === 'Letter' ? 12240 : 11906, paperH = cfg.paperSize === 'Letter' ? 15840 : 16838;
  const mTop = cmToTwips(cfg.marginsCm.top), mBottom = cmToTwips(cfg.marginsCm.bottom), mLeft = cmToTwips(cfg.marginsCm.left), mRight = cmToTwips(cfg.marginsCm.right);
  const contentWidthTwips = Math.max(5400, paperW - mLeft - mRight);
  return {
    paperW, paperH, mTop, mBottom, mLeft, mRight, contentWidthTwips, maxImageWidthEmu: contentWidthTwips * 635,
    baseHalfPt: Math.round(cfg.fontSizePt * 2),
    h1HalfPt: Math.round((cfg.headingSizesPt?.h1 ?? cfg.fontSizePt + 1) * 2),
    h2HalfPt: Math.round((cfg.headingSizesPt?.h2 ?? cfg.fontSizePt + 1) * 2),
    h3HalfPt: Math.round((cfg.headingSizesPt?.h3 ?? cfg.fontSizePt) * 2),
    captionHalfPt: Math.round((cfg.headingSizesPt?.caption ?? Math.max(10, cfg.fontSizePt - 1)) * 2),
    lineTwips: Math.round(cfg.lineSpacing * 240),
    beforeTwips: Math.round(cfg.spaceBeforePt * 20), afterTwips: Math.round(cfg.spaceAfterPt * 20),
    firstLineTwips: cmToTwips(cfg.firstLineIndentCm), font: cfg.fontFamily, align: cfg.alignment,
  };
}

function ensurePPr(p: XmlElement): XmlElement {
  let pPr = findChild(p, 'w:pPr');
  if (!pPr) { pPr = el('w:pPr'); p.children.unshift(pPr); }
  return pPr;
}
function setPPr(pPr: XmlElement, node: XmlElement, sortNow = false) {
  pPr.children = [...pPr.children.filter((c) => !(isEl(c) && c.tag === node.tag)), node];
  if (sortNow) pPr.children.sort((a, b) => ((isEl(a) ? PPR_ORDER.indexOf(a.tag) : 99) + 100) % 100 - ((isEl(b) ? PPR_ORDER.indexOf(b.tag) : 99) + 100) % 100);
}
function makeRPr(font: string, halfPt: number, o?: { bold?: boolean; italic?: boolean; vert?: string }): XmlElement {
  const ch: XmlNode[] = [el('w:rFonts', { 'w:ascii': font, 'w:hAnsi': font, 'w:cs': font, 'w:eastAsia': font })];
  if (o?.bold) ch.push(el('w:b')); if (o?.italic) ch.push(el('w:i'));
  ch.push(el('w:sz', { 'w:val': String(halfPt) }), el('w:szCs', { 'w:val': String(halfPt) }));
  if (o?.vert) ch.push(el('w:vertAlign', { 'w:val': o.vert }));
  return el('w:rPr', {}, ch);
}
function makePara(text: string, style: string, m: Metrics, o?: { jc?: string; bold?: boolean; italic?: boolean; sizeDelta?: number; before?: number; after?: number; line?: number; firstLine?: number; keepNext?: boolean }): XmlElement {
  const pPrCh: XmlNode[] = [el('w:pStyle', { 'w:val': style }), ...(o?.keepNext ? [el('w:keepNext')] : []), el('w:widowControl'), el('w:spacing', { 'w:before': String(o?.before ?? m.beforeTwips), 'w:after': String(o?.after ?? m.afterTwips), 'w:line': String(o?.line ?? m.lineTwips), 'w:lineRule': 'auto' }), el('w:ind', { 'w:firstLine': String(o?.firstLine ?? 0) }), el('w:jc', { 'w:val': o?.jc ?? m.align })];
  return el('w:p', {}, [el('w:pPr', {}, pPrCh), el('w:r', {}, [makeRPr(m.font, Math.max(16, m.baseHalfPt + (o?.sizeDelta ?? 0)), { bold: o?.bold, italic: o?.italic }), el('w:t', { 'xml:space': 'preserve' }, [txt(text)])])]);
}

async function loadNormalizedZip(input: File | string, virtualName?: string) {
  const fileName = input instanceof File ? input.name : virtualName || 'document.docx';
  let zip: JSZip;
  if (input instanceof File && /\.docx$/i.test(input.name)) {
    zip = await JSZip.loadAsync(await input.arrayBuffer());
  } else {
    const raw = typeof input === 'string' ? input : await input.text();
    const parasXml = raw.split(/\r?\n/).map((l) => `<w:p><w:r><w:t xml:space="preserve">${escXml(l)}</w:t></w:r></w:p>`).join('');
    zip = new JSZip();
    zip.file('[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`);
    zip.file('_rels/.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${NS.r}/officeDocument" Target="word/document.xml"/></Relationships>`);
    zip.file('word/_rels/document.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>`);
    zip.file('word/document.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:document xmlns:w="${NS.w}" xmlns:r="${NS.r}" xmlns:m="${NS.m}" xmlns:wp="${NS.wp}" xmlns:a="${NS.a}" xmlns:pic="${NS.pic}"><w:body>${parasXml}<w:sectPr/></w:body></w:document>`);
  }
  const docFile = zip.file('word/document.xml');
  if (!docFile) throw new Error('Invalid .docx archive: missing word/document.xml');
  const { prolog, root } = parseXml(await docFile.async('string'));
  const docEl = root.tag === 'w:document' ? root : findChild(root, 'w:document') ?? root;
  for (const [k, v] of Object.entries(NS)) docEl.attrs[`xmlns:${k}`] = k === 'm' ? v : docEl.attrs[`xmlns:${k}`] || v;
  const bodyEl = findChild(docEl, 'w:body');
  if (!bodyEl) throw new Error('Invalid word/document.xml: missing <w:body>');
  return { zip, fileName, prolog, docEl, bodyEl };
}

function buildPipeTable(rows: string[], m: Metrics): XmlElement {
  const data = rows.filter((r) => !PIPE_SEP_RE.test(r)).map((r) => r.replace(/^\||\|$/g, '').split('|').map((c) => c.trim()));
  const cols = Math.max(1, ...data.map((r) => r.length)), colW = Math.floor(m.contentWidthTwips / cols);
  const wAt = (c: number) => String(c === cols - 1 ? m.contentWidthTwips - colW * (cols - 1) : colW);
  return el('w:tbl', {}, [
    el('w:tblPr', {}, [el('w:tblW', { 'w:w': String(m.contentWidthTwips), 'w:type': 'dxa' })]),
    el('w:tblGrid', {}, Array.from({ length: cols }, (_, i) => el('w:gridCol', { 'w:w': wAt(i) }))),
    ...data.map((cells, r) => el('w:tr', {}, [
      el('w:trPr', {}, r === 0 ? [el('w:cantSplit'), el('w:tblHeader')] : [el('w:cantSplit')]),
      ...Array.from({ length: cols }, (_, c) => el('w:tc', {}, [el('w:tcPr', {}, [el('w:tcW', { 'w:w': wAt(c), 'w:type': 'dxa' })]), makePara(cells[c] || '', 'Normal', m, { jc: 'left', bold: r === 0, sizeDelta: -2, before: 20, after: 20, line: 240 })])),
    ])),
  ]);
}

function cleanBodyPass1(bodyEl: XmlElement, cfg: WordFormatterConfig, m: Metrics) {
  const autoToc = cfg.includeToc || cfg.includeListOfTables || cfg.includeListOfFigures;
  let emptyParagraphsRemoved = 0, whitespaceFixes = 0, inStaleToc = false;
  const stage1: XmlElement[] = [];
  for (const node of bodyEl.children) {
    if (!isEl(node) || node.tag === 'w:sectPr') continue;
    if (node.tag === 'w:p') {
      const pPr = findChild(node, 'w:pPr');
      const pStyle = pPr ? findChild(pPr, 'w:pStyle')?.attrs['w:val'] || '' : '';
      if (pPr) pPr.children = pPr.children.filter((c) => !(isEl(c) && (c.tag === 'w:sectPr' || c.tag === 'w:pageBreakBefore' || c.tag === 'w:shd')));
      for (const r of findAll(node, 'w:r')) r.children = r.children.filter((c) => !(isEl(c) && c.tag === 'w:br' && c.attrs['w:type'] === 'page'));
      const t = getParagraphPlainText(node).trim();
      if (autoToc && STALE_TOC_RE.test(t)) { inStaleToc = true; continue; }
      if (autoToc && (/^TOC\d$/i.test(pStyle) || DOTTED_TOC_RE.test(t))) { inStaleToc = true; continue; }
      if (inStaleToc) {
        if (!t) continue;
        if (/\s+(?:[ivxlcdm]+|\d+)\s*$/i.test(t) && countWords(t) <= 28) continue;
        inStaleToc = false;
      }
      if (!t && !isProtectedPara(node)) { emptyParagraphsRemoved++; continue; }
    } else if (node.tag === 'w:sdt' && autoToc) {
      const blob = findAll(node, 'w:p').map((p) => getParagraphPlainText(p)).join(' ') + findAll(node, 'w:instrText').map((i) => i.children.map((c) => (c.kind === 'text' ? c.text : '')).join('')).join(' ') + findAll(node, 'w:docPartGallery').map((g) => g.attrs['w:val'] || '').join(' ');
      if (/Table of Contents|\bTOC\b|MỤC LỤC|DANH MỤC/i.test(blob)) continue;
    } else inStaleToc = false;
    stage1.push(node);
  }
  const out: XmlElement[] = [];
  let pipeBuf: string[] = [];
  const flushPipe = () => { if (pipeBuf.length >= 2) out.push(buildPipeTable(pipeBuf, m)); else for (const l of pipeBuf) out.push(makePara(l, 'Normal', m)); pipeBuf = []; };
  for (const n of stage1) {
    const t = n.tag === 'w:p' && !isProtectedPara(n) ? getParagraphPlainText(n).trim() : '';
    if (PIPE_ROW_RE.test(t)) { pipeBuf.push(t); continue; }
    flushPipe(); out.push(n);
  }
  flushPipe();

  const normalizeRuns = (root: XmlElement, stripLead: boolean, preserveHeadingSz = false) => {
    let firstT = stripLead;
    const walk = (node: XmlElement, skip: boolean) => {
      const nextSkip = skip || node.tag === 'w:instrText' || node.tag === 'm:oMath' || node.tag === 'm:oMathPara';
      if (node.tag === 'w:r' && !nextSkip) {
        let rPr = findChild(node, 'w:rPr'); if (!rPr) { rPr = el('w:rPr'); node.children.unshift(rPr); }
        const existingSz = Number(findChild(rPr, 'w:sz')?.attrs['w:val'] || 0);
        const targetHalfPt =
          preserveHeadingSz && existingSz > m.baseHalfPt ? existingSz : m.baseHalfPt;
        const keep = new Set(['w:b', 'w:i', 'w:u', 'w:strike', 'w:vertAlign', 'w:color']);
        rPr.children = [
          el('w:rFonts', { 'w:ascii': m.font, 'w:hAnsi': m.font, 'w:cs': m.font, 'w:eastAsia': m.font }),
          ...rPr.children.filter((c) => isEl(c) && keep.has(c.tag)),
          el('w:sz', { 'w:val': String(targetHalfPt) }),
          el('w:szCs', { 'w:val': String(targetHalfPt) }),
        ];
      }
      if (node.tag === 'w:t' && !nextSkip && cfg.cleanWhitespaceAndOrphans) {
        for (const c of node.children) if (c.kind === 'text') {
          let fixed = c.text
            .replace(/[\u200B-\u200D\uFEFF]/g, '')
            .replace(/\u00A0/g, ' ')
            .replace(/ {2,}/g, ' ')
            .replace(/\s+([,.;:?!)])/g, '$1')
            .replace(/\(\s+/g, '(')
            .replace(/([a-zà-ỹ]{2,})\.([A-ZÀ-Ỹ][a-zà-ỹ])/g, '$1. $2');
          if (firstT) { fixed = fixed.replace(/^[ \t]+/, ''); firstT = false; }
          if (fixed !== c.text) { c.text = fixed; whitespaceFixes++; }
          node.attrs['xml:space'] = 'preserve';
        }
      }
      for (const c of node.children) if (isEl(c)) walk(c, nextSkip);
    };
    walk(root, false);
  };
  for (const b of out) {
    if (b.tag === 'w:p') {
      const pStyle = findChild(findChild(b, 'w:pPr') ?? el('x'), 'w:pStyle')?.attrs['w:val'] || '';
      const preserveSz = cfg.layoutOnlyMode && /^(?:Heading\d|Title|Subtitle)/i.test(pStyle);
      normalizeRuns(b, !hasLiveFieldCode(b), preserveSz || cfg.layoutOnlyMode);
    } else if (b.tag === 'w:tbl') {
      for (const p of findAll(b, 'w:p')) normalizeRuns(p, true, false);
    }
  }
  return { blocks: out, emptyParagraphsRemoved, whitespaceFixes };
}

const subLatex = (s: string) => s.replace(/\\([A-Za-z]+)/g, (full, cmd) => GREEK_MAP[cmd] ?? full);
function buildMathNodes(expr: string, m: Metrics): XmlNode[] {
  const nodes: XmlNode[] = [];
  let i = 0, buf = '';
  const flush = (s: string, vert?: 'subscript' | 'superscript') => { if (s) nodes.push(el('w:r', {}, [makeRPr(m.font, m.baseHalfPt, { italic: !vert && /^[a-zA-Z]$/.test(s), vert }), el('w:t', { 'xml:space': 'preserve' }, [txt(subLatex(s))])])); };
  const readBraced = (idx: number): [string, number] => {
    if (expr[idx] !== '{') return [expr[idx] || '', idx + 1];
    for (let j = idx, d = 0; j < expr.length; j++) { if (expr[j] === '{') d++; else if (expr[j] === '}' && --d === 0) return [expr.slice(idx + 1, j), j + 1]; }
    return [expr.slice(idx + 1), expr.length];
  };
  while (i < expr.length) {
    if (expr.startsWith('\\frac', i)) {
      flush(buf); buf = '';
      const [num, nIdx] = readBraced(i + 5), [den, dIdx] = readBraced(nIdx);
      nodes.push(el('m:oMath', {}, [el('m:f', {}, [el('m:num', {}, [el('m:r', {}, [el('m:t', {}, [txt(subLatex(num))])])]), el('m:den', {}, [el('m:r', {}, [el('m:t', {}, [txt(subLatex(den))])])])])]));
      i = dIdx;
    } else if ((expr[i] === '_' || expr[i] === '^') && i + 1 < expr.length) {
      flush(buf); buf = '';
      const [sub, nextIdx] = readBraced(i + 1);
      flush(sub, expr[i] === '_' ? 'subscript' : 'superscript');
      i = nextIdx;
    } else buf += expr[i++];
  }
  flush(buf);
  return nodes;
}

function normalizeMathAndEquations(blocks: XmlElement[], m: Metrics, convertLatex: boolean) {
  let equationsCount = 0, latexInlineConverted = 0;
  for (const b of blocks) {
    if (b.tag !== 'w:p') continue;
    if (convertLatex && !hasLiveFieldCode(b)) {
      const nextCh: XmlNode[] = [];
      let converted = false;
      for (const ch of b.children) {
        if (!isEl(ch) || ch.tag !== 'w:r' || findAll(ch, 'w:instrText').length > 0 || findAll(ch, 'w:drawing').length > 0) { nextCh.push(ch); continue; }
        const runText = findAll(ch, 'w:t').map((t) => t.children.map((n) => (n.kind === 'text' ? n.text : '')).join('')).join('');
        LATEX_SEG_RE.lastIndex = 0;
        if (!runText || !LATEX_SEG_RE.test(runText)) { nextCh.push(ch); continue; }
        LATEX_SEG_RE.lastIndex = 0;
        const rPr = findChild(ch, 'w:rPr');
        let last = 0, match: RegExpExecArray | null;
        while ((match = LATEX_SEG_RE.exec(runText)) !== null) {
          if (match.index > last) nextCh.push(el('w:r', {}, [...(rPr ? [rPr] : []), el('w:t', { 'xml:space': 'preserve' }, [txt(runText.slice(last, match.index))])]));
          nextCh.push(...buildMathNodes(match[0].replace(/^\$\$|\$\$$|^\$|\$$/g, '').trim(), m));
          last = match.index + match[0].length; latexInlineConverted++; converted = true;
        }
        if (last < runText.length) nextCh.push(el('w:r', {}, [...(rPr ? [rPr] : []), el('w:t', { 'xml:space': 'preserve' }, [txt(runText.slice(last))])]));
      }
      if (converted) b.children = nextCh;
    }
    const hasPara = findAll(b, 'm:oMathPara').length > 0;
    if (hasPara || findAll(b, 'm:oMath').length > 0 || findAll(b, 'w:object').length > 0) {
      equationsCount++;
      const prose = b.children.filter((c): c is XmlElement => isEl(c) && c.tag === 'w:r').map((r) => getParagraphPlainText(r)).join('').trim();
      if (hasPara || !prose) { const np = ensurePPr(b); setPPr(np, el('w:jc', { 'w:val': 'center' })); setPPr(np, el('w:ind', { 'w:firstLine': '0' })); setPPr(np, el('w:spacing', { 'w:before': '120', 'w:after': '120', 'w:line': String(m.lineTwips), 'w:lineRule': 'auto' }), true); }
    }
  }
  return { equationsCount, latexInlineConverted };
}

function classifyHeading(p: XmlElement, hasChapterH1: boolean, inRefs: boolean): 1 | 2 | 3 | null {
  if (isProtectedPara(p)) return null;
  const raw = getParagraphPlainText(p).trim();
  if (!raw || TABLE_CAP_RE.test(raw) || FIG_CAP_RE.test(raw) || (inRefs && !REF_HEADING_RE.test(raw))) return null;
  const words = countWords(raw), st = findChild(findChild(p, 'w:pPr') ?? el('x'), 'w:pStyle')?.attrs['w:val'] || '';
  if (/^Heading\s*1$/i.test(st) || FRONT_H1_RE.test(raw) || CHAPTER_H1_RE.test(raw) || BODY_H1_NAMED_RE.test(raw)) return words <= 24 ? 1 : null;
  if (!hasChapterH1 && TOP_NUM_H1_RE.test(raw) && words <= 18 && !/[.?!]$/.test(raw)) return 1;
  if (/^Heading\s*2$/i.test(st) || (H2_RE.test(raw) && words <= 22 && !DECIMAL_STAT_RE.test(raw))) return 2;
  if (/^Heading\s*3$/i.test(st) || (H3_RE.test(raw) && words <= 24)) return 3;
  return null;
}

function buildGeneratedCover(cfg: WordFormatterConfig, m: Metrics): XmlElement[] {
  const cf = cfg.coverFields;
  const inner: XmlElement[] = [
    makePara(cf.university.toUpperCase(), 'Normal', m, { jc: 'center', bold: true, sizeDelta: 2, before: 120, after: 40, line: 276 }),
    makePara(cf.faculty.toUpperCase(), 'Normal', m, { jc: 'center', bold: true, before: 0, after: 600, line: 276 }),
    makePara(cf.docType.toUpperCase(), 'Normal', m, { jc: 'center', bold: true, sizeDelta: 4, before: 240, after: 180, line: 276 }),
    makePara(cf.title.toUpperCase(), 'Normal', m, { jc: 'center', bold: true, sizeDelta: 8, before: 120, after: 480, line: 300 }),
    ...(cf.studentName.trim() ? [makePara(`Sinh viên thực hiện: ${cf.studentName}${cf.studentId ? ` — MSSV: ${cf.studentId}` : ''}`, 'Normal', m, { jc: 'left', before: 40, after: 60, line: 276, firstLine: 720 })] : []),
    ...(cf.className.trim() ? [makePara(`Lớp: ${cf.className}`, 'Normal', m, { jc: 'left', before: 40, after: 60, line: 276, firstLine: 720 })] : []),
    ...(cf.supervisor.trim() ? [makePara(`Giảng viên hướng dẫn: ${cf.supervisor}`, 'Normal', m, { jc: 'left', before: 40, after: 60, line: 276, firstLine: 720 })] : []),
    makePara(cf.placeAndYear, 'Normal', m, { jc: 'center', bold: true, before: 840, after: 120, line: 276 }),
  ];
  if (!cf.bordered) return inner;
  const bdr = (t: string) => el(t, { 'w:val': 'double', 'w:sz': '12', 'w:space': '0', 'w:color': '000000' });
  return [el('w:tbl', {}, [
    el('w:tblPr', {}, [el('w:tblW', { 'w:w': String(m.contentWidthTwips), 'w:type': 'dxa' }), el('w:jc', { 'w:val': 'center' }), el('w:tblBorders', {}, ['top', 'left', 'bottom', 'right'].map((s) => bdr(`w:${s}`))), el('w:tblCellMar', {}, ['top', 'left', 'bottom', 'right'].map((s) => el(`w:${s}`, { 'w:w': '360', 'w:type': 'dxa' })))]),
    el('w:tblGrid', {}, [el('w:gridCol', { 'w:w': String(m.contentWidthTwips) })]),
    el('w:tr', {}, [el('w:trPr', {}, [el('w:trHeight', { 'w:val': '12400', 'w:hRule': 'atLeast' })]), el('w:tc', {}, [el('w:tcPr', {}, [el('w:tcW', { 'w:w': String(m.contentWidthTwips), 'w:type': 'dxa' }), el('w:vAlign', { 'w:val': 'center' })]), ...inner])]),
  ])];
}

function wrapBookmark(p: XmlElement, id: number, name: string) {
  const pPr = findChild(p, 'w:pPr');
  p.children = [...(pPr ? [pPr] : []), el('w:bookmarkStart', { 'w:id': String(id), 'w:name': name }), ...p.children.filter((c) => c !== pPr && !(isEl(c) && (c.tag === 'w:bookmarkStart' || c.tag === 'w:bookmarkEnd'))), el('w:bookmarkEnd', { 'w:id': String(id) })];
}

function detectCoverEnd(blocks: XmlElement[]): number {
  if (blocks[0] && isCoverTbl(blocks[0])) return 1;
  let coverEnd = 0;
  let kwHits = 0;
  for (let i = 0; i < Math.min(blocks.length, 24) && blocks[i].tag === 'w:p'; i++) {
    const t = getParagraphPlainText(blocks[i]).trim();
    if (FRONT_H1_RE.test(t) || CHAPTER_H1_RE.test(t) || BODY_H1_NAMED_RE.test(t) || STALE_TOC_RE.test(t)) break;
    if (COVER_KW_RE.test(t)) {
      kwHits++;
      coverEnd = i + 1;
    } else if (coverEnd > 0) {
      if (countWords(t) > 28) break;
      coverEnd = i + 1;
    }
  }
  return kwHits >= 2 ? coverEnd : 0;
}

function processCoverFrontMainPass3(blocks: XmlElement[], cfg: WordFormatterConfig, m: Metrics) {
  const coverEnd = detectCoverEnd(blocks), detectedCover = blocks.slice(0, coverEnd), rest = blocks.slice(coverEnd);
  const coverBlocks = cfg.coverMode === 'generate' ? buildGeneratedCover(cfg, m) : cfg.coverMode === 'none' ? [] : detectedCover;
  const hasChapterH1 = rest.some((b) => b.tag === 'w:p' && CHAPTER_H1_RE.test(getParagraphPlainText(b).trim()));
  let inRefs = false, seenBody = false, seenFront = false, bmCounter = 1;
  const frontBlocks: XmlElement[] = [], mainBlocks: XmlElement[] = [];
  const outline: Array<{ item: DetectedOutlineItem; bookmark: string; node: XmlElement; isMajorBreak: boolean }> = [];

  for (const b of rest) {
    if (b.tag === 'w:p') {
      const raw = getParagraphPlainText(b).trim();
      if (REF_HEADING_RE.test(raw)) inRefs = true;
      const lvl = classifyHeading(b, hasChapterH1, inRefs);
      if (lvl === 1) { if (FRONT_H1_RE.test(raw) && !seenBody) seenFront = true; else { seenBody = true; if (!REF_HEADING_RE.test(raw)) inRefs = false; } }
      const target = seenBody || !seenFront ? mainBlocks : frontBlocks, zone: 'front' | 'body' = target === frontBlocks ? 'front' : 'body';
      if (lvl !== null) {
        const id = bmCounter++, bm = `_TocAM_${id}`, pPr = ensurePPr(b), majorBreak = lvl === 1 && zone === 'body' && mainBlocks.length > 0 && cfg.pageBreakMajorChapters;
        setPPr(pPr, el('w:pStyle', { 'w:val': `Heading${lvl}` })); setPPr(pPr, el('w:outlineLvl', { 'w:val': String(lvl - 1) }));
        setPPr(pPr, el('w:keepNext')); setPPr(pPr, el('w:keepLines')); setPPr(pPr, el('w:ind', { 'w:firstLine': '0' }), !majorBreak);
        if (majorBreak) setPPr(pPr, el('w:pageBreakBefore'), true);
        const sz = String(lvl === 1 ? m.h1HalfPt : lvl === 2 ? m.h2HalfPt : m.h3HalfPt);
        for (const r of findAll(b, 'w:r')) { const rPr = findChild(r, 'w:rPr'); if (rPr) { if (!findChild(rPr, 'w:b')) rPr.children.push(el('w:b')); for (const s of [...findAll(rPr, 'w:sz'), ...findAll(rPr, 'w:szCs')]) s.attrs['w:val'] = sz; } }
        wrapBookmark(b, id, bm);
        if (lvl <= (cfg.maxHeadingDepth || 4)) outline.push({ node: b, bookmark: bm, isMajorBreak: majorBreak, item: { level: lvl, text: raw, zone, estPage: 1 } });
      } else if (!isProtectedPara(b)) {
        const pPr = ensurePPr(b);
        const isBullet = !inRefs && /^[+\-*•◦▪▫]\s+\S/.test(raw);
        if (isBullet) {
          const firstT = findAll(b, 'w:t').find((tEl) => tEl.children.some((c) => c.kind === 'text' && c.text.trim().length > 0));
          if (firstT) {
            const tn = firstT.children.find((c) => c.kind === 'text');
            if (tn && tn.kind === 'text') tn.text = tn.text.replace(/^\s*[+\-*•◦▪▫]\s+/, '- ');
          }
          setPPr(pPr, el('w:pStyle', { 'w:val': 'Normal' }));
          setPPr(pPr, el('w:jc', { 'w:val': m.align }));
          setPPr(pPr, el('w:ind', { 'w:left': '540', 'w:hanging': '240' }));
        } else {
          if (!findChild(pPr, 'w:pStyle')) setPPr(pPr, el('w:pStyle', { 'w:val': 'Normal' }));
          if (!findChild(pPr, 'w:jc')) setPPr(pPr, el('w:jc', { 'w:val': m.align }));
          if (!findChild(pPr, 'w:ind')) setPPr(pPr, el('w:ind', { 'w:firstLine': String(m.firstLineTwips) }));
        }
        setPPr(pPr, el('w:spacing', { 'w:before': String(m.beforeTwips), 'w:after': String(m.afterTwips), 'w:line': String(m.lineTwips), 'w:lineRule': 'auto' }), true);
      }
      target.push(b);
    } else (seenBody || !seenFront ? mainBlocks : frontBlocks).push(b);
  }
  return { coverBlocks, frontBlocks, mainBlocks, outline, hasDetectedCover: detectedCover.length > 0, nextBmId: bmCounter };
}

function processTablesAndFiguresPass4(blocks: XmlElement[], cfg: WordFormatterConfig, m: Metrics, startBmId: number) {
  const isVi = cfg.language === 'vi';
  let bmId = startBmId, tblIdx = 0, figIdx = 0, overflowFixed = 0, uncaptionedTables = 0, uncaptionedFigures = 0;
  const tableCaptions: Array<{ node: XmlElement; text: string; bookmark: string; estPage: number }> = [], figureCaptions: Array<{ node: XmlElement; text: string; bookmark: string; estPage: number }> = [], out: XmlElement[] = [];
  const styleCap = (p: XmlElement, styleId: string, prefix: string, keepNext: boolean, italic: boolean) => {
    const id = bmId++, bm = `${prefix}${id}`, pPr = ensurePPr(p);
    setPPr(pPr, el('w:pStyle', { 'w:val': styleId })); if (keepNext) setPPr(pPr, el('w:keepNext'));
    setPPr(pPr, el('w:ind', { 'w:firstLine': '0' })); setPPr(pPr, el('w:jc', { 'w:val': 'center' }), true);
    if (italic) for (const r of findAll(p, 'w:r')) { const rPr = findChild(r, 'w:rPr'); if (rPr && !findChild(rPr, 'w:i')) rPr.children.push(el('w:i')); }
    wrapBookmark(p, id, bm);
    return { node: p, text: getParagraphPlainText(p).trim(), bookmark: bm, estPage: 1 };
  };

  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    if (b.tag === 'w:tbl') {
      tblIdx++;
      let tblPr = findChild(b, 'w:tblPr'); if (!tblPr) { tblPr = el('w:tblPr'); b.children.unshift(tblPr); }
      if (Number(findChild(tblPr, 'w:tblW')?.attrs['w:w'] || 0) > m.contentWidthTwips) overflowFixed++;
      if (cfg.autoFitTablesAndRepeatHeader) {
        const bdr = (t: string) => el(t, { 'w:val': 'single', 'w:sz': '4', 'w:space': '0', 'w:color': '000000' });
        tblPr.children = [el('w:tblW', { 'w:w': String(m.contentWidthTwips), 'w:type': 'dxa' }), el('w:jc', { 'w:val': 'center' }), el('w:tblBorders', {}, ['top', 'bottom', 'left', 'right', 'insideH', 'insideV'].map((s) => bdr(`w:${s}`))), el('w:tblCellMar', {}, [['top', '60'], ['bottom', '60'], ['left', '100'], ['right', '100']].map(([s, w]) => el(`w:${s}`, { 'w:w': w, 'w:type': 'dxa' })))];
        const tblGrid = findChild(b, 'w:tblGrid');
        const gridCols = tblGrid ? tblGrid.children.filter((c): c is XmlElement => isEl(c) && c.tag === 'w:gridCol') : [];
        const sumGrid = gridCols.reduce((s, g) => s + Math.max(1, Number(g.attrs['w:w'] || 0)), 0) || 1;
        const scaled = gridCols.map((g) => Math.max(400, Math.round((Math.max(1, Number(g.attrs['w:w'] || 1)) / sumGrid) * m.contentWidthTwips)));
        if (scaled.length) { scaled[scaled.length - 1] += m.contentWidthTwips - scaled.reduce((a, c) => a + c, 0); gridCols.forEach((g, idx) => (g.attrs['w:w'] = String(scaled[idx]))); }
        const directRows = b.children.filter((c): c is XmlElement => isEl(c) && c.tag === 'w:tr');
        directRows.forEach((tr, rIdx) => {
          let trPr = findChild(tr, 'w:trPr'); if (!trPr) { trPr = el('w:trPr'); tr.children.unshift(trPr); }
          trPr.children = rIdx === 0 ? [el('w:cantSplit'), el('w:tblHeader')] : [el('w:cantSplit')];
          const tcs = tr.children.filter((c): c is XmlElement => isEl(c) && c.tag === 'w:tc');
          let gridCursor = 0;
          tcs.forEach((tc) => {
            let tcPr = findChild(tc, 'w:tcPr'); if (!tcPr) { tcPr = el('w:tcPr'); tc.children.unshift(tcPr); }
            const span = Math.max(1, Number(findChild(tcPr, 'w:gridSpan')?.attrs['w:val'] || 1));
            let cellWidth = 0;
            if (scaled.length > 0 && gridCursor < scaled.length) {
              for (let s = 0; s < span && gridCursor + s < scaled.length; s++) {
                cellWidth += scaled[gridCursor + s];
              }
            }
            if (cellWidth <= 0) {
              cellWidth = Math.floor((m.contentWidthTwips / Math.max(1, tcs.length)) * span);
            }
            gridCursor += span;
            tcPr.children = [el('w:tcW', { 'w:w': String(cellWidth), 'w:type': 'dxa' }), ...tcPr.children.filter((c) => isEl(c) && c.tag !== 'w:tcW')];
            const directParas = tc.children.filter((c): c is XmlElement => isEl(c) && c.tag === 'w:p');
            for (const cp of directParas) { const pPr = ensurePPr(cp); setPPr(pPr, el('w:ind', { 'w:firstLine': '0' })); setPPr(pPr, el('w:spacing', { 'w:before': '20', 'w:after': '20', 'w:line': '240', 'w:lineRule': 'auto' }), true); }
          });
        });
      }
      const prev = out[out.length - 1];
      if (prev?.tag === 'w:p' && TABLE_CAP_RE.test(getParagraphPlainText(prev).trim())) tableCaptions.push(styleCap(prev, 'TableCaption', '_TocTbl_', true, false));
      else if (cfg.autoCaptionTablesAndFigures) { const cap = makePara(isVi ? `Bảng ${tblIdx}: Dữ liệu thống kê` : `Table ${tblIdx}: Summary Data`, 'TableCaption', m, { jc: 'center', bold: true, before: 120, after: 60, keepNext: true }); tableCaptions.push(styleCap(cap, 'TableCaption', '_TocTbl_', true, false)); out.push(cap); }
      else uncaptionedTables++;
      out.push(b);
    } else if (b.tag === 'w:p' && isMediaPara(b)) {
      figIdx++;
      for (const ext of [...findAll(b, 'wp:extent'), ...findAll(b, 'a:ext')]) {
        const cx = Number(ext.attrs.cx || 0), cy = Number(ext.attrs.cy || 0);
        if (cx > m.maxImageWidthEmu && cx > 0) { ext.attrs.cx = String(m.maxImageWidthEmu); if (cy > 0) ext.attrs.cy = String(Math.round((cy * m.maxImageWidthEmu) / cx)); }
      }
      const pPr = ensurePPr(b); setPPr(pPr, el('w:jc', { 'w:val': 'center' })); setPPr(pPr, el('w:ind', { 'w:firstLine': '0' })); setPPr(pPr, el('w:keepNext'), true);
      out.push(b);
      const next = blocks[i + 1];
      if (next?.tag === 'w:p' && FIG_CAP_RE.test(getParagraphPlainText(next).trim())) { figureCaptions.push(styleCap(next, 'FigureCaption', '_TocFig_', false, true)); out.push(next); i++; }
      else if (cfg.autoCaptionTablesAndFigures) { const cap = makePara(isVi ? `Hình ${figIdx}: Minh họa` : `Figure ${figIdx}: Illustration`, 'FigureCaption', m, { jc: 'center', italic: true, before: 40, after: 140 }); figureCaptions.push(styleCap(cap, 'FigureCaption', '_TocFig_', false, true)); out.push(cap); }
      else uncaptionedFigures++;
    } else out.push(b);
  }
  return { blocks: out, tablesCount: tblIdx, overflowFixed, uncaptionedTables, figuresCount: figIdx, uncaptionedFigures, tableCaptions, figureCaptions };
}

function makeZoteroInlineField(cite: string, ref: ParsedReference, m: Metrics): XmlNode[] {
  const payload = JSON.stringify({ citationID: `am_${Math.random().toString(36).slice(2, 8)}`, properties: { formattedCitation: cite, plainCitation: cite }, citationItems: [{ id: ref.id, itemData: { type: 'article-journal', title: ref.title || cite, author: [{ family: ref.authors.split(/[,\s&]/)[0] || 'Author' }], issued: { 'date-parts': [[Number(ref.year) || 2024]] } } }] });
  return [el('w:r', {}, [el('w:fldChar', { 'w:fldCharType': 'begin' })]), el('w:r', {}, [el('w:instrText', { 'xml:space': 'preserve' }, [txt(` ADDIN ZOTERO_ITEM CSL_CITATION ${payload} `)])]), el('w:r', {}, [el('w:fldChar', { 'w:fldCharType': 'separate' })]), el('w:r', {}, [makeRPr(m.font, m.baseHalfPt), el('w:t', { 'xml:space': 'preserve' }, [txt(cite)])]), el('w:r', {}, [el('w:fldChar', { 'w:fldCharType': 'end' })])];
}

function makeReferencePara(item: { displayText: string; italicSegment?: string; hangingTwips: number }, m: Metrics): XmlElement {
  const runs: XmlNode[] = [], seg = item.italicSegment?.trim(), idx = seg ? item.displayText.indexOf(seg) : -1;
  if (seg && idx >= 0) {
    if (idx > 0) runs.push(el('w:r', {}, [makeRPr(m.font, m.baseHalfPt), el('w:t', { 'xml:space': 'preserve' }, [txt(item.displayText.slice(0, idx))])]));
    runs.push(el('w:r', {}, [makeRPr(m.font, m.baseHalfPt, { italic: true }), el('w:t', { 'xml:space': 'preserve' }, [txt(seg)])]));
    if (idx + seg.length < item.displayText.length) runs.push(el('w:r', {}, [makeRPr(m.font, m.baseHalfPt), el('w:t', { 'xml:space': 'preserve' }, [txt(item.displayText.slice(idx + seg.length))])]));
  } else runs.push(el('w:r', {}, [makeRPr(m.font, m.baseHalfPt), el('w:t', { 'xml:space': 'preserve' }, [txt(item.displayText)])]));
  return el('w:p', {}, [el('w:pPr', {}, [el('w:pStyle', { 'w:val': 'ReferenceItem' }), el('w:widowControl'), el('w:spacing', { 'w:before': '0', 'w:after': '80', 'w:line': String(m.lineTwips), 'w:lineRule': 'auto' }), el('w:ind', { 'w:left': String(item.hangingTwips), 'w:hanging': String(item.hangingTwips) }), el('w:jc', { 'w:val': 'left' })]), ...runs]);
}

function processReferencesPass5(mainBlocks: XmlElement[], cfg: WordFormatterConfig, m: Metrics) {
  const liveCitationFieldsDetected = mainBlocks.filter((b) => b.tag === 'w:p' && hasLiveFieldCode(b)).length;
  const refStart = mainBlocks.findIndex((b) => b.tag === 'w:p' && REF_HEADING_RE.test(getParagraphPlainText(b).trim()));
  let refEnd = mainBlocks.length;
  if (refStart >= 0) for (let i = refStart + 1; i < mainBlocks.length; i++) if (mainBlocks[i].tag === 'w:p' && findChild(findChild(mainBlocks[i], 'w:pPr') ?? el('x'), 'w:pStyle')?.attrs['w:val'] === 'Heading1') { refEnd = i; break; }
  const rawLines = refStart >= 0 ? mainBlocks.slice(refStart + 1, refEnd).map((b) => getParagraphPlainText(b).trim()).filter(Boolean) : [];
  const parsedRefs = rawLines.length ? parseReferenceLines(rawLines) : [];
  const risContent = parsedRefs.length ? exportReferencesToRis(parsedRefs) : '', bibContent = parsedRefs.length ? exportReferencesToBibtex(parsedRefs) : '';
  let outBlocks = [...mainBlocks];
  if (refStart >= 0 && parsedRefs.length > 0 && liveCitationFieldsDetected === 0 && cfg.referenceStandard !== 'keep') {
    const refNodes = formatAndSortReferences(parsedRefs, cfg.referenceStandard).formatted.map((entry) => makeReferencePara(entry, m));
    outBlocks = [...mainBlocks.slice(0, refStart + 1), ...(cfg.citationTool === 'zotero_mendeley' ? buildZoteroBiblWrapperNodes(refNodes) : refNodes), ...mainBlocks.slice(refEnd)];
  }
  if (cfg.citationTool === 'zotero_mendeley' && parsedRefs.length > 0) {
    const citeRe = /\(([A-ZÀ-Ỹ][A-Za-zÀ-ỹ\-']+(?:\s+(?:&|and|et al\.|và)\s+[A-ZÀ-Ỹ][A-Za-zÀ-ỹ\-']+)?,\s*(?:19|20)\d{2}[a-z]?)\)/g;
    for (let i = 0; i < (refStart >= 0 ? refStart : outBlocks.length); i++) {
      const b = outBlocks[i];
      if (b.tag !== 'w:p' || hasLiveFieldCode(b) || isProtectedPara(b)) continue;
      const plain = getParagraphPlainText(b);
      if (!citeRe.test(plain)) continue;
      citeRe.lastIndex = 0;
      const pPr = findChild(b, 'w:pPr'), nextCh: XmlNode[] = pPr ? [pPr] : [];
      let last = 0, match: RegExpExecArray | null;
      while ((match = citeRe.exec(plain)) !== null) {
        const surname = match[1].split(/[,\s&]/)[0].toLowerCase(), year = match[1].match(/(?:19|20)\d{2}/)?.[0] || '';
        const hit = parsedRefs.find((r) => r.authors.toLowerCase().includes(surname) && (!year || r.year === year));
        if (!hit) continue;
        if (match.index > last) nextCh.push(el('w:r', {}, [makeRPr(m.font, m.baseHalfPt), el('w:t', { 'xml:space': 'preserve' }, [txt(plain.slice(last, match.index))])]));
        nextCh.push(...makeZoteroInlineField(match[0], hit, m));
        last = match.index + match[0].length;
      }
      if (last > 0) { if (last < plain.length) nextCh.push(el('w:r', {}, [makeRPr(m.font, m.baseHalfPt), el('w:t', { 'xml:space': 'preserve' }, [txt(plain.slice(last))])])); b.children = nextCh; }
    }
  }
  return { blocks: outBlocks, parsedRefs, risContent, bibContent, liveCitationFieldsDetected };
}

function buildSdtToc(title: string, instr: string, entries: Array<{ text: string; bookmark: string; level: number; estPage: number }>, m: Metrics, pageBreakBefore = false): XmlElement {
  const paras = entries.map((e, idx) => {
    const startRuns: XmlNode[] = idx === 0 ? [
      el('w:r', {}, [el('w:fldChar', { 'w:fldCharType': 'begin', 'w:dirty': 'true' })]),
      el('w:r', {}, [el('w:instrText', { 'xml:space': 'preserve' }, [txt(` ${instr} `)])]),
      el('w:r', {}, [el('w:fldChar', { 'w:fldCharType': 'separate' })]),
    ] : [];
    const endRuns: XmlNode[] = idx === entries.length - 1 ? [el('w:r', {}, [el('w:fldChar', { 'w:fldCharType': 'end' })])] : [];
    return el('w:p', {}, [
      el('w:pPr', {}, [el('w:pStyle', { 'w:val': `TOC${e.level}` }), el('w:tabs', {}, [el('w:tab', { 'w:val': 'right', 'w:leader': 'dot', 'w:pos': String(m.contentWidthTwips) })])]),
      ...startRuns,
      el('w:hyperlink', { 'w:anchor': e.bookmark, 'w:history': '1' }, [el('w:r', {}, [makeRPr(m.font, m.baseHalfPt, { bold: e.level === 1 }), el('w:t', { 'xml:space': 'preserve' }, [txt(e.text)])]), el('w:r', {}, [el('w:tab')]), el('w:r', {}, [makeRPr(m.font, m.baseHalfPt), el('w:t', {}, [txt(String(e.estPage))])])]),
      ...endRuns,
    ]);
  });
  const headingP = makePara(title, 'TOCHeading', m, { jc: 'center', bold: true, sizeDelta: 4, before: 120, after: 180, keepNext: true });
  if (pageBreakBefore) setPPr(ensurePPr(headingP), el('w:pageBreakBefore'), true);
  return el('w:sdt', {}, [
    el('w:sdtPr', {}, [el('w:docPartObj', {}, [el('w:docPartGallery', { 'w:val': 'Table of Contents' }), el('w:docPartUnique')])]),
    el('w:sdtContent', {}, [headingP, ...paras]),
  ]);
}

function makeSectPr(m: Metrics, o: { type?: string; headerRef?: string; footerRef?: string; fmt?: 'lowerRoman' | 'decimal'; start?: number }): XmlElement {
  return el('w:sectPr', {}, [
    ...(o.headerRef ? [el('w:headerReference', { 'w:type': 'default', 'r:id': o.headerRef })] : []),
    ...(o.footerRef ? [el('w:footerReference', { 'w:type': 'default', 'r:id': o.footerRef })] : []),
    ...(o.type ? [el('w:type', { 'w:val': o.type })] : []),
    el('w:pgSz', { 'w:w': String(m.paperW), 'w:h': String(m.paperH) }),
    el('w:pgMar', { 'w:top': String(m.mTop), 'w:right': String(m.mRight), 'w:bottom': String(m.mBottom), 'w:left': String(m.mLeft), 'w:header': '720', 'w:footer': '720', 'w:gutter': '0' }),
    ...(o.fmt ? [el('w:pgNumType', { 'w:fmt': o.fmt, 'w:start': String(o.start ?? 1) })] : []),
  ]);
}

function buildStylesXml(m: Metrics): string {
  const f = escXml(m.font), sz = m.baseHalfPt, tab = m.contentWidthTwips;
  const st = (id: string, name: string, pPr: string, rPr = '', def = false) => `<w:style w:type="paragraph"${def ? ' w:default="1"' : ''} w:styleId="${id}"><w:name w:val="${name}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:widowControl/>${pPr}</w:pPr>${rPr ? `<w:rPr>${rPr}</w:rPr>` : ''}</w:style>`;
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:styles xmlns:w="${NS.w}"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="${f}" w:hAnsi="${f}" w:cs="${f}" w:eastAsia="${f}"/><w:sz w:val="${sz}"/><w:szCs w:val="${sz}"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:widowControl/><w:spacing w:before="${m.beforeTwips}" w:after="${m.afterTwips}" w:line="${m.lineTwips}" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>${st('Normal', 'Normal', `<w:jc w:val="${m.align}"/>`, '', true)}${st('Heading1', 'heading 1', '<w:keepNext/><w:keepLines/><w:outlineLvl w:val="0"/>', `<w:b/><w:sz w:val="${m.h1HalfPt}"/><w:szCs w:val="${m.h1HalfPt}"/>`)}${st('Heading2', 'heading 2', '<w:keepNext/><w:keepLines/><w:outlineLvl w:val="1"/>', `<w:b/><w:sz w:val="${m.h2HalfPt}"/><w:szCs w:val="${m.h2HalfPt}"/>`)}${st('Heading3', 'heading 3', '<w:keepNext/><w:keepLines/><w:outlineLvl w:val="2"/>', `<w:b/><w:sz w:val="${m.h3HalfPt}"/><w:szCs w:val="${m.h3HalfPt}"/>`)}${st('TOCHeading', 'TOC Heading', '<w:keepNext/><w:jc w:val="center"/><w:outlineLvl w:val="9"/>', `<w:b/><w:sz w:val="${m.h1HalfPt}"/><w:szCs w:val="${m.h1HalfPt}"/>`)}${st('TOC1', 'toc 1', `<w:tabs><w:tab w:val="right" w:leader="dot" w:pos="${tab}"/></w:tabs><w:spacing w:before="100" w:after="40" w:line="276" w:lineRule="auto"/>`, '<w:b/>')}${st('TOC2', 'toc 2', `<w:tabs><w:tab w:val="right" w:leader="dot" w:pos="${tab}"/></w:tabs><w:ind w:left="360"/><w:spacing w:before="40" w:after="30" w:line="276" w:lineRule="auto"/>`)}${st('TOC3', 'toc 3', `<w:tabs><w:tab w:val="right" w:leader="dot" w:pos="${tab}"/></w:tabs><w:ind w:left="720"/><w:spacing w:before="20" w:after="20" w:line="276" w:lineRule="auto"/>`)}${st('TableCaption', 'TableCaption', '<w:keepNext/><w:jc w:val="center"/><w:spacing w:before="120" w:after="60" w:line="240" w:lineRule="auto"/>', `<w:b/><w:sz w:val="${m.captionHalfPt}"/><w:szCs w:val="${m.captionHalfPt}"/>`)}${st('FigureCaption', 'FigureCaption', '<w:jc w:val="center"/><w:spacing w:before="40" w:after="140" w:line="240" w:lineRule="auto"/>', `<w:i/><w:sz w:val="${m.captionHalfPt}"/><w:szCs w:val="${m.captionHalfPt}"/>`)}${st('ReferenceItem', 'ReferenceItem', `<w:ind w:left="720" w:hanging="720"/><w:jc w:val="left"/><w:spacing w:before="0" w:after="80" w:line="${m.lineTwips}" w:lineRule="auto"/>`)}<w:style w:type="character" w:styleId="Hyperlink"><w:name w:val="Hyperlink"/><w:rPr><w:color w:val="000000"/></w:rPr></w:style></w:styles>`;
}

function buildHdrFtrXml(kind: 'hdr' | 'ftr', m: Metrics, align: 'center' | 'right', label?: string): string {
  const f = escXml(m.font), sz = Math.max(18, m.baseHalfPt - 2), rPr = `<w:rPr><w:rFonts w:ascii="${f}" w:hAnsi="${f}" w:cs="${f}"/><w:sz w:val="${sz}"/><w:szCs w:val="${sz}"/></w:rPr>`;
  return kind === 'hdr'
    ? `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:hdr xmlns:w="${NS.w}"><w:p><w:pPr><w:jc w:val="right"/></w:pPr><w:r>${rPr}<w:t xml:space="preserve">${escXml(label || '')}</w:t></w:r></w:p></w:hdr>`
    : `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:ftr xmlns:w="${NS.w}"><w:p><w:pPr><w:jc w:val="${align}"/></w:pPr><w:r>${rPr}<w:fldChar w:fldCharType="begin"/></w:r><w:r>${rPr}<w:instrText xml:space="preserve"> PAGE </w:instrText></w:r><w:r>${rPr}<w:fldChar w:fldCharType="separate"/></w:r><w:r>${rPr}<w:t>1</w:t></w:r><w:r>${rPr}<w:fldChar w:fldCharType="end"/></w:r></w:p></w:ftr>`;
}

export async function analyzeRawWordDocument(input: File | string, virtualName?: string): Promise<WordAuditReport> {
  const m = computeMetrics(createDefaultFormatterConfig()), { fileName, bodyEl } = await loadNormalizedZip(input, virtualName);
  const top = bodyEl.children.filter(isEl), coverEnd = detectCoverEnd(top), rest = top.slice(coverEnd), allP = findAll(bodyEl, 'w:p'), allTbl = findAll(bodyEl, 'w:tbl');
  const hasCh = rest.some((b) => b.tag === 'w:p' && CHAPTER_H1_RE.test(getParagraphPlainText(b).trim()));
  let inRefs = false, inStaleToc = false, seenBody = false, frontMatterHeadings = 0, headingsH1 = 0, headingsH2 = 0, headingsH3 = 0, uncaptionedTables = 0, uncaptionedFigures = 0, latexInlineConverted = 0, mdTables = 0, mdRun = 0, referencesCount = 0;
  const outlinePreview: DetectedOutlineItem[] = [];
  const flushMd = (prevIdx: number) => { if (mdRun >= 2) { mdTables++; if (!(rest[prevIdx]?.tag === 'w:p' && TABLE_CAP_RE.test(getParagraphPlainText(rest[prevIdx]).trim()))) uncaptionedTables++; } mdRun = 0; };
  for (let i = 0; i < rest.length; i++) {
    const b = rest[i], raw = b.tag === 'w:p' ? getParagraphPlainText(b).trim() : '';
    if (b.tag === 'w:p' && !isProtectedPara(b)) {
      if (STALE_TOC_RE.test(raw) || DOTTED_TOC_RE.test(raw)) { inStaleToc = true; continue; }
      if (inStaleToc) { if (!raw || (/\s+(?:[ivxlcdm]+|\d+)\s*$/i.test(raw) && countWords(raw) <= 28)) continue; inStaleToc = false; }
    }
    if (b.tag === 'w:p' && !isProtectedPara(b) && PIPE_ROW_RE.test(raw)) { mdRun++; continue; }
    flushMd(i - mdRun - 1);
    if (b.tag === 'w:tbl') { if (!(rest[i - 1]?.tag === 'w:p' && TABLE_CAP_RE.test(getParagraphPlainText(rest[i - 1]).trim()))) uncaptionedTables++; continue; }
    if (b.tag !== 'w:p') continue;
    if (isMediaPara(b) && !(rest[i + 1]?.tag === 'w:p' && FIG_CAP_RE.test(getParagraphPlainText(rest[i + 1]).trim()))) uncaptionedFigures++;
    if (!hasLiveFieldCode(b)) { LATEX_SEG_RE.lastIndex = 0; latexInlineConverted += (raw.match(LATEX_SEG_RE) || []).length; }
    if (REF_HEADING_RE.test(raw)) { inRefs = true; }
    else if (inRefs && raw.length > 10 && !CHAPTER_H1_RE.test(raw) && !BODY_H1_NAMED_RE.test(raw)) referencesCount++;
    const lvl = classifyHeading(b, hasCh, inRefs);
    if (lvl !== null) {
      const isFront = lvl === 1 && FRONT_H1_RE.test(raw) && !seenBody;
      if (!isFront && lvl === 1) { seenBody = true; if (!REF_HEADING_RE.test(raw)) inRefs = false; }
      if (isFront) frontMatterHeadings++;
      if (lvl === 1) headingsH1++; else if (lvl === 2) headingsH2++; else headingsH3++;
      outlinePreview.push({ level: lvl, text: raw, zone: isFront ? 'front' : 'body', estPage: 1 });
    }
  }
  flushMd(rest.length - mdRun - 1);
  const headText = allP.slice(0, 24).map((p) => getParagraphPlainText(p).trim()).filter(Boolean).join('\n');
  const detected = detectDocumentCategoryAndUni(headText);
  let preEmptyCount = 0;
  let preWsFixes = 0;
  for (const p of allP) {
    const rawP = getParagraphPlainText(p);
    if (!rawP.trim() && !isProtectedPara(p)) {
      preEmptyCount++;
    } else if (/[\u200B-\u200D\uFEFF\u00A0]| {2,}|\s+[,.;:?!) ]|\(\s+/.test(rawP)) {
      preWsFixes++;
    }
  }
  const tableAudit = inspectTables(bodyEl);
  return {
    fileName, wordCount: countWords(allP.map((p) => getParagraphPlainText(p)).join(' ')), paragraphCount: allP.length, hasDetectedCover: coverEnd > 0,
    detectedUniversityId: detected.university?.id,
    detectedUniversityName: detected.university?.name ?? (detected.category === 'nd30' ? 'Nghị định 30/2020/NĐ-CP' : detected.category === 'exam' ? 'Đề thi & Đề cương' : undefined),
    detectedCategory: detected.category,
    frontMatterHeadings, headingsH1, headingsH2, headingsH3, tablesCount: allTbl.length + mdTables, uncaptionedTables,
    overflowingTables: tableAudit.changed,
    tablesNeedingReview: tableAudit.review, tableReviewDetails: tableAudit.details,
    figuresCount: allP.filter(isMediaPara).length, uncaptionedFigures, equationsCount: allP.filter((p) => findAll(p, 'm:oMath').length > 0 || findAll(p, 'w:object').length > 0).length,
    latexInlineConverted, referencesCount,
    liveCitationFieldsDetected: allP.filter((p) => hasLiveFieldCode(p)).length, whitespaceFixes: preWsFixes, emptyParagraphsRemoved: preEmptyCount, sectionBreaksCreated: findAll(bodyEl, 'w:sectPr').length, outlinePreview,
  };
}

export async function formatWordDocument(input: File | string, config: WordFormatterConfig, onProgress?: (pct: number, stepLabel: string) => void): Promise<FormattedWordOutput> {
  onProgress?.(8, 'Đang đọc cấu trúc tài liệu & phân tích bố cục gốc');
  const { zip, fileName, prolog, docEl, bodyEl } = await loadNormalizedZip(input);
  const m = computeMetrics(config), isVi = config.language === 'vi', allRawText = findAll(bodyEl, 'w:p').map((p) => getParagraphPlainText(p)).join(' ');
  const bodyDirectSectPr = findChild(bodyEl, 'w:sectPr');
  const bodyHadLandscape =
    config.preserveLandscape &&
    Boolean(bodyDirectSectPr && findChild(bodyDirectSectPr, 'w:pgSz')?.attrs['w:orient'] === 'landscape');
  if ((config.layoutOnlyMode || config.preserveDocumentContent) && input instanceof File && /\.docx$/i.test(input.name)) {
    onProgress?.(30,'Đang đối chiếu từng đoạn và từng phần với mẫu');
    const styleXml = await zip.file('word/styles.xml')?.async('string');
    const styles = styleXml ? parseXml(styleXml).root : undefined;
    const layout = repair(bodyEl, config, styles);
    const tableAudit = inspectTables(bodyEl);
    const xml = serializeXml({prolog,root:docEl,preserveSpaceAttributes:true});
    onProgress?.(80,'Kiểm tra lại nội dung và định dạng sau sửa');
    const checked = findChild(parseXml(xml).root,'w:body');
    if (!checked || findAll(checked,'w:p').map(p=>getParagraphPlainText(p)).join(' ') !== allRawText || Object.keys(repair(checked,config,styles).changes).length) throw new Error('Không thể xác nhận bản sửa. Vui lòng kiểm tra tài liệu gốc.');
    zip.file('word/document.xml',xml);
    const bytes = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
    const outName = `${fileName.replace(/\.docx$/i, '')}_formatted.docx`;
    const docxFile = new File([bytes as BlobPart], outName, { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
    onProgress?.(100, 'Done');
    return { docxFile, risContent: '', bibContent: '', report: {
      fileName: outName, wordCount: countWords(allRawText), paragraphCount: findAll(bodyEl, 'w:p').length,
      layout, hasDetectedCover: layout.cover, frontMatterHeadings: 0, headingsH1: 0, headingsH2: 0, headingsH3: 0,
      tablesCount: findAll(bodyEl, 'w:tbl').length, uncaptionedTables: 0, overflowingTables: 0, tablesNeedingReview: tableAudit.review, tableReviewDetails: tableAudit.details,
      figuresCount: findAll(bodyEl, 'w:drawing').length, uncaptionedFigures: 0, equationsCount: findAll(bodyEl, 'm:oMath').length,
      latexInlineConverted: 0, referencesCount: 0, liveCitationFieldsDetected: 0, whitespaceFixes: 0,
      emptyParagraphsRemoved: 0, sectionBreaksCreated: 0, outlinePreview: [],
    } };
  }
  onProgress?.(22, 'Đang căn lề, đồng bộ phông chữ & dọn khoảng trắng thừa');
  const p1 = cleanBodyPass1(bodyEl, config, m);
  onProgress?.(38, 'Đang căn chỉnh công thức toán học (Equation / MathType)');
  const p2 = normalizeMathAndEquations(p1.blocks, m, config.normalizeMathAndEquations);
  onProgress?.(54, config.layoutOnlyMode ? 'Đang áp dụng bố cục & phông chữ (giữ nguyên cấu trúc)' : 'Đang phân vùng Trang bìa, Phần mở đầu & gắn Heading 1–3');
  const p3 = config.layoutOnlyMode
    ? { coverBlocks: [], frontBlocks: [], mainBlocks: p1.blocks, outline: [] as Array<{ item: DetectedOutlineItem; bookmark: string; node: XmlElement; isMajorBreak: boolean }>, hasDetectedCover: false, nextBmId: 1 }
    : processCoverFrontMainPass3(p1.blocks, config, m);
  onProgress?.(70, 'Đang chống tràn bảng, lặp tiêu đề & đánh Caption Hình/Bảng');
  const p4Front = processTablesAndFiguresPass4(p3.frontBlocks, config, m, p3.nextBmId);
  const p4Main = processTablesAndFiguresPass4(p3.mainBlocks, config, m, p3.nextBmId + p4Front.tableCaptions.length + p4Front.figureCaptions.length + 10);
  onProgress?.(84, 'Đang sắp xếp Tài liệu tham khảo & dữ liệu trích dẫn');
  const p5 = config.layoutOnlyMode ? { blocks: p4Main.blocks, parsedRefs: [], risContent: '', bibContent: '', liveCitationFieldsDetected: 0 } : processReferencesPass5(p4Main.blocks, config, m);

  onProgress?.(94, 'Đang tạo Mục lục tự động, Danh mục & tách Section Break');
  const allTables = [...p4Front.tableCaptions, ...p4Main.tableCaptions], allFigs = [...p4Front.figureCaptions, ...p4Main.figureCaptions];
  let cumWords = 0;
  for (const b of p5.blocks) {
    const hitH = p3.outline.find((o) => o.node === b);
    if (hitH?.isMajorBreak && cumWords > 0) cumWords = Math.ceil(cumWords / 340) * 340;
    const curPage = 1 + Math.floor(cumWords / 340);
    if (hitH) hitH.item.estPage = curPage;
    const hitT = allTables.find((t) => t.node === b);
    if (hitT) hitT.estPage = curPage;
    const hitF = allFigs.find((f) => f.node === b);
    if (hitF) hitF.estPage = curPage;
    cumWords += b.tag === 'w:tbl' ? 140 + countWords(getParagraphPlainText(b)) : isMediaPara(b) ? 140 : countWords(getParagraphPlainText(b));
  }
  const tocMaxDepth = Math.max(2, Math.min(4, config.maxHeadingDepth || 3));
  const tocSdts: XmlElement[] = [];
  if (config.includeToc && p3.outline.length) tocSdts.push(buildSdtToc(isVi ? 'MỤC LỤC' : 'TABLE OF CONTENTS', `TOC \\o "1-${tocMaxDepth}" \\h \\z \\u`, p3.outline.map((o) => ({ text: o.item.text, bookmark: o.bookmark, level: o.item.level, estPage: o.item.estPage })), m, p4Front.blocks.length > 0));
  if (config.includeListOfTables && allTables.length) tocSdts.push(buildSdtToc(isVi ? 'DANH MỤC BẢNG BIỂU' : 'LIST OF TABLES', 'TOC \\h \\z \\t "TableCaption,1"', allTables.map((t) => ({ ...t, level: 1 })), m, tocSdts.length > 0 || p4Front.blocks.length > 0));
  if (config.includeListOfFigures && allFigs.length) tocSdts.push(buildSdtToc(isVi ? 'DANH MỤC HÌNH ẢNH' : 'LIST OF FIGURES', 'TOC \\h \\z \\t "FigureCaption,1"', allFigs.map((f) => ({ ...f, level: 1 })), m, tocSdts.length > 0 || p4Front.blocks.length > 0));

  const frontWithToc = [...p4Front.blocks, ...tocSdts];
  const relsXml = await zip.file('word/_rels/document.xml.rels')?.async('string'), ctXml = await zip.file('[Content_Types].xml')?.async('string');
  const relParsed = relsXml ? parseXml(relsXml) : { prolog: undefined, root: el('Relationships', { xmlns: 'http://schemas.openxmlformats.org/package/2006/relationships' }) };
  const ctParsed = ctXml ? parseXml(ctXml) : { prolog: undefined, root: el('Types', { xmlns: 'http://schemas.openxmlformats.org/package/2006/content-types' }) };
  const normRelTarget = (t: string) => t.replace(/^\/?word\//i, '').replace(/^\.\//, '');
  const findRel = (target: string, fb: string) =>
    findAll(relParsed.root, 'Relationship').find((r) => normRelTarget(r.attrs.Target || '') === normRelTarget(target))?.attrs.Id || fb;
  const rStyles = findRel('styles.xml', 'rIdAMStyles'), rSettings = findRel('settings.xml', 'rIdAMSettings'), rHdr1 = findRel('header1.xml', 'rIdAMHeader1'), rHdrEmpty = findRel('header_empty.xml', 'rIdAMHeaderEmpty'), rFtr1 = findRel('footer1.xml', 'rIdAMFooter1'), rFtr2 = findRel('footer2.xml', 'rIdAMFooter2'), rFtrEmpty = findRel('footer_empty.xml', 'rIdAMFooterEmpty');
  const hdrText = config.headerText.trim(), isTopCenter = config.pageNumberPosition === 'top_center', showHeader = Boolean(hdrText) || isTopCenter;
  const ftrAlign: 'center' | 'right' = config.pageNumberPosition === 'bottom_right' || config.pageNumberAlign === 'right' ? 'right' : 'center';

  let sectionBreaksCreated = 0;
  const bodyChildren: XmlNode[] = [...p3.coverBlocks];
  if (config.enableSectionBreaks && p3.coverBlocks.length) {
    const coverSect = makeSectPr(m, { type: 'nextPage', headerRef: rHdrEmpty, footerRef: rFtrEmpty });
    const lastCover = bodyChildren[bodyChildren.length - 1];
    if (lastCover && isEl(lastCover) && lastCover.tag === 'w:p') setPPr(ensurePPr(lastCover), coverSect, true);
    else bodyChildren.push(el('w:p', {}, [el('w:pPr', {}, [el('w:spacing', { 'w:before': '0', 'w:after': '0', 'w:line': '20', 'w:lineRule': 'exact' }), coverSect])]));
    sectionBreaksCreated++;
  }
  bodyChildren.push(...frontWithToc);
  if (config.enableSectionBreaks && frontWithToc.length) {
    const romanFront = config.frontMatterNumbering === 'roman';
    const frontSect = makeSectPr(m, {
      type: 'nextPage',
      headerRef: isTopCenter && romanFront ? rHdr1 : rHdrEmpty,
      footerRef: !isTopCenter && romanFront ? rFtr1 : rFtrEmpty,
      fmt: romanFront ? 'lowerRoman' : undefined,
      start: 1,
    });
    const lastFront = bodyChildren[bodyChildren.length - 1];
    if (lastFront && isEl(lastFront) && lastFront.tag === 'w:p') setPPr(ensurePPr(lastFront), frontSect, true);
    else bodyChildren.push(el('w:p', {}, [el('w:pPr', {}, [el('w:spacing', { 'w:before': '0', 'w:after': '0', 'w:line': '20', 'w:lineRule': 'exact' }), frontSect])]));
    sectionBreaksCreated++;
  }
  // Explicitly attach rFtrEmpty when page numbers are top_center so OOXML does NOT inherit Section 2's footer (prevents duplicate top+bottom numbers!)
  const finalSect = makeSectPr(m, {
    headerRef: showHeader ? rHdr1 : rHdrEmpty,
    footerRef: isTopCenter ? rFtrEmpty : rFtr2,
    fmt: 'decimal',
    start: 1,
  });
  if (bodyHadLandscape) {
    const pgSz = findChild(finalSect, 'w:pgSz');
    if (pgSz) { pgSz.attrs['w:w'] = String(m.paperH); pgSz.attrs['w:h'] = String(m.paperW); pgSz.attrs['w:orient'] = 'landscape'; }
  }
  bodyChildren.push(...p5.blocks, finalSect);
  bodyEl.children = bodyChildren;

  zip.file('word/document.xml', serializeXml({ prolog, root: docEl }));
  zip.file('word/styles.xml', buildStylesXml(m));
  zip.file('word/settings.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:settings xmlns:w="${NS.w}"><w:updateFields w:val="true"/></w:settings>`);
  zip.file('word/header_empty.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:hdr xmlns:w="${NS.w}"><w:p/></w:hdr>`);
  zip.file('word/footer_empty.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:ftr xmlns:w="${NS.w}"><w:p/></w:ftr>`);
  zip.file('word/footer1.xml', buildHdrFtrXml('ftr', m, ftrAlign));
  zip.file('word/footer2.xml', buildHdrFtrXml('ftr', m, ftrAlign));
  if (showHeader) {
    const hdrTopCenter = isTopCenter
      ? (hdrText
          ? `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:hdr xmlns:w="${NS.w}"><w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:rPr><w:rFonts w:ascii="${escXml(m.font)}" w:hAnsi="${escXml(m.font)}" w:cs="${escXml(m.font)}"/><w:sz w:val="20"/><w:szCs w:val="20"/></w:rPr><w:t xml:space="preserve">${escXml(hdrText)} · </w:t></w:r><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> PAGE </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:rPr><w:rFonts w:ascii="${escXml(m.font)}" w:hAnsi="${escXml(m.font)}" w:cs="${escXml(m.font)}"/><w:sz w:val="22"/><w:szCs w:val="22"/></w:rPr><w:t>1</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r></w:p></w:hdr>`
          : buildHdrFtrXml('ftr', m, 'center').replace(/<(\/?)w:ftr/g, '<$1w:hdr'))
      : buildHdrFtrXml('hdr', m, ftrAlign, hdrText);
    zip.file('word/header1.xml', hdrTopCenter);
  }

  const relEntries: Array<[string, string, string]> = [
    [rStyles, 'styles', 'styles.xml'],
    [rSettings, 'settings', 'settings.xml'],
    [rHdrEmpty, 'header', 'header_empty.xml'],
    [rFtrEmpty, 'footer', 'footer_empty.xml'],
    [rFtr1, 'footer', 'footer1.xml'],
    [rFtr2, 'footer', 'footer2.xml'],
  ];
  const ctParts: Array<[string, string]> = [
    ['/word/document.xml', 'document.main'],
    ['/word/styles.xml', 'styles'],
    ['/word/settings.xml', 'settings'],
    ['/word/header_empty.xml', 'header'],
    ['/word/footer_empty.xml', 'footer'],
    ['/word/footer1.xml', 'footer'],
    ['/word/footer2.xml', 'footer'],
  ];
  if (showHeader) { relEntries.push([rHdr1, 'header', 'header1.xml']); ctParts.push(['/word/header1.xml', 'header']); }
  if (config.citationTool === 'word_endnote_xml' && p5.parsedRefs.length) {
    zip.file('customXml/item1.xml', buildWordSourcesCustomXml(p5.parsedRefs));
    zip.file('customXml/itemProps1.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<ds:datastoreItem ds:itemID="{B6A7F4A1-8E91-4E53-9C4D-101010101010}" xmlns:ds="http://schemas.openxmlformats.org/officeDocument/2006/customXml"><ds:schemaRefs><ds:schemaRef ds:uri="http://schemas.openxmlformats.org/officeDocument/2006/bibliography"/></ds:schemaRefs></ds:datastoreItem>`);
    zip.file('customXml/_rels/item1.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${NS.r}/customXmlProps" Target="itemProps1.xml"/></Relationships>`);
    relEntries.push(['rIdAMCustomXml1', 'customXml', '../customXml/item1.xml']);
    ctParts.push(['/customXml/itemProps1.xml', 'customXmlProperties']);
  }
  for (const [id, type, target] of relEntries) {
    const dup = findAll(relParsed.root, 'Relationship').find((r) => normRelTarget(r.attrs.Target || '') === normRelTarget(target));
    if (dup) dup.attrs.Id = id; else relParsed.root.children.push(el('Relationship', { Id: id, Type: `${NS.r}/${type}`, Target: target }));
  }
  for (const [part, kind] of ctParts) {
    const ct = kind === 'customXmlProperties' ? 'application/vnd.openxmlformats-officedocument.customXmlProperties+xml' : `application/vnd.openxmlformats-officedocument.wordprocessingml.${kind}+xml`;
    if (!findAll(ctParsed.root, 'Override').some((n) => n.attrs.PartName === part)) ctParsed.root.children.push(el('Override', { PartName: part, ContentType: ct }));
  }
  zip.file('word/_rels/document.xml.rels', serializeXml(relParsed));
  zip.file('[Content_Types].xml', serializeXml(ctParsed));

  const bytes = await zip.generateAsync({ type: 'uint8array' }), outName = `${fileName.replace(/\.(docx|txt|md)$/i, '')}_formatted.docx`;
  const docxFile = new File([bytes as BlobPart], outName, { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
  onProgress?.(100, 'Done');
  const outlinePreview = p3.outline.map((o) => o.item);
  const tableAudit = inspectTables(bodyEl);
  return {
    docxFile, risContent: p5.risContent, bibContent: p5.bibContent,
    report: {
      fileName: outName, wordCount: countWords(allRawText), paragraphCount: findAll(bodyEl, 'w:p').length, hasDetectedCover: p3.hasDetectedCover,
      frontMatterHeadings: outlinePreview.filter((o) => o.zone === 'front').length, headingsH1: outlinePreview.filter((o) => o.level === 1).length, headingsH2: outlinePreview.filter((o) => o.level === 2).length, headingsH3: outlinePreview.filter((o) => o.level === 3).length,
      tablesCount: p4Front.tablesCount + p4Main.tablesCount, uncaptionedTables: p4Front.uncaptionedTables + p4Main.uncaptionedTables, overflowingTables: p4Front.overflowFixed + p4Main.overflowFixed, tablesNeedingReview: tableAudit.review, tableReviewDetails: tableAudit.details,
      figuresCount: p4Front.figuresCount + p4Main.figuresCount, uncaptionedFigures: p4Front.uncaptionedFigures + p4Main.uncaptionedFigures,
      equationsCount: p2.equationsCount, latexInlineConverted: p2.latexInlineConverted, referencesCount: p5.parsedRefs.length, liveCitationFieldsDetected: p5.liveCitationFieldsDetected,
      whitespaceFixes: p1.whitespaceFixes, emptyParagraphsRemoved: p1.emptyParagraphsRemoved, sectionBreaksCreated, outlinePreview,
    },
  };
}
