import { isQuoteMint } from "./dex";
import { mergeToken } from "./merge";
import { fetchHelius } from "./sources/optional";
import { fetchCarbium } from "./sources/carbium";
import {
  fetchLatestProfiles,
  fetchTokenPairs,
  fetchTokens,
  type DsPair,
  type DsProfile,
} from "./sources/dexscreener";
import {
  fetchDexPools,
  fetchNewPools,
  fetchTokenInfo,
  fetchTokenPools,
  fetchTrending,
  type GtDiscovered,
} from "./sources/geckoterminal";
import { fetchRecent, fetchTokens as fetchJupTokens, fetchTopTraded, type JupToken } from "./sources/jupiter";
import { fetchCurrentlyLive, type PumpCoin } from "./sources/pumpfun";
import { fetchReport, type RugReport } from "./sources/rugcheck";
import { emptyQualityStats, evaluateQuality as evaluateQualityGate, loadThresholds, type QualityStats } from "./quality";
import { refreshScoreAndRisk } from "./rescore";
import { evaluateQuality } from "./quality";
import { telegramEligible } from "./rug";
import { startTelegramScanPoller } from "./telegramScan";
import { recordFeed } from "./history";
import { alertFeed, enrichTokens, notifyWatchers } from "./signals";
import { recordFailure, recordSuccess, snapshotAll, timed } from "./telemetry/registry";
import { log } from "./telemetry/log";
import type { FeedPayload, RadarToken, TokenDetailPayload } from "./types";

interface FeedState {
  tokens: RadarToken[];
  byMint: Map<string, RadarToken>;
  updatedAt: string | null;
  refreshing: boolean;
  discovered: number;
  started: boolean;
  timer: ReturnType<typeof setInterval> | null;
  gtTick: number;
  lastGood: RadarToken[];
  quality: QualityStats;
  hysteresis: Map<string, { inFeed: boolean; failStreak: number; lastLiq: number | null }>;
}

const g = globalThis as typeof globalThis & {
  __radarFeed?: FeedState;
  __radarDetailCache?: Map<string, { payload: TokenDetailPayload; expiresAt: number }>;
};

function state(): FeedState {
  if (!g.__radarFeed) {
    g.__radarFeed = {
      tokens: [],
      byMint: new Map(),
      updatedAt: null,
      refreshing: false,
      discovered: 0,
      started: false,
      timer: null,
      gtTick: 0,
      lastGood: [],
      quality: emptyQualityStats(),
      hysteresis: new Map(),
    };
  }
  return g.__radarFeed;
}

function detailCache(): Map<string, { payload: TokenDetailPayload; expiresAt: number }> {
  if (!g.__radarDetailCache) g.__radarDetailCache = new Map();
  return g.__radarDetailCache;
}

function indexProfiles(rows: DsProfile[]): Map<string, DsProfile> {
  const map = new Map<string, DsProfile>();
  for (const row of rows) map.set(row.tokenAddress, row);
  return map;
}

function chartUrl(pairAddress: string): string {
  return `https://dexscreener.com/solana/${pairAddress}?embed=1&theme=dark&trades=0&info=0&tabs=0&chartLeftToolbar=0&chartTheme=dark&chartStyle=1&chartType=usd&interval=15`;
}

