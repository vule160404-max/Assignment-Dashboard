import type { IncomingMessage, ServerResponse } from 'http';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';

const UPLOADS_DIR = process.env.VERCEL
  ? path.resolve('/tmp', 'assigntrack-uploads')
  : path.resolve(process.cwd(), 'uploads');
const PREFS_FILE = path.join(UPLOADS_DIR, '.notification-prefs.json');
const MAX_JSON_BYTES = 512 * 1024;

const ADMIN_EMAIL = (
  process.env.ADMIN_OWNER_EMAIL || 'vule160404@gmail.com'
)
  .trim()
  .toLowerCase();
const REMOVED_LEGACY_EMAIL = 'cycloneielts@gmail.com';
const GOOGLE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

interface StoredNotificationPrefs {
  telegramNotifyRevision: boolean;
  telegramNotifyMessage: boolean;
  telegramNotifyDeadline: boolean;
  updatedAt: string;
}

const DEFAULT_PREFS: StoredNotificationPrefs = {
  telegramNotifyRevision: true,
  telegramNotifyMessage: true,
  telegramNotifyDeadline: true,
  updatedAt: '',
};

const ipEventWindows = new Map<string, number[]>();
const orderCooldowns = new Map<string, number>();
const notifiedRecordIds = new Map<string, number>();

