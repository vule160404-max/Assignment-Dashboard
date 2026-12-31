import assert from 'node:assert/strict';
import test from 'node:test';
import { deleteApp, initializeApp } from 'firebase/app';
import { collection, getFirestore, query, queryEqual, where } from 'firebase/firestore';
import { buildOrderFeedQuery, sortOrderFeed } from '../src/services/ordersService';

test('the admin feed requests all order documents without filtering out missing deadlines', async () => {
  const app = initializeApp({ projectId: 'demo-assignmart-order-feed' }, 'order-feed-test');
  try {
    const db = getFirestore(app);
    const orders = collection(db, 'orders');
    assert.ok(
      queryEqual(buildOrderFeedQuery(db, { isAdmin: true, uid: 'admin' }), orders),
      'orderBy(deadlineAt) would exclude documents without that field',
    );
    assert.ok(queryEqual(
      buildOrderFeedQuery(db, { isAdmin: false, uid: 'staff-a' }),
      query(orders, where('assignedStaffUid', '==', 'staff-a')),
    ));
  } finally {
    await deleteApp(app);
  }
});

test('the order feed sorts valid deadlines first and preserves all undated orders', () => {
  const orders = [
    { id: 'missing' },
    { id: 'later', deadlineAt: 200 },
    { id: 'legacy-zero', deadlineAt: 0 },
    { id: 'earlier', deadlineAt: 100 },
    { id: 'legacy-string', deadlineAt: 'tomorrow' },
  ];
  assert.deepEqual(sortOrderFeed(orders).map(({ id }) => id), [
    'earlier', 'later', 'missing', 'legacy-zero', 'legacy-string',
  ]);
  assert.equal(orders[0].id, 'missing');
});
