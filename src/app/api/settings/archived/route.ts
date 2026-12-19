import { NextRequest, NextResponse } from "next/server";
import { deleteArchived, isArchivedResource, restoreArchived } from "@/lib/settings";
import { refuseNonAdmin } from "@/lib/guard";
import { parseRowId } from "@/lib/validate";
import { badRequest, readJson } from "@/lib/requestBody";

/** The row named by a body, or a 400 saying what was wrong with it (v0.107). */
async function target(request: NextRequest): Promise<{ resource: string; id: number } | NextResponse> {
  const raw = await readJson(request);
  if (raw instanceof NextResponse) return raw;
  const body = (raw ?? {}) as { resource?: unknown; id?: unknown };
  if (typeof body.resource !== "string" || !isArchivedResource(body.resource)) return badRequest("No such list.");
  const id = parseRowId(String(body.id ?? ""));
  if (id === null) return badRequest("No such row.");
  return { resource: body.resource, id };
}

export const runtime = "nodejs";

/** Puts an archived row back on its list. */
export async function PATCH(request: NextRequest) {
  const refused = await refuseNonAdmin();
  if (refused) return refused;
  const body = await target(request);
  if (body instanceof NextResponse) return body;
  try {
    await restoreArchived(body.resource, body.id);
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("Failed to restore:", error);
    return NextResponse.json({ error: "Failed to restore." }, { status: 500 });
  }
}

/**
 * Removes an archived row for good.
 *
 * A foreign key from an order or an expense makes this fail, which is
 * exactly the case archiving exists for — so the refusal is turned into a
 * sentence the owner can act on rather than a 500.
 */
export async function DELETE(request: NextRequest) {
  const refused = await refuseNonAdmin();
  if (refused) return refused;
  const body = await target(request);
  if (body instanceof NextResponse) return body;
  try {
    await deleteArchived(body.resource, body.id);
    return NextResponse.json({ ok: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (/foreign key|violates/i.test(message)) {
      return NextResponse.json(
        { error: "Still in use by an order or an expense, so it can only stay archived." },
        { status: 409 },
      );
    }
    console.error("Failed to delete:", error);
    return NextResponse.json({ error: "Failed to delete." }, { status: 500 });
  }
}
