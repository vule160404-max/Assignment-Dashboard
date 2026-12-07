import type { IncomingMessage, ServerResponse } from 'http';
import {
  getEnvAiProviderKey,
  loadAiProviderKeysUnified,
  readJsonBody,
  sendJson,
  verifyTeamBearerToken,
} from '../../../server/serverAuthAndStorage.js';

async function resolvePerplexityKey(
  req: IncomingMessage,
  rawKey?: string
): Promise<string> {
  if (rawKey && rawKey.trim()) return rawKey.trim();
  const vault = await loadAiProviderKeysUnified(req.headers?.cookie);
  if (vault.perplexity?.trim()) return vault.perplexity.trim();
  return getEnvAiProviderKey('perplexity');
}

export default async function handler(
  req: IncomingMessage & { body?: unknown },
  res: ServerResponse
): Promise<void> {
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.end();
    return;
  }

  if (req.method && req.method !== 'GET' && req.method !== 'POST') {
    sendJson(res, 405, { ok: false, error: 'Method Not Allowed.' });
    return;
  }

  const auth = await verifyTeamBearerToken(req.headers?.authorization);
  if (!auth.ok) {
    sendJson(res, auth.status, { ok: false, error: auth.error });
    return;
  }

  let body: Record<string, unknown> = {};
  try {
    body = await readJsonBody(req);
  } catch {
    // ignore
  }

  const rawKey = typeof body.apiKey === 'string' ? body.apiKey.trim() : '';
  const apiKey = await resolvePerplexityKey(req, rawKey);
  const serverKeyConfigured = Boolean(apiKey);

  if (!apiKey) {
    sendJson(res, 400, {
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
      sendJson(res, resp.status, {
        ok: false,
        serverKeyConfigured,
        error:
          errObj?.message ||
          `Không thể tải danh sách model từ Perplexity (HTTP ${resp.status}).`,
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

    sendJson(res, 200, {
      ok: true,
      serverKeyConfigured,
      count: models.length,
      models,
    });
  } catch (err) {
    sendJson(res, 502, {
      ok: false,
      serverKeyConfigured,
      error:
        err instanceof Error
          ? `Lỗi kết nối tới Perplexity: ${err.message}`
          : 'Không thể kết nối tới Perplexity.',
    });
  }
}
