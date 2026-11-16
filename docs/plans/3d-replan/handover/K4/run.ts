// K4 runner (not product code): builds, surfaces, exports and sheets the named pieces.
//   node docs/plans/3d-replan/handover/K4/run.ts <round dir> <name> [<name> ...]
// Writes <round dir>/<name>/<name>.glb, its log, and <round dir>/sheets/<name>.png; appends a
// line per piece to <round dir>/facts.tsv (a piece that fails is logged and the next one runs).
import fs from "node:fs";
import path from "node:path";
import { make, sheet, closeStudio } from "./kit.ts";
import { VILLAGE } from "./village.ts";
import { GLADE } from "./glade.ts";

const [dir, ...names] = process.argv.slice(2);
if (!dir || !names.length)
  throw new Error("usage: run.ts <round dir> <name> ...");
const ALL = { ...VILLAGE, ...GLADE };
fs.mkdirSync(dir, { recursive: true });
for (const n of names) {
  const f = ALL[n];
  if (!f)
    throw new Error(`no piece ${n}; pieces: ${Object.keys(ALL).join(", ")}`);
  const t0 = performance.now();
  try {
    const piece = f();
    const m = await make(piece.prop, {
      top: piece.budget > 900 ? 1024 : 512,
      ...piece.opts,
      out: path.join(dir, n),
    });
    await sheet(m.file, piece.shots, path.join(dir, "sheets", `${n}.png`), {
      title: `${n}: ${m.triangles} triangles (budget ${piece.budget}), ${(m.bytes / 1e6).toFixed(2)} MB`,
    });
    const s = ((performance.now() - t0) / 1000).toFixed(0);
    const b = m.box;
    fs.appendFileSync(
      path.join(dir, "facts.tsv"),
      `${n}\t${m.triangles}\t${piece.budget}\t${(m.bytes / 1e6).toFixed(2)}\t${b.min.map((v) => v.toFixed(2))}\t${b.max.map((v) => v.toFixed(2))}\t${s} s\n`,
    );
  } catch (e) {
    console.log(
      `FAILED ${n}: ${String((e as Error).stack ?? e).slice(0, 1500)}`,
    );
    fs.appendFileSync(
      path.join(dir, "facts.tsv"),
      `${n}\tFAILED\t${String((e as Error).message).slice(0, 300)}\n`,
    );
  }
}
await closeStudio();
process.exit(0);
