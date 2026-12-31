import { Anchor, Button, Text, TextInput, Title } from '@mantine/core';
import type { Metadata } from 'next';
import type { ReactElement } from 'react';

import { searchRedirectScript } from '../src/lib/search-path';
import { column, searchForm, title } from '../src/styles/layout.css';

export const metadata: Metadata = { robots: { follow: false, index: false }, title: 'Page not found' };

/**
 * The page served for an address nothing is at. With scripts it sends the browser straight to the search page for what the address says; without them it reads as a message, a link to the search page and a plain form that submits to it.
 * @returns The page.
 */
export default function NotFound(): ReactElement {
  return (
    <div className={column}>
      <script dangerouslySetInnerHTML={{ __html: searchRedirectScript }} />
      <Title className={title} order={1}>Page not found</Title>
      <Text my="md">
        Nothing is at this address. <Anchor href="/search/">Search the site</Anchor> or go <Anchor href="/">back to the home page</Anchor>.
      </Text>
      <form action="/search/" className={searchForm} method="get" role="search">
        <TextInput aria-label="Search the site" flex={1} name="q" placeholder="Search" type="search" />
        <Button type="submit">Search</Button>
      </form>
    </div>
  );
}
