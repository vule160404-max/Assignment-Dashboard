import {
  analyzeDocumentIntegrity,
  type AnalyzedSentence,
  type DetectedAiPhrase,
  type IntegrityAnalysisReport,
  type IntegrityCheckOptions,
  type MatchedSourceItem,
} from '../../server/integrityAnalyzer';
import { getSafeExternalUrl } from './utils';

export type {
  AnalyzedSentence,
  DetectedAiPhrase,
  IntegrityAnalysisReport,
  IntegrityCheckOptions,
  MatchedSourceItem,
};

const BRAND_SAFE_BADGE_COLORS = [
  '#DC2626', // Crimson
  '#D97706', // Amber
  '#0284C7', // Sky
  '#7C3AED', // Violet
  '#059669', // Emerald
  '#DB2777', // Pink
  '#EA580C', // Orange
  '#12489B', // Royal Academic Blue (replaces legacy #4F46E5 indigo)
];

const CLIENT_AI_PHRASE_PATTERNS: {
  phrase: string;
  regex: RegExp;
  category: DetectedAiPhrase['category'];
  weight: number;
}[] = [
  { phrase: 'delve into', regex: /\bdelv(e|es|ed|ing)\s+into\b/gi, category: 'cliche', weight: 28 },
  { phrase: 'plays a pivotal role', regex: /\bplay(s|ed|ing)?\s+a\s+(pivotal|crucial|vital|paramount)\s+role\b/gi, category: 'cliche', weight: 26 },
  { phrase: 'testament to', regex: /\ba\s+testament\s+to\b/gi, category: 'cliche', weight: 24 },
  { phrase: 'it is crucial to note', regex: /\bit\s+is\s+(crucial|essential|imperative|worth)\s+(to\s+note|noting)\b/gi, category: 'hedging', weight: 22 },
  { phrase: 'multifaceted', regex: /\bmultifaceted\b/gi, category: 'cliche', weight: 22 },
  { phrase: 'comprehensive overview', regex: /\bcomprehensive\s+(overview|analysis|understanding|framework)\b/gi, category: 'cliche', weight: 20 },
  { phrase: 'underscore the importance', regex: /\bunderscore(s|d|ing)?\s+the\s+(importance|need|significance)\b/gi, category: 'cliche', weight: 22 },
  { phrase: 'in today’s rapidly evolving', regex: /\bin\s+today['’]?s\s+rapidly\s+(evolving|changing)\b/gi, category: 'cliche', weight: 28 },
  { phrase: 'in conclusion, it is evident', regex: /\bin\s+conclusion,\s+it\s+is\s+(evident|clear)\b/gi, category: 'transition', weight: 22 },
  { phrase: 'tapestry of', regex: /\b(rich\s+)?tapestry\s+of\b/gi, category: 'cliche', weight: 26 },
  { phrase: 'landscape of', regex: /\b(ever-evolving|complex|dynamic)\s+landscape\s+of\b/gi, category: 'cliche', weight: 22 },
  { phrase: 'foster innovation', regex: /\bfoster(s|ing)?\s+(innovation|collaboration|growth)\b/gi, category: 'cliche', weight: 18 },
  { phrase: 'moreover,', regex: /^\s*moreover,/gim, category: 'transition', weight: 15 },
  { phrase: 'furthermore,', regex: /^\s*furthermore,/gim, category: 'transition', weight: 15 },
  { phrase: 'additionally,', regex: /^\s*additionally,/gim, category: 'transition', weight: 15 },
  { phrase: 'consequently,', regex: /^\s*consequently,/gim, category: 'transition', weight: 14 },
  { phrase: 'notably,', regex: /^\s*notably,/gim, category: 'transition', weight: 16 },
  { phrase: 'on the other hand,', regex: /^\s*on\s+the\s+other\s+hand,/gim, category: 'transition', weight: 12 },
  { phrase: 'đóng vai trò then chốt', regex: /đóng\s+vai\s+trò\s+(then\s+chốt|quan\s+trọng\s+hàng\s+đầu|cốt\s+lõi)/gi, category: 'cliche', weight: 24 },
  { phrase: 'bức tranh toàn cảnh', regex: /bức\s+tranh\s+(toàn\s+cảnh|đa\s+chiều)/gi, category: 'cliche', weight: 24 },
  { phrase: 'tổng kết lại, có thể thấy', regex: /(tổng\s+kết\s+lại|tóm\s+lại),?\s+có\s+thể\s+thấy/gi, category: 'transition', weight: 22 },
  { phrase: 'hơn thế nữa,', regex: /^\s*hơn\s+thế\s+nữa,/gim, category: 'transition', weight: 16 },
  { phrase: 'bên cạnh đó,', regex: /^\s*bên\s+cạnh\s+đó,/gim, category: 'transition', weight: 14 },
  { phrase: 'đáng chú ý là', regex: /đáng\s+chú\s+ý\s+là/gi, category: 'hedging', weight: 16 },
  { phrase: 'không chỉ ... mà còn', regex: /không\s+chỉ\s+[^.]{3,60}\s+mà\s+còn/gi, category: 'cliche', weight: 14 },
];

function countWordsSimple(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

function normalizeWordsSimple(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 0);
}

/**
 * Recognizes standard & numbered Reference headings (e.g. `6. References`, `5.0 Reference List`,
 * `VI. Tài liệu tham khảo`, `Danh mục tài liệu tham khảo:`).
 */
export function isAcademicReferenceHeading(paragraph: string): boolean {
  const clean = paragraph
    .replace(/^#+\s*/, '')
    .replace(/^\*+|\*+$/g, '')
    .trim();
  if (!clean || clean.length > 85) return false;
  return /^(?:(?:section|chapter|part|phần|mục|chương)\s+\w+[:.\s-]+|\d+(?:\.\d+)*[.)]?\s+|[ivxlcdm]+\.\s+)?(?:references|reference\s+list|list\s+of\s+references|bibliography|works\s+cited|(?:danh\s+mục\s+)?tài\s+liệu\s+tham\s+khảo)(?:\s*\([^)]{1,35}\))?\s*[:.]?$/i.test(
    clean
  );
}

/**
 * Recognizes Appendix / Post-Reference headings (`Appendix A`, `7. Appendices`, `Phụ lục 1`)
 * so `inReferenceSection` turns off instead of swallowing appendices.
 */
export function isAcademicAppendixHeading(paragraph: string): boolean {
  const clean = paragraph
    .replace(/^#+\s*/, '')
    .replace(/^\*+|\*+$/g, '')
    .trim();
  if (!clean || clean.length > 90) return false;
  return /^(?:(?:section|chapter|part|phần|mục)\s+\w+[:.\s-]+|\d+(?:\.\d+)*[.)]?\s+|[ivxlcdm]+\.\s+)?(?:appendix|appendices|phụ\s+lục)\b/i.test(
    clean
  );
}

function looksLikeStandaloneBibliographyEntry(paragraphText: string): boolean {
  const trimmed = paragraphText.trim();
  if (trimmed.length < 35 || trimmed.length > 650) return false;
  const startsWithAuthorYearOrIndex =
    /^(?:\[\d{1,3}\]|\d{1,3}\.)\s+[A-ZÀ-Ỹ]/.test(trimmed) ||
    /^[A-ZÀ-Ỹ][\p{L}'’-]+,\s*(?:[A-Z]\.|[A-ZÀ-Ỹ][\p{L}-]+)/u.test(trimmed);
  const hasBibSignals =
    /\b(?:19|20)\d{2}[a-z]?\b/.test(trimmed) &&
    /(?:doi\.org|https?:\/\/|\bdoi\s*:|\bvol\.|\bpp\.|available\s+at:|truy\s+cập\s+tại|\(\d{4}\))/i.test(
      trimmed
    );
  return startsWithAuthorYearOrIndex && hasBibSignals;
}

/**
 * Recognizes direct academic quotations in both double quotes ("...", “...”) and
 * UK/Australian Harvard single quotes ('...', ‘...’) without matching possessive apostrophes.
 */
export function isAcademicQuotedSentence(sentence: string): boolean {
  const trimmed = sentence.trim();
  if (!trimmed) return false;

  const doubleMatches = trimmed.match(/["“][^"”]{12,}["”]/g) || [];
  const singleMatches: string[] = [];
  const singleQuoteRegex =
    /(?:^|[\s([:])['‘]([^'’]{18,})['’](?=$|[\s.,;:!?)\]])/g;
  let match: RegExpExecArray | null;
  while ((match = singleQuoteRegex.exec(trimmed)) !== null) {
    const inner = match[1].trim();
    if (countWordsSimple(inner) >= 6) {
      singleMatches.push(inner);
    }
  }

  const allQuotes = [...doubleMatches, ...singleMatches];
  if (allQuotes.length === 0) return false;

  const quotedChars = allQuotes.reduce((sum, q) => sum + q.length, 0);
  const ratio = quotedChars / Math.max(1, trimmed.length);
  if (ratio >= 0.52) return true;

  const quotedWords = allQuotes.reduce((sum, q) => sum + countWordsSimple(q), 0);
  const hasCitationMarker =
    /\([^)]*\b(?:19|20)\d{2}[a-z]?\b[^)]*\)/.test(trimmed) ||
    /\bp{1,2}\.\s*\d+/.test(trimmed) ||
    /\[\d{1,3}\]/.test(trimmed);

  return quotedWords >= 8 && ratio >= 0.36 && hasCitationMarker;
}

function sanitizeAiReasonText(reason: string): string {
  return reason.replace(/\s*[—–]\s*/g, ' · ');
}

/**
 * Instant 0ms client-side recalculation of an IntegrityAnalysisReport when the user toggles
 * `excludeReferences` or `excludeQuotes`, with upgraded numbered-References, Appendix,
 * and Harvard single-quote detection.
 */
export function recomputeIntegrityReportWithFilters(
  baseReport: IntegrityAnalysisReport,
  filters: {
    excludeReferences: boolean;
    excludeQuotes: boolean;
  }
): IntegrityAnalysisReport {
  const paraOrder: number[] = [];
  const paraMap = new Map<number, AnalyzedSentence[]>();

  for (const s of baseReport.sentences) {
    let list = paraMap.get(s.paragraphIndex);
    if (!list) {
      list = [];
      paraMap.set(s.paragraphIndex, list);
      paraOrder.push(s.paragraphIndex);
    }
    list.push(s);
  }
  paraOrder.sort((a, b) => a - b);

  const paraTexts = paraOrder.map((pIdx) =>
    (paraMap.get(pIdx) || [])
      .map((s) => s.text)
      .join(' ')
      .trim()
  );

  // Detect natural reference status per paragraph (supporting numbered headings, Appendix cutoff, and orphan trailing bib)
  const paraIsRef = new Array<boolean>(paraOrder.length).fill(false);
  let inRefSection = false;
  for (let i = 0; i < paraOrder.length; i++) {
    const pText = paraTexts[i];
    const origAllRef =
      (paraMap.get(paraOrder[i]) || []).length > 0 &&
      (paraMap.get(paraOrder[i]) || []).every((s) => s.isExcludedReference);

    if (isAcademicReferenceHeading(pText)) {
      inRefSection = true;
    } else if (isAcademicAppendixHeading(pText)) {
      inRefSection = false;
    } else if (origAllRef && !isAcademicAppendixHeading(pText)) {
      inRefSection = true;
    }

    paraIsRef[i] = inRefSection;
  }

  // Detect orphan bibliography block in trailing 25% of paragraphs
  const tailStart = Math.floor(paraOrder.length * 0.75);
  let consecutiveBib = 0;
  for (let i = tailStart; i < paraOrder.length; i++) {
    if (looksLikeStandaloneBibliographyEntry(paraTexts[i])) {
      consecutiveBib++;
      if (consecutiveBib >= 3) {
        paraIsRef[i] = true;
        paraIsRef[i - 1] = true;
        paraIsRef[i - 2] = true;
      }
    } else {
      consecutiveBib = 0;
    }
  }

  const paraNaturalRefMap = new Map<number, boolean>();
  paraOrder.forEach((pIdx, idx) => {
    paraNaturalRefMap.set(pIdx, paraIsRef[idx]);
  });

  // Clone sentences & compute effective exclusion flags
  const sentences: AnalyzedSentence[] = baseReport.sentences.map((orig) => {
    const naturalRef = Boolean(paraNaturalRefMap.get(orig.paragraphIndex));
    const naturalQuote = isAcademicQuotedSentence(orig.text);
    const isExcludedReference = filters.excludeReferences && naturalRef;
    const isExcludedQuote =
      filters.excludeQuotes && !isExcludedReference && naturalQuote;

    return {
      ...orig,
      isExcludedReference,
      isExcludedQuote,
      aiReasons: orig.aiReasons.map(sanitizeAiReasonText),
    };
  });

  // Group paragraph active word counts for Burstiness / local uniformity
  const paragraphSentenceLengths = new Map<number, number[]>();
  for (const s of sentences) {
    if (!s.isExcludedReference && !s.isExcludedQuote && s.wordCount >= 4) {
      const arr = paragraphSentenceLengths.get(s.paragraphIndex) || [];
      arr.push(s.wordCount);
      paragraphSentenceLengths.set(s.paragraphIndex, arr);
    }
  }

  const activeSentences = sentences.filter(
    (s) => !s.isExcludedReference && !s.isExcludedQuote && s.wordCount >= 5
  );

  const allSentenceLengths = activeSentences.map((s) => s.wordCount);
  const avgLen =
    allSentenceLengths.length > 0
      ? allSentenceLengths.reduce((a, b) => a + b, 0) / allSentenceLengths.length
      : 0;
  const variance =
    allSentenceLengths.length > 1
      ? allSentenceLengths.reduce((acc, l) => acc + Math.pow(l - avgLen, 2), 0) /
        allSentenceLengths.length
      : 0;
  const stdDev = Math.sqrt(variance);

  const burstinessScore = Math.max(
    5,
    Math.min(100, Math.round((stdDev / Math.max(8, avgLen * 0.55)) * 100))
  );

  const activeWordTokens = normalizeWordsSimple(
    activeSentences.map((s) => s.text).join(' ')
  );
  const uniqueTokens = new Set(activeWordTokens);
  const rawTtr =
    activeWordTokens.length > 0
      ? uniqueTokens.size / Math.sqrt(activeWordTokens.length * 2)
      : 0.5;
  const lexicalDiversityScore = Math.max(
    10,
    Math.min(100, Math.round(rawTtr * 85))
  );

  const phraseCounts = new Map<
    string,
    { count: number; category: DetectedAiPhrase['category'] }
  >();
  let totalPhraseHits = 0;

  // Ensure every active sentence has accurate AI score & phrase counts
  for (const sent of sentences) {
    if (sent.isExcludedReference || sent.isExcludedQuote || sent.wordCount < 4) {
      continue;
    }

    let sentenceHitsAdded = false;
    for (const pat of CLIENT_AI_PHRASE_PATTERNS) {
      const matches = sent.text.match(pat.regex);
      if (matches && matches.length > 0) {
        totalPhraseHits += matches.length;
        const prev = phraseCounts.get(pat.phrase) || {
          count: 0,
          category: pat.category,
        };
        prev.count += matches.length;
        phraseCounts.set(pat.phrase, prev);
        sentenceHitsAdded = true;
      }
    }

    // Backfill AI score if sentence was previously excluded when server ran
    if (sent.aiProbability === 0) {
      let aiScore = 18;
      const reasons: string[] = [];

      if (sentenceHitsAdded) {
        for (const pat of CLIENT_AI_PHRASE_PATTERNS) {
          if (pat.regex.test(sent.text)) {
            aiScore += pat.weight;
            reasons.push(`Chứa cụm từ khuôn mẫu thường gặp ở AI: "${pat.phrase}"`);
          }
          pat.regex.lastIndex = 0;
        }
      }

      const paraLens = paragraphSentenceLengths.get(sent.paragraphIndex) || [];
      if (paraLens.length >= 3) {
        const pMean = paraLens.reduce((a, b) => a + b, 0) / paraLens.length;
        const pStd = Math.sqrt(
          paraLens.reduce((a, b) => a + Math.pow(b - pMean, 2), 0) /
            paraLens.length
        );
        if (pStd < 3.8 && sent.wordCount >= 14) {
          aiScore += 22;
          reasons.push(
            `Độ dài các câu trong đoạn quá đồng đều (độ lệch chuẩn ${pStd.toFixed(
              1
            )} từ · Burstiness thấp)`
          );
        } else if (pStd >= 8.5) {
          aiScore -= 14;
        }
      }

      const commaCount = (sent.text.match(/,/g) || []).length;
      if (sent.wordCount >= 18 && sent.wordCount <= 34 && commaCount >= 2) {
        aiScore += 14;
        reasons.push(
          'Nhịp câu phân tách mệnh đề cân đối đặc trưng của mô hình ngôn ngữ'
        );
      }

      if (/\b(19|20)\d{2}[a-z]?\b/.test(sent.text) && /\([^)]+\)/.test(sent.text)) {
        aiScore -= 8;
      }
      if (sent.wordCount <= 8) {
        aiScore -= 10;
      }
      if (burstinessScore < 42 && sent.wordCount >= 14) {
        aiScore += 12;
        if (reasons.length === 0) {
          reasons.push(
            'Nhịp điệu toàn bài đồng nhất cao (thiếu biến thiên độ dài câu tự nhiên)'
          );
        }
      }

      const clampedScore = Math.max(2, Math.min(98, Math.round(aiScore)));
      sent.aiProbability = clampedScore;
      sent.aiLevel =
        clampedScore >= 65 ? 'ai_high' : clampedScore >= 38 ? 'mixed' : 'human';
      sent.aiReasons =
        reasons.length > 0
          ? reasons
          : clampedScore >= 38
          ? ['Cấu trúc ngữ pháp và mật độ từ vựng mang tính chuẩn hóa cao']
          : ['Biến thiên cấu trúc và cách diễn đạt tự nhiên'];
    }
  }

  const analyzedWords = Math.max(
    1,
    sentences
      .filter((s) => !s.isExcludedReference && !s.isExcludedQuote)
      .reduce((sum, s) => sum + s.wordCount, 0)
  );

  // Recompute active source matches & re-index cleanly
  const origSourceById = new Map<number, MatchedSourceItem>(
    baseReport.sources.map((src) => [src.id, src])
  );
  const activeMatchesByOrigSource = new Map<
    number,
    { src: MatchedSourceItem; sentenceIds: string[]; matchedWordCount: number }
  >();

  for (const s of sentences) {
    if (s.isExcludedReference || s.isExcludedQuote || s.matchedSourceId === null) {
      s.matchedSourceId = null;
      continue;
    }
    const origSrc = origSourceById.get(s.matchedSourceId);
    if (!origSrc) {
      s.matchedSourceId = null;
      continue;
    }
    const entry = activeMatchesByOrigSource.get(origSrc.id) || {
      src: origSrc,
      sentenceIds: [],
      matchedWordCount: 0,
    };
    entry.sentenceIds.push(s.id);
    entry.matchedWordCount += s.wordCount;
    activeMatchesByOrigSource.set(origSrc.id, entry);
  }

  const sortedActiveSources = Array.from(activeMatchesByOrigSource.values()).sort(
    (a, b) => b.matchedWordCount - a.matchedWordCount
  );

  const remappedSourceId = new Map<number, number>();
  const recomputedSources: MatchedSourceItem[] = sortedActiveSources.map(
    (entry, idx) => {
      const newId = idx + 1;
      remappedSourceId.set(entry.src.id, newId);
      const rawColor =
        entry.src.badgeColor?.toUpperCase() === '#4F46E5'
          ? '#12489B'
          : entry.src.badgeColor ||
            BRAND_SAFE_BADGE_COLORS[idx % BRAND_SAFE_BADGE_COLORS.length];

      return {
        ...entry.src,
        id: newId,
        badgeColor: rawColor,
        matchedSentenceCount: entry.sentenceIds.length,
        matchedWordCount: entry.matchedWordCount,
        similarityPercent: Math.max(
          1,
          Math.min(100, Math.round((entry.matchedWordCount / analyzedWords) * 100))
        ),
      };
    }
  );

  for (const s of sentences) {
    if (s.matchedSourceId !== null) {
      s.matchedSourceId = remappedSourceId.get(s.matchedSourceId) ?? null;
    }
  }

  const totalMatchedWords = sentences
    .filter((s) => s.matchedSourceId !== null)
    .reduce((sum, s) => sum + s.wordCount, 0);

  const pubMatchedWords = sentences
    .filter((s) => {
      if (s.matchedSourceId === null) return false;
      const src = recomputedSources.find((item) => item.id === s.matchedSourceId);
      return Boolean(src && src.sourceType !== 'internet');
    })
    .reduce((sum, s) => sum + s.wordCount, 0);

  const netMatchedWords = sentences
    .filter((s) => {
      if (s.matchedSourceId === null) return false;
      const src = recomputedSources.find((item) => item.id === s.matchedSourceId);
      return Boolean(src && src.sourceType === 'internet');
    })
    .reduce((sum, s) => sum + s.wordCount, 0);

  const overallSimilarityPercent = Math.min(
    100,
    Math.round((totalMatchedWords / analyzedWords) * 100)
  );
  const publicationsSimilarityPercent = Math.min(
    100,
    Math.round((pubMatchedWords / analyzedWords) * 100)
  );
  const internetSimilarityPercent = Math.min(
    100,
    Math.round((netMatchedWords / analyzedWords) * 100)
  );

  const aiWeightedSum = activeSentences.reduce(
    (sum, s) => sum + s.aiProbability * s.wordCount,
    0
  );
  const activeAiWordTotal = Math.max(
    1,
    activeSentences.reduce((sum, s) => sum + s.wordCount, 0)
  );
  const overallAiPercent =
    activeSentences.length > 0
      ? Math.min(100, Math.round(aiWeightedSum / activeAiWordTotal))
      : 0;

  const highAiSentenceCount = activeSentences.filter(
    (s) => s.aiLevel === 'ai_high'
  ).length;
  const mixedAiSentenceCount = activeSentences.filter(
    (s) => s.aiLevel === 'mixed'
  ).length;
  const humanSentenceCount = activeSentences.filter(
    (s) => s.aiLevel === 'human'
  ).length;

  const detectedAiPhrases: DetectedAiPhrase[] = Array.from(
    phraseCounts.entries()
  )
    .map(([phrase, meta]) => ({
      phrase,
      count: meta.count,
      category: meta.category,
    }))
    .sort((a, b) => b.count - a.count);

  const structuralUniformityScore = Math.max(
    5,
    Math.min(100, 100 - burstinessScore)
  );
  const aiPhraseDensityScore = Math.min(
    100,
    Math.round(
      (totalPhraseHits / Math.max(1, activeSentences.length / 2.5)) * 100
    )
  );

  return {
    ...baseReport,
    analyzedWords,
    overallSimilarityPercent,
    publicationsSimilarityPercent,
    internetSimilarityPercent,
    overallAiPercent,
    forensics: {
      burstinessScore,
      lexicalDiversityScore,
      structuralUniformityScore,
      aiPhraseDensityScore,
      avgSentenceLengthWords: Number(avgLen.toFixed(1)),
      sentenceLengthStdDev: Number(stdDev.toFixed(1)),
      highAiSentenceCount,
      mixedAiSentenceCount,
      humanSentenceCount,
    },
    detectedAiPhrases,
    sources: recomputedSources,
    sentences,
  };
}

export async function runIntegrityCheck(params: {
  text: string;
  title?: string;
  excludeReferences?: boolean;
  excludeQuotes?: boolean;
}): Promise<IntegrityAnalysisReport> {
  const effectiveFilters = {
    excludeReferences: params.excludeReferences ?? true,
    excludeQuotes: params.excludeQuotes ?? true,
  };

  try {
    const resp = await fetch('/api/check/analyze', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    });

    const rawText = await resp.text().catch(() => '');
    let parsed: (IntegrityAnalysisReport & { error?: string }) | null = null;
    try {
      parsed = JSON.parse(rawText) as IntegrityAnalysisReport & { error?: string };
    } catch {
      // non-json response
    }

    if (resp.ok && parsed && Array.isArray(parsed.sentences)) {
      return recomputeIntegrityReportWithFilters(parsed, effectiveFilters);
    }

    // If serverless endpoint fails (e.g. 500/502/504/404), execute directly in browser via CORS-enabled scholarly APIs
    if (resp.status >= 500 || resp.status === 404 || !parsed) {
      const localReport = await analyzeDocumentIntegrity(params.text, {
        title: params.title,
        excludeReferences: params.excludeReferences,
        excludeQuotes: params.excludeQuotes,
      });
      return recomputeIntegrityReportWithFilters(localReport, effectiveFilters);
    }

    throw new Error(
      parsed.error || `Không thể phân tích tài liệu (HTTP ${resp.status}).`
    );
  } catch (err) {
    if (err instanceof TypeError) {
      const localReport = await analyzeDocumentIntegrity(params.text, {
        title: params.title,
        excludeReferences: params.excludeReferences,
        excludeQuotes: params.excludeQuotes,
      });
      return recomputeIntegrityReportWithFilters(localReport, effectiveFilters);
    }
    throw err;
  }
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function openPrintableIntegrityReport(
  report: IntegrityAnalysisReport
): boolean {
  const win = window.open('', '_blank', 'width=960,height=800');
  if (!win) return false;

  const paragraphsMap = new Map<number, AnalyzedSentence[]>();
  for (const s of report.sentences) {
    const list = paragraphsMap.get(s.paragraphIndex) || [];
    list.push(s);
    paragraphsMap.set(s.paragraphIndex, list);
  }

  const sourceColorMap = new Map<number, string>(
    report.sources.map((src) => [src.id, src.badgeColor])
  );

  const paragraphsHtml = Array.from(paragraphsMap.entries())
    .sort(([a], [b]) => a - b)
    .map(([, sents]) => {
      const spans = sents
        .map((s) => {
          if (s.isExcludedReference || s.isExcludedQuote) {
            return `<span style="color:#71717a;font-style:italic;">${escapeHtml(
              s.text
            )}</span>`;
          }
          if (s.matchedSourceId !== null) {
            const color = sourceColorMap.get(s.matchedSourceId) || '#DC2626';
            return `<span style="background:${color}18;border-bottom:2px solid ${color};padding:1px 2px;border-radius:3px;"><sup style="background:${color};color:#fff;font-size:9px;font-weight:700;padding:0 4px;border-radius:3px;margin-right:3px;">${s.matchedSourceId}</sup>${escapeHtml(
              s.text
            )}</span>`;
          }
          if (s.aiLevel === 'ai_high') {
            return `<span style="background:#fef3c7;border-bottom:2px solid #d97706;padding:1px 2px;border-radius:3px;">${escapeHtml(
              s.text
            )}</span>`;
          }
          if (s.aiLevel === 'mixed') {
            return `<span style="background:#ede9fe;padding:1px 2px;border-radius:3px;">${escapeHtml(
              s.text
            )}</span>`;
          }
          return escapeHtml(s.text);
        })
        .join(' ');
      return `<p style="margin:0 0 12px 0;line-height:1.7;font-size:13px;color:#0f172a;">${spans}</p>`;
    })
    .join('');

  const sourcesRows =
    report.sources.length > 0
      ? report.sources
          .map((src) => {
            const safeUrl = getSafeExternalUrl(src.url);
            const safeLinkHtml = safeUrl
              ? ` · <a href="${escapeHtml(
                  safeUrl
                )}" target="_blank" rel="noopener noreferrer" style="color:#12489B;">${escapeHtml(
                  safeUrl
                )}</a>`
              : '';
            return `
          <tr>
            <td style="padding:8px 10px;border-bottom:1px solid #e4e4e7;">
              <span style="display:inline-block;background:${src.badgeColor};color:#fff;font-weight:700;font-size:11px;padding:2px 6px;border-radius:4px;">${src.id}</span>
            </td>
            <td style="padding:8px 10px;border-bottom:1px solid #e4e4e7;">
              <div style="font-weight:600;color:#0f172a;font-size:12px;">${escapeHtml(
                src.title
              )}</div>
              <div style="font-size:11px;color:#64748b;margin-top:2px;">${escapeHtml(
                src.authorOrVenue
              )}${src.year ? ` (${escapeHtml(src.year)})` : ''}${safeLinkHtml}</div>
            </td>
            <td style="padding:8px 10px;border-bottom:1px solid #e4e4e7;text-align:right;font-family:monospace;font-weight:700;color:#0f172a;">
              ${src.similarityPercent}%
            </td>
          </tr>`;
          })
          .join('')
      : `<tr><td colspan="3" style="padding:14px;text-align:center;color:#64748b;font-size:12px;">Không phát hiện nguồn trùng lặp đáng kể trong cơ sở dữ liệu Crossref, OpenAlex & Internet.</td></tr>`;

  const html = `<!doctype html>
<html lang="vi">
<head>
  <meta charset="utf-8" />
  <title>Báo cáo Kiểm định Đạo văn & AI · ${escapeHtml(report.reportId)}</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; margin: 32px; color: #0f172a; background: #fff; }
    @media print { body { margin: 16mm; } .no-print { display: none; } }
  </style>
</head>
<body>
  <div style="display:flex;justify-content:space-between;align-items:flex-start;border-bottom:2px solid #0f172a;padding-bottom:16px;margin-bottom:16px;">
    <div>
      <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.08em;color:#12489B;">AssignTrack Integrity Check (For Reference Only)</div>
      <h1 style="margin:4px 0 6px 0;font-size:20px;">${escapeHtml(report.title)}</h1>
      <div style="font-size:12px;color:#52525b;">Mã báo cáo: <strong>${escapeHtml(
        report.reportId
      )}</strong> · Thời gian quét: ${escapeHtml(
    new Date(report.analyzedAt).toLocaleString('vi-VN')
  )}</div>
    </div>
    <button class="no-print" onclick="window.print()" style="padding:8px 16px;background:#12489B;color:#fff;border:none;border-radius:8px;font-weight:600;cursor:pointer;">In / Lưu PDF</button>
  </div>

  <div style="background:#fffbeb;border:1px solid #fcd34d;border-left:4px solid #f59e0b;border-radius:8px;padding:12px 14px;margin-bottom:20px;font-size:12px;color:#78350f;line-height:1.5;">
    <strong>LƯU Ý QUAN TRỌNG (CHỈ MANG TÍNH CHẤT THAM KHẢO):</strong> Kết quả kiểm tra Đạo văn và AI này chỉ mang tính chất tham khảo sơ bộ dựa trên nguồn dữ liệu mở (Crossref, OpenAlex, Internet) và phân tích thống kê ngôn ngữ học, do đó <strong>có thể có sai lệch nhất định</strong> so với báo cáo Turnitin chính thức của nhà trường.
  </div>

  <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:14px;margin-bottom:24px;">
    <div style="border:1px solid #e4e4e7;border-radius:10px;padding:14px;background:#fafafa;">
      <div style="font-size:11px;color:#52525b;font-weight:600;text-transform:uppercase;">Chỉ số Trùng lặp (Similarity)</div>
      <div style="font-size:28px;font-weight:800;color:#dc2626;margin:4px 0;">${report.overallSimilarityPercent}%</div>
      <div style="font-size:11px;color:#64748b;">Publications: ${report.publicationsSimilarityPercent}% · Internet: ${report.internetSimilarityPercent}%</div>
    </div>
    <div style="border:1px solid #e4e4e7;border-radius:10px;padding:14px;background:#fafafa;">
      <div style="font-size:11px;color:#52525b;font-weight:600;text-transform:uppercase;">Chỉ số Khả năng AI (AI Score)</div>
      <div style="font-size:28px;font-weight:800;color:#d97706;margin:4px 0;">${report.overallAiPercent}%</div>
      <div style="font-size:11px;color:#64748b;">Burstiness: ${report.forensics.burstinessScore}/100 · Diversity: ${report.forensics.lexicalDiversityScore}/100</div>
    </div>
    <div style="border:1px solid #e4e4e7;border-radius:10px;padding:14px;background:#fafafa;">
      <div style="font-size:11px;color:#52525b;font-weight:600;text-transform:uppercase;">Quy mô Văn bản</div>
      <div style="font-size:28px;font-weight:800;color:#0f172a;margin:4px 0;">${report.totalWords.toLocaleString(
        'vi-VN'
      )} từ</div>
      <div style="font-size:11px;color:#64748b;">Đã phân tích: ${report.analyzedWords.toLocaleString(
        'vi-VN'
      )} từ (${report.totalSentences} câu)</div>
    </div>
  </div>

  <h2 style="font-size:15px;margin:0 0 10px 0;">1. Danh sách Nguồn đối chiếu (Crossref, OpenAlex &amp; Internet)</h2>
  <table style="width:100%;border-collapse:collapse;border:1px solid #e4e4e7;margin-bottom:24px;">
    <thead>
      <tr style="background:#f4f4f5;text-align:left;font-size:11px;color:#52525b;">
        <th style="padding:8px 10px;width:48px;">Nguồn</th>
        <th style="padding:8px 10px;">Tên tài liệu / Tác giả / Liên kết</th>
        <th style="padding:8px 10px;text-align:right;width:80px;">Tỷ lệ</th>
      </tr>
    </thead>
    <tbody>${sourcesRows}</tbody>
  </table>

  <h2 style="font-size:15px;margin:0 0 10px 0;">2. Chi tiết Văn bản Đánh dấu Màu (Đỏ/Màu: Trùng lặp · Vàng: AI cao · Tím nhạt: Pha trộn)</h2>
  <div style="border:1px solid #e4e4e7;border-radius:10px;padding:18px 22px;background:#fff;">
    ${paragraphsHtml}
  </div>
</body>
</html>`;

  win.document.open();
  win.document.write(html);
  win.document.close();
  return true;
}
