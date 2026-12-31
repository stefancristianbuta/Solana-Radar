import { dexLabel } from "./dex";
import { pickLogo, proxiedLogoUrl, rememberLogo } from "./logos";
import { applyRugRisk } from "./rug";
import { buildHeuristics, buildSafety, buySellRatio, scoreToken, volumeAcceleration } from "./score";
import type { DsPair, DsProfile } from "./sources/dexscreener";
import { iconUrl, linksFromProfile, windowFromPair } from "./sources/dexscreener";
import type { GtDiscovered, GtTokenInfo } from "./sources/geckoterminal";
import type { JupToken } from "./sources/jupiter";
import { jupVolume } from "./sources/jupiter";
import type { PumpCoin } from "./sources/pumpfun";
import { bondingProgress } from "./sources/pumpfun";
import type { RugReport, RugSummary } from "./sources/rugcheck";
import {
  creatorBalancePctFromReport,
  graphInsidersDetected,
  insiderNetworkCount,
  launchpadName,
  lpLockedPct,
  poolAccountsFromReport,
  top10Pct,
  topHoldersFromReport,
} from "./sources/rugcheck";
import type { CarbiumToken } from "./sources/carbium";
import type { HeliusMintInfo } from "./sources/optional";
import type { PoolInfo, RadarToken, SocialLink, TimeWindow, WindowStats } from "./types";
import { isQuoteMint, isTargetDex } from "./dex";
import { num } from "./http";

export interface MergeInput {
  mint: string;
  dsPairs: DsPair[];
  dsProfile?: DsProfile | null;
  gt?: GtDiscovered | null;
  gtInfo?: GtTokenInfo | null;
  jup?: JupToken | null;
  pump?: PumpCoin | null;
  rug?: RugReport | null;
  rugSummary?: RugSummary | null;
  carbium?: CarbiumToken | null;
  helius?: HeliusMintInfo | null;
  gtPools?: GtDiscovered[];
}

function normalizeLaunchPlatform(value: string): string {
  const raw = value.trim();
  const key = raw.toLowerCase().replace(/[\s_-]+/g, "");
  if (key === "pumpfun" || key === "pump.fun" || raw.toLowerCase() === "pump.fun") return "pump.fun";
  return dexLabel(raw);
}

function emptyWindow(): WindowStats {
  return { buys: 0, sells: 0, volumeUsd: 0, priceChangePct: null };
}

function fillWindow(primary: WindowStats, fallback?: WindowStats | null): WindowStats {
  if (!fallback) return primary;
  return {
    buys: primary.buys || fallback.buys,
    sells: primary.sells || fallback.sells,
    volumeUsd: primary.volumeUsd || fallback.volumeUsd,
    priceChangePct: primary.priceChangePct ?? fallback.priceChangePct,
    buyers: primary.buyers ?? fallback.buyers,
    sellers: primary.sellers ?? fallback.sellers,
    uniqueTraders: primary.uniqueTraders ?? fallback.uniqueTraders,
  };
}

function jupWindow(jup: JupToken | null | undefined, key: "stats5m" | "stats1h" | "stats6h" | "stats24h"): WindowStats | null {
  const s = jup?.[key];
  if (!s) return null;
  return {
    buys: s.numBuys ?? 0,
    sells: s.numSells ?? 0,
    volumeUsd: jupVolume(s),
    priceChangePct: s.priceChange ?? null,
    uniqueTraders: s.numTraders,
  };
}

function trustedPairPrice(pair: DsPair | null): number | null {
  if (!pair || pairLiquidityUsd(pair) < 500) return null;
  return num(pair.priceUsd);
}

function trustedPairMcap(pair: DsPair | null): number | null {
  if (!pair || pairLiquidityUsd(pair) < 500) return null;
  return pair.marketCap ?? null;
}

