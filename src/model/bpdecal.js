// Blueprint decals and wear (W3c): crisp, high-resolution texture detail for smooth models.
// - bp_decal part: a flat quad whose texture is rasterised from vector shapes (fills, hazard stripes) and
//   lettering in a built-in stroke font, with anti-aliased coverage (4 sub-scanlines, exact horizontal
//   span coverage), so lettering stays sharp under linear filtering at any normal viewing distance.
// - applyWear(mesh, wear, plateNormal): painted-metal variation on a built plate: tileable smudge noise in
//   the albedo and roughness of the faces, and worn (lighter, more metallic) bevel faces where edges catch
//   light. Deterministic (seeded).
import { Mesh } from './mesh.js';
import { vfontLoops, vfontWidth, VFONTS } from './vfont.js';
import { hash3 } from '../util.js';
import { blockLoops, iconShapes, screenGraphics } from './formdecal.js';

// ---------- stroke font (grid 0..4 x 0..6; '|' separates strokes, points "xy") ----------
// X1: 6 and 9 are a closed bowl with a flat stroke (their old hooks read as S); every glyph is checked against a table in test/x1-tester-bugs.test.js
const GLYPHS = {
  A: '00 03 15 35 43 40|02 42', B: '00 06 36 45 44 33 03|33 42 41 30 00', C: '45 36 06 00 30 41', D: '00 06 26 44 42 20 00',
  E: '40 00 06 46|03 33', F: '00 06 46|03 33', G: '45 36 06 00 40 43 23', H: '00 06|40 46|03 43', I: '10 30|20 26|16 36',
  J: '01 10 30 41 46', K: '00 06|03 13 46|13 40', L: '06 00 40', M: '00 06 23 46 40', N: '00 06 40 46', O: '10 01 05 16 36 45 41 30 10',
  P: '00 06 36 45 44 33 03', Q: '10 01 05 16 36 45 42 30 10|31 40', R: '00 06 36 45 44 33 03|23 40', S: '01 10 30 41 42 33 13 04 05 16 36 45',
  T: '06 46|20 26', U: '06 01 10 30 41 46', V: '06 20 46', W: '06 10 23 30 46', X: '00 46|06 40', Y: '06 23 46|23 20', Z: '06 46 00 40',
  0: '10 01 05 16 36 45 41 30 10|14 32', 1: '14 26 20|10 30', 2: '05 16 36 45 44 00 40', 3: '05 16 36 45 44 33 13|33 42 41 30 10 01', 4: '30 36 03 43',
  5: '46 06 03 33 42 41 30 00', 6: '46 16 05 01 10 30 41 43 03', 7: '06 46 20', 8: '13 04 05 16 36 45 44 33 13 02 01 10 30 41 42 33', 9: '43 03 05 16 36 45 41 30 10',
  '-': '13 33', '.': '20 21', '/': '00 46', ':': '22 23|24 25', '<': '36 03 30', '>': '06 43 00', '+': '13 33|22 24', '!': '22 26|20 21', '#': '10 16|30 36|02 42|04 44', '%': '00 46|05 06|40 41', '_': '00 40', '=': '02 42|04 44', ' ': '',
};
const ADV = 6, H0 = 6; // advance and cap height in grid units
/** Text -> stroke polylines in text units (cap height 1), width in the same units. */
export function textStrokes(s) {
  const out = [];
  let x = 0;
  for (const ch of String(s).toUpperCase()) {
    const g = GLYPHS[ch] ?? GLYPHS['#'];
    for (const st of g.split('|').filter(Boolean)) out.push(st.trim().split(/\s+/).map((q) => [(x + Number(q[0])) / H0, Number(q[1]) / H0]));
    x += ADV;
  }
  return { strokes: out, w: Math.max(0, x - (ADV - 4)) / H0 };
}

