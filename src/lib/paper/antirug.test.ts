import assert from "node:assert/strict";
import test from "node:test";
import { paperConfig, paperConfigFingerprint } from "./config";
import {
  antiRugRejectReason,
  clearProtectiveBuffer,
  deskFailClosedReason,
  noteProtectiveSample,
  protectiveExitReason,
  top10Of,
  top1Of,
} from "./antirug";
import { deskRejectReason, positionSolFor, strategyRejectReason } from "./strategies";
import type { RadarToken, SafetyReport, TopHolder } from "../types";
import { isEarlyCoin } from "../history";

function windowStats() {
  return { buys: 8, sells: 4, volumeUsd: 12_000, priceChangePct: 4 };
}

function safety(partial: Partial<SafetyReport> = {}): SafetyReport {
  return {
    available: true,
    sources: ["rugcheck", "jupiter"],
    mintAuthorityRevoked: true,
    freezeAuthorityRevoked: true,
    top10HolderPct: 30,
    lpLockedPct: 100,
    lpLockedOrBurned: true,
    creator: "HealthyCreator111111111111111111111111111",
    creatorBalancePct: 1,
    totalHolders: 220,
    rugged: false,
    riskScore: 12,
    risks: [],
    creatorFlags: [],
    unsafe: false,
    unsafeReasons: [],
    graphInsidersDetected: 20,
    insiderNetworkCount: 1,
    top1HolderPct: 8,
    jupiterSus: false,
    devMints: 1,
    ...partial,
  };
}

function token(partial: Partial<RadarToken> & { safety?: Partial<SafetyReport> } = {}): RadarToken {
  const { safety: safetyPartial, ...rest } = partial;
  const holders: TopHolder[] = rest.topHolders ?? [
    { address: "h1", owner: "h1", pct: safetyPartial?.top1HolderPct ?? 8, insider: false },
    { address: "h2", owner: "h2", pct: 6, insider: false },
  ];
  return {
    address: rest.address ?? "HealthyMint1111111111111111111111111pump",
    pairAddress: "pair",
    name: rest.name ?? "Healthy",
    symbol: rest.symbol ?? "HLTH",
    dexId: rest.dexId ?? "pumpfun",
    dexLabel: rest.dexLabel ?? "pump.fun",
    imageUrl: null,
    logoUrl: "/logo",
    logoSource: null,
    priceUsd: 0.001,
    ageMs: 20 * 60_000,
    pairCreatedAt: Date.now() - 20 * 60_000,
    marketCap: 80_000,
    fdv: 80_000,
    liquidityUsd: 12_000,
    athMarketCap: 90_000,
    windows: { m5: windowStats(), h1: windowStats(), h6: windowStats(), h24: windowStats() },
    volumeAcceleration: 2,
    buySellRatioH1: 0.6,
    txCountH1: 40,
    boostsActive: 0,
    websites: [],
    socials: [],
    description: null,
    dexscreenerUrl: "https://dexscreener.com/solana/pair",
    holdersCount: 220,
    topHolders: holders,
    creator: rest.creator ?? "HealthyCreator111111111111111111111111111",
    launchPlatform: rest.launchPlatform ?? "pump.fun",
    bondingCurveProgress: 100,
    graduated: true,
    organicScore: 62,
    jupMcap: 80_000,
    gtScore: null,
    pools: [],
    poolAccounts: rest.poolAccounts ?? [],
    safety: safety(safetyPartial),
    heuristics: {
      label: "heuristic",
      txCountH1: 40,
      volumeH1: 12_000,
      avgTradeUsdH1: 50,
      buySellRatioH1: 0.6,
      buySellSymmetry: 0.4,
      uniqueTradersH1: 18,
      txPerTraderH1: 2,
      botLike: false,
      washLike: false,
      realTraderLike: true,
      notes: [],
    },
    score: 72,
    scoreBreakdown: [],
    rugRisk: "low",
    rugReasons: [],
    tags: [],
    sources: ["rugcheck", "jupiter"],
    fieldSources: {},
    badges: [],
    smartMoneyCount: 0,
    xMentions: null,
    ...rest,
    safety: safety({ ...safetyPartial, ...(rest.safety ?? {}) }),
  };
}

