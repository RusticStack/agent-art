# CPU-only hosting and storage for a small Node.js service (research, 2026-11-13)

All prices were read on 2026-11-13 from the provider pages listed under Sources unless marked `[search]` (seen only in a search snippet) or "not verified". Provider pages were often rendered without VAT information; the VAT basis is stated per row. Currency is EUR unless stated. Nothing here was benchmarked by me.

## Answer in short

- The cheapest plan that meets the 8 vCPU / 16 GB floor is Contabo Cloud VPS 8 (8 vCPU, 24 GB, 300 GB SSD): EUR 11.20/month on the 24-month rate or EUR 14.00 monthly, both gross of VAT (VAT varies by country). It is shared, with "fair usage" wording and a throttling reservation.
- Netcup is the best-documented option with dedicated cores: RS 1000 G12.5 gives 4 dedicated cores, 8 GB for EUR 21.73 net (EUR 25.00 incl. 19% VAT). The 8-core Netcup plans are EUR 26.92 net (VPS 2000, shared basis not stated) and EUR 40.70 net (RS 2000, 8 dedicated cores).
- Hetzner's cheap lines are not usable for this budget right now: the CAX (ARM) and CX (x86 cost-optimised) plans show "currently unavailable"; the shared CPX32 (4 vCPU/8 GB) is EUR 30.49 and CPX42 (8/16) is EUR 59.49; dedicated CCX23 (4/16) is EUR 73.49.
- No dedicated server under EUR 30 with 8 or more real cores was found. The 4-core options are Netcup RS 1000 (EUR 21.73 net) and an OVH Kimsufi KS-1 (4 cores/8 threads, 32 GB, USD 18.80, "soon available"). The Hetzner auction page did not render.
- Oracle Always Free gives 2 OCPU / 12 GB Ampere A1 (not 4 vCPU), 200 GB block storage and 10 TB/month egress. It misses the 4 vCPU floor and can be reclaimed when idle.
- Object storage for 50 to 100 GB is cheapest on Cloudflare R2 (USD 0.015/GB-month, 10 GB free, no egress fee): about USD 0.60 to 1.35/month. Backblaze B2 is about USD 0.63/month at 100 GB (first 10 GB free per its page, USD 6.95/TB). Hetzner Object Storage has a EUR 6.49 floor. Wasabi has a 1 TB minimum (USD 7.99/TB) and a 90-day minimum storage duration.
- Cheapest complete combination: Contabo Cloud VPS 8 plus R2 for 100 GB, about EUR 12.5/month (24-month) or about EUR 15.3 (monthly), leaving about EUR 15 to 17.5 of the EUR 30 for GPU. Its weak point is the shared CPU and fair-use clause, which I could not benchmark.
- Headless Chromium on ARM: Chromium arm64 Linux availability and software-rendering behaviour were not verified from primary sources; the evidence I found points at x86 as the safe target. onnxruntime-node reportedly ships CPU prebuilt binaries for Linux arm64 `[search]`; WebAssembly-specific ARM issues were not researched.
- No published single-core benchmark for these plans was found, and no fair-use CPU-steal limit was documented by Hetzner or Netcup. Contabo's fair-use text is the only explicit one found.

## Findings

### 1. Virtual servers (8 vCPU / 16 GB and 4 vCPU / 8 GB)

