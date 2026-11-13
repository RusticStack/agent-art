// The headless preview page (P0.3) as one self-contained module: web/preview/page.js with three.js and the runtime
// package (packages/three) bundled in -> dist/preview/page.js. A published install has no three (it is a dev
// dependency) and no packages/, so this bundle is how `art_model preview {renderer:"three"}` gets them; a source
// checkout serves the sources instead (src/preview3/page.js). Separate from the web UI build on purpose: nothing here
// enters the viewer's chunks or their budgets. Run by `npm run build:ui`.
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const here = (p) => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig({
  root: here('./web/preview'),
  publicDir: false,
  logLevel: 'warn',
  resolve: {
    alias: [
      // packages/three loads three's node-material handler with a dynamic import, which a bundler emits as a ~330 kB chunk
      // even when it is never called; the preview page never uses node materials (see web/preview/no-nodes.js)
      { find: /^three\/addons\/tsl\/WebGLNodesHandler\.js$/, replacement: here('./web/preview/no-nodes.js') },
      { find: /^@rusticstack\/agent-art-three$/, replacement: here('./packages/three/src/index.js') },
      { find: /^@rusticstack\/agent-art-three\/(.+)$/, replacement: here('./packages/three/src') + '/$1.js' },
    ],
  },
  build: {
    outDir: here('./dist/preview'),
    emptyOutDir: true,
    sourcemap: false,
    minify: true,
    copyPublicDir: false,
    reportCompressedSize: false,
    chunkSizeWarningLimit: 1200,
    lib: { entry: here('./web/preview/page.js'), formats: ['es'], fileName: () => 'page.js' },
    rolldownOptions: {
      // keep /*! */ and @license notices (three.js is MIT)
      // X4: minify:true also removes whitespace. Vite's es lib default keeps every newline and indent (codegen:false, so
      // other bundlers can tree-shake a library); nothing bundles this page again, and the same code minus the whitespace
      // is about 19% smaller. Shader strings are string literals and stay byte-identical.
      output: { comments: { legal: true, annotation: false, jsdoc: false }, chunkFileNames: '[name]-[hash].js', minify: true },
    },
  },
});
