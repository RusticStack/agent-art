# X4: scene pieces the testers could see and not express

## Handover (running)
Branch `wp/X4-scene-pieces` from `next/3d` (e07a02d). Tests: `test/x4-bundle.test.js`, `test/x4-scene.test.js`.

- 9 Bundle budget: done. The preview bundle was built as an es library, and Vite then turns the minifier's codegen
  off (no whitespace removal: every newline and indent stayed, so another bundler could tree-shake it). Nothing
  bundles the preview page again. `rolldownOptions.output.minify:true` in `vite.preview.config.js`: 972.3 -> 812.1 kB
  raw (-160.2 kB), initial 911.0 -> 762.3 kB, lazy 61.3 -> 49.8 kB. No feature removed. Measured with source maps
  (scratch script): three.module 376 kB + three.core 265 kB + GLTFLoader 50 kB were the bulk; no duplicate module
  between chunks. Proof: five neutral scenes (bay, showroom + studio set, hangar walls, noon env, a point light)
  rendered through the bundle and through the sources give byte-identical PNGs. Cap unchanged (972.8 kB).
