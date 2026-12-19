"use server";

import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { isThrottled, recentFailures, recordAttempt } from "@/lib/loginThrottle";
import { startSession, verifyCredentials } from "@/lib/auth";
import { getSession } from "@/lib/session";
import { STAFF_HOME } from "@/lib/roles";

export async function login(formData: FormData) {
  const username = String(formData.get("username") ?? "").trim();
  const password = String(formData.get("password") ?? "");

  // The caller's address as Vercel's edge reports it: the first entry of
  // x-forwarded-for is the client, anything after it a proxy on the way.
  const requestHeaders = await headers();
  const ip =
    requestHeaders.get("x-forwarded-for")?.split(",")[0]?.trim() || requestHeaders.get("x-real-ip") || "unknown";
  const key = username.toLowerCase();

  // The attempt is written as a failure *before* the password is checked
  // (v0.107), and the count read after it, so a burst of parallel requests
  // cannot all pass the check before any of them is recorded. The count
  // includes this attempt, hence the one taken off before comparing —
  // the limits mean what they meant. A success is written beside it and
  // is what resets the count (see loginThrottle.ts).
  await recordAttempt(key, ip, false);
  const failures = await recentFailures(key, ip);
  if (
    isThrottled({
      nameAndAddress: failures.nameAndAddress - 1,
      address: failures.address - 1,
      name: failures.name - 1,
    })
  ) {
    redirect("/login?error=wait");
  }

  const account = await verifyCredentials(username, password);
  if (!account) {
    redirect("/login?error=1");
  }
  await recordAttempt(key, ip, true);

  await startSession(account);

  // Staff have no Dashboard to land on, and being bounced off "/" on the
  // first page of every session reads as the sign-in having failed.
  redirect(account.role === "admin" ? "/" : STAFF_HOME);
}

export async function logout() {
  const session = await getSession();
  session.destroy();
  redirect("/login");
}
