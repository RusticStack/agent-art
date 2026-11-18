// P7.13b probe: per loft of a style, self-crossings and volume inside the body.
// Usage: node probe-loft.ts <style> [female|male]
import { loadBase } from "../../../../../src/core3d/human/base.ts";
import { loadMesh } from "../../../../../src/core3d/backends/mesh.ts";
import { crossings } from "../../../../../src/core3d/rig/measure.ts";
import {
  scalpFrame,
  scalpGround,
  capThickness,
  loftsOf,
  loftPiece,
  HAIR_STYLES,
  type CapPart,
  type LoftsPart,
} from "../../../../../src/core3d/human/hair/index.ts";

const [name = "shoulder_loose", sex = "female"] = process.argv.slice(2);
const f = loadBase(sex as "female" | "male");
const lib = await loadMesh();
const st = HAIR_STYLES[name];
const fr = scalpFrame(f, st.hairline ?? {});
const cap = st.parts.find((p) => p.part === "cap") as CapPart;
const g = scalpGround(fr, (u, v) => capThickness(cap, u, v));
const body = lib.solid(
  f.positions,
  f.triangles,
  new Uint32Array(f.triangles.length / 3),
);
st.parts.forEach((p, k) => {
  if (p.part !== "lofts") return;
  const rows = [p as LoftsPart];
  if ((p as LoftsPart).mirror !== false)
    rows.push({
      ...(p as LoftsPart),
      from: [-p.from[0], p.from[1]],
      to: [-p.to[0], p.to[1]],
      turn: -((p as LoftsPart).turn ?? 0),
    });
  rows.forEach((row, side) =>
    loftsOf(row).forEach((c, i) => {
      const r = loftPiece(
        g,
        c,
        (q) => {
          const [u, v] = fr.uvOf(q);
          return capThickness(cap, u, v);
        },
        1 + i * 13,
      );
      const P = Float64Array.from(r.piece.positions);
      const T = Uint32Array.from(r.piece.triangles);
      const cr = crossings(P, T);
      const s = lib.solid(P, T, new Uint32Array(T.length / 3));
      const inside = lib.volume(lib.boolean(s, body, "intersection")) * 1e6;
      // which rings the crossing triangles touch (12 per segment)
      const segs = [...cr.triangles].map((t) => Math.floor(t / 12));
      console.log(
        `part ${k}${side ? " mirrored" : ""} loft ${i} at [${c.at.map((x) => x.toFixed(2))}]: crossings ${cr.count} (segments ${[...new Set(segs)].join(",")}), inside ${inside.toFixed(3)} cm3`,
      );
    }),
  );
});
