import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { appIcons } from '../../src/lib/app-icons';

const root = join(process.cwd(), 'out');
const read = (path: string): string => readFileSync(join(root, path), 'utf8');

/* Every URL the built worker precaches, read from the list `serwist build` wrote into it. */
function precached(): string[] {
  return [...read('sw.js').matchAll(/\{url:"([^"]+)",revision:/gu)].map((match) => match[1] ?? '');
}

describe('installable app', () => {
  it('links the manifest and the Apple touch icon from the home page', () => {
    const home = read('index.html');

    expect(home).toMatch(/<link rel="manifest" href="\/manifest\.webmanifest"/u);
    expect(home).toMatch(/<link href="\/icons\/apple-touch-icon\.png" rel="apple-touch-icon"\/>|<link rel="apple-touch-icon" href="\/icons\/apple-touch-icon\.png"\/>/u);
    expect(home).toMatch(/<link rel="icon" href="\/icon\.svg/u);
  });

  it('builds every icon at its declared size', async () => {
    const built = await Promise.all(appIcons.map(async ({ name }) => {
      const { height, width } = await sharp(join(root, 'icons', name)).metadata();

      return { height, name, width };
    }));

    expect(built).toEqual(appIcons.map(({ name, size }) => ({ height: size, name, width: size })));
  });

  it('lists in the manifest only icons that were built', () => {
    const { icons } = z.object({ icons: z.array(z.object({ src: z.string() })) }).parse(JSON.parse(read('manifest.webmanifest')));

    expect(icons.length).toBeGreaterThan(0);
    expect(icons.filter(({ src }) => !existsSync(join(root, src)))).toEqual([]);
  });

  it('precaches only files that exist, with the offline page as the only HTML', () => {
    const urls = precached();

    /* A worker whose list was never written still holds the fallback's address, so the files that must be listed are named. */
    expect(urls).toEqual(expect.arrayContaining(['offline/index.html', ...appIcons.map(({ name }) => `icons/${name}`)]));
    expect(urls.some((url) => url.startsWith('_next/static/') && url.endsWith('.js'))).toBe(true);
    expect(urls.filter((url) => !existsSync(join(root, url)))).toEqual([]);
    expect(urls.filter((url) => url.endsWith('.html'))).toEqual(['offline/index.html']);
  });
});
