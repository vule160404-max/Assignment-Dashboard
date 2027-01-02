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
  Info,
  Square,
  Upload,
} from 'lucide-react';
import {
  DEFAULT_CLOUD_WORKER_URL,
  DEFAULT_LOCAL_WORKER_URL,
  isLegacyNeuralEndpoint,
  neuralDisplayMessage,
  NeuralAuthError,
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
import { SectionCard, StatusBadge } from '../shared/AdminWorkspacePrimitives';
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

const field = 'w-full min-w-0 h-10 rounded-lg border border-slate-200 bg-white px-3 text-sm font-normal text-slate-800 outline-none focus:border-[#12489B] focus:ring-2 focus:ring-[#12489B]/10 disabled:bg-slate-50 disabled:text-slate-400';
const button = 'btn-press inline-flex min-h-10 shrink-0 items-center justify-center gap-2 rounded-lg px-3 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#12489B]/30 disabled:opacity-50';
const primary = button + ' bg-[#12489B] px-4 text-white hover:bg-[#0B2559]';
const secondary = button + ' border border-slate-200 bg-white text-slate-700 hover:bg-slate-50';
const quiet = button + ' text-slate-600 hover:bg-slate-100';
const profiles = [
  { key: 'local', label: 'Local RTX 3060', icon: Cpu },
  { key: 'cloud', label: 'Cloud Modal 24/7', icon: Cloud },
] as const;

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
  const [draft, setDraft] = useState(config.profiles[config.activeProfile]);
  const [authError, setAuthError] = useState(false);
  const [dragging, setDragging] = useState(false);
  const checkId = useRef(0);
  const initialConfig = useRef(config);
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

  const refreshHealth = useCallback(async (target: NeuralWorkerConfig) => {
    const id = ++checkId.current;
    const endpoint = target.profiles[target.activeProfile];
    setCheckingHealth(true);
    setHealth(null);
    setAuthError(false);
    setHealthError(null);
    try {
      const result = await checkNeuralWorkerHealth(endpoint, target.activeProfile);
      if (id !== checkId.current) return;
      setHealth(result);
      if (result.ok && result.auth_ok && endpoint.token) {
        setShowSettings(false);
      } else if (result.ok) {
        setAuthError(true);
        setShowSettings(true);
      } else {
        setHealthError('Máy chủ chưa sẵn sàng. Hãy kiểm tra kết nối.');
      }
    } catch (err) {
      if (id !== checkId.current) return;
      setAuthError(err instanceof NeuralAuthError);
      setHealthError(err instanceof Error ? err.message : String(err));
      if (err instanceof NeuralAuthError) setShowSettings(true);
    } finally {
      if (id === checkId.current) setCheckingHealth(false);
    }
  }, []);

  useEffect(() => {
    void refreshHealth(initialConfig.current);
    return () => { checkId.current += 1; };
  }, [refreshHealth]);

  const applyConfig = (next: NeuralWorkerConfig) => {
    setConfig(next);
    setDraft(next.profiles[next.activeProfile]);
    saveNeuralWorkerConfig(next);
    void refreshHealth(next);
  };

  const saveConnection = () => {
    const endpoint = { url: draft.url.trim(), token: draft.token.trim() };
    if (!endpoint.url) {
      onToast('Hãy nhập địa chỉ kết nối.');
      return;
    }
    applyConfig({ ...config, profiles: { ...config.profiles, [config.activeProfile]: endpoint } });
  };

  const editConnection = (changes: Partial<typeof draft>) => {
    // A health check for the saved credentials must not close an edited form.
    checkId.current += 1;
    setCheckingHealth(false);
    setDraft((previous) => ({ ...previous, ...changes }));
  };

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
              onToast(`Tác vụ thất bại: ${neuralDisplayMessage(next.error || 'Không rõ nguyên nhân')}`);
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
    if (profile === config.activeProfile) return;
    setShowSettings(!config.profiles[profile].token);
    applyConfig({ ...config, activeProfile: profile });
  };

  const handlePickFile = (file: File | null) => {
    if (!file) return;
    if (!file.name.toLowerCase().endsWith('.docx')) {
      onToast('Chỉ hỗ trợ tệp Word định dạng .docx.');
      return;
    }
    setSelectedFile(file);
    setJob(null);
  };

  const handleSubmit = async () => {
    if (!selectedFile) {
      onToast('Hãy chọn tệp .docx trước khi chạy.');
      return;
    }
    if (!activeEndpoint.token.trim()) {
      setShowSettings(true);
      onToast('Hãy nhập Token trong phần cài đặt kết nối.');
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
      setShowDiff(true);
      setShowLogs(false);
      startPolling(created.job_id, activeEndpoint, config.activeProfile);
      onToast('Đã gửi tệp .docx vào hàng đợi xử lý.');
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
      onToast('Đã hủy tác vụ và dọn tệp tạm.');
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

  const cloud = config.activeProfile === 'cloud';
  const needsToken = authError || !activeEndpoint.token;
  const online = health?.ok && health.auth_ok && !needsToken;
  const dirty = draft.token !== activeEndpoint.token || draft.url !== activeEndpoint.url;
  const legacyAddress = isLegacyNeuralEndpoint(activeEndpoint.url) && draft.url === activeEndpoint.url;
  const progress = Math.max(0, Math.min(100, job?.progress_pct || 0));
  const metrics = summary && [
    ['Oracle v3 (ước lượng)', summary.oracle_v3_before_mean != null && summary.oracle_v3_after_mean != null
      ? `${summary.oracle_v3_before_mean.toFixed(3)} → ${summary.oracle_v3_after_mean.toFixed(3)}` : '—'],
    ['Chỉ số đối chiếu ước tính', summary.kiem_turnitin_delta
      ? `${summary.kiem_turnitin_delta.before_weighted} → ${summary.kiem_turnitin_delta.after_weighted}` : '—'],
    ['Câu đã sửa / cần xem', `${summary.sentences_rewritten} / ${summary.sentences_flagged}`],
    ['Ký tự ẩn / lỗi khóa nghĩa', `${summary.forbidden_chars_count} / ${summary.khoa_nghia_losses}`],
  ];

  return (
    <div className="@container min-w-0 space-y-4 tabular-nums">
      <SectionCard contentClassName="p-3 sm:px-4">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <div role="group" aria-label="Chọn máy xử lý" className="grid w-full grid-cols-2 gap-1 rounded-xl bg-slate-100 p-1 @[41rem]:w-auto">
            {profiles.map(({ key, label, icon: Icon }) => (
              <button
                key={key}
                type="button"
                aria-pressed={config.activeProfile === key}
                disabled={submitting || isRunning || job?.status === 'completed'}
                onClick={() => handleProfileSwitch(key)}
                className={`inline-flex min-h-9 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-1 text-xs font-medium transition-colors sm:px-3 ${config.activeProfile === key ? 'bg-white text-[#0B2559] shadow-sm' : 'text-slate-600 hover:text-slate-900'}`}
              >
                <Icon className="hidden size-4 @[22rem]:block" />
                {label}
              </button>
            ))}
          </div>
          <div role="status" className="flex min-w-fit flex-1 items-center gap-3 whitespace-nowrap">
            <StatusBadge tone={online ? 'success' : checkingHealth ? 'neutral' : needsToken ? 'warning' : 'neutral'}>
              {checkingHealth ? <Loader2 className="size-3 animate-spin" /> : <span className="size-1.5 rounded-full bg-current" />}
              {checkingHealth ? 'Đang kiểm tra' : online ? 'Online' : needsToken ? 'Cần nhập Token' : 'Offline'}
            </StatusBadge>
            {online && (
              <span className="hidden items-center gap-3 text-xs text-slate-500 @[54rem]:inline-flex">
                {health.vram_total_mb != null && health.vram_free_mb != null && (
                  <span>VRAM {Math.round(health.vram_free_mb / 1024)}/{Math.round(health.vram_total_mb / 1024)} GB</span>
                )}
                <span>Oracle v3 {health.oracle_v3_ready ? 'sẵn sàng' : 'chưa sẵn sàng'}</span>
              </span>
            )}
          </div>
          <div className="ml-auto flex items-center gap-1">
            {!showSettings && (
              <button type="button" disabled={checkingHealth} onClick={() => void refreshHealth(config)}
                className={quiet} title="Kiểm tra kết nối" aria-label="Kiểm tra kết nối">
                <RefreshCw className={`size-4 ${checkingHealth ? 'animate-spin' : ''}`} />
              </button>
            )}
            <button type="button" aria-expanded={showSettings} aria-label="Cài đặt kết nối"
              className={quiet} onClick={() => { setDraft(activeEndpoint); setShowSettings(!showSettings); }}>
              <Settings2 className="size-4" />
              <span className="hidden @[25rem]:inline">Cài đặt</span>
            </button>
          </div>
        </div>

        {showSettings && (
          <form className="mt-3 space-y-3 border-t border-slate-100 pt-4"
            autoComplete="off" onSubmit={(event) => { event.preventDefault(); saveConnection(); }}>
            <div className="grid min-w-0 items-end gap-3 @[42rem]:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_auto]">
              <label className="min-w-0 space-y-1.5 text-xs font-medium text-slate-700">
                <span className="block">{cloud ? 'Cloud Modal 24/7 (Serverless GPU)' : 'Địa chỉ máy cục bộ'}</span>
                <input className={field} type="text" inputMode="url" autoComplete="off" spellCheck={false}
                  name={`neural-${config.activeProfile}-endpoint`}
                  value={legacyAddress ? '' : draft.url}
                  placeholder={legacyAddress ? 'Đang dùng địa chỉ đã lưu' : cloud ? DEFAULT_CLOUD_WORKER_URL : DEFAULT_LOCAL_WORKER_URL}
                  onChange={(event) => editConnection({ url: event.target.value })} />
              </label>
              <label className="min-w-0 space-y-1.5 text-xs font-medium text-slate-700">
                <span className="block">Token kết nối</span>
                <input key={config.activeProfile} type="password" autoComplete="new-password"
                  name={`neural-${config.activeProfile}-worker-token`} spellCheck={false}
                  className={field} value={draft.token}
                  placeholder={cloud ? 'Dán Token Cloud Modal 24/7' : 'Dán Token máy cục bộ'}
                  onChange={(event) => editConnection({ token: event.target.value })} />
              </label>
              <button className={primary} type="submit" disabled={checkingHealth || submitting}>
                {checkingHealth ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4" />}
                Lưu &amp; Kiểm tra
              </button>
            </div>
            <p className="text-xs leading-5 text-slate-500">
              Token chỉ được lưu trong trình duyệt này.
              {!cloud && ' Khởi động dịch vụ bằng D:\\ml_oracle\\start_worker.bat.'}
            </p>
            {!dirty && (healthError || (authError && activeEndpoint.token)) && (
              <p role="alert" className="break-words text-xs text-rose-700">
                {healthError || 'Token chưa đúng. Hãy kiểm tra và nhập lại.'}
              </p>
            )}
            {online && (
              <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-500 [&>span]:whitespace-nowrap">
                {health.gpu_name && <span className="max-w-full truncate">{neuralDisplayMessage(health.gpu_name)}</span>}
                {health.vram_total_mb != null && health.vram_free_mb != null && (
                  <span className="@[54rem]:hidden">VRAM {Math.round(health.vram_free_mb / 1024)}/{Math.round(health.vram_total_mb / 1024)} GB</span>
                )}
                <span className="@[54rem]:hidden">Oracle v3 {health.oracle_v3_ready ? 'sẵn sàng' : 'chưa sẵn sàng'}</span>
                {health.c_free_gb != null && <span>Ổ C còn {health.c_free_gb} GB</span>}
                {health.d_free_gb != null && <span>Ổ D còn {health.d_free_gb} GB</span>}
              </div>
            )}
          </form>
        )}
      </SectionCard>

      {(!job || job.status === 'cancelled') && (
        <SectionCard contentClassName="space-y-5 p-4 sm:p-6">
          <input ref={fileInputRef} type="file" accept=".docx" hidden
            onChange={(event) => {
              handlePickFile(event.target.files?.[0] || null);
              event.target.value = '';
            }} />
          <button type="button"
            onDragOver={(event) => { event.preventDefault(); setDragging(true); }}
            onDragLeave={() => setDragging(false)}
            onDrop={(event) => {
              event.preventDefault();
              setDragging(false);
              handlePickFile(event.dataTransfer.files?.[0] || null);
            }}
            onClick={() => fileInputRef.current?.click()}
            className={`flex w-full flex-col items-center gap-2 rounded-xl border border-dashed px-4 py-9 text-center transition-colors hover:border-[#12489B] hover:bg-slate-50 sm:py-12 [&>*]:pointer-events-none ${dragging || selectedFile ? 'border-[#12489B]/60 bg-blue-50/40' : 'border-slate-300 bg-slate-50/50'}`}
          >
            {selectedFile ? <FileText className="mb-1 size-7 text-[#12489B]" /> : <FolderUp className="mb-1 size-7 text-slate-500" />}
            <span className="max-w-full text-sm font-semibold text-slate-900 [overflow-wrap:anywhere]">
              {selectedFile ? selectedFile.name : dragging ? 'Thả tệp vào đây' : 'Kéo thả hoặc chọn tệp Word (.docx)'}
            </span>
            <span className="text-xs leading-5 text-slate-500">
              {selectedFile ? `${(selectedFile.size / 1024).toLocaleString('vi-VN', { maximumFractionDigits: 1 })} KB · Chọn tệp khác`
                : 'Giữ nguyên bảng biểu, tiêu đề, trích dẫn, số liệu và tài liệu tham khảo.'}
            </span>
          </button>
          <div className="grid grid-cols-1 gap-4 text-xs font-medium text-slate-700 sm:grid-cols-2 @[48rem]:grid-cols-4 [&>label]:min-w-0 [&>label]:space-y-2 [&_span]:block">
            <label>
              <span>Chế độ xử lý</span>
              <select className={field} value={mode} onChange={(event) => setMode(event.target.value as typeof mode)}>
                <option value="neural">Neural GPU</option>
                <option value="fast-cpu">CPU nhanh</option>
              </select>
            </label>
            <label>
              <span>Chuẩn chính tả</span>
              <select className={field} value={spelling} onChange={(event) => setSpelling(event.target.value as typeof spelling)}>
                <option value="auto">Theo bài gốc</option>
                <option value="uk">Anh – Anh</option>
                <option value="us">Anh – Mỹ</option>
              </select>
            </label>
            <label>
              <span>Số biến thể/câu</span>
              <select className={field} value={nCands} disabled={mode === 'fast-cpu'} onChange={(event) => setNCands(Number(event.target.value))}>
                <option value={4}>4 biến thể (Nhanh)</option>
                <option value={6}>6 biến thể (Sâu hơn)</option>
              </select>
            </label>
            <label>
              <span>Trần số từ (tùy chọn)</span>
              <input className={field} type="number" min={100} value={wordCapInput}
                placeholder="Ví dụ: 4280" onChange={(event) => setWordCapInput(event.target.value)} />
            </label>
          </div>
          <div className="flex flex-col gap-3 border-t border-slate-100 pt-4 sm:flex-row sm:items-center sm:justify-between">
            <label className="flex min-w-0 items-center gap-2 sm:max-w-sm">
              <Paperclip className="size-4 shrink-0 text-slate-400" />
              <select aria-label="Đơn hàng gắn kèm" className={field} value={selectedOrderCode}
                onChange={(event) => setSelectedOrderCode(event.target.value)}>
                <option value="">Không gắn đơn hàng</option>
                {orders.slice(0, 60).map((order) => (
                  <option key={order.id} value={order.orderCode}>{order.orderCode} – {order.subject || order.topic}</option>
                ))}
              </select>
            </label>
            <button type="button" className={primary} disabled={!selectedFile || submitting || dirty} onClick={() => void handleSubmit()}>
              {submitting ? <Loader2 className="size-4 animate-spin" /> : <Upload className="size-4" />}
              {submitting ? 'Đang gửi…' : 'Bắt đầu Humanize (.docx)'}
            </button>
          </div>
        </SectionCard>
      )}

      {job && isRunning && (
        <SectionCard contentClassName="space-y-5 p-4 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0 space-y-1">
              <h3 className="text-sm font-semibold text-slate-900 [overflow-wrap:anywhere]">{job.filename}</h3>
              <div role="status" className="flex flex-wrap gap-x-3 text-xs text-slate-600">
                <span>{STAGE_STEPS[activeStageIdx]?.label || (job.status === 'queued' ? 'Đang chờ xử lý' : 'Đang xử lý')}</span>
                <span>{job.elapsed_sec.toFixed(0)} giây</span>
                <span>{progress}%</span>
              </div>
            </div>
            <button type="button" className={quiet} onClick={() => void handleCancel()}>
              <Square className="size-3.5" /> Hủy tác vụ
            </button>
          </div>
          <div role="progressbar" aria-label="Tiến độ xử lý" aria-valuenow={progress}
            className="h-1.5 overflow-hidden rounded-full bg-slate-100">
            <div className="h-full origin-left rounded-full bg-[#12489B] transition-transform duration-500 motion-reduce:transition-none"
              style={{ transform: `scaleX(${progress / 100})` }} />
          </div>
          <ol className="grid gap-3 sm:grid-cols-5">
            {STAGE_STEPS.map((step, index) => (
              <li key={step.key} aria-current={index === activeStageIdx ? 'step' : undefined}
                className={`flex items-center gap-2 text-xs sm:flex-col sm:text-center ${index === activeStageIdx ? 'font-semibold text-[#12489B]' : 'text-slate-500'}`}>
                {index < activeStageIdx ? <CheckCircle2 className="size-5 text-emerald-600" />
                  : index === activeStageIdx ? <Loader2 className="size-5 animate-spin" />
                  : <span className="grid size-5 place-items-center rounded-full bg-slate-100">{index + 1}</span>}
                {step.label}
              </li>
            ))}
          </ol>
          <button type="button" className="inline-flex items-center gap-1 text-xs text-slate-600"
            aria-expanded={showLogs} onClick={() => setShowLogs(!showLogs)}>
            {showLogs ? <ChevronUp className="size-4" /> : <ChevronDown className="size-4" />}
            Nhật ký kỹ thuật ({job.logs.length} dòng)
          </button>
          {showLogs && (
            <pre className="max-h-48 overflow-auto whitespace-pre-wrap rounded-lg bg-slate-50 p-3 text-xs text-slate-700 [overflow-wrap:anywhere]">
              {neuralDisplayMessage(job.logs.join('\n'))}
            </pre>
          )}
        </SectionCard>
      )}

      {job?.status === 'failed' && (
        <SectionCard contentClassName="flex flex-wrap items-center justify-between gap-3 p-5">
          <div role="alert" className="flex min-w-0 items-start gap-2">
            <AlertTriangle className="size-5 shrink-0 text-rose-600" />
            <div className="space-y-1">
              <h3 className="text-sm font-semibold text-slate-900">Xử lý thất bại</h3>
              <p className="text-sm text-slate-600 [overflow-wrap:anywhere]">{neuralDisplayMessage(job.error || 'Không rõ nguyên nhân.')}</p>
            </div>
          </div>
          <button type="button" className={secondary} onClick={() => setJob(null)}>
            <RotateCcw className="size-4" /> Thử lại
          </button>
        </SectionCard>
      )}

      {job?.status === 'completed' && (
        <SectionCard contentClassName="space-y-5 p-4 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="min-w-0 space-y-1">
              <p className="flex items-center gap-2 text-xs font-medium text-emerald-700">
                <CheckCircle2 className="size-4" /> Hoàn tất trong {job.elapsed_sec.toFixed(1)} giây
              </p>
              <h3 className="text-sm font-semibold text-slate-900 [overflow-wrap:anywhere]">{job.output_filename}</h3>
            </div>
            <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:flex-wrap">
              <button type="button" className={primary} disabled={downloading} onClick={() => void handleDownload()}>
                {downloading ? <Loader2 className="size-4 animate-spin" /> : <Download className="size-4" />}
                Tải .docx về máy
              </button>
              {activeOrder && onAttachDocxToOrder && (
                <button type="button" className={secondary} disabled={attaching} onClick={() => void handleAttach()}>
                  {attaching ? <Loader2 className="size-4 animate-spin" /> : <Paperclip className="size-4" />}
                  Đính kèm vào đơn {activeOrder.orderCode}
                </button>
              )}
              <button type="button" className={quiet} onClick={() => { setJob(null); setSelectedFile(null); }}>
                <RotateCcw className="size-4" /> Chạy bài khác
              </button>
            </div>
          </div>
          {metrics && (
            <dl className="grid grid-cols-2 gap-4 border-y border-slate-100 py-5 @[48rem]:grid-cols-4">
              {metrics.map(([label, value]) => (
                <div key={label}>
                  <dt className="text-xs leading-5 text-slate-500">{label}</dt>
                  <dd className="mt-1 text-base font-semibold text-slate-900">{value}</dd>
                </div>
              ))}
            </dl>
          )}
          {!!summary?.changes?.length && (
            <div>
              <button type="button" className="inline-flex items-center gap-2 text-sm font-semibold text-slate-900"
                aria-expanded={showDiff} onClick={() => setShowDiff(!showDiff)}>
                {showDiff ? <ChevronUp className="size-4" /> : <ChevronDown className="size-4" />}
                So sánh {summary.changes.length} câu đã sửa
              </button>
              {showDiff && (
                <ol className="mt-2 max-h-[60vh] divide-y divide-slate-100 overflow-auto pr-2">
                  {summary.changes.map((change, index) => (
                    <li key={`${change.pid}-${change.sid}-${index}`} className="space-y-3 py-5">
                      <div className="flex flex-wrap justify-between gap-2 text-xs text-slate-500">
                        <span>Đoạn {change.pid}, câu {change.sid}</span>
                        {change.delta != null && <span>Chênh lệch {change.delta.toFixed(4)}</span>}
                      </div>
                      <div className="grid gap-4 text-sm leading-6 [overflow-wrap:anywhere] md:grid-cols-2 md:gap-8">
                        <p className="text-slate-600">
                          <strong className="mb-1 block text-xs font-semibold">Cũ</strong>
                          {change.orig_text}
                        </p>
                        <p className="border-l-2 border-emerald-200 pl-3 text-slate-900">
                          <strong className="mb-1 block text-xs font-semibold text-emerald-700">Mới</strong>
                          {change.new_text}
                        </p>
                      </div>
                    </li>
                  ))}
                </ol>
              )}
            </div>
          )}
        </SectionCard>
      )}
      <p className="flex items-start gap-2 px-1 text-xs leading-5 text-slate-500">
        <Info className="mt-0.5 size-4 shrink-0" />
        Điểm Oracle v3 chỉ mang tính tham khảo, không tương đương tỷ lệ AI của Turnitin.
      </p>
    </div>
  );
}
