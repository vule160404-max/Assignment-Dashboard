import type { IncomingMessage, ServerResponse } from 'http';

interface IntegrityCheckOptions {
  excludeReferences?: boolean;
  excludeQuotes?: boolean;
  title?: string;
}

interface MatchedSourceItem {
  id: number;
  badgeColor: string;
  title: string;
  authorOrVenue: string;
  year?: string;
  url: string;
  sourceType: 'publication' | 'internet' | 'academic_repo';
  matchedSentenceCount: number;
  matchedWordCount: number;
  similarityPercent: number;
  sampleSnippet: string;
}

interface AnalyzedSentence {
  id: string;
  paragraphIndex: number;
  sentenceIndex: number;
  text: string;
  wordCount: number;
  isExcludedReference: boolean;
  isExcludedQuote: boolean;
  matchedSourceId: number | null;
  matchSimilarity: number;
  matchedSnippet?: string;
  aiProbability: number;
  aiLevel: 'human' | 'mixed' | 'ai_high';
  aiReasons: string[];
}

interface DetectedAiPhrase {
  phrase: string;
  count: number;
  category: 'transition' | 'cliche' | 'hedging';
}

interface IntegrityAnalysisReport {
  reportId: string;
  analyzedAt: string;
  title: string;
  totalWords: number;
  analyzedWords: number;
  totalSentences: number;
  totalCharacters: number;
  overallSimilarityPercent: number;
  publicationsSimilarityPercent: number;
  internetSimilarityPercent: number;
  overallAiPercent: number;
  forensics: {
    burstinessScore: number;
    lexicalDiversityScore: number;
    structuralUniformityScore: number;
    aiPhraseDensityScore: number;
    avgSentenceLengthWords: number;
    sentenceLengthStdDev: number;
    highAiSentenceCount: number;
    mixedAiSentenceCount: number;
    humanSentenceCount: number;
  };
  detectedAiPhrases: DetectedAiPhrase[];
  sources: MatchedSourceItem[];
  sentences: AnalyzedSentence[];
}

interface ExternalCandidateSource {
  key: string;
  title: string;
  authorOrVenue: string;
  year?: string;
  url: string;
  sourceType: 'publication' | 'internet' | 'academic_repo';
  corpusText: string;
  corpusTokens: Set<string>;
  corpusTrigrams: Set<string>;
}

const SOURCE_BADGE_COLORS = [
  '#DC2626',
  '#D97706',
  '#0284C7',
  '#7C3AED',
  '#059669',
  '#DB2777',
  '#EA580C',
  '#12489B',
];

const POLITE_HEADERS = {
  'User-Agent': 'AssignTrackAcademicChecker/1.0 (mailto:support@assigntrack.app)',
  Accept: 'application/json',
};

const PROTECTED_ABBR_PATTERNS: RegExp[] = [
  /\b(e\.g|i\.e|et al|etc|vs|cf|approx|est|incl|ca|viz)\./gi,
  /\b(Dr|Prof|Mr|Mrs|Ms|Sr|Jr|St|Rev|Hon|Pres|Gen|Col|Capt)\./g,
  /\b(Fig|Figs|Eq|Eqs|Tab|Tabs|Vol|No|Nos|pp|p|Ch|Sec|App|Art|Ref|Refs|Inc|Ltd|Corp|Co)\./gi,
  /\b(U\.S|U\.K|U\.N|E\.U|Ph\.D|M\.A|B\.A|M\.Sc|B\.Sc)\./g,
];

const AI_PHRASE_PATTERNS: {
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

const COMMON_STOPWORDS = new Set([
  'the', 'and', 'for', 'that', 'this', 'with', 'from', 'have', 'were', 'been',
  'they', 'their', 'which', 'what', 'when', 'where', 'will', 'would', 'could',
  'should', 'into', 'also', 'such', 'more', 'most', 'some', 'than', 'then',
  'these', 'those', 'there', 'about', 'between', 'through', 'while', 'under',
  'của', 'và', 'các', 'trong', 'cho', 'với', 'được', 'là', 'một', 'những',
  'này', 'để', 'từ', 'khi', 'như', 'về', 'đã', 'có', 'không', 'trên', 'theo',
]);

function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

function normalizeWords(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 0);
}

function buildTrigrams(tokens: string[]): Set<string> {
  const set = new Set<string>();
  for (let i = 0; i <= tokens.length - 3; i++) {
    set.add(`${tokens[i]} ${tokens[i + 1]} ${tokens[i + 2]}`);
  }
  return set;
}

