import { getYearlyFinancials, reportYear, yearOf } from "@/lib/financials";
import { getOrders, orderMonth, orderFlavorUnits } from "@/lib/orders";
import { isBooked, stageMap } from "@/lib/orderTypes";
import { getEventSaleItems, getEventSummaries } from "@/lib/eventStats";
import { presetFlavorUnits } from "@/lib/eventPresets";
import { aroundToday, inRange } from "@/lib/orderScope";
import { DUE_SOON_DAYS } from "@/lib/dueSoon";
import { getContentPresets, getFlavors, getPackageTypes, getPrices, getProductionStages, getStaff } from "@/lib/settings";
import { getVatView } from "@/lib/vatViewServer";
import { DashboardClient, type FlavorLine } from "@/components/dashboard/DashboardClient";
import { getTasks } from "@/lib/tasks";
import { requireAdminPage } from "@/lib/guard";

export const dynamic = "force-dynamic";

export default async function DashboardPage({ searchParams }: PageProps<"/">) {
  // Money lives on this page — see requireAdminPage.
  await requireAdminPage();
  const vatView = await getVatView();
  const askedYear = reportYear((await searchParams).year);
  const [
    { year, years, months: financials },
    orders,
    flavors,
    stages,
    tasks,
    staff,
    prices,
    events,
    eventItems,
    presets,
    packageTypes,
  ] = await Promise.all([
    getYearlyFinancials(vatView, askedYear),
    getOrders(),
    // Archived included: this resolves what stored orders packed, not
    // what a new one may pick.
    getFlavors(true),
    getProductionStages(true),
    // The Dashboard's list is the shared to-do list now, where the
    // period's orders used to be — see DashboardOrdersPane, which is
    // parked whole in case that is wanted back.
    getTasks(),
    getStaff(),
    getPrices(),
    getEventSummaries(askedYear),
    getEventSaleItems(askedYear),
    // Archived included: a sale may hold a preset or size since retired.
    getContentPresets(true),
    getPackageTypes(true),
  ]);

  const stageIndex = stageMap(stages);

  // Offers left out, matching getMonthlyRevenue: this chart is a share of
  // units *sold*, and it sits on the same page as a units-sold KPI that
  // already excludes them. Counting a quote in one and not the other would
  // make the two disagree about the same number.
  const flavorLines: FlavorLine[] = orders.flatMap((order) => {
    const month = orderMonth(order);
    // The same year as the figures beside it — see getYearlyFinancials.
    if (month === null || yearOf(order.date) !== year || !isBooked(order, stageIndex)) return [];
    return orderFlavorUnits(order.packageLines).map((line) => ({
      month,
      ...line,
    }));
  });
  // Event boxes too, since the Units sold tile beside it counts them.
  for (const item of eventItems) {
    for (const line of presetFlavorUnits(item.presetId, item.qty, presets, packageTypes)) {
      flavorLines.push({ month: item.month, ...line });
    }
  }

  // The orders the "still owe" reminder could mean: a date cut only, a day
  // wider each side (`aroundToday`). The rule itself is `dueSoon`'s, applied
  // in the browser against its own today.
  const reach = aroundToday(DUE_SOON_DAYS);
  const owing = orders.filter((order) => inRange(order.date, reach));

  // No version footer here any more — it sits in the nav, on every page.
  return (
    <DashboardClient
      key={year}
      financials={financials}
      year={year}
      years={years}
      setup={{
        prices: Object.values(prices).some((amount) => amount > 0),
        flavors: flavors.some((flavor) => !flavor.archivedAt),
        orders: orders.length > 0,
      }}
      flavors={flavors.map((f) => ({
        id: f.id,
        name: f.name,
        colorBase: f.colorBase,
      }))}
      flavorLines={flavorLines}
      // Planned tasks belong to the week plan, not the to-do list (v0.106.6).
      tasks={tasks.filter((task) => !task.planDate)}
      staff={staff}
      owing={owing}
      events={events}
    />
  );
}
