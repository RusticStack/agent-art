# GPU serverless options for occasional image-model calls

Research date: 2026-11-13. All prices are USD as shown on the provider pages, read on 2026-11-13 unless marked `[search]` (search snippet only) or "not verified". Per-second figures marked "calc" are hourly list price divided by 3600.

## Answer in short

- No option was found that is both verified-cheap and verified to bill nothing for idle time and nothing for cold starts. Each platform's terms have gaps (see Findings).
- Cheapest verified 24 GB rates: Beam RTX 4090 at $0.69/hr; RunPod serverless L4/A5000/3090 class at $0.75/hr; Modal L4 at $0.000222/s (about $0.80/hr). Koyeb L4 ($0.70/hr) and Hugging Face L4 ($0.70 GCP / $0.80 AWS per hour) are slightly cheaper per hour but their scale-to-zero billing is not stated.
- Cheapest 16 GB rate: RunPod serverless A4000/A4500/RTX 4000 class at $0.58/hr. Replicate and Cerebrium T4 (16 GB) are $0.81/hr and about $0.59/hr respectively.
- Workload (a) (300 calls x 5 GPU-s/day, one cold start per burst of 10 calls, 30 bursts/day): about $12 to $26 per month before the free credit, depending on provider. Modal's $30 Starter credit covers it fully.
- Workload (b) on top of (a): about $23 (Beam), $26 (RunPod), $40 (Modal, $30 credit leaves about $9.56) per month. Cold-start and keep-alive assumptions dominate the result.
- Only Google Cloud Run (L4 24 GB, scale to zero, europe-west1 Belgium and europe-west4 Netherlands) was verified with EU GPU regions. RunPod's EU regions were not verified.
- Cloudflare Workers AI cannot host custom segmentation, matting or depth models (the listed image models are generators). Not a fit.
- Minimum fees matter more than GPU rates at this budget: Cerebrium Standard ($100 + compute) and Baseten and Team tiers are out of budget.
- The 30 EUR budget is compared here in USD as 30 (conservative; the exchange rate was not verified).

## Findings

### Q1. Platform comparison

#### Table A: GPU prices (16 GB and 24 GB cards)

| Platform | 16 GB card: price | 24 GB card: price | Per-second equivalent (calc unless stated) | Source |
|---|---|---|---|---|
| RunPod Serverless | A4000 / A4500 / RTX 4000 / RTX 2000: $0.58/hr | L4 / A5000 / 3090 / MIG 24GB: $0.75/hr; RTX 4090: $1.34/hr | 16 GB $0.000161/s; L4-class $0.000208/s; 4090 $0.000372/s | [read] https://www.runpod.io/pricing |
| Modal | T4 (VRAM not on page): $0.000164/s | L4 $0.000222/s; A10 $0.000306/s (24 GB card spec not read on page) | L4 = $0.80/hr | [read] https://modal.com/pricing |
| Beam | not listed | RTX 4090 24 GB: $0.69/hr; RTX 5090 32 GB: $1.09/hr | $0.000192/s | [read] https://www.beam.cloud/pricing |
| Replicate (custom/private) | T4 16 GB: $0.000225/s ($0.81/hr) | none listed (L40S 48 GB $0.000975/s) | | [read] https://replicate.com/pricing |
| Cerebrium | T4 (memory not listed): $0.000164/s | L4 (memory not listed): $0.000222/s | | [read] https://www.cerebrium.ai/pricing |
| Baseten | T4 16 GiB VM: $0.01052/min | L4 24 GiB VRAM: $0.01414/min ($0.85/hr calc) | $0.000236/s | [read] https://www.baseten.co/pricing/ |
| Koyeb | RTX-4000-SFF-ADA 20 GB: $0.50/hr | L4 24 GB: $0.70/hr ($0.000194/s calc) | | [read] https://www.koyeb.com/pricing |
| Hugging Face Inference Endpoints | T4 16 GB: $0.50/hr (AWS; GCP $0.5) | L4 24 GB: $0.80/hr (AWS), $0.70/hr (GCP) | | [read] https://huggingface.co/docs/inference-endpoints/en/pricing |
| Google Cloud Run GPU | not checked | L4 24 GB: rate **not verified** (only [search] snippet: $0.0001867/s without zonal redundancy, $0.0002909/s with; $0.67/hr calc) | | [read] docs https://docs.cloud.google.com/run/docs/configuring/services/gpu ; [search] https://cloud.google.com/run/pricing?hl=sl (pricing page was truncated when fetched) |
| fal | not listed | not listed (H100 80 GB $0.00125/s list) | | [read] https://fal.ai/pricing |
| Cloudflare Workers AI | n/a | n/a (priced in Neurons, not GPU time) | | [read] https://developers.cloudflare.com/workers-ai/platform/pricing/ |
| Vast.ai Serverless | prices not on page | prices not on page | | [read] docs https://docs.vast.ai/guides/serverless/pricing (says pay-per-second at the same price as non-serverless instances) |

