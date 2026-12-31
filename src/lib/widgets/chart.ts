import { tokens } from '../../styles/tokens';

import { parseCsv } from './csv';

export interface ChartSpec {
  readonly kind: 'bar' | 'line';
  /* Column holding the category or x value. */
  readonly x: string;
  /* Columns holding the numeric series, each one drawn. */
  readonly y: readonly string[];
}

export interface Chart {
  readonly categories: readonly string[];
  readonly series: readonly { readonly name: string; readonly values: readonly number[] }[];
}

const width = 640;
const height = 360;
const margin = { bottom: 56, left: 56, right: 16, top: 16 };
const barGap = 0.2;
const tickCount = 5;
const decimals = 2;
const half = 2;
const labelGap = 8;
const labelBaseline = 4;
const categoryOffset = 18;

/**
 * Reads a chart from CSV data, validating that every named column exists and every series value is a number.
 * @param csv - The CSV text, header first.
 * @param spec - Which columns to chart and how.
 * @returns The categories and series.
 * @throws Error - when a column is missing, a row is short or a value is not a finite number.
 */
export function readChart(csv: string, spec: ChartSpec): Chart {
  const [header, ...rows] = parseCsv(csv);
  if (header === undefined) {
    throw new Error('chart data has no header row');
  }
  const column = (name: string): number => {
    const found = header.indexOf(name);
    if (found === -1) {
      throw new Error(`chart data has no column "${name}" (columns: ${header.join(', ')})`);
    }

    return found;
  };
  const xIndex = column(spec.x);
  const series = spec.y.map((name) => {
    const index = column(name);

    return {
      name,
      values: rows.map((row, line) => {
        const value = Number(row[index]);
        if (row[index] === undefined || row[index] === '' || !Number.isFinite(value)) {
          throw new Error(`chart data row ${String(line + 2)}, column "${name}": "${row[index] ?? ''}" is not a number`);
        }

        return value;
      }),
    };
  });

  return { categories: rows.map((row) => row[xIndex] ?? ''), series };
}

function escapeXml(text: string): string {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
}

function round(value: number): string {
  return String(Number(value.toFixed(decimals)));
}

/* Palette tuned to keep >= 3:1 non-text contrast against both light (#f5f5f4/#ffffff) and dark (#242424/#000000) page backgrounds. */
const seriesColours = ['#4d84c4', '#c4572d', '#4d8f5b', '#9666b5'] as const;
const swatchSize = 12;

/**
 * The colour a series is drawn in, shared by the drawing and its legend so the two cannot disagree; the palette repeats past its end.
 * @param index - The series' zero-based position in the chart.
 * @returns A hex colour.
 * @throws Error - when the index is negative or not an integer, since no series sits there.
 */
export function seriesColour(index: number): string {
  const colour = seriesColours[index % seriesColours.length];
  if (colour === undefined) {
    throw new Error(`no series colour for index ${String(index)}`);
  }

  return colour;
}

/**
 * Draws a chart as a self-contained SVG with a text alternative, deterministic for equal input, so the committed github.com figure and the interactive chart derive from one function.
 * @param chart - The data.
 * @param spec - Bar or line.
 * @param title - Accessible title.
 * @returns SVG markup.
 */
