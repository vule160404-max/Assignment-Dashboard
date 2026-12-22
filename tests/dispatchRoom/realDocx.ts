import JSZip from 'jszip';
import assert from 'node:assert/strict';
import { buildFormattedDocxFromSession } from '../../src/lib/docxBuilder';
import type { DispatchApi } from '../../src/lib/dispatchRoom/dispatchApi';

export const buildAndReadDocx: DispatchApi['buildDocx'] = async (session) => {
  const file = await buildFormattedDocxFromSession(session);
  const bytes = Buffer.from(await file.arrayBuffer());
  const zip = await JSZip.loadAsync(bytes, { checkCRC32: true });
  const xml = await zip.file('word/document.xml')!.async('text');
  assert.match(xml, /<w:body>/);
  const plain = (text: string) =>
    text.replace(/<[^>]*>|&[#a-z0-9]+;|[^\p{L}\p{N}]/giu, '').toLowerCase();
  const contents = plain(xml);
  for (const section of session.outline) {
    const key = plain(section.title);
    if (key.length > 4 && section.content.trim()) assert.ok(contents.includes(key), section.title);
  }
  return {
    fileName: file.name,
    sizeBytes: file.size,
    mimeType: file.type,
    dataUrl: 'data:' + file.type + ';base64,' + bytes.toString('base64'),
  };
};