#### Table B: billing terms

| Platform | Billing granularity | Idle time free? | Cold start / model load billed? | Typical cold start | Minimum fee / credit | Storage while idle | EU region | Custom container or Python? |
|---|---|---|---|---|---|---|---|---|
| RunPod Serverless | per second, rounded up | Yes when scaled to zero (Idle workers not billed). Idle timeout default 5 s is billed (configurable) | Yes: billed from start until handler is ready (model load). Image pull and cached-model download while scaled down: not billed | not stated | minimum fee not stated on the pages read (the runpod.io and docs pages give no plan fee); spend limit default $80/hr ([read] docs) | container disk $0.10/GB/mo; volume $0.10/GB/mo running, $0.20 idle; network volume $0.07/GB/mo under 1 TB | not verified | Yes for workers (image pulled); details not read |
| Modal | per second | Yes after scale-to-zero. Containers stay alive 60 s after last input by default, and that is billed | Yes: "bills you during application load time" | not stated | Starter $0 + compute; Team $250 + compute | not verified | not verified | Yes: Python functions; billed on CPU, memory and GPU time |
| Beam | per millisecond (per [read] Beam page) | Stated billed only while code runs; not explicit about keep-alive | Cold-start time "isn't charged" (per [read] Beam page) | not stated | Developer plan $20/mo credits (plan fee not stated); Team $89/mo + usage | not stated | not mentioned | not verified |
| Replicate (private model) | per second of hardware | No: idle time online is billed for private models. Fast-booting fine-tunes billed only while active | Yes: "the time they spend setting up" is billed | not stated | none stated | not stated | not verified | Custom models exist; container format (Cog) not read |
| Cerebrium | not stated | Implied (page: "only pay for compute while your workload is processing requests"); not explicit | not stated | containers scale in 1 to 3 s (per page); not explicit if billed | Hobby free + compute; Standard $100 + compute/mo | $0.05/GB/mo, first 100 GB free | not mentioned | not verified |
| Baseten | per minute | not stated | not stated | not stated | no free credit or commitment stated | not stated | not stated | not verified |
| Koyeb | not stated | scale-to-zero listed for GPU area; terms not explicit | not stated | not stated | Pro $29/mo; Scale $299/mo (plans for compute in general) | not stated | Frankfurt listed for Postgres only | not verified |
| Hugging Face Endpoints | per minute while "ready" or initializing | not stated for scaled-to-zero | billed while initializing | not stated | active subscription and card on file required | not stated | not verified | yes (custom endpoints); not read in detail |
| Google Cloud Run GPU | billed for entire instance lifecycle; instance-based billing is mandatory for GPU | Yes: services can scale to zero; no instance = no charge. Minimum instances are billed when idle | GPU instance start about 5 s (drivers pre-installed, per [read] docs); model load time after that is billed as instance time | about 5 s container start | free tier and fee: not verified | not verified | europe-west1 (Belgium), europe-west4 (Netherlands), RTX PRO 6000 only in europe-west4 [read] | yes (containers); GPU L4 24 GB [read] |
| fal | per second; GPU count x duration | No: IDLE state is billed (also SETUP, RUNNING, DRAINING, TERMINATING). Image pull and scheduling wait not billed | Setup state is billed | not stated | none stated; custom deployments go through sales | not stated | not mentioned | custom models via sales; custom container not explicit |
| Cloudflare Workers AI | Neurons | n/a | n/a | n/a | free 10,000 Neurons/day; $0.011 per 1,000 Neurons | n/a | not stated | **No** custom models mentioned; catalogue is generators (FLUX, Lucid Origin, Phoenix); no segmentation, matting or depth models listed |
| Vast.ai Serverless | per second | Inactive (cold) workers not billed for GPU; storage and bandwidth billed | Loading state is billed (GPU, storage, bandwidth) | not stated | $5 minimum to start (search snippet only) | storage billed while inactive | not verified | not verified |

