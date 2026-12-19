#!/usr/bin/env node
/*
 * Turn a downloaded backup into the SQL that puts it back.
 *
 *   node scripts/restore-snapshot.mjs jimgem-backup-12.json > restore.sql
 *   node scripts/restore-snapshot.mjs backup.json --only orders,order_package_lines
 *
 * It prints SQL and touches nothing: the restore itself is a paste into
 * the database console, where it runs as one transaction that either
 * lands whole or not at all. That is deliberate — a restore is rare,
 * consequential, and worth reading before it runs. There is no "just do
 * it" flag for the same reason.
 *
 * The file carries the order its tables have to be written in (parents
 * before children), recorded when the snapshot was taken, so this works
 * against an empty database as well as a full one.
 */
import { readFileSync } from "node:fs";

const [file, ...flags] = process.argv.slice(2);
if (!file) {
  console.error("usage: node scripts/restore-snapshot.mjs <backup.json> [--only table,table]");
  process.exit(1);
}

const only = flagValue(flags, "--only")?.split(",").map((name) => name.trim());
const snapshot = JSON.parse(readFileSync(file, "utf8"));
const data = snapshot.data;
if (!data) {
  console.error("That file has no `data` — is it a Jimgem backup?");
  process.exit(1);
}
// Every backup carries the order its tables must be written back in;
// falling back to whatever order the keys happen to be in is the best
// that can be done for a file from before that was recorded.
const tableOrder = snapshot.tableOrder ?? Object.keys(data);

const tables = tableOrder.filter((table) => data[table] && (!only || only.includes(table)));

/*
 * Each column's Postgres type, recorded since v0.107. A file from before
 * that falls back to the array columns known to exist then: the driver
 * hands an INTEGER[] back as a JS array, and written back as jsonb it
 * failed the whole restore.
 */
const LEGACY_ARRAY_COLUMNS = { events: { seller_ids: "_int4" }, event_deals: { preset_ids: "_int4" } };
const columnTypes = snapshot.columnTypes ?? LEGACY_ARRAY_COLUMNS;

/** Not a bcrypt hash at all, so `compare` against it is always false. */
const UNUSABLE_HASH = "'!'";

const warnings = [];
const out = [];
out.push(`-- Restored from a Jimgem backup taken ${snapshot.takenAt} on ${snapshot.appVersion}.`);
out.push(`-- ${tables.length} tables, ${tables.reduce((n, t) => n + data[t].length, 0)} rows.`);
out.push(
  only
    ? "-- Partial restore: only the tables named on the command line are touched."
    : "-- Full restore: every table below is emptied first.",
);
out.push("BEGIN;");
if (only) {
  /*
   * A partial restore empties the tables it names, and a foreign key from a
   * table it does not name either cascades (an order's package lines go
   * with it) or refuses (a payment link pointing at an order). Either way
   * the damage reaches past the list, so the SQL checks first and stops,
   * naming the table to add (v0.107).
   */
  const list = `ARRAY[${tables.map((t) => quote(t)).join(", ")}]::text[]`;
  out.push(`DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT conrelid::regclass::text AS child, confrelid::regclass::text AS parent
      FROM pg_constraint
     WHERE contype = 'f'
       AND confrelid::regclass::text = ANY(${list})
       AND NOT (conrelid::regclass::text = ANY(${list}))
  LOOP
    RAISE EXCEPTION 'Restoring % would also empty or be blocked by %, which is not in --only. Add it to the list.', r.parent, r.child;
  END LOOP;
END $$;`);
}
// Emptied children-first, written parents-first. CASCADE would reach past
// the tables being restored, which for a partial restore is exactly the
// damage this is meant to undo.
for (const table of [...tables].reverse()) out.push(`DELETE FROM ${quoteName(table)};`);

for (const table of tables) {
  // By id where there is one (v0.107), so a row is never written before a
  // row of its own table it points at — a monthly expense and its series.
  const rows = [...data[table]].sort((a, b) =>
    typeof a.id === "number" && typeof b.id === "number" ? a.id - b.id : 0,
  );
  if (rows.length === 0) continue;
  const types = columnTypes[table] ?? {};
  const columns = Object.keys(rows[0]);
  /*
   * A downloaded backup has the login hashes stripped out of it (see
   * getSnapshotDocument), and staff.password_hash is NOT NULL — so the
   * rows are restored with a hash that cannot match anything, and both
   * logins are set again by hand afterwards. Failing closed: an account
   * nobody can sign into is the right state for one restored from a file
   * that never carried its password.
   */
  const blankedLogins = table === "staff" && !columns.includes("password_hash");
  if (blankedLogins) {
    columns.push("password_hash");
    warnings.push(
      `-- NOTE: ${rows.length} staff rows come back with no usable password (the download redacts it).`,
      "--       Set each one afterwards, e.g. from Settings > Team, before anyone tries to sign in.",
    );
  }
  // The column list is the same for every row of a table; built once
  // rather than re-quoted and re-joined a few thousand times.
  const columnList = columns.map(quoteName).join(", ");
  out.push("");
  out.push(`-- ${table}: ${rows.length} rows`);
  for (const row of rows) {
    out.push(
      `INSERT INTO ${quoteName(table)} (${columnList}) VALUES (${columns
        .map((column) =>
          blankedLogins && column === "password_hash" ? UNUSABLE_HASH : literal(row[column], types[column]),
        )
        .join(", ")});`,
    );
  }
  // The ids came back as they were, so the sequence behind them has to be
  // moved past the highest one or the next insert collides with history.
  // Only where there is an `id` at all: `prices` is keyed by its name, and
  // a max(id) over it fails when the statement is parsed, never mind run.
  if (columns.includes("id")) {
    out.push(
      `SELECT setval(pg_get_serial_sequence('${table}', 'id'), COALESCE((SELECT max(id) FROM ${quoteName(
        table,
      )}), 1)) WHERE pg_get_serial_sequence('${table}', 'id') IS NOT NULL;`,
    );
  }
}
out.push("");
out.push("COMMIT;");
// Warnings first, where they will be read, rather than buried mid-file.
console.log([...warnings, ...out].join("\n"));

function flagValue(argv, name) {
  const at = argv.indexOf(name);
  return at === -1 ? undefined : argv[at + 1];
}

function quoteName(name) {
  return `"${String(name).replace(/"/g, '""')}"`;
}

/**
 * Every value as SQL, with JSON left as JSON rather than flattened — and a
 * Postgres array (a udt name starting "_", e.g. `_int4`) as an array.
 */
function literal(value, type) {
  if (value === null || value === undefined) return "NULL";
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "NULL";
  if (typeof value === "boolean") return value ? "TRUE" : "FALSE";
  if (Array.isArray(value) && typeof type === "string" && type.startsWith("_")) {
    return `${quote(arrayText(value))}::${type.slice(1)}[]`;
  }
  if (typeof value === "object") return `${quote(JSON.stringify(value))}::jsonb`;
  return quote(String(value));
}

/** A JS array as Postgres's array text, `{1,2,"a b"}`. */
function arrayText(items) {
  const parts = items.map((item) => {
    if (item === null || item === undefined) return "NULL";
    if (typeof item === "number" || typeof item === "boolean") return String(item);
    return `"${String(item).replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
  });
  return `{${parts.join(",")}}`;
}

// A function declaration, not a const: the module's top-level code runs
// before it would be initialised.
function quote(text) {
  return `'${text.replace(/'/g, "''")}'`;
}
