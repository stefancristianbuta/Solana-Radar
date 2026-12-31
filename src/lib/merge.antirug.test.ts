import assert from "node:assert/strict";
import test from "node:test";
import { mergeToken } from "./merge";
import type { JupToken } from "./sources/jupiter";
import type { RugReport } from "./sources/rugcheck";

test("merge extracts rugcheck insider graph, creator balance, and Jupiter isSus", () => {
  const mint = "MergeMint111111111111111111111111111pump";
  const jup: JupToken = {
    id: mint,
    launchpad: "pump.fun",
    organicScore: 0,
    usdPrice: 0.001,
    liquidity: 12_000,
    mcap: 80_000,
    audit: { isSus: true, devMints: 4, mintAuthorityDisabled: true, freezeAuthorityDisabled: true },
  };
  const rug: RugReport = {
    mint,
    creator: "F7hdPHjqrxrEfHJNPhq9s8jqZd9pHvsSSyg7awFjNF5G",
    creatorBalance: 710_000,
    token: { supply: 1_000_000, decimals: 6, mintAuthority: null, freezeAuthority: null },
    mintAuthority: null,
    freezeAuthority: null,
    graphInsidersDetected: 1975,
    insiderNetworks: [{ id: "n1" }, { id: "n2" }],
    topHolders: [
      { address: "a", owner: "a", pct: 62, insider: false },
      { address: "b", owner: "b", pct: 10, insider: false },
    ],
    risks: [{ name: "Single holder ownership", level: "danger" }],
    totalHolders: 40,
    launchpad: { name: "Pump.Fun", platform: "pump_fun" },
    markets: [{ lp: { lpLockedPct: 100 } }],
  };
  const merged = mergeToken({ mint, dsPairs: [], jup, rug });
  assert.ok(merged);
  assert.equal(merged?.safety.creatorBalancePct, 71);
  assert.equal(merged?.safety.graphInsidersDetected, 1975);
  assert.equal(merged?.safety.insiderNetworkCount, 2);
  assert.equal(merged?.safety.jupiterSus, true);
  assert.equal(merged?.safety.devMints, 4);
  assert.equal(merged?.organicScore, 0);
  assert.equal(merged?.safety.top1HolderPct, 62);
  assert.equal(merged?.launchPlatform, "pump.fun");
});

test("PumpSwap dex id is not labeled pump.fun when launchpad is missing", () => {
  const mint = "DirectAmmMint1111111111111111111111111111";
  const merged = mergeToken({
    mint,
    dsPairs: [
      {
        chainId: "solana",
        dexId: "pumpswap",
        url: "https://dexscreener.com/solana/pair",
        pairAddress: "pair",
        baseToken: { address: mint, name: "X", symbol: "X" },
        quoteToken: { address: "SOL", name: "SOL", symbol: "SOL" },
        priceUsd: "0.01",
        liquidity: { usd: 12_000 },
        marketCap: 80_000,
      },
    ],
    jup: { id: mint, usdPrice: 0.01, liquidity: 12_000, mcap: 80_000 },
  });
  assert.ok(merged);
  assert.notEqual(merged?.launchPlatform, "pump.fun");
});
