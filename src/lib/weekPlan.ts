/**
 * The week plan's arithmetic (v0.106): which days a week holds, what each
 * day carries, and where a timed entry sits in its column. Client-safe and
 * pure — the page reads the data, this decides the shape — and tested.
 *
 * A day carries three kinds of thing: the **orders** (the event at its
 * start time, and a second entry for the van where it has a delivery
 * time), the **sale events**, and the **tasks** somebody put on that day.
 * Anything with no time is the day's "all day" list rather than a guess at
 * an hour.
 */

import type { Order } from "./orderTypes";
import { hasDelivery } from "./orderTypes";

/** How long an order's event and its delivery are drawn — the calendar sync's own figures. */
export const PLAN_EVENT_MINUTES = 180;
export const PLAN_DELIVERY_MINUTES = 60;
/** A task with a start and no end is drawn this long. */
export const PLAN_TASK_MINUTES = 60;

export type PlanKind = "order" | "delivery" | "event" | "task";

export interface PlanEntry {
  key: string;
  kind: PlanKind;
  title: string;
  /** A second line: units and place, the seller's name, who a task is for. */
  detail: string;
  date: string;
  /** Minutes since midnight, or null for "all day". */
  start: number | null;
  end: number | null;
  /** "HH:MM" as stored, for the label. */
  startLabel: string | null;
  endLabel: string | null;
  /** The order's or event's id; the task's key. */
  refId: string;
  /** A quote, or an event still in draft — drawn dashed. */
  tentative?: boolean;
  /** A finished task. */
  done?: boolean;
  staffId?: number | null;
}

export interface PlanTask {
  key: string;
  title: string;
  staffId: number | null;
  staffName: string | null;
  doneAt: string | null;
  planDate: string | null;
  startTime: string | null;
  endTime: string | null;
}

export interface PlanEvent {
  id: number;
  name: string;
  date: string;
  location: string;
  startsAt: string | null;
  endsAt: string | null;
  status: string;
}

/** YYYY-MM-DD plus `n` days, by the calendar — no clock, no time zone. */
export function addDays(iso: string, n: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1, d + n));
  return date.toISOString().slice(0, 10);
}

/** The Sunday on or before `iso` — an Israeli week starts on Sunday. */
export function weekStart(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  const weekday = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return addDays(iso, -weekday);
}

/** The seven days from a Sunday. */
export function weekDays(start: string): string[] {
  return Array.from({ length: 7 }, (_, i) => addDays(start, i));
}

