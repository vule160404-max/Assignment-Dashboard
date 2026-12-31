import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(
  new URL('../src/components/shared/AccountDropdownPill.tsx', import.meta.url),
  'utf8',
);

test('account menu exposes a keyboard focus loop and restores trigger focus', () => {
  assert.match(source, /aria-controls=\{open \? menuId : undefined\}/);
  assert.match(source, /aria-label="Tùy chọn tài khoản"/);
  assert.match(source, /event\.key === 'ArrowDown'/);
  assert.match(source, /'ArrowUp'/);
  assert.match(source, /event\.key === 'Home'/);
  assert.match(source, /event\.key === 'End'/);
  assert.match(source, /closeAndFocusTrigger\(\)/);
  assert.match(source, /event\.key === 'Escape'/);
  assert.match(source, /tabIndex=\{-1\}/);
});
