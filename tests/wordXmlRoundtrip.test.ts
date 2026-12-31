import test from 'node:test';
import assert from 'node:assert/strict';
import { comment, el, parseXml, serializeXml } from '../src/lib/wordFormatter/xmlAst';

test('round trips comments and processing instructions inside and outside the root', () => {
  const source = '<?xml version="1.0"?><!--before--><?audit before?><w:document><!--inside--><?audit value="a>b"?><w:t xml:space="default"> text </w:t></w:document><?audit after?><!--after-->';
  const parsed = parseXml(source);
  const output = serializeXml({ ...parsed, preserveSpaceAttributes: true });
  assert.equal(output.replace('\n', ''), source);
  assert.deepEqual(parseXml(output), parsed);
});

test('CDATA becomes equivalent literal text without decoding entities', () => {
  const parsed = parseXml('<root><![CDATA[a < b &amp; c\r\nd]]></root>');
  assert.deepEqual(parsed.root.children, [{ kind: 'text', text: 'a < b &amp; c\nd' }]);
  assert.deepEqual(parseXml(serializeXml(parsed)).root, parsed.root);
});

test('preserveSpaceAttributes controls only generated xml:space attributes', () => {
  const parsed = parseXml('<w:t><!--annotation--> text <?audit keep?></w:t>');
  assert.match(serializeXml(parsed), /xml:space="preserve"/);
  const preserved = serializeXml({ ...parsed, preserveSpaceAttributes: true });
  assert.doesNotMatch(preserved, /xml:space/);
  assert.match(preserved, /<!--annotation--> text <\?audit keep\?>/);
});

test('rejects malformed XML rather than deleting or repairing its content', () => {
  for (const source of [
    '<root><!--a--b--></root>', '<root><!--bad---></root>', '<root><!--open</root>',
    '<root><?audit open</root>', '<root><![CDATA[open</root>', '<![CDATA[text]]><root/>',
    '<root/>trailing', 'leading<root/>', '<root>&unknown;</root>', '<root>&#0;</root>',
    '<root a="1" a="2"/>', '<root broken/>', '<root a="x<y"/>', '<root>bad\u0000</root>',
    '<!DOCTYPE root><root/>', '<root><?xml version="1.0"?></root>', '<root>bad]]></root>',
  ]) assert.throws(() => parseXml(source), source);
  assert.throws(() => serializeXml({ root: el('root', {}, [comment('bad--comment')]) }));
  assert.throws(() => serializeXml({ root: el('root', {}, [comment('bad-')]) }));
});
