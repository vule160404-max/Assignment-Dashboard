import { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Bot,
  CheckCircle2,
  ClipboardCopy,
  ExternalLink,
  FileCheck2,
  FileText,
  FolderUp,
  GraduationCap,
  Info,
  Loader2,
  Printer,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  UploadCloud,
} from 'lucide-react';
import {
  extractDocumentForIntegrityCheck,
  MAX_CHECKER_TEXT_CHARS,
} from '../../lib/documentExtractor';
import {
  AnalyzedSentence,
  IntegrityAnalysisReport,
  openPrintableIntegrityReport,
  recomputeIntegrityReportWithFilters,
  runIntegrityCheck,
} from '../../lib/integrityCheckerClient';
import type { OrderPrefillData } from '../../lib/sampleSeo';
import { getSafeExternalUrl } from '../../lib/utils';
import { countWords } from '../../lib/wordHumanizer';

export interface ClientIntegrityCheckerViewProps {
  onToast: (msg: string) => void;
  onOpenQuickOrder?: (prefill: OrderPrefillData) => void;
}

type HighlightLayerMode = 'combined' | 'similarity' | 'ai';
type SidebarTab = 'sources' | 'ai_forensics';

function RadialScoreRing({
  percent,
  colorHex,
  label,
}: {
  percent: number;
  colorHex: string;
  label: string;
}) {
  const radius = 35;
  const circumference = 2 * Math.PI * radius;
  const clamped = Math.max(0, Math.min(100, percent));
  const strokeDashoffset = circumference - (clamped / 100) * circumference;

  return (
    <div className="relative w-24 h-24 shrink-0 flex items-center justify-center">
      <svg className="w-24 h-24 -rotate-90" viewBox="0 0 88 88" aria-hidden="true">
        <circle
          cx="44"
          cy="44"
          r={radius}
          fill="none"
          stroke="#F4F4F5"
          strokeWidth="7.5"
        />
        <circle
          cx="44"
          cy="44"
          r={radius}
          fill="none"
          stroke={colorHex}
          strokeWidth="7.5"
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={strokeDashoffset}
          style={{
            transition: 'stroke-dashoffset 280ms cubic-bezier(0.23, 1, 0.32, 1)',
          }}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="text-xl font-extrabold font-mono tabular-nums text-slate-900 leading-none">
          {clamped}%
        </span>
        <span className="text-[9px] font-semibold uppercase tracking-wider text-zinc-500 mt-1">
          {label}
        </span>
      </div>
    </div>
  );
}

function MetricProgressBar({
  label,
  value,
  hint,
  barColor,
}: {
  label: string;
  value: number;
  hint: string;
  barColor: string;
}) {
  const clamped = Math.max(0, Math.min(100, value));
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between text-xs">
        <span className="font-semibold text-slate-800">{label}</span>
        <span className="font-mono font-bold text-slate-900 tabular-nums">
          {clamped}/100
        </span>
      </div>
      <div className="h-2 bg-zinc-100 rounded-full overflow-hidden">
        <div
          className="progress-fill h-full w-full rounded-full"
          style={{
            backgroundColor: barColor,
            transform: `scaleX(${clamped / 100})`,
          }}
        />
      </div>
      <p className="text-[11px] text-zinc-500 leading-relaxed">{hint}</p>
    </div>
  );
}

