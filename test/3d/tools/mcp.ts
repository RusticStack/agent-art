// The beta-2 tool tests' MCP client: a real `agent-art mcp --profile 3d` server over stdio, its
// own AGENT_ART_HOME (never ~/.agent-art), one call at a time.
import { spawn } from "node:child_process";
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "..",
);

/** A small hard recipe: a box with a door recess and a chamfer, and a separate lid (two bodies). */
export const CRATE = [
  {
    id: "box",
    kind: "stack",
    params: {
      blocks: [
        {
          name: "base",
          outline: { rect: [0.4, 0.3], centre: [0, 0.15] },
          plane: "left",
          depth: 0.5,
        },
      ],
    },
  },
  {
    id: "door",
    kind: "pocket",
    inputs: ["box"],
    params: {
      face: "box:base.end",
      outline: { rect: [0.2, 0.2] },
      depth: 0.02,
      symmetry: "none",
      at: [{ rel: "centred_on", face: "box:base.end" }],
    },
  },
  {
    id: "lid",
    kind: "stack",
    params: {
      blocks: [
        {
          name: "top",
          outline: { rect: [0.44, 0.04], centre: [0, 0.31] },
          plane: "left",
          depth: 0.54,
        },
      ],
    },
  },
  {
    id: "fin",
    kind: "finish",
    inputs: ["door"],
    params: { clamp: true, rules: [{ chamfer: 0.004, edges: "outer" }] },
  },
];

export const CRATE_SURFACE = {
  unwrap: { density: 256 },
  materials: { wood: { colour: "#7a5532", roughness: 0.8, metallic: 0 } },
  assign: [
    { material: "wood", body: "box" },
    { material: "painted_metal", body: "lid" },
  ],
  layers: [
    {
      id: "worn",
      kind: "wear",
      wear: { strength: 0.3, scuffs: true, dust: true },
    },
  ],
};

export class Server {
  home: string;
  private p: ChildProcessWithoutNullStreams;
  private buf = "";
  private id = 0;
  private waiting = new Map<number, (m: any) => void>();
  constructor() {
    this.home = fs.mkdtempSync(path.join(os.tmpdir(), "aa-tools3d-"));
    this.p = spawn(
      process.execPath,
      [path.join(ROOT, "bin", "agent-art.js"), "mcp", "--profile", "3d"],
      {
        env: { ...process.env, AGENT_ART_HOME: this.home, AGENT_ART_PORT: "1" },
      },
    );
    this.p.stdout.on("data", (d) => {
      this.buf += d;
      let i;
      while ((i = this.buf.indexOf("\n")) >= 0) {
        const m = JSON.parse(this.buf.slice(0, i));
        this.buf = this.buf.slice(i + 1);
        this.waiting.get(m.id)?.(m);
      }
    });
    this.p.stderr.resume();
  }
  send(method: string, params: unknown): Promise<any> {
    const id = ++this.id;
    return new Promise((ok) => {
      this.waiting.set(id, ok);
      this.p.stdin.write(
        JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n",
      );
    });
  }
  /** A tool call: the reply's JSON, or throws with the error text. */
  async call(name: string, args: Record<string, unknown>): Promise<any> {
    const m = await this.send("tools/call", { name, arguments: args });
    const text = m.result?.content?.[0]?.text ?? JSON.stringify(m.error);
    if (m.result?.isError || m.error) throw new Error(text);
    return JSON.parse(text);
  }
  async close(): Promise<void> {
    this.p.stdin.end();
    await new Promise((r) => this.p.on("close", r));
    fs.rmSync(this.home, { recursive: true, force: true });
  }
}
