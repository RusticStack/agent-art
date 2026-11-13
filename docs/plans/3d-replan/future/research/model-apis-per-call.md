# Hosted per-call model APIs for a small 3D-asset service

Date of research: 2026-11-13. Prices are USD unless stated. Every price is read from the provider's own page on the date above unless marked `[search]` (seen only in a search snippet) or "not verified".

Workload assumed (from the brief): 300 light calls/day (segmentation, matting, depth) and 20 heavy calls/day (image-to-3D, image edit). Monthly = 30 days: 9,000 light calls and 600 heavy calls. Budget for these models: about 15 EUR per month. No EUR/USD rate was read; the arithmetic below is in USD. If 1 EUR is between 1.00 and 1.20 USD (not verified), the 15 EUR cap is 15 to 18 USD.

## Answer in short

- Light calls (9,000/month) do not fit the budget with any verified price. The cheapest verified per-call prices are about 0.005 USD (fal SAM 3 image, 45 USD/month for 9,000 calls) and about 0.0049 USD (Replicate Depth Anything v2 Small, 44 USD/month). Only fal's SAM 2, BiRefNet and depth-preprocessor pages show a price of "$0 per compute second"; this looks like a display placeholder and is not verified. If it is real, light calls could be nearly free, but the rate must be confirmed first.
- Heavy calls fit: image-to-3D via fal Trellis at 0.02 USD per generation gives 12 USD/month for 600 calls. Image edit via DeepInfra FLUX.2 [dev] at about 0.01 USD per 1024x1024 image gives 6 USD/month, and Cloudflare Workers AI FLUX.2 klein 4B is likely lower (about 0.8 USD/month, but the tile size is not verified).
- Heavy calls cheapest verified combination: about 13 to 18 USD/month, which is at or above the 15 EUR cap. Hunyuan3D v3 on fal (0.225 to 0.45 per generation) would cost 135 to 270 USD/month and is not viable.
- Free allowances: Cloudflare Workers AI gives 10,000 Neurons per day free (resets 00:00 UTC), but it lists no segmentation, depth or 3D model. Hugging Face gives free users no monthly credit now (PRO: 2 USD/month). WaveSpeed gives a one-time 1 USD trial credit. fal, Replicate, Together, DeepInfra and Segmind state no recurring free amount.
- Data terms: fal stores request inputs and outputs for 90 days by default (X-Fal-Store-IO: 0 turns this off), and its terms let it use "anonymized or aggregated" Usage Data derived from inputs to develop its products and models. Replicate deletes API inputs, outputs and logs after one hour by default, but its terms let it train "Customer Derivative Models" and use Resultant Data to improve services. Neither page states an EU storage or processing location.
- Licences: the SAM 3 and Trellis (MIT) licences permit commercial use. The Hunyuan3D 2.1 community licence expressly does not apply in the EU. Depth Anything v2 Base/Large/Giant are CC-BY-NC-4.0 (non-commercial); only Small is Apache-2.0.
- Verdict for the design: a hosted per-call API is viable for the heavy image-to-3D and image-edit calls at about 13 to 18 USD/month. Light calls need either a confirmed sub-0.0002 USD/call price, or a self-hosted or per-second GPU option (for example Replicate T4 at 0.000225 USD/s, or a small CPU/ONNX model in-process), which this research did not cover in full.

## Findings

### 1. Per-call prices by model kind

#### 1a. Promptable segmentation (SAM family)

| Provider | Model (exact name) | Price | Typical run time | Free tier | Prompts | Source |
|---|---|---|---|---|---|---|
| fal | `fal-ai/sam-3/image` (SAM 3) | 0.005 per request ("Your request will cost $0.005 per request") [read] | not stated [read] | none found | text, points, boxes, masks, in any combination [read] | https://fal.ai/models/fal-ai/sam-3/image |
| fal | `fal-ai/sam2/image` (SAM 2) | page says "$0 per compute second" [read]; not verified as a real price | not stated | none found | not checked | https://fal.ai/models/fal-ai/sam2/image |
| Replicate | `meta/sam-2` | about 0.030 per run ("33 runs per $1") on Nvidia L40S [read] | typically within 31 s; varies [read] | "run select models for free", then billing required [read] | page does not confirm point/box input [read] | https://replicate.com/meta/sam-2 ; https://replicate.com/docs/topics/billing |
| Replicate | hardware rates (any model) | T4 0.000225/s; L40S 0.000975/s; A100 80GB 0.0014/s; CPU 0.0001/s [read] | n/a | n/a | n/a | https://replicate.com/pricing |
| Others (DeepInfra, Together, Novita, WaveSpeed, Segmind, Cloudflare) | none found | no SAM model listed on the pricing pages read [read] | n/a | see section 3 | n/a | see sources in section 1 footer |

