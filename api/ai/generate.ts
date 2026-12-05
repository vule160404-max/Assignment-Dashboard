import type { IncomingMessage, ServerResponse } from 'http';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { GetObjectCommand, S3Client } from '@aws-sdk/client-s3';

export const maxDuration = 60;

type AiProviderKeyName =
  | 'perplexity'
  | 'gemini'
  | 'openai'
  | 'anthropic'
  | 'custom_openai';

type StoredAiProviderSecrets = Partial<Record<AiProviderKeyName, string>>;

interface AiInputImage {
  dataUrl: string;
  mimeType?: string;
  label?: string;
}

interface AiRequestBody {
  provider?: string;
  apiKey?: string;
  baseUrl?: string;
  model?: string;
  schema?: string;
  systemPrompt?: string;
  userPrompt?: string;
  images?: AiInputImage[];
  temperature?: number;
  previous_response_id?: string;
  enableWebSearch?: boolean;
  maxOutputTokens?: number;
  reasoningEffort?: 'low' | 'medium' | 'high';
  isResearchStep?: boolean;
  searchFallbackQuery?: string;
  tools?: Array<{ type: 'web_search' | 'fetch_url' }>;
  response_format?: Record<string, unknown>;
}

const AI_VAULT_COOKIE_NAME = 'assigntrack_ai_vault';
const MAX_AI_BODY_BYTES = 6 * 1024 * 1024;
const MAX_PROMPT_CHARS = 120_000;
const MAX_OUTPUT_TOKENS = 8192;
const UPSTREAM_TIMEOUT_MS = 52_000;

const ADMIN_EMAIL = (
  process.env.ADMIN_OWNER_EMAIL || 'vule160404@gmail.com'
)
  .trim()
  .toLowerCase();
const REMOVED_LEGACY_EMAIL = 'cycloneielts@gmail.com';
const GOOGLE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

const UPLOADS_DIR = process.env.VERCEL
  ? path.resolve('/tmp', 'assigntrack-uploads')
  : path.resolve(process.cwd(), 'uploads');
const AI_KEYS_FILE = path.join(UPLOADS_DIR, '.ai-provider-keys.json');

const ALLOWED_PROVIDER_HOSTS: Record<string, Set<string>> = {
  perplexity: new Set(['api.perplexity.ai']),
  gemini: new Set(['generativelanguage.googleapis.com']),
  openai: new Set(['api.openai.com']),
  anthropic: new Set(['api.anthropic.com']),
  custom_openai: new Set([
    'integrate.api.nvidia.com',
    'api.openai.com',
    'openrouter.ai',
    'api.groq.com',
    'api.deepseek.com',
  ]),
};

const PERPLEXITY_AGENT_PRESETS = new Set([
  'fast-search',
  'pro-search',
  'deep-research',
  'advanced-deep-research',
  'low',
  'medium',
  'high',
]);

