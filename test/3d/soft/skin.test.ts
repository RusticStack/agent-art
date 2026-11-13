// Skins from sections: closed and valid over a sweep of parameters; a ruled skin's chines are
// straight lines and its side faces flat; regions per span and side; ends; landmarks.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildSkin } from "../../../src/core3d/soft/skin.ts";
import type { SkinSpec } from "../../../src/core3d/soft/skin.ts";
import { isKernelError } from "../../../src/core3d/kernel/exact/errors.ts";
import { rng } from "../kernel/cases.ts";

const roles = (b: { mesh: { regions: { name: string }[] } }, op: string) =>
  b.mesh.regions.map((r) => r.name.slice(op.length + 1)).sort();

test("ruled box skin: valid, regions per span and side, four chines", () => {
  const b = buildSkin("pod", {
    sections: [
      { name: "rear", at: 0, w: 0.4, h: 0.3 },
      { name: "mid", at: 0.6, w: 0.5, h: 0.35 },
      { name: "front", at: 1.0, w: 0.3, h: 0.2 },
    ],
    detail: 0.05,
  });
  assert.ok(b.mesh.check?.ok, b.mesh.check?.message ?? "");
  assert.deepEqual(roles(b, "pod"), [
    "front-mid".replace("front-mid", "mid-front") + ".bottom",
    "mid-front.left",
    "mid-front.right",
    "mid-front.top",
    "nose",
    "rear-mid.bottom",
    "rear-mid.left",
    "rear-mid.right",
    "rear-mid.top",
    "tail",
  ]);
  const chines = b.lines
    .filter((l) => l.kind === "chine")
    .map((l) => l.name)
    .sort();
  assert.deepEqual(chines, [
    "pod:chine.bottom_left",
    "pod:chine.bottom_right",
    "pod:chine.top_left",
    "pod:chine.top_right",
  ]);
  assert.ok(b.mesh.hardEdges.length > 0);
});

test("ruled chines are straight between sections and side faces flat", () => {
  const b = buildSkin("s", {
    sections: [
      { at: 0, w: 0.4, h: 0.3 },
      { at: 1.2, w: 0.2, h: 0.1, offset: [0, 0.05] },
    ],
    detail: 0.03,
  });
  const ch = b.lines.find((l) => l.name === "s:chine.top_left")!;
  const a = ch.points[0];
  const z = ch.points[ch.points.length - 1];
  let worst = 0;
  for (const p of ch.points) {
    const t = (p[2] - a[2]) / (z[2] - a[2]);
    const q = [0, 1, 2].map((k) => a[k] + (z[k] - a[k]) * t);
    worst = Math.max(worst, Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]));
  }
  assert.ok(worst < 1e-9, `chine off its line by ${worst} m`);
  // every triangle of the top face lies in one plane
  const m = b.mesh;
  const r = m.regions.findIndex((x) => x.name === "s:span1.top");
  const pts: number[][] = [];
  for (let t = 0; t < m.region.length; t++)
    if (m.region[t] === r)
      for (let k = 0; k < 3; k++) {
        const v = m.triangles[t * 3 + k];
        pts.push([
          m.positions[v * 3],
          m.positions[v * 3 + 1],
          m.positions[v * 3 + 2],
        ]);
      }
  const [p0, p1] = [
    pts[0],
    pts.find((p) => Math.hypot(p[0] - pts[0][0], p[2] - pts[0][2]) > 0.1)!,
  ];
  const p2 = pts.find(
    (p) =>
      Math.abs(
        (p[0] - p0[0]) * (p1[2] - p0[2]) - (p[2] - p0[2]) * (p1[0] - p0[0]),
      ) > 0.01,
  )!;
  const u = [p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]];
  const w = [p2[0] - p0[0], p2[1] - p0[1], p2[2] - p0[2]];
  const n = [
    u[1] * w[2] - u[2] * w[1],
    u[2] * w[0] - u[0] * w[2],
    u[0] * w[1] - u[1] * w[0],
  ];
  const l = Math.hypot(n[0], n[1], n[2]);
  let off = 0;
  for (const p of pts)
    off = Math.max(
      off,
      Math.abs(
        ((p[0] - p0[0]) * n[0] +
          (p[1] - p0[1]) * n[1] +
          (p[2] - p0[2]) * n[2]) /
          l,
      ),
    );
  assert.ok(off < 1e-9, `top face off its plane by ${off} m`);
});

