import type { IncomingMessage, ServerResponse } from 'http';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

const ADMIN_EMAIL = (
  process.env.ADMIN_OWNER_EMAIL || 'vule160404@gmail.com'
)
  .trim()
  .toLowerCase();
const REMOVED_LEGACY_EMAIL = 'cycloneielts@gmail.com';
const GOOGLE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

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

  if (req.method !== 'POST' && req.method !== 'GET') {
    sendJson(res, 405, { ok: false, error: 'Method Not Allowed.' });
    return;
  }

  const authHeader = req.headers?.authorization || '';
  if (!authHeader.startsWith('Bearer ') || !FIREBASE_CFG.projectId) {
    sendJson(res, 200, {
      ok: true,
      authorized: false,
      isAdmin: false,
      isOwner: false,
      isRevoked: false,
      isRemovedLegacy: false,
    });
    return;
  }

  const token = authHeader.slice(7).trim();
  const parts = token.split('.');
  if (parts.length !== 3) {
    sendJson(res, 200, {
      ok: true,
      authorized: false,
      isAdmin: false,
      isOwner: false,
      isRevoked: false,
      isRemovedLegacy: false,
    });
    return;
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
    sendJson(res, 200, {
      ok: true,
      authorized: false,
      isAdmin: false,
      isOwner: false,
      isRevoked: false,
      isRemovedLegacy: false,
    });
    return;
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
    !payload.email
  ) {
    sendJson(res, 200, {
      ok: true,
      authorized: false,
      isAdmin: false,
      isOwner: false,
      isRevoked: false,
      isRemovedLegacy: false,
    });
    return;
  }

  try {
    const certs = await getGoogleSecureTokenCerts();
    const pem = certs[header.kid];
    if (!pem) {
      sendJson(res, 200, {
        ok: true,
        authorized: false,
        isAdmin: false,
        isOwner: false,
        isRevoked: false,
        isRemovedLegacy: false,
      });
      return;
    }
    const verifier = crypto.createVerify('RSA-SHA256');
    verifier.update(`${headerB64}.${payloadB64}`);
    verifier.end();
    const sigBuf = Buffer.from(
      sigB64.replace(/-/g, '+').replace(/_/g, '/'),
      'base64'
    );
    if (!verifier.verify(pem, sigBuf)) {
      sendJson(res, 200, {
        ok: true,
        authorized: false,
        isAdmin: false,
        isOwner: false,
        isRevoked: false,
        isRemovedLegacy: false,
      });
      return;
    }
  } catch {
    sendJson(res, 200, {
      ok: true,
      authorized: false,
      isAdmin: false,
      isOwner: false,
      isRevoked: false,
      isRemovedLegacy: false,
    });
    return;
  }

  const email = payload.email.trim().toLowerCase();
  if (email === REMOVED_LEGACY_EMAIL) {
    sendJson(res, 200, {
      ok: true,
      authorized: false,
      isAdmin: false,
      isOwner: false,
      isRevoked: true,
      isRemovedLegacy: true,
    });
    return;
  }

  if (payload.email_verified !== true) {
    sendJson(res, 200, {
      ok: true,
      authorized: false,
      isAdmin: false,
      isOwner: false,
      isRevoked: false,
      isRemovedLegacy: false,
      uid: payload.sub,
    });
    return;
  }

  if (email === ADMIN_EMAIL) {
    sendJson(res, 200, {
      ok: true,
      authorized: true,
      isAdmin: true,
      isOwner: true,
      isRevoked: false,
      isRemovedLegacy: false,
      uid: payload.sub,
    });
    return;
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
    if (userResp.ok) {
      const userDoc = (await userResp.json()) as {
        fields?: {
          role?: { stringValue?: string };
          status?: { stringValue?: string };
        };
      };
      const role = userDoc.fields?.role?.stringValue;
      const status = userDoc.fields?.status?.stringValue;
      const isRevoked = status === 'suspended';
      const isOwner = status === 'active' && role === 'owner';
      const isAdmin = isOwner || (status === 'active' && role === 'admin');
      const authorized = isAdmin || (status === 'active' && role === 'staff');
      sendJson(res, 200, {
        ok: true,
        authorized,
        isAdmin,
        isOwner,
        isRevoked,
        isRemovedLegacy: false,
        uid: payload.sub,
      });
      return;
    }
  } catch {
    // fall through
  }

  sendJson(res, 200, {
    ok: true,
    authorized: false,
    isAdmin: false,
    isOwner: false,
    isRevoked: false,
    isRemovedLegacy: false,
    uid: payload.sub,
  });
}
