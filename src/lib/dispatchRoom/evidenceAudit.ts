import {solveShortConstraints} from './shortConstraints';
import { shortExercise } from './shortExercises';
import { supportsSpecifiedProblem } from './specifiedProblem';
import { exerciseFact } from './exerciseFacts';
import { verifyDoiWithCrossref, analyzeInTextCitations, isReferencesSectionTitle } from '../aiWriterClient';
import type { DataAudit } from './dataAudit';
export { supplementUploadedSourceRecords } from './sourceAttachments';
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
    .replace(/^\s*(?:[-*]\s+)?(?:\*\*)?T\d+\.\d+(?=\s*:)/i, '')
    .replace(/^\s*(?:[-*]\s+)?\*\*(?:(?:strategic|operational|tactical)\s+)?(?:action|goal|method)\s+\d+(?=:|\*\*)/i, '')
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

// Only a nearby, explicit target can support a numerical feasibility condition.
function matchesFeasibilityCondition(sentence: string, content: string) {
  const rate = sentence.match(/^At (?:fixed|constant) volume, [a-z -]{2,64} must account for at least (\d+(?:\.\d+)?)% of all [a-z -]{2,46} to meet the (?:first |second )?target through [a-z -]{2,48} alone\.?$/i)
    ?? sentence.match(/^(?:Even )?this (?:best case|scenario) must (?:cut|reduce|lower) the (?:median|mean|rate|average) by (\d+(?:\.\d+)?)%\.?$/i);
  if (!rate || !(+rate[1] > 0 && +rate[1] <= 100)) return false;
  const position = content.indexOf(sentence);
  if (position <= 0) return false;
  const parts = content.slice(Math.max(0, position - 2400), position).split(/\r?\n\s*\r?\n/);
  const table = parts.at(-2)?.trim();
  if (!table || !/^\|.*\b(?:proposed )?target\b.*\|/i.test(table)) return false;
  return table.split(/\r?\n/).slice(2).some(row => row.split('|').some(cell => {
    const target = cell.trim().match(/^proposed\s+(\d+(?:\.\d+)?)% (?:reduction|decrease|cut)\b/i);
    return target && +target[1] === +rate[1];
  }));
}

// Only use the target column. An observed result elsewhere in a table cannot establish a threshold.
function proposedRates(content: string): number[] {
  const rates: number[] = [];
  for (const table of content.match(/^\s*\|.*(?:\r?\n[ \t]*\|.*)+/gm) ?? []) {
    const [header, separator, ...rows] = table.trim().split(/\r?\n/);
    const column = header.split('|').findIndex(cell => /^proposed targets?$/i.test(cell.trim()));
    if (column < 0 || !/^\s*\|[\s:|-]+$/.test(separator)) continue;
    for (const row of rows) {
      const value = row.split('|')[column]?.trim().match(/^(?:(?:at least|at most|minimum|maximum) )?(\d+(?:\.\d+)?)%(?: |$)/i);
      if (value && +value[1] <= 100) rates.push(+value[1]);
    }
  }
  return rates;
}

