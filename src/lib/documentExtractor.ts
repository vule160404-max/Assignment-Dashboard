import { countWords, parseDocxFile } from './wordHumanizer';

export const MAX_CHECKER_FILE_BYTES = 15 * 1024 * 1024; // 15 MB
export const MAX_CHECKER_TEXT_CHARS = 150_000;
export const MIN_CHECKER_TEXT_CHARS = 40;

export type SupportedDocumentExtension = 'pdf' | 'docx' | 'txt' | 'md';

export interface ExtractedDocumentPayload {
  text: string;
  wordCount: number;
  charCount: number;
  pageCount?: number;
  extension: SupportedDocumentExtension;
}

interface RawPdfLine {
  text: string;
  y: number;
  height: number;
}

const STANDALONE_PAGE_NUMBER_RE =
  /^(?:page\s+\d+(?:\s*(?:of|\/)\s*\d+)?|trang\s+\d+(?:\s*(?:\/|trên)\s*\d+)?|p\.\s*\d+|-\s*\d{1,4}\s*-|\[\s*\d{1,4}\s*\]|\|\s*\d{1,4}\s*\||\d{1,4}\s*\/\s*\d{1,4}|\d{1,4})$/i;

const STRUCTURAL_HEADING_LINE_RE =
  /^(?:#+\s+.+|(?:(?:section|chapter|part|phần|mục|chương)\s+\w+[:.\s-]+|\d+(?:\.\d+)*\.?\s+|[ivxlcdm]+\.\s+)?(?:abstract|introduction|literature\s+review|methodology|methods|results|findings|discussion|conclusion|conclusions|recommendations|references|reference\s+list|list\s+of\s+references|bibliography|works\s+cited|(?:danh\s+mục\s+)?tài\s+liệu\s+tham\s+khảo|appendix|appendices|phụ\s+lục|tóm\s+tắt|mở\s+đầu|kết\s+luận)\b.*)$/i;

function normalizeHeaderFooterFingerprint(line: string): string {
  return line
    .trim()
    .toLowerCase()
    .replace(/\d+/g, '#')
    .replace(/\s+/g, ' ');
}

function stripRecurringHeadersAndFooters(pagesLines: RawPdfLine[][]): RawPdfLine[][] {
  const nonEmptyPages = pagesLines.filter((lines) => lines.length > 0);
  if (nonEmptyPages.length === 0) return pagesLines;

  const minRepeatPages =
    nonEmptyPages.length >= 3 ? Math.ceil(nonEmptyPages.length * 0.6) : Infinity;

  const topCounts = new Map<string, number>();
  const bottomCounts = new Map<string, number>();

  if (Number.isFinite(minRepeatPages)) {
    for (const lines of nonEmptyPages) {
      const first = lines[0]?.text.trim() || '';
      if (first && first.length <= 120) {
        const key = normalizeHeaderFooterFingerprint(first);
        topCounts.set(key, (topCounts.get(key) || 0) + 1);
      }
      if (lines.length > 1) {
        const last = lines[lines.length - 1]?.text.trim() || '';
        if (last && last.length <= 120) {
          const key = normalizeHeaderFooterFingerprint(last);
          bottomCounts.set(key, (bottomCounts.get(key) || 0) + 1);
        }
      }
    }
  }

  return pagesLines.map((lines) => {
    if (lines.length === 0) return lines;
    let startIdx = 0;
    let endIdx = lines.length - 1;

    while (startIdx <= endIdx && startIdx < 2) {
      const candidate = lines[startIdx].text.trim();
      const fp = normalizeHeaderFooterFingerprint(candidate);
      const isPageNum = STANDALONE_PAGE_NUMBER_RE.test(candidate);
      const isRepeatedHeader =
        candidate.length <= 120 && (topCounts.get(fp) || 0) >= minRepeatPages;
      if (isPageNum || isRepeatedHeader) {
        startIdx++;
      } else {
        break;
      }
    }

    const bottomLimit = Math.max(startIdx, lines.length - 2);
    while (endIdx >= startIdx && endIdx >= bottomLimit) {
      const candidate = lines[endIdx].text.trim();
      const fp = normalizeHeaderFooterFingerprint(candidate);
      const isPageNum = STANDALONE_PAGE_NUMBER_RE.test(candidate);
      const isRepeatedFooter =
        candidate.length <= 120 && (bottomCounts.get(fp) || 0) >= minRepeatPages;
      if (isPageNum || isRepeatedFooter) {
        endIdx--;
      } else {
        break;
      }
    }

    return lines.slice(startIdx, endIdx + 1);
  });
}

function reconstructParagraphsFromPdfLines(lines: RawPdfLine[]): string {
  if (lines.length === 0) return '';

  const verticalSteps: number[] = [];
  for (let i = 1; i < lines.length; i++) {
    const dy = Math.abs(lines[i - 1].y - lines[i].y);
    if (dy > 2 && dy < 60) {
      verticalSteps.push(dy);
    }
  }
  verticalSteps.sort((a, b) => a - b);
  const medianStep =
    verticalSteps.length > 0
      ? verticalSteps[Math.floor(verticalSteps.length / 2)]
      : 14;

  const paragraphs: string[] = [];
  let current = '';

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i].text.replace(/\s+/g, ' ').trim();
    if (!rawLine) continue;

    if (!current) {
      current = rawLine;
      continue;
    }

    const prevLine = lines[i - 1];
    const dy = Math.abs(prevLine.y - lines[i].y);
    const isLargeGap = dy > Math.max(medianStep * 1.48, (prevLine.height || 10) * 1.75);
    const isHeadingLine =
      rawLine.length <= 90 && STRUCTURAL_HEADING_LINE_RE.test(rawLine);
    const prevWasHeading =
      current.length <= 90 && STRUCTURAL_HEADING_LINE_RE.test(current);
    const isBulletOrNumberedItem =
      /^(?:[-•*▪]\s+|\[\d+\]\s+|\d+\.\s+[A-ZÀ-Ỹ])/.test(rawLine);

    if (isLargeGap || isHeadingLine || prevWasHeading || isBulletOrNumberedItem) {
      paragraphs.push(current.trim());
      current = rawLine;
      continue;
    }

    // Rejoin LaTeX / academic end-of-line hyphenation: trans-\nformation -> transformation
    if (/[A-Za-zÀ-ỹ]{2,}-$/.test(current) && /^[a-zà-ỹ]{2,}/.test(rawLine)) {
      current = `${current.slice(0, -1)}${rawLine}`;
    } else {
      current = `${current} ${rawLine}`;
    }
  }

  if (current.trim()) {
    paragraphs.push(current.trim());
  }

  return paragraphs.join('\n\n');
}

