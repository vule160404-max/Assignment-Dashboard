import type { IncomingMessage, ServerResponse } from 'http';
import { readFirestoreDocument, type FirestoreDocumentReader } from './firestoreDocumentTransport.js';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';

export type AiProviderKeyName =
  | 'perplexity'
  | 'gemini'
  | 'openai'
  | 'anthropic'
  | 'custom_openai';

export const ALLOWED_AI_PROVIDERS: AiProviderKeyName[] = [
  'perplexity',
  'gemini',
  'openai',
  'anthropic',
  'custom_openai',
];

export type StoredAiProviderSecrets = Partial<Record<AiProviderKeyName, string>>;

export interface StoredNotificationPrefs {
  telegramNotifyRevision: boolean;
  telegramNotifyMessage: boolean;
  telegramNotifyDeadline: boolean;
  updatedAt: string;
}

export const DEFAULT_NOTIFICATION_PREFS: StoredNotificationPrefs = {
  telegramNotifyRevision: true,
  telegramNotifyMessage: true,
  telegramNotifyDeadline: true,
  updatedAt: '',
};

export const AI_VAULT_COOKIE_NAME = 'assigntrack_ai_vault';
const AI_VAULT_R2_KEY = '.secrets/ai-provider-keys.json';
const NOTIF_PREFS_R2_KEY = 'meta/_notification-prefs.json';
const GOOGLE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';
export const REMOVED_LEGACY_EMAIL = 'cycloneielts@gmail.com';

export function cleanEnvValue(raw?: string): string {
  const trimmed = (raw || '').trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

export function getAdminOwnerEmail(): string {
  return (
    cleanEnvValue(process.env.ADMIN_OWNER_EMAIL) || 'vule160404@gmail.com'
  ).toLowerCase();
}

// --- Firebase Configuration ---
interface CachedFirebaseFileConfig {
  projectId?: string;
  firestoreDatabaseId?: string;
}

let cachedFileFirebaseConfig: CachedFirebaseFileConfig | null | undefined;

function readFirebaseFileConfig(): CachedFirebaseFileConfig {
  if (cachedFileFirebaseConfig !== undefined) {
    return cachedFileFirebaseConfig || {};
  }
  const candidatePaths = [
    path.resolve(process.cwd(), 'firebase-applet-config.json'),
  ];
  for (const cfgPath of candidatePaths) {
    try {
      const raw = fs.readFileSync(cfgPath, 'utf8');
      const parsed = JSON.parse(raw) as CachedFirebaseFileConfig;
      if (parsed && typeof parsed === 'object') {
        cachedFileFirebaseConfig = parsed;
        return parsed;
      }
    } catch {
      // try next
    }
  }
  cachedFileFirebaseConfig = null;
  return {};
}

export function getFirebaseConfig(): { projectId: string; databaseId: string } {
  const fileCfg = readFirebaseFileConfig();
  const projectId =
    cleanEnvValue(process.env.FIREBASE_PROJECT_ID) ||
    cleanEnvValue(process.env.VITE_FIREBASE_PROJECT_ID) ||
    cleanEnvValue(fileCfg.projectId) ||
    'gen-lang-client-0888688386';
  const databaseId =
    cleanEnvValue(process.env.FIREBASE_DATABASE_ID) ||
    cleanEnvValue(process.env.VITE_FIREBASE_DATABASE_ID) ||
    cleanEnvValue(fileCfg.firestoreDatabaseId) ||
    'ai-studio-39ecaf2f-943a-4559-8128-4524e07fb377';
  return { projectId, databaseId };
}

// --- Cloudflare R2 Configuration & Client ---
export interface R2Config {
  endpoint: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
}

export function resolveR2Config(): R2Config | null {
  const accountId = cleanEnvValue(process.env.R2_ACCOUNT_ID);
  const bucket = cleanEnvValue(
    process.env.R2_BUCKET_NAME || process.env.R2_BUCKET
  );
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
      // Ignore malformed R2_ENDPOINT and fall back to R2_ACCOUNT_ID
    }
  }

  if (!endpoint && accountId) {
    endpoint = `https://${accountId}.r2.cloudflarestorage.com`;
  } else if (!endpoint && explicitEndpoint) {
    endpoint = explicitEndpoint.replace(/\/+$/, '');
  }

  if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) {
    return null;
  }

  return { endpoint, bucket, accessKeyId, secretAccessKey };
}

let cachedR2Key = '';
let cachedR2Client: S3Client | null = null;

export function getSharedR2Client(): {
  client: S3Client;
  config: R2Config;
} | null {
  const config = resolveR2Config();
  if (!config) return null;
  const cacheKey = `${config.endpoint}|${config.bucket}|${config.accessKeyId}|${config.secretAccessKey}`;
  if (!cachedR2Client || cachedR2Key !== cacheKey) {
    cachedR2Client = new S3Client({
      region: 'auto',
      endpoint: config.endpoint,
      forcePathStyle: true,
      requestChecksumCalculation: 'WHEN_REQUIRED',
      responseChecksumValidation: 'WHEN_REQUIRED',
      credentials: {
        accessKeyId: config.accessKeyId,
        secretAccessKey: config.secretAccessKey,
      },
    });
    cachedR2Key = cacheKey;
  }
  return { client: cachedR2Client, config };
}

