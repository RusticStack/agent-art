// The union's hidden-face counts are kept on disk per pair of bodies: a new builder (as a new
// process) after a late change of one body counts only the pairs that body is in, reads the
// rest from the store, and gives the same counts as a build without the store.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { loadCad } from "../../../src/core3d/backends/cad.ts";
import { HardBuilder, buildReply } from "../../../src/core3d/hard/build.ts";
import { refLines } from "../../../src/core3d/hard/refs.ts";
import { Part } from "../../../src/core3d/kernel/exact/part.ts";
import { assembly, assemblyDoc } from "./assembly-bodies.ts";

const cad = await loadCad();

const unionLine = (r: Awaited<ReturnType<HardBuilder["build"]>>) => {
  const g = r.results.get("asm") as Part;
  return refLines(g).find((l) => /separate closed bodies/.test(l))!;
};
const num = (re: RegExp, s: string) => Number(re.exec(s)?.[1]);

test("hidden faces: unchanged pairs read from the store in a new builder; the counts agree", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aa-hidden-"));
  const doc = (top?: number) =>
    assemblyDoc(
      assembly({
        plain: 12,
        shaped: 2,
        finish: 0,
        ...(top ? { blockTop: top } : {}),
      }),
    );
  const a = new HardBuilder(cad, { disk: dir });
  const r1 = await a.build(doc());
  assert.ok(r1.ok, buildReply(r1).join("\n"));
  const l1 = unionLine(r1);
  assert.ok(fs.existsSync(path.join(dir, "hidden-pairs.json")), l1);
  const pairs1 = num(/\((\d+) pair\(s\) counted/, l1);
  assert.ok(pairs1 > 2, l1);
  a.dispose();
  // a new builder, one block changed: only the pairs with that block are counted again
  const b = new HardBuilder(cad, { disk: dir });
  const r2 = await b.build(doc(0.037));
  const l2 = unionLine(r2);
  const counted = num(/\((\d+) pair\(s\) counted/, l2);
  const read = num(/(\d+) read from the store/, l2);
  assert.ok(read > 0 && counted < pairs1, l2);
  // the block and the bodies its box meets, both ways
  assert.ok(counted <= 8, l2);
  b.dispose();
  // the same change without a store: the same number of hidden faces
  const c = new HardBuilder(cad);
  const r3 = await c.build(doc(0.037));
  const hid = (l: string) => num(/; (\d+) face\(s\) hidden inside overlaps/, l);
  assert.equal(hid(unionLine(r3)), hid(l2));
  c.dispose();
  fs.rmSync(dir, { recursive: true, force: true });
});
