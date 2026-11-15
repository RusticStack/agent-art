// P3.2af use run (not product code): the multi-view craft's P3.3n document with the stretch where
// wing and pod meet restated as one body: the pod's sections (metres, from sections.cjs) take in
// the wing root, its roll-over, the lip and the recess under it; the hull's wing ends on the pod's
// inboard edge (the shared rails moved there); the share carries no fillet, run-out or lip. The
// nozzles move to the read centres and the rear lobes follow them.
//   node join.cjs <P3.3n document.json> <sections.json> <out.json> [variant.json]
// variant.json may set: split, share (merged into the share), stations (added), fold_shared.
// Metres; Y up, nose +Z, the craft's left +X.
const fs = require("node:fs");

const [inFile, secFile, outFile, varFile] = process.argv.slice(2);
if (!outFile)
  throw new Error(
    "usage: join.cjs <document.json> <sections.json> <out.json> [variant.json]",
  );
const craft = JSON.parse(fs.readFileSync(inFile, "utf8"));
const S = JSON.parse(fs.readFileSync(secFile, "utf8"));
const V = varFile ? JSON.parse(fs.readFileSync(varFile, "utf8")) : {};
const body = (n) => craft.bodies.find((b) => b.name === n);
const hull = body("hull").spec;
const pod = body("pod").spec;

// the wing proper ends on the pod's inboard edge: its two outer rails over the shared stretch
const zsEdge = Object.keys(S.edge).map(Number);
const lo = Math.min(...zsEdge);
const hi = Math.max(...zsEdge);
const edgeAt = (z) => {
  const ks = zsEdge.slice().sort((a, b) => a - b);
  for (let i = 0; i + 1 < ks.length; i++)
    if (z >= ks[i] - 1e-9 && z <= ks[i + 1] + 1e-9) {
      const t = (z - ks[i]) / (ks[i + 1] - ks[i]);
      const a = S.edge[String(ks[i])];
      const b = S.edge[String(ks[i + 1])];
      return a.map((v, j) => v + (b[j] - v) * t);
    }
  return S.edge[String(ks[0])];
};
for (const [rail, j] of [
  ["wing_top", 1],
  ["wing_bot", 2],
]) {
  const r = hull.rails.find((q) => q.name === rail);
  const keep = r.points.filter((p) => p[2] < lo - 1e-9 || p[2] > hi + 1e-9);
  const zs = [...new Set([...r.points.map((p) => p[2]), ...zsEdge])].filter(
    (z) => z >= lo - 1e-9 && z <= hi + 1e-9,
  );
  const mid = zs.map((z) => {
    const e = edgeAt(z);
    return [e[0], e[j], z];
  });
  r.points = [...keep, ...mid].sort((a, b) => a[2] - b[2]);
  if (V.fold_shared) r.fold = V.fold_shared;
  // the wing's front edge ahead of the stretch: { "<z>": [x of wing_top, x of wing_bot] }
  for (const [z, xs] of Object.entries(V.hull_ahead ?? {})) {
    const p = r.points.find((q) => Math.abs(q[2] - Number(z)) < 1e-9);
    if (p) p[0] = xs[j - 1];
  }
}

// the hull's leading-edge shadow paint starting further forward (it darkened the join's corner)
if (V.hull_shadow_from !== undefined)
  for (const p of hull.paint ?? [])
    if (p.material === "shadow" && p.from === "wing_top" && p.to === "wing_bot")
      p.z = [V.hull_shadow_from, p.z[1]];

// the pod: sections in metres at every read station; one share, no decoration on it
pod.sections = S.sections;
const st = new Set([
  ...pod.stations,
  ...S.sections.map((s) => s.at),
  ...(V.stations ?? []),
]);
pod.stations = [...st].sort((a, b) => a - b);
pod.shares = {
  rail: "wing_top",
  of: "hull",
  from: lo,
  to: hi,
  ...(V.share ?? {}),
};
if (V.split) pod.split = V.split;
// the recess under the lip in shadow, as P3.3n painted it
pod.paint = (pod.paint ?? []).filter((p) => p.from !== "recess_top");
if (V.recess_paint !== false)
  pod.paint.push({
    material: "shadow",
    from: "recess_low",
    to: "lip_under",
    z: [0.5, 2.6],
  });

// nozzles to the read centres; the rear lobes follow
const moved = {};
for (const [n, c] of Object.entries(S.nozzles)) {
  const sp = body(n).spec;
  const pts = sp.rails.map((r) => r.points[0]);
  const cx = pts.reduce((s, p) => s + p[0], 0) / pts.length;
  const cy = pts.reduce((s, p) => s + p[1], 0) / pts.length;
  const dx = c[0] - cx;
  const dy = c[1] - cy;
  for (const r of sp.rails)
    r.points = r.points.map((p) => [
      Math.round((p[0] + dx) * 1000) / 1000,
      Math.round((p[1] + dy) * 1000) / 1000,
      p[2],
    ]);
  moved[n] = [Math.round(dx * 1000) / 1000, Math.round(dy * 1000) / 1000];
}
const lobes = pod.ends.rear.lobes;
if (lobes)
  Object.values(S.nozzles).forEach((c, i) => {
    if (lobes[i]) lobes[i].centre = c;
  });
fs.writeFileSync(outFile, JSON.stringify(craft, null, 1));
console.log(
  `joined: share ${JSON.stringify(pod.shares)}; ${pod.sections.length} sections, ${pod.stations.length} stations; nozzles moved ${JSON.stringify(moved)}; lobes ${JSON.stringify(lobes)}`,
);
