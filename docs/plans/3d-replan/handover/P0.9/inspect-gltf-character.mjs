// Inspect a rigged glTF character (the CC0 base characters): meshes, counts, skin, topology, sizes,
// and draw the same render set as for the main source.
// Usage: node inspect-gltf-character.mjs <file.gltf|glb> <output folder> <label>
import fs from 'node:fs';
import path from 'node:path';
import * as L from './lib.mjs';

const [file, outDir, label] = process.argv.slice(2);
fs.mkdirSync(path.join(outDir, 'renders'), { recursive: true });
const { json, accessor } = L.readGltf(file);
const { W } = L.worldMatrices(json);
const skin = json.skins?.[0];
const jointNames = skin ? skin.joints.map((j) => json.nodes[j].name) : [];
const ibm = skin?.inverseBindMatrices !== undefined ? accessor(skin.inverseBindMatrices) : null;
const jointMats = skin ? skin.joints.map((j, k) => L.mul4(W[j], ibm[k])) : null;
const parentOf = {}; json.nodes.forEach((n) => (n.children || []).forEach((c) => (parentOf[json.nodes[c].name] = n.name)));
const below = (root) => new Set(jointNames.filter((n) => { let x = n; while (x) { if (x === root) return true; x = parentOf[x]; } return false; }));

const report = { file: path.basename(file), generator: json.asset?.generator, joints: jointNames.length, jointNames, meshes: [] };
const all = { v: [], faces: [], meshOf: [], dom: [] };
json.nodes.forEach((node, ni) => {
  if (node.mesh === undefined) return;
  const mesh = json.meshes[node.mesh];
  for (const prim of mesh.primitives) {
    const pos = accessor(prim.attributes.POSITION);
    const idx = prim.indices !== undefined ? accessor(prim.indices).map((x) => x[0]) : pos.map((_, i) => i);
    const J = prim.attributes.JOINTS_0 !== undefined ? accessor(prim.attributes.JOINTS_0) : null;
    const Wt = prim.attributes.WEIGHTS_0 !== undefined ? accessor(prim.attributes.WEIGHTS_0) : null;
    const world = pos.map((p, i) => {
      if (J && node.skin !== undefined) {
        let o = [0, 0, 0];
        for (let k = 0; k < 4; k++) if (Wt[i][k] > 0) o = L.add3(o, L.scl(L.xf(jointMats[J[i][k]], p), Wt[i][k]));
        return o;
      }
      return L.xf(W[ni], p);
    });
    // weld by position so UV seams do not count as holes
    const key = (p) => p.map((x) => Math.round(x * 1e5)).join(',');
    const weld = new Map(); const remap = world.map((p) => { const k = key(p); if (!weld.has(k)) weld.set(k, weld.size); return weld.get(k); });
    const tris = []; for (let k = 0; k + 2 < idx.length; k += 3) tris.push([remap[idx[k]], remap[idx[k + 1]], remap[idx[k + 2]]]);
    const es = L.edgeStats(tris, weld.size);
    const inflHist = {}; if (Wt) for (const w of Wt) { const c = w.filter((x) => x > 0).length; inflHist[c] = (inflHist[c] || 0) + 1; }
    const bb = L.bbox(world);
    const mat = json.materials?.[prim.material]?.name;
    report.meshes.push({
      node: node.name, mesh: mesh.name, material: mat, vertices: pos.length, weldedVertices: weld.size, triangles: tris.length,
      attributes: Object.keys(prim.attributes), morphTargets: prim.targets?.length || 0,
      boundaryEdges: es.boundary, nonManifoldEdges: es.nonManifold, boundaryLoops: es.loops.map((l) => l.length).sort((a, b) => b - a).slice(0, 12), components: es.components.length,
      influencesHistogram: inflHist, size_m: bb.size.map((x) => +x.toFixed(3)),
    });
    const base = all.v.length;
    const wv = new Array(weld.size); world.forEach((p, i) => (wv[remap[i]] = p));
    const dom = new Array(weld.size); if (J) world.forEach((_, i) => { let b = 0; for (let k = 1; k < 4; k++) if (Wt[i][k] > Wt[i][b]) b = k; dom[remap[i]] = jointNames[J[i][b]]; });
    all.v.push(...wv); all.dom.push(...dom);
    for (const t of tris) { all.faces.push(t.map((x) => x + base)); all.meshOf.push(mesh.name + '|' + mat); }
  }
});
// the body is the mesh with the most triangles
const counts = {}; all.meshOf.forEach((m) => (counts[m] = (counts[m] || 0) + 1));
const bodyKey = Object.entries(counts).sort((a, b) => b[1] - a[1])[0][0];
const bodyFaces = all.faces.filter((_, i) => all.meshOf[i] === bodyKey);
const bodyVerts = [...new Set(bodyFaces.flat())];
const bb = L.bbox(bodyVerts.map((i) => all.v[i]));
const headSet = below(jointNames.find((n) => /^head$/i.test(n)) || 'Head');
const handName = jointNames.find((n) => /^hand_l$/i.test(n));
const handSet = below(handName);
const headFaces = bodyFaces.filter((f) => f.every((i) => headSet.has(all.dom[i])));
const handFaces = bodyFaces.filter((f) => f.every((i) => handSet.has(all.dom[i])));
const jp = (n) => { const k = json.nodes.findIndex((x) => x.name === n); return L.xf(W[k], [0, 0, 0]); };
const ua = jp('upperarm_l'); const ub = jp('upperarm_r'); const th = jp('thigh_l');
const band = (y, h, ok) => { let lo = Infinity, hi = -Infinity; for (const i of bodyVerts) { const p = all.v[i]; if (Math.abs(p[1] - y) <= h && ok(i)) { lo = Math.min(lo, p[0]); hi = Math.max(hi, p[0]); } } return hi - lo; };
const legs = new Set([...below('pelvis')].filter((n) => !below('spine_01').has(n)));
const trunkArms = new Set([...below('spine_01')].filter((n) => !below('neck_01').has(n) && !below('hand_l').has(n) && !below('hand_r').has(n)));
report.body = {
  mesh: bodyKey, triangles: bodyFaces.length, headTriangles: headFaces.length, leftHandTriangles: handFaces.length,
  height_m: +bb.size[1].toFixed(3), span_x_m: +bb.size[0].toFixed(3),
  shoulderJointsApart_m: +Math.abs(ua[0] - ub[0]).toFixed(3),
  shoulderWidthOverDeltoids_m: +band((ua[1] + ub[1]) / 2 - 0.03, 0.04, (i) => trunkArms.has(all.dom[i]) && Math.abs(all.v[i][0]) <= Math.abs(ua[0]) + 0.08).toFixed(3), // T pose: cut the arm 8 cm out from the shoulder joint
  hipWidth_m: +band(th[1] - 0.03, 0.05, (i) => legs.has(all.dom[i]) || all.dom[i] === 'pelvis').toFixed(3),
  hipJointHeight_m: +(th[1] - bb.lo[1]).toFixed(3),
};
fs.writeFileSync(path.join(outDir, `${label}-report.json`), JSON.stringify(report, null, 1));
console.log(JSON.stringify({ ...report, jointNames: jointNames.join(' ') }, null, 1));

