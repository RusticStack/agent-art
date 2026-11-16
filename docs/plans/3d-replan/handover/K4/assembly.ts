// K4 joining proof (not product code): one deck ring round a stand-in trunk, from the kit's own
// pieces placed as the kit list's joining rules say: eight deck segments (stated at this trunk's
// radii, where the game scales one segment), a brace under each, railings along the edge except
// at the bridge gap, a bridge anchor and six bridge segments hung on a 4 % sag, an open hut.
//   node docs/plans/3d-replan/handover/K4/assembly.ts <out dir>
import path from "node:path";
import { Prop, make, sheet, closeStudio } from "./kit.ts";
import type { V3 } from "./kit.ts";
import {
  bridgeAnchor,
  bridgeSegment,
  deckBrace,
  openHut,
  railing,
  trunkDeck,
} from "./village.ts";

const out = process.argv[2] ?? "C:/dev-overflow/claude-tmp/K4/assembly";
const TR = 2.0; // the stand-in trunk's radius
const IN = TR + 0.1,
  OUT = 6.5; // the deck's inner edge 0.1 m off the bark, the outer edge at V1's 6.5 m
const A = new Prop("deck_ring");
const place = (pre: string, rot: number, t: V3, f: () => unknown) => {
  Prop.ctx = { target: A, pre, rot, t };
  try {
    f();
  } finally {
    Prop.ctx = null;
  }
};
const D = Math.PI / 180;
const at = (r: number, deg: number, y: number): V3 => [
  r * Math.cos(deg * D),
  y,
  r * Math.sin(deg * D),
];

// the stand-in trunk (bark), 16 m of it round the deck
A.turned(
  "trunk",
  "bark",
  [0, -9, 0],
  [0, 7, 0],
  [
    [0, TR * 1.08],
    [6, TR],
    [16, TR * 0.94],
  ],
  16,
);
for (let k = 0; k < 8; k++) {
  place(`d${k}_`, 45 * k, [0, 0, 0], () => trunkDeck(IN, OUT));
  // the brace under the middle of each segment: its local +Z turned to point outward
  const phi = 45 * k + 22.5;
  place(`b${k}_`, phi - 90, at(TR, phi, -3.0), () => deckBrace());
}
// railings along the outer edge, every 18 degrees, but not at the bridge (0 degrees) or the hut's door
for (let k = 1; k < 20; k++) {
  const phi = k * 18;
  if (phi > 105 && phi < 165) continue; // the hut stands here; its open side faces the rail gap
  place(`r${k}_`, phi + 90, at(OUT - 0.15, phi, 0), () => railing());
}
// the bridge: anchor on the edge at 0 degrees, segments chained outward (+X) on a 4 % sag
place("an_", 90, at(OUT - 0.2, 0, 0), () => bridgeAnchor());
const span = 13,
  sag = 0.04 * span;
for (let k = 0; k < 6; k++) {
  const s = k / span;
  const y = -4 * sag * s * (1 - s);
  place(`s${k}_`, 90, [OUT + k, y, 0], () => bridgeSegment());
}
// the hut on the deck at 135 degrees, its open side (-Z) toward the deck's walkway (tangential)
place("hut_", 135 - 90 + 180, at(4.3, 135, 0), () => openHut());

const m = await make(A, { out, top: 2048, rays: 8 });
const box = (a: V3, b: V3): [V3, V3] => [a, b];
await sheet(
  m.file,
  [
    { label: "the ring from above", view: { az: 30, el: 45 } },
    { label: "from below: braces carry the deck", view: { az: 60, el: -20 } },
    { label: "side, at deck level", view: { az: 0, el: 5 } },
    {
      label: "close: bridge meets the anchor and rail",
      view: { az: 120, el: 20 },
      box: box([5.4, -0.6, -2.5], [8.8, 1.6, 2.0]),
    },
    {
      label: "close: deck edge, joist ends, brace top",
      view: { az: 200, el: -10 },
      box: box([-7.2, -1.2, -2.2], [-4.0, 1.3, 2.2]),
    },
    {
      label: "close: the hut on the deck",
      view: { az: 30, el: 20 },
      box: box([-6.8, -0.4, 0.6], [-0.8, 4.5, 6.8]),
    },
  ],
  path.join(out, "deck_ring.png"),
  { title: `joining proof: ${m.triangles} triangles` },
);
await closeStudio();
process.exit(0);
