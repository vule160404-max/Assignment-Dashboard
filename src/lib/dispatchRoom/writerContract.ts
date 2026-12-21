import type { WriterOutlineSection, WriterSession } from '../../components/admin/writer/types';
import type { SecondBrainIndexSnapshot } from '../secondBrain/types';
import type { BlueprintSectionSpec, DispatchWorkOrder, MissionBlueprint } from './types';
import { mapRubric, separateInstructions } from './briefInterpretation';

const normalize = (text: string) => text.toLowerCase().normalize('NFC')
  .replace(/^\s*(?:(?:chapter|section|chương|q|question|task|phần|mục|câu)\s*)?\(?\d+[.):\-–]*\s+/i, '')
  .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
export { normalize as normalizeHeading };
const extras = /^(?:references|bibliography|appendix|tài liệu tham khảo|phụ lục)(?:\s|:|$)/i;
const specialistTerms = /\b(?:spss|ols|regression|cronbach|hypothes(?:is|es)|likert|survey|questionnaire|pearson|anova|beta|pestel|swot|kotter|adkar|kpi|demographics?|quantitative|econometric|empirical results|sample size)\b|hồi quy|khảo sát|giả thuyết|định lượng|bảng hỏi|cỡ mẫu/gi;

function grounded(text: string, evidence: string) {
  const terms = text.match(specialistTerms) ?? [];
  return terms.every(term => evidence.toLowerCase().includes(term.toLowerCase()));
}

/** The original assignment travels with the session, but pasted section-level criteria
 * belong in the corresponding section, not in every model call. */
export function scopedInstructions(order: DispatchWorkOrder) {
  const bp = order.blueprint;
  if (!bp) return { prompt: order.rawPrompt.trim(), specialRules: [] };
  const local = bp.exactSections.flatMap(s => s.mandatoryElements);
  const assigned = new Set((bp.rubricCriteria ?? []).map(c => c.split(/[:\s]/)[0]));
  const globalLine = (line: string) => {
    const clean = line.trim().replace(/^[-•●▪*]\s*/, '');
    return !local.includes(clean) && !(clean.match(/\b(?:LO|[PMD])\d+\b/gi) ?? []).some(code => assigned.has(code.toUpperCase()));
  };
  return {
    prompt: order.rawPrompt.split(/\r?\n/).filter(globalLine).join('\n').trim(),
    specialRules: bp.briefConstraints.specialRules.filter(globalLine),
  };
}

export function scopedKnowledge(order: DispatchWorkOrder, vault: SecondBrainIndexSnapshot | null) {
  const bp = order.blueprint;
  if (!bp || !vault) return vault;
  const context = [bp.narrowedTopic, bp.methodology, ...(bp.requiredFrameworks ?? []),
    ...bp.exactSections.flatMap(s => [s.title, ...s.mandatoryElements])].join('\n');
  const evidence = separateInstructions(context).positive;
  const tokens = new Set(normalize(evidence).split(' ').filter(t => t.length >= 4 && !/^(?:essay|report|research|write|introduction|analysis|discussion|conclusion|references|academic|study)$/.test(t)));
  const notes = vault.notes.flatMap(note => {
    if (note.category === 'moc' || (note.category === 'exemplar' && bp.briefConstraints.forbidUnsolicitedTemplates)) return [];
    const topic = normalize([note.title, ...note.subjects, ...note.keywords].join(' '));
    if (!topic.split(' ').some(word => tokens.has(word))) return [];
    const chunks = note.chunks.filter(c => grounded(`${note.title} ${c.heading} ${c.content}`, evidence));
    return chunks.length ? [{ ...note, chunks }] : [];
  });
  return { ...vault, notes, noteCount: notes.length, chunkCount: notes.reduce((n, note) => n + note.chunks.length, 0) };
}

