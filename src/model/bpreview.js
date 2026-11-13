// blueprint review (V3d): the 2D design check before any 3D exists. Counts per view and kind, empty views, the share
// of boxy paths, the size hierarchy, silhouette complexity, masses with no detail on them, symmetry, and concrete
// "add X here" hints with the bare regions in metres. Short output for weak models.
import { VIEW_NAMES, loopPoints, inPoly, pathDepth } from './bpread.js';
import { expandStamps } from './stamps.js';
import { area2 } from '../poly2d.js';

const r2 = (x) => +x.toFixed(2);
const bbox = (P) => { const b = [Infinity, Infinity, -Infinity, -Infinity]; for (const [u, v] of P) { b[0] = Math.min(b[0], u); b[1] = Math.min(b[1], v); b[2] = Math.max(b[2], u); b[3] = Math.max(b[3], v); } return b; };
function hullArea(P) {
  const p = P.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo = [], hi = [];
  for (const q of p) { while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop(); lo.push(q); }
  for (const q of p.slice().reverse()) { while (hi.length >= 2 && cr(hi[hi.length - 2], hi[hi.length - 1], q) <= 0) hi.pop(); hi.push(q); }
  return Math.abs(area2([...lo.slice(0, -1), ...hi.slice(0, -1)]));
}
/** A path that is (close to) its own bounding box: a rectangle or a rounded rectangle. */
const boxy = (P) => { const b = bbox(P), a = (b[2] - b[0]) * (b[3] - b[1]); return a > 0 && Math.abs(area2(P)) / a >= 0.86; };