function stripOuterQuotes(val?: string): string {
  const trimmed = (val || '').trim();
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

function createR2Client(): { client: S3Client; bucket: string } | null {
  const accountId = stripOuterQuotes(process.env.R2_ACCOUNT_ID);
  const bucket = stripOuterQuotes(
    process.env.R2_BUCKET || process.env.R2_BUCKET_NAME
  );
  const accessKeyId = stripOuterQuotes(process.env.R2_ACCESS_KEY_ID);
  const secretAccessKey = stripOuterQuotes(process.env.R2_SECRET_ACCESS_KEY);
  const explicitEndpoint = stripOuterQuotes(process.env.R2_ENDPOINT);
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

async function verifyFirebaseIdToken(authHeader?: string): Promise<{
  validJwt: boolean;
  authorized: boolean;
  isAdmin: boolean;
  uid?: string;
  token?: string;
}> {
  if (
    !authHeader ||
    !authHeader.startsWith('Bearer ') ||
    !FIREBASE_CFG.projectId
  ) {
    return { validJwt: false, authorized: false, isAdmin: false };
  }
  const token = authHeader.slice(7).trim();
  const parts = token.split('.');
  if (parts.length !== 3) {
    return { validJwt: false, authorized: false, isAdmin: false };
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
    return { validJwt: false, authorized: false, isAdmin: false };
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
    payload.iat > nowSec + 300
  ) {
    return { validJwt: false, authorized: false, isAdmin: false };
  }

  try {
    const certs = await getGoogleSecureTokenCerts();
    const pem = certs[header.kid];
    if (!pem) return { validJwt: false, authorized: false, isAdmin: false };
    const verifier = crypto.createVerify('RSA-SHA256');
    verifier.update(`${headerB64}.${payloadB64}`);
    verifier.end();
    const sigBuf = Buffer.from(
      sigB64.replace(/-/g, '+').replace(/_/g, '/'),
      'base64'
    );
    if (!verifier.verify(pem, sigBuf)) {
      return { validJwt: false, authorized: false, isAdmin: false };
    }
  } catch {
    return { validJwt: false, authorized: false, isAdmin: false };
  }

  if (
    typeof payload.email !== 'string' ||
    !payload.email ||
    payload.email_verified !== true
  ) {
    return {
      validJwt: true,
      authorized: false,
      isAdmin: false,
      uid: payload.sub,
      token,
    };
  }

  const normalizedEmail = payload.email.trim().toLowerCase();
  if (normalizedEmail === REMOVED_LEGACY_EMAIL) {
    return { validJwt: true, authorized: false, isAdmin: false, uid: payload.sub };
  }
  if (normalizedEmail === ADMIN_EMAIL) {
    return {
      validJwt: true,
      authorized: true,
      isAdmin: true,
      uid: payload.sub,
      token,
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
      return {
        validJwt: true,
        authorized: false,
        isAdmin: false,
        uid: payload.sub,
        token,
      };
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
      return {
        validJwt: true,
        authorized: false,
        isAdmin: false,
        uid: payload.sub,
        token,
      };
    }
    if (role === 'owner' || role === 'admin') {
      return {
        validJwt: true,
        authorized: true,
        isAdmin: true,
        uid: payload.sub,
        token,
      };
    }
    if (role === 'staff') {
      return {
        validJwt: true,
        authorized: true,
        isAdmin: false,
        uid: payload.sub,
        token,
      };
    }
  } catch {
    // ignore
  }

  return {
    validJwt: true,
    authorized: false,
    isAdmin: false,
    uid: payload.sub,
    token,
  };
}

let cachedServiceToken: { token: string; expiresAt: number } = {
  token: '',
  expiresAt: 0,
};

async function getFirestoreAdminAccessToken(): Promise<string | null> {
  const now = Date.now();
  if (cachedServiceToken.token && now < cachedServiceToken.expiresAt) {
    return cachedServiceToken.token;
  }

  let clientEmail = stripOuterQuotes(process.env.FIREBASE_CLIENT_EMAIL);
  let privateKey = stripOuterQuotes(process.env.FIREBASE_PRIVATE_KEY).replace(
    /\\n/g,
    '\n'
  );

  const rawSaJson =
    process.env.FIREBASE_SERVICE_ACCOUNT_JSON ||
    process.env.GOOGLE_APPLICATION_CREDENTIALS_JSON ||
    '';
  if (rawSaJson.trim()) {
    try {
      const parsed = JSON.parse(rawSaJson) as {
        client_email?: string;
        private_key?: string;
      };
      if (parsed.client_email && parsed.private_key) {
        clientEmail = parsed.client_email;
        privateKey = parsed.private_key;
      }
    } catch {
      // ignore invalid JSON
    }
  }

  if (!clientEmail || !privateKey) return null;

  try {
    const iat = Math.floor(now / 1000);
    const exp = iat + 3300;
    const toBase64Url = (obj: unknown) =>
      Buffer.from(JSON.stringify(obj), 'utf8')
        .toString('base64')
        .replace(/=/g, '')
        .replace(/\+/g, '-')
        .replace(/\//g, '_');

    const unsigned = `${toBase64Url({ alg: 'RS256', typ: 'JWT' })}.${toBase64Url({
      iss: clientEmail,
      sub: clientEmail,
      aud: 'https://oauth2.googleapis.com/token',
      scope: 'https://www.googleapis.com/auth/datastore',
      iat,
      exp,
    })}`;
    const signer = crypto.createSign('RSA-SHA256');
    signer.update(unsigned);
    signer.end();
    const sig = signer
      .sign(privateKey)
      .toString('base64')
      .replace(/=/g, '')
      .replace(/\+/g, '-')
      .replace(/\//g, '_');

    const resp = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion: `${unsigned}.${sig}`,
      }).toString(),
      signal: AbortSignal.timeout(6000),
    });
    if (!resp.ok) return null;
    const data = (await resp.json()) as {
      access_token?: string;
      expires_in?: number;
    };
    if (!data.access_token) return null;
    cachedServiceToken = {
      token: data.access_token,
      expiresAt: now + Math.max(60, (data.expires_in || 3600) - 120) * 1000,
    };
    return data.access_token;
  } catch {
    return null;
  }
}

function getClientIp(req: IncomingMessage): string {
  const fwd = req.headers['x-forwarded-for'];
  const raw = Array.isArray(fwd)
    ? fwd[0]
    : typeof fwd === 'string'
    ? fwd.split(',')[0]
    : req.socket?.remoteAddress || 'unknown';
  return (raw || 'unknown').trim().slice(0, 80);
}

