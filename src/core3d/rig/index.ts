// The rig layer: skeleton, automatic weights, weight edit, weight transfer, posing, skinning,
// clips. Takes any triangle mesh in metres (a RegionMesh, or the frozen base body with stable
// vertex ids); weights are per vertex in the mesh's own order.
export type * from "./math.ts";
export {
  buildSkeleton,
  boneFrame,
  boneIndex,
  sideSwap,
  skeletonStatement,
} from "./skeleton.ts";
export type {
  Bone,
  BoneSpec,
  Limits,
  Skeleton,
  SkeletonSpec,
  Socket,
  SocketSpec,
} from "./skeleton.ts";
export { humanoidSkeleton, HUMANOID_LANDMARKS } from "./humanoid.ts";
export type { HumanoidOptions } from "./humanoid.ts";
export {
  autoWeights,
  checkWeights,
  denseOf,
  ownerOf,
  packWeights,
  shareOf,
  INFLUENCES,
} from "./weights.ts";
export type {
  AutoWeightsOptions,
  AutoWeightsResult,
  Weights,
} from "./weights.ts";
export { editWeights, placeMask } from "./edit.ts";
export type { WeightEdit, WeightPlace } from "./edit.ts";
export { transferWeights } from "./transfer.ts";
export type { TransferOptions, TransferResult } from "./transfer.ts";
export {
  buildClip,
  clipTimes,
  forward,
  nodeRotations,
  posedEnds,
  restPose,
  sampleClip,
  skinPositions,
  solvePose,
} from "./pose.ts";
export type {
  BoneAngles,
  Clip,
  ClipSpec,
  Pose,
  PoseResult,
  PoseSpec,
  Posed,
  ReachSpec,
  SkinMethod,
  SkinOptions,
} from "./pose.ts";
export {
  boneColour,
  boneColours,
  combineLooks,
  faceColours,
  heat,
  lookOf,
  weightPicture,
} from "./look.ts";
export type { LookMesh, WeightPictureOptions } from "./look.ts";
export { glbRig, poseGlb } from "./glb.ts";
export type { GlbRigOptions } from "./glb.ts";
export { bandPoint, carriedWeights, namedShares } from "./carried.ts";
export type { BoneNameMap, CarriedWeights } from "./carried.ts";
export {
  bendMeasure,
  crossings,
  measureLine,
  meshVolume,
  resolveContacts,
} from "./measure.ts";
export type { Crossings } from "./measure.ts";
export {
  correctiveWeights,
  makeCorrective,
  mirrorCorrective,
  skinLinear,
  skinWithCorrectives,
  withCorrectives,
} from "./corrective.ts";
export type {
  Corrective,
  CorrectiveDriver,
  MakeCorrectiveOptions,
} from "./corrective.ts";
export {
  FINGER_NAMES,
  boxMesh,
  closeFingers,
  closeThumb,
  skinGap,
  cylinderMesh,
  fingerBones,
  handPose,
  joinMeshes,
  objectDepth,
  openForGrip,
  pistolGripMesh,
  placeHands,
  seatObject,
} from "./grip.ts";
export type {
  Contact,
  FingerName,
  GripObject,
  HandBody,
  HandPoseName,
  HandTarget,
} from "./grip.ts";
export { cutOffsets, cutPart, cutWeights } from "./cut.ts";
export { handShape, opposeThumb, oppositionAngles, thumbTo } from "./thumb.ts";
export type { HandShape, ThumbGoal, ThumbResult } from "./thumb.ts";
export { boneRadius, shoulderPocket, solveHold } from "./hold.ts";
export {
  FP_PRESETS,
  armsKeep,
  fpArms,
  fpCamera,
  fpView,
  frameCheck,
  inFrame,
  placeInView,
} from "./fp.ts";
export type {
  FpCamera,
  FpFrame,
  FpPreset,
  FpReport,
  FpSpec,
  FpWeapon,
} from "./fp.ts";
export type { HoldFrames, HoldReport, HoldSpec, HoldStance } from "./hold.ts";
export {
  FP_COMPOSITIONS,
  WRIST_COMFORT,
  closeHands,
  fpCompose,
  fpForward,
  fpFrame,
  fpRest,
  fpRig,
  fpSkin,
  frameLine,
  gripGoals,
  placeGun,
  setGun,
  setRoot,
  solveArm,
  toFrame,
} from "./fparms.ts";
export type {
  FpCam,
  FpComposition,
  FpFrameReport,
  FpGun,
  FpGunFrames,
  FpPlace,
  FpPose,
  FpPresetName,
  FpRig,
} from "./fparms.ts";
export type { CutPart } from "./cut.ts";
