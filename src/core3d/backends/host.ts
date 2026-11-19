// A pool of worker threads, each with its own CAD library instance, for statements computed
// ahead of the build's main loop. The library's WebAssembly is compiled once (`compileCadModule`)
// and every worker instantiates that one module. Results cross as transferred buffers. Each
// worker has a cap on its JS heap (`resourceLimits`); WebAssembly memory is not capped by it and
// never shrinks, so each worker reports its library memory after every task and is replaced when
// it passes the limit (or after every task, when `recycle: "each"`, a test switch).
//
// The worker side is the same module file as its caller (`entry`): it calls `serveCadWorker`
// at load, which does nothing on the main thread. This is the only file that uses worker_threads.

import os from "node:os";
import {
  Worker,
  isMainThread,
  parentPort,
  workerData,
} from "node:worker_threads";
import { compileCadModule, cadOfPlainImport, loadCad } from "./cad.ts";
import type { Cad } from "./cad.ts";

/** Library memory a worker may reach before it is replaced, MB (env AGENT_ART_CAD_WORKER_MB). */
export const WORKER_MEMORY_MB = 1536;
/** JS heap cap of a worker, MB. */
const WORKER_HEAP_MB = 4096;
/** Stack of a worker thread, MB (the kinds recurse deeply on large outlines). */
const WORKER_STACK_MB = 64;
/** Memory kept free for the main thread and the rest of the machine, MB, when the size is chosen. */
const RESERVE_MB = 4096;
/**
 * Memory one worker is counted at when the size is chosen, MB: a library instance with its code
 * is about 175 MB after a build (NB2), a worker thread's own heap the rest.
 */
export const WORKER_BUDGET_MB = 256;
/** Most workers the pool starts on its own (the weapon's graph gains nothing past 8). */
const MAX_WORKERS = 8;

/**
 * Workers for a CAD pool: `AGENT_ART_CAD_WORKERS` when set (1 or 0: no pool, every statement in
 * process), else from the machine: one per core left after the main thread, as many as the free
 * memory holds (free memory less a reserve, `WORKER_BUDGET_MB` each), at most 8. `freeMb` is the
 * free memory to plan with (default: `process.availableMemory()`).
 */
export function poolSize(
  env: NodeJS.ProcessEnv = process.env,
  freeMb: number = process.availableMemory() / 2 ** 20,
  cores: number = os.availableParallelism(),
): number {
  const set = env.AGENT_ART_CAD_WORKERS;
  if (set !== undefined && set.trim() !== "") {
    const n = Math.floor(Number(set));
    return Number.isFinite(n) && n > 1 ? n : 0;
  }
  const n = Math.min(
    MAX_WORKERS,
    Math.max(0, cores - 1),
    Math.floor((freeMb - RESERVE_MB) / WORKER_BUDGET_MB),
  );
  return n > 1 ? n : 0;
}

const workerMemoryMb = (env = process.env): number => {
  const v = Number(env.AGENT_ART_CAD_WORKER_MB);
  return Number.isFinite(v) && v > 0 ? v : WORKER_MEMORY_MB;
};

export interface PoolOptions {
  /** The module file the workers run (it calls `serveCadWorker` with `role`). */
  entry: URL;
  role: string;
  size: number;
  /** "each": a new worker for every task (tests: a result never depends on what ran before it). */
  recycle?: "each";
  /** Library memory past which a worker is replaced, MB. */
  memoryMb?: number;
}

/** What one task cost, and the pool's counts. */
export interface PoolStats {
  started: number;
  recycled: number;
  tasks: number;
  failed: number;
  /** Largest library memory a worker reported, bytes. */
  peakBytes: number;
}

interface Job {
  data: unknown;
  /** Larger first (the expected cost); equal ones in the order they came. */
  priority: number;
  transfer: ArrayBuffer[];
  ok: (v: unknown) => void;
  no: (e: Error) => void;
}

interface Slot {
  worker: Worker;
  ready: Promise<void>;
  job: Job | null;
  /** The init generation this worker has. */
  init: number;
  dead: boolean;
}

