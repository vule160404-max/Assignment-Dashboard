import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

test('portal child reads require path and payload order codes to agree', async () => {
  const source = await readFile(new URL('../firestore.rules', import.meta.url), 'utf8');
  const messageBlock = source.match(/match \/messages\/{msgId} \{([\s\S]*?)\n      \}/)?.[1] ?? '';
  const revisionBlock = source.match(/match \/revisions\/{reqId} \{([\s\S]*?)\n      \}/)?.[1] ?? '';
  for (const block of [messageBlock, revisionBlock]) {
    const getCondition = block.match(/allow get:\s*if\s+([^;]+);/)?.[1] ?? '';
    assert.match(getCondition, /&&\s+resource\.data\.orderCode\s*==\s*orderCode\s*$/);
  }
});
