import { deliveryStatus } from '../../../lib/dispatchRoom/manuscriptReview';
import { formatCriterionOrigin } from '../../../lib/dispatchRoom/briefInterpretation';
import { auditEvidence, supplementReferenceRecords } from '../../../lib/dispatchRoom/evidenceAudit';
import { verifySecondaryReproducibility } from '../../../lib/dispatchRoom/secondaryDataLab';
import { IndependentReviewPanel } from './IndependentReviewPanel';
import { useState } from 'react';
import type { BriefImage } from '../../../lib/dispatchRoom/briefDocument';
import {
  AlertTriangle,
  BarChart3,
  BookOpen,
  CheckCircle2,
  Download,
  FileText,
  Play,
  Sparkles,
  Users,
} from 'lucide-react';
import {
  OFFICE_ROSTER,
  type ClaimEvidenceLevel,
  type UploadedDispatchInputFile,
  type ClarificationQuestion,
  type DispatchMission,
} from '../../../lib/dispatchRoom/types';

const claimLedgerStatusLabel: Record<string, string> = {
  supported: 'Có bằng chứng',
  inference: 'Ghi rõ là suy luận',
  conflict_acknowledged: 'Đã nêu khác biệt nguồn',
  unresolved: 'Chưa đủ bằng chứng',
};

const evidenceLevelLabel: Record<ClaimEvidenceLevel, string> = {
  supporting_excerpt: 'đoạn hỗ trợ',
  full_text: 'toàn văn',
  abstract: 'tóm tắt',
  metadata: 'chỉ metadata/DOI',
  conflicting_sources: 'nguồn mâu thuẫn',
  inference: 'suy luận của tác giả',
  assignment: 'dữ kiện trong đề',
  calculation: 'phép tính từ đề',
  local_data: 'bảng dữ liệu cục bộ',
  none: 'không có nguồn',
};

