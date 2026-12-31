import type { BuildOptions } from '@serwist/cli';

/** Read by `serwist build` after the export and its search index. Only files whose URL names their content, the app icons and the offline page are precached. No other HTML is listed: the worker is public, and its list would give away the addresses of unlisted pages. */
const config: BuildOptions = {
  dontCacheBustURLsMatching: /^_next\/static\//u,
  esbuildOptions: { sourcemap: false },
  globDirectory: 'out',
  globPatterns: ['_next/static/**/*.{css,js,woff2}', 'icons/*.png', 'offline/index.html'],
  swDest: 'out/sw.js',
  swSrc: 'src/sw/service-worker.ts',
};

export default config;
