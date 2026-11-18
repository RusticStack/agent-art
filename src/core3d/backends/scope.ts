// Dispose scopes for library objects that live in WASM memory (manifold-3d, OpenCascade).
// Such objects are freed only by their own delete(); nothing collects them. A scope adopts every
// object made while it is the innermost open scope and deletes each one exactly once when it
// closes (`using scope = lib.scope()`). `scope.keep(x)` hands one object to the enclosing scope,
// or to the caller when there is none. Objects made with no scope open are not tracked.

/** Frees one library object; `false` means it was already gone (not counted by `free`). */
export type Release = (x: any) => void | boolean;

export class Scope implements Disposable {
  readonly #stack: ScopeStack;
  readonly #owned = new Set<any>();
  #open = true;
  constructor(stack: ScopeStack) {
    this.#stack = stack;
  }
  /** Takes ownership of `x` (once: a second adopt is a no-op). */
  adopt<X>(x: X): X {
    if (this.#open && x != null) this.#owned.add(x);
    return x;
  }
  /** Moves `x` out of this scope to the enclosing one (or to the caller). */
  keep<X>(x: X): X {
    if (this.#owned.delete(x)) this.#stack.adoptAbove(this, x);
    return x;
  }
  /** Stops tracking `x` without freeing it. */
  forget(x: unknown): boolean {
    return this.#owned.delete(x);
  }
  /** Takes every object `other` owns (it keeps none). */
  absorb(other: Scope): void {
    for (const x of other.#owned) this.adopt(x);
    other.#owned.clear();
  }
  get size(): number {
    return this.#owned.size;
  }
  /** Releases what this scope owns now and stays usable; returns how many were released. */
  free(): number {
    let n = 0;
    // every release runs even when one throws; later objects first (made from earlier ones)
    using stack = new DisposableStack();
    const release = this.#stack.release;
    for (const x of this.#owned)
      stack.defer(() => {
        if (release(x) !== false) n++;
      });
    this.#owned.clear();
    stack.dispose();
    return n;
  }
  [Symbol.dispose](): void {
    if (!this.#open) return;
    this.#open = false;
    this.#stack.close(this);
    this.free();
  }
}

/** The open scopes of one library instance, innermost last. */
export class ScopeStack {
  readonly release: Release;
  readonly #open: Scope[] = [];
  constructor(release: Release) {
    this.release = release;
  }
  /** A new scope, made innermost until it is disposed. */
  open(): Scope {
    const s = new Scope(this);
    this.#open.push(s);
    return s;
  }
  /** A new scope that is not open yet (see `enter`). */
  create(): Scope {
    return new Scope(this);
  }
  /** Makes `s` innermost until the returned handle is disposed; frees nothing. */
  enter(s: Scope): Disposable {
    this.#open.push(s);
    return { [Symbol.dispose]: () => this.close(s) };
  }
  /** Gives `x` to the innermost open scope; untracked when none is open. */
  adopt<X>(x: X): X {
    const top = this.#open[this.#open.length - 1];
    return top ? top.adopt(x) : x;
  }
  /** Removes `x` from every open scope (its owner frees it itself). */
  forget(x: unknown): void {
    for (const s of this.#open) s.forget(x);
  }
  get depth(): number {
    return this.#open.length;
  }
  /** @internal */
  adoptAbove(inner: Scope, x: unknown): void {
    const i = this.#open.indexOf(inner);
    if (i > 0) this.#open[i - 1].adopt(x);
  }
  /** @internal */
  close(s: Scope): void {
    const i = this.#open.lastIndexOf(s);
    if (i >= 0) this.#open.splice(i, 1);
  }
}
