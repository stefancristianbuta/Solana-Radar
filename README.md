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
- Paper trading on `/paper`: three virtual strategies buy and sell radar coins with simulated SOL only.
- Logos for every coin, proxied and cached
- Per-module telemetry, `/api/health`, `/api/metrics`, in-app Status page

- Persistent coin history and a Track record page, plus `/api/track-record` JSON with `limit`, `offset`, `since`, and `format=csv`
- Detection snapshots store score inputs, flags, and rug risk for later backtests (`node scripts/backtest.mjs coins.csv`)
- Optional Telegram alerts with one-tap contract copy, rug reasons in the message, a low-rug or soft-medium gate, a default cap of 6 alerts per hour across every alert type, a startup grace period, and a peaked-and-fading exit alert
- Manipulation badges, smart-money flags, Helius live pump.fun detection
- Saved filters, quick-buy links, optional X mention counts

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
| `JUPITER_REFERRAL` `AXIOM_REFERRAL` `PHOTON_REFERRAL` `GMGN_REFERRAL` | Optional referral query params on buy links |
| `QUALITY_*` | Quality-gate thresholds listed in `.env.example` |
| `PAPER_TRADING_ENABLED` | Paper-trading kill switch. Default on |
| `PAPER_TELEGRAM_ENABLED` | Telegram notices for paper buys, sells, and the daily summary. Default on |
| `PAPER_STARTING_SOL` | Virtual balance per strategy. Default 10 |
| `PAPER_POSITION_SOL` | Virtual SOL spent per entry for Safe, Safe 65, Momentum, Survivor, and Organic. Default 1 |
| `PAPER_BASELINE_POSITION_SOL` | Virtual SOL spent per Baseline entry. Default 1 |
| `PAPER_DESK_SIZE_PCT` | Desk entry size as a percentage of current book equity. Default 10 |
| `PAPER_MAX_OPEN` | Max open positions per strategy. Default 4 |
| `PAPER_BASELINE_MAX_OPEN` | Max open Baseline positions. Default 8 |
| `PAPER_COOLDOWN_MS` | Minimum gap between buys in one strategy. Default 90000 |
| `PAPER_STOP_LOSS_PCT` | Stop-loss from entry. Default 20 |
| `PAPER_TAKE_PROFIT_X` | First ladder rung. Default 2. Sells enough to recover cost |
| `PAPER_LADDER_4X` `PAPER_LADDER_8X` | Later ladder rungs. Defaults 4 and 8 |
| `PAPER_TRAIL_PCT` | Trailing stop on the remainder after the first rung. Default 25 |
| `PAPER_LIQ_DRAIN_PCT` | Exit if liquidity falls this far from its peak since entry. Default 28 |
| `PAPER_EARLY_HOLD_H` | Time stop for coins under 6h old. Default 4 |
| `PAPER_SURVIVOR_HOLD_H` | Time stop for the Survivor book. Default 24 |
| `PAPER_FEE_BPS` | Optional per-side fee override. Unset uses 1.5% per side at liquidity >= $50k and 3% below that |
| `PAPER_ENTRY_DELAY_BPS` | Simulated entry delay penalty. Default 40 |
| `PAPER_SAFE_MAX_TOP10` | Safe book max top-10 holder percent. Default 25 |
| `PAPER_RESET_TOKEN` | Required secret for `POST /api/paper/reset` |

The Status screen shows each of these as configured or not configured.

## Paper trading

Paper mode is on by default and uses virtual SOL only. It does not create a wallet, hold a key, sign, or call a swap API. `src/lib/paper/executor.ts` is the seam for a later live executor.

Each feed refresh, after safety enrichment, the paper tick reuses the prices already on those tokens. The only extra market call is a cached SOL/USD quote, at most once every 5 minutes, so position size can be converted from SOL. The tick is not awaited by the feed loop.

Default books, each starting at 10 SOL:

- **Baseline:** control. Buys coins that only pass the hard red-flag filter, at 1 SOL, so the other books can be compared with a loose control. Anti-rug gates, the pre-entry RugCheck refresh, and the 15% flash exits do not apply to Baseline.
- **Safe:** organic score at least 70, rug risk low or medium, liquidity at least $10k, top 10 holders under 25%.
- **Safe 65:** same rules as Safe, with organic score at least 65. Own 10 SOL balance.
- **Momentum:** age between 8 minutes and 6 hours, buy share at least 80%, h1 volume at least 60% of market cap, and m5 volume at least 3x the hour's average 5-minute volume. The 8-minute floor skips the first green candle. Missing window data is `no_momentum_data`. Data that is present but below those thresholds is `momentum_below_threshold`.
- **Survivor:** delayed entry. Age at least 6 hours, still showing liquidity and volume, score at least 60.
- **Organic:** real-trader tape, not bot-like or wash-like, rug risk low or medium. High risk and hard red flags stay excluded.
- **Desk:** pump.fun coins aged 10-60 minutes. A coin is pump.fun only when `launchPlatform` is `pump.fun` or the mint ends in `pump`. PumpSwap is not treated as pump.fun. Kill rules: mint/freeze on, honeypot, holders under 50, dev hold over 10%, top 10 over 40% (falls back to raw top-10 when the bonding curve cannot be excluded), Jupiter serial-launcher flags, RugCheck creator-history or insider proxies, and the burned-dev list. Missing dev hold, top 10, holders, or the RugCheck report rejects with `missing_dev_hold`, `missing_top10`, `missing_holders`, or `missing_rug_report`. Unavailable prior-rug, bundle, or sniper fields are still counted as `unavailable_field_ignored` and do not kill. Size is 1 SOL, max 3 open. Stop-loss is -25%, half sold at 2x, the rest trails 30% off the high, and anything held over 2 hours is sold.

