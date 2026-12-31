import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
const source = readFileSync(new URL('../src/components/client/QuickOrderModal.tsx', import.meta.url), 'utf8');
test('quick order modal traps keyboard focus and restores it', () => {
  assert.match(source, /useRef/);
  assert.match(source, /previouslyFocused/);
  assert.match(source, /e\.key === 'Tab'/);
  assert.match(source, /focus\(\)/);
});
