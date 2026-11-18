// H8 proof set-up (development time): a person bare or dressed (a long-sleeved top to the wrist and
// full gloves from the wear calls, the body faces under them left out), the arms rigs on the two
// weapons, and the paint (skin from the body's atlas, cloth and gloves flat, weapon parts by their
// own colours, cut caps by the cloth they cut).
import type { Sex } from "../../../../../src/core3d/human/base.ts";
import { paintSkin } from "../../../../../src/core3d/human/skin.ts";
import { landmarkAt } from "../../../../../src/core3d/soft/fixed/mesh.ts";
import { wearBody } from "../../../../../src/core3d/human/wear/body.ts";
import { buildSoft } from "../../../../../src/core3d/human/wear/soft.ts";
import type { WearPiece } from "../../../../../src/core3d/human/wear/soft.ts";
import { PIECES } from "../../../../../src/core3d/human/wear/pieces.ts";
import { KIT } from "../../../../../src/core3d/human/wear/kit.ts";
import { hideMask } from "../../../../../src/core3d/human/wear/hide.ts";
import { fpRig } from "../../../../../src/core3d/rig/fparms.ts";
import type { FpRig } from "../../../../../src/core3d/rig/fparms.ts";
import type { Corrective } from "../../../../../src/core3d/rig/corrective.ts";
import { INFLUENCES } from "../../../../../src/core3d/rig/weights.ts";
import type { V3 } from "../../../../../src/core3d/rig/math.ts";
import type { Paint } from "../H7/render.ts";
import { carbine, pistol } from "./weapons.ts";

export const CLOTH: Record<string, V3> = {
  sleeve: [0.3, 0.33, 0.25],
  glove: [0.33, 0.27, 0.21],
};

export type Dress = "bare" | "dressed";

export function person(sex: Sex, dress: Dress = "dressed") {
  const t0 = performance.now();
  const body = wearBody(sex);
  const f = body.base;
  const eye = landmarkAt(f, "right_eye") as V3;
  const uv = f.carried.uv!;
  const maps = paintSkin(f, { size: 1024, uv }, { tone: sex === "male" ? 0.5 : 0.3 });
  const nb = body.positions.length / 3;
  const pieces: WearPiece[] = [];
  if (dress === "dressed") {
    const top = buildSoft(body, PIECES.longsleeve);
    const gl = buildSoft(body, KIT.glove, [top]);
    const gr = buildSoft(body, KIT.glove_r, [top]);
    pieces.push(top, gl, gr);
  }
  const mask = pieces.length ? hideMask(body, pieces) : null;
  // the joined mesh: visible body faces (all vertices kept), then each piece
  const P: number[] = Array.from(body.positions);
  const T: number[] = [];
  const src: { kind: "body" | "piece"; tri: number; colour?: V3; piece?: number }[] = [];
  const BT = body.triangles;
  for (let t = 0; t < BT.length / 3; t++) {
    if (mask?.hidden[t]) continue;
    T.push(BT[3 * t], BT[3 * t + 1], BT[3 * t + 2]);
    src.push({ kind: "body", tri: t });
  }
  const joints: number[] = Array.from(body.weights.joints);
  const shares: number[] = Array.from(body.weights.shares);
  const offs: number[] = [nb];
  for (const [pk, p] of pieces.entries()) {
    const o = P.length / 3;
    for (let i = 0; i < p.positions.length; i++) P.push(p.positions[i]);
    const colour = p.name.startsWith("glove") ? CLOTH.glove : CLOTH.sleeve;
    for (let t = 0; t < p.triangles.length / 3; t++) {
      T.push(p.triangles[3 * t] + o, p.triangles[3 * t + 1] + o, p.triangles[3 * t + 2] + o);
      src.push({ kind: "piece", tri: t, colour, piece: pk });
    }
    for (let i = 0; i < (p.positions.length / 3) * INFLUENCES; i++) {
      joints.push(p.weights.joints[i]);
      shares.push(p.weights.shares[i]);
    }
    offs.push(P.length / 3);
  }
  const nv = P.length / 3;
  // correctives: the body's, carried on the pieces by name where a piece has the same one
  const correctives: Corrective[] = body.correctives.map((c) => {
    const o = new Float64Array(nv * 3);
    o.set(c.offsets);
    pieces.forEach((p, k) => {
      const pc = p.correctives.find((x) => x.name === c.name);
      if (pc) o.set(pc.offsets, offs[k] * 3);
    });
    return { ...c, offsets: o };
  });
  const h = {
    mesh: { positions: Float64Array.from(P), triangles: Uint32Array.from(T) },
    sk: body.skeleton,
    w: { joints: Int16Array.from(joints), shares: Float64Array.from(shares) },
    correctives,
  };
  return { sex, dress, body, f, h, eye, maps, uv, src, pieces, ms: performance.now() - t0 };
}

export type Person = ReturnType<typeof person>;

export function rigs(p: Person, opts: { scale?: number; cut?: number } = {}) {
  const rifleGun = carbine(),
    pistolGun = pistol();
  const rifle = fpRig(p.h, { gun: rifleGun, eye: p.eye, ...opts });
  const pist = fpRig(p.h, { gun: pistolGun, eye: p.eye, ...opts });
  return { rifle, pistol: pist, guns: { rifle: rifleGun, pistol: pistolGun } };
}

export function paintOf(rig: FpRig, p: Person, colours: { body: V3[]; magazine: V3[]; bolt: V3[] }): Paint {
  return {
    colour: (t) => {
      if (t >= rig.armsT) {
        const part = rig.parts.find((x) => t >= x.t0 && t < x.t1)!;
        const list = part.name === "weapon" ? colours.body : part.name === "weapon_magazine" ? colours.magazine : colours.bolt;
        return list[t - part.t0] ?? [0.2, 0.2, 0.2];
      }
      const j = rig.triFrom[t];
      if (j < 0) return p.dress === "dressed" ? CLOTH.sleeve : [1, 0.55, 0.1];
      const s = p.src[j];
      return s.kind === "piece" ? s.colour! : null;
    },
    uv: (t) => {
      if (t >= rig.armsT || rig.triFrom[t] < 0) return null;
      const s = p.src[rig.triFrom[t]];
      if (s.kind !== "body") return null;
      return Array.from(p.uv.slice(6 * s.tri, 6 * s.tri + 6));
    },
    tex: { size: p.maps.size, rgba: p.maps.baseColor },
  };
}