// ---------- coverage rasteriser ----------
const SUB = 4;
/** Even-odd coverage (0..1) of closed loops (pixel coordinates, y down) into cov (Float32Array W*H, max-combined). */
export function coverLoops(cov, W, H, loops) {
  let y0 = Infinity, y1 = -Infinity;
  for (const P of loops) for (const p of P) { if (p[1] < y0) y0 = p[1]; if (p[1] > y1) y1 = p[1]; }
  const row = new Float32Array(W + 2);
  for (let y = Math.max(0, Math.floor(y0)); y <= Math.min(H - 1, Math.ceil(y1)); y++) {
    row.fill(0);
    for (let s = 0; s < SUB; s++) {
      const yc = y + (s + 0.5) / SUB, xs = [];
      for (const P of loops) for (let i = 0; i < P.length; i++) { const a = P[i], b = P[(i + 1) % P.length]; if ((a[1] > yc) !== (b[1] > yc)) xs.push(a[0] + ((yc - a[1]) * (b[0] - a[0])) / (b[1] - a[1])); }
      xs.sort((a, b) => a - b);
      for (let k = 0; k + 1 < xs.length; k += 2) {
        const a = Math.max(0, xs[k]), b = Math.min(W, xs[k + 1]);
        if (b <= a) continue;
        const ia = Math.floor(a), ib = Math.floor(b);
        if (ia === ib) { row[ia] += (b - a) / SUB; continue; }
        row[ia] += (ia + 1 - a) / SUB;
        for (let x = ia + 1; x < ib; x++) row[x] += 1 / SUB;
        if (ib < W) row[ib] += (b - ib) / SUB;
      }
    }
    for (let x = 0; x < W; x++) { const v = Math.min(1, row[x]); if (v > cov[y * W + x]) cov[y * W + x] = v; }
  }
}
/** A stroke (open polyline) as a closed outline of width w with square joins (pixel units). */
function strokeLoop(P, w) {
  const L = [], R = [];
  for (let i = 0; i < P.length; i++) {
    const a = P[Math.max(0, i - 1)], b = P[Math.min(P.length - 1, i + 1)];
    let dx = b[0] - a[0], dy = b[1] - a[1]; const l = Math.hypot(dx, dy) || 1; dx /= l; dy /= l;
    // extend the ends by half a width (square caps) so strokes meet cleanly at corners
    const ext = i === 0 ? -w / 2 : i === P.length - 1 ? w / 2 : 0;
    const p = [P[i][0] + dx * ext, P[i][1] + dy * ext], n = [-dy * (w / 2), dx * (w / 2)];
    L.push([p[0] + n[0], p[1] + n[1]]); R.push([p[0] - n[0], p[1] - n[1]]);
  }
  return [...L, ...R.reverse()];
}
const hexRGB = (h) => { const s = String(h ?? '#ffffff'); return /^#[0-9a-f]{6}$/i.test(s) ? [parseInt(s.slice(1, 3), 16), parseInt(s.slice(3, 5), 16), parseInt(s.slice(5, 7), 16)] : [255, 255, 255]; };
/** Composite a coverage mask in a colour over an RGBA buffer (straight alpha). */
function over(data, cov, col) {
  for (let i = 0; i < cov.length; i++) {
    const a = cov[i];
    if (a <= 0) continue;
    const o = i * 4, da = data[o + 3] / 255, oa = a + da * (1 - a);
    for (let k = 0; k < 3; k++) data[o + k] = Math.round((col[k] * a + data[o + k] * da * (1 - a)) / (oa || 1));
    data[o + 3] = Math.round(oa * 255);
  }
}

/**
 * Raster of one decal: shapes (unit square coords, v up) and text lines -> RGBA (W x H).
 * shapes: [{pts, holes?, color, pattern?:"hazard", color2?, stripe?}], text: [{s, box:[u0,v0,u1,v1], color, flip?, rot?}].
 */
export function decalRaster(W, H, shapes = [], text = []) {
  const data = new Uint8ClampedArray(W * H * 4);
  const px = ([u, v]) => [u * W, (1 - v) * H];
  // FM2: glyph stamps ({icon:"warning"|"arrow"|"chevrons"|"kills"|"barcode", box, color, n?, seed?}) among the shapes
  shapes = shapes.flatMap((s) => (s && s.icon !== undefined ? iconShapes(s) : [s]));
  for (const s of shapes) {
    const cov = new Float32Array(W * H);
    // X4: multi:[loops] = regions covered one by one and max-combined (stepped marks, letter cell runs that touch)
    if (Array.isArray(s.multi)) for (const L of s.multi) coverLoops(cov, W, H, [L.map(px)]);
    else coverLoops(cov, W, H, [s.pts, ...(s.holes ?? [])].map((P) => P.map(px)));
    if (s.pattern === 'hazard') {
      const c1 = hexRGB(s.color), c2 = hexRGB(s.color2 ?? '#16181c'), per = Math.max(2, (s.stripe ?? 0.25) * Math.min(W, H) * 2);
      const cA = new Float32Array(W * H), cB = new Float32Array(W * H);
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const i = y * W + x, c = cov[i];
        if (!c) continue;
        const ph = (((x + y) % per) + per) % per, d = Math.min(ph, per / 2 - ph < 0 ? per - ph : Math.abs(per / 2 - ph)), t = Math.max(0, Math.min(1, ph < per / 2 ? Math.min(ph + 0.5, per / 2 - ph + 0.5) : 0));
        void d; cA[i] = c * t; cB[i] = c * (1 - t);
      }
      over(data, cB, c2); over(data, cA, c1);
    } else over(data, cov, hexRGB(s.color));
  }
  for (const t of text) {
    // FM2: font "block" (bold filled letters) | "stencil" (block with bridges); size = cap height share of the box
    if (t.font === 'block' || t.font === 'stencil') {
      const cov = new Float32Array(W * H);
      const loops = blockLoops({ ...t, stencil: t.font === 'stencil' }, [t.box[0] * W, (1 - t.box[3]) * H, t.box[2] * W, (1 - t.box[1]) * H]);
      for (const L of loops) coverLoops(cov, W, H, [L]);
      over(data, cov, hexRGB(t.color));
      continue;
    }
    if (VFONTS.includes(t.font)) { // X11: heavy smooth vector letters fitted to the box (size = cap height share, weight 0..1)
      const [u0, v0, u1, v1] = t.box, bw = (u1 - u0) * W, bh = (v1 - v0) * H, rot = ((t.rot ?? 0) % 360 + 360) % 360, vert = rot === 90 || rot === 270;
      const along = vert ? bh : bw, across = vert ? bw : bh, tw = vfontWidth(t.s, t);
      if (!tw) continue;
      const k = Math.min(across * (t.size ?? 0.8), (along * 0.96) / tw), cx = (u0 + u1) / 2 * W, cy = (2 - v0 - v1) / 2 * H, a = (rot * Math.PI) / 180;
      const cov = new Float32Array(W * H);
      for (const L of vfontLoops(t.s, { ...t, stencil: t.font === 'sans_stencil' })) coverLoops(cov, W, H, [L.map(([x, y]) => { const lx = (t.flip ? -x : x) * k, ly = y * k; return [cx + lx * Math.cos(a) - ly * Math.sin(a), cy - (lx * Math.sin(a) + ly * Math.cos(a))]; })]);
      over(data, cov, hexRGB(t.color));
      continue;
    }
    if (t.font !== undefined && t.font !== 'stroke') throw new Error(`decal text font must be "stroke" (thin, default), "block" (bold), "stencil" (bold with bridges), "sans" or "sans_stencil" (heavy smooth vector letters); got ${JSON.stringify(t.font)}`);
    const { strokes, w } = textStrokes(t.s);
    if (!strokes.length) continue;
    const [u0, v0, u1, v1] = t.box, bw = (u1 - u0) * W, bh = (v1 - v0) * H;
    const rot = ((t.rot ?? 0) % 360 + 360) % 360, vert = rot === 90 || rot === 270;
    const along = vert ? bh : bw, across = vert ? bw : bh;
    const k = Math.min((across * (t.size ?? 1)) / 1.0, along / Math.max(w, 1e-6)) * 0.98; // cap height in pixels (FM2: size = share of the box)
    const sw = Math.max(1, k * (t.weight ?? 0.16)), tw = w * k, cx = (u0 * W + u1 * W) / 2, cy = ((1 - v1) * H + (1 - v0) * H) / 2;
    const align = t.align ?? 'center', off = align === 'left' ? -along / 2 + sw : align === 'right' ? along / 2 - tw - sw : -tw / 2;
    const cov = new Float32Array(W * H);
    const loops = strokes.map((S) => strokeLoop(S.map(([x, y]) => {
      let lx = off + x * k, ly = (y - 0.5) * k; // centred on the box, y up
      if (t.flip) lx = -lx;
      const a = (rot * Math.PI) / 180, rx = lx * Math.cos(a) - ly * Math.sin(a), ry = lx * Math.sin(a) + ly * Math.cos(a);
      return [cx + rx, cy - ry];
    }), sw));
    for (const L of loops) coverLoops(cov, W, H, [L]);
    over(data, cov, hexRGB(t.color));
  }
  return data;
}