function isPlannedReview(text: string, rates: Set<number>, assignment: string) {
  const horizon = Number(assignment.match(/\b(?:next |within )(\d+) days\b/i)?.[1]);
  if (!(horizon>0) || /\b(?:was|were|rose|fell|grew|had|observed|reported|achieved|improved|dropped|increased|decreased|declined|recorded|actual|last|already)\b/i.test(text)) return false;
  const plan = text.match(/^(?:[a-z]+, )?[a-z -]{2,55} (?:would|should|will) (?:review|compare|check|assess|monitor) ([a-z ,'-]{3,110}) (.*)$/i);
  if (!plan) return false;
  const dates = text.match(/ (?:at|on) days (\d+) and (\d+)(?: before [a-z -]{3,65})?\.?$/i);
  if (dates && !/\d/.test(text.slice(0,dates.index))) return +dates[1]>0 && +dates[1]<+dates[2] && +dates[2]<=horizon;
  const limits = text.match(/ (?:below|above|against) the proposed (\d+(?:\.\d+)?)% and (\d+(?:\.\d+)?)% (?:thresholds|targets)\.?$/i);
  return !!limits && !/\d/.test(text.slice(0,limits.index)) && rates.has(+limits[1]) && rates.has(+limits[2]);
}

// A proposed change and deadline do not describe observed performance.
function isProposedGoal(sentence: string, assignment: string, context = '') {
  // A proposed workload calculation may convert a duration to hours. Keep numerical inputs under review.
  if (/^(?:before (?:adoption|implementation), )?[a-z -]{2,55} (?:would|should|will) (?:measure baseline performance and )?(?:test|calculate|estimate) (?:required |staff )?hours: (?:expected|projected) (?:cases|orders|calls) (?:multiplied by|times) (?:handling|processing|service) minutes,? divided by 60\.?$/i.test(sentence)) return true;
  // A future measurement window sets a schedule. It does not attest to any observed KPI.
  const schedule = sentence.match(/^[\p{L} -]{1,60} (?:should|would|will) (?:establish|measure|set|record) (?:definitions and )?(?:(?:a |the )?baselines? (?:during|over|for) )?days? (\d{1,3})[-–](\d{1,3})(?: baselines?)?(?:, confirm feasible standards, then compare results and revise work)?[.]?$/iu);
  if (schedule && /\bbaselines?\b/i.test(sentence)) return +schedule[1] > 0 && +schedule[1] <= +schedule[2];

  const text = sentence.replace(/\*\*|__/g, '').trim();
  const horizonDays = Number(assignment.match(/\b(?:next |within )(\d+) days\b/i)?.[1]);
  if (horizonDays > 0) {
    // Explicit comparison windows must be disjoint, equally long and within the plan.
    const windows = text.match(/^(?!.*\b(?:actual|reported|recorded|observed|past|historical|rose|fell|was|were|had|achieved)\b)[a-z -]{2,65} rates? (?:are|is) compared against baseline data from days (\d+)[-–](\d+) and days (\d+)[-–](\d+)\.?$/i)
      ?? text.match(/^Days (\d+)[–-](\d+) and (\d+)[–-](\d+) (?:provide|define|form) (?:separate, )?equal (?:comparison|review) windows\.?$/i);
    if (windows) {
      const [a,b,c,d] = windows.slice(1).map(Number);
      return a>0 && b>=a && b<c && d<=horizonDays && d-c===b-a;
    }
    const periodic = text.match(/^(?:All (?:four|three|measures|KPIs)|The (?:measures|KPIs)) cover each complete (\d+)-day window and are reviewed on days (\d+(?:, \d+)* and \d+)(?:; weekly checks flag incidents without treating incomplete windows as comparable results)?\.?$/i);
    if (periodic) {
      const period = Number(periodic[1]);
      return period>0 && periodic[2].split(/, | and /).every((d,i)=>Number(d)===(i+1)*period && Number(d)<=horizonDays);
    }
    // The requested horizon describes the scope of a plan, never a measured effect.
    const planLabel = text.match(/^(?:The (\d+)-day (?:action|improvement) plan is designed to |By implementing [a-z ,'-]{0,65}?(\d+)-day (?:action|improvement) plan, [a-z -]{2,50} can )[a-z ,'-]+\.?$/i);
    if (planLabel && !/\b(?:rose|fell|grew|increased|reduced|improved|doubled|proved|achieved|was|were)\b/i.test(text)) {
      return Number(planLabel[1] ?? planLabel[2]) === horizonDays;
    }
    const baseline = text.match(/^Measure days (\d+)[-–](\d+) and (?:lock|confirm|set) (?:the )?baselines? on day (\d+)\.?$/i);
    if (baseline) {
      const [start, end, lock] = baseline.slice(1).map(Number);
      return start > 0 && start <= end && end <= lock && lock <= horizonDays;
    }
    const period = text.match(/^(?:Days (\d+)[-–](\d+) are for (?:measurement|observation|data collection) only|Pilot on days (\d+)[-–](\d+) only if (?:staff|available|budgeted) (?:minutes|hours|funds) cover [a-z -]{3,60})\.?$/i);
    if (period) {
      const start=Number(period[1] ?? period[3]);
      const end=Number(period[2] ?? period[4]);
      return start>0 && start<=end && end<=horizonDays;
    }
    const range = text.match(/^On day (\d+),? compare days (\d+)[-–](\d+) with days (\d+)[-–](\d+)\.?$/i);
    if (range) {
      const [review,from,to,start,end] = range.slice(1).map(Number);
      return review<=horizonDays && start>0 && start<=end && end<from && from<=to && to<=review;
    }
    const check = text.match(/^On day (\d+),? (?:check|compare|review) [a-z, -]{3,90} (?:against|with) (?:the |a )?(?:cap|budget|target|baseline|standard)\.?$/i);
    if (check && +check[1]>0 && +check[1]<=horizonDays && !/\b(?:was|were|had|rose|fell|dropped|achieved|increased|decreased|results?)\b/i.test(text)) return true;
    if (/^Report the (?:share|proportion) over [1-9]\d{0,2} (?:minutes|hours) late(?: to (?:expose|monitor|identify) [a-z -]{1,38})?\.?$/i.test(text)) return true;
  }
  if (/^Proposed:\s*(?:record|log|timestamp|check|review|verify) (?:[1-9]\d?|100)% of [a-z -]{2,40}(?:; (?:review|flag|log|check) every [a-z -]{2,42})?\.?$/i.test(text) && !/\b(?:rose|fell|was|were|had|dropped|increased|declined)\b/i.test(text)) return true;
  // A bounded future collection instruction is a target, never an observed sample.
  const collection = text.match(/^(?:Record exclusions transparently and )?collect until (\d+) valid responses are available\.$/i);
  const target = assignment.match(/\bTarget (\d+) valid(?: unique)?(?: consenting)? responses\b/i);
  if (collection && target && collection[1] === target[1] &&
      /\b(?:planning.only|no response data have been collected)\b/i.test(assignment)) return true;
  // A nearby explicit proposal can define a measurement window. This is not
  // permission to waive measured results, arbitrary dates or other paragraphs.
  const measurement = text.match(/^[a-z -]{2,50} uses a validated pre-plan month; [a-z ,-]{2,80} use days (\d+)[-–](\d+)\.$/i);
  const planDays = assignment.match(/\bnext (\d+) days\b/i)?.[1];
  if (measurement && planDays &&
      /^The following proposed definitions\b[^.!?]*\.(?: Monthly windows mean complete calendar months\.)?$/i.test(context) &&
      !/\b(?:was|were|had|has|have|improved|increased|decreased|achieved|reported|recorded|results?)\b/i.test(text) &&
      Number(measurement[1]) >= 1 && Number(measurement[1]) <= Number(measurement[2]) &&
      Number(measurement[2]) <= Number(planDays)) return true;
  const deadline=text.match(/^(?:top management|the board|directors?) sets? the standard for (?:[a-z-]+ ){1,6}(?:rates?|reduction(?: and (?:[a-z-]+ ){1,4}reduction)?) by day (\d+)\.?$/i);
  if(deadline && planDays===deadline[1] && !/\b(?:achieved|recorded|observed|reported|actual|was|were|had)\b/i.test(text)) return true;
  // A list heading can repeat the brief's time window without reporting any result.
  const listHeading = text.match(/^(?:(?:two|three|four|five|six) )?(?:(?:practical|proposed|recommended) )?actions for the next (\d+) days are(?: as follows)?:$/i);
  if (listHeading) return listHeading[1] === planDays;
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
  const goal = text.match(/^(Proposed (?:target|goal):\s*|The (?:first|second|third) (?:goal|target) is to |For example, [\p{L} -]{1,55} could set an? (?:strategic|tactical|operational) goal to )?(?:increase|reduce|improve|decrease|cut) [\p{L} -]{2,60} (?:by|to) \d+(?:[.,]\d+)?% (?:within|in) \d+ (?:days?|weeks?|months?|years?)[.!]?( This goal is specific(?:,? (?:and )?[a-z-]+)*[.]?)?$/iu);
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

/** Keep company, units, chronology and approximate quantities bound together.
 * A different predicate or any additional assertion requires separate evidence. */
function caseProfileExcerpt(sentence: string, assignment: string) {
  const profile = assignment.match(
    /^Case study:[^\r\n]*\r?\n(([^\r\n.]{1,100}?) is (?:a|an) [^\r\n.]{2,160})\.\s+The company grew from (\d+) (stores|shops|branches) to (\d+) \4 in (\w+ years?)\b[^.\r\n]*\.\s+It has ((?:about |approximately )?\d+) employees\b[^.\r\n]*\./im,
  );
  if (!profile) return;
  const [, description, company, oldCount, unit, current, period, staff] = profile;
  const scale = `${current} ${unit} and ${staff} employees`;
  const change = `${company} grew from ${oldCount} ${unit} to ${current} ${unit} in ${period}`;
  const compact = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').replace(/\.$/, '')
    .replace(/\bapproximately (?=\d+ employees\b)/, 'about ')
    .replace(/\bexpanded from /, 'grew from ');
  const templates = [`${description}, with ${scale}`, `${company} has ${scale}`, change,
    change.replace(`from ${oldCount} ${unit} to `, `from ${oldCount} to `)];
  // Bind the whole reported scale to one case profile, including the uncertainty qualifier.
  const levels=profile[0].match(/\bemployees, (\w+) management levels\b/i)?.[1];
  if (levels) templates.push(`The assignment brief reports growth from ${oldCount} to ${current} ${unit} and ${staff} employees across ${levels} management levels`);
  const caseTitle = assignment.match(/^Case study:[^\r\n]*/im)?.[0].trim();
  const locator = sentence.match(/\s*\(Assignment brief, ([^()]+)\)\.$/i);
  const assertion = locator && canonical(locator[1]) === canonical(caseTitle ?? '')
    ? sentence.slice(0, locator.index) : sentence;
  // Ground only the numerical premise of a suitability judgement. The proposed
  // fit itself remains an interpretation, not a reported company result.
  const singular = unit.toLowerCase() === 'branches' ? 'branch' : unit.toLowerCase().slice(0,-1);
  const fit = compact(sentence).match(/^[a-z -]{2,42} (?:fits?|suits?|is appropriate for) the (existing departments and )?(\d+)-(\w+) (?:structure|network|operation)$/);
  if (fit && (!fit[1] || /\bdepartments\b/i.test(profile[0])) && fit[2] === current && fit[3] === singular) return { excerpt: profile[0], interpretation: true };
  const scaleFit = compact(sentence).match(/^(?:these |the )?[a-z -]{2,42} (?:fits?|suits?|is appropriate for) (\d+ \w+ and (?:about |approximately )?\d+ employees)(?: by using existing reporting categories)?$/);
  if (scaleFit && compact(scaleFit[1]) === compact(scale)) return { excerpt: profile[0], interpretation: true };
  const growth = compact(assertion).match(/^(?:internally, )?(?:the |an )?(?:internal (?:factor|issue) is )?(?:rapid )?(?:growth|expansion) from (\d+) (\w+) to (\d+) (\w+) in (\w+ years?) (?:while (?:its )?management systems (?:lagged behind|failed to keep up)|outpaced (?:its )?management systems)(?:, as the brief states)?$/);
  const lag = assignment.slice(profile.index! + profile[0].length).match(/^\s*(?:Because the company grew quickly, )?its management systems have not kept up with the business\b/i);
  if (growth && lag && growth[1] === oldCount && growth[2] === unit.toLowerCase() && growth[3] === current && growth[4] === unit.toLowerCase() && growth[5] === period.toLowerCase()) return { excerpt: profile[0] + lag[0] };
  if (templates.some(expected => compact(expected) === compact(sentence))) return { excerpt: profile[0] };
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
  // Require the entire single-section answer to agree with the recomputed solution.
  // A different task, extra observation or modified result requires normal evidence.
  const exactDerivation = sections.length === 1 && (
    sections[0].content.trim() === shortExercise(assignment) ||
    sections[0].content.trim() === solveShortConstraints(assignment)?.content
  );
  const givens = new Set(claimSentences(assignment));
  // Link an unlabelled calculation to the selected campaign throughout the answer.
  const selected = new Set<string>();
  if (/\bcampaign\b/i.test(assignment)) {
    for (const section of sections) {
      if (isReferencesSectionTitle(section.title)) continue;
      for (const claim of claimSentences(section.content)) {
        const choice = claim.match(/^(?:I )?(?:choose|select) (?:campaign )?([\w-]+)\b/i);
        if (choice) selected.add(choice[1].toLowerCase());
      }
    }
  }
  const operands = new Set(numericValues(assignment.replace(/\d+\s*\/\s*\d+(?:\/\d+)?/g, ' ')));
  const usable = records.filter(r => r.id?.trim() && r.title?.trim() && r.authors?.length &&
    r.authors.every(a => a.trim()) && /^(?:19|20)\d{2}[a-z]?$/i.test(String(r.year)));
  const citations: CitationMatch[] = [];
  const unresolvedClaims: NumericClaim[] = [];
  const supportedClaims: EvidenceAudit['supportedClaims'] = [];
  const unresolvedQualitativeClaims: QualitativeClaim[] = [];
  const inferenceClaims: EvidenceAudit['inferenceClaims'] = [];
  const claimLedger: ClaimLedgerEntry[] = [];

  const rates = new Set(sections.filter(s=>!isReferencesSectionTitle(s.title)).flatMap(s=>proposedRates(s.content)));
  for (const section of sections) {
    if (isReferencesSectionTitle(section.title)) continue;
    const prose=section.content.split(/^(?:#{1,6}[ \t]+)?(?:References|Bibliography|Tài liệu tham khảo)[ \t]*\r?$(?=\s*[\p{L} .,'-]+\((?:n\.d\.|\d{4}))/imu,1)[0];
    const claims = prose.split(/\r?\n/).flatMap(line => {
      // Separate table cells before splitting sentences. A goal label must not hide an observed result in a neighbour.
      if (!/^\s*\|/.test(line)) return [line];
      return line.split('|').map(cell=>cell.trim()).filter(cell=>/\d/.test(cell) &&
        !/^\(\(actual spending [-−] approved budget\) \/ approved budget\)\s*[x*×]\s*100(?:; positive = overspend; match scope and period)?\.?(?: (?:Undefined at zero denominator|Zero denominator:\s*undefined)\.)?$/i.test(cell) &&
        !/^(?:(?:weekly|monthly|quarterly|annual) percentage:\s*)?100\s*[x*×]\s*\(actual (?:minus|[-−]) (approved (?:expenditure|costs?|spending|budget))\)\s*\/\s*\1(?:, for each (?:department|division|team|unit))?\.?$/i.test(cell) &&
        !/^(?:(?:weekly|monthly|quarterly|annual) percentage:\s*)?\([a-z −+-]+\)\s*\/\s*[a-z -]+[x*×]\s*100(?:;\s*(?:percent [a-z, -]+|%|all (?:programme |project )?costs included))?\.?$/i.test(cell) &&
        (/^\([^)]*\d[^)]*\)\s*\//.test(cell) || /\b(?:observed|reported|actual|recorded|achieved|grew|fell|rose|declined|increased|decreased|was|were|last year)\b/i.test(cell) ||
        /^proposed:\s*(?:record|log|timestamp|check|review|verify)\s+\d+%/i.test(cell)));
    }).flatMap(line => claimSentences(line).map((sentence, index, sentences) =>
      ({ sentence, context: sentences.slice(Math.max(0, index - 2), index).join(' ') })));
    for (const { sentence, context } of claims) {
      if (/^\|/.test(sentence) || /^\[FIGURE:/i.test(sentence)) continue;
      const local: EvidenceRecord[] = [];
      const primaryCitations = analyzeInTextCitations(sentence).primaryCitations.filter(
        cite => !/^\(e\.g\.,?\s+[^,;()]{2,100}\b(?:by|until|before|in)\s+(?:19|20)\d{2}\)$/i.test(cite),
      );
      for (const citation of primaryCitations) {
        const record = matchRecord(citation, usable);
        citations.push({ sectionId: section.id, citation, ...(record && { recordId: record.id }) });
        if (record && !local.some(item => item.id === record.id)) local.push(record);
      }
      const nextId = () => `${section.id}:${claimLedger.length + 1}`;
      // Strip only the two item markers of a consecutive list of recommendations.
      const measured = sentence.replace(/(\b(?:actions|recommendations)\b[^:0-9]*:\s*)\(1\)\s+([a-z][a-z ,'-]+\band\s+)\(2\)\s+(?=[a-z])/i,'$1$2');
      const values = numericValues(measured);
      if (values.length) {
        if (!primaryCitations.length && (isProposedGoal(sentence, assignment, context) || isPlannedReview(sentence, rates, assignment) ||
            matchesFeasibilityCondition(sentence, section.content))) {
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
          const calculated = exactDerivation || checkEquation(sentence, operands) || exerciseFact(sentence, assignment, selected) === true || supportsSpecifiedProblem(sentence, assignment);
          const profile=caseProfileExcerpt(sentence,assignment);
          if (profile || calculated || (!sentence.includes('=') && givens.has(sentence.replace(/^“|”$/g,'')))) {
            claimLedger.push({id:nextId(),sectionId:section.id,sentence,kind:'numeric',status:'supported',
              evidenceLevel:calculated?'calculation':'assignment',citations:[],recordIds:[],excerpt:profile?.excerpt ?? sentence,
              reason:profile?'Đối chiếu số liệu quy mô với đề. Nhận định về tính phù hợp vẫn là suy luận của người viết.':calculated?'Đã tính lại từ dữ kiện trong đề':'Nguyên văn đề, chưa xác minh độc lập'});
            if (profile?.interpretation) {
              const inferenceMarker = 'Suitability interpretation';
              inferenceClaims.push({sectionId:section.id,sentence,citations:[],inferenceMarker});
              claimLedger.push({id:nextId(),sectionId:section.id,sentence,kind:'qualitative',status:'inference',
                evidenceLevel:'inference',citations:[],recordIds:[],inferenceMarker,
                reason:'Chỉ quy mô được đối chiếu với đề; tính phù hợp và cách thực hiện là nhận định của người viết.'});
            }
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

      const exercise = assignment && !primaryCitations.length && !dataAudit?.issues.length ? exerciseFact(sentence, assignment) : undefined;
      if (exercise !== undefined) {
        const reason = exercise ? 'Đã đối chiếu các ràng buộc với dữ kiện trong đề' : 'Nhận định không khớp các ràng buộc trong đề';
        claimLedger.push({id:nextId(),sectionId:section.id,sentence,kind:'qualitative',status:exercise?'supported':'unresolved',
          evidenceLevel:exercise?'calculation':'none',citations:[],recordIds:[],reason});
        if (!exercise) unresolvedQualitativeClaims.push({sectionId:section.id,sentence,citations:[],reason});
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
  const candidates = new Map<string, { line: string; authorPart: string }>();
  for (const section of sections.filter(s => isReferencesSectionTitle(s.title))) {
    for (const line of section.content.split(/\r?\n/)) {
      let doi = line.match(/\b10\.\d{4,9}\/[-._;()/:A-Z0-9]+/i)?.[0].replace(/[.,;]+$/, '').toLowerCase();
      // Markdown adds a closing parenthesis; balanced parentheses belong to the DOI.
      while (doi?.endsWith(')') && (doi.match(/\)/g)?.length ?? 0) > (doi.match(/\(/g)?.length ?? 0)) doi = doi.slice(0, -1);
      const year = line.match(/\b(?:19|20)\d{2}[a-z]?\b/i);
      if (doi && year && doi.length <= 200 && candidates.size < 12) {
        candidates.set(doi, { line: normalized(line), authorPart: normalized(line.slice(0, year.index)) });
      }
    }
  }
  const out = [...records];
  const entries = [...candidates];
  for (let i = 0; i < entries.length; i += 3) {
    const batch = await Promise.allSettled(entries.slice(i, i + 3).map(async ([doi, { line, authorPart }]) => {
      const meta = await lookup(doi);
      if (!meta.exists || meta.networkError || meta.doi?.toLowerCase() !== doi || !meta.title ||
          !meta.year || !meta.authors?.length || !normalized(meta.title) || !line.includes(normalized(meta.title)) ||
          !line.split(' ').includes(String(meta.year)) ||
          !meta.authors.every(a => normalized(a) && ` ${authorPart} `.includes(` ${normalized(a)} `))) return;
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
