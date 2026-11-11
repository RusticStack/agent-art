// Child process for the preview lifecycle tests (test/preview3-browser.test.js): start the three.js preview's browser
// with one render, print "READY", then leave the way argv[2] says, so the parent can check that no browser outlives us.
//   exit         process.exit(0) right away (the browser is still up)
//   throw        an uncaught exception
//   sigint       process.emit('SIGINT') (what a terminal Ctrl+C runs: Playwright's handler)
//   sigterm      process.emit('SIGTERM')
//   wait         stay alive until the parent kills us (a hard kill on Windows)
// Env: AGENT_ART_HOME (a temp folder).
import { Engine } from '../../src/engine.js';

const mode = process.argv[2] || 'exit';
const e = new Engine({ home: process.env.AGENT_ART_HOME });
e.run('model_create', { name: 'crate', parts: [{ type: 'box', w: 32, h: 32, d: 32, color: '#8a5a32' }] });
const r = await e.run('model_preview', { name: 'crate', renderer: 'three', views: ['iso'], size: 64 });
console.log(`READY ${process.pid} ${r.renderer}`);
if (mode === 'exit') process.exit(0);
else if (mode === 'throw') setTimeout(() => { throw new Error('boom (expected by the test)'); }, 10);
else if (mode === 'sigint') process.emit('SIGINT');
else if (mode === 'sigterm') process.emit('SIGTERM');
else setInterval(() => {}, 1000);
