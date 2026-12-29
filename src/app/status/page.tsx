"use client";

import { useEffect, useState } from "react";
import { clsx } from "@/lib/format";
import type { HealthPayload, ModuleHealth } from "@/lib/types";

const ORDER = [
  "feed",
  "scoring",
  "dexscreener",
  "geckoterminal",
  "jupiter",
  "rugcheck",
  "pumpfun",
  "carbium",
  "metaplex",
  "logos",
  "helius",
  "birdeye",
  "api.feed",
  "api.token",
  "api.logo",
  "api.health",
  "api.metrics",
];

export default function StatusPage() {
  const [health, setHealth] = useState<HealthPayload | null>(null);

  useEffect(() => {
    let alive = true;
    const load = async () => {
      const res = await fetch("/api/status", { cache: "no-store" });
      const data = (await res.json()) as HealthPayload;
      if (alive) setHealth(data);
    };
    void load();
    const id = setInterval(load, 5_000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, []);

  return (
    <main className="safe-bottom px-4 pt-4">
      <h1 className="text-3xl font-bold">Status</h1>
      <p className="mt-1 text-sm text-white/50">Per-module health for Northflank logs and this screen.</p>

      {health && (
        <section className="glass mt-4 rounded-3xl p-4">
          <div className="flex items-center justify-between">
            <div>
              <div className="text-xs uppercase tracking-wide text-white/40">Overall</div>
              <div className="text-xl font-semibold capitalize">{health.status}</div>
            </div>
            <Dot status={health.status === "ok" ? "ok" : health.status === "degraded" ? "degraded" : "down"} />
          </div>
          <p className="mt-2 text-xs text-white/45">
            Uptime {Math.round(health.uptimeSec / 60)}m · {health.tokenCount} tokens · feed{" "}
            {health.feedUpdatedAt ? new Date(health.feedUpdatedAt).toLocaleTimeString() : "pending"}
          </p>
        </section>
      )}

      <div className="mt-3 space-y-2">
        {ORDER.map((id) => {
          const mod = health?.modules[id];
          if (!mod) return null;
          return <ModuleCard key={id} mod={mod} />;
        })}
      </div>
    </main>
  );
}

function ModuleCard({ mod }: { mod: ModuleHealth }) {
  return (
    <article className="glass rounded-3xl p-3.5">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2 className="font-semibold">{mod.id}</h2>
          <p className="text-xs capitalize text-white/45">{mod.status}</p>
        </div>
        <Dot status={mod.status} />
      </div>
      <div className="mt-3 grid grid-cols-2 gap-2 text-[11px] text-white/55">
        <span>Latency {mod.lastLatencyMs != null ? `${Math.round(mod.lastLatencyMs)}ms` : "—"}</span>
        <span>Errors {mod.errorCount}</span>
        <span>429s {mod.rateLimitHits}</span>
        <span>Cache {mod.cacheHitRate != null ? `${Math.round(mod.cacheHitRate * 100)}%` : "—"}</span>
        <span>Items {mod.itemsProcessed}</span>
        <span>OK {mod.successCount}</span>
      </div>
      {mod.lastError && <p className="mt-2 truncate text-[11px] text-rose">{mod.lastError}</p>}
    </article>
  );
}

function Dot({ status }: { status: string }) {
  const color =
    status === "ok" ? "bg-mint" : status === "degraded" || status === "idle" ? "bg-amber" : status === "disabled" ? "bg-white/30" : "bg-rose";
  return <span className={clsx("h-3 w-3 rounded-full", color)} />;
}
