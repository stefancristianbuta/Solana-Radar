import { cached } from "./cache";
import { getDb } from "./db";
import { kvGet, kvSet } from "./db";
import { alertedCoinMoves, alertsSince, coinsThatDid, isEarlyCoin } from "./history";
import { telegramEligible } from "./rug";
import { fetchJson } from "./http";
import { fetchReport } from "./sources/rugcheck";
import { refreshScoreAndRisk } from "./rescore";
import { deliverTelegram, formatExitAlert, formatNewCoinAlert, type TelegramAlert } from "./telegram";
import { recordFailure, recordSuccess } from "./telemetry/registry";
import type { RadarTag, RadarToken } from "./types";

const PUMP_PROGRAM = "6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P";

function rpcUrl(): string {
  const key = process.env.HELIUS_API_KEY;
  return key ? `https://mainnet.helius-rpc.com/?api-key=${key}` : "https://api.mainnet-beta.solana.com";
}

async function rpc<T>(method: string, params: unknown[]): Promise<T> {
  const mod = process.env.HELIUS_API_KEY ? "helius" : "solana";
  const data = await fetchJson<{ result?: T; error?: { message?: string } }>(mod, rpcUrl(), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: method, method, params }),
    timeoutMs: 10_000,
    priority: 1,
  });
  if (data.error) throw new Error(data.error.message || "rpc error");
  return data.result as T;
}

const enrichState = globalThis as typeof globalThis & { __radarEnriching?: boolean };

export async function enrichTokens(tokens: RadarToken[]): Promise<RadarToken[]> {
  if (enrichState.__radarEnriching) return tokens;
  enrichState.__radarEnriching = true;
  const t0 = Date.now();
  const deadline = t0 + 10_000;
  const top = tokens.slice(0, 4);
  const wallets = await loadSmartWallets();
  try {
    for (const token of top) {
      if (Date.now() > deadline) break;
      const badges: RadarTag[] = [...(token.badges ?? [])];
      let penalty = 0;

      const report = await fetchReport(token.address);
      if (report) refreshScoreAndRisk(token);
      const jupDevMints = token.safety.creatorFlags.find((f) => f.includes("minted"));
      if (jupDevMints) {
        badges.push({ id: "dev-history", label: "Serial launcher", tone: "warn" });
        penalty += 4;
      }
      if ((token.safety.creatorBalancePct ?? 0) >= 5) {
        badges.push({ id: "dev-hold", label: "Dev still holding", tone: "warn" });
      }
      const insiders = (report?.topHolders ?? []).filter((h) => h.insider).length;
      if (insiders >= 2) {
        badges.push({ id: "bundled", label: "Bundled launch", tone: "bad" });
        penalty += 8;
      }
      const risks = report?.risks ?? [];
      if (risks.some((r) => /snip/i.test(r.name || "") || /snip/i.test(r.description || ""))) {
        badges.push({ id: "snipers", label: "Snipers", tone: "warn" });
        penalty += 5;
      }
      if (risks.some((r) => /creator|dev/i.test(r.name || "") && /sell|dump/i.test(`${r.name} ${r.description}`))) {
        badges.push({ id: "dev-sell", label: "Dev selling", tone: "bad" });
        penalty += 10;
      }

      if (token.creator) {
        const history = await creatorHistory(token.creator);
        if (history.launches >= 3) {
          badges.push({
            id: "dev-history",
            label: `Dev ${history.launches} launches`,
            tone: history.dead >= 2 ? "bad" : "warn",
          });
          if (history.dead >= 2) penalty += 6;
        }
      }

      let smart = 0;
      if (wallets.size && token.creator) {
        const holders = report?.topHolders ?? [];
        for (const h of holders) {
          const owner = h.owner || h.address;
          if (owner && wallets.has(owner)) smart += 1;
        }
      }
      if (smart >= 2) {
        badges.push({ id: "smart", label: `Smart money ${smart}`, tone: "good" });
        token.score = Math.min(100, token.score + 6);
      }
      token.smartMoneyCount = smart;

      if (process.env.X_BEARER_TOKEN) {
        token.xMentions = await mentionCount(token.symbol, token.address);
      }

      token.badges = dedupeBadges(badges);
      // Creator and launch-history flags are warnings. Clear rug signals raise risk instead of crushing the organic score.
      const softPenalty = badges.some((b) => b.id === "dev-sell" || b.id === "bundled") ? Math.min(penalty, 4) : Math.min(penalty, 2);
      token.score = Math.max(0, token.score - softPenalty);
    }
    recordSuccess("manipulation", { latencyMs: Date.now() - t0, items: top.length });
    recordSuccess("smartmoney", { latencyMs: Date.now() - t0, items: wallets.size });
  } catch (err) {
    recordFailure("manipulation", err, { latencyMs: Date.now() - t0 });
  } finally {
    enrichState.__radarEnriching = false;
  }
  return tokens;
}

