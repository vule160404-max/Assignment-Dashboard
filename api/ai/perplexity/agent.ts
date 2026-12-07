import type { IncomingMessage, ServerResponse } from 'http';
import {
  getEnvAiProviderKey,
  loadAiProviderKeysUnified,
  readJsonBody,
  sendJson,
  verifyTeamBearerToken,
} from '../../../server/serverAuthAndStorage.js';

const PERPLEXITY_AGENT_PRESETS = new Set([
  'fast-search',
  'pro-search',
  'deep-research',
  'advanced-deep-research',
  'low',
  'medium',
  'high',
]);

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

  if (req.method !== 'POST') {
    sendJson(res, 405, { ok: false, error: 'Method Not Allowed. Use POST.' });
    return;
  }

  const auth = await verifyTeamBearerToken(req.headers?.authorization);
  if (!auth.ok) {
    sendJson(res, auth.status, { ok: false, error: auth.error });
    return;
  }

  let body: Record<string, unknown>;
  try {
    body = await readJsonBody(req);
  } catch {
    sendJson(res, 400, { ok: false, error: 'Dữ liệu JSON không hợp lệ.' });
    return;
  }

  const rawKey = typeof body.apiKey === 'string' ? body.apiKey.trim() : '';
  const apiKey = await resolvePerplexityKey(req, rawKey);
  if (!apiKey) {
    sendJson(res, 400, {
      ok: false,
      error:
        'Chưa cấu hình PERPLEXITY_API_KEY trên Server Vault. Hãy nhập Perplexity API Key trong Cài đặt AI.',
    });
    return;
  }

  const input =
    typeof body.input === 'string'
      ? body.input.trim()
      : typeof body.userPrompt === 'string'
      ? body.userPrompt.trim()
      : '';
  if (!input) {
    sendJson(res, 400, {
      ok: false,
      error: 'Trường input không được để trống.',
    });
    return;
  }

  const trimmedTarget = (
    (typeof body.preset === 'string' && body.preset.trim()
      ? body.preset.trim()
      : typeof body.model === 'string' && body.model.trim()
      ? body.model.trim()
      : 'pro-search') || 'pro-search'
  ).replace(/^preset:/i, '');
  const isPreset = PERPLEXITY_AGENT_PRESETS.has(trimmedTarget.toLowerCase());

  const reqPayload: Record<string, unknown> = { input };
  const instructions =
    typeof body.instructions === 'string'
      ? body.instructions.trim()
      : typeof body.systemPrompt === 'string'
      ? body.systemPrompt.trim()
      : '';
  if (instructions) {
    reqPayload.instructions = instructions;
  }
  if (typeof body.temperature === 'number') {
    reqPayload.temperature = body.temperature;
  }
  if (
    typeof body.previous_response_id === 'string' &&
    body.previous_response_id.trim()
  ) {
    reqPayload.previous_response_id = body.previous_response_id.trim();
  }
  if (body.response_format && typeof body.response_format === 'object') {
    reqPayload.response_format = body.response_format;
  }

  if (isPreset) {
    reqPayload.preset = trimmedTarget.toLowerCase();
    if (Array.isArray(body.tools) && body.tools.length > 0) {
      reqPayload.tools = body.tools;
    }
  } else {
    reqPayload.model = trimmedTarget;
    if (Array.isArray(body.tools) && body.tools.length > 0) {
      reqPayload.tools = body.tools;
    } else if (body.enableWebSearch !== false) {
      reqPayload.tools = [{ type: 'web_search' }];
    }
  }

  try {
    let response: {
      id?: string;
      model?: string;
      output_text?: string;
      output?: unknown[];
      usage?: unknown;
    };
    try {
      const mod = await import('@perplexity-ai/perplexity_ai');
      const PerplexityCtor = mod.default;
      const client = new PerplexityCtor({ apiKey, maxRetries: 2 });
      response = (await client.responses.create({
        ...reqPayload,
        stream: false,
      } as Parameters<typeof client.responses.create>[0])) as typeof response;
    } catch (sdkErr) {
      if (
        typeof (sdkErr as { status?: number })?.status === 'number' &&
        (sdkErr as { status: number }).status >= 400
      ) {
        throw sdkErr;
      }
      const httpResp = await fetch('https://api.perplexity.ai/v1/agent', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({ ...reqPayload, stream: false }),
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

    sendJson(res, 200, {
      ok: true,
      id: response.id,
      model: response.model || trimmedTarget,
      output_text: outputText,
      output: outputItems,
      search_results: searchResults,
      annotations,
      usage: response.usage,
    });
  } catch (err) {
    const status =
      typeof (err as { status?: number })?.status === 'number'
        ? (err as { status: number }).status
        : 502;
    sendJson(res, status, {
      ok: false,
      error:
        err instanceof Error
          ? `Perplexity Agent API lỗi: ${err.message}`
          : 'Không thể gọi Perplexity Agent API.',
    });
  }
}
