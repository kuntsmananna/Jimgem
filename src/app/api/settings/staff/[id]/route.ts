import { NextRequest, NextResponse } from "next/server";
import {
  endSessions,
  updateStaffName,
  updateStaffEmail,
  resetStaffPassword,
  updateStaffRole,
  LastAdminError,
} from "@/lib/settings";
import { getSession } from "@/lib/session";
import { refuseNonAdmin } from "@/lib/guard";
import { ROLES, type Role } from "@/lib/roles";
import { NotFoundError } from "@/lib/db";
import { badRequest, readJson } from "@/lib/requestBody";
import { parseRowId, passwordProblem } from "@/lib/validate";

export const runtime = "nodejs";

/** A deliberately loose shape check — something@something.something, no spaces. */
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Rename an account, reset its password, or change what it may see.
 *
 * Admin only, checked against the database rather than the cookie — this
 * is the route that hands out access, so it is the one where a role read
 * from a snapshot taken at sign-in is least good enough.
 */
export async function PATCH(request: NextRequest, ctx: RouteContext<"/api/settings/staff/[id]">) {
  const refusal = await refuseNonAdmin();
  if (refusal) return refusal;

  const { id } = await ctx.params;
  const numericId = parseRowId(id);
  if (numericId === null) return badRequest("No such account.");
  const raw = await readJson(request);
  if (raw instanceof NextResponse) return raw;
  if (typeof raw !== "object" || raw === null) return badRequest("The request didn't carry what this needs.");
  const body = raw as Record<string, unknown>;

  try {
    if (body.password !== undefined && body.password !== "") {
      const problem = passwordProblem(body.password);
      if (problem) return badRequest(problem);
      await resetStaffPassword(numericId, body.password as string);
      await signOutElsewhere(numericId);
      return NextResponse.json({ ok: true });
    }
    if (body.role !== undefined) {
      if (!ROLES.includes(body.role as Role)) {
        return NextResponse.json({ error: "Pick a role." }, { status: 400 });
      }
      const staff = await updateStaffRole(numericId, body.role as Role);
      await signOutElsewhere(numericId, staff.role);
      return NextResponse.json(staff);
    }
    if (body.email !== undefined) {
      const email = typeof body.email === "string" ? body.email.trim() : "";
      // Empty clears it — back to username-only; anything else must look
      // like an address so a typo is caught here, not at the next sign-in.
      if (email && !EMAIL.test(email)) {
        return NextResponse.json({ error: "That doesn't look like an email address." }, { status: 400 });
      }
      // Adding an address ends no session — it is a second way in. Taking
      // one away or replacing it does (v0.107): clearing a leaver's Google
      // address is revoking a way in, and their open browser should go too.
      const { previousEmail, ...staff } = await updateStaffEmail(numericId, email);
      if (previousEmail && previousEmail !== staff.email) await signOutElsewhere(numericId);
      return NextResponse.json(staff);
    }
    const name = typeof body.name === "string" ? body.name.trim() : "";
    if (!name) return badRequest("Give them a name.");
    if (name.length > 100) return badRequest("That name is too long.");
    const staff = await updateStaffName(numericId, name);
    return NextResponse.json(staff);
  } catch (error) {
    // Not a 500: the database did exactly what it was asked, and the
    // answer is a sentence the panel can print.
    if (error instanceof NotFoundError) return NextResponse.json({ error: error.message }, { status: 404 });
    if (error instanceof LastAdminError) {
      return NextResponse.json({ error: error.message }, { status: 409 });
    }
    // The one email failure worth wording: the address is already another
    // account's (the case-insensitive unique index).
    if (error instanceof Error && /unique|duplicate/i.test(error.message)) {
      return NextResponse.json({ error: "Another account already uses that email." }, { status: 409 });
    }
    console.error(`Failed to update staff/${id}:`, error);
    return NextResponse.json({ error: "Failed to update." }, { status: 500 });
  }
}

/**
 * Ends the account's other sessions after its role or password changed —
 * a demoted admin's open browser, or a phone left signed in by somebody
 * who has gone. When the account is the caller's own, this browser is
 * moved on with it rather than signed out mid-sentence: changing your own
 * password should not end the session you changed it from.
 */
async function signOutElsewhere(id: number, role?: Role): Promise<void> {
  const version = await endSessions(id);
  if (version === null) return;
  const session = await getSession();
  if (session.userId !== id) return;
  session.version = version;
  if (role) session.role = role;
  await session.save();
}
