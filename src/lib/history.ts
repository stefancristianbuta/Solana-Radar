import { getDb } from "./db";
import { recordFailure, recordSuccess } from "./telemetry/registry";
import type { RadarToken } from "./types";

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
  coins: TrackedCoin[];
}

function num(v: unknown): number | null {
  if (v == null) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

export async function recordFeed(tokens: RadarToken[]): Promise<void> {
  const t0 = Date.now();
  try {
    const db = await getDb();
    const now = new Date().toISOString();
    let saved = 0;
    let failed = 0;
    let lastError: unknown = null;
    for (const token of tokens) {
      try {
        const mcap = token.marketCap ?? token.fdv;
        const existing = await db.all<{
          mint: string;
          peak_mcap: number | null;
          peak_price: number | null;
          peak_at: string | null;
        }>("SELECT mint, peak_mcap, peak_price, peak_at FROM coins WHERE mint = $1", [token.address]);
        if (!existing.length) {
          await db.run(
            `INSERT INTO coins (
              mint, symbol, name, logo_url, detected_at, mcap_at_detection, liq_at_detection,
              score_at_detection, price_at_detection, peak_mcap, peak_price, peak_at,
              current_mcap, current_price, current_liq, current_score, updated_at
            ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)`,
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
            ],
          );
        } else {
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

export async function getTrackRecord(limit = 60): Promise<TrackRecordPayload> {
  const db = await getDb();
  const rows = await db.all<{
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
  }>("SELECT * FROM coins ORDER BY detected_at DESC LIMIT $1", [limit]);

  const coins: TrackedCoin[] = rows.map((row) => {
    const start = num(row.mcap_at_detection);
    const peak = num(row.peak_mcap);
    const multiple = start && peak && start > 0 ? peak / start : null;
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
    };
  });

  const multiples = coins.map((c) => c.peakMultiple).filter((n): n is number => n != null);
  const rate = (x: number) => (multiples.length ? multiples.filter((m) => m >= x).length / multiples.length : null);

  return {
    generatedAt: new Date().toISOString(),
    summary: {
      coins: coins.length,
      hitRate2x: rate(2),
      hitRate5x: rate(5),
      hitRate10x: rate(10),
      medianPeakMultiple: median(multiples),
    },
    coins,
  };
}

export async function coinsThatDid(multiple: number): Promise<string[]> {
  const db = await getDb();
  const rows = await db.all<{ mint: string; mcap_at_detection: number; peak_mcap: number }>(
    "SELECT mint, mcap_at_detection, peak_mcap FROM coins WHERE mcap_at_detection > 0 AND peak_mcap / mcap_at_detection >= $1",
    [multiple],
  );
  return rows.map((r) => r.mint);
}