/** bp_decal builder: {plane:"zy"|"xz"|"xy", size:[w,h], flip?, px:[W,H], shapes, text, glow?} -> one textured quad. */
export function bpDecal(a) {
  if (Array.isArray(a.quads)) return atlasDecal(a); // W3d: several quads sharing one atlas texture
  const [w, h] = Array.isArray(a.size) ? a.size.map(Number) : [Number(a.size) || 1, Number(a.size) || 1];
  if (!(w > 0) || !(h > 0)) throw new Error('bp_decal size must be [w, h] > 0');
  const [W, H] = Array.isArray(a.px) ? a.px.map((x) => Math.max(4, Math.min(2048, Math.round(x)))) : [256, 256];
  // FM2: screen:{bg, items} = authored screen graphics (glowing by default)
  const scr = a.screen ? screenGraphics(a.screen) : null;
  const shapes = [...(scr ? scr.shapes : []), ...(a.shapes ?? [])], text = [...(scr ? scr.text : []), ...(a.text ?? [])], glow = a.glow ?? !!scr;
  const key = `bpd:${JSON.stringify([W, H, shapes, text, !!glow])}`;
  const data = decalRaster(W, H, shapes, text);
  const t = { key, name: `decal_${hashStr(key)}`, width: W, height: H, data, gen: true, decal: true, ...(glow ? { emissive: data } : {}) };
  const m = new Mesh();
  // FM2: read_from:[x,y,z] (the side it is read from = its outward normal) + up:[x,y,z]: u runs to the reader's right, v up
  if (a.read_from !== undefined) {
    const B = decalBasis(a.read_from, a.up);
    const P2 = [[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]];
    const to3 = ([u, v]) => [B.r[0] * u + B.u[0] * v, B.r[1] * u + B.u[1] * v, B.r[2] * u + B.u[2] * v];
    const f = m.face(t, P2.map(to3), [B.n, B.n, B.n, B.n], [[0, 1], [1, 1], [1, 0], [0, 0]], B.n, 0);
    f.hard = true;
    return m;
  }
  if (a.relief) { quadGrid(m, t, { plane: a.plane, size: [w, h], flip: a.flip, relief: a.relief }, [0, 0, 1, 1], [0, 0, 0]); return m; }
  // quad in the plane: u along the first plane axis, v along the second; normal on the third (flip = negative)
  const pl = a.plane ?? 'zy', s = a.flip ? -1 : 1;
  const P2 = [[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]];
  const to3 = pl === 'zy' ? ([u, v]) => [0, v, u] : pl === 'xz' ? ([u, v]) => [v, 0, u] : ([u, v]) => [u, v, 0];
  const n = pl === 'zy' ? [s, 0, 0] : pl === 'xz' ? [0, s, 0] : [0, 0, s];
  const f = m.face(t, P2.map(to3), [n, n, n, n], [[0, 1], [1, 1], [1, 0], [0, 0]], n, 0);
  f.hard = true;
  return m;
}
/**
 * The frame of a decal read from direction n (unit outward normal): r = the reader's right, u = up on the decal. up defaults to
 * world +y (for a face looking up or down: -z for up, +z for down, so text runs along x and reads from the front).
 */
