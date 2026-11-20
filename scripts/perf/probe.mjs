// Preload for measured runs: node --import <file url of this> <script> ...
// Off unless PROBE_OUT is set. With PERF_GO set, waits until that file exists before the
// script starts, so the tree monitor is sampling before any work happens.
// At exit appends one JSON line to PROBE_OUT: wall, peak RSS, peak heap / external /
// array buffers (sampled every 20 ms), user and system CPU, and the bytes V8 allocated in total
// (v8 total_allocated_bytes: allocation volume, which does not depend on timing noise).
import fs from 'node:fs';
import v8 from 'node:v8';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { syncBuiltinESMExports } from 'node:module';

if (process.env.PROBE_OUT) {
  const go = process.env.PERF_GO;
  if (go) {
    const until = Date.now() + 60_000;
    while (!fs.existsSync(go) && Date.now() < until) await new Promise((r) => setTimeout(r, 5));
  }
  const t0 = performance.now();
  const c0 = process.resourceUsage();
  let peakHeap = 0, peakExt = 0, peakAB = 0;
  const read = () => {
    const m = process.memoryUsage();
    if (m.heapUsed > peakHeap) peakHeap = m.heapUsed;
    if (m.external > peakExt) peakExt = m.external;
    if (m.arrayBuffers > peakAB) peakAB = m.arrayBuffers;
  };
  // PROBE_OPENS=<home>: count the files opened under the home, split into the flat home (outside
  // spaces/) and the project stores (spaces/). Wraps the fs entry points that open a file by path.
  const opens = { flat: 0, store: 0 };
  const under = process.env.PROBE_OPENS ? path.resolve(process.env.PROBE_OPENS).toLowerCase() + path.sep : null;
  if (under) {
    const spaces = under + 'spaces' + path.sep;
    const count = (p) => {
      if (typeof p !== 'string' && !(p instanceof URL) && !Buffer.isBuffer(p)) return;
      let s;
      try { s = path.resolve(p instanceof URL ? fileURLToPath(p) : String(p)).toLowerCase(); } catch { return; }
      if (!s.startsWith(under)) return;
      if (s.startsWith(spaces)) opens.store++;
      else opens.flat++;
    };
    const wrap = (obj, names) => {
      for (const n of names) {
        const f = obj[n];
        if (typeof f !== 'function') continue;
        obj[n] = function (p, ...rest) { count(p); return f.call(this, p, ...rest); };
      }
    };
    wrap(fs, ['openSync', 'open', 'readFileSync', 'readFile', 'createReadStream', 'writeFileSync', 'writeFile', 'appendFileSync', 'createWriteStream']);
    wrap(fs.promises, ['open', 'readFile', 'writeFile', 'appendFile']);
    syncBuiltinESMExports();
  }
  const tick = setInterval(read, 20);
  tick.unref();
  process.on('exit', () => {
    read();
    const r = process.resourceUsage();
    const mb = (x) => Math.round((x / 1048576) * 10) / 10;
    const line = {
      wall_ms: Math.round(performance.now() - t0),
      peak_rss_mb: mb(r.maxRSS * 1024),
      peak_heap_mb: mb(peakHeap),
      peak_external_mb: mb(peakExt),
      peak_arraybuffers_mb: mb(peakAB),
      allocated_mb: mb(v8.getHeapStatistics().total_allocated_bytes),
      cpu_user_ms: Math.round((r.userCPUTime - c0.userCPUTime) / 1000),
      cpu_sys_ms: Math.round((r.systemCPUTime - c0.systemCPUTime) / 1000),
      ...(under ? { opens_flat: opens.flat, opens_store: opens.store } : {}),
    };
    fs.appendFileSync(process.env.PROBE_OUT, JSON.stringify(line) + '\n');
  });
}
