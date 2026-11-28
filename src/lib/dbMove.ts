/**
 * Moving the database to another Neon database (v0.104, the move to
 * Frankfurt). A temporary tool: the database is Vercel-managed, where
 * Neon's own Import Data Assistant cannot create the target, and nobody
 * here has a terminal for pg_dump. So the app copies itself.
 *
 * It is a small pg_dump of the `public` schema, done over the HTTP driver
 * in steps the browser drives one at a time (so no single request runs
 * long):
 *
 * 1. **schema** — extensions, sequences, tables (columns only), functions,
 *    then column defaults and views. No constraints, indexes or triggers
 *    yet: loading is faster without them, the order tables are filled in
 *    stops mattering, and the change-log triggers must not record the copy
 *    as a flood of new edits.
 * 2. **chunk** — one table, `CHUNK` rows at a time, read as `row_to_json`
 *    and written with `json_populate_recordset`, so every value keeps its
 *    exact type and nothing is parsed in JavaScript on the way.
 * 3. **finish** — primary keys, unique and check constraints, foreign
 *    keys, the remaining indexes, the triggers, sequence ownership and
 *    every sequence's position.
 * 4. **verify** — each table's row count and an md5 of all its rows,
 *    side by side.
 *
 * Everything is read from the source's own catalogue, never from
 * `schema.sql`, so the copy is the database as it actually is — columns
 * added by the old `.mjs` migrations included.
 */

import type { Db } from "./db";

export const CHUNK = 400;

const q = (name: string) => `"${name.replaceAll('"', '""')}"`;
const t = (name: string) => `public.${q(name)}`;

interface ColumnRow {
  name: string;
  type: string;
  not_null: boolean;
  def: string | null;
  generated: string;
  identity: string;
}

export async function tablesOf(db: Db): Promise<string[]> {
  const { rows } = await db.query<{ name: string }>(
    `SELECT c.relname AS name FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') ORDER BY c.relname`,
  );
  return rows.map((r) => r.name);
}

async function columnsOf(db: Db, table: string): Promise<ColumnRow[]> {
  const { rows } = await db.query<ColumnRow>(
    `SELECT a.attname AS name, format_type(a.atttypid, a.atttypmod) AS type, a.attnotnull AS not_null,
            pg_get_expr(d.adbin, d.adrelid) AS def, a.attgenerated AS generated, a.attidentity AS identity
       FROM pg_attribute a
       LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
      WHERE a.attrelid = $1::regclass AND a.attnum > 0 AND NOT a.attisdropped
      ORDER BY a.attnum`,
    [t(table)],
  );
  return rows;
}

/** What is in a database: its tables with row counts, and its size. */
export async function describe(db: Db): Promise<{ tables: { name: string; rows: number }[]; bytes: number; version: string }> {
  const names = await tablesOf(db);
  const counts = await Promise.all(
    names.map(async (name) => {
      const { rows } = await db.query<{ n: string }>(`SELECT count(*) AS n FROM ${t(name)}`);
      return { name, rows: Number(rows[0].n) };
    }),
  );
  const { rows } = await db.query<{ bytes: string; version: string }>(
    "SELECT pg_database_size(current_database()) AS bytes, current_setting('server_version') AS version",
  );
  return { tables: counts, bytes: Number(rows[0].bytes), version: rows[0].version };
}

/** Empties the target's `public` schema — for a copy started over. */
export async function resetTarget(target: Db): Promise<void> {
  await target.query("DROP SCHEMA IF EXISTS public CASCADE");
  await target.query("CREATE SCHEMA public");
}

