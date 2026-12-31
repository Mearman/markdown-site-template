import { visit } from 'unist-util-visit';
import type { Root } from 'mdast';

import { fetchWithRetry } from './fetch-retry';

const replay = /^(?:https?:)?\/\/web\.archive\.org\/web\//iu;
const stampDate = /^(?<year>\d{4})(?<month>\d{2})(?<day>\d{2})/u;
const snapshot = /^(?:https?:)?\/\/web\.archive\.org\/web\/(\d{14})(?:[a-z]+_)?\/(https?:\/\/.+)$/iu;

/**
 * Returns whether a URL is a Wayback Machine replay link.
 * @param url - An absolute or protocol-relative URL.
 * @returns True when the URL points at `web.archive.org/web/`.
 */
export function isWaybackReplay(url: string): boolean {
  return replay.test(url);
}

/**
 * Returns the canonical `https://web.archive.org/web/<14-digit>id_/<url>` form for a Wayback Machine replay link, or `undefined` when invalid.
 * @param url - A Wayback Machine replay URL.
 * @returns The canonical snapshot URL, or `undefined` when the timestamp or target URL is invalid.
 */
export function canonicalWayback(url: string): string | undefined {
  const match = snapshot.exec(url);
  const stamp = match?.[1];
  const original = match?.[2];

  return stamp !== undefined && original !== undefined && URL.canParse(original) ? `https://web.archive.org/web/${stamp}id_/${original}` : undefined;
}

/**
 * Returns the calendar date a Wayback Machine snapshot was captured, read from its timestamp.
 * @param url - A Wayback Machine replay URL.
 * @returns The capture date as year, month (1-12) and day, or `undefined` when the URL is not a timestamped snapshot.
 */
export function captureDate(url: string): readonly [number, number, number] | undefined {
  const stamp = snapshot.exec(url)?.[1];

  const parts = stampDate.exec(stamp ?? '')?.groups;

  return parts === undefined ? undefined : [Number(parts.year), Number(parts.month), Number(parts.day)];
}

export interface Capture {
  readonly url: string;
  readonly canonical: string | undefined;
  readonly line: number;
  readonly offset: number;
  readonly end: number;
}

/** Collect actual Markdown destinations, including GFM autolinks and reference definitions. */
export function captures(tree: Root): Capture[] {
  const links: Capture[] = [];
  visit(tree, (node) => {
    if ((node.type !== 'link' && node.type !== 'image' && node.type !== 'definition') || !replay.test(node.url)) {
      return;
    }
    const canonical = canonicalWayback(node.url);
    const start = node.position?.start;
    const last = 'children' in node ? node.children.at(-1)?.position?.end.offset : undefined;
    // Autolinks use the destination as their only child. Inline links may repeat it in the label.
    const end = node.position?.end.offset;
    const offset = last !== undefined && end !== undefined && end > last + 1 ? last : start?.offset ?? 0;
    links.push({ canonical, end: end ?? offset, line: start?.line ?? 1, offset, url: node.url });
  });

  return links;
}

/** Replace only the replay prefix so Markdown escapes and the original target survive. */
export function fixCaptures(body: string, links: readonly Capture[]): string {
  let result = body;
  for (const { canonical, end, line, offset, url } of links.toReversed()) {
    if (canonical === url) {
      continue;
    }
    if (canonical === undefined) {
      throw new Error(`Line ${String(line)} needs a 14-digit capture timestamp and original URL: ${url}`);
    }
    const prefix = /^.*?\/web\/[^/]+\//iu.exec(url)?.[0] ?? url;
    const start = body.indexOf(prefix, offset);
    if (start < 0 || start + prefix.length > end) {
      throw new Error(`Cannot locate ${url} on line ${String(line)}`);
    }
    result = result.slice(0, start) + canonical.slice(0, canonical.indexOf('id_/') + 'id_/'.length) + result.slice(start + prefix.length);
  }

  return result;
}

const successStatus = 200;
const stampLength = 14;
const timeoutMs = 20_000;

/** Require the requested capture itself, rather than a nearby snapshot or a live redirect. */
export async function verifyCapture(url: string): Promise<string | undefined> {
  try {
    const response = await fetchWithRetry(url, { redirect: 'manual', signal: AbortSignal.timeout(timeoutMs) });
    if (response.status !== successStatus) {
      await response.body?.cancel();

      return `HTTP ${String(response.status)}`;
    }
    const reader = response.body?.getReader();
    const chunk = await reader?.read();
    await reader?.cancel();
    if ((chunk?.value?.length ?? 0) === 0) {
      return 'Empty capture';
    }
    const date = new Date(response.headers.get('memento-datetime') ?? '');
    const expected = snapshot.exec(url)?.[1];
    if (!Number.isFinite(date.getTime()) || date.toISOString().replaceAll(/\D/gu, '').slice(0, stampLength) !== expected) {
      return 'Missing or mismatched Memento-Datetime';
    }
  } catch (error) {
    return String(error);
  }

  return undefined;
}
