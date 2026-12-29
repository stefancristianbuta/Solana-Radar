import { NextResponse } from "next/server";
import { buyLinks } from "@/lib/links";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const mint = new URL(req.url).searchParams.get("mint") || "";
  return NextResponse.json({ links: mint ? buyLinks(mint) : [] });
}