/** -> {views, boxy_pct, sizes, symmetry_pct, hints} */
export function reviewBlueprint(bp0) {
  const bp = expandStamps(bp0).bp;
  const loops = {};
  for (const v of VIEW_NAMES) {
    loops[v] = [];
    // X6: a ground sheet (ground:true) and the markings on it are not the subject: left out of the review
    const ground = new Set(((bp.views && bp.views[v] && bp.views[v].paths) || []).filter((p) => p && (p.ground === true || (p.cloth && p.ground !== false))).map((p) => p.id));
    for (const p of (bp.views && bp.views[v] && bp.views[v].paths) || []) {
      if (!p || !p.pts || ground.has(p.id) || (p.host !== undefined && ground.has(p.host))) continue;
      let P;
      try { P = loopPoints(p.pts, p.id, p.op === 'groove' && p.open ? 2 : 3); } catch { continue; }
      loops[v].push({ id: p.id, op: p.op ?? 'add', P, area: P.length >= 3 ? Math.abs(area2(P)) : 0, b: bbox(P) });
    }
  }
  // masses: an id drawn in two or more views (build_hull); else the largest add path of a view
  const ids = new Map();
  for (const v of VIEW_NAMES) for (const q of loops[v]) if (q.op === 'add') ids.set(q.id, (ids.get(q.id) || 0) + 1);
  const massIds = new Set([...ids].filter(([, n]) => n >= 2).map(([id]) => id));
  const views = {}, hints = [];
  let all = 0, boxyN = 0, sym = 0, symN = 0;
  const sizes = { big: 0, medium: 0, small: 0 };
  for (const v of VIEW_NAMES) {
    const L = loops[v];
    if (!L.length) { views[v] = { paths: 0 }; hints.push(`the ${v} view is empty: draw it (the ${v === 'front' ? 'cross-section shape' : v === 'top' ? 'planform' : 'profile'} decides the 3D form)`); continue; }
    const masses = L.filter((q) => q.op === 'add' && (massIds.has(q.id) || (!massIds.size && q === L.reduce((m, x) => (x.op === 'add' && x.area > m.area ? x : m), { area: -1 }))));
    const main = masses.reduce((m, x) => (x.area > (m ? m.area : -1) ? x : m), null) ?? L.reduce((m, x) => (x.area > m.area ? x : m));
    const detail = L.filter((q) => !masses.includes(q));
    const counts = { paths: L.length, masses: masses.length, detail: detail.length };
    for (const q of L) counts[q.op] = (counts[q.op] || 0) + 1;
    // boxy share and size classes over the detail paths with an area
    for (const q of detail) {
      if (q.area <= 0) continue;
      all++; if (boxy(q.P)) boxyN++;
      const f = q.area / Math.max(1e-9, main.area);
      if (f >= 0.1) sizes.big++; else if (f >= 0.01) sizes.medium++; else sizes.small++;
    }
    // silhouette complexity of the main mass: corners and how far it is from its convex hull
    const solidity = main.area / Math.max(1e-9, hullArea(main.P));
    counts.silhouette = { points: main.P.length, solidity: r2(solidity) };
    if (main.P.length < 8 && solidity > 0.95) hints.push(`${v} view: the outline of ${main.id} is plain (${main.P.length} points, convex): add steps, notches, a raised spine or pods to the silhouette`);
    // symmetry (top: about the centre line v = 0; front: about u = 0)
    if (v !== 'side') {
      const ax = v === 'top' ? 1 : 0;
      for (const q of detail) {
        if (q.area <= 0) continue;
        symN++;
        const c = [(q.b[0] + q.b[2]) / 2, (q.b[1] + q.b[3]) / 2], m = c.slice(); m[ax] = -m[ax];
        const self = Math.abs(c[ax]) < 0.02 * Math.max(main.b[2] - main.b[0], main.b[3] - main.b[1]);
        if (self || detail.some((o) => o !== q && Math.abs((o.b[0] + o.b[2]) / 2 - m[0]) + Math.abs((o.b[1] + o.b[3]) / 2 - m[1]) < 0.05 * Math.max(1e-6, Math.max(q.b[2] - q.b[0], q.b[3] - q.b[1])) + 0.02)) sym++;
      }
    }
    // the bare part of the main mass: a 12 x 6 grid of cells inside it with no detail path over them
    const B = main.b, nx = 12, ny = 6, cw = (B[2] - B[0]) / nx, ch = (B[3] - B[1]) / ny;
    const bare = [];
    let inside = 0;
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const u = B[0] + (i + 0.5) * cw, w = B[1] + (j + 0.5) * ch;
      if (!inPoly(main.P, u, w)) continue;
      inside++;
      const covered = detail.some((q) => u >= q.b[0] - cw / 2 && u <= q.b[2] + cw / 2 && w >= q.b[1] - ch / 2 && w <= q.b[3] + ch / 2);
      if (!covered) bare.push([i, j]);
    }
    counts.bare_pct = inside ? Math.round((100 * bare.length) / inside) : 0;
    if (bare.length && counts.bare_pct >= 25) {
      // the biggest run of bare cells along u (a row band) as a box in metres
      const byRow = new Map();
      for (const [i, j] of bare) { if (!byRow.has(j)) byRow.set(j, []); byRow.get(j).push(i); }
      let best = null;
      for (const [j, xs] of byRow) { xs.sort((a, b) => a - b); let s = xs[0], prev = xs[0]; for (const x of [...xs.slice(1), Infinity]) { if (x !== prev + 1) { if (!best || prev - s > best[2] - best[1]) best = [j, s, prev]; s = x; } prev = x; } }
      const [U, V] = v === 'side' ? ['z', 'y'] : v === 'top' ? ['z', 'x'] : ['x', 'y'];
      if (best) hints.push(`${v} view: ${counts.bare_pct} % of ${main.id} is bare; ${U} ${r2(B[0] + best[1] * cw)}..${r2(B[0] + (best[2] + 1) * cw)}, ${V} ${r2(B[1] + best[0] * ch)}..${r2(B[1] + (best[0] + 1) * ch)} has nothing: add plates (op add, gap), a recess or vent (op cut, slats) or grooves there`);
    }
    if (detail.length < 3) hints.push(`the ${v} view has ${detail.length} detail paths on its masses: a designed hull reads with 20+ (plates, recesses, vents, grooves, windows)`);
    views[v] = counts;
  }
  const boxy_pct = all ? Math.round((100 * boxyN) / all) : 0;
  if (all >= 6 && boxy_pct >= 70) hints.push(`${boxy_pct} % of the detail paths are rectangles: give plates angled ends, chamfered corners and shapes that follow the outline`);
  if (all >= 6 && !sizes.small) hints.push('no small details (under 1 % of the main mass): add bolts, vents, lights, handles, small panels (stamps)');
  if (all >= 6 && !sizes.medium) hints.push('no medium paths (1-10 % of the main mass): add plates and recesses between the big masses and the small details');
  for (const id of massIds) {
    const has = VIEW_NAMES.some((v) => { const m = loops[v].find((q) => q.id === id); return m && loops[v].some((q) => q.id !== id && !massIds.has(q.id) && inPoly(m.P, (q.b[0] + q.b[2]) / 2, (q.b[1] + q.b[3]) / 2)); });
    if (!has) hints.push(`mass ${id} has no detail paths in any view: draw its plates, recesses and seams`);
  }
  // X1: a part drawn inside a round (revolve) part's radius is buried in 3D though the sheet shows it: warn first
  const buried = [];
  for (const v of VIEW_NAMES) {
    const raw = ((bp.views && bp.views[v] && bp.views[v].paths) || []).filter((p) => p && Array.isArray(p.pts));
    for (const r of raw.filter((p) => p.revolve && (p.op ?? 'add') === 'add')) {
      let RP, rd; try { RP = loopPoints(r.pts, r.id); rd = pathDepth(r); } catch { continue; }
      const vs = RP.map((q) => q[1]), ax = (r.revolve && r.revolve.axis) ?? (Math.min(...vs) + Math.max(...vs)) / 2, mid = rd ? (rd[0] + rd[1]) / 2 : 0;
      const radius = (u) => { let R = 0, hit = false; for (let i = 0; i < RP.length; i++) { const a = RP[i], b = RP[(i + 1) % RP.length]; if ((a[0] - u) * (b[0] - u) > 0 || a[0] === b[0]) continue; hit = true; R = Math.max(R, Math.abs(a[1] + ((b[1] - a[1]) * (u - a[0])) / (b[0] - a[0]) - ax)); } return hit ? R : null; };
      for (const q of raw) {
        if (q === r || q.revolve || q.on !== undefined || !['add', 'line'].includes(q.op ?? 'add')) continue;
        let QP, qd; try { QP = loopPoints(q.pts, q.id); qd = pathDepth(q); } catch { continue; }
        if (!qd || QP.length < 3) continue;
        const b = bbox(QP), probe = [...QP, [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2]], reach = Math.max(Math.abs(qd[0] - mid), Math.abs(qd[1] - mid));
        let need = Infinity;
        const inside = probe.every(([u, w]) => { const R = radius(u); if (R === null || Math.abs(w - ax) >= R) return false; need = Math.min(need, Math.sqrt(R * R - (w - ax) * (w - ax))); return reach < need - 1e-4; });
        if (inside) buried.push(`${v} view: ${q.id} lies inside the round part ${r.id} (it reaches ${r2(reach)} m from its axis, the surface is ${r2(need)} m out there): it is buried in 3D; give it on:"${r.id}" or depth past ${r2(mid + need)} m`);
      }
    }
  }
  hints.unshift(...buried.slice(0, 4));
  const symmetry_pct = symN ? Math.round((100 * sym) / symN) : null;
  if (symmetry_pct !== null && symN >= 4 && symmetry_pct < 60) hints.push(`top / front detail is ${symmetry_pct} % symmetric: mirror:true or a copy on the other side, unless the design is meant to be asymmetric`);
  return { views, boxy_pct, sizes, symmetry_pct, hints: hints.slice(0, 10), ...(hints.length > 10 ? { more_hints: hints.length - 10 } : {}) };
}
