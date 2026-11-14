// Faceting of a body with details laid on it (bands, recesses): the body under them is faceted by
// its own structure (unless it was faceted before the details were laid), then the details are laid on the faceted body again, as stated. So the
// details stay as built (straight strips, flat floors) and follow the facets' creases.
import type { MeshKernel } from "../kernel/mesh/index.ts";
import { facetTone } from "../kernel/mesh/facet.ts";
import { addBands } from "./band.ts";
import { cutRecesses } from "./recess.ts";
import type { FacetBodyOptions } from "./join.ts";
import type { FacetedBody } from "./facet-body.ts";
import type { SoftBody } from "./types.ts";

export function facetDetail(
  k: MeshKernel,
  body: SoftBody,
  opts: FacetBodyOptions,
  facet: (k: MeshKernel, b: SoftBody, o: FacetBodyOptions) => FacetedBody,
): FacetedBody {
  const st = body.structure;
  if (!st || st.kind !== "detail")
    throw new Error("facetDetail: not a detail body");
  // a body already faceted (it carries its methods) is kept as it is
  const f: FacetedBody =
    "methods" in st.base ? (st.base as FacetedBody) : facet(k, st.base, opts);
  const out = st.detail.band
    ? addBands(k, f, st.op, st.detail.band)
    : cutRecesses(k, f, st.op, st.detail.recess ?? { recesses: [] });
  out.mesh.tone = facetTone(out.mesh, opts.light);
  return {
    ...out,
    report: [
      `${st.op}: the body under it faceted first, then laid on again as stated: ${out.mesh.triangles.length / 3} triangles, ${out.mesh.check?.ok ? "closed and valid" : "NOT valid"}.`,
      ...out.report.slice(1),
      ...f.report,
    ],
    structured: f.structured,
    methods: f.methods,
  };
}
