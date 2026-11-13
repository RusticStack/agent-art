// X8 item 4: occlusion through a fitted camera. form {visible:{cam, size?}} (and a line in overlay replies): per mass,
// the share of its projected pixels the camera really sees and the faces that cover the rest, so an author learns
// that a slab's top face hides its neighbours without rendering. Masses you see through (glass, canopy, holo) never
// cover; hidden masses are left out.
import { triangulatePoly } from './form.js';
import { rodMeshes } from './formrod.js';

const r3 = (x) => Math.round(x * 1000) / 1000;
const VTEX = { key: 'visible', name: 'visible', width: 1, height: 1 };
/** The triangles (metres) of one rod mass's tubes and clips (not its mirror twin), face id "<id>.rod". */
function rodTris(R, P) {
  const L = [];
  for (const q of rodMeshes(R.rod, P, 1, VTEX, R.id).meshes) for (const g of q.groups.values()) for (let i = 0; i + 2 < g.idx.length; i += 3) {
    const v = (j) => [g.pos[g.idx[i + j] * 3], g.pos[g.idx[i + j] * 3 + 1], g.pos[g.idx[i + j] * 3 + 2]];
    L.push({ A: v(0), B: v(1), C: v(2), face: `${R.id}.rod` });
  }
  return L;
}

/**
 * built = buildForm result, cam = camOf camera, opts.size = the longest raster side (px, default 400), opts.seeThrough(m) =
 * a mass that never covers (glass, canopy, holo).
 * -> {cam, raster:[w,h], masses:[{mass, px, visible, covered_by?:[{mass, face, share}]}], hidden:[..], warnings?}
 */
export function visibility(built, cam, camName, opts = {}) {
  const S = Math.max(64, Math.min(1024, Math.round(Number(opts.size ?? 400)))), sc = S / Math.max(cam.W, cam.H);
  const W = Math.max(8, Math.round(cam.W * sc)), H = Math.max(8, Math.round(cam.H * sc));
  const P = built.P;
  // INT8: X10 rod masses (cables, hoses) are masses too: their tubes (metres) cover and are covered like faces
  const rods = (built.rods || []).filter((R) => !R.hidden).map((R) => ({ id: R.id, material: R.material, polys: [], rodTris: rodTris(R, P) }));
  // Y3 (2e): blueprint parts and placed models (opts.extra: [{id, kind, partTris:[{A,B,C,face}], see?}]) cover and are covered too
  const masses = [...built.masses.filter((m) => !m.hidden), ...rods, ...(opts.extra || [])];
  const tris = masses.map((m) => {
    if (m.rodTris) return m.rodTris;
    if (m.partTris) return m.partTris;
    const L = [];
    for (const p of m.polys) { const Q = p.ids.map((id) => P.get(id)); for (const t of triangulatePoly(Q)) L.push({ A: Q[t[0]], B: Q[t[1]], C: Q[t[2]], face: p.id }); }
    return L;
  });
  const raster = (t, fn) => {
    const p = [t.A, t.B, t.C].map((X) => cam.project(X));
    if (p.some((q) => !q)) return;
    const s = p.map((q) => [q[0] * sc, q[1] * sc, q[2]]);
    const d = (s[1][0] - s[0][0]) * (s[2][1] - s[0][1]) - (s[2][0] - s[0][0]) * (s[1][1] - s[0][1]);
    if (Math.abs(d) < 1e-12) return;
    const x0 = Math.max(0, Math.floor(Math.min(s[0][0], s[1][0], s[2][0]))), x1 = Math.min(W - 1, Math.ceil(Math.max(s[0][0], s[1][0], s[2][0])));
    const y0 = Math.max(0, Math.floor(Math.min(s[0][1], s[1][1], s[2][1]))), y1 = Math.min(H - 1, Math.ceil(Math.max(s[0][1], s[1][1], s[2][1])));
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const px = x + 0.5, py = y + 0.5, w0 = ((s[1][0] - px) * (s[2][1] - py) - (s[2][0] - px) * (s[1][1] - py)) / d, w1 = ((s[2][0] - px) * (s[0][1] - py) - (s[0][0] - px) * (s[2][1] - py)) / d, w2 = 1 - w0 - w1;
      if (w0 < -1e-9 || w1 < -1e-9 || w2 < -1e-9) continue;
      // perspective-correct depth: 1/z interpolates linearly
      const z = 1 / (w0 / s[0][2] + w1 / s[1][2] + w2 / s[2][2]);
      fn(y * W + x, z);
    }
  };
  // nearest opaque surface per pixel: mass index + face id
  const zb = new Float64Array(W * H).fill(Infinity), mi = new Int32Array(W * H).fill(-1), fi = new Array(W * H);
  masses.forEach((m, k) => { if (opts.seeThrough && opts.seeThrough(m)) return; for (const t of tris[k]) raster(t, (q, z) => { if (z < zb[q]) { zb[q] = z; mi[q] = k; fi[q] = t.face; } }); });
  const rows = [], mark = new Uint8Array(W * H), zm = new Float64Array(W * H);
  masses.forEach((m, k) => {
    mark.fill(0); zm.fill(Infinity);
    for (const t of tris[k]) raster(t, (q, z) => { mark[q] = 1; if (z < zm[q]) zm[q] = z; });
    let n = 0, seen = 0;
    const by = new Map();
    for (let q = 0; q < W * H; q++) {
      if (!mark[q]) continue;
      n++;
      if (mi[q] === k || zm[q] <= zb[q] * (1 + 1e-6) + 1e-9) { seen++; continue; }
      const key = `${masses[mi[q]].id}|${fi[q]}`; by.set(key, (by.get(key) ?? 0) + 1);
    }
    if (!n) { rows.push({ mass: m.id, ...(m.kind ? { kind: m.kind } : {}), px: 0, visible: 0, note: 'outside the image' }); return; }
    const cov = [...by.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([key, c]) => { const [mm, f] = key.split('|'); return { mass: mm, face: f, share: r3(c / n) }; });
    rows.push({ mass: m.id, ...(m.kind ? { kind: m.kind } : {}), px: Math.round(n / (sc * sc)), visible: r3(seen / n), ...(cov.length ? { covered_by: cov } : {}), order: k });
  });
  const hidden = rows.filter((r) => r.px > 0 && r.visible < 0.05);
  const warnings = hidden.map((r) => {
    const c = r.covered_by?.[0], later = c && masses.findIndex((m) => m.id === c.mass) > r.order;
    return `${r.mass} is hidden from ${camName}${c ? ` behind ${c.mass} (face ${c.face}${later ? ', authored after it' : ''})` : ''}: give that face less depth or move it`;
  });
  const out = rows.map(({ order, ...r }) => r).sort((a, b) => a.visible - b.visible);
  return { cam: camName, raster: [W, H], masses: out.slice(0, 16), ...(out.length > 16 ? { more: out.length - 16 } : {}), ...(warnings.length ? { warnings: warnings.slice(0, 8) } : {}) };
}
/** One line for an overlay reply. */
export function visibilityLine(v) {
  const hid = (v.warnings || []).length, part = v.masses.filter((r) => r.visible >= 0.05 && r.visible < 0.5).length;
  if (!hid && !part) return `from ${v.cam} every mass is mostly seen`;
  return `${hid ? `${hid} mass${hid > 1 ? 'es' : ''} hidden (${v.warnings.slice(0, 2).join('; ')})` : ''}${hid && part ? '; ' : ''}${part ? `${part} mostly covered` : ''}: form {visible:{cam:"${v.cam}"}} lists what covers what`;
}

