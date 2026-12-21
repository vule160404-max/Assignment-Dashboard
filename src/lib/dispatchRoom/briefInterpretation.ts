import type { BlueprintSectionSpec, MissionBlueprint } from './types';

const heading = /^(\(\d+\)|(?:Q|Question|Part|Task|Section|Câu|Phần|Mục)\s*\d+[.):\-–]|\d+[.)])\s*(.+?)\s*$/i;
const rubric = /^((?:LO|[PMD])\d+(?:\s+(?:and|&)\s+(?:LO|[PMD])\d+)?)\b[\s:–.)\-]+(.+)$/i;
const resources = /^(?:recommended (?:resources|reading)|reference books|optional (?:reading|resources)|further reading|textbooks|tài liệu (?:đọc thêm|tham khảo(?: thêm)?|khuyến nghị)|đọc thêm)(?=\s|:|$)/i;
const optional = /(?:\b(?:may use|optional|for example|such as|e\.g\.|possible data sources|if you use|if using)\b|e\.g\.|ví dụ|chẳng hạn|có thể dùng|nếu sử dụng)/i;
const negative = /(?:\b(?:not|no|never|without|avoid|exclude|prohibited|forbidden|don't|isn't|aren't|mustn't|cannot)\b|không|tránh|cấm|chẳng dùng)/i;

/** Keep the original directions for handoff. Only positive clauses can activate tools. */
export function separateInstructions(text: string) {
  const directions: string[] = [];
  const optionalResources: string[] = [];
  const criteria = new Set<string>();
  let reading = false;
  for (const raw of text.split(/\r?\n|[|\t](?=\s*(?:LO|[PMD])\d+\b)/i)) {
    const line = raw.trim().replace(/^[-•●▪*]\s*/, '');
    if (!line) continue;
    const criterion = line.match(rubric);
    if (criterion) {
      criteria.add(`${criterion[1].toUpperCase()}: ${criterion[2]}`);
      reading = false;
      directions.push(''); // terminate a section before its rubric
      continue;
    }
    if (/^(?:assignment activity|requirements|rubric|marking criteria|assessment criteria|tiêu chí|yêu cầu|must use|bắt buộc)/i.test(line) || heading.test(line)) reading = false;
    if (resources.test(line)) {
      reading = true;
      directions.push('');
    }
    if (reading) {
      optionalResources.push(line);
      continue;
    }
    directions.push(line);
  }
  const required = directions.join('\n');
  const positive = required
    .replace(/\((?:e\.g\.|for example|ví dụ|such as)[^)]*\)/gi, '')
    .replace(/\s+(?:instead of|rather than|thay vì|without)\s+[^.;\n]*/gi, '')
    .split(/\n|;|[.!?]\s+|\s+(?:but|nhưng)\s+|,\s*(?=không|tránh|no\b|do not|avoid|never|not\b)/i)
    .filter(c => !negative.test(c) && !optional.test(c))
    .join('\n');
  return { required, positive, optionalResources, rubricCriteria: [...criteria] };
}

export function classifyBrief(required: string, positive: string, csv: boolean) {
  const genre: MissionBlueprint['genre'] = /\breport\b|báo cáo/i.test(positive) ? 'report'
    : /\bessay\b|tiểu luận|nghị luận/i.test(positive) ? 'essay'
    : /\bresearch\b|nghiên cứu|luận văn/i.test(positive) ? 'research' : 'other';
  const audience = required.match(/(?:\breport\s+(?:for|to)|audience\s*:|báo cáo (?:cho|gửi)|đối tượng đọc\s*:)\s*([^.,;\n]+?)(?=\s+(?:about|on|về)\s+|[.,;\n]|$)/i)?.[1];
  const form = /\b(?:google|gg) forms?\b/i.test(positive);
  const survey = /\b(?:surveys?|questionnaire|likert)\b|khảo sát|bảng hỏi/i.test(positive);
  const quantitative = /\b(?:quantitative|regression|summary statistics|model estimation|spss|cronbach|likert|ols)\b|hồi quy|định lượng/i.test(positive);
  const qualitative = /\bqualitative\b|định tính/i.test(positive);
  const methodology: MissionBlueprint['methodology'] = (quantitative && qualitative) || /mixed[- ]methods?|phương pháp hỗn hợp/i.test(positive) ? 'mixed'
    : qualitative ? 'qualitative' : quantitative ? 'quantitative' : 'unspecified';
  const simulate = /\b(?:synthetic|simulate[ds]?|simulation|mock data)\b|mô phỏng|giả lập/i.test(positive);
  const designOnly = /\b(?:design only|design[^.\n]*only|proposal only|research design only)\b|chỉ (?:cần )?(?:thiết kế|lập đề cương)/i.test(required);
  const existing = /(?:existing|published|secondary|archival) (?:survey|data)|(?:khảo sát|dữ liệu) (?:đã có|thứ cấp)/i.test(positive);
  const dataStrategy: MissionBlueprint['dataStrategy'] = csv ? 'uploaded_csv'
    : designOnly || (existing && !simulate) ? 'none' : form && quantitative ? 'both' : form ? 'google_form' : survey ? 'primary_survey_spss' : 'none';
  return { genre, audience, methodology, dataStrategy, needsDataset: !csv && !simulate && !designOnly && (quantitative || survey) };
}