export function decalBasis(readFrom, up0) {
  const L = (v) => Math.hypot(v[0], v[1], v[2]);
  if (!Array.isArray(readFrom) || readFrom.length !== 3 || !(L(readFrom) > 0)) throw new Error('decal read_from must be [x, y, z] (the side the decal is read from, e.g. [1,0,0] for a face looking +x)');
  const n = readFrom.map((x) => x / L(readFrom));
  let up = Array.isArray(up0) && up0.length === 3 ? up0.slice() : Math.abs(n[1]) > 0.9 ? [0, 0, n[1] > 0 ? -1 : 1] : [0, 1, 0];
  const d = up[0] * n[0] + up[1] * n[1] + up[2] * n[2];
  up = [up[0] - n[0] * d, up[1] - n[1] * d, up[2] - n[2] * d];
  if (!(L(up) > 1e-6)) throw new Error('decal up must not be along read_from');
  up = up.map((x) => x / L(up));
  const r = [up[1] * n[2] - up[2] * n[1], up[2] * n[0] - up[0] * n[2], up[0] * n[1] - up[1] * n[0]]; // up x n = right, seen from n
  return { n, u: up, r };
}
const AXIS = { zy: 0, xz: 1, xy: 2 };
/**
 * One decal quad as a grid that follows a curved host (W3d): relief {n:[nu, nv], h:[(nu+1)(nv+1) offsets along the
 * plane normal, row by row from the bottom]}; uv = [u0, v0, u1, v1] of the texture (v up); at = the quad centre.
 */
