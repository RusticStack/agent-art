// Worker thread body for jobs.mjs: the stages that run the engine on the scorer's snapshot of the
// subject's workspace. Each job returns plain JSON.
import { parentPort, workerData } from 'node:worker_threads';
import { Engine } from '../../src/engine.js';
import { assetMetrics } from './metrics.mjs';
import { runCritique } from './critique.mjs';
import { buildSheet } from './sheet.mjs';
import { paintedCanvases } from './paint.mjs';

const jobs = {
  /** A job that never finishes in time: proves the timeout of jobs.mjs (tests only). */
  sleep({ ms }) { const t = Date.now(); while (Date.now() - t < ms); return 'woke'; },
  /** The scorer's own measurements and export of each model, plus the primary's critique (null when this build has none). */
  async workspace({ snap, names, exportDir, primary, wantWalk, brief, exportArgs = {} }) {
    const engine = new Engine({ home: snap });
    try {
      const metrics = {};
      for (const n of names) metrics[n] = await assetMetrics(engine, n, { exportDir, wantWalk: wantWalk && n === primary, exportArgs: exportArgs[n] || {} });
      let critique = null, critique_error = null;
      if (metrics[primary]?.builds) {
        try { critique = await runCritique(engine, primary, brief); } catch (e) { critique_error = String(e.message || e); }
      }
      let painted = [];
      try { painted = metrics[primary]?.builds ? paintedCanvases(engine, snap, primary) : []; } catch { painted = []; }
      return { metrics, critique, critique_error, painted };
    } finally { try { engine.flush(); } catch { /* nothing to flush */ } }
  },
  /** The contact sheet of the final models. */
  async sheet({ snap, models, outFile, renderer }) {
    const engine = new Engine({ home: snap });
    try {
      const r = await buildSheet({ engine, models, outFile, renderer });
      return r;
    } finally { try { engine.flush(); } catch { /* nothing to flush */ } }
  },
};

try {
  const value = await jobs[workerData.job](workerData.input);
  parentPort.postMessage({ ok: true, value });
} catch (e) {
  parentPort.postMessage({ ok: false, error: String(e && e.stack ? e.stack : e).slice(0, 2000) });
}
