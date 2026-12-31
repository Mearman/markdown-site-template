import { z } from 'zod';

const asciicastV2 = 2;
const asciicastV3 = 3;
const supportedVersions = [asciicastV2, asciicastV3] as const;
const headerSchema = z.looseObject({
  height: z.number().int().positive().optional(),
  term: z.looseObject({ cols: z.number().int().positive(), rows: z.number().int().positive() }).optional(),
  title: z.string().optional(),
  version: z.literal(supportedVersions),
  width: z.number().int().positive().optional(),
});

const eventSchema = z.tuple([z.number().nonnegative(), z.string(), z.string()]);

export interface CastEvent {
  readonly data: string;
  /* Seconds since the recording began. */
  readonly time: number;
}

export interface Cast {
  /* Output events only, at absolute times. */
  readonly events: readonly CastEvent[];
  readonly title: string | undefined;
  readonly version: (typeof supportedVersions)[number];
}

/**
 * Parses an asciicast recording (asciinema v2 or v3: a JSON header line, then one JSON event per line).
 * @param text - The file text.
 * @returns The output events at absolute times; v2 times are already absolute and v3 times are intervals, summed here. Input, marker and resize events are dropped.
 * @throws Error - when the file is empty, the header is not valid for its version, an event line is malformed, a v2 time goes backwards, or no output event remains.
 */
export function parseCast(text: string): Cast {
  const [first, ...lines] = text.split('\n').filter((line) => line.trim() !== '');
  if (first === undefined) {
    throw new Error('cast file is empty');
  }
  const parsedHeader = headerSchema.safeParse(parseJson(first, 'header'));
  if (!parsedHeader.success) {
    throw new Error(`cast header is not valid (version 2 or 3 expected): ${parsedHeader.error.message}`);
  }
  const header = parsedHeader.data;
  const sized = header.version === 2 ? header.width !== undefined && header.height !== undefined : header.term !== undefined;
  if (!sized) {
    throw new Error(`cast header is not valid: a version ${String(header.version)} recording needs ${header.version === 2 ? 'width and height' : 'term.cols and term.rows'}`);
  }
  const events: CastEvent[] = [];
  let clock = 0;
  lines.forEach((line, index) => {
    /* Line numbers count the header as line 1, over the non-blank lines. */
    const where = `cast line ${String(index + 2)}`;
    const parsed = eventSchema.safeParse(parseJson(line, where));
    if (!parsed.success) {
      throw new Error(`${where} is not an event [time, code, data]: ${parsed.error.message}`);
    }
    const [stamp, code, data] = parsed.data;
    const time = header.version === 2 ? stamp : clock + stamp;
    if (header.version === 2 && time < clock) {
      throw new Error(`${where}: time ${String(time)} is earlier than the previous event`);
    }
    clock = time;
    if (code === 'o') {
      events.push({ data, time });
    }
  });
  if (events.length === 0) {
    throw new Error('cast has no output events');
  }

  return { events, title: header.title, version: header.version };
}

function parseJson(line: string, where: string): unknown {
  try {
    return JSON.parse(line);
  } catch {
    throw new Error(`${where} is not valid JSON`);
  }
}

/* CSI, OSC (BEL or ST terminated) and two-byte escape sequences. */
const escapeCode = 0x1b;
const bellCode = 0x07;
const lastC0 = 0x1f;
const backspace = 0x08;
const verticalTab = 0x0b;
const deleteCode = 0x7f;
const esc = String.fromCodePoint(escapeCode);
const bel = String.fromCodePoint(bellCode);
const escapes = new RegExp(`${esc}(?:\\[[0-?]*[ -/]*[@-~]|\\][^${bel}${esc}]*(?:${bel}|${esc}\\\\)|[@-Z\\\\-_])`, 'gu');
/* Every control character except tab and line feed. */
const controls = new RegExp(`[${String.fromCodePoint(0)}-${String.fromCodePoint(backspace)}${String.fromCodePoint(verticalTab)}-${String.fromCodePoint(lastC0)}${String.fromCodePoint(deleteCode)}]`, 'gu');

/**
 * The text a recording's output shows once styling and cursor control are removed: escape sequences are dropped, CRLF becomes a line feed and a lone carriage return or other control character is removed. Colours and cursor movement are not emulated.
 * @param data - Raw terminal output.
 * @returns Plain text.
 */
export function castPlainText(data: string): string {
  return data.replaceAll(escapes, '').replaceAll('\r\n', '\n').replaceAll(controls, '');
}

const hashBase = 31;
const hashBits = 32;
const hashModulus = 2 ** hashBits;
const hashSeed = 7;

/* A stable number derived from the recording, so its caption id is the same in every build. */
function hash(text: string): number {
  let total = hashSeed;
  for (let index = 0; index < text.length; index += 1) {
    total = (total * hashBase + text.charCodeAt(index)) % hashModulus;
  }

  return total;
}

function escapeHtml(text: string): string {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
}

/** Idle gaps longer than this many seconds are shortened in playback, so a recording that waits does not stall the reader. */
export const maxIdleSeconds = 2;

/**
 * The figure for a recording: the whole transcript as preformatted text (the text alternative, and all that shows without scripts), the timeline as inert JSON, and a caption. `castPlayerScript` adds the play control.
 * @param cast - A parsed recording.
 * @param title - The accessible title; also the caption.
 * @returns A `<figure class="cast">` element.
 * @throws Error - when the title is empty.
 */
export function castFigureHtml(cast: Cast, title: string): string {
  if (title.trim() === '') {
    throw new Error('a cast needs a title');
  }
  const timeline = cast.events.map((event) => [event.time, castPlainText(event.data)] as const).filter(([, text]) => text !== '');
  const transcript = timeline.map(([, text]) => text).join('');
  /* Names the transcript region by its caption; derived from the content so two different recordings on one page get different ids. */
  const id = `cast-${String(hash(JSON.stringify(timeline)))}`;
  /* `<` is escaped inside the JSON so the data can never end its own script element. */
  const json = JSON.stringify(timeline).replaceAll('<', '\\u003c');

  return `<figure class="cast"><pre class="cast-screen" role="region" tabindex="0" aria-labelledby="${id}">${escapeHtml(transcript)}</pre><script type="application/json" class="cast-timeline">${json}</script><figcaption id="${id}">${escapeHtml(title)}</figcaption></figure>`;
}
