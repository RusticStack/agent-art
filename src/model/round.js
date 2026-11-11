// Round builders: lathe (revolved canvas silhouette) and cylinder / frustum / cone (moved from
// model3d.js). Aliases cone / prism are registered in registry.js.
import { simplifyPath } from '../poly2d.js';
import { norm } from './math.js';
import { Mesh } from './mesh.js';
import { num, pos, canvasPivot, imageRef, texSize } from './args.js';
import { uvFace } from './faces.js';
import { curTexelScale } from './style.js';
import { bevelSpec, fitBevel, filletArc } from './bevel.js';

/** Revolve the right-half silhouette of a canvas (around x = axis) into a round solid. */
function lathe(a, ctx) {
  const prof = ctx.tex(a.canvas ? imageRef(a) : a.profile ?? imageRef(a));
  const { width: W, height: H, data } = prof;
  const axis = num(a.axis, 0, 'axis'), N = Math.max(3, Math.min(128, Math.round(num(a.segments, 12, 'segments'))));
  const r = [];
  for (let y = 0; y < H; y++) { let rr = 0; for (let x = W - 1; x >= axis; x--) if (data[(y * W + x) * 4 + 3] >= 128) { rr = x + 1 - axis; break; } r.push(rr); }
  if (!r.some((v) => v > 0)) throw new Error(`lathe: no opaque pixels right of axis x=${axis}`);
  const py = (canvasPivot(a) || prof.pivot)?.[1] ?? H;
  const Y = (y) => py - y;
  const side = a.texture ? ctx.tex(a.texture) : null, capT = a.cap ? ctx.tex(a.cap) : side;
  const rmax = Math.max(...r);
  const ts = curTexelScale(); // texels per model unit (smooth: texel_density / 32)
  const wrap = side ? Number(a.wrap ?? Math.max(1, Math.round((2 * Math.PI * rmax * ts) / side.width))) : 1;
  const eps = 1e-3;
  // profile polyline per opaque run of rows (axis -> outline -> axis), simplified before revolving:
  // collinear merge + Douglas-Peucker (simplify px, default 0.75; 0 = exact pixel steps), so a
  // one-pixel-per-row slope becomes one cone band instead of one ring per row
  const tol = Math.max(0, num(a.simplify, 0.75, 'simplify'));
  const segs = [];
  for (let y = 0; y < H;) {
    if (!r[y]) { y++; continue; }
    let yb = y;
    while (yb + 1 < H && r[yb + 1]) yb++;
    const ya = y;
    const pts = [[0, Y(ya)], [r[ya], Y(ya)]];
    if (a.smooth) {
      for (let k = ya; k <= yb; k++) if (k === ya || k === yb || r[k] !== r[k - 1] || r[k] !== r[k + 1]) pts.push([r[k], Y(k) - 0.5]);
    } else {
      for (let k = ya; k <= yb;) {
        let e = k;
        while (e + 1 <= yb && r[e + 1] === r[k]) e++;
        pts.push([r[k], Y(e + 1)]);
        if (e + 1 <= yb) pts.push([r[e + 1], Y(e + 1)]);
        k = e + 1;
      }
    }
    pts.push([r[yb], Y(yb + 1)], [0, Y(yb + 1)]);
    const path = simplifyPath(pts, tol);
    // texture row (v) of a point: flat steps take the wider of the two rows they separate
    const rowAt = (yy) => py - yy;
    for (let k = 0; k + 1 < path.length; k++) {
      const [r0, y0] = path[k], [r1, y1] = path[k + 1];
      let v0, v1;
      if (Math.abs(y0 - y1) < 1e-9) {
        const bnd = Math.round(rowAt(y0));
        const up = Math.max(ya, Math.min(yb, bnd - 1)), dn = Math.max(ya, Math.min(yb, bnd));
        const row = r[up] >= r[dn] ? up : dn;
        v0 = v1 = (row + 0.5) / H;
      } else {
        const cl = (v) => Math.max(ya + eps, Math.min(yb + 1 - eps, v)) / H;
        v0 = cl(rowAt(y0)); v1 = cl(rowAt(y1));
      }
      segs.push({ r0, y0, r1, y1, v0, v1 });
    }
    y = yb + 1;
  }
  const m = new Mesh();
  for (const s of segs) {
    if (!s.r0 && !s.r1) continue;
    const [nR, nY] = (() => { const dR = s.r1 - s.r0, dY = s.y1 - s.y0, l = Math.hypot(dR, dY) || 1; return [-dY / l, dR / l]; })();
    const flat = s.y0 === s.y1;
    const tex = side ? (flat ? capT : side) : prof;
    const mode = side ? (flat ? 1 : 2) : 0;
    const vert = (rr, yy, vv, j) => {
      const th = (2 * Math.PI * j) / N, sn = Math.sin(th), c = Math.cos(th);
      const p = [rr * sn, yy, rr * c];
      let uv;
      if (!side) uv = [(axis + 0.5 + Math.max(0, rr - 1) * Math.abs(sn)) / W, vv];
      else if (flat) uv = [(p[0] * ts) / capT.width, (p[2] * ts) / capT.height];
      else uv = [(wrap * j) / N, (-yy * ts) / side.height];
      return { p, n: [nR * sn, nY, nR * c], uv };
    };
    for (let j = 0; j < N; j++) {
      const q = [vert(s.r0, s.y0, s.v0, j), vert(s.r0, s.y0, s.v0, j + 1), vert(s.r1, s.y1, s.v1, j + 1), vert(s.r1, s.y1, s.v1, j)];
      const tm = (2 * Math.PI * (j + 0.5)) / N;
      m.face(tex, q.map((v) => v.p), q.map((v) => v.n), q.map((v) => v.uv), [nR * Math.sin(tm), nY, nR * Math.cos(tm)], mode);
    }
  }
  return m;
}

