import type { RadarToken } from "./types";

export interface QualityThresholds {
  minMarketCap: number;
  minLiquidity: number;
  minTxM5: number;
  minTxH1: number;
  minVolM5: number;
  minVolH1: number;
  collapsePct: number;
  volumeVanishH1: number;
  volumeVanishH24: number;
  rugLiqDropPct: number;
  stalledCurveAgeMs: number;
  hysteresisFails: number;
  stayMinMarketCap: number;
  stayMinLiquidity: number;
  stayMinTxH1: number;
  earlyMaxMarketCap: number;
  earlyMaxAgeMs: number;
}

export type DropReason =
  | "low_mc"
  | "low_liq"
  | "inactive"
  | "collapsed"
  | "volume_vanished"
  | "rug"
  | "stalled_curve"
  | "late_or_large";

export interface QualityDecision {
  pass: boolean;
  reasons: DropReason[];
}

export interface QualityStats {
  considered: number;
  kept: number;
  dropped: number;
  heldByHysteresis: number;
  byReason: Record<DropReason, number>;
}

function envNum(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw == null || raw === "") return fallback;
  const n = Number(raw);
  return Number.isFinite(n) ? n : fallback;
}

export function loadThresholds(): QualityThresholds {
  const minMarketCap = envNum("QUALITY_MIN_MC", 12_000);
  const minLiquidity = envNum("QUALITY_MIN_LIQ", 5_000);
  return {
    minMarketCap,
    minLiquidity,
    minTxM5: envNum("QUALITY_MIN_TX_M5", 2),
    minTxH1: envNum("QUALITY_MIN_TX_H1", 10),
    minVolM5: envNum("QUALITY_MIN_VOL_M5", 200),
    minVolH1: envNum("QUALITY_MIN_VOL_H1", 1_500),
    collapsePct: envNum("QUALITY_COLLAPSE_PCT", -80),
    volumeVanishH1: envNum("QUALITY_VANISH_H1", 400),
    volumeVanishH24: envNum("QUALITY_VANISH_H24", 15_000),
    rugLiqDropPct: envNum("QUALITY_RUG_LIQ_DROP_PCT", 70),
    stalledCurveAgeMs: envNum("QUALITY_STALLED_CURVE_MS", 20 * 60_000),
    hysteresisFails: envNum("QUALITY_HYSTERESIS_FAILS", 2),
    stayMinMarketCap: envNum("QUALITY_STAY_MIN_MC", 10_000),
    stayMinLiquidity: envNum("QUALITY_STAY_MIN_LIQ", Math.round(minLiquidity * 0.9)),
    stayMinTxH1: envNum("QUALITY_STAY_MIN_TX_H1", 6),
    earlyMaxMarketCap: envNum("EARLY_MAX_MCAP", 2_000_000),
    earlyMaxAgeMs: envNum("EARLY_MAX_AGE_MS", 7 * 24 * 3_600_000),
  };
}

function mcOf(token: RadarToken): number {
  return token.marketCap ?? token.fdv ?? 0;
}

function tx(window: { buys: number; sells: number }): number {
  return (window.buys ?? 0) + (window.sells ?? 0);
}

export function evaluateQuality(
  token: RadarToken,
  opts: { stay: boolean; prevLiquidity?: number | null; thresholds?: QualityThresholds } ,
): QualityDecision {
  const t = opts.thresholds ?? loadThresholds();
  const reasons: DropReason[] = [];
  const mc = mcOf(token);
  const liq = token.liquidityUsd ?? 0;
  const m5 = token.windows.m5;
  const h1 = token.windows.h1;
  const h6 = token.windows.h6;
  const h24 = token.windows.h24;
  const minMc = opts.stay ? t.stayMinMarketCap : t.minMarketCap;
  const minLiq = opts.stay ? t.stayMinLiquidity : t.minLiquidity;
  const minTxH1 = opts.stay ? t.stayMinTxH1 : t.minTxH1;

  if (mc < minMc) reasons.push("low_mc");
  if (liq < minLiq) reasons.push("low_liq");
  if (mc > t.earlyMaxMarketCap || (token.ageMs != null && token.ageMs > t.earlyMaxAgeMs)) {
    reasons.push("late_or_large");
  }

  const recent =
    tx(m5) >= (opts.stay ? 1 : t.minTxM5) ||
    (tx(h1) >= minTxH1 && (m5.volumeUsd ?? 0) >= (opts.stay ? 50 : t.minVolM5));
  const volumeOk = (h1.volumeUsd ?? 0) >= (opts.stay ? t.minVolH1 * 0.5 : t.minVolH1) || (m5.volumeUsd ?? 0) >= t.minVolM5;
  if (!recent || !volumeOk) reasons.push("inactive");

  const h1chg = h1.priceChangePct;
  const h6chg = h6.priceChangePct;
  const collapsedByTape =
    (h1chg != null && h1chg <= t.collapsePct) || (h6chg != null && h6chg <= t.collapsePct);
  const ath = token.athMarketCap;
  const collapsedByAth =
    ath != null && ath > 0 && mc > 0 && mc / ath <= 0.2 && (h1chg == null || h1chg < 10);
  if (collapsedByTape || collapsedByAth) reasons.push("collapsed");

  if ((h24.volumeUsd ?? 0) >= t.volumeVanishH24 && (h1.volumeUsd ?? 0) < t.volumeVanishH1) {
    reasons.push("volume_vanished");
  }

  const liqDrop =
    opts.prevLiquidity != null &&
    opts.prevLiquidity > 0 &&
    liq < opts.prevLiquidity * (1 - t.rugLiqDropPct / 100);
  if (token.safety.rugged || (liqDrop && liq < t.minLiquidity) || (token.safety.lpLockedPct != null && token.safety.lpLockedPct < 5 && liq < t.minLiquidity)) {
    reasons.push("rug");
  }

  const pumpLike = (token.launchPlatform || token.dexId || "").toLowerCase().includes("pump");
  const stalled =
    pumpLike &&
    token.graduated !== true &&
    (token.bondingCurveProgress == null || token.bondingCurveProgress < 100) &&
    (token.ageMs ?? 0) >= t.stalledCurveAgeMs &&
    (m5.buys ?? 0) === 0 &&
    (h1.buys ?? 0) < 3;
  if (stalled) reasons.push("stalled_curve");

  return { pass: reasons.length === 0, reasons };
}

export function emptyQualityStats(): QualityStats {
  return {
    considered: 0,
    kept: 0,
    dropped: 0,
    heldByHysteresis: 0,
    byReason: {
      low_mc: 0,
      low_liq: 0,
      inactive: 0,
      collapsed: 0,
      volume_vanished: 0,
      rug: 0,
      stalled_curve: 0,
      late_or_large: 0,
    },
  };
}
