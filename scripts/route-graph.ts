import { CHANNEL_WIDTHS_TRIED, routeProblemOf, siteRouteStore } from '../src/lib/graph-drawing';
import { routeSite } from '../src/lib/graph-site-route';
import { getSite } from '../src/lib/site';

/* Places and routes the site graph ahead of the Next build and stores the result in the route cache by content hash, so the build only reads it. An unchanged graph is not placed or routed again. */

const graph = getSite().graph;
const REPORT_EVERY = 100;
let layouts = 0;
let reusedLayouts = 0;
let candidates = 0;
let searches = 0;
let hits = 0;
const report = (): void => {
  console.log(`route:graph: ${String(searches)} path searches complete, ${String(hits)} reused`);
};
const store = siteRouteStore((step, reused) => {
  if (step === 'position') {
    layouts += 1;
    reusedLayouts += Number(reused);
  } else if (step === 'layout') {
    candidates += 1;
    console.log(`route:graph: ${reused ? 'reused' : 'refined'} placement ${String(candidates)} of ${String(CHANNEL_WIDTHS_TRIED)}`);
  } else if (step === 'search' || step === 'ray') {
    searches += 1;
    hits += Number(reused);
    if (searches % REPORT_EVERY === 0) {
      report();
    }
  } else if (reused) {
    console.log('route:graph: reused routes for the selected placement');
  } else if (searches % REPORT_EVERY !== 0) {
    report();
  }
});
const problem = routeProblemOf(graph, store);
console.log(`route:graph: reused ${String(reusedLayouts)} of ${String(layouts)} force layouts`);
const { result, reused, bundled = false } = routeSite(graph, problem, store);
if (bundled && searches % REPORT_EVERY !== 0) {
  report();
}
const { crossings, expanded, length, rounds } = result.stats;
const { layout } = result;
const size = `${String(result.nodes.length)} nodes and ${String(problem.edges.length)} edges`;
if (bundled && !reused) {
  console.log(`route:graph: bundled ${size}, ${String(layout.before.crossings)} straight crossings, ${String(crossings)} routed, length ${length.toFixed(0)}`);
} else {
console.log(
  reused
    ? `route:graph: reused the stored drawing of ${size}`
    : `route:graph: placed ${size} (kept gap ${String(layout.gap)} of ${String(layout.candidates)} candidates; straight-line crossings ${String(layout.before.crossings)} to ${String(layout.after.crossings)} in ${String(layout.moves)} moves) and routed them: ${String(crossings)} crossings, length ${length.toFixed(0)}, ${String(expanded)} states expanded over ${String(rounds)} reroute rounds`,
);
}
