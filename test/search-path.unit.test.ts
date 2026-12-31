import { runInNewContext } from 'node:vm';

import { describe, expect, it } from 'vitest';

import { redirectScriptTarget } from './support/search-redirect';
import { searchFromPath, searchRedirectScript, searchUrl } from '../src/lib/search-path';

describe('searchFromPath', () => {
  it.each([
    ['/posts/agent-file-cannot', 'agent file cannot', 'posts'],
    ['/posts/agent-file-cannot/', 'agent file cannot', 'posts'],
    ['/posts/agent_file_cannot', 'agent file cannot', 'posts'],
    ['/pages/about-me.html', 'about me', 'pages'],
    ['/topics/ai/machine-learning-ish', 'machine learning ish', 'topics'],
    ['/repos/octocat/some-repo.md', 'some repo', 'repos'],
    ['/Posts/Agent-File', 'agent file', 'posts'],
    ['/agent-file-cannot', 'agent file cannot', undefined],
    ['/something/else/entirely', 'entirely', undefined],
    ['/old.site/page', 'page', undefined],
    ['/posts/v1.2-notes', 'v1 2 notes', 'posts'],
    ['/posts/agent-file-cannot/index.html', 'agent file cannot', 'posts'],
    ['/posts/agent-file-cannot?utm=a-b#top', 'agent file cannot', 'posts'],
    ['/posts/agent%20file%2Dcannot', 'agent file cannot', 'posts'],
    ['/posts/caf%C3%A9-d%C3%A9j%C3%A0-vu', 'café déjà vu', 'posts'],
    ['/posts/Ünïcödé-Wörds', 'ünïcödé wörds', 'posts'],
    ['/posts/日本語-記事', '日本語 記事', 'posts'],
    ['/posts/a++b__c', 'a b c', 'posts'],
    ['//posts///agent-file//', 'agent file', 'posts'],
    ['/posts/posts', 'posts', 'posts'],
  ])('derives %s as the query %j in section %s', (path, query, section) => {
    expect(searchFromPath(path)).toEqual({ query, section });
  });

  it.each([['/posts/100%-sure', '100 sure'], ['/posts/%E0%A4%A', 'e0 a4 a'], ['/posts/%', '']])('keeps an invalid percent-encoding as written without throwing: %s', (path, query) => {
    expect(() => searchFromPath(path)).not.toThrow();
    expect(searchFromPath(path).query).toBe(query);
  });

  it.each(['', '/', '/posts/', '/posts', '/posts/---', '/posts/.html', '/posts/index.html', '/?q=x#y', '/___/'])('has no words for %j', (path) => {
    expect(searchFromPath(path).query).toBe('');
  });

  it('has no words for a path that is only a section, though it still names the section', () => {
    expect(searchFromPath('/posts/')).toEqual({ query: '', section: 'posts' });
    expect(searchFromPath('/Tags')).toEqual({ query: '', section: 'tags' });
  });

  it('uses the last segment that holds words when the last one holds none', () => {
    expect(searchFromPath('/posts/agent-file/---')).toEqual({ query: 'agent file', section: 'posts' });
  });
});

describe('searchUrl', () => {
  it('goes to the plain search page when there are no words', () => {
    expect(searchUrl({ query: '', section: 'posts' })).toBe('/search/');
  });

  it('carries the words and the section in the query string', () => {
    expect(searchUrl({ query: 'agent file cannot', section: 'posts' })).toBe('/search/?q=agent+file+cannot&section=posts');
    expect(searchUrl({ query: 'café', section: undefined })).toBe('/search/?q=caf%C3%A9');
  });
});

describe('the 404 page script', () => {
  it.each(['/posts/agent-file-cannot', '/posts/agent-file-cannot/?x=1#y', '/nothing-here', '/posts/', '/', '/topics/caf%C3%A9-x', '/posts/100%-sure', '/pages/%'])('sends %s where searchUrl says', (path) => {
    expect(redirectScriptTarget(path)).toBe(searchUrl(searchFromPath(path)));
  });

  it.each(['/search/', '/search', '/search/anything'])('leaves %s alone, so it cannot loop', (path) => {
    expect(redirectScriptTarget(path)).toBeUndefined();
  });

  it('replaces the address in the history rather than adding to it', () => {
    const calls: string[] = [];
    const location = { assign: (url: string): void => void calls.push(`assign ${url}`), pathname: '/posts/x', replace: (url: string): void => void calls.push(`replace ${url}`), search: '' };
    runInNewContext(searchRedirectScript, { window: { location } });

    expect(calls).toEqual(['replace /search/?q=x&section=posts']);
  });
});
