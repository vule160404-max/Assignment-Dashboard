import JSZip from "jszip";
import {
  analyzeDocumentAiV3,
  detectIntegrityFlagsV3,
} from "./ai-detector-v3.js";
import {
  scoreWindowsWithBrowserNeuralAi,
  type NeuralAiProgressCallback,
  type NeuralWindowScorer,
} from "./browser-neural-ai.js";
import {
  isVietnameseDocumentText,
  VIETNAMESE_FILE_AI_BLOCKED_MESSAGE,
} from "./language-utils.js";
import {
  classifySourceCategoryV3,
  extractDocumentUrlsAndDois,
  extractTurnitinGradeQueries,
  scoreDocumentSimilarityV3,
  type CandidateDocV3,
} from "./similarity-matcher-v3.js";
import {
  buildTurnitinExactPdfBytes,
  type PdfAiSpan,
  type PdfSimilaritySpan,
  type RichDocBlock,
} from "./turnitin-pdf-builder.js";
import type {
  AnnotatedTextSegment,
  PlagiarismCheckPublicDto,
} from "./types.js";

const BROWSER_GUEST_WORD_LIMIT = 250;
const BROWSER_MAX_FILE_BYTES = 15 * 1024 * 1024;
const CORS_FETCH_TIMEOUT_MS = 4200;

type CandidateDoc = CandidateDocV3;
type InternalBlock = RichDocBlock;

const REF_EXACT_HEADING_RE =
  /^(?:\d+(?:\.\d+)*\.?\s+)?(references|bibliography|works cited|tài liệu tham khảo|danh mục tài liệu tham khảo)\s*:?$/i;

const TOC_HEAD_RE = /^(table of contents|contents|mục lục|danh mục nội dung)\s*:?$/i;
const NUMBERED_HEADING_RE = /^(?:\d+(?:\.\d+)*\.?\s+[A-ZÀ-Ỹ]|table\s+\d+\b|figure\s+\d+\b|chapter\s+\d+\b|chương\s+\d+\b)/i;

function findReferenceBlockIndices(blocks: RichDocBlock[]): Set<number> {
  const refSet = new Set<number>();
  let inRefs = false;
  for (const blk of blocks) {
    if (blk.kind === "toc" || blk.kind === "tochead") {
      // TOC lines like "References 10" must NEVER trigger References exclusion!
      continue;
    }
    const clean = blk.text.trim();
    if (blk.kind === "h") {
      inRefs = REF_EXACT_HEADING_RE.test(clean);
      if (inRefs) refSet.add(blk.block_idx);
    } else if (
      blk.kind === "p" &&
      blk.words.length <= 5 &&
      REF_EXACT_HEADING_RE.test(clean)
    ) {
      inRefs = true;
      refSet.add(blk.block_idx);
    } else if (inRefs) {
      refSet.add(blk.block_idx);
    }
  }
  for (const blk of blocks) {
    if (refSet.has(blk.block_idx) && !REF_EXACT_HEADING_RE.test(blk.text.trim())) {
      blk.isReference = true;
    }
  }
  return refSet;
}

function extractParagraphTextFromXml(pXml: string): string {
  // Remove Word field instructions (e.g. TOC \o "1-3" \h \z \u) and deleted track-changes text
  const stripped = pXml
    .replace(/<w:instrText\b[^>]*>[\s\S]*?<\/w:instrText>/g, "")
    .replace(/<w:delText\b[^>]*>[\s\S]*?<\/w:delText>/g, "")
    .replace(/<w:fldData\b[^>]*>[\s\S]*?<\/w:fldData>/g, "");

  const pieces: string[] = [];
  const tokenRe = /<w:t(?:\s+[^>]*)?>([\s\S]*?)<\/w:t>|<w:tab\b[^>]*\/>|<w:br\b[^>]*\/>/g;
  let m: RegExpExecArray | null;
  while ((m = tokenRe.exec(stripped)) !== null) {
    if (m[1] !== undefined) {
      pieces.push(decodeXmlEntities(m[1]));
    } else {
      pieces.push(" ");
    }
  }
  return pieces
    .join("")
    .normalize("NFC")
    .replace(/[\u00A0\t]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function parseDocxParagraphMeta(pXml: string): {
  style: string;
  align?: "left" | "center" | "right" | "justify";
  isBold: boolean;
  isItalic: boolean;
} {
  const styleM = pXml.match(/<w:pStyle\b[^>]*w:val="([^"]+)"/i);
  const style = styleM ? styleM[1] : "";
  const jcM = pXml.match(/<w:jc\b[^>]*w:val="([^"]+)"/i);
  const jv = (jcM ? jcM[1] : "").toLowerCase();
  const align =
    jv === "center" || jv === "right" || jv === "left"
      ? jv
      : jv === "both" || jv === "justify"
        ? "justify"
        : undefined;
  const isBold =
    /<w:b(?:\s*\/>|\s+w:val="(?:1|true|on)")/i.test(pXml) &&
    !/<w:b\s+w:val="(?:0|false|off)"/i.test(pXml);
  const isItalic =
    /<w:i(?:\s*\/>|\s+w:val="(?:1|true|on)")/i.test(pXml) &&
    !/<w:i\s+w:val="(?:0|false|off)"/i.test(pXml);
  return { style, align, isBold, isItalic };
}