test("pointed end: chines run to the apex; domed end: no chine there", () => {
  const b = buildSkin("nose", {
    sections: [
      {
        at: 0,
        shape: "polygon",
        points: [
          [0.3, 0.1],
          [0.2, -0.2],
          [-0.2, -0.2],
          [-0.3, 0.1],
          [0, 0.25],
        ],
      },
      {
        at: 1.5,
        shape: "polygon",
        points: [
          [0.15, 0.05],
          [0.1, -0.1],
          [-0.1, -0.1],
          [-0.15, 0.05],
          [0, 0.12],
        ],
      },
    ],
    ends: { end: { kind: "point", length: 0.6 } },
    detail: 0.04,
  });
  assert.ok(b.mesh.check?.ok, b.mesh.check?.message ?? "");
  const tip: number[] = [0, 0.0, 2.1];
  const chines = b.lines.filter((l) => l.kind === "chine");
  assert.equal(chines.length, 5);
  for (const c of chines) {
    const e = c.points[c.points.length - 1];
    assert.ok(Math.abs(e[2] - tip[2]) < 1e-9, `${c.name} ends at z ${e[2]}`);
  }
  const d = buildSkin("pod", {
    sections: [
      { at: 0, shape: "ellipse", w: 0.4, h: 0.4 },
      { at: 1, shape: "ellipse", w: 0.4, h: 0.4 },
    ],
    ends: { start: "dome", end: "dome" },
    between: "smooth",
    detail: 0.03,
  });
  assert.ok(d.mesh.check?.ok, d.mesh.check?.message ?? "");
  assert.equal(d.lines.length, 0);
  let zmin = Infinity;
  let zmax = -Infinity;
  for (let v = 2; v < d.mesh.positions.length; v += 3) {
    zmin = Math.min(zmin, d.mesh.positions[v]);
    zmax = Math.max(zmax, d.mesh.positions[v]);
  }
  assert.ok(
    Math.abs(zmin + 0.2) < 1e-6 && Math.abs(zmax - 1.2) < 1e-6,
    `dome ends at ${zmin}, ${zmax}`,
  );
});

test("sweep: random sections, shapes, twists, bent spines stay closed and valid", () => {
  const r = rng(7);
  const shapes = ["rect", "ellipse", "superellipse"] as const;
  let n = 0;
  for (let run = 0; run < 24; run++) {
    const count = 2 + Math.floor(r() * 4);
    const bent = run % 3 === 2;
    const ats: number[] = [0];
    for (let i = 1; i < count; i++) ats.push(ats[i - 1] + 0.3 + r());
    const spec: SkinSpec = {
      spine: bent
        ? {
            points: [
              [0, 0, 0],
              [0.1 * r(), 0.2 * r(), 1],
              [0.3 * r(), 0, 2],
            ],
          }
        : undefined,
      between: run % 2 ? "smooth" : "ruled",
      sections: Array.from({ length: count }, (_, i) => ({
        at: bent ? (2 * i) / (count - 1) : ats[i],
        shape: shapes[Math.floor(r() * 3)],
        w: 0.1 + r() * 0.5,
        h: 0.1 + r() * 0.4,
        round: r() < 0.5 ? 0 : r() * 0.05,
        twist: (r() - 0.5) * 30,
        offset: [(r() - 0.5) * 0.05, (r() - 0.5) * 0.1] as [number, number],
      })),
      ends: {
        start: (["flat", "point", "dome"] as const)[run % 3],
        end: (["dome", "flat", "point"] as const)[run % 3],
      },
      detail: 0.04,
    };
    const b = buildSkin(`k${run}`, spec);
    assert.ok(b.mesh.check?.ok, `run ${run}: ${b.mesh.check?.message}`);
    assert.equal(b.mesh.check!.pieces, 1);
    n++;
  }
  assert.equal(n, 24);
});

test("refusals name the section and the fix", () => {
  assert.throws(
    () =>
      buildSkin("x", {
        sections: [
          { at: 0, w: 1, h: 1 },
          { at: 0, w: 1, h: 1 },
        ],
      }),
    (e) =>
      isKernelError(e, "skin.sections" as never) && /section 2/.test(String(e)),
  );
  assert.throws(
    () =>
      buildSkin("x", {
        sections: [
          { at: 0, w: 1, h: 0 },
          { at: 1, w: 1, h: 1 },
        ],
      }),
    (e) =>
      isKernelError(e, "skin.outline" as never) && /w and h/.test(String(e)),
  );
});

test("landmarks by region and fractions, and by nearest point", () => {
  const b = buildSkin("pod", {
    sections: [
      { at: 0, w: 0.4, h: 0.3 },
      { at: 1, w: 0.4, h: 0.3 },
    ],
    detail: 0.05,
    landmarks: [
      { name: "top_mid", region: "span1.top", at: [0.5, 0.5] },
      { name: "nose_tip", near: [0, 0, 5] },
    ],
  });
  const top = b.landmarks.find((l) => l.name === "top_mid")!;
  assert.ok(
    Math.abs(top.at[1] - 0.15) < 1e-9 &&
      Math.abs(top.at[2] - 0.5) < 0.06 &&
      Math.abs(top.at[0]) < 0.06,
    String(top.at),
  );
  const tip = b.landmarks.find((l) => l.name === "nose_tip")!;
  assert.ok(Math.abs(tip.at[2] - 1) < 1e-9);
});
