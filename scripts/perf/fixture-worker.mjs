// Worker thread of the canvases-2000 fixture build: runs one batch of planned tool calls in its
// own side home with its own engine, exactly as the sequential build does per batch of 100.
import { parentPort } from 'node:worker_threads';
import fs from 'node:fs';
import { Engine } from '../../src/engine.js';
import { runTool } from '../../src/mcp.js';

parentPort.on('message', async ({ side, calls }) => {
  try {
    fs.rmSync(side, { recursive: true, force: true });
    const engine = new Engine({ home: side });
    try {
      for (const [t, args] of calls) {
        const content = await runTool(t, args, (op, a) => engine.run(op, a));
        const text = content.filter((c) => c.type === 'text').map((c) => c.text).join('\n');
        if (/^Error/m.test(text)) throw new Error(`${t} ${JSON.stringify(args).slice(0, 200)}: ${text.slice(0, 300)}`);
      }
    } finally {
      engine.flush();
    }
    parentPort.postMessage({ ok: true, side });
  } catch (e) {
    parentPort.postMessage({ ok: false, side, error: String(e?.stack || e) });
  }
});
