import assert from 'node:assert/strict';
import test from 'node:test';
import { getDeadlineAlert, isUrgentActiveOrder } from '../src/lib/deadlineAlert';

const now = Date.parse('2026-12-22T08:00:00.000Z');
const order = { orderStatus: 'active', stage: 'drafting', progressPercent: 50 } as const;

test('deadline alerts do not misreport legacy placeholder timestamps as overdue', () => {
  for (const deadlineAt of [0, -1, NaN, Infinity, -Infinity]) {
    assert.equal(getDeadlineAlert({ ...order, deadlineAt }, now), null);
  }
  assert.equal(getDeadlineAlert({ ...order, deadlineAt: now - 1 }, now)?.tier, 'overdue');
  assert.equal(getDeadlineAlert({ ...order, deadlineAt: now + 6 * 3_600_000 }, now)?.tier, 'under_6h');
  assert.equal(getDeadlineAlert({ ...order, deadlineAt: now + 24 * 3_600_000 }, now)?.tier, 'under_24h');
  assert.equal(getDeadlineAlert({ ...order, deadlineAt: now + 25 * 3_600_000 }, now), null);
  assert.equal(getDeadlineAlert({
    ...order, stage: 'delivered_revision', progressPercent: 100, deadlineAt: now - 1,
  }, now), null);
});

test('dashboard urgency follows the same delivered-revision exception as alerts', () => {
  assert.equal(isUrgentActiveOrder({
    ...order, stage: 'delivered_revision', progressPercent: 100, deadlineAt: now - 1,
  }, now), false);
  assert.equal(isUrgentActiveOrder({
    ...order, deadlineAt: now + 23 * 3_600_000,
  }, now), true);
});