/**
 * Cylinder / frustum / cone: r_top and r_bottom (default r) may differ, 0 = a point (cone, no cap).
 * Side UVs: tile (world, 1 texel = 1 px), tile:false (one copy stretched round from +z), or
 * wrap:"once" (one copy round, image centre facing +z) / wrap:"repeat" (repeat:n copies, default
 * from the circumference; v tiles with the world) turned by u_offset (turns, + = toward +x).
 */
function cylinder(a, ctx) {
  const t0 = texSize(a, ctx);
  const R = num(a.r ?? a.radius, t0 ? t0.width / (2 * Math.PI) : 8, 'r'), h = pos(a.h, t0?.height ?? 16, 'h');
  const Rt = num(a.r_top, R, 'r_top'), Rb = num(a.r_bottom, R, 'r_bottom');
  if (Rt < 0 || Rb < 0 || Math.max(Rt, Rb) <= 0) throw new Error('"r" (or r_top / r_bottom) must be > 0 (one of r_top / r_bottom may be 0 for a cone)');
  const N = Math.max(3, Math.round(num(a.segments, 12, 'segments')));
  const flat = a.flat ?? N <= 8, tile = a.tile !== false;
  const wrap = a.wrap ?? null;
  if (wrap !== null && wrap !== 'once' && wrap !== 'repeat') throw new Error(`cylinder wrap must be "once" or "repeat" (got ${JSON.stringify(wrap)})`);
  const uOff = num(a.u_offset, 0, 'u_offset');
  const sideT = ctx.tex(a.side ?? a.texture ?? a.color ?? '#8a8a94');
  const topT = ctx.tex(a.top ?? a.cap ?? a.texture ?? a.color ?? '#8a8a94'), botT = ctx.tex(a.bottom ?? a.cap ?? a.texture ?? a.color ?? '#8a8a94');
  const y0 = a.center ? -h / 2 : 0, y1 = y0 + h;
  const m = new Mesh();
  const at = (j) => { const th = (2 * Math.PI * j) / N; return [Math.sin(th), Math.cos(th)]; };
  const circ = 2 * Math.PI * Math.max(Rt, Rb), ts = curTexelScale(); // ts: texels per model unit
  const reps = wrap === 'repeat' ? Math.max(1, Math.round(num(a.repeat, Math.max(1, Math.round((circ * ts) / sideT.width)), 'repeat'))) : 1;
  const bev = bevelSpec(a.bevel);
  if (bev) return bevelCylinder(m, { N, flat, tile, wrap, uOff, reps, circ, ts, sideT, topT, botT, y0, y1, Rt, Rb, bev, at });
  // slanted side normal: radial h, up (Rb - Rt)
  const sl = norm([h, Rb - Rt]);
  const nrm = (s, c) => [s * sl[0], sl[1], c * sl[0]];
  for (let j = 0; j < N; j++) {
    const [s0, c0] = at(j), [s1, c1] = at(j + 1), [sm, cm] = at(j + 0.5);
    const P = [[Rt * s0, y1, Rt * c0], [Rt * s1, y1, Rt * c1], [Rb * s1, y0, Rb * c1], [Rb * s0, y0, Rb * c0]];
    const N4 = flat ? nrm(sm, cm) : [nrm(s0, c0), nrm(s1, c1), nrm(s1, c1), nrm(s0, c0)];
    let u0, u1, v0, v1, mode;
    if (wrap) {
      u0 = reps * (j / N - uOff) + (wrap === 'once' ? 0.5 : 0); u1 = u0 + reps / N;
      [v0, v1] = wrap === 'repeat' ? [(-y1 * ts) / sideT.height, (-y0 * ts) / sideT.height] : [0, 1];
      mode = wrap === 'repeat' ? 2 : 0;
    } else {
      u0 = tile ? ((circ * j) / N) * ts / sideT.width : j / N; u1 = tile ? ((circ * (j + 1)) / N) * ts / sideT.width : (j + 1) / N;
      v0 = tile ? (-y1 * ts) / sideT.height : 0; v1 = tile ? (-y0 * ts) / sideT.height : 1;
      // flat facets tile like walls (mode 1); smooth sides unwrap u and take v from the world (mode 2)
      mode = tile ? (flat ? 1 : 2) : 0;
    }
    m.face(sideT, P, N4, [[u0, v0], [u1, v0], [u1, v1], [u0, v1]], nrm(sm, cm), mode);
  }
  for (const [y, n, t, r] of [[y1, [0, 1, 0], topT, Rt], [y0, [0, -1, 0], botT, Rb]]) {
    if (r <= 0) continue;
    const P = [...Array(N).keys()].map((j) => { const [s, c] = at(j); return [r * s, y, r * c]; });
    const uv = tile ? uvFace(P, n, t, true) : P.map((p) => [p[0] / (2 * r) + 0.5, (n[1] > 0 ? p[2] : -p[2]) / (2 * r) + 0.5]);
    m.polygon(t, P, n, uv, [...Array(N - 2).keys()].map((k) => [0, k + 1, k + 2]), tile ? 1 : 0);
  }
  return m;
}

