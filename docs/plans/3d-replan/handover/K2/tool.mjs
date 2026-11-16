// K2 driver (not product code): runs a list of released Agent Art tool calls in one process, exactly
// as the CLI bridge `agent-art tool <name> <json>` would, one after another, and writes each reply's
// text to the log and each image reply to a file. It authors nothing itself.
//
//   AGENT_ART_HOME=<home> node tool.mjs <agent-art root> <calls.json> [log file]
// calls.json: [{ "tool": "art_draw", "args": {...}, "out"?: "<png path for an image reply>" }, ...]
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const [root, file, logFile] = process.argv.slice(2);
if (!root || !file)
  throw new Error("usage: node tool.mjs <agent-art root> <calls.json> [log]");
const home = process.env.AGENT_ART_HOME;
if (!home) throw new Error("set AGENT_ART_HOME");
const imp = (p) => import(pathToFileURL(path.join(root, p)).href);
const { Engine } = await imp("src/engine.js");
const { packResult } = await imp("src/server.js");
const { runTool } = await imp("src/mcp.js");
const { closePreview } = await imp("src/preview3/service.js");

const engine = new Engine({ home });
const run = async (op, a) => packResult(await engine.run(op, a));
const calls = JSON.parse(fs.readFileSync(file, "utf8"));
const log = [];
let n = 0;
for (const c of calls) {
  const t0 = performance.now();
  let text = "";
  try {
    const content = await runTool(c.tool, c.args, run);
    for (const p of content) {
      if (p.type === "text") text += p.text;
      else if (p.type === "image") {
        const o = c.out ?? path.join(home, "views", `call-${n}.png`);
        fs.mkdirSync(path.dirname(o), { recursive: true });
        fs.writeFileSync(o, Buffer.from(p.data, "base64"));
        text += ` [image ${o}]`;
      }
    }
  } catch (e) {
    text = `ERROR: ${e.message}`;
  }
  const line = `[${n}] ${c.tool} ${(performance.now() - t0).toFixed(0)} ms: ${text.length > 600 ? text.slice(0, 600) + "..." : text}`;
  console.log(line);
  log.push(line);
  n++;
  if (text.startsWith("ERROR") && !c.optional) break;
}
engine.flush();
await closePreview();
if (logFile) fs.writeFileSync(logFile, log.join("\n") + "\n");
process.exit(0);
