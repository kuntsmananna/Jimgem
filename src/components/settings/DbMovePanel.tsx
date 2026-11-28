"use client";

import { useState } from "react";
import { CircleAlert, CircleCheck } from "lucide-react";
import { PaneHeader, PANE_ACTION_CLASS } from "@/components/Pane";
import { JellyHop } from "@/components/JellyLoader";
import { count } from "@/lib/money";

interface Side {
  tables: { name: string; rows: number }[];
  bytes: number;
  version: string;
}
interface Check {
  sourceHost: string;
  targetHost: string;
  source: Side;
  target: Side;
}
interface Verify {
  tables: { name: string; sourceRows: number; targetRows: number | null; same: boolean }[];
  schemaSame: boolean;
  detail: string[];
}

/** "eu-central-1" out of a Neon host name, which is where the region is written. */
const regionOf = (host: string) => host.match(/\.([a-z]{2}-[a-z]+-\d)\./)?.[1] ?? host;
const mb = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;

async function call<T>(init?: { action: string; table?: string; offset?: number }): Promise<T> {
  const response = await fetch("/api/admin/db-move", {
    method: init ? "POST" : "GET",
    headers: init ? { "Content-Type": "application/json" } : undefined,
    body: init ? JSON.stringify(init) : undefined,
  });
  const body = (await response.json().catch(() => ({}))) as T & { error?: string };
  if (!response.ok) throw new Error(body.error ?? `The server answered ${response.status}.`);
  return body;
}

/**
 * The database move (v0.104, temporary): copies this database into the
 * second one connected in Vercel, step by step, then checks every table
 * row for row. Shown only while a second database is connected; the page
 * says which two it sees, by region, before anything is pressed.
 */
export function DbMovePanel({ sourceHost, targetHost }: { sourceHost: string; targetHost: string }) {
  const [check, setCheck] = useState<Check | null>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<Verify | null>(null);

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const look = () => run(async () => setCheck(await call<Check>()));

  const empty = () =>
    run(async () => {
      if (!window.confirm(`Empty the new database (${regionOf(targetHost)})? Only that one is touched.`)) return;
      await call({ action: "reset" });
      setCheck(await call<Check>());
    });

  const copy = () =>
    run(async () => {
      setResult(null);
      const total = Math.max(1, check?.source.tables.reduce((s, t) => s + t.rows, 0) ?? 1);
      let moved = 0;
      setStatus("Creating the tables…");
      setProgress(0);
      const { tables } = await call<{ tables: string[] }>({ action: "schema" });
      for (const table of tables) {
        let offset = 0;
        for (;;) {
          setStatus(`Copying ${table}…`);
          const r = await call<{ copied: number; done: boolean }>({ action: "chunk", table, offset });
          offset += r.copied;
          moved += r.copied;
          setProgress(Math.min(0.95, moved / total));
          if (r.done) break;
        }
      }
      setStatus("Adding keys, indexes and triggers…");
      await call({ action: "finish" });
      setStatus("Checking every row…");
      const v = await call<Verify>({ action: "verify" });
      setProgress(1);
      setResult(v);
      setStatus("");
      setCheck(await call<Check>());
    });

  const sourceRows = check?.source.tables.reduce((s, t) => s + t.rows, 0) ?? 0;
  const targetRows = check?.target.tables.reduce((s, t) => s + t.rows, 0) ?? 0;
  const ok = result && result.schemaSame && result.tables.every((t) => t.same);

  return (
    <section className="min-w-0 rounded-card border-2 border-accent/40 bg-card p-6">
      <PaneHeader
        title="Move the database"
        description="Copies this database into the second one connected in Vercel, then checks every table row for row. Temporary — it goes once the move is done."
        action={
          <button type="button" onClick={look} disabled={busy} className={PANE_ACTION_CLASS}>
            Check both
          </button>
        }
      />

      <dl className="mt-4 grid grid-cols-[auto_1fr_auto] gap-x-4 gap-y-1.5 text-sm">
        <dt className="font-semibold text-ink-soft">From</dt>
        <dd className="truncate font-bold">{regionOf(sourceHost)}</dd>
        <dd className="text-end tabular-nums">
          {check ? `${check.source.tables.length} tables · ${count(sourceRows)} rows · ${mb(check.source.bytes)} · PG ${check.source.version.split(" ")[0]}` : ""}
        </dd>
        <dt className="font-semibold text-ink-soft">To</dt>
        <dd className="truncate font-bold">{regionOf(targetHost)}</dd>
        <dd className="text-end tabular-nums">
          {check ? `${check.target.tables.length} tables · ${count(targetRows)} rows · PG ${check.target.version.split(" ")[0]}` : ""}
        </dd>
      </dl>

      {check && !result && (
        <div className="mt-4 flex flex-wrap items-center gap-2">
          {check.target.tables.length > 0 ? (
            <>
              <p className="text-sm">The new database already has tables in it.</p>
              <button type="button" onClick={empty} disabled={busy} className="press rounded-full border border-line px-4 py-2 text-sm font-bold">
                Empty the new database
              </button>
            </>
          ) : (
            <button type="button" onClick={copy} disabled={busy} className="press rounded-full bg-black px-5 py-2.5 text-sm font-bold text-cream">
              Copy everything
            </button>
          )}
          <p className="w-full text-xs text-ink-soft">
            Nobody should be working in the app while it copies — anything saved meanwhile stays behind.
          </p>
        </div>
      )}

      {busy && (
        <div className="mt-4" role="status">
          <p className="flex items-center gap-2 text-sm font-semibold">
            <JellyHop /> {status || "Working…"}
          </p>
          {progress > 0 && (
            <span className="mt-2 block h-2 overflow-hidden rounded-full bg-line/60">
              <span className="block h-full rounded-full bg-accent transition-[width]" style={{ width: `${progress * 100}%` }} />
            </span>
          )}
        </div>
      )}

      {error && (
        <p className="mt-4 flex items-start gap-2 rounded-lg bg-tile-peach px-3 py-2 text-sm" role="alert">
          <CircleAlert size={16} className="mt-0.5 shrink-0" aria-hidden />
          {error}
        </p>
      )}

      {result && (
        <div className="mt-4">
          {ok ? (
            <p className="flex items-center gap-2 text-sm font-bold">
              <CircleCheck size={18} className="text-accent" aria-hidden />
              All {result.tables.length} tables match, row for row.
            </p>
          ) : (
            <p className="flex items-center gap-2 text-sm font-bold text-due">
              <CircleAlert size={18} aria-hidden />
              Something does not match — don&rsquo;t switch over yet.
            </p>
          )}
          <p className="mt-1 text-xs text-ink-soft">{result.detail.join(" · ")}</p>
          {!ok && (
            <ul className="mt-2 text-xs">
              {result.tables
                .filter((t) => !t.same)
                .map((t) => (
                  <li key={t.name}>
                    {t.name}: {t.sourceRows} → {t.targetRows ?? "missing"}
                  </li>
                ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
