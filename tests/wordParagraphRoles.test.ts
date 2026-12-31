import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import { createDefaultFormatterConfig } from '../src/lib/wordFormatter/typesAndPresets';
import { formatWordDocument } from '../src/lib/wordFormatter/wordFormatterEngine';
import { findAll, findChild, parseXml } from '../src/lib/wordFormatter/xmlAst';

const ns = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const p = (text: string, props = '') => `<w:p>${props ? `<w:pPr>${props}</w:pPr>` : ''}<w:r><w:t>${text}</w:t></w:r></w:p>`;
const style = (id: string, props = '', basedOn = '') => `<w:style w:type="paragraph" w:styleId="${id}">${basedOn ? `<w:basedOn w:val="${basedOn}"/>` : ''}<w:pPr>${props}</w:pPr></w:style>`;
const ref = (id: string) => `<w:pStyle w:val="${id}"/>`;
const config = createDefaultFormatterConfig('vn_moet');

async function output(body: string, styles = '') {
  const zip = new JSZip();
  zip.file('word/document.xml', `<w:document xmlns:w="${ns}"><w:body>${body}<w:sectPr/></w:body></w:document>`);
  if (styles) zip.file('word/styles.xml', `<w:styles xmlns:w="${ns}">${styles}</w:styles>`);
  const { docxFile } = await formatWordDocument(new File([await zip.generateAsync({ type: 'arraybuffer' })], 'roles.docx'), config);
  const read = async (file: File) => (await JSZip.loadAsync(await file.arrayBuffer())).file('word/document.xml')!.async('string');
  const xml = await read(docxFile);
  const second = await formatWordDocument(docxFile, config);
  assert.equal(await read(second.docxFile), xml);
  return { xml, paragraphs: findAll(parseXml(xml).root, 'w:p') };
}

test('deep outline levels keep heading spacing, alignment and placement', async () => {
  const { paragraphs: [a, b] } = await output(
    p('Giới hạn mẫu', ref('CustomDeep')) + p('Biến kiểm soát', ref('Heading6')),
    style('CustomDeep', '', 'DeepBase') + style('DeepBase', '<w:outlineLvl w:val="3"/>') + style('Heading6'),
  );
  for (const para of [a, b]) {
    const props = findChild(para, 'w:pPr')!;
    assert.equal(findChild(props, 'w:jc')?.attrs['w:val'], 'left');
    assert.equal(findChild(props, 'w:ind')?.attrs['w:firstLine'], '0');
    assert.ok(findChild(props, 'w:keepNext'));
    assert.equal(findAll(para, 'w:sz')[0]?.attrs['w:val'], String(config.headingSizesPt.h3 * 2));
  }
});

test('a style merely containing Code is normal body; a derived Code style remains protected', async () => {
  const bad = '<w:jc w:val="right"/>';
  const code = p('const x = 2;', ref('Listing') + bad);
  const { xml } = await output(p('Nội dung tiếng Việt', ref('BodyUnicode') + bad) + code, style('BodyUnicode') + style('Listing', '', 'Code') + style('Code'));
  assert.match(xml, /<w:jc w:val="both"\/>/);
  assert.ok(xml.includes(code));
});

test('an institution mentioned in the prose does not turn the first chapter into a cover', async () => {
  const unformatted = p('Nghiên cứu trước tại trường đại học đã công bố một bộ dữ liệu.', '<w:jc w:val="right"/>');
  const { xml } = await output(unformatted + p('Kết quả được thảo luận ở mục tiếp theo.') + '<w:p><w:r><w:br w:type="page"/></w:r></w:p>');
  assert.match(xml, /<w:jc w:val="both"\/>/);
  assert.ok(!xml.includes(unformatted));
});

test('a real university cover remains intact', async () => {
  const cover = p('TRƯỜNG ĐẠI HỌC KINH TẾ') + p('ĐỒ ÁN TỐT NGHIỆP') + p('Giảng viên hướng dẫn: Nguyễn Văn A');
  const { xml } = await output(cover + '<w:p><w:r><w:br w:type="page"/></w:r></w:p>' + p('Nội dung chính.'));
  assert.ok(xml.includes(cover));
  assert.match(xml, /<w:jc w:val="both"\/>/);
});

test('moving text with Track Changes does not create unrelated formatting edits', async () => {
  const moved = '<w:p><w:moveTo w:id="2" w:author="A"><w:r><w:rPr><w:sz w:val="38"/></w:rPr><w:t>Đoạn chuyển</w:t></w:r></w:moveTo></w:p>';
  const container = `<w:moveTo w:id="3" w:author="A">${p('Cả khối chuyển')}</w:moveTo>`;
  const { xml } = await output(moved + container + p('Đoạn ngoài bản ghi sửa đổi.'));
  assert.ok(xml.includes(moved));
  assert.ok(xml.includes(container));
  assert.match(xml, /<w:jc w:val="both"\/>/);
});

test('a paragraph inheriting RTL retains logical indentation and alignment', async () => {
  const { paragraphs: [rtl, ltr] } = await output(
    p('مرحبا بالعالم', ref('ArabicText') + '<w:ind w:start="480" w:end="120"/><w:jc w:val="start"/>') +
      p('Văn bản ngoài khối RTL.', ref('Override') + '<w:jc w:val="right"/>'),
    style('ArabicText', '', 'RTLBase') + style('RTLBase', '<w:bidi/>') + style('Override', '<w:bidi w:val="false"/>', 'RTLBase'),
  );
  const right = findChild(rtl, 'w:pPr')!;
  assert.equal(findChild(right, 'w:jc')?.attrs['w:val'], 'start');
  assert.equal(findChild(right, 'w:ind')?.attrs['w:start'], '480');
  assert.equal(findChild(findChild(ltr, 'w:pPr')!, 'w:jc')?.attrs['w:val'], 'both');
});

test('section properties attached to a paragraph are repaired as real sections', async () => {
  const wrong = '<w:sectPr><w:pgSz w:w="16838" w:h="11906" w:orient="landscape"/><w:pgMar w:left="0" w:right="0" w:top="0" w:bottom="0"/></w:sectPr>';
  const { xml } = await output(p('Bắt đầu phần ngang', wrong));
  const sects = findAll(parseXml(xml).root, 'w:sectPr');
  assert.equal(sects.length, 2);
  assert.equal(findChild(sects[0], 'w:pgSz')?.attrs['w:orient'], 'landscape');
  assert.equal(findChild(sects[0], 'w:pgMar')?.attrs['w:left'], '1701');
  assert.equal(findChild(sects[1], 'w:pgMar')?.attrs['w:left'], '1701');
});