function cleanEnvValue(raw?: string): string {
  const trimmed = (raw || '').trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

function loadFirebaseConfig(): { projectId: string; databaseId: string } {
  try {
    const raw = fs.readFileSync(
      path.resolve(process.cwd(), 'firebase-applet-config.json'),
      'utf8'
    );
    const parsed = JSON.parse(raw) as {
      projectId?: string;
      firestoreDatabaseId?: string;
    };
    return {
      projectId:
        parsed.projectId ||
        process.env.FIREBASE_PROJECT_ID ||
        'gen-lang-client-0888688386',
      databaseId:
        parsed.firestoreDatabaseId ||
        process.env.FIREBASE_DATABASE_ID ||
        'ai-studio-39ecaf2f-943a-4559-8128-4524e07fb377',
    };
  } catch {
    return {
      projectId:
        process.env.FIREBASE_PROJECT_ID || 'gen-lang-client-0888688386',
      databaseId:
        process.env.FIREBASE_DATABASE_ID ||
        'ai-studio-39ecaf2f-943a-4559-8128-4524e07fb377',
    };
  }
}

const FIREBASE_CFG = loadFirebaseConfig();

let cachedCerts: { certs: Record<string, string>; expiresAt: number } = {
  certs: {},
  expiresAt: 0,
};

async function getGoogleSecureTokenCerts(): Promise<Record<string, string>> {
  const now = Date.now();
  if (now < cachedCerts.expiresAt && Object.keys(cachedCerts.certs).length > 0) {
    return cachedCerts.certs;
  }
  const resp = await fetch(GOOGLE_CERTS_URL, {
    signal: AbortSignal.timeout(6000),
  });
  if (!resp.ok) {
    throw new Error(`Failed to fetch Google certs: ${resp.status}`);
  }
  const certs = (await resp.json()) as Record<string, string>;
  const cacheControl = resp.headers.get('cache-control') || '';
  const maxAgeMatch = /max-age=(\d+)/i.exec(cacheControl);
  const ttlMs = maxAgeMatch ? Number(maxAgeMatch[1]) * 1000 : 3600 * 1000;
  cachedCerts = { certs, expiresAt: now + ttlMs };
  return certs;
}

function decodeBase64UrlJson<T>(segment: string): T | null {
  try {
    const padded = segment.replace(/-/g, '+').replace(/_/g, '/');
    const json = Buffer.from(padded, 'base64').toString('utf8');
    return JSON.parse(json) as T;
  } catch {
    return null;
  }
}

async function verifyTeamBearerToken(authHeader?: string): Promise<{
  authenticated: boolean;
  authorized: boolean;
  isAdmin: boolean;
  uid?: string;
}> {
  if (
    !authHeader ||
    !authHeader.startsWith('Bearer ') ||
    !FIREBASE_CFG.projectId
  ) {
    return { authenticated: false, authorized: false, isAdmin: false };
  }
  const token = authHeader.slice(7).trim();
  const parts = token.split('.');
  if (parts.length !== 3) {
    return { authenticated: false, authorized: false, isAdmin: false };
  }
  const [headerB64, payloadB64, sigB64] = parts;
  const header = decodeBase64UrlJson<{ alg?: string; kid?: string }>(headerB64);
  const payload = decodeBase64UrlJson<{
    aud?: string;
    iss?: string;
    sub?: string;
    exp?: number;
    iat?: number;
    email?: string;
    email_verified?: boolean;
  }>(payloadB64);

  if (!header || !payload || header.alg !== 'RS256' || !header.kid) {
    return { authenticated: false, authorized: false, isAdmin: false };
  }
  const nowSec = Math.floor(Date.now() / 1000);
  const expectedIssuer = `https://securetoken.google.com/${FIREBASE_CFG.projectId}`;
  if (
    payload.aud !== FIREBASE_CFG.projectId ||
    payload.iss !== expectedIssuer ||
    !payload.sub ||
    typeof payload.exp !== 'number' ||
    payload.exp <= nowSec ||
    typeof payload.iat !== 'number' ||
    payload.iat > nowSec + 300 ||
    typeof payload.email !== 'string' ||
    !payload.email ||
    payload.email_verified !== true
  ) {
    return { authenticated: false, authorized: false, isAdmin: false };
  }

  try {
    const certs = await getGoogleSecureTokenCerts();
    const pem = certs[header.kid];
    if (!pem) return { authenticated: false, authorized: false, isAdmin: false };
    const verifier = crypto.createVerify('RSA-SHA256');
    verifier.update(`${headerB64}.${payloadB64}`);
    verifier.end();
    const sigBuf = Buffer.from(
      sigB64.replace(/-/g, '+').replace(/_/g, '/'),
      'base64'
    );
    if (!verifier.verify(pem, sigBuf)) {
      return { authenticated: false, authorized: false, isAdmin: false };
    }
  } catch {
    return { authenticated: false, authorized: false, isAdmin: false };
  }

  const normalizedEmail = payload.email.trim().toLowerCase();
  if (normalizedEmail === REMOVED_LEGACY_EMAIL) {
    return { authenticated: true, authorized: false, isAdmin: false };
  }
  if (normalizedEmail === ADMIN_EMAIL) {
    return {
      authenticated: true,
      authorized: true,
      isAdmin: true,
      uid: payload.sub,
    };
  }

  try {
    const docUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
      FIREBASE_CFG.projectId
    )}/databases/${encodeURIComponent(
      FIREBASE_CFG.databaseId
    )}/documents/users/${encodeURIComponent(payload.sub)}`;
    const userResp = await fetch(docUrl, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(6000),
    });
    if (!userResp.ok) {
      return { authenticated: true, authorized: false, isAdmin: false };
    }
    const userDoc = (await userResp.json()) as {
      fields?: {
        role?: { stringValue?: string };
        status?: { stringValue?: string };
      };
    };
    const role = userDoc.fields?.role?.stringValue;
    const status = userDoc.fields?.status?.stringValue;
    if (status !== 'active') {
      return { authenticated: true, authorized: false, isAdmin: false };
    }
    if (role === 'owner' || role === 'admin') {
      return {
        authenticated: true,
        authorized: true,
        isAdmin: true,
        uid: payload.sub,
      };
    }
    if (role === 'staff') {
      return {
        authenticated: true,
        authorized: true,
        isAdmin: false,
        uid: payload.sub,
      };
    }
    return { authenticated: true, authorized: false, isAdmin: false };
  } catch {
    return { authenticated: true, authorized: false, isAdmin: false };
  }
}

function getVaultCipherKey(): Buffer | null {
  const secret = cleanEnvValue(process.env.VAULT_SECRET);
  if (secret.length < 16) return null;
  return crypto.scryptSync(secret, 'assigntrack-vault-salt-2026', 32);
}

function createR2VaultClient(): { client: S3Client; bucket: string } | null {
  const accountId = cleanEnvValue(process.env.R2_ACCOUNT_ID);
  const bucket = cleanEnvValue(process.env.R2_BUCKET || process.env.R2_BUCKET_NAME);
  const accessKeyId = cleanEnvValue(process.env.R2_ACCESS_KEY_ID);
  const secretAccessKey = cleanEnvValue(process.env.R2_SECRET_ACCESS_KEY);
  const explicitEndpoint = cleanEnvValue(process.env.R2_ENDPOINT);
  let endpoint = '';
  if (explicitEndpoint) {
    try {
      const withScheme = /^https?:\/\//i.test(explicitEndpoint)
        ? explicitEndpoint
        : `https://${explicitEndpoint}`;
      const parsed = new URL(withScheme);
      if (/\.r2\.cloudflarestorage\.com$/i.test(parsed.hostname)) {
        endpoint = parsed.origin;
      }
    } catch {
      // ignore
    }
  }
  if (!endpoint && accountId) {
    endpoint = `https://${accountId}.r2.cloudflarestorage.com`;
  }
  if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) return null;
  return {
    bucket,
    client: new S3Client({
      region: 'auto',
      endpoint,
      forcePathStyle: true,
      requestChecksumCalculation: 'WHEN_REQUIRED',
      responseChecksumValidation: 'WHEN_REQUIRED',
      credentials: { accessKeyId, secretAccessKey },
    }),
  };
}

