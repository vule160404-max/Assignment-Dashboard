import type { ParsedWordDocument } from './wordHumanizer';

export interface SurgicalRangePatch {
  id: string;
  origStart: number;
  origEnd: number;
  before: string;
  after: string;
}

export interface AppliedOutputRange {
  id: string;
  origStart: number;
  origEnd: number;
  outStart: number;
  outEnd: number;
}

export interface SurgicalPreservationStats {
  totalOriginalChars: number;
  changedOriginalChars: number;
  untouchedPercent: number;
  totalParagraphs: number;
  changedParagraphs: number;
  untouchedParagraphs: number;
  patchCount: number;
}

export interface AppliedSurgicalResult {
  text: string;
  appliedRanges: AppliedOutputRange[];
  stats: SurgicalPreservationStats;
}

export interface DocxParagraphSpan {
  paraIndex: number;
  origStart: number;
  origEnd: number;
  text: string;
  skipReason?: 'table' | 'formula';
}

/**
 * Build joined plain text from a parsed .docx document while recording exact
 * character offsets for every non-empty XML <w:p> paragraph so untouched paragraphs,
 * tables, images, styles, headers and footers can be preserved verbatim on export.
 */
export function buildDocxTextAndParagraphSpans(doc: ParsedWordDocument): {
  fullText: string;
  spans: DocxParagraphSpan[];
} {
  const nonEmpty = doc.paragraphs.filter((p) => !p.isEmpty && p.text.trim().length > 0);
  const parts: string[] = [];
  const spans: DocxParagraphSpan[] = [];
  let cursor = 0;

  for (let i = 0; i < nonEmpty.length; i++) {
    const p = nonEmpty[i];
    if (i > 0) {
      parts.push('\n\n');
      cursor += 2;
    }
    const start = cursor;
    parts.push(p.text);
    cursor += p.text.length;
    spans.push({
      paraIndex: p.index,
      origStart: start,
      origEnd: cursor,
      text: p.text,
      skipReason: p.skipReason,
    });
  }

  return {
    fullText: parts.join(''),
    spans,
  };
}

function selectNonOverlappingPatches(
  originalText: string,
  patches: SurgicalRangePatch[]
): SurgicalRangePatch[] {
  const validSorted = patches
    .filter(
      (p) =>
        Number.isFinite(p.origStart) &&
        Number.isFinite(p.origEnd) &&
        p.origStart >= 0 &&
        p.origEnd > p.origStart &&
        p.origEnd <= originalText.length
    )
    .sort((a, b) => a.origStart - b.origStart || a.origEnd - b.origEnd);

  const nonOverlapping: SurgicalRangePatch[] = [];
  let lastEnd = -1;
  for (const p of validSorted) {
    if (p.origStart < lastEnd) continue;
    nonOverlapping.push(p);
    lastEnd = p.origEnd;
  }
  return nonOverlapping;
}

/**
 * Deterministic immutable-baseline patch applier.
 * Reconstructs the revised document strictly from `originalText` + sorted non-overlapping
 * `[origStart, origEnd] -> after` patches, mathematically guaranteeing that EVERY character
 * outside patched spans stays 100% identical to `originalText`.
 */
