import { describe, expect, it } from 'vitest';

import { checkDescription, checkSubject, maxAddressLength, proposeSlug } from '../src/lib/quality/check';
import type { RuleId, Subject } from '../src/lib/quality/check';
import { slugSegment } from '../src/lib/paths';
import { maxPinnedTitleLines } from '../src/lib/pinned-title';
import { pinnedTitleLines } from '../src/lib/quality/title-lines';

const prefix = 'https://example.com/posts/';

function subject(slug: string, title: string, body = `# ${title}\n\nBody.\n`): Subject {
  return { address: `${prefix}${slug}/`, body, slug, title };
}

function rules(input: Subject): readonly RuleId[] {
  return checkSubject(input).map((violation) => violation.rule);
}

const ellipsis = '\u2026';

/* A title one line over what the pinned title on a phone may take, and one that takes exactly that many lines; the test below holds them to it. */
const overLines = 'Wayback Machine as an MCP server: archived pages, captures, diffs and replays';
const atLines = 'Wayback Machine as an MCP server: archived pages, captures and diffs';

/* A slug and title that break no rule, which every failing case below changes in one respect. */
const goodSlug = 'wayback-machine-mcp-server';
const goodTitle = 'Wayback Machine as an MCP server';

describe('a good slug and title', () => {
  it('break no rule', () => {
    expect(rules(subject(goodSlug, goodTitle))).toEqual([]);
  });
});

