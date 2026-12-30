# Solana Radar

Mobile-first radar for early-running Solana memecoins. Built for iPhone Safari: dark theme, safe areas, installable PWA, live feed, Radar Score, safety checks, and a Status screen.

The app is a single Next.js service. It fetches public APIs on the server, caches responses, and serves a PWA. Optional `HELIUS_API_KEY` / `BIRDEYE_API_KEY` unlock richer holder data. The radar works fully without those keys.

## Features

- Live feed of new and trending Solana tokens (pump.fun, PumpSwap, Raydium, Meteora)
- Per-token signals: age, market cap/FDV, liquidity, volume 5m/1h/6h/24h, volume acceleration, buys vs sells, price change, tx count, paid boosts
- Trader-vs-bot **heuristics** (clearly labeled): tx vs volume, buy/sell symmetry, unique traders when available
- Safety: mint/freeze authority, top-10 concentration, LP lock/burn, creator flags
- Dead/inactive quality gate before scoring (min MC/liquidity, recent trades, collapse/rug/stalled-curve checks) with hysteresis
- Organic Score 0–100 with a visible breakdown, plus a separate Rug Risk of low / med / high
- Early focus: coins above $2M market cap or older than 7 days stay out of the feed, alerts, and new track-record rows
- Token detail: stats, DexScreener chart, socials, copy CA, links to DexScreener, [fomo](https://fomo.family), Solscan
- Manual scan (`/api/scan?ca=`) accepts a mint or a DexScreener, GeckoTerminal, Birdeye, pump.fun, or Solscan link. Pair and pool addresses resolve to the base token mint. Repeat scans hit a 60s cache.
- Logos for every coin, proxied and cached
- Per-module telemetry, `/api/health`, `/api/metrics`, in-app Status page

- Persistent coin history and a Track record page, plus `/api/track-record` JSON with `limit`, `offset`, `since`, and `format=csv`
- Detection snapshots store score inputs, flags, and rug risk for later backtests (`node scripts/backtest.mjs coins.csv`)
- Optional Telegram alerts with one-tap contract copy, rug reasons in the message, a low-rug or soft-medium gate, a default cap of 6 alerts per hour across every alert type, a startup grace period, and a peaked-and-fading exit alert
- Manipulation badges, smart-money flags, Helius live pump.fun detection
- Watchlist, optional iPhone Web Push, saved filters, quick-buy links, optional X mention counts

## Environment

Every feature below is optional. With no extra env vars the radar still runs, stores history in SQLite, and hides keyed features.

| Variable | Purpose |
| --- | --- |
| `PORT` | Listen port, default 3000 |
| `FEED_REFRESH_MS` | Background feed interval |
| `DATABASE_URL` | Postgres URL. Northflank can inject this from the Postgres addon |
| `PGHOST` `PGUSER` `PGPASSWORD` `PGDATABASE` `PGPORT` | Alternate Postgres settings if `DATABASE_URL` is unset |
| `SQLITE_PATH` | SQLite file path when Postgres is unset. Default `./data/radar.sqlite` |
| `HELIUS_API_KEY` | Holder checks, smarter wallet lookups, pump.fun websocket detection |
| `BIRDEYE_API_KEY` | Extra market/holder fill |
| `TELEGRAM_BOT_TOKEN` | Telegram bot token |
| `TELEGRAM_CHAT_ID` | Chat or channel id |
| `TELEGRAM_MIN_SCORE` | Minimum organic score for a low-rug alert. Default 70 |
| `TELEGRAM_MED_MIN_SCORE` | Minimum organic score for a soft medium-rug alert. Default 75 |
| `TELEGRAM_ALLOW_SOFT_MED` | Allow medium-rug alerts when every reason is soft. Default on |
| `TELEGRAM_MAX_PER_HOUR` | Hard cap on all Telegram alerts, new and exit. Default 6 |
| `TELEGRAM_MAX_AGE_H` | Do not send new-coin alerts for coins older than this. Default 6 |
| `TELEGRAM_EXIT_WINDOW_H` | Exit alerts only for coins alerted within this window. Default 6 |
| `TELEGRAM_STARTUP_GRACE_MS` | Suppress Telegram alerts after process start. Default 120000 |
| `EARLY_MAX_MCAP` | Exclude coins above this market cap. Default 2000000 |
| `EARLY_MAX_AGE_MS` | Exclude coins older than this. Default 604800000 (7 days) |
| `RUG_HIGH_MIN_LIQ` `RUG_MED_LIQ` `RUG_HIGH_TOP10` `RUG_MED_TOP10` `RUG_HIGH_RISK_SCORE` | Rug-risk thresholds |
| `PUBLIC_APP_URL` | Public origin for the Radar button in Telegram alerts |
| `SMART_MONEY_WALLETS` | Comma-separated wallet addresses |
| `X_BEARER_TOKEN` | X API bearer token for recent mention counts |
| `VAPID_PUBLIC_KEY` `VAPID_PRIVATE_KEY` | Web Push keys. Generated and saved in the DB if unset |
| `JUPITER_REFERRAL` `AXIOM_REFERRAL` `PHOTON_REFERRAL` `GMGN_REFERRAL` | Optional referral query params on buy links |
| `QUALITY_*` | Quality-gate thresholds listed in `.env.example` |

The Status screen shows each of these as configured or not configured.

Migrations run automatically on startup. SQLite data lives on disk and survives process restarts, but a Northflank container filesystem is ephemeral unless a volume is attached. Link Postgres for history that must survive redeploys.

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
2. **Logo:** DexScreener `info.imageUrl` → Jupiter `icon` → pump.fun `image_uri` → Carbium/Metaplex → RugCheck → GeckoTerminal `image_url` → generated placeholder
3. **Description / socials:** DexScreener profile → GeckoTerminal info → Jupiter → pump.fun → Carbium/Metaplex
4. **Holders / top-10:** RugCheck → GeckoTerminal info → Jupiter audit → Helius (if keyed) → Birdeye holder count
5. **Mint/freeze:** RugCheck → GeckoTerminal → Jupiter audit → Carbium → Helius
6. **Creator:** RugCheck → Jupiter `dev` → GeckoTerminal developer → pump.fun
7. **Launch platform:** Jupiter `launchpad` → RugCheck → DEX id
8. **ATH / bonding:** pump.fun ATH and graduation; GeckoTerminal `launchpad_details.graduation_percentage` when present

Logos are served from `/api/logo/{mint}` so iPhone Safari hits this origin, not a dozen CDNs. Successful images are fetched once, kept in a bounded memory LRU, and sent with long HTTP cache headers. Missing logos get a generated SVG placeholder. The client lazy-loads logos.

### Limits

- GeckoTerminal public API is about **10 requests/minute**. A central token-bucket queue stays under ~8/min, rotates endpoints, and caches 60s+ with stale-while-revalidate.
- Jupiter keyless limit is about **0.5 req/s**. Lookups are batched (up to 50–100 mints).
- DexScreener: 60/min for profile/boost lists, 300/min for token/pair lookups.
- RugCheck free tier is cached reports, a few requests per second. The feed scores first, then hydrates safety for the top names.
- pump.fun and Carbium are unofficial/best-effort. Failures degrade; they do not take the feed down.
- Heuristics are **not** wallet forensics. Treat “bot-like” / “wash-like” as tape patterns only.

## Quality gate

Before scoring, each candidate must pass a dead/inactive gate (override with env vars):

- Market cap/FDV ≥ `$12,000` (`QUALITY_MIN_MC`)
- Liquidity ≥ `$5,000` (`QUALITY_MIN_LIQ`)
- Recent activity: at least 2 trades and `$200` volume in 5m, or 10 trades in 1h with some 5m volume; 1h volume ≥ `$1,500` or 5m volume ≥ `$200`
- Not collapsed: 1h or 6h price change ≤ `-80%`, or market cap ≤ 20% of pump.fun ATH without a 1h recovery
- 1h volume not vanished after a busy day
- Not a rug: rugged flag, or liquidity down ≥ 70% and now below the min liquidity floor
- Stale pump.fun curve: older than 20 minutes, not graduated, no 5m buys, fewer than 3 buys in 1h

Coins already in the feed use slightly looser stay thresholds and are removed only after 2 consecutive failed refreshes. The Status screen shows how many tokens each filter dropped. The UI market-cap filter can still raise the floor further.

## Telemetry

Every module records last success/failure, error count, last error, latency, rate-limit hits, cache hit rate, and items processed.

- Structured JSON logs on stdout (`module`, `event`, `latencyMs`, …) for Northflank’s log viewer
- `GET /api/health` — overall + per-module status. Overall stays **ok** under normal load, including recovered 429s. It degrades only when the feed is stale/empty or core sources are truly down. Returns **200** when the process is up and **503** only if core sources are down and the feed is empty. Point the Northflank health check here.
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

The container listens on `$PORT` (default 3000). The service is sized for a small instance (about 256 MB RAM): JSON and logo caches are LRU-bounded.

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
7. Optional: link a Northflank Postgres addon so `DATABASE_URL` is set. Without it, history uses SQLite on the container disk.
8. Deploy. Open the public URL on iPhone Safari → Share → **Add to Home Screen**. Web Push on iPhone needs that installed PWA and iOS 16.4+.

Logs are JSON lines with a `module` field, so a failing fetcher is obvious in Northflank’s log viewer. Use `/api/metrics` if you scrape Prometheus.

## Environment

See [`.env.example`](.env.example).

## Disclaimer

Solana Radar is a research display, not financial advice. Scores, heuristics, and safety flags can be wrong or stale. Always verify on-chain before trading.
