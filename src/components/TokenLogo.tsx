"use client";

import { useState } from "react";

export function TokenLogo({
  mint,
  symbol,
  size = 44,
}: {
  mint: string;
  symbol: string;
  size?: number;
}) {
  const [failed, setFailed] = useState(false);
  const src = failed ? undefined : `/api/logo/${mint}`;
  return (
    <div
      className="relative shrink-0 overflow-hidden rounded-2xl bg-white/5 ring-1 ring-white/10"
      style={{ width: size, height: size }}
    >
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={src}
          alt={`${symbol} logo`}
          width={size}
          height={size}
          className="h-full w-full object-cover"
          loading="lazy"
          decoding="async"
          onError={() => setFailed(true)}
        />
      ) : (
        <div className="flex h-full w-full items-center justify-center text-xs font-bold text-white/80">
          {symbol.slice(0, 3).toUpperCase()}
        </div>
      )}
    </div>
  );
}