/* For every rule, inputs that break it and nearby inputs that do not. Each failing input breaks only the rule named, so a test fails when that rule stops firing or starts firing on its neighbours. */
const cases: readonly { readonly rule: RuleId; readonly fail: readonly Subject[]; readonly pass: readonly Subject[] }[] = [
  {
    fail: [subject('wayback-machine-as-an-mcp-server-for-archived-pages-and-their-captures', 'Wayback Machine as an MCP server for archived pages and their captures')],
    pass: [subject('a'.repeat(maxAddressLength - prefix.length - 'b-/'.length).concat('-b'), `${'a'.repeat(maxAddressLength - prefix.length - 'b-/'.length)} b machine`)],
    rule: 'slug-length',
  },
  {
    fail: [subject('wayback', 'Wayback Machine as an MCP server'), subject('the-wayback', 'The Wayback Machine as an MCP server')],
    pass: [subject('wayback-machine', 'Wayback Machine as an MCP server')],
    rule: 'slug-too-short',
  },
  {
    fail: [subject('wayback-machine-mcp-server-and', 'Wayback Machine as an MCP server and'), subject('wayback-machine-as-an', 'Wayback Machine as an')],
    pass: [subject('wayback-machine-mcp', 'Wayback Machine as an MCP server')],
    rule: 'slug-trailing-stop-word',
  },
  {
    fail: [subject('wayback-machine-machine-mcp', 'Wayback Machine as an MCP server')],
    pass: [subject('peer-to-peer-roadmap', 'A peer-to-peer roadmap'), subject('claim-by-claim-checks', 'Checks claim by claim')],
    rule: 'slug-doubled-word',
  },
  {
    fail: [subject('wayback-machine-mcp-post', 'Wayback Machine MCP post: what it does'), subject('draft-wayback-machine', 'Draft Wayback Machine notes')],
    pass: [subject('wayback-machine-mcp-poster', 'Wayback Machine MCP poster')],
    rule: 'slug-kind-word',
  },
  {
    fail: [subject('2024-05-wayback-machine', '2024 05 Wayback Machine as a server')],
    pass: [subject('vite-8-rolldown', 'Vite 8 hardcodes Rolldown'), subject('a-2024-machine-retrospective', 'A 2024 machine retrospective')],
    rule: 'slug-date',
  },
  {
    fail: [subject('wayback-machine-mcp-servers', 'Wayback Machine as an MCP server'), subject('a-gateway-anthropic-s-api', "A gateway for Anthropic's API")],
    pass: [subject('a-gateway-anthropics-api', "A gateway for Anthropic's API"), subject('cafe-menus-parsed', 'Caf\u00E9 menus parsed')],
    rule: 'slug-not-in-title',
  },
  {
    fail: [subject('replaying-captured-pages', 'Archive server: replaying captured pages from the Wayback Machine')],
    pass: [subject('archive-server-replaying', 'Archive server: replaying captured pages from the Wayback Machine'), subject('replaying-captured-pages', 'Replaying captured pages: an archive server')],
    rule: 'slug-misses-subject',
  },
  {
    fail: [subject(goodSlug, goodTitle, 'Body.\n'), subject(goodSlug, goodTitle, '# Wayback machine as an MCP server\n'), subject(goodSlug, goodTitle, '')],
    pass: [subject(goodSlug, goodTitle, `\n\n# ${goodTitle}\n`)],
    rule: 'title-heading',
  },
  {
    fail: [subject('wayback-machine-mcp-server', 'Wayback Machine as an MCP server for every archived page and capture')],
    pass: [subject('wayback-machine-mcp-server', 'Wayback Machine as an MCP server: every archived page and capture'), subject('does-wayback-machine-mcp-server-work', 'Does the Wayback Machine work as an MCP server in practice? A with-and-without trial')],
    rule: 'title-head-length',
  },
  {
    fail: [subject('wayback-machine-mcp-server', overLines), subject('wayback-machine-mcp-server', 'Wayback Machine as an MCP server \u{1F600}')],
    pass: [subject('wayback-machine-mcp-server', atLines)],
    rule: 'title-length',
  },
  {
    fail: [subject('wayback-machine-mcp-server', 'Wayback'), subject('wayback-machine-mcp-server', 'The Wayback')],
    pass: [subject('wayback-machine-mcp-server', 'Wayback Machine')],
    rule: 'title-too-short',
  },
  {
    fail: [subject('wayback-machine-mcp-server', 'Thoughts on Wayback Machine MCP server'), subject('wayback-machine-mcp-server', 'An introduction to the Wayback Machine MCP server'), subject('wayback-machine-mcp-server', 'Notes on Wayback Machine MCP server')],
    pass: [subject('wayback-machine-mcp-server', 'Wayback Machine MCP server notes on the protocol')],
    rule: 'title-vague-opener',
  },
  {
    fail: [subject('wayback-machine-mcp-server', 'Wayback Machine MCP server'), subject('agent-sandboxes', 'Agent sandboxes')],
    pass: [subject('wayback-machine-mcp-server', 'Wayback Machine as an MCP server'), subject('wayback-machine-mcp-server', 'Serving the Wayback Machine over MCP'), subject('wayback-machine-mcp-server', 'Wayback Machine MCP server: a review'), subject('wayback-machine-mcp-server', 'Wayback Machine MCP server 2')],
    rule: 'title-bare-label',
  },
  {
    fail: [subject('mechanisation-mind', 'Mechanisation of the Mind'), subject('wayback-machine-mcp-server', 'Wayback Machine As An Mcp Server')],
    pass: [subject('mechanisation-mind', 'Mechanisation of the mind'), subject('wayback-machine-mcp-server', 'Wayback Machine as an MCP server'), subject('github-app-tokens-ci', 'GitHub App tokens for CI')],
    rule: 'title-case',
  },
  {
    fail: [subject('wayback-machine-mcp-server', 'WAYBACK MACHINE as AN MCP SERVER')],
    pass: [subject('wayback-machine-mcp-server', 'Wayback Machine as an MCP server for the CLI')],
    rule: 'title-shouting',
  },
  {
    fail: [subject(goodSlug, `${goodTitle}.`), subject(goodSlug, `${goodTitle}:`), subject(goodSlug, `${goodTitle} -`), subject(goodSlug, `${goodTitle}!`), subject(goodSlug, `${goodTitle}${ellipsis}`)],
    pass: [subject('could-wayback-machine-mcp-server', 'Could the Wayback Machine be an MCP server?'), subject(goodSlug, 'Wayback Machine as an MCP server (beta)')],
    rule: 'title-trailing-punctuation',
  },
  {
    fail: [subject('wayback-machine-mcp-server', 'Wayback Machine as an an MCP server')],
    pass: [subject('claim-by-claim-checks', 'Checks claim by claim'), subject('git-revert-broke-git', 'A git revert that broke git')],
    rule: 'title-doubled-word',
  },
];

