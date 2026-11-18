// Preload for measured runs: node --import <file url of this> <script> ...
// Off unless PROBE_OUT is set. With PERF_GO set, waits until that file exists before the
// script starts, so the tree monitor is sampling before any work happens.
// At exit appends one JSON line to PROBE_OUT: wall, peak RSS, peak heap / external /
// array buffers (sampled every 20 ms), user and system CPU, and the bytes V8 allocated in total
// (v8 total_allocated_bytes: allocation volume, which does not depend on timing noise).
import fs from 'node:fs';
import v8 from 'node:v8';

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
    };
    fs.appendFileSync(process.env.PROBE_OUT, JSON.stringify(line) + '\n');
  });
}
