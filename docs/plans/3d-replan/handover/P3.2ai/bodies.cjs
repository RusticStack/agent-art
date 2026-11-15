// node bodies.cjs <in craft.json> <out craft.json> <readings.cjs|json>
// States bodies of a craft document from read sections in metres, adding a body that is not there
// and replacing the spec of one that is. Per body: a profile [[name, fold?], ...] and per station
// [z, [[x, y] per point]]. A centre body (`centre: true`) is a half section from the top centre
// (x 0) round to the bottom centre (x 0), mirrored by the body; its guides are half width, top
// and bottom. A ring body (a closed loop off the centre line, copied to the other side with the
// body's `mirror`) gets inner, outer, top and bottom guides. `set` adds ends, material, paint,
// round and the like to the spec; `body` adds body fields (weld, mirror). `remove` drops bodies by
// name; `edit` is a function (doc) => void for changes the tables do not cover.
// Metres; Y up, nose +Z, the craft's left +X.
const fs = require("fs");
const path = require("path");
const [inp, out, rf] = process.argv.slice(2);
const doc = JSON.parse(fs.readFileSync(inp, "utf8"));
const R = rf.endsWith(".json")
  ? JSON.parse(fs.readFileSync(rf, "utf8"))
  : require(path.resolve(rf));
const r3 = (v) => Math.round(v * 1000) / 1000;
for (const name of R.remove ?? []) {
  const i = doc.bodies.findIndex((b) => b.name === name);
  if (i >= 0) doc.bodies.splice(i, 1);
}
for (const [name, B] of Object.entries(R.bodies ?? {})) {
  let body = doc.bodies.find((b) => b.name === name);
  if (!body) {
    body = { name, kind: "rails" };
    doc.bodies.push(body);
  }
  Object.assign(body, B.body ?? {});
  const sections = B.stations.map(([z, pts]) => ({
    at: z,
    unit: "m",
    points: B.profile.map(([n, fold], i) => ({
      name: n,
      x: r3(pts[i][0]),
      y: r3(pts[i][1]),
      ...(fold ? { fold } : {}),
    })),
  }));
  const box = (f) => sections.map((s) => [s.at, r3(f(s.points))]);
  const xs = (p) => p.map((q) => q.x);
  const ys = (p) => p.map((q) => q.y);
  const guides = B.centre
    ? {
        half_width: box((p) => Math.max(...xs(p))),
        top: box((p) => Math.max(...ys(p))),
        bottom: box((p) => Math.min(...ys(p))),
      }
    : {
        inner: box((p) => Math.min(...xs(p))),
        outer: box((p) => Math.max(...xs(p))),
        top: box((p) => Math.max(...ys(p))),
        bottom: box((p) => Math.min(...ys(p))),
      };
  body.spec = {
    ...(B.centre ? {} : { mirror: false }),
    sections,
    guides,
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
if (typeof R.edit === "function") R.edit(doc);
fs.writeFileSync(out, JSON.stringify(doc));
