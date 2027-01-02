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
export const DEFAULT_CLOUD_WORKER_URL =
  'https://vule160404-max--assigntrack-neural-humanizer-web-api.us-east.modal.run';

export function getDefaultNeuralWorkerConfig(): NeuralWorkerConfig {
  return {
    activeProfile: 'local',
    profiles: {
      local: { url: DEFAULT_LOCAL_WORKER_URL, token: '' },
      cloud: { url: DEFAULT_CLOUD_WORKER_URL, token: '' },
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
          url: String(parsed.profiles?.cloud?.url || DEFAULT_CLOUD_WORKER_URL).trim(),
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

const RUNPOD_V2_RE = /^https?:\/\/api\.runpod\.ai\/v2\/([A-Za-z0-9_-]+)/i;
const RUNPOD_SHORT_RE = /^runpod:([A-Za-z0-9_-]+)$/i;
const RUNPOD_MAX_RAW_BYTES = 7 * 1024 * 1024;
const RUNPOD_DISCLAIMER =
  'Oracle v3 ước lượng rủi ro từ 150 đoạn văn đã gắn nhãn. Điểm này không tương đương tỷ lệ AI của Turnitin.';

interface RunpodJobMeta {
  filename: string;
  output_filename: string;
  mode: 'neural' | 'fast-cpu';
  spelling: 'auto' | 'uk' | 'us';
  created_at: string;
}

const runpodJobMetaCache = new Map<string, RunpodJobMeta>();
const runpodFileCache = new Map<string, File>();

function extractRunpodEndpointId(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  const mFull = RUNPOD_V2_RE.exec(trimmed);
  if (mFull) return mFull[1];
  const mShort = RUNPOD_SHORT_RE.exec(trimmed);
  if (mShort) return mShort[1];
  return null;
}

function runpodBaseUrl(endpointId: string): string {
  return `https://api.runpod.ai/v2/${encodeURIComponent(endpointId)}`;
}

function runpodHeaders(token: string, withJson = false): HeadersInit {
  const h: Record<string, string> = {};
  const trimmed = token.trim();
  if (trimmed) {
    h.Authorization = `Bearer ${trimmed}`;
  }
  if (withJson) {
    h['Content-Type'] = 'application/json';
  }
  return h;
}

function authHeaders(token: string): HeadersInit {
  const trimmed = token.trim();
  if (!trimmed) return {};
  return { 'X-Worker-Token': trimmed };
}

async function fileToBase64(file: File): Promise<string> {
  const buf = await file.arrayBuffer();
  const bytes = new Uint8Array(buf);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    let chunkStr = '';
    for (let j = 0; j < slice.length; j += 1) {
      chunkStr += String.fromCharCode(slice[j]);
    }
    binary += chunkStr;
  }
  return btoa(binary);
}

function base64ToDocxFile(b64: string, filename: string): File {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new File([bytes], filename || 'humanized.docx', {
    type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  });
}

function mapNetworkError(err: unknown, profile: NeuralWorkerProfile): string {
  const msg = err instanceof Error ? err.message : String(err);
  if (/failed to fetch|networkerror|load failed/i.test(msg)) {
    if (profile === 'local') {
      return 'Không kết nối được với máy cục bộ. Hãy kiểm tra địa chỉ và khởi động dịch vụ trên máy.';
    }
    return 'Không kết nối được với Cloud Modal 24/7. Hãy kiểm tra địa chỉ và kết nối mạng.';
  }
  if (err instanceof SyntaxError) return 'Máy chủ trả về dữ liệu không hợp lệ. Hãy kiểm tra địa chỉ kết nối.';
  return neuralDisplayMessage(msg);
}

export class NeuralAuthError extends Error {}

// Keep older saved addresses usable without exposing provider-specific settings.
export function isLegacyNeuralEndpoint(url: string): boolean {
  return !!extractRunpodEndpointId(normalizeBaseUrl(url));
}

export function neuralDisplayMessage(message: string): string {
  return message
    .replace(/rpa_[\w.-]+/gi, '[Token]')
    .replace(/\S*runpod_worker\S*/gi, 'dịch vụ GPU')
    .replace(/runpod(?: serverless)?/gi, 'đám mây');
}

export async function checkNeuralWorkerHealth(
  endpoint: NeuralWorkerEndpoint,
  profile: NeuralWorkerProfile
): Promise<NeuralWorkerHealth> {
  const base = normalizeBaseUrl(endpoint.url);
  if (!base) {
    throw new Error(
      profile === 'cloud'
        ? 'Hãy nhập địa chỉ Cloud Modal 24/7.'
        : 'Hãy nhập địa chỉ máy cục bộ.'
    );
  }

  const rpId = extractRunpodEndpointId(base);
  const ctrl = new AbortController();
  const timeoutMs = profile === 'cloud' ? 15000 : 8000;
  const timer = window.setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    if (rpId) {
      if (!endpoint.token.trim()) {
        return {
          ok: true,
          engine: 'runpod-serverless-gpu',
          auth_ok: false,
          version: '2.0',
          gpu_name: 'GPU đám mây',
          vram_total_mb: null,
          vram_free_mb: null,
          oracle_v3_ready: true,
          pipeline_ready: true,
          c_free_gb: null,
          d_free_gb: null,
          queue_length: 0,
          active_job_id: null,
          disclaimer: RUNPOD_DISCLAIMER,
        };
      }
      const resp = await fetch(`${runpodBaseUrl(rpId)}/health`, {
        method: 'GET',
        headers: runpodHeaders(endpoint.token),
        signal: ctrl.signal,
      });
      if (resp.status === 401 || resp.status === 403) {
        return {
          ok: true,
          engine: 'runpod-serverless-gpu',
          auth_ok: false,
          version: '2.0',
          gpu_name: 'GPU đám mây',
          vram_total_mb: null,
          vram_free_mb: null,
          oracle_v3_ready: true,
          pipeline_ready: true,
          c_free_gb: null,
          d_free_gb: null,
          queue_length: 0,
          active_job_id: null,
          disclaimer: RUNPOD_DISCLAIMER,
        };
      }
      if (!resp.ok) {
        throw new Error(`Máy chủ trả về lỗi HTTP ${resp.status}. Hãy kiểm tra địa chỉ kết nối.`);
      }
      const rp = (await resp.json()) as {
        jobs?: { inQueue?: number; inProgress?: number };
        workers?: { ready?: number; idle?: number; running?: number };
      };
      const readyW = Number(rp.workers?.ready ?? rp.workers?.idle ?? 0);
      const runningW = Number(rp.workers?.running ?? 0);
      const inQueue = Number(rp.jobs?.inQueue ?? 0);
      return {
        ok: true,
        engine: 'runpod-serverless-gpu',
        auth_ok: true,
        version: '2.0',
        gpu_name: `GPU đám mây (${readyW} sẵn sàng, ${runningW} đang chạy)`,
        vram_total_mb: null,
        vram_free_mb: null,
        oracle_v3_ready: true,
        pipeline_ready: true,
        c_free_gb: null,
        d_free_gb: null,
        queue_length: inQueue,
        active_job_id: null,
        disclaimer: RUNPOD_DISCLAIMER,
      };
    }

    const resp = await fetch(`${base}/health`, {
      method: 'GET',
      headers: authHeaders(endpoint.token),
      signal: ctrl.signal,
    });
    if (resp.status === 401 || resp.status === 403) {
      throw new NeuralAuthError('Token không hợp lệ. Hãy nhập lại Token.');
    }
    if (!resp.ok) {
      throw new Error(`Máy chủ trả về lỗi HTTP ${resp.status}.`);
    }
    return (await resp.json()) as NeuralWorkerHealth;
  } catch (err) {
    if (err instanceof NeuralAuthError) throw err;
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new Error(`Máy chủ chưa phản hồi sau ${timeoutMs / 1000} giây.`);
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
    throw new Error('Hãy nhập địa chỉ kết nối.');
  }
  if (!endpoint.token.trim()) {
    throw new Error('Hãy nhập Token trong phần cài đặt kết nối.');
  }

  const rpId = extractRunpodEndpointId(base);
  if (rpId) {
    if (file.size > RUNPOD_MAX_RAW_BYTES) {
      throw new Error('Tệp .docx vượt quá giới hạn 7 MB của máy chủ.');
    }
    const fileB64 = await fileToBase64(file);
    const stem = file.name.toLowerCase().endsWith('.docx') ? file.name.slice(0, -5) : file.name;
    const outputFilename = `${stem}_humanized.docx`;
    try {
      const resp = await fetch(`${runpodBaseUrl(rpId)}/run`, {
        method: 'POST',
        headers: runpodHeaders(endpoint.token, true),
        body: JSON.stringify({
          input: {
            filename: file.name,
            file_b64: fileB64,
            spelling: opts.spelling,
            mode: opts.mode,
            n_cands: opts.nCands,
            sent_threshold: opts.sentThreshold,
            word_cap: opts.wordCap && opts.wordCap > 0 ? Math.floor(opts.wordCap) : null,
          },
        }),
      });
      const data = (await resp.json().catch(() => ({}))) as { id?: string; error?: string };
      if (resp.status === 401 || resp.status === 403) {
        throw new Error('Token không hợp lệ. Hãy kiểm tra lại trong phần cài đặt kết nối.');
      }
      if (!resp.ok || !data.id) {
        throw new Error(`Máy chủ không nhận tác vụ. Chi tiết: ${data.error || `HTTP ${resp.status}`}`);
      }
      const createdAt = new Date().toISOString();
      runpodJobMetaCache.set(data.id, {
        filename: file.name,
        output_filename: outputFilename,
        mode: opts.mode,
        spelling: opts.spelling,
        created_at: createdAt,
      });
      runpodFileCache.delete(data.id);
      return {
        job_id: data.id,
        status: 'queued',
        stage: 'queued',
        progress_pct: 5,
        filename: file.name,
        output_filename: outputFilename,
        mode: opts.mode,
        spelling: opts.spelling,
        created_at: createdAt,
        started_at: null,
        finished_at: null,
        elapsed_sec: 0,
        logs: [`Đã gửi "${file.name}". Đang khởi động GPU…`],
        error: null,
        summary: null,
        disclaimer: RUNPOD_DISCLAIMER,
      };
    } catch (err) {
      throw new Error(mapNetworkError(err, profile));
    }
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
    if (resp.status === 401 || resp.status === 403) {
      throw new Error('Token không hợp lệ. Hãy kiểm tra lại trong phần cài đặt kết nối.');
    }
    if (!resp.ok) {
      const detail = (data as { error?: string; detail?: string }).error
        || (data as { detail?: string }).detail
        || `HTTP ${resp.status}`;
      throw new Error(`Không gửi được tác vụ: ${detail}`);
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
  const rpId = extractRunpodEndpointId(base);

  if (rpId) {
    const meta = runpodJobMetaCache.get(jobId) || {
      filename: 'document.docx',
      output_filename: 'document_humanized.docx',
      mode: 'neural' as const,
      spelling: 'auto' as const,
      created_at: new Date().toISOString(),
    };
    try {
      const resp = await fetch(`${runpodBaseUrl(rpId)}/status/${encodeURIComponent(jobId)}`, {
        method: 'GET',
        headers: runpodHeaders(endpoint.token),
      });
      if (resp.status === 401 || resp.status === 403) {
        throw new Error('Token không hợp lệ.');
      }
      if (!resp.ok) {
        throw new Error(`Không lấy được tiến độ tác vụ (HTTP ${resp.status}).`);
      }
      const rp = (await resp.json()) as {
        id?: string;
        status?: string;
        delayTime?: number;
        executionTime?: number;
        error?: string;
        output?: {
          ok?: boolean;
          error?: string;
          stage?: string;
          progress_pct?: number;
          elapsed_sec?: number;
          logs?: string[];
          output_filename?: string;
          file_b64?: string;
          summary?: NeuralJobSummary;
          disclaimer?: string;
        } | string;
      };
      const rpStatus = String(rp.status || '').toUpperCase();
      const outObj = typeof rp.output === 'object' && rp.output !== null ? rp.output : null;
      const elapsedFromRp =
        typeof outObj?.elapsed_sec === 'number'
          ? outObj.elapsed_sec
          : typeof rp.executionTime === 'number'
            ? Math.round(rp.executionTime / 100) / 10
            : Math.round(((Date.now() - Date.parse(meta.created_at)) / 1000) * 10) / 10;

      if (rpStatus === 'IN_QUEUE') {
        return {
          job_id: jobId,
          status: 'queued',
          stage: 'queued',
          progress_pct: 5,
          filename: meta.filename,
          output_filename: meta.output_filename,
          mode: meta.mode,
          spelling: meta.spelling,
          created_at: meta.created_at,
          started_at: null,
          finished_at: null,
          elapsed_sec: Math.max(0, elapsedFromRp),
          logs: ['Đang đợi GPU khởi động (khoảng 15–30 giây)…'],
          error: null,
          summary: null,
          disclaimer: RUNPOD_DISCLAIMER,
        };
      }

      if (rpStatus === 'IN_PROGRESS') {
        return {
          job_id: jobId,
          status: 'running',
          stage: outObj?.stage || 'extract',
          progress_pct: typeof outObj?.progress_pct === 'number' ? outObj.progress_pct : 20,
          filename: meta.filename,
          output_filename: meta.output_filename,
          mode: meta.mode,
          spelling: meta.spelling,
          created_at: meta.created_at,
          started_at: meta.created_at,
          finished_at: null,
          elapsed_sec: Math.max(0, elapsedFromRp),
          logs: Array.isArray(outObj?.logs)
            ? outObj.logs
            : [typeof rp.output === 'string' ? rp.output : 'Đang xử lý trên GPU…'],
          error: null,
          summary: null,
          disclaimer: RUNPOD_DISCLAIMER,
        };
      }

      if (rpStatus === 'COMPLETED') {
        if (outObj?.error || !outObj?.file_b64) {
          return {
            job_id: jobId,
            status: 'failed',
            stage: outObj?.stage || 'failed',
            progress_pct: 0,
            filename: meta.filename,
            output_filename: meta.output_filename,
            mode: meta.mode,
            spelling: meta.spelling,
            created_at: meta.created_at,
            started_at: meta.created_at,
            finished_at: new Date().toISOString(),
            elapsed_sec: Math.max(0, elapsedFromRp),
            logs: Array.isArray(outObj?.logs) ? outObj.logs : [],
            error: outObj?.error || 'Máy chủ không trả về tệp .docx kết quả.',
            summary: null,
            disclaimer: RUNPOD_DISCLAIMER,
          };
        }
        const finalName = outObj.output_filename || meta.output_filename;
        if (!runpodFileCache.has(jobId)) {
          runpodFileCache.set(jobId, base64ToDocxFile(outObj.file_b64, finalName));
        }
        return {
          job_id: jobId,
          status: 'completed',
          stage: 'done',
          progress_pct: 100,
          filename: meta.filename,
          output_filename: finalName,
          mode: meta.mode,
          spelling: meta.spelling,
          created_at: meta.created_at,
          started_at: meta.created_at,
          finished_at: new Date().toISOString(),
          elapsed_sec: Math.max(0, elapsedFromRp),
          logs: Array.isArray(outObj.logs) ? outObj.logs : ['Đã xử lý xong trên GPU.'],
          error: null,
          summary: outObj.summary || null,
          disclaimer: outObj.disclaimer || RUNPOD_DISCLAIMER,
        };
      }

      if (rpStatus === 'CANCELLED') {
        return {
          job_id: jobId,
          status: 'cancelled',
          stage: 'cancelled',
          progress_pct: 0,
          filename: meta.filename,
          output_filename: meta.output_filename,
          mode: meta.mode,
          spelling: meta.spelling,
          created_at: meta.created_at,
          started_at: null,
          finished_at: new Date().toISOString(),
          elapsed_sec: Math.max(0, elapsedFromRp),
          logs: ['Đã hủy tác vụ trên máy chủ.'],
          error: null,
          summary: null,
          disclaimer: RUNPOD_DISCLAIMER,
        };
      }

      return {
        job_id: jobId,
        status: 'failed',
        stage: 'failed',
        progress_pct: 0,
        filename: meta.filename,
        output_filename: meta.output_filename,
        mode: meta.mode,
        spelling: meta.spelling,
        created_at: meta.created_at,
        started_at: meta.created_at,
        finished_at: new Date().toISOString(),
        elapsed_sec: Math.max(0, elapsedFromRp),
        logs: Array.isArray(outObj?.logs) ? outObj.logs : [],
        error: rp.error || outObj?.error || 'Máy chủ không xử lý được tác vụ.',
        summary: null,
        disclaimer: RUNPOD_DISCLAIMER,
      };
    } catch (err) {
      throw new Error(mapNetworkError(err, profile));
    }
  }

  try {
    const resp = await fetch(`${base}/api/jobs/${encodeURIComponent(jobId)}`, {
      method: 'GET',
      headers: authHeaders(endpoint.token),
    });
    if (resp.status === 401 || resp.status === 403) {
      throw new Error('Token không hợp lệ.');
    }
    if (!resp.ok) {
      throw new Error(`Không lấy được tiến độ tác vụ (HTTP ${resp.status}).`);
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
  const rpId = extractRunpodEndpointId(base);
  if (rpId) {
    const cached = runpodFileCache.get(jobId);
    if (cached) return cached;
    const status = await getNeuralJobStatus(endpoint, profile, jobId);
    const reloaded = runpodFileCache.get(jobId);
    if (reloaded) return reloaded;
    throw new Error(status.error || 'Không tìm thấy tệp kết quả trên máy chủ.');
  }

  try {
    const resp = await fetch(`${base}/api/jobs/${encodeURIComponent(jobId)}/download`, {
      method: 'GET',
      headers: authHeaders(endpoint.token),
    });
    if (!resp.ok) {
      throw new Error(`Không tải được tệp kết quả (HTTP ${resp.status}).`);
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
  const rpId = extractRunpodEndpointId(base);
  try {
    if (rpId) {
      runpodFileCache.delete(jobId);
      runpodJobMetaCache.delete(jobId);
      await fetch(`${runpodBaseUrl(rpId)}/cancel/${encodeURIComponent(jobId)}`, {
        method: 'POST',
        headers: runpodHeaders(endpoint.token),
      });
      return;
    }
    await fetch(`${base}/api/jobs/${encodeURIComponent(jobId)}`, {
      method: 'DELETE',
      headers: authHeaders(endpoint.token),
    });
  } catch (err) {
    throw new Error(mapNetworkError(err, profile));
  }
}