function collectQuotedSpans(text: string): Array<[number, number]> {
  const spans: Array<[number, number]> = [];

  const doubleRe = /"([^"”\n]{10,})"|“([^”\n]{10,})”|«([^»\n]{10,})»/g;
  let m: RegExpExecArray | null;
  while ((m = doubleRe.exec(text)) !== null) {
    const inner = m[1] ?? m[2] ?? m[3] ?? '';
    if (countWords(inner) >= 4 || inner.trim().length >= 20) {
      spans.push([m.index, m.index + m[0].length]);
    }
  }

  const singleRe =
    /(?:^|(?<=[\s([,:;-]))'(.+?)'(?=$|[\s.,;:!?)\]-])|(?:^|(?<=[\s([,:;-]))‘(.+?)’(?=$|[\s.,;:!?)\]-])/gu;
  while ((m = singleRe.exec(text)) !== null) {
    const inner = m[1] ?? m[2] ?? '';
    if (countWords(inner) >= 8) {
      spans.push([m.index, m.index + m[0].length]);
    }
  }

  return spans;
}

function splitParagraphIntoSentences(paragraph: string): string[] {
  const dotPlaceholder = '__DOT__';
  const qBangPlaceholder = '__QBANG__';
  const qMarkPlaceholder = '__QMARK__';
  let masked = paragraph.trim();
  if (!masked) return [];

  const quoteSpans = collectQuotedSpans(masked);
  if (quoteSpans.length > 0) {
    const sorted = [...quoteSpans].sort((a, b) => b[0] - a[0]);
    for (const [start, end] of sorted) {
      if (end - start > 650) continue;
      const segment = masked
        .slice(start, end)
        .replace(/\./g, dotPlaceholder)
        .replace(/!/g, qBangPlaceholder)
        .replace(/\?/g, qMarkPlaceholder);
      masked = masked.slice(0, start) + segment + masked.slice(end);
    }
  }

  for (const pat of PROTECTED_ABBR_PATTERNS) {
    masked = masked.replace(pat, (m) => m.replace(/\./g, dotPlaceholder));
  }
  masked = masked.replace(/(\d)\.(\d)/g, `$1${dotPlaceholder}$2`);
  masked = masked.replace(/\b([A-Z])\./g, `$1${dotPlaceholder}`);

  const rawChunks = masked.split(/(?<=[.!?])\s+(?=[A-ZÀ-Ỹ"“'‘(\[])/);
  return rawChunks
    .map((s) =>
      s
        .replace(new RegExp(dotPlaceholder, 'g'), '.')
        .replace(new RegExp(qBangPlaceholder, 'g'), '!')
        .replace(new RegExp(qMarkPlaceholder, 'g'), '?')
        .trim()
    )
    .filter((s) => s.length > 0);
}

function isReferenceSectionHeading(paragraph: string): boolean {
  const clean = paragraph
    .replace(/^#+\s*/, '')
    .replace(
      /^(?:(?:section|chapter|part|phần|mục|chương)\s+)?(?:[ivxlcdm]+|\d+(?:\.\d+)*)[.):\s-]+\s*/i,
      ''
    )
    .replace(/\s*[:.-]+$/, '')
    .trim();
  if (!clean || clean.length > 100) return false;
  return /^(?:references|reference\s+list|list\s+of\s+references|bibliography|works\s+cited|literature\s+cited|academic\s+references|tài\s+liệu\s+tham\s+khảo|danh\s+mục\s+tài\s+liệu\s+tham\s+khảo|nguồn\s+tham\s+khảo|tài\s+liệu\s+trích\s+dẫn)(?:\s*\([^)]{0,40}\))?$/i.test(
    clean
  );
}

function isAppendixHeading(paragraph: string): boolean {
  const clean = paragraph
    .replace(/^#+\s*/, '')
    .replace(
      /^(?:(?:section|chapter|part|phần|mục|chương)\s+)?(?:[ivxlcdm]+|\d+(?:\.\d+)*)[.):\s-]+\s*/i,
      ''
    )
    .trim();
  if (!clean || clean.length > 120 || countWords(clean) > 14) return false;
  return /^(?:appendix|appendices|annex|annexes|phụ\s+lục|danh\s+mục\s+phụ\s+lục)(?:\b[\sA-Z0-9:.-].*)?$/i.test(
    clean
  );
}

function isLikelyBibliographyEntry(paragraph: string): boolean {
  const trimmed = paragraph.trim();
  const wc = countWords(trimmed);
  if (wc < 5 || wc > 95) return false;

  const startsLikeCitation =
    /^(?:\[\d{1,3}\]|\d{1,3}[.)])\s+[A-ZÀ-Ỹ]/u.test(trimmed) ||
    /^[A-ZÀ-Ỹ][\p{L}'’-]{1,35},\s*(?:[A-Z]\.\s*|[A-ZÀ-Ỹ][\p{L}'’-]+)/u.test(
      trimmed
    );

  const hasYearMarker =
    /\(\s*(?:19|20)\d{2}[a-z]?(?:\s*,[^)]{1,24})?\s*\)|\b(?:19|20)\d{2}[a-z]?[.,;)\s]|\(\s*n\.d\.\s*\)/i.test(
      trimmed
    );
  const hasDoiOrUrl =
    /(?:https?:\/\/|doi:\s*10\.|10\.\d{4,9}\/|available\s+at:|retrieved\s+from|accessed\s+\d|truy\s+cập)/i.test(
      trimmed
    );
  const hasPubMeta =
    /(?:\bpp?\.\s*\d+\s*[-–]\s*\d+|\bvol\.\s*\d+|\bno\.\s*\d+|\b\d+\(\d+\)\s*,|\bedition\b|\bpress\b|\bpublisher\b|\bnxb\b|\bnhà\s+xuất\s+bản\b|\btạp\s+chí\b)/i.test(
      trimmed
    );

  if (startsLikeCitation && (hasYearMarker || hasDoiOrUrl || hasPubMeta)) {
    return true;
  }
  return hasYearMarker && (hasDoiOrUrl || hasPubMeta);
}

