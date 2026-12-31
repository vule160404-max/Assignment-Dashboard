import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';

test('new order creation reserves the tracking code in a transaction', async () => {
  const source = await readFile(new URL('../src/services/ordersService.ts', import.meta.url), 'utf8');
  const createBlock = source.slice(source.indexOf('export async function createOrderAndPortal'), source.indexOf('export async function saveOrder'));
  assert.match(createBlock, /runTransaction\(firestore/);
  assert.match(createBlock, /transaction\.get\(portalRef\)/);
  assert.match(createBlock, /portalSnap\.exists\(\)/);
  assert.match(createBlock, /transaction\.set\(orderRef/);
  assert.match(createBlock, /transaction\.set\(portalRef/);
  assert.ok(createBlock.indexOf('transaction.get(portalRef)') < createBlock.indexOf('transaction.set(orderRef'));
  assert.match(source, /class DuplicateOrderCodeError/);
  assert.match(source, /if \(error instanceof DuplicateOrderCodeError\) throw error/);
});