const GOF_CREATOR = "F7hdPHjqrxrEfHJNPhq9s8jqZd9pHvsSSyg7awFjNF5G";

function rugProfile(partial: Partial<RadarToken> & { safety?: Partial<SafetyReport> }): RadarToken {
  return token({
    launchPlatform: "PumpSwap",
    dexId: "pumpswap",
    dexLabel: "PumpSwap",
    organicScore: 0,
    graduated: true,
    ...partial,
    safety: {
      jupiterSus: true,
      lpLockedPct: 0,
      lpLockedOrBurned: false,
      graphInsidersDetected: 22,
      ...partial.safety,
    },
  });
}

const FORENSICS: { name: string; token: RadarToken }[] = [
  {
    name: "GOF-1",
    token: rugProfile({
      address: "Gof111111111111111111111111111111111111111",
      symbol: "GOF",
      creator: GOF_CREATOR,
      topHolders: [{ address: "t1", owner: "t1", pct: 62, insider: false }],
      safety: {
        creator: GOF_CREATOR,
        top10HolderPct: 84,
        top1HolderPct: 62,
        creatorBalancePct: 71,
        risks: [
          { name: "Single holder ownership", level: "danger" },
          { name: "Top 10 holders high ownership", level: "danger" },
        ],
      },
    }),
  },
  {
    name: "GOF-2",
    token: rugProfile({
      address: "Gof222222222222222222222222222222222222222",
      symbol: "GOF",
      creator: GOF_CREATOR,
      safety: {
        creator: GOF_CREATOR,
        top10HolderPct: 91,
        top1HolderPct: 70,
        creatorBalancePct: 68,
        risks: [{ name: "High ownership", level: "danger" }],
      },
    }),
  },
  {
    name: "HOMIE",
    token: rugProfile({
      address: "Homie1111111111111111111111111111111111111",
      symbol: "HOMIE",
      dexId: "meteora",
      dexLabel: "Meteora",
      launchPlatform: "Meteora",
      safety: {
        top10HolderPct: 77,
        top1HolderPct: 55,
        creatorBalancePct: 59,
        lpLockedPct: 0,
        risks: [{ name: "Large Amount of LP Unlocked", level: "danger", description: "100% of LP unlocked" }],
      },
    }),
  },
  {
    name: "XENO",
    token: rugProfile({
      address: "Xeno11111111111111111111111111111111111111",
      symbol: "XENO",
      safety: {
        top10HolderPct: 88,
        top1HolderPct: 80,
        creatorBalancePct: 82,
        graphInsidersDetected: 1975,
        risks: [{ name: "Single holder ownership", level: "danger" }],
      },
    }),
  },
  {
    name: "P27",
    token: rugProfile({
      address: "P27111111111111111111111111111111111111111",
      symbol: "P27",
      safety: {
        top10HolderPct: 96,
        top1HolderPct: 90,
        creatorBalancePct: 93,
        graphInsidersDetected: 2040,
        risks: [{ name: "Top 10 holders high ownership", level: "danger" }],
      },
    }),
  },
  {
    name: "27",
    token: rugProfile({
      address: "Tok271111111111111111111111111111111111111",
      symbol: "27",
      safety: {
        top10HolderPct: 100,
        top1HolderPct: 97,
        creatorBalancePct: 97,
        graphInsidersDetected: 2070,
        risks: [{ name: "High ownership", level: "danger" }],
      },
    }),
  },
];

test("healthy profile is accepted by anti-rug gates", () => {
  const healthy = token();
  assert.equal(antiRugRejectReason("safe", healthy), null);
  assert.equal(antiRugRejectReason("organic", healthy), null);
  assert.equal(antiRugRejectReason("momentum", healthy), null);
  assert.equal(strategyRejectReason("baseline", healthy, paperConfig()), null);
});

test("all six forensic rug profiles are rejected by non-Baseline books", () => {
  const cfg = paperConfig();
  for (const row of FORENSICS) {
    assert.equal(antiRugRejectReason("safe", row.token) != null, true, row.name);
    assert.equal(strategyRejectReason("safe", row.token, cfg) != null, true, row.name);
    assert.equal(strategyRejectReason("organic", row.token, cfg) != null, true, row.name);
    assert.equal(strategyRejectReason("momentum", row.token, cfg) != null, true, row.name);
    assert.equal(strategyRejectReason("desk", row.token, cfg) != null, true, row.name);
  }
});

