/**
 * Turnitin-Grade Similarity & Paraphrase Matching Engine v3 (Pure TypeScript, Browser + Node).
 *
 * Strictly REAL source matching — zero synthetic sources, zero fabricated similarity %.
 * If zero external documents align above thresholds, reports 0%.
 *
 * Key capabilities:
 *  1. Stratified TF-IDF + exact-quote query planner (up to 6 quote queries + 20 full-document
 *     coverage queries spanning beginning, middle, end, and narrative table cells).
 *  2. Cross-provider candidate deduplication by DOI, canonical URL, or normalized title (>= 5 words),
 *     merging full texts across providers up to 45,000 chars/source and classifying real university
 *     theses/dissertations into Turnitin's "Submitted works" category.
 *  3. 3-Tier Alignment Pipeline:
 *     - Tier 1: Informative 5-gram Winnowing seed + gapped extension (up to 3 edited words)
 *     - Tier 2: Porter2-lite English stemmer + diacritic-safe Vietnamese 6-gram stemmed alignment
 *     - Tier 3: Bilingual EN+VI academic synonym-cluster concept alignment (recall >= 0.70,
 *       ordered concept skip-bigrams >= 3, >= 1 shared rare/domain stem)
 *  4. Academic boilerplate shield preventing false matches on generic research templates.
 *  5. Turnitin 4-Group citation/quotation classification & accurate percentage allocation.
 */

import { buildQuotedWordMask } from "./ai-detector-v3.js";
import type { PdfSimilaritySpan, RichDocBlock } from "./turnitin-pdf-builder.js";
import type {
  MicroserviceCategory,
  MicroserviceMatchGroup,
  MicroserviceTopSource,
} from "./types.js";

export interface CandidateDocV3 {
  sourceId: string;
  category: "Internet" | "Publication" | "Submitted works";
  name: string;
  title: string;
  url: string;
  doi?: string;
  text: string;
  provider: string;
}

export interface PlannedQuery {
  text: string;
  kind: "quote" | "tfidf";
  blockIdx: number;
}

export interface SimilaritySpanHit {
  blockIdx: number;
  w0: number;
  w1: number;
  ratio: number;
  tier: 1 | 2 | 3;
  informativeMatches: number;
}

const MAX_MERGED_TEXT_CHARS = 45_000;

const CITATION_RE =
  /(\([A-ZÀ-Ỹ][A-Za-zÀ-ỹ\-\s&.,]+?,?\s*(?:19|20)\d{2}[a-z]?(?:,\s*p+\.\s*\d+(?:[-–]\d+)?)?\))|(\[\s*\d+(?:\s*[-–,]\s*\d+)*\s*\])|(\bet\s+al\.)|(?:theo\s+[A-ZÀ-Ỹ][A-Za-zÀ-ỹ]+\s*\(\d{4}\))/u;

export const TURNITIN_GROUP_META = [
  {
    key: "not_cited_or_quoted",
    label: "Not Cited or Quoted",
    description: "Matches with neither in-text citation nor quotation marks",
    color: "#F86371",
  },
  {
    key: "missing_quotations",
    label: "Missing Quotations",
    description: "Matches that are still very similar to source material",
    color: "#F68E4A",
  },
  {
    key: "missing_citation",
    label: "Missing Citation",
    description: "Matches that have quotation marks, but no in-text citation",
    color: "#F4E4AA",
  },
  {
    key: "cited_and_quoted",
    label: "Cited and Quoted",
    description: "Matches with in-text citation present and quotation marks",
    color: "#C1ECDF",
  },
] as const;

// ============================================================================
// STOPWORDS & ACADEMIC BOILERPLATE SHIELD (EN + VI)
// ============================================================================

const STOPWORDS = new Set([
  // English function words
  "a", "an", "the", "and", "or", "but", "if", "then", "else", "when", "at", "by", "for", "with",
  "about", "against", "between", "into", "through", "during", "before", "after", "above", "below",
  "to", "from", "up", "down", "in", "out", "on", "off", "over", "under", "again", "further",
  "once", "here", "there", "where", "why", "how", "all", "any", "both", "each", "few", "more",
  "most", "other", "some", "such", "no", "nor", "not", "only", "own", "same", "so", "than",
  "too", "very", "s", "t", "can", "will", "just", "don", "should", "now", "of", "is", "are",
  "was", "were", "be", "been", "being", "have", "has", "had", "having", "do", "does", "did",
  "doing", "would", "could", "might", "must", "shall", "may", "this", "that", "these", "those",
  "i", "me", "my", "we", "our", "you", "your", "he", "him", "his", "she", "her", "it", "its",
  "they", "them", "their", "what", "which", "who", "whom", "whose", "as", "while", "also",
  "however", "therefore", "thus", "hence", "moreover", "furthermore", "additionally", "within",
  "across", "among", "per", "via", "et", "al",
  // Vietnamese function words
  "và", "của", "là", "trong", "có", "được", "các", "cho", "với", "một", "những", "để", "không",
  "từ", "về", "đến", "trên", "khi", "đã", "này", "tại", "theo", "như", "sẽ", "cũng", "vào",
  "ra", "sau", "trước", "nhưng", "vì", "nếu", "thì", "mà", "còn", "nhiều", "hơn", "nhất", "rất",
  "đang", "bị", "do", "qua", "lại", "nên", "hay", "hoặc", "tới", "bằng", "giữa", "cùng", "chỉ",
  "mới", "vẫn", "đều", "đó", "nào", "đây", "ấy", "sự", "việc", "cách", "thể", "phải", "tuy",
  "nhiên", "ngoài", "bên", "cạnh", "trước", "nay", "rằng", "vậy", "thế",
]);

const GENERIC_BOILERPLATE_PHRASES = [
  "the purpose of this study is to",
  "the aim of this study is to",
  "the objective of this study is to",
  "the purpose of this paper is to",
  "the purpose of this research is to",
  "in this study we investigate",
  "in this paper we present",
  "the results of this study show that",
  "the findings of this study indicate that",
  "the results of the present study",
  "further research is needed to",
  "future research should investigate",
  "this study has several limitations",
  "data were collected using a",
  "statistically significant difference between",
  "a statistically significant relationship between",
  "table 1 shows the results of",
  "figure 1 shows the relationship between",
  "all rights reserved no part of this",
  "mục đích của nghiên cứu này là",
  "mục tiêu của nghiên cứu này là",
  "trong nghiên cứu này chúng tôi",
  "kết quả nghiên cứu cho thấy rằng",
  "kết quả của nghiên cứu này cho thấy",
  "dữ liệu được thu thập thông qua",
  "nghiên cứu trong tương lai cần",
  "bảng 1 trình bày kết quả của",
  "có ý nghĩa thống kê ở mức",
];