async function discover(): Promise<{
  mints: string[];
  gtByMint: Map<string, GtDiscovered>;
  jupByMint: Map<string, JupToken>;
  pumpByMint: Map<string, PumpCoin>;
  profiles: Map<string, DsProfile>;
}> {
  const gtByMint = new Map<string, GtDiscovered>();
  const jupByMint = new Map<string, JupToken>();
  const pumpByMint = new Map<string, PumpCoin>();

  const thresholds = loadThresholds();
  const s = state();
  const tick = s.gtTick++ % 5;
  const pollRecent = tick === 0;

  const [profiles, jupRecent, jupHot, pumpLive] = await Promise.all([
    fetchLatestProfiles().catch(() => [] as DsProfile[]),
    pollRecent ? fetchRecent().catch(() => [] as JupToken[]) : Promise.resolve([] as JupToken[]),
    fetchTopTraded("1h").catch(() => [] as JupToken[]),
    fetchCurrentlyLive().catch(() => [] as PumpCoin[]),
  ]);

  const profileMap = indexProfiles(profiles);
  const buckets: string[][] = [[], [], [], []];

  for (const row of jupRecent) {
    if (!earlyCandidate(row.mcap ?? row.fdv, row.createdAt ? Date.parse(row.createdAt) : null, thresholds)) continue;
    buckets[0].push(row.id);
    jupByMint.set(row.id, row);
  }
  for (const row of jupHot) {
    if (!earlyCandidate(row.mcap ?? row.fdv, row.createdAt ? Date.parse(row.createdAt) : null, thresholds)) continue;
    buckets[1].push(row.id);
    jupByMint.set(row.id, row);
  }
  for (const row of pumpLive) {
    const mcap = row.usd_market_cap ?? row.market_cap_usd ?? null;
    if (!earlyCandidate(mcap, row.created_timestamp ?? null, thresholds)) continue;
    buckets[2].push(row.mint);
    pumpByMint.set(row.mint, row);
  }

  let gtLists: GtDiscovered[] = [];
  try {
    if (tick === 0 || tick === 4) gtLists = await fetchNewPools();
    else if (tick === 1) gtLists = await fetchTrending("5m");
    else if (tick === 2) gtLists = await fetchTrending("1h");
    else gtLists = await fetchDexPools("pumpswap");
  } catch {
    gtLists = [];
  }
  for (const row of gtLists) {
    if (isQuoteMint(row.mint)) continue;
    if (!earlyCandidate(row.marketCap ?? row.fdv, row.createdAt, thresholds)) continue;
    buckets[3].push(row.mint);
    const prev = gtByMint.get(row.mint);
    if (!prev || (row.liquidityUsd ?? 0) > (prev.liquidityUsd ?? 0)) gtByMint.set(row.mint, row);
  }
  for (const row of profiles) buckets[3].push(row.tokenAddress);

  const reserved = s.lastGood.map((token) => token.address);
  const picked: string[] = [];
  const seen = new Set<string>();
  const add = (mint: string) => {
    if (!mint || isQuoteMint(mint) || seen.has(mint) || picked.length >= 120) return;
    seen.add(mint);
    picked.push(mint);
  };
  for (const mint of reserved.slice(0, 40)) add(mint);
  let progressed = true;
  while (picked.length < 120 && progressed) {
    progressed = false;
    for (const bucket of buckets) {
      const mint = bucket.shift();
      if (!mint) continue;
      progressed = true;
      add(mint);
    }
  }

  return {
    mints: picked,
    gtByMint,
    jupByMint,
    pumpByMint,
    profiles: profileMap,
  };
}

function earlyCandidate(
  mcap: number | null | undefined,
  createdAt: number | null | undefined,
  thresholds: ReturnType<typeof loadThresholds>,
): boolean {
  if (mcap != null && (mcap < thresholds.minMarketCap || mcap > thresholds.earlyMaxMarketCap)) return false;
  if (createdAt != null && Number.isFinite(createdAt) && Date.now() - createdAt > thresholds.earlyMaxAgeMs) return false;
  return true;
}

function applyQualityGate(tokens: RadarToken[], s: FeedState): RadarToken[] {
  const thresholds = loadThresholds();
  const stats = emptyQualityStats();
  stats.considered = tokens.length;
  const kept: RadarToken[] = [];
  const seen = new Set<string>();

  for (const token of tokens) {
    seen.add(token.address);
    const prev = s.hysteresis.get(token.address);
    const stay = Boolean(prev?.inFeed);
    const decision = evaluateQualityGate(token, {
      stay,
      prevLiquidity: prev?.lastLiq ?? null,
      thresholds,
    });
    if (decision.pass) {
      kept.push(token);
      s.hysteresis.set(token.address, { inFeed: true, failStreak: 0, lastLiq: token.liquidityUsd });
      continue;
    }
    for (const reason of decision.reasons) stats.byReason[reason] += 1;
    const failStreak = (prev?.failStreak ?? 0) + 1;
    if (stay && failStreak < thresholds.hysteresisFails) {
      kept.push(token);
      stats.heldByHysteresis += 1;
      s.hysteresis.set(token.address, { inFeed: true, failStreak, lastLiq: token.liquidityUsd });
    } else {
      stats.dropped += 1;
      s.hysteresis.set(token.address, { inFeed: false, failStreak, lastLiq: token.liquidityUsd });
    }
  }

  for (const [mint, state] of s.hysteresis) {
    if (!seen.has(mint) && !state.inFeed) s.hysteresis.delete(mint);
  }
  if (s.hysteresis.size > 400) {
    const extra = [...s.hysteresis.keys()].slice(0, s.hysteresis.size - 400);
    for (const mint of extra) s.hysteresis.delete(mint);
  }

  stats.kept = kept.length;
  s.quality = stats;
  return kept.sort(rankTokens).slice(0, 90);
}

