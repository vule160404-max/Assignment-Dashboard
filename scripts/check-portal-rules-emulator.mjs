// Run through firebase emulators:exec --only firestore --project demo-assignmart-portal.
// Install @firebase/rules-unit-testing and firebase in PORTAL_QA_DEPS separately.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';

const projectId = 'demo-assignmart-portal';
const host = process.env.FIRESTORE_EMULATOR_HOST;
if (!host || !/^127\.0\.0\.1:\d+$/.test(host) || process.env.GCLOUD_PROJECT !== projectId) {
  throw new Error('Run only against the loopback emulator with demo-assignmart-portal.');
}
const require = createRequire(path.resolve(process.env.PORTAL_QA_DEPS ?? '.', 'package.json'));
const { initializeTestEnvironment, assertFails, assertSucceeds } = require('@firebase/rules-unit-testing');
const { doc, getDoc, setDoc, updateDoc, serverTimestamp, writeBatch } = require('firebase/firestore');
const env = await initializeTestEnvironment({
  projectId,
  firestore: { rules: await readFile(process.env.PORTAL_QA_RULES ?? 'firestore.rules', 'utf8') },
});
const code = 'QA-PORTAL';
const chat = { orderCode: code, senderRole: 'client', senderName: 'QA', body: 'Demo', createdAtMs: 1000, expiresAtMs: 172801000, createdAt: '2026-12-22T00:00:00Z' };
const revision = { orderCode: code, message: 'Demo revision', status: 'open', createdAt: chat.createdAt, updatedAt: chat.createdAt };
const publicDoc = (db, group, id) => doc(db, 'trackingPortals', code, group, id);
const receipt = (db, group, id) => doc(db, 'portalWriteReceipts', code, group === 'messages' ? 'messageWrites' : 'revisionWrites', id);
const actor = (uid) => env.authenticatedContext(uid, { email: uid + '@example.test', email_verified: true }).firestore();
const commit = (db, group, id, data, actorUid) => {
  const batch = writeBatch(db);
  batch.set(publicDoc(db, group, id), data);
  batch.set(receipt(db, group, id), { actorUid, createdAt: serverTimestamp() });
  return batch.commit();
};

try {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    await Promise.all([
      setDoc(doc(db, 'trackingPortals', code), { orderId: 'qa-order' }),
      setDoc(doc(db, 'orders', 'qa-order'), { assignedStaffUid: 'staff' }),
      setDoc(doc(db, 'users', 'staff'), { role: 'staff', status: 'active' }),
      setDoc(publicDoc(db, 'messages', 'legacy'), chat),
      setDoc(publicDoc(db, 'revisions', 'legacy'), revision),
    ]);
  });
  const guest = env.unauthenticatedContext().firestore();
  const client = actor('client');
  const other = actor('other');
  const staff = actor('staff');
  for (const [group, data] of [['messages', chat], ['revisions', revision]]) {
    assert.equal((await assertSucceeds(getDoc(publicDoc(guest, group, 'legacy')))).exists(), true);
    await assertFails(setDoc(publicDoc(guest, group, 'guest'), data));
    await assertFails(setDoc(publicDoc(client, group, 'unpaired'), data));
    await assertFails(setDoc(receipt(client, group, 'unpaired'), { actorUid: 'client', createdAt: serverTimestamp() }));
    await assertFails(commit(client, group, 'wrong-uid', data, 'other'));
    await assertSucceeds(commit(client, group, 'paired', data, 'client'));
    assert.equal((await getDoc(receipt(client, group, 'paired'))).data().actorUid, 'client');
    assert.deepEqual((await getDoc(publicDoc(guest, group, 'paired'))).data(), data);
    await assertFails(getDoc(receipt(guest, group, 'paired')));
    await assertFails(getDoc(receipt(other, group, 'paired')));
  }
  await assertSucceeds(commit(staff, 'messages', 'staff', { ...chat, senderRole: 'admin' }, 'staff'));
  await assertSucceeds(updateDoc(publicDoc(staff, 'revisions', 'legacy'), { status: 'resolved' }));
  console.log('Portal emulator checks passed.');
} finally {
  await env.cleanup();
}
