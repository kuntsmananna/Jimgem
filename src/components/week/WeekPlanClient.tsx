"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CalendarDays, ChevronLeft, ChevronRight, ClipboardList, ListChecks, Plus, Store, Trash2, Truck } from "lucide-react";
import type { Task } from "@/lib/tasks";
import type { StaffAccount } from "@/lib/settings";
import { gridHours, placeTimed, type PlanEntry } from "@/lib/weekPlan";
import { Modal } from "@/components/Modal";
import { Field, TextInput, SelectInput } from "@/components/Field";
import { JellyHop } from "@/components/JellyLoader";
import { sendWrite } from "@/components/saveError";
import { notify } from "@/components/Notices";
import { useIsAdmin } from "@/components/RoleContext";

/** Pixels per hour on the laptop grid. */
const HOUR_PX = 52;
/** The shortest a timed block is drawn, so a 15-minute task still has a line of text. */
const MIN_BLOCK_PX = 24;

const WEEKDAY = new Intl.DateTimeFormat("en-GB", { weekday: "short", timeZone: "UTC" });
const WEEKDAY_LONG = new Intl.DateTimeFormat("en-GB", { weekday: "long", timeZone: "UTC" });
const DAY_MONTH = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

const asDate = (iso: string) => new Date(`${iso}T00:00:00Z`);
const dayNumber = (iso: string) => Number(iso.slice(8, 10));

/** How each kind of entry is dressed — the tile colours the Dashboard already uses. */
const KIND_STYLE: Record<PlanEntry["kind"], { fill: string; icon: React.ReactNode; label: string }> = {
  order: { fill: "bg-tile-peach", icon: <ClipboardList size={12} />, label: "Order" },
  delivery: { fill: "bg-tile-mint", icon: <Truck size={12} />, label: "Delivery" },
  event: { fill: "bg-tile-lavender", icon: <Store size={12} />, label: "Sale event" },
  task: { fill: "bg-white", icon: <ListChecks size={12} />, label: "Task" },
};

type Draft = { task: Task | null; date: string; start: string };

/**
 * The week plan (v0.106): a diary of one week, Sunday to Saturday.
 *
 * On a laptop it is the calendar shape — a column per day, an hour scale
 * down the left, what has no time in an "All day" row above the hours, and
 * whatever overlaps split side by side. Clicking an empty hour adds a task
 * there. On a phone seven columns are seven slivers, so it is a strip of
 * the days and the chosen day's agenda under it.
 *
 * Orders open their order, an event its setup (admins), and a task its
 * own small form — tasks are the only thing made here, everything else is
 * read from where it lives.
 */
