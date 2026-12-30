import type { RadarToken, RugRiskLevel } from "./types";

export interface RugRiskReport {
  level: RugRiskLevel;
  reasons: string[];
}

function envNum(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw == null || raw === "") return fallback;
  const n = Number(raw);
  return Number.isFinite(n) ? n : fallback;
}

export function computeRugRisk(token: Pick<
  RadarToken,
  "liquidityUsd" | "safety" | "heuristics" | "badges"
>): RugRiskReport {
  const reasons: string[] = [];
  const high: string[] = [];
  const liq = token.liquidityUsd ?? 0;
  const top10 = token.safety.top10HolderPct;
  const badges = new Set((token.badges ?? []).map((b) => b.id));
  const highLiq = envNum("RUG_HIGH_MIN_LIQ", 8_000);
  const highTop10 = envNum("RUG_HIGH_TOP10", 50);
  const medTop10 = envNum("RUG_MED_TOP10", 35);
  const highRiskScore = envNum("RUG_HIGH_RISK_SCORE", 60);

  if (token.safety.rugged) high.push("Flagged rugged");
  if (token.safety.mintAuthorityRevoked === false) high.push("Mint authority still active");
  if (token.safety.freezeAuthorityRevoked === false) high.push("Freeze authority still active");
  if (top10 != null && top10 >= highTop10) high.push(`Top 10 holders ${top10.toFixed(0)}%`);
  if ((token.safety.riskScore ?? 0) >= highRiskScore) high.push("Elevated RugCheck risk");
  if (token.safety.lpLockedPct != null && token.safety.lpLockedPct < 5 && liq < envNum("QUALITY_MIN_LIQ", 5_000)) {
    high.push("LP pulled and liquidity thin");
  }
  if (liq > 0 && liq < highLiq && (token.heuristics.botLike || token.heuristics.washLike)) {
    high.push("Thin liquidity with bot or wash flow");
  }
  if ((token.safety.creatorBalancePct ?? 0) >= 15) high.push("Creator still holds a large share");
  if (badges.has("bundled")) high.push("Bundled launch");
  if (badges.has("dev-sell")) high.push("Dev selling");

  if (high.length) return { level: "high", reasons: high };

  if (top10 != null && top10 >= medTop10) reasons.push(`Top 10 holders ${top10.toFixed(0)}%`);
  if (token.heuristics.botLike) reasons.push("Bot-like flow");
  if (token.heuristics.washLike) reasons.push("Wash-like flow");
  if (liq > 0 && liq < envNum("RUG_MED_LIQ", 10_000)) reasons.push("Liquidity under $10k");
  if (token.safety.lpLockedOrBurned === false) reasons.push("LP not locked or burned");
  if (token.safety.creatorFlags.length) reasons.push("Creator flag");
  if ((token.safety.creatorBalancePct ?? 0) >= 8) reasons.push("Creator still holding");
  if ((token.safety.riskScore ?? 0) >= 30) reasons.push("Moderate RugCheck risk");
  if (badges.has("dev-history")) reasons.push("Serial launcher");
  if (badges.has("snipers")) reasons.push("Sniper activity");
  if (badges.has("dev-hold")) reasons.push("Dev still holding");

  if (reasons.length) return { level: "med", reasons };
  return { level: "low", reasons: [] };
}

export function applyRugRisk<T extends RadarToken>(token: T): T {
  const risk = computeRugRisk(token);
  token.rugRisk = risk.level;
  token.rugReasons = risk.reasons;
  return token;
}

function envFlag(name: string, fallback: boolean): boolean {
  const raw = process.env[name];
  if (raw == null || raw === "") return fallback;
  return !["0", "false", "no", "off"].includes(raw.toLowerCase());
}

export function hardRugFlags(token: RadarToken): string[] {
  const flags: string[] = [];
  const top10 = token.safety.top10HolderPct;
  const badges = new Set((token.badges ?? []).map((b) => b.id));
  if (token.rugRisk === "high") flags.push(...(token.rugReasons ?? []));
  if (token.safety.rugged) flags.push("Flagged rugged");
  if (token.safety.mintAuthorityRevoked === false) flags.push("Mint authority still active");
  if (token.safety.freezeAuthorityRevoked === false) flags.push("Freeze authority still active");
  if (top10 != null && top10 >= envNum("RUG_HIGH_TOP10", 50)) flags.push(`Top 10 holders ${top10.toFixed(0)}%`);
  if (badges.has("bundled")) flags.push("Bundled launch");
  if (badges.has("dev-sell")) flags.push("Dev selling");
  if (token.graduated && token.safety.lpLockedOrBurned === false) flags.push("LP unlocked on graduated pool");
  return [...new Set(flags)];
}

function softMedReason(reason: string, token: RadarToken): boolean {
  if (reason.startsWith("Top 10 holders")) {
    const top10 = token.safety.top10HolderPct ?? 100;
    return top10 < envNum("RUG_HIGH_TOP10", 50);
  }
  if (reason === "Liquidity under $10k") {
    const liq = token.liquidityUsd ?? 0;
    return liq >= envNum("RUG_SOFT_MIN_LIQ", 8_000) && token.graduated !== true;
  }
  if (reason === "LP not locked or burned") return token.graduated !== true;
  return (
    reason === "Creator flag" ||
    reason === "Serial launcher" ||
    reason === "Creator still holding" ||
    reason === "Moderate RugCheck risk" ||
    reason === "Dev still holding"
  );
}

export function telegramEligible(token: RadarToken): boolean {
  if (hardRugFlags(token).length) return false;
  const minScore = envNum("TELEGRAM_MIN_SCORE", 70);
  if (token.rugRisk === "low") return token.score >= minScore;
  if (token.rugRisk !== "med" || !envFlag("TELEGRAM_ALLOW_SOFT_MED", true)) return false;
  const medMin = envNum("TELEGRAM_MED_MIN_SCORE", 75);
  if (token.score < medMin) return false;
  const reasons = token.rugReasons ?? [];
  return reasons.length > 0 && reasons.every((reason) => softMedReason(reason, token));
}
