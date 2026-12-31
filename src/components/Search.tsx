'use client';

import { Anchor, Combobox, Text, TextInput, useCombobox } from '@mantine/core';
import { useEffect, useState } from 'react';
import type { KeyboardEvent, ReactElement } from 'react';

import { loadPagefind } from '../lib/pagefind';
import { searchUrl } from '../lib/search-path';
import { searchBox, searchEmpty, searchInput, searchMore, searchOption, searchResults } from '../styles/layout.css';
import { SearchHitView } from './SearchHitView';
import { useSiteSearch } from './use-site-search';

const resultLimit = 8;

/**
 * The search field in the top bar, over the text of every published page, as a Mantine combobox. Below the results a link opens the same search on the search page. Pagefind's index, written into the built site, loads the first time the field is focused and then fetches only the index chunks a query needs; the arrow keys move through the results, Enter opens the highlighted one (or the first), and Escape clears the field and closes the list.
 * @returns The field and its results.
 */
export function Search(): ReactElement {
  const [failed, setFailed] = useState(false);
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const search = useSiteSearch(query, resultLimit);
  const results = search.results?.hits;
  const unavailable = failed || search.unavailable;
  const typed = query.trim() !== '';
  const shown = typed ? (results ?? []) : [];
  const showing = open && typed && (results !== undefined || unavailable);
  const combobox = useCombobox({
    onDropdownClose: () => {
      setOpen(false);
    },
    onDropdownOpen: () => {
      setOpen(true);
    },
    opened: showing,
  });

  /* The first result is the highlighted one whenever the results change, so Enter opens it. */
  const { selectFirstOption, resetSelectedOption } = combobox;
  useEffect(() => {
    if (shown.length > 0) {
      selectFirstOption();
    } else {
      resetSelectedOption();
    }
  }, [results, query, selectFirstOption, resetSelectedOption, shown.length]);

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      setOpen(true);
    } else if (event.key === 'Escape') {
      setQuery('');
      setOpen(false);
    }
  };

  return (
    <Combobox
      onOptionSubmit={(url) => {
        window.location.assign(url);
      }}
      offset={4}
      store={combobox}
      withinPortal={false}
    >
      <Combobox.Target>
        <TextInput
          aria-label="Search the site"
          autoComplete="off"
          className={searchBox}
          classNames={{ input: searchInput }}
          onChange={(event) => {
            setQuery(event.currentTarget.value);
            setOpen(true);
          }}
          onFocus={() => {
            void loadPagefind().catch(() => {
              setFailed(true);
            });
            setOpen(true);
          }}
          onKeyDown={onKeyDown}
          placeholder="Search"
          size="xs"
          type="search"
          value={query}
        />
      </Combobox.Target>
      <Combobox.Dropdown className={searchResults} hidden={!showing}>
        <Combobox.Options>
          {unavailable ? <Text className={searchEmpty} role="alert">The search index is missing: run pnpm build.</Text> : null}
          {!unavailable && shown.length === 0 ? <Text className={searchEmpty} role="status">No results</Text> : null}
          {unavailable
            ? null
            : shown.map((hit) => (
                <Combobox.Option className={searchOption} key={hit.url} value={hit.url}>
                  <Anchor c="inherit" href={hit.url} inherit underline="never">
                    <SearchHitView hit={hit} />
                  </Anchor>
                </Combobox.Option>
              ))}
        </Combobox.Options>
        {unavailable || !typed ? null : (
          <Anchor className={searchMore} href={searchUrl({ query: query.trim(), section: undefined })}>
            All results
          </Anchor>
        )}
      </Combobox.Dropdown>
    </Combobox>
  );
}
