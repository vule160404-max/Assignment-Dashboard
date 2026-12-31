export type NeuralWorkerProfile = 'local' | 'cloud';

export interface NeuralWorkerEndpoint {
  url: string;
  token: string;
}

export interface NeuralWorkerConfig {
  activeProfile: NeuralWorkerProfile;
  profiles: Record<NeuralWorkerProfile, NeuralWorkerEndpoint>;
}

export interface NeuralWorkerHealth {
  ok: boolean;
  engine: string;
  auth_ok: boolean;
  version: string;
  gpu_name: string | null;
  vram_total_mb: number | null;
  vram_free_mb: number | null;
  oracle_v3_ready: boolean;
  pipeline_ready: boolean;
  c_free_gb: number | null;
  d_free_gb: number | null;
  queue_length: number;
  active_job_id: string | null;
  disclaimer: string;
}

export interface NeuralJobOptions {
  spelling: 'auto' | 'uk' | 'us';
  mode: 'neural' | 'fast-cpu';
  nCands: number;
  sentThreshold: number;
  wordCap?: number | null;
}

export interface NeuralSentenceChange {
  pid: number;
  sid: number;
  orig_text: string;
  new_text: string;
  orig_risk: number | null;
  new_risk: number | null;
  delta: number | null;
}

export interface NeuralJobSummary {
  status: string;
  input: string;
  output: string;
  mode: 'neural' | 'skip-neural';
  spelling_requested: string;
  spelling_detected: string | null;
  paragraphs_total: number;
  paragraphs_locked: number;
  paragraphs_edited: number;
  sentences_flagged: number;
  sentences_rewritten: number;
  changes?: NeuralSentenceChange[];
  oracle_v3_before_mean: number | null;
  oracle_v3_after_mean: number | null;
  disclaimer: string;
  kiem_turnitin_delta?: {
    before_weighted: number;
    after_weighted: number;
    doc_delta: number;
  };
  forbidden_chars_count: number;
  khoa_nghia_losses: number;
  locked_ids_preserved: boolean;
  rollback_count: number;
  spelling_replacements: number;
}

export interface NeuralJobStatus {
  job_id: string;
  status: 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';
  stage: string;
  progress_pct: number;
  filename: string;
  output_filename: string;
  mode: 'neural' | 'fast-cpu';
  spelling: string;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
  elapsed_sec: number;
  logs: string[];
  error: string | null;
  summary: NeuralJobSummary | null;
  disclaimer: string;
}

const STORAGE_KEY = 'assigntrack_neural_worker_v1';

export const DEFAULT_LOCAL_WORKER_URL = 'http://127.0.0.1:8787';

export function getDefaultNeuralWorkerConfig(): NeuralWorkerConfig {
  return {
    activeProfile: 'local',
    profiles: {
      local: { url: DEFAULT_LOCAL_WORKER_URL, token: '' },
      cloud: { url: '', token: '' },
    },
  };
}

export function loadNeuralWorkerConfig(): NeuralWorkerConfig {
  const fallback = getDefaultNeuralWorkerConfig();
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<NeuralWorkerConfig>;
    const activeProfile: NeuralWorkerProfile =
      parsed.activeProfile === 'cloud' ? 'cloud' : 'local';
    return {
      activeProfile,
      profiles: {
        local: {
          url: String(parsed.profiles?.local?.url || DEFAULT_LOCAL_WORKER_URL).trim(),
          token: String(parsed.profiles?.local?.token || '').trim(),
        },
        cloud: {
          url: String(parsed.profiles?.cloud?.url || '').trim(),
          token: String(parsed.profiles?.cloud?.token || '').trim(),
        },
      },
    };
  } catch {
    return fallback;
  }
}

export function saveNeuralWorkerConfig(cfg: NeuralWorkerConfig): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(cfg));
  } catch {
    // ignore storage quota errors
  }
}

function normalizeBaseUrl(rawUrl: string): string {
  return rawUrl.trim().replace(/\/+$/, '');
}

function authHeaders(token: string): HeadersInit {
  const trimmed = token.trim();
  if (!trimmed) return {};
  return { 'X-Worker-Token': trimmed };
}

function mapNetworkError(err: unknown, profile: NeuralWorkerProfile): string {
  const msg = err instanceof Error ? err.message : String(err);
  if (/failed to fetch|networkerror|load failed/i.test(msg)) {
    if (profile === 'local') {
      return 'Khong ket noi duoc Local Worker (127.0.0.1:8787). Hay chay file D:\\ml_oracle\\start_worker.bat tren may PC cua ban.';
    }
    return 'Khong ket noi duoc Cloud Modal Worker. Kiem tra lai URL *.modal.run hoac ket noi mang.';
  }
  return msg;
}

