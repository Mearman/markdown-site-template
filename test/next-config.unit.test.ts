import { PHASE_DEVELOPMENT_SERVER, PHASE_PRODUCTION_BUILD } from 'next/constants';
import { describe, expect, it } from 'vitest';

import nextConfig from '../next.config';

describe('next.config', () => {
  // README.md is also AGENTS.md and CLAUDE.md, so a block Next.js writes there for AI agents dirties the tracked README on every dev run.
  it('stops next dev writing agent instruction blocks into the README', () => {
    const config = nextConfig(PHASE_DEVELOPMENT_SERVER);

    expect(config.agentRules).toBe(false);
    expect(config.experimental?.agentUpgrade).toBe(false);
  });

  it('builds a static export', () => {
    expect(nextConfig(PHASE_PRODUCTION_BUILD).output).toBe('export');
  });

  // With `output: 'export'` the dev server answers an address missing from `generateStaticParams`, such as an unpublished draft's, with a 500 before the page can answer 404.
  it('leaves the static export out of the dev server, so an address with no page reaches the page and its 404', () => {
    expect(nextConfig(PHASE_DEVELOPMENT_SERVER).output).toBeUndefined();
  });
});
