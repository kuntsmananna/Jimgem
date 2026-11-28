import { neon, types, type NeonQueryFunction } from "@neondatabase/serverless";

// Same DATE-column gotcha as `pg` (and this driver reuses pg-types under
// the hood) — return DATE columns as plain "YYYY-MM-DD" strings instead of
// JS Date objects (OID 1082 = date). See orders.ts/expenses.ts, which
// depend on this string format for both Sheet and DB date parsing.
types.setTypeParser(1082, (value) => value);

export interface QueryResult<T> {
  rows: T[];
}

/**
 * Neon's HTTP driver — chosen over `pg` (raw TCP) because it's Neon's own
 * recommended driver for serverless deployments (avoids TCP connection-pool
 * exhaustion across function invocations on Vercel) and because raw-TCP
 * database connections aren't usable in this project's dev sandbox. It's
 * stateless per request (no interactive multi-statement transactions), so
 * anything that needs atomicity across statements uses a single SQL
 * statement with chained CTEs instead of BEGIN/COMMIT — see orders.ts's
 * createOrder/updateOrder for the pattern.
 */
export interface Db {
  query<T = Record<string, unknown>>(text: string, params?: unknown[]): Promise<QueryResult<T>>;
}

let sql: NeonQueryFunction<false, false> | undefined;

export function getDb(): Db {
  if (!sql) {
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString) {
      throw new Error("DATABASE_URL is not set. See .env.local.example.");
    }
    sql = neon(connectionString);
  }

  return {
    async query<T>(text: string, params: unknown[] = []) {
      const rows = (await sql!.query(text, params)) as T[];
      return { rows };
    },
  };
}

/**
 * Is this error simply a table that isn't there yet?
 *
 * Migrations ship with the code and are run by hand against the database,
 * so the two are briefly out of step — and the pane that noticed should
 * say so rather than taking eight unrelated panes down with it. Every
 * caller that degrades on a missing table asks here, because the check is
 * not obvious: Postgres says 42P01, but the HTTP driver does not always
 * carry the code through, so the message is tested too.
 *
 * Named per table on purpose. A bare catch would report a connection
 * failure, a permission error or a typo in the query as "run the
 * migration", which sends the owner to re-run something already applied
 * while the real fault goes unmentioned. Anything else is rethrown.
 */
export function isMissingTable(error: unknown, table: string): boolean {
  const code = (error as { code?: string })?.code;
  const message = error instanceof Error ? error.message : String(error);
  return (
    (code === "42P01" && message.includes(table)) ||
    new RegExp(`${table}.*does not exist`, "i").test(message)
  );
}

/**
 * The same question for a column, which is what a migration that adds one
 * to an existing table leaves behind between the deploy and the paste into
 * the database console.
 *
 * Narrow on purpose, like `isMissingTable`: it matches Postgres' own
 * undefined-column code *and* the column's name, so a connection failure
 * or a typo elsewhere in the query is not read as "run the migration" and
 * sent to somebody who has already run it.
 */
export function isMissingColumn(error: unknown, column: string): boolean {
  const code = (error as { code?: string })?.code;
  const message = error instanceof Error ? error.message : String(error);
  return (
    (code === "42703" && message.includes(column)) ||
    new RegExp(`column .*${column}.* does not exist`, "i").test(message)
  );
}

/** Tables already reported, so the diagnostic is written once a process. */
const reported = new Set<string>();

/**
 * Say in the server log that a table is missing, and name the database
 * while doing it.
 *
 * Degrading quietly is right for the page and wrong for diagnosis: a
 * missing table is almost always the migration having been run against a
 * different Neon branch, and the one fact that settles it is which
 * database the app is actually talking to. One extra query, only on the
 * path that is already broken, and only the first time — a table's
 * absence cannot change mid-process.
 */
export async function reportMissingTable(table: string, migration: string): Promise<void> {
  if (reported.has(table)) return;
  reported.add(table);
  try {
    const { rows } = await getDb().query<{ db: string; schema: string }>(
      "SELECT current_database() AS db, current_schema() AS schema",
    );
    console.error(
      `Missing table ${table} in ${rows[0]?.db}.${rows[0]?.schema} — run ${migration} against that database.`,
    );
  } catch {
    console.error(`Missing table ${table} — run ${migration} against that database.`);
  }
}

/**
 * The two ends of a database move (v0.104, see `dbMove.ts`): the database
 * the app runs on, and the one it is being copied to. The target is the
 * one connection string here that is not the app's own — a database
 * connected in Vercel with a prefix (`EU_DATABASE_URL_UNPOOLED` for prefix
 * "EU") or `MOVE_DATABASE_URL`. Direct (unpooled) strings where they exist,
 * since the copy issues DDL. Null while no target is configured, which
 * keeps the tool switched off. Kept here because this is the one module
 * that reads connection strings.
 */
export function getMoveDbs(): { source: Db; target: Db; sourceHost: string; targetHost: string } | null {
  const env = process.env;
  const own = new Set(["DATABASE_URL", "DATABASE_URL_UNPOOLED"]);
  const keys = Object.keys(env).filter((k) => !own.has(k) && env[k]?.startsWith("postgres"));
  const targetKey =
    (env.MOVE_DATABASE_URL ? "MOVE_DATABASE_URL" : undefined) ??
    keys.find((k) => k.endsWith("DATABASE_URL_UNPOOLED")) ??
    keys.find((k) => k.endsWith("DATABASE_URL"));
  const sourceUrl = env.DATABASE_URL_UNPOOLED ?? env.DATABASE_URL;
  const targetUrl = targetKey ? env[targetKey] : undefined;
  if (!sourceUrl || !targetUrl) return null;
  const host = (url: string) => {
    try {
      return new URL(url).hostname.replace("-pooler", "");
    } catch {
      return "";
    }
  };
  if (!host(targetUrl) || host(targetUrl) === host(sourceUrl)) return null;
  const wrap = (fn: NeonQueryFunction<false, false>): Db => ({
    async query<T>(text: string, params: unknown[] = []) {
      return { rows: (await fn.query(text, params)) as T[] };
    },
  });
  return { source: wrap(neon(sourceUrl)), target: wrap(neon(targetUrl)), sourceHost: host(sourceUrl), targetHost: host(targetUrl) };
}
