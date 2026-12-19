import { NextResponse } from "next/server";
import { captureSnapshot } from "@/lib/backup";
import { refuseNonAdmin } from "@/lib/guard";
import { publicMessage } from "@/lib/publicError";

export const maxDuration = 60;

/**
 * Take one now — for the minute before doing something that makes you
 * nervous, rather than waiting for tonight. Behind the session gate like
 * every other route here.
 */
export async function POST() {
  const refused = await refuseNonAdmin();
  if (refused) return refused;
  try {
    return NextResponse.json(await captureSnapshot("manual"));
  } catch (error) {
    const message = publicMessage(error, "Snapshot failed", "The backup could not be taken. Details are in the server log.");
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
