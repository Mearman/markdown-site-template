/* Suggests date changes that would satisfy the temporal guards of `analyse`: redating a post, redating or merging its Update sections, or moving a linked post earlier. A suggestion is worked out from every dated link of the post, not only the failing one, and assumes every other post keeps its date. */

import { redatedUpdateHeading } from './citations';

/** A dated thing a section cites: a source or a linked post. */
export interface Need {
  /* Earliest ISO date the citing section may carry: the latest day the cited thing could date from. */
  readonly required: string;
  readonly label: string;
}

/** A `## Update, <date>` section of a post. */
export interface UpdateSection {
  readonly heading: string;
  /* Bounds of the heading's date, equal for a full date. */
  readonly earliest: string;
  readonly latest: string;
  readonly needs: Need[];
}

/** A link into a post from another post. */
export interface Inbound {
  readonly from: string;
  /* Earliest ISO date of the linking section, which the target must not pass. */
  readonly cutoff: string;
}

/** Everything the date rules constrain about one post. */
export interface PostTimeline {
  readonly path: string;
  readonly date: string;
  readonly hasFrontDate: boolean;
  /* Needs of everything outside the Update sections, front matter included. */
  readonly body: Need[];
  readonly updates: UpdateSection[];
  readonly inbound: Inbound[];
}

function latestOf(dates: readonly string[], floor = ''): string {
  return dates.reduce((a, b) => (b > a ? b : a), floor);
}

const floorOf = (needs: readonly Need[], floor = ''): string => latestOf(needs.map((need) => need.required), floor);

function quoted(updates: readonly UpdateSection[]): string {
  return updates.map((update) => `"## ${update.heading}"`).join(' and ');
}

/**
 * Finds the date a post must move to for its body, and the Update sections in `forced`, to satisfy the guards, merging every Update the new date passes.
 * @param post - The post to redate.
 * @param forced - Number of leading Update sections to merge whatever their date.
 * @returns The new date and the sections to merge into the body.
 */
function redate(post: PostTimeline, forced: number): { readonly date: string; readonly merged: readonly UpdateSection[] } {
  let count = forced;
  for (;;) {
    const merged = post.updates.slice(0, count);
    const date = floorOf([...post.body, ...merged.flatMap((update) => update.needs)], post.date);
    const passed = post.updates.findLastIndex((update) => update.latest < date) + 1;
    if (passed <= count) {
      return { date, merged };
    }
    count = passed;
  }
}

function renameAdvice(post: PostTimeline, date: string): string {
  const renamed = post.path.replace(/\d{4}-\d{2}-\d{2}/u, date);

  return `rename to ${renamed}${post.hasFrontDate ? `, set the front matter date to ${date}` : ''} and update relative links to the old name (the URL does not change)`;
}

function shiftPost(post: PostTimeline, forced: number): string {
  const { date, merged } = redate(post, forced);
  const blockers = post.inbound.filter((link) => link.cutoff < date);
  if (blockers.length > 0) {
    return `Redating this post to ${date} is blocked: it would then be later than the link from ${blockers.map((link) => `${link.from} (${link.cutoff})`).join(', ')}`;
  }
  if (date === post.date) {
    return `Candidate: merge ${quoted(merged)} into the body prose; the post date ${post.date} already covers it`;
  }
  const merge = merged.length === 0 ? '' : `merge ${quoted(merged)} into the body prose and `;

  const setters = [...post.body, ...merged.flatMap((update) => update.needs)].filter((need) => need.required === date).map((need) => need.label);
  const why = setters.length === 0 ? '' : ` (the date of ${[...new Set(setters)].join(', ')})`;

  return `Candidate: ${merge}redate this post to ${date}${why}, if the evidence supports that date: ${renameAdvice(post, date)}`;
}