export function WeekPlanClient({
  days,
  entries,
  today,
  prevWeek,
  nextWeek,
  tasks,
  staff,
}: {
  days: string[];
  entries: Record<string, PlanEntry[]>;
  today: string;
  prevWeek: string;
  nextWeek: string;
  tasks: Task[];
  staff: StaffAccount[];
}) {
  const router = useRouter();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [picked, setPicked] = useState(days.includes(today) ? today : days[0]);
  const shownDay = days.includes(picked) ? picked : days[0];
  const taskByKey = useMemo(() => new Map(tasks.map((t) => [t.key, t])), [tasks]);

  const openEntry = (entry: PlanEntry) => {
    if (entry.kind === "task") {
      const task = taskByKey.get(entry.refId);
      if (task) setDraft({ task, date: entry.date, start: task.startTime ?? "" });
    }
  };
  const addAt = (date: string, start = "") => setDraft({ task: null, date, start });

  const thisWeek = days.includes(today);
  const range = `${DAY_MONTH.format(asDate(days[0]))} – ${DAY_MONTH.format(asDate(days[6]))}`;

  return (
    <div className="flex flex-col gap-4 print:gap-2">
      <div className="flex flex-wrap items-center gap-3">
        <div className="mr-auto min-w-0">
          <h1 className="font-display text-2xl font-extrabold text-ink max-md:hidden">Week plan</h1>
          <p className="text-sm font-semibold text-ink-soft">{range}</p>
        </div>
        <div className="flex items-center gap-1.5 print:hidden">
          <Link
            href={`/week?week=${prevWeek}`}
            aria-label="Previous week"
            className="press flex h-9 w-9 items-center justify-center rounded-full border border-line bg-white/70 text-ink"
          >
            <ChevronLeft size={16} />
          </Link>
          <Link
            href="/week"
            aria-disabled={thisWeek}
            className={`press rounded-full border border-line px-3.5 py-2 text-xs font-semibold ${
              thisWeek ? "bg-black text-cream" : "bg-white/70 text-ink"
            }`}
          >
            This week
          </Link>
          <Link
            href={`/week?week=${nextWeek}`}
            aria-label="Next week"
            className="press flex h-9 w-9 items-center justify-center rounded-full border border-line bg-white/70 text-ink"
          >
            <ChevronRight size={16} />
          </Link>
        </div>
        <button
          onClick={() => addAt(shownDay)}
          className="press flex items-center gap-1.5 rounded-full bg-black px-3.5 py-2 text-xs font-semibold text-cream max-md:hidden print:hidden"
        >
          <Plus size={14} /> Add to plan
        </button>
      </div>

      {/* On a phone Add is the floating button every list page has. */}
      <button
        onClick={() => addAt(shownDay)}
        aria-label="Add to plan"
        className="press fixed right-4 bottom-[calc(4.75rem+env(safe-area-inset-bottom))] z-30 flex h-14 w-14 items-center justify-center rounded-full bg-black text-cream shadow-xl md:hidden print:hidden"
      >
        <Plus size={24} />
      </button>

      <Legend />

      <div className="max-md:hidden">
        <WeekGrid days={days} entries={entries} today={today} onOpen={openEntry} onAdd={addAt} />
      </div>
      <div className="md:hidden">
        <DayStrip days={days} entries={entries} today={today} picked={shownDay} onPick={setPicked} />
        <Agenda
          day={shownDay}
          entries={entries[shownDay] ?? []}
          today={today}
          onOpen={openEntry}
          onAdd={() => addAt(shownDay)}
        />
      </div>

      {draft && (
        <PlanTaskModal
          draft={draft}
          staff={staff}
          onClose={() => setDraft(null)}
          onSaved={() => {
            setDraft(null);
            router.refresh();
          }}
        />
      )}
    </div>
  );
}

function Legend() {
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs font-semibold text-ink-soft max-md:hidden print:hidden">
      {(Object.keys(KIND_STYLE) as PlanEntry["kind"][]).map((kind) => (
        <span key={kind} className="flex items-center gap-1.5">
          <span className={`h-3 w-3 rounded-[4px] border border-ink/15 ${KIND_STYLE[kind].fill}`} />
          {KIND_STYLE[kind].label}
        </span>
      ))}
      <span className="flex items-center gap-1.5">
        <span className="h-3 w-3 rounded-[4px] border border-dashed border-ink/50" />
        Quote / draft
      </span>
    </div>
  );
}

/** Where an entry leads: its order, its event's setup for an admin, or nowhere (a task opens its form). */
function useEntryHref() {
  const admin = useIsAdmin();
  return (entry: PlanEntry): string | null => {
    if (entry.kind === "order" || entry.kind === "delivery") return `/orders?order=${entry.refId}`;
    if (entry.kind === "event") return admin ? `/events/${entry.refId}` : null;
    return null;
  };
}

function entryClass(entry: PlanEntry): string {
  return [
    KIND_STYLE[entry.kind].fill,
    "border text-ink",
    entry.tentative ? "border-dashed border-ink/50" : "border-ink/10",
    entry.done ? "opacity-60 line-through" : "",
  ].join(" ");
}