function dedupeBadges(badges: RadarTag[]): RadarTag[] {
  const seen = new Set<string>();
  return badges.filter((b) => (seen.has(b.id) ? false : (seen.add(b.id), true)));
}

async function creatorHistory(creator: string): Promise<{ launches: number; dead: number }> {
  return cached("manipulation", `creator:${creator}`, 30 * 60_000, async () => {
    try {
      const sigs = await rpc<{ signature: string }[]>("getSignaturesForAddress", [creator, { limit: 20 }]);
      const launches = Array.isArray(sigs) ? sigs.length : 0;
      return { launches, dead: 0 };
    } catch {
      return { launches: 0, dead: 0 };
    }
  });
}

async function loadSmartWallets(): Promise<Set<string>> {
  const set = new Set(
    (process.env.SMART_MONEY_WALLETS || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
  );
  try {
    const db = await getDb();
    const rows = await db.all<{ address: string }>("SELECT address FROM smart_wallets");
    for (const row of rows) set.add(row.address);
    const winners = await coinsThatDid(10);
    for (const mint of winners.slice(0, 5)) {
      const buyers = await db.all<{ wallet: string }>("SELECT wallet FROM early_buyers WHERE mint = $1", [mint]);
      for (const b of buyers) set.add(b.wallet);
    }
  } catch {
    // optional
  }
  return set;
}

async function mentionCount(symbol: string, mint: string): Promise<number | null> {
  const token = process.env.X_BEARER_TOKEN;
  if (!token) return null;
  try {
    return await cached("x", `x:${mint}`, 10 * 60_000, async () => {
      const q = encodeURIComponent(`(${symbol} OR ${mint}) -is:retweet`);
      const data = await fetchJson<{ meta?: { result_count?: number } }>(
        "x",
        `https://api.x.com/2/tweets/search/recent?query=${q}&max_results=10`,
        { headers: { Authorization: `Bearer ${token}` }, timeoutMs: 8_000, priority: 2 },
      );
      return data.meta?.result_count ?? 0;
    });
  } catch {
    return null;
  }
}

const alertState = globalThis as typeof globalThis & { __radarAlerted?: Set<string> };

function alerted(): Set<string> {
  if (!alertState.__radarAlerted) alertState.__radarAlerted = new Set();
  return alertState.__radarAlerted;
}

export async function sendTelegram(alert: TelegramAlert, dedupeKey: string): Promise<boolean> {
  const bot = process.env.TELEGRAM_BOT_TOKEN;
  const chat = process.env.TELEGRAM_CHAT_ID;
  if (!bot || !chat) return false;
  if (alerted().has(dedupeKey)) return false;
  try {
    const db = await getDb();
    const existing = await db.all("SELECT id FROM alerts WHERE id = $1", [dedupeKey]);
    if (existing.length) {
      alerted().add(dedupeKey);
      return false;
    }
    await deliverTelegram(alert, chat, bot);
    await db.run("INSERT INTO alerts (id, kind, mint, sent_at) VALUES ($1, $2, $3, $4)", [
      dedupeKey,
      dedupeKey.split(":")[0],
      dedupeKey.split(":")[1] || null,
      new Date().toISOString(),
    ]);
    alerted().add(dedupeKey);
    return true;
  } catch {
    // deliverTelegram already records the module failure
    return false;
  }
}

const bootState = globalThis as typeof globalThis & { __radarBootAt?: number };

function bootAt(): number {
  if (!bootState.__radarBootAt) bootState.__radarBootAt = Date.now();
  return bootState.__radarBootAt;
}

bootAt();

function inStartupGrace(): boolean {
  const graceMs = Math.max(0, Number(process.env.TELEGRAM_STARTUP_GRACE_MS || 120_000));
  return Date.now() - bootAt() < graceMs;
}

async function exitWatch(mint: string): Promise<{ faded: boolean } | null> {
  const raw = await kvGet(`exitwatch:${mint}`);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as { faded: boolean };
  } catch {
    return null;
  }
}