Notes on the Table B entries:
- Beam: the statement "cold-start time isn't charged" and per-millisecond billing come from the same [read] page. The page does not say whether a keep-alive window applies.
- Modal: "Starter ... $0 + compute / month" and "$30 / month free credits" are [read] from modal.com/pricing. Modal's free credit applies to "Functions and Sandboxes, billed by the second for CPU, memory, and GPU time" [read].
- Koyeb: "Pro $29/mo" and "Scale $299/mo" were read on the page for Postgres/compute plans; applicability to GPU endpoints is not verified.

#### Free tiers and credits

| Platform | Free amount | Conditions |
|---|---|---|
| Modal | $30/mo credit on Starter ($0 base fee) | Applies to GPU time ([read]) |
| Beam | $20/mo credits on Developer plan | Developer plan fee and GPU eligibility not stated |
| Cloudflare Workers AI | 10,000 Neurons/day | Models only, not custom; not a GPU-time product |
| RunPod | none stated on pricing page | |
| Others (Replicate, Cerebrium, Baseten, Koyeb, HF, fal, Cloud Run, Vast) | none found on the pages read | Cloud Run free tier not verified (page truncated) |

#### Other platform points

- Custom code: Modal (Python functions, [read]) and RunPod (worker containers, [read] for image pull and model loading) are the clearest for custom PyTorch or ONNX. Replicate private models are billed for setup and idle time. Vast and HF support custom endpoints; the details were not read.
- ONNX and PyTorch: none of the pages read states a restriction on framework. Not verified for each.
- Concurrency limits on cheap plans, queueing, idle timeouts other than those listed above: not verified on any page read.

### Q2. Monthly cost for three options

Three options chosen: Beam (lowest verified 24 GB price, billing terms partly unstated), RunPod serverless (clear per-second terms, 16 GB and 24 GB cards), Modal (clear per-second terms, free credit). Google Cloud Run and Koyeb/HF have lower or similar rates but their idle or price terms are not verified.

Assumptions (apply to every option):
- 30 days per month.
- (a): 300 calls/day x 5 GPU-s = 1,500 GPU-s/day = 45,000 GPU-s/month active.
- Bursts: 30 per day (about 10 calls each), so 900 bursts/month. One cold start per burst: model load of 20 s billed (assumed; the brief gives no load time).
- Keep-alive after last call per burst: RunPod 5 s (default idle timeout, [read]); Modal 60 s (default, [read]); Beam 0 s (not stated).
- (b): 20 calls/day x 90 GPU-s on the 24 GB card = 1,800 GPU-s/day = 54,000 GPU-s/month. Two heavy bursts per day (60/month), each with a 60 s heavy-model load (assumed).
- 24 GB card for all option (b) calls. RunPod rate: L4/A5000/3090 class $0.75/hr = $0.00020833/s. Modal L4 = $0.000222/s. Beam RTX 4090 = $0.69/hr = $0.00019167/s.
- Storage not included in the totals; the RunPod network volume at $0.07/GB/mo for a 10 GB model store is $0.70/mo.
- CPU server cost is not included.

Scenario (a): 300 calls/day x 5 s, 30 bursts/day

