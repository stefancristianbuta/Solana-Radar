"use client";

import { useEffect, useState } from "react";
import { clsx } from "@/lib/format";

export function FeedHeader({
  updatedAt,
  tokenCount,
  filtersOpen,
  onToggleFilters,
}: {
  updatedAt: string | null;
  tokenCount: number;
  filtersOpen: boolean;
  onToggleFilters: () => void;
}) {
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 10);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  const time = updatedAt
    ? new Date(updatedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
    : "—";

  return (
    <header className={clsx("feed-header sticky top-0 z-30", scrolled && "is-scrolled")}>
      <div className="mx-auto flex max-w-5xl items-center gap-3 px-4 pb-3 pt-[max(10px,env(safe-area-inset-top))]">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src="/icons/logo.png"
          alt=""
          width={40}
          height={40}
          className={clsx("feed-logo rounded-[14px]", scrolled && "is-scrolled")}
        />
        <div className="min-w-0 flex-1">
          <h1 className="wordmark truncate text-[22px] font-bold leading-none tracking-tight">Solana Radar</h1>
          <div className="live-pill mt-1.5">
            <span className="live-dot inline-block h-1.5 w-1.5 rounded-full bg-mint" />
            <span>Live</span>
            <span className="text-white/25">·</span>
            <span className="tabular">{time}</span>
            <span className="text-white/25">·</span>
            <span className="tabular">{tokenCount} tokens</span>
          </div>
        </div>
        <button
          onClick={onToggleFilters}
          className={clsx(
            "rounded-full px-3.5 py-2 text-sm font-semibold",
            filtersOpen ? "bg-white/15 text-white" : "glass",
          )}
        >
          Filters
        </button>
      </div>
    </header>
  );
}
