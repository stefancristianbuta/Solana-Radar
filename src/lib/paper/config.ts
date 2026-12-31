import { createHash } from "node:crypto";
export interface PaperConfig {
  enabled: boolean;
  telegramEnabled: boolean;
  startingSol: number;
  positionSol: number;
  baselinePositionSol: number;
  maxOpen: number;
  baselineMaxOpen: number;
  cooldownMs: number;
  feeBpsOverride: number | null;
  stopLossPct: number;
  takeProfitMultiple: number;
  ladder4x: number;
  ladder8x: number;
  trailPct: number;
  drainPct: number;
  earlyHoldMs: number;
  survivorHoldMs: number;
  staleMs: number;
  quoteFailExitMs: number;
  quoteFailLimit: number;
  staleHaircutPct: number;
  entryDelayBps: number;
  telegramMaxPerHour: number;
  safeMinScore: number;
  safe65MinScore: number;
  safeMinLiq: number;
  safeMaxTop10: number;
  momentumMinScore: number;
  momentumBuyShare: number;
  momentumVolMcap: number;
  momentumSpike: number;
  momentumMinAgeMs: number;
  survivorMinAgeMs: number;
  survivorMinScore: number;
  survivorMinLiq: number;
  maxAgeMs: number;
  slCooldownMs: number;
  dailyDrawdownPct: number;
  deskSizePct: number;
  deskMaxOpen: number;
  deskStopLossPct: number;
  deskTrailPct: number;
  deskHoldMs: number;
  deskMinAgeMs: number;
  deskMaxAgeMs: number;
  repriceMs: number;
}

function num(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw == null || raw === "") return fallback;
  const value = Number(raw);
  return Number.isFinite(value) ? value : fallback;
}

function flag(name: string, fallback: boolean): boolean {
  const raw = process.env[name];
  if (raw == null || raw === "") return fallback;
  return !["0", "false", "no", "off"].includes(raw.toLowerCase());
}

export function paperConfig(): PaperConfig {
  const maxAgeH = num("PAPER_MAX_AGE_H", 6);
  const feeRaw = process.env.PAPER_FEE_BPS;
  return {
    enabled: flag("PAPER_TRADING_ENABLED", true),
    telegramEnabled: flag("PAPER_TELEGRAM_ENABLED", true),
    startingSol: num("PAPER_STARTING_SOL", 10),
    positionSol: num("PAPER_POSITION_SOL", 1),
    baselinePositionSol: num("PAPER_BASELINE_POSITION_SOL", 1),
    maxOpen: Math.max(1, Math.round(num("PAPER_MAX_OPEN", 4))),
    baselineMaxOpen: Math.max(1, Math.round(num("PAPER_BASELINE_MAX_OPEN", 8))),
    cooldownMs: Math.max(0, num("PAPER_COOLDOWN_MS", 90_000)),
    feeBpsOverride: feeRaw == null || feeRaw === "" ? null : num("PAPER_FEE_BPS", 150),
    stopLossPct: num("PAPER_STOP_LOSS_PCT", 20),
    takeProfitMultiple: num("PAPER_TAKE_PROFIT_X", 2),
    ladder4x: num("PAPER_LADDER_4X", 4),
    ladder8x: num("PAPER_LADDER_8X", 8),
    trailPct: num("PAPER_TRAIL_PCT", 25),
    drainPct: num("PAPER_LIQ_DRAIN_PCT", 28),
    earlyHoldMs: Math.max(1, num("PAPER_EARLY_HOLD_H", 4)) * 3_600_000,
    survivorHoldMs: Math.max(1, num("PAPER_SURVIVOR_HOLD_H", 24)) * 3_600_000,
    staleMs: Math.max(30_000, num("PAPER_STALE_MS", 120_000)),
    quoteFailExitMs: Math.max(5 * 60_000, num("PAPER_QUOTE_FAIL_EXIT_MS", 30 * 60_000)),
    quoteFailLimit: Math.max(3, Math.round(num("PAPER_QUOTE_FAIL_LIMIT", 8))),
    staleHaircutPct: Math.min(50, Math.max(0, num("PAPER_STALE_HAIRCUT_PCT", 5))),
    entryDelayBps: num("PAPER_ENTRY_DELAY_BPS", 40),
    telegramMaxPerHour: Math.max(1, Math.round(num("PAPER_TELEGRAM_MAX_PER_HOUR", 12))),
    safeMinScore: num("PAPER_SAFE_MIN_SCORE", 70),
    safe65MinScore: num("PAPER_SAFE65_MIN_SCORE", 65),
    safeMinLiq: num("PAPER_SAFE_MIN_LIQ", 10_000),
    safeMaxTop10: num("PAPER_SAFE_MAX_TOP10", 25),
    momentumMinScore: num("PAPER_MOMENTUM_MIN_SCORE", 0),
    momentumBuyShare: num("PAPER_MOMENTUM_BUY_SHARE", 0.8),
    momentumVolMcap: num("PAPER_MOMENTUM_VOL_MCAP", 0.6),
    momentumSpike: num("PAPER_MOMENTUM_SPIKE", 3),
    momentumMinAgeMs: num("PAPER_MOMENTUM_MIN_AGE_MS", 8 * 60_000),
    survivorMinAgeMs: num("PAPER_SURVIVOR_MIN_AGE_MS", 6 * 3_600_000),
    survivorMinScore: num("PAPER_SURVIVOR_MIN_SCORE", 60),
    survivorMinLiq: num("PAPER_SURVIVOR_MIN_LIQ", 5_000),
    maxAgeMs: Math.max(1, maxAgeH) * 3_600_000,
    slCooldownMs: Math.max(0, num("PAPER_SL_COOLDOWN_MS", 30 * 60_000)),
    dailyDrawdownPct: num("PAPER_DAILY_DD_PCT", 30),
    deskSizePct: num("PAPER_DESK_SIZE_PCT", 10),
    deskMaxOpen: Math.max(1, Math.round(num("PAPER_DESK_MAX_OPEN", 3))),
    deskStopLossPct: num("PAPER_DESK_STOP_LOSS_PCT", 25),
    deskTrailPct: num("PAPER_DESK_TRAIL_PCT", 30),
    deskHoldMs: Math.max(1, num("PAPER_DESK_HOLD_H", 2)) * 3_600_000,
    deskMinAgeMs: num("PAPER_DESK_MIN_AGE_MS", 10 * 60_000),
    deskMaxAgeMs: num("PAPER_DESK_MAX_AGE_MS", 60 * 60_000),
    repriceMs: Math.max(1_000, num("PAPER_REPRICE_MS", 1_000)),
  };
}

export function viennaSessionKey(now = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Vienna",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "00";
  const hour = Number(get("hour"));
  const day = `${get("year")}-${get("month")}-${get("day")}`;
  if (hour >= 8) return day;
  const prev = new Date(now.getTime() - 24 * 3_600_000);
  return viennaSessionKey(prev);
}

export function sideFeeBps(liquidityUsd: number, override: number | null): number {
  if (override != null) return override;
  return liquidityUsd >= 50_000 ? 150 : 300;
}

export function paperConfigFingerprint(cfg: PaperConfig): string {
  return createHash("sha256").update(JSON.stringify(cfg)).digest("hex").slice(0, 12);
}
