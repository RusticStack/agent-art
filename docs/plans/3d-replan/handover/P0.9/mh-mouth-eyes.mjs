// Does the base body carry an inner mouth and eye pockets? Counts body faces behind the lips and
// behind the lids, and renders a cut through the head at the middle plane.
// Usage: node mh-mouth-eyes.mjs <data folder> <output folder>
import fs from 'node:fs';
import path from 'node:path';
import * as L from './lib.mjs';

const [dataDir, outDir] = process.argv.slice(2);
const obj = L.readObj(path.join(dataDir, '3dobjs', 'base.obj'));
const v = obj.v.map((p) => L.scl(p, 0.1));
const body = obj.faces.filter((f) => f.g === 'body');
const grp = (g) => [...new Set(obj.faces.filter((f) => f.g === g).flatMap((f) => f.v))].map((i) => v[i]);
const tongue = L.bbox(grp('helper-tongue'));
const teeth = L.bbox([...grp('helper-upper-teeth'), ...grp('helper-lower-teeth')]);
const eyeL = L.bbox(grp('helper-l-eye'));
const inBox = (p, b, pad) => [0, 1, 2].every((k) => p[k] >= b.lo[k] - pad && p[k] <= b.hi[k] + pad);
const mouthBox = { lo: [Math.min(tongue.lo[0], teeth.lo[0]), Math.min(tongue.lo[1], teeth.lo[1]), Math.min(tongue.lo[2], teeth.lo[2])], hi: [Math.max(tongue.hi[0], teeth.hi[0]), Math.max(tongue.hi[1], teeth.hi[1]), teeth.hi[2] - 0.004] };
const cen = (f) => L.mean(f.v.map((i) => v[i]));
const inner = body.filter((f) => inBox(cen(f), mouthBox, 0.005));
const eyeIn = body.filter((f) => inBox(cen(f), { lo: eyeL.lo, hi: [eyeL.hi[0], eyeL.hi[1], eyeL.hi[2] - 0.006] }, 0));
const out = {
  tongueBox_m: [tongue.lo, tongue.hi].map((p) => p.map((x) => +x.toFixed(3))),
  teethBox_m: [teeth.lo, teeth.hi].map((p) => p.map((x) => +x.toFixed(3))),
  bodyFacesInsideMouthCavity: inner.length,
  bodyFacesInsideLeftEyeballBox: eyeIn.length,
  eyeballDiameter_m: +eyeL.size[0].toFixed(3),
};
console.log(JSON.stringify(out, null, 1));
fs.writeFileSync(path.join(outDir, 'mh-mouth-eyes.json'), JSON.stringify(out, null, 1));
// cut: keep faces with centroid x > 0 (one half), look from the cut side, head region only
const half = body.filter((f) => cen(f)[0] > -0.001).map((f) => f.v);
const headV = [...new Set(body.flatMap((f) => f.v))].filter((i) => v[i][1] > tongue.lo[1] - 0.1 && Math.abs(v[i][2] - tongue.lo[2]) < 0.15);
const colors = body.filter((f) => cen(f)[0] > -0.001).map((f) => (inner.includes(f) ? [0.85, 0.3, 0.3] : [0.75, 0.73, 0.7]));
const t = L.render({ v, faces: half }, L.viewYaw(-90), { size: [700, 700], fit: headV, faceColors: colors, wire: true, wireEps: 0.001 });
fs.mkdirSync(path.join(outDir, 'renders'), { recursive: true });
L.writePng(path.join(outDir, 'renders', 'mh-head-cut.png'), t);