/**
 * P1.2: cylinder / frustum / cone with bevelled rims. The (radius, y) profile gets a circular fillet
 * (segments strips; 1 = chamfer) at each rim and is revolved; caps shrink by the bevel. A cone point has
 * no rim. Bevel bands are tagged soft (the P1.1 normal pass shades them as a soft edge).
 */
function bevelCylinder(m, o) {
  const { N, flat, tile, wrap, uOff, reps, circ, ts, sideT, topT, botT, y0, y1, Rt, Rb, bev, at } = o;
  const h = y1 - y0, slant = Math.hypot(h, Rb - Rt);
  const max = 0.45 * Math.min(slant, Rb > 0 ? Rb : Infinity, Rt > 0 ? Rt : Infinity);
  const notes = [];
  const fit = fitBevel(bev, Math.min(h, 2 * Math.max(Rt, Rb)), max, notes);
  const n2 = (v) => { const l = Math.hypot(v[0], v[1]) || 1; return [v[0] / l, v[1] / l]; };
  const sl = n2([h, Rb - Rt]); // side normal in (r, y)
  const slerp2 = (n1, n2, t) => { const th = Math.acos(Math.max(-1, Math.min(1, n1[0] * n2[0] + n1[1] * n2[1]))); if (th < 1e-9) return n1; const s = Math.sin(th), k1 = Math.sin((1 - t) * th) / s, k2 = Math.sin(t * th) / s; return [n1[0] * k1 + n2[0] * k2, n1[1] * k1 + n2[1] * k2]; };
  // profile chain from the bottom rim to the top rim: {p:[r, y], n:[nr, ny], arc (this -> next is a bevel band)}
  const Q = [];
  const rim = (c, u1, u2, n1, n2) => { const P = filletArc(c, u1, u2, fit.e, fit.seg); P.forEach((p, k) => Q.push({ p, n: slerp2(n1, n2, k / (P.length - 1)), arc: k < P.length - 1 })); };
  const sideU = n2([Rt - Rb, h]); // from bottom rim to top rim
  if (fit && Rb > 0) rim([Rb, y0], [-1, 0], [sideU[0], sideU[1]], [0, -1], sl);
  else Q.push({ p: [Rb, y0], n: sl, arc: false });
  if (fit && Rt > 0) rim([Rt, y1], [-sideU[0], -sideU[1]], [-1, 0], sl, [0, 1]);
  else Q.push({ p: [Rt, y1], n: sl, arc: false });
  // v along the profile: the body by y (as before), the bevel bands by their arc length, so a band keeps the
  // body's texel density instead of squeezing the texture into its height
  const Y = Q.map((q) => q.p[1]), iS = Math.max(0, Q.findIndex((q) => !q.arc));
  const segL = (a, b) => Math.hypot(Q[b].p[0] - Q[a].p[0], Q[b].p[1] - Q[a].p[1]);
  for (let k = iS - 1; k >= 0; k--) Y[k] = Y[k + 1] - segL(k, k + 1);
  for (let k = iS + 1; k < Q.length; k++) Y[k] = Y[k - 1] + (Q[k - 1].arc ? segL(k - 1, k) : Q[k].p[1] - Q[k - 1].p[1]);
  const Y0 = Y[0], Y1 = Y[Y.length - 1];
  const vOf = (k) => (wrap === 'repeat' || (!wrap && tile) ? (-Y[k] * ts) / sideT.height : (Y1 - Y[k]) / (Y1 - Y0 || 1));
  const mode = wrap ? (wrap === 'repeat' ? 2 : 0) : tile ? (flat ? 1 : 2) : 0;
  for (let k = 0; k + 1 < Q.length; k++) {
    const A = Q[k], B = Q[k + 1];
    if (Math.hypot(A.p[0] - B.p[0], A.p[1] - B.p[1]) < 1e-9) continue;
    const bn = n2([A.n[0] + B.n[0], A.n[1] + B.n[1]]);
    for (let j = 0; j < N; j++) {
      const [s0, c0] = at(j), [s1, c1] = at(j + 1), [sm, cm] = at(j + 0.5);
      const P = [[A.p[0] * s0, A.p[1], A.p[0] * c0], [A.p[0] * s1, A.p[1], A.p[0] * c1], [B.p[0] * s1, B.p[1], B.p[0] * c1], [B.p[0] * s0, B.p[1], B.p[0] * c0]];
      const vn = (q, s, c) => [q.n[0] * s, q.n[1], q.n[0] * c];
      const nominal = [bn[0] * sm, bn[1], bn[0] * cm];
      const N4 = flat ? nominal : [vn(A, s0, c0), vn(A, s1, c1), vn(B, s1, c1), vn(B, s0, c0)];
      let u0, u1;
      if (wrap) { u0 = reps * (j / N - uOff) + (wrap === 'once' ? 0.5 : 0); u1 = u0 + reps / N; }
      else { u0 = tile ? ((circ * j) / N) * ts / sideT.width : j / N; u1 = tile ? ((circ * (j + 1)) / N) * ts / sideT.width : (j + 1) / N; }
      const f = m.face(sideT, P, N4, [[u0, vOf(k)], [u1, vOf(k)], [u1, vOf(k + 1)], [u0, vOf(k + 1)]], nominal, A.arc && mode === 2 ? 0 : mode); // a band keeps its arc-length v (mode 2 would remap v from y)
      if (A.arc) f.soft = true;
    }
  }
  const rBot = Q[0].p[0], rTop = Q[Q.length - 1].p[0];
  for (const [y, n, t, r] of [[y1, [0, 1, 0], topT, rTop], [y0, [0, -1, 0], botT, rBot]]) {
    if (r <= 1e-9) continue;
    const P = [...Array(N).keys()].map((j) => { const [s, c] = at(j); return [r * s, y, r * c]; });
    const uv = tile ? uvFace(P, n, t, true) : P.map((p) => [p[0] / (2 * r) + 0.5, (n[1] > 0 ? p[2] : -p[2]) / (2 * r) + 0.5]);
    m.polygon(t, P, n, uv, [...Array(N - 2).keys()].map((k) => [0, k + 1, k + 2]), tile ? 1 : 0);
  }
  m.bevel = { width: fit ? fit.e : 0, segments: fit ? fit.seg : 0, ...(notes.length || !fit ? { notes: notes.length ? notes : ['bevel too small for this part: rims stay sharp'] } : {}) };
  return m;
}

export { lathe, cylinder };
