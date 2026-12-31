import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import sharp from 'sharp';

import { appIcons } from '../../../src/lib/app-icons';
import { tokens } from '../../../src/styles/tokens';

export const dynamic = 'force-static';
export const dynamicParams = false;

/* The width of `app/icon.svg`'s view box, and the resolution at which librsvg draws one view box unit as one pixel. */
const viewBoxSize = 32;
const baseDensity = 72;

interface RouteContext {
  readonly params: Promise<{ readonly name: string }>;
}

export function generateStaticParams(): { name: string }[] {
  return appIcons.map(({ name }) => ({ name }));
}

/**
 * One app icon as a PNG.
 * @param _request - Unused: the image depends only on the route parameters.
 * @param context - The route context, holding the file name.
 * @returns The icon.
 * @throws Error - when the name is not one of the app icons.
 */
export async function GET(_request: Request, context: RouteContext): Promise<Response> {
  const { name } = await context.params;
  const icon = appIcons.find((candidate) => candidate.name === name);
  if (icon === undefined) {
    throw new Error(`no icon named ${name}`);
  }
  const drawn = Math.round(icon.size * icon.scale);
  const drawing = await sharp(readFileSync(join(process.cwd(), 'app/icon.svg')), { density: (baseDensity * drawn) / viewBoxSize }).resize(drawn, drawn).png().toBuffer();
  const png = await sharp({ create: { background: tokens.light.accent, channels: 4, height: icon.size, width: icon.size } })
    .composite([{ input: drawing }])
    .png()
    .toBuffer();

  return new Response(new Uint8Array(png), { headers: { 'Content-Type': 'image/png' } });
}
