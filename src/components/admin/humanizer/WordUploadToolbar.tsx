import { useRef, useState } from 'react';
import { FileText, Layers, ShieldCheck, Upload, Zap } from 'lucide-react';
import { HixBypassMode, HixTabInfo } from '../../../lib/hixBridgeClient';
import {
  TYPING_SPEED_OPTIONS,
  TypingSpeedPreset,
} from '../../../lib/humanTypewriter';
import { MIN_HIX_CHUNK_WORDS } from '../../../lib/wordHumanizer';
import { OrderRecord } from '../../../types/domain';
import { HumanizerSession, isSessionRunning } from './types';

interface WordUploadToolbarProps {
  orders: OrderRecord[];
  activeSession: HumanizerSession | null;
  hixTabs: HixTabInfo[];
  completedCount: number;
  onUploadFiles: (files: File[]) => Promise<void>;
  onCreateFromPaste: (title: string, body: string) => Promise<void>;
  onOpenMultipleHixTabs?: (count: number) => void;
  onUpdateSessionConfig: (
    sessionId: string,
    patch: Partial<
      Pick<
        HumanizerSession,
        | 'selectedOrderCode'
        | 'maxWordsPerChunk'
        | 'hixMode'
        | 'protectedTermsInput'
        | 'preferredTabId'
        | 'multiTabEnabled'
        | 'maxParallelTabs'
        | 'typingSpeed'
      >
    >
  ) => void;
}

