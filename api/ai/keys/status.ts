import type { IncomingMessage, ServerResponse } from 'http';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { GetObjectCommand, S3Client } from '@aws-sdk/client-s3';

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
          // ignore malformed cookie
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

export default async function handler(
  req: IncomingMessage,
  res: ServerResponse
): Promise<void> {
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.end();
    return;
  }

  const auth = await verifyTeamBearerToken(req.headers.authorization);
  if (!auth.authorized) {
    sendJson(res, auth.authenticated ? 403 : 401, {
      ok: false,
      error:
        'Yêu cầu tài khoản đã xác minh email với quyền Admin hoặc Nhân sự đang hoạt động.',
    });
    return;
  }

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
      // ignore
    }
  }

  const fromR2 = await readR2Vault();
  const vault: StoredAiProviderSecrets = {
    ...fromR2,
    ...fromDisk,
    ...readVaultFromReq(req),
  };

  const configured = {} as Record<AiProviderKeyName, boolean>;
  for (const p of ALLOWED_PROVIDERS) {
    configured[p] = Boolean((vault[p] || '').trim() || getEnvKey(p));
  }

  sendJson(res, 200, { ok: true, configured });
}
