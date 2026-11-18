// P7.13 probe: corner-angle sums of the hair vertices past the hairline (where teeth stand).
// Usage: node probe-angles.ts <style> [female|male]
import { loadBase } from "../../../../../src/core3d/human/base.ts";
import { buildHair } from "../../../../../src/core3d/human/hair/build.ts";
import {
  HAIR_STYLES,
  BEARDS,
} from "../../../../../src/core3d/human/hair/styles.ts";
import { loadMesh } from "../../../../../src/core3d/backends/mesh.ts";

const lib = await loadMesh();
const ALL = { ...HAIR_STYLES, ...BEARDS };
const [name = "crop", sex = "female"] = process.argv.slice(2);
const f = loadBase(sex as "female" | "male");
const h = await buildHair(ALL[name], f, { lib });
const P = h.positions,
  T = h.triangles;
const key = new Map<string, number>();
const weld: number[] = [];
const pos: number[][] = [];
for (let v = 0; v < P.length / 3; v++) {
  const k = [0, 1, 2].map((i) => Math.round(P[v * 3 + i] * 1e6)).join(",");
  let w = key.get(k);
  if (w === undefined) {
    w = pos.length;
    key.set(k, w);
    pos.push([P[v * 3], P[v * 3 + 1], P[v * 3 + 2]]);
  }
  weld.push(w);
}
const ang = new Float64Array(pos.length);
for (let t = 0; t < T.length; t += 3) {
  const ids = [weld[T[t]], weld[T[t + 1]], weld[T[t + 2]]];
  for (let k = 0; k < 3; k++) {
    const o = pos[ids[k]],
      p = pos[ids[(k + 1) % 3]],
      q = pos[ids[(k + 2) % 3]];
    const u = p.map((x, i) => x - o[i]),
      w = q.map((x, i) => x - o[i]);
    const lu = Math.hypot(...u),
      lw = Math.hypot(...w);
    if (lu < 1e-12 || lw < 1e-12) continue;
    ang[ids[k]] += Math.acos(
      Math.max(
        -1,
        Math.min(1, (u[0] * w[0] + u[1] * w[1] + u[2] * w[2]) / (lu * lw)),
      ),
    );
  }
}
const hist = new Map<number, number>();
for (let v = 0; v < pos.length; v++) {
  const [u, vv] = h.frame.uvOf(pos[v] as [number, number, number]);
  if (vv < 0.97 || h.kind === "beard") continue;
  const b = Math.floor((ang[v] * 180) / Math.PI / 30) * 30;
  hist.set(b, (hist.get(b) ?? 0) + 1);
  if ((ang[v] * 180) / Math.PI < 260)
    console.log(
      `u ${u.toFixed(0)} v ${vv.toFixed(2)} sum ${((ang[v] * 180) / Math.PI).toFixed(0)}`,
    );
}
console.log(
  [...hist]
    .sort((a, b) => a[0] - b[0])
    .map(([b, n]) => `${b}:${n}`)
    .join(" "),
);
