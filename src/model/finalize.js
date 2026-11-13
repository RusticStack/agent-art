// World UVs after placement (tiling, trim sheets), CTM and overlay baking: finalize (moved from
// model3d.js).
import { applyCTM } from '../ctm.js';
import { cross, dot, len, norm, mT, vec3 } from './math.js';
import { Mesh } from './mesh.js';
import { tileBasis } from './faces.js';
import { applyOverlays } from './overlays.js';
import { curTexelScale } from './style.js';
import { scatterUV } from './grimescatter.js';

// ---------- world UVs (after placement) ----------
/**
 * Recompute UVs of world-tiled faces from their final positions: seamless across pieces. ts =
 * texels per model unit (1 in pixel; smooth: texel_density / 32, set by buildModel).
 */
export function worldUV(mesh, ts = curTexelScale()) {
  for (const g of mesh.groups.values()) {
    if (!g.faces) continue;
    const W = g.tex.ctm ? g.tex.ctm.tile : g.tex.width, H = g.tex.ctm ? g.tex.ctm.tile : g.tex.height;
    for (const f of g.faces) {
      if (f.mode === 1 && f.uvo) scatterUV(g, f, ts);   // X12: a scattered grime face: its own offset and turn
      else if (f.mode === 1) {
        const { t, b } = tileBasis(f.n);
        for (let v = f.v; v < f.v + f.vc; v++) {
          const p = [g.pos[v * 3], g.pos[v * 3 + 1], g.pos[v * 3 + 2]];
          g.uv[v * 2] = (dot(p, t) * ts) / W; g.uv[v * 2 + 1] = (-dot(p, b) * ts) / H;
        }
      } else if (f.mode === 2) for (let v = f.v; v < f.v + f.vc; v++) g.uv[v * 2 + 1] = (-g.pos[v * 3 + 1] * ts) / H;
      else if (f.mode === 3) trimUV(g, f, ts);
    }
  }
}
/**
 * Trim-sheet face (mode 3): u runs along the face's longest edge at world scale (1 texel = scale
 * px, seamless along a run), v spans the face's width fitted into the strip rows [y, y + h).
 */
function trimUV(g, f, ts) {
  const { y0, h, W, H, scale, flip } = f.trim;
  let best = null, bl = 0;
  for (let k = 0; k < f.vc; k++) {
    const a = f.v + k, b = f.v + ((k + 1) % f.vc);
    const e = [g.pos[b * 3] - g.pos[a * 3], g.pos[b * 3 + 1] - g.pos[a * 3 + 1], g.pos[b * 3 + 2] - g.pos[a * 3 + 2]], l = len(e);
    if (l > bl + 1e-6) { bl = l; best = e; }
  }
  if (!best) return;
  // along: the longest edge, signed so runs read the same way (+x, +z, then +y first)
  let al = norm(best);
  const lead = Math.abs(al[0]) > 1e-3 ? al[0] : Math.abs(al[2]) > 1e-3 ? al[2] : al[1];
  if (lead < 0) al = al.map((v) => -v);
  const ac = norm(cross(f.n, al));
  let c0 = Infinity, c1 = -Infinity;
  for (let v = f.v; v < f.v + f.vc; v++) { const c = dot([g.pos[v * 3], g.pos[v * 3 + 1], g.pos[v * 3 + 2]], ac); c0 = Math.min(c0, c); c1 = Math.max(c1, c); }
  const e = 0.02;
  for (let v = f.v; v < f.v + f.vc; v++) {
    const p = [g.pos[v * 3], g.pos[v * 3 + 1], g.pos[v * 3 + 2]];
    let s = (dot(p, ac) - c0) / (c1 - c0 || 1);
    if (flip) s = 1 - s;
    g.uv[v * 2] = (dot(p, al) * ts) / (W * scale);
    g.uv[v * 2 + 1] = (y0 + e + s * (h - 2 * e)) / H;
  }
}

/**
 * Bake world UVs, CTM tiles and overlay shells into a placed mesh (call once, after placement).
 * origin: world point of the texture / CTM cell lattice. Default [grid/2, 0, grid/2]: kit pieces
 * are centred on their cell, so tile edges land on piece edges (floor and wall seams).
 */
export function finalize(mesh, ctx, origin = [16, 0, 16]) {
  const O = vec3(origin);
  if (O.some((v) => v)) mesh.transform(mT(-O[0], -O[1], -O[2]));
  try { return finalizeAt(mesh, ctx); } finally { if (O.some((v) => v)) mesh.transform(mT(O[0], O[1], O[2])); }
}
function finalizeAt(mesh, ctx) {
  const add = new Mesh();
  const ctm = applyCTMEmit(mesh, add);
  if (ctm) {
    // rebuild groups without the replaced faces, then add the per-cell CTM faces
    for (const g of mesh.groups.values()) if (g.faces && g.faces.some((f) => ctm.drop.has(f))) rebuildGroup(g, ctm.drop);
    mesh.add(add);
  }
  worldUV(mesh);
  const shells = applyOverlays(mesh, ctx);
  return { ctm_cells: ctm ? ctm.cells : 0, overlay_shells: shells };
}
function applyCTMEmit(mesh, add) {
  return applyCTM(mesh, (tex, P, n, UV, src) => {
    const f = add.face(tex, P, n, UV, n, 0);
    for (const k of ['pid', 'tag', 'ov', 'mat', 'node', 'pi', 'soft', 'crease', 'nm', 'hard']) if (src[k] !== undefined) f[k] = src[k];
    f.ctm = true;
  });
}
function rebuildGroup(g, drop) {
  const pos = [], nrm = [], uv = [], idx = [], faces = [];
  for (const f of g.faces) {
    if (drop.has(f)) continue;
    const base = pos.length / 3, i0 = idx.length;
    for (let v = f.v; v < f.v + f.vc; v++) { pos.push(g.pos[v * 3], g.pos[v * 3 + 1], g.pos[v * 3 + 2]); nrm.push(g.nrm[v * 3], g.nrm[v * 3 + 1], g.nrm[v * 3 + 2]); uv.push(g.uv[v * 2], g.uv[v * 2 + 1]); }
    for (let i = f.i; i < f.i + f.ic; i++) idx.push(g.idx[i] - f.v + base);
    faces.push({ ...f, v: base, i: i0 });
  }
  Object.assign(g, { pos, nrm, uv, idx, faces });
}

export { rebuildGroup };
