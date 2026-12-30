import { getDb } from "./db";
import { recordFailure, recordSuccess } from "./telemetry/registry";
import type { RadarToken, RugRiskLevel } from "./types";

export interface TrackedCoin {
  mint: string;
  symbol: string;
  name: string;
  logo: string;
  detectedAt: string;
  mcapAtDetection: number | null;
  peakMcap: number | null;
  peakMultiple: number | null;
  currentMcap: number | null;
  currentPrice: number | null;
  scoreAtDetection: number | null;
  ageAtDetection: number | null;
  rugRiskAtDetection: RugRiskLevel | null;
  detection: Record<string, unknown> | null;
}

export interface TrackRecordQuery {
  limit?: number;
  offset?: number;
  since?: string | null;
}

export interface TrackRecordPayload {
  generatedAt: string;
  summary: {
    coins: number;
    hitRate2x: number | null;
    hitRate5x: number | null;
    hitRate10x: number | null;
    medianPeakMultiple: number | null;
  };
  page: { limit: number; offset: number; total: number; since: string | null };
  coins: TrackedCoin[];
}

export function saneMarketCap(token: { marketCap?: number | null; fdv?: number | null; priceUsd?: number | null; liquidityUsd?: number | null }): number | null {
  const mcap = token.marketCap ?? null;
  const fdv = token.fdv ?? null;
  const price = token.priceUsd ?? null;
  const liq = token.liquidityUsd ?? 0;
  const candidate = mcap ?? fdv;
  if (candidate == null) return null;
  if (price != null && price > 0) {
    const implied = candidate / price;
    const looksLikeSupplyTimesPrice = implied > 5e8 && implied < 2e9;
    if (looksLikeSupplyTimesPrice && liq < 500 && candidate > 1_000_000) return null;
  }
  if (liq < 500 && candidate > 1_000_000) return null;
  return candidate;
}

export function acceptMcapUpdate(
  prevMcap: number | null,
  nextMcap: number | null,
  token: { liquidityUsd?: number | null; jupMcap?: number | null },
): boolean {
  if (nextMcap == null) return false;
  if (prevMcap == null || prevMcap <= 0) return true;
  const jump = nextMcap / prevMcap;
  if (jump <= 50 && jump >= 1 / 50) return true;
  const confirmed =
    token.jupMcap != null && token.jupMcap > 0 && Math.abs(token.jupMcap - nextMcap) / nextMcap <= 0.25;
  const liquid = (token.liquidityUsd ?? 0) >= 5_000;
  return confirmed || liquid;
}

function num(v: unknown): number | null {
  if (v == null) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function envNum(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw == null || raw === "") return fallback;
  const n = Number(raw);
  return Number.isFinite(n) ? n : fallback;
}

export function isEarlyCoin(token: { marketCap?: number | null; fdv?: number | null; ageMs?: number | null }): boolean {
  const mc = token.marketCap ?? token.fdv ?? 0;
  const maxMc = envNum("EARLY_MAX_MCAP", 2_000_000);
  const maxAge = envNum("EARLY_MAX_AGE_MS", 7 * 24 * 3_600_000);
  if (mc > maxMc) return false;
  if (token.ageMs != null && token.ageMs > maxAge) return false;
  return true;
}

function detectionSnapshot(token: RadarToken): string {
  return JSON.stringify({
    score: token.score,
    scoreBreakdown: token.scoreBreakdown ?? [],
    rugRisk: token.rugRisk,
    rugReasons: token.rugReasons ?? [],
    ageMs: token.ageMs,
    marketCap: token.marketCap ?? token.fdv,
    liquidityUsd: token.liquidityUsd,
    volumeAcceleration: token.volumeAcceleration,
    buySellRatioH1: token.buySellRatioH1,
    txCountH1: token.txCountH1,
    uniqueTradersH1: token.heuristics?.uniqueTradersH1 ?? null,
    avgTradeUsdH1: token.heuristics?.avgTradeUsdH1 ?? null,
    washLike: token.heuristics?.washLike ?? null,
    botLike: token.heuristics?.botLike ?? null,
    realTraderLike: token.heuristics?.realTraderLike ?? null,
    top10HolderPct: token.safety?.top10HolderPct ?? null,
    lpLockedPct: token.safety?.lpLockedPct ?? null,
    mintAuthorityRevoked: token.safety?.mintAuthorityRevoked ?? null,
    freezeAuthorityRevoked: token.safety?.freezeAuthorityRevoked ?? null,
    creatorFlags: token.safety?.creatorFlags ?? [],
    creatorBalancePct: token.safety?.creatorBalancePct ?? null,
    rugged: token.safety?.rugged ?? null,
    riskScore: token.safety?.riskScore ?? null,
    tags: (token.tags ?? []).map((t) => t.id),
    badges: (token.badges ?? []).map((b) => b.id),
  });
}

