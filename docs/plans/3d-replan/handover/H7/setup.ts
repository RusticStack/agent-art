// H7 proof set-up (development time): a painted base body, its rig, and the arms rigs for the two
// stand-ins; the paint for the frame renders (skin from the body's atlas, weapon parts flat, cut
// caps orange so a cut in view shows).
import { loadBase } from "../../../../../src/core3d/human/base.ts";
import type { Sex } from "../../../../../src/core3d/human/base.ts";
import { baseRig } from "../../../../../src/core3d/human/rig.ts";
import { paintSkin } from "../../../../../src/core3d/human/skin.ts";
import { landmarkAt } from "../../../../../src/core3d/soft/fixed/mesh.ts";
import { fpRig } from "../../../../../src/core3d/rig/fparms.ts";
import type { FpRig } from "../../../../../src/core3d/rig/fparms.ts";
import type { V3 } from "../../../../../src/core3d/rig/math.ts";
import type { Paint } from "./render.ts";
import { pistolGun, rifleGun } from "./standins.ts";

export function person(sex: Sex) {
  const f = loadBase(sex);
  const r = baseRig(f);
  const h = { mesh: { positions: f.positions, triangles: f.triangles }, sk: r.skeleton, w: r.weights, correctives: r.correctives };
  const eye = landmarkAt(f, "right_eye") as V3;
  const maps = paintSkin(f, { size: 1024, uv: f.carried.uv! }, { tone: sex === "male" ? 0.5 : 0.3 });
  return { f, h, eye, maps, uv: f.carried.uv! };
}

export function rigs(p: ReturnType<typeof person>, opts: { scale?: number; cut?: number } = {}) {
  const rifle = fpRig(p.h, { gun: rifleGun(), eye: p.eye, ...opts });
  const pistol = fpRig(p.h, { gun: pistolGun(), eye: p.eye, ...opts });
  return { rifle, pistol };
}

const GUN: Record<string, V3> = {
  weapon: [0.2, 0.215, 0.23],
  weapon_magazine: [0.13, 0.135, 0.14],
  weapon_bolt: [0.33, 0.34, 0.35],
};

export function paintOf(rig: FpRig, p: ReturnType<typeof person>): Paint {
  return {
    colour: (t) => {
      if (t >= rig.armsT) {
        const part = rig.parts.find((x) => t >= x.t0 && t < x.t1);
        return GUN[part?.name ?? "weapon"];
      }
      return rig.triFrom[t] < 0 ? [1, 0.55, 0.1] : null;
    },
    uv: (t) => {
      if (t >= rig.armsT || rig.triFrom[t] < 0) return null;
      const b = rig.triFrom[t];
      return Array.from(p.uv.slice(6 * b, 6 * b + 6));
    },
    tex: { size: p.maps.size, rgba: p.maps.baseColor },
  };
}
