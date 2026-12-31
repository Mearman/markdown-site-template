import { siteConfig } from '../site.config';
import matter from 'gray-matter';
import { z } from 'zod';

/** Context categories for content and secret screening rules. */
export type ScreenScope = 'attachment' | 'built' | 'code' | 'commit-msg' | 'data' | 'prose';

/** One deterministic screening rule applied to matching scopes. */
export interface ScreenRule {
  readonly name: string;
  readonly pattern: RegExp;
  /** When true, on `prose` files the rule only applies if the document is published (`true` or `unlisted`). On `built` files it always applies. */
  readonly publishedOnly?: boolean;
  readonly scopes: readonly ScreenScope[];
}

/** One rule violation found in a file, commit message or built artefact. */
export interface ScreenFinding {
  readonly file: string;
  readonly line: number;
  readonly message: string;
  readonly rule: string;
}

const firstLine = 1;
const binaryExtension = /\.(?:png|jpe?g|gif|webp|avif|bmp|tiff?|ico|icns|heic|pdf|zip|gz|tgz|bz2|xz|7z|rar|jar|mp[34]|m4[av]|mov|avi|mkv|webm|wav|flac|ogg|woff2?|ttf|otf|eot|psd|ai|sketch|fig|sqlite3?|db|bin|exe|dll|dylib|so|a|o|node|wasm|class|pyc)$/iu;
const secretBasename = /^\.env(?:\..+)?$/iu;
const envTemplateBasename = /^\.env\.(?:example|sample|template)$/iu;
const secretExtension = /\.(?:pem|key|p12|pfx|jks|kdbx)$/iu;
const skippedFiles = new Set(['AGENTS.md', 'CLAUDE.md', 'pnpm-lock.yaml']);
const prosePath = /^(?:posts|pages|topics|repos|docs)\/.+\.md$/u;
const attachmentPrefix = /^(?:posts|pages|topics|repos)\//u;
const publishedFrontMatter = z.looseObject({ published: z.union([z.boolean(), z.literal('unlisted')]).optional() });

/**
 * Screening patterns covering credentials, private keys, local paths, private network identifiers, personal contact details, session/CI artefacts, dash punctuation and unredacted drafting markers.
 */