test("Baseline stays the control and still accepts a forensic rug that clears hard flags", () => {
  const cfg = paperConfig();
  assert.equal(strategyRejectReason("baseline", FORENSICS[0].token, cfg), null);
  assert.equal(antiRugRejectReason("baseline", FORENSICS[0].token), null);
});

test("individual anti-rug reasons match the forensic thresholds", () => {
  assert.equal(antiRugRejectReason("safe", token({ safety: { jupiterSus: true } })), "jupiter_sus");
  assert.equal(
    antiRugRejectReason("safe", token({ safety: { risks: [{ name: "Low liquidity", level: "danger" }] } })),
    "rugcheck_danger",
  );
  assert.equal(
    antiRugRejectReason(
      "safe",
      token({
        address: "Amm111111111111111111111111111111111111111",
        launchPlatform: "Meteora",
        safety: { lpLockedPct: 0 },
      }),
    ),
    "lp_unlocked",
  );
  assert.equal(antiRugRejectReason("safe", token({ safety: { graphInsidersDetected: 100 } })), null);
  assert.equal(antiRugRejectReason("safe", token({ safety: { creatorBalancePct: 10.1 } })), "dev_hold");
  assert.equal(
    antiRugRejectReason(
      "safe",
      token({
        topHolders: [
          { address: "w1", owner: "w1", pct: 12, insider: false },
          { address: "w2", owner: "w2", pct: 12, insider: false },
          { address: "w3", owner: "w3", pct: 12, insider: false },
          { address: "w4", owner: "w4", pct: 10, insider: false },
        ],
        safety: { top10HolderPct: 46, top1HolderPct: 12 },
      }),
    ),
    "top_holder_concentration",
  );
  assert.equal(
    antiRugRejectReason(
      "desk",
      token({
        topHolders: [
          { address: "w1", owner: "w1", pct: 11, insider: false },
          { address: "w2", owner: "w2", pct: 10, insider: false },
          { address: "w3", owner: "w3", pct: 10, insider: false },
          { address: "w4", owner: "w4", pct: 10, insider: false },
        ],
        safety: { top10HolderPct: 41, top1HolderPct: 11 },
      }),
    ),
    "top_holder_concentration",
  );
  assert.equal(
    antiRugRejectReason(
      "safe",
      token({
        topHolders: [{ address: "wallet", owner: "wallet", pct: 25.1, insider: false }],
        safety: { top10HolderPct: 30, top1HolderPct: 25.1 },
      }),
    ),
    "top_holder_concentration",
  );
  assert.equal(antiRugRejectReason("safe", token({ liquidityUsd: 3_000, marketCap: 80_000 })), "thin_liquidity_ratio");
  assert.equal(antiRugRejectReason("safe", token({ creator: GOF_CREATOR }), new Set([GOF_CREATOR])), "burned_dev");
});

test("Desk requires pump.fun launch platform or a pump mint, not PumpSwap", () => {
  const cfg = paperConfig();
  const pumpswap = token({
    address: "DirectPumpSwapMint11111111111111111111111",
    launchPlatform: "PumpSwap",
    dexId: "pumpswap",
    dexLabel: "PumpSwap",
  });
  assert.equal(deskRejectReason(pumpswap, cfg), "not_pump");
  const pumpMint = token({
    address: "RealPumpMint111111111111111111111111pump",
    launchPlatform: "PumpSwap",
    dexId: "pumpswap",
  });
  assert.equal(deskRejectReason(pumpMint, cfg), null);
});

test("Desk fails closed when core fields are missing after lookup", () => {
  assert.equal(deskFailClosedReason(token({ safety: { sources: ["jupiter"] } })), "missing_rug_report");
  assert.equal(deskFailClosedReason(token({ safety: { creatorBalancePct: null } })), "missing_dev_hold");
  assert.equal(deskFailClosedReason(token({ safety: { top10HolderPct: null }, topHolders: [] })), "missing_top10");
  assert.equal(deskFailClosedReason(token({ holdersCount: null, safety: { totalHolders: null } })), "missing_holders");
  const cfg = paperConfig();
  assert.equal(deskRejectReason(token({ safety: { creatorBalancePct: null } }), cfg), "missing_dev_hold");
});

