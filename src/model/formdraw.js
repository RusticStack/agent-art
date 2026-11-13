// X4 item 4: a ridge drawn as a polyline in a view (side / top / front, metres as in the blueprint) or on a reference
// image through a fitted camera (pixels), projected onto the form's surface. Resolving (at edit time) turns the drawing
// into a stored chain of 3D points: {op:"cut_chain", mass, chain:[{id, at:[x,y,z]}], crease}. Replaying it (every build)
// inserts each point where it lies (an existing point, on an edge: both faces get it, inside a face: the face is fanned),
// splits the faces between consecutive points and adds the ridge. Also: a point moved by a drag in a view
// (move {pick:[u,v], to:[u,v], view|cam, on?:"view"|"surface"|"plane", plane?:[nx,ny,nz]}).
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const fin = Number.isFinite;
export const ORTHO = { side: { u: 2, v: 1, d: 0 }, top: { u: 2, v: 0, d: 1 }, front: { u: 0, v: 1, d: 2 } };
export const DRAW_HELP = 'edit {op:"add_ridge", view:"side"|"top"|"front" (u, v metres) | cam:"<camera>" (image pixels), pts:[[u,v],..], crease?:"hard"|"soft"|deg, mass?, prefix?}';

/** A view's projector: X -> [u, v, nearness] (larger = nearer the viewer) and the ray of (u, v): {o, d}. */
export function projector(spec, cams, where) {
  if (spec.cam !== undefined) {
    const c = cams[spec.cam];
    if (!c) throw new Error(`${where}: cam "${spec.cam}" is not in form.cameras`);
    return { proj: (X) => { const q = c.cam.project(X); return q ? [q[0], q[1], -q[2]] : null; }, ray: (u, v) => ({ o: c.cam.pos, d: c.cam.ray(u, v) }) };
  }
  const ax = ORTHO[spec.view];
  if (!ax) throw new Error(`${where}: give view:"side"|"top"|"front" (u, v in metres as in the blueprint) or cam:"<camera>" (pixels)`);
  return { proj: (X) => [X[ax.u], X[ax.v], X[ax.d]], ray: (u, v) => { const o = [0, 0, 0]; o[ax.u] = u; o[ax.v] = v; o[ax.d] = 1e4; const d = [0, 0, 0]; d[ax.d] = -1; return { o, d }; } };
}
/** The nearest face under (u, v): {face, mass, at (3D), z} or null. Faces are fanned from their first point. */
export function hitAt(F, proj, u, v, only = null) {
  let best = null;
  for (const m of F.masses) {
    if (only && m.id !== only) continue;
    for (const p of m.polys) {
      const X = p.ids.map((id) => F.P.get(id)), Q = X.map(proj);
      if (Q.some((q) => !q)) continue;
      for (let k = 1; k + 1 < Q.length; k++) {
        const a = Q[0], b = Q[k], c = Q[k + 1], det = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]);
        if (Math.abs(det) < 1e-18) continue;
        const s = ((u - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (v - a[1])) / det, t = ((b[0] - a[0]) * (v - a[1]) - (u - a[0]) * (b[1] - a[1])) / det;
        if (s < -1e-9 || t < -1e-9 || s + t > 1 + 1e-9) continue;
        const z = a[2] + (b[2] - a[2]) * s + (c[2] - a[2]) * t;
        if (best && z <= best.z) continue;
        best = { face: p.id, mass: m.id, z, at: add(X[0], add(mul(sub(X[k], X[0]), s), mul(sub(X[k + 1], X[0]), t))) };
      }
    }
  }
  return best;
}
/** Two segments in 2D: the share t along p0-p1 and s along q0-q1 where they cross, or null. */
function cross2(p0, p1, q0, q1) {
  const r = [p1[0] - p0[0], p1[1] - p0[1]], s = [q1[0] - q0[0], q1[1] - q0[1]], den = r[0] * s[1] - r[1] * s[0];
  if (Math.abs(den) < 1e-18) return null;
  const w = [q0[0] - p0[0], q0[1] - p0[1]], t = (w[0] * s[1] - w[1] * s[0]) / den, u = (w[0] * r[1] - w[1] * r[0]) / den;
  return t >= -1e-9 && t <= 1 + 1e-9 && u >= -1e-9 && u <= 1 + 1e-9 ? { t, u } : null;
}
/**
 * Resolve a drawn ridge against the built (pre-mirror) form -> the stored edit {op:"cut_chain", mass, chain, crease}.
 * The polyline is sampled; where the face under it changes, the crossing of the shared edge is a chain point.
 */
