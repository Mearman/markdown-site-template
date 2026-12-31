import { siteConfig } from '../site.config';

/** The name the site goes by: its heading on the home page, its header on every page and its metadata. */
export const siteName: string = siteConfig.name;

/** The attribute on the home page heading that the header name sits over, as the name of the attribute and as props to spread onto the heading. */
export const heroAttribute = 'data-site-name-hero';
export const heroMarker = { [heroAttribute]: '' } as const;
