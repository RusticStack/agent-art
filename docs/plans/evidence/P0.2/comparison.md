# P0.2 evidence: the web viewer before and after the switch to packages/three

Three models (`rifle`, `crate_v2`, `arms` from `fp_arms`) in the four shading modes (Wireframe, Solid, Material preview,
Rendered; Rendered with shadows on, AO off, Quality low) plus a fifth capture per model, Rendered with AO on (the PostFX
path). 512 x 512 px, a clip centred on the viewer canvas. Software GL (SwiftShader, the e2e browser flags).

## How it was produced (two real builds)

An earlier version of this file compared two copies of the same capture, which proved nothing. This one is two builds:

- `before/`: the viewer built from **16fe3a8**, the commit P0.2 started from (`git merge-base HEAD next/3d`), extracted with
  `git archive 16fe3a8` into a scratch directory (its `node_modules` linked to the repository's: same three 0.187.0),
  `npm run build:ui` there (bundle `three-kB73VL-H.js`), then the capture spec run against that build.
- `after/`: the viewer built from this branch (bundle `three-C8CQAP9Q.js`, a different file), `npm run build:ui`, same spec.
- Capture: `e2e/model-fidelity-shots.spec.ts`, `P02_SHOTS_DIR=<dir> node scripts/pw.mjs test e2e/model-fidelity-shots.spec.ts`
  (the spec is copied into the base tree, which predates it). Compare: `node scripts/shot-diff.mjs <before> <after> --md`.
- Both builds were fresh when captured. (A stale `dist/ui` makes the app show a "build is older than the sources" banner that
  moves the canvas by 33 px and changes the framing; one capture of this branch had it and was thrown away.)
- Each build was captured twice, so the run-to-run noise of a build is known: base1 vs base2, branch1 vs branch2, base1 vs branch2.

## Result: base (before) vs branch (after)

| image | size | max channel diff | pixels differing | pixels differing by more than 8 |
|---|---|---|---|---|
| arms_material | 512x512 | 0 | 0 | 0 |
| arms_rendered | 512x512 | 0 | 0 | 0 |
| arms_rendered_ao | 512x512 | 15 | 26502 | 27 |
| arms_solid | 512x512 | 0 | 0 | 0 |
| arms_wire | 512x512 | 0 | 0 | 0 |
| crate_v2_material | 512x512 | 0 | 0 | 0 |
| crate_v2_rendered | 512x512 | 0 | 0 | 0 |
| crate_v2_rendered_ao | 512x512 | 9 | 16539 | 1 |
| crate_v2_solid | 512x512 | 0 | 0 | 0 |
| crate_v2_wire | 512x512 | 0 | 0 | 0 |
| rifle_material | 512x512 | 0 | 0 | 0 |
| rifle_rendered | 512x512 | 0 | 0 | 0 |
| rifle_rendered_ao | 512x512 | 22 | 21293 | 79 |
| rifle_solid | 512x512 | 0 | 0 | 0 |
| rifle_wire | 512x512 | 0 | 0 | 0 |

- The 12 images without AO are **pixel-identical** between the two builds (0 differing pixels).
- The 3 AO images differ by GTAOPass noise, which the viewer seeds from `Math.random` as before. The same two-captures-of-one-build
  comparison gives the same size of difference: base1 vs base2 largest 22 (66305 differing pixels in total), branch1 vs branch2
  largest 23 (64560), base1 vs branch2 largest 24 (64292). So the AO difference is the noise floor, not a change.
- The AO background is the same too: the pixel at the corner of `rifle_rendered_ao` and `crate_v2_rendered_ao` is [58, 63, 75]
  in both builds and in all four captures, and [21, 23, 28] in `rifle_rendered`. (That [58, 63, 75] is what three's RenderPass
  produces from its second frame on; PostFX now produces it on the first frame and after a context restore as well, see
  `packages/three/README.md`, "Post-processing background".)

What this does not cover: textures with a linear sampler. Agent Art writes only NEAREST samplers (`src/glb.js`), so no capture
here has one; the viewer no longer passes `anisotropy: 1`, and the unit test `ModelViewer.three.test.ts` shows the default
reaches linear textures and leaves NEAREST ones alone.