#### 1b. Background removal / matting

| Provider | Model | Price | Output | Licence statement | Source |
|---|---|---|---|---|---|
| fal | `fal-ai/birefnet` | "$0 per compute second" [read]; not verified as a real price | RGBA image (PNG/WebP/GIF) and raw mask [read] | "Commercial use permitted" in the technical specifications table [read]; licence name not stated | https://fal.ai/models/fal-ai/birefnet |
| Replicate, others | none checked for matting | not searched | n/a | n/a | gap |

#### 1c. Monocular depth and normal estimation

| Provider | Model | Price | Run time | Licence | Source |
|---|---|---|---|---|---|
| Replicate | `chenxwh/depth-anything-v2` (community model) | about 0.0049 per run ("204 runs per $1"), Nvidia A100 40GB [read] | typically within 5 s [read] | Depth-Anything-V2-Small is Apache-2.0; Base, Large and Giant are CC-BY-NC-4.0 (non-commercial) [read] | https://replicate.com/chenxwh/depth-anything-v2 |
| fal | `fal-ai/image-preprocessors/depth-anything/v2` | "$0 per compute second" [read]; not verified | not stated | "Commercial use" tag only [read] | https://fal.ai/models/fal-ai/image-preprocessors/depth-anything/v2 |
| Normal estimation | not found in any provider read | n/a | n/a | n/a | gap |

Output format of the depth models is not explicitly stated on either page (not verified).

#### 1d. Single-image to 3D mesh

| Provider | Model | Price | Run time | Output | Licence statement | Source |
|---|---|---|---|---|---|---|
| fal | `fal-ai/trellis` (TRELLIS) | 0.02 per generation [read] | not stated | page says GLB export is possible, but the sample result is a PNG; mismatch noted [read] | page shows "Commercial use" tag only; repo LICENSE is MIT (copyright Microsoft) [read] | https://fal.ai/models/fal-ai/trellis ; https://github.com/microsoft/TRELLIS/blob/main/LICENSE |
| fal | `fal-ai/hunyuan3d-v3/image-to-3d` | Geometry 0.225; Normal 0.375; LowPoly 0.45 per generation; +0.15 each for PBR, multi-view, or custom face count [read] | "approximately 1m" [read] | GLB (about 64 MB in sample) and OBJ (about 43 MB), PNG preview [read] | page shows "Commercial use" and "Partner" tags; no licence text [read]. Tencent's Hunyuan3D 2.1 community licence (different version) excludes the EU, UK and South Korea [read] | https://fal.ai/models/fal-ai/hunyuan3d-v3/image-to-3d ; https://github.com/Tencent-Hunyuan/Hunyuan3D-2.1/blob/main/LICENSE |
| Cloudflare Workers AI | none listed | n/a | n/a | n/a | n/a | https://developers.cloudflare.com/workers-ai/platform/pricing/ |
| Replicate, Together, DeepInfra, Novita, WaveSpeed, Segmind | not found on pricing pages read | n/a | n/a | n/a | n/a | gap |

#### 1e. Image editing (redraw as flat orthographic views)

Editing models are the ones with input-image support. Prices per image unless noted.

