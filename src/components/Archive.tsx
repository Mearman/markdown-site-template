import { Anchor, Group, List, ListItem, Text, Title } from '@mantine/core';
import type { ReactElement } from 'react';

import type { Period } from '../lib/archive';
import { column, stickyTitle } from '../styles/layout.css';

interface ArchiveProps {
  readonly archive: ReadonlyMap<string, Period>;
  readonly period: Period;
}

/**
 * A year, month or day: its posts, the periods below it that have posts, and the way to its parent and to the previous and next period of the same size.
 * @param props - The period shown and every period by site path, which names the periods it links to.
 * @returns The page.
 */
export function Archive(props: ArchiveProps): ReactElement {
  const { archive, period } = props;
  const link = (url: string): ReactElement => <Anchor href={url}>{archive.get(url)?.label ?? url}</Anchor>;
  const parent = period.parent;
  const around = [
    period.previous === undefined ? null : <Text component="span" key="previous">Previous: {link(period.previous)}</Text>,
    parent === undefined ? null : <Text component="span" key="parent">Up: {link(parent)}</Text>,
    period.next === undefined ? null : <Text component="span" key="next">Next: {link(period.next)}</Text>,
  ].filter((item) => item !== null);

  return (
    <div className={column}>
      <Title className={stickyTitle} order={1}>{period.label}</Title>
      <Group aria-label={`Around ${period.label}`} component="nav" gap="xs" my="md">
        {around.flatMap((item, index) => (index === 0 ? [item] : [<Text aria-hidden component="span" key={`dot-${String(item.key)}`}>·</Text>, item]))}
      </Group>
      {period.children.length === 0 ? null : (
        <List my="md" withPadding>
          {period.children.map((url) => (
            <ListItem key={url}>
              {link(url)} ({archive.get(url)?.posts.length ?? 0})
            </ListItem>
          ))}
        </List>
      )}
      <List my="md" withPadding>
        {period.posts.map((post) => (
          <ListItem key={post.url}>
            <Anchor href={post.url}>{post.title}</Anchor>
            {post.date === undefined ? '' : ` (${post.date})`}
          </ListItem>
        ))}
      </List>
    </div>
  );
}
