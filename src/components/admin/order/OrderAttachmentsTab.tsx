import {
  CheckCircle2,
  Clock,
  Eye,
  Link2,
  Lock,
  RotateCcw,
  Trash2,
  Unlock,
  Upload,
} from 'lucide-react';
import { formatBytes } from '../../../lib/utils';
import { AttachmentCategory, AttachmentItem } from '../../../types/domain';

interface OrderAttachmentsTabProps {
  attachments: AttachmentItem[];
  attCategory: AttachmentCategory;
  attLocked: boolean;
  attAllowClearPreview: boolean;
  attPreviewPages: number;
  attTurnitinScorePage: number;
  externalUrl: string;
  externalName: string;
  uploadingFile: boolean;
  isStaffMode: boolean;
  qaUpdatingAttId?: string;
  onChangeCategory: (cat: AttachmentCategory) => void;
  onChangeLocked: (locked: boolean) => void;
  onChangeAllowClearPreview: (allow: boolean) => void;
  onChangePreviewPages: (pages: number) => void;
  onChangeTurnitinScorePage: (page: number) => void;
  onChangeExternalName: (name: string) => void;
  onChangeExternalUrl: (url: string) => void;
  onUploadAttachment: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onAddExternalUrl: () => void;
  onPreviewAttachment: (att: AttachmentItem) => void;
  onToggleLock: (attId: string) => void;
  onToggleClearPreview: (attId: string) => void;
  onRemoveAttachment: (att: AttachmentItem) => void;
  onApproveQaAttachment?: (attId: string) => void;
  onRejectQaAttachment?: (attId: string) => void;
}

