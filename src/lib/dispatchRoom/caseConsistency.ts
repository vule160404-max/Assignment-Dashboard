// Match explicit attributions only within a delimited case, excluding prompts and rubric examples.
type Section = { id: string; title: string; content: string };
function finding(section: Section, id: string, title: string, detail: string, matchSnippet: string) {
  return { id: `${id}_${section.id}`, sectionId: section.id, sectionTitle: section.title,
    category: 'completeness' as const, severity: 'critical' as const,
    title, detail, matchSnippet, autoFixable: true };
}

function keywords(text: string) {
  return new Set((text.toLowerCase().match(/[a-z]{4,}/g) ?? [])
    .filter(word => !/^(?:they|this|that|there|their|have|were|from|with|which|company|case|existing|current|only|both|about|mainly)$/.test(word))
    .map(word => word.replace(/s$/, '')));
}
function attributionIssues(sections: Section[], brief: string) {
  const facts = brief.match(/(?:^|\n)\s*case study\s*:\s*([\s\S]+?)(?=\n\s*(?:role|tasks?|assignment activity|questions?|assessment criteria)\b|$)/i)?.[1];
  if (!facts) return [];
  const evidence = keywords(facts);
  const pattern = /\b(?:the )?(?:assignment brief|case study|case|brief) (?:says|states|reports|confirms|indicates) (?:that )?([^.;!?\n]+)/gi;
  return sections.flatMap(section => Array.from(section.content.matchAll(pattern)).flatMap((match, index) => {
    const words = [...keywords(match[1])];
    if (words.length < 3 || words.some(word => evidence.has(word))) return [];
    const sentence = match[0] + (section.content.slice(match.index! + match[0].length).match(/^(?:;[^.!?\n]*)?[.!?]/)?.[0] ?? '');
    return [finding(section, `argument_case_${index}`, `Chưa tìm thấy trong tình huống “${match[1]}”`,
      `Replace this unsupported attribution with an accurate case fact and its implication. Use only this case excerpt as evidence, never the task options.\n${facts.slice(0,3200)}`, sentence)];
  }));
}

const normal = (s: string) => s.toLowerCase().replace(/^(?:all|total|number of|reduce|increase|lower|improve)\s+/, '').trim();
const per = (s: string) => s.match(/\bper\s+[\d,.]+\s+([a-z-]+(?:\s+[a-z-]+){0,3})(?=\s*(?:[,;.]|$))/i)?.[1];
function tableRows(sections: Section[]) {
  return sections.flatMap(section => {
    const rows = section.content.split(/\r?\n/).map(line => /^\s*\|/.test(line) ? line.trim().replace(/^\||\|$/g,'').split('|').map(s=>s.trim()) : []);
    let header: string[] = [];
    return rows.flatMap((cells, i) => {
      if (!cells.length) header = [];
      if (rows[i+1]?.[0]?.match(/^:?-+:?$/)) header = cells.map(normal);
      if (!cells.length || cells.length !== header.length || /^:?-+:?$/.test(cells[0])) return [];
      const get = (re: RegExp) => cells[header.findIndex(h => re.test(h))] ?? '';
      return [{section, i, key: normal(get(/^(?:kpi|metric|goal|objective)$/)), target: per(get(/\btarget$/)), formula: get(/^formula$/)}];
    });
  });
}
// A recorded metric has no implied level. Distinguish a possible mechanism from a diagnosis.
function unsupportedCaseClaims(section: Section, facts: string) {
  const turnover = /\b(?:high (?:staff |employee )?turnover|(?:staff |employee )?turnover (?:is|was|remains) high)\b/i;
  const checkLevel = /\b(?:staff|employee) turnover\b/i.test(facts) && !turnover.test(facts);
  const checkDecisions = /\b(?:loudest (?:person|voice)|rely on habit|dominant speaker)\b/i.test(facts);
  const diagnoses = [
    {term:/\bconfirmation bias\b/i,support:/\bconfirmation bias\b|(?:selectively|only) (?:seek|accept|use|consider)[^.!?\n]{0,70}(?:beliefs|views|hypothesis)/i},
    {term:/\bgroupthink\b/i,support:/\bgroupthink\b|pressure[^.!?\n]{0,50}(?:agree|conform|consensus)|suppress(?:ion of|ed)? dissent/i},
  ];
  return Array.from(section.content.matchAll(/[^.!?\n|]+[.!](?=\s|$)/g)).flatMap(match=>{
    const text=match[0].trim();
    if (/\b(?:might|could|may|if|whether|assum\w+|hypothetical|possible|potential|not|no evidence|risk of|cannot|would)\b/i.test(text)) return [];
    const level=checkLevel && turnover.test(text) && !/^(?:(?:monitor|test for|watch for|check for|prevent|reduce|avoid|discuss|assess)\b|high (?:staff |employee )?turnover (?:can|indicates|means|is defined|refers|increases|reduces)\b)/i.test(text);
    const diagnosis=checkDecisions && /\b(?:is (?:also )?(?:evident|present|clear|apparent)|in the case are|are often made based on|(?:the )?(?:case|brief) (?:highlights|identifies|shows|describes))\b/i.test(text) && diagnoses.some(d=>d.term.test(text)&&!d.support.test(facts));
    if (!level && !diagnosis) return [];
    return [finding(section,`argument_evidence_${match.index}`,level?'Cần bằng chứng về mức nghỉ việc.':'Cần bằng chứng cho kết luận về thiên lệch khi ra quyết định.',
      `Return one sentence. ${level ? 'Report only what is measured. Do not rate the level without a baseline and comparison.' : 'Explain how a speaker or habit could distort the choice. Do not assert an unobserved psychological mechanism.'} Use the most relevant observation and its limitation. Case evidence:\n${facts.slice(0,3200)}`,text)];
  });
}

