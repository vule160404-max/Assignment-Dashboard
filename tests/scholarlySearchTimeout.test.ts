import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { searchFreeScholarlySources } from '../src/lib/dispatchRoom/scholarlySearchClient';

test('a stalled scholarly response body does not hide the other provider’s results', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let stalledSignal: AbortSignal | null | undefined;
  t.mock.method(globalThis, 'fetch', async (input: string, init?: RequestInit) => {
    if (new URL(input).hostname === 'api.crossref.org') {
      stalledSignal = init?.signal;
      const signal = stalledSignal;
      return {
        ok: true,
        json: () => new Promise((_resolve, reject) => {
          if (signal?.aborted) reject(signal.reason);
          else signal?.addEventListener('abort', () => reject(signal.reason), { once: true });
        }),
      };
    }
    return Response.json({ results: [{
      doi: 'https://doi.org/10.1000/reference',
      title: 'Reliable studies of sustainable supply chains',
      publication_year: 2024,
      primary_location: { source: { display_name: 'Journal of Logistics' } },
      authorships: [{ author: { display_name: 'Kim Nguyen' } }],
    }] });
  });

  const pending = searchFreeScholarlySources({ queries: ['supply chains'] });
  t.mock.timers.tick(10_000);
  const result = await Promise.race([pending, delay(100, null)]);
  assert.ok(result, 'search should finish within its request budget');
  assert.equal(stalledSignal?.aborted, true);
  assert.deepEqual(result.papers.map((paper) => paper.sourceEngine), ['openalex']);
});
