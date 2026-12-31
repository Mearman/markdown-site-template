import { isPhotoLink } from './photo';

const rasterExtension = /\.(?:png|jpe?g|gif|webp|avif)$/i;
const imageSyntax = /!\[[^\]]*\]\(([^)\s]+)[^)]*\)/g;

export interface RasterProblem {
  readonly message: string;
}

/**
 * Enforces that a raster image is a last resort: at most one per document, with alt text.
 * @param body - A document body.
 * @returns The problems, none when the document is fine.
 */
export function checkRaster(body: string): readonly RasterProblem[] {
  const found = body.split('\n').flatMap((line) =>
    [...line.matchAll(imageSyntax)]
      .filter((match) => rasterExtension.test(match[1] ?? '') || isPhotoLink(match[1] ?? ''))
      .map((match) => ({ alt: /!\[([^\]]*)\]/.exec(match[0])?.[1] ?? '', url: match[1] ?? '' })),
  );
  const problems: RasterProblem[] = [];
  if (found.length > 1) {
    problems.push({ message: `${String(found.length)} raster images; at most one is allowed` });
  }
  for (const image of found) {
    if (image.alt.trim() === '') {
      problems.push({ message: `${image.url} has no alt text` });
    }
  }

  return problems;
}
