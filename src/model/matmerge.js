// X11: material merge. Wear (edge wear, worn edges, cavities) makes a small solid-colour texture per base material, so
// a model with a dozen close paint colours ends up with 30-70 materials (draw calls). After the build, generated wear
// variants that are one flat colour (every texel the same colour, metal and roughness) merge when they look the same:
// colour within COLOR_TOL / 255 per channel and metal / roughness within METAL_TOL / 255 of the first variant of
// the cluster (that variant's texture is kept). Painted textures, user materials and overlays are never merged.
// The model option merge_materials:false keeps every variant.
export const COLOR_TOL = 6, METAL_TOL = 13;
export const MERGE_POLICY = `wear variants of one flat colour merge when colour is within ${COLOR_TOL}/255 per channel and metal / rough within ${(METAL_TOL / 255).toFixed(2)}`;
const SKIP = new Set(['key', 'name', 'width', 'height', 'data', 'imageKey', 'metalData', 'roughData', 'gen', 'wearBase', 'wearRoot']);
const GROUP_KEYS = new Set(['tex', 'pos', 'nrm', 'uv', 'idx', 'faces', 'ao']);

/** The one value of a uniform RGBA buffer ([r, g, b, a]), or null when the texels differ. */
function uniform(d) {
  if (!d) return [];
  const v = [d[0], d[1], d[2], d[3]];
  for (let i = 4; i < d.length; i += 4) if (d[i] !== v[0] || d[i + 1] !== v[1] || d[i + 2] !== v[2] || d[i + 3] !== v[3]) return null;
  return v;
}
/** A mergeable group: -> {flags, rgb, metal, rough} or null. */
function candidate(g) {
  const t = g.tex;
  if (g.overlay || !g.faces || !t || !t.gen || !(t.wearBase || t.wornEdge)) return null;
  if (Object.keys(g).some((k) => !GROUP_KEYS.has(k))) return null;
  const c = uniform(t.data), m = uniform(t.metalData), r = uniform(t.roughData);
  if (!c || !m || !r || !c.length) return null;
  const flags = JSON.stringify(Object.keys(t).filter((k) => !SKIP.has(k)).sort().map((k) => [k, t[k] !== null && typeof t[k] === 'object' ? '#' : t[k]])) + `|m${m.length ? 1 : 0}|r${r.length ? 1 : 0}`;
  return { flags, rgb: c.slice(0, 4), metal: m[0], rough: r[0] };
}
/**
 * Merge look-alike wear variants in place. -> {before, after, merged:[{into, from:[names]}]} (merged empty when nothing merged).
 */
export function mergeMaterials(mesh) {
  const before = mesh.groups.size, clusters = [];
  for (const [key, g] of [...mesh.groups]) {
    const c = candidate(g);
    if (!c) continue;
    const near = (a) => a.c.flags === c.flags && a.c.rgb.every((v, k) => Math.abs(v - c.rgb[k]) <= (k < 3 ? COLOR_TOL : 0)) && (a.c.metal === undefined || Math.abs(a.c.metal - c.metal) <= METAL_TOL) && (a.c.rough === undefined || Math.abs(a.c.rough - c.rough) <= METAL_TOL);
    const into = clusters.find(near);
    if (!into) { clusters.push({ g, c, from: [] }); continue; }
    append(into.g, g);
    into.from.push(g.tex.name);
    mesh.groups.delete(key);
  }
  const merged = clusters.filter((k) => k.from.length).map((k) => ({ into: k.g.tex.name, from: k.from }));
  return { before, after: mesh.groups.size, merged };
}
/** Group b's triangles appended to group a (positions, normals, uvs, faces, vertex AO). */
function append(a, b) {
  const base = a.pos.length / 3, i0 = a.idx.length, na = base, nb = b.pos.length / 3;
  if (a.ao || b.ao) { a.ao = a.ao ? Array.from(a.ao) : new Array(na).fill(1); const bo = b.ao ? Array.from(b.ao) : new Array(nb).fill(1); for (const v of bo) a.ao.push(v); }
  for (const v of b.pos) a.pos.push(v);
  for (const v of b.nrm) a.nrm.push(v);
  for (const v of b.uv) a.uv.push(v);
  for (const i of b.idx) a.idx.push(base + i);
  for (const f of b.faces) a.faces.push({ ...f, v: f.v + base, i: f.i + i0 });
}
