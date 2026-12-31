import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
const admin = readFileSync(new URL('../src/components/admin/AdminPortalView.tsx', import.meta.url), 'utf8');

test('admin mode owns the browser title', () => {
  assert.ok(
    /useEffect\(\(\) => \{\s*if \(mode === 'admin'\) document\.title = '[^']+AssignMart';\s*\}, \[mode\]\)/.test(app),
    'Switching to admin must set an admin document title',
  );
});

test('admin order search has an accessible name', () => {
  const input = [...admin.matchAll(/<input\b[\s\S]*?\/>/g)]
    .find(([tag]) => tag.includes('placeholder="Tìm mã đơn,'));
  assert.ok(input);
  assert.match(input[0], /aria-label=/);
});
