import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { classifyScreenFile, formatScreenFindings, isPublishedMarkdown, isSecretFilePath, screenBuiltFile, screenCommitMessage, screenFile, screenRules } from '../src/lib/content-screen';
import { siteOrigin } from '../src/lib/analyse';
import { siteConfig } from '../src/site.config';

const sampleLength = 24;
const tokenLength = 20;
const keyParts = 4;
const googleKeyLength = 35;
const slackLength = 12;
const tailscaleKeyLength = 14;
const hexLength = 40;
const jwtPart = 'abcdefghijk';
const syntheticRules = new Map<string, { readonly negative: readonly string[]; readonly positive: readonly string[] }>([
  [
    'credential',
    {
      negative: ['ghp_short', 'https://github.com/octocat/my-site', 'Bearer short'],
      positive: [
        `ghp_${'a'.repeat(sampleLength)}`,
        `github_pat_${'b'.repeat(sampleLength)}`,
        `sk-ant-${'c'.repeat(sampleLength)}`,
        `AKIA${'1A2B'.repeat(keyParts)}`,
        `AIza${'d'.repeat(googleKeyLength)}`,
        `xoxb-${'e'.repeat(slackLength)}`,
        `eyJ${jwtPart}.${jwtPart}.${jwtPart}`,
        `tskey-auth-${'f'.repeat(tailscaleKeyLength)}`,
        `npm_${'g'.repeat(sampleLength)}`,
        `pypi-${'h'.repeat(sampleLength)}`,
        `whsec_${'i'.repeat(sampleLength)}`,
      ],
    },
  ],
  [
    'private key',
    {
      negative: ['BEGIN PUBLIC KEY', 'private key discussion'],
      positive: ['-----BEGIN OPENSSH PRIVATE KEY-----', '-----BEGIN PRIVATE KEY-----'],
    },
  ],
  [
    'auth header or credential URL',
    {
      negative: ['Authorization: Bearer short', 'https://github.com/octocat/hookloom'],
      positive: [`Authorization: Bearer ${'k'.repeat(tokenLength)}`, 'https://alice:supersecret123@internal.service.org/repo'],
    },
  ],
  [
    'env secret assignment',
    {
      negative: ['BLOG_SCREEN_ALLOW_MISSING=1', 'GH_TOKEN=short'],
      positive: [`GH_TOKEN=${'m'.repeat(tokenLength)}`, `ANTHROPIC_API_KEY="${'n'.repeat(tokenLength)}"`],
    },
  ],
  [
    'local path',
    {
      negative: ['posts/2024-01-21-notes-on-raised-garden-beds.md', '~/projects/demo'],
      positive: ['/Users/someone/work', '/home/alice/repo', 'C:\\Users\\someone\\work', '~/.ssh/id_ed25519', '~/Documents/notes.txt'],
    },
  ],
  [
    'private IP',
    {
      negative: ['127.0.0.1', '8.8.8.8', '172.32.0.1', '100.128.0.1', '1.2.3.4'],
      positive: ['10.0.4.12', '192.168.1.45', '172.16.8.9', '100.64.12.34'],
    },
  ],
  [
    'private domain',
    {
      negative: ['.agents/permissions.local.json', '.claude/settings.local.json', 'foo.local.html', 'site.example'],
      positive: ['mac-mini.tail1234.ts.net', 'db.internal', 'printer.lan', 'host.local', 'nas.home', 'app.corp'],
    },
  ],
  [
    'email address',
    {
      negative: ['t@example.com', '1+octocat@users.noreply.github.com', 'noreply@anthropic.com', 'icon@2x.png'],
      positive: ['person@company.co.uk', 'client.name@acme-widgets.com'],
    },
  ],
  [
    'UK postcode',
    {
      negative: ['LL59 5', 'X1 1AA', 'UTF8'],
      positive: ['SW1A 1AA', 'LL59 5EA', 'GIR 0AA'],
    },
  ],
  [
    'UK phone number',
    {
      negative: ['2026 0712 34', 'port 443'],
      positive: ['07700 900123', '+44 7700 900123', '+44 20 7946 0999'],
    },
  ],
  [
    'MAC address',
    {
      negative: ['12:34:56', `${siteOrigin}/`],
      positive: ['aa:bb:cc:dd:ee:ff', '00:1A:2B:3C:4D:5E'],
    },
  ],
  [
    'session identifier',
    {
      negative: ['session_123', 'chan_short'],
      positive: [`session_01${'A'.repeat(sampleLength)}`, `cse_01${'B'.repeat(sampleLength)}`, `chan_01${'C'.repeat(sampleLength)}`, `cmsg_01${'D'.repeat(sampleLength)}`],
    },
  ],
  [
    'CI run URL',
    {
      negative: ['https://github.com/octocat/gundam/actions'],
      positive: ['https://github.com/o/r/actions/runs/123456'],
    },
  ],
  [
    'Claude session URL',
    {
      negative: ['https://code.claude.com/docs/en/permissions'],
      positive: ['https://claude.ai/code/session_01abc', 'https://claude.ai/code/project/chan_01abc'],
    },
  ],
  [
    'dash punctuation',
    {
      negative: ['one - two', 'a--b'],
      positive: ['one -- two', 'one \u2014 two'],
    },
  ],
  [
    'drafting marker',
    {
      negative: ['case-sensitive match', 'sensitivity analysis'],
      positive: ['Sensitive: personal rate.', 'Analysis across orgs (omit the figures).', 'A write-up, with the project removed, of CI.'],
    },
  ],
  [
    'private repository blob link',
    {
      negative: ['https://github.com/octocat/gundam/blob/main/README.md'],
      positive: [`https://github.com/${siteConfig.repository}/blob/main/posts/${'a'.repeat(hexLength)}.md`],
    },
  ],
]);

