// Z2 (C12): the block hand. The first hand was a thin palm with six-sided tubes for fingers, which read as wires at
// figure scale. This one is built like a gloved hand: a thick palm that widens to a knuckle ridge on the back of the
// hand, fingers as chamfered blocks (as deep as they are wide, so neighbours close up), each phalanx swelling at its
// joint (the knuckle) and lifting toward the back of the hand there, a fat thumb root, blunt tips. Joints are the
// same, so poses, grips and skins are untouched. hands[].form:"tube" keeps the first hand.
import { Mesh } from './mesh.js';

const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

/**
 * @param h the normalised hand (metres: wrist, knuckle, W, T, p palm normal, rd thumb side, fingers, thumb)
 * @param sweep sweepTube of figure.js (internal units) @param K internal units per metre
 */
export function blockHand(h, tex, o, sweep, K) {
  const m = new Mesh();
  const sh = h.shade ?? o.shade ?? 'flat';
  const kn = Math.max(0, Math.min(1.5, Number(h.knuckles ?? 0.6)));
  const back = mul(h.p, -1);
  // palm: wrist -> heel -> body -> knuckle ridge (raised on the back) -> a short slope into the finger roots
  const at = (t, lift) => mul(add(lerp(h.wrist, h.knuckle, t), mul(back, lift * h.T)), K);
  const C = [at(0, 0), at(0.2, 0), at(0.62, 0.02), at(0.93, 0.1 * kn), at(1.07, 0.02)];
  const RW = [0.4, 0.47, 0.52, 0.535, 0.5].map((v) => v * h.W * K);
  const RD = [0.42, 0.5, 0.54, 0.56 + 0.08 * kn, 0.4].map((v) => v * h.T * K);
  sweep(m, tex, C, RW, RD, { sides: 8, exp: 5, shade: sh, caps: ['flat', 'flat'], ref: h.rd });
  const digit = (fg, thumb) => {
    const J = [...fg.joints.map((n) => o.joints.get(n).pos), fg.tip];
    const rw = fg.flat ? fg.r : fg.r * 1.14, rd = fg.flat ? fg.rd : Math.max(fg.rd, 0.42 * h.T, fg.r * 1.02);
    const pts = [], W = [], D = [];
    const N = J.length - 1;
    for (let k = 0; k < N; k++) {
      const taper = 1 - 0.14 * (k / N), root = thumb && k === 0 ? 1.4 : 1;
      // the joint (knuckle): wider and lifted; then the slimmer middle of the phalanx
      pts.push(mul(add(J[k], mul(back, 0.16 * kn * rd * (k === 0 && !thumb ? 0.4 : 1))), K)); W.push(rw * taper * root * (1 + 0.1 * kn) * K); D.push(rd * taper * root * (1 + 0.16 * kn) * K);
      pts.push(mul(lerp(J[k], J[k + 1], 0.55), K)); W.push(rw * taper * (thumb && k === 0 ? 1.15 : 0.95) * K); D.push(rd * taper * (thumb && k === 0 ? 1.12 : 0.93) * K);
    }
    pts.push(mul(J[N], K)); W.push(rw * 0.8 * K); D.push(rd * 0.74 * K);
    sweep(m, tex, pts, W, D, { sides: 8, exp: fg.flat ? 4 : 5, shade: sh, caps: ['round', 'round'], cap_scale: 0.45, ref: h.rd });
  };
  for (const fg of h.fingers) digit(fg, false);
  digit(h.thumb, true);
  m.notes = [`hand ${h.id}: ${h.style}, ${h.fingers.length} finger${h.fingers.length > 1 ? 's' : ''} + thumb, ${Math.round(h.L * 1e4) / 1e4} m long, block form (knuckles ${kn}; form:"tube" = thin tube fingers)`];
  return m;
}
