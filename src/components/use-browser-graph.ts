'use client';

import { startTransition, useEffect, useState } from 'react';

import type { GraphReply, GraphRequest } from '../lib/graph-browser-update';
import type { GraphDrawing } from '../lib/graph-drawing-view';

/**
 * Keep the built map in place for hydration, offline visits and failed
 * updates. Restart an interrupted update on return from the back/forward
 * cache. A late reply can only update the drawing it was requested for.
 * @param original - Server-rendered map with accessible links.
 * @returns The current complete map.
 */
export function useBrowserGraph(original: GraphDrawing): GraphDrawing {
  const [update, setUpdate] = useState<{ readonly original: GraphDrawing; readonly drawing: GraphDrawing }>();
  useEffect(() => {
    if (typeof Worker === 'undefined') {
      return undefined;
    }
    let active: Worker | undefined;
    let request: GraphRequest = { drawing: original, modified: Date.parse(document.lastModified) };
    const stop = (): void => {
      active?.terminate();
      active = undefined;
    };
    const start = (): void => {
      stop();
      try {
        const worker = new Worker(new URL('../lib/graph-browser.worker.ts', import.meta.url), { name: 'site-graph', type: 'module' });
        active = worker;
        worker.onmessage = ({ data }: MessageEvent<GraphReply>) => {
          if (active !== worker) {
            return;
          }
          stop();
          if (data.error !== undefined) {
            console.error(data.error);
          }
          const { drawing } = data;
          if (drawing) {
            request = { drawing, modified: data.modified ?? request.modified };
            startTransition(() => {
              setUpdate({ drawing, original });
            });
          }
        };
        const failed = (): void => {
          if (active === worker) {
            stop();
          }
        };
        worker.onerror = failed;
        worker.onmessageerror = failed;
        worker.postMessage(request);
      } catch {
        stop();
      }
    };
    const restore = (event: PageTransitionEvent): void => {
      if (event.persisted) {
        start();
      }
    };
    start();
    window.addEventListener('pagehide', stop);
    window.addEventListener('pageshow', restore);

    return () => {
      window.removeEventListener('pagehide', stop);
      window.removeEventListener('pageshow', restore);
      stop();
    };
  }, [original]);

  return update?.original === original ? update.drawing : original;
}
