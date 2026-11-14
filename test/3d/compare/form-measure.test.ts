// The form measure sees what outline medians do not: a lump pod and a box pod with nearly the same
// outline medians against one picture differ clearly in shoulder sharpness and top flatness; a
// skin with noise in its vertices and the same skin clean have outline medians within 5 mm but
// differ clearly in roughness. Regions by body name take the body's box; refusals say the fix.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { formMeasure } from "../../../src/core3d/compare/form.ts";
import { outlineNumbers } from "../../../src/core3d/compare/outlines.ts";
import { podPair, skinPair } from "./formshapes.ts";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "form-measure-"));

const POD = [
  {
    name: "pod",
    span: [2.4, 3.6] as [number, number],
    length: [-2, 2] as [number, number],
  },
];

test("a lump pod and a box pod with the same outline medians differ in shoulder sharpness and top flatness", () => {
  const { refs, lump, box } = podPair(tmp());
  const q = ["pic_front", "pic_back", "pic_left", "pic_top"].map((p) => ({
    outline: "silhouette",
    picture: p,
  }));
  const ml = outlineNumbers(lump, refs, q, { tolerance: 0.02 }).gaps;
  const mb = outlineNumbers(box, refs, q, { tolerance: 0.02 }).gaps;
  for (let i = 0; i < q.length; i++)
    assert.ok(
      Math.abs(ml[i].median_m - mb[i].median_m) <= 0.01,
      `${ml[i].text} | ${mb[i].text}`,
    );
  const a = formMeasure(lump, refs, POD);
  const b = formMeasure(box, refs, POD);
  const fl = a.rows[0].views.find((v) => v.view === "front")!;
  const fb = b.rows[0].views.find((v) => v.view === "front")!;
  const msg = `${a.lines.join("\n")}\n${b.lines.join("\n")}`;
  // the picture reads the same in both
  assert.deepEqual(fl.pic, fb.pic, msg);
  assert.ok(fl.model.shoulder && fb.model.shoulder, msg);
  assert.ok(
    fb.model.shoulder!.turn - fl.model.shoulder!.turn >= 25,
    `shoulder: ${msg}`,
  );
  assert.ok(fb.model.flat! - fl.model.flat! >= 0.3, `flat: ${msg}`);
  // the picture lies between them
  assert.ok(
    fl.pic.flat! > fl.model.flat! && fl.pic.flat! < fb.model.flat!,
    msg,
  );
  assert.ok(fl.pic.shoulder!.turn < fb.model.shoulder!.turn - 25, msg);
  // the reply: one block per region and a worst line naming a form term
  assert.match(
    a.lines[0],
    /^pod \(x 2\.4 to 3\.6, z -2 to 2 m; \d+ triangles\): picture \/ model; worst /,
  );
  assert.match(
    a.worst,
    /^worst: pod, (shoulder sharpness|top flatness|side slope)/,
  );
});

test("a noisy skin and the same skin clean: outline medians within 5 mm, roughness differs clearly", () => {
  const { refs, clean, noisy } = skinPair(tmp());
  const q = ["pic_front", "pic_back", "pic_left", "pic_top"].map((p) => ({
    outline: "silhouette",
    picture: p,
  }));
  const mc = outlineNumbers(clean, refs, q, { tolerance: 0.02 }).gaps;
  const mn = outlineNumbers(noisy, refs, q, { tolerance: 0.02 }).gaps;
  for (let i = 0; i < q.length; i++)
    assert.ok(
      Math.abs(mc[i].median_m - mn[i].median_m) <= 0.005,
      `${mc[i].text} | ${mn[i].text}`,
    );
  const reg = [
    {
      name: "skin",
      span: [0, 0.7] as [number, number],
      length: [-0.8, 0.8] as [number, number],
    },
  ];
  const a = formMeasure(clean, refs, reg);
  const b = formMeasure(noisy, refs, reg);
  const msg = `${a.lines.join("\n")}\n${b.lines.join("\n")}`;
  const rc = a.rows[0].roughness!;
  const rn = b.rows[0].roughness!;
  assert.ok(rc.deg < 2, msg);
  assert.ok(rn.deg > 3 * rc.deg + 4, msg);
  assert.match(b.worst, /^worst: skin, roughness/, msg);
});

test("a region by body name takes the body's box; a region with no place says the fix", () => {
  const { refs, box } = podPair(tmp());
  const r = formMeasure(box, refs, [{ name: "p", body: "pod" }]);
  const row = r.rows[0];
  assert.ok(
    Math.abs(row.box.x[0] - 2.4) < 0.02 && Math.abs(row.box.x[1] - 3.6) < 0.02,
    JSON.stringify(row.box),
  );
  assert.ok(Math.abs(row.box.z[0] + 2) < 0.02, JSON.stringify(row.box));
  assert.throws(
    () => formMeasure(box, refs, [{ name: "q" }]),
    /region q has no place\. Fix: \{ "name": "q", "span"/,
  );
  assert.throws(
    () => formMeasure(box, refs, [{ name: "q", body: "wing" }]),
    /no model region matches body "wing"/,
  );
});