/** "HH:MM" → minutes since midnight, or null. */
export function minutesOf(clock: string | null | undefined): number | null {
  if (!clock) return null;
  const match = /^(\d{1,2}):(\d{2})/.exec(clock);
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

/** Minutes → "HH:MM", wrapping past midnight. */
export function clockOf(minutes: number): string {
  const m = ((minutes % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}

/**
 * Everything on one week, by day. `unitsOf` and `isQuote` come from the
 * caller, which holds the package types and the stages.
 */
const KIND_RANK: Record<PlanKind, number> = { order: 0, delivery: 1, event: 2, task: 3 };

export function planWeek(input: {
  days: string[];
  orders: Order[];
  events: PlanEvent[];
  tasks: PlanTask[];
  unitsOf: (order: Order) => number;
  isQuote: (order: Order) => boolean;
}): Map<string, PlanEntry[]> {
  const byDay = new Map<string, PlanEntry[]>(input.days.map((d) => [d, []]));
  const push = (entry: PlanEntry) => byDay.get(entry.date)?.push(entry);

  for (const order of input.orders) {
    if (!byDay.has(order.date)) continue;
    const units = input.unitsOf(order);
    const detail = [units ? `${units} units` : "", order.location].filter(Boolean).join(" · ");
    const start = minutesOf(order.eventTime);
    push({
      key: `order-${order.key}`,
      kind: "order",
      title: order.customer || "Order",
      detail,
      date: order.date,
      start,
      end: start === null ? null : start + PLAN_EVENT_MINUTES,
      startLabel: order.eventTime,
      endLabel: start === null ? null : clockOf(start + PLAN_EVENT_MINUTES),
      refId: order.key,
      tentative: input.isQuote(order),
    });
    const van = minutesOf(order.deliveryTime);
    if (van !== null && hasDelivery(order)) {
      push({
        key: `delivery-${order.key}`,
        kind: "delivery",
        title: order.customer || "Delivery",
        detail: order.location,
        date: order.date,
        start: van,
        end: van + PLAN_DELIVERY_MINUTES,
        startLabel: order.deliveryTime,
        endLabel: clockOf(van + PLAN_DELIVERY_MINUTES),
        refId: order.key,
        tentative: input.isQuote(order),
      });
    }
  }

  for (const event of input.events) {
    if (!byDay.has(event.date)) continue;
    const start = minutesOf(event.startsAt);
    let end = minutesOf(event.endsAt);
    if (start !== null && end !== null && end <= start) end += 1440; // runs past midnight
    push({
      key: `event-${event.id}`,
      kind: "event",
      title: event.name,
      detail: event.location,
      date: event.date,
      start,
      end: start === null ? null : (end ?? start + PLAN_EVENT_MINUTES),
      startLabel: event.startsAt,
      endLabel: start === null ? null : event.endsAt,
      refId: String(event.id),
      tentative: event.status !== "ready",
    });
  }

  for (const task of input.tasks) {
    if (!task.planDate || !byDay.has(task.planDate)) continue;
    const start = minutesOf(task.startTime);
    const end = minutesOf(task.endTime);
    push({
      key: `task-${task.key}`,
      kind: "task",
      title: task.title,
      detail: task.staffName ?? "",
      date: task.planDate,
      start,
      end: start === null ? null : (end ?? start + PLAN_TASK_MINUTES),
      startLabel: task.startTime,
      endLabel: start === null ? null : (task.endTime ?? clockOf(start + PLAN_TASK_MINUTES)),
      refId: task.key,
      done: Boolean(task.doneAt),
      staffId: task.staffId,
    });
  }

  for (const entries of byDay.values()) {
    // The day's orders, vans and events above its tasks — what the day is
    // for, then what has to be done for it — each half by time (untimed
    // first), and tasks in the order they were written, which is the plan's.
    entries.sort(
      (a, b) =>
        Number(a.kind === "task") - Number(b.kind === "task") ||
        (a.start ?? -1) - (b.start ?? -1) ||
        KIND_RANK[a.kind] - KIND_RANK[b.kind] ||
        (a.kind === "task" ? Number(a.refId) - Number(b.refId) : a.title.localeCompare(b.title)),
    );
  }
  return byDay;
}

export interface Placed {
  entry: PlanEntry;
  /** Which side-by-side lane in its overlapping group, from 0. */
  lane: number;
  /** How many lanes its group needs. */
  lanes: number;
}

/**
 * Timed entries laid out side by side where they overlap, the way a
 * calendar does it: each takes the first free lane, and every entry in a
 * run of overlaps shares that run's lane count, so they split the width
 * evenly. Untimed entries are not placed — they are the "all day" list.
 */
export function placeTimed(entries: PlanEntry[]): Placed[] {
  const timed = entries
    .filter((e) => e.start !== null && e.end !== null)
    .sort((a, b) => a.start! - b.start! || b.end! - a.end!);
  const placed: Placed[] = [];
  let group: Placed[] = [];
  let laneEnds: number[] = [];
  let groupEnd = -Infinity;

  const close = () => {
    const lanes = laneEnds.length;
    for (const p of group) p.lanes = lanes;
    placed.push(...group);
    group = [];
    laneEnds = [];
    groupEnd = -Infinity;
  };

  for (const entry of timed) {
    if (entry.start! >= groupEnd && group.length) close();
    let lane = laneEnds.findIndex((end) => end <= entry.start!);
    if (lane === -1) {
      lane = laneEnds.length;
      laneEnds.push(entry.end!);
    } else {
      laneEnds[lane] = entry.end!;
    }
    group.push({ entry, lane, lanes: 1 });
    groupEnd = Math.max(groupEnd, entry.end!);
  }
  if (group.length) close();
  return placed;
}

/**
 * The hours a week's grid shows: 08:00 to 22:00 at least, widened to the
 * earliest start and latest end of anything timed that week.
 */
export function gridHours(byDay: Map<string, PlanEntry[]>): { from: number; to: number } {
  let from = 8;
  let to = 22;
  for (const entries of byDay.values()) {
    for (const e of entries) {
      if (e.start === null || e.end === null) continue;
      from = Math.min(from, Math.floor(e.start / 60));
      to = Math.max(to, Math.min(24, Math.ceil(e.end / 60)));
    }
  }
  return { from, to };
}