/** An entry as a pressable thing — a link where it leads somewhere, a button for a task. */
function EntryShell({
  entry,
  onOpen,
  className,
  style,
  children,
}: {
  entry: PlanEntry;
  onOpen: (entry: PlanEntry) => void;
  className: string;
  style?: React.CSSProperties;
  children: React.ReactNode;
}) {
  const hrefOf = useEntryHref();
  const href = hrefOf(entry);
  const title = [entry.title, entry.detail, timeText(entry)].filter(Boolean).join(" · ");
  if (href) {
    return (
      <Link href={href} title={title} className={className} style={style} onClick={(e) => e.stopPropagation()}>
        {children}
      </Link>
    );
  }
  return (
    <button
      type="button"
      title={title}
      className={`text-left ${className}`}
      style={style}
      onClick={(e) => {
        e.stopPropagation();
        onOpen(entry);
      }}
      disabled={entry.kind !== "task"}
    >
      {children}
    </button>
  );
}

const timeText = (entry: PlanEntry) =>
  entry.startLabel ? (entry.endLabel ? `${entry.startLabel}–${entry.endLabel}` : entry.startLabel) : "";

function WeekGrid({
  days,
  entries,
  today,
  onOpen,
  onAdd,
}: {
  days: string[];
  entries: Record<string, PlanEntry[]>;
  today: string;
  onOpen: (entry: PlanEntry) => void;
  onAdd: (date: string, start?: string) => void;
}) {
  const { from, to } = useMemo(() => gridHours(new Map(Object.entries(entries))), [entries]);
  const hours = Array.from({ length: to - from }, (_, i) => from + i);
  const height = (to - from) * HOUR_PX;
  const columns = "3.25rem repeat(7, minmax(0, 1fr))";
  const anyAllDay = days.some((d) => (entries[d] ?? []).some((e) => e.start === null));

  return (
    <div className="overflow-hidden rounded-card border border-line bg-white/60">
      {/* Day headings */}
      <div className="grid border-b border-line" style={{ gridTemplateColumns: columns }}>
        <span />
        {days.map((day) => {
          const isToday = day === today;
          return (
            <div key={day} className="flex items-baseline justify-center gap-1.5 border-l border-line py-2.5">
              <span className={`text-xs font-semibold ${isToday ? "text-accent" : "text-ink-soft"}`}>
                {WEEKDAY.format(asDate(day))}
              </span>
              <span
                className={`flex h-7 min-w-7 items-center justify-center rounded-full px-1 font-display text-base font-bold ${
                  isToday ? "bg-accent text-white" : "text-ink"
                }`}
              >
                {dayNumber(day)}
              </span>
            </div>
          );
        })}
      </div>

      {/* All day */}
      {anyAllDay && (
        <div className="grid border-b border-line" style={{ gridTemplateColumns: columns }}>
          <span className="px-1.5 pt-2 text-right text-[10px] font-semibold leading-tight text-ink-soft">All day</span>
          {days.map((day) => (
            <div
              key={day}
              className={`flex flex-col gap-1 border-l border-line p-1 ${day === today ? "bg-accent/5" : ""}`}
            >
              {(entries[day] ?? [])
                .filter((e) => e.start === null)
                .map((entry) => (
                  <EntryShell
                    key={entry.key}
                    entry={entry}
                    onOpen={onOpen}
                    className={`flex items-center gap-1 rounded-md px-1.5 py-1 text-[11px] font-semibold leading-tight ${entryClass(entry)}`}
                  >
                    <span className="shrink-0 opacity-70">{KIND_STYLE[entry.kind].icon}</span>
                    <span className="truncate" data-private={entry.kind !== "task" ? "" : undefined}>
                      {entry.title}
                    </span>
                  </EntryShell>
                ))}
            </div>
          ))}
        </div>
      )}

      {/* Hours */}
      <div className="grid" style={{ gridTemplateColumns: columns }}>
        <div className="relative" style={{ height }}>
          {hours.map((h, i) => (
            <span
              key={h}
              className="absolute right-1.5 -translate-y-1/2 text-[10px] font-semibold tabular-nums text-ink-soft"
              style={{ top: i * HOUR_PX }}
            >
              {i === 0 ? "" : `${String(h).padStart(2, "0")}:00`}
            </span>
          ))}
        </div>
        {days.map((day) => (
          <DayColumn
            key={day}
            day={day}
            entries={entries[day] ?? []}
            from={from}
            height={height}
            hours={hours.length}
            isToday={day === today}
            onOpen={onOpen}
            onAdd={onAdd}
          />
        ))}
      </div>
    </div>
  );
}