export function parseWordPolicy(text: string) {
  const normalized = text.replace(/(\d)[.,](\d{3})\b/g, '$1$2');
  const count = normalized.match(/\b(\d{2,5})(?:\s*(?:-|–|—|to|đến)\s*(\d{2,5}))?\s*-?\s*(?:words?|từ|chữ)(?!\p{L})/iu)
    ?? normalized.match(/(?:word\s*(?:limit|count)|số\s*từ)\s*(?:is|[:=])?\s*(\d{2,5})(?!\d)/iu);
  const tolerance = normalized.match(/(?:±|\+\s*\/?\s*[-–]|tolerance(?: of)?|dung sai)\s*(\d+(?:\.\d+)?)\s*%/i);
  const noOverLimitPenalty = /(?:not be penali[sz]ed|no penalt(?:y|ies)|không (?:bị )?(?:phạt|trừ điểm))[^.\n]*(?:exceed|over|vượt)/i.test(text);
  const maximum = /(?:\b(?:maximum|max|at most|up to|not exceed|no more than)\b|tối đa|không (?:được )?vượt)\s*(?:(?:word limit|word count|of|is|quá|là|[:=])\s*)*\d+|\d+\s*(?:words?|từ|chữ)\s*(?:maximum|max\b|tối đa)/i.test(normalized);
  const minimum = /(?:at least|minimum|tối thiểu|ít nhất)\s+\d+\s*(?:words?|từ|chữ)/i.test(normalized);
  const soft = noOverLimitPenalty || /(?:recommended|suggested|approximate|khuyến nghị|đề xuất|khoảng)[^\n.]{0,48}(?:word|từ|chữ)/i.test(normalized);
  const exclusions = normalized.match(/(?:excluding|not including|không (?:bao gồm|tính)|loại trừ)\s+([^.;\n]+)/i)?.[1]
    .replace(/^(?:the|các)\s+/i, '').split(/,|\band\b|\bvà\s/i).map(x => x.trim()).filter(Boolean) ?? [];
  const policy: NonNullable<MissionBlueprint['wordPolicy']> = {
    kind: soft ? 'recommended' : maximum || minimum || /\b(?:exactly|strict|word limit)\b|chính xác/i.test(normalized) ? 'hard' : 'target',
    tolerancePercent: tolerance ? Number(tolerance[1]) : undefined,
    noOverLimitPenalty, exclusions,
  };
  const a = Number(count?.[1]);
  const b = Number(count?.[2]);
  if (!a || a > 60000) return { target: 2000, range: undefined, policy };
  if (b >= a && b <= 60000) return { target: Math.round((a + b) / 2), range: { min: a, max: b }, policy };
  const delta = Math.round(a * (policy.tolerancePercent ?? 0) / 100);
  const range = maximum ? { min: 0, max: a } : minimum ? { min: a, max: Number.MAX_SAFE_INTEGER }
    : tolerance || policy.kind === 'hard' ? { min: a - delta, max: a + delta } : undefined;
  return { target: a, range, policy };
}

function tokens(text: string) {
  return new Set(text.toLowerCase().replace(/organis/g, 'organiz').replace(/behaviour/g, 'behavior').replace(/(\w{4,})s\b/g, '$1').match(/[\p{L}]{4,}/gu)
    ?.filter(t => !/^(?:that|with|your|this|their|they|from|have|will|should|must|which|different|using|these|about|both|through|into)$/.test(t)));
}

