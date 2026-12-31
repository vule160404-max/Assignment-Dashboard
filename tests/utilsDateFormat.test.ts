import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluateDeadline, formatDateShort, formatDateText, formatDateTime } from '../src/lib/utils';

test('date formatters give an explicit fallback for malformed legacy dates', () => {
  assert.equal(formatDateTime(Number.NaN), 'Chưa có ngày hợp lệ');
  assert.equal(formatDateTime(Infinity), 'Chưa có ngày hợp lệ');
  assert.equal(formatDateShort(Number.NaN), 'Chưa có ngày');
  assert.ok(formatDateTime(Date.parse('2027-01-01T00:00:00Z')).includes('01/01/2027'));
});


test('an active order with no usable deadline is neither safe nor overdue', () => {
  const now = Date.parse('2026-12-22T08:00:00.000Z');
  for (const deadline of [NaN, Infinity, 0, 8.64e15 + 1]) {
    const badge = evaluateDeadline(deadline, now, 'active');
    assert.equal(badge.level, 'missing');
    assert.equal(badge.label, 'Chưa có hạn giao');
    assert.doesNotMatch(badge.countdownText, /NaN|Infinity/);
  }
  assert.equal(evaluateDeadline(now + 60_000, now, 'active').level, 'urgent');
  assert.equal(evaluateDeadline(now - 60_000, now, 'active').level, 'overdue');
  assert.equal(evaluateDeadline(NaN, now, 'completed').level, 'completed');
});

test('office deadline labels never expose Invalid Date for legacy orders', async () => {
  const { formatOfficeDeadline } = await import('../src/lib/utils');
  assert.equal(formatOfficeDeadline(Number.NaN), 'Chưa có hạn giao');
  assert.equal(formatOfficeDeadline(0), 'Chưa có hạn giao');
  assert.match(formatOfficeDeadline(Date.parse('2026-12-22T08:00:00.000Z')), /22\/12\/2026/);
});


test('formatDateText protects client-facing legacy timestamps', () => {
  assert.equal(formatDateText(null), 'Chưa có ngày');
  assert.equal(formatDateText('not-a-date'), 'Chưa có ngày');
  assert.match(formatDateText('2026-12-22T08:00:00.000Z'), /22\/12\/2026/);
});
