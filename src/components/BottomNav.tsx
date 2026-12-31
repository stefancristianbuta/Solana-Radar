"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { clsx } from "@/lib/format";

export function BottomNav() {
  const path = usePathname();
  const items = [
    { href: "/", label: "Radar" },
    { href: "/track", label: "Track" },
    { href: "/paper", label: "Paper" },
    { href: "/watch", label: "Watch" },
    { href: "/status", label: "Status" },
  ];
  return (
    <nav
      className="fixed inset-x-0 bottom-0 z-40 border-t border-white/10 bg-[#070a12]/90 backdrop-blur-xl"
      style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
    >
      <div className="mx-auto flex max-w-5xl items-center justify-around px-4 py-2">
        {items.map((item) => {
          const active = item.href === "/" ? path === "/" : path.startsWith(item.href);
          return (
            <Link
              key={item.href}
              href={item.href}
              className={clsx(
                "min-w-[52px] rounded-full px-2 py-2 text-center text-xs font-semibold transition",
                active ? "bg-white/10 text-mint" : "text-white/55",
              )}
            >
              {item.label}
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
