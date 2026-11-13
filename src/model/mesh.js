// Mesh: triangles grouped by texture, with face records; weld() for export (moved from model3d.js).
import { add, sub, cross, dot, len, norm, applyP, det3, cofactor } from './math.js';

// ---------- mesh ----------
/**
 * Triangle mesh grouped by texture (one glTF primitive / material per texture). Base groups keep
 * a face list {v, vc, i, ic, n, mode, ...props}; overlay groups (decal shells) carry uv0 (base
 * world UV) and per-vertex alpha besides their own uv (exported as TEXCOORD_1).
 */
export class Mesh {
  constructor() { this.groups = new Map(); }
  group(tex, overlay = false) {
    const key = overlay ? `ov:${tex.key}` : tex.key;
    let g = this.groups.get(key);
    if (!g) {
      g = { tex, pos: [], nrm: [], uv: [], idx: [] };
      if (overlay) Object.assign(g, { overlay: true, uv0: [], alpha: [] }); else g.faces = [];
      this.groups.set(key, g);
    }
    return g;
  }
  /**
   * Planar-ish polygon face (fan triangulated). Winding is fixed automatically so the face
   * points along `nominal` (default: the normal); degenerate triangles are skipped.
   * mode: 0 = keep UV, 1 = world planar tiling, 2 = keep u + world v. Returns the face record.
   */
  face(tex, P, N, UV, nominal, mode = 0) {
    const k = P.length, perV = Array.isArray(N[0]);
    const nn = nominal || (perV ? N.reduce(add) : N);
    let c = [0, 0, 0];
    for (let i = 1; i < k - 1; i++) c = add(c, cross(sub(P[i], P[0]), sub(P[i + 1], P[0])));
    const flip = dot(c, nn) < 0;
    const g = this.group(tex), base = g.pos.length / 3, i0 = g.idx.length;
    for (let i = 0; i < k; i++) { g.pos.push(P[i][0], P[i][1], P[i][2]); const n = perV ? N[i] : N; g.nrm.push(n[0], n[1], n[2]); g.uv.push(UV[i][0], UV[i][1]); }
    for (let i = 1; i < k - 1; i++) {
      if (len(cross(sub(P[i], P[0]), sub(P[i + 1], P[0]))) < 1e-9) continue;
      if (flip) g.idx.push(base, base + i + 1, base + i); else g.idx.push(base, base + i, base + i + 1);
    }
    const f = { v: base, vc: k, i: i0, ic: g.idx.length - i0, n: norm(nn), mode };
    g.faces.push(f);
    return f;
  }
  /** Flat polygon with an explicit triangulation (caps). */
  polygon(tex, P, n, UV, tris, mode = 0) {
    const g = this.group(tex), base = g.pos.length / 3, i0 = g.idx.length;
    for (let i = 0; i < P.length; i++) { g.pos.push(P[i][0], P[i][1], P[i][2]); g.nrm.push(n[0], n[1], n[2]); g.uv.push(UV[i][0], UV[i][1]); }
    for (const [a, b, c] of tris) {
      const cr = cross(sub(P[b], P[a]), sub(P[c], P[a]));
      if (len(cr) < 1e-9) continue;
      if (dot(cr, n) < 0) g.idx.push(base + a, base + c, base + b); else g.idx.push(base + a, base + b, base + c);
    }
    const f = { v: base, vc: P.length, i: i0, ic: g.idx.length - i0, n: n.slice(), mode };
    g.faces.push(f);
    return f;
  }
  get faces() { const out = []; for (const g of this.groups.values()) if (g.faces) for (const f of g.faces) out.push({ g, f }); return out; }
  transform(M) {
    const C = cofactor(M), sg = Math.sign(det3(M)) || 1;
    const tn = (n) => norm(applyP(C, n).map((v) => v * sg));
    for (const g of this.groups.values()) {
      for (let i = 0; i < g.pos.length; i += 3) {
        const p = applyP(M, [g.pos[i], g.pos[i + 1], g.pos[i + 2]]);
        g.pos[i] = p[0]; g.pos[i + 1] = p[1]; g.pos[i + 2] = p[2];
        const n = tn([g.nrm[i], g.nrm[i + 1], g.nrm[i + 2]]);
        g.nrm[i] = n[0]; g.nrm[i + 1] = n[1]; g.nrm[i + 2] = n[2];
      }
      if (g.faces) for (const f of g.faces) f.n = tn(f.n);
      if (sg < 0) for (let i = 0; i < g.idx.length; i += 3) { const t = g.idx[i + 1]; g.idx[i + 1] = g.idx[i + 2]; g.idx[i + 2] = t; }
    }
    return this;
  }
  /** Map positions with any function (normals with fn on the normal; must be a rotation). */
  map(fp, fn) {
    for (const g of this.groups.values()) {
      for (let i = 0; i < g.pos.length; i += 3) {
        const p = fp([g.pos[i], g.pos[i + 1], g.pos[i + 2]]), n = fn([g.nrm[i], g.nrm[i + 1], g.nrm[i + 2]]);
        for (let k = 0; k < 3; k++) { g.pos[i + k] = p[k]; g.nrm[i + k] = n[k]; }
      }
      if (g.faces) for (const f of g.faces) f.n = fn(f.n);
    }
    return this;
  }
  add(other) {
    for (const o of other.groups.values()) {
      const g = this.group(o.tex, !!o.overlay), base = g.pos.length / 3, i0 = g.idx.length;
      for (const v of o.pos) g.pos.push(v);
      for (const v of o.nrm) g.nrm.push(v);
      for (const v of o.uv) g.uv.push(v);
      for (const i of o.idx) g.idx.push(base + i);
      if (o.overlay) {
        for (const v of o.uv0) g.uv0.push(v);
        for (const v of o.alpha) g.alpha.push(v);
        // rig node per vertex (overlay shells have no face records)
        if (o.vnode) { if (!g.vnode) g.vnode = new Array(base).fill(null); for (const v of o.vnode) g.vnode.push(v); }
        else if (g.vnode) for (let k = 0; k < o.pos.length / 3; k++) g.vnode.push(null);
      } else for (const f of o.faces) g.faces.push({ ...f, n: f.n.slice(), v: f.v + base, i: f.i + i0 });
    }
    return this;
  }
  clone() { return new Mesh().add(this); }
  /** Deep copy keeping every per-vertex extra (AO, lightmap / damage UVs, damage RGBA, morph targets, skin, rig nodes). */
  cloneFull() {
    const m = new Mesh();
    const cp = (v) => (v && typeof v === 'object' && typeof v.length === 'number' ? Array.from(v) : v);
    for (const [k, g] of this.groups) {
      const o = { ...g, pos: cp(g.pos), nrm: cp(g.nrm), uv: cp(g.uv), idx: cp(g.idx) };
      for (const key of ['uv0', 'alpha', 'ao', 'uv1', 'uvd', 'dmg', 'vnode']) if (g[key]) o[key] = cp(g[key]);
      if (g.faces) o.faces = g.faces.map((f) => ({ ...f, n: f.n.slice() }));
      if (g.morphs) o.morphs = g.morphs.map((t) => ({ name: t.name, pos: cp(t.pos), nrm: cp(t.nrm) }));
      if (g.skin) o.skin = { j: cp(g.skin.j), w: cp(g.skin.w) };
      m.groups.set(k, o);
    }
    return m;
  }
  /** Each face gets props (part id, CTM tag, overlays, material key) unless already set. */
  tagFaces(props) {
    for (const g of this.groups.values()) if (g.faces) for (const f of g.faces) {
      for (const [k, v] of Object.entries(props)) if (v !== undefined && f[k] === undefined) f[k] = v;
      if (f.mat === undefined) f.mat = g.tex.canvas ?? g.tex.key;
    }
    return this;
  }
  get triangles() { let n = 0; for (const g of this.groups.values()) n += g.idx.length / 3; return n; }
  bounds() {
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    for (const g of this.groups.values()) for (let i = 0; i < g.pos.length; i += 3) for (let k = 0; k < 3; k++) {
      if (g.pos[i + k] < min[k]) min[k] = g.pos[i + k];
      if (g.pos[i + k] > max[k]) max[k] = g.pos[i + k];
    }
    return min[0] === Infinity ? { min: [0, 0, 0], max: [0, 0, 0] } : { min, max };
  }
}

