"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

export default function WatchPage() {
  const [mints, setMints] = useState<string[]>([]);
  const [status, setStatus] = useState("Push is optional. On iPhone, add this app to the Home Screen first.");

  useEffect(() => {
    setMints(JSON.parse(localStorage.getItem("radar.watch.v1") || "[]"));
  }, []);

  const enablePush = async () => {
    try {
      const reg = await navigator.serviceWorker.ready;
      const keyRes = await fetch("/api/push");
      const { publicKey } = (await keyRes.json()) as { publicKey: string };
      const sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(publicKey),
      });
      await fetch("/api/push", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ subscription: sub, mints }),
      });
      setStatus("Alerts on for watched coins: +50% move, volume spike, dev sell.");
    } catch (err) {
      setStatus(err instanceof Error ? err.message : "Push unavailable");
    }
  };

  return (
    <main className="safe-bottom safe-top px-4 pt-4">
      <h1 className="text-3xl font-bold">Watchlist</h1>
      <p className="mt-1 text-sm text-white/50">Star coins on the radar. Saved on this device.</p>
      <button onClick={enablePush} className="glass mt-4 rounded-full px-4 py-2 text-sm font-semibold text-mint">
        Enable iPhone alerts
      </button>
      <p className="mt-2 text-xs text-white/45">{status}</p>
      <div className="mt-4 space-y-2">
        {mints.map((mint) => (
          <Link key={mint} href={`/token/${mint}`} className="glass block rounded-2xl px-3 py-3 font-mono text-xs">
            {mint}
          </Link>
        ))}
        {!mints.length && <p className="text-sm text-white/40">No starred coins yet.</p>}
      </div>
    </main>
  );
}

function urlBase64ToUint8Array(base64String: string) {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(base64);
  return Uint8Array.from([...raw].map((c) => c.charCodeAt(0)));
}
