// P7.2c proof (development time): painted faces front, three-quarter and profile, one row per spec.
// Usage: node face.ts <out png> <sex> <spec JSON> [<spec JSON> ...] [--size 1024] [--morph name=w,...]
import { sheet, viewAt } from "../P7.1/render.ts";
import type { V3, Tile } from "../P7.1/render.ts";
import { renderTex } from "../P7.2/paint.ts";
import { loadBase } from "../../../../../src/core3d/human/base.ts";
import { paintSkin } from "../../../../../src/core3d/human/skin.ts";
import type { SkinSpec } from "../../../../../src/core3d/human/skin.ts";
import { withHumanMorphs } from "../../../../../src/core3d/human/morphs.ts";
import { landmarkAt, posed } from "../../../../../src/core3d/soft/fixed/index.ts";

const args = process.argv.slice(2);
const opt = (k: string) => {
  const i = args.indexOf(k);
  if (i < 0) return undefined;
  const v = args[i + 1];
  args.splice(i, 2);
  return v;
};
const size = Number(opt("--size") ?? 1024);
const morph = opt("--morph");
const span = Number(opt("--span") ?? 0.24);
const at = opt("--at");
const [out, sex, ...specs] = args as [string, "female" | "male", ...string[]];
const f = withHumanMorphs(loadBase(sex)).fixed;
const w: Record<string, number> = {};
for (const kv of (morph ?? "").split(",").filter(Boolean)) w[kv.split("=")[0]] = +kv.split("=")[1];
const P = posed(f, w) as Float64Array;
const n = landmarkAt(f, "nose_tip") as V3;
const lm = (name: string, dy: number): V3 => { const q = landmarkAt(f, name) as V3; return [q[0], q[1] + dy, q[2]]; };
const c: V3 = at === "eye" ? lm("left_eye", 0.008) : at === "mouth" ? lm("mouth", 0) : at === "ear" ? lm("left_ear_top", -0.025) : at && /^[a-z_]+$/.test(at) ? lm(at, 0) : at ? (at.split(",").map(Number) as V3) : [0, n[1] + 0.005, n[2] - 0.06];
const rows: Tile[][] = [];
const labels: string[][] = [];
for (const js of specs) {
  const spec = JSON.parse(js) as SkinSpec;
  const m = paintSkin(f, { size, uv: f.carried.uv! }, spec);
  console.log(m.lines.join("\n"), `${m.ms} ms`);
  const tex = { size: m.size, rgba: m.baseColor };
  const views: [string, number, number][] = [["front", 0, 0], ["3/4", 35, 8], ["profile", 90, 0]];
  rows.push(views.map(([, a, e]) => renderTex(P, f.triangles, f.carried.uv!, tex, viewAt(a, e), 420, 420, c, 420 / span)));
  labels.push(views.map(([v]) => `${sex} ${js} ${v}`.slice(0, 70)));
}
await sheet(out, rows, labels, `${sex} face${morph ? ` (${morph})` : ""}`);
console.log(out);
