import { courseLocators, courseNote } from './courseLocators';
import { missingTables } from './requiredTables';
import type { WriterSession } from '../../components/admin/writer/types';
import type { DispatchMission, DispatchWorkOrder, ManuscriptReview } from './types';
import { analyzeInTextCitations, isReferencesSectionTitle } from '../aiWriterClient';
import { countWords } from '../wordHumanizer';
import { normalizeHeading } from './writerContract';

/** Include brief attachments only. Never treat an answer draft as assignment evidence. */
export function assignmentText(order: Pick<DispatchWorkOrder, "rawPrompt">, session: WriterSession) {
  const briefs = (session.contextFiles ?? []).filter(
    (file) =>
      !/(?:draft|answer|solution|response|bản nháp|bài làm)/i.test(file.name) &&
      (/(?:^|[ _.-])(?:brief|đề bài)(?:[ _.-]|$)/i.test(file.name) ||
        /^\s*(?:assignment brief|đề bài)\s*$/im.test(file.content.slice(0, 1000))),
  );
  return [order.rawPrompt, ...briefs.map((file) => file.content)].join('\n');
}

export function caseOpening(assignment: string) {
  const sections = assignment.match(
    /(?:^|\n)[ \t]*(Case study:[^\r\n]{1,160})\r?\n\s*([^\r\n]{20,1100})/i,
  );
  return sections ? { heading: sections[1].trim(), facts: sections[2].trim() } : undefined;
}