function parseDocxXmlToRichBlocks(xml: string): RichDocBlock[] {
  const bodyMatch = xml.match(/<w:body\b[^>]*>([\s\S]*?)<\/w:body>/i);
  const bodyXml = bodyMatch ? bodyMatch[1] : xml;

  // Unwrap structured document tags (<w:sdt> / <w:sdtContent>) while preserving inner paragraphs/tables
  const flatXml = bodyXml
    .replace(/<w:sdtPr\b[^>]*>[\s\S]*?<\/w:sdtPr>/g, "")
    .replace(/<\/?w:sdt(?:Content|EndPr)?\b[^>]*>/g, "");

  const blocks: RichDocBlock[] = [];
  let inToc = false;

  // Walk top-level <w:tbl> and <w:p> elements in document order without splitting nested tables
  let pos = 0;
  const openTagRe = /<w:(tbl|p)(?=[\s/>])/g;

  while (pos < flatXml.length) {
    openTagRe.lastIndex = pos;
    const match = openTagRe.exec(flatXml);
    if (!match) break;

    const tag = match[1];
    const startIdx = match.index;
    const tagEnd = flatXml.indexOf(">", startIdx);
    if (tagEnd === -1) break;

    // Self-closing <w:p/>
    if (flatXml[tagEnd - 1] === "/") {
      pos = tagEnd + 1;
      continue;
    }

    // Find matching closing tag accounting for nesting
    const closeStr = `</w:${tag}>`;
    const openPrefix = `<w:${tag}`;
    let depth = 1;
    let scan = tagEnd + 1;
    let endIdx = -1;
    while (scan < flatXml.length && depth > 0) {
      const nextOpen = flatXml.indexOf(openPrefix, scan);
      const nextClose = flatXml.indexOf(closeStr, scan);
      if (nextClose === -1) break;
      if (nextOpen !== -1 && nextOpen < nextClose) {
        const chAfter = flatXml[nextOpen + openPrefix.length];
        if (chAfter === " " || chAfter === ">" || chAfter === "/") {
          const innerTagEnd = flatXml.indexOf(">", nextOpen);
          if (innerTagEnd !== -1 && flatXml[innerTagEnd - 1] !== "/") {
            depth += 1;
          }
          scan = innerTagEnd !== -1 ? innerTagEnd + 1 : nextOpen + openPrefix.length;
          continue;
        }
        scan = nextOpen + openPrefix.length;
        continue;
      }
      depth -= 1;
      if (depth === 0) {
        endIdx = nextClose + closeStr.length;
      }
      scan = nextClose + closeStr.length;
    }

    if (endIdx === -1) break;
    const chunk = flatXml.slice(startIdx, endIdx);
    pos = endIdx;

    if (tag === "tbl") {
      inToc = false;
      const rows: string[][] = [];
      const trRe = /<w:tr\b[^>]*>([\s\S]*?)<\/w:tr>/g;
      let trM: RegExpExecArray | null;
      while ((trM = trRe.exec(chunk)) !== null) {
        const rowCells: string[] = [];
        const tcRe = /<w:tc\b[^>]*>([\s\S]*?)<\/w:tc>/g;
        let tcM: RegExpExecArray | null;
        while ((tcM = tcRe.exec(trM[1])) !== null) {
          const cellParas: string[] = [];
          const cellPRe = /<w:p\b[^>]*>[\s\S]*?<\/w:p>/g;
          let cpM: RegExpExecArray | null;
          while ((cpM = cellPRe.exec(tcM[1])) !== null) {
            const pt = extractParagraphTextFromXml(cpM[0]);
            if (pt) cellParas.push(pt);
          }
          rowCells.push(cellParas.join(" ").trim());
        }
        if (rowCells.some((c) => c.length > 0)) {
          rows.push(rowCells);
        }
      }
      if (rows.length > 0) {
        const flatWords: string[] = [];
        const cellRanges: Array<Array<[number, number]>> = [];
        for (const r of rows) {
          const rRanges: Array<[number, number]> = [];
          for (const cell of r) {
            const ws = flatWords.length;
            const cWords = cell ? cell.split(/\s+/).filter(Boolean) : [];
            flatWords.push(...cWords);
            rRanges.push([ws, flatWords.length]);
          }
          cellRanges.push(rRanges);
        }
        if (flatWords.length > 0) {
          blocks.push({
            block_idx: blocks.length,
            kind: "tbl",
            text: rows.map((r) => r.join(" | ")).join("\n"),
            words: flatWords,
            rows,
            tableHeaderRows: 1,
            tableCellWordRanges: cellRanges,
          });
        }
      }
    } else {
      const text = extractParagraphTextFromXml(chunk);
      if (!text) continue;
      const words = text.split(/\s+/).filter(Boolean);
      if (words.length === 0) continue;

      const meta = parseDocxParagraphMeta(chunk);
      const styleLower = meta.style.toLowerCase();

      if (TOC_HEAD_RE.test(text)) {
        inToc = true;
        blocks.push({
          block_idx: blocks.length,
          kind: "tochead",
          text,
          words,
          align: meta.align || "center",
          isBold: true,
        });
      } else if (
        /^toc\d*/i.test(styleLower) ||
        (inToc && words.length <= 18 && /\s\d+$/.test(text))
      ) {
        inToc = true;
        const tocLvl =
          /^toc([2-9])/.test(styleLower) || /^\d+\.\d+/.test(text) ? 2 : 1;
        blocks.push({
          block_idx: blocks.length,
          kind: "toc",
          text,
          words,
          level: tocLvl,
          align: "toc",
        });
      } else {
        inToc = false;
        const headingStyleMatch = styleLower.match(/^(?:heading|title|subtitle)\s*(\d)?/);
        const isHeadingStyle = Boolean(headingStyleMatch);
        const isShortStandaloneHeading =
          words.length <= 16 &&
          !/[.!?]$/.test(text) &&
          (meta.isBold ||
            NUMBERED_HEADING_RE.test(text) ||
            REF_EXACT_HEADING_RE.test(text));

        if (isHeadingStyle || isShortStandaloneHeading) {
          const parsedLvl = headingStyleMatch?.[1]
            ? Number.parseInt(headingStyleMatch[1], 10)
            : /^\d+\.\d+/.test(text)
              ? 2
              : 1;
          blocks.push({
            block_idx: blocks.length,
            kind: "h",
            text,
            words,
            level: Number.isFinite(parsedLvl) ? parsedLvl : 1,
            isBold: true,
            align: meta.align,
          });
        } else {
          blocks.push({
            block_idx: blocks.length,
            kind: "p",
            text,
            words,
            isBold: meta.isBold,
            isItalic: meta.isItalic,
            align: meta.align,
          });
        }
      }
    }
  }

  return blocks;
}

function parsePlainTextToRichBlocks(text: string): RichDocBlock[] {
  const rawParagraphs = text
    .replace(/\r\n/g, "\n")
    .split(/\n+/)
    .map((p) => p.trim())
    .filter(Boolean);

  const blocks: RichDocBlock[] = [];
  let inToc = false;
  for (const para of rawParagraphs) {
    const words = para.split(/\s+/).filter(Boolean);
    if (words.length === 0) continue;

    if (TOC_HEAD_RE.test(para)) {
      inToc = true;
      blocks.push({
        block_idx: blocks.length,
        kind: "tochead",
        text: para,
        words,
        align: "center",
        isBold: true,
      });
    } else if (inToc && words.length <= 18 && /\s\d+$/.test(para)) {
      blocks.push({
        block_idx: blocks.length,
        kind: "toc",
        text: para,
        words,
        level: /^\d+\.\d+/.test(para) ? 2 : 1,
        align: "toc",
      });
    } else {
      inToc = false;
      // Preserve Markdown bullet lines (`- ...`, `* ...`, `• ...`) as `p` so AI bullet detection works!
      const isBulletLine = /^[-•*]\s+/.test(para);
      const isHeading =
        !isBulletLine &&
        words.length <= 12 &&
        !/[.!?]$/.test(para) &&
        (/^#{1,4}\s+/.test(para) ||
          NUMBERED_HEADING_RE.test(para) ||
          REF_EXACT_HEADING_RE.test(para));
      blocks.push({
        block_idx: blocks.length,
        kind: isHeading ? "h" : "p",
        text: para,
        words,
        level: /^\d+\.\d+/.test(para) ? 2 : 1,
        isBold: isHeading,
      });
    }
  }
  return blocks;
}

function stripHtmlTags(raw: string): string {
  return String(raw || "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

function decodeXmlEntities(raw: string): string {
  return raw
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => {
      const cp = Number.parseInt(hex, 16);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : " ";
    })
    .replace(/&#(\d+);/g, (_, dec) => {
      const cp = Number.parseInt(dec, 10);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : " ";
    });
}

function formatGmt7Now(): string {
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Ho_Chi_Minh",
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  });
  return `${fmt.format(new Date())} GMT+7`;
}

function randomSubmissionId(): string {
  const arr = new Uint8Array(10);
  if (typeof crypto !== "undefined" && crypto.getRandomValues) {
    crypto.getRandomValues(arr);
  }
  const digits = Array.from(arr)
    .map((n) => String(n % 10))
    .join("");
  return `trn:oid:::1:${digits}`;
}

