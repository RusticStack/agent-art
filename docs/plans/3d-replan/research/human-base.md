# Research: openly licensed human base meshes, rigs, morphs, animation

Scope: web research only (brief at C:\dev-overflow\claude-tmp\briefs\research-common.md). Tags: `[read]` = page fetched and read; `[search]` = search snippet only. Items not reached are marked "not verified".

## Answer in short

- Usable CC0 base: Quaternius Universal Base Characters (CC0, FBX/OBJ/Blend/glTF, humanoid rig, 6 bodies, about 13k triangles) `[read]`. Quaternius Universal Animation Library 1 is CC0 with 120+ clips and glTF `[read]`; UAL 2 (130+ clips) is CC0 per search only.
- Blender Studio Human Base Meshes is CC0 per a 2023 CG Channel article `[read]` and a blender.org listing `[search]` (blender.org itself returned 403). Quad, closed, UDIM UVs; no rig or morphs stated `[read]`.
- MakeHuman: the asset licence is CC0 `[read]` (FAQ), but the project is a "split AGPL/CC0 setup" and its Blender tools (MakeTarget, MakeClothes) are AGPL-3 `[read]`. Clothes and proxies carry their own licence (CC0 or CC-BY per asset) `[search]`. Generator code is not needed to ship CC0 assets.
- Anny (NAVER, Apache-2.0 code) is built on MakeHuman assets (CC0) `[read]`, but its "smplx" topology is non-commercial only `[read]`, and it is a PyTorch Python package, which breaks the Node-only constraint `[read]`.
- MHR (Meta) is Apache-2.0 `[read]`, 45 identity parameters, 7 LODs, FBX/TorchScript/npz outputs `[read]`. It is also PyTorch-based; a Node port is not verified.
- SMPL-Body is CC BY 4.0 `[read]`; SMPL-Model is patent-owned by MPG with a separate licence not read, so do not use it unverified.
- Mixamo: the official FAQ could not be read (404/403). Forum posts `[search]` say commercial use in games is fine and raw-file redistribution is not. Treat as not verified; do not ship Mixamo clips.
- MetaHuman licence: not verified (EULA pages returned 403 or redirected).
- glTF limits `[read]`: up to 4 joint influences per JOINTS_n/WEIGHTS_n set, with extra sets for more; morph targets unlimited (clients should support at least 8); index types uint8/uint16/uint32.
- Safest skeleton target: VRM 1.0 required bones (head, hips, spine, arms, hands, legs, feet) `[read]`, with the Unreal Mannequin naming as a retarget map `[search]`.

## Findings

### 1. Base meshes and character generators

