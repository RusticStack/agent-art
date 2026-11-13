# Future note: running the toolset as a hosted service

Written 2026-11-13. Not planned work. The owner wants this only much later, after the 3D line and other things. This note records what it would take, so the idea is not lost and the current design does not block it.

## The idea

The MCP stays an MCP that an agent calls, but all processing (modelling, reference reading, rendering, storage) happens on a server. The user installs nothing heavy and needs no graphics card.

## What it takes

1. Transport and sign-in. Today the server speaks over standard input and output to one local client. A hosted one speaks the protocol's HTTP transport, with sign-in (the protocol defines it with OAuth) and limits per account.
2. Storage per account. Today one home folder on the user's disk. A service keeps every project, asset, reference and export under an account, behind the storage interface the new 3D line already has.
3. Files in and out. Reference pictures are on the user's machine and exports must land there. Hosted tools take the picture as data in the call or through an upload link, and return download links. A small local companion that syncs a folder would make this invisible.
4. Long work as jobs. Rebuilds, bakes, reference models and renders run on workers; a call returns a job that is polled or streamed. The recipe-with-cache design fits this.
5. Isolation. No account can read another's data or any server path; no user code runs on the server. Our typed operations (no free scripts) make this far easier than for tools that execute scripts inside an editor.
6. The live web view becomes a signed-in page.
7. Metering, storage limits, backups, and the licences of what we ship (all of those in `technology.md` section 6 allow server use).

## Can it run on ordinary rented servers (for example Hetzner or Contabo)

Yes, with one distinction.

- Everything except the heavy reference models runs on plain processor servers: the protocol endpoint, the geometry kernels (WebAssembly, tested at well under a second per step on a desktop processor), storage, the job queue, and rendering in headless Chromium with software drawing (slower than a graphics card, acceptable for look sheets). Ordinary virtual servers from either provider do this. Dedicated processor cores are worth having for the geometry and render workers; shared cores are fine for the endpoint.
- The heavy reference models (large segmentation, image-to-3D, image editing) want a graphics card. A plain virtual server has none. Small models still run on the processor (tested: 1.6 to 2.6 s per picture on a desktop processor; slower on shared cores). For the heavy ones both providers rent machines with a card, as seen in a web search on 2026-11-13 (prices in the sources disagree and must be checked on the order pages):
  - Hetzner: dedicated servers with a 20 GB card (launch price about 184 EUR a month plus setup) and with a 96 GB card (roughly 900 to 1,500 EUR a month depending on source).
  - Contabo: a virtual server with a dedicated 96 GB card (about 999 EUR or 1,199 USD a month).
- A sensible first shape: one or two processor servers for everything, plus one 20 GB card machine as the model and render worker. Add card machines only when queues grow. The models chosen for the local toolset should be picked to fit 16 to 20 GB, which keeps both the owner's machine and the cheap card server usable.

## On one small processor-only server (about 10 USD a month)

This is what the owner has in mind (2026-11-13: "run on a 10$ VPS running on CPU"). Estimated from measurements on a desktop processor; nothing has been measured on such a server yet.

A server at that price is typically about 4 shared cores and 8 GB of memory. On it:

| Part | Verdict | Basis |
|---|---|---|
| Protocol endpoint, storage, exports | fits comfortably | light work |
| Geometry kernels | fits comfortably | the exact kernel used about 360 MB in the trial, the mesh kernel much less; steps took well under a second on a desktop |
| Rendering look sheets | fits, slow | software drawing in headless Chromium; expect several seconds to tens of seconds per sheet |
| Small and medium reference models | fits, slow | 1.6 to 2.6 s per picture on a desktop processor; expect several times that on shared cores; weights of a few hundred MB |
| Heavy reference models (image-to-3D, image editing, the largest segmentation models) | does not fit | they need a graphics card or far more memory |

So it carries everything for one user or a handful, provided the reference models that run on a processor are good enough. Whether they are is measured by package P0.7 on the ten targets. If only the heavy models give usable references, that one step needs either a card machine rented by the hour or to run on the user's own computer, with the rest still on the small server.

Limits:
- Concurrency: each active build wants a core and roughly 0.5 to 1 GB, so about two to four builds at once.
- Shared cores are throttled under sustained load; long bakes and renders will vary in time.
- This size suits personal use or a small group, not a public service.

Consequence kept in the plan now: when two reference models reach the same quality on the targets, the one that runs on a processor is chosen (`technology.md` section 4), and P0.7 reports processor time and memory for every model it tries.

Unknowns to settle when this becomes real: real timings on such a server; which reference models end up in the toolset and what memory they need; how many jobs one worker carries; whether rendering on the card server is worth it over software drawing.

## What the current plan already does for this

- Storage behind an interface that never assumes a local path.
- No new 3D call that only works with a local path: each also accepts data or a handle.
- Long work is a job from the start.
- Everything is inside the MCP, with no outside application: the same package runs on a server unchanged.

## Sources for the hosting figures

- https://www.hetzner.com/dedicated-rootserver/matrix-gpu
- https://www.hetzner.com/news/new-gpu-server
- https://effloow.com/articles/hetzner-cloud-ai-gpu-server-guide-2026
- https://wz-it.com/en/blog/hetzner-gpu-server-comparison/
- https://contabo.com/blog/gpu-vps-pricing-compared/
- https://www.hosttest.de/news/contabo-gpu-vps-dedizierte-nvidia-rtx-pro-6000-96-gb-vram
