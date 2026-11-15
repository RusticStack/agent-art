// P2.28 generated proof: fills findings.json from what the sheets show (opened one by one), then
// runs closeupsCheck.   node docs/plans/3d-replan/handover/P2.28/proof-findings.ts <out dir>
import fs from "node:fs";
import path from "node:path";
import { closeupsCheck } from "../../../../../src/core3d/compare/closeups.ts";
import type { FindingsFile } from "../../../../../src/core3d/compare/closeups-findings.ts";

const out = process.argv[2] ?? "proof-out";
const file = path.join(out, "findings.json");
const f = JSON.parse(fs.readFileSync(file, "utf8")) as FindingsFile;
const SEEN: Record<
  string,
  Partial<
    Record<"shape" | "edges" | "missing" | "extra" | "surface", string>
  > & { kinds?: string[] }
> = {
  "tile r1c0": {
    missing:
      "1 socket bolt: the picture has two in the row here (at 20 and 40 mm), the model one (at 20 mm); the 40 mm bolt and its counterbore are missing",
    kinds: ["missing hardware"],
  },
  "tile r1c1": {
    shape:
      "the two socket bolts' washers are smaller in the model: about 6.8 mm across against 8.5 mm in the picture",
    kinds: ["wrong size"],
  },
  "part bolts.0": {
    shape: "washer about 6.8 mm across, the picture's 8.5 mm; the head agrees",
    kinds: ["wrong size"],
  },
  "part bolts.1": {
    shape: "washer about 6.8 mm across, the picture's 8.5 mm; the head agrees",
    kinds: ["wrong size"],
  },
  "part bolts_seat.0": {
    shape:
      "the counterbore is smaller with the smaller washer (about 7.4 mm across against 9.1 mm)",
    kinds: ["wrong size"],
  },
  "part bolts_seat.1": {
    shape:
      "the counterbore is smaller with the smaller washer (about 7.4 mm across against 9.1 mm)",
    kinds: ["wrong size"],
  },
  "tile r0c2": {
    shape:
      "the toothed ring has about half the slanted teeth of the picture's: 12 against 24 round",
    kinds: ["wrong count"],
  },
  "part ring": {
    shape:
      "12 slanted teeth round against the picture's 24: each tooth twice as wide, half as many lines across the face",
    kinds: ["wrong count"],
  },
};
for (const s of f.sheets) {
  const k = SEEN[s.sheet] ?? {};
  s.shape = k.shape ?? "agrees";
  s.edges = k.edges ?? "agrees";
  s.missing = k.missing ?? "nothing seen";
  s.extra = k.extra ?? "nothing seen";
  s.surface = k.surface ?? "agrees";
  if (k.kinds) s.kinds = k.kinds;
}
fs.writeFileSync(file, JSON.stringify(f, null, 2));
console.log(closeupsCheck(file).lines.join("\n"));