| Asset | What it is | Licence (quote) | Form | Size / topology | Maintained | Use for us | Limits | Sources |
|---|---|---|---|---|---|---|---|---|
| MakeHuman assets (core) | Base mesh, targets, rigs of MakeHuman 1.x | FAQ: asset licence "CC0"; "imposes no restriction on your use of the core assets"; "Sell a character model" `[read]`. Legal page: "split AGPL/CC0 setup" `[read]`. Old docs mention AGPL targets (superseded per FAQ) `[search]` | Python app; assets are data files | Base mesh vertex/face counts: not verified. Anny's search snippet gives 13,380 verts / 13,378 quads for its own base (conflicting/unclear) `[search]` | Release 1.2.0 referenced `[search]`; date not verified | Source of CC0 targets/topology to derive from | Proxies and clothes: CC0 only if MakeHuman-provided; community repo assets are CC0 or CC-BY per asset `[search]` | https://static.makehumancommunity.org/makehuman/faq/are_makehuman_files_free.html ; https://static.makehumancommunity.org/oldsite/documentation/legal.html ; https://static.makehumancommunity.org/assets/assetpacks/faq.html `[search]` |
| MPFB (MakeHuman Plugin For Blender) | Blender extension wrapping MakeHuman assets | GPL-3.0-or-later `[read]` | Blender add-on (Python) | Not verified | Version 2.0.18, dated 2026-10-10 `[read]`; first published 2024-12-19 `[read]` | Reference only; ties us to Blender | Page states no licence for its assets `[read]` | https://extensions.blender.org/add-ons/mpfb/ |
| MakeTarget / MakeClothes (Blender) | Blender tools for MakeHuman targets and clothes | AGPL-3 `[read]` | Python add-on | n/a | not verified | Do not link or ship code; exported geometry licence is per asset | Output of a tool is not automatically CC0; treat as unverified | https://static.makehumancommunity.org/oldsite/documentation/legal.html |
| MakeWalk | Blender retargeting add-on | GPL-2 `[read]` | Python | n/a | not verified | Reference only | | same as above |
| Anny (NAVER LABS) | Scan-free parametric body, MakeHuman-derived | Code Apache-2.0; bundled data: MakeHuman/MPFB2 assets and Face Units CC0 1.0; "soma" topology Apache-2.0; "smplx" topology non-commercial only `[read]` | Python package, PyTorch; export via trimesh (.ply) `[read]` | Vertex counts not stated `[read]`; default "anny" topology triangulated `[read]`; 3 parameter groups (phenotype [0,1], local shape [-1,1], facial actions [0,1]) `[read]`; default rig 104 bones, "makehuman" rig 163 bones `[read]` | Latest v0.6.2, dated 2026-10-26 `[read]` | Possible offline generator (not for Node runtime) | PyTorch dependency; no glTF export stated `[read]` | https://github.com/naver/anny ; paper arXiv 2511.03589 `[search]` |
| MHR (Meta, 2025) | Parametric body/skeleton model, ATLAS-style decoupled shape/skeleton, corrective system | Apache-2.0 `[read]` (note: one search snippet said not Apache-2.0; the primary page says Apache-2.0, so the primary wins) | Python package, TorchScript `.pt`, `.npz`, `.fbx` rig with blendshapes, `.model` `[read]` | 45 identity coefficients: 20 body, 20 head, 5 hands `[read]`; 7 LODs (no counts) `[read]`; topology not stated; skin weights not described `[read]` | Release date not stated; arXiv 2511.15586 `[search]` | Candidate rig/shape source, data-only extraction | PyTorch; a Node runtime is not verified | https://github.com/facebookresearch/MHR |
| SMPL-Body | Body mesh model | CC BY 4.0 with attribution; may be shared as OBJ/FBX/rig/blendshapes `[read]` | Model files | not verified | n/a | Usable with attribution, if the content matches | Page does not say whether derived meshes count as SMPL-Body `[read]` | https://smpl.is.tue.mpg.de/license.html |
| SMPL-Model / SMPL-X | Full model | Owned technology under MPG patents; separate licence page not read `[read]` | | | | Not usable until the licence is read | Earlier snippet says commercial sub-licence needed (secondary) `[search]` | same page |
| Blender Studio Human Base Meshes | Free human base meshes for sculpting/rigging | "available free under a Creative Commons CC0 licence" `[read]` (CG Channel, June 2023); blender.org demo list: v1.4.1, 49 MB, CC0 `[search]` (blender.org returned 403) | .blend; export to Alembic/FBX/OBJ/USD `[read]`; Blender 3.2+ `[read]` | "closed volumes with clean quad topology"; UDIM UVs; photoreal and stylised versions `[read]`; 17 meshes incl. male and female full bodies and parts (hands, feet, heads, jaws, eyeballs) `[read]`, but this count is not confirmed on blender.org; vertex/face counts not stated; no rig or morph targets stated `[read]` | v1.4.1 `[search]`; date not verified | Best CC0 quad base if the topology is what we need | Not verified: exact counts, face loops, hands/fingers, rig | https://www.cgchannel.com/2023/06/download-blender-studios-free-human-base-meshes ; https://www.blender.org/download/demo-files/ (403, from search) |
| Quaternius Universal Base Characters | Rigged humanoid characters, CC0 | "Free to use in personal, educational and commercial projects" (CC0) `[read]` | FBX, OBJ, Blend, glTF `[read]` | Average "13k triangle count" `[read]`; "game-ready topology optimized for animation" `[read]`; 6 bodies (superhero, regular, teen; male and female) `[read]`; 20 hairstyles `[read]`; eye/skin colour variants `[read]`; "Humanoid Rig" `[read]`; bone count, finger/face detail, morphs: not stated `[read]` | not verified | Strong CC0 target: characters on a rig matched to a CC0 animation set | Triangle, not quad; no morphs stated | https://quaternius.com/packs/universalbasecharacters.html |
| MetaHuman (Epic) | Commercial character system | Licence not verified (EULA pages 403 / redirect) | Unreal assets | See Q2 | | Not usable for redistribution until licence read | | https://dev.epicgames.com/documentation/metahuman/ (search) |
| Human Generator (HumGen3D) | Paid Blender add-on | Vendor licence; not verified; one aggregator says "GPL" (metadata only) `[search]` | Blender | | | Not usable as a redistributable base without its licence | | https://superhivemarket.com/products/humgen3d |

