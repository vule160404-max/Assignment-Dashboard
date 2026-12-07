import type { IncomingMessage, ServerResponse } from 'http';
import {
  buildConfiguredAiProvidersMap,
  loadAiProviderKeysUnified,
  sendJson,
  verifyTeamBearerToken,
} from '../../../server/serverAuthAndStorage.js';

export default async function handler(
  req: IncomingMessage,
  res: ServerResponse
): Promise<void> {
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.end();
    return;
  }

  if (req.method && req.method !== 'GET') {
    sendJson(res, 405, { ok: false, error: 'Method Not Allowed. Use GET.' });
    return;
  }

  const auth = await verifyTeamBearerToken(req.headers?.authorization);
  if (!auth.ok) {
    sendJson(res, auth.status, { ok: false, error: auth.error });
    return;
  }

  const vault = await loadAiProviderKeysUnified(req.headers?.cookie);
  sendJson(res, 200, {
    ok: true,
    configured: buildConfiguredAiProvidersMap(vault),
  });
}