export function ClientIntegrityCheckerView({
  onToast,
  onOpenQuickOrder,
}: ClientIntegrityCheckerViewProps) {
  const [title, setTitle] = useState('');
  const [textInput, setTextInput] = useState('');
  const [uploadedFileName, setUploadedFileName] = useState('');
  const [uploadedPageCount, setUploadedPageCount] = useState<number | null>(null);
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [excludeReferences, setExcludeReferences] = useState(true);
  const [excludeQuotes, setExcludeQuotes] = useState(true);
  const [loadingFile, setLoadingFile] = useState(false);

  const [analyzing, setAnalyzing] = useState(false);
  const [scanStep, setScanStep] = useState<0 | 1 | 2 | 3>(0);
  const [rawReport, setRawReport] = useState<IntegrityAnalysisReport | null>(null);
  const [layerMode, setLayerMode] = useState<HighlightLayerMode>('combined');
  const [sidebarTab, setSidebarTab] = useState<SidebarTab>('sources');
  const [selectedSentenceId, setSelectedSentenceId] = useState<string | null>(
    null
  );
  const [activeSourceFilterId, setActiveSourceFilterId] = useState<
    number | null
  >(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const inputWords = useMemo(() => countWords(textInput), [textInput]);

  // Instant 0ms client-side recalculation when excludeReferences / excludeQuotes toggles
  const report = useMemo(() => {
    if (!rawReport) return null;
    return recomputeIntegrityReportWithFilters(rawReport, {
      excludeReferences,
      excludeQuotes,
    });
  }, [rawReport, excludeReferences, excludeQuotes]);

  const handleUploadDocument = async (fileList: FileList | null) => {
    const file = fileList?.[0];
    if (!file) return;
    setLoadingFile(true);
    try {
      const extracted = await extractDocumentForIntegrityCheck(file);

      setTextInput(extracted.text);
      setUploadedFileName(file.name);
      setUploadedPageCount(extracted.pageCount ?? null);
      setTitle(file.name.replace(/\.(pdf|docx|txt|md)$/i, ''));
      setRawReport(null);
      setSelectedSentenceId(null);
      setActiveSourceFilterId(null);

      const pageNote = extracted.pageCount
        ? ` (${extracted.pageCount} trang PDF, đã lọc header/footer)`
        : '';
      onToast(
        `Đã nạp ${extracted.wordCount.toLocaleString('vi-VN')} từ từ "${file.name}"${pageNote}.`
      );
    } catch (err) {
      onToast(
        err instanceof Error ? err.message : 'Không thể đọc tệp văn bản.'
      );
    } finally {
      setLoadingFile(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  const handleResetDocument = () => {
    setTitle('');
    setTextInput('');
    setUploadedFileName('');
    setUploadedPageCount(null);
    setRawReport(null);
    setSelectedSentenceId(null);
    setActiveSourceFilterId(null);
  };

  const handleRunScan = async () => {
    const trimmed = textInput.trim();
    if (trimmed.length < 40) {
      onToast('Vui lòng tải lên tệp tài liệu có tối thiểu 40 ký tự để kiểm tra.');
      return;
    }
    if (trimmed.length > MAX_CHECKER_TEXT_CHARS) {
      onToast(
        'Văn bản vượt quá giới hạn 150.000 ký tự. Vui lòng tách chương hoặc liên hệ Zalo 0916045202.'
      );
      return;
    }

    setAnalyzing(true);
    setScanStep(1);
    const t1 = window.setTimeout(() => setScanStep(2), 600);
    const t2 = window.setTimeout(() => setScanStep(3), 1450);

    try {
      const result = await runIntegrityCheck({
        text: trimmed,
        title: title.trim() || 'Tài liệu kiểm tra Đạo văn & AI',
        excludeReferences,
        excludeQuotes,
      });
      setRawReport(result);
      setSelectedSentenceId(null);
      setActiveSourceFilterId(null);
      setSidebarTab(result.sources.length > 0 ? 'sources' : 'ai_forensics');
      onToast(
        `Hoàn tất kiểm tra tham khảo (${result.overallSimilarityPercent}% Trùng lặp · ${result.overallAiPercent}% AI).`
      );
    } catch (err) {
      onToast(
        err instanceof Error
          ? err.message
          : 'Không thể hoàn tất quá trình kiểm tra.'
      );
    } finally {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      setAnalyzing(false);
      setScanStep(0);
    }
  };

  const handlePrintReport = () => {
    if (!report) return;
    const opened = openPrintableIntegrityReport(report);
    if (!opened) {
      onToast(
        'Trình duyệt đang chặn cửa sổ bật lên (Pop-up). Hãy cho phép mở tab in.'
      );
    }
  };

  const buildDiagnosticSummaryText = (r: IntegrityAnalysisReport) =>
    `[AssignTrack ${r.reportId}] Bài "${r.title}" (${r.totalWords.toLocaleString(
      'vi-VN'
    )} từ) · Trùng lặp tham khảo: ${r.overallSimilarityPercent}% · Xác suất AI tham khảo: ${
      r.overallAiPercent
    }% (${r.forensics.highAiSentenceCount} câu dấu hiệu AI cao). Nhờ Admin hỗ trợ kiểm tra Turnitin No-Repository chính hãng / tư vấn hiệu đính học thuật.`;

  const handlePrimaryOrderAction = () => {
    if (!report) return;
    const hasElevatedRisk =
      report.overallSimilarityPercent >= 15 || report.overallAiPercent >= 30;
    const prefill: OrderPrefillData = {
      serviceType: hasElevatedRisk
        ? 'Giảm đạo văn & Paraphrase chuẩn học thuật'
        : 'Kiểm tra Turnitin No-Repository & Hiệu đính Rubric',
      topic: report.title,
      wordCount: String(report.totalWords),
      sourceBadge: `Mã quét ${report.reportId}`,
      notes: buildDiagnosticSummaryText(report),
    };

    if (onOpenQuickOrder) {
      onOpenQuickOrder(prefill);
      return;
    }

    const summary = buildDiagnosticSummaryText(report);
    void navigator.clipboard?.writeText(summary).catch(() => undefined);
    onToast(
      'Đã đính kèm thông tin tóm tắt chẩn đoán. Đang chuyển đến biểu mẫu đặt dịch vụ...'
    );
    const targetUrl = `/dat-bai?order=1&topic=${encodeURIComponent(
      report.title
    )}&words=${report.totalWords}`;
    window.location.assign(targetUrl);
  };

  const handleCopyDiagnosticAndOpenZalo = async () => {
    if (!report) return;
    const summary = buildDiagnosticSummaryText(report);
    try {
      await navigator.clipboard.writeText(summary);
      onToast(
        'Đã sao chép tóm tắt chẩn đoán vào Clipboard. Bạn chỉ cần dán (Ctrl+V) vào khung chat Zalo 0916045202.'
      );
    } catch {
      onToast('Đang mở Zalo hỗ trợ xuất báo cáo Turnitin No-Repository...');
    }
    window.open('https://zalo.me/0916045202', '_blank', 'noopener,noreferrer');
  };

  const paragraphsGrouped = useMemo(() => {
    if (!report) return [];
    const map = new Map<number, AnalyzedSentence[]>();
    for (const s of report.sentences) {
      const arr = map.get(s.paragraphIndex) || [];
      arr.push(s);
      map.set(s.paragraphIndex, arr);
    }
    return Array.from(map.entries())
      .sort(([a], [b]) => a - b)
      .map(([, list]) => list);
  }, [report]);

  const sourceColorMap = useMemo(() => {
    if (!report) return new Map<number, string>();
    return new Map(report.sources.map((s) => [s.id, s.badgeColor]));
  }, [report]);

  const selectedSentence = useMemo(() => {
    if (!report || !selectedSentenceId) return null;
    return report.sentences.find((s) => s.id === selectedSentenceId) || null;
  }, [report, selectedSentenceId]);

  const simStatusMeta = useMemo(() => {
    const score = report?.overallSimilarityPercent ?? 0;
    if (score >= 25) {
      return {
        color: '#DC2626',
        badge: 'Mức trùng lặp Cao',
        badgeCls: 'bg-rose-50 text-rose-700 border-rose-200',
      };
    }
    if (score >= 15) {
      return {
        color: '#D97706',
        badge: 'Trùng lặp Trung bình',
        badgeCls: 'bg-amber-50 text-amber-800 border-amber-200',
      };
    }
    return {
      color: '#16A34A',
      badge: 'Mức trùng lặp Thấp',
      badgeCls: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    };
  }, [report?.overallSimilarityPercent]);

  const aiStatusMeta = useMemo(() => {
    const score = report?.overallAiPercent ?? 0;
    if (score >= 60) {
      return {
        color: '#D97706',
        badge: 'Dấu hiệu AI Cao',
        badgeCls: 'bg-amber-50 text-amber-800 border-amber-200',
      };
    }
    if (score >= 30) {
      return {
        color: '#7C3AED',
        badge: 'Pha trộn Người & AI',
        badgeCls: 'bg-violet-50 text-violet-700 border-violet-200',
      };
    }
    return {
      color: '#16A34A',
      badge: 'Văn phong Tự nhiên',
      badgeCls: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    };
  }, [report?.overallAiPercent]);

  const hasElevatedRisk = Boolean(
    report &&
      (report.overallSimilarityPercent >= 15 || report.overallAiPercent >= 30)
  );

  const scanStepsMeta = [
    { step: 1, label: 'Tách câu & lọc trích dẫn học thuật' },
    { step: 2, label: 'Đối chiếu nguồn mở Crossref / OpenAlex' },
    { step: 3, label: 'Phân tích thống kê AI Forensics' },
  ];

  return (
    <div className="space-y-5">
      {/* Single Compact Reference Notice Bar */}
      <div
        role="note"
        className="bg-white border border-slate-200/90 rounded-2xl px-4 py-3 sm:px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-[0_2px_10px_rgba(15,23,42,0.03)]"
      >
        <div className="flex items-start sm:items-center gap-3 min-w-0">
          <span className="w-8 h-8 rounded-xl bg-amber-50 border border-amber-200/80 flex items-center justify-center text-amber-700 shrink-0">
            <Info className="w-4 h-4" />
          </span>
          <p className="text-xs text-slate-600 leading-relaxed">
            <strong className="font-bold text-slate-900">
              Phân tích tham khảo sơ bộ (không phải Turnitin):
            </strong>{' '}
            Đối chiếu trên nguồn học thuật mở &amp; thống kê ngôn ngữ, không lưu tệp của bạn. Kết quả chỉ mang tính tham khảo trước khi kiểm tra bằng Turnitin chính thức của trường.
          </p>
        </div>

        <a
          href="https://zalo.me/0916045202"
          target="_blank"
          rel="noopener noreferrer"
          className="btn-press inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#0B2559] hover:bg-[#12489B] text-white text-xs font-semibold shrink-0 transition-colors"
        >
          <span>Quét Turnitin gốc qua Zalo</span>
          <ExternalLink className="w-3.5 h-3.5 text-sky-300" />
        </a>
      </div>

      {/* Balanced 12-Col Studio Layout (File-Only Upload Studio + Master Writer Assurance Rail when idle) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <section
          className={`${
            report ? 'lg:col-span-12' : 'lg:col-span-8'
          } bg-white border border-slate-200/90 rounded-2xl overflow-hidden shadow-[0_8px_28px_rgba(15,23,42,0.04)]`}
        >
          {/* Studio Top Toolbar (File-Only Guardrail Compliant) */}
          <div className="px-5 py-3.5 sm:px-6 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3 bg-slate-50/50">
            <div className="inline-flex items-center gap-2 text-xs font-bold text-[#0B2559]">
              <span className="w-7 h-7 rounded-lg bg-blue-50 border border-blue-100 flex items-center justify-center text-[#12489B] shrink-0">
                <UploadCloud className="w-3.5 h-3.5" />
              </span>
              <span>
                Tải tệp kiểm định (.pdf, .docx, .txt, .md)
              </span>
            </div>

            <div className="flex items-center gap-2.5">
              <span className="px-2.5 py-1 rounded-lg bg-white border border-slate-200/80 text-[11px] font-mono font-medium text-slate-600 tabular-nums">
                {inputWords.toLocaleString('vi-VN')} từ ·{' '}
                {textInput.length.toLocaleString('vi-VN')}/150.000 ký tự
              </span>
              {uploadedFileName && (
                <button
                  type="button"
                  disabled={analyzing}
                  onClick={handleResetDocument}
                  className="btn-press inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-slate-600 hover:text-slate-900 bg-slate-100 hover:bg-slate-200/80 rounded-lg shrink-0 transition-colors"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>Đặt lại</span>
                </button>
              )}
            </div>
          </div>

          {/* Workspace Body: Strictly File Upload / Drag-Drop / Ctrl+V File Paste */}
          <div
            tabIndex={0}
            aria-label="Vùng tải tệp kiểm tra đạo văn và AI"
            className="p-5 sm:p-6 space-y-5 focus:outline-none"
            onPaste={(e) => {
              const pastedFiles = e.clipboardData?.files;
              if (pastedFiles && pastedFiles.length > 0) {
                e.preventDefault();
                void handleUploadDocument(pastedFiles);
              } else if (e.clipboardData?.getData('text/plain')) {
                e.preventDefault();
                onToast(
                  'Công cụ chỉ nhận tệp tài liệu (.pdf, .docx, .txt, .md). Hãy sao chép tệp từ máy tính rồi nhấn Ctrl+V hoặc kéo thả tệp vào khung.'
                );
              }
            }}
          >
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDraggingFile(true);
              }}
              onDragLeave={() => setIsDraggingFile(false)}
              onDrop={(e) => {
                e.preventDefault();
                setIsDraggingFile(false);
                void handleUploadDocument(e.dataTransfer.files);
              }}
              onClick={() => {
                if (!loadingFile && !analyzing) {
                  fileInputRef.current?.click();
                }
              }}
              className={`rounded-2xl border border-dashed px-6 py-8 sm:py-10 flex flex-col items-center justify-center text-center gap-3.5 cursor-pointer transition-colors duration-150 ${
                isDraggingFile
                  ? 'border-[#12489B] bg-blue-50/60'
                  : uploadedFileName
                  ? 'border-emerald-300 bg-emerald-50/30 hover:border-emerald-400'
                  : 'border-slate-300/90 bg-slate-50/50 hover:border-[#12489B]/60 hover:bg-slate-50'
              }`}
            >
              <input
                ref={fileInputRef}
                type="file"
                accept=".pdf,.docx,.txt,.md,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain,text/markdown"
                className="hidden"
                onChange={(e) => void handleUploadDocument(e.target.files)}
              />

              <div
                className={`w-12 h-12 rounded-2xl border flex items-center justify-center ${
                  uploadedFileName
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-600'
                    : 'bg-white border-slate-200/90 text-[#0B2559] shadow-2xs'
                }`}
              >
                {loadingFile ? (
                  <Loader2 className="w-5 h-5 animate-spin text-[#12489B]" />
                ) : uploadedFileName ? (
                  <FileCheck2 className="w-5 h-5" />
                ) : (
                  <UploadCloud className="w-5 h-5" />
                )}
              </div>

              {uploadedFileName ? (
                <div className="space-y-1 max-w-lg">
                  <p className="text-sm font-bold text-slate-900 break-all">
                    {uploadedFileName}
                  </p>
                  <p className="text-xs font-mono text-emerald-700 tabular-nums">
                    Đã nạp {inputWords.toLocaleString('vi-VN')} từ
                    {uploadedPageCount ? ` · ${uploadedPageCount} trang PDF` : ''} · Sẵn sàng quét kiểm định
                  </p>
                </div>
              ) : (
                <div className="space-y-1.5 max-w-lg">
                  <p className="text-sm font-bold text-slate-900">
                    Kéo thả tệp bài luận vào đây hoặc bấm để chọn tệp từ máy tính
                  </p>
                  <p className="text-xs text-slate-500 leading-relaxed flex flex-wrap items-center justify-center gap-1">
                    <span>Hỗ trợ dán tệp</span>
                    <kbd className="px-1.5 py-0.5 text-[10.5px] font-mono font-semibold bg-white border border-slate-200 rounded text-slate-700">
                      Ctrl + V
                    </kbd>
                    <span>
                      · Định dạng .pdf, .docx, .txt, .md (tối đa 15 MB / 150.000 ký tự)
                    </span>
                  </p>
                  <p className="text-[11px] text-slate-400">
                    Tự động khử số trang PDF và nối từ gạch ngang cuối dòng chuẩn LaTeX/Overleaf. Với bài chia 2 cột phức tạp, khuyến nghị ưu tiên bản .docx gốc.
                  </p>
                </div>
              )}

              <button
                type="button"
                disabled={loadingFile || analyzing}
                onClick={(e) => {
                  e.stopPropagation();
                  fileInputRef.current?.click();
                }}
                className="btn-press inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-white text-slate-900 border border-slate-200 hover:border-[#12489B] hover:text-[#12489B] rounded-xl shadow-2xs disabled:opacity-50 transition-colors"
              >
                <FolderUp className="w-3.5 h-3.5 text-[#12489B]" />
                <span>
                  {uploadedFileName ? 'Đổi tệp tài liệu khác' : 'Chọn tệp (.pdf, .docx, .txt, .md)'}
                </span>
              </button>
            </div>

            {/* Filter Options + Primary Action Bar */}
            <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-4">
              <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-slate-600">
                <label className="inline-flex items-center gap-2 cursor-pointer select-none hover:text-slate-900">
                  <input
                    type="checkbox"
                    checked={excludeReferences}
                    onChange={(e) => setExcludeReferences(e.target.checked)}
                    className="w-4 h-4 rounded border-slate-300 text-[#0B2559] focus:ring-[#12489B]"
                  />
                  <span>Loại trừ mục References</span>
                </label>

                <label className="inline-flex items-center gap-2 cursor-pointer select-none hover:text-slate-900">
                  <input
                    type="checkbox"
                    checked={excludeQuotes}
                    onChange={(e) => setExcludeQuotes(e.target.checked)}
                    className="w-4 h-4 rounded border-slate-300 text-[#0B2559] focus:ring-[#12489B]"
                  />
                  <span>Loại trừ trích dẫn ngoặc kép / nháy đơn</span>
                </label>
              </div>

              <button
                type="button"
                disabled={analyzing || loadingFile || textInput.trim().length < 40}
                onClick={() => void handleRunScan()}
                className="btn-press inline-flex items-center justify-center gap-2 px-5 py-2.5 text-xs sm:text-sm font-semibold bg-[#0B2559] hover:bg-[#12489B] text-white rounded-xl disabled:opacity-40 shadow-xs min-w-[220px] transition-colors"
              >
                {analyzing ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Đang phân tích từng câu...</span>
                  </>
                ) : (
                  <>
                    <FileCheck2 className="w-4 h-4" />
                    <span>Quét Đạo văn &amp; Kiểm định AI</span>
                  </>
                )}
              </button>
            </div>

            {/* Live 3-Step Scanning Progress Strip */}
            {analyzing && (
              <div className="popover-enter bg-slate-50 border border-slate-200/90 rounded-xl p-3 grid grid-cols-1 sm:grid-cols-3 gap-2">
                {scanStepsMeta.map((item) => {
                  const isDone = scanStep > item.step;
                  const isCurrent = scanStep === item.step;
                  return (
                    <div
                      key={item.step}
                      className={`flex items-center gap-2 text-xs px-3 py-2 rounded-lg border ${
                        isCurrent
                          ? 'bg-white border-[#12489B]/40 text-[#0B2559] font-semibold shadow-2xs'
                          : isDone
                          ? 'bg-emerald-50/70 border-emerald-200 text-emerald-800 font-medium'
                          : 'bg-white/60 border-slate-200/70 text-slate-500'
                      }`}
                    >
                      {isDone ? (
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                      ) : isCurrent ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0 text-[#12489B]" />
                      ) : (
                        <span className="w-4 h-4 rounded-full bg-slate-200 text-[10px] font-mono flex items-center justify-center shrink-0">
                          {item.step}
                        </span>
                      )}
                      <span className="truncate">{item.label}</span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </section>

        {/* Right 4-Col Master Writer Assurance Rail (Shown when idle before report runs) */}
        {!report && (
          <aside className="lg:col-span-4 space-y-4">
            <div className="rounded-2xl bg-white border border-slate-200/90 p-5 space-y-4 shadow-[0_4px_20px_rgba(15,23,42,0.03)]">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold uppercase tracking-wider text-[#0B2559]">
                  Đội ngũ Thạc sĩ đa ngành
                </span>
                <GraduationCap className="w-4 h-4 text-[#12489B] shrink-0" />
              </div>

              <div className="space-y-3">
                {[
                  {
                    code: '01',
                    title: '100% Người thật trực tiếp biên soạn',
                    desc: 'Thực hiện bởi Thạc sĩ & Nghiên cứu sinh chuyên ngành · tuyệt đối không giao bài AI sinh tự động.',
                  },
                  {
                    code: '02',
                    title: 'Đa dạng mọi khối ngành học thuật',
                    desc: 'Kinh tế, Tài chính, Quản trị - Marketing, CNTT & Dữ liệu (SPSS/R/SmartPLS), Luật, Giáo dục & Kỹ thuật.',
                  },
                  {
                    code: '03',
                    title: 'Văn phong chuẩn Rubric · Trích dẫn DOI thật',
                    desc: 'Lập luận phản biện sâu sắc, trích dẫn chuẩn APA/Harvard/IEEE/Vancouver đạt chuẩn tự nhiên.',
                  },
                ].map((item) => (
                  <div
                    key={item.code}
                    className="flex items-start gap-3 pb-3 last:pb-0 border-b last:border-b-0 border-slate-100"
                  >
                    <span className="w-6 h-6 rounded-md bg-slate-100 text-[#0B2559] font-mono text-[11px] font-bold flex items-center justify-center shrink-0 mt-0.5">
                      {item.code}
                    </span>
                    <div className="space-y-0.5">
                      <div className="text-xs font-bold text-slate-900">
                        {item.title}
                      </div>
                      <p className="text-[11.5px] text-slate-500 leading-relaxed">
                        {item.desc}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="rounded-2xl bg-[#081C44] text-white p-5 space-y-3 border border-white/10">
              <div className="inline-flex items-center gap-1.5 text-[10.5px] font-bold uppercase tracking-wider text-amber-300">
                <Bot className="w-3.5 h-3.5" />
                <span>Turnitin No-Repository</span>
              </div>
              <h3 className="text-sm font-bold leading-snug">
                Cần báo cáo Turnitin chính thức giống hệt giảng viên?
              </h3>
              <p className="text-xs text-slate-300 leading-relaxed">
                Hỗ trợ xuất 02 file báo cáo gốc (Similarity + AI Writing) trên tài khoản No-Repository · tuyệt đối không lưu bài vào kho trường.
              </p>
              <a
                href="https://zalo.me/0916045202"
                target="_blank"
                rel="noopener noreferrer"
                className="btn-press w-full inline-flex items-center justify-center gap-1.5 py-2.5 px-4 rounded-xl bg-white text-[#081C44] hover:bg-sky-50 text-xs font-bold transition-colors"
              >
                <span>Nhận báo cáo sau 5 phút qua Zalo</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </div>
          </aside>
        )}
      </div>

      {/* Dual Integrity Studio Report */}
      {report && (
        <div className="surface-enter space-y-5">
          {/* Report Top Reference Disclaimer Ribbon */}
          <div className="bg-slate-900 text-slate-100 rounded-2xl px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 shadow-sm">
            <div className="flex items-center gap-2.5 text-xs">
              <Info className="w-4 h-4 text-amber-400 shrink-0" />
              <span>
                <strong className="text-amber-300">Báo cáo tham khảo sơ bộ:</strong>{' '}
                Các chỉ số bên dưới được ước tính từ nguồn học thuật mở và thống kê ngôn ngữ, không thay thế báo cáo Turnitin bản quyền của nhà trường.
              </span>
            </div>
            <span className="font-mono text-[11px] text-slate-400 tabular-nums shrink-0">
              ID: {report.reportId}
            </span>
          </div>

          {/* Executive Summary Strip */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {/* Card 1: Similarity Index */}
            <div className="bg-white border border-zinc-200/90 rounded-2xl p-5 flex items-center gap-4 shadow-[0_4px_16px_rgb(15,23,42,0.03)]">
              <RadialScoreRing
                percent={report.overallSimilarityPercent}
                colorHex={simStatusMeta.color}
                label="Similarity"
              />
              <div className="min-w-0 space-y-1.5">
                <div className="flex items-center gap-1.5">
                  <span className="text-xs font-bold text-slate-900">
                    Trùng lặp (Tham khảo)
                  </span>
                </div>
                <span
                  className={`inline-block text-[11px] font-semibold px-2.5 py-0.5 rounded-full border ${simStatusMeta.badgeCls}`}
                >
                  {simStatusMeta.badge}
                </span>
                <div className="text-[11px] text-zinc-500 font-mono tabular-nums">
                  Học thuật: {report.publicationsSimilarityPercent}% · Web:{' '}
                  {report.internetSimilarityPercent}%
                </div>
              </div>
            </div>

            {/* Card 2: AI Probability */}
            <div className="bg-white border border-zinc-200/90 rounded-2xl p-5 flex items-center gap-4 shadow-[0_4px_16px_rgb(15,23,42,0.03)]">
              <RadialScoreRing
                percent={report.overallAiPercent}
                colorHex={aiStatusMeta.color}
                label="AI Score"
              />
              <div className="min-w-0 space-y-1.5">
                <div className="text-xs font-bold text-slate-900">
                  Xác suất AI (Tham khảo)
                </div>
                <span
                  className={`inline-block text-[11px] font-semibold px-2.5 py-0.5 rounded-full border ${aiStatusMeta.badgeCls}`}
                >
                  {aiStatusMeta.badge}
                </span>
                <div className="text-[11px] text-zinc-500 font-mono tabular-nums">
                  {report.forensics.highAiSentenceCount} AI cao ·{' '}
                  {report.forensics.mixedAiSentenceCount} pha trộn ·{' '}
                  {report.forensics.humanSentenceCount} tự nhiên
                </div>
              </div>
            </div>

            {/* Card 3: Report Meta & Print PDF */}
            <div className="bg-white border border-zinc-200/90 rounded-2xl p-5 flex flex-col justify-between gap-3.5 shadow-[0_4px_16px_rgb(15,23,42,0.03)]">
              <div className="space-y-1">
                <div className="flex items-center justify-between text-[11px] text-zinc-500">
                  <span>Quy mô đang tính điểm</span>
                  <span className="font-mono tabular-nums">
                    {new Date(report.analyzedAt).toLocaleTimeString('vi-VN')}
                  </span>
                </div>
                <div className="text-sm font-bold text-slate-900 font-mono tabular-nums">
                  {report.analyzedWords.toLocaleString('vi-VN')} /{' '}
                  {report.totalWords.toLocaleString('vi-VN')} từ
                </div>
                <div className="text-[11px] text-zinc-500">
                  {report.totalSentences} câu · {report.sources.length} nguồn đối chiếu khớp
                </div>
              </div>

              <button
                type="button"
                onClick={handlePrintReport}
                className="btn-press w-full py-2.5 px-3.5 text-xs font-semibold bg-slate-900 text-white hover:bg-slate-800 rounded-xl inline-flex items-center justify-center gap-1.5 transition-colors"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>In / Xuất Báo cáo PDF (Tham khảo)</span>
              </button>
            </div>
          </div>

          {/* Post-Scan Diagnostic Action Card (Contextual Conversion Funnel) */}
          <div
            className={`rounded-2xl border p-5 sm:p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-5 shadow-[0_6px_24px_rgba(11,37,89,0.05)] ${
              hasElevatedRisk
                ? 'bg-gradient-to-r from-[#0B2559] to-[#12489B] text-white border-[#12489B]'
                : 'bg-white text-slate-900 border-blue-200/90'
            }`}
          >
            <div className="space-y-2 max-w-2xl">
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold uppercase tracking-wider ${
                    hasElevatedRisk
                      ? 'bg-amber-400/20 text-amber-200 border border-amber-300/30'
                      : 'bg-blue-50 text-[#12489B] border border-blue-200'
                  }`}
                >
                  {hasElevatedRisk ? (
                    <Sparkles className="w-3.5 h-3.5" />
                  ) : (
                    <ShieldCheck className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {hasElevatedRisk
                      ? 'Khuyến nghị rà soát học thuật trước khi nộp'
                      : 'Chỉ số sơ bộ ổn định trên nguồn mở'}
                  </span>
                </span>
                <span
                  className={`text-xs font-mono tabular-nums ${
                    hasElevatedRisk ? 'text-blue-100' : 'text-slate-500'
                  }`}
                >
                  "{report.title}" · {report.totalWords.toLocaleString('vi-VN')} từ ·{' '}
                  {report.overallSimilarityPercent}% Trùng lặp · {report.overallAiPercent}% AI
                </span>
              </div>

              <h3
                className={`text-sm sm:text-base font-bold leading-snug ${
                  hasElevatedRisk ? 'text-white' : 'text-[#0B2559]'
                }`}
              >
                {hasElevatedRisk
                  ? 'Cần kiểm tra lại bằng Turnitin gốc hoặc biên tập giảm tỷ lệ AI / Paraphrase học thuật?'
                  : 'Muốn xuất thêm 02 báo cáo Turnitin No-Repository chính thức trước giờ nộp lên trường?'}
              </h3>
              <p
                className={`text-xs leading-relaxed ${
                  hasElevatedRisk ? 'text-blue-100/90' : 'text-slate-600'
                }`}
              >
                {hasElevatedRisk
                  ? `Phát hiện ${report.forensics.highAiSentenceCount} câu có dấu hiệu cấu trúc AI cao và ${report.sources.length} nguồn mở liên quan. Hệ thống tuyệt đối không tự lưu file bài làm của bạn; bấm bên dưới để điền sẵn thông tin số từ sang phiếu tư vấn hoặc gửi Zalo.`
                  : 'Công cụ miễn phí chỉ đối chiếu trên dữ liệu học thuật mở (không bao gồm kho bài nộp nội bộ trường). Bạn có thể đặt xuất báo cáo Turnitin No-Repository chính hãng trong 5 phút để an tâm tuyệt đối.'}
              </p>
            </div>

            <div className="flex flex-col sm:flex-row lg:flex-col xl:flex-row items-stretch sm:items-center gap-2.5 shrink-0">
              <button
                type="button"
                onClick={handlePrimaryOrderAction}
                className={`btn-press inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-xs font-bold transition-colors ${
                  hasElevatedRisk
                    ? 'bg-[#F5B700] hover:bg-amber-400 text-[#0B2559] shadow-xs'
                    : 'bg-[#0B2559] hover:bg-[#12489B] text-white shadow-xs'
                }`}
              >
                <span>
                  {hasElevatedRisk
                    ? 'Nhận báo giá Giảm AI & Hiệu đính'
                    : 'Đặt kiểm tra & Hiệu đính Rubric'}
                </span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>

              <button
                type="button"
                onClick={() => void handleCopyDiagnosticAndOpenZalo()}
                className={`btn-press inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl text-xs font-semibold border transition-colors ${
                  hasElevatedRisk
                    ? 'bg-white/10 hover:bg-white/20 text-white border-white/20'
                    : 'bg-slate-50 hover:bg-blue-50 text-[#0B2559] border-slate-200 hover:border-blue-200'
                }`}
              >
                <ClipboardCopy className="w-3.5 h-3.5" />
                <span>Sao chép chẩn đoán · Mở Zalo Turnitin</span>
              </button>
            </div>
          </div>

          {/* Layer Filter Bar + Instant 0ms Exclusion Toggles */}
          <div className="bg-white border border-zinc-200/90 rounded-2xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 shadow-2xs">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-xs font-semibold text-zinc-500 mr-1.5">
                Lớp hiển thị:
              </span>
              {(
                [
                  { key: 'combined', label: 'Kết hợp (Đạo văn + AI)' },
                  { key: 'similarity', label: 'Chỉ lớp Đạo văn' },
                  { key: 'ai', label: 'Chỉ lớp AI Detection' },
                ] as { key: HighlightLayerMode; label: string }[]
              ).map((opt) => (
                <button
                  key={opt.key}
                  type="button"
                  onClick={() => setLayerMode(opt.key)}
                  className={`btn-press px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors ${
                    layerMode === opt.key
                      ? 'bg-[#12489B] text-white shadow-2xs'
                      : 'bg-zinc-100 text-zinc-700 hover:bg-zinc-200/80'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-4 text-[11px] text-zinc-600">
              <label className="inline-flex items-center gap-1.5 cursor-pointer select-none font-medium text-slate-700">
                <input
                  type="checkbox"
                  checked={excludeReferences}
                  onChange={(e) => setExcludeReferences(e.target.checked)}
                  className="w-3.5 h-3.5 rounded border-slate-300 text-[#0B2559] focus:ring-[#12489B]"
                />
                <span>Loại trừ References</span>
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer select-none font-medium text-slate-700">
                <input
                  type="checkbox"
                  checked={excludeQuotes}
                  onChange={(e) => setExcludeQuotes(e.target.checked)}
                  className="w-3.5 h-3.5 rounded border-slate-300 text-[#0B2559] focus:ring-[#12489B]"
                />
                <span>Loại trừ trích dẫn</span>
              </label>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-rose-500/25 border border-rose-500" />
                Trùng nguồn
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-amber-300/60 border border-amber-500" />
                AI cao (&ge;65%)
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-violet-200/75 border border-violet-400" />
                Pha trộn (38-64%)
              </span>
            </div>
          </div>

          {/* 2-Column Studio Grid: Highlighted Document (Left 7) + Sticky Inspector Sidebar (Right 5) */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            {/* LEFT: Interactive Highlighted A4 Document Viewer */}
            <div className="lg:col-span-7 bg-white border border-zinc-200/90 rounded-2xl p-6 sm:p-9 shadow-[0_6px_24px_rgb(15,23,42,0.03)] space-y-5">
              <div className="flex items-center justify-between gap-3 pb-4 border-b border-zinc-100">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-8 h-8 rounded-lg bg-blue-50 flex items-center justify-center text-[#12489B] shrink-0">
                    <FileText className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <h2 className="text-sm font-bold text-slate-900 truncate">
                      {report.title}
                    </h2>
                    <p className="text-[11px] text-zinc-500">
                      Bấm vào từng câu bất kỳ để xem chi tiết phân tích bên cột phải
                    </p>
                  </div>
                </div>
                {activeSourceFilterId !== null && (
                  <button
                    type="button"
                    onClick={() => setActiveSourceFilterId(null)}
                    className="btn-press px-2.5 py-1 text-[11px] font-semibold bg-blue-50 text-[#12489B] border border-blue-200 rounded-lg shrink-0"
                  >
                    Đang lọc Nguồn #{activeSourceFilterId} · Bỏ lọc
                  </button>
                )}
              </div>

              <div className="space-y-4 text-[14px] leading-[1.85] text-slate-900">
                {paragraphsGrouped.map((sents, pIdx) => (
                  <p key={pIdx}>
                    {sents.map((s) => {
                      const isExcluded =
                        s.isExcludedReference || s.isExcludedQuote;
                      const isSelected = selectedSentenceId === s.id;
                      const showSim =
                        !isExcluded &&
                        (layerMode === 'combined' ||
                          layerMode === 'similarity') &&
                        s.matchedSourceId !== null &&
                        (activeSourceFilterId === null ||
                          activeSourceFilterId === s.matchedSourceId);
                      const showAi =
                        (layerMode === 'combined' || layerMode === 'ai') &&
                        !isExcluded &&
                        (s.aiLevel === 'ai_high' || s.aiLevel === 'mixed');

                      const srcColor =
                        s.matchedSourceId !== null
                          ? sourceColorMap.get(s.matchedSourceId) || '#DC2626'
                          : '#DC2626';

                      let inlineStyle: React.CSSProperties | undefined;
                      let extraCls =
                        'rounded px-0.5 py-0.5 transition-colors duration-150 cursor-pointer ';

                      if (isExcluded) {
                        extraCls += 'text-zinc-400 italic';
                      } else if (showSim) {
                        inlineStyle = {
                          backgroundColor: `${srcColor}18`,
                          borderBottom: `2px solid ${srcColor}`,
                        };
                      } else if (showAi) {
                        extraCls +=
                          s.aiLevel === 'ai_high'
                            ? 'bg-amber-100/90 border-b-2 border-amber-500'
                            : 'bg-violet-100/75 border-b border-violet-400';
                      } else {
                        extraCls += 'hover:bg-zinc-100/80';
                      }

                      if (isSelected) {
                        extraCls += ' ring-2 ring-[#12489B]';
                      }

                      return (
                        <span key={s.id}>
                          <span
                            onClick={() => setSelectedSentenceId(s.id)}
                            style={inlineStyle}
                            className={extraCls}
                            title={
                              isExcluded
                                ? 'Đã loại trừ khỏi tỷ lệ kiểm tra'
                                : `AI (tham khảo): ${s.aiProbability}%${
                                    s.matchedSourceId !== null
                                      ? ` · Trùng Nguồn #${s.matchedSourceId} (${s.matchSimilarity}%)`
                                      : ''
                                  }`
                            }
                          >
                            {showSim && s.matchedSourceId !== null && (
                              <sup
                                style={{ backgroundColor: srcColor }}
                                className="text-white text-[9px] font-bold px-1 py-0.2 rounded mr-1 select-none"
                              >
                                {s.matchedSourceId}
                              </sup>
                            )}
                            {s.text}
                          </span>{' '}
                        </span>
                      );
                    })}
                  </p>
                ))}
              </div>
            </div>

            {/* RIGHT: Sticky Inspector Sidebar (Sources & AI Forensics) */}
            <div className="lg:col-span-5 lg:sticky lg:top-20 space-y-4">
              {selectedSentence && (
                <div className="popover-enter bg-white border border-blue-200 rounded-2xl p-4 shadow-2xs space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-[#12489B]">
                      Phân tích chi tiết câu đang chọn
                    </span>
                    <button
                      type="button"
                      onClick={() => setSelectedSentenceId(null)}
                      className="text-[11px] font-medium text-zinc-400 hover:text-zinc-700"
                    >
                      Đóng
                    </button>
                  </div>
                  <p className="text-xs text-slate-800 bg-zinc-50 border border-zinc-200/80 rounded-xl p-3 leading-relaxed">
                    "{selectedSentence.text}"
                  </p>
                  {selectedSentence.isExcludedReference ||
                  selectedSentence.isExcludedQuote ? (
                    <p className="text-xs text-zinc-500 italic">
                      Câu này nằm trong phần{' '}
                      {selectedSentence.isExcludedReference
                        ? 'Tài liệu tham khảo (References)'
                        : 'Trích dẫn trực tiếp trong ngoặc'}{' '}
                      nên đã được loại trừ theo bộ lọc hiện tại.
                    </p>
                  ) : (
                    <div className="space-y-1.5 text-xs">
                      <div className="flex items-center justify-between">
                        <span className="text-zinc-600">
                          Xác suất AI (tham khảo):
                        </span>
                        <span className="font-mono font-bold text-slate-900 tabular-nums">
                          {selectedSentence.aiProbability}%
                        </span>
                      </div>
                      {selectedSentence.matchedSourceId !== null && (
                        <div className="flex items-center justify-between">
                          <span className="text-zinc-600">Nguồn đối chiếu:</span>
                          <span className="font-mono font-bold text-rose-600 tabular-nums">
                            Nguồn #{selectedSentence.matchedSourceId} (
                            {selectedSentence.matchSimilarity}%)
                          </span>
                        </div>
                      )}
                      <ul className="list-disc pl-4 text-[11px] text-zinc-600 space-y-1 pt-1">
                        {selectedSentence.aiReasons.map((reason, rIdx) => (
                          <li key={rIdx}>{reason}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}

              {/* Sidebar Tabs */}
              <div className="bg-white border border-zinc-200/90 rounded-2xl overflow-hidden shadow-[0_4px_16px_rgb(15,23,42,0.03)]">
                <div className="p-1.5 bg-zinc-100/80 border-b border-zinc-200 grid grid-cols-2 gap-1">
                  <button
                    type="button"
                    onClick={() => setSidebarTab('sources')}
                    className={`btn-press py-2 px-3 text-xs font-semibold rounded-xl flex items-center justify-center gap-1.5 transition-colors ${
                      sidebarTab === 'sources'
                        ? 'bg-white text-[#12489B] shadow-2xs'
                        : 'text-zinc-600 hover:text-slate-900'
                    }`}
                  >
                    <AlertTriangle className="w-3.5 h-3.5" />
                    <span>Nguồn trùng ({report.sources.length})</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setSidebarTab('ai_forensics')}
                    className={`btn-press py-2 px-3 text-xs font-semibold rounded-xl flex items-center justify-center gap-1.5 transition-colors ${
                      sidebarTab === 'ai_forensics'
                        ? 'bg-white text-[#12489B] shadow-2xs'
                        : 'text-zinc-600 hover:text-slate-900'
                    }`}
                  >
                    <Bot className="w-3.5 h-3.5" />
                    <span>Phân tích AI ({report.overallAiPercent}%)</span>
                  </button>
                </div>

                {sidebarTab === 'sources' ? (
                  <div className="tab-panel-enter p-4 space-y-3 max-h-[600px] overflow-y-auto">
                    {report.sources.length === 0 ? (
                      <div className="py-10 text-center space-y-2.5">
                        <div className="w-11 h-11 rounded-2xl bg-emerald-50 border border-emerald-200/80 flex items-center justify-center text-emerald-600 mx-auto">
                          <CheckCircle2 className="w-5 h-5" />
                        </div>
                        <p className="text-xs font-bold text-slate-900">
                          Không phát hiện đoạn trùng lặp đáng kể
                        </p>
                        <p className="text-[11px] text-zinc-500 max-w-xs mx-auto leading-relaxed">
                          Hệ thống đã đối chiếu với nguồn mở Crossref, OpenAlex và Wikipedia theo bộ lọc hiện tại. Kết quả chỉ mang tính tham khảo sơ bộ.
                        </p>
                      </div>
                    ) : (
                      report.sources.map((src) => {
                        const isFiltered = activeSourceFilterId === src.id;
                        return (
                          <div
                            key={src.id}
                            onClick={() =>
                              setActiveSourceFilterId(
                                isFiltered ? null : src.id
                              )
                            }
                            className={`card-interactive p-3.5 rounded-xl border cursor-pointer space-y-2 ${
                              isFiltered
                                ? 'border-[#12489B] bg-blue-50/40 ring-2 ring-blue-500/10'
                                : 'border-zinc-200 bg-white'
                            }`}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="flex items-start gap-2.5 min-w-0">
                                <span
                                  style={{ backgroundColor: src.badgeColor }}
                                  className="text-white text-[11px] font-bold px-2 py-0.5 rounded-md shrink-0"
                                >
                                  {src.id}
                                </span>
                                <div className="min-w-0">
                                  <h3 className="text-xs font-bold text-slate-900 line-clamp-2 leading-snug">
                                    {src.title}
                                  </h3>
                                  <p className="text-[11px] text-zinc-500 truncate mt-0.5">
                                    {src.authorOrVenue}
                                    {src.year ? ` (${src.year})` : ''}
                                  </p>
                                </div>
                              </div>
                              <span className="font-mono text-xs font-extrabold text-slate-900 shrink-0 tabular-nums">
                                {src.similarityPercent}%
                              </span>
                            </div>

                            <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-zinc-100 text-[11px]">
                              <span className="text-zinc-500">
                                {src.sourceType === 'internet'
                                  ? 'Nguồn Internet'
                                  : 'Tạp chí / Học thuật'}{' '}
                                · {src.matchedWordCount} từ (
                                {src.matchedSentenceCount} câu)
                              </span>
                              {(() => {
                                const safeSrcUrl = getSafeExternalUrl(src.url);
                                return safeSrcUrl ? (
                                  <a
                                    href={safeSrcUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    onClick={(e) => e.stopPropagation()}
                                    className="inline-flex items-center gap-1 font-semibold text-[#12489B] hover:underline shrink-0"
                                  >
                                    <span>Xem nguồn</span>
                                    <ExternalLink className="w-3 h-3" />
                                  </a>
                                ) : null;
                              })()}
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                ) : (
                  <div className="tab-panel-enter p-4 space-y-4">
                    <div className="space-y-3.5">
                      <MetricProgressBar
                        label="Độ biến thiên độ dài câu (Burstiness)"
                        value={report.forensics.burstinessScore}
                        barColor="#16A34A"
                        hint={`Trung bình ${report.forensics.avgSentenceLengthWords} từ/câu · Độ lệch chuẩn ${report.forensics.sentenceLengthStdDev} (cao = giống người viết).`}
                      />

                      <MetricProgressBar
                        label="Độ đa dạng từ vựng (Lexical Entropy)"
                        value={report.forensics.lexicalDiversityScore}
                        barColor="#12489B"
                        hint="Mức độ phong phú vốn từ tự nhiên so với độ dài toàn bài."
                      />

                      <MetricProgressBar
                        label="Độ đồng nhất cấu trúc (Robotic Uniformity)"
                        value={report.forensics.structuralUniformityScore}
                        barColor="#D97706"
                        hint="Mức độ đều đặn lặp đi lặp lại của cấu trúc đoạn (cao = nghi ngờ AI)."
                      />

                      <MetricProgressBar
                        label="Mật độ cụm từ đặc trưng AI"
                        value={report.forensics.aiPhraseDensityScore}
                        barColor="#DC2626"
                        hint="Tần suất xuất hiện các cụm từ chuyển ý/khuôn mẫu thường gặp ở LLM."
                      />
                    </div>

                    {report.detectedAiPhrases.length > 0 && (
                      <div className="pt-3.5 border-t border-zinc-100 space-y-2">
                        <div className="text-xs font-bold text-slate-900">
                          Cụm từ dấu hiệu AI phát hiện trong bài:
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {report.detectedAiPhrases.map((p) => (
                            <span
                              key={p.phrase}
                              className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-mono bg-amber-50 text-amber-900 border border-amber-200 rounded-md"
                            >
                              <span>{p.phrase}</span>
                              <span className="font-bold text-amber-700">
                                ×{p.count}
                              </span>
                            </span>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
