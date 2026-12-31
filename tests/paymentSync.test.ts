import assert from 'node:assert/strict';
import test from 'node:test';
import { auth } from '../src/lib/firebase';
import { syncOrderPaymentMetaToServer } from '../src/services/apiClient';

const params = {
  orderCode: 'ORDER-HTTP-FAILURE',
  isFullyPaid: false,
  protectedLinks: {},
};

async function withSignedInUser(run: () => Promise<void>) {
  const previousUser = auth.currentUser;
  Object.defineProperty(auth, 'currentUser', {
    value: { getIdToken: async () => 'firebase-token' }, configurable: true, writable: true,
  });
  try {
    await run();
  } finally {
    Object.defineProperty(auth, 'currentUser', { value: previousUser });
  }
}

test('payment metadata sync reports an HTTP failure to the caller', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => Response.json(
    { error: 'upstream unavailable' },
    { status: 503 }
  ));
  await withSignedInUser(async () => {
    assert.deepEqual(await syncOrderPaymentMetaToServer(params), {
      ok: false, status: 503, error: 'upstream unavailable',
    });
  });
});

test('payment metadata sync sends authenticated JSON and confirms server success', async (t) => {
  const fetchMock = t.mock.method(globalThis, 'fetch', async (url: RequestInfo | URL, init?: RequestInit) => {
    assert.equal(url, '/api/payments/sync-order-meta');
    assert.equal(init?.method, 'POST');
    assert.equal(new Headers(init?.headers).get('Authorization'), 'Bearer firebase-token');
    assert.equal(new Headers(init?.headers).get('Content-Type'), 'application/json');
    assert.deepEqual(JSON.parse(String(init?.body)), params);
    return Response.json({ ok: true });
  });
  await withSignedInUser(async () => {
    assert.deepEqual(await syncOrderPaymentMetaToServer(params), { ok: true });
  });
  assert.equal(fetchMock.mock.callCount(), 1);
});

for (const scenario of [
  { name: 'non-JSON HTTP failure', response: () => new Response('<html>Unavailable</html>', { status: 502 }), status: 502 },
  { name: 'HTML success response', response: () => new Response('<html>SPA fallback</html>'), status: 200 },
  { name: 'null JSON response', response: () => Response.json(null), status: 200 },
  { name: 'unconfirmed JSON response', response: () => Response.json({}), status: 200 },
  { name: 'application failure', response: () => Response.json({ ok: false }), status: 200 },
]) {
  test(`payment metadata sync reports ${scenario.name} without rejecting the committed save`, async (t) => {
    t.mock.method(globalThis, 'fetch', async () => scenario.response());
    await withSignedInUser(async () => {
      const result = await syncOrderPaymentMetaToServer(params);
      assert.equal(result.ok, false);
      if (result.ok === false) {
        assert.equal(result.status, scenario.status);
        assert.match(result.error, new RegExp(`HTTP ${scenario.status}`));
      }
    });
  });
}

test('payment metadata sync reports a network failure without rejecting the committed save', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => { throw new Error('Network unavailable'); });
  await withSignedInUser(async () => {
    assert.deepEqual(await syncOrderPaymentMetaToServer(params), {
      ok: false, error: 'Network unavailable',
    });
  });
});

test('payment metadata sync reports expired auth without a request', async (t) => {
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => { throw new Error('Unexpected request'); });
  const previousUser = auth.currentUser;
  Object.defineProperty(auth, 'currentUser', { value: null });
  try {
    const result = await syncOrderPaymentMetaToServer(params);
    assert.equal(result.ok, false);
    if (result.ok === false) assert.match(result.error, /đăng nhập/);
    assert.equal(fetchMock.mock.callCount(), 0);
  } finally {
    Object.defineProperty(auth, 'currentUser', { value: previousUser });
  }
});

test('payment metadata sync rejects a blank order code before a request', async (t) => {
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => { throw new Error('Unexpected request'); });
  const result = await syncOrderPaymentMetaToServer({ ...params, orderCode: '  ' });
  assert.equal(result.ok, false);
  assert.equal(fetchMock.mock.callCount(), 0);
});