export function caseConsistency(sections: Section[], brief: string) {
  const results = attributionIssues(sections, brief);
  // Check absence only at the same scope. Underuse or absence in another context may be valid.
  const conflict = /(?:^|(?<=[.!?])\s+)([a-z][a-z -]{0,55}?) and ([a-z][a-z -]{0,55}?) are both present(?: at [a-z -]{1,50})?,? (?:but|yet) (?:[^.!?\n]{1,75}, while )?([a-z][a-z -]{0,55}?) is (?:absent|missing)[.!?]/gim;
  for (const section of sections) {
    for (const match of section.content.matchAll(conflict)) {
      const subject = normal(match[3]);
      if (![normal(match[1]),normal(match[2])].includes(subject)) continue;
      results.push(finding(section, `argument_conflict_${match.index}`,
        `Câu viết vừa khẳng định vừa phủ nhận sự hiện diện của ${subject}.`,
        `Resolve the contradiction about ${subject} using case evidence. Distinguish absence from limited use. Attribute interpretations explicitly. If evidence of absence is missing, say what cannot be concluded. Return one corrected sentence.`,
        match[0].trim()));
    }
  }
  const facts = brief.match(/(?:^|\n)\s*case study\s*:\s*([\s\S]+?)(?=\n\s*(?:role|tasks?|assignment activity|questions?|assessment criteria)\b|$)/i)?.[1];
  if (facts) for (const section of sections) {
    results.push(...unsupportedCaseClaims(section, facts));
    // Recheck dependent assertions even when the preceding comparison was repaired separately.
    const dependent = /(?:^|(?<=[.!?])\s+)(This (?:lack|absence) of ([a-z][a-z -]{0,55}?) (?:undermines|makes|prevents|reduces|causes|weakens|leads to|limits) [^.!?\n]{1,260}[.!?])/gim;
    for (const match of section.content.matchAll(dependent)) {
      const subject = match[2].trim().toLowerCase();
      const comparison = new RegExp(`\\bmore than ${subject}(?=[;,.!]|$)`, 'im');
      const preceding = section.content.slice(0,match.index).trimEnd().match(/[^.!?\n]+[.!?]$/)?.[0];
      if (!preceding || !comparison.test(preceding) || !comparison.test(facts)) continue;
      results.push(finding(section, `argument_conflict_followup_${match.index}`,
        `Câu sau suy ra sự vắng mặt của ${subject} từ dữ kiện so sánh.`,
        `Resolve the contradiction about ${subject} using case evidence. Relate the possible consequence to relative use, without asserting absence or causation. Return one corrected sentence.`,match[1]));
    }
    const absence = /(?:^|(?<=[.!?])\s+)(?:(?:in contrast|however|by contrast), |(?:the |our )?[a-z'’ -]{1,90} is (?:overused|dominant|used more often), (?:while|whereas) )?([a-z][a-z -]{0,55}?)(?:, (?:which|a|an|the|derived|based) [^.!?\n]{1,160}?,)? is (?:entirely )?(?:absent|missing)\./gim;
    for (const match of section.content.matchAll(absence)) {
      const subject = normal(match[1]);
      if (!new RegExp(`\\bmore than ${subject}(?=[;,.!]|$)`, 'im').test(facts)) continue;
      if (new RegExp(`\\b${subject} is (?:entirely )?(?:absent|missing)\\b`, 'i').test(facts)) continue;
      results.push(finding(section, `argument_conflict_${match.index}`,
        `Dữ kiện so sánh chưa chứng minh ${subject} hoàn toàn vắng mặt.`,
        `Resolve the contradiction about ${subject} using case evidence. Preserve the definition. Distinguish relative use from absence. Return one corrected sentence.`,match[0].trim()));
    }
  }
  const rows = tableRows(sections);
  for (const {section, i, key, formula} of rows) {
    if (!key || !formula) continue;
    const divisor = formula.match(/\/\s*([a-z-]+(?:\s+[a-z-]+){0,4})\s*(?:[x×*]\s*\d|;|$)/i)?.[1];
    const target = rows.find(r => r.key === key && r.target)?.target;
    const scopes = [...new Set([target, divisor, per(formula)].filter((s): s is string => !!s).map(s => normal(s).replace(/\s+(?:placed |received )?(?:that|this|each) (?:week|day|month)$/, '')))];
    if (scopes.length < 2) continue;
    results.push(finding(section, `argument_rate_${i}`, `Phạm vi đo ${key} chưa khớp (${scopes.join(' / ')})`,
      `Preserve the original dates and numbers and baseline windows. Return just this formula cell without pipes. Align the numerator, denominator and rate label for ${key} to ${target ?? divisor}. Retain reporting frequency.`, formula));
  }
  return results;
}

// A removed or renamed rate must never count as a successful repair.
export function preservesRates(before: Section, after: Section) {
  const revised = tableRows([after]);
  return tableRows([before]).every(row => !row.key || !row.formula || !per(row.formula) ||
    revised.some(r => r.key === row.key && !!per(r.formula) && (!row.formula.includes('/') || r.formula.includes('/'))));
}
