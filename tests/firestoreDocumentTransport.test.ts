import assert from 'node:assert/strict';
import test from 'node:test';
import { createFirestoreDocumentReader } from '../server/firestoreDocumentTransport.js';

const document = {
  projectId: 'project', databaseId: 'named-db',
  documentPath: ['trackingPortals', 'ORDER'],
};
const safeError = { message: 'Firestore server document read failed.' };

test('ADC sends bearer on one GET to fixed Google host, encoding every path segment', async () => {
  let tokenCalls = 0;
  let fetchCalls = 0;
  const reader = createFirestoreDocumentReader({
    authMode: 'adc',
    getAccessToken: async () => { tokenCalls++; return 'local-test-token'; },
    fetch: async (url, init) => {
      fetchCalls++;
      assert.equal(String(url), 'https://firestore.googleapis.com/v1/projects/p%2F%3F/databases/named%20db/documents/trackingPortals/ORDER%2F%23/messages/id%3F');
      assert.equal(init?.method, 'GET');
      assert.equal(init?.redirect, 'error');
      assert.equal(new Headers(init?.headers).get('Authorization'), 'Bearer local-test-token');
      assert.ok(init?.signal instanceof AbortSignal);
      return Response.json({ fields: {} });
    },
  });
  assert.equal((await reader({
    projectId: 'p/?', databaseId: 'named db',
    documentPath: ['trackingPortals', 'ORDER/#', 'messages', 'id?'],
  })).status, 200);
  assert.equal(tokenCalls, 1);
  assert.equal(fetchCalls, 1);
});

test('unset/legacy mode retains anonymous reads without consulting ADC', async () => {
  for (const authMode of ['', 'legacy']) {
    const reader = createFirestoreDocumentReader({
      authMode,
      getAccessToken: async () => { assert.fail('Legacy mode must not load ADC'); },
      fetch: async (_url, init) => {
        assert.equal(new Headers(init?.headers).get('Authorization'), null);
        return new Response(null, { status: 404 });
      },
    });
    assert.equal((await reader(document)).status, 404);
  }
});

test('missing, empty, whitespace or rejected ADC tokens never issue a document request', async () => {
  for (const getAccessToken of [
    async () => null,
    async () => undefined,
    async () => '',
    async () => '  ',
    async () => { throw new Error('Authorization: Bearer secret-credential'); },
  ]) {
    let requests = 0;
    const reader = createFirestoreDocumentReader({
      authMode: 'adc', getAccessToken,
      fetch: async () => { requests++; return Response.json({}); },
    });
    await assert.rejects(reader(document), safeError);
    assert.equal(requests, 0);
  }
});

test('401/403/404/500 responses are returned once without anonymous retries', async () => {
  for (const status of [401, 403, 404, 500]) {
    let requests = 0;
    const reader = createFirestoreDocumentReader({
      authMode: 'adc', getAccessToken: async () => 'local-test-token',
      fetch: async (_url, init) => {
        requests++;
        assert.equal(new Headers(init?.headers).get('Authorization'), 'Bearer local-test-token');
        return new Response(null, { status });
      },
    });
    assert.equal((await reader(document)).status, status);
    assert.equal(requests, 1);
  }
});

test('network/auth error details and causes are redacted', async () => {
  let requests = 0;
  const reader = createFirestoreDocumentReader({
    authMode: 'adc', getAccessToken: async () => 'local-test-token',
    fetch: async () => { requests++; throw new Error('Bearer secret-credential'); },
  });
  await assert.rejects(reader(document), (error: Error) => {
    assert.equal(error.message, safeError.message);
    assert.equal(error.cause, undefined);
    assert.equal(String(error.stack).includes('secret-credential'), false);
    return true;
  });
  assert.equal(requests, 1);
});

test('invalid modes and invalid document paths fail without network calls', async () => {
  for (const options of [
    { authMode: 'typo', document },
    { authMode: 'legacy', document: { ...document, documentPath: ['trackingPortals', '..'] } },
    { authMode: 'legacy', document: { ...document, documentPath: ['trackingPortals'] } },
    { authMode: 'legacy', document: { ...document, databaseId: '' } },
  ]) {
    const reader = createFirestoreDocumentReader({
      authMode: options.authMode,
      fetch: async () => { assert.fail('Must reject before requesting'); },
    });
    await assert.rejects(reader(options.document), safeError);
  }
});

test('ADC token acquisition shares the read timeout and never sends a late request', async () => {
  let requests = 0;
  const reader = createFirestoreDocumentReader({
    authMode: 'adc', timeoutMs: 5,
    getAccessToken: () => new Promise(resolve => setTimeout(() => resolve('late-token'), 30)),
    fetch: async () => { requests++; return Response.json({}); },
  });
  await assert.rejects(reader(document), safeError);
  await new Promise(resolve => setTimeout(resolve, 40));
  assert.equal(requests, 0);
});
