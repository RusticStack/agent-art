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

test("art_solid chord_mm: a coarser mesh tolerance gives fewer triangles on a round body, and is kept for later calls", async () => {
  const s = new Server();
  try {
    const KEG = [
      {
        id: "keg",
        kind: "turned",
        params: {
          axis: [
            [0, 0, 0],
            [0, 0.8, 0],
          ],
          stations: [
            { at: 0, d: 0.5 },
            { at: 0.4, d: 0.66 },
            { at: 0.8, d: 0.5 },
          ],
        },
      },
    ];
    const fine = await s.call("art_solid", {
      action: "create",
      asset: "keg",
      recipe: KEG,
    });
    const coarse = await s.call("art_solid", {
      action: "create",
      asset: "keg",
      chord_mm: 30,
      recipe: KEG,
    });
    assert.equal(coarse.ok, true);
    assert.ok(
      coarse.tris * 4 < fine.tris,
      `${coarse.tris} against ${fine.tris}`,
    );
    assert.deepEqual(coarse.bounds_m.size[1], 0.8);
    const again = await s.call("art_solid", {
      action: "edit",
      asset: "keg",
      patch: [{ id: "keg", params: { ...KEG[0]!.params } }],
    });
    assert.equal(again.tris, coarse.tris);
    const back = await s.call("art_solid", {
      action: "info",
      asset: "keg",
      chord_mm: 0.2,
    });
    assert.ok(back.ops.length === 1);
    const rebuilt = await s.call("art_solid", {
      action: "edit",
      asset: "keg",
      patch: [{ id: "keg", params: { ...KEG[0]!.params } }],
    });
    assert.equal(rebuilt.tris, fine.tris);
  } finally {
    await s.close();
  }
});
