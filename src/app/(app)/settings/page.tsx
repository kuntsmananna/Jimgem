import { Cloud, ListChecks, Palette, Users } from "lucide-react";
import {
  getContentPresets,
  getOrderTypes,
  getFlavors,
  getPackageTypes,
  getPaymentMethods,
  getExpenseCategories,
  getStaff,
  getPrices,
  getProductionStages,
  getDisplayOptions,
  getDeliveryOptions,
  getArchivedItems,
} from "@/lib/settings";
import { FlavorsPanel } from "@/components/settings/FlavorsPanel";
import { NameListPanel } from "@/components/settings/NameListPanel";
import { PackageTypesPanel } from "@/components/settings/PackageTypesPanel";
import { OrderTypesPanel } from "@/components/settings/OrderTypesPanel";
import { PresetsPanel } from "@/components/settings/PresetsPanel";
import { PricesPanel } from "@/components/settings/PricesPanel";
import { VatPanel } from "@/components/settings/VatPanel";
import { JellyPricesPanel } from "@/components/settings/JellyPricesPanel";
import { PricedOptionsPanel } from "@/components/settings/PricedOptionsPanel";
import { StagesPanel } from "@/components/settings/StagesPanel";
import { StaffPanel } from "@/components/settings/StaffPanel";
import { ImportPanel } from "@/components/settings/ImportPanel";
import { RecurringPanel } from "@/components/settings/RecurringPanel";
import { getRecurringSummary } from "@/lib/recurringExpenses";
import { getLastSumitSync, getSumitDocuments } from "@/lib/sumitSync";
import { getSumitUsage } from "@/lib/sumitBudget";
import { SumitProbePanel } from "@/components/settings/SumitProbePanel";
import { SumitSyncPanel } from "@/components/settings/SumitSyncPanel";
import { ArchivedPanel } from "@/components/settings/ArchivedPanel";
import { BackupPanel } from "@/components/settings/BackupPanel";
import { HistoryPanel } from "@/components/settings/HistoryPanel";
import { listSnapshots } from "@/lib/backup";
import { getHistory } from "@/lib/history";
import { SettingsTabs } from "@/components/settings/SettingsTabs";
import { MigrationsPanel } from "@/components/settings/MigrationsPanel";
import { DbMovePanel } from "@/components/settings/DbMovePanel";
import { getMoveDbs } from "@/lib/db";
import { getMigrationStatus } from "@/lib/migrations";
import { requireAdminPage } from "@/lib/guard";
import { getIngredientData } from "@/lib/ingredients";
import { IngredientsPanel } from "@/components/settings/IngredientsPanel";
import { RecipesPanel } from "@/components/settings/RecipesPanel";
import { CalendarPanel } from "@/components/settings/CalendarPanel";
import { getCalendarConnection } from "@/lib/calendarSync";
import { googleSignInEnabled } from "@/lib/googleOAuth";
import { getSession } from "@/lib/session";

export const dynamic = "force-dynamic";

