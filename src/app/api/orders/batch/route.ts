import { NextRequest, NextResponse } from "next/server";
import { scheduleCalendarSync } from "@/lib/calendarSync";
import {
  setPaymentStatusMany,
  setProductionStatusMany,
  deleteOrdersMany,
  restoreOrdersMany,
  duplicateOrder,
} from "@/lib/orders";
import { getProductionStages } from "@/lib/settings";
import { badRequest, readJson } from "@/lib/requestBody";
import { parseBatchInput } from "@/lib/validate";

import { currentEditor } from "@/lib/editor";
import { refuseNonAdmin } from "@/lib/guard";

export const runtime = "nodejs";

/**
 * Applies one action to a selection of orders, reporting how many landed
 * so the caller can say "3 deleted, 1 couldn't be" rather than implying
 * all-or-nothing.
 *
 * Status changes and deletes are single set-statements — one HTTP round
 * trip on Neon's driver instead of one per id (see db.ts). Duplicating
 * genuinely needs per-order work (it reads the row and its content lines
 * before inserting), so it stays a settled batch.
 */
export async function POST(request: NextRequest) {
  // Admin only, and all five actions together: three of them are deletes
  // or duplicates, and the other two set a status over a selection made
  // with a control a staff account is never shown. Marking one order
  // delivered goes through the PATCH beside this instead.
  const refusal = await refuseNonAdmin();
  if (refusal) return refusal;
  const raw = await readJson(request);
  if (raw instanceof NextResponse) return raw;
  // An action off the list is refused (v0.107) — anything unrecognised
  // used to fall through to delete.
  const parsed = parseBatchInput(raw);
  if (!parsed.ok) return badRequest(parsed.error);
  const body = parsed.value;
  const ids = body.ids;
  if (body.action === "productionStatus") {
    // A stage off the owner's list would be counted as income by the
    // "unknown key counts" rule while showing as nothing at all.
    const stages = await getProductionStages(true);
    if (!stages.some((stage) => stage.key === body.status)) return badRequest("That status isn't on the list.");
  }
  // Keep every connected Google Calendar in step — after the answer has
  // gone, so the save is no slower (see calendarSync.ts). Only once the
  // request has been read (v0.107), so a refused one queues nothing.
  scheduleCalendarSync(request.nextUrl.origin);

  const editor = await currentEditor();
  try {
    if (body.action === "duplicate") {
      const results = await Promise.allSettled(ids.map((id) => duplicateOrder(id, editor)));
      const failed = results.filter((r) => r.status === "rejected");
      for (const failure of failed) {
        console.error("Batch duplicate failed for one order:", (failure as PromiseRejectedResult).reason);
      }
      return NextResponse.json({
        succeeded: results.length - failed.length,
        failed: failed.length,
      });
    }

    let affected: number;
    switch (body.action) {
      case "paymentStatus":
        affected = await setPaymentStatusMany(ids, body.status, editor);
        break;
      case "productionStatus":
        affected = await setProductionStatusMany(ids, body.status, editor);
        break;
      case "restore":
        affected = await restoreOrdersMany(ids, editor);
        break;
      case "delete":
        affected = await deleteOrdersMany(ids, editor);
        break;
    }

    return NextResponse.json({
      succeeded: affected,
      failed: ids.length - affected,
    });
  } catch (error) {
    console.error(`Batch ${body.action} failed:`, error);
    return NextResponse.json({ error: "Couldn't apply that to the selected orders." }, { status: 500 });
  }
}
