import assert from 'node:assert/strict';
import test from 'node:test';
import JSZip from 'jszip';
import { pdfPagesToBrief, readBriefDocument } from '../../src/lib/dispatchRoom/briefDocument';
import { buildDeterministicBlueprint } from '../../src/lib/dispatchRoom/cognitiveDispatcher';

// Node lacks DOMParser. Only model the subset used by the hand-authored XML below.
class FixtureElement {
  nodeType = 1;
  textContent = '';
  childNodes: FixtureElement[] = [];
  attributes: { localName: string; value: string }[] = [];
  constructor(public localName: string) {}
  getAttribute(name: string) {
    return this.attributes.find(attr => attr.localName === name)?.value ?? null;
  }
}
class FixtureParser {
  parseFromString(xml: string) {
    const stack = [new FixtureElement('#document')];
    const nodes: FixtureElement[] = [];
    for (const token of xml.match(/<[^>]+>|[^<]+/g) ?? []) {
      const parent = stack.at(-1)!;
      if (!token.startsWith('<')) parent.textContent += token;
      else if (token.startsWith('</')) stack.pop();
      else {
        const node = new FixtureElement(token.match(/^<(?:\w+:)?(\w+)/)![1]);
        for (const [, localName, value] of token.matchAll(/(?:\w+:)?(\w+)="([^"]*)"/g)) {
          node.attributes.push({ localName, value });
        }
        parent.childNodes.push(node);
        nodes.push(node);
        if (!token.endsWith('/>')) stack.push(node);
      }
    }
    assert.equal(stack.length, 1);
    const named = (name: string) => nodes.filter(node => node.localName === name);
    return { getElementsByTagName: named, getElementsByTagNameNS: (_: string, name: string) => named(name) };
  }
}
if (!globalThis.DOMParser) Object.assign(globalThis, { DOMParser: FixtureParser });
// pdfjs-dist v6 uses Uint8Array.toHex, which current Node test runners may not expose.
if (!('toHex' in Uint8Array.prototype)) {
  Object.defineProperty(Uint8Array.prototype, 'toHex', {
    value(this: Uint8Array) {
      return Array.from(this, byte => byte.toString(16).padStart(2, '0')).join('');
    },
  });
}

const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const paragraph = (text: string) => `<w:p><w:r><w:t>${text}</w:t></w:r></w:p>`;
const cell = (text: string) => `<w:tc>${paragraph(text)}</w:tc>`;
async function fixture(body: string, rels = '') {
  const zip = new JSZip();
  zip.file('word/document.xml', `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:a="urn:drawing" xmlns:v="urn:vml" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><w:body>${body}</w:body></w:document>`);
  zip.file('word/media/sample.png', png, { base64: true });
  if (rels) zip.file('word/_rels/document.xml.rels', `<Relationships>${rels}</Relationships>`);
  return new File([await zip.generateAsync({ type: 'arraybuffer' })], 'Brief.DOCX');
}

test('DOCX: embedded image is local, separate from text, and requires manual confirmation', async () => {
  const file = await fixture(paragraph('Assessment criteria') +
    '<w:p><w:r><w:drawing><a:blip r:embed="rId7"/></w:drawing><v:imagedata r:id="rId7"/></w:r></w:p>',
    '<Relationship Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Id="rId7" Target="media/sample.png"/>');
  const brief = await readBriefDocument(file);
  assert.equal(brief.textContent, 'Assessment criteria');
  assert.equal(brief.requiresImageReview, true);
  assert.equal(brief.images.length, 1);
  assert.equal(brief.images[0].previewDataUrl, `data:image/png;base64,${png}`);
  assert.match(brief.images[0].context, /Assessment criteria/);
});

test('DOCX: external, missing and unsupported references cannot silently clear review', async () => {
  const file = await fixture('<w:p><a:blip r:link="web"/><v:imagedata r:id="missing"/><a:blip r:embed="svg"/></w:p>',
    '<Relationship Id="web" TargetMode="External" Target="https://example.invalid/a.png"/><Relationship Id="svg" Target="media/a.svg"/>');
  const brief = await readBriefDocument(file);
  assert.equal(brief.requiresImageReview, true);
  assert.equal(brief.images.length, 3);
  assert.ok(brief.images.every(image => !image.previewDataUrl));
  assert.equal(brief.textContent, '');
});

test('DOCX: rubric columns keep blanks, merged spans and criteria; unused media does not block', async () => {
  const file = await fixture(`<w:tbl>
    <w:tr>${cell('Pass')}${cell('Merit')}${cell('Distinction')}</w:tr>
    <w:tr>${cell('P1 Compare')}${cell('')}${cell('D1 Evaluate')}</w:tr>
    <w:tr><w:tc><w:tcPr><w:gridSpan w:val="2"/></w:tcPr>${paragraph('LO2')}</w:tc>${cell('D2 Justify')}</w:tr>
    </w:tbl>`);
  const brief = await readBriefDocument(file);
  assert.equal(brief.requiresImageReview, false);
  assert.deepEqual(brief.images, []);
  assert.equal(brief.textContent, '| Pass | Merit | Distinction |\n| P1 Compare |  | D1 Evaluate |\n| LO2 |  | D2 Justify |');
});

