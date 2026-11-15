// node tail.cjs <in craft.json> <out craft.json> <readings.json>
// Restates mirrored ring bodies of a craft document (the tail's cowls and side fins) as sections
// in metres: per body a profile [[name, fold?], ...] round the ring and per station [z, [x, y] per
// point]; guides from each section's box (inner, outer, top, bottom). Ends, material, paint and
// round are set from the readings; the body's weld is kept.
const fs = require("fs");
const [inp, out, rf] = process.argv.slice(2);
const doc = JSON.parse(fs.readFileSync(inp, "utf8"));
const R = JSON.parse(fs.readFileSync(rf, "utf8"));
const r3 = (v) => Math.round(v * 1000) / 1000;
for (const [name, B] of Object.entries(R.bodies)) {
  const body = doc.bodies.find((b) => b.name === name);
  const sections = B.stations.map(([z, pts]) => ({
    at: z,
    unit: "m",
    ...(B.start ? { start: B.start } : {}),
    points: B.profile.map(([n, fold], i) => ({
      name: n,
      x: r3(pts[i][0]),
      y: r3(pts[i][1]),
      ...(fold ? { fold } : {}),
    })),
  }));
  const box = (f) => sections.map((s) => [s.at, r3(f(s.points))]);
  body.spec = {
    mirror: false,
    sections,
    guides: {
      inner: box((p) => Math.min(...p.map((q) => q.x))),
      outer: box((p) => Math.max(...p.map((q) => q.x))),
      top: box((p) => Math.max(...p.map((q) => q.y))),
      bottom: box((p) => Math.min(...p.map((q) => q.y))),
    },
    rails: [],
    stations: B.stations.map((s) => s[0]).sort((a, b) => a - b),
    split: "fold",
    ...B.set,
  };
  console.log(
    `${name}\n` +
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
}
fs.writeFileSync(out, JSON.stringify(doc));
