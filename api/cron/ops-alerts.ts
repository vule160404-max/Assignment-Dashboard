import type { IncomingMessage, ServerResponse } from 'http';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';

export const maxDuration = 60;

const UPLOADS_DIR = process.env.VERCEL
  ? path.resolve('/tmp', 'assigntrack-uploads')
  : path.resolve(process.cwd(), 'uploads');
const OPS_STATE_FILE = path.join(UPLOADS_DIR, '.ops-alerts-state.json');
const PREFS_FILE = path.join(UPLOADS_DIR, '.notification-prefs.json');

const ADMIN_EMAIL = (
  process.env.ADMIN_OWNER_EMAIL || 'vule160404@gmail.com'
)
  .trim()
  .toLowerCase();
const REMOVED_LEGACY_EMAIL = 'cycloneielts@gmail.com';
const GOOGLE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

interface OpsAlertsState {
  alertedInquiries: Record<string, number>;
  alertedDeadlines: Record<string, number>;
  updatedAt: string;
}

interface StoredNotificationPrefs {
  telegramNotifyRevision: boolean;
  telegramNotifyMessage: boolean;
  telegramNotifyDeadline: boolean;
}

type FirestoreFieldVal = {
  stringValue?: string;
  integerValue?: string;
  doubleValue?: number;
  booleanValue?: boolean;
};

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

function timingSafeEqualUtf8(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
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

async function verifyAdminBearerToken(authHeader?: string): Promise<{
  authenticated: boolean;
  isAdmin: boolean;
  token?: string;
}> {
  if (
    !authHeader ||
    !authHeader.startsWith('Bearer ') ||
    !FIREBASE_CFG.projectId
  ) {
    return { authenticated: false, isAdmin: false };
  }
  const token = authHeader.slice(7).trim();
  const parts = token.split('.');
  if (parts.length !== 3) {
    return { authenticated: false, isAdmin: false };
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
    return { authenticated: false, isAdmin: false };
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
    return { authenticated: false, isAdmin: false };
  }

  try {
    const certs = await getGoogleSecureTokenCerts();
    const pem = certs[header.kid];
    if (!pem) return { authenticated: false, isAdmin: false };
    const verifier = crypto.createVerify('RSA-SHA256');
    verifier.update(`${headerB64}.${payloadB64}`);
    verifier.end();
    const sigBuf = Buffer.from(
      sigB64.replace(/-/g, '+').replace(/_/g, '/'),
      'base64'
    );
    if (!verifier.verify(pem, sigBuf)) {
      return { authenticated: false, isAdmin: false };
    }
  } catch {
    return { authenticated: false, isAdmin: false };
  }

  const normalizedEmail = payload.email.trim().toLowerCase();
  if (normalizedEmail === REMOVED_LEGACY_EMAIL) {
    return { authenticated: true, isAdmin: false };
  }
  if (normalizedEmail === ADMIN_EMAIL) {
    return { authenticated: true, isAdmin: true, token };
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
      return { authenticated: true, isAdmin: false };
    }
    const userDoc = (await userResp.json()) as {
      fields?: {
        role?: { stringValue?: string };
        status?: { stringValue?: string };
      };
    };
    const role = userDoc.fields?.role?.stringValue;
    const status = userDoc.fields?.status?.stringValue;
    if (status === 'active' && (role === 'owner' || role === 'admin')) {
      return { authenticated: true, isAdmin: true, token };
    }
  } catch {
    // ignore
  }

  return { authenticated: true, isAdmin: false };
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

function escapeTelegramHtml(raw: string): string {
  return raw
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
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

async function dispatchTelegramHtml(
  htmlText: string
): Promise<{ ok: boolean; error?: string }> {
  const env = inspectTelegramEnv();
  if (!env.hasToken || !env.hasChatId) {
    return { ok: false, error: 'Telegram Bot chưa được cấu hình.' };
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
    return { ok: resp.ok };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Telegram request failed',
    };
  }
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
    };
  } catch {
    return {
      telegramNotifyRevision: true,
      telegramNotifyMessage: true,
      telegramNotifyDeadline: true,
    };
  }
}

