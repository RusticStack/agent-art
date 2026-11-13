// Y5 seat and web (the bridge between two bodies; the part type is "web": "bridge" is a ship-kit part).
//
// seat:{into, depth?, gap?, lip?, dir?} on any closed part: the part sits in a pocket cut into another part or body
// (a butt pad in its mount, a tube in a collar, a magazine in its well).
//   into   the id / name of the host part, or of a body (then every member the pocket reaches is cut)
//   depth  how deep the part sits below the host's face: the part is moved along `dir` until it does (left out = the
//          part stays where it is placed, which must already reach into the host)
//   gap    the clearance round the part: a visible line between part and pocket (0 = a tight fit, no line)
//   lip    a raised rim round the pocket, lip wide and lip high
//   dir    "+x" | "-x" | "+y" | "-y" | "+z" | "-z": the way the part goes IN (default: toward the host's centre along
//          the axis on which the part lies most outside the host)
// The pocket is the part's own shape (grown by gap), so nothing overlaps and nothing z-fights. Host and part stay two
// closed solids (a cleanly seated pair); list both in a body to get one closed solid with the gap line as a groove.
//
// web {type:"web", from, to, w, h, chamfer?, shape?, from_at?, to_at?}: a web between two parts, built as a limb in space from
// the middle of one to the middle of the other (or from_at / to_at, model coordinates); list it in a body with both.
import { matMul, mT, mS } from './math.js';
import { manifoldReport } from '../meshkit.js';
import { subtractAll, unionAll, robustBoolean } from '../meshbool.js';
import { ringSolid } from './limb.js';

export const SEAT_HELP = 'seat:{into:"<part or body id>", depth?, gap?, lip?, dir?:"+x"|"-x"|"+y"|"-y"|"+z"|"-z"}';
const DIRS = { '+x': [0, 1], '-x': [0, -1], '+y': [1, 1], '-y': [1, -1], '+z': [2, 1], '-z': [2, -1] };
const bad = (m) => { const r = manifoldReport(m); return r.open + r.nonManifold + r.nonManifoldVertices + r.flipped; };
const unionB = (A, B) => ({ min: A.min.map((v, k) => Math.min(v, B.min[k])), max: A.max.map((v, k) => Math.max(v, B.max[k])) });
/** m scaled by s (per axis) about the point c. */
const scaleAbout = (m, s, c) => m.clone().transform(matMul(mT(...c), matMul(mS(...s), mT(...c.map((v) => -v)))));

/**
 * Seat `part` into `hosts` (closed meshes, model space, internal units). o: {depth?, gap?, lip?, dir?, lipTex}.
 * -> {part (moved clone), hosts (same order; cut where the pocket reaches), report}
 */