export function normalizeLatexLineWrapHyphenation(text: string): string {
  return text
    .replace(/([A-Za-zÀ-ỹ]{2,})-\r?\n\s*([a-zà-ỹ]{2,})/g, '$1$2')
    .replace(/\u00AD/g, '');
}

/**
 * Extracts clean academic prose from a `.pdf` file on the client using dynamic import
 * (`await import('pdfjs-dist')`) so the initial bundle stays lightweight.
 */
export async function extractTextFromPdfFile(
  file: File
): Promise<{ text: string; pageCount: number }> {
  if (file.size > MAX_CHECKER_FILE_BYTES) {
    throw new Error(
      'Tệp PDF vượt quá giới hạn 15 MB. Vui lòng nén nhẹ hoặc gửi qua Zalo 0916045202 để được hỗ trợ.'
    );
  }

  const pdfjsLib = await import('pdfjs-dist');
  if (!pdfjsLib.GlobalWorkerOptions.workerSrc) {
    pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
      'pdfjs-dist/build/pdf.worker.min.mjs',
      import.meta.url
    ).toString();
  }

  const buffer = await file.arrayBuffer();
  const loadingTask = pdfjsLib.getDocument({ data: buffer });
  const pdf = await loadingTask.promise;

  try {
    const rawPages: RawPdfLine[][] = [];

    for (let p = 1; p <= pdf.numPages; p++) {
      const page = await pdf.getPage(p);
      const textContent = await page.getTextContent();
      const pageLines: RawPdfLine[] = [];

      let currentText = '';
      let currentY: number | null = null;
      let currentHeight = 11;

      for (const item of textContent.items) {
        if (!('str' in item)) continue;
        const str = item.str;
        const transform = Array.isArray(item.transform) ? item.transform : [];
        const y = typeof transform[5] === 'number' ? transform[5] : 0;
        const h =
          typeof item.height === 'number' && item.height > 0
            ? item.height
            : Math.abs(typeof transform[3] === 'number' ? transform[3] : 11);

        const yChanged =
          currentY !== null && Math.abs(y - currentY) > Math.max(3.5, currentHeight * 0.45);

        if (yChanged && currentText.trim()) {
          pageLines.push({
            text: currentText.trim(),
            y: currentY ?? y,
            height: currentHeight,
          });
          currentText = '';
        }

        if (currentY === null || yChanged || !currentText) {
          currentY = y;
          currentHeight = h || 11;
        }

        if (str) {
          if (
            currentText &&
            !currentText.endsWith(' ') &&
            !currentText.endsWith('-') &&
            !str.startsWith(' ') &&
            !/^[,.;:!?)\]}]/.test(str)
          ) {
            currentText += ' ';
          }
          currentText += str;
        }

        if ('hasEOL' in item && item.hasEOL) {
          if (currentText.trim()) {
            pageLines.push({
              text: currentText.trim(),
              y: currentY ?? y,
              height: currentHeight,
            });
          }
          currentText = '';
          currentY = null;
        }
      }

      if (currentText.trim()) {
        pageLines.push({
          text: currentText.trim(),
          y: currentY ?? 0,
          height: currentHeight,
        });
      }

      rawPages.push(pageLines);
    }

    const cleanedPages = stripRecurringHeadersAndFooters(rawPages);
    const pageParagraphs = cleanedPages
      .map((lines) => reconstructParagraphsFromPdfLines(lines))
      .filter((p) => p.trim().length > 0);

    const joined = normalizeLatexLineWrapHyphenation(pageParagraphs.join('\n\n')).trim();

    if (joined.replace(/\s+/g, ' ').trim().length < MIN_CHECKER_TEXT_CHARS) {
      throw new Error(
        'Tệp PDF này là bản scan dạng ảnh (không có lớp văn bản chọn được). Vui lòng tải bản Word (.docx) hoặc gửi file qua Zalo 0916045202 để đội ngũ hỗ trợ quét trực tiếp.'
      );
    }

    return {
      text: joined,
      pageCount: pdf.numPages,
    };
  } finally {
    await loadingTask.destroy();
  }
}

