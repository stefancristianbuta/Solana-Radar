#!/usr/bin/env node
import fs from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const jiti = require("jiti")(fileURLToPath(import.meta.url));
const { scoreToken, scoreTokenV1 } = jiti("../src/lib/score.ts");
const { computeRugRisk } = jiti("../src/lib/rug.ts");

const file = process.argv[2];
if (!file) {
  console.error("Usage: node scripts/backtest.mjs <coins.csv>");
  process.exit(1);
}

function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") {
      row.push(cell);
      cell = "";
    } else if (ch === "\n") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else if (ch !== "\r") cell += ch;
  }
  if (cell || row.length) {
    row.push(cell);
    rows.push(row);
  }
  const header = rows.shift() || [];
  return rows.filter((r) => r.some(Boolean)).map((r) => Object.fromEntries(header.map((h, i) => [h, r[i] ?? ""])));
}

const num = (v) => {
  if (v == null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
const flag = (v) => ["1", "true", "yes"].includes(String(v).trim().toLowerCase());

function emptyWindow() {
  return { buys: 0, sells: 0, volumeUsd: 0, priceChangePct: null };
}

function tokenFromRow(row) {
  const buyShare = num(row.buy_share_h1);
  const buys = buyShare == null ? 0 : Math.round(buyShare * 100);
  const sells = buyShare == null ? 0 : 100 - buys;
  const windows = {
    m5: emptyWindow(),
    h1: { buys, sells, volumeUsd: 10_000, priceChangePct: null },
    h6: emptyWindow(),
    h24: emptyWindow(),
  };
  const heuristics = {
    label: "heuristic",
    txCountH1: buys + sells,
    volumeH1: 10_000,
    avgTradeUsdH1: null,
    buySellRatioH1: buyShare,
    buySellSymmetry: null,
    uniqueTradersH1: null,
    txPerTraderH1: null,
    botLike: flag(row.bot_like),
    washLike: flag(row.wash_like),
    realTraderLike: flag(row.real_trader),
    notes: [],
  };
  const top10 = num(row.top10_holder_pct);
  const lp = num(row.lp_locked_pct);
  return {
    ageMs: num(row.age_at_detection_min) != null ? num(row.age_at_detection_min) * 60_000 : null,
    marketCap: num(row.mcap_at_detection),
    fdv: num(row.mcap_at_detection),
    liquidityUsd: num(row.liquidity_at_detection),
    volumeAcceleration: num(row.volume_acceleration),
    buySellRatioH1: buyShare,
    txCountH1: buys + sells,
    boostsActive: (row.tags || "").includes("boost") ? 1 : 0,
    windows,
    bondingCurveProgress: flag(row.near_graduation) ? 85 : null,
    graduated: flag(row.graduated),
    safety: {
      mintAuthorityRevoked: row.mint_authority_active === "" ? null : !flag(row.mint_authority_active),
      freezeAuthorityRevoked: row.freeze_authority_active === "" ? null : !flag(row.freeze_authority_active),
      top10HolderPct: top10,
      lpLockedPct: lp,
      lpLockedOrBurned: row.lp_unlocked === "" ? null : !flag(row.lp_unlocked),
      creatorFlags: flag(row.creator_flag) ? ["creator"] : [],
      creatorBalancePct: null,
      rugged: false,
      riskScore: null,
    },
    heuristics,
    badges: (row.badges || "")
      .split("|")
      .filter(Boolean)
      .map((id) => ({ id, label: id, tone: "warn" })),
  };
}

function bucket(score) {
  if (score < 50) return "<50";
  if (score < 70) return "50-69";
  return "70+";
}

function summarize(label, rows, scoreOf) {
  console.log(`\n${label}`);
  for (const name of ["<50", "50-69", "70+"]) {
    const sub = rows.filter((r) => bucket(scoreOf(r)) === name);
    const n = sub.length;
    const hit = sub.filter((r) => r.peak >= 2).length;
    const dead = sub.filter((r) => r.dead).length;
    const rate = n ? ((hit / n) * 100).toFixed(1) : "0.0";
    console.log(`  ${name}: n=${n} 2x=${hit} (${rate}%) dead=${dead}`);
  }
}

const raw = parseCsv(fs.readFileSync(file, "utf8"));
const evaluated = raw
  .map((row) => {
    const peak = num(row.peak_multiple);
    const current = num(row.current_multiple);
    if (peak == null) return null;
    const token = tokenFromRow(row);
    const hasFeatures = Boolean(row.feature_snapshot || row.liquidity_at_detection);
    const v1 = hasFeatures ? scoreTokenV1(token).score : num(row.score_at_detection);
    const v2 = scoreToken(token).score;
    const rug = computeRugRisk(token);
    return {
      symbol: row.symbol,
      major: flag(row.major_or_old_token),
      peak,
      dead: (current != null && current <= 0.2) || flag(row.rugged_or_dead_now),
      stored: num(row.score_at_detection) ?? 0,
      v1: v1 ?? 0,
      v2,
      rug: rug.level,
      hasFeatures,
    };
  })
  .filter(Boolean);

const early = evaluated.filter((r) => !r.major);
console.log(`Evaluated ${evaluated.length} coins with a peak multiple; ${early.length} after dropping large/old tokens.`);
console.log(`Feature rows available for rescoring: ${evaluated.filter((r) => r.hasFeatures).length}.`);
console.log("Unique-trader counts, RugCheck risk, creator balance, and dev-sell flags are mostly absent from this CSV, so v2 and rug risk are partial.");

summarize("Stored v1 score, excluding large/old", early, (r) => r.stored);
summarize("Recomputed v1, excluding large/old", early.filter((r) => r.hasFeatures), (r) => r.v1);
summarize("Organic Score v2, excluding large/old", early.filter((r) => r.hasFeatures), (r) => r.v2);

const alertable = early.filter((r) => r.hasFeatures && r.v2 >= 70 && r.rug === "low");
const hit = alertable.filter((r) => r.peak >= 2).length;
const dead = alertable.filter((r) => r.dead).length;
console.log(`\nV2 alert set (score>=70, rug low, early): n=${alertable.length} 2x=${hit} dead=${dead}`);
for (const level of ["low", "med", "high"]) {
  const sub = early.filter((r) => r.hasFeatures && r.rug === level);
  const n = sub.length;
  const x2 = sub.filter((r) => r.peak >= 2).length;
  const d = sub.filter((r) => r.dead).length;
  console.log(`Rug ${level}: n=${n} 2x=${x2} dead=${d}`);
}

