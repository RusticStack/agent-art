// Y3 item 2: stored traces as things an author can list, remove and re-tone.
//   form {trace:{list:true}}                      -> every stored trace: its id (the mass), camera, facet ids, ridge lines
//   form {trace:{remove:"<mass>" | "<mass>.<facet>" | "all"}}  -> drops a whole trace or one polygon of it
//   form {trace:{retone:true | {cam?, light?:[x,y,z]}}}       -> every traced mass of that camera takes its tone steps
//                                                    again from the reference under ONE light (found, or the given one)
// One light per reference: tone_from:"ref" used to estimate a key direction per mass from that mass's facets alone (two
// masses of one photo got lights 100 deg apart). The light is now fitted once over the facets of every mass traced
// through the camera: value = albedo(mass) * (0.35 + 0.65 * max(0, n . l)), least squares in l.
import { TONE_MAX } from './formtrace.js';

const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const unit = (a) => { const l = len(a); return l > 1e-15 ? mul(a, 1 / l) : [0, 0, 0]; };
const newell = (Q) => { let n = [0, 0, 0]; for (let i = 0; i < Q.length; i++) { const a = Q[i], b = Q[(i + 1) % Q.length]; n = add(n, [(a[1] - b[1]) * (a[2] + b[2]), (a[2] - b[2]) * (a[0] + b[0]), (a[0] - b[0]) * (a[1] + b[1])]); } return n; };
const r3 = (x) => Math.round(x * 1000) / 1000;
const inPoly = (pt, L) => { let ins = false; for (let i = 0, j = L.length - 1; i < L.length; j = i++) if ((L[i][1] > pt[1]) !== (L[j][1] > pt[1]) && pt[0] < ((L[j][0] - L[i][0]) * (pt[1] - L[i][1])) / (L[j][1] - L[i][1]) + L[i][0]) ins = !ins; return ins; };
const AMB = 0.35, DIF = 0.65;
const facetId = (mass, tp, i) => `${mass}.${tp.id ?? `t${i}`}`;

/** Every stored trace of a form. -> [{id (the mass), cam, polys:[facet ids], ridges}] */
export function traceList(form) {
  return (form.masses || []).filter((M) => M && M.trace).map((M) => ({ id: M.id, cam: M.trace.cam ?? 'unnamed', polys: (M.trace.polys || []).map((tp, i) => facetId(M.id, tp, i)), ridges: (M.trace.ridges || []).length }));
}

/** Remove a stored trace ("<mass>"), one polygon of it ("<mass>.<facet>") or every trace ("all"). -> what was removed */
export function traceRemove(form, what, idOf = (x) => x) {
  const L = (Array.isArray(what) ? what : [what]).map(String), out = [];
  const whole = (M) => { const p = (M.trace.polys || []).length, r = (M.trace.ridges || []).length; out.push(`${M.id} (${p} polygon${p === 1 ? '' : 's'}, ${r} ridge line${r === 1 ? '' : 's'})`); delete M.trace; };
  for (const w of L) {
    const traced = (form.masses || []).filter((M) => M && M.trace);
    if (w === 'all') { traced.forEach(whole); continue; }
    const M = traced.find((x) => idOf(x.id) === idOf(w));
    if (M) { whole(M); continue; }
    let done = false;
    for (const X of traced) {
      const i = (X.trace.polys || []).findIndex((tp, k) => facetId(idOf(X.id), tp, k) === idOf(w) || facetId(X.id, tp, k) === w);
      if (i < 0) continue;
      // unnamed polygons keep their t<n> ids: the ones after the removed one take their old number as a name
      X.trace.polys = X.trace.polys.map((tp, k) => (tp.id === undefined ? { ...tp, id: `t${k}` } : tp)).filter((_, k) => k !== i);
      out.push(`${X.id}.${w.slice(w.indexOf('.') + 1)}`);
      if (!X.trace.polys.length && !(X.trace.ridges || []).length) delete X.trace;
      done = true; break;
    }
    if (!done) throw new Error(`trace.remove: no stored trace "${w}" (stored: ${traceList(form).flatMap((t) => [t.id, ...t.polys]).slice(0, 16).join(', ') || 'none'}; form {name, trace:{list:true}} lists them; "all" removes every one)`);
  }
  return out;
}

