import { ExpirationPlugin, NetworkFirst, Serwist } from 'serwist';
import type { PrecacheEntry } from 'serwist';

declare global {
  /* The precache list, which `serwist build` writes in place of this name. */
  var __SW_MANIFEST: (PrecacheEntry | string)[];
}

/* The pages and files kept for reading offline, beyond the precache. The oldest is dropped first. */
const maxRuntimeEntries = 200;

const serwist = new Serwist({
  /* The page asks for the switch to a new worker once it is hidden (`src/lib/service-worker-update.ts`), so a page being read never loses the files it was built with. */
  clientsClaim: true,
  fallbacks: { entries: [{ matcher: ({ request }) => request.destination === 'document', url: '/offline/index.html' }] },
  navigationPreload: true,
  precacheEntries: self.__SW_MANIFEST,
  precacheOptions: { cleanupOutdatedCaches: true },
  /* Everything the precache does not hold has a URL that stays the same when its content changes, so the network is asked first and the copy is only for when it cannot be reached. */
  runtimeCaching: [{ handler: new NetworkFirst({ cacheName: 'site', plugins: [new ExpirationPlugin({ maxEntries: maxRuntimeEntries })] }), matcher: ({ sameOrigin }) => sameOrigin }],
  skipWaiting: false,
});

serwist.addEventListeners();