const BOILERPLATE_WORDS = new Set([
  "study", "studies", "paper", "research", "article", "purpose", "aim", "objective", "result",
  "results", "finding", "findings", "show", "shows", "showed", "shown", "indicate", "indicates",
  "suggest", "suggests", "table", "figure", "section", "chapter", "introduction", "conclusion",
  "discussion", "methodology", "method", "methods", "data", "analysis", "significant", "statistically",
  "future", "further", "limitation", "limitations", "present", "current", "previous", "based",
  "nghiên", "cứu", "mục", "đích", "tiêu", "kết", "quả", "bảng", "hình", "chương", "phần", "dữ", "liệu",
]);

export function normWordV3(w: string): string {
  return w
    .normalize("NFC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "");
}

export function normalizeTokensV3(text: string): string[] {
  return text
    .normalize("NFC")
    .toLowerCase()
    .split(/\s+/)
    .map((w) => w.replace(/[^\p{L}\p{N}]+/gu, ""))
    .filter(Boolean);
}

function isInformativeToken(tok: string): boolean {
  return tok.length >= 2 && !STOPWORDS.has(tok);
}

// ============================================================================
// PORTER2-LITE ENGLISH STEMMER (PRESERVES VIETNAMESE DIACRITIC TOKENS INTACT)
// ============================================================================

const VI_DIACRITIC_CHAR_RE =
  /[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]/;

export function stemTokenV3(token: string): string {
  if (!token || token.length <= 3) return token;
  if (VI_DIACRITIC_CHAR_RE.test(token) || !/^[a-z]+$/.test(token)) {
    return token;
  }

  let s = token;
  // Step 1a: Plurals
  if (s.endsWith("sses")) s = s.slice(0, -2);
  else if (s.endsWith("ies") && s.length > 4) s = s.slice(0, -3) + "y";
  else if (s.endsWith("s") && !s.endsWith("ss") && !s.endsWith("us") && !s.endsWith("is") && s.length > 4) {
    s = s.slice(0, -1);
  }

  // Step 1b: Past & progressive
  if (s.endsWith("ingly") && s.length > 7) s = s.slice(0, -5);
  else if (s.endsWith("edly") && s.length > 6) s = s.slice(0, -4);
  else if (s.endsWith("ing") && s.length > 5) {
    s = s.slice(0, -3);
    if (/(?:bb|dd|ff|gg|mm|nn|pp|rr|tt)$/.test(s)) s = s.slice(0, -1);
  } else if (s.endsWith("ied") && s.length > 4) {
    s = s.slice(0, -3) + "y";
  } else if (s.endsWith("ed") && s.length > 4 && /[aeiou]/.test(s.slice(0, -2))) {
    s = s.slice(0, -2);
    if (/(?:bb|dd|ff|gg|mm|nn|pp|rr|tt)$/.test(s)) s = s.slice(0, -1);
  }

  // Step 2: Common academic derivational suffixes
  const suffixes: Array<[string, string, number]> = [
    ["izational", "iz", 11],
    ["ational", "at", 9],
    ["ization", "iz", 9],
    ["isation", "iz", 9],
    ["fulness", "", 9],
    ["iveness", "", 9],
    ["ousness", "", 9],
    ["ability", "", 9],
    ["ibility", "", 9],
    ["ment", "", 7],
    ["tion", "t", 7],
    ["sion", "s", 7],
    ["ness", "", 7],
    ["ally", "", 7],
    ["able", "", 7],
    ["ible", "", 7],
    ["ance", "", 7],
    ["ence", "", 7],
    ["ize", "", 6],
    ["ise", "", 6],
    ["ity", "", 6],
    ["ive", "", 6],
    ["ous", "", 6],
    ["ful", "", 6],
    ["less", "", 7],
    ["ly", "", 5],
    ["al", "", 6],
  ];

  for (const [suf, rep, minLen] of suffixes) {
    if (s.length >= minLen && s.endsWith(suf)) {
      const candidate = s.slice(0, -suf.length) + rep;
      if (candidate.length >= 3) {
        s = candidate;
        break;
      }
    }
  }

  if (s.endsWith("e") && s.length > 4 && !/[aeiou]e$/.test(s)) {
    s = s.slice(0, -1);
  }
  return s;
}

// ============================================================================
// BILINGUAL ACADEMIC SYNONYM-CLUSTER CONCEPT MAP (~420 TERMS -> CONCEPT IDS)
// ============================================================================

const SYNONYM_CLUSTERS: string[][] = [
  // English academic verb & adjective clusters
  ["use", "utiliz", "employ", "appli", "leverag", "adopt", "deploy", "exploit"],
  ["increas", "ris", "grow", "growth", "expand", "expans", "escalat", "surg", "boost", "elevat", "augment", "amplifi", "ascend"],
  ["reduc", "decreas", "declin", "lower", "minim", "mitigat", "diminish", "curtail", "cut", "lessen", "drop", "shrunk", "shrink"],
  ["improv", "enhanc", "strengthen", "bolster", "refin", "optim", "upgrad", "ameliorat", "advanc", "bettering"],
  ["show", "demonstrat", "reveal", "indicat", "exhibit", "display", "illustrat", "evidenc", "prov", "confirm", "validat", "verifi"],
  ["impact", "effect", "influenc", "consequenc", "implicat", "ramificat", "repercuss"],
  ["signific", "substanti", "consider", "notabl", "meaning", "mark", "pronounc", "major", "cruci", "vit", "essenti", "critic", "pivotal", "paramount"],
  ["method", "approach", "techniqu", "methodolog", "framework", "procedur", "protocol", "strateg", "mechan"],
  ["stud", "research", "investigat", "analys", "analyz", "examin", "inquir", "explor", "evaluat", "assess"],
  ["result", "find", "outcom", "output", "conclus", "observat"],
  ["organ", "enterpris", "compani", "firm", "corporat", "institut", "busi", "entit"],
  ["develop", "creat", "build", "construct", "design", "formul", "establish", "generat", "produc", "craft"],
  ["challeng", "problem", "issu", "difficult", "obstacl", "barrier", "hurdl", "constraint", "bottleneck", "shortcom"],
  ["solut", "remed", "intervent", "measur", "countermeasur", "resolut"],
  ["chang", "shift", "transform", "alter", "modif", "transit", "evolut", "evolv"],
  ["global", "worldwid", "internat", "transnat", "multinat"],
  ["fast", "rapid", "quick", "swift", "accelerat", "speed"],
  ["slow", "gradual", "sluggish", "decelerat", "delay"],
  ["high", "elevat", "heighten", "superior", "peak", "intens"],
  ["low", "minimal", "modest", "inferior", "scarce", "limit"],
  ["factor", "element", "component", "determinant", "driver", "variabl", "aspect", "dimens"],
  ["custom", "consum", "client", "buyer", "user", "shopper", "patron"],
  ["employe", "worker", "staff", "personnel", "workforc", "labor", "labour", "talent"],
  ["perform", "efficienc", "productiv", "effectiv", "capabilit", "competenc"],
  ["risk", "hazard", "threat", "vulnerab", "uncertaint", "volatil", "exposur"],
  ["sustain", "durabl", "longterm", "viabl", "resili", "endur"],
  ["innovat", "novel", "creativ", "invent", "breakthrough", "disrupt"],
  ["collect", "gather", "acquir", "obtain", "assembl", "compil", "captur"],
  ["compar", "contrast", "benchmark", "juxtapos", "differenti"],
  ["predict", "forecast", "project", "estimat", "anticipat"],
  ["prevent", "avert", "avoid", "deter", "inhibit", "hinder", "imped", "obstruct"],
  ["enabl", "allow", "permit", "facilitat", "empower", "foster", "promot", "support", "aid", "assist"],
  ["requir", "need", "demand", "necessit", "entail", "mandat"],
  ["cause", "trigger", "induc", "lead", "driv", "spark", "provok"],
  ["connect", "link", "associat", "correlat", "relat", "tie", "coupl", "integrat"],
  ["protect", "safeguard", "defend", "shield", "preserv", "secur", "conserv"],
  ["cost", "expens", "expenditur", "outlay", "spend", "budget", "price"],
  ["profit", "revenu", "incom", "earn", "return", "gain", "yield", "margin"],
  ["govern", "regulat", "polic", "legislat", "oversight", "complianc", "administ"],
  ["communicat", "collaborat", "cooperat", "coordinat", "interact", "engag"],
  ["complex", "intricat", "complicat", "multifacet", "sophisticat"],
  ["accurat", "precis", "reliabl", "exact", "faithful", "rigor"],
  ["model", "system", "architectur", "structur", "paradigm", "schem"],
  ["educat", "learn", "teach", "train", "instruct", "pedagog", "school", "academ"],
  ["health", "medic", "clinic", "therapeut", "patient", "diseas", "illness", "ailment"],
  ["environ", "ecolog", "climat", "natur", "green", "ecosystem", "biospher"],
  ["technolog", "digit", "comput", "softwar", "algorithm", "automat", "cyber"],
  ["inform", "knowledg", "intellig", "insight", "evidenc"],
  ["market", "industr", "sector", "econom", "commerc", "trad"],
  // Vietnamese academic synonym clusters (exact normalized VI tokens)
  ["nghiên", "khảo", "tìm", "đánh", "phân"],
  ["tăng", "mở", "nâng", "đẩy", "cải", "phát", "thúc"],
  ["giảm", "hạ", "cắt", "hạn", "thu", "tiết"],
  ["doanh", "công", "tổ", "đơn"],
  ["tác", "ảnh", "chi"],
  ["phương", "kỹ", "quy", "cơ"],
  ["hiệu", "năng", "chất"],
  ["rủi", "thách", "khó", "rào", "trở"],
  ["giải", "biện", "chiến", "chính"],
  ["khách", "người", "tiêu"],
  ["nhân", "lao", "đội"],
  ["bền", "ổn", "lâu"],
  ["dữ", "thông", "số"],
  ["công", "kỹ", "số", "mạng"],
  ["thị", "ngành", "lĩnh"],
];

const STEM_TO_CONCEPT = new Map<string, string>();
SYNONYM_CLUSTERS.forEach((cluster, idx) => {
  const cid = `@C${idx}`;
  for (const term of cluster) {
    const stemmed = stemTokenV3(normWordV3(term));
    if (stemmed && !STEM_TO_CONCEPT.has(stemmed)) {
      STEM_TO_CONCEPT.set(stemmed, cid);
    }
    const raw = normWordV3(term);
    if (raw && !STEM_TO_CONCEPT.has(raw)) {
      STEM_TO_CONCEPT.set(raw, cid);
    }
  }
});

function toConcept(token: string, stem: string): string {
  return STEM_TO_CONCEPT.get(stem) ?? STEM_TO_CONCEPT.get(token) ?? stem;
}

// ============================================================================
// QUERY PLANNER (STRATIFIED TF-IDF + EXACT QUOTES + CITED URLS/DOIS)
// ============================================================================

export function extractDocumentUrlsAndDois(text: string, maxItems = 8): string[] {
  const urls: string[] = [];
  const seen = new Set<string>();

  const urlRe = /https?:\/\/[^\s<>"{}|\\^`[\]()]+/gi;
  let m: RegExpExecArray | null;
  while ((m = urlRe.exec(text)) !== null && urls.length < maxItems) {
    const clean = m[0].replace(/[.,;:!?)]+$/, "");
    const lower = clean.toLowerCase();
    if (!seen.has(lower) && clean.length >= 12 && clean.length <= 260) {
      seen.add(lower);
      urls.push(clean);
    }
  }

  const doiRe = /\b(10\.\d{4,9}\/[-._;()/:A-Za-z0-9]+)\b/g;
  while ((m = doiRe.exec(text)) !== null && urls.length < maxItems) {
    const doi = m[1].replace(/[.,;:!?)]+$/, "");
    const full = `https://doi.org/${doi}`;
    if (!seen.has(full.toLowerCase())) {
      seen.add(full.toLowerCase());
      urls.push(full);
    }
  }

  return urls;
}

