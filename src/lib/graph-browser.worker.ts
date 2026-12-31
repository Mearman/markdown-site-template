import { openGraphStore } from './graph-browser-cache';
import { updateGraph } from './graph-browser-update';
import type { GraphReply, GraphRequest } from './graph-browser-update';

const FETCH_TIMEOUT_MS = 10_000;

async function refresh(request: GraphRequest): Promise<GraphReply> {
  const response = await fetch('/graph.json', {
    cache: 'no-cache', mode: 'same-origin', signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  }).catch(() => undefined);
  if (!response) {
    return {};
  }
  const store = await openGraphStore();
  try {
    const modified = Date.parse(response.headers.get('last-modified') ?? '');

    return { drawing: await updateGraph(request, response, store), modified: Number.isFinite(modified) ? modified : request.modified };
  } finally {
    store?.close();
  }
}

self.addEventListener('message', (event: MessageEvent<GraphRequest>) => {
  void refresh(event.data).then(
    (reply) => { self.postMessage(reply); },
    (error: unknown) => { self.postMessage({ error: error instanceof Error ? error.message : 'Graph update failed' } satisfies GraphReply); },
  );
});