| Provider | Model | Price | Notes | Source |
|---|---|---|---|---|
| fal | `fal-ai/flux-pro/kontext` (FLUX.1 Kontext [pro]) | 0.04 per image [read] | "Commercial usage rights included" [read]; run time not stated | https://fal.ai/models/fal-ai/flux-pro/kontext |
| Together | FLUX.1 Kontext [pro] | 0.04 per megapixel; Kontext [max] 0.08 per MP [read] | default 28 steps | https://www.together.ai/pricing |
| Together | FLUX.2 [pro] | 0.03 per image [read] | | https://www.together.ai/pricing |
| DeepInfra | `FLUX-2-dev` | 0.01 x (w/1024) x (h/1024) x (iters/28) [read] | 1024x1024, 28 steps = 0.01 | https://deepinfra.com/pricing |
| DeepInfra | `FLUX-2-klein-4b` | 0.014 x (w/1024) x (h/1024) [read] | | https://deepinfra.com/pricing |
| DeepInfra | `FLUX-2-pro` | 0.015 per image [read] | | https://deepinfra.com/pricing |
| Cloudflare Workers AI | `@cf/black-forest-labs/flux-2-klein-4b` | 0.000059 per input tile; 0.000287 per output tile [read] | tile size for this model not stated on the page read (not verified); flux-2-dev is 0.00021 per input tile per step and 0.00041 per output tile per step [read] | https://developers.cloudflare.com/workers-ai/platform/pricing/ |
| Cloudflare Workers AI | `@cf/black-forest-labs/flux-2-klein-9b` | 0.015 for first MP (1024x1024); 0.002 per further MP; 0.002 per input MP [read] | | same |
| Replicate | `black-forest-labs/flux-1.1-pro` 0.04; `flux-dev` 0.025 per image [read] | text-to-image, not edit-specific | | https://replicate.com/pricing |
| WaveSpeed | Seedream 5.0 Flash 0.027; Qwen Image 3.0 0.03; Nano Banana 2 0.045 (starting price per image) [read] | edit capability not verified | one-time trial credit 1 USD, see section 3 | https://wavespeed.ai/pricing |
| Novita | no image prices found on page read [read] | | | https://novita.ai/pricing |
| Segmind | not priced per image; credit-based pay-as-you-go [read] | | | https://www.segmind.com/pricing |

#### 1f. Per-second GPU rates (own model on a hosted GPU)

| Provider | Hardware | Rate |
|---|---|---|
| Replicate | T4 / L40S / A100 80GB | 0.000225 / 0.000975 / 0.001400 per second [read] |
| fal (GPU serverless, billed per second) | H100 / RTX PRO 6000 / B200 | 0.00125 / 0.001111 / 0.002219 per second list [read] |
| Segmind (dedicated endpoints) | A100 baseline 4.32/h; H100 autoscaling 0.00310/s [read] | |

A40 is not on the Replicate page read; the older 0.000575/s figure is `[search]` only and not verified.

### 2. Monthly cost arithmetic (30 days; USD)

Light: 300 calls/day = 9,000/month. Heavy: 20 calls/day = 600/month.

| Item | Calls/month | Provider and model | Unit price | Monthly |
|---|---|---|---|---|
| Segmentation | 9,000 | fal SAM 3 image | 0.005 | 45.00 |
| Segmentation | 9,000 | Replicate meta/sam-2 | about 0.030 | 270.00 |
| Depth | 9,000 | Replicate chenxwh/depth-anything-v2 (Small only is commercially licensed) | about 0.0049 | 44.10 |
| Matting | 9,000 | fal BiRefNet | "$0 per compute second" (unverified) | unknown |
| Light, self-run on Replicate T4 (formula, run time unknown) | 9,000 | per second of run time | 0.000225/s | 2.03 per 1 s of run time; 10.13 per 5 s |
| Image-to-3D | 600 | fal Trellis | 0.02 | 12.00 |
| Image-to-3D | 600 | fal Hunyuan3D v3 Geometry | 0.225 | 135.00 |
| Image-to-3D | 600 | fal Hunyuan3D v3 LowPoly | 0.45 | 270.00 |
| Image edit | 600 | Cloudflare flux-2-klein-4b (if one output = one 512x512 tile, not verified) | about 0.0014 | about 0.83 |
| Image edit | 600 | DeepInfra FLUX-2-dev, 1024x1024, 28 steps | 0.01 | 6.00 |
| Image edit | 600 | DeepInfra FLUX-2-klein-4b, 1024x1024 | 0.014 | 8.40 |
| Image edit | 600 | DeepInfra FLUX-2-pro | 0.015 | 9.00 |
| Image edit | 600 | Together FLUX.2 [pro] | 0.03 | 18.00 |
| Image edit | 600 | fal FLUX.1 Kontext [pro] | 0.04 | 24.00 |

Cheapest verified totals:

- Light only: segmentation SAM 3 (45.00) + depth Replicate (44.10) = about 89 USD if both are used at full volume, or 44 to 45 USD for one. Matting is unpriced.
- Heavy only: Trellis (12.00) + DeepInfra FLUX-2-dev (6.00) = 18.00 USD; with Cloudflare flux-2-klein-4b instead of DeepInfra (if the tile assumption holds) = about 12.83 USD.
- Everything: cheapest light (44 to 45) + cheapest heavy (13 to 18) = about 57 to 63 USD/month, about 4 times the 15 EUR cap.

