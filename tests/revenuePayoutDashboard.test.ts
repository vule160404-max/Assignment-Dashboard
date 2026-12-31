import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { RevenueDashboardView } from '../src/components/admin/RevenueDashboardView';
import type { OrderRecord } from '../src/types/domain';

test('settlement lists payable orders, not assigned orders with zero payout', () => {
  const base = {
    orderStatus: 'active',
    totalAmount: 1_000_000,
    paidAmount: 1_000_000,
    staffPayoutStatus: 'unpaid',
    assignedStaffName: 'CTV kiểm thử',
    topic: 'Kiểm thử quyết toán',
    createdAt: '2026-12-22T08:00:00.000Z',
  };
  const orders = [
    { ...base, id: 'zero', orderCode: 'DEMO-ZERO', staffPayoutAmount: 0 },
    { ...base, id: 'payable', orderCode: 'DEMO-PAYABLE', staffPayoutAmount: 300_000 },
  ] as OrderRecord[];

  const html = renderToStaticMarkup(createElement(RevenueDashboardView, { orders, onToast: () => {} }));
  assert.doesNotMatch(html, /DEMO-ZERO/, 'an order with zero payout has no settlement action');
  assert.match(html, /DEMO-PAYABLE/, 'orders with payable staff work stay in the settlement table');
  assert.equal(html.match(/Xác nhận trả/g)?.length, 1);
});

test('an undated legacy order still contributes to all-time revenue and does not crash the dashboard', () => {
  const orders = [{
    id: 'undated',
    orderCode: 'DEMO-UNDATED',
    orderStatus: 'active',
    createdAt: 'invalid',
    totalAmount: 1_250_000,
    paidAmount: 300_000,
    staffPayoutAmount: 0,
  }] as OrderRecord[];

  const html = renderToStaticMarkup(createElement(RevenueDashboardView, { orders, onToast: () => {} }));
  assert.match(html, /1<!-- --> đơn hợp lệ|1 đơn hợp lệ/);
  assert.match(html, /1\.250\.000/);
  assert.match(html, /Biểu đồ 6 tháng gần nhất/);
  assert.match(html, /đơn không có ngày hợp lệ/);
});
