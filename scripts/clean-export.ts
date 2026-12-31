import { rmSync } from 'node:fs';

/* A cache hit restores files in place. Empty the generated site first so
   pages removed from the source and old index shards cannot survive. */
rmSync('out', { force: true, recursive: true });
