import assert from 'node:assert/strict';
import { test, mock } from 'node:test';
import { verifyFirestoreClientEventRecord } from '../server/serverAuthAndStorage.js';
import { createFirestoreDocumentReader } from '../server/firestoreDocumentTransport.js';
import { fetchPortalPaymentSnapshot } from '../server/createApp.js';

const event = { orderCode: 'TEST', eventType: 'message', recordId: 'record', actorUid: 'actor', idToken: 'firebase-token' } as const;
const response = () => Response.json({
  createTime: new Date().toISOString(),
  fields: {
    actorUid: { stringValue: 'actor' },
    orderCode: { stringValue: 'TEST' },
    senderRole: { stringValue: 'client' },
    body: { stringValue: 'Client message' },
  },
});

test('notification verification uses the supplied authenticated document reader', async () => {
  const requests: RequestInit[] = [];
  const fetchMock = mock.method(globalThis, 'fetch', async (_url: URL | RequestInfo, init?: RequestInit) => {
    requests.push(init ?? {});
    return response();
  });
  try {
    const reader = createFirestoreDocumentReader({
      authMode: 'adc', getAccessToken: async () => 'local-test-token',
    });
    const result = await verifyFirestoreClientEventRecord(event, reader);
    assert.equal(result.ok, true);
    assert.equal(requests.length, 2);
    assert.equal(new Headers(requests[0].headers).get('Authorization'), 'Bearer firebase-token');
    assert.equal(new Headers(requests[1].headers).get('Authorization'), 'Bearer local-test-token');
  } finally {
    fetchMock.mock.restore();
  }
});

test('notification verification never falls back to public fetch after reader auth failure', async () => {
  const fetchMock = mock.method(globalThis, 'fetch', async () => response());
  try {
    const reader = createFirestoreDocumentReader({
      authMode: 'adc', getAccessToken: async () => { throw new Error('local auth failure'); },
    });
    const result = await verifyFirestoreClientEventRecord(event, reader);
    assert.equal(result.ok, false);
    assert.equal('status' in result && result.status, 502);
    assert.equal(fetchMock.mock.callCount(), 1);
  } finally {
    fetchMock.mock.restore();
  }
});

test('payment snapshot uses authenticated transport and preserves financial parsing', async () => {
  const requests: RequestInit[] = [];
  const reader = createFirestoreDocumentReader({
    authMode: 'adc', getAccessToken: async () => 'local-test-token',
    fetch: async (_url, init) => {
      requests.push(init!);
      return Response.json({ fields: {
        orderCode: { stringValue: 'TEST' },
        totalAmount: { integerValue: '100' },
        paidAmount: { doubleValue: 30 },
        paymentStatus: { stringValue: 'partial' },
      } });
    },
  });
  const result = await fetchPortalPaymentSnapshot('TEST', 'TEST', reader);
  assert.equal(result.found, true);
  assert.equal(result.totalAmount, 100);
  assert.equal(result.paidAmount, 30);
  assert.equal(result.remaining, 70);
  assert.equal(requests.length, 1);
  assert.equal(new Headers(requests[0].headers).get('Authorization'), 'Bearer local-test-token');
});

test('payment snapshot fails closed on ADC failure without public fetch', async () => {
  const fetchMock = mock.method(globalThis, 'fetch', async () => response());
  try {
    const reader = createFirestoreDocumentReader({
      authMode: 'adc', getAccessToken: async () => { throw new Error('local auth failure'); },
    });
    const result = await fetchPortalPaymentSnapshot('TEST', 'TEST', reader);
    assert.equal(result.found, false);
    assert.equal(result.paidAmount, 0);
    assert.equal(fetchMock.mock.callCount(), 0);
  } finally {
    fetchMock.mock.restore();
  }
});
