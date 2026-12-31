'use client';

import { Anchor, Button, List, ListItem, Text, TextInput, Title } from '@mantine/core';
import { useState, useSyncExternalStore } from 'react';
import type { ReactElement, SyntheticEvent } from 'react';

import { searchSections, searchUrl } from '../lib/search-path';
import { column, searchEmpty, searchForm, searchHitUrl, searchPageHit, title } from '../styles/layout.css';
import { SearchHitView } from './SearchHitView';
import { useSiteSearch } from './use-site-search';

/** The most results the page lists. */
const resultLimit = 30;

/** What the address asks for: the words, and the section to list first. */
interface Request {
  readonly query: string;
  readonly section: string | undefined;
}

/**
 * Reads the request from the address's query string: `q` for the words and `section` for the pages to list first, which only a section the site has is taken.
 * @param queryString - The address's query string, with or without its leading question mark.
 * @returns The request.
 */
function requestFrom(queryString: string): Request {
  const parameters = new URLSearchParams(queryString);
  const section = parameters.get('section');

  return { query: (parameters.get('q') ?? '').trim(), section: searchSections.find((known) => known === section) };
}

/* The address's query string is not an observable store: the page changes it only itself, with `replaceState`, and then holds the new request in state, so there is nothing to subscribe to. */
function subscribe(): () => void {
  return (): void => undefined;
}

function addressQuery(): string | undefined {
  return window.location.search;
}

/* A static page is built without an address, so the server snapshot is nothing and the page shows no result state until it has read one. */
function noAddress(): undefined {
  return undefined;
}

/**
 * The search page: a field over the text of every published page, with the query kept in the address (`?q=`) so a result page can be linked, and the results with their title, kind and excerpt. The address is read after the page loads, since a static page is built without one. Submitting searches without leaving the page and replaces the address; without scripts the form is a plain GET form to this page.
 * @returns The page's heading, form and results.
 */
export function SearchPage(): ReactElement {
  const queryString = useSyncExternalStore(subscribe, addressQuery, noAddress);
  const [submitted, setSubmitted] = useState<Request | undefined>(undefined);
  const [typed, setTyped] = useState<string | undefined>(undefined);
  const request = submitted ?? (queryString === undefined ? undefined : requestFrom(queryString));
  const draft = typed ?? request?.query ?? '';
  const search = useSiteSearch(request?.query ?? '', resultLimit, { relax: true, section: request?.section });

  const onSubmit = (event: SyntheticEvent<HTMLFormElement, SubmitEvent>): void => {
    event.preventDefault();
    const next = { query: draft.trim(), section: undefined };
    window.history.replaceState(null, '', searchUrl(next));
    setSubmitted(next);
  };

  const query = request?.query ?? '';
  const settled = search.results?.query === query ? search.results : undefined;

  return (
    <div className={column}>
      <Title className={title} order={1}>Search</Title>
      <form action="/search/" className={searchForm} method="get" onSubmit={onSubmit} role="search">
        <TextInput
          aria-label="Search the site"
          autoComplete="off"
          flex={1}
          name="q"
          onChange={(event) => {
            setTyped(event.currentTarget.value);
          }}
          placeholder="Search"
          type="search"
          value={draft}
        />
        <Button type="submit">Search</Button>
      </form>
      {request === undefined ? null : <Results query={query} settled={settled} unavailable={search.unavailable} />}
    </div>
  );
}

interface ResultsProps {
  readonly query: string;
  readonly settled: ReturnType<typeof useSiteSearch>['results'];
  readonly unavailable: boolean;
}

/**
 * The part of the page under the form: the state the search is in, or its results.
 * @param props - The query, the finished search for it, if any, and whether the index is missing.
 * @returns The message or the list of results.
 */
function Results(props: ResultsProps): ReactElement {
  if (props.unavailable) {
    return <Text className={searchEmpty} role="alert">The search index is missing: run pnpm build.</Text>;
  }
  if (props.query === '') {
    return <Text className={searchEmpty} role="status">Type a word or two to search every published page.</Text>;
  }
  if (props.settled === undefined) {
    return <Text className={searchEmpty} role="status">Searching</Text>;
  }
  if (props.settled.hits.length === 0) {
    return <Text className={searchEmpty} role="status">{`No results for "${props.query}".`}</Text>;
  }

  return (
    <>
      {props.settled.matched === props.query ? null : (
        <Text className={searchEmpty} role="status">{`No page has every word of "${props.query}", so these match "${props.settled.matched}".`}</Text>
      )}
      <List listStyleType="none" m={0} p={0}>
        {props.settled.hits.map((hit) => (
          <ListItem key={hit.url}>
            <Anchor c="inherit" className={searchPageHit} href={hit.url} inherit underline="never">
              <SearchHitView hit={hit} wrap />
              <span className={searchHitUrl}>{hit.url}</span>
            </Anchor>
          </ListItem>
        ))}
      </List>
    </>
  );
}