function pickBestPair(mint: string, pairs: DsPair[]): DsPair | null {
  const relevant = pairs.filter(
    (p) => p.baseToken?.address === mint && isTargetDex(p.dexId) && !isQuoteMint(p.baseToken.address),
  );
  const pool = relevant.length ? relevant : pairs.filter((p) => p.baseToken?.address === mint);
  if (!pool.length) return null;
  return pool.slice().sort((a, b) => (b.liquidity?.usd ?? 0) - (a.liquidity?.usd ?? 0))[0];
}

export function pairLiquidityUsd(pair: DsPair | null | undefined): number {
  return pair?.liquidity?.usd ?? 0;
}

function socialsFrom(...groups: SocialLink[][]): SocialLink[] {
  const seen = new Set<string>();
  const out: SocialLink[] = [];
  for (const group of groups) {
    for (const item of group) {
      if (!item.url) continue;
      const key = item.url.trim().replace(/\/+$/, "").toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(item);
    }
  }
  return out;
}

function authorityRevoked(value: string | null | undefined, disabled?: boolean): boolean | null {
  if (disabled === true) return true;
  if (disabled === false) return false;
  if (value === undefined) return null;
  if (value == null || value === "" || value === "no") return true;
  return false;
}

export function mergeToken(input: MergeInput): RadarToken | null {
  const mint = input.mint;
  const pair = pickBestPair(mint, input.dsPairs);
  const gt = input.gt;
  if (!pair && !gt && !input.jup && !input.pump) return null;

  const windows: Record<TimeWindow, WindowStats> = {
    m5: emptyWindow(),
    h1: emptyWindow(),
    h6: emptyWindow(),
    h24: emptyWindow(),
  };
  if (pair) {
    windows.m5 = windowFromPair(pair, "m5");
    windows.h1 = windowFromPair(pair, "h1");
    windows.h6 = windowFromPair(pair, "h6");
    windows.h24 = windowFromPair(pair, "h24");
  }
  if (gt) {
    windows.m5 = fillWindow(windows.m5, gt.windows.m5);
    windows.h1 = fillWindow(windows.h1, gt.windows.h1);
    windows.h6 = fillWindow(windows.h6, gt.windows.h6);
    windows.h24 = fillWindow(windows.h24, gt.windows.h24);
  }
  windows.m5 = fillWindow(windows.m5, jupWindow(input.jup, "stats5m"));
  windows.h1 = fillWindow(windows.h1, jupWindow(input.jup, "stats1h"));
  windows.h6 = fillWindow(windows.h6, jupWindow(input.jup, "stats6h"));
  windows.h24 = fillWindow(windows.h24, jupWindow(input.jup, "stats24h"));

  const profileLinks = linksFromProfile(input.dsProfile);
  const dsSites = (pair?.info?.websites ?? []).map((w) => ({ type: "website", url: w.url, label: w.label }));
  const dsSocials = (pair?.info?.socials ?? []).map((s) => ({ type: s.type || "social", url: s.url }));
  const gtSites = (input.gtInfo?.websites ?? []).map((url) => ({ type: "website", url }));
  const gtSocials: SocialLink[] = [];
  if (input.gtInfo?.twitter_handle) gtSocials.push({ type: "twitter", url: `https://x.com/${input.gtInfo.twitter_handle}` });
  if (input.gtInfo?.telegram_handle) gtSocials.push({ type: "telegram", url: `https://t.me/${input.gtInfo.telegram_handle}` });
  if (input.gtInfo?.discord_url) gtSocials.push({ type: "discord", url: input.gtInfo.discord_url });
  const jupSocials: SocialLink[] = [];
  if (input.jup?.twitter) jupSocials.push({ type: "twitter", url: input.jup.twitter });
  if (input.jup?.telegram) jupSocials.push({ type: "telegram", url: input.jup.telegram });
  const pumpSocials: SocialLink[] = [];
  if (input.pump?.twitter) pumpSocials.push({ type: "twitter", url: input.pump.twitter });
  if (input.pump?.telegram) pumpSocials.push({ type: "telegram", url: input.pump.telegram });

  const websites = socialsFrom(
    dsSites,
    profileLinks.websites,
    input.jup?.website ? [{ type: "website", url: input.jup.website }] : [],
    input.pump?.website ? [{ type: "website", url: input.pump.website }] : [],
    gtSites,
    input.carbium?.external_url ? [{ type: "website", url: input.carbium.external_url }] : [],
  );
  const socials = socialsFrom(dsSocials, profileLinks.socials, jupSocials, pumpSocials, gtSocials);

  const description =
    input.dsProfile?.description ||
    pair?.info && input.dsProfile?.description ||
    input.gtInfo?.description ||
    input.pump?.description ||
    input.carbium?.description ||
    null;

  const logo = pickLogo([
    { url: pair?.info?.imageUrl || iconUrl(input.dsProfile?.icon), source: "dexscreener" },
    { url: input.jup?.icon, source: "jupiter" },
    { url: input.pump?.image_uri, source: "pumpfun" },
    { url: input.carbium?.logo_url, source: "carbium" },
    { url: input.rug?.fileMeta?.image, source: "rugcheck" },
    { url: input.gtInfo?.image_url || gt?.imageUrl, source: "geckoterminal" },
  ]);

  const name =
    pair?.baseToken.name || input.jup?.name || input.gtInfo?.name || gt?.name || input.pump?.name || input.carbium?.name || "Unknown";
  const symbol =
    pair?.baseToken.symbol || input.jup?.symbol || input.gtInfo?.symbol || gt?.symbol || input.pump?.symbol || input.carbium?.symbol || "???";

  rememberLogo({ mint, symbol, remoteUrl: logo.url, source: logo.source });

  const topHolders = topHoldersFromReport(input.rug ?? null);
  const top10 =
    top10Pct(topHolders) ??
    num(input.gtInfo?.holders?.distribution_percentage?.top_10) ??
    input.jup?.audit?.topHoldersPercentage ??
    input.helius?.top10HolderPct ??
    null;

  const mintRevoked =
    authorityRevoked(input.rug?.mintAuthority ?? input.rug?.token?.mintAuthority ?? input.gtInfo?.mint_authority ?? input.carbium?.mint_authority, input.jup?.audit?.mintAuthorityDisabled) ??
    input.helius?.mintAuthorityRevoked ??
    null;
  const freezeRevoked =
    authorityRevoked(input.rug?.freezeAuthority ?? input.rug?.token?.freezeAuthority ?? input.gtInfo?.freeze_authority ?? input.carbium?.freeze_authority, input.jup?.audit?.freezeAuthorityDisabled) ??
    input.helius?.freezeAuthorityRevoked ??
    null;

  const creator =
    input.rug?.creator || input.jup?.dev || input.gtInfo?.developer_address || input.pump?.creator || null;
  const creatorPct =
    creatorBalancePctFromReport(input.rug ?? null) ??
    num(input.gtInfo?.developer_holding_percentage) ??
    input.jup?.audit?.devBalancePercentage ??
    null;
  const creatorFlags: string[] = [];
  if ((input.jup?.audit?.devMints ?? 0) >= 20) creatorFlags.push(`Creator minted ${input.jup?.audit?.devMints} tokens`);
  if ((creatorPct ?? 0) >= 8) creatorFlags.push("Creator still holds a large share");
  if (input.rug?.tokenMeta?.mutable) creatorFlags.push("Metadata is mutable");
  const jupiterSus = input.jup?.audit?.isSus === true ? true : input.jup?.audit ? false : null;
  const top1HolderPct = topHolders[0]?.pct ?? null;

  const safetySources = [
    input.rug || input.rugSummary ? "rugcheck" : null,
    input.gtInfo ? "geckoterminal" : null,
    input.jup?.audit ? "jupiter" : null,
    input.helius ? "helius" : null,
    input.carbium ? "carbium" : null,
  ].filter((x): x is string => Boolean(x));

  const lpPct = lpLockedPct(input.rug ?? null, input.rugSummary ?? null);
  const safety = buildSafety({
    mintAuthorityRevoked: mintRevoked,
    freezeAuthorityRevoked: freezeRevoked,
    top10HolderPct: top10,
    lpLockedPct: lpPct,
    creator,
    creatorBalancePct: creatorPct,
    totalHolders:
      input.rug?.totalHolders ??
      input.gtInfo?.holders?.count ??
      input.jup?.holderCount ??
      null,
    rugged: input.rug?.rugged ?? null,
    riskScore: input.rug?.score_normalised ?? input.rugSummary?.score_normalised ?? null,
    risks: (input.rug?.risks ?? input.rugSummary?.risks ?? []).map((r) => ({
      name: r.name || "risk",
      level: r.level || "warn",
      description: r.description,
    })),
    sources: safetySources,
    creatorFlags,
    graphInsidersDetected: graphInsidersDetected(input.rug ?? null),
    insiderNetworkCount: insiderNetworkCount(input.rug ?? null),
    top1HolderPct,
    jupiterSus,
    devMints: input.jup?.audit?.devMints ?? null,
  });

  const created =
    pair?.pairCreatedAt ??
    gt?.createdAt ??
    (input.jup?.createdAt ? Date.parse(input.jup.createdAt) : null) ??
    input.pump?.created_timestamp ??
    null;

  const pools: PoolInfo[] = [];
  const seenPools = new Set<string>();
  for (const p of input.dsPairs.filter((x) => x.baseToken?.address === mint)) {
    if (seenPools.has(p.pairAddress)) continue;
    seenPools.add(p.pairAddress);
    pools.push({
      pairAddress: p.pairAddress,
      dexId: p.dexId,
      dexLabel: dexLabel(p.dexId),
      quoteSymbol: p.quoteToken?.symbol ?? null,
      liquidityUsd: p.liquidity?.usd ?? null,
      volumeH24: p.volume?.h24 ?? null,
      url: p.url || `https://dexscreener.com/solana/${p.pairAddress}`,
    });
  }
  for (const p of input.gtPools ?? []) {
    if (seenPools.has(p.pairAddress)) continue;
    seenPools.add(p.pairAddress);
    pools.push({
      pairAddress: p.pairAddress,
      dexId: p.dexId,
      dexLabel: dexLabel(p.dexId),
      quoteSymbol: null,
      liquidityUsd: p.liquidityUsd,
      volumeH24: p.windows.h24?.volumeUsd ?? null,
      url: `https://www.geckoterminal.com/solana/pools/${p.pairAddress}`,
    });
  }
  pools.sort((a, b) => (b.liquidityUsd ?? 0) - (a.liquidityUsd ?? 0));

  const pairAddress = pair?.pairAddress || gt?.pairAddress || input.jup?.graduatedPool || input.jup?.firstPool?.id || input.pump?.pump_swap_pool || mint;
  const dexId =
    pair?.dexId ||
    (gt?.dexId && gt.dexId !== "unknown" ? gt.dexId : null) ||
    (input.pump?.complete ? "pumpswap" : null) ||
    input.jup?.launchpad ||
    "unknown";
  const graduated =
    input.pump?.complete ??
    (input.jup?.graduatedAt ? true : input.jup?.launchpad === "pump.fun" && input.jup.graduatedPool ? true : null);
  const bonding =
    input.gtInfo?.launchpad_details?.graduation_percentage ??
    bondingProgress(input.pump ?? undefined, graduated);

  const sources = [
    pair ? "dexscreener" : null,
    gt || input.gtInfo ? "geckoterminal" : null,
    input.jup ? "jupiter" : null,
    input.pump ? "pumpfun" : null,
    input.rug || input.rugSummary ? "rugcheck" : null,
    input.carbium ? "carbium" : null,
    input.helius ? "helius" : null,
  ].filter((x): x is string => Boolean(x));

  const draft: Omit<RadarToken, "score" | "tags" | "heuristics"> = {
    address: mint,
    pairAddress,
    name,
    symbol,
    dexId,
    dexLabel: dexLabel(dexId),
    imageUrl: logo.url,
    logoUrl: proxiedLogoUrl(mint),
    logoSource: logo.source,
    priceUsd: trustedPairPrice(pair) ?? input.jup?.usdPrice ?? gt?.priceUsd ?? num(pair?.priceUsd) ?? null,
    ageMs: created ? Date.now() - created : null,
    pairCreatedAt: created,
    marketCap: trustedPairMcap(pair) ?? input.jup?.mcap ?? input.pump?.usd_market_cap ?? gt?.marketCap ?? pair?.marketCap ?? null,
    fdv: (pairLiquidityUsd(pair) >= 500 ? pair?.fdv : null) ?? input.jup?.fdv ?? gt?.fdv ?? pair?.fdv ?? null,
    liquidityUsd: pair?.liquidity?.usd ?? gt?.liquidityUsd ?? input.jup?.liquidity ?? null,
    athMarketCap: input.pump?.ath_market_cap ?? null,
    windows,
    volumeAcceleration: volumeAcceleration(windows),
    buySellRatioH1: buySellRatio(windows.h1),
    txCountH1: windows.h1.buys + windows.h1.sells,
    boostsActive: pair?.boosts?.active ?? input.dsProfile?.totalAmount ?? 0,
    websites,
    socials,
    description: description ? String(description).slice(0, 1200) : null,
    dexscreenerUrl: pair?.url || `https://dexscreener.com/solana/${pairAddress}`,
    holdersCount: safety.totalHolders,
    topHolders,
    creator,
    launchPlatform: normalizeLaunchPlatform(
      launchpadName(input.jup?.launchpad) ||
        launchpadName(input.rug?.launchpad) ||
        launchpadName(input.rug?.deployPlatform) ||
        (mint.toLowerCase().endsWith("pump") || dexId === "pumpfun" || dexId === "pump-fun" || dexId === "pump.fun"
          ? "pump.fun"
          : dexId),
    ),
    bondingCurveProgress: bonding ?? null,
    graduated: graduated ?? null,
    organicScore: input.jup?.organicScore ?? null,
    jupMcap: input.jup?.mcap ?? null,
    gtScore: input.gtInfo?.gt_score ?? null,
    pools,
    poolAccounts: [
      ...new Set(
        [
          pairAddress,
          input.pump?.pool_address,
          input.pump?.pump_swap_pool,
          input.jup?.graduatedPool,
          input.jup?.firstPool?.id,
          ...pools.map((pool) => pool.pairAddress),
          ...poolAccountsFromReport(input.rug ?? null),
        ].filter((value): value is string => Boolean(value)),
      ),
    ],
    safety,
    sources,
    badges: [],
    smartMoneyCount: 0,
    xMentions: null,
    scoreBreakdown: [],
    rugRisk: "med",
    rugReasons: [],
    fieldSources: {
      logo: logo.source ?? "placeholder",
      description: input.dsProfile?.description
        ? "dexscreener"
        : input.gtInfo?.description
          ? "geckoterminal"
          : input.pump?.description
            ? "pumpfun"
            : input.carbium?.description
              ? "carbium"
              : undefined,
      socials: dsSocials.length || profileLinks.socials.length ? "dexscreener" : jupSocials.length ? "jupiter" : gtSocials.length ? "geckoterminal" : undefined,
      holders: input.rug?.totalHolders ? "rugcheck" : input.gtInfo?.holders?.count ? "geckoterminal" : input.jup?.holderCount ? "jupiter" : undefined,
      creator: input.rug?.creator ? "rugcheck" : input.jup?.dev ? "jupiter" : input.gtInfo?.developer_address ? "geckoterminal" : undefined,
      launchpad: input.jup?.launchpad ? "jupiter" : input.rug?.launchpad ? "rugcheck" : undefined,
      market: pair ? "dexscreener" : gt ? "geckoterminal" : input.jup ? "jupiter" : undefined,
      safety: safetySources[0],
    },
  };

  const scored = scoreToken(draft);
  return applyRugRisk({ ...draft, ...scored, heuristics: scored.heuristics ?? buildHeuristics(draft) });
}