function rankTokens(a: RadarToken, b: RadarToken): number {
  const riskRank = (token: RadarToken) => (token.rugRisk === "high" ? 1 : 0);
  if (riskRank(a) !== riskRank(b)) return riskRank(a) - riskRank(b);
  if (b.score !== a.score) return b.score - a.score;
  const early = (token: RadarToken) => (token.ageMs != null && token.ageMs <= 2 * 3_600_000 ? 0 : 1);
  if (early(a) !== early(b)) return early(a) - early(b);
  return (b.windows.h1.volumeUsd ?? 0) - (a.windows.h1.volumeUsd ?? 0);
}

export async function refreshFeed(): Promise<void> {
  const s = state();
  if (s.refreshing) return;
  s.refreshing = true;
  const t0 = Date.now();
  try {
    const found = await discover();
    s.discovered = found.mints.length;

    const [pairs, jupRows] = await Promise.all([
      fetchTokens(found.mints).catch(() => [] as DsPair[]),
      fetchJupTokens(found.mints).catch(() => [] as JupToken[]),
    ]);

    const pairsByMint = new Map<string, DsPair[]>();
    for (const pair of pairs) {
      const mint = pair.baseToken?.address;
      if (!mint) continue;
      const list = pairsByMint.get(mint) ?? [];
      list.push(pair);
      pairsByMint.set(mint, list);
    }
    for (const row of jupRows) found.jupByMint.set(row.id, row);

    const scored = await timed(
      "scoring",
      async () => {
        const out: RadarToken[] = [];
        for (const mint of found.mints) {
          const merged = mergeToken({
            mint,
            dsPairs: pairsByMint.get(mint) ?? [],
            dsProfile: found.profiles.get(mint) ?? null,
            gt: found.gtByMint.get(mint) ?? null,
            jup: found.jupByMint.get(mint) ?? null,
            pump: found.pumpByMint.get(mint) ?? null,
          });
          if (merged) out.push(refreshScoreAndRisk(merged));
        }
        const gated = applyQualityGate(out, s);
        if (!gated.length && s.lastGood.length) return s.lastGood;
        return gated;
      },
      (rows) => rows.length,
    );

    if (!scored.length && s.lastGood.length) {
      log("warn", "feed", "kept_last_good", { tokens: s.lastGood.length });
      recordSuccess("feed", { latencyMs: Date.now() - t0, items: s.lastGood.length });
      return;
    }

    scored.sort(rankTokens);
    s.tokens = scored;
    s.lastGood = scored;
    s.byMint = new Map(scored.map((t) => [t.address, t]));
    s.updatedAt = new Date().toISOString();
    recordSuccess("feed", { latencyMs: Date.now() - t0, items: scored.length });
    log("info", "feed", "refreshed", { tokens: scored.length, discovered: found.mints.length, latencyMs: Date.now() - t0 });
    void enrichTokens(scored).then((enriched) => {
      const live = state();
      if (live.updatedAt !== s.updatedAt) return;
      const refreshed = enriched.map((token) => refreshScoreAndRisk(token)).sort(rankTokens);
      live.tokens = refreshed;
      live.lastGood = refreshed;
      live.byMint = new Map(refreshed.map((t) => [t.address, t]));
      void recordFeed(refreshed);
      void alertFeed(refreshed);
      void notifyWatchers(refreshed);
      void import("./paper/engine")
        .then(({ tickPaper }) => tickPaper(refreshed, live.updatedAt))
        .catch(() => undefined);
    });
  } catch (err) {
    recordFailure("feed", err, { latencyMs: Date.now() - t0 });
    if (s.lastGood.length) {
      s.tokens = s.lastGood;
      log("warn", "feed", "refresh_failed_kept_last_good", { tokens: s.lastGood.length });
    }
  } finally {
    s.refreshing = false;
  }
}

export function startFeedLoop(): void {
  const s = state();
  if (s.started) return;
  s.started = true;
  const interval = Math.max(20_000, Number(process.env.FEED_REFRESH_MS || 30_000));
  log("info", "feed", "loop_start", { intervalMs: interval });
  void refreshFeed();
  s.timer = setInterval(() => {
    void refreshFeed();
  }, interval);
  startTelegramScanPoller();
  void import("./paper/engine").then(({ startPaperLoops }) => startPaperLoops()).catch(() => undefined);
}

