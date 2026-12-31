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
  { key: 'extract', label: 'Trich xuat' },
  { key: 'triage', label: 'Cham Oracle v3' },
  { key: 'generate', label: 'AuthorMist-3B' },
  { key: 'evolve', label: 'Tuyen chon & Khoa' },
  { key: 'build', label: 'Xuat .docx' },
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
    onToast(`Da nap "${pendingFile.file.name}" vao Neural GPU Humanizer.`);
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
              ? `Da ket noi ${res.gpu_name || res.engine}.`
              : 'Worker online nhung Token chua dung hoac chua nhap.'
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
              onToast(`Hoan tat xu ly "${next.output_filename}".`);
            } else if (next.status === 'failed') {
              onToast(`Tac vu that bai: ${next.error || 'Khong ro nguyen nhan'}`);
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
      onToast('Chi ho tro file Word dinh dang .docx.');
      return;
    }
    setSelectedFile(file);
    setJob(null);
  };

  const handleSubmit = async () => {
    if (!selectedFile) {
      onToast('Hay chon 1 file .docx truoc khi chay.');
      return;
    }
    if (!activeEndpoint.token.trim()) {
      setShowSettings(true);
      onToast('Hay dan Worker Token trong phan Cai dat ket noi.');
      return;
    }
    const parsedCap = wordCapInput.trim() ? Number(wordCapInput.trim()) : null;
    if (parsedCap !== null && (!Number.isFinite(parsedCap) || parsedCap <= 0)) {
      onToast('Tran so tu phai la so nguyen duong.');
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
      onToast('Da gui file .docx vao hang doi xu ly.');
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
      onToast('Da huy tac vu va don file tam.');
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
      onToast(`Da tai xuong "${file.name}".`);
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
      onToast(`Da dinh kem "${file.name}" vao don ${activeOrder.orderCode}.`);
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
    <div className="space-y-4">
      {/* Header & Worker Status */}
      <section className="bg-white border border-zinc-200 rounded-xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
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
                  Can nhap Token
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
                    <span className="font-mono text-[11px] text-slate-500">
                      VRAM {Math.round((health.vram_free_mb || 0) / 1024)}/
                      {Math.round(health.vram_total_mb / 1024)} GB
                    </span>
                  ) : null}
                  <span>·</span>
                  <span className={health.oracle_v3_ready ? 'text-emerald-700 font-medium' : 'text-amber-700 font-medium'}>
                    Oracle v3: {health.oracle_v3_ready ? 'San sang' : 'Thieu model'}
                  </span>
                  {health.c_free_gb !== null ? (
                    <>
                      <span>·</span>
                      <span className="font-mono text-[11px] text-slate-500">
                        C: {health.c_free_gb} GB | D: {health.d_free_gb} GB
                      </span>
                    </>
                  ) : null}
                </>
              ) : (
                <span className="text-rose-700">
                  {healthError ||
                    (config.activeProfile === 'local'
                      ? 'Chay D:\\ml_oracle\\start_worker.bat tren may PC de bat RTX 3060 ($0/thang).'
                      : 'Chua ket noi duoc Modal Serverless GPU 24/7.')}
                </span>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <div className="inline-flex rounded-lg border border-zinc-200 bg-zinc-50 p-0.5">
              <button
                type="button"
                onClick={() => handleProfileSwitch('local')}
                className={`btn-press inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold rounded-md transition-colors ${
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
                className={`btn-press inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold rounded-md transition-colors ${
                  config.activeProfile === 'cloud'
                    ? 'bg-[#12489B] text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Cloud className="w-3.5 h-3.5" />
                <span>Cloud Modal 24/7</span>
              </button>
            </div>

            <button
              type="button"
              onClick={() => void refreshHealth(config, false)}
              disabled={checkingHealth}
              className="btn-press inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-zinc-100 hover:bg-zinc-200 text-slate-800 rounded-lg transition-colors"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${checkingHealth ? 'animate-spin' : ''}`} />
              <span>Kiem tra</span>
            </button>

            <button
              type="button"
              onClick={() => setShowSettings((v) => !v)}
              className="btn-press inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-blue-50 hover:bg-blue-100 text-[#12489B] rounded-lg transition-colors"
            >
              <Settings2 className="w-3.5 h-3.5" />
              <span>Cai dat</span>
            </button>
          </div>
        </div>

        {showSettings && (
          <div className="pt-3 border-t border-zinc-200 space-y-3">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-[11px] font-semibold text-slate-700">
                  URL Worker ({config.activeProfile === 'local' ? 'Local PC' : 'Modal.com HTTPS'})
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
                      : 'https://your-workspace--assigntrack-neural-humanizer-web-api.modal.run'
                  }
                  className="w-full px-3 py-2 text-xs font-mono border border-zinc-300 rounded-lg focus:outline-none focus:border-[#12489B]"
                />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] font-semibold text-slate-700">
                  Worker Token (chi luu trong trinh duyet nay)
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
                  placeholder="Dan ma tu D:\\ml_oracle\\.worker_token hoac Modal Secret"
                  className="w-full px-3 py-2 text-xs font-mono border border-zinc-300 rounded-lg focus:outline-none focus:border-[#12489B]"
                />
              </div>
            </div>
            <p className="text-[11px] text-slate-500">
              {config.activeProfile === 'local' ? (
                <>
                  Khoi dong RTX 3060 tai nha: mo file{' '}
                  <span className="font-mono text-slate-700">D:\ml_oracle\start_worker.bat</span>{' '}
                  (RAM nghi ~25 MB, 0 MB VRAM).
                </>
              ) : (
                <>
                  Trien khai 24/7 khi tat may (Free $30/thang tai cap): xem{' '}
                  <span className="font-mono text-slate-700">D:\ml_oracle\DEPLOY_MODAL.md</span>.
                </>
              )}
            </p>
          </div>
        )}
      </section>

      {/* Disclaimer */}
      <div className="flex items-start gap-2.5 px-3.5 py-2.5 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900">
        <AlertTriangle className="w-4 h-4 text-[#D97706] shrink-0 mt-0.5" />
        <p>
          <strong>Luu y tham khao:</strong> Diem <strong>Oracle v3</strong> la chi so uoc luong
          thong ke cuc bo (LOVO AUC 0.8008), <strong>khong tuong duong</strong> phan tram AI doc
          quyen cua Turnitin. Moi ban xuat ra deu duoc khoa cung bang bieu, trich dan, so lieu va
          tai lieu tham khao.
        </p>
      </div>

      {/* Upload & Options */}
      {!job && (
        <section className="bg-white border border-zinc-200 rounded-xl p-4 sm:p-5 space-y-4">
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
                  Keo tha hoac bam chon file Word (.docx)
                </p>
                <p className="text-xs text-slate-500 max-w-md mx-auto">
                  Tu dong khoa bang bieu, tieu de, References, trich dan &amp; so lieu. Chi phau
                  thuat dung cac cau bi gan co AI.
                </p>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-slate-700">Che do xu ly</label>
              <select
                value={mode}
                onChange={(e) => setMode(e.target.value as 'neural' | 'fast-cpu')}
                className="w-full px-3 py-2 text-xs border border-zinc-300 rounded-lg bg-white focus:outline-none focus:border-[#12489B]"
              >
                <option value="neural">GPU Neural (AuthorMist + Oracle v3)</option>
                <option value="fast-cpu">CPU Nhanh (Khoa nghia + Chinh ta)</option>
              </select>
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-slate-700">Chuan chinh ta</label>
              <select
                value={spelling}
                onChange={(e) => setSpelling(e.target.value as 'auto' | 'uk' | 'us')}
                className="w-full px-3 py-2 text-xs border border-zinc-300 rounded-lg bg-white focus:outline-none focus:border-[#12489B]"
              >
                <option value="auto">Giu theo bai goc (Auto)</option>
                <option value="uk">Anh-Anh (UK)</option>
                <option value="us">Anh-My (US)</option>
              </select>
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-slate-700">So bien the / cau</label>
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
                Tran so tu (tuy chon)
              </label>
              <input
                type="number"
                min={100}
                value={wordCapInput}
                onChange={(e) => setWordCapInput(e.target.value)}
                placeholder="Vi du: 4280"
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
                <option value="">Khong gan don hang</option>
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
              className="btn-press inline-flex items-center gap-2 px-5 py-2.5 text-xs font-semibold bg-[#12489B] hover:bg-[#0B2559] text-white rounded-lg disabled:opacity-45 transition-colors"
            >
              {submitting ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Upload className="w-4 h-4" />
              )}
              <span>{submitting ? 'Dang gui...' : 'Bat dau Humanize (.docx)'}</span>
            </button>
          </div>
        </section>
      )}

      {/* Active Progress */}
      {job && isRunning && (
        <section className="bg-white border border-zinc-200 rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-0.5">
              <p className="text-sm font-bold text-[#0B2559] flex items-center gap-2">
                <Loader2 className="w-4 h-4 animate-spin text-[#12489B]" />
                <span>Dang xu ly: {job.filename}</span>
              </p>
              <p className="text-xs text-slate-500">
                Pha hien tai: <strong className="text-slate-700">{job.stage}</strong> ·{' '}
                <span className="font-mono">{job.elapsed_sec.toFixed(0)}s</span> ·{' '}
                <span className="font-mono">{job.progress_pct}%</span>
              </p>
            </div>
            <button
              type="button"
              onClick={() => void handleCancel()}
              className="btn-press inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 rounded-lg transition-colors"
            >
              <Square className="w-3.5 h-3.5" />
              <span>Huy tac vu</span>
            </button>
          </div>

          <div className="w-full h-2 bg-zinc-100 rounded-full overflow-hidden">
            <div
              className="h-full bg-[#12489B] origin-left transition-transform duration-300"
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
              <span>Xem log ky thuat ({job.logs.length} dong)</span>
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
              <p className="text-sm font-bold text-rose-900">Xu ly that bai</p>
              <p className="text-xs text-rose-800">{job.error}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setJob(null)}
            className="btn-press inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-white border border-rose-300 text-rose-800 rounded-lg hover:bg-rose-100 transition-colors"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Thu lai</span>
          </button>
        </section>
      )}

      {/* Completed Result */}
      {job && job.status === 'completed' && summary && (
        <section className="bg-white border border-zinc-200 rounded-xl p-5 space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="space-y-1">
              <p className="text-sm font-bold text-emerald-700 flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4" />
                <span>Hoan tat trong {job.elapsed_sec.toFixed(1)}s</span>
              </p>
              <p className="text-xs text-slate-600 font-mono">{job.output_filename}</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void handleDownload()}
                disabled={downloading}
                className="btn-press inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-[#12489B] hover:bg-[#0B2559] text-white rounded-lg disabled:opacity-50 transition-colors"
              >
                {downloading ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Download className="w-3.5 h-3.5" />
                )}
                <span>Tai .docx ve may</span>
              </button>

              {activeOrder && onAttachDocxToOrder && (
                <button
                  type="button"
                  onClick={() => void handleAttach()}
                  disabled={attaching}
                  className="btn-press inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg disabled:opacity-50 transition-colors"
                >
                  {attaching ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Paperclip className="w-3.5 h-3.5" />
                  )}
                  <span>Dinh kem vao {activeOrder.orderCode}</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  setJob(null);
                  setSelectedFile(null);
                }}
                className="btn-press inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-zinc-100 hover:bg-zinc-200 text-slate-800 rounded-lg transition-colors"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Chay bai khac</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="p-3 rounded-lg bg-blue-50/70 border border-blue-200 space-y-1">
              <p className="text-[11px] text-slate-600 font-medium">Oracle v3 (uoc luong cuc bo)</p>
              <p className="text-base font-bold font-mono text-[#0B2559]">
                {summary.oracle_v3_before_mean !== null && summary.oracle_v3_after_mean !== null
                  ? `${summary.oracle_v3_before_mean.toFixed(3)} -> ${summary.oracle_v3_after_mean.toFixed(3)}`
                  : 'CPU mode'}
              </p>
            </div>
            <div className="p-3 rounded-lg bg-zinc-50 border border-zinc-200 space-y-1">
              <p className="text-[11px] text-slate-600 font-medium">Turnitin Axis 1 (heuristic)</p>
              <p className="text-base font-bold font-mono text-slate-900">
                {summary.kiem_turnitin_delta
                  ? `${summary.kiem_turnitin_delta.before_weighted} -> ${summary.kiem_turnitin_delta.after_weighted}`
                  : '-'}
              </p>
            </div>
            <div className="p-3 rounded-lg bg-zinc-50 border border-zinc-200 space-y-1">
              <p className="text-[11px] text-slate-600 font-medium">Cau da phau thuat</p>
              <p className="text-base font-bold font-mono text-slate-900">
                {summary.sentences_rewritten} / {summary.sentences_flagged}
              </p>
            </div>
            <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 space-y-1">
              <p className="text-[11px] text-emerald-800 font-medium flex items-center gap-1">
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>Ky tu an / Loi khoa nghia</span>
              </p>
              <p className="text-base font-bold font-mono text-emerald-700">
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
                <span>So sanh tung cau da sua ({summary.changes.length} cau)</span>
              </button>
              {showDiff && (
                <div className="space-y-2 max-h-[420px] overflow-auto pr-1">
                  {summary.changes.map((ch, idx) => (
                    <div
                      key={`${ch.pid}-${ch.sid}-${idx}`}
                      className="p-3 rounded-lg border border-zinc-200 bg-zinc-50/60 space-y-1.5 text-xs"
                    >
                      <div className="flex items-center justify-between text-[11px] font-mono text-slate-500">
                        <span>
                          Doan [[{ch.pid}]] · Cau s{ch.sid}
                        </span>
                        {ch.delta !== null && (
                          <span className="text-emerald-700 font-semibold">
                            Delta {ch.delta.toFixed(4)}
                          </span>
                        )}
                      </div>
                      <p className="text-rose-800 bg-rose-50 px-2.5 py-1.5 rounded border border-rose-100">
                        <strong>Cu:</strong> {ch.orig_text}
                      </p>
                      <p className="text-emerald-900 bg-emerald-50 px-2.5 py-1.5 rounded border border-emerald-100">
                        <strong>Moi:</strong> {ch.new_text}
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
