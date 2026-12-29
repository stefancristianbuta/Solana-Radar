import type { HeuristicReport, RadarTag, RadarToken, SafetyReport, WindowStats } from "./types";

function clamp(n: number, min = 0, max = 100): number {
  return Math.max(min, Math.min(max, n));
}

export function volumeAcceleration(windows: Record<string, WindowStats>): number | null {
  const m5 = windows.m5?.volumeUsd ?? 0;
  const h1 = windows.h1?.volumeUsd ?? 0;
  if (h1 <= 0) return m5 > 0 ? 12 : null;
  return (m5 * 12) / h1;
}

export function buySellRatio(w: WindowStats): number | null {
  const total = w.buys + w.sells;
  if (!total) return null;
  return w.buys / total;
}

export function buildHeuristics(token: {
  windows: Record<string, WindowStats>;
}): HeuristicReport {
  const h1 = token.windows.h1;
  const tx = h1.buys + h1.sells;
  const vol = h1.volumeUsd;
  const avg = tx > 0 ? vol / tx : null;
  const ratio = buySellRatio(h1);
  const symmetry =
    h1.buys + h1.sells > 0 ? 1 - Math.abs(h1.buys - h1.sells) / (h1.buys + h1.sells) : null;
  const unique = h1.uniqueTraders ?? null;
  const txPerTrader = unique && unique > 0 ? tx / unique : null;
  const notes: string[] = [];

  const washLike =
    (symmetry != null && symmetry > 0.92 && tx >= 40 && (avg ?? 0) < 80) ||
    (txPerTrader != null && txPerTrader > 8 && tx >= 40);
  const botLike =
    (avg != null && avg < 25 && tx >= 50) ||
    (txPerTrader != null && txPerTrader > 6) ||
    (unique != null && unique <= 8 && tx >= 40);
  const realTraderLike = !washLike && !botLike && tx >= 20 && (avg ?? 0) >= 40 && (unique == null || unique >= 12);

  if (washLike) notes.push("Buy/sell counts are nearly symmetric with busy tape — possible wash trading.");
  if (botLike) notes.push("High transaction count versus volume or traders — flow looks bot-like.");
  if (realTraderLike) notes.push("Trade size and participation look closer to real traders.");
  if (!notes.length) notes.push("Not enough tape to separate real traders from bots.");

  return {
    label: "heuristic",
    txCountH1: tx,
    volumeH1: vol,
    avgTradeUsdH1: avg,
    buySellRatioH1: ratio,
    buySellSymmetry: symmetry,
    uniqueTradersH1: unique,
    txPerTraderH1: txPerTrader,
    botLike,
    washLike,
    realTraderLike,
    notes,
  };
}

export function buildSafety(input: {
  mintAuthorityRevoked: boolean | null;
  freezeAuthorityRevoked: boolean | null;
  top10HolderPct: number | null;
  lpLockedPct: number | null;
  creator: string | null;
  creatorBalancePct: number | null;
  totalHolders: number | null;
  rugged: boolean | null;
  riskScore: number | null;
  risks: { name: string; level: string; description?: string }[];
  sources: string[];
  creatorFlags: string[];
}): SafetyReport {
  const unsafeReasons: string[] = [];
  if (input.mintAuthorityRevoked === false) unsafeReasons.push("Mint authority still active");
  if (input.freezeAuthorityRevoked === false) unsafeReasons.push("Freeze authority still active");
  if (input.top10HolderPct != null && input.top10HolderPct >= 50) unsafeReasons.push("Top 10 holders concentrated");
  if (input.lpLockedPct != null && input.lpLockedPct < 50) unsafeReasons.push("LP not locked/burned");
  if (input.rugged) unsafeReasons.push("Flagged rugged");
  if (input.creatorBalancePct != null && input.creatorBalancePct >= 8) unsafeReasons.push("Creator still holds size");
  if ((input.riskScore ?? 0) >= 60) unsafeReasons.push("Elevated RugCheck risk");

  return {
    available: input.sources.length > 0,
    sources: input.sources,
    mintAuthorityRevoked: input.mintAuthorityRevoked,
    freezeAuthorityRevoked: input.freezeAuthorityRevoked,
    top10HolderPct: input.top10HolderPct,
    lpLockedPct: input.lpLockedPct,
    lpLockedOrBurned: input.lpLockedPct == null ? null : input.lpLockedPct >= 80,
    creator: input.creator,
    creatorBalancePct: input.creatorBalancePct,
    totalHolders: input.totalHolders,
    rugged: input.rugged,
    riskScore: input.riskScore,
    risks: input.risks,
    creatorFlags: input.creatorFlags,
    unsafe: unsafeReasons.length > 0,
    unsafeReasons,
  };
}