export async function recordFeed(tokens: RadarToken[]): Promise<void> {
  const t0 = Date.now();
  try {
    const db = await getDb();
    const now = new Date().toISOString();
    let saved = 0;
    let failed = 0;
    let lastError: unknown = null;
    const existingRows = tokens.length
      ? await db.all<{
          mint: string;
          peak_mcap: number | null;
          peak_price: number | null;
          peak_at: string | null;
          current_mcap: number | null;
          mcap_at_detection: number | null;
        }>(
          `SELECT mint, peak_mcap, peak_price, peak_at, current_mcap, mcap_at_detection FROM coins WHERE mint IN (${tokens.map((_, i) => `$${i + 1}`).join(",")})`,
          tokens.map((token) => token.address),
        )
      : [];
    const existingByMint = new Map(existingRows.map((row) => [row.mint, row]));
    for (const token of tokens) {
      try {
        const mcap = saneMarketCap(token);
        const existing = existingByMint.has(token.address) ? [existingByMint.get(token.address)!] : [];
        if (!existing.length) {
          if (!isEarlyCoin(token)) continue;
          await db.run(
            `INSERT INTO coins (
              mint, symbol, name, logo_url, detected_at, mcap_at_detection, liq_at_detection,
              score_at_detection, price_at_detection, peak_mcap, peak_price, peak_at,
              current_mcap, current_price, current_liq, current_score, updated_at,
              age_at_detection, rug_risk_at_detection, detection_json
            ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20)`,
            [
              token.address,
              token.symbol,
              token.name,
              token.logoUrl,
              now,
              mcap,
              token.liquidityUsd,
              token.score,
              token.priceUsd,
              mcap,
              token.priceUsd,
              now,
              mcap,
              token.priceUsd,
              token.liquidityUsd,
              token.score,
              now,
              token.ageMs,
              token.rugRisk ?? null,
              detectionSnapshot(token),
            ],
          );
        } else {
          const prevMcap = num(existing[0].current_mcap) ?? num(existing[0].mcap_at_detection);
          if (!acceptMcapUpdate(prevMcap, mcap, token)) {
            saved += 1;
            continue;
          }
          const prevPeak = num(existing[0].peak_mcap) ?? 0;
          const peaked = mcap != null && mcap > prevPeak;
          const peakMcap = peaked ? mcap : num(existing[0].peak_mcap);
          const peakPrice = peaked ? token.priceUsd : num(existing[0].peak_price);
          const peakAt = peaked ? now : existing[0].peak_at;
          await db.run(
            `UPDATE coins SET symbol=$2, name=$3, logo_url=$4, current_mcap=$5, current_price=$6,
             current_liq=$7, current_score=$8, peak_mcap=$9, peak_price=$10, peak_at=$11, updated_at=$12
             WHERE mint=$1`,
            [
              token.address,
              token.symbol,
              token.name,
              token.logoUrl,
              mcap,
              token.priceUsd,
              token.liquidityUsd,
              token.score,
              peakMcap,
              peakPrice,
              peakAt,
              now,
            ],
          );
        }
        saved += 1;
      } catch (err) {
        failed += 1;
        lastError = err;
      }
    }
    if (failed) {
      recordFailure("history", lastError ?? new Error(`${failed} coin updates failed`), {
        latencyMs: Date.now() - t0,
      });
    }
    if (saved) recordSuccess("history", { latencyMs: Date.now() - t0, items: saved });
    if (!saved && !failed) recordSuccess("history", { latencyMs: Date.now() - t0, items: 0 });
  } catch (err) {
    recordFailure("history", err, { latencyMs: Date.now() - t0 });
  }
}

function median(values: number[]): number | null {
  if (!values.length) return null;
  const sorted = values.slice().sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function parseDetection(raw: string | null): Record<string, unknown> | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return null;
  }
}

function mapCoin(row: {
  mint: string;
  symbol: string;
  name: string;
  logo_url: string;
  detected_at: string;
  mcap_at_detection: number | null;
  peak_mcap: number | null;
  current_mcap: number | null;
  current_price: number | null;
  score_at_detection: number | null;
  age_at_detection?: number | null;
  rug_risk_at_detection?: string | null;
  detection_json?: string | null;
}): TrackedCoin {
  const start = num(row.mcap_at_detection);
  const peak = num(row.peak_mcap);
  const multiple = start && peak && start > 0 ? peak / start : null;
  const risk = row.rug_risk_at_detection;
  return {
    mint: row.mint,
    symbol: row.symbol,
    name: row.name,
    logo: row.logo_url || `/api/logo/${row.mint}`,
    detectedAt: row.detected_at,
    mcapAtDetection: start,
    peakMcap: peak,
    peakMultiple: multiple,
    currentMcap: num(row.current_mcap),
    currentPrice: num(row.current_price),
    scoreAtDetection: num(row.score_at_detection),
    ageAtDetection: num(row.age_at_detection),
    rugRiskAtDetection: risk === "low" || risk === "med" || risk === "high" ? risk : null,
    detection: parseDetection(row.detection_json ?? null),
  };
}

