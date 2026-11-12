// K3 (C8): facial expressions on a figure: figure.expressions -> a small set of skin shapes (morph targets, metres)
// around the face landmarks: the eyes (figure.eyes) and the mouth (expressions.mouth, or a carved path whose id
// has "mouth" in it). Each shape is a few soft sculpt spheres; animate keys set them with morphs:{<name>: 0..1}.
const r4 = (v) => Math.round(v * 1e4) / 1e4;
const fin = (v) => Number.isFinite(Number(v));
const v3 = (p) => p.map((x) => r4(x));

export const EXPRESSIONS = ['smile', 'frown', 'mouth_open', 'blink_l', 'blink_r', 'brow_up', 'brow_down'];

/** Mouth centre and width (metres) from a carved front-view path with "mouth" in its id. */
function carvedMouth(bp, F, z) {
  for (const list of F.carves?.values?.() ?? []) for (const { view, path } of list) {
    if (view !== 'front' || !/mouth/i.test(String(path.id)) || !Array.isArray(path.pts)) continue;
    const P = path.pts.filter((p) => Array.isArray(p));
    if (!P.length) continue;
    const xs = P.map((p) => Number(p[0])), ys = P.map((p) => Number(p[1]));
    return { c: [(Math.min(...xs) + Math.max(...xs)) / 2, ys.reduce((s, y) => s + y, 0) / ys.length, z], w: Math.max(...xs) - Math.min(...xs) };
  }
  return null;
}

/**
 * figure.expressions: true | {mouth?:[x,y,z], mouth_w?:m, strength?:1, only?:[names]} -> {shapes:{<name>:{sculpt}},
 * names, notes}. Needs figure.eyes (two eyes give the brows and blinks) or a mouth.
 */
export function faceShapes(bp, F) {
  const E = bp?.figure?.expressions;
  if (E === undefined || E === false || E === null) return { shapes: {}, names: [], notes: [] };
  const o = E === true ? {} : E;
  if (typeof o !== 'object' || Array.isArray(o)) throw new Error('figure.expressions must be true or {mouth?:[x,y,z], mouth_w?:m, strength?:1, only?:[names]} (metres)');
  const k = o.strength === undefined ? 1 : Number(o.strength);
  if (!(k > 0 && k <= 3)) throw new Error('figure.expressions.strength must be 0..3 (1 = default size of the moves)');
  const only = o.only === undefined ? EXPRESSIONS : [].concat(o.only);
  for (const n of only) if (!EXPRESSIONS.includes(n)) throw new Error(`figure.expressions.only: "${n}" is not an expression (${EXPRESSIONS.join(', ')})`);
  const eyes = [...F.pieces.values()].filter((p) => p.kind === 'eye').map((p) => ({ id: p.id, at: p.spec.at, r: Number(p.spec.r ?? 0.012) }));
  const notes = [];
  const ez = eyes.length ? eyes.reduce((s, e) => s + e.at[2], 0) / eyes.length : null;
  let mouth = null;
  if (o.mouth !== undefined) {
    if (!Array.isArray(o.mouth) || o.mouth.length !== 3 || !o.mouth.every(fin)) throw new Error('figure.expressions.mouth must be [x,y,z] (metres, the middle of the mouth on the face surface)');
    mouth = { c: o.mouth.map(Number), w: null };
  } else {
    mouth = carvedMouth(bp, F, ez ?? 0);
    if (mouth && ez === null) notes.push('expressions: the mouth depth is a guess (z 0); give expressions.mouth:[x,y,z] or figure.eyes');
  }
  if (!eyes.length && !mouth) throw new Error('figure.expressions needs face landmarks: figure.eyes (two eyes) and/or a mouth (expressions.mouth:[x,y,z], or a carved front path with "mouth" in its id)');
  const er = eyes.length ? eyes.reduce((s, e) => s + e.r, 0) / eyes.length : 0.012;
  const mw = mouth ? (fin(o.mouth_w) && Number(o.mouth_w) > 0 ? Number(o.mouth_w) : mouth.w && mouth.w > 0.005 ? mouth.w : 0.05) : 0;
  const shapes = {};
  const put = (n, sculpt) => { if (only.includes(n) && sculpt.length) shapes[n] = { sculpt }; };
  if (mouth) {
    const [x, y, z] = mouth.c, cr = mw * 0.45, d = mw * 0.18 * k;
    const corners = [-1, 1].map((s) => [x + (s * mw) / 2, y, z]);
    put('smile', corners.map((c, i) => ({ sphere: [...v3(c), r4(cr)], move: v3([(i ? 1 : -1) * d * 0.5, d, -d * 0.3]) })));
    put('frown', corners.map((c) => ({ sphere: [...v3(c), r4(cr)], move: v3([0, -d, 0]) })));
    put('mouth_open', [{ sphere: [...v3([x, y - mw * 0.35, z]), r4(mw * 0.6)], move: v3([0, -mw * 0.3 * k, -mw * 0.08 * k]) }]);
  } else notes.push('expressions: no mouth (smile, frown, mouth_open left out); give expressions.mouth or carve a path named mouth');
  // lids: a sphere above each eye that stops short of the eye part, so the eyeball does not move
  const side = (e) => (e.at[0] >= 0 ? 'l' : 'r'); // the figure's left = +x
  for (const e of eyes) {
    const lid = [e.at[0], e.at[1] + er * 2.3, e.at[2]];
    put(`blink_${side(e)}`, [{ sphere: [...v3(lid), r4(er * 1.25)], move: v3([0, -er * 1.4 * k, er * 0.2 * k]) }]);
  }
  if (eyes.length) {
    const brow = eyes.map((e) => [e.at[0], e.at[1] + er * 3.2, e.at[2]]);
    put('brow_up', brow.map((b) => ({ sphere: [...v3(b), r4(er * 1.8)], move: v3([0, er * 0.8 * k, 0]) })));
    put('brow_down', brow.map((b) => ({ sphere: [...v3(b), r4(er * 1.8)], move: v3([0, -er * 0.6 * k, er * 0.15 * k]) })));
  } else notes.push('expressions: no eyes (blinks and brows left out); add figure.eyes');
  return { shapes, names: Object.keys(shapes), notes };
}
