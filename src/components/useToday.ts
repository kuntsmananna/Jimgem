"use client";

import { useSyncExternalStore } from "react";
import { todayIso } from "@/lib/orderTypes";
import { israelTodayIso } from "@/lib/israelTime";

/*
 * Today's date for a Client Component, without a hydration mismatch
 * (v0.107). Read straight from `new Date()` during render, the server's
 * answer (UTC) and the browser's (Israel) disagreed for two hours a night,
 * and React threw away the server's HTML to redraw it. The server answers
 * with Israel's day, the browser with its own; they agree for everyone in
 * Israel, so nothing redraws, and anyone elsewhere is corrected in the
 * same pass. A string, so the snapshot is stable between renders; checked
 * once a minute, so a page left open past midnight moves on.
 */
function subscribe(onChange: () => void): () => void {
  const timer = setInterval(onChange, 60_000);
  return () => clearInterval(timer);
}

export function useTodayIso(): string {
  return useSyncExternalStore(subscribe, todayIso, israelTodayIso);
}

/** That day as a local `Date` at noon, for helpers that take a `Date`. */
export function dateOfIso(isoDay: string): Date {
  const [y, m, d] = isoDay.split("-").map(Number);
  return new Date(y, m - 1, d, 12);
}
