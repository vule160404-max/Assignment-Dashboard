import { separateInstructions } from './briefInterpretation';
import type { ClarificationQuestion, DispatchMission, UploadedDispatchInputFile } from './types';

type Answers = Partial<Record<ClarificationQuestion['field'], string>>;
const briefHeading = /\b(?:assignment|assessment)\s+(?:part\s*\d+\s+)?brief\b|\bassignment\s+title\b|đề\s+bài\s+(?:phần|số)/i;
const requiresCase = /\b(?:selected|chosen)\s+(?:company|organisation|organization|business)\b|\b(?:select|choose|pick)\s+(?:one|an?|your)\s+(?:[\w-]+\s+){0,3}(?:company|organisation|organization|business)\b|(?:chọn|lựa chọn)\s+(?:một\s+)?(?:công ty|doanh nghiệp|tổ chức)/i;
const reuseOption = /same company as (?:in )?(?:assignment|part)\s*1|company you selected in assignment\s*1/i;
const btec = /\bBTEC\b|\bLO\s*\d+\b[\s\S]*\b(?:merit|distinction)\b/i;

function isBrief(file: UploadedDispatchInputFile) {
  if (/\.csv$/i.test(file.name)) return false;
  const heading = file.textContent.slice(0, 1500);
  return briefHeading.test(heading) || /(?:brief|assignment|part[ _-]*\d+)/i.test(file.name) ||
    (/\b(?:words?|word limit|word count)\b|\d+\s*từ/i.test(heading) && /\b(?:LO\d+|report|essay|submission|assignment)\b|báo cáo|tiểu luận/i.test(heading));
}

function validCase(value?: string) {
  const text = value?.trim();
  return text && /^[^\n\r]{2,120}$/.test(text) && /\p{L}/u.test(text) && !/^(?:yes|no|ok|none|n\/a|tbd|same|different|chưa rõ|tùy chọn|tự chọn|selected company)$/i.test(text) ? text : undefined;
}

function hasCriterionBands(text: string) {
  // Validate only criteria the downstream parser actually recognizes.
  const bands = new Set(separateInstructions(text).rubricCriteria
    .filter(line => /^[PMD]\d+:/i.test(line) && (line.match(/\p{L}{2,}/gu) || []).length >= 2)
    .map(line => line[0].toUpperCase()));
  return bands.size === 3;
}