function DayColumn({
  day,
  entries,
  from,
  height,
  hours,
  isToday,
  onOpen,
  onAdd,
}: {
  day: string;
  entries: PlanEntry[];
  from: number;
  height: number;
  hours: number;
  isToday: boolean;
  onOpen: (entry: PlanEntry) => void;
  onAdd: (date: string, start?: string) => void;
}) {
  const placed = useMemo(() => placeTimed(entries), [entries]);
  return (
    <div
      className={`relative cursor-cell border-l border-line ${isToday ? "bg-accent/5" : ""}`}
      style={{
        height,
        backgroundImage: `repeating-linear-gradient(to bottom, transparent 0, transparent ${HOUR_PX - 1}px, var(--color-line) ${HOUR_PX - 1}px, var(--color-line) ${HOUR_PX}px)`,
      }}
      title="Click an empty hour to add a task"
      onClick={(e) => {
        // The hour clicked, rounded down to the half hour.
        const y = e.clientY - e.currentTarget.getBoundingClientRect().top;
        const half = Math.max(0, Math.min(hours * 2 - 1, Math.floor((y / HOUR_PX) * 2)));
        const minutes = from * 60 + half * 30;
        onAdd(day, `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${minutes % 60 ? "30" : "00"}`);
      }}
    >
      {placed.map(({ entry, lane, lanes }) => {
        const top = ((entry.start! - from * 60) / 60) * HOUR_PX;
        const bottom = Math.min(((entry.end! - from * 60) / 60) * HOUR_PX, height);
        const blockHeight = Math.max(bottom - top, MIN_BLOCK_PX);
        return (
          <EntryShell
            key={entry.key}
            entry={entry}
            onOpen={onOpen}
            className={`absolute flex flex-col overflow-hidden rounded-lg px-1.5 py-1 text-[11px] leading-tight shadow-[0_4px_10px_-8px_rgb(150_95_65/0.5)] transition-[filter] hover:brightness-[0.97] ${entryClass(entry)}`}
            style={{
              top: top + 1,
              height: blockHeight - 2,
              left: `calc(${(lane / lanes) * 100}% + 2px)`,
              width: `calc(${100 / lanes}% - 4px)`,
            }}
          >
            <span className="flex items-center gap-1 font-bold">
              <span className="shrink-0 opacity-70">{KIND_STYLE[entry.kind].icon}</span>
              <span className="truncate" data-private={entry.kind !== "task" ? "" : undefined}>
                {entry.title}
              </span>
            </span>
            {blockHeight > 34 && <span className="truncate tabular-nums opacity-75">{timeText(entry)}</span>}
            {blockHeight > 48 && entry.detail && (
              <span className="truncate opacity-75" data-private={entry.kind === "task" ? undefined : ""}>
                {entry.detail}
              </span>
            )}
          </EntryShell>
        );
      })}
    </div>
  );
}

