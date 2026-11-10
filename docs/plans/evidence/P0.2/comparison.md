# P0.2 evidence: the web viewer before and after the switch to packages/three

Three models (`rifle`, `crate_v2`, `arms` from `fp_arms`) in the four shading modes (Wireframe, Solid, Material preview,
Rendered). Rendered: shadows on, AO off, Quality low. 512 x 512 px, a clip centred on the viewer canvas. Software GL
(SwiftShader, the e2e browser flags), which is deterministic for this setup (no GTAOPass, see docs/plans/spikes/S2.md).

- `before/`: the viewer built from the commit P0.2 started from (`next/3d`).
- `after/`: the viewer built from the P0.2 commit.
- Captured by `e2e/model-fidelity-shots.spec.ts` (`P02_SHOTS_DIR=<dir> node scripts/pw.mjs test e2e/model-fidelity-shots.spec.ts`),
  compared by `node scripts/shot-diff.mjs <before> <after> [--md]`.
- Determinism check: two baseline runs against each other, and two after runs against the baseline, all gave 0 / 0.
  The whole canvas (about 790 x 1006 px per image) was compared as well: also 0 / 0.

| image | size | max channel diff | pixels differing | pixels differing by more than 8 |
|---|---|---|---|---|
| arms_material | 512x512 | 0 | 0 | 0 |
| arms_rendered | 512x512 | 0 | 0 | 0 |
| arms_solid | 512x512 | 0 | 0 | 0 |
| arms_wire | 512x512 | 0 | 0 | 0 |
| crate_v2_material | 512x512 | 0 | 0 | 0 |
| crate_v2_rendered | 512x512 | 0 | 0 | 0 |
| crate_v2_solid | 512x512 | 0 | 0 | 0 |
| crate_v2_wire | 512x512 | 0 | 0 | 0 |
| rifle_material | 512x512 | 0 | 0 | 0 |
| rifle_rendered | 512x512 | 0 | 0 | 0 |
| rifle_solid | 512x512 | 0 | 0 | 0 |
| rifle_wire | 512x512 | 0 | 0 | 0 |

12 images, largest per-channel difference 0, 0 differing pixels in total.

What the comparison does not cover: Rendered with AO on (GTAOPass noise is seeded from `Math.random`, so two runs of the
same build already differ by up to about 29 levels; the viewer keeps three's behaviour, only `createPostFX({ deterministic: true })`
removes it), and textures with a linear sampler (the viewer passes `anisotropy: 1` to `loadAsset`, so they are unchanged too).
