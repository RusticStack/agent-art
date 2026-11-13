# X10 handover (replies, patches, tool bugs from round four)

Branch `wp/X10-replies-bugs` from next/3d 0443df3. Tests: `test/x10-replies.test.js`.

## Status
- Item 1 reply size: done. New `src/model/replycompact.js`. Form replies of a call that did not re-send the whole form
  (patch, merge, edit, overlay) list only the masses whose build changed (signature of geometry + fields) and any mass
  with a problem; `masses_rest` sums the rest (count, faces, triangles, closed, detail by kind, ids); identical warnings
  are grouped once in `warnings_shared` with the ids; `masses_removed` lists dropped masses. A whole-form store of more
  than 24 masses lists the problem masses only. `reply:"full"` keeps every mass. Each mass report now has
  `detail: {groove, rail, pipe, shell, decals, wire_tubes, ..}` = what was really built.
- Item 2 patches: done. New `src/model/prespatch.js`. `update {presentation:{patch:{..}}}` merges into the stored
  presentation (objects key by key, null removes, `light:{<name>:{..}|null, add:[..]}`); every presentation is checked at
  update the way the preview reads it (env fields, set, lights). `update {set:{<part id>:{marks:{<mark id|index>:{..}|null,
  add:[..]}}}}` patches a list field of a part by item id.

## Next
Items 3-10 (see the brief).
