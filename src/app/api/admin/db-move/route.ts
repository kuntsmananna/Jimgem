import { NextRequest, NextResponse } from "next/server";
import { refuseNonAdmin } from "@/lib/guard";
import { getMoveDbs } from "@/lib/db";
import { copyChunk, copySchema, describe, finishSchema, resetTarget, tablesOf, verify } from "@/lib/dbMove";
import { badRequest, readJson } from "@/lib/requestBody";

export const runtime = "nodejs";
// The verify step reads every row of both databases; the others are short.
export const maxDuration = 300;

/**
 * The database move (v0.104, temporary — see `dbMove.ts`). Admins only,
 * and switched off unless a second database is connected (`getMoveDbs`).
 * The browser drives it one step at a time:
 *
 * GET → both databases described (tables, rows, size, version).
 * POST `{ action }`:
 *   "reset"  — empty the target, for a copy started over
 *   "schema" — step 1; refuses a target that already has tables
 *   "chunk"  — `{ table, offset }`, step 2
 *   "finish" — step 3
 *   "verify" — step 4
 */
export async function GET() {
  const refused = await refuseNonAdmin();
  if (refused) return refused;
  const dbs = getMoveDbs();
  if (!dbs) return NextResponse.json({ error: "No second database is connected." }, { status: 404 });
  const [source, target] = await Promise.all([describe(dbs.source), describe(dbs.target)]);
  return NextResponse.json({ sourceHost: dbs.sourceHost, targetHost: dbs.targetHost, source, target });
}

export async function POST(request: NextRequest) {
  const refused = await refuseNonAdmin();
  if (refused) return refused;
  const dbs = getMoveDbs();
  if (!dbs) return NextResponse.json({ error: "No second database is connected." }, { status: 404 });
  const raw = await readJson(request);
  if (raw instanceof NextResponse) return raw;
  const body = (raw ?? {}) as { action?: unknown; table?: unknown; offset?: unknown };
  try {
    switch (body.action) {
      case "reset":
        await resetTarget(dbs.target);
        return NextResponse.json({ ok: true });
      case "schema": {
        if ((await tablesOf(dbs.target)).length > 0) {
          return NextResponse.json({ error: "The new database already has tables. Empty it first." }, { status: 409 });
        }
        const steps = await copySchema(dbs.source, dbs.target);
        return NextResponse.json({ steps, tables: await tablesOf(dbs.source) });
      }
      case "chunk": {
        const tables = await tablesOf(dbs.source);
        const offset = Number(body.offset);
        if (typeof body.table !== "string" || !tables.includes(body.table) || !Number.isInteger(offset) || offset < 0) {
          return badRequest("Which table, from where?");
        }
        return NextResponse.json(await copyChunk(dbs.source, dbs.target, body.table, offset));
      }
      case "finish":
        return NextResponse.json({ steps: await finishSchema(dbs.source, dbs.target) });
      case "verify":
        return NextResponse.json(await verify(dbs.source, dbs.target));
      default:
        return badRequest("Nothing to do.");
    }
  } catch (error) {
    console.error("Database move step failed:", error);
    const message = error instanceof Error ? error.message : String(error);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
