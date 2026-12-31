import type { MetadataRoute } from 'next';

import { siteConfig } from '../src/site.config';
import { appIcons } from '../src/lib/app-icons';
import { siteName } from '../src/lib/site-name';
import { tokens } from '../src/styles/tokens';

export const dynamic = 'force-static';

export default function manifest(): MetadataRoute.Manifest {
  return {
    background_color: tokens.light.background,
    description: siteName,
    display: 'standalone',
    icons: appIcons.filter((icon) => icon.purpose !== undefined).map(({ name, purpose, size }) => ({ purpose, sizes: `${size.toString()}x${size.toString()}`, src: `/icons/${name}`, type: 'image/png' })),
    id: '/',
    lang: 'en-GB',
    name: siteName,
    scope: '/',
    short_name: siteConfig.shortName,
    start_url: '/',
    theme_color: tokens.light.background,
  };
}