export async function streamToBuffer(body: unknown): Promise<Buffer> {
  if (!body) return Buffer.alloc(0);
  if (Buffer.isBuffer(body)) return body;
  if (body instanceof Uint8Array) return Buffer.from(body);
  if (
    typeof body === 'object' &&
    body !== null &&
    'transformToByteArray' in body &&
    typeof (body as { transformToByteArray: unknown }).transformToByteArray ===
      'function'
  ) {
    const bytes = await (
      body as { transformToByteArray: () => Promise<Uint8Array> }
    ).transformToByteArray();
    return Buffer.from(bytes);
  }
  const chunks: Buffer[] = [];
  for await (const chunk of body as AsyncIterable<Uint8Array | string>) {
    chunks.push(
      typeof chunk === 'string' ? Buffer.from(chunk) : Buffer.from(chunk)
    );
  }
  return Buffer.concat(chunks);
}

// --- HTTP Helpers ---
export function sendJson(
  res: ServerResponse,
  statusCode: number,
  payload: unknown
): void {
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(payload));
}

const MAX_JSON_BODY_BYTES = 16 * 1024 * 1024;

export async function readJsonBody(
  req: IncomingMessage & { body?: unknown }
): Promise<Record<string, unknown>> {
  if (req.method === 'GET' || req.method === 'HEAD') return {};
  if (req.body && typeof req.body === 'object') {
    return req.body as Record<string, unknown>;
  }
  if (typeof req.body === 'string' && req.body.trim()) {
    if (Buffer.byteLength(req.body, 'utf8') > MAX_JSON_BODY_BYTES) {
      throw new Error('Request body exceeds 16MB limit');
    }
    return JSON.parse(req.body) as Record<string, unknown>;
  }
  const chunks: Buffer[] = [];
  let totalBytes = 0;
  for await (const chunk of req) {
    const buf = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
    totalBytes += buf.length;
    if (totalBytes > MAX_JSON_BODY_BYTES) {
      throw new Error('Request body exceeds 16MB limit');
    }
    chunks.push(buf);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  return JSON.parse(raw) as Record<string, unknown>;
}

const TRUSTED_AI_BASE_HOSTS = new Set([
  'api.perplexity.ai',
  'api.openai.com',
  'api.anthropic.com',
  'generativelanguage.googleapis.com',
  'integrate.api.nvidia.com',
  'openrouter.ai',
  'api.groq.com',
  'api.deepseek.com',
  'api.mistral.ai',
  'api.together.xyz',
  'api.fireworks.ai',
  'api.x.ai',
]);

function isPrivateOrBlockedHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === 'metadata.google.internal' ||
    host === '::1' ||
    host === '0:0:0:0:0:0:0:1' ||
    host.startsWith('fc') ||
    host.startsWith('fd') ||
    host.startsWith('fe80:')
  ) {
    return true;
  }
  const ipv4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4) {
    const [a, b] = [Number(ipv4[1]), Number(ipv4[2])];
    if (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127)
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Validates custom AI baseUrl against SSRF and Server Vault key exfiltration.
 * Server Vault / env keys are NEVER sent to untrusted caller-provided hosts.
 */
export function validateSafeAiBaseUrl(
  rawBaseUrl: string,
  provider: string,
  hasCallerSuppliedKey: boolean
): { ok: true; baseUrl: string } | { ok: false; error: string } {
  const trimmed = String(rawBaseUrl || '').trim();
  if (!trimmed) return { ok: true, baseUrl: '' };

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: 'Địa chỉ Base URL AI không hợp lệ.' };
  }

  if (parsed.protocol !== 'https:') {
    return { ok: false, error: 'Base URL AI bắt buộc dùng giao thức HTTPS.' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: 'Base URL AI không được chứa thông tin xác thực trong URL.' };
  }
  if (isPrivateOrBlockedHost(parsed.hostname)) {
    return { ok: false, error: 'Base URL AI không được trỏ tới địa chỉ mạng nội bộ.' };
  }

  const host = parsed.hostname.toLowerCase();
  const isTrustedHost = TRUSTED_AI_BASE_HOSTS.has(host);

  // Never allow caller to redirect a server-stored vault/env key for standard providers to an arbitrary host
  if (!isTrustedHost && !hasCallerSuppliedKey && provider !== 'custom_openai') {
    return {
      ok: false,
      error: `Không cho phép gửi API Key máy chủ tới host lạ (${host}). Hãy nhập API Key riêng hoặc dùng Base URL chính thức.`,
    };
  }

  return { ok: true, baseUrl: trimmed };
}

// --- Cryptographic Firebase ID Token & Team RBAC Verification ---
export interface FirebaseJwtHeader {
  alg?: string;
  kid?: string;
}

export interface FirebaseJwtPayload {
  aud?: string;
  iss?: string;
  sub?: string;
  exp?: number;
  iat?: number;
  email?: string;
  email_verified?: boolean;
  [key: string]: unknown;
}

