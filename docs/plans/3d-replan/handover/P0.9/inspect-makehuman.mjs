// Inspect the open human-maker project's data (base mesh hm08, targets, default skeleton, weights).
// Usage: node inspect-makehuman.mjs <data folder of the download> <output folder>
// Writes report.json, renders (PNG) and the two variant meshes (OBJ) into the output folder.
import fs from 'node:fs';
import path from 'node:path';
import * as L from './lib.mjs';

const [dataDir, outDir] = process.argv.slice(2);
if (!dataDir || !outDir) { console.error('usage: node inspect-makehuman.mjs <dataDir> <outDir>'); process.exit(2); }
fs.mkdirSync(outDir, { recursive: true });
const T = (p) => path.join(dataDir, 'targets', p);
const UNIT = 0.1; // the base mesh is in decimetres

const obj = L.readObj(path.join(dataDir, '3dobjs', 'base.obj'));
const report = { vertices: obj.v.length, uvs: obj.vt.length, faces: obj.faces.length, groups: {} };

// ---- groups ----
for (const f of obj.faces) {
  const key = f.g.startsWith('joint-') ? 'joint-* (bone position cubes)' : f.g.replace(/-[12]$/, '-*');
  const g = report.groups[key] || (report.groups[key] = { faces: 0, quads: 0, tris: 0, other: 0, verts: new Set() });
  g.faces++; if (f.v.length === 4) g.quads++; else if (f.v.length === 3) g.tris++; else g.other++;
  f.v.forEach((i) => g.verts.add(i));
}
for (const g of Object.values(report.groups)) g.verts = g.verts.size;
report.jointGroups = new Set(obj.faces.filter((f) => f.g.startsWith('joint-')).map((f) => f.g)).size;

const bodyFaces = obj.faces.filter((f) => f.g === 'body');
const bodyPolys = bodyFaces.map((f) => f.v);
const bodyVerts = [...new Set(bodyPolys.flat())];
report.bodyVertexRange = [Math.min(...bodyVerts), Math.max(...bodyVerts)];

// ---- skeleton and weights ----
const skel = JSON.parse(fs.readFileSync(path.join(dataDir, 'rigs', 'default.mhskel'), 'utf8'));
const mhw = JSON.parse(fs.readFileSync(path.join(dataDir, 'rigs', 'default_weights.mhw'), 'utf8'));
const bones = Object.keys(skel.bones);
const children = {}; bones.forEach((b) => { const p = skel.bones[b].parent; if (p) (children[p] ||= []).push(b); });
const subtree = (b) => [b, ...(children[b] || []).flatMap(subtree)];
const best = new Map(); const infl = new Map();
for (const [b, list] of Object.entries(mhw.weights)) for (const [i, w] of list) {
  infl.set(i, (infl.get(i) || 0) + 1);
  if (!best.has(i) || best.get(i)[1] < w) best.set(i, [b, w]);
}
const inflHist = {}; for (const c of infl.values()) inflHist[c] = (inflHist[c] || 0) + 1;
report.skeleton = {
  name: skel.name, licence: skel.license, version: skel.version, bones: bones.length,
  weightedBones: Object.keys(mhw.weights).length, weightsLicence: mhw.license,
  weightedVertices: infl.size, influencesPerVertexHistogram: inflHist, boneNames: bones,
};
const domIn = (set) => (i) => best.has(i) && set.has(best.get(i)[0]);
const headSet = new Set(subtree('head'));
const handL = new Set(subtree('wrist.L'));
const headFaces = bodyFaces.filter((f) => f.v.every(domIn(headSet)));
const handFaces = bodyFaces.filter((f) => f.v.every(domIn(handL)));
report.headFaces = { faces: headFaces.length, quads: headFaces.filter((f) => f.v.length === 4).length, rule: 'body faces whose every vertex has its strongest weight on head or a bone below it' };
report.handFaces = { faces: handFaces.length, quads: handFaces.filter((f) => f.v.length === 4).length, rule: 'body faces whose every vertex has its strongest weight on wrist.L or a bone below it' };