/**
 * A pool of CAD worker threads. `run` queues a task (first in, first out) and resolves with the
 * worker's answer; it rejects when the worker fails or stops, and the caller then does the work
 * itself. `init` sets data every worker gets before its next task (and every new worker).
 */
export class CadPool {
  readonly size: number;
  readonly stats: PoolStats = {
    started: 0,
    recycled: 0,
    tasks: 0,
    failed: 0,
    peakBytes: 0,
  };
  private readonly o: PoolOptions;
  private readonly module: WebAssembly.Module;
  private readonly slots: Slot[] = [];
  private readonly queue: Job[] = [];
  private initData: unknown = undefined;
  private initGen = 0;
  private closed = false;

  private constructor(o: PoolOptions, module: WebAssembly.Module) {
    this.o = o;
    this.module = module;
    this.size = o.size;
    for (let i = 0; i < o.size; i++) this.slots.push(this.spawn());
  }

  /**
   * Starts a pool for the library instance `cad` (null when a pool cannot run: fewer than two
   * workers, a library opened through a custom import, or no WebAssembly file found).
   */
  static async start(cad: Cad, o: PoolOptions): Promise<CadPool | null> {
    if (o.size < 2 || !cadOfPlainImport(cad)) return null;
    const module = await compileCadModule();
    if (!module) return null;
    return new CadPool(o, module);
  }

  /** Resolves when every worker has its library instance (the `pool-start` measure). */
  async ready(): Promise<void> {
    await Promise.all(this.slots.map((s) => s.ready.catch(() => {})));
  }

  /** Data every worker receives before its next task (structured clone). */
  init(data: unknown): void {
    this.initData = data;
    this.initGen++;
  }

  run<T>(
    data: unknown,
    transfer: ArrayBuffer[] = [],
    priority = 0,
  ): Promise<T> {
    if (this.closed) return Promise.reject(new Error("cad pool closed"));
    return new Promise<T>((ok, no) => {
      const job = {
        data,
        priority,
        transfer,
        ok: ok as (v: unknown) => void,
        no,
      };
      // the queue stays sorted, largest first, stable for equal priorities
      let i = this.queue.length;
      while (i > 0 && this.queue[i - 1]!.priority < priority) i--;
      this.queue.splice(i, 0, job);
      this.pump();
    });
  }

  close(): void {
    this.closed = true;
    for (const j of this.queue.splice(0)) j.no(new Error("cad pool closed"));
    for (const s of this.slots) {
      s.dead = true;
      s.job?.no(new Error("cad pool closed"));
      s.job = null;
      void s.worker.terminate();
    }
  }

  private spawn(): Slot {
    const worker = new Worker(this.o.entry, {
      workerData: {
        cadPool: this.o.role,
        module: this.module,
      },
      resourceLimits: {
        maxOldGenerationSizeMb: WORKER_HEAP_MB,
        stackSizeMb: WORKER_STACK_MB,
      },
      // none of the parent's flags: its heap and stack come from resourceLimits, and a worker
      // refuses flags such as the test runner's
      execArgv: [],
    });
    worker.unref();
    this.stats.started++;
    const slot: Slot = {
      worker,
      ready: Promise.resolve(),
      job: null,
      init: 0,
      dead: false,
    };
    slot.ready = new Promise<void>((ok, no) => {
      const first = (m: { type?: string; message?: string }) => {
        if (m?.type === "ready") ok();
        else if (m?.type === "fatal")
          no(new Error(m.message ?? "worker failed"));
      };
      worker.once("message", first);
      worker.once("error", (e) => no(e as Error));
    });
    // a worker that cannot load its library: the pool shrinks by one
    slot.ready.catch(() =>
      this.drop(slot, new Error("cad worker did not start")),
    );
    worker.on("message", (m: Reply) => this.answer(slot, m));
    worker.on("error", (e) => this.drop(slot, e as Error));
    worker.on("exit", () => this.drop(slot, new Error("cad worker stopped")));
    return slot;
  }

