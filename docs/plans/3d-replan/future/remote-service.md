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

## The whole service under 30 EUR a month, for 20 or more users

Asked by the owner on 2026-11-13: the cheapest graphics-card rent, total cost under 30 EUR a month, at least 20 concurrent users, with a queue in front of the card ("we can do GPU queues too"). Four research reports are in `research/` (`gpu-serverless.md`, `gpu-hourly.md`, `model-apis-per-call.md`, `cpu-server-and-storage.md`). The prices below were read again by the orchestrator on the providers' own pages on 2026-11-13; 1 EUR was 1.105 USD that day. Everything about capacity is an estimate: nothing has been run on these servers.

### Prices read on the providers' pages

| What | Provider and plan | Price | Notes |
|---|---|---|---|
| Processor server | Contabo Cloud VPS 8: 8 cores, 24 GB memory, 300 GB disk | 14.00 EUR a month with VAT (11.20 without), on a 24-month term | shared cores; the page reserves the right to throttle unusually heavy use; the one-month price is not shown on the page. The research report misread these two figures as two contract terms |
| Processor server, smaller | Contabo Cloud VPS 6: 6 cores, 12 GB | 7.50 EUR with VAT, same term | |
| Processor server, larger | Contabo Cloud VPS 12: 12 cores, 48 GB | 25.00 EUR with VAT, same term | leaves 5 EUR for everything else |
| Hetzner shared servers | cheapest line shown as "currently not available"; regular shared line from 5.49 EUR without VAT; dedicated cores from 36.99 EUR | | plan sizes not shown on the page read |
| File storage | Cloudflare R2 | 0.015 USD per GB a month, 10 GB free, no fee for downloads | from the research report, not re-read |
| Card billed per second, off when idle | Modal: 16 GB card 0.000164 USD/s (0.59 USD/h), 24 GB card 0.000222 USD/s (0.80 USD/h) | 30 USD of free compute credit every month on the plan with no fee; up to 10 cards at once | loading time and a 60-second tail after the last job are billed (the tail can be shortened); nothing is billed at zero |
| Card billed per second, off when idle | RunPod serverless: 16 GB tier 0.58 USD/h, 24 GB tier 0.75 USD/h | no free credit | |
| Card by the hour, started and stopped by us | Salad: 24 GB card 0.09 to 0.20 USD/h, 16 GB card 0.07 to 0.14 USD/h depending on priority | billed per second while running; nothing while stopped; start-up and image download not billed | consumer machines: can be taken away mid-job, slow to start |
| Card by the hour, started and stopped by us | RunPod pods: 24 GB card from 0.16 USD/h (community) or 0.27 (secure) | disk of a stopped pod 0.20 USD per GB a month | has a start and stop interface |
| Card always on | cheapest found: about 58 to 117 USD a month for the card alone | | does not fit the budget |
| Models paid per call | light calls about 0.005 USD each; image-to-3D about 0.02 USD each | | 300 light calls a day would cost about 45 USD a month: does not fit. Only the rare heavy calls would |

### The setup that fits

Chosen by the owner on 2026-11-13: "I like your modal plan. Let's keep it ... 30$ for free each month and it only runs when needed, it makes things easy and cheap." So when the service is built, this is the plan: one processor server, file storage, and a card on Modal behind a queue, with the hourly marketplace only as the fallback.

1. One processor server, Contabo Cloud VPS 8, about 14 EUR. It runs the endpoint, storage index, geometry, rendering, the queue, and the small reference models on the processor.
2. File storage on R2, about 1 EUR for 50 to 100 GB.
3. A card that is off unless the queue has work. First choice Modal, because its monthly free credit is larger than the expected use:
   - light work if it has to go to the card: 300 calls a day of 5 seconds is 45,000 card-seconds a month;
   - heavy work: 20 calls a day of 90 seconds is 54,000 card-seconds a month;
   - start-up and tail, with the queue grouping jobs into about 30 bursts a day of 30 extra seconds: 27,000 card-seconds a month;
   - total 126,000 seconds on the 24 GB card = about 28 USD, inside the 30 USD free credit. So the card costs nothing in a normal month, and about 0.80 USD for every further hour.