export function resolveDrawnRidge(e, F, cams, where) {
  const { proj } = projector(e, cams, where);
  const pts = e.pts;
  if (!Array.isArray(pts) || pts.length < 2 || !pts.every((q) => Array.isArray(q) && q.length === 2 && q.every(fin))) throw new Error(`${where}: ${DRAW_HELP}`);
  const first = hitAt(F, proj, pts[0][0], pts[0][1], e.mass ?? null);
  if (!first) throw new Error(`${where}: the drawn ridge starts at [${pts[0]}], which is on no face in that view`);
  const mass = first.mass, chain = [{ at: first.at }];
  let prev = { uv: pts[0], hit: first };
  const N = 64;
  for (let s = 0; s + 1 < pts.length; s++) {
    const a = pts[s], b = pts[s + 1];
    for (let i = 1; i <= N; i++) {
      const uv = [a[0] + ((b[0] - a[0]) * i) / N, a[1] + ((b[1] - a[1]) * i) / N], hit = hitAt(F, proj, uv[0], uv[1], mass);
      if (!hit) continue;
      if (hit.face !== prev.hit.face) {
        // the edge both faces share, crossed between the two samples
        const m = F.masses.find((x) => x.id === mass), fa = m.polys.find((p) => p.id === prev.hit.face), fb = m.polys.find((p) => p.id === hit.face);
        let done = false;
        if (fa && fb) for (let k = 0; k < fa.ids.length && !done; k++) {
          const i0 = fa.ids[k], i1 = fa.ids[(k + 1) % fa.ids.length];
          if (!fb.ids.includes(i0) || !fb.ids.includes(i1)) continue;
          const A = F.P.get(i0), B = F.P.get(i1), PA = proj(A), PB = proj(B), x = PA && PB ? cross2(prev.uv, uv, PA, PB) : null;
          if (!x) continue;
          chain.push({ at: add(A, mul(sub(B, A), Math.max(0, Math.min(1, x.u)))) });
          done = true;
        }
        if (!done) chain.push({ at: hit.at }); // no shared edge (a jump): the point itself
      }
      prev = { uv, hit };
    }
    // a corner of the drawing inside a face is a point of the ridge too
    if (s + 1 < pts.length - 1 && prev.hit) chain.push({ at: prev.hit.at });
  }
  if (prev.hit) chain.push({ at: prev.hit.at });
  // drop repeats (within 0.1 mm)
  const out = chain.filter((c, i) => i === 0 || len(sub(c.at, chain[i - 1].at)) > 1e-4);
  if (out.length < 2) throw new Error(`${where}: the drawn ridge covers less than 0.1 mm of the surface`);
  const prefix = typeof e.prefix === 'string' && /^[a-z][a-z0-9_]*$/i.test(e.prefix) ? e.prefix : `dr${(F.drawn = (F.drawn ?? 0) + 1)}`;
  return { op: 'cut_chain', mass, chain: out.map((c, k) => ({ id: `${prefix}_${k}`, at: c.at.map((v) => Math.round(v * 1e7) / 1e7) })), crease: e.crease ?? 'hard', ...(e.id ? { id: e.id } : {}) };
}
/** Is point X on segment A-B (distance under tol)? -> share along it or null. */
function onSeg(X, A, B, tol) {
  const d = sub(B, A), l2 = dot(d, d);
  if (l2 < 1e-24) return null;
  const t = dot(sub(X, A), d) / l2;
  if (t <= 1e-6 || t >= 1 - 1e-6) return null;
  return len(sub(X, add(A, mul(d, t)))) < tol ? t : null;
}
/** Is X inside polygon ids (on its plane within tol)? */
function inPoly(X, Q, tol) {
  let n = [0, 0, 0];
  for (let i = 0; i < Q.length; i++) { const a = Q[i], b = Q[(i + 1) % Q.length]; n = add(n, cross(a, b)); }
  const L = len(n);
  if (L < 1e-18) return false;
  n = mul(n, 1 / L);
  if (Math.abs(dot(sub(X, Q[0]), n)) > tol) return false;
  for (let i = 0; i < Q.length; i++) { const a = Q[i], b = Q[(i + 1) % Q.length]; if (dot(cross(sub(b, a), sub(X, a)), n) < -tol * len(sub(b, a))) return false; }
  return true;
}
/** Replay a cut_chain on the built (pre-mirror) form {masses, P}. */
export function applyCutChain(F, e, where) {
  const m = F.masses.find((x) => x.id === e.mass) ?? F.masses[0];
  if (!m) throw new Error(`${where}: no mass for the drawn ridge`);
  const tol = 1e-5, ids = [];
  for (const c of e.chain) {
    // an existing point there
    let id = null;
    for (const p of m.polys) for (const q of p.ids) if (!id && len(sub(F.P.get(q), c.at)) < tol) id = q;
    if (id) { ids.push(id); continue; }
    F.P.set(c.id, c.at.slice());
    // on an edge: every face with that edge gets the point between its ends
    let onEdge = false;
    for (const p of m.polys) for (let k = 0; k < p.ids.length; k++) {
      const a = p.ids[k], b = p.ids[(k + 1) % p.ids.length];
      if (onSeg(c.at, F.P.get(a), F.P.get(b), tol) !== null) { p.ids.splice(k + 1, 0, c.id); onEdge = true; break; }
    }
    if (!onEdge) {
      const pi = m.polys.findIndex((p) => inPoly(c.at, p.ids.map((q) => F.P.get(q)), 1e-4));
      if (pi < 0) throw new Error(`${where}: drawn ridge point ${c.id} is no longer on mass "${m.id}" (an earlier edit moved its faces); undo and draw again`);
      const p = m.polys[pi], fan = p.ids.map((q, k) => ({ ...p, ids: [c.id, q, p.ids[(k + 1) % p.ids.length]], id: k === 0 ? p.id : `${p.id}.d${k}` }));
      m.polys.splice(pi, 1, ...fan);
    }
    ids.push(c.id);
  }
  // split faces between consecutive points that are not joined yet
  for (let k = 0; k + 1 < ids.length; k++) {
    const a = ids[k], b = ids[k + 1];
    const joined = m.polys.some((p) => p.ids.some((q, i) => (q === a && p.ids[(i + 1) % p.ids.length] === b) || (q === b && p.ids[(i + 1) % p.ids.length] === a)));
    if (joined) continue;
    const pi = m.polys.findIndex((p) => p.ids.includes(a) && p.ids.includes(b));
    if (pi < 0) continue; // across a jump: the ridge still runs, the faces stay as they are
    const p = m.polys[pi], i = p.ids.indexOf(a), j = p.ids.indexOf(b), [lo, hi] = i < j ? [i, j] : [j, i];
    const A = p.ids.slice(lo, hi + 1), B = [...p.ids.slice(hi), ...p.ids.slice(0, lo + 1)];
    m.polys.splice(pi, 1, { ...p, ids: A }, { ...p, ids: B, id: `${p.id}.s${k}` });
  }
  m.ridges.push({ ids: ids.filter((q, i) => i === 0 || q !== ids[i - 1]), crease: e.crease ?? 'hard', id: e.id ?? `${m.id}.dr${m.ridges.length}` });
  return ids;
}
/**
 * move by a drag: {op:"move", pick:[u,v], to:[u,v], view|cam, on?:"view" (default: the point keeps its depth along the
 * view) | "surface" (onto the face under the target) | "plane" (the plane through the point with normal plane:[nx,ny,nz])}
 * -> the stored move {op:"move", pt, to:[x,y,z]}.
 */