/**
 * Y3 (2e): the parts of a built model that are not the form (blueprint parts, primitives, placed models) as extra
 * masses for visibility(): one per part id (a blueprint path "bp:<id>" answers to <id>), triangles in metres.
 * mesh = the built model mesh (faces tagged with their part index pi), parts = def.parts, k = units per metre.
 */
export function partMasses(mesh, parts, k, shift = [0, 0, 0]) {
  const by = new Map();
  const labelOf = (pi) => { const p = parts[pi]; if (!p) return { id: 'other parts', kind: 'part' }; if (p.type === 'form') return null; const raw = typeof p.id === 'string' ? p.id : typeof p.name === 'string' ? p.name : p.type === 'model' && typeof p.model === 'string' ? p.model : `part${pi}`; return { id: raw.startsWith('bp:') ? raw.slice(3) : raw, kind: p.type === 'model' ? 'model' : 'part' }; };
  for (const g of mesh.groups.values()) {
    if (g.overlay) continue;
    const spec = (g.tex && g.tex.material) || null, tr = Number(g.tex?.v2?.transmission?.factor ?? 0) || 0, see = !!(spec && (spec.glass || (spec.blend && spec.opacity < 1))) || tr > 0;
    const v = (i) => [(g.pos[i * 3] - shift[0]) / k, (g.pos[i * 3 + 1] - shift[1]) / k, (g.pos[i * 3 + 2] - shift[2]) / k];
    const put = (pi, i0, i1) => {
      const L = labelOf(pi);
      if (!L) return;
      let e = by.get(L.id);
      if (!e) by.set(L.id, (e = { id: L.id, kind: L.kind, tris: [], seeN: 0 }));
      for (let i = i0; i + 2 < i1; i += 3) { e.tris.push({ A: v(g.idx[i]), B: v(g.idx[i + 1]), C: v(g.idx[i + 2]), face: L.id }); if (see) e.seeN++; }
    };
    if (g.faces && g.faces.length) for (const f of g.faces) put(f.pi === undefined ? -1 : f.pi, f.i, f.i + f.ic);
    else put(-1, 0, g.idx.length);
  }
  return [...by.values()].filter((e) => e.tris.length).map((e) => ({ id: e.id, kind: e.kind, polys: [], partTris: e.tris, see: e.seeN * 2 > e.tris.length }));
}