Fit against 15 EUR (15 to 18 USD, rate not verified):

- Heavy calls: fit, but only at the cheapest options (about 13 to 18 USD; at the top of the range this uses the whole budget and leaves no headroom).
- Light calls: do not fit. Even the cheapest verified light price (0.0049 USD) costs about 44 USD/month at 9,000 calls. To fit the light workload alone in 15 EUR, the price would need to be at or below about 0.0017 USD per call (about 0.0002 USD if the rest of the budget goes to heavy calls). No verified provider is at that price.
- Free-allowance route for light calls is not verified: no provider found lists a per-call price below 0.0017 USD for a segmentation or depth model.

### 3. Free allowances

| Provider | Recurring free credit or quota | Exact amount | Conditions | Source |
|---|---|---|---|---|
| Cloudflare Workers AI | Free daily allocation | 10,000 Neurons/day (about 300,000 per 30 days) [read] | Both Free and Paid plans; resets 00:00 UTC; Free plan requests fail above the limit; Paid overage 0.011 per 1,000 Neurons [read]. Neuron cost per model not read. The page lists no segmentation, depth or 3D model. Shared pool across all models per a third-party summary `[search]`. | https://developers.cloudflare.com/workers-ai/platform/pricing/ |
| Hugging Face | None for free accounts | 0 | Free users can use Inference Providers only after buying credits, or upgrading to PRO [read] | https://huggingface.co/docs/inference-providers/pricing |
| Hugging Face PRO / Team / Enterprise | Monthly compute credits | 2.00 per month (PRO); 2.00 per seat (Team/Enterprise) [read] | Credits also apply to Inference Endpoints, Spaces upgrades and Jobs; pay-as-you-go beyond. PRO price 9/month is `[search]` only. | same |
| WaveSpeed | One-time trial credit | 1 USD for eligible new accounts [read] | No card needed to sign up; some premium models unavailable on trial credits | https://wavespeed.ai/pricing |
| Replicate | Free run of select models | no amount stated [read] | "after a bit you'll be asked to set up billing" | https://replicate.com/docs/topics/billing |
| fal | none found | none [read] | pricing page lists prepaid credits, no free allotment | https://fal.ai/pricing |
| Together | "Start for free" | no amount found [read] | | https://www.together.ai/pricing |
| DeepInfra | none listed | none | account must add a card or prepay before use [read] | https://deepinfra.com/pricing |
| Segmind | Credits on signup | not stated; "Get started with $10" button, not confirmed as free | Fine-tuning needs 10 minimum balance [read] | https://www.segmind.com/pricing |
| Novita | not found | not verified | | https://novita.ai/pricing |

Conclusion for question 3: no provider read gives a recurring free amount that covers the 9,000 light calls. Cloudflare's free daily allocation would cover the heavy edit calls (if the tile assumption holds) but has no segmentation or depth models.

Rate limits for every provider: not found on the pages read. Not verified.

### 4. Terms that matter

| Provider | Training / data use (quoted) | Retention | EU location | Output commercial use | Serve our customers |
|---|---|---|---|---|---|
| fal | Customer keeps ownership of Input (6b); fal may use "anonymized or aggregated" Usage Data, which "may include data based on or derived from Customer Input", to "design, develop, and offer Company products, services, and AI models" (6c). Terms updated 2026-09-08 [read] | Request inputs and outputs stored "for 90 days by default"; X-Fal-Store-IO: 0 stops request payload storage; CDN files keep until expiry set by the customer; "Neither default disables application logging" [read] | none stated [read] | Terms grant use "for your own personal or internal business use" (4a); Output ownership not stated; no IP claim by fal (4c) [read] | 4(b) lets End Users access the Services through a Customer Solution [read]. Read as permitting a customer-facing app, not verified against the DPA. |
| Replicate | Customer owns Inputs and Outputs (5.1). Customer grants Replicate a licence "to train and generate Customer Derivative Models" to the extent necessary to provide Output (5.2). Replicate owns Resultant Data (aggregated and anonymized) and may use it "to improve and enhance the Services and additional Replicate products" (5.3, 5.5). Terms updated 2026-04-01 [read] | API inputs, outputs, logs removed "after an hour, by default"; web-interface predictions "kept indefinitely" [read] | none stated; privacy policy does not mention data location [read] | Replicate grants "all right, title and interest, if any, in and to Output" including commercial use "subject to any Third Party Terms" (5.1) [read] | No explicit clause either way; 8.9 makes customer responsible for use of models and outputs [read] |
| Hugging Face | Not read (data-use terms not fetched) | not verified | not verified | not verified | not verified |
| Others (Together, DeepInfra, Novita, WaveSpeed, Segmind, Cloudflare) | Not read | not verified | not verified | not verified | not verified |