// renders: body (all meshes), face, hand
const R = path.join(outDir, 'renders');
const colorOf = (m) => (m === bodyKey ? [0.75, 0.73, 0.7] : /eye/i.test(m) ? [0.35, 0.4, 0.55] : [0.45, 0.33, 0.22]);
const mesh = { v: all.v, faces: all.faces };
const fcol = all.meshOf.map(colorOf);
for (const wire of [false, true]) {
  L.writePng(path.join(R, `${label}-body-${wire ? 'wire' : 'shaded'}.png`), L.sheet([0, 90, 180, 35].map((y) => L.render(mesh, L.viewYaw(y), { size: [420, 900], wire, fit: bodyVerts, faceColors: fcol })), 4));
  const hv = [...new Set(headFaces.flat())];
  L.writePng(path.join(R, `${label}-face-${wire ? 'wire' : 'shaded'}.png`), L.sheet([0, 35, 90].map((y) => L.render(mesh, L.viewYaw(y), { size: [600, 700], wire, fit: hv, faceColors: fcol, wireEps: 0.002 })), 3));
  const handMesh = { v: all.v, faces: bodyFaces.filter((f) => f.some((i) => handSet.has(all.dom[i]))) };
  const hvs = [...new Set(handMesh.faces.flat())];
  const wrist = jp(handName); const mid = jp(jointNames.find((n) => /^middle_01_l$/i.test(n)));
  const along = L.norm(L.sub(mid, wrist));
  const c = L.mean(hvs.map((i) => all.v[i]));
  const cov = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (const i of hvs) { const d = L.sub(all.v[i], c); for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) cov[a][b] += d[a] * d[b]; }
  // smallest axis: power iteration on (trace*I - cov)
  const tr = cov[0][0] + cov[1][1] + cov[2][2]; let x = [0.3, 0.5, 0.8];
  for (let k = 0; k < 200; k++) { x = L.norm([0, 1, 2].map((a) => tr * x[a] - L.dot(cov[a], x))); x = L.norm(L.sub(x, L.scl(along, L.dot(x, along)))); }
  L.writePng(path.join(R, `${label}-hand-${wire ? 'wire' : 'shaded'}.png`), L.sheet([L.viewFrom(L.scl(x, -1), along), L.viewFrom(x, along)].map((vw) => L.render(handMesh, vw, { size: [600, 700], wire, fit: hvs, wireEps: 0.002 })), 2));
}