export function extractTurnitinGradeQueries(params: {
  blocks: RichDocBlock[];
  refSet: Set<number>;
  maxTotalQueries?: number;
}): PlannedQuery[] {
  const { blocks, refSet, maxTotalQueries = 20 } = params;

  const bodyBlocks = blocks.filter(
    (b) =>
      !refSet.has(b.block_idx) &&
      b.kind !== "toc" &&
      b.kind !== "tochead" &&
      b.words.length >= 8
  );
  if (bodyBlocks.length === 0) return [];

  const planned: PlannedQuery[] = [];
  const seenQueries = new Set<string>();

  const pushQuery = (qText: string, kind: "quote" | "tfidf", blockIdx: number) => {
    const clean = qText.replace(/\s+/g, " ").trim();
    const toks = normalizeTokensV3(clean).filter((t) => t.length > 1);
    if (toks.length < 4) return;
    const key = toks.slice(0, 8).join(" ");
    if (seenQueries.has(key)) return;
    seenQueries.add(key);
    planned.push({ text: clean.slice(0, 140), kind, blockIdx });
  };

  // 1. Extract up to 6 direct-quote queries (Turnitin prioritizes verbatim quotes!)
  const quoteRe = /["“«]([^"”»]{30,180})["”»]/g;
  for (const blk of bodyBlocks) {
    if (planned.length >= Math.min(6, maxTotalQueries)) break;
    let m: RegExpExecArray | null;
    while ((m = quoteRe.exec(blk.text)) !== null && planned.length < 6) {
      const inner = m[1].trim();
      const words = inner
        .split(/\s+/)
        .map((w) => w.replace(/[^\p{L}\p{N}\-]+/gu, ""))
        .filter((w) => w.length > 1);
      if (words.length >= 6) {
        pushQuery(words.slice(0, 12).join(" "), "quote", blk.block_idx);
      }
    }
  }

  // 2. Build document-level IDF across all body blocks so we pick distinctive domain phrases
  const df = new Map<string, number>();
  for (const blk of bodyBlocks) {
    const uniq = new Set(normalizeTokensV3(blk.text).filter(isInformativeToken));
    for (const t of uniq) df.set(t, (df.get(t) ?? 0) + 1);
  }
  const N = Math.max(1, bodyBlocks.length);

  // Build candidate 10-word windows from every body paragraph & narrative table cell
  interface CandidateWindow {
    blockIdx: number;
    posRatio: number; // 0..1 position across document for stratification
    queryText: string;
    score: number;
  }

  const totalBodyWords = Math.max(
    1,
    bodyBlocks.reduce((acc, b) => acc + b.words.length, 0)
  );
  let runningWords = 0;
  const allWindows: CandidateWindow[] = [];

  for (const blk of bodyBlocks) {
    const blkStartPos = runningWords;
    runningWords += blk.words.length;

    const extractWindowsFromWords = (words: string[], baseOffset: number) => {
      if (words.length < 7) return;
      const winLen = Math.min(12, words.length);
      const step = Math.max(6, Math.floor(words.length / 4));
      for (let i = 0; i <= words.length - winLen; i += step) {
        const rawSlice = words.slice(i, i + winLen);
        const cleanedWords = rawSlice
          .map((w) => w.replace(/[^\p{L}\p{N}\-]+/gu, ""))
          .filter((w) => w.length > 1);
        if (cleanedWords.length < 5) continue;

        const lowerJoined = cleanedWords.join(" ").toLowerCase();
        if (GENERIC_BOILERPLATE_PHRASES.some((bp) => lowerJoined.includes(bp))) continue;

        let idfSum = 0;
        let infoCount = 0;
        let properBonus = 0;
        for (let k = 0; k < rawSlice.length; k += 1) {
          const nw = normWordV3(rawSlice[k]);
          if (isInformativeToken(nw) && !BOILERPLATE_WORDS.has(nw)) {
            infoCount += 1;
            const docFreq = df.get(nw) ?? 1;
            idfSum += Math.log((N + 1) / (docFreq + 0.5)) + 0.8;
            if (k > 0 && /^[A-ZÀ-Ỹ][a-zà-ỹ]{2,}/u.test(rawSlice[k])) {
              properBonus += 0.45;
            }
          }
        }
        if (infoCount < 3) continue;

        allWindows.push({
          blockIdx: blk.block_idx,
          posRatio: Math.min(0.999, (blkStartPos + baseOffset + i) / totalBodyWords),
          queryText: cleanedWords.slice(0, 12).join(" "),
          score: idfSum + properBonus,
        });
      }
    };

    if (blk.kind === "tbl" && blk.tableCellWordRanges) {
      for (const row of blk.tableCellWordRanges) {
        for (const [ws, we] of row) {
          if (we - ws >= 10) {
            extractWindowsFromWords(blk.words.slice(ws, we), ws);
          }
        }
      }
    } else if (blk.kind === "p" || (blk.kind === "h" && blk.words.length >= 6)) {
      extractWindowsFromWords(blk.words, 0);
    }
  }

  // Partition document into `remainingSlots` stratified buckets (start -> middle -> end)
  const remainingSlots = Math.max(0, maxTotalQueries - planned.length);
  if (remainingSlots > 0 && allWindows.length > 0) {
    const numBuckets = Math.min(remainingSlots, allWindows.length);
    const buckets: CandidateWindow[][] = Array.from({ length: numBuckets }, () => []);
    for (const w of allWindows) {
      const bi = Math.min(numBuckets - 1, Math.floor(w.posRatio * numBuckets));
      buckets[bi].push(w);
    }
    for (const bucket of buckets) {
      if (planned.length >= maxTotalQueries) break;
      if (bucket.length === 0) continue;
      bucket.sort((a, b) => b.score - a.score);
      for (const best of bucket) {
        const before = planned.length;
        pushQuery(best.queryText, "tfidf", best.blockIdx);
        if (planned.length > before) break;
      }
    }

    // Backfill if any buckets were empty
    if (planned.length < maxTotalQueries) {
      const sorted = [...allWindows].sort((a, b) => b.score - a.score);
      for (const w of sorted) {
        if (planned.length >= maxTotalQueries) break;
        pushQuery(w.queryText, "tfidf", w.blockIdx);
      }
    }
  }

  return planned;
}

