// The renderer seam (OPT18 plan, package B1): AGENT_ART_RENDERER names the backend; unset, empty
// or "browser" is the headless browser, any other name is refused before a browser starts.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  Renderer,
  RENDERER_BACKENDS,
  rendererBackend,
  rendererState,
} from "../../../src/core3d/backends/renderer.ts";

test("renderer backend: unset, empty and browser give the browser backend", () => {
  assert.deepEqual([...RENDERER_BACKENDS], ["browser", "cpu"]);
  assert.equal(rendererBackend({ AGENT_ART_RENDERER: "CPU" }), "cpu");
  assert.equal(rendererBackend({}), "browser");
  assert.equal(rendererBackend({ AGENT_ART_RENDERER: "" }), "browser");
  assert.equal(rendererBackend({ AGENT_ART_RENDERER: " Browser " }), "browser");
});

test("renderer backend: an unknown name throws and names the known ones", () => {
  assert.throws(
    () => rendererBackend({ AGENT_ART_RENDERER: "rust" }),
    /unknown backend "rust" in AGENT_ART_RENDERER; known: browser, cpu/,
  );
});

test("renderer backend: start refuses an unknown backend without launching a browser", async () => {
  const before = process.env.AGENT_ART_RENDERER;
  process.env.AGENT_ART_RENDERER = "nope";
  try {
    const r = new Renderer();
    await assert.rejects(r.start(), /unknown backend "nope"/);
    assert.equal(rendererState().launched, false);
    assert.equal(rendererState().users, 0);
  } finally {
    if (before === undefined) delete process.env.AGENT_ART_RENDERER;
    else process.env.AGENT_ART_RENDERER = before;
  }
});
