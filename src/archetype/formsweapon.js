// The form kit's weapon tier (A2): forms a hand-held machine needs that the A1 kit left open. Mixed into
// Forms (forms.js imports this file and copies WEAPON_FORMS onto Forms.prototype), so an archetype calls
// them on its kit F like any other form: F.cut(...), F.rail(...), F.barrel(...).
//
// Frame and units as the rest of the kit: metres, y up, +z = the muzzle / working end, x right.
//
//   cut(target, {at, dir, up, size:[a,b], depth, shape?, through?, name?, kind?, array?, claim?})
//        a real recess (or a through opening) in an existing part: a cutter lofted along dir (the way INTO
//        the part) that the build subtracts (art_model boolean, robust). Its walls flare at 45 degrees over
//        the last ~1 mm (a narrow chamfer strip the critique reads as a bevel) and its floor edge is
//        chamfered too, so the opening reads machined. The inner faces take the cutter's role: kind
//        "recess" = the language's dark role (ports, vents, wells, lightening cuts). shape: rect | slot |
//        round | hex | tri | chevron (a manufacturer line's signature cut). a lies along the section's x
//        (the side of dir x up), b along up. array {count, step:[x,y,z]} makes a row from ONE cutter part.
//        claim: the opening's footprint on a named face so later details keep off it.
//   cutFace(target, {face, c, size, depth, ...}): cut() on an axis face (left | right | top | bottom |
//        front | back) with the plate() convention for size (a along z on the sides, x on top / front).
//   rail(name, {face, at, len, w, h, pitch?, style?, kind?}): an accessory rail as ONE part: a profile with
//        cross slots (style "full": slots the whole length; "segment": slots in two groups; "flush": a low
//        bar with shallow grooves) lying on a face (top | bottom | left | right), at = the centre of its
//        base at the rear end. Returns {name, top (the y or x of its crest), slots}.
//   barrel(name, {from, len, r, kind?}): a turned barrel along +z (plain | stepped | heavy) with a chamber
//        collar at the rear; heavy and stepped add a step a muzzle device seats on.
//   collar(name, {at, r, len, r_in?, kind?, array?}): a turned ring along +z (coils, collars, scope rings).
//   bar(name, {at, w, h, d, kind, ...}): block() with the weapon tier's bevel (a block that stays one part).
//   lever(name, {at, len, w, t, angle, face, pivot, kind}): a small flat lever lying on a side face (fire
//        selector, mag release, bolt catch): ONE part, pivot recorded (it moves).
//   strip(name, {target, face, from, to, w, depth}): a glowing status strip: a channel cut into target and
//        an emissive bar on its floor (two forms, the channel is not a part).
//
// Every form follows the language: corners and bevels from the kit, cut corners from the line signature
// (this.sig, set by the archetype), facets from the language.
const R5 = (v) => Math.round(v * 1e5) / 1e5;
const R7 = (v) => Math.round(v * 1e7) / 1e7; // (cut outlines: fine enough that a small corner never merges two points)
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const norm = (v) => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
const FACE_N = { top: [0, 1, 0], bottom: [0, -1, 0], front: [0, 0, 1], back: [0, 0, -1], right: [1, 0, 0], left: [-1, 0, 0] };
/** Section y axis of a cut on an axis face (the plate() convention: b along y on the sides and the ends, along z on top / bottom). */
const FACE_UP = { top: [0, 0, 1], bottom: [0, 0, 1], front: [0, 1, 0], back: [0, 1, 0], right: [0, 1, 0], left: [0, 1, 0] };

/**
 * A closed outline of a cut shape, a (x) by b (y), with a FIXED point count (sections of one cutter line up
 * point for point), counter-clockwise. k = corner softening share of the short side.
 */
