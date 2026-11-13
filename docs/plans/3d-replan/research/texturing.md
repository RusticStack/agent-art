# Texturing and materials for stylised assets: research report

Scope: web research only. Tags: `[read]` = source page fetched and read; `[search]` = seen only in a search snippet (not verified); "not verified" = could not confirm from a source.

## Answer in short

- glTF 2.0 core material facts are verified from the specification text: COLOR_0 multiplies base colour; occlusion uses R; metallic-roughness uses G (roughness) and B (metalness); default sampler wrap is repeat; the tangent W component is the handedness sign. `[read]`
- The extensions needed for a stylised look are ratified and documented: KHR_materials_emissive_strength (default 1.0, not clamped by the extension, excluded with KHR_materials_unlit), KHR_materials_clearcoat, KHR_materials_transmission, KHR_materials_volume (needs transmission), KHR_texture_transform (translation * rotation * scale). `[read]`
- three.js r187 GLTFLoader (read from the file, page truncated) registers clearcoat, sheen, transmission, volume, IOR, emissive_strength, specular, iridescence, anisotropy, dispersion, texture_basisu, webp, avif, meshopt, and lights_punctual. Draco, texture_transform, mesh_quantization and materials_unlit are handled inside parse(). KHR_materials_pbrSpecularGlossiness, KHR_materials_variants and MSFT_texture_dds were not in the file read. `[read]`
- Layer-stack data model, mask blend maths and CPU bake algorithms: no primary source was readable. Adobe's curvature and AO bake pages returned HTTP 403. The data model is therefore not verified here. Only the bake inputs and their use are sourced (curvature needs world-space normals; AO comes last in the bake order).
- Mesh bake padding: Adobe's guidance uses dilation (about 16 for most maps, 2 to 4 for Colour ID) and says to disable padding for opacity bakes. Hard-edge seams survive padding in community reports. `[read]` / `[search]`
- SDF text: msdfgen is MIT-licensed (repository sidebar). Its JS/WASM ports exist, but their licences were not verified. `[read]`
- Projection painting: only Blender manual and bug-tracker snippets were found (occlusion, orthographic recommended, grazing-face artefacts). The algorithm itself is not verified.
- Skin: SkinGen blends layer channels with blend modes (Multiply, Normal, Overlay, Soft-Light) per channel. MakeHuman has litsphere shaders. Neither gives a tone-from-one-colour rule. Not verified.
- Vertex colour vs texture for per-face tone: sources are forum anecdotes. Vertex colours give memory savings and need split vertices to avoid edge bleeding; textures handle palette swaps. `[search]`
- Camouflage: a patent and papers describe Turing/Fourier and clustering methods; one open-source procedural project (CAMO, noise-based, digital and organic modes). `[search]`
- MikkTSpace is the standard tangent method; the glTF convention needs the W sign flipped in some pipelines. `[search]`

## Findings

### 1. Layer-stack texturing (data model)

Status: largely not verified.

- Painter's bake-dependent generators are described in the Frozenbyte wiki, which is third-party. Curvature uses world-space normals; the position map gives axis gradients; world-space normals drive "many masking generators" `[read]` https://wiki.frozenbyte.com/index.php/3D_Asset_Workflow:_Baking
- Adobe's Painter bake page confirms position maps tell Painter where the bottom of the mesh is and that world-space normals tell which side faces up `[search]` https://helpx.adobe.com/substance-painter/using/baking.html
- ArmorPaint (open source, 3D PBR texture painting per its README) is documented to have groups, opacity, unlimited masks per layer, fill masks, and mask blending properties from its release notes `[search]` https://forums.armorpaint.org/t/release-0-8/22 and `[read]` (README description) https://github.com/armory3d/armorpaint. The LICENSE file returned HTTP 404; the zlib licence claim is `[search]` only (https://www.opensourcealternatives.to/item/armorpaint) and not verified.
- Not verified: how a layer stores its pixels, how masks combine (multiply, max, etc.), anchor points and smart-material mechanics. ArmorPaint's source is the place to read these. Its repository was not inspected in this run.

### 2. Mesh maps (baking)