function detectTrailingReferenceParagraphs(paragraphs: string[]): Set<number> {
  const excluded = new Set<number>();
  if (paragraphs.length < 4) return excluded;
  if (paragraphs.some((p) => isReferenceSectionHeading(p))) {
    return excluded;
  }

  let tailEnd = paragraphs.length - 1;
  for (let i = Math.floor(paragraphs.length * 0.4); i < paragraphs.length; i++) {
    if (isAppendixHeading(paragraphs[i])) {
      tailEnd = i - 1;
      break;
    }
  }
  if (tailEnd < 2) return excluded;

  const candidateIndices: number[] = [];
  let nonRefStreak = 0;
  const minScanIndex = Math.max(1, Math.floor(paragraphs.length * 0.35));

  for (let idx = tailEnd; idx >= minScanIndex; idx--) {
    const para = paragraphs[idx];
    const isShortUrlContinuation =
      countWords(para) <= 6 && /^(?:https?:\/\/|doi:)/i.test(para.trim());
    if (isLikelyBibliographyEntry(para) || isShortUrlContinuation) {
      candidateIndices.push(idx);
      nonRefStreak = 0;
    } else {
      nonRefStreak += 1;
      if (nonRefStreak >= 1) break;
    }
  }

  const realEntries = candidateIndices.filter((i) =>
    isLikelyBibliographyEntry(paragraphs[i])
  );
  if (realEntries.length >= 3) {
    for (const idx of candidateIndices) {
      excluded.add(idx);
    }
  }
  return excluded;
}

function isMostlyQuotedSentence(sentence: string): boolean {
  const spans = collectQuotedSpans(sentence);
  if (spans.length === 0) return false;
  let coveredChars = 0;
  for (const [s, e] of spans) {
    coveredChars += Math.max(0, e - s);
  }
  return coveredChars / Math.max(1, sentence.length) >= 0.5;
}

function reconstructOpenAlexAbstract(
  invertedIndex: Record<string, number[]> | null | undefined
): string {
  if (!invertedIndex || typeof invertedIndex !== 'object') return '';
  const words: string[] = [];
  for (const [word, positions] of Object.entries(invertedIndex)) {
    if (!Array.isArray(positions)) continue;
    for (const pos of positions) {
      if (typeof pos === 'number' && pos >= 0 && pos < 600) {
        words[pos] = word;
      }
    }
  }
  return words.filter(Boolean).join(' ');
}