export function inspectIntake(prompt: string, files: UploadedDispatchInputFile[]) {
  const briefs = files.filter(isBrief);
  const questions: ClarificationQuestion[] = [];
  const ambiguous = briefs.length > 1;
  if (ambiguous) {
    questions.push({
      id: 'q_deliverable', field: 'deliverableId',
      question: 'Bạn muốn xử lý đề nào trong nhiệm vụ này?',
      reason: 'Mỗi nhiệm vụ chỉ lập kế hoạch cho một đề. Hãy tạo nhiệm vụ riêng và tải lại từng đề còn lại để không trộn tiêu chí và số từ.',
      options: briefs.map(f => ({ value: f.id, label: `${f.name} · ${f.textContent.match(briefHeading)?.[0] || 'Đề bài'}` })),
    });
    return { questions, ambiguous, briefs };
  }
  // Review each image-bearing file independently; never apply one transcript to several files.
  const pending = files.find(f => f.requiresImageReview && !f.rubricConfirmed);
  if (pending) {
    const needsBands = btec.test(pending.textContent) && !hasCriterionBands(pending.textContent);
    const needsText = needsBands || !pending.textContent.trim() ||
      (/assessment criteria|rubric|tiêu chí chấm/i.test(pending.textContent) && !hasCriterionBands(pending.textContent));
    questions.push({
      id: `q_rubric_text_${pending.id}`, field: 'rubricText', allowCustomText: true, options: [],
      question: `Đối chiếu ảnh trong ${pending.name} và dán nội dung cần bổ sung.`,
      reason: 'Chưa đọc chữ trong ảnh. ' + (needsBands
        ? 'Dán đầy đủ mã và mô tả của cả ba nhóm Pass, Merit, Distinction. Mỗi tiêu chí một dòng, ví dụ: P1 …, M1 …, D1 …'
        : needsText ? 'Mở tệp gốc và dán đầy đủ tiêu chí cùng mô tả, mỗi tiêu chí một dòng.' : 'Nếu ảnh chỉ để minh họa và không bổ sung yêu cầu, có thể để trống.'),
    }, {
      id: 'q_rubric_confirm', field: 'rubricConfirmed',
      question: 'Bạn đã đối chiếu tất cả ảnh với tệp gốc?',
      reason: 'Xác nhận sau khi kiểm tra từng cột để không bỏ sót tiêu chí.',
      options: [{ value: 'confirmed', label: 'Đã đối chiếu, nội dung đã đủ' }],
    });
  }
  const source = briefs[0] || files.find(f => requiresCase.test(f.textContent)) || files.find(f => !/\.csv$/i.test(f.name));
  const context = `${prompt}\n${source?.textContent || ''}`;
  const selectedCaseEntity = validCase(source?.selectedCaseEntity) || validCase(prompt.match(/(?:company|organisation|organization|công ty|doanh nghiệp)\s*[:=]\s*([^\n;,]+)/i)?.[1]);
  if (requiresCase.test(context) && !selectedCaseEntity) {
    questions.push({ id: 'q_case', field: 'selectedCaseEntity', allowCustomText: true, options: [],
      question: 'Bạn chọn doanh nghiệp nào để phân tích?', reason: 'Nhập tên cụ thể của doanh nghiệp hoặc tổ chức theo đề bài.' });
  }
  const caseReuse = source?.caseReuse || (/Same company as in Assignment 1\. Omit/i.test(prompt) ? 'same' as const : /Different company\. Include/i.test(prompt) ? 'different' as const : undefined);
  if (reuseOption.test(context) && !caseReuse) {
    questions.push({ id: 'q_reuse', field: 'caseReuse', question: 'Có dùng lại doanh nghiệp của Phần 1 không?',
      reason: 'Nếu dùng lại, Phần 2 sẽ không lặp phần giới thiệu nhưng vẫn giải thích lý do cần thay đổi.',
      options: [{ value: 'same', label: 'Dùng lại' }, { value: 'different', label: 'Doanh nghiệp khác' }] });
  }
  return { questions, ambiguous, briefs, pending, source, selectedCaseEntity, caseReuse };
}

/** Rebuild from confirmed text, never from a previous model's interpretation. */
export function clarifyIntake(mission: DispatchMission, answers: Answers) {
  const { workOrder: order, blackboard: { uploadedFiles: files } } = mission;
  const info = inspectIntake(order.rawPrompt, files);
  if (info.ambiguous) {
    const chosen = info.briefs.find(f => f.id === answers.deliverableId);
    if (!chosen) return;
    return { prompt: order.rawPrompt, uploadedFiles: files.filter(f => f === chosen || !info.briefs.includes(f)) };
  }
  let prompt = order.rawPrompt;
  const entity = info.questions.some(q => q.field === 'selectedCaseEntity') ? validCase(answers.selectedCaseEntity) : undefined;
  const reuse = info.questions.some(q => q.field === 'caseReuse') && (answers.caseReuse === 'same' || answers.caseReuse === 'different') ? answers.caseReuse : undefined;
  if (entity) prompt += `\nCompany: ${entity}`;
  if (reuse) prompt += reuse === 'same' ? '\nSame company as in Assignment 1. Omit the repeated introduction; retain the rationale for change.' : '\nDifferent company. Include the introduction and rationale for change.';
  const transcript = answers.rubricText?.trim() || '';
  const pending = info.pending;
  const confirmed = pending && answers.rubricConfirmed === 'confirmed' && (
    btec.test(pending.textContent) ? hasCriterionBands(`${pending.textContent}\n${transcript}`) :
    !pending.textContent.trim() || /assessment criteria|rubric|tiêu chí chấm/i.test(pending.textContent) ? (transcript.match(/\p{L}{2,}/gu) || []).length >= 4 : true
  );
  if (!entity && !reuse && !confirmed) return;
  const uploadedFiles = files.map(f => {
    const next = { ...f };
    if (f === info.source) {
      if (entity || info.selectedCaseEntity) next.selectedCaseEntity = entity || info.selectedCaseEntity;
      if (reuse) next.caseReuse = reuse;
    }
    if (f === pending && confirmed) {
      next.rubricConfirmed = true;
      if (transcript) {
        next.textContent += `\n\nAssessment criteria (manually confirmed):\n${transcript}`;
        next.wordCount = next.textContent.trim().split(/\s+/).length;
      }
    }
    return next;
  });
  return { prompt, uploadedFiles };
}
