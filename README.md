# Solana Radar

Mobile-first radar for early-running Solana memecoins. Built for iPhone Safari: dark theme, safe areas, installable PWA, live feed, Radar Score, safety checks, and a Status screen.

The app is a single Next.js service. It fetches public APIs on the server, caches responses, and serves a PWA. Optional `HELIUS_API_KEY` / `BIRDEYE_API_KEY` unlock richer holder data. The radar works fully without those keys.

## Features

- Live feed of new and trending Solana tokens (pump.fun, PumpSwap, Raydium, Meteora)
- Per-token signals: age, market cap/FDV, liquidity, volume 5m/1h/6h/24h, volume acceleration, buys vs sells, price change, tx count, paid boosts
- Trader-vs-bot **heuristics** (clearly labeled): tx vs volume, buy/sell symmetry, unique traders when available
- Safety: mint/freeze authority, top-10 concentration, LP lock/burn, creator flags
- Radar Score 0–100 with tags, sorted feed, filters (market cap, age, min liquidity, hide unsafe)
- Token detail: stats, DexScreener chart, socials, copy CA, links to DexScreener, [fomo](https://fomo.family), Solscan
- Logos for every coin, proxied and cached
- Per-module telemetry, `/api/health`, `/api/metrics`, in-app Status page

Later phases (architecture is ready, not built): Telegram/push alerts, smart-money watchlist, X social signals.

## Data sources and precedence

All sources below are free and keyless unless noted. Each fetcher is a telemetry module.

| Source | What it provides | Used for |
| --- | --- | --- |
| **DexScreener** | Pair price, MC/FDV, liquidity, txns, volume, price change, boosts, `info.imageUrl`, websites/socials, profiles | Primary market tape and paid boosts |
| **GeckoTerminal** | New/trending pools, 5m–24h volume and unique traders, token `image_url`, `/tokens/{mint}/info` (description, socials, holders, mint/freeze, developer, launchpad) | Discovery, m5 volume fill, logos, holder distribution |
| **Jupiter Tokens v2** (`lite-api.jup.ag`) | Icon, launchpad, graduation, holder count, audit (mint/freeze/top holders/dev), organic score, 5m–24h stats | Discovery (`/recent`, `/toptraded`), logos, launch platform, audit fallback |
| **RugCheck** | Summary + full report: authorities, top holders, LP locked %, risks, creator, holder count | Safety checks |
| **pump.fun frontend** | Currently-live coins: image, socials, ATH, creator, graduation | Discovery + ATH / bonding hints |
| **Carbium** | Metaplex URI, logo URL, mint/freeze, description | Logo/metadata fallback |
| **Metaplex URI JSON** | Off-chain metadata `image`, description, external URL | Logo/metadata fallback |
| **Helius** (optional key) | Parsed mint account + largest holders | Richer safety when `HELIUS_API_KEY` is set |
| **Birdeye** (optional key) | Token overview holder count / MC / liquidity | Fill gaps when `BIRDEYE_API_KEY` is set |

### Merge precedence

When several sources have the same field, the first available value wins:

1. **Market tape:** DexScreener → GeckoTerminal → Jupiter
2. **Logo:** GeckoTerminal `image_url` → DexScreener `info.imageUrl` → Jupiter `icon` → pump.fun `image_uri` → Carbium/Metaplex → generated placeholder
3. **Description / socials:** DexScreener profile → GeckoTerminal info → Jupiter → pump.fun → Carbium/Metaplex
4. **Holders / top-10:** RugCheck → GeckoTerminal info → Jupiter audit → Helius (if keyed) → Birdeye holder count
5. **Mint/freeze:** RugCheck → GeckoTerminal → Jupiter audit → Carbium → Helius
6. **Creator:** RugCheck → Jupiter `dev` → GeckoTerminal developer → pump.fun
7. **Launch platform:** Jupiter `launchpad` → RugCheck → DEX id
8. **ATH / bonding:** pump.fun ATH and graduation; GeckoTerminal `launchpad_details.graduation_percentage` when present

Logos are served from `/api/logo/{mint}` so iPhone Safari hits this origin, not a dozen CDNs. Successful images are cached ~30 minutes; missing logos get a generated SVG placeholder.

### Limits

- GeckoTerminal public API is about **10 requests/minute**. The feed rotates endpoints and caches ~30s.
- Jupiter keyless limit is about **0.5 req/s**. Lookups are batched (up to 50–100 mints).
- DexScreener: 60/min for profile/boost lists, 300/min for token/pair lookups.
- RugCheck free tier is cached reports, a few requests per second. The feed scores first, then hydrates safety for the top names.
- pump.fun and Carbium are unofficial/best-effort. Failures degrade; they do not take the feed down.
- Heuristics are **not** wallet forensics. Treat “bot-like” / “wash-like” as tape patterns only.

## Telemetry

Every module records last success/failure, error count, last error, latency, rate-limit hits, cache hit rate, and items processed.

- Structured JSON logs on stdout (`module`, `event`, `latencyMs`, …) for Northflank’s log viewer
- `GET /api/health` — overall + per-module status. Returns **200** when the process is up (`ok` or `degraded`) and **503** only if core sources are down and the feed is empty. Point the Northflank health check here.
- `GET /api/metrics` — Prometheus text format
- In-app **Status** tab — green / yellow / red per module
- Feed shows a subtle banner when a data source is degraded

Modules: `dexscreener`, `geckoterminal`, `jupiter`, `rugcheck`, `pumpfun`, `carbium`, `metaplex`, `helius`, `birdeye`, `logos`, `scoring`, `feed`, `api.*`.

## Run locally

```bash
cp .env.example .env.local
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000). Production:

```bash
npm run build
PORT=3000 npm start
```

## Docker

```bash
docker build -t solana-radar .
docker run --rm -p 3000:3000 -e PORT=3000 solana-radar
```

The container listens on `$PORT` (default 3000).

## Deploy on Northflank

1. Push this repository to GitHub.
2. In Northflank, create a **Combined service** (or a regular service) from the GitHub repo.
3. Build option: **Dockerfile** (path `/Dockerfile`).
4. Set the service port to **3000** (or whatever you put in `PORT`) and mark it public HTTP.
5. Environment variables:
   - `PORT=3000` (Northflank usually injects `PORT` automatically)
   - `NODE_ENV=production`
   - `FEED_REFRESH_MS=25000`
   - optional `HELIUS_API_KEY`
   - optional `BIRDEYE_API_KEY`
6. Health check: HTTP path **`/api/health`**, port 3000. The endpoint stays 200 while the app is serving, even if one upstream is degraded.
7. Deploy. Open the public URL on iPhone Safari → Share → **Add to Home Screen**.

Logs are JSON lines with a `module` field, so a failing fetcher is obvious in Northflank’s log viewer. Use `/api/metrics` if you scrape Prometheus.

## Environment

See [`.env.example`](.env.example).

## Disclaimer

Solana Radar is a research display, not financial advice. Scores, heuristics, and safety flags can be wrong or stale. Always verify on-chain before trading.