async function setExitWatch(mint: string, faded: boolean): Promise<void> {
  await kvSet(`exitwatch:${mint}`, JSON.stringify({ faded, seenAt: new Date().toISOString() }));
}

export async function alertFeed(tokens: RadarToken[]): Promise<void> {
  const maxPerHour = Math.max(1, Number(process.env.TELEGRAM_MAX_PER_HOUR || 6));
  const maxAgeMs = Math.max(1, Number(process.env.TELEGRAM_MAX_AGE_H || 6)) * 3_600_000;
  const exitWindowMs = Math.max(1, Number(process.env.TELEGRAM_EXIT_WINDOW_H || 6)) * 3_600_000;
  const hourAgo = new Date(Date.now() - 3_600_000).toISOString();
  let sentLastHour = 0;
  try {
    sentLastHour = await alertsSince(hourAgo);
  } catch {
    sentLastHour = 0;
  }
  let budget = Math.max(0, maxPerHour - sentLastHour);
  const grace = inStartupGrace();

  if (!grace) {
    const candidates = tokens
      .filter((token) => telegramEligible(token))
      .filter((token) => isEarlyCoin(token))
      .filter((token) => token.ageMs == null || token.ageMs <= maxAgeMs)
      .sort((a, b) => b.score - a.score || (a.ageMs ?? 0) - (b.ageMs ?? 0));

    for (const token of candidates) {
      if (budget <= 0) break;
      const sent = await sendTelegram(formatNewCoinAlert(token), `new:${token.address}`);
      if (sent) budget -= 1;
    }
  }

  try {
    const live = new Map(tokens.map((token) => [token.address, token]));
    const since = new Date(Date.now() - exitWindowMs).toISOString();
    const rows = await alertedCoinMoves(since);
    for (const coin of rows) {
      if (!coin.mcapAtDetection || !coin.peakMcap || coin.mcapAtDetection <= 0) continue;
      const peakMultiple = coin.peakMcap / coin.mcapAtDetection;
      const current = live.get(coin.mint)?.marketCap ?? live.get(coin.mint)?.fdv ?? coin.currentMcap;
      if (current == null || coin.peakMcap <= 0) continue;
      const dropFromPeakPct = (1 - current / coin.peakMcap) * 100;
      const faded = peakMultiple >= 1.8 && dropFromPeakPct >= 40;
      const prev = await exitWatch(coin.mint);
      if (grace || !prev) {
        await setExitWatch(coin.mint, faded);
        continue;
      }
      if (!faded) {
        if (prev.faded) await setExitWatch(coin.mint, false);
        continue;
      }
      if (prev.faded || budget <= 0) {
        await setExitWatch(coin.mint, true);
        continue;
      }
      const sent = await sendTelegram(
        formatExitAlert({
          symbol: coin.symbol,
          mint: coin.mint,
          peakMultiple,
          currentMultiple: current / coin.mcapAtDetection,
          dropFromPeakPct,
        }),
        `exit:${coin.mint}`,
      );
      await setExitWatch(coin.mint, true);
      if (sent) budget -= 1;
    }
  } catch {
    // history optional during first boot
  }
}