export function getFeed(): FeedPayload {
  startFeedLoop();
  const s = state();
  const modules = snapshotAll();
  const watch = ["dexscreener", "jupiter", "feed"];
  const degradedSources = watch.filter((id) => modules[id]?.status === "down");
  return {
    updatedAt: s.updatedAt,
    refreshing: s.refreshing,
    degraded: degradedSources.length > 0,
    degradedSources,
    tokens: s.tokens.length ? s.tokens : s.lastGood,
    counts: { discovered: s.discovered, scored: (s.tokens.length ? s.tokens : s.lastGood).length },
  };
}

export async function getTokenDetail(mint: string): Promise<TokenDetailPayload | null> {
  startFeedLoop();
  const cached = detailCache().get(mint);
  if (cached && cached.expiresAt > Date.now()) return cached.payload;

  const s = state();
  const feedToken = s.byMint.get(mint);

  const [pairs, jupRows, rug, pumpLive, helius] = await Promise.all([
    fetchTokenPairs(mint).catch(() => [] as DsPair[]),
    fetchJupTokens([mint]).catch(() => [] as JupToken[]),
    fetchReport(mint),
    fetchCurrentlyLive().catch(() => [] as PumpCoin[]),
    fetchHelius(mint),
  ]);
  const needsCarbium = !feedToken?.description || !feedToken?.imageUrl;
  const carbium = needsCarbium ? await fetchCarbium(mint) : null;

  const needGt = !feedToken?.description && pairs.length === 0;
  const [gtInfo, gtPools] = needGt
    ? await Promise.all([fetchTokenInfo(mint), fetchTokenPools(mint)])
    : [null, [] as Awaited<ReturnType<typeof fetchTokenPools>>];

  const pump = pumpLive.find((c) => c.mint === mint) ?? null;
  const merged = mergeToken({
    mint,
    dsPairs: pairs.length ? pairs : [],
    gt: gtPools[0] ?? null,
    gtInfo,
    gtPools,
    jup: jupRows[0] ?? null,
    pump,
    rug: rug as RugReport | null,
    carbium,
    helius,
  });

  const token = merged ? refreshScoreAndRisk(merged) : feedToken ?? null;
  if (!token) return null;
  if (feedToken) {
    token.description = token.description || feedToken.description;
    token.imageUrl = token.imageUrl || feedToken.imageUrl;
    token.logoSource = token.logoSource || feedToken.logoSource;
    if (!token.socials.length) token.socials = feedToken.socials;
    if (!token.websites.length) token.websites = feedToken.websites;
    token.badges = feedToken.badges?.length ? feedToken.badges : token.badges;
  }
  const synced = refreshScoreAndRisk(token);
  s.byMint.set(mint, synced);
  const replace = (rows: RadarToken[]) => rows.map((row) => (row.address === mint ? synced : row));
  s.tokens = replace(s.tokens);
  s.lastGood = replace(s.lastGood);
  const decision = evaluateQuality(synced, { stay: false });
  const payload = {
    token: synced,
    chartUrl: chartUrl(synced.pairAddress),
    filterReasons: decision.reasons,
    wouldAlert:
      synced.safety.sources.includes("rugcheck") &&
      telegramEligible(synced) &&
      (synced.ageMs == null || synced.ageMs <= Number(process.env.TELEGRAM_MAX_AGE_H || 6) * 3_600_000),
    early: synced.ageMs == null || synced.ageMs <= 2 * 3_600_000,
  };
  detailCache().set(mint, { payload, expiresAt: Date.now() + 45_000 });
  if (detailCache().size > 80) {
    const first = detailCache().keys().next().value;
    if (first) detailCache().delete(first);
  }
  return payload;
}

export function getCachedToken(mint: string): TokenDetailPayload | null {
  startFeedLoop();
  const detail = detailCache().get(mint);
  if (detail && detail.expiresAt > Date.now()) return detail.payload;
  const token = state().byMint.get(mint);
  if (!token) return null;
  return { token, chartUrl: chartUrl(token.pairAddress) };
}

export function feedMeta(): { updatedAt: string | null; tokenCount: number; quality: QualityStats } {
  const s = state();
  return {
    updatedAt: s.updatedAt,
    tokenCount: s.tokens.length || s.lastGood.length,
    quality: s.quality,
  };
}
