// Extract "the head and one hand" of the recommended source for P0.15, as OBJ meshes in metres.
// Head: body faces whose every vertex is strongest on `head` or a bone below it, without the inner
// mouth bag and the two eye pockets (faces inside the teeth/tongue box and the eyeball boxes).
// Hand: body faces whose every vertex is strongest on `wrist.L` or a bone below it.
// Each OBJ has a sidecar JSON with the source vertex index of every output vertex, so a later step
// can map edits back to the full body.
// Usage: node extract-head-hand.mjs <data folder> <output folder> [male|female]
import fs from 'node:fs';
import path from 'node:path';
import * as L from './lib.mjs';

const [dataDir, outDir, sex = 'male'] = process.argv.slice(2);
if (!dataDir || !outDir) { console.error('usage: node extract-head-hand.mjs <dataDir> <outDir> [male|female]'); process.exit(2); }
fs.mkdirSync(outDir, { recursive: true });
const T = (p) => path.join(dataDir, 'targets', p);
const obj = L.readObj(path.join(dataDir, '3dobjs', 'base.obj'));
const third = 1 / 3;
const list = [[T(`macrodetails/universal-${sex}-young-averagemuscle-averageweight.target`), 1],
  ...['african', 'asian', 'caucasian'].map((r) => [T(`macrodetails/${r}-${sex}-young.target`), third])];
const v = L.applyTargets(obj.v, list).map((p) => L.scl(p, 0.1));
// put the feet on the ground (y = 0)
const body = obj.faces.filter((f) => f.g === 'body');
const minY = Math.min(...body.flatMap((f) => f.v).map((i) => v[i][1]));
v.forEach((p) => (p[1] -= minY));

const skel = JSON.parse(fs.readFileSync(path.join(dataDir, 'rigs', 'default.mhskel'), 'utf8'));
const mhw = JSON.parse(fs.readFileSync(path.join(dataDir, 'rigs', 'default_weights.mhw'), 'utf8'));
const children = {}; for (const [b, d] of Object.entries(skel.bones)) if (d.parent) (children[d.parent] ||= []).push(b);
const subtree = (b) => [b, ...(children[b] || []).flatMap(subtree)];
const best = new Map(); for (const [b, l] of Object.entries(mhw.weights)) for (const [i, w] of l) if (!best.has(i) || best.get(i)[1] < w) best.set(i, [b, w]);
const dom = (set) => (i) => best.has(i) && set.has(best.get(i)[0]);

const grp = (g) => L.bbox([...new Set(obj.faces.filter((f) => f.g === g).flatMap((f) => f.v))].map((i) => v[i]));
const mouth = [grp('helper-tongue'), grp('helper-upper-teeth'), grp('helper-lower-teeth')];
const mbox = { lo: [0, 1, 2].map((k) => Math.min(...mouth.map((b) => b.lo[k])) - 0.005), hi: [0, 1, 2].map((k) => Math.max(...mouth.map((b) => b.hi[k])) + 0.005) };
mbox.hi[2] = Math.max(...mouth.map((b) => b.hi[2])) - 0.004; // stop just behind the front teeth
const eyes = [grp('helper-l-eye'), grp('helper-r-eye')].map((b) => ({ lo: b.lo, hi: [b.hi[0], b.hi[1], b.hi[2] - 0.006] }));
const inside = (p, b) => [0, 1, 2].every((k) => p[k] >= b.lo[k] && p[k] <= b.hi[k]);
const cen = (f) => L.mean(f.v.map((i) => v[i]));

