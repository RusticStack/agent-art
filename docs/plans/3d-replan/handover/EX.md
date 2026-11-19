# EX handover: .glb export for Unity (glTFast on URP) and Godot

Target importer: a Unity URP project with glTFast 6.9.1 on URP 17.6. Behaviour below was read from glTFast 6.9.1's own source and feature table (no engine was run).

## Exporter output changes (`src/core3d/backends/gltf.ts`)

Only models with a clear-coated material get different .glb bytes; a model without a coat is written byte for byte as before. The reply also gains a note when emissive strength is written (item 3).

1. **KHR_materials_clearcoat is written.** Before, every coat was dropped with the note "clear coat not written ...", while `materialExtensions()` (`surface/materials.ts`) said the exporter writes it. Now:
   - glass and emissive materials (one glTF material per toolset material) carry `KHR_materials_clearcoat { clearcoatFactor, clearcoatRoughnessFactor }`;
   - opaque triangles, which share one glTF material, are split by coat: uncoated ones keep the material as before, each distinct coat gets a material named `<name>_coat` with the same maps and the extension. That adds one primitive and one material per coat;
   - `clearcoatRoughnessFactor` is the material's coat roughness, or 0.05 when unset (the look sheet's default, `look/materials.ts`), so Unity shows what the studio shows;
   - `extensionsUsed` lists it. Correct per glTF 2.0 and the extension spec; glTFast reads a coat only when the factor is over 0 and then uses its URP clear-coat graph (factor and roughness; no coat normal on URP).
2. **Facts and reply:** `GlbFacts.materials[].clearcoat` (factor) is written and read back (`compareGlbFacts` agrees); the materials line says `, clear coat <factor>`; the note now says where the coat was written and who reads it (glTFast URP partly, UnityGLTF PBRGraph, Godot 4 not).
3. **Reply note for emissive strength:** when `KHR_materials_emissive_strength` is written, a note says glTFast does not read it (its glow shows at strength 1; Godot and UnityGLTF read it). glTF core caps `emissiveFactor` at 1, so there is no portable alternative.

## Checked, no change needed

- **Occlusion:** stays in R of the ORM map (G roughness, B metal), as glTF 2.0 requires. glTFast's URP graphs sample R (`PBR_metallic_roughness.shadersubgraph`, slot 4 "R"); only Unity's own URP Lit reads G, and glTFast never uses it. Not repacked.
- **Colour spaces:** base colour and emissive images are only used in sRGB slots, ORM and normal only in linear slots. glTFast picks a texture's gamma per image, so a shared image would be read wrong; the test asserts none is shared.
- **TANGENT:** already written on every primitive, w of +-1, one w per triangle (test asserts it). Godot generates no tangents by default, so this matters there.
- **Vertex colours and texture transform:** not written (no COLOR_0; `_SWAY` is an app attribute glTFast ignores), so the Godot base-colour-only texture transform limit does not apply.
- **Lights:** not exported (plan step 5 stays a note for later: URP's diffuse has no `1/pi`).

## Tests

- New: `test/3d/export/glb-engines.test.ts` (coat JSON and facts round trip, validator clean, uncoated export unchanged, ORM bytes and channels, colour/data image separation, TANGENT w).
- `test/3d/export/glbshapes.ts`: `texturedAsset` takes an optional assignment list and occlusion bake (defaults unchanged).
