// What a glb export writes for a set of meshes, without writing it: primitives and materials, with and without
// the palette atlas (glb.js buildAtlas). The scene reply's draw-call estimate reads this, so the number a
// scene prints is the number its export has. No imports: glb.js (the writer) and the scene code share it.

/** Largest texture side that joins the atlas (glb.js writeGLB passes 256). */
export const ATLAS_MAX = 256;

/**
 * May this primitive's texture join the atlas? Decal shells, glass / opacity materials, morph targets and skin
 * weights keep their own; an image texture needs its UVs inside 0..1 (a flat 1x1 colour has no UV to check).
 * The one rule buildAtlas uses.
 */
export function atlasUsable(p) {
  if (p.overlay || p.tex.material || p.morphs || p.skin) return false;
  if (p.tex.width * p.tex.height > 1) for (const v of p.uv) if (v < -1e-4 || v > 1 + 1e-4) return false;
  return true;
}

/** The facts of one mesh group the count needs: {key, overlay, usable, w, h}. */
export const groupFacts = (g) => ({ key: g.tex.key, overlay: !!g.overlay, usable: atlasUsable(g), w: g.tex.width, h: g.tex.height });

/**
 * Primitives and materials a glb of these meshes has. meshes: [[groupFacts, ..], ..] (one list per mesh, empty
 * groups left out). atlas: palette atlas on (writeGLB atlas option); palette: project palette ["#rrggbb", ..]
 * (every swatch joins the atlas, used or not). -> {primitives, materials}
 */
export function exportCounts(meshes, { atlas = false, palette = null, maxSize = ATLAS_MAX } = {}) {
  const joins = new Set();
  let atlased = false;
  if (atlas) {
    const users = new Map();
    for (const m of meshes) for (const d of m) {
      if (!users.has(d.key)) users.set(d.key, { ok: true, w: d.w, h: d.h });
      if (!d.usable) users.get(d.key).ok = false;
    }
    const pal = (palette || []).map((hex) => `color:${hex}`);
    const palUsers = pal.filter((k) => users.get(k)?.ok);
    const items = [...users].filter(([k, u]) => u.ok && u.w <= maxSize && u.h <= maxSize && !pal.includes(k)).map(([k]) => k);
    if (items.length + pal.length >= 2) { atlased = true; for (const k of [...items, ...palUsers]) joins.add(k); }
  }
  const mats = new Set();
  let primitives = 0;
  for (const m of meshes) {
    let on = 0;
    for (const d of m) {
      if (atlased && joins.has(d.key)) { on++; continue; }
      primitives++;
      mats.add(d.overlay ? `ov:${d.key}` : d.key);
    }
    if (on) { primitives++; mats.add('atlas'); }
  }
  return { primitives, materials: mats.size };
}
