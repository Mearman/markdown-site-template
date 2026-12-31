import { describe, expect, it } from 'vitest';

import { FEATURE } from '../src/lib/graph-bodies';
import { NODE_KINDS } from '../src/lib/graph-kinds';
import { LABEL_INSET, NODE_SIZES, SIZE_STEP, labelLines, nodeSize, textWidth } from '../src/lib/graph-label';
import { GRID_PITCH } from '../src/lib/graph-route-grid';
import { LINE_HEIGHT } from '../src/lib/graph-typography';

const unspaced = (text: string): string => text.replaceAll(/\s/gu, '');
const HALF = 2;
const external = (label: string) => ({ id: 'external:https://example.org/test', kind: 'external' as const, label });
const widthOf = (width: number) => width - HALF * (FEATURE + LABEL_INSET);

/* Titles of every shape the site's graph holds: short, long, a path with slashes, a URL-like run with no space, one word longer than a line. */
const titles = [
  'Rust',
  'Software Testing',
  'Neither computer science nor software engineering: how ROI-led degrees lost both',
  'Shadbolt Review of Computer Sciences Degree Accreditation and Graduate Employability',
  'octocat/typecheck-filtered-and-related-tooling',
  'TempleOS/Doc/Charter.DD',
  'rust-lang/rust/blob/master/src/doc/rustc-dev-guide/src/building/suggested.md',
  'Supercalifragilisticexpialidociousandthensomemorelettersbeyondanyline',
];

describe('labelLines', () => {
  it('draws every character of the title but the spaces it breaks at, in order, with no ellipsis', () => {
    for (const title of titles) {
      const lines = labelLines(external(title));

      expect(lines.length, title).toBeGreaterThan(0);
      expect(unspaced(lines.join('')), title).toBe(unspaced(title));
      expect(lines.join(' '), title).not.toMatch(/…/u);
    }
  });

  it('keeps every line within the width a body gives its label', () => {
    for (const title of titles) {
      for (const line of labelLines(external(title))) {
        expect(textWidth(line), line).toBeLessThanOrEqual(widthOf(NODE_SIZES.external.width));
      }
    }
  });

  it('draws a title that fits on one line whole', () => {
    expect(labelLines(external('Software Testing'))).toEqual(['Software Testing']);
  });

  it('reuses measured lines until the title or kind changes', () => {
    const item: { id: string; kind: 'external' | 'tag'; label: string } = external('Small');
    const lines = labelLines(item);
    expect(labelLines(item)).toBe(lines);
    item.label = 'Changed';
    const changed = labelLines(item);
    expect(changed).toEqual(['Changed']);
    item.kind = 'tag';
    expect(labelLines(item)).not.toBe(changed);
    item.label = 'An unusually lengthy title '.repeat(LINE_HEIGHT);
    expect(() => nodeSize(item, 1)).toThrow(/too long/u);
  });

  it('breaks between words where it can', () => {
    for (const line of labelLines(external(titles[2] ?? ''))) {
      expect(line, line).toBe(line.trim());
    }
    expect(labelLines(external(titles[2] ?? '')).join(' ')).toBe(titles[2]);
  });
  it('keeps combining marks and joined emoji together when wrapping an unbroken title', () => {
    const unit = 'a\u0301👩‍💻';
    const count = 12;
    const label = unit.repeat(count);
    const lines = labelLines(external(label));
    expect(lines.length).toBeGreaterThan(1);
    expect(lines.join('')).toBe(label);
    expect(lines.every((line) => /^(?:a\u0301|👩‍💻)+$/u.test(line))).toBe(true);
  });

  it('reports the source URL and the full offending label so a fetched title can be corrected by hand', () => {
    const label = 'An unusually lengthy title '.repeat(LINE_HEIGHT);
    const node = external(label);
    const check = () => nodeSize(node, 1);
    expect(check).toThrow(node.id);
    expect(check).toThrow(label);
    expect(check).toThrow('data/references.json');
  });
});

describe.each(NODE_KINDS)('fixed %s nodes', (kind) => {
  const node = { id: `${kind}:one`, kind, label: 'A' };
  const { height, width } = NODE_SIZES[kind];
  const ports = HALF * ((width + height) / GRID_PITCH - HALF);

  it('uses one size on the grid from an isolated node through to the last available port', () => {
    expect(width % SIZE_STEP).toBe(0);
    expect(height % SIZE_STEP).toBe(0);
    expect(nodeSize(node, 0)).toEqual(nodeSize({ ...node, label: 'A longer title that wraps on small nodes' }, ports));
    expect(() => nodeSize(node, ports + 1)).toThrow(/needs \d+ ports/u);
  });

  it('fits the last whole line and rejects one character beyond it without growing the box', () => {
    const maxLines = height / LINE_HEIGHT - 1;
    /* Kerning can change the width of consecutive Ws. Measure the run as drawn. */
    let chars = 1;
    while (textWidth('W'.repeat(chars + 1)) <= widthOf(width)) {
      chars += 1;
    }
    const label = 'W'.repeat(chars * maxLines);
    expect(labelLines({ ...node, label })).toEqual(Array.from({ length: maxLines }, () => 'W'.repeat(chars)));
    expect(() => nodeSize({ ...node, label: `${label}W` }, 0)).toThrow(/Graph title too long.+needs \d+ lines/u);
  });
});