function checkSlidingIpRateLimit(
  bucketKey: string,
  maxHits: number,
  windowMs: number
): boolean {
  const now = Date.now();
  if (ipEventWindows.size > 5000) {
    for (const [k, list] of ipEventWindows.entries()) {
      const fresh = list.filter((t) => now - t < windowMs);
      if (fresh.length === 0) ipEventWindows.delete(k);
      else ipEventWindows.set(k, fresh);
    }
  }
  const prev = ipEventWindows.get(bucketKey) || [];
  const fresh = prev.filter((t) => now - t < windowMs);
  if (fresh.length >= maxHits) {
    ipEventWindows.set(bucketKey, fresh);
    return false;
  }
  fresh.push(now);
  ipEventWindows.set(bucketKey, fresh);
  return true;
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
  if (req.method === 'GET' || req.method === 'HEAD') return {};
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

function escapeTelegramHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function formatSafeMessagePreview(raw: string, maxChars = 150): string {
  const normalized = raw
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\s+/g, ' ')
    .trim();
  if (!normalized) return '';
  const sliced =
    normalized.length > maxChars
      ? `${normalized.slice(0, maxChars - 3).trimEnd()}...`
      : normalized;
  return escapeTelegramHtml(sliced);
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
  if (
    lower.includes('need administrator rights') ||
    lower.includes('not enough rights')
  ) {
    return 'Bot chưa có quyền gửi tin nhắn trong Channel/Group này.';
  }
  return desc || `Telegram Bot API trả về lỗi HTTP ${status}.`;
}

