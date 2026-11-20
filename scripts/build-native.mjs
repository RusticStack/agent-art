// Builds the native library (the native/ workspace: kernels and the renderer, Rust; the render
// crate links both) into dist/native/:
//   kernels.<platform>.node   the Node addon for this machine (napi-rs, built with cargo)
//   kernels.wasm              the WebAssembly fallback for every platform
// Use: node scripts/build-native.mjs [--native] [--wasm] [--target <rust triple>] [--zig] [--out <dir>]
//   With neither --native nor --wasm it builds both. --target cross-builds the addon for
//   another triple; --zig builds it with `cargo zigbuild` (needs zig and cargo-zigbuild).
// Needs cargo (and `rustup target add wasm32-unknown-unknown` for the WASM file).
// CARGO_TARGET_DIR is honoured; the default keeps build output out of the repository.
// Prints each file with its size. Nothing is installed by this script.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ROOT, run } from './tool3d.mjs';

const args = process.argv.slice(2);
const opt = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const wantNative = args.includes('--native') || !args.includes('--wasm');
const wantWasm = args.includes('--wasm') || !args.includes('--native');
const target = opt('--target');
const zig = args.includes('--zig');
const out = path.resolve(opt('--out') ?? path.join(ROOT, 'dist', 'native'));
const crate = path.join(ROOT, 'native', 'render');
const targetDir = process.env.CARGO_TARGET_DIR ?? (process.platform === 'win32' && fs.existsSync('C:/dev-overflow') ? 'C:/dev-overflow/cargo-target/agent-art-kernels' : path.join(os.tmpdir(), 'agent-art-kernels-target'));
// The shipped files must not hold the builder's folders: the panic messages of the crates and the
// standard library carry source paths, so the cargo and rustup homes are remapped to fixed names.
const cargoHome = process.env.CARGO_HOME ?? path.join(os.homedir(), '.cargo');
const rustupHome = process.env.RUSTUP_HOME ?? path.join(os.homedir(), '.rustup');
const remap = [`--remap-path-prefix=${cargoHome}=/cargo`, `--remap-path-prefix=${rustupHome}=/rustup`, `--remap-path-prefix=${ROOT}=/agent-art`];
const env = { ...process.env, CARGO_TARGET_DIR: targetDir, CARGO_ENCODED_RUSTFLAGS: [...(process.env.RUSTFLAGS ?? '').split(' ').filter(Boolean), ...remap].join('\x1f') };
delete env.RUSTFLAGS;

/** napi-rs file tag of a Rust triple (the names the loader looks for). */
function tagOf(triple) {
  const map = {
    'x86_64-pc-windows-msvc': 'win32-x64-msvc',
    'aarch64-pc-windows-msvc': 'win32-arm64-msvc',
    'x86_64-unknown-linux-gnu': 'linux-x64-gnu',
    'aarch64-unknown-linux-gnu': 'linux-arm64-gnu',
    'x86_64-unknown-linux-musl': 'linux-x64-musl',
    'aarch64-unknown-linux-musl': 'linux-arm64-musl',
    'x86_64-apple-darwin': 'darwin-x64',
    'aarch64-apple-darwin': 'darwin-arm64',
  };
  const t = map[triple.split('.')[0]];
  if (!t) throw new Error(`no file name for target ${triple}`);
  return t;
}

function cargo(argv) {
  const code = run('cargo', argv, { cwd: crate, env });
  if (code !== 0) {
    console.error(`build-native failed: cargo ${argv.join(' ')} exited with ${code}`);
    process.exit(1);
  }
}

const report = (file) => console.log(`${path.relative(ROOT, file)}  ${(fs.statSync(file).size / 1024).toFixed(1)} KiB`);
fs.mkdirSync(out, { recursive: true });

if (wantNative) {
  const triple = target ?? defaultTriple();
  const argv = [zig ? 'zigbuild' : 'build', '--release', '--locked'];
  if (target) argv.push('--target', target);
  cargo(argv);
  const dir = path.join(targetDir, ...(target ? [target.split('.')[0]] : []), 'release');
  const lib = triple.includes('windows') ? 'render.dll' : triple.includes('apple') ? 'librender.dylib' : 'librender.so';
  const dest = path.join(out, `kernels.${tagOf(triple)}.node`);
  fs.copyFileSync(path.join(dir, lib), dest);
  report(dest);
}

if (wantWasm) {
  cargo(['build', '--release', '--locked', '--target', 'wasm32-unknown-unknown', '--no-default-features']);
  const dest = path.join(out, 'kernels.wasm');
  fs.copyFileSync(path.join(targetDir, 'wasm32-unknown-unknown', 'release', 'render.wasm'), dest);
  report(dest);
}

/** The Rust triple of the machine running this script. */
function defaultTriple() {
  const arch = { x64: 'x86_64', arm64: 'aarch64' }[process.arch];
  if (!arch) throw new Error(`no Rust triple for ${process.arch}`);
  if (process.platform === 'win32') return `${arch}-pc-windows-msvc`;
  if (process.platform === 'darwin') return `${arch}-apple-darwin`;
  const gnu = process.report?.getReport()?.header?.glibcVersionRuntime;
  return `${arch}-unknown-linux-${gnu ? 'gnu' : 'musl'}`;
}
