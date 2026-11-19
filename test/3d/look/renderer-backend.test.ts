// The renderer seam (OPT18 plan, packages B1, B5 and B6c): AGENT_ART_RENDERER names the backend;
// unset, empty or "cpu" is the CPU renderer, the only one since B6c. "browser" is refused with a
// note that it was removed, any other name with the known ones.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  Renderer,
  RENDERER_BACKENDS,
  rendererBackend,
} from "../../../src/core3d/backends/renderer.ts";
import { Studio } from "../../../src/core3d/look/sheet.ts";
import { box } from "./solids.ts";

test("renderer backend: unset, empty and cpu give the cpu backend", () => {
  assert.deepEqual([...RENDERER_BACKENDS], ["cpu"]);
  assert.equal(rendererBackend({ AGENT_ART_RENDERER: "CPU" }), "cpu");
  assert.equal(rendererBackend({}), "cpu");
  assert.equal(rendererBackend({ AGENT_ART_RENDERER: "" }), "cpu");
});

test("renderer backend: browser is refused as removed; an unknown name names the known ones", () => {
  assert.throws(
    () => rendererBackend({ AGENT_ART_RENDERER: " Browser " }),
    /browser backend was removed/,
  );
  assert.throws(
    () => rendererBackend({ AGENT_ART_RENDERER: "rust" }),
    /unknown backend "rust" in AGENT_ART_RENDERER; known: cpu/,
  );
});

test("renderer backend: start refuses an unknown backend", async () => {
  const before = process.env.AGENT_ART_RENDERER;
  process.env.AGENT_ART_RENDERER = "nope";
  try {
    await assert.rejects(new Renderer().start(), /unknown backend "nope"/);
  } finally {
    if (before === undefined) delete process.env.AGENT_ART_RENDERER;
    else process.env.AGENT_ART_RENDERER = before;
  }
});

test("a sheet drawn again, in the same or another Studio, is byte-equal", async () => {
  const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
  const a = new Studio();
  const b = new Studio();
  try {
    const opts = { views: ["front", "top"], tile: 700 };
    const one = sha((await a.sheet(box(1, 0.5, 0.25), opts)).png);
    assert.equal(sha((await a.sheet(box(1, 0.5, 0.25), opts)).png), one);
    assert.equal(sha((await b.sheet(box(1, 0.5, 0.25), opts)).png), one);
  } finally {
    await a.close();
    await b.close();
  }
});