export function argumentChecks(requirements: string[], text: string) {
  const checks: { paragraph: string; problem: string; instruction: string }[] = [];
  const flagAssumptions = requirements.some((line) =>
    /label (?:any |each )?assumed external/i.test(line),
  );
  const paragraphs = text.split(/\r?\n/).filter(p=>p.trim() && !/^\s*\|/.test(p));
  if (requirements.some(r => /planning,? organi[sz]ing,? leading.*controlling.*(?:cycle|connect|link)/i.test(r))) {
    const list = paragraphs.find(p => /\bplanning,? organi[sz]ing,? (?:and )?leading,? (?:and )?controlling\b/i.test(p));
    // A list can introduce a valid explanation in the following paragraphs.
    const feedback = /\b(?:adjust|revis|chang|updat|adapt|inform|feed|return|rethink|correct|refin|modify|alter|replan|reset)\w*\b[^.!?]{0,95}\b(?:plans?|planning|priorities|targets?|goals?|schedules?|standards?|allocations?)\b|\b(?:feedback loop|close[sd]? the loop|plans? (?:are|is) (?:revised|updated|adjusted))\b/i;
    if (list && !feedback.test(paragraphs.join(' '))) checks.push({
      paragraph:list, problem:'Mới liệt kê các chức năng quản lý, chưa chỉ ra cách kết quả kiểm tra làm thay đổi kế hoạch.',
      instruction:'Use one concrete problem from this case. In 95 words explain how planning sets a target, organising assigns responsibility, leading supports the team, and controlling compares outcomes. Explain why missing any link undermines the others. End with a specific example of how the manager revises the next plan if the problem persists. Keep the response hypothetical.'
    });
  }
  if (requirements.some(r=>/for each method.*who makes the decision.*communicate and follow up/i.test(r))) {
    for (const paragraph of paragraphs) {
      const method = paragraph.match(/\b(first|second) method\b/i)?.[1];
      if (!method) continue;
      const assigned = /\b(?:approves?|decides?|authori[sz]es?|signs? off|selects?|allocates?)\b/i.test(paragraph);
      const communicated = /\b(?:log|records?|shares?|sends?|reports?|emails?|meetings?|dashboard|briefing|notifies|updates?)\b/i.test(paragraph);
      const reviewed = /\b(?:checks?|reviews?|follow[s -]*up|verif\w*|reassess\w*|monitor\w*)\b/i.test(paragraph);
      if(!(assigned && communicated && reviewed) || /\ba specific decision\b/i.test(paragraph)) checks.push({paragraph,
        problem:`Cần phân công và theo dõi riêng biện pháp ${method}.`,
        instruction:`Start with The ${method} method. Preserve the method. In 70 words give a concrete example using an actual problem from the case and two named departments. State which department manager approves the action and who performs it. Explain how teams use a shared log and who reviews outcomes weekly. Use active verbs approves, records, reviews.`});
    }
  }
  if (requirements.some(r=>/two practical leadership actions.*retention/i.test(r))) {
    for (const paragraph of paragraphs) {
      const second = paragraph.split(/\bsecond(?:ly)?,/i)[1];
      if(second && /\bfirst(?:ly)?,/i.test(paragraph) && !/\b(?:stay|remain|quit|turnover|resign\w*|retention|retain\w*|leav\w*)\b/i.test(second)) {
        checks.push({paragraph,problem:'Cần giải thích tác động của hành động thứ hai đến giữ chân nhân viên.',instruction:'Preserve both actions in one paragraph. Use First, and Second, to introduce them. Explain how each changes trust, motivation and the decision to stay. Address staff who feel ignored, overworked and underdeveloped using a concrete follow-up and a short example. Use 85 words.'});
      }
    }
  }
  const indicatorTable = text.match(/^\|\s*KPI\s*\|[^\n]+\n\|[-: |]+\|\r?\n((?:\|[^\n]+\|\s*(?:\n|$))+)/im)?.[1] ?? '';
  const indicators = indicatorTable.trim().split(/\r?\n/).map(line=>line.split('|')[1]?.trim()).filter(Boolean);
  const linked = (paragraph:string)=>!indicators.length || indicators.some(name=>paragraph.toLowerCase().includes(name.toLowerCase()));
  const guidance=indicators.length?`Use one of these exact KPI names as your example: ${indicators.join(', ')}. Do not change industries or invent business activities.`:'';
  const control = paragraphs.find(p=>/\bcontrol (?:process|loop)\b/i.test(p));
  if (requirements.some(r=>/explain the control process/i.test(r)) && control &&
    (!linked(control) || !(/\b(?:compar\w*|deviations?|against|benchmark\w*|thresholds?)\b/i.test(control) && /\b(?:correct\w*|adjust\w*|remed\w*|interven\w*)\b/i.test(control)))) {
    checks.push({paragraph:control,problem:'Chưa nêu cách so sánh kết quả và điều chỉnh.',instruction:guidance+' In 55 words describe a proposed control process applied to one existing KPI. Use an agreed benchmark without a numeric value. Measure and compare actual results against that benchmark, diagnose the cause of deviations, explain who takes corrective action and recheck at the next weekly meeting. Use no numerical dates or quantities.'});
  }
  const plans=[...text.matchAll(/^\s*\|[^\n]*\bowner\b[^\n]*\|\s*\n(?:[ \t]*\|[^\n]*\|[ \t]*(?:\n|$))+/gim)];
  const plan=plans.at(-1)?.[0];
  if(plan && requirements.some(r=>/action[- ]plan table/i.test(r)) && requirements.some(r=>/\brisks?\b/i.test(r))){
    const explanation=text.slice(text.lastIndexOf(plan)+plan.length).trim();
    const paragraph=explanation.split(/\r?\n/)[0];
    if(paragraph && (!/\b(?:risks?|trade[- ]?offs?|drawbacks?|pitfalls?|mitigat\w*|downsides?)\b/i.test(explanation) || (/\bfiscal\b/i.test(plan)&&!/\b(?:costs?|budget\w*|spend\w*|financ\w*|fiscal|expenditure)\b/i.test(explanation)))){
      checks.push({paragraph,problem:'Cần giải thích hành động, lợi ích và rủi ro theo bảng.',instruction:`${plan}\nUse only those actions. Explain the budget decision, a concrete risk created by the plan, how to limit it and the expected benefits. Use the words budget and risk.`});
    }
  }
  for (const paragraph of text.split(/\r?\n/)) {
    const level=paragraph.match(/^(?:- )?\**(strategic|tactical|operational) control\b/i)?.[1];
    if(level && requirements.some(r=>/strategic, tactical and operational control/i.test(r)) && (!linked(paragraph) || /\bplanning\b/i.test(paragraph) && !/\b(?:compar\w*|deviation\w*|thresholds?|against|corrective|variance analysis)\b/i.test(paragraph))) {
      checks.push({paragraph,problem:`Cần phân biệt ${level} control với lập kế hoạch.`,instruction:`Start with ${level} Control. ${guidance} Explain how ${level.toLowerCase()==='operational'?'a shift supervisor each day':level.toLowerCase()==='tactical'?'a department manager each month':'the executive team each quarter'} could apply ${level} control in 45 to 55 words, comparing actual performance against a target. Name the decision maker, metric, review frequency and corrective response. Avoid planning definitions. Do not invent numbers.`});
    }
    const claim = paragraph
      .split(/(?<=[.!?])\s+/)
      .find((sentence) =>
        /\bexternal (?:factor|condition|pressure) (?:is|would be|could be|involves|includes)\b/i.test(
          sentence,
        ),
      );
    if (
      flagAssumptions &&
      claim &&
      !/\b(?:assum(?:e|ed|ing|ption)|hypothetical|suppose|if)\b/i.test(claim) &&
      !analyzeInTextCitations(claim).primaryCitations.length
    ) {
      checks.push({
        paragraph,
        problem: 'Điều kiện bên ngoài chưa ghi rõ giả định hoặc dẫn nguồn.',
        instruction:
          'Start with the exact prefix Assumption: and state the external condition as a hypothetical. Explain the planning implications if it holds. Do not repeat any unsupported statement as fact.',
      });
    }
    const powerConflict = /\boverreliance on personal power\b.*\b(?:prioriti[sz]e|rely on|favo[u]?r|use) formal (?:position power|authority)\b/i.test(paragraph);
    const contrast = paragraph.match(
      /\boverreliance on ([a-z-]+(?: [a-z-]+)?)\. [^.]*?\buse (?:formal )?([a-z-]+(?: [a-z-]+)?) more than \1\b/i,
    );
    if (powerConflict || (contrast && contrast[1].toLowerCase() !== contrast[2].toLowerCase())) {
      checks.push({
        paragraph,
        problem: !contrast ? 'Lập luận về quyền lực cá nhân mâu thuẫn với bằng chứng.' : `Lập luận có thể mâu thuẫn giữa ${contrast[1]} và ${contrast[2]}.`,
        instruction:
          'Explain a specific process or decision-making problem that follows from the case facts. Replace the contradictory power comparison with evidence of a group decision problem. Explain the mechanism and consequences.',
      });
    }
  }
  return checks;
}

