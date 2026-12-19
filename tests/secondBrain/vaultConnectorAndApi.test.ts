import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import {
  ingestVaultFromFileList,
  ingestVaultFromZipBlob,
  validateSecondBrainSnapshotPayload,
} from '../../src/lib/secondBrain/vaultConnector.ts';

test('handles FileList/.zip fallback, incremental hash diffing, and enforces payload schema validation', async () => {
  const zip = new JSZip();
  zip.file('.obsidian/app.json', '{}');
  zip.file('_templates/tpl.md', '# Ignored Template');
  zip.file(
    '02_Theories_Frameworks/RBV.md',
    '---\nid: fw-rbv\ntitle: Resource-Based View (Barney, 1991)\ncategory: framework\n---\n## VRIO\nValuable, Rare, Inimitable, Organized.'
  );
  const buf = await zip.generateAsync({ type: 'uint8array' });

  const snapFromZip = await ingestVaultFromZipBlob(buf, 'ZipVault');
  assert.equal(snapFromZip.noteCount, 1);
  assert.equal(snapFromZip.notes[0].id, 'fw-rbv');

  const snapFromFileList = await ingestVaultFromFileList(
    [
      {
        name: 'RBV.md',
        webkitRelativePath: 'MyObsidian/02_Theories_Frameworks/RBV.md',
        text: async () =>
          '---\nid: fw-rbv\ntitle: Resource-Based View (Barney, 1991)\ncategory: framework\n---\n## VRIO\nValuable, Rare, Inimitable, Organized.',
      },
    ],
    snapFromZip
  );
  assert.equal(snapFromFileList.vaultName, 'MyObsidian');
  assert.strictEqual(snapFromFileList.notes[0], snapFromZip.notes[0]);

  assert.equal(validateSecondBrainSnapshotPayload(snapFromFileList).ok, true);
  assert.equal(validateSecondBrainSnapshotPayload({ version: 99 }).ok, false);
  assert.equal(validateSecondBrainSnapshotPayload(snapFromFileList, 100).statusCode, 413);
});