function splitAtWordLimitClient(
  fullText: string,
  limit = BROWSER_GUEST_WORD_LIMIT
): {
  totalWords: number;
  analyzedWords: number;
  hiddenWordCount: number;
  firstLimitText: string;
  blurredPreviewSample: string;
} {
  const normalized = fullText.trim();
  if (!normalized) {
    return {
      totalWords: 0,
      analyzedWords: 0,
      hiddenWordCount: 0,
      firstLimitText: "",
      blurredPreviewSample: "",
    };
  }
  const parts = normalized.split(/(\s+)/);
  let wordCount = 0;
  const visibleParts: string[] = [];
  const overflowParts: string[] = [];
  let overflowCount = 0;

  for (const token of parts) {
    if (!token) continue;
    if (/^\s+$/.test(token)) {
      if (wordCount < limit) {
        visibleParts.push(token);
      } else if (overflowCount > 0 && overflowCount < 240) {
        overflowParts.push(token.includes("\n") ? "\n\n" : " ");
      }
      continue;
    }
    wordCount += 1;
    if (wordCount <= limit) {
      visibleParts.push(token);
    } else if (overflowCount < 240) {
      overflowCount += 1;
      overflowParts.push(token);
    }
  }

  return {
    totalWords: wordCount,
    analyzedWords: Math.min(wordCount, limit),
    hiddenWordCount: Math.max(0, wordCount - limit),
    firstLimitText: visibleParts.join("").trim(),
    blurredPreviewSample: overflowParts.join("").trim(),
  };
}

function decodePdfLiteralString(raw: string): string {
  let out = "";
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    if (ch !== "\\") {
      out += ch;
      continue;
    }
    const next = raw[i + 1];
    if (next === undefined) break;
    i += 1;
    if (next === "n") out += "\n";
    else if (next === "r") out += "\r";
    else if (next === "t") out += "\t";
    else if (next === "(" || next === ")" || next === "\\") out += next;
    else if (/[0-7]/.test(next)) {
      let oct = next;
      if (/[0-7]/.test(raw[i + 1] ?? "")) {
        oct += raw[i + 1];
        i += 1;
      }
      if (/[0-7]/.test(raw[i + 1] ?? "")) {
        oct += raw[i + 1];
        i += 1;
      }
      const code = Number.parseInt(oct, 8);
      if (Number.isFinite(code)) out += String.fromCharCode(code);
    } else {
      out += next;
    }
  }
  return out;
}

function decodePdfHexString(hex: string): string {
  const clean = hex.replace(/\s+/g, "");
  if (clean.length < 2) return "";
  if (clean.toUpperCase().startsWith("FEFF")) {
    let out = "";
    for (let i = 4; i + 3 < clean.length; i += 4) {
      const code = Number.parseInt(clean.slice(i, i + 4), 16);
      if (Number.isFinite(code) && code > 0) out += String.fromCharCode(code);
    }
    return out;
  }
  let out = "";
  for (let i = 0; i + 1 < clean.length; i += 2) {
    const code = Number.parseInt(clean.slice(i, i + 2), 16);
    if (code >= 32 && code <= 255) out += String.fromCharCode(code);
  }
  return out;
}

function extractTextFromPdfContentStream(content: string): string {
  const chunks: string[] = [];
  const btBlocks = content.match(/BT[\s\S]*?ET/g) ?? [content];
  for (const blk of btBlocks) {
    const parts: string[] = [];
    const tokenRe = /\((?:\\.|[^\\)])*\)\s*(?:Tj|'|")|\[(?:[^\]])*\]\s*TJ|<([0-9A-Fa-f\s]+)>\s*Tj/g;
    let m: RegExpExecArray | null;
    while ((m = tokenRe.exec(blk)) !== null) {
      const full = m[0];
      if (m[1]) {
        parts.push(decodePdfHexString(m[1]));
      } else if (full.startsWith("[")) {
        const innerRe = /\((?:\\.|[^\\)])*\)|<([0-9A-Fa-f\s]+)>/g;
        let im: RegExpExecArray | null;
        while ((im = innerRe.exec(full)) !== null) {
          if (im[1]) parts.push(decodePdfHexString(im[1]));
          else parts.push(decodePdfLiteralString(im[0].slice(1, -1)));
        }
      } else {
        const endIdx = full.lastIndexOf(")");
        if (endIdx > 1) {
          parts.push(decodePdfLiteralString(full.slice(1, endIdx)));
        }
      }
    }
    const line = parts.join(" ").replace(/\s+/g, " ").trim();
    if (line.length > 0) chunks.push(line);
  }
  return chunks.join("\n");
}

async function tryInflateBytes(rawBytes: Uint8Array): Promise<Uint8Array | null> {
  if (typeof DecompressionStream === "undefined") return null;
  for (const algo of ["deflate", "deflate-raw"] as const) {
    try {
      const ds = new DecompressionStream(algo);
      const writer = ds.writable.getWriter();
      const copy = new Uint8Array(rawBytes.byteLength);
      copy.set(rawBytes);
      void writer.write(copy);
      void writer.close();
      const buf = await new Response(ds.readable).arrayBuffer();
      return new Uint8Array(buf);
    } catch {
      // Try next algorithm
    }
  }
  return null;
}

async function extractPdfTextInBrowser(bytes: Uint8Array): Promise<string> {
  // Primary: use pdfjs-dist so Unicode / Vietnamese CIDFont + ToUnicode CMaps extract accurately
  if (typeof window !== "undefined") {
    try {
      const pdfjsLib = await import("pdfjs-dist");
      if (!pdfjsLib.GlobalWorkerOptions.workerSrc) {
        pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
          "pdfjs-dist/build/pdf.worker.min.mjs",
          import.meta.url
        ).toString();
      }
      const loadingTask = pdfjsLib.getDocument({ data: bytes.slice() });
      const pdf = await loadingTask.promise;
      const pageLimit = Math.min(pdf.numPages, 120);
      const pageTexts: string[] = [];
      for (let p = 1; p <= pageLimit; p += 1) {
        const page = await pdf.getPage(p);
        const content = await page.getTextContent();
        let line = "";
        let lastY: number | null = null;
        const lines: string[] = [];
        for (const item of content.items) {
          if (!("str" in item)) continue;
          const str = item.str;
          const y = Array.isArray(item.transform) ? Math.round(item.transform[5]) : null;
          if (lastY !== null && y !== null && Math.abs(y - lastY) > 4) {
            if (line.trim()) lines.push(line.trim());
            line = str;
          } else {
            line += line && str && !line.endsWith(" ") && !str.startsWith(" ") ? ` ${str}` : str;
          }
          if (y !== null) lastY = y;
        }
        if (line.trim()) lines.push(line.trim());
        if (lines.length > 0) pageTexts.push(lines.join("\n"));
      }
      await loadingTask.destroy();
      const joined = pageTexts
        .join("\n\n")
        .replace(/[ \t]+/g, " ")
        .replace(/\n{3,}/g, "\n\n")
        .normalize("NFC")
        .trim();
      if (joined.length >= 20) return joined;
    } catch {
      // Fallback to raw Flate stream parser below
    }
  }

  const latin = new TextDecoder("latin1").decode(bytes);
  const collected: string[] = [];
  const streamRe = /stream\r?\n([\s\S]*?)endstream/g;
  let m: RegExpExecArray | null;
  let processedStreams = 0;

  while ((m = streamRe.exec(latin)) !== null && processedStreams < 80) {
    processedStreams += 1;
    const rawStr = m[1];
    if (!rawStr || rawStr.length < 4) continue;
    const streamBytes = new Uint8Array(rawStr.length);
    for (let i = 0; i < rawStr.length; i += 1) {
      streamBytes[i] = rawStr.charCodeAt(i) & 0xff;
    }

    const inflated = await tryInflateBytes(streamBytes);
    let contentText = "";
    if (inflated) {
      contentText = new TextDecoder("latin1").decode(inflated);
    } else {
      contentText = rawStr;
    }

    if (contentText.includes("Tj") || contentText.includes("TJ")) {
      const extracted = extractTextFromPdfContentStream(contentText);
      if (extracted) collected.push(extracted);
    }
  }

  return collected
    .join("\n\n")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .normalize("NFC")
    .trim();
}

