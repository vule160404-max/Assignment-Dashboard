import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Cloud,
  Cpu,
  Download,
  FileText,
  FolderUp,
  Loader2,
  Paperclip,
  RefreshCw,
  RotateCcw,
  Settings2,
  ShieldCheck,
  Square,
  Upload,
} from 'lucide-react';
import {
  NeuralJobOptions,
  NeuralJobStatus,
  NeuralWorkerConfig,
  NeuralWorkerHealth,
  NeuralWorkerProfile,
  cancelNeuralJob,
  checkNeuralWorkerHealth,
  downloadNeuralJobFile,
  getNeuralJobStatus,
  loadNeuralWorkerConfig,
  saveNeuralWorkerConfig,
  submitNeuralDocxJob,
} from '../../../lib/localNeuralClient';
import { SectionCard } from '../shared/AdminWorkspacePrimitives';
import { OrderRecord } from '../../../types/domain';

interface LocalNeuralHumanizerPanelProps {
  orders: OrderRecord[];
  initialOrderCode?: string;
  pendingFile?: { id: number; orderCode: string; file: File } | null;
  onConsumePendingFile?: () => void;
  onAttachDocxToOrder?: (order: OrderRecord, file: File) => Promise<void>;
  onToast: (msg: string) => void;
}

const STAGE_STEPS = [
  { key: 'extract', label: 'Trích xuất' },
  { key: 'triage', label: 'Chấm Oracle v3' },
  { key: 'generate', label: 'AuthorMist-3B' },
  { key: 'evolve', label: 'Tuyển chọn & Khóa' },
  { key: 'build', label: 'Xuất .docx' },
];

