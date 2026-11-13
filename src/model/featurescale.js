// Y5: the lengths of body features, seats and housings, scaled by k (metres -> internal units). No imports on purpose:
// src/model/style.js reads this for the unit conversion of parts, the form join for bodies written in metres.
const N = ['depth', 'height', 'w', 'r', 'slot_w', 'slot_depth', 'pitch', 'chamfer', 'round'];
const V = ['at', 'size'];
const VV = ['outline', 'line'];
const num = (v, k) => (typeof v === 'number' && Number.isFinite(v) ? v * k : v);
const vec = (v, k) => (Array.isArray(v) ? v.map((x) => num(x, k)) : v);

/** features:[{kind, outline | at + size | at + r, depth | height, w, line, ..}] with every length times k. */
export function scaleFeatures(list, k) {
  if (!Array.isArray(list)) return list;
  return list.map((f) => {
    if (!f || typeof f !== 'object' || Array.isArray(f)) return f;
    const o = { ...f };
    for (const key of N) if (o[key] !== undefined) o[key] = num(o[key], k);
    for (const key of V) if (o[key] !== undefined) o[key] = vec(o[key], k);
    for (const key of VV) if (Array.isArray(o[key])) o[key] = o[key].map((p) => vec(p, k));
    return o;
  });
}

/** housing stack:[{len, w, h, chamfer?, offset?:[dx,dy]}] with every length times k. */
export function scaleStack(list, k) {
  if (!Array.isArray(list)) return list;
  return list.map((s) => (s && typeof s === 'object' && !Array.isArray(s) ? { ...s, ...Object.fromEntries(['len', 'w', 'h', 'chamfer'].filter((q) => s[q] !== undefined).map((q) => [q, num(s[q], k)])), ...(s.offset !== undefined ? { offset: vec(s.offset, k) } : {}) } : s));
}

/** housing windows / ribs: [{seg, side, at (a share), len, h | w, depth, ..}] with every length times k. */
export function scaleCuts(list, k) {
  if (!Array.isArray(list)) return list;
  return list.map((s) => (s && typeof s === 'object' && !Array.isArray(s) ? { ...s, ...Object.fromEntries(['len', 'h', 'w', 'depth', 'across', 'inner_r'].filter((q) => s[q] !== undefined).map((q) => [q, num(s[q], k)])) } : s));
}
