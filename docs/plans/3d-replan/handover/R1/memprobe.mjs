// Preload for measuring: node --import ./memprobe.mjs bin/agent-art.js ...
// Samples process.memoryUsage() every 10 ms and, at exit, appends one JSON line to
// MEMPROBE_OUT (or stderr): peak RSS (from the OS, process.resourceUsage().maxRSS),
// peak sampled heapUsed, external and arrayBuffers, in MB.
import fs from 'node:fs';

const peak = { heapUsed: 0, heapTotal: 0, external: 0, arrayBuffers: 0, rss: 0 };
const t0 = performance.now();
const sample = () => {
  const m = process.memoryUsage();
  for (const k of Object.keys(peak)) if (m[k] > peak[k]) peak[k] = m[k];
};
const timer = setInterval(sample, 10);
timer.unref();
process.on('exit', () => {
  sample();
  const mb = (b) => Math.round(b / 1048576);
  const line = JSON.stringify({
    label: process.env.MEMPROBE_LABEL || '',
    maxRSS: Math.round(process.resourceUsage().maxRSS / 1024),
    rss: mb(peak.rss),
    heapUsed: mb(peak.heapUsed),
    heapTotal: mb(peak.heapTotal),
    external: mb(peak.external),
    arrayBuffers: mb(peak.arrayBuffers),
    ms: Math.round(performance.now() - t0),
  });
  if (process.env.MEMPROBE_OUT) fs.appendFileSync(process.env.MEMPROBE_OUT, line + '\n');
  else process.stderr.write(line + '\n');
});
