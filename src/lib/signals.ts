import { cached } from "./cache";
import { getDb, kvGet, kvSet } from "./db";
import { coinsThatDid, getTrackRecord } from "./history";
import { fetchJson } from "./http";
import { fetchReport } from "./sources/rugcheck";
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
      token.score = Math.max(0, token.score - penalty);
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

export async function sendTelegram(text: string, dedupeKey: string): Promise<void> {
  const bot = process.env.TELEGRAM_BOT_TOKEN;
  const chat = process.env.TELEGRAM_CHAT_ID;
  if (!bot || !chat) return;
  if (alerted().has(dedupeKey)) return;
  const t0 = Date.now();
  try {
    const db = await getDb();
    const existing = await db.all("SELECT id FROM alerts WHERE id = $1", [dedupeKey]);
    if (existing.length) {
      alerted().add(dedupeKey);
      return;
    }
    await fetchJson("telegram", `https://api.telegram.org/bot${bot}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: chat, text, disable_web_page_preview: true }),
      timeoutMs: 8_000,
    });
    await db.run("INSERT INTO alerts (id, kind, mint, sent_at) VALUES ($1, $2, $3, $4)", [
      dedupeKey,
      dedupeKey.split(":")[0],
      dedupeKey.split(":")[1] || null,
      new Date().toISOString(),
    ]);
    alerted().add(dedupeKey);
    recordSuccess("telegram", { latencyMs: Date.now() - t0, items: 1 });
  } catch (err) {
    recordFailure("telegram", err, { latencyMs: Date.now() - t0 });
  }
}

export async function alertFeed(tokens: RadarToken[]): Promise<void> {
  const minScore = Number(process.env.TELEGRAM_MIN_SCORE || 70);
  for (const token of tokens.slice(0, 12)) {
    if (token.score >= minScore) {
      await sendTelegram(
        `${token.symbol} score ${token.score} · MC ${Math.round(token.marketCap ?? token.fdv ?? 0)} · ${token.address}`,
        `new:${token.address}`,
      );
    }
  }
  try {
    const track = await getTrackRecord(40);
    for (const coin of track.coins) {
      if ((coin.peakMultiple ?? 0) >= 2 && coin.currentMcap && coin.mcapAtDetection) {
        const move = coin.currentMcap / coin.mcapAtDetection;
        if (move >= 1.5) {
          await sendTelegram(
            `${coin.symbol} ${move.toFixed(1)}x from detection · peak ${coin.peakMultiple?.toFixed(1)}x`,
            `move:${coin.mint}:${Math.floor(move)}`,
          );
        }
      }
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
