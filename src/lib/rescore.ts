import { applyRugRisk } from "./rug";
import { applyFullSafety, getFullSafety } from "./safetyCache";
import { scoreToken } from "./score";
import type { RadarToken } from "./types";

export function refreshScoreAndRisk(token: RadarToken): RadarToken {
  const snap = getFullSafety(token.address);
  if (snap) applyFullSafety(token, snap);
  const scored = scoreToken(token);
  token.tags = scored.tags;
  token.heuristics = scored.heuristics;
  token.scoreBreakdown = scored.scoreBreakdown;
  let score = scored.score;
  if (token.badges?.some((b) => b.id === "smart")) score = Math.min(100, score + 6);
  if (token.badges?.length) {
    const softPenalty = token.badges.some((b) => b.id === "dev-sell" || b.id === "bundled") ? 4 : 2;
    score = Math.max(0, score - softPenalty);
  }
  token.score = score;
  return applyRugRisk(token);
}