export function resolveDrag(e, F, cams, where) {
  const { proj, ray } = projector(e, cams, where);
  const [u, v] = e.pick, [tu, tv] = e.to;
  if (![u, v, tu, tv].every(fin)) throw new Error(`${where}: a drag needs pick:[u,v] (the point) and to:[u,v] (where it goes), in the view's units`);
  let best = null, bd = Infinity;
  for (const m of F.masses) for (const p of m.polys) for (const id of p.ids) { const q = proj(F.P.get(id)); if (!q) continue; const d = Math.hypot(q[0] - u, q[1] - v) - q[2] * 1e-9; if (d < bd) { bd = d; best = id; } }
  if (!best) throw new Error(`${where}: no point near the pick`);
  const X = F.P.get(best), on = e.on ?? 'view', r = ray(tu, tv);
  let to;
  if (on === 'surface') {
    const h = hitAt(F, proj, tu, tv);
    if (!h) throw new Error(`${where}: the drag target [${tu}, ${tv}] is on no face (on:"surface")`);
    to = h.at;
  } else {
    const n = on === 'plane' ? e.plane : sub(r.o, X).map((x, i) => (e.cam !== undefined ? x : r.d[i] * -1));
    if (on === 'plane' && !(Array.isArray(n) && n.length === 3 && n.every(fin) && len(n) > 0)) throw new Error(`${where}: on:"plane" needs plane:[nx,ny,nz] (the plane's normal through the point)`);
    if (!['view', 'plane'].includes(on)) throw new Error(`${where}: on must be "view", "surface" or "plane"`);
    const nn = on === 'view' && e.cam !== undefined ? mul(cams[e.cam].cam.zc, 1) : n;
    const den = dot(r.d, nn);
    if (Math.abs(den) < 1e-12) throw new Error(`${where}: the drag ray runs along that plane`);
    to = add(r.o, mul(r.d, dot(sub(X, r.o), nn) / den));
  }
  return { op: 'move', pt: best, to: to.map((x) => Math.round(x * 1e7) / 1e7) };
}

