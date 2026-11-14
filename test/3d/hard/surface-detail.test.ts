// Surface detail kinds on a generated body: a textured panel (cut cells, and above the limit a
// region kept for a normal map), a padded rim round a framed opening, a label plate, a panel
// line, grooved rings, teeth and a knurl; the joined body is one closed solid.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadCad } from "../../../src/core3d/backends/cad.ts";
import { Rebuilder } from "../../../src/core3d/doc/index.ts";
import { buildEvaluator } from "../../../src/core3d/hard/evaluator.ts";
import type { HardValue } from "../../../src/core3d/hard/evaluator.ts";
import { featureReply } from "../../../src/core3d/hard/features.ts";
import { refLines } from "../../../src/core3d/hard/refs.ts";
import { applyTexture } from "../../../src/core3d/hard/surface-detail.ts";
import { buildProfile } from "../../../src/core3d/hard/profile.ts";
import { Part } from "../../../src/core3d/kernel/exact/part.ts";
import { detailDoc } from "./detail-body.ts";

const cad = await loadCad();

test("every detail kind on one generated body; the union is one closed solid", async () => {
  const r = await new Rebuilder<HardValue>(buildEvaluator(cad)).rebuild(
    detailDoc(),
  );
  assert.equal(r.error, undefined, r.error?.message ?? "");
  const get = (id: string) => r.results.get(id) as Part;
  assert.ok(
    get("pad")
      .names()
      .some((n) => n.startsWith("pad:pad")),
  );
  assert.match(
    refLines(get("pad")).join("\n"),
    /padded_rim pad: the frame of "guard" rounded/,
  );
  assert.ok(
    get("tag")
      .names()
      .some((n) => /^tag:label/.test(n)),
    get("tag").names().join(", "),
  );
  assert.match(
    featureReply(get("tag")) ?? "",
    /lettering itself is a later phase/,
  );
  assert.match(
    refLines(get("seam")).join("\n"),
    /panel_line seam: 2 piece\(s\) cut/,
    refLines(get("seam")).join("\n") + " | " + featureReply(get("seam")),
  );
  const tex = refLines(get("grip_tex")).join("\n");
  const m = /texture_cut grip_tex: (\d+) diamond cells cut as geometry/.exec(
    tex,
  );
  assert.ok(m && Number(m[1]) > 40, tex);
  assert.ok(
    get("grip_tex")
      .names()
      .some((n) => n.startsWith("grip_tex.")),
  );
  assert.match(
    refLines(get("gear")).join("\n"),
    /30 \w+ teeth round "coil:round"/,
  );
  const all = get("all").measure();
  assert.ok(all.closed && all.solids === 1);
});

test("a texture over the cell limit is kept as a named region and the reply says so", () => {
  const p = buildProfile(cad, "b", {
    outline: {
      start: [0, 0],
      segments: [{ to: [0.1, 0] }, { to: [0.1, 0.05] }, { to: [0, 0.05] }],
      close: true,
    },
    width: 0.03,
  } as never);
  const line = applyTexture(cad, p, "tx", {
    face: "b:side_left",
    outline: { rect: [0.08, 0.04] },
    cell: "stipple",
    pitch: 0.001,
    depth: 0.0002,
  });
  assert.match(
    line,
    /over the 300 cut as geometry; the outline is kept as region "tx:texture"/,
  );
  assert.ok(p.names().some((n) => n.startsWith("tx:texture")));
  assert.ok(p.measure().closed);
  p.dispose();
});
