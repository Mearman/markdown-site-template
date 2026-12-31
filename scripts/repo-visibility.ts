import { execFileSync } from 'node:child_process';

import { z } from 'zod';

import { buildBibliography } from '../src/lib/bibliography';
import { parseReferences } from '../src/lib/citations';
import { fetchWithRetry } from '../src/lib/fetch-retry';
import { loadSources } from '../src/lib/load';
import { buildModel } from '../src/lib/model';
import { ContentError } from '../src/lib/problems';
import { checkGistVisibility, checkRepoVisibility, refreshGistVisibility, refreshVisibility, visibilityKey } from '../src/lib/visibility';
import type { RepoVisibility } from '../src/lib/visibility';

/* The build's private-repository and secret-gist check: asks GitHub whether every repository and gist the published content names is public, and fails, listing every file and reference, when one is private/secret, cannot be found, or could not be asked about. Nothing is recorded, so every build asks again. The token comes from GH_TOKEN or GITHUB_TOKEN, else from the gh CLI; with none the request is anonymous, which sees only public entries and is rate-limited per address. */
const root = process.cwd();
const notFoundStatus = 404;
const repoResponse = z.object({ private: z.boolean() });
const gistResponse = z.object({ public: z.boolean() });

function token(): string | undefined {
  const fromEnvironment = process.env.GH_TOKEN ?? process.env.GITHUB_TOKEN;
  if (fromEnvironment !== undefined && fromEnvironment !== '') {
    return fromEnvironment;
  }
  try {
    return execFileSync('gh', ['auth', 'token'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return undefined;
  }
}

const credential = token();
const requestHeaders = {
  accept: 'application/vnd.github+json',
  ...(credential === undefined ? {} : { authorization: `Bearer ${credential}` }),
  'user-agent': 'site visibility check',
};

async function askRepo(repo: string): Promise<RepoVisibility> {
  const response = await fetchWithRetry(`https://api.github.com/repos/${repo}`, { headers: requestHeaders });
  if (response.status === notFoundStatus) {
    return 'not-found';
  }
  if (!response.ok) {
    throw new Error(`GitHub answered ${String(response.status)}`);
  }

  return repoResponse.parse(await response.json()).private ? 'private' : 'public';
}

async function askGist(id: string): Promise<RepoVisibility> {
  const response = await fetchWithRetry(`https://api.github.com/gists/${id}`, { headers: requestHeaders });
  if (response.status === notFoundStatus) {
    return 'not-found';
  }
  if (!response.ok) {
    throw new Error(`GitHub answered ${String(response.status)}`);
  }

  return gistResponse.parse(await response.json()).public ? 'public' : 'private';
}

/* A repository or gist that cannot be asked about (no network, a refused or unauthorised request) is reported and left without an answer, so the rest are still asked and the check below names every unanswered one. */
async function lookupRepo(repo: string): Promise<RepoVisibility | undefined> {
  try {
    return await askRepo(repo);
  } catch (error) {
    process.stderr.write(`could not look up ${repo} (${error instanceof Error ? error.message : String(error)})\n`);

    return undefined;
  }
}

async function lookupGist(id: string): Promise<RepoVisibility | undefined> {
  try {
    return await askGist(id);
  } catch (error) {
    process.stderr.write(`could not look up gist ${id} (${error instanceof Error ? error.message : String(error)})\n`);

    return undefined;
  }
}

const { references, sources } = loadSources(root);
const model = buildModel(sources);
const bibliography = buildBibliography(parseReferences(references), model);
const [repoAnswers, gistAnswers] = await Promise.all([refreshVisibility(model, lookupRepo, bibliography), refreshGistVisibility(model, lookupGist, bibliography)]);
const problems = [
  ...checkRepoVisibility(model, new Map(Object.entries(repoAnswers).map(([repo, visibility]) => [visibilityKey(repo), visibility])), bibliography),
  ...checkGistVisibility(model, new Map(Object.entries(gistAnswers).map(([gist, visibility]) => [visibilityKey(gist), visibility])), bibliography),
];
if (problems.length > 0) {
  throw new ContentError(problems);
}
process.stdout.write(`Every one of the ${String(Object.keys(repoAnswers).length)} repositories and ${String(Object.keys(gistAnswers).length)} gists published content names is public.\n`);