// ============================================================================
// CANDIDATE DEDUPLICATION & UNIVERSITY THESIS TAXONOMY
// ============================================================================

const THESIS_PATTERNS =
  /\b(?:thesis|dissertation|doctoral|phd\s+thesis|master'?s?\s+thesis|bachelor'?s?\s+thesis|luận\s+văn|luận\s+án|khóa\s+luận|tiểu\s+luận|mémoire|thèse|diploma\s+thesis)\b/i;

export function classifySourceCategoryV3(params: {
  rawCategory?: "Internet" | "Publication" | "Submitted works";
  provider?: string;
  title?: string;
  venue?: string;
  url?: string;
  resourceType?: string;
}): "Internet" | "Publication" | "Submitted works" {
  const { rawCategory, provider, title = "", venue = "", url = "", resourceType = "" } = params;
  if (rawCategory === "Submitted works") return "Submitted works";

  const combined = `${resourceType} ${venue} ${title} ${url}`.toLowerCase();
  if (
    THESIS_PATTERNS.test(combined) ||
    /\b(?:doctoralthesis|masterthesis|bachelorthesis|theses\.hal\.science|etheses|proquest|oatd|ndltd)\b/i.test(
      combined
    )
  ) {
    return "Submitted works";
  }

  if (rawCategory === "Internet") return "Internet";
  if (rawCategory === "Publication") return "Publication";

  if (
    provider &&
    /(?:wikipedia|wikibooks|wikiversity|wikisource|web|serper|brave|tavily|archive)/i.test(provider)
  ) {
    return "Internet";
  }
  return "Publication";
}

