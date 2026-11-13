# Y4 render, lights, cloth, marks, surface: running handover

Branch `wp/Y4-render-marks` from `next/3d` e6fa451. Scratch and AGENT_ART_HOME under `C:\dev-overflow\claude-tmp\y4\`.

## Status by item

1. Black frame: DONE. Test `test/y4-black.test.js`.
   - Root cause: the preview .glb carries no tangents. three then derives the tangent frame from UV derivatives. A
     flat-colour face has none, so the anisotropic highlight (dark_anodised, brushed_metal: any `anisotropy`) divides
     by zero at some view angles. The non-finite pixels spread over the frame through bloom and AO.
   - Fix: `src/materials.js` writes vertex tangents for every anisotropic material, also in the preview.
   - The guard never fired on real shots: it read the page's base64 string as bytes. It now decodes it, and also
     fires when the subject alone is black (the page counts the model's dark pixels: `dark` of `drawn`).
   - Measured (mean sheet level, plate in `#26282c`): before 0.0 (black), after 28.5; the same plate without
     anisotropy 28.7.
   - Smoke: `black-aniso-studio.png`.
