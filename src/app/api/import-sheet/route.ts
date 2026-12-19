import { NextResponse } from "next/server";
import { importFromSheet } from "@/lib/sheetImport";
import { refuseNonAdmin } from "@/lib/guard";
import { publicMessage } from "@/lib/publicError";

/**
 * Pulls Sheet rows the DB hasn't seen yet. Triggered from Settings, never
 * automatically — pages read Postgres alone (see sheetImport.ts).
 */
export async function POST() {
  const refused = await refuseNonAdmin();
  if (refused) return refused;
  const spreadsheetId = process.env.GOOGLE_SHEETS_SPREADSHEET_ID;
  if (!spreadsheetId) {
    return NextResponse.json({ error: "GOOGLE_SHEETS_SPREADSHEET_ID is not set." }, { status: 500 });
  }

  try {
    return NextResponse.json(await importFromSheet(spreadsheetId));
  } catch (error) {
    const message = publicMessage(error, "Sheet import failed", "The import failed. Details are in the server log.");
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