4. Second choice if that credit ends or use outgrows it: a 24 GB card on Salad at 0.09 to 0.20 USD an hour, started when the queue fills and stopped after some idle minutes. The 15 EUR left in the budget buys roughly 80 to 180 card-hours a month there. Its machines can vanish mid-job, so the queue must retry.

Expected total: about 15 EUR in a normal month, 30 EUR as the ceiling.

### Card size: 24 GB is not required

Asked by the owner on 2026-11-13. Salad's page lists cheaper cards than the 24 GB one: 16 GB from 0.07 to 0.155 USD an hour (0.07 to 0.08 at the lowest priority) and 12 GB from 0.07 to 0.20.

- Light models (segmentation, matting, depth) need a few GB; the medium segmentation model ran on a processor in the trial. 12 GB is plenty.
- Image-to-3D: the open model the research found states at least 16 GB.
- Image editing models are the only ones likely to want more than 16 GB at full precision.
- So 16 GB is the default size and 24 GB is taken only if the chosen image-editing model needs it. None of these memory needs has been measured by us; P0.7 measures them.
- The saving is small either way: at about 35 card-hours a month, 16 GB against 24 GB on Salad differs by well under 1 USD a month, and the cheaper cards are slower, so jobs hold the card longer. On Modal the 16 GB card is 0.59 against 0.80 USD an hour but is an older, slower card. The size is chosen by what the models need, not by the hourly price.
- The lowest price on Salad is its lowest priority, the one most likely to be taken away mid-job.

### Why the queue matters

Without a queue every request may wake a cold card and pay 20 to 60 seconds of loading for 5 seconds of work; the research worked that case out at 43 to 170 USD a month. With a queue, one warm card works through waiting jobs back to back, the cost follows the total card-seconds, and one card is enough: a single 24 GB card clears about 700 light jobs an hour.

### How many users

- The card is not the limit: the month's whole expected card work is about 35 hours.
- The processor server is. Each running job wants a core and 0.5 to 1 GB, and rendering with software drawing is the heaviest part. Eight shared cores and 24 GB should carry about 6 to 8 jobs running at the same moment, which is about 20 connected users working normally, more if they are mostly idle.
- The most the 15 EUR setup carries, as an estimate with its assumptions:
  - A session with an agent at work does not use a core all the time: between tool calls the agent is thinking. If a working session keeps a core busy about a third of the time, eight cores carry about 20 to 25 sessions working at the same moment.
  - Signed-in but idle sessions cost almost nothing (a little memory each), so hundreds can stay connected.
  - If about one registered user in three is working at any moment, that is roughly 60 to 75 registered users.
  - The free card credit runs out at about the same point: 30 USD is about 37 hours of the 24 GB card, and the estimate for 20 working users was about 35 hours a month. Running the light models on the processor server instead leaves the credit for heavy calls only (about 20 hours for 20 users) but loads the cores more.
  - So the ceiling is about 20 to 25 users working at once. Past it, each further card-hour costs 0.80 USD and a second server of the same size (14 EUR) doubles the processor side.
  - None of this is measured. The assumptions that move it most: the speed of the shared cores, how much rendering each session asks for, and how many heavy model calls users make.
- To go further inside 30 EUR: a second server of the same size (28 EUR for both, about 40 users) if the card stays inside the free credit; or the 12-core, 48 GB plan at 25 EUR.

### What is not known

- How fast Contabo's shared cores really are under sustained rendering, and whether throttling bites. No benchmark was found. This is the first thing to measure.
- Whether the free credit and these prices still hold when this is built.
- Loading times of our actual models on a cold card (assumed 20 to 60 seconds).
- Which reference models the toolset ends up using, and so how much really needs a card (P0.7).
- Data terms: with a rented card, users' pictures are processed on another company's machines. That needs the provider's data terms read and stated to users. The private benchmark pictures of this project never go there.
- Region: neither first nor second choice was confirmed to offer machines inside the EU.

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
- https://modal.com/pricing
- https://www.runpod.io/pricing
- https://salad.com/pricing
- https://contabo.com/en/vps/
- https://www.hetzner.com/cloud
- https://www.ecb.europa.eu/stats/policy_and_exchange_rates/euro_reference_exchange_rates/html/eurofxref-graph-usd.en.html
