import { timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { captureSnapshot } from "@/lib/backup";
import { rollForwardRecurring } from "@/lib/recurringExpenses";
import { appUrlFor, syncCalendars } from "@/lib/calendarSync";
import { reconcileOpenLinks } from "@/lib/paymentLinks";
import { syncSumitDocuments } from "@/lib/sumitSync";

// Reading every table and writing the document back is more work than a
// page render, and it runs while nobody is watching.
export const maxDuration = 60;

/**
 * The nightly housekeeping, called by the schedule in `vercel.json`: the
 * rows every recurring expense owes the month, the calendars' net, open
 * payment links, the database snapshot and the SUMIT mirror.
 *
 * Several jobs on one schedule rather than several schedules, because they want
 * the same thing — to run once a night, unattended, behind the same secret
 * — and a second cron entry is a second thing that can be forgotten when
 * the first is changed. The roll-forward runs **first and independently**:
 * it is idempotent (see recurringExpenses.ts) and it is what the ledger
 * needs, so a snapshot failure must not be able to skip it, and its own
 * failure is reported without taking the backup down with it.
 *
 * Outside the session gate — a cron has no cookie — so the secret is what
 * stands in for it. Vercel sends `Authorization: Bearer $CRON_SECRET` on
 * every scheduled invocation once that variable is set in the project, and
 * this refuses to run at all while it is missing: an unauthenticated
 * endpoint that writes a copy of the whole database on request is worse
 * than a backup that hasn't started yet.
 */
export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    return NextResponse.json(
      { error: "CRON_SECRET is not set, so the nightly backup is not armed." },
      { status: 503 },
    );
  }
  if (!sameSecret(request.headers.get("authorization") ?? "", `Bearer ${secret}`)) {
    return NextResponse.json({ error: "Not authorized." }, { status: 401 });
  }

  // Reported rather than thrown: a month of rent that failed to appear is
  // worth seeing in the cron's own log, and it is not a reason to skip the
  // backup that runs after it.
  const recurring = await attempt(rollForwardRecurring, "Roll-forward failed.");

  // The backup comes right after the roll-forward (v0.107): before Google and
  // SUMIT, which each wait on another service and could run the function
  // out of time with the night's snapshot still not taken.
  const snapshot = await attempt(() => captureSnapshot("nightly"), "Snapshot failed.");

  // The calendars' net (v0.97): every save already syncs, but a save whose
  // sync was cut short, or Google being down for a minute, is caught up
  // here.
  const calendars = await attempt(() => syncCalendars({ appUrl: appUrlFor(request.nextUrl.origin) }), "Calendar sync failed.");

  // Payment links whose customer paid and never came back to say so
  // (v0.99): one SUMIT call when any link is open, none otherwise.
  const payments = await attempt(reconcileOpenLinks, "Payment check failed.");

  // SUMIT's documents into our mirror and, from there, supplier documents
  // into the Expenses ledger (v0.106). A sync spends metered calls, so it runs
  // only once the expense import has been switched on, not merely configured.
  const sumit =
    process.env.SUMIT_COMPANY_ID && process.env.SUMIT_API_KEY && process.env.SUMIT_EXPENSE_IMPORT_FROM
      ? await attempt(syncSumitDocuments, "SUMIT sync failed.")
      : "skipped";

  const body = { recurring, calendars, payments, sumit, snapshot };
  return NextResponse.json(body, { status: "error" in snapshot ? 500 : 200 });
}

/** One nightly job: a failure is reported in its own slot, so it cannot skip the jobs after it. */
async function attempt<T extends object>(job: () => Promise<T>, failed: string): Promise<T | { error: string }> {
  try {
    return await job();
  } catch (error) {
    return { error: error instanceof Error ? error.message : failed };
  }
}

/** A constant-time comparison, so the secret cannot be guessed a byte at a time from timings. */
function sameSecret(given: string, expected: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}
