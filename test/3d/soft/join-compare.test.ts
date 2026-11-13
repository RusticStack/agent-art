// Join keeps regions and chines and names seams; a mirrored body keeps its own names per side;
// faceting keeps names; a section skin lies on its stated top and side outlines (compare
// service); the soft evaluator rebuilds a recipe and its handles are plain fit paths.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { MeshKernel } from "../../../src/core3d/kernel/mesh/index.ts";
import { compare } from "../../../src/core3d/compare/compare.ts";
import { addOps, createDoc, Rebuilder } from "../../../src/core3d/doc/index.ts";
import type { JsonObject } from "../../../src/core3d/doc/types.ts";
import { buildSkin } from "../../../src/core3d/soft/skin.ts";
import type { SkinSpec } from "../../../src/core3d/soft/skin.ts";
import { facetBody, joinBodies } from "../../../src/core3d/soft/join.ts";
import { buildSoftEvaluator } from "../../../src/core3d/soft/evaluator.ts";
import {
  skinFreeSpecs,
  skinHandles,
} from "../../../src/core3d/soft/handles.ts";
import { isKernelError } from "../../../src/core3d/kernel/exact/errors.ts";
import { silhouetteState, statedOutlines } from "./cases.ts";

const k = await MeshKernel.load();
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "soft-"));

const hullBody = () =>
  buildSkin("hull", {
    sections: [
      { at: 0, w: 1.2, h: 0.6 },
      { at: 2, w: 0.8, h: 0.4 },
    ],
    ends: { end: { kind: "point", length: 0.6 } },
    detail: 0.05,
  });
const podBody = () =>
  buildSkin("pod", {
    spine: { start: [0.7, -0.1, 0.2] },
    sections: [
      { at: 0, w: 0.4, h: 0.3, round: 0.05 },
      { at: 1.2, w: 0.4, h: 0.3, round: 0.05 },
    ],
    ends: { start: "dome" },
    detail: 0.04,
  });

