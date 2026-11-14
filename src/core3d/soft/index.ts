// Soft bodies: skins from sections, blended volumes, sculpt statements, joined hulls.
export type * from "./types.ts";
export { buildSkin, resolveLandmark, sectionPositions } from "./skin.ts";
export type {
  SkinSpec,
  SkinSection,
  EndSpec,
  SpineSpec,
  LandmarkSpec,
} from "./skin.ts";
export type { OutlineSpec, PolyPoint } from "./outline.ts";
export { buildBlend, meshField } from "./blend.ts";
export type { BlendSpec, BlendPrimitive } from "./blend.ts";
export { sculpt, sculptAll } from "./sculpt.ts";
export type { SculptOp, SculptWhere, SculptResult, Falloff } from "./sculpt.ts";
export {
  joinBodies,
  facetBody,
  seededFacetBody,
  mirrorPair,
  insideMesh,
} from "./join.ts";
export type { FacetedBody } from "./facet-body.ts";
export { facetSkinSpec } from "./facet-skin.ts";
export type {
  CornerRule,
  StationRule,
  StructuredOptions,
  StructuredReport,
} from "./facet-skin.ts";
export { mendSeams } from "./seams.ts";
export type { JoinPart, JoinReport, FacetBodyOptions } from "./join.ts";
export { skinHandles, skinFreeSpecs } from "./handles.ts";
export type { ProportionHandle } from "./handles.ts";
export { softKinds, buildSoftEvaluator } from "./evaluator.ts";
export { buildFacets } from "./facets.ts";
export type { FacetsSpec, FacetView, CloseRule } from "./facets.ts";
export {
  buildFromViews,
  familyHalf,
  blendHalf,
  FAMILIES,
} from "./fromviews.ts";
export type {
  FromViewsSpec,
  FromViewsInfo,
  SectionShape,
  StatedSection,
  CreaseSpec,
  BumpSpec,
  Family,
} from "./fromviews.ts";
export { runIn, continueInto } from "./runin.ts";
export { buildRails, buildRailsGroup } from "./rails.ts";
export type {
  RailsSpec,
  RailSpec,
  RailFromViews,
  RailPointOn,
  RailsBody,
  RailsInfo,
  RailsGroupResult,
} from "./rails.ts";
export type { RailsEnd, RailsEndSpec } from "./rails-ends.ts";
