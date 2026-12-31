import { fetchWithRetry } from '../fetch-retry';

/**
 * What the site needs to embed one Google Photos picture: its image address without a size, and its real dimensions so the page reserves the space before the picture loads.
 */
export interface PhotoEmbed {
  readonly height: number;
  readonly url: string;
  readonly width: number;
}

const photoLink = /^https:\/\/(?:photos\.app\.goo\.gl\/[\w-]+|photos\.google\.com\/(?:u\/\d+\/)?share\/[\w-]+)(?:[?#]\S*)?$/u;

/* The widths a reader's screen is offered, in pixels; the picture is never offered wider than it is. */
const phoneWidth = 480;
const largePhoneWidth = 720;
const tabletWidth = 960;
const laptopWidth = 1280;
const desktopWidth = 1920;
const offeredWidths = [phoneWidth, largePhoneWidth, tabletWidth, laptopWidth, desktopWidth];

/**
 * Whether an address is a shareable Google Photos link, the form an author pastes from the Share button.
 * @param url - An address from a markdown image.
 * @returns `true` for `photos.app.goo.gl/<id>` and `photos.google.com/share/<id>` links.
 */
export function isPhotoLink(url: string): boolean {
  return photoLink.test(url);
}

/**
 * Reads the picture out of a shared Google Photos page: the page lists each picture as its image address followed by its width and height.
 * @param html - The shared page, after redirects.
 * @returns The embed, or `undefined` when the page lists no picture (the link is not shared, or has been removed).
 */
export function photoFromHtml(html: string): PhotoEmbed | undefined {
  const match = /\["(https:\/\/lh3\.googleusercontent\.com\/pw\/[\w-]+)",(\d+),(\d+),/u.exec(html);
  if (match === null) {
    return undefined;
  }

  return { height: Number(match[3]), url: match[1] ?? '', width: Number(match[2]) };
}

/**
 * The attributes of the `<img>` that shows a Google Photos picture: a source at the picture's own width, a set of smaller widths for narrow screens, and its dimensions so nothing moves when it loads.
 * @param embed - The stored embed.
 * @param alt - The alternative text.
 * @returns The `img` attributes, `alt` included.
 */
export function photoImageAttributes(embed: Readonly<PhotoEmbed>, alt: string): Readonly<Record<string, string>> {
  const widths = [...offeredWidths.filter((width) => width < embed.width), embed.width];

  return {
    alt,
    decoding: 'async',
    height: String(embed.height),
    loading: 'lazy',
    /* Google Photos' CDN returns 429 for localhost/loopback referers, and sending page URLs adds nothing. */
    referrerpolicy: 'no-referrer',
    sizes: '(min-width: 48em) 46rem, 100vw',
    src: `${embed.url}=w${String(embed.width)}`,
    srcset: widths.map((width) => `${embed.url}=w${String(width)} ${String(width)}w`).join(', '),
    width: String(embed.width),
  };
}

const imageDestination = /!\[[^\]]*\]\(([^)\s]+)[^)]*\)/gu;

/**
 * Every Google Photos link a document embeds as an image.
 * @param body - A document body.
 * @returns The links as written, in order, repeats included.
 */
export function photoLinksOf(body: string): readonly string[] {
  return [...body.matchAll(imageDestination)].map((match) => match[1] ?? '').filter((url) => isPhotoLink(url));
}

const resolved = new Map<string, Promise<PhotoEmbed>>();

/**
 * The picture behind a Google Photos share link, read from the shared page the first time the build meets the link and kept for the rest of the build.
 * @param link - A link for which `isPhotoLink` is true.
 * @returns The embed.
 * @throws Error - when the page cannot be fetched or lists no picture (the link is not shared, or its picture was removed), so a broken embed fails the build.
 */
export async function resolvePhoto(link: string): Promise<PhotoEmbed> {
  const known = resolved.get(link);
  if (known !== undefined) {
    return await known;
  }
  const fetched = (async (): Promise<PhotoEmbed> => {
    const response = await fetchWithRetry(link, { headers: { 'user-agent': 'Mozilla/5.0' }, redirect: 'follow' });
    const embed = response.ok ? photoFromHtml(await response.text()) : undefined;
    if (embed === undefined) {
      throw new Error(`no picture found at ${link} (status ${String(response.status)}); check that the link is shared`);
    }

    return embed;
  })();
  resolved.set(link, fetched);

  return await fetched;
}