function canonicalizeUrl(url: string): string {
  try {
    const u = new URL(url);
    const host = u.hostname.replace(/^www\./i, "").toLowerCase();
    const pathname = u.pathname.replace(/\/+$/, "");
    return `${host}${pathname}`;
  } catch {
    return url.trim().toLowerCase().replace(/^https?:\/\/(www\.)?/, "").replace(/\/+$/, "");
  }
}

function extractCanonicalDoi(doi?: string, url?: string): string {
  const raw = (doi || "").trim();
  if (raw) {
    const m = raw.match(/10\.\d{4,9}\/[-._;()/:A-Za-z0-9]+/);
    if (m) return m[0].toLowerCase().replace(/[.,;)]+$/, "");
  }
  if (url) {
    const m = url.match(/10\.\d{4,9}\/[-._;()/:A-Za-z0-9]+/);
    if (m) return m[0].toLowerCase().replace(/[.,;)]+$/, "");
  }
  return "";
}

function mergeTwoTexts(baseText: string, extraText: string): string {
  if (!extraText) return baseText.slice(0, MAX_MERGED_TEXT_CHARS);
  if (!baseText) return extraText.slice(0, MAX_MERGED_TEXT_CHARS);
  if (baseText.includes(extraText.slice(0, 120))) {
    return baseText.length >= extraText.length
      ? baseText.slice(0, MAX_MERGED_TEXT_CHARS)
      : extraText.slice(0, MAX_MERGED_TEXT_CHARS);
  }
  if (extraText.includes(baseText.slice(0, 120))) {
    return extraText.slice(0, MAX_MERGED_TEXT_CHARS);
  }
  return `${baseText}\n\n${extraText}`.slice(0, MAX_MERGED_TEXT_CHARS);
}

/**
 * Deduplicates & merges candidate documents across all providers by:
 *   1. DOI
 *   2. Canonical URL
 *   3. Normalized Title (>= 5 words)
 */
export function mergeCandidateDocsV3(candidates: CandidateDocV3[]): CandidateDocV3[] {
  const merged: CandidateDocV3[] = [];
  const byDoi = new Map<string, number>();
  const byUrl = new Map<string, number>();
  const byTitle = new Map<string, number>();

  for (const raw of candidates) {
    if (!raw.text || raw.text.trim().length < 25) continue;

    const category = classifySourceCategoryV3({
      rawCategory: raw.category,
      provider: raw.provider,
      title: raw.title,
      venue: raw.name,
      url: raw.url,
    });
    const doi = extractCanonicalDoi(raw.doi, raw.url);
    const canonUrl = raw.url ? canonicalizeUrl(raw.url) : "";
    const titleToks = normalizeTokensV3(raw.title || "");
    const titleKey =
      titleToks.length >= 5
        ? `${category === "Internet" ? canonUrl.split("/")[0] : "acad"}:${titleToks.join(" ")}`
        : "";

    let existingIdx = -1;
    if (doi && byDoi.has(doi)) existingIdx = byDoi.get(doi)!;
    else if (canonUrl && byUrl.has(canonUrl)) existingIdx = byUrl.get(canonUrl)!;
    else if (titleKey && byTitle.has(titleKey)) existingIdx = byTitle.get(titleKey)!;

    if (existingIdx !== -1) {
      const target = merged[existingIdx];
      target.text = mergeTwoTexts(target.text, raw.text);
      if (category === "Submitted works") target.category = "Submitted works";
      if (!target.url && raw.url) target.url = raw.url;
      if (!target.doi && doi) target.doi = doi;
      // Prefer richer formatted citation name
      if (raw.name.length > target.name.length && target.category !== "Internet") {
        target.name = raw.name;
      }
      if (!target.provider.includes(raw.provider)) {
        target.provider = `${target.provider}+${raw.provider}`;
      }
      if (doi) byDoi.set(doi, existingIdx);
      if (canonUrl) byUrl.set(canonUrl, existingIdx);
      if (titleKey) byTitle.set(titleKey, existingIdx);
    } else {
      const idx = merged.length;
      merged.push({
        ...raw,
        category,
        doi: doi || undefined,
        text: raw.text.slice(0, MAX_MERGED_TEXT_CHARS),
      });
      if (doi) byDoi.set(doi, idx);
      if (canonUrl) byUrl.set(canonUrl, idx);
      if (titleKey) byTitle.set(titleKey, idx);
    }
  }

  return merged;
}

// ============================================================================
// 3-TIER TURNITIN-GRADE ALIGNMENT ENGINE (VERBATIM + STEMMED + CONCEPT PARAPHRASE)
// ============================================================================

function isBoilerplateSpan(words: string[]): boolean {
  const joined = words.map(normWordV3).filter(Boolean).join(" ");
  for (const bp of GENERIC_BOILERPLATE_PHRASES) {
    if (joined.includes(bp) && words.length <= bp.split(" ").length + 4) {
      return true;
    }
  }
  let nonBoilerplateContent = 0;
  for (const w of words) {
    const nw = normWordV3(w);
    if (isInformativeToken(nw) && !BOILERPLATE_WORDS.has(nw) && nw.length >= 3) {
      nonBoilerplateContent += 1;
    }
  }
  return nonBoilerplateContent < 3;
}

/**
 * Aligns a single external candidate document against all non-reference blocks
 * using 3 strict tiers:
 *   Tier 1: Exact 5-gram seeds (>= 2 informative tokens) + gapped extension (up to 3 gaps)
 *   Tier 2: Stemmed 6-gram alignment (Porter2-lite EN + diacritic-safe VI)
 *   Tier 3: Synonym-cluster concept alignment (recall >= 0.70, >= 3 ordered concept skip-bigrams,
 *           >= 1 exact rare/domain stem shared)
 */
