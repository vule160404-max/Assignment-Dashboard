import { missingTables } from './requiredTables';
import type { WriterSession } from '../../components/admin/writer/types';
import type { DispatchMission, DispatchWorkOrder, ManuscriptReview } from './types';
import { analyzeInTextCitations, isReferencesSectionTitle } from '../aiWriterClient';
import { countWords } from '../wordHumanizer';
import { normalizeHeading } from './writerContract';

/** Include brief attachments only. Never treat an answer draft as assignment evidence. */
export function assignmentText(order: DispatchWorkOrder, session: WriterSession) {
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
  for (const paragraph of text.split(/\r?\n/)) {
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
    const contrast = paragraph.match(
      /\boverreliance on ([a-z-]+(?: [a-z-]+)?)\. [^.]*?\buse (?:formal )?([a-z-]+(?: [a-z-]+)?) more than \1\b/i,
    );
    if (contrast && contrast[1].toLowerCase() !== contrast[2].toLowerCase()) {
      checks.push({
        paragraph,
        problem: `Lập luận có thể mâu thuẫn giữa ${contrast[1]} và ${contrast[2]}.`,
        instruction:
          'Explain a specific process or decision-making problem that follows from the case facts. Resolve the contradictory comparison and explain its consequences.',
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
    if (figures.some((n) => !intro.match(/\b\d+\b/g)?.includes(n)))
      blockers.push('Thiếu dữ kiện quy mô tổ chức trong phần mở bài theo đề.');
  }
  const attribution = opening && `Source: Assignment brief, ${opening.heading}`;

  if (
    /\b(?:acknowledge|cite) (?:your |all )?sources\b/i.test(assignment) &&
    !body.some(
      (s) =>
        analyzeInTextCitations(s.content).primaryCitations.length ||
        (attribution && s.content.includes(attribution)),
    )
  ) {
    blockers.push('Đề yêu cầu ghi nguồn. Chưa tìm thấy trích dẫn hoặc chú thích nguồn trong thân bài.');
  }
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
      for (const issue of argumentChecks(spec.mandatoryElements ?? [], row.content))
        blockers.push(`${title} · ${issue.problem}`);
      const missing = missingTables(spec.mandatoryElements ?? [], row.content);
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
  for (const spec of required) {
    const row = body.find(
      (s) => remaining.has(s) && normalizeHeading(s.title) === normalizeHeading(spec.title),
    );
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
  const blocked =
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
    blocked: 'Bản nháp cần sửa · Kiểm định CHƯA ĐẠT',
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
