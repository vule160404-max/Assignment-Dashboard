import {
  AlertTriangle,
  CheckCircle2,
  ClipboardList,
  GitCompare,
  History,
  ShieldCheck,
} from 'lucide-react';
import { deliveryStatus } from '../../../lib/dispatchRoom/manuscriptReview';
import {
  describeSeverity,
  describeSignificantChanges,
  detectSignificantChanges,
  diffManuscriptVersions,
} from '../../../lib/dispatchRoom/independentReview';
import type {
  DispatchMission,
  DispatchMissionStatus,
  PendingRevision,
  ReviewFindingStatus,
  ReviewSeverity,
} from '../../../lib/dispatchRoom/types';

const severityClass: Record<ReviewSeverity, string> = {
  critical: 'bg-rose-50 text-rose-800 border-rose-200',
  major: 'bg-amber-50 text-amber-900 border-amber-200',
  minor: 'bg-slate-50 text-slate-700 border-slate-200',
};

const findingStatusLabel: Record<ReviewFindingStatus, string> = {
  open: 'Đang mở',
  closed: 'Đã đóng',
  dismissed_by_author: 'Tác giả bác bỏ',
};

const missionStatusLabel: Record<DispatchMissionStatus, string> = {
  draft: 'Bản nháp',
  awaiting_clarification: 'Chờ làm rõ đề',
  ready_to_dispatch: 'Sẵn sàng điều phối',
  running: 'Đang chạy',
  awaiting_outline_approval: 'Chờ duyệt dàn ý',
  completed: 'Đã chạy xong',
  error: 'Lỗi',
};

const technicalStateLabel = {
  not_applicable: 'Không áp dụng kiểm định luận văn',
  unchecked: 'Chưa kiểm định kỹ thuật',
  blocked: 'Cần sửa · chưa đạt kiểm định kỹ thuật',
  limited: 'Chưa đối chiếu được trích dẫn',
  technical: 'Qua kiểm tra kỹ thuật (không phải điểm học thuật)',
} as const;

function beforeParagraphForPending(
  pending: PendingRevision,
  mission: DispatchMission
): string {
  const base = mission.blackboard.manuscriptVersions?.find(
    (version) => version.id === pending.baseVersionId
  );
  const chapter = base?.chapters.find((item) => item.sectionId === pending.sectionId);
  return chapter?.paragraphs[pending.paragraphIndex - 1] ?? '';
}

export interface IndependentReviewPanelProps {
  mission: DispatchMission;
  busy?: boolean;
  onRunReview?: () => void;
  onRunAutoRevision?: () => void;
  onApprovePending?: (findingId: string) => void;
  onRejectPending?: (findingId: string) => void;
}