export function findTurnitinGradeSpans(
  blocks: RichDocBlock[],
  refSet: Set<number>,
  cand: CandidateDocV3,
  minMatchWords = 7
): SimilaritySpanHit[] {
  const srcTokens = normalizeTokensV3(cand.text);
  if (srcTokens.length < Math.min(5, minMatchWords)) return [];

  const srcStems = srcTokens.map(stemTokenV3);
  const srcConcepts = srcTokens.map((t, idx) => toConcept(t, srcStems[idx]));

  // Tier 1 index: exact 5-gram seeds
  const SEED_K = 5;
  const src5grams = new Set<string>();
  for (let i = 0; i <= srcTokens.length - SEED_K; i += 1) {
    let info = 0;
    for (let k = 0; k < SEED_K; k += 1) {
      if (isInformativeToken(srcTokens[i + k])) info += 1;
    }
    if (info >= 2) {
      src5grams.add(srcTokens.slice(i, i + SEED_K).join("\x01"));
    }
  }

  // Tier 1 extension support: exact 2-grams & 3-grams for bridging small edits (up to 3 words)
  const src3grams = new Set<string>();
  for (let i = 0; i <= srcTokens.length - 3; i += 1) {
    src3grams.add(`${srcTokens[i]}\x01${srcTokens[i + 1]}\x01${srcTokens[i + 2]}`);
  }
  const srcVocab = new Set(srcTokens);

  // Tier 2 index: stemmed 6-grams (>= 3 informative stems)
  const STEM_K = 6;
  const srcStem6grams = new Set<string>();
  for (let i = 0; i <= srcStems.length - STEM_K; i += 1) {
    let info = 0;
    for (let k = 0; k < STEM_K; k += 1) {
      if (isInformativeToken(srcTokens[i + k])) info += 1;
    }
    if (info >= 3) {
      srcStem6grams.add(srcStems.slice(i, i + STEM_K).join("\x01"));
    }
  }

  // Tier 3 index: ordered concept skip-bigrams (distance 1..4 among informative tokens) + rare/domain stems
  const srcInfoConcepts = new Set<string>();
  const srcRareStems = new Set<string>();
  const srcOrderedConceptPairs = new Set<string>();
  const srcInfoPositions: Array<{ pos: number; concept: string }> = [];

  for (let i = 0; i < srcTokens.length; i += 1) {
    const tok = srcTokens[i];
    if (!isInformativeToken(tok)) continue;
    const stem = srcStems[i];
    const conc = srcConcepts[i];
    srcInfoConcepts.add(conc);
    if (stem.length >= 4 && !BOILERPLATE_WORDS.has(tok) && !BOILERPLATE_WORDS.has(stem)) {
      srcRareStems.add(stem);
    }
    srcInfoPositions.push({ pos: i, concept: conc });
  }

  for (let a = 0; a < srcInfoPositions.length; a += 1) {
    const cA = srcInfoPositions[a];
    for (let b = a + 1; b < srcInfoPositions.length && b <= a + 5; b += 1) {
      const cB = srcInfoPositions[b];
      if (cB.pos - cA.pos > 7) break;
      if (cA.concept !== cB.concept) {
        srcOrderedConceptPairs.add(`${cA.concept}\x01${cB.concept}`);
      }
    }
  }

  const hits: SimilaritySpanHit[] = [];

  for (const blk of blocks) {
    if (
      refSet.has(blk.block_idx) ||
      blk.kind === "toc" ||
      blk.kind === "tochead" ||
      blk.words.length < minMatchWords
    ) {
      continue;
    }

    const pNorm = blk.words.map(normWordV3);
    const pStems = pNorm.map(stemTokenV3);
    const pConcepts = pNorm.map((t, idx) => toConcept(t, pStems[idx]));
    const n = pNorm.length;

    // Track best matching tier per token (0 = unmatched, 1 = verbatim, 2 = stemmed, 3 = concept paraphrase)
    const matchTier = new Uint8Array(n);

    // ---- TIER 1: Informative 5-gram exact seed matching ----
    for (let i = 0; i <= n - SEED_K; i += 1) {
      const slice = pNorm.slice(i, i + SEED_K);
      if (slice.every(Boolean) && src5grams.has(slice.join("\x01"))) {
        for (let k = i; k < i + SEED_K; k += 1) matchTier[k] = 1;
      }
    }

    // Bridge nearby Tier-1 exact seeds with 3-gram anchors or up to 3 edited words
    // Also check exact 3-grams within +/- 4 words of an existing Tier-1 seed
    if (matchTier.some((v) => v === 1)) {
      for (let i = 0; i <= n - 3; i += 1) {
        if (pNorm[i] && pNorm[i + 1] && pNorm[i + 2]) {
          const nearSeed =
            (i >= 1 && matchTier[i - 1] === 1) ||
            (i >= 2 && matchTier[i - 2] === 1) ||
            (i >= 3 && matchTier[i - 3] === 1) ||
            (i + 3 < n && matchTier[i + 3] === 1) ||
            (i + 4 < n && matchTier[i + 4] === 1) ||
            (i + 5 < n && matchTier[i + 5] === 1);
          if (nearSeed && src3grams.has(`${pNorm[i]}\x01${pNorm[i + 1]}\x01${pNorm[i + 2]}`)) {
            for (let k = i; k < i + 3; k += 1) {
              if (matchTier[k] === 0) matchTier[k] = 1;
            }
          }
        }
      }
    }

    // ---- TIER 2: Porter2-lite EN / VI stemmed 6-gram alignment ----
    for (let i = 0; i <= n - STEM_K; i += 1) {
      const slice = pStems.slice(i, i + STEM_K);
      if (slice.every(Boolean) && srcStem6grams.has(slice.join("\x01"))) {
        for (let k = i; k < i + STEM_K; k += 1) {
          if (matchTier[k] === 0) matchTier[k] = 2;
        }
      }
    }

    // ---- TIER 3: Academic synonym-cluster concept paraphrase alignment ----
    const WIN = 12;
    if (n >= 10) {
      const actualWin = Math.min(WIN, n);
      for (let i = 0; i <= n - actualWin; i += 3) {
        // Skip windows already heavily covered by Tier 1/2
        let alreadyCovered = 0;
        for (let k = i; k < i + actualWin; k += 1) {
          if (matchTier[k] === 1 || matchTier[k] === 2) alreadyCovered += 1;
        }
        if (alreadyCovered >= actualWin * 0.7) continue;

        const infoIdx: number[] = [];
        let conceptHits = 0;
        let rareStemHits = 0;
        let exactVocabHits = 0;
        const seenRare = new Set<string>();

        for (let k = i; k < i + actualWin; k += 1) {
          const tok = pNorm[k];
          if (!isInformativeToken(tok)) continue;
          infoIdx.push(k);
          if (srcInfoConcepts.has(pConcepts[k])) conceptHits += 1;
          if (srcVocab.has(tok)) exactVocabHits += 1;
          const st = pStems[k];
          if (srcRareStems.has(st) && !seenRare.has(st)) {
            seenRare.add(st);
            rareStemHits += 1;
          }
        }

        if (infoIdx.length < 4 || rareStemHits < 1) continue;
        const conceptRecall = conceptHits / infoIdx.length;
        if (conceptRecall < 0.70) continue;

        // Require >= 3 ordered concept skip-bigrams matching source order!
        let orderedPairs = 0;
        const usedPairs = new Set<string>();
        for (let a = 0; a < infoIdx.length; a += 1) {
          const ca = pConcepts[infoIdx[a]];
          for (let b = a + 1; b < infoIdx.length && b <= a + 4; b += 1) {
            const cb = pConcepts[infoIdx[b]];
            if (ca === cb) continue;
            const pairKey = `${ca}\x01${cb}`;
            if (!usedPairs.has(pairKey) && srcOrderedConceptPairs.has(pairKey)) {
              usedPairs.add(pairKey);
              orderedPairs += 1;
            }
          }
        }

        // Strict precision gate: prevents accidental topic overlap from triggering false positives
        const strongParaphrase =
          orderedPairs >= 3 &&
          ((conceptRecall >= 0.78 && rareStemHits >= 2) ||
            (conceptRecall >= 0.72 && orderedPairs >= 4 && rareStemHits >= 1) ||
            (conceptRecall >= 0.70 && exactVocabHits >= 3 && rareStemHits >= 2));

        if (strongParaphrase) {
          for (let k = i; k < i + actualWin; k += 1) {
            if (matchTier[k] === 0) matchTier[k] = 3;
          }
        }
      }
    }

    // ---- MERGE CONTIGUOUS / GAPPED RUNS & APPLY BOILERPLATE SHIELD ----
    let i = 0;
    while (i < n) {
      if (matchTier[i] === 0) {
        i += 1;
        continue;
      }
      let j = i;
      let gap = 0;
      while (j + 1 < n) {
        if (matchTier[j + 1] > 0) {
          j += 1;
          gap = 0;
        } else {
          // Bridge up to 3 edited/inserted words if followed immediately by another matched token
          let lookahead = 1;
          while (lookahead <= 3 && j + 1 + lookahead < n && matchTier[j + 1 + lookahead] === 0) {
            lookahead += 1;
          }
          if (lookahead <= 3 && j + 1 + lookahead < n && matchTier[j + 1 + lookahead] > 0) {
            j += 1 + lookahead;
            gap = 0;
          } else if (gap < 1 && j + 2 < n && matchTier[j + 2] > 0) {
            gap += 1;
            j += 1;
          } else {
            break;
          }
        }
      }

      const spanLen = j - i + 1;
      let matchedTokens = 0;
      let tier1Count = 0;
      let tier2Count = 0;
      let infoMatched = 0;
      for (let k = i; k <= j; k += 1) {
        if (matchTier[k] > 0) {
          matchedTokens += 1;
          if (matchTier[k] === 1) tier1Count += 1;
          else if (matchTier[k] === 2) tier2Count += 1;
          if (isInformativeToken(pNorm[k]) && !BOILERPLATE_WORDS.has(pNorm[k])) {
            infoMatched += 1;
          }
        }
      }

      const ratio = matchedTokens / Math.max(1, spanLen);
      const dominantTier: 1 | 2 | 3 =
        tier1Count >= matchedTokens * 0.45 ? 1 : tier2Count >= matchedTokens * 0.45 ? 2 : 3;

      const minRequiredLen = dominantTier === 1 && infoMatched >= 4 && ratio >= 0.85
        ? Math.max(6, minMatchWords - 1)
        : dominantTier === 3
          ? Math.max(9, minMatchWords)
          : minMatchWords;

      if (
        spanLen >= minRequiredLen &&
        ratio >= 0.62 &&
        infoMatched >= 3 &&
        !isBoilerplateSpan(blk.words.slice(i, j + 1))
      ) {
        hits.push({
          blockIdx: blk.block_idx,
          w0: i,
          w1: j + 1,
          ratio,
          tier: dominantTier,
          informativeMatches: infoMatched,
        });
      }

      i = j + 1;
    }
  }

  return hits;
}