export type VerifyFirebaseIdTokenResult =
  | {
      ok: true;
      uid: string;
      email: string;
      emailVerified: boolean;
      payload: FirebaseJwtPayload;
    }
  | {
      ok: false;
      error: string;
    };

export type VerifyTeamBearerResult =
  | {
      ok: true;
      uid: string;
      email: string;
      role: 'owner' | 'admin' | 'staff';
      isAdmin: boolean;
    }
  | {
      ok: false;
      status: 401 | 403;
      error: string;
      isRemovedLegacy?: boolean;
    };

interface FirestoreUserDocRest {
  fields?: {
    role?: { stringValue?: string };
    status?: { stringValue?: string };
  };
}

let cachedCerts: {
  certs: Record<string, string>;
  fetchedAt: number;
  expiresAt: number;
} = {
  certs: {},
  fetchedAt: 0,
  expiresAt: 0,
};

async function getGoogleSecureTokenCerts(
  forceRefresh = false
): Promise<Record<string, string>> {
  const now = Date.now();
  if (
    !forceRefresh &&
    now < cachedCerts.expiresAt &&
    Object.keys(cachedCerts.certs).length > 0
  ) {
    return cachedCerts.certs;
  }
  const resp = await fetch(GOOGLE_CERTS_URL, {
    signal: AbortSignal.timeout(5000),
  });
  if (!resp.ok) {
    throw new Error(`Failed to fetch Google certificates (HTTP ${resp.status})`);
  }
  const certs = (await resp.json()) as Record<string, string>;
  const cacheControl = resp.headers.get('cache-control') || '';
  const maxAgeMatch = /max-age=(\d+)/i.exec(cacheControl);
  const ttlMs = maxAgeMatch ? Number(maxAgeMatch[1]) * 1000 : 3600 * 1000;
  cachedCerts = {
    certs,
    fetchedAt: now,
    expiresAt: now + Math.max(60_000, ttlMs),
  };
  return certs;
}

function decodeBase64UrlJson<T>(segment: string): T | null {
  if (!segment || !/^[A-Za-z0-9_-]+$/.test(segment)) return null;
  try {
    const padded = segment.replace(/-/g, '+').replace(/_/g, '/');
    const json = Buffer.from(padded, 'base64').toString('utf8');
    const parsed = JSON.parse(json) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return null;
    }
    return parsed as T;
  } catch {
    return null;
  }
}

export async function verifyFirebaseIdToken(
  idToken: string
): Promise<VerifyFirebaseIdTokenResult> {
  if (!idToken || typeof idToken !== 'string') {
    return { ok: false, error: 'Thiếu Firebase ID token.' };
  }

  const trimmedToken = idToken.trim();
  const parts = trimmedToken.split('.');
  if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2]) {
    return { ok: false, error: 'Định dạng Firebase ID token không hợp lệ.' };
  }

  const [headerB64, payloadB64, sigB64] = parts;
  if (!/^[A-Za-z0-9_-]+$/.test(sigB64)) {
    return { ok: false, error: 'Chữ ký Firebase ID token không hợp lệ.' };
  }

  const header = decodeBase64UrlJson<FirebaseJwtHeader>(headerB64);
  const payload = decodeBase64UrlJson<FirebaseJwtPayload>(payloadB64);

  if (!header || header.alg !== 'RS256') {
    return { ok: false, error: 'Thuật toán chữ ký token phải là RS256.' };
  }
  if (typeof header.kid !== 'string' || !header.kid.trim()) {
    return { ok: false, error: 'Thiếu key id (kid) trong header token.' };
  }
  if (!payload) {
    return { ok: false, error: 'Payload token không hợp lệ.' };
  }

  const { projectId: firebaseProjectId } = getFirebaseConfig();
  if (!firebaseProjectId) {
    return { ok: false, error: 'Chưa cấu hình Firebase Project ID.' };
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const expectedIssuer = `https://securetoken.google.com/${firebaseProjectId}`;

  if (payload.aud !== firebaseProjectId) {
    return { ok: false, error: 'Audience (aud) của token không khớp dự án.' };
  }
  if (payload.iss !== expectedIssuer) {
    return { ok: false, error: 'Issuer (iss) của token không hợp lệ.' };
  }
  if (
    typeof payload.sub !== 'string' ||
    !payload.sub.trim() ||
    payload.sub.length > 128
  ) {
    return { ok: false, error: 'Thiếu uid (sub) hợp lệ trong token.' };
  }
  if (
    typeof payload.exp !== 'number' ||
    !Number.isFinite(payload.exp) ||
    payload.exp <= nowSec
  ) {
    return { ok: false, error: 'Phiên đăng nhập (token) đã hết hạn.' };
  }
  if (
    typeof payload.iat !== 'number' ||
    !Number.isFinite(payload.iat) ||
    payload.iat > nowSec + 60
  ) {
    return { ok: false, error: 'Thời gian phát hành token (iat) không hợp lệ.' };
  }

  try {
    let certs = await getGoogleSecureTokenCerts(false);
    let pem = certs[header.kid];
    if (!pem && Date.now() - cachedCerts.fetchedAt > 60_000) {
      certs = await getGoogleSecureTokenCerts(true);
      pem = certs[header.kid];
    }
    if (!pem) {
      return { ok: false, error: 'Không tìm thấy chứng chỉ xác thực (kid) phù hợp.' };
    }

    const verifier = crypto.createVerify('RSA-SHA256');
    verifier.update(`${headerB64}.${payloadB64}`);
    verifier.end();
    const sigBuf = Buffer.from(
      sigB64.replace(/-/g, '+').replace(/_/g, '/'),
      'base64'
    );
    if (sigBuf.length === 0 || !verifier.verify(pem, sigBuf)) {
      return { ok: false, error: 'Chữ ký RS256 của Firebase ID token không hợp lệ.' };
    }
  } catch {
    return { ok: false, error: 'Không thể xác thực chữ ký Firebase ID token.' };
  }

  return {
    ok: true,
    uid: payload.sub.trim(),
    email: typeof payload.email === 'string' ? payload.email.trim().toLowerCase() : '',
    emailVerified: payload.email_verified === true,
    payload,
  };
}