export function IndependentReviewPanel({
  mission,
  busy = false,
  onRunReview,
  onRunAutoRevision,
  onApprovePending,
  onRejectPending,
}: IndependentReviewPanelProps) {
  const review = mission.blackboard.independentReview;
  const versions = mission.blackboard.manuscriptVersions ?? [];
  const rounds = mission.blackboard.reviewRounds ?? (review ? [review] : []);
  const findings = review?.findings ?? [];
  const matrix = review?.criteriaMatrix ?? [];
  const pending = mission.blackboard.pendingRevisions ?? [];
  const approvals = mission.blackboard.reviewApprovals ?? [];
  if (!review && versions.length === 0) return null;

  const operational = missionStatusLabel[mission.status];
  const technical = deliveryStatus(mission);
  const technicalState = technicalStateLabel[technical.state];
  const openCount = review ? review.openCritical + review.openMajor + review.openMinor : 0;
  const academicState = !review
    ? 'Chưa đọc'
    : openCount > 0
      ? `Cần tác giả quyết định · ${openCount} phiếu mở (${review.openCritical} nghiêm trọng, ${review.openMajor} lớn, ${review.openMinor} nhỏ)`
      : `Không còn phiếu mở · ${review.closedCount} đã đóng`;

  return (
    <section className="rounded-2xl border border-indigo-200 bg-indigo-50/50 p-3.5 space-y-3 text-xs break-words">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="space-y-0.5">
          <div className="inline-flex items-center gap-1.5 font-bold text-indigo-950">
            <ShieldCheck className="w-4 h-4 text-indigo-700" />
            <span>Phản biện độc lập</span>
            {review && (
              <span className="rounded-full bg-white border border-indigo-200 px-2 py-0.5 text-[10px] font-semibold text-indigo-700">
                {review.reviewer === 'ai_assisted' ? 'Máy + mô hình phản biện' : 'Kiểm tra máy'} · vòng {review.round}
              </span>
            )}
          </div>
          <p className="text-[11px] text-indigo-900/80">
            Tách biệt trạng thái vận hành, kiểm định kỹ thuật và phản biện học thuật. Không tự cho điểm hay kết luận đạt mức nào.
          </p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            disabled={busy}
            onClick={() => onRunReview?.()}
            className="btn-press rounded-lg bg-[#0B2559] hover:bg-[#12489B] disabled:opacity-60 px-3 py-1.5 text-[11px] font-bold text-white"
          >
            {busy ? 'Đang chạy phản biện…' : 'Chạy phản biện độc lập'}
          </button>
          <button
            type="button"
            disabled={busy || !review}
            onClick={() => onRunAutoRevision?.()}
            className="btn-press rounded-lg bg-white border border-indigo-300 disabled:opacity-60 px-3 py-1.5 text-[11px] font-bold text-indigo-900"
          >
            Sửa &amp; kiểm tra lại
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-[11px]">
        <div className="rounded-xl bg-white border border-indigo-100 px-3 py-2">
          <div className="font-semibold text-zinc-500">Trạng thái vận hành</div>
          <div className="font-bold text-slate-900">{operational}</div>
        </div>
        <div className="rounded-xl bg-white border border-indigo-100 px-3 py-2">
          <div className="font-semibold text-zinc-500">Kiểm định kỹ thuật</div>
          <div className="font-bold text-slate-900">{technicalState}</div>
          <div className="text-[10px] text-zinc-600">{technical.files}</div>
        </div>
        <div className="rounded-xl bg-white border border-indigo-100 px-3 py-2">
          <div className="font-semibold text-zinc-500">Phản biện học thuật</div>
          <div className="font-bold text-slate-900">{academicState}</div>
        </div>
      </div>

      {review && (
        <>
          <p className="rounded-xl bg-white/80 border border-indigo-100 px-3 py-2 text-[11px] text-indigo-950">
            {review.rubricNotice}
          </p>
          {review.bestVersionReason && (
            <p className="text-[11px] text-indigo-900">
              <strong>Bản đang đối chiếu:</strong> {review.bestVersionReason}
            </p>
          )}

          <details open className="rounded-xl bg-white border border-indigo-100 p-3 space-y-2">
            <summary className="cursor-pointer font-bold text-indigo-950">
              Ma trận rubric ({matrix.length} tiêu chí)
            </summary>
            {matrix.length === 0 ? (
              <p className="text-zinc-600">Chưa có tiêu chí để lập ma trận.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="min-w-full text-left text-[11px] border-collapse">
                  <thead>
                    <tr className="border-b border-indigo-100 text-zinc-500">
                      <th className="py-1.5 pr-2 align-top">Mã</th>
                      <th className="py-1.5 pr-2 align-top">Mô tả nguyên văn</th>
                      <th className="py-1.5 pr-2 align-top">Trọng số</th>
                      <th className="py-1.5 pr-2 align-top">Vị trí gốc</th>
                      <th className="py-1.5 pr-2 align-top">Mục/đoạn</th>
                      <th className="py-1.5 pr-2 align-top">Bằng chứng</th>
                      <th className="py-1.5 pr-2 align-top">Thiếu gì</th>
                      <th className="py-1.5 pr-2 align-top">Ai sửa</th>
                      <th className="py-1.5 pr-2 align-top">Cách xác nhận</th>
                      <th className="py-1.5 pr-2 align-top">Có mục</th>
                      <th className="py-1.5 pr-2 align-top">Đạt học thuật</th>
                      <th className="py-1.5 align-top">Trạng thái</th>
                    </tr>
                  </thead>
                  <tbody>
                    {matrix.map((row) => (
                      <tr key={`${row.code ?? 'row'}-${row.criterion}`} className="border-b border-indigo-50 align-top">
                        <td className="py-1.5 pr-2 font-semibold">{row.code ?? '—'}</td>
                        <td className="py-1.5 pr-2 min-w-[220px]">{row.criterion}</td>
                        <td className="py-1.5 pr-2">{row.weight ?? '—'}</td>
                        <td className="py-1.5 pr-2 min-w-[130px]">{row.origin ?? '—'}</td>
                        <td className="py-1.5 pr-2 min-w-[140px]">{row.locationLabel}</td>
                        <td className="py-1.5 pr-2 min-w-[220px]">{row.evidence}</td>
                        <td className="py-1.5 pr-2 min-w-[200px]">{row.gap}</td>
                        <td className="py-1.5 pr-2">{row.owner}</td>
                        <td className="py-1.5 pr-2 min-w-[220px]">{row.closureCondition}</td>
                        <td className="py-1.5 pr-2">{row.hasSection ? 'Có mục' : 'Chưa có mục'}</td>
                        <td className="py-1.5 pr-2">
                          {row.academicallyMet === 'not_assessed' ? 'Chưa đánh giá' : row.academicallyMet}
                        </td>
                        <td className="py-1.5">
                          {row.status === 'missing_section'
                            ? 'Thiếu mục'
                            : row.status === 'located'
                              ? 'Đã định vị'
                              : 'Chưa đánh giá'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </details>

          <details open={openCount > 0 || pending.length > 0} className="rounded-xl bg-white border border-indigo-100 p-3 space-y-2">
            <summary className="cursor-pointer font-bold text-indigo-950">
              Phiếu sửa ({findings.length}) · {openCount} đang mở
            </summary>
            {findings.length === 0 ? (
              <p className="text-zinc-600">Chưa có phiếu sửa nào.</p>
            ) : (
              <ul className="space-y-2">
                {findings.map((finding) => (
                  <li key={finding.id} className={`rounded-xl border p-2.5 space-y-1 ${severityClass[finding.severity]}`}>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-mono text-[10px] font-bold">{finding.id}</span>
                      <span className="rounded-full bg-white/80 border border-current/20 px-2 py-0.5 text-[10px] font-bold">
                        {describeSeverity(finding.severity)}
                      </span>
                      <span className="rounded-full bg-white/80 border border-current/20 px-2 py-0.5 text-[10px] font-bold">
                        {findingStatusLabel[finding.status]}
                      </span>
                      {finding.requiresAuthorApproval && (
                        <span className="rounded-full bg-amber-100 border border-amber-300 px-2 py-0.5 text-[10px] font-bold text-amber-900">
                          Cần tác giả duyệt thay đổi trọng yếu
                        </span>
                      )}
                      <span className="text-[10px] text-zinc-600">
                        {finding.verification === 'deterministic' ? 'Kiểm tra máy' : 'Đọc lại độc lập'}
                      </span>
                    </div>
                    <div className="font-semibold">
                      {finding.criterionCode ? `${finding.criterionCode} · ` : ''}
                      {finding.location.sectionTitle}
                      {finding.location.paragraphIndex ? ` · đoạn ${finding.location.paragraphIndex}` : ''}
                    </div>
                    {finding.location.quote && (
                      <blockquote className="border-l-2 border-current/30 pl-2 italic">
                        “{finding.location.quote}”
                      </blockquote>
                    )}
                    <p><strong>Vấn đề:</strong> {finding.problem}</p>
                    <p><strong>Vì sao mất điểm:</strong> {finding.whyItLosesMarks}</p>
                    <p><strong>Cách sửa:</strong> {finding.fixInstruction}</p>
                    <p><strong>Điều kiện đóng:</strong> {finding.closureCondition}</p>
                    <p className="text-[11px] text-zinc-700">Ai sửa: {finding.owner}</p>
                    {finding.status === 'closed' && (
                      <p className="text-[11px]">
                        <CheckCircle2 className="inline w-3.5 h-3.5 mr-1" />
                        Đã đóng ở bản {finding.closedInVersionId ?? '—'}
                        {finding.closedEvidence ? ` · Bằng chứng: “${finding.closedEvidence}”` : ''}
                        {finding.closedAt ? ` · ${finding.closedAt}` : ''}
                      </p>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </details>

          <details open={pending.length > 0} className="rounded-xl bg-white border border-indigo-100 p-3 space-y-2">
            <summary className="cursor-pointer font-bold text-indigo-950">
              Duyệt thay đổi trọng yếu ({pending.length})
            </summary>
            {pending.length === 0 ? (
              <p className="text-zinc-600">Không có đề xuất nào đang chờ tác giả duyệt.</p>
            ) : (
              <ul className="space-y-2">
                {pending.map((item) => {
                  const finding = findings.find((candidate) => candidate.id === item.findingId);
                  const before = beforeParagraphForPending(item, mission);
                  const kinds = item.significantChanges.length
                    ? item.significantChanges
                    : detectSignificantChanges(before, item.proposedText).kinds;
                  return (
                    <li key={item.id ?? `${item.findingId}-${item.baseVersionId}`} className="rounded-xl border border-amber-200 bg-amber-50/60 p-2.5 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <AlertTriangle className="w-3.5 h-3.5 text-amber-700" />
                        <span className="font-bold text-amber-950">
                          Phiếu {item.findingId}
                          {finding ? ` · ${finding.location.sectionTitle}` : ''}
                          {item.paragraphIndex ? ` · đoạn ${item.paragraphIndex}` : ''}
                        </span>
                      </div>
                      <p className="text-[11px] text-amber-900">
                        Thay đổi trọng yếu: {kinds.length ? describeSignificantChanges(kinds) : 'không phát hiện loại trọng yếu, nhưng phiếu này vẫn yêu cầu tác giả duyệt'}.
                      </p>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <div className="rounded-lg bg-white border border-amber-200 p-2">
                          <div className="font-bold text-amber-950">So sánh trước/sau · Trước</div>
                          <p className="whitespace-pre-wrap">{before || '(không tìm thấy đoạn gốc)'}</p>
                        </div>
                        <div className="rounded-lg bg-white border border-emerald-200 p-2">
                          <div className="font-bold text-emerald-950">So sánh trước/sau · Sau</div>
                          <p className="whitespace-pre-wrap">{item.proposedText}</p>
                        </div>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        <button
                          type="button"
                          onClick={() => onApprovePending?.(item.findingId)}
                          className="btn-press rounded-lg bg-[#0B2559] hover:bg-[#12489B] px-3 py-1.5 text-[11px] font-bold text-white"
                        >
                          Duyệt &amp; áp dụng
                        </button>
                        <button
                          type="button"
                          onClick={() => onRejectPending?.(item.findingId)}
                          className="btn-press rounded-lg bg-white border border-amber-300 px-3 py-1.5 text-[11px] font-bold text-amber-900"
                        >
                          Từ chối
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
            {approvals.length > 0 && (
              <p className="text-[11px] text-zinc-600">
                Đã có {approvals.length} lượt tác giả duyệt thay đổi; mỗi duyệt gắn với phiếu và phiên bản gốc.
              </p>
            )}
          </details>

          {!!review.notes.length && (
            <details className="rounded-xl bg-white border border-indigo-100 p-3">
              <summary className="cursor-pointer font-bold text-indigo-950">
                Ghi chú phản biện ({review.notes.length})
              </summary>
              <ul className="list-disc pl-4 mt-1.5 space-y-1">
                {review.notes.map((note, index) => (
                  <li key={index}>{note}</li>
                ))}
              </ul>
            </details>
          )}
        </>
      )}

      {(versions.length > 0 || rounds.length > 0) && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-2">
          <details open={versions.length > 0} className="rounded-xl bg-white border border-indigo-100 p-3 space-y-1.5">
            <summary className="cursor-pointer font-bold text-indigo-950">
              <History className="inline w-3.5 h-3.5 mr-1" />
              Lịch sử phiên bản ({versions.length})
            </summary>
            {versions.length === 0 ? (
              <p className="text-zinc-600">Chưa có phiên bản bản thảo.</p>
            ) : (
              <ul className="space-y-1.5">
                {versions.map((version) => (
                  <li key={version.id} className="border-t border-indigo-50 pt-1.5">
                    <div className="font-semibold">
                      Bản {version.index} · {version.label}
                      {version.id === review?.bestVersionId ? ' · Bản tốt nhất' : ''}
                    </div>
                    <div className="text-[11px] text-zinc-600">
                      {version.source} · {version.wordCount} từ · vân tay <code>{version.fingerprint.slice(0, 12)}</code> · {version.createdAt}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </details>
          <details open={rounds.length > 0} className="rounded-xl bg-white border border-indigo-100 p-3 space-y-1.5">
            <summary className="cursor-pointer font-bold text-indigo-950">
              <ClipboardList className="inline w-3.5 h-3.5 mr-1" />
              Lịch sử vòng phản biện ({rounds.length})
            </summary>
            {rounds.length === 0 ? (
              <p className="text-zinc-600">Chưa có vòng phản biện.</p>
            ) : (
              <ul className="space-y-1.5">
                {rounds.map((item) => (
                  <li key={`${item.id}-${item.round}`} className="border-t border-indigo-50 pt-1.5">
                    <div className="font-semibold">
                      Vòng {item.round} · {item.reviewer === 'ai_assisted' ? 'Máy + mô hình' : 'Kiểm tra máy'}
                      {item.versionId === review?.bestVersionId ? ' · Bản tốt nhất' : ''}
                    </div>
                    <div className="text-[11px] text-zinc-600">
                      Mở: {item.openCritical} nghiêm trọng / {item.openMajor} lớn / {item.openMinor} nhỏ · Đã đóng: {item.closedCount} · Ngân sách: {item.budget.roundsUsed}/{item.budget.maxRounds}{item.budget.exhausted ? ' (hết)' : ''}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </details>
        </div>
      )}

      <details className="rounded-xl bg-white border border-indigo-100 p-3">
        <summary className="cursor-pointer font-bold text-indigo-950">
          <GitCompare className="inline w-3.5 h-3.5 mr-1" />
          So sánh trước/sau theo phiên bản
        </summary>
        {versions.length < 2 ? (
          <p className="mt-1.5 text-zinc-600">Cần ít nhất hai phiên bản để so sánh.</p>
        ) : (
          <div className="mt-1.5 space-y-2">
            {versions.slice(1).map((version, index) => {
              const previous = versions[index];
              const diff = diffManuscriptVersions(previous, version);
              return (
                <div key={version.id} className="border-t border-indigo-50 pt-1.5 space-y-1">
                  <div className="font-semibold">
                    Bản {previous.index} → Bản {version.index} · {version.label}
                    {diff.significant ? ' · Có thay đổi trọng yếu' : ''}
                  </div>
                  {diff.entries.length === 0 ? (
                    <p className="text-[11px] text-zinc-600">Không có thay đổi văn bản giữa hai bản.</p>
                  ) : (
                    <ul className="space-y-1.5">
                      {diff.entries.map((entry) => (
                        <li
                          key={`${entry.sectionId}-${entry.paragraphIndex}-${entry.change}`}
                          className="rounded-lg bg-indigo-50/40 border border-indigo-100 p-2 space-y-1"
                        >
                          <div className="text-[11px] font-semibold">
                            {entry.sectionTitle} · đoạn {entry.paragraphIndex} ·{' '}
                            {entry.change === 'added' ? 'Thêm mới' : entry.change === 'removed' ? 'Xóa' : 'Sửa'}
                            {entry.significant
                              ? ` · Thay đổi trọng yếu: ${describeSignificantChanges(entry.significantChanges)}`
                              : ''}
                          </div>
                          {entry.before && (
                            <p className="text-[11px] whitespace-pre-wrap">
                              <strong>Trước:</strong> {entry.before}
                            </p>
                          )}
                          {entry.after && (
                            <p className="text-[11px] whitespace-pre-wrap">
                              <strong>Sau:</strong> {entry.after}
                            </p>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </details>
    </section>
  );
}
