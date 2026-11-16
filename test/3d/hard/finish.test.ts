// Finish: chamfers and fillets by named edge or query as the last stage. Widths measured on
// the mesh, counts of new faces, refusal and clamp values, library fallback, order rule, and
// a patch through the document.
import { test } from "node:test";
import assert from "node:assert/strict";
import { CadError, loadCad } from "../../../src/core3d/backends/cad.ts";
import type { ShapeRef } from "../../../src/core3d/backends/cad.ts";
import { Part } from "../../../src/core3d/kernel/exact/part.ts";
import { exactEvaluator } from "../../../src/core3d/kernel/exact/evaluator.ts";
import {
  addOps,
  createDoc,
  patchOps,
  Rebuilder,
} from "../../../src/core3d/doc/index.ts";
import type {
  JsonObject,
  Operation,
  Stage,
} from "../../../src/core3d/doc/index.ts";
import { formKinds } from "../../../src/core3d/hard/forms.ts";
import {
  afterFinish,
  finishDetails,
  finishKinds,
  finishLine,
  edgeKind,
  finishReport,
  runFinish,
} from "../../../src/core3d/hard/finish.ts";

const cad = await loadCad();
const forms = formKinds(cad);
const fin = finishKinds(cad);

const op = (
  id: string,
  kind: string,
  params: unknown,
  inputs: string[] = [],
  stage: Stage = "form",
): Operation => ({
  id,
  kind,
  solid: "s",
  stage,
  params: params as JsonObject,
  inputs,
  names: [],
});

/** A box 0.04 (x) by 0.03 (y) by 0.1 (z) m, faces b:box.<side>. */
function box(w = 0.04, h = 0.03, d = 0.1, id = "b"): Part {
  const params = {
    blocks: [
      {
        name: "box",
        outline: { rect: [d, h], centre: [0, h / 2] },
        plane: "left",
        depth: w,
      },
    ],
  };
  return forms.stack({
    op: op(id, "stack", params),
    params: params as JsonObject,
    inputs: [],
  }).value;
}

const finish = (p: Part, spec: unknown, id = "fin") =>
  fin.finish({
    op: op(id, "finish", spec, ["b"], "finish"),
    params: spec as JsonObject,
    inputs: [{ ref: "b", value: p }],
  }).value;

const msgOf = (fn: () => unknown): string => {
  try {
    fn();
  } catch (e) {
    return (e as Error).message;
  }
  assert.fail("expected a refusal");
};

/** Area of one named region measured on the mesh, square metres. */
function meshArea(p: Part, name: string): number {
  const m = cad.mesh(p.shape, 0.00001, 0.1);
  const names = p.names();
  let a = 0;
  for (let t = 0; t < m.faceOfTriangle.length; t++) {
    if (names[m.faceOfTriangle[t]] !== name) continue;
    const [i, j, k] = [0, 1, 2].map((q) => m.triangles[t * 3 + q] * 3);
    const u = [0, 1, 2].map((q) => m.positions[j + q] - m.positions[i + q]);
    const v = [0, 1, 2].map((q) => m.positions[k + q] - m.positions[i + q]);
    a +=
      Math.hypot(
        u[1] * v[2] - u[2] * v[1],
        u[2] * v[0] - u[0] * v[2],
        u[0] * v[1] - u[1] * v[0],
      ) / 2;
  }
  return a;
}

