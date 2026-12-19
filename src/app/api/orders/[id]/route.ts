import { NextRequest, NextResponse } from "next/server";
import { scheduleCalendarSync } from "@/lib/calendarSync";
import { StaleWriteError, updateOrder, updateOrderFields, getOrderMoney, type OrderInput } from "@/lib/orders";
import { currentEditor } from "@/lib/editor";
import { callerIsAdmin, refuseSignedOut } from "@/lib/guard";
import { MONEY_FIELDS, movesPricedLines, redactOrder, withStoredMoney } from "@/lib/redact";
import { parseOrderInput, parseOrderPatch, parseRowId } from "@/lib/validate";
import { badRequest, readJson } from "@/lib/requestBody";
import { NotFoundError } from "@/lib/db";

export const runtime = "nodejs";

/**
 * Two kinds of write share this route, told apart by an explicit `mode`
 * rather than by which keys happen to be present:
 *
 *   "replace" — the whole order, from the order form. Every column is set
 *               from the body, and content lines are rewritten.
 *   "patch"   — named fields only, from an inline table cell. Anything
 *               not mentioned is left alone.
 *
 * The distinction is worth stating rather than inferring: a "replace"
 * that arrives missing a field silently blanks it, so a caller must not
 * be able to trigger one by accident.
 */
/**
 * Both carry an optional `expectedUpdatedAt`: the version the caller's
 * copy was built from. With it, a write over a row someone else has since
 * changed is refused with 409 rather than applied — see StaleWriteError.
 */
// Only the envelope is read off the raw body; the order itself, in either
// mode, comes from `parseOrderInput` / `parseOrderPatch` (validate.ts).
type UpdateBody = { mode?: unknown; expectedUpdatedAt?: unknown };

/**
 * A staff account may save an order — that is how an order gets marked
 * delivered from the kitchen, which is half of why the phone layout
 * exists — but it may not touch the money on one.
 *
 * Both modes are handled, and differently, because they fail differently.
 * A "replace" carries the *whole* order, so a save from a tree that was
 * never shown the amounts would write the redaction's zeros over the real
 * figures: every money column is therefore taken from the stored row
 * instead of from the body, and nothing the caller sends in them is read
 * at all. A "patch" names its fields, so it is simply refused if it names
 * a money one — there is no correct merge for "set the deposit", only a
 * request that should not have been made.
 */
export async function PATCH(request: NextRequest, ctx: RouteContext<"/api/orders/[id]">) {
  const refused = await refuseSignedOut();
  if (refused) return refused;
  const { id: rawId } = await ctx.params;
  const id = parseRowId(rawId);
  if (id === null) return badRequest("No such order.");
  const raw = await readJson(request);
  if (raw instanceof NextResponse) return raw;
  if (!raw || typeof raw !== "object") return badRequest("Expected an order.");
  const body = raw as UpdateBody;
  // The version the caller opened, if it sent one — a string or nothing.
  const expectedUpdatedAt = typeof body.expectedUpdatedAt === "string" ? body.expectedUpdatedAt : undefined;
  const editor = await currentEditor();
  const admin = await callerIsAdmin();
  try {
    if (body.mode === "replace") {
      const parsed = parseOrderInput(body);
      if (!parsed.ok) return badRequest(parsed.error);
      let input: OrderInput = parsed.value;
      const stored = admin ? null : await getOrderMoney(id);
      if (!admin) {
        if (!stored) return NextResponse.json({ error: "No such order." }, { status: 404 });
        if (movesPricedLines(input, stored)) {
          return NextResponse.json(
            { error: "This order's packages carry agreed prices, so only an admin can add or remove one." },
            { status: 403 },
          );
        }
        input = withStoredMoney(input, stored);
      }
      // A staff save is always guarded, by what the caller sent or else by
      // the version the money above was read from: unguarded, an admin's
      // repricing landing between that read and this write would be put
      // back by the kitchen marking the order delivered.
      const guard = expectedUpdatedAt ?? (admin ? undefined : stored?.updatedAt);
      const saved = await updateOrder(id, input, guard, editor);
      // Keep every connected Google Calendar in step — only once something
      // was written, and after the answer has gone (see calendarSync.ts).
      scheduleCalendarSync(request.nextUrl.origin);
      // A staff save answers with the order as a staff tree may hold it:
      // the stored money was merged back in above, and must not ride out.
      return NextResponse.json(admin ? saved : redactOrder(saved));
    }
    if (body.mode === "patch") {
      if (!admin && MONEY_FIELDS.some((field) => field in body)) {
        return NextResponse.json({ error: "Only an admin can change that." }, { status: 403 });
      }
      const parsed = parseOrderPatch(body);
      if (!parsed.ok) return badRequest(parsed.error);
      const updatedAt = await updateOrderFields(id, parsed.value, expectedUpdatedAt, editor);
      scheduleCalendarSync(request.nextUrl.origin);
      return NextResponse.json({ ok: true, updatedAt });
    }
    return NextResponse.json({ error: 'Body needs a "mode" of "replace" or "patch".' }, { status: 400 });
  } catch (error) {
    // 409, not 500: nothing failed. The row moved on, and the caller's
    // copy is the stale one — which is a sentence the UI can show.
    if (error instanceof StaleWriteError) {
      return NextResponse.json(
        { error: `${error.message} Reload to see their version, then make your change again.` },
        { status: 409 },
      );
    }
    if (error instanceof NotFoundError) return NextResponse.json({ error: error.message }, { status: 404 });
    console.error(`Failed to update order ${id}:`, error);
    return NextResponse.json({ error: "Failed to update order." }, { status: 500 });
  }
}
