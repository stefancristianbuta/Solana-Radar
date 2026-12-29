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
  fetchTokensMulti,
  fetchTrending,
  type GtDiscovered,
} from "./sources/geckoterminal";
import { fetchRecent, fetchTokens as fetchJupTokens, fetchTopTraded, type JupToken } from "./sources/jupiter";
import { fetchCurrentlyLive, type PumpCoin } from "./sources/pumpfun";
import { fetchNewTokens, fetchReport, fetchSummary, type RugReport, type RugSummary } from "./sources/rugcheck";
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
}

const g = globalThis as typeof globalThis & { __radarFeed?: FeedState };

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
    };
  }
  return g.__radarFeed;
}

function indexProfiles(rows: DsProfile[]): Map<string, DsProfile> {
  const map = new Map<string, DsProfile>();
  for (const row of rows) map.set(row.tokenAddress, row);
  return map;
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

  const s = state();
  const gtJobs: Promise<GtDiscovered[]>[] = [fetchNewPools().catch(() => [])];
  const tick = s.gtTick++ % 4;
  if (tick === 0) gtJobs.push(fetchTrending("5m").catch(() => []));
  if (tick === 1) gtJobs.push(fetchTrending("1h").catch(() => []));
  if (tick === 2) gtJobs.push(fetchDexPools("pumpswap").catch(() => []));
  if (tick === 3) gtJobs.push(fetchDexPools("meteora").catch(() => []));
  const gtLists = await Promise.all(gtJobs);
  for (const list of gtLists) {
    for (const row of list) {
      if (isQuoteMint(row.mint)) continue;
      mints.add(row.mint);
      const prev = gtByMint.get(row.mint);
      if (!prev || (row.liquidityUsd ?? 0) > (prev.liquidityUsd ?? 0)) gtByMint.set(row.mint, row);
    }
  }

  return {
    mints: [...mints].filter((m) => m && !isQuoteMint(m)).slice(0, 90),
    gtByMint,
    jupByMint,
    pumpByMint,
    profiles: profileMap,
  };
}

export async function refreshFeed(): Promise<void> {
  const s = state();
  if (s.refreshing) return;
  s.refreshing = true;
  const t0 = Date.now();
  try {
    const found = await discover();
    s.discovered = found.mints.length;

    const [pairs, jupRows, gtImages] = await Promise.all([
      fetchTokens(found.mints).catch(() => [] as DsPair[]),
      fetchJupTokens(found.mints).catch(() => [] as JupToken[]),
      fetchTokensMulti(found.mints.filter((m) => !found.gtByMint.get(m)?.imageUrl)).catch(() => []),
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
    for (const row of gtImages) {
      if (!row.mint) continue;
      const prev = found.gtByMint.get(row.mint);
      if (prev && !prev.imageUrl && row.imageUrl) prev.imageUrl = row.imageUrl;
      else if (!prev && row.imageUrl) {
        found.gtByMint.set(row.mint, {
          mint: row.mint,
          pairAddress: row.mint,
          name: row.name || "Unknown",
          symbol: row.symbol || "???",
          dexId: "unknown",
          imageUrl: row.imageUrl,
          priceUsd: null,
          fdv: null,
          marketCap: null,
          liquidityUsd: null,
          createdAt: null,
          windows: {},
        });
      }
    }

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
    const safetyTargets = prelim.slice(0, 24);
    const summaries = new Map<string, RugSummary>();
    for (const token of safetyTargets) {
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
          if (merged) out.push(merged);
        }
        out.sort((a, b) => b.score - a.score || (b.windows.h1.volumeUsd ?? 0) - (a.windows.h1.volumeUsd ?? 0));
        return out;
      },
      (rows) => rows.length,
    );

    s.tokens = scored;
    s.byMint = new Map(scored.map((t) => [t.address, t]));
    s.updatedAt = new Date().toISOString();
    recordSuccess("feed", { latencyMs: Date.now() - t0, items: scored.length });
    log("info", "feed", "refreshed", { tokens: scored.length, discovered: found.mints.length });
  } catch (err) {
    recordFailure("feed", err, { latencyMs: Date.now() - t0 });
  } finally {
    s.refreshing = false;
  }
}

export function startFeedLoop(): void {
  const s = state();
  if (s.started) return;
  s.started = true;
  const interval = Math.max(15_000, Number(process.env.FEED_REFRESH_MS || 25_000));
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
  const watch = ["dexscreener", "geckoterminal", "jupiter", "rugcheck", "pumpfun"];
  const degradedSources = watch.filter((id) => {
    const st = modules[id]?.status;
    return st === "degraded" || st === "down";
  });
  return {
    updatedAt: s.updatedAt,
    refreshing: s.refreshing,
    degraded: degradedSources.length > 0,
    degradedSources,
    tokens: s.tokens,
    counts: { discovered: s.discovered, scored: s.tokens.length },
  };
}

export async function getTokenDetail(mint: string): Promise<TokenDetailPayload | null> {
  startFeedLoop();
  const s = state();
  const cached = s.byMint.get(mint);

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

  const needGt = !cached?.description || !cached?.imageUrl || pairs.length === 0;
  const [gtInfo, gtPools] = needGt
    ? await Promise.all([fetchTokenInfo(mint), fetchTokenPools(mint)])
    : [null, [] as Awaited<ReturnType<typeof fetchTokenPools>>];

  const metaplex = carbium?.metaplex_uri ? await fetchMetaplex(carbium.metaplex_uri) : null;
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

  const token = merged ?? cached ?? null;
  if (!token) return null;
  if (cached) {
    token.description = token.description || cached.description;
    token.imageUrl = token.imageUrl || cached.imageUrl;
    token.logoSource = token.logoSource || cached.logoSource;
    if (!token.socials.length) token.socials = cached.socials;
    if (!token.websites.length) token.websites = cached.websites;
  }
  s.byMint.set(mint, token);
  return {
    token,
    chartUrl: `https://dexscreener.com/solana/${token.pairAddress}?embed=1&theme=dark&trades=0&info=0&tabs=0&chartLeftToolbar=0&chartTheme=dark&chartStyle=1&chartType=usd&interval=15`,
  };
}

export function getCachedToken(mint: string): TokenDetailPayload | null {
  startFeedLoop();
  const token = state().byMint.get(mint);
  if (!token) return null;
  return {
    token,
    chartUrl: `https://dexscreener.com/solana/${token.pairAddress}?embed=1&theme=dark&trades=0&info=0&tabs=0&chartLeftToolbar=0&chartTheme=dark&chartStyle=1&chartType=usd&interval=15`,
  };
}

export function feedMeta(): { updatedAt: string | null; tokenCount: number } {
  const s = state();
  return { updatedAt: s.updatedAt, tokenCount: s.tokens.length };
}
