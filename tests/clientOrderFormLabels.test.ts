import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(
  new URL('../src/components/client/ClientOrderFormView.tsx', import.meta.url), 'utf8',
);

test('every order inquiry label explicitly identifies exactly one form control', () => {
  const labels = [...source.matchAll(/<label\b[^>]*>/g)].map(([tag]) => tag);
  const controls = [...source.matchAll(/<(?:input|select|textarea)\b[\s\S]*?(?=\s(?:type|value|ref|rows|multiple)\b)/g)].map(([tag]) => tag);
  function attribute(tag: string, name: string) {
    return tag.match(new RegExp(`\\b${name}=(\\{[^}]+\\}|"[^"]+")`))?.[1];
  }

  // Name, contact, service, subject, topic, word count, citation, deadline, notes and file.
  assert.equal(labels.length, 10);
  assert.equal(controls.length, labels.length);
  const ids = controls.map((control) => attribute(control, 'id'));
  for (const label of labels) {
    const htmlFor = attribute(label, 'htmlFor');
    assert.ok(htmlFor, `Missing htmlFor: ${label}`);
    assert.equal(ids.filter((id) => id === htmlFor).length, 1, `No unique control for ${htmlFor}`);
  }
  assert.equal(new Set(ids).size, controls.length, 'Each control needs a unique ID');
});
