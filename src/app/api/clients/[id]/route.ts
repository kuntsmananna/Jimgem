import { NextRequest, NextResponse } from "next/server";
import { archiveClient, DuplicateClientError, updateClient } from "@/lib/clients";
import { currentEditor } from "@/lib/editor";
import { refuseNonAdmin } from "@/lib/guard";
import { NotFoundError } from "@/lib/db";
import { StaleWriteError } from "@/lib/orders";
import { badRequest, readJson } from "@/lib/requestBody";
import { parseClientInput, parseRowId, readArchive } from "@/lib/validate";

export const runtime = "nodejs";

/**
 * Edits a client, or archives one. Archiving rather than deleting: orders
 * point at their client, so a hard delete would either orphan them or
 * cascade and take real history with it.
 */
export async function PATCH(request: NextRequest, context: RouteContext<"/api/clients/[id]">) {
  const refused = await refuseNonAdmin();
  if (refused) return refused;
  const id = parseRowId((await context.params).id);
  if (id === null) return badRequest("Unknown client.");
  const body = await readJson(request);
  if (body instanceof NextResponse) return body;

  try {
    // `archive`, the same key /api/settings/[resource]/[id] takes for the
    // other eight lists, so archiving speaks one convention app-wide.
    const archive = readArchive(body);
    if (archive !== null) {
      await archiveClient(id, archive);
      return NextResponse.json({ id, archived: archive });
    }
    const parsed = parseClientInput(body);
    if (!parsed.ok) return badRequest(parsed.error);
    const { expectedUpdatedAt, ...input } = parsed.value;
    return NextResponse.json(await updateClient(id, input, await currentEditor(), expectedUpdatedAt));
  } catch (error) {
    if (error instanceof DuplicateClientError) return NextResponse.json({ error: error.message }, { status: 409 });
    if (error instanceof StaleWriteError) {
      return NextResponse.json(
        { error: `${error.message} Reload to see their version, then make your change again.` },
        { status: 409 },
      );
    }
    if (error instanceof NotFoundError) return NextResponse.json({ error: error.message }, { status: 404 });
    console.error("Failed to update client:", error);
    return NextResponse.json({ error: "Failed to update the client." }, { status: 500 });
  }
}