const root = process.cwd();
const corpusPath = /^(?:docs|posts|pages|topics|repos|data|src|app|scripts)\//u;
const trackedFiles = execFileSync('git', ['-c', 'core.quotePath=false', 'ls-files', '-z'], { cwd: root, encoding: 'utf8' })
  .split('\0')
  .filter((file) => file !== '');
const screenedCorpusFiles = trackedFiles.filter((file) => (file === 'README.md' || corpusPath.test(file)) && classifyScreenFile(file) !== undefined);

/* Reads and screens every tracked file, so it grows with the repository and far outlasts the default limit on a loaded runner. */
const CORPUS_TEST_TIMEOUT = { timeout: 60_000 };

describe('content screen', () => {
  it('finds tracked files to screen across data and code', () => {
    expect(screenedCorpusFiles.some((file) => classifyScreenFile(file) === 'data')).toBe(true);
    expect(screenedCorpusFiles.some((file) => classifyScreenFile(file) === 'code')).toBe(true);
  });

  it('passes on every screened corpus file in the repository', CORPUS_TEST_TIMEOUT, () => {
    const findings = screenedCorpusFiles.flatMap((file) => {
      const absolute = join(root, file);
      if (lstatSync(absolute).isSymbolicLink()) {
        return [];
      }

      return screenFile(file, readFileSync(absolute, 'utf8'));
    });

    expect(formatScreenFindings(findings)).toBe('');
  });

  it('covers every defined rule with positive and negative synthetic checks', () => {
    expect([...syntheticRules.keys()].sort()).toEqual(screenRules.map((rule) => rule.name).sort());

    for (const rule of screenRules) {
      const cases = syntheticRules.get(rule.name);
      expect(cases, `missing synthetic cases for ${rule.name}`).toBeDefined();
      for (const positive of cases?.positive ?? []) {
        expect(rule.pattern.test(positive), `rule "${rule.name}" should match "${positive}"`).toBe(true);
      }
      for (const negative of cases?.negative ?? []) {
        expect(rule.pattern.test(negative), `rule "${rule.name}" should not match "${negative}"`).toBe(false);
      }
    }
    expect(screenFile('src/example.ts', 'const x = ends.home;\n')).toEqual([]);
  });

  it('allows drafting markers in drafts but rejects them once published or unlisted', () => {
    const draft = ['---', 'title: Draft note', 'description: "Details here. Sensitive: personal figures."', '---', '# Draft note', '', 'Write-up (omit the figures).', ''].join('\n');
    const published = draft.replace('# Draft note', '# Draft note').replace('---\n# Draft note', 'published: true\n---\n# Draft note');
    const unlisted = draft.replace('---\n# Draft note', 'published: unlisted\n---\n# Draft note');
    const explicitFalse = draft.replace('---\n# Draft note', 'published: false\n---\n# Draft note');

    expect(isPublishedMarkdown(draft)).toBe(false);
    expect(isPublishedMarkdown(explicitFalse)).toBe(false);
    expect(isPublishedMarkdown(published)).toBe(true);
    expect(isPublishedMarkdown(unlisted)).toBe(true);

    expect(screenFile('posts/2026-05-01-draft.md', draft)).toEqual([]);
    expect(screenFile('posts/2026-05-01-draft.md', explicitFalse)).toEqual([]);
    expect(screenFile('posts/2026-05-01-draft.md', published).map((f) => f.rule)).toEqual(['drafting marker', 'drafting marker']);
    expect(screenFile('posts/2026-05-01-draft.md', unlisted).map((f) => f.rule)).toEqual(['drafting marker', 'drafting marker']);
  });

  it('screens attachments, data and code while ignoring test/ fixtures', () => {
    expect(screenFile('posts/2026-12-04-demo/sample.cast', 'prompt$ export GH_TOKEN=123\n/Users/alice/dev\n').map((f) => f.rule)).toEqual(['local path']);
    expect(screenFile('posts/2026-12-04-demo/notes.csv', 'host,ip\nmac,10.0.0.5\n').map((f) => f.rule)).toEqual(['private IP']);
    expect(screenFile('data/extra.json', '{"email":"alice@company.co.uk"}\n').map((f) => f.rule)).toEqual(['email address']);
    expect(screenFile('src/config.ts', `const k = "ghp_${'z'.repeat(sampleLength)}";\n`).map((f) => f.rule)).toEqual(['credential']);
    expect(screenFile('test/example.unit.test.ts', 'const p = "/Users/someone/work";\n')).toEqual([]);
  });

  it('flags secret and key file paths outside test/', () => {
    for (const bad of ['.env', '.env.local', 'config/.env.production', 'certs/dev.pem', 'keys/deploy.key']) {
      expect(isSecretFilePath(bad), bad).toBe(true);
      expect(screenFile(bad, 'FOO=bar\n').map((f) => f.rule)).toContain('secret file');
    }
    for (const ok of ['.env.example', 'src/lib/key.ts', 'test/fixtures/sample.key']) {
      expect(isSecretFilePath(ok), ok).toBe(false);
    }
  });

  it('screens commit messages and built files accurately', () => {
    const cleanMsg = 'feat(screen): check commit messages\n\n# /Users/someone/ignored\n';
    expect(screenCommitMessage(cleanMsg)).toEqual([]);

    const badMsg = `docs: add draft\n\nClaude-Session: https://claude.ai/code/session_01${'A'.repeat(sampleLength)}\n`;
    expect(screenCommitMessage(badMsg).map((f) => f.rule)).toEqual(['session identifier', 'Claude session URL']);

    expect(screenBuiltFile('posts/a/index.html', '<p>Sensitive: private figures</p>').map((f) => f.rule)).toEqual(['drafting marker']);
    expect(screenBuiltFile('posts/a/index.html', `<a href="https://github.com/${siteConfig.repository}/blob/main/a.obj">src</a>`).map((f) => f.rule)).toEqual([
      'private repository blob link',
    ]);
  });
});
