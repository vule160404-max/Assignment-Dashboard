import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import {
  STARTER_OBSIDIAN_VAULT_FILES,
  buildStarterObsidianVaultZipBlob,
  loadBuiltInStarterSecondBrainIndex,
} from '../../src/lib/secondBrain/starterVault.ts';

test('starter vault builds clean index across all 6 academic categories and exports valid ZIP', async () => {
  const snap = loadBuiltInStarterSecondBrainIndex();
  assert.ok(snap.noteCount >= 12, `Expected >= 12 indexed notes, got ${snap.noteCount}`);
  const categories = new Set(snap.notes.map((n) => n.category));
  for (const requiredCat of ['moc', 'playbook', 'framework', 'method', 'university', 'source_pack', 'exemplar'] as const) {
    assert.ok(categories.has(requiredCat), `Missing category: ${requiredCat}`);
  }
  // Templates exist in files list for Obsidian users, but are excluded from retrieval index
  assert.ok(STARTER_OBSIDIAN_VAULT_FILES.some((f) => f.relativePath.startsWith('_templates/')));
  assert.equal(snap.notes.some((n) => n.vaultPath.startsWith('_templates/')), false);

  const blob = await buildStarterObsidianVaultZipBlob();
  const zip = await JSZip.loadAsync(await blob.arrayBuffer());
  assert.ok(zip.file('README_VAULT.md'));
  assert.ok(zip.file('_templates/Template_Khung_Ly_Thuyet.md'));
});
