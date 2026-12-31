import assert from 'node:assert/strict';
import test from 'node:test';
import { fetchCohortMasterCrossrefPool } from '../src/lib/cohortEngine';
import type { WriterSession } from '../src/components/admin/writer/types';

test('a malformed Crossref record cannot hide valid references from the same batch', async (t) => {
  const good = {
    DOI: '10.1000/reference',
    title: ['Reliable studies of sustainable supply chains'],
    'container-title': ['Journal of Logistics'],
    author: [{ family: 'Nguyen', given: 'Kim' }],
    issued: { 'date-parts': [[2024]] },
  };
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { setTimeout, clearTimeout } });
  t.after(() => {
    if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
    else Reflect.deleteProperty(globalThis, 'window');
  });
  t.mock.method(globalThis, 'fetch', async () => Response.json({
    message: {
      items: [
        { ...good, DOI: '10.1000/bad-author', author: {} },
        { ...good, DOI: '10.1000/bad-title', title: [42] },
        { ...good, DOI: '10.1000/bad-date', issued: { 'date-parts': [['2024']] } },
        null,
        good,
      ],
    },
  }));

  const result = await fetchCohortMasterCrossrefPool({ topic: 'Supply chains' } as WriterSession);
  assert.deepEqual(result.map(({ doi, year }) => ({ doi, year })), [{ doi: good.DOI, year: 2024 }]);
});