export async function verifyTeamBearerToken(
  authHeader: string | undefined
): Promise<VerifyTeamBearerResult> {
  if (
    !authHeader ||
    typeof authHeader !== 'string' ||
    !authHeader.startsWith('Bearer ')
  ) {
    return {
      ok: false,
      status: 401,
      error: 'Thiếu Bearer token xác thực phiên đăng nhập.',
    };
  }

  const token = authHeader.slice(7).trim();
  if (!token) {
    return {
      ok: false,
      status: 401,
      error: 'Bearer token trống hoặc không hợp lệ.',
    };
  }

  const tokenCheck = await verifyFirebaseIdToken(token);
  if (!tokenCheck.ok) {
    return { ok: false, status: 401, error: tokenCheck.error };
  }

  const { uid, email, emailVerified } = tokenCheck;
  if (!email || !emailVerified) {
    return {
      ok: false,
      status: 403,
      error: 'Tài khoản cần xác minh email để truy cập chức năng nội bộ.',
    };
  }

  if (email === REMOVED_LEGACY_EMAIL) {
    return {
      ok: false,
      status: 403,
      error: 'Tài khoản quản trị cũ đã bị thu hồi quyền truy cập.',
      isRemovedLegacy: true,
    };
  }

  if (email === getAdminOwnerEmail()) {
    return {
      ok: true,
      uid,
      email,
      role: 'owner',
      isAdmin: true,
    };
  }

  const { projectId, databaseId } = getFirebaseConfig();
  try {
    const docUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
      projectId
    )}/databases/${encodeURIComponent(
      databaseId
    )}/documents/users/${encodeURIComponent(uid)}`;
    const userResp = await fetch(docUrl, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(5000),
    });
    if (!userResp.ok) {
      return {
        ok: false,
        status: 403,
        error: 'Tài khoản không có quyền Admin hoặc Nhân sự đang hoạt động.',
      };
    }
    const userDoc = (await userResp.json()) as FirestoreUserDocRest;
    const role = userDoc.fields?.role?.stringValue;
    const status = userDoc.fields?.status?.stringValue;

    if (
      status !== 'active' ||
      (role !== 'owner' && role !== 'admin' && role !== 'staff')
    ) {
      return {
        ok: false,
        status: 403,
        error: 'Tài khoản không thuộc nhóm Admin hoặc Nhân sự đang hoạt động.',
      };
    }

    return {
      ok: true,
      uid,
      email,
      role,
      isAdmin: role === 'owner' || role === 'admin',
    };
  } catch {
    return {
      ok: false,
      status: 403,
      error: 'Không thể xác minh quyền tài khoản với Firestore.',
    };
  }
}

// --- Sliding-Window In-Memory IP Rate Limiter ---
export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

const rateLimitStore = new Map<string, { timestamps: number[]; windowMs: number }>();
let rateLimitChecksSinceCleanup = 0;

export function getClientIp(
  req:
    | IncomingMessage
    | {
        headers?: Record<string, string | string[] | undefined>;
        socket?: { remoteAddress?: string };
      }
): string {
  const vercelIp = req.headers?.['x-vercel-forwarded-for'];
  if (typeof vercelIp === 'string' && vercelIp.trim()) {
    return vercelIp.split(',')[0].trim() || 'unknown';
  }
  const realIp = req.headers?.['x-real-ip'];
  if (typeof realIp === 'string' && realIp.trim()) {
    return realIp.trim();
  }
  const xff = req.headers?.['x-forwarded-for'];
  if (typeof xff === 'string' && xff.trim()) {
    return xff.split(',')[0].trim() || 'unknown';
  }
  if (Array.isArray(xff) && xff[0]) {
    return xff[0].split(',')[0].trim() || 'unknown';
  }
  return req.socket?.remoteAddress || 'unknown';
}

export function checkIpRateLimit(
  bucket: string,
  ip: string,
  maxRequests: number,
  windowMs: number
): RateLimitResult {
  const now = Date.now();
  rateLimitChecksSinceCleanup += 1;

  if (rateLimitChecksSinceCleanup >= 100 || rateLimitStore.size > 2000) {
    rateLimitChecksSinceCleanup = 0;
    for (const [key, entry] of rateLimitStore.entries()) {
      const cutoff = now - entry.windowMs;
      const fresh = entry.timestamps.filter((t) => t > cutoff);
      if (fresh.length === 0) {
        rateLimitStore.delete(key);
      } else if (fresh.length !== entry.timestamps.length) {
        entry.timestamps = fresh;
      }
    }
  }

  const key = `${bucket}:${ip || 'unknown'}`;
  const cutoff = now - windowMs;
  const existing = rateLimitStore.get(key);
  const recent = existing
    ? existing.timestamps.filter((t) => t > cutoff)
    : [];

  if (recent.length >= maxRequests) {
    const oldest = recent[0] ?? now;
    const retryAfterSeconds = Math.max(
      1,
      Math.ceil((oldest + windowMs - now) / 1000)
    );
    rateLimitStore.set(key, { timestamps: recent, windowMs });
    return {
      allowed: false,
      remaining: 0,
      retryAfterSeconds,
    };
  }

  recent.push(now);
  rateLimitStore.set(key, { timestamps: recent, windowMs });
  return {
    allowed: true,
    remaining: Math.max(0, maxRequests - recent.length),
    retryAfterSeconds: 0,
  };
}

// --- Unified Encrypted AI Provider Key Vault (R2 + Local/Tmp + HttpOnly Cookie) ---
const cipherKeyCache = new Map<string, Buffer>();

function deriveVaultCipherKey(secret: string): Buffer {
  const hit = cipherKeyCache.get(secret);
  if (hit) return hit;
  const derived = crypto.scryptSync(secret, 'assigntrack-vault-salt-2026', 32);
  cipherKeyCache.set(secret, derived);
  return derived;
}

function getVaultSecretString(): string {
  const explicit = cleanEnvValue(process.env.VAULT_SECRET);
  if (explicit) return explicit;
  const paySecret = cleanEnvValue(process.env.PAY_PERSONAL_WEBHOOK_SECRET);
  if (paySecret) return paySecret;
  const r2Secret = cleanEnvValue(process.env.R2_SECRET_ACCESS_KEY);
  if (r2Secret) return `r2:${r2Secret}`;
  if (process.env.VERCEL === '1' || process.env.NODE_ENV === 'production') {
    throw new Error(
      'Missing VAULT_SECRET / PAY_PERSONAL_WEBHOOK_SECRET / R2_SECRET_ACCESS_KEY in production environment.'
    );
  }
  return 'assigntrack-local-dev-vault-key';
}

function getVaultCipherKey(): Buffer {
  return deriveVaultCipherKey(getVaultSecretString());
}

function sanitizeSecretsMap(raw: unknown): StoredAiProviderSecrets {
  if (!raw || typeof raw !== 'object') return {};
  const out: StoredAiProviderSecrets = {};
  const obj = raw as Record<string, unknown>;
  for (const p of ALLOWED_AI_PROVIDERS) {
    const val = obj[p];
    if (typeof val === 'string' && val.trim()) {
      out[p] = val.trim();
    }
  }
  return out;
}

export function encryptVaultSeal(secrets: StoredAiProviderSecrets): string {
  const clean = sanitizeSecretsMap(secrets);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getVaultCipherKey(), iv);
  const encrypted = Buffer.concat([
    cipher.update(JSON.stringify(clean), 'utf8'),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('hex')}.${tag.toString('hex')}.${encrypted.toString('hex')}`;
}

