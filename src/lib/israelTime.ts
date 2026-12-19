/**
 * Israel's calendar day, wherever this code runs (v0.107).
 *
 * A Vercel function runs in UTC, whose today is Israel's yesterday for two
 * or three hours a night, so `new Date()`'s day is the wrong one for any
 * "is this today" a server answers. Client-safe: plain `Intl`.
 */
const ISRAEL_DAY = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jerusalem" });

/** "2026-12-19" in Israel, now (or at `at`). */
export function israelTodayIso(at: Date = new Date()): string {
  return ISRAEL_DAY.format(at);
}

/** An ISO day moved by whole days, without a time zone to trip over. */
export function shiftIsoDay(isoDay: string, days: number): string {
  const [y, m, d] = isoDay.split("-").map(Number);
  const moved = new Date(Date.UTC(y, m - 1, d + days));
  return moved.toISOString().slice(0, 10);
}
