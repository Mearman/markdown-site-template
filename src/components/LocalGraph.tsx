import type { JSX } from 'react';

import { graphDrawing } from '../lib/graph-drawing';
import type { Graph } from '../lib/graph';
import { localGraphCaption, localGraphPanel, localGraphScroller, localGraphSurface } from '../styles/local-graph.css';

import { GraphMarks } from './GraphMarks';

interface LocalGraphProps {
  /* The page's node id in the site graph. */
  readonly centre: string;
  /* The page's neighbourhood from `localGraph`. */
  readonly graph: Graph;
}

/* Id of the caption, which names the drawing for assistive technology. */
const captionId = 'local-graph-caption';

/**
 * The page's neighbourhood in the site graph, laid out at build time by the same force layout and drawn with the same marks as the site map, and rendered on the server: the drawing is plain SVG links with no script behind it, so it works with scripts off. It is not the only way to a neighbour, since the article's prose links out, the tag line names its topics, tags and repositories and the backlinks list names what links in; it is kept out of the search index, since its labels are other pages' titles.
 * @param props - The page's node id and its neighbourhood.
 * @returns The panel.
 */
export function LocalGraph(props: LocalGraphProps): JSX.Element {
  const { edges, height, nodes, subgraphs, width } = graphDrawing(props.graph);

  return (
    <figure className={localGraphPanel} data-local-graph="" data-pagefind-ignore="">
      <figcaption className={localGraphCaption} id={captionId}>
        Pages, topics, tags and repositories this page links to or is linked from
      </figcaption>
      <div className={localGraphScroller}>
        <svg aria-labelledby={captionId} className={localGraphSurface} height={height} role="group" viewBox={`0 0 ${String(width)} ${String(height)}`} width={width}>
          <GraphMarks current={props.centre} edges={edges} interaction={undefined} nodes={nodes} onNodeClick={undefined} subgraphs={subgraphs} />
        </svg>
      </div>
    </figure>
  );
}
