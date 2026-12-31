import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { ImageResponse } from 'next/og';
import sharp from 'sharp';

import { ogCards, ogSize, ogSlug, urlOfOgSlug } from '../../../src/lib/og';
import { siteName } from '../../../src/lib/site-name';
import { getSite } from '../../../src/lib/site';
import { tokens } from '../../../src/styles/tokens';
import { OgCardView } from '../../../src/components/OgCardView';

/**
 * A static export prerenders a route handler only when it is marked static, and every image is fixed at build time.
 */
export const dynamic = 'force-static';
export const dynamicParams = false;

/* The site's own typeface at its light weight, read from the installed package so the build needs no network. */
const ubuntuLight = readFileSync(join(process.cwd(), 'node_modules/@fontsource/ubuntu/files/ubuntu-latin-300-normal.woff'));

interface RouteContext {
  readonly params: Promise<{ readonly slug: readonly string[] }>;
}

/**
 * One image per page that has a card: published documents and real listings, and nothing for ghost or unpublished pages.
 * @returns The route segments of every image.
 */
export function generateStaticParams(): { slug: string[] }[] {
  return [...ogCards(getSite()).keys()].map((url) => ({ slug: ogSlug(url) }));
}

/**
 * The generated PNG for a page.
 * @param _request - Unused: the image depends only on the route parameters.
 * @param context - The route context, holding the segments after `/og/`.
 * @returns The social card as a PNG.
 * @throws Error - when the segments name no page that has a card.
 */
export async function GET(_request: Request, context: RouteContext): Promise<Response> {
  const { slug } = await context.params;
  const url = urlOfOgSlug(slug);
  const card = url === undefined ? undefined : ogCards(getSite()).get(url);
  if (card === undefined) {
    throw new Error(`no image for /og/${slug.join('/')}`);
  }

  if (card.image !== undefined) {
    if (!/^\/graphics\/[a-z0-9-]+\.svg$/u.test(card.image)) {
      throw new Error('Expected a local SVG in /graphics/');
    }
    const bytes = await sharp(join(process.cwd(), 'public', card.image)).resize({ ...ogSize, fit: 'cover' }).png().toBuffer();

    return new Response(new Uint8Array(bytes), { headers: { 'Content-Type': 'image/png' } });
  }

  return new ImageResponse(<OgCardView card={card} colours={tokens.dark} siteName={siteName} />, {
    ...ogSize,
    fonts: [{ data: ubuntuLight, name: 'Ubuntu', style: 'normal', weight: 300 }],
  });
}
