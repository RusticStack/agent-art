# GPU hourly rental, wake-on-demand, and budget (research, 2026-11-13)

Prices are USD unless marked EUR. The 30 EUR budget was not converted: no exchange rate was read, so all EUR-to-USD comparisons below use 1 EUR = 1 USD as a rough, unverified assumption (it overstates the budget slightly in USD terms, so it is conservative for the GPU side only if the rate is near parity; the owner should re-check with a live rate). Marketplace prices change hourly; every figure is a snapshot.

## Answer in short

- Cheapest 16 GB-class card read from a provider's own page: Salad RTX 4060 Ti 16 GB at $0.080 to $0.140/h (tier-dependent), per-second billing. Cheapest 24 GB read from a provider's own page: Salad RTX 3090 24 GB at $0.090/h (lowest tier), then RunPod Community RTX A5000 24 GB at $0.16/h and RunPod Community RTX 3090 24 GB at $0.22/h. Hyperstack A4000 16 GB $0.15/h is read but its EU location is not verified.
- Vast.ai live marketplace prices could not be read (the console and pricing pages did not render). Third-party snippets only: RTX 3090 about $0.15 to $0.30/h, interruptible 3090 about $0.10 to $0.15/h. Not verified.
- Stopping does not free the disk on the cheapest marketplaces: Vast.ai (read) and RunPod volume (read) keep charging for storage while stopped. Salad (read) bills only while running and removes the image on stop, so a restart is a fresh deployment.
- Built-in idle scale-to-zero was found only on RunPod Serverless (min workers 0, idle timeout 5 s console / 10 s API default, read). No provider's page documented an idle auto-stop for pods or instances.
- Start/stop APIs read: Vast.ai `vastai stop instance`, RunPod REST `POST https://api.runpod.io/v2/pods/{id}/action` with start/stop, Salad `POST .../stop`. Vast start command and Salad start endpoint not confirmed on their own pages.
- Always-on: the cheapest 16 GB to 24 GB card read on a live page runs about $58 to $117 a month (Salad 4060 Ti lowest tier, RunPod community A5000), far above 30 EUR for the whole service. Hetzner's cheapest GPU read is EUR 214/month (GEX45, 24 GB) or EUR 0.3429/h hourly.
- Arithmetic: 15 EUR buys roughly 150 to 190 GPU-hours on the cheapest 16 GB tiers, or about 68 hours on RunPod community 3090. A wake-on-demand design with 30 bursts a day and a 10-minute tail uses about 225 GPU-hours a month, which is too many; consolidating to about 8 bursts a day brings it to about 70 hours, which fits.
- The CPU server is the larger fixed cost: Hetzner Regular Performance is EUR 5.49/month excl. VAT (specs not read). That leaves about EUR 24 for the GPU side, before storage.
- Reliability: the cheapest marketplaces are interruptible or peer-hosted. Vast interrupts when outbid and kills running processes; RunPod Community is peer-to-peer with "Variable" reliability and is no longer taking new hosts.

## Findings

### 1. Hourly prices (cheapest cards with 12, 16 and 24 GB)

Read from provider pages unless marked `[search]` (search snippet only) or `not verified`. Dates are the read date (2026-11-13) unless the page states a date.

