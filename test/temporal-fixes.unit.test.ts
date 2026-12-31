import { describe, expect, it } from 'vitest';

import { analyse } from '../src/lib/analyse';
import { parseReferences } from '../src/lib/citations';
import { buildModel } from '../src/lib/model';
import { formatProblems } from '../src/lib/problems';
import type { Problem } from '../src/lib/problems';

const source = (id: string, ...parts: readonly number[]): object => ({ URL: `https://example.org/${id}`, id, issued: { 'date-parts': [parts] }, title: id, type: 'webpage' });
const year = 2024;
const march = 3;
const june = 6;
const day = 10;
const references = parseReferences([source('march', year, march, day), source('june', year, june, day), source('year', year)]);

function problems(files: Readonly<Record<string, string>>): readonly Problem[] {
  return analyse(buildModel({ files: new Map(Object.entries(files)), repos: [] }), new Set(Object.keys(files)), { references }).problems;
}

const post = (body: string): string => `---\ntitle: T\npublished: true\n---\n${body}\n`;
const link = (id: string): string => `[${id}](https://example.org/${id})`;
const suggestions = (files: Readonly<Record<string, string>>): readonly string[] => problems(files).flatMap((problem) => problem.suggestions ?? []);

describe('temporal fix suggestions', () => {
  it('redates to the latest source in the body, not just the failing one', () => {
    const found = suggestions({ 'posts/2024-01-01-a.md': post(`${link('march')} ${link('june')}`) });

    expect(found.filter((s) => s.includes('redate this post to 2024-06-10'))).toHaveLength(2);
    expect(found.join('\n')).not.toContain('redate this post to 2024-03-10');
    expect(problems({ 'posts/2024-06-10-a.md': post(`${link('march')} ${link('june')}`) })).toEqual([]);
  });

  it('merges every Update the new date passes, and offers moving the passage into one that is late enough', () => {
    const found = suggestions({ 'posts/2024-01-01-a.md': post(`${link('june')}\n\n## Update, 1 February 2024\n\nx\n\n## Update, April 2024\n\ny\n\n## Update, 1 July 2024\n\nz`) });

    expect(found[0]).toContain('merge "## Update, 1 February 2024" and "## Update, April 2024" into the body prose and redate this post to 2024-06-10 (the date of https://example.org/june)');
    expect(found[1]).toContain('into "## Update, 1 July 2024"');
    expect(problems({ 'posts/2024-06-10-a.md': post(`${link('june')}\n\nx\n\ny\n\n## Update, 1 July 2024\n\nz`) })).toEqual([]);
  });

  it('redates an Update heading, absorbing the sections it passes, or merges it into the prose', () => {
    const found = suggestions({ 'posts/2024-01-01-a.md': post(`x\n\n## Update, 1 February 2024\n\n${link('june')}\n\n## Update, 1 April 2024\n\ny`) });

    expect(found[0]).toBe('Candidate: change "## Update, 1 February 2024" to "## Update, 10 June 2024" and merge "## Update, 1 April 2024" into it');
    expect(found[1]).toContain('merge "## Update, 1 February 2024" and "## Update, 1 April 2024" into the body prose and redate this post to 2024-06-10');
    expect(problems({ 'posts/2024-01-01-a.md': post(`x\n\n## Update, 10 June 2024\n\n${link('june')}\n\ny`) })).toEqual([]);
  });

  it('keeps the description of a redated Update heading', () => {
    const found = suggestions({ 'posts/2024-01-01-a.md': post(`x\n\n## Update, February 2024: Shipped\n\n${link('june')}`) });

    expect(found[0]).toBe('Candidate: change "## Update, February 2024: Shipped" to "## Update, 10 June 2024: Shipped"');
  });

  it('names the inbound link that blocks a redate', () => {
    const found = suggestions({ 'posts/2024-01-01-a.md': post(link('june')), 'posts/2024-02-01-b.md': post('[a](2024-01-01-a.md)') });

    expect(found[0]).toBe('Redating this post to 2024-06-10 is blocked: it would then be later than the link from posts/2024-02-01-b.md (2024-02-01)');
  });

  it('offers moving a linked post earlier only when its own sources allow', () => {
    const movable = { 'posts/2024-02-01-a.md': post('[b](2024-05-01-b.md)'), 'posts/2024-05-01-b.md': post('b') };
    const stuck = { 'posts/2024-02-01-a.md': post('[b](2024-05-01-b.md)'), 'posts/2024-05-01-b.md': post(link('march')) };

    expect(suggestions(movable).join('\n')).toContain('move the linked post to 2024-02-01: rename to posts/2024-02-01-b.md');
    expect(suggestions(stuck).join('\n')).toContain('posts/2024-05-01-b.md cannot move to 2024-02-01 or earlier: it cites https://example.org/march, dated 2024-03-10');
    expect(problems({ 'posts/2024-02-01-a.md': post('[b](2024-02-01-b.md)'), 'posts/2024-02-01-b.md': post('b') })).toEqual([]);
  });

  it('takes the end of the period for a coarse date', () => {
    expect(suggestions({ 'posts/2024-06-01-a.md': post(link('year')) })[0]).toContain('redate this post to 2024-12-31');
    expect(problems({ 'posts/2024-12-31-a.md': post(link('year')) })).toEqual([]);
  });

  it('suggests merging an Update dated before its post', () => {
    const found = suggestions({ 'posts/2024-05-01-a.md': post('x\n\n## Update, 1 April 2024\n\ny') });

    expect(found).toContain('Or merge "## Update, 1 April 2024" into the body prose, which is dated 2024-05-01');
    expect(found.join('\n')).toContain('redate this post to 2024-04-01');
    expect(problems({ 'posts/2024-05-01-a.md': post('x\n\ny') })).toEqual([]);
  });

  it('prints suggestions under their problem', () => {
    expect(formatProblems([{ file: 'f.md', kind: 'k', message: 'm', suggestions: ['one', 'two'] }])).toBe('1 content problem(s)\nf.md k: m\n    one\n    two');
  });
});