describe.each(cases)('$rule', ({ fail, pass, rule }) => {
  it.each(fail.map((input) => [input.slug, input.title, input] as const))('flags %s / %s', (_slug, _title, input) => {
    const found = checkSubject(input).find((violation) => violation.rule === rule);

    expect(found).toBeDefined();
    expect(found?.message.length).toBeGreaterThan(0);
  });

  it.each(pass.map((input) => [input.slug, input.title, input] as const))('accepts %s / %s', (_slug, _title, input) => {
    expect(rules(input)).not.toContain(rule);
  });
});

describe('the title-length fixtures', () => {
  it('sit either side of the pinned title limit', () => {
    expect(pinnedTitleLines(overLines)).toBe(maxPinnedTitleLines + 1);
    expect(pinnedTitleLines(atLines)).toBe(maxPinnedTitleLines);
  });
});

describe('the rule table', () => {
  it('covers every rule the checker has', () => {
    const covered = new Set(cases.map((entry) => entry.rule));
    const fired = new Set(cases.flatMap((entry) => entry.fail.flatMap((input) => rules(input))));

    expect([...fired].filter((rule) => !covered.has(rule))).toEqual([]);
  });
});

describe('proposeSlug', () => {
  it.each([
    ['Wayback Machine as an MCP server', 'wayback-machine-as-an-mcp-server'],
    ['A gateway that speaks Anthropic\'s Messages API to any provider', 'gateway-speaks-anthropics-messages-api-provider'],
    ['Garden paths only: removing every side gate from a garden', 'garden-paths-only'],
    ['Running a small weather-station logger with no cloud: an offline board', 'running-small-weather-station-logger-with-no-cloud'],
    ['Marginalia: condensing a lengthy meeting transcript into its own shorthand', 'marginalia-condensing-lengthy-meeting-transcript'],
    ['Translating a Chinese codebase to English one file per agent', 'translating-chinese-codebase-english-one-file-agent'],
    ['Checking an AI-written synthesis claim by claim: did the sources say it?', 'checking-an-ai-written-synthesis-claim-by-claim'],
    ['Agents agents everywhere', 'agents-everywhere'],
  ])('%s -> %s', (title, slug) => {
    expect(proposeSlug(title, prefix)).toBe(slug);
  });

  it('proposes a slug that passes the slug rules for each title above', () => {
    for (const title of ['Wayback Machine as an MCP server', 'Garden paths only: removing every side gate from a garden', 'Running a small weather-station logger with no cloud: an offline board', 'Marginalia: condensing a lengthy meeting transcript into its own shorthand']) {
      const slug = proposeSlug(title, prefix);

      expect(checkSubject(subject(slug, title)).filter((violation) => violation.rule.startsWith('slug-')), title).toEqual([]);
    }
  });
});

/* The Park-Miller minimal standard generator, seeded, so the property runs are the same on every machine and a failure can be replayed from its seed. */
const parkMillerModulus = 2_147_483_647;
const parkMillerMultiplier = 48_271;

function generator(seed: number): () => number {
  let state = seed;

  return () => {
    state = (state * parkMillerMultiplier) % parkMillerModulus;

    return state / parkMillerModulus;
  };
}

/* Longer than any limit, so a run meets text past every threshold. */
const longPieceLength = 500;