test("union keeps regions of every body, sides of a mirrored body, chines, and names the seams", () => {
  const hull = hullBody();
  const j = joinBodies(k, "ship", [
    { name: "hull", body: hull },
    { name: "pod", body: podBody(), mirror: true },
  ]);
  assert.ok(j.mesh.check?.ok, j.mesh.check?.message ?? "");
  const names = new Set(j.mesh.regions.map((r) => r.name));
  for (const r of [
    "hull:span1.top",
    "hull:nose",
    "pod:left.span1.left",
    "pod:right.span1.right",
    "pod:left.tail",
    "pod:right.tail",
  ])
    assert.ok(names.has(r), `${r} missing; have ${[...names].join(", ")}`);
  const seams = j.lines
    .filter((l) => l.kind === "seam")
    .map((l) => l.name.replace(/#\d+$/, ""));
  assert.ok(
    seams.includes("ship:seam.hull.pod") &&
      seams.includes("ship:seam.hull.pod.m"),
    seams.join(),
  );
  assert.ok(j.lines.some((l) => l.name === "hull:chine.top_left"));
  assert.match(j.report[1], /hull valid/);
});

test("bodies that do not touch are refused by name; an invalid body is refused before the union", () => {
  const far = buildSkin("far", {
    spine: { start: [5, 0, 0] },
    sections: [
      { at: 0, w: 0.2, h: 0.2 },
      { at: 0.5, w: 0.2, h: 0.2 },
    ],
    detail: 0.05,
  });
  assert.throws(
    () =>
      joinBodies(k, "x", [
        { name: "hull", body: hullBody() },
        { name: "far", body: far },
      ]),
    (e) => isKernelError(e, "join.union" as never),
  );
  const broken = hullBody();
  broken.mesh = {
    ...broken.mesh,
    triangles: broken.mesh.triangles.slice(3),
    region: broken.mesh.region.slice(1),
  };
  assert.throws(
    () =>
      joinBodies(k, "x", [
        { name: "hull", body: broken },
        { name: "pod", body: podBody() },
      ]),
    (e) =>
      isKernelError(e, "join.body" as never) && /body hull/.test(String(e)),
  );
});

test("faceting the joined hull keeps it valid and keeps the region names", () => {
  const j = joinBodies(k, "ship", [
    { name: "hull", body: hullBody() },
    { name: "pod", body: podBody(), mirror: true },
  ]);
  const f = facetBody(k, j, { size: 0.35, seed: 2, symmetry: true });
  assert.ok(f.mesh.check?.ok, f.mesh.check?.message ?? "");
  const names = new Set(f.mesh.regions.map((r) => r.name));
  assert.ok(
    names.has("hull:span1.top") &&
      names.has("pod:left.span1.left") &&
      names.has("pod:right.span1.right"),
    [...names].join(),
  );
});

test("a section skin lies on its own top and side outlines (compare service)", () => {
  const specs: SkinSpec[] = [
    {
      sections: [
        { at: 0, w: 0.5, h: 0.4 },
        { at: 1, w: 0.7, h: 0.5, offset: [0, 0.05] },
        { at: 1.8, w: 0.3, h: 0.2 },
      ],
      ends: { start: "flat", end: { kind: "point", length: 0.4 } },
      detail: 0.02,
    },
    {
      sections: [
        { at: 0, w: 0.5, h: 0.4, round: 0.05 },
        { at: 1.2, w: 0.6, h: 0.4, round: 0.08 },
      ],
      ends: { start: { kind: "dome", length: 0.25 } },
      detail: 0.02,
    },
  ];
  specs.forEach((spec, i) => {
    const b = buildSkin(`s${i}`, spec);
    const so = statedOutlines(spec);
    const state = silhouetteState(path.join(tmp, `c${i}`), [
      { view: "top", points: so.top },
      { view: "left", points: so.side },
    ]);
    const r = compare(b.mesh, {
      state,
      place: { pic_top: [800, 600], pic_left: [800, 600] },
      remember: false,
    });
    for (const v of r.views) {
      assert.ok(v.silhouette, `${v.view}: no silhouette`);
      assert.ok(
        v.silhouette!.overlap > 0.99,
        `${i} ${v.view}: overlap ${v.silhouette!.overlap}`,
      );
      assert.equal(
        v.silhouette!.stretches.length,
        0,
        `${i} ${v.view}: ${v.silhouette!.stretches.map((s) => s.text).join("; ")}`,
      );
    }
  });
});

test("the soft evaluator rebuilds skin, sculpt, join and facet; handles are plain fit paths", async () => {
  const pod = {
    sections: [
      { name: "rear", t: 0, w: 0.4, h: 0.3 },
      { name: "front", t: 1, w: 0.3, h: 0.25 },
    ],
    spine: { length: 1.2 },
    detail: 0.04,
  };
  let doc = createDoc({ name: "t", solids: [{ name: "s", kind: "skin" }] }).doc;
  const steps: [string, string, string, JsonObject, string[]][] = [
    ["pod", "skin", "form", pod as unknown as JsonObject, []],
    [
      "dent",
      "sculpt",
      "form",
      {
        ops: [
          {
            op: "inflate",
            where: { region: "rear-front.top" },
            radius: 0.05,
            amount: -0.01,
          },
        ],
      } as unknown as JsonObject,
      ["pod"],
    ],
    [
      "fin",
      "skin",
      "form",
      {
        spine: { start: [0, 0.1, 0.3] },
        sections: [
          { at: 0, w: 0.04, h: 0.3 },
          { at: 0.4, w: 0.02, h: 0.1 },
        ],
        detail: 0.03,
      } as unknown as JsonObject,
      [],
    ],
    ["both", "join", "form", {}, ["dent", "fin"]],
    ["cut", "facet", "finish", { size: 0.15, seed: 1 }, ["both"]],
  ];
  doc = addOps(
    doc,
    steps.map(([id, kind, stage, params, inputs]) => ({
      id,
      kind,
      solid: "s",
      stage: stage as "form",
      params,
      inputs,
      names: [],
    })),
  ).doc;
  const rb = new Rebuilder(buildSoftEvaluator(k));
  const r = await rb.rebuild(doc);
  assert.ok(r.ok, r.error?.message ?? "");
  const last = r.results.get("cut")!;
  assert.ok(last.mesh.check?.ok);
  assert.ok(r.names.has("pod:rear-front.top"));
  const h = skinHandles(doc.ops[0]).map((x) => x.name);
  assert.deepEqual(h, [
    "pod.length",
    "pod.rear.w",
    "pod.rear.h",
    "pod.rear.t",
    "pod.front.w",
    "pod.front.h",
    "pod.front.t",
  ]);
  assert.deepEqual(skinFreeSpecs(doc.ops[0], ["w"]), [
    { op: "pod", path: "sections.0.w", name: "pod.rear.w" },
    { op: "pod", path: "sections.1.w", name: "pod.front.w" },
  ]);
});