function stripHtmlTags(raw: string): string {
  return raw
    .replace(/<[^>]+>/g, ' ')
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

function buildSearchKeywords(sentence: string): string {
  const tokens = normalizeWords(sentence).filter(
    (w) => w.length >= 3 && !COMMON_STOPWORDS.has(w)
  );
  return tokens.slice(0, 10).join(' ');
}

async function queryCrossrefForSentence(
  query: string
): Promise<ExternalCandidateSource[]> {
  if (!query) return [];
  try {
    const url = `https://api.crossref.org/works?query.bibliographic=${encodeURIComponent(
      query
    )}&rows=2&mailto=support@assigntrack.app&select=DOI,title,author,published,container-title,abstract,URL`;
    const resp = await fetch(url, {
      headers: POLITE_HEADERS,
      signal: AbortSignal.timeout(4500),
    });
    if (!resp.ok) return [];
    const data = (await resp.json()) as {
      message?: {
        items?: Array<{
          DOI?: string;
          URL?: string;
          title?: string[];
          abstract?: string;
          'container-title'?: string[];
          author?: Array<{ family?: string; given?: string }>;
          published?: { 'date-parts'?: number[][] };
        }>;
      };
    };
    const items = data.message?.items || [];
    return items
      .map((item) => {
        const title = (item.title?.[0] || '').trim();
        if (!title) return null;
        const venue = (item['container-title']?.[0] || '').trim();
        const firstAuthor = item.author?.[0]?.family || '';
        const yearNum = item.published?.['date-parts']?.[0]?.[0];
        const year = yearNum ? String(yearNum) : undefined;
        const abstractClean = stripHtmlTags(item.abstract || '');
        const corpusText = `${title}. ${abstractClean}`.trim();
        const tokens = normalizeWords(corpusText);
        return {
          key: `crossref:${item.DOI || title.toLowerCase()}`,
          title,
          authorOrVenue:
            [firstAuthor, venue].filter(Boolean).join(' · ') ||
            'Crossref Publication',
          year,
          url:
            item.URL ||
            (item.DOI
              ? `https://doi.org/${item.DOI}`
              : 'https://search.crossref.org/'),
          sourceType: 'publication' as const,
          corpusText,
          corpusTokens: new Set(tokens.filter((t) => !COMMON_STOPWORDS.has(t))),
          corpusTrigrams: buildTrigrams(tokens),
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);
  } catch {
    return [];
  }
}

async function queryOpenAlexForSentence(
  query: string
): Promise<ExternalCandidateSource[]> {
  if (!query) return [];
  try {
    const url = `https://api.openalex.org/works?search=${encodeURIComponent(
      query
    )}&per-page=2&mailto=support@assigntrack.app&select=id,doi,title,publication_year,primary_location,authorships,abstract_inverted_index`;
    const resp = await fetch(url, {
      headers: POLITE_HEADERS,
      signal: AbortSignal.timeout(4500),
    });
    if (!resp.ok) return [];
    const data = (await resp.json()) as {
      results?: Array<{
        id?: string;
        doi?: string;
        title?: string;
        publication_year?: number;
        primary_location?: { source?: { display_name?: string } };
        authorships?: Array<{ author?: { display_name?: string } }>;
        abstract_inverted_index?: Record<string, number[]>;
      }>;
    };
    return (data.results || [])
      .map((work) => {
        const title = (work.title || '').trim();
        if (!title) return null;
        const abstract = reconstructOpenAlexAbstract(
          work.abstract_inverted_index
        );
        const author = work.authorships?.[0]?.author?.display_name || '';
        const venue = work.primary_location?.source?.display_name || '';
        const corpusText = `${title}. ${abstract}`.trim();
        const tokens = normalizeWords(corpusText);
        return {
          key: `openalex:${work.doi || work.id || title.toLowerCase()}`,
          title,
          authorOrVenue:
            [author, venue].filter(Boolean).join(' · ') ||
            'OpenAlex Scholarly Index',
          year: work.publication_year
            ? String(work.publication_year)
            : undefined,
          url: work.doi || work.id || 'https://openalex.org',
          sourceType: 'academic_repo' as const,
          corpusText,
          corpusTokens: new Set(tokens.filter((t) => !COMMON_STOPWORDS.has(t))),
          corpusTrigrams: buildTrigrams(tokens),
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);
  } catch {
    return [];
  }
}

async function queryWikipediaForSentence(
  query: string,
  isVietnamese: boolean
): Promise<ExternalCandidateSource[]> {
  if (!query) return [];
  try {
    const lang = isVietnamese ? 'vi' : 'en';
    const url = `https://${lang}.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(
      query
    )}&utf8=&format=json&origin=*&srlimit=2`;
    const resp = await fetch(url, {
      headers: POLITE_HEADERS,
      signal: AbortSignal.timeout(4000),
    });
    if (!resp.ok) return [];
    const data = (await resp.json()) as {
      query?: {
        search?: Array<{
          pageid?: number;
          title?: string;
          snippet?: string;
        }>;
      };
    };
    return (data.query?.search || [])
      .map((item) => {
        const title = (item.title || '').trim();
        if (!title) return null;
        const snippet = stripHtmlTags(item.snippet || '');
        const corpusText = `${title}. ${snippet}`.trim();
        const tokens = normalizeWords(corpusText);
        return {
          key: `wiki:${lang}:${item.pageid || title.toLowerCase()}`,
          title: `${title} - Wikipedia (${lang.toUpperCase()})`,
          authorOrVenue: `${lang}.wikipedia.org`,
          url: `https://${lang}.wikipedia.org/?curid=${item.pageid || ''}`,
          sourceType: 'internet' as const,
          corpusText,
          corpusTokens: new Set(tokens.filter((t) => !COMMON_STOPWORDS.has(t))),
          corpusTrigrams: buildTrigrams(tokens),
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);
  } catch {
    return [];
  }
}

function computeSentenceSourceSimilarity(
  sentence: string,
  source: ExternalCandidateSource
): number {
  const tokens = normalizeWords(sentence);
  if (tokens.length < 5) return 0;

  const contentTokens = tokens.filter(
    (t) => t.length >= 3 && !COMMON_STOPWORDS.has(t)
  );
  if (contentTokens.length === 0) return 0;

  let matchedContentCount = 0;
  for (const tok of contentTokens) {
    if (source.corpusTokens.has(tok)) {
      matchedContentCount += 1;
    }
  }
  const tokenCoverage = matchedContentCount / contentTokens.length;

  const sentTrigrams = buildTrigrams(tokens);
  let trigramMatches = 0;
  if (sentTrigrams.size > 0 && source.corpusTrigrams.size > 0) {
    for (const tg of sentTrigrams) {
      if (source.corpusTrigrams.has(tg)) {
        trigramMatches += 1;
      }
    }
  }
  const trigramCoverage =
    sentTrigrams.size > 0 ? trigramMatches / sentTrigrams.size : 0;

  const rawScore = trigramCoverage * 75 + tokenCoverage * 45;
  return Math.min(100, Math.round(rawScore));
}

async function analyzeDocumentIntegrity(
  rawText: string,
  options: IntegrityCheckOptions = {}
): Promise<IntegrityAnalysisReport> {
  const excludeReferences = options.excludeReferences !== false;
  const excludeQuotes = options.excludeQuotes !== false;
  const trimmedText = rawText.trim();
  const title = (options.title || '').trim() || 'Tài liệu kiểm định học thuật';

  const paragraphs = trimmedText
    .split(/\r?\n+/)
    .map((p) => p.trim())
    .filter((p) => p.length > 0);

  const trailingRefParagraphs = excludeReferences
    ? detectTrailingReferenceParagraphs(paragraphs)
    : new Set<number>();
  let inReferenceSection = false;
  const parsedSentences: AnalyzedSentence[] = [];
  const paragraphSentenceLengths: number[][] = [];

  paragraphs.forEach((para, pIdx) => {
    if (isReferenceSectionHeading(para)) {
      inReferenceSection = true;
    } else if (inReferenceSection && isAppendixHeading(para)) {
      inReferenceSection = false;
    }

    const paraQuoteSpans = excludeQuotes ? collectQuotedSpans(para) : [];
    const sents = splitParagraphIntoSentences(para);
    const lengthsInPara: number[] = [];
    let searchCursor = 0;

    sents.forEach((sentText, sIdx) => {
      const wc = countWords(sentText);
      const isExcludedRef =
        excludeReferences &&
        (inReferenceSection || trailingRefParagraphs.has(pIdx));

      let isInsideParaMultiSentQuote = false;
      if (excludeQuotes && !isExcludedRef && paraQuoteSpans.length > 0) {
        const pos = para.indexOf(sentText, searchCursor);
        if (pos !== -1) {
          const sentEnd = pos + sentText.length;
          searchCursor = pos + 1;
          let overlap = 0;
          for (const [qs, qe] of paraQuoteSpans) {
            const ov = Math.min(sentEnd, qe) - Math.max(pos, qs);
            if (ov > 0) overlap += ov;
          }
          if (overlap / Math.max(1, sentText.length) >= 0.5) {
            isInsideParaMultiSentQuote = true;
          }
        }
      }

      const isExcludedQ =
        excludeQuotes &&
        !isExcludedRef &&
        (isInsideParaMultiSentQuote || isMostlyQuotedSentence(sentText));

      if (!isExcludedRef && !isExcludedQ && wc >= 4) {
        lengthsInPara.push(wc);
      }

      parsedSentences.push({
        id: `p${pIdx}_s${sIdx}`,
        paragraphIndex: pIdx,
        sentenceIndex: sIdx,
        text: sentText,
        wordCount: wc,
        isExcludedReference: isExcludedRef,
        isExcludedQuote: isExcludedQ,
        matchedSourceId: null,
        matchSimilarity: 0,
        aiProbability: 0,
        aiLevel: 'human',
        aiReasons: [],
      });
    });

    paragraphSentenceLengths.push(lengthsInPara);
  });

  const activeSentences = parsedSentences.filter(
    (s) => !s.isExcludedReference && !s.isExcludedQuote && s.wordCount >= 5
  );

  const isVietnameseDoc =
    /[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]/i.test(
      trimmedText
    );

  const candidateProbes: AnalyzedSentence[] = [];
  if (activeSentences.length > 0) {
    const eligible = activeSentences.filter((s) => s.wordCount >= 8);
    const pool = eligible.length > 0 ? eligible : activeSentences;
    const step = Math.max(1, Math.floor(pool.length / 6));
    for (let i = 0; i < pool.length && candidateProbes.length < 6; i += step) {
      candidateProbes.push(pool[i]);
    }
  }

  const externalPoolMap = new Map<string, ExternalCandidateSource>();
  if (candidateProbes.length > 0) {
    const queryPromises = candidateProbes.flatMap((probe) => {
      const kw = buildSearchKeywords(probe.text);
      return [
        queryCrossrefForSentence(kw),
        queryOpenAlexForSentence(kw),
        queryWikipediaForSentence(kw, isVietnameseDoc),
      ];
    });

    const settled = await Promise.allSettled(queryPromises);
    for (const res of settled) {
      if (res.status !== 'fulfilled') continue;
      for (const src of res.value) {
        if (!externalPoolMap.has(src.key)) {
          externalPoolMap.set(src.key, src);
        }
      }
    }
  }

  const externalCandidates = Array.from(externalPoolMap.values());

  const sourceMatchesMap = new Map<
    string,
    {
      source: ExternalCandidateSource;
      sentenceIds: string[];
      matchedWordCount: number;
      sampleSnippet: string;
    }
  >();

  for (const sent of activeSentences) {
    let bestCandidate: ExternalCandidateSource | null = null;
    let bestScore = 0;

    for (const cand of externalCandidates) {
      const score = computeSentenceSourceSimilarity(sent.text, cand);
      if (score > bestScore) {
        bestScore = score;
        bestCandidate = cand;
      }
    }

    if (bestCandidate && bestScore >= 32) {
      sent.matchSimilarity = bestScore;
      sent.matchedSnippet = bestCandidate.corpusText.slice(0, 220);

      const existing = sourceMatchesMap.get(bestCandidate.key) || {
        source: bestCandidate,
        sentenceIds: [],
        matchedWordCount: 0,
        sampleSnippet: bestCandidate.corpusText.slice(0, 220),
      };
      existing.sentenceIds.push(sent.id);
      existing.matchedWordCount += sent.wordCount;
      sourceMatchesMap.set(bestCandidate.key, existing);
    }
  }

  const analyzedWords = Math.max(
    1,
    parsedSentences
      .filter((s) => !s.isExcludedReference && !s.isExcludedQuote)
      .reduce((sum, s) => sum + s.wordCount, 0)
  );

  const sortedSourceEntries = Array.from(sourceMatchesMap.values())
    .sort((a, b) => b.matchedWordCount - a.matchedWordCount)
    .slice(0, 12);

  const sources: MatchedSourceItem[] = sortedSourceEntries.map((entry, idx) => {
    const id = idx + 1;
    const badgeColor = SOURCE_BADGE_COLORS[idx % SOURCE_BADGE_COLORS.length];
    const simPercent = Math.max(
      1,
      Math.min(100, Math.round((entry.matchedWordCount / analyzedWords) * 100))
    );

    const idSet = new Set(entry.sentenceIds);
    for (const s of parsedSentences) {
      if (idSet.has(s.id)) {
        s.matchedSourceId = id;
      }
    }

    return {
      id,
      badgeColor,
      title: entry.source.title,
      authorOrVenue: entry.source.authorOrVenue,
      year: entry.source.year,
      url: entry.source.url,
      sourceType: entry.source.sourceType,
      matchedSentenceCount: entry.sentenceIds.length,
      matchedWordCount: entry.matchedWordCount,
      similarityPercent: simPercent,
      sampleSnippet: entry.sampleSnippet,
    };
  });

  const totalMatchedWords = parsedSentences
    .filter((s) => s.matchedSourceId !== null)
    .reduce((sum, s) => sum + s.wordCount, 0);

  const pubMatchedWords = parsedSentences
    .filter((s) => {
      if (s.matchedSourceId === null) return false;
      const src = sources.find((item) => item.id === s.matchedSourceId);
      return src && src.sourceType !== 'internet';
    })
    .reduce((sum, s) => sum + s.wordCount, 0);

  const netMatchedWords = parsedSentences
    .filter((s) => {
      if (s.matchedSourceId === null) return false;
      const src = sources.find((item) => item.id === s.matchedSourceId);
      return src && src.sourceType === 'internet';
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

  const activeWordTokens = normalizeWords(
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

  for (const sent of parsedSentences) {
    if (sent.isExcludedReference || sent.isExcludedQuote || sent.wordCount < 4) {
      continue;
    }

    let aiScore = 18;
    const reasons: string[] = [];

    for (const pat of AI_PHRASE_PATTERNS) {
      const matches = sent.text.match(pat.regex);
      if (matches && matches.length > 0) {
        totalPhraseHits += matches.length;
        const prev = phraseCounts.get(pat.phrase) || {
          count: 0,
          category: pat.category,
        };
        prev.count += matches.length;
        phraseCounts.set(pat.phrase, prev);

        aiScore += pat.weight;
        reasons.push(`Chứa cụm từ khuôn mẫu thường gặp ở AI: "${pat.phrase}"`);
      }
    }

    const paraLens = paragraphSentenceLengths[sent.paragraphIndex] || [];
    if (paraLens.length >= 3) {
      const pMean = paraLens.reduce((a, b) => a + b, 0) / paraLens.length;
      const pStd = Math.sqrt(
        paraLens.reduce((a, b) => a + Math.pow(b - pMean, 2), 0) / paraLens.length
      );
      if (pStd < 3.8 && sent.wordCount >= 14) {
        aiScore += 22;
        reasons.push(
          `Độ dài các câu trong đoạn quá đồng đều (độ lệch chuẩn ${pStd.toFixed(
            1
          )} từ - Burstiness thấp)`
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
    if (clampedScore >= 65) {
      sent.aiLevel = 'ai_high';
    } else if (clampedScore >= 38) {
      sent.aiLevel = 'mixed';
    } else {
      sent.aiLevel = 'human';
    }
    sent.aiReasons =
      reasons.length > 0
        ? reasons
        : clampedScore >= 38
        ? ['Cấu trúc ngữ pháp và mật độ từ vựng mang tính chuẩn hóa cao']
        : ['Biến thiên cấu trúc và cách diễn đạt tự nhiên'];
  }

  const aiWeightedSum = activeSentences.reduce(
    (sum, s) => sum + s.aiProbability * s.wordCount,
    0
  );
  const activeAiWordTotal = Math.max(
    1,
    activeSentences.reduce((sum, s) => sum + s.wordCount, 0)
  );
  const overallAiPercent = Math.min(
    100,
    Math.round(aiWeightedSum / activeAiWordTotal)
  );

  const highAiSentenceCount = activeSentences.filter(
    (s) => s.aiLevel === 'ai_high'
  ).length;
  const mixedAiSentenceCount = activeSentences.filter(
    (s) => s.aiLevel === 'mixed'
  ).length;
  const humanSentenceCount = activeSentences.filter(
    (s) => s.aiLevel === 'human'
  ).length;

  const detectedAiPhrases: DetectedAiPhrase[] = Array.from(phraseCounts.entries())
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
    Math.round((totalPhraseHits / Math.max(1, activeSentences.length / 2.5)) * 100)
  );

  return {
    reportId: `CHK-${Date.now().toString(36).toUpperCase()}`,
    analyzedAt: new Date().toISOString(),
    title,
    totalWords: countWords(trimmedText),
    analyzedWords,
    totalSentences: parsedSentences.length,
    totalCharacters: trimmedText.length,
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
    sources,
    sentences: parsedSentences,
  };
}

interface AnalyzeRequestBody {
  text?: string;
  title?: string;
  excludeReferences?: boolean;
  excludeQuotes?: boolean;
}

const MAX_CHECK_JSON_BYTES = 512 * 1024;
const CHECK_RATE_WINDOW_MS = 10 * 60 * 1000;
const CHECK_RATE_MAX_HITS = 10;
const checkIpTimestamps = new Map<string, number[]>();

function getClientIp(req: IncomingMessage): string {
  const fwd = req.headers['x-forwarded-for'];
  const raw = Array.isArray(fwd)
    ? fwd[0]
    : typeof fwd === 'string'
    ? fwd.split(',')[0]
    : req.socket?.remoteAddress || 'unknown';
  return (raw || 'unknown').trim().slice(0, 80);
}

function checkAnalyzeRateLimit(ip: string): {
  allowed: boolean;
  retryAfterSec: number;
} {
  const now = Date.now();
  if (checkIpTimestamps.size > 5000) {
    for (const [k, arr] of checkIpTimestamps.entries()) {
      const fresh = arr.filter((t) => now - t < CHECK_RATE_WINDOW_MS);
      if (fresh.length === 0) checkIpTimestamps.delete(k);
      else checkIpTimestamps.set(k, fresh);
    }
  }
  const prev = checkIpTimestamps.get(ip) || [];
  const fresh = prev.filter((t) => now - t < CHECK_RATE_WINDOW_MS);
  if (fresh.length >= CHECK_RATE_MAX_HITS) {
    checkIpTimestamps.set(ip, fresh);
    const retryAfterSec = Math.max(
      1,
      Math.ceil((fresh[0] + CHECK_RATE_WINDOW_MS - now) / 1000)
    );
    return { allowed: false, retryAfterSec };
  }
  fresh.push(now);
  checkIpTimestamps.set(ip, fresh);
  return { allowed: true, retryAfterSec: 0 };
}

function sendJson(res: ServerResponse, statusCode: number, payload: unknown): void {
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(payload));
}

async function readJsonBody(
  req: IncomingMessage & { body?: unknown },
  maxBytes = MAX_CHECK_JSON_BYTES
): Promise<AnalyzeRequestBody> {
  if (req.body && typeof req.body === 'object') {
    const serialized = JSON.stringify(req.body);
    if (Buffer.byteLength(serialized, 'utf8') > maxBytes) {
      const err = new Error('Payload too large') as Error & { status?: number };
      err.status = 413;
      throw err;
    }
    return req.body as AnalyzeRequestBody;
  }
  if (typeof req.body === 'string') {
    if (Buffer.byteLength(req.body, 'utf8') > maxBytes) {
      const err = new Error('Payload too large') as Error & { status?: number };
      err.status = 413;
      throw err;
    }
    const trimmed = req.body.trim();
    return trimmed ? (JSON.parse(trimmed) as AnalyzeRequestBody) : {};
  }
  const chunks: Buffer[] = [];
  let totalBytes = 0;
  for await (const chunk of req) {
    const buf = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
    totalBytes += buf.length;
    if (totalBytes > maxBytes) {
      const err = new Error('Payload too large') as Error & { status?: number };
      err.status = 413;
      throw err;
    }
    chunks.push(buf);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  return JSON.parse(raw) as AnalyzeRequestBody;
}

export default async function handler(
  req: IncomingMessage & { body?: unknown },
  res: ServerResponse
): Promise<void> {
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.end();
    return;
  }

  if (req.method !== 'POST') {
    sendJson(res, 405, { error: 'Method Not Allowed. Use POST.' });
    return;
  }

  const rateGate = checkAnalyzeRateLimit(getClientIp(req));
  if (!rateGate.allowed) {
    res.setHeader('Retry-After', String(rateGate.retryAfterSec));
    sendJson(res, 429, {
      error:
        'Bạn đã sử dụng hết giới hạn 10 lượt kiểm tra trong 10 phút. Vui lòng đợi ít phút rồi thử lại.',
    });
    return;
  }

  let body: AnalyzeRequestBody;
  try {
    body = await readJsonBody(req, MAX_CHECK_JSON_BYTES);
  } catch (parseErr) {
    const status =
      (parseErr as { status?: number })?.status === 413 ? 413 : 400;
    sendJson(res, status, {
      error:
        status === 413
          ? 'Dữ liệu gửi lên vượt quá giới hạn tối đa 512 KB.'
          : 'Dữ liệu JSON gửi lên không hợp lệ.',
    });
    return;
  }

  const text = typeof body.text === 'string' ? body.text.trim() : '';
  if (text.length < 40) {
    sendJson(res, 400, {
      error: 'Vui lòng nhập hoặc tải lên tối thiểu 40 ký tự để hệ thống phân tích.',
    });
    return;
  }

  if (text.length > 150000) {
    sendJson(res, 413, {
      error: 'Văn bản vượt quá giới hạn tối đa 150.000 ký tự mỗi lượt kiểm tra.',
    });
    return;
  }

  try {
    const report = await analyzeDocumentIntegrity(text, {
      title: typeof body.title === 'string' ? body.title : undefined,
      excludeReferences:
        typeof body.excludeReferences === 'boolean'
          ? body.excludeReferences
          : true,
      excludeQuotes:
        typeof body.excludeQuotes === 'boolean' ? body.excludeQuotes : true,
    });
    sendJson(res, 200, report);
  } catch (err) {
    sendJson(res, 500, {
      error:
        err instanceof Error
          ? `Không thể hoàn tất kiểm tra: ${err.message}`
          : 'Lỗi máy chủ khi kiểm tra Đạo văn & AI.',
    });
  }
}