| Provider / plan | vCPU | RAM | Disk | Traffic | Price per month | VAT basis | Billing | Location | Source |
|---|---|---|---|---|---|---|---|---|---|
| Contabo Cloud VPS 4 | 4 (KVM, shared, CPU type not named) | 8 GB | 100 GB SSD | Unlimited, fair usage (200 Mbit/s) | EUR 4.40 (24-month rate); EUR 5.50 shown | Gross, incl. VAT (varies by country) | 24-month rate or monthly; setup fee on monthly only, amount not listed | not stated in read content | [read] contabo.com/en/vps/ |
| Contabo Cloud VPS 6 | 6 shared | 12 GB | 200 GB SSD / 100 GB NVMe | Unlimited, fair usage (300 Mbit/s) | EUR 6.00 (24-month); EUR 7.50 shown | Gross | as above | not stated | [read] contabo.com/en/vps/ |
| Contabo Cloud VPS 8 | 8 shared | 24 GB | 300 GB SSD / 150 GB NVMe | Unlimited, fair usage (600 Mbit/s) | EUR 11.20 (24-month); EUR 14.00 shown | Gross | as above | not stated | [read] contabo.com/en/vps/ |
| Contabo Cloud VPS 12 | 12 shared | 48 GB | 400 GB SSD / 200 GB NVMe | Unlimited, fair usage | EUR 20.00 (24-month); EUR 25.00 shown | Gross | as above | not stated | [read] contabo.com/en/vps/ |
| Netcup VPS 1000 G12.5 | 4 (x86, EPYC; shared vs dedicated not stated) | 8 GB | 128 GB | "Included", amount not stated | EUR 14.50 net; EUR 16.68 "incl. 19% VAT" (page's own figures do not convert consistently at 19%) | Net and gross both shown | 12-month term shown; 1/12/24-month options on page | not stated | [read] netcup.com/en/server/vps |
| Netcup VPS 2000 G12.5 | 8 (x86) | 16 GB | 256 GB | "Included", amount not stated | EUR 26.92 net; EUR 30.96 incl. VAT | Net and gross both shown | 12-month term shown | not stated | [read] netcup.com/en/server/vps |
| Netcup VPS 500 G12.5 | 2 | 4 GB | 64 GB | not stated | EUR 8.26 net; EUR 9.50 incl. VAT | as above | 12-month | not stated | [read] |
| Netcup VPS ARM64 / VPS Lite | not read | | | | not read | | | | link only, not verified |
| Hetzner Cloud CPX32 (Regular Performance, shared AMD x86) | 4 | 8 GB | 160 GB NVMe | 20 TB (EU) | EUR 30.49 (HEL1, lowest); FSN1/NBG1 higher | Net | hourly EUR 0.0489 (monthly capped) | Helsinki (lowest), Nuremberg, Falkenstein, Hillsboro, Ashburn, Singapore | [read] hetzner.com/cloud/regular-performance |
| Hetzner Cloud CPX42 (shared AMD x86) | 8 | 16 GB | 320 GB NVMe | 20 TB (EU) | EUR 59.49 (HEL1) | Net | hourly EUR 0.0953 | as above | [read] |
| Hetzner Cloud CPX22 (shared) | 2 | 4 GB | 80 GB | 20 TB | EUR 16.99 | Net | hourly EUR 0.0272 | as above | [read] |
| Hetzner CAX31 (ARM, Ampere) | 8 | 16 GB | 160 GB NVMe | 20 TB | EUR 21.49 listed, status "Currently not available" | Net | hourly EUR 0.0344 | NBG1, HEL1 | [read] hetzner.com/cloud/cost-optimized |
| Hetzner CAX21 (ARM) | 4 | 8 GB | 80 GB | 20 TB | EUR 10.99 listed, "currently unavailable" | Net | EUR 0.0176 | | [read] same |
| Hetzner CX43 (x86 cost-optimised) | 8 | 16 GB | 160 GB | 20 TB | EUR 16.49 listed, "currently unavailable" | Net | EUR 0.0264 | | [read] same |
| Hetzner CCX23 (dedicated vCPU, x86) | 4 dedicated | 16 GB | 160 GB NVMe | 20 TB | EUR 73.49 (HEL1); EUR 86.49 (NBG1) | Net | EUR 0.1178 | | [read] hetzner.com/cloud/general-purpose/ |
| Hetzner CCX13 (dedicated) | 2 dedicated | 8 GB | 80 GB | 20 TB | EUR 36.99 | Net | EUR 0.0593 | | [read] same |
| Hetzner CCX33 (dedicated) | 8 dedicated | 32 GB | 240 GB | 30 TB | EUR 117.99 | Net | EUR 0.1891 | | [read] same |
| Hostinger KVM 2 | 2 | 8 GB | 100 GB NVMe | 8 TB | USD 8.79/mo 24-month promo; renewal USD 14.99 | not stated | 24-month | not stated | [read] hostinger.com/vps-hosting |
| Hostinger KVM 4 | 4 | 16 GB | 200 GB NVMe | 16 TB | USD 12.99/mo promo; renewal USD 28.99 | not stated | 24-month | not stated | [read] same |
| Hostinger KVM 8 | 8 | 32 GB | 400 GB NVMe | 32 TB | USD 25.99/mo promo; renewal USD 49.99 | not stated | 24-month | not stated | [read] same |
| OVHcloud VPS-2 ("VPS 2027" page) | 4 | 8 GB | 75 GB NVMe | Unlimited, 1 Gbps | USD 8.50 "from" | not stated | not stated | not stated | [read] ovhcloud.com/en/vps/ (page is labelled "VPS 2027"; no EUR price or term read) |
| OVHcloud VPS-3 | 6 | 12 GB | 100 GB | Unlimited, 2 Gbps | USD 12.32 | not stated | | | [read] same |
| OVHcloud VPS-4 | 8 | 24 GB | 200 GB | Unlimited, 3 Gbps | USD 23.37 | not stated | | | [read] same |
| IONOS (URL ionos.com/servers/vps) | 1 / 2 / 4 / 8 / 12 | 2 / 4 / 8 / 16 / 24 GB | 60 / 120 / 240 / 480 / 720 GB NVMe | Unlimited, 1 Gbps | USD 2 / 5 / 8 / 14 / 20 promo (first 3 months of 1-year term); regular USD 6 / 14 / 25 / 47 / 68 | not stated | 1-year | not stated | [read] page returned these plans in USD; the brand could not be confirmed from the page content, so treat as not verified |
| Oracle Cloud Always Free (Ampere A1, ARM) | 2 OCPU total (up to 2 instances of 1 OCPU, flexible) | 12 GB total | 200 GB block+boot combined | 10 TB outbound/month | EUR 0 | n/a | n/a | home region only | [read] docs.oracle.com Always Free page |
| Scaleway instances | not read (403 on all URLs tried) | | | | not verified | | | | |
| Hetzner Cloud server prices via /pricing | page returned 404 | | | | | | | | |

Oracle Always Free conditions, as read:
- Allowance: 1,500 OCPU-hours and 9,000 GB-hours per month (equal to 2 OCPU and 12 GB continuously).
- Idle reclamation: an instance is considered idle when, over 7 days, 95th-percentile CPU, network and memory utilisation are all below 20%.
- Capacity: "out of host capacity" errors are a temporary shortage; the page suggests trying another availability domain, retrying later, or upgrading to paid. After an upgrade, Oracle charges only above the free limits (paid A1 unit prices were not read).
- Boot volume minimum is stated as 47 GB in one section and 50 GB in another.
- A1 is not available in the South Korea North region.
- The Always Free allowance cannot reach the 4 vCPU floor.

Shared-vs-dedicated: Hetzner's CPX line is labelled shared AMD x86; CCX lines are dedicated vCPU; Contabo "Core VPS" is shared KVM; Netcup root servers have dedicated cores (EPYC 9645) per the root-server page; Netcup VPS sharing is not stated.

### 2. Dedicated servers under EUR 40 (auction and budget lines)

- Hetzner server auction (hetzner.com/sb): the page did not render any listings (the content was a loading placeholder). The only figure visible was "from EUR 75.70/month, excl. VAT" (a promotion). Search snippets `[search]` cite a third-party example, an Intel i7-8700 (6 cores/12 threads) with 64 GB DDR4 and 2 x 512 GB NVMe at about USD 34 to 39/month. One blog reports an average auction price of about EUR 98 in April 2026 (rising from EUR 89 in March); a different blog reports a price change effective 15 June 2026. Both are unverified.
- OVH Kimsufi KS-1: Intel Xeon-D 1520, 4 cores / 8 threads, 32 GB, 2 x 480 GB to 2 x 2 TB, 500 Mbps, USD 18.80/month, status "Soon available" (ovhcloud eco page, read, truncated). KS-A: i7-6700K, 4 cores / 8 threads, 32 GB, 1 x 480 GB, USD 61/month.
- OVH So you Start and Rise lines did not appear in the read content.
- OVH bare-metal page `[read]`: Advance-3 (AMD EPYC 4464P, 12 cores / 24 threads, 64 to 192 GB DDR5) from USD 236/month. Nothing under 60 was visible.
- Netcup RS 500 G12.5: 2 dedicated cores, 4 GB, 64 GB NVMe, EUR 12.93 net (EUR 14.87 incl. 19% VAT).
- Netcup RS 1000 G12.5: 4 dedicated cores (EPYC 9645), 8 GB, 128 GB NVMe, EUR 21.73 net (EUR 25.00 incl. VAT).
- Netcup RS 2000 G12.5: 8 dedicated cores (page's use-case text says 14 on the RS 8000 card; inconsistent), 16 GB, 256 GB NVMe, EUR 40.70 net (EUR 46.81 incl. VAT).
- Under EUR 30 with 8 or more real cores: not found in any read source.

Traffic on Netcup root servers is not stated on the read page.

### 3. Shared-vCPU fairness and benchmarks

- Contabo `[read]`: "Outgoing Traffic: Unlimited, fair usage policy applies based on average server workloads", and Contabo "reserves the right to throttle servers with exceptionally high or disruptive usage patterns". No CPU-steal wording found.
- Hetzner `[read]` (cost-optimised FAQ and product pages): no fair-use or CPU-steal limit found. Cost-Optimized is described for "low to medium CPU usage" and "workloads that can handle variable CPU performance". Regular Performance is labelled "shared" with no further detail.
- Netcup `[read]`: root-server page labels cores as dedicated; VPS pages give no steal or fair-use text.
- OVH `[read]`: "unlimited traffic" only; no CPU-steal text read.
- Oracle `[read]`: idle reclamation rule (see Q1); no CPU-steal text.
- Single-core benchmarks for these specific plans: none found in this session. Search results named blog reviews (e.g. betterstack.com Hetzner review, bestusavps.pages.dev) but I did not read them and cannot cite their numbers.

### 4. Object storage and egress

| Provider | Storage price | Egress price | Free allowance / minimum | Source (date read) |
|---|---|---|---|---|
| Cloudflare R2 (Standard) | USD 0.015 per GB-month | Free for direct egress via Workers API, S3 API, or r2.dev | 10 GB-month free storage; 1 M Class A ops and 10 M Class B ops free per month; buckets: first 100,000 per account included | `[read]` developers.cloudflare.com/r2/pricing/ (2026-11-13) |
| Cloudflare R2 Infrequent Access | USD 0.01 per GB-month | Retrieval USD 0.01/GB | 30-day minimum storage; no free tier | `[read]` same |
| Backblaze B2 | USD 6.95 per TB-month (about USD 0.00695/GB) | USD 0.01/GB above 3x average stored data; free up to 3x | First 10 GB free; no minimum file or duration fee; Class D ops USD 0.004 per 10,000 after 2,500/day free | `[read]` backblaze.com/cloud-storage/pricing (page footer dated 2024; price currency USD) |
| Wasabi (PAYG) | USD 7.99 per TB-month | None ("No charge for egress or API requests") | 90-day minimum storage duration; minimum billable 1 TB per account | `[read]` wasabi.com/pricing |
| Hetzner Object Storage | EUR 6.49/month base includes 1 TB storage and 1 TB egress; overage EUR 0.0087 per TB-hour (about EUR 6.35 per TB at 730 h, my calculation) | Unclear on page ("EUR 1.0000 per hour, excl. VAT per TB"); ingress free | 1 TB base charge applies to any account with a bucket | `[read]` hetzner.com/storage/object-storage/ |
| Scaleway Object Storage | not verified (403) | not verified | | |
| OVH Object Storage | not read | | | |

For 50 to 100 GB:
- R2: (50 - 10) x 0.015 = USD 0.60; (100 - 10) x 0.015 = USD 1.35 per month, before any operations beyond the free allowance (under the free tier at this scale).
- B2: (50 - 10) x 0.00695 = USD 0.28; (100 - 10) x 0.00695 = USD 0.63 per month, plus egress above 3x stored data.
- Wasabi: USD 7.99 floor (1 TB minimum).
- Hetzner: EUR 6.49 floor (1 TB included).

### 5. Free or nearly free extras

- Cloudflare Tunnel (cloudflared): free with any Cloudflare plan, unlimited tunnels and bandwidth, per third-party guides `[search]` (no Cloudflare primary page read). Cloudflare Access free plan up to 50 users `[search]`. Not verified from a primary source.
- Free managed Postgres or SQLite-like databases: not researched in this session. Not verified.
- Free monitoring: not researched. Not verified.
- Oracle Always Free (2 OCPU/12 GB ARM) is the only free compute found, and it fails the 4 vCPU floor (see Q1).
- Cloudflare R2 free allowance (10 GB, 1 M Class A ops, 10 M Class B ops) covers the smallest tier (see Q4).

### 6. Headless Chromium on ARM, WebAssembly and onnxruntime

Headless Chromium:
- Puppeteer troubleshooting `[read]` (github.com/puppeteer/puppeteer/blob/main/docs/troubleshooting.md): the page says `chrome-headless-shell` requires `--enable-gpu` for GPU acceleration in headless mode. It does not mention Linux arm64, SwiftShader or software rendering.
- Playwright browsers `[read]` (playwright.dev/docs/browsers): the read content does not state arm64 support for its bundled Chromium. Not verified.
- Search snippets `[search]`: a 2022 Chromium-dev thread notes that headless builds report SwiftShader as the renderer; another Chromium-dev thread says SwiftShader WebGL was disabled on Arm for macOS (not Linux arm64). An older Puppeteer doc suggested `--use-gl=egl`. A browserless note says Puppeteer's bundled Chromium historically lacked an arm64 Linux build (weak source). Arm's Learning Path covers Puppeteer on arm64 Linux `[search]`.
- Conclusion: Linux arm64 availability and software-rendering behaviour of Chromium were not verified from a primary source. Plan on x86_64 for the Chromium render workers.

onnxruntime-node:
- `[search]` (socket.dev and onnxruntime.ai snippets): recent versions ship prebuilt Linux arm64 CPU binaries; WebGPU is unsupported on Linux arm64 in the pre-built binaries (Debian 1.23.2 README). CUDA/TensorRT is listed for Linux x64 only. The npm page itself returned 403; the official Node.js docs were not read. Not verified at the version you would install.

WebAssembly-heavy Node.js work: no ARM-specific issue was researched or found in this session. Not verified.

### 7. Cheapest complete combinations (server + storage)

Prices net of VAT where the provider shows net; gross where only gross is shown. The owner's VAT position decides which column applies. USD converted at no rate (not read); R2 amounts shown in USD.

| # | Server | Server price / month | Storage (100 GB) | Total / month | Left of EUR 30 for GPU | Main risks |
|---|---|---|---|---|---|---|
| A | Contabo Cloud VPS 8 (8 vCPU shared, 24 GB, 300 GB SSD) | EUR 11.20 on 24-month rate (EUR 14.00 monthly), incl. VAT | Cloudflare R2, about USD 1.35 (about EUR 1.25) | about EUR 12.5 on 24-month; about EUR 15.3 monthly | about EUR 15 to 17.5 | Shared CPU, fair-use throttling, 24-month commitment for the cheap rate, no benchmark found; 24 GB RAM is above the 16 GB floor |
| B | Netcup VPS 2000 G12.5 (8 vCPU, 16 GB, 256 GB) | EUR 26.92 net (EUR 30.96 incl. VAT) | R2, about EUR 1.25 | about EUR 28.2 net; about EUR 32.2 incl. VAT | about EUR 1.8 net; negative with VAT | Only 12-month term read; sharing not stated; VAT figures inconsistent on the page |
| C | Netcup RS 1000 G12.5 (4 dedicated cores, 8 GB, 128 GB) plus R2 | EUR 21.73 net (EUR 25.00 incl. VAT) | R2, about EUR 1.25 | about EUR 23.0 net; about EUR 26.3 incl. VAT | about EUR 7 net; about EUR 3.7 incl. VAT | 8 GB RAM is below the working set for 5 to 8 concurrent jobs with headless Chromium and ONNX; only 4 cores |

Other cheapest checked options, for reference:
- Contabo Cloud VPS 6 (6 shared vCPU, 12 GB): EUR 6.00 on 24-month plus R2 (about EUR 7.3 total). It is cheaper but below the 16 GB floor; it may work for a smaller concurrency cap.
- Hostinger KVM 8 (8 vCPU, 32 GB): USD 25.99 promo, USD 49.99 at renewal, VAT not stated, USD. Over budget at renewal.
- Hetzner CPX32 (4 vCPU, 8 GB shared): EUR 30.49 net. Over budget on its own.
- Hetzner CPX42 (8 vCPU, 16 GB shared): EUR 59.49 net. Over budget.

## What this means for the design

- The budget supports one 8 vCPU / 16 to 24 GB shared VPS (Contabo) or a 4-core dedicated Netcup root server, not both at the same time with the 16 GB floor. The 8-core dedicated option (Netcup RS 2000, EUR 40.70 net) already exceeds the budget. (Q1, Q2)
- Peak memory: 5 to 8 concurrent jobs at 0.4 to 1 GB each, plus Chromium workers at 0.5 to 1 GB each and ONNX runs at 1 to 2 GB each, reaches roughly 8 to 16 GB; the 8 GB plan (Netcup RS 1000) is below the working set. A 16 GB floor is the lower bound. (Q1 workload)
- Shared CPU is the largest unknown. Contabo's fair-use wording is explicit; Hetzner and Netcup give no steal figure. Any choice should be measured under the real job mix before commitment. (Q3)
- Object storage at 50 to 100 GB is a few USD per month on R2 or B2; the Hetzner Object Storage EUR 6.49 floor is the most expensive of the cheap options at this size and only makes sense if the server is also in Hetzner. (Q4)
- Headless Chromium should be planned on x86_64 unless a Linux arm64 build is verified. An ARM server (Oracle Always Free, Hetzner CAX if it returns) is a risk for the render workers. (Q6)
- Oracle Always Free can host a non-CPU-heavy component (proxy, cron, storage gateway), but it cannot carry the 4 vCPU floor, and its idle-reclamation rule needs a constant background load to avoid losing the instance. (Q1, Q5)
- The GPU reserve is the difference between the server cost and EUR 30; with option A it is about EUR 15 to 17.5 per month. (Q7)

## Not verified / open

- Scaleway (instances and object storage): all pricing URLs returned 403. Not verified.
- Hetzner server auction (hetzner.com/sb): listings did not render; no current under-30 offer with 8 cores verified. Third-party blog figures are unverified.
- Hetzner Cloud CX/CAX availability: the cost-optimised page shows "currently unavailable" for all eight plans. Whether they return is not known.
- Hetzner CCX line and CPX prices outside HEL1 (FSN1, NBG1) for CPX32/CPX42: higher, exact figures not read.
- Oracle paid A1 unit prices (after upgrade): not read.
- Contabo: setup fee amount on the monthly VPS 4 plan not listed; CPU model not named; the 24-month rate is the only path under EUR 12 in the read content.
- Netcup: VPS sharing model and traffic amounts not stated; VAT figures do not reconcile at 19%.
- OVH VPS: EUR prices, VAT basis and term not stated on the read page (page labelled "VPS 2027", USD). OVH So you Start and Rise lines not visible.
- IONOS: the page returned USD plans; brand not confirmed from the content.
- Hostinger: VAT basis not stated; prices in USD.
- Single-core benchmarks for these plans: none found.
- Chromium on Linux arm64 and software rendering behaviour: not verified from primary sources.
- onnxruntime-node arm64 support at the version to install: not verified (npm and onnxruntime.ai pages not read).
- WebAssembly ARM issues: not researched.
- Free managed database, free monitoring: not researched.
- Cloudflare Tunnel free terms: `[search]` only.
- Backblaze B2 page footer date is 2024; price currency is USD only; treat as possibly stale.
- Hetzner price change of 15 June 2026: `[search]` only, not verified.

## Sources

Read (fetched):
- https://www.hetzner.com/cloud
- https://www.hetzner.com/cloud/regular-performance
- https://www.hetzner.com/cloud/cost-optimized
- https://www.hetzner.com/cloud/cost-optimized/faq
- https://www.hetzner.com/cloud/general-purpose/
- https://www.hetzner.com/sb
- https://www.hetzner.com/storage/object-storage/
- https://www.hetzner.com/pricing/ (returned 404)
- https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm
- https://www.oracle.com/cloud/free/ (returned 403)
- https://www.contabo.com/en/vps/
- https://www.netcup.com/en/server/vps
- https://www.netcup.com/en/server/root-server
- https://www.ovhcloud.com/en/vps/
- https://eco.ovhcloud.com/en/
- https://www.ovhcloud.com/en/bare-metal/prices/
- https://www.hostinger.com/vps-hosting
- https://www.ionos.com/servers/vps
- https://www.scaleway.com/en/pricing/ (403)
- https://www.scaleway.com/en/prices/ (403)
- https://www.scaleway.com/en/virtual-instances/ (403)
- https://developers.cloudflare.com/r2/pricing/
- https://www.cloudflare.com/developer-platform/products/r2/
- https://www.backblaze.com/cloud-storage/pricing
- https://wasabi.com/pricing
- https://github.com/puppeteer/puppeteer/blob/main/docs/troubleshooting.md
- https://playwright.dev/docs/browsers
- https://www.npmjs.com/package/onnxruntime-node (403)

Search results only (`[search]`):
- https://betterstack.com/community/guides/web-servers/hetzner-cloud-review/
- https://www.bitdoze.com/hetzner-cloud-cost-optimized-plans/
- https://valebyte.com/en/providers/hetzner/
- https://hn.jakechampion.name/reader/https://blog.iodev.org/blog/hetzner-auction-supply-crunch/
- https://groups.google.com/a/chromium.org/g/chromium-dev/c/lmVbfQKFEUA
- https://groups.google.com/a/chromium.org/g/chromium-dev/c/8eR2GctzGuw
- https://github.com/puppeteer/puppeteer (troubleshooting, via search)
- https://learn.arm.com/learning-paths/servers-and-cloud-computing/puppeteer-headless-chrome/
- https://socket.dev/npm/package/onnxruntime-node
- https://onnxruntime.ai/docs/get-started/with-javascript/node.html
- https://sources.debian.org/src/onnxruntime/1.23.2%2Bdfsg-6/js/node/README.md
- https://costbench.com/software/cdn-edge/cloudflare/free-plan/
- https://toolradar.com/tools/cloudflare-tunnel/pricing
- https://recca0120.github.io/en/2026/04/14/cloudflare-tunnel-2026/