export async function getTrackRecord(query: number | TrackRecordQuery = 60): Promise<TrackRecordPayload> {
  const opts = typeof query === "number" ? { limit: query } : query;
  const limit = Math.max(1, Math.min(1000, Math.floor(opts.limit ?? 100)));
  const offset = Math.max(0, Math.floor(opts.offset ?? 0));
  const since = opts.since?.trim() || null;
  const db = await getDb();

  const where = since ? "WHERE detected_at >= $1" : "";
  const countRows = since
    ? await db.all<{ n: number }>(`SELECT COUNT(*) AS n FROM coins ${where}`, [since])
    : await db.all<{ n: number }>("SELECT COUNT(*) AS n FROM coins");
  const total = Number(countRows[0]?.n ?? 0);

  const rows = since
    ? await db.all<Parameters<typeof mapCoin>[0]>(
        `SELECT * FROM coins ${where} ORDER BY detected_at DESC LIMIT $2 OFFSET $3`,
        [since, limit, offset],
      )
    : await db.all<Parameters<typeof mapCoin>[0]>(
        "SELECT * FROM coins ORDER BY detected_at DESC LIMIT $1 OFFSET $2",
        [limit, offset],
      );

  const summaryRows = since
    ? await db.all<{ mcap_at_detection: number | null; peak_mcap: number | null }>(
        `SELECT mcap_at_detection, peak_mcap FROM coins ${where}`,
        [since],
      )
    : await db.all<{ mcap_at_detection: number | null; peak_mcap: number | null }>(
        "SELECT mcap_at_detection, peak_mcap FROM coins",
      );

  const coins = rows.map(mapCoin);
  const multiples = summaryRows
    .map((row) => {
      const start = num(row.mcap_at_detection);
      const peak = num(row.peak_mcap);
      return start && peak && start > 0 ? peak / start : null;
    })
    .filter((n): n is number => n != null);
  const rate = (x: number) => (multiples.length ? multiples.filter((m) => m >= x).length / multiples.length : null);

  return {
    generatedAt: new Date().toISOString(),
    summary: {
      coins: total,
      hitRate2x: rate(2),
      hitRate5x: rate(5),
      hitRate10x: rate(10),
      medianPeakMultiple: median(multiples),
    },
    page: { limit, offset, total, since },
    coins,
  };
}

export function trackRecordCsv(coins: TrackedCoin[]): string {
  const header = [
    "symbol",
    "name",
    "mint",
    "logo",
    "detectedAt",
    "mcapAtDetection",
    "peakMcap",
    "peakMultiple",
    "currentMcap",
    "scoreAtDetection",
    "ageAtDetection",
    "rugRiskAtDetection",
    "detection",
  ];
  const escape = (value: unknown) => {
    const text = value == null ? "" : String(value);
    return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  const lines = [header.join(",")];
  for (const coin of coins) {
    lines.push(
      [
        coin.symbol,
        coin.name,
        coin.mint,
        coin.logo,
        coin.detectedAt,
        coin.mcapAtDetection,
        coin.peakMcap,
        coin.peakMultiple,
        coin.currentMcap,
        coin.scoreAtDetection,
        coin.ageAtDetection,
        coin.rugRiskAtDetection,
        coin.detection ? JSON.stringify(coin.detection) : "",
      ]
        .map(escape)
        .join(","),
    );
  }
  return lines.join("\n");
}

export async function coinsThatDid(multiple: number): Promise<string[]> {
  const db = await getDb();
  const rows = await db.all<{ mint: string; mcap_at_detection: number; peak_mcap: number }>(
    "SELECT mint, mcap_at_detection, peak_mcap FROM coins WHERE mcap_at_detection > 0 AND peak_mcap / mcap_at_detection >= $1",
    [multiple],
  );
  return rows.map((r) => r.mint);
}

export async function alertedCoinMoves(sinceIso: string): Promise<
  { mint: string; symbol: string; mcapAtDetection: number | null; peakMcap: number | null; currentMcap: number | null }[]
> {
  const db = await getDb();
  const rows = await db.all<{
    mint: string;
    symbol: string;
    mcap_at_detection: number | null;
    peak_mcap: number | null;
    current_mcap: number | null;
  }>(
    `SELECT c.mint, c.symbol, c.mcap_at_detection, c.peak_mcap, c.current_mcap
     FROM coins c
     INNER JOIN alerts a ON a.mint = c.mint AND a.kind = 'new' AND a.sent_at >= $1`,
    [sinceIso],
  );
  return rows.map((row) => ({
    mint: row.mint,
    symbol: row.symbol,
    mcapAtDetection: num(row.mcap_at_detection),
    peakMcap: num(row.peak_mcap),
    currentMcap: num(row.current_mcap),
  }));
}

export async function alertsSince(iso: string): Promise<number> {
  const db = await getDb();
  const rows = await db.all<{ n: number }>(
    "SELECT COUNT(*) AS n FROM alerts WHERE sent_at >= $1 AND (kind = $2 OR kind = $3)",
    [iso, "new", "exit"],
  );
  return Number(rows[0]?.n ?? 0);
}