function quadGrid(m, t, q, uv, at) {
  const [w, h] = Array.isArray(q.size) ? q.size.map(Number) : [Number(q.size) || 1, Number(q.size) || 1];
  const pl = q.plane ?? 'zy', ax = AXIS[pl] ?? 0, s = q.flip ? -1 : 1;
  const to3 = pl === 'zy' ? (u, v, d) => [d, v, u] : pl === 'xz' ? (u, v, d) => [v, d, u] : (u, v, d) => [u, v, d];
  const R = q.relief && Array.isArray(q.relief.n) ? q.relief : { n: [1, 1], h: [0, 0, 0, 0] };
  const nu = Math.max(1, Math.min(64, Math.round(R.n[0]))), nv = Math.max(1, Math.min(64, Math.round(R.n[1])));
  const H = Array.isArray(R.h) && R.h.length === (nu + 1) * (nv + 1) ? R.h.map(Number) : new Array((nu + 1) * (nv + 1)).fill(0);
  const P = (i, j) => { const p = to3(-w / 2 + (w * i) / nu, -h / 2 + (h * j) / nv, H[j * (nu + 1) + i]); return [p[0] + at[0], p[1] + at[1], p[2] + at[2]]; };
  const UV = (i, j) => [uv[0] + ((uv[2] - uv[0]) * i) / nu, 1 - (uv[1] + ((uv[3] - uv[1]) * j) / nv)];
  const nrm = (i, j) => { // from the neighbouring heights (central differences), pointing to the decal's side
    const hx = (H[j * (nu + 1) + Math.min(nu, i + 1)] - H[j * (nu + 1) + Math.max(0, i - 1)]) / ((w / nu) * (Math.min(nu, i + 1) - Math.max(0, i - 1)));
    const hy = (H[Math.min(nv, j + 1) * (nu + 1) + i] - H[Math.max(0, j - 1) * (nu + 1) + i]) / ((h / nv) * (Math.min(nv, j + 1) - Math.max(0, j - 1)));
    const g = to3(-hx * s, -hy * s, s), l = Math.hypot(...g);
    return g.map((x) => x / l);
  };
  const n0 = [0, 0, 0]; n0[ax] = s;
  for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
    const C = [[i, j], [i + 1, j], [i + 1, j + 1], [i, j + 1]];
    const f = m.face(t, C.map(([x, y]) => P(x, y)), C.map(([x, y]) => nrm(x, y)), C.map(([x, y]) => UV(x, y)), n0, 0);
    f.hard = nu * nv === 1;
  }
}
const ATLAS = new Map();
/** bp_decal with quads (W3d): {atlas:{px:[W,H], shapes, text, glow?}, quads:[{plane, size, at, flip?, uv:[u0,v0,u1,v1], relief?}]}. */
function atlasDecal(a) {
  const A = a.atlas ?? {};
  const [W, H] = Array.isArray(A.px) ? A.px.map((x) => Math.max(4, Math.min(4096, Math.round(x)))) : [256, 256];
  const key = `bpa:${JSON.stringify([W, H, A.shapes ?? [], A.text ?? [], !!A.glow])}`;
  let t = ATLAS.get(key);
  if (!t) {
    const data = decalRaster(W, H, A.shapes ?? [], A.text ?? []);
    t = { key, name: `decal_atlas_${hashStr(key)}`, width: W, height: H, data, gen: true, decal: true, ...(A.glow ? { emissive: data } : {}) };
    if (ATLAS.size > 16) ATLAS.clear();
    ATLAS.set(key, t);
  }
  const m = new Mesh();
  for (const [i, q] of a.quads.entries()) {
    if (!q || !Array.isArray(q.uv) || q.uv.length !== 4) throw new Error(`bp_decal quads[${i}] needs uv:[u0,v0,u1,v1] (its cell in the atlas)`);
    quadGrid(m, t, q, q.uv.map(Number), Array.isArray(q.at) ? q.at.map(Number) : [0, 0, 0]);
  }
  return m;
}
function hashStr(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36); }