/** Prefer explicit codes; otherwise match content words, leaving uncertain criteria global. */
export function mapRubric(sections: BlueprintSectionSpec[], criteria: string[]) {
  const candidates = sections.filter(s => s.targetWords > 0).map(section => {
    const text = [section.title, ...section.mandatoryElements].join(' ');
    return { section, text, terms: tokens(text), headingTerms: tokens(section.title) };
  });
  for (const criterion of criteria) {
    const [code, ...description] = criterion.split(':');
    const terms = [...tokens(description.join(' '))];
    const explicit = candidates.filter(c => new RegExp(`\\b${code}\\b`, 'i').test(c.text));
    const ranked = candidates.map(c => {
      const shared = terms.filter(t => c.terms.has(t));
      const score = shared.length + shared.filter(t => c.headingTerms.has(t)).length;
      return { ...c, score, shared };
    })
      .sort((a, b) => b.score - a.score);
    const best = ranked[0];
    const owners = explicit.length ? explicit : best?.shared.length >= 2
      ? ranked.filter(c => c.score === best.score && c.shared.length >= 2) : [];
    for (const { section } of owners) (section.rubricCriteria ??= []).push(criterion);
  }
}

export function parseSections(text: string, total: number, language: MissionBlueprint['writingLanguage'], appendix: boolean, criteria: string[]) {
  const english = language !== 'Vietnamese';
  const sections: BlueprintSectionSpec[] = [];
  let current: BlueprintSectionSpec | undefined;
  // Numbered candidate instructions above a marked question set are not sections.
  const marked = /^Q(?:uestion)?\s*\d+[.):–-]\s+.+\(\d+(?:\.\d+)?\s*marks?\)/gim;
  const questions = [...text.matchAll(marked)];
  const body = questions.length >= 2 ? text.slice(questions[0].index) : text;
  for (const line of body.split('\n')) {
    const match = line.match(heading);
    if (match) {
      const marks = match[2].match(/\((\d+(?:\.\d+)?)\s*(?:marks?|pts?|điểm|%)\)\s*$/i);
      const title = match[2].slice(0, marks?.index).trim();
      current = {
        id: `sec_q${sections.length + 1}`, title: `${sections.length + 1}. ${title}`, headingLevel: 'h1',
        markWeight: marks ? Number(marks[1]) : undefined, targetWords: 0, mandatoryElements: [],
      };
      sections.push(current);
    } else if (!line || /^(?:important note|rubric|assessment criteria|learning outcomes|unit learning outcomes|total:|lưu ý|tiêu chí đánh giá)/i.test(line)) {
      current = undefined;
    } else if (current) {
      current.mandatoryElements.push(line);
    }
  }
  const weights = sections.map(s => {
    if (s.markWeight) return s.markWeight;
    if (/overview|introduction|giới thiệu|tổng quan/i.test(s.title)) return 1;
    if (/evaluat|critically|analys|analyz|justif|phân tích|đánh giá/i.test(s.title)) return 3;
    return 2;
  });
  if (!sections.length) {
    const titles = english ? ['Introduction', 'Analysis and discussion', 'Conclusion'] : ['Mở đầu', 'Phân tích và thảo luận', 'Kết luận'];
    titles.forEach((title, i) => sections.push({
      id: `sec_${i + 1}`, title: `${i + 1}. ${title}`, headingLevel: 'h1', targetWords: 0, mandatoryElements: [],
    }));
    weights.push(1, 5, 1);
  }
  const sum = weights.reduce((n, weight) => n + weight, 0);
  let cumulative = 0;
  let allocated = 0;
  sections.forEach((s, i) => {
    cumulative += weights[i];
    const through = Math.round(total * cumulative / sum);
    s.targetWords = through - allocated;
    allocated = through;
  });
  mapRubric(sections, criteria);
  sections.push({
    id: 'sec_references', title: english ? 'References' : 'Tài liệu tham khảo', headingLevel: 'h1', targetWords: 0,
    mandatoryElements: [english ? 'List the works cited.' : 'Liệt kê các nguồn đã trích dẫn.'],
  });
  if (appendix) sections.push({
    id: 'sec_appendix_a', title: english ? 'Appendix A: Survey Instrument (Questionnaire)' : 'Phụ lục A: Bảng hỏi khảo sát',
    headingLevel: 'h1', targetWords: 0, mandatoryElements: [english ? 'Include the questionnaire used.' : 'Đính kèm bảng hỏi đã sử dụng.'],
  });
  return sections;
}
