import { readFileSync } from 'node:fs';
import { dirname, isAbsolute, join, posix, relative, resolve, sep } from 'node:path';

import { z } from 'zod';

import { castFigureHtml, parseCast } from './cast';
import { castPlayerScript } from './cast-player';
import { chartFigureHtml, readChart } from './chart';
import { modelFigureHtml, parseMesh } from './model3d';
import type { MeshFormat } from './model3d';
import { modelViewerScript } from './model-viewer';

const specSchema = z.strictObject({ kind: z.enum(['bar', 'line']).default('bar'), title: z.string().optional(), x: z.string(), y: z.array(z.string()).min(1) });

const castSchema = z.strictObject({ title: z.string() });
const modelSchema = z.strictObject({ description: z.string(), title: z.string() });

/* A widget directive (chart, cast or model), then the static fallback the author keeps for github.com: the contiguous lines up to the next blank line. */
const directive = /<!--\s*(chart|cast|model):\s*(\S+?)\s+(\{[^\n]*?\})\s*-->\n(?:[^\n]+\n?)*/g;

function meshFormat(file: string): MeshFormat {
  const extension = posix.extname(file).toLowerCase();
  if (extension === '.obj') {
    return 'obj';
  }
  if (extension === '.stl') {
    return 'stl';
  }

  throw new Error(`model "${file}" must be a text model, .obj or .stl`);
}

/**
 * Resolves a directive's relative asset path inside the document's own asset folder, rejecting empty paths, absolute paths and traversal outside that folder.
 * @param assetsDir - The document's asset folder path.
 * @param file - The asset file path from the directive.
 * @returns The resolved path inside `assetsDir`.
 * @throws Error - when `file` is empty, absolute or escapes `assetsDir`.
 */
export function resolveAssetPath(assetsDir: string, file: string): string {
  if (file.trim() === '' || isAbsolute(file)) {
    throw new Error(`asset "${file}" must be a relative path inside the document asset folder`);
  }
  const rootDir = resolve(assetsDir);
  const candidate = resolve(rootDir, file);
  const rel = relative(rootDir, candidate);
  if (rel === '' || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
    throw new Error(`asset "${file}" escapes the document asset folder`);
  }

  return candidate;
}

export interface Placeholders {
  /* The markdown with each chart directive and its fallback replaced by a placeholder element. */
  readonly markdown: string;
  /* The HTML to put where each placeholder `<figure data-chart="n"></figure>` sits. */
  readonly html: readonly string[];
}

export interface ChartInput {
  /* Markdown source. */
  readonly body: string;
  /* Repo-relative path of the document; its assets live in the folder named after it. */
  readonly path: string;
  /* Absolute repository root. */
  readonly root: string;
}

/**
 * Replaces each chart, cast and model directive and its github.com fallback with a placeholder, and builds the site's figure from the data file that sits beside the document: a chart from CSV, a terminal recording from an asciicast, a 3D model from OBJ or ASCII STL. The first cast and the first model in a document also carry the client script their figures need.
 * @param input - The body, the document path and the repository root.
 * @returns The rewritten markdown and one HTML figure per directive.
 * @throws Error - when a data file is missing, outside the asset folder or invalid, or the directive's options are malformed, so a broken widget fails the build.
 */
export function extractCharts(input: ChartInput): Placeholders {
  const html: string[] = [];
  const assets = join(input.root, dirname(input.path), posix.basename(input.path, '.md'));
  let lastCast: number | undefined;
  let lastModel: number | undefined;
  const markdown = input.body.replaceAll(directive, (_match, kind: string, file: string, options: string) => {
    const parsed: unknown = JSON.parse(options);
    const read = (): string => readFileSync(resolveAssetPath(assets, file), 'utf8');
    if (kind === 'cast') {
      const spec = castSchema.parse(parsed);
      html.push(castFigureHtml(parseCast(read()), spec.title));
      lastCast = html.length - 1;
    } else if (kind === 'model') {
      const spec = modelSchema.parse(parsed);
      /* The format is checked before the file is read, so an unsupported extension is reported as that and not as a missing file. */
      const format = meshFormat(file);
      html.push(modelFigureHtml(parseMesh(read(), format), { description: spec.description, title: spec.title }));
      lastModel = html.length - 1;
    } else {
      const spec = specSchema.parse(parsed);
      html.push(chartFigureHtml(readChart(read(), spec), spec, spec.title ?? file));
    }

    return `<figure data-chart="${String(html.length - 1)}"></figure>\n`;
  });

  /* An inline script runs as soon as it is parsed and sees only the figures above it, so each widget's script follows the last figure of its kind. */
  for (const [index, script] of [[lastCast, castPlayerScript], [lastModel, modelViewerScript]] as const) {
    const figure = index === undefined ? undefined : html[index];
    if (index !== undefined && figure !== undefined) {
      html[index] = `${figure}<script>${script}</script>`;
    }
  }

  return { html, markdown };
}
