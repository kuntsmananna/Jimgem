import { NextResponse } from "next/server";
import { getHandedAt } from "@/lib/eventSales";

export const runtime = "nodejs";

/**
 * Has this paid sale been handed over? Polled by the customer's proof
 * screen (v0.104.11), which moves on to the thank-you once the seller
 * marks it on the register. Read-only and public, as the screen is — the
 * hand-over itself is the seller's, behind the session gate.
 */
export async function GET(_request: Request, ctx: RouteContext<"/pay/[token]/handed">) {
  const { token } = await ctx.params;
  const state = await getHandedAt(token);
  if (!state) return NextResponse.json({ error: "Not a paid purchase." }, { status: 404 });
  return NextResponse.json(state, { headers: { "Cache-Control": "no-store" } });
}
