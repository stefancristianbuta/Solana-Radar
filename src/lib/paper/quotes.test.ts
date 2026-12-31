import assert from "node:assert/strict";
import test from "node:test";
import { fetchPositionQuotes, paperJupiterCallCount, resetPaperJupiterCallCount } from "./quotes";

test("price without liquidity does not call Jupiter every cycle when a hint exists", async () => {
  resetPaperJupiterCallCount();
  let jupCalls = 0;
  const fetchers = {
    fetchDs: async () => [
      {
        chainId: "solana",
        dexId: "pumpfun",
        url: "https://dexscreener.com/solana/voxol",
        pairAddress: "pair",
        baseToken: { address: "VOXOL", name: "VOXOL", symbol: "VOXOL" },
        quoteToken: { address: "SOL", name: "SOL", symbol: "SOL" },
        priceUsd: "0.00012",
      },
    ],
    fetchJup: async () => {
      jupCalls += 1;
      return [{ id: "VOXOL", usdPrice: 0.00012, liquidity: 5944 }];
    },
  };
  const hints = new Map<string, number | null>([["VOXOL", 5944]]);
  await fetchPositionQuotes(["VOXOL"], { fresh: true, liquidityHints: hints, fetchers });
  await fetchPositionQuotes(["VOXOL"], { fresh: true, liquidityHints: hints, fetchers });
  assert.equal(jupCalls, 0);
  assert.equal(paperJupiterCallCount(), 0);
});

test("Jupiter liquidity lookup is cached for 60s when no hint exists", async () => {
  resetPaperJupiterCallCount();
  let jupCalls = 0;
  const fetchers = {
    fetchDs: async () => [
      {
        chainId: "solana",
        dexId: "pumpfun",
        url: "https://dexscreener.com/solana/voxol",
        pairAddress: "pair",
        baseToken: { address: "VOXOL2", name: "VOXOL", symbol: "VOXOL" },
        quoteToken: { address: "SOL", name: "SOL", symbol: "SOL" },
        priceUsd: "0.00012",
      },
    ],
    fetchJup: async () => {
      jupCalls += 1;
      return [{ id: "VOXOL2", usdPrice: 0.00012, liquidity: 1200 }];
    },
  };
  const first = await fetchPositionQuotes(["VOXOL2"], { fresh: true, fetchers });
  const second = await fetchPositionQuotes(["VOXOL2"], { fresh: true, fetchers });
  assert.equal(jupCalls, 1);
  assert.equal(first.quotes.get("VOXOL2")?.liquidityUsd, 1200);
  assert.equal(second.quotes.get("VOXOL2")?.liquidityUsd, 1200);
});


test("missing DEX pair is not treated as a confirmed dead pool when Jupiter is unavailable", async () => {
  resetPaperJupiterCallCount();
  const result = await fetchPositionQuotes(["MINT_UNKNOWN"], {
    fresh: true,
    fetchers: {
      fetchDs: async () => [],
      fetchJup: async () => {
        throw new Error("Jupiter unavailable");
      },
    },
  });
  assert.equal(result.quotes.get("MINT_UNKNOWN")?.poolGone, false);
});
