import type { IncomingMessage, ServerResponse } from 'http';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';

type AiProviderKeyName =
  | 'perplexity'
  | 'gemini'
  | 'openai'
  | 'anthropic'
  | 'custom_openai';

type StoredAiProviderSecrets = Partial<Record<AiProviderKeyName, string>>;

const ALLOWED_PROVIDERS: AiProviderKeyName[] = [
  'perplexity',
  'gemini',
  'openai',
  'anthropic',
  'custom_openai',
];

const AI_VAULT_COOKIE_NAME = 'assigntrack_ai_vault';
const MAX_JSON_BYTES = 512 * 1024;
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

let memoryVault: StoredAiProviderSecrets = {};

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

function sendJson(res: ServerResponse, statusCode: number, payload: unknown): void {
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(payload));
}

async function readJsonBody(
  req: IncomingMessage & { body?: unknown },
  maxBytes = MAX_JSON_BYTES
): Promise<Record<string, unknown>> {
  if (req.body && typeof req.body === 'object') {
    const serialized = JSON.stringify(req.body);
    if (Buffer.byteLength(serialized, 'utf8') > maxBytes) {
      const err = new Error('Payload too large') as Error & { status?: number };
      err.status = 413;
      throw err;
    }
    return req.body as Record<string, unknown>;
  }
  if (typeof req.body === 'string') {
    if (Buffer.byteLength(req.body, 'utf8') > maxBytes) {
      const err = new Error('Payload too large') as Error & { status?: number };
      err.status = 413;
      throw err;
    }
    const trimmed = req.body.trim();
    return trimmed ? (JSON.parse(trimmed) as Record<string, unknown>) : {};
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
  return JSON.parse(raw) as Record<string, unknown>;
}

function encryptVaultSeal(secrets: StoredAiProviderSecrets): string {
  const cipherKey = getVaultCipherKey();
  if (!cipherKey) return '';
  try {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', cipherKey, iv);
    const encrypted = Buffer.concat([
      cipher.update(JSON.stringify(secrets), 'utf8'),
      cipher.final(),
    ]);
    const tag = cipher.getAuthTag();
    return `${iv.toString('hex')}.${tag.toString('hex')}.${encrypted.toString('hex')}`;
  } catch {
    return '';
  }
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

async function readR2Vault(): Promise<StoredAiProviderSecrets> {
  const r2 = createR2VaultClient();
  if (!r2) return {};
  try {
    const resp = await r2.client.send(
      new GetObjectCommand({
        Bucket: r2.bucket,
        Key: '.secrets/ai-provider-keys.json',
      })
    );
    const bytes = await resp.Body?.transformToByteArray();
    if (!bytes) return {};
    const parsed = JSON.parse(Buffer.from(bytes).toString('utf8')) as Record<
      string,
      unknown
    >;
    if (typeof parsed?.encryptedSeal === 'string') {
      return decryptVaultSeal(parsed.encryptedSeal);
    }
    if (parsed && typeof parsed === 'object') {
      return parsed as StoredAiProviderSecrets;
    }
  } catch {
    // ignore missing R2 vault
  }
  return {};
}

async function loadCurrentVault(
  req: IncomingMessage
): Promise<StoredAiProviderSecrets> {
  const fromHeaders = readVaultFromReq(req);
  let fromDisk: StoredAiProviderSecrets = {};
  if (getVaultCipherKey()) {
    try {
      const raw = await fs.promises.readFile(AI_KEYS_FILE, 'utf8');
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      if (typeof parsed?.encryptedSeal === 'string') {
        fromDisk = decryptVaultSeal(parsed.encryptedSeal);
      } else if (parsed && typeof parsed === 'object') {
        fromDisk = parsed as StoredAiProviderSecrets;
      }
    } catch {
      // ignore missing /tmp file
    }
  }
  const fromR2 = await readR2Vault();
  const combined: StoredAiProviderSecrets = {
    ...fromR2,
    ...fromDisk,
    ...memoryVault,
    ...fromHeaders,
  };
  memoryVault = combined;
  return combined;
}

async function persistVault(
  next: StoredAiProviderSecrets,
  res: ServerResponse
): Promise<void> {
  memoryVault = { ...next };
  const seal = encryptVaultSeal(next);
  if (seal) {
    const isSecure = Boolean(
      process.env.VERCEL || process.env.NODE_ENV === 'production'
    );
    res.setHeader(
      'Set-Cookie',
      `${AI_VAULT_COOKIE_NAME}=${encodeURIComponent(
        seal
      )}; Path=/api; HttpOnly; SameSite=Lax; Max-Age=31536000${
        isSecure ? '; Secure' : ''
      }`
    );
  }

  const storedBody = seal
    ? JSON.stringify({ encryptedSeal: seal }, null, 2)
    : JSON.stringify(next, null, 2);

  if (seal) {
    try {
      if (!fs.existsSync(UPLOADS_DIR)) {
        fs.mkdirSync(UPLOADS_DIR, { recursive: true });
      }
      const tmpPath = `${AI_KEYS_FILE}.${crypto.randomBytes(4).toString('hex')}.tmp`;
      await fs.promises.writeFile(tmpPath, storedBody, {
        encoding: 'utf8',
        mode: 0o600,
      });
      await fs.promises.rename(tmpPath, AI_KEYS_FILE);
    } catch {
      // ignore disk errors on read-only containers
    }
  }

  const r2 = createR2VaultClient();
  if (r2) {
    try {
      await r2.client.send(
        new PutObjectCommand({
          Bucket: r2.bucket,
          Key: '.secrets/ai-provider-keys.json',
          Body: Buffer.from(storedBody, 'utf8'),
          ContentType: 'application/json',
        })
      );
    } catch {
      // ignore R2 errors
    }
  }
}

function getEnvKey(provider: AiProviderKeyName): string {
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

function buildConfiguredMap(
  vault: StoredAiProviderSecrets
): Record<AiProviderKeyName, boolean> {
  const configured = {} as Record<AiProviderKeyName, boolean>;
  for (const p of ALLOWED_PROVIDERS) {
    configured[p] = Boolean((vault[p] || '').trim() || getEnvKey(p));
  }
  return configured;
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

  const auth = await verifyTeamBearerToken(req.headers.authorization);
  if (!auth.authorized || !auth.isAdmin) {
    sendJson(res, auth.authenticated ? 403 : 401, {
      ok: false,
      error: 'Chỉ Admin hoặc Chủ hệ thống đã xác minh email mới có quyền quản lý kho khóa AI.',
    });
    return;
  }

  try {
    const current = await loadCurrentVault(req);

    if (req.method === 'GET') {
      sendJson(res, 200, {
        ok: true,
        configured: buildConfiguredMap(current),
      });
      return;
    }

    if (req.method !== 'POST') {
      sendJson(res, 405, { error: 'Method Not Allowed.' });
      return;
    }

    let body: Record<string, unknown>;
    try {
      body = await readJsonBody(req, MAX_JSON_BYTES);
    } catch (parseErr) {
      const status =
        (parseErr as { status?: number })?.status === 413 ? 413 : 400;
      sendJson(res, status, {
        ok: false,
        error:
          status === 413
            ? 'Dữ liệu gửi lên vượt quá giới hạn 512 KB.'
            : 'Dữ liệu JSON không hợp lệ.',
      });
      return;
    }

    const next: StoredAiProviderSecrets = { ...current };

    if (
      typeof body.provider === 'string' &&
      ALLOWED_PROVIDERS.includes(body.provider as AiProviderKeyName)
    ) {
      const p = body.provider as AiProviderKeyName;
      const val = typeof body.apiKey === 'string' ? body.apiKey.trim() : '';
      if (body.clear === true) {
        delete next[p];
      } else if (val) {
        next[p] = val;
      }
    }

    if (body.keys && typeof body.keys === 'object') {
      for (const p of ALLOWED_PROVIDERS) {
        const val = (body.keys as Record<string, unknown>)[p];
        if (typeof val === 'string' && val.trim()) {
          next[p] = val.trim();
        }
      }
    }

    await persistVault(next, res);
    sendJson(res, 200, {
      ok: true,
      configured: buildConfiguredMap(next),
    });
  } catch (err) {
    sendJson(res, 500, {
      ok: false,
      error:
        err instanceof Error
          ? `Lỗi lưu API Key vào Server Vault: ${err.message}`
          : 'Không thể lưu API Key vào kho bảo mật Server.',
    });
  }
}
