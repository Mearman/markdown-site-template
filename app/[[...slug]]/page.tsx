import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { Fragment } from 'react';
import type { ReactElement, ReactNode } from 'react';

import { Archive } from '../../src/components/Archive';
import { HomeTimeline } from '../../src/components/HomeTimeline';
import { Timeline } from '../../src/components/Timeline';
import { MobileProgress } from '../../src/components/MobileProgress';
import { periodUrl } from '../../src/lib/archive';
import { metadataFor, plainMetadata, subtitleFor } from '../../src/lib/metadata';
import { graphListing, listingPages } from '../../src/lib/og';
import { documentCitationUrls } from '../../src/lib/bibliography';
import { renderBody } from '../../src/lib/render';
import { outlineOf } from '../../src/lib/outline';
import { reposOutsideProse } from '../../src/lib/repos';
import { getSite } from '../../src/lib/site';
import { timelineUrl } from '../../src/lib/timeline';
import { topicName } from '../../src/lib/title-case';
import { Anchor, List, ListItem, Text, Title, Typography } from '@mantine/core';
import { articleColumn, column, stickyTitle, subtitle, titleLink, visuallyHidden } from '../../src/styles/layout.css';
import { GraphViewer } from '../../src/components/GraphViewer';
import { LocalGraph } from '../../src/components/LocalGraph';
import { MinimapCss } from '../../src/components/MinimapCss';
import { StickyHeadings } from '../../src/components/StickyHeadings';
import { docId } from '../../src/lib/analyse';
import { localGraph } from '../../src/lib/local-graph';
import { graphDrawing } from '../../src/lib/graph-drawing';
import { isListed } from '../../src/lib/model';
import type { Doc } from '../../src/lib/model';

const homeEventCount = 5;

interface Params {
  readonly slug?: readonly string[];
}

function urlOf(slug: readonly string[] | undefined): string {
  return slug === undefined || slug.length === 0 ? '/' : `/${slug.join('/')}/`;
}

/**
 * The URL a name's listing really lives at, when the one asked for is in the other space: a tag that is a topic redirects to `/topics/`, and a topic URL for a plain tag redirects to `/tags/`.
 * @param site - The site.
 * @param url - A site path.
 * @returns The canonical URL, or `undefined` when `url` is not a topic or tag URL in the wrong space.
 */
function crossSpace(site: ReturnType<typeof getSite>, url: string): string | undefined {
  const match = /^\/(topics|tags)\/(.+)\/$/.exec(url);
  const path = match?.[2];
  if (path === undefined) {
    return undefined;
  }
  if (match?.[1] === 'tags' && site.topics.has(path)) {
    return `/topics/${path}/`;
  }
  if (match?.[1] === 'topics' && site.tags.has(path) && !site.published.has(url)) {
    return `/tags/${path}/`;
  }

  return undefined;
}

/**
 * Where a page that only redirects sends the reader: the current URL of a renamed or aliased post or page, or the listing a topic or tag name in the wrong space lives at.
 * @param site - The site.
 * @param url - A site path.
 * @returns The URL to go to, or `undefined` when `url` is not a redirect.
 */
function movedTo(site: ReturnType<typeof getSite>, url: string): string | undefined {
  return site.redirects.get(url)?.url ?? crossSpace(site, url);
}

/**
 * One static page per published document, per former URL or alias of one, per ghost target, per topic and tag listing, plus the home and index pages.
 * @returns The path segments of every page.
 */
export function generateStaticParams(): Params[] {
  const site = getSite();
  const urls = new Set<string>(['/', '/graph/', '/pages/', '/posts/', timelineUrl, '/topics/', '/tags/']);
  for (const url of [...site.published.keys(), ...site.redirects.keys(), ...site.ghosts.keys()]) {
    urls.add(url);
  }
  for (const url of site.archive.keys()) {
    urls.add(url);
  }
  /* Every name has a page in both spaces: its own listing, and a redirect from the other space to it. */
  for (const path of [...site.topics.keys(), ...site.tags.keys()]) {
    urls.add(`/topics/${path}/`);
    urls.add(`/tags/${path}/`);
  }

  return [...urls].map((url) => ({ slug: url.split('/').filter((part) => part !== '') }));
}

export async function generateMetadata({ params }: { readonly params: Promise<Params> }): Promise<Metadata> {
  const url = urlOf((await params).slug);
  const site = getSite();
  const doc = site.published.get(url);
  if (doc !== undefined) {
    return metadataFor(doc);
  }
  const elsewhere = movedTo(site, url);
  if (elsewhere !== undefined) {
    /* The page's own URL stays its og:url, so every page's is unique; the canonical points at where the page or listing lives. */
    return { ...plainMetadata({ description: 'This page has moved.', index: false, title: 'Moved', url }), alternates: { canonical: elsewhere } };
  }
  const listing = listingPages(site).get(url);
  if (listing !== undefined) {
    return plainMetadata({ ...listing, url });
  }
  if (site.ghosts.has(url)) {
    return plainMetadata({ description: 'This page is not written yet.', index: false, title: 'Not written yet', url });
  }

  return {};
}