Not found or not usable as stated:
- Mixamo: FAQ URL returned 404 (mixamo.com/faq) and 404 (developers.google.com/mixamo); Adobe's FAQ returned 404. Forum-only `[search]`: commercial use in games/video allowed; redistribution of raw character/animation files not allowed; sharing with a team allowed; datasets not allowed. Not verified.
- Free research body models: not all checked (SMPL-X, others). Not verified.

### 2. Commercial parametric digital-human system (MetaHuman, as the example)

- From Custom Mesh: produces a rigged MetaHuman on standard topology, preserving the input proportions `[search]` (Epic docs snippet).
- From Template: fits a source mesh that follows MetaHuman topology/UV layout; arbitrary topology needs the Custom Mesh tool `[search]`.
- "MetaHuman Conform Topology" Fab listing: head and body archetype meshes in standard topology and UV layout, with guide textures; excludes joints, skin weights, blendshapes and LOD meshes `[search]`.
- LODs: each LOD has its own geometry set and per-LOD attributes such as skin weights `[search]`.
- Hair: strand grooms at high LOD, cards or meshes at low LOD `[search]`.
- Not found: skin texture layering details; clothing fitting; blend shape counts; corrective shapes. Not verified.
- Source: https://dev.epicgames.com/documentation/metahuman/controlling-metahuman-levels-of-detail-lods ; https://dev.epicgames.com/documentation/metahuman/metahuman-creator-from-custom-mesh-tool-in-unreal-engine ; https://dev.epicgames.com/documentation/metahuman/metahuman-dna-rig-definition-and-rig-operation (all `[search]`, not read).

### 3. Skeleton conventions and glTF limits

