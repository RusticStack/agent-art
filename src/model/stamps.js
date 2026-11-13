// Blueprint stamps (W3c): reusable sub-drawings that expand to plain paths before anything else reads
// the blueprint, so a 300-path design costs a few dozen instances.
//   blueprint.stamps = {"<name>": {paths:[Path..], params:{len:0.04, ..}}}   (local coords, origin = anchor)
//   instance in a view: {stamp, at:[u,v], rot?, scale?: s|[su,sv], mirror?, params?, id_prefix?, depth?,
//                        material?, layer?, both?, repeat?}
//   repeat on any path or instance: {n, step:[du,dv]} | {along:"<path id>"|[[u,v],..], n, orient?}
// A stamp's own paths may use "$name" (or "$name*0.5", "-$d1+0.001", ..) for any number: params, plus d0 / d1
// from the instance depth. The built-in library (STAMP_LIB) is general: bolt, vent, grille, rail, ribs,
// knurl, panel, hinge, cable, label, readout, ring, spring, truss.
// Pure functions; the output is a blueprint whose views hold only plain paths.

const fin = (x) => typeof x === 'number' && Number.isFinite(x);
const R = (d) => (d * Math.PI) / 180;
const rect = (u0, v0, u1, v1) => [[u0, v0], [u1, v0], [u1, v1], [u0, v1]];
const circle = (r, n = 16, c = [0, 0], a0 = 0) => Array.from({ length: n }, (_, k) => { const a = a0 + (2 * Math.PI * k) / n; return [c[0] + r * Math.cos(a), c[1] + r * Math.sin(a)]; });
/** A rectangle with chamfered corners (c = corner cut, metres). */
const chamferRect = (u0, v0, u1, v1, c) => {
  c = Math.max(0, Math.min(c, (u1 - u0) / 2 - 1e-6, (v1 - v0) / 2 - 1e-6));
  if (c <= 0) return rect(u0, v0, u1, v1);
  return [[u0 + c, v0], [u1 - c, v0], [u1, v0 + c], [u1, v1 - c], [u1 - c, v1], [u0 + c, v1], [u0, v1 - c], [u0, v0 + c]];
};
const rev = (P) => P.slice().reverse();
/** Depth helpers: d = instance depth [d0, d1] (a proud slab on a face); raise = above d1. */
const dz = (d, a, b) => [d[0] + (d[1] - d[0]) * a, d[0] + (d[1] - d[0]) * b];

