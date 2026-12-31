import { describe, expect, it } from 'vitest';

import { modelFigureHtml, parseMesh } from '../src/lib/widgets/model3d';

const obj = ['# a square', 'v 0 0 0', 'v 2 0 0', 'v 2 2 0', 'v 0 2 0', 'vt 0 0', 'vn 0 0 1', 'o plate', 'f 1/1/1 2/1/1 3/1/1 4/1/1'].join('\n');
const stl = ['solid tri', 'facet normal 0 0 1', 'outer loop', 'vertex 0 0 0', 'vertex 2 0 0', 'vertex 0 2 0', 'endloop', 'endfacet', 'endsolid tri'].join('\n');

const coordinates = 3;
const squareVertices = 4;
const unitDecimals = 3;

describe('parseMesh', () => {
  it('reads OBJ, triangulating polygons as a fan and ignoring non-geometry lines', () => {
    const mesh = parseMesh(obj, 'obj');
    expect(mesh.vertices).toHaveLength(squareVertices * coordinates);
    expect(mesh.faces).toEqual([0, 1, 2, 0, 2, squareVertices - 1]);
  });

  it('reads negative OBJ indices relative to the vertices read so far', () => {
    expect(parseMesh('v 0 0 0\nv 1 0 0\nv 0 1 0\nf -3 -2 -1', 'obj').faces).toEqual([0, 1, 2]);
  });

  it('reads ASCII STL', () => {
    const mesh = parseMesh(stl, 'stl');
    expect(mesh.faces).toEqual([0, 1, 2]);
    expect(mesh.vertices).toHaveLength(coordinates * coordinates);
  });

  it('centres the model on the origin and scales it into a unit sphere', () => {
    const { vertices } = parseMesh(obj, 'obj');
    const radii = Array.from({ length: vertices.length / coordinates }, (_, i) => Math.hypot(...vertices.slice(i * coordinates, i * coordinates + coordinates)));
    expect(Math.max(...radii)).toBeCloseTo(1, unitDecimals);
    expect(vertices[0]).toBeLessThan(0);
  });

  it('fails loudly on bad input', () => {
    expect(() => parseMesh('', 'obj')).toThrow(/no vertices/);
    expect(() => parseMesh('v 0 0 0\nv 1 0 0\nv 0 1 0', 'obj')).toThrow(/no faces/);
    expect(() => parseMesh('v 0 0 x', 'obj')).toThrow(/line 1/);
    expect(() => parseMesh('v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 9', 'obj')).toThrow(/line 4.*index 9/);
    expect(() => parseMesh('v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2', 'obj')).toThrow(/line 4/);
    expect(() => parseMesh('solid x\nendsolid x', 'stl')).toThrow(/no facets/);
    expect(() => parseMesh('\u0000\u0001binary', 'stl')).toThrow(/ASCII/);
    expect(() => parseMesh(stl.replace('vertex 0 2 0\n', ''), 'stl')).toThrow(/multiple of three/);
  });
});

describe('modelFigureHtml', () => {
  const mesh = parseMesh(obj, 'obj');
  const html = modelFigureHtml(mesh, { description: 'A flat square plate.', title: 'A <plate>' });

  it('reads without scripts: caption and description, with no private repository link', () => {
    expect(html).toContain('<figure class="model">');
    expect(html).toContain('A &lt;plate&gt;');
    expect(html).toContain('A flat square plate.');
    expect(html).not.toContain('github.com/octocat/my-site');
    expect(html).not.toContain('model-source');
  });

  it('carries the geometry as inert JSON that cannot close its own element', () => {
    expect(html).toMatch(/<script type="application\/json" class="model-data">\{"vertices":\[[^\]]+\],"faces":\[0,1,2,0,2,3\]\}<\/script>/);
  });

  it('requires a title and a description', () => {
    expect(() => modelFigureHtml(mesh, { description: ' ', title: 'T' })).toThrow(/description/);
    expect(() => modelFigureHtml(mesh, { description: 'D', title: ' ' })).toThrow(/title/);
  });
});
