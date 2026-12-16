import fontkit from "@pdf-lib/fontkit";
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFFont,
  PDFImage,
  PDFName,
  PDFNumber,
  PDFPage,
  PDFString,
  StandardFonts,
  appendBezierCurve,
  closePath,
  fill,
  lineTo,
  moveTo,
  popGraphicsState,
  pushGraphicsState,
  rectangle,
  rgb,
  setFillingRgbColor,
  setGraphicsState,
} from "pdf-lib";

// ============================================================================
// EXACT CONSTANTS & COLORS FROM turnitin-report-gen (pdf_common.py,
// build_report.py, build_ai_report.py) — DO NOT ALTER STRUCTURE
// ============================================================================

const LETTER: [number, number] = [612.0, 792.0];
const M = 36.0;
const LEFT = 72.0;

const C_TEXT = "#191919";
const C_BODY = "#2D2D2D";
const C_SECOND = "#636363";
const C_DIV = "#CCCCCC";
const C_CARD = "#F8F8F8";
const C_INFO = "#D0E8F9";

const PALETTE: Array<[string, string]> = [
  ["#CB1476", "#FEDCE7"],
  ["#225EC6", "#D6E5FB"],
  ["#007546", "#C1ECDF"],
  ["#7533E7", "#ECDFFE"],
];

const GROUP_COLORS = ["#F86270", "#F68E49", "#F4E4AA", "#C1ECDF"];

const GROUP_DEFS: Array<{
  code: string;
  title: string;
  description: string;
  color: string;
}> = [
  {
    code: "not_cited_or_quoted",
    title: "Not Cited or Quoted",
    description: "Matches with neither in-text citation nor quotation marks",
    color: "#F86371",
  },
  {
    code: "missing_quotations",
    title: "Missing Quotations",
    description: "Matches that are still very similar to source material",
    color: "#F68E49",
  },
  {
    code: "missing_citation",
    title: "Missing Citation",
    description: "Matches that have quotation marks, but no in-text citation",
    color: "#F4E4AA",
  },
  {
    code: "cited_and_quoted",
    title: "Cited and Quoted",
    description: "Matches with both in-text citation and quotation marks",
    color: "#C1ECDF",
  },
];

const MARGIN_BADGE_COLS = [7.48, 27.42, 47.36] as const;
const MARGIN_PILL_W = 17.72;
const MARGIN_PILL_H = 15.51;

const MG_ICON_LAYOUT: Array<[number, number, number, number]> = [
  [3.0, 3.0, 5.5, 6.0],
  [3.5, 4.0, 5.5, 3.5],
  [3.0, 4.0, 6.0, 4.0],
  [3.0, 3.0, 5.5, 6.0],
];

const CAT_ICON_LAYOUT: Array<[number, number, number, number]> = [
  [322.0, -2.0, 8.5, 8.5],
  [322.0, -0.5, 9.0, 6.5],
  [323.0, -0.5, 6.5, 6.5],
];

const AI_CIRCLE_COLOR = "#52C7DB";
const AI_HIGHLIGHT_COLOR = "#52C6DA";
const AI_REVISED_CIRCLE_COLOR = "#8942E5";
const AI_REVISED_HIGHLIGHT_COLOR = "#DFC5FE";

const DISCLAIMER_TEXT =
  "Our AI writing assessment is designed to help educators identify text that might be " +
  "prepared by a generative AI tool. Our AI writing assessment may not always be accurate " +
  "(it may misidentify writing that is likely human generated as AI generated and likely AI " +
  "generated as human generated) so it should not be used as the sole basis for adverse " +
  "actions against a student. It takes further scrutiny and human judgment in conjunction with " +
  "an organization's application of its specific academic policies to determine whether any " +
  "academic misconduct has occurred.";

const CAUTION_TEXT =
  "It is essential to understand the limitations of AI detection before making decisions " +
  "about a student\u2019s work. We encourage you to learn more about Turnitin\u2019s AI detection " +
  "capabilities before using the tool.";

// ============================================================================
// PUBLIC INTERFACES FOR RICH DOCUMENT BLOCKS & REPORT DATA
// ============================================================================

export type RichDocBlockKind = "p" | "h" | "toc" | "tochead" | "tbl";

export interface RichDocBlock {
  block_idx: number;
  kind: RichDocBlockKind;
  text: string;
  words: string[];
  level?: number;
  isBold?: boolean;
  isItalic?: boolean;
  isReference?: boolean;
  align?: "left" | "center" | "right" | "justify" | "toc";
  /** For kind === "tbl" */
  rows?: string[][];
  tableHeaderRows?: number;
  /** Per-cell [wordStart, wordEnd] offsets into `words` for table highlighting */
  tableCellWordRanges?: Array<Array<[number, number]>>;
}

export interface PdfSimilaritySpan {
  blockIdx: number;
  wordStart: number;
  wordEnd: number;
  sourceIdx: number;
  groupKey?: string;
}

export interface PdfAiSpan {
  blockIdx: number;
  wordStart: number;
  wordEnd: number;
  label: "ai_only" | "ai_revised";
}

export interface PdfSourceSummary {
  index: number;
  name: string;
  category: "Internet" | "Publication" | "Submitted works";
  pct: number;
  matchedWords?: number;
  url?: string;
}

export interface PdfMatchGroupSummary {
  code: string;
  count: number;
  pct: number;
}

export interface PdfIntegrityFlag {
  flag_type: string;
  count: number;
  description: string;
  suspect_chars?: number;
  page_count?: number;
}

export interface PdfAssetLoader {
  loadFont: (fileName: string) => Promise<Uint8Array>;
  loadPng: (fileName: string) => Promise<Uint8Array | null>;
}

export interface TurnitinPdfInput {
  type: "similarity" | "ai";
  fileName: string;
  fileSizeBytes: number;
  authorTitle: string;
  submissionId: string;
  submissionDate: string;
  downloadDate: string;
  tags?: string[];
  blocks: RichDocBlock[];
  // Similarity data
  overallSimilarityPct: number;
  sources: PdfSourceSummary[];
  categories: Array<{ label: string; pct: number }>;
  matchGroups: PdfMatchGroupSummary[];
  integrityFlags: PdfIntegrityFlag[];
  similaritySpans: PdfSimilaritySpan[];
  // AI data
  aiDetectedPct: number | null;
  aiOnlyPct?: number;
  aiRevisedPct?: number;
  aiQualifyingWords: number;
  aiBelowThreshold?: boolean;
  aiLowScoreMasked?: boolean;
  aiSpans: PdfAiSpan[];
  assetLoader?: PdfAssetLoader;
}

// ============================================================================
// ASSET CACHE (BROWSER STATIC CDN DEFAULT + OPTIONAL NODE FS LOADER)
// ============================================================================

const browserFontBytesCache = new Map<string, Uint8Array>();
const browserPngBytesCache = new Map<string, Uint8Array | null>();

const DEFAULT_BROWSER_ASSET_LOADER: PdfAssetLoader = {
  async loadFont(fileName: string): Promise<Uint8Array> {
    const cached = browserFontBytesCache.get(fileName);
    if (cached) return cached;
    const res = await fetch(`/fonts/report/${fileName}`);
    if (!res.ok) {
      throw new Error(`Không thể tải font báo cáo PDF (${fileName}).`);
    }
    const bytes = new Uint8Array(await res.arrayBuffer());
    browserFontBytesCache.set(fileName, bytes);
    return bytes;
  },
  async loadPng(fileName: string): Promise<Uint8Array | null> {
    if (browserPngBytesCache.has(fileName)) {
      return browserPngBytesCache.get(fileName) ?? null;
    }
    try {
      const res = await fetch(`/report-assets/${fileName}`);
      if (!res.ok) {
        browserPngBytesCache.set(fileName, null);
        return null;
      }
      const bytes = new Uint8Array(await res.arrayBuffer());
      browserPngBytesCache.set(fileName, bytes);
      return bytes;
    } catch {
      browserPngBytesCache.set(fileName, null);
      return null;
    }
  },
};

// ============================================================================
// FONT BUNDLE, COLOR, WINANSI FALLBACK & VECTOR PRIMITIVES
// ============================================================================

interface FontBundle {
  lexendMedium: PDFFont;
  lexendSemiBold: PDFFont;
  noto: PDFFont;
  notoSemiBold: PDFFont;
  bodyReg: PDFFont;
  bodyBold: PDFFont;
  bodyItalic: PDFFont;
  bodyBoldItalic: PDFFont;
}

interface ImageBundle {
  logo: PDFImage | null;
  tags: Array<PDFImage | null>;
  mgIcons: Array<PDFImage | null>;
  catIcons: Array<PDFImage | null>;
  flagIcon: PDFImage | null;
  aiGroupIcon: PDFImage | null;
}

