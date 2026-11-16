// P7.6 probe (development time): how far the built hair stands off the scalp, by zone.
import { loadBase } from "../../../../../src/core3d/human/base.ts";
import { buildHair } from "../../../../../src/core3d/human/hair/build.ts";
import { HAIR_STYLES } from "../../../../../src/core3d/human/hair/styles.ts";
const name = process.argv[2] ?? "crop";
for (const sex of ["female", "male"] as const) {
  const f = loadBase(sex);
  const h = await buildHair(HAIR_STYLES[name], f);
  const fr = h.frame;
  const zones: Record<string, number[]> = {};
  for (let i = 0; i < h.positions.length / 3; i++) {
    const p: [number, number, number] = [h.positions[i * 3], h.positions[i * 3 + 1], h.positions[i * 3 + 2]];
    const d: [number, number, number] = [p[0] - fr.centre[0], p[1] - fr.centre[1], p[2] - fr.centre[2]];
    const r = Math.hypot(...d);
    const hit = fr.ray(d);
    const [u, v] = fr.uvOf(p);
    const zone = `${Math.abs(u) < 45 ? "front" : Math.abs(u) < 135 ? "side" : "back"} v${v < 0.5 ? "<.5" : v < 0.9 ? "<.9" : ">=.9"}`;
    (zones[zone] ??= []).push((r - hit.r) * 1000);
  }
  console.log(sex, h.facts.triangles, h.facts.volume_cm3);
  for (const [z, l] of Object.entries(zones).sort()) {
    l.sort((a, b) => a - b);
    console.log(" ", z, l.length, "max", l[l.length - 1].toFixed(1), "median", l[l.length >> 1].toFixed(1));
  }
}