  private answer(slot: Slot, m: Reply): void {
    if (m?.type !== "done" && m?.type !== "error") return;
    const job = slot.job;
    slot.job = null;
    this.stats.tasks++;
    this.stats.peakBytes = Math.max(this.stats.peakBytes, m.memory ?? 0);
    if (job) {
      if (m.type === "done") job.ok(m.result);
      else {
        this.stats.failed++;
        job.no(new Error(m.message ?? "cad worker task failed"));
      }
    }
    const limit = (this.o.memoryMb ?? workerMemoryMb()) * 2 ** 20;
    if (this.o.recycle === "each" || (m.memory ?? 0) > limit)
      this.replace(slot);
    else this.idle(slot);
    this.pump();
  }

  private idle(slot: Slot): void {
    if (!slot.job) slot.worker.unref();
  }

  private replace(slot: Slot): void {
    slot.dead = true;
    void slot.worker.terminate();
    const i = this.slots.indexOf(slot);
    if (i < 0 || this.closed) return;
    this.stats.recycled++;
    this.slots[i] = this.spawn();
  }

  private drop(slot: Slot, e: Error): void {
    if (slot.dead) return;
    slot.dead = true;
    const job = slot.job;
    slot.job = null;
    if (job) {
      this.stats.failed++;
      job.no(e);
    }
    const i = this.slots.indexOf(slot);
    if (i >= 0) this.slots.splice(i, 1);
    if (!this.slots.length)
      for (const j of this.queue.splice(0)) j.no(new Error("no cad worker"));
    else this.pump();
  }

  private pump(): void {
    for (const slot of this.slots) {
      if (!this.queue.length) return;
      if (slot.job || slot.dead) continue;
      const job = this.queue.shift()!;
      slot.job = job;
      slot.worker.ref();
      const send = () => {
        if (slot.dead) return;
        if (slot.init !== this.initGen) {
          slot.worker.postMessage({ type: "init", data: this.initData });
          slot.init = this.initGen;
        }
        slot.worker.postMessage({ type: "task", data: job.data }, job.transfer);
      };
      slot.ready.then(send, () => {});
    }
  }
}

interface Reply {
  type: "ready" | "done" | "error" | "fatal";
  result?: unknown;
  message?: string;
  /** The worker's library memory after the task, bytes. */
  memory?: number;
}

/** A worker's task handler: the answer and the buffers to transfer with it. */
export type WorkerHandler = (
  data: unknown,
) => Promise<{ result: unknown; transfer?: ArrayBuffer[] }>;

/**
 * On a pool worker of `role`: loads the library from the shared module, then answers tasks with
 * `make(cad, init)`'s handler (made again when the init data changes). Does nothing elsewhere.
 */
export function serveCadWorker(
  role: string,
  make: (cad: Cad, init: unknown) => WorkerHandler,
): void {
  if (isMainThread || !parentPort) return;
  const wd = workerData as { cadPool?: string; module?: WebAssembly.Module };
  if (wd?.cadPool !== role) return;
  const port = parentPort;
  let handler: WorkerHandler | null = null;
  let init: unknown = undefined;
  const cadP = loadCad({ module: wd.module });
  cadP.then(
    () => port.postMessage({ type: "ready" }),
    (e: Error) => port.postMessage({ type: "fatal", message: e.message }),
  );
  // one task at a time, in order
  let chain = Promise.resolve();
  port.on("message", (m: { type: string; data: unknown }) => {
    chain = chain.then(async () => {
      const cad = await cadP;
      if (m.type === "init") {
        init = m.data;
        handler = null;
        return;
      }
      if (m.type !== "task") return;
      try {
        handler ??= make(cad, init);
        const r = await handler(m.data);
        port.postMessage(
          { type: "done", result: r.result, memory: cad.memoryBytes() },
          r.transfer ?? [],
        );
      } catch (e) {
        port.postMessage({
          type: "error",
          message: String((e as Error)?.message ?? e).slice(0, 500),
          memory: cad.memoryBytes(),
        });
      }
    });
  });
}