async function loadOpsState(): Promise<OpsAlertsState> {
  const empty: OpsAlertsState = {
    alertedInquiries: {},
    alertedDeadlines: {},
    updatedAt: '',
  };
  const r2 = createR2Client();
  if (r2) {
    try {
      const resp = await r2.client.send(
        new GetObjectCommand({
          Bucket: r2.bucket,
          Key: 'meta/_ops-alerts-state.json',
        })
      );
      const bytes = await resp.Body?.transformToByteArray();
      if (bytes) {
        const parsed = JSON.parse(
          Buffer.from(bytes).toString('utf8')
        ) as Partial<OpsAlertsState>;
        return {
          alertedInquiries: parsed.alertedInquiries || {},
          alertedDeadlines: parsed.alertedDeadlines || {},
          updatedAt: parsed.updatedAt || '',
        };
      }
    } catch {
      // fall through
    }
  }
  try {
    const raw = await fs.promises.readFile(OPS_STATE_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Partial<OpsAlertsState>;
    return {
      alertedInquiries: parsed.alertedInquiries || {},
      alertedDeadlines: parsed.alertedDeadlines || {},
      updatedAt: parsed.updatedAt || '',
    };
  } catch {
    return empty;
  }
}

async function saveOpsState(state: OpsAlertsState): Promise<void> {
  const now = Date.now();
  const maxAgeMs = 14 * 24 * 3600 * 1000;
  const pruneMap = (map: Record<string, number>) => {
    const out: Record<string, number> = {};
    for (const [k, ts] of Object.entries(map)) {
      if (typeof ts === 'number' && now - ts < maxAgeMs) {
        out[k] = ts;
      }
    }
    return out;
  };
  const next: OpsAlertsState = {
    alertedInquiries: pruneMap(state.alertedInquiries),
    alertedDeadlines: pruneMap(state.alertedDeadlines),
    updatedAt: new Date(now).toISOString(),
  };

  const r2 = createR2Client();
  if (r2) {
    try {
      await r2.client.send(
        new PutObjectCommand({
          Bucket: r2.bucket,
          Key: 'meta/_ops-alerts-state.json',
          Body: JSON.stringify(next),
          ContentType: 'application/json',
        })
      );
    } catch {
      // ignore R2 errors
    }
  }
  try {
    await fs.promises.mkdir(UPLOADS_DIR, { recursive: true });
    await fs.promises.writeFile(OPS_STATE_FILE, JSON.stringify(next), 'utf8');
  } catch {
    // ignore read-only /tmp
  }
}

function readNumField(f?: FirestoreFieldVal): number {
  if (!f) return 0;
  if (typeof f.integerValue === 'string') return Number(f.integerValue) || 0;
  if (typeof f.doubleValue === 'number') return f.doubleValue;
  return 0;
}

function extractDocId(docName?: string): string {
  if (!docName) return '';
  const parts = docName.split('/');
  return parts[parts.length - 1] || '';
}

function sendJson(res: ServerResponse, statusCode: number, payload: unknown): void {
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(payload));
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

  if (req.method !== 'GET' && req.method !== 'POST') {
    sendJson(res, 405, { ok: false, error: 'Method Not Allowed.' });
    return;
  }

  const cronSecret = stripOuterQuotes(process.env.CRON_SECRET);
  const authHeader =
    typeof req.headers.authorization === 'string'
      ? req.headers.authorization.trim()
      : '';
  const headerCronSecret =
    typeof req.headers['x-cron-secret'] === 'string'
      ? req.headers['x-cron-secret'].trim()
      : '';

  let isAuthorizedCron = false;
  if (cronSecret.length >= 16) {
    const bearerCandidate = authHeader.startsWith('Bearer ')
      ? authHeader.slice(7).trim()
      : '';
    if (
      (bearerCandidate && timingSafeEqualUtf8(bearerCandidate, cronSecret)) ||
      (headerCronSecret && timingSafeEqualUtf8(headerCronSecret, cronSecret))
    ) {
      isAuthorizedCron = true;
    }
  }

  const verifiedAdmin = !isAuthorizedCron
    ? await verifyAdminBearerToken(authHeader)
    : { authenticated: true, isAdmin: false, token: undefined };

  if (!isAuthorizedCron && !verifiedAdmin.isAdmin) {
    sendJson(res, verifiedAdmin.authenticated ? 403 : 401, {
      ok: false,
      error:
        'Yêu cầu CRON_SECRET hợp lệ hoặc tài khoản Admin đã xác minh email.',
    });
    return;
  }

  const tgEnv = inspectTelegramEnv();
  if (!tgEnv.hasToken || !tgEnv.hasChatId) {
    sendJson(res, 200, {
      ok: true,
      skipped: true,
      reason: 'telegram_not_configured',
    });
    return;
  }

  const firestoreBearer =
    (await getFirestoreAdminAccessToken()) || verifiedAdmin.token || null;

  if (!firestoreBearer) {
    sendJson(res, 503, {
      ok: false,
      error:
        'Chưa cấu hình FIREBASE_SERVICE_ACCOUNT_JSON (hoặc Admin Bearer Token) để quét cảnh báo vận hành.',
    });
    return;
  }

  const queryUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    FIREBASE_CFG.projectId
  )}/databases/${encodeURIComponent(
    FIREBASE_CFG.databaseId
  )}/documents:runQuery`;

  const now = Date.now();
  const state = await loadOpsState();
  const prefs = await getNotificationPrefs();

  let overdueInquiriesCount = 0;
  let urgentOrders12hCount = 0;
  let urgentOrders6hCount = 0;
  let alertsSent = 0;

  try {
    // 1. Scan unhandled orderInquiries (status == 'new' for >= 15 minutes)
    const inqResp = await fetch(queryUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${firestoreBearer}`,
      },
      body: JSON.stringify({
        structuredQuery: {
          from: [{ collectionId: 'orderInquiries' }],
          where: {
            fieldFilter: {
              field: { fieldPath: 'status' },
              op: 'EQUAL',
              value: { stringValue: 'new' },
            },
          },
          limit: 100,
        },
      }),
      signal: AbortSignal.timeout(10_000),
    });

    if (inqResp.ok) {
      const rows = (await inqResp.json()) as Array<{
        document?: {
          name?: string;
          fields?: Record<string, FirestoreFieldVal>;
        };
      }>;

      const freshOverdueLines: string[] = [];
      for (const row of rows) {
        const doc = row.document;
        if (!doc?.fields) continue;
        const docId = extractDocId(doc.name);
        const inquiryCode = doc.fields.inquiryCode?.stringValue || docId;
        const createdMs = Date.parse(doc.fields.createdAt?.stringValue || '');
        if (!Number.isFinite(createdMs)) continue;

        const ageMs = now - createdMs;
        if (ageMs < 15 * 60 * 1000 || ageMs > 7 * 24 * 3600 * 1000) continue;

        overdueInquiriesCount += 1;
        const dedupeId = docId || inquiryCode;
        if (state.alertedInquiries[dedupeId]) continue;

        const waitMins = Math.round(ageMs / 60_000);
        const customerName = doc.fields.customerName?.stringValue || 'Khách hàng';
        const contactInfo = doc.fields.contactInfo?.stringValue || '';
        const subject = doc.fields.subject?.stringValue || '';
        freshOverdueLines.push(
          `• <b>#${escapeTelegramHtml(inquiryCode)}</b> - ${escapeTelegramHtml(
            customerName
          )} (${escapeTelegramHtml(contactInfo)}) · ${escapeTelegramHtml(
            subject
          )} · Chờ <b>${waitMins} phút</b>`
        );
        state.alertedInquiries[dedupeId] = now;
      }

      if (freshOverdueLines.length > 0) {
        const html = [
          `<b>AssignTrack · NHẮC XỬ LÝ PHIẾU ĐĂNG KÝ QUÁ 15 PHÚT (${freshOverdueLines.length})</b>`,
          ...freshOverdueLines.slice(0, 15),
          '',
          'Vui lòng mở <b>Cổng Admin -&gt; Đơn đăng ký mới</b> để phản hồi khách kịp thời.',
        ].join('\n');
        const sent = await dispatchTelegramHtml(html);
        if (sent.ok) alertsSent += 1;
      }
    }

    // 2. Scan active orders approaching <12h or <6h deadline milestones
    if (prefs.telegramNotifyDeadline) {
      const ordResp = await fetch(queryUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${firestoreBearer}`,
        },
        body: JSON.stringify({
          structuredQuery: {
            from: [{ collectionId: 'orders' }],
            where: {
              fieldFilter: {
                field: { fieldPath: 'orderStatus' },
                op: 'EQUAL',
                value: { stringValue: 'active' },
              },
            },
            limit: 200,
          },
        }),
        signal: AbortSignal.timeout(10_000),
      });

      if (ordResp.ok) {
        const rows = (await ordResp.json()) as Array<{
          document?: {
            name?: string;
            fields?: Record<string, FirestoreFieldVal>;
          };
        }>;

        const urgentLines: string[] = [];
        for (const row of rows) {
          const doc = row.document;
          if (!doc?.fields) continue;
          const docId = extractDocId(doc.name);
          const orderCode = doc.fields.orderCode?.stringValue || docId;
          const stage = doc.fields.stage?.stringValue || '';
          const progress = readNumField(doc.fields.progressPercent);
          if (stage === 'delivered_revision' || progress >= 100) continue;

          const internalDl = readNumField(doc.fields.internalDeadlineAt);
          const clientDl = readNumField(doc.fields.deadlineAt);
          const effectiveDl = internalDl > 0 ? internalDl : clientDl;
          if (effectiveDl <= 0) continue;

          const msLeft = effectiveDl - now;
          if (msLeft <= 0 || msLeft > 12 * 3600 * 1000) continue;

          const milestone = msLeft <= 6 * 3600 * 1000 ? '6h' : '12h';
          if (milestone === '6h') urgentOrders6hCount += 1;
          else urgentOrders12hCount += 1;

          const dedupeKey = `${docId || orderCode}:${milestone}`;
          if (state.alertedDeadlines[dedupeKey]) continue;

          const hoursLeft = (msLeft / 3_600_000).toFixed(1);
          const subject = doc.fields.subject?.stringValue || '';
          const staffName =
            doc.fields.assignedStaffName?.stringValue || 'Chưa phân công';
          const dlKind = internalDl > 0 ? 'Deadline nội bộ' : 'Deadline khách';
          urgentLines.push(
            `• <b>[${milestone === '6h' ? 'KHẨN &lt;6H' : 'SẮP ĐẾN &lt;12H'}] #${escapeTelegramHtml(
              orderCode
            )}</b> · ${escapeTelegramHtml(subject)} · CTV: ${escapeTelegramHtml(
              staffName
            )} · Tiến độ ${progress}% · Còn <b>${hoursLeft}h</b> (${dlKind})`
          );
          state.alertedDeadlines[dedupeKey] = now;
        }

        if (urgentLines.length > 0) {
          const html = [
            `<b>AssignTrack · CẢNH BÁO DEADLINE ĐƠN ACTIVE (${urgentLines.length})</b>`,
            ...urgentLines.slice(0, 15),
          ].join('\n');
          const sent = await dispatchTelegramHtml(html);
          if (sent.ok) alertsSent += 1;
        }
      }
    }

    await saveOpsState(state);

    sendJson(res, 200, {
      ok: true,
      checkedAt: new Date(now).toISOString(),
      overdueInquiriesCount,
      urgentOrders12hCount,
      urgentOrders6hCount,
      alertsSent,
    });
  } catch (err) {
    sendJson(res, 500, {
      ok: false,
      error:
        err instanceof Error
          ? `Lỗi quét cảnh báo vận hành: ${err.message}`
          : 'Không thể thực thi quét cảnh báo vận hành.',
    });
  }
}
