import type { Metadata } from 'next';
import type { ReactElement } from 'react';

import { plainMetadata } from '../../src/lib/metadata';

export const metadata: Metadata = plainMetadata({ description: 'Shown when a page cannot be reached without a connection.', index: false, title: 'Offline', url: '/offline/' });

export default function Page(): ReactElement {
  return (
    <>
      <h1>Offline</h1>
      <p>This page is not saved on this device. Reconnect and reload, or go back to a page you have already visited.</p>
    </>
  );
}
