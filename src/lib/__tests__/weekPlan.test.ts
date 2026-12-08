import { describe, expect, it } from "vitest";
import { addDays, gridHours, placeTimed, planWeek, weekDays, weekStart, type PlanEntry } from "../weekPlan";
import type { Order } from "../orderTypes";

const order = (over: Partial<Order>): Order =>
  ({ key: "1", customer: "Maya", date: "2026-12-10", location: "Tel Aviv", eventTime: null, deliveryTime: null, deliveryCost: null, packageLines: [], ...over }) as unknown as Order;

const base = { orders: [], events: [], tasks: [], unitsOf: () => 90, isQuote: () => false };

describe("week days", () => {
  it("starts on the Sunday on or before the date", () => {
    expect(weekStart("2026-12-10")).toBe("2026-12-06"); // a Thursday
    expect(weekStart("2026-12-06")).toBe("2026-12-06"); // a Sunday
    expect(weekDays("2026-12-27")[6]).toBe("2027-01-02");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
  });
});

describe("planWeek", () => {
  const days = weekDays("2026-12-06");

  it("puts an order at its start time, three hours long, and its van as a second entry", () => {
    const week = planWeek({ ...base, days, orders: [order({ eventTime: "19:30", deliveryTime: "17:00", deliveryCost: 0 })] });
    const thursday = week.get("2026-12-10")!;
    expect(thursday.map((e) => [e.kind, e.start, e.end])).toEqual([
      ["delivery", 1020, 1080],
      ["order", 1170, 1350],
    ]);
    expect(thursday[1].detail).toBe("90 units · Tel Aviv");
  });

  it("keeps an untimed order all day, and draws no van without a delivery", () => {
    const week = planWeek({ ...base, days, orders: [order({ deliveryTime: "17:00", deliveryCost: null })] });
    expect(week.get("2026-12-10")!.map((e) => [e.kind, e.start])).toEqual([["order", null]]);
  });

  it("leaves out what falls outside the week, and tasks with no day", () => {
    const week = planWeek({
      ...base,
      days,
      orders: [order({ date: "2026-12-20" })],
      tasks: [{ key: "t", title: "Buy gelatin", staffId: null, staffName: null, doneAt: null, planDate: null, startTime: null, endTime: null }],
    });
    expect([...week.values()].flat()).toHaveLength(0);
  });

  it("gives a task with a start and no end an hour, and carries an event past midnight", () => {
    const week = planWeek({
      ...base,
      days,
      tasks: [{ key: "t", title: "Base", staffId: 2, staffName: "Aviv", doneAt: null, planDate: "2026-12-07", startTime: "09:00", endTime: null }],
      events: [{ id: 4, name: "Night market", date: "2026-12-08", location: "", startsAt: "20:00", endsAt: "01:00", status: "ready" }],
    });
    expect(week.get("2026-12-07")![0]).toMatchObject({ start: 540, end: 600, endLabel: "10:00", detail: "Aviv" });
    expect(week.get("2026-12-08")![0]).toMatchObject({ start: 1200, end: 1500, tentative: false });
  });
});

describe("a day's all-day entries", () => {
  it("lists the orders above the tasks, and the tasks in the order they were written", () => {
    const task = (key: string, title: string) =>
      ({ key, title, staffId: null, staffName: null, doneAt: null, planDate: "2026-12-10", startTime: null, endTime: null });
    const week = planWeek({
      ...base,
      days: weekDays("2026-12-06"),
      orders: [order({ customer: "Zohar" })],
      tasks: [task("12", "Base Midori"), task("9", "Inject Kir")],
    });
    expect(week.get("2026-12-10")!.map((e) => e.title)).toEqual(["Zohar", "Inject Kir", "Base Midori"]);
  });
});

describe("placeTimed", () => {
  const e = (key: string, start: number, end: number): PlanEntry =>
    ({ key, kind: "task", title: key, detail: "", date: "d", start, end, startLabel: null, endLabel: null, refId: key }) as PlanEntry;

  it("splits overlapping entries into lanes and leaves the rest whole", () => {
    const placed = placeTimed([e("a", 540, 660), e("b", 600, 720), e("c", 780, 840)]);
    const by = Object.fromEntries(placed.map((p) => [p.entry.key, [p.lane, p.lanes]]));
    expect(by).toEqual({ a: [0, 2], b: [1, 2], c: [0, 1] });
  });

  it("reuses a lane once it frees up inside one group", () => {
    const placed = placeTimed([e("a", 540, 600), e("b", 540, 720), e("c", 600, 660)]);
    const by = Object.fromEntries(placed.map((p) => [p.entry.key, [p.lane, p.lanes]]));
    expect(by).toEqual({ b: [0, 2], a: [1, 2], c: [1, 2] });
  });
});

describe("gridHours", () => {
  it("widens 08-22 to fit an early start or a late end", () => {
    const week = new Map([["d", [{ start: 420, end: 1410 } as PlanEntry]]]);
    expect(gridHours(week)).toEqual({ from: 7, to: 24 });
  });
});
