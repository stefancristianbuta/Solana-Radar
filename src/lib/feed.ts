import { isQuoteMint } from "./dex";
import { mergeToken } from "./merge";
import { fetchBirdeye, fetchHelius } from "./sources/optional";
import { fetchCarbium, fetchMetaplex } from "./sources/carbium";
import {
  fetchLatestBoosts,
  fetchLatestProfiles,
  fetchTokenPairs,
  fetchTokens,
  fetchTopBoosts,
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
import { fetchNewTokens, fetchReport, fetchSummary, type RugReport, type RugSummary } from "./sources/rugcheck";
import { emptyQualityStats, evaluateQuality, loadThresholds, type QualityStats } from "./quality";
import { refreshScoreAndRisk } from "./rescore";
import { recordFeed } from "./history";
import { alertFeed, enrichTokens, heliusMints, notifyWatchers, rememberHeliusMint, startHeliusStream } from "./signals";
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

let heliusStarted = false;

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
  const mints = new Set<string>();
  const gtByMint = new Map<string, GtDiscovered>();
  const jupByMint = new Map<string, JupToken>();
  const pumpByMint = new Map<string, PumpCoin>();

  const [boosts, topBoosts, profiles, jupRecent, jupHot, pumpLive, rugNew] = await Promise.all([
    fetchLatestBoosts().catch(() => [] as DsProfile[]),
    fetchTopBoosts().catch(() => [] as DsProfile[]),
    fetchLatestProfiles().catch(() => [] as DsProfile[]),
    fetchRecent().catch(() => [] as JupToken[]),
    fetchTopTraded("1h").catch(() => [] as JupToken[]),
    fetchCurrentlyLive().catch(() => [] as PumpCoin[]),
    fetchNewTokens().catch(() => []),
  ]);

  const profileMap = indexProfiles([...profiles, ...boosts, ...topBoosts]);
  for (const row of [...boosts, ...topBoosts, ...profiles]) mints.add(row.tokenAddress);
  for (const row of jupRecent) {
    mints.add(row.id);
    jupByMint.set(row.id, row);
  }
  for (const row of jupHot) {
    if ((row.mcap ?? 0) < 30_000_000) {
      mints.add(row.id);
      jupByMint.set(row.id, row);
    }
  }
  for (const row of pumpLive) {
    mints.add(row.mint);
    pumpByMint.set(row.mint, row);
  }
  for (const row of rugNew) mints.add(row.mint);
  for (const mint of heliusMints()) mints.add(mint);

  const s = state();
  const tick = s.gtTick++ % 5;
  let gtLists: GtDiscovered[][] = [];
  try {
    if (tick === 0 || tick === 3) gtLists = [await fetchNewPools()];
    else if (tick === 1) gtLists = [await fetchTrending("5m")];
    else if (tick === 2) gtLists = [await fetchTrending("1h")];
    else gtLists = [await fetchDexPools(tick === 4 ? "pumpswap" : "meteora")];
  } catch {
    gtLists = [];
  }
  for (const list of gtLists) {
    for (const row of list) {
      if (isQuoteMint(row.mint)) continue;
      mints.add(row.mint);
      const prev = gtByMint.get(row.mint);
      if (!prev || (row.liquidityUsd ?? 0) > (prev.liquidityUsd ?? 0)) gtByMint.set(row.mint, row);
    }
  }

  for (const prev of s.lastGood) mints.add(prev.address);

  return {
    mints: [...mints].filter((m) => m && !isQuoteMint(m)).slice(0, 120),
    gtByMint,
    jupByMint,
    pumpByMint,
    profiles: profileMap,
  };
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
    const decision = evaluateQuality(token, {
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

    const prelim: RadarToken[] = [];
    for (const mint of found.mints) {
      const merged = mergeToken({
        mint,
        dsPairs: pairsByMint.get(mint) ?? [],
        dsProfile: found.profiles.get(mint) ?? null,
        gt: found.gtByMint.get(mint) ?? null,
        jup: found.jupByMint.get(mint) ?? null,
        pump: found.pumpByMint.get(mint) ?? null,
      });
      if (merged) prelim.push(merged);
    }

    prelim.sort((a, b) => b.score - a.score);
    const safetyTargets = prelim.slice(0, 8);
    const summaries = new Map<string, RugSummary>();
    const safetyDeadline = Date.now() + 8_000;
    for (const token of safetyTargets) {
      if (Date.now() > safetyDeadline) break;
      const summary = await fetchSummary(token.address);
      if (summary) summaries.set(token.address, summary);
    }

    const scored = await timed(
      "scoring",
      async () => {
        const out: RadarToken[] = [];
        for (const token of prelim) {
          const merged = mergeToken({
            mint: token.address,
            dsPairs: pairsByMint.get(token.address) ?? [],
            dsProfile: found.profiles.get(token.address) ?? null,
            gt: found.gtByMint.get(token.address) ?? null,
            jup: found.jupByMint.get(token.address) ?? null,
            pump: found.pumpByMint.get(token.address) ?? null,
            rugSummary: summaries.get(token.address) ?? null,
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
    });
    if (!heliusStarted) {
      heliusStarted = true;
      startHeliusStream(rememberHeliusMint);
    }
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

  const [pairs, jupRows, rug, summary, pumpLive, carbium, helius, birdeye] = await Promise.all([
    fetchTokenPairs(mint).catch(() => [] as DsPair[]),
    fetchJupTokens([mint]).catch(() => [] as JupToken[]),
    fetchReport(mint),
    fetchSummary(mint),
    fetchCurrentlyLive().catch(() => [] as PumpCoin[]),
    fetchCarbium(mint),
    fetchHelius(mint),
    fetchBirdeye(mint),
  ]);

  const needGt = !feedToken?.description && pairs.length === 0;
  const [gtInfo, gtPools] = needGt
    ? await Promise.all([fetchTokenInfo(mint), fetchTokenPools(mint)])
    : [null, [] as Awaited<ReturnType<typeof fetchTokenPools>>];

  const metaplex = !feedToken?.description && carbium?.metaplex_uri ? await fetchMetaplex(carbium.metaplex_uri) : null;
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
    rugSummary: summary,
    carbium,
    metaplex,
    helius,
    birdeye,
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
  const payload = { token: synced, chartUrl: chartUrl(synced.pairAddress) };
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
