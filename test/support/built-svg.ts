/**
 * The whole of an SVG element in some markup, from the opening tag that carries an attribute text to its own closing tag, counting the SVG elements nested inside it, which a lazy match would stop at.
 * @param markup - The HTML to search.
 * @param marker - Text inside the wanted element's opening tag, such as `aria-label="Map of the site`.
 * @returns The element's markup, or the empty string when no SVG opening tag holds the marker.
 */
export function outerSvg(markup: string, marker: string): string {
  const start = [...markup.matchAll(/<svg\b[^>]*>/gu)].find((tag) => tag[0].includes(marker))?.index;
  if (start === undefined) {
    return '';
  }
  let depth = 0;
  for (const tag of markup.slice(start).matchAll(/<svg\b|<\/svg>/gu)) {
    depth += tag[0] === '</svg>' ? -1 : 1;
    if (depth === 0) {
      return markup.slice(start, start + tag.index + tag[0].length);
    }
  }

  throw new Error(`the SVG holding ${marker} is never closed`);
}
