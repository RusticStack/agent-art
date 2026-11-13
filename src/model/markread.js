// X10 item 4: text marks read the right way from where the reader is. Default: from the sheet's outward side (a floor
// from above with the letters' tops toward -z, a wall from its front). read_from names the reader's side: "+z", "-x",
// "front", "back" or a world direction [x, y, z] from the text toward the reader; the text turns so it reads upright for
// that reader, and mirrors when the reader is behind the sheet. angle (degrees) turns any mark about its own centre.

const fin = Number.isFinite;
const AX = { '+x': [1, 0, 0], '-x': [-1, 0, 0], '+y': [0, 1, 0], '-y': [0, -1, 0], '+z': [0, 0, 1], '-z': [0, 0, -1] };
export const READ_HELP = 'read_from:"+x"|"-x"|"+z"|"-z"|"+y"|"-y"|"front"|"back"|[x,y,z] (where the reader is, seen from the text)';

/** read_from -> a world direction (unit) or throws. front / back = the sheet's outward normal or its opposite. */
function dirOf(r, n0, where) {
  if (r === 'front' || r === 'top' || r === 'up') return n0;
  if (r === 'back' || r === 'under') return n0.map((x) => -x);
  if (typeof r === 'string' && AX[r]) return AX[r];
  if (Array.isArray(r) && r.length === 3 && r.every((x) => fin(Number(x)))) { const l = Math.hypot(...r); if (l > 1e-9) return r.map((x) => x / l); }
  throw new Error(`${where}: ${READ_HELP}; got ${JSON.stringify(r)}`);
}
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/**
 * A text mark with read_from resolved for a sheet whose 2D frame maps u -> uw, v -> vw (world unit vectors) with outward
 * normal n0, and whose default glyph flip is flip0 ('u' | 'v' | false). -> the mark with rot and _flip set (read_from
 * removed). Marks without text or read_from come back as they are (angle is folded into rot for text).
 */
export function resolveRead(m, frame, readDefault, where) {
  if (!m || typeof m !== 'object' || m.text === undefined) return m;
  const angle = fin(m.angle) ? m.angle : 0;
  const r = m.read_from ?? readDefault;
  if (r === undefined || r === null) return angle ? { ...m, rot: (fin(m.rot) ? m.rot : 0) + angle } : m;
  const { uw, vw, n0, flip0 } = frame, d = dirOf(r, n0, `${where}.read_from`);
  const behind = dot(d, n0) < -1e-6;
  // reading from behind mirrors the glyphs across their vertical axis (the default flip, else u)
  const flip = behind ? (flip0 === 'v' ? 'uv' : flip0 === 'u' ? false : 'u') : flip0;
  // in the plane: the letters' tops point away from the reader (a reader straight above / in front keeps the default)
  const inPlane = d.map((x, i) => x - dot(d, n0) * n0[i]), L = Math.hypot(...inPlane);
  let rot = fin(m.rot) ? m.rot : 0;
  if (L > 0.2) {
    const up = inPlane.map((x) => -x / L), tu = dot(up, uw), tv = dot(up, vw);
    // the glyph's up after the flip (before rot): +v, or -v when flipped across the baseline
    const gv = flip === 'v' || flip === 'uv' ? -1 : 1;
    rot = (Math.atan2(tv, tu) * 180) / Math.PI - (gv > 0 ? 90 : -90);
  }
  const { read_from: _r, ...rest } = m;
  return { ...rest, rot: +(rot + angle).toFixed(4), _flip: flip };
}

/** Turn loops (metres) by angle degrees about their joint bounding-box centre. */
export function turnLoops(loops, angle, centre = null) {
  if (!fin(angle) || !angle || !loops.length) return loops;
  let c = centre;
  if (!c) { let u0 = Infinity, v0 = Infinity, u1 = -Infinity, v1 = -Infinity; for (const P of loops) for (const [u, v] of P) { u0 = Math.min(u0, u); v0 = Math.min(v0, v); u1 = Math.max(u1, u); v1 = Math.max(v1, v); } c = [(u0 + u1) / 2, (v0 + v1) / 2]; }
  const a = (angle * Math.PI) / 180, ca = Math.cos(a), sa = Math.sin(a);
  return loops.map((P) => P.map(([u, v]) => { const x = u - c[0], y = v - c[1]; return [c[0] + x * ca - y * sa, c[1] + x * sa + y * ca]; }));
}
