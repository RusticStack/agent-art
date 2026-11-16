// H4 development: the base rig's corrective replies whose name matches a pattern.
// Usage: node corrective-lines.ts <sex> <fold|volume> <regex>
import { loadBase } from "../../../../../src/core3d/human/base.ts";
import type { Sex } from "../../../../../src/core3d/human/base.ts";
import { baseRig } from "../../../../../src/core3d/human/rig.ts";

const [sex, target, re] = process.argv.slice(2) as [
  Sex,
  "fold" | "volume",
  string,
];
const r = baseRig(loadBase(sex), { target });
for (const l of r.reply.split("\n")) if (new RegExp(re).test(l)) console.log(l);