export function cutOutline(shape, a, b, k = 0.18) {
  const out = [];
  const P = (x, y) => out.push([R7(x), R7(y)]);
  const arc = (cx, cy, r, a0, a1, n) => { for (let i = 0; i < n; i++) { const t = a0 + (a1 - a0) * (i / (n - 1)); P(cx + r * Math.cos(t), cy + r * Math.sin(t)); } };
  const m = Math.min(a, b);
  switch (shape) {
    case 'round': for (let i = 0; i < 24; i++) { const t = (i / 24) * 2 * Math.PI; P((a / 2) * Math.cos(t), (b / 2) * Math.sin(t)); } return out;
    case 'slot': { // a stadium: the round ends on the long axis
      const r = m / 2;
      if (a >= b) { arc(a / 2 - r, 0, r, -Math.PI / 2, Math.PI / 2, 12); arc(-a / 2 + r, 0, r, Math.PI / 2, 1.5 * Math.PI, 12); }
      else { arc(0, b / 2 - r, r, 0, Math.PI, 12); arc(0, -b / 2 + r, r, Math.PI, 2 * Math.PI, 12); }
      return out;
    }
    case 'hex': { // a long hexagon: pointed ends on the long axis
      const c = Math.min(0.5 * m, 0.45 * Math.max(a, b)) * 0.9, s = Math.min(0.12 * m, 0.002);
      const pts = a >= b ? [[a / 2, 0], [a / 2 - c, b / 2], [-a / 2 + c, b / 2], [-a / 2, 0], [-a / 2 + c, -b / 2], [a / 2 - c, -b / 2]] : [[0, -b / 2], [a / 2, -b / 2 + c], [a / 2, b / 2 - c], [0, b / 2], [-a / 2, b / 2 - c], [-a / 2, -b / 2 + c]];
      return soften(a >= b ? pts.slice(5).concat(pts.slice(0, 5)) : pts, s, 4);
    }
    case 'tri': { // a trapezoid narrowing toward +x (a raked cut), its corners softened
      const s = Math.min(0.15 * m, 0.0025);
      return soften([[-a / 2, -b / 2], [a / 2, -b / 2], [a / 2 - 0.45 * Math.min(a, 2 * b), b / 2], [-a / 2, b / 2]], s, 6);
    }
    case 'chevron': { // a parallelogram leaning forward
      const s = Math.min(0.15 * m, 0.0025), lean = 0.35 * Math.min(a, b);
      return soften([[-a / 2, -b / 2], [a / 2 - lean, -b / 2], [a / 2, b / 2], [-a / 2 + lean, b / 2]], s, 6);
    }
    default: { // rect with softened corners
      const s = clamp(k * m, 0.0004, 0.004);
      return soften([[-a / 2, -b / 2], [a / 2, -b / 2], [a / 2, b / 2], [-a / 2, b / 2]], s, 6);
    }
  }
}
/** Round every corner of a convex polygon by s with n points each (fixed count: n per corner). */
function soften(pts, s, n) {
  const out = [], N = pts.length;
  for (let i = 0; i < N; i++) {
    const A = pts[(i + N - 1) % N], B = pts[i], C = pts[(i + 1) % N];
    const la = Math.hypot(A[0] - B[0], A[1] - B[1]), lc = Math.hypot(C[0] - B[0], C[1] - B[1]);
    const t = Math.min(s, 0.45 * la, 0.45 * lc);
    const p0 = [B[0] + (A[0] - B[0]) / la * t, B[1] + (A[1] - B[1]) / la * t], p2 = [B[0] + (C[0] - B[0]) / lc * t, B[1] + (C[1] - B[1]) / lc * t];
    for (let k = 0; k < n; k++) { const u = k / (n - 1), w0 = (1 - u) * (1 - u), w1 = 2 * u * (1 - u), w2 = u * u; out.push([R7(w0 * p0[0] + w1 * B[0] + w2 * p2[0]), R7(w0 * p0[1] + w1 * B[1] + w2 * p2[1])]); }
  }
  return out;
}
/** An outline grown by d on each side (a flare): every point pushed out from the centre, x and y scaled apart. */
const grow = (pts, a, b, d) => pts.map(([x, y]) => [R7(x * (a + 2 * d) / a), R7(y * (b + 2 * d) / b)]);

