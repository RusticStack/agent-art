// P7.13 probe: which beard part covers the mouth (a ray from the front at the mouth landmark).
// Usage: node probe-mouth.ts [beard] [female|male]
import { loadBase } from "../../../../../src/core3d/human/base.ts";
import { buildHair } from "../../../../../src/core3d/human/hair/build.ts";
import { BEARDS } from "../../../../../src/core3d/human/hair/styles.ts";
import { loadMesh } from "../../../../../src/core3d/backends/mesh.ts";
import { rayTri, type V3 } from "../../../../../src/core3d/human/hair/vec.ts";

const lib = await loadMesh();
const [name = "full_beard", sex = "female"] = process.argv.slice(2);
const f = loadBase(sex as "female" | "male");
const st = BEARDS[name];
for (let k = 0; k < st.parts.length; k++) {
  const parts = st.parts.filter((p, i) => i === k || p.part === "patch");
  const h = await buildHair({ ...st, parts, name: `${name}-${k}` }, f, { lib });
  const m = h.frame.marks.mouth;
  const P = h.positions,
    T = h.triangles;
  let hit = -1;
  for (let t = 0; t < T.length; t += 3) {
    const v = (i: number): V3 => [
      P[T[i] * 3],
      P[T[i] * 3 + 1],
      P[T[i] * 3 + 2],
    ];
    const s = rayTri(
      [m[0], m[1], m[2] + 0.2],
      [0, 0, -1],
      v(t),
      v(t + 1),
      v(t + 2),
    );
    if (s > 0 && s < 0.5) hit = s;
  }
  console.log(
    `part ${k} (${st.parts[k].part}): ${hit > 0 ? `hit at ${(0.2 - hit) * 1000} mm in front of the mouth` : "clear"}`,
  );
}
