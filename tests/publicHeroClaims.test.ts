import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { CrystalToteLockHero } from '../src/components/shared/CrystalToteLockHero';

test('the public hero does not advertise an unverified count of active orders', () => {
  const html = renderToStaticMarkup(createElement(CrystalToteLockHero));
  assert.ok(html.includes('THẠC SĨ CHUYÊN NGÀNH'));
  assert.equal(html.includes('BÀI ĐANG HƯỚNG DẪN'), false);
});
