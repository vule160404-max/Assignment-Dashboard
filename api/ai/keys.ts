import type { IncomingMessage, ServerResponse } from 'http';
import {
  ALLOWED_AI_PROVIDERS,
  type AiProviderKeyName,
  type StoredAiProviderSecrets,
  buildConfiguredAiProvidersMap,
  loadAiProviderKeysUnified,
  readJsonBody,
  saveAiProviderKeysUnified,
  sendJson,
  verifyTeamBearerToken,
} from '../../server/serverAuthAndStorage.js';

export default async function handler(
  req: IncomingMessage & { body?: unknown },
  res: ServerResponse
): Promise<void> {
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.end();
    return;
  }

  const auth = await verifyTeamBearerToken(req.headers?.authorization);
  if (!auth.ok) {
    sendJson(res, auth.status, { ok: false, error: auth.error });
    return;
  }

  try {
    const current = await loadAiProviderKeysUnified(req.headers?.cookie);

    if (req.method === 'GET') {
      sendJson(res, 200, {
        ok: true,
        configured: buildConfiguredAiProvidersMap(current),
      });
      return;
    }

    if (
      req.method !== 'POST' &&
      req.method !== 'PUT' &&
      req.method !== 'DELETE'
    ) {
      sendJson(res, 405, { ok: false, error: 'Method Not Allowed.' });
      return;
    }

    if (!auth.isAdmin) {
      sendJson(res, 403, {
        ok: false,
        error: 'Chỉ Admin mới có quyền cập nhật API Key trong Server Vault.',
      });
      return;
    }

    const next: StoredAiProviderSecrets = { ...current };

    if (req.method === 'DELETE') {
      let body: Record<string, unknown> = {};
      try {
        body = await readJsonBody(req);
      } catch {
        // DELETE may have no body
      }
      const urlObj = new URL(req.url || '/', 'http://localhost');
      const targetProvider =
        typeof body.provider === 'string'
          ? body.provider.trim()
          : (urlObj.searchParams.get('provider') || '').trim();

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
      const body = await readJsonBody(req);

      if (
        typeof body.provider === 'string' &&
        ALLOWED_AI_PROVIDERS.includes(body.provider as AiProviderKeyName)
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
        for (const p of ALLOWED_AI_PROVIDERS) {
          const val = (body.keys as Record<string, unknown>)[p];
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
    sendJson(res, 200, {
      ok: true,
      configured: buildConfiguredAiProvidersMap(saved.secrets),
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
