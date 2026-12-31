import {registerAssistant} from './assistantRoutes.js';
import { readFirestoreDocument, type FirestoreDocumentReader } from './firestoreDocumentTransport.js';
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
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { analyzeDocumentIntegrity } from './integrityAnalyzer.js';
import { buildDocxPreviewPayload } from './docxPreviewParser.js';
import { runDeepSourcesSearch } from '../src/modules/plagiarism/deep-sources.service.js';
import {
  SECOND_BRAIN_MAX_PAYLOAD_BYTES,
  validateSecondBrainSnapshotPayload,
} from '../src/lib/secondBrain/vaultConnector.js';
import {
  ALLOWED_AI_PROVIDERS,
  type AiProviderKeyName,
  type StoredAiProviderSecrets,
  type StoredNotificationPrefs,
  type VerifyTeamBearerResult,
  buildConfiguredAiProvidersMap,
  checkIpRateLimit,
  cleanEnvValue,
  getClientIp,
  getEnvAiProviderKey,
  getFirebaseConfig,
  getSharedR2Client,
  loadAiProviderKeysUnified,
  loadNotificationPrefsUnified,
  saveAiProviderKeysUnified,
  saveNotificationPrefsUnified,
  streamToBuffer,
  validateSafeAiBaseUrl,
  verifyFirebaseIdToken,
  verifyFirestoreClientEventRecord,
  verifyTeamBearerToken,
} from './serverAuthAndStorage.js';

const UPLOADS_DIR = process.env.VERCEL
  ? path.resolve('/tmp', 'assigntrack-uploads')
  : path.resolve(process.cwd(), 'uploads');
const META_FILE = path.join(UPLOADS_DIR, '.file-meta.json');
const PAY_PERSONAL_CONFIG_FILE = path.join(UPLOADS_DIR, '.pay-personal-config.json');
const WALLET_LEDGER_FILE = path.join(UPLOADS_DIR, '.wallet-ledger.json');
const SECOND_BRAIN_INDEX_FILE = path.join(UPLOADS_DIR, '.second-brain-index.json');
const SECOND_BRAIN_R2_KEY = 'second-brain/global-vault-index.json';
const DISPATCH_MISSIONS_FILE = path.join(UPLOADS_DIR, '.dispatch-room-missions.json');
const DISPATCH_MISSIONS_R2_KEY = 'dispatch-room/missions-v1.json';
const DISPATCH_MISSIONS_MAX_BYTES = 5 * 1024 * 1024;
const TURNITIN_CHECK_PRICE_VND = 20_000;

interface WalletTransactionRecord {
  id: string;
  txKey?: string;
  type: 'topup' | 'turnitin_check' | 'admin_adjust';
  amount: number;
  balanceAfter: number;
  description: string;
  gateway?: string;
  referenceCode?: string;
  refunded?: boolean;
  createdAt: string;
}

interface WalletAccountRecord {
  uid: string;
  email: string;
  topupCode: string;
  balance: number;
  transactions: WalletTransactionRecord[];
  updatedAt: string;
}

function computeWalletTopupCode(uid: string): string {
  const hash = crypto
    .createHash('sha256')
    .update(`assigntrack-wallet:${uid}`)
    .digest('hex')
    .toUpperCase();
  return `NAP${hash.slice(0, 6)}`;
}

export function extractWalletTopupCode(rawText: string): string {
  const cleaned = String(rawText || '').toUpperCase().replace(/[^A-Z0-9\s\-]/g, ' ');
  const m = cleaned.match(
    /(?:^|[^A-Z0-9]|THANH\s*TOAN|NAP\s*TIEN|NAP\s*VI|CHUYEN\s*KHOAN|CK|IBFT)NAP[\s\-]?([A-F0-9]{6})(?=$|[^A-F0-9])/
  );
  return m ? `NAP${m[1]}` : '';
}

function hasExecutableBinaryMagic(buf: Buffer): boolean {
  if (!buf || buf.length < 4) return false;
  // Windows PE / DOS MZ
  if (buf[0] === 0x4d && buf[1] === 0x5a) return true;
  // Linux ELF
  if (buf[0] === 0x7f && buf[1] === 0x45 && buf[2] === 0x4c && buf[3] === 0x46) return true;
  // Mach-O 32/64
  const magic = buf.readUInt32BE(0);
  if (
    magic === 0xfeedface ||
    magic === 0xfeedfacf ||
    magic === 0xcefaedfe ||
    magic === 0xcffaedfe
  ) {
    return true;
  }
  // Shebang script
  if (buf[0] === 0x23 && buf[1] === 0x21) return true;
  return false;
}

let walletLockChain: Promise<unknown> = Promise.resolve();
function withWalletLock<T>(fn: () => Promise<T>): Promise<T> {
  const next = walletLockChain.then(fn, fn);
  walletLockChain = next.catch(() => {});
  return next;
}

let lastWalletLedgerEtag: string | undefined;

async function getWalletLedger(): Promise<Record<string, WalletAccountRecord>> {
  const r2 = getR2();
  if (r2) {
    try {
      const resp = await r2.client.send(
        new GetObjectCommand({
          Bucket: r2.config.bucket,
          Key: '_meta/wallet_ledger.json',
        })
      );
      lastWalletLedgerEtag = resp.ETag;
      const buf = await streamToBuffer(resp.Body);
      return JSON.parse(buf.toString('utf8')) as Record<string, WalletAccountRecord>;
    } catch {
      lastWalletLedgerEtag = undefined;
      return {};
    }
  }
  try {
    const raw = await fs.promises.readFile(WALLET_LEDGER_FILE, 'utf8');
    return JSON.parse(raw) as Record<string, WalletAccountRecord>;
  } catch {
    return {};
  }
}

async function saveWalletLedger(
  ledger: Record<string, WalletAccountRecord>
): Promise<void> {
  const payload = JSON.stringify(ledger, null, 2);
  const r2 = getR2();
  if (r2) {
    const putResp = await r2.client.send(
      new PutObjectCommand({
        Bucket: r2.config.bucket,
        Key: '_meta/wallet_ledger.json',
        Body: Buffer.from(payload, 'utf8'),
        ContentType: 'application/json',
        ...(lastWalletLedgerEtag ? { IfMatch: lastWalletLedgerEtag } : {}),
      })
    );
    lastWalletLedgerEtag = putResp.ETag;
    return;
  }
  ensureLocalUploadsDir();
  const tmpPath = `${WALLET_LEDGER_FILE}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  await fs.promises.writeFile(tmpPath, payload, 'utf8');
  await fs.promises.rename(tmpPath, WALLET_LEDGER_FILE);
}

async function runWalletMutationWithRetry<T>(
  mutator: (ledger: Record<string, WalletAccountRecord>) => Promise<T> | T
): Promise<T> {
  return withWalletLock(async () => {
    let lastErr: unknown;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const ledger = await getWalletLedger();
      try {
        return await mutator(ledger);
      } catch (err) {
        const status = (err as { $metadata?: { httpStatusCode?: number }; name?: string })?.$metadata?.httpStatusCode;
        const code = (err as { name?: string; Code?: string })?.Code || (err as { name?: string })?.name || '';
        if (status === 412 || code === 'PreconditionFailed') {
          lastErr = err;
          continue;
        }
        throw err;
      }
    }
    throw lastErr || new Error('Xung đột cập nhật ví đồng thời, vui lòng thử lại.');
  });
}
const PAY_PERSONAL_LEDGER_FILE = path.join(UPLOADS_DIR, '.pay-personal-ledger.json');
const ORDER_CODE_INDEX_FILE = path.join(UPLOADS_DIR, '.order-code-index.json');
const PROTECTED_ORDER_LINKS_FILE = path.join(UPLOADS_DIR, '.protected-order-links.json');
const LOCKED_ORDERS_FILE = path.join(UPLOADS_DIR, '.locked-orders.json');

function getR2() {
  return getSharedR2Client();
}

function ensureLocalUploadsDir(): void {
  if (!fs.existsSync(UPLOADS_DIR)) {
    fs.mkdirSync(UPLOADS_DIR, { recursive: true });
  }
}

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

async function saveFileMeta(meta: StoredFileMeta): Promise<void> {
  const r2 = getR2();
  if (r2) {
    await r2.client.send(
      new PutObjectCommand({
        Bucket: r2.config.bucket,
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

async function saveNotificationPrefs(prefs: StoredNotificationPrefs): Promise<void> {
  await saveNotificationPrefsUnified(prefs);
}

async function getNotificationPrefs(): Promise<StoredNotificationPrefs> {
  return loadNotificationPrefsUnified();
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

export interface PayPersonalWebhookEventLog {
  id: string;
  at: string;
  httpStatus: number;
  outcome:
    | 'wallet_topup'
    | 'order_unlocked'
    | 'order_partial'
    | 'unmatched'
    | 'debit_ignored'
    | 'dry_run'
    | 'auth_failed'
    | 'bad_amount';
  code?: string;
  amount?: number;
  gateway?: string;
  detail?: string;
}

const PAY_PERSONAL_EVENTS_FILE = path.join(UPLOADS_DIR, '.pay-personal-events.json');

async function getPayPersonalWebhookEvents(): Promise<PayPersonalWebhookEventLog[]> {
  const r2 = getR2();
  if (r2) {
    try {
      const resp = await r2.client.send(
        new GetObjectCommand({
          Bucket: r2.config.bucket,
          Key: 'meta/_pay-personal-events.json',
        })
      );
      const buf = await streamToBuffer(resp.Body);
      const parsed = JSON.parse(buf.toString('utf8'));
      return Array.isArray(parsed) ? (parsed as PayPersonalWebhookEventLog[]) : [];
    } catch {
      return [];
    }
  }
  try {
    const raw = await fs.promises.readFile(PAY_PERSONAL_EVENTS_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as PayPersonalWebhookEventLog[]) : [];
  } catch {
    return [];
  }
}

async function appendPayPersonalWebhookEvent(
  ev: Omit<PayPersonalWebhookEventLog, 'id' | 'at'>
): Promise<void> {
  try {
    const list = await getPayPersonalWebhookEvents();
    const item: PayPersonalWebhookEventLog = {
      id: `wev_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
      at: new Date().toISOString(),
      ...ev,
    };
    const next = [item, ...list].slice(0, 30);
    const payload = JSON.stringify(next, null, 2);
    const r2 = getR2();
    if (r2) {
      await r2.client.send(
        new PutObjectCommand({
          Bucket: r2.config.bucket,
          Key: 'meta/_pay-personal-events.json',
          Body: payload,
          ContentType: 'application/json',
        })
      );
      return;
    }
    ensureLocalUploadsDir();
    await fs.promises.writeFile(PAY_PERSONAL_EVENTS_FILE, payload, 'utf8');
  } catch {
    // non-fatal diagnostics log
  }
}

function parseVndAmountToken(rawToken: string): number {
  let s = String(rawToken || '').trim();
  // Strip trailing decimal .00 or ,00 (e.g. "50,000.00" or "50.000,00") so it never inflates 100x
  s = s.replace(/[.,]\d{1,2}$/, '');
  const digits = s.replace(/[.,\s]/g, '');
  const n = Number(digits);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
}

const VND_UNIT_BOUNDARY = '(?=$|[^a-zA-Z0-9_\\u00C0-\\u024F\\u1E00-\\u1EFF])';

export function detectEmailTransferDirection(combinedEmail: string): 'in' | 'out' {
  const text = String(combinedEmail || '');
  const hasCreditMarker = new RegExp(
    `(?:\\+\\s*(?:(?:vn[đd]|đ)\\s*)?\\d[\\d.,]{2,}|ghi\\s*có|tiền\\s*vào|nhận\\s*tiền|nhận\\s*được|cộng\\s*tiền)`,
    'i'
  ).test(text);
  const hasDebitMarker = new RegExp(
    `(?:-\\s*(?:(?:vn[đd]|đ)\\s*)?\\d[\\d.,]{2,}|rút\\s*tiền|trừ\\s*tiền|ghi\\s*nợ|trích\\s*nợ|thu\\s*phí|nạp\\s*thẻ|mua\\s*(?:mã\\s*)?thẻ|thanh\\s*toán\\s*(?:ra|hóa\\s*đơn|dịch\\s*vụ|thẻ|khoản\\s*vay)|chuyển\\s*tiền\\s*(?:nhanh\\s*)?(?:đến|đi|tới|ra\\s*ngoài|liên\\s*ngân\\s*hàng))`,
    'i'
  ).test(text);
  if (hasDebitMarker && !hasCreditMarker) return 'out';
  return 'in';
}