/** Mean luminance of an image inside a pixel polygon (null when nothing of it is in the image). */
function lumOf(img, px) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [u, v] of px) { x0 = Math.min(x0, u); y0 = Math.min(y0, v); x1 = Math.max(x1, u); y1 = Math.max(y1, v); }
  let s = 0, k = 0;
  const st = Math.max(1, Math.floor(Math.max(x1 - x0, y1 - y0) / 40));
  for (let y = Math.max(0, Math.floor(y0)); y <= Math.min(img.height - 1, Math.ceil(y1)); y += st) for (let x = Math.max(0, Math.floor(x0)); x <= Math.min(img.width - 1, Math.ceil(x1)); x += st) {
    if (!inPoly([x + 0.5, y + 0.5], px)) continue;
    const o = (y * img.width + x) * 4; s += 0.2126 * img.data[o] + 0.7152 * img.data[o + 1] + 0.0722 * img.data[o + 2]; k++;
  }
  return k ? s / k : null;
}

/** Solve the 3 x 3 system A x = b (A symmetric, ridge added by the caller). */
function solve3(A, b) {
  const d = (m) => m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
  const D = d(A);
  if (Math.abs(D) < 1e-18) return null;
  return [0, 1, 2].map((c) => d(A.map((row, r) => row.map((v, k) => (k === c ? b[r] : v)))) / D);
}

/**
 * One light for a set of facets [{n (unit, toward the camera), L (luminance), g (group = the mass)}].
 * value = albedo(g) * (AMB + DIF * max(0, n . l)). -> unit direction toward the light, or null (fewer than 2 normals).
 */
export function fitLight(F) {
  const ok = F.filter((f) => f.n && f.L !== null && f.L !== undefined);
  if (ok.length < 2) return null;
  const groups = [...new Set(ok.map((f) => f.g))], alb = new Map(groups.map((g) => [g, 1]));
  let l = null, use = ok;
  for (let it = 0; it < 4; it++) {
    // L / albedo = c0 + n . g, with |g| = (DIF / AMB) * c0: g = g1 - c0 * g0 from two least-squares solves
    const A = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], b1 = [0, 0, 0], b0 = [0, 0, 0];
    for (const f of use) { const y = f.L / alb.get(f.g); for (let r = 0; r < 3; r++) { b1[r] += f.n[r] * y; b0[r] += f.n[r]; for (let c = 0; c < 3; c++) A[r][c] += f.n[r] * f.n[c]; } }
    const tr = (A[0][0] + A[1][1] + A[2][2]) || 1;
    for (let r = 0; r < 3; r++) A[r][r] += tr * 1e-4;
    const g1 = solve3(A, b1), g0 = solve3(A, b0);
    if (!g1 || !g0) break;
    // |g1 - c0 g0|^2 = k^2 c0^2
    const k2 = (DIF / AMB) ** 2, qa = dot(g0, g0) - k2, qb = -2 * dot(g1, g0), qc = dot(g1, g1);
    let c0 = null;
    if (Math.abs(qa) < 1e-12) c0 = Math.abs(qb) > 1e-12 ? -qc / qb : null;
    else { const disc = qb * qb - 4 * qa * qc; if (disc >= 0) { const s = Math.sqrt(disc), roots = [(-qb - s) / (2 * qa), (-qb + s) / (2 * qa)].filter((x) => x > 0); c0 = roots.length ? Math.min(...roots) : null; } }
    const g = c0 !== null ? sub(g1, mul(g0, c0)) : g1;
    if (len(g) < 1e-9) break;
    l = unit(g);
    // each mass's albedo against the model, then again without the facets turned from the light
    for (const gr of groups) { let s = 0, m = 0; for (const f of ok) if (f.g === gr) { s += f.L; m += AMB + DIF * Math.max(0, dot(f.n, l)); } if (m > 0 && s > 0) alb.set(gr, s / m); }
    const mean = [...alb.values()].reduce((x, y) => x + y, 0) / alb.size;
    for (const gr of groups) alb.set(gr, alb.get(gr) / mean);
    const lit = ok.filter((f) => dot(f.n, l) > 0);
    use = lit.length >= 3 ? lit : ok;
  }
  return l;
}

