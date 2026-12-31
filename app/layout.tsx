import { MantineProvider, mantineHtmlProps } from '@mantine/core';
import type { Metadata, Viewport } from 'next';
import localFont from 'next/font/local';
import type { ReactElement, ReactNode } from 'react';

import { theme } from '../src/styles/mantine-theme';
import { Nav } from '../src/components/Nav';
import { Search } from '../src/components/Search';
import { ServiceWorker } from '../src/components/ServiceWorker';
import { SiteNavbar } from '../src/components/SiteNavbar';
import { SiteShell } from '../src/components/SiteShell';
import { ThemeToggle } from '../src/components/ThemeToggle';
import { siteOrigin } from '../src/lib/analyse';
import { getSite } from '../src/lib/site';
import { siteName } from '../src/lib/site-name';
import { tagEntries, topicEntries } from '../src/lib/sidebar';
import { themeScript } from '../src/lib/theme-mode';
import { tokens } from '../src/styles/tokens';
import { accent, content, headerContent, headerName } from '../src/styles/layout.css';
import '@mantine/core/styles.css';
import 'katex/dist/katex.min.css';
import '../src/styles/theme.css';
import '../src/styles/cast.css';
import '../src/styles/chart.css';
import '../src/styles/diagram.css';
import '../src/styles/model.css';
import '../src/styles/video.css';
import '../src/styles/view-transition.css';

/* The typeface the site uses, light weight, exposed as a variable the Mantine theme reads. */
const ubuntu = localFont({
  src: [
    { path: '../node_modules/@fontsource/ubuntu/files/ubuntu-latin-300-normal.woff2', weight: '300' },
    { path: '../node_modules/@fontsource/ubuntu/files/ubuntu-latin-700-normal.woff2', weight: '700' },
  ],
  variable: '--font-ubuntu',
});

export const metadata: Metadata = {
  description: siteName,
  metadataBase: new URL(siteOrigin),
  title: siteName,
};

export const viewport: Viewport = {
  themeColor: [
    { color: tokens.light.background, media: '(prefers-color-scheme: light)' },
    { color: tokens.dark.background, media: '(prefers-color-scheme: dark)' },
  ],
};

export default function RootLayout({ children }: { children: ReactNode }): ReactElement {
  const site = getSite();

  return (
    <html className={ubuntu.variable} lang="en-GB" {...mantineHtmlProps}>
      <head>
        {/* A link of its own: `metadata.icons` would replace the link Next.js writes for `app/icon.svg`. */}
        <link href="/icons/apple-touch-icon.png" rel="apple-touch-icon" />
        {/* Sets the stored theme on the root element before the first paint, so a page never shows the wrong theme and then switches. */}
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body>
        <ServiceWorker />
        <MantineProvider defaultColorScheme="auto" theme={theme}>
          <SiteShell
            headerContent={
              <div className={headerContent}>
                <a className={headerName} href="/">
                  {siteName}
                  <span className={accent}>.</span>
                </a>
                <Search />
                <ThemeToggle />
              </div>
            }
            narrowNav={<Nav tags={tagEntries(site.tags)} topics={topicEntries(site.topics, site.model.topics)} />}
            navbar={<SiteNavbar tags={tagEntries(site.tags)} topics={topicEntries(site.topics, site.model.topics)} />}
          >
            <main className={content}>{children}</main>
          </SiteShell>
        </MantineProvider>
      </body>
    </html>
  );
}