export function applySurgicalPatches(
  originalText: string,
  patches: SurgicalRangePatch[]
): AppliedSurgicalResult {
  const nonOverlapping = selectNonOverlappingPatches(originalText, patches);

  const outParts: string[] = [];
  const appliedRanges: AppliedOutputRange[] = [];
  let origCursor = 0;
  let outCursor = 0;
  let changedOriginalChars = 0;

  for (const p of nonOverlapping) {
    if (p.origStart > origCursor) {
      const unchanged = originalText.slice(origCursor, p.origStart);
      outParts.push(unchanged);
      outCursor += unchanged.length;
    }
    const outStart = outCursor;
    outParts.push(p.after);
    outCursor += p.after.length;
    appliedRanges.push({
      id: p.id,
      origStart: p.origStart,
      origEnd: p.origEnd,
      outStart,
      outEnd: outCursor,
    });
    changedOriginalChars += p.origEnd - p.origStart;
    origCursor = p.origEnd;
  }

  if (origCursor < originalText.length) {
    outParts.push(originalText.slice(origCursor));
  }

  // Paragraph preservation count
  const paraSpans = computeParagraphOffsets(originalText);
  let changedParagraphs = 0;
  for (const ps of paraSpans) {
    const touched = nonOverlapping.some(
      (p) => !(p.origEnd <= ps.start || p.origStart >= ps.end)
    );
    if (touched) changedParagraphs += 1;
  }

  const totalOriginalChars = originalText.length;
  const untouchedPercent =
    totalOriginalChars > 0
      ? Math.max(
          0,
          Math.min(
            100,
            Math.round(
              ((totalOriginalChars - changedOriginalChars) / totalOriginalChars) *
                1000
            ) / 10
          )
        )
      : 100;

  return {
    text: outParts.join(''),
    appliedRanges,
    stats: {
      totalOriginalChars,
      changedOriginalChars,
      untouchedPercent,
      totalParagraphs: paraSpans.length,
      changedParagraphs,
      untouchedParagraphs: Math.max(0, paraSpans.length - changedParagraphs),
      patchCount: nonOverlapping.length,
    },
  };
}

/**
 * Compute exact character spans of every non-empty paragraph inside plain text.
 */
export function computeParagraphOffsets(
  text: string
): Array<{ start: number; end: number }> {
  const spans: Array<{ start: number; end: number }> = [];
  const rx = /[^\n]+(?:\n(?!\n)[^\n]+)*/g;
  let m: RegExpExecArray | null;
  while ((m = rx.exec(text)) !== null) {
    if (m[0].trim().length > 0) {
      spans.push({ start: m.index, end: m.index + m[0].length });
    }
  }
  return spans;
}

/**
 * Map an original `[origStart, origEnd]` slice to its current `[outStart, outEnd]` position
 * in the patched output (assuming it does not overlap any already-applied patch).
 */
export function mapOriginalRangeToOutput(
  origStart: number,
  origEnd: number,
  appliedRanges: AppliedOutputRange[]
): { start: number; end: number } | null {
  let delta = 0;
  for (const r of appliedRanges) {
    if (r.origEnd <= origStart) {
      delta += r.outEnd - r.outStart - (r.origEnd - r.origStart);
    } else if (r.origStart < origEnd) {
      // Overlaps an already-applied patch
      return null;
    } else {
      break;
    }
  }
  return {
    start: origStart + delta,
    end: origEnd + delta,
  };
}

/**
 * Map a non-empty `[outStart, outEnd]` range in the patched output back to its exact
 * `[origStart, origEnd]` range in `originalText`. Returns `null` if the output range
 * overlaps any already-applied patch.
 */
export function mapOutputRangeToOriginal(
  outStart: number,
  outEnd: number,
  appliedRanges: AppliedOutputRange[]
): { origStart: number; origEnd: number } | null {
  if (outEnd <= outStart || outStart < 0) return null;
  let delta = 0;
  for (const r of appliedRanges) {
    if (r.outEnd <= outStart) {
      delta += r.outEnd - r.outStart - (r.origEnd - r.origStart);
    } else if (r.outStart < outEnd) {
      // Overlaps an already-applied patch
      return null;
    } else {
      break;
    }
  }
  const origStart = outStart - delta;
  const origEnd = outEnd - delta;
  if (origStart < 0 || origEnd <= origStart) return null;
  return { origStart, origEnd };
}

/**
 * Check whether `[start, end]` overlaps any range in `ranges`.
 */
export function hasRangeOverlap(
  start: number,
  end: number,
  ranges: Array<{ origStart: number; origEnd: number }>
): boolean {
  return ranges.some((r) => !(end <= r.origStart || start >= r.origEnd));
}