export async function extractDocumentForIntegrityCheck(
  file: File
): Promise<ExtractedDocumentPayload> {
  if (file.size > MAX_CHECKER_FILE_BYTES) {
    throw new Error(
      'Dung lượng tệp vượt quá giới hạn 15 MB. Vui lòng chọn tệp nhỏ hơn 15 MB hoặc gửi qua Zalo 0916045202.'
    );
  }

  const lower = file.name.toLowerCase();
  let extension: SupportedDocumentExtension;
  let extracted = '';
  let pageCount: number | undefined;

  if (lower.endsWith('.pdf')) {
    extension = 'pdf';
    const pdfRes = await extractTextFromPdfFile(file);
    extracted = pdfRes.text;
    pageCount = pdfRes.pageCount;
  } else if (lower.endsWith('.docx')) {
    extension = 'docx';
    const parsed = await parseDocxFile(file);
    extracted = parsed.paragraphs
      .filter((p) => !p.isEmpty && p.skipReason !== 'toc_or_textbox')
      .map((p) => p.text)
      .join('\n\n')
      .trim();
  } else if (lower.endsWith('.txt')) {
    extension = 'txt';
    extracted = normalizeLatexLineWrapHyphenation(await file.text()).trim();
  } else if (lower.endsWith('.md')) {
    extension = 'md';
    extracted = normalizeLatexLineWrapHyphenation(await file.text()).trim();
  } else {
    throw new Error(
      'Chỉ hỗ trợ tải lên tệp .pdf, Word (.docx), .txt hoặc .md.'
    );
  }

  if (extracted.length < MIN_CHECKER_TEXT_CHARS) {
    throw new Error(
      extension === 'pdf'
        ? 'Tệp PDF dạng ảnh scan không chứa đủ lớp chữ (< 40 ký tự). Vui lòng gửi file qua Zalo 0916045202 để được hỗ trợ.'
        : 'Tệp tải lên có ít hơn 40 ký tự văn bản nên chưa đủ dữ liệu để phân tích.'
    );
  }

  if (extracted.length > MAX_CHECKER_TEXT_CHARS) {
    throw new Error(
      `Văn bản trong tệp dài ${extracted.length.toLocaleString('vi-VN')} ký tự, vượt giới hạn 150.000 ký tự/lượt quét. Vui lòng tách chương hoặc gửi qua Zalo 0916045202 để quét Turnitin toàn bài.`
    );
  }

  return {
    text: extracted,
    wordCount: countWords(extracted),
    charCount: extracted.length,
    pageCount,
    extension,
  };
}
