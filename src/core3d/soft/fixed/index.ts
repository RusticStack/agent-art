// Fixed-topology mode: freeze a body, then shape it (sculpt, proportion handles) and give it
// morphs without ever changing its vertices, faces or their ids. See handover note H1.
export type {
  FixedMesh,
  FixedRegion,
  FixedLandmark,
  Morph,
  Carried,
  FreezeOptions,
  FreezeResult,
  Seed,
} from "./mesh.ts";
export {
  freezeMesh,
  connectivityHash,
  toRegionMesh,
  regionVertices,
  regionFaces,
  landmarkAt,
  surfaceDistance,
  vertexNeighbours,
  mirrorPairs,
  cloneFixed,
  swapSide,
} from "./mesh.ts";
export type {
  RegionStatement,
  LandmarkStatement,
  MirrorStatement,
} from "./names.ts";
export type { SculptStatement, FixedWhere, Falloff } from "./sculpt.ts";
export type { HandleStatement } from "./handles.ts";
export { ringAt } from "./handles.ts";
export type { MorphStatement } from "./morphs.ts";
export {
  posed,
  decode as morphOffsets,
  findMorph,
  morphTargets,
} from "./morphs.ts";
export type {
  FixedStatement,
  FixedResult,
  CarryStatement,
} from "./statements.ts";
export { applyFixed, hashLine } from "./statements.ts";
export { fixedToJSON, fixedFromJSON, FIXED_FORMAT } from "./json.ts";
export type { FixedBody } from "./evaluator.ts";
export {
  fixedBody,
  fixedKinds,
  fixedTopologyKinds,
  freezeIntoDoc,
  isFixed,
} from "./evaluator.ts";
export { facetDense, pointsToMesh, smallestAngle } from "./facet-dense.ts";
export type { DenseFacetInput, DenseFacetResult } from "./facet-dense.ts";
export { cutLoop } from "./dense-loop.ts";
export type { LoopCut, LoopCutSpec } from "./dense-loop.ts";