// ---- variants ----
const third = 1 / 3;
const variants = {
  neutral: [],
  male: [[T('macrodetails/universal-male-young-averagemuscle-averageweight.target'), 1],
    [T('macrodetails/african-male-young.target'), third], [T('macrodetails/asian-male-young.target'), third], [T('macrodetails/caucasian-male-young.target'), third]],
  female: [[T('macrodetails/universal-female-young-averagemuscle-averageweight.target'), 1],
    [T('macrodetails/african-female-young.target'), third], [T('macrodetails/asian-female-young.target'), third], [T('macrodetails/caucasian-female-young.target'), third]],
  // average cup and average firmness are the zero point of the breast targets, so none is added
};
const jointPos = (v, name) => L.mean(skel.joints[name].map((i) => v[i]));
const boneHead = (v, b) => jointPos(v, skel.bones[b].head);
report.variants = {};
const meshes = {};
for (const [name, list] of Object.entries(variants)) {
  for (const [file] of list) if (!fs.existsSync(file)) throw new Error('missing target ' + file);
  const v = L.applyTargets(obj.v, list).map((p) => L.scl(p, UNIT));
  meshes[name] = v;
  const bv = bodyVerts.map((i) => v[i]);
  const bb = L.bbox(bv);
  const ua = boneHead(v, 'upperarm01.L'); const ub = boneHead(v, 'upperarm01.R');
  const hipL = boneHead(v, 'upperleg01.L');
  // widest point of the trunk near the shoulder joints and near the hip joints, hands and arms excluded
  const trunk = new Set([...subtree('spine05')].filter((b) => !subtree('shoulder01.L').includes(b) && !subtree('shoulder01.R').includes(b) && !subtree('neck01').includes(b)));
  const armL = new Set(subtree('shoulder01.L')); const armR = new Set(subtree('shoulder01.R'));
  const bandWidth = (y, h, ok) => { let lo = Infinity, hi = -Infinity; for (const i of bodyVerts) { const p = v[i]; if (Math.abs(p[1] - y) <= h && ok(i)) { lo = Math.min(lo, p[0]); hi = Math.max(hi, p[0]); } } return hi - lo; };
  const shoulderY = (ua[1] + ub[1]) / 2;
  const legsPelvis = new Set([...subtree('pelvis.L'), ...subtree('pelvis.R'), 'spine05', 'spine04', 'root']);
  report.variants[name] = {
    targets: list.map(([f, w]) => [path.relative(path.join(dataDir, 'targets'), f).replace(/\\/g, '/'), +w.toFixed(3)]),
    height_m: +bb.size[1].toFixed(3),
    span_x_m: +bb.size[0].toFixed(3),
    depth_z_m: +bb.size[2].toFixed(3),
    shoulderJointsApart_m: +L.dot(L.sub(ua, ub), [1, 0, 0]).toFixed(3),
    shoulderWidthOverDeltoids_m: +bandWidth(shoulderY - 0.03, 0.04, (i) => best.has(i) && (armL.has(best.get(i)[0]) || armR.has(best.get(i)[0]) || trunk.has(best.get(i)[0]))).toFixed(3),
    hipWidth_m: +bandWidth(hipL[1] - 0.03, 0.05, (i) => best.has(i) && legsPelvis.has(best.get(i)[0])).toFixed(3),
    hipJointHeight_m: +(hipL[1] - bb.lo[1]).toFixed(3),
    headTop_to_chin_m: +(() => { const hv = headFaces.flatMap((f) => f.v).map((i) => v[i][1]); return Math.max(...hv) - Math.min(...hv); })().toFixed(3),
  };
}

// ---- topology of the body ----
const es = L.edgeStats(bodyPolys, obj.v.length);
const loopInfo = es.loops.map((lp) => {
  const c = L.mean(lp.map((i) => meshes.neutral[i]));
  const near = lp.map((i) => best.get(i)?.[0]).reduce((m, b) => (m[b] = (m[b] || 0) + 1, m), {});
  return { vertices: lp.length, centre_m: c.map((x) => +x.toFixed(3)), bones: near };
});
report.bodyTopology = { edges: es.edges, boundaryEdges: es.boundary, nonManifoldEdges: es.nonManifold, components: es.components, boundaryLoops: loopInfo };
report.allTopology = (() => { const e = L.edgeStats(obj.faces.map((f) => f.v), obj.v.length); return { boundaryEdges: e.boundary, nonManifoldEdges: e.nonManifold, components: e.components.length }; })();

