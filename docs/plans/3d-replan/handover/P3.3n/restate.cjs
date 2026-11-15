// P3.3n use run (not product code): the multi-view craft's P3.2ae round 3 document with only the
// P3.3n statements added on the pod: a lip where the wing meets it, two lobes on its rear wrapping
// the nozzles, a thin flush rim on a smaller mouth, cells split along the diagonal that folds least.
//   node restate.cjs <P3.2ae document.json> <out.json> [variant.json]
// variant.json may override: lip, lobes, lobe_blend, rim, inset, split (merged as given).
// Metres; Y up, nose +Z, the craft's left +X.
const fs = require("node:fs");

const [inFile, outFile, varFile] = process.argv.slice(2);
if (!outFile)
  throw new Error(
    "usage: restate.cjs <document.json> <out.json> [variant.json]",
  );
const craft = JSON.parse(fs.readFileSync(inFile, "utf8"));
const V = varFile ? JSON.parse(fs.readFileSync(varFile, "utf8")) : {};
const pod = craft.bodies.find((b) => b.name === "pod").spec;
const nozzle = (n) => {
  const pts = craft.bodies
    .find((b) => b.name === n)
    .spec.rails.map((r) => r.points[0]);
  const cx = pts.reduce((s, p) => s + p[0], 0) / pts.length;
  const cy = pts.reduce((s, p) => s + p[1], 0) / pts.length;
  const r = Math.max(...pts.map((p) => Math.hypot(p[0] - cx, p[1] - cy)));
  return { cx, cy, r };
};
// the join: the wing's edge runs on along the pod's inner side as a lip over a dark recess
pod.shares.lip = V.lip ?? {
  overhang: 0.15,
  radius: 0.09,
  recess: 0.2,
  facets: 3,
  length: 1.2,
  // the pod's rear end is 0.2 m past the shared stretch: no room for a lip there
  at: "front",
  material: "shadow",
};
// the rear: one lobe round each nozzle; the nozzles stand 0.017 m apart, too close for a mouth each,
// so the lobed face is one closed face the nozzles come out of
const lobes =
  V.lobes ??
  ["nozzle_in", "nozzle_out"].map((n) => {
    const z = nozzle(n);
    return {
      centre: [Math.round(z.cx * 1000) / 1000, Math.round(z.cy * 1000) / 1000],
      radius: Math.round((z.r + 0.075) * 1000) / 1000,
    };
  });
const rear = { ...pod.ends.rear };
delete rear.inset;
delete rear.recess;
pod.ends.rear = { ...rear, lobes, lobe_blend: V.lobe_blend ?? 0.6 };
pod.paint = (pod.paint ?? []).filter(
  (p) => !(p.end === "rear" && (p.part === "recess" || p.part === "cap")),
);
pod.paint.push({ material: "machinery", end: "rear", part: "cap" });
if (lobes.some((l) => l.depth))
  pod.paint.push({ material: "machinery", end: "rear", part: "lobe" });
// the mouth: one thin flush rim in place of the proud lip, the mouth smaller on the face
const front = { ...pod.ends.front };
delete front.lip;
if (front.round)
  front.round = { width: front.round.width, facets: front.round.facets };
front.inset = V.inset ?? 0.09;
front.rim = V.rim ?? { width: 0.04, flush: true, material: "brass" };
pod.ends.front = front;
pod.paint = pod.paint.filter((p) => !(p.end === "front" && p.part === "lip"));
// the facets between stations, on the pod and on the hull it joins
pod.split = V.split ?? "fold";
craft.bodies.find((b) => b.name === "hull").spec.split = V.split ?? "fold";
fs.writeFileSync(outFile, JSON.stringify(craft, null, 1));
console.log(
  `pod restated: lip ${JSON.stringify(pod.shares.lip)}; lobes ${JSON.stringify(lobes)}; front ${JSON.stringify(front)}; split ${pod.split}`,
);