// ============================================================================
// TURNITIN 4-GROUP CLASSIFIER & DOCUMENT AGGREGATION
// ============================================================================

export function classifyTurnitinMatchGroupV3(
  words: string[],
  w0: number,
  w1: number
): "not_cited_or_quoted" | "missing_quotations" | "missing_citation" | "cited_and_quoted" {
  const lo = Math.max(0, w0 - 12);
  const hi = Math.min(words.length, w1 + 16);
  const spanStr = words.slice(Math.max(0, w0 - 2), Math.min(words.length, w1 + 2)).join(" ");
  const ctxStr = words.slice(lo, hi).join(" ");

  const qmask = buildQuotedWordMask(words);
  let qCount = 0;
  for (let k = w0; k < Math.min(w1, qmask.length); k += 1) {
    if (qmask[k]) qCount += 1;
  }

  const hasQuote = qCount / Math.max(1, w1 - w0) >= 0.42 || /["“”«»]/.test(spanStr);
  const hasCite = CITATION_RE.test(ctxStr);

  if (hasQuote && hasCite) return "cited_and_quoted";
  if (hasQuote && !hasCite) return "missing_citation";
  if (!hasQuote && hasCite) return "missing_quotations";
  return "not_cited_or_quoted";
}

export interface DocumentSimilarityResultV3 {
  overallSimilarityPct: number;
  matchedWords: number;
  analyzedBodyWords: number;
  candidateSourcesEvaluated: number;
  allSources: MicroserviceTopSource[];
  categories: MicroserviceCategory[];
  matchGroups: MicroserviceMatchGroup[];
  simByBlock: Map<number, Map<number, number>>;
  pdfSimSpans: PdfSimilaritySpan[];
  tierBreakdown: { exact: number; stemmed: number; paraphrase: number };
}

export function scoreDocumentSimilarityV3(params: {
  blocks: RichDocBlock[];
  refSet: Set<number>;
  candidates: CandidateDocV3[];
  minMatchWords?: number;
}): DocumentSimilarityResultV3 {
  const { blocks, refSet, minMatchWords = 7 } = params;
  const dedupedCandidates = mergeCandidateDocsV3(params.candidates);

  const bodyBlocks = blocks.filter(
    (b) =>
      !refSet.has(b.block_idx) &&
      b.kind !== "toc" &&
      b.kind !== "tochead" &&
      b.words.length > 0
  );
  const analyzedBodyWords =
    bodyBlocks.reduce((acc, b) => acc + b.words.length, 0) ||
    blocks.reduce((acc, b) => acc + b.words.length, 0);

  const rawHits: Array<{ cand: CandidateDocV3 } & SimilaritySpanHit> = [];
  for (const cand of dedupedCandidates) {
    for (const sp of findTurnitinGradeSpans(blocks, refSet, cand, minMatchWords)) {
      rawHits.push({ cand, ...sp });
    }
  }

  // Prefer longer spans, then exact tier over paraphrase, then higher match ratio
  rawHits.sort((a, b) => {
    const scoreA = (a.w1 - a.w0) * (a.tier === 1 ? 1.25 : a.tier === 2 ? 1.1 : 1.0);
    const scoreB = (b.w1 - b.w0) * (b.tier === 1 ? 1.25 : b.tier === 2 ? 1.1 : 1.0);
    return scoreB - scoreA || a.tier - b.tier || b.ratio - a.ratio;
  });

  const occupied = new Map<number, Set<number>>();
  const accepted: typeof rawHits = [];
  for (const hit of rawHits) {
    let occ = occupied.get(hit.blockIdx);
    if (!occ) {
      occ = new Set<number>();
      occupied.set(hit.blockIdx, occ);
    }
    let overlap = 0;
    for (let k = hit.w0; k < hit.w1; k += 1) {
      if (occ.has(k)) overlap += 1;
    }
    if (overlap > (hit.w1 - hit.w0) * 0.30) continue;
    for (let k = hit.w0; k < hit.w1; k += 1) occ.add(k);
    accepted.push(hit);
  }

  // Group Internet by clean hostname, Publications & Submitted works by deduplicated candidate identity
  const groupKey = (c: CandidateDocV3): string => {
    if (c.category === "Internet") {
      try {
        const host = new URL(c.url).hostname.replace(/^www\./i, "").toLowerCase();
        return `net:${host || c.name.toLowerCase()}`;
      } catch {
        return `net:${c.name.toLowerCase()}`;
      }
    }
    if (c.doi) return `doi:${c.doi}`;
    return `${c.category === "Submitted works" ? "sub" : "pub"}:${c.sourceId}`;
  };

  const sourceWordCounts = new Map<string, number>();
  const groupBestCand = new Map<string, CandidateDocV3>();
  for (const hit of accepted) {
    const gk = groupKey(hit.cand);
    sourceWordCounts.set(gk, (sourceWordCounts.get(gk) ?? 0) + (hit.w1 - hit.w0));
    if (!groupBestCand.has(gk)) groupBestCand.set(gk, hit.cand);
  }

  const rankedKeys = [...sourceWordCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 20)
    .map(([k]) => k);
  const srcIndexMap = new Map(rankedKeys.map((k, idx) => [k, idx + 1]));

  const simByBlock = new Map<number, Map<number, number>>();
  const pdfSimSpans: PdfSimilaritySpan[] = [];
  const countedWords = new Set<string>();
  const groupWordCounts = new Map<string, number>();
  const groupSpanCounts = new Map<string, number>();
  const tierBreakdown = { exact: 0, stemmed: 0, paraphrase: 0 };

  const catWordSets: Record<"Internet" | "Publication" | "Submitted works", Set<string>> = {
    Internet: new Set<string>(),
    Publication: new Set<string>(),
    "Submitted works": new Set<string>(),
  };

  for (const hit of accepted) {
    const sIdx = srcIndexMap.get(groupKey(hit.cand));
    if (!sIdx) continue;
    let m = simByBlock.get(hit.blockIdx);
    if (!m) {
      m = new Map<number, number>();
      simByBlock.set(hit.blockIdx, m);
    }

    const gKey = classifyTurnitinMatchGroupV3(blocks[hit.blockIdx].words, hit.w0, hit.w1);
    const spanWords = hit.w1 - hit.w0;
    groupWordCounts.set(gKey, (groupWordCounts.get(gKey) ?? 0) + spanWords);
    groupSpanCounts.set(gKey, (groupSpanCounts.get(gKey) ?? 0) + 1);

    if (hit.tier === 1) tierBreakdown.exact += 1;
    else if (hit.tier === 2) tierBreakdown.stemmed += 1;
    else tierBreakdown.paraphrase += 1;

    for (let w = hit.w0; w < hit.w1; w += 1) {
      if (!m.has(w)) m.set(w, sIdx);
      const wk = `${hit.blockIdx}:${w}`;
      countedWords.add(wk);
      catWordSets[hit.cand.category].add(wk);
    }

    pdfSimSpans.push({
      blockIdx: hit.blockIdx,
      wordStart: hit.w0,
      wordEnd: hit.w1,
      sourceIdx: sIdx,
      groupKey: gKey,
    });
  }

  const matchedWords = countedWords.size;
  const overallSimilarityPct =
    analyzedBodyWords > 0 && matchedWords > 0
      ? Math.min(100, Math.max(1, Math.round((matchedWords / analyzedBodyWords) * 100)))
      : 0;

  const allSources: MicroserviceTopSource[] = rankedKeys.map((gk, idx) => {
    const c = groupBestCand.get(gk)!;
    const mw = sourceWordCounts.get(gk) ?? 0;
    const rawPct = analyzedBodyWords > 0 ? Math.round((mw / analyzedBodyWords) * 100) : 0;
    return {
      id: idx + 1,
      name: c.name,
      category: c.category,
      pct: mw > 0 ? Math.min(overallSimilarityPct || 100, Math.max(1, rawPct)) : 0,
      matched_words: mw,
      url: c.url,
    };
  });

  const pctForCount = (count: number): number =>
    count > 0 && analyzedBodyWords > 0
      ? Math.min(overallSimilarityPct, Math.max(1, Math.round((count / analyzedBodyWords) * 100)))
      : 0;

  const categories: MicroserviceCategory[] = [
    { label: "Internet sources", pct: pctForCount(catWordSets.Internet.size) },
    { label: "Publications", pct: pctForCount(catWordSets.Publication.size) },
    { label: "Submitted works", pct: pctForCount(catWordSets["Submitted works"].size) },
  ];

  const matchGroups: MicroserviceMatchGroup[] = TURNITIN_GROUP_META.map((gm) => {
    const gw = groupWordCounts.get(gm.key) ?? 0;
    return {
      code: gm.key,
      label: gm.label,
      count: groupSpanCounts.get(gm.key) ?? 0,
      matched_words: gw,
      pct: pctForCount(gw),
    };
  });

  return {
    overallSimilarityPct,
    matchedWords,
    analyzedBodyWords,
    candidateSourcesEvaluated: dedupedCandidates.length,
    allSources,
    categories,
    matchGroups,
    simByBlock,
    pdfSimSpans,
    tierBreakdown,
  };
}
