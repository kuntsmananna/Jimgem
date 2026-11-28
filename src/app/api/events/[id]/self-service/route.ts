import { NextResponse } from "next/server";
import { refuseNonAdmin } from "@/lib/guard";
import { getSelfServiceSales } from "@/lib/eventSales";
import { parseRowId } from "@/lib/validate";
import { badRequest } from "@/lib/requestBody";

export const runtime = "nodejs";

/** The event's paid self-service sales, for the register's list (v0.104.11). Our database only. */
export async function GET(_request: Request, ctx: RouteContext<"/api/events/[id]/self-service">) {
  const refused = await refuseNonAdmin();
  if (refused) return refused;
  const id = parseRowId((await ctx.params).id);
  if (id === null) return badRequest("No such event.");
  return NextResponse.json({ sales: await getSelfServiceSales(id) }, { headers: { "Cache-Control": "no-store" } });
}
