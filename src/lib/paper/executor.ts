import { sideFeeBps } from "./config";

/**
 * Paper fills only. A live executor can implement the same shape later.
 * This module never signs, never holds a key, and never calls a swap API.
 */
export interface FillRequest {
  side: "buy" | "sell";
  mint: string;
  priceUsd: number;
  liquidityUsd: number;
  solAmount?: number;
  tokenAmount?: number;
  solUsd: number;
  feeBpsOverride: number | null;
  entryDelayBps: number;
}

export interface FillResult {
  priceUsd: number;
  solAmount: number;
  tokenAmount: number;
  feeSol: number;
  slippageBps: number;
}

export interface TradeExecutor {
  readonly kind: "paper";
  fill(request: FillRequest): FillResult;
}

export function slippageBps(liquidityUsd: number, notionalUsd: number): number {
  const liq = Math.max(500, Number.isFinite(liquidityUsd) ? liquidityUsd : 0);
  const notional = Math.max(0, Number.isFinite(notionalUsd) ? notionalUsd : 0);
  // Approximate a constant-product pool with half of TVL on the input side.
  // This is intentionally conservative because the exact reserve ratio is unavailable.
  const inputReserve = liq / 2;
  const curveImpact = inputReserve > 0 ? notional / (inputReserve + notional) : 1;
  const base = liq >= 50_000 ? 15 : 40;
  return Math.min(900, Math.max(10, base + Math.round(curveImpact * 10_000)));
}

export const paperExecutor: TradeExecutor = {
  kind: "paper",
  fill(request) {
    if (request.priceUsd <= 0) {
      return { priceUsd: 0, solAmount: 0, tokenAmount: request.tokenAmount ?? 0, feeSol: 0, slippageBps: 0 };
    }
    const feeBps = sideFeeBps(request.liquidityUsd, request.feeBpsOverride);
    const feeFrac = Math.max(0, feeBps) / 10_000;
    if (request.side === "buy") {
      const solIn = request.solAmount ?? 0;
      const notional = solIn * request.solUsd;
      const slip = slippageBps(request.liquidityUsd, notional);
      const delay = Math.max(0, request.entryDelayBps) / 10_000;
      const fillPrice = request.priceUsd * (1 + slip / 10_000 + delay);
      const feeSol = solIn * feeFrac;
      const tokenAmount = fillPrice > 0 ? ((solIn - feeSol) * request.solUsd) / fillPrice : 0;
      return { priceUsd: fillPrice, solAmount: solIn, tokenAmount, feeSol, slippageBps: slip };
    }
    const tokenAmount = request.tokenAmount ?? 0;
    const notional = tokenAmount * request.priceUsd;
    const slip = slippageBps(request.liquidityUsd, notional);
    const fillPrice = request.priceUsd * (1 - slip / 10_000);
    const grossSol = request.solUsd > 0 ? (tokenAmount * fillPrice) / request.solUsd : 0;
    const feeSol = grossSol * feeFrac;
    return {
      priceUsd: fillPrice,
      solAmount: Math.max(0, grossSol - feeSol),
      tokenAmount,
      feeSol,
      slippageBps: slip,
    };
  },
};

export function getExecutor(): TradeExecutor {
  return paperExecutor;
}