export function OrderAttachmentsTab({
  attachments,
  attCategory,
  attLocked,
  attAllowClearPreview,
  attPreviewPages,
  attTurnitinScorePage,
  externalUrl,
  externalName,
  uploadingFile,
  isStaffMode,
  qaUpdatingAttId = '',
  onChangeCategory,
  onChangeLocked,
  onChangeAllowClearPreview,
  onChangePreviewPages,
  onChangeTurnitinScorePage,
  onChangeExternalName,
  onChangeExternalUrl,
  onUploadAttachment,
  onAddExternalUrl,
  onPreviewAttachment,
  onToggleLock,
  onToggleClearPreview,
  onRemoveAttachment,
  onApproveQaAttachment,
  onRejectQaAttachment,
}: OrderAttachmentsTabProps) {
  return (
    <div className="space-y-6">
      <div className="border border-zinc-200 rounded-xl p-5 bg-zinc-50/60 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-slate-900">
            Thêm tài liệu mới (Upload trực tiếp hoặc Liên kết ngoài)
          </h3>
          {isStaffMode && (
            <span className="inline-flex items-center gap-1.5 text-[11px] font-medium px-2.5 py-1 rounded-lg bg-amber-50 text-[#D97706] border border-amber-200">
              <Clock className="w-3.5 h-3.5 shrink-0" />
              Bản Draft / Final / Turnitin do CTV tải lên sẽ qua Hàng rào QA của Admin trước khi hiện cho khách
            </span>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
          <div>
            <label className="block text-xs font-medium text-zinc-700 mb-1">
              Phân loại tài liệu
            </label>
            <select
              value={attCategory}
              onChange={(e) => {
                const cat = e.target.value as AttachmentCategory;
                onChangeCategory(cat);
                onChangeLocked(cat === 'draft' || cat === 'final');
              }}
              className="w-full px-3 py-2 text-sm bg-white border border-zinc-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#12489B]/20 focus:border-[#12489B]"
            >
              <option value="brief">Đề bài & Tài liệu khách</option>
              <option value="turnitin">Báo cáo Turnitin / AI Check</option>
              <option value="draft">Bản nháp (Draft)</option>
              <option value="final">Bài hoàn chỉnh (Final)</option>
            </select>
          </div>

          {attCategory === 'turnitin' && (
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1">
                Trang chứa % đạo văn/AI
              </label>
              <input
                type="number"
                min={1}
                value={attTurnitinScorePage}
                onChange={(e) =>
                  onChangeTurnitinScorePage(Math.max(1, Number(e.target.value)))
                }
                className="w-full px-3 py-2 text-sm font-mono bg-white border border-zinc-200 rounded-lg"
              />
              <p className="text-[11px] text-zinc-500 mt-1">
                Khách xem từ trang 1 đến trang {attTurnitinScorePage + 2}
              </p>
            </div>
          )}

          {(attCategory === 'draft' || attCategory === 'final') && (
            <div className="space-y-2.5 pt-2">
              <div className="flex items-center gap-2">
                <input
                  id="lockToggle"
                  type="checkbox"
                  checked={attLocked}
                  onChange={(e) => onChangeLocked(e.target.checked)}
                  className="w-4 h-4 accent-[#12489B]"
                />
                <label htmlFor="lockToggle" className="text-xs font-medium text-slate-800">
                  Khóa tải xuống cho tới khi thanh toán đủ
                </label>
              </div>
              {attLocked && !isStaffMode && (
                <div className="flex items-center gap-2">
                  <input
                    id="clearDraftToggle"
                    type="checkbox"
                    checked={attAllowClearPreview}
                    onChange={(e) => onChangeAllowClearPreview(e.target.checked)}
                    className="w-4 h-4 accent-[#16A34A]"
                  />
                  <label
                    htmlFor="clearDraftToggle"
                    className="text-xs font-semibold text-emerald-700"
                  >
                    Cho phép khách xem rõ toàn bộ (không làm mờ)
                  </label>
                </div>
              )}
              {attLocked && !(attAllowClearPreview && !isStaffMode) && (
                <div>
                  <label className="block text-xs font-medium text-zinc-700 mb-1">
                    Số trang xem trước rõ (còn lại làm mờ)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={5}
                    value={attPreviewPages}
                    onChange={(e) =>
                      onChangePreviewPages(Math.max(1, Number(e.target.value)))
                    }
                    className="w-full px-3 py-2 text-sm font-mono bg-white border border-zinc-200 rounded-lg"
                  />
                </div>
              )}
            </div>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2 border-t border-zinc-200">
          <div className="bg-white border border-zinc-200 rounded-xl p-3.5 space-y-2">
            <span className="text-xs font-semibold text-slate-800 block">
              Cách 1: Tải file từ máy (DOCX, PDF, Ảnh Poster PNG/JPG/WEBP...)
            </span>
            <label className="btn-press inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium bg-[#12489B] text-white rounded-lg hover:bg-[#0B2559] cursor-pointer">
              <Upload className="w-3.5 h-3.5" />
              {uploadingFile ? 'Đang tải lên...' : 'Chọn tệp để tải lên'}
              <input
                type="file"
                accept=".pdf,.docx,.doc,.png,.jpg,.jpeg,.webp,.gif"
                disabled={uploadingFile}
                onChange={onUploadAttachment}
                className="hidden"
              />
            </label>
          </div>

          <div className="bg-white border border-zinc-200 rounded-xl p-3.5 space-y-2">
            <span className="text-xs font-semibold text-slate-800 block">
              Cách 2: Dán liên kết ngoài (Google Drive / Docs)
            </span>
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                placeholder="Tên hiển thị (VD: Final Google Doc)"
                value={externalName}
                onChange={(e) => onChangeExternalName(e.target.value)}
                className="flex-1 px-2.5 py-1.5 text-xs bg-zinc-50 border border-zinc-200 rounded-lg"
              />
              <input
                type="url"
                placeholder="https://drive.google.com/..."
                value={externalUrl}
                onChange={(e) => onChangeExternalUrl(e.target.value)}
                className="flex-1 px-2.5 py-1.5 text-xs bg-zinc-50 border border-zinc-200 rounded-lg"
              />
              <button
                type="button"
                onClick={onAddExternalUrl}
                disabled={!externalUrl.trim()}
                className="btn-press inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium bg-[#0F172A] text-white rounded-lg hover:bg-slate-800 disabled:opacity-45 shrink-0"
              >
                <Link2 className="w-3.5 h-3.5" />
                Thêm link
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Attachment List */}
      <div className="border border-zinc-200 rounded-xl divide-y divide-zinc-100 overflow-hidden">
        {attachments.length === 0 ? (
          <div className="p-8 text-center text-sm text-zinc-500">
            Chưa có tệp đính kèm nào.
          </div>
        ) : (
          attachments.map((att) => {
            const isQaBusy = qaUpdatingAttId === att.id;
            const isPendingQa = att.qaStatus === 'pending_qa';
            const isRejectedQa = att.qaStatus === 'rejected';
            const isApprovedQa = att.qaStatus === 'approved';
            const isVisibleOnPortal = !att.isBackup && !isPendingQa && !isRejectedQa;

            return (
              <div
                key={att.id}
                className={`hover-row p-4 flex flex-wrap items-center justify-between gap-3 ${
                  isPendingQa && !isStaffMode ? 'bg-amber-50/40' : 'bg-white'
                }`}
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <p className="text-sm font-medium text-slate-900 truncate">
                      {att.name}
                    </p>
                    {isPendingQa && (
                      <span className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-full bg-amber-100/90 text-[#D97706] border border-amber-300 shrink-0">
                        <Clock className="w-3 h-3" />
                        Chờ Admin duyệt QA
                      </span>
                    )}
                    {isApprovedQa && (
                      <span className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-full bg-emerald-50 text-[#16A34A] border border-emerald-200 shrink-0">
                        <CheckCircle2 className="w-3 h-3" />
                        Đã duyệt gửi khách
                      </span>
                    )}
                    {isRejectedQa && (
                      <span className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-full bg-red-50 text-[#DC2626] border border-red-200 shrink-0">
                        <RotateCcw className="w-3 h-3" />
                        Cần chỉnh sửa lại
                      </span>
                    )}
                    {(att.category === 'draft' || att.category === 'final') &&
                      (att.isBackup ? (
                        <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-zinc-100 text-zinc-600 border border-zinc-200 shrink-0">
                          Backup gần nhất (Ẩn với khách)
                        </span>
                      ) : isVisibleOnPortal && !isApprovedQa ? (
                        <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 shrink-0">
                          Bản mới nhất (Hiện trên Portal)
                        </span>
                      ) : null)}
                  </div>
                  <p className="text-xs text-zinc-500">
                    Loại: {att.category}
                    {att.sizeBytes > 0 && ` · ${formatBytes(att.sizeBytes)}`}
                    {att.r2Key && ` · R2: ${att.r2Key}`}
                    {att.category === 'turnitin' &&
                      ` · Cửa sổ Turnitin: Trang 1-${(att.turnitinScorePage || 1) + 2}`}
                    {att.isPaymentLocked &&
                      ((att.previewMaxPages || 2) >= 999
                        ? ' · Khóa tải (xem rõ toàn bộ, không làm mờ)'
                        : ` · Đang khóa tải (xem trước ${att.previewMaxPages || 2} trang)`)}
                  </p>
                </div>

                <div className="flex items-center gap-2 flex-wrap shrink-0">
                  {!isStaffMode && isPendingQa && (
                    <>
                      <button
                        type="button"
                        disabled={isQaBusy}
                        onClick={() => onApproveQaAttachment?.(att.id)}
                        className="btn-press inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-[#12489B] hover:bg-[#0B2559] text-white rounded-lg disabled:opacity-50"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        {isQaBusy ? 'Đang duyệt...' : 'Duyệt & Đẩy sang Khách'}
                      </button>
                      <button
                        type="button"
                        disabled={isQaBusy}
                        onClick={() => onRejectQaAttachment?.(att.id)}
                        className="btn-press inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium bg-white border border-red-200 text-[#DC2626] hover:bg-red-50 rounded-lg disabled:opacity-50"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        Yêu cầu sửa lại
                      </button>
                    </>
                  )}
                  {!isStaffMode && isRejectedQa && (
                    <button
                      type="button"
                      disabled={isQaBusy}
                      onClick={() => onApproveQaAttachment?.(att.id)}
                      className="btn-press inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium bg-emerald-50 border border-emerald-200 text-[#16A34A] hover:bg-emerald-100 rounded-lg disabled:opacity-50"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      {isQaBusy ? 'Đang duyệt...' : 'Duyệt & Đẩy sang Khách'}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onPreviewAttachment(att)}
                    className="btn-press inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium bg-zinc-100 hover:bg-zinc-200/80 rounded-lg"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    Xem
                  </button>
                  {att.isPaymentLocked &&
                    !isStaffMode &&
                    (att.category === 'draft' || att.category === 'final') && (
                      <button
                        type="button"
                        onClick={() => onToggleClearPreview(att.id)}
                        title="Bật/tắt quyền cho khách xem rõ toàn bộ không bị mờ"
                        className={`btn-press inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium border rounded-lg ${
                          (att.previewMaxPages || 2) >= 999
                            ? 'bg-blue-50 text-[#12489B] border-blue-200'
                            : 'bg-zinc-50 text-zinc-600 border-zinc-200 hover:bg-zinc-100'
                        }`}
                      >
                        <Eye className="w-3.5 h-3.5" />
                        {(att.previewMaxPages || 2) >= 999
                          ? 'Xem rõ (0 mờ)'
                          : 'Đang làm mờ'}
                      </button>
                    )}
                  <button
                    type="button"
                    disabled={isStaffMode && att.isPaymentLocked}
                    title={
                      isStaffMode && att.isPaymentLocked
                        ? 'Chỉ Admin mới có quyền mở khóa tệp'
                        : undefined
                    }
                    onClick={() => onToggleLock(att.id)}
                    className={`btn-press inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium border rounded-lg disabled:opacity-60 disabled:cursor-not-allowed ${
                      att.isPaymentLocked
                        ? 'bg-amber-50 text-[#D97706] border-amber-200'
                        : 'bg-emerald-50 text-[#16A34A] border-emerald-200'
                    }`}
                  >
                    {att.isPaymentLocked ? (
                      <>
                        <Lock className="w-3.5 h-3.5" />
                        Đang khóa
                      </>
                    ) : (
                      <>
                        <Unlock className="w-3.5 h-3.5" />
                        Đang mở
                      </>
                    )}
                  </button>
                  {(!isStaffMode || (!att.isPaymentLocked && !isApprovedQa)) && (
                    <button
                      type="button"
                      onClick={() => onRemoveAttachment(att)}
                      aria-label="Xóa tệp"
                      className="btn-press p-1.5 text-zinc-400 hover:text-[#DC2626] rounded-lg"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