export default async function SettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string; calendar?: string }>;
}) {
  // Money lives on this page — see requireAdminPage.
  await requireAdminPage();
  // The calendar pane is about the person looking at it: each admin
  // connects their own.
  const { userId } = await getSession();
  const calendarConnection = await getCalendarConnection(userId);
  // The database move (v0.104): only while a second database is connected.
  const move = getMoveDbs();
  const moveDbs = move && { sourceHost: move.sourceHost, targetHost: move.targetHost };
  const [flavors, packageTypes, paymentMethods, expenseCategories, staff, presets, orderTypes, prices, stages, displayOptions, deliveryOptions, archived, lastSumitSync, sumitDocuments, sumitUsage, snapshots, history, recurring, migrations, ingredientData] =
    await Promise.all([
      getFlavors(),
      getPackageTypes(),
      getPaymentMethods(),
      getExpenseCategories(),
      getStaff(),
      getContentPresets(),
      getOrderTypes(),
      getPrices(),
      getProductionStages(),
      getDisplayOptions(),
      getDeliveryOptions(),
      getArchivedItems(),
      getLastSumitSync(),
      getSumitDocuments(),
      getSumitUsage(),
      listSnapshots(),
      getHistory(),
      getRecurringSummary(),
      getMigrationStatus(),
      // Archived included: a recipe may still use one, and costing it needs
      // its price. The panes filter what they offer.
      getIngredientData(true),
    ]);
  const sumitDocumentCount = sumitDocuments.length;
  // `?tab=lists` opens on that tab — the Dashboard's setup checklist links
  // straight to where each step is done.
  const { tab, calendar } = await searchParams;

  return (
    <SettingsTabs
      initialId={tab}
      tabs={[
        {
          // Flavours and presets are one job: a preset is a package plus a
          // recipe of these flavours, and keeping them a tab apart meant
          // switching back and forth to build one.
          id: "flavors",
          label: "Flavors",
          icon: <Palette size={14} />,
          content: (
            <div className="flex min-w-0 flex-col gap-6">
              <FlavorsPanel flavors={flavors} />
              <PresetsPanel presets={presets} flavors={flavors} packageTypes={packageTypes} />
              {/* What a flavour is made of, beside the flavours: the recipe
                  is per flavour and the ingredients are what it lists. */}
              <div className="grid grid-cols-2 items-start gap-6 max-md:grid-cols-1">
                <IngredientsPanel items={ingredientData.ingredients.filter((i) => !i.archivedAt)} available={ingredientData.available} />
                <RecipesPanel
                  flavors={flavors}
                  ingredients={ingredientData.ingredients}
                  recipes={ingredientData.recipes}
                  available={ingredientData.available}
                />
              </div>
            </div>
          ),
        },
        {
          id: "lists",
          // "          label: "Lists", prices": the jelly tiers, add-ons, VAT and delivery fees all
          // live here, and a tab called Lists was where nobody looked for them.
          label: "Lists & prices",
          icon: <ListChecks size={14} />,
          // Everything the owner keeps a list of, three panes across.
          //
          // CSS columns rather than a 3-column grid: these four are wildly
          // different heights (seven order types against two payment
          // methods), and a grid would align them into rows and leave a
          // hole under every short one. Multi-column packs by height
          // instead, so the tab is as tall as its tallest pane and no
          // taller. `break-inside-avoid` is what keeps a card whole —
          // without it a list splits across two columns mid-row.
          content: (
            <div className="motion-stagger columns-3 gap-6 max-md:columns-1 [&>*]:mb-6 [&>*]:break-inside-avoid">
              <StagesPanel items={stages} />
              <OrderTypesPanel items={orderTypes} />
              <JellyPricesPanel prices={prices} presets={presets} />
              <PricesPanel prices={prices} />
              <VatPanel prices={prices} />
              <PricedOptionsPanel
                title="Display"
                description="An order can carry several at once."
                resource="displays"
                noun="display option"
                items={displayOptions}
              />
              <PricedOptionsPanel
                title="Delivery"
                description="An order picks one, or is given an amount by hand."
                resource="deliveries"
                noun="delivery destination"
                items={deliveryOptions}
              />
              <PackageTypesPanel items={packageTypes} />
              <NameListPanel title="Payment methods" resource="payment-methods" items={paymentMethods} />
              <NameListPanel
                title="Expense categories"
                resource="expense-categories"
                items={expenseCategories}
              />
            </div>
          ),
        },
        {
          id: "team",
          label: "Team",
          icon: <Users size={14} />,
          content: (
            <div className="flex max-w-xl flex-col gap-6">
              <StaffPanel items={staff} />
              <CalendarPanel connection={calendarConnection} configured={googleSignInEnabled()} outcome={calendar} />
            </div>
          ),
        },
        {
          id: "data",
          // Sheet imports, SUMIT syncs, backups and the change log are
          // desk work, and the owner does not reach for any of them on a
          // phone. Not offered there at all.
          desktopOnly: true,
          label: "Data",
          icon: <Cloud size={14} />,
          // Two columns, packed by height like Lists: these panes are
          // wildly different lengths — a sync button against the archive —
          // and stacked they left a screen of cream beside them.
          content: (
            <div className="motion-stagger columns-2 gap-6 max-md:columns-1 [&>*]:mb-6 [&>*]:break-inside-avoid">
              {moveDbs && <DbMovePanel sourceHost={moveDbs.sourceHost} targetHost={moveDbs.targetHost} />}
              <ImportPanel />
              <RecurringPanel summary={recurring} />
              <SumitSyncPanel lastSync={lastSumitSync} documentCount={sumitDocumentCount} usage={sumitUsage} />
              <SumitProbePanel usage={sumitUsage} />
              <BackupPanel {...snapshots} />
              <HistoryPanel history={history} />
              <ArchivedPanel items={archived} />
              <MigrationsPanel migrations={migrations} />
            </div>
          ),
        },
      ]}
    />
  );
}