// Each library stamp: (params p, depth d, material m) -> paths in local metres (ids local; the expander
// prefixes them). p holds the documented defaults merged with the instance params.
export const STAMP_LIB = {
  bolt: {
    doc: 'r:0.003, sides:6 (0 = round), socket:"hex"|"slot"|"cross"|"none", washer:0 (washer radius): a bevelled head; the socket is a hole down to the face under it',
    params: { r: 0.003, sides: 6, socket: 'hex', washer: 0 },
    make(p, d, m) {
      const out = [];
      if (p.washer > p.r) out.push({ id: 'washer', pts: circle(p.washer, 20), depth: dz(d, 0, 0.35), bevel: 0.0002, material: 'steel', shade: 'smooth' });
      const head = p.sides >= 3 ? circle(p.r, Math.round(p.sides), [0, 0], Math.PI / 6) : circle(p.r, 20);
      const s = p.r * 0.42, hole = p.socket === 'hex' ? circle(s, 6) : p.socket === 'slot' ? rect(-p.r * 0.75, -s * 0.28, p.r * 0.75, s * 0.28) : p.socket === 'cross' ? [[-s * 1.4, -s * 0.25], [-s * 0.25, -s * 0.25], [-s * 0.25, -s * 1.4], [s * 0.25, -s * 1.4], [s * 0.25, -s * 0.25], [s * 1.4, -s * 0.25], [s * 1.4, s * 0.25], [s * 0.25, s * 0.25], [s * 0.25, s * 1.4], [-s * 0.25, s * 1.4], [-s * 0.25, s * 0.25], [-s * 1.4, s * 0.25]] : null;
      out.push({ id: 'head', pts: head, ...(hole ? { holes: [rev(hole)] } : {}), depth: d, bevel: Math.min(p.r * 0.2, (d[1] - d[0]) * 0.45), material: m ?? 'steel', shade: p.sides >= 3 && p.sides <= 8 ? 'auto' : 'smooth' });
      if (hole) out.push({ id: 'socket', pts: hole, depth: dz(d, 0, 0.3), material: 'core' });
      return out;
    },
  },
  vent: {
    doc: 'n:5, len:0.012 (slot length), w:0.002 (slot width), gap:0.0015, frame:0.002, dir:"v"|"u" (slot direction), r:0 (slot end round): a framed row of slots with a dark backing under them',
    params: { n: 5, len: 0.012, w: 0.002, gap: 0.0015, frame: 0.002, dir: 'v', r: 0 },
    make(p, d, m) {
      const n = Math.max(1, Math.round(p.n)), span = n * p.w + (n - 1) * p.gap, f = p.frame;
      const slot = (k) => { const a = k * (p.w + p.gap); return p.dir === 'u' ? rect(0, a, p.len, a + p.w) : rect(a, 0, a + p.w, p.len); };
      const W = p.dir === 'u' ? p.len : span, H = p.dir === 'u' ? span : p.len;
      const holes = Array.from({ length: n }, (_, k) => rev(slot(k)).map(([u, v]) => [u + f, v + f]));
      return [
        { id: 'back', pts: rect(f * 0.5, f * 0.5, W + f * 1.5, H + f * 1.5), depth: dz(d, -0.6, 0.2), material: 'core' },
        { id: 'frame', pts: chamferRect(0, 0, W + 2 * f, H + 2 * f, f * 0.8), holes, depth: d, bevel: Math.min(f * 0.3, (d[1] - d[0]) * 0.45), material: m ?? 'mid' },
      ];
    },
  },
  grille: {
    doc: 'w:0.03, h:0.02, nx:6, ny:4, bar:0.0012, frame:0.002: a framed grid of square openings over a dark backing',
    params: { w: 0.03, h: 0.02, nx: 6, ny: 4, bar: 0.0012, frame: 0.002 },
    make(p, d, m) {
      const nx = Math.max(1, Math.round(p.nx)), ny = Math.max(1, Math.round(p.ny)), f = p.frame;
      const cw = (p.w - 2 * f - (nx - 1) * p.bar) / nx, ch = (p.h - 2 * f - (ny - 1) * p.bar) / ny;
      const holes = [];
      for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) { const u = f + i * (cw + p.bar), v = f + j * (ch + p.bar); holes.push(rev(rect(u, v, u + cw, v + ch))); }
      return [
        { id: 'back', pts: rect(f * 0.5, f * 0.5, p.w - f * 0.5, p.h - f * 0.5), depth: dz(d, -0.6, 0.2), material: 'core' },
        { id: 'grid', pts: chamferRect(0, 0, p.w, p.h, f), holes, depth: d, bevel: Math.min(p.bar * 0.3, (d[1] - d[0]) * 0.45), material: m ?? 'mid' },
      ];
    },
  },
  rail: {
    doc: 'len:0.08, h:0.004 (base), tooth:0.003 (tooth height), pitch:0.01, land:0.5 (tooth share of the pitch), chamfer:0.0008: a toothed rail profile (one path), origin at the base start',
    params: { len: 0.08, h: 0.004, tooth: 0.003, pitch: 0.01, land: 0.5, chamfer: 0.0008 },
    make(p, d, m) {
      const n = Math.max(1, Math.floor(p.len / p.pitch)), c = Math.min(p.chamfer, p.tooth * 0.45), top = p.h + p.tooth;
      const pts = [[0, 0], [p.len, 0], [p.len, p.h]];
      const t0 = (p.len - n * p.pitch) / 2;
      for (let k = n - 1; k >= 0; k--) {
        const a = t0 + k * p.pitch + p.pitch * (1 - p.land) / 2, b = a + p.pitch * p.land;
        pts.push([b, p.h], [b, top - c], [b - c, top], [a + c, top], [a, top - c], [a, p.h]);
      }
      pts.push([0, p.h]);
      return [{ id: 'rail', pts, depth: d, bevel: Math.min(c * 0.6, (d[1] - d[0]) * 0.45), material: m ?? 'core' }];
    },
  },
  ribs: {
    doc: 'n:6, len:0.02 (rib length), w:0.002, gap:0.002, dir:"v"|"u", round:0.6: a row of raised rounded ribs (grip texture, cooling fins)',
    params: { n: 6, len: 0.02, w: 0.002, gap: 0.002, dir: 'v', round: 0.6 },
    make(p, d, m) {
      return Array.from({ length: Math.max(1, Math.round(p.n)) }, (_, k) => {
        const a = k * (p.w + p.gap);
        return { id: `rib${k}`, pts: p.dir === 'u' ? chamferRect(0, a, p.len, a + p.w, p.w * 0.3) : chamferRect(a, 0, a + p.w, p.len, p.w * 0.3), depth: d, round: p.round, shade: 'smooth', material: m ?? 'rubber' };
      });
    },
  },
  knurl: {
    doc: 'w:0.03, h:0.02, cell:0.003 (diamond size), frame:0.0015: a band of diamond pyramids (a grip panel), one path with diamond holes over a dark backing',
    params: { w: 0.03, h: 0.02, cell: 0.003, frame: 0.0015 },
    make(p, d, m) {
      const f = p.frame, c = p.cell, holes = [];
      const nx = Math.max(1, Math.floor((p.w - 2 * f) / c)), ny = Math.max(1, Math.floor((p.h - 2 * f) / c));
      const ox = (p.w - nx * c) / 2, oy = (p.h - ny * c) / 2, s = c * 0.32;
      for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) { const u = ox + (i + 0.5) * c, v = oy + (j + 0.5) * c; holes.push([[u, v - s], [u - s, v], [u, v + s], [u + s, v]]); }
      return [
        { id: 'back', pts: rect(f * 0.5, f * 0.5, p.w - f * 0.5, p.h - f * 0.5), depth: dz(d, -0.6, 0.2), material: 'core' },
        { id: 'band', pts: chamferRect(0, 0, p.w, p.h, f), holes, depth: d, bevel: Math.min(c * 0.12, (d[1] - d[0]) * 0.45), material: m ?? 'rubber' },
      ];
    },
  },
  panel: {
    doc: 'w:0.04, h:0.02, c:0.003 (corner chamfer), screws:0 (screw radius: 4 corner screws), step:0 (a raised inner plate inset by step), gap:0.0006: a chamfered cover plate',
    params: { w: 0.04, h: 0.02, c: 0.003, screws: 0, step: 0, gap: 0.0006 },
    make(p, d, m) {
      const g = p.gap / 2, out = [{ id: 'plate', pts: chamferRect(g, g, p.w - g, p.h - g, p.c), depth: d, bevel: Math.min(0.0006, (d[1] - d[0]) * 0.45), material: m ?? 'shell', ...(p.step > 0 ? { steps: [{ inset: p.step, rise: (d[1] - d[0]) * 0.35 }] } : {}) }];
      if (p.screws > 0) {
        const e = p.c + p.screws * 1.6, top = [d[1], d[1] + Math.max(0.0008, p.screws * 0.35)];
        [[e, e], [p.w - e, e], [p.w - e, p.h - e], [e, p.h - e]].forEach(([u, v], k) => out.push({ id: `screw${k}`, pts: circle(p.screws, 12, [u, v]), holes: [rev(circle(p.screws * 0.4, 6, [u, v]))], depth: [top[0] - 0.0004, top[1]], bevel: p.screws * 0.15, material: 'steel', shade: 'smooth', layer: 0.5 }));
      }
      return out;
    },
  },
  hinge: {
    doc: 'len:0.03, r:0.003, knuckles:3, gap:0.0006: knuckles along u (round, smooth) with a pin',
    params: { len: 0.03, r: 0.003, knuckles: 3, gap: 0.0006 },
    make(p, d, m) {
      const n = Math.max(1, Math.round(p.knuckles)), seg = (p.len - (n - 1) * p.gap) / n, out = [];
      for (let k = 0; k < n; k++) { const a = k * (seg + p.gap); out.push({ id: `knuckle${k}`, pts: rect(a, -p.r, a + seg, p.r), revolve: true, segments: 16, depth: d, material: m ?? 'steel', shade: 'smooth' }); }
      out.push({ id: 'pin', pts: rect(-p.r * 0.3, -p.r * 0.35, p.len + p.r * 0.3, p.r * 0.35), revolve: true, segments: 12, depth: d, material: 'steel', shade: 'smooth', layer: -0.1 });
      return out;
    },
  },
  cable: {
    doc: 'to:[u,v] (end, relative to at), w:0.003, sag:0.2 (share of the length; + = down), n:16, ribs:0 (ribbed hose: rib count), end:0 (end collar length): a hose or cable from at to at+to, round and smooth',
    params: { to: [0.05, 0], w: 0.003, sag: 0.2, n: 16, ribs: 0, end: 0 },
    make(p, d, m) {
      const [eu, ev] = Array.isArray(p.to) ? p.to : [0.05, 0], L = Math.hypot(eu, ev) || 1e-6, n = Math.max(2, Math.round(p.n));
      const nu = -ev / L, nv = eu / L, s = -p.sag * L;
      const pts = Array.from({ length: n + 1 }, (_, k) => { const t = k / n, b = 4 * t * (1 - t) * s; return [eu * t + nu * b, ev * t + nv * b]; });
      const out = [{ id: 'run', pts: strokeOpen(pts, p.w), depth: d, round: 1, shade: 'smooth', material: m ?? 'rubber' }];
      for (let k = 1; k <= Math.round(p.ribs); k++) {
        const i = Math.round((k * n) / (Math.round(p.ribs) + 1)), a = pts[Math.max(0, i - 1)], b = pts[Math.min(n, i + 1)], c = pts[i];
        out.push({ id: `rib${k}`, pts: ribAt(c, a, b, p.w * 1.35, p.w * 0.5), depth: d, round: 1, shade: 'smooth', material: m ?? 'rubber', layer: 0.2 });
      }
      if (p.end > 0) for (const [k, i] of [[0, 0], [1, n]]) { const c = pts[i], a = pts[Math.max(0, i - 1)], b = pts[Math.min(n, i + 1)]; out.push({ id: `end${k}`, pts: ribAt(c, a, b, p.w * 1.5, p.end), depth: d, round: 0.8, shade: 'smooth', material: 'steel', layer: 0.3 }); }
      return out;
    },
  },
  label: {
    doc: 'w:0.03, h:0.008, text:"", text_color:"#1a1c20", c:0.0008, color:"label": a thin raised plate with crisp lettering (a decal)',
    params: { w: 0.03, h: 0.008, text: '', text_color: '#1a1c20', c: 0.0008 },
    make(p, d, m) {
      const out = [{ id: 'plate', pts: chamferRect(0, 0, p.w, p.h, p.c), depth: d, bevel: Math.min(0.0002, (d[1] - d[0]) * 0.4), material: m ?? 'label' }];
      if (p.text) out.push({ id: 'text', op: 'decal', pts: rect(p.w * 0.06, p.h * 0.15, p.w * 0.94, p.h * 0.85), text: String(p.text), text_color: p.text_color, material: m ?? 'label', host: 'plate', layer: 0.5 }); // opaque: the plate colour behind the text
      return out;
    },
  },
  readout: {
    doc: 'w:0.02, h:0.01, bezel:0.0015, text:"", screen:"emissive": a bezel frame round a recessed screen (glowing by default) with optional text',
    params: { w: 0.02, h: 0.01, bezel: 0.0015, text: '', screen: 'emissive' },
    make(p, d, m) {
      const b = p.bezel, inner = chamferRect(b, b, p.w - b, p.h - b, b * 0.5);
      const out = [
        { id: 'screen', pts: chamferRect(b * 0.5, b * 0.5, p.w - b * 0.5, p.h - b * 0.5, b * 0.5), depth: dz(d, -0.4, 0.3), material: p.screen, shade: 'flat' },
        { id: 'bezel', pts: chamferRect(0, 0, p.w, p.h, b), holes: [rev(inner)], depth: d, bevel: Math.min(b * 0.3, (d[1] - d[0]) * 0.45), material: m ?? 'core' },
      ];
      if (p.text) out.push({ id: 'text', op: 'decal', host: 'screen', pts: rect(b * 1.6, b * 1.6, p.w - b * 1.6, p.h - b * 1.6), text: String(p.text), text_color: '#0a1418', material: p.screen, layer: 0.5 });
      return out;
    },
  },
  ring: {
    doc: 'r:0.008, w:0.0018 (band), n:32, glow:true, bezel:0.001: a ring band (emissive when glow) inside a dark bezel ring',
    params: { r: 0.008, w: 0.0018, n: 32, glow: true, bezel: 0.001 },
    make(p, d, m) {
      const n = Math.max(8, Math.round(p.n)), r0 = p.r - p.w / 2, r1 = p.r + p.w / 2, b = p.bezel;
      return [
        { id: 'bezel', pts: circle(r1 + b, n), holes: [rev(circle(Math.max(1e-4, r0 - b), n))], depth: d, bevel: Math.min(b * 0.4, (d[1] - d[0]) * 0.45), material: 'core', shade: 'smooth' },
        { id: 'band', pts: circle(r1, n), holes: [rev(circle(r0, n))], depth: dz(d, 0.2, 0.85), material: m ?? (p.glow ? 'emissive' : 'accent'), shade: 'smooth', layer: 0.1 },
      ];
    },
  },
  spring: {
    doc: 'len:0.04, r:0.004 (coil radius), coils:8, wire:0.0009: a coil spring seen from the side along u (slanted round wire turns)',
    params: { len: 0.04, r: 0.004, coils: 8, wire: 0.0009 },
    make(p, d, m) {
      const n = Math.max(1, Math.round(p.coils)), pitch = p.len / n, out = [];
      for (let k = 0; k < n; k++) { const a = k * pitch; out.push({ id: `coil${k}`, pts: strokeOpen([[a, -p.r], [a + pitch * 0.5, p.r]], p.wire), depth: d, round: 1, shade: 'smooth', material: m ?? 'steel' }); }
      out.push({ id: 'end', pts: strokeOpen([[p.len, -p.r], [p.len, p.r]], p.wire), depth: d, round: 1, shade: 'smooth', material: m ?? 'steel' });
      return out;
    },
  },
  truss: {
    doc: 'w:0.06, h:0.015, bar:0.002, bays:3, x:false (X bracing instead of a zigzag): an open truss frame, one path with triangle holes',
    params: { w: 0.06, h: 0.015, bar: 0.002, bays: 3, x: false },
    make(p, d, m) {
      const n = Math.max(1, Math.round(p.bays)), b = p.bar, bw = p.w / n, tris = [];
      const v0 = b, v1 = p.h - b, vm = (v0 + v1) / 2;
      if (p.x) for (let i = 0; i < n; i++) {
        const u0 = i * bw + (i ? b / 2 : b), u1 = (i + 1) * bw - (i < n - 1 ? b / 2 : b), c = [(u0 + u1) / 2, vm];
        tris.push([[u0, v0], [u1, v0], c], [[u1, v0], [u1, v1], c], [[u1, v1], [u0, v1], c], [[u0, v1], [u0, v0], c]);
      } else {
        const B = (i) => [Math.min(p.w - b, Math.max(b, i * bw)), v0], T = (i) => [(i + 0.5) * bw, v1];
        tris.push([[b, v0], T(0), [b, v1]], [[p.w - b, v0], [p.w - b, v1], T(n - 1)]);
        for (let i = 0; i < n; i++) { tris.push([B(i), B(i + 1), T(i)]); if (i < n - 1) tris.push([T(i), B(i + 1), T(i + 1)]); }
      }
      const holes = tris.map((t) => insetTri(t, b / 2)).filter(Boolean).map((h) => (area(h) > 0 ? rev(h) : h));
      return [{ id: 'frame', pts: rect(0, 0, p.w, p.h), holes, depth: d, bevel: Math.min(b * 0.25, (d[1] - d[0]) * 0.45), material: m ?? 'mid' }];
    },
  },
};
/** A triangle shrunk by d on every side (null when it vanishes). */
function insetTri(t, d) {
  const P = area(t) < 0 ? rev(t) : t, L = [];
  for (let i = 0; i < 3; i++) {
    const a = P[i], b = P[(i + 1) % 3], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, n = [-(b[1] - a[1]) / l, (b[0] - a[0]) / l];
    L.push({ p: [a[0] + n[0] * d, a[1] + n[1] * d], t: [(b[0] - a[0]) / l, (b[1] - a[1]) / l] });
  }
  const out = [];
  for (let i = 0; i < 3; i++) {
    const A = L[(i + 2) % 3], B = L[i], den = A.t[0] * B.t[1] - A.t[1] * B.t[0];
    if (Math.abs(den) < 1e-12) return null;
    const s = ((B.p[0] - A.p[0]) * B.t[1] - (B.p[1] - A.p[1]) * B.t[0]) / den;
    out.push([A.p[0] + A.t[0] * s, A.p[1] + A.t[1] * s]);
  }
  return area(out) > area(P) * 0.02 ? out : null;
}
const area = (P) => { let s = 0; for (let i = 0; i < P.length; i++) { const a = P[i], b = P[(i + 1) % P.length]; s += a[0] * b[1] - b[0] * a[1]; } return s / 2; };
/** Stroke an open polyline into a closed outline of width w (square ends). */
function strokeOpen(P, w) {
  const L = [], Rr = [];
  for (let i = 0; i < P.length; i++) {
    const a = P[Math.max(0, i - 1)], b = P[Math.min(P.length - 1, i + 1)];
    const du = b[0] - a[0], dv = b[1] - a[1], l = Math.hypot(du, dv) || 1;
    const n = [(-dv / l) * (w / 2), (du / l) * (w / 2)];
    L.push([P[i][0] + n[0], P[i][1] + n[1]]); Rr.push([P[i][0] - n[0], P[i][1] - n[1]]);
  }
  return [...L, ...Rr.reverse()];
}
/** A short band across a polyline at c (tangent from a to b): width across w, length along l. */
function ribAt(c, a, b, w, l) {
  const tu = b[0] - a[0], tv = b[1] - a[1], tl = Math.hypot(tu, tv) || 1, t = [tu / tl, tv / tl], n = [-t[1], t[0]];
  const P = (s, q) => [c[0] + t[0] * s + n[0] * q, c[1] + t[1] * s + n[1] * q];
  return [P(-l / 2, -w / 2), P(l / 2, -w / 2), P(l / 2, w / 2), P(-l / 2, w / 2)];
}