| Option | Active s | Cold-start s (900 x 20) | Keep-alive s | Total billable s | Rate | Cost/mo |
|---|---|---|---|---|---|---|
| Beam | 45,000 | 18,000 | 0 (assumed) | 63,000 | $0.69/hr | 63,000 / 3600 x 0.69 = **$12.08** |
| RunPod (L4/A5000 class 24 GB) | 45,000 | 18,000 | 900 x 5 = 4,500 | 67,500 | $0.75/hr | 67,500 / 3600 x 0.75 = **$14.06** |
| Modal (L4) | 45,000 | 18,000 | 900 x 60 = 54,000 | 117,000 | $0.000222/s | 117,000 x 0.000222 = **$25.97**; less $30 credit = **$0** |

Scenario (a) + (b)

| Option | Active s (a+b) | Cold-start s (a: 18,000; b: 60 x 60 = 3,600) | Keep-alive s | Total billable s | Cost/mo |
|---|---|---|---|---|---|
| Beam | 99,000 | 21,600 | 0 | 120,600 | 120,600 / 3600 x 0.69 = **$23.12** |
| RunPod (24 GB) | 99,000 | 21,600 | 960 x 5 = 4,800 | 125,400 | 125,400 / 3600 x 0.75 = **$26.13** |
| Modal (L4) | 99,000 | 21,600 | 960 x 60 = 57,600 | 178,200 | 178,200 x 0.000222 = **$39.56**; less $30 credit = **$9.56** |

Sensitivity: if every call is a cold start (300 per day, 9,000 per month, 20 s each = 180,000 s), scenario (a) alone becomes:
- Beam: 225,000 s x $0.69/hr = $43.13/mo.
- RunPod: 45,000 + 180,000 + 9,000 x 5 = 270,000 s x $0.75/hr = $56.25/mo.
- Modal: 45,000 + 180,000 + 9,000 x 60 = 765,000 s x $0.000222 = $169.83/mo; less $30 = $139.83/mo.

The cold-start assumption is the largest single driver. Each platform's model-load billing (RunPod and Modal: billed; Beam: stated not charged for cold start) changes the answer by 2x or more.

### Q3. Hidden costs and limits

- Keep-alive windows: Modal bills 60 s after each last input; RunPod bills an idle timeout (5 s default). For bursty use these add 900 x 60 s = 15 GPU-hours/month on Modal in scenario (a) (before the $30 credit). Tune the window down where the platform allows it.
- Minimum fees: Cerebrium Standard $100 + compute/mo; Beam Team $89/mo + usage; Modal Team $250 + compute; Koyeb Scale $299/mo. RunPod's plan fees were not stated on the pages read. Only the Starter/Developer/Hobby tiers fit a 30 EUR budget.
- Spend limits: RunPod default spend limit $80/hr across all resources (raisable by support). Not a cost but an account-level cap.
- Account requirements: Hugging Face requires an active subscription and a card on file [read]. Others: not verified.
- Storage while idle: RunPod container disk $0.10/GB/mo; Cerebrium $0.05/GB/mo after 100 GB free; Vast bills storage while inactive. Modal, Beam, fal, Baseten storage: not verified.
- Egress: not checked for any provider.
- Concurrency limits, queueing and max replicas on free or cheap plans: not verified.
- Cold-start time of model weights 1 to 3 GB: no platform page gave a number for model load. Only Cloud Run gives a container-start figure (about 5 s, [read]) and Cerebrium gives 1 to 3 s container scaling ([read]).
- fal bills the IDLE state; Replicate bills idle time online for private models; Vast bills storage for inactive workers. These are all standing costs.

### Q4. Free tier that covers workload (a)

- Modal: yes. The $30 Starter credit covers scenario (a) at $25.97 (including the 60 s keep-alive and 20 s cold start per burst). Scenario (a) is $0 after credit. Scenario (a)+(b) costs $9.56 after credit.
- Beam: probably yes, but not confirmed. The $20 Developer credit covers scenario (a) at $12.08 if the Developer plan itself costs nothing and the credit applies to GPU time. Neither point is stated on the page.
- RunPod: no free credit stated. Scenario (a) costs $14.06/mo.
- Cloudflare Workers AI: free 10,000 Neurons/day, but custom models are not supported, so it cannot run the segmentation, matting or depth models.
- No other platform read showed a free tier that covers scenario (a).

