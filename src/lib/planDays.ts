import { getDb, isMissingTable, reportMissingTable } from "./db";

/**
 * The week plan's working hours (v0.106.1): how many hours of work are
 * planned for a day. Drawn above that day's tasks rather than as a task —
 * it says how big the day is, not something to tick off.
 */
export interface PlanHours {
  /** Day (YYYY-MM-DD) → hours. A day with no figure is absent. */
  hours: Record<string, number>;
  /** False until migration 044 has been run; the page then offers no editing. */
  available: boolean;
}

export async function getPlanHours(from: string, to: string): Promise<PlanHours> {
  try {
    const { rows } = await getDb().query<{ day: string; hours: string }>(
      "SELECT day::text AS day, hours::text AS hours FROM plan_days WHERE day BETWEEN $1 AND $2",
      [from, to],
    );
    return { hours: Object.fromEntries(rows.map((r) => [r.day, Number(r.hours)])), available: true };
  } catch (error) {
    if (!isMissingTable(error, "plan_days")) throw error;
    await reportMissingTable("plan_days", "scripts/migrate-044-plan-days.sql");
    return { hours: {}, available: false };
  }
}

/** Set a day's hours, or clear them with null. */
export async function setPlanHours(day: string, hours: number | null, editor?: string): Promise<void> {
  const db = getDb();
  if (hours === null) {
    await db.query("DELETE FROM plan_days WHERE day = $1", [day]);
    return;
  }
  await db.query(
    `INSERT INTO plan_days (day, hours, updated_by) VALUES ($1, $2, $3)
     ON CONFLICT (day) DO UPDATE SET hours = EXCLUDED.hours, updated_at = now(), updated_by = EXCLUDED.updated_by`,
    [day, hours, editor ?? null],
  );
}
