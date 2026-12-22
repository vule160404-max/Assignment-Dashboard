import { verifyDoiWithCrossref, analyzeInTextCitations, isReferencesSectionTitle } from '../aiWriterClient';
import type { DataAudit } from './dataAudit';
import type {
  ClaimEvidenceLevel,
  ClaimLedgerEntry,
  EvidenceRecord,
  FactCitationAuditSummary,
} from './types';

export type { EvidenceRecord };

type ContentLevel = 'supporting_excerpt' | 'full_text' | 'abstract';

interface CitationMatch {
  sectionId: string;
  citation: string;
  recordId?: string;
}

interface NumericClaim {
  sectionId: string;
  sentence: string;
  values: string[];
}

interface QualitativeClaim {
  sectionId: string;
  sentence: string;
  citations: string[];
  reason?: string;
}

export interface EvidenceAudit extends FactCitationAuditSummary {
  /** Verified here means bibliography alignment, not truth or peer review. */
  status: 'unknown' | 'verified' | 'unresolved';
  claimStatus: 'not_assessed' | 'excerpt_match' | 'content_match' | 'unresolved';
  citations: CitationMatch[];
  supportedClaims: (NumericClaim & { recordId: string; excerpt: string; evidenceLevel: ContentLevel })[];
  unresolvedClaims: NumericClaim[];
  unresolvedQualitativeClaims: QualitativeClaim[];
  inferenceClaims: (QualitativeClaim & { inferenceMarker: string })[];
  claimLedger: ClaimLedgerEntry[];
  /** Every blocking check is clear, independent of an empty corpus producing `status: 'unknown'`. */
  gatePassed: boolean;
  passed: boolean;
}

const canonical = (value: string) => value.normalize('NFC').toLowerCase()
  .replace(/[‐‑]/g, '-').replace(/’/g, "'").replace(/\s+/g, ' ').trim();

function matchesAuthor(raw: string, author: string): boolean {
  const name = canonical(author);
  const family = name.includes(',') ? name.split(',')[0].trim() : name.split(' ').at(-1);
  return raw === name || raw === family;
}

function matchRecord(citation: string, records: readonly EvidenceRecord[]) {
  const year = citation.match(/\b(?:19|20)\d{2}[a-z]?\b/i);
  if (!year) return;
  const raw = canonical(citation.slice(0, year.index).replace(/[()]/g, ' '))
    .replace(/[,\s]+$/, '');
  const abbreviated = /\set al\.?$/.test(raw);
  const names = raw.replace(/\set al\.?$/, '').split(/,?\s+(?:&|and|và)\s+|,\s*/);
  const matches = records.filter(record => {
    if (String(record.year).toLowerCase() !== year[0].toLowerCase()) return false;
    if (abbreviated ? record.authors.length <= names.length : record.authors.length !== names.length) return false;
    return names.every((name, i) => matchesAuthor(name, record.authors[i]));
  });
  // Multiple works with the same author and year require disambiguation.
  return matches.length === 1 ? matches[0] : undefined;
}

export function numericValues(sentence: string): string[] {
  const text = sentence
    .replace(/https?:\/\/\S+|\b10\.\d{4,9}\/\S+/gi, '')
    .replace(/\b(?:tables?|figures?|tasks?|sections?|chapters?|appendix|bảng|hình|mục|chương|phần|pp?\.|tr\.)\s*\d+(?:[.–-]\d+)*(?:(?:,\s*|\s+(?:and|và)\s+)\d+(?:[.–-]\d+)*(?![\d%]))*/giu, '')
    .replace(/(?<![=<>$€£]\s*)\b(?:19|20)\d{2}[a-z]?\b(?!\s*(?:%|percent|participants|respondents|people|units|người|mẫu))/gi, '');
  return text.match(/(?<![\p{L}\d_])[+−-]?(?:\d+(?:[.,]\d+)*|\.\d+)(?:\s*(?:%|per\s*cent(?:age)?\b|phần trăm))?/giu) ?? [];
}

