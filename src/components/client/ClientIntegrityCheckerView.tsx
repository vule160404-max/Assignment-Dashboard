import { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  Bot,
  CheckCircle2,
  ExternalLink,
  FileCheck2,
  FileText,
  FolderUp,
  Loader2,
  Printer,
  RotateCcw,
  UploadCloud,
} from 'lucide-react';
import {
  AnalyzedSentence,
  IntegrityAnalysisReport,
  openPrintableIntegrityReport,
  runIntegrityCheck,
} from '../../lib/integrityCheckerClient';
import { getSafeExternalUrl } from '../../lib/utils';
import { countWords, parseDocxFile } from '../../lib/wordHumanizer';

interface ClientIntegrityCheckerViewProps {
  onToast: (msg: string) => void;
}

type HighlightLayerMode = 'combined' | 'similarity' | 'ai';
type SidebarTab = 'sources' | 'ai_forensics';
type CheckerInputMode = 'file' | 'text';

const SAMPLE_ACADEMIC_PASSAGE = `Digital transformation in higher education has fundamentally reshaped how universities design curriculum delivery and student assessment. However, recent empirical studies by Henderson et al. (2022) indicate that technology adoption alone rarely guarantees deeper cognitive engagement unless pedagogical scaffolding is deliberately redesigned. Furthermore, in the modern era, it is crucial to delve into the multifaceted landscape of artificial intelligence tools, which play a pivotal role in streamlining administrative workflows across global institutions. By contrast, authentic seminar discussions and iterative feedback loops remain irreplaceable when cultivating critical inquiry among undergraduate cohorts.`;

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
        <span className="font-semibold text-[#0A162E]">{label}</span>
        <span className="font-mono font-semibold text-[#0A162E] tabular-nums">
          {clamped}/100
        </span>
      </div>
      <div className="h-1.5 bg-[#EBF2FE] rounded-full overflow-hidden">
        <div
          className="progress-fill h-full w-full rounded-full"
          style={{
            backgroundColor: barColor,
            transform: `scaleX(${clamped / 100})`,
          }}
        />
      </div>
      <p className="text-[11.5px] text-[#475874] leading-relaxed">{hint}</p>
    </div>
  );
}

