import type { IncomingMessage, ServerResponse } from 'http';
import { analyzeDocumentIntegrity } from '../../server/integrityAnalyzer.js';
import {
  checkIpRateLimit,
  getClientIp,
  readJsonBody,
  sendJson,
} from '../../server/serverAuthAndStorage.js';

export const maxDuration = 60;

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
    sendJson(res, 405, { error: 'Method Not Allowed. Use POST.' });
    return;
  }

  const rl = checkIpRateLimit('check-analyze', getClientIp(req), 15, 600_000);
  if (!rl.allowed) {
    res.setHeader('Retry-After', String(rl.retryAfterSeconds));
    sendJson(res, 429, {
      error: 'Bạn đã kiểm tra quá nhiều lượt liên tiếp. Vui lòng đợi ít phút rồi thử lại.',
    });
    return;
  }

  let body: Record<string, unknown>;
  try {
    body = await readJsonBody(req);
  } catch {
    sendJson(res, 400, { error: 'Dữ liệu JSON gửi lên không hợp lệ.' });
    return;
  }

  const text = typeof body.text === 'string' ? body.text.trim() : '';
  if (text.length < 40) {
    sendJson(res, 400, {
      error:
        'Vui lòng nhập hoặc tải lên tối thiểu 40 ký tự để hệ thống phân tích.',
    });
    return;
  }

  if (text.length > 150000) {
    sendJson(res, 413, {
      error:
        'Văn bản vượt quá giới hạn tối đa 150.000 ký tự mỗi lượt kiểm tra.',
    });
    return;
  }

  try {
    const report = await analyzeDocumentIntegrity(text, {
      title: typeof body.title === 'string' ? body.title : undefined,
      excludeReferences:
        typeof body.excludeReferences === 'boolean'
          ? body.excludeReferences
          : true,
      excludeQuotes:
        typeof body.excludeQuotes === 'boolean' ? body.excludeQuotes : true,
    });
    sendJson(res, 200, report);
  } catch (err) {
    sendJson(res, 500, {
      error:
        err instanceof Error
          ? `Không thể hoàn tất kiểm tra: ${err.message}`
          : 'Lỗi máy chủ khi kiểm tra Đạo văn & AI.',
    });
  }
}