function tryDecryptWithKey(seal: string, key: Buffer): StoredAiProviderSecrets | null {
  const parts = seal.trim().split('.');
  if (parts.length !== 3) return null;
  try {
    const iv = Buffer.from(parts[0], 'hex');
    const tag = Buffer.from(parts[1], 'hex');
    const encrypted = Buffer.from(parts[2], 'hex');
    if (iv.length !== 12 || tag.length !== 16) return null;
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([
      decipher.update(encrypted),
      decipher.final(),
    ]).toString('utf8');
    const parsed = JSON.parse(decrypted) as unknown;
    return sanitizeSecretsMap(parsed);
  } catch {
    return null;
  }
}

export function decryptVaultSeal(seal?: string | null): StoredAiProviderSecrets {
  if (!seal || typeof seal !== 'string') return {};
  const primary = tryDecryptWithKey(seal, getVaultCipherKey());
  if (primary !== null) return primary;
  return {};
}

function parseEncryptedOrLegacyVaultText(rawText: string): StoredAiProviderSecrets | null {
  const trimmed = rawText.trim();
  if (!trimmed) return null;

  const directSeal = tryDecryptWithKey(trimmed, getVaultCipherKey());
  if (directSeal !== null) return directSeal;

  try {
    const parsed = JSON.parse(trimmed) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object') return null;
    if (typeof parsed.seal === 'string' && parsed.seal.trim()) {
      const fromEnvelope = tryDecryptWithKey(parsed.seal, getVaultCipherKey());
      if (fromEnvelope !== null) return fromEnvelope;
    }
    return sanitizeSecretsMap(parsed);
  } catch {
    return null;
  }
}

