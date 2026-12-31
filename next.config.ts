import { createVanillaExtractPlugin } from '@vanilla-extract/next-plugin';
import type { NextConfig } from 'next';
import { PHASE_DEVELOPMENT_SERVER } from 'next/constants';

const withVanillaExtract = createVanillaExtractPlugin();

const sharedConfig: NextConfig = {
  agentRules: false,
  experimental: { agentUpgrade: false },
  images: { unoptimized: true },
  trailingSlash: true,
};

/**
 * The Next.js configuration for one phase. Every phase but the dev server's is a static export. Under `output: 'export'` the dev server throws for an address `generateStaticParams` does not list, before the page renders, so an unpublished draft would be a 500 instead of the page's own 404.
 * @param phase - The phase Next.js is loading the configuration for, one of the `PHASE_` constants of `next/constants`.
 * @returns The configuration.
 */
export default function nextConfig(phase: string): NextConfig {
  return withVanillaExtract(phase === PHASE_DEVELOPMENT_SERVER ? sharedConfig : { ...sharedConfig, output: 'export' });
}