export async function checkNeuralWorkerHealth(
  endpoint: NeuralWorkerEndpoint,
  profile: NeuralWorkerProfile
): Promise<NeuralWorkerHealth> {
  const base = normalizeBaseUrl(endpoint.url);
  if (!base) {
    throw new Error(
      profile === 'cloud'
        ? 'Chua nhap URL Cloud Modal (*.modal.run).'
        : 'Chua nhap URL Local Worker.'
    );
  }
  const ctrl = new AbortController();
  const timer = window.setTimeout(() => ctrl.abort(), 8000);
  try {
    const resp = await fetch(`${base}/health`, {
      method: 'GET',
      headers: authHeaders(endpoint.token),
      signal: ctrl.signal,
    });
    if (!resp.ok) {
      throw new Error(`Worker tra ve loi HTTP ${resp.status}.`);
    }
    return (await resp.json()) as NeuralWorkerHealth;
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new Error('Qua thoi gian cho (8s) khi kiem tra Worker.');
    }
    throw new Error(mapNetworkError(err, profile));
  } finally {
    window.clearTimeout(timer);
  }
}

export async function submitNeuralDocxJob(
  endpoint: NeuralWorkerEndpoint,
  profile: NeuralWorkerProfile,
  file: File,
  opts: NeuralJobOptions
): Promise<NeuralJobStatus> {
  const base = normalizeBaseUrl(endpoint.url);
  if (!base) {
    throw new Error('Chua cau hinh URL Worker.');
  }
  if (!endpoint.token.trim()) {
    throw new Error('Chua nhap Worker Token. Mo phan Cai dat ket noi de dan Token.');
  }
  const form = new FormData();
  form.append('file', file);
  form.append('spelling', opts.spelling);
  form.append('mode', opts.mode);
  form.append('n_cands', String(opts.nCands));
  form.append('sent_threshold', String(opts.sentThreshold));
  if (opts.wordCap && opts.wordCap > 0) {
    form.append('word_cap', String(Math.floor(opts.wordCap)));
  }

  try {
    const resp = await fetch(`${base}/api/jobs`, {
      method: 'POST',
      headers: authHeaders(endpoint.token),
      body: form,
    });
    const data = await resp.json().catch(() => ({}));
    if (resp.status === 401) {
      throw new Error('Sai Worker Token (HTTP 401). Kiem tra lai Token trong D:\\ml_oracle\\.worker_token.');
    }
    if (!resp.ok) {
      const detail = (data as { error?: string; detail?: string }).error
        || (data as { detail?: string }).detail
        || `HTTP ${resp.status}`;
      throw new Error(`Khong gui duoc tac vu: ${detail}`);
    }
    return data as NeuralJobStatus;
  } catch (err) {
    throw new Error(mapNetworkError(err, profile));
  }
}

export async function getNeuralJobStatus(
  endpoint: NeuralWorkerEndpoint,
  profile: NeuralWorkerProfile,
  jobId: string
): Promise<NeuralJobStatus> {
  const base = normalizeBaseUrl(endpoint.url);
  try {
    const resp = await fetch(`${base}/api/jobs/${encodeURIComponent(jobId)}`, {
      method: 'GET',
      headers: authHeaders(endpoint.token),
    });
    if (resp.status === 401) {
      throw new Error('Sai Worker Token (HTTP 401).');
    }
    if (!resp.ok) {
      throw new Error(`Khong lay duoc tien do tac vu (HTTP ${resp.status}).`);
    }
    return (await resp.json()) as NeuralJobStatus;
  } catch (err) {
    throw new Error(mapNetworkError(err, profile));
  }
}

export async function downloadNeuralJobFile(
  endpoint: NeuralWorkerEndpoint,
  profile: NeuralWorkerProfile,
  jobId: string,
  fallbackName: string
): Promise<File> {
  const base = normalizeBaseUrl(endpoint.url);
  try {
    const resp = await fetch(`${base}/api/jobs/${encodeURIComponent(jobId)}/download`, {
      method: 'GET',
      headers: authHeaders(endpoint.token),
    });
    if (!resp.ok) {
      throw new Error(`Khong tai duoc file ket qua (HTTP ${resp.status}).`);
    }
    const blob = await resp.blob();
    return new File([blob], fallbackName || 'humanized.docx', {
      type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    });
  } catch (err) {
    throw new Error(mapNetworkError(err, profile));
  }
}

export async function cancelNeuralJob(
  endpoint: NeuralWorkerEndpoint,
  profile: NeuralWorkerProfile,
  jobId: string
): Promise<void> {
  const base = normalizeBaseUrl(endpoint.url);
  try {
    await fetch(`${base}/api/jobs/${encodeURIComponent(jobId)}`, {
      method: 'DELETE',
      headers: authHeaders(endpoint.token),
    });
  } catch (err) {
    throw new Error(mapNetworkError(err, profile));
  }
}