// valence on body
const adj = L.vertexAdjacency(bodyPolys);
const val = {}; for (const s of adj.values()) val[s.size] = (val[s.size] || 0) + 1;
report.bodyValence = val;

// rings round each boundary loop (eye openings etc.)
report.ringsRoundLoops = es.loops.map((lp) => L.rings(adj, lp, 6));

// mouth: vertices of the lips line = body vertices strongly weighted to oris bones; report rings round the
// vertices nearest to the mouth centre between the two oris01/oris05 joints
const mouthC = L.mean([boneHead(meshes.neutral, 'oris01'), boneHead(meshes.neutral, 'oris05')]);
report.mouthCentre_m = mouthC.map((x) => +x.toFixed(3));

// UVs
const uvb = L.bbox(obj.vt.map(([u, v]) => [u, v, 0]));
const bodyUv = new Set(bodyFaces.flatMap((f) => f.t));
const bodyUvb = L.bbox([...bodyUv].map((i) => [...obj.vt[i], 0]));
report.uv = { coords: obj.vt.length, range: [uvb.lo.slice(0, 2), uvb.hi.slice(0, 2)], bodyCoords: bodyUv.size, bodyRange: [bodyUvb.lo.slice(0, 2).map((x) => +x.toFixed(3)), bodyUvb.hi.slice(0, 2).map((x) => +x.toFixed(3))], seamSplitVertices: bodyUv.size - bodyVerts.length };
// UV islands of the body
{
  const par = new Map(); const find = (x) => { while (par.get(x) !== x) x = par.get(x); return x; };
  for (const f of bodyFaces) for (const t of f.t) if (!par.has(t)) par.set(t, t);
  for (const f of bodyFaces) for (let k = 1; k < f.t.length; k++) { const a = find(f.t[0]); const b = find(f.t[k]); if (a !== b) par.set(a, b); }
  const isl = new Map(); for (const f of bodyFaces) { const r = find(f.t[0]); isl.set(r, (isl.get(r) || 0) + 1); }
  report.uv.bodyIslands = [...isl.values()].sort((a, b) => b - a);
}

// targets catalogue
const cat = {};
for (const d of fs.readdirSync(path.join(dataDir, 'targets'))) {
  const p = path.join(dataDir, 'targets', d);
  if (!fs.statSync(p).isDirectory()) continue;
  const walk = (q) => fs.readdirSync(q).flatMap((n) => { const s = path.join(q, n); return fs.statSync(s).isDirectory() ? walk(s) : n.endsWith('.target') ? [s] : []; });
  cat[d] = walk(p).length;
}
report.targetsPerFolder = cat;

// save meshes (body only, metres) for later steps
const writeObj = (file, v, faces) => {
  const used = [...new Set(faces.flat())].sort((a, b) => a - b); const map = new Map(used.map((i, k) => [i, k + 1]));
  fs.writeFileSync(file, used.map((i) => `v ${v[i][0].toFixed(5)} ${v[i][1].toFixed(5)} ${v[i][2].toFixed(5)}`).join('\n') + '\n' + faces.map((f) => 'f ' + f.map((i) => map.get(i)).join(' ')).join('\n') + '\n');
};
for (const n of ['male', 'female']) writeObj(path.join(outDir, `mh-${n}-body.obj`), meshes[n], bodyPolys);
fs.writeFileSync(path.join(outDir, 'mh-report.json'), JSON.stringify(report, null, 1));