interface PageTitleProps {
  readonly children: ReactNode;
  /* Whether the title pins itself under the header, as it does outside a post's own title block. */
  readonly sticky?: boolean;
  /* The page's own site path. */
  readonly url: string;
}

/**
 * A page's title as the single level-one heading, linking to the page's own address so it can be copied or shared like every other heading.
 * @param props - The title text, the page's address and whether the title is sticky.
 * @returns The heading.
 */
function PageTitle(props: PageTitleProps): ReactElement {
  return (
    <Title {...(props.sticky === false ? { m: 0 } : { className: stickyTitle })} order={1}>
      <Anchor c="inherit" className={titleLink} href={props.url} inherit>
        {props.children}
      </Anchor>
    </Title>
  );
}

interface DocListProps {
  /* The pages in the order to list them. */
  readonly docs: readonly Doc[];
}

/**
 * A list of pages, each a link with its date after it.
 * @param props - The component props, holding the pages to list.
 * @returns The list.
 */
function DocList(props: DocListProps): ReactElement {
  return (
    <List my="md" withPadding>
      {props.docs.map((doc) => (
        <ListItem key={doc.url}>
          <Anchor href={doc.url}>{doc.title}</Anchor>
          {doc.date === undefined ? '' : ` (${doc.date})`}
        </ListItem>
      ))}
    </List>
  );
}

function newestFirst(docs: readonly Doc[]): Doc[] {
  return [...docs].sort((a, b) => (b.date ?? '').localeCompare(a.date ?? ''));
}

/* The id of the backlinks heading, which the page writes itself and so links to itself as the headings of the article body do. */
const backlinksId = 'linked-from';

