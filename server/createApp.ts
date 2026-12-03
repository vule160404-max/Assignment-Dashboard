import express, { NextFunction, Request, Response } from 'express';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import multer from 'multer';
import JSZip from 'jszip';
import { PDFDocument } from 'pdf-lib';
import {
  CopyObjectCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { analyzeDocumentIntegrity } from './integrityAnalyzer.js';

const UPLOADS_DIR = process.env.VERCEL
  ? path.resolve('/tmp', 'assigntrack-uploads')
  : path.resolve(process.cwd(), 'uploads');
const META_FILE = path.join(UPLOADS_DIR, '.file-meta.json');
const NOTIF_PREFS_FILE = path.join(UPLOADS_DIR, '.notification-prefs.json');
const AI_KEYS_FILE = path.join(UPLOADS_DIR, '.ai-provider-keys.json');
const PAY_PERSONAL_CONFIG_FILE = path.join(UPLOADS_DIR, '.pay-personal-config.json');
const PAY_PERSONAL_LEDGER_FILE = path.join(UPLOADS_DIR, '.pay-personal-ledger.json');
const ADMIN_EMAIL = (
  process.env.ADMIN_OWNER_EMAIL || 'vule160404@gmail.com'
)
  .trim()
  .toLowerCase();
const REMOVED_LEGACY_EMAIL = 'cycloneielts@gmail.com';
const GOOGLE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

// --- Cloudflare R2 Configuration (S3-compatible) ---
interface R2Config {
  endpoint: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
}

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

function resolveR2Config(): R2Config | null {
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
      // Only trust explicitEndpoint if it is actually a Cloudflare R2 S3 endpoint (*.r2.cloudflarestorage.com)
      if (/\.r2\.cloudflarestorage\.com$/i.test(parsed.hostname)) {
        endpoint = parsed.origin;
      }
    } catch {
      // Ignore malformed R2_ENDPOINT and fall back to R2_ACCOUNT_ID
    }
  }

  // Prefer canonical S3 API endpoint derived from R2_ACCOUNT_ID whenever explicitEndpoint is empty or non-S3 (e.g. pub-*.r2.dev)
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

const r2Config = resolveR2Config();
const r2Client = r2Config
  ? new S3Client({
      region: 'auto',
      endpoint: r2Config.endpoint,
      forcePathStyle: true,
      requestChecksumCalculation: 'WHEN_REQUIRED',
      responseChecksumValidation: 'WHEN_REQUIRED',
      credentials: {
        accessKeyId: r2Config.accessKeyId,
        secretAccessKey: r2Config.secretAccessKey,
      },
    })
  : null;

function ensureLocalUploadsDir(): void {
  if (!fs.existsSync(UPLOADS_DIR)) {
    fs.mkdirSync(UPLOADS_DIR, { recursive: true });
  }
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
const FIREBASE_PROJECT_ID = FIREBASE_CFG.projectId;
const FIRESTORE_DATABASE_ID = FIREBASE_CFG.databaseId;

export type FileCategory = 'brief' | 'turnitin' | 'draft' | 'final';

export interface StoredFileMeta {
  fileId: string;
  storedName: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  isLocked: boolean;
  category: FileCategory;
  previewMaxPages: number;
  turnitinScorePage: number;
  uploadedAt: string;
  storageProvider?: 'cloudflare-r2' | 'local-disk';
  orderCode?: string;
  r2Key?: string;
  versionRole?: 'latest' | 'backup' | 'attachment';
}

interface StoredNotificationPrefs {
  telegramNotifyRevision: boolean;
  telegramNotifyMessage: boolean;
  telegramNotifyDeadline: boolean;
  updatedAt: string;
}

const DEFAULT_STORED_NOTIFICATION_PREFS: StoredNotificationPrefs = {
  telegramNotifyRevision: true,
  telegramNotifyMessage: true,
  telegramNotifyDeadline: true,
  updatedAt: '',
};

// --- Serialized Local Metadata Store (used when R2 is not configured) ---
let metaQueue: Promise<unknown> = Promise.resolve();

function withMetaLock<T>(fn: () => Promise<T>): Promise<T> {
  const next = metaQueue.then(fn, fn);
  metaQueue = next.catch(() => undefined);
  return next;
}

async function readLocalMetaStore(): Promise<Record<string, StoredFileMeta>> {
  try {
    const raw = await fs.promises.readFile(META_FILE, 'utf8');
    return JSON.parse(raw) as Record<string, StoredFileMeta>;
  } catch {
    return {};
  }
}

async function writeLocalMetaStore(
  store: Record<string, StoredFileMeta>
): Promise<void> {
  ensureLocalUploadsDir();
  const tmpPath = `${META_FILE}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  await fs.promises.writeFile(tmpPath, JSON.stringify(store, null, 2), 'utf8');
  await fs.promises.rename(tmpPath, META_FILE);
}

function resolveSafeUploadPath(storedName: string): string | null {
  if (!storedName || path.basename(storedName) !== storedName) return null;
  const resolved = path.resolve(UPLOADS_DIR, storedName);
  if (!resolved.startsWith(UPLOADS_DIR + path.sep)) return null;
  return resolved;
}

// --- Unified Storage Helpers (Cloudflare R2 primary, local-disk fallback) ---
function sanitizeOrderCodeForR2(orderCode?: unknown): string {
  if (typeof orderCode !== 'string') return '';
  return orderCode
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '');
}

function buildR2ObjectKey(
  storedName: string,
  orderCode?: string,
  category?: FileCategory,
  versionRole?: 'latest' | 'backup' | 'attachment'
): string {
  const safeCode = sanitizeOrderCodeForR2(orderCode);
  if (safeCode) {
    if (versionRole === 'latest') {
      return `orders/${safeCode}/latest/${storedName}`;
    }
    if (versionRole === 'backup') {
      return `orders/${safeCode}/backup/${storedName}`;
    }
    const folder = category || 'attachment';
    return `orders/${safeCode}/${folder}/${storedName}`;
  }
  return `files/${storedName}`;
}

function r2FileKey(storedName: string): string {
  return `files/${storedName}`;
}

function r2MetaKey(fileId: string): string {
  return `meta/${fileId}.json`;
}

async function streamToBuffer(body: unknown): Promise<Buffer> {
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
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

async function saveFileMeta(meta: StoredFileMeta): Promise<void> {
  if (r2Client && r2Config) {
    await r2Client.send(
      new PutObjectCommand({
        Bucket: r2Config.bucket,
        Key: r2MetaKey(meta.fileId),
        Body: JSON.stringify(meta),
        ContentType: 'application/json',
      })
    );
    return;
  }

  await withMetaLock(async () => {
    const store = await readLocalMetaStore();
    store[meta.fileId] = meta;
    await writeLocalMetaStore(store);
  });
}

function r2NotifPrefsKey(): string {
  return 'meta/_notification-prefs.json';
}

async function saveNotificationPrefs(prefs: StoredNotificationPrefs): Promise<void> {
  if (r2Client && r2Config) {
    await r2Client.send(
      new PutObjectCommand({
        Bucket: r2Config.bucket,
        Key: r2NotifPrefsKey(),
        Body: JSON.stringify(prefs),
        ContentType: 'application/json',
      })
    );
    return;
  }

  ensureLocalUploadsDir();
  const tmpPath = `${NOTIF_PREFS_FILE}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  await fs.promises.writeFile(tmpPath, JSON.stringify(prefs, null, 2), 'utf8');
  await fs.promises.rename(tmpPath, NOTIF_PREFS_FILE);
}

async function getNotificationPrefs(): Promise<StoredNotificationPrefs> {
  if (r2Client && r2Config) {
    try {
      const resp = await r2Client.send(
        new GetObjectCommand({
          Bucket: r2Config.bucket,
          Key: r2NotifPrefsKey(),
        })
      );
      const buf = await streamToBuffer(resp.Body);
      return {
        ...DEFAULT_STORED_NOTIFICATION_PREFS,
        ...(JSON.parse(buf.toString('utf8')) as Partial<StoredNotificationPrefs>),
      };
    } catch {
      return DEFAULT_STORED_NOTIFICATION_PREFS;
    }
  }

  try {
    const raw = await fs.promises.readFile(NOTIF_PREFS_FILE, 'utf8');
    return {
      ...DEFAULT_STORED_NOTIFICATION_PREFS,
      ...(JSON.parse(raw) as Partial<StoredNotificationPrefs>),
    };
  } catch {
    return DEFAULT_STORED_NOTIFICATION_PREFS;
  }
}

// --- Pay Personal Webhook Config & Confirmed Payment Ledger ---
export interface PayPersonalWebhookConfig {
  enabled: boolean;
  authType: 'hmac' | 'api_key' | 'bearer';
  secretKey: string;
  apiKey: string;
  codePrefixes: string[];
  updatedAt: string;
}

export interface PayPersonalTxRecord {
  txKey: string;
  amount: number;
  gateway: string;
  referenceCode: string;
  transactionDate: string;
  content: string;
  receivedAt: string;
}

export interface OrderPaymentLedgerEntry {
  orderCode: string;
  totalReceived: number;
  paidConfirmed: boolean;
  confirmedAt?: string;
  transactions: PayPersonalTxRecord[];
  updatedAt: string;
}

const DEFAULT_PAY_PERSONAL_CONFIG: PayPersonalWebhookConfig = {
  enabled: true,
  authType: 'hmac',
  secretKey: cleanEnvValue(process.env.PAY_PERSONAL_WEBHOOK_SECRET),
  apiKey: cleanEnvValue(process.env.PAY_PERSONAL_API_KEY),
  codePrefixes: ['ASG', 'AS', 'DH', 'ORD', 'PAY', 'TT'],
  updatedAt: '',
};

async function getPayPersonalConfig(): Promise<PayPersonalWebhookConfig> {
  let stored: Partial<PayPersonalWebhookConfig> = {};
  if (r2Client && r2Config) {
    try {
      const resp = await r2Client.send(
        new GetObjectCommand({
          Bucket: r2Config.bucket,
          Key: 'meta/_pay-personal-config.json',
        })
      );
      const buf = await streamToBuffer(resp.Body);
      stored = JSON.parse(buf.toString('utf8')) as Partial<PayPersonalWebhookConfig>;
    } catch {
      // default
    }
  } else {
    try {
      const raw = await fs.promises.readFile(PAY_PERSONAL_CONFIG_FILE, 'utf8');
      stored = JSON.parse(raw) as Partial<PayPersonalWebhookConfig>;
    } catch {
      // default
    }
  }

  return {
    ...DEFAULT_PAY_PERSONAL_CONFIG,
    ...stored,
    secretKey:
      stored.secretKey || cleanEnvValue(process.env.PAY_PERSONAL_WEBHOOK_SECRET),
    apiKey: stored.apiKey || cleanEnvValue(process.env.PAY_PERSONAL_API_KEY),
    codePrefixes:
      Array.isArray(stored.codePrefixes) && stored.codePrefixes.length > 0
        ? stored.codePrefixes
        : DEFAULT_PAY_PERSONAL_CONFIG.codePrefixes,
  };
}

async function savePayPersonalConfig(
  cfg: PayPersonalWebhookConfig
): Promise<void> {
  if (r2Client && r2Config) {
    await r2Client.send(
      new PutObjectCommand({
        Bucket: r2Config.bucket,
        Key: 'meta/_pay-personal-config.json',
        Body: JSON.stringify(cfg),
        ContentType: 'application/json',
      })
    );
    return;
  }
  ensureLocalUploadsDir();
  const tmpPath = `${PAY_PERSONAL_CONFIG_FILE}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  await fs.promises.writeFile(tmpPath, JSON.stringify(cfg, null, 2), 'utf8');
  await fs.promises.rename(tmpPath, PAY_PERSONAL_CONFIG_FILE);
}

let ledgerQueue: Promise<unknown> = Promise.resolve();
function withLedgerLock<T>(fn: () => Promise<T>): Promise<T> {
  const next = ledgerQueue.then(fn, fn);
  ledgerQueue = next.catch(() => undefined);
  return next;
}

async function getPayPersonalLedger(): Promise<
  Record<string, OrderPaymentLedgerEntry>
> {
  if (r2Client && r2Config) {
    try {
      const resp = await r2Client.send(
        new GetObjectCommand({
          Bucket: r2Config.bucket,
          Key: 'meta/_pay-personal-ledger.json',
        })
      );
      const buf = await streamToBuffer(resp.Body);
      return JSON.parse(buf.toString('utf8')) as Record<
        string,
        OrderPaymentLedgerEntry
      >;
    } catch {
      return {};
    }
  }
  try {
    const raw = await fs.promises.readFile(PAY_PERSONAL_LEDGER_FILE, 'utf8');
    return JSON.parse(raw) as Record<string, OrderPaymentLedgerEntry>;
  } catch {
    return {};
  }
}

async function savePayPersonalLedger(
  ledger: Record<string, OrderPaymentLedgerEntry>
): Promise<void> {
  if (r2Client && r2Config) {
    await r2Client.send(
      new PutObjectCommand({
        Bucket: r2Config.bucket,
        Key: 'meta/_pay-personal-ledger.json',
        Body: JSON.stringify(ledger),
        ContentType: 'application/json',
      })
    );
    return;
  }
  ensureLocalUploadsDir();
  const tmpPath = `${PAY_PERSONAL_LEDGER_FILE}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  await fs.promises.writeFile(tmpPath, JSON.stringify(ledger, null, 2), 'utf8');
  await fs.promises.rename(tmpPath, PAY_PERSONAL_LEDGER_FILE);
}

async function isOrderPaymentConfirmed(orderCode?: string): Promise<boolean> {
  const clean = sanitizeOrderCodeForR2(orderCode);
  if (!clean) return false;
  const ledger = await getPayPersonalLedger();
  return Boolean(ledger[clean]?.paidConfirmed);
}

function timingSafeEqualUtf8(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function extractOrderCodeFromPayment(
  explicitCode: string,
  content: string,
  prefixes: string[]
): string {
  const direct = sanitizeOrderCodeForR2(explicitCode);
  if (direct && direct.length >= 4) return direct;

  const upperContent = content.toUpperCase();
  for (const prefix of prefixes) {
    const cleanPref = prefix.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!cleanPref) continue;
    const re = new RegExp(`\\b(${cleanPref}[\\s_-]*[A-Z0-9]{2,20})\\b`, 'i');
    const m = upperContent.match(re);
    if (m) {
      return m[1].replace(/[\s_-]+/g, '');
    }
  }

  // Fallback: look for common alphanumeric order code like ASG2026001 or DH12345
  const generic = upperContent.match(/\b([A-Z]{2,5}\d{4,12})\b/);
  return generic ? generic[1] : '';
}

async function fetchPortalExpectedRemainingVnd(orderCode: string): Promise<{
  found: boolean;
  totalAmount: number;
  paidAmount: number;
  remaining: number;
}> {
  if (!FIREBASE_PROJECT_ID || !orderCode) {
    return { found: false, totalAmount: 0, paidAmount: 0, remaining: 0 };
  }
  try {
    const docUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
      FIREBASE_PROJECT_ID
    )}/databases/${encodeURIComponent(
      FIRESTORE_DATABASE_ID
    )}/documents/trackingPortals/${encodeURIComponent(orderCode)}`;
    const resp = await fetch(docUrl);
    if (!resp.ok) {
      return { found: false, totalAmount: 0, paidAmount: 0, remaining: 0 };
    }
    const json = (await resp.json()) as {
      fields?: Record<string, { integerValue?: string; doubleValue?: number }>;
    };
    const readNum = (f?: { integerValue?: string; doubleValue?: number }) =>
      f?.integerValue
        ? Number(f.integerValue)
        : typeof f?.doubleValue === 'number'
        ? f.doubleValue
        : 0;
    const totalAmount = readNum(json.fields?.totalAmount);
    const paidAmount = readNum(json.fields?.paidAmount);
    return {
      found: true,
      totalAmount,
      paidAmount,
      remaining: Math.max(0, totalAmount - paidAmount),
    };
  } catch {
    return { found: false, totalAmount: 0, paidAmount: 0, remaining: 0 };
  }
}

type AiProviderKeyName =
  | 'perplexity'
  | 'gemini'
  | 'openai'
  | 'anthropic'
  | 'custom_openai';

type StoredAiProviderSecrets = Partial<Record<AiProviderKeyName, string>>;

const AI_VAULT_COOKIE_NAME = 'assigntrack_ai_vault';
const AI_VAULT_CIPHER_KEY = crypto.scryptSync(
  process.env.VAULT_SECRET ||
    'assigntrack-server-vault-v1-gen-lang-client-0888688386',
  'assigntrack-vault-salt-2026',
  32
);

let memoryAiSecretsVault: StoredAiProviderSecrets = {};

function encryptAiVaultSeal(secrets: StoredAiProviderSecrets): string {
  try {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', AI_VAULT_CIPHER_KEY, iv);
    const json = JSON.stringify(secrets);
    const encrypted = Buffer.concat([
      cipher.update(json, 'utf8'),
      cipher.final(),
    ]);
    const tag = cipher.getAuthTag();
    return `${iv.toString('hex')}.${tag.toString('hex')}.${encrypted.toString('hex')}`;
  } catch {
    return '';
  }
}

function decryptAiVaultSeal(seal?: string | null): StoredAiProviderSecrets {
  if (!seal || typeof seal !== 'string') return {};
  const parts = seal.trim().split('.');
  if (parts.length !== 3) return {};
  try {
    const iv = Buffer.from(parts[0], 'hex');
    const tag = Buffer.from(parts[1], 'hex');
    const encrypted = Buffer.from(parts[2], 'hex');
    if (iv.length !== 12 || tag.length !== 16) return {};
    const decipher = crypto.createDecipheriv(
      'aes-256-gcm',
      AI_VAULT_CIPHER_KEY,
      iv
    );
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

function extractVaultFromRequestHeaders(req?: Request): StoredAiProviderSecrets {
  if (!req) return {};
  let merged: StoredAiProviderSecrets = {};
  const cookieHeader = req.headers?.cookie || '';
  if (cookieHeader) {
    const pairs = cookieHeader.split(';');
    for (const pair of pairs) {
      const idx = pair.indexOf('=');
      if (idx === -1) continue;
      const k = pair.slice(0, idx).trim();
      const v = pair.slice(idx + 1).trim();
      if (k === AI_VAULT_COOKIE_NAME && v) {
        merged = { ...merged, ...decryptAiVaultSeal(decodeURIComponent(v)) };
      }
    }
  }
  const sealHeader = req.headers?.['x-vault-seal'];
  if (typeof sealHeader === 'string' && sealHeader.trim()) {
    merged = { ...merged, ...decryptAiVaultSeal(sealHeader.trim()) };
  }
  return merged;
}

function setVaultCookieOnResponse(
  res: Response,
  secrets: StoredAiProviderSecrets
): string {
  const seal = encryptAiVaultSeal(secrets);
  if (seal) {
    const isSecure = Boolean(process.env.VERCEL || process.env.NODE_ENV === 'production');
    const cookieStr = `${AI_VAULT_COOKIE_NAME}=${encodeURIComponent(
      seal
    )}; Path=/api; HttpOnly; SameSite=Lax; Max-Age=31536000${
      isSecure ? '; Secure' : ''
    }`;
    res.setHeader('Set-Cookie', cookieStr);
  }
  return seal;
}

function r2AiProviderSecretsKey(): string {
  return '.secrets/ai-provider-keys.json';
}

async function getStoredAiProviderSecrets(
  req?: Request
): Promise<StoredAiProviderSecrets> {
  const fromHeaders = extractVaultFromRequestHeaders(req);
  let fromDisk: StoredAiProviderSecrets = {};
  try {
    const raw = await fs.promises.readFile(AI_KEYS_FILE, 'utf8');
    const parsed = JSON.parse(raw) as StoredAiProviderSecrets;
    if (parsed && typeof parsed === 'object') {
      fromDisk = parsed;
    }
  } catch {
    // ignore missing local file
  }

  let fromR2: StoredAiProviderSecrets = {};
  if (r2Client && r2Config) {
    try {
      const resp = await r2Client.send(
        new GetObjectCommand({
          Bucket: r2Config.bucket,
          Key: r2AiProviderSecretsKey(),
        })
      );
      const buf = await streamToBuffer(resp.Body);
      const parsed = JSON.parse(buf.toString('utf8')) as StoredAiProviderSecrets;
      if (parsed && typeof parsed === 'object') {
        fromR2 = parsed;
      }
    } catch {
      // ignore R2 read error and fall back gracefully
    }
  }

  const combined: StoredAiProviderSecrets = {
    ...fromR2,
    ...fromDisk,
    ...memoryAiSecretsVault,
    ...fromHeaders,
  };
  memoryAiSecretsVault = combined;
  return combined;
}

async function saveStoredAiProviderSecrets(
  next: StoredAiProviderSecrets,
  res?: Response
): Promise<string> {
  memoryAiSecretsVault = { ...next };
  const seal = res ? setVaultCookieOnResponse(res, next) : encryptAiVaultSeal(next);

  try {
    ensureLocalUploadsDir();
    const tmpPath = `${AI_KEYS_FILE}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    await fs.promises.writeFile(tmpPath, JSON.stringify(next, null, 2), {
      encoding: 'utf8',
      mode: 0o600,
    });
    await fs.promises.rename(tmpPath, AI_KEYS_FILE);
  } catch {
    // Never fail if /tmp is read-only or unavailable
  }

  if (r2Client && r2Config) {
    try {
      await r2Client.send(
        new PutObjectCommand({
          Bucket: r2Config.bucket,
          Key: r2AiProviderSecretsKey(),
          Body: Buffer.from(JSON.stringify(next, null, 2), 'utf8'),
          ContentType: 'application/json',
        })
      );
    } catch {
      // Never fail if R2 bucket rejects or times out
    }
  }

  return seal;
}

