import assert from 'node:assert/strict';
import { test } from 'node:test';
import { verifyFirestoreClientEventRecord } from '../server/serverAuthAndStorage.js';
import { createFirestoreDocumentReader, type FirestoreDocumentReader } from '../server/firestoreDocumentTransport.js';

const event = { orderCode: 'TEST', eventType: 'message', recordId: 'record', actorUid: 'actor', idToken: 'firebase-token' } as const;
const receipt = (uid = 'actor', time = new Date().toISOString()) => ({ createTime: time, fields: { actorUid: { stringValue: uid }, createdAt: { timestampValue: time } } });
const message = () => ({ createTime: new Date().toISOString(), fields: { orderCode: { stringValue: 'TEST' }, senderRole: { stringValue: 'client' }, body: { stringValue: 'Hello' } } });

test('receipt read opts into Firebase token and never invokes ADC', async () => {
  let calls = 0;
  const read = createFirestoreDocumentReader({ authMode: 'adc', getAccessToken: async () => { assert.fail('Must use Firebase token'); }, fetch: async (_url, init) => { calls++; assert.equal(new Headers(init?.headers).get('Authorization'), 'Bearer firebase-token'); return Response.json(receipt()); } });
  await read({ projectId: 'project', databaseId: '(default)', documentPath: ['portalWriteReceipts', 'TEST', 'messageWrites', 'record'], firebaseIdToken: 'firebase-token' });
  assert.equal(calls, 1);
});

test('receipt attribution is mandatory and private lookup precedes event lookup', async () => {
  const reads: string[][] = [];
  const reader: FirestoreDocumentReader = async (request) => {
    reads.push([...request.documentPath]);
    if (reads.length === 1) { assert.equal(request.firebaseIdToken, event.idToken); return Response.json(receipt()); }
    assert.equal(request.firebaseIdToken, undefined);
    return Response.json(message());
  };
  assert.equal((await verifyFirestoreClientEventRecord(event, reader)).ok, true);
  assert.deepEqual(reads, [['portalWriteReceipts', 'TEST', 'messageWrites', 'record'], ['trackingPortals', 'TEST', 'messages', 'record']]);
});

for (const scenario of ['missing', 'denied', 'wrong actor', 'stale', 'future', 'missing time', 'invalid time']) {
  test(`receipt fails closed: ${scenario}`, async () => {
    let calls = 0;
    const reader: FirestoreDocumentReader = async () => {
      calls++;
      if (calls > 1) return Response.json(message());
      if (scenario === 'missing' || scenario === 'denied') return new Response(null, { status: scenario === 'missing' ? 404 : 403 });
      const data = scenario === 'wrong actor' ? receipt('other') : scenario === 'stale' ? receipt('actor', new Date(Date.now() - 11 * 60_000).toISOString()) : scenario === 'future' ? receipt('actor', new Date(Date.now() + 11 * 60_000).toISOString()) : scenario === 'invalid time' ? receipt('actor', 'invalid') : { fields: { actorUid: { stringValue: 'actor' } } };
      return Response.json(data);
    };
    assert.equal((await verifyFirestoreClientEventRecord(event, reader)).ok, false);
    assert.equal(calls, 1);
  });
}

test('receipt authoritative timestamp fallback is supported', async () => {
  const reader: FirestoreDocumentReader = async ({ documentPath }) => Response.json(documentPath[0] === 'portalWriteReceipts' ? { fields: receipt().fields } : message());
  assert.equal((await verifyFirestoreClientEventRecord(event, reader)).ok, true);
});

// Both HTTP entry points must reject unauthenticated callers before feature checks.
test('Express client-event requires Firebase bearer with Telegram disabled', async () => {
  const { createApiApp } = await import('../server/createApp.js');
  const app = createApiApp();
  const route = app._router.stack.find((layer: { route?: { path?: string } }) => layer.route?.path === '/api/notifications/telegram/client-event');
  assert.ok(route);
  for (const authorization of [undefined, 'Bearer invalid-token']) {
    let status = 200;
    let payload: unknown;
    const response = { status(code: number) { status = code; return this; }, json(value: unknown) { payload = value; }, setHeader() {} };
    await route.route.stack[0].handle({ headers: { authorization }, body: {} }, response);
    assert.equal(status, 401);
    assert.equal((payload as { ok: boolean }).ok, false);
  }
});

test('serverless client-event requires Firebase bearer with Telegram disabled', async () => {
  const { default: handler } = await import('../api/notifications/telegram/[action].js');
  for (const authorization of [undefined, 'Bearer invalid-token']) {
    const req = { method: 'POST', url: '/api/notifications/telegram/client-event', headers: { authorization }, body: {} };
    let body = '';
    const res = { statusCode: 200, setHeader() {}, end(value: string) { body = value; } };
    await handler(req as Parameters<typeof handler>[0], res as unknown as Parameters<typeof handler>[1]);
    assert.equal(res.statusCode, 401);
    assert.equal(JSON.parse(body).ok, false);
  }
});

test('revision reads the matching revision receipt and preserves summary checks', async () => {
  const reader: FirestoreDocumentReader = async ({ documentPath }) => {
    if (documentPath[0] === 'portalWriteReceipts') {
      assert.equal(documentPath[2], 'revisionWrites');
      return Response.json(receipt());
    }
    assert.equal(documentPath[2], 'revisions');
    return Response.json({ createTime: new Date().toISOString(), fields: { orderCode: { stringValue: 'TEST' }, message: { stringValue: 'Please revise this' } } });
  };
  assert.deepEqual(await verifyFirestoreClientEventRecord({ ...event, eventType: 'revision' }, reader), { ok: true, senderName: 'Khách hàng', summary: 'Please revise this' });
});

for (const field of ['orderCode', 'body', 'senderRole']) {
  test(`message checks remain active after attribution: ${field}`, async () => {
    const reader: FirestoreDocumentReader = async ({ documentPath }) => {
      if (documentPath[0] === 'portalWriteReceipts') return Response.json(receipt());
      const data = message();
      data.fields[field as keyof typeof data.fields] = { stringValue: field === 'orderCode' ? 'OTHER' : field === 'senderRole' ? 'admin' : '' };
      return Response.json(data);
    };
    assert.equal((await verifyFirestoreClientEventRecord(event, reader)).ok, false);
  });
}
