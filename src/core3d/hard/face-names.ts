// The names a statement's faces go by, short: `floor.left, floor.right, wall.<0-4>.left, ...`.
// A face asked by a plain name that does not exist (`p1:floor` where the pocket has
// `p1:floor.left` and `p1:floor.right`) is answered with the names that do exist for that
// statement and the nearest one; every feature's reply lists its names once.
import { nearestNames } from "../place/index.ts";

const strip = (n: string) => n.replace(/#\d+$/, "");

/** The statement a face name belongs to: `p1` of `p1:floor.left`, `row` of `row.3:wall.0`. */
export const ownerOf = (name: string): string =>
  name.slice(0, Math.max(0, name.indexOf(":"))).replace(/\.\d+$/, "");

/** Every distinct face name of statement `id` (its pattern copies `id.<k>:...` too), pieces folded. */
export function namesOf(names: Iterable<string>, id: string): string[] {
  const out = new Set<string>();
  for (const n0 of names) {
    const n = strip(n0);
    if (n.startsWith(`${id}:`) || new RegExp(`^${esc(id)}\\.\\d+:`).test(n))
      out.add(n);
  }
  return [...out].sort(byNatural);
}
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const byNatural = (a: string, b: string) =>
  a.localeCompare(b, "en", { numeric: true });

/**
 * Short list of names: runs of numbers folded into `<0-4>` (or `<0,2,5>`), the statement's id
 * said once: `floor.left, floor.right, wall.<0-4>.left, wall.<0-4>.right`.
 */
export function shortNames(names: string[], id: string): string {
  const groups = new Map<string, number[][]>();
  for (const n of names) {
    const rest = n.startsWith(`${id}:`) ? n.slice(id.length + 1) : n;
    const nums = [...rest.matchAll(/\d+/g)].map((m) => Number(m[0]));
    const key = rest.replace(/\d+/g, "#");
    groups.set(key, [...(groups.get(key) ?? []), nums]);
  }
  const parts: string[] = [];
  for (const [key, list] of groups) {
    if (list.length === 1) {
      let k = 0;
      parts.push(key.replace(/#/g, () => String(list[0]![k++])));
      continue;
    }
    // each number slot: its values as a range or a list
    const slots = list[0]!.map((_, i) => [...new Set(list.map((l) => l[i]!))]);
    let k = 0;
    parts.push(
      key.replace(/#/g, () => {
        const v = slots[k++]!.sort((a, b) => a - b);
        if (v.length === 1) return String(v[0]);
        const run = v.every((x, i) => i === 0 || x === v[i - 1]! + 1);
        return run ? `<${v[0]}-${v[v.length - 1]}>` : `<${v.join(",")}>`;
      }),
    );
  }
  return parts.join(", ");
}

/** `faces of "p1": floor.left, floor.right, wall.<0-3>.left, ...` (empty when it has none). */
export function facesLine(names: Iterable<string>, id: string): string {
  const own = namesOf(names, id);
  return own.length ? `faces of "${id}": ${shortNames(own, id)}` : "";
}

/**
 * For a face asked by a name that is not there (`id:role`): the statement's names and the
 * nearest one, or null when the statement has no faces among `names`.
 */
export function unknownFaceHint(
  names: Iterable<string>,
  asked: string,
): { text: string; nearest: string } | null {
  const id = ownerOf(asked) || asked.split(":")[0]!;
  const own = namesOf(names, id);
  if (!own.length) return null;
  // the plain role first: "floor" for "floor.left" and "floor.right"
  const role = asked.slice(asked.indexOf(":") + 1);
  const same = own.filter((n) => {
    const r = n.slice(n.indexOf(":") + 1);
    return r === role || r.startsWith(`${role}.`) || r.startsWith(`${role}#`);
  });
  const nearest = same[0] ?? nearestNames(strip(asked), own, 1)[0]!;
  return {
    text: `"${id}" has no face "${role}"; its faces: ${shortNames(own, id)}; nearest: "${nearest}"`,
    nearest,
  };
}
