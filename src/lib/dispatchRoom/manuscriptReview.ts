import { missingTables } from './requiredTables';
import type { WriterSession } from '../../components/admin/writer/types';
import type { DispatchMission, DispatchWorkOrder, ManuscriptReview } from './types';
import { isReferencesSectionTitle } from '../aiWriterClient';
import { countWords } from '../wordHumanizer';
import { normalizeHeading } from './writerContract';

/** Routing evidence only: a heading or a guidance note is not proof of academic achievement. */
export function reviewManuscript(order: DispatchWorkOrder, session: WriterSession) {
  const bp = order.blueprint;
  const criteria = bp?.rubricCriteria ?? [];
  const required = bp?.sectionsPrescribed ? (bp.exactSections ?? []).filter(s => s.targetWords > 0) : [];
  const body = session.outline.filter(s => !isReferencesSectionTitle(s.title) && !/appendix|phụ\s+lục/i.test(s.title));
  const blockers: string[] = [];
  const assigned = new Set<string>();
  const sections: ManuscriptReview['sections'] = [];
  const remaining = new Set(body);
  function add(row?: WriterSession['outline'][number], spec?: typeof required[number]) {
    const words = row ? countWords(row.content) : 0;
    const title = spec?.title ?? row!.title;
    const hints = new Set((row?.guidanceNotes ?? '').split(/\r?\n/).map(line => line.trim()));
    const mapped = [...new Set([...(spec?.rubricCriteria ?? []), ...criteria.filter(c => hints.has(c.trim()))])];
    mapped.forEach(c => assigned.add(c));
    if (!row) blockers.push(`Thiếu mục bắt buộc: ${title}. Khôi phục mục này theo đề.`);
    else if (words < 20) blockers.push(`Mục “${title}” chỉ có ${words} từ. Kiểm tra nội dung còn thiếu.`);
    if (spec && row) {
      const missing = missingTables(spec.mandatoryElements ?? [], row.content);
      if (missing.length) blockers.push(`${title} · Thiếu bảng bắt buộc hoặc bảng chưa đáp ứng đề · ${missing.join(' ')}`);
    }
    sections.push({ title, words, missing: !row, target: spec?.targetWords ?? row!.targetWords,
      marks: spec?.markWeight, requirements: spec?.mandatoryElements ?? [], criteria: mapped });
  }
  for (const spec of required) {
    const row = body.find(s => remaining.has(s) && normalizeHeading(s.title) === normalizeHeading(spec.title));
    if (row) remaining.delete(row);
    add(row, spec);
  }
  remaining.forEach(row => add(row));
  if (!sections.length) blockers.push('Không có thân bài để kiểm định.');
  const review: ManuscriptReview = { sections, unassigned: criteria.filter(c => !assigned.has(c)) };
  const wordCountActual = sections.reduce((n, s) => n + s.words, 0);
  const wordCountTarget = order.targetWordCount || session.targetWordCount || 2000;
  const min = bp?.wordRange?.min ?? Math.round(wordCountTarget * 0.9);
  const max = bp?.wordRange?.max ?? Math.round(wordCountTarget * 1.1);
  const wordCountInRange = wordCountActual >= min && wordCountActual <= max;
  const policy = bp?.wordPolicy;
  const violation = (!policy || policy.kind === 'hard') && (wordCountActual < min || (wordCountActual > max && !policy?.noOverLimitPenalty));
  const lengthMessage = `Dung lượng: ${wordCountActual} từ (mục tiêu ${min}–${max}).`;
  if (violation) blockers.push(lengthMessage);
  const advisory = !wordCountInRange && !violation ? `Khuyến nghị, không chặn. ${lengthMessage}` : '';
  return { review, blockers, advisory, wordCountActual, wordCountTarget, wordCountInRange };
}

export function deliveryStatus(mission: DispatchMission) {
  const { auditSummary: audit, exports } = mission.blackboard;
  const writing = mission.workOrder.playbookId === 'full_research_dag' || mission.workOrder.playbookId === 'surgical_revision';
  const fact = audit?.factAudit;
  const blocked = audit?.passed === false || audit?.blockers?.length || fact?.passed === false ||
    fact?.status === 'unresolved' || fact?.claimStatus === 'unresolved' || fact?.unverifiedCitations?.length ||
    fact?.unresolvedClaimCount || fact?.unresolvedQualitativeClaimCount;
  let state: 'not_applicable' | 'blocked' | 'unchecked' | 'limited' | 'technical';
  if (!audit && !writing) state = 'not_applicable';
  else if (blocked) state = 'blocked';
  else if (audit?.passed !== true) state = 'unchecked';
  else if (fact?.status !== 'verified' || !fact.totalInTextCitations || fact.verifiedCitations !== fact.totalInTextCitations) state = 'limited';
  else state = 'technical';
  const label = {
    unchecked: 'Bản nháp chưa kiểm định', blocked: 'Bản nháp cần sửa · Kiểm định CHƯA ĐẠT',
    limited: 'Chưa đối chiếu được trích dẫn', technical: 'Qua kiểm tra kỹ thuật', not_applicable: 'Kết quả tác vụ',
  }[state];
  const available = exports.filter(e => e.dataUrl).length;
  const files = available ? `${available}/${exports.length} tệp có dữ liệu tải xuống.` : 'Chưa có tệp tải xuống trong phiên này.';
  const message = `${label}. ${files}${state === 'technical' ? ' Cần đọc đối chiếu lập luận và bằng chứng với rubric.' : ''}`;
  return { state, label, message, files, draft: state === 'unchecked' || state === 'blocked' || state === 'limited' };
}