export function extractVndAmountFromEmailText(combinedEmail: string): number {
  const text = String(combinedEmail || '');
  if (!text.trim()) return 0;

  // Strip balance lines before fallback regex so remaining account balance is never parsed as transfer amount
  const emailWithoutBalance = text.replace(
    /(?:số\s*dư(?:\s*(?:hiện\s*tại|khả\s*dụng|sau\s*giao\s*dịch|mới))?|sd\s*hiện\s*tại|balance|còn\s*lại)[^\n\r]*/gi,
    ' '
  );

  // Use Unicode-safe lookahead instead of \b after đ/VNĐ (since đ is \W in JS RegExp)
  const labelPattern = new RegExp(
    `(?:số\\s*tiền(?:\\s*giao\\s*dịch|\\s*ghi\\s*có|\\s*chuyển|\\s*nhận)?|biến\\s*động(?:\\s*số\\s*dư)?|ghi\\s*có|nhận\\s*được|nhận\\s*tiền|cộng\\s*tiền|amount)(?:\\s*\\(\\s*(?:vn[đd]|đ)\\s*\\))?[:\\s]*\\+?\\s*(?:(?:vn[đd]|đ)\\s*)?\\+?\\s*(\\d(?:[\\d.,]*\\d))(?:\\s*(?:vn[đd]|đ|d\\b)${VND_UNIT_BOUNDARY})?`,
    'i'
  );
  const plusUnitFirstPattern = /\+\s*(?:vn[đd]|đ)\s*(\d(?:[\d.,]*\d))/i;
  const plusAmountPattern = new RegExp(
    `\\+\\s*(\\d(?:[\\d.,]*\\d))(?:\\s*(?:vn[đd]|đ|d\\b)${VND_UNIT_BOUNDARY})?`,
    'i'
  );
  const unitFirstNoBalPattern = new RegExp(
    `(?:^|[^a-zA-Z0-9_\\u00C0-\\u024F\\u1E00-\\u1EFF])(?:vn[đd]|đ)\\s*(\\d(?:[\\d.,]{2,17}\\d))`,
    'i'
  );
  const unitAfterNoBalPattern = new RegExp(
    `(\\d(?:[\\d.,]{2,17}\\d))\\s*(?:vn[đd]|đ|d\\b)${VND_UNIT_BOUNDARY}`,
    'i'
  );

  const candidates = [
    emailWithoutBalance.match(labelPattern)?.[1],
    text.match(labelPattern)?.[1],
    text.match(plusUnitFirstPattern)?.[1],
    text.match(plusAmountPattern)?.[1],
    emailWithoutBalance.match(unitFirstNoBalPattern)?.[1],
    emailWithoutBalance.match(unitAfterNoBalPattern)?.[1],
  ];

  for (const token of candidates) {
    if (!token) continue;
    const parsed = parseVndAmountToken(token);
    if (parsed >= 1000) return parsed;
  }
  return 0;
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
  const r2 = getR2();
  if (r2) {
    try {
      const resp = await r2.client.send(
        new GetObjectCommand({
          Bucket: r2.config.bucket,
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
  const r2 = getR2();
  if (r2) {
    await r2.client.send(
      new PutObjectCommand({
        Bucket: r2.config.bucket,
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
  const r2 = getR2();
  if (r2) {
    try {
      const resp = await r2.client.send(
        new GetObjectCommand({
          Bucket: r2.config.bucket,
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
  const r2 = getR2();
  if (r2) {
    await r2.client.send(
      new PutObjectCommand({
        Bucket: r2.config.bucket,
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

async function getOrderCodeIndex(): Promise<Record<string, string>> {
  const r2 = getR2();
  if (r2) {
    try {
      const resp = await r2.client.send(
        new GetObjectCommand({
          Bucket: r2.config.bucket,
          Key: 'meta/_order-code-index.json',
        })
      );
      const buf = await streamToBuffer(resp.Body);
      const parsed = JSON.parse(buf.toString('utf8'));
      return parsed && typeof parsed === 'object'
        ? (parsed as Record<string, string>)
        : {};
    } catch {
      return {};
    }
  }
  try {
    const raw = await fs.promises.readFile(ORDER_CODE_INDEX_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object'
      ? (parsed as Record<string, string>)
      : {};
  } catch {
    return {};
  }
}

async function registerOrderCodeInIndex(exactOrderCode?: string): Promise<void> {
  const exact = String(exactOrderCode || '').trim().toUpperCase();
  if (!exact || exact === 'INQUIRY' || exact.startsWith('REQ-')) return;
  const canonical = canonicalizePaymentOrderCode(exact);
  if (canonical.length < 4) return;
  try {
    const index = await getOrderCodeIndex();
    if (index[canonical] === exact) return;
    index[canonical] = exact;
    const payload = JSON.stringify(index, null, 2);
    const r2 = getR2();
    if (r2) {
      await r2.client.send(
        new PutObjectCommand({
          Bucket: r2.config.bucket,
          Key: 'meta/_order-code-index.json',
          Body: payload,
          ContentType: 'application/json',
        })
      );
      return;
    }
    ensureLocalUploadsDir();
    const tmpPath = `${ORDER_CODE_INDEX_FILE}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    await fs.promises.writeFile(tmpPath, payload, 'utf8');
    await fs.promises.rename(tmpPath, ORDER_CODE_INDEX_FILE);
  } catch {
    // non-fatal index update
  }
}

async function getProtectedOrderLinks(): Promise<
  Record<string, Record<string, string>>
> {
  const r2 = getR2();
  if (r2) {
    try {
      const resp = await r2.client.send(
        new GetObjectCommand({
          Bucket: r2.config.bucket,
          Key: 'meta/_order-protected-links.json',
        })
      );
      const buf = await streamToBuffer(resp.Body);
      const parsed = JSON.parse(buf.toString('utf8'));
      return parsed && typeof parsed === 'object'
        ? (parsed as Record<string, Record<string, string>>)
        : {};
    } catch {
      return {};
    }
  }
  try {
    const raw = await fs.promises.readFile(PROTECTED_ORDER_LINKS_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object'
      ? (parsed as Record<string, Record<string, string>>)
      : {};
  } catch {
    return {};
  }
}

async function saveProtectedOrderLinksForOrder(
  orderCode: string,
  links: Record<string, string>
): Promise<void> {
  const canonical = canonicalizePaymentOrderCode(orderCode);
  if (canonical.length < 4) return;
  const sanitized: Record<string, string> = {};
  for (const [attId, url] of Object.entries(links || {})) {
    if (
      typeof attId === 'string' &&
      attId.trim() &&
      typeof url === 'string' &&
      /^https?:\/\//i.test(url.trim())
    ) {
      sanitized[attId.trim().slice(0, 128)] = url.trim().slice(0, 1000);
    }
  }
  const store = await getProtectedOrderLinks();
  if (Object.keys(sanitized).length === 0) {
    if (!(canonical in store)) return;
    delete store[canonical];
  } else {
    store[canonical] = sanitized;
  }
  const payload = JSON.stringify(store, null, 2);
  const r2 = getR2();
  if (r2) {
    await r2.client.send(
      new PutObjectCommand({
        Bucket: r2.config.bucket,
        Key: 'meta/_order-protected-links.json',
        Body: payload,
        ContentType: 'application/json',
      })
    );
    return;
  }
  ensureLocalUploadsDir();
  const tmpPath = `${PROTECTED_ORDER_LINKS_FILE}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  await fs.promises.writeFile(tmpPath, payload, 'utf8');
  await fs.promises.rename(tmpPath, PROTECTED_ORDER_LINKS_FILE);
}

export function canonicalizePaymentOrderCode(raw: string): string {
  return String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
}

const DEFAULT_PAYMENT_CODE_PREFIXES = ['ASG', 'AS', 'DH', 'ORD', 'PAY', 'TT'];

function escapeRegexLiteral(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function extractOrderCodeFromPayment(
  text: string,
  prefix?: string | string[],
  registeredIndex?: Record<string, string>
): string {
  const upperContent = String(text || '')
    .toUpperCase()
    .replace(/\b(?:MBVCB|BFTVG)\.\d+\b/gi, ' ')
    .replace(/\bFT\d{8,}\b/gi, ' ');
  if (!upperContent.trim()) return '';

  // Priority A: Exact lookup against known registered order codes (handles glued NAPAS memos & custom codes like VVVV)
  if (registeredIndex && typeof registeredIndex === 'object') {
    const knownCanonicals = Object.keys(registeredIndex)
      .map((k) => canonicalizePaymentOrderCode(k))
      .filter((k) => k.length >= 4)
      .sort((a, b) => b.length - a.length);
    const collapsed = upperContent.replace(/[^A-Z0-9]/g, '');
    for (const known of knownCanonicals) {
      if (known.length >= 8) {
        if (collapsed.includes(known)) {
          return known;
        }
      } else {
        const re = new RegExp(
          `(?:^|[^A-Z0-9]|THANH\\s*TOAN|DAT\\s*COC|COC|CK|IBFT|CHUYEN\\s*KHOAN)(${escapeRegexLiteral(
            known
          )})(?=$|[^A-Z0-9])`,
          'i'
        );
        if (re.test(upperContent)) {
          return known;
        }
      }
    }
  }

  // Priority B: Standard AssignMart ASG + 20XX cryptographic 5+5 or 3+4/4+4 codes (tolerates glued prefixes & trailing bank suffixes)
  const gluedAsg55 = upperContent.match(
    /(?:^|[^A-Z0-9]|THANH\s*TOAN|DAT\s*COC|COC|CK|IBFT|CHUYEN\s*KHOAN|TT)(ASG[\s_-]*20\d{2}[\s_-]*[A-Z0-9]{5}[\s_-]*[A-Z0-9]{5})/i
  );
  if (gluedAsg55) {
    return canonicalizePaymentOrderCode(gluedAsg55[1]);
  }
  const gluedAsgShort = upperContent.match(
    /(?:^|[^A-Z0-9]|THANH\s*TOAN|DAT\s*COC|COC|CK|IBFT|CHUYEN\s*KHOAN)(ASG[\s_-]*20\d{2}(?:[\s_-]*[A-Z0-9]{3,6}){1,2})(?=$|[^A-Z0-9])/i
  );
  if (gluedAsgShort) {
    return canonicalizePaymentOrderCode(gluedAsgShort[1]);
  }

  const rawPrefixes = Array.isArray(prefix)
    ? prefix
    : typeof prefix === 'string' && prefix.trim()
    ? [prefix]
    : DEFAULT_PAYMENT_CODE_PREFIXES;

  // Prioritize 'ASG' first, then 3+ char prefixes, then 2-char prefixes (so TT/AS bank refs never shadow ASG)
  const cleanPrefixes = Array.from(
    new Set(
      rawPrefixes
        .map((p) =>
          String(p || '')
            .trim()
            .toUpperCase()
            .replace(/[^A-Z0-9]/g, '')
        )
        .filter(Boolean)
    )
  ).sort((a, b) => {
    if (a === 'ASG' && b !== 'ASG') return -1;
    if (b === 'ASG' && a !== 'ASG') return 1;
    return b.length - a.length;
  });

  // Priority C: Per-prefix full pass (compact -> spaced year+segments -> numeric) before moving to weaker prefixes
  for (const cleanPref of cleanPrefixes) {
    const compactRe = new RegExp(
      `(?:^|[^A-Z0-9]|THANH\\s*TOAN|DAT\\s*COC|COC|CK|IBFT)(${cleanPref}(?:[_-]*[A-Z0-9]{2,12})+)(?=$|[^A-Z0-9])`,
      'i'
    );
    const mCompact = upperContent.match(compactRe);
    if (mCompact && (/\d/.test(mCompact[1]) || /[_-]/.test(mCompact[1]))) {
      return canonicalizePaymentOrderCode(mCompact[1]);
    }

    const spacedDigitSegRe = new RegExp(
      `\\b(${cleanPref}[\\s_-]*\\d{4}(?:[\\s_-]*(?=[A-Z0-9]*\\d)[A-Z0-9]{3,12})+)\\b`,
      'i'
    );
    const mDigit = upperContent.match(spacedDigitSegRe);
    if (mDigit) {
      return canonicalizePaymentOrderCode(mDigit[1]);
    }

    const spacedAnyRe = new RegExp(
      `\\b(${cleanPref}[\\s_-]*\\d{4}(?:[\\s_-]*[A-Z0-9]{3,12}){1,2})\\b`,
      'i'
    );
    const mAny = upperContent.match(spacedAnyRe);
    if (mAny) {
      return canonicalizePaymentOrderCode(mAny[1]);
    }

    const numRe = new RegExp(`\\b(${cleanPref}[\\s_-]+\\d{3,12})\\b`, 'i');
    const mNum = upperContent.match(numRe);
    if (mNum) {
      return canonicalizePaymentOrderCode(mNum[1]);
    }
  }

  // Fallback: Generic ASG or compact alphanumeric code
  const asgFallback =
    upperContent.match(
      /\b(ASG[\s_-]*\d{4}(?:[\s_-]*(?=[A-Z0-9]*\d)[A-Z0-9]{3,12})+)\b/i
    ) ||
    upperContent.match(
      /\b(ASG[\s_-]*\d{4}(?:[\s_-]*[A-Z0-9]{3,12}){1,2})\b/i
    );
  if (asgFallback) {
    return canonicalizePaymentOrderCode(asgFallback[1]);
  }

  const generic = upperContent.match(/\b([A-Z]{2,5}\d{4,12})\b/);
  return generic ? canonicalizePaymentOrderCode(generic[1]) : '';
}

export function reconstructPortalCodeCandidates(
  rawCode: string,
  knownExactCode?: string
): string[] {
  const candidates = new Set<string>();
  const cleanKnown = String(knownExactCode || '').trim().toUpperCase();
  if (cleanKnown) {
    candidates.add(cleanKnown);
  }
  const trimmedUpper = String(rawCode || '').trim().toUpperCase();
  if (!trimmedUpper && !cleanKnown) return [];
  if (trimmedUpper) {
    candidates.add(trimmedUpper);
  }
  const canonical = canonicalizePaymentOrderCode(trimmedUpper || cleanKnown);
  if (canonical) {
    const mYear = canonical.match(/^([A-Z]{2,5})(20\d{2})([A-Z0-9]{3,14})$/);
    if (mYear) {
      const [, pref, yr, rem] = mYear;
      if (rem.length === 10) {
        candidates.add(`${pref}-${yr}-${rem.slice(0, 5)}-${rem.slice(5)}`);
      } else if (rem.length === 9) {
        candidates.add(`${pref}-${yr}-${rem.slice(0, 4)}-${rem.slice(4)}`);
        candidates.add(`${pref}-${yr}-${rem.slice(0, 5)}-${rem.slice(5)}`);
      } else if (rem.length === 8) {
        candidates.add(`${pref}-${yr}-${rem.slice(0, 4)}-${rem.slice(4)}`);
        candidates.add(`${pref}-${yr}-${rem.slice(0, 3)}-${rem.slice(3)}`);
        candidates.add(`${pref}-${yr}-${rem.slice(0, 5)}-${rem.slice(5)}`);
        candidates.add(`${pref}-${yr}-${rem}`);
      } else if (rem.length === 7) {
        candidates.add(`${pref}-${yr}-${rem.slice(0, 3)}-${rem.slice(3)}`);
        candidates.add(`${pref}-${yr}-${rem.slice(0, 4)}-${rem.slice(4)}`);
        candidates.add(`${pref}-${yr}-${rem}`);
      } else if (rem.length >= 3 && rem.length <= 6) {
        candidates.add(`${pref}-${yr}-${rem}`);
        if (rem.length === 6) {
          candidates.add(`${pref}-${yr}-${rem.slice(0, 2)}-${rem.slice(2)}`);
          candidates.add(`${pref}-${yr}-${rem.slice(0, 3)}-${rem.slice(3)}`);
        }
      }
    } else {
      const mNoYear = canonical.match(/^([A-Z]{2,5})([A-Z0-9]{2,12})$/);
      if (mNoYear && /\d/.test(mNoYear[2])) {
        candidates.add(`${mNoYear[1]}-${mNoYear[2]}`);
      }
    }
    candidates.add(canonical);
  }
  return Array.from(candidates);
}

function findLedgerEntry(
  ledger: Record<string, OrderPaymentLedgerEntry>,
  rawOrderCode?: string
): { key: string; entry: OrderPaymentLedgerEntry } | null {
  const canonical = canonicalizePaymentOrderCode(rawOrderCode || '');
  if (!canonical) return null;

  if (ledger[canonical]) {
    return { key: canonical, entry: ledger[canonical] };
  }

  for (const candidate of reconstructPortalCodeCandidates(rawOrderCode || '')) {
    if (ledger[candidate]) {
      return { key: candidate, entry: ledger[candidate] };
    }
  }

  for (const [k, entry] of Object.entries(ledger)) {
    if (canonicalizePaymentOrderCode(k) === canonical) {
      return { key: k, entry };
    }
  }
  return null;
}

function normalizeLedgerEntries(
  rawLedger: Record<string, OrderPaymentLedgerEntry>
): Record<string, OrderPaymentLedgerEntry> {
  const normalized: Record<string, OrderPaymentLedgerEntry> = {};
  for (const [rawKey, entry] of Object.entries(rawLedger)) {
    if (!entry || typeof entry !== 'object') continue;
    const canonical = canonicalizePaymentOrderCode(entry.orderCode || rawKey);
    if (!canonical) continue;
    const existing = normalized[canonical];
    if (!existing) {
      normalized[canonical] = {
        ...entry,
        orderCode: canonical,
      };
    } else {
      const seenTx = new Set(existing.transactions.map((t) => t.txKey));
      const mergedTx = [...existing.transactions];
      for (const tx of entry.transactions || []) {
        if (!seenTx.has(tx.txKey)) {
          seenTx.add(tx.txKey);
          mergedTx.push(tx);
        }
      }
      normalized[canonical] = {
        orderCode: canonical,
        totalReceived: Math.max(existing.totalReceived || 0, entry.totalReceived || 0),
        paidConfirmed: Boolean(existing.paidConfirmed || entry.paidConfirmed),
        confirmedAt: existing.confirmedAt || entry.confirmedAt,
        transactions: mergedTx.slice(0, 50),
        updatedAt:
          (entry.updatedAt || '') > (existing.updatedAt || '')
            ? entry.updatedAt
            : existing.updatedAt,
      };
    }
  }
  return normalized;
}

async function getLockedLookupOrders(): Promise<
  Record<string, { lockedAt: string }>
> {
  const r2 = getR2();
  if (r2) {
    try {
      const resp = await r2.client.send(
        new GetObjectCommand({
          Bucket: r2.config.bucket,
          Key: 'meta/_locked-orders.json',
        })
      );
      const buf = await streamToBuffer(resp.Body);
      const parsed = JSON.parse(buf.toString('utf8'));
      return parsed && typeof parsed === 'object'
        ? (parsed as Record<string, { lockedAt: string }>)
        : {};
    } catch {
      return {};
    }
  }
  try {
    const raw = await fs.promises.readFile(LOCKED_ORDERS_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object'
      ? (parsed as Record<string, { lockedAt: string }>)
      : {};
  } catch {
    return {};
  }
}

export async function setOrderLookupLocked(
  orderCode: string,
  locked: boolean
): Promise<void> {
  const canonical = canonicalizePaymentOrderCode(orderCode);
  if (canonical.length < 4) return;
  const store = await getLockedLookupOrders();
  const alreadyLocked = Boolean(store[canonical]);
  if (locked === alreadyLocked) return;

  if (locked) {
    store[canonical] = { lockedAt: new Date().toISOString() };
  } else {
    delete store[canonical];
  }

  const payload = JSON.stringify(store, null, 2);
  const r2 = getR2();
  if (r2) {
    await r2.client.send(
      new PutObjectCommand({
        Bucket: r2.config.bucket,
        Key: 'meta/_locked-orders.json',
        Body: payload,
        ContentType: 'application/json',
      })
    );
    return;
  }
  ensureLocalUploadsDir();
  const tmpPath = `${LOCKED_ORDERS_FILE}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  await fs.promises.writeFile(tmpPath, payload, 'utf8');
  await fs.promises.rename(tmpPath, LOCKED_ORDERS_FILE);
}

export async function isOrderLookupLocked(
  rawOrderCode?: string,
  portal?: PortalPaymentSnapshot | null
): Promise<boolean> {
  const canonical = canonicalizePaymentOrderCode(rawOrderCode || '');
  if (canonical.length < 4) return false;
  if (
    portal?.found &&
    portal.orderStatus === 'completed' &&
    portal.paymentStatus === 'fully_paid'
  ) {
    return true;
  }
  const lockedMap = await getLockedLookupOrders();
  return Boolean(lockedMap[canonical]);
}

async function isFileOrderLookupLocked(
  meta: StoredFileMeta,
  queryOrderCode?: string
): Promise<boolean> {
  const cleanMetaCode = String(meta.orderCode || '').trim().toUpperCase();
  const hasRealMetaCode =
    Boolean(cleanMetaCode) &&
    cleanMetaCode !== 'INQUIRY' &&
    !cleanMetaCode.startsWith('REQ-');
  if (hasRealMetaCode && (await isOrderLookupLocked(cleanMetaCode))) {
    return true;
  }
  const cleanQueryCode = String(queryOrderCode || '').trim().toUpperCase();
  if (cleanQueryCode && cleanQueryCode.length >= 4 && cleanQueryCode !== cleanMetaCode) {
    if (await isOrderLookupLocked(cleanQueryCode)) {
      return true;
    }
  }
  return false;
}

interface PortalPaymentSnapshot {
  found: boolean;
  exactOrderCode: string;
  orderStatus: string;
  paymentStatus: string;
  totalAmount: number;
  paidAmount: number;
  remaining: number;
  attachmentUrls: string[];
}

interface ResolvedOrderPaymentState {
  canonical: string;
  exactOrderCode: string;
  paidConfirmed: boolean;
  totalReceived: number;
  confirmedAt: string | null;
  latestTx: {
    amount: number;
    gateway: string;
    referenceCode: string;
    transactionDate: string;
  } | null;
  portal: PortalPaymentSnapshot | null;
  unlockedLinks: Record<string, string>;
}

function timingSafeEqualUtf8(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export async function fetchPortalPaymentSnapshot(
  orderCode: string,
  knownExactCode?: string,
  readDocument: FirestoreDocumentReader = readFirestoreDocument
): Promise<PortalPaymentSnapshot> {
  const { projectId, databaseId } = getFirebaseConfig();
  const candidates = reconstructPortalCodeCandidates(orderCode, knownExactCode);
  if (!projectId || candidates.length === 0) {
    return {
      found: false,
      exactOrderCode: '',
      orderStatus: '',
      paymentStatus: '',
      totalAmount: 0,
      paidAmount: 0,
      remaining: 0,
      attachmentUrls: [],
    };
  }
  for (const candidate of candidates) {
    try {
      const resp = await readDocument({
        projectId, databaseId, documentPath: ['trackingPortals', candidate],
      });
      if (!resp.ok) continue;
      const json = (await resp.json()) as {
        fields?: Record<
          string,
          {
            integerValue?: string;
            doubleValue?: number;
            stringValue?: string;
            arrayValue?: {
              values?: Array<{
                mapValue?: {
                  fields?: Record<string, { stringValue?: string }>;
                };
              }>;
            };
          }
        >;
      };
      const readNum = (f?: { integerValue?: string; doubleValue?: number }) =>
        f?.integerValue
          ? Number(f.integerValue)
          : typeof f?.doubleValue === 'number'
          ? f.doubleValue
          : 0;
      const totalAmount = readNum(json.fields?.totalAmount);
      const paidAmount = readNum(json.fields?.paidAmount);
      const orderStatus = String(json.fields?.orderStatus?.stringValue || '');
      const paymentStatus = String(json.fields?.paymentStatus?.stringValue || '');
      const rawAtts = json.fields?.attachments?.arrayValue?.values || [];
      const attachmentUrls: string[] = [];
      for (const item of rawAtts) {
        const u = item?.mapValue?.fields?.fileIdOrUrl?.stringValue;
        if (typeof u === 'string' && u.trim()) {
          attachmentUrls.push(u.trim());
        }
      }
      return {
        found: true,
        exactOrderCode: String(json.fields?.orderCode?.stringValue || candidate),
        orderStatus,
        paymentStatus,
        totalAmount,
        paidAmount,
        remaining: Math.max(0, totalAmount - paidAmount),
        attachmentUrls,
      };
    } catch {
      // try next candidate
    }
  }
  return {
    found: false,
    exactOrderCode: '',
    orderStatus: '',
    paymentStatus: '',
    totalAmount: 0,
    paidAmount: 0,
    remaining: 0,
    attachmentUrls: [],
  };
}

async function resolveOrderPaymentState(
  rawOrderCode?: string,
  options?: { skipFirestoreIfConfirmed?: boolean }
): Promise<ResolvedOrderPaymentState> {
  const canonical = canonicalizePaymentOrderCode(rawOrderCode || '');
  if (!canonical) {
    return {
      canonical: '',
      exactOrderCode: '',
      paidConfirmed: false,
      totalReceived: 0,
      confirmedAt: null,
      latestTx: null,
      portal: null,
      unlockedLinks: {},
    };
  }

  const [codeIndex, ledger] = await Promise.all([
    getOrderCodeIndex(),
    getPayPersonalLedger(),
  ]);
  const knownExact = codeIndex[canonical] || '';
  const hit = findLedgerEntry(ledger, rawOrderCode || knownExact);
  let entry = hit?.entry || null;
  let paidConfirmed = Boolean(entry?.paidConfirmed);
  let portal: PortalPaymentSnapshot | null = null;

  if (!paidConfirmed || !options?.skipFirestoreIfConfirmed) {
    portal = await fetchPortalPaymentSnapshot(rawOrderCode || canonical, knownExact);
    if (portal.found && portal.exactOrderCode) {
      void registerOrderCodeInIndex(portal.exactOrderCode);
    }
    if (!paidConfirmed && portal.found) {
      const ledgerReceived = entry?.totalReceived || 0;
      const shouldConfirm =
        portal.paymentStatus === 'fully_paid' ||
        (portal.totalAmount > 0 && portal.remaining <= 0) ||
        (portal.totalAmount > 0 && ledgerReceived >= portal.totalAmount);
      if (shouldConfirm) {
        paidConfirmed = true;
        if (entry && !entry.paidConfirmed) {
          const promotedAt = new Date().toISOString();
          await withLedgerLock(async () => {
            const freshLedger = await getPayPersonalLedger();
            const freshHit = findLedgerEntry(freshLedger, canonical);
            if (freshHit && !freshHit.entry.paidConfirmed) {
              freshHit.entry.paidConfirmed = true;
              freshHit.entry.confirmedAt = freshHit.entry.confirmedAt || promotedAt;
              freshHit.entry.updatedAt = promotedAt;
              freshLedger[freshHit.key] = freshHit.entry;
              await savePayPersonalLedger(freshLedger);
              entry = freshHit.entry;
            }
          }).catch(() => undefined);
        }
      }
    }
  }

  let unlockedLinks: Record<string, string> = {};
  if (paidConfirmed) {
    const protectedLinksMap = await getProtectedOrderLinks();
    unlockedLinks = protectedLinksMap[canonical] || {};
  }

  const latest = entry?.transactions?.[0];
  return {
    canonical,
    exactOrderCode: portal?.exactOrderCode || knownExact || String(rawOrderCode || '').trim().toUpperCase(),
    paidConfirmed,
    totalReceived: entry?.totalReceived || 0,
    confirmedAt: entry?.confirmedAt || null,
    latestTx: latest
      ? {
          amount: latest.amount,
          gateway: latest.gateway,
          referenceCode: latest.referenceCode,
          transactionDate: latest.transactionDate,
        }
      : null,
    portal,
    unlockedLinks,
  };
}

async function isFileUnlockedByPayment(
  meta: StoredFileMeta,
  queryOrderCode?: string
): Promise<boolean> {
  const cleanMetaCode = String(meta.orderCode || '').trim().toUpperCase();
  const hasRealMetaCode =
    Boolean(cleanMetaCode) &&
    cleanMetaCode !== 'INQUIRY' &&
    !cleanMetaCode.startsWith('REQ-');

  if (hasRealMetaCode) {
    const state = await resolveOrderPaymentState(cleanMetaCode, {
      skipFirestoreIfConfirmed: true,
    });
    if (state.paidConfirmed) {
      if (meta.isLocked) {
        void saveFileMeta({ ...meta, isLocked: false }).catch(() => undefined);
      }
      return true;
    }
  }

  const cleanQueryCode = String(queryOrderCode || '').trim().toUpperCase();
  if (
    cleanQueryCode &&
    cleanQueryCode.length >= 4 &&
    cleanQueryCode !== cleanMetaCode
  ) {
    const state = await resolveOrderPaymentState(cleanQueryCode, {
      skipFirestoreIfConfirmed: false,
    });
    const expectedPath = `/api/files/${meta.fileId}`;
    const belongsToOrder = Boolean(
      state.portal?.found &&
        state.portal.attachmentUrls.some((u) => u.split('?')[0] === expectedPath)
    );
    if (state.paidConfirmed && belongsToOrder) {
      if (meta.isLocked || !hasRealMetaCode) {
        void saveFileMeta({
          ...meta,
          isLocked: false,
          orderCode: sanitizeOrderCodeForR2(state.exactOrderCode || cleanQueryCode) || meta.orderCode,
        }).catch(() => undefined);
      }
      return true;
    }
  }

  return false;
}

async function resolveServerAiProviderKey(
  provider: string,
  transientKey?: string,
  req?: Request
): Promise<string> {
  const explicit = (transientKey || '').trim();
  if (explicit) return explicit;
  const vault = await loadAiProviderKeysUnified(req?.headers?.cookie);
  const vaultKey = (vault[provider as AiProviderKeyName] || '').trim();
  if (vaultKey) return vaultKey;
  return getEnvAiProviderKey(provider);
}

async function getConfiguredAiProvidersStatus(
  req?: Request
): Promise<Record<AiProviderKeyName, boolean>> {
  const vault = await loadAiProviderKeysUnified(req?.headers?.cookie);
  return buildConfiguredAiProvidersMap(vault);
}

async function getFileMeta(fileId: string): Promise<StoredFileMeta | null> {
  const r2 = getR2();
  if (r2) {
    try {
      const resp = await r2.client.send(
        new GetObjectCommand({
          Bucket: r2.config.bucket,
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
  const r2 = getR2();
  if (r2) {
    const objectKey = explicitR2Key || r2FileKey(storedName);
    await r2.client.send(
      new PutObjectCommand({
        Bucket: r2.config.bucket,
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
  const r2 = getR2();
  if (r2 && meta.storageProvider !== 'local-disk') {
    const primaryKey = meta.r2Key || r2FileKey(meta.storedName);
    try {
      const resp = await r2.client.send(
        new GetObjectCommand({
          Bucket: r2.config.bucket,
          Key: primaryKey,
        })
      );
      return await streamToBuffer(resp.Body);
    } catch {
      if (meta.r2Key && meta.r2Key !== r2FileKey(meta.storedName)) {
        try {
          const fallbackResp = await r2.client.send(
            new GetObjectCommand({
              Bucket: r2.config.bucket,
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

  const r2 = getR2();
  if (r2 && existing.storageProvider !== 'local-disk' && safeCode) {
    const oldKey = existing.r2Key || r2FileKey(existing.storedName);
    const backupKey = buildR2ObjectKey(
      existing.storedName,
      safeCode,
      existing.category,
      'backup'
    );
    if (oldKey !== backupKey) {
      try {
        await r2.client.send(
          new CopyObjectCommand({
            Bucket: r2.config.bucket,
            CopySource: `${r2.config.bucket}/${oldKey
              .split('/')
              .map((seg) => encodeURIComponent(seg))
              .join('/')}`,
            Key: backupKey,
          })
        );
        await r2.client
          .send(
            new DeleteObjectCommand({
              Bucket: r2.config.bucket,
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
  const r2 = getR2();

  if (r2) {
    const keysToDelete = new Set<string>([r2MetaKey(fileId)]);
    if (existing?.r2Key) {
      keysToDelete.add(existing.r2Key);
    }
    if (existing?.storedName) {
      keysToDelete.add(r2FileKey(existing.storedName));
    }
    await Promise.all(
      Array.from(keysToDelete).map((key) =>
        r2.client
          .send(
            new DeleteObjectCommand({
              Bucket: r2.config.bucket,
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

async function requireTeamAuth(
  req: Request,
  res: Response,
  next: NextFunction
) {
  const result = await verifyTeamBearerToken(req.headers.authorization);
  if (!result.ok) {
    res.status(result.status).json({
      error: result.error,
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
  if (!result.ok) {
    res.status(result.status).json({
      error: result.error,
    });
    return;
  }
  if (!result.isAdmin) {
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
  '.7z',
  '.sav',
  '.dta',
  '.sps',
  '.do',
  '.r',
  '.py',
  '.ipynb',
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

interface NormalizedInputImage {
  dataUrl: string;
  mimeType: string;
  base64Data: string;
}

function normalizeInputImages(raw: unknown): NormalizedInputImage[] {
  if (!Array.isArray(raw)) return [];
  const out: NormalizedInputImage[] = [];
  for (const item of raw.slice(0, 8)) {
    if (!item || typeof item !== 'object') continue;
    const rawUrl = (item as { dataUrl?: unknown }).dataUrl;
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

async function buildPdfPageRangeBuffer(
  rawBytes: Buffer,
  startIdx0: number,
  endIdx0: number
): Promise<{
  bytes: Uint8Array;
  originalPages: number;
  servedPages: number;
  startPage: number;
  endPage: number;
}> {
  const srcDoc = await PDFDocument.load(rawBytes);
  const originalPages = srcDoc.getPageCount();
  const safeStart = Math.max(0, Math.min(originalPages - 1, startIdx0));
  const safeEnd = Math.max(safeStart, Math.min(originalPages - 1, endIdx0));
  const servedPages = safeEnd - safeStart + 1;

  if (safeStart === 0 && safeEnd >= originalPages - 1) {
    return {
      bytes: rawBytes,
      originalPages,
      servedPages: originalPages,
      startPage: 1,
      endPage: originalPages,
    };
  }

  const outDoc = await PDFDocument.create();
  const pageIndices: number[] = [];
  for (let i = safeStart; i <= safeEnd; i++) {
    pageIndices.push(i);
  }
  const copied = await outDoc.copyPages(srcDoc, pageIndices);
  copied.forEach((p) => outDoc.addPage(p));
  const trimmedBytes = await outDoc.save();
  return {
    bytes: trimmedBytes,
    originalPages,
    servedPages,
    startPage: safeStart + 1,
    endPage: safeEnd + 1,
  };
}

export function createApiApp(): express.Express {
  const app = express();
  app.disable('x-powered-by');
  app.use(
    express.json({
      limit: '12mb',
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
  const handleSessionVerify = async (req: Request, res: Response) => {
    const verified = await verifyTeamBearerToken(req.headers.authorization);
    if (!verified.ok) {
      res.status(verified.status).json({
        ok: false,
        authorized: false,
        isAdmin: false,
        isOwner: false,
        isRevoked: Boolean(verified.isRemovedLegacy),
        isRemovedLegacy: Boolean(verified.isRemovedLegacy),
        error: verified.error,
      });
      return;
    }
    res.json({
      ok: true,
      authorized: true,
      uid: verified.uid,
      email: verified.email,
      role: verified.role,
      isAdmin: verified.isAdmin,
      isOwner: verified.role === 'owner',
      isRevoked: false,
      isRemovedLegacy: false,
    });
  };
  app.post('/api/auth/session-verify', handleSessionVerify);
  app.get('/api/auth/session-verify', handleSessionVerify);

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
    const r2 = getR2();
    let r2Connected = false;
    if (r2) {
      try {
        await r2.client.send(new HeadBucketCommand({ Bucket: r2.config.bucket }));
        r2Connected = true;
      } catch {
        r2Connected = false;
      }
    }

    const tgEnv = inspectTelegramEnv();
    res.json({
      ok: true,
      storageProvider: r2 ? 'cloudflare-r2' : 'local-disk',
      r2Configured: Boolean(r2),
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

  app.get('/api/notifications/telegram/preferences', requireTeamAuth, async (_req, res) => {
    const preferences = await getNotificationPrefs();
    res.json({ ok: true, preferences });
  });

  const handleSaveTelegramPrefs = async (req: Request, res: Response) => {
    const prefs: StoredNotificationPrefs = {
      telegramNotifyRevision: req.body?.telegramNotifyRevision !== false,
      telegramNotifyMessage: req.body?.telegramNotifyMessage !== false,
      telegramNotifyDeadline: req.body?.telegramNotifyDeadline !== false,
      updatedAt: new Date().toISOString(),
    };
    try {
      await saveNotificationPrefs(prefs);
      res.json({ ok: true, preferences: prefs });
    } catch {
      res.status(500).json({ ok: false, error: 'Không thể lưu tùy chọn Telegram phía máy chủ.' });
    }
  };
  app.post('/api/notifications/telegram/preferences', requireAdminAuth, handleSaveTelegramPrefs);
  app.put('/api/notifications/telegram/preferences', requireAdminAuth, handleSaveTelegramPrefs);

  app.post('/api/notifications/telegram/test', requireTeamAuth, async (_req, res) => {
    const result = await dispatchTelegramHtml(
      [
        '<b>AssignMart · Kiểm tra kết nối Telegram Bot</b>',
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

    const html = [`<b>${escapeTelegramHtml(title || 'AssignMart Thông báo')}</b>`, ...lines].join('\n');
    const result = await dispatchTelegramHtml(html);
    if (!result.ok) {
      res.status(502).json({ ok: false, error: result.error });
      return;
    }
    res.json({ ok: true });
  });

  app.post('/api/notifications/telegram/client-event', async (req, res) => {
    const authHeader = req.headers.authorization || '';
    const idToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const tokenCheck = await verifyFirebaseIdToken(idToken);
    if (!tokenCheck.ok) {
      res.status(401).json({ ok: false, error: tokenCheck.error });
      return;
    }

    const rl = checkIpRateLimit(
      'tg-client-event',
      getClientIp(req),
      12,
      600_000
    );
    if (!rl.allowed) {
      res.setHeader('Retry-After', String(rl.retryAfterSeconds));
      res.status(429).json({
        ok: false,
        error: 'Quá nhiều yêu cầu thông báo từ địa chỉ IP này. Vui lòng thử lại sau.',
      });
      return;
    }

    const cfg = resolveTelegramConfig();
    if (!cfg) {
      res.json({ ok: false, skipped: true });
      return;
    }

    const rawOrderCode =
      typeof req.body?.orderCode === 'string' ? req.body.orderCode.trim() : '';
    const eventType =
      req.body?.eventType === 'revision' || req.body?.eventType === 'message'
        ? req.body.eventType
        : '';
    const recordId =
      typeof req.body?.recordId === 'string' ? req.body.recordId.trim() : '';

    if (
      !rawOrderCode ||
      !/^[A-Za-z0-9_-]{3,40}$/.test(rawOrderCode) ||
      !eventType ||
      !/^[A-Za-z0-9_-]{3,80}$/.test(recordId)
    ) {
      res.status(400).json({ ok: false, error: 'Dữ liệu sự kiện không hợp lệ.' });
      return;
    }
    const orderCode = rawOrderCode.toUpperCase();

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

    const verified = await verifyFirestoreClientEventRecord({
      orderCode,
      eventType,
      recordId,
      actorUid: tokenCheck.uid,
      idToken,
    });
    if (!verified.ok) {
      if (verified.skipped) {
        res.json({ ok: true, skipped: true });
        return;
      }
      res.status(verified.status).json({ ok: false, error: verified.error });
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
      `Người gửi: ${escapeTelegramHtml(verified.senderName)}`,
      `Nội dung: ${escapeTelegramHtml(verified.summary)}`,
    ].join('\n');

    const result = await dispatchTelegramHtml(html);
    if (!result.ok) {
      res.status(502).json({ ok: false, error: result.error });
      return;
    }
    res.json({ ok: true });
  });

  app.post('/api/notifications/telegram/new-inquiry', async (req, res) => {
    const rl = checkIpRateLimit(
      'tg-new-inquiry',
      getClientIp(req),
      6,
      600_000
    );
    if (!rl.allowed) {
      res.setHeader('Retry-After', String(rl.retryAfterSeconds));
      res.status(429).json({
        ok: false,
        error: 'Bạn đã gửi quá nhiều phiếu đăng ký liên tiếp. Vui lòng thử lại sau ít phút.',
      });
      return;
    }

    const cfg = resolveTelegramConfig();
    if (!cfg) {
      res.json({ ok: false, skipped: true });
      return;
    }

    const inquiryCode =
      typeof req.body?.inquiryCode === 'string'
        ? req.body.inquiryCode.trim().toUpperCase().slice(0, 40)
        : '';
    const customerName =
      typeof req.body?.customerName === 'string'
        ? req.body.customerName.trim().slice(0, 120)
        : '';
    const contactInfo =
      typeof req.body?.contactInfo === 'string'
        ? req.body.contactInfo.trim().slice(0, 160)
        : '';
    const serviceType =
      typeof req.body?.serviceType === 'string'
        ? req.body.serviceType.trim().slice(0, 100)
        : '';
    const subject =
      typeof req.body?.subject === 'string'
        ? req.body.subject.trim().slice(0, 120)
        : '';
    const topic =
      typeof req.body?.topic === 'string'
        ? req.body.topic.trim().slice(0, 240)
        : '';
    const wordCount =
      typeof req.body?.wordCount === 'number' && Number.isFinite(req.body.wordCount)
        ? Math.max(0, Math.min(500_000, Math.round(req.body.wordCount)))
        : 0;
    const citationStyle =
      typeof req.body?.citationStyle === 'string'
        ? req.body.citationStyle.trim().slice(0, 30)
        : 'APA';
    const deadlineAt =
      typeof req.body?.deadlineAt === 'number' && Number.isFinite(req.body.deadlineAt)
        ? req.body.deadlineAt
        : 0;
    const notes =
      typeof req.body?.notes === 'string' ? req.body.notes.trim().slice(0, 600) : '';
    const attachmentNames = Array.isArray(req.body?.attachmentNames)
      ? req.body.attachmentNames
          .filter(
            (n: unknown): n is string =>
              typeof n === 'string' && n.trim().length > 0
          )
          .slice(0, 5)
          .map((n: string) => n.trim().slice(0, 120))
      : [];

    if (
      !inquiryCode ||
      !/^[A-Z0-9_-]{3,40}$/.test(inquiryCode) ||
      !customerName ||
      !contactInfo ||
      !subject ||
      !topic
    ) {
      res.status(400).json({
        ok: false,
        error: 'Thiếu thông tin bắt buộc của phiếu đăng ký.',
      });
      return;
    }

    const deadlineStr =
      deadlineAt > 0
        ? new Date(deadlineAt).toLocaleString('vi-VN', {
            timeZone: 'Asia/Ho_Chi_Minh',
            day: '2-digit',
            month: '2-digit',
            year: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
          })
        : 'Chưa xác định';

    const lines = [
      `🆕 <b>AssignMart · ĐƠN ĐĂNG KÝ MỚI (#${escapeTelegramHtml(inquiryCode)})</b>`,
      `👤 <b>Khách hàng:</b> ${escapeTelegramHtml(customerName)}`,
      `📱 <b>Liên hệ (Zalo/FB):</b> <code>${escapeTelegramHtml(contactInfo)}</code>`,
      `📌 <b>Dịch vụ:</b> ${escapeTelegramHtml(serviceType || 'Hỗ trợ học thuật')}`,
      `📚 <b>Môn học:</b> ${escapeTelegramHtml(subject)}`,
      `📝 <b>Đề tài:</b> ${escapeTelegramHtml(topic)}`,
      `📏 <b>Độ dài & Chuẩn:</b> ${wordCount > 0 ? `${wordCount.toLocaleString('vi-VN')} từ` : 'Chưa rõ'} · ${escapeTelegramHtml(citationStyle)}`,
      `⏰ <b>Deadline:</b> ${escapeTelegramHtml(deadlineStr)}`,
    ];
    if (attachmentNames.length > 0) {
      lines.push(
        `📎 <b>Tệp đề bài đính kèm (${attachmentNames.length}):</b> ${escapeTelegramHtml(
          attachmentNames.join(', ')
        )}`
      );
    }
    if (notes) {
      lines.push(`💬 <b>Ghi chú:</b> ${escapeTelegramHtml(notes)}`);
    }
    lines.push(
      '',
      '👉 Mở <b>Cổng Admin → Tab Đơn hàng → Đơn đăng ký mới</b> để duyệt và tạo đơn trực tiếp.'
    );

    const result = await dispatchTelegramHtml(lines.join('\n'));
    if (!result.ok) {
      res.status(502).json({ ok: false, error: result.error });
      return;
    }
    res.json({ ok: true });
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
        'attachment; filename="assignmart-hix-bridge-v1.6.0.zip"'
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
      if (
        !req.file.size ||
        req.file.size <= 0 ||
        !req.file.buffer ||
        req.file.buffer.length <= 0
      ) {
        const tempPath = (req.file as Express.Multer.File & { path?: string }).path;
        if (tempPath) {
          await fs.promises.unlink(tempPath).catch(() => undefined);
        }
        res.status(400).json({ error: 'Tệp tải lên đang bị trống (0 bytes).' });
        return;
      }

      if (hasExecutableBinaryMagic(req.file.buffer)) {
        res.status(400).json({
          error: 'Tệp thực thi hoặc mã nhị phân không được phép tải lên vì lý do bảo mật.',
        });
        return;
      }

      const fileId = `${Date.now()}_${crypto.randomBytes(6).toString('hex')}`;
      const ext = sanitizeExt(req.file.originalname);
      const storedName = `${fileId}${ext}`;
      const category = parseCategory(req.body?.category);
      const isLocked =
        req.body?.isLocked === undefined
          ? category === 'turnitin'
          : req.body.isLocked === 'true' || req.body.isLocked === true;
      const orderCode = sanitizeOrderCodeForR2(req.body?.orderCode);
      const rawRole = typeof req.body?.versionRole === 'string' ? req.body.versionRole.trim() : '';
      const versionRole: 'latest' | 'backup' | 'attachment' =
        rawRole === 'latest' || rawRole === 'backup' ? rawRole : 'attachment';
      const previewMaxPages = Math.max(
        1,
        Math.min(999, Number(req.body?.previewMaxPages) || 2)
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
      const r2 = getR2();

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
        storageProvider: r2 ? 'cloudflare-r2' : 'local-disk',
        orderCode: orderCode || undefined,
        r2Key: r2 ? targetR2Key : undefined,
        versionRole,
      };

      try {
        await saveFileBinary(storedName, req.file.buffer, mimeType, targetR2Key);
        await saveFileMeta(meta);
        if (orderCode) {
          void registerOrderCodeInIndex(orderCode);
        }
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
        const safeDetail = errCode
          ? ` (${errCode}${httpCode ? ` / HTTP ${httpCode}` : ''})`
          : '';
        res.status(500).json({
          error: r2
            ? `Không thể lưu tệp lên bộ nhớ đám mây${safeDetail}. Vui lòng kiểm tra cấu hình máy chủ.`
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
    const r2 = getR2();
    if (!r2) {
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
    if (sizeBytes <= 0) {
      res.status(400).json({
        error: 'Tệp tải lên đang bị trống (0 bytes).',
      });
      return;
    }
    if (sizeBytes > 25 * 1024 * 1024) {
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
        Bucket: r2.config.bucket,
        Key: targetR2Key,
        ContentType: mimeType,
        ContentLength: sizeBytes,
      });
      const uploadUrl = await getSignedUrl(r2.client, command, {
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
    const r2 = getR2();
    if (!r2) {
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
    const expectedR2Key = buildR2ObjectKey(
      storedName,
      orderCode || undefined,
      category,
      versionRole
    );
    const providedR2Key =
      typeof req.body?.r2Key === 'string' ? req.body.r2Key.trim() : '';

    if (
      !/^[a-zA-Z0-9_]+$/.test(fileId) ||
      !storedName ||
      path.basename(storedName) !== storedName ||
      storedName.includes('..') ||
      storedName.startsWith('.') ||
      /[\/\\]/.test(storedName) ||
      !fileName
    ) {
      res.status(400).json({ error: 'Thông tin tệp xác nhận không hợp lệ.' });
      return;
    }

    if (
      providedR2Key &&
      (providedR2Key.includes('..') ||
        providedR2Key.includes('.secrets') ||
        providedR2Key.includes('\\') ||
        providedR2Key !== expectedR2Key)
    ) {
      res.status(403).json({
        error: 'Khóa lưu trữ tệp (r2Key) không hợp lệ hoặc không khớp.',
      });
      return;
    }

    try {
      const headResp = await r2.client.send(
        new HeadObjectCommand({
          Bucket: r2.config.bucket,
          Key: expectedR2Key,
        })
      );

      if (
        typeof headResp.ContentLength === 'number' &&
        headResp.ContentLength <= 0
      ) {
        res.status(400).json({ error: 'Tệp tải lên đang bị trống (0 bytes).' });
        return;
      }

      const meta: StoredFileMeta = {
        fileId,
        storedName,
        originalName: fileName,
        mimeType,
        sizeBytes,
        isLocked:
          req.body?.isLocked === undefined
            ? category === 'turnitin'
            : Boolean(req.body.isLocked),
        category,
        previewMaxPages: Math.max(
          1,
          Math.min(999, Number(req.body?.previewMaxPages) || 2)
        ),
        turnitinScorePage: Math.max(
          1,
          Number(req.body?.turnitinScorePage) || 1
        ),
        uploadedAt: new Date().toISOString(),
        storageProvider: 'cloudflare-r2',
        orderCode: orderCode || undefined,
        r2Key: expectedR2Key,
        versionRole,
      };

      await saveFileMeta(meta);
      if (orderCode) {
        void registerOrderCodeInIndex(orderCode);
      }
      res.json({
        fileId,
        fileName,
        mimeType,
        sizeBytes,
        url: `/api/files/${fileId}`,
        r2Key: expectedR2Key,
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
  const enforcePublicUploadRateLimit = (
    req: Request,
    res: Response,
    next: NextFunction
  ) => {
    const rl = checkIpRateLimit(
      'public-upload',
      getClientIp(req),
      15,
      600_000
    );
    if (!rl.allowed) {
      res.setHeader('Retry-After', String(rl.retryAfterSeconds));
      res.status(429).json({
        error: 'Bạn đã tải lên quá nhiều tệp liên tiếp. Vui lòng thử lại sau ít phút.',
      });
      return;
    }
    next();
  };

  app.post(
    '/api/files/public-inquiry-upload',
    enforcePublicUploadRateLimit,
    upload.single('file'),
    async (req, res) => {
      if (!req.file) {
        res.status(400).json({ error: 'Không có tệp đề bài nào được gửi lên.' });
        return;
      }
      if (
        !req.file.size ||
        req.file.size <= 0 ||
        !req.file.buffer ||
        req.file.buffer.length <= 0
      ) {
        const tempPath = (req.file as Express.Multer.File & { path?: string }).path;
        if (tempPath) {
          await fs.promises.unlink(tempPath).catch(() => undefined);
        }
        res.status(400).json({ error: 'Tệp tải lên đang bị trống (0 bytes).' });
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

      if (hasExecutableBinaryMagic(req.file.buffer)) {
        res.status(400).json({
          error: 'Tệp thực thi hoặc mã nhị phân không được phép tải lên vì lý do bảo mật.',
        });
        return;
      }

      const fileId = `${Date.now()}_${crypto.randomBytes(6).toString('hex')}`;
      const ext = sanitizeExt(originalName);
      const storedName = `${fileId}${ext}`;
      const inquiryTag =
        sanitizeOrderCodeForR2(req.body?.inquiryCode) || 'INQUIRY';
      const targetR2Key = `inquiries/${inquiryTag}/${storedName}`;
      const r2 = getR2();

      const meta: StoredFileMeta = {
        fileId,
        storedName,
        originalName,
        mimeType,
        sizeBytes: req.file.size,
        isLocked: false,
        category: 'brief',
        previewMaxPages: 999,
        turnitinScorePage: 1,
        uploadedAt: new Date().toISOString(),
        storageProvider: r2 ? 'cloudflare-r2' : 'local-disk',
        orderCode: inquiryTag,
        r2Key: r2 ? targetR2Key : undefined,
        versionRole: 'attachment',
      };

      try {
        await saveFileBinary(storedName, req.file.buffer, mimeType, targetR2Key);
        await saveFileMeta(meta);
      } catch (err) {
        console.error('Public inquiry file upload error:', err);
        res.status(500).json({
          error: r2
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
  app.post('/api/files/public-inquiry-presign', enforcePublicUploadRateLimit, async (req, res) => {
    const r2 = getR2();
    if (!r2) {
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
    if (sizeBytes <= 0) {
      res.status(400).json({
        error: 'Tệp tải lên đang bị trống (0 bytes).',
      });
      return;
    }
    if (sizeBytes > 20 * 1024 * 1024) {
      res.status(413).json({
        error: 'Kích thước tệp vượt quá giới hạn 20 MB.',
      });
      return;
    }

    const fileId = `${Date.now()}_${crypto.randomBytes(6).toString('hex')}`;
    const ext = sanitizeExt(fileName);
    const storedName = `${fileId}${ext}`;
    const targetR2Key = `inquiries/${inquiryTag}/${storedName}`;

    const signPublicInquiryConfirmToken = (payload: {
      fileId: string;
      storedName: string;
      r2Key: string;
      fileName: string;
      mimeType: string;
      exp: number;
    }): string => {
      const secret =
        cleanEnvValue(process.env.R2_SECRET_ACCESS_KEY) ||
        cleanEnvValue(process.env.PAY_PERSONAL_SECRET) ||
        'assignmart-inquiry-confirm-v1';
      const bodyStr = `${payload.fileId}|${payload.storedName}|${payload.r2Key}|${payload.fileName}|${payload.mimeType}|${payload.exp}`;
      const sig = crypto.createHmac('sha256', secret).update(bodyStr).digest('hex');
      return `${payload.exp}.${sig}`;
    };

    try {
      const command = new PutObjectCommand({
        Bucket: r2.config.bucket,
        Key: targetR2Key,
        ContentType: mimeType,
        ContentLength: sizeBytes,
      });
      const uploadUrl = await getSignedUrl(r2.client, command, {
        expiresIn: 300,
      });
      const confirmExp = Math.floor(Date.now() / 1000) + 600;
      const confirmToken = signPublicInquiryConfirmToken({
        fileId,
        storedName,
        r2Key: targetR2Key,
        fileName,
        mimeType,
        exp: confirmExp,
      });
      res.json({
        uploadUrl,
        fileId,
        storedName,
        fileName,
        mimeType,
        sizeBytes,
        r2Key: targetR2Key,
        confirmToken,
        url: `/api/files/${fileId}`,
      });
    } catch (err) {
      console.error('Public inquiry presign R2 error:', err);
      res.status(500).json({
        error: 'Không thể tạo liên kết tải lên Cloudflare R2.',
      });
    }
  });

  app.post('/api/files/public-inquiry-confirm', enforcePublicUploadRateLimit, async (req, res) => {
    const r2 = getR2();
    if (!r2) {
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
    const expectedR2Key = `inquiries/${inquiryTag}/${storedName}`;
    const providedR2Key =
      typeof req.body?.r2Key === 'string' ? req.body.r2Key.trim() : '';
    const confirmToken =
      typeof req.body?.confirmToken === 'string' ? req.body.confirmToken.trim() : '';

    if (
      !/^[a-zA-Z0-9_]+$/.test(fileId) ||
      !storedName ||
      path.basename(storedName) !== storedName ||
      storedName.includes('..') ||
      storedName.startsWith('.') ||
      /[\/\\]/.test(storedName) ||
      !storedName.startsWith(`${fileId}.`) ||
      !fileName ||
      !isAllowedUpload(fileName, mimeType)
    ) {
      res.status(400).json({ error: 'Thông tin tệp xác nhận không hợp lệ.' });
      return;
    }

    // Verify cryptographic confirmToken issued by /api/files/public-inquiry-presign
    const tokenParts = confirmToken.split('.');
    const tokenExp = Number(tokenParts[0] || 0);
    const tokenSig = tokenParts[1] || '';
    const secret =
      cleanEnvValue(process.env.R2_SECRET_ACCESS_KEY) ||
      cleanEnvValue(process.env.PAY_PERSONAL_SECRET) ||
      'assignmart-inquiry-confirm-v1';
    const expectedBody = `${fileId}|${storedName}|${expectedR2Key}|${fileName}|${mimeType}|${tokenExp}`;
    const expectedSig = crypto.createHmac('sha256', secret).update(expectedBody).digest('hex');
    if (
      !tokenSig ||
      !Number.isFinite(tokenExp) ||
      tokenExp < Math.floor(Date.now() / 1000) ||
      !timingSafeEqualUtf8(tokenSig, expectedSig)
    ) {
      res.status(403).json({ error: 'Mã xác thực phiên tải tệp không hợp lệ hoặc đã hết hạn.' });
      return;
    }

    if (
      providedR2Key &&
      (providedR2Key.includes('..') ||
        providedR2Key.includes('.secrets') ||
        providedR2Key.includes('\\') ||
        providedR2Key !== expectedR2Key)
    ) {
      res.status(403).json({
        error: 'Khóa lưu trữ tệp (r2Key) không hợp lệ hoặc không khớp.',
      });
      return;
    }

    // Never allow overwriting existing metadata for any fileId
    const existingMeta = await getFileMeta(fileId);
    if (existingMeta) {
      res.status(409).json({ error: 'Mã tệp đã tồn tại, không thể ghi đè.' });
      return;
    }

    try {
      const headResp = await r2.client.send(
        new HeadObjectCommand({
          Bucket: r2.config.bucket,
          Key: expectedR2Key,
        })
      );

      if (
        typeof headResp.ContentLength === 'number' &&
        (headResp.ContentLength <= 0 || headResp.ContentLength > 20 * 1024 * 1024)
      ) {
        res.status(400).json({ error: 'Kích thước tệp tải lên không hợp lệ (1B - 20MB).' });
        return;
      }

      const verifiedSize =
        typeof headResp.ContentLength === 'number' && headResp.ContentLength > 0
          ? headResp.ContentLength
          : sizeBytes;

      const meta: StoredFileMeta = {
        fileId,
        storedName,
        originalName: fileName,
        mimeType,
        sizeBytes: verifiedSize,
        isLocked: false,
        category: 'brief',
        previewMaxPages: 999,
        turnitinScorePage: 1,
        uploadedAt: new Date().toISOString(),
        storageProvider: 'cloudflare-r2',
        orderCode: inquiryTag,
        r2Key: expectedR2Key,
        versionRole: 'attachment',
      };

      await saveFileMeta(meta);
      res.json({
        fileId,
        fileName,
        mimeType,
        sizeBytes: verifiedSize,
        url: `/api/files/${fileId}`,
        r2Key: expectedR2Key,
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

    const teamAuth = res.locals.teamAuth as VerifyTeamBearerResult | undefined;
    const nextLocked = Boolean(req.body?.isLocked);
    if (!(teamAuth?.ok && teamAuth.isAdmin) && meta.isLocked && !nextLocked) {
      res.status(403).json({
        error: 'Chỉ Admin mới có quyền mở khóa tải xuống cho tệp đã khóa thanh toán.',
      });
      return;
    }

    const incomingOrderCode = sanitizeOrderCodeForR2(req.body?.orderCode);
    const updated: StoredFileMeta = {
      ...meta,
      isLocked: nextLocked,
      category: req.body?.category
        ? parseCategory(req.body.category)
        : meta.category,
      previewMaxPages:
        typeof req.body?.previewMaxPages === 'number'
          ? Math.max(1, Math.min(999, req.body.previewMaxPages))
          : meta.previewMaxPages,
      turnitinScorePage:
        typeof req.body?.turnitinScorePage === 'number'
          ? Math.max(1, req.body.turnitinScorePage)
          : meta.turnitinScorePage,
      ...(incomingOrderCode && incomingOrderCode !== 'INQUIRY'
        ? { orderCode: incomingOrderCode }
        : {}),
    };

    await saveFileMeta(updated);
    if (incomingOrderCode && incomingOrderCode !== 'INQUIRY') {
      void registerOrderCodeInIndex(incomingOrderCode);
    }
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
    const isTeamAuthorized = teamAuth.ok;

    try {
      const queryOrderCode =
        typeof req.query.orderCode === 'string' ? req.query.orderCode : undefined;
      if (!isTeamAuthorized && (await isFileOrderLookupLocked(meta, queryOrderCode))) {
        res.status(403).json({
          error: 'Mã đơn hàng đã hoàn tất và được khóa tra cứu.',
          lookupLocked: true,
        });
        return;
      }
      const paymentConfirmed = await isFileUnlockedByPayment(meta, queryOrderCode);
      const isLockedForViewer =
        !isTeamAuthorized && meta.isLocked && !paymentConfirmed;
      const rawPreviewLimit =
        typeof meta.previewMaxPages === 'number' &&
        Number.isFinite(meta.previewMaxPages) &&
        meta.previewMaxPages > 0
          ? Math.floor(meta.previewMaxPages)
          : 3;

      const payload = await buildDocxPreviewPayload({
        fileBuffer,
        fileName: meta.originalName,
        isLockedForViewer,
        rawPreviewLimit,
      });

      res.setHeader('Cache-Control', 'private, no-store');
      res.json(payload);
    } catch (err) {
      console.error('DOCX preview parse error:', err);
      const msg =
        err instanceof Error && err.message.startsWith('Tệp Word')
          ? err.message
          : 'Không thể tạo bản xem trước cho tệp Word này.';
      res.status(err instanceof Error && err.message.startsWith('Tệp Word') ? 422 : 500).json({
        error: msg,
      });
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
    const isTeamAuthorized = teamAuth.ok;
    const wantDownload = req.query.download === '1';
    const wantPreview = req.query.preview === '1';
    const isPdf =
      meta.mimeType.includes('pdf') ||
      meta.originalName.toLowerCase().endsWith('.pdf');
    const isImage =
      meta.mimeType.toLowerCase().startsWith('image/') ||
      /\.(png|jpe?g|webp|gif)$/i.test(meta.originalName);

    res.setHeader('X-Content-Type-Options', 'nosniff');
    const safeName = encodeURIComponent(meta.originalName);

    if (!isTeamAuthorized) {
      const queryOrderCode =
        typeof req.query.orderCode === 'string' ? req.query.orderCode : undefined;
      if (await isFileOrderLookupLocked(meta, queryOrderCode)) {
        res.status(403).json({
          error: 'Mã đơn hàng đã hoàn tất và được khóa tra cứu.',
          lookupLocked: true,
        });
        return;
      }
      const paymentConfirmed = await isFileUnlockedByPayment(meta, queryOrderCode);
      const effectiveLocked =
        !paymentConfirmed &&
        (Boolean(meta.isLocked) ||
          (meta.category === 'turnitin' && meta.isLocked !== false));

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

      if (effectiveLocked && isImage) {
        if (!wantPreview) {
          res.status(403).json({
            error:
              'Tài liệu hình ảnh đang được khóa tải xuống; chỉ hỗ trợ xem trước trực tiếp (?preview=1).',
          });
          return;
        }
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('Content-Type', meta.mimeType);
        res.setHeader(
          'Content-Disposition',
          `inline; filename*=UTF-8''${safeName}`
        );
        res.send(fileBuffer);
        return;
      }

      if (effectiveLocked && isPdf) {
        try {
          const srcDoc = await PDFDocument.load(fileBuffer);
          const totalPages = srcDoc.getPageCount();
          if (totalPages <= 0) {
            res.status(422).json({ error: 'Tệp PDF không có trang hợp lệ.' });
            return;
          }

          let startIdx = 0;
          let endIdx = totalPages - 1;

          if (meta.category === 'turnitin') {
            const scorePage = Math.max(1, meta.turnitinScorePage || 1);
            startIdx = Math.max(0, Math.min(totalPages - 1, scorePage - 1) - 1);
            endIdx = Math.min(totalPages - 1, Math.max(startIdx, scorePage));
          } else {
            const rawPdfLimit =
              typeof meta.previewMaxPages === 'number' &&
              Number.isFinite(meta.previewMaxPages) &&
              meta.previewMaxPages > 0
                ? Math.floor(meta.previewMaxPages)
                : 2;
            const previewLimit =
              rawPdfLimit >= 999 ? totalPages : rawPdfLimit;
            endIdx = Math.min(totalPages - 1, previewLimit - 1);
          }

          const trimmed = await buildPdfPageRangeBuffer(
            fileBuffer,
            startIdx,
            endIdx
          );
          res.setHeader('Cache-Control', 'private, no-store');
          res.setHeader('Content-Type', 'application/pdf');
          res.setHeader('X-Original-Pages', String(trimmed.originalPages));
          res.setHeader('X-Total-Pages', String(totalPages));
          res.setHeader('X-Preview-Start-Page', String(startIdx + 1));
          res.setHeader('X-Preview-End-Page', String(endIdx + 1));
          res.setHeader('X-Preview-Limit', String(endIdx - startIdx + 1));
          res.setHeader(
            'Access-Control-Expose-Headers',
            'X-Original-Pages, X-Total-Pages, X-Preview-Limit, X-Preview-Start-Page, X-Preview-End-Page'
          );
          res.setHeader(
            'Content-Disposition',
            `inline; filename*=UTF-8''${safeName}`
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
    const teamAuth = res.locals.teamAuth as VerifyTeamBearerResult | undefined;
    if (!(teamAuth?.ok && teamAuth.isAdmin) && existingMeta?.isLocked) {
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

  app.get('/api/ai/keys', requireTeamAuth, async (req, res) => {
    const configured = await getConfiguredAiProvidersStatus(req);
    res.json({ ok: true, configured });
  });

  const handleSaveAiKeys = async (req: Request, res: Response) => {
    try {
      const current = await loadAiProviderKeysUnified(req.headers.cookie);
      const next: StoredAiProviderSecrets = { ...current };

      if (req.method === 'DELETE') {
        const targetProvider =
          typeof req.body?.provider === 'string'
            ? req.body.provider.trim()
            : typeof req.query?.provider === 'string'
            ? req.query.provider.trim()
            : '';
        if (
          targetProvider &&
          ALLOWED_AI_PROVIDERS.includes(targetProvider as AiProviderKeyName)
        ) {
          delete next[targetProvider as AiProviderKeyName];
        } else {
          for (const p of ALLOWED_AI_PROVIDERS) {
            delete next[p];
          }
        }
      } else {
        if (
          typeof req.body?.provider === 'string' &&
          ALLOWED_AI_PROVIDERS.includes(req.body.provider as AiProviderKeyName)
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
          for (const p of ALLOWED_AI_PROVIDERS) {
            const val = (req.body.keys as Record<string, unknown>)[p];
            if (val === null) {
              delete next[p];
            } else if (typeof val === 'string' && val.trim()) {
              next[p] = val.trim();
            }
          }
        }
      }

      const saved = await saveAiProviderKeysUnified(next);
      res.setHeader('Set-Cookie', saved.cookieHeader);
      res.json({
        ok: true,
        configured: buildConfiguredAiProvidersMap(saved.secrets),
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error:
          err instanceof Error
            ? `Lỗi lưu API Key vào Server Vault: ${err.message}`
            : 'Không thể lưu API Key vào kho bảo mật Server.',
      });
    }
  };

  app.post('/api/ai/keys', requireAdminAuth, handleSaveAiKeys);
  app.put('/api/ai/keys', requireAdminAuth, handleSaveAiKeys);
  app.delete('/api/ai/keys', requireAdminAuth, handleSaveAiKeys);

  // Perplexity Orchestrator API: Tier-Aware Model Catalog & Allowlist (GET /orchestrator/v1/models)
  // Note: read-only catalog query; never silently overwrites Server Vault keys on transient/keystroke calls.
  const handlePerplexityModelsCatalog = async (req: Request, res: Response) => {
    const rawKey =
      typeof req.body?.apiKey === 'string' ? req.body.apiKey.trim() : '';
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

  const parseRequestedMaxOutputTokens = (raw: unknown): number | undefined =>
    typeof raw === 'number' && Number.isFinite(raw) && raw > 0
      ? Math.max(256, Math.min(16384, Math.round(raw)))
      : undefined;

  const parseReasoningEffort = (
    raw: unknown
  ): 'low' | 'medium' | 'high' | undefined =>
    raw === 'low' || raw === 'medium' || raw === 'high' ? raw : undefined;

  async function invokePerplexityAgentApi(params: {
    apiKey: string;
    modelOrPreset: string;
    input: string;
    images?: NormalizedInputImage[];
    instructions?: string;
    temperature?: number;
    previousResponseId?: string;
    enableWebSearch?: boolean;
    tools?: Array<{ type: 'web_search' | 'fetch_url' }>;
    responseFormat?: unknown;
    maxOutputTokens?: number;
    reasoningEffort?: 'low' | 'medium' | 'high';
    isResearchStep?: boolean;
  }) {
    const trimmedTarget = (params.modelOrPreset || 'pro-search')
      .trim()
      .replace(/^preset:/i, '');
    const isPreset = PERPLEXITY_AGENT_PRESETS.has(trimmedTarget.toLowerCase());
    const images = params.images || [];
    const agentInput: unknown =
      images.length > 0
        ? [
            {
              type: 'message',
              role: 'user',
              content: [
                { type: 'input_text', text: params.input },
                ...images.map((img) => ({
                  type: 'input_image',
                  image_url: img.dataUrl,
                })),
              ],
            },
          ]
        : params.input;

    const normalizedMaxTokens = parseRequestedMaxOutputTokens(
      params.maxOutputTokens
    );
    const isResearchStep = Boolean(params.isResearchStep);

    const reqPayload: Record<string, unknown> = {
      input: agentInput,
      max_output_tokens: normalizedMaxTokens ?? (isResearchStep ? 1800 : 6144),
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
      const desiredEffort =
        parseReasoningEffort(params.reasoningEffort) ||
        (/glm-5\.3/i.test(trimmedTarget) ? 'low' : undefined);
      if (desiredEffort) {
        reqPayload.reasoning = { effort: desiredEffort };
      }
    }

    type PerplexityAgentRawResponse = {
      id?: string;
      model?: string;
      status?: string;
      incomplete_details?: { reason?: string };
      output_text?: string;
      output?: unknown[];
      usage?: unknown;
    };

    const executeAgentCall = async (
      payloadToSend: Record<string, unknown>
    ): Promise<PerplexityAgentRawResponse> => {
      try {
        const mod = await import('@perplexity-ai/perplexity_ai');
        const PerplexityCtor =
          mod.default ||
          (mod as unknown as { Perplexity?: typeof mod.default }).Perplexity;
        if (!PerplexityCtor) {
          throw new Error('Perplexity SDK constructor unavailable');
        }
        const client = new PerplexityCtor({
          apiKey: params.apiKey,
          maxRetries: 2,
        });
        return (await client.responses.create({
          ...payloadToSend,
          stream: false,
        } as Parameters<typeof client.responses.create>[0])) as PerplexityAgentRawResponse;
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
          body: JSON.stringify({ ...payloadToSend, stream: false }),
        });
        const rawJson = (await httpResp.json().catch(() => ({}))) as Record<
          string,
          unknown
        >;
        if (!httpResp.ok) {
          const errObj = rawJson.error as { message?: string } | undefined;
          const err = new Error(
            errObj?.message || `Perplexity Agent API HTTP ${httpResp.status}`
          ) as Error & { status?: number };
          err.status = httpResp.status;
          throw err;
        }
        return rawJson as PerplexityAgentRawResponse;
      }
    };

    let response: PerplexityAgentRawResponse;
    try {
      response = await executeAgentCall(reqPayload);
    } catch (agentErr) {
      if (
        (agentErr as { status?: number })?.status === 400 &&
        reqPayload.reasoning
      ) {
        const retryPayload = { ...reqPayload };
        delete retryPayload.reasoning;
        response = await executeAgentCall(retryPayload);
      } else {
        throw agentErr;
      }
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

    const truncated = response.status === 'incomplete';
    const finishReason =
      response.incomplete_details?.reason || response.status || 'completed';

    return {
      id: response.id,
      model: response.model || trimmedTarget,
      output_text: outputText,
      output: outputItems,
      truncated,
      finishReason,
      search_results: searchResults,
      annotations,
      usage: response.usage,
    };
  }

  // Dedicated Perplexity Agent API endpoint (POST /v1/agent via official @perplexity-ai/perplexity_ai SDK)
  app.post('/api/ai/perplexity/agent', requireTeamAuth, async (req, res) => {
    const rawApiKey =
      typeof req.body?.apiKey === 'string' ? req.body.apiKey.trim() : '';
    const teamAuth = res.locals.teamAuth as VerifyTeamBearerResult | undefined;
    if (rawApiKey && teamAuth?.ok && teamAuth.isAdmin) {
      const current = await loadAiProviderKeysUnified(req.headers.cookie);
      const saved = await saveAiProviderKeysUnified({
        ...current,
        perplexity: rawApiKey,
      });
      res.setHeader('Set-Cookie', saved.cookieHeader);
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
        maxOutputTokens: parseRequestedMaxOutputTokens(
          req.body?.maxOutputTokens
        ),
        reasoningEffort: parseReasoningEffort(req.body?.reasoningEffort),
        isResearchStep: Boolean(req.body?.isResearchStep),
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
    const rl = checkIpRateLimit('ai-generate', getClientIp(req), 60, 60_000);
    if (!rl.allowed) {
      res.setHeader('Retry-After', String(rl.retryAfterSeconds));
      res.status(429).json({
        error: 'Quá nhiều yêu cầu AI trong 1 phút. Vui lòng thử lại sau giây lát.',
      });
      return;
    }

    const provider =
      typeof req.body?.provider === 'string' ? req.body.provider.trim() : 'perplexity';
    const rawApiKey =
      typeof req.body?.apiKey === 'string' ? req.body.apiKey.trim() : '';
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
    const rawBaseUrl =
      typeof req.body?.baseUrl === 'string' ? req.body.baseUrl.trim() : '';
    const baseUrlCheck = validateSafeAiBaseUrl(rawBaseUrl, provider, Boolean(rawApiKey));
    if (!baseUrlCheck.ok) {
      res.status(400).json({ error: baseUrlCheck.error });
      return;
    }
    const baseUrl = baseUrlCheck.baseUrl;
    const schema =
      typeof req.body?.schema === 'string' ? req.body.schema.trim() : '';
    const systemPrompt =
      typeof req.body?.systemPrompt === 'string' ? req.body.systemPrompt : '';
    const userPrompt =
      typeof req.body?.userPrompt === 'string' ? req.body.userPrompt : '';
    const inputImages = normalizeInputImages(req.body?.images);
    const temperature =
      typeof req.body?.temperature === 'number'
        ? Math.max(0, Math.min(1.5, req.body.temperature))
        : 0.4;
    const requestedMaxTokens = parseRequestedMaxOutputTokens(
      req.body?.maxOutputTokens
    );
    const reasoningEffort = parseReasoningEffort(req.body?.reasoningEffort);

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
          contents: [
            {
              role: 'user',
              parts: geminiParts,
            },
          ],
          generationConfig: {
            temperature,
            maxOutputTokens: requestedMaxTokens ?? 6144,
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
          | { content?: { parts?: { text?: string }[] }; finishReason?: string }
          | undefined;
        const text = (firstCandidate?.content?.parts || [])
          .map((p) => p.text || '')
          .join('')
          .trim();
        const finishReason =
          typeof firstCandidate?.finishReason === 'string'
            ? firstCandidate.finishReason
            : undefined;

        res.json({
          text,
          model,
          provider,
          truncated: finishReason === 'MAX_TOKENS',
          finishReason,
        });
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
            images: inputImages,
            instructions: systemPrompt,
            temperature,
            previousResponseId,
            enableWebSearch,
            tools,
            responseFormat,
            maxOutputTokens: requestedMaxTokens,
            reasoningEffort,
            isResearchStep: Boolean(req.body?.isResearchStep),
          });

          res.json({
            text: agentResult.output_text,
            output_text: agentResult.output_text,
            id: agentResult.id,
            model: agentResult.model,
            provider: 'perplexity',
            schema: 'agent',
            truncated: agentResult.truncated,
            finishReason: agentResult.finishReason,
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
          max_tokens: requestedMaxTokens ?? 8192,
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
        const stopReason =
          typeof data.stop_reason === 'string' ? data.stop_reason : undefined;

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
          truncated: stopReason === 'max_tokens',
          finishReason: stopReason,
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

      const tokenBudget = requestedMaxTokens ?? 6144;
      const chatPayload: Record<string, unknown> = {
        model: resolvedModel,
        messages,
        temperature,
        ...(/^(?:o[134]|gpt-5)/i.test(resolvedModel)
          ? { max_completion_tokens: tokenBudget }
          : { max_tokens: tokenBudget }),
      };

      const { resp, retryAfterHeader } = await fetchWithRetryAfter(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify(chatPayload),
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
            error: `NVIDIA NIM từ chối xác thực API Key (HTTP ${resp.status}: ${detailMsg}). Vui lòng kiểm tra lại API Key NVIDIA NIM (bắt đầu bằng "nvapi-") trong Cài đặt AI.`,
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

      const finishReason =
        typeof firstChoice?.finish_reason === 'string'
          ? firstChoice.finish_reason
          : undefined;

      res.json({
        text,
        model: resolvedModel,
        provider,
        schema: 'chat_completions',
        truncated: finishReason === 'length',
        finishReason,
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

  // Turnitin-Exact v4.0 Deep Open-Source Scholarly & Thesis Retrieval (16+ repositories + SSRF hardened)
  app.post('/api/plagiarism/deep-sources', async (req, res) => {
    const rl = checkIpRateLimit('plagiarism-deep-sources', getClientIp(req), 45, 600_000);
    if (!rl.allowed) {
      res.setHeader('Retry-After', String(rl.retryAfterSeconds));
      res.status(429).json({
        error: 'Bạn đã gửi quá nhiều yêu cầu tra cứu nguồn mở. Vui lòng đợi ít phút.',
      });
      return;
    }

    const rawQueries = Array.isArray(req.body?.queries) ? req.body.queries : [];
    const queries = rawQueries
      .filter((q: unknown): q is string => typeof q === 'string' && q.trim().length >= 8)
      .slice(0, 8);
    const rawUrls = Array.isArray(req.body?.citedUrls) ? req.body.citedUrls : [];
    const citedUrls = rawUrls
      .filter((u: unknown): u is string => typeof u === 'string' && /^https?:\/\//i.test(u.trim()))
      .slice(0, 4);

    if (queries.length === 0 && citedUrls.length === 0) {
      res.json({ ok: true, candidates: [], queriedProviders: [], durationMs: 0 });
      return;
    }

    try {
      const result = await runDeepSourcesSearch({
        queries,
        citedUrls,
        isVietnamese: Boolean(req.body?.isVietnamese),
        maxQueries: 8,
      });
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(500).json({
        error:
          err instanceof Error
            ? `Lỗi tra cứu nguồn mở: ${err.message}`
            : 'Không thể kết nối kho nguồn mở.',
      });
    }
  });

  // Intermediary Plagiarism (Crossref + OpenAlex + Wikipedia) & AI Forensics Checker
  app.post('/api/check/analyze', async (req, res) => {
    const rl = checkIpRateLimit('check-analyze', getClientIp(req), 15, 600_000);
    if (!rl.allowed) {
      res.setHeader('Retry-After', String(rl.retryAfterSeconds));
      res.status(429).json({
        error: 'Bạn đã kiểm tra quá nhiều lượt liên tiếp. Vui lòng đợi ít phút rồi thử lại.',
      });
      return;
    }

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
    const msgSig = String(req.headers['x-assignmart-msg-sig'] || '').trim();
    const rawSig = String(req.headers['x-signature'] || '').trim();

    let authorized = false;
    let isAdminTestCall = false;

    if (cfg.secretKey && (sepaySig || rawSig || msgSig)) {
      const tsNum = Number(sepayTs);
      const nowSec = Math.floor(Date.now() / 1000);
      const tsFresh =
        Boolean(sepayTs) &&
        Number.isFinite(tsNum) &&
        Math.abs(nowSec - tsNum) <= 600;

      const expectedSepay =
        tsFresh &&
        `sha256=${crypto
          .createHmac('sha256', cfg.secretKey)
          .update(`${sepayTs}.${rawBody}`)
          .digest('hex')}`;
      const bodyMsgId =
        req.body && typeof req.body === 'object' && typeof (req.body as Record<string, unknown>).messageId === 'string'
          ? String((req.body as Record<string, unknown>).messageId).trim()
          : '';
      const expectedMsgSig =
        tsFresh &&
        bodyMsgId.length >= 8 &&
        `sha256=${crypto
          .createHmac('sha256', cfg.secretKey)
          .update(`${sepayTs}.${bodyMsgId}`)
          .digest('hex')}`;
      const expectedRaw =
        !sepayTs &&
        `sha256=${crypto
          .createHmac('sha256', cfg.secretKey)
          .update(rawBody)
          .digest('hex')}`;
      if (
        (expectedSepay && sepaySig && timingSafeEqualUtf8(sepaySig, expectedSepay)) ||
        (expectedMsgSig && msgSig && timingSafeEqualUtf8(msgSig, expectedMsgSig)) ||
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
      if (teamCheck.ok && teamCheck.isAdmin) {
        authorized = true;
        isAdminTestCall = true;
      }
    }

    if (!authorized) {
      const errReason =
        !cfg.secretKey && !cfg.apiKey
          ? 'Webhook Secret Key chưa được cấu hình.'
          : 'Invalid or expired Pay Personal webhook signature or API key.';
      void appendPayPersonalWebhookEvent({
        httpStatus: 401,
        outcome: 'auth_failed',
        detail: errReason,
      });
      res.status(401).json({
        success: false,
        error: errReason,
      });
      return;
    }

    const rawReqBody = (req.body || {}) as Record<string, unknown>;
    const body =
      rawReqBody.data && typeof rawReqBody.data === 'object' && !Array.isArray(rawReqBody.data)
        ? { ...rawReqBody, ...(rawReqBody.data as Record<string, unknown>) }
        : rawReqBody;
    const isDryRunFlag = Boolean(body.dryRun);

    // Support direct Google Apps Script Gmail forwarding payloads in addition to Pay Personal SePay JSON
    let transferType = String(
      body.transferType || body.transfer_type || body.transaction_type || ''
    ).toLowerCase();
    let amount = Math.round(Number(body.transferAmount ?? body.amount ?? 0));
    const mergedMemo = [body.content, body.description]
      .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
      .join(' ')
      .trim();
    let content = mergedMemo;
    const explicitCode = String(body.code || body.order_id || '').trim();
    let gateway = String(body.gateway || body.bank_name || body.bank_code || '');

    const isEmailForwardedPayload =
      typeof body.emailBody === 'string' ||
      typeof body.body === 'string' ||
      typeof body.subject === 'string';

    if ((!amount || amount <= 0) && isEmailForwardedPayload) {
      const emailSubject = String(body.subject || '');
      const emailBody = String(body.emailBody || body.body || '');
      const emailFrom = String(body.from || '');
      const combinedEmail = `${emailSubject}\n${emailBody}`;
      // Keep up to 15,000 chars so long HTML bank notification emails never truncate the transfer memo
      content = combinedEmail.slice(0, 15000);

      // Detect debit vs credit in Vietnamese bank notification emails
      transferType = detectEmailTransferDirection(combinedEmail);

      // Extract VND amount with Unicode-safe currency boundaries (fixes VNĐ/đ \b bug & VND-first formats)
      const parsedAmt = extractVndAmountFromEmailText(combinedEmail);
      if (parsedAmt > 0) {
        amount = parsedAmt;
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
          [/tpbank|tpb\.vn/i, 'TPBank'],
          [/bidv/i, 'BIDV'],
          [/vietinbank/i, 'VietinBank'],
          [/sacombank/i, 'Sacombank'],
          [/agribank/i, 'Agribank'],
          [/vib\b/i, 'VIB'],
          [/msb\b/i, 'MSB'],
          [/hdbank/i, 'HDBank'],
          [/ocb\b/i, 'OCB'],
          [/shb\b/i, 'SHB'],
          [/seabank/i, 'SeABank'],
          [/lpbank/i, 'LPBank'],
          [/bvbank|vietcapital/i, 'BVBank'],
          [/momo/i, 'MoMo'],
          [/zalopay/i, 'ZaloPay'],
        ];
        const hay = `${emailFrom} ${emailSubject} ${emailBody.slice(0, 600)}`;
        gateway = bankHits.find(([re]) => re.test(hay))?.[1] || 'Gmail-Bank';
      }
    }

    if (!transferType) transferType = 'in';
    if (!gateway) gateway = 'Bank';

    const codeIndex = await getOrderCodeIndex();
    const rawCode = explicitCode.trim().toUpperCase();
    const explicitCanonical = canonicalizePaymentOrderCode(rawCode);
    const cleanedMemoForOrder = content
      .replace(/\b(?:MBVCB|BFTVG)\.\d+\b/gi, ' ')
      .replace(/\bFT\d{8,}\b/gi, ' ');
    const rawHyphenMatch = cleanedMemoForOrder
      .toUpperCase()
      .match(/\b(ASG[-_]\d{4}[-_][A-Z0-9]{3,12}(?:[-_][A-Z0-9]{3,12})?)\b/);
    const preservedHyphenCode = rawHyphenMatch
      ? rawHyphenMatch[1].replace(/_/g, '-')
      : '';
    const canonicalCode =
      explicitCanonical.length >= 4
        ? explicitCanonical
        : extractOrderCodeFromPayment(cleanedMemoForOrder, cfg.codePrefixes, codeIndex);
    const walletTopupCodePrecheck = extractWalletTopupCode(`${explicitCode} ${content}`);

    if (isDryRunFlag || canonicalCode === 'ASGTESTDEMO') {
      const displayCode =
        rawCode ||
        (canonicalCode === 'ASGTESTDEMO' ? 'ASG-TEST-DEMO' : canonicalCode) ||
        'ASG-TEST-DEMO';
      const tg = resolveTelegramConfig();
      if (tg) {
        const dryRunMsg = [
          `🧪 <b>[TEST DRY-RUN] PAY PERSONAL WEBHOOK</b>`,
          `• Mã kiểm thử: <b>#${escapeTelegramHtml(displayCode)}</b>`,
          `• Số tiền giả lập: <b>${(Number.isFinite(amount) && amount > 0 ? amount : 0).toLocaleString('vi-VN')} VNĐ</b> (${escapeTelegramHtml(gateway)})`,
          `• Trạng thái: Xác thực chữ ký & kết nối thành công (không ghi vào sổ cái thật).`,
        ].join('\n');
        void fetch(`https://api.telegram.org/bot${encodeURIComponent(tg.botToken)}/sendMessage`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            chat_id: tg.chatId,
            text: dryRunMsg,
            parse_mode: 'HTML',
          }),
        }).catch(() => {});
      }
      void appendPayPersonalWebhookEvent({
        httpStatus: 200,
        outcome: 'dry_run',
        code: displayCode,
        amount,
        gateway,
        detail: 'Tín hiệu kiểm thử dry-run thành công',
      });
      res.json({
        success: true,
        dryRun: true,
        orderCode: displayCode,
        paidConfirmed: true,
        message: 'Dry-run test thành công (không ghi vào sổ cái đơn thật)',
      });
      return;
    }

    if (transferType === 'out' || transferType === 'debit') {
      void appendPayPersonalWebhookEvent({
        httpStatus: 200,
        outcome: 'debit_ignored',
        amount,
        gateway,
        detail: 'Giao dịch chiều trừ tiền (debit)',
      });
      res.json({ success: true, ignored: 'debit' });
      return;
    }

    if (!Number.isFinite(amount) || amount < 1000) {
      // Non-payment bank notification emails with no order/wallet code return 200 cleanly without spamming 400 logs
      if (isEmailForwardedPayload && !canonicalCode && !walletTopupCodePrecheck) {
        res.json({
          success: true,
          matched: false,
          ignored: 'non_payment_email',
        });
        return;
      }
      void appendPayPersonalWebhookEvent({
        httpStatus: 400,
        outcome: 'bad_amount',
        code: walletTopupCodePrecheck || canonicalCode || undefined,
        amount,
        gateway,
        detail: 'Không tách được số tiền VNĐ hợp lệ (>= 1.000đ)',
      });
      res.status(400).json({ success: false, error: 'Invalid or below-minimum transferAmount (>= 1000).' });
      return;
    }

    const transactionDate = String(
      body.transactionDate || body.transaction_date || new Date().toISOString()
    );
    const deterministicFallbackKey = crypto
      .createHash('sha256')
      .update(`${amount}|${content.slice(0, 120)}|${transactionDate.slice(0, 16)}`)
      .digest('hex')
      .slice(0, 24);
    const txKey = String(
      body.id || body.messageId || body.referenceCode || body.reference_code || `h_${deterministicFallbackKey}`
    );
    const referenceCode = String(body.referenceCode || body.reference_code || body.messageId || txKey);

    // Check if transfer is a Customer Wallet Top-Up (NAPxxxxxx)
    const walletTopupCode = walletTopupCodePrecheck;
    if (walletTopupCode) {
      const walletResult = await withWalletLock(async () => {
        const wLedger = await getWalletLedger();
        const matchedEntry = Object.values(wLedger).find(
          (acc) => acc.topupCode === walletTopupCode
        );
        if (!matchedEntry) {
          return { matched: false as const };
        }
        const alreadySeen = matchedEntry.transactions.some((t) => t.txKey === txKey);
        if (!alreadySeen) {
          matchedEntry.balance = Math.max(0, (matchedEntry.balance || 0) + amount);
          matchedEntry.transactions.unshift({
            id: `wtx_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
            txKey,
            type: 'topup',
            amount,
            balanceAfter: matchedEntry.balance,
            description: `Nạp ví tự động qua ${gateway}`,
            gateway,
            referenceCode,
            createdAt: new Date().toISOString(),
          });
          matchedEntry.transactions = matchedEntry.transactions.slice(0, 60);
          matchedEntry.updatedAt = new Date().toISOString();
          wLedger[matchedEntry.uid] = matchedEntry;
          await saveWalletLedger(wLedger);
        }
        return {
          matched: true as const,
          alreadySeen,
          uid: matchedEntry.uid,
          email: matchedEntry.email,
          balance: matchedEntry.balance,
        };
      });

      if (walletResult.matched) {
        void appendPayPersonalWebhookEvent({
          httpStatus: 200,
          outcome: 'wallet_topup',
          code: walletTopupCode,
          amount,
          gateway,
          detail: walletResult.alreadySeen
            ? `Đã ghi nhận trước đó (${walletResult.email})`
            : `Đã cộng Ví khách ${walletResult.email} · Số dư: ${walletResult.balance.toLocaleString('vi-VN')}đ`,
        });
        const tg = resolveTelegramConfig();
        if (tg && !walletResult.alreadySeen) {
          const wMsg = [
            `💳 <b>NẠP VÍ KHÁCH HÀNG TỰ ĐỘNG</b>`,
            `• Mã nạp: <b>#${escapeTelegramHtml(walletTopupCode)}</b> (${escapeTelegramHtml(walletResult.email)})`,
            `• Số tiền vừa nhận: <b>+${amount.toLocaleString('vi-VN')} VNĐ</b> (${escapeTelegramHtml(gateway)})`,
            `• Số dư Ví mới: <b>${walletResult.balance.toLocaleString('vi-VN')} VNĐ</b>`,
          ].join('\n');
          void fetch(`https://api.telegram.org/bot${encodeURIComponent(tg.botToken)}/sendMessage`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              chat_id: tg.chatId,
              text: wMsg,
              parse_mode: 'HTML',
            }),
          }).catch(() => {});
        }
        res.json({
          success: true,
          matched: true,
          walletTopup: true,
          topupCode: walletTopupCode,
          balance: walletResult.balance,
          alreadyRecorded: walletResult.alreadySeen,
        });
        return;
      }
    }

    const orderCode = canonicalCode;
    if (!orderCode) {
      void appendPayPersonalWebhookEvent({
        httpStatus: 200,
        outcome: 'unmatched',
        code: walletTopupCode || undefined,
        amount,
        gateway,
        detail: walletTopupCode
          ? `Có mã ${walletTopupCode} nhưng chưa có Ví khách tương ứng`
          : 'Không tìm thấy mã đơn ASG hay mã nạp NAPxxxxxx trong nội dung CK',
      });
      res.json({
        success: true,
        matched: false,
        message: 'No order code or wallet top-up code found in transfer content.',
      });
      return;
    }

    const portalAmounts = await fetchPortalPaymentSnapshot(
      explicitCode || preservedHyphenCode || orderCode,
      codeIndex[orderCode]
    );
    const remainingNeeded = portalAmounts.found ? portalAmounts.remaining : 0;

    const { existing, alreadyRecorded, isNowFullyPaid } = await withLedgerLock(
      async () => {
        const ledger = await getPayPersonalLedger();
        const hit = findLedgerEntry(ledger, orderCode);
        const current: OrderPaymentLedgerEntry = hit
          ? { ...hit.entry, orderCode }
          : {
              orderCode,
              totalReceived: 0,
              paidConfirmed: false,
              transactions: [],
              updatedAt: new Date().toISOString(),
            };

        if (hit && hit.key !== orderCode) {
          delete ledger[hit.key];
        }

        const previousTotalReceived = current.totalReceived;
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

        // Prevent deposit double-counting when Admin also recorded a prior webhook deposit in Firestore:
        // offWebhookPaid captures only amounts paid outside Pay Personal (e.g. cash/manual transfer).
        const offWebhookPaid = Math.max(0, portalAmounts.paidAmount - previousTotalReceived);
        const effectiveCumulativePaid = offWebhookPaid + current.totalReceived;

        // Fail-closed: only confirm full payment when Firestore order exists & cumulative paid >= totalAmount
        const confirmed =
          current.paidConfirmed ||
          (portalAmounts.found &&
            ((isAdminTestCall && isDryRunFlag) ||
              portalAmounts.paymentStatus === 'fully_paid' ||
              remainingNeeded <= 0 ||
              (portalAmounts.totalAmount > 0 && effectiveCumulativePaid >= portalAmounts.totalAmount)));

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

    // Notify Admin via Telegram if configured (awaited with tight timeout so serverless does not drop it)
    const sideEffects: Promise<unknown>[] = [];
    if (portalAmounts.found && portalAmounts.exactOrderCode) {
      sideEffects.push(registerOrderCodeInIndex(portalAmounts.exactOrderCode));
    }
    const tg = resolveTelegramConfig();
    if (tg && !alreadyRecorded) {
      const safeOrderCode = escapeTelegramHtml(portalAmounts.exactOrderCode || orderCode);
      const safeGateway = escapeTelegramHtml(gateway || 'Ngân hàng');
      const remainingAfter = Math.max(
        0,
        portalAmounts.totalAmount > 0
          ? portalAmounts.totalAmount - Math.max(existing.totalReceived, portalAmounts.paidAmount)
          : remainingNeeded - existing.totalReceived
      );
      const msgText = [
        `💰 <b>PAY PERSONAL · XÁC NHẬN CHUYỂN KHOẢN</b>`,
        `• Mã đơn: <b>#${safeOrderCode}</b>`,
        `• Số tiền vừa nhận: <b>+${amount.toLocaleString('vi-VN')} VNĐ</b> (${safeGateway})`,
        `• Tổng đã nhận qua Pay Personal: <b>${existing.totalReceived.toLocaleString('vi-VN')} VNĐ</b>`,
        isNowFullyPaid
          ? `✅ <b>ĐÃ TỰ ĐỘNG XÁC NHẬN THANH TOÁN ĐỦ & MỞ KHÓA TẢI BÀI CHO KHÁCH!</b>`
          : `⏳ Đã ghi nhận tiền cọc/1 phần (còn thiếu ${remainingAfter.toLocaleString('vi-VN')} VNĐ để mở khóa toàn bộ).`,
      ].join('\n');
      sideEffects.push(
        fetch(`https://api.telegram.org/bot${encodeURIComponent(tg.botToken)}/sendMessage`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: AbortSignal.timeout(2500),
          body: JSON.stringify({
            chat_id: tg.chatId,
            text: msgText,
            parse_mode: 'HTML',
          }),
        }).catch(() => {})
      );
    }

    sideEffects.push(
      appendPayPersonalWebhookEvent({
        httpStatus: 200,
        outcome: existing.paidConfirmed ? 'order_unlocked' : 'order_partial',
        code: portalAmounts.exactOrderCode || preservedHyphenCode || orderCode,
        amount,
        gateway,
        detail: existing.paidConfirmed
          ? `Đã mở khóa đơn tự động (Tổng nhận: ${existing.totalReceived.toLocaleString('vi-VN')}đ)`
          : portalAmounts.found
          ? `Đã ghi nhận 1 phần (${existing.totalReceived.toLocaleString('vi-VN')}/${Math.max(remainingNeeded, portalAmounts.totalAmount).toLocaleString('vi-VN')}đ)`
          : `Đã ghi nhận ${amount.toLocaleString('vi-VN')}đ nhưng chưa tìm thấy mã đơn trên Firestore`,
      }).catch(() => {})
    );

    await Promise.allSettled(sideEffects);

    res.json({
      success: true,
      ok: true,
      orderCode: portalAmounts.exactOrderCode || orderCode,
      amount,
      totalReceived: existing.totalReceived,
      paidConfirmed: existing.paidConfirmed,
    });
  });

  app.get('/api/payments/order-status', async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store, no-cache, must-revalidate');
    const rawOrderCode =
      typeof req.query.orderCode === 'string' ? req.query.orderCode.trim() : '';
    const orderCode = canonicalizePaymentOrderCode(rawOrderCode);
    if (!orderCode) {
      res.status(400).json({ ok: false, error: 'Missing orderCode' });
      return;
    }
    const state = await resolveOrderPaymentState(rawOrderCode, {
      skipFirestoreIfConfirmed: true,
    });
    const lookupLocked = await isOrderLookupLocked(rawOrderCode, state.portal);
    if (lookupLocked) {
      res.json({
        ok: true,
        orderCode: state.canonical,
        lookupLocked: true,
        paidConfirmed: false,
        totalReceived: 0,
        confirmedAt: null,
        latestTx: null,
      });
      return;
    }
    res.json({
      ok: true,
      orderCode: state.canonical,
      lookupLocked: false,
      paidConfirmed: state.paidConfirmed,
      totalReceived: state.totalReceived,
      confirmedAt: state.confirmedAt,
      latestTx: state.latestTx,
      ...(state.paidConfirmed && Object.keys(state.unlockedLinks).length > 0
        ? { unlockedLinks: state.unlockedLinks }
        : {}),
    });
  });

  app.post('/api/payments/sync-order-meta', requireTeamAuth, async (req, res) => {
    const rawOrderCode =
      typeof req.body?.orderCode === 'string' ? req.body.orderCode.trim().toUpperCase() : '';
    const canonical = canonicalizePaymentOrderCode(rawOrderCode);
    if (canonical.length < 4) {
      res.status(400).json({ ok: false, error: 'orderCode không hợp lệ.' });
      return;
    }

    await registerOrderCodeInIndex(rawOrderCode);

    if (req.body?.protectedLinks && typeof req.body.protectedLinks === 'object') {
      await saveProtectedOrderLinksForOrder(
        rawOrderCode,
        req.body.protectedLinks as Record<string, string>
      );
    }

    const teamAuth = res.locals.teamAuth as VerifyTeamBearerResult | undefined;
    if (teamAuth?.ok && teamAuth.isAdmin) {
      const rawOrderStatus =
        typeof req.body?.orderStatus === 'string' ? req.body.orderStatus.trim() : '';
      const isFullyPaidFlag = req.body?.isFullyPaid === true;
      if (
        rawOrderStatus === 'completed' ||
        rawOrderStatus === 'active' ||
        rawOrderStatus === 'cancelled'
      ) {
        await setOrderLookupLocked(
          rawOrderCode,
          rawOrderStatus === 'completed' && isFullyPaidFlag
        );
      } else if (req.body?.isFullyPaid === false) {
        await setOrderLookupLocked(rawOrderCode, false);
      }
    }

    if (req.body?.isFullyPaid === true && teamAuth?.ok && teamAuth.isAdmin) {
      const nowIso = new Date().toISOString();
      await withLedgerLock(async () => {
        const ledger = await getPayPersonalLedger();
        const hit = findLedgerEntry(ledger, canonical);
        const current: OrderPaymentLedgerEntry = hit
          ? { ...hit.entry, orderCode: canonical }
          : {
              orderCode: canonical,
              totalReceived: Math.max(0, Math.round(Number(req.body?.paidAmount || req.body?.totalAmount || 0))),
              paidConfirmed: true,
              confirmedAt: nowIso,
              transactions: [],
              updatedAt: nowIso,
            };
        if (hit && hit.key !== canonical) {
          delete ledger[hit.key];
        }
        current.paidConfirmed = true;
        if (!current.confirmedAt) current.confirmedAt = nowIso;
        current.updatedAt = nowIso;
        ledger[canonical] = current;
        await savePayPersonalLedger(ledger);
      });
    }

    res.json({ ok: true, orderCode: rawOrderCode });
  });

  app.post('/api/payments/admin-confirm-order', requireAdminAuth, async (req, res) => {
    const rawOrderCode =
      typeof req.body?.orderCode === 'string' ? req.body.orderCode.trim().toUpperCase() : '';
    const canonical = canonicalizePaymentOrderCode(rawOrderCode);
    if (canonical.length < 4) {
      res.status(400).json({ ok: false, error: 'Vui lòng nhập mã đơn hàng hợp lệ.' });
      return;
    }
    const amount = Math.max(0, Math.round(Number(req.body?.amount || 0)));
    const note =
      typeof req.body?.note === 'string' && req.body.note.trim()
        ? req.body.note.trim().slice(0, 180)
        : 'Admin xác nhận mở khóa thủ công';

    await registerOrderCodeInIndex(rawOrderCode);
    const nowIso = new Date().toISOString();

    const updatedEntry = await withLedgerLock(async () => {
      const ledger = await getPayPersonalLedger();
      const hit = findLedgerEntry(ledger, canonical);
      const current: OrderPaymentLedgerEntry = hit
        ? { ...hit.entry, orderCode: canonical }
        : {
            orderCode: canonical,
            totalReceived: 0,
            paidConfirmed: false,
            transactions: [],
            updatedAt: nowIso,
          };
      if (hit && hit.key !== canonical) {
        delete ledger[hit.key];
      }
      if (amount > 0) {
        current.totalReceived = Math.max(current.totalReceived, amount);
        current.transactions.unshift({
          txKey: `admin_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
          amount,
          gateway: 'Admin-Confirm',
          referenceCode: `ADMIN_${Date.now()}`,
          transactionDate: nowIso,
          content: note,
          receivedAt: nowIso,
        });
        current.transactions = current.transactions.slice(0, 50);
      }
      current.paidConfirmed = true;
      current.confirmedAt = current.confirmedAt || nowIso;
      current.updatedAt = nowIso;
      ledger[canonical] = current;
      await savePayPersonalLedger(ledger);
      return current;
    });

    await appendPayPersonalWebhookEvent({
      httpStatus: 200,
      outcome: 'order_unlocked',
      code: rawOrderCode,
      amount: amount > 0 ? amount : undefined,
      gateway: 'Admin-Confirm',
      detail: note,
    });

    res.json({
      ok: true,
      orderCode: rawOrderCode,
      paidConfirmed: updatedEntry.paidConfirmed,
      confirmedAt: updatedEntry.confirmedAt,
    });
  });

  app.get('/api/payments/webhook-config', requireAdminAuth, async (_req, res) => {
    const cfg = await getPayPersonalConfig();
    res.json({
      ok: true,
      config: {
        ...cfg,
        secretKey: '',
        apiKey: '',
        hasSecretKey: Boolean(cfg.secretKey),
        hasApiKey: Boolean(cfg.apiKey),
      },
    });
  });

  app.get('/api/payments/webhook-secret', requireAdminAuth, async (_req, res) => {
    const cfg = await getPayPersonalConfig();
    let secretKey = cfg.secretKey;
    if (!secretKey) {
      secretKey = crypto.randomBytes(20).toString('hex');
      await savePayPersonalConfig({
        ...cfg,
        secretKey,
        updatedAt: new Date().toISOString(),
      });
    }
    res.json({ ok: true, secretKey });
  });

  app.get('/api/payments/webhook-events', requireAdminAuth, async (_req, res) => {
    const events = await getPayPersonalWebhookEvents();
    res.json({ ok: true, events });
  });

  app.post('/api/payments/webhook-config', requireAdminAuth, async (req, res) => {
    const current = await getPayPersonalConfig();
    const rawPrefixes = Array.isArray(req.body?.codePrefixes)
      ? (req.body.codePrefixes as unknown[])
          .map((p) => String(p).trim().toUpperCase())
          .filter(Boolean)
      : current.codePrefixes;

    const incomingSecret =
      typeof req.body?.secretKey === 'string' ? req.body.secretKey.trim() : '';
    const incomingApiKey =
      typeof req.body?.apiKey === 'string' ? req.body.apiKey.trim() : '';

    const next: PayPersonalWebhookConfig = {
      enabled:
        typeof req.body?.enabled === 'boolean' ? req.body.enabled : current.enabled,
      authType:
        req.body?.authType === 'api_key' || req.body?.authType === 'bearer'
          ? req.body.authType
          : 'hmac',
      secretKey: incomingSecret || current.secretKey,
      apiKey: incomingApiKey || current.apiKey,
      codePrefixes: rawPrefixes.length > 0 ? rawPrefixes : ['ASG', 'AS', 'DH', 'ORD'],
      updatedAt: new Date().toISOString(),
    };
    await savePayPersonalConfig(next);
    res.json({
      ok: true,
      config: {
        ...next,
        secretKey: '',
        apiKey: '',
        hasSecretKey: Boolean(next.secretKey),
        hasApiKey: Boolean(next.apiKey),
      },
    });
  });

  // --- Customer Wallet & 10,000 VND Turnitin Check Billing ---
  app.get('/api/wallet/me', async (req, res) => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      res.status(401).json({ ok: false, error: 'Vui lòng đăng nhập để xem Ví của bạn.' });
      return;
    }
    const tokenCheck = await verifyFirebaseIdToken(authHeader.slice(7).trim());
    if (!tokenCheck.ok) {
      res.status(401).json({ ok: false, error: tokenCheck.error });
      return;
    }
    const teamCheck = await verifyTeamBearerToken(authHeader);
    const isInternalFree = teamCheck.ok;

    const account = await withWalletLock(async () => {
      const ledger = await getWalletLedger();
      let entry = ledger[tokenCheck.uid];
      if (!entry) {
        entry = {
          uid: tokenCheck.uid,
          email: tokenCheck.email,
          topupCode: computeWalletTopupCode(tokenCheck.uid),
          balance: 0,
          transactions: [],
          updatedAt: new Date().toISOString(),
        };
        ledger[tokenCheck.uid] = entry;
        await saveWalletLedger(ledger);
      }
      return entry;
    });

    res.json({
      ok: true,
      uid: account.uid,
      email: account.email,
      topupCode: account.topupCode,
      balance: account.balance,
      pricePerCheck: TURNITIN_CHECK_PRICE_VND,
      isInternalFree,
      transactions: account.transactions.slice(0, 30),
    });
  });

  app.post('/api/wallet/consume-turnitin', async (req, res) => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      res.status(401).json({ ok: false, error: 'Vui lòng đăng nhập để sử dụng Check AI Turnitin.' });
      return;
    }
    const tokenCheck = await verifyFirebaseIdToken(authHeader.slice(7).trim());
    if (!tokenCheck.ok) {
      res.status(401).json({ ok: false, error: tokenCheck.error });
      return;
    }

    const teamCheck = await verifyTeamBearerToken(authHeader);
    if (teamCheck.ok) {
      res.json({
        ok: true,
        charged: 0,
        isInternalFree: true,
        pricePerCheck: TURNITIN_CHECK_PRICE_VND,
      });
      return;
    }

    const documentLabel =
      typeof req.body?.documentName === 'string' && req.body.documentName.trim()
        ? req.body.documentName.trim().slice(0, 80)
        : 'Bài kiểm tra Turnitin';
    const requestId =
      typeof req.body?.requestId === 'string' && req.body.requestId.trim()
        ? `req:${req.body.requestId.trim().slice(0, 64)}`
        : undefined;

    const outcome = await runWalletMutationWithRetry(async (ledger) => {
      let entry = ledger[tokenCheck.uid];
      if (!entry) {
        entry = {
          uid: tokenCheck.uid,
          email: tokenCheck.email,
          topupCode: computeWalletTopupCode(tokenCheck.uid),
          balance: 0,
          transactions: [],
          updatedAt: new Date().toISOString(),
        };
        ledger[tokenCheck.uid] = entry;
        await saveWalletLedger(ledger);
      }

      if (requestId) {
        const existingTx = entry.transactions.find((t) => t.txKey === requestId);
        if (existingTx) {
          return {
            ok: true as const,
            balance: entry.balance,
            topupCode: entry.topupCode,
            txId: existingTx.id,
          };
        }
      }

      if (entry.balance < TURNITIN_CHECK_PRICE_VND) {
        return {
          ok: false as const,
          balance: entry.balance,
          topupCode: entry.topupCode,
        };
      }

      const txId = `wtx_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
      entry.balance -= TURNITIN_CHECK_PRICE_VND;
      entry.transactions.unshift({
        id: txId,
        txKey: requestId,
        type: 'turnitin_check',
        amount: -TURNITIN_CHECK_PRICE_VND,
        balanceAfter: entry.balance,
        description: `Check AI & Đạo văn Turnitin: ${documentLabel}`,
        createdAt: new Date().toISOString(),
      });
      entry.transactions = entry.transactions.slice(0, 60);
      entry.updatedAt = new Date().toISOString();
      ledger[tokenCheck.uid] = entry;
      await saveWalletLedger(ledger);

      return {
        ok: true as const,
        balance: entry.balance,
        topupCode: entry.topupCode,
        txId,
      };
    });

    if (!outcome.ok) {
      res.status(402).json({
        ok: false,
        code: 'INSUFFICIENT_BALANCE',
        error: `Số dư ví chưa đủ ${TURNITIN_CHECK_PRICE_VND.toLocaleString('vi-VN')}đ (hiện có ${outcome.balance.toLocaleString('vi-VN')}đ). Vui lòng nạp thêm vào Ví.`,
        balance: outcome.balance,
        required: TURNITIN_CHECK_PRICE_VND,
        topupCode: outcome.topupCode,
      });
      return;
    }

    res.json({
      ok: true,
      charged: TURNITIN_CHECK_PRICE_VND,
      balance: outcome.balance,
      topupCode: outcome.topupCode,
      txId: outcome.txId,
      isInternalFree: false,
    });
  });

  // Automatic one-time refund if client scan/PDF fails right after wallet deduction
  app.post('/api/wallet/refund-turnitin', async (req, res) => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      res.status(401).json({ ok: false, error: 'Chưa xác thực tài khoản.' });
      return;
    }
    const tokenCheck = await verifyFirebaseIdToken(authHeader.slice(7).trim());
    if (!tokenCheck.ok) {
      res.status(401).json({ ok: false, error: tokenCheck.error });
      return;
    }

    const txId = typeof req.body?.txId === 'string' ? req.body.txId.trim() : '';
    const reason =
      typeof req.body?.reason === 'string' && req.body.reason.trim()
        ? req.body.reason.trim().slice(0, 100)
        : 'Lỗi xử lý tệp khi quét Turnitin';
    if (!txId || !/^wtx_[a-zA-Z0-9_]+$/.test(txId)) {
      res.status(400).json({ ok: false, error: 'Mã giao dịch hoàn tiền không hợp lệ.' });
      return;
    }

    const outcome = await runWalletMutationWithRetry(async (ledger) => {
      const entry = ledger[tokenCheck.uid];
      if (!entry) return { ok: false as const, error: 'Không tìm thấy ví tài khoản.' };
      const origTx = entry.transactions.find(
        (t) => t.id === txId && t.type === 'turnitin_check'
      );
      if (!origTx) {
        return { ok: false as const, error: 'Không tìm thấy giao dịch cần hoàn tiền.' };
      }
      if (origTx.refunded || entry.transactions.some((t) => t.txKey === `refund:${txId}`)) {
        return { ok: true as const, alreadyRefunded: true, balance: entry.balance };
      }
      const ageMs = Date.now() - Date.parse(origTx.createdAt);
      if (!Number.isFinite(ageMs) || ageMs > 15 * 60_000) {
        return { ok: false as const, error: 'Giao dịch đã quá thời hạn tự động hoàn tiền (15 phút).' };
      }

      const refundAmt = Math.abs(origTx.amount) || TURNITIN_CHECK_PRICE_VND;
      origTx.refunded = true;
      entry.balance += refundAmt;
      entry.transactions.unshift({
        id: `wtx_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
        txKey: `refund:${txId}`,
        type: 'admin_adjust',
        amount: refundAmt,
        balanceAfter: entry.balance,
        description: `Hoàn tiền tự động (${reason})`,
        createdAt: new Date().toISOString(),
      });
      entry.transactions = entry.transactions.slice(0, 60);
      entry.updatedAt = new Date().toISOString();
      ledger[tokenCheck.uid] = entry;
      await saveWalletLedger(ledger);
      return { ok: true as const, alreadyRefunded: false, balance: entry.balance };
    });

    if (!outcome.ok) {
      res.status(400).json(outcome);
      return;
    }
    res.json({ ok: true, balance: outcome.balance, alreadyRefunded: outcome.alreadyRefunded });
  });

  app.post('/api/wallet/admin-credit', requireAdminAuth, async (req, res) => {
    const rawTarget = String(req.body?.topupCode || req.body?.uid || '').trim();
    const amount = Math.round(Number(req.body?.amount || 0));
    const note =
      typeof req.body?.note === 'string' && req.body.note.trim()
        ? req.body.note.trim().slice(0, 120)
        : 'Admin cộng/điều chỉnh số dư ví';

    if (!rawTarget || !Number.isFinite(amount) || amount === 0) {
      res.status(400).json({ ok: false, error: 'Thiếu mã nạp ví / UID hoặc số tiền hợp lệ.' });
      return;
    }

    const updated = await withWalletLock(async () => {
      const ledger = await getWalletLedger();
      const targetUpper = rawTarget.toUpperCase();
      const entry =
        ledger[rawTarget] ||
        Object.values(ledger).find(
          (a) => a.topupCode === targetUpper || a.email.toLowerCase() === rawTarget.toLowerCase()
        );
      if (!entry) return null;
      entry.balance = Math.max(0, entry.balance + amount);
      entry.transactions.unshift({
        id: `wtx_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
        type: 'admin_adjust',
        amount,
        balanceAfter: entry.balance,
        description: note,
        createdAt: new Date().toISOString(),
      });
      entry.transactions = entry.transactions.slice(0, 60);
      entry.updatedAt = new Date().toISOString();
      ledger[entry.uid] = entry;
      await saveWalletLedger(ledger);
      return entry;
    });

    if (!updated) {
      res.status(404).json({ ok: false, error: 'Không tìm thấy ví khách hàng khớp mã nạp / email.' });
      return;
    }

    res.json({
      ok: true,
      uid: updated.uid,
      email: updated.email,
      topupCode: updated.topupCode,
      balance: updated.balance,
    });
  });

  app.get('/api/payments/ledger', requireAdminAuth, async (_req, res) => {
    const rawLedger = await getPayPersonalLedger();
    const ledger = normalizeLedgerEntries(rawLedger);
    res.json({ ok: true, ledger });
  });

  // Authenticated Admin/Staff full sample article endpoint
  app.get('/api/samples/full/:slug', requireTeamAuth, async (req, res) => {
    const slug =
      typeof req.params.slug === 'string' ? req.params.slug.trim() : '';
    if (!/^[a-z0-9-]+$/i.test(slug)) {
      res.status(400).json({ ok: false, error: 'Invalid sample slug.' });
      return;
    }

    const articlesDir = path.resolve(
      process.cwd(),
      'server',
      'samples-vault',
      'articles'
    );
    const filePath = path.resolve(articlesDir, `${slug}.json`);
    if (!filePath.startsWith(articlesDir + path.sep)) {
      res.status(400).json({ ok: false, error: 'Invalid sample path.' });
      return;
    }

    try {
      const raw = await fs.promises.readFile(filePath, 'utf8');
      const article = JSON.parse(raw) as unknown;
      res.json({ ok: true, article });
    } catch (err) {
      const code = (err as NodeJS.ErrnoException | undefined)?.code;
      if (code === 'ENOENT') {
        res.status(404).json({ ok: false, error: 'Sample article not found.' });
        return;
      }
      res.status(500).json({
        ok: false,
        error: 'Không thể đọc bài mẫu từ Server Vault.',
      });
    }
  });

  registerAssistant(app,requireTeamAuth,async()=>{
    const r=getR2();
    try{
      if(r){const obj=await r.client.send(new GetObjectCommand({Bucket:r.config.bucket,Key:SECOND_BRAIN_R2_KEY}));return JSON.parse((await streamToBuffer(obj.Body)).toString())}
      return JSON.parse(await fs.promises.readFile(SECOND_BRAIN_INDEX_FILE,'utf8'));
    }catch(e:any){if(e.code==='ENOENT'||e.name==='NoSuchKey')return null;throw e}
  });
  // --- Obsidian Second Brain Cloud Index Mirror (R2 + Local Fallback) ---
  app.get(
    '/api/second-brain/index',
    requireTeamAuth,
    async (_req: Request, res: Response) => {
      const r2 = getR2();
      if (r2) {
        try {
          const resp = await r2.client.send(
            new GetObjectCommand({
              Bucket: r2.config.bucket,
              Key: SECOND_BRAIN_R2_KEY,
            })
          );
          const buf = await streamToBuffer(resp.Body);
          const parsed = JSON.parse(buf.toString('utf8')) as unknown;
          res.json({ snapshot: parsed });
          return;
        } catch (err) {
          const errName = (err as { name?: string } | undefined)?.name || '';
          const statusCode = (
            err as { $metadata?: { httpStatusCode?: number } } | undefined
          )?.$metadata?.httpStatusCode;
          if (errName === 'NoSuchKey' || statusCode === 404) {
            res.json({ snapshot: null });
            return;
          }
          // Fall through to local cache on transient R2 read failure
        }
      }

      try {
        const raw = await fs.promises.readFile(SECOND_BRAIN_INDEX_FILE, 'utf8');
        res.json({ snapshot: JSON.parse(raw) as unknown });
      } catch {
        res.json({ snapshot: null });
      }
    }
  );

  app.put(
    '/api/second-brain/index',
    requireAdminAuth,
    async (req: Request, res: Response) => {
      const body = req.body as { snapshot?: unknown } | undefined;
      const snapshot = body?.snapshot;
      const check = validateSecondBrainSnapshotPayload(
        snapshot,
        SECOND_BRAIN_MAX_PAYLOAD_BYTES
      );
      if (!check.ok) {
        res.status(check.statusCode || 400).json({
          ok: false,
          error: check.error || 'Chỉ mục Second Brain không hợp lệ.',
        });
        return;
      }

      const payload = JSON.stringify(snapshot);
      const snapObj = snapshot as {
        noteCount?: number;
        chunkCount?: number;
        syncedAt?: string;
        notes?: unknown[];
      };

      const r2 = getR2();
      if (r2) {
        try {
          await r2.client.send(
            new PutObjectCommand({
              Bucket: r2.config.bucket,
              Key: SECOND_BRAIN_R2_KEY,
              Body: Buffer.from(payload, 'utf8'),
              ContentType: 'application/json',
            })
          );
        } catch (err) {
          res.status(500).json({
            ok: false,
            error:
              err instanceof Error
                ? `Lỗi lưu chỉ mục Second Brain lên R2: ${err.message}`
                : 'Không thể lưu chỉ mục Second Brain lên R2.',
          });
          return;
        }
      }

      try {
        ensureLocalUploadsDir();
        const tmpPath = `${SECOND_BRAIN_INDEX_FILE}.${crypto
          .randomBytes(4)
          .toString('hex')}.tmp`;
        await fs.promises.writeFile(tmpPath, payload, 'utf8');
        await fs.promises.rename(tmpPath, SECOND_BRAIN_INDEX_FILE);
      } catch {
        // Non-fatal if R2 succeeded in read-only environment
      }

      res.json({
        ok: true,
        noteCount:
          typeof snapObj.noteCount === 'number'
            ? snapObj.noteCount
            : Array.isArray(snapObj.notes)
              ? snapObj.notes.length
              : 0,
        chunkCount:
          typeof snapObj.chunkCount === 'number' ? snapObj.chunkCount : 0,
        syncedAt: snapObj.syncedAt || new Date().toISOString(),
      });
    }
  );

  // --- Academic Dispatch Room Missions Mirror (R2 + Local Fallback) ---
  app.get(
    '/api/dispatch-room/missions',
    requireTeamAuth,
    async (_req: Request, res: Response) => {
      const r2 = getR2();
      if (r2) {
        try {
          const resp = await r2.client.send(
            new GetObjectCommand({
              Bucket: r2.config.bucket,
              Key: DISPATCH_MISSIONS_R2_KEY,
            })
          );
          const buf = await streamToBuffer(resp.Body);
          const parsed = JSON.parse(buf.toString('utf8')) as unknown;
          res.json({ missions: Array.isArray(parsed) ? parsed : [] });
          return;
        } catch (err) {
          const errName = (err as { name?: string } | undefined)?.name || '';
          const statusCode = (
            err as { $metadata?: { httpStatusCode?: number } } | undefined
          )?.$metadata?.httpStatusCode;
          if (errName === 'NoSuchKey' || statusCode === 404) {
            res.json({ missions: [] });
            return;
          }
        }
      }

      try {
        const raw = await fs.promises.readFile(DISPATCH_MISSIONS_FILE, 'utf8');
        const parsed = JSON.parse(raw) as unknown;
        res.json({ missions: Array.isArray(parsed) ? parsed : [] });
      } catch {
        res.json({ missions: [] });
      }
    }
  );

  app.put(
    '/api/dispatch-room/missions',
    requireAdminAuth,
    async (req: Request, res: Response) => {
      const body = req.body as { missions?: unknown } | undefined;
      if (!Array.isArray(body?.missions)) {
        res.status(400).json({ ok: false, error: 'Danh sách nhiệm vụ không hợp lệ.' });
        return;
      }
      const payload = JSON.stringify(body.missions.slice(0, 20));
      if (Buffer.byteLength(payload, 'utf8') > DISPATCH_MISSIONS_MAX_BYTES) {
        res.status(413).json({
          ok: false,
          error: 'Dữ liệu Phòng Điều Phối vượt giới hạn 5 MB.',
        });
        return;
      }

      const r2 = getR2();
      if (r2) {
        try {
          await r2.client.send(
            new PutObjectCommand({
              Bucket: r2.config.bucket,
              Key: DISPATCH_MISSIONS_R2_KEY,
              Body: Buffer.from(payload, 'utf8'),
              ContentType: 'application/json',
            })
          );
        } catch (err) {
          res.status(500).json({
            ok: false,
            error:
              err instanceof Error
                ? `Lỗi lưu nhiệm vụ lên R2: ${err.message}`
                : 'Không thể lưu nhiệm vụ lên R2.',
          });
          return;
        }
      }

      try {
        ensureLocalUploadsDir();
        const tmpPath = `${DISPATCH_MISSIONS_FILE}.${crypto
          .randomBytes(4)
          .toString('hex')}.tmp`;
        await fs.promises.writeFile(tmpPath, payload, 'utf8');
        await fs.promises.rename(tmpPath, DISPATCH_MISSIONS_FILE);
      } catch {
        // Non-fatal if R2 succeeded
      }

      res.json({ ok: true, count: body.missions.length });
    }
  );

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
