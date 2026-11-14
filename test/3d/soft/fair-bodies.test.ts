// Bodies from fair outlines: the generated craft's outlines traced by hand (uneven points, a pixel
// or two of noise each) and faired give the clean body back: on the true outlines, with stations at
// the fair corners and where the outlines bend (fewer than on the raw trace), the reply naming the
// fair outlines and the distance to the trace; "fair": false keeps the old behaviour.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildFromViews } from "../../../src/core3d/soft/fromviews.ts";
import { buildCraft } from "../../../src/core3d/soft/craft.ts";
import { MeshKernel } from "../../../src/core3d/kernel/mesh/index.ts";
import { outlineNumbers } from "../../../src/core3d/compare/outlines.ts";
import { fairOf } from "../../../src/core3d/ref/fairop.ts";
import type { References } from "../../../src/core3d/ref/refset.ts";
import { craftReferences } from "./viewcraft.ts";
import { handTracedRefs } from "../ref/noisytrace.ts";

const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), "fairbody-"));

/** The reference set with a stored fair version of each named outline. */
function withFair(refs: References, names: string[]): References {
  const out = { ...refs, outlines: [...refs.outlines] };
  for (const n of names) out.outlines.push(fairOf(out, n).outline);
  return out;
}

const HULL = {
  plan: "top_hull",
  profile: "left_hull",
  section: { family: "spine" as const },
};

test("a hull from hand-traced outlines, faired: on the true outlines, fewer stations, reply names both", () => {
  const set = craftReferences(dir(), { origin: true });
  const truth = set.refs;
  const traced = handTracedRefs(truth, 11);
  const clean = buildFromViews(
    "hull",
    { ...HULL, fair: false },
    { refs: truth },
  );
  const raw = buildFromViews("hull", HULL, { refs: traced });
  const faired = withFair(traced, ["top_hull", "left_hull"]);
  const fair = buildFromViews("hull", HULL, { refs: faired });
  assert.ok(fair.mesh.check?.ok, fair.report[0]);
  const vsTruth = (m: typeof fair.mesh) =>
    outlineNumbers(m, truth, [
      { outline: "top_hull" },
      { outline: "left_hull" },
    ]).gaps;
  const gc = vsTruth(clean.mesh);
  const gr = vsTruth(raw.mesh);
  const gf = vsTruth(fair.mesh);
  for (let i = 0; i < 2; i++) {
    assert.ok(
      gf[i].median_px <= gc[i].median_px + 1,
      `${gf[i].outline}: fair median ${gf[i].median_px} px vs clean ${gc[i].median_px} px, raw ${gr[i].median_px} px`,
    );
    assert.ok(
      gf[i].worst_m <= Math.max(0.06, gc[i].worst_m + 0.02),
      `${gf[i].outline}: fair worst ${gf[i].worst_m} vs clean ${gc[i].worst_m}`,
    );
  }
  const ns = (b: typeof fair) => b.views!.stations.length;
  assert.ok(ns(fair) < ns(raw), `stations fair ${ns(fair)} vs raw ${ns(raw)}`);
  assert.ok(
    ns(fair) <= ns(clean) + 2,
    `stations fair ${ns(fair)} vs clean ${ns(clean)}`,
  );
  // the reply says what it was built from and how far that lies from the trace
  const rep = fair.report.join("\n");
  assert.match(
    rep,
    /fair outlines used .*top_hull \d+ corners, \d+ pieces, largest [\d.]+ px \([\d.]+ m\) from the trace/,
  );
  assert.match(rep, /top top_hull as traced: largest [\d.]+ m at \[/);
  assert.match(
    fair.report[0],
    /fair outline corners and where the outlines bend/,
  );
  // fair: false on the same set is the raw build
  const off = buildFromViews(
    "hull",
    { ...HULL, fair: false },
    { refs: faired },
  );
  assert.equal(ns(off), ns(raw));
  assert.doesNotMatch(off.report.join("\n"), /fair outlines used/);
  // a smooth run between two fixed stations gets stations only where it bends
  const zs = fair.views!.stations.map((s) => s.z);
  const gaps = zs.slice(1).map((z, i) => z - zs[i]);
  assert.ok(
    Math.max(...gaps) > 1.2 * Math.min(...gaps.filter((g) => g > 0.05)),
    "stations are not evenly spaced",
  );
});

test("a craft with fair: auto fairs every trace, builds on it, and measures against the traces", async () => {
  const set = craftReferences(dir(), { origin: true });
  const traced = handTracedRefs(set.refs, 21);
  const kernel = await MeshKernel.load();
  const spec = {
    bodies: [
      {
        name: "hull",
        kind: "from_views" as const,
        spec: HULL,
        outlines: ["top_hull", "left_hull"],
      },
      {
        name: "pod",
        kind: "from_views" as const,
        mirror: true,
        spec: { plan: "top_pod", profile: "left_pod", centre: "own" },
        outlines: ["top_pod", "left_pod"],
      },
    ],
    join: false,
    compare: "none" as const,
  };
  const auto = buildCraft(
    "craft",
    { ...spec, fair: "auto" },
    { refs: traced, kernel },
  );
  const text = auto.report.join("\n");
  assert.match(text, /hull: fair outlines used .*top_hull/);
  assert.match(text, /pod: fair outlines used .*top_pod/);
  assert.match(text, /top top_hull median [\d.]+ m, largest [\d.]+ m/);
  const off = buildCraft(
    "craft",
    { ...spec, fair: false },
    { refs: traced, kernel },
  );
  assert.doesNotMatch(off.report.join("\n"), /fair outlines used/);
  // the faired pod lies on the true plan at least as well as the raw one
  const pod = (r: typeof auto) =>
    r.craft.bodies.find((b) => b.name === "pod")!.gaps[0];
  const truthGap = (r: typeof auto) =>
    outlineNumbers(r.mesh, set.refs, [{ outline: "top_pod" }]).gaps[0];
  assert.ok(
    truthGap(auto).median_px <= truthGap(off).median_px + 1,
    `${truthGap(auto).median_px} vs ${truthGap(off).median_px} px`,
  );
  assert.ok(pod(auto).median_m < 0.03);
});