Anti-rug gates apply to every book except Baseline: `burned_dev`, `jupiter_sus` (`audit.isSus`), `rugcheck_danger` (LP unlocked, single holder ownership, top 10 high ownership, high ownership, low liquidity), `lp_unlocked` (non-pump.fun AMM with LP locked null or under 80%), `dev_hold` (creator balance over 10%), `top_holder_concentration` (top 10 over 45%, Desk over 40%, or top 1 over 25%, after excluding PumpSwap/AMM pool accounts and the pump.fun bonding curve), and `thin_liquidity_ratio` (liquidity/mcap under 0.04). A RugCheck risk counts only when its level is `danger`. `graphInsidersDetected` is recorded on positions and telemetry and is not a gate. Baseline never hydrates or mutates the shared feed token. A rug, flash-crash, or fast-liquidity-drain exit from any book records the creator on the burned-dev list. Just before a non-Baseline buy, the engine refreshes the RugCheck report (90s bounded LRU) and current liquidity. Open non-Baseline positions keep a 30s ring buffer and exit `flash_crash` or `fast_liquidity_drain` if price or liquidity falls 15% inside 10-30s. New positions and trades store `strategy_version` (`antirug_v1` plus the deploy timestamp) so stats can split before and after. Stop-loss thresholds are unchanged.

Hard red flags are a pulled or empty pool, live mint or freeze authority, and dev-mint flags. A book will not re-enter a mint it already traded. Missing price, liquidity, age, RugCheck, or authority data is a `missing_data` rejection for every book. After a stop-loss, that book waits 30 minutes before another buy. If a book is down 30% from its equity at 08:00 Europe/Vienna, it takes no new buys until the next session. Both brakes are configurable.

Costs are part of the fill: about 3% round trip when liquidity is at least $50k and about 6% below that, plus slippage from position size versus pool liquidity, plus a 0.4% entry-delay penalty. The ladder is fixed before the buy: at 2x sell enough to recover cost, at 4x and 8x sell half of what remains, and trail the rest 25% off the peak. Stop-loss is -20% (`PAPER_STOP_LOSS_PCT`). If liquidity falls 28% from its peak since entry, the rest is sold. Time stop is 4 hours for coins entered under 6 hours old, and 24 hours for Survivor. A rug, a dead pool, a stale quote, or an absurd price is booked at zero, never at the last printed price.

Paper Telegram fills from the same tick are batched into one message, still under `PAPER_TELEGRAM_MAX_PER_HOUR`. `/paper` is a compact positions terminal: total balance, today and all-time PnL, open count, and the control pill sit in the header. Book chips filter All, Baseline, Safe, Safe 65, Momentum, Survivor, Organic, and Desk. Positions and History are the main tabs. Per-book win rate, profit factor, drawdown, edge vs Baseline, rejection reasons, and the why-no-trades hint live in the collapsible Stats section. The page refreshes every 5 seconds. The header has a Start/Stop toggle and a Reset button. Reset asks for an in-page Confirm tap within 5 seconds, archives the current books, and restarts all 7 books at 10 SOL without changing Running or Stopped. Reset can run at most once per 60 seconds. The header has one Start/Stop toggle. Stop takes effect immediately, blocks new entries, and leaves open positions on their normal exits. Start resumes entries. The owner Telegram chat can send `/stop`, `/start` or `/resume`, `/pause` as an alias of `/stop`, and `/paper`. Control state is stored in the database. `PAPER_TRADING_ENABLED=0` still overrides it. Open paper positions are repriced about every second (`PAPER_REPRICE_MS`, minimum 1000) with one batched DexScreener call and a Jupiter fallback. Exits are checked on each fresh quote. `/paper` receives those marks over Server-Sent Events, and falls back to 1 second polling. If DexScreener use is high or a 429 arrives, repricing backs off to 2 seconds and the page shows the actual interval. Only the instance that holds the paper writer lease may tick, reprice, notify, or run the reset. On this deploy, the lease holder runs reset v2 once (`paper_reset_version` 2), archives the current paper books under `paper_archive_v2` without touching `paper_archive_v1`, starts all 7 books again at 10 SOL with no history, and sets control to Running. Later startups do not change control state. `/paper` shows the reset time. Radar track record, feed, alerts, and scanner data are left unchanged. Radar track record, feed, alerts, and scanner data are left unchanged. Paper telemetry is on `/api/status`, the Status screen, and `/api/metrics`. Each book reports last-tick candidates, entries, rejection reasons, exits, and `unavailable_field_ignored` counts grouped by field. Counters are labeled since boot or all time. All-time counts are stored in the database. The paper module is marked degraded when ticks fall behind, an open position is priced on stale data, or a database write fails. The why-no-trades hint uses the book's last entry from the database and appears only after a quiet period (`PAPER_HINT_AFTER_MS`, default 10 minutes).

Read Stats on `/paper` for each book against Baseline. Losses are shown in red. `/api/paper` returns the same JSON. `/api/paper?format=csv` exports trades. Public studies found most memecoin strategies lose after costs, so a book that is merely less red than Baseline is not a proven edge.

Reset with `POST /api/paper/reset` and header `x-paper-reset: $PAPER_RESET_TOKEN`. The endpoint stays closed until that env var is set. Set `PAPER_TRADING_ENABLED=0` to stop new ticks without deleting the book.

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
