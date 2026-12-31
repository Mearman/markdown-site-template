import type { GraphNode } from './graph';
import { FEATURE } from './graph-bodies';
import type { NodeKind } from './graph-kinds';
import { GRID_PITCH } from './graph-route-grid';
import { LABEL_SIZE, LINE_HEIGHT } from './graph-typography';
import { fallbackAdvanceEm, graphemesOf, ubuntuTextWidth } from './ubuntu';

type Label = Pick<GraphNode, 'id' | 'kind' | 'label'>;
interface Size {
  readonly height: number;
  readonly width: number;
}

/* Half a box must be a whole number of pitches so every side lands on the routing grid. */
const HALF = 2;
export const SIZE_STEP = HALF * GRID_PITCH;

/** Fixed body sizes in drawing units. The post perimeter has 100 usable ports for links to other nodes. */
export const NODE_SIZES: Readonly<Record<NodeKind, Size>> = {
  external: { height: 112, width: 252 },
  ghost: { height: 56, width: 168 },
  page: { height: 84, width: 336 },
  post: { height: 112, width: 616 },
  repo: { height: 56, width: 140 },
  tag: { height: 56, width: 140 },
  topic: { height: 56, width: 196 },
};

export const NODE_MIN_HEIGHT = Math.min(...Object.values(NODE_SIZES).map(({ height }) => height));

/** Padding beyond the outline's feature on each side of the label, in drawing units. */
export const LABEL_INSET = 6;
const LABEL_MARGIN = 7;

/**
 * Measure at the single graph type size. Reserve extra space for glyphs drawn in a fallback face.
 * @param text - A run of text on one line.
 * @returns The advance in drawing units.
 */
export function textWidth(text: string): number {
  return ubuntuTextWidth(text, LABEL_SIZE, fallbackAdvanceEm);
}

/* Prefer path separators to splitting a word. Even an unbroken URL may wrap, but never in the middle of a grapheme. */
function pieces(word: string, limit: number): readonly string[] {
  return word.split(/(?<=[/\-._])/u).flatMap((part) => {
    if (textWidth(part) <= limit) {
      return [part];
    }
    const chunks: string[] = [];
    let run = '';
    for (const glyph of graphemesOf(part)) {
      if (run !== '' && textWidth(run + glyph) > limit) {
        chunks.push(run);
        run = '';
      }
      run += glyph;
    }

    return [...chunks, run];
  });
}

/* A node is measured before placement and again when its marks are made.
   Keep the result only for the lifetime of this graph. */
const measured = new WeakMap<Label, { readonly kind: NodeKind; readonly label: string; readonly lines: readonly string[] }>();

/**
 * Wrap the full label and reject overflow before any geometry is reused.
 * @param node - The node whose title must fit.
 * @returns Every line in order, without ellipsis or resizing.
 */
export function labelLines(node: Label): readonly string[] {
  const previous = measured.get(node);
  if (previous?.kind === node.kind && previous.label === node.label) {
    return previous.lines;
  }
  const { height, width } = NODE_SIZES[node.kind];
  const limit = width - HALF * (FEATURE + LABEL_INSET);
  const maxLines = Math.floor((height - HALF * LABEL_MARGIN) / LINE_HEIGHT);
  const lines: string[] = [];
  let line = '';
  for (const word of node.label.split(' ')) {
    const parts = textWidth(word) > limit ? pieces(word, limit) : [word];
    parts.forEach((part, index) => {
      const joiner = line === '' || index > 0 ? '' : ' ';
      const joined = `${line}${joiner}${part}`;
      if (line !== '' && textWidth(joined) > limit) {
        lines.push(line);
        line = part;
      } else {
        line = joined;
      }
    });
  }
  lines.push(line);
  if (lines.length > maxLines || lines.some((part) => textWidth(part) > limit)) {
    const source = node.kind === 'external' ? 'the title or title-short in data/references.json' : 'the source title';
    throw new Error(`Graph title too long for ${node.id}: "${node.label}" needs ${String(lines.length)} lines, but a ${node.kind} node fits ${String(maxLines)} at ${String(LABEL_SIZE)}px. Edit ${source} or revise NODE_SIZES for the whole kind.`);
  }

  measured.set(node, { kind: node.kind, label: node.label, lines });

  return lines;
}

/**
 * Check a node before any cached geometry is reused. Each edge needs a distinct non-corner point on the perimeter.
 * @param node - The node with its full label.
 * @param degree - The number of distinct neighbours.
 * @returns The fixed dimensions shared by the kind across all drawings.
 */
export function nodeSize(node: Label, degree: number): Size {
  labelLines(node);
  const size = NODE_SIZES[node.kind];
  const ports = HALF * (size.width / GRID_PITCH - 1 + (size.height / GRID_PITCH - 1));
  if (degree > ports) {
    throw new Error(`Graph node ${node.id} needs ${String(degree)} ports, but a ${node.kind} node has ${String(ports)}. Revise NODE_SIZES for the whole kind.`);
  }

  return size;
}
