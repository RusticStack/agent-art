// art_solid over MCP (profile 3d): create -> one mesh, edit by patch, check, undo, info.
import { test } from "node:test";
import assert from "node:assert/strict";
import { CRATE, Server } from "./mcp.ts";

test("art_solid: a two-body recipe builds as one mesh; edit, check and undo work by op id", async () => {
  const s = new Server();
  try {
    const list = await s.send("tools/list", {});
    assert.deepEqual(
      list.result.tools.map((t: { name: string }) => t.name),
      ["art_solid", "art_surface", "art_look"],
    );
    const c = await s.call("art_solid", {
      action: "create",
      asset: "crate",
      recipe: CRATE,
    });
    assert.equal(c.ok, true);
    assert.equal(c.bodies, 2);
    assert.deepEqual(c.bounds_m.size, [0.54, 0.33, 0.44]);
    assert.ok(
      c.faces.includes("door:wall.0") &&
        !c.faces.some((f: string) => f.includes("|")),
    );
    assert.deepEqual(c.refusals, []);
    const e = await s.call("art_solid", {
      action: "edit",
      asset: "crate",
      patch: [{ id: "door", params: { depth: 0.04 } }],
    });
    assert.equal(e.ok, true);
    const bad = await s.call("art_solid", {
      action: "edit",
      asset: "crate",
      patch: [{ id: "door", params: { face: "box:base.nowhere" } }],
    });
    assert.equal(bad.ok, false);
    assert.ok(bad.refusals.length > 0 && bad.refusals[0].id === "door");
    const chk = await s.call("art_solid", { action: "check", asset: "crate" });
    assert.ok(chk.refusals.length > 0);
    const u = await s.call("art_solid", { action: "undo", asset: "crate" });
    assert.equal(u.ok, true);
    const i = await s.call("art_solid", { action: "info", asset: "crate" });
    assert.deepEqual(i.top_level, ["lid", "fin"]);
    await assert.rejects(
      s.call("art_solid", {
        action: "create",
        asset: "x",
        recipe: [{ id: "p", kind: "place" }],
      }),
      /kind|place/,
    );
  } finally {
    await s.close();
  }
});
