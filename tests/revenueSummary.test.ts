import assert from 'node:assert/strict';
import test from 'node:test';
import { summarizeRevenue } from '../src/lib/revenueSummary';
import { vietnamMonthKey, vietnamMonthStart, vietnamRecentMonths } from '../src/lib/revenuePeriods';

const order = {
  totalAmount: 1_000_000,
  paidAmount: 800_000,
  staffPayoutAmount: 300_000,
  orderStatus: 'completed' as const,
};

test('realized net profit only subtracts staff payouts that have been paid', () => {
  const summary = summarizeRevenue([
    { ...order, staffPayoutStatus: 'paid' },
    { ...order, staffPayoutStatus: 'unpaid' },
    { ...order },
  ]);

  assert.equal(summary.totalCollected, 2_400_000);
  assert.equal(summary.staffPaid, 300_000);
  assert.equal(summary.staffUnpaid, 600_000);
  assert.equal(summary.totalStaffPayout, 900_000);
  assert.equal(summary.unpaidPayoutOrders, 2);
  assert.equal(summary.netProfit, 2_100_000);
  assert.equal(summary.marginPercent, 88);
  assert.deepEqual(summary.cashShares, { paid: 13, retained: 87 });
});

test('recording a payout changes realized profit without changing accrued payout totals', () => {
  const unpaid = summarizeRevenue([{ ...order, staffPayoutStatus: 'unpaid' }]);
  const paid = summarizeRevenue([{ ...order, staffPayoutStatus: 'paid' }]);

  assert.equal(unpaid.netProfit, 800_000);
  assert.equal(paid.netProfit, 500_000);
  assert.equal(unpaid.totalStaffPayout, paid.totalStaffPayout);
  assert.equal(paid.staffUnpaid, 0);
  assert.equal(paid.unpaidPayoutOrders, 0);
});

test('zero collections and negative input amounts preserve safe summary values', () => {
  const summary = summarizeRevenue([
    { ...order, paidAmount: 0, staffPayoutStatus: 'paid' },
    { ...order, totalAmount: -1, paidAmount: -1, staffPayoutAmount: -1 },
  ]);

  assert.equal(summary.netProfit, -300_000);
  assert.equal(summary.marginPercent, 0);
  assert.equal(summary.collectionPercent, 0);
  assert.equal(summary.totalRemaining, 1_000_000);
  assert.equal(summary.totalStaffPayout, 300_000);
  assert.equal(summary.cashShares, null);
});

test('cash composition does not show a percentage when there is no income or a deficit', () => {
  assert.equal(summarizeRevenue([]).cashShares, null);
  assert.equal(summarizeRevenue([
    { ...order, paidAmount: 200_000, staffPayoutStatus: 'paid' },
  ]).cashShares, null);
  assert.deepEqual(summarizeRevenue([
    { ...order, staffPayoutStatus: 'unpaid' },
  ]).cashShares, { paid: 0, retained: 100 });
});

test('overpayment on one order does not settle the balance of another order', () => {
  const summary = summarizeRevenue([
    { ...order, paidAmount: 1_500_000 },
    { ...order, paidAmount: 500_000 },
  ]);
  assert.equal(summary.totalCollected, 2_000_000);
  assert.equal(summary.totalRemaining, 500_000);
  assert.equal(summary.collectionPercent, 75);
});

test('the collection rate reaches 100 percent only when all priced orders are settled', () => {
  assert.equal(summarizeRevenue([{ ...order, paidAmount: 999_999 }]).collectionPercent, 99);
  assert.equal(summarizeRevenue([{ ...order, paidAmount: 1_000_000 }]).collectionPercent, 100);
});
test('revenue month boundaries stay in Vietnam time regardless of browser timezone', () => {
  const now = Date.parse('2026-12-31T17:30:00.000Z'); // 00:30 on 1 Jan in Vietnam
  assert.equal(vietnamMonthStart(now), Date.parse('2026-12-31T17:00:00.000Z'));
  assert.equal(vietnamMonthKey(Date.parse('2026-12-31T17:01:00.000Z')), '2027-01');
  assert.equal(vietnamMonthKey(Date.parse('2026-12-31T16:59:00.000Z')), '2026-12');
  assert.deepEqual(vietnamRecentMonths(now, 2), [
    { key: '2026-12', label: 'T12' },
    { key: '2027-01', label: 'T1' },
  ]);
});