export function scoreToken(partial: Omit<RadarToken, "score" | "tags" | "heuristics"> & { heuristics?: HeuristicReport }): {
  score: number;
  tags: RadarTag[];
  heuristics: HeuristicReport;
} {
  const heuristics = partial.heuristics ?? buildHeuristics(partial);
  const tags: RadarTag[] = [];
  let score = 42;

  const ageH = partial.ageMs != null ? partial.ageMs / 3_600_000 : null;
  if (ageH != null && ageH < 0.5) {
    score += 12;
    tags.push({ id: "fresh", label: "Fresh", tone: "good" });
  } else if (ageH != null && ageH < 6) {
    score += 8;
    tags.push({ id: "fresh", label: "Fresh", tone: "good" });
  } else if (ageH != null && ageH < 24) score += 4;
  else if (ageH != null && ageH > 168) score -= 8;

  const mc = partial.marketCap ?? partial.fdv;
  if (mc != null) {
    if (mc >= 20_000 && mc <= 500_000) score += 10;
    else if (mc <= 2_000_000) score += 6;
    else if (mc <= 10_000_000) score += 2;
    else if (mc < 10_000) score -= 4;
    else if (mc > 50_000_000) score -= 10;
  }

  const liq = partial.liquidityUsd ?? 0;
  if (liq >= 50_000) score += 8;
  else if (liq >= 20_000) score += 5;
  else if (liq >= 8_000) score += 2;
  else if (liq < 5_000) {
    score -= 10;
    tags.push({ id: "thin-liq", label: "Thin liquidity", tone: "warn" });
  }

  const accel = partial.volumeAcceleration;
  if (accel != null && accel >= 3) {
    score += 12;
    tags.push({ id: "vol-spike", label: "Volume spiking", tone: "good" });
  } else if (accel != null && accel >= 1.8) {
    score += 7;
    tags.push({ id: "vol-spike", label: "Volume spiking", tone: "good" });
  } else if (accel != null && accel >= 1.2) score += 3;
  else if (accel != null && accel < 0.4) score -= 4;

  const m5Vol = partial.windows.m5.volumeUsd ?? 0;
  const h1Vol = partial.windows.h1.volumeUsd ?? 0;
  const fading =
    (accel != null && accel < 0.55) ||
    (h1Vol > 0 && m5Vol < h1Vol * 0.04) ||
    ((partial.windows.h1.priceChangePct ?? 0) < -15 && (partial.windows.h6.priceChangePct ?? 0) > 25);
  if (fading) {
    score -= 8;
    tags.push({ id: "fading", label: "Momentum fading", tone: "warn" });
  }

  const ratio = partial.buySellRatioH1;
  if (ratio != null && ratio >= 0.6) {
    score += 6;
    tags.push({ id: "buy-pressure", label: "Buy pressure", tone: "good" });
  } else if (ratio != null && ratio < 0.4) score -= 4;

  const ch = partial.windows.h1.priceChangePct;
  if (ch != null && ch >= 5 && ch <= 80) score += 6;
  else if (ch != null && ch > 200) score -= 2;
  else if (ch != null && ch < -30) score -= 6;

  if (partial.txCountH1 >= 100) score += 4;
  else if (partial.txCountH1 >= 30) score += 2;

  if (partial.boostsActive > 0) {
    score += 2;
    tags.push({ id: "boost", label: "Paid boost", tone: "info" });
  }

  if (partial.safety.mintAuthorityRevoked === false) {
    score -= 20;
    tags.push({ id: "unsafe-mint", label: "Unsafe mint", tone: "bad" });
  }
  if (partial.safety.freezeAuthorityRevoked === false) {
    score -= 15;
    tags.push({ id: "freeze", label: "Freeze live", tone: "bad" });
  }
  if ((partial.safety.top10HolderPct ?? 0) >= 50) {
    score -= 12;
    tags.push({ id: "concentrated", label: "Concentrated holders", tone: "bad" });
  } else if ((partial.safety.top10HolderPct ?? 0) >= 35) {
    score -= 6;
    tags.push({ id: "concentrated", label: "Concentrated holders", tone: "warn" });
  }
  if (partial.safety.lpLockedOrBurned === false) {
    score -= 8;
    tags.push({ id: "lp-unlocked", label: "LP unlocked", tone: "warn" });
  }
  if (partial.safety.creatorFlags.length) {
    score -= 6;
    tags.push({ id: "creator", label: "Creator flag", tone: "warn" });
  }

  if (heuristics.washLike) {
    score -= 10;
    tags.push({ id: "wash", label: "Wash-like flow", tone: "warn" });
  }
  if (heuristics.botLike) {
    score -= 6;
    tags.push({ id: "bots", label: "Bot-like flow", tone: "warn" });
  }
  if (heuristics.realTraderLike) {
    score += 4;
    tags.push({ id: "real", label: "Real-trader tape", tone: "good" });
  }

  if (partial.bondingCurveProgress != null && partial.bondingCurveProgress >= 80 && !partial.graduated) {
    tags.push({ id: "graduating", label: "Near graduation", tone: "info" });
    score += 3;
  }

  return { score: Math.round(clamp(score)), tags, heuristics };
}