export const WEAPON_FORMS = {
  /** Bevel segments for the kit's small fixed-width bevels: 1, or the project's bevel character in a styled project. */
  bevelSegs() { return this.style?.bevel ? this.bevel(0.004, 'small').segments : 1; },

  /** The cut shape a line's signature asks for (the archetype sets this.sig.cut), else the default. */
  cutShape(fallback = 'rect') { return this.sig?.cut ?? fallback; },

  cut(target, { at, dir, up, size, depth, shape = 'rect', through = false, name = null, kind = 'recess', array = null, out = 0.0015, rim = null, claim = null, sag = 0 }) {
    const [a, b] = size;
    if (!(a > 0.0015 && b > 0.0015 && depth > 0.0004)) { this.stats.skipped++; return null; }
    const d = norm(dir), u = norm(up);
    // the rim flare: a 45 degree chamfer over c; the floor: a chamfer of f (both narrow strips)
    // (no section lies ON the surface: the flare is one straight 45 degree run from outside to c inside, so the
    // surface crosses it mid-span and the boolean never meets a coplanar ring; the floor chamfer and the rim
    // keep apart along the depth)
    // (sag: how far a curved surface falls away below the face plane at the opening's edge; the flare reaches that far
    // down, so the rim is a chamfer strip all round instead of a wall meeting the surface)
    let c = (rim ?? clamp(0.12 * Math.min(a, b), 0.0005, 0.0012)) + sag, f = through ? 0 : clamp(0.25 * depth, 0.0003, 0.0009);
    if (!through && c + f > 0.8 * (depth + sag)) { const k = (0.8 * (depth + sag)) / (c + f); c *= k; f *= k; }
    if (through && 2 * c > 0.6 * depth) c = 0.3 * depth;
    const L = out + depth + (through ? out : 0) + 0 * sag;
    const base = cutOutline(shape, a, b);
    const S = (t, g) => ({ at: R5(clamp(t / L, 0, 1)), points: grow(base, a, b, g) });
    const sections = through
      ? [S(0, c + out), S(out + c, 0), S(L - out - c, 0), S(L, c + out)]
      : [S(0, c + out), S(out + c, 0), S(L - f, 0), S(L, -f)];
    const p0 = at.map((v, k) => R5(v - d[k] * out)), p1 = at.map((v, k) => R5(v + d[k] * (L - out)));
    const nm = this.name(name ?? `cut_${target}`);
    const part = { type: 'loft', name: nm, spine: [p0, p1], up: u, sections, resample: false, rings: 1, caps: 'flat', ...this.paint(kind), boolean: 'subtract', target, boolean_method: 'robust' };
    if (array && array.count > 1) part.array = { count: array.count, step: array.step.map(R5) };
    this.parts.push(part);
    this.stats.cuts = (this.stats.cuts || 0) + (array?.count > 1 ? array.count : 1);
    if (claim) this.claim(claim.face, claim.coord, claim.rect, claim.coord);
    return nm;
  },
  cutFace(target, { face, c, size, depth, shape, through = false, name = null, kind = 'recess', array = null, claim = true, sag = 0 }) {
    const n = FACE_N[face];
    if (!n) throw new Error(`cutFace: face must be top|bottom|front|back|left|right (got ${face})`);
    const [a, b] = size;
    const ax = n[0] ? 0 : n[1] ? 1 : 2;
    const u = face === 'left' || face === 'right' ? c[2] : c[0], v = face === 'top' || face === 'bottom' ? c[2] : c[1];
    // (the section x of a loft on spine d with up u is up x d: on the right face that is -z, so the outline
    // is mirrored there; every shape but tri / chevron is symmetric, and those lean the line's way on both sides)
    const sh = shape ?? this.cutShape();
    const flip = face === 'right' || face === 'bottom' || face === 'back';
    const rect = [u - a / 2, v - b / 2, u + a / 2, v + b / 2];
    let fp = rect;
    if (array && array.count > 1) { const st = array.step, du = face === 'left' || face === 'right' ? st[2] : st[0], dv = face === 'top' || face === 'bottom' ? st[2] : st[1]; fp = [Math.min(rect[0], rect[0] + du * (array.count - 1)), Math.min(rect[1], rect[1] + dv * (array.count - 1)), Math.max(rect[2], rect[2] + du * (array.count - 1)), Math.max(rect[3], rect[3] + dv * (array.count - 1))]; }
    return this.cut(target, { at: c, dir: n.map((x) => -x), up: FACE_UP[face], size: flip && (sh === 'tri' || sh === 'chevron') ? [a, b] : [a, b], depth, shape: sh, through, name, kind, array, sag, claim: claim ? { face, coord: c[ax], rect: fp } : null });
  },

  rail(name, { face = 'top', at, len, w, h, pitch = null, style = null, kind = 'rail' }) {
    const st = style ?? this.sig?.rail ?? 'full';
    const p = pitch ?? clamp(0.32 * len / Math.max(1, Math.round(len / 0.01)), 0.008, 0.011);
    const base = st === 'flush' ? 0.6 * h : 0.45 * h, tooth = h - base;
    const n = Math.max(1, Math.floor((len - 0.4 * p) / p));
    const m0 = (len - n * p) / 2;
    // the profile along the rail (u along z from 0, v up from 0): a base bar with teeth, every corner kept
    // soft by the kit's corner softening (shape points with r)
    const slots = [];
    const teethAt = (i) => st === 'full' || st === 'flush' || (st === 'segment' && (i < Math.ceil(n * 0.4) || i >= n - Math.ceil(n * 0.4)));
    const groove = st === 'flush' ? 0.35 : 0.42; // share of the pitch that is slot
    // (a segment rail's plain stretch steps down at least 1.6 mm: its two corners keep a radius a bevel can follow)
    const gy = base, low = st === 'segment' ? Math.max(gy + 0.0005, Math.min(base + 0.5 * tooth, h - 0.0016)) : h;
    // the top edge from the front end back (the outline runs counter-clockwise): corner points only where
    // the height changes (a slot's walls, a step between a toothed and a plain stretch)
    const top = [[len, low]];
    const put = (z, y) => { const q = top[top.length - 1]; if (Math.abs(q[0] - z) < 1e-6 && Math.abs(q[1] - y) < 1e-6) return; top.push([z, y]); };
    for (let i = n - 1; i >= 0; i--) {
      const z0 = m0 + i * p, z1 = z0 + p, g0 = z0 + (1 - groove) * p / 2, g1 = z1 - (1 - groove) * p / 2;
      if (teethAt(i)) { put(z1, low); put(z1, h); put(g1, h); put(g1, gy); put(g0, gy); put(g0, h); put(z0, h); put(z0, low); slots.push((g0 + g1) / 2); }
    }
    put(0, low);
    // drop points on a straight line between their neighbours, and back-to-back steps (a down step then an up step at the same z)
    let T = top;
    for (let pass = 0; pass < 3; pass++) T = T.filter((q, i, A) => { if (i === 0 || i === A.length - 1) return true; const a0 = A[i - 1], c0 = A[i + 1]; return Math.abs((q[0] - a0[0]) * (c0[1] - a0[1]) - (q[1] - a0[1]) * (c0[0] - a0[0])) > 1e-10; });
    const rr = R5(Math.min(0.0008, 0.45 * Math.min(h - gy, groove * p), st === 'segment' ? 0.48 * (h - low) : Infinity));
    const pts = [[0, 0, { r: rr, n: 3 }], [len, 0, { r: rr, n: 3 }], ...T.map(([z, y]) => [R5(z), R5(y), { r: rr, n: 3 }])];
    const bevel = { width: R5(Math.max(0.0003, Math.min(0.0004, 0.43 * rr))), segments: this.bevelSegs() }; // (a shape bevel stays under 0.45 x its smallest corner radius)
    const paint = this.paint(kind);
    let part;
    if (face === 'top') part = { type: 'shape', plane: 'zy', points: pts.map((q) => [R5(q[0] + at[2]), R5(q[1] + at[1]), ...(q[2] ? [q[2]] : [])]), d: w, at: [at[0], 0, 0] };
    else if (face === 'bottom') part = { type: 'shape', plane: 'zy', points: pts.map((q) => [R5(q[0] + at[2]), R5(at[1] - q[1]), ...(q[2] ? [q[2]] : [])]), d: w, at: [at[0], 0, 0] };
    else { const s = face === 'right' ? 1 : -1; part = { type: 'shape', plane: 'xz', points: pts.map((q) => [R5(at[0] + s * q[1]), R5(q[0] + at[2]), ...(q[2] ? [q[2]] : [])]), d: w, at: [0, R5(at[1] - w / 2), 0] }; }
    const nm = this.push({ name, ...part, bevel, ...paint }, 'medium');
    const crest = face === 'top' ? at[1] + h : face === 'bottom' ? at[1] - h : at[0] + (face === 'right' ? h : -h);
    // the rail's footprint is claimed on the face it stands on
    if (face === 'top' || face === 'bottom') this.claim(face, at[1], [at[0] - w / 2, at[2], at[0] + w / 2, at[2] + len], crest);
    else this.claim(face, at[0], [at[2], at[1] - w / 2, at[2] + len, at[1] + w / 2], crest);
    return { name: nm, top: crest, slots: slots.map((z) => R5(z + at[2])) };
  },

  barrel(name, { from, len, r, kind = 'barrel', style = 'plain', collar = 0.12 }) {
    const f = Math.max(0.0006, 0.12 * r);
    const cl = Math.min(0.05, collar * len), rc = 1.28 * r;
    let prof;
    if (style === 'heavy') prof = [[0, 0], [rc, 0], [rc, cl], [1.12 * r, cl + 0.15 * len], [1.12 * r, 0.82 * len], [r, 0.82 * len + 0.004], [r, len], [0.55 * r, len], [0.55 * r, len - 0.003], [0, len - 0.003]];
    else if (style === 'stepped') prof = [[0, 0], [rc, 0], [rc, cl], [1.1 * r, cl + 0.006], [1.1 * r, 0.6 * len], [0.88 * r, 0.6 * len + 0.004], [0.88 * r, len], [0.5 * r, len], [0.5 * r, len - 0.003], [0, len - 0.003]];
    else prof = [[0, 0], [rc, 0], [rc, cl], [r, cl + 0.006], [r, len], [0.55 * r, len], [0.55 * r, len - 0.003], [0, len - 0.003]];
    const n = this.head(name, { from, profile: prof, kind, tier: 'large', fillet: f, sides: Math.max(16, this.L.sides) });
    this.anchor(`${n}.muzzle`, [from[0], from[1], from[2] + len]);
    // rAt(z): the outer radius at world z (the largest over the outline's spans touching z), for rings put round it
    const outer = prof.slice(1).filter(([pr, pz]) => pr >= 0.85 * r || pz < len - 0.004);
    const rAt = (z) => { const t = z - from[2]; let m = 0; for (let i = 0; i + 1 < outer.length; i++) { const [r0, z0] = outer[i], [r1, z1] = outer[i + 1]; if (t >= Math.min(z0, z1) - 1e-9 && t <= Math.max(z0, z1) + 1e-9) m = Math.max(m, z1 === z0 ? Math.max(r0, r1) : r0 + (r1 - r0) * (t - z0) / (z1 - z0)); } return m || r; };
    return { name: n, tip: R5(from[2] + len), r_tip: style === 'stepped' ? 0.88 * r : r, collar_end: R5(from[2] + cl + 0.006), rAt };
  },

  collar(name, { at, r, len, r_in = null, kind = 'trim', tier = 'medium', array = null, sides = null }) {
    const ri = r_in ?? 0, f = Math.max(0.0003, Math.min(0.15 * len, 0.12 * (r - ri), 0.0012));
    // (a ring's profile starts and ends mid-edge: every one of its four corners is filleted)
    const prof = ri > 0 ? [[(ri + r) / 2, 0], [r, 0], [r, len], [ri, len], [ri, 0], [(ri + r) / 2, 0]] : [[0, 0], [r, 0], [r, len], [0, len]];
    const n = this.head(name, { from: at, profile: prof, kind, tier, fillet: f, sides: sides ?? Math.max(16, this.L.sides) });
    if (array && array.count > 1) { const P = this.parts[this.parts.length - 1]; P.array = { count: array.count, step: array.step.map(R5) }; }
    return n;
  },

  lever(name, { at, len, w, t, angle = 0, face = 'left', pivot = true, kind = 'control' }) {
    // a flat tab lying on a side face: a rounded outline in the zy plane, t thick, standing out of the face
    const s = face === 'right' ? 1 : -1, r = Math.min(w / 2, 0.003);
    const ca = Math.cos(angle * Math.PI / 180), sa = Math.sin(angle * Math.PI / 180);
    // hub round at at (z, y), the tab reaching len along angle (0 = toward -z, the rear)
    const pts = [[-w / 2, -w / 2], [len, -w * 0.32], [len, w * 0.32], [-w / 2, w / 2]].map(([u, v]) => [R5(at[2] - u * ca - v * sa), R5(at[1] - u * sa + v * ca), { r: R5(r * 0.9) }]);
    const part = { type: 'shape', name, plane: 'zy', points: pts, d: t, at: [R5(at[0] + s * t / 2), 0, 0], bevel: { width: R5(Math.min(0.0005, 0.25 * t)), segments: this.bevelSegs() }, ...this.paint(kind) };
    if (pivot) part.pivot = [R5(at[0] + s * t / 2), R5(at[1]), R5(at[2])];
    return this.push(part, 'small');
  },

  strip(name, { target, face, c, len, w, depth = 0.0022, axis = 'z' }) {
    // the channel (a cut) and a glowing bar lying on its floor, a gap off the walls
    const n = FACE_N[face];
    const size = axis === 'z' ? (face === 'top' || face === 'bottom' ? [w, len] : [len, w]) : (face === 'top' || face === 'bottom' ? [len, w] : [w, len]);
    if (!this.cutFace(target, { face, c, size, depth, shape: 'slot', name: `cut_${name}` })) return null;
    const g = Math.max(0.0006, 0.18 * w), lift = depth - Math.max(0.0005, 0.3 * depth); // the bar stays under the surface: it glows from inside the channel
    const bw = w - 2 * g, bl = len - 2 * g - w * 0.6;
    if (!(bw > 0.0008 && bl > 0.002)) return null;
    // (the bar's back sinks 0.3 mm into the channel floor: fused into its host it is one connected form)
    const sk = 0.0003, floor = c.map((v, k) => v - n[k] * (depth + sk)), lf = lift + sk;
    let part;
    if (face === 'left' || face === 'right') part = { type: 'box', w: lf, h: axis === 'z' ? bw : bl, d: axis === 'z' ? bl : bw, at: [R5(floor[0] + n[0] * lf / 2), R5(floor[1] - (axis === 'z' ? bw : bl) / 2), R5(floor[2])] };
    else part = { type: 'box', w: axis === 'z' ? bw : bl, h: lf, d: axis === 'z' ? bl : bw, at: [R5(floor[0]), R5(face === 'top' ? floor[1] : floor[1] - lf), R5(floor[2])] };
    return this.push({ name, ...part, bevel: { width: R5(Math.max(0.0003, Math.min(0.0004, 0.3 * Math.min(bw, lift)))), segments: this.bevelSegs() }, ...this.paint('light') }, 'small');
  },
};

