// Armour built in order, each piece over what it names: a cheek piece over the helmet shell, side
// plates over the centre plate, the plates over the carrier and the clothing.
import type { WearBody } from "../body.ts";
import { leafSet } from "../body.ts";
import type { WearPiece } from "../soft.ts";
import type { ArmourPiece, ArmourSpec } from "./plate.ts";
import { buildArmour } from "./plate.ts";
import type { FitPose } from "../fit.ts";
import { fixFit } from "../fit.ts";
import { fixArmour } from "./fix.ts";
import type { FormPlateSpec, FormSpec } from "./form.ts";
import { buildForm, buildFormPlate } from "./form.ts";
import type { HelmetSpec } from "./helmet-form.ts";
import { buildHelmetForm } from "./helmet-form.ts";
import type { StatedSpec } from "./stated.ts";
import { buildStated } from "./stated.ts";

/** Any armour statement: a plate on the body, a form, a plate on a form, a helmet form, a stated model. */
export type AnySpec =
  ArmourSpec | FormSpec | FormPlateSpec | HelmetSpec | StatedSpec;

/** One piece of a stack: its statement and the names of earlier pieces it lies over. */
export interface StackEntry {
  spec: AnySpec;
  /** Earlier pieces of the stack it stands over ("all" for every one). */
  over?: string[] | "all";
}

/**
 * Builds the entries in order over `under` (clothing) and `extra` meshes (pressed hair): each
 * entry also stands over the earlier entries it names.
 * `buildStack(body, [{ spec: helmet_heavy }, { spec: cheek_heavy, over: ["helmet_heavy"] }], [suit])`.
 */
export function buildStack(
  body: WearBody,
  entries: StackEntry[],
  under: WearPiece[] = [],
  extra: { positions: ArrayLike<number>; triangles: ArrayLike<number> }[] = [],
): ArmourPiece[] {
  const out: ArmourPiece[] = [];
  for (const e of entries) {
    const names = e.over === "all" ? out.map((p) => p.name) : (e.over ?? []);
    const over = names.map((n) => {
      const p = out.find((q) => q.name === n);
      if (!p)
        throw new Error(
          `armour stack: ${e.spec.name} lies over "${n}", which is not built before it; list it earlier`,
        );
      return p;
    });
    out.push(buildPiece(body, e.spec, [...under, ...over], extra));
  }
  return out;
}

/** Builds one statement of any kind (a form, a plate on a form, a helmet form, a plate). */
export function buildPiece(
  body: WearBody,
  spec: AnySpec,
  under: WearPiece[] = [],
  extra: { positions: ArrayLike<number>; triangles: ArrayLike<number> }[] = [],
): ArmourPiece {
  if ("stated" in spec) return buildStated(body, spec, under);
  if ("stations" in spec) return buildForm(body, spec);
  if ("on" in spec) return buildFormPlate(body, spec, under);
  if ("helmet" in spec) return buildHelmetForm(body, spec);
  return buildArmour(body, spec, under, extra);
}

/** A rigid piece of the form kind (a form, a plate on a form, a helmet, a stated model): built clear, never fixed. */
export const isFormKind = (spec: AnySpec) =>
  "stations" in spec || "on" in spec || "helmet" in spec || "stated" in spec;

/**
 * The clothing pieces a statement lies on: those anchored on its regions (a gloved hand near the
 * helmet is a contact, not a layer under it). All of them when the statement names no regions.
 */
export function clothingUnder(
  body: WearBody,
  spec: AnySpec,
  under: WearPiece[],
): WearPiece[] {
  const regions = "regions" in spec ? spec.regions : undefined;
  const leaves = regions?.length ? leafSet(body, regions) : null;
  if (!leaves) return under;
  return under.filter((u) => {
    for (let v = 0; v < u.anchors.tri.length; v++)
      if (leaves.has(body.leafOfFace[u.anchors.tri[v]])) return true;
    return false;
  });
}

/**
 * The fit fix of a built stack in the poses: a plate rides out as one (`fixArmour`), a body-bound
 * piece (a carrier) takes the cloth fix (`fixFit`); each over the clothing and the pieces it lies over.
 */
export function fixStack(
  body: WearBody,
  pieces: ArmourPiece[],
  entries: StackEntry[],
  poses: FitPose[],
  under: WearPiece[] = [],
): { pieces: ArmourPiece[]; reply: string } {
  const out: ArmourPiece[] = [];
  const lines: string[] = [];
  pieces.forEach((p, i) => {
    const e = entries[i];
    const names = e.over === "all" ? out.map((q) => q.name) : (e.over ?? []);
    const over = out.filter((q) => names.includes(q.name));
    const mine = clothingUnder(body, e.spec, under);
    if (isFormKind(e.spec)) {
      out.push(p);
      lines.push(`${p.name}: a form piece, built clear (not fixed)`);
    } else if ("bind" in e.spec && e.spec.bind === "body") {
      const r = fixFit(body, p, { poses, under: [...mine, ...over] });
      out.push({ ...p, ...r.piece } as ArmourPiece);
      lines.push(r.reply.split("\n")[0]);
    } else {
      const r = fixArmour(body, p, { poses, under: [...mine, ...over] });
      out.push(r.piece);
      lines.push(r.reply.split("\n")[0]);
    }
  });
  return { pieces: out, reply: lines.join("\n") };
}