/* The earliest date Update `index` can carry, absorbing each following section that date would pass. */
function redateUpdate(post: PostTimeline, index: number): string | undefined {
  const update = post.updates[index];
  if (update === undefined) {
    return undefined;
  }
  const previous = post.updates[index - 1];
  const floor = latestOf([post.date, previous?.earliest ?? '']);
  let needs = [...update.needs];
  let date = floorOf(needs, floor > update.earliest ? floor : update.earliest);
  const absorbed: UpdateSection[] = [];
  for (const next of post.updates.slice(index + 1)) {
    if (next.latest >= date) {
      break;
    }
    absorbed.push(next);
    needs = [...needs, ...next.needs];
    date = floorOf(needs, date);
  }
  const merge = absorbed.length === 0 ? '' : ` and merge ${quoted(absorbed)} into it`;

  return `Candidate: change "## ${update.heading}" to "${redatedUpdateHeading(update.heading, date)}"${merge}`;
}

/** A citation dated later than the section making it. */
export interface LateCitation {
  /* Index of the citing Update section, or `undefined` for the body. */
  readonly section: number | undefined;
  readonly need: Need;
  /* False when the citation is in front matter and cannot move into a section. */
  readonly movable: boolean;
}

/**
 * Suggests fixes for a link or source dated later than the section citing it.
 * @param post - The citing post.
 * @param citation - Where the citation is and what it cites.
 * @returns One suggestion per way out.
 */
export function suggestForLateCitation(post: PostTimeline, citation: LateCitation): string[] {
  const { movable, need, section } = citation;
  if (section === undefined) {
    const suggestions = [shiftPost(post, 0)];
    if (movable) {
      const existing = post.updates.find((update) => update.earliest >= need.required);
      const last = post.updates.at(-1);
      const heading = existing === undefined ? `a new "${redatedUpdateHeading('', latestOf([need.required, post.date, last?.earliest ?? '']))}" section` : `"## ${existing.heading}"`;
      suggestions.push(`Or move the passage citing ${need.label} into ${heading}, written from that date`);
    }

    return suggestions;
  }
  const own = redateUpdate(post, section);

  return [...(own === undefined ? [] : [own]), `Or merge the Update into the post prose. ${shiftPost(post, section + 1)}`];
}

/**
 * Suggests fixes for an Update heading dated before the post or before the Update above it.
 * @param post - The post holding the heading.
 * @param index - Index of the misdated Update section.
 * @returns One suggestion per way out.
 */
export function suggestForUpdateOrder(post: PostTimeline, index: number): string[] {
  const update = post.updates[index];
  if (update === undefined) {
    return [];
  }
  const own = redateUpdate(post, index);
  const suggestions = own === undefined ? [] : [own];
  if (update.latest < post.date) {
    if (floorOf(update.needs) <= post.date) {
      suggestions.push(`Or merge "## ${update.heading}" into the body prose, which is dated ${post.date}`);
    }
    if (floorOf(post.body) <= update.latest) {
      suggestions.push(`Or, if the evidence supports it, redate this post to ${update.latest}: ${renameAdvice(post, update.latest)}`);
    }
  } else {
    const previous = post.updates[index - 1];
    if (previous !== undefined && floorOf(update.needs) <= previous.earliest) {
      suggestions.push(`Or merge "## ${update.heading}" into "## ${previous.heading}"`);
    }
  }

  return suggestions;
}

/**
 * Suggests moving a linked post earlier, when its own links allow it.
 * @param target - The linked post.
 * @param cutoff - Earliest ISO date of the linking section.
 * @returns The suggestion, or why the target cannot move.
 */
export function suggestEarlierTarget(target: PostTimeline, cutoff: string): string {
  const floor = floorOf(target.body);
  if (floor > cutoff) {
    const blocking = target.body.filter((need) => need.required === floor).map((need) => need.label);

    return `${target.path} cannot move to ${cutoff} or earlier: it cites ${blocking.join(', ')}, dated ${floor}`;
  }

  return `Or, if the evidence supports it, move the linked post to ${cutoff}: ${renameAdvice(target, cutoff)}`;
}