- VRM 1.0 required humanoid bones `[read]` (https://vrm.dev/en/vrm1/humanoid/): head, hips, spine; left and right UpperArm, LowerArm, Hand; UpperLeg, LowerLeg, Foot. VRM 0.x also required neck and chest. VRM 1.0 deprecated armStretch, legStretch, upperArmTwist, lowerArmTwist, upperLegTwist, lowerLegTwist, feetSpacing, hasTranslationDoF `[read]`. Optional fingers, eyes, jaw: not verified (page read only partially).
- Unreal Mannequin (UE5): pelvis; spine_01 to spine_05; upperarm_l, lowerarm_l, thigh_l naming; root bone present; Mixamo has no root `[search]` (community guide). IK Retargeter matches chains by keyword (arm: arm clavicle shoulder elbow wrist hand; spine: spine) `[search]` (Epic docs snippet). Twist bones: not verified.
- Unity Humanoid doc: 404; not verified. Mixamo bone naming (mixamorig:*): not verified.
- glTF 2.0 `[read]` (Specification.adoc, raw.githubusercontent): "Each attribute pair provides up to four joint indices and their weights per vertex"; JOINTS_n and WEIGHTS_n must both be present or both absent; an example with eight influences uses JOINTS_1/WEIGHTS_1; morph target count unlimited, clients should support at least 8 morphed attributes and pick the highest-weight ones beyond that; index accessors uint8/uint16/uint32, must not use the maximum value for the component type. Weight normalisation and skin object rules: not read (fetch truncated).

### 4. Openly licensed animation

- Quaternius Universal Animation Library (UAL 1): CC0 `[read]`; 120+ animations, universal humanoid rig; locomotion (8 directions, jog, sprint, push, crawl, swim, sit, death); "combat and gun"; no idle category listed `[read]`; formats FBX, GLB, Blend (Source adds .blend); Standard: OBJ, FBX, glTF `[read]`. Bone count and bone names: not stated `[read]`.
- Quaternius UAL 2: 130+ animations; CC0 Standard tier; FBX, GLB, Blend `[search]` (official page not read).
- Quaternius pages: https://quaternius.com/packs/universalanimationlibrary.html ; https://quaternius.com/packs/universalanimationlibrary2.html `[search]`.
- Mixamo: see section 1. Not verified for redistribution inside a tool.
- Mocap databases (CMU, etc.), other free services: not searched (budget).

### 5. Clothing, armour, hair on a base body

- Not researched in depth (one MetaHuman search only). Found: MetaHuman outfit building needs shared dependencies and plugins `[search]`; MakeClothes is an AGPL Blender tool `[read]`. Shrinkwrap fitting, weight transfer, body-region masks, layering order and morph-following: not verified.
- Hair: MetaHuman strands at high LOD, cards/meshes at low LOD `[search]`.

### 6. Low-poly faceted humans

- Planar head: Blender Studio stylized workflow starts from a primitive head and builds a planar head `[search]`. Quality Digest advice: block head mass with simple planes and silhouette angles, then primary loops around eyes, mouth and jaw `[search]`. Not verified as an artist standard.
- Triangle counts (all `[search]`, forum anecdotes or vendor tables, low confidence): one stylised main character about 350 tris, mostly head (Polycount); head about 300-500 (old forum); mobile character budget 3k-10k and PC/console 20k-80k (vendor table); Simplygon knight LOD0 3.7k to LOD3 1.0k.
- Decimation vs retopology: not researched (budget).

## What this means for the design

- Ship CC0 data, not generator code. The CC0 base (Blender Studio bundle or Quaternius base characters) and CC0 animation (Quaternius UAL) can be redistributed inside a tool, subject to verifying the exact files. Keep a licence record per asset file.
- Do not ship MakeHuman clothes or proxies without checking each asset's licence (CC0 vs CC-BY). CC-BY needs attribution in the tool.
- Do not use Anny's "smplx" topology or SMPL-Model for a commercial tool. Anny's default topology is Apache-2.0 for code and CC0 for MakeHuman-derived data, but it needs Python/PyTorch, which conflicts with the Node-only constraint. Use it, if at all, offline to produce CC0-derivable meshes.
- MHR is Apache-2.0 but PyTorch-based. A Node path would need an ONNX/wasm port, which is not verified.
- Do not ship Mixamo clips or characters: redistribution terms unverified; forum reports say raw redistribution is not allowed.
- Use the VRM 1.0 required bone set as the minimum skeleton. Map it to Quaternius's humanoid rig and to Unreal naming through a retarget table. Do not rely on twist bones (VRM 1.0 deprecated them).
- Skin weights: at most 4 influences per vertex per set in glTF; if the body rig needs more, add a second set. Keep to 4 for portability.
- Morph targets: no glTF limit; target at least 8 for portable playback.
- Triangle budget for the stylised low-poly target: a head at a few hundred tris and a body in the low thousands are consistent with the anecdotal figures above; this is not a verified standard.

## Not verified / open

- Exact vertex/face counts and face topology (eye and mouth loops, fingers) for Blender Studio Human Base Meshes and MakeHuman base; the 17-mesh count is from one article only.
- Mixamo redistribution terms (Adobe FAQ unreachable); Unity Humanoid and Mixamo bone names; MetaHuman EULA; Epic docs (blocked or search-only).
- UAL 2 official page content; UAL 1 bone count and idle clips.
- glTF weight normalisation and skin object rules (fetch truncated).
- MHR and Anny: vertex counts, topology, a Node/ONNX path, MHR release date.
- MakeHuman proxies/clothes: per-asset licences in the community repository.
- Question 2 (commercial system structure: blend/corrective shapes, skin texture layers, groom and clothing fitting) and Question 5 (clothing transfer/masks) are largely unanswered. Daz, Reallusion, Ready Player Me were not searched.
- Planar head artist method and decimation vs retopology: not researched.

## Sources

Read (`[read]`):
- https://static.makehumancommunity.org/makehuman/faq/are_makehuman_files_free.html
- https://static.makehumancommunity.org/oldsite/documentation/legal.html
- https://extensions.blender.org/add-ons/mpfb/
- https://github.com/naver/anny
- https://www.cgchannel.com/2023/06/download-blender-studios-free-human-base-meshes
- https://github.com/facebookresearch/MHR
- https://smpl.is.tue.mpg.de/license.html
- https://quaternius.com/packs/universalbasecharacters.html
- https://quaternius.com/packs/universalanimationlibrary.html
- https://raw.githubusercontent.com/KhronosGroup/glTF/main/specification/2.0/Specification.adoc
- https://vrm.dev/en/vrm1/humanoid/

Search snippets only (`[search]`):
- https://static.makehumancommunity.org/assets/assetpacks/faq.html
- https://static.makehumancommunity.org/assets/assetpacks/index.html
- https://static.makehumancommunity.org/oldsite/faq/what_changed_regarding_the_license_in_2020.html
- https://studio.blender.org/training/stylized-character-workflow/base-meshes/
- https://www.blender.org/download/demo-files/ (403 on fetch)
- https://tmhsdigital.github.io/Free-Game-Dev-Assets/entry/blender-human-base-meshes/ (secondary)
- https://quaternius.com/packs/universalanimationlibrary2.html
- https://quaternius.itch.io/universal-animation-library
- https://arxiv.org/abs/2511.03589 ; https://arxiv.org/abs/2511.15586
- https://www.sloyd.ai/glossary/polygon-count ; https://simplygon.com/posts/0179d2c5-a440-49d7-850a-0a9a94152d1b
- https://polycount.com/discussion/comment/1937638
- https://sketchfab.com/blogs/community/tutorial-creating-realistic-unshaded-low-poly-portrait
- https://dev.epicgames.com/documentation/metahuman/controlling-metahuman-levels-of-detail-lods
- https://dev.epicgames.com/documentation/metahuman/metahuman-creator-from-custom-mesh-tool-in-unreal-engine
- https://dev.epicgames.com/documentation/metahuman/metahuman-dna-rig-definition-and-rig-operation
- https://dev.epicgames.com/documentation/unreal-engine/retargeting-bipeds-with-ik-rig-in-unreal-engine
- https://uhiyama-lab.com/en/notes/ue/animation-retargeting-complete-guide/
- https://community.adobe.com/questions-696/mixamo-faq-licensing-royalties-ownership-eula-and-tos-589400 (forum)

Fetch failed (403, 404 or redirect, not read): https://www.mixamo.com/faq ; https://helpx.adobe.com/creative-cloud/faq/mixamo-faq.html ; https://developers.google.com/mixamo ; https://www.metahuman.com/en-US/faq ; https://www.epicgames.com/help/en-US/metahuman-eula ; https://docs.unity3d.com/Manual/xil-humanoid.html ; https://www.blender.org/download/demo-files/ ; https://studio.blender.org/films/character-pack/