/** Step 1: everything the data needs to land in, and nothing that would slow or log it. */
export async function copySchema(source: Db, target: Db): Promise<string[]> {
  const done: string[] = [];
  const run = async (sql: string) => {
    await target.query(sql);
    done.push(sql.split("\n")[0].slice(0, 120));
  };

  const unsupported = await source.query<{ what: string }>(
    `SELECT 'identity column ' || c.relname || '.' || a.attname AS what
       FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND a.attidentity <> '' AND NOT a.attisdropped
     UNION ALL
     SELECT 'type ' || t.typname FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace
      WHERE n.nspname = 'public' AND t.typtype IN ('d', 'r', 'm')
     UNION ALL
     SELECT 'materialized view ' || matviewname FROM pg_matviews WHERE schemaname = 'public'`,
  );
  if (unsupported.rows.length > 0) {
    throw new Error(`The copy does not handle: ${unsupported.rows.map((r) => r.what).join(", ")}`);
  }

  const extensions = await source.query<{ name: string }>(
    "SELECT extname AS name FROM pg_extension WHERE extname <> 'plpgsql' ORDER BY extname",
  );
  for (const e of extensions.rows) {
    // Neon installs some of its own (Neon Auth's, for one) that a fresh
    // database may not offer; nothing in `public` depends on those, so a
    // refusal is noted rather than stopping the copy.
    try {
      await run(`CREATE EXTENSION IF NOT EXISTS ${q(e.name)}`);
    } catch (error) {
      done.push(`skipped extension ${e.name}: ${error instanceof Error ? error.message : error}`);
    }
  }

  const enums = await source.query<{ name: string; labels: string[] }>(
    `SELECT t.typname AS name, array_agg(e.enumlabel ORDER BY e.enumsortorder) AS labels
       FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace JOIN pg_enum e ON e.enumtypid = t.oid
      WHERE n.nspname = 'public' GROUP BY t.typname`,
  );
  for (const e of enums.rows) {
    await run(`CREATE TYPE ${t(e.name)} AS ENUM (${e.labels.map((l) => `'${l.replaceAll("'", "''")}'`).join(", ")})`);
  }

  const sequences = await source.query<{
    name: string;
    type: string;
    start: string;
    inc: string;
    min: string;
    max: string;
    cache: string;
    cycle: boolean;
  }>(
    `SELECT c.relname AS name, format_type(s.seqtypid, NULL) AS type, s.seqstart AS start, s.seqincrement AS inc,
            s.seqmin AS min, s.seqmax AS max, s.seqcache AS cache, s.seqcycle AS cycle
       FROM pg_sequence s JOIN pg_class c ON c.oid = s.seqrelid JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' ORDER BY c.relname`,
  );
  for (const s of sequences.rows) {
    await run(
      `CREATE SEQUENCE ${t(s.name)} AS ${s.type} INCREMENT ${s.inc} MINVALUE ${s.min} MAXVALUE ${s.max} START ${s.start} CACHE ${s.cache} ${s.cycle ? "CYCLE" : "NO CYCLE"}`,
    );
  }

  const tables = await tablesOf(source);
  const defaults: string[] = [];
  for (const table of tables) {
    const cols = await columnsOf(source, table);
    const parts = cols.map((c) => {
      if (c.generated === "s") return `${q(c.name)} ${c.type} GENERATED ALWAYS AS (${c.def}) STORED`;
      if (c.def !== null) defaults.push(`ALTER TABLE ${t(table)} ALTER COLUMN ${q(c.name)} SET DEFAULT ${c.def}`);
      return `${q(c.name)} ${c.type}${c.not_null ? " NOT NULL" : ""}`;
    });
    await run(`CREATE TABLE ${t(table)} (\n  ${parts.join(",\n  ")}\n)`);
  }

  // After the tables: a SQL-language function's body is checked when it
  // is created, and may name them.
  const functions = await source.query<{ def: string }>(
    `SELECT pg_get_functiondef(p.oid) AS def FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'public' AND p.prokind IN ('f', 'p')
        AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = p.oid AND d.deptype = 'e')
      ORDER BY p.proname`,
  );
  for (const f of functions.rows) await run(f.def);

  for (const d of defaults) await run(d);

  const views = await source.query<{ name: string; def: string }>(
    "SELECT viewname AS name, definition AS def FROM pg_views WHERE schemaname = 'public' ORDER BY viewname",
  );
  for (const v of views.rows) await run(`CREATE VIEW ${t(v.name)} AS ${v.def}`);

  return done;
}

/** Step 2: one chunk of one table. Answers how many rows moved and whether the table is finished. */
export async function copyChunk(
  source: Db,
  target: Db,
  table: string,
  offset: number,
): Promise<{ copied: number; done: boolean }> {
  const cols = (await columnsOf(source, table)).filter((c) => c.generated !== "s").map((c) => q(c.name));
  // ctid is stable while nothing writes to the table, which the move asks for.
  const { rows } = await source.query<{ r: string }>(
    `SELECT row_to_json(x)::text AS r FROM ${t(table)} x ORDER BY ctid LIMIT ${CHUNK} OFFSET ${Number(offset)}`,
  );
  if (rows.length > 0) {
    await target.query(
      `INSERT INTO ${t(table)} (${cols.join(", ")})
       SELECT ${cols.join(", ")} FROM json_populate_recordset(NULL::${t(table)}, $1::json)`,
      [`[${rows.map((r) => r.r).join(",")}]`],
    );
  }
  return { copied: rows.length, done: rows.length < CHUNK };
}

/** Step 3: the constraints, indexes, triggers and sequence positions. */
export async function finishSchema(source: Db, target: Db): Promise<string[]> {
  const done: string[] = [];
  const run = async (sql: string) => {
    await target.query(sql);
    done.push(sql.slice(0, 120));
  };

  const constraints = await source.query<{ tbl: string; name: string; def: string }>(
    `SELECT c.relname AS tbl, k.conname AS name, pg_get_constraintdef(k.oid) AS def
       FROM pg_constraint k JOIN pg_class c ON c.oid = k.conrelid JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND k.contype IN ('p', 'u', 'x', 'c', 'f')
      ORDER BY CASE k.contype WHEN 'p' THEN 0 WHEN 'u' THEN 1 WHEN 'x' THEN 2 WHEN 'c' THEN 3 ELSE 4 END, c.relname, k.conname`,
  );
  for (const k of constraints.rows) await run(`ALTER TABLE ${t(k.tbl)} ADD CONSTRAINT ${q(k.name)} ${k.def}`);

  const indexes = await source.query<{ def: string }>(
    `SELECT i.indexdef AS def FROM pg_indexes i
      WHERE i.schemaname = 'public'
        AND NOT EXISTS (SELECT 1 FROM pg_constraint k JOIN pg_namespace n ON n.oid = k.connamespace
                         WHERE n.nspname = 'public' AND k.conname = i.indexname AND k.contype IN ('p', 'u', 'x'))
      ORDER BY i.indexname`,
  );
  for (const i of indexes.rows) await run(i.def);

  const owned = await source.query<{ seq: string; tbl: string; col: string }>(
    `SELECT s.relname AS seq, c.relname AS tbl, a.attname AS col
       FROM pg_depend d
       JOIN pg_class s ON s.oid = d.objid AND s.relkind = 'S'
       JOIN pg_namespace n ON n.oid = s.relnamespace AND n.nspname = 'public'
       JOIN pg_class c ON c.oid = d.refobjid
       JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum = d.refobjsubid
      WHERE d.deptype = 'a'`,
  );
  for (const o of owned.rows) await run(`ALTER SEQUENCE ${t(o.seq)} OWNED BY ${t(o.tbl)}.${q(o.col)}`);

  const sequences = await source.query<{ name: string }>(
    `SELECT c.relname AS name FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind = 'S'`,
  );
  for (const s of sequences.rows) {
    const { rows } = await source.query<{ last_value: string; is_called: boolean }>(
      `SELECT last_value, is_called FROM ${t(s.name)}`,
    );
    await target.query(`SELECT setval($1::regclass, $2, $3)`, [t(s.name), rows[0].last_value, rows[0].is_called]);
    done.push(`setval ${s.name} ${rows[0].last_value}`);
  }

  // Last, so loading the rows above wrote nothing to the change log.
  const triggers = await source.query<{ def: string }>(
    `SELECT pg_get_triggerdef(g.oid) AS def FROM pg_trigger g
       JOIN pg_class c ON c.oid = g.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND NOT g.tgisinternal ORDER BY c.relname, g.tgname`,
  );
  for (const g of triggers.rows) await run(g.def);

  return done;
}

export interface TableCheck {
  name: string;
  sourceRows: number;
  targetRows: number | null;
  same: boolean;
}

async function fingerprint(db: Db, table: string): Promise<{ n: number; h: string }> {
  const { rows } = await db.query<{ n: string; h: string }>(
    `SELECT count(*) AS n, md5(coalesce(string_agg(r, E'\\n' ORDER BY r), '')) AS h
       FROM (SELECT row_to_json(x)::text AS r FROM ${t(table)} x) s`,
  );
  return { n: Number(rows[0].n), h: rows[0].h };
}

/** Step 4: every table's count and the md5 of all its rows, on both sides. */
export async function verify(source: Db, target: Db): Promise<{ tables: TableCheck[]; schemaSame: boolean; detail: string[] }> {
  const names = await tablesOf(source);
  const targetNames = new Set(await tablesOf(target));
  const tables: TableCheck[] = [];
  for (const name of names) {
    const a = await fingerprint(source, name);
    const b = targetNames.has(name) ? await fingerprint(target, name) : null;
    tables.push({ name, sourceRows: a.n, targetRows: b?.n ?? null, same: !!b && a.n === b.n && a.h === b.h });
  }

  // The objects themselves, counted by kind, so a missing index or trigger shows.
  const census = async (db: Db) => {
    const { rows } = await db.query<{ kind: string; n: string }>(
      `SELECT 'constraints' AS kind, count(*) AS n FROM pg_constraint k JOIN pg_namespace n ON n.oid = k.connamespace
        WHERE n.nspname = 'public' AND k.contype IN ('p', 'u', 'x', 'c', 'f')
       UNION ALL SELECT 'indexes', count(*) FROM pg_indexes WHERE schemaname = 'public'
       UNION ALL SELECT 'triggers', count(*) FROM pg_trigger g JOIN pg_class c ON c.oid = g.tgrelid
         JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND NOT g.tgisinternal
       UNION ALL SELECT 'functions', count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
         WHERE n.nspname = 'public' AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = p.oid AND d.deptype = 'e')
       UNION ALL SELECT 'views', count(*) FROM pg_views WHERE schemaname = 'public'
       UNION ALL SELECT 'sequences', count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname = 'public' AND c.relkind = 'S'`,
    );
    return new Map(rows.map((r) => [r.kind, Number(r.n)]));
  };
  const [sa, sb] = await Promise.all([census(source), census(target)]);
  const detail = [...sa.keys()].map((k) => `${k}: ${sa.get(k)} → ${sb.get(k) ?? 0}`);
  const schemaSame = [...sa.keys()].every((k) => sa.get(k) === sb.get(k));
  return { tables, schemaSame, detail };
}