- Curvature (Adobe, Painter-level): ray-based baker; "Sampling Radius" sets how far nearby geometry influences curvature; "Secondary Rays" default 32; the more accurate variant is slower; output is normalised to 0 to 1 with auto bounds, and manual bounds are recommended for UDIM tiles to avoid seams `[read]` https://experienceleague.adobe.com/en/docs/substance-3d/bakers/bakers-settings/curvature-from-mesh . The page does not say how cavity and convexity are separated; not verified.
- Ambient occlusion: Adobe's Painter pages say AO brings out depth and shape `[read]` (Frozenbyte wiki). Adobe's AO settings page returned HTTP 403; the ray count and distance behaviour is not verified.
- Bake order (Frozenbyte wiki, `[read]`): normal first at low resolution; then normal (if re-baked), world-space normal, curvature, position; then Colour ID and thickness; AO last. Adobe's Painter-level order not verified.
- Padding and dilation (Frozenbyte wiki, `[read]`): "Dilation weight is the same as padding, e.g. 4"; dilation 16 in general, 2 to 4 for Colour ID; no padding for opacity bake.
- Blender Dilation/margin guidance and Marmoset padding: community reports only `[search]`. Reports: raise margin to 16 to 32 px; padding fixes mip seams; hard-edge seams can still show after padding (https://polycount.com/discussion/228089/normal-map-seam-issue and https://devforum.roblox.com/t/texture-bleeding-importing-from-blender-to-roblox/4750687). Not verified against official docs.
- UV generation: xatlas is MIT-licensed as the C++ library (per search snippets `[search]`, https://awesome.ecosyste.ms/projects/github.com%2Frepalash%2Fxatlas-three). Its JS/WASM wrappers exist (xatlas.js, xatlas-three, uv-map-xatlas) but their licences were not verified `[search]`.
- Tangents: glTF spec says tangents are calculated when absent and the material has a normal texture; W is the handedness sign `[read]` (Specification.adoc, Meshes section). MikkTSpace is the reference method `[search]` (https://docs.mcneel.com/rhino/8/help/en-us/information/mikktspace_license.htm); a sign flip for glTF conventions is advised by one source `[search]`. Not verified against the spec text.
- World-space normals, position and id maps are computed by ray or rasteriser approaches; the exact CPU algorithm in any tool was not verified. The "id map" is not discussed in any source read.

### 3. Colour blocking and panel lines

- Not sourced in depth. Painter and Blender workflows use material or polygon groups as masks (community level only). Not verified.
- Panel lines: three alternatives (geometry, texture, normal detail) were not researched in depth; no source read. Not verified.

### 4. Projection painting

- Blender manual (2.82, 2.6, 3.2 pages) `[search]` https://docs.blender.org/manual/fr/2.81/sculpt_paint/texture_paint/tool_settings/options.html:
  - Geometry occlusion: only pixels not hidden by other mesh parts are painted.
  - Limitation: faces partly behind a perspective view cannot be painted; orthographic view recommended.
  - Faces facing away from the view can be missed; disabling the Normal option can help.
  - Bug reports show missing pixels on triangle diagonals and large artefacts near 90 degrees; Blender's backface occlusion falloff stops at 90 degrees `[search]` https://developer.blender.org/T98593.
- Algorithm details (rasterise the view into UV space with a depth test; grazing angle falloff; blend several projections by weight) are not verified by any source read.

### 5. Decals and lettering

- msdfgen: multi-channel signed distance field generator; MIT in the repository sidebar `[read]` https://github.com/Chlumsky/msdfgen . The page did not show a release tag or date. The msdf-bmfont-xml npm package and a Zappar WASM port bundle msdfgen under MIT `[search]` (https://cdn.jsdelivr.net/npm/three-msdf-text-utils@1.5.0/src/vendor/msdf-generator/README.md); the port's full licence list was not read.
- Vector fonts vs SDF text for sharpness at small sizes: not verified.
- Atlas packing: xatlas can pack multiple geometries `[search]`; packing quality vs texel density not verified.

### 6. Stylised skin

- SkinGen (Reallusion): each layer produces Base Colour, Roughness, Metallic and Normal; blends are per channel to the SkinBackground_Color base layer; blend modes listed: Multiply, Normal, Overlay, Soft-Light; different modes per channel are allowed. No opacity or tone control on this page `[read]` https://manual.reallusion.com/SkinGen-Plug-in/Content/SkinGen-1/1.0/02-User-Interface/Blending-Layer-Channels.htm
- MakeHuman / MPFB: MakeSkin and the litsphere option (litsphere usually set to leather; litspheres used for hair) `[search]` https://static.makehumancommunity.org/oldsite/documentation/materialsmakeskin.html . No tone-from-one-colour rule found.
- Universal Human skin shader (Blender): stacks albedo over base colour over a skin-tone undercoat; a Tint setting controls tone show-through `[search]` https://sites.google.com/view/universalhuman/documentation/skin-shader-docs. This is a Blender shader, not a glTF workflow.
- Not verified: how a single base tone generates warm and cool zones on a face; how wrinkles, scars, freckles, tattoos, make-up and stubble are stored and blended; how tone can be changed without repainting. (Note for the design: a tone-independent detail layer stored as an alpha mask over a neutral map would be one way; that is a proposal, not a sourced finding.)

### 7. Patterns

- US patent 10430979 (Method for creating camouflage patterns): Turing patterns at scale, phase from Fourier transform, combined with target terrain frequency content, colour-matched to a palette `[search]` https://patents.google.com/patent/US10430979
- Clustering: k-means and Laplacian-based methods extract background colours to build pixel camouflage `[search]` https://www.ncbi.nlm.nih.gov/pmc/articles/PMC9715738/
- CAMO (open source, ecsplendid/CAMO): seeded simplex noise with domain warping; digital (MARPAT-style) and organic (MultiCam-style) modes `[search]` https://github.com/ecsplendid/CAMO . Licence not verified.
- Fabric weave and grip textures: no source found in this run. Not verified.
- Tiling: not verified.

### 8. glTF material facts

Verified from the specification (Specification.adoc, read in two parts) and extension READMEs:

| Item | Fact | Source |
|---|---|---|
| COLOR_0 | Used as an extra multiplier for base colour value (multiplied with baseColorFactor and baseColorTexture) | `[read]` Spec, Metallic-Roughness Material |
| occlusionTexture | R channel; strength applied as `1.0 + strength * (sampled - 1.0)` | `[read]` Spec, Additional Textures |
| metallicRoughnessTexture | G = roughness, B = metalness | `[read]` Spec, Metallic-Roughness |
| Texture origin | (0,0) is upper left | `[read]` Spec, Textures |
| Sampler default | repeat in both directions | `[read]` Spec, Textures |
| Tangent W | sign -1 or +1 | `[read]` Spec, Vertex Attributes |
| Tangent generation | calculated when absent and normal texture present | `[read]` Spec, Using Primitive Data |
| emissiveFactor | clamped 0 to 1 in core spec | `[read]` Spec (via extension README, which quotes the core limit) |
| KHR_materials_emissive_strength | Status ratified. emissiveStrength default 1.0, multiplies emissive; extension does not state clamping; must not be used with KHR_materials_unlit | `[read]` https://raw.githubusercontent.com/KhronosGroup/glTF/main/extensions/2.0/Khronos/KHR_materials_emissive_strength/README.md |
| KHR_materials_clearcoat | Status ratified. clearcoatFactor (default 0) x clearcoatTexture R; clearcoatRoughnessFactor (default 0) x clearcoatRoughnessTexture G; clearcoatNormalTexture has no channel stated | `[read]` https://raw.githubusercontent.com/KhronosGroup/glTF/main/extensions/2.0/Khronos/KHR_materials_clearcoat/README.md |
| KHR_materials_transmission | Ratified. transmissionFactor default 0; transmissionTexture R, multiplied by factor. Must not be used with KHR_materials_unlit. If not alpha-as-coverage, blend mode "should be set to OPAQUE" | `[read]` https://raw.githubusercontent.com/KhronosGroup/glTF/main/extensions/2.0/Khronos/KHR_materials_transmission/README.md |
| KHR_materials_volume | Ratified. thicknessFactor default 0 (0 = thin-walled); thicknessTexture G; attenuationDistance default +Infinity; attenuationColor default [1,1,1]; needs a transmission extension; thickness in mesh space | `[read]` https://raw.githubusercontent.com/KhronosGroup/glTF/main/extensions/2.0/Khronos/KHR_materials_volume/README.md |
| KHR_texture_transform | Ratified. offset default [0,0]; rotation default 0 (radians, CCW); scale default [1,1]; texCoord override. Composition in the GLSL example: translation * rotation * scale | `[read]` https://raw.githubusercontent.com/KhronosGroup/glTF/main/extensions/2.0/Khronos/KHR_texture_transform/README.md |
| KHR_materials_unlit | Excludes emissive_strength and transmission per their READMEs | `[read]` |

Extension folder list (Khronos, 27 entries): includes KHR_materials_anisotropy, clearcoat, diffuse_transmission, dispersion, emissive_strength, ior, iridescence, retroreflection, sheen, specular, transmission, unlit, variants, volume; KHR_mesh_quantization; KHR_meshopt_compression; KHR_texture_basisu; KHR_texture_transform; KHR_draco_mesh_compression; KHR_gaussian_splatting; KHR_interactivity; KHR_animation_pointer; KHR_node_* (hoverability, selectability, visibility); KHR_xmp_json_ld. The folder page does not show ratification status; per-extension status was read only for the six above. `[read]` https://github.com/KhronosGroup/glTF/tree/main/extensions/2.0/Khronos

Vertex colours and textures: the spec says COLOR_0 multiplies base colour. How viewers combine them when a texture is absent or both are present is covered by the same rule; no other viewer behaviour was read.

three.js r187 GLTFLoader (`[read]`, from https://github.com/mrdoob/three.js/blob/r187/examples/jsm/loaders/GLTFLoader.js ; the page was truncated, so the list may be incomplete):

- Registered as plugins: KHR_materials_clearcoat, KHR_materials_diffuse_roughness, KHR_materials_dispersion, KHR_texture_basisu, EXT_texture_webp, EXT_texture_avif, KHR_materials_sheen, KHR_materials_transmission, KHR_materials_volume, KHR_materials_ior, KHR_materials_emissive_strength, KHR_materials_specular, KHR_materials_iridescence, KHR_materials_anisotropy, EXT_materials_bump, KHR_lights_punctual, EXT_meshopt_compression and KHR_meshopt_compression, EXT_mesh_gpu_instancing.
- Handled in parse() via a switch: KHR_draco_mesh_compression, KHR_texture_transform, KHR_mesh_quantization, KHR_materials_unlit.
- Not in the read file: KHR_materials_pbrSpecularGlossiness; KHR_materials_variants and MSFT_texture_dds (the file says they are separate plugins); KHR_animation_pointer and KHR_gaussian_splatting (header only).

Not verified: whether the three.js loader handles KHR_texture_transform texCoord override, or how it treats COLOR_0 when a texture is also present (behaviour not read in code).

### 9. Faceted look: per-face tone

Sources are practitioner forum threads and vendor blogs `[search]`; no benchmark found.

- Vertex colours: cheap in memory (a few bytes per vertex vs a 256x256 texture); interpolate across faces, so colour bleeds at edges unless vertices are split or edge loops added; Maya offers a per-face colour option (https://polycount.com/discussion/comment/2515131). Simplygon recommends vertex colours for distant LODs (https://simplygon.com/features/vertexcolorcasting).
- Textures: palette swaps by changing one swatch (KayKit approach in https://forum.godotengine.org/t/vertex-colours-is-it-only-for-low-poly/139778/26); one shared texture across many assets (Unity thread).
- Performance claims conflict: one source says vertex colours are faster on mobile; another says draw calls matter more than texture reads (https://forums.unrealengine.com/t/vertex-count-vs-texture/379730). Not verified.
- Flat normals and lighting alone: not researched; not verified.
- Hybrid: bake texture colour into vertex colours, or keep palette in texture and tone in vertex colour (community practice, `[search]`).

## What this means for the design

1. Export material channels in the glTF names above only: baseColor (COLOR_0 as multiplier), metallicRoughness with G/B packed, occlusion in R, normal with tangents (MikkTSpace-style, W = handedness). Keep the spec's channel layouts; they are verified (Finding 8).
2. Glass canopies: use KHR_materials_transmission with factor; add KHR_materials_volume only with transmission; set alpha blend to OPAQUE when not alpha-as-coverage. (Finding 8)
3. Emissive strips: use KHR_materials_emissive_strength (default 1.0, do not combine with unlit). (Finding 8)
4. Clearcoat for painted hard surfaces: KHR_materials_clearcoat; clearcoat normal channel not stated, so do not rely on a channel. (Finding 8)
5. Tiling detail: KHR_texture_transform with offset, rotation (radians), scale; composition T*R*S. (Finding 8)
6. Bake inputs for edge wear and dirt: world-space normals must be baked with curvature; AO goes last; padding of 16 px (2 to 4 for colour IDs) is the sourced starting point (Findings 2). Test seams on hard edges, since they persist.
7. Use three.js r187's registered list as the check for what the viewer will read; verify with a grep on the release before relying on a specific extension (Finding 8; file was truncated).
8. SDF text: msdfgen (MIT) is a candidate for lettering; check the JS port licences before use (Finding 5).
9. Projection painting: plan for occlusion testing and orthographic projection; grazing angles should be masked. Algorithm not verified (Finding 4).
10. Per-face tone: vertex colours are the cheap option for tone blocking but bleed at edges; use split vertices on panel edges (Finding 9).

## Not verified / open

- Layer-stack data model (layer contents, mask combine rules, anchor points, smart materials). Needs ArmorPaint source or Substance docs (blocked, 403).
- CPU algorithms for curvature, AO, world-space normals, position and ID maps: not sourced. Adobe AO and curvature settings pages returned 403; the experienceleague curvature page was read but gives no formula.
- Projection painting algorithm details.
- Skin: single-tone to zoned colour rule; detail-layer blend storage; tone change without repainting. Not found.
- Patterns: fabric weave, grip, tiling methods. Not found.
- Licences: ArmorPaint (LICENSE 404; zlib claim only in search), xatlas JS/WASM wrappers, CAMO, msdf npm ports. Not verified.
- glTF: the extension "ratified" status for KHR_materials_diffuse_transmission, retroreflection and others not read. clearcoat normal channel not stated. Viewer behaviour for COLOR_0 with and without textures in three.js not read from code.
- Per-face tone with flat normals: not researched.
- Panel-line methods (geometry vs texture vs normal detail) not researched.
- MikkTSpace reference licence: copy from Rhino docs, not the original; "zlib-style" is a secondary reading.

## Sources

Read (`[read]`):
- https://github.com/KhronosGroup/glTF/tree/main/extensions/2.0/Khronos
- https://github.com/mrdoob/three.js/blob/r187/examples/jsm/loaders/GLTFLoader.js (truncated)
- https://raw.githubusercontent.com/KhronosGroup/glTF/main/specification/2.0/Specification.adoc (two parts)
- https://raw.githubusercontent.com/KhronosGroup/glTF/main/specification/2.0/README.md (no spec content; generated-spec note)
- https://raw.githubusercontent.com/KhronosGroup/glTF/main/extensions/2.0/Khronos/KHR_materials_emissive_strength/README.md
- https://raw.githubusercontent.com/KhronosGroup/glTF/main/extensions/2.0/Khronos/KHR_materials_clearcoat/README.md
- https://raw.githubusercontent.com/KhronosGroup/glTF/main/extensions/2.0/Khronos/KHR_materials_volume/README.md
- https://raw.githubusercontent.com/KhronosGroup/glTF/main/extensions/2.0/Khronos/KHR_materials_transmission/README.md
- https://raw.githubusercontent.com/KhronosGroup/glTF/main/extensions/2.0/Khronos/KHR_texture_transform/README.md
- https://raw.githubusercontent.com/KhronosGroup/glTF-Tutorials/main/README.md
- https://wiki.frozenbyte.com/index.php/3D_Asset_Workflow:_Baking
- https://experienceleague.adobe.com/en/docs/substance-3d/bakers/bakers-settings/curvature-from-mesh
- https://manual.reallusion.com/SkinGen-Plug-in/Content/SkinGen-1/1.0/02-User-Interface/Blending-Layer-Channels.htm
- https://github.com/Chlumsky/msdfgen
- https://github.com/armory3d/armorpaint (README only)

Search snippets only (`[search]`):
- https://helpx.adobe.com/substance-painter/using/baking.html
- https://helpx.adobe.com/substance-3d-bake/bakers-settings/ambient-occlusion-from-mesh.html (403)
- https://helpx.adobe.com/substance-3d-bake/bakers-settings/curvature-from-mesh.html (403)
- https://forums.armorpaint.org/t/release-0-8/22
- https://www.opensourcealternatives.to/item/armorpaint
- https://awesome.ecosyste.ms/projects/github.com%2Frepalash%2Fxatlas-three
- https://docs.blender.org/manual/fr/2.81/sculpt_paint/texture_paint/tool_settings/options.html
- https://developer.blender.org/T98593
- https://polycount.com/discussion/228089/normal-map-seam-issue
- https://devforum.roblox.com/t/texture-bleeding-importing-from-blender-to-roblox/4750687
- https://cdn.jsdelivr.net/npm/three-msdf-text-utils@1.5.0/src/vendor/msdf-generator/README.md
- https://static.makehumancommunity.org/oldsite/documentation/materialsmakeskin.html
- https://sites.google.com/view/universalhuman/documentation/skin-shader-docs
- https://patents.google.com/patent/US10430979
- https://www.ncbi.nlm.nih.gov/pmc/articles/PMC9715738/
- https://github.com/ecsplendid/CAMO
- https://docs.mcneel.com/rhino/8/help/en-us/information/mikktspace_license.htm
- https://polycount.com/discussion/comment/2515131
- https://simplygon.com/features/vertexcolorcasting
- https://forum.godotengine.org/t/vertex-colours-is-it-only-for-low-poly/139778/26
- https://forums.unrealengine.com/t/vertex-count-vs-texture/379730
- https://www.cgchannel.com/?p=178507 (ArmorPaint 1.0 claim, unconfirmed)