/** Routing evidence only: a heading or a guidance note is not proof of academic achievement. */
export function reviewManuscript(order: DispatchWorkOrder, session: WriterSession) {
  const bp = order.blueprint;
  const criteria = bp?.rubricCriteria ?? [];
  const required = bp?.sectionsPrescribed
    ? (bp.exactSections ?? []).filter((s) => s.targetWords > 0)
    : [];
  const body = session.outline.filter(
    (s) => !isReferencesSectionTitle(s.title) && !/appendix|phụ\s+lục/i.test(s.title),
  );
  const blockers: string[] = [];
  const needsReferences =
    /\b(?:with|include|provide|add|attach|supply)\s+(?:(?:a|the)\s+)?(?:references|bibliography|reference list)\b|(?:kèm|bổ sung|phải có)\s+(?:danh mục\s+)?tài liệu tham khảo/i;
  const assignment = assignmentText(order, session);
  const opening = caseOpening(assignment);
  if (
    opening &&
    required[0]?.mandatoryElements.some((t) => /^(?:begin|start|open) .*introduction covering/i.test(t))
  ) {
    const intro =
      body[0]?.content
        .replace(/^\s*[#*]*\s*\d+\..*\n/, '')
        .split(/(?<=[.!?])\s+/)
        .slice(0, 3)
        .join(' ') || '';
    const figures =
      opening.facts.match(/\b\d+(?= (?:stores|shops|employees|workers|branches|staff)\b)/gi) || [];
    const smallNumbers = 'zero one two three four five six seven eight nine ten eleven twelve'.split(' ');
    const mentioned = new Set(intro.toLowerCase().match(/\b\d+\b/g) ?? []);
    for (const match of intro.toLowerCase().matchAll(/\b([a-z]+)(?=\s+(?:to \d+ )?(?:stores|shops|employees|workers|branches|staff)\b)/g)) {
      const value = smallNumbers.indexOf(match[1]);
      if (value >= 0) mentioned.add(String(value));
    }
    if (figures.some(n => !mentioned.has(n)))
      blockers.push('Thiếu dữ kiện quy mô tổ chức trong phần mở bài theo đề.');
  }
  // Recognise a no-date course citation only when its author and date suffix match a reference.
  const sources = new Set<string>();
  const referenceHeading = /^\s*(?:#{1,6}[ \t]+)?(?:references|bibliography|tài liệu tham khảo)[ \t]*\r?$/im;
  const referenceLists = session.outline.flatMap(section => isReferencesSectionTitle(section.title)
    ? [section.content] : section.content.split(referenceHeading).slice(1));
  for (const list of referenceLists) {
    for (const [, author, date] of list.matchAll(/^\s*([\p{L}'-]+),\s*(?:[\p{L} .-]{1,24})\((n\.d\.(?:-[a-z])?)\)/gimu)) {
      sources.add(`${author} ${date}`.toLowerCase());
    }
  }
  const hasCourseCitation = (text: string) => Array.from(text.matchAll(/(?:\(|;\s*)([\p{L}'-]+),\s*(n\.d\.(?:-[a-z])?)(?=[,;)])/giu))
    .some(([, author, date]) => sources.has(`${author} ${date}`.toLowerCase()));
  const attribution = opening && `Source: Assignment brief, ${opening.heading}`;

  if (
    /\b(?:acknowledge|cite) (?:your |all )?sources\b/i.test(assignment) &&
    !body.some(s => {
      const prose = s.content.split(referenceHeading, 1)[0];
      return analyzeInTextCitations(prose).primaryCitations.length || hasCourseCitation(prose) ||
        (attribution && prose.includes(attribution)) || prose.split(/\r?\n/).some(line=>courseLocators(session).has(line));
    })
  ) {
    blockers.push('Đề yêu cầu ghi nguồn. Chưa tìm thấy trích dẫn hoặc chú thích nguồn trong thân bài.');
  }
  const theoryRequired = /\btheor(?:y|ies)\b[^.!?\n]{0,105}\b(?:module|class|course)\b[^.!?\n]{0,65}\b(?:acknowledge|cite) (?:your |all )?sources\b/i.test(assignment);
  const entries = theoryRequired ? courseLocators(session) : new Map<string,string>();
  if (theoryRequired && !body.some(s => {
    const prose = s.content.split(referenceHeading, 1)[0];
    const parts=prose.split(/\r?\n/);
    const applied=parts.filter(p=>!p.startsWith('Concept source:')).join(' ');
    return analyzeInTextCitations(prose).primaryCitations.length || hasCourseCitation(prose) ||
      parts.some(line => entries.has(line) && courseNote(applied,new Map([[line,entries.get(line)!]]))===line);
  })) blockers.push('Thiếu nguồn cho lý thuyết môn học. Chú thích đề bài chỉ xác nhận dữ kiện tình huống.');
  const explicitRequest = assignment
    .split(/[.!?\n]/)
    .some(
      (line) =>
        needsReferences.test(line) &&
        !/\b(?:do not|don't|no need to|optional)\b|không (?:cần|phải)/i.test(line),
    );
  if (
    explicitRequest &&
    !session.outline.some((s) => isReferencesSectionTitle(s.title) && s.content.trim())
  ) {
    blockers.push(
      'Thiếu danh mục tài liệu tham khảo được yêu cầu. Cần bổ sung nguồn thật và đối chiếu với trích dẫn trong bài.',
    );
  }
  const assigned = new Set<string>();
  const sections: ManuscriptReview['sections'] = [];
  const remaining = new Set(body);
  function add(row?: WriterSession['outline'][number], spec?: (typeof required)[number]) {
    const words = row ? countWords(row.content) : 0;
    const title = spec?.title ?? row!.title;
    const hints = new Set((row?.guidanceNotes ?? '').split(/\r?\n/).map((line) => line.trim()));
    const mapped = [
      ...new Set([...(spec?.rubricCriteria ?? []), ...criteria.filter((c) => hints.has(c.trim()))]),
    ];
    mapped.forEach((c) => assigned.add(c));
    if (!row) blockers.push(`Thiếu mục bắt buộc: ${title}. Khôi phục mục này theo đề.`);
    else if (words < 20)
      blockers.push(`Mục “${title}” chỉ có ${words} từ. Kiểm tra nội dung còn thiếu.`);
    const conflict = row && budgetConflict(order.rawPrompt, row.content);
    if (conflict) blockers.push(title + ' · ' + conflict);
    if (spec && row) {
      for (const issue of argumentChecks([...(spec.mandatoryElements ?? []), ...(spec.rubricCriteria ?? [])], row.content))
        blockers.push(`${title} · ${issue.problem}`);
      const missing = missingTables(spec.mandatoryElements ?? [], row.content, assignment);
      if (missing.length)
        blockers.push(`${title} · Thiếu bảng bắt buộc hoặc bảng chưa đáp ứng đề · ${missing.join(' ')}`);
    }
    sections.push({
      title,
      words,
      missing: !row,
      target: spec?.targetWords ?? row!.targetWords,
      marks: spec?.markWeight,
      requirements: spec?.mandatoryElements ?? [],
      criteria: mapped,
    });
  }
  const allowShort = /\bshort headings?\b/i.test(assignment) && !/\b(?:exact|verbatim|unchanged) (?:titles?|headings?)\b/i.test(assignment);
  const number = (title: string) => title.match(/^\s*(?:task\s+)?(\d+)[.):\s-]/i)?.[1];
  for (const spec of required) {
    let row = body.find(
      (s) => remaining.has(s) && normalizeHeading(s.title) === normalizeHeading(spec.title),
    );
    if (!row && allowShort && number(spec.title) && spec.rubricCriteria?.length) {
      // Only use a shortened task title with its original rubric mapping and a shared topic.
      const topics = normalizeHeading(spec.title).split(' ').filter(w => w.length >= 4 && !/^(?:task|case|this|that|with|from|your|explain|analyse|evaluate|company)$/.test(w));
      const candidates = body.filter(s => {
        if (!remaining.has(s) || number(s.title) !== number(spec.title)) return false;
        const notes = new Set((s.guidanceNotes ?? '').split(/\r?\n/).map(line => line.trim()));
        return spec.rubricCriteria!.every(c => notes.has(c.trim())) && normalizeHeading(s.title).split(' ').some(w => topics.includes(w));
      });
      if (candidates.length === 1) row = candidates[0];
    }
    if (row) remaining.delete(row);
    add(row, spec);
  }
  remaining.forEach((row) => add(row));
  if (!sections.length) blockers.push('Không có thân bài để kiểm định.');
  const review: ManuscriptReview = { sections, unassigned: criteria.filter((c) => !assigned.has(c)) };
  const wordCountActual = sections.reduce((n, s) => n + s.words, 0);
  const wordCountTarget = order.targetWordCount || session.targetWordCount || 2000;
  const min = bp?.wordRange?.min ?? Math.round(wordCountTarget * 0.9);
  const max = bp?.wordRange?.max ?? Math.round(wordCountTarget * 1.1);
  const wordCountInRange = wordCountActual >= min && wordCountActual <= max;
  const policy = bp?.wordPolicy;
  const violation =
    (!policy || policy.kind === 'hard') &&
    (wordCountActual < min || (wordCountActual > max && !policy?.noOverLimitPenalty));
  const lengthMessage = `Dung lượng: ${wordCountActual} từ (mục tiêu ${min}–${max}).`;
  if (violation) blockers.push(lengthMessage);
  const advisory = !wordCountInRange && !violation ? `Khuyến nghị, không chặn. ${lengthMessage}` : '';
  return { review, blockers, advisory, wordCountActual, wordCountTarget, wordCountInRange };
}

export function deliveryStatus(mission: DispatchMission) {
  const { auditSummary: audit, exports } = mission.blackboard;
  const writing =
    mission.workOrder.playbookId === 'full_research_dag' ||
    mission.workOrder.playbookId === 'surgical_revision';
  const fact = audit?.factAudit;
  const independent=mission.blackboard.independentReview;
  const incomplete=independent?.coverageComplete===false;
  const blocked =
    incomplete || independent?.openCritical || independent?.openMajor ||
    audit?.passed === false ||
    audit?.blockers?.length ||
    fact?.passed === false ||
    fact?.status === 'unresolved' ||
    fact?.claimStatus === 'unresolved' ||
    fact?.unverifiedCitations?.length ||
    fact?.unresolvedClaimCount ||
    fact?.unresolvedQualitativeClaimCount;
  let state: 'not_applicable' | 'blocked' | 'unchecked' | 'limited' | 'technical';
  if (!audit && !writing) state = 'not_applicable';
  else if (blocked) state = 'blocked';
  else if (audit?.passed !== true) state = 'unchecked';
  else if (
    fact?.status !== 'verified' ||
    !fact.totalInTextCitations ||
    fact.verifiedCitations !== fact.totalInTextCitations
  )
    state = 'limited';
  else state = 'technical';
  const label = {
    unchecked: 'Bản nháp chưa kiểm định',
    blocked: incomplete ? 'Bản nháp cần đối chiếu đủ tiêu chí · Kiểm định CHƯA ĐẠT' : 'Bản nháp cần sửa · Kiểm định CHƯA ĐẠT',
    limited: 'Chưa đối chiếu được trích dẫn',
    technical: 'Qua kiểm tra kỹ thuật',
    not_applicable: 'Kết quả tác vụ',
  }[state];
  const available = exports.filter((e) => e.dataUrl).length;
  const files = available
    ? `${available}/${exports.length} tệp có dữ liệu tải xuống.`
    : 'Chưa có tệp tải xuống trong phiên này.';
  const message = `${label}. ${files}${state === 'technical' ? ' Cần đọc đối chiếu lập luận và bằng chứng với rubric.' : ''}`;
  return {
    state,
    label,
    message,
    files,
    draft: state === 'unchecked' || state === 'blocked' || state === 'limited',
  };
}

/** Reconcile a single budget calculation with the amount quoted elsewhere in the same answer. */
export function budgetConflict(question: string, text: string): string | undefined {
  if (!/ngân sách/i.test(question) || !/dư|còn lại/i.test(question)) return;
  const facts = new Set(
    Array.from(question.matchAll(/(?<![\d.,])(\d+(?:[.,]\d+)?)\s*triệu/gi), (m) => m[1]),
  );
  const equations = [
    ...text.matchAll(
      /(?<![\d.,])(\d+(?:[.,]\d+)?)\s*(?:triệu)?\s*[-−–]\s*(\d+(?:[.,]\d+)?)\s*(?:triệu)?\s*=\s*(\d+(?:[.,]\d+)?)\s*triệu/gi,
    ),
  ];
  if (equations.length !== 1) return;
  const [, left, right, result] = equations[0];
  if (!facts.has(left) || !facts.has(right)) return;
  const num = (value: string) => Number(value.replace(',', '.'));
  const remainder = num(left) - num(right);
  const stated = Array.from(
    text.matchAll(
      /(?:dư|còn lại)\s*(?:là|:)?\s*(\d+(?:[.,]\d+)?)\s*triệu|(?<![\d.,])(\d+(?:[.,]\d+)?)\s*triệu\s+dư/gi,
    ),
    (m) => m[1] ?? m[2],
  );
  if ([result, ...stated].some((v) => Math.abs(num(v) - remainder) > 1e-8)) {
    return `Kiểm tra tiền dư. ${left} − ${right} = ${Number(remainder.toFixed(8))} triệu. Đối chiếu mọi số tiền còn lại với phép tính và từng phương án.`;
  }
}