/* Pieces that stress the text handling: ASCII words and punctuation, combining marks, right-to-left text, emoji with joiners, lone surrogates, white space of every kind and markdown. */
const pieces: readonly string[] = ['a', 'the', 'Wayback', 'MCP', 'server', ':', '?', '.', '-', ' ', '\t', '\n', '# ', "'", '\u2019', 'e\u0301', '\u05E9\u05DC\u05D5\u05DD', '\u0645\u0631\u062D\u0628\u0627', '\u{1F469}\u200D\u{1F4BB}', '\u{1F600}', '\uD800', '\u00A0', '2024-05', '100%', 'x'.repeat(longPieceLength)];
const propertyRuns = 500;
const longestPieceCount = 40;
/* Each run builds its own random texts and checks them, so a property test's time budget grows with the run count. The margin per run covers a machine that is busy with other work. */
const millisecondsPerRun = 60;
const propertyTimeout = propertyRuns * millisecondsPerRun;

function randomText(next: () => number): string {
  const count = Math.floor(next() * longestPieceCount);

  return Array.from({ length: count }, () => pieces[Math.floor(next() * pieces.length)] ?? '').join('');
}

describe('totality and determinism', () => {
  it('never throws on any text, and gives the same answer twice', () => {
    const next = generator(1);
    for (let run = 0; run < propertyRuns; run += 1) {
      const input = { address: `${prefix}${randomText(next)}/`, body: randomText(next), slug: randomText(next), title: randomText(next) };
      const first = checkSubject(input);

      expect(checkSubject(input)).toEqual(first);
      for (const violation of first) {
        expect(violation.message.length, JSON.stringify(input)).toBeGreaterThan(0);
      }
    }
  }, propertyTimeout);

  it('proposes, for any title, a slug that is empty or a valid URL segment that fits the address and ends on a content word', () => {
    const next = generator(2);
    for (let run = 0; run < propertyRuns; run += 1) {
      const title = randomText(next);
      const slug = proposeSlug(title, prefix);
      if (slug === '') {
        continue;
      }

      expect(slug, title).toMatch(slugSegment);
      expect(`${prefix}${slug}/`.length, title).toBeLessThanOrEqual(maxAddressLength);
      expect(checkSubject(subject(slug, title)).map((violation) => violation.rule), title).not.toContain('slug-trailing-stop-word');
    }
  }, propertyTimeout);

  it('handles the empty string everywhere', () => {
    expect(() => checkSubject({ address: '', body: '', slug: '', title: '' })).not.toThrow();
    expect(proposeSlug('', prefix)).toBe('');
  });
});

describe('a subtitle that repeats the title', () => {
  const title = 'When code stops being the hard part: why theory matters more';

  it.each([
    ['opens with the head of the title', title, 'When code stops being the hard part, theory is what is left.'],
    ['is the title', 'Rapid prototyping and 3D printing', 'Rapid prototyping and 3D printing.'],
    ['holds a short head whole', 'Golden tests are: debt', 'Golden tests are expensive to keep.'],
    ['repeats a long run from inside the title', 'Fewer crossings in a three-band relationship graph', 'Skip edges spoiled ordering in a three-band relationship graph.'],
    ['says nothing the title does not', 'Rust', 'Rust.'],
  ])('is flagged when it %s', (_case, heading, description) => {
    expect(checkDescription(heading, description).map((violation) => violation.rule)).toEqual(['description-repeats-title']);
  });

  it.each([
    ['adds what the title leaves out', title, 'Coding agents make typing cheap, so specifications and release pipelines carry the work.'],
    ['names a two-word subject', 'Coding agents', 'Working with AI coding agents and the guardrails around them.'],
    ['shares only function words', 'What is left of the craft', 'A look at what is left of typing.'],
  ])('is not flagged when it %s', (_case, heading, description) => {
    expect(checkDescription(heading, description)).toEqual([]);
  });
});