export function seatInto(part0, hosts0, o = {}) {
  for (const k of ['depth', 'gap', 'lip']) if (o[k] !== undefined && !(Number(o[k]) >= 0)) throw new Error(`seat.${k} must be a length >= 0 (got ${JSON.stringify(o[k])})`);
  if (o.dir !== undefined && !DIRS[o.dir]) throw new Error(`seat.dir must be one of ${Object.keys(DIRS).join(', ')} (the way the part goes in)`);
  const gap = Number(o.gap ?? 0), lip = Number(o.lip ?? 0);
  const pb = part0.bounds(), hb = hosts0.map((h) => h.bounds()).reduce(unionB);
  const pc = pb.min.map((v, k) => (v + pb.max[k]) / 2), hc = hb.min.map((v, k) => (v + hb.max[k]) / 2);
  let ax, sg;
  if (o.dir) [ax, sg] = DIRS[o.dir];
  else {
    // the axis on which the part lies most outside the host; the part goes in toward the host's centre
    let best = -Infinity;
    for (let k = 0; k < 3; k++) { const out = Math.max(hb.min[k] - pb.min[k], pb.max[k] - hb.max[k]) / Math.max(1e-9, pb.max[k] - pb.min[k]); if (out > best) { best = out; ax = k; } }
    sg = hc[ax] >= pc[ax] ? 1 : -1;
  }
  const near = sg > 0 ? hb.min[ax] : hb.max[ax];      // the host face the part enters through
  let part = part0, moved = 0;
  if (o.depth !== undefined) {
    const lead = sg > 0 ? pb.max[ax] : pb.min[ax];
    moved = near + sg * Number(o.depth) - lead;
    const t = [0, 0, 0]; t[ax] = moved;
    part = part0.clone().transform(mT(...t));
  }
  const b = part.bounds(), size = b.max.map((v, k) => v - b.min[k]), c = b.min.map((v, k) => (v + b.max[k]) / 2);
  const lead = sg > 0 ? b.max[ax] : b.min[ax], depthIn = sg * (lead - near);
  if (!(depthIn > 1e-6)) throw new Error(`seat: the part does not reach into "${o.into}" along ${sg > 0 ? '+' : '-'}${'xyz'[ax]} (it is ${(-depthIn).toFixed(4)} units short); give depth (how deep it sits), or dir, or move the part`);
  // the pocket: the part's own shape, grown by gap across, and drawn out backwards so it leaves the host
  const grow = (g) => { const s = size.map((v, k) => (k === ax ? 1 : (v + 2 * g) / Math.max(1e-9, v))); return scaleAbout(part, s, c); };
  // a part that lies wholly inside the host is drawn out backwards, so the pocket opens at the host's face
  const trail = sg > 0 ? b.min[ax] : b.max[ax], buried = sg * (trail - near) > -1e-9;
  const pull = (m) => { if (!buried) return m; const s = [1, 1, 1], p = c.slice(); s[ax] = 1 + (depthIn / Math.max(1e-9, size[ax])) * 1.5; p[ax] = lead; return scaleAbout(m, s, p); };
  const cutter = pull(grow(gap));
  const cb = cutter.bounds();
  const hits = hosts0.map((h) => { const q = h.bounds(); return [0, 1, 2].every((k) => q.min[k] < cb.max[k] && q.max[k] > cb.min[k]); });
  let hosts = hosts0.slice(), lipBuilt = false;
  const notes = [];
  if (lip > 0) {
    // the rim: the pocket's outline grown by lip, kept between the host face and lip above it
    const slab = (() => { const lo = cb.min.map((v, k) => v - lip * 3), hi = cb.max.map((v, k) => v + lip * 3); const a = near - sg * lip, z = near + sg * Math.min(depthIn * 0.5, lip); lo[ax] = Math.min(a, z); hi[ax] = Math.max(a, z); return boxMesh(lo, hi, o.lipTex); })();
    let rim = null;
    try { rim = robustBoolean('intersect', pull(grow(gap + lip)), slab).mesh; } catch { rim = null; }
    const first = hits.indexOf(true);
    if (rim && rim.triangles && bad(rim) === 0 && first >= 0) {
      let next = null;
      try { next = unionAll([hosts[first], rim]).mesh; } catch { next = null; }
      if (next && bad(next) <= bad(hosts[first])) { hosts[first] = next; lipBuilt = true; }
    }
    if (!lipBuilt) notes.push('the lip could not be built (the pocket outline is too thin there); the seat is cut without it');
  }
  let cut = 0;
  hosts = hosts.map((h, i) => {
    if (!hits[i]) return h;
    let next = null;
    try { next = subtractAll(h, [cutter]).mesh; } catch { next = null; }
    if (next && next.triangles && bad(next) <= bad(h)) { cut++; return next; }
    notes.push('the pocket could not be cut cleanly in one host part; it is left whole there');
    return h;
  });
  if (!cut) notes.push(`no pocket was cut: the part does not overlap "${o.into}" once seated`);
  return { part, hosts, report: { into: o.into, dir: `${sg > 0 ? '+' : '-'}${'xyz'[ax]}`, depth: depthIn, gap, ...(lip > 0 ? { lip: lipBuilt ? lip : 0 } : {}), moved, pockets: cut, ...(notes.length ? { notes } : {}) } };
}

/** An axis-aligned box as a closed mesh. */
export function boxMesh(lo, hi, tex) {
  const ring = (z) => [[lo[0], lo[1], z], [hi[0], lo[1], z], [hi[0], hi[1], z], [lo[0], hi[1], z]];
  return ringSolid(ring(lo[2]), ring(hi[2]), tex);
}
