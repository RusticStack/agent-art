// 3D from pixel art (HD-2D: pixel textures on low-poly meshes, nearest filtering).
// Mesh builders (props + modular environment kit pieces), part transforms and model assembly.
// Units are art pixels; export divides by px-per-unit (default 32). Y-up, +Z = front, origin
// bottom-centre. UV (0,0) = top-left texel (glTF convention, no flip).
//
// Textures: image-mapped faces (extrude, lathe, plane: mode 0) keep their UVs. World-tiled faces
// (kit pieces: mode 1 planar per face, mode 2 = cylinder unwrap with world v) get their UVs from
// the WORLD position after placement (finalize), 1 texel = 1 px: any offset, turn, array or nested
// layout lines up with its neighbours. Then CTM tiles are picked per face cell from neighbours
// across all pieces, and overlay shells (grime, moss, ...) get their own UV set (TEXCOORD_1).
//
// This file is the public entry point; the code lives in src/model/:
//   math.js          vectors, 3x4 matrices (mT, mRX, matMul, ...), vec3
//   mesh.js          Mesh (faces grouped by texture), weld
//   args.js          builder argument helpers (num, pos, imageRef, texSize, ...)
//   faces.js         UV helpers, faceTexer, box / hexa / bevel / inset faces, prisms, voxel mesher
//   ruins.js         broken / holed outlines and voxel slabs
//   box.js           box, inset, wall, floor, slab, ledge (block), face greebles, wedge, plane
//   round.js         cylinder (cone, prism aliases), lathe
//   outline.js       extrude, loft cross-sections, shape (loft alias)
//   architecture.js  arch, vault, stairs, roof, corner, pillar / column, balustrade, rubble
//   registry.js      BUILDERS, PART_DOCS, PART_TYPES, PART_COMMON, baked parts
//   overlays.js      overlay decal shells
//   finalize.js      world UVs, trim UVs, CTM + overlay baking (finalize)
//   surfaces.js      part materials, PBR / bump variants, trim-sheet faces
//   placement.js     part matrix, mirror / array copies, origin, boolean parts
//   lights.js        light parts, vertex paint
//   rig.js           rig layout and joints
//   build.js         buildModel
//
// The modules below were imported here before the split; they are kept first and in the same
// order so module evaluation order (and assembly registration order) does not change.
import './util.js';
import './poly2d.js';
import './ctm.js';
import './sweep.js';
import './greeble.js';
import './surface.js';
import './displace.js';
import './csg.js';
import './color.js';
import './hull.js';
import './structures.js';
import './kitparts.js';
import './kitrooms.js';
import './kitship.js';

export { triangulate } from './poly2d.js';
export { cross, dot, norm, sub, IDENT, matMul, mT, mS, mRX, mRY, mRZ, applyP, det3 } from './model/math.js';
export { Mesh, weld } from './model/mesh.js';
export { uvFace, faceTexer, boxFaces } from './model/faces.js';
export { BUILDERS, PART_DOCS, PART_TYPES, PART_COMMON } from './model/registry.js';
export { worldUV, finalize } from './model/finalize.js';
export { normOverlay } from './model/overlays.js';
export { materialSpec, detailOf, moveFaces } from './model/surfaces.js';
export { partMatrix, originShift, mirrorMatrices, arrayMatrices } from './model/placement.js';
export { rigLayout, partRotation, rigJoints } from './model/rig.js';
export { buildModel } from './model/build.js';
