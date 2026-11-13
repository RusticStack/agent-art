# Rigging, skinning and animation: research report

Scope: web research only (see brief). Tags: `[read]` = the cited page was fetched and states the claim; `[search]` = seen only in a search snippet; "not verified" = not confirmed.

Budget note: about 40 fetches and searches. The glTF 2.0 core specification text (sections 3.7 and 3.11, Appendix C) could not be read directly (the HTML and raw Markdown fetches returned the wrong chunks), so core-spec statements below are taken from the Khronos glTF-Tutorials pages, which are `[read]`, and from search snippets, which are `[search]`.

## Answer in short

- Automatic skin weights: bone heat (Baran and Popović 2007), geodesic voxel binding (Dionne and de Lasa 2013) and bounded biharmonic weights (Jacobson et al. 2011) are the three published methods that fit this need. No JavaScript implementation of any of them under a clear open licence was found. Implementing one in JS is a build task, not a dependency pick.
- Skinning in glTF is linear blend skinning only. The Khronos skins tutorial describes linear blending `[read]`. Dual quaternion skinning is not in any glTF statement read. three.js has no built-in dual quaternion skinning found in search `[search]`. Candy-wrapper artefacts on twisted joints must be handled by joint layout and corrective weights.
- IK: three.js ships a CCD solver as an addon `[search]`. `three-ik` (FABRIK, ball constraints, MIT) `[read]` and `upf-gti/ik-threejs` (CCD and FABRIK, ball and hinge constraints, MIT label) `[read]` are the usable JS options found. Two-bone analytic IK and full-body IK were not researched.
- glTF animates node translation, rotation and scale and morph weights. The core rules were not read in full. `KHR_animation_pointer` (ratified) animates any JSON-pointer property, such as material factors `[read]`. Three.js core does not list it; a third-party loader plugin does `[search]`.
- Node visibility is a Review Draft extension (KHR_node_visibility, PR #2410) `[search]`, not a ratified one. It is meant to be used with KHR_animation_pointer `[search]`.
- Constraints, drivers and IK do not export. Blender's exporter and other tools need the motion baked to keyframes on the nodes first `[search]`.
- Facial set: Oculus Lipsync defines 15 visemes (sil, PP, FF, TH, DD, kk, CH, SS, nn, RR, aa, E, ih, oh, ou) `[read]`. ARKit defines 52 blend shapes `[search]`. Neither source was read in full for the minimum needed for readable speech.
- Retargeting: three.js `SkeletonUtils.retargetClip` exists `[search]`; Gleicher 1998 frames retargeting as constraint-preserving adaptation `[search]`. Bone mapping, rest-pose correction and scale handling were not verified in a source read.
- Language models writing animation as code: the nearest found work (Animation2Code, 2026) reports that LLM-generated HTML animations match appearance but have low temporal similarity `[search]`. No keyframe-as-code benchmark for 3D rigs was found.

## Findings

### 1. Automatic skin weights

| Method | What it is | Licence / code | Form | Quality on low-poly | Source |
|---|---|---|---|---|---|
| Bone heat (Baran and Popović, SIGGRAPH 2007) | Heat diffusion from each bone over the mesh; per-vertex weights from the diffused heat. Pinocchio fits a skeleton template and uses this. | Paper `[search]`. Reference implementations are C++ (Pinocchio, Blender). No JS port found. | C++ / Blender | Not verified (no benchmark read). Works on closed-ish meshes; the paper's pipeline assumes a watertight-ish shape. | https://homes.cs.washington.edu/~jovan/papers/baran-2007-ara.pdf `[search]`; https://people.csail.mit.edu/ibaran/papers/2007-SIGGRAPH-Pinocchio.pdf `[search]` |
| Geodesic voxel binding (Dionne and de Lasa, SCA 2013) | Voxelises the rest mesh, computes geodesic distance from each bone's voxels to vertices, produces smooth weights without iteration parameters. Designed for non-manifold, non-watertight, multi-component meshes. | Paper `[search]`; Autodesk patent US9836879B2 lists the authors `[search]`. No open code found. | Algorithm (C++ in production) | Designed for messy production meshes `[search]`. A later neural skinning paper says the voxel approach can merge spatially close but geodesically distant parts, such as legs and arms `[search]`. | https://diglib.eg.org/handle/10.2312/15001 `[search]`; https://arxiv.org/pdf/2608.11272 `[search]` |
| Bounded biharmonic weights (Jacobson, Baran, Popović, Sorkine, TOG 2011) | Weights minimise Laplacian energy under bounds 0 to 1 that sum to 1. Computed once at bind time; the pose is then a blend of a few handles. Can be customised to preserve feature shape. | Paper and 2D Matlab demo with source `[search]`. No JS port found. | Algorithm (Matlab demo) | Smooth, localised; suits cages and bones on arbitrary topology `[search]`. Solves a quadratic program per bone set; cost not verified. | https://homes.cs.washington.edu/~jovan/papers/jacobson-2011-bbw.pdf `[search]`; https://www.alecjacobson.com/weblog/1784.html `[search]` |
| Nearest-bone with smoothing | Assign each vertex to its nearest bone capsule, then smooth weights over neighbours. | Not a published method; standard practice. Not researched. | Any | Hard boundaries at joints unless smoothed; not verified | - |

JavaScript availability: a search for an MIT-licensed JS bone heat or BBW package found nothing usable. Candidates named in search (`three-skeleton-optimizer`, `meshbaker`, `ossos`, `weights`) were not confirmed to compute weights `[search]`. A 2024 mesh-free BBW paper (arXiv 2406.00238) exists `[search]` but no code was checked.

Weight transfer from a body to clothing: Blender's Data Transfer modifier offers "Nearest Face Interpolated" and a normal-projected variant for vertex groups, and requires destination groups to exist first `[search]` (https://docs.blender.org/manual/en/dev/modeling/modifiers/modify/data_transfer.html `[search]`). A JS equivalent was not found. Smoothing after transfer is not verified.

### 2. Deformation quality on low-poly characters

- Skinning formula in glTF: the joint matrix is the global transform of the joint node times its inverse bind matrix; the skinned mesh node's own transform is ignored; skinning is a linear combination of joint matrices `[read]` (https://github.com/KhronosGroup/glTF-Tutorials/blob/main/gltfTutorial/gltfTutorial_020_Skins.md).
- Dual quaternion skinning (Kavan et al. 2007) removes candy-wrapper volume loss on twisted joints; the paper reports a small cost, and the artefact trade-off is a bulge when bending and flip artefacts `[search]` (https://users.cs.utah.edu/~ladislav/kavan07skinning/kavan07skinning.html `[search]`). Autodesk Maya allows mixing linear and dual quaternion skinning `[search]`.
- glTF: no dual quaternion statement found. The skins tutorial describes linear blending only `[read]`. Core spec not read. Treat DQS as not supported by glTF and not supported by three.js core: no built-in option found, and a forum thread describes a custom shader approach `[search]` (https://discourse.threejs.org/ search result on SkinnedMesh bindMode; `SkinnedMesh.bindMode` has AttachedBindMode and DetachedBindMode `[search]`, https://threejs.org/docs/pages/SkinnedMesh.html).
- Joint topology for few triangles (elbow, knee, shoulder, fingers), corrective shapes: not researched. Not verified.

### 3. Inverse kinematics solvers

| Library | Solvers | Constraints | Licence | Form | Source |
|---|---|---|---|---|---|
| three.js CCDIKSolver (examples/jsm/animations) | CCD only | Not verified | Not stated in result read; three.js is MIT overall (not verified for this file) | JS, addon | https://threejs.org/docs/pages/CCDIKSolver.html `[search]` |
| THREE.IK / three-ik (jsantell) | FABRIK | Ball-joint constraint, multiple chains; no hinge `[read]` | MIT, copyright 2018 Jordan Santell `[read]` | JS, npm `three-ik` `[search]` | https://github.com/jsantell/THREE.IK `[read]` |
| upf-gti/ik-threejs | CCD, FABRIK and a mix `[read]` | Ball-socket and hinge `[read]` | README lists "MIT license" `[read]`; copyright line not read | JS, rollup build | https://github.com/upf-gti/ik-threejs `[read]` |

FABRIK (Aristidou and Lasenby 2011) is a heuristic iterative solver with no rotation matrices, supports multiple end effectors and orientations, and can take constraints `[search]` (https://www.andreasaristidou.com/FABRIK `[search]`).

How hand-on-grip and foot-on-ground constraints are expressed: the usual pattern is an end-effector target per chain plus a pin (position lock) on a bone; the library's solve is run every frame. The THREE.IK example runs `ik.solve()` each frame `[read]`. Two-bone analytic IK, full-body IK and foot-plant solvers were not researched. Not verified.

### 4. Pose and animation authoring without direct manipulation

Pose libraries, pose-by-constraint, keyframe easing and procedural walk cycles were not researched beyond the notes below. Not verified.

- The Khronos tutorial on animation interpolation (STEP, LINEAR, CUBICSPLINE; cubic spline stores in-tangent, value, out-tangent `[read]`) is the format constraint for any keyframe output (https://github.com/KhronosGroup/glTF-Tutorials/blob/main/gltfTutorial/gltfTutorial_007_Animations.md).
- Language models writing animation: Animation2Code (arXiv 2606.28593) benchmarks video-to-HTML animation code; models match appearance but temporal similarity is uniformly low `[search]` (https://arxiv.org/pdf/2606.28593). OmniManim (arXiv 2605.15585) identifies spatial layout as the main failure of LLM animation code `[search]`. No benchmark for 3D rig keyframes found.

### 5. Retargeting between humanoid skeletons

- three.js `SkeletonUtils.retargetClip(target, source, clip, options)` returns a new AnimationClip; options include `hipInfluence` (default (1,1,1)) and `scale` (default 1) `[search]` (https://threejs.org/docs/pages/module-SkeletonUtils.html `[search]`). Forum and issue reports say the docs and implementation drifted and that the clip must be applied to the target SkinnedMesh with an AnimationMixer `[search]` (GitHub issue #25751).
- Pitfalls reported in forum threads: inverted feet and hands on some Mixamo rigs `[search]` (https://discourse.threejs.org/t/skeletonutils-retarget-doesnt-work-with-mixamorig-skeleton-inverted-feet-backward-hands/54892).
- Method background: Gleicher (SIGGRAPH 1998) treats motion features (such as foot plants) as constraints and adapts motion with spacetime constraint optimisation `[search]` (https://graphics.cs.wisc.edu/Papers/1998/Gle98/ `[search]`).
- Rest-pose correction, root motion handling and scale rules: not verified.

### 6. Mechanical rigs

- Hinge, slider, rotary joints with limits, parent constraints and driven keys are not glTF concepts. glTF has no constraints or drivers `[search]` (Babylon.js and Blender forum statements; not an official spec statement).
- Blender's exporter does not carry over constraints or drivers; the workaround is to bake the action (Pose mode, Bake Action) or use the exporter's bake-all option, which is off by default and enlarges files. Leftover driver tracks can create empty animation tracks `[search]` (https://forums.developer.nvidia.com/t/feature-request-export-baked-animations/286633 `[search]`; https://forum.godotengine.org/t/blender-ik-not-baking-in-animations-on-gltf-export/58134 `[search]`).
- Consequence: a tool that drives several parts from one control (landing gear, a cycling action, a canopy) must evaluate those relations itself and write node TRS keys (or pointer-animated properties) into the file.
- Mechanical limits and axis conventions for hinges were not researched. Not verified.

### 7. Facial animation for stylised faces

- Oculus Lipsync defines 15 visemes: sil, PP, FF, TH, DD, kk, CH, SS, nn, RR, aa, E, ih, oh, ou `[read]` (the list of names came from snippets; the page read gave descriptions and the MPEG-4 selection basis) (https://developers.meta.com/vr/documentation/unity/audio-ovrlipsync-viseme-reference/ `[read]`). The Oculus Lipsync plugin is end-of-life; the replacement uses the 15 visemes via the XR_META_face_tracking_visemes OpenXR extension `[search]`.
- ARKit defines 52 blend shape coefficients `[search]` (Unity ShapeCount = 52 in its ARKit face tracking package); the full list was not read from Apple's documentation. Not verified in full.
- Minimum shapes for readable speech and emotion (for example 6 to 8 mouth visemes plus 4 to 6 emotions) was not verified by any source read.

### 8. glTF animation and skin facts

| Fact | Status | Source |
|---|---|---|
| Sampler interpolation: STEP, LINEAR, CUBICSPLINE | `[read]` | gltfTutorial_007 (above) |
| CUBICSPLINE: 3 elements per keyframe (in-tangent, value, out-tangent); first in-tangent and last out-tangent ignored | `[read]` | gltfTutorial_007 |
| Channel targets for nodes: translation, rotation, scale | `[read]` (tutorial only) | gltfTutorial_007 |
| Morph weights animated by a channel with target path "weights"; mesh holds a default weights array | `[search]` | https://docs.vulkan.org/tutorial/latest/Advanced_glTF/Morph_Targets_Facial_Animation/01_introduction.html `[search]`; https://github.khronos.org/glTF-Tutorials/gltfTutorial/gltfTutorial_018_MorphTargets.html `[search]` |
| Quaternion normalisation rule | not verified (tutorial gives slerp pseudocode only) | gltfTutorial_007 |
| Skin: joints are nodes; one inverse bind matrix per joint; joint matrix = global joint transform x inverse bind matrix; skinned node transform ignored | `[read]` | gltfTutorial_020 |
| Dual quaternion skinning in glTF | not in any statement read; core spec not read | gltfTutorial_020 (linear blending only) |
| KHR_animation_pointer: ratified; channel uses `pointer` (JSON pointer) and must not set `node`; int and bool properties must use STEP | `[read]` | https://github.com/KhronosGroup/glTF/tree/main/extensions/2.0/Khronos/KHR_animation_pointer `[read]` |
| KHR_animation_pointer in three.js core | not supported in core (GLTFLoader docs list no such extension) `[search]`; third-party MIT plugin `@needle-tools/three-animation-pointer` (v1.1.3 per changelog) `[search]` | https://threejs.org/docs/pages/GLTFLoader.html `[search]`; https://cdn.jsdelivr.net/npm/@needle-tools/three-animation-pointer@1.0.7/README.md `[search]` |
| KHR_node_visibility | Review Draft (mirror of extensions README, PR #2410); node `visible` boolean; intended with KHR_animation_pointer; implemented by Godot, luma.gl, Cesium Native `[search]` | https://gltf-transform.dev/modules/extensions/classes/KHRNodeVisibility `[search]`; https://github.com/KhronosGroup/glTF/pull/2410 (not read) |
| Morph target animation / visibility / material animation in core | morph weights: `[search]`; the rest not verified in core | - |
| three.js version and release date | r187 release page `[read]`: release 30 Oct (year not shown on page). Animation changes: cubic spline additive sampling fix, KeyframeTrack shift fix; GLTFLoader gained credential forwarding and KTX2 handling; no KHR_animation_pointer | https://github.com/mrdoob/three.js/releases/tag/r187 `[read]` |
| three.js track types | NumberKeyframeTrack, VectorKeyframeTrack, ColorKeyframeTrack, QuaternionKeyframeTrack, BooleanKeyframeTrack, StringKeyframeTrack; unknown type throws; morph tracks named `.morphTargetInfluences[name]` `[read]` | https://raw.githubusercontent.com/mrdoob/three.js/dev/src/animation/AnimationClip.js `[read]` |
| three.js visibility track | not present in AnimationClip.js `[read]` | - |

Conflict: a Russian news page `[search]` reported a different r187 date (2026-11-04) and claimed a test model made with an unnamed model. This was not used; the GitHub release page was used instead.

## What this means for the design

1. Automatic weights: the toolset needs its own bone-heat or geodesic-voxel implementation in JS (no existing open JS package found). Start with bone heat or geodesic voxel binding because both are published, deterministic and cheap at bind time; BBW is a stronger quality option but needs a quadratic solver.
2. Linear blending only is the glTF target. Hard-surface and armour parts should be rigid per-part meshes (no skinning) to avoid candy-wrapper artefacts; only organic parts (skin, clothing) use weights.
3. For joint deformation on low-poly, joint placement and extra loop edges at elbows and knees are the lever, since DQS is not available in the output format. Joint topology was not researched; verify before committing.
4. IK: use a FABRIK-style solver with ball and hinge limits (three-ik is ball-only; upf-gti/ik-threejs has hinge). Either library can be vendored (MIT) after reading its source; the solver is a few hundred lines and may be simpler to write in-house.
5. Output contract: every mechanical or procedural motion must be evaluated and written as node TRS keyframes (CUBICSPLINE or LINEAR) or as pointer-animated properties. Do not emit constraints, drivers or IK into the glTF.
6. Visibility: use only the node `visible` path if KHR_node_visibility is adopted; otherwise bake visibility as scale 0 or as a material-free approach. Treat KHR_node_visibility as a draft-status feature in the design, and test with the target viewer.
7. Facial: 15 Oculus visemes give a language-agnostic mouth set for stylised faces; the expression set can be a small subset of ARKit's 52 (not verified which subset reads best).
8. Retargeting: use an in-house bone map plus rest-pose correction and a root-scale rule; SkeletonUtils.retargetClip can be used as a reference, but its docs and implementation are reported to disagree `[search]`.
9. LLM authoring: keep the agent's output to parameters and solver calls rather than free-form keyframe code; the nearest evidence shows low temporal fidelity when models write animation code `[search]`.

## Not verified / open

- Core glTF 2.0 specification text: sections 3.7 (skins, morph targets), 3.11 (animations) and Appendix C were not read directly. Quaternion normalisation, channel rules for weights and visibility, and accessor limits are unverified.
- Bone heat, geodesic voxel binding and BBW: no open JS implementation found; no benchmark on low-poly meshes read; licences of any ports not verified.
- Two-bone analytic IK, full-body IK, foot-plant and hand-grip solvers in JS beyond three-ik and upf-gti/ik-threejs: not researched.
- Pose libraries, pose-by-constraint, easing, procedural walk cycles, physics-free secondary motion: not researched.
- Retargeting rest-pose correction and root motion: not verified.
- Joint topology for few-triangle elbows, knees, shoulders and fingers; corrective shapes: not researched.
- Clothing weight transfer smoothing: only Blender's modifier options were seen.
- Mechanical rig export details (axis conventions, limits): not verified.
- Minimum viseme and expression set size for readable speech: not verified; ARKit full list not read.
- three.js GLTFLoader complete extension list at r187: not read; only the docs snippet `[search]`.
- Whether three.js CCDIKSolver is MIT (file licence header not read).
- KHR_node_visibility status: draft per a mirror; current official status not read.
- Animation2Code and OmniManim results are snippets, not read papers.

## Sources

Read (`[read]`):
- https://github.com/KhronosGroup/glTF/tree/main/extensions/2.0/Khronos/KHR_animation_pointer
- https://github.com/KhronosGroup/glTF-Tutorials/blob/main/gltfTutorial/gltfTutorial_007_Animations.md
- https://github.com/KhronosGroup/glTF-Tutorials/blob/main/gltfTutorial/gltfTutorial_020_Skins.md
- https://developers.meta.com/vr/documentation/unity/audio-ovrlipsync-viseme-reference/
- https://github.com/mrdoob/three.js/releases/tag/r187
- https://raw.githubusercontent.com/mrdoob/three.js/dev/src/animation/AnimationClip.js
- https://github.com/jsantell/THREE.IK
- https://github.com/upf-gti/ik-threejs

Search snippets or partial reads (`[search]`):
- https://homes.cs.washington.edu/~jovan/papers/baran-2007-ara.pdf
- https://people.csail.mit.edu/ibaran/papers/2007-SIGGRAPH-Pinocchio.pdf
- https://homes.cs.washington.edu/~jovan/papers/jacobson-2011-bbw.pdf
- https://www.alecjacobson.com/weblog/1784.html
- https://diglib.eg.org/handle/10.2312/15001
- https://arxiv.org/pdf/2608.11272
- https://users.cs.utah.edu/~ladislav/kavan07skinning/kavan07skinning.html
- https://threejs.org/docs/pages/CCDIKSolver.html
- https://threejs.org/docs/pages/module-SkeletonUtils.html
- https://github.com/mrdoob/three.js/issues/25751
- https://discourse.threejs.org/t/skeletonutils-retarget-doesnt-work-with-mixamorig-skeleton-inverted-feet-backward-hands/54892
- https://www.andreasaristidou.com/FABRIK
- https://graphics.cs.wisc.edu/Papers/1998/Gle98/
- https://arxiv.org/pdf/2606.28593
- https://arxiv.org/pdf/2605.15585
- https://www.npmjs.com/package/three-ik
- https://docs.blender.org/manual/en/dev/modeling/modifiers/modify/data_transfer.html
- https://gltf-transform.dev/modules/extensions/classes/KHRNodeVisibility
- https://github.com/KhronosGroup/glTF/pull/2410
- https://threejs.org/docs/pages/GLTFLoader.html
- https://cdn.jsdelivr.net/npm/@needle-tools/three-animation-pointer@1.0.7/README.md
- https://docs.vulkan.org/tutorial/latest/Advanced_glTF/Morph_Targets_Facial_Animation/01_introduction.html
- https://github.khronos.org/glTF-Tutorials/gltfTutorial/gltfTutorial_018_MorphTargets.html
- https://forums.developer.nvidia.com/t/feature-request-export-baked-animations/286633
- https://forum.godotengine.org/t/blender-ik-not-baking-in-animations-on-gltf-export/58134
- https://threejs.org/docs/pages/SkinnedMesh.html
- https://arxiv.org/pdf/2406.00238v2
- https://arxiv.org/abs/2512.11321 (not used)
- https://developers.meta.com/vr/documentation/unity/audio-ovrlipsync-viseme-reference/
- https://arkit-face-blendshapes.com (failed: certificate mismatch)
- https://github.com/KhronosGroup/glTF/blob/main/specification/2.0/README.md (raw README read; not the spec body)
- https://registry.khronos.org/glTF/specs/2.0/glTF-2.0.html (chunks not readable)