export async function extractFileTextInBrowser(file: File): Promise<{
  text: string;
  wordCount: number;
  isVietnamese: boolean;
  richBlocks?: RichDocBlock[];
  fileSizeBytes?: number;
}> {
  if (!file || file.size === 0) {
    throw new Error("Tệp tải lên đang trống.");
  }
  if (file.size > BROWSER_MAX_FILE_BYTES) {
    throw new Error("Tệp vượt quá giới hạn tối đa 15MB.");
  }

  const lowerName = file.name.toLowerCase();
  const ext = lowerName.endsWith(".docx")
    ? ".docx"
    : lowerName.endsWith(".pdf")
      ? ".pdf"
      : lowerName.endsWith(".txt")
        ? ".txt"
        : lowerName.endsWith(".md")
          ? ".md"
          : "";

  if (!ext) {
    throw new Error("Chỉ hỗ trợ các định dạng .docx, .pdf, .txt hoặc .md.");
  }

  const arrayBuf = await file.arrayBuffer();
  const bytes = new Uint8Array(arrayBuf);

  // Reject executable binaries (MZ / ELF)
  if (
    bytes.length >= 4 &&
    ((bytes[0] === 0x4d && bytes[1] === 0x5a) ||
      (bytes[0] === 0x7f &&
        bytes[1] === 0x45 &&
        bytes[2] === 0x4c &&
        bytes[3] === 0x46))
  ) {
    throw new Error("Định dạng tệp thực thi không được phép tải lên.");
  }

  let extracted = "";
  let richBlocks: RichDocBlock[] | undefined;
  if (ext === ".txt" || ext === ".md") {
    const probeLen = Math.min(4096, bytes.length);
    for (let i = 0; i < probeLen; i += 1) {
      if (bytes[i] === 0x00) {
        throw new Error("Tệp văn bản (.txt/.md) chứa dữ liệu nhị phân không hợp lệ.");
      }
    }
    extracted = new TextDecoder("utf-8").decode(bytes).normalize("NFC").trim();
    richBlocks = parsePlainTextToRichBlocks(extracted);
  } else if (ext === ".docx") {
    if (
      bytes.length < 4 ||
      bytes[0] !== 0x50 ||
      bytes[1] !== 0x4b ||
      bytes[2] !== 0x03 ||
      bytes[3] !== 0x04
    ) {
      throw new Error(
        "Tệp .docx không đúng cấu trúc Word hợp lệ (nếu đang dùng .doc cũ, vui lòng lưu lại sang .docx)."
      );
    }
    let zip: JSZip;
    try {
      zip = await JSZip.loadAsync(arrayBuf);
    } catch {
      throw new Error("Không thể giải nén tệp .docx (tệp bị lỗi hoặc đặt mật khẩu).");
    }
    const docEntry = zip.file("word/document.xml");
    if (!docEntry || Object.keys(zip.files).length > 2500) {
      throw new Error("Cấu trúc tệp .docx không hợp lệ.");
    }
    const xml = await docEntry.async("string");
    if (xml.length > 10 * 1024 * 1024) {
      throw new Error("Nội dung giải nén .docx vượt quá giới hạn an toàn 10MB.");
    }
    richBlocks = parseDocxXmlToRichBlocks(xml);
    if (richBlocks.length > 0) {
      extracted = richBlocks
        .map((b) =>
          b.kind === "tbl" && b.rows
            ? b.rows.map((r) => r.join(" | ")).join("\n")
            : b.text
        )
        .join("\n\n")
        .trim();
    } else {
      const withBreaks = xml
        .replace(/<w:instrText\b[^>]*>[\s\S]*?<\/w:instrText>/g, "")
        .replace(/<w:delText\b[^>]*>[\s\S]*?<\/w:delText>/g, "")
        .replace(/<w:tab\b[^>]*\/>/g, " ")
        .replace(/<w:br\b[^>]*\/>/g, "\n")
        .replace(/<\/w:p>/g, "\n")
        .replace(/<[^>]+>/g, "");
      extracted = decodeXmlEntities(withBreaks)
        .normalize("NFC")
        .replace(/[ \t]+/g, " ")
        .replace(/\n\s*\n+/g, "\n\n")
        .trim();
      richBlocks = parsePlainTextToRichBlocks(extracted);
    }
  } else {
    // .pdf
    const head = new TextDecoder("latin1").decode(
      bytes.subarray(0, Math.min(1024, bytes.length))
    );
    if (!head.includes("%PDF-")) {
      throw new Error("Tệp .pdf không đúng định dạng PDF hợp lệ.");
    }
    extracted = await extractPdfTextInBrowser(bytes);
    richBlocks = parsePlainTextToRichBlocks(extracted);
  }

  const wordCount = extracted ? extracted.split(/\s+/).filter(Boolean).length : 0;
  if (wordCount < 15) {
    throw new Error(
      ext === ".pdf"
        ? "Không trích xuất được đủ chữ từ tệp PDF này (có thể là PDF scan ảnh hoặc mã hóa font đặc biệt). Vui lòng tải tệp .docx hoặc chuyển sang tab Dán văn bản."
        : "Nội dung tệp quá ngắn (cần tối thiểu 15 từ để đối chiếu)."
    );
  }

  return {
    text: extracted,
    wordCount,
    isVietnamese: isVietnameseDocumentText(extracted),
    richBlocks,
    fileSizeBytes: file.size,
  };
}

// ============================================================================
// BROWSER-DIRECT CORS OPEN-SOURCE CONNECTORS (ZERO VERCEL SERVERLESS CPU)
// ============================================================================

