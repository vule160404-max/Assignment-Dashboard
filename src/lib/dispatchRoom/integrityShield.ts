import type { ClarificationQuestion, DispatchBlackboard, ExportArtifactItem, IntegrityArtifactSummary, UploadedDispatchInputFile } from './types';

export function integrityInput(prompt: string, files: UploadedDispatchInputFile[], session?: DispatchBlackboard['writerSession']): string {
  const sections = session?.outline.filter(s => !/^(references|bibliography|appendix|tài liệu tham khảo|phụ lục)/i.test(s.title.trim()));
  const body = sections?.map(s => s.content.trim()).filter(Boolean).join('\n\n');
  const attached = files.map(f => f.textContent.trim()).filter(Boolean).join('\n\n');
  const pasted = prompt.trim().replace(/^(?:(?:please\s+)?(?:humanize|check ai|check turnitin|kiểm tra đạo văn)(?:\s+(?:bài này|this text|this document|the following text))?[\s:,.!-]*)+/i, '');
  // A command on its own is not the manuscript. A command line may precede pasted paragraphs.
  const lines = pasted.split(/\r?\n/);
  if (/^(?:please|hãy|vui lòng|humanize|check\s|kiểm tra|hạ ai|giảm\s)/i.test(lines[0])) lines.shift();
  for (const text of [body, attached, lines.join('\n').trim()]) {
    if (text && (text.match(/[\p{L}\p{N}]+/gu)?.length ?? 0) >= 30) return text;
  }
  return '';
}

export function similarityLabel(s: IntegrityArtifactSummary) {
  if (s.plagiarismStatus === 'error') return 'lỗi quét (chưa đo)';
  if (s.plagiarismStatus === 'not_measured' || s.plagiarismPercent === undefined) return 'chưa đo';
  return `${s.plagiarismPercent}%`;
}

export function integrityMetrics(s: IntegrityArtifactSummary) {
  return [`Chỉ báo AI cục bộ: ${s.aiBeforePct === undefined ? '' : `${s.aiBeforePct}% → `}${(s.aiAfterPct ?? s.aiPercent)}%`, `Tương đồng: ${similarityLabel(s)}`, `${s.roundsRun ?? 0} vòng sửa`, `${s.flaggedParagraphCount} đoạn cần rà soát`];
}

export function integrityReport(s: IntegrityArtifactSummary): ExportArtifactItem {
  const text = ['Báo cáo quét cục bộ', s.summaryHeadline, ...integrityMetrics(s), 'Chỉ báo tự động cần được đối chiếu với bản gốc khi biên tập.', ...(s.reviewParagraphs ?? s.hixEligibleParagraphs ?? []).map((p,i) => `Đoạn cần rà soát ${i+1}\n${p}`)].join('\n\n');
  return {id: 'integrity-report', label: 'Báo cáo quét cục bộ', fileName: 'bao-cao-quet.txt', mimeType: 'text/plain', createdBy: 'integrity_humanizer', sizeBytes: new TextEncoder().encode(text).length, dataUrl: `data:text/plain;charset=utf-8,${encodeURIComponent(text)}`};
}

export const integrityTextQuestion: ClarificationQuestion = {
  id: 'q_integrity_text', field: 'integrityText', question: 'Hãy bổ sung văn bản cần rà soát.',
  reason: 'Dán ít nhất 30 từ nội dung gốc vào ô dưới đây.', options: [], allowCustomText: true,
};