// ---------- user stamps: "$name" substitution ----------
const EXPR = /^[0-9+\-*/(). eE]+$/;
export function subst(v, params, where) {
  if (typeof v === 'string' && v.includes('$')) {
    const s = v.replace(/\$([a-z_][a-z0-9_]*)/gi, (_, k) => {
      if (!(k in params)) throw new Error(`${where}: "$${k}" is not a param of this stamp (params: ${Object.keys(params).join(', ') || 'none'})`);
      const x = params[k];
      if (!fin(x)) return JSON.stringify(x);
      return `(${x})`;
    });
    if (/^"[^"]*"$/.test(s)) return JSON.parse(s);
    if (!EXPR.test(s)) throw new Error(`${where}: "${v}" must be a number expression of params (+ - * / and brackets)`);
    const x = Function(`"use strict";return (${s});`)();
    if (!fin(x)) throw new Error(`${where}: "${v}" is not a finite number`);
    return x;
  }
  if (Array.isArray(v)) return v.map((x, i) => subst(x, params, `${where}[${i}]`));
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, subst(x, params, `${where}.${k}`)]));
  return v;
}

// ---------- transforms ----------
/** Expand arcs to points (same rule as blueprint expandPts, kept local to avoid an import cycle). */
function pointsOf(pts) {
  const out = [];
  for (const p of pts) {
    if (Array.isArray(p)) out.push([p[0], p[1]]);
    else if (p && typeof p === 'object' && Array.isArray(p.c) && fin(p.r) && fin(p.a0) && fin(p.a1)) {
      const span = p.a1 - p.a0, n = Math.max(1, Math.min(64, Math.round(p.n ?? Math.ceil(Math.abs(span) / 15))));
      for (let k = 0; k <= n; k++) { const a = R(p.a0 + (span * k) / n); out.push([p.c[0] + p.r * Math.cos(a), p.c[1] + p.r * Math.sin(a)]); }
    } else out.push(p); // left for the path validation to name
  }
  return out;
}
function xform(T) {
  const c = Math.cos(R(T.rot)), s = Math.sin(R(T.rot));
  return ([u, v]) => { let x = u * T.su, y = v * T.sv; if (T.mirror) x = -x; return [T.at[0] + x * c - y * s, T.at[1] + x * s + y * c]; };
}
function placePath(p, T, id) {
  const f = xform(T), flip = T.mirror !== (T.su * T.sv < 0);
  const map = (pts) => { const q = pointsOf(pts).map((x) => (Array.isArray(x) && fin(x[0]) && fin(x[1]) ? f(x) : x)); return flip ? q.reverse() : q; };
  const out = { ...p, id, pts: map(p.pts ?? []) };
  if (Array.isArray(p.holes)) out.holes = p.holes.map(map);
  if (p.op === 'decal' && p.text !== undefined && T.rot) out.text_rot = (p.text_rot ?? 0) + T.rot;
  return out;
}
/** Points spaced evenly along a closed path (or an open polyline) with their tangent angle (degrees). */
function along(pts, n, closed) {
  const P = closed ? [...pts, pts[0]] : pts, L = [0];
  for (let i = 1; i < P.length; i++) L.push(L[i - 1] + Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]));
  const tot = L[L.length - 1], out = [];
  for (let k = 0; k < n; k++) {
    const s = closed ? (tot * k) / n : n === 1 ? tot / 2 : (tot * k) / (n - 1);
    let i = 1; while (i < P.length - 1 && L[i] < s) i++;
    const t = (s - L[i - 1]) / ((L[i] - L[i - 1]) || 1), a = P[i - 1], b = P[i];
    out.push({ at: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], ang: (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI });
  }
  return out;
}
/** The copies a repeat asks for: [{offset:[du,dv], rot}] (k = 0 is the original place). */
function copiesOf(rep, item, where, lookup) {
  if (rep === undefined || rep === null) return [{ at: null, offset: [0, 0], rot: 0, k: null }];
  if (!rep || typeof rep !== 'object') throw new Error(`${where}.repeat must be {n, step:[du,dv]} or {along:"<path id>"|[[u,v],..], n, orient?}`);
  const n = Math.round(rep.n ?? 0);
  if (!(n >= 1 && n <= 500)) throw new Error(`${where}.repeat.n must be 1..500 (how many copies, the original included)`);
  if (rep.along !== undefined) {
    let pts, closed;
    if (typeof rep.along === 'string') { const q = lookup(rep.along); if (!q) throw new Error(`${where}.repeat.along: no path "${rep.along}" earlier in this view (give a path id or a point list)`); pts = pointsOf(q.pts); closed = true; }
    else if (Array.isArray(rep.along) && rep.along.length >= 2) { pts = pointsOf(rep.along); closed = false; }
    else throw new Error(`${where}.repeat.along must be a path id or a point list [[u,v],..] (2 or more points)`);
    return along(pts, n, closed).map((q, k) => ({ at: q.at, rot: rep.orient ? q.ang : 0, k }));
  }
  const st = rep.step;
  if (!Array.isArray(st) || st.length !== 2 || !st.every(fin)) throw new Error(`${where}.repeat.step must be [du, dv] metres (the offset between copies)`);
  return Array.from({ length: n }, (_, k) => ({ offset: [st[0] * k, st[1] * k], rot: 0, k }));
}

