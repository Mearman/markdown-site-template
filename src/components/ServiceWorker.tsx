'use client';

import { useEffect } from 'react';

import { keepUpToDate } from '../lib/service-worker-update';

/** Registers the service worker on the built site. The dev server builds none. */
export function ServiceWorker(): null {
  useEffect(() => {
    if (process.env.NODE_ENV === 'production' && 'serviceWorker' in navigator) {
      void keepUpToDate({
        container: navigator.serviceWorker,
        later: (task) => { window.setTimeout(task); },
        page: document,
        reload: () => { window.location.reload(); },
      });
    }
  }, []);

  return null;
}
