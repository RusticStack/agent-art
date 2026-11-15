// node hull.cjs <in craft.json> <out craft.json> <readings.cjs>
// Restates the hull body as sections in metres at every hull station: each rail's (x, y) at the station
// from the input document (a rail outside its own points takes its `with` partner's point), then the
// readings module's `apply(table, z)` changes or adds points; emitted as `sections` (unit m) with guides
// from the section's box, the `with` statements kept as rails entries with only `with`.
const fs = require("fs"),
  path = require("path");
const [inp, out, rmod] = process.argv.slice(2);
const doc = JSON.parse(fs.readFileSync(inp, "utf8"));
const R = require(path.resolve(rmod));
const hull = doc.bodies.find((b) => b.name === "hull");
const s = hull.spec;
const rails = s.rails;
const at = (r, z) => {
  const p = r.points;
  if (!p) return null;
  const zs = p.map((q) => q[2]);
  const lo = Math.min(...zs),
    hi = Math.max(...zs);
  if (z < lo - 1e-9 || z > hi + 1e-9) return null;
  for (let i = 0; i + 1 < p.length; i++) {
    const a = p[i],
      b = p[i + 1];
    const z0 = Math.min(a[2], b[2]),
      z1 = Math.max(a[2], b[2]);
    if (z >= z0 - 1e-9 && z <= z1 + 1e-9) {
      const t = Math.abs(b[2] - a[2]) < 1e-12 ? 0 : (z - a[2]) / (b[2] - a[2]);
      return [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])];
    }
  }
  return null;
};
const byName = Object.fromEntries(rails.map((r) => [r.name, r]));
const pt = (name, z) => {
  const r = byName[name];
  const v = at(r, z);
  if (v) return v;
  for (const w of r.with ?? [])
    if (z >= w.from - 1e-9 && z <= w.to + 1e-9) return pt(w.rail, z);
  throw new Error(`no point for ${name} at ${z}`);
};
const stations = R.stations ?? s.stations;
const order = R.order ?? rails.map((r) => r.name);
const sections = [];
const hw = [],
  top = [],
  bot = [];
const table = [];
for (const z of stations) {
  const T = {};
  for (const r of rails) {
    try {
      T[r.name] = pt(r.name, z);
    } catch {
      /* added by the readings */
    }
  }
  R.apply(T, z);
  const pts = order.map((n) => {
    if (!T[n]) throw new Error(`readings left ${n} empty at z ${z}`);
    const [x, y] = T[n];
    const r = byName[n];
    const fold = R.fold?.[n] ?? r?.fold;
    return {
      name: n,
      x: Math.round(x * 1000) / 1000,
      y: Math.round(y * 1000) / 1000,
      ...(fold ? { fold } : {}),
    };
  });
  table.push([z, pts]);
  const X = Math.max(...pts.map((p) => p.x)),
    Y1 = Math.max(...pts.map((p) => p.y)),
    Y0 = Math.min(...pts.map((p) => p.y));
  hw.push([z, Math.round(X * 1000) / 1000]);
  top.push([z, Math.round(Y1 * 1000) / 1000]);
  bot.push([z, Math.round(Y0 * 1000) / 1000]);
  sections.push({ at: z, unit: "m", points: pts });
}
const withRails =
  R.with ??
  rails.filter((r) => r.with).map((r) => ({ name: r.name, with: r.with }));
const spec = {
  ...s,
  sections,
  guides: { half_width: hw, top, bottom: bot },
  rails: withRails,
  stations,
};
for (const k of R.drop ?? []) delete spec[k];
Object.assign(spec, R.set ?? {});
hull.spec = spec;
if (R.others) R.others(doc);
fs.writeFileSync(out, JSON.stringify(doc));
// the section table, numbers only
const tf = out.replace(/\.json$/, ".table.txt");
fs.writeFileSync(
  tf,
  table
    .map(
      ([z, p]) =>
        `${z}\t` +
        p
          .map((q) => `${q.name} ${q.x.toFixed(2)} ${q.y.toFixed(2)}`)
          .join("; "),
    )
    .join("\n"),
);
console.log(
  `hull restated at ${stations.length} stations, ${order.length} points each -> ${out}`,
);