const base = (n: string) => n.replace(/#\d+$/, "");

const near = (a: number, b: number, tol: number) =>
  assert.ok(Math.abs(a - b) <= tol, `${a} vs ${b}`);

test("one named edge: chamfer width measured on the mesh, new face named", () => {
  const b = box();
  const edge = b.edges({ between: ["b:box.top", "b:box.start"] }).items[0].name;
  const p = finish(b, { rules: [{ chamfer: 0.002, edges: edge }] });
  const face = `fin:chamfer.${edge}`;
  assert.ok(p.names().includes(face), p.names().join(" "));
  // a 45 degree chamfer of distance s is s * sqrt(2) wide along the edge
  const len = b.edgeMeasure(edge).length;
  near(meshArea(p, face) / len, 0.002 * Math.SQRT2, 2e-6);
  const r = finishReport(p)!;
  assert.equal(
    finishLine(r),
    'finish "fin": 1 edges asked, 1 done, 0 clamped, 0 refused; 1 new faces; closed',
  );
  b.dispose();
  p.dispose();
});

test("default rule: 0.5 mm chamfer on all 12 outer edges", () => {
  const b = box();
  const p = finish(b, {});
  const r = finishReport(p)!;
  assert.equal(r.done.length, 12);
  const names = p.names();
  const edgeFaces = names.filter(
    (n) => n.startsWith("fin:chamfer.") && !n.startsWith("fin:chamfer.corner"),
  );
  assert.equal(new Set(edgeFaces).size, 12);
  assert.equal(edgeFaces.length, 12);
  // where three chamfers meet, a corner patch: fin:chamfer.corner#0..7
  assert.equal(
    names.filter((n) => n.startsWith("fin:chamfer.corner")).length,
    8,
  );
  assert.equal(r.newFaces, 20);
  assert.equal(p.unnamedCount, 0);
  b.dispose();
  p.dispose();
});

test("chamfer width on a box edge between two others: 0.5 mm measured on the mesh", () => {
  const b = box();
  const edge = "b:box.start|b:box.top";
  const p = finish(b, { rules: [{ chamfer: 0.0005, edges: edge }] });
  // ends square: area / length is the width
  near(meshArea(p, `fin:chamfer.${edge}`) / 0.1, 0.0005 * Math.SQRT2, 1e-6);
  assert.equal(p.unnamedCount, 0);
  b.dispose();
  p.dispose();
});

test("selections: direction, face, between, length, box, and / or / not, except", () => {
  const b = box();
  const count = (s: unknown, except?: unknown) => {
    const p = finish(b, {
      rules: [{ chamfer: 0.001, edges: s, ...(except ? { except } : {}) }],
    });
    const n = finishReport(p)!.done.length;
    p.dispose();
    return n;
  };
  assert.equal(count("front"), 4); // edges running along Z
  assert.equal(count("forward"), 4);
  assert.equal(count("up"), 4);
  assert.equal(count("b:box.top"), 4);
  assert.equal(count({ between: ["b:box.top", "b:box.*"] }), 4);
  assert.equal(count({ length: [0.05, 0.2] }), 4);
  assert.equal(count({ box: [-1, 0.029, -1, 1, 1, 1] }), 4); // the top rim
  assert.equal(count({ face: "b:box.top", along: "left" }), 2);
  assert.equal(count({ or: ["b:box.top", "b:box.bottom"] }), 8);
  assert.equal(count({ not: "b:box.top" }), 8);
  assert.equal(count({ and: ["outer", { not: "up" }] }), 8);
  const e = b.edges({ between: ["b:box.top", "b:box.start"] }).items[0].name;
  assert.equal(count("outer", { or: [e, "b:box.bottom"] }), 7);
  assert.match(
    msgOf(() =>
      finish(b, { rules: [{ chamfer: 0.001, edges: "b:box.roof" }] }),
    ),
    /No edge matches face "b:box\.roof"\..*b:box\./,
  );
  assert.match(
    msgOf(() =>
      finish(b, { rules: [{ chamfer: 0.001, edges: { side: "x" } }] }),
    ),
    /Selection field "side" is unknown/,
  );
  b.dispose();
});

test("two rules: later rule takes its edges; fillets and chamfers named apart", () => {
  const b = box();
  const p = finish(b, {
    rules: [
      { chamfer: 0.0005, edges: "outer" },
      { fillet: 0.004, edges: "up" },
    ],
  });
  const names = p.names();
  const uniq = (pre: string) =>
    new Set(names.filter((n) => n.startsWith(pre)).map(base)).size;
  assert.equal(uniq("fin:fillet."), 4);
  assert.equal(uniq("fin:chamfer.b:"), 8);
  assert.equal(finishReport(p)!.done.length, 12);
  assert.ok(p.measure().closed);
  b.dispose();
  p.dispose();
});

test("too large: refused per edge with the largest that works; clamp reduces per edge", () => {
  // a 2 mm plate: its 2 mm faces allow less than a 3 mm chamfer
  const b = box(0.04, 0.002, 0.1);
  const msg = msgOf(() =>
    finish(b, { rules: [{ chamfer: 0.003, edges: "outer" }] }),
  );
  // the 8 edges on the thin faces; the 4 short edges across the thickness have wide faces
  assert.match(msg, /the size is too large for 8 of 12 edges/);
  assert.match(
    msg,
    /"b:box\.bottom\|b:box\.left" \(bottom front, 0\.04 m long\): asked 0\.003 m, largest that works 0\.0009 m/,
  );
  assert.match(msg, /clamp: true/);
  const p = finish(b, { clamp: true, rules: [{ chamfer: 0.003 }] });
  const r = finishReport(p)!;
  assert.equal(r.clamped.length, 8);
  for (const c of r.clamped) assert.equal(c.size, 0.0009);
  assert.equal(r.done.length, 12);
  assert.match(finishDetails(r)[0], /^clamped: ".*" 0\.003 -> 0\.0009 m/);
  b.dispose();
  p.dispose();
});

test("library refusal: applied by face, then edge by edge; failed edges named with place", () => {
  // the real library takes every size that passes the check on these shapes, so a stand-in
  // refuses: any set of more than two edges, and always the top front edge
  const calls: number[] = [];
  const picky = new Proxy(cad, {
    get(t, k) {
      if (k !== "chamfer") return Reflect.get(t, k);
      return (body: ShapeRef, edges: ShapeRef[], d: number | number[]) => {
        calls.push(edges.length);
        const bad = edges.some((e) => {
          const m = cad.edgeInfo(e).mid;
          return m[1] > 0.029 && m[2] > 0.049;
        });
        if (edges.length > 2 || bad)
          throw new CadError("Chamfer failed.", "stand-in refusal");
        return cad.chamfer(body, edges, d);
      };
    },
  });
  const b = box();
  const p = runFinish(picky, "fin", b, {
    rules: [{ chamfer: 0.001, edges: "b:box.top" }],
  });
  const r = finishReport(p)!;
  assert.equal(r.asked, 4);
  assert.equal(r.done.length, 3);
  assert.equal(r.refused.length, 1);
  assert.equal(r.refused[0].edge, "b:box.left|b:box.top");
  assert.match(r.refused[0].why, /refused it at the top front/);
  assert.ok(p.measure().closed);
  assert.equal(
    finishLine(r),
    'finish "fin": 4 edges asked, 3 done, 0 clamped, 1 refused (why: 1 the library refused the size there); 3 new faces; closed',
  );
  assert.match(
    finishDetails(r)[0],
    /^refused: "b:box\.left\|b:box\.top" \(chamfer 0\.001 m\) at \(0, 0\.03, 0\.05\) m/,
  );
  // one try of all 4, then halves of 2, then edge by edge where a half fails
  assert.deepEqual(calls.slice(0, 2), [4, 2]);
  b.dispose();
  p.dispose();
});

test("pattern copies: a kind of edge refused alone is not tried again; short edges are tried once alone", () => {
  // a stand-in that refuses every edge running along Z, and counts the edges it is sent
  const sent: number[] = [];
  const picky = new Proxy(cad, {
    get(t, k) {
      if (k !== "chamfer") return Reflect.get(t, k);
      return (body: ShapeRef, edges: ShapeRef[], d: number | number[]) => {
        sent.push(edges.length);
        if (
          edges.some((e) => {
            const i = cad.edgeInfo(e);
            return Math.abs(i.end[2] - i.start[2]) > 1e-6;
          })
        )
          throw new CadError("Chamfer failed.", "stand-in refusal");
        return cad.chamfer(body, edges, d);
      };
    },
  });
  const b = box();
  const p = runFinish(picky, "fin", b, {
    rules: [{ chamfer: 0.001, edges: "outer" }],
  });
  const r = finishReport(p)!;
  assert.equal(r.done.length, 8);
  assert.equal(r.refused.length, 4);
  // the four Z edges are four kinds: each is refused alone and probed once (5 halvings)
  assert.ok(sent.length <= 40, `${sent.length} library calls`);
  assert.equal(
    edgeKind("rail.3:wall.0|rail.3:wall.1#2"),
    "rail.*:wall.0|rail.*:wall.1",
  );
  p.dispose();
  // a box whose four short edges are 1 mm: a 0.6 mm chamfer on them is too short; when the
  // set fails they are left out of it and tried once alone, never probed; a stand-in refuses them
  const short: number[] = [];
  const noShort = new Proxy(cad, {
    get(t, k) {
      if (k !== "chamfer") return Reflect.get(t, k);
      return (body: ShapeRef, edges: ShapeRef[], d: number | number[]) => {
        short.push(edges.length);
        if (edges.some((e) => cad.edgeInfo(e).length < 0.002))
          throw new CadError("Chamfer failed.", "stand-in refusal");
        return cad.chamfer(body, edges, d);
      };
    },
  });
  const thin = box(0.001, 0.03, 0.1, "t");
  const q = runFinish(noShort, "fin", thin, {
    rules: [{ chamfer: 0.0006, edges: { length: [0, 0.002] } }],
  });
  const rq = finishReport(q)!;
  assert.equal(rq.asked, 4);
  assert.equal(rq.refused.length, 4, JSON.stringify(rq));
  // the whole set once, then each short edge once alone (no halving, no probes)
  assert.deepEqual(short, [4, 1, 1, 1, 1]);
  assert.ok(rq.refused.every((c) => /^too short/.test(c.why)));
  assert.match(
    finishDetails(rq).at(-1)!,
    /^too short: under twice the size \(4, each tried once alone\): "t:box/,
  );
  b.dispose();
  thin.dispose();
  q.dispose();
});

test("order: finish only in stage finish; a cut after it keeps names or says to move it", () => {
  const b = box();
  const params = { rules: [{ chamfer: 0.001, edges: "b:box.top" }] };
  assert.match(
    msgOf(() =>
      fin.finish({
        op: op("fin", "finish", params, ["b"], "features"),
        params: params as JsonObject,
        inputs: [{ ref: "b", value: b }],
      }),
    ),
    /last stage .*stage: "finish"/,
  );
  const p = finish(b, params);
  const kinds = afterFinish({
    ...exactEvaluator(cad).kinds,
  }) as unknown as Record<string, (a: unknown) => { value: Part }>;
  // a block cut into the front face (z = 0.05), w wide, centred at height y
  const tool = (id: string, y: number, w: number) =>
    Part.extrude(cad, {
      id,
      section: {
        plane: "front",
        at: 0.051,
        start: [-w / 2, y - 0.005],
        segments: [
          { to: [w / 2, y - 0.005] },
          { to: [w / 2, y + 0.005] },
          { to: [-w / 2, y + 0.005] },
        ],
        close: true,
      },
      distance: -0.007,
    });
  // a pocket in the middle of the front face keeps every chamfer name
  const ok = kinds.cut({
    op: op("hole", "cut", {}, ["fin", "t"], "finish"),
    params: {},
    inputs: [
      { ref: "fin", value: p },
      { ref: "t", value: tool("t", 0.015, 0.01) },
    ],
  }).value as Part;
  assert.equal(
    ok.names().filter((n) => n.startsWith("fin:chamfer.")).length,
    4,
  );
  // a cut through the top rim removes a chamfer face: refused with the move
  const bad = msgOf(() =>
    kinds.cut({
      op: op("notch", "cut", {}, ["fin", "t2"], "finish"),
      params: {},
      inputs: [
        { ref: "fin", value: p },
        { ref: "t2", value: tool("t2", 0.03, 0.06) },
      ],
    }),
  );
  assert.match(bad, /removes 1 finish faces of "fin"/);
  assert.match(bad, /moveOp\(doc, "fin", \{ after: "notch" \}\)/);
  ok.dispose();
  p.dispose();
  b.dispose();
});

test("patch through the document: size and parent length change, rules re-resolve, names stable", async () => {
  const ev = {
    kinds: { ...exactEvaluator(cad).kinds, ...forms, ...fin } as never,
    release: (p: Part) => {
      p.dispose();
    },
  };
  const stack = (d: number) => ({
    blocks: [
      {
        name: "box",
        outline: { rect: [d, 0.03], centre: [0, 0.015] },
        plane: "left",
        depth: 0.04,
      },
    ],
  });
  const rules = (s: number) => ({
    rules: [
      { chamfer: s, edges: "outer", except: "b:box.bottom" },
      { fillet: 0.003, edges: { face: "b:box.end", along: "up" } },
    ],
  });
  const docOf = (d: number, s: number) =>
    addOps(
      createDoc({ name: "t", solids: [{ name: "s", kind: "exact" }] }).doc,
      [
        {
          id: "b",
          kind: "stack",
          solid: "s",
          stage: "form",
          params: stack(d) as unknown as JsonObject,
        },
        {
          id: "fin",
          kind: "finish",
          solid: "s",
          stage: "finish",
          inputs: ["b"],
          params: rules(s) as unknown as JsonObject,
        },
      ],
    ).doc;
  const r = new Rebuilder<Part>(ev);
  const d1 = docOf(0.1, 0.0005);
  const first = await r.rebuild(d1);
  assert.ok(first.ok, String(first.error?.message));
  const names1 = [...new Set(first.results.get("fin")!.names())].sort();
  assert.equal(finishReport(first.results.get("fin")!)!.done.length, 8);
  const d2 = patchOps(d1, [
    { id: "fin", params: rules(0.001) as unknown as JsonObject },
  ]).doc;
  const second = await r.rebuild(d2);
  assert.ok(second.ok);
  assert.deepEqual(second.ran, ["fin"]);
  const d3 = patchOps(d2, [
    { id: "b", params: stack(0.16) as unknown as JsonObject },
  ]).doc;
  const third = await r.rebuild(d3);
  assert.ok(third.ok, String(third.error?.message));
  assert.deepEqual(third.ran, ["b", "fin"]);
  const p3 = third.results.get("fin")!;
  assert.deepEqual([...new Set(p3.names())].sort(), names1);
  const e = p3.names().find((n) => n.startsWith("fin:chamfer."))!;
  assert.ok(e);
  const fresh = await new Rebuilder<Part>(ev).rebuild(docOf(0.16, 0.001));
  near(fresh.results.get("fin")!.measure().volume, p3.measure().volume, 1e-12);
  r.dispose();
});

test("runFinish leaves its input unchanged", () => {
  const b = box();
  const v = b.measure().volume;
  const p = runFinish(cad, "fin", b, {});
  assert.equal(b.measure().volume, v);
  assert.ok(p.measure().volume < v);
  b.dispose();
  p.dispose();
});