function extractCookieHeaderString(
  cookieHeaderOrReq?: string | IncomingMessage
): string {
  if (!cookieHeaderOrReq) return '';
  if (typeof cookieHeaderOrReq === 'string') return cookieHeaderOrReq;
  return typeof cookieHeaderOrReq.headers?.cookie === 'string'
    ? cookieHeaderOrReq.headers.cookie
    : '';
}

function readVaultFromCookieString(cookieHeader: string): StoredAiProviderSecrets {
  if (!cookieHeader) return {};
  let merged: StoredAiProviderSecrets = {};
  for (const pair of cookieHeader.split(';')) {
    const idx = pair.indexOf('=');
    if (idx === -1) continue;
    const k = pair.slice(0, idx).trim();
    const v = pair.slice(idx + 1).trim();
    if (k === AI_VAULT_COOKIE_NAME && v) {
      try {
        merged = { ...merged, ...decryptVaultSeal(decodeURIComponent(v)) };
      } catch {
        // ignore malformed URI component
      }
    }
  }
  return merged;
}

function getLocalAiKeysPaths(): string[] {
  if (process.env.VERCEL) {
    return ['/tmp/.assigntrack-ai-keys.json'];
  }
  return [
    path.resolve(process.cwd(), 'data', '.ai-keys.enc'),
    '/tmp/.assigntrack-ai-keys.json',
    path.resolve(process.cwd(), 'uploads', '.ai-provider-keys.json'),
  ];
}

let memoryAiSecretsVault: StoredAiProviderSecrets = {};

export function buildVaultCookieHeader(secrets: StoredAiProviderSecrets): string {
  const seal = encryptVaultSeal(secrets);
  const isSecure = Boolean(
    process.env.VERCEL || process.env.NODE_ENV === 'production'
  );
  return `${AI_VAULT_COOKIE_NAME}=${encodeURIComponent(
    seal
  )}; Path=/api; HttpOnly; SameSite=Lax; Max-Age=31536000${
    isSecure ? '; Secure' : ''
  }`;
}

export async function loadAiProviderKeysUnified(
  cookieHeaderOrReq?: string | IncomingMessage
): Promise<StoredAiProviderSecrets> {
  const cookieHeader = extractCookieHeaderString(cookieHeaderOrReq);
  const fromCookie = readVaultFromCookieString(cookieHeader);

  let fromDisk: StoredAiProviderSecrets = {};
  for (const candidatePath of getLocalAiKeysPaths()) {
    try {
      const raw = await fs.promises.readFile(candidatePath, 'utf8');
      const parsed = parseEncryptedOrLegacyVaultText(raw);
      if (parsed) {
        fromDisk = parsed;
        break;
      }
    } catch {
      // try next path
    }
  }

  let fromR2: StoredAiProviderSecrets | null = null;
  const r2 = getSharedR2Client();
  if (r2) {
    try {
      const resp = await r2.client.send(
        new GetObjectCommand({
          Bucket: r2.config.bucket,
          Key: AI_VAULT_R2_KEY,
        })
      );
      const buf = await streamToBuffer(resp.Body);
      fromR2 = parseEncryptedOrLegacyVaultText(buf.toString('utf8'));
    } catch {
      // R2 object not found yet or transient error
    }
  }

  const combined: StoredAiProviderSecrets =
    fromR2 !== null
      ? fromR2
      : { ...fromDisk, ...memoryAiSecretsVault, ...fromCookie };

  memoryAiSecretsVault = combined;
  return combined;
}

export async function saveAiProviderKeysUnified(
  secrets: StoredAiProviderSecrets
): Promise<{
  secrets: StoredAiProviderSecrets;
  cookieHeader: string;
  storedInR2: boolean;
}> {
  const clean = sanitizeSecretsMap(secrets);
  memoryAiSecretsVault = { ...clean };
  const encryptedEnvelope = JSON.stringify({
    v: 1,
    updatedAt: new Date().toISOString(),
    seal: encryptVaultSeal(clean),
  });

  let storedInR2 = false;
  const r2 = getSharedR2Client();
  if (r2) {
    try {
      await r2.client.send(
        new PutObjectCommand({
          Bucket: r2.config.bucket,
          Key: AI_VAULT_R2_KEY,
          Body: Buffer.from(encryptedEnvelope, 'utf8'),
          ContentType: 'application/json',
        })
      );
      storedInR2 = true;
    } catch {
      // fall back cleanly to local/tmp + cookie
    }
  }

  const primaryDiskPath = process.env.VERCEL
    ? '/tmp/.assigntrack-ai-keys.json'
    : path.resolve(process.cwd(), 'data', '.ai-keys.enc');
  const writeCandidates = [primaryDiskPath, '/tmp/.assigntrack-ai-keys.json'];

  for (const targetPath of writeCandidates) {
    try {
      await fs.promises.mkdir(path.dirname(targetPath), { recursive: true });
      const tmpPath = `${targetPath}.${crypto.randomBytes(4).toString('hex')}.tmp`;
      await fs.promises.writeFile(tmpPath, encryptedEnvelope, {
        encoding: 'utf8',
        mode: 0o600,
      });
      await fs.promises.rename(tmpPath, targetPath);
      break;
    } catch {
      // try fallback /tmp path
    }
  }

  return {
    secrets: clean,
    cookieHeader: buildVaultCookieHeader(clean),
    storedInR2,
  };
}

