// P7.10 face route (development time): the left eye close up, both sexes, in every lid and gaze
// state of EYE_STATES: zone colours (soft light) and paint off (key light), with the state's checks.
// Usage: node eyes.ts <out png> [px per metre]
import { headOf } from "./frame.ts";
import { zoneColour, SKIN } from "./sheet.ts";
import { renderTex } from "../render.ts";
import { sheet } from "../../P7.1/render.ts";
import type { Tile } from "../../P7.1/render.ts";
import {
  eyeball,
  poseLids,
} from "../../../../../../src/core3d/human/head-eye.ts";
import {
  EYE_STATES,
  eyeState,
} from "../../../../../../src/core3d/human/head-template-facts.ts";
type V3 = [number, number, number];

export function eyeScene(
  sex: "female" | "male",
  pose: { blink?: number; yaw?: number; pitch?: number },
) {
  const { m, fr } = headOf(sex);
  const P = poseLids(m.P, m.names, m.eyes, pose);
  const bl = eyeball(m.eyes.L, fr.scale, pose.yaw ?? 0, pose.pitch ?? 0);
  // the right eye mirrors the left (its yaw mirrored too, so both look the same way)
  const br = eyeball(m.eyes.R, fr.scale, pose.yaw ?? 0, pose.pitch ?? 0);
  const n = P.length / 3;
  const all = Float64Array.from([...P, ...bl.P, ...br.P]);
  const T = [
    ...m.T,
    ...bl.T.map((i) => i + n),
    ...br.T.map((i) => i + n + bl.P.length / 3),
  ];
  const zones = [...m.zone, ...bl.zone, ...br.zone];
  return { m, fr, P: all, T, zones };
}

export const EYE_COLOURS = (sex: string): Record<string, V3> => ({
  ...zoneColour(sex),
  iris: [0.27, 0.16, 0.1],
  sclera: [0.86, 0.82, 0.78],
  sclera_back: [0.86, 0.82, 0.78],
  lid: [0.22, 0.14, 0.12],
  lid_l: [0.62, 0.42, 0.36],
  caruncle: [0.72, 0.45, 0.42],
});

if (import.meta.url === `file:///${process.argv[1].replace(/\\/g, "/")}`) {
  const out = process.argv[2];
  const px = Number(process.argv[3] ?? 9000);
  const rows: Tile[][] = [],
    labels: string[][] = [];
  for (const sex of ["female", "male"] as const) {
    for (const mode of ["paint", "key"] as const) {
      const row: Tile[] = [],
        lab: string[] = [];
      for (const [name, pose, view] of EYE_STATES) {
        const s = eyeScene(sex, pose);
        const c = s.m.eyes.L;
        const v = { dir: view, up: [0, 1, 0] as V3 };
        const col = EYE_COLOURS(sex);
        row.push(
          renderTex(
            s.P,
            s.T,
            null,
            null,
            v,
            300,
            220,
            [c[0], c[1] + 0.002, c[2] + 0.01],
            px,
            mode === "paint"
              ? {
                  lighting: "soft",
                  light: 1.05,
                  faceColour: (t) => col[s.zones[t]] ?? SKIN[sex],
                }
              : { lighting: "key" },
          ),
        );
        const st = eyeState(s.m, s.fr, name, pose, view);
        lab.push(
          `${sex} ${name}: ${st.faces} faces, iris ${st.irisShare}, gap ${st.gap}, poke ${st.poke}`,
        );
      }
      rows.push(row);
      labels.push(lab);
    }
  }
  await sheet(
    out,
    rows,
    labels,
    "P7.10 eye: eyeball behind moving lids, left eye; rows: zone colours, paint off; per state the checks (mm2)",
  );
  console.log(out);
}