const ID_RE = /^[a-z][a-z0-9_]*$/;
/**
 * Expand every stamp instance and repeat in a blueprint -> {bp (plain paths only), stats:{instances, expanded}}.
 * Ids: "<id_prefix>_<local id>" (+ "_<k>" per repeat copy). Errors name the path and the fix.
 */
export function expandStamps(bp) {
  if (!bp || typeof bp !== 'object' || !bp.views || typeof bp.views !== 'object') return { bp, stats: null };
  const user = bp.stamps ?? {};
  if (typeof user !== 'object' || Array.isArray(user)) throw new Error('blueprint stamps must be {"<name>": {paths:[..], params?:{..}}}');
  let instances = 0, repeats = 0;
  const views = {};
  for (const [v, body] of Object.entries(bp.views)) {
    const list = Array.isArray(body) ? body : body?.paths;
    if (!Array.isArray(list)) { views[v] = body; continue; }
    const out = [], byId = new Map(), counter = {};
    const lookup = (id) => byId.get(id);
    const push = (p) => { out.push(p); if (p && typeof p.id === 'string') byId.set(p.id, p); };
    list.forEach((item, i) => {
      const where = `views.${v}.paths[${i}]${item && item.id ? ` ("${item.id}")` : item && item.stamp ? ` (stamp "${item.stamp}")` : ''}`;
      if (!item || typeof item !== 'object' || (!item.stamp && item.repeat === undefined)) { push(item); return; }
      const copies = copiesOf(item.repeat, item, where, lookup);
      if (item.repeat !== undefined) repeats++;
      if (!item.stamp) { // a plain path with repeat: translated (and turned) copies
        const { repeat, ...p } = item;
        // step copies: k = 0 keeps the id; along copies: the points are local to [0,0], placed at each spot
        for (const c of copies) push(placePath(p, { at: c.at ?? c.offset, rot: c.rot, su: 1, sv: 1, mirror: false }, c.k === 0 && !c.at ? p.id : `${p.id}_${c.k}`));
        return;
      }
      const name = item.stamp;
      const lib = STAMP_LIB[name], def = user[name];
      if (!lib && !def) throw new Error(`${where}: no stamp "${name}" (built in: ${Object.keys(STAMP_LIB).join(', ')}${Object.keys(user).length ? `; blueprint stamps: ${Object.keys(user).join(', ')}` : ''})`);
      const at = item.at ?? [0, 0];
      if (!Array.isArray(at) || at.length !== 2 || !at.every(fin)) throw new Error(`${where}: at must be [u, v] metres (where the stamp's origin goes)`);
      const sc = item.scale ?? 1, su = Array.isArray(sc) ? sc[0] : sc, sv = Array.isArray(sc) ? sc[1] : sc;
      if (!fin(su) || !fin(sv) || su === 0 || sv === 0) throw new Error(`${where}: scale must be a number or [su, sv] (not 0)`);
      const rot = item.rot ?? 0;
      if (!fin(rot)) throw new Error(`${where}: rot must be degrees (counter-clockwise)`);
      let depth = item.depth;
      // X10: x:[x0,x1] | x_at + x_w (the side view's lateral span) place an instance like a path (they were ignored:
      // the stamp sat at its default depth, away from where the author put it)
      if (item.x !== undefined || item.x_at !== undefined || item.x_w !== undefined) {
        if (v !== 'side') throw new Error(`${where}: x / x_at / x_w give the lateral span in the side view; in the ${v} view use depth:[d0, d1]`);
        if (depth !== undefined) throw new Error(`${where}: give depth or x (the same lateral span), not both`);
        if (item.x !== undefined) {
          if (!Array.isArray(item.x) || item.x.length !== 2 || !item.x.every(fin) || !(item.x[1] > item.x[0])) throw new Error(`${where}: x must be [x0, x1] (metres, lateral; x0 < x1)`);
          depth = item.x.slice();
        } else {
          if (!fin(item.x_at ?? 0) || !fin(item.x_w) || !(item.x_w > 0)) throw new Error(`${where}: x_at (the lateral centre, metres) needs x_w (the lateral width, > 0)`);
          depth = [(item.x_at ?? 0) - item.x_w / 2, (item.x_at ?? 0) + item.x_w / 2];
        }
      }
      if (fin(depth)) depth = [-depth / 2, depth / 2];
      if (depth !== undefined && (!Array.isArray(depth) || depth.length !== 2 || !depth.every(fin) || depth[1] <= depth[0])) throw new Error(`${where}: depth must be [d0, d1] (d1 > d0) or one width`);
      // W3d: on:"<host id>" = the stamp is built from depth 0 up (its own thickness, or proud) and moved onto the host's face at its anchor
      const onHost = item.on !== undefined ? { on: item.on, side: item.side, sunk: item.sunk ?? 0 } : null;
      if (onHost) depth = [0, depth ? depth[1] - depth[0] : item.proud ?? 0.003];
      const prefix = item.id_prefix ?? item.id ?? `${name}${(counter[name] = (counter[name] ?? 0) + 1)}`;
      if (typeof prefix !== 'string' || !ID_RE.test(prefix)) throw new Error(`${where}: id_prefix must be snake_case (got ${JSON.stringify(prefix)})`);
      let local;
      if (def) {
        if (!def || !Array.isArray(def.paths)) throw new Error(`blueprint stamps.${name} must be {paths:[..], params?:{..}}`);
        const d = depth ?? [-0.002, 0.002];
        const params = { ...(def.params ?? {}), ...(item.params ?? {}), d0: d[0], d1: d[1] };
        local = def.paths.map((p, k) => { const q = subst(p, params, `stamps.${name}.paths[${k}]`); return depth && q.depth === undefined ? { ...q, depth } : q; });
      } else {
        const params = { ...lib.params, ...(item.params ?? {}) };
        for (const k of Object.keys(item.params ?? {})) if (!(k in lib.params) && k !== 'text') throw new Error(`${where}: stamp "${name}" has no param "${k}" (params: ${Object.keys(lib.params).join(', ')})`);
        local = lib.make(params, depth ?? [0.0215, 0.0245], item.material);
      }
      instances += copies.length;
      for (const c of copies) {
        const base = c.k === null ? prefix : `${prefix}_${c.k}`;
        const pos = c.at ?? [at[0] + c.offset[0], at[1] + c.offset[1]];
        const T = { at: pos, rot: rot + c.rot, su, sv, mirror: !!item.mirror };
        for (const p of local) {
          if (!p || typeof p.id !== 'string') throw new Error(`stamp "${name}": every path needs an id`);
          const q = placePath(p, T, `${base}_${p.id}`);
          if (item.material !== undefined && def && (p.material === undefined)) q.material = item.material;
          if (item.layer !== undefined) q.layer = item.layer + (p.layer ?? 0);
          if (item.both) q.mirror = true;
          if (item.group !== undefined && q.group === undefined) q.group = item.group;
          if (item.shade !== undefined && p.shade === undefined) q.shade = item.shade;
          if (q.host !== undefined) q.host = `${base}_${q.host}`;
          if (onHost) q._on = { ...onHost, at: pos };
          delete q.repeat;
          push(q);
        }
      }
    });
    views[v] = Array.isArray(body) ? out : { ...body, paths: out };
  }
  const expanded = Object.values(views).reduce((s, b) => s + ((Array.isArray(b) ? b : b?.paths) ?? []).length, 0);
  const { stamps, ...rest } = bp;
  return { bp: { ...rest, views }, stats: instances || repeats ? { instances, repeats, expanded } : null };
}