// ---------- wear ----------
/** Tileable value noise 0..1 on an N x N grid (period N), octaves summed. */
function tileNoise(N, seed, cells = [4, 8, 16, 32], weights = [0.45, 0.3, 0.15, 0.1]) {
  const out = new Float32Array(N * N);
  cells.forEach((c, o) => {
    const g = (x, y) => hash3(((x % c) + c) % c, ((y % c) + c) % c, seed * 31 + o);
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const fx = (x / N) * c, fy = (y / N) * c, xi = Math.floor(fx), yi = Math.floor(fy), tx = fx - xi, ty = fy - yi;
      const sx = tx * tx * (3 - 2 * tx), sy = ty * ty * (3 - 2 * ty);
      const v = (g(xi, yi) * (1 - sx) + g(xi + 1, yi) * sx) * (1 - sy) + (g(xi, yi + 1) * (1 - sx) + g(xi + 1, yi + 1) * sx) * sy;
      out[y * N + x] += v * weights[o];
    }
  });
  return out;
}
const avgColor = (t) => {
  const d = t.data, n = Math.max(1, (t.width * t.height) | 0); let r = 0, g = 0, b = 0;
  for (let i = 0; i < n; i++) { r += d[i * 4]; g += d[i * 4 + 1]; b += d[i * 4 + 2]; }
  return [r / n, g / n, b / n];
};
const NOISE = new Map();
/** Variant textures of a base colour texture: {face, edge}. amount 0..1. */
function wearTextures(base, amount, seed) {
  const key = `${base.key}|wear:${amount}:${seed}`;
  if (NOISE.has(key)) return NOISE.get(key);
  const N = 128, nz = tileNoise(N, seed), spots = tileNoise(N, seed + 7, [8, 16], [0.6, 0.4]);
  const col = avgColor(base);
  const face = new Uint8ClampedArray(N * N * 4), rough = new Uint8ClampedArray(N * N * 4);
  for (let i = 0; i < N * N; i++) {
    const smudge = Math.max(0, spots[i] - 0.55) * 2.2; // sparse darker smudges
    const k = 1 + (nz[i] - 0.5) * 0.12 * amount - smudge * 0.10 * amount;
    for (let c = 0; c < 3; c++) face[i * 4 + c] = Math.round(col[c] * k);
    face[i * 4 + 3] = 255;
    const r = Math.round(255 * Math.max(0, Math.min(1, 0.45 + (nz[i] - 0.5) * 0.5 * amount + smudge * 0.3 * amount)));
    rough[i * 4] = rough[i * 4 + 1] = rough[i * 4 + 2] = r; rough[i * 4 + 3] = Math.round(255 * Math.min(1, amount * 0.8));
  }
  const lift = (c) => Math.round(c + (225 - c) * 0.35 * amount);
  const E = 8, edge = new Uint8ClampedArray(E * E * 4), metal = new Uint8ClampedArray(E * E * 4);
  for (let i = 0; i < E * E; i++) { edge.set([lift(col[0]), lift(col[1]), lift(col[2]), 255], i * 4); metal.set([230, 230, 230, Math.round(255 * Math.min(1, amount))], i * 4); }
  const out = {
    face: { ...base, key: `${key}:f`, name: `${base.name || 'wear'}_wear`, imageKey: undefined, width: N, height: N, data: face, roughData: rough, gen: true, wearRoot: base.wearRoot ?? base }, // X1: wearRoot = the plain texture (form wear variants are shared through it)
    edge: { ...base, key: `${key}:e`, name: `${base.name || 'wear'}_edge`, imageKey: undefined, width: E, height: E, data: edge, metalData: metal, gen: true, wearRoot: base.wearRoot ?? base, wornEdge: true },
  };
  NOISE.set(key, out);
  return out;
}
/**
 * Re-texture a built plate: caps (faces along the plate normal) take the smudge texture, bevel faces the worn
 * edge texture; walls keep the base. wear = {amount 0..1, seed}. Faces keep their triangles.
 */