export function LocalNeuralHumanizerPanel({
  orders,
  initialOrderCode = '',
  pendingFile = null,
  onConsumePendingFile,
  onAttachDocxToOrder,
  onToast,
}: LocalNeuralHumanizerPanelProps) {
  const [config, setConfig] = useState<NeuralWorkerConfig>(() => loadNeuralWorkerConfig());
  const [showSettings, setShowSettings] = useState(false);
  const [health, setHealth] = useState<NeuralWorkerHealth | null>(null);
  const [healthError, setHealthError] = useState<string | null>(null);
  const [checkingHealth, setCheckingHealth] = useState(false);

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [selectedOrderCode, setSelectedOrderCode] = useState(initialOrderCode);
  const [spelling, setSpelling] = useState<'auto' | 'uk' | 'us'>('auto');
  const [mode, setMode] = useState<'neural' | 'fast-cpu'>('neural');
  const [nCands, setNCands] = useState(4);
  const [wordCapInput, setWordCapInput] = useState('');

  const [job, setJob] = useState<NeuralJobStatus | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [attaching, setAttaching] = useState(false);
  const [showLogs, setShowLogs] = useState(false);
  const [showDiff, setShowDiff] = useState(true);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const pollRef = useRef<number | null>(null);

  const activeEndpoint = config.profiles[config.activeProfile];

  useEffect(() => {
    if (initialOrderCode) {
      setSelectedOrderCode(initialOrderCode);
    }
  }, [initialOrderCode]);

  useEffect(() => {
    if (!pendingFile) return;
    setSelectedFile(pendingFile.file);
    if (pendingFile.orderCode) setSelectedOrderCode(pendingFile.orderCode);
    onConsumePendingFile?.();
    onToast(`Đã nạp "${pendingFile.file.name}" vào Neural GPU Humanizer.`);
  }, [pendingFile, onConsumePendingFile, onToast]);

  const updateConfig = useCallback((next: NeuralWorkerConfig) => {
    setConfig(next);
    saveNeuralWorkerConfig(next);
  }, []);

  const refreshHealth = useCallback(
    async (overrideCfg?: NeuralWorkerConfig, silent = false) => {
      const targetCfg = overrideCfg || config;
      const endpoint = targetCfg.profiles[targetCfg.activeProfile];
      setCheckingHealth(true);
      setHealthError(null);
      try {
        const res = await checkNeuralWorkerHealth(endpoint, targetCfg.activeProfile);
        setHealth(res);
        if (!silent) {
          onToast(
            res.auth_ok
              ? `Đã kết nối ${res.gpu_name || res.engine}.`
              : 'Worker đang hoạt động nhưng Token chưa đúng hoặc chưa nhập.'
          );
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setHealth(null);
        setHealthError(msg);
        if (!silent) onToast(msg);
      } finally {
        setCheckingHealth(false);
      }
    },
    [config, onToast]
  );

  useEffect(() => {
    void refreshHealth(config, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [config.activeProfile]);

  useEffect(() => {
    return () => {
      if (pollRef.current !== null) {
        window.clearInterval(pollRef.current);
      }
    };
  }, []);

  const stopPolling = () => {
    if (pollRef.current !== null) {
      window.clearInterval(pollRef.current);
      pollRef.current = null;
    }
  };

  const startPolling = (jobId: string, endpoint = activeEndpoint, profile = config.activeProfile) => {
    stopPolling();
    pollRef.current = window.setInterval(() => {
      void (async () => {
        try {
          const next = await getNeuralJobStatus(endpoint, profile, jobId);
          setJob(next);
          if (
            next.status === 'completed' ||
            next.status === 'failed' ||
            next.status === 'cancelled'
          ) {
            stopPolling();
            if (next.status === 'completed') {
              onToast(`Hoàn tất xử lý "${next.output_filename}".`);
            } else if (next.status === 'failed') {
              onToast(`Tác vụ thất bại: ${next.error || 'Không rõ nguyên nhân'}`);
            }
          }
        } catch (err) {
          stopPolling();
          const msg = err instanceof Error ? err.message : String(err);
          onToast(msg);
        }
      })();
    }, 2000);
  };

  const handleProfileSwitch = (profile: NeuralWorkerProfile) => {
    const next: NeuralWorkerConfig = { ...config, activeProfile: profile };
    updateConfig(next);
    if (profile === 'cloud' && !next.profiles.cloud.url.trim()) {
      setShowSettings(true);
    }
  };

  const handlePickFile = (file: File | null) => {
    if (!file) return;
    if (!file.name.toLowerCase().endsWith('.docx')) {
      onToast('Chỉ hỗ trợ file Word định dạng .docx.');
      return;
    }
    setSelectedFile(file);
    setJob(null);
  };

  const handleSubmit = async () => {
    if (!selectedFile) {
      onToast('Hãy chọn 1 file .docx trước khi chạy.');
      return;
    }
    if (!activeEndpoint.token.trim()) {
      setShowSettings(true);
      onToast('Hãy dán Worker Token trong phần Cài đặt kết nối.');
      return;
    }
    const parsedCap = wordCapInput.trim() ? Number(wordCapInput.trim()) : null;
    if (parsedCap !== null && (!Number.isFinite(parsedCap) || parsedCap <= 0)) {
      onToast('Trần số từ phải là số nguyên dương.');
      return;
    }
    const opts: NeuralJobOptions = {
      spelling,
      mode,
      nCands,
      sentThreshold: 0.45,
      wordCap: parsedCap,
    };
    setSubmitting(true);
    try {
      const created = await submitNeuralDocxJob(
        activeEndpoint,
        config.activeProfile,
        selectedFile,
        opts
      );
      setJob(created);
      setShowLogs(false);
      startPolling(created.job_id, activeEndpoint, config.activeProfile);
      onToast('Đã gửi file .docx vào hàng đợi xử lý.');
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      onToast(msg);
      if (/token/i.test(msg)) setShowSettings(true);
    } finally {
      setSubmitting(false);
    }
  };

  const handleCancel = async () => {
    if (!job) return;
    stopPolling();
    try {
      await cancelNeuralJob(activeEndpoint, config.activeProfile, job.job_id);
      setJob(null);
      onToast('Đã hủy tác vụ và dọn file tạm.');
    } catch (err) {
      onToast(err instanceof Error ? err.message : String(err));
    }
  };

  const handleDownload = async () => {
    if (!job || job.status !== 'completed') return;
    setDownloading(true);
    try {
      const file = await downloadNeuralJobFile(
        activeEndpoint,
        config.activeProfile,
        job.job_id,
        job.output_filename
      );
      const url = URL.createObjectURL(file);
      const a = document.createElement('a');
      a.href = url;
      a.download = file.name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      onToast(`Đã tải xuống "${file.name}".`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : String(err));
    } finally {
      setDownloading(false);
    }
  };

  const activeOrder = useMemo(
    () => orders.find((o) => o.orderCode === selectedOrderCode) || null,
    [orders, selectedOrderCode]
  );

  const handleAttach = async () => {
    if (!job || job.status !== 'completed' || !activeOrder || !onAttachDocxToOrder) return;
    setAttaching(true);
    try {
      const file = await downloadNeuralJobFile(
        activeEndpoint,
        config.activeProfile,
        job.job_id,
        job.output_filename
      );
      await onAttachDocxToOrder(activeOrder, file);
      onToast(`Đã đính kèm "${file.name}" vào đơn ${activeOrder.orderCode}.`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : String(err));
    } finally {
      setAttaching(false);
    }
  };

  const isRunning = job?.status === 'queued' || job?.status === 'running';
  const activeStageIdx = STAGE_STEPS.findIndex((s) => s.key === job?.stage);
  const summary = job?.summary || null;

  return (
    <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
      {/* Header & Worker Status */}
      <SectionCard className="min-w-0 xl:col-start-2 xl:row-start-1 xl:row-span-6" contentClassName="space-y-4">
        <div className="flex flex-col items-stretch gap-4">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base font-bold text-[#0B2559]">
                Neural Humanizer (AuthorMist-3B + Oracle v3)
              </h2>
              {health?.ok && health.auth_ok ? (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                  Online
                </span>
              ) : health?.ok && !health.auth_ok ? (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-amber-50 text-amber-800 border border-amber-200">
                  <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />
                  Cần nhập Token
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-rose-50 text-rose-700 border border-rose-200">
                  <span className="w-1.5 h-1.5 rounded-full bg-rose-500" />
                  Offline
                </span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600">
              {health?.ok ? (
                <>
                  <span>{health.gpu_name || health.engine}</span>
                  {health.vram_total_mb ? (
                    <span className="font-mono tabular-nums text-[11px] text-slate-500">
                      VRAM {Math.round((health.vram_free_mb || 0) / 1024)}/
                      {Math.round(health.vram_total_mb / 1024)} GB
                    </span>
                  ) : null}
                  <span>·</span>
                  <span className={health.oracle_v3_ready ? 'text-emerald-700 font-medium' : 'text-amber-700 font-medium'}>
                    Oracle v3: {health.oracle_v3_ready ? 'Sẵn sàng' : 'Thiếu model'}
                  </span>
                  {health.c_free_gb !== null ? (
                    <>
                      <span>·</span>
                      <span className="font-mono tabular-nums text-[11px] text-slate-500">
                        C: {health.c_free_gb} GB | D: {health.d_free_gb} GB
                      </span>
                    </>
                  ) : null}
                </>
              ) : (
                <span className="text-rose-700">
                  {healthError ||
                    (config.activeProfile === 'local'
                      ? 'Chạy D:\\ml_oracle\\start_worker.bat trên máy PC để bật RTX 3060 ($0/tháng).'
                      : 'Chưa kết nối được Cloud Worker 24/7 (RunPod GPU / Modal / VPS).')}
                </span>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <div className="inline-flex rounded-lg border border-zinc-200 bg-zinc-50 p-0.5">
              <button
                type="button"
                onClick={() => handleProfileSwitch('local')}
                className={`btn-press min-h-9 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#12489B]/30 focus-visible:ring-offset-2 inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold rounded-md transition-colors ${
                  config.activeProfile === 'local'
                    ? 'bg-[#0B2559] text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Cpu className="w-3.5 h-3.5" />
                <span>Local RTX 3060</span>
              </button>
              <button
                type="button"
                onClick={() => handleProfileSwitch('cloud')}
                className={`btn-press min-h-9 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#12489B]/30 focus-visible:ring-offset-2 inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold rounded-md transition-colors ${
                  config.activeProfile === 'cloud'
                    ? 'bg-[#12489B] text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Cloud className="w-3.5 h-3.5" />
                <span>Cloud GPU 24/7</span>
              </button>
            </div>

            <button
              type="button"
              onClick={() => void refreshHealth(config, false)}
              disabled={checkingHealth}
              className="btn-press min-h-9 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#12489B]/30 focus-visible:ring-offset-2 inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-zinc-100 hover:bg-zinc-200 text-slate-800 rounded-lg transition-colors"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${checkingHealth ? 'animate-spin' : ''}`} />
              <span>Kiểm tra</span>
            </button>

            <button
              type="button"
              onClick={() => setShowSettings((v) => !v)}
              className="btn-press min-h-9 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#12489B]/30 focus-visible:ring-offset-2 inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-blue-50 hover:bg-blue-100 text-[#12489B] rounded-lg transition-colors"
            >
              <Settings2 className="w-3.5 h-3.5" />
              <span>Cài đặt</span>
            </button>
          </div>
        </div>

        {showSettings && (
          <div className="pt-3 border-t border-zinc-200 space-y-3">
            <div className="grid grid-cols-1 gap-3">
              <div className="space-y-1">
                <label className="text-[11px] font-semibold text-slate-700">
                  URL Worker ({config.activeProfile === 'local' ? 'Local PC' : 'RunPod / Modal / VPS HTTPS'})
                </label>
                <input
                  type="url"
                  value={activeEndpoint.url}
                  onChange={(e) => {
                    const next: NeuralWorkerConfig = {
                      ...config,
                      profiles: {
                        ...config.profiles,
                        [config.activeProfile]: {
                          ...activeEndpoint,
                          url: e.target.value,
                        },
                      },
                    };
                    updateConfig(next);
                  }}
                  placeholder={
                    config.activeProfile === 'local'
                      ? 'http://127.0.0.1:8787'
                      : 'https://api.runpod.ai/v2/<ENDPOINT_ID>'
                  }
                  className="w-full px-3 py-2 text-xs font-mono border border-zinc-300 rounded-lg focus:outline-none focus:border-[#12489B]"
                />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] font-semibold text-slate-700">
                  {config.activeProfile === 'local'
                    ? 'Worker Token (chỉ lưu trong trình duyệt này)'
                    : 'RunPod API Key (rpa_...) hoặc Worker Token'}
                </label>
                <input
                  type="password"
                  value={activeEndpoint.token}
                  onChange={(e) => {
                    const next: NeuralWorkerConfig = {
                      ...config,
                      profiles: {
                        ...config.profiles,
                        [config.activeProfile]: {
                          ...activeEndpoint,
                          token: e.target.value,
                        },
                      },
                    };
                    updateConfig(next);
                  }}
                  placeholder={
                    config.activeProfile === 'local'
                      ? 'Dán mã từ D:\\ml_oracle\\.worker_token'
                      : 'Dán RunPod API Key (rpa_...) hoặc Worker Token'
                  }
                  className="w-full px-3 py-2 text-xs font-mono border border-zinc-300 rounded-lg focus:outline-none focus:border-[#12489B]"
                />
              </div>
            </div>
            <p className="text-[11px] text-slate-500">
              {config.activeProfile === 'local' ? (
                <>
                  Khởi động RTX 3060 tại nhà: mở file{' '}
                  <span className="font-mono tabular-nums text-slate-700">D:\ml_oracle\start_worker.bat</span>{' '}
                  (RAM nghỉ ~25 MB, 0 MB VRAM).
                </>
              ) : (
                <>
                  Hỗ trợ tự động <strong>RunPod Serverless GPU</strong> (
                  <span className="font-mono text-slate-700">https://api.runpod.ai/v2/&lt;ENDPOINT_ID&gt;</span>),
                  Modal và VPS — xem <span className="font-mono text-slate-700">D:\ml_oracle\runpod_worker\README.md</span>.
                </>
              )}
            </p>
          </div>
        )}
      </SectionCard>

      {/* Disclaimer */}
      <div className="xl:col-start-1 flex items-start gap-2.5 px-4 py-3 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900">
        <AlertTriangle className="w-4 h-4 text-[#D97706] shrink-0 mt-0.5" />
        <p>
          <strong>Lưu ý tham khảo:</strong> Điểm <strong>Oracle v3</strong> là chỉ số ước lượng
          thống kê cục bộ (LOVO AUC 0.8008), <strong>không tương đương</strong> phần trăm AI độc
          quyền của Turnitin. Mỗi bản xuất ra đều được khóa cứng bảng biểu, trích dẫn, số liệu và
          tài liệu tham khảo.
        </p>
      </div>

      {/* Upload & Options */}
      {!job && (
        <section className="min-w-0 xl:col-start-1 bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4">
          <div
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              handlePickFile(e.dataTransfer.files?.[0] || null);
            }}
            onClick={() => fileInputRef.current?.click()}
            className={`border border-dashed rounded-xl py-10 px-6 text-center cursor-pointer transition-colors ${
              selectedFile
                ? 'border-[#12489B] bg-blue-50/50'
                : 'border-zinc-300 hover:border-[#12489B] hover:bg-zinc-50'
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept=".docx"
              className="hidden"
              onChange={(e) => {
                handlePickFile(e.target.files?.[0] || null);
                e.target.value = '';
              }}
            />
            {selectedFile ? (
              <div className="space-y-1.5">
                <FileText className="w-7 h-7 text-[#12489B] mx-auto" />
                <p className="text-sm font-semibold text-[#0B2559]">{selectedFile.name}</p>
                <p className="text-xs text-slate-500">
                  {(selectedFile.size / 1024).toFixed(1)} KB · Bam de doi file .docx khac
                </p>
              </div>
            ) : (
              <div className="space-y-2">
                <FolderUp className="w-8 h-8 text-zinc-400 mx-auto" />
                <p className="text-sm font-semibold text-slate-900">
                  Kéo thả hoặc bấm chọn file Word (.docx)
                </p>
                <p className="text-xs text-slate-500 max-w-md mx-auto">
                  Tự động khóa bảng biểu, tiêu đề, References, trích dẫn &amp; số liệu. Chỉ chỉnh sửa
                  đúng các câu bị gắn cờ AI.
                </p>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-slate-700">Chế độ xử lý</label>
              <select
                value={mode}
                onChange={(e) => setMode(e.target.value as 'neural' | 'fast-cpu')}
                className="w-full px-3 py-2 text-xs border border-zinc-300 rounded-lg bg-white focus:outline-none focus:border-[#12489B]"
              >
                <option value="neural">GPU Neural (AuthorMist + Oracle v3)</option>
                <option value="fast-cpu">CPU Nhanh (Khóa nghĩa + Chính tả)</option>
              </select>
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-slate-700">Chuẩn chính tả</label>
              <select
                value={spelling}
                onChange={(e) => setSpelling(e.target.value as 'auto' | 'uk' | 'us')}
                className="w-full px-3 py-2 text-xs border border-zinc-300 rounded-lg bg-white focus:outline-none focus:border-[#12489B]"
              >
                <option value="auto">Giữ theo bài gốc (Auto)</option>
                <option value="uk">Anh-Anh (UK)</option>
                <option value="us">Anh-Mỹ (US)</option>
              </select>
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-slate-700">Số biến thể / câu</label>
              <select
                value={nCands}
                onChange={(e) => setNCands(Number(e.target.value))}
                disabled={mode === 'fast-cpu'}
                className="w-full px-3 py-2 text-xs border border-zinc-300 rounded-lg bg-white disabled:opacity-50 focus:outline-none focus:border-[#12489B]"
              >
                <option value={4}>4 bien the (Nhanh)</option>
                <option value={6}>6 bien the (Sau hon)</option>
              </select>
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-slate-700">
                Trần số từ (tuy chon)
              </label>
              <input
                type="number"
                min={100}
                value={wordCapInput}
                onChange={(e) => setWordCapInput(e.target.value)}
                placeholder="Ví dụ: 4280"
                className="w-full px-3 py-2 text-xs font-mono border border-zinc-300 rounded-lg focus:outline-none focus:border-[#12489B]"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-zinc-100">
            <div className="flex items-center gap-2 min-w-[220px]">
              <Paperclip className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <select
                value={selectedOrderCode}
                onChange={(e) => setSelectedOrderCode(e.target.value)}
                className="text-xs border border-zinc-300 rounded-lg px-2.5 py-1.5 bg-white text-slate-700 focus:outline-none focus:border-[#12489B]"
              >
                <option value="">Không gắn đơn hàng</option>
                {orders.slice(0, 60).map((o) => (
                  <option key={o.id} value={o.orderCode}>
                    {o.orderCode} - {o.subject || o.topic}
                  </option>
                ))}
              </select>
            </div>

            <button
              type="button"
              onClick={() => void handleSubmit()}
              disabled={!selectedFile || submitting}
              className="btn-press min-h-9 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#12489B]/30 focus-visible:ring-offset-2 inline-flex items-center gap-2 px-5 py-2.5 text-xs font-semibold bg-[#12489B] hover:bg-[#0B2559] text-white rounded-lg disabled:opacity-45 transition-colors"
            >
              {submitting ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Upload className="w-4 h-4" />
              )}
              <span>{submitting ? 'Đang gửi...' : 'Bắt đầu Humanize (.docx)'}</span>
            </button>
          </div>
        </section>
      )}

      {/* Active Progress */}
      {job && isRunning && (
        <section className="min-w-0 xl:col-start-1 bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-0.5">
              <p className="text-sm font-bold text-[#0B2559] flex items-center gap-2">
                <Loader2 className="w-4 h-4 animate-spin text-[#12489B]" />
                <span>Đang xử lý: {job.filename}</span>
              </p>
              <p className="text-xs text-slate-500">
                Pha hiện tại: <strong className="text-slate-700">{job.stage}</strong> ·{' '}
                <span className="font-mono">{job.elapsed_sec.toFixed(0)}s</span> ·{' '}
                <span className="font-mono">{job.progress_pct}%</span>
              </p>
            </div>
            <button
              type="button"
              onClick={() => void handleCancel()}
              className="btn-press min-h-9 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#12489B]/30 focus-visible:ring-offset-2 inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 rounded-lg transition-colors"
            >
              <Square className="w-3.5 h-3.5" />
              <span>Hủy tác vụ</span>
            </button>
          </div>

          <div className="w-full h-2 bg-zinc-100 rounded-full overflow-hidden">
            <div
              className="h-full bg-[#12489B] origin-left transition-transform duration-200 motion-reduce:transition-none"
              style={{ transform: `scaleX(${Math.max(0.05, job.progress_pct / 100)})` }}
            />
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
            {STAGE_STEPS.map((st, idx) => {
              const done = activeStageIdx > idx;
              const active = activeStageIdx === idx;
              return (
                <div
                  key={st.key}
                  className={`px-2.5 py-2 rounded-lg text-[11px] font-medium border text-center ${
                    done
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                      : active
                      ? 'bg-blue-50 border-blue-300 text-[#12489B]'
                      : 'bg-zinc-50 border-zinc-200 text-zinc-400'
                  }`}
                >
                  {idx + 1}. {st.label}
                </div>
              );
            })}
          </div>

          <div>
            <button
              type="button"
              onClick={() => setShowLogs((v) => !v)}
              className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-slate-900"
            >
              {showLogs ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
              <span>Xem log kỹ thuật ({job.logs.length} dòng)</span>
            </button>
            {showLogs && (
              <pre className="mt-2 p-3 rounded-lg bg-[#071636] text-blue-100 text-[11px] font-mono max-h-48 overflow-auto whitespace-pre-wrap">
                {job.logs.join('\n')}
              </pre>
            )}
          </div>
        </section>
      )}

      {/* Failed State */}
      {job && job.status === 'failed' && (
        <section className="bg-rose-50 border border-rose-200 rounded-xl p-5 space-y-3">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <p className="text-sm font-bold text-rose-900">Xử lý thất bại</p>
              <p className="text-xs text-rose-800">{job.error}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setJob(null)}
            className="btn-press min-h-9 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#12489B]/30 focus-visible:ring-offset-2 inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-white border border-rose-300 text-rose-800 rounded-lg hover:bg-rose-100 transition-colors"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Thử lại</span>
          </button>
        </section>
      )}

      {/* Completed Result */}
      {job && job.status === 'completed' && summary && (
        <section className="min-w-0 xl:col-start-1 bg-white border border-slate-200 rounded-xl p-5 space-y-5">
          <div className="flex flex-col items-stretch gap-4">
            <div className="space-y-1">
              <p className="text-sm font-bold text-emerald-700 flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4" />
                <span>Hoàn tất trong {job.elapsed_sec.toFixed(1)}s</span>
              </p>
              <p className="text-xs text-slate-600 font-mono">{job.output_filename}</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void handleDownload()}
                disabled={downloading}
                className="btn-press min-h-9 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#12489B]/30 focus-visible:ring-offset-2 inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-[#12489B] hover:bg-[#0B2559] text-white rounded-lg disabled:opacity-50 transition-colors"
              >
                {downloading ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Download className="w-3.5 h-3.5" />
                )}
                <span>Tải .docx về máy</span>
              </button>

              {activeOrder && onAttachDocxToOrder && (
                <button
                  type="button"
                  onClick={() => void handleAttach()}
                  disabled={attaching}
                  className="btn-press min-h-9 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#12489B]/30 focus-visible:ring-offset-2 inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg disabled:opacity-50 transition-colors"
                >
                  {attaching ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Paperclip className="w-3.5 h-3.5" />
                  )}
                  <span>Đính kèm vào {activeOrder.orderCode}</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  setJob(null);
                  setSelectedFile(null);
                }}
                className="btn-press min-h-9 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#12489B]/30 focus-visible:ring-offset-2 inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-zinc-100 hover:bg-zinc-200 text-slate-800 rounded-lg transition-colors"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Chạy bài khác</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="p-3 rounded-lg bg-blue-50/70 border border-blue-200 space-y-1">
              <p className="text-[11px] text-slate-600 font-medium">Oracle v3 (ước lượng cục bộ)</p>
              <p className="text-base font-bold font-mono tabular-nums text-[#0B2559]">
                {summary.oracle_v3_before_mean !== null && summary.oracle_v3_after_mean !== null
                  ? `${summary.oracle_v3_before_mean.toFixed(3)} -> ${summary.oracle_v3_after_mean.toFixed(3)}`
                  : 'CPU mode'}
              </p>
            </div>
            <div className="p-3 rounded-lg bg-zinc-50 border border-zinc-200 space-y-1">
              <p className="text-[11px] text-slate-600 font-medium">Turnitin Axis 1 (heuristic)</p>
              <p className="text-base font-bold font-mono tabular-nums text-slate-900">
                {summary.kiem_turnitin_delta
                  ? `${summary.kiem_turnitin_delta.before_weighted} -> ${summary.kiem_turnitin_delta.after_weighted}`
                  : '-'}
              </p>
            </div>
            <div className="p-3 rounded-lg bg-zinc-50 border border-zinc-200 space-y-1">
              <p className="text-[11px] text-slate-600 font-medium">Câu đã chỉnh sửa</p>
              <p className="text-base font-bold font-mono tabular-nums text-slate-900">
                {summary.sentences_rewritten} / {summary.sentences_flagged}
              </p>
            </div>
            <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 space-y-1">
              <p className="text-[11px] text-emerald-800 font-medium flex items-center gap-1">
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>Ký tự ẩn / Lỗi khóa nghĩa</span>
              </p>
              <p className="text-base font-bold font-mono tabular-nums text-emerald-700">
                {summary.forbidden_chars_count} / {summary.khoa_nghia_losses}
              </p>
            </div>
          </div>

          {summary.changes && summary.changes.length > 0 && (
            <div className="space-y-2.5 pt-2 border-t border-zinc-200">
              <button
                type="button"
                onClick={() => setShowDiff((v) => !v)}
                className="inline-flex items-center gap-1.5 text-xs font-bold text-[#0B2559]"
              >
                {showDiff ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                <span>So sánh từng câu đã sửa ({summary.changes.length} câu)</span>
              </button>
              {showDiff && (
                <div className="space-y-2 max-h-[420px] overflow-auto pr-1">
                  {summary.changes.map((ch, idx) => (
                    <div
                      key={`${ch.pid}-${ch.sid}-${idx}`}
                      className="p-3 rounded-lg border border-zinc-200 bg-zinc-50/60 space-y-1.5 text-xs"
                    >
                      <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-500">
                        <span>
                          Đoạn [[{ch.pid}]] · Câu s{ch.sid}
                        </span>
                        {ch.delta !== null && (
                          <span className="text-emerald-700 font-semibold">
                            Delta {ch.delta.toFixed(4)}
                          </span>
                        )}
                      </div>
                      <p className="text-rose-800 bg-rose-50 px-2.5 py-1.5 rounded border border-rose-100">
                        <strong>Cũ:</strong> {ch.orig_text}
                      </p>
                      <p className="text-emerald-900 bg-emerald-50 px-2.5 py-1.5 rounded border border-emerald-100">
                        <strong>Mới:</strong> {ch.new_text}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
