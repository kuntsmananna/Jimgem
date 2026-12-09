"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CalendarDays, ChevronLeft, ChevronRight, ClipboardList, Clock, ListChecks, Plus, Store, Trash2, Truck } from "lucide-react";
import type { Task } from "@/lib/tasks";
import type { StaffAccount } from "@/lib/settings";
import type { PlanEntry } from "@/lib/weekPlan";
import { Modal } from "@/components/Modal";
import { Field, TextInput, SelectInput } from "@/components/Field";
import { JellyHop } from "@/components/JellyLoader";
import { sendWrite } from "@/components/saveError";
import { notify } from "@/components/Notices";
import { useIsAdmin } from "@/components/RoleContext";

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
  hours,
  hoursAvailable,
}: {
  days: string[];
  entries: Record<string, PlanEntry[]>;
  today: string;
  prevWeek: string;
  nextWeek: string;
  tasks: Task[];
  staff: StaffAccount[];
  /** Day → planned working hours (v0.106.1); a day with none is absent. */
  hours: Record<string, number>;
  /** False until migration 044 is run — the hours are then not offered. */
  hoursAvailable: boolean;
}) {
  const router = useRouter();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [hoursDay, setHoursDay] = useState<string | null>(null);
  const editHours = hoursAvailable ? setHoursDay : undefined;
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

  // A task dragged to another day (v0.106.5) moves there at once, before
  // the server has answered: the moves are kept against the entries they
  // were made on, so the next refresh — which carries them — replaces them.
  const [moves, setMoves] = useState<{ base: typeof entries; to: Record<string, string> }>({ base: entries, to: {} });
  const liveMoves = useMemo(() => (moves.base === entries ? moves.to : {}), [moves, entries]);
  const shownEntries = useMemo(() => applyMoves(entries, liveMoves), [entries, liveMoves]);

  const moveTask = async (entry: PlanEntry, date: string) => {
    const task = taskByKey.get(entry.refId);
    if (!task || entry.date === date) return;
    setMoves({ base: entries, to: { ...liveMoves, [entry.key]: date } });
    const { error } = await sendWrite("task", `/api/tasks/${task.key}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: task.title,
        staffId: task.staffId,
        done: Boolean(task.doneAt),
        planDate: date,
        startTime: task.startTime ?? null,
        endTime: task.startTime ? (task.endTime ?? null) : null,
      }),
    });
    if (error) {
      notify(error);
      setMoves((m) => {
        const to = { ...m.to };
        delete to[entry.key];
        return { ...m, to };
      });
      return;
    }
    router.refresh();
  };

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
        <WeekGrid
          days={days}
          entries={shownEntries}
          today={today}
          hours={hours}
          onHours={editHours}
          onOpen={openEntry}
          onAdd={addAt}
          onMove={moveTask}
        />
      </div>
      <div className="md:hidden">
        <DayStrip days={days} entries={shownEntries} today={today} picked={shownDay} onPick={setPicked} />
        <Agenda
          day={shownDay}
          entries={shownEntries[shownDay] ?? []}
          today={today}
          hours={hours[shownDay] ?? null}
          onHours={editHours}
          onOpen={openEntry}
          onAdd={() => addAt(shownDay)}
        />
      </div>

      {hoursDay && (
        <HoursModal
          day={hoursDay}
          hours={hours[hoursDay] ?? null}
          onClose={() => setHoursDay(null)}
          onSaved={() => {
            setHoursDay(null);
            router.refresh();
          }}
        />
      )}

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
/** The days' entries with the dragged tasks moved, each day's tasks in plan order. */
function applyMoves(entries: Record<string, PlanEntry[]>, to: Record<string, string>): Record<string, PlanEntry[]> {
  const moved = Object.keys(to);
  if (!moved.length) return entries;
  const out: Record<string, PlanEntry[]> = {};
  const carried: PlanEntry[] = [];
  for (const [day, list] of Object.entries(entries)) {
    out[day] = list.filter((e) => {
      if (to[e.key] && to[e.key] !== day) {
        carried.push({ ...e, date: to[e.key] });
        return false;
      }
      return true;
    });
  }
  for (const e of carried) {
    const list = (out[e.date] ??= []);
    list.push(e);
    const rest = list.filter((x) => x.kind !== "task");
    const tasks = list
      .filter((x) => x.kind === "task")
      .sort((a, b) => (a.start ?? -1) - (b.start ?? -1) || Number(a.refId) - Number(b.refId));
    out[e.date] = [...rest, ...tasks];
  }
  return out;
}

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

/**
 * The laptop week: a column per day, each a plain list — the day's hours
 * of work under its heading, then its orders, vans and events, then its
 * tasks (the order `planWeek` sorts them in). No hour scale: the owner
 * plans a day as a list of jobs, and a timed thing simply says its time.
 */
function WeekGrid({
  days,
  entries,
  today,
  hours: planHours,
  onHours,
  onOpen,
  onAdd,
  onMove,
}: {
  days: string[];
  entries: Record<string, PlanEntry[]>;
  today: string;
  hours: Record<string, number>;
  onHours?: (day: string) => void;
  onOpen: (entry: PlanEntry) => void;
  onAdd: (date: string, start?: string) => void;
  onMove: (entry: PlanEntry, date: string) => void;
}) {
  // Native drag and drop: a task is dragged by itself, a day takes it
  // anywhere in its column. Orders, vans and events live elsewhere and
  // are not draggable — their day is the order's date.
  const [dragging, setDragging] = useState<PlanEntry | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const endDrag = () => {
    setDragging(null);
    setOver(null);
  };
  return (
    <div className="grid grid-cols-7 overflow-hidden rounded-card border border-line bg-white/60">
      {days.map((day, i) => {
        const isToday = day === today;
        const list = entries[day] ?? [];
        return (
          <div
            key={day}
            onDragOver={(e) => {
              if (!dragging) return;
              e.preventDefault();
              e.dataTransfer.dropEffect = "move";
              if (over !== day) setOver(day);
            }}
            onDragLeave={(e) => {
              if (over === day && !e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(null);
            }}
            onDrop={(e) => {
              e.preventDefault();
              if (dragging) onMove(dragging, day);
              endDrag();
            }}
            className={`group flex min-w-0 flex-col transition-colors ${i ? "border-l border-line" : ""} ${
              over === day && dragging?.date !== day ? "bg-accent/15" : isToday ? "bg-accent/5" : ""
            }`}
          >
            <div className="flex flex-col items-center gap-1.5 border-b border-line py-2.5">
              <span className="flex items-baseline gap-1.5">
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
              </span>
              <HoursChip hours={planHours[day] ?? null} onEdit={onHours ? () => onHours(day) : undefined} />
            </div>
            <ul className="flex min-h-48 flex-1 flex-col gap-1 p-1.5">
              {list.map((entry, at) => (
                <li
                  key={entry.key}
                  draggable={entry.kind === "task"}
                  onDragStart={(e) => {
                    e.dataTransfer.effectAllowed = "move";
                    e.dataTransfer.setData("text/plain", entry.title);
                    setDragging(entry);
                  }}
                  onDragEnd={endDrag}
                  className={`${entry.kind === "task" && at > 0 && list[at - 1].kind !== "task" ? "mt-2" : ""} ${
                    entry.kind === "task" ? "cursor-grab active:cursor-grabbing" : ""
                  } ${dragging?.key === entry.key ? "opacity-40" : ""}`}
                >
                  <EntryShell
                    entry={entry}
                    onOpen={onOpen}
                    className={`flex w-full flex-col gap-0.5 rounded-lg px-2 py-1.5 text-[12px] leading-snug transition-[filter] hover:brightness-[0.97] ${entryClass(entry)}`}
                  >
                    <span className="flex items-start gap-1 font-semibold">
                      <span className="mt-0.5 shrink-0 opacity-70">{KIND_STYLE[entry.kind].icon}</span>
                      <span dir="auto" className="min-w-0 break-words" data-private={entry.kind !== "task" ? "" : undefined}>
                        {entry.title}
                      </span>
                    </span>
                    {(entry.startLabel || entry.detail) && (
                      <span className="text-[11px] opacity-75">
                        {timeText(entry) && <span className="tabular-nums">{timeText(entry)}</span>}
                        {timeText(entry) && entry.detail ? " · " : ""}
                        {entry.detail && (
                          <span data-private={entry.kind === "task" ? undefined : ""}>{entry.detail}</span>
                        )}
                      </span>
                    )}
                  </EntryShell>
                </li>
              ))}
              <li className="mt-auto pt-1">
                <button
                  type="button"
                  onClick={() => onAdd(day)}
                  className="flex w-full items-center justify-center gap-1 rounded-lg py-1.5 text-[11px] font-semibold text-ink-soft opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100 print:hidden"
                >
                  <Plus size={12} /> Add
                </button>
              </li>
            </ul>
          </div>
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
  hours,
  onHours,
  onOpen,
  onAdd,
}: {
  day: string;
  entries: PlanEntry[];
  today: string;
  hours: number | null;
  onHours?: (day: string) => void;
  onOpen: (entry: PlanEntry) => void;
  onAdd: () => void;
}) {
  // A day that is all untimed is a plain list, with no empty time column down its side.
  const anyTimed = entries.some((e) => e.startLabel);
  return (
    <div className="mt-4">
      <div className="mb-2 flex items-center gap-2">
        <h2 className="mr-auto font-display text-xl font-bold text-ink">
          {day === today ? <span className="text-accent">Today</span> : WEEKDAY_LONG.format(asDate(day))}{" "}
          <span className="text-base font-semibold text-ink-soft">{DAY_MONTH.format(asDate(day))}</span>
        </h2>
        <HoursChip hours={hours} onEdit={onHours ? () => onHours(day) : undefined} size="md" />
      </div>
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
              {anyTimed && (
                <span className="w-12 shrink-0 pt-3 text-right text-sm font-bold tabular-nums text-ink">
                  {entry.startLabel ?? ""}
                </span>
              )}
              <EntryShell
                entry={entry}
                onOpen={onOpen}
                className={`tap flex min-w-0 flex-1 flex-col gap-0.5 rounded-xl px-3 py-2.5 ${entryClass(entry)}`}
              >
                <span className="flex items-center gap-1.5 text-[15px] font-bold">
                  <span className="shrink-0 opacity-70">{KIND_STYLE[entry.kind].icon}</span>
                  <span dir="auto" className="min-w-0 break-words" data-private={entry.kind !== "task" ? "" : undefined}>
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

const hoursText = (h: number) => `${Number.isInteger(h) ? h : h.toFixed(2).replace(/0$/, "")} h of work`;

/**
 * A day's planned working hours, above its orders and tasks: a dark pill
 * with a clock, because it is a fact about the day rather than one more
 * thing to do in it. A day without a figure offers "+ Hours" — on a laptop
 * only while its heading is hovered, so seven of them do not crowd the row.
 */
function HoursChip({ hours, onEdit, size = "sm" }: { hours: number | null; onEdit?: () => void; size?: "sm" | "md" }) {
  const big = size === "md";
  if (hours === null) {
    if (!onEdit) return big ? null : <span className="h-5" />;
    return (
      <button
        type="button"
        onClick={onEdit}
        className={`press flex items-center gap-1 rounded-full border border-dashed border-ink/30 font-semibold text-ink-soft ${
          big ? "px-3 py-1.5 text-xs" : "h-5 px-2 text-[10px] opacity-0 group-hover:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100"
        }`}
      >
        <Plus size={big ? 12 : 10} /> Hours
      </button>
    );
  }
  const body = (
    <>
      <Clock size={big ? 13 : 11} />
      {hoursText(hours)}
    </>
  );
  const className = `flex items-center gap-1 rounded-full bg-ink font-bold text-cream tabular-nums ${
    big ? "px-3 py-1.5 text-xs" : "h-5 px-2 text-[10px]"
  }`;
  return onEdit ? (
    <button type="button" onClick={onEdit} className={`press ${className}`} title="Change the planned hours">
      {body}
    </button>
  ) : (
    <span className={className}>{body}</span>
  );
}

/** Set, change or clear a day's planned working hours. */
function HoursModal({
  day,
  hours,
  onClose,
  onSaved,
}: {
  day: string;
  hours: number | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [value, setValue] = useState(hours === null ? "" : String(hours));
  const [busy, setBusy] = useState(false);
  const parsed = value.trim() === "" ? null : Number(value);
  const invalid = parsed !== null && (!Number.isFinite(parsed) || parsed <= 0 || parsed > 24);

  async function save(next: number | null) {
    if (busy || (next !== null && invalid)) return;
    setBusy(true);
    const { error } = await sendWrite("hours", `/api/plan-days/${day}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ hours: next }),
    });
    setBusy(false);
    if (error) {
      notify(error);
      return;
    }
    onSaved();
  }

  return (
    <Modal
      title={`Hours of work · ${WEEKDAY.format(asDate(day))} ${DAY_MONTH.format(asDate(day))}`}
      icon={<Clock size={17} />}
      onClose={onClose}
    >
      <div className="fields-lit flex flex-col gap-3">
        <Field label="Hours planned" error={invalid ? "Between 0 and 24." : undefined}>
          <TextInput
            autoFocus
            type="number"
            inputMode="decimal"
            step="0.5"
            min="0"
            max="24"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") void save(parsed);
            }}
          />
        </Field>
        <div className="mt-2 flex items-center gap-2">
          {hours !== null && (
            <button
              onClick={() => void save(null)}
              className="rounded-full border border-line px-4 py-1.5 text-xs font-semibold text-ink-soft"
            >
              Clear
            </button>
          )}
          <span className="flex-1" />
          <button onClick={onClose} className="rounded-full border border-line px-4 py-1.5 text-xs font-semibold text-ink">
            Cancel
          </button>
          <button
            onClick={() => void save(parsed)}
            className="press inline-flex min-w-[5.5rem] items-center justify-center rounded-full bg-black px-4 py-1.5 text-xs font-semibold text-cream"
          >
            {busy ? <JellyHop label="Saving" /> : "Save"}
          </button>
        </div>
      </div>
    </Modal>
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
