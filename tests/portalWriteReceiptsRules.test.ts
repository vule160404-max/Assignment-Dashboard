import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const rules = readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8');
const blueprint = JSON.parse(readFileSync(new URL('../firebase-blueprint.json', import.meta.url), 'utf8'));

// Source regression guards until an emulator can execute allow/deny cases.
// Read the actual rule bodies rather than duplicating their logic in JavaScript.
function block(marker: string): string {
  const markerIndex = rules.indexOf(marker);
  assert.notEqual(markerIndex, -1, `Missing rules block: ${marker}`);
  const start = rules.indexOf('{', markerIndex + marker.length);
  let depth = 1;
  for (let end = start + 1; end < rules.length; end += 1) {
    if (rules[end] === '{') depth += 1;
    if (rules[end] === '}' && --depth === 0) return rules.slice(start + 1, end);
  }
  assert.fail(`Unclosed rules block: ${marker}`);
}

test('public portal creates require an authenticated actor and a fresh matching receipt', () => {
  for (const [collection, id, receipt] of [
    ['messages', 'msgId', 'messageWrites'],
    ['revisions', 'reqId', 'revisionWrites'],
  ]) {
    const child = block(`match /${collection}/{${id}}`);
    const create = child.match(/allow create: if ([\s\S]*?);/)?.[1];
    assert.ok(create, `Missing ${collection} create rule`);
    assert.match(create, /isSignedIn\(\)/);
    assert.ok(create.includes(`hasNewPortalWriteReceipt(orderCode, '${receipt}', ${id})`));
  }
  const freshReceipt = block('function hasNewPortalWriteReceipt(orderCode, writeKind, recordId)');
  assert.match(freshReceipt, /portalWriteReceipts\/\$\(orderCode\)\/\$\(writeKind\)\/\$\(recordId\)/);
  assert.match(freshReceipt, /!exists\(receiptPath\)/);
  assert.match(freshReceipt, /isValidPortalWriteReceipt\(getAfter\(receiptPath\)\.data\)/);
});

test('receipts bind precisely the Firebase UID and server commit time', () => {
  const validation = block('function isValidPortalWriteReceipt(data)');
  assert.match(validation, /data\.keys\(\)\.hasOnly\(\['actorUid', 'createdAt'\]\)/);
  assert.match(validation, /data\.actorUid == request\.auth\.uid/);
  assert.match(validation, /data\.createdAt == request\.time/);
});

test('private receipts are immutable, owner-get-only, and require a newly created paired child', () => {
  const receipt = block('match /portalWriteReceipts/{orderCode}');
  assert.match(receipt, /allow get: if isSignedIn\(\)[\s\S]*resource\.data\.actorUid == request\.auth\.uid;/);
  assert.match(receipt, /allow list, update, delete: if false;/);
  const create = receipt.match(/allow create: if ([\s\S]*?);/)?.[1];
  assert.ok(create);
  assert.match(create, /isSignedIn\(\)/);
  assert.match(create, /isValidPortalWriteReceipt\(incoming\(\)\)/);
  for (const [receiptCollection, childCollection] of [['messageWrites', 'messages'], ['revisionWrites', 'revisions']]) {
    assert.ok(create.includes(`writeKind == '${receiptCollection}'`));
    assert.ok(create.includes(`isNewPortalChild(/databases/$(database)/documents/trackingPortals/$(orderCode)/${childCollection}/$(recordId))`));
  }
  const child = block('function isNewPortalChild(childPath)');
  assert.match(child, /!exists\(childPath\) && existsAfter\(childPath\)/);
});

test('receipt blueprint is private and public child schemas retain no actor UID', () => {
  const receipt = blueprint.entities.PortalWriteReceipt;
  assert.deepEqual(Object.keys(receipt.properties).sort(), ['actorUid', 'createdAt']);
  assert.deepEqual([...receipt.required].sort(), ['actorUid', 'createdAt']);
  assert.equal(receipt.additionalProperties, false);
  for (const kind of ['messageWrites', 'revisionWrites']) {
    assert.equal(blueprint.firestore[`/portalWriteReceipts/{orderCode}/${kind}/{recordId}`].schema.$ref, '#/entities/PortalWriteReceipt');
  }
  for (const entity of ['OrderMessage', 'RevisionRequest']) {
    assert.ok(!('actorUid' in blueprint.entities[entity].properties));
    assert.ok(!('senderUid' in blueprint.entities[entity].properties));
  }
});

test('public schema, order-scoped reads, and existing message role checks remain intact', () => {
  for (const [collection, id, validator] of [
    ['messages', 'msgId', 'isValidOrderMessage'],
    ['revisions', 'reqId', 'isValidRevisionRequest'],
  ]) {
    const child = block(`match /${collection}/{${id}}`);
    const get = child.match(/allow get: if ([\s\S]*?);/)?.[1];
    assert.ok(get, 'Expected an explicit document read rule');
    assert.ok(get.includes('isValidOrderCode(orderCode)'));
    assert.ok(get.includes('resource.data.orderCode == orderCode'));
    assert.ok(!get.includes('isSignedIn()'), 'Public exact reads must retain their existing access');
    assert.ok(child.includes('allow list: if isAdmin() || (isValidOrderCode(orderCode) && resource.data.orderCode == orderCode);'));
    const schema = block(`function ${validator}(data, orderCode)`);
    assert.doesNotMatch(schema, /actorUid|senderUid/);
    assert.match(schema, /data\.keys\(\)\.hasOnly\(/);
  }
  const messages = block('match /messages/{msgId}');
  assert.ok(messages.includes("((isAdmin() || isAssignedToPortal(orderCode)) && incoming().senderRole == 'admin')"));
  assert.ok(messages.includes("|| (!isTeamMember() && incoming().senderRole == 'client')"));
  const revisions = block('match /revisions/{reqId}');
  assert.ok(revisions.includes("incoming().status == 'open'"));
  assert.ok(revisions.includes("(!('adminReply' in incoming()) || incoming().adminReply == '')"));
});