function hexRgb(hex: string) {
  const clean = (hex || "#191919").replace(/^#/, "").trim();
  const full =
    clean.length === 3
      ? clean
          .split("")
          .map((c) => c + c)
          .join("")
      : clean.padEnd(6, "0").slice(0, 6);
  const r = parseInt(full.slice(0, 2), 16) / 255;
  const g = parseInt(full.slice(2, 4), 16) / 255;
  const b = parseInt(full.slice(4, 6), 16) / 255;
  return rgb(
    Number.isFinite(r) ? r : 0.1,
    Number.isFinite(g) ? g : 0.1,
    Number.isFinite(b) ? b : 0.1
  );
}

function hexRgbTuple(hex: string): [number, number, number] {
  const clean = (hex || "#191919").replace(/^#/, "").trim();
  const full =
    clean.length === 3
      ? clean
          .split("")
          .map((c) => c + c)
          .join("")
      : clean.padEnd(6, "0").slice(0, 6);
  const r = parseInt(full.slice(0, 2), 16) / 255;
  const g = parseInt(full.slice(2, 4), 16) / 255;
  const b = parseInt(full.slice(4, 6), 16) / 255;
  return [
    Number.isFinite(r) ? r : 0.1,
    Number.isFinite(g) ? g : 0.1,
    Number.isFinite(b) ? b : 0.1,
  ];
}

const WINANSI_EXTRAS = new Set([
  0x2013, 0x2014, 0x2018, 0x2019, 0x201a, 0x201c, 0x201d, 0x201e,
  0x2020, 0x2021, 0x2022, 0x2026, 0x2030, 0x2039, 0x203a, 0x20ac,
  0x2122, 0x0152, 0x0153, 0x0160, 0x0161, 0x0178, 0x017d, 0x017e,
  0x0192, 0x02c6, 0x02dc,
]);

function isWinAnsiCode(code: number): boolean {
  return (
    (code >= 0x20 && code <= 0x7e) ||
    (code >= 0xa0 && code <= 0xff) ||
    WINANSI_EXTRAS.has(code)
  );
}

function isStandardTimesFont(font: PDFFont, fonts: FontBundle): boolean {
  return (
    font === fonts.bodyReg ||
    font === fonts.bodyBold ||
    font === fonts.bodyItalic ||
    font === fonts.bodyBoldItalic
  );
}

function cleanStr(text: string): string {
  return String(text || "")
    .normalize("NFC")
    .replace(/[\r\t\u0000-\u0008\u000B-\u001F\u007F\u200B-\u200D\uFEFF\u2060]/g, " ");
}

function splitFontRuns(
  text: string,
  primary: PDFFont,
  fonts: FontBundle
): Array<{ font: PDFFont; text: string }> {
  const norm = cleanStr(text);
  if (!norm) return [];

  const primaryIsStd = isStandardTimesFont(primary, fonts);
  const fallback =
    primary === fonts.bodyBold || primary === fonts.bodyBoldItalic
      ? fonts.notoSemiBold
      : fonts.noto;

  if (!primaryIsStd) {
    // Embedded TTF (Lexend / NotoSans) supports Latin + Vietnamese natively
    return [{ font: primary, text: norm }];
  }

  // Check fast path: pure WinAnsi
  let allWinAnsi = true;
  for (let i = 0; i < norm.length; i += 1) {
    if (!isWinAnsiCode(norm.charCodeAt(i))) {
      allWinAnsi = false;
      break;
    }
  }
  if (allWinAnsi) {
    return [{ font: primary, text: norm }];
  }

  // If the text contains Vietnamese / Latin-Extended letters, render the whole
  // segment in NotoSans so diacritics and base letters keep uniform typography.
  if (/[\u0100-\u024F\u1E00-\u1EFF]/.test(norm)) {
    return [{ font: fallback, text: norm }];
  }

  const runs: Array<{ font: PDFFont; text: string }> = [];
  let buf = "";
  let curFont = primary;

  for (const ch of norm) {
    const cp = ch.codePointAt(0) ?? 32;
    const f = ch === " " || isWinAnsiCode(cp) ? primary : fallback;
    if (f !== curFont && buf) {
      runs.push({ font: curFont, text: buf });
      buf = "";
    }
    curFont = f;
    buf += ch;
  }
  if (buf) runs.push({ font: curFont, text: buf });
  return runs;
}

function safeWidthSingle(font: PDFFont, text: string, size: number): number {
  try {
    return font.widthOfTextAtSize(text, size);
  } catch {
    const ascii = text.replace(/[^\x20-\x7E]/g, " ");
    try {
      return font.widthOfTextAtSize(ascii, size);
    } catch {
      return ascii.length * size * 0.5;
    }
  }
}

function sw(text: string, font: PDFFont, size: number, fonts: FontBundle): number {
  const runs = splitFontRuns(text, font, fonts);
  let total = 0;
  for (const r of runs) {
    total += safeWidthSingle(r.font, r.text, size);
  }
  return total;
}

function drawStrSafe(
  page: PDFPage,
  x: number,
  y: number,
  text: string,
  font: PDFFont,
  size: number,
  colorHex: string,
  fonts: FontBundle
): void {
  const runs = splitFontRuns(text, font, fonts);
  if (runs.length === 0) return;
  const col = hexRgb(colorHex);
  let cx = x;
  for (const r of runs) {
    try {
      page.drawText(r.text, { x: cx, y, size, font: r.font, color: col });
      if (runs.length > 1) cx += safeWidthSingle(r.font, r.text, size);
    } catch {
      const stripped = r.text.replace(/[^\x20-\x7E\u00A0-\u024F\u1E00-\u1EFF]/g, " ");
      try {
        page.drawText(stripped, { x: cx, y, size, font: fonts.noto, color: col });
        if (runs.length > 1) cx += safeWidthSingle(fonts.noto, stripped, size);
      } catch {
        // Ignore unrenderable symbol glyph
      }
    }
  }
}

function drawRightStrSafe(
  page: PDFPage,
  rightX: number,
  y: number,
  text: string,
  font: PDFFont,
  size: number,
  colorHex: string,
  fonts: FontBundle
): void {
  const w = sw(text, font, size, fonts);
  drawStrSafe(page, rightX - w, y, text, font, size, colorHex, fonts);
}

function drawCenteredStrSafe(
  page: PDFPage,
  centerX: number,
  y: number,
  text: string,
  font: PDFFont,
  size: number,
  colorHex: string,
  fonts: FontBundle
): void {
  const w = sw(text, font, size, fonts);
  drawStrSafe(page, centerX - w / 2, y, text, font, size, colorHex, fonts);
}

function drawRule(
  page: PDFPage,
  x1: number,
  x2: number,
  y: number,
  thickness = 0.5,
  colorHex = C_DIV
): void {
  page.drawLine({
    start: { x: x1, y },
    end: { x: x2, y },
    thickness,
    color: hexRgb(colorHex),
  });
}

function drawFilledRoundRect(
  page: PDFPage,
  x: number,
  y: number,
  w: number,
  h: number,
  radius: number,
  fillHex: string
): void {
  const r = Math.max(0, Math.min(radius, w / 2, h / 2));
  const k = r * 0.5522847498;
  const [cr, cg, cb] = hexRgbTuple(fillHex);

  page.pushOperators(
    pushGraphicsState(),
    setFillingRgbColor(cr, cg, cb),
    moveTo(x + r, y),
    lineTo(x + w - r, y),
    appendBezierCurve(x + w - r + k, y, x + w, y + r - k, x + w, y + r),
    lineTo(x + w, y + h - r),
    appendBezierCurve(
      x + w,
      y + h - r + k,
      x + w - r + k,
      y + h,
      x + w - r,
      y + h
    ),
    lineTo(x + r, y + h),
    appendBezierCurve(x + r - k, y + h, x, y + h - r + k, x, y + h - r),
    lineTo(x, y + r),
    appendBezierCurve(x, y + r - k, x + r - k, y, x + r, y),
    closePath(),
    fill(),
    popGraphicsState()
  );
}

function splitLongToken(
  word: string,
  font: PDFFont,
  size: number,
  maxWidth: number,
  fonts: FontBundle
): string[] {
  if (sw(word, font, size, fonts) <= maxWidth) return [word];
  const parts = word.split(/([/\-?&=._])/).filter(Boolean);
  const chunks: string[] = [];
  let buf = "";
  for (const part of parts) {
    if (sw(buf + part, font, size, fonts) <= maxWidth) {
      buf += part;
    } else {
      if (buf) {
        chunks.push(buf);
        buf = "";
      }
      if (sw(part, font, size, fonts) <= maxWidth) {
        buf = part;
      } else {
        for (const ch of part) {
          if (buf && sw(buf + ch, font, size, fonts) > maxWidth) {
            chunks.push(buf);
            buf = ch;
          } else {
            buf += ch;
          }
        }
      }
    }
  }
  if (buf) chunks.push(buf);
  return chunks.length > 0 ? chunks : [word];
}

function wrapWords(
  words: string[],
  font: PDFFont,
  size: number,
  maxWidth: number,
  fonts: FontBundle
): string[][] {
  const lines: string[][] = [];
  let cur: string[] = [];
  let curW = 0;
  const sp = sw(" ", font, size, fonts);
  for (const rawWord of words) {
    for (const word of splitLongToken(rawWord, font, size, maxWidth, fonts)) {
      const w = sw(word, font, size, fonts);
      const add = cur.length === 0 ? w : curW + sp + w;
      if (cur.length > 0 && add > maxWidth) {
        lines.push(cur);
        cur = [word];
        curW = w;
      } else {
        cur.push(word);
        curW = add;
      }
    }
  }
  if (cur.length > 0) lines.push(cur);
  return lines;
}

function wrapWordsWithIndices(
  words: string[],
  font: PDFFont,
  size: number,
  maxWidth: number,
  fonts: FontBundle
): Array<{ words: string[]; wStart: number; wEnd: number }> {
  const lines: Array<{ words: string[]; wStart: number; wEnd: number }> = [];
  let cur: string[] = [];
  let curW = 0;
  let lineWs = 0;
  let lastOrigIdx = 0;
  const sp = sw(" ", font, size, fonts);

  for (let idx = 0; idx < words.length; idx += 1) {
    const rawWord = words[idx];
    const pieces = splitLongToken(rawWord, font, size, maxWidth, fonts);
    for (let pIdx = 0; pIdx < pieces.length; pIdx += 1) {
      const piece = pieces[pIdx];
      const pw = sw(piece, font, size, fonts);
      const gapW = cur.length > 0 && pIdx === 0 ? sp : 0;
      const add = cur.length === 0 ? pw : curW + gapW + pw;
      if (cur.length > 0 && add > maxWidth) {
        lines.push({ words: cur, wStart: lineWs, wEnd: lastOrigIdx + 1 });
        cur = [piece];
        curW = pw;
        lineWs = idx;
        lastOrigIdx = idx;
      } else {
        if (pIdx > 0 && cur.length > 0) {
          cur[cur.length - 1] += piece;
        } else {
          cur.push(piece);
        }
        curW = add;
        lastOrigIdx = idx;
      }
    }
  }
  if (cur.length > 0) {
    lines.push({ words: cur, wStart: lineWs, wEnd: words.length });
  }
  return lines;
}

function truncateText(
  name: string,
  font: PDFFont,
  size: number,
  maxWidth: number,
  fonts: FontBundle
): string {
  const clean = cleanStr(name);
  if (sw(clean, font, size, fonts) <= maxWidth) return clean;
  let out = clean;
  while (out.length > 0 && sw(`${out}…`, font, size, fonts) > maxWidth) {
    out = out.slice(0, -1);
  }
  return out !== clean ? `${out}…` : clean;
}

function sanitizeCoverFilename(fileName: string): string {
  const base = (fileName || "Document.docx").split(/[\\/]/).pop() || "Document.docx";
  const asciiFold = (s: string) =>
    s
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/đ/g, "d")
      .replace(/Đ/g, "D")
      .replace(/[^\w.-]+/g, "_")
      .replace(/_+/g, "_")
      .replace(/^_|_$/g, "");
  const dotIdx = base.lastIndexOf(".");
  if (dotIdx <= 0) return asciiFold(base) || "Document";
  const stem = asciiFold(base.slice(0, dotIdx)) || "Document";
  const ext = base.slice(dotIdx).replace(/[^\w.]+/g, "");
  return `${stem}${ext}`;
}

function addUriLinkAnnotation(
  pdfDoc: PDFDocument,
  page: PDFPage,
  rect: [number, number, number, number],
  uri: string
): void {
  const cleanUri = uri.trim();
  if (!/^https?:\/\//i.test(cleanUri)) return;
  const linkDict = pdfDoc.context.obj({
    Type: PDFName.of("Annot"),
    Subtype: PDFName.of("Link"),
    Rect: rect,
    Border: [0, 0, 0],
    A: {
      Type: PDFName.of("Action"),
      S: PDFName.of("URI"),
      URI: PDFString.of(cleanUri),
    },
  });
  const linkRef = pdfDoc.context.register(linkDict);
  const existing = page.node.lookup(PDFName.of("Annots"));
  if (existing instanceof PDFArray) {
    existing.push(linkRef);
  } else {
    page.node.set(PDFName.of("Annots"), pdfDoc.context.obj([linkRef]));
  }
}

// ============================================================================
// EXT-GSTATE MULTIPLY BLEND REGISTRATION (0.4 AI / 0.8 SIM)
// ============================================================================

interface MultiplyGStates {
  aiName: string;
  simName: string;
  aiRef: ReturnType<PDFDocument["context"]["register"]>;
  simRef: ReturnType<PDFDocument["context"]["register"]>;
}

function createMultiplyGStates(pdfDoc: PDFDocument): MultiplyGStates {
  const aiDict = pdfDoc.context.obj({
    Type: PDFName.of("ExtGState"),
    BM: PDFName.of("Multiply"),
    ca: PDFNumber.of(0.4),
    CA: PDFNumber.of(0.4),
  });
  const simDict = pdfDoc.context.obj({
    Type: PDFName.of("ExtGState"),
    BM: PDFName.of("Multiply"),
    ca: PDFNumber.of(0.8),
    CA: PDFNumber.of(0.8),
  });
  return {
    aiName: "GS_AI_MUL",
    simName: "GS_SIM_MUL",
    aiRef: pdfDoc.context.register(aiDict),
    simRef: pdfDoc.context.register(simDict),
  };
}

function attachMultiplyGStatesToPage(
  pdfDoc: PDFDocument,
  page: PDFPage,
  gs: MultiplyGStates
): void {
  let resources = page.node.lookup(PDFName.of("Resources"));
  if (!(resources instanceof PDFDict)) {
    resources = pdfDoc.context.obj({});
    page.node.set(PDFName.of("Resources"), resources);
  }
  let extGState = (resources as PDFDict).lookup(PDFName.of("ExtGState"));
  if (!(extGState instanceof PDFDict)) {
    extGState = pdfDoc.context.obj({});
    (resources as PDFDict).set(PDFName.of("ExtGState"), extGState);
  }
  (extGState as PDFDict).set(PDFName.of(gs.aiName), gs.aiRef);
  (extGState as PDFDict).set(PDFName.of(gs.simName), gs.simRef);
}

// ============================================================================
// CHROME & COVER PAGE (EXACT pdf_common.py)
// ============================================================================

function drawChrome(
  page: PDFPage,
  pageNo: number,
  total: number,
  label: string,
  submissionId: string,
  w: number,
  h: number,
  fonts: FontBundle,
  images: ImageBundle
): void {
  const size = 6.0;
  const logoW = 55.0;
  const logoH = 16.5;
  if (images.logo) {
    page.drawImage(images.logo, { x: M, y: h - 40.5, width: logoW, height: logoH });
    page.drawImage(images.logo, { x: M, y: 27.5, width: logoW, height: logoH });
  }
  const leftTxt = `Page ${pageNo} of ${total} - ${label}`;
  const rightTxt = `Submission ID ${submissionId}`;
  drawStrSafe(page, 107, h - 34.0, leftTxt, fonts.noto, size, C_TEXT, fonts);
  drawRightStrSafe(page, w - M, h - 34.0, rightTxt, fonts.noto, size, C_TEXT, fonts);
  drawStrSafe(page, 107, 34.0, leftTxt, fonts.noto, size, C_TEXT, fonts);
  drawRightStrSafe(page, w - M, 34.0, rightTxt, fonts.noto, size, C_TEXT, fonts);
}

function drawCoverPage(
  page: PDFPage,
  params: {
    authorTitle: string;
    fileName: string;
    fileSize: string;
    submissionId: string;
    submissionDate: string;
    downloadDate: string;
    pages: number;
    words: number;
    chars: number;
    tags: string[];
  },
  fonts: FontBundle,
  images: ImageBundle
): void {
  const dispAuthor = truncateText(
    params.authorTitle || "Student Submission",
    fonts.lexendSemiBold,
    20,
    540.0,
    fonts
  );
  drawStrSafe(page, M, 468.0, dispAuthor, fonts.lexendSemiBold, 20, C_TEXT, fonts);

  const dispName = truncateText(params.fileName, fonts.lexendMedium, 17.0, 540.0, fonts);
  drawStrSafe(page, M, 438.0, dispName, fonts.lexendMedium, 17.0, C_TEXT, fonts);

  const tagList = params.tags.length > 0 ? params.tags : ["Essay", "Academic Writing", "English"];
  tagList.slice(0, 3).forEach((tag, i) => {
    const icon = images.tags[i];
    if (icon) {
      page.drawImage(icon, {
        x: 36.0,
        y: 415.0 - i * 16.0,
        width: 12.0,
        height: 12.0,
      });
    }
    drawStrSafe(
      page,
      56.0,
      418.0 - i * 16.0,
      truncateText(tag, fonts.noto, 8, 520.0, fonts),
      fonts.noto,
      8,
      C_SECOND,
      fonts
    );
  });

  drawRule(page, M, 576, 367, 0.5);
  drawStrSafe(page, M, 338.0, "Document Details", fonts.notoSemiBold, 10, C_TEXT, fonts);

  const detailsName = sanitizeCoverFilename(params.fileName);
  const rows: Array<[string, string]> = [
    ["Submission ID", params.submissionId],
    ["Submission Date", params.submissionDate],
    ["Download Date", params.downloadDate],
    ["File Name", truncateText(detailsName, fonts.notoSemiBold, 7, 340, fonts)],
    ["File Size", params.fileSize],
  ];
  let y = 312.0;
  for (const [label, value] of rows) {
    drawStrSafe(page, M, y, label, fonts.notoSemiBold, 7, C_SECOND, fonts);
    drawStrSafe(page, M, y - 14.0, value, fonts.notoSemiBold, 7, C_TEXT, fonts);
    y -= 36.0;
  }

  page.drawRectangle({
    x: 403,
    y: 244,
    width: 89,
    height: 78,
    color: hexRgb(C_CARD),
  });
  drawStrSafe(page, 415, 300.0, `${params.pages} Pages`, fonts.notoSemiBold, 7, C_TEXT, fonts);
  drawStrSafe(
    page,
    415,
    278.0,
    `${params.words.toLocaleString("en-US")} Words`,
    fonts.notoSemiBold,
    7,
    C_TEXT,
    fonts
  );
  drawStrSafe(
    page,
    415,
    256.0,
    `${params.chars.toLocaleString("en-US")} Characters`,
    fonts.notoSemiBold,
    7,
    C_TEXT,
    fonts
  );
}

// ============================================================================
// SIMILARITY OVERVIEW & TOP SOURCES PAGES (EXACT build_report.py)
// ============================================================================

function drawMatchGroupsAndCategories(
  page: PDFPage,
  matchGroups: PdfMatchGroupSummary[],
  categories: Array<{ label: string; pct: number }>,
  startY: number,
  fonts: FontBundle,
  images: ImageBundle
): void {
  const byCode = new Map(matchGroups.map((g) => [g.code, g]));
  let y = startY;
  GROUP_DEFS.forEach((def, gi) => {
    const rec = byCode.get(def.code);
    const cnt = rec?.count ?? 0;
    const pct = rec?.pct ?? 0;
    const gColor = def.color || GROUP_COLORS[gi];
    const yBot = y - 4.0;

    drawFilledRoundRect(page, M, yBot, 12.5, 12.0, 6.0, gColor);
    const mgIcon = images.mgIcons[gi];
    if (mgIcon) {
      const [dx, dy, iw, ih] = MG_ICON_LAYOUT[Math.min(gi, MG_ICON_LAYOUT.length - 1)];
      page.drawImage(mgIcon, { x: M + dx, y: yBot + dy, width: iw, height: ih });
    }

    const cntStr = String(cnt);
    drawStrSafe(page, 53.0, y, cntStr, fonts.notoSemiBold, 7, C_TEXT, fonts);
    const xLbl = 53.0 + sw(cntStr, fonts.notoSemiBold, 7, fonts) + 3.0;
    drawStrSafe(page, xLbl, y, `${def.title}  ${pct}%`, fonts.noto, 7, C_TEXT, fonts);
    drawStrSafe(page, 53.0, y - 10.0, def.description, fonts.noto, 7, C_SECOND, fonts);
    y -= 25.0;
  });

  const normalizedCats: Array<{ label: string; pct: number }> = [
    {
      label: "Internet sources",
      pct: categories.find((c) => /internet/i.test(c.label))?.pct ?? 0,
    },
    {
      label: "Publications",
      pct: categories.find((c) => /pub/i.test(c.label))?.pct ?? 0,
    },
    {
      label: "Submitted works (Student Papers)",
      pct: categories.find((c) => /submit|student/i.test(c.label))?.pct ?? 0,
    },
  ];

  let ty = startY;
  normalizedCats.forEach((cat, ci) => {
    drawStrSafe(page, 298.5, ty, `${cat.pct}%`, fonts.noto, 7, C_TEXT, fonts);
    const icon = images.catIcons[ci];
    if (icon) {
      const [ix, dy, iw, ih] = CAT_ICON_LAYOUT[Math.min(ci, CAT_ICON_LAYOUT.length - 1)];
      page.drawImage(icon, { x: ix, y: ty + dy, width: iw, height: ih });
    }
    drawStrSafe(page, 336.0, ty, cat.label, fonts.noto, 7, C_TEXT, fonts);
    ty -= 14.0;
  });
}

function drawSimilarityOverview(
  page: PDFPage,
  input: TurnitinPdfInput,
  fonts: FontBundle,
  images: ImageBundle
): void {
  drawStrSafe(
    page,
    M,
    720.0,
    `${input.overallSimilarityPct}% Overall Similarity`,
    fonts.lexendMedium,
    17,
    C_TEXT,
    fonts
  );
  drawStrSafe(
    page,
    M,
    704.5,
    "The combined total of all matches, including overlapping sources, for each database.",
    fonts.noto,
    7,
    C_SECOND,
    fonts
  );
  drawStrSafe(page, M, 680.5, "Match Groups", fonts.notoSemiBold, 10, C_TEXT, fonts);
  drawStrSafe(page, 298.5, 680.5, "Top Sources", fonts.notoSemiBold, 10, C_TEXT, fonts);

  drawMatchGroupsAndCategories(
    page,
    input.matchGroups,
    input.categories,
    660.5,
    fonts,
    images
  );

  drawRule(page, M, 576, 562, 0.5);
  drawStrSafe(page, M, 540.5, "Integrity Flags", fonts.notoSemiBold, 10, C_TEXT, fonts);

  if (!input.integrityFlags || input.integrityFlags.length === 0) {
    drawStrSafe(
      page,
      M,
      526.5,
      "No integrity flags for review",
      fonts.notoSemiBold,
      7,
      C_TEXT,
      fonts
    );
  } else {
    const totalFlags = input.integrityFlags.length;
    const lbl = totalFlags === 1 ? "Integrity Flag for Review" : "Integrity Flags for Review";
    drawStrSafe(
      page,
      M,
      526.5,
      `${totalFlags} ${lbl}`,
      fonts.notoSemiBold,
      7,
      C_TEXT,
      fonts
    );
    let fy = 511.5;
    for (const fl of input.integrityFlags.slice(0, 4)) {
      if (images.flagIcon) {
        page.drawImage(images.flagIcon, {
          x: M + 3.0,
          y: fy - 3.5,
          width: 7.5,
          height: 8.5,
        });
      }
      drawStrSafe(page, 56.0, fy, fl.flag_type, fonts.notoSemiBold, 7, C_TEXT, fonts);
      const pgCnt = fl.page_count || 1;
      const pgLbl = pgCnt === 1 ? "page" : "pages";
      const sChars = fl.suspect_chars || 0;
      const cntLine =
        sChars > 0
          ? `${sChars} suspect ${sChars === 1 ? "character" : "characters"} on ${pgCnt} ${pgLbl}`
          : `${fl.count} suspect ${fl.count === 1 ? "item" : "items"} on ${pgCnt} ${pgLbl}`;
      drawStrSafe(page, 56.0, fy - 10.0, cntLine, fonts.noto, 7, C_TEXT, fonts);

      const ftL = fl.flag_type.toLowerCase();
      const subTxt = ftL.includes("replaced")
        ? "Letters are swapped with similar characters from another alphabet."
        : ftL.includes("hidden")
          ? "Text is altered to blend into the white background of the document."
          : fl.description;
      let syLine = fy - 21.0;
      for (const ln of wrapWords(subTxt.split(/\s+/), fonts.noto, 7, 235, fonts).slice(0, 2)) {
        drawStrSafe(page, 56.0, syLine, ln.join(" "), fonts.noto, 7, C_SECOND, fonts);
        syLine -= 9.5;
      }
      fy = syLine - 8.5;
    }
  }

  drawFilledRoundRect(page, 301.0, 470.5, 266.0, 64.0, 8.0, C_INFO);
  const p1 =
    "Our system's algorithms look deeply at a document for any inconsistencies that " +
    "would set it apart from a normal submission. If we notice something strange, we " +
    "flag it for you to review.";
  const p2 =
    "A Flag is not necessarily an indicator of a problem. However, we'd recommend you " +
    "focus your attention there for further review.";
  let ly = 520.5;
  for (const ln of wrapWords(p1.split(/\s+/), fonts.noto, 6, 242, fonts)) {
    drawStrSafe(page, 313.0, ly, ln.join(" "), fonts.noto, 6, C_BODY, fonts);
    ly -= 8.0;
  }
  ly -= 8.0;
  for (const ln of wrapWords(p2.split(/\s+/), fonts.noto, 6, 242, fonts)) {
    drawStrSafe(page, 313.0, ly, ln.join(" "), fonts.noto, 6, C_BODY, fonts);
    ly -= 8.0;
  }
}

function drawSourceRows(
  pdfDoc: PDFDocument,
  page: PDFPage,
  sourcesSlice: PdfSourceSummary[],
  topY: number,
  step: number,
  fonts: FontBundle
): void {
  sourcesSlice.forEach((src, i) => {
    const [color, tint] = PALETTE[(src.index - 1) % PALETTE.length];
    const y = topY - i * step;
    drawFilledRoundRect(page, M, y - 15, 24.5, 15, 7.5, color);
    drawCenteredStrSafe(
      page,
      M + 12.25,
      y - 10.0,
      String(src.index),
      fonts.notoSemiBold,
      7,
      "#FEFEFE",
      fonts
    );

    drawFilledRoundRect(page, 66, y - 15, 70, 15, 7.5, tint);
    const kind =
      src.category === "Publication"
        ? "Publication"
        : src.category === "Submitted works"
          ? "Student papers"
          : "Internet";
    drawCenteredStrSafe(page, 66 + 35.0, y - 10.0, kind, fonts.notoSemiBold, 7, C_TEXT, fonts);

    const disp = truncateText(src.name, fonts.notoSemiBold, 8, 325, fonts);
    drawStrSafe(page, M, y - 28.0, disp, fonts.notoSemiBold, 8, C_TEXT, fonts);
    drawStrSafe(
      page,
      386.0,
      y - 28.0,
      src.pct >= 1 ? `${Math.round(src.pct)}%` : "<1%",
      fonts.notoSemiBold,
      8,
      C_TEXT,
      fonts
    );
    drawRule(page, M, 400, y - 38.0, 0.5);

    const url = (src.url || "").trim();
    if (src.category !== "Submitted works" && /^https?:\/\//i.test(url)) {
      addUriLinkAnnotation(pdfDoc, page, [36.0, y - 31.0, 376.0, y - 16.0], url);
    }
  });
}

function drawSimilaritySourcesPage(
  pdfDoc: PDFDocument,
  page: PDFPage,
  input: TurnitinPdfInput,
  chunk: PdfSourceSummary[],
  isFirst: boolean,
  fonts: FontBundle,
  images: ImageBundle
): void {
  if (isFirst) {
    drawStrSafe(page, M, 728.0, "Match Groups", fonts.notoSemiBold, 10, C_TEXT, fonts);
    drawStrSafe(page, 298.5, 728.0, "Top Sources", fonts.notoSemiBold, 10, C_TEXT, fonts);
    drawMatchGroupsAndCategories(
      page,
      input.matchGroups,
      input.categories,
      708.0,
      fonts,
      images
    );
    drawRule(page, M, 576, 604.5, 0.5);
    drawStrSafe(page, M, 575.5, "Top Sources", fonts.notoSemiBold, 10, C_TEXT, fonts);
    drawStrSafe(
      page,
      M,
      560.5,
      "The sources with the highest number of matches within the submission. Overlapping sources will not be displayed.",
      fonts.noto,
      7,
      C_SECOND,
      fonts
    );
    drawSourceRows(pdfDoc, page, chunk, 546.5, 48, fonts);
  } else {
    drawSourceRows(pdfDoc, page, chunk, 717.0, 48, fonts);
  }
}

// ============================================================================
// AI WRITING OVERVIEW PAGE (EXACT build_ai_report.py)
// ============================================================================

function drawAiOverview(
  page: PDFPage,
  input: TurnitinPdfInput,
  fonts: FontBundle,
  images: ImageBundle
): void {
  drawRule(page, M, 576, 732.0, 0.5);

  const belowThreshold = Boolean(input.aiBelowThreshold);
  const lowMasked = Boolean(input.aiLowScoreMasked);
  const detectedPct = input.aiDetectedPct ?? 0;

  let head = `${detectedPct}% detected as AI`;
  let sub =
    "The percentage indicates the combined amount of likely AI-generated text as well " +
    "as likely AI-generated text that was also likely revised by AI.";

  if (belowThreshold) {
    head = "--% detected as AI";
    sub =
      `AI writing detection was not run: the submission has ${input.aiQualifyingWords} ` +
      "qualifying words, below the 300-word minimum.";
  } else if (lowMasked) {
    head = "*% detected as AI";
    sub =
      "AI detection includes the possibility of false positives. Although some text in " +
      "this submission is likely AI generated, scores below the 20% threshold are not " +
      "surfaced because they have a higher likelihood of false positives.";
  }

  drawStrSafe(page, M, 694.0, head, fonts.lexendMedium, 17, C_TEXT, fonts);
  let sy = 684.0;
  for (const ln of wrapWords(sub.split(/\s+/), fonts.noto, 7.0, 257.0, fonts)) {
    drawStrSafe(page, M, sy, ln.join(" "), fonts.noto, 7.0, C_TEXT, fonts);
    sy -= 10.0;
  }

  drawFilledRoundRect(page, 306.0, 660.0, 273.0, 56.0, 8.0, C_INFO);
  drawStrSafe(page, 318.0, 700.0, "Caution: Review required.", fonts.notoSemiBold, 6.0, C_BODY, fonts);
  let cy = 684.0;
  for (const ln of wrapWords(CAUTION_TEXT.split(/\s+/), fonts.noto, 6.0, 245.0, fonts)) {
    drawStrSafe(page, 318.0, cy, ln.join(" "), fonts.noto, 6.0, C_BODY, fonts);
    cy -= 8.0;
  }

  drawRule(page, M, 576, 644.0, 0.5);

  const showUnified = !belowThreshold && !lowMasked;
  let discTitleY = 620.0;
  let discBodyY = 612.0;
  let bottomRuleY = 580.0;

  if (showUnified) {
    const aiOnlySpans = input.aiSpans.filter((s) => s.label !== "ai_revised");
    const aiRevSpans = input.aiSpans.filter((s) => s.label === "ai_revised");
    const aiOnlyPctVal =
      typeof input.aiOnlyPct === "number"
        ? input.aiOnlyPct
        : aiRevSpans.length === 0
          ? detectedPct
          : Math.round((detectedPct * aiOnlySpans.length) / Math.max(1, input.aiSpans.length));
    const aiRevPctVal =
      typeof input.aiRevisedPct === "number"
        ? input.aiRevisedPct
        : Math.max(0, detectedPct - aiOnlyPctVal);

    // Group 1 (Cyan): AI-generated only (AIW-2)
    if (images.aiGroupIcon) {
      page.drawImage(images.aiGroupIcon, { x: M, y: 612.0, width: 12.0, height: 12.0 });
    } else {
      drawFilledRoundRect(page, M, 612.0, 12.0, 12.0, 6.0, AI_CIRCLE_COLOR);
    }
    const cnt1Txt = String(aiOnlySpans.length);
    drawStrSafe(page, 52.0, 618.0, cnt1Txt, fonts.notoSemiBold, 7.0, C_TEXT, fonts);
    const xLbl1 = 52.0 + sw(cnt1Txt, fonts.notoSemiBold, 7.0, fonts) + 4.0;
    drawStrSafe(page, xLbl1, 618.0, "AI-generated only", fonts.noto, 7.0, C_TEXT, fonts);
    const xPct1 = xLbl1 + sw("AI-generated only", fonts.noto, 7.0, fonts) + 4.0;
    drawStrSafe(page, xPct1, 618.0, `${aiOnlyPctVal}%`, fonts.notoSemiBold, 7.0, C_TEXT, fonts);
    drawStrSafe(
      page,
      52.0,
      608.0,
      "Likely AI-generated text from a large-language model.",
      fonts.noto,
      7.0,
      C_SECOND,
      fonts
    );

    // Group 2 (Purple): AI-generated text that was AI-paraphrased (AIR-1)
    drawFilledRoundRect(page, M, 586.0, 12.0, 12.0, 6.0, AI_REVISED_CIRCLE_COLOR);
    const cnt2Txt = String(aiRevSpans.length);
    drawStrSafe(page, 52.0, 592.0, cnt2Txt, fonts.notoSemiBold, 7.0, C_TEXT, fonts);
    const xLbl2 = 52.0 + sw(cnt2Txt, fonts.notoSemiBold, 7.0, fonts) + 4.0;
    const revTitle = "AI-generated text that was AI-paraphrased";
    drawStrSafe(page, xLbl2, 592.0, revTitle, fonts.noto, 7.0, C_TEXT, fonts);
    const xPct2 = xLbl2 + sw(revTitle, fonts.noto, 7.0, fonts) + 4.0;
    drawStrSafe(page, xPct2, 592.0, `${aiRevPctVal}%`, fonts.notoSemiBold, 7.0, C_TEXT, fonts);
    drawStrSafe(
      page,
      52.0,
      582.0,
      "Likely AI-generated text that was likely revised using an AI-paraphrase tool or word spinner.",
      fonts.noto,
      7.0,
      C_SECOND,
      fonts
    );

    drawRule(page, M, 576, 566.0, 0.5);

    discTitleY = 542.0;
    discBodyY = 534.0;
    bottomRuleY = 502.0;
  }

  drawStrSafe(page, M, discTitleY, "Disclaimer", fonts.notoSemiBold, 6.0, C_SECOND, fonts);
  let dy = discBodyY;
  for (const ln of wrapWords(DISCLAIMER_TEXT.split(/\s+/), fonts.noto, 6.0, 540.0, fonts)) {
    drawStrSafe(page, M, dy, ln.join(" "), fonts.noto, 6.0, C_SECOND, fonts);
    dy -= 8.0;
  }
  drawRule(page, M, 576, bottomRuleY, 0.5);
}

// ============================================================================
// BODY PAGINATION (PARAGRAPHS, HEADINGS, TOC DOTTED LEADERS, REAL TABLES)
// ============================================================================

interface BodyLineItem {
  type: "line";
  kind: RichDocBlockKind;
  blockIdx: number;
  wStart: number;
  wEnd: number;
  x: number;
  y: number;
  words: string[];
  font: PDFFont;
  size: number;
  align: "left" | "center" | "right" | "justify" | "toc";
  tocLevel: number;
}

interface TableCellLineItem {
  blockIdx: number;
  wStart: number;
  wEnd: number;
  x: number;
  y: number;
  words: string[];
  font: PDFFont;
  size: number;
}

interface BodyTableItem {
  type: "table";
  blockIdx: number;
  x: number;
  y: number;
  widths: number[];
  heights: number[];
  wrapped: string[][][][];
  cellLines: TableCellLineItem[];
  font: PDFFont;
  bold: PDFFont;
  size: number;
  lead: number;
  padY: number;
  headerRows: number;
}

type BodyItem = BodyLineItem | BodyTableItem;

interface BodyPageModel {
  items: BodyItem[];
  y: number;
  hasPageNumbers: boolean;
}

interface LineHighlight {
  badgeTxt: string | null;
  badgeColor: string;
  tintColor: string;
  w0: number;
  w1: number;
  showBadge: boolean;
  isAi: boolean;
}

function computeLineSliceX(
  words: string[],
  font: PDFFont,
  size: number,
  relA: number,
  relB: number,
  fonts: FontBundle
): [number, number] {
  const safeA = Math.max(0, Math.min(relA, words.length));
  const safeB = Math.max(safeA, Math.min(relB, words.length));
  const prefix = safeA > 0 ? `${words.slice(0, safeA).join(" ")} ` : "";
  const seg = words.slice(safeA, safeB).join(" ");
  const w0 = prefix ? sw(prefix, font, size, fonts) : 0;
  return [w0, w0 + sw(seg, font, size, fonts)];
}

function buildBodyPages(blocks: RichDocBlock[], fonts: FontBundle): BodyPageModel[] {
  const pw = LETTER[0];
  const ph = LETTER[1];
  const leftX = LEFT;
  const textW = pw - 2 * LEFT; // 468.0 pt
  const topY = Math.min(ph - 58.0, ph - 72.0 - 11.0); // 709.0 pt
  const botY = 76.0;

  const hasPageNumbers = blocks.some(
    (b) => b.kind === "toc" && /\s\d+$/.test(b.text.trim())
  );

  const pages: BodyPageModel[] = [];
  const newPage = (): BodyPageModel => {
    const p: BodyPageModel = { items: [], y: topY, hasPageNumbers };
    pages.push(p);
    return p;
  };
  let page = newPage();

  const layoutTable = (tbl: RichDocBlock) => {
    const rows = tbl.rows || [];
    const ncols = Math.max(1, ...rows.map((r) => r.length));
    const colWeight = new Array<number>(ncols).fill(1);
    for (const row of rows) {
      for (let ci = 0; ci < ncols; ci += 1) {
        const len = Math.min(80, (row[ci] || "").length);
        colWeight[ci] = Math.max(colWeight[ci], Math.sqrt(Math.max(8, len)));
      }
    }
    const wSum = colWeight.reduce((a, b) => a + b, 0);
    const widths = colWeight.map((cw) => (textW * cw) / wSum);

    const size = 9.2;
    const lead = 12.2;
    const padY = 8.0;
    const headerRows = tbl.tableHeaderRows ?? 1;

    const heights: number[] = [];
    const wrapped: string[][][][] = [];
    const wrappedRanges: Array<Array<Array<{ words: string[]; wStart: number; wEnd: number }>>> = [];

    for (let ri = 0; ri < rows.length; ri += 1) {
      const row = rows[ri];
      const rowWrapped: string[][][] = [];
      const rowRanges: Array<Array<{ words: string[]; wStart: number; wEnd: number }>> = [];
      let maxLines = 1;
      for (let ci = 0; ci < ncols; ci += 1) {
        const cellText = (row[ci] || "").trim();
        const cellFont = ri < headerRows ? fonts.bodyBold : fonts.bodyReg;
        const maxCw = Math.max(20.0, widths[ci] - 10.0);
        const cWords = cellText ? cellText.split(/\s+/).filter(Boolean) : [];
        const linesWithIdx =
          cWords.length > 0
            ? wrapWordsWithIndices(cWords, cellFont, size, maxCw, fonts)
            : [{ words: [], wStart: 0, wEnd: 0 }];
        rowWrapped.push(linesWithIdx.map((l) => l.words));
        rowRanges.push(linesWithIdx);
        maxLines = Math.max(maxLines, linesWithIdx.length);
      }
      wrapped.push(rowWrapped);
      wrappedRanges.push(rowRanges);
      heights.push(maxLines * lead + padY);
    }
    return { widths, heights, wrapped, wrappedRanges, size, lead, padY, headerRows };
  };

  const emitTableSplit = (tblBlockIdx: number, tbl: RichDocBlock) => {
    const tmeta = layoutTable(tbl);
    const nRows = tmeta.heights.length;
    if (nRows === 0) return;

    const minStartH = tmeta.heights[0] + (nRows > 1 ? tmeta.heights[1] : 0);
    if (page.items.length > 0 && page.y - minStartH < botY) {
      page = newPage();
    }

    let cursor = 0;
    let isFirstSlice = true;
    while (cursor < nRows) {
      if (!isFirstSlice) page = newPage();
      const avail = page.y - botY;
      const sliceIndices: number[] = [];
      let usedH = 0;
      if (!isFirstSlice && tmeta.headerRows > 0 && nRows > 1) {
        for (let hi = 0; hi < tmeta.headerRows; hi += 1) {
          sliceIndices.push(hi);
          usedH += tmeta.heights[hi];
        }
      }
      let addedData = 0;
      while (cursor < nRows) {
        const rh = tmeta.heights[cursor];
        if ((addedData > 0 || page.items.length > 0) && usedH + rh > avail) break;
        sliceIndices.push(cursor);
        usedH += rh;
        cursor += 1;
        addedData += 1;
      }
      if (addedData === 0) {
        // Row taller than full page: force emit 1 row so loop progresses
        sliceIndices.push(cursor);
        usedH += tmeta.heights[cursor];
        cursor += 1;
      }

      const sliceY = page.y;
      const sliceHeights = sliceIndices.map((ri) => tmeta.heights[ri]);
      const cellLines: TableCellLineItem[] = [];
      const cellWordRanges = tbl.tableCellWordRanges || [];
      let ry = sliceY;

      for (let sRi = 0; sRi < sliceIndices.length; sRi += 1) {
        const origRi = sliceIndices[sRi];
        const h = sliceHeights[sRi];
        const cellFont = origRi < tmeta.headerRows ? fonts.bodyBold : fonts.bodyReg;
        let cx = leftX;
        for (let ci = 0; ci < tmeta.widths.length; ci += 1) {
          const w = tmeta.widths[ci];
          const baseWs = cellWordRanges[origRi]?.[ci]?.[0] ?? 0;
          let ty = ry - tmeta.padY * 0.5 - tmeta.size * 0.92;
          const lines = tmeta.wrappedRanges[origRi][ci] || [];
          for (const ln of lines) {
            if (ln.words.length > 0) {
              cellLines.push({
                blockIdx: tblBlockIdx,
                wStart: baseWs + ln.wStart,
                wEnd: baseWs + ln.wEnd,
                x: cx + 5.0,
                y: ty,
                words: ln.words,
                font: cellFont,
                size: tmeta.size,
              });
            }
            ty -= tmeta.lead;
          }
          cx += w;
        }
        ry -= h;
      }

      page.items.push({
        type: "table",
        blockIdx: tblBlockIdx,
        x: leftX,
        y: sliceY,
        widths: tmeta.widths,
        heights: sliceHeights,
        wrapped: sliceIndices.map((ri) => tmeta.wrapped[ri]),
        cellLines,
        font: fonts.bodyReg,
        bold: fonts.bodyBold,
        size: tmeta.size,
        lead: tmeta.lead,
        padY: tmeta.padY,
        headerRows: isFirstSlice ? tmeta.headerRows : tmeta.headerRows,
      });
      page.y -= usedH + 14.0;
      isFirstSlice = false;
    }
  };

  for (let i = 0; i < blocks.length; i += 1) {
    const b = blocks[i];
    if (b.kind === "tbl") {
      emitTableSplit(i, b);
      continue;
    }

    let font = fonts.bodyReg;
    let size = 11.5;
    let lead = 18.0;
    let gapBefore = 0;
    let gapAfter = 6.0;
    let align: BodyLineItem["align"] = b.align || "left";

    if (b.kind === "tochead") {
      font = fonts.bodyBold;
      size = 13.5;
      lead = 19.0;
      gapBefore = 0;
      gapAfter = 10.0;
      align = b.align || "center";
    } else if (b.kind === "toc") {
      font = (b.level ?? 1) <= 1 ? fonts.bodyBold : fonts.bodyReg;
      size = 11.5;
      lead = 17.5;
      gapBefore = 0;
      gapAfter = 0;
      align = "toc";
    } else if (b.kind === "h") {
      font = fonts.bodyBold;
      size = (b.level ?? 1) <= 1 ? 13.5 : (b.level ?? 1) === 2 ? 12.5 : 11.8;
      lead = Math.max(size + 5.0, 19.0);
      gapBefore = (b.level ?? 1) <= 1 ? 14.0 : 10.0;
      gapAfter = 5.0;
      align = b.align || "left";
    } else if (b.isReference) {
      font = fonts.bodyReg;
      size = 10.0;
      lead = 13.5;
      gapBefore = 0;
      gapAfter = 5.0;
    } else {
      font = b.isBold ? fonts.bodyBold : b.isItalic ? fonts.bodyItalic : fonts.bodyReg;
      size = 11.5;
      lead = 18.0;
      gapBefore = 0;
      gapAfter = 6.0;
    }

    const words = b.words.length > 0 ? b.words : b.text.split(/\s+/).filter(Boolean);
    if (words.length === 0) continue;

    const wrappedLines =
      align === "toc"
        ? [{ words, wStart: 0, wEnd: words.length }]
        : wrapWordsWithIndices(words, font, size, textW, fonts);

    // Orphan heading protection
    if (b.kind === "h" && page.items.length > 0) {
      const needed = gapBefore + wrappedLines.length * lead + gapAfter + 24.0;
      if (page.y - needed < botY) page = newPage();
    }

    if (page.items.length > 0) page.y -= gapBefore;
    for (const ln of wrappedLines) {
      if (page.y - Math.max(3.5, size * 0.25) < botY) {
        page = newPage();
      }
      let lx = leftX;
      if (align === "center") {
        const lw = sw(ln.words.join(" "), font, size, fonts);
        lx = leftX + Math.max(0, (textW - lw) / 2);
      } else if (align === "right") {
        const lw = sw(ln.words.join(" "), font, size, fonts);
        lx = Math.max(leftX, leftX + textW - lw);
      }
      page.items.push({
        type: "line",
        kind: b.kind,
        blockIdx: b.block_idx,
        wStart: ln.wStart,
        wEnd: ln.wEnd,
        x: lx,
        y: page.y,
        words: ln.words,
        font,
        size,
        align,
        tocLevel: b.level ?? 1,
      });
      page.y -= lead;
    }
    page.y -= gapAfter;
  }

  // Sync TOC page numbers to actual rendered heading page numbers
  const headingPages = new Map<string, number>();
  pages.forEach((pg, pi) => {
    const docPno = pi + 1;
    for (const it of pg.items) {
      if (it.type === "line" && it.kind === "h") {
        const blk = blocks.find((b) => b.block_idx === it.blockIdx);
        if (blk) {
          const key = blk.text.replace(/\s+/g, " ").trim().toLowerCase();
          if (!headingPages.has(key)) headingPages.set(key, docPno);
        }
      }
    }
  });
  for (const pg of pages) {
    for (const it of pg.items) {
      if (it.type === "line" && it.align === "toc") {
        const raw = it.words.join(" ");
        const m = raw.match(/^(.*?)\s*(\d+)$/);
        if (m) {
          const key = m[1].replace(/\s+/g, " ").trim().toLowerCase();
          const actual = headingPages.get(key);
          if (actual !== undefined) {
            it.words = [...m[1].trim().split(/\s+/), String(actual)];
          }
        }
      }
    }
  }

  return pages;
}

// ============================================================================
// SPAN MAPPING & SUBMISSION BODY RENDERING
// ============================================================================

function mapSpansToPages(
  pages: BodyPageModel[],
  input: TurnitinPdfInput,
  fonts: FontBundle
): Map<string, LineHighlight[]> {
  const mapped = new Map<string, LineHighlight[]>();
  const pushHl = (key: string, hl: LineHighlight) => {
    const list = mapped.get(key) ?? [];
    list.push(hl);
    mapped.set(key, list);
  };

  if (input.type === "similarity") {
    for (const span of input.similaritySpans) {
      const [badgeColor, tintColor] = PALETTE[(span.sourceIdx - 1) % PALETTE.length];
      let badgePlaced = false;
      pages.forEach((pg, pi) => {
        pg.items.forEach((it, ii) => {
          if (it.type === "line" && it.blockIdx === span.blockIdx && it.align !== "toc") {
            const ovS = Math.max(it.wStart, span.wordStart);
            const ovE = Math.min(it.wEnd, span.wordEnd);
            if (ovE <= ovS) return;
            const [w0, w1] = computeLineSliceX(
              it.words,
              it.font,
              it.size,
              ovS - it.wStart,
              ovE - it.wStart,
              fonts
            );
            const showBadge = !badgePlaced;
            badgePlaced = true;
            pushHl(`${pi}:${ii}`, {
              badgeTxt: String(span.sourceIdx),
              badgeColor,
              tintColor,
              w0,
              w1,
              showBadge,
              isAi: false,
            });
          } else if (it.type === "table" && it.blockIdx === span.blockIdx) {
            it.cellLines.forEach((cl, cli) => {
              const ovS = Math.max(cl.wStart, span.wordStart);
              const ovE = Math.min(cl.wEnd, span.wordEnd);
              if (ovE <= ovS) return;
              const [w0, w1] = computeLineSliceX(
                cl.words,
                cl.font,
                cl.size,
                ovS - cl.wStart,
                ovE - cl.wStart,
                fonts
              );
              const showBadge = !badgePlaced;
              badgePlaced = true;
              pushHl(`${pi}:${ii}:${cli}`, {
                badgeTxt: String(span.sourceIdx),
                badgeColor,
                tintColor,
                w0,
                w1,
                showBadge,
                isAi: false,
              });
            });
          }
        });
      });
    }
  } else if (!input.aiBelowThreshold && !input.aiLowScoreMasked) {
    // AI Writing Submission: Turnitin 2-color inline highlights (Cyan #52C6DA = AI-generated only,
    // Purple #DFC5FE = AI-generated & AI-paraphrased), ZERO margin pills, NEVER highlights tables!
    for (const span of input.aiSpans) {
      const isRevised = span.label === "ai_revised";
      const badgeColor = isRevised ? AI_REVISED_CIRCLE_COLOR : AI_CIRCLE_COLOR;
      const tintColor = isRevised ? AI_REVISED_HIGHLIGHT_COLOR : AI_HIGHLIGHT_COLOR;
      pages.forEach((pg, pi) => {
        pg.items.forEach((it, ii) => {
          if (it.type === "line" && it.blockIdx === span.blockIdx && it.align !== "toc") {
            const ovS = Math.max(it.wStart, span.wordStart);
            const ovE = Math.min(it.wEnd, span.wordEnd);
            if (ovE <= ovS) return;
            const [w0, w1] = computeLineSliceX(
              it.words,
              it.font,
              it.size,
              ovS - it.wStart,
              ovE - it.wStart,
              fonts
            );
            pushHl(`${pi}:${ii}`, {
              badgeTxt: null,
              badgeColor,
              tintColor,
              w0,
              w1,
              showBadge: false,
              isAi: true,
            });
          }
        });
      });
    }
  }

  return mapped;
}

function drawLineHighlights(
  page: PDFPage,
  xBase: number,
  yBase: number,
  size: number,
  hlList: LineHighlight[],
  gs: MultiplyGStates
): void {
  const hlYBot = yBase - Math.max(1.8, size * 0.17);
  const hlH = Math.max(8.2, size * 1.01);
  for (const hl of hlList) {
    const [r, g, b] = hexRgbTuple(hl.tintColor);
    page.pushOperators(
      pushGraphicsState(),
      setGraphicsState(hl.isAi ? gs.aiName : gs.simName),
      setFillingRgbColor(r, g, b),
      rectangle(xBase + hl.w0 - 1.0, hlYBot, Math.max(2.0, hl.w1 - hl.w0 + 2.0), hlH),
      fill(),
      popGraphicsState()
    );
  }
}

function placeMarginBadge(
  placed: Array<[number, number]>,
  targetBot: number,
  minBot: number,
  maxBot: number
): [number, number] {
  const clamped = Math.max(minBot, Math.min(maxBot, targetBot));
  const isFree = (col: number, cy: number) =>
    placed.every(([pCol, pY]) => !(pCol === col && Math.abs(cy - pY) < 16.5));

  const candYs: number[] = [clamped];
  for (let k = 1; clamped - k * 17.0 >= minBot; k += 1) {
    candYs.push(clamped - k * 17.0);
  }
  if (candYs[candYs.length - 1] > minBot + 1.0) candYs.push(minBot);
  for (let k = 1; clamped + k * 17.0 <= maxBot; k += 1) {
    candYs.push(clamped + k * 17.0);
  }

  for (const cy of candYs) {
    for (let col = 0; col < MARGIN_BADGE_COLS.length; col += 1) {
      if (isFree(col, cy)) {
        placed.push([col, cy]);
        return [col, cy];
      }
    }
  }
  placed.push([0, clamped]);
  return [0, clamped];
}

function drawMarginPills(
  page: PDFPage,
  placed: Array<[number, number]>,
  hlList: LineHighlight[],
  lineY: number,
  lineSize: number,
  minBot: number,
  maxBot: number,
  fonts: FontBundle
): void {
  const pillTop = lineY - Math.max(1.8, lineSize * 0.17) + Math.max(8.2, lineSize * 1.01);
  const targetBot = pillTop - MARGIN_PILL_H;
  for (const hl of hlList) {
    if (!hl.showBadge || !hl.badgeTxt) continue;
    const bStr = hl.badgeTxt;
    const [colIdx, pillBot] = placeMarginBadge(placed, targetBot, minBot, maxBot);
    const bx = MARGIN_BADGE_COLS[colIdx];
    let bFontSz = bStr.length <= 2 ? 7.75 : 6.5;
    while (bFontSz > 5.4 && sw(bStr, fonts.notoSemiBold, bFontSz, fonts) > MARGIN_PILL_W - 4.0) {
      bFontSz -= 0.35;
    }
    drawFilledRoundRect(page, bx, pillBot, MARGIN_PILL_W, MARGIN_PILL_H, 7.75, hl.badgeColor);
    drawCenteredStrSafe(
      page,
      bx + MARGIN_PILL_W / 2.0,
      pillBot + 4.98,
      bStr,
      fonts.notoSemiBold,
      bFontSz,
      "#FEFEFE",
      fonts
    );
  }
}

function drawBodyPage(
  page: PDFPage,
  pageIdx: number,
  model: BodyPageModel,
  highlightsMap: Map<string, LineHighlight[]>,
  docPageNo: number,
  fonts: FontBundle,
  gs: MultiplyGStates
): void {
  const pw = LETTER[0];
  const ph = LETTER[1];
  const leftX = LEFT;
  const textW = pw - 2 * LEFT;
  const placedBadges: Array<[number, number]> = [];
  const minPillBot = 76.0;
  const maxPillBot = ph - 48.0 - MARGIN_PILL_H;

  model.items.forEach((it, ii) => {
    if (it.type === "table") {
      const rowW = it.widths.reduce((a, b) => a + b, 0);
      let ry = it.y;

      // 1. Table row fills & grid borders
      it.wrapped.forEach((_cells, ri) => {
        const h = it.heights[ri];
        const bgHex =
          ri < it.headerRows ? "#F4F7FA" : ri % 2 === 0 ? "#FFFFFF" : "#FAFBFC";
        page.drawRectangle({
          x: it.x,
          y: ry - h,
          width: rowW,
          height: h,
          color: hexRgb(bgHex),
        });
        let cx = it.x;
        for (const cw of it.widths) {
          page.drawRectangle({
            x: cx,
            y: ry - h,
            width: cw,
            height: h,
            borderColor: hexRgb("#D0D7DE"),
            borderWidth: 0.5,
          });
          cx += cw;
        }
        ry -= h;
      });

      // Top & bottom crisp booktabs rules
      drawRule(page, it.x, it.x + rowW, it.y, 1.0, "#1A1A1A");
      drawRule(page, it.x, it.x + rowW, ry, 1.0, "#1A1A1A");

      // 2. Inside-cell highlights (Multiply)
      it.cellLines.forEach((cl, cli) => {
        const hls = highlightsMap.get(`${pageIdx}:${ii}:${cli}`);
        if (hls && hls.length > 0) {
          drawLineHighlights(page, cl.x, cl.y, cl.size, hls, gs);
        }
      });

      // 3. Cell text & left-margin pills
      it.cellLines.forEach((cl, cli) => {
        drawStrSafe(page, cl.x, cl.y, cl.words.join(" "), cl.font, cl.size, "#191919", fonts);
        const hls = highlightsMap.get(`${pageIdx}:${ii}:${cli}`);
        if (hls && hls.length > 0) {
          drawMarginPills(
            page,
            placedBadges,
            hls,
            cl.y,
            cl.size,
            minPillBot,
            maxPillBot,
            fonts
          );
        }
      });
      return;
    }

    // TOC line with right-aligned page number and dot leaders
    if (it.align === "toc") {
      const fullTxt = it.words.join(" ");
      const m = fullTxt.match(/^(.*?)\s*(\d+)$/);
      const title = m ? m[1] : fullTxt;
      const pageNo = m ? m[2] : "";
      const indent = it.tocLevel >= 2 ? 12 : 0;
      drawStrSafe(page, leftX + indent, it.y, title, it.font, it.size, "#000000", fonts);
      if (pageNo) {
        drawRightStrSafe(page, leftX + textW, it.y, pageNo, it.font, it.size, "#000000", fonts);
        const dotStart = leftX + indent + sw(title, it.font, it.size, fonts) + 4;
        const dotEnd = leftX + textW - sw(pageNo, it.font, it.size, fonts) - 4;
        if (dotEnd > dotStart + 8) {
          const dotW = Math.max(1.5, sw(".", it.font, it.size, fonts));
          const nDots = Math.floor((dotEnd - dotStart) / dotW);
          if (nDots > 0) {
            drawStrSafe(page, dotStart, it.y, ".".repeat(nDots), it.font, it.size, "#000000", fonts);
          }
        }
      }
      return;
    }

    const hls = highlightsMap.get(`${pageIdx}:${ii}`);
    if (hls && hls.length > 0) {
      drawLineHighlights(page, it.x, it.y, it.size, hls, gs);
    }

    drawStrSafe(page, it.x, it.y, it.words.join(" "), it.font, it.size, "#000000", fonts);

    if (hls && hls.length > 0) {
      drawMarginPills(
        page,
        placedBadges,
        hls,
        it.y,
        it.size,
        minPillBot,
        maxPillBot,
        fonts
      );
    }
  });

  if (model.hasPageNumbers) {
    drawCenteredStrSafe(page, pw / 2.0, 50.9, String(docPageNo), fonts.bodyReg, 11.0, "#000000", fonts);
  }
}

// ============================================================================
// MAIN ENTRYPOINT — GENERATES EXACT turnitin-report-gen SIMILARITY OR AI PDF
// ============================================================================

export async function buildTurnitinExactPdfBytes(
  input: TurnitinPdfInput
): Promise<Uint8Array> {
  const loader = input.assetLoader || DEFAULT_BROWSER_ASSET_LOADER;
  const pdfDoc = await PDFDocument.create();
  pdfDoc.registerFontkit(fontkit);

  const [
    lexMedBytes,
    lexSemiBytes,
    notoRegBytes,
    notoSemiBytes,
    logoBytes,
    tag0Bytes,
    tag1Bytes,
    tag2Bytes,
    mg0Bytes,
    mg1Bytes,
    mg2Bytes,
    mg3Bytes,
    cat0Bytes,
    cat1Bytes,
    cat2Bytes,
    flagBytes,
    aiGroupBytes,
  ] = await Promise.all([
    loader.loadFont("LexendDeca-Medium.ttf"),
    loader.loadFont("LexendDeca-SemiBold.ttf"),
    loader.loadFont("NotoSans-Regular.ttf"),
    loader.loadFont("NotoSans-SemiBold.ttf"),
    loader.loadPng("turnitin_logo.png"),
    loader.loadPng("tag_icon_0.png"),
    loader.loadPng("tag_icon_1.png"),
    loader.loadPng("tag_icon_2.png"),
    loader.loadPng("mg_icon_0.png"),
    loader.loadPng("mg_icon_1.png"),
    loader.loadPng("mg_icon_2.png"),
    loader.loadPng("mg_icon_3.png"),
    loader.loadPng("cat_icon_0.png"),
    loader.loadPng("cat_icon_1.png"),
    loader.loadPng("cat_icon_2.png"),
    loader.loadPng("integrity_flag_icon.png"),
    loader.loadPng("ai_group_icon.png"),
  ]);

  // Note: embed TTF fonts with subset: false because @pdf-lib/fontkit subsetting
  // corrupts glyph CID-to-GID mappings in NotoSans-SemiBold.ttf and drops characters.
  const [
    lexendMedium,
    lexendSemiBold,
    noto,
    notoSemiBold,
    bodyReg,
    bodyBold,
    bodyItalic,
    bodyBoldItalic,
  ] = await Promise.all([
    pdfDoc.embedFont(lexMedBytes, { subset: false }),
    pdfDoc.embedFont(lexSemiBytes, { subset: false }),
    pdfDoc.embedFont(notoRegBytes, { subset: false }),
    pdfDoc.embedFont(notoSemiBytes, { subset: false }),
    pdfDoc.embedFont(StandardFonts.TimesRoman),
    pdfDoc.embedFont(StandardFonts.TimesRomanBold),
    pdfDoc.embedFont(StandardFonts.TimesRomanItalic),
    pdfDoc.embedFont(StandardFonts.TimesRomanBoldItalic),
  ]);

  const fonts: FontBundle = {
    lexendMedium,
    lexendSemiBold,
    noto,
    notoSemiBold,
    bodyReg,
    bodyBold,
    bodyItalic,
    bodyBoldItalic,
  };

  const embedOptPng = async (bytes: Uint8Array | null): Promise<PDFImage | null> => {
    if (!bytes) return null;
    try {
      return await pdfDoc.embedPng(bytes);
    } catch {
      return null;
    }
  };

  const images: ImageBundle = {
    logo: await embedOptPng(logoBytes),
    tags: [
      await embedOptPng(tag0Bytes),
      await embedOptPng(tag1Bytes),
      await embedOptPng(tag2Bytes),
    ],
    mgIcons: [
      await embedOptPng(mg0Bytes),
      await embedOptPng(mg1Bytes),
      await embedOptPng(mg2Bytes),
      await embedOptPng(mg3Bytes),
    ],
    catIcons: [
      await embedOptPng(cat0Bytes),
      await embedOptPng(cat1Bytes),
      await embedOptPng(cat2Bytes),
    ],
    flagIcon: await embedOptPng(flagBytes),
    aiGroupIcon: await embedOptPng(aiGroupBytes),
  };

  const gs = createMultiplyGStates(pdfDoc);

  // Compute exact document word & character stats matching build_report.py / build_ai_report.py
  const allText = input.blocks
    .map((b) =>
      b.kind === "tbl" && b.rows
        ? b.rows.flat().join(" ")
        : b.text
    )
    .join("\n");
  const totalWords = allText.trim() ? allText.trim().split(/\s+/).length : 0;
  const totalChars = allText.replace(/\s+/g, "").length;
  const fileSizeStr = `${(Math.max(100, input.fileSizeBytes) / 1024).toFixed(1)} KB`;

  const bodyPages = buildBodyPages(input.blocks, fonts);
  const highlightsMap = mapSpansToPages(bodyPages, input, fonts);

  const sourceChunks: PdfSourceSummary[][] = [];
  if (input.type === "similarity" && input.sources.length > 0) {
    sourceChunks.push(input.sources.slice(0, 10));
    let rem = input.sources.slice(10);
    while (rem.length > 0) {
      sourceChunks.push(rem.slice(0, 14));
      rem = rem.slice(14);
    }
  }

  const totalPages =
    input.type === "similarity"
      ? 2 + sourceChunks.length + bodyPages.length
      : 2 + bodyPages.length;

  const coverParams = {
    authorTitle: input.authorTitle || "Student Submission",
    fileName: input.fileName || "Submission.docx",
    fileSize: fileSizeStr,
    submissionId: input.submissionId,
    submissionDate: input.submissionDate,
    downloadDate: input.downloadDate,
    pages: bodyPages.length,
    words: totalWords,
    chars: totalChars,
    tags: input.tags || ["Essay", "Academic Writing", "English"],
  };

  // Page 1: Cover Page
  const p1 = pdfDoc.addPage(LETTER);
  drawCoverPage(p1, coverParams, fonts, images);
  drawChrome(p1, 1, totalPages, "Cover Page", input.submissionId, LETTER[0], LETTER[1], fonts, images);

  if (input.type === "similarity") {
    // Page 2: Integrity Overview
    const p2 = pdfDoc.addPage(LETTER);
    drawSimilarityOverview(p2, input, fonts, images);
    drawChrome(
      p2,
      2,
      totalPages,
      "Integrity Overview",
      input.submissionId,
      LETTER[0],
      LETTER[1],
      fonts,
      images
    );

    // Pages 3..2+K: Top Sources
    sourceChunks.forEach((chunk, ci) => {
      const sp = pdfDoc.addPage(LETTER);
      drawSimilaritySourcesPage(pdfDoc, sp, input, chunk, ci === 0, fonts, images);
      drawChrome(
        sp,
        3 + ci,
        totalPages,
        "Integrity Overview",
        input.submissionId,
        LETTER[0],
        LETTER[1],
        fonts,
        images
      );
    });

    // Pages 3+K..N: Integrity Submission Body
    const pageOffset = 3 + sourceChunks.length;
    bodyPages.forEach((bp, i) => {
      const page = pdfDoc.addPage(LETTER);
      attachMultiplyGStatesToPage(pdfDoc, page, gs);
      drawBodyPage(page, i, bp, highlightsMap, i + 1, fonts, gs);
      drawChrome(
        page,
        pageOffset + i,
        totalPages,
        "Integrity Submission",
        input.submissionId,
        LETTER[0],
        LETTER[1],
        fonts,
        images
      );
    });
  } else {
    // Page 2: AI Writing Overview
    const p2 = pdfDoc.addPage(LETTER);
    drawAiOverview(p2, input, fonts, images);
    drawChrome(
      p2,
      2,
      totalPages,
      "AI Writing Overview",
      input.submissionId,
      LETTER[0],
      LETTER[1],
      fonts,
      images
    );

    // Pages 3..N: AI Writing Submission Body
    bodyPages.forEach((bp, i) => {
      const page = pdfDoc.addPage(LETTER);
      attachMultiplyGStatesToPage(pdfDoc, page, gs);
      drawBodyPage(page, i, bp, highlightsMap, i + 1, fonts, gs);
      drawChrome(
        page,
        3 + i,
        totalPages,
        "AI Writing Submission",
        input.submissionId,
        LETTER[0],
        LETTER[1],
        fonts,
        images
      );
    });
  }

  // Exact PDF Metadata matching save_split_pdf in pdf_common.py
  const lowerFn = (input.fileName || "").toLowerCase();
  const isDocx = lowerFn.endsWith(".docx") || lowerFn.endsWith(".doc");
  const stem = (input.fileName || "Document").replace(/\.[^.]+$/, "");
  pdfDoc.setTitle(isDocx ? "Microsoft Word - Document1" : stem);
  pdfDoc.setAuthor("");
  pdfDoc.setCreator("pdf-lib (https://github.com/Hopding/pdf-lib)");
  pdfDoc.setProducer("pdf-lib (https://github.com/Hopding/pdf-lib)");
  const now = new Date();
  pdfDoc.setCreationDate(now);
  pdfDoc.setModificationDate(now);

  return pdfDoc.save();
}
