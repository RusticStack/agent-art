// X10 item 3: the render guard. A preview that comes back (near-)uniformly black says so, and names the geometry that
// can blacken a whole frame (a non-finite position, normal or UV spreads through bloom and AO) by part id.

/**
 * Indexes of shots (rgba bytes or the page's base64 string, W x H) that are black: 99.5 % of the frame darker than
 * 5 / 255 on every channel, or (Y4) the subject alone: 98 % of the model's own pixels (shot.dark of shot.drawn, counted
 * by the page; a non-finite pixel reads back as black) while the backdrop is lit.
 */
export const subjectBlack = (s) => !!s && s.drawn >= 64 && s.dark >= s.drawn * 0.98;
export function blackShots(shots, W, H) {
  const out = [];
  shots.forEach((s, i) => {
    if (subjectBlack(s)) { out.push(i); return; }
    const d = s && (typeof s.rgba === 'string' ? Buffer.from(s.rgba, 'base64') : s.rgba);
    if (!d || !d.length) return;
    const n = Math.floor(d.length / 4);
    let dark = 0;
    for (let k = 0; k < d.length; k += 4) if (!(d[k] > 4) && !(d[k + 1] > 4) && !(d[k + 2] > 4)) dark++;   // (NaN counts as dark)
    if (dark >= n * 0.995) out.push(i);
  });
  return out;
}

const finite3 = (A, i) => Number.isFinite(A[i]) && Number.isFinite(A[i + 1]) && Number.isFinite(A[i + 2]);
/**
 * Geometry that can blacken a render: per part id, vertices with a non-finite position / normal / uv, zero-length
 * normals and triangles of zero area (degenerate). mesh = a Mesh (groups with faces tagged with their part).
 * -> [{part, non_finite?, zero_normals?, degenerate?}] (worst first, at most 8)
 */
export function badGeometry(mesh, nameOf = (pid) => pid) {
  const by = new Map();
  const rec = (id, k) => { const key = id ?? 'unnamed'; let r = by.get(key); if (!r) by.set(key, (r = { part: key })); r[k] = (r[k] || 0) + 1; };
  if (!mesh || !mesh.groups) return [];
  for (const g of mesh.groups.values()) {
    const partOfV = new Map();
    if (g.faces) for (const f of g.faces) for (let v = f.v; v < f.v + f.vc; v++) partOfV.set(v, f.pid !== undefined ? nameOf(f.pid) : f.part ?? f.mat);
    const label = (v) => partOfV.get(v) ?? (g.overlay ? `decal ${g.tex && g.tex.key}` : undefined);
    const nv = g.pos.length / 3;
    for (let v = 0; v < nv; v++) {
      if (!finite3(g.pos, v * 3) || (g.uv && !(Number.isFinite(g.uv[v * 2]) && Number.isFinite(g.uv[v * 2 + 1])))) { rec(label(v), 'non_finite'); continue; }
      if (g.nrm && g.nrm.length) {
        if (!finite3(g.nrm, v * 3)) rec(label(v), 'non_finite');
        else if (Math.hypot(g.nrm[v * 3], g.nrm[v * 3 + 1], g.nrm[v * 3 + 2]) < 1e-6) rec(label(v), 'zero_normals');
      }
    }
    for (let t = 0; t < g.idx.length; t += 3) {
      const [a, b, c] = [g.idx[t] * 3, g.idx[t + 1] * 3, g.idx[t + 2] * 3], P = g.pos;
      const u = [P[b] - P[a], P[b + 1] - P[a + 1], P[b + 2] - P[a + 2]], w = [P[c] - P[a], P[c + 1] - P[a + 1], P[c + 2] - P[a + 2]];
      const cr = Math.hypot(u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]);
      if (!(cr > 1e-12)) rec(label(g.idx[t]), 'degenerate');
    }
  }
  const score = (r) => (r.non_finite || 0) * 1000 + (r.zero_normals || 0) * 10 + (r.degenerate || 0);
  return [...by.values()].sort((x, y) => score(y) - score(x)).slice(0, 8);
}

/** The reply fields when shots came back black: which views, what geometry is suspect, and the next step. */
export function blackReply(idx, labels, mesh, nameOf, shots = []) {
  if (!idx.length) return null;
  const bad = badGeometry(mesh, nameOf);
  const worst = bad.filter((r) => r.non_finite || r.zero_normals);
  return {
    render_black: `${idx.length} view${idx.length > 1 ? 's' : ''} came back ${idx.every((i) => subjectBlack(shots[i])) ? 'with a black subject (the model\'s own pixels are black or non-finite)' : 'near-uniformly black'} (${idx.map((i) => labels[i]?.label ?? i).slice(0, 6).join(', ')})`,
    ...(bad.length ? { suspect_geometry: bad } : {}),
    render_black_next: worst.length
      ? `hide the parts named in suspect_geometry (preview {hide:["${worst[0].part}"]}) and fix their numbers (a stamp or path with a zero size, a span given twice)`
      : 'no non-finite geometry found: check the lights (intensity, exposure), env, and that the camera is not under the set floor or inside a part; preview {only:[ids]} / {hide:[ids]} narrows it down to a part and its material',
  };
}