export function getEnvAiProviderKey(provider: string): string {
  switch (provider) {
    case 'perplexity':
      return cleanEnvValue(process.env.PERPLEXITY_API_KEY);
    case 'gemini':
      return cleanEnvValue(process.env.GEMINI_API_KEY);
    case 'openai':
      return cleanEnvValue(process.env.OPENAI_API_KEY);
    case 'anthropic':
      return cleanEnvValue(process.env.ANTHROPIC_API_KEY);
    case 'custom_openai':
      return (
        cleanEnvValue(process.env.CUSTOM_OPENAI_API_KEY) ||
        cleanEnvValue(process.env.NVIDIA_API_KEY)
      );
    default:
      return '';
  }
}

export function buildConfiguredAiProvidersMap(
  vault: StoredAiProviderSecrets
): Record<AiProviderKeyName, boolean> {
  const configured = {} as Record<AiProviderKeyName, boolean>;
  for (const p of ALLOWED_AI_PROVIDERS) {
    configured[p] = Boolean((vault[p] || '').trim() || getEnvAiProviderKey(p));
  }
  return configured;
}

// --- Unified Notification Preferences (R2 + Local/Tmp Fallback) ---
function getLocalNotificationPrefsPaths(): string[] {
  if (process.env.VERCEL) {
    return [
      '/tmp/.assigntrack-notification-prefs.json',
      '/tmp/assigntrack-uploads/.telegram-prefs.json',
    ];
  }
  return [
    path.resolve(process.cwd(), 'data', '.notification-prefs.json'),
    path.resolve(process.cwd(), 'uploads', '.notification-prefs.json'),
    '/tmp/.assigntrack-notification-prefs.json',
  ];
}