/**
 * X7 item 1: a skin detail drawn on a reference through a fitted camera (detail:[{skin:{cam, pts:[[px,py],..]}}]) is
 * resolved against the current build to a plane in 3D (skin.plane {at, n, r}) and the outline in that plane's frame
 * (skin.uv, metres): every pixel is cast onto the mass, the plane is the hits' mean face normal (turned toward the
 * camera) through their centre. Changes the form's detail entries in place; returns how many were resolved.
 */
export function resolveSkinDrawings(form, F, cams, where = 'form') {
  let n = 0;
  const offs = [];   // Y3: every drawn point that is on no face of its mass, reported in one error
  for (const M of Array.isArray(form.masses) ? form.masses : []) {
    for (const [i, d] of (Array.isArray(M && M.detail) ? M.detail : []).entries()) {
      const s = d && d.skin;
      if (!s || typeof s !== 'object' || s.cam === undefined) continue;
      const w = `${where} mass "${M.id}" detail[${i}] skin`;
      if (!Array.isArray(s.pts) || s.pts.length < 2 || !s.pts.every((q) => Array.isArray(q) && q.length === 2 && q.every(fin))) throw new Error(`${w}: {cam, pts:[[px,py],..]} (image pixels of the reference the camera was fitted to)`);
      const c = cams[s.cam];
      if (!c) throw new Error(`${w}: cam "${s.cam}" is not in form.cameras`);
      const { proj, ray } = projector(s, cams, w);
      // the face under each pixel, then the exact point: the camera ray met with that face's plane (screen-space
      // barycentrics are not perspective-correct)
      const mOf = F.masses.find((x) => x.id === M.id);
      const hits = s.pts.map((q) => {
        const h = hitAt(F, proj, q[0], q[1], M.id);
        if (!h || !mOf) return h;
        const p = mOf.polys.find((x) => x.id === h.face), Q = p.ids.map((id) => F.P.get(id)), g = [0, 0, 0];
        for (let k = 0; k < Q.length; k++) { const a = Q[k], b = Q[(k + 1) % Q.length]; g[0] += (a[1] - b[1]) * (a[2] + b[2]); g[1] += (a[2] - b[2]) * (a[0] + b[0]); g[2] += (a[0] - b[0]) * (a[1] + b[1]); }
        const R = ray(q[0], q[1]), den = dot(R.d, g);
        if (Math.abs(den) < 1e-12) return h;
        const t = dot(sub(Q[0], R.o), g) / den;
        return t > 0 ? { ...h, at: add(R.o, mul(R.d, t)) } : h;
      });
      const bad = hits.map((h, k) => (h ? -1 : k)).filter((k) => k >= 0);
      if (bad.length) {
        for (const k of bad) { const o = hitAt(F, proj, s.pts[k][0], s.pts[k][1]); offs.push(`mass "${M.id}" detail[${i}] pts[${k}] [${s.pts[k]}]: ${o ? `that pixel is on mass "${o.mass}" (face ${o.face})` : 'that pixel is on no mass'}`); }
        continue;
      }
      const m = F.masses.find((x) => x.id === M.id);
      let nn = [0, 0, 0];
      for (const h of hits) { const p = m.polys.find((x) => x.id === h.face), Q = p.ids.map((id) => F.P.get(id)); const g = [0, 0, 0]; for (let k = 0; k < Q.length; k++) { const a = Q[k], b = Q[(k + 1) % Q.length]; g[0] += (a[1] - b[1]) * (a[2] + b[2]); g[1] += (a[2] - b[2]) * (a[0] + b[0]); g[2] += (a[0] - b[0]) * (a[1] + b[1]); } const l = len(g) || 1; nn = add(nn, mul(g, 1 / l)); }
      const at = mul(hits.reduce((acc, h) => add(acc, h.at), [0, 0, 0]), 1 / hits.length);
      if (dot(nn, sub(c.cam.pos, at)) < 0) nn = mul(nn, -1);
      nn = mul(nn, 1 / (len(nn) || 1));
      let up = Math.abs(nn[1]) > 0.9 ? [0, 0, nn[1] > 0 ? -1 : 1] : [0, 1, 0];
      up = sub(up, mul(nn, dot(up, nn))); up = mul(up, 1 / (len(up) || 1));
      const r = cross(up, nn);
      s.plane = { at: at.map((x) => Math.round(x * 1e5) / 1e5), n: nn.map((x) => Math.round(x * 1e5) / 1e5), r: r.map((x) => Math.round(x * 1e5) / 1e5) };
      s.uv = hits.map((h) => { const v = sub(h.at, at); return [Math.round(dot(v, r) * 1e5) / 1e5, Math.round(dot(v, up) * 1e5) / 1e5]; });
      n++;
    }
  }
  if (offs.length) throw new Error(`${where} detail skin drawn through a camera: ${offs.length} point${offs.length > 1 ? 's are' : ' is'} on no face of ${offs.length > 1 ? 'their' : 'its'} mass (draw inside the mass's outline, or put the detail on the mass named): ${offs.slice(0, 12).join('; ')}${offs.length > 12 ? `; +${offs.length - 12} more` : ''}`);
  return n;
}
