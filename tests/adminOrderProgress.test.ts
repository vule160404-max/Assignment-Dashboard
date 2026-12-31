import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

test('the dashboard uses a progress cell that can explain an unrecorded delivery', () => {
  const dashboard = readFileSync(new URL('../src/components/admin/AdminPortalView.tsx', import.meta.url), 'utf8');
  assert.ok(dashboard.includes('<AdminOrderProgress order={ord} />'), 'The dashboard still shows a bare percentage next to the stage.');
});

test('100% draft progress keeps its recorded value and identifies the missing delivery', async () => {
  const { AdminOrderProgress } = await import('../src/components/admin/order/AdminOrderProgress');
  const { createElement } = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const render = (stage: 'drafting' | 'delivered_revision', progressPercent: number) =>
    renderToStaticMarkup(createElement(AdminOrderProgress, { order: { stage, progressPercent, orderStatus: 'active' } }));

  const fullDraft = render('drafting', 100);
  assert.match(fullDraft, /Viết nháp/);
  assert.match(fullDraft, /100%/);
  assert.match(fullDraft, /Chưa ghi nhận bàn giao/);
  assert.doesNotMatch(render('drafting', 55), /Chưa ghi nhận bàn giao/);
  assert.doesNotMatch(render('delivered_revision', 100), /Chưa ghi nhận bàn giao/);
});
