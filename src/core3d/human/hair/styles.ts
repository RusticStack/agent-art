// The starter library: hair styles and beards as statements (build.ts). Every value is in metres
// or scalp / jaw coordinates, so each style fits both bases and every morphed person. A style is
// a starting point: copy it and change a value.
import type { HairStatement } from "./build.ts";

export const HAIR_STYLES: Record<string, HairStatement> = {
  crop: {
    name: "crop",
    parts: [
      {
        part: "cap",
        top: 0.011,
        front: 0.009,
        side: 0.005,
        back: 0.007,
        nape: 0.003,
        lumps: 0.18,
      },
    ],
  },
  swept_back: {
    name: "swept_back",
    hairline: { temples: 0.016 },
    parts: [
      {
        part: "cap",
        top: 0.014,
        front: 0.016,
        side: 0.005,
        back: 0.009,
        nape: 0.004,
        blend: [0.25, 0.9],
      },
      {
        part: "lock",
        at: [0, 0.96],
        flow: "back",
        length: 0.15,
        width: 0.06,
        thick: 0.016,
        rise: 0.01,
        fall: 0,
        hug: 0.06,
        tip: "chisel",
        sides: 5,
      },
      {
        part: "locks",
        from: [14, 0.94],
        to: [42, 0.86],
        count: 2,
        flow: "back",
        turn: 6,
        length: 0.14,
        width: 0.05,
        thick: 0.014,
        rise: 0.007,
        fall: 0,
        hug: 0.06,
        tip: "chisel",
        sides: 5,
      },
    ],
  },
  low_tail: {
    name: "low_tail",
    parts: [
      {
        part: "cap",
        top: 0.012,
        front: 0.01,
        side: 0.009,
        back: 0.011,
        nape: 0.007,
      },
      {
        part: "locks",
        from: [55, 0.95],
        to: [140, 0.92],
        count: 3,
        flow: { to: [180, 0.85] },
        length: 0.1,
        width: 0.04,
        thick: 0.008,
        fall: 0,
        hug: 0.08,
      },
      {
        part: "lock",
        at: [180, 0.82],
        flow: "down",
        lift: 0.01,
        length: 0.22,
        width: 0.055,
        thick: 0.045,
        fall: 1,
        tie: 0.07,
        bones: 3,
        sides: 6,
        segments: 5,
        taper: 0.5,
      },
    ],
  },
};

export const BEARDS: Record<string, HairStatement> = {};