test('DOCX: rubric table becomes blueprint criteria with cell provenance', async () => {
  const file = await fixture(paragraph('Assignment brief. Write a 1500-word report in English.') + `<w:tbl>
    <w:tr>${cell('Distinction')}${cell('Pass')}</w:tr>
    <w:tr>${cell('D1 Evaluate long-term impacts.')}${cell('P1 Compare drivers for change.')}</w:tr>
  </w:tbl>`);
  const brief = await readBriefDocument(file);
  const bp = buildDeterministicBlueprint({ prompt: '', uploadedFiles: [{
    id: 'brief', name: file.name, mimeType: file.type, wordCount: 12, textContent: brief.textContent,
  }] });
  assert.deepEqual(bp.rubricCriteria, ['D1: Evaluate long-term impacts.', 'P1: Compare drivers for change.']);
  assert.deepEqual(bp.rubricLocations?.map(l => l.table), [
    { row: 1, column: 1, header: 'Distinction' },
    { row: 1, column: 2, header: 'Pass' },
  ]);
  assert.deepEqual(bp.rubricLocations?.map(l => [l.fileName, l.line]), [[file.name, 4], [file.name, 4]]);
});

function imagePdf(text: string): File {
  const content = `BT /F1 12 Tf 20 170 Td (${text}) Tj ET\nq 50 0 0 50 20 20 cm /Im1 Do Q`;
  const encoder = new TextEncoder();
  const parts: Uint8Array[] = [];
  let offset = 0;
  const push = (value: string | Uint8Array) => {
    const bytes = typeof value === 'string' ? encoder.encode(value) : value;
    parts.push(bytes);
    offset += bytes.length;
  };
  const contentBytes = encoder.encode(content);
  const imageBytes = new Uint8Array([255, 0, 0]);
  type PdfPart = string | Uint8Array;
  type PdfObject = PdfPart | PdfPart[];
  const objects: PdfObject[] = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 300] /Resources << /Font << /F1 4 0 R >> /XObject << /Im1 6 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    [
      `<< /Length ${contentBytes.length} >>\nstream\n`,
      contentBytes,
      '\nendstream',
    ],
    [
      `<< /Type /XObject /Subtype /Image /Width 1 /Height 1 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Length ${imageBytes.length} >>\nstream\n`,
      imageBytes,
      '\nendstream',
    ],
  ];
  const flatten = (value: PdfObject): Uint8Array => {
    if (value instanceof Uint8Array) return value;
    if (typeof value === 'string') return encoder.encode(value);
    const size = value.reduce((n, item) => n + (typeof item === 'string' ? encoder.encode(item).length : item.length), 0);
    const merged = new Uint8Array(size);
    let at = 0;
    for (const item of value) {
      const bytes = typeof item === 'string' ? encoder.encode(item) : item;
      merged.set(bytes, at);
      at += bytes.length;
    }
    return merged;
  };
  push('%PDF-1.4\n');
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(offset);
    push(`${i + 1} 0 obj\n`);
    push(flatten(body));
    push('\nendobj\n');
  });
  const xref = offset;
  push(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`);
  for (const at of offsets) push(`${String(at).padStart(10, '0')} 00000 n \n`);
  push(`trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  const size = parts.reduce((n, part) => n + part.length, 0);
  const bytes = new Uint8Array(size);
  let at = 0;
  for (const part of parts) { bytes.set(part, at); at += part.length; }
  return new File([bytes], 'brief.pdf', { type: 'application/pdf' });
}

test('PDF: page starts follow the joined text and image pages keep their number', () => {
  const brief = pdfPagesToBrief([
    { page: 1, text: 'Line one\nLine two', imageCount: 0 },
    { page: 2, text: 'Line three', imageCount: 1 },
  ]);
  assert.equal(brief.textContent, 'Line one\nLine two\n\nLine three');
  assert.deepEqual(brief.pageStarts, [{ page: 1, line: 1 }, { page: 2, line: 4 }]);
  assert.equal(brief.requiresImageReview, true);
  assert.deepEqual(brief.images.map(image => image.page), [2]);
});

test('PDF: embedded image is detected on its page and requires manual confirmation', async () => {
  const brief = await readBriefDocument(imagePdf('Assignment brief 1500 words. Assessment criteria'));
  assert.equal(brief.textContent, 'Assignment brief 1500 words. Assessment criteria');
  assert.equal(brief.requiresImageReview, true);
  assert.equal(brief.images.length, 1);
  assert.equal(brief.images[0].page, 1);
  assert.equal(brief.images[0].previewDataUrl, undefined);
  assert.match(brief.images[0].context, /Assessment criteria/);
  assert.deepEqual(brief.pageStarts, [{ page: 1, line: 1 }]);
});
