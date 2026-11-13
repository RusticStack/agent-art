#!/usr/bin/env node
// The ONE place that computes and states the MCP tool-list size (limit X2).
//
// The tool list (tools/list: name, description, inputSchema of every tool) is sent to the agent on every session, so
// its size in characters is capped by an exact number. That number used to be a literal in test/quality.test.js that
// every branch edited, and every merge fought over. Now it lives in test/tool-list-size.json and is written by this
// script only:
//
//   npm run tools:size             prints the measured size, the stated size, the difference and the five largest tools
//   npm run tools:size -- --write  states the measured size (run it after a merge, like `npm run docs:llms`)
//   npm run tools:size -- --check  exit code 1 when the stated size is not the measured one
//
// The test stays exact: test/quality.test.js fails when the list sent by the server is not exactly the stated size.
// Growth still needs a reason: say it in the commit that changes test/tool-list-size.json. After a merge conflict in
// that file, take either side and run --write.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { TOOLS } from '../src/mcp.js';

export const SIZE_FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'test', 'tool-list-size.json');
/** The tool list exactly as tools/list sends it. */
export const toolList = () => TOOLS.map(({ name, description, inputSchema }) => ({ name, description, inputSchema }));
/** Its size in characters (what the cap counts). */
export const measuredSize = () => JSON.stringify(toolList()).length;
/** The stated size (test/tool-list-size.json). */
export const statedSize = () => JSON.parse(fs.readFileSync(SIZE_FILE, 'utf8')).size;

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const measured = measuredSize(), args = process.argv.slice(2);
  let stated = null;
  try { stated = statedSize(); } catch { stated = null; }
  const per = toolList().map((t) => [t.name, JSON.stringify(t).length]).sort((a, b) => b[1] - a[1]);
  console.log(`tool list: ${measured} characters measured, ${stated ?? 'none'} stated${stated !== null && stated !== measured ? ` (${measured > stated ? '+' : ''}${measured - stated})` : ''}; ${per.length} tools; largest: ${per.slice(0, 5).map(([n, s]) => `${n} ${s}`).join(', ')}`);
  if (args.includes('--write')) {
    fs.writeFileSync(SIZE_FILE, `${JSON.stringify({ size: measured, how: 'written by `npm run tools:size -- --write` (scripts/tool-list-size.js); never edit by hand' }, null, 2)}\n`);
    console.log(`stated ${measured} in test/tool-list-size.json`);
  } else if (args.includes('--check') && stated !== measured) {
    console.error('the stated size is not the measured one: npm run tools:size -- --write (and give the reason for a growth in the commit)');
    process.exit(1);
  }
}