export function applyWear(mesh, wear, n) {
  const amount = Math.max(0, Math.min(1, Number(wear.amount ?? wear) || 0)), seed = Math.round(Number(wear.seed ?? 1)) || 1;
  if (!amount) return mesh;
  const out = new Mesh();
  for (const g of mesh.groups.values()) {
    if (g.overlay || !g.faces) { out.groups.set(g.tex.key, g); continue; }
    const T = wearTextures(g.tex, amount, seed);
    for (const f of g.faces) {
      const c = n ? Math.abs(f.n[0] * n[0] + f.n[1] * n[1] + f.n[2] * n[2]) : 1; // FM2: n = null (a form): every face smudged
      const tex = c > 0.985 ? T.face : c < 0.02 ? g.tex : T.edge;
      const dst = out.group(tex), base = dst.pos.length / 3, i0 = dst.idx.length;
      const map = new Map();
      for (let q = f.i; q < f.i + f.ic; q++) {
        const vi = g.idx[q];
        if (!map.has(vi)) { map.set(vi, dst.pos.length / 3); dst.pos.push(g.pos[vi * 3], g.pos[vi * 3 + 1], g.pos[vi * 3 + 2]); dst.nrm.push(g.nrm[vi * 3], g.nrm[vi * 3 + 1], g.nrm[vi * 3 + 2]); dst.uv.push(g.uv[vi * 2], g.uv[vi * 2 + 1]); }
        dst.idx.push(map.get(vi));
      }
      dst.faces.push({ ...f, n: f.n.slice(), v: base, vc: dst.pos.length / 3 - base, i: i0, ic: dst.idx.length - i0 });
    }
  }
  return out;
}