function DayStrip({
  days,
  entries,
  today,
  picked,
  onPick,
}: {
  days: string[];
  entries: Record<string, PlanEntry[]>;
  today: string;
  picked: string;
  onPick: (day: string) => void;
}) {
  return (
    <div className="grid grid-cols-7 gap-1">
      {days.map((day) => {
        const selected = day === picked;
        const count = (entries[day] ?? []).length;
        return (
          <button
            key={day}
            onClick={() => onPick(day)}
            aria-pressed={selected}
            className={`tap flex flex-col items-center gap-0.5 rounded-xl py-2 ${
              selected ? "bg-black text-cream" : "bg-white/70 text-ink"
            }`}
          >
            <span className={`text-[11px] font-semibold ${!selected && day === today ? "text-accent" : "opacity-80"}`}>
              {WEEKDAY.format(asDate(day))}
            </span>
            <span className="font-display text-lg font-bold leading-none">{dayNumber(day)}</span>
            <span className={`h-1.5 w-1.5 rounded-full ${count ? (selected ? "bg-cream" : "bg-accent") : "bg-transparent"}`} />
          </button>
        );
      })}
    </div>
  );
}

function Agenda({
  day,
  entries,
  today,
  onOpen,
  onAdd,
}: {
  day: string;
  entries: PlanEntry[];
  today: string;
  onOpen: (entry: PlanEntry) => void;
  onAdd: () => void;
}) {
  return (
    <div className="mt-4">
      <h2 className="mb-2 font-display text-xl font-bold text-ink">
        {day === today ? <span className="text-accent">Today</span> : WEEKDAY_LONG.format(asDate(day))}{" "}
        <span className="text-base font-semibold text-ink-soft">{DAY_MONTH.format(asDate(day))}</span>
      </h2>
      {entries.length === 0 ? (
        <button
          onClick={onAdd}
          className="tap flex w-full flex-col items-center gap-2 rounded-card border border-dashed border-line px-4 py-8 text-sm font-semibold text-ink-soft"
        >
          <CalendarDays size={22} />
          Nothing planned. Tap to add a task.
        </button>
      ) : (
        <ul className="flex flex-col gap-2">
          {entries.map((entry) => (
            <li key={entry.key} className="motion-row flex gap-3">
              <span className="w-12 shrink-0 pt-3 text-right text-sm font-bold tabular-nums text-ink">
                {entry.startLabel ?? <span className="text-xs font-semibold text-ink-soft">All day</span>}
              </span>
              <EntryShell
                entry={entry}
                onOpen={onOpen}
                className={`tap flex min-w-0 flex-1 flex-col gap-0.5 rounded-xl px-3 py-2.5 ${entryClass(entry)}`}
              >
                <span className="flex items-center gap-1.5 text-[15px] font-bold">
                  <span className="shrink-0 opacity-70">{KIND_STYLE[entry.kind].icon}</span>
                  <span className="min-w-0 break-words" data-private={entry.kind !== "task" ? "" : undefined}>
                    {entry.title}
                  </span>
                </span>
                <span className="text-xs font-semibold opacity-75">
                  {[KIND_STYLE[entry.kind].label, entry.endLabel ? `until ${entry.endLabel}` : ""]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
                {entry.detail && (
                  <span className="text-xs opacity-75" data-private={entry.kind === "task" ? undefined : ""}>
                    {entry.detail}
                  </span>
                )}
              </EntryShell>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Half-hour steps from 06:00 to 23:30 — the times a plan is written in. */
const TIMES = Array.from({ length: 36 }, (_, i) => {
  const m = 6 * 60 + i * 30;
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${m % 60 ? "30" : "00"}`;
});

/**
 * Add or change a task on the plan: what, which day, from and until, who,
 * and — once it exists — done and delete. It saves through the to-do
 * list's own routes, so a planned task is also on the Dashboard's list.
 */
function PlanTaskModal({
  draft,
  staff,
  onClose,
  onSaved,
}: {
  draft: Draft;
  staff: StaffAccount[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const task = draft.task;
  const [title, setTitle] = useState(task?.title ?? "");
  const [date, setDate] = useState(draft.date);
  const [start, setStart] = useState(task ? (task.startTime ?? "") : draft.start);
  const [end, setEnd] = useState(task?.endTime ?? "");
  const [staffId, setStaffId] = useState<number | null>(task?.staffId ?? null);
  const [done, setDone] = useState(Boolean(task?.doneAt));
  const [busy, setBusy] = useState(false);
  const [attempted, setAttempted] = useState(false);

  const endTooEarly = Boolean(start && end && end <= start);
  const missingTitle = !title.trim();

  // Times the stored task already has stay offerable even off the half hour.
  const startOptions = start && !TIMES.includes(start) ? [start, ...TIMES].sort() : TIMES;
  const endOptions = end && !TIMES.includes(end) ? [end, ...TIMES].sort() : TIMES;

  async function save() {
    setAttempted(true);
    if (missingTitle || endTooEarly || !date || busy) return;
    setBusy(true);
    const { error } = await sendWrite("task", task ? `/api/tasks/${task.key}` : "/api/tasks", {
      method: task ? "PATCH" : "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: title.trim(),
        staffId,
        done,
        planDate: date,
        startTime: start || null,
        endTime: start ? end || null : null,
      }),
    });
    setBusy(false);
    if (error) {
      notify(error);
      return;
    }
    onSaved();
  }

  async function remove() {
    if (!task || busy) return;
    setBusy(true);
    const { error } = await sendWrite("task", `/api/tasks/${task.key}`, { method: "DELETE" });
    setBusy(false);
    if (error) {
      notify(error);
      return;
    }
    onSaved();
  }

  return (
    <Modal title={task ? "Planned task" : "Add to the plan"} icon={<CalendarDays size={17} />} onClose={onClose}>
      <div className="fields-lit flex flex-col gap-3">
        <Field label="What" error={attempted && missingTitle ? "Say what needs doing." : undefined}>
          <TextInput
            autoFocus={!task}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") void save();
            }}
          />
        </Field>
        <Field label="Day">
          <TextInput type="date" value={date} onChange={(e) => setDate(e.target.value)} required />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="From">
            <SelectInput
              value={start}
              onChange={(e) => {
                setStart(e.target.value);
                if (!e.target.value) setEnd("");
              }}
            >
              <option value="">No time</option>
              {startOptions.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </SelectInput>
          </Field>
          <Field label="Until" error={attempted && endTooEarly ? "Ends after it starts." : undefined}>
            <SelectInput value={end} onChange={(e) => setEnd(e.target.value)} disabled={!start}>
              <option value="">{start ? "An hour" : "—"}</option>
              {endOptions.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </SelectInput>
          </Field>
        </div>
        <Field label="Who">
          <SelectInput
            value={staffId ?? ""}
            onChange={(e) => setStaffId(e.target.value ? Number(e.target.value) : null)}
          >
            <option value="">Anyone</option>
            {staff.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </SelectInput>
        </Field>
        {task && (
          <label className="flex items-center gap-2 text-sm font-semibold text-ink">
            <input type="checkbox" checked={done} onChange={(e) => setDone(e.target.checked)} className="h-4 w-4" />
            Done
          </label>
        )}

        <div className="mt-2 flex items-center gap-2">
          {task && (
            <button
              onClick={() => void remove()}
              aria-label="Delete this task"
              className="press flex h-9 w-9 items-center justify-center rounded-full border border-line text-ink-soft"
            >
              <Trash2 size={15} />
            </button>
          )}
          <span className="flex-1" />
          <button onClick={onClose} className="rounded-full border border-line px-4 py-1.5 text-xs font-semibold text-ink">
            Cancel
          </button>
          <button
            onClick={() => void save()}
            className="press inline-flex min-w-[5.5rem] items-center justify-center rounded-full bg-black px-4 py-1.5 text-xs font-semibold text-cream"
          >
            {busy ? <JellyHop label="Saving" /> : task ? "Save" : "Add"}
          </button>
        </div>
      </div>
    </Modal>
  );
}