/**
 * Given original `.docx` paragraph spans and applied surgical patches anchored on `originalText`,
 * build the minimal `Record<paraIndex, updatedText>` map containing ONLY paragraphs whose text
 * actually changed. Untouched paragraphs are omitted so their XML remains 100% untouched.
 */
export function buildDocxParagraphPatchMap(
  originalText: string,
  spans: DocxParagraphSpan[],
  patches: SurgicalRangePatch[]
): {
  updatedParagraphs: Record<number, string>;
  touchedCount: number;
  skippedProtectedCount: number;
} {
  const nonOverlapping = selectNonOverlappingPatches(originalText, patches);
  const updatedParagraphs: Record<number, string> = {};
  let touchedCount = 0;
  let skippedProtectedCount = 0;

  for (const sp of spans) {
    const overlapping = nonOverlapping.filter(
      (p) => !(p.origEnd <= sp.origStart || p.origStart >= sp.origEnd)
    );

    if (overlapping.length === 0) continue;

    if (sp.skipReason === 'table' || sp.skipReason === 'formula') {
      skippedProtectedCount += 1;
      continue;
    }

    const parts: string[] = [];
    let cursor = sp.origStart;
    for (const p of overlapping) {
      const clampedStart = Math.max(sp.origStart, p.origStart);
      const clampedEnd = Math.min(sp.origEnd, p.origEnd);
      if (clampedStart > cursor) {
        parts.push(originalText.slice(cursor, clampedStart));
      }
      // If a patch spans multiple paragraphs, emit its replacement in the first paragraph it starts in
      if (p.origStart >= sp.origStart) {
        parts.push(p.after);
      }
      cursor = Math.max(cursor, clampedEnd);
    }
    if (cursor < sp.origEnd) {
      parts.push(originalText.slice(cursor, sp.origEnd));
    }

    const nextParaText = parts.join('').replace(/\s*\n+\s*/g, ' ').trim();
    if (nextParaText !== sp.text) {
      updatedParagraphs[sp.paraIndex] = nextParaText;
      touchedCount += 1;
    }
  }

  return {
    updatedParagraphs,
    touchedCount,
    skippedProtectedCount,
  };
}

function normalizeWhitespaceWithMap(str: string): {
  norm: string;
  startMap: number[];
  endMap: number[];
} {
  let norm = '';
  const startMap: number[] = [];
  const endMap: number[] = [];
  let i = 0;
  while (i < str.length && /\s/.test(str[i])) i++;
  while (i < str.length) {
    if (/\s/.test(str[i])) {
      const wsStart = i;
      while (i < str.length && /\s/.test(str[i])) i++;
      if (i < str.length) {
        norm += ' ';
        startMap.push(wsStart);
        endMap.push(i);
      }
    } else {
      norm += str[i];
      startMap.push(i);
      endMap.push(i + 1);
      i++;
    }
  }
  return { norm, startMap, endMap };
}

/**
 * Clean AI replacement text and deterministically strip any accidental echoed context
 * (prefix bleed from `textBefore`, suffix bleed from `textAfter`, markdown fences,
 * AI preambles, or unrequested wrapping quotes).
 */
