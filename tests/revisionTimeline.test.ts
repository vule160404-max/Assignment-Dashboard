import assert from 'node:assert/strict';
import test from 'node:test';
import { deleteApp, initializeApp } from 'firebase/app';
import { collection, getFirestore, query, queryEqual, where } from 'firebase/firestore';
import { buildOrderRevisionsQuery } from '../src/services/ordersService';
import { sortRevisionsNewestFirst } from '../src/lib/revisionTimeline';

test('scoped revision query retains requests with missing dates', async () => {
  const app = initializeApp({ projectId: 'demo-assignmart-revision-feed' }, 'revision-feed-test');
  try {
    const db = getFirestore(app);
    const code = 'DEMO-ORDER';
    assert.ok(queryEqual(
      buildOrderRevisionsQuery(db, code),
      query(collection(db, 'trackingPortals', code, 'revisions'), where('orderCode', '==', code)),
    ), 'scoping by order code must not imply filtering by createdAt');
  } finally {
    await deleteApp(app);
  }
});

test('revision timeline retains malformed timestamps after genuine dates', () => {
  const records = [
    { id: 'earlier', createdAt: '2026-01-01T08:00:00+07:00' },
    { id: 'missing' },
    { id: 'bad', createdAt: 'not-a-date' },
    { id: 'later', createdAt: '2026-01-01T02:00:00Z' },
    { id: 'wrong-type', createdAt: 12345 },
  ];
  assert.deepEqual(sortRevisionsNewestFirst(records).map(r => r.id),
    ['later', 'earlier', 'missing', 'bad', 'wrong-type']);
  assert.equal(records[0].id, 'earlier');
});

test('the order workspace renders the request and a missing date label for a legacy revision', async () => {
  const { createElement } = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { OrderRevisionsTab } = await import('../src/components/admin/order/OrderRevisionsTab');
  const html = renderToStaticMarkup(createElement(OrderRevisionsTab, {
    orderCode: 'DEMO-ORDER',
    editorDisplayName: 'Kiểm thử',
    revisions: [{
      id: 'legacy', orderCode: 'DEMO-ORDER', message: 'Sửa phần kết luận',
      status: 'open', createdAt: '', updatedAt: '',
    }],
    revReplies: {},
    onChangeReply: () => {},
    onUpdateRevision: () => {},
  }));
  assert.match(html, /Sửa phần kết luận/);
  assert.match(html, /Chưa rõ thời điểm gửi/);
  assert.doesNotMatch(html, /Invalid Date/);
});