export function ClientIntegrityCheckerView({
  onToast,
}: ClientIntegrityCheckerViewProps) {
  const [inputMode, setInputMode] = useState<CheckerInputMode>('file');
  const [title, setTitle] = useState('');
  const [textInput, setTextInput] = useState('');
  const [uploadedFileName, setUploadedFileName] = useState('');
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [excludeReferences, setExcludeReferences] = useState(true);
  const [excludeQuotes, setExcludeQuotes] = useState(true);
  const [loadingFile, setLoadingFile] = useState(false);

  const [analyzing, setAnalyzing] = useState(false);
  const [scanStep, setScanStep] = useState<0 | 1 | 2 | 3>(0);
  const [report, setReport] = useState<IntegrityAnalysisReport | null>(null);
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

  const handleResetAll = () => {
    setTitle('');
    setTextInput('');
    setUploadedFileName('');
    setReport(null);
    setSelectedSentenceId(null);
    setActiveSourceFilterId(null);
  };

  const handleLoadSampleText = () => {
    setInputMode('text');
    setUploadedFileName('');
    setTitle('Đoạn luận mẫu · Digital Transformation in Higher Education');
    setTextInput(SAMPLE_ACADEMIC_PASSAGE);
    setReport(null);
    setSelectedSentenceId(null);
  };

  const handleUploadDocument = async (fileList: FileList | null) => {
    const file = fileList?.[0];
    if (!file) return;
    setLoadingFile(true);
    try {
      const lower = file.name.toLowerCase();
      let extracted = '';
      if (lower.endsWith('.docx')) {
        const parsed = await parseDocxFile(file);
        extracted = parsed.paragraphs
          .filter((p) => !p.isEmpty)
          .map((p) => p.text)
          .join('\n\n');
      } else if (lower.endsWith('.txt') || lower.endsWith('.md')) {
        extracted = await file.text();
      } else {
        throw new Error('Chỉ hỗ trợ tải lên tệp Word (.docx), .txt hoặc .md.');
      }

      if (!extracted.trim()) {
        throw new Error('Không đọc được nội dung văn bản từ tệp đã chọn.');
      }

      setTextInput(extracted.trim());
      setUploadedFileName(file.name);
      setTitle(file.name.replace(/\.(docx|txt|md)$/i, ''));
      setReport(null);
      onToast(
        `Đã nạp ${countWords(extracted).toLocaleString('vi-VN')} từ từ "${file.name}".`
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

  const handleRunScan = async () => {
    const trimmed = textInput.trim();
    if (trimmed.length < 40) {
      onToast('Vui lòng nhập hoặc tải lên tối thiểu 40 ký tự để kiểm tra.');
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
      setReport(result);
      setSelectedSentenceId(null);
      setActiveSourceFilterId(null);
      setSidebarTab(result.sources.length > 0 ? 'sources' : 'ai_forensics');
      onToast(
        `Hoàn tất kiểm tra (${result.overallSimilarityPercent}% Trùng lặp · ${result.overallAiPercent}% AI).`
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
        textCls: 'text-rose-700',
        badge: 'Trùng lặp cao',
        badgeCls: 'bg-rose-50 text-rose-700 border-rose-200',
      };
    }
    if (score >= 15) {
      return {
        textCls: 'text-amber-700',
        badge: 'Trùng lặp trung bình',
        badgeCls: 'bg-amber-50 text-amber-800 border-amber-200',
      };
    }
    return {
      textCls: 'text-emerald-700',
      badge: 'Trùng lặp thấp',
      badgeCls: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    };
  }, [report?.overallSimilarityPercent]);

  const aiStatusMeta = useMemo(() => {
    const score = report?.overallAiPercent ?? 0;
    if (score >= 60) {
      return {
        textCls: 'text-amber-700',
        badge: 'Dấu hiệu AI cao',
        badgeCls: 'bg-amber-50 text-amber-800 border-amber-200',
      };
    }
    if (score >= 30) {
      return {
        textCls: 'text-violet-700',
        badge: 'Pha trộn Người & AI',
        badgeCls: 'bg-violet-50 text-violet-700 border-violet-200',
      };
    }
    return {
      textCls: 'text-emerald-700',
      badge: 'Văn phong tự nhiên',
      badgeCls: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    };
  }, [report?.overallAiPercent]);

  const scanStepsMeta = [
    { step: 1, label: 'Tách câu & lọc trích dẫn' },
    { step: 2, label: 'Đối chiếu nguồn học thuật mở' },
    { step: 3, label: 'Phân tích thống kê ngôn ngữ AI' },
  ];

  return (
    <div className={`${report ? 'max-w-6xl' : 'max-w-4xl'} mx-auto space-y-6`}>
      {/* Clean Typographic Page Header */}
      <header className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div className="space-y-1.5">
          <h1 className="text-2xl sm:text-[30px] font-semibold tracking-tight text-[#0A162E]">
            Kiểm tra Đạo văn &amp; Dấu vết AI
          </h1>
          <p className="text-xs sm:text-sm text-[#475874] max-w-[68ch] leading-relaxed">
            Rà soát sơ bộ từng câu trên nguồn học thuật mở (Crossref, OpenAlex) và đo chỉ số thống kê ngôn ngữ trực tiếp · không lưu trữ bài viết của bạn.
          </p>
        </div>

        {report && (
          <button
            type="button"
            onClick={handleResetAll}
            className="btn-oxford-light self-start sm:self-auto inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold shrink-0"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Kiểm tra tài liệu mới</span>
          </button>
        )}
      </header>

      {/* Unified Paper Studio Surface (Zero card-in-card nesting) */}
      <section
        onPaste={(e) => {
          const pastedFiles = e.clipboardData?.files;
          if (pastedFiles && pastedFiles.length > 0) {
            e.preventDefault();
            setInputMode('file');
            void handleUploadDocument(pastedFiles);
          }
        }}
        className="bg-white border border-[#D5E2F6] rounded-2xl overflow-hidden shadow-[0_4px_20px_rgba(11,37,89,0.04)]"
      >
        {/* Top Studio Toolbar */}
        <div className="px-4 sm:px-6 border-b border-[#D5E2F6]/80 flex flex-wrap items-center justify-between gap-3 bg-[#F8FAFF]">
          <div className="flex items-center gap-1 -mb-px">
            <button
              type="button"
              onClick={() => setInputMode('file')}
              className={`px-3.5 py-3 text-xs sm:text-[13px] font-semibold inline-flex items-center gap-1.5 border-b-2 transition-colors whitespace-nowrap ${
                inputMode === 'file'
                  ? 'border-[#0B2559] text-[#0B2559]'
                  : 'border-transparent text-[#475874] hover:text-[#0A162E]'
              }`}
            >
              <UploadCloud className="w-3.5 h-3.5" />
              <span>Tải tệp</span>
            </button>
            <button
              type="button"
              onClick={() => setInputMode('text')}
              className={`px-3.5 py-3 text-xs sm:text-[13px] font-semibold inline-flex items-center gap-1.5 border-b-2 transition-colors whitespace-nowrap ${
                inputMode === 'text'
                  ? 'border-[#0B2559] text-[#0B2559]'
                  : 'border-transparent text-[#475874] hover:text-[#0A162E]'
              }`}
            >
              <FileText className="w-3.5 h-3.5" />
              <span>Dán văn bản</span>
            </button>
          </div>

          <div className="flex items-center gap-3 py-2">
            {!textInput.trim() && !analyzing && (
              <button
                type="button"
                onClick={handleLoadSampleText}
                className="text-xs font-semibold text-[#12489B] hover:underline whitespace-nowrap"
              >
                Thử đoạn văn mẫu
              </button>
            )}

            <span className="text-[11.5px] font-mono text-[#475874] tabular-nums whitespace-nowrap">
              {inputWords.toLocaleString('vi-VN')} từ ·{' '}
              {textInput.length.toLocaleString('vi-VN')}/150.000
            </span>

            {(textInput.trim() || uploadedFileName) && (
              <button
                type="button"
                disabled={analyzing}
                onClick={handleResetAll}
                className="btn-press inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-[#475874] hover:text-[#0A162E] bg-[#EBF2FE] hover:bg-[#D6E6FF] rounded-lg shrink-0"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Xóa</span>
              </button>
            )}
          </div>
        </div>

        {/* Main Studio Canvas */}
        {inputMode === 'file' ? (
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
            className={`px-6 py-12 sm:py-14 flex flex-col items-center justify-center text-center gap-3.5 cursor-pointer transition-colors duration-150 ${
              isDraggingFile
                ? 'bg-[#EBF2FE]/60'
                : uploadedFileName
                ? 'bg-emerald-50/25 hover:bg-emerald-50/40'
                : 'bg-white hover:bg-[#F8FAFF]'
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept=".docx,.txt,.md"
              className="hidden"
              onChange={(e) => void handleUploadDocument(e.target.files)}
            />

            <div
              className={`w-11 h-11 rounded-xl border flex items-center justify-center ${
                uploadedFileName
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                  : 'bg-[#F4F8FE] border-[#D5E2F6] text-[#0B2559]'
              }`}
            >
              {loadingFile ? (
                <Loader2 className="w-5 h-5 animate-spin" />
              ) : uploadedFileName ? (
                <FileCheck2 className="w-5 h-5" />
              ) : (
                <UploadCloud className="w-5 h-5" />
              )}
            </div>

            {uploadedFileName ? (
              <div className="space-y-1.5 max-w-lg">
                <p className="text-sm font-bold text-[#0A162E] break-all">
                  {uploadedFileName}
                </p>
                <p className="text-xs font-mono text-emerald-700 tabular-nums">
                  Đã nạp {inputWords.toLocaleString('vi-VN')} từ · Sẵn sàng quét kiểm định
                </p>
                <p className="text-xs text-[#475874] line-clamp-2 pt-1 max-w-md mx-auto">
                  {textInput.slice(0, 220)}
                </p>
              </div>
            ) : (
              <div className="space-y-1 max-w-md">
                <p className="text-sm sm:text-[15px] font-semibold text-[#0A162E]">
                  Kéo thả tệp Word (.docx) hoặc .txt vào đây
                </p>
                <p className="text-xs text-[#475874] leading-relaxed">
                  Hoặc nhấn{' '}
                  <kbd className="px-1.5 py-0.5 text-[11px] font-mono bg-[#F4F8FE] border border-[#D5E2F6] rounded text-[#0A162E]">
                    Ctrl + V
                  </kbd>{' '}
                  để dán tệp trực tiếp · Tối đa 150.000 ký tự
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
              className="btn-oxford-light mt-1 inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-xl disabled:opacity-50"
            >
              <FolderUp className="w-3.5 h-3.5 text-[#12489B]" />
              <span>{uploadedFileName ? 'Chọn tệp khác' : 'Chọn tệp từ máy tính'}</span>
            </button>
          </div>
        ) : (
          <div className="bg-white">
            <textarea
              rows={9}
              maxLength={150000}
              disabled={analyzing}
              value={textInput}
              onChange={(e) => {
                setTextInput(e.target.value);
                if (uploadedFileName) setUploadedFileName('');
                if (report) setReport(null);
              }}
              placeholder="Dán đoạn luận văn, tiểu luận hoặc báo cáo cần phân tích từng câu vào đây (tối thiểu 40 ký tự)..."
              className="w-full px-5 sm:px-6 py-5 text-[16px] sm:text-sm leading-relaxed text-[#0A162E] placeholder:text-slate-400 bg-transparent border-0 focus:outline-none resize-y min-h-[240px]"
            />
          </div>
        )}

        {/* Scanning Progress Strip */}
        {analyzing && (
          <div className="px-5 sm:px-6 py-3 bg-[#F8FAFF] border-t border-[#D5E2F6]/80 grid grid-cols-1 sm:grid-cols-3 gap-2">
            {scanStepsMeta.map((item) => {
              const isDone = scanStep > item.step;
              const isCurrent = scanStep === item.step;
              return (
                <div
                  key={item.step}
                  className={`flex items-center gap-2 text-xs font-medium ${
                    isCurrent
                      ? 'text-[#0B2559] font-semibold'
                      : isDone
                      ? 'text-emerald-700'
                      : 'text-slate-400'
                  }`}
                >
                  {isDone ? (
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                  ) : isCurrent ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0 text-[#12489B]" />
                  ) : (
                    <span className="w-1.5 h-1.5 rounded-full bg-slate-300 shrink-0" />
                  )}
                  <span className="truncate">{item.label}</span>
                </div>
              );
            })}
          </div>
        )}

        {/* Studio Bottom Action Bar */}
        <div className="px-4 sm:px-6 py-3.5 bg-[#F8FAFF] border-t border-[#D5E2F6]/80 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-[#475874]">
            <label className="inline-flex items-center gap-2 cursor-pointer select-none hover:text-[#0A162E]">
              <input
                type="checkbox"
                checked={excludeReferences}
                onChange={(e) => setExcludeReferences(e.target.checked)}
                className="w-4 h-4 rounded border-[#B6CCEC] text-[#0B2559] focus:ring-[#12489B]"
              />
              <span>Loại trừ mục References</span>
            </label>

            <label className="inline-flex items-center gap-2 cursor-pointer select-none hover:text-[#0A162E]">
              <input
                type="checkbox"
                checked={excludeQuotes}
                onChange={(e) => setExcludeQuotes(e.target.checked)}
                className="w-4 h-4 rounded border-[#B6CCEC] text-[#0B2559] focus:ring-[#12489B]"
              />
              <span>Loại trừ trích dẫn ngoặc kép</span>
            </label>
          </div>

          <button
            type="button"
            disabled={analyzing || textInput.trim().length < 40}
            onClick={() => void handleRunScan()}
            className="btn-oxford inline-flex items-center justify-center gap-2 px-5 py-2.5 text-xs sm:text-sm font-semibold rounded-xl disabled:opacity-40 shrink-0"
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
      </section>

      {/* Single Quiet Footnote */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-1 text-xs text-[#475874]">
        <span>
          Kết quả dùng để tự rà soát sơ bộ trên nguồn mở, có thể chênh lệch so với kho nội bộ Turnitin của trường.
        </span>
        <a
          href="https://zalo.me/0916045202"
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 font-semibold text-[#12489B] hover:underline shrink-0"
        >
          <span>Cần xuất PDF Turnitin No-Repository gốc? Nhận sau 5 phút qua Zalo</span>
          <ArrowUpRight className="w-3.5 h-3.5" />
        </a>
      </div>

      {/* Sentence-Level Inspection Report */}
      {report && (
        <div className="surface-enter space-y-5 pt-2">
          {/* Clean Architectural Ledger */}
          <div className="bg-white border border-[#D5E2F6] rounded-2xl overflow-hidden shadow-[0_4px_20px_rgba(11,37,89,0.04)] grid grid-cols-1 md:grid-cols-3 divide-y md:divide-y-0 md:divide-x divide-[#D5E2F6]">
            <div className="p-5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[#475874]">
                  Tỷ lệ Trùng lặp (Tham khảo)
                </span>
                <span
                  className={`text-[11px] font-semibold px-2 py-0.5 rounded-md border ${simStatusMeta.badgeCls}`}
                >
                  {simStatusMeta.badge}
                </span>
              </div>
              <div
                className={`text-3xl font-bold font-mono tabular-nums tracking-tight ${simStatusMeta.textCls}`}
              >
                {report.overallSimilarityPercent}%
              </div>
              <p className="text-xs text-[#475874] font-mono tabular-nums">
                Học thuật: {report.publicationsSimilarityPercent}% · Internet:{' '}
                {report.internetSimilarityPercent}%
              </p>
            </div>

            <div className="p-5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[#475874]">
                  Chỉ số Dấu vết AI (Tham khảo)
                </span>
                <span
                  className={`text-[11px] font-semibold px-2 py-0.5 rounded-md border ${aiStatusMeta.badgeCls}`}
                >
                  {aiStatusMeta.badge}
                </span>
              </div>
              <div
                className={`text-3xl font-bold font-mono tabular-nums tracking-tight ${aiStatusMeta.textCls}`}
              >
                {report.overallAiPercent}%
              </div>
              <p className="text-xs text-[#475874] font-mono tabular-nums">
                {report.forensics.highAiSentenceCount} câu AI cao ·{' '}
                {report.forensics.mixedAiSentenceCount} pha trộn ·{' '}
                {report.forensics.humanSentenceCount} tự nhiên
              </p>
            </div>

            <div className="p-5 flex flex-col justify-between gap-3">
              <div className="space-y-1">
                <div className="flex items-center justify-between text-xs text-[#475874]">
                  <span>Phạm vi quét</span>
                  <span className="font-mono tabular-nums">
                    #{report.reportId}
                  </span>
                </div>
                <div className="text-base font-bold text-[#0A162E] font-mono tabular-nums">
                  {report.analyzedWords.toLocaleString('vi-VN')} /{' '}
                  {report.totalWords.toLocaleString('vi-VN')} từ
                </div>
                <p className="text-xs text-[#475874]">
                  {report.totalSentences} câu · {report.sources.length} nguồn đối chiếu
                </p>
              </div>

              <button
                type="button"
                onClick={handlePrintReport}
                className="btn-oxford w-full py-2 px-3.5 text-xs font-semibold rounded-xl inline-flex items-center justify-center gap-1.5"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>In / Xuất PDF kết quả</span>
              </button>
            </div>
          </div>

          {/* Layer Filter Toolbar */}
          <div className="bg-white border border-[#D5E2F6] rounded-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-xs font-semibold text-[#475874] mr-1">
                Lớp đánh dấu:
              </span>
              {(
                [
                  { key: 'combined', label: 'Kết hợp' },
                  { key: 'similarity', label: 'Trùng nguồn' },
                  { key: 'ai', label: 'Dấu vết AI' },
                ] as { key: HighlightLayerMode; label: string }[]
              ).map((opt) => (
                <button
                  key={opt.key}
                  type="button"
                  onClick={() => setLayerMode(opt.key)}
                  className={`btn-press px-3 py-1.5 text-xs font-semibold rounded-lg ${
                    layerMode === opt.key
                      ? 'pill-oxford-active'
                      : 'bg-[#F4F8FE] text-[#475874] hover:bg-[#EBF2FE] hover:text-[#0A162E]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-4 text-[11.5px] text-[#475874]">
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

          {/* 2-Column Document + Inspector */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            <div className="lg:col-span-7 bg-white border border-[#D5E2F6] rounded-2xl p-6 sm:p-8 space-y-5">
              <div className="flex items-center justify-between gap-3 pb-4 border-b border-[#D5E2F6]/60">
                <div className="min-w-0">
                  <h3 className="text-sm font-bold text-[#0A162E] truncate">
                    {report.title}
                  </h3>
                  <p className="text-xs text-[#475874] mt-0.5">
                    Nhấn vào câu bất kỳ để xem giải thích chi tiết ở khung bên phải
                  </p>
                </div>
                {activeSourceFilterId !== null && (
                  <button
                    type="button"
                    onClick={() => setActiveSourceFilterId(null)}
                    className="btn-press px-2.5 py-1 text-xs font-semibold bg-[#EBF2FE] text-[#12489B] border border-[#B6CCEC] rounded-lg shrink-0"
                  >
                    Nguồn #{activeSourceFilterId} · Bỏ lọc
                  </button>
                )}
              </div>

              <div className="space-y-4 text-[14.5px] leading-[1.85] text-[#0A162E] max-w-[70ch]">
                {paragraphsGrouped.map((sents, pIdx) => (
                  <p key={pIdx}>
                    {sents.map((s) => {
                      const isExcluded =
                        s.isExcludedReference || s.isExcludedQuote;
                      const isSelected = selectedSentenceId === s.id;
                      const showSim =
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
                        extraCls += 'text-slate-400 italic';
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
                        extraCls += 'hover:bg-[#F4F8FE]';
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
                                : `AI: ${s.aiProbability}%${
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

            {/* Sticky Inspector Panel */}
            <div className="lg:col-span-5 lg:sticky lg:top-20 space-y-4">
              {selectedSentence && (
                <div className="popover-enter bg-white border border-[#D5E2F6] rounded-2xl p-4 space-y-2.5 shadow-2xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-[#0A162E]">
                      Chi tiết câu đang chọn
                    </span>
                    <button
                      type="button"
                      onClick={() => setSelectedSentenceId(null)}
                      className="text-xs font-medium text-[#475874] hover:text-[#0A162E]"
                    >
                      Đóng
                    </button>
                  </div>
                  <p className="text-xs text-[#0A162E] bg-[#F8FAFF] border border-[#D5E2F6] rounded-xl p-3 leading-relaxed">
                    "{selectedSentence.text}"
                  </p>
                  {selectedSentence.isExcludedReference ||
                  selectedSentence.isExcludedQuote ? (
                    <p className="text-xs text-[#475874] italic">
                      Câu thuộc phần{' '}
                      {selectedSentence.isExcludedReference
                        ? 'Tài liệu tham khảo'
                        : 'Trích dẫn trong ngoặc kép'}{' '}
                      nên được loại trừ khỏi tỷ lệ.
                    </p>
                  ) : (
                    <div className="space-y-1.5 text-xs">
                      <div className="flex items-center justify-between">
                        <span className="text-[#475874]">Xác suất AI:</span>
                        <span className="font-mono font-bold text-[#0A162E] tabular-nums">
                          {selectedSentence.aiProbability}%
                        </span>
                      </div>
                      {selectedSentence.matchedSourceId !== null && (
                        <div className="flex items-center justify-between">
                          <span className="text-[#475874]">Nguồn trùng:</span>
                          <span className="font-mono font-bold text-rose-700 tabular-nums">
                            Nguồn #{selectedSentence.matchedSourceId} (
                            {selectedSentence.matchSimilarity}%)
                          </span>
                        </div>
                      )}
                      <ul className="list-disc pl-4 text-[11.5px] text-[#475874] space-y-1 pt-1">
                        {selectedSentence.aiReasons.map((reason, rIdx) => (
                          <li key={rIdx}>{reason}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}

              <div className="bg-white border border-[#D5E2F6] rounded-2xl overflow-hidden">
                <div className="px-3 border-b border-[#D5E2F6] flex items-center gap-2 bg-[#F8FAFF]">
                  <button
                    type="button"
                    onClick={() => setSidebarTab('sources')}
                    className={`py-3 px-2.5 text-xs font-semibold inline-flex items-center gap-1.5 border-b-2 -mb-px transition-colors ${
                      sidebarTab === 'sources'
                        ? 'border-[#0B2559] text-[#0B2559]'
                        : 'border-transparent text-[#475874] hover:text-[#0A162E]'
                    }`}
                  >
                    <AlertTriangle className="w-3.5 h-3.5" />
                    <span>Nguồn trùng ({report.sources.length})</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setSidebarTab('ai_forensics')}
                    className={`py-3 px-2.5 text-xs font-semibold inline-flex items-center gap-1.5 border-b-2 -mb-px transition-colors ${
                      sidebarTab === 'ai_forensics'
                        ? 'border-[#0B2559] text-[#0B2559]'
                        : 'border-transparent text-[#475874] hover:text-[#0A162E]'
                    }`}
                  >
                    <Bot className="w-3.5 h-3.5" />
                    <span>Chỉ số AI ({report.overallAiPercent}%)</span>
                  </button>
                </div>

                {sidebarTab === 'sources' ? (
                  <div className="tab-panel-enter divide-y divide-[#D5E2F6]/60 max-h-[560px] overflow-y-auto">
                    {report.sources.length === 0 ? (
                      <div className="p-8 text-center space-y-2">
                        <CheckCircle2 className="w-6 h-6 text-emerald-600 mx-auto" />
                        <p className="text-xs font-semibold text-[#0A162E]">
                          Không phát hiện đoạn trùng lặp đáng kể
                        </p>
                        <p className="text-xs text-[#475874] max-w-xs mx-auto leading-relaxed">
                          Đã đối chiếu với cơ sở dữ liệu mở Crossref, OpenAlex và Wikipedia.
                        </p>
                      </div>
                    ) : (
                      report.sources.map((src) => {
                        const isFiltered = activeSourceFilterId === src.id;
                        const safeSrcUrl = getSafeExternalUrl(src.url);
                        return (
                          <div
                            key={src.id}
                            onClick={() =>
                              setActiveSourceFilterId(
                                isFiltered ? null : src.id
                              )
                            }
                            className={`p-4 cursor-pointer space-y-1.5 transition-colors ${
                              isFiltered
                                ? 'bg-[#EBF2FE]/60'
                                : 'bg-white hover:bg-[#F8FAFF]'
                            }`}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="flex items-start gap-2.5 min-w-0">
                                <span
                                  style={{ backgroundColor: src.badgeColor }}
                                  className="text-white text-[11px] font-bold px-1.5 py-0.5 rounded shrink-0"
                                >
                                  {src.id}
                                </span>
                                <div className="min-w-0">
                                  <h4 className="text-xs font-semibold text-[#0A162E] line-clamp-2 leading-snug">
                                    {src.title}
                                  </h4>
                                  <p className="text-[11px] text-[#475874] truncate mt-0.5">
                                    {src.authorOrVenue}
                                    {src.year ? ` (${src.year})` : ''}
                                  </p>
                                </div>
                              </div>
                              <span className="font-mono text-xs font-bold text-[#0A162E] shrink-0 tabular-nums">
                                {src.similarityPercent}%
                              </span>
                            </div>

                            <div className="flex items-center justify-between gap-2 pl-7 text-[11px]">
                              <span className="text-[#475874]">
                                {src.sourceType === 'internet'
                                  ? 'Internet'
                                  : 'Học thuật'}{' '}
                                · {src.matchedWordCount} từ ({src.matchedSentenceCount} câu)
                              </span>
                              {safeSrcUrl ? (
                                <a
                                  href={safeSrcUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  onClick={(e) => e.stopPropagation()}
                                  className="inline-flex items-center gap-1 font-semibold text-[#12489B] hover:underline shrink-0"
                                >
                                  <span>Mở nguồn</span>
                                  <ExternalLink className="w-3 h-3" />
                                </a>
                              ) : null}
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
                        hint={`Trung bình ${report.forensics.avgSentenceLengthWords} từ/câu · Độ lệch chuẩn ${report.forensics.sentenceLengthStdDev} (cao = tự nhiên).`}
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
                        hint="Mức độ lặp lại cấu trúc đoạn (cao = nghi ngờ sinh tự động)."
                      />

                      <MetricProgressBar
                        label="Mật độ cụm từ khuôn mẫu AI"
                        value={report.forensics.aiPhraseDensityScore}
                        barColor="#DC2626"
                        hint="Tần suất xuất hiện các cụm từ chuyển ý quen thuộc của mô hình ngôn ngữ."
                      />
                    </div>

                    {report.detectedAiPhrases.length > 0 && (
                      <div className="pt-3.5 border-t border-[#D5E2F6]/60 space-y-2">
                        <div className="text-xs font-semibold text-[#0A162E]">
                          Cụm từ dấu hiệu AI phát hiện:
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
