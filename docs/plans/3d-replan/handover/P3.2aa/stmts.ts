// P3.2aa (not product code): the size of a craft document.
/** Statements in a document: every key with its value (a key holding an object counts once). */
export function statements(v: unknown): { keys: number; numbers: number } {
  let keys = 0;
  let numbers = 0;
  const walk = (x: unknown) => {
    if (typeof x === "number") numbers++;
    else if (Array.isArray(x)) x.forEach(walk);
    else if (x && typeof x === "object")
      for (const [, w] of Object.entries(x)) {
        keys++;
        walk(w);
      }
  };
  walk(v);
  return { keys, numbers };
}