function sectionGuidance(section: WriterOutlineSection, spec: BlueprintSectionSpec | undefined, bp: MissionBlueprint) {
  const mandatory = spec?.mandatoryElements ?? [];
  const rubric = spec?.rubricCriteria ?? [];
  const scope = [bp.narrowedTopic, spec?.title ?? section.title, ...mandatory, ...rubric].join('\n');
  const evidence = separateInstructions(scope).positive;
  const tokens = new Set(normalize(scope).split(' ').filter(t => t.length > 3));
  const suggestions = (section.guidanceNotes || '').split(/\n|;|(?<=[.!?])\s+/).filter(line => {
    if (!grounded(line, evidence) || /\d|\[FIGURE:|\b(?:must|mandatory|required)\b|bắt buộc/i.test(line)) return false;
    const overlap = new Set(normalize(line).split(' ').filter(t => tokens.has(t)));
    return overlap.size >= 2;
  });
  return [
    ...mandatory,
    ...rubric,
    ...(suggestions.length ? [`Optional argument plan: ${suggestions.join(' ')}`] : []),
    ...(section.targetWords > 0 ? [bp.writingLanguage === 'Vietnamese'
      ? 'Làm rõ luận điểm của mục này, bằng chứng liên quan và giới hạn suy luận. Đối chiếu cách giải thích khác nếu có căn cứ.'
      : 'Explain the claim at stake, its supporting evidence and limits. Weigh competing interpretations where the evidence permits.'] : []),
  ].join('\n');
}

/** Generated IDs are retained for the writer transport, but cannot override a prescribed heading. */
export function reconcileOutline(rows: WriterOutlineSection[], bp?: MissionBlueprint): WriterOutlineSection[] {
  const fail = (reason: string): never => { throw new Error(`Dàn ý không hợp lệ: ${reason}`); };
  if (!Array.isArray(rows) || !rows.length) fail('không có mục');
  const ids = new Set<string>();
  const titles = new Set<string>();
  const generated = rows.map((s, i): WriterOutlineSection => {
    if (typeof s?.id !== 'string' || typeof s.title !== 'string' || !s.id.trim() || !s.title.trim() || ids.has(s.id.trim())) fail('thiếu hoặc trùng mã mục');
    ids.add(s.id.trim());
    const title = normalize(s.title);
    if (!title || titles.has(title)) fail(`tên mục bị trùng: ${s.title}`);
    titles.add(title);
    return { ...s, id: s.id.trim(), order: i + 1, status: 'idle', content: '' };
  });
  if (!generated.some(s => !extras.test(normalize(s.title)))) fail('thiếu nội dung chính');
  if (!bp) return generated;
  const prescribed = bp.sectionsPrescribed !== false && bp.exactSections.some(s => s.targetWords > 0);
  const plan: WriterOutlineSection[] = [];
  if (!prescribed) {
    const evidence = [bp.narrowedTopic, bp.methodology, ...(bp.requiredFrameworks ?? [])].join(' ');
    const body = generated.filter(s => !extras.test(normalize(s.title)));
    if (body.some(s => !grounded(s.title, evidence))) fail('phương pháp không có trong đề');
    const total = body.reduce((sum, s) => sum + (Number.isFinite(s.targetWords) && s.targetWords > 0 ? s.targetWords : 1), 0);
    let assigned = 0;
    let cumulative = 0;
    for (const row of body) {
      cumulative += Number.isFinite(row.targetWords) && row.targetWords > 0 ? row.targetWords : 1;
      const through = Math.round(bp.targetWordCount * cumulative / total);
      row.targetWords = through - assigned;
      assigned = through;
      plan.push({ ...row, guidanceNotes: sectionGuidance(row, undefined, bp) });
    }
  }
  const remaining = new Set(generated.filter(s => prescribed || extras.test(normalize(s.title))));
  for (const spec of bp.exactSections) {
    if (!prescribed && spec.targetWords > 0) continue;
    const idMatch = generated.find(s => s.id === spec.id);
    const match = generated.find(s => normalize(s.title) === normalize(spec.title));
    if (idMatch && idMatch !== match) fail(`mã mục không khớp: ${spec.title}`);
    if (!match && spec.targetWords > 0) fail(`thiếu mục: ${spec.title}`);
    if (match) remaining.delete(match);
    const section: WriterOutlineSection = {
      id: match?.id ?? spec.id, title: spec.title, targetWords: spec.targetWords, headingLevel: spec.headingLevel,
      guidanceNotes: match?.guidanceNotes ?? '', order: plan.length + 1, status: 'idle', content: '',
    };
    plan.push({ ...section, guidanceNotes: sectionGuidance(section, spec, bp) });
  }
  if (remaining.size || new Set(plan.map(s => s.id)).size !== plan.length) fail('mục thừa hoặc mã mục trùng');
  // Free headings have no stable section map until the model proposes them.
  // Use rubric codes as routing hints, but only emit the original criterion text.
  const missing = (bp.rubricCriteria ?? []).filter(c => !prescribed || !bp.exactSections.some(s => s.rubricCriteria?.includes(c)));
  if (missing.length) {
    const body = plan.filter(s => s.targetWords > 0);
    const candidates: BlueprintSectionSpec[] = body.map(s => ({
      id: s.id, title: s.title, headingLevel: s.headingLevel, targetWords: s.targetWords,
      mandatoryElements: [generated.find(row => row.id === s.id)?.guidanceNotes ?? ''],
    }));
    if (candidates.length === 1) candidates[0].rubricCriteria = missing;
    else mapRubric(candidates, missing);
    const unresolved = missing.filter(c => !candidates.some(s => s.rubricCriteria?.includes(c)));
    if (unresolved.length) fail(`assign these criteria to sections using the original codes in guidanceNotes: ${unresolved.join('; ')}`);
    candidates.forEach((s, i) => {
      if (s.rubricCriteria?.length) body[i].guidanceNotes += `\n${s.rubricCriteria.join('\n')}`;
    });
  }
  return plan.map((s, i) => ({ ...s, order: i + 1 }));
}

export async function generateCheckedOutline(
  session: WriterSession,
  bp: MissionBlueprint | undefined,
  generate: (session: WriterSession) => Promise<WriterOutlineSection[]>
) {
  try {
    return reconcileOutline(await generate(session), bp);
  } catch (error) {
    if (!(error instanceof Error) || !/^Dàn ý/i.test(error.message)) throw error;
    const correction = error.message;
    const retry = await generate({ ...session, instructions: `${session.instructions}\n${correction}. Return the complete outline with unique IDs and the original required headings.` });
    return reconcileOutline(retry, bp);
  }
}