async function getNotificationPrefs(): Promise<StoredNotificationPrefs> {
  const r2 = createR2Client();
  if (r2) {
    try {
      const resp = await r2.client.send(
        new GetObjectCommand({
          Bucket: r2.bucket,
          Key: 'meta/_notification-prefs.json',
        })
      );
      const bytes = await resp.Body?.transformToByteArray();
      if (bytes) {
        const parsed = JSON.parse(
          Buffer.from(bytes).toString('utf8')
        ) as Partial<StoredNotificationPrefs>;
        return {
          telegramNotifyRevision: parsed.telegramNotifyRevision !== false,
          telegramNotifyMessage: parsed.telegramNotifyMessage !== false,
          telegramNotifyDeadline: parsed.telegramNotifyDeadline !== false,
          updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : '',
        };
      }
    } catch {
      // fall through
    }
  }

  try {
    const raw = await fs.promises.readFile(PREFS_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Partial<StoredNotificationPrefs>;
    return {
      telegramNotifyRevision: parsed.telegramNotifyRevision !== false,
      telegramNotifyMessage: parsed.telegramNotifyMessage !== false,
      telegramNotifyDeadline: parsed.telegramNotifyDeadline !== false,
      updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : '',
    };
  } catch {
    return DEFAULT_PREFS;
  }
}

async function saveNotificationPrefs(
  prefs: StoredNotificationPrefs
): Promise<void> {
  const r2 = createR2Client();
  if (r2) {
    await r2.client.send(
      new PutObjectCommand({
        Bucket: r2.bucket,
        Key: 'meta/_notification-prefs.json',
        Body: JSON.stringify(prefs),
        ContentType: 'application/json',
      })
    );
  }
  try {
    await fs.promises.mkdir(UPLOADS_DIR, { recursive: true });
    await fs.promises.writeFile(PREFS_FILE, JSON.stringify(prefs), 'utf8');
  } catch {
    // ignore read-only /tmp errors when R2 succeeded
  }
}

async function dispatchTelegramHtml(
  htmlText: string
): Promise<{ ok: boolean; error?: string }> {
  const env = inspectTelegramEnv();
  if (!env.hasToken || !env.hasChatId) {
    return {
      ok: false,
      error:
        'Chưa cấu hình TELEGRAM_BOT_TOKEN và TELEGRAM_CHAT_ID trong biến môi trường máy chủ.',
    };
  }

  try {
    const resp = await fetch(
      `https://api.telegram.org/bot${encodeURIComponent(env.botToken)}/sendMessage`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: env.chatId,
          text: htmlText.slice(0, 3800),
          parse_mode: 'HTML',
          disable_web_page_preview: true,
        }),
        signal: AbortSignal.timeout(8000),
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

function resolveAction(
  req: IncomingMessage & { query?: Record<string, string | string[]> }
): string {
  const qAction = req.query?.action;
  if (typeof qAction === 'string' && qAction.trim()) {
    return qAction.trim().toLowerCase();
  }
  if (Array.isArray(qAction) && qAction[0]) {
    return qAction[0].trim().toLowerCase();
  }
  const urlPath = (req.url || '').split('?')[0];
  const segments = urlPath.split('/').filter(Boolean);
  return (segments[segments.length - 1] || '').toLowerCase();
}

export default async function handler(
  req: IncomingMessage & {
    body?: unknown;
    query?: Record<string, string | string[]>;
  },
  res: ServerResponse
): Promise<void> {
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.end();
    return;
  }

  const action = resolveAction(req);
  const isPublicClientAction =
    action === 'new-inquiry' || action === 'client-event';

  const verifiedAuth = await verifyFirebaseIdToken(req.headers.authorization);

  if (!isPublicClientAction) {
    if (!verifiedAuth.authorized) {
      sendJson(res, verifiedAuth.validJwt ? 403 : 401, {
        ok: false,
        error:
          'Yêu cầu tài khoản đã xác minh email với quyền Admin hoặc Nhân sự đang hoạt động.',
      });
      return;
    }
    if (action === 'preferences' && !verifiedAuth.isAdmin) {
      sendJson(res, 403, {
        ok: false,
        error: 'Chỉ Admin đã xác minh email mới có quyền cập nhật tùy chọn Telegram.',
      });
      return;
    }
  }

  // 1. GET /api/notifications/telegram/status
  if (action === 'status') {
    const env = inspectTelegramEnv();
    const configured = env.hasToken && env.hasChatId;
    if (!configured) {
      const missing: string[] = [];
      if (!env.hasToken) missing.push('TELEGRAM_BOT_TOKEN');
      if (!env.hasChatId) missing.push('TELEGRAM_CHAT_ID');
      sendJson(res, 200, {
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
        { signal: AbortSignal.timeout(5000) }
      );
      const meJson = (await meResp.json().catch(() => null)) as {
        ok?: boolean;
        description?: string;
        result?: { username?: string };
      } | null;
      if (!meResp.ok || !meJson?.ok) {
        sendJson(res, 200, {
          configured: true,
          hasToken: true,
          hasChatId: true,
          botReachable: false,
          error: formatTelegramApiError(meResp.status, meJson?.description),
        });
        return;
      }
      sendJson(res, 200, {
        configured: true,
        hasToken: true,
        hasChatId: true,
        botReachable: true,
        botUsername: meJson.result?.username || '',
      });
    } catch (err) {
      sendJson(res, 200, {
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
    return;
  }

  if (req.method !== 'POST') {
    sendJson(res, 405, { ok: false, error: 'Method Not Allowed. Use POST.' });
    return;
  }

  let body: Record<string, unknown> = {};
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

  // 2. POST /api/notifications/telegram/preferences
  if (action === 'preferences') {
    const prefs: StoredNotificationPrefs = {
      telegramNotifyRevision: body.telegramNotifyRevision !== false,
      telegramNotifyMessage: body.telegramNotifyMessage !== false,
      telegramNotifyDeadline: body.telegramNotifyDeadline !== false,
      updatedAt: new Date().toISOString(),
    };
    try {
      await saveNotificationPrefs(prefs);
      sendJson(res, 200, { ok: true });
    } catch {
      sendJson(res, 500, {
        ok: false,
        error: 'Không thể lưu tùy chọn Telegram phía máy chủ.',
      });
    }
    return;
  }

  // 3. POST /api/notifications/telegram/test
  if (action === 'test') {
    const result = await dispatchTelegramHtml(
      [
        '<b>AssignTrack · Kiểm tra kết nối Telegram Bot</b>',
        `Thời gian: ${new Date().toLocaleString('vi-VN')}`,
        'Hệ thống thông báo Deadline, Yêu cầu chỉnh sửa và Tin nhắn khách hàng đã sẵn sàng.',
      ].join('\n')
    );
    if (!result.ok) {
      sendJson(res, 400, { ok: false, error: result.error });
      return;
    }
    sendJson(res, 200, { ok: true });
    return;
  }

  // 4. POST /api/notifications/telegram/notify
  if (action === 'notify') {
    const env = inspectTelegramEnv();
    if (!env.hasToken || !env.hasChatId) {
      sendJson(res, 200, { ok: false, skipped: true });
      return;
    }
    const title =
      typeof body.title === 'string' ? body.title.trim().slice(0, 180) : '';
    const lines = Array.isArray(body.lines)
      ? body.lines
          .filter((l: unknown): l is string => typeof l === 'string')
          .slice(0, 20)
          .map((l: string) => escapeTelegramHtml(l.trim().slice(0, 300)))
      : [];

    if (!title && lines.length === 0) {
      sendJson(res, 400, { ok: false, error: 'Thiếu nội dung thông báo.' });
      return;
    }

    const html = [
      `<b>${escapeTelegramHtml(title || 'AssignTrack Thông báo')}</b>`,
      ...lines,
    ].join('\n');
    const result = await dispatchTelegramHtml(html);
    if (!result.ok) {
      sendJson(res, 502, { ok: false, error: result.error });
      return;
    }
    sendJson(res, 200, { ok: true });
    return;
  }

  const now = Date.now();
  for (const [k, ts] of notifiedRecordIds.entries()) {
    if (now - ts > 30 * 60 * 1000) notifiedRecordIds.delete(k);
  }
  const clientIp = getClientIp(req);

  // 5. POST /api/notifications/telegram/client-event
  if (action === 'client-event') {
    const env = inspectTelegramEnv();
    if (!env.hasToken || !env.hasChatId) {
      sendJson(res, 200, { ok: false, skipped: true });
      return;
    }

    const orderCode =
      typeof body.orderCode === 'string'
        ? body.orderCode.trim().toUpperCase()
        : '';
    const eventType =
      body.eventType === 'revision' || body.eventType === 'message'
        ? body.eventType
        : '';
    const recordId =
      typeof body.recordId === 'string' ? body.recordId.trim() : '';

    if (
      !orderCode ||
      !/^[A-Z0-9-]{4,32}$/.test(orderCode) ||
      !eventType ||
      !/^[a-zA-Z0-9_-]{4,64}$/.test(recordId)
    ) {
      sendJson(res, 400, { ok: false, error: 'Dữ liệu sự kiện không hợp lệ.' });
      return;
    }

    if (!checkSlidingIpRateLimit(`evt:${clientIp}`, 8, 5 * 60 * 1000)) {
      sendJson(res, 429, {
        ok: false,
        throttled: true,
        error: 'Gửi sự kiện thông báo quá nhanh. Vui lòng thử lại sau ít phút.',
      });
      return;
    }

    const prefs = await getNotificationPrefs();
    if (eventType === 'revision' && !prefs.telegramNotifyRevision) {
      sendJson(res, 200, { ok: true, skipped: true });
      return;
    }
    if (eventType === 'message' && !prefs.telegramNotifyMessage) {
      sendJson(res, 200, { ok: true, skipped: true });
      return;
    }

    const dedupeKey = `${orderCode}:${eventType}:${recordId}`;
    if (notifiedRecordIds.has(dedupeKey)) {
      sendJson(res, 200, { ok: true, deduplicated: true });
      return;
    }

    const cooldownKey = `${orderCode}:${eventType}`;
    const lastSent = orderCooldowns.get(cooldownKey) || 0;
    if (now - lastSent < 8000) {
      sendJson(res, 200, { ok: true, throttled: true });
      return;
    }

    const subCol = eventType === 'revision' ? 'revisions' : 'messages';
    const recordUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
      FIREBASE_CFG.projectId
    )}/databases/${encodeURIComponent(
      FIREBASE_CFG.databaseId
    )}/documents/trackingPortals/${encodeURIComponent(
      orderCode
    )}/${subCol}/${encodeURIComponent(recordId)}`;

    let verifiedSenderName = 'Khách hàng';
    let verifiedRawText = '';

    try {
      const saToken = await getFirestoreAdminAccessToken();
      const restHeaders: Record<string, string> = {};
      if (saToken) {
        restHeaders.Authorization = `Bearer ${saToken}`;
      } else if (verifiedAuth.validJwt && verifiedAuth.token) {
        restHeaders.Authorization = `Bearer ${verifiedAuth.token}`;
      }

      const recordResp = await fetch(recordUrl, {
        headers: restHeaders,
        signal: AbortSignal.timeout(6000),
      });
      if (!recordResp.ok) {
        sendJson(res, 404, {
          ok: false,
          error: 'Không tìm thấy bản ghi sự kiện hợp lệ trên Firestore.',
        });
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
        sendJson(res, 400, {
          ok: false,
          error: 'Dữ liệu đơn hàng không khớp với bản ghi Firestore.',
        });
        return;
      }

      if (eventType === 'message') {
        if (fields.senderRole?.stringValue !== 'client') {
          sendJson(res, 200, { ok: true, skipped: true });
          return;
        }
        const createdMs = Number(
          fields.createdAtMs?.integerValue ||
            fields.createdAtMs?.doubleValue ||
            0
        );
        if (
          !Number.isFinite(createdMs) ||
          Math.abs(now - createdMs) > 10 * 60 * 1000
        ) {
          sendJson(res, 400, {
            ok: false,
            error: 'Sự kiện đã quá thời hạn thông báo.',
          });
          return;
        }
        verifiedSenderName = (
          fields.senderName?.stringValue || 'Khách hàng'
        ).slice(0, 60);
        verifiedRawText = fields.body?.stringValue || '';
      } else {
        const createdMs = Date.parse(fields.createdAt?.stringValue || '');
        if (
          !Number.isFinite(createdMs) ||
          Math.abs(now - createdMs) > 10 * 60 * 1000
        ) {
          sendJson(res, 400, {
            ok: false,
            error: 'Sự kiện đã quá thời hạn thông báo.',
          });
          return;
        }
        verifiedRawText = fields.message?.stringValue || '';
      }
    } catch {
      sendJson(res, 502, {
        ok: false,
        error: 'Không thể xác thực sự kiện với Firestore.',
      });
      return;
    }

    const messagePreview = formatSafeMessagePreview(
      verifiedRawText ||
        (typeof body.messagePreview === 'string' ? body.messagePreview : ''),
      150
    );
    if (!messagePreview) {
      sendJson(res, 400, { ok: false, error: 'Nội dung thông báo trống.' });
      return;
    }

    notifiedRecordIds.set(dedupeKey, now);
    orderCooldowns.set(cooldownKey, now);

    const header =
      eventType === 'revision'
        ? `<b>AssignTrack · Yêu cầu chỉnh sửa mới (#${escapeTelegramHtml(orderCode)})</b>`
        : `<b>AssignTrack · Tin nhắn mới từ khách hàng (#${escapeTelegramHtml(orderCode)})</b>`;
    const html = [
      header,
      `Người gửi: <b>${escapeTelegramHtml(verifiedSenderName)}</b>`,
      `Nội dung: <i>"${messagePreview}"</i>`,
      `Mã sự kiện: <code>${escapeTelegramHtml(recordId)}</code>`,
      `Thời gian: ${new Date().toLocaleString('vi-VN')}`,
    ].join('\n');

    const result = await dispatchTelegramHtml(html);
    if (!result.ok) {
      sendJson(res, 502, { ok: false, error: result.error });
      return;
    }
    sendJson(res, 200, { ok: true });
    return;
  }

  // 6. POST /api/notifications/telegram/new-inquiry
  if (action === 'new-inquiry') {
    const env = inspectTelegramEnv();
    if (!env.hasToken || !env.hasChatId) {
      sendJson(res, 200, { ok: false, skipped: true });
      return;
    }

    const inquiryId =
      typeof body.inquiryId === 'string'
        ? body.inquiryId.trim().slice(0, 128)
        : '';
    const inquiryCode =
      typeof body.inquiryCode === 'string'
        ? body.inquiryCode.trim().toUpperCase().slice(0, 32)
        : '';
    let customerName =
      typeof body.customerName === 'string'
        ? body.customerName.trim().slice(0, 120)
        : '';
    let contactInfo =
      typeof body.contactInfo === 'string'
        ? body.contactInfo.trim().slice(0, 160)
        : '';
    let serviceType =
      typeof body.serviceType === 'string'
        ? body.serviceType.trim().slice(0, 100)
        : '';
    let subject =
      typeof body.subject === 'string' ? body.subject.trim().slice(0, 120) : '';
    let topic =
      typeof body.topic === 'string' ? body.topic.trim().slice(0, 240) : '';
    let wordCount =
      typeof body.wordCount === 'number' && Number.isFinite(body.wordCount)
        ? Math.max(0, Math.round(body.wordCount))
        : 0;
    let citationStyle =
      typeof body.citationStyle === 'string'
        ? body.citationStyle.trim().slice(0, 30)
        : 'APA';
    let deadlineAt =
      typeof body.deadlineAt === 'number' && Number.isFinite(body.deadlineAt)
        ? body.deadlineAt
        : 0;
    let notes =
      typeof body.notes === 'string'
        ? body.notes.trim().slice(0, 600)
        : typeof body.messagePreview === 'string'
        ? body.messagePreview.trim().slice(0, 600)
        : '';
    const attachmentNames = Array.isArray(body.attachmentNames)
      ? body.attachmentNames
          .filter(
            (n: unknown): n is string =>
              typeof n === 'string' && n.trim().length > 0
          )
          .slice(0, 5)
          .map((n: string) => n.trim().slice(0, 120))
      : [];

    if (
      !inquiryCode ||
      !/^[A-Z0-9-]{4,32}$/.test(inquiryCode) ||
      (inquiryId && !/^[a-zA-Z0-9_-]{4,128}$/.test(inquiryId)) ||
      !customerName ||
      !contactInfo ||
      !subject ||
      !topic
    ) {
      sendJson(res, 400, {
        ok: false,
        error: 'Thiếu thông tin bắt buộc của phiếu đăng ký.',
      });
      return;
    }

    const dedupeKey = `inq:${inquiryId || inquiryCode}`;
    if (notifiedRecordIds.has(dedupeKey)) {
      sendJson(res, 200, { ok: true, deduplicated: true });
      return;
    }

    if (!checkSlidingIpRateLimit(`inq:${clientIp}`, 5, 10 * 60 * 1000)) {
      sendJson(res, 429, {
        ok: false,
        throttled: true,
        error: 'Gửi phiếu đăng ký quá nhanh. Vui lòng thử lại sau ít phút.',
      });
      return;
    }

    // Verify inquiry record on Firestore REST API when Service Account or Admin token is available
    const adminBearer =
      (await getFirestoreAdminAccessToken()) ||
      (verifiedAuth.isAdmin && verifiedAuth.token ? verifiedAuth.token : null);

    if (adminBearer) {
      try {
        type InquiryRestFields = Record<
          string,
          { stringValue?: string; integerValue?: string; doubleValue?: number }
        >;
        let verifiedFields: InquiryRestFields | null = null;

        if (inquiryId) {
          const docUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
            FIREBASE_CFG.projectId
          )}/databases/${encodeURIComponent(
            FIREBASE_CFG.databaseId
          )}/documents/orderInquiries/${encodeURIComponent(inquiryId)}`;
          const docResp = await fetch(docUrl, {
            headers: { Authorization: `Bearer ${adminBearer}` },
            signal: AbortSignal.timeout(6000),
          });
          if (!docResp.ok) {
            sendJson(res, 404, {
              ok: false,
              error: 'Không tìm thấy phiếu đăng ký hợp lệ trên Firestore.',
            });
            return;
          }
          const docJson = (await docResp.json()) as {
            fields?: InquiryRestFields;
          };
          verifiedFields = docJson.fields || null;
        } else {
          const queryUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
            FIREBASE_CFG.projectId
          )}/databases/${encodeURIComponent(
            FIREBASE_CFG.databaseId
          )}/documents:runQuery`;
          const queryResp = await fetch(queryUrl, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${adminBearer}`,
            },
            body: JSON.stringify({
              structuredQuery: {
                from: [{ collectionId: 'orderInquiries' }],
                where: {
                  fieldFilter: {
                    field: { fieldPath: 'inquiryCode' },
                    op: 'EQUAL',
                    value: { stringValue: inquiryCode },
                  },
                },
                limit: 1,
              },
            }),
            signal: AbortSignal.timeout(6000),
          });
          if (queryResp.ok) {
            const rows = (await queryResp.json()) as Array<{
              document?: { fields?: InquiryRestFields };
            }>;
            verifiedFields = rows[0]?.document?.fields || null;
          }
        }

        if (
          !verifiedFields ||
          verifiedFields.inquiryCode?.stringValue !== inquiryCode ||
          verifiedFields.status?.stringValue !== 'new'
        ) {
          sendJson(res, 404, {
            ok: false,
            error: 'Phiếu đăng ký không tồn tại hoặc không hợp lệ trên Firestore.',
          });
          return;
        }

        const createdMs = Date.parse(verifiedFields.createdAt?.stringValue || '');
        if (
          !Number.isFinite(createdMs) ||
          Math.abs(now - createdMs) > 15 * 60 * 1000
        ) {
          sendJson(res, 400, {
            ok: false,
            error: 'Phiếu đăng ký đã quá thời hạn gửi thông báo mới.',
          });
          return;
        }

        customerName = verifiedFields.customerName?.stringValue || customerName;
        contactInfo = verifiedFields.contactInfo?.stringValue || contactInfo;
        serviceType = verifiedFields.serviceType?.stringValue || serviceType;
        subject = verifiedFields.subject?.stringValue || subject;
        topic = verifiedFields.topic?.stringValue || topic;
        notes = verifiedFields.notes?.stringValue ?? notes;
        const dbWordCount = Number(
          verifiedFields.wordCount?.integerValue ||
            verifiedFields.wordCount?.doubleValue ||
            wordCount
        );
        if (Number.isFinite(dbWordCount)) wordCount = dbWordCount;
        const dbDeadline = Number(
          verifiedFields.deadlineAt?.integerValue ||
            verifiedFields.deadlineAt?.doubleValue ||
            deadlineAt
        );
        if (Number.isFinite(dbDeadline)) deadlineAt = dbDeadline;
        citationStyle =
          verifiedFields.citationStyle?.stringValue || citationStyle;
      } catch {
        sendJson(res, 502, {
          ok: false,
          error: 'Không thể đối chiếu phiếu đăng ký với Firestore.',
        });
        return;
      }
    }

    notifiedRecordIds.set(dedupeKey, now);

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

    const previewSnippet = formatSafeMessagePreview(notes || topic, 150);

    const lines = [
      `<b>AssignTrack · ĐƠN ĐĂNG KÝ MỚI (#${escapeTelegramHtml(inquiryCode)})</b>`,
      `Khách hàng: <b>${escapeTelegramHtml(customerName)}</b>`,
      `Liên hệ (Zalo/FB): <code>${escapeTelegramHtml(contactInfo)}</code>`,
      `Dịch vụ: ${escapeTelegramHtml(serviceType || 'Hỗ trợ học thuật')}`,
      `Môn học: ${escapeTelegramHtml(subject)}`,
      `Đề tài: ${escapeTelegramHtml(topic)}`,
      `Độ dài & Chuẩn: ${
        wordCount > 0 ? `${wordCount.toLocaleString('vi-VN')} từ` : 'Chưa rõ'
      } · ${escapeTelegramHtml(citationStyle)}`,
      `Deadline: ${escapeTelegramHtml(deadlineStr)}`,
    ];
    if (attachmentNames.length > 0) {
      lines.push(
        `Tệp đề bài (${attachmentNames.length}): ${escapeTelegramHtml(
          attachmentNames.join(', ')
        )}`
      );
    }
    if (previewSnippet) {
      lines.push(`Ghi chú khách nhắn: <i>"${previewSnippet}"</i>`);
    }
    lines.push(
      '',
      'Mở <b>Cổng Admin -&gt; Tab Đơn hàng -&gt; Đơn đăng ký mới</b> để duyệt và tạo đơn trực tiếp.'
    );

    const result = await dispatchTelegramHtml(lines.join('\n'));
    if (!result.ok) {
      sendJson(res, 502, { ok: false, error: result.error });
      return;
    }
    sendJson(res, 200, { ok: true });
    return;
  }

  sendJson(res, 404, {
    ok: false,
    error: `Unknown Telegram action: ${action}`,
  });
}
