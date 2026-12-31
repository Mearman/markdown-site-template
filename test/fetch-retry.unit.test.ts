import { describe, expect, it } from 'vitest';

import { fetchAttempts, fetchWithRetry } from '../src/lib/fetch-retry';

const url = 'https://example.com/';

/** A fetch that fails with a network error the given number of times and then answers. */
function failing(times: number): { readonly fetcher: typeof fetch; readonly calls: () => number } {
  let calls = 0;

  return {
    calls: () => calls,
    fetcher: async () => {
      calls += 1;

      return calls <= times ? Promise.reject(new TypeError('fetch failed', { cause: new Error('ECONNRESET') })) : Promise.resolve(new Response('ok'));
    },
  };
}

describe('fetchWithRetry', () => {
  it('answers once a network error clears', async () => {
    const { calls, fetcher } = failing(fetchAttempts - 1);

    expect((await fetchWithRetry(url, {}, { fetcher, pauseMs: 0 })).ok).toBe(true);
    expect(calls()).toBe(fetchAttempts);
  });

  it('gives up after the last attempt and names the underlying cause', async () => {
    const { calls, fetcher } = failing(fetchAttempts);

    await expect(fetchWithRetry(url, {}, { fetcher, pauseMs: 0 })).rejects.toThrow('fetch failed: ECONNRESET');
    expect(calls()).toBe(fetchAttempts);
  });
});