const jp = (name) => L.mean(skel.joints[name].map((i) => v[i]));
// head: everything above a plane that runs from just under the chin to the base of the skull
// (the plane contains the x axis), then only the outer surface: flood from the crown and stop at
// edges where the surface folds back on itself (lip and lid margins), which leaves the mouth bag
// and the eye pockets out.
const jawV = body.flatMap((f) => f.v).filter(dom(new Set(['jaw'])));
const chin = jawV.reduce((a, i) => (v[i][1] < v[a][1] ? i : a), jawV[0]);
const A = [0, v[chin][1] - 0.012, v[chin][2]];
const B = jp(skel.bones.neck03.head);
const along = L.norm(L.sub(B, A)); let up = L.cross([1, 0, 0], along); if (up[1] < 0) up = L.scl(up, -1);
const above = (i) => L.dot(L.sub(v[i], A), up) > 0;
const cand = body.filter((f) => f.v.every(above) && f.v.every((i) => v[i][1] > A[1] - 0.05));
const normal = (f) => { const a = v[f.v[0]]; let n = [0, 0, 0]; for (let k = 1; k + 1 < f.v.length; k++) n = L.add3(n, L.cross(L.sub(v[f.v[k]], a), L.sub(v[f.v[k + 1]], a))); return L.norm(n); };
const edgeFaces = new Map();
cand.forEach((f, fi) => f.v.forEach((a, k) => { const b = f.v[(k + 1) % f.v.length]; const key = Math.min(a, b) + ':' + Math.max(a, b); (edgeFaces.get(key) || edgeFaces.set(key, []).get(key)).push(fi); }));
const N = cand.map(normal);
const crown = cand.reduce((a, f, i) => (cen(f)[1] > cen(cand[a])[1] ? i : a), 0);
const keep = new Set([crown]); const stack = [crown];
const FOLD = Math.cos((115 * Math.PI) / 180);
while (stack.length) {
  const fi = stack.pop(); const f = cand[fi];
  f.v.forEach((a, k) => { const b = f.v[(k + 1) % f.v.length]; for (const g of edgeFaces.get(Math.min(a, b) + ':' + Math.max(a, b))) if (!keep.has(g) && L.dot(N[fi], N[g]) > FOLD) { keep.add(g); stack.push(g); } });
}
// the eye pockets do not fold sharply enough at the lid margin; drop faces behind the eyeball's
// centre and within its radius instead
const eyeBalls = eyes.map((b) => ({ c: L.scl(L.add3(b.lo, b.hi), 0.5), r: (b.hi[0] - b.lo[0]) / 2 }));
const inPocket = (f) => { const p = cen(f); return eyeBalls.some(({ c, r }) => p[2] < c[2] + 0.004 && Math.hypot(p[0] - c[0], p[1] - c[1]) < r * 1.25 && Math.abs(p[2] - c[2]) < r * 2.5); };
const head = cand.filter((f, i) => keep.has(i) && !inPocket(f));
// hand: the left arm past a plane through the wrist joint, square to the hand's length
const wrist = jp(skel.bones['wrist.L'].head); const dir = L.norm(L.sub(jp(skel.bones['finger3-1.L'].head), wrist));
const leftArm = new Set([...subtree('lowerarm01.L')]);
const hand = body.filter((f) => f.v.every(dom(leftArm)) && f.v.every((i) => L.dot(L.sub(v[i], wrist), dir) > -0.01));
void mbox; void eyes; void inside;

function write(name, faces) {
  const used = [...new Set(faces.flatMap((f) => f.v))].sort((a, b) => a - b);
  const map = new Map(used.map((i, k) => [i, k + 1]));
  const txt = ['# P0.9 extract, metres, y up, front +z; source vertex ids in the sidecar json',
    ...used.map((i) => `v ${v[i][0].toFixed(5)} ${v[i][1].toFixed(5)} ${v[i][2].toFixed(5)}`),
    ...faces.map((f) => 'f ' + f.v.map((i) => map.get(i)).join(' '))].join('\n') + '\n';
  fs.writeFileSync(path.join(outDir, `${name}.obj`), txt);
  const es = L.edgeStats(faces.map((f) => f.v), obj.v.length);
  const info = { faces: faces.length, quads: faces.filter((f) => f.v.length === 4).length, vertices: used.length, openLoops: es.loops.map((l) => l.length).sort((a, b) => b - a), sourceVertexIds: used };
  fs.writeFileSync(path.join(outDir, `${name}.json`), JSON.stringify(info));
  console.log(name, JSON.stringify({ ...info, sourceVertexIds: info.sourceVertexIds.length }));
  return faces;
}
const hf = write(`mh-${sex}-head`, head);
const hd = write(`mh-${sex}-hand-left`, hand);
// proof render of the two extracts
const R = path.join(outDir, 'renders'); fs.mkdirSync(R, { recursive: true });
const hv = [...new Set(hf.flatMap((f) => f.v))];
const dv = [...new Set(hd.flatMap((f) => f.v))];
L.writePng(path.join(R, `mh-${sex}-extract.png`), L.sheet([
  L.render({ v, faces: hf.map((f) => f.v) }, L.viewYaw(35), { size: [600, 700], fit: hv, wire: true, wireEps: 0.002 }),
  L.render({ v, faces: hf.map((f) => f.v) }, L.viewYaw(-150, 10), { size: [600, 700], fit: hv, wire: true, wireEps: 0.002 }),
  L.render({ v, faces: hd.map((f) => f.v) }, L.viewYaw(0, 60), { size: [600, 700], fit: dv, wire: true, wireEps: 0.002 }),
], 3));