async function fetchJsonSimpleCors(url: string): Promise<unknown | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), CORS_FETCH_TIMEOUT_MS);
  try {
    // Simple GET request with no custom forbidden headers -> avoids CORS preflight
    const res = await fetch(url, {
      method: "GET",
      signal: controller.signal,
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function formatCitation(
  author: string,
  title: string,
  venue: string,
  year: string
): string {
  const a = author.replace(/\s+/g, " ").trim().replace(/\.$/, "");
  const t = title.replace(/\s+/g, " ").trim().replace(/^["“]|["”]$/g, "");
  const v = venue.replace(/\s+/g, " ").trim();
  const y = year.replace(/\s+/g, " ").trim();
  const body = [t ? `"${t}"` : "", v, y].filter(Boolean).join(", ");
  if (a && body) return `${a}. ${body}`;
  return body || (a ? `${a}.` : "Academic Publication");
}

function reconstructOpenAlexAbstract(
  invIdx: Record<string, number[]> | null | undefined
): string {
  if (!invIdx || typeof invIdx !== "object") return "";
  let maxPos = 0;
  for (const positions of Object.values(invIdx)) {
    if (Array.isArray(positions)) {
      for (const p of positions) if (p > maxPos) maxPos = p;
    }
  }
  const words = new Array<string>(Math.min(maxPos + 1, 1400)).fill("");
  for (const [word, positions] of Object.entries(invIdx)) {
    if (!Array.isArray(positions)) continue;
    for (const p of positions) {
      if (p >= 0 && p < words.length) words[p] = word;
    }
  }
  return words.filter(Boolean).join(" ").trim();
}

async function browserFetchCrossref(query: string): Promise<CandidateDoc[]> {
  const encoded = encodeURIComponent(query.slice(0, 140));
  const data = (await fetchJsonSimpleCors(
    `https://api.crossref.org/works?query.bibliographic=${encoded}&rows=3&mailto=support@assignmart.forum&select=DOI,title,abstract,container-title,URL,author,published,issued`
  )) as { message?: { items?: Array<Record<string, unknown>> } } | null;
  if (!data?.message?.items) return [];
  const out: CandidateDoc[] = [];
  for (const it of data.message.items) {
    const title = Array.isArray(it.title) ? String(it.title.join(" ")).trim() : "";
    const abstract = stripHtmlTags(String(it.abstract ?? ""));
    const container = Array.isArray(it["container-title"])
      ? String((it["container-title"] as string[]).join(" ")).trim()
      : "";
    const doi = String(it.DOI ?? "").trim();
    const link = String(it.URL ?? "") || (doi ? `https://doi.org/${doi}` : "");
    const authors = Array.isArray(it.author)
      ? (it.author as Array<Record<string, string>>)
          .slice(0, 3)
          .map((a) => [a.given, a.family].filter(Boolean).join(" ") || a.name || "")
          .filter(Boolean)
          .join(", ")
      : "";
    const issued = (it.published || it.issued) as { "date-parts"?: number[][] } | undefined;
    const yearStr = issued?.["date-parts"]?.[0]?.[0] ? String(issued["date-parts"][0][0]) : "";
    const venue = container || "Crossref Publications";
    const text = `${title}. ${abstract}`.replace(/^\.\s*|\s*\.$/g, "").trim();
    if (text.split(/\s+/).length >= 8) {
      out.push({
        sourceId: `crossref:${doi || title.slice(0, 32)}`,
        category: classifySourceCategoryV3({
          rawCategory: "Publication",
          provider: "crossref",
          title,
          venue,
          url: link,
        }),
        name: formatCitation(authors, title || venue, venue, yearStr),
        title: title || venue,
        url: link,
        doi: doi || undefined,
        text,
        provider: "crossref",
      });
    }
  }
  return out;
}

async function browserFetchOpenAlex(query: string): Promise<CandidateDoc[]> {
  const encoded = encodeURIComponent(query.slice(0, 140));
  const data = (await fetchJsonSimpleCors(
    `https://api.openalex.org/works?search=${encoded}&per-page=3&mailto=support@assignmart.forum`
  )) as { results?: Array<Record<string, unknown>> } | null;
  if (!data?.results) return [];
  const out: CandidateDoc[] = [];
  for (const w of data.results) {
    const title = String(w.title ?? "").trim();
    const abstract = reconstructOpenAlexAbstract(
      w.abstract_inverted_index as Record<string, number[]> | undefined
    );
    const loc = (w.primary_location as Record<string, unknown> | undefined) ?? {};
    const src = (loc.source as Record<string, unknown> | undefined) ?? {};
    const venue = String(src.display_name ?? "").trim() || "OpenAlex";
    const authorships = Array.isArray(w.authorships)
      ? (w.authorships as Array<{ author?: { display_name?: string } }>)
      : [];
    const authors = authorships
      .slice(0, 3)
      .map((a) => a.author?.display_name ?? "")
      .filter(Boolean)
      .join(", ");
    const yearStr = w.publication_year ? String(w.publication_year) : "";
    const link = String(loc.landing_page_url ?? w.doi ?? w.id ?? "");
    const text = `${title}. ${abstract}`.replace(/^\.\s*|\s*\.$/g, "").trim();
    if (text.split(/\s+/).length >= 8) {
      const doiRaw = String(w.doi ?? "").replace(/^https?:\/\/doi\.org\//i, "").trim();
      out.push({
        sourceId: `openalex:${String(w.id ?? title.slice(0, 32))}`,
        category: classifySourceCategoryV3({
          rawCategory: "Publication",
          provider: "openalex",
          title,
          venue,
          url: link,
          resourceType: String(w.type ?? ""),
        }),
        name: formatCitation(authors, title || "OpenAlex Paper", venue, yearStr),
        title: title || "OpenAlex Paper",
        url: link,
        doi: doiRaw || undefined,
        text,
        provider: "openalex",
      });
    }
  }
  return out;
}

async function browserFetchDoaj(query: string): Promise<CandidateDoc[]> {
  const encoded = encodeURIComponent(query.slice(0, 110));
  const data = (await fetchJsonSimpleCors(
    `https://doaj.org/api/search/articles/${encoded}?pageSize=3`
  )) as { results?: Array<{ id?: string; bibjson?: Record<string, unknown> }> } | null;
  if (!data?.results) return [];
  const out: CandidateDoc[] = [];
  for (const rec of data.results) {
    const bj = rec.bibjson ?? {};
    const title = stripHtmlTags(String(bj.title ?? ""));
    const abstract = stripHtmlTags(String(bj.abstract ?? ""));
    const authors = Array.isArray(bj.author)
      ? (bj.author as Array<{ name?: string }>)
          .slice(0, 3)
          .map((a) => a.name ?? "")
          .filter(Boolean)
          .join(", ")
      : "";
    const journal = bj.journal as { title?: string } | undefined;
    const venue = journal?.title || "DOAJ Open Access";
    const yearStr = String(bj.year ?? "").trim();
    const links = Array.isArray(bj.link) ? (bj.link as Array<{ url?: string }>) : [];
    const link = links.find((l) => l.url)?.url ?? "";
    const text = `${title}. ${abstract}`.replace(/^\.\s*|\s*\.$/g, "").trim();
    if (text.split(/\s+/).length >= 8) {
      out.push({
        sourceId: `doaj:${rec.id || title.slice(0, 32)}`,
        category: "Publication",
        name: formatCitation(authors, title || "DOAJ Article", venue, yearStr),
        title: title || "DOAJ Article",
        url: link,
        text,
        provider: "doaj",
      });
    }
  }
  return out;
}

async function browserFetchHal(query: string): Promise<CandidateDoc[]> {
  const encoded = encodeURIComponent(query.slice(0, 130));
  const data = (await fetchJsonSimpleCors(
    `https://api.archives-ouvertes.fr/search/?q=${encoded}&wt=json&rows=3&fl=docid,docType_s,title_s,abstract_s,authFullName_s,uri_s,doiId_s,producedDateY_i,journalTitle_s`
  )) as { response?: { docs?: Array<Record<string, unknown>> } } | null;
  if (!data?.response?.docs) return [];
  const out: CandidateDoc[] = [];
  for (const d of data.response.docs) {
    const rawT = d.title_s;
    const title = stripHtmlTags(Array.isArray(rawT) ? String(rawT[0] ?? "") : String(rawT ?? ""));
    const rawA = d.abstract_s;
    const abstract = stripHtmlTags(Array.isArray(rawA) ? String(rawA[0] ?? "") : String(rawA ?? ""));
    const rawAuth = d.authFullName_s;
    const authors = Array.isArray(rawAuth)
      ? rawAuth.slice(0, 3).map(String).join(", ")
      : String(rawAuth ?? "");
    const venue = String(d.journalTitle_s ?? "").trim() || "HAL Open Science";
    const yearStr = d.producedDateY_i ? String(d.producedDateY_i) : "";
    const rawUri = d.uri_s;
    const link = Array.isArray(rawUri) ? String(rawUri[0] ?? "") : String(rawUri ?? "");
    const doi = String(d.doiId_s ?? "").trim();
    const docType = String(d.docType_s ?? "").toUpperCase();
    const text = `${title}. ${abstract}`.replace(/^\.\s*|\s*\.$/g, "").trim();
    if (text.split(/\s+/).length >= 8) {
      out.push({
        sourceId: `hal:${String(d.docid ?? title.slice(0, 32))}`,
        category:
          docType === "THESE" || docType === "MEM" || docType === "HDR"
            ? "Submitted works"
            : classifySourceCategoryV3({
                rawCategory: "Publication",
                provider: "hal",
                title,
                venue,
                url: link,
                resourceType: docType,
              }),
        name: formatCitation(authors, title || "HAL Manuscript", venue, yearStr),
        title: title || "HAL Manuscript",
        url: link,
        doi: doi || undefined,
        text,
        provider: "hal",
      });
    }
  }
  return out;
}

async function browserFetchWikimedia(
  query: string,
  domain: string,
  providerKey: string,
  rows = 3
): Promise<CandidateDoc[]> {
  const encoded = encodeURIComponent(query.slice(0, 120));
  const data = (await fetchJsonSimpleCors(
    `https://${domain}/w/api.php?origin=*&action=query&generator=search&gsrsearch=${encoded}&gsrlimit=${rows}&prop=extracts|info&inprop=url&explaintext=1&exchars=25000&format=json`
  )) as {
    query?: { pages?: Record<string, { pageid?: number; title?: string; extract?: string; fullurl?: string }> };
  } | null;
  if (!data?.query?.pages) return [];
  const out: CandidateDoc[] = [];
  for (const pg of Object.values(data.query.pages)) {
    const title = String(pg.title ?? "").trim();
    const extract = String(pg.extract ?? "").trim();
    const link =
      pg.fullurl ||
      `https://${domain}/wiki/${encodeURIComponent(title.replace(/\s+/g, "_"))}`;
    const text = `${title}. ${extract}`.replace(/^\.\s*|\s*\.$/g, "").trim();
    if (text.split(/\s+/).length >= 10) {
      out.push({
        sourceId: `${providerKey}:${pg.pageid ?? title}`,
        category: "Internet",
        name: domain,
        title,
        url: link,
        text,
        provider: providerKey,
      });
    }
  }
  return out;
}

async function fetchDeepSourcesBatch(params: {
  queries: string[];
  citedUrls?: string[];
  isVietnamese: boolean;
}): Promise<{ candidates: CandidateDoc[]; providers: string[] }> {
  if (typeof window === "undefined" || !window.location?.origin?.startsWith("http")) {
    return { candidates: [], providers: [] };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7_500);
  try {
    const res = await fetch("/api/plagiarism/deep-sources", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(params),
      signal: controller.signal,
    });
    if (!res.ok) return { candidates: [], providers: [] };
    const data = (await res.json()) as {
      candidates?: CandidateDoc[];
      queriedProviders?: string[];
    } | null;
    if (!data || !Array.isArray(data.candidates)) {
      return { candidates: [], providers: [] };
    }
    return {
      candidates: data.candidates,
      providers: Array.isArray(data.queriedProviders) ? data.queriedProviders : [],
    };
  } catch {
    return { candidates: [], providers: [] };
  } finally {
    clearTimeout(timer);
  }
}

export async function runBrowserOpenSourceAndAiScan(params: {
  text: string;
  filename: string;
  inputSource: "paste" | "file";
  isAuthenticated: boolean;
  fullMode: boolean;
  submissionIdOverride?: string;
  submissionDateOverride?: string;
  remainingFreeFullChecks?: number;
  richBlocks?: RichDocBlock[];
  fileSizeBytes?: number;
  onProgress?: NeuralAiProgressCallback;
  neuralScorerOverride?: NeuralWindowScorer | null;
  extraCandidates?: CandidateDocV3[];
  disableRemoteLookup?: boolean;
}): Promise<PlagiarismCheckPublicDto> {
  const fullText = params.text.normalize("NFC").trim();
  const split = splitAtWordLimitClient(fullText, BROWSER_GUEST_WORD_LIMIT);
  if (split.totalWords < 15) {
    throw new Error(
      "Nội dung văn bản quá ngắn (cần tối thiểu 15 từ để phân tích)."
    );
  }

  const textToAnalyze = params.fullMode ? fullText : split.firstLimitText;
  const isVnDoc = isVietnameseDocumentText(fullText);

  // Strict Business Rule:
  // - Logged-in FILE upload with Vietnamese content -> AI check is STRICTLY BLOCKED.
  // - Copy-Paste outside (or quick copy-paste tab) -> Vietnamese AI check allowed freely!
  const aiBlockedForVietnameseFile =
    params.isAuthenticated && params.inputSource === "file" && isVnDoc;
  const aiBlockedReason = aiBlockedForVietnameseFile
    ? VIETNAMESE_FILE_AI_BLOCKED_MESSAGE
    : null;

  const blocks: InternalBlock[] =
    params.fullMode && params.richBlocks && params.richBlocks.length > 0
      ? params.richBlocks.map((b, idx) => ({
          ...b,
          block_idx: idx,
          words: [...b.words],
        }))
      : parsePlainTextToRichBlocks(textToAnalyze);

  const refSet = findReferenceBlockIndices(blocks);

  // 1. Stratified TF-IDF + Exact-Quote Query Planner covering 100% of document
  params.onProgress?.("Đang trích xuất cụm truy vấn trọng tâm & trích dẫn toàn bài...");
  const maxQueries = params.fullMode ? 18 : 6;
  const plannedQueries = extractTurnitinGradeQueries({
    blocks,
    refSet,
    maxTotalQueries: maxQueries,
  });
  const queries = plannedQueries.map((q) => q.text);
  const citedUrls = extractDocumentUrlsAndDois(fullText, 6);

  const providers: Array<{ key: string; fn: (q: string) => Promise<CandidateDoc[]> }> = [
    { key: "crossref", fn: browserFetchCrossref },
    { key: "openalex", fn: browserFetchOpenAlex },
    { key: "doaj", fn: browserFetchDoaj },
    { key: "hal", fn: browserFetchHal },
    {
      key: "wikipedia-en",
      fn: (q) => browserFetchWikimedia(q, "en.wikipedia.org", "wikipedia-en", 3),
    },
    {
      key: "wikibooks-en",
      fn: (q) => browserFetchWikimedia(q, "en.wikibooks.org", "wikibooks-en", 2),
    },
    {
      key: "wikiversity-en",
      fn: (q) => browserFetchWikimedia(q, "en.wikiversity.org", "wikiversity-en", 2),
    },
    {
      key: "wikisource-en",
      fn: (q) => browserFetchWikimedia(q, "en.wikisource.org", "wikisource-en", 2),
    },
  ];
  if (isVnDoc) {
    providers.push({
      key: "wikipedia-vi",
      fn: (q) => browserFetchWikimedia(q, "vi.wikipedia.org", "wikipedia-vi", 3),
    });
    providers.push({
      key: "wikibooks-vi",
      fn: (q) => browserFetchWikimedia(q, "vi.wikibooks.org", "wikibooks-vi", 2),
    });
    providers.push({
      key: "wikisource-vi",
      fn: (q) => browserFetchWikimedia(q, "vi.wikisource.org", "wikisource-vi", 2),
    });
  }

  const queriedProviderSet = new Set<string>(providers.map((p) => p.key));
  const rawCandidates: CandidateDoc[] = [...(params.extraCandidates ?? [])];

  // 2. Run REAL Multi-Repository Plagiarism Retrieval & Neural AI Analysis IN PARALLEL!
  const retrievalPromise = (async () => {
    if (params.disableRemoteLookup || (queries.length === 0 && citedUrls.length === 0)) {
      return;
    }
    params.onProgress?.("Đang quét trực tiếp 16+ kho học thuật, luận văn & nguồn mở toàn cầu...");

    const corsTasks: Array<Promise<CandidateDoc[]>> = [];
    if (queries.length > 0) {
      // Primary query across every CORS provider
      for (const p of providers) corsTasks.push(p.fn(queries[0]));

      // Stratified queries across Crossref, OpenAlex, DOAJ, HAL & full-text Wikimedia
      for (let qi = 1; qi < queries.length; qi += 1) {
        const q = queries[qi];
        if (qi <= 8) {
          corsTasks.push(browserFetchCrossref(q));
          corsTasks.push(browserFetchOpenAlex(q));
          corsTasks.push(
            browserFetchWikimedia(
              q,
              isVnDoc ? "vi.wikipedia.org" : "en.wikipedia.org",
              isVnDoc ? "wikipedia-vi" : "wikipedia-en",
              2
            )
          );
        } else {
          // Even deeper coverage on long essays (queries 9..17)
          corsTasks.push(browserFetchOpenAlex(q));
          corsTasks.push(
            browserFetchWikimedia(
              q,
              isVnDoc ? "vi.wikipedia.org" : "en.wikipedia.org",
              isVnDoc ? "wikipedia-vi" : "wikipedia-en",
              2
            )
          );
        }
        if (qi <= 4) {
          corsTasks.push(browserFetchDoaj(q));
          corsTasks.push(browserFetchHal(q));
        }
      }
    }

    // Parallel server-side deep-sources batches (arXiv HTML, Europe PMC fullTextXML, PubMed,
    // OpenAIRE theses, DataCite v2, Zenodo, OSF, Internet Archive, optional commercial web search)
    const deepTasks: Array<Promise<{ candidates: CandidateDoc[]; providers: string[] }>> = [];
    if (queries.length > 0 || citedUrls.length > 0) {
      deepTasks.push(
        fetchDeepSourcesBatch({
          queries: queries.slice(0, 6),
          citedUrls: citedUrls.slice(0, 3),
          isVietnamese: isVnDoc,
        })
      );
      if (params.fullMode && queries.length > 6) {
        deepTasks.push(
          fetchDeepSourcesBatch({
            queries: queries.slice(6, 12),
            citedUrls: citedUrls.slice(3, 6),
            isVietnamese: isVnDoc,
          })
        );
      }
    }

    const [corsSettled, deepSettled] = await Promise.all([
      Promise.allSettled(corsTasks),
      Promise.allSettled(deepTasks),
    ]);

    for (const item of corsSettled) {
      if (item.status === "fulfilled") rawCandidates.push(...item.value);
    }
    for (const item of deepSettled) {
      if (item.status === "fulfilled") {
        rawCandidates.push(...item.value.candidates);
        for (const pk of item.value.providers) queriedProviderSet.add(pk);
      }
    }
  })();

  const aiPromise = aiBlockedForVietnameseFile
    ? Promise.resolve(null)
    : analyzeDocumentAiV3({
        blocks,
        refSet,
        isVietnameseDoc: isVnDoc,
        fullMode: params.fullMode,
        neuralScorer:
          params.neuralScorerOverride !== undefined
            ? params.neuralScorerOverride
            : scoreWindowsWithBrowserNeuralAi,
        onProgress: params.onProgress,
      });

  const [, aiResult] = await Promise.all([retrievalPromise, aiPromise]);

  params.onProgress?.("Đang so khớp 3 tầng (nguyên văn, biến thể hình thái, paraphrase) & dựng báo cáo...");
  if (typeof window !== "undefined") {
    await new Promise((r) => setTimeout(r, 0));
  }

  // 3. Turnitin-Grade 3-Tier Similarity Alignment & Source Attribution
  const simResult = scoreDocumentSimilarityV3({
    blocks,
    refSet,
    candidates: rawCandidates,
    minMatchWords: 7,
  });

  const {
    overallSimilarityPct,
    matchedWords,
    candidateSourcesEvaluated,
    allSources,
    categories,
    matchGroups,
    simByBlock,
    pdfSimSpans,
  } = simResult;

  const aiByBlock = aiResult?.aiByBlock ?? new Map<number, Map<number, "ai_only" | "ai_revised">>();
  const pdfAiSpans: PdfAiSpan[] = aiResult?.pdfAiSpans ?? [];
  const aiQualifyingWords = aiResult?.qualifyingWords ?? 0;
  const aiOnlyPct = aiResult?.aiOnlyPct ?? 0;
  const aiRevisedPct = aiResult?.aiRevisedPct ?? 0;
  const flaggedSpans = aiResult?.flaggedSpans ?? 0;
  const aiLowScoreMasked = aiResult?.lowScoreMasked ?? false;
  const aiDetectedPct: number | null = aiBlockedForVietnameseFile
    ? null
    : aiResult?.detectedPct ?? 0;
  const humanPct = aiDetectedPct === null ? 0 : Math.max(0, 100 - aiDetectedPct);

  // Build annotated segments preserving paragraph breaks
  const annotatedSegments: AnnotatedTextSegment[] = [];
  blocks.forEach((blk, bIdx) => {
    const simMap = simByBlock.get(blk.block_idx);
    const aiMap = aiByBlock.get(blk.block_idx);
    let curHl: AnnotatedTextSegment["highlight"] | null = null;
    let curSrc: number | undefined;
    let curWords: string[] = [];

    const flush = () => {
      if (curWords.length === 0 || curHl === null) return;
      const prefix =
        annotatedSegments.length > 0 &&
        !annotatedSegments[annotatedSegments.length - 1].text.endsWith("\n")
          ? " "
          : "";
      annotatedSegments.push({
        text: `${prefix}${curWords.join(" ")}`,
        highlight: curHl,
        ...(curSrc !== undefined ? { sourceIdx: curSrc } : {}),
      });
      curWords = [];
    };

    for (let wi = 0; wi < blk.words.length; wi += 1) {
      const sIdx = simMap?.get(wi);
      const aLbl = aiMap?.get(wi);
      let hl: AnnotatedTextSegment["highlight"] = "none";
      if (sIdx !== undefined && aLbl) hl = "both";
      else if (sIdx !== undefined) hl = "similarity";
      else if (aLbl) hl = aLbl;

      if (curHl !== null && (hl !== curHl || sIdx !== curSrc)) flush();
      curHl = hl;
      curSrc = sIdx;
      curWords.push(blk.words[wi]);
    }
    flush();
    if (bIdx < blocks.length - 1) {
      annotatedSegments.push({ text: "\n\n", highlight: "none" });
    }
  });

  const subId = params.submissionIdOverride || randomSubmissionId();
  const subDate = params.submissionDateOverride || formatGmt7Now();

  return {
    mode: params.fullMode
      ? "AUTHENTICATED_FULL_REPORT"
      : params.isAuthenticated
        ? "QUOTA_EXHAUSTED_500_PREVIEW"
        : "GUEST_500_PREVIEW",
    engineMode: "BROWSER_OPEN_SOURCE",
    queriedProviders: [...queriedProviderSet],
    candidateSourcesEvaluated,
    submissionId: subId,
    submissionDate: subDate,
    downloadDate: subDate,
    originalFilename: params.filename,
    totalWords: split.totalWords,
    analyzedWords: params.fullMode ? split.totalWords : split.analyzedWords,
    wordLimit: params.fullMode ? null : BROWSER_GUEST_WORD_LIMIT,
    isTruncatedTo500: !params.fullMode && split.hiddenWordCount > 0,
    hiddenWordCount: params.fullMode ? 0 : split.hiddenWordCount,
    visibleTextPreview: split.firstLimitText,
    blurredOverflowText: params.fullMode ? "" : split.blurredPreviewSample,
    annotatedSegments,
    overallSimilarityPct,
    matchedWords,
    humanPct,
    aiBlockedForVietnameseFile,
    aiBlockedReason,
    aiDetection: {
      detectedPct: aiDetectedPct,
      aiOnlyPct,
      aiRevisedPct,
      flaggedSpans,
      belowThreshold: aiResult?.belowThreshold ?? false,
      usedNeuralModel: aiResult?.usedNeuralModel ?? false,
      neuralModelId: aiResult?.neuralModelId ?? null,
    },
    topSources: params.fullMode ? allSources.slice(0, 12) : allSources.slice(0, 3),
    hiddenSourcesCount: params.fullMode
      ? Math.max(0, allSources.length - 12)
      : Math.max(0, allSources.length - 3),
    categories,
    matchGroups,
    integrityFlags: detectIntegrityFlagsV3(textToAnalyze),
    canDownloadPdfs: params.fullMode,
    reportId: null,
    similarityPdfViewUrl: null,
    similarityPdfDownloadUrl: null,
    aiPdfViewUrl: null,
    aiPdfDownloadUrl: null,
    remainingFreeFullChecks: params.remainingFreeFullChecks ?? 0,
    fileSizeBytes: params.fileSizeBytes ?? new TextEncoder().encode(fullText).byteLength,
    aiQualifyingWords,
    aiLowScoreMasked,
    pdfBlocks: blocks,
    pdfSimSpans,
    pdfAiSpans,
  };
}

// ============================================================================
// BROWSER-SIDE FAITHFUL turnitin-report-gen PDF REPORT GENERATOR (0 MS VERCEL CPU)
// Keeps 100% of turnitin-report-gen's exact Cover Page, Overview, Top Sources,
// Submission Body, Multiply highlights, 3-column margin pills & PDF metadata.
// ============================================================================

export async function generateBrowserTurnitinSimPdfBlob(params: {
  type: "similarity" | "ai";
  result: PlagiarismCheckPublicDto;
  author: string;
}): Promise<Blob> {
  const { type, result, author } = params;
  if (type === "ai" && result.aiBlockedForVietnameseFile) {
    throw new Error(VIETNAMESE_FILE_AI_BLOCKED_MESSAGE);
  }

  const blocks =
    result.pdfBlocks && result.pdfBlocks.length > 0
      ? result.pdfBlocks
      : parsePlainTextToRichBlocks(
          result.annotatedSegments.map((s) => s.text).join("")
        );

  const isVnResult = isVietnameseDocumentText(
    blocks.slice(0, 12).map((b) => b.text).join(" ")
  );
  const pdfBytes = await buildTurnitinExactPdfBytes({
    type,
    fileName: result.originalFilename,
    fileSizeBytes: result.fileSizeBytes ?? Math.max(1024, result.totalWords * 7),
    authorTitle: author || "Student Submission",
    submissionId: result.submissionId,
    submissionDate: result.submissionDate,
    downloadDate: result.downloadDate,
    tags: ["Essay", "Academic Writing", isVnResult ? "Vietnamese" : "English"],
    blocks,
    overallSimilarityPct: result.overallSimilarityPct,
    sources: result.topSources.map((s, idx) => ({
      index: s.id ?? idx + 1,
      name: s.name,
      category:
        s.category === "Publication"
          ? "Publication"
          : s.category === "Submitted works"
            ? "Submitted works"
            : "Internet",
      pct: s.pct,
      matchedWords: s.matched_words,
      url: s.url,
    })),
    categories: result.categories,
    matchGroups: result.matchGroups.map((g) => ({
      code: g.code ?? "not_cited_or_quoted",
      count: g.count ?? 0,
      pct: g.pct,
    })),
    integrityFlags: result.integrityFlags.map((f) => ({
      flag_type: f.flag_type,
      count: f.count,
      description: f.description,
      suspect_chars: f.suspect_chars,
      page_count: f.page_count,
    })),
    similaritySpans: result.pdfSimSpans ?? [],
    aiDetectedPct: result.aiDetection.detectedPct,
    aiOnlyPct: result.aiDetection.aiOnlyPct,
    aiRevisedPct: result.aiDetection.aiRevisedPct,
    aiQualifyingWords: result.aiQualifyingWords ?? result.analyzedWords,
    aiBelowThreshold: result.aiDetection.belowThreshold,
    aiLowScoreMasked: result.aiLowScoreMasked ?? false,
    aiSpans: result.pdfAiSpans ?? [],
  });

  const safeCopy = new Uint8Array(pdfBytes.byteLength);
  safeCopy.set(pdfBytes);
  return new Blob([safeCopy], { type: "application/pdf" });
}