function resolveSafeBaseUrl(
  provider: string,
  rawBaseUrl: string,
  defaultBase: string
): string {
  const allowed = ALLOWED_PROVIDER_HOSTS[provider];
  if (!allowed) {
    const err = new Error(
      `Nhà cung cấp AI "${provider}" không hợp lệ.`
    ) as Error & { status?: number };
    err.status = 400;
    throw err;
  }
  const trimmed = rawBaseUrl.trim();
  if (!trimmed) return defaultBase.replace(/\/+$/, '');
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    const err = new Error('Đường dẫn baseUrl không hợp lệ.') as Error & {
      status?: number;
    };
    err.status = 400;
    throw err;
  }
  const host = parsed.hostname.toLowerCase();
  if (
    parsed.protocol !== 'https:' ||
    parsed.username ||
    parsed.password ||
    (parsed.port && parsed.port !== '443') ||
    parsed.pathname.includes('..') ||
    !allowed.has(host)
  ) {
    const err = new Error(
      `Tên miền baseUrl "${host}" không nằm trong danh sách HTTPS cho phép của ${provider}.`
    ) as Error & { status?: number };
    err.status = 400;
    throw err;
  }
  return `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, '');
}

function normalizeInputImages(raw: unknown): Array<{
  dataUrl: string;
  mimeType: string;
  base64Data: string;
}> {
  if (!Array.isArray(raw)) return [];
  const out: Array<{ dataUrl: string; mimeType: string; base64Data: string }> =
    [];
  for (const item of raw.slice(0, 8)) {
    if (!item || typeof item !== 'object') continue;
    const rawUrl = (item as AiInputImage).dataUrl;
    if (typeof rawUrl !== 'string') continue;
    const trimmed = rawUrl.trim();
    const m = trimmed.match(
      /^data:(image\/(?:png|jpeg|jpg|webp|gif));base64,([A-Za-z0-9+/=\s]+)$/i
    );
    if (!m) continue;
    const mimeType =
      m[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : m[1].toLowerCase();
    const base64Data = m[2].replace(/\s+/g, '');
    if (!base64Data || base64Data.length > 4_000_000) continue;
    out.push({
      dataUrl: `data:${mimeType};base64,${base64Data}`,
      mimeType,
      base64Data,
    });
  }
  return out;
}

function sendJson(res: ServerResponse, statusCode: number, payload: unknown): void {
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(payload));
}

async function readJsonBody(
  req: IncomingMessage & { body?: unknown },
  maxBytes = MAX_AI_BODY_BYTES
): Promise<AiRequestBody> {
  if (req.body && typeof req.body === 'object') {
    const serialized = JSON.stringify(req.body);
    if (Buffer.byteLength(serialized, 'utf8') > maxBytes) {
      const err = new Error('Payload too large') as Error & { status?: number };
      err.status = 413;
      throw err;
    }
    return req.body as AiRequestBody;
  }
  if (typeof req.body === 'string') {
    if (Buffer.byteLength(req.body, 'utf8') > maxBytes) {
      const err = new Error('Payload too large') as Error & { status?: number };
      err.status = 413;
      throw err;
    }
    const trimmed = req.body.trim();
    return trimmed ? (JSON.parse(trimmed) as AiRequestBody) : {};
  }
  const chunks: Buffer[] = [];
  let totalBytes = 0;
  for await (const chunk of req) {
    const buf = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
    totalBytes += buf.length;
    if (totalBytes > maxBytes) {
      const err = new Error('Payload too large') as Error & { status?: number };
      err.status = 413;
      throw err;
    }
    chunks.push(buf);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  return JSON.parse(raw) as AiRequestBody;
}

function decryptVaultSeal(seal?: string | null): StoredAiProviderSecrets {
  const cipherKey = getVaultCipherKey();
  if (!cipherKey || !seal || typeof seal !== 'string') return {};
  const parts = seal.trim().split('.');
  if (parts.length !== 3) return {};
  try {
    const iv = Buffer.from(parts[0], 'hex');
    const tag = Buffer.from(parts[1], 'hex');
    const encrypted = Buffer.from(parts[2], 'hex');
    if (iv.length !== 12 || tag.length !== 16) return {};
    const decipher = crypto.createDecipheriv('aes-256-gcm', cipherKey, iv);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([
      decipher.update(encrypted),
      decipher.final(),
    ]).toString('utf8');
    const parsed = JSON.parse(decrypted) as StoredAiProviderSecrets;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function readVaultFromReq(req: IncomingMessage): StoredAiProviderSecrets {
  let merged: StoredAiProviderSecrets = {};
  const cookieHeader = req.headers?.cookie || '';
  if (cookieHeader) {
    for (const pair of cookieHeader.split(';')) {
      const idx = pair.indexOf('=');
      if (idx === -1) continue;
      const k = pair.slice(0, idx).trim();
      const v = pair.slice(idx + 1).trim();
      if (k === AI_VAULT_COOKIE_NAME && v) {
        try {
          merged = { ...merged, ...decryptVaultSeal(decodeURIComponent(v)) };
        } catch {
          // ignore
        }
      }
    }
  }
  const sealHeader = req.headers?.['x-vault-seal'];
  if (typeof sealHeader === 'string' && sealHeader.trim()) {
    merged = { ...merged, ...decryptVaultSeal(sealHeader.trim()) };
  }
  return merged;
}

function getEnvKey(provider: string): string {
  switch (provider) {
    case 'perplexity':
      return (process.env.PERPLEXITY_API_KEY || '').trim();
    case 'gemini':
      return (process.env.GEMINI_API_KEY || '').trim();
    case 'openai':
      return (process.env.OPENAI_API_KEY || '').trim();
    case 'anthropic':
      return (process.env.ANTHROPIC_API_KEY || '').trim();
    case 'custom_openai':
      return (
        process.env.CUSTOM_OPENAI_API_KEY ||
        process.env.NVIDIA_API_KEY ||
        ''
      ).trim();
    default:
      return '';
  }
}

async function resolveProviderKey(
  req: IncomingMessage,
  provider: string,
  rawApiKey?: string
): Promise<string> {
  if (rawApiKey && rawApiKey.trim()) return rawApiKey.trim();
  const fromHeaders = readVaultFromReq(req);
  const headerKey = (fromHeaders[provider as AiProviderKeyName] || '').trim();
  if (headerKey) return headerKey;
  if (getVaultCipherKey()) {
    try {
      const raw = await fs.promises.readFile(AI_KEYS_FILE, 'utf8');
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      const diskVault =
        typeof parsed?.encryptedSeal === 'string'
          ? decryptVaultSeal(parsed.encryptedSeal)
          : (parsed as StoredAiProviderSecrets);
      const diskKey = (diskVault?.[provider as AiProviderKeyName] || '').trim();
      if (diskKey) return diskKey;
    } catch {
      // ignore
    }
  }
  const r2 = createR2VaultClient();
  if (r2) {
    try {
      const resp = await r2.client.send(
        new GetObjectCommand({
          Bucket: r2.bucket,
          Key: '.secrets/ai-provider-keys.json',
        })
      );
      const bytes = await resp.Body?.transformToByteArray();
      if (bytes) {
        const parsed = JSON.parse(Buffer.from(bytes).toString('utf8')) as Record<
          string,
          unknown
        >;
        const r2Vault =
          typeof parsed?.encryptedSeal === 'string'
            ? decryptVaultSeal(parsed.encryptedSeal)
            : (parsed as StoredAiProviderSecrets);
        const r2Key = (r2Vault?.[provider as AiProviderKeyName] || '').trim();
        if (r2Key) return r2Key;
      }
    } catch {
      // ignore
    }
  }
  return getEnvKey(provider);
}

function resolveNvidiaModel(model: string): string {
  if (model.includes('/')) return model;
  if (/^deepseek/i.test(model)) return `deepseek-ai/${model}`;
  if (/^llama/i.test(model)) return `meta/${model}`;
  if (/^qwen/i.test(model)) return `qwen/${model}`;
  if (/^mistral/i.test(model)) return `mistralai/${model}`;
  if (/^gemma/i.test(model)) return `google/${model}`;
  if (/^glm/i.test(model)) return `z-ai/${model}`;
  if (/^kimi/i.test(model)) return `moonshotai/${model}`;
  if (/^minimax/i.test(model)) return `minimaxai/${model}`;
  if (/^nemotron/i.test(model)) return `nvidia/${model}`;
  return model;
}

export default async function handler(
  req: IncomingMessage & { body?: unknown },
  res: ServerResponse
): Promise<void> {
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.end();
    return;
  }

  if (req.method !== 'POST') {
    sendJson(res, 405, { error: 'Method Not Allowed. Use POST.' });
    return;
  }

  const auth = await verifyTeamBearerToken(req.headers.authorization);
  if (!auth.authorized) {
    sendJson(res, auth.authenticated ? 403 : 401, {
      error:
        'Yêu cầu tài khoản đã xác minh email với quyền Admin hoặc Nhân sự đang hoạt động.',
    });
    return;
  }

  let body: AiRequestBody;
  try {
    body = await readJsonBody(req, MAX_AI_BODY_BYTES);
  } catch (parseErr) {
    const status =
      (parseErr as { status?: number })?.status === 413 ? 413 : 400;
    sendJson(res, status, {
      error:
        status === 413
          ? 'Dữ liệu yêu cầu vượt quá giới hạn 6 MB.'
          : 'Dữ liệu JSON gửi lên không hợp lệ.',
    });
    return;
  }

  const provider =
    typeof body.provider === 'string' && body.provider.trim()
      ? body.provider.trim()
      : 'perplexity';
  if (!ALLOWED_PROVIDER_HOSTS[provider]) {
    sendJson(res, 400, {
      error: `Nhà cung cấp AI "${provider}" không được hỗ trợ.`,
    });
    return;
  }

  const rawApiKey =
    typeof body.apiKey === 'string' ? body.apiKey.trim() : '';
  const apiKey = await resolveProviderKey(req, provider, rawApiKey);
  const model =
    typeof body.model === 'string' && body.model.trim()
      ? body.model.trim()
      : provider === 'perplexity'
      ? 'pro-search'
      : provider === 'openai'
      ? 'gpt-4.1'
      : provider === 'anthropic'
      ? 'claude-3-7-sonnet-latest'
      : 'gemini-2.5-flash';
  const baseUrl = typeof body.baseUrl === 'string' ? body.baseUrl.trim() : '';
  const schema = typeof body.schema === 'string' ? body.schema.trim() : '';
  const systemPrompt =
    typeof body.systemPrompt === 'string' ? body.systemPrompt : '';
  const userPrompt = typeof body.userPrompt === 'string' ? body.userPrompt : '';
  const inputImages = normalizeInputImages(body.images);
  const temperature =
    typeof body.temperature === 'number'
      ? Math.max(0, Math.min(1.5, body.temperature))
      : 0.4;
  const requestedMaxTokens =
    typeof body.maxOutputTokens === 'number' &&
    Number.isFinite(body.maxOutputTokens) &&
    body.maxOutputTokens > 0
      ? Math.min(MAX_OUTPUT_TOKENS, Math.round(body.maxOutputTokens))
      : undefined;

  if (!apiKey) {
    sendJson(res, 400, {
      error:
        'Vui lòng nhập API Key của Chatbot trong phần Cài đặt AI trước khi chạy.',
    });
    return;
  }

  if (!userPrompt.trim()) {
    sendJson(res, 400, {
      error: 'Nội dung yêu cầu (prompt) không được để trống.',
    });
    return;
  }

  if (
    systemPrompt.length > MAX_PROMPT_CHARS ||
    userPrompt.length > MAX_PROMPT_CHARS
  ) {
    sendJson(res, 413, {
      error:
        'Nội dung systemPrompt hoặc userPrompt vượt quá giới hạn tối đa 120.000 ký tự.',
    });
    return;
  }

  try {
    if (provider === 'gemini') {
      const cleanBase = resolveSafeBaseUrl(
        'gemini',
        baseUrl,
        'https://generativelanguage.googleapis.com/v1beta'
      );
      const url = `${cleanBase}/models/${encodeURIComponent(
        model
      )}:generateContent`;

      const geminiParts: Array<Record<string, unknown>> = [
        { text: userPrompt },
        ...inputImages.map((img) => ({
          inlineData: {
            mimeType: img.mimeType,
            data: img.base64Data,
          },
        })),
      ];
      const payload: Record<string, unknown> = {
        contents: [{ role: 'user', parts: geminiParts }],
        generationConfig: {
          temperature,
          maxOutputTokens: requestedMaxTokens ?? MAX_OUTPUT_TOKENS,
        },
      };
      if (systemPrompt.trim()) {
        payload.systemInstruction = { parts: [{ text: systemPrompt }] };
      }

      const resp = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey,
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
      });
      const data = (await resp.json().catch(() => ({}))) as Record<
        string,
        unknown
      >;
      if (!resp.ok) {
        const errObj = data.error as { message?: string } | undefined;
        sendJson(res, resp.status, {
          error:
            errObj?.message ||
            `Gemini API trả về lỗi HTTP ${resp.status}. Vui lòng kiểm tra API Key hoặc tên Model.`,
        });
        return;
      }
      const candidates = Array.isArray(data.candidates) ? data.candidates : [];
      const firstCandidate = candidates[0] as
        | { content?: { parts?: { text?: string }[] } }
        | undefined;
      const text = (firstCandidate?.content?.parts || [])
        .map((p) => p.text || '')
        .join('')
        .trim();

      sendJson(res, 200, { text, model, provider });
      return;
    }

    // Helper: Perplexity Search API (POST https://api.perplexity.ai/search)
    const runPerplexitySearchApi = async (rawQueryInput: string) => {
      const queries = rawQueryInput
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean)
        .map((q) => q.slice(0, 380))
        .slice(0, 4);
      const searchPayload = {
        query:
          queries.length > 1
            ? queries
            : queries[0] || rawQueryInput.trim().slice(0, 380),
        max_results: 12,
      };
      const httpResp = await fetch('https://api.perplexity.ai/search', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify(searchPayload),
        signal: AbortSignal.timeout(15_000),
      });
      const rawJson = (await httpResp.json().catch(() => ({}))) as {
        id?: string;
        results?: Array<{
          title?: string;
          url?: string;
          snippet?: string;
          date?: string;
          last_updated?: string;
        }>;
        error?: { message?: string };
        detail?: string;
      };
      if (!httpResp.ok) {
        const err = new Error(
          rawJson?.error?.message ||
            rawJson?.detail ||
            `Perplexity Search API lỗi HTTP ${httpResp.status}.`
        ) as Error & { status?: number };
        err.status = httpResp.status;
        throw err;
      }
      const results = Array.isArray(rawJson.results) ? rawJson.results : [];
      const formattedText =
        results.length > 0
          ? results
              .map((r, idx) => {
                const dateLabel = r.date || r.last_updated || 'n.d.';
                return `[${idx + 1}] ${r.title || 'Untitled Source'} (${dateLabel})\nURL: ${r.url || ''}\nExcerpt: ${(r.snippet || '').trim()}`;
              })
              .join('\n\n')
          : 'No web search results returned.';
      return {
        text: formattedText,
        id: rawJson.id,
        results,
      };
    };

    const isPerplexitySearchApi =
      provider === 'perplexity' &&
      (schema === 'search' || model === 'perplexity-search');

    if (isPerplexitySearchApi) {
      try {
        const searchRes = await runPerplexitySearchApi(userPrompt);
        sendJson(res, 200, {
          text: searchRes.text,
          id: searchRes.id,
          model: 'perplexity-search',
          provider: 'perplexity',
          schema: 'search',
          search_results: searchRes.results,
        });
      } catch (err) {
        const errObj = err as { status?: number; message?: string };
        sendJson(res, errObj?.status || 502, {
          error:
            errObj?.message || 'Perplexity Search API không phản hồi kịp thời.',
        });
      }
      return;
    }

    const isPerplexityMessagesSchema =
      provider === 'perplexity' &&
      (schema === 'messages' ||
        /\/orchestrator\/?$/i.test(baseUrl) ||
        /\/messages\/?$/i.test(baseUrl));

    const isPerplexityAgentSchema =
      provider === 'perplexity' &&
      !isPerplexityMessagesSchema &&
      schema !== 'sonar' &&
      !/^sonar/i.test(model);

    if (isPerplexityAgentSchema) {
      const trimmedTarget = model.replace(/^preset:/i, '').trim();
      const isPreset = PERPLEXITY_AGENT_PRESETS.has(trimmedTarget.toLowerCase());
      const isDeepPreset = /deep-research/i.test(trimmedTarget);
      const isResearchStep = Boolean(body.isResearchStep);
      const agentInput: unknown =
        inputImages.length > 0
          ? [
              {
                type: 'message',
                role: 'user',
                content: [
                  { type: 'input_text', text: userPrompt },
                  ...inputImages.map((img) => ({
                    type: 'input_image',
                    image_url: img.dataUrl,
                  })),
                ],
              },
            ]
          : userPrompt;

      const reqPayload: Record<string, unknown> = {
        input: agentInput,
        max_output_tokens:
          requestedMaxTokens ?? (isResearchStep ? 1800 : 4096),
      };
      if (systemPrompt.trim()) {
        reqPayload.instructions = systemPrompt.trim();
      }
      if (typeof temperature === 'number') {
        reqPayload.temperature = temperature;
      }
      if (body.previous_response_id?.trim()) {
        reqPayload.previous_response_id = body.previous_response_id.trim();
      }
      if (body.response_format && typeof body.response_format === 'object') {
        reqPayload.response_format = body.response_format;
      }

      if (isPreset) {
        reqPayload.preset = trimmedTarget.toLowerCase();
        if (!isDeepPreset) {
          reqPayload.max_steps = 3;
        }
        if (Array.isArray(body.tools) && body.tools.length > 0) {
          reqPayload.tools = body.tools;
        }
      } else {
        reqPayload.model = trimmedTarget;
        if (Array.isArray(body.tools) && body.tools.length > 0) {
          reqPayload.tools = body.tools;
          reqPayload.max_steps = 3;
        } else if (body.enableWebSearch !== false) {
          reqPayload.tools = [{ type: 'web_search' }];
          reqPayload.max_steps = 3;
        } else {
          reqPayload.max_steps = 1;
        }
        const desiredEffort =
          body.reasoningEffort ||
          (/glm-5\.3/i.test(trimmedTarget) ? 'low' : undefined);
        if (desiredEffort) {
          reqPayload.reasoning = { effort: desiredEffort };
        }
      }

      const deadlineMs = isResearchStep ? 25_000 : 50_000;
      const controller = new AbortController();
      const timeoutHandle = setTimeout(() => controller.abort(), deadlineMs);

      let streamedText = '';
      let completedResponse: {
        id?: string;
        model?: string;
        output_text?: string;
        output?: unknown[];
        usage?: unknown;
      } | null = null;

      try {
        let httpResp = await fetch('https://api.perplexity.ai/v1/agent', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'text/event-stream',
            Authorization: `Bearer ${apiKey}`,
          },
          body: JSON.stringify({ ...reqPayload, stream: true }),
          signal: controller.signal,
        });

        if (httpResp.status === 400 && reqPayload.reasoning) {
          const retryPayload = { ...reqPayload };
          delete retryPayload.reasoning;
          httpResp = await fetch('https://api.perplexity.ai/v1/agent', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Accept: 'text/event-stream',
              Authorization: `Bearer ${apiKey}`,
            },
            body: JSON.stringify({ ...retryPayload, stream: true }),
            signal: controller.signal,
          });
        }

        if (httpResp.status === 400 && inputImages.length > 0) {
          const textOnlyPayload: Record<string, unknown> = {
            ...reqPayload,
            input: userPrompt,
          };
          delete textOnlyPayload.reasoning;
          httpResp = await fetch('https://api.perplexity.ai/v1/agent', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Accept: 'text/event-stream',
              Authorization: `Bearer ${apiKey}`,
            },
            body: JSON.stringify({ ...textOnlyPayload, stream: true }),
            signal: controller.signal,
          });
        }

        if (!httpResp.ok) {
          const rawJson = (await httpResp.json().catch(() => ({}))) as Record<
            string,
            unknown
          >;
          const errObj = rawJson.error as { message?: string } | undefined;
          const err = new Error(
            errObj?.message ||
              (typeof rawJson.detail === 'string' ? rawJson.detail : '') ||
              `Perplexity Agent API HTTP ${httpResp.status}`
          ) as Error & { status?: number };
          err.status = httpResp.status;
          throw err;
        }

        const contentType = httpResp.headers.get('content-type') || '';
        if (contentType.includes('application/json')) {
          completedResponse = (await httpResp.json().catch(() => null)) as typeof completedResponse;
        } else if (httpResp.body) {
          const reader = httpResp.body.getReader();
          const decoder = new TextDecoder('utf-8');
          let buffer = '';

          try {
            while (true) {
              const { value, done } = await reader.read();
              if (done) break;
              buffer += decoder.decode(value, { stream: true });
              const lines = buffer.split(/\r?\n/);
              buffer = lines.pop() || '';

              for (const rawLine of lines) {
                const line = rawLine.trim();
                if (!line.startsWith('data:')) continue;
                const payloadStr = line.slice(5).trim();
                if (!payloadStr || payloadStr === '[DONE]') continue;
                try {
                  const evt = JSON.parse(payloadStr) as {
                    type?: string;
                    delta?: string;
                    text?: string;
                    error?: { message?: string };
                    response?: {
                      id?: string;
                      model?: string;
                      output_text?: string;
                      output?: unknown[];
                      usage?: unknown;
                    };
                  };
                  if (
                    evt.type === 'response.output_text.delta' &&
                    typeof evt.delta === 'string'
                  ) {
                    streamedText += evt.delta;
                  } else if (
                    evt.type === 'response.output_text.done' &&
                    typeof evt.text === 'string' &&
                    !streamedText
                  ) {
                    streamedText = evt.text;
                  } else if (
                    evt.type === 'response.completed' &&
                    evt.response
                  ) {
                    completedResponse = evt.response;
                  } else if (evt.type === 'response.failed' || evt.type === 'error') {
                    throw new Error(
                      evt.error?.message || 'Perplexity Agent stream báo lỗi.'
                    );
                  }
                } catch (parseOrEvtErr) {
                  if (
                    parseOrEvtErr instanceof Error &&
                    parseOrEvtErr.message.includes('Perplexity Agent')
                  ) {
                    throw parseOrEvtErr;
                  }
                }
              }
            }
          } catch (readErr) {
            if (streamedText.trim().length < 120) {
              throw readErr;
            }
          } finally {
            try {
              reader.releaseLock();
            } catch {
              // ignore
            }
          }
        }

        clearTimeout(timeoutHandle);

        const outputItems = Array.isArray(completedResponse?.output)
          ? completedResponse.output
          : [];
        const searchResults: unknown[] = [];
        const annotations: unknown[] = [];

        for (const item of outputItems) {
          if (!item || typeof item !== 'object') continue;
          const typed = item as {
            type?: string;
            results?: unknown[];
            content?: Array<{
              type?: string;
              text?: string;
              annotations?: unknown[];
            }>;
          };
          if (typed.type === 'search_results' && Array.isArray(typed.results)) {
            searchResults.push(...typed.results);
          }
          if (Array.isArray(typed.content)) {
            for (const part of typed.content) {
              if (Array.isArray(part?.annotations)) {
                annotations.push(...part.annotations);
              }
            }
          }
        }

        const finalRawText =
          completedResponse?.output_text || streamedText || '';
        const outputText = finalRawText
          .replace(/<think>[\s\S]*?<\/think>/gi, '')
          .trim();

        if (!outputText) {
          throw new Error(
            `Perplexity Agent (${trimmedTarget}) trả về nội dung rỗng.`
          );
        }

        sendJson(res, 200, {
          text: outputText,
          output_text: outputText,
          id: completedResponse?.id,
          model: completedResponse?.model || trimmedTarget,
          provider: 'perplexity',
          schema: 'agent',
          search_results: searchResults,
          annotations,
          usage: completedResponse?.usage,
        });
        return;
      } catch (err) {
        clearTimeout(timeoutHandle);
        const errObj = err as { status?: number; name?: string; message?: string };
        const isTimeout =
          errObj?.name === 'AbortError' ||
          errObj?.name === 'TimeoutError' ||
          String(errObj?.message || '')
            .toLowerCase()
            .includes('aborted');

        if (isResearchStep && (isTimeout || (errObj?.status || 0) >= 500)) {
          try {
            const fallbackQuery =
              typeof body.searchFallbackQuery === 'string' &&
              body.searchFallbackQuery.trim()
                ? body.searchFallbackQuery.trim()
                : userPrompt.slice(0, 360);
            const fallbackRes = await runPerplexitySearchApi(fallbackQuery);
            sendJson(res, 200, {
              text: fallbackRes.text,
              id: fallbackRes.id,
              model: 'perplexity-search (fallback)',
              provider: 'perplexity',
              schema: 'search',
              search_results: fallbackRes.results,
            });
            return;
          } catch {
            // fall through
          }
        }

        if (isTimeout) {
          sendJson(res, 504, {
            error: isResearchStep
              ? 'Perplexity Agent tra cứu quá lâu (>25s). Hãy chọn "Search API (/search) · Rẻ nhất" ở Bước 1 để tra cứu chỉ trong 1-2 giây.'
              : `Model "${trimmedTarget}" phản hồi quá lâu (>50s). Hãy thử bấm Viết lại mục này.`,
          });
          return;
        }

        const status =
          typeof errObj?.status === 'number' &&
          errObj.status >= 400 &&
          errObj.status < 600
            ? errObj.status
            : 500;
        sendJson(res, status, {
          error:
            errObj?.message ||
            `Perplexity Agent API lỗi HTTP ${status}. Vui lòng kiểm tra Preset, Model hoặc API Key.`,
        });
        return;
      }
    }

    if (provider === 'anthropic' || isPerplexityMessagesSchema) {
      const defaultMessagesBase =
        provider === 'perplexity'
          ? 'https://api.perplexity.ai/orchestrator'
          : 'https://api.anthropic.com/v1';
      const cleanBase = resolveSafeBaseUrl(
        provider,
        baseUrl,
        defaultMessagesBase
      );
      const url = cleanBase.endsWith('/messages')
        ? cleanBase
        : cleanBase.endsWith('/v1')
        ? `${cleanBase}/messages`
        : `${cleanBase}/v1/messages`;

      const anthropicContent: unknown =
        inputImages.length > 0
          ? [
              ...inputImages.map((img) => ({
                type: 'image',
                source: {
                  type: 'base64',
                  media_type: img.mimeType,
                  data: img.base64Data,
                },
              })),
              { type: 'text', text: userPrompt },
            ]
          : userPrompt;

      const payload: Record<string, unknown> = {
        model,
        max_tokens: requestedMaxTokens ?? MAX_OUTPUT_TOKENS,
        temperature,
        messages: [{ role: 'user', content: anthropicContent }],
      };
      if (systemPrompt.trim()) {
        payload.system = systemPrompt;
      }

      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
      };
      if (provider === 'perplexity') {
        headers.Authorization = `Bearer ${apiKey}`;
      }

      const resp = await fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
      });
      const data = (await resp.json().catch(() => ({}))) as Record<
        string,
        unknown
      >;
      if (!resp.ok) {
        const errObj = data.error as { message?: string } | undefined;
        sendJson(res, resp.status, {
          error:
            errObj?.message ||
            `Messages API (${provider}) lỗi HTTP ${resp.status}. Vui lòng kiểm tra API Key hoặc Model.`,
        });
        return;
      }
      const contentArr = Array.isArray(data.content) ? data.content : [];
      const text = contentArr
        .map((block: { type?: string; text?: string }) =>
          block?.type === 'text' ? block.text || '' : ''
        )
        .join('')
        .trim();

      sendJson(res, 200, { text, model, provider, schema: 'messages' });
      return;
    }

    // Perplexity Sonar (/chat/completions), OpenAI, NVIDIA NIM, or Custom OpenAI-Compatible
    const defaultBaseByProvider =
      provider === 'perplexity'
        ? 'https://api.perplexity.ai'
        : 'https://api.openai.com/v1';
    const cleanBase = resolveSafeBaseUrl(
      provider,
      baseUrl,
      defaultBaseByProvider
    ).replace(/\/chat\/completions$/i, '');

    let url = '';
    if (provider === 'perplexity') {
      url = 'https://api.perplexity.ai/chat/completions';
    } else {
      url = cleanBase.endsWith('/v1')
        ? `${cleanBase}/chat/completions`
        : `${cleanBase}/v1/chat/completions`;
    }

    const isNvidiaNim = /integrate\.api\.nvidia\.com/i.test(cleanBase);
    const resolvedModel = isNvidiaNim ? resolveNvidiaModel(model) : model;

    const messages: { role: string; content: unknown }[] = [];
    if (systemPrompt.trim()) {
      messages.push({ role: 'system', content: systemPrompt });
    }
    if (inputImages.length > 0) {
      messages.push({
        role: 'user',
        content: [
          { type: 'text', text: userPrompt },
          ...inputImages.map((img) => ({
            type: 'image_url',
            image_url: { url: img.dataUrl },
          })),
        ],
      });
    } else {
      messages.push({ role: 'user', content: userPrompt });
    }

    const resp = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: resolvedModel,
        messages,
        temperature,
        max_tokens: requestedMaxTokens ?? 4096,
      }),
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });

    const rawText = await resp.text().catch(() => '');
    let data: Record<string, unknown> = {};
    try {
      data = JSON.parse(rawText) as Record<string, unknown>;
    } catch {
      // non-json
    }

    if (!resp.ok) {
      const errObj = data.error as { message?: string } | undefined;
      const detailMsg =
        errObj?.message ||
        (typeof data.detail === 'string' ? data.detail : '') ||
        (typeof data.title === 'string' ? data.title : '') ||
        rawText.trim().slice(0, 180);

      if (isNvidiaNim && (resp.status === 401 || resp.status === 403)) {
        sendJson(res, resp.status, {
          error: `NVIDIA NIM từ chối xác thực API Key (HTTP ${resp.status}: ${detailMsg}). Vui lòng kiểm tra lại API Key trong Cài đặt AI.`,
        });
        return;
      }

      if (isNvidiaNim && (resp.status === 404 || resp.status === 410)) {
        sendJson(res, resp.status, {
          error: `NVIDIA NIM báo Model "${resolvedModel}" không tồn tại hoặc đã ngừng hỗ trợ (HTTP ${resp.status}: ${detailMsg}). Hãy chọn nvidia/nemotron-3-ultra-550b-a55b.`,
        });
        return;
      }

      sendJson(res, resp.status, {
        error:
          detailMsg ||
          `API Chatbot (${provider}) trả về lỗi HTTP ${resp.status}.`,
      });
      return;
    }

    const choices = Array.isArray(data.choices) ? data.choices : [];
    const firstChoice = choices[0] as
      | {
          message?: {
            content?: string | Array<{ text?: string }>;
            reasoning_content?: string;
          };
          text?: string;
          finish_reason?: string;
        }
      | undefined;

    const rawContent = firstChoice?.message?.content;
    let text = (
      typeof rawContent === 'string'
        ? rawContent
        : Array.isArray(rawContent)
        ? rawContent.map((p) => p?.text || '').join('')
        : firstChoice?.text || ''
    ).trim();

    text = text.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();

    if (!text) {
      sendJson(res, 502, {
        error: `Model "${resolvedModel}" trả về nội dung rỗng (finish_reason: ${
          firstChoice?.finish_reason || 'không rõ'
        }).`,
      });
      return;
    }

    sendJson(res, 200, {
      text,
      model: resolvedModel,
      provider,
      citations: Array.isArray(data.citations) ? data.citations : undefined,
      search_results: Array.isArray(data.search_results)
        ? data.search_results
        : undefined,
    });
  } catch (err) {
    const errObj = err as { status?: number; name?: string; message?: string };
    if (errObj?.status === 400) {
      sendJson(res, 400, { error: errObj.message || 'Yêu cầu AI không hợp lệ.' });
      return;
    }
    const isTimeout =
      errObj?.name === 'AbortError' ||
      errObj?.name === 'TimeoutError' ||
      String(errObj?.message || '').toLowerCase().includes('timeout');
    sendJson(res, isTimeout ? 504 : 502, {
      error: isTimeout
        ? `API Chatbot (${provider}) phản hồi quá thời gian cho phép (52 giây).`
        : err instanceof Error
        ? `Lỗi kết nối tới API Chatbot: ${err.message}`
        : 'Không thể kết nối tới máy chủ AI Chatbot.',
    });
  }
}
