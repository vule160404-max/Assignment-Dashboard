import type { IncomingMessage, ServerResponse } from 'http';
import {
  sendJson,
  verifyTeamBearerToken,
} from '../../server/serverAuthAndStorage.js';

export default async function handler(
  req: IncomingMessage,
  res: ServerResponse
): Promise<void> {
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.end();
    return;
  }

  if (req.method && req.method !== 'POST' && req.method !== 'GET') {
    sendJson(res, 405, {
      ok: false,
      authorized: false,
      error: 'Method Not Allowed.',
    });
    return;
  }

  const auth = await verifyTeamBearerToken(req.headers?.authorization);
  if (!auth.ok) {
    sendJson(res, auth.status, {
      ok: false,
      authorized: false,
      isAdmin: false,
      isOwner: false,
      isRevoked: Boolean(auth.isRemovedLegacy),
      isRemovedLegacy: Boolean(auth.isRemovedLegacy),
      error: auth.error,
    });
    return;
  }

  sendJson(res, 200, {
    ok: true,
    authorized: true,
    uid: auth.uid,
    email: auth.email,
    role: auth.role,
    isAdmin: auth.isAdmin,
    isOwner: auth.role === 'owner',
    isRevoked: false,
    isRemovedLegacy: false,
  });
}
