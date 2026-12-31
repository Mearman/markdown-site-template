import type { Element } from 'hast';

const driveId = /^[A-Za-z0-9_-]{20,}$/;

/**
 * Validates a Google Drive file id.
 * @param id - The id from `https://drive.google.com/file/d/<id>/view`.
 * @returns The id, unchanged.
 * @throws Error - when it is not shaped like a Drive id.
 */
export function checkDriveId(id: string): string {
  if (!driveId.test(id)) {
    throw new Error(`"${id}" is not a Google Drive file id`);
  }

  return id;
}

/**
 * The URL a click-to-load facade embeds, which needs the file shared as link-viewable and never autoplays.
 * @param id - A validated Drive file id.
 * @returns The Drive preview URL.
 */
export function drivePreviewUrl(id: string): string {
  return `https://drive.google.com/file/d/${checkDriveId(id)}/preview`;
}

export interface VideoInput {
  /* Short caption. */
  readonly caption: string;
  /* Text description or transcript, required so the content is not video-only. */
  readonly description: string;
  /* The Drive file id. */
  readonly id: string;
}

/**
 * The github.com fallback for a video: a link to the file, a caption and a text description, since github.com cannot play a Drive embed.
 * @param input - The Drive id, caption and description.
 * @returns Markdown with the description in a details block.
 * @throws Error - when the caption or description is empty or the id is invalid.
 */
export function videoFallback(input: VideoInput): string {
  if (input.caption.trim() === '' || input.description.trim() === '') {
    throw new Error('a video needs a caption and a text description');
  }

  return [`[${input.caption}](https://drive.google.com/file/d/${checkDriveId(input.id)}/view)`, '', '<details><summary>Description</summary>', '', input.description.trim(), '', '</details>'].join('\n');
}

const driveHosts = new Set(['drive.google.com']);
const fileLink = /^\/file\/(?:u\/\d+\/)?d\/([\w-]+)(?:\/|$)/u;

/**
 * The Drive file id a link points at, for the two forms the Share button and the address bar give: `/file/d/<id>/view` and `/open?id=<id>`.
 * @param link - An address from a markdown link.
 * @returns The id, or `undefined` for anything else (documents, folders, other hosts, ids not shaped like Drive's).
 */
export function driveVideoId(link: string): string | undefined {
  const url = URL.parse(link);
  if (url?.protocol !== 'https:' || !driveHosts.has(url.hostname)) {
    return undefined;
  }
  const candidate = fileLink.exec(url.pathname)?.[1] ?? (url.pathname === '/open' ? url.searchParams.get('id') : null);

  return candidate !== null && driveId.test(candidate) ? candidate : undefined;
}

/* The frame's intrinsic size; CSS scales it to the column and keeps this 16:9 ratio, so the page reserves the space before the frame loads. */
const frameWidth = 640;
const frameHeight = 360;

/**
 * The figure that embeds a Drive video: a lazy, sized preview frame with an accessible title, and the caption as a plain link to the file for readers without frames.
 * @param id - A Drive file id.
 * @param caption - The link text the author wrote; also the frame's title.
 * @returns A `figure.video` element.
 * @throws Error - when the id is invalid or the caption is empty, so a player is never left without a name.
 */
export function driveVideoElement(id: string, caption: string): Element {
  if (caption.trim() === '') {
    throw new Error('a video needs a caption');
  }

  return {
    children: [
      { children: [], properties: { allow: 'fullscreen', allowFullScreen: true, height: String(frameHeight), loading: 'lazy', referrerPolicy: 'no-referrer', src: drivePreviewUrl(id), title: caption, width: String(frameWidth) }, tagName: 'iframe', type: 'element' },
      { children: [{ children: [{ type: 'text', value: caption }], properties: { href: `https://drive.google.com/file/d/${checkDriveId(id)}/view` }, tagName: 'a', type: 'element' }], properties: {}, tagName: 'figcaption', type: 'element' },
    ],
    properties: { className: ['video'] },
    tagName: 'figure',
    type: 'element',
  };
}