/**
 * Ease the inner corners of a side profile ([{p:[z, y], k, size}], the housing() input) for a lofted shell:
 * every vertex that is not at the profile's first or last z and turns more than maxTurn degrees becomes an
 * arc of radius r (shrunk to 40 % of its edges) in steps of at most maxTurn, so the loft never creases more
 * than the crease angle across a station (a crease there is a hard edge with no bevel strip). The end
 * vertices keep their kinds (the housing gives them the language's end corners).
 */
export function easeProfile(poly, r = 0.008, maxTurn = 22) {
  const P = poly.map((q) => (Array.isArray(q) ? { p: [q[0], q[1]], k: 'lang' } : { k: 'lang', ...q }));
  const zs = P.map((q) => q.p[0]), z0 = Math.min(...zs), z1 = Math.max(...zs);
  const out = [];
  const n = P.length;
  for (let i = 0; i < n; i++) {
    const q = P[i], B = q.p;
    if (Math.abs(B[0] - z0) < 1e-9 || Math.abs(B[0] - z1) < 1e-9) { out.push(q); continue; }
    const A = P[(i + n - 1) % n].p, C = P[(i + 1) % n].p;
    const la = Math.hypot(A[0] - B[0], A[1] - B[1]), lc = Math.hypot(C[0] - B[0], C[1] - B[1]);
    if (la < 1e-9 || lc < 1e-9) { out.push(q); continue; }
    const u = [(A[0] - B[0]) / la, (A[1] - B[1]) / la], v = [(C[0] - B[0]) / lc, (C[1] - B[1]) / lc];
    const turn = Math.PI - Math.acos(clamp(u[0] * v[0] + u[1] * v[1], -1, 1));
    if (turn * 180 / Math.PI <= maxTurn) { out.push({ ...q, k: 'soft' }); continue; }
    const half = (Math.PI - turn) / 2, tl = Math.min(r / Math.tan(half), 0.4 * la, 0.4 * lc);
    const p0 = [B[0] + u[0] * tl, B[1] + u[1] * tl], p2 = [B[0] + v[0] * tl, B[1] + v[1] * tl];
    const steps = Math.ceil((turn * 180 / Math.PI) / maxTurn);
    // a quadratic Bezier through the corner (control point B): its tangent turns smoothly from u to v
    for (let k = 0; k <= steps; k++) {
      const t = k / steps, a = (1 - t) * (1 - t), b = 2 * t * (1 - t), c = t * t;
      out.push({ p: [R5(a * p0[0] + b * B[0] + c * p2[0]), R5(a * p0[1] + b * B[1] + c * p2[1])], k: 'soft' });
    }
  }
  return out.filter((q, i, A) => i === 0 || Math.hypot(q.p[0] - A[i - 1].p[0], q.p[1] - A[i - 1].p[1]) > 2e-4);
}