/**
 * Tone every traced facet of the masses traced through one camera under one light.
 * form = the stored form (its trace polys are written), b = the form built (traces applied), camName / camPos = the
 * camera, img = its image, o = {light?:[x,y,z], all?: also the facets whose tone the author typed, same(M) -> the
 * mass's trace is of this camera}. -> {light_dir, light_from, masses, facets, steps:{mass:[..]}} | null (no facet)
 */
export function retone(form, b, camName, camPos, img, o = {}) {
  const idOf = o.idOf ?? ((x) => x), rows = [];
  for (const M of form.masses || []) {
    if (!M || !M.trace || !(o.same ? o.same(M) : (M.trace.cam ?? camName) === camName)) continue;
    const m = b.masses.find((x) => x.id === idOf(M.id));
    if (!m) continue;
    M.trace.polys.forEach((tp, i) => {
      const fid = facetId(m.id, tp, i), L = m.polys.filter((q) => q.id === fid || q.of === fid);
      let n = null;
      if (L.length) {
        let s = [0, 0, 0], cc = [0, 0, 0], k = 0;
        for (const p of L) { const Q = p.ids.map((id) => b.P.get(id)); s = add(s, newell(Q)); for (const q of Q) { cc = add(cc, q); k++; } }
        n = unit(s); if (dot(n, sub(camPos, mul(cc, 1 / k))) < 0) n = mul(n, -1);
      }
      rows.push({ M, tp, i, n, L: lumOf(img, tp.pts), g: M.id });
    });
  }
  const ok = rows.filter((r) => r.n && r.L !== null);
  if (!ok.length) return null;
  let l = null, from = 'ref';
  if (o.light !== undefined) {
    if (!Array.isArray(o.light) || o.light.length !== 3 || !o.light.every((v) => Number.isFinite(Number(v))) || len(o.light.map(Number)) < 1e-9) throw new Error('trace light must be [x, y, z]: the direction from the model toward the light (the tone_from_ref.light_dir of an earlier reply, or your own)');
    l = unit(o.light.map(Number)); from = 'given';
  } else l = fitLight(ok);
  if (!l) { l = [0.4, 0.8, 0.5]; l = unit(l); from = 'default (too few facets to find a light)'; }
  const shade = (n) => AMB + DIF * Math.max(0, dot(n, l));
  const steps = {}, masses = [];
  let facets = 0;
  for (const g of [...new Set(rows.map((r) => r.g))]) {
    const R = rows.filter((r) => r.g === g), good = R.filter((r) => r.n && r.L !== null);
    if (!good.length) continue;
    const mean = good.reduce((s, r) => s + r.L, 0) / good.length, ms = good.reduce((s, r) => s + shade(r.n), 0) / good.length;
    steps[g] = R.map((r) => {
      if (!r.n || r.L === null) return null;
      const t = r3(Math.max(-TONE_MAX, Math.min(TONE_MAX, r.L / Math.max(1, mean) / (shade(r.n) / ms) - 1))) + 0;
      // a tone the author typed stays (all:true re-tones those too)
      if (r.tp.tone !== undefined && !r.tp.auto && !o.all) return r.tp.tone;
      r.tp.tone = t; r.tp.auto = true; facets++;
      return t;
    });
    masses.push(g);
  }
  const dir = l.map(r3);
  form.trace_light = { ...(form.trace_light || {}), [camName]: { dir, from } };
  return { light_dir: dir, light_from: from, masses, facets, steps };
}