export function chartSvg(chart: Chart, spec: ChartSpec, title: string): string {
  const all = chart.series.flatMap((s) => s.values);
  const top = Math.max(0, ...all);
  const bottom = Math.min(0, ...all);
  const span = top - bottom === 0 ? 1 : top - bottom;
  const plotWidth = width - margin.left - margin.right;
  const plotHeight = height - margin.top - margin.bottom;
  const y = (value: number): number => margin.top + plotHeight - ((value - bottom) / span) * plotHeight;
  const slot = plotWidth / Math.max(1, chart.categories.length);
  const parts: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${String(width)} ${String(height)}" role="img" aria-labelledby="t" style="max-width:100%;height:auto;color:inherit">`,
    `<title id="t">${escapeXml(title)}</title>`,
    `<rect width="${String(width)}" height="${String(height)}" fill="var(--mantine-color-body, ${tokens.light.background})"/>`,
  ];
  for (let tick = 0; tick <= tickCount; tick += 1) {
    const value = bottom + (span * tick) / tickCount;
    parts.push(
      `<line x1="${String(margin.left)}" x2="${String(width - margin.right)}" y1="${round(y(value))}" y2="${round(y(value))}" stroke="currentColor" stroke-opacity="0.2"/>`,
      `<text x="${String(margin.left - labelGap)}" y="${round(y(value) + labelBaseline)}" text-anchor="end" font-size="11" fill="currentColor">${round(value)}</text>`,
    );
  }
  chart.categories.forEach((category, index) => {
    parts.push(`<text x="${round(margin.left + slot * index + slot / half)}" y="${String(height - margin.bottom + categoryOffset)}" text-anchor="middle" font-size="11" fill="currentColor">${escapeXml(category)}</text>`);
  });
  chart.series.forEach((series, seriesIndex) => {
    const fill = seriesColour(seriesIndex);
    if (spec.kind === 'bar') {
      const barWidth = (slot * (1 - barGap)) / chart.series.length;
      series.values.forEach((value, index) => {
        const x = margin.left + slot * index + (slot * barGap) / half + barWidth * seriesIndex;
        parts.push(`<rect x="${round(x)}" y="${round(Math.min(y(value), y(0)))}" width="${round(barWidth)}" height="${round(Math.abs(y(value) - y(0)))}" fill="${fill}"/>`);
      });
    } else {
      const points = series.values.map((value, index) => `${round(margin.left + slot * index + slot / half)},${round(y(value))}`);
      parts.push(`<polyline points="${points.join(' ')}" fill="none" stroke="${fill}" stroke-width="2"/>`);
    }
  });
  parts.push('</svg>');

  return `${parts.join('\n')}\n`;
}

/**
 * The chart's data as a markdown table, the text alternative GitHub renders and the site shows beside the figure.
 * @param chart - The data.
 * @param spec - Which column is the category.
 * @returns A GitHub-flavoured markdown table.
 */
export function chartTable(chart: Chart, spec: ChartSpec): string {
  const head = `| ${[spec.x, ...chart.series.map((s) => s.name)].join(' | ')} |`;
  const rule = `| ${[spec.x, ...chart.series.map((s) => s.name)].map(() => '---').join(' | ')} |`;
  const rows = chart.categories.map((category, index) => `| ${[category, ...chart.series.map((s) => String(s.values[index] ?? ''))].join(' | ')} |`);

  return [head, rule, ...rows].join('\n');
}

/**
 * The chart's data as an HTML table, for the site next to the figure.
 * @param chart - The data.
 * @param spec - Which column is the category.
 * @returns A `<table>` with escaped cells.
 */
export function chartTableHtml(chart: Chart, spec: ChartSpec): string {
  const head = [spec.x, ...chart.series.map((s) => s.name)].map((name) => `<th>${escapeXml(name)}</th>`).join('');
  const rows = chart.categories.map((category, index) => `<tr><td>${escapeXml(category)}</td>${chart.series.map((s) => `<td>${String(s.values[index] ?? '')}</td>`).join('')}</tr>`);

  return `<table><thead><tr>${head}</tr></thead><tbody>${rows.join('')}</tbody></table>`;
}

/**
 * The key to a chart with two or more series: each series' name beside a swatch of its colour, as HTML text so it stays legible however narrow the column scales the drawing.
 * @param chart - The data.
 * @returns A `<ul class="chart-legend">` list, or an empty string for a single series, whose name the title and table already give.
 */
export function chartLegendHtml(chart: Chart): string {
  if (chart.series.length < 2) {
    return '';
  }
  const size = String(swatchSize);
  const items = chart.series.map((series, index) => `<li><svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" aria-hidden="true" focusable="false"><rect width="${size}" height="${size}" fill="${seriesColour(index)}"/></svg>${escapeXml(series.name)}</li>`);

  return `<ul class="chart-legend" aria-label="Series">${items.join('')}</ul>`;
}

/**
 * The site's whole chart figure: the drawing, its legend when there is more than one series, then the data table behind a disclosure.
 * @param chart - The data.
 * @param spec - Bar or line, and which column is the category.
 * @param title - Accessible title of the drawing.
 * @returns A `<figure class="chart">` element.
 */
export function chartFigureHtml(chart: Chart, spec: ChartSpec, title: string): string {
  return `<figure class="chart">${chartSvg(chart, spec, title)}${chartLegendHtml(chart)}<details><summary>Data</summary>${chartTableHtml(chart, spec)}</details></figure>`;
}
