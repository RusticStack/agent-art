// Test reporter that holds one renderer for a shared-renderer test run (scripts/test3d.mjs, look group):
// node --test --test-isolation=none --test-reporter=spec --test-reporter-destination=stdout
//   --test-reporter=./scripts/test3d-hold.mjs --test-reporter-destination=stdout <files>
// All files run in one process, so one hold keeps one browser and a warm page for every file.
// The hold is released when every top-level test that was queued has completed: the run then has
// nothing left that keeps the process alive (a hold kept to the end would keep the browser, and so
// the process, open). A test queued after that takes the hold again.
// Prints nothing (TEST3D_HOLD_DEBUG=1: hold events on stderr).
let hold = null;
let queued = 0, done = 0;
// TEST3D_HOLD_DEBUG=1: one line on stderr when the hold is taken again or released
const say = (m) => { if (process.env.TEST3D_HOLD_DEBUG) process.stderr.write(`test3d-hold: ${m}\n`); };

export default async function* holdReporter(source) {
  const { holdRenderer } = await import('../src/core3d/backends/renderer.ts');
  hold = holdRenderer();
  try {
    for await (const ev of source) {
      if (ev.data?.nesting !== 0) continue;
      if (ev.type === 'test:enqueue') { queued++; if (!hold) { hold = holdRenderer(); say('hold taken again'); } }
      else if (ev.type === 'test:complete') {
        done++;
        if (hold && done >= queued) { const h = hold; hold = null; say(`hold released after ${done} top-level tests`); await h.release(); }
      }
    }
  } finally {
    if (hold) await hold.release();
    hold = null;
  }
}