test("Desk falls back to raw top10 when graduation is unknown", () => {
  const cfg = paperConfig();
  const coin = token({
    graduated: null,
    topHolders: [],
    safety: { top10HolderPct: 41, top1HolderPct: 12 },
  });
  assert.equal(deskRejectReason(coin, cfg), "top_holder_concentration");
});

test("AINN-like and 2027-like healthy insider graphs pass non-Baseline books", () => {
  const cfg = paperConfig();
  const ainn = token({
    symbol: "AINN",
    safety: {
      graphInsidersDetected: 335,
      jupiterSus: false,
      lpLockedPct: 100,
      top10HolderPct: 22,
      top1HolderPct: 8,
      creatorBalancePct: 1,
    },
  });
  const like2027 = token({
    symbol: "2027",
    address: "Like2027Mint111111111111111111111111pump",
    safety: {
      graphInsidersDetected: 2656,
      jupiterSus: false,
      lpLockedPct: 100,
      top10HolderPct: 24,
      top1HolderPct: 9,
      creatorBalancePct: 2,
    },
  });
  for (const coin of [ainn, like2027]) {
    assert.equal(antiRugRejectReason("safe", coin), null, coin.symbol);
    assert.equal(antiRugRejectReason("organic", coin), null, coin.symbol);
    assert.equal(antiRugRejectReason("momentum", coin), null, coin.symbol);
    assert.equal(antiRugRejectReason("survivor", coin), null, coin.symbol);
    assert.equal(antiRugRejectReason("desk", coin), null, coin.symbol);
    assert.equal(strategyRejectReason("safe", coin, cfg), null, coin.symbol);
    assert.equal(strategyRejectReason("organic", coin, cfg), null, coin.symbol);
  }
});

test("a warn-only Low Liquidity risk does not reject", () => {
  assert.equal(
    antiRugRejectReason("safe", token({ safety: { risks: [{ name: "Low Liquidity", level: "warn" }] } })),
    null,
  );
  assert.equal(
    antiRugRejectReason("safe", token({ safety: { risks: [{ name: "Low Liquidity", level: "danger" }] } })),
    "rugcheck_danger",
  );
});

test("Baseline decision and token stay identical with a populated safety cache", async () => {
  const { rememberFullReport } = await import("../safetyCache");
  const cfg = paperConfig();
  const coin = token({
    address: "BaselineCacheMint11111111111111111111pump",
    safety: { rugged: false, lpLockedPct: 100, sources: ["rugcheck", "jupiter"] },
  });
  const before = JSON.stringify(coin);
  const withoutCache = strategyRejectReason("baseline", coin, cfg);
  rememberFullReport(coin.address, {
    mint: coin.address,
    rugged: true,
    creator: "CachedCreator111111111111111111111111111",
    totalHolders: 9,
    mintAuthority: null,
    freezeAuthority: null,
    markets: [{ lp: { lpLockedPct: 0 } }],
    topHolders: [{ address: "x", owner: "x", pct: 90 }],
    risks: [{ name: "Low Liquidity", level: "danger" }],
  });
  const withCache = strategyRejectReason("baseline", coin, cfg);
  assert.equal(withoutCache, withCache);
  assert.equal(JSON.stringify(coin), before);
  assert.equal(coin.safety.rugged, false);
  assert.equal(coin.safety.lpLockedPct, 100);
  assert.deepEqual(coin.safety.sources, ["rugcheck", "jupiter"]);
});