export default async function Page({ params }: { readonly params: Promise<Params> }): Promise<ReactElement> {
  const url = urlOf((await params).slug);
  const site = getSite();
  const doc = site.published.get(url);
  const elsewhere = doc === undefined ? movedTo(site, url) : undefined;
  if (elsewhere !== undefined) {
    /* A static export cannot send a 301, and Next's own redirect() leaves an error shell in it, so the page carries the refresh itself and a link for anyone without it. */
    return (
      <div className={column}>
        <meta content={`0;url=${elsewhere}`} httpEquiv="refresh" />
        <PageTitle url={url}>Moved</PageTitle>
        <Text my="md">
          This page is now at <Anchor href={elsewhere}>{elsewhere}</Anchor>.
        </Text>
      </div>
    );
  }
  if (doc !== undefined) {
    const backlinks = site.backlinks.get(doc.url) ?? [];
    const outline = outlineOf(doc.body);
    const local = localGraph(site.graph, docId(doc));
    const standfirst = subtitleFor(doc);
    const html = await renderBody({ bibliography: site.bibliography, body: doc.body, model: site.model, path: doc.path, published: doc.published, title: doc.title });

    const listed = isListed(doc);

    return (
      <article className={articleColumn} {...(listed ? { 'data-pagefind-body': '', 'data-pagefind-meta': `kind:${doc.kind}` } : {})}>
        <StickyHeadings outline={outline} />
        {outline.length === 0 ? null : <MinimapCss html={html} outline={outline} />}
        <div className={stickyTitle} data-sticky-title="">
          <MobileProgress outline={outline} />
          <PageTitle sticky={false} url={doc.url}>
            {doc.title}
          </PageTitle>
        </div>
        {/* Pagefind indexes a metadata value as searchable words without putting it in an excerpt, and reads this one from an attribute, so an alias finds a listed page while readers and the page's own text never show it. */}
        {!listed || doc.aliases.length === 0 ? null : <span data-aliases={doc.aliases.flatMap((alias) => [alias.title, alias.slug]).join(', ')} data-pagefind-meta="aliases[data-aliases]" hidden />}
        {/* Outside the pinned block, so it scrolls away with the article and the pinned title stays as short as the title itself. */}
        {standfirst === undefined ? null : (
          <Text className={subtitle} data-subtitle="">
            {standfirst}
          </Text>
        )}
        {doc.date === undefined ? null : listed ? (
          <Text c="dimmed" component="time" dateTime={doc.date} mb="md">
            {doc.date.split('-').map((part, index, parts) => {
              const key = parts.slice(0, index + 1).join('-');

              return (
                <Fragment key={key}>
                  {index === 0 ? '' : '-'}
                  <Anchor href={periodUrl(key)} inherit>{part}</Anchor>
                </Fragment>
              );
            })}
          </Text>
        ) : (
          <Text c="dimmed" component="time" dateTime={doc.date} mb="md">
            {doc.date}
          </Text>
        )}
        <Text c="dimmed" mb="md" size="sm">
          {[
            ...doc.data.tags.map((t) =>
              site.topics.has(t) ? (
                <Anchor href={`/topics/${t}/`} inherit key={`tag:${t}`}>{topicName(t, site.model.topics.get(t)?.title)}</Anchor>
              ) : site.tags.has(t) ? (
                <Anchor href={`/tags/${t}/`} inherit key={`tag:${t}`}>#{t}</Anchor>
              ) : (
                <span key={`tag:${t}`}>#{t}</span>
              ),
            ),
            ...reposOutsideProse(doc.body, doc.data.repos.map(({ repo }) => repo), documentCitationUrls(doc.body, site.bibliography, doc.published)).map((repo) => <Anchor href={`https://github.com/${repo}`} key={`repo:${repo}`} rel="noopener" target="_blank">{repo}</Anchor>),
          ].flatMap((el, i) => (i === 0 ? [el] : [' · ', el]))}
        </Text>
        <Typography>
          <div dangerouslySetInnerHTML={{ __html: html }} data-article-body="" />
        </Typography>
        {doc.kind === 'topic' ? <DocList docs={newestFirst(site.topics.get(doc.slug) ?? site.tags.get(doc.slug) ?? [])} /> : null}
        {backlinks.length === 0 ? null : (
          <section data-backlinks="">
            <Title id={backlinksId} order={2} size="h4">
              <Anchor c="inherit" href={`#${backlinksId}`} inherit>Linked from</Anchor>
            </Title>
            <DocList docs={backlinks} />
          </section>
        )}
        {local === undefined ? null : <LocalGraph centre={docId(doc)} graph={local} />}
      </article>
    );
  }
  const period = site.archive.get(url);
  if (period !== undefined) {
    return <Archive archive={site.archive} period={period} />;
  }
  /* A topic or tag that a published article carries lists those articles, whether or not anyone has written the topic's own page, so a topic that is still a ghost does not hide its articles. */
  const topic = /^\/topics\/(.+)\/$/.exec(url)?.[1];
  const tag = /^\/tags\/(.+)\/$/.exec(url)?.[1];
  const path = topic ?? tag;
  const group = topic === undefined ? site.tags : site.topics;
  if (path !== undefined && group.has(path)) {
    return (
      <div className={column} data-pagefind-body="" data-pagefind-meta={`kind:${topic === undefined ? 'tag' : 'topic'}`}>
        <PageTitle url={url}>{topic === undefined ? path : topicName(path, site.model.topics.get(path)?.title)}</PageTitle>
        <DocList docs={newestFirst(group.get(path) ?? [])} />
      </div>
    );
  }
  const ghost = site.ghosts.get(url);
  if (ghost !== undefined) {
    /* Counted from the published graph for every ghost alike, so a draft's page and a never-written page cannot be told apart. */
    const referrers = new Set(site.graph.edges.filter((edge) => edge.to === ghost.id).map((edge) => edge.from));
    const suggestion = site.ghostSuggestions.get(url);

    return (
      <div className={column}>
        <PageTitle url={url}>{ghost.label}</PageTitle>
        <Text my="md">This page is not written yet.</Text>
        {referrers.size === 0 ? null : <Text my="md">Linked from {referrers.size} page(s).</Text>}
        {suggestion === undefined ? null : (
          <Text my="md">
            Did you mean <Anchor href={suggestion.url}>{suggestion.title}</Anchor>?
          </Text>
        )}
      </div>
    );
  }
  const tagLabel = (carried: string): string => (site.topics.has(carried) ? topicName(carried, site.model.topics.get(carried)?.title) : `#${carried}`);
  if (url === '/' || url === timelineUrl) {
    return <HomeTimeline at={url === '/' ? 'home' : 'timeline'} recent={homeEventCount} tagLabel={tagLabel} years={site.timeline} />;
  }
  if (url === '/posts/') {
    return (
      <div className={column}>
        <Timeline heading={<PageTitle url={url}>Posts</PageTitle>} of="posts" tagLabel={tagLabel} years={site.postsTimeline} />
      </div>
    );
  }
  if (url === '/pages/') {
    const pages = site.model.docs.filter((d) => isListed(d) && d.kind === 'page').sort((a, b) => a.title.localeCompare(b.title));

    return (
      <div className={column}>
        <PageTitle url={url}>Pages</PageTitle>
        <DocList docs={pages} />
      </div>
    );
  }
  if (url === '/graph/') {
    /* The drawing is the whole page, so its heading is for assistive technology and outlines only. */
    return (
      <>
        <Title className={visuallyHidden} order={1}>
          {graphListing.title}
        </Title>
        <GraphViewer {...graphDrawing(site.graph)} />
      </>
    );
  }
  if (url === '/topics/' || url === '/tags/') {
    const paths = [...(url === '/topics/' ? site.topics : site.tags).keys()].sort();

    return (
      <div className={column}>
        <PageTitle url={url}>{url === '/topics/' ? 'Topics' : 'Tags'}</PageTitle>
        <List my="md" withPadding>
          {paths.map((p) => (
            <ListItem key={p}>
              <Anchor href={`${url}${p}/`}>{url === '/topics/' ? topicName(p, site.model.topics.get(p)?.title) : p}</Anchor>
            </ListItem>
          ))}
        </List>
      </div>
    );
  }

  return notFound();
}
