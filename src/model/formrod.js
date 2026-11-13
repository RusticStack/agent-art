// X10 item 9: rods, cables and hoses as form masses, between named form points (or [x,y,z] metres):
//   {id, rod:{from:"<point id>"|[x,y,z], to, via?:[..], r, sag?:m | slack?:0.05, wires?:1, gap?, sides?:8,
//             clips?:[{at:0..1, len?, r?}], material?}}
// The path sags downward (-y) by sag metres at its middle; wires lay several tubes side by side; clips are short collars.
import { sweep } from '../sweep.js';

const fin = Number.isFinite;
export const FORM_ROD_HELP = 'rod:{from:"<point id>"|[x,y,z], to, via?:[..], r (m), sag?:m | slack?:0.05, wires?:1, gap?, sides?:8, clips?:[{at:0..1, len?, r?}]}';
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const unit = (a) => { const l = len(a); return l > 1e-12 ? mul(a, 1 / l) : [0, 0, 0]; };
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/** The rod's points ids it names (for the form's point checks). */
export function rodPointIds(R) { return [R.from, ...(Array.isArray(R.via) ? R.via : []), R.to].filter((q) => typeof q === 'string'); }

/** Check a rod spec. -> normalised {pts:[ids|xyz], r, sag, wires, gap, sides, clips} */
export function normFormRod(R, where) {
  if (!R || typeof R !== 'object' || Array.isArray(R)) throw new Error(`${where}: ${FORM_ROD_HELP}`);
  const okP = (q) => typeof q === 'string' || (Array.isArray(q) && q.length === 3 && q.every((x) => fin(Number(x))));
  const pts = [R.from, ...(R.via ?? []), R.to];
  if (!Array.isArray(R.via ?? []) || !pts.every(okP)) throw new Error(`${where}: from, to (and via) are point ids or [x,y,z] metres; ${FORM_ROD_HELP}`);
  const r = Number(R.r);
  if (!(r > 0)) throw new Error(`${where}: r (the tube radius, metres) must be > 0`);
  const wires = Math.max(1, Math.min(8, Math.round(Number(R.wires ?? 1))));
  const clips = R.clips ?? [];
  if (!Array.isArray(clips) || clips.some((c) => !c || !fin(Number(c.at)) || c.at < 0 || c.at > 1)) throw new Error(`${where}: clips must be [{at:0..1 (along the rod), len?, r?}]`);
  return { pts, r, sag: R.sag, slack: R.slack, wires, gap: Number(R.gap ?? r * 2.4), sides: R.sides ?? 8, clips };
}

/** The sagging centre line (metres) of a rod through its resolved points. */
function centreLine(Q, sag0, slack) {
  const L = Q.slice(1).reduce((s, q, i) => s + len(sub(q, Q[i])), 0);
  const sag = fin(Number(sag0)) ? Number(sag0) : fin(Number(slack)) ? Number(slack) * L * 0.5 : 0;
  if (!(sag > 0)) return Q;
  const out = [], n = Math.max(8, Math.min(48, Math.round(L / 0.02)));
  const cum = [0]; for (let i = 1; i < Q.length; i++) cum.push(cum[i - 1] + len(sub(Q[i], Q[i - 1])));
  for (let s = 0; s <= n; s++) {
    const d = (L * s) / n; let i = 0; while (i + 2 < Q.length && cum[i + 1] < d) i++;
    const t = (d - cum[i]) / Math.max(1e-12, cum[i + 1] - cum[i]), p = add(Q[i], mul(sub(Q[i + 1], Q[i]), t)), u = d / L;
    out.push([p[0], p[1] - sag * 4 * u * (1 - u), p[2]]);
  }
  return out;
}

/** The meshes of one rod mass: tubes (one per wire) and clips. P = the form points; k = units per metre. -> {meshes, segments} */
export function rodMeshes(N, P, k, tex, id) {
  const Q = N.pts.map((q) => {
    if (Array.isArray(q)) return q.map(Number);
    const p = P.get(q);
    if (!p) throw new Error(`form mass "${id}" rod: no point "${q}" (rod ends name form points or give [x,y,z])`);
    return p.slice(0, 3);
  });
  const C = centreLine(Q, N.sag, N.slack), ctx = { tex: () => tex };
  const side = unit(cross(unit(sub(C[C.length - 1], C[0])), [0, 1, 0])), s0 = len(side) > 0.5 ? side : [1, 0, 0];
  const meshes = [];
  for (let w = 0; w < N.wires; w++) {
    const off = mul(s0, (w - (N.wires - 1) / 2) * N.gap);
    meshes.push(sweep({ path: C.map((p) => mul(add(p, off), k)), r: N.r * k, sides: N.sides }, ctx));
  }
  // clips: a short collar around all the wires at a share of the length
  const cum = [0]; for (let i = 1; i < C.length; i++) cum.push(cum[i - 1] + len(sub(C[i], C[i - 1])));
  const L = cum[cum.length - 1];
  for (const c of N.clips) {
    const d = c.at * L; let i = 0; while (i + 2 < C.length && cum[i + 1] < d) i++;
    const t = (d - cum[i]) / Math.max(1e-12, cum[i + 1] - cum[i]), p = add(C[i], mul(sub(C[i + 1], C[i]), t)), dir = unit(sub(C[i + 1], C[i]));
    const h = Number(c.len ?? N.r * 3) / 2, rr = Number(c.r ?? (N.r * 1.5 + ((N.wires - 1) * N.gap) / 2));
    meshes.push(sweep({ path: [mul(sub(p, mul(dir, h)), k), mul(add(p, mul(dir, h)), k)], r: rr * k, sides: N.sides }, ctx));
  }
  return { meshes, segments: N.wires * (C.length - 1) };
}
