// P7.10 face route (development time): the template head, five views, both sexes: paint off (key
// light), raking, wire, and zone colours with the eyeballs and stand-in brow bars (thin geometry
// where the real route paints). Usage: node sheet.ts <out png> [px per metre]
import { headOf } from "./frame.ts";
import { eyeScene, EYE_COLOURS } from "./eyes.ts";
import { renderTex } from "../render.ts";
import { sheet, viewAt } from "../../P7.1/render.ts";
import type { Tile } from "../../P7.1/render.ts";
import type { TemplateMesh } from "../../../../../../src/core3d/human/head-fit.ts";
type V3 = [number, number, number];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scl = (a: V3, s: number): V3 => [a[0] * s, a[1] * s, a[2] * s];
const cross = (a: V3, b: V3): V3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm = (a: V3): V3 => scl(a, 1 / (Math.hypot(...a) || 1));

export const SKIN: Record<string, V3> = {
  female: [0.9, 0.6, 0.5],
  male: [0.93, 0.72, 0.62],
};
export function zoneColour(sex: string): Record<string, V3> {
  const s = SKIN[sex];
  return {
    nostril: [s[0] * 0.62, s[1] * 0.55, s[2] * 0.52],
    lip_u: [s[0] * 0.8, s[1] * 0.62, s[2] * 0.64],
    lip_l: [s[0] * 0.88, s[1] * 0.72, s[2] * 0.74],
    lid: [s[0] * 0.55, s[1] * 0.45, s[2] * 0.42],
    eye: [0.8, 0.76, 0.73],
    iris: [0.16, 0.1, 0.08],
    brow: [0.2, 0.14, 0.13],
    lash: [0.17, 0.11, 0.1],
    mouth: [0.3, 0.12, 0.12],
  };
}

/** Paint stand-ins as thin geometry: none now (the brow is a band of the template, the eye is eyeball and lids); kept for the old sheets. */
export function decals(
  m: TemplateMesh,
  on = false,
): {
  P: number[];
  T: number[];
  zone: string[];
} {
  const P: number[] = [],
    T: number[] = [],
    zone: string[] = [];
  const at = (n: string): V3 => {
    const i = m.names.indexOf(n);
    return [m.P[i * 3], m.P[i * 3 + 1], m.P[i * 3 + 2]];
  };
  const base = m.P.length / 3;
  const push = (pts: V3[], z: string, n: V3) => {
    const b = base + P.length / 3;
    for (const p of pts) P.push(...p);
    // wound to face along n
    const fl = dot(cross(sub(pts[1], pts[0]), sub(pts[2], pts[0])), n) < 0;
    for (let i = 1; i + 1 < pts.length; i++)
      (fl ? T.push(b, b + i + 1, b + i) : T.push(b, b + i, b + i + 1),
        zone.push(z));
  };
  for (const side of on ? ["", "R."] : []) {
    const q = (n: string) => at(n.startsWith("m_") ? n : side + n);
    const outw = (a: V3, b: V3, c: V3): V3 => {
      let n = norm(cross(sub(b, a), sub(c, a)));
      if (n[2] < 0) n = scl(n, -1);
      return n;
    };
    const bi = q("b_in"),
      bm = q("b_mid"),
      bo = q("b_out"),
      f1 = q("f1"),
      f2 = q("f2");
    const n1 = outw(bi, bm, f1),
      n2 = outw(bm, bo, f1);
    const lift = (p: V3, n: V3) => add(p, scl(n, 0.0006));
    const up1 = norm(sub(f1, add(scl(bi, 0.5), scl(bm, 0.5)))),
      up2 = norm(
        sub(add(scl(f1, 0.5), scl(f2, 0.5)), add(scl(bm, 0.5), scl(bo, 0.5))),
      );
    const a0 = add(bi, scl(sub(bm, bi), 0.05)),
      a1 = bm,
      a2 = add(bm, scl(sub(bo, bm), 0.85));
    push(
      [
        lift(a0, n1),
        lift(a1, n1),
        lift(add(a1, scl(up1, 0.005)), n1),
        lift(add(a0, scl(up1, 0.005)), n1),
      ],
      "brow",
      n1,
    );
    push(
      [
        lift(a1, n2),
        lift(a2, n2),
        lift(add(a2, scl(up2, 0.004)), n2),
        lift(add(a1, scl(up2, 0.005)), n2),
      ],
      "brow",
      n2,
    );
  }
  return { P, T, zone };
}

export const VIEWS: Record<string, [number, number]> = {
  front: [0, 0],
  "3/4": [35, 6],
  profile: [90, 0],
  back: [180, 0],
  top: [0, 89],
  under: [15, -50],
};

if (import.meta.url === `file:///${process.argv[1].replace(/\\/g, "/")}`) {
  const out = process.argv[2];
  const px = Number(process.argv[3] ?? 2100);
  const rows: Tile[][] = [],
    labels: string[][] = [];
  for (const sex of ["female", "male"] as const) {
    const { m, fr } = headOf(sex);
    const s = eyeScene(sex, {});
    const d = decals(m);
    const nS = s.P.length / 3;
    const P = Float64Array.from([...s.P, ...d.P]),
      T = [...s.T, ...d.T.map((i) => i - m.P.length / 3 + nS)],
      zones = [...s.zones, ...d.zone];
    const col = EYE_COLOURS(sex);
    const skin = SKIN[sex];
    const c: V3 = [
      0,
      fr.eye[1] - 0.025 * fr.scale,
      fr.eye[2] - 0.075 * fr.scale,
    ];
    const w = 560,
      h = 640;
    for (const [mode, lab] of [
      ["key", "paint off"],
      ["raking", "raking"],
      ["wire", "wire"],
      ["paint", "zone colours"],
    ] as const) {
      rows.push(
        Object.entries(VIEWS).map(([, [a, e]]) =>
          mode === "paint"
            ? renderTex(P, T, null, null, viewAt(a, e), w, h, c, px, {
                lighting: "soft",
                light: 1.05,
                faceColour: (t) => col[zones[t]] ?? skin,
              })
            : renderTex(s.P, s.T, null, null, viewAt(a, e), w, h, c, px, {
                lighting: mode === "wire" ? "soft" : mode,
                wire: mode === "wire",
              }),
        ),
      );
      labels.push(Object.keys(VIEWS).map((v) => `${sex} ${lab} ${v}`));
    }
    console.log(sex, m.lines.join(" / "));
  }
  await sheet(
    out,
    rows,
    labels,
    "P7.10 face route: stated head template on S with eyeballs and the stated ear; rows: paint off (key), raking, wire, zone colours",
  );
  console.log(out);
}
