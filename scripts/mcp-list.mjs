// Starts an `agent-art mcp` process, asks tools/list once, closes stdin and waits for exit.
// Used by test/setup/ and scripts/pack-proof.mjs. Runtime-neutral: the runtime is a command.
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

/**
 * @param {{ entry: string, runtime?: string, profile?: string, home?: string, cwd?: string }} o
 *   runtime: 'node' (this process's executable) or 'bun'.
 * @returns {Promise<{ tools: any[] | undefined, json: string, sha: string, code: number | null, err: string, ms: number }>}
 *   ms: from spawn to the tools/list reply.
 */
export async function listTools({ entry, runtime = 'node', profile = '', home, cwd }) {
  const h = home ?? fs.mkdtempSync(path.join(os.tmpdir(), 'aa-list-'));
  const exe = runtime === 'node' ? process.execPath : runtime;
  const t0 = performance.now();
  const p = spawn(exe, [entry, 'mcp'], {
    cwd, windowsHide: true,
    env: { ...process.env, AGENT_ART_PROFILE: profile, AGENT_ART_HOME: h, AGENT_ART_PORT: '1' },
  });
  let buf = '', err = '', ms = 0;
  const replies = new Map();
  p.stdout.on('data', (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!line) continue;
      const m = JSON.parse(line);
      if (m.id === 1 && !ms) ms = performance.now() - t0;
      replies.set(m.id, m);
    }
  });
  p.stderr.on('data', (d) => { err += d; });
  p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) + '\n');
  p.stdin.end();
  const code = await new Promise((r) => p.on('close', r));
  const tools = replies.get(1)?.result?.tools;
  const json = JSON.stringify(tools ?? null);
  return { tools, json, sha: sha256(json), code, err, ms };
}
