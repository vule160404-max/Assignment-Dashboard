import assert from 'node:assert/strict';
import test from 'node:test';
import JSZip from 'jszip';
import { readBriefDocument } from '../../src/lib/dispatchRoom/briefDocument';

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