export async function loadNotificationPrefsUnified(): Promise<StoredNotificationPrefs> {
  const r2 = getSharedR2Client();
  if (r2) {
    try {
      const resp = await r2.client.send(
        new GetObjectCommand({
          Bucket: r2.config.bucket,
          Key: NOTIF_PREFS_R2_KEY,
        })
      );
      const buf = await streamToBuffer(resp.Body);
      const parsed = JSON.parse(
        buf.toString('utf8')
      ) as Partial<StoredNotificationPrefs>;
      return {
        telegramNotifyRevision: parsed.telegramNotifyRevision !== false,
        telegramNotifyMessage: parsed.telegramNotifyMessage !== false,
        telegramNotifyDeadline: parsed.telegramNotifyDeadline !== false,
        updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : '',
      };
    } catch {
      // fall through to local/default
    }
  }

  for (const candidatePath of getLocalNotificationPrefsPaths()) {
    try {
      const raw = await fs.promises.readFile(candidatePath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<StoredNotificationPrefs>;
      return {
        telegramNotifyRevision: parsed.telegramNotifyRevision !== false,
        telegramNotifyMessage: parsed.telegramNotifyMessage !== false,
        telegramNotifyDeadline: parsed.telegramNotifyDeadline !== false,
        updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : '',
      };
    } catch {
      // try next path
    }
  }

  return { ...DEFAULT_NOTIFICATION_PREFS };
}

export async function saveNotificationPrefsUnified(
  prefs: StoredNotificationPrefs
): Promise<void> {
  const normalized: StoredNotificationPrefs = {
    telegramNotifyRevision: prefs.telegramNotifyRevision !== false,
    telegramNotifyMessage: prefs.telegramNotifyMessage !== false,
    telegramNotifyDeadline: prefs.telegramNotifyDeadline !== false,
    updatedAt: prefs.updatedAt || new Date().toISOString(),
  };

  const r2 = getSharedR2Client();
  if (r2) {
    await r2.client.send(
      new PutObjectCommand({
        Bucket: r2.config.bucket,
        Key: NOTIF_PREFS_R2_KEY,
        Body: JSON.stringify(normalized),
        ContentType: 'application/json',
      })
    );
    return;
  }

  const primaryPath = process.env.VERCEL
    ? '/tmp/.assigntrack-notification-prefs.json'
    : path.resolve(process.cwd(), 'data', '.notification-prefs.json');
  const writeCandidates = [
    primaryPath,
    '/tmp/.assigntrack-notification-prefs.json',
  ];

  let lastErr: unknown;
  for (const targetPath of writeCandidates) {
    try {
      await fs.promises.mkdir(path.dirname(targetPath), { recursive: true });
      const tmpPath = `${targetPath}.${crypto.randomBytes(4).toString('hex')}.tmp`;
      await fs.promises.writeFile(
        tmpPath,
        JSON.stringify(normalized, null, 2),
        'utf8'
      );
      await fs.promises.rename(tmpPath, targetPath);
      return;
    } catch (err) {
      lastErr = err;
    }
  }
  if (lastErr) throw lastErr;
}

// --- Shared Firestore Client-Event Verification ---
export async function verifyFirestoreClientEventRecord(params: {
  orderCode: string;
  eventType: 'revision' | 'message';
  recordId: string;
  actorUid: string;
  idToken: string;
}, readDocument: FirestoreDocumentReader = readFirestoreDocument): Promise<
  | { ok: true; senderName: string; summary: string }
  | { ok: false; status: number; skipped?: boolean; error: string }
> {
  const { projectId, databaseId } = getFirebaseConfig();
  if (!projectId) {
    return { ok: false, status: 503, error: 'Chưa cấu hình Firestore project.' };
  }

  if (!params.actorUid?.trim() || !params.idToken?.trim()) {
    return { ok: false, status: 401, error: 'Thiếu xác thực người gửi.' };
  }
  const subCol = params.eventType === 'revision' ? 'revisions' : 'messages';
  try {
    // This exact get is evaluated under the verified caller's Firestore rules.
    // A denied/missing receipt must never be retried with server credentials.
    const receiptResp = await readDocument({
      projectId, databaseId,
      documentPath: ['portalWriteReceipts', params.orderCode,
        params.eventType === 'revision' ? 'revisionWrites' : 'messageWrites', params.recordId],
      firebaseIdToken: params.idToken,
    });
    if (!receiptResp.ok) {
      return { ok: false, status: 403, error: 'Không thể xác thực người gửi sự kiện.' };
    }
    const receipt = await receiptResp.json() as {
      createTime?: string;
      fields?: { actorUid?: { stringValue?: string }; createdAt?: { timestampValue?: string } };
    };
    if (receipt.fields?.actorUid?.stringValue !== params.actorUid) {
      return { ok: false, status: 403, error: 'Người gửi sự kiện không khớp.' };
    }
    const receiptMs = Date.parse(receipt.createTime ?? receipt.fields?.createdAt?.timestampValue ?? '');
    if (!Number.isFinite(receiptMs) || receiptMs <= 0 || Math.abs(Date.now() - receiptMs) > 10 * 60 * 1000) {
      return { ok: false, status: 400, error: 'Sự kiện đã quá thời hạn thông báo (10 phút).' };
    }
    const recordResp = await readDocument({
      projectId, databaseId,
      documentPath: ['trackingPortals', params.orderCode, subCol, params.recordId],
    });
    if (!recordResp.ok) {
      return {
        ok: false,
        status: 404,
        error: 'Không tìm thấy bản ghi sự kiện hợp lệ.',
      };
    }

    const docJson = (await recordResp.json()) as {
      createTime?: string;
      fields?: {
        orderCode?: { stringValue?: string };
        senderRole?: { stringValue?: string };
        senderName?: { stringValue?: string };
        body?: { stringValue?: string };
        message?: { stringValue?: string };
        createdAt?: { stringValue?: string };
        createdAtMs?: { integerValue?: string; doubleValue?: number };
      };
    };

    const fields = docJson.fields;
    if (
      !fields ||
      (fields.orderCode?.stringValue || '').trim().toUpperCase() !==
        params.orderCode
    ) {
      return { ok: false, status: 400, error: 'Dữ liệu đơn hàng không khớp.' };
    }

    const now = Date.now();
    if (params.eventType === 'message') {
      if (fields.senderRole?.stringValue !== 'client') {
        return { ok: false, status: 200, skipped: true, error: '' };
      }
      const createdMsRaw = Number(
        fields.createdAtMs?.integerValue || fields.createdAtMs?.doubleValue || 0
      );
      const createdMs =
        Number.isFinite(createdMsRaw) && createdMsRaw > 0
          ? createdMsRaw
          : Date.parse(docJson.createTime || '');
      if (
        !Number.isFinite(createdMs) ||
        createdMs <= 0 ||
        Math.abs(now - createdMs) > 10 * 60 * 1000
      ) {
        return {
          ok: false,
          status: 400,
          error: 'Sự kiện đã quá thời hạn thông báo (10 phút).',
        };
      }
      const senderName = (
        fields.senderName?.stringValue || 'Khách hàng'
      ).slice(0, 60);
      const summary = (fields.body?.stringValue || '').trim().slice(0, 600);
      if (!summary) {
        return { ok: false, status: 400, error: 'Nội dung thông báo trống.' };
      }
      return { ok: true, senderName, summary };
    }

    const createdMs = Date.parse(
      fields.createdAt?.stringValue || docJson.createTime || ''
    );
    if (
      !Number.isFinite(createdMs) ||
      createdMs <= 0 ||
      Math.abs(now - createdMs) > 10 * 60 * 1000
    ) {
      return {
        ok: false,
        status: 400,
        error: 'Sự kiện đã quá thời hạn thông báo (10 phút).',
      };
    }
    const summary = (fields.message?.stringValue || '').trim().slice(0, 600);
    if (!summary) {
      return { ok: false, status: 400, error: 'Nội dung thông báo trống.' };
    }
    return { ok: true, senderName: 'Khách hàng', summary };
  } catch {
    return {
      ok: false,
      status: 502,
      error: 'Không thể xác thực sự kiện với Firestore.',
    };
  }
}
