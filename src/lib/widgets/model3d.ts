export interface Mesh {
  /* Triangle corner indices into `vertices`, three per face. */
  readonly faces: readonly number[];
  /* Flat x, y, z triples, centred on the origin and scaled so the farthest vertex is at distance 1. */
  readonly vertices: readonly number[];
}

export type MeshFormat = 'obj' | 'stl';

/** A page ships its models inline, so the size is bounded: past this a model needs simplifying, not a bigger page. */
export const maxTriangles = 20_000;

const decimals = 4;
const minVertexFields = 3;
const half = 2;
const triangleCorners = 3;

function number(field: string | undefined, where: string): number {
  const value = Number(field);
  if (field === undefined || field === '' || !Number.isFinite(value)) {
    throw new Error(`${where}: "${field ?? ''}" is not a number`);
  }

  return value;
}

/* Every index used here is derived from the array's own length, so a miss is a defect in this module and fails loudly. */
function at(values: readonly number[], index: number): number {
  const value = values[index];
  if (value === undefined) {
    throw new Error(`internal error: index ${String(index)} is outside a list of ${String(values.length)}`);
  }

  return value;
}

interface Raw {
  readonly faces: number[];
  readonly vertices: number[];
}

function readObj(text: string): Raw {
  const vertices: number[] = [];
  const faces: number[] = [];
  text.split('\n').forEach((raw, index) => {
    const where = `OBJ line ${String(index + 1)}`;
    const [keyword, ...fields] = raw.trim().split(/\s+/u);
    if (keyword === 'v') {
      if (fields.length < minVertexFields) {
        throw new Error(`${where}: a vertex needs x, y and z`);
      }
      vertices.push(number(fields[0], where), number(fields[1], where), number(fields[2], where));
    } else if (keyword === 'f') {
      if (fields.length < minVertexFields) {
        throw new Error(`${where}: a face needs at least three vertices`);
      }
      const count = vertices.length / minVertexFields;
      const corners = fields.map((field) => {
        const given = number(field.split('/')[0], where);
        const resolved = given < 0 ? count + given : given - 1;
        if (!Number.isInteger(resolved) || resolved < 0 || resolved >= count) {
          throw new Error(`${where}: vertex index ${String(given)} does not exist`);
        }

        return resolved;
      });
      for (let corner = 1; corner < corners.length - 1; corner += 1) {
        const [anchor, second, third] = [corners[0], corners[corner], corners[corner + 1]];
        if (anchor === undefined || second === undefined || third === undefined) {
          throw new Error(`${where}: a face needs at least three vertices`);
        }
        faces.push(anchor, second, third);
      }
    }
  });

  return { faces, vertices };
}

function readStl(text: string): Raw {
  if (!text.trimStart().startsWith('solid') || text.includes('\u0000')) {
    throw new Error('STL must be the ASCII format (it starts with "solid"); binary STL is not supported');
  }
  const vertices: number[] = [];
  text.split('\n').forEach((raw, index) => {
    const [keyword, ...fields] = raw.trim().split(/\s+/u);
    if (keyword === 'vertex') {
      const where = `STL line ${String(index + 1)}`;
      if (fields.length < minVertexFields) {
        throw new Error(`${where}: a vertex needs x, y and z`);
      }
      vertices.push(number(fields[0], where), number(fields[1], where), number(fields[2], where));
    }
  });
  const corners = vertices.length / minVertexFields;
  if (corners === 0) {
    throw new Error('STL has no facets');
  }
  if (!Number.isInteger(corners / triangleCorners)) {
    throw new Error('STL vertex count is not a multiple of three');
  }

  return { faces: Array.from({ length: corners }, (_unused, corner) => corner), vertices };
}

/**
 * Reads an ASCII Wavefront OBJ or ASCII STL model and normalises it for the viewer: polygons become triangles, and the model is centred on the origin and scaled into the unit sphere.
 * @param text - The file text.
 * @param format - Which format the text is in.
 * @returns The mesh.
 * @throws Error - naming the line when a vertex or face is malformed or refers to a vertex that does not exist, and when the model has no vertices, no faces, or more than `maxTriangles`.
 */
export function parseMesh(text: string, format: MeshFormat): Mesh {
  const raw = format === 'obj' ? readObj(text) : readStl(text);
  if (raw.vertices.length === 0) {
    throw new Error('model has no vertices');
  }
  if (raw.faces.length === 0) {
    throw new Error('model has no faces');
  }
  if (raw.faces.length / triangleCorners > maxTriangles) {
    throw new Error(`model has more than ${String(maxTriangles)} triangles; simplify it`);
  }
  const lows = [Infinity, Infinity, Infinity];
  const highs = [-Infinity, -Infinity, -Infinity];
  raw.vertices.forEach((value, index) => {
    const axis = index % minVertexFields;
    lows[axis] = Math.min(at(lows, axis), value);
    highs[axis] = Math.max(at(highs, axis), value);
  });
  const centred = raw.vertices.map((value, index) => {
    const axis = index % minVertexFields;

    return value - (at(lows, axis) + at(highs, axis)) / half;
  });
  let radius = 0;
  for (let vertex = 0; vertex < centred.length; vertex += minVertexFields) {
    radius = Math.max(radius, Math.hypot(at(centred, vertex), at(centred, vertex + 1), at(centred, vertex + 2)));
  }
  const scale = radius === 0 ? 1 : 1 / radius;

  return { faces: raw.faces, vertices: centred.map((value) => Number((value * scale).toFixed(decimals))) };
}

export interface ModelFigureInput {
  /* Text description, required so the model is not visual-only. */
  readonly description: string;
  readonly title: string;
}

function escapeHtml(text: string): string {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
}

/**
 * The figure for a model: caption and text description, which is all that shows without scripts, and the geometry as inert JSON for the lazily started viewer.
 * @param mesh - A parsed model.
 * @param input - Title and description.
 * @returns A `<figure class="model">` element.
 * @throws Error - when the title or description is empty.
 */
export function modelFigureHtml(mesh: Mesh, input: ModelFigureInput): string {
  if (input.title.trim() === '') {
    throw new Error('a model needs a title');
  }
  if (input.description.trim() === '') {
    throw new Error('a model needs a text description');
  }
  /* `<` is escaped inside the JSON so the data can never end its own script element. */
  const json = JSON.stringify({ vertices: mesh.vertices, faces: mesh.faces }).replaceAll('<', '\\u003c');

  return `<figure class="model"><figcaption>${escapeHtml(input.title)}</figcaption><p class="model-description">${escapeHtml(input.description.trim())}</p><script type="application/json" class="model-data">${json}</script></figure>`;
}
