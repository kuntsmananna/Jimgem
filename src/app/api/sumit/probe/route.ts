import { NextResponse } from "next/server";
import { runSumitProbe } from "@/lib/sumitProbe";
import { refuseNonAdmin } from "@/lib/guard";
import { publicMessage } from "@/lib/publicError";

/**
 * Read-only SUMIT reconnaissance, triggered from Settings → Data. Writes
 * nothing, to SUMIT or to the DB — the report it returns is the whole
 * result. Scaffolding for designing the integration, not part of it.
 */
// A full-history pull pages through every document and then reads the CRM
// folder, which is well past a default serverless timeout.
export const maxDuration = 60;

export async function POST(request: Request) {
  const refused = await refuseNonAdmin();
  if (refused) return refused;
  if (!process.env.SUMIT_COMPANY_ID || !process.env.SUMIT_API_KEY) {
    return NextResponse.json(
      { error: "SUMIT_COMPANY_ID and SUMIT_API_KEY are not set on the server." },
      { status: 500 },
    );
  }

  // A full history pull is a lot of pages; the caller can narrow it.
  const { dateFrom } = ((await request.json().catch(() => null)) ?? {}) as { dateFrom?: unknown };
  if (dateFrom !== undefined && (typeof dateFrom !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(dateFrom))) {
    return NextResponse.json({ error: "dateFrom has to be a date, YYYY-MM-DD." }, { status: 400 });
  }

  try {
    return NextResponse.json({ report: await runSumitProbe(dateFrom ? { dateFrom } : {}) });
  } catch (error) {
    const message = publicMessage(error, "SUMIT probe failed", "The probe failed. Details are in the server log.");
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