test("AMM pool top holder is excluded from concentration gates", () => {
  const pool = "9h4BkZRRWzXpTAfGtPqxMG928FCxwB3jWX9qpvdEN8Cs";
  const healthy = token({
    symbol: "SOLTUBE",
    pairAddress: pool,
    poolAccounts: [pool, "6EYqF8YwvGPFsgApZBcPujjYUsbvdNZTYrE6MBhvY6Mj"],
    topHolders: [
      { address: "6EYqF8YwvGPFsgApZBcPujjYUsbvdNZTYrE6MBhvY6Mj", owner: pool, pct: 43, insider: false },
      { address: "w2", owner: "w2", pct: 3, insider: false },
      { address: "w3", owner: "w3", pct: 2.5, insider: false },
      { address: "w4", owner: "w4", pct: 2.4, insider: false },
    ],
    safety: { top10HolderPct: 51, top1HolderPct: 43, lpLockedPct: 100, jupiterSus: false, creatorBalancePct: 0 },
  });
  assert.equal(antiRugRejectReason("safe", healthy), null);
  assert.equal(antiRugRejectReason("organic", healthy), null);
  assert.equal(strategyRejectReason("safe", healthy, paperConfig()), null);

  const wallet = token({
    topHolders: [{ address: "whale", owner: "whale", pct: 50, insider: false }],
    safety: { top10HolderPct: 50, top1HolderPct: 50 },
  });
  assert.equal(antiRugRejectReason("safe", wallet), "top_holder_concentration");
});


test("holder concentration never understates RugCheck aggregates when holder lists are partial", () => {
  const coin = token({
    topHolders: [
      { address: "wallet-a", owner: "wallet-a", pct: 8, insider: false },
      { address: "wallet-b", owner: "wallet-b", pct: 6, insider: false },
    ],
    safety: { top10HolderPct: 48, top1HolderPct: 26 },
  });
  assert.equal(top10Of(coin), 48);
  assert.equal(top1Of(coin), 26);
  assert.equal(antiRugRejectReason("safe", coin), "top_holder_concentration");
});



test("radar discovery does not reject a runner because of token age", () => {
  assert.equal(isEarlyCoin({ marketCap: 500_000, ageMs: 24 * 3_600_000 }), true);
  assert.equal(isEarlyCoin({ marketCap: 500_000, ageMs: 30 * 24 * 3_600_000 }), true);
  assert.equal(isEarlyCoin({ marketCap: 2_500_000, ageMs: 24 * 3_600_000 }), false);
});


test("Safe and Organic books accept older organic runners", () => {
  const cfg = paperConfig();
  const older = token({
    ageMs: 24 * 3_600_000,
    safety: { top10HolderPct: 20, top1HolderPct: 8 },
  });
  assert.equal(strategyRejectReason("safe", older, cfg), null);
  assert.equal(strategyRejectReason("organic", older, cfg), null);
  assert.equal(strategyRejectReason("survivor", older, cfg), null);
  assert.equal(strategyRejectReason("momentum", older, cfg), "too_old");
});


test("Paper strategy fingerprint is stable and changes with configuration", () => {
  const cfg = paperConfig();
  assert.equal(paperConfigFingerprint(cfg), paperConfigFingerprint({ ...cfg }));
  assert.notEqual(paperConfigFingerprint(cfg), paperConfigFingerprint({ ...cfg, positionSol: cfg.positionSol + 0.1 }));
});

test("Paper books use their configured position sizing", () => {
  const cfg = { ...paperConfig(), baselinePositionSol: 0.25, positionSol: 1.5, deskSizePct: 10 };
  assert.equal(positionSolFor("baseline", cfg, 20), 0.25);
  assert.equal(positionSolFor("safe", cfg, 20), 1.5);
  assert.equal(positionSolFor("desk", cfg, 20), 2);
});

test("flash crash and fast liquidity drain fire inside a 10-30s window", () => {
  const id = "pos_flash";
  clearProtectiveBuffer(id);
  const t0 = 1_000_000;
  noteProtectiveSample(id, 1, 10_000, t0);
  noteProtectiveSample(id, 0.98, 9_800, t0 + 5_000);
  assert.equal(protectiveExitReason(id, t0 + 5_000), null);
  noteProtectiveSample(id, 0.84, 9_700, t0 + 12_000);
  assert.equal(protectiveExitReason(id, t0 + 12_000), "flash_crash");
  clearProtectiveBuffer(id);

  const liqId = "pos_liq";
  noteProtectiveSample(liqId, 1, 10_000, t0);
  noteProtectiveSample(liqId, 0.99, 8_400, t0 + 15_000);
  assert.equal(protectiveExitReason(liqId, t0 + 15_000), "fast_liquidity_drain");
  clearProtectiveBuffer(liqId);
});