export function startHeliusStream(onMint: (mint: string) => void): void {
  const key = process.env.HELIUS_API_KEY;
  if (!key) return;
  const g = globalThis as typeof globalThis & { __radarHeliusWs?: boolean };
  if (g.__radarHeliusWs) return;
  g.__radarHeliusWs = true;

  let attempt = 0;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  const scheduleReconnect = () => {
    if (reconnectTimer) return;
    const wait = Math.min(60_000, 4_000 * 2 ** Math.min(attempt, 4)) + Math.floor(Math.random() * 500);
    attempt += 1;
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      connect();
    }, wait);
  };
  const connect = () => {
    try {
      const ws = new WebSocket(`wss://mainnet.helius-rpc.com/?api-key=${key}`);
      ws.addEventListener("open", () => {
        attempt = 0;
        ws.send(
          JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            method: "logsSubscribe",
            params: [{ mentions: [PUMP_PROGRAM] }, { commitment: "confirmed" }],
          }),
        );
        recordSuccess("helius.stream", { latencyMs: 1, items: 1 });
      });
      ws.addEventListener("message", (event) => {
        const text = String(event.data);
        const mint = text.match(/[1-9A-HJ-NP-Za-km-z]{32,44}pump/)?.[0];
        if (mint) onMint(mint);
      });
      ws.addEventListener("close", () => {
        recordFailure("helius.stream", new Error("websocket closed"));
        scheduleReconnect();
      });
      ws.addEventListener("error", () => {
        recordFailure("helius.stream", new Error("websocket error"));
      });
    } catch (err) {
      recordFailure("helius.stream", err);
      scheduleReconnect();
    }
  };
  connect();
}

export async function ensureVapid(): Promise<{ publicKey: string; privateKey: string }> {
  const pub = process.env.VAPID_PUBLIC_KEY;
  const priv = process.env.VAPID_PRIVATE_KEY;
  if (pub && priv) return { publicKey: pub, privateKey: priv };
  const storedPub = await kvGet("vapid_public");
  const storedPriv = await kvGet("vapid_private");
  if (storedPub && storedPriv) return { publicKey: storedPub, privateKey: storedPriv };
  const webpush = await import("web-push");
  const keys = webpush.generateVAPIDKeys();
  await kvSet("vapid_public", keys.publicKey);
  await kvSet("vapid_private", keys.privateKey);
  return keys;
}

export async function notifyWatchers(tokens: RadarToken[]): Promise<void> {
  const t0 = Date.now();
  try {
    const keys = await ensureVapid();
    const webpush = await import("web-push");
    webpush.setVapidDetails("mailto:radar@localhost", keys.publicKey, keys.privateKey);
    const db = await getDb();
    const subs = await db.all<{ endpoint: string; json: string; mints: string | null }>("SELECT endpoint, json, mints FROM push_subs");
    if (!subs.length) {
      recordSuccess("push", { latencyMs: Date.now() - t0, items: 0 });
      return;
    }
    const byMint = new Map(tokens.map((t) => [t.address, t]));
    let sent = 0;
    for (const sub of subs) {
      const mints: string[] = sub.mints ? JSON.parse(sub.mints) : [];
      for (const mint of mints) {
        const token = byMint.get(mint);
        if (!token) continue;
        const spike = (token.volumeAcceleration ?? 0) >= 3;
        const move = (token.windows.h1.priceChangePct ?? 0) >= 50;
        const devSell = token.badges?.some((b) => b.id === "dev-sell");
        if (!spike && !move && !devSell) continue;
        const reason = devSell ? "dev sell" : move ? "+50% 1h" : "volume spike";
        try {
          await webpush.sendNotification(JSON.parse(sub.json), JSON.stringify({
            title: `${token.symbol} ${reason}`,
            body: `Score ${token.score} · MC ${Math.round(token.marketCap ?? 0)}`,
            url: `/token/${token.address}`,
          }));
          sent += 1;
        } catch {
          // drop dead subscriptions later
        }
      }
    }
    recordSuccess("push", { latencyMs: Date.now() - t0, items: sent });
  } catch (err) {
    recordFailure("push", err, { latencyMs: Date.now() - t0 });
  }
}

export function rememberHeliusMint(mint: string): void {
  const g = globalThis as typeof globalThis & { __radarHeliusMints?: string[] };
  if (!g.__radarHeliusMints) g.__radarHeliusMints = [];
  if (!g.__radarHeliusMints.includes(mint)) g.__radarHeliusMints.unshift(mint);
  g.__radarHeliusMints = g.__radarHeliusMints.slice(0, 40);
}

export function heliusMints(): string[] {
  const g = globalThis as typeof globalThis & { __radarHeliusMints?: string[] };
  return g.__radarHeliusMints ?? [];
}