function formatBytes(bytes: number): string {
  if (!bytes || bytes < 1024) return `${bytes || 0} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function RubricOrigins({ mission }: { mission: DispatchMission }) {
  const blueprint = mission.workOrder.blueprint;
  if (!blueprint) return null;
  const rubricCriteria = blueprint.rubricCriteria ?? [];
  const rubricLocations = blueprint.rubricLocations ?? [];

  // A marked exam question is source evidence, not a separate grading rubric.
  if (!rubricCriteria.length) {
    const questions = mission.blackboard.uploadedFiles.flatMap(file => {
      if (!/\.pdf$/i.test(file.name)) return [];
      const lines = (file.textContent ?? '').split(/\r?\n/);
      return lines.flatMap((line, index) => {
        const headings = line.match(/\bQ(?:uestion)?\s*\d+[.):–-]\s*[^\n]{1,220}?\(\s*\d+(?:\.\d+)?\s*(?:marks?|pts?|điểm)\s*\)/gi) ?? [];
        return headings.map(criterion => ({ criterion, fileName: file.name, line: index + 1 }));
      });
    });
    if (questions.length) {
      return (
        <details className="rounded-xl bg-white border border-blue-200/80 p-3 text-[11px]">
          <summary className="cursor-pointer font-bold text-[#0B2559]">Câu tính điểm &amp; vị trí gốc ({questions.length})</summary>
          <ul className="mt-2 space-y-2">
            {questions.map((item, index) => (
              <li key={index}>
                <div className="font-semibold">{item.criterion}</div>
                <div>Vị trí gốc: {formatCriterionOrigin(item)}</div>
              </li>
            ))}
          </ul>
        </details>
      );
    }
  }
  return (
    <details className="rounded-xl bg-white border border-blue-200/80 p-3 text-[11px]">
      <summary className="cursor-pointer font-bold text-[#0B2559]">
        Tiêu chí rubric &amp; vị trí gốc ({rubricCriteria.length})
      </summary>
      {rubricCriteria.length === 0 ? (
        <p className="mt-1.5 text-slate-600">Chưa có tiêu chí rubric để đối chiếu.</p>
      ) : (
        <ul className="mt-2 space-y-1.5">
          {rubricCriteria.map((criterion) => {
            const location = rubricLocations.find(item => item.criterion === criterion);
            const mapped = blueprint.exactSections
              .filter(section => section.rubricCriteria?.includes(criterion))
              .map(section => section.title);
            return (
              <li key={criterion} className="border-t border-blue-100 pt-1.5">
                <div className="font-semibold text-slate-800">{criterion}</div>
                <div className="text-zinc-600">Vị trí gốc: {formatCriterionOrigin(location)}</div>
                <div className="text-zinc-600">Mục: {mapped.length ? mapped.join('; ') : 'Chưa gán vào mục'}</div>
              </li>
            );
          })}
        </ul>
      )}
      {rubricLocations.some(item => item.confirmedByUser) && (
        <p className="mt-2 text-amber-800">
          Tiêu chí ghi “người dùng xác nhận” lấy từ nội dung bạn dán sau khi đối chiếu ảnh, không phải chữ đọc tự động từ ảnh.
        </p>
      )}
    </details>
  );
}

export function ClarificationGateCard({
  mission,
  onSubmitAnswers,
  images,
}: {
  images?: BriefImage[];
  mission: DispatchMission;
  onSubmitAnswers: (
    answers: Partial<Record<ClarificationQuestion['field'], string>>, csv?: UploadedDispatchInputFile
  ) => void;
}) {
  const [csv, setCsv] = useState<UploadedDispatchInputFile>();
  const [fileError, setFileError] = useState('');
  const [reading, setReading] = useState(false);
  const [selected, setSelected] = useState<
    Partial<Record<ClarificationQuestion['field'], string>>
  >(() => {
    const init: Partial<Record<ClarificationQuestion['field'], string>> = {};
    for (const q of mission.readiness.questions) {
      if (['deliverableId', 'rubricConfirmed', 'caseReuse', 'knowledgeScope'].includes(q.field)) continue;
      const rec = q.options.find((o) => o.recommended) || q.options[0];
      if (rec) init[q.field] = rec.value;
    }
    return init;
  });

  if (mission.readiness.questions.length === 0) return null;
  const incomplete = mission.readiness.questions.some(q => q.field === 'dataset' ? !csv || reading : q.field !== 'rubricText' && !selected[q.field]?.trim());

  return (
    <div className="mt-2.5 rounded-2xl border border-amber-200 bg-amber-50/70 p-4 space-y-3.5">
      <div className="flex items-start gap-2.5">
        <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
        <div className="space-y-0.5">
          <div className="text-xs font-bold text-amber-950">
            Thông tin cần xác nhận
          </div>
          <p className="text-[11px] text-amber-900/80">
            {mission.readiness.knowledgeCoverage.summary}
          </p>
        </div>
      </div>

      <div className="space-y-3">
        {mission.workOrder.blueprint && <RubricOrigins mission={mission} />}
        {mission.readiness.questions.map((q) => (
          <div
            key={q.id}
            className="rounded-xl bg-white border border-amber-200/80 p-3 space-y-2 break-words"
          >
            <div className="text-xs font-bold text-slate-900">{q.question}</div>
            <p className="text-[11px] text-zinc-500">{q.reason}</p>
            <div className="flex flex-wrap gap-1.5">
              {q.options.map((opt) => {
                const active = selected[q.field] === opt.value;
                return (
                  <button
                    key={opt.value}
                    aria-pressed={active}
                    type="button"
                    onClick={() =>
                      setSelected((prev) => ({ ...prev, [q.field]: opt.value }))
                    }
                    className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold text-left border transition-colors ${
                      active
                        ? 'bg-[#0B2559] text-white border-[#0B2559]'
                        : 'bg-slate-50 text-slate-700 border-zinc-200 hover:border-[#12489B]'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
            {q.field === 'dataset' && <>
              <input type="file" accept=".csv,text/csv" aria-label="Bổ sung CSV cho nhiệm vụ này" disabled={reading}
                className="block w-full text-xs file:mr-2 file:rounded-lg file:border-0 file:bg-blue-50 file:px-3 file:py-2 file:text-blue-900"
                onChange={async e => {
                  const file = e.currentTarget.files?.[0];
                  setCsv(undefined); setFileError('');
                  if (!file) return;
                  if (file.size > 512 * 1024) { setFileError('CSV vượt giới hạn 512 KiB.'); return; }
                  setReading(true);
                  try {
                    const textContent = await file.text();
                    setCsv({ id: crypto.randomUUID(), name: file.name, mimeType: 'text/csv', textContent,
                      wordCount: textContent.trim().split(/\s+/).length });
                  } catch { setFileError('Không đọc được CSV. Hãy chọn lại tệp.'); }
                  finally { setReading(false); }
                }} />
              {fileError && <p role="alert">{fileError}</p>}
            </>}
            {q.field === 'rubricText' && (
              <>
                {images?.map((image, i) => image.previewDataUrl ? (
                  <details key={image.id}>
                    <summary className="cursor-pointer text-xs text-[#12489B]">Xem ảnh {i + 1}{image.page ? ` (trang ${image.page})` : ''} trong đề</summary>
                    <div className="max-h-80 overflow-auto" tabIndex={0}>
                      <img className="max-w-none" src={image.previewDataUrl} alt={`Ảnh ${i + 1}${image.page ? ` trang ${image.page}` : ''} cần đối chiếu với tệp gốc`} />
                    </div>
                  </details>
                ) : <p key={image.id}>Mở tệp gốc để kiểm tra ảnh {i + 1}{image.page ? ` (trang ${image.page})` : ''}.</p>)}
                {!images?.length && <p>Không có bản xem trước. Hãy mở tệp gốc để kiểm tra.</p>}
                <textarea
                  aria-label={q.question}
                  rows={6}
                  value={selected.rubricText || ''}
                  onChange={e => setSelected({ ...selected, rubricText: e.target.value, rubricConfirmed: '' })}
                  placeholder="Mỗi dòng gồm mã và mô tả tiêu chí"
                  className="w-full px-2.5 py-2 rounded-lg border border-zinc-300 text-sm focus:border-[#12489B]"
                />
              </>
            )}
            {q.field === 'integrityText' && <textarea rows={5} aria-label={q.question} value={selected.integrityText || ''}
              onChange={e => setSelected({...selected, integrityText: e.target.value})} className="w-full rounded-lg border p-2" />}
            {q.allowCustomText && q.field !== 'integrityText' && q.field !== 'rubricText' && (
              <input
                aria-label={q.question}
                type="text"
                value={selected[q.field] || ''}
                onChange={(e) =>
                  setSelected((prev) => ({ ...prev, [q.field]: e.target.value }))
                }
                placeholder={q.field === 'researchTopic' ? 'Nhập đề tài cụ thể và biến kết quả' : q.field === 'selectedCaseEntity' ? 'Tên doanh nghiệp hoặc tổ chức' : 'Hoặc nhập con số / giá trị tùy chỉnh...'}
                className="w-full px-2.5 py-1.5 rounded-lg border border-zinc-200 text-xs focus:outline-none focus:border-[#12489B]"
              />
            )}
          </div>
        ))}
      </div>

      <button
        type="button"
        disabled={incomplete}
        onClick={() => onSubmitAnswers(selected, csv)}
        className="disabled:opacity-60 disabled:cursor-not-allowed btn-press inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#0B2559] hover:bg-[#12489B] text-white text-xs font-bold"
      >
        <CheckCircle2 className="w-3.5 h-3.5" />
        <span>Xác nhận và phân tích lại</span>
      </button>
    </div>
  );
}

export function WorkOrderApprovalCard({
  mission,
  running,
  onTogglePauseAfterOutline,
  onApproveAndRun,
}: {
  mission: DispatchMission;
  running: boolean;
  onTogglePauseAfterOutline: (val: boolean) => void;
  onApproveAndRun: () => void;
}) {
  const { workOrder, readiness } = mission;
  const isExpress = workOrder.assignedRoster.length <= 2;
  const blueprint = workOrder.blueprint;
  return (
    <div className="mt-2.5 rounded-2xl border border-blue-200/90 bg-blue-50/50 p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex items-center gap-1.5 text-xs font-bold text-[#0B2559]">
          <Users className="w-4 h-4 text-[#12489B]" />
          <span>
            Phiếu Điều Phối ·{' '}
            {isExpress ? 'Chế độ Tinh gọn (1 Chuyên viên)' : `Đội hình Đa luồng (${workOrder.assignedRoster.length} nhân sự)`}
          </span>
        </div>
        <span className="px-2 py-0.5 rounded-full bg-white border border-blue-200 text-[10.5px] font-bold text-[#12489B]">
          {workOrder.playbookId}
        </span>
      </div>

      {workOrder.blueprint && (
        <div className="rounded-xl bg-white border border-blue-200/80 p-3 space-y-1.5 text-[11px]">
          <div className="font-bold text-[#0B2559]">
            Đề tài đã chuẩn hóa: {workOrder.blueprint.academicTitle}
          </div>
          {workOrder.blueprint.chosenTopicArea && (
            <div className="text-slate-700">
              <strong>Chủ đề chọn lọc:</strong> {workOrder.blueprint.chosenTopicArea}
            </div>
          )}
          <div className="text-slate-600">
            <strong>Câu hỏi nghiên cứu:</strong> {workOrder.blueprint.researchQuestion}
          </div>
          <div className="flex flex-wrap gap-1 pt-0.5">
            {workOrder.blueprint.briefConstraints.forbidStatisticalTableScreenshots && (
              <span className="px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 font-bold text-[10px]">
                ✓ Tự kẻ bảng Markdown APA (Không dán ảnh bảng SPSS)
              </span>
            )}
            {workOrder.blueprint.briefConstraints.requireQuestionnaireAppendix && (
              <span className="px-2 py-0.5 rounded-full bg-purple-50 border border-purple-200 text-purple-800 font-bold text-[10px]">
                ✓ Tự gắn Phụ lục A: Bảng hỏi khảo sát
              </span>
            )}
            {workOrder.blueprint.briefConstraints.requiredVisualizationsCount > 0 && (
              <span className="px-2 py-0.5 rounded-full bg-sky-50 border border-sky-200 text-sky-800 font-bold text-[10px]">
                ✓ Vẽ ≥ {workOrder.blueprint.briefConstraints.requiredVisualizationsCount} biểu đồ PNG trực quan
              </span>
            )}
            <span className="px-2 py-0.5 rounded-full bg-amber-50 border border-amber-200 text-amber-800 font-bold text-[10px]">
              ✓ Chặn 100% bảng trống "To calculate"
            </span>
          </div>
        </div>
      )}

      {blueprint && (
        <RubricOrigins mission={mission} />
      )}

      <div className="flex flex-wrap gap-1.5">
        {workOrder.assignedRoster.map((role) => (
          <span
            key={role}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white border border-zinc-200 text-[11px] font-semibold text-slate-800"
          >
            <span
              className="w-2 h-2 rounded-full"
              style={{ backgroundColor: OFFICE_ROSTER[role].primaryColor }}
            />
            {OFFICE_ROSTER[role].shortTitle}
          </span>
        ))}
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
        <div className="rounded-lg bg-white border border-zinc-200/80 px-2.5 py-1.5">
          <div className="text-zinc-500">Ngôn ngữ</div>
          <div className="font-bold text-slate-900">
            {workOrder.writingLanguage || 'Tự động'}
          </div>
        </div>
        <div className="rounded-lg bg-white border border-zinc-200/80 px-2.5 py-1.5">
          <div className="text-zinc-500">Số từ / Slide</div>
          <div className="font-bold text-slate-900">
            {workOrder.targetWordCount
              ? `${workOrder.targetWordCount.toLocaleString('vi-VN')} từ`
              : workOrder.alsoBuildSlides
                ? `${workOrder.slideCount} slides`
                : 'Theo tệp gốc'}
          </div>
        </div>
        <div className="rounded-lg bg-white border border-zinc-200/80 px-2.5 py-1.5">
          <div className="text-zinc-500">Data Lab</div>
          <div className="font-bold text-slate-900">
            {workOrder.dataSpec.required
              ? `N = ${workOrder.dataSpec.sampleSize || 'CSV'}`
              : 'Không yêu cầu'}
          </div>
        </div>
        <div className="rounded-lg bg-white border border-zinc-200/80 px-2.5 py-1.5">
          <div className="text-zinc-500">Obsidian Vault</div>
          <div className="font-bold text-purple-700">
            {readiness.knowledgeCoverage.matchedNotesCount} ghi chú chuyên ngành
            <div className="text-xs font-normal">{readiness.knowledgeCoverage.officeSummary}</div>
          </div>
        </div>
      </div>

      {workOrder.assignedRoster.includes('outline_architect') && (
        <label className="flex items-center gap-2 text-[11.5px] text-slate-700 cursor-pointer">
          <input
            type="checkbox"
            checked={workOrder.pauseAfterOutline}
            onChange={(e) => onTogglePauseAfterOutline(e.target.checked)}
            className="rounded border-zinc-300 text-[#0B2559]"
          />
          <span>Dừng lại để tôi duyệt Dàn ý trước khi giao Chấp bút</span>
        </label>
      )}

      {mission.status !== 'completed' && (
        <button
          type="button"
          disabled={running}
          onClick={onApproveAndRun}
          className="btn-press inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-gradient-to-r from-[#0B2559] to-[#12489B] hover:opacity-95 disabled:opacity-50 text-white text-xs font-bold shadow-xs"
        >
          <Play className="w-3.5 h-3.5" />
          <span>
            {running
              ? 'Đội ngũ đang vận hành...'
              : mission.status === 'error'
                ? 'Chạy lại từ bước đang dở'
                : 'Phê duyệt & Bắt đầu chạy ngay'}
          </span>
        </button>
      )}
    </div>
  );
}

export function OutlineCheckpointCard({
  mission,
  running,
  onResumeAfterOutline,
}: {
  mission: DispatchMission;
  running: boolean;
  onResumeAfterOutline: () => void;
}) {
  const sections = mission.blackboard.outlineSections || [];
  return (
    <div className="mt-2.5 rounded-2xl border border-indigo-200 bg-indigo-50/60 p-4 space-y-3">
      <div className="flex items-center gap-2 text-xs font-bold text-indigo-950">
        <BookOpen className="w-4 h-4 text-indigo-700" />
        <span>Điểm duyệt Dàn ý ({sections.length} mục)</span>
      </div>
      <div className="space-y-1.5 max-h-56 overflow-y-auto pr-1">
        {sections.map((sec) => (
          <div
            key={sec.id}
            className="rounded-lg bg-white border border-indigo-100 px-3 py-2 text-xs flex items-center justify-between gap-2"
          >
            <div className="min-w-0">
              <div className="font-bold text-slate-900 truncate">{sec.title}</div>
              {sec.guidanceNotes && (
                <div className="text-[11px] text-zinc-500 line-clamp-1">
                  {sec.guidanceNotes}
                </div>
              )}
            </div>
            <span className="shrink-0 px-2 py-0.5 rounded bg-indigo-50 text-indigo-700 font-mono text-[10.5px] font-bold">
              {sec.targetWords}w
            </span>
          </div>
        ))}
      </div>
      {mission.status === 'awaiting_outline_approval' && (
        <button
          type="button"
          disabled={running}
          onClick={onResumeAfterOutline}
          className="btn-press inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-700 hover:bg-indigo-800 disabled:opacity-50 text-white text-xs font-bold"
        >
          <Sparkles className="w-3.5 h-3.5" />
          <span>Duyệt dàn ý &amp; Giao Chấp bút triển khai</span>
        </button>
      )}
    </div>
  );
}

import { integrityMetrics, integrityReport } from '../../../lib/dispatchRoom/integrityShield';

function RestoreWord({ session }: { session: NonNullable<DispatchMission['blackboard']['writerSession']> }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<{ source: typeof session; url: string; name: string }>();

  async function exportDraft() {
    setBusy(true);
    setError('');
    try {
      const { buildFormattedDocxFromSession } = await import('../../../lib/docxBuilder');
      const file = await buildFormattedDocxFromSession(session);
      const url = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(file);
      });
      setResult({ source: session, url, name: file.name });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Xuất Word thất bại. Hãy thử lại.');
    } finally {
      setBusy(false);
    }
  }

  if (result?.source === session) {
    return <a className="shrink-0 font-semibold text-blue-800 underline" href={result.url} download={result.name}>Tải bản thảo Word</a>;
  }
  return (
    <div className="text-right">
      <button type="button" disabled={busy} onClick={exportDraft} className="font-semibold text-blue-800 underline">
        {busy ? 'Đang tạo bản thảo…' : 'Xuất lại Word từ bản thảo'}
      </button>
      {error && <p role="alert" className="text-red-700">{error}</p>}
    </div>
  );
}

export function DeliveryDeskCard({
  mission,
  onOpenDataLab,
  onOpenAiWriter,
  onRunReview,
  onRunAutoRevision,
  onApprovePending,
  onRejectPending,
  reviewBusy,
}: {
  mission: DispatchMission;
  onOpenDataLab: () => void;
  onOpenAiWriter: () => void;
  onRunReview?: () => void;
  onRunAutoRevision?: () => void;
  onApprovePending?: (findingId: string) => void;
  onRejectPending?: (findingId: string) => void;
  reviewBusy?: boolean;
}) {
  const { exports, auditSummary: audit, sourceBundle, writerSession } = mission.blackboard;
  const fact = audit?.factAudit;
  const [checking, setChecking] = useState(false);
  const [report, setReport] = useState('');
  const [checkingSecondary, setCheckingSecondary] = useState(false);
  const [reproReport, setReproReport] = useState('');
  const secondary = mission.blackboard.dataBundle?.secondaryData;
  const recheckSecondary = () => {
    if (!secondary || checkingSecondary) return;
    setCheckingSecondary(true);
    try {
      const result = verifySecondaryReproducibility(secondary);
      setReproReport(
        result.matched
          ? `Tái lập khớp ${result.checkedValues} giá trị trong sai số làm tròn đã công bố.`
          : `Không khớp: ${result.mismatches.join('; ')}`
      );
    } catch {
      setReproReport('Không thể chạy lại phân tích lúc này.');
    } finally {
      setCheckingSecondary(false);
    }
  };
  const recheck = async () => {
    if (checking || !writerSession) return;
    setChecking(true);
    try {
      const records = await supplementReferenceRecords(writerSession.outline, sourceBundle?.records ?? []);
      const result = auditEvidence(writerSession.outline, records);
      setReport(`Đối chiếu lại: ${result.verifiedCitations}/${result.totalInTextCitations} lượt trích dẫn khớp tác giả và năm. ` +
        (result.unverifiedCitations.length ? `Chưa khớp: ${result.unverifiedCitations.join('; ')}. ` : '') +
        (result.unresolvedQualitativeClaims.length ? `Câu định tính chưa đủ bằng chứng nội dung: ${result.unresolvedQualitativeClaims.length}. ` : '') +
        'Chỉ kiểm tra thư mục và nội dung nguồn hiện có, không thay đổi kết quả kiểm định toàn bài.');
    } catch {
      setReport('Không thể đối chiếu lúc này. Kết quả cũ được giữ nguyên.');
    } finally { setChecking(false); }
  };
  const { draft, label, files, state } = deliveryStatus(mission);
  if (mission.workOrder.playbookId === 'integrity_shield') {
    const summary = mission.blackboard.integritySummary;
    if (!summary) return <p className="p-3 text-sm">Chưa có kết quả quét.</p>;
    const file = exports.find(e => e.id === 'integrity-report' && e.dataUrl) ?? integrityReport(summary);
    const passages = summary.reviewParagraphs ?? summary.hixEligibleParagraphs ?? [];
    return <section className="space-y-2 rounded-xl border border-blue-200 bg-white p-4 text-sm text-slate-800">
      <h3 className="font-bold">Báo cáo quét cục bộ</h3>
      <p>{summary.summaryHeadline}</p>
      <p className="break-words text-xs text-slate-600">
        Tài liệu đã lưu · {mission.blackboard.uploadedFiles.map(file => `${file.name} (${file.wordCount} từ)`).join(', ') || 'Không có tệp đính kèm'}
      </p>
      {writerSession?.outline.some(section => section.content.trim()) ? (
        <RestoreWord session={writerSession} />
      ) : (
        <p className="text-xs text-slate-600">
          Báo cáo quét không chứa bản thảo đã biên tập.
          {mission.blackboard.uploadedFiles.some(f => /\.docx$/i.test(f.name) && !f.rawBase64)
            ? ' Lịch sử có thể chỉ giữ một phần văn bản. Hãy đính kèm lại tệp gốc để định dạng Word.'
            : null}
        </p>
      )}
      <ul>{integrityMetrics(summary).map(metric => <li key={metric}>{metric}</li>)}</ul>
      {passages.length > 0 && <details><summary>Đọc các đoạn cần rà soát</summary>
        {passages.map((text,i) => <p key={i} className="mt-2 whitespace-pre-wrap">{text}</p>)}
      </details>}
      <a className="inline-block font-semibold text-blue-800 underline" href={file.dataUrl} download={file.fileName}>Tải báo cáo (.txt)</a>
    </section>;
  }
  const review = audit?.review;
  return (
    <div className={`mt-2.5 overflow-hidden rounded-2xl border bg-white shadow-[0_12px_30px_-24px_rgba(10,22,46,0.4)] ${draft ? 'border-amber-300/90' : 'border-emerald-200'}`}>
      <div className={`flex flex-wrap items-center justify-between gap-2 px-4 py-3 ${draft ? 'bg-amber-50/80 text-amber-950' : 'bg-emerald-50/80 text-emerald-950'}`}>
        <div className="flex items-center gap-2 text-xs font-bold">
          <span className={`flex h-7 w-7 items-center justify-center rounded-xl ${draft ? 'bg-amber-100 text-amber-700' : 'bg-emerald-100 text-emerald-700'}`}>
            {draft ? <AlertTriangle className="w-4 h-4" /> : <CheckCircle2 className="w-4 h-4" />}
          </span>
          <span>{label}</span>
        </div>
        <span className="rounded-full border border-current/10 bg-white/80 px-2.5 py-0.5 text-[10.5px] font-bold">{files}</span>
      </div>
      <div className={`space-y-3 p-4 text-xs ${draft ? 'text-amber-950' : 'text-emerald-950'}`}>
      {state === 'unchecked' && <p className="text-xs">Cần kiểm định bản thảo trước khi đánh giá chất lượng.</p>}
      {state === 'limited' && <p className="text-xs">Kiểm tra yêu cầu dẫn nguồn của đề. Chưa đủ thông tin để xác nhận trích dẫn khớp thư mục.</p>}
      {!!audit?.blockers?.length && (
        <div className="text-xs space-y-1 break-words">
          <strong>Việc cần sửa</strong>
          <ul className="list-disc pl-4 space-y-1">{audit.blockers.map((issue, i) => <li key={i}>{issue}</li>)}</ul>
        </div>
      )}
      {review && (
        <details className="text-xs space-y-2 break-words" open={review.sections.some(s => s.missing)}>
          <summary className="cursor-pointer font-semibold">Đối chiếu cấu trúc · {review.sections.filter(s => !s.missing).length}/{review.sections.length} mục có mặt</summary>
          <p>Số từ theo mục là gợi ý. Có mục không đồng nghĩa đã đáp ứng tiêu chí học thuật.</p>
          {!review.unassigned.length && !review.sections.some(s => s.criteria.length > 0) && <p>Chưa có tiêu chí rubric để đối chiếu.</p>}
          {review.sections.map((s, i) => (
            <div key={i} className="border-t border-current/20 pt-2 space-y-1">
              <strong>{s.missing ? 'Thiếu: ' : ''}{s.title}</strong>
              <p>{s.words}{s.target > 0 ? `/${s.target}` : ''} từ{s.marks != null ? ` · ${s.marks} điểm theo đề` : ''}</p>
              {!!s.requirements.length && <ul className="list-disc pl-4">{s.requirements.map((text, j) => <li key={j}>{text}</li>)}</ul>}
              {s.criteria.map((text, j) => {
                const location = mission.workOrder.blueprint?.rubricLocations?.find(item => item.criterion === text);
                return <p key={j}>Tiêu chí: {text}{location ? ` · ${formatCriterionOrigin(location)}` : ''}</p>;
              })}
            </div>
          ))}
          {!!review.unassigned.length && <p className="font-semibold text-amber-900">Chưa gán vào mục: {review.unassigned.join(' · ')}</p>}
        </details>
      )}
      {state === 'technical' && <p className="text-xs">Cần đọc lại lập luận và bằng chứng. Đây không phải điểm học thuật.</p>}
      {draft && audit && (
        <div className="space-y-2 text-xs break-words">
          <p>Thân bài: {audit.wordCountActual}/{audit.wordCountTarget} từ{audit.wordCountInRange ? ' (trong khoảng cho phép)' : ''}.</p>
          {!!fact?.unverifiedCitations?.length && <p>Chưa khớp nguồn: {fact.unverifiedCitations.join('; ')}</p>}
          {!!fact?.unresolvedClaimCount && <p>Câu số liệu/định tính chưa có nguồn hoặc chưa ghi rõ là suy luận: {fact.unresolvedClaimCount}</p>}
          {!!audit.notes.length && <details><summary className="cursor-pointer font-semibold">Chi tiết kiểm định</summary>
            <ul className="list-disc pl-4">{audit.notes.map((note, i) => <li key={i}>{note}</li>)}</ul></details>}
          {!!fact?.unverifiedCitations?.length && writerSession && (
            <button type="button" className="btn-press rounded-lg px-3 py-2 bg-white border border-amber-400 font-semibold disabled:opacity-60" disabled={checking} onClick={recheck}>
              {checking ? 'Đang tra Crossref…' : 'Đối chiếu lại DOI với Crossref'}
            </button>
          )}
          <p role="status">{report}</p>
        </div>
      )}

      {(mission.blackboard.independentReview || (mission.blackboard.manuscriptVersions?.length ?? 0) > 0) && (
        <IndependentReviewPanel
          mission={mission}
          busy={reviewBusy}
          onRunReview={onRunReview}
          onRunAutoRevision={onRunAutoRevision}
          onApprovePending={onApprovePending}
          onRejectPending={onRejectPending}
        />
      )}

      {!!fact?.claimLedger?.length && (
        <details className="text-xs space-y-1.5 break-words">
          <summary className="cursor-pointer font-semibold">Sổ luận điểm–nguồn ({fact.claimLedger.length})</summary>
          <ul className="space-y-1.5">
            {fact.claimLedger.map((entry) => (
              <li key={entry.id} className="border-t border-current/20 pt-1.5 space-y-0.5">
                <div className="font-semibold">
                  {entry.kind === 'numeric' ? 'Số liệu' : 'Định tính'} ·{' '}
                  {claimLedgerStatusLabel[entry.status] ?? entry.status} · Mức bằng chứng:{' '}
                  {evidenceLevelLabel[entry.evidenceLevel] ?? entry.evidenceLevel}
                </div>
                <p>{entry.sentence}</p>
                {!!entry.citations.length && <p>Trích dẫn: {entry.citations.join('; ')}</p>}
                {entry.excerpt && <p>Đoạn hỗ trợ: {entry.excerpt}</p>}
                {entry.reason && <p>Lý do: {entry.reason}</p>}
              </li>
            ))}
          </ul>
          <p>
            Chỉ metadata/DOI xác nhận danh tính tài liệu, không xác nhận nội dung. “Ghi rõ là suy luận” là nhận định của tác giả, không phải bằng chứng trực tiếp từ nguồn.
          </p>
        </details>
      )}

      {secondary && (
        <details className="text-xs space-y-1.5 break-words">
          <summary className="cursor-pointer font-semibold">Dữ liệu thứ cấp: từ điển biến, nguồn, loại mẫu &amp; tái lập</summary>
          <p><strong>Nguồn:</strong> {secondary.source.description}{secondary.source.citation ? ` · Trích dẫn: ${secondary.source.citation}` : ''}</p>
          <p>Phương thức thu thập chưa được xác minh độc lập; dữ liệu tải lên không tự động được coi là quan sát sơ cấp.</p>
          <div>
            <strong>Từ điển biến ({secondary.dictionary.length})</strong>
            <ul className="list-disc pl-4">
              {secondary.dictionary.map((variable) => (
                <li key={variable.name}>
                  {variable.name} — {variable.label} · {variable.type} · {variable.role}
                  {variable.unit ? ` · ${variable.unit}` : ''}
                  {variable.description ? ` · ${variable.description}` : ''}
                </li>
              ))}
            </ul>
          </div>
          <div>
            <strong>Quyết định loại mẫu ({secondary.exclusions.length})</strong>
            <ul className="list-disc pl-4">
              {secondary.exclusions.map((decision) => (
                <li key={decision.id}>
                  {decision.id}: {decision.rule} — {decision.rationale} (−{decision.removedRows}, còn {decision.remainingRows})
                </li>
              ))}
            </ul>
          </div>
          <div>
            <strong>Tái lập</strong>
            <p>
              Dấu vân tay CSV: <code>{secondary.fingerprint}</code> ·{' '}
              {secondary.reproduction.matched
                ? `Khớp ${secondary.reproduction.checkedValues} giá trị trong sai số làm tròn`
                : 'Chưa khớp bảng đã công bố'}
            </p>
            <p>{secondary.reproduction.toleranceNote}</p>
            <button
              type="button"
              className="btn-press rounded-lg px-3 py-1.5 bg-white border border-current/30 font-semibold disabled:opacity-60"
              disabled={checkingSecondary}
              onClick={recheckSecondary}
            >
              {checkingSecondary ? 'Đang chạy lại…' : 'Chạy lại từ CSV gốc'}
            </button>
            <p role="status">{reproReport}</p>
          </div>
        </details>
      )}

      {exports.length > 0 && (
        <div className="space-y-1.5">
          {exports.map((item) => (
            <div
              key={item.id}
              className="rounded-xl bg-white border border-emerald-200/70 px-3 py-2 flex items-center justify-between gap-2 text-xs"
            >
              <div className="flex items-center gap-2 min-w-0">
                <FileText className="w-4 h-4 text-[#12489B] shrink-0" />
                <div className="min-w-0">
                  <div className="font-bold text-slate-900 truncate">
                    {item.label}
                  </div>
                  <div className="text-[10.5px] text-zinc-500 truncate">
                    {item.fileName} · {formatBytes(item.sizeBytes)}
                  </div>
                </div>
              </div>
              {item.dataUrl ? (
                <a
                  href={item.dataUrl}
                  download={item.fileName}
                  className="btn-press shrink-0 inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#0B2559] hover:bg-[#12489B] text-white text-[11px] font-bold"
                >
                  <Download className="w-3 h-3" />
                  <span>Tải xuống</span>
                </a>
              ) : mission.workOrder.playbookId === 'full_research_dag' && writerSession?.outline.some(section => section.content?.trim()) && /\.docx$/i.test(item.fileName) ? (
                <RestoreWord key={mission.id} session={writerSession} />
              ) : (
                <span className="text-[10.5px] text-zinc-400">Không có tệp trong phiên này</span>
              )}
            </div>
          ))}
        </div>
      )}

      <div className="flex flex-wrap gap-2 pt-1">
        {mission.blackboard.dataBundle && (
          <button
            type="button"
            onClick={onOpenDataLab}
            className="btn-press inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-emerald-300 text-emerald-800 hover:bg-emerald-100/60 text-[11px] font-bold"
          >
            <BarChart3 className="w-3.5 h-3.5" />
            <span>Mở Data Lab xem bảng sống</span>
          </button>
        )}
        {mission.blackboard.writerSession && (
          <button
            type="button"
            onClick={onOpenAiWriter}
            className="btn-press inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-blue-200 text-[#0B2559] hover:bg-blue-50 text-[11px] font-bold"
          >
            <BookOpen className="w-3.5 h-3.5" />
            <span>Mở AI Writer Studio</span>
          </button>
        )}
      </div>
      </div>
    </div>
  );
}
