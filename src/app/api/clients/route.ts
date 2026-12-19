import { NextRequest, NextResponse } from "next/server";
import { createClient, DuplicateClientError, getClients } from "@/lib/clients";
import { currentEditor } from "@/lib/editor";
import { refuseNonAdmin } from "@/lib/guard";
import { badRequest, readJson } from "@/lib/requestBody";
import { parseClientInput } from "@/lib/validate";

export const runtime = "nodejs";

export async function GET() {
  const refused = await refuseNonAdmin();
  if (refused) return refused;
  return NextResponse.json(await getClients(true));
}

/**
 * Creates a client. Called from the order form when a name is typed that
 * matches nobody — at save time, not as it is typed, so abandoning a
 * half-filled order doesn't leave a client behind.
 *
 * An exact name match against a live client is refused here (v0.107), not
 * only in the browser, with the existing client in the answer so the order
 * form can link to it instead of failing.
 */
export async function POST(request: NextRequest) {
  const refused = await refuseNonAdmin();
  if (refused) return refused;
  const body = await readJson(request);
  if (body instanceof NextResponse) return body;
  const parsed = parseClientInput(body);
  if (!parsed.ok) return badRequest(parsed.error);
  const { expectedUpdatedAt: _ignored, ...input } = parsed.value;
  void _ignored;

  try {
    return NextResponse.json(await createClient(input, await currentEditor()));
  } catch (error) {
    if (error instanceof DuplicateClientError) {
      return NextResponse.json({ error: error.message, client: error.existing }, { status: 409 });
    }
    console.error("Failed to create client:", error);
    return NextResponse.json({ error: "Failed to create the client." }, { status: 500 });
  }
}