| Provider | Card | Memory | Price/h | Billing | Interruptible | EU location | Min deposit | Source |
|---|---|---|---|---|---|---|---|---|
| Salad | RTX 4060 Ti | 16 GB | $0.140 high / $0.100 low / $0.080 lowest | per second | not stated on page (tiers) | not verified | not verified | https://salad.com/pricing [read] |
| Salad | RTX 5060 Ti | 16 GB | $0.155 high / $0.070 lowest | per second | tiers | not verified | not verified | same [read] |
| Salad | RTX 4080 / 5080 | 16 GB | $0.270 high / $0.110 lowest (4080); $0.320 / $0.150 (5080) | per second | tiers | not verified | not verified | same [read] |
| Salad | RTX 3090 | 24 GB | $0.200 high / $0.090 lowest | per second | tiers | not verified | not verified | same [read] |
| Salad | RTX 4090 | 24 GB | $0.440 high / $0.160 lowest | per second | tiers | not verified | not verified | same [read] |
| Salad | RTX 3060 / 3070 | 12 GB (VRAM not on page) | "from $0.015" lowest priority | per second | tiers | not verified | not verified | same [read], VRAM not verified |
| RunPod Community | RTX A5000 | 24 GB | $0.16 | per hour or per second (toggle) | not stated | peer-to-peer hosts, location not verified | not verified | https://www.runpod.io/pricing [read, dated "Updated November 12, 2026" on page] |
| RunPod Community | RTX 3090 | 24 GB | $0.22 | as above | not stated | as above | not verified | same [read] |
| RunPod Community | L4 | 24 GB | $0.44 | as above | not stated | as above | not verified | same [read] |
| RunPod Secure | RTX A5000 / 3090 / L4 | 24 GB | $0.27 / $0.50 / $0.69 | as above | no | "T3/T4 data centers" (location not verified) | not verified | same [read] |
| Vast.ai | RTX 3090 | 24 GB | not read | per second (see Q6 note) | yes (bid) | not verified | not verified | third-party snippets only: on-demand about $0.15 to $0.30 (deploybase.ai), interruptible about $0.10 to $0.15 (chrisgmartin); [search] |
| Vast.ai | RTX 4090 | 24 GB | not read | per second | yes (bid) | not verified | not verified | third-party snippets: $0.136 to $0.349 (usagepricing.com), $0.52 cheapest on-demand (gpu-cost), [search] |
| TensorDock | RTX 4090 | 24 GB | from $0.35 | not stated | not stated | not verified | $5 | https://www.tensordock.com/ [read] |
| TensorDock | "consumer GPUs (unspecified)" | not stated | from $0.12 | not stated | not stated | not verified | $5 | same [read], card not named |
| Hyperstack | A4000 | 16 GB | $0.15 | per minute | not stated | not verified (page lists only office addresses) | not verified | https://www.hyperstack.cloud/gpu-pricing [read] |
| Lambda | A10 | 24 GB | $1.29 | not stated | no | not verified | not verified | https://lambda.com/pricing [read]; page says "These prices take effect November 16, 2026" |
| Lambda | Quadro RTX 6000 | 24 GB | $0.69 | not stated | no | not verified | not verified | same [read] |
| Verda (ex DataCrunch) | V100 | 16 GB | $0.244 on-demand / $0.122 spot | not stated | spot yes | not verified | not verified | https://verda.com/pricing [read] |
| Verda | RTX A6000 | 48 GB | $0.879 / spot $0.4395 | not stated | spot yes | not verified | not verified | same [read] |
| Thunder Compute | (smallest GPU listed) RTX A6000 | 48 GB | $0.35 | per minute while running | no | not verified | not verified | https://www.thundercompute.com/pricing [read]. No 12 to 24 GB card listed. |
| Hetzner GPU (dedicated) | RTX PRO 4000 Blackwell SFF | 24 GB | EUR 0.3429/h (hourly) or EUR 214/month | hourly offered | no | Helsinki only (FAQ) | setup EUR 209 (monthly order) | https://www.hetzner.com/dedicated-rootserver/matrix-gpu/ [read], page dated "2026" only |
| Hetzner GPU | RTX PRO 6000 | 96 GB | EUR 1.6009/h or EUR 999/month | hourly offered | no | Helsinki | EUR 999 setup | same [read] |
| Hetzner cloud | (no GPU read) | | | | | Germany, Finland, Singapore, USA | | https://www.hetzner.com/cloud/gpu [read]: GPU page names no GPU prices |
| Scaleway | L4 / L40S / H100 | | not read | per second (page headline "per-second billing", https://www.scaleway.com/en/pricing/gpu/ returned 403) | no | not verified | not verified | not verified |
| OVHcloud | L4 / L40S | | not read (prices page has no numbers in fetched content) | not verified | no | not verified | not verified | https://www.ovhcloud.com/en/public-cloud/prices/ [read, no numbers] |
| Contabo | GPU VPS | | not read (HTTP 500) | not verified | no | not verified | not verified | https://contabo.com/en/vps/gpu/ not verified |
| Paperspace (DigitalOcean) | any | | not read (page gives "save up to 70%", no numbers) | per second (headline) | no | not verified | not verified | https://www.paperspace.com/gpu-cloud [read] |

Notes:
- Vast.ai's own pages did not render prices (the console showed only the title; the pricing page had no grid). No live Vast price is read. Vast.ai's pricing page does say "Per-second billing" and "50%+ cheaper" for interruptible `[read]` (https://vast.ai/pricing), but the specific GPU rows did not render.
- Salad's price table has no "interruptible" column. Its "lowest" tier is the cheapest; whether it can be preempted is not stated on the page.
- Lambda's listed prices are marked to take effect 2026-11-16, four days after the read date.
- Hyperstack's page shows "billed per minute" `[read]`. Its A4000 price is the only 16 GB card under $0.20 on a provider page read in this run other than Salad.

### 2. Cost while stopped (cheapest five by hourly price read on a live page)

Cheapest five read: Salad (4060 Ti lowest), Hyperstack (A4000), RunPod Community (A5000), Vast.ai (not read), Thunder Compute or TensorDock. Vast is included because it is the marketplace the owner named.

| Provider | Charge while stopped | Disk price | How long stopped disk is kept | Start time to serving |
|---|---|---|---|---|
| Salad | Stop ends billing (quickstart, `[search]`); no stopped-storage charge stated. Image and runtime data are removed from nodes on stop (high-performance guide, `[search]`). | none stated | none (data removed); restart creates new instances `[search]` | not verified |
| Hyperstack | Not stated on page `[read]` | SSV storage $0.000096774/GB/h, about $0.07/GB/month (author's calculation from the page's hourly figure) `[read]` | not stated | not verified |
| RunPod Community | "You'll still be charged for volume disk storage while stopped" `[read]` (https://docs.runpod.io/pods/manage-pods) | Volume idle $0.20/GB/month; running $0.10/GB/month; container disk $0.10/GB/month `[read]` (https://www.runpod.io/pricing) | Not stated `[read: page does not say]`; container disk does not persist after stop `[read]` | not verified |
| Vast.ai | "Stopping halts compute billing but disk storage charges continue." `[read]` (https://docs.vast.ai/... commands page). Offline instances are exempt per billing page `[read]`: "You are not charged active rental or storage costs for instances that are currently offline." | Search snippet: about $0.00015/GB/h (about $0.11/GB/month) `[search]`, not verified | Expired instances may be deleted 48 h after expiration `[search]` | not verified |
| Thunder Compute | Pricing page: instance disk billed only while running `[read]`. Docs: storage keeps charging when stopped `[search]`. Conflict, both reported. Thunder has no native stop; the workaround is a snapshot `[search]`. | Snapshots $0.05/GB/month `[read]` (pricing page). Per-100 GB beyond included tier, $0.03 per 100 GB per hour (third-party article, not verified) | Persistent storage kept 60 days after last running `[search]` | not verified |

Start time: none of the providers above documented a time-to-serving figure on a page read in this run. Salad states image download and cold start are free `[read]`, but gives no duration. Not verified for all.

### 3. Start/stop automation

| Provider | Start | Stop | Built-in idle auto-stop / scale to zero |
|---|---|---|---|
| Vast.ai | Not confirmed. The start-instance API page returned 404 (`[read]`). | CLI: `vastai stop instance INSTANCE_ID` `[read]` (https://docs.vast.ai/cli/commands). `vastai destroy instance` ends all billing. | None found on the page read `[read: page does not mention]`. |
| RunPod pods | REST: `POST https://api.runpod.io/v2/pods/$RUNPOD_POD_ID/action` with `{"action":"start"}`. CLI: `runpodctl pod start`. Fails with 400 if the host has no free GPU. `[read]` (https://docs.runpod.io/pods/manage-pods) | REST `{"action":"stop"}`, CLI `runpodctl pod stop`. A scheduled stop example `sleep 2h; runpodctl pod stop` is on the page `[read]`. | None for pods. |
| RunPod Serverless | Automatic on request | Automatic | Yes. Min workers 0 (default), max workers 3 (default), idle timeout 5 s (console) / 10 s (REST default) `[read]` (https://docs.runpod.io/serverless/endpoints/manage-endpoints). Workers in the idle window are billed. Initialisation up to 420 s, billed `[read]`. |
| Salad | Start supported, creates new instances `[search]` | `POST` to the container group's `/stop` endpoint with `Salad-Api-Key` header, 202 response `[search]` (docs.salad.com reference) | Not verified |
| Thunder Compute | No native start/stop. Snapshot-based workaround `[search]`. | Delete ends billing `[search]` | None |
| Hyperstack, Lambda, Verda, TensorDock, Hetzner GPU, Scaleway, OVH | Not verified | Not verified | Not verified |

### 4. Always-on comparison (730 hours a month)

| Option | Price | Monthly (730 h) | vs 30 EUR |
|---|---|---|---|
| Salad RTX 4060 Ti 16 GB, lowest tier | $0.080/h | $58.40 | 2x budget, GPU alone |
| Salad RTX 4060 Ti 16 GB, low tier | $0.100/h | $73.00 | 2.4x |
| Hyperstack A4000 16 GB | $0.15/h | $109.50 | 3.6x |
| RunPod Community RTX A5000 24 GB | $0.16/h | $116.80 | 3.9x |
| RunPod Community RTX 3090 24 GB | $0.22/h | $160.60 | 5.4x |
| Hetzner GEX45 RTX PRO 4000 24 GB (dedicated, monthly) | EUR 214/month | EUR 214 | 7x, plus EUR 209 setup |
| Hetzner CPU server, Regular Performance (for reference, not GPU) | EUR 5.49/month excl. VAT | EUR 5.49 | leaves about EUR 24.5 |

No always-on 16 GB or 24 GB GPU read in this run fits the whole 30 EUR budget with a CPU server.

### 5. Arithmetic: wake-on-demand

Assumptions:
- Budget for the GPU: 15 EUR, treated as 15 USD (rate not verified).
- Hours priced at the read rate; no VAT added; storage ignored except where noted.
- Cold boot 3 min, work per burst 5 min, idle tail 10 min (from the owner's requirement), 8 or 30 bursts a day, 30 days.
- Storage (about 5 GB image) ignored; on RunPod volume this is about $1/month at $0.20/GB, on Vast about $0.55/month at the non-read $0.11/GB.

| Scenario | GPU-hours/month | Cost at Salad 4060 Ti lowest ($0.08) | at Salad low ($0.10) | at RunPod community A5000 ($0.16) | at RunPod community 3090 ($0.22) |
|---|---|---|---|---|---|
| 30 bursts/day, 18 min each (boot + work + tail) | 270 | $21.6 | $27 | $43.2 | $59.4 |
| 8 bursts/day, 18 min each | 72 | $5.8 | $7.2 | $11.5 | $15.8 |
| 15 EUR budget, hours it buys | 187 / 150 / 94 / 68 | 187 h | 150 h | 94 h | 68 h |

Reading:
- The 10-minute tail is the dominant cost. At 30 bursts a day, the tail alone is 30 x 10 min x 30 days = 150 GPU-hours, about 56 percent of the 270 GPU-hours in the first row.
- Consolidating the few-hundred daily short calls into about 8 wake-ups fits the 15 EUR budget on any of these cards. The 30-120 s image-to-3D calls add GPU time but are not in the table; each adds about 2 min of work.
- A card with 16 GB memory on the cheapest tier fits the 8-16 GB depth and segmentation calls. The 16 to 24 GB image-to-3D calls need the 24 GB cards (RunPod A5000 or 3090, or Salad 3090 lowest at $0.09/h).

### 6. Reliability and data on cheap marketplaces

- Vast.ai interruptible: "Can be stopped by higher bids"; "Vast.ai instances can run indefinitely if not outbid" `[read]` (https://docs.vast.ai/guides/reference/faq/rental-types). A stopped interruptible instance has its processes killed `[read]`. The page says "Save work frequently to disk" and advises checkpointing `[read]`. Expired instances may be deleted 48 h after expiration `[search]`. The page recommends on-demand for reliability: "More expensive but reliable" `[read]`.
- Vast.ai host reliability: the docs recommend a high reliability score `[search]`. Offline hosts lose the connection to Vast's servers `[search]`. Not verified on Vast's own page.
- RunPod Community: peer-to-peer; reliability "Variable"; Secure Cloud "High redundancy" `[read]`. "Runpod is no longer accepting new hosts for Community Cloud." `[read]`. Container disk does not persist after stop `[read]`.
- RunPod stop/start can fail with 400 if the host has no free GPU `[read]`.
- Thunder Compute: 60-day retention after last running `[search]`.
- Salad: when a group stops, its image and runtime data are removed from nodes `[search]`. A 5 GB image is therefore re-pulled on each start (time not verified). Image download is free and not separately billed `[read]`.
- Network speed for pulling a 5 GB container: no provider page read gives a throughput figure. Not verified.
- Hyperstack and Lambda: no interruption behaviour stated (on-demand products). Not verified.
- Hetzner GPU (dedicated): a monthly contract, no interruptions expected; hourly option exists `[read]`, but whether the hourly option can be cancelled or stopped at will is not stated on the page.

## What this means for the design

- Do not rent a GPU always-on. None of the read options fits 30 EUR with a CPU server. The cheapest always-on option read (Salad 4060 Ti lowest tier) is about $58 a month for the GPU alone.
- Use wake-on-demand, but batch calls. The 10-minute tail (from the owner's requirement) is the dominant GPU cost. Each extra wake-up costs about 18 minutes (boot, work, tail); 8 wake-ups a day costs about 72 GPU-hours a month.
- Choose the 16 GB tier for depth and segmentation (Salad 4060 Ti 16 GB, Hyperstack A4000 16 GB if its region works). Choose a 24 GB card (RunPod community A5000 or 3090, Salad 3090) for the image-to-3D and editing calls. The VRAM for the 12 GB tier was not confirmed on any page (Salad lists RTX 3060 at $0.015 lowest but no VRAM).
- Storage while stopped: RunPod volume ($0.20/GB/month idle) and Vast ($0.11/GB/month, not verified) keep charging. For a 5 GB image, that is about $1/month or less, so it is small, but the disk must be kept only if a restart is faster than a re-pull. Salad removes the image on stop, so there is no stored-disk cost but each start re-pulls it.
- Use RunPod Serverless if an auto-scaling endpoint is wanted: it has the only documented idle scale-to-zero (min workers 0), at the cost of cold starts and idle-window billing (10 s).
- Interruptible capacity (Vast, RunPod spot, Verda spot, Salad low tiers) is acceptable for these calls only if the job is idempotent and retried. A stopped Vast interruptible instance kills processes; the service must retry the image call on the CPU side.
- Hetzner EUR 214/month for the GEX45 is outside the budget. Hetzner cloud (CPU) at EUR 5.49/month is the cheapest CPU option read, and it leaves about EUR 24 for GPU and storage.

## Not verified / open

- Live Vast.ai prices and billing details beyond the docs quoted (the console and pricing pages did not render). Third-party numbers are not a substitute.
- Scaleway, OVHcloud, Contabo, Paperspace prices: not read (403, 500, no numbers on the page).
- Vast start command: the start-instance API page returned 404. The CLI start command was not found.
- Salad start endpoint and exact stop response; Salad interruptibility of the lowest tiers; Salad location (EU).
- Thunder Compute: contradictory storage-while-stopped statements (pricing page vs docs); CLI start/stop commands.
- Cold-start and start-to-serving time for any provider. No measurement found.
- Network throughput for a 5 GB image pull on any provider.
- Minimum deposit for Vast, RunPod, Salad, Hyperstack, Lambda, Verda: not stated on the pages read (TensorDock: $5 read).
- EU locations for Salad, Hyperstack, RunPod Community, Vast.ai: not verified. Hetzner GPU is Helsinki only (FAQ read); Hetzner cloud (non-GPU) is in Germany and Finland (read).
- Billing granularity for Lambda, Verda, Hyperstack's stated per-minute is read, Verda and Lambda not stated.
- EUR/USD rate for the budget comparison: not read.
- Whether a Hetzner hourly GPU order can be cancelled per hour, and whether the setup fee applies to hourly orders: not stated.
- Lambda's prices take effect 2026-11-16; the read values are the new ones, not the current ones.

## Sources

- https://vast.ai/pricing [read; no GPU rows rendered, per-second billing and interruptible text]
- https://cloud.vast.ai/create/ [read; empty console]
- https://docs.vast.ai/cli/commands [read; `vastai stop instance`, storage continues while stopped]
- https://docs.vast.ai/guides/reference/billing [read; per-second billing, storage while stopped, offline exemption]
- https://docs.vast.ai/guides/reference/faq/rental-types [read; interruptible outbid behaviour]
- https://docs.vast.ai/guides/reference/faq [read; index only]
- https://docs.vast.ai/api-reference/instances/start-instance [404]
- https://www.runpod.io/pricing [read; dated "Updated November 12, 2026"]
- https://docs.runpod.io/pods/manage-pods [read]
- https://docs.runpod.io/pods/choose-a-pod [read]
- https://docs.runpod.io/serverless/endpoints/manage-endpoints [read]
- https://salad.com/pricing [read]
- https://www.thundercompute.com/pricing [read; per-minute billing, instance disk note, snapshots $0.05/GB]
- https://thundercompute.com/docs/pricing [redirect from docs.thundercompute.com/pricing; not fetched]
- https://www.thundercompute.com/docs/billing and https://www.thundercompute.com/docs/guides/stopping-instances.md [search summary only]
- https://www.hyperstack.cloud/gpu-pricing [read]
- https://lambda.com/pricing [read; prices effective 2026-11-16]
- https://verda.com/pricing [read]
- https://www.tensordock.com/ [read]
- https://www.hetzner.com/cloud/gpu [read; no GPU prices]
- https://www.hetzner.com/cloud/ [read; Regular Performance EUR 5.49 excl. VAT]
- https://www.hetzner.com/dedicated-rootserver/matrix-gpu/ [read]
- https://www.ovhcloud.com/en/public-cloud/prices/ [read; no numbers]
- https://www.paperspace.com/gpu-cloud [read; no numbers]
- https://contabo.com/en/vps/gpu/ [500]
- https://www.scaleway.com/en/pricing/gpu/ [403]
- https://docs.salad.com/reference/... (search results: stop-container-group, deployment-lifecycle, quickstart) [search]
- https://deploybase.ai/articles/rtx-3090-vastai, https://gpu-cost.pages.dev/provider/vast-ai/, https://usagepricing.com/blueprint/vast-ai, https://findstack.com/resources/runpod-vs-vast-ai, https://chrisgmartin-github-io.pages.dev/neocloud/vast-ai/05-pricing-and-bidding [search snippets only; third-party]
- https://getdeploying.com/strg-vs-thunder-compute [search snippet; contradicts Thunder docs]
