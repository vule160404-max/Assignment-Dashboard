import type { IncomingMessage, ServerResponse } from 'http';
import { GetObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import {
  getSharedR2Client,
  readJsonBody,
  sendJson,
  streamToBuffer,
  verifyTeamBearerToken,
} from '../../server/serverAuthAndStorage.js';

const DISPATCH_MISSIONS_R2_KEY = 'dispatch-room/missions-v1.json';
const DISPATCH_MISSIONS_MAX_BYTES = 5 * 1024 * 1024;

export const maxDuration = 60;

export default async function handler(
  req: IncomingMessage,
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

  if (req.method === 'GET') {
    const r2 = getSharedR2Client();
    if (!r2) {
      sendJson(res, 200, { missions: [] });
      return;
    }
    try {
      const resp = await r2.client.send(
        new GetObjectCommand({
          Bucket: r2.config.bucket,
          Key: DISPATCH_MISSIONS_R2_KEY,
        })
      );
      const buf = await streamToBuffer(resp.Body);
      const parsed = JSON.parse(buf.toString('utf8')) as unknown;
      sendJson(res, 200, { missions: Array.isArray(parsed) ? parsed : [] });
    } catch (err) {
      const errName = (err as { name?: string } | undefined)?.name || '';
      const statusCode = (
        err as { $metadata?: { httpStatusCode?: number } } | undefined
      )?.$metadata?.httpStatusCode;
      if (errName === 'NoSuchKey' || statusCode === 404) {
        sendJson(res, 200, { missions: [] });
        return;
      }
      sendJson(res, 200, { missions: [] });
    }
    return;
  }

  if (req.method === 'PUT') {
    if (!auth.isAdmin) {
      sendJson(res, 403, {
        ok: false,
        error: 'Chỉ quản trị viên mới có quyền đồng bộ danh sách nhiệm vụ lên đám mây.',
      });
      return;
    }

    let body: { missions?: unknown } | null = null;
    try {
      body = (await readJsonBody(req)) as { missions?: unknown } | null;
    } catch {
      sendJson(res, 400, { ok: false, error: 'Payload JSON không hợp lệ.' });
      return;
    }

    if (!Array.isArray(body?.missions)) {
      sendJson(res, 400, { ok: false, error: 'Danh sách nhiệm vụ không hợp lệ.' });
      return;
    }

    const trimmed = body.missions.slice(0, 20);
    const payload = JSON.stringify(trimmed);
    if (Buffer.byteLength(payload, 'utf8') > DISPATCH_MISSIONS_MAX_BYTES) {
      sendJson(res, 413, {
        ok: false,
        error: 'Dữ liệu Phòng Điều Phối vượt giới hạn 5 MB.',
      });
      return;
    }

    const r2 = getSharedR2Client();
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
        sendJson(res, 500, {
          ok: false,
          error:
            err instanceof Error
              ? `Lỗi lưu nhiệm vụ lên R2: ${err.message}`
              : 'Không thể lưu nhiệm vụ lên R2.',
        });
        return;
      }
    }

    sendJson(res, 200, { ok: true, count: trimmed.length });
    return;
  }

  sendJson(res, 405, { ok: false, error: 'Method Not Allowed. Use GET or PUT.' });
}
