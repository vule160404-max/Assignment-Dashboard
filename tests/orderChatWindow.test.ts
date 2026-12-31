import assert from 'node:assert/strict';
import test from 'node:test';
import { createChatWindow } from '../src/lib/orderChatWindow';

test('the open chat expires old messages on time without another snapshot', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1000 });
  const seen: string[][] = [];
  const window = createChatWindow((messages: { id: string; expiresAtMs: number }[]) => {
    seen.push(messages.map(({ id }) => id));
  });
  window.replace([{ id: 'old', expiresAtMs: 1100 }, { id: 'new', expiresAtMs: 1300 }]);
  t.mock.timers.tick(100);
  assert.deepEqual(seen, [['old', 'new'], ['new']]);
  window.replace([{ id: 'replacement', expiresAtMs: 1500 }]);
  t.mock.timers.tick(200);
  assert.deepEqual(seen, [['old', 'new'], ['new'], ['replacement']]);
  window.stop();
  t.mock.timers.tick(500);
  assert.equal(seen.length, 3);
});