## What this means for the design

- The cheapest GPU time is roughly $12 to $26 per month for workloads (a) and (a)+(b) before storage. This fits the 30 EUR (about 30 USD) budget only if the CPU server costs no more than about $5 to $15 per month. Confirm the CPU server price separately.
- The cold-start rule dominates. Keep the model resident between calls within a burst, and batch calls into bursts; each extra cold start costs about 20 to 60 GPU-seconds on every platform.
- Pick a provider whose keep-alive window is configurable and short (RunPod 5 s default) rather than one with a 60 s fixed window (Modal default) when bursts are small.
- Keep model weights (1 to 3 GB) out of the container image if the provider bills image storage; RunPod network volume at $0.07/GB/mo keeps the weights cheap to hold.
- Use one 24 GB endpoint for both the small models (fit in 16 GB) and the heavy models. The 16 GB tier at $0.58/hr (RunPod) is cheaper for the small models only if the heavy calls go to a separate 24 GB endpoint.
- Cloud Run GPU is the only platform read with EU GPU regions (Belgium and Netherlands). If EU data residency matters for submitted images, that is the one verified option; its price needs confirming first.
- Build the GPU call path behind a provider-agnostic HTTP interface so the endpoint can move if a provider's terms change.

## Not verified / open

- Google Cloud Run GPU rate: the L4 per-second price is only a [search] snippet ($0.0001867/s without zonal redundancy). The Cloud Run pricing page was truncated in every fetch, so its free tier, the europe-west1 price and billing rules for idle time were not read.
- Modal VRAM for T4, L4 and A10 is not on the page read (24 GB spec for L4 and A10 is not verified here).
- Cerebrium L4 memory, and whether the L4 is 24 GB, not verified from the page.
- Beam: keep-alive window, whether Developer plan costs nothing, whether the $20 credit covers GPU, and storage prices. 16 GB card not listed.
- RunPod: whether the $0.75/hr and $1.34/hr rates are the flex (scale-to-zero) or active-worker rates; the page does not split them. EU region list not found. Per-second flex rate not stated (calc from hourly).
- Replicate: whether custom Cog models are priced the same as the hardware list; keep-alive for private models not stated beyond "online time".
- Koyeb and Hugging Face: whether GPU endpoints scale to zero and stop billing when idle (not explicit on either page).
- Baseten: free credit, minimum commitment and cold start billing not stated.
- Vast.ai: prices not read. The $5 minimum is [search] only.
- fal: no 16 GB or 24 GB card on the page; custom deployment route is by sales only.
- Concurrency limits, queueing, egress fees, and deposit requirements: not verified for any platform except the HF card-on-file note.
- Model load times for 1 to 3 GB weights: not published by any platform read; the 20 s and 60 s figures are assumptions for the arithmetic.
- EUR conversion: the budget was compared in USD (30 USD) without checking the exchange rate.
- Cloudflare Workers AI custom model support: the pricing page does not mention it; the product docs were not read.

## Sources

[read] https://www.runpod.io/pricing
[read] https://docs.runpod.io/serverless/pricing
[read] https://modal.com/pricing
[read] https://replicate.com/pricing
[read] https://replicate.com/docs/pricing
[read] https://www.beam.cloud/pricing
[read] https://docs.cloud.google.com/run/docs/configuring/services/gpu
[read, truncated, no rates] https://cloud.google.com/run/pricing
[read] https://huggingface.co/docs/inference-endpoints/en/pricing
[read] https://developers.cloudflare.com/workers-ai/platform/pricing/
[read] https://fal.ai/pricing
[read] https://www.cerebrium.ai/pricing
[read] https://www.baseten.co/pricing/
[read] https://www.koyeb.com/pricing
[read] https://docs.vast.ai/guides/serverless/pricing
[search] https://vast.ai/products/serverless
[search] https://cloud.google.com/run/pricing?hl=sl (L4 snippet: $0.0001867/s, not read in full)
