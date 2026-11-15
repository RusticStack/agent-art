// node canopy.cjs <in craft.json> <out craft.json> <readings.json>
// Replaces the `canopy` body of a craft document by a rails body of its own: one section in metres
// per read station (a half section from the top centre round to a buried point under the sill,
// mirrored), glass material, the frame and hood painted as bands between rails, welded into the hull.
// readings.json (the package's readings, metres): {
//   "profile": [[u, v, name, fold?], ...]   the section's shape, u across (1 = the sill's half width),
//                                           v up (0 = sill, 1 = top), top centre first
//   "stations": [[z, top_y, sill_y, sill_half_width], ...]
//   "bury": 0.12,                           the hidden centre point this far under the sill
//   "ends": {...}, "paint": [...], "weld": 0.05, "material": "canopy_glass",
//   "overrides": { "<z>": { "<point name>": [x, y] } }   points read on their own at a station
// }
const fs = require("fs");
const [inp, out, rf] = process.argv.slice(2);
const doc = JSON.parse(fs.readFileSync(inp, "utf8"));
const R = JSON.parse(fs.readFileSync(rf, "utf8"));
const r3 = (v) => Math.round(v * 1000) / 1000;
const sections = R.stations.map(([z, top, sill, w]) => {
  const ov = R.overrides?.[String(z)] ?? {};
  const pts = R.profile.map(([u, v, name, fold]) => {
    const [x, y] = ov[name] ?? [u * w, sill + v * (top - sill)];
    return { name, x: r3(x), y: r3(y), ...(fold ? { fold } : {}) };
  });
  pts.push({ name: "c_under", x: 0, y: r3(sill - (R.bury ?? 0.12)) });
  return { at: z, unit: "m", points: pts };
});
const box = (f) => sections.map((s) => [s.at, r3(f(s.points))]);
const spec = {
  sections,
  guides: {
    half_width: box((p) => Math.max(...p.map((q) => q.x))),
    top: box((p) => Math.max(...p.map((q) => q.y))),
    bottom: box((p) => Math.min(...p.map((q) => q.y))),
  },
  rails: [],
  stations: R.stations.map((s) => s[0]).sort((a, b) => a - b),
  ends: R.ends ?? { front: "round", rear: "round" },
  split: R.split ?? "fold",
  material: R.material ?? "canopy_glass",
  paint: R.paint ?? [],
};
const i = doc.bodies.findIndex((b) => b.name === "canopy");
doc.bodies[i] = {
  name: "canopy",
  kind: "rails",
  weld: { into: "hull", depth: R.weld ?? 0.05 },
  spec,
};
if (R.others)
  for (const [k, v] of Object.entries(R.others)) {
    const b = doc.bodies.find((q) => q.name === k);
    if (v === null) doc.bodies = doc.bodies.filter((q) => q.name !== k);
    else Object.assign(b.spec, v);
  }
fs.writeFileSync(out, JSON.stringify(doc));
console.log(
  sections
    .map(
      (s) =>
        `${s.at}\t` +
        s.points
          .map((p) => `${p.name} ${p.x.toFixed(2)} ${p.y.toFixed(2)}`)
          .join("; "),
    )
    .join("\n"),
);
