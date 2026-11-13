// The error table: every failure we can provoke, each with cause, place (names, metres) and a fix.
import { test } from "node:test";
import assert from "node:assert/strict";
import { CadError, loadCad } from "../../../src/core3d/backends/cad.ts";
import { Part } from "../../../src/core3d/kernel/exact/part.ts";
import {
  KernelError,
  translate,
} from "../../../src/core3d/kernel/exact/errors.ts";
import type { ErrorCode } from "../../../src/core3d/kernel/exact/errors.ts";
import { rect } from "./exact-cases.ts";

const cad = await loadCad();
const box = (id = "box") =>
  Part.extrude(cad, {
    id,
    section: { ...rect(0, 0, 0.1, 0.06), plane: "top" },
    distance: 0.05,
  });

function row(code: ErrorCode, fn: () => unknown, place?: RegExp): void {
  test(`error ${code}: cause, place and fix`, () => {
    let err: unknown = null;
    try {
      fn();
    } catch (e) {
      err = e;
    }
    assert.ok(
      err instanceof KernelError,
      `expected a KernelError, got ${String(err)}`,
    );
    assert.equal(err.code, code, err.message);
    assert.ok(err.place.length > 0, "names a place");
    assert.ok(err.retry.length > 0, "says what would work");
    assert.doesNotMatch(
      err.message,
      /BRep|StdFail|Standard_|TopoDS|gp_|not done|frozen/,
    );
    if (place) assert.match(err.place, place);
  });
}

const open = {
  start: [0, 0] as [number, number],
  segments: [
    { to: [0.1, 0] as [number, number] },
    { to: [0.1, 0.1] as [number, number] },
  ],
};
row(
  "section.open",
  () =>
    box().cut(Part.extrude(cad, { id: "t", section: open, distance: 0.01 })),
  /segment "1" ends at \(0\.1, 0\.1\) m/,
);
row(
  "section.crossing",
  () =>
    Part.extrude(cad, {
      id: "t",
      section: {
        start: [0, 0],
        segments: [
          { to: [0.1, 0.1] },
          { to: [0.1, 0] },
          { to: [0, 0.1] },
          { to: [0, 0] },
        ],
      },
      distance: 0.01,
    }),
  /\(0\.05, 0\.05\) m/,
);
row(
  "section.zero",
  () =>
    Part.extrude(cad, {
      id: "t",
      section: { circle: { center: [0, 0], radius: 0 } },
      distance: 0.01,
    }),
  /\(0, 0\) m/,
);
row(
  "section.corner",
  () =>
    Part.extrude(cad, {
      id: "t",
      section: {
        ...rect(0, 0, 0.01, 0.01),
        corners: [{ at: "0", fillet: 0.02 }],
      },
      distance: 0.01,
    }),
  /corner at/,
);
row(
  "section.offset",
  () =>
    Part.extrude(cad, {
      id: "t",
      section: { ...rect(0, 0, 0.01, 0.01), offset: -0.006 },
      distance: 0.01,
    }),
  /segment from/,
);
row(
  "section.hole",
  () =>
    Part.extrude(cad, {
      id: "t",
      section: {
        ...rect(0, 0, 0.01, 0.01),
        holes: [{ circle: { center: [1, 1], radius: 0.001 } }],
      },
      distance: 0.01,
    }),
  /\(1, 1\) m/,
);
row(
  "section.plane",
  () => {
    const p = Part.revolve(cad, {
      id: "r",
      section: { ...rect(0.02, 0, 0.01, 0.01), plane: "front" },
      axis: "y",
    });
    return p.frameOn("r:side.1");
  },
  /centre/,
);
row(
  "extrude.zero",
  () =>
    Part.extrude(cad, {
      id: "t",
      section: rect(0, 0, 0.01, 0.01),
      distance: 0,
    }),
  /distance 0 m/,
);
row(
  "extrude.draft",
  () =>
    Part.extrude(cad, {
      id: "t",
      section: rect(0, 0, 0.01, 0.01),
      distance: 0.1,
      draft: 30,
    }),
  /./,
);
row(
  "revolve.axis",
  () =>
    Part.revolve(cad, {
      id: "t",
      section: { ...rect(0, 0.02, 0.02, 0.01), plane: "front" },
      axis: "y",
    }),
  /axis through \(0, 0\)/,
);
row(
  "loft.sections",
  () => Part.loft(cad, { id: "t", sections: [rect(0, 0, 0.01, 0.01)] }),
  /loft "t"/,
);
row(
  "sweep.path",
  () =>
    Part.sweep(cad, {
      id: "t",
      section: rect(0, 0, 0.01, 0.01),
      path: { start: [0, 0, 0], segments: [{ to: [0, 0, 0] }] },
    }),
  /\(0, 0, 0\) m/,
);
row(
  "shell.thick",
  () => box().shell({ id: "s", thickness: 0.04, open: ["box:cap.end"] }),
  /size \(0\.1, 0\.05, 0\.06\) m/,
);
row(
  "shell.open",
  () => box().shell({ id: "s", thickness: 0.002, open: ["box:lid"] }),
  /nearby/,
);
row(
  "boolean.miss",
  () =>
    box().cut(
      Part.extrude(cad, {
        id: "far",
        section: { ...rect(1, 1, 0.01, 0.01), plane: "front" },
        distance: 0.01,
      }),
    ),
  /tool "far" spans \(0\.995, 0\.995, 0\)/,
);
row(
  "boolean.empty",
  () =>
    box().intersect(
      Part.extrude(cad, {
        id: "far",
        section: { ...rect(1, 1, 0.01, 0.01), plane: "front" },
        distance: 0.01,
      }),
    ),
  /tool "far"/,
);
row(
  "boolean.pieces",
  () =>
    box().join(
      Part.extrude(cad, {
        id: "far",
        section: { ...rect(1, 1, 0.01, 0.01), plane: "front" },
        distance: 0.01,
      }),
    ),
  /part "box" spans/,
);
row(
  "finish.size",
  () =>
    box().chamfer({ id: "c", edges: { of: "box:cap.end" }, distance: 0.08 }),
  /edge "box:/,
);
row(
  "finish.none",
  () =>
    box().fillet({
      id: "f",
      edges: { between: ["box:cap.end", "box:cap.start"] },
      radius: 0.001,
    }),
  /No edge matches/,
);
row("query.name", () => box().faceMeasure("box:lid"), /nearby: "box:/);
row(
  "memory",
  () => {
    throw translate(
      new RangeError("WebAssembly.Memory(): could not allocate memory"),
      "cut",
      `cut "slot1" on part "body"`,
      "",
    );
  },
  /slot1/,
);
row(
  "library",
  () => {
    throw translate(
      new CadError("Extrude failed.", "Standard_ConstructionError"),
      "extrude",
      `extrude "body" at (0, 0, 0) m`,
      "check the section",
    );
  },
  /extrude "body"/,
);
row(
  "boolean.failed",
  () => {
    throw translate(
      new CadError("Cut failed.", "BRepAlgoAPI_Cut not done"),
      "cut",
      `cut "slot1" on part "body"`,
      "move the tool so it overlaps the part",
    );
  },
  /slot1/,
);

test("translated errors keep the library text for logs only", () => {
  const k = translate(
    new CadError("Cut failed.", "BRepAlgoAPI_Cut not done"),
    "cut",
    "x",
    "y",
  );
  assert.equal(k.libraryMessage, "BRepAlgoAPI_Cut not done");
  assert.doesNotMatch(k.message, /BRep/);
});
