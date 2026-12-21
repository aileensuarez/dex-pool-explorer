# DEX Pool Explorer

A local React and ASP.NET Core demo built from the [CodigoAi React + ASP.NET Core + Azure SQL starter](https://github.com/codigoai-dev/starter-project-react-dotnet-azure). Compare USD price, liquidity, and rolling 24-hour volume from DEX Screener, GeckoTerminal, and DexPaprika for pools on Ethereum, Base, and Solana. The Buy vs. Sell view compares counts over 5m, 1h, 6h, and 24h rolling windows.

[Install locally](#install-and-run-locally) · [Configure](#configuration) · [Deploy to Hetzner](#deploy-to-hetzner) · [Troubleshoot](#troubleshooting) · [Explore features](#finding-a-pool)

## Install and run locally

Install [Node.js 24 or newer](https://nodejs.org/en/download) and the [.NET 10 SDK](https://dotnet.microsoft.com/en-us/download/dotnet/10.0). Run the commands from the project directory containing `package.json` and `project.csproj`. If you are starting from a Git clone, use your copy of this project as the repository.

```bash
node --version
dotnet --version
npm ci
npm run build
ASPNETCORE_URLS=http://127.0.0.1:3000 npm start
```

In PowerShell, set the address with `$env:ASPNETCORE_URLS = 'http://127.0.0.1:3000'` before running `npm start`. Open [http://127.0.0.1:3000](http://127.0.0.1:3000). The demo runs without API keys, a database connection, or Azure resources. Choose **Try a sample comparison** to verify Replay or **Replay a historical price gap** to open the historical incident.

For frontend development, stop the production build and run `ASPNETCORE_URLS=http://127.0.0.1:3000 npm run dev`. This starts Vite and ASP.NET together. Open port 3000 for the app. Restart the dev process after C# or manifest changes. Stop the process with Ctrl+C. When port 3000 is occupied, choose a different loopback port and set `SITE_URL` to match.

The footer links to [About](http://localhost:3000/about) for the comparison methodology and [Privacy](http://localhost:3000/privacy) for storage and data handling.

## Configuration

Create a `.env` file in the project root only if you need to override a setting. Use [.env.example](.env.example) as a reference. Stop and restart the app after editing it. Existing environment variables take precedence over values in the file.

| Setting | Default or example | Purpose |
| --- | --- | --- |
| `ASPNETCORE_URLS` | `http://127.0.0.1:3000` for local runs | Public origin service binds to loopback on Hetzner. |
| `SITE_URL` | `http://localhost:3000` | Canonical, sitemap and sharing origin. The Hetzner unit sets the public HTTPS URL. |
| `DEX_TRUST_LOOPBACK_PROXY` | `false` | Enable only for the loopback origin behind Caddy. |
| `DEXPAPRIKA_API_KEY` | Unset | Optional server-side key for DexPaprika. |
| `DEX_GAP_COLLECTOR_ENABLED` | `false` | Set to `true` for five-minute Ethereum/Base captures while the server is running. |
| `DEX_LOCAL_DATA_DIRECTORY` | `.local` | Directory for collector snapshots and the inbox archive. Use a writable directory if you override it. |

`DATABASE_URL` is part of the starter’s optional Azure SQL integration. This demo needs no database setup or migration. Keep `.env`, API keys, and local history out of Git and deployment ZIPs.

The public API allows up to 40 requests per minute per connection IP, 120 per minute across the process, and 12 concurrent requests. It returns HTTP 429 with a retry time when a limit is reached. These limits sit alongside the provider budgets. Behind a reverse proxy, visitors can share the connection IP until a trusted proxy policy is configured. See [rate limits behind a proxy](#rate-limits-behind-a-proxy).

### Optional DexPaprika free key

Create a free key in the [DexPaprika console](https://console.dexpaprika.com/) under **API Keys**. Add the following to the ignored `.env` file in the project root and restart the local app.

```dotenv
DEXPAPRIKA_API_KEY=your_free_key
```

The backend sends the key only to DexPaprika. Leave the setting empty to use keyless access. The free key currently allows 30 requests per minute and 100,000 credits per rolling 30 days. [DexPaprika pricing and limits](https://dexpaprika.com/api/pricing)

### Verify the local build

```bash
npm run build
npm test
npm run test:smoke
```

The browser smoke tests use an installed Playwright Chromium headless shell. Set `PLAYWRIGHT_HEADLESS_SHELL` to its executable path if needed. The test command does not download Chrome for Testing.

## Deploy to Hetzner

The public demo is prepared for `https://dex-pool-explorer.codigoai.dev`. Cloudflare Tunnel receives public traffic, Caddy routes the hostname on loopback port 5100, and a dedicated systemd service runs the React and ASP.NET Core app on loopback port 5202. The starter provides Azure SQL integration. This deployment needs no database, and the hosted collector stays off.

### Package the app

From a reviewed checkout, with Node and the .NET SDK installed:

```sh
mkdir -p .local/releases
./deploy/hetzner/package.sh "$PWD/.local/releases/dex-pool-explorer-linux-x64.tar.gz"
```

The archive is a self-contained Linux x64 build for the Ubuntu host. It includes the .NET binary, runtime manifests, and pre-rendered React output. The host needs neither a .NET SDK nor Node. Rebuild to ship .NET runtime updates.

### Install the service and route the hostname

1. Confirm that loopback port 5202 is available on the host. Create the unprivileged system account and group `preview-dex-pool-explorer`. Extract the release into a new root-owned directory under `/opt/codigoai/project-previews/dex-pool-explorer/releases/`. Point the sibling `current` symlink at that directory and preserve its previous target for rollback. Keep the release readable and executable by the service user.
2. Install [the systemd unit](deploy/hetzner/dex-pool-explorer.service) as `dex-pool-explorer.service`, reload systemd, and start the service. Store optional provider credentials in `/etc/codigoai/project-previews/dex-pool-explorer.env` with root-only access. Verify `http://127.0.0.1:5202/` and check the service log before exposing a route.
3. Add the DEX hostname block from CodigoAi’s `deploy/project-previews/Caddyfile` to the active Caddy configuration. Preserve every existing site and validate the full configuration before reloading. The DEX block is separate from the existing sites and binds to loopback.
4. In CodigoAi’s existing Cloudflare Tunnel, add a published application for `dex-pool-explorer.codigoai.dev` with service `http://127.0.0.1:5100`. Preserve the public hostname in the forwarded Host header. Keep the origin ports private. Ensure cache rules bypass `/api/*` on this hostname. [Cloudflare origin settings](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/configure-tunnels/origin-parameters/#httphostheader)
5. Verify the public homepage, About, Privacy anchor, replay, and real 404. Compare GET and HEAD. Check canonicals, JSON-LD, sharing image, robots and sitemap against the public HTTPS hostname. Confirm the hosted collector is off and run the [proxy checks](#rate-limits-behind-the-proxy) on staging. Publish the CodigoAi project card and engineering note only after the app works through the tunnel.

For rollback, repoint `current` to the previous verified release and restart the DEX service. If the route itself fails, restore its previous Caddy and Tunnel settings.

## Rate limits behind the proxy

Caddy replaces `X-Forwarded-For` with the single visitor address supplied by Cloudflare Tunnel. The app’s opt-in forwarding mode trusts only the local Caddy peer and processes one hop before rate limiting. The localhost origin must stay private. The limits are 40 requests per minute per visitor IP, 120 per minute per running instance, and 12 concurrent API requests. Provider quotas are separate. [Cloudflare request headers](https://developers.cloudflare.com/fundamentals/reference/http-headers/#cf-connecting-ip) · [ASP.NET Core proxy guidance](https://learn.microsoft.com/en-us/aspnet/core/host-and-deploy/proxy-load-balancer?view=aspnetcore-10.0)

On staging, send API requests from two independent visitor IPs. The first client to exhaust its allowance should receive `429` with `Retry-After` while the second can still use the API. Confirm incoming forwarding headers cannot change a visitor’s allowance and access to the origin ports is restricted. Visitors sharing a public IP share its allowance.

## Troubleshooting

| Symptom | Check |
| --- | --- |
| Local page fails to start | Run `npm ci` and `npm run build` from the project root. Confirm the Node and .NET versions and check whether the listen port is already in use. |
| A release has no styles, scripts, or routes | Check that the release bundles `core/manifest.json`, the feature manifests, `dist/client/index.html`, and the Vite assets. |
| Publish reports duplicate manifests (`NETSDK1152`) | Run `cd -P .` before rebuilding to resolve symbolic links in the checkout path. |
| The service cannot start | Check `journalctl -u dex-pool-explorer`, the `current` symlink, executable permissions, and whether port 5202 is free. |
| The public canonical points to localhost | Check `SITE_URL` in the active systemd environment. Recheck the HTML and sitemap. |
| A provider shows no readings | Check its status and retry time. Replay and the real incident still open from the recorded data. |
| Background history is empty or interrupted | The local collector must be enabled and the .NET server must stay running. The app shows missed intervals in coverage. |
| F1 returns a quota error | Check the Web App’s quota metrics. A quota breach may stop requests until the quota resets. [Microsoft quota enforcement](https://learn.microsoft.com/en-us/azure/app-service/web-sites-monitor#quota-enforcement) |

## Finding a pool

Choose Ethereum, Base, or Solana, then pick a preset, search by symbol or pair (for example `SOL/USDC` on Solana), or paste a pool address. Ethereum and Base use `0x` addresses. Solana addresses are case-sensitive. Pair searches show the exchange and contract suffix so similarly named pools stay distinct. The app searches DEX Screener, with a GeckoTerminal fallback. It compares all three feeds on the exact selected address and leaves unavailable readings blank. On selection, the chart keeps its layout while the new pool loads and uses saved readings for that pool when available.

## Comparing networks

Open **Compare networks** to compare Ethereum WETH/USDC and Base WETH/USDC by default. Each side can use a preset or search for a different pool. The pool cards show the full contract or mint address of each token with a link to its network explorer. The app verifies both tokens using known mainnet addresses and distinguishes a verified pair, a ticker collision, and an unverified match. Gap charts and comparison exports require a verified pair. Single pool remains available for other contracts.

The local address list covers WETH and LINK on Ethereum and Base, USDC and EURC on Ethereum, Base, and Solana, and the original wrapped SOL mint on Solana. [Uniswap WETH registry](https://github.com/Uniswap/sdks/blob/main/sdks/sdk-core/src/entities/weth9.ts), [Base contracts](https://docs.base.org/specifications/reference/base-contracts), [Chainlink contracts](https://docs.chain.link/resources/link-token-contracts), [Circle USDC addresses](https://developers.circle.com/stablecoins/usdc-contract-addresses), [Circle EURC addresses](https://developers.circle.com/stablecoins/eurc-contract-addresses), [Solana token mints](https://solana.com/developers/docs/tokens/basics/sync-native)

The comparison shows each provider's price, liquidity, or 24-hour volume in two columns. The animated gap chart shows right minus left in USD and as a percentage of the left reading. A missing reading leaves both gaps blank, and a zero left reading leaves the percentage blank. The app accepts inverted pair order and uses the same token for both USD prices.

Use the explorer navigation to switch between **Single pool**, **Compare networks**, and **Replay**. Each live view keeps its selected pools and metric. On wider screens, the provider readings and current gap appear side by side. Open **Change pools** to adjust the networks, expand **Token contracts** to check addresses, or use the links above the readings to jump to the current gap or Gap History. If the two networks have different pairs selected, choose a preset or search for a matching pool to open the comparison.

Gap History records the paired readings on entry and every 60 seconds while the comparison is visible. It keeps up to 120 snapshots per ordered pair of pools in the current browser. Switch between dollar and percentage gaps, then click the chart or use the slider to inspect a capture. Select the marked point or **Inspect widest gap** to see when the largest gap occurred, which provider reported it, and its values on both networks. The peak is based on the absolute size of the selected unit, and the details preserve the direction of the gap. Missing readings leave gaps in the series.

Under **Share or export**, use **Copy comparison link** to reopen the exact two pool addresses, their networks and order, and the selected metric. The link loads current readings and any history saved in the receiving browser. A localhost link requires the local app to be running.

Use **Export current CSV** for the displayed comparison, or **Export snapshot CSV** after selecting a point in Gap History. The file records the capture time, selected metric, both pool addresses and network IDs, the four token addresses, and each provider's readings and fetch times in UTC. Dollar and percentage gaps use right minus left and the left reading as the baseline. Values use the precision available to the app. A percentage of `5` means 5%, and unavailable values are blank.

### Local collected history

Set `DEX_GAP_COLLECTOR_ENABLED=true` in the ignored `.env` and restart the local app. The optional **Gap Collector** feature records the curated 0.30% Uniswap v3 WETH/USDC pools on Ethereum and Base at startup and once per five-minute UTC interval while the .NET server is running. It shares the live comparison’s provider cache and cooldowns. The browser can be closed. Stopping the server or putting the machine to sleep interrupts collection.

In **Compare Networks**, select those two pools and choose **Collected history**. Switch between **24 hours** and **7 days** to review WETH price gaps, usable paired readings, and how many comparable captures crossed an absolute gap of 0.1%. The collector starts with an empty history. Missing readings and missed intervals stay blank, including time before the collector was first enabled.

Records persist in `.local/gap-collector/` and are pruned on collection after seven days. The directory is ignored by Git. The read-only history endpoint serves local records while the worker is off, and requires no Azure database.

### Disagreement inbox

Open **Disagreement inbox** from the curated Ethereum/Base comparison. The local server flags one event when the same provider reports an absolute WETH price gap **above 0.1%** for **three consecutive five-minute intervals** with usable prices on both networks. A missed interval, unavailable or stale reading, or gap at or below 0.1% resets that provider's streak. A continuous streak generates one event.

The inbox checks the collector's saved snapshots in the background. It evaluates retained captures when it first starts and keeps the most recent 100 events and its progress in the ignored `.local/disagreement-inbox-v1.json` file. **Open exact gap report** preserves the triggering snapshot and provider fetch times. The worker archives the last swap within the five minutes ending at the trigger for each pool, with the block time, realized price in USDC per WETH, and transaction link. The inbox shows how far each swap was from the trigger and reports missing or unavailable evidence. The portfolio replay uses three real historical GeckoTerminal candle closes and receipt-verified swaps so it works without the live collector.

Expand **Incident timeline** to see the three qualifying captures, the largest absolute percentage gap, and the first subsequent usable capture within 0.1%, if observed. Provider readings (USD per WETH) and on-chain execution prices (USDC per WETH) share one UTC timeline. Live rows show the exact capture and available per-network fetch timestamps. Swap rows show the exact block timestamp and its distance from the trigger, with transaction links. The timeline marks the outcome unknown if an interval or usable reading is missing. The portfolio replay uses the actual GeckoTerminal candle close times through resolution.

On the landing page, **Replay a historical price gap** opens the portfolio incident timeline. From there, **Compare these pools live** opens the same two pool addresses with the price metric.

**Collection coverage** counts completed five-minute slots over 24 hours or seven days. It shows missing slots, usable paired prices per provider, unusable pairs among saved captures, and retained incidents triggered during the window. Filter the inbox by provider or outcome. If a refresh fails, the UI retains the last loaded data and offers **Retry inbox**.

The collector and inbox store data under `.local` by default. Override the directory with `DEX_LOCAL_DATA_DIRECTORY` for an isolated local run. If the inbox archive is unreadable, the monitor preserves its original bytes in a `.unreadable` backup and rebuilds events from the retained captures it can still read.

See the [portfolio engineering case study](docs/dex-pool-explorer-case-study.md) for a walkthrough of the real incident and the design trade-offs.

### Gap reports and case study

In **Gap History**, choose a snapshot, select **Inspect this gap**, then select **Open shareable gap report** when the evidence check finishes. Use **Copy report link** to share the report, or **Show full precision** to see unrounded values and fetch timestamps. The link carries the captured values and any market evidence or unavailability recorded during inspection. Opening it does not fetch providers or require the sender’s browser history. The deployed app must be reachable at the link’s host, so localhost links only work locally.

**Read the WETH / USDC case study** on the landing page opens a real Ethereum and Base capture from 20 December 2026. It includes all three provider readings, the previous completed UTC hour’s candles, the closest swaps returned by GeckoTerminal for the capture hour, and public-RPC swap records with transaction links. The case separates USD readings from on-chain USDC-per-WETH swap prices. **Compare these pools live** reopens the two pool addresses and the captured metric.

Open **Replay**, expand **Open a CSV or load the sample** if needed, and select an exported CSV to see its archived readings, timestamps, provider statuses, and gaps. Replay uses the values in the file at their exported precision, including any stale values or missing readings. It works with older exports that omit token addresses. The browser reads the file locally, and Replay makes no provider requests.

Click **Try a sample comparison** on the landing page to open Replay with the sample loaded. Use **Compare these pools live** from the sample header or **Open live comparison** below the gap chart to go straight to live readings for the same pools and price metric. Use **Load a sample comparison** from Replay to open the sample again. The sample uses illustrative Ethereum and Base WETH/USDC readings. The sample includes a stale DexPaprika Base reading, its original timestamp, and a blank gap for that provider. It also shows a real Base WETH/USDC swap recorded separately, including its price, UTC block time, block number, and BaseScan link. The swap details render locally. Opening BaseScan requires an internet connection. Select **See cross-network gap history** to explore 24 illustrative Ethereum and Base WETH/USDC price snapshots. The chart and **Inspect widest gap** show the peak capture’s UTC time, provider, both network readings, and the dollar and percentage gaps. The sample loads immediately without provider requests or writes to live history. With Provider Reliability enabled, the same Base snapshots also appear in the provider disagreement charts. Select the marked peak or **Inspect largest disagreement** to see which two providers set the spread and how far apart they were.

When a provider is unreachable or temporarily unavailable, the app retries that feed after 5 seconds, then waits 10, 20, 40, and up to 60 seconds after consecutive failures. Rate-limited feeds honor the provider's retry time across both pool views, with a one-minute wait when the provider gives no time. Exhausted DexPaprika credits and rejected provider access pause automatic attempts. **Check again** lets you recheck after credits refill or access is fixed. Other providers keep updating, and automatic retries pause when the tab is hidden. The last successful value stays visible with its original fetch time when available, and current CSV exports include the failure reason and mark that value as stale. Gaps and chart history use successful readings.

## Trade evidence

In Single Pool or Compare Networks, click **View trade evidence**. In Compare Networks, select a network to inspect its pool. The price and volume charts compare GeckoTerminal and DexPaprika across the last 24 completed UTC hours. Both providers use the same selected token for the USD close price. **Inspect hour** shows each provider's USD close and pool volume for the same hour. Missing candles are left blank.

Charts play their entrance when first visible. The page remembers each chart selection while switching tabs, reopening panels, and refreshing readings. A new selection can animate once, and reloading the page starts a new visit. Reduced-motion preferences skip entrances.

Recent swaps come from GeckoTerminal and include links to the network's block explorer. Buy and sell refer to the first token in the displayed pair. Evidence loads on demand and is refreshed by request, with a one-minute cache. DexPaprika uses the optional local API key above. Keyless access can omit the earliest hour because the provider limits the lookback to 24 hours.

The curated Ethereum and Base Uniswap v3 WETH/USDC pools also show **On-chain swap** evidence. The backend reads the pool’s latest swap event within 512 blocks using public RPCs, divides the swapped USDC amount by the swapped WETH amount, and uses the block’s UTC timestamp. The price is in USDC per WETH. The lookup is read-only, needs no wallet or RPC account, and runs independently of the chart providers.

## Optional comparison features

- **Gap Inspection** adds **Inspect this gap** to Gap History. It shows the selected snapshot’s provider fetch times, provider values, and USD gap. It requests market candles for that UTC hour and the closest available swap from GeckoTerminal’s recent trades. Each pool’s evidence can be unavailable independently. Inspection covers seven recent days, subject to provider history and quota limits.
- **Provider Reliability** adds the **Provider disagreement** charts in Single Pool. They use the existing saved snapshots to show the USD or percentage gap between the highest and lowest reported price and how often the spread meets a selected threshold. The rate chart uses a rolling window of ten captures and only counts captures with usable prices from all three providers. Select the marked peak or **Inspect largest disagreement** to see the highest and lowest reporting providers, their prices, and the difference. It also summarizes observations for the default Ethereum and Base WETH/USDC pools. It keeps the latest observation per five-minute interval in this browser for seven days, reports usable, stale, and rate-limited readings, and counts comparable price gaps of at least 0.1%. It uses normal comparison refreshes and adds no polling.

- **Replay** owns the CSV importer, the recorded sample, the Replay tab, and the landing-page **Try a sample comparison** button. It can replay the recorded swap with Trade Evidence disabled.
- **Trade Evidence** owns the live market evidence panel and on-chain swap lookup. Gap Inspection uses the shared market-data readers and remains available with Trade Evidence disabled.

Each feature is enabled through its own manifest under `features/`. Rebuild and restart after changing a manifest. Core pool search, comparisons, and CSV export work with these features disabled.

The backend shares one request budget per market data provider across search, live reads, and evidence. It coalesces identical requests, preserves upstream fetch times when reusing short-lived responses, and honors provider cooldowns across routes. These budgets apply to each running app instance. GeckoTerminal has a local ceiling of 10 requests per rolling minute, in line with its [public API documentation](https://api.geckoterminal.com/docs/index.html).

## Browser smoke tests

Run `npm run build` then `npm run test:smoke`. The smoke tests start an isolated local server, use only a headless Chromium shell, and substitute deterministic API responses. They cover one-click Replay during a complete outage, a single rate-limited feed alongside working feeds, the Trade Evidence chart and on-chain routes, and disagreement calculations with stale captures excluded. The test command never downloads a browser. Set `PLAYWRIGHT_HEADLESS_SHELL` to an existing shell executable if your installed shell is in a custom location.

## How the comparison works

- The ASP.NET API accepts preset IDs from `core/pools.json` and validated addresses for the selected network. It fetches each public source in parallel after resolving the pool. Responses are cached for 25 seconds per network and pool.
- The app fetches on entry and every 60 seconds while the tab is visible. The History view starts after two snapshots and keeps up to 120 snapshots per pool in the current browser.
- Price and swap direction refer to the first token shown for the selected pair, regardless of provider token order. When a feed supplies only the other token's USD price, the app uses that feed's own exchange ratio to express it in the selected token. Liquidity and 24-hour volume are the source's pool-level reported values. Fetch timestamps indicate when the app received the feed, and do not indicate when the feed indexed the underlying events.
- An unavailable source is shown separately. Missing values are excluded from the spread, and history uses collected data without backfilling.
- DEXTools requires an API key to verify comparable pool fields on its free tier. The local demo uses the three verified sources.

The starter's Azure SQL integration is available for future persistence. This version does not write to Azure SQL.

## License

MIT. See [LICENSE](LICENSE).