Licence per model (as stated on the model page or in the repo):

| Model | Stated licence | Source |
|---|---|---|
| SAM 3 (`fal-ai/sam-3/image`) | fal: "Commercial use permitted" [read]. Meta's SAM License (last updated 2025-11-19): worldwide, non-exclusive, royalty-free limited licence; use must comply with Trade Controls; listed prohibited end uses include military or warfare, nuclear, espionage and weapons; no statement on commercial use either way [read] | https://fal.ai/models/fal-ai/sam-3/image ; https://github.com/facebookresearch/sam3/blob/main/LICENSE |
| SAM 2 (fal, Replicate) | Not stated on the pages read ("Commercial use" tag only on fal). Not verified. | |
| BiRefNet (fal) | "Commercial use permitted" [read]; licence name not stated | https://fal.ai/models/fal-ai/birefnet |
| Depth Anything v2 Small | Apache-2.0 [read] | https://replicate.com/chenxwh/depth-anything-v2 |
| Depth Anything v2 Base / Large / Giant | CC-BY-NC-4.0, non-commercial [read] | same |
| TRELLIS (repo) | MIT [read] | https://github.com/microsoft/TRELLIS/blob/main/LICENSE |
| Hunyuan3D 2.1 (repo) | Tencent Hunyuan 3D 2.1 Community Licence: "does not apply in the European Union, United Kingdom and South Korea"; territory excludes EU; more than 1 million MAU requires a licence from Tencent [read] | https://github.com/Tencent-Hunyuan/Hunyuan3D-2.1/blob/main/LICENSE |
| Hunyuan3D v3 (fal) | Not verified (fal shows "Commercial use" and "Partner" tags only) | https://fal.ai/models/fal-ai/hunyuan3d-v3/image-to-3d |
| FLUX.1 Kontext [pro] (fal) | "Commercial usage rights included" [read]; the open-weight dev licence was not read | https://fal.ai/models/fal-ai/flux-pro/kontext |
| FLUX.2 klein (Cloudflare, DeepInfra) | Not verified | |

### 5. Reliability and lock-in

- Cold starts: Replicate says "Setup and idle time for the model is free" for public models, so cold boots are not billed; private models and deployments are billed while online, including setup [read]. The length of a cold boot is not stated on the pages read (not verified). A `starting` status means a new worker is launching [read].
- Community models: the Depth Anything v2 model on Replicate is a community model (owner chenxwh); no deprecation policy was found for community models (not verified).
- Move to own GPU: the Replicate `meta/sam-2` page says the model "is open source and can be run locally with Docker" [read]. Depth Anything v2 Small is Apache-2.0, so the weights can be self-hosted commercially (licence read; weight availability not checked). Trellis is MIT. Hunyuan3D 2.1 can be self-hosted, but the community licence excludes the EU and gives no commercial right above 1 million MAU.
- Hosted-only risk: fal's SAM 2, BiRefNet and depth-preprocessor pages show "$0 per compute second", so the actual price structure is unclear; re-check before relying on any of them.

## What this means for the design

1. Heavy calls (image-to-3D, image edit) are the only part that fits the 15 EUR cap with a verified hosted API: use fal Trellis (0.02 per generation, MIT repo licence) for 3D, and DeepInfra FLUX.2 [dev] (about 0.01 per 1024 image) or Cloudflare flux-2-klein-4b for edits. Expected cost about 13 to 18 USD/month, which is at the cap.
2. Do not use Hunyuan3D via fal in an EU-based service without a licence review: the Tencent community licence it is distributed under excludes the EU, and the fal v3 terms were not read.
3. Light calls (9,000/month) do not fit at any verified per-call price. Options: (a) run SAM 3 or depth on a self-hosted or per-second GPU or CPU model (not in scope of this research); (b) confirm the "$0 per compute second" fal listings; (c) cut the light volume (for example caching results per image, so repeated requests cost nothing).
4. Depth: use Depth Anything v2 Small only (Apache-2.0); Base/Large/Giant are non-commercial.
5. Data: fal keeps request inputs and outputs for 90 days by default; set X-Fal-Store-IO: 0 for customer assets. Replicate deletes API data after one hour, but its terms let it train on customer derivative models and use aggregated data; for proprietary art, prefer a provider whose terms say no training on customer data (none of the verified providers gives that statement).
6. EU data location: none of the verified providers states an EU processing location. A DPA and EU-processing statement must be requested in writing before use with personal data.
7. Lock-in: Replicate's SAM 2 is available as an open container, so a later move to an owned GPU is possible for that model; the fal models have no published container (not verified).