// ---- renders ----
const R = path.join(outDir, 'renders'); fs.mkdirSync(R, { recursive: true });
for (const n of ['male', 'female']) {
  const mesh = { v: meshes[n], faces: bodyPolys };
  const bodyViews = [0, 90, 180, 35].map((y) => L.viewYaw(y));
  for (const wire of [false, true]) {
    const tiles = bodyViews.map((vw) => L.render(mesh, vw, { size: [420, 900], wire, fit: bodyVerts }));
    L.writePng(path.join(R, `mh-${n}-body-${wire ? 'wire' : 'shaded'}.png`), L.sheet(tiles, 4));
  }
  const hv = [...new Set(headFaces.flatMap((f) => f.v))];
  const faceViews = [0, 35, 90].map((y) => L.viewYaw(y));
  for (const wire of [false, true]) {
    const tiles = faceViews.map((vw) => L.render(mesh, vw, { size: [600, 700], wire, fit: hv, wireEps: 0.002 }));
    L.writePng(path.join(R, `mh-${n}-face-${wire ? 'wire' : 'shaded'}.png`), L.sheet(tiles, 3));
  }
  // hand: only the hand faces plus the wrist, viewed along the palm normal (smallest spread axis)
  const handMesh = { v: meshes[n], faces: bodyFaces.filter((f) => f.v.some(domIn(handL))).map((f) => f.v) };
  const hvs = [...new Set(handMesh.faces.flat())];
  const { normal, along } = palmFrame(hvs.map((i) => meshes[n][i]), boneHead(meshes[n], 'wrist.L'), boneHead(meshes[n], 'finger3-1.L'));
  for (const wire of [false, true]) {
    const tiles = [L.viewFrom(L.scl(normal, -1), along), L.viewFrom(normal, along)].map((vw) => L.render(handMesh, vw, { size: [600, 700], wire, fit: hvs, wireEps: 0.002 }));
    L.writePng(path.join(R, `mh-${n}-hand-${wire ? 'wire' : 'shaded'}.png`), L.sheet(tiles, 2));
  }
}
// helper geometry, drawn in a second colour over the body (front and side), neutral shape
{
  const v = meshes.neutral;
  const all = obj.faces.filter((f) => !f.g.startsWith('joint-'));
  const colors = all.map((f) => (f.g === 'body' ? [0.75, 0.73, 0.7] : f.g.includes('tights') ? [0.35, 0.55, 0.85] : f.g.includes('skirt') ? [0.85, 0.55, 0.3] : f.g.includes('hair') ? [0.5, 0.35, 0.2] : [0.9, 0.2, 0.25]));
  const tiles = [0, 90].map((y) => L.render({ v, faces: all.map((f) => f.v) }, L.viewYaw(y), { size: [420, 900], faceColors: colors, fit: bodyVerts }));
  L.writePng(path.join(R, 'mh-helpers.png'), L.sheet(tiles, 2));
}

function palmFrame(ps, wrist, mid) {
  const c = L.mean(ps);
  const cov = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (const p of ps) { const d = L.sub(p, c); for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) cov[a][b] += d[a] * d[b]; }
  // smallest eigenvector by inverse power iteration on (cov + tiny I)
  let x = [0.3, 0.5, 0.8];
  const inv = invert3(cov.map((r, i) => r.map((e, j) => e + (i === j ? 1e-9 : 0))));
  for (let k = 0; k < 60; k++) x = L.norm([L.dot(inv[0], x), L.dot(inv[1], x), L.dot(inv[2], x)]);
  const along = L.norm(L.sub(mid, wrist));
  const n = L.norm(L.sub(x, L.scl(along, L.dot(x, along))));
  return { normal: n, along };
}
function invert3(m) {
  const [a, b, c] = m; const det = L.dot(a, L.cross(b, c));
  const r0 = L.scl(L.cross(b, c), 1 / det); const r1 = L.scl(L.cross(c, a), 1 / det); const r2 = L.scl(L.cross(a, b), 1 / det);
  return [[r0[0], r1[0], r2[0]], [r0[1], r1[1], r2[1]], [r0[2], r1[2], r2[2]]];
}
console.log(JSON.stringify({ ...report, skeleton: { ...report.skeleton, boneNames: report.skeleton.boneNames.length }, ringsRoundLoops: report.ringsRoundLoops.length }, null, 1));
