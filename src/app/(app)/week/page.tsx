import { getOrders } from "@/lib/orders";
import { getEvents } from "@/lib/events";
import { getTasks } from "@/lib/tasks";
import { getPlanHours } from "@/lib/planDays";
import { getPackageTypes, getProductionStages, getStaff } from "@/lib/settings";
import { requireSignedInPage } from "@/lib/guard";
import { isAdmin } from "@/lib/roles";
import { redactStaff } from "@/lib/redact";
import { isBooked, orderUnits } from "@/lib/orderTypes";
import { addDays, planWeek, weekDays, weekStart } from "@/lib/weekPlan";
import { WeekPlanClient } from "@/components/week/WeekPlanClient";

export const dynamic = "force-dynamic";

/** Today in Israel — the server runs in another zone, so the clock is asked for Jerusalem's date. */
function israelToday(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jerusalem" }).format(new Date());
}

/**
 * The week plan (v0.106): a diary of one week, Sunday to Saturday — the
 * orders at their start times with their vans, the sale events, and the
 * tasks somebody put on a day. Everybody reaches it, staff included, and
 * nothing on it is money: an order is its customer, units and place.
 *
 * The week is `?week=` (any day in it), else this one. Everything is laid
 * out here (`planWeek`), so the browser only draws it; adding or ticking a
 * task refreshes the page.
 */
export default async function WeekPage({ searchParams }: PageProps<"/week">) {
  const asked = (await searchParams).week;
  const today = israelToday();
  const anchor = typeof asked === "string" && /^\d{4}-\d{2}-\d{2}$/.test(asked) ? asked : today;
  const start = weekStart(anchor);
  const days = weekDays(start);

  const [role, orders, eventData, tasks, staff, stages, packageTypes, planHours] = await Promise.all([
    requireSignedInPage(),
    getOrders(),
    getEvents(),
    getTasks(),
    getStaff(),
    // Archived included: an order already booked may use a retired one.
    getProductionStages(true),
    getPackageTypes(true),
    getPlanHours(days[0], days[6]),
  ]);

  const stageByKey = new Map(stages.map((s) => [s.key, s]));
  const unitsPer = new Map(packageTypes.map((p) => [p.id, p.unitsPerPackage]));
  const byDay = planWeek({
    days,
    orders: orders.filter((o) => days.includes(o.date)),
    events: eventData.events,
    tasks,
    unitsOf: (order) => orderUnits(order.packageLines, unitsPer),
    isQuote: (order) => !isBooked(order, stageByKey),
  });

  return (
    <WeekPlanClient
      days={days}
      entries={Object.fromEntries(byDay)}
      today={today}
      prevWeek={addDays(start, -7)}
      nextWeek={addDays(start, 7)}
      tasks={tasks.filter((t) => t.planDate && days.includes(t.planDate))}
      staff={isAdmin(role) ? staff : redactStaff(staff)}
      hours={planHours.hours}
      hoursAvailable={planHours.available}
    />
  );
}
