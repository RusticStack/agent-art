// Engine work runs in a worker thread with a timeout: a model that sends the engine into a long loop
// (huge segment counts, runaway CSG) must not hang the scorer. runJob terminates the worker on timeout
// and reports it, so score.mjs can say which stage timed out instead of waiting forever.
import { Worker } from 'node:worker_threads';

export const DEFAULT_TIMEOUT_S = Number(process.env.BENCH3D_TIMEOUT_S || 180);

/** Run job `name` (see worker.mjs) with `input` (structured-cloneable). -> its value; rejects on error or timeout. */
export function runJob(name, input, { timeoutS = DEFAULT_TIMEOUT_S } = {}) {
  return new Promise((resolve, reject) => {
    const w = new Worker(new URL('./worker.mjs', import.meta.url), { workerData: { job: name, input }, resourceLimits: { maxOldGenerationSizeMb: 4096 } });
    let settled = false;
    const done = (fn, v) => { if (settled) return; settled = true; clearTimeout(timer); w.terminate().catch(() => {}); fn(v); };
    const timer = setTimeout(() => done(reject, Object.assign(new Error(`${name} timed out after ${timeoutS} s (the engine did not finish; the stage is skipped and the run is flagged)`), { timeout: true })), timeoutS * 1000);
    w.once('message', (m) => (m.ok ? done(resolve, m.value) : done(reject, new Error(m.error))));
    w.once('error', (e) => done(reject, e));
    w.once('exit', (code) => done(reject, new Error(`${name} worker exited with code ${code} before replying`)));
  });
}
