import type { Metadata } from 'next';
import type { ReactElement } from 'react';

import { SearchPage } from '../../src/components/SearchPage';
import { plainMetadata } from '../../src/lib/metadata';

export const metadata: Metadata = plainMetadata({ description: 'Search the text of every published page on the site.', index: false, title: 'Search', url: '/search/' });

export default function Page(): ReactElement {
  return <SearchPage />;
}
