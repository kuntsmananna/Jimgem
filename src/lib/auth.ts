import bcrypt from "bcryptjs";
import { cache } from "react";
import { getDb, isMissingColumn } from "./db";
import type { Role } from "./roles";
import { getSession } from "./session";

export interface StaffAccount {
  id: number;
  name: string;
  username: string;
  role: Role;
  /** `staff.session_version` — see `SessionData.version`. */
  sessionVersion: number;
}

interface StaffAuthRow {
  id: number;
  name: string;
  username: string;
  password_hash: string;
  role?: string | null;
  session_version?: number | null;
}

/**
 * Reads one staff row by id, dropping the columns a migration may not have
 * added yet rather than failing: `role` (030) and `session_version` (033).
 * Signing in must not be the thing that breaks in the minutes between a
 * deploy and the paste into the database console. Without `role` everyone
 * is an admin, which is what they were the moment before; without
 * `session_version` no session can be ended early, which is how it was.
 */
async function readStaffById(id: number): Promise<StaffAuthRow | undefined> {
  const db = getDb();
  for (const extra of ["role, session_version", "role", ""]) {
    const columns = ["id", "name", "username", "password_hash", extra].filter(Boolean).join(", ");
    try {
      const { rows } = await db.query<StaffAuthRow>(`SELECT ${columns} FROM staff WHERE id = $1`, [id]);
      return rows[0];
    } catch (error) {
      if (!isMissingColumn(error, "session_version") && !isMissingColumn(error, "role")) throw error;
    }
  }
  return undefined;
}

/**
 * Finds the account a sign-in names, by **username or email**, case
 * folded on both sides — so `aviv`, `Aviv` and `aviv.sarel@gmail.com` all
 * reach the one account. A username can never hold an `@` (the create
 * route forbids it), so the two can never be confused.
 *
 * Degrades the same way as `readStaffById`, with `email` (036) shed first
 * and on its own: a database still waiting for that migration matches on
 * the username alone, which is exactly how it worked before. Without it
 * signing in would break in the deploy-to-paste window, which is the one
 * thing this must not do.
 */
async function readStaffForLogin(identifier: string): Promise<StaffAuthRow | undefined> {
  const db = getDb();
  const attempts: Array<{ columns: string; where: string }> = [
    { columns: "id, name, username, password_hash, role, session_version", where: "lower(username) = lower($1) OR lower(email) = lower($1)" },
    { columns: "id, name, username, password_hash, role, session_version", where: "lower(username) = lower($1)" },
    { columns: "id, name, username, password_hash, role", where: "lower(username) = lower($1)" },
    { columns: "id, name, username, password_hash", where: "lower(username) = lower($1)" },
  ];
  for (const { columns, where } of attempts) {
    try {
      const { rows } = await db.query<StaffAuthRow>(`SELECT ${columns} FROM staff WHERE ${where}`, [identifier]);
      return rows[0];
    } catch (error) {
      if (
        !isMissingColumn(error, "email") &&
        !isMissingColumn(error, "session_version") &&
        !isMissingColumn(error, "role")
      )
        throw error;
    }
  }
  return undefined;
}

function roleOf(row: StaffAuthRow): Role {
  // Undefined only before migration 030; anything else unrecognised is
  // the least privileged of the two.
  return row.role === undefined ? "admin" : row.role === "admin" ? "admin" : "staff";
}

/**
 * A bcrypt hash of a random string nobody knows, at the same cost as the
 * real ones, compared against when the username matches nobody.
 *
 * Returning before bcrypt for an unknown name answered in a millisecond
 * where a known name with a wrong password took ~80 — a stopwatch that
 * tells anyone which usernames exist. Comparing against this costs the
 * same time either way and can never match.
 */
const NO_SUCH_USER_HASH = "$2b$10$sT1EyUf.HsS/UXFs41fzC.gcmuUtC..Vzberh2zJTGfoomdKZELl2";

export async function verifyCredentials(username: string, password: string): Promise<StaffAccount | null> {
  const row = await readStaffForLogin(username);
  if (!row) {
    await bcrypt.compare(password, NO_SUCH_USER_HASH);
    return null;
  }

  const matches = await bcrypt.compare(password, row.password_hash);
  if (!matches) return null;

  return {
    id: row.id,
    name: row.name,
    username: row.username,
    role: roleOf(row),
    sessionVersion: row.session_version ?? 0,
  };
}

/**
 * The account a **verified** Google address belongs to, or null (v0.96).
 *
 * Matches `staff.email` only in effect: it goes through the same lookup as
 * the sign-in box, but a username can never hold an `@`, so an address can
 * only ever meet an email. No password is involved — Google has already
 * proved the person owns the address, which is the whole point. An address
 * no account carries is refused rather than creating one: there is still
 * no self-service signup, and an admin adds people from Settings → Team.
 */
export async function accountForVerifiedEmail(email: string): Promise<StaffAccount | null> {
  const row = await readStaffForLogin(email);
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    username: row.username,
    role: roleOf(row),
    sessionVersion: row.session_version ?? 0,
  };
}

/**
 * Writes the signed-in cookie for an account. One place for both ways in —
 * the password form and Google — so the two can never disagree about what
 * a session holds (the role copy for the edge gate, the version that lets
 * a session be ended early).
 */
export async function startSession(account: StaffAccount): Promise<void> {
  const session = await getSession();
  session.userId = account.id;
  session.username = account.username;
  session.name = account.name;
  // The cheap copy of the role, for the edge gate. The database is what
  // decides what data leaves the server -- see `currentRole` below.
  session.role = account.role;
  session.version = account.sessionVersion;
  await session.save();
}

/**
 * What the person making this request may see, **read from the database
 * rather than from their cookie**.
 *
 * The cookie carries the role too, and `src/proxy.ts` uses that copy: it
 * runs on every request and cannot afford a query. But the cookie is a
 * snapshot from whenever they signed in, and this is the answer that
 * decides what data leaves the server — so it asks the row. Demoting
 * somebody then takes effect on their next page load rather than at their
 * next login, which is what anyone changing a permission expects.
 *
 * **A session issued before the account's role or password last changed
 * is no session at all** (`session_version`, migration 033): it reads as
 * `null`, so a demoted admin or somebody who has left is refused by every
 * route and page that asks this — not only the five pages that check for
 * an admin. No session, or an account since deleted, is `null` too, and
 * every caller treats that as "not an admin", so the failure is closed.
 */
export const currentRole = cache(readCurrentRole);

/*
 * Asked once per request (v0.107): the layout, the page and each guard
 * all ask, and each asking was a database round trip. React's `cache` is
 * per server render, so a change made in another request is still seen at
 * the next one.
 */
async function readCurrentRole(): Promise<Role | null> {
  try {
    const session = await getSession();
    if (!session.userId) return null;
    const row = await readStaffById(session.userId);
    if (!row) return null;
    if (row.session_version != null && row.session_version !== (session.version ?? 0)) return null;
    return roleOf(row);
  } catch (error) {
    console.error("Couldn't read the signed-in role:", error);
    return null;
  }
}
