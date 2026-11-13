// The 3D type check rejects mistyped code and syntax Node cannot erase, and the format check
// rejects an unformatted file. Each case runs on a file written into a temp folder, with the
// project's own settings (tsconfig.core3d.json), through the same scripts `npm run check` and
// `npm run fmt` use: on tsc (always) and on Bun's checker (when Bun is on PATH).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
);
const bunOnPath =
  spawnSync("bun", ["--version"], { windowsHide: true }).status === 0;

/** A temp project that extends the real settings and holds one file. */
function project(file: string, text: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aa-check-"));
  fs.writeFileSync(path.join(dir, file), text);
  fs.writeFileSync(path.join(dir, "package.json"), `{"type":"module"}`);
  const config = {
    extends: path.join(ROOT, "tsconfig.core3d.json").replace(/\\/g, "/"),
    compilerOptions: {
      typeRoots: [
        path.join(ROOT, "node_modules", "@types").replace(/\\/g, "/"),
      ],
    },
    include: [file],
  };
  fs.writeFileSync(path.join(dir, "tsconfig.json"), JSON.stringify(config));
  return dir;
}

function check(dir: string, checker: "tsc" | "bun") {
  const args = [
    path.join(ROOT, "scripts", "check3d.mjs"),
    "-p",
    path.join(dir, "tsconfig.json"),
  ];
  if (checker === "tsc") args.push("--tsc");
  const r = spawnSync(process.execPath, args, {
    encoding: "utf8",
    windowsHide: true,
    env: { ...process.env, AGENT_ART_NO_BUN: checker === "tsc" ? "1" : "" },
  });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
}

const GOOD = `import type { Tool3D } from ${JSON.stringify(path.join(ROOT, "src/tools3d/index.ts").replace(/\\/g, "/"))};
export const names = (tools: Tool3D[]): string[] => tools.map((t) => t.name);
`;
const MISTYPED = `export const count: number = "three";\n`;
const NOT_ERASABLE = `export enum Side { Left, Right }\n`;

for (const checker of ["tsc", "bun"] as const) {
  const skip = checker === "bun" && !bunOnPath ? "bun is not on PATH" : false;

  test(`type check (${checker}): a well-typed file passes`, { skip }, () => {
    const r = check(project("good.ts", GOOD), checker);
    assert.equal(r.code, 0, r.out);
  });

  test(`type check (${checker}): a mistyped file fails`, { skip }, () => {
    const r = check(project("bad.ts", MISTYPED), checker);
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /TS2322/);
  });

  test(
    `type check (${checker}): an enum fails (erasable syntax only)`,
    { skip },
    () => {
      const r = check(project("enum.ts", NOT_ERASABLE), checker);
      assert.equal(r.code, 1, r.out);
      assert.match(r.out, /TS1294/);
    },
  );
}

for (const fmt of ["prettier", "bun"] as const) {
  const skip = fmt === "bun" && !bunOnPath ? "bun is not on PATH" : false;
  test(
    `format check (${fmt}): an unformatted file fails, a formatted one passes`,
    { skip },
    () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aa-fmt-"));
      const bad = path.join(dir, "bad.ts");
      const good = path.join(dir, "good.ts");
      fs.writeFileSync(bad, "export const a = {x:1,  y:'two'}\n");
      fs.writeFileSync(good, 'export const a = { x: 1, y: "two" };\n');
      const run = (file: string) =>
        spawnSync(
          process.execPath,
          [
            path.join(ROOT, "scripts", "fmt3d.mjs"),
            "--check",
            ...(fmt === "prettier" ? ["--prettier"] : []),
            file,
          ],
          { encoding: "utf8", windowsHide: true, cwd: ROOT },
        );
      assert.notEqual(run(bad).status, 0);
      const ok = run(good);
      assert.equal(ok.status, 0, `${ok.stdout}${ok.stderr}`);
    },
  );
}