export function WordUploadToolbar({
  orders,
  activeSession,
  hixTabs,
  completedCount,
  onUploadFiles,
  onCreateFromPaste,
  onOpenMultipleHixTabs,
  onUpdateSessionConfig,
}: WordUploadToolbarProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [showPasteCreator, setShowPasteCreator] = useState(false);
  const [pasteDocTitle, setPasteDocTitle] = useState('assignment-draft.docx');
  const [pasteDocBody, setPasteDocBody] = useState('');

  const isRunning = activeSession ? isSessionRunning(activeSession.playbackStatus) : false;

  const handlePasteSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await onCreateFromPaste(pasteDocTitle, pasteDocBody);
    if (pasteDocBody.trim()) {
      setShowPasteCreator(false);
      setPasteDocBody('');
    }
  };

  return (
    <section className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4">
      <div><h3 className="text-sm font-semibold text-slate-900">Tài liệu & cấu hình xử lý</h3><p className="mt-1 text-xs leading-5 text-slate-500">Thêm tài liệu Word hoặc dán văn bản, sau đó chọn chế độ phù hợp cho bài đang mở.</p></div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <input
            ref={fileInputRef}
            type="file"
            accept=".docx"
            multiple
            className="hidden"
            onChange={(e) => {
              const files = Array.from(e.target.files || []);
              if (files.length > 0) {
                void onUploadFiles(files);
              }
              e.target.value = '';
            }}
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="btn-press min-h-9 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#12489B]/30 focus-visible:ring-offset-2 inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-[#12489B] text-white rounded-lg hover:bg-[#0B2559] whitespace-nowrap"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>
              {activeSession ? 'Tải thêm / Mở nhiều file .docx' : 'Tải file Word (.docx) lên'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setShowPasteCreator((v) => !v)}
            className="btn-press min-h-9 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#12489B]/30 focus-visible:ring-offset-2 inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-lg whitespace-nowrap"
          >
            <FileText className="w-3.5 h-3.5" />
            <span>Dán bài làm trực tiếp</span>
          </button>
        </div>

        {activeSession && (
          <div className="flex flex-wrap items-center gap-2 text-xs">
            {/* Single-Tab vs Multi-Tab Parallel Mode Switcher */}
            <div
              role="group"
              aria-label="Chế độ số tab HIX cho bài này"
              className="inline-flex items-center p-0.5 bg-zinc-100 border border-zinc-200 rounded-lg"
            >
              <button
                type="button"
                disabled={isRunning}
                onClick={() =>
                  onUpdateSessionConfig(activeSession.sessionId, {
                    multiTabEnabled: false,
                  })
                }
                className={`px-2.5 py-1 text-[11px] font-semibold rounded-md transition-colors disabled:opacity-60 ${
                  !activeSession.multiTabEnabled
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-zinc-600 hover:text-slate-900'
                }`}
              >
                1 Tab (Tuần tự)
              </button>
              <button
                type="button"
                disabled={isRunning}
                onClick={() =>
                  onUpdateSessionConfig(activeSession.sessionId, {
                    multiTabEnabled: true,
                    preferredTabId: undefined,
                  })
                }
                className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded-md transition-colors disabled:opacity-60 ${
                  activeSession.multiTabEnabled
                    ? 'bg-[#12489B] text-white shadow-xs'
                    : 'text-zinc-600 hover:text-slate-900'
                }`}
              >
                <Zap className="w-3 h-3" />
                <span>Nhiều Tab (Tăng tốc)</span>
              </button>
            </div>

            {activeSession.multiTabEnabled ? (
              <div className="flex flex-wrap items-center gap-1.5">
                <select
                  value={String(activeSession.maxParallelTabs || 0)}
                  onChange={(e) =>
                    onUpdateSessionConfig(activeSession.sessionId, {
                      maxParallelTabs: Number(e.target.value),
                    })
                  }
                  disabled={isRunning}
                  aria-label="Số tab HIX chạy song song tối đa cho bài này"
                  className="px-2.5 py-1.5 bg-blue-50/70 border border-blue-200 rounded-lg text-xs text-[#0B2559] font-semibold"
                >
                  <option value="0">
                    Chia đều tất cả tab rảnh ({hixTabs.length} tab)
                  </option>
                  {[2, 3, 4, 5, 6].map((n) => (
                    <option key={n} value={String(n)}>
                      Chạy tối đa {n} tab song song
                    </option>
                  ))}
                </select>
                {hixTabs.length <= 1 && onOpenMultipleHixTabs && (
                  <button
                    type="button"
                    disabled={isRunning}
                    onClick={() => onOpenMultipleHixTabs(2)}
                    className="btn-press min-h-9 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#12489B]/30 focus-visible:ring-offset-2 inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 rounded-lg whitespace-nowrap"
                  >
                    <Layers className="w-3 h-3" />
                    <span>+ Mở thêm 2 tab HIX</span>
                  </button>
                )}
              </div>
            ) : (
              hixTabs.length > 0 && (
                <select
                  value={
                    typeof activeSession.preferredTabId === 'number'
                      ? String(activeSession.preferredTabId)
                      : 'auto'
                  }
                  onChange={(e) => {
                    const val = e.target.value;
                    onUpdateSessionConfig(activeSession.sessionId, {
                      preferredTabId: val === 'auto' ? undefined : Number(val),
                    });
                  }}
                  disabled={isRunning}
                  aria-label="Chọn tab HIX Bypass cho bài này"
                  className="px-2.5 py-1.5 bg-zinc-50 border border-zinc-200 rounded-lg text-xs text-slate-800 font-mono"
                >
                  <option value="auto">Tab HIX: Tự động chọn tab rảnh</option>
                  {hixTabs.map((t, idx) => (
                    <option key={t.tabId} value={String(t.tabId)}>
                      Chỉ chạy trên Tab HIX #{idx + 1}
                    </option>
                  ))}
                </select>
              )
            )}

            <select
              value={activeSession.selectedOrderCode}
              onChange={(e) =>
                onUpdateSessionConfig(activeSession.sessionId, {
                  selectedOrderCode: e.target.value,
                })
              }
              disabled={isRunning}
              aria-label="Gắn với đơn hàng"
              className="px-2.5 py-1.5 bg-zinc-50 border border-zinc-200 rounded-lg text-xs text-slate-800"
            >
              <option value="">Không gắn đơn hàng</option>
              {orders
                .filter((o) => o.orderStatus !== 'cancelled')
                .map((ord) => (
                  <option key={ord.id} value={ord.orderCode}>
                    #{ord.orderCode} · {ord.subject}
                  </option>
                ))}
            </select>

            <select
              value={activeSession.maxWordsPerChunk}
              onChange={(e) =>
                onUpdateSessionConfig(activeSession.sessionId, {
                  maxWordsPerChunk: Number(e.target.value),
                })
              }
              disabled={isRunning || completedCount > 0}
              aria-label="Giới hạn từ mỗi lượt HIX Bypass"
              className="px-2.5 py-1.5 bg-zinc-50 border border-zinc-200 rounded-lg text-xs text-slate-800 font-mono"
            >
              <option value={115}>~115 từ/lượt (Free)</option>
              <option value={250}>~250 từ/lượt</option>
              <option value={500}>~500 từ/lượt (Pro)</option>
              <option value={1000}>~1000 từ/lượt</option>
            </select>

            <select
              value={activeSession.hixMode}
              onChange={(e) =>
                onUpdateSessionConfig(activeSession.sessionId, {
                  hixMode: e.target.value as HixBypassMode,
                })
              }
              disabled={isRunning}
              aria-label="Chế độ HIX Bypass"
              className="px-2.5 py-1.5 bg-zinc-50 border border-zinc-200 rounded-lg text-xs text-slate-800"
            >
              <option value="Balanced">Chế độ: Balanced</option>
              <option value="Fast">Chế độ: Fast</option>
              <option value="Aggressive">Chế độ: Aggressive</option>
            </select>

            <select
              value={activeSession.typingSpeed}
              onChange={(e) =>
                onUpdateSessionConfig(activeSession.sessionId, {
                  typingSpeed: e.target.value as TypingSpeedPreset,
                })
              }
              aria-label="Hiệu ứng chạy chữ khi thay thế đoạn"
              title="Chọn nhịp chạy chữ như người đánh máy khi Humanize"
              className="px-2.5 py-1.5 bg-blue-50/70 border border-blue-200 rounded-lg text-xs font-medium text-[#0B2559]"
            >
              {TYPING_SPEED_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  Hiệu ứng gõ: {opt.label}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      {activeSession && (
        <div className="flex flex-col sm:flex-row sm:items-center gap-2.5 pt-2 border-t border-zinc-100">
          <div className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 shrink-0">
            <ShieldCheck className="w-3.5 h-3.5 text-[#12489B]" />
            <span>Từ khóa bắt buộc giữ nguyên:</span>
          </div>
          <input
            type="text"
            value={activeSession.protectedTermsInput}
            onChange={(e) =>
              onUpdateSessionConfig(activeSession.sessionId, {
                protectedTermsInput: e.target.value,
              })
            }
            disabled={isRunning}
            placeholder="VD: VinFast, SPayLater, Porter's Five Forces (tự động bảo vệ trích dẫn (Author, 2023) & số liệu %)"
            className="flex-1 min-w-0 px-3 py-1.5 text-xs bg-zinc-50 border border-zinc-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#12489B]/20 focus:border-[#12489B]"
          />
        </div>
      )}

      <p className="text-xs text-zinc-500 leading-relaxed">
        Quy tắc tách câu an toàn: Hệ thống chỉ copy những câu hoàn chỉnh kết thúc bằng dấu chấm{' '}
        <span className="font-mono font-semibold text-slate-800">(.)</span> và ghép mỗi lượt{' '}
        <span className="font-mono font-semibold text-slate-800">
          tối thiểu {MIN_HIX_CHUNK_WORDS} từ
        </span>{' '}
        đúng yêu cầu của HIX Bypass (có thể chọn nhiều file .docx cùng lúc để mở nhiều tab bài chạy song song).
      </p>

      {showPasteCreator && (
        <form
          onSubmit={(e) => void handlePasteSubmit(e)}
          className="bg-zinc-50 border border-zinc-200 rounded-xl p-4 space-y-3"
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <span className="text-xs font-semibold text-slate-900">
              Tạo nhanh tài liệu Word từ văn bản tiếng Anh
            </span>
            <input
              type="text"
              value={pasteDocTitle}
              onChange={(e) => setPasteDocTitle(e.target.value)}
              placeholder="ten-bai-lam.docx"
              aria-label="Tên tài liệu Word mới" className="min-h-9 w-full sm:w-52 px-3 py-2 text-xs font-mono bg-white border border-slate-200 rounded-lg"
            />
          </div>
          <textarea
            aria-label="Nội dung tài liệu Word mới"
            rows={5}
            value={pasteDocBody}
            onChange={(e) => setPasteDocBody(e.target.value)}
            placeholder="Dán các đoạn văn tiếng Anh học thuật vào đây..."
            className="w-full px-3 py-2 text-sm bg-white border border-zinc-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#12489B]/20 focus:border-[#12489B]"
          />
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowPasteCreator(false)}
              className="btn-press min-h-9 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#12489B]/30 focus-visible:ring-offset-2 px-3 py-1.5 text-xs font-medium text-zinc-600"
            >
              Hủy
            </button>
            <button
              type="submit"
              className="btn-press min-h-9 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#12489B]/30 focus-visible:ring-offset-2 px-3.5 py-1.5 text-xs font-semibold bg-[#12489B] text-white rounded-lg hover:bg-[#0B2559]"
            >
              Thêm vào màn trình chiếu Word
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
