import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { CalendarView } from '../src/components/admin/CalendarView';
import type { OrderRecord } from '../src/types/domain';

test('deadline calendar keeps orders with invalid deadlines visible and actionable', () => {
  const now = new Date(2026, 11, 15, 12).getTime();
  const orders = [
    { id: 'invalid', orderCode: 'DEMO-THIEU-HAN', orderStatus: 'active', deadlineAt: NaN, subject: 'Đơn thiếu hạn' },
    { id: 'zero', orderCode: 'DEMO-HAN-0', orderStatus: 'active', deadlineAt: 0, subject: 'Đơn cũ' },
    { id: 'valid', orderCode: 'DEMO-CO-HAN', orderStatus: 'active', deadlineAt: now, subject: 'Đơn tháng này' },
    { id: 'later', orderCode: 'DEMO-THANG-SAU', orderStatus: 'active', deadlineAt: new Date(2027, 0, 15).getTime() },
    { id: 'cancelled', orderCode: 'DEMO-DA-HUY', orderStatus: 'cancelled', deadlineAt: NaN },
  ] as OrderRecord[];

  const html = renderToStaticMarkup(createElement(CalendarView, { orders, nowMs: now, onSelectOrder: () => {} }));
  assert.match(html, /2 đơn chưa có hạn giao hợp lệ/);
  assert.match(html, /<button[^>]*>[^<]*<span[^>]*>DEMO-THIEU-HAN<\/span>/);
  assert.match(html, /DEMO-HAN-0/);
  assert.match(html, /DEMO-CO-HAN/);
  assert.doesNotMatch(html, /DEMO-THANG-SAU|DEMO-DA-HUY/);
});
