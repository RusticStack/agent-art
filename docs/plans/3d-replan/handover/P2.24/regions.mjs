// P2.24: what a saved mesh holds of one statement. For each region whose op is the given id:
// its faces, bounds in metres, and the gap from its vertices to the nearest vertex of any other
// statement (sampled along the statement's length, so a part standing in free air shows).
//   node docs/plans/3d-replan/handover/P2.24/regions.mjs <weapon.json> <op> [slices]
import fs from "node:fs";

const [file, op, slicesArg = "12"] = process.argv.slice(2);
const m = JSON.parse(fs.readFileSync(file, "utf8"));
const P = m.positions;
const regs = m.regions;
const tri = m.triangles;
const mine = new Set();
const names = new Set();
regs.forEach((r, k) => {
  if (r.op === op) {
    mine.add(k);
    names.add(r.name);
  }
});
const own = new Set();
const other = new Set();
for (let t = 0; t < m.region.length; t++)
  for (let c = 0; c < 3; c++)
    (mine.has(m.region[t]) ? own : other).add(tri[3 * t + c]);
for (const v of own) other.delete(v);
console.log(
  `${op}: ${names.size} faces (${[...names].slice(0, 8).join(", ")})`,
);
const lo = [1e9, 1e9, 1e9];
const hi = [-1e9, -1e9, -1e9];
for (const v of own)
  for (let a = 0; a < 3; a++) {
    lo[a] = Math.min(lo[a], P[3 * v + a]);
    hi[a] = Math.max(hi[a], P[3 * v + a]);
  }
const f = (x) => x.toFixed(4);
console.log(
  `bounds x ${f(lo[0])}..${f(hi[0])} y ${f(lo[1])}..${f(hi[1])} z ${f(lo[2])}..${f(hi[2])} m`,
);
// grid of the other vertices
const G = 0.004;
const key = (x, y, z) =>
  `${Math.floor(x / G)},${Math.floor(y / G)},${Math.floor(z / G)}`;
const grid = new Map();
for (const v of other) {
  const k = key(P[3 * v], P[3 * v + 1], P[3 * v + 2]);
  (grid.get(k) ?? grid.set(k, []).get(k)).push(v);
}
const near = (x, y, z) => {
  let best = Infinity;
  const [i, j, l] = [Math.floor(x / G), Math.floor(y / G), Math.floor(z / G)];
  for (let r = 1; r <= 6 && best > (r - 1) * G; r++)
    for (let a = i - r; a <= i + r; a++)
      for (let b = j - r; b <= j + r; b++)
        for (let c = l - r; c <= l + r; c++)
          for (const v of grid.get(`${a},${b},${c}`) ?? []) {
            const d = Math.hypot(
              P[3 * v] - x,
              P[3 * v + 1] - y,
              P[3 * v + 2] - z,
            );
            if (d < best) best = d;
          }
  return best;
};
// slices along the longest axis: per slice the cable's centre and its smallest gap
const ax = [0, 1, 2].sort((a, b) => hi[b] - lo[b] - (hi[a] - lo[a]))[0];
const n = Number(slicesArg);
const sl = Array.from({ length: n }, () => ({
  c: [0, 0, 0],
  k: 0,
  gap: Infinity,
  lo: 1e9,
  hi: -1e9,
}));
for (const v of own) {
  const s = Math.min(
    n - 1,
    Math.floor(((P[3 * v + ax] - lo[ax]) / (hi[ax] - lo[ax] + 1e-12)) * n),
  );
  const q = sl[s];
  for (let a = 0; a < 3; a++) q.c[a] += P[3 * v + a];
  q.k++;
  q.gap = Math.min(q.gap, near(P[3 * v], P[3 * v + 1], P[3 * v + 2]));
}
for (const [k, q] of sl.entries())
  if (q.k)
    console.log(
      `slice ${k}: centre (${q.c.map((x) => f(x / q.k)).join(", ")}) m, nearest other statement ${q.gap === Infinity ? "> 24 mm" : (q.gap * 1000).toFixed(1) + " mm"}`,
    );
