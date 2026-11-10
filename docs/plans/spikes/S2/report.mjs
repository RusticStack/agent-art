// Prints the measurement tables (markdown) from out/bench_*.json written by run.mjs.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const outDir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'out');
const short = (s) => (s || '').replace('ANGLE (AMD, AMD Radeon RX 9070 XT (0x00007550) Direct3D11 vs_5_0 ps_5_0, D3D11)', 'RX 9070 XT, D3D11')
  .replace('ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)', 'SwiftShader');
const d = (x) => (x == null ? '-' : typeof x === 'string' ? x : `${x.maxChannelDiff}`);
console.log('| config | mode | scene | backend (adapter) | tris | cold to first frame ms (first-frame part) | warm ms (first-frame part) | frame ms: synced median / p90 / pipelined avg | screenshot | same-browser max diff | new-browser max diff | errors |');
console.log('|---|---|---|---|---|---|---|---|---|---|---|---|');
const cross = [];
for (const f of fs.readdirSync(outDir).filter((n) => n.startsWith('bench_') && n.endsWith('.json'))) {
  const j = JSON.parse(fs.readFileSync(path.join(outDir, f), 'utf8'));
  const rows = Array.isArray(j) ? j : j.rows;
  for (const r of rows) {
    const be = (r.backend || 'FAILED').replace('WebGL2 (WebGPURenderer fallback)', 'WebGL2 fallback').replace('WebGL2 (WebGLRenderer + WebGLNodesHandler)', 'WebGL2 + NodesHandler').replace('WebGL2 (WebGLRenderer)', 'WebGL2');
    console.log(`| ${r.config} | ${r.mode}${r.post ? '+post' : ''} | ${r.scene} | ${be} (${short(r.adapter) || '?'}) | ${r.triangles ?? '-'} | ${r.coldFirstFrameMs} (${r.coldCompileFrameMs}) | ${r.warmFirstFrameMs} (${r.warmCompileFrameMs}) | ${r.frameMedianMs} / ${r.frameP90Ms} / ${r.throughputMs ?? '-'} | ${r.screenshot ? 'yes' : 'no'} | ${d(r.sameBrowserDiff)} | ${d(r.newBrowserDiff)} | ${[...(r.errors || []), ...(r.contextLost || []).filter(Boolean).map((n) => 'context lost'), ...(r.events || [])].join('; ').slice(0, 140) || '-'} |`);
  }
  if (j.cross) for (const [k, v] of Object.entries(j.cross)) cross.push(`| ${rows[0]?.config} | ${k} | ${v.maxChannelDiff} | ${v.differingChannels} |`);
}
console.log('\n| config | pair | max channel diff | differing channels (of 786432) |\n|---|---|---|---|');
for (const c of cross) console.log(c);
