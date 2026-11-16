// H5: the whole-body game poses as statements for solveBody. Used by the proof and the clips.
// Run alone to print each pose's reply: node poses.ts <sex> [names]
import type { BodySpec } from "../../../../../src/core3d/rig/stance.ts";

export const BODY_POSES: BodySpec[] = [
  {
    name: "arms up",
    bones: {
      "upper_arm.L": { x: 15, y: 0, z: 140 },
      "upper_arm.R": { x: 15, y: 0, z: -140 },
      "forearm.L": { x: 10, y: 0, z: 0 },
      "forearm.R": { x: 10, y: 0, z: 0 },
    },
    feet: { L: {}, R: {} },
  },
  {
    name: "squat",
    bones: {
      "upper_arm.L": { x: 60, y: 0, z: -20 },
      "upper_arm.R": { x: 60, y: 0, z: 20 },
      "forearm.L": { x: 30, y: 0, z: 0 },
      "forearm.R": { x: 30, y: 0, z: 0 },
    },
    trunk: { x: 25 },
    pelvis: { height: 0.5 },
    feet: { L: { turn: 15 }, R: { turn: -15 } },
  },
  {
    name: "kneel one knee",
    bones: {
      "forearm.L": { x: 40, y: 0, z: 0 },
      "forearm.R": { x: 40, y: 0, z: 0 },
      "upper_leg.R": { x: -5, y: 0, z: 0 },
      "lower_leg.R": { x: 100, y: 0, z: 0 },
      "foot.R": { x: -30, y: 0, z: 0 },
    },
    feet: { L: { at: [0.11, 0.28] } },
    rest: [{ bone: "lower_leg.R" }, { bone: "toes.R" }],
    balance: false,
    pelvis: { yaw: 0 },
    // the right leg kneels: thigh down, shin back along the ground
    trunk: { x: 5 },
  },
  {
    name: "seated",
    feet: { L: { at: [0.13, 0.42] }, R: { at: [-0.13, 0.42] } },
    bones: {
      "forearm.L": { x: 60, y: 0, z: 0 },
      "forearm.R": { x: 60, y: 0, z: 0 },
      "upper_arm.L": { x: 25, y: 0, z: -20 },
      "upper_arm.R": { x: 25, y: 0, z: 20 },
    },
    rest: [{ bone: "hips", height: 0.45 }],
    balance: false,
  },
  {
    name: "stride",
    bones: {
      "upper_arm.L": { x: 25, y: 0, z: 0 },
      "upper_arm.R": { x: -20, y: 0, z: 0 },
      "forearm.L": { x: 25, y: 0, z: 0 },
      "forearm.R": { x: 10, y: 0, z: 0 },
    },
    trunk: { y: -6 },
    pelvis: { yaw: 5 },
    feet: { L: { at: [0.1, -0.27], heel: 25 }, R: { at: [-0.1, 0.3], toe: 15 } },
  },
  {
    name: "crouch-walk",
    bones: {
      "upper_arm.L": { x: 50, y: 0, z: -15 },
      "upper_arm.R": { x: 50, y: 0, z: 15 },
      "forearm.L": { x: 60, y: 0, z: 0 },
      "forearm.R": { x: 60, y: 0, z: 0 },
    },
    trunk: { x: 22 },
    feet: { L: { at: [0.12, -0.28], heel: 20 }, R: { at: [-0.12, 0.32] } },
    pelvis: { height: 0.7 },
  },
  {
    name: "head turned",
    bones: {
      "neck": { x: 0, y: 25, z: 0 },
      "head": { x: -8, y: 30, z: 14 },
    },
    feet: { L: {}, R: {} },
  },
];
