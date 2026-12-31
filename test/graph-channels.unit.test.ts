import { expect, it } from 'vitest';

import { channelGap, LEAST_CHANNEL_TRACKS, routeProblemOf } from '../src/lib/graph-drawing';
import { NODE_SIZES } from '../src/lib/graph-label';
import { routeGraph } from '../src/lib/graph-route';
import { GRID_PITCH } from '../src/lib/graph-route-grid';

const sides = 4;
const degree = LEAST_CHANNEL_TRACKS * sides + 1;

it('widens the channels for a citation hub and counts each neighbour once', () => {
  const nodes = Array.from({ length: degree + 1 }, (_, i) => ({ id: String(i), kind: 'post' as const, label: String(i), url: `/posts/${String(i)}/` }));
  const edges = nodes.slice(1).map(({ id }) => ({ from: '0', kind: 'link' as const, to: id }));
  const problem = routeProblemOf({ edges: [...edges, ...edges], nodes, subgraphs: [] });
  expect(problem.candidates[0]?.gap).toBe(channelGap(LEAST_CHANNEL_TRACKS + 1));
  expect(routeProblemOf({ edges: [], nodes, subgraphs: [] }).candidates[0]?.gap).toBe(channelGap(LEAST_CHANNEL_TRACKS));
});

it('routes citations around a page at the top of the drawing', { timeout: 60_000 }, () => {
  /* The bottom and two short sides cannot fit all the citations. The remaining paths must leave through the top and bend round the page. */
  const count = 38;
  const sourceSize = 4;
  const spacing = 6;
  const row = 22;
  const article = { ...NODE_SIZES.page, id: 'article', x: 0, y: 0 };
  const sources = Array.from({ length: count }, (_, index) => ({
    height: sourceSize * GRID_PITCH,
    id: `cite${String(index)}`,
    width: sourceSize * GRID_PITCH,
    x: (index - count / 2) * spacing * GRID_PITCH,
    y: row * GRID_PITCH,
  }));
  const edges = sources.map((source) => ({ from: article.id, to: source.id }));
  const routed = routeGraph([article, ...sources], edges);

  expect(routed.edges).toHaveLength(count);
  expect(routed.edges.some((edge) => edge.points.some((point) => point.y < -article.height / 2))).toBe(true);
});