/** X4: bounds of the faces not tagged ground (f.gnd: a cloth / mat under the object); null when no face is ground or all are. */
export function groundlessBounds(mesh) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  let ground = 0, rest = 0;
  for (const g of mesh.groups.values()) if (g.faces) for (const f of g.faces) {
    if (f.gnd) { ground++; continue; }
    rest++;
    for (let q = f.v; q < f.v + f.vc; q++) for (let k = 0; k < 3; k++) { const v = g.pos[q * 3 + k]; if (v < min[k]) min[k] = v; if (v > max[k]) max[k] = v; }
  }
  return ground && rest && min[0] !== Infinity ? { min, max } : null;
}

/** Merge identical vertices of a group into compact typed arrays. */
export function weld(g) {
  const map = new Map(), pos = [], nrm = [], uv = [], uv0 = [], alpha = [], remap = new Uint32Array(g.pos.length / 3);
  const q = (v) => Math.round(v * 1e5);
  const ov = !!g.overlay;
  // optional per-vertex data (baked AO, AO lightmap UVs, morph targets) joins the key only when present
  const hasAO = !ov && !!g.ao, hasUV1 = !ov && !!g.uv1, morphs = g.morphs ? g.morphs : null, skin = g.skin || null, hasDmg = !ov && !!g.dmg, hasUVD = !ov && !!g.uvd;
  const va = !ov && g.vattr ? Object.entries(g.vattr) : null, vout = va ? va.map(() => []) : null; // materials v2 vertex data
  const sj = [], sw = [], dmg = [], ao = [], uv1 = [], uvd = [], mpos = morphs ? morphs.map(() => []) : null, mnrm = morphs ? morphs.map(() => []) : null;
  for (let i = 0; i < g.pos.length / 3; i++) {
    let key = `${q(g.pos[i * 3])},${q(g.pos[i * 3 + 1])},${q(g.pos[i * 3 + 2])},${q(g.nrm[i * 3])},${q(g.nrm[i * 3 + 1])},${q(g.nrm[i * 3 + 2])},${q(g.uv[i * 2])},${q(g.uv[i * 2 + 1])}`;
    if (ov) key += `,${q(g.uv0[i * 2])},${q(g.uv0[i * 2 + 1])},${q(g.alpha[i])}`;
    if (hasAO) key += `,a${q(g.ao[i])}`;
    if (hasUV1) key += `,l${q(g.uv1[i * 2])},${q(g.uv1[i * 2 + 1])}`;
    if (hasUVD) key += `,c${q(g.uvd[i * 2])},${q(g.uvd[i * 2 + 1])}`;
    if (morphs) for (const t of morphs) key += `,m${q(t.pos[i * 3])},${q(t.pos[i * 3 + 1])},${q(t.pos[i * 3 + 2])}`;
    if (skin) for (let k = 0; k < 4; k++) key += `,s${skin.j[i * 4 + k]}:${skin.w[i * 4 + k]}`;
    if (va) for (const [k, a] of va) { key += `,${k}`; for (let c = 0; c < a.size; c++) key += `,${q(a.data[i * a.size + c])}`; }
    if (hasDmg) key += `,d${q(g.dmg[i * 4])},${q(g.dmg[i * 4 + 1])},${q(g.dmg[i * 4 + 2])},${q(g.dmg[i * 4 + 3])}`;
    let j = map.get(key);
    if (j === undefined) {
      j = pos.length / 3; map.set(key, j);
      pos.push(g.pos[i * 3], g.pos[i * 3 + 1], g.pos[i * 3 + 2]); nrm.push(g.nrm[i * 3], g.nrm[i * 3 + 1], g.nrm[i * 3 + 2]); uv.push(g.uv[i * 2], g.uv[i * 2 + 1]);
      if (ov) { uv0.push(g.uv0[i * 2], g.uv0[i * 2 + 1]); alpha.push(g.alpha[i]); }
      if (hasAO) ao.push(g.ao[i]);
      if (hasUV1) uv1.push(g.uv1[i * 2], g.uv1[i * 2 + 1]);
      if (hasUVD) uvd.push(g.uvd[i * 2], g.uvd[i * 2 + 1]);
      if (va) va.forEach(([, a], k) => { for (let c = 0; c < a.size; c++) vout[k].push(a.data[i * a.size + c]); });
      if (hasDmg) dmg.push(g.dmg[i * 4], g.dmg[i * 4 + 1], g.dmg[i * 4 + 2], g.dmg[i * 4 + 3]);
      if (morphs) morphs.forEach((t, k) => { mpos[k].push(t.pos[i * 3], t.pos[i * 3 + 1], t.pos[i * 3 + 2]); mnrm[k].push(t.nrm[i * 3], t.nrm[i * 3 + 1], t.nrm[i * 3 + 2]); });
      if (skin) for (let k = 0; k < 4; k++) { sj.push(skin.j[i * 4 + k]); sw.push(skin.w[i * 4 + k]); }
    }
    remap[i] = j;
  }
  const out = { tex: g.tex, pos: new Float32Array(pos), nrm: new Float32Array(nrm), uv: new Float32Array(uv), idx: Uint32Array.from(g.idx, (i) => remap[i]) };
  if (ov) Object.assign(out, { overlay: true, uv0: new Float32Array(uv0), alpha: new Float32Array(alpha) });
  if (hasAO) out.ao = new Float32Array(ao);
  if (hasUV1) out.uv1 = new Float32Array(uv1);
  if (hasUVD) out.uvd = new Float32Array(uvd);
  if (hasDmg) out.dmg = new Float32Array(dmg);
  if (morphs) out.morphs = morphs.map((t, k) => ({ name: t.name, pos: new Float32Array(mpos[k]), nrm: new Float32Array(mnrm[k]) }));
  // skin weights (art_model skin): JOINTS_0 / WEIGHTS_0, 4 per vertex
  if (skin) out.skin = { j: Uint16Array.from(sj), w: Float32Array.from(sw) };
  if (va) out.vattr = Object.fromEntries(va.map(([k, a], j) => [k, { size: a.size, data: new Float32Array(vout[j]) }]));
  return out;
}
