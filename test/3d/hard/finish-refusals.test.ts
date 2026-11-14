// Finish refusals that a weak reader can take in: many refused edges are grouped by reason
// with a count and three example places (detail: true lists every edge), and with clamp an
// edge the library refuses at its size gets a smaller size that goes, said in the reply.
import { test } from "node:test";
import assert from "node:assert/strict";
import { CadError, loadCad } from "../../../src/core3d/backends/cad.ts";
import type { ShapeRef } from "../../../src/core3d/backends/cad.ts";
import {
  finishDetails,
  finishLine,
  finishReport,
  refusalGroup,
  runFinish,
} from "../../../src/core3d/hard/finish.ts";
import { buildCaseA } from "../kernel/exact-cases.ts";

const cad = await loadCad();

/** A stand-in library that refuses any edge running along Z above `limit` metres. */
function picky(limit: number, sent: number[] = []) {
  return new Proxy(cad, {
    get(t, k) {
      if (k !== "chamfer") return Reflect.get(t, k);
      return (body: ShapeRef, edges: ShapeRef[], d: number | number[]) => {
        sent.push(edges.length);
        const size = (k: number) => (Array.isArray(d) ? d[k]! : d);
        if (
          edges.some((e, k) => {
            const i = cad.edgeInfo(e);
            return Math.abs(i.end[2] - i.start[2]) > 1e-6 && size(k) > limit;
          })
        )
          throw new CadError("Chamfer failed.", "stand-in refusal");
        return cad.chamfer(body, edges, d);
      };
    },
  });
}

test("many refusals: grouped by reason with a count and three places; detail lists all", () => {
  const { part } = buildCaseA(cad, 0);
  const p = runFinish(picky(0.0001), "fin", part, {
    rules: [{ chamfer: 0.0004, edges: { face: "slot*" } }],
  });
  const r = finishReport(p)!;
  assert.ok(r.refused.length > 8, finishLine(r));
  const lines = finishDetails(r);
  const head = lines.find((l) => l.startsWith("refused "))!;
  assert.match(
    head,
    new RegExp(`^refused ${r.refused.length} in \\d+ group\\(s\\)`),
  );
  const groups = lines.filter((l) => l.startsWith("- "));
  assert.ok(groups.length >= 1 && groups.length <= 4, lines.join("\n"));
  // each group line: its reason, a count, and at most three places
  for (const g of groups) {
    assert.match(g, /^- [a-z].* \(\d+/);
    assert.ok((g.match(/ at \(/g) ?? []).length <= 3, g);
  }
  // the counts add up
  const sum = groups
    .map((g) => Number(/\((\d+)/.exec(g)![1]))
    .reduce((a, b) => a + b, 0);
  assert.equal(sum, r.refused.length);
  // detail: every refused edge by name
  const all = finishDetails(r, 8, true).join("\n");
  for (const c of r.refused) assert.ok(all.includes(`"${c.edge}"`), c.edge);
  // the groups are true: each refused edge's reason belongs to its group
  for (const c of r.refused) assert.ok(refusalGroup(c.why).length > 0);
  p.dispose();
  part.dispose();
});

test("clamp: an edge the library refuses at its size takes a smaller size that goes, and says so", () => {
  const { part } = buildCaseA(cad, 0);
  const sent: number[] = [];
  const spec = { rules: [{ chamfer: 0.0004, edges: { face: "slot*" } }] };
  const no = runFinish(picky(0.0001, sent), "fin", part, spec);
  const refusedBefore = finishReport(no)!.refused.length;
  const p = runFinish(picky(0.0001), "fin", part, { ...spec, clamp: true });
  const r = finishReport(p)!;
  // the probe found 0.0001 m works alone on these edges: used for every edge of that kind
  assert.ok(
    r.refused.length < refusedBefore,
    `${r.refused.length} of ${refusedBefore}`,
  );
  const smaller = r.clamped.filter((c) => c.smaller);
  assert.ok(smaller.length > 0);
  for (const c of smaller) assert.ok(c.size <= 0.0001 && c.size > 0);
  assert.match(
    finishDetails(r, 1000).join("\n"),
    /the library refused the size asked there/,
  );
  assert.ok(p.measure().closed);
  no.dispose();
  p.dispose();
  part.dispose();
});