## Not verified / open

- EUR/USD rate. The 15 EUR cap is converted only as a range (15 to 18 USD).
- fal SAM 2, BiRefNet and depth-preprocessor "$0 per compute second": real price or display artefact?
- Run times for SAM, BiRefNet, depth and Trellis on any provider (no page stated them, except Replicate SAM 2 and depth).
- Output format of the Depth Anything and Trellis endpoints (fal's Trellis page shows a PNG in the sample but states GLB export).
- Cloudflare flux-2-klein-4b tile size and the Neuron cost per model (the per-model Neuron equivalents were not read).
- Hugging Face Inference Providers: which providers host SAM, depth, matting or image-to-3D models, and their prices (not searched).
- Rate limits and concurrency limits for every provider (not found).
- Data-use terms for Hugging Face, Together, DeepInfra, Novita, WaveSpeed, Segmind, Cloudflare Workers AI (not read).
- EU data location options for any provider (not found on fal or Replicate pages; not searched for the others).
- Replicate pricing for matting models, normal estimation, image-to-3D (Trellis or Hunyuan on Replicate), and image edit models other than FLUX.
- Cold-start durations (Replicate states only that boots are not billed for public models).
- Deprecation policy for community models (not found).
- Replicate A40 price: not on the current pricing page; the 0.000575/s figure is from `[search]` only.
- Cloudflare "Workers Paid $5 monthly minimum" and HF PRO $9/month: `[search]` only, not read.
- Whether the outputs of a hosted FLUX.1 Kontext [pro] or SAM 3 may be sold as assets: licence statements read, but the fal terms (4a "personal or internal business use") conflict with the "commercial use" tags; needs written confirmation.

## Sources

Read (fetched):
- https://developers.cloudflare.com/workers-ai/platform/pricing/
- https://huggingface.co/docs/inference-providers/pricing
- https://fal.ai/pricing
- https://replicate.com/pricing
- https://fal.ai/models/fal-ai/sam2/image
- https://fal.ai/models/fal-ai/sam-3/image
- https://fal.ai/models/fal-ai/birefnet
- https://fal.ai/models/fal-ai/hunyuan3d-v3/image-to-3d
- https://fal.ai/models/fal-ai/flux-pro/kontext
- https://fal.ai/models/fal-ai/trellis
- https://replicate.com/meta/sam-2
- https://fal.ai/models/fal-ai/image-preprocessors/depth-anything/v2
- https://replicate.com/chenxwh/depth-anything-v2
- https://deepinfra.com/pricing
- https://www.together.ai/pricing
- https://novita.ai/pricing
- https://wavespeed.ai/pricing
- https://www.segmind.com/pricing
- https://replicate.com/privacy
- https://fal.ai/docs/model-apis/data-retention
- https://www.fal.ai/legal/terms-of-service
- https://replicate.com/terms
- https://replicate.com/docs/topics/predictions/data-retention
- https://replicate.com/docs/topics/predictions/lifecycle
- https://replicate.com/docs/topics/billing
- https://github.com/Tencent-Hunyuan/Hunyuan3D-2.1/blob/main/LICENSE
- https://github.com/microsoft/TRELLIS/blob/main/LICENSE
- https://github.com/facebookresearch/sam3/blob/main/LICENSE

Search snippets only (`[search]`, not read):
- https://fal.ai/docs/documentation/serverless/data-retention (duplicate of the read page; not used)
- https://replicate.com/blog/cutting-prices-in-half
- https://costbench.com/software/llm-api-providers/cloudflare-workers-ai/ (Workers Paid $5 minimum)
- https://www.activepieces.com/blog/hugging-face-pricing-2026-plans-and-usage-costs.md (HF PRO $9)
- https://www.eachlabs.ai/eachlabs/utility-tools/sam2-auto-segment (third-party SAM 2 at $0.001 per processing second; not a provider we checked)
- https://conductatlas.com/platform/replicate/replicate-privacy-policy/ (third-party summary; not used for conclusions)
