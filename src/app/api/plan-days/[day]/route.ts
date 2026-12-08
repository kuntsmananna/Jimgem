import { NextRequest, NextResponse } from "next/server";
import { setPlanHours } from "@/lib/planDays";
import { currentEditor } from "@/lib/editor";
import { refuseSignedOut } from "@/lib/guard";
import { isIsoDate, parsePlanHours } from "@/lib/validate";
import { badRequest, readJson } from "@/lib/requestBody";

export const runtime = "nodejs";

/** Set or clear a day's planned working hours — anyone signed in, as the plan is everyone's. */
export async function PUT(request: NextRequest, ctx: RouteContext<"/api/plan-days/[day]">) {
  const refused = await refuseSignedOut();
  if (refused) return refused;
  const { day } = await ctx.params;
  if (!isIsoDate(day)) return badRequest("That isn't a day.");
  const body = await readJson(request);
  if (body instanceof NextResponse) return body;
  const parsed = parsePlanHours(body);
  if (!parsed.ok) return badRequest(parsed.error);
  try {
    await setPlanHours(day, parsed.value.hours, await currentEditor());
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("Failed to save the day's hours:", error);
    return NextResponse.json({ error: "Failed to save the hours." }, { status: 500 });
  }
}