export const screenRules: readonly ScreenRule[] = [
  {
    name: 'credential',
    pattern: /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|sk-(?:ant-|proj-)?[A-Za-z0-9_-]{20,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{35}|xox[baprs]-[A-Za-z0-9-]{10,}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}|tskey-[A-Za-z0-9_-]{10,}|npm_[A-Za-z0-9]{20,}|pypi-[A-Za-z0-9_-]{20,}|whsec_[A-Za-z0-9_-]{16,})/,
    scopes: ['prose', 'attachment', 'data', 'code', 'built', 'commit-msg'],
  },
  {
    name: 'private key',
    pattern: /-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----/,
    scopes: ['prose', 'attachment', 'data', 'code', 'built', 'commit-msg'],
  },
  {
    name: 'auth header or credential URL',
    pattern: /(?:Authorization\s*:\s*Bearer\s+[A-Za-z0-9._~+/=-]{16,}|https?:\/\/[^/\s:@]{1,64}:[^/\s@]{8,}@[^\s/]+)/i,
    scopes: ['prose', 'attachment', 'data', 'code', 'built', 'commit-msg'],
  },
  {
    name: 'env secret assignment',
    pattern: /\b(?:GH_TOKEN|GITHUB_TOKEN|ANTHROPIC_API_KEY|OPENAI_API_KEY|AWS_SECRET_ACCESS_KEY|CLOUDFLARE_API_TOKEN|NPM_TOKEN|TAILSCALE_AUTHKEY|API_KEY|SECRET_KEY|ACCESS_TOKEN|PRIVATE_KEY)\s*=\s*['"]?[A-Za-z0-9_./+=-]{16,}['"]?/,
    scopes: ['prose', 'attachment', 'data', 'code', 'built', 'commit-msg'],
  },
  {
    name: 'local path',
    pattern: /(?:\/Users\/[A-Za-z0-9._-]+|\/home\/[a-z][a-z0-9_-]*\/|C:\\Users\\[A-Za-z0-9._-]+|~\/(?:Developer|Documents|Desktop|Downloads|Library|\.claude|\.agents|\.ssh|\.aws|\.config|\.gnupg)\b)/,
    scopes: ['prose', 'attachment', 'data', 'code', 'built', 'commit-msg'],
  },
  {
    name: 'private IP',
    pattern: /\b(?:10\.(?:25[0-5]|2[0-4]\d|[01]?\d\d?)\.(?:25[0-5]|2[0-4]\d|[01]?\d\d?)\.(?:25[0-5]|2[0-4]\d|[01]?\d\d?)|192\.168\.(?:25[0-5]|2[0-4]\d|[01]?\d\d?)\.(?:25[0-5]|2[0-4]\d|[01]?\d\d?)|172\.(?:1[6-9]|2\d|3[01])\.(?:25[0-5]|2[0-4]\d|[01]?\d\d?)\.(?:25[0-5]|2[0-4]\d|[01]?\d\d?)|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.(?:25[0-5]|2[0-4]\d|[01]?\d\d?)\.(?:25[0-5]|2[0-4]\d|[01]?\d\d?))\b/,
    scopes: ['prose', 'attachment', 'data', 'code', 'built', 'commit-msg'],
  },
  {
    name: 'private domain',
    pattern: /(?:^|[\s(`"'/@])(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9-]+)*\.(?:ts\.net|internal|lan|corp|local|home))(?!\.(?:json|ya?ml|toml|ts|tsx|js|jsx|mjs|cjs|conf|cfg|md|txt|html|css|map)\b)(?=[\s)`"':/,;!?]|$)/i,
    scopes: ['prose', 'attachment', 'data', 'built', 'commit-msg'],
  },
  {
    name: 'email address',
    pattern: /\b(?!noreply@(?:github|anthropic)\.com\b)[A-Za-z0-9._%+-]+@(?!(?:[A-Za-z0-9-]+\.)*example\.(?:com|org|net)\b|users\.noreply\.github\.com\b)(?:[A-Za-z0-9-]+\.)+(?!png\b|jpe?g\b|gif\b|webp\b|avif\b|svg\b|css\b|js\b|json\b|woff2?\b|ttf\b|map\b)[A-Za-z]{2,}\b/i,
    scopes: ['prose', 'attachment', 'data', 'built', 'commit-msg'],
  },
  {
    name: 'UK postcode',
    pattern: /\b(?:GIR 0AA|[A-PR-UWYZ][A-HK-Y]?\d[A-HJKPSTUW0-9]?\s+\d[ABD-HJLNP-UW-Z]{2})\b/,
    scopes: ['prose', 'attachment', 'data', 'built', 'commit-msg'],
  },
  {
    name: 'UK phone number',
    pattern: /(?:\+44\s*(?:\(0\)\s*)?7\d{3}\s*\d{6}\b|\b07\d{3}\s*\d{6}\b|\+44\s*\d{2,4}\s*\d{3,4}\s*\d{3,4}\b)/,
    scopes: ['prose', 'attachment', 'data', 'built', 'commit-msg'],
  },
  {
    name: 'MAC address',
    pattern: /\b(?:[0-9a-fA-F]{2}:){5}[0-9a-fA-F]{2}\b/,
    scopes: ['prose', 'attachment', 'data', 'built', 'commit-msg'],
  },
  {
    name: 'session identifier',
    pattern: /\b(?:session_01|cse_01|chan_01|cmsg_01)[A-Za-z0-9]{10,}\b/,
    scopes: ['prose', 'attachment', 'data', 'code', 'built', 'commit-msg'],
  },
  {
    name: 'CI run URL',
    pattern: /https:\/\/github\.com\/[^/\s]+\/[^/\s]+\/actions\/runs\/\d+/,
    scopes: ['prose', 'attachment', 'data', 'code', 'built', 'commit-msg'],
  },
  {
    name: 'Claude session URL',
    pattern: /https:\/\/claude\.ai\/code\/\S+/,
    scopes: ['prose', 'attachment', 'data', 'code', 'built', 'commit-msg'],
  },
  {
    name: 'dash punctuation',
    pattern: / -- |\u2014/,
    scopes: ['prose'],
  },
  {
    name: 'drafting marker',
    pattern: /(?:\bSensitive:(?=\s|$|["'])|\(omit the figures\)|\bwith the project removed\b|\bDO NOT PUBLISH\b|\bTODO:\s*redact\b)/i,
    publishedOnly: true,
    scopes: ['prose', 'built'],
  },
  {
    name: 'private repository blob link',
    pattern: new RegExp(`https://github\\.com/${siteConfig.repository.replaceAll('.', '\\.')}/blob/`, 'i'),
    scopes: ['prose', 'attachment', 'data', 'built', 'commit-msg'],
  },
];

/**
 * Whether a repository path looks like a secret, key or environment file that must never be committed outside `test/`.
 * @param repoPath - Forward-slash repository-relative path.
 * @returns True when the path should be blocked from tracking.
 */
export function isSecretFilePath(repoPath: string): boolean {
  if (repoPath.startsWith('test/')) {
    return false;
  }
  const base = repoPath.split('/').at(-1) ?? '';

  return (secretBasename.test(base) && !envTemplateBasename.test(base)) || secretExtension.test(base);
}

/**
 * Determines which screening scope applies to a repository-relative path, or `undefined` when excluded (fixtures, lockfile, font metrics, symlinks or binary formats).
 * @param repoPath - Forward-slash repository-relative path.
 * @returns The scope, or `undefined` if excluded.
 */
export function classifyScreenFile(repoPath: string): ScreenScope | undefined {
  if (repoPath.startsWith('test/') || skippedFiles.has(repoPath) || binaryExtension.test(repoPath)) {
    return undefined;
  }
  if (repoPath === 'README.md' || prosePath.test(repoPath)) {
    return 'prose';
  }
  if (attachmentPrefix.test(repoPath)) {
    return 'attachment';
  }
  if (repoPath.startsWith('data/')) {
    return 'data';
  }

  return 'code';
}

/**
 * Whether a markdown document's front matter marks it as published (`true` or `'unlisted'`).
 * @param text - Full markdown document text.
 * @returns True when published (`true` or `'unlisted'`).
 */
export function isPublishedMarkdown(text: string): boolean {
  try {
    const parsed = matter(text);
    const result = publishedFrontMatter.safeParse(parsed.data);

    return result.success && (result.data.published === true || result.data.published === 'unlisted');
  } catch {
    return false;
  }
}

function scanLines(file: string, text: string, rules: readonly ScreenRule[]): readonly ScreenFinding[] {
  const findings: ScreenFinding[] = [];
  const lines = text.split('\n');
  lines.forEach((lineText, index) => {
    for (const rule of rules) {
      if (rule.pattern.test(lineText)) {
        findings.push({
          file,
          line: index + firstLine,
          message: `matched ${rule.name} rule`,
          rule: rule.name,
        });
      }
    }
  });

  return findings;
}

/**
 * Screens a repository file's path and contents against the applicable rules for its scope.
 * @param repoPath - Forward-slash repository-relative path.
 * @param text - UTF-8 file contents.
 * @returns Findings in line order.
 */
export function screenFile(repoPath: string, text: string): readonly ScreenFinding[] {
  const findings: ScreenFinding[] = [];
  if (isSecretFilePath(repoPath)) {
    findings.push({
      file: repoPath,
      line: firstLine,
      message: 'secret or environment file must not be tracked',
      rule: 'secret file',
    });
  }
  const scope = classifyScreenFile(repoPath);
  if (scope === undefined) {
    return findings;
  }
  const published = scope === 'prose' ? isPublishedMarkdown(text) : false;
  const applicable = screenRules.filter((rule) => rule.scopes.includes(scope) && (rule.publishedOnly !== true || published));

  return [...findings, ...scanLines(repoPath, text, applicable)];
}

/**
 * Screens a git commit message (ignoring comment lines starting with `#`).
 * @param text - Raw commit message text.
 * @param label - Label used as the finding's `file` field.
 * @returns Findings in line order.
 */
export function screenCommitMessage(text: string, label = 'COMMIT_EDITMSG'): readonly ScreenFinding[] {
  const applicable = screenRules.filter((rule) => rule.scopes.includes('commit-msg'));
  const findings: ScreenFinding[] = [];
  text.split('\n').forEach((lineText, index) => {
    if (lineText.startsWith('#')) {
      return;
    }
    for (const rule of applicable) {
      if (rule.pattern.test(lineText)) {
        findings.push({
          file: label,
          line: index + firstLine,
          message: `matched ${rule.name} rule`,
          rule: rule.name,
        });
      }
    }
  });

  return findings;
}

/**
 * Screens a built static-site artefact under `out/` against all `'built'` rules unconditionally.
 * @param relativePath - Path relative to `out/`.
 * @param text - UTF-8 file contents.
 * @returns Findings in line order.
 */
export function screenBuiltFile(relativePath: string, text: string): readonly ScreenFinding[] {
  const applicable = screenRules.filter((rule) => rule.scopes.includes('built'));

  return scanLines(relativePath, text, applicable);
}

/**
 * Formats screening findings as `file:line rule: message`, one per line.
 * @param findings - Findings to format.
 * @returns Formatted multi-line report, or empty string when there are none.
 */
export function formatScreenFindings(findings: readonly ScreenFinding[]): string {
  if (findings.length === 0) {
    return '';
  }

  return [
    `${String(findings.length)} screening problem(s) found:`,
    ...findings.map((finding) => `  ${finding.file}:${String(finding.line)} ${finding.rule}: ${finding.message}`),
  ].join('\n');
}
