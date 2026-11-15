// P3.2ae use run (not product code): restate the multi-view craft's pod from sections in metres.
//   node pod.cjs <craft.json> <sections.json> <out.json> [variant.json]
// sections.json: names, guides (inner, outer, top, bottom as [[z, value]]), stations, soft, and
// sections [{ at, points: [[x, y], ...] in the order of names }]. Each point is turned into u, v
// inside the guides at its station (the same linear reading the rails body makes), so the body
// passes through the stated metres at every section station. The variant may set: rounds (the
// pod's rail rounds), shares (merged over the pod's share), ends (merged per end), forms, keepForms.
// Only the body named "pod" changes. Metres; Y up, nose +Z, the craft's left +X.
const fs = require("node:fs");

const [craftFile, secFile, outFile, varFile] = process.argv.slice(2);
if (!outFile)
  throw new Error(
    "usage: pod.cjs <craft.json> <sections.json> <out.json> [variant.json]",
  );
const craft = JSON.parse(fs.readFileSync(craftFile, "utf8"));
const S = JSON.parse(fs.readFileSync(secFile, "utf8"));
const V = varFile ? JSON.parse(fs.readFileSync(varFile, "utf8")) : {};

const lerp = (tab, z) => {
  if (z <= tab[0][0]) return tab[0][1];
  const n = tab.length - 1;
  if (z >= tab[n][0]) return tab[n][1];
  for (let i = 1; i <= n; i++)
    if (z <= tab[i][0]) {
      const [z0, v0] = tab[i - 1];
      const [z1, v1] = tab[i];
      return v0 + ((v1 - v0) * (z - z0)) / (z1 - z0);
    }
  return tab[n][1];
};
const r4 = (v) => Math.round(v * 1e4) / 1e4;
const g = { ...S.guides, ...(V.guides ?? {}) };
const secs = V.sections ?? S.sections;
const soft = new Set(V.soft ?? S.soft ?? []);
const sections = secs.map((s) => {
  const x0 = lerp(g.inner, s.at),
    w = lerp(g.outer, s.at) - x0;
  const y0 = lerp(g.bottom, s.at),
    h = lerp(g.top, s.at) - y0;
  if (s.points.length !== S.names.length)
    throw new Error(
      `section at ${s.at}: ${s.points.length} points for ${S.names.length} names`,
    );
  return {
    at: s.at,
    points: s.points.map(([x, y], i) => ({
      name: S.names[i],
      u: r4((x - x0) / w),
      v: r4((y - y0) / h),
      ...(soft.has(S.names[i]) ? { fold: "soft" } : {}),
    })),
  };
});
const pod = craft.bodies.find((b) => b.name === "pod").spec;
pod.guides = g;
pod.sections = sections;
pod.stations = V.stations ?? S.stations;
pod.rails = V.rounds ?? [];
if (V.round !== undefined) pod.round = V.round;
if (V.shares) pod.shares = { ...pod.shares, ...V.shares };
for (const k of V.dropShare ?? []) delete pod.shares[k];
if (V.ends)
  for (const e of Object.keys(V.ends))
    pod.ends[e] = { ...pod.ends[e], ...V.ends[e] };
for (const e of Object.keys(V.dropEnd ?? {}))
  for (const k of V.dropEnd[e]) delete pod.ends[e][k];
if (V.forms) pod.forms = V.forms;
if (V.paint) pod.paint = V.paint;
fs.writeFileSync(outFile, JSON.stringify(craft, null, 1));
for (const s of sections)
  console.log(
    `z ${s.at}: u ${Math.min(...s.points.map((p) => p.u)).toFixed(2)}..${Math.max(...s.points.map((p) => p.u)).toFixed(2)}, v ${Math.min(...s.points.map((p) => p.v)).toFixed(2)}..${Math.max(...s.points.map((p) => p.v)).toFixed(2)}`,
  );
