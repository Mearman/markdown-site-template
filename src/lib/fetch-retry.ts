/** How many times a request is made before its network error is reported. */
export const fetchAttempts = 3;

interface RetryOptions {
  readonly attempt?: number;
  readonly fetcher?: typeof fetch;
  readonly pauseMs?: number;
}

/**
 * Makes a request, asking again when no response arrives at all (a reset or refused connection, a failed name lookup). A response of any status is returned as it is.
 * @param url - What to ask for.
 * @param init - The request's options.
 * @param options - `fetcher` is the `fetch` to use; `pauseMs` is the wait before the second attempt, each later wait being one pause longer; `attempt` counts from one.
 * @returns The response.
 * @throws When every attempt fails, with the last error's message and underlying cause.
 */
export async function fetchWithRetry(url: string, init: RequestInit, options: RetryOptions = {}): Promise<Response> {
  const { attempt = 1, fetcher = fetch, pauseMs = 1000 } = options;
  try {
    return await fetcher(url, init);
  } catch (error) {
    if (attempt === fetchAttempts) {
      const cause = error instanceof Error && error.cause instanceof Error ? `: ${error.cause.message}` : '';
      throw new Error(`${error instanceof Error ? error.message : String(error)}${cause}`, { cause: error });
    }
    await new Promise<void>((resolve) => {
      setTimeout(resolve, attempt * pauseMs);
    });

    return fetchWithRetry(url, init, { attempt: attempt + 1, fetcher, pauseMs });
  }
}
