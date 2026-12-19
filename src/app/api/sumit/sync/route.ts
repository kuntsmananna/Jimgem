import { NextRequest, NextResponse } from "next/server";
import { syncSumitDocuments } from "@/lib/sumitSync";
import { refuseNonAdmin } from "@/lib/guard";
import { publicMessage } from "@/lib/publicError";

// A full-history pull fetches details per revenue document, which is well
// past the default serverless timeout.
export const maxDuration = 60;

/**
 * Pulls SUMIT documents into the local mirror. Triggered from Settings, and
 * on a schedule — never from a render path (see sumitSync.ts).
 *
 * Read-only against SUMIT: this writes to Postgres only.
 */
export async function POST(request: NextRequest) {
  const refused = await refuseNonAdmin();
  if (refused) return refused;
  if (!process.env.SUMIT_COMPANY_ID || !process.env.SUMIT_API_KEY) {
    return NextResponse.json({ error: "SUMIT_COMPANY_ID and SUMIT_API_KEY are not set." }, { status: 500 });
  }
  const { windowDays } = ((await request.json().catch(() => null)) ?? {}) as { windowDays?: unknown };

  try {
    return NextResponse.json(await syncSumitDocuments(typeof windowDays === "number" ? { windowDays } : {}));
  } catch (error) {
    const message = publicMessage(error, "SUMIT sync failed", "The sync failed. Details are in the server log.");
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