export function claimSentences(content: string) {
  return content
    .replace(/^[ \t]*(?:#{1,6}[ \t]+)?(?:\d+(?:\.\d+)*[.)]|\d+(?:\.\d+)+)[ \t]+(?=(?:\*\*|__)?\p{Lu})/gmu, '')
    .replace(/^[ \t]*#{1,6}[ \t]+\d+[ \t]+(?=\p{Lu})/gmu, '')
    .split(/\r?\n|(?<!\b(?:al|pp?|tr|adj)\.)(?<=[.!?])\s+(?=[\p{Lu}\d])/iu)
    .map(line => line.trim()).filter(Boolean);
}

// A proposed change and deadline do not describe observed performance.
function isProposedGoal(sentence: string, assignment: string) {
  const text = sentence.replace(/\*\*|__/g, '').trim();
  // Proposed schedule boundaries are planning metadata. Retain every measured outcome.
  if (/\b(?:plan|action|days?)\b/i.test(assignment) &&
      /\b(?:should|must|would|will|propos\w+|recommended|intended|programme launch|program launch|checking|baselines? use)\b/i.test(text) &&
      !/\b(?:was|were|had|has|have|increased|decreased|achieved|reported|recorded|dropped|fell|rose|remained|lasted|took|averaged|results?)\b/i.test(text)) {
    const withoutDays=text.replace(/\bdays?\s+\d+(?:[-–]\d+)?\b|\b\d+[- ]days?\b/gi,'');
    if (withoutDays!==text && !numericValues(withoutDays).length && !/%/.test(text)) return true;
  }
  const plan = text.match(/^(?:three )?(?:practical )?actions for the next (\d+ days?) are recommended[:.]?$/i);
  if (plan) return assignment.toLowerCase().includes(`next ${plan[1].toLowerCase()}`);
  const horizon = text.match(/\b(\d+)-day (?:management improvement |action )plan\b/i);
  if (horizon && numericValues(text).length === 1 && assignment.toLowerCase().includes(`next ${horizon[1]} days`) &&
      (text===horizon[0] || /\b(?:may|can|could) (?:address|improve|help)\b/i.test(text)) && !/\b(?:was|were|has|had|increased|delivered|achieved)\b/i.test(text)) return true;
  const goal = text.match(/^(Proposed (?:target|goal):\s*|For example, [\p{L} -]{1,55} could set an? (?:strategic|tactical|operational) goal to )?(?:increase|reduce|improve|decrease|cut) [\p{L} -]{2,60} (?:by|to) \d+(?:[.,]\d+)?% (?:within|in) \d+ (?:days?|weeks?|months?|years?)[.!]?( This goal is specific(?:,? (?:and )?[a-z-]+)*[.]?)?$/iu);
  return !!goal && !!(goal[1] || goal[2]);
}

function statement(value: string) {
  return canonical(value).replace(/[.!?]+$/, '').trim();
}

// ---------------------------------------------------------------------------
// Claim-source ledger: evidence levels and content grounding
// ---------------------------------------------------------------------------

const RAW_STOPWORDS = [
  'a', 'about', 'above', 'across', 'after', 'again', 'against', 'all', 'also', 'although', 'always',
  'am', 'among', 'an', 'and', 'another', 'any', 'are', 'around', 'as', 'at', 'be', 'because', 'been',
  'before', 'being', 'below', 'between', 'both', 'but', 'by', 'can', 'could', 'did', 'do', 'does',
  'doing', 'done', 'down', 'during', 'each', 'either', 'else', 'even', 'ever', 'every', 'few', 'for',
  'from', 'further', 'get', 'gets', 'got', 'had', 'has', 'have', 'having', 'he', 'her', 'here', 'hers',
  'herself', 'him', 'himself', 'his', 'how', 'however', 'i', 'if', 'in', 'into', 'is', 'it', 'its',
  'itself', 'just', 'like', 'likely', 'made', 'make', 'makes', 'many', 'may', 'me', 'might', 'more',
  'moreover', 'most', 'much', 'must', 'my', 'near', 'need', 'neither', 'never', 'no', 'nor', 'not',
  'now', 'of', 'off', 'often', 'on', 'once', 'one', 'only', 'onto', 'or', 'other', 'others', 'our',
  'ours', 'ourselves', 'out', 'over', 'own', 'per', 'perhaps', 'rather', 'really', 'same', 'she',
  'should', 'since', 'so', 'some', 'still', 'such', 'than', 'that', 'the', 'their', 'theirs', 'them',
  'themselves', 'then', 'there', 'therefore', 'these', 'they', 'this', 'those', 'though', 'through',
  'thus', 'to', 'too', 'toward', 'towards', 'under', 'until', 'up', 'upon', 'us', 'very', 'via', 'was',
  'we', 'well', 'were', 'what', 'when', 'where', 'whether', 'which', 'while', 'who', 'whom', 'whose',
  'why', 'will', 'with', 'within', 'without', 'would', 'yet', 'you', 'your', 'yours', 'yourself',
  'according', 'argue', 'argues', 'argued', 'argument', 'article', 'author', 'authors', 'based',
  'claim', 'claims', 'claimed', 'concept', 'conclude', 'concludes', 'concluded', 'conclusion',
  'consider', 'considers', 'considered', 'demonstrate', 'demonstrates', 'demonstrated', 'describe',
  'describes', 'described', 'discuss', 'discusses', 'discussed', 'emphasis', 'emphasize', 'emphasizes',
  'emphasized', 'essay', 'establish', 'establishes', 'established', 'evidence', 'examine', 'examines',
  'examined', 'explain', 'explains', 'explained', 'explore', 'explores', 'explored', 'finding',
  'findings', 'focus', 'focuses', 'focused', 'framework', 'highlight', 'highlights', 'highlighted',
  'illustrate', 'illustrates', 'illustrated', 'indicate', 'indicates', 'indicated', 'investigate',
  'investigates', 'investigated', 'literature', 'mention', 'mentions', 'mentioned', 'model', 'models',
  'note', 'notes', 'noted', 'observe', 'observes', 'observed', 'outline', 'outlines', 'outlined',
  'paper', 'papers', 'present', 'presents', 'presented', 'propose', 'proposes', 'proposed', 'provide',
  'provides', 'provided', 'report', 'reports', 'reported', 'research', 'researcher', 'researchers',
  'reveal', 'reveals', 'revealed', 'review', 'reviews', 'reviewed', 'show', 'shows', 'showed', 'shown',
  'state', 'states', 'stated', 'study', 'studies', 'suggest', 'suggests', 'suggested', 'summarize',
  'summarizes', 'summarized', 'support', 'supports', 'supported', 'theory', 'theories', 'use', 'uses',
  'used', 'using', 'view', 'views', 'viewed', 'write', 'writes', 'wrote', 'written', 'important', 'key',
  'major', 'critical', 'essential', 'crucial', 'significant', 'significance', 'role', 'various',
  'several', 'different', 'new', 'recent', 'result', 'results', 'approach', 'approaches', 'analysis',
  'analyses', 'data', 'method', 'methods', 'methodology', 'participant', 'participants', 'sample',
  'samples', 'table', 'tables', 'figure', 'figures', 'section', 'sections', 'chapter', 'chapters',
  'appendix', 'page', 'pages', 'doi', 'http', 'https', 'www', 'org', 'com', 'et', 'al', 'taken',
  'together', 'prior', 'confirm', 'confirms', 'confirmed', 'infer', 'infers', 'inferred', 'inference',
  // Vietnamese function, reporting and generic academic words (tokens are split on spaces).
  'và', 'hoặc', 'hay', 'nhưng', 'mà', 'thì', 'là', 'của', 'cho', 'với', 'trong', 'trên', 'dưới', 'từ',
  'đến', 'về', 'theo', 'bởi', 'do', 'tại', 'khi', 'nếu', 'để', 'đã', 'đang', 'sẽ', 'được', 'bị', 'có',
  'không', 'chưa', 'một', 'những', 'các', 'này', 'đó', 'ấy', 'kia', 'nhiều', 'ít', 'rất', 'quá', 'lắm',
  'hơn', 'nhất', 'cùng', 'cũng', 'vẫn', 'còn', 'chỉ', 'đều', 'từng', 'mỗi', 'mọi', 'tất', 'cả', 'như',
  'bằng', 'qua', 'lại', 'nên', 'cần', 'phải', 'thể', 'rằng', 'vì', 'tuy', 'nhiên', 'trái', 'ngược',
  'lúc', 'sau', 'trước', 'giữa', 'ngoài', 'thành', 'ra', 'vào', 'lên', 'xuống', 'nào', 'gì', 'ai',
  'đâu', 'sao', 'thế', 'việc', 'điều', 'nhà', 'nghiên', 'cứu', 'tài', 'liệu', 'chứng', 'minh', 'kết',
  'quả', 'tác', 'giả', 'bài', 'viết', 'báo', 'nội', 'dung', 'vấn', 'đề', 'vai', 'trò', 'quan', 'trọng',
  'ảnh', 'hưởng', 'động', 'thấy', 'khẳng', 'định', 'lập', 'luận', 'gợi', 'ý', 'xác', 'nhận', 'ủng',
  'hộ', 'phân', 'tích', 'đánh', 'giá', 'mô', 'hình', 'phương', 'pháp', 'tiếp', 'cận', 'lý', 'thuyết',
  'khái', 'niệm', 'dữ', 'học', 'đối', 'tượng', 'tổng', 'phát', 'hiện', 'thực', 'nghiệm', 'tham',
  'khảo', 'nguồn', 'trích', 'dẫn', 'tập', 'sinh', 'viên', 'người', 'làm', 'cách', 'vậy', 'mặt',
  'khác', 'bên', 'cạnh', 'đồng', 'thời', 'nữa', 'dù', 'mặc', 'song', 'nhằm', 'khiến', 'rõ', 'ràng',
];

function stemToken(token: string): string {
  let t = token;
  if (t.length > 4 && t.endsWith('ies')) t = `${t.slice(0, -3)}y`;
  else if (t.length > 4 && /(?:ses|xes|zes|ches|shes)$/.test(t)) t = t.slice(0, -2);
  else if (t.length > 3 && t.endsWith('s') && !t.endsWith('ss')) t = t.slice(0, -1);
  if (t.length > 5 && t.endsWith('ing')) t = t.slice(0, -3);
  else if (t.length > 4 && t.endsWith('ed')) t = t.slice(0, -2);
  if (t.length > 4 && t.endsWith('e')) t = t.slice(0, -1);
  return t;
}

const STOPWORDS = new Set(RAW_STOPWORDS.map(stemToken));

function contentTokens(text: string): Set<string> {
  const out = new Set<string>();
  for (const raw of canonical(text).match(/[\p{L}\p{N}]+/gu) ?? []) {
    if (raw.length < 3 || /^\d+$/.test(raw)) continue;
    const stem = stemToken(raw);
    if (stem.length < 3 || STOPWORDS.has(stem)) continue;
    out.add(stem);
  }
  return out;
}

function stripCitations(sentence: string, citations: string[]): string {
  let rest = sentence;
  for (const cite of citations) rest = rest.split(cite).join(' ');
  return rest
    .replace(/\([^()]*\b(?:19|20)\d{2}[a-z]?\b[^()]*\)/gi, ' ')
    .replace(/\b(?:19|20)\d{2}[a-z]?\b/gi, ' ')
    .replace(/\bet\s+al\.?/gi, ' ');
}

const EVIDENCE_APPEAL = /\b(?:according\s+to\s+(?:research|studies|the\s+literature|evidence|data)|(?:studies|research|evidence|literature|findings?|data|scholarship)\s+(?:have\s+|has\s+)?(?:shown|show|shows|suggested|suggest|suggests|indicated|indicate|indicates|demonstrated|demonstrate|demonstrates|confirmed|confirm|confirms|revealed|reveal|reveals|proved|prove|proves|found|find|finds|established|establish|establishes|supported|support|supports))\b|(?:nghiên\s+cứu|bằng\s+chứng|dữ\s+liệu|tài\s+liệu|kết\s+quả|học\s+giả)(?:\s+đã)?\s+(?:cho\s+thấy|chứng\s+minh|khẳng\s+định|chỉ\s+ra|cho\s+rằng|gợi\s+ý|xác\s+nhận|ủng\s+hộ)|theo\s+(?:nghiên\s+cứu|tài\s+liệu|bằng\s+chứng|dữ\s+liệu)/iu;

// Only authorial synthesis counts as an inference. "Smith (2020) suggests that ..." is attribution.
const INFERENCE_MARKER = /\b(?:it\s+(?:can|may|could)\s+be\s+(?:inferred|argued|concluded|reasoned)|(?:this|these|such|the\s+above|our)\s+(?:analysis|discussion|findings?|evidence|review|comparison|synthesis|pattern|results?|observations?)?\s*(?:suggests?|implies?|indicates?|points?\s+to)\s+that|the\s+(?:results?|findings?|evidence)\s+(?:suggest|suggests|indicate|indicates|imply|implies|point)\s+that|(?:we|i)\s+(?:infer|argue|contend|propose)\s+that|arguably|by\s+inference|as\s+an\s+inference)\b|(?:có\s+thể\s+)?suy\s+(?:luận|ra)(?:\s+rằng)?|(?:điều\s+này|những\s+phân\s+tích\s+trên|kết\s+quả\s+trên)\s+(?:cho\s+thấy|gợi\s+ý|hàm\s+ý)\s+rằng|hàm\s+ý\s+(?:rằng|là)|theo\s+suy\s+luận|(?:tôi|chúng\s+tôi)\s+(?:suy\s+luận|lập\s+luận|cho\s+rằng)/iu;

const CONFLICT_CUE = /\b(?:however|whereas|while|although|though|but|yet|conversely|contrast|contrasting|in\s+contrast|on\s+the\s+other\s+hand|differ|differs|differed|disagree|disagrees|disagreement|contradict|contradicts|contradiction|conflict|conflicts|conflicting|challenge|challenges|rebut|rebuts|opposing|against)\b|tuy\s+nhiên|trái\s+lại|ngược\s+lại|trong\s+khi|nhưng|tuy\s+vậy|song|mâu\s+thuẫn|phản\s+bác|khác\s+với|đối\s+lập/iu;

const LEVEL_RANK: Record<ContentLevel, number> = { supporting_excerpt: 0, full_text: 1, abstract: 2 };

interface ContentSource {
  level: ContentLevel;
  text: string;
  recordId: string;
  tokens: Set<string>;
}

function recordContentSources(record: EvidenceRecord): ContentSource[] {
  const out: ContentSource[] = [];
  for (const excerpt of record.evidenceExcerpts ?? []) {
    if (excerpt?.trim()) out.push({ level: 'supporting_excerpt', text: excerpt, recordId: record.id, tokens: contentTokens(excerpt) });
  }
  if (record.fullText?.trim()) {
    out.push({ level: 'full_text', text: record.fullText, recordId: record.id, tokens: contentTokens(record.fullText) });
  }
  if (record.abstractSnippet?.trim()) {
    out.push({ level: 'abstract', text: record.abstractSnippet, recordId: record.id, tokens: contentTokens(record.abstractSnippet) });
  }
  return out;
}

function bestContentLevel(records: readonly EvidenceRecord[]): ClaimEvidenceLevel {
  const levels = new Set(records.flatMap(record => recordContentSources(record).map(source => source.level)));
  if (levels.has('supporting_excerpt')) return 'supporting_excerpt';
  if (levels.has('full_text')) return 'full_text';
  if (levels.has('abstract')) return 'abstract';
  return records.length ? 'metadata' : 'none';
}

/** Accept only if most content terms of the claim occur in supplied source content. */
function groundClaim(tokens: Set<string>, records: readonly EvidenceRecord[]) {
  if (tokens.size < 3) return undefined;
  const sources = records.flatMap(recordContentSources);
  if (!sources.length) return undefined;
  const corpus = new Set<string>();
  for (const source of sources) for (const token of source.tokens) corpus.add(token);
  const overlap = [...tokens].filter(token => corpus.has(token));
  if (overlap.length < 2 || overlap.length / tokens.size < 0.6) return undefined;
  const overlapSet = new Set(overlap);
  const scored = sources
    .map(source => ({ source, hits: [...source.tokens].filter(token => overlapSet.has(token)).length }))
    .sort((a, b) => b.hits - a.hits || LEVEL_RANK[a.source.level] - LEVEL_RANK[b.source.level]);
  const contributing = [...new Set(
    sources.filter(source => [...source.tokens].some(token => overlapSet.has(token))).map(source => source.recordId)
  )];
  return {
    level: scored[0].source.level,
    excerpt: scored[0].source.text.slice(0, 500),
    recordIds: contributing,
  };
}

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

function numericSupport(assertion: string, record: EvidenceRecord) {
  if (!/\p{L}/u.test(assertion)) return undefined;
  const groups: Array<[ContentLevel, string[]]> = [
    ['supporting_excerpt', record.evidenceExcerpts ?? []],
    ['full_text', record.fullText ? [record.fullText] : []],
    ['abstract', record.abstractSnippet ? [record.abstractSnippet] : []],
  ];
  for (const [level, parts] of groups) {
    for (const part of parts) {
      if (!part?.trim()) continue;
      const candidates = [part, ...claimSentences(part)];
      if (candidates.some(candidate => statement(candidate) === assertion)) {
        return { excerpt: clip(part, 500), level };
      }
    }
  }
  return undefined;
}

function normalizeRecordId(id: string) {
  return id.trim().toLowerCase().replace(/^https?:\/\/(?:dx\.)?doi\.org\//, '').replace(/[.,;]+$/, '');
}

function conflictPair(records: readonly EvidenceRecord[]) {
  for (let i = 0; i < records.length; i += 1) {
    for (let j = i + 1; j < records.length; j += 1) {
      const a = records[i];
      const b = records[j];
      const aId = normalizeRecordId(a.id);
      const bId = normalizeRecordId(b.id);
      const conflict = (a.conflictsWith ?? []).some(id => normalizeRecordId(id) === bId) ||
        (b.conflictsWith ?? []).some(id => normalizeRecordId(id) === aId);
      if (conflict) return [a, b] as const;
    }
  }
  return undefined;
}

/** Recompute from the supplied version, including after any rewrite. No state is
 * carried forward. Numeric claims need a literal excerpt match; key qualitative
 * claims need content support from the cited source, an acknowledged conflict or
 * an explicit inference marker. A DOI alone confirms identity, never content. */
export function auditEvidence(
  sections: readonly { id: string; title: string; content: string }[],
  records: readonly EvidenceRecord[] = [],
  dataAudit?: DataAudit,
  assignment = '',
): EvidenceAudit {
  const givens = new Set(claimSentences(assignment));
  const operands = new Set(numericValues(assignment.replace(/\d+\s*\/\s*\d+(?:\/\d+)?/g, ' ')));
  const usable = records.filter(r => r.id?.trim() && r.title?.trim() && r.authors?.length &&
    r.authors.every(a => a.trim()) && /^(?:19|20)\d{2}[a-z]?$/i.test(String(r.year)));
  const citations: CitationMatch[] = [];
  const unresolvedClaims: NumericClaim[] = [];
  const supportedClaims: EvidenceAudit['supportedClaims'] = [];
  const unresolvedQualitativeClaims: QualitativeClaim[] = [];
  const inferenceClaims: EvidenceAudit['inferenceClaims'] = [];
  const claimLedger: ClaimLedgerEntry[] = [];

  for (const section of sections) {
    if (isReferencesSectionTitle(section.title)) continue;
    const prose=section.content.split(/^(?:#{1,6}[ \t]+)?(?:References|Bibliography|Tài liệu tham khảo)[ \t]*\r?$(?=\s*[\p{L} .,'-]+\((?:n\.d\.|\d{4}))/imu,1)[0];
    for (const sentence of claimSentences(prose)) {
      if (/^\|/.test(sentence) || /^\[FIGURE:/i.test(sentence)) continue;
      const local: EvidenceRecord[] = [];
      const { primaryCitations } = analyzeInTextCitations(sentence);
      for (const citation of primaryCitations) {
        const record = matchRecord(citation, usable);
        citations.push({ sectionId: section.id, citation, ...(record && { recordId: record.id }) });
        if (record && !local.some(item => item.id === record.id)) local.push(record);
      }
      const nextId = () => `${section.id}:${claimLedger.length + 1}`;
      const values = numericValues(sentence);
      if (values.length) {
        if (!primaryCitations.length && isProposedGoal(sentence,assignment)) {
          claimLedger.push({id:nextId(),sectionId:section.id,sentence,kind:'numeric',status:'inference',
            evidenceLevel:'inference',citations:[],recordIds:[],reason:'Mục tiêu đề xuất hoặc thời hạn kế hoạch, chưa phải kết quả đo.'});
          continue;
        }
        const claim = { sectionId: section.id, sentence, values };
        if (dataAudit?.supportedClaims.some(c => c.sectionId === section.id && c.sentence === sentence)) {
          claimLedger.push({
            id: nextId(), sectionId: section.id, sentence, kind: 'numeric', status: 'supported',
            evidenceLevel: 'local_data', citations: primaryCitations, recordIds: [],
            reason: 'Khớp bảng/số liệu cục bộ',
          });
          continue;
        }
        if (assignment && !primaryCitations.length && !dataAudit?.issues.length) {
          const calculated = checkEquation(sentence, operands);
          if (calculated || (!sentence.includes('=') && givens.has(sentence.replace(/^“|”$/g,'')))) {
            claimLedger.push({id:nextId(),sectionId:section.id,sentence,kind:'numeric',status:'supported',
              evidenceLevel:calculated?'calculation':'assignment',citations:[],recordIds:[],excerpt:sentence,
              reason:calculated?'Đã tính lại từ dữ kiện trong đề':'Nguyên văn đề, chưa xác minh độc lập'});
            continue;
          }
        }
        const assertion = statement(primaryCitations.reduce((text, cite) => text.replace(cite, ''), sentence));
        let matched = false;
        for (const record of local) {
          const support = numericSupport(assertion, record);
          if (!support) continue;
          supportedClaims.push({ ...claim, recordId: record.id, excerpt: support.excerpt, evidenceLevel: support.level });
          claimLedger.push({
            id: nextId(), sectionId: section.id, sentence, kind: 'numeric', status: 'supported',
            evidenceLevel: support.level, citations: primaryCitations, recordIds: [record.id],
            excerpt: support.excerpt,
          });
          matched = true;
          break;
        }
        if (!matched) {
          unresolvedClaims.push(claim);
          const level = bestContentLevel(local);
          const reason = !local.length
            ? (primaryCitations.length ? 'Chưa có bản ghi nguồn khớp trích dẫn để đối chiếu số liệu' : 'Số liệu không có nguồn trích dẫn')
            : level === 'metadata'
              ? 'Chỉ khớp metadata/DOI, chưa có đoạn nội dung chứa số liệu'
              : 'Số liệu không có trong đoạn nội dung của nguồn được trích';
          claimLedger.push({
            id: nextId(), sectionId: section.id, sentence, kind: 'numeric', status: 'unresolved',
            evidenceLevel: level, citations: primaryCitations, recordIds: local.map(r => r.id), reason,
          });
        }
        continue;
      }

      const tokens = contentTokens(stripCitations(sentence, primaryCitations));
      if (tokens.size < 3) continue;
      const marker = sentence.match(INFERENCE_MARKER)?.[0];
      if (marker) {
        inferenceClaims.push({ sectionId: section.id, sentence, citations: primaryCitations, inferenceMarker: marker });
        claimLedger.push({
          id: nextId(), sectionId: section.id, sentence, kind: 'qualitative', status: 'inference',
          evidenceLevel: 'inference', citations: primaryCitations, recordIds: local.map(r => r.id),
          inferenceMarker: marker, reason: 'Câu ghi rõ là suy luận của tác giả, không phải phát hiện trực tiếp từ nguồn',
        });
        continue;
      }
      const conflict = conflictPair(local);
      if (conflict) {
        const acknowledged = CONFLICT_CUE.test(sentence);
        const reason = acknowledged
          ? 'Các nguồn mâu thuẫn được trình bày kèm khác biệt'
          : 'Các nguồn mâu thuẫn bị trích dẫn như thể đồng thuận';
        claimLedger.push({
          id: nextId(), sectionId: section.id, sentence, kind: 'qualitative',
          status: acknowledged ? 'conflict_acknowledged' : 'unresolved',
          evidenceLevel: 'conflicting_sources', citations: primaryCitations, recordIds: local.map(r => r.id), reason,
        });
        if (!acknowledged) unresolvedQualitativeClaims.push({ sectionId: section.id, sentence, citations: primaryCitations, reason });
        continue;
      }
      if (local.length) {
        const grounded = groundClaim(tokens, local);
        if (grounded) {
          claimLedger.push({
            id: nextId(), sectionId: section.id, sentence, kind: 'qualitative', status: 'supported',
            evidenceLevel: grounded.level, citations: primaryCitations, recordIds: grounded.recordIds,
            excerpt: grounded.excerpt,
          });
        } else {
          const level = bestContentLevel(local);
          const reason = level === 'metadata'
            ? 'Chỉ khớp metadata/DOI, chưa có đoạn nội dung hỗ trợ'
            : 'Nội dung nguồn được trích không khớp đối tượng/nhận định trong câu';
          claimLedger.push({
            id: nextId(), sectionId: section.id, sentence, kind: 'qualitative', status: 'unresolved',
            evidenceLevel: level, citations: primaryCitations, recordIds: local.map(r => r.id), reason,
          });
          unresolvedQualitativeClaims.push({ sectionId: section.id, sentence, citations: primaryCitations, reason });
        }
        continue;
      }
      if (primaryCitations.length) {
        const reason = 'Chưa có bản ghi nguồn khớp trích dẫn để đối chiếu nội dung';
        claimLedger.push({
          id: nextId(), sectionId: section.id, sentence, kind: 'qualitative', status: 'unresolved',
          evidenceLevel: 'none', citations: primaryCitations, recordIds: [], reason,
        });
        unresolvedQualitativeClaims.push({ sectionId: section.id, sentence, citations: primaryCitations, reason });
        continue;
      }
      if (EVIDENCE_APPEAL.test(sentence)) {
        const reason = 'Viện dẫn nghiên cứu/bằng chứng nhưng không nêu nguồn cụ thể hoặc chưa ghi rõ là suy luận';
        claimLedger.push({
          id: nextId(), sectionId: section.id, sentence, kind: 'qualitative', status: 'unresolved',
          evidenceLevel: 'none', citations: [], recordIds: [], reason,
        });
        unresolvedQualitativeClaims.push({ sectionId: section.id, sentence, citations: [], reason });
      }
    }
  }

  const missing = citations.filter(c => !c.recordId);
  const status: EvidenceAudit['status'] = !citations.length || !usable.length ? 'unknown'
    : missing.length ? 'unresolved' : 'verified';
  const unresolvedTotal = unresolvedClaims.length + unresolvedQualitativeClaims.length;
  const supportedQualitative = claimLedger.filter(entry => entry.kind === 'qualitative' && entry.status === 'supported').length;
  const claimStatus: EvidenceAudit['claimStatus'] = unresolvedTotal ? 'unresolved'
    : supportedClaims.length ? 'excerpt_match'
      : supportedQualitative ? 'content_match' : 'not_assessed';
  const gatePassed = missing.length === 0 && unresolvedTotal === 0 && (dataAudit?.passed ?? true);
  return {
    status, citations, unresolvedClaims, supportedClaims, unresolvedQualitativeClaims,
    inferenceClaims, claimLedger, claimStatus, gatePassed,
    passed: status === 'verified' && gatePassed,
    totalInTextCitations: citations.length,
    verifiedCitations: citations.length - missing.length,
    unverifiedCitations: [...new Set(missing.map(c => c.citation))],
    rewrittenSections: [],
    unresolvedClaimCount: unresolvedTotal,
    unresolvedQualitativeClaimCount: unresolvedQualitativeClaims.length,
    supportedClaimCount: supportedClaims.length + supportedQualitative,
    recordsAvailable: usable.length,
  };
}

/** Build the persisted audit summary from the current version. */
export function summarizeEvidenceAudit(
  evidence: EvidenceAudit,
  recordsAvailable: number,
  rewrittenSections: string[] = [],
): FactCitationAuditSummary {
  return {
    totalInTextCitations: evidence.totalInTextCitations,
    verifiedCitations: evidence.verifiedCitations,
    unverifiedCitations: evidence.unverifiedCitations,
    rewrittenSections,
    passed: evidence.gatePassed,
    status: evidence.status,
    claimStatus: evidence.claimStatus,
    unresolvedClaimCount: evidence.unresolvedClaims.length + evidence.unresolvedQualitativeClaims.length,
    unresolvedQualitativeClaimCount: evidence.unresolvedQualitativeClaims.length,
    supportedClaimCount: evidence.supportedClaims.length +
      evidence.claimLedger.filter(entry => entry.kind === 'qualitative' && entry.status === 'supported').length,
    recordsAvailable,
    // The ledger is persisted in localStorage; keep only bounded evidence pointers.
    claimLedger: evidence.claimLedger.slice(0, 60).map(entry => ({
      id: clip(entry.id, 120),
      sectionId: entry.sectionId,
      sentence: clip(entry.sentence, 400),
      kind: entry.kind,
      status: entry.status,
      evidenceLevel: entry.evidenceLevel,
      citations: entry.citations.slice(0, 6).map(citation => clip(citation, 120)),
      recordIds: entry.recordIds.slice(0, 6).map(id => clip(id, 160)),
      ...(entry.excerpt !== undefined ? { excerpt: clip(entry.excerpt, 300) } : {}),
      ...(entry.inferenceMarker !== undefined ? { inferenceMarker: clip(entry.inferenceMarker, 80) } : {}),
      ...(entry.reason !== undefined ? { reason: clip(entry.reason, 240) } : {}),
    })),
  };
}

// Only DOI identifiers leave the browser. Never turn a model-written reference
// into evidence merely because its URL looks plausible.
export async function supplementReferenceRecords(
  sections: readonly { title: string; content: string }[],
  records: readonly EvidenceRecord[],
  lookup = verifyDoiWithCrossref,
): Promise<EvidenceRecord[]> {
  const normalized = (s: string) => canonical(s).replace(/<[^>]+>/g, '').replace(/[^\p{L}\d]+/gu, ' ').trim();
  const candidates = new Map<string, string>();
  for (const section of sections.filter(s => isReferencesSectionTitle(s.title))) {
    for (const line of section.content.split(/\r?\n/)) {
      const doi = line.match(/\b10\.\d{4,9}\/[-._;()/:A-Z0-9]+/i)?.[0].replace(/[.,;]+$/, '').toLowerCase();
      if (doi && doi.length <= 200 && candidates.size < 12) candidates.set(doi, normalized(line));
    }
  }
  const out = [...records];
  const entries = [...candidates];
  for (let i = 0; i < entries.length; i += 3) {
    const batch = await Promise.allSettled(entries.slice(i, i + 3).map(async ([doi, line]) => {
      const meta = await lookup(doi);
      if (!meta.exists || meta.networkError || meta.doi?.toLowerCase() !== doi || !meta.title ||
          !meta.year || !meta.authors?.length || !normalized(meta.title) || !line.includes(normalized(meta.title)) ||
          !line.split(' ').includes(String(meta.year)) ||
          !meta.authors.every(a => normalized(a) && ` ${line} `.includes(` ${normalized(a)} `))) return;
      return { id: doi, authors: meta.authors, year: meta.year, title: meta.title };
    }));
    for (const result of batch) {
      if (result.status !== 'fulfilled' || !result.value) continue;
      const record = result.value;
      const index = out.findIndex(r => r.id.toLowerCase().replace(/^https?:\/\/doi.org\//, '') === record.id);
      if (index < 0) out.push(record);
      else out[index] = { ...out[index], ...record };
    }
  }
  return out;
}

/** Only a standalone equality is checked. Never infer empirical support from arithmetic. */
function checkEquation(sentence: string, operands: ReadonlySet<string>): boolean {
  const match = sentence.match(/^(-?\d+(?:[.,]\d+)?)\s*([-−+*/×÷])\s*(-?\d+(?:[.,]\d+)?)\s*=\s*(-?\d+(?:[.,]\d+)?)\.?$/u);
  if (!match || !operands.has(match[1]) || !operands.has(match[3])) return false;
  const [a,b,c]=[match[1],match[3],match[4]].map(value=>Number(value.replace(',', '.')));
  if (![a,b,c].every(n=>Number.isFinite(n) && Math.abs(n)<1e9)) return false;
  const result=match[2]==='+' ? a+b : /[-−]/.test(match[2]) ? a-b : /[*×]/.test(match[2]) ? a*b : a/b;
  return Number.isFinite(result) && Math.abs(result-c)<=Number.EPSILON*Math.max(Math.abs(c), Math.abs(result))*4;
}
