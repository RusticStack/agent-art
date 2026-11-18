// P7.10 face route: the head template built for a base, from the published smooth reference S
// (head-smooth-<sex>.json) only, so the bases can carry the head without the head reading back its
// own frame. The frame (the eye landmark and head height of the bases the template was stated on)
// is fixed here; the corners are cast once on the female's warped S and read on either sex's.
import { loadHeadSurface } from "./head-surface.ts";
import {
  buildTemplate,
  castTemplate,
  warpSurface,
  type Anchor,
  type Frame,
  type TemplateMesh,
} from "./head-fit.ts";
import { HEAD_SHAPE } from "./head-template.ts";

/** The frame of each base the template was stated on (eye landmark at x = 0; head height / 207.2 mm). */
export const TEMPLATE_FRAME: Record<"female" | "male", Frame> = {
  female: {
    eye: [0, 1.5520922707341076, 0.12154224231857452],
    scale: 0.9997944696824024,
  },
  male: {
    eye: [0, 1.6673465697375267, 0.13831718935336312],
    scale: 1.093692290793445,
  },
};

const surfaces = new Map<string, ReturnType<typeof loadHeadSurface>>();
/** S of a base, warped to the stated proportions (or not). */
export function templateSurface(sex: "female" | "male", warp = true) {
  const key = sex + warp;
  if (!surfaces.has(key)) {
    const S = loadHeadSurface(sex);
    surfaces.set(
      key,
      warp ? warpSurface(S, TEMPLATE_FRAME[sex], HEAD_SHAPE[sex]) : S,
    );
  }
  return surfaces.get(key)!;
}

const anchors = new Map<boolean, Record<string, Anchor>>();
const heads = new Map<string, TemplateMesh>();
/** The head template on a base (cached). */
export function templateHead(
  sex: "female" | "male",
  warp = true,
): TemplateMesh {
  const key = sex + warp;
  if (!heads.has(key)) {
    if (!anchors.has(warp))
      anchors.set(
        warp,
        castTemplate(templateSurface("female", warp), TEMPLATE_FRAME.female),
      );
    const m = buildTemplate(
      templateSurface(sex, warp),
      anchors.get(warp)!,
      TEMPLATE_FRAME[sex],
      { sex },
    );
    // one topology on both bases: the male takes the female's split diagonals (its corners are its own)
    if (sex === "male") {
      const w = templateHead("female", warp);
      heads.set(key, { ...m, T: w.T, zone: w.zone, planeOf: w.planeOf });
    } else heads.set(key, m);
  }
  return heads.get(key)!;
}