function getEnvAiProviderKey(provider: string): string {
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

async function resolveServerAiProviderKey(
  provider: string,
  transientKey?: string,
  req?: Request
): Promise<string> {
  const explicit = (transientKey || '').trim();
  if (explicit) return explicit;
  const vault = await getStoredAiProviderSecrets(req);
  const vaultKey = (vault[provider as AiProviderKeyName] || '').trim();
  if (vaultKey) return vaultKey;
  return getEnvAiProviderKey(provider);
}

async function getConfiguredAiProvidersStatus(
  req?: Request
): Promise<Record<AiProviderKeyName, boolean>> {
  const vault = await getStoredAiProviderSecrets(req);
  const providers: AiProviderKeyName[] = [
    'perplexity',
    'gemini',
    'openai',
    'anthropic',
    'custom_openai',
  ];
  const result = {} as Record<AiProviderKeyName, boolean>;
  for (const p of providers) {
    result[p] = Boolean((vault[p] || '').trim() || getEnvAiProviderKey(p));
  }
  return result;
}

async function getFileMeta(fileId: string): Promise<StoredFileMeta | null> {
  if (r2Client && r2Config) {
    try {
      const resp = await r2Client.send(
        new GetObjectCommand({
          Bucket: r2Config.bucket,
          Key: r2MetaKey(fileId),
        })
      );
      const buf = await streamToBuffer(resp.Body);
      return JSON.parse(buf.toString('utf8')) as StoredFileMeta;
    } catch {
      return null;
    }
  }

  const store = await readLocalMetaStore();
  return store[fileId] || null;
}

async function saveFileBinary(
  storedName: string,
  buffer: Buffer,
  mimeType: string,
  explicitR2Key?: string
): Promise<string | undefined> {
  if (r2Client && r2Config) {
    const objectKey = explicitR2Key || r2FileKey(storedName);
    await r2Client.send(
      new PutObjectCommand({
        Bucket: r2Config.bucket,
        Key: objectKey,
        Body: buffer,
        ContentType: mimeType || 'application/octet-stream',
      })
    );
    return objectKey;
  }

  ensureLocalUploadsDir();
  const destPath = resolveSafeUploadPath(storedName);
  if (!destPath) {
    throw new Error('Invalid destination path');
  }
  await fs.promises.writeFile(destPath, buffer);
  return undefined;
}

async function getFileBinary(meta: StoredFileMeta): Promise<Buffer | null> {
  if (r2Client && r2Config && meta.storageProvider !== 'local-disk') {
    const primaryKey = meta.r2Key || r2FileKey(meta.storedName);
    try {
      const resp = await r2Client.send(
        new GetObjectCommand({
          Bucket: r2Config.bucket,
          Key: primaryKey,
        })
      );
      return await streamToBuffer(resp.Body);
    } catch {
      if (meta.r2Key && meta.r2Key !== r2FileKey(meta.storedName)) {
        try {
          const fallbackResp = await r2Client.send(
            new GetObjectCommand({
              Bucket: r2Config.bucket,
              Key: r2FileKey(meta.storedName),
            })
          );
          return await streamToBuffer(fallbackResp.Body);
        } catch {
          return null;
        }
      }
      return null;
    }
  }

  const filePath = resolveSafeUploadPath(meta.storedName);
  if (!filePath) return null;
  try {
    return await fs.promises.readFile(filePath);
  } catch {
    return null;
  }
}

async function moveFileToBackupStorage(
  fileId: string,
  orderCode: string
): Promise<StoredFileMeta | null> {
  const existing = await getFileMeta(fileId);
  if (!existing) return null;

  const safeCode = sanitizeOrderCodeForR2(orderCode || existing.orderCode);
  const nextMeta: StoredFileMeta = {
    ...existing,
    orderCode: safeCode || existing.orderCode,
    versionRole: 'backup',
  };

  if (r2Client && r2Config && existing.storageProvider !== 'local-disk' && safeCode) {
    const oldKey = existing.r2Key || r2FileKey(existing.storedName);
    const backupKey = buildR2ObjectKey(
      existing.storedName,
      safeCode,
      existing.category,
      'backup'
    );
    if (oldKey !== backupKey) {
      try {
        await r2Client.send(
          new CopyObjectCommand({
            Bucket: r2Config.bucket,
            CopySource: `${r2Config.bucket}/${oldKey
              .split('/')
              .map((seg) => encodeURIComponent(seg))
              .join('/')}`,
            Key: backupKey,
          })
        );
        await r2Client
          .send(
            new DeleteObjectCommand({
              Bucket: r2Config.bucket,
              Key: oldKey,
            })
          )
          .catch(() => undefined);
        nextMeta.r2Key = backupKey;
      } catch (err) {
        console.warn('R2 copy-to-backup fallback (keeping original key):', err);
      }
    } else {
      nextMeta.r2Key = backupKey;
    }
  }

  await saveFileMeta(nextMeta);
  return nextMeta;
}

async function deleteFileAndMeta(fileId: string): Promise<void> {
  const existing = await getFileMeta(fileId);

  if (r2Client && r2Config) {
    const keysToDelete = new Set<string>([r2MetaKey(fileId)]);
    if (existing?.r2Key) {
      keysToDelete.add(existing.r2Key);
    }
    if (existing?.storedName) {
      keysToDelete.add(r2FileKey(existing.storedName));
    }
    await Promise.all(
      Array.from(keysToDelete).map((key) =>
        r2Client
          .send(
            new DeleteObjectCommand({
              Bucket: r2Config.bucket,
              Key: key,
            })
          )
          .catch(() => undefined)
      )
    );
    return;
  }

  const removedMeta = await withMetaLock(async () => {
    const store = await readLocalMetaStore();
    const meta = store[fileId];
    if (!meta) return null;
    delete store[fileId];
    await writeLocalMetaStore(store);
    return meta;
  });

  if (removedMeta) {
    const filePath = resolveSafeUploadPath(removedMeta.storedName);
    if (filePath) {
      await fs.promises.unlink(filePath).catch(() => undefined);
    }
  }
}

// --- Firebase ID Token Verification (RS256 against Google Secure Token Certs) ---
let cachedCerts: { certs: Record<string, string>; expiresAt: number } = {
  certs: {},
  expiresAt: 0,
};

async function getGoogleSecureTokenCerts(): Promise<Record<string, string>> {
  const now = Date.now();
  if (now < cachedCerts.expiresAt && Object.keys(cachedCerts.certs).length > 0) {
    return cachedCerts.certs;
  }
  const resp = await fetch(GOOGLE_CERTS_URL);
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

interface FirebaseJwtHeader {
  alg?: string;
  kid?: string;
}

interface FirebaseJwtPayload {
  aud?: string;
  iss?: string;
  sub?: string;
  exp?: number;
  iat?: number;
  email?: string;
  email_verified?: boolean;
}

interface VerifiedTeamResult {
  authorized: boolean;
  isAdmin: boolean;
  uid?: string;
}

interface FirestoreUserDocRest {
  fields?: {
    role?: { stringValue?: string };
    status?: { stringValue?: string };
  };
}

async function verifyTeamBearerToken(
  authHeader?: string
): Promise<VerifiedTeamResult> {
  if (
    !authHeader ||
    !authHeader.startsWith('Bearer ') ||
    !FIREBASE_PROJECT_ID
  ) {
    return { authorized: false, isAdmin: false };
  }
  const token = authHeader.slice(7).trim();
  const parts = token.split('.');
  if (parts.length !== 3) return { authorized: false, isAdmin: false };

  const [headerB64, payloadB64, sigB64] = parts;
  const header = decodeBase64UrlJson<FirebaseJwtHeader>(headerB64);
  const payload = decodeBase64UrlJson<FirebaseJwtPayload>(payloadB64);
  if (!header || !payload || header.alg !== 'RS256' || !header.kid) {
    return { authorized: false, isAdmin: false };
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const expectedIssuer = `https://securetoken.google.com/${FIREBASE_PROJECT_ID}`;
  if (
    payload.aud !== FIREBASE_PROJECT_ID ||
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
    return { authorized: false, isAdmin: false };
  }

  try {
    const certs = await getGoogleSecureTokenCerts();
    const pem = certs[header.kid];
    if (!pem) return { authorized: false, isAdmin: false };

    const verifier = crypto.createVerify('RSA-SHA256');
    verifier.update(`${headerB64}.${payloadB64}`);
    verifier.end();
    const sigBuf = Buffer.from(
      sigB64.replace(/-/g, '+').replace(/_/g, '/'),
      'base64'
    );
    if (!verifier.verify(pem, sigBuf)) {
      return { authorized: false, isAdmin: false };
    }
  } catch {
    return { authorized: false, isAdmin: false };
  }

  const normalizedTokenEmail = payload.email.trim().toLowerCase();
  if (normalizedTokenEmail === REMOVED_LEGACY_EMAIL) {
    return { authorized: false, isAdmin: false };
  }

  if (normalizedTokenEmail === ADMIN_EMAIL) {
    return { authorized: true, isAdmin: true, uid: payload.sub };
  }

  try {
    const docUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
      FIREBASE_PROJECT_ID
    )}/databases/${encodeURIComponent(
      FIRESTORE_DATABASE_ID
    )}/documents/users/${encodeURIComponent(payload.sub)}`;
    const userResp = await fetch(docUrl, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!userResp.ok) {
      return { authorized: false, isAdmin: false };
    }
    const userDoc = (await userResp.json()) as FirestoreUserDocRest;
    const role = userDoc.fields?.role?.stringValue;
    const status = userDoc.fields?.status?.stringValue;
    if (status !== 'active') {
      return { authorized: false, isAdmin: false };
    }
    if (role === 'owner' || role === 'admin') {
      return { authorized: true, isAdmin: true, uid: payload.sub };
    }
    if (role === 'staff') {
      return { authorized: true, isAdmin: false, uid: payload.sub };
    }
    return { authorized: false, isAdmin: false };
  } catch {
    return { authorized: false, isAdmin: false };
  }
}

async function requireTeamAuth(
  req: Request,
  res: Response,
  next: NextFunction
) {
  const result = await verifyTeamBearerToken(req.headers.authorization);
  if (!result.authorized) {
    res.status(401).json({
      error:
        'Yêu cầu tài khoản đã xác minh email với quyền Admin hoặc Nhân sự đang hoạt động.',
    });
    return;
  }
  res.locals.teamAuth = result;
  next();
}

async function requireAdminAuth(
  req: Request,
  res: Response,
  next: NextFunction
) {
  const result = await verifyTeamBearerToken(req.headers.authorization);
  if (!result.authorized || !result.isAdmin) {
    res.status(403).json({
      error: 'Chỉ Admin đã xác minh email mới có quyền thực hiện thao tác này.',
    });
    return;
  }
  res.locals.teamAuth = result;
  next();
}

// --- Safe Upload Filtering ---
const ALLOWED_EXTENSIONS = new Set([
  '.pdf',
  '.doc',
  '.docx',
  '.xls',
  '.xlsx',
  '.ppt',
  '.pptx',
  '.txt',
  '.rtf',
  '.csv',
  '.zip',
  '.rar',
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
]);

const INLINE_SAFE_MIMES = new Set([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/webp',
]);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024 }, // 25 MB limit
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    const mime = (file.mimetype || '').toLowerCase();
    if (
      !ALLOWED_EXTENSIONS.has(ext) ||
      mime.includes('svg') ||
      mime.includes('html')
    ) {
      cb(new Error('Định dạng tệp không được hỗ trợ vì lý do bảo mật.'));
      return;
    }
    cb(null, true);
  },
});

function sanitizeExt(filename: string): string {
  return path
    .extname(filename)
    .toLowerCase()
    .replace(/[^a-z0-9.]/g, '')
    .slice(0, 12);
}

function isAllowedUpload(filename: string, mimeType: string): boolean {
  const ext = path.extname(filename).toLowerCase();
  const mime = (mimeType || '').toLowerCase();
  return (
    ALLOWED_EXTENSIONS.has(ext) &&
    !mime.includes('svg') &&
    !mime.includes('html')
  );
}

function parseCategory(raw: unknown): FileCategory {
  if (raw === 'turnitin' || raw === 'draft' || raw === 'final') return raw;
  return 'brief';
}

async function buildTrimmedPdfBuffer(
  rawBytes: Buffer,
  maxPages: number
): Promise<{ bytes: Uint8Array; originalPages: number; servedPages: number }> {
  const srcDoc = await PDFDocument.load(rawBytes);
  const originalPages = srcDoc.getPageCount();
  const servedPages = Math.min(originalPages, Math.max(1, maxPages));

  if (servedPages >= originalPages) {
    return {
      bytes: rawBytes,
      originalPages,
      servedPages: originalPages,
    };
  }

  const outDoc = await PDFDocument.create();
  const pageIndices = Array.from({ length: servedPages }, (_, idx) => idx);
  const copied = await outDoc.copyPages(srcDoc, pageIndices);
  copied.forEach((p) => outDoc.addPage(p));
  const trimmedBytes = await outDoc.save();
  return { bytes: trimmedBytes, originalPages, servedPages };
}

export function createApiApp(): express.Express {
  const app = express();
  app.disable('x-powered-by');
  app.use(
    express.json({
      limit: '1mb',
      verify: (req, _res, buf) => {
        (req as Request & { rawBody?: string }).rawBody = buf.toString('utf8');
      },
    })
  );

  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader(
      'Permissions-Policy',
      'camera=(), microphone=(), geolocation=()'
    );
    next();
  });

  // Authenticated session role verification (avoids exposing ADMIN_EMAIL in frontend bundle)
  app.post('/api/auth/session-verify', async (req, res) => {
    const verified = await verifyTeamBearerToken(req.headers.authorization);
    if (!verified.authorized) {
      res.json({ ok: true, isOwner: false, isRevoked: false });
      return;
    }
    res.json({
      ok: true,
      isOwner: verified.isAdmin,
      isRevoked: false,
    });
  });

  function stripOuterQuotes(val: string): string {
    const trimmed = val.trim();
    if (
      (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
      (trimmed.startsWith("'") && trimmed.endsWith("'"))
    ) {
      return trimmed.slice(1, -1).trim();
    }
    return trimmed;
  }

  function inspectTelegramEnv(): {
    hasToken: boolean;
    hasChatId: boolean;
    botToken: string;
    chatId: string;
  } {
    const rawToken = stripOuterQuotes(
      process.env.TELEGRAM_BOT_TOKEN || process.env.TELEGRAM_TOKEN || ''
    );
    const botToken = /^bot\d+:/i.test(rawToken) ? rawToken.slice(3) : rawToken;
    const chatId = stripOuterQuotes(
      process.env.TELEGRAM_CHAT_ID || process.env.TG_CHAT_ID || ''
    );
    return {
      hasToken: Boolean(botToken),
      hasChatId: Boolean(chatId),
      botToken,
      chatId,
    };
  }

  function resolveTelegramConfig(): { botToken: string; chatId: string } | null {
    const env = inspectTelegramEnv();
    if (!env.hasToken || !env.hasChatId) return null;
    return { botToken: env.botToken, chatId: env.chatId };
  }

  app.get('/api/health', async (_req, res) => {
    let r2Connected = false;
    if (r2Client && r2Config) {
      try {
        await r2Client.send(new HeadBucketCommand({ Bucket: r2Config.bucket }));
        r2Connected = true;
      } catch {
        r2Connected = false;
      }
    }

    const tgEnv = inspectTelegramEnv();
    res.json({
      ok: true,
      storageProvider: r2Config ? 'cloudflare-r2' : 'local-disk',
      r2Configured: Boolean(r2Config),
      r2Connected,
      telegramConfigured: tgEnv.hasToken && tgEnv.hasChatId,
      telegramHasToken: tgEnv.hasToken,
      telegramHasChatId: tgEnv.hasChatId,
    });
  });

  function escapeTelegramHtml(raw: string): string {
    return raw
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  function formatTelegramApiError(status: number, description?: string): string {
    const desc = (description || '').trim();
    const lower = desc.toLowerCase();
    if (status === 401 || lower.includes('unauthorized')) {
      return 'TELEGRAM_BOT_TOKEN không hợp lệ hoặc đã bị thu hồi từ BotFather.';
    }
    if (lower.includes('chat not found')) {
      return 'Không tìm thấy TELEGRAM_CHAT_ID. Hãy kiểm tra lại ID và đảm bảo bạn đã mở Bot bấm /start (hoặc đã thêm Bot vào nhóm).';
    }
    if (lower.includes('bot was blocked')) {
      return 'Bot đang bị người nhận chặn trên Telegram. Hãy mở lại cuộc trò chuyện và bỏ chặn Bot.';
    }
    if (lower.includes('need administrator rights') || lower.includes('not enough rights')) {
      return 'Bot chưa có quyền gửi tin nhắn trong Channel/Group này.';
    }
    return desc || `Telegram Bot API trả về lỗi HTTP ${status}.`;
  }

  async function dispatchTelegramHtml(
    htmlText: string
  ): Promise<{ ok: boolean; error?: string }> {
    const cfg = resolveTelegramConfig();
    if (!cfg) {
      return {
        ok: false,
        error:
          'Chưa cấu hình TELEGRAM_BOT_TOKEN và TELEGRAM_CHAT_ID trong biến môi trường máy chủ.',
      };
    }

    try {
      const resp = await fetch(
        `https://api.telegram.org/bot${encodeURIComponent(cfg.botToken)}/sendMessage`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            chat_id: cfg.chatId,
            text: htmlText.slice(0, 3800),
            parse_mode: 'HTML',
            disable_web_page_preview: true,
          }),
        }
      );
      if (!resp.ok) {
        const errBody = (await resp.json().catch(() => null)) as {
          description?: string;
        } | null;
        return {
          ok: false,
          error: formatTelegramApiError(resp.status, errBody?.description),
        };
      }
      return { ok: true };
    } catch (err) {
      return {
        ok: false,
        error:
          err instanceof Error
            ? err.message
            : 'Không thể kết nối tới Telegram API.',
      };
    }
  }

  const clientTelegramCooldowns = new Map<string, number>();
  const notifiedRecordIds = new Map<string, number>();

  app.get('/api/notifications/telegram/status', requireTeamAuth, async (_req, res) => {
    const env = inspectTelegramEnv();
    const configured = env.hasToken && env.hasChatId;
    if (!configured) {
      const missing: string[] = [];
      if (!env.hasToken) missing.push('TELEGRAM_BOT_TOKEN');
      if (!env.hasChatId) missing.push('TELEGRAM_CHAT_ID');
      res.json({
        configured: false,
        hasToken: env.hasToken,
        hasChatId: env.hasChatId,
        botReachable: false,
        error: `Máy chủ hiện tại chưa nhận được biến môi trường: ${missing.join(', ')}.`,
      });
      return;
    }

    try {
      const meResp = await fetch(
        `https://api.telegram.org/bot${encodeURIComponent(env.botToken)}/getMe`,
        { signal: AbortSignal.timeout(4000) }
      );
      const meJson = (await meResp.json().catch(() => null)) as {
        ok?: boolean;
        description?: string;
        result?: { username?: string };
      } | null;
      if (!meResp.ok || !meJson?.ok) {
        res.json({
          configured: true,
          hasToken: true,
          hasChatId: true,
          botReachable: false,
          error: formatTelegramApiError(meResp.status, meJson?.description),
        });
        return;
      }
      res.json({
        configured: true,
        hasToken: true,
        hasChatId: true,
        botReachable: true,
        botUsername: meJson.result?.username || '',
      });
    } catch (err) {
      res.json({
        configured: true,
        hasToken: true,
        hasChatId: true,
        botReachable: false,
        error:
          err instanceof Error
            ? `Không thể gọi Telegram getMe: ${err.message}`
            : 'Không thể kết nối kiểm tra Bot với Telegram API.',
      });
    }
  });

  app.post('/api/notifications/telegram/preferences', requireAdminAuth, async (req, res) => {
    const prefs: StoredNotificationPrefs = {
      telegramNotifyRevision: req.body?.telegramNotifyRevision !== false,
      telegramNotifyMessage: req.body?.telegramNotifyMessage !== false,
      telegramNotifyDeadline: req.body?.telegramNotifyDeadline !== false,
      updatedAt: new Date().toISOString(),
    };
    try {
      await saveNotificationPrefs(prefs);
      res.json({ ok: true });
    } catch {
      res.status(500).json({ ok: false, error: 'Không thể lưu tùy chọn Telegram phía máy chủ.' });
    }
  });

  app.post('/api/notifications/telegram/test', requireTeamAuth, async (_req, res) => {
    const result = await dispatchTelegramHtml(
      [
        '<b>AssignTrack · Kiểm tra kết nối Telegram Bot</b>',
        `Thời gian: ${new Date().toLocaleString('vi-VN')}`,
        'Hệ thống thông báo Deadline, Yêu cầu chỉnh sửa và Tin nhắn khách hàng đã sẵn sàng.',
      ].join('\n')
    );
    if (!result.ok) {
      res.status(400).json({ ok: false, error: result.error });
      return;
    }
    res.json({ ok: true });
  });

  app.post('/api/notifications/telegram/notify', requireTeamAuth, async (req, res) => {
    const cfg = resolveTelegramConfig();
    if (!cfg) {
      res.json({ ok: false, skipped: true });
      return;
    }
    const title =
      typeof req.body?.title === 'string' ? req.body.title.trim().slice(0, 180) : '';
    const lines = Array.isArray(req.body?.lines)
      ? req.body.lines
          .filter((l: unknown): l is string => typeof l === 'string')
          .slice(0, 20)
          .map((l: string) => escapeTelegramHtml(l.trim().slice(0, 300)))
      : [];

    if (!title && lines.length === 0) {
      res.status(400).json({ ok: false, error: 'Thiếu nội dung thông báo.' });
      return;
    }

    const html = [`<b>${escapeTelegramHtml(title || 'AssignTrack Thông báo')}</b>`, ...lines].join('\n');
    const result = await dispatchTelegramHtml(html);
    if (!result.ok) {
      res.status(502).json({ ok: false, error: result.error });
      return;
    }
    res.json({ ok: true });
  });

  app.post('/api/notifications/telegram/client-event', async (req, res) => {
    const cfg = resolveTelegramConfig();
    if (!cfg) {
      res.json({ ok: false, skipped: true });
      return;
    }

    const authHeader =
      typeof req.headers.authorization === 'string' &&
      req.headers.authorization.startsWith('Bearer ')
        ? req.headers.authorization.trim()
        : '';
    if (!authHeader) {
      res.status(401).json({
        ok: false,
        error: 'Yêu cầu đăng nhập để gửi thông báo sự kiện.',
      });
      return;
    }

    const orderCode =
      typeof req.body?.orderCode === 'string'
        ? req.body.orderCode.trim().toUpperCase()
        : '';
    const eventType =
      req.body?.eventType === 'revision' || req.body?.eventType === 'message'
        ? req.body.eventType
        : '';
    const recordId =
      typeof req.body?.recordId === 'string' ? req.body.recordId.trim() : '';

    if (
      !orderCode ||
      !/^[A-Z0-9-]{4,32}$/.test(orderCode) ||
      !eventType ||
      !/^[a-zA-Z0-9_-]{4,64}$/.test(recordId)
    ) {
      res.status(400).json({ ok: false, error: 'Dữ liệu sự kiện không hợp lệ.' });
      return;
    }

    // Respect Admin notification toggles stored on server
    const prefs = await getNotificationPrefs();
    if (eventType === 'revision' && !prefs.telegramNotifyRevision) {
      res.json({ ok: true, skipped: true });
      return;
    }
    if (eventType === 'message' && !prefs.telegramNotifyMessage) {
      res.json({ ok: true, skipped: true });
      return;
    }

    const now = Date.now();
    // Prune stale dedupe entries
    for (const [k, ts] of notifiedRecordIds.entries()) {
      if (now - ts > 15 * 60 * 1000) notifiedRecordIds.delete(k);
    }
    const dedupeKey = `${orderCode}:${eventType}:${recordId}`;
    if (notifiedRecordIds.has(dedupeKey)) {
      res.json({ ok: true, deduplicated: true });
      return;
    }

    const cooldownKey = `${orderCode}:${eventType}`;
    const lastSent = clientTelegramCooldowns.get(cooldownKey) || 0;
    if (now - lastSent < 8000) {
      res.json({ ok: true, throttled: true });
      return;
    }

    if (!FIREBASE_PROJECT_ID) {
      res.status(503).json({ ok: false, error: 'Chưa cấu hình Firestore project.' });
      return;
    }

    // Verify exact Firestore record exists, is fresh (<10 min), and extract authentic content
    let verifiedSenderName = 'Khách hàng';
    let verifiedSummary = '';
    const subCol = eventType === 'revision' ? 'revisions' : 'messages';
    try {
      const recordUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
        FIREBASE_PROJECT_ID
      )}/databases/${encodeURIComponent(
        FIRESTORE_DATABASE_ID
      )}/documents/trackingPortals/${encodeURIComponent(
        orderCode
      )}/${subCol}/${encodeURIComponent(recordId)}`;
      const recordResp = await fetch(recordUrl, {
        headers: { Authorization: authHeader },
      });
      if (!recordResp.ok) {
        res.status(404).json({ ok: false, error: 'Không tìm thấy bản ghi sự kiện hợp lệ.' });
        return;
      }
      const docJson = (await recordResp.json()) as {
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
      if (!fields || fields.orderCode?.stringValue !== orderCode) {
        res.status(400).json({ ok: false, error: 'Dữ liệu đơn hàng không khớp.' });
        return;
      }

      if (eventType === 'message') {
        if (fields.senderRole?.stringValue !== 'client') {
          res.json({ ok: true, skipped: true });
          return;
        }
        const createdMs = Number(
          fields.createdAtMs?.integerValue || fields.createdAtMs?.doubleValue || 0
        );
        if (!Number.isFinite(createdMs) || Math.abs(now - createdMs) > 10 * 60 * 1000) {
          res.status(400).json({ ok: false, error: 'Sự kiện đã quá thời hạn thông báo.' });
          return;
        }
        verifiedSenderName = (fields.senderName?.stringValue || 'Khách hàng').slice(0, 60);
        verifiedSummary = (fields.body?.stringValue || '').slice(0, 600);
      } else {
        const createdMs = Date.parse(fields.createdAt?.stringValue || '');
        if (!Number.isFinite(createdMs) || Math.abs(now - createdMs) > 10 * 60 * 1000) {
          res.status(400).json({ ok: false, error: 'Sự kiện đã quá thời hạn thông báo.' });
          return;
        }
        verifiedSummary = (fields.message?.stringValue || '').slice(0, 600);
      }
    } catch {
      res.status(502).json({ ok: false, error: 'Không thể xác thực sự kiện với Firestore.' });
      return;
    }

    if (!verifiedSummary) {
      res.status(400).json({ ok: false, error: 'Nội dung thông báo trống.' });
      return;
    }

    notifiedRecordIds.set(dedupeKey, now);
    clientTelegramCooldowns.set(cooldownKey, now);
    const header =
      eventType === 'revision'
        ? `Yêu cầu chỉnh sửa mới · Đơn #${orderCode}`
        : `Tin nhắn mới từ khách · Đơn #${orderCode}`;
    const html = [
      `<b>${escapeTelegramHtml(header)}</b>`,
      `Người gửi: ${escapeTelegramHtml(verifiedSenderName)}`,
      `Nội dung: ${escapeTelegramHtml(verifiedSummary)}`,
    ].join('\n');

    const result = await dispatchTelegramHtml(html);
    res.json({ ok: result.ok });
  });

  app.get('/api/extension/hix-bridge.zip', async (_req, res) => {
    const extDir = path.resolve(process.cwd(), 'extension', 'hix-bridge');
    try {
      const files = await fs.promises.readdir(extDir);
      const zip = new JSZip();
      for (const fileName of files) {
        const fullPath = path.join(extDir, fileName);
        const stat = await fs.promises.stat(fullPath);
        if (stat.isFile()) {
          const content = await fs.promises.readFile(fullPath);
          zip.file(fileName, content);
        }
      }
      const buffer = await zip.generateAsync({
        type: 'nodebuffer',
        compression: 'DEFLATE',
      });
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader(
        'Content-Disposition',
        'attachment; filename="assigntrack-hix-bridge.zip"'
      );
      res.send(buffer);
    } catch {
      res.status(500).json({ error: 'Không thể đóng gói Chrome Extension.' });
    }
  });

  // Upload assignment files or bank QR images (Admin or Active Staff)
  app.post(
    '/api/files/upload',
    requireTeamAuth,
    upload.single('file'),
    async (req, res) => {
      if (!req.file) {
        res.status(400).json({ error: 'Không có tệp nào được gửi lên.' });
        return;
      }

      const fileId = `${Date.now()}_${crypto.randomBytes(6).toString('hex')}`;
      const ext = sanitizeExt(req.file.originalname);
      const storedName = `${fileId}${ext}`;
      const isLocked = req.body?.isLocked === 'true';
      const category = parseCategory(req.body?.category);
      const orderCode = sanitizeOrderCodeForR2(req.body?.orderCode);
      const rawRole = typeof req.body?.versionRole === 'string' ? req.body.versionRole.trim() : '';
      const versionRole: 'latest' | 'backup' | 'attachment' =
        rawRole === 'latest' || rawRole === 'backup' ? rawRole : 'attachment';
      const previewMaxPages = Math.max(
        1,
        Math.min(20, Number(req.body?.previewMaxPages) || 2)
      );
      const turnitinScorePage = Math.max(
        1,
        Number(req.body?.turnitinScorePage) || 1
      );
      const originalName = Buffer.from(
        req.file.originalname,
        'latin1'
      ).toString('utf8');
      const mimeType = req.file.mimetype || 'application/octet-stream';
      const targetR2Key = buildR2ObjectKey(
        storedName,
        orderCode || undefined,
        category,
        versionRole
      );

      const meta: StoredFileMeta = {
        fileId,
        storedName,
        originalName,
        mimeType,
        sizeBytes: req.file.size,
        isLocked,
        category,
        previewMaxPages,
        turnitinScorePage,
        uploadedAt: new Date().toISOString(),
        storageProvider: r2Config ? 'cloudflare-r2' : 'local-disk',
        orderCode: orderCode || undefined,
        r2Key: r2Config ? targetR2Key : undefined,
        versionRole,
      };

      try {
        await saveFileBinary(storedName, req.file.buffer, mimeType, targetR2Key);
        await saveFileMeta(meta);
      } catch (err) {
        console.error('File upload storage error:', err);
        const s3Err = err as {
          name?: string;
          Code?: string;
          message?: string;
          $metadata?: { httpStatusCode?: number };
        };
        const errCode = s3Err?.Code || s3Err?.name || '';
        const httpCode = s3Err?.$metadata?.httpStatusCode;
        const r2Diag = r2Config
          ? ` | Host: ${r2Config.endpoint.replace(/^https?:\/\//i, '')} | Bucket: ${r2Config.bucket} | AccessKey: ${r2Config.accessKeyId.length} ký tự (chuẩn 32) | SecretKey: ${r2Config.secretAccessKey.length} ký tự (chuẩn 64)`
          : '';
        const safeDetail = errCode
          ? ` (${errCode}${httpCode ? ` / HTTP ${httpCode}` : ''}${r2Diag})`
          : '';
        res.status(500).json({
          error: r2Config
            ? `Không thể lưu tệp lên Cloudflare R2${safeDetail}. Vui lòng kiểm tra cấu hình Bucket/Key.`
            : 'Không thể lưu tệp lên máy chủ.',
        });
        return;
      }

      res.json({
        fileId,
        fileName: originalName,
        mimeType: meta.mimeType,
        sizeBytes: meta.sizeBytes,
        url: `/api/files/${fileId}`,
        r2Key: meta.r2Key,
        storageProvider: meta.storageProvider,
      });
    }
  );

  // Direct-to-R2 presigned upload URL for files > 4 MB on serverless hosts (Admin or Active Staff)
  app.post('/api/files/presign-upload', requireTeamAuth, async (req, res) => {
    if (!r2Client || !r2Config) {
      res.status(501).json({
        error: 'Cloudflare R2 chưa được cấu hình cho tải lên trực tiếp.',
      });
      return;
    }

    const fileName =
      typeof req.body?.fileName === 'string' ? req.body.fileName.trim() : '';
    const mimeType =
      typeof req.body?.mimeType === 'string' && req.body.mimeType.trim()
        ? req.body.mimeType.trim()
        : 'application/octet-stream';
    const sizeBytes = Number(req.body?.sizeBytes) || 0;
    const category = parseCategory(req.body?.category);
    const orderCode = sanitizeOrderCodeForR2(req.body?.orderCode);
    const rawRole = typeof req.body?.versionRole === 'string' ? req.body.versionRole.trim() : '';
    const versionRole: 'latest' | 'backup' | 'attachment' =
      rawRole === 'latest' || rawRole === 'backup' ? rawRole : 'attachment';

    if (!fileName || !isAllowedUpload(fileName, mimeType)) {
      res.status(400).json({
        error: 'Định dạng tệp không được hỗ trợ vì lý do bảo mật.',
      });
      return;
    }
    if (sizeBytes <= 0 || sizeBytes > 25 * 1024 * 1024) {
      res.status(413).json({
        error: 'Kích thước tệp vượt quá giới hạn 25 MB.',
      });
      return;
    }

    const fileId = `${Date.now()}_${crypto.randomBytes(6).toString('hex')}`;
    const ext = sanitizeExt(fileName);
    const storedName = `${fileId}${ext}`;
    const targetR2Key = buildR2ObjectKey(
      storedName,
      orderCode || undefined,
      category,
      versionRole
    );

    try {
      const command = new PutObjectCommand({
        Bucket: r2Config.bucket,
        Key: targetR2Key,
        ContentType: mimeType,
      });
      const uploadUrl = await getSignedUrl(r2Client, command, {
        expiresIn: 300,
      });

      res.json({
        uploadUrl,
        fileId,
        storedName,
        fileName,
        mimeType,
        sizeBytes,
        r2Key: targetR2Key,
        url: `/api/files/${fileId}`,
      });
    } catch (err) {
      console.error('Presign R2 error:', err);
      res.status(500).json({
        error: 'Không thể tạo liên kết tải lên Cloudflare R2.',
      });
    }
  });

  // Finalize metadata after direct-to-R2 presigned upload succeeds
  app.post('/api/files/confirm-upload', requireTeamAuth, async (req, res) => {
    if (!r2Client || !r2Config) {
      res.status(501).json({ error: 'Cloudflare R2 chưa được cấu hình.' });
      return;
    }

    const fileId =
      typeof req.body?.fileId === 'string' ? req.body.fileId.trim() : '';
    const storedName =
      typeof req.body?.storedName === 'string'
        ? req.body.storedName.trim()
        : '';
    const fileName =
      typeof req.body?.fileName === 'string' ? req.body.fileName.trim() : '';
    const mimeType =
      typeof req.body?.mimeType === 'string' && req.body.mimeType.trim()
        ? req.body.mimeType.trim()
        : 'application/octet-stream';
    const sizeBytes = Number(req.body?.sizeBytes) || 0;
    const category = parseCategory(req.body?.category);
    const orderCode = sanitizeOrderCodeForR2(req.body?.orderCode);
    const rawRole = typeof req.body?.versionRole === 'string' ? req.body.versionRole.trim() : '';
    const versionRole: 'latest' | 'backup' | 'attachment' =
      rawRole === 'latest' || rawRole === 'backup' ? rawRole : 'attachment';
    const explicitR2Key =
      typeof req.body?.r2Key === 'string' && req.body.r2Key.trim()
        ? req.body.r2Key.trim()
        : buildR2ObjectKey(storedName, orderCode || undefined, category, versionRole);

    if (
      !/^[a-zA-Z0-9_]+$/.test(fileId) ||
      !storedName ||
      path.basename(storedName) !== storedName ||
      !fileName
    ) {
      res.status(400).json({ error: 'Thông tin tệp xác nhận không hợp lệ.' });
      return;
    }

    try {
      await r2Client.send(
        new HeadObjectCommand({
          Bucket: r2Config.bucket,
          Key: explicitR2Key,
        })
      );

      const meta: StoredFileMeta = {
        fileId,
        storedName,
        originalName: fileName,
        mimeType,
        sizeBytes,
        isLocked: Boolean(req.body?.isLocked),
        category,
        previewMaxPages: Math.max(
          1,
          Math.min(20, Number(req.body?.previewMaxPages) || 2)
        ),
        turnitinScorePage: Math.max(
          1,
          Number(req.body?.turnitinScorePage) || 1
        ),
        uploadedAt: new Date().toISOString(),
        storageProvider: 'cloudflare-r2',
        orderCode: orderCode || undefined,
        r2Key: explicitR2Key,
        versionRole,
      };

      await saveFileMeta(meta);
      res.json({
        fileId,
        fileName,
        mimeType,
        sizeBytes,
        url: `/api/files/${fileId}`,
        r2Key: explicitR2Key,
        storageProvider: 'cloudflare-r2',
      });
    } catch (err) {
      console.error('Confirm R2 upload error:', err);
      res.status(404).json({
        error: 'Không tìm thấy tệp trên Cloudflare R2 để xác nhận.',
      });
    }
  });

  // Public guest upload for Order Registration Form (brief / rubric attachments -> Cloudflare R2)
  app.post(
    '/api/files/public-inquiry-upload',
    upload.single('file'),
    async (req, res) => {
      if (!req.file) {
        res.status(400).json({ error: 'Không có tệp đề bài nào được gửi lên.' });
        return;
      }

      const originalName = Buffer.from(
        req.file.originalname,
        'latin1'
      ).toString('utf8');
      const mimeType = req.file.mimetype || 'application/octet-stream';

      if (!isAllowedUpload(originalName, mimeType)) {
        res.status(400).json({
          error:
            'Định dạng tệp không được hỗ trợ. Vui lòng chọn PDF, Word, Excel, PowerPoint, ảnh hoặc file nén ZIP.',
        });
        return;
      }

      if (req.file.size > 20 * 1024 * 1024) {
        res.status(413).json({
          error: 'Kích thước mỗi tệp đề bài không được vượt quá 20 MB.',
        });
        return;
      }

      const fileId = `${Date.now()}_${crypto.randomBytes(6).toString('hex')}`;
      const ext = sanitizeExt(originalName);
      const storedName = `${fileId}${ext}`;
      const inquiryTag =
        sanitizeOrderCodeForR2(req.body?.inquiryCode) || 'INQUIRY';
      const targetR2Key = `inquiries/${inquiryTag}/${storedName}`;

      const meta: StoredFileMeta = {
        fileId,
        storedName,
        originalName,
        mimeType,
        sizeBytes: req.file.size,
        isLocked: false,
        category: 'brief',
        previewMaxPages: 20,
        turnitinScorePage: 1,
        uploadedAt: new Date().toISOString(),
        storageProvider: r2Config ? 'cloudflare-r2' : 'local-disk',
        orderCode: inquiryTag,
        r2Key: r2Config ? targetR2Key : undefined,
        versionRole: 'attachment',
      };

      try {
        await saveFileBinary(storedName, req.file.buffer, mimeType, targetR2Key);
        await saveFileMeta(meta);
      } catch (err) {
        console.error('Public inquiry file upload error:', err);
        res.status(500).json({
          error: r2Config
            ? 'Không thể lưu tệp đề bài lên Cloudflare R2. Vui lòng thử lại.'
            : 'Không thể lưu tệp đề bài lên máy chủ.',
        });
        return;
      }

      res.json({
        fileId,
        fileName: originalName,
        mimeType: meta.mimeType,
        sizeBytes: meta.sizeBytes,
        url: `/api/files/${fileId}`,
        r2Key: meta.r2Key,
        storageProvider: meta.storageProvider,
      });
    }
  );

  // Public guest direct-to-R2 presigned upload (for brief files > 4.5 MB on Vercel, up to 20 MB)
  app.post('/api/files/public-inquiry-presign', async (req, res) => {
    if (!r2Client || !r2Config) {
      res.status(501).json({
        error: 'Cloudflare R2 chưa được cấu hình cho tải lên trực tiếp.',
      });
      return;
    }

    const fileName =
      typeof req.body?.fileName === 'string' ? req.body.fileName.trim() : '';
    const mimeType =
      typeof req.body?.mimeType === 'string' && req.body.mimeType.trim()
        ? req.body.mimeType.trim()
        : 'application/octet-stream';
    const sizeBytes = Number(req.body?.sizeBytes) || 0;
    const inquiryTag =
      sanitizeOrderCodeForR2(req.body?.inquiryCode) || 'INQUIRY';

    if (!fileName || !isAllowedUpload(fileName, mimeType)) {
      res.status(400).json({
        error: 'Định dạng tệp đề bài không được hỗ trợ.',
      });
      return;
    }
    if (sizeBytes <= 0 || sizeBytes > 20 * 1024 * 1024) {
      res.status(413).json({
        error: 'Kích thước tệp vượt quá giới hạn 20 MB.',
      });
      return;
    }

    const fileId = `${Date.now()}_${crypto.randomBytes(6).toString('hex')}`;
    const ext = sanitizeExt(fileName);
    const storedName = `${fileId}${ext}`;
    const targetR2Key = `inquiries/${inquiryTag}/${storedName}`;

    try {
      const command = new PutObjectCommand({
        Bucket: r2Config.bucket,
        Key: targetR2Key,
        ContentType: mimeType,
      });
      const uploadUrl = await getSignedUrl(r2Client, command, {
        expiresIn: 300,
      });
      res.json({
        uploadUrl,
        fileId,
        storedName,
        fileName,
        mimeType,
        sizeBytes,
        r2Key: targetR2Key,
        url: `/api/files/${fileId}`,
      });
    } catch (err) {
      console.error('Public inquiry presign R2 error:', err);
      res.status(500).json({
        error: 'Không thể tạo liên kết tải lên Cloudflare R2.',
      });
    }
  });

  app.post('/api/files/public-inquiry-confirm', async (req, res) => {
    if (!r2Client || !r2Config) {
      res.status(501).json({ error: 'Cloudflare R2 chưa được cấu hình.' });
      return;
    }

    const fileId =
      typeof req.body?.fileId === 'string' ? req.body.fileId.trim() : '';
    const storedName =
      typeof req.body?.storedName === 'string'
        ? req.body.storedName.trim()
        : '';
    const fileName =
      typeof req.body?.fileName === 'string' ? req.body.fileName.trim() : '';
    const mimeType =
      typeof req.body?.mimeType === 'string' && req.body.mimeType.trim()
        ? req.body.mimeType.trim()
        : 'application/octet-stream';
    const sizeBytes = Number(req.body?.sizeBytes) || 0;
    const inquiryTag =
      sanitizeOrderCodeForR2(req.body?.inquiryCode) || 'INQUIRY';
    const explicitR2Key =
      typeof req.body?.r2Key === 'string' &&
      req.body.r2Key.trim().startsWith('inquiries/')
        ? req.body.r2Key.trim()
        : `inquiries/${inquiryTag}/${storedName}`;

    if (
      !/^[a-zA-Z0-9_]+$/.test(fileId) ||
      !storedName ||
      path.basename(storedName) !== storedName ||
      !fileName
    ) {
      res.status(400).json({ error: 'Thông tin tệp xác nhận không hợp lệ.' });
      return;
    }

    try {
      await r2Client.send(
        new HeadObjectCommand({
          Bucket: r2Config.bucket,
          Key: explicitR2Key,
        })
      );

      const meta: StoredFileMeta = {
        fileId,
        storedName,
        originalName: fileName,
        mimeType,
        sizeBytes,
        isLocked: false,
        category: 'brief',
        previewMaxPages: 20,
        turnitinScorePage: 1,
        uploadedAt: new Date().toISOString(),
        storageProvider: 'cloudflare-r2',
        orderCode: inquiryTag,
        r2Key: explicitR2Key,
        versionRole: 'attachment',
      };

      await saveFileMeta(meta);
      res.json({
        fileId,
        fileName,
        mimeType,
        sizeBytes,
        url: `/api/files/${fileId}`,
        r2Key: explicitR2Key,
        storageProvider: 'cloudflare-r2',
      });
    } catch (err) {
      console.error('Public inquiry confirm R2 error:', err);
      res.status(404).json({
        error: 'Không tìm thấy tệp trên Cloudflare R2 để xác nhận.',
      });
    }
  });

  // Move a previously active deliverable to orders/<orderCode>/backup/ on R2
  app.post('/api/files/:fileId/move-backup', requireTeamAuth, async (req, res) => {
    const { fileId } = req.params;
    if (!/^[a-zA-Z0-9_]+$/.test(fileId)) {
      res.status(400).json({ error: 'Invalid fileId' });
      return;
    }
    const orderCode = sanitizeOrderCodeForR2(req.body?.orderCode);
    const updated = await moveFileToBackupStorage(fileId, orderCode);
    if (!updated) {
      res.status(404).json({ error: 'Không tìm thấy tệp để chuyển sang backup.' });
      return;
    }
    res.json({
      ok: true,
      fileId: updated.fileId,
      r2Key: updated.r2Key,
      versionRole: updated.versionRole,
    });
  });

  // Sync payment-lock and preview window metadata from Team UI
  app.post('/api/files/:fileId/lock', requireTeamAuth, async (req, res) => {
    const { fileId } = req.params;
    if (!/^[a-zA-Z0-9_]+$/.test(fileId)) {
      res.status(400).json({ error: 'Invalid fileId' });
      return;
    }

    const meta = await getFileMeta(fileId);
    if (!meta) {
      res.status(404).json({ error: 'File metadata not found' });
      return;
    }

    const teamAuth = res.locals.teamAuth as VerifiedTeamResult | undefined;
    const nextLocked = Boolean(req.body?.isLocked);
    if (!teamAuth?.isAdmin && meta.isLocked && !nextLocked) {
      res.status(403).json({
        error: 'Chỉ Admin mới có quyền mở khóa tải xuống cho tệp đã khóa thanh toán.',
      });
      return;
    }

    const updated: StoredFileMeta = {
      ...meta,
      isLocked: nextLocked,
      category: req.body?.category
        ? parseCategory(req.body.category)
        : meta.category,
      previewMaxPages:
        typeof req.body?.previewMaxPages === 'number'
          ? Math.max(1, Math.min(20, req.body.previewMaxPages))
          : meta.previewMaxPages,
      turnitinScorePage:
        typeof req.body?.turnitinScorePage === 'number'
          ? Math.max(1, req.body.turnitinScorePage)
          : meta.turnitinScorePage,
    };

    await saveFileMeta(updated);
    res.json({ ok: true, fileId, isLocked: updated.isLocked });
  });

  // Server-enforced secure .DOCX preview (extracts formatted A4 pages via JSZip; trims to first N pages when payment-locked)
  app.get('/api/files/:fileId/docx-preview', async (req, res) => {
    const { fileId } = req.params;
    if (!/^[a-zA-Z0-9_]+$/.test(fileId)) {
      res.status(400).json({ error: 'Invalid fileId' });
      return;
    }

    const meta = await getFileMeta(fileId);
    if (!meta) {
      res.status(404).json({ error: 'File not found' });
      return;
    }

    const isDocx =
      meta.mimeType.includes('wordprocessingml') ||
      meta.originalName.toLowerCase().endsWith('.docx');
    if (!isDocx) {
      res.status(400).json({ error: 'Tệp này không phải định dạng Word (.docx).' });
      return;
    }

    const fileBuffer = await getFileBinary(meta);
    if (!fileBuffer) {
      res.status(404).json({ error: 'Không tìm thấy tệp trên bộ nhớ lưu trữ.' });
      return;
    }

    const teamAuth = await verifyTeamBearerToken(req.headers.authorization);
    const isTeamAuthorized = teamAuth.authorized;

    try {
      const zip = await JSZip.loadAsync(fileBuffer);
      const docXmlFile = zip.file('word/document.xml');
      if (!docXmlFile) {
        res.status(422).json({ error: 'Tệp Word (.docx) không hợp lệ.' });
        return;
      }
      const xml = await docXmlFile.async('string');

      const decodeXml = (s: string) =>
        s
          .replace(/&amp;/g, '&')
          .replace(/&lt;/g, '<')
          .replace(/&gt;/g, '>')
          .replace(/&quot;/g, '"')
          .replace(/&apos;/g, "'")
          .replace(/&#(\d+);/g, (_m, n) => String.fromCharCode(Number(n)));

      type PreviewRun = {
        text: string;
        bold?: boolean;
        italic?: boolean;
        underline?: boolean;
        color?: string;
      };

      type PreviewBlock = {
        text: string;
        runs?: PreviewRun[];
        kind: 'h1' | 'h2' | 'h3' | 'toc' | 'p';
        leftText?: string;
        rightText?: string;
        align?: 'left' | 'center' | 'right' | 'justify';
        bold?: boolean;
        fontSizePt?: number;
        indentLeftPx?: number;
        firstLineIndentPx?: number;
        spaceBeforePx?: number;
        spaceAfterPx?: number;
        hasBottomBorder?: boolean;
      };

      // Detect document default font family from styles.xml or document.xml
      const stylesXml = (await zip.file('word/styles.xml')?.async('string')) || '';
      const fontMatch =
        stylesXml.match(/<w:rFonts\b[^>]*w:ascii="([^"]+)"/i) ||
        xml.match(/<w:rFonts\b[^>]*w:ascii="([^"]+)"/i);
      const defaultFontFamily = fontMatch?.[1] || 'Times New Roman';
      const hasPageBorder = /<w:pgBorders\b/i.test(xml);

      const pages: PreviewBlock[][] = [[]];
      let currentPageWords = 0;
      let totalWords = 0;

      const pMatches = xml.match(/<w:p\b[\s\S]*?<\/w:p>/g) || [];
      for (const pXml of pMatches) {
        const hasPageBreakBefore =
          /<w:pageBreakBefore\b/i.test(pXml) ||
          /<w:br\b[^>]*w:type="page"/i.test(pXml);

        if (hasPageBreakBefore && pages[pages.length - 1].length > 0) {
          pages.push([]);
          currentPageWords = 0;
        }

        const pPrMatch = pXml.match(/<w:pPr\b[\s\S]*?<\/w:pPr>/);
        const pPr = pPrMatch?.[0] || '';

        const styleMatch = pPr.match(/<w:pStyle\b[^>]*w:val="([^"]+)"/i);
        const styleVal = (styleMatch?.[1] || '').toLowerCase();
        const alignMatch = pPr.match(/<w:jc\b[^>]*w:val="([^"]+)"/i);
        const rawAlign = (alignMatch?.[1] || '').toLowerCase();
        const align: PreviewBlock['align'] =
          rawAlign === 'center'
            ? 'center'
            : rawAlign === 'right'
            ? 'right'
            : rawAlign === 'both' || rawAlign === 'justify'
            ? 'justify'
            : 'left';

        const indMatch = pPr.match(/<w:ind\b[^>]*>/i)?.[0] || '';
        const indLeftTwips = Number(indMatch.match(/w:left="(\d+)"/i)?.[1] || 0);
        const indFirstTwips = Number(indMatch.match(/w:firstLine="(\d+)"/i)?.[1] || 0);
        const indentLeftPx = indLeftTwips > 0 ? Math.min(72, Math.round(indLeftTwips / 15)) : 0;
        const firstLineIndentPx =
          indFirstTwips > 0 ? Math.min(48, Math.round(indFirstTwips / 15)) : 0;

        const spacingMatch = pPr.match(/<w:spacing\b[^>]*>/i)?.[0] || '';
        const beforeTwips = Number(spacingMatch.match(/w:before="(\d+)"/i)?.[1] || 0);
        const afterTwips = Number(spacingMatch.match(/w:after="(\d+)"/i)?.[1] || 0);
        const spaceBeforePx = beforeTwips > 0 ? Math.min(28, Math.round(beforeTwips / 20)) : 0;
        const spaceAfterPx = afterTwips > 0 ? Math.min(24, Math.round(afterTwips / 20)) : 0;
        const hasBottomBorder = /<w:bottom\b/i.test(pPr);

        // Parse runs (<w:r>) preserving tabs, bold, italic, underline, font size, and color
        const runMatches = pXml.match(/<w:r\b[\s\S]*?<\/w:r>/g) || [];
        const runs: PreviewRun[] = [];
        let hasTab = false;
        let leftParts: string[] = [];
        let rightParts: string[] = [];
        let maxRunSizeHalfPt = 0;
        let allBold = true;
        let hasTextRun = false;

        for (const rXml of runMatches) {
          const rPr = rXml.match(/<w:rPr\b[\s\S]*?<\/w:rPr>/)?.[0] || '';
          const rBold = /<w:b(?:\s|\/|>)/i.test(rPr) && !/<w:b\s+w:val="0"/i.test(rPr);
          const rItalic = /<w:i(?:\s|\/|>)/i.test(rPr) && !/<w:i\s+w:val="0"/i.test(rPr);
          const rUnderline =
            /<w:u\b/i.test(rPr) && !/<w:u\b[^>]*w:val="none"/i.test(rPr);
          const rColorRaw = rPr.match(/<w:color\b[^>]*w:val="([0-9a-fA-F]{6})"/i)?.[1];
          const rColor =
            rColorRaw && rColorRaw.toLowerCase() !== '000000'
              ? `#${rColorRaw}`
              : undefined;
          const szVal = Number(rPr.match(/<w:sz\b[^>]*w:val="(\d+)"/i)?.[1] || 0);
          if (szVal > maxRunSizeHalfPt) maxRunSizeHalfPt = szVal;

          if (/<w:tab\b/i.test(rXml)) {
            hasTab = true;
          }

          const tMatches = rXml.match(/<w:t\b[^>]*>([\s\S]*?)<\/w:t>/g) || [];
          const runText = tMatches
            .map((t) => decodeXml(t.replace(/<[^>]+>/g, '')))
            .join('');

          if (!runText) continue;
          hasTextRun = true;
          if (!rBold && runText.trim()) allBold = false;

          if (hasTab) {
            rightParts.push(runText);
          } else {
            leftParts.push(runText);
          }

          runs.push({
            text: runText,
            bold: rBold || undefined,
            italic: rItalic || undefined,
            underline: rUnderline || undefined,
            color: rColor,
          });
        }

        const rawText = runs
          .map((r) => r.text)
          .join('')
          .replace(/\s+/g, ' ')
          .trim();

        if (!rawText && !hasBottomBorder) continue;

        const leftText = leftParts.join('').replace(/\s+/g, ' ').trim();
        const rightText = rightParts.join('').replace(/\s+/g, ' ').trim();
        const isTocRow =
          hasTab &&
          Boolean(leftText) &&
          Boolean(rightText) &&
          /^\d{1,3}$/.test(rightText);

        let kind: PreviewBlock['kind'] = 'p';
        if (isTocRow) {
          kind = 'toc';
        } else if (
          styleVal.includes('heading1') ||
          styleVal === 'title' ||
          styleVal === '1'
        ) {
          kind = 'h1';
        } else if (styleVal.includes('heading2') || styleVal === '2') {
          kind = 'h2';
        } else if (styleVal.includes('heading3') || styleVal === '3') {
          kind = 'h3';
        }

        const fontSizePt =
          maxRunSizeHalfPt > 0 ? Math.round(maxRunSizeHalfPt / 2) : undefined;
        const words = rawText.split(/\s+/).filter(Boolean).length;
        totalWords += words;

        // Auto-paginate around ~360 words per A4 page if no explicit page break
        if (currentPageWords + words > 380 && pages[pages.length - 1].length > 0) {
          pages.push([]);
          currentPageWords = 0;
        }

        pages[pages.length - 1].push({
          text: rawText,
          runs: runs.length > 0 ? runs : undefined,
          kind,
          leftText: isTocRow ? leftText : undefined,
          rightText: isTocRow ? rightText : undefined,
          align,
          bold: hasTextRun && allBold,
          fontSizePt,
          indentLeftPx: indentLeftPx || undefined,
          firstLineIndentPx: firstLineIndentPx || undefined,
          spaceBeforePx: spaceBeforePx || undefined,
          spaceAfterPx: spaceAfterPx || undefined,
          hasBottomBorder: hasBottomBorder || undefined,
        });
        currentPageWords += words;
      }

      const nonEmptyPages = pages.filter((pg) => pg.length > 0);
      const totalPages = Math.max(1, nonEmptyPages.length);
      const paymentConfirmed = await isOrderPaymentConfirmed(meta.orderCode);
      const isLockedForViewer =
        !isTeamAuthorized && meta.isLocked && !paymentConfirmed;
      // Show 3 clear pages by default (Cover + TOC + first body page) when payment-locked
      const clearPageLimit = isLockedForViewer
        ? Math.max(3, meta.previewMaxPages || 3)
        : totalPages;
      const hiddenPagesCount = Math.max(0, totalPages - clearPageLimit);

      // Server-side irreversible text masking for locked blurred pages so DevTools cannot reveal real content
      const maskLockedText = (input: string): string => {
        const glyphs = 'aeiounrstlcdmpbg';
        let idx = 0;
        return input.replace(/[A-Za-zÀ-ỹ0-9]/g, (ch) => {
          idx += 1;
          const rep = glyphs[(idx * 7 + ch.charCodeAt(0)) % glyphs.length];
          return ch === ch.toUpperCase() && ch !== ch.toLowerCase()
            ? rep.toUpperCase()
            : rep;
        });
      };

      const responsePages = nonEmptyPages.map((pg, pageIdx) => {
        const blurred = isLockedForViewer && pageIdx >= clearPageLimit;
        if (!blurred) {
          return { pageNumber: pageIdx + 1, blurred: false, blocks: pg };
        }
        return {
          pageNumber: pageIdx + 1,
          blurred: true,
          blocks: pg.map((b) => ({
            ...b,
            text: maskLockedText(b.text),
            leftText: b.leftText ? maskLockedText(b.leftText) : undefined,
            rightText: b.rightText,
            runs: b.runs
              ? b.runs.map((r) => ({ ...r, text: maskLockedText(r.text) }))
              : undefined,
          })),
        };
      });

      res.setHeader('Cache-Control', 'private, no-store');
      res.json({
        fileName: meta.originalName,
        defaultFontFamily,
        hasPageBorder,
        totalPages,
        totalWords,
        isLocked: isLockedForViewer,
        previewLimit: clearPageLimit,
        hiddenPagesCount,
        pages: responsePages,
      });
    } catch (err) {
      console.error('DOCX preview parse error:', err);
      res.status(500).json({ error: 'Không thể tạo bản xem trước cho tệp Word này.' });
    }
  });

  // Serve file with server-enforced payment lock & Turnitin page-window trimming
  app.get('/api/files/:fileId', async (req, res) => {
    const { fileId } = req.params;
    if (!/^[a-zA-Z0-9_]+$/.test(fileId)) {
      res.status(400).json({ error: 'Invalid fileId' });
      return;
    }

    const meta = await getFileMeta(fileId);
    if (!meta) {
      res.status(404).json({ error: 'File not found' });
      return;
    }

    const fileBuffer = await getFileBinary(meta);
    if (!fileBuffer) {
      res.status(404).json({ error: 'File missing on storage' });
      return;
    }

    const teamAuth = await verifyTeamBearerToken(req.headers.authorization);
    const isTeamAuthorized = teamAuth.authorized;
    const wantDownload = req.query.download === '1';
    const isPdf =
      meta.mimeType.includes('pdf') ||
      meta.originalName.toLowerCase().endsWith('.pdf');
    const isImage =
      meta.mimeType.toLowerCase().startsWith('image/') ||
      /\.(png|jpe?g|webp|gif)$/i.test(meta.originalName);

    res.setHeader('X-Content-Type-Options', 'nosniff');
    const safeName = encodeURIComponent(meta.originalName);

    if (!isTeamAuthorized) {
      const paymentConfirmed = await isOrderPaymentConfirmed(meta.orderCode);
      const effectiveLocked = meta.isLocked && !paymentConfirmed;

      if (wantDownload && effectiveLocked) {
        res.status(403).json({
          error:
            'Tài liệu đang được khóa tải xuống cho đến khi hoàn tất thanh toán.',
        });
        return;
      }

      if (effectiveLocked && !isPdf && !isImage) {
        res.status(403).json({
          error:
            'Tài liệu đang khóa tải xuống; chỉ hỗ trợ xem trước PDF, DOCX hoặc Ảnh Poster.',
        });
        return;
      }

      if (isPdf && (effectiveLocked || meta.category === 'turnitin')) {
        let pageCap = Number.MAX_SAFE_INTEGER;
        if (meta.category === 'turnitin') {
          pageCap = Math.min(
            pageCap,
            Math.max(1, meta.turnitinScorePage || 1) + 2
          );
        }
        if (effectiveLocked) {
          pageCap = Math.min(pageCap, Math.max(1, meta.previewMaxPages || 2));
        }

        try {
          const trimmed = await buildTrimmedPdfBuffer(fileBuffer, pageCap);
          res.setHeader('Content-Type', 'application/pdf');
          res.setHeader('X-Original-Pages', String(trimmed.originalPages));
          res.setHeader('X-Preview-Limit', String(trimmed.servedPages));
          res.setHeader(
            'Access-Control-Expose-Headers',
            'X-Original-Pages, X-Preview-Limit'
          );
          const disposition = wantDownload ? 'attachment' : 'inline';
          res.setHeader(
            'Content-Disposition',
            `${disposition}; filename*=UTF-8''${safeName}`
          );
          res.send(Buffer.from(trimmed.bytes));
          return;
        } catch {
          res.status(500).json({ error: 'Không thể xử lý bản xem trước PDF.' });
          return;
        }
      }
    }

    const canInline =
      !wantDownload && INLINE_SAFE_MIMES.has(meta.mimeType.toLowerCase());
    res.setHeader('Content-Type', meta.mimeType);
    res.setHeader(
      'Content-Disposition',
      `${canInline ? 'inline' : 'attachment'}; filename*=UTF-8''${safeName}`
    );
    res.send(fileBuffer);
  });

  // Delete stored file (Admin always allowed; Active Staff cannot delete payment-locked files)
  app.delete('/api/files/:fileId', requireTeamAuth, async (req, res) => {
    const { fileId } = req.params;
    if (!/^[a-zA-Z0-9_]+$/.test(fileId)) {
      res.status(400).json({ error: 'Invalid fileId' });
      return;
    }

    const existingMeta = await getFileMeta(fileId);
    const teamAuth = res.locals.teamAuth as VerifiedTeamResult | undefined;
    if (!teamAuth?.isAdmin && existingMeta?.isLocked) {
      res
        .status(403)
        .json({ error: 'Chỉ Admin mới có quyền xóa tệp đang khóa thanh toán.' });
      return;
    }

    await deleteFileAndMeta(fileId);
    res.json({ ok: true });
  });

  // Server-only AI Secret Key Vault status & update endpoints (Zero secret exposure to frontend)
  app.get('/api/ai/keys/status', requireTeamAuth, async (req, res) => {
    const configured = await getConfiguredAiProvidersStatus(req);
    res.json({ ok: true, configured });
  });

  app.post('/api/ai/keys', requireTeamAuth, async (req, res) => {
    try {
      const allowedProviders: AiProviderKeyName[] = [
        'perplexity',
        'gemini',
        'openai',
        'anthropic',
        'custom_openai',
      ];
      const current = await getStoredAiProviderSecrets(req);
      const next: StoredAiProviderSecrets = { ...current };

      if (
        typeof req.body?.provider === 'string' &&
        allowedProviders.includes(req.body.provider as AiProviderKeyName)
      ) {
        const p = req.body.provider as AiProviderKeyName;
        const val =
          typeof req.body?.apiKey === 'string' ? req.body.apiKey.trim() : '';
        if (req.body?.clear === true) {
          delete next[p];
        } else if (val) {
          next[p] = val;
        }
      }

      if (req.body?.keys && typeof req.body.keys === 'object') {
        for (const p of allowedProviders) {
          const val = (req.body.keys as Record<string, unknown>)[p];
          if (typeof val === 'string' && val.trim()) {
            next[p] = val.trim();
          }
        }
      }

      const vaultSeal = await saveStoredAiProviderSecrets(next, res);
      const configured = await getConfiguredAiProvidersStatus(req);
      res.json({ ok: true, configured, vaultSeal });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error:
          err instanceof Error
            ? `Lỗi lưu API Key vào Server Vault: ${err.message}`
            : 'Không thể lưu API Key vào kho bảo mật Server.',
      });
    }
  });

  // Perplexity Orchestrator API: Tier-Aware Model Catalog & Allowlist (GET /orchestrator/v1/models)
  const handlePerplexityModelsCatalog = async (req: Request, res: Response) => {
    const rawKey =
      typeof req.body?.apiKey === 'string' ? req.body.apiKey.trim() : '';
    if (rawKey) {
      const current = await getStoredAiProviderSecrets(req);
      await saveStoredAiProviderSecrets({ ...current, perplexity: rawKey }, res);
    }
    const apiKey = await resolveServerAiProviderKey('perplexity', rawKey, req);
    const serverKeyConfigured = Boolean(apiKey);

    if (!apiKey) {
      res.status(400).json({
        ok: false,
        serverKeyConfigured: false,
        error:
          'Chưa cấu hình Perplexity API Key trên máy chủ. Hãy nhập Perplexity API Key trong Cài đặt AI để lưu vào kho bảo mật Server.',
      });
      return;
    }

    try {
      const resp = await fetch('https://api.perplexity.ai/orchestrator/v1/models', {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          Accept: 'application/json',
        },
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
        res.status(resp.status).json({
          ok: false,
          serverKeyConfigured,
          error:
            errObj?.message ||
            `Không thể tải danh sách model từ Perplexity Orchestrator (HTTP ${resp.status}).`,
        });
        return;
      }

      const rawList = Array.isArray(data.data)
        ? data.data
        : Array.isArray(data.models)
        ? data.models
        : [];
      const models = rawList
        .map((item: unknown) => {
          if (typeof item === 'string') return { id: item };
          if (item && typeof item === 'object' && 'id' in item) {
            const obj = item as { id?: unknown; owned_by?: unknown; name?: unknown };
            if (typeof obj.id === 'string' && obj.id.trim()) {
              return {
                id: obj.id.trim(),
                owned_by: typeof obj.owned_by === 'string' ? obj.owned_by : undefined,
                name: typeof obj.name === 'string' ? obj.name : undefined,
              };
            }
          }
          return null;
        })
        .filter(
          (m): m is { id: string; owned_by?: string; name?: string } => Boolean(m)
        );

      res.json({
        ok: true,
        serverKeyConfigured,
        count: models.length,
        models,
      });
    } catch (err) {
      res.status(502).json({
        ok: false,
        serverKeyConfigured,
        error:
          err instanceof Error
            ? `Lỗi kết nối tới Perplexity Orchestrator: ${err.message}`
            : 'Không thể kết nối tới Perplexity Orchestrator.',
      });
    }
  };

  app.get('/api/ai/perplexity/models', requireTeamAuth, handlePerplexityModelsCatalog);
  app.post('/api/ai/perplexity/models', requireTeamAuth, handlePerplexityModelsCatalog);

  const PERPLEXITY_AGENT_PRESETS = new Set([
    'fast-search',
    'pro-search',
    'deep-research',
    'advanced-deep-research',
    'low',
    'medium',
    'high',
  ]);

  async function invokePerplexityAgentApi(params: {
    apiKey: string;
    modelOrPreset: string;
    input: string;
    instructions?: string;
    temperature?: number;
    previousResponseId?: string;
    enableWebSearch?: boolean;
    tools?: Array<{ type: 'web_search' | 'fetch_url' }>;
    responseFormat?: unknown;
  }) {
    const trimmedTarget = (params.modelOrPreset || 'pro-search')
      .trim()
      .replace(/^preset:/i, '');
    const isPreset = PERPLEXITY_AGENT_PRESETS.has(trimmedTarget.toLowerCase());

    const reqPayload: Record<string, unknown> = {
      input: params.input,
    };

    if (params.instructions?.trim()) {
      reqPayload.instructions = params.instructions.trim();
    }
    if (typeof params.temperature === 'number') {
      reqPayload.temperature = params.temperature;
    }
    if (params.previousResponseId?.trim()) {
      reqPayload.previous_response_id = params.previousResponseId.trim();
    }
    if (params.responseFormat && typeof params.responseFormat === 'object') {
      reqPayload.response_format = params.responseFormat;
    }

    if (isPreset) {
      reqPayload.preset = trimmedTarget.toLowerCase();
      if (Array.isArray(params.tools) && params.tools.length > 0) {
        reqPayload.tools = params.tools;
      }
    } else {
      reqPayload.model = trimmedTarget;
      if (Array.isArray(params.tools) && params.tools.length > 0) {
        reqPayload.tools = params.tools;
      } else if (params.enableWebSearch !== false) {
        reqPayload.tools = [{ type: 'web_search' as const }];
      }
    }

    let response: {
      id?: string;
      model?: string;
      output_text?: string;
      output?: unknown[];
      usage?: unknown;
    };

    try {
      const mod = await import('@perplexity-ai/perplexity_ai');
      const PerplexityCtor = mod.default || (mod as unknown as { Perplexity?: typeof mod.default }).Perplexity;
      if (!PerplexityCtor) {
        throw new Error('Perplexity SDK constructor unavailable');
      }
      const client = new PerplexityCtor({
        apiKey: params.apiKey,
        maxRetries: 2,
      });
      response = (await client.responses.create({
        ...reqPayload,
        stream: false,
      } as Parameters<typeof client.responses.create>[0])) as typeof response;
    } catch (sdkLoadErr) {
      // Fallback to direct Perplexity Agent API HTTP endpoint if ESM/CJS dynamic load fails
      if (
        typeof (sdkLoadErr as { status?: number })?.status === 'number' &&
        (sdkLoadErr as { status: number }).status >= 400
      ) {
        throw sdkLoadErr;
      }
      const httpResp = await fetch('https://api.perplexity.ai/v1/agent', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${params.apiKey}`,
        },
        body: JSON.stringify({ ...reqPayload, stream: false }),
      });
      const rawJson = (await httpResp.json().catch(() => ({}))) as Record<string, unknown>;
      if (!httpResp.ok) {
        const errObj = rawJson.error as { message?: string } | undefined;
        const err = new Error(
          errObj?.message || `Perplexity Agent API HTTP ${httpResp.status}`
        ) as Error & { status?: number };
        err.status = httpResp.status;
        throw err;
      }
      response = rawJson as typeof response;
    }

    const outputItems = Array.isArray(response.output) ? response.output : [];
    const searchResults: unknown[] = [];
    const annotations: unknown[] = [];

    for (const item of outputItems) {
      if (!item || typeof item !== 'object') continue;
      const typed = item as {
        type?: string;
        results?: unknown[];
        content?: Array<{ type?: string; text?: string; annotations?: unknown[] }>;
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

    const outputText = (response.output_text || '')
      .replace(/<think>[\s\S]*?<\/think>/gi, '')
      .trim();

    return {
      id: response.id,
      model: response.model || trimmedTarget,
      output_text: outputText,
      output: outputItems,
      search_results: searchResults,
      annotations,
      usage: response.usage,
    };
  }

  // Dedicated Perplexity Agent API endpoint (POST /v1/agent via official @perplexity-ai/perplexity_ai SDK)
  app.post('/api/ai/perplexity/agent', requireTeamAuth, async (req, res) => {
    const rawApiKey =
      typeof req.body?.apiKey === 'string' ? req.body.apiKey.trim() : '';
    if (rawApiKey) {
      const current = await getStoredAiProviderSecrets(req);
      await saveStoredAiProviderSecrets({ ...current, perplexity: rawApiKey }, res);
    }
    const apiKey = await resolveServerAiProviderKey('perplexity', rawApiKey, req);
    if (!apiKey) {
      res.status(400).json({
        ok: false,
        error:
          'Chưa cấu hình PERPLEXITY_API_KEY trên Server Vault. Hãy nhập Perplexity API Key trong Cài đặt AI.',
      });
      return;
    }

    const input =
      typeof req.body?.input === 'string'
        ? req.body.input.trim()
        : typeof req.body?.userPrompt === 'string'
        ? req.body.userPrompt.trim()
        : '';
    if (!input) {
      res.status(400).json({ ok: false, error: 'Trường input không được để trống.' });
      return;
    }

    const modelOrPreset =
      typeof req.body?.preset === 'string' && req.body.preset.trim()
        ? req.body.preset.trim()
        : typeof req.body?.model === 'string' && req.body.model.trim()
        ? req.body.model.trim()
        : 'pro-search';

    try {
      const result = await invokePerplexityAgentApi({
        apiKey,
        modelOrPreset,
        input,
        instructions:
          typeof req.body?.instructions === 'string'
            ? req.body.instructions
            : typeof req.body?.systemPrompt === 'string'
            ? req.body.systemPrompt
            : undefined,
        temperature:
          typeof req.body?.temperature === 'number'
            ? req.body.temperature
            : undefined,
        previousResponseId:
          typeof req.body?.previous_response_id === 'string'
            ? req.body.previous_response_id
            : undefined,
        enableWebSearch: req.body?.enableWebSearch !== false,
        tools: Array.isArray(req.body?.tools) ? req.body.tools : undefined,
        responseFormat: req.body?.response_format,
      });

      res.json({
        ok: true,
        ...result,
      });
    } catch (err) {
      const status =
        typeof (err as { status?: number })?.status === 'number'
          ? (err as { status: number }).status
          : 502;
      res.status(status).json({
        ok: false,
        error:
          err instanceof Error
            ? `Perplexity Agent API lỗi: ${err.message}`
            : 'Không thể gọi Perplexity Agent API.',
      });
    }
  });

  // Multi-Provider AI Chatbot Proxy (Perplexity Agent API / Orchestrator, Gemini, OpenAI, Anthropic Claude, Custom OpenAI-Compatible)
  app.post('/api/ai/generate', requireTeamAuth, async (req, res) => {
    const provider =
      typeof req.body?.provider === 'string' ? req.body.provider.trim() : 'perplexity';
    const rawApiKey =
      typeof req.body?.apiKey === 'string' ? req.body.apiKey.trim() : '';
    if (rawApiKey) {
      const current = await getStoredAiProviderSecrets(req);
      await saveStoredAiProviderSecrets(
        {
          ...current,
          [provider as AiProviderKeyName]: rawApiKey,
        },
        res
      );
    }
    const apiKey = await resolveServerAiProviderKey(provider, rawApiKey, req);
    const model =
      typeof req.body?.model === 'string' && req.body.model.trim()
        ? req.body.model.trim()
        : provider === 'perplexity'
        ? 'pro-search'
        : provider === 'openai'
        ? 'gpt-4o'
        : provider === 'anthropic'
        ? 'claude-3-5-sonnet-latest'
        : 'gemini-2.5-flash';
    const baseUrl =
      typeof req.body?.baseUrl === 'string' ? req.body.baseUrl.trim() : '';
    const schema =
      typeof req.body?.schema === 'string' ? req.body.schema.trim() : '';
    const systemPrompt =
      typeof req.body?.systemPrompt === 'string' ? req.body.systemPrompt : '';
    const userPrompt =
      typeof req.body?.userPrompt === 'string' ? req.body.userPrompt : '';
    const temperature =
      typeof req.body?.temperature === 'number'
        ? Math.max(0, Math.min(1.5, req.body.temperature))
        : 0.4;

    if (!apiKey) {
      res.status(400).json({
        error:
          'Vui lòng nhập API Key của Chatbot trong phần Cài đặt AI trước khi chạy.',
      });
      return;
    }

    if (!userPrompt.trim()) {
      res.status(400).json({ error: 'Nội dung yêu cầu (prompt) không được để trống.' });
      return;
    }

    try {
      if (provider === 'gemini') {
        const cleanBase = (
          baseUrl || 'https://generativelanguage.googleapis.com/v1beta'
        ).replace(/\/+$/, '');
        const url = `${cleanBase}/models/${encodeURIComponent(
          model
        )}:generateContent?key=${encodeURIComponent(apiKey)}`;

        const payload: Record<string, unknown> = {
          contents: [
            {
              role: 'user',
              parts: [{ text: userPrompt }],
            },
          ],
          generationConfig: {
            temperature,
          },
        };
        if (systemPrompt.trim()) {
          payload.systemInstruction = {
            parts: [{ text: systemPrompt }],
          };
        }

        const resp = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        const data = (await resp.json().catch(() => ({}))) as Record<string, unknown>;
        if (!resp.ok) {
          const errObj = data.error as { message?: string } | undefined;
          res.status(resp.status).json({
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

        res.json({ text, model, provider });
        return;
      }

      const fetchWithRetryAfter = async (
        targetUrl: string,
        init: RequestInit
      ): Promise<{ resp: globalThis.Response; retryAfterHeader: string | null }> => {
        let resp = await fetch(targetUrl, init);
        let retryAfterHeader = resp.headers.get('retry-after');
        if (resp.status === 429 && retryAfterHeader) {
          const parsedSec = Number(retryAfterHeader);
          const waitSec =
            Number.isFinite(parsedSec) && parsedSec > 0
              ? parsedSec
              : Math.max(
                  0,
                  Math.ceil((Date.parse(retryAfterHeader) - Date.now()) / 1000)
                );
          if (waitSec > 0 && waitSec <= 10) {
            await new Promise((resolve) => setTimeout(resolve, waitSec * 1000));
            resp = await fetch(targetUrl, init);
            retryAfterHeader = resp.headers.get('retry-after');
          }
        }
        return { resp, retryAfterHeader };
      };

      // Perplexity Search API (POST https://api.perplexity.ai/search — raw ranked web results, 0 LLM output tokens)
      const isPerplexitySearchApi =
        provider === 'perplexity' &&
        (schema === 'search' || model === 'perplexity-search');

      if (isPerplexitySearchApi) {
        const queries = String(userPrompt || '')
          .split(/\r?\n/)
          .map((line: string) => line.trim())
          .filter(Boolean)
          .slice(0, 5);
        const searchPayload = {
          query: queries.length > 1 ? queries : queries[0] || userPrompt.trim(),
          max_results: 12,
        };
        const httpResp = await fetch('https://api.perplexity.ai/search', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${apiKey}`,
          },
          body: JSON.stringify(searchPayload),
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
          res.status(httpResp.status).json({
            error:
              rawJson?.error?.message ||
              rawJson?.detail ||
              `Perplexity Search API lỗi HTTP ${httpResp.status}.`,
          });
          return;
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

        res.json({
          text: formattedText,
          id: rawJson.id,
          model: 'perplexity-search',
          provider: 'perplexity',
          schema: 'search',
          search_results: results,
        });
        return;
      }

      const isPerplexityAgentSchema =
        provider === 'perplexity' &&
        schema !== 'sonar' &&
        !/^sonar/i.test(model);

      if (isPerplexityAgentSchema) {
        const previousResponseId =
          typeof req.body?.previous_response_id === 'string' &&
          req.body.previous_response_id.trim()
            ? req.body.previous_response_id.trim()
            : undefined;
        const tools = Array.isArray(req.body?.tools)
          ? req.body.tools
          : undefined;
        const enableWebSearch = req.body?.enableWebSearch !== false;
        const responseFormat =
          req.body?.response_format && typeof req.body.response_format === 'object'
            ? (req.body.response_format as Record<string, unknown>)
            : undefined;

        try {
          const agentResult = await invokePerplexityAgentApi({
            apiKey,
            modelOrPreset: model,
            input: userPrompt,
            instructions: systemPrompt,
            temperature,
            previousResponseId,
            enableWebSearch,
            tools,
            responseFormat,
          });

          res.json({
            text: agentResult.output_text,
            output_text: agentResult.output_text,
            id: agentResult.id,
            model: agentResult.model,
            provider: 'perplexity',
            schema: 'agent',
            search_results: agentResult.search_results,
            annotations: agentResult.annotations,
            usage: agentResult.usage,
          });
          return;
        } catch (err) {
          const errObj = err as {
            status?: number;
            message?: string;
            headers?: { get?: (name: string) => string | null };
          };
          const status =
            typeof errObj?.status === 'number' &&
            errObj.status >= 400 &&
            errObj.status < 600
              ? errObj.status
              : 500;
          const retryAfter = errObj?.headers?.get?.('retry-after') || undefined;
          if (retryAfter) {
            res.setHeader('Retry-After', retryAfter);
          }
          if (status === 401) {
            res.status(401).json({
              error:
                'Perplexity Agent API từ chối xác thực (HTTP 401). Vui lòng kiểm tra lại Perplexity API Key trong Cài đặt AI.',
            });
            return;
          }
          if (status === 429) {
            res.status(429).json({
              error: `Perplexity Agent API tạm thời quá tải hoặc chạm giới hạn tốc độ (HTTP 429${
                retryAfter ? `, Retry-After: ${retryAfter}s` : ''
              }).`,
              retryAfter,
            });
            return;
          }
          res.status(status).json({
            error:
              errObj?.message ||
              `Perplexity Agent API lỗi HTTP ${status}. Vui lòng kiểm tra Preset hoặc Model.`,
          });
          return;
        }
      }

      const isPerplexityMessagesSchema =
        provider === 'perplexity' &&
        (schema === 'messages' ||
          /\/orchestrator\/?$/i.test(baseUrl) ||
          /\/messages\/?$/i.test(baseUrl));

      if (provider === 'anthropic' || isPerplexityMessagesSchema) {
        const defaultMessagesBase =
          provider === 'perplexity'
            ? 'https://api.perplexity.ai/orchestrator'
            : 'https://api.anthropic.com/v1';
        const cleanBase = (baseUrl || defaultMessagesBase).replace(/\/+$/, '');
        const url = cleanBase.endsWith('/messages')
          ? cleanBase
          : cleanBase.endsWith('/v1')
          ? `${cleanBase}/messages`
          : `${cleanBase}/v1/messages`;

        const payload: Record<string, unknown> = {
          model,
          max_tokens: 8192,
          temperature,
          messages: [{ role: 'user', content: userPrompt }],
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

        const { resp, retryAfterHeader } = await fetchWithRetryAfter(url, {
          method: 'POST',
          headers,
          body: JSON.stringify(payload),
        });
        if (retryAfterHeader) {
          res.setHeader('Retry-After', retryAfterHeader);
        }
        const data = (await resp.json().catch(() => ({}))) as Record<string, unknown>;
        if (!resp.ok) {
          const errObj = data.error as { message?: string } | undefined;
          const errMsg = errObj?.message || '';
          if (provider === 'perplexity' && resp.status === 400) {
            res.status(400).json({
              error: `Perplexity Orchestrator báo Model "${model}" không nằm trong danh mục hợp lệ (HTTP 400: ${errMsg}). Hãy bấm "Tải danh sách Model từ Orchestrator (/v1/models)" để chọn đúng slug creator/model-name.`,
            });
            return;
          }
          if (provider === 'perplexity' && resp.status === 402) {
            res.status(402).json({
              error: `Perplexity Orchestrator từ chối quyền truy cập Model "${model}" do giới hạn Usage Tier hoặc số dư tín dụng (HTTP 402: ${errMsg}). Hãy chọn model phù hợp với Tier của bạn từ /orchestrator/v1/models.`,
            });
            return;
          }
          if (resp.status === 429) {
            res.status(429).json({
              error: `Tạm thời quá tải hoặc chạm giới hạn tốc độ (HTTP 429${
                retryAfterHeader ? `, Retry-After: ${retryAfterHeader}s` : ''
              }). ${errMsg}`,
              retryAfter: retryAfterHeader,
            });
            return;
          }
          res.status(resp.status).json({
            error:
              errMsg ||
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

        const rawUsage = data.usage as
          | {
              input_tokens?: number;
              output_tokens?: number;
              cache_creation_input_tokens?: number;
              cache_read_input_tokens?: number;
            }
          | undefined;

        res.json({
          text,
          model,
          provider,
          schema: 'messages',
          usage: rawUsage
            ? {
                input_tokens: rawUsage.input_tokens ?? 0,
                output_tokens: rawUsage.output_tokens ?? 0,
                cache_creation_input_tokens:
                  rawUsage.cache_creation_input_tokens ?? 0,
                cache_read_input_tokens: rawUsage.cache_read_input_tokens ?? 0,
              }
            : undefined,
        });
        return;
      }

      // Perplexity Orchestrator API (/orchestrator/v1/chat/completions), Perplexity Sonar (/chat/completions), OpenAI, NVIDIA NIM, or Custom OpenAI-Compatible
      const defaultBaseByProvider =
        provider === 'perplexity'
          ? 'https://api.perplexity.ai/orchestrator/v1'
          : 'https://api.openai.com/v1';
      const cleanBase = (baseUrl || defaultBaseByProvider)
        .replace(/\/+$/, '')
        .replace(/\/chat\/completions$/i, '');

      let url = '';
      if (provider === 'perplexity') {
        const isOrchestratorSlugOrBase =
          model.includes('/') || /\/orchestrator/i.test(cleanBase);
        if (isOrchestratorSlugOrBase) {
          // Perplexity Orchestrator API: https://api.perplexity.ai/orchestrator/v1/chat/completions
          if (/\/orchestrator\/v1$/i.test(cleanBase)) {
            url = `${cleanBase}/chat/completions`;
          } else if (/\/orchestrator$/i.test(cleanBase)) {
            url = `${cleanBase}/v1/chat/completions`;
          } else {
            url = 'https://api.perplexity.ai/orchestrator/v1/chat/completions';
          }
        } else {
          // Legacy Perplexity Sonar endpoint for bare sonar* model ids: https://api.perplexity.ai/chat/completions
          url = `${cleanBase.replace(/\/v1$/i, '')}/chat/completions`;
        }
      } else {
        url = cleanBase.endsWith('/v1')
          ? `${cleanBase}/chat/completions`
          : `${cleanBase}/v1/chat/completions`;
      }

      // If using NVIDIA NIM (integrate.api.nvidia.com) and user typed a short model name without vendor prefix,
      // automatically map common names or resolve from /v1/models
      let resolvedModel = model;
      const isNvidiaNim = /integrate\.api\.nvidia\.com/i.test(cleanBase);
      if (isNvidiaNim && !resolvedModel.includes('/')) {
        if (/^deepseek/i.test(resolvedModel)) {
          resolvedModel = `deepseek-ai/${resolvedModel}`;
        } else if (/^llama/i.test(resolvedModel)) {
          resolvedModel = `meta/${resolvedModel}`;
        } else if (/^qwen/i.test(resolvedModel)) {
          resolvedModel = `qwen/${resolvedModel}`;
        } else if (/^mistral/i.test(resolvedModel)) {
          resolvedModel = `mistralai/${resolvedModel}`;
        } else if (/^gemma/i.test(resolvedModel)) {
          resolvedModel = `google/${resolvedModel}`;
        } else if (/^glm/i.test(resolvedModel)) {
          resolvedModel = `z-ai/${resolvedModel}`;
        } else if (/^kimi/i.test(resolvedModel)) {
          resolvedModel = `moonshotai/${resolvedModel}`;
        } else if (/^minimax/i.test(resolvedModel)) {
          resolvedModel = `minimaxai/${resolvedModel}`;
        } else if (/^nemotron/i.test(resolvedModel)) {
          resolvedModel = `nvidia/${resolvedModel}`;
        }
      }

      const messages: { role: string; content: string }[] = [];
      if (systemPrompt.trim()) {
        messages.push({ role: 'system', content: systemPrompt });
      }
      messages.push({ role: 'user', content: userPrompt });

      const { resp, retryAfterHeader } = await fetchWithRetryAfter(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model: resolvedModel,
          messages,
          temperature,
        }),
      });
      if (retryAfterHeader) {
        res.setHeader('Retry-After', retryAfterHeader);
      }
      const rawText = await resp.text().catch(() => '');
      let data: Record<string, unknown> = {};
      try {
        data = JSON.parse(rawText) as Record<string, unknown>;
      } catch {
        // non-json response
      }

      if (!resp.ok) {
        const errObj = data.error as { message?: string } | undefined;
        const detailMsg =
          errObj?.message ||
          (typeof data.detail === 'string' ? data.detail : '') ||
          (typeof data.title === 'string' ? data.title : '') ||
          rawText.trim().slice(0, 180);

        if (provider === 'perplexity' && resp.status === 400) {
          res.status(400).json({
            error: `Perplexity Orchestrator báo Model "${resolvedModel}" không hợp lệ hoặc không có trong danh mục (HTTP 400: ${detailMsg}). Hãy bấm "Tải danh sách Model từ Orchestrator (/v1/models)" để chọn đúng slug creator/model-name.`,
          });
          return;
        }

        if (provider === 'perplexity' && resp.status === 401) {
          res.status(401).json({
            error: `Perplexity từ chối xác thực API Key (HTTP 401: ${detailMsg}). Vui lòng kiểm tra lại PERPLEXITY_API_KEY tại https://console.perplexity.ai.`,
          });
          return;
        }

        if (provider === 'perplexity' && resp.status === 402) {
          res.status(402).json({
            error: `Perplexity Orchestrator từ chối Model "${resolvedModel}" do giới hạn Usage Tier của tổ chức hoặc hết tín dụng (HTTP 402: ${detailMsg}). Hãy chọn một model được cấp quyền trong danh sách /orchestrator/v1/models.`,
          });
          return;
        }

        if (resp.status === 429) {
          res.status(429).json({
            error: `Tạm thời quá tải hoặc chạm giới hạn tốc độ (HTTP 429${
              retryAfterHeader ? `, Retry-After: ${retryAfterHeader}s` : ''
            }): ${detailMsg}`,
            retryAfter: retryAfterHeader,
          });
          return;
        }

        if (isNvidiaNim && (resp.status === 401 || resp.status === 403)) {
          res.status(resp.status).json({
            error: `NVIDIA NIM từ chối xác thực API Key (HTTP ${resp.status}: ${detailMsg}). Lưu ý: Một API Key NVIDIA NIM tiêu chuẩn có 70 ký tự (bắt đầu bằng "nvapi-" theo sau là 64 ký tự). Key bạn đang nhập có ${apiKey.length} ký tự — hãy kiểm tra xem khi Copy trên build.nvidia.com có bị thiếu vài ký tự ở cuối hoặc Key đã hết hạn không.`,
          });
          return;
        }

        if (isNvidiaNim && (resp.status === 404 || resp.status === 410)) {
          res.status(resp.status).json({
            error: `NVIDIA NIM báo Model "${resolvedModel}" không tồn tại hoặc đã ngừng hỗ trợ (HTTP ${resp.status}: ${detailMsg}). Hãy chọn một Model NVIDIA NIM đang hoạt động như: mistralai/mistral-large-4-1t-a52b, moonshotai/kimi-k3.1-pro, nvidia/nemotron-3-ultra-550b-a55b, z-ai/glm-5.3-flash, google/gemma-4-31b-it.`,
          });
          return;
        }

        res.status(resp.status).json({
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
      // Strip <think>...</think> reasoning blocks if returned by reasoning models
      text = text.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();

      if (!text) {
        res.status(502).json({
          error: `Model "${resolvedModel}" trả về nội dung rỗng (finish_reason: ${
            firstChoice?.finish_reason || 'không rõ'
          }). Hãy thử lại hoặc chọn Model khác.`,
        });
        return;
      }

      const rawUsage = data.usage as
        | {
            prompt_tokens?: number;
            completion_tokens?: number;
            total_tokens?: number;
            prompt_tokens_details?: { cached_tokens?: number };
          }
        | undefined;

      res.json({
        text,
        model: resolvedModel,
        provider,
        schema: 'chat_completions',
        usage: rawUsage
          ? {
              prompt_tokens: rawUsage.prompt_tokens ?? 0,
              cached_tokens:
                rawUsage.prompt_tokens_details?.cached_tokens ?? 0,
              completion_tokens: rawUsage.completion_tokens ?? 0,
              total_tokens: rawUsage.total_tokens ?? 0,
            }
          : undefined,
      });
    } catch (err) {
      res.status(502).json({
        error:
          err instanceof Error
            ? `Lỗi kết nối tới API Chatbot: ${err.message}`
            : 'Không thể kết nối tới máy chủ AI Chatbot.',
      });
    }
  });

  // Intermediary Plagiarism (Crossref + OpenAlex + Wikipedia) & AI Forensics Checker
  app.post('/api/check/analyze', async (req, res) => {
    const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
    if (text.length < 40) {
      res.status(400).json({
        error:
          'Vui lòng nhập hoặc tải lên tối thiểu 40 ký tự để hệ thống phân tích.',
      });
      return;
    }
    if (text.length > 150000) {
      res.status(413).json({
        error: 'Văn bản vượt quá giới hạn tối đa 150.000 ký tự mỗi lượt kiểm tra.',
      });
      return;
    }
    try {
      const report = await analyzeDocumentIntegrity(text, {
        title: typeof req.body?.title === 'string' ? req.body.title : undefined,
        excludeReferences:
          typeof req.body?.excludeReferences === 'boolean'
            ? req.body.excludeReferences
            : true,
        excludeQuotes:
          typeof req.body?.excludeQuotes === 'boolean'
            ? req.body.excludeQuotes
            : true,
      });
      res.json(report);
    } catch (err) {
      res.status(500).json({
        error:
          err instanceof Error
            ? `Không thể hoàn tất kiểm tra: ${err.message}`
            : 'Lỗi máy chủ khi kiểm tra Đạo văn & AI.',
      });
    }
  });

  // --- Pay Personal Webhook Receiver & Auto-Unlock ---
  app.post('/api/payments/pay-personal-webhook', async (req, res) => {
    const cfg = await getPayPersonalConfig();
    if (!cfg.enabled) {
      res.status(503).json({ success: false, error: 'Pay Personal webhook is disabled.' });
      return;
    }

    const rawBody =
      (req as Request & { rawBody?: string }).rawBody ||
      JSON.stringify(req.body || {});
    const authHeader = String(req.headers.authorization || '').trim();
    const xApiKey = String(req.headers['x-api-key'] || '').trim();
    const sepaySig = String(req.headers['x-sepay-signature'] || '').trim();
    const sepayTs = String(req.headers['x-sepay-timestamp'] || '').trim();
    const rawSig = String(req.headers['x-signature'] || '').trim();

    let authorized = false;
    let isAdminTestCall = false;

    if (cfg.secretKey && (sepaySig || rawSig)) {
      const tsNum = Number(sepayTs);
      const nowSec = Math.floor(Date.now() / 1000);
      const tsFresh =
        Boolean(sepayTs) &&
        Number.isFinite(tsNum) &&
        Math.abs(nowSec - tsNum) <= 300;

      const expectedSepay =
        tsFresh &&
        `sha256=${crypto
          .createHmac('sha256', cfg.secretKey)
          .update(`${sepayTs}.${rawBody}`)
          .digest('hex')}`;
      const expectedRaw =
        !sepayTs &&
        `sha256=${crypto
          .createHmac('sha256', cfg.secretKey)
          .update(rawBody)
          .digest('hex')}`;
      if (
        (expectedSepay && sepaySig && timingSafeEqualUtf8(sepaySig, expectedSepay)) ||
        (expectedRaw && rawSig && timingSafeEqualUtf8(rawSig, expectedRaw))
      ) {
        authorized = true;
      }
    }
    if (!authorized && cfg.apiKey) {
      const bearerOrKey = authHeader.replace(/^(?:Bearer|Apikey)\s+/i, '').trim();
      if (
        (bearerOrKey && timingSafeEqualUtf8(bearerOrKey, cfg.apiKey)) ||
        (xApiKey && timingSafeEqualUtf8(xApiKey, cfg.apiKey))
      ) {
        authorized = true;
      }
    }
    if (!authorized && authHeader.startsWith('Bearer ')) {
      const teamCheck = await verifyTeamBearerToken(authHeader);
      if (teamCheck.authorized && teamCheck.isAdmin) {
        authorized = true;
        isAdminTestCall = true;
      }
    }

    if (!authorized) {
      res.status(401).json({
        success: false,
        error:
          !cfg.secretKey && !cfg.apiKey
            ? 'Webhook Secret Key chưa được cấu hình.'
            : 'Invalid or expired Pay Personal webhook signature or API key.',
      });
      return;
    }

    const body = (req.body || {}) as Record<string, unknown>;

    // Support direct Google Apps Script Gmail forwarding payloads in addition to Pay Personal SePay JSON
    let transferType = String(
      body.transferType || body.transfer_type || body.transaction_type || ''
    ).toLowerCase();
    let amount = Math.round(Number(body.transferAmount ?? body.amount ?? 0));
    let content = String(body.content || body.description || '').trim();
    let explicitCode = String(body.code || body.order_id || '').trim();
    let gateway = String(body.gateway || body.bank_name || body.bank_code || '');

    if ((!amount || amount <= 0) && (typeof body.emailBody === 'string' || typeof body.body === 'string' || typeof body.subject === 'string')) {
      const emailSubject = String(body.subject || '');
      const emailBody = String(body.emailBody || body.body || '');
      const emailFrom = String(body.from || '');
      const combinedEmail = `${emailSubject}\n${emailBody}`;
      content = combinedEmail.slice(0, 1200);

      // Detect debit vs credit in Vietnamese bank notification emails
      if (/(?:-\s*[\d.,]+\s*(?:vnd|đ|vnđ)|rút tiền|trừ tiền|ghi nợ|thanh toán ra)/i.test(combinedEmail) && !/\+\s*[\d.,]+\s*(?:vnd|đ|vnđ)/i.test(combinedEmail)) {
        transferType = 'out';
      } else {
        transferType = 'in';
      }

      // Extract amount from common VN bank formats: +500,000 VND / 500.000đ / Số tiền: 1,200,000 VNĐ
      const amtMatch =
        combinedEmail.match(/(?:\+|số tiền(?:\s*giao dịch)?[:\s]*|biến động[:\s]*\+?|nhận được[:\s]*\+?|amount[:\s]*\+?)([\d.,]{4,18})\s*(?:vnd|vnđ|đ|d)?/i) ||
        combinedEmail.match(/([\d.,]{4,18})\s*(?:vnd|vnđ|đ)\b/i);
      if (amtMatch) {
        const digitsOnly = amtMatch[1].replace(/[.,\s]/g, '');
        const parsedAmt = Number(digitsOnly);
        if (Number.isFinite(parsedAmt) && parsedAmt > 0) {
          amount = Math.round(parsedAmt);
        }
      }

      if (!gateway) {
        const bankHits: Array<[RegExp, string]> = [
          [/vietcombank|vcb/i, 'Vietcombank'],
          [/mbbank|mb bank|quân đội/i, 'MBBank'],
          [/techcombank|tcb/i, 'Techcombank'],
          [/cake/i, 'Cake by VPBank'],
          [/vpbank/i, 'VPBank'],
          [/acb/i, 'ACB'],
          [/timo/i, 'Timo'],
          [/tpbank/i, 'TPBank'],
          [/bidv/i, 'BIDV'],
          [/vietinbank/i, 'VietinBank'],
          [/sacombank/i, 'Sacombank'],
          [/vib\b/i, 'VIB'],
          [/msb\b/i, 'MSB'],
          [/hdbank/i, 'HDBank'],
        ];
        const hay = `${emailFrom} ${emailSubject} ${emailBody.slice(0, 300)}`;
        gateway = bankHits.find(([re]) => re.test(hay))?.[1] || 'Gmail-Bank';
      }
    }

    if (!transferType) transferType = 'in';
    if (!gateway) gateway = 'Bank';

    if (transferType === 'out' || transferType === 'debit') {
      res.json({ success: true, ignored: 'debit' });
      return;
    }

    if (!Number.isFinite(amount) || amount < 1000) {
      res.status(400).json({ success: false, error: 'Invalid or below-minimum transferAmount (>= 1000).' });
      return;
    }

    const orderCode = extractOrderCodeFromPayment(
      explicitCode,
      content,
      cfg.codePrefixes
    );

    if (!orderCode) {
      res.json({
        success: true,
        matched: false,
        message: 'No order code found in transfer content.',
      });
      return;
    }

    const txKey = String(
      body.id || body.messageId || body.referenceCode || body.reference_code || `${Date.now()}_${amount}`
    );
    const referenceCode = String(body.referenceCode || body.reference_code || body.messageId || txKey);
    const transactionDate = String(
      body.transactionDate || body.transaction_date || new Date().toISOString()
    );

    const portalAmounts = await fetchPortalExpectedRemainingVnd(orderCode);
    const remainingNeeded = portalAmounts.found ? portalAmounts.remaining : 0;

    const { existing, alreadyRecorded, isNowFullyPaid } = await withLedgerLock(
      async () => {
        const ledger = await getPayPersonalLedger();
        const current: OrderPaymentLedgerEntry = ledger[orderCode] || {
          orderCode,
          totalReceived: 0,
          paidConfirmed: false,
          transactions: [],
          updatedAt: new Date().toISOString(),
        };

        const seen = current.transactions.some((t) => t.txKey === txKey);
        if (!seen) {
          current.transactions.unshift({
            txKey,
            amount,
            gateway,
            referenceCode,
            transactionDate,
            content: content.slice(0, 240),
            receivedAt: new Date().toISOString(),
          });
          current.transactions = current.transactions.slice(0, 50);
          current.totalReceived += amount;
        }

        // Fail-closed: only confirm full payment when Firestore order exists & received >= remaining
        const confirmed =
          current.paidConfirmed ||
          (portalAmounts.found &&
            (isAdminTestCall ||
              remainingNeeded <= 0 ||
              current.totalReceived >= remainingNeeded));

        current.paidConfirmed = confirmed;
        if (confirmed && !current.confirmedAt) {
          current.confirmedAt = new Date().toISOString();
        }
        current.updatedAt = new Date().toISOString();

        ledger[orderCode] = current;
        await savePayPersonalLedger(ledger);
        return { existing: current, alreadyRecorded: seen, isNowFullyPaid: confirmed };
      }
    );

    // Notify Admin via Telegram if configured
    const tg = resolveTelegramConfig();
    if (tg && !alreadyRecorded) {
      const msgText = [
        `💰 <b>PAY PERSONAL · XÁC NHẬN CHUYỂN KHOẢN</b>`,
        `• Mã đơn: <b>#${orderCode}</b>`,
        `• Số tiền vừa nhận: <b>+${amount.toLocaleString('vi-VN')} VNĐ</b> (${gateway})`,
        `• Tổng đã nhận qua Pay Personal: <b>${existing.totalReceived.toLocaleString('vi-VN')} VNĐ</b>`,
        isNowFullyPaid
          ? `✅ <b>ĐÃ TỰ ĐỘNG XÁC NHẬN HOÀN THÀNH & MỞ KHÓA TẢI BÀI CHO KHÁCH!</b>`
          : `⏳ Đã ghi nhận tiền cọc/1 phần (cần thêm ${Math.max(0, remainingNeeded - existing.totalReceived).toLocaleString('vi-VN')} VNĐ để mở khóa toàn bộ).`,
      ].join('\n');
      void fetch(`https://api.telegram.org/bot${encodeURIComponent(tg.botToken)}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: tg.chatId,
          text: msgText,
          parse_mode: 'HTML',
        }),
      }).catch(() => {});
    }

    res.json({
      success: true,
      ok: true,
      orderCode,
      amount,
      totalReceived: existing.totalReceived,
      paidConfirmed: existing.paidConfirmed,
    });
  });

  app.get('/api/payments/order-status', async (req, res) => {
    const orderCode = sanitizeOrderCodeForR2(
      typeof req.query.orderCode === 'string' ? req.query.orderCode : ''
    );
    if (!orderCode) {
      res.status(400).json({ ok: false, error: 'Missing orderCode' });
      return;
    }
    const ledger = await getPayPersonalLedger();
    const entry = ledger[orderCode];
    if (!entry) {
      res.json({
        ok: true,
        orderCode,
        paidConfirmed: false,
        totalReceived: 0,
        transactions: [],
      });
      return;
    }
    const latest = entry.transactions[0];
    res.json({
      ok: true,
      orderCode,
      paidConfirmed: entry.paidConfirmed,
      totalReceived: entry.totalReceived,
      confirmedAt: entry.confirmedAt || null,
      latestTx: latest
        ? {
            amount: latest.amount,
            gateway: latest.gateway,
            transactionDate: latest.transactionDate,
          }
        : null,
    });
  });

  app.get('/api/payments/webhook-config', requireAdminAuth, async (_req, res) => {
    const cfg = await getPayPersonalConfig();
    res.json({ ok: true, config: cfg });
  });

  app.post('/api/payments/webhook-config', requireAdminAuth, async (req, res) => {
    const current = await getPayPersonalConfig();
    const rawPrefixes = Array.isArray(req.body?.codePrefixes)
      ? (req.body.codePrefixes as unknown[])
          .map((p) => String(p).trim().toUpperCase())
          .filter(Boolean)
      : current.codePrefixes;

    const next: PayPersonalWebhookConfig = {
      enabled:
        typeof req.body?.enabled === 'boolean' ? req.body.enabled : current.enabled,
      authType:
        req.body?.authType === 'api_key' || req.body?.authType === 'bearer'
          ? req.body.authType
          : 'hmac',
      secretKey:
        typeof req.body?.secretKey === 'string'
          ? req.body.secretKey.trim()
          : current.secretKey,
      apiKey:
        typeof req.body?.apiKey === 'string'
          ? req.body.apiKey.trim()
          : current.apiKey,
      codePrefixes: rawPrefixes.length > 0 ? rawPrefixes : ['ASG', 'AS', 'DH', 'ORD'],
      updatedAt: new Date().toISOString(),
    };
    await savePayPersonalConfig(next);
    res.json({ ok: true, config: next });
  });

  app.get('/api/payments/ledger', requireAdminAuth, async (_req, res) => {
    const ledger = await getPayPersonalLedger();
    res.json({ ok: true, ledger });
  });

  // Multer & upload validation error handler
  app.use((err: unknown, req: Request, res: Response, next: NextFunction) => {
    if (!req.path.startsWith('/api/')) {
      next(err);
      return;
    }
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        res
          .status(413)
          .json({ error: 'Kích thước tệp vượt quá giới hạn 25 MB.' });
        return;
      }
      res.status(400).json({ error: err.message });
      return;
    }
    if (err instanceof Error) {
      res.status(400).json({ error: err.message });
      return;
    }
    res.status(500).json({ error: 'Lỗi máy chủ nội bộ.' });
  });

  return app;
}