export function sanitizeSurgicalReplacement(
  rawAiOutput: string,
  originalSnippet: string,
  textBefore: string,
  textAfter: string
): { text: string; rejectedReason?: string } {
  let cleaned = rawAiOutput
    .replace(/^```(?:text|markdown|md)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .replace(/<<<REVISE_START>>>|<<<REVISE_END>>>/g, '')
    .trim();

  // Strip common single-line LLM preambles
  cleaned = cleaned.replace(
    /^(?:here is the revised text|revised text|replacement|bản sửa|đoạn đã sửa|phần thay thế)\s*[:：]\s*/i,
    ''
  );

  // Strip outer quotation marks ONLY if originalSnippet was not itself quoted
  // and there are no internal closing quotes inside the wrapped text.
  const origStartsQuoted = /^["“']/.test(originalSnippet.trim());
  const origEndsQuoted = /["”']$/.test(originalSnippet.trim());
  if (!origStartsQuoted && !origEndsQuoted && cleaned.length >= 2) {
    const inner = cleaned.slice(1, -1);
    if (
      (cleaned.startsWith('"') && cleaned.endsWith('"') && !inner.includes('"')) ||
      (cleaned.startsWith('“') &&
        cleaned.endsWith('”') &&
        !inner.includes('”') &&
        !inner.includes('“'))
    ) {
      cleaned = inner.trim();
    }
  }

  // Preserve paragraph breaks ONLY if originalSnippet contained newlines
  const origHasNewline = /\n/.test(originalSnippet);
  if (!origHasNewline) {
    cleaned = cleaned.replace(/\s*\r?\n+\s*/g, ' ').replace(/[ \t]{2,}/g, ' ').trim();
  } else {
    cleaned = cleaned.replace(/\r\n/g, '\n').trim();
  }

  if (!cleaned) {
    return { text: '', rejectedReason: 'AI trả về đoạn thay thế rỗng.' };
  }

  const normOrig = normalizeWhitespaceWithMap(originalSnippet).norm;

  // 1. Strip echoed prefix bleed copied from immediately preceding context (handles \n\n breaks)
  const normBefore = normalizeWhitespaceWithMap(textBefore.slice(-160)).norm;
  if (normBefore.length >= 12) {
    const cleanedNorm = normalizeWhitespaceWithMap(cleaned);
    const maxCheck = Math.min(
      normBefore.length,
      Math.max(0, cleanedNorm.norm.length - 4)
    );
    for (let len = maxCheck; len >= 12; len--) {
      const candidate = normBefore.slice(-len);
      if (
        cleanedNorm.norm.startsWith(candidate) &&
        !normOrig.startsWith(candidate) &&
        cleanedNorm.norm.length > candidate.length + 2
      ) {
        const cutIdx = cleanedNorm.endMap[candidate.length - 1];
        cleaned = cleaned.slice(cutIdx).trimStart();
        break;
      }
    }
  }

  // 2. Strip echoed suffix bleed copied from immediately following context (handles \n\n breaks)
  const normAfter = normalizeWhitespaceWithMap(textAfter.slice(0, 160)).norm;
  if (normAfter.length >= 12) {
    const cleanedNorm = normalizeWhitespaceWithMap(cleaned);
    const maxCheck = Math.min(
      normAfter.length,
      Math.max(0, cleanedNorm.norm.length - 4)
    );
    for (let len = maxCheck; len >= 12; len--) {
      const candidate = normAfter.slice(0, len);
      if (
        cleanedNorm.norm.endsWith(candidate) &&
        !normOrig.endsWith(candidate) &&
        cleanedNorm.norm.length > candidate.length + 2
      ) {
        const cutIdx =
          cleanedNorm.startMap[cleanedNorm.norm.length - candidate.length];
        cleaned = cleaned.slice(0, cutIdx).trimEnd();
        break;
      }
    }
  }

  // 3. Over-expansion guard: block runaway AI rewrites that try to replace a short span with a giant passage
  const maxAllowedChars = Math.max(700, Math.round(originalSnippet.length * 4.2));
  if (cleaned.length > maxAllowedChars) {
    return {
      text: '',
      rejectedReason: `AI viết lan rộng quá phạm vi đoạn cần sửa (${cleaned.length} ký tự so với ${originalSnippet.length} ký tự gốc). Đã chặn để bảo vệ phần còn lại.`,
    };
  }

  // 4. Preserve original leading/trailing whitespace boundaries cleanly
  const leadSpace = /^\s+/.exec(originalSnippet)?.[0] || '';
  const trailSpace = /\s+$/.exec(originalSnippet)?.[0] || '';
  const finalText = `${leadSpace}${cleaned.trim()}${trailSpace}`;

  return { text: finalText };
}

function normalizeTypographicChars1To1(str: string): string {
  return str.replace(/[“”‘’–—\u00A0]/g, (ch) => {
    if (ch === '“' || ch === '”') return '"';
    if (ch === '‘' || ch === '’') return "'";
    if (ch === '–' || ch === '—') return '-';
    if (ch === '\u00A0') return ' ';
    return ch;
  });
}

/**
 * Find exact or flexible-whitespace range of `needle` inside `haystack`,
 * optionally preferring a location closest to `anchorStart` and skipping `usedRanges`.
 */
export function findAnchoredSnippetRange(
  haystack: string,
  needle: string,
  options?: {
    contextSentence?: string;
    anchorStart?: number;
    usedRanges?: Array<{ start: number; end: number }>;
  }
): { start: number; end: number; matchedText: string } | null {
  const cleanNeedle = needle.trim();
  if (!cleanNeedle || cleanNeedle.length < 2) return null;

  const overlapsUsed = (start: number, end: number) =>
    Boolean(options?.usedRanges?.some((r) => !(end <= r.start || start >= r.end)));

  // Collect all candidate matches (exact first, then 1:1 typographic-normalized, then flexible whitespace)
  const candidates: Array<{ start: number; end: number; matchedText: string }> = [];

  let exactCursor = 0;
  while (exactCursor < haystack.length) {
    const idx = haystack.indexOf(cleanNeedle, exactCursor);
    if (idx === -1) break;
    const end = idx + cleanNeedle.length;
    if (!overlapsUsed(idx, end)) {
      candidates.push({ start: idx, end, matchedText: haystack.slice(idx, end) });
    }
    exactCursor = idx + 1;
  }

  const normHaystack = normalizeTypographicChars1To1(haystack);
  const normNeedle = normalizeTypographicChars1To1(cleanNeedle);

  if (candidates.length === 0 && normNeedle.length >= 2) {
    let normCursor = 0;
    while (normCursor < normHaystack.length) {
      const idx = normHaystack.indexOf(normNeedle, normCursor);
      if (idx === -1) break;
      const end = idx + normNeedle.length;
      if (!overlapsUsed(idx, end)) {
        candidates.push({ start: idx, end, matchedText: haystack.slice(idx, end) });
      }
      normCursor = idx + 1;
    }
  }

  if (candidates.length === 0) {
    const tokens = normNeedle
      .split(/\s+/)
      .filter(Boolean)
      .map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    if (tokens.length > 0) {
      try {
        const rx = new RegExp(tokens.join('\\s+'), 'gi');
        let m: RegExpExecArray | null;
        while ((m = rx.exec(normHaystack)) !== null) {
          const start = m.index;
          const end = start + m[0].length;
          if (!overlapsUsed(start, end)) {
            candidates.push({ start, end, matchedText: haystack.slice(start, end) });
          }
          if (m[0].length === 0) rx.lastIndex++;
        }
      } catch {
        // ignore invalid regex
      }
    }
  }

  if (candidates.length === 0) return null;
  if (candidates.length === 1) return candidates[0];

  // Prefer candidate inside `contextSentence` if provided
  if (options?.contextSentence && options.contextSentence.trim().length >= cleanNeedle.length) {
    const ctxFound = findAnchoredSnippetRange(haystack, options.contextSentence.trim(), {
      anchorStart: options.anchorStart,
    });
    if (ctxFound) {
      const insideCtx = candidates.find(
        (c) => c.start >= ctxFound.start && c.end <= ctxFound.end
      );
      if (insideCtx) return insideCtx;
    }
  }

  // Prefer candidate closest to `anchorStart` if provided
  if (typeof options?.anchorStart === 'number' && Number.isFinite(options.anchorStart)) {
    const anchor = options.anchorStart;
    return candidates.reduce((best, cur) =>
      Math.abs(cur.start - anchor) < Math.abs(best.start - anchor) ? cur : best
    );
  }

  return candidates[0];
}

export interface ParsedSurgicalEditResult {
  applied: boolean;
  content: string;
  appliedCount: number;
  skippedCount: number;
  stats: SurgicalPreservationStats;
  changeSummary: string;
}

/**
 * String-aware trailing-comma repair for LLM JSON output.
 * Removes `,` immediately preceding `}` or `]` ONLY outside quoted strings.
 */
export function repairJsonTrailingCommas(rawJson: string): string {
  let out = '';
  let inString = false;
  let escaped = false;

  for (let i = 0; i < rawJson.length; i += 1) {
    const ch = rawJson[i];
    if (inString) {
      out += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
      out += ch;
      continue;
    }

    if (ch === ',') {
      let lookAhead = i + 1;
      while (lookAhead < rawJson.length && /\s/.test(rawJson[lookAhead])) {
        lookAhead += 1;
      }
      if (rawJson[lookAhead] === '}' || rawJson[lookAhead] === ']') {
        continue;
      }
    }

    out += ch;
  }

  return out;
}

/**
 * Parse a JSON surgical-edit response (`{ edits: [{ find, replace }], changeSummary }`)
 * and apply ONLY those verified spans onto `originalText`, guaranteeing 100% preservation
 * of all untouched sentences and paragraphs.
 */
export function parseAndApplySurgicalJsonEdits(
  originalText: string,
  rawAiResponse: string
): ParsedSurgicalEditResult | null {
  const cleaned = rawAiResponse
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  const objStart = cleaned.indexOf('{');
  const objEnd = cleaned.lastIndexOf('}');
  if (objStart === -1 || objEnd === -1 || objEnd <= objStart) return null;

  try {
    const jsonSlice = repairJsonTrailingCommas(cleaned.slice(objStart, objEnd + 1));
    const parsed = JSON.parse(jsonSlice) as {
      edits?: Array<{ find?: string; replace?: string }>;
      changeSummary?: string;
    };
    if (!Array.isArray(parsed.edits) || parsed.edits.length === 0) return null;

    const usedRanges: Array<{ start: number; end: number }> = [];
    const patches: SurgicalRangePatch[] = [];
    let skippedCount = 0;

    parsed.edits.forEach((edit, idx) => {
      const findStr = String(edit?.find || '').trim();
      const replaceRaw = String(edit?.replace ?? '');
      if (!findStr || findStr.length < 4) {
        skippedCount += 1;
        return;
      }

      const found = findAnchoredSnippetRange(originalText, findStr, { usedRanges });
      if (!found) {
        skippedCount += 1;
        return;
      }

      const textBefore = originalText.slice(Math.max(0, found.start - 140), found.start);
      const textAfter = originalText.slice(
        found.end,
        Math.min(originalText.length, found.end + 140)
      );
      const sanitized = sanitizeSurgicalReplacement(
        replaceRaw,
        found.matchedText,
        textBefore,
        textAfter
      );
      if (sanitized.rejectedReason || !sanitized.text) {
        skippedCount += 1;
        return;
      }

      usedRanges.push({ start: found.start, end: found.end });
      patches.push({
        id: `patch_${idx + 1}`,
        origStart: found.start,
        origEnd: found.end,
        before: found.matchedText,
        after: sanitized.text,
      });
    });

    if (patches.length === 0) return null;

    const applied = applySurgicalPatches(originalText, patches);
    const defaultSummary = `Đã sửa cục bộ ${patches.length} vị trí (giữ nguyên ${applied.stats.untouchedPercent}% nội dung gốc).`;
    return {
      applied: true,
      content: applied.text,
      appliedCount: patches.length,
      skippedCount,
      stats: applied.stats,
      changeSummary: String(parsed.changeSummary || '').trim() || defaultSummary,
    };
  } catch {
    return null;
  }
}
